import { vi } from 'vitest';

export interface Reply {
  status: number;
  contentType?: string;
  body?: string;
}

const JSON_TYPE = 'application/json; charset=utf-8';
const PROBLEM_TYPE = 'application/problem+json; charset=utf-8';
const TEXT_TYPE = 'text/plain; charset=utf-8';

/** Error replies captured from the running API, and from an nginx proxy with its default settings. */
export const errorReplies = {
  showDateInPast: { status: 400, contentType: JSON_TYPE, body: '{"error":"Show date cannot be in the past."}' },
  showDateOutsideSeason: { status: 400, contentType: JSON_TYPE, body: '{"error":"Show date must be within the season range (1/1/2020–12/31/2030)."}' },
  seasonPublished: { status: 409, contentType: JSON_TYPE, body: '{"error":"Season is published and cannot be modified."}' },
  corpsInPublishedSeason: { status: 409, contentType: JSON_TYPE, body: '{"error":"Corps belongs to a published season and cannot be deleted."}' },
  wrongIconType: { status: 400, contentType: JSON_TYPE, body: '{"error":"File must be PNG, JPEG, WebP, or SVG."}' },
  prefillFailed: { status: 404, contentType: JSON_TYPE, body: '{"error":"Could not fetch show info from DCI. Check the show name and try again."}' },
  leagueFull: { status: 409, contentType: JSON_TYPE, body: '{"error":"This league is full."}' },
  settingsRejected: { status: 400, contentType: JSON_TYPE, body: '{"error":"corpsPerCaption 1 would require maxPlayers ≤ 8"}' },
  tooFewPlayers: { status: 400, contentType: TEXT_TYPE, body: 'At least 4 players must join before the draft can open' },
  badInviteCode: { status: 400, contentType: TEXT_TYPE, body: 'Invalid invite code' },
  missingCorpsName: {
    status: 400,
    contentType: PROBLEM_TYPE,
    body: '{"type":"https://tools.ietf.org/html/rfc9110#section-15.5.1","title":"One or more validation errors occurred.","status":400,"errors":{"Name":["The Name field is required."]},"traceId":"00-e4717f8ecf471c4f8f8f0d4aabedbc16-d6f3779f8990a8f8-00"}',
  },
  unreadableShowDate: {
    status: 400,
    contentType: PROBLEM_TYPE,
    body: '{"type":"https://tools.ietf.org/html/rfc9110#section-15.5.1","title":"One or more validation errors occurred.","status":400,"errors":{"req":["The req field is required."],"$.date":["The JSON value could not be converted to DCF.Api.Models.CreateShowRequest. Path: $.date | LineNumber: 0 | BytePositionInLine: 39."]},"traceId":"00-ff94af4a84551d7670b3360e893e30a0-c89afc8c7f8a1893-00"}',
  },
  notFound: {
    status: 404,
    contentType: PROBLEM_TYPE,
    body: '{"type":"https://tools.ietf.org/html/rfc9110#section-15.5.5","title":"Not Found","status":404,"traceId":"00-336801f15430c5e1387c4e2977f293a8-6aedf2bef8e38185-00"}',
  },
  serverError: {
    status: 500,
    contentType: 'application/problem+json',
    body: '{"type":"https://tools.ietf.org/html/rfc9110#section-15.6.1","title":"An unexpected error occurred.","status":500,"traceId":"00-6935a48e827f8c541ccd3ca76cffc867-27887b9f51a51d7f-00"}',
  },
  forbidden: { status: 403 },
  proxyTooLarge: {
    status: 413,
    contentType: 'text/html',
    body: '<html>\r\n<head><title>413 Request Entity Too Large</title></head>\r\n<body>\r\n<center><h1>413 Request Entity Too Large</h1></center>\r\n<hr><center>nginx/1.31.11</center>\r\n</body>\r\n</html>\r\n',
  },
  proxyBadGateway: {
    status: 502,
    contentType: 'text/html',
    body: '<html>\r\n<head><title>502 Bad Gateway</title></head>\r\n<body>\r\n<center><h1>502 Bad Gateway</h1></center>\r\n<hr><center>nginx/1.31.11</center>\r\n</body>\r\n</html>\r\n',
  },
} satisfies Record<string, Reply>;

export function ok(data: unknown): Reply {
  return { status: 200, contentType: JSON_TYPE, body: JSON.stringify(data) };
}

export function toResponse({ status, contentType, body }: Reply): Response {
  return new Response(body || null, { status, headers: contentType ? { 'Content-Type': contentType } : {} });
}

/**
 * Replaces fetch with a fake that answers by "METHOD /path", ignoring query strings.
 * A request nobody listed is answered with a message naming it, so a mistyped route
 * cannot pass for a handler's fallback text.
 */
export function stubFetch(routes: Record<string, Reply>) {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const path = url.slice(url.indexOf('/api/')).split('?')[0];
    const route = `${init?.method ?? 'GET'} ${path}`;
    const unexpected = { status: 400, contentType: JSON_TYPE, body: JSON.stringify({ error: `Unexpected request: ${route}` }) };

    return toResponse(routes[route] ?? unexpected);
  }));
}

/** The calls to the stubbed fetch that used the method, for tests of what a page must not send. */
export function requestsSent(method: string) {
  return vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === method);
}
