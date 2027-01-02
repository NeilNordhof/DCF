# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

### Backend (.NET 10)
```bash
dotnet build DCF.slnx
dotnet run --project DCF.Api/DCF.Api.csproj
dotnet test DCF.Tests/DCF.Tests.csproj
dotnet test --filter "FullyQualifiedName~DraftServiceTests"  # single test class

# EF Core migrations (run from repo root)
dotnet ef migrations add <Name> --project DCF.Data/DCF.Data.csproj --startup-project DCF.Api/DCF.Api.csproj
dotnet ef database update --project DCF.Data/DCF.Data.csproj --startup-project DCF.Api/DCF.Api.csproj
```

### Frontend (DCF.Web/)
```bash
npm run dev        # Vite dev server on port 5173
npm run build      # tsc -b && vite build
npm run lint       # ESLint
npm test           # vitest run
npm run test:watch # vitest watch mode
```

### Infrastructure
```bash
docker compose up -d                          # postgres + mailpit + mosquitto + api + web
docker compose up postgres mosquitto mailpit   # infra only, run API/web locally
```

## Architecture

**Stack:** ASP.NET Core Web API (.NET 10) + React 19 SPA + PostgreSQL 16 + Mosquitto MQTT

```
DCF.Web (React + Vite + TypeScript)
    ↓ REST + Auth0 JWT
DCF.Api (ASP.NET Core)
    ↓ EF Core / Npgsql
DCF.Data (entities, DcfDbContext)
    ↓
PostgreSQL
MQTT Broker (Mosquitto) ← API publishes → React subscribes via WebSocket
SMTP (Mailpit dev / Resend prod) ← API sends email notifications
```

**Projects:**
- `DCF.Data` — EF Core entities and `DcfDbContext`. All database schema lives here.
- `DCF.Api` — Controllers, services, background services, Dockerfile.
- `DCF.Tests` — xUnit tests; uses EF Core InMemory for integration tests, coverage via coverlet (collected in CI).
- `DCF.Web` — Vite + React SPA with MQTT.js, Vitest/Testing Library, and a typed fetch wrapper at `src/api/client.ts`.

## Key Patterns

**Authentication:** Auth0 JWT Bearer in non-dev environments. Local dev bypasses Auth0 entirely via `DevAuthHandler` (API, swapped in when `IsDevelopment()`) and `DevAuthContext` (frontend, when `import.meta.env.DEV`). In production the frontend does **not** use the `@auth0/auth0-react` SDK — `AuthContext.tsx` drives `Auth0LockPasswordless` directly (email code + Google OAuth), stores the token in `localStorage`, and decodes the `id_token` JWT client-side for user claims, because a custom API audience breaks Auth0's `/userinfo` endpoint. Users are auto-registered on first `/api/auth/me` call. `IsAdmin` is set directly in the database — there are no Auth0 roles. `AuthContext`'s `getAccessTokenSilently` must always **resolve** (to `''` when there's no session), never reject — `App.tsx` wires it as the unconditional token-getter for every `api.*` call via `client.ts`'s `request<T>`, which has no `.catch` around the token fetch, so a rejecting implementation breaks *all* anonymous API access app-wide (this happened in production: it silently broke the `/unsubscribe` flow, then was caught and fixed while building the anonymous-access DCI pages below — `DevAuthContext`'s dev-mode implementation always resolved, which is why local testing never surfaced it).

**Real-time:** Background services publish JSON to Mosquitto over TCP (`MqttService`). The React frontend subscribes via WebSocket (port 9001) using the `useMqtt` hook. Topics: `dcf/leagues/{leagueId}/draft`, `dcf/scores/updated`. `PresenceService` tracks who's connected to a league's draft room in an in-memory `ConcurrentDictionary` (not persisted) and republishes draft state whenever someone joins or leaves.

**Draft logic (snake draft):** `DraftService.GetCurrentDrafter` is a static method that computes whose turn it is from `CurrentPickNumber` and `DraftOrderJson`. The snake reversal happens every `CorpsPerCaption * captionCount` picks. A unique constraint on `(LeagueId, CorpsId, Caption)` enforces no duplicate picks.

**Standings:** Scores are computed on read in `StandingsService` — there is no materialized fantasy score table. It reads the latest `ComputedScoreEntity` per corps per season (one snapshot per show, keyed by show date), averages each member's picks within a caption, then scales by a per-caption weight (`GetWeight`) so overlapping captions don't double-count when a league drafts both a combined caption and its sub-captions (e.g. `VisualCombined` vs. `Visual`/`VisualProficiency`/`VisualAnalysis`/`Colorguard`, or `MusicCombined` vs. `Brass`/`Percussion`/`MusicAnalysis`) — see `GetWeight` for the exact factors.

**Public DCI data:** `IDciPublicService`/`DciPublicService` + `PublicDciController` (route prefix `api/dci`, zero `[Authorize]` anywhere in the file) expose read-only, fully anonymous access to real-world DCI tour data — standings/schedule/scores/recap — the app's first anonymous-access API surface. Explicitly distinct from `StandingsService` above: this reads `ScoreEntity`/`ShowEntity` directly for a corps' actual competition results, not the fantasy-league scoring built on `ComputedScoreEntity`. A corps' real total score is a lookup (the standalone `Caption.Total` row per `(CorpsId, ShowId)`), not an aggregation. Ranks are always computed from real score values at read time, never from `ScoreEntity`'s scraped `TotalRank`/`RepertoireRank`/`PerformanceRank` fields. Every by-ID endpoint filters on the season's `IsPublished` flag, matching `GetCurrentSeasonAsync`'s own tiered resolution (Active → most recently-ended Completed → most recent Upcoming).

**Charts:** `DCF.Api/Charts` is a generic, asynchronous chart-computation engine. `ChartsController` (`api/charts`, no `[Authorize]` — like `PublicDciController`, a non-league-scoped chart needs no account) is the only transport: `GET /api/charts` lists the registered chart definitions and their parameter descriptors, `POST /api/charts/requests` takes `{ chartKey, parameters }` (parameters is a loosely-typed `JsonElement` bag read through `ChartParameters`) and returns `202` with a job id, and `GET /api/charts/requests/{jobId}` polls that job — a job with an owner is only visible to that same signed-in user (a mismatch or missing credential 404s), while an anonymously-submitted job (only possible for a non-league-scoped chart) is visible to anyone holding its id. Submission validates synchronously (unknown chart → 404, bad parameters → 400, league-membership failure → 403, league-scoped chart with no signed-in caller → 403) and then hands off to `ChartJobQueue` (an unbounded `Channel<Guid>`); `ChartJobWorker` (a `BackgroundService`) drains it, computes each chart in its own DI scope, and records the outcome on `IChartJobStore` (`InMemoryChartJobStore`, terminal jobs pruned after 30 minutes). Every chart returns the same `ChartResult` — title, axis labels, and named series of label/value points (with optional five-number summary fields for `ChartKind.BoxAndWhisker`) — so the front end renders any chart the same way. Adding a chart means implementing `IChartDefinition`/`ChartDefinitionBase` and registering it in `Program.cs`; nothing about the request/response mechanism changes. League scoping is declarative: `GetLeagueScope` returns the league id whose membership `ChartEngine` verifies before the chart runs, mirroring `LeagueService`'s own `!isMember && !league.IsPublic` gate so a public league's charts are visible the same way its standings/roster already are. Shipped charts: `dci-season-score-progression` (line; real `ScoreEntity` `Caption.Total` values per corps across a published season's shows, ordered by date, with null points where a corps didn't compete) and `fantasy-league-caption-breakdown` (bar; each member's weighted per-caption contributions from `StandingsService.GetScoreBreakdownAsync`, so a member's points sum to their standings score).

**Background scheduling:** `ScrapeSchedulerService`, `DraftSchedulerService`, and `SeasonStatusService` all use `Task.Delay` with a `ConcurrentDictionary` to schedule future work, cancelling and rescheduling when the underlying time changes. `ScrapeSchedulerService` loads all unscraped shows at startup and re-schedules new ones as shows are created. `SeasonStatusService` applies any overdue Upcoming→Active→Completed transitions eagerly at startup, then schedules the rest — since `Task.Delay` caps out around 24 days, long waits are chunked in a 20-day loop (`DelayUntilAsync`) rather than a single delay.

**Email notifications:** `IEmailService`/`SmtpEmailService` sends via MailKit — Mailpit in local dev (UI at `http://localhost:8025`, no real delivery) and Resend's SMTP relay in production. Unsubscribe links carry a stateless HMAC-SHA256 token (`EmailTokenService`, format `userId:base64url(hmac)`, constant-time compare) rather than a persisted token table. `POST /api/notifications/unsubscribe` (anonymous) and `PATCH /api/notifications/preferences` (authenticated) both flip `UserEntity.EmailNotificationsEnabled`.

## Configuration

**API** (`appsettings.json` / environment variables):
- `ConnectionStrings__Default` — Npgsql connection string
- `Auth0__Domain`, `Auth0__Audience`
- `Mqtt__Host`, `Mqtt__Port` (default 1883)
- `Scraper__DelayMinutes` — buffer after `ScoresAnnouncedTime` before scraping
- `Scraper__MaxRetries` — number of retries after a scrape failure before giving up and alerting admins (default 5)
- `Scraper__RetryIntervalMinutes` — delay between retries (default 5)
- `Email__*` — SMTP `Host`/`Port`/`Username`/`Password`/`StartTls`, `FromAddress`/`FromName`, `FrontendUrl` (used to build links in emails), `UnsubscribeSecret` (HMAC key for unsubscribe tokens)
- `AllowedOrigins` — CORS
- `Sentry__Dsn` — Sentry ingest DSN; not a secret (same trust model as a public frontend key), so no `.env.prod` wiring needed

**Frontend** (`.env` in `DCF.Web/` / Vite env vars):
- `VITE_API_URL`, `VITE_MQTT_URL` (WebSocket, e.g. `ws://localhost:9001`)
- `VITE_AUTH0_DOMAIN`, `VITE_AUTH0_CLIENT_ID`, `VITE_AUTH0_AUDIENCE`

## Scraping

Two scraper tasks share a typed `IHtmlFetcher`/`HttpHtmlFetcher` HttpClient (browser-like User-Agent/Accept headers, since DCI blocks bare requests), both built on HtmlAgilityPack:
- `IRecapScraperTask` (`RecapScraperTask`) parses a DCI recap page (`ShowEntity.Url`) into `ScoreEntity` rows. Manual trigger: `POST /api/admin/shows/{id}/scrape`. Progress is tracked via `ShowEntity.ScrapeStatus` (`NotStarted`/`Succeeded`/`Failed`), `LastScrapeAttemptAt`, and `ScrapeError`.
- `IShowInfoScraperTask` (`ShowInfoScraperTask`) parses a DCI *events* page to prefill a new show's location, lat/lng (parsed from the embedded Google Maps link, including a `dir/`-format URL), start/scores-announced time, timezone, exhibition flag, and schedule entries. Surfaced via `GET /api/admin/seasons/{seasonId}/shows/prefill` and consumed by the admin show form's fetch button.

## CI/CD & Deployment

`.github/workflows/ci.yml` runs on every push and pull request to `master` and to `dev`: a `tests` job (.NET tests with coverlet coverage, then `npm run lint`, `npm test` and `npm run build` in `DCF.Web`) gates a `smoke` job that boots real Postgres + Mosquitto services, runs the API, and drives `scripts/smoke/smoke_test.py` — an end-to-end HTTP/DB/MQTT check — against it.

`.github/workflows/deploy.yml` deploys only from `master`: after a successful CI run on `master` that was not for a pull request, or by manual dispatch from `master`. It builds and pushes `DCF.Api`/`DCF.Web` images to GHCR, then SSHes into the production VPS to `git pull` and `docker compose -f docker-compose.prod.yml up -d`.

Production (`docker-compose.prod.yml`, live at drumcorpsfantasy.net) adds an `nginx` reverse proxy (`nginx/nginx.prod.conf`) terminating TLS with Cloudflare origin certs in front of `api`/`web`, and points `Email__Host` at Resend's SMTP relay instead of Mailpit.

Pull requests go into `dev`, which deploys nothing; a release is a pull request into `master` from a `release/<date>` branch cut from `dev`, never from `dev` itself. To run a branch on a PC, lay `docker-compose.dev-run.yml` over `docker-compose.yml`: it serves the web through Vite's dev server, with the dev user picker instead of Auth0. Start it with `up --build`, or it reuses whatever was built last. Merge a release, and the pull request that brings `master` back into `dev`, with **Create a merge commit**. `Closes #N` goes only in the description of a pull request into `dev`, never in a title, a commit message or a pull request into `master`: there it would close the issue before it has been checked in production.
