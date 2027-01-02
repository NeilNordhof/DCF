import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UserProvider } from '../context/UserContext';
import { ok, stubFetch } from '../test/fakeApi';
import type { DraftState } from '../types/api';
import { DraftRoom } from './DraftRoom';

// Stands in for the broker: publishing reaches every useMqtt on the page.
const broker = vi.hoisted(() => {
  const messages = new Map<string, unknown>();
  const listeners = new Set<() => void>();

  return {
    messages,
    subscribe(listener: () => void) {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
    publish(topic: string, message: unknown) {
      messages.set(topic, message);
      listeners.forEach(notify => notify());
    },
  };
});

vi.mock('../mqtt/useMqtt', async () => {
  const { useSyncExternalStore } = await import('react');

  function useFakeMqtt(topic: string) {
    return useSyncExternalStore(broker.subscribe, () => broker.messages.get(topic) ?? null);
  }

  return { useMqtt: useFakeMqtt };
});
vi.mock('../mqtt/useDraftPresence', () => ({ useDraftPresence: () => ({ publishPickPreview: () => {} }) }));
vi.mock('../components/Nav', () => ({ Nav: () => null }));

const drafters = [{ userId: 'u1', displayName: 'Alice' }, { userId: 'u2', displayName: 'Bob' }];

const league = {
  id: 'l1', name: 'Scroll League', isPublic: false, draftStatus: 'InProgress', seasonId: 's1', maxPlayers: 4,
  memberCount: 2, members: drafters, picks: [], draftableCaptions: ['GeneralEffectCombined'],
  corpsPerCaption: 1, draftBudget: 0,
};

function draftAt(pickNumber: number, onlineUserIds: string[] = []): DraftState {
  return {
    status: 'InProgress', currentPickNumber: pickNumber, currentDrafterId: drafters[pickNumber % 2].userId,
    draftOrder: drafters, members: drafters, picks: [], makeupQueue: [], mainTotalPicks: 8, onlineUserIds,
  };
}

function publishDraft(state: DraftState) {
  act(() => broker.publish('dcf/leagues/l1/draft', state));
}

async function renderDraftRoom() {
  stubFetch({ 'GET /api/leagues/l1': ok(league), 'GET /api/seasons/s1/corps': ok([]) });
  publishDraft(draftAt(0));

  render(
    <UserProvider>
      <MemoryRouter initialEntries={['/leagues/l1/draft']}>
        <Routes>
          <Route path="/leagues/:id/draft" element={<DraftRoom />} />
        </Routes>
      </MemoryRouter>
    </UserProvider>,
  );

  await screen.findByText('Scroll League');
}

async function openTab(name: string) {
  await userEvent.click(screen.getByRole('button', { name }));
}

// jsdom has no layout, so it does not implement scrolling.
const scrollIntoView = vi.fn<Element['scrollIntoView']>();

beforeEach(() => {
  Element.prototype.scrollIntoView = scrollIntoView;
});

afterEach(() => {
  delete (Element.prototype as Partial<Element>).scrollIntoView;
  scrollIntoView.mockClear();
  broker.messages.clear();
  vi.unstubAllGlobals();
});

describe('DraftRoom draft order scrolling', () => {
  it('scrolls the current drafter into view on each new pick', async () => {
    await renderDraftRoom();

    publishDraft(draftAt(1));

    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView).toHaveBeenLastCalledWith({ behavior: 'smooth', block: 'nearest' });
    expect(scrollIntoView.mock.contexts[0]).toHaveTextContent('2Bob');

    publishDraft(draftAt(2));

    expect(scrollIntoView).toHaveBeenCalledTimes(2);
    expect(scrollIntoView.mock.contexts[1]).toHaveTextContent('3Alice');
  });

  it('does not scroll for an update that leaves the pick where it was', async () => {
    await renderDraftRoom();
    publishDraft(draftAt(1));

    publishDraft(draftAt(1, ['u1']));

    expect(scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it('does not scroll just because the Draft Order tab is opened again', async () => {
    await renderDraftRoom();
    publishDraft(draftAt(1));

    await openTab('Picks');
    await openTab('Draft Order');

    expect(scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it('does not scroll for a pick made while the Picks tab is open', async () => {
    await renderDraftRoom();
    await openTab('Picks');

    publishDraft(draftAt(1));
    await openTab('Draft Order');

    expect(scrollIntoView).not.toHaveBeenCalled();
  });
});
