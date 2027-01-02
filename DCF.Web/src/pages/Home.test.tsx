import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { AuthProvider } from '../context/AuthContext';
import { UserProvider } from '../context/UserContext';
import { errorReplies, ok, stubFetch } from '../test/fakeApi';
import { Home } from './Home';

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

const profile = {
  id: 'u1', email: 'alice@dev.local', displayName: 'Alice', isAdmin: false, emailNotificationsEnabled: true,
};
const notRegistered = { status: 404 };
const sessionRejected = { status: 401 };

/** Renders Home the way main.tsx wires it up, so App supplies the token for every request. */
function renderApp(path = '/') {
  const router = createMemoryRouter(
    [
      {
        element: <App />,
        children: [
          { path: '/', element: <Home /> },
          { path: '/leagues', element: <div>Leagues page</div> },
          { path: '/elsewhere', element: <div>Another page</div> },
        ],
      },
    ],
    { initialEntries: [path] },
  );
  const app = (
    <UserProvider>
      <AuthProvider>
        <RouterProvider router={router} />
      </AuthProvider>
    </UserProvider>
  );

  // The dev server runs in StrictMode's double-invoking mode; a production build does not.
  render(import.meta.env.DEV ? <StrictMode>{app}</StrictMode> : app);

  return router;
}

function sentTokens() {
  return new Set(
    vi.mocked(fetch).mock.calls.map(([, init]) => (init?.headers as Record<string, string>).Authorization),
  );
}

async function chooseDevUser(email: string) {
  await userEvent.click(screen.getByRole('button', { name: new RegExp(email.replace('.', '\\.')) }));
}

beforeEach(() => {
  // The failed lookups below are logged by App.
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  localStorage.clear();
  lock.show.mockClear();
  lock.handlers.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('Home with the dev user picker', () => {
  it('offers the dev users to a signed-out visitor', () => {
    stubFetch({});

    renderApp();

    expect(screen.getByText('Dev login')).toBeInTheDocument();
    expect(screen.getAllByRole('button')).toHaveLength(10);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('looks up the chosen user with their own token and goes to the leagues', async () => {
    stubFetch({ 'GET /api/auth/me': ok(profile) });
    renderApp();

    await chooseDevUser('alice@dev.local');

    expect(await screen.findByText('Leagues page')).toBeInTheDocument();
    expect(sentTokens()).toEqual(new Set(['Bearer dev|alice']));
  });

  it('shows that it is loading while the lookup is in flight', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
    renderApp();

    await chooseDevUser('alice@dev.local');

    expect(screen.getByText('Loading...')).toBeInTheDocument();
    expect(screen.queryByText('Dev login')).not.toBeInTheDocument();
  });

  it('looks up a user who was already signed in when the page loaded', async () => {
    localStorage.setItem('dcf_dev_user', 'dev|bob');
    stubFetch({ 'GET /api/auth/me': ok(profile) });

    renderApp();

    expect(await screen.findByText('Leagues page')).toBeInTheDocument();
    expect(sentTokens()).toEqual(new Set(['Bearer dev|bob']));
  });

  it('asks a new user for a display name, starting from their own, and saves it', async () => {
    stubFetch({ 'GET /api/auth/me': notRegistered, 'POST /api/auth/me': ok(profile) });
    renderApp();

    await chooseDevUser('alice@dev.local');

    expect(await screen.findByRole('textbox')).toHaveValue('Alice');

    await userEvent.click(screen.getByRole('button', { name: 'Get started' }));

    expect(await screen.findByText('Leagues page')).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining('/api/auth/me'),
      expect.objectContaining({ body: JSON.stringify({ displayName: 'Alice', email: 'alice@dev.local' }) }),
    );
  });

  it('stays on the display name form when saving fails', async () => {
    stubFetch({ 'GET /api/auth/me': notRegistered, 'POST /api/auth/me': errorReplies.serverError });
    renderApp();
    await chooseDevUser('alice@dev.local');

    await userEvent.click(await screen.findByRole('button', { name: 'Get started' }));

    expect(await screen.findByText('Failed to create profile. Please try again.')).toBeInTheDocument();
    expect(screen.getByRole('textbox')).toHaveValue('Alice');
  });

  it('returns to the picker when the lookup fails, and looks up again for another user', async () => {
    stubFetch({ 'GET /api/auth/me': errorReplies.serverError });
    renderApp();
    await chooseDevUser('alice@dev.local');
    expect(await screen.findByText('Dev login')).toBeInTheDocument();
    stubFetch({ 'GET /api/auth/me': ok(profile) });

    await chooseDevUser('bob@dev.local');

    expect(await screen.findByText('Leagues page')).toBeInTheDocument();
    expect(sentTokens()).toEqual(new Set(['Bearer dev|bob']));
  });

  it('signs out a stored user the API rejects, and shows the picker', async () => {
    localStorage.setItem('dcf_dev_user', 'dev|bob');
    stubFetch({ 'GET /api/auth/me': sessionRejected });

    renderApp();

    expect(await screen.findByText('Dev login')).toBeInTheDocument();
    await waitFor(() => expect(localStorage.getItem('dcf_dev_user')).toBeNull());
  });
});

describe('Home with the Auth0 sign-in', () => {
  const user = { name: 'Alice', email: 'alice@example.com' };

  function storeSession() {
    localStorage.setItem('dcf_access_token', 'access-1');
    localStorage.setItem('dcf_token_expiry', String(Date.now() + 60_000));
    localStorage.setItem('dcf_user', JSON.stringify(user));
  }

  function reportSignIn() {
    const idToken = `header.${btoa(JSON.stringify(user))}.signature`;

    act(() => lock.handlers.get('authenticated')!({ idToken, accessToken: 'access-1', expiresIn: 3600 }));
  }

  beforeEach(() => {
    vi.stubEnv('DEV', false);
  });

  it('opens the widget for a signed-out visitor', () => {
    stubFetch({});

    renderApp();

    expect(document.getElementById('auth0-lock-container')).toBeInTheDocument();
    expect(screen.queryByText('Dev login')).not.toBeInTheDocument();
    expect(lock.show).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('goes to the leagues once Auth0 reports a sign-in', async () => {
    stubFetch({ 'GET /api/auth/me': ok(profile), 'POST /api/auth/remember-me': ok({ token: 'remember-1' }) });
    renderApp();

    reportSignIn();

    expect(await screen.findByText('Leagues page')).toBeInTheDocument();
    expect(sentTokens()).toEqual(new Set(['Bearer access-1']));
  });

  it('looks up a returning visitor with their stored session', async () => {
    storeSession();
    stubFetch({ 'GET /api/auth/me': ok(profile) });

    renderApp();

    expect(await screen.findByText('Leagues page')).toBeInTheDocument();
    expect(sentTokens()).toEqual(new Set(['Bearer access-1']));
    expect(lock.show).not.toHaveBeenCalled();
  });

  // Lock ignores show() once it has been shown, and stays bound to the element it first drew into.
  it('does not open the widget for a signed-in visitor who comes back to the home page', async () => {
    storeSession();
    stubFetch({ 'GET /api/auth/me': ok(profile) });
    const router = renderApp('/elsewhere');

    await act(() => router.navigate('/'));

    expect(await screen.findByText('Leagues page')).toBeInTheDocument();
    expect(lock.show).not.toHaveBeenCalled();
  });

  it('opens the widget again when the lookup fails', async () => {
    stubFetch({ 'GET /api/auth/me': errorReplies.serverError, 'POST /api/auth/remember-me': ok({ token: 'remember-1' }) });
    renderApp();

    reportSignIn();

    await waitFor(() => expect(lock.show).toHaveBeenCalledTimes(2));
    expect(document.getElementById('auth0-lock-container')).toBeInTheDocument();
  });

  it('opens the widget for a visitor whose stored session the API rejects', async () => {
    storeSession();
    stubFetch({ 'GET /api/auth/me': sessionRejected, 'POST /api/auth/logout': { status: 204 } });

    renderApp();

    await waitFor(() => expect(lock.show).toHaveBeenCalled());
    expect(document.getElementById('auth0-lock-container')).toBeInTheDocument();
    expect(localStorage.getItem('dcf_access_token')).toBeNull();
  });
});
