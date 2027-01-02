import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { errorReplies, ok, requestsSent, stubFetch } from '../test/fakeApi';
import type { Reply } from '../test/fakeApi';
import { SeasonDetail } from './SeasonDetail';

const season = {
  id: 's1', year: 2027, startDate: '2020-01-01', endDate: '2030-12-31',
  status: 'Upcoming', isPublished: false, corpsIds: ['c1'], corpsSortOrders: {},
};

const show = {
  url: '', timezone: 'ET', isExhibition: false, location: null, latitude: null, longitude: null,
  scrapeStatus: 'NotStarted', lastScrapeAttemptAt: null, scrapeError: null, noScoreReason: null,
  corpsIds: ['c1'], schedule: [],
};

const upcomingShow = { ...show, id: 'h1', name: 'Future Show', date: '2030-06-15', startTime: null, scoresAnnouncedTime: null };

const pastShow = {
  ...show, id: 'h2', name: 'Past Show', date: '2021-06-15',
  startTime: '2021-06-15T23:00:00+00:00', scoresAnnouncedTime: '2021-06-16T02:00:00+00:00',
};

const loadRoutes = {
  'GET /api/admin/seasons/s1': ok(season),
  'GET /api/admin/corps': ok([{ id: 'c1', name: 'Corps A', iconUrl: null }]),
  'GET /api/admin/seasons/s1/shows': ok([pastShow, upcomingShow]),
};

function renderPage(failing: Record<string, Reply>) {
  stubFetch({ ...loadRoutes, ...failing });

  render(
    <MemoryRouter initialEntries={['/admin/seasons/s1']}>
      <Routes>
        <Route path="/admin/seasons/:id" element={<SeasonDetail />} />
      </Routes>
    </MemoryRouter>,
  );
}

async function click(name: string | RegExp) {
  await userEvent.click(screen.getByRole('button', { name }));
}

async function openAddShowForm(name = 'Season Opener'): Promise<HTMLFormElement> {
  await click(/Add Show.*▼/);

  const form = screen.getByRole('button', { name: 'Add Show' }).closest('form')!;
  const [nameInput] = within(form).getAllByRole('textbox');

  await userEvent.type(nameInput, name);

  return form;
}

async function submitNewShow(name?: string) {
  const form = await openAddShowForm(name);

  await userEvent.click(within(form).getByRole('checkbox'));
  fireEvent.change(form.querySelector('input[type="date"]')!, { target: { value: '2021-06-15' } });

  // The third up arrow is the hour of the Scores time picker.
  await userEvent.click(within(form).getAllByRole('button', { name: '▲' })[2]);
  await userEvent.click(within(form).getByRole('button', { name: 'Add Show' }));
}

async function expandShow(name: string) {
  await userEvent.click(screen.getByText(name));
}

const handlers = [
  {
    handler: 'saveCorps',
    route: 'PUT /api/admin/seasons/s1/corps',
    reply: errorReplies.seasonPublished,
    message: 'Season is published and cannot be modified.',
    fallback: 'Failed to save corps.',
    act: async () => {
      await click('Save Corps');
    },
  },
  {
    handler: 'saveCorpsOrder',
    route: 'PUT /api/admin/seasons/s1/corps/order',
    reply: errorReplies.seasonPublished,
    message: 'Season is published and cannot be modified.',
    fallback: 'Failed to save order.',
    act: async () => {
      await click('Save Order');
    },
  },
  {
    handler: 'publish',
    route: 'POST /api/admin/seasons/s1/publish',
    reply: errorReplies.seasonPublished,
    message: 'Season is published and cannot be modified.',
    fallback: 'Failed to publish season.',
    act: async () => {
      await click('Publish');

      const dialog = screen.getByRole('heading', { name: 'Publish Season 2027?' }).parentElement!;

      await userEvent.click(within(dialog).getByRole('button', { name: 'Publish' }));
    },
  },
  {
    handler: 'fetchFromDci',
    route: 'GET /api/admin/seasons/s1/shows/prefill',
    reply: errorReplies.prefillFailed,
    message: 'Could not fetch show info from DCI. Check the show name and try again.',
    fallback: 'Could not fetch from DCI — fill in manually.',
    act: async () => {
      await openAddShowForm();
      await click('Fetch from DCI');
    },
  },
  {
    handler: 'editFetchFromDci',
    route: 'GET /api/admin/seasons/s1/shows/prefill',
    reply: errorReplies.prefillFailed,
    message: 'Could not fetch show info from DCI. Check the show name and try again.',
    fallback: 'Could not fetch from DCI — fill in manually.',
    act: async () => {
      await expandShow('Future Show');
      await click('Fetch from DCI');
    },
  },
  {
    handler: 'addShow',
    route: 'POST /api/admin/seasons/s1/shows',
    reply: errorReplies.showDateInPast,
    message: 'Show date cannot be in the past.',
    fallback: 'Failed to add show.',
    act: submitNewShow,
  },
  {
    handler: 'saveDates',
    route: 'PATCH /api/admin/seasons/s1/dates',
    reply: errorReplies.seasonPublished,
    message: 'Season is published and cannot be modified.',
    fallback: 'Failed to update season dates.',
    act: async () => {
      await click('Edit');
      await click('Save');
    },
  },
  {
    handler: 'saveShowEdit',
    route: 'PUT /api/admin/shows/h1',
    reply: errorReplies.showDateOutsideSeason,
    message: 'Show date must be within the season range (1/1/2020–12/31/2030).',
    fallback: 'Failed to save show.',
    act: async () => {
      await expandShow('Future Show');
      await click('Save');
    },
  },
  {
    handler: 'deleteShow',
    route: 'DELETE /api/admin/shows/h1',
    reply: errorReplies.seasonPublished,
    message: 'Season is published and cannot be modified.',
    fallback: 'Failed to delete show.',
    act: async () => {
      await expandShow('Future Show');
      await click('Delete Show');
    },
  },
  {
    handler: 'saveNoScoreReason',
    route: 'PATCH /api/admin/shows/h1/no-score-reason',
    reply: errorReplies.seasonPublished,
    message: 'Season is published and cannot be modified.',
    fallback: 'Failed to update no-score reason.',
    act: async () => {
      await expandShow('Future Show');
      await userEvent.type(screen.getByPlaceholderText('Reason, e.g. rained out'), 'Rained out');
      await click('Mark No Scores');
    },
  },
  {
    handler: 'trigger scrape',
    route: 'POST /api/admin/shows/h2/scrape',
    reply: errorReplies.seasonPublished,
    message: '✗ Scrape failed: Season is published and cannot be modified.',
    fallback: '✗ Scrape failed: Scrape trigger failed — check your connection and try again.',
    act: async () => {
      await expandShow('Past Show');
      await click('Trigger Score Scrape');
    },
  },
];

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('SeasonDetail server errors', () => {
  it.each(handlers)('$handler shows what the server said', async ({ route, reply, message, act }) => {
    renderPage({ [route]: reply });
    await screen.findByText('Season 2027');

    await act();

    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it.each(handlers)('$handler shows its own text when the server says nothing', async ({ route, fallback, act }) => {
    renderPage({ [route]: errorReplies.serverError });
    await screen.findByText('Season 2027');

    await act();

    expect(await screen.findByText(fallback)).toBeInTheDocument();
  });

  it('shows what the server said when the season will not load', async () => {
    renderPage({ 'GET /api/admin/seasons/s1': errorReplies.seasonPublished });

    expect(await screen.findByText('Season is published and cannot be modified.')).toBeInTheDocument();
  });

  it('shows its own text when the season does not exist', async () => {
    renderPage({ 'GET /api/admin/seasons/s1': errorReplies.notFound });

    expect(await screen.findByText('Failed to load season.')).toBeInTheDocument();
  });

  it('keeps deserializer internals off the screen', async () => {
    renderPage({ 'POST /api/admin/seasons/s1/shows': errorReplies.unreadableShowDate });
    await screen.findByText('Season 2027');

    await submitNewShow();

    expect(await screen.findByText('Failed to add show.')).toBeInTheDocument();
  });
});

describe('SeasonDetail blank show names', () => {
  it('does not add a show whose name is only spaces', async () => {
    renderPage({});
    await screen.findByText('Season 2027');

    await submitNewShow('   ');

    expect(requestsSent('POST')).toHaveLength(0);
    expect(screen.getByText('Show name cannot be blank.')).toBeInTheDocument();
  });

  it.each(['', '   '])('does not save a show renamed to "%s"', async (name) => {
    renderPage({});
    await screen.findByText('Season 2027');
    await expandShow('Future Show');

    fireEvent.change(screen.getByDisplayValue('Future Show'), { target: { value: name } });
    await click('Save');

    expect(requestsSent('PUT')).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });
});
