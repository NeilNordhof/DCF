import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { errorReplies, stubFetch } from '../test/fakeApi';
import { Unsubscribe } from './Unsubscribe';

function renderPage(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Unsubscribe />
    </MemoryRouter>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Unsubscribe', () => {
  it('unsubscribes with the token from the address', async () => {
    stubFetch({ 'POST /api/notifications/unsubscribe': { status: 204 } });

    renderPage('/unsubscribe?token=u1%3Asignature');

    expect(screen.getByText('Processing...')).toBeInTheDocument();
    expect(await screen.findByText("You've been unsubscribed")).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining('/api/notifications/unsubscribe'),
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ token: 'u1:signature' }) }),
    );
  });

  it('says something went wrong when the server rejects the token', async () => {
    stubFetch({ 'POST /api/notifications/unsubscribe': errorReplies.serverError });

    renderPage('/unsubscribe?token=tampered');

    expect(await screen.findByText('Something went wrong')).toBeInTheDocument();
  });

  it.each([
    ['there is no token', '/unsubscribe'],
    ['the token is empty', '/unsubscribe?token='],
  ])('says something went wrong, without calling the API, when %s', (_case, path) => {
    stubFetch({});

    renderPage(path);

    expect(screen.getByText('Something went wrong')).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
  });
});
