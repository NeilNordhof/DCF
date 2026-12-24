import { afterEach, describe, expect, it, vi } from 'vitest';
import { errorReplies, stubFetch } from '../test/fakeApi';
import { api } from './client';
import { ApiError } from './errors';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('api failures', () => {
  // client.ts calls fetch from three places; each has to raise the same error type.
  it.each([
    ['a request', 'POST /api/admin/corps', () => api.adminCreateCorps('Corps A')],
    ['loading the user', 'GET /api/auth/me', () => api.getUser()],
    ['an icon upload', 'POST /api/admin/corps/c1/icon', () => api.adminUploadCorpsIcon('c1', new File(['x'], 'icon.png', { type: 'image/png' }))],
  ])('rejects %s with an ApiError carrying the server message', async (_case, route, call) => {
    stubFetch({ [route]: errorReplies.wrongIconType });

    const failure = await call().catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ApiError);
    expect(failure).toMatchObject({ status: 400, serverMessage: 'File must be PNG, JPEG, WebP, or SVG.' });
  });
});
