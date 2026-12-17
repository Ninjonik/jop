import { EddJournalGrid } from '@/app/components/dis/EddJournalGrid';
import { Window } from 'happy-dom';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { EddEntry, EddMessage } from '../edd';
import {
  canEditJournalColumn,
  confirmedTelephoneMode,
  isJournalEntry,
  isJournalPassage,
  journalClearanceActive,
  journalDeviation,
  journalEditSchema,
  journalMessageUpdates,
  journalRows,
  parseJournalTime,
  telephoneProcedureApplies,
} from '../edd-journal';
const entry: EddEntry = {
  $id: 'train',
  sessionId: 'session',
  stationId: 'kolarovo',
  trainNumber: '6206',
  trainType: 'Os',
  direction: '',
  schedArrival: '15:00',
  schedDeparture: '15:00',
  actualArrival: '',
  actualDeparture: '',
  track: '1',
  delayMinutes: 0,
  status: 'scheduled',
  revision: 0,
  movement: 'pass',
  notes: '',
  history: [],
  eventDates: {},
};
test('journal does not treat timetable hints as operational records', () => {
  assert.equal(isJournalEntry(entry), false);
  assert.equal(isJournalEntry({ ...entry, actualDeparture: '14:55' }), true);
  assert.deepEqual(journalRows({ ...entry, movement: 'origin' }), ['departure']);
  assert.deepEqual(journalRows({ ...entry, movement: 'terminus' }), ['arrival']);
  assert.deepEqual(journalRows(entry), ['arrival', 'departure']);
});
test('telephone fields and active clearance follow the operating mode', () => {
  for (const column of ['acceptedAt', 'clearanceAt'] as const) {
    assert.equal(canEditJournalColumn('departure', column), false);
    assert.equal(canEditJournalColumn('departure', column, true), true);
  }
  assert.equal(journalClearanceActive(entry, 'arrival', false), false);
  assert.equal(
    journalClearanceActive({ ...entry, journalStartedAt: '15:00' }, 'arrival', false),
    true,
  );
  const departed: EddEntry = {
    ...entry,
    movement: 'origin',
    status: 'departed',
    actualDeparture: '15:01',
  };
  assert.equal(journalClearanceActive(departed, 'departure', false), false);
  assert.equal(journalClearanceActive(departed, 'departure', true), true);
  departed.journal = {
    departure: {
      clearanceAt: {
        value: '15:04',
        date: '2005-06-01',
        at: '2005-06-01T15:04:00Z',
        source: 'telephone:manual',
      },
    },
  };
  assert.equal(journalClearanceActive(departed, 'departure', true), false);
});
test('minute editing accepts compact times and explicit offsets across midnight', () => {
  assert.deepEqual(parseJournalTime('1803', '15:00', '2005-06-01'), {
    time: '18:03',
    date: '2005-06-01',
  });
  assert.deepEqual(parseJournalTime('-5', '00:02', '2005-06-02'), {
    time: '23:57',
    date: '2005-06-01',
  });
  assert.equal(journalDeviation('14:54', '15:00'), -6);
  assert.throws(() => parseJournalTime('+5', '', '2005-06-01'));
  assert.throws(() => parseJournalTime('18:03:30', '15:00', '2005-06-01'));
  assert.equal(
    journalEditSchema.safeParse({ side: 'arrival', column: 'acceptedAt', value: '2460' }).success,
    false,
  );
  assert.equal(
    journalEditSchema.safeParse({ side: 'arrival', column: 'stationTrack', value: '3a' }).success,
    true,
  );
});
test('message-derived acceptance uses acceptance time, not offered departure time', () => {
  const message = {
    fromStation: 'vesele',
    toStation: 'kolarovo',
    kind: 'accept',
    time: '18:00',
    sentOperatingTime: '17:56',
  } as EddMessage;
  assert.deepEqual(journalMessageUpdates(message, 'kolarovo'), [
    { side: 'departure', column: 'acceptedAt', value: '17:56' },
  ]);
  assert.deepEqual(
    journalMessageUpdates({ ...message, sentOperatingTime: undefined }, 'kolarovo'),
    [],
  );
  assert.deepEqual(journalMessageUpdates({ ...message, kind: 'expected' }, 'kolarovo'), [
    { side: 'arrival', column: 'expectedDeparture', value: '18:00' },
  ]);
  assert.deepEqual(journalMessageUpdates({ ...message, kind: 'arrival' }, 'kolarovo'), []);
  assert.deepEqual(journalMessageUpdates(message, 'other'), []);
});
test('inline entry retains a failed draft and safely updates its revision through refresh; duplicate Enter is locked', async (context) => {
  const win = new Window({ url: 'http://localhost' });
  const old = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({
    window: win,
    document: win.document,
    navigator: win.navigator,
    HTMLElement: win.HTMLElement,
    Node: win.Node,
    requestAnimationFrame: (callback: () => void) => setTimeout(callback, 0),
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    old.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, writable: true, configurable: true });
  }
  const container = win.document.createElement('div');
  win.document.body.append(container);
  const root = createRoot(container as unknown as HTMLElement);
  const commands: Record<string, unknown>[] = [];
  let finish: (value: boolean) => void = () => {};
  let deferred = false;
  const onCommand = (payload: object) => {
    commands.push(payload as Record<string, unknown>);
    return deferred
      ? new Promise<boolean>((resolve) => {
          finish = resolve;
        })
      : Promise.resolve(false);
  };
  const props = {
    active: false,
    records: [{ ...entry, journalStartedAt: '2005-06-01T10:00:00Z' }],
    timetables: [],
    controlledStations: ['kolarovo'],
    stationId: 'kolarovo',
    messages: [
      {
        id: 'offer',
        kind: 'expected',
        trainNumber: entry.trainNumber,
        fromStation: 'vesele',
        toStation: 'kolarovo',
        time: '14:54',
      } as EddMessage,
    ],
    date: '2005-06-01',
    now: '14:55',
    busy: false,
    writable: true,
    onCommand,
    onOpen: () => {},
    onCopy: () => {},
    onDetails: () => {},
    isCancelled: () => false,
  };
  const render = async () => {
    await act(async () => root.render(createElement(EddJournalGrid, props)));
  };
  context.after(async () => {
    await act(async () => root.unmount());
    await win.happyDOM.close();
    for (const [key, descriptor] of old) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  });
  await act(async () =>
    root.render(
      createElement(EddJournalGrid, {
        ...props,
        combined: true,
        workplace: ['vesele', 'kolarovo'],
      }),
    ),
  );
  const journal = container.querySelector('.edd-journal-table')!;
  assert.equal(journal.querySelectorAll('thead th').length, 14);
  assert.equal(journal.querySelector('thead th')?.textContent, 'P/O');
  assert.equal(
    journal.querySelector('tbody[data-workplace="1"]')?.getAttribute('aria-label'),
    'Kolárovo',
  );
  assert.match(container.querySelector('.edd-journal-tools')?.textContent || '', /Archivácia/);
  await render();
  assert.ok(container.querySelector('tbody tr:first-child .edd-offer-mark.pending'));
  assert.equal(container.querySelector('tbody tr:nth-child(2) .edd-offer-mark'), null);
  const plainCell = container
    .querySelector('.edd-offer-mark.pending')!
    .closest('tr')!.firstElementChild!;
  await act(async () => {
    plainCell.dispatchEvent(new win.PointerEvent('pointerdown', { bubbles: true }));
    plainCell.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
  });
  assert.ok(container.querySelector('tbody.edd-journal-selected'));
  await act(async () =>
    plainCell.dispatchEvent(new win.PointerEvent('pointerdown', { bubbles: true })),
  );
  assert.ok(
    container.querySelector('tbody.edd-journal-selected'),
    'Pressing another plain row cell does not clear selection before its click',
  );
  const departure = container.querySelector('button[data-edd-cell="train:departure:movement"]')!;
  assert.equal(departure.textContent?.trim(), '');
  const arrivalText = () =>
    container.querySelector('button[data-edd-cell="train:arrival:movement"]')?.textContent?.trim();
  assert.equal(arrivalText(), '');
  assert.equal(
    container.querySelector('button[data-edd-cell="train:departure:stationTrack"]')?.textContent,
    '1',
  );
  await act(async () =>
    departure.dispatchEvent(
      new win.KeyboardEvent('keydown', { key: 't', altKey: true, bubbles: true }),
    ),
  );
  const input = () => container.querySelector('.edd-cell-input')!;
  assert.equal((input() as unknown as { value: string }).value, '14:55');
  await act(async () =>
    (
      container.querySelector(
        'button[data-edd-cell="train:departure:stationTrack"]',
      ) as unknown as { click(): void }
    ).click(),
  );
  assert.equal(input().getAttribute('aria-label'), 'Stan. koľ. 6206');
  await act(async () =>
    (
      container.querySelector('button[data-edd-cell="train:departure:movement"]') as unknown as {
        click(): void;
      }
    ).click(),
  );
  assert.equal((input() as unknown as { value: string }).value, '14:55');
  assert.equal(commands.length, 0, 'Switching cells retains drafts without saving');
  await act(async () =>
    input().dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })),
  );
  assert.equal(commands[0].event, 'passage');
  assert.equal(commands[0].expectedRevision, 0);
  assert.ok(input());
  assert.match(container.textContent || '', /Údaje zostali rozpísané/);
  const tab = (name: string) =>
    Array.from(container.querySelectorAll('.edd-journal-tools button')).find((button) =>
      button.textContent?.startsWith(name),
    )!;
  await act(async () => (tab('Plán vlakov') as unknown as { click: () => void }).click());
  assert.equal(
    container.querySelector('.edd-cell-input'),
    null,
    'View switches directly with an unfinished entry',
  );
  await act(async () => (tab('Denník') as unknown as { click: () => void }).click());
  assert.equal(
    (input() as unknown as { value: string }).value,
    '14:55',
    'Returning restores the original draft',
  );
  assert.equal(commands.length, 1, 'Switching never writes the draft');
  props.records = [{ ...props.records[0], revision: 8 }];
  await render();
  deferred = true;
  await act(async () => {
    input().dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    input().dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  assert.equal(commands.length, 2);
  assert.equal(commands[1].expectedRevision, 8);
  await act(async () => finish(false));
  await act(async () =>
    input().dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
  );
  assert.equal(container.querySelector('.edd-cell-input'), null);
  await act(async () => (tab('Pomocník EDD') as unknown as { click: () => void }).click());
  assert.ok(container.querySelector('[role="dialog"]'));
  assert.match(container.textContent || '', /Predv. odchod/);
  await act(async () =>
    win.document.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
  );
  assert.equal(container.querySelector('[role="dialog"]'), null);
  props.records = [{ ...props.records[0], actualDeparture: '14:55' }];
  await render();
  assert.equal(arrivalText(), 'pr');
  props.writable = false;
  await render();
  assert.equal(
    (
      container.querySelector('button[data-edd-cell="train:departure:movement"]') as unknown as {
        disabled: boolean;
      }
    ).disabled,
    true,
  );

  const [offer] = props.messages;
  for (const [stationId, movement, side] of [
    ['kolarovo', 'terminus', 'arrival'],
    ['vesele', 'origin', 'departure'],
  ] as const) {
    for (const [kind, mark] of [
      [null, 'pending'],
      ['accept', 'accepted'],
      ['wait', 'refused'],
    ] as const) {
      const messages: EddMessage[] = [offer];
      if (kind)
        messages.unshift({
          ...offer,
          id: 'reply',
          kind,
          fromStation: offer.toStation,
          toStation: offer.fromStation,
          replyToId: offer.id,
          expectedDepartureReply: true,
        });
      await act(async () =>
        root.render(
          createElement(EddJournalGrid, {
            ...props,
            stationId,
            messages,
            records: [
              {
                ...props.records[0],
                stationId,
                movement,
                neighbourStations: { [side]: 'different-neighbour' },
                journal: {
                  [side]: {
                    expectedDeparture: {
                      value: offer.time,
                      date: props.date,
                      at: '2005-06-01T10:00:00Z',
                      source: offer.id,
                    },
                  },
                },
              },
            ],
          }),
        ),
      );
      const marker = container.querySelector('.edd-offer-mark');
      assert.ok(marker && marker.classList.contains(mark), stationId + ' ' + mark);
      assert.ok(
        marker
          .closest('td')
          ?.querySelector('[data-edd-cell="train:' + side + ':expectedDeparture"]'),
      );
    }
  }

  deferred = false;
  props.writable = true;
  props.stationId = 'vesele';
  props.messages = [];
  props.records = [{ ...props.records[0], neighbourStations: { departure: 'kolarovo' } }];
  await render();
  const expected = container.querySelector(
    'button[data-edd-cell="train:departure:expectedDeparture"]',
  )!;
  await act(async () =>
    expected.dispatchEvent(
      new win.KeyboardEvent('keydown', { key: 't', altKey: true, bubbles: true }),
    ),
  );
  await act(async () =>
    input().dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })),
  );
  assert.equal(commands.at(-1)?.kind, 'expected');
  assert.equal(commands.at(-1)?.eddOnly, true);
  assert.equal(commands.at(-1)?.toStation, 'kolarovo');
  assert.equal(commands.at(-1)?.time, '14:55');

  props.active = true;
  props.stationId = 'kolarovo';
  const second = { ...offer, id: 'offer-2', trainNumber: '3150' };
  const third = { ...offer, id: 'offer-3', trainNumber: '5849' };
  props.messages = [third, second, offer];
  await render();
  const dialog = () => container.querySelector('[role="dialog"]');
  const selectedNumber = () =>
    dialog()?.querySelector('button[aria-pressed="true"]')?.textContent?.trim();
  assert.equal(dialog()?.querySelectorAll('tbody tr').length, 3);
  assert.equal(selectedNumber(), offer.trainNumber);
  await act(async () =>
    win.document.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
  );
  assert.ok(dialog(), 'The queue remains open until all offers are answered');
  const answer = async (choice: string, message: EddMessage, kind: 'accept' | 'wait') => {
    const button = dialog()?.querySelector(choice) as unknown as HTMLButtonElement;
    await act(async () => button.click());
    assert.equal(commands.at(-1)?.replyToId, message.id);
    assert.equal(commands.at(-1)?.kind, kind);
    props.messages = [
      {
        ...message,
        id: 'reply-' + message.id,
        kind,
        expectedDepartureReply: true,
        replyToId: message.id,
      },
      ...props.messages,
    ];
    await render();
  };
  await answer('.edd-offer-confirm', offer, 'accept');
  assert.equal(dialog()?.querySelectorAll('tbody tr').length, 2);
  assert.equal(selectedNumber(), second.trainNumber);
  await answer('.edd-offer-refuse', second, 'wait');
  assert.equal(selectedNumber(), third.trainNumber);
  await answer('.edd-offer-confirm', third, 'accept');
  assert.equal(dialog(), null);
  props.messages = [
    {
      ...offer,
      kind: 'telephone-start',
      telephoneScope: 'full',
      acknowledgedAt: '2026-12-04T15:00:00Z',
      acknowledgedBy: 'Kováč',
    },
  ];
  await render();
  const diary = container.querySelector('.edd-journal-table')!;
  const columns = diary.querySelectorAll('thead th').length;
  assert.equal(columns, 14);
  assert.equal(
    Number(diary.querySelector('.edd-telephone-journal td')?.getAttribute('colspan')),
    columns,
  );
});

test('telephone scope stays pending until confirmed and only affects the selected track and direction', () => {
  const change = {
    fromStation: 'kolarovo',
    toStation: 'vesele',
    kind: 'telephone-start',
    telephoneScope: 'clearance',
    telephoneDirection: 'towards-recipient',
    lineTrack: '2',
    createdAt: '2026-12-04T15:00:00Z',
  } as EddMessage;
  assert.equal(confirmedTelephoneMode([change], 'kolarovo', 'vesele', '2'), undefined);
  const confirmed = { ...change, acknowledgedAt: '2026-12-04T15:02:00Z' };
  assert.equal(confirmedTelephoneMode([confirmed], 'kolarovo', 'vesele', '1'), undefined);
  const mode = confirmedTelephoneMode([confirmed], 'vesele', 'kolarovo', '2');
  assert.equal(telephoneProcedureApplies(mode, 'clearanceAt', 'kolarovo'), true);
  assert.equal(telephoneProcedureApplies(mode, 'clearanceAt', 'vesele'), false);
  assert.equal(telephoneProcedureApplies(mode, 'acceptedAt', 'kolarovo'), false);
  const restoration = {
    ...confirmed,
    kind: 'telephone-end' as const,
    createdAt: '2026-12-04T15:03:00Z',
  };
  assert.equal(
    telephoneProcedureApplies(
      confirmedTelephoneMode([confirmed, restoration], 'kolarovo', 'vesele', '2'),
      'clearanceAt',
      'kolarovo',
    ),
    false,
  );
});

test('O alone marks a passage in P even for a planned stop, until an arrival is entered', () => {
  const recorded = { ...entry, actualDeparture: '15:16' };
  assert(isJournalPassage(recorded));
  assert(isJournalPassage({ ...recorded, movement: 'stop' }));
  assert(!isJournalPassage({ ...recorded, actualArrival: '15:15' }));
  assert(!isJournalPassage({ ...recorded, movement: 'origin' }));
  assert(!isJournalPassage({ ...recorded, movement: 'terminus' }));
  assert(!isJournalPassage(entry));
});
