import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ok, stubFetch } from '../test/fakeApi';
import { AuthProvider, useAuth } from './AuthContext';
import { REMEMBER_TOKEN_STORAGE_KEY } from './authSession';

const lock = vi.hoisted(() => ({
  show: vi.fn(),
  handlers: new Map<string, (result: unknown) => void>(),
}));

// The real widget loads its settings from Auth0.
vi.mock('auth0-lock', () => ({
  Auth0LockPasswordless: class {
    show = lock.show;

    on(event: string, handler: (result: unknown) => void) {
      lock.handlers.set(event, handler);
    }
  },
}));

function renderAuth() {
  return renderHook(() => useAuth(), { wrapper: AuthProvider });
}

afterEach(() => {
  localStorage.clear();
  lock.show.mockClear();
  lock.handlers.clear();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('dev sign-in', () => {
  it('starts signed out, with an empty token rather than a rejection', async () => {
    const { result } = renderAuth();

    expect(result.current.isAuthenticated).toBe(false);
    expect(result.current.user).toBeNull();
    await expect(result.current.getAccessTokenSilently()).resolves.toBe('');
  });

  it('signs in as the chosen user', async () => {
    const { result } = renderAuth();

    act(() => result.current.devLogin!('dev|alice'));

    expect(result.current.isAuthenticated).toBe(true);
    expect(result.current.user).toEqual({ name: 'Alice', email: 'alice@dev.local' });
    expect(localStorage.getItem('dcf_dev_user')).toBe('dev|alice');
    await expect(result.current.getAccessTokenSilently()).resolves.toBe('dev|alice');
  });

  it('ignores a user who is not on the list', () => {
    const { result } = renderAuth();

    act(() => result.current.devLogin!('dev|mallory'));

    expect(result.current.isAuthenticated).toBe(false);
    expect(localStorage.getItem('dcf_dev_user')).toBeNull();
  });

  it('keeps the chosen user across a reload', async () => {
    localStorage.setItem('dcf_dev_user', 'dev|bob');

    const { result } = renderAuth();

    expect(result.current.user).toEqual({ name: 'Bob', email: 'bob@dev.local' });
    await expect(result.current.getAccessTokenSilently()).resolves.toBe('dev|bob');
  });

  it('answers a token getter taken earlier with whoever is signed in now', async () => {
    const { result } = renderAuth();
    const getToken = result.current.getAccessTokenSilently;

    act(() => result.current.devLogin!('dev|alice'));

    await expect(getToken()).resolves.toBe('dev|alice');

    act(() => result.current.devLogin!('dev|bob'));

    await expect(getToken()).resolves.toBe('dev|bob');

    act(() => result.current.logout());

    expect(result.current.isAuthenticated).toBe(false);
    expect(localStorage.getItem('dcf_dev_user')).toBeNull();
    await expect(getToken()).resolves.toBe('');
  });

  // Two tabs can play two different users, which is how a draft gets tried by one person.
  it('keeps its own user when another tab chooses a different one', async () => {
    const { result } = renderAuth();

    act(() => result.current.devLogin!('dev|alice'));
    localStorage.setItem('dcf_dev_user', 'dev|bob');

    expect(result.current.user?.name).toBe('Alice');
    await expect(result.current.getAccessTokenSilently()).resolves.toBe('dev|alice');
  });
});

describe('production sign-in', () => {
  const user = { name: 'Alice', email: 'alice@example.com' };
  let lockContainer: HTMLDivElement;

  function storeSession(expiry: number) {
    localStorage.setItem('dcf_access_token', 'access-1');
    localStorage.setItem('dcf_token_expiry', String(expiry));
    localStorage.setItem('dcf_user', JSON.stringify(user));
  }

  function reportSignIn() {
    const idToken = `header.${btoa(JSON.stringify(user))}.signature`;

    lock.handlers.get('authenticated')!({ idToken, accessToken: 'access-1', expiresIn: 3600 });
  }

  beforeEach(() => {
    vi.stubEnv('DEV', false);
    lockContainer = document.createElement('div');
    lockContainer.id = 'auth0-lock-container';
    document.body.appendChild(lockContainer);
  });

  afterEach(() => {
    lockContainer.remove();
  });

  it('opens the widget for a signed-out visitor, with an empty token rather than a rejection', async () => {
    const { result } = renderAuth();

    expect(result.current.isAuthenticated).toBe(false);
    expect(result.current.devLogin).toBeUndefined();
    expect(lock.show).toHaveBeenCalledTimes(1);
    await expect(result.current.getAccessTokenSilently()).resolves.toBe('');
  });

  it('stores the session Auth0 reports, and asks for a remember-me token', async () => {
    stubFetch({ 'POST /api/auth/remember-me': ok({ token: 'remember-1' }) });
    const { result } = renderAuth();

    act(() => reportSignIn());

    expect(result.current.isAuthenticated).toBe(true);
    expect(result.current.user).toEqual(user);
    await expect(result.current.getAccessTokenSilently()).resolves.toBe('access-1');
    await waitFor(() => expect(localStorage.getItem(REMEMBER_TOKEN_STORAGE_KEY)).toBe('remember-1'));
  });

  it('restores a stored session without opening the widget', async () => {
    storeSession(Date.now() + 60_000);

    const { result } = renderAuth();

    expect(result.current.isAuthenticated).toBe(true);
    expect(result.current.user).toEqual(user);
    expect(lock.show).not.toHaveBeenCalled();
    await expect(result.current.getAccessTokenSilently()).resolves.toBe('access-1');
  });

  it('carries on with the remember-me token once the access token expires', async () => {
    storeSession(Date.now() - 60_000);
    localStorage.setItem(REMEMBER_TOKEN_STORAGE_KEY, 'remember-1');

    const { result } = renderAuth();

    expect(result.current.isAuthenticated).toBe(true);
    await expect(result.current.getAccessTokenSilently()).resolves.toBe('remember-1');
  });

  it('signs out by revoking the remember-me token and clearing what it stored', async () => {
    storeSession(Date.now() + 60_000);
    localStorage.setItem(REMEMBER_TOKEN_STORAGE_KEY, 'remember-1');
    stubFetch({ 'POST /api/auth/logout': { status: 204 } });
    const { result } = renderAuth();

    act(() => result.current.logout());

    expect(result.current.isAuthenticated).toBe(false);
    expect(localStorage).toHaveLength(0);
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining('/api/auth/logout'),
      expect.objectContaining({ body: JSON.stringify({ rememberToken: 'remember-1' }) }),
    );
    await expect(result.current.getAccessTokenSilently()).resolves.toBe('');
  });
});
