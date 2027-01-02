import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UserProvider } from '../context/UserContext';
import { errorReplies, ok, stubFetch } from '../test/fakeApi';
import type { Reply } from '../test/fakeApi';
import { LeagueDetail } from './LeagueDetail';

// The real hook opens a WebSocket to the MQTT broker.
vi.mock('../mqtt/useMqtt', () => ({ useMqtt: () => null }));

const league = {
  id: 'l1', name: 'Capture League', isPublic: false, inviteCode: 'PDEY9Q6D', draftStatus: 'NotStarted',
  draftStartTime: null, corpsPerCaption: 1, draftBudget: 0, commissionerUserId: 'u1',
  draftableCaptions: ['GeneralEffectCombined', 'VisualCombined', 'MusicCombined'], seasonYear: 2027, seasonId: 's1',
  members: [], picks: [], maxPlayers: 4, issueMessages: [], pickTimerSeconds: 0,
};

const commissioner = { ...league, isMember: true, isCommissioner: true, memberCount: 4 };
const visitor = { ...league, isMember: false, isCommissioner: false, memberCount: 3 };

function renderPage(viewedLeague: typeof commissioner, replies: Record<string, Reply>, address = '/leagues/l1') {
  stubFetch({
    'GET /api/leagues/l1': ok(viewedLeague),
    'GET /api/leagues/l1/standings': ok([]),
    'GET /api/seasons/active': ok({ id: 's1', year: 2027, corpsCount: 8 }),
    ...replies,
  });

  const router = createMemoryRouter(
    [{ path: '/leagues/:id', element: <LeagueDetail /> }],
    { initialEntries: [address] },
  );

  render(
    <UserProvider>
      <RouterProvider router={router} />
    </UserProvider>,
  );

  return router;
}

function requestedUrls() {
  return vi.mocked(fetch).mock.calls.map(([url]) => String(url));
}

async function click(name: string) {
  await userEvent.click(await screen.findByRole('button', { name }));
}

async function joinLeague() {
  await click('Join League');
}

async function openDraft() {
  await click('Open Draft');
}

async function saveSettings() {
  await click('Info');
  await click('Edit');
  await click('Save');
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('LeagueDetail server errors', () => {
  it.each([
    ['the league is full', errorReplies.leagueFull, 'This league is full.'],
    ['the invite code is wrong', errorReplies.badInviteCode, 'Invalid invite code'],
    ['the server fails', errorReplies.serverError, 'Failed to join league.'],
  ])('join: says so when %s', async (_case, reply, message) => {
    renderPage(visitor, { 'POST /api/leagues/l1/join': reply });

    await joinLeague();

    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it.each([
    ['the server explains', errorReplies.tooFewPlayers, 'At least 4 players must join before the draft can open'],
    ['the reply is empty', errorReplies.forbidden, 'Failed to open draft.'],
    ['the reply has only a generic title', errorReplies.notFound, 'Failed to open draft.'],
  ])('open draft: says so when %s', async (_case, reply, message) => {
    renderPage(commissioner, { 'POST /api/leagues/l1/draft/open': reply });

    await openDraft();

    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it.each([
    ['the server explains', errorReplies.settingsRejected, 'corpsPerCaption 1 would require maxPlayers ≤ 8'],
    ['the reply is empty', errorReplies.forbidden, 'Failed to save'],
  ])('save settings: says so when %s', async (_case, reply, message) => {
    renderPage(commissioner, { 'PATCH /api/leagues/l1': reply });

    await saveSettings();

    expect(await screen.findByText(message)).toBeInTheDocument();
  });
});

describe('LeagueDetail invite codes', () => {
  it('asks for the league with the invite code in the address', async () => {
    renderPage(visitor, {}, '/leagues/l1?code=JOIN1234');

    expect(await screen.findByRole('button', { name: 'Join League' })).toBeInTheDocument();
    expect(requestedUrls()).toContainEqual(expect.stringMatching(/\/api\/leagues\/l1\?code=JOIN1234$/));
  });

  it('shows the new invite code after a refresh', async () => {
    renderPage(commissioner, { 'POST /api/leagues/l1/invite/refresh': ok({ inviteCode: 'NEWCODE1' }) });
    await click('Info');

    await click('Refresh');

    expect(await screen.findByText('NEWCODE1')).toBeInTheDocument();
    expect(screen.queryByText('PDEY9Q6D')).not.toBeInTheDocument();
  });

  it('leaves the invite code as it was, and lets it be tried again, when a refresh fails', async () => {
    renderPage(commissioner, { 'POST /api/leagues/l1/invite/refresh': errorReplies.serverError });
    await click('Info');

    await click('Refresh');

    expect(await screen.findByRole('button', { name: 'Refresh' })).toBeEnabled();
    expect(screen.getByText('PDEY9Q6D')).toBeInTheDocument();
    expect(screen.queryByText(/failed|unexpected/i)).not.toBeInTheDocument();
  });
});
