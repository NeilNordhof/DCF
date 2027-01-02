import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { errorReplies, ok, requestsSent, stubFetch } from '../test/fakeApi';
import type { Reply } from '../test/fakeApi';
import { Admin } from './Admin';

const loadRoutes = {
  'GET /api/admin/seasons': ok([
    { id: 's1', year: 2027, startDate: '2020-01-01', endDate: '2030-12-31', status: 'Active', isPublished: true },
  ]),
  'GET /api/admin/corps': ok([{ id: 'c1', name: 'Corps A', iconUrl: null }]),
};

function renderPage(failing: Record<string, Reply>) {
  stubFetch({ ...loadRoutes, ...failing });

  render(
    <MemoryRouter>
      <Admin />
    </MemoryRouter>,
  );
}

async function click(name: string | RegExp) {
  await userEvent.click(screen.getByRole('button', { name }));
}

async function openCorpsTab() {
  await click('Corps');

  // Waiting for the list also keeps a late successful load from clearing the error under test.
  await screen.findByText('Corps A');
}

const handlers = [
  {
    handler: 'load seasons',
    route: 'GET /api/admin/seasons',
    reply: errorReplies.seasonPublished,
    message: 'Season is published and cannot be modified.',
    fallback: 'Failed to load seasons.',
    act: async () => {},
  },
  {
    handler: 'load corps',
    route: 'GET /api/admin/corps',
    reply: errorReplies.seasonPublished,
    message: 'Season is published and cannot be modified.',
    fallback: 'Failed to load corps.',
    act: async () => {
      await click('Corps');
    },
  },
  {
    handler: 'addSeason',
    route: 'POST /api/admin/seasons',
    reply: errorReplies.seasonPublished,
    message: 'Season is published and cannot be modified.',
    fallback: 'Failed to add season.',
    act: async () => {
      await screen.findByText('2027');
      await click(/Add Season.*▼/);
      await userEvent.type(screen.getByPlaceholderText('Year'), '2028');

      const dateInputs = document.querySelectorAll('input[type="date"]');

      fireEvent.change(dateInputs[0], { target: { value: '2028-06-01' } });
      fireEvent.change(dateInputs[1], { target: { value: '2028-08-31' } });

      await click('Add Season');
    },
  },
  {
    handler: 'addCorps',
    route: 'POST /api/admin/corps',
    reply: errorReplies.missingCorpsName,
    message: 'The Name field is required.',
    fallback: 'Failed to add corps.',
    act: async () => {
      await openCorpsTab();
      await userEvent.type(screen.getByPlaceholderText('Corps name'), 'Corps B');
      await click('Add Corps');
    },
  },
  {
    handler: 'rename',
    route: 'PATCH /api/admin/corps/c1',
    reply: errorReplies.missingCorpsName,
    message: 'The Name field is required.',
    fallback: 'Failed to rename corps.',
    act: async () => {
      await openCorpsTab();
      await click('Rename');
      await click('Save');
    },
  },
  {
    handler: 'delete',
    route: 'DELETE /api/admin/corps/c1',
    reply: errorReplies.corpsInPublishedSeason,
    message: 'Corps belongs to a published season and cannot be deleted.',
    fallback: 'Failed to delete corps.',
    act: async () => {
      await openCorpsTab();
      await click('Delete');
    },
  },
  {
    handler: 'icon upload',
    route: 'POST /api/admin/corps/c1/icon',
    reply: errorReplies.wrongIconType,
    message: 'File must be PNG, JPEG, WebP, or SVG.',
    fallback: 'Failed to upload icon.',
    act: async () => {
      await openCorpsTab();

      const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]')!;

      await userEvent.upload(fileInput, new File(['x'], 'icon.png', { type: 'image/png' }));
    },
  },
];

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Admin server errors', () => {
  it.each(handlers)('$handler shows what the server said', async ({ route, reply, message, act }) => {
    renderPage({ [route]: reply });

    await act();

    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it.each(handlers)('$handler shows its own text when the server says nothing', async ({ route, fallback, act }) => {
    renderPage({ [route]: errorReplies.serverError });

    await act();

    expect(await screen.findByText(fallback)).toBeInTheDocument();
  });
});

describe('Admin blank corps names', () => {
  it('does not add a corps whose name is only spaces', async () => {
    renderPage({});
    await openCorpsTab();

    await userEvent.type(screen.getByPlaceholderText('Corps name'), '   ');
    await click('Add Corps');

    expect(requestsSent('POST')).toHaveLength(0);
    expect(screen.getByText('Corps name cannot be blank.')).toBeInTheDocument();
  });

  it.each(['', '   '])('does not rename a corps to "%s" when Enter is pressed', async (name) => {
    renderPage({});
    await openCorpsTab();
    await click('Rename');

    const input = screen.getByDisplayValue('Corps A');

    await userEvent.clear(input);
    await userEvent.type(input, `${name}{Enter}`);

    expect(requestsSent('PATCH')).toHaveLength(0);
    expect(input).toBeInTheDocument();
  });
});
