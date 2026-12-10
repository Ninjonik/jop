import { ApproachBell } from '@/app/components/dis/ApproachBell';
import { DocumentCenterView } from '@/app/components/dis/DocumentCenterView';
import { createLineblockRequestPlayer } from '@/app/components/dis/lineblock-audio';
import { LineblockBuzzer } from '@/app/components/dis/LineblockBuzzer';
import { PassengerBoardsPanel } from '@/app/components/dis/PassengerBoardsView';
import { useRadioTerminal } from '@/app/components/dis/RadioTerminal';
import { ShiftManagementView } from '@/app/components/dis/ShiftManagementView';
import { ShiftPlanView } from '@/app/components/dis/ShiftPlanView';
import { StaffManagementView } from '@/app/components/dis/StaffManagementView';
import RuntimeStationClient from '@/app/components/runtime/RuntimeStationClient';
import StationRuntimeBoard from '@/app/components/runtime/StationRuntimeBoard';
import {
  ActionFeedback,
  DispatcherFeedbackProvider,
  DispatcherFeedbackStatus,
} from '@/app/components/ui/DispatcherFeedback';
import { WorkspacePage } from '@/app/components/ui/WorkspacePage';
import { stateGroups, tiles } from '@/app/data/tiles';
import {
  stationDocumentSchema,
  type RouteInteractCommand,
  type StationDocument,
} from '@/lib/station/domain';
import { createInitialStationLayout, placePieceAt } from '@/lib/station/layout';
import { Realtime } from 'appwrite';
import {
  Window,
  type HTMLButtonElement as TestButton,
  type HTMLSelectElement as TestSelect,
} from 'happy-dom';
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { io, Socket } from 'socket.io-client';
import { clearDisToken } from '../api-client';
import { account, type UserProfile } from '../appwrite-client';
import { DisAuthProvider } from '../auth-context';
import type { ChatClientEvents, ChatServerEvents } from '../chat';
import { mergeChatMessages, type ChatMessage } from '../chat';
import type { EddMessage, EddSendCommand } from '../edd';
import type { BoardControlView } from '../passenger-board-control';
import { emptyRadioTerminal, RADIO_LEASE_MS, type RadioTerminalState } from '../radio';
import { invalidateDisReads } from '../read-cache';
import { pathsForCollection } from '../read-invalidation';
import { DisReadVisibility } from '../read-visibility';
import type { PlannedShift, ShiftPlan } from '../shift-plan';
import { useDisResource } from '../use-dis-resource';
import { useEddOutbox } from '../use-edd-outbox';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
async function mountHook<T>(context: TestContext, hook: () => T, render?: () => ReactNode) {
  const window = new Window({ url: 'http://localhost' });
  const descriptors = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({
    window,
    location: window.location,
    document: window.document,
    navigator: window.navigator,
    localStorage: window.localStorage,
    HTMLElement: window.HTMLElement,
    ResizeObserver: window.ResizeObserver,
    Node: window.Node,
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    descriptors.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  clearDisToken();
  context.mock.method(Realtime.prototype, 'subscribe', async () => ({
    unsubscribe: async () => {},
    close: async () => {},
    update: async () => {},
  }));
  context.mock.method(Realtime.prototype, 'disconnect', async () => {});
  const socketConnect = context.mock.method(Socket.prototype, 'connect', function (this: Socket) {
    return this;
  });
  context.mock.method(account, 'createJWT', async () => ({ jwt: 'test-token' }));
  const container = window.document.createElement('div');
  window.document.body.append(container);
  const root = createRoot(container as unknown as HTMLElement);
  let value!: T;
  function Harness() {
    value = hook();
    return render?.() ?? null;
  }
  await act(async () => root.render(createElement(Harness)));
  context.after(async () => {
    await act(async () => root.unmount());
    await window.happyDOM.close();
    for (const [key, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    clearDisToken();
  });
  return {
    container,
    window,
    socketConnect,
    get value() {
      return value;
    },
    render: async () => {
      await act(async () => root.render(createElement(Harness)));
    },
  };
}
const profile = { userId: 'operator', name: 'Operator', role: 'dispatcher' } as UserProfile;

test('passenger workstation selects one train, keeps field drafts on rejection and exposes installed tabs only', async (context) => {
  const command = deferred<boolean>();
  const calls: unknown[] = [];
  const station: BoardControlView = {
    groups: [{ key: 'departures', mode: 'departures', track: '', capacity: 5 }],
    controls: [],
    automatic: {
      stationId: 'qa',
      name: 'QA',
      arrivals: [],
      departures: [
        {
          id: 'train:0:departures',
          number: '123',
          category: 'Os',
          time: '12:00',
          expectedMinute: 720,
          destination: 'Žilina',
          via: [],
          track: '1',
          delay: 0,
          atStation: false,
          cancelled: false,
        },
      ],
    },
    overrides: { revision: 0, operatingDate: '2026-12-02', entries: [] },
  };
  let busy = false;
  const view = await mountHook(
    context,
    () => null,
    () =>
      createElement(PassengerBoardsPanel, {
        view: station,
        busy,
        onRefresh: () => {},
        onControl: async () => true,
        onFields: (change) => {
          calls.push(change);
          return command.promise;
        },
      }),
  );
  assert.deepEqual(
    [...view.container.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent),
    ['Riadenie', 'Odchodová'],
  );
  const trackButton = [...view.container.querySelectorAll('button')].find((button) =>
    button.textContent?.startsWith('Koľaj…'),
  )!;
  assert.equal(trackButton.disabled, true);
  const row = view.container.querySelector('tbody tr')!;
  await act(async () => row.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })));
  await act(async () => trackButton.click());
  const dialog = view.container.querySelector('[role="dialog"]')!;
  assert.ok(dialog.textContent?.includes('Os 123'));
  const checkbox = dialog.querySelector('input[type="checkbox"]')!;
  await act(async () =>
    checkbox.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })),
  );
  const form = dialog.querySelector('form')!;
  await act(async () =>
    form.dispatchEvent(new view.window.Event('submit', { bubbles: true, cancelable: true })),
  );
  assert.equal(calls.length, 1);
  busy = true;
  await view.render();
  assert.equal(dialog.querySelector<TestButton>('button[type="submit"]')!.disabled, true);
  await act(async () => command.resolve(false));
  busy = false;
  await view.render();
  assert.ok(
    view.container.querySelector('[role="dialog"]'),
    'Rejected writes must retain the dialog',
  );
  assert.equal(view.container.querySelector('tbody tr td:nth-child(6)')?.textContent, '1');
});

test('each station explicitly connects after DIS creates a manual socket manager', async (context) => {
  const reference = io('http://localhost/dis-resources', { autoConnect: false });
  context.after(() => reference.disconnect());
  context.mock.method(globalThis, 'fetch', () => new Promise<Response>(() => {}));
  const view = await mountHook(
    context,
    () => null,
    () =>
      createElement(
        'div',
        null,
        createElement(RuntimeStationClient, { sessionId: 'session', stationId: 'kolarovo' }),
        createElement(RuntimeStationClient, { sessionId: 'session', stationId: 'vesele' }),
      ),
  );
  const sockets = view.socketConnect.mock.calls.map((call) => {
    assert.ok(call.this instanceof Socket);
    return call.this;
  });
  assert.equal(sockets.length, 2, 'both boards must start their socket explicitly');
  assert.equal(sockets[0].io, reference.io, 'the first board reproduces the shared manual manager');
  assert.notEqual(sockets[1].io, reference.io);
  for (const [index, socket] of sockets.entries()) {
    await act(async () => {
      for (const listener of socket.listeners('connect')) listener.call(socket);
    });
    assert.deepEqual(socket.sendBuffer.at(-1)?.data, [
      'station:subscribe',
      {
        type: 'subscribe',
        sessionId: 'session',
        stationId: index === 0 ? 'kolarovo' : 'vesele',
      },
    ]);
    await act(async () => {
      for (const listener of socket.listeners('connect')) listener.call(socket);
    });
    assert.equal(
      socket.sendBuffer.filter((packet) => packet.data[0] === 'station:subscribe').length,
      2,
      'reconnecting must subscribe to the same board again',
    );
  }
});

test('voice lease ignores clock skew, renews on heartbeat and expires without updates', async (context) => {
  const listeners = new Map<string, (...args: never[]) => void>();
  let checkExpiration = () => {};
  let now = 0;
  context.mock.method(performance, 'now', () => now);
  context.mock.method(globalThis, 'setInterval', (callback: () => void) => {
    checkExpiration = callback;
    return 1 as unknown as ReturnType<typeof setInterval>;
  });
  context.mock.method(globalThis, 'clearInterval', () => {});
  const socket = {
    id: 'voice-owner',
    connected: true,
    on: (event: string, callback: (...args: never[]) => void) => listeners.set(event, callback),
    off: (event: string) => listeners.delete(event),
    emit: () => {},
  } as unknown as Socket<ChatServerEvents, ChatClientEvents>;
  const view = await mountHook(context, () => useRadioTerminal(socket, true));
  const update = listeners.get('radio:terminal') as (state: RadioTerminalState) => void;
  const lease = { ...emptyRadioTerminal, ownerSocketId: socket.id!, expiresAt: 1 };
  await act(async () => update(lease));
  await act(async () => {
    now = 1000;
    checkExpiration();
  });
  assert.equal(view.value.isOwner, true, 'an old server timestamp must not disable voice');
  now = RADIO_LEASE_MS - 1000;
  await act(async () => update(lease));
  await act(async () => {
    now += 2000;
    checkExpiration();
  });
  assert.equal(view.value.isOwner, true, 'heartbeat renews the local watchdog');
  await act(async () => {
    now += RADIO_LEASE_MS;
    checkExpiration();
  });
  assert.equal(view.value.isOwner, false, 'missing heartbeats still revoke local voice');
  await act(async () => update(lease));
  await act(async () => update(emptyRadioTerminal));
  assert.equal(view.value.isOwner, false, 'server release takes effect immediately');
});
function preset(requestId = 'dbec7bf9-59b2-4d10-9b15-73b08a6c1554') {
  const command: EddSendCommand = {
    sessionId: 'session',
    stationId: 'a',
    toStation: 'b',
    trainNumber: '101',
    kind: 'offer',
    time: '12:00',
    text: 'Original draft',
    requestId,
    wholeTrainConfirmed: false,
    stationLocative: 'A',
    stationGenitive: 'A',
  };
  const preview: EddMessage = {
    id: '',
    sessionId: 'session',
    fromStation: 'a',
    toStation: 'b',
    trainNumber: '101',
    kind: 'offer',
    time: '12:00',
    date: '2026-11-28',
    createdAt: '',
    operator: 'Operator',
    userId: 'operator',
    stationName: 'A',
    stationLocative: 'A',
    stationGenitive: 'A',
    text: 'Original draft',
  };
  return { command, preview };
}

test('preset send appears before HTTP, retains failed content and retries the identical request once', async (context) => {
  const response = deferred<Response>();
  const payloads: string[] = [];
  context.mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => {
    payloads.push(String(init.body));
    return response.promise;
  });
  const hook = await mountHook(context, () => useEddOutbox(profile));
  const { command, preview } = preset();
  let sending!: Promise<boolean>;
  await act(async () => {
    sending = hook.value.send(command, preview);
  });
  assert.equal(hook.value.messages.length, 1);
  assert.equal(hook.value.messages[0].edd?.text, 'Original draft');
  assert.equal(hook.value.messages[0].delivery, 'sending');
  assert.equal(await hook.value.retry(command.requestId), false);
  assert.equal(payloads.length, 1);
  await act(async () => {
    response.reject(new Error('Offline'));
    await sending;
  });
  assert.equal(hook.value.messages[0].delivery, 'failed');
  assert.equal(hook.value.messages[0].deliveryError, 'Offline');
  assert.equal(hook.value.messages[0].edd?.text, 'Original draft');
  context.mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => {
    payloads.push(String(init.body));
    return Response.json({ message: { ...preview, id: 'saved' } });
  });
  await act(async () => {
    assert.equal(await hook.value.retry(command.requestId), true);
  });
  assert.equal(payloads[0], payloads[1]);
  assert.equal(hook.value.messages.length, 1);
  assert.equal(hook.value.messages[0]._id, 'saved');
  assert.equal(hook.value.messages[0].delivery, undefined);
});

test('socket confirmation wins over a lost HTTP response without duplicates or false failures', async (context) => {
  const response = deferred<Response>();
  context.mock.method(globalThis, 'fetch', () => response.promise);
  const hook = await mountHook(context, () => useEddOutbox(profile));
  const { command, preview } = preset();
  let sending!: Promise<boolean>;
  await act(async () => {
    sending = hook.value.send(command, preview);
  });
  const saved: ChatMessage = {
    ...hook.value.messages[0],
    _id: 'saved',
    edd: { ...preview, id: 'saved' },
  };
  await act(async () => {
    hook.value.confirm({ ...saved, sessionId: 'other-session' });
  });
  assert.equal(hook.value.messages.length, 1);
  await act(async () => {
    hook.value.confirm(saved);
    hook.value.confirm(saved);
  });
  assert.equal(hook.value.messages.length, 0);
  let success = false;
  await act(async () => {
    response.reject(new Error('Response lost'));
    success = await sending;
  });
  assert.equal(success, true);
  assert.equal(hook.value.messages.length, 0);
  assert.equal(mergeChatMessages(hook.value.messages, [saved]).length, 1);
});

test('HTTP confirmation merges with the later socket receipt, preserving its delivered state', async (context) => {
  const { command, preview } = preset();
  context.mock.method(globalThis, 'fetch', async () =>
    Response.json({ message: { ...preview, id: 'saved' } }),
  );
  const hook = await mountHook(context, () => useEddOutbox(profile));
  await act(async () => {
    await hook.value.send(command, preview);
  });
  const saved = {
    ...hook.value.messages[0],
    edd: { ...preview, id: 'saved', deliveredAt: '2026-11-28T12:00:01Z' },
  };
  const merged = mergeChatMessages(hook.value.messages, [saved]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].edd?.deliveredAt, saved.edd.deliveredAt);
  await act(async () => hook.value.confirm(saved));
  assert.equal(hook.value.messages.length, 0);
});

test('confirmed saves invalidate older GETs and survive a failed background refresh', async (context) => {
  const initial = deferred<Response>();
  context.mock.method(globalThis, 'fetch', () => initial.promise);
  const hook = await mountHook(context, () => useDisResource('/resource', { name: 'old' }));
  let staleRead!: Promise<void>;
  await act(async () => {
    staleRead = hook.value.refresh();
  });
  await act(async () => hook.value.applyConfirmed(() => ({ name: 'saved' })));
  await act(async () => {
    initial.resolve(Response.json({ name: 'stale' }));
    await staleRead;
  });
  assert.equal(hook.value.value.name, 'saved');
  context.mock.method(globalThis, 'fetch', async () => {
    throw new Error('Refresh unavailable');
  });
  await act(async () => hook.value.refresh());
  assert.equal(hook.value.value.name, 'saved');
  assert.equal(hook.value.error, 'Refresh unavailable');
});

test('a save response from a previous scope cannot update the newly selected resource', async (context) => {
  context.mock.method(globalThis, 'fetch', async () => Response.json({ name: 'server' }));
  let url = '/a';
  const hook = await mountHook(context, () => useDisResource(url, { name: 'initial' }));
  const oldCommit = hook.value.applyConfirmed;
  url = '/b';
  await hook.render();
  await act(async () => oldCommit(() => ({ name: 'wrong-scope' })));
  assert.notEqual(hook.value.value.name, 'wrong-scope');
});

async function settleTimers() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
}

test('two consumers share one GET and confirmed updates without stale response rollback', async (context) => {
  let calls = 0;
  const pending = deferred<Response>();
  context.mock.method(globalThis, 'fetch', () => {
    calls++;
    return pending.promise;
  });
  const view = await mountHook(context, () => ({
    first: useDisResource('/shared', { name: 'initial' }),
    second: useDisResource('/shared', { name: 'initial' }),
  }));
  await settleTimers();
  assert.equal(calls, 1);
  await act(async () => view.value.first.applyConfirmed(() => ({ name: 'confirmed' })));
  assert.equal(view.value.second.value.name, 'confirmed');
  await act(async () => pending.resolve(Response.json({ name: 'obsolete' })));
  assert.equal(view.value.first.value.name, 'confirmed');
  assert.equal(view.value.second.value.name, 'confirmed');
});

test('hidden workspaces abort pending reads and defer invalidation until visible', async (context) => {
  let visible = true;
  let calls = 0;
  let signal: AbortSignal | undefined;
  context.mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => {
    calls++;
    signal = init.signal as AbortSignal;
    if (calls > 1) return Response.json({ name: 'fresh' });
    return new Promise<Response>((_resolve, reject) =>
      signal!.addEventListener('abort', () => reject(new Error('aborted'))),
    );
  });
  let current!: ReturnType<typeof useDisResource<{ name: string }>>;
  function Consumer() {
    current = useDisResource('/visibility', { name: 'draft' });
    return null;
  }
  const view = await mountHook(
    context,
    () => null,
    () => createElement(DisReadVisibility, { active: visible }, createElement(Consumer)),
  );
  await settleTimers();
  visible = false;
  await view.render();
  assert.equal(signal?.aborted, true);
  await act(async () => invalidateDisReads(['/visibility']));
  await settleTimers();
  assert.equal(calls, 1);
  assert.equal(current.value.name, 'draft');
  visible = true;
  await view.render();
  await settleTimers();
  assert.equal(calls, 2);
  assert.equal(current.value.name, 'fresh');
});

test('collection events refresh only dependent cached resources', async (context) => {
  const calls = new Map<string, number>();
  context.mock.method(globalThis, 'fetch', async (url: unknown) => {
    const key = String(url);
    calls.set(key, (calls.get(key) ?? 0) + 1);
    return Response.json({ items: [calls.get(key)] });
  });
  await mountHook(context, () => ({
    documents: useDisResource('/api/dis/documents', { items: [] }),
    lines: useDisResource('/api/dis/lines?placeId=1', { items: [] }),
  }));
  await settleTimers();
  await act(async () => invalidateDisReads(pathsForCollection('documents')));
  await settleTimers();
  assert.equal(calls.get('/api/dis/documents'), 2);
  assert.equal(calls.get('/api/dis/lines?placeId=1'), 1);
  await act(async () => invalidateDisReads());
  await settleTimers();
  assert.equal(calls.get('/api/dis/documents'), 3, 'Reconnect resynchronizes cached reads');
  assert.equal(calls.get('/api/dis/lines?placeId=1'), 2);
});

test('read timeout aborts the HTTP request and exposes a recovery error', async (context) => {
  let fireTimeout = () => {};
  let signal: AbortSignal | undefined;
  const schedule = globalThis.setTimeout;
  context.mock.method(globalThis, 'setTimeout', ((...args: Parameters<typeof setTimeout>) => {
    if (args[1] === 12000) {
      fireTimeout = () => (args[0] as () => void)();
      return schedule(() => {}, 60000);
    }
    return schedule(...args);
  }) as typeof setTimeout);
  context.mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => {
    signal = init.signal as AbortSignal;
    return new Promise<Response>((_resolve, reject) =>
      signal!.addEventListener('abort', () => reject(new Error('aborted'))),
    );
  });
  const view = await mountHook(context, () => useDisResource('/timeout', {}));
  await settleTimers();
  await act(async () => fireTimeout());
  assert.equal(signal?.aborted, true);
  assert.match(view.value.error || '', /Načítanie trvalo/);
});

test('clearing authentication discards cached data and ignores a previous user save response', async (context) => {
  context.mock.method(globalThis, 'fetch', async () => Response.json({ name: 'previous user' }));
  const view = await mountHook(context, () => useDisResource('/private', { name: '' }));
  await settleTimers();
  const commit = view.value.applyConfirmed;
  await act(async () => {
    clearDisToken();
    commit(() => ({ name: 'must not leak' }));
  });
  assert.notEqual(view.value.value.name, 'must not leak');
});
const shift: PlannedShift = {
  $id: 'shift',
  title: 'Morning',
  date: '2026-11-28',
  startTime: '08:00',
  endTime: '10:30',
  status: 'open',
  plan: null,
};
const manager = { ...profile, role: 'dispatcher_manager' as const };
function authenticated(element: ReactNode) {
  return createElement(MemoryRouter, null, createElement(DisAuthProvider, null, element));
}

test('attendance changes immediately, locks only that row and rolls back with its error', async (context) => {
  const update = deferred<Response>();
  const bookings = ['one', 'two'].map(($id) => ({
    $id,
    shiftId: 'shift',
    userId: $id,
    userName: $id,
    assignedRole: 'dispatcher',
    assignedLocation: 'A',
    attendance: 'registered',
  }));
  context.mock.method(account, 'get', async () => ({ $id: 'operator' }));
  context.mock.method(globalThis, 'fetch', async (url: unknown, init: RequestInit) => {
    const path = String(url);
    if (path.includes('/profile')) return Response.json({ profile: manager });
    if (init.method === 'POST') return update.promise;
    if (path.includes('shiftId=')) return Response.json({ bookings, plan: null });
    if (path.endsWith('/shifts')) return Response.json({ shifts: [shift] });
    if (path.includes('/places')) return Response.json({ places: [] });
    if (path.includes('/staff')) return Response.json({ profiles: [manager] });
    throw new Error(`Unexpected request: ${path}`);
  });
  const view = await mountHook(
    context,
    () => null,
    () => authenticated(createElement(ShiftManagementView)),
  );
  await settleTimers();
  await settleTimers();
  const selects = [...view.container.querySelectorAll<TestSelect>('tbody select')];
  assert.equal(selects.length, 2);
  await act(async () => {
    selects[0].value = 'present';
    selects[0].dispatchEvent(new view.window.Event('change', { bubbles: true }));
  });
  assert.equal(selects[0].value, 'present');
  assert.equal(selects[0].disabled, true);
  assert.equal(selects[1].disabled, false);
  await act(async () =>
    update.resolve(Response.json({ error: 'Attendance rejected' }, { status: 409 })),
  );
  assert.equal(selects[0].value, 'registered');
  assert.equal(selects[0].disabled, false);
  assert.match(view.window.document.body.textContent, /one: Attendance rejected/);
  assert.equal(selects[0].getAttribute('aria-invalid'), 'true');
});

test('assignment uses a local selection, keeps the confirmed plan untouched and restores on rejection', async (context) => {
  const update = deferred<Response>();
  const plan: ShiftPlan = {
    placeId: '1',
    placeName: 'Network',
    stations: [{ stationId: 'a', name: 'A' }],
    trains: [],
    assignments: [],
  };
  const commits: ShiftPlan[] = [];
  context.mock.method(globalThis, 'fetch', async (url: unknown, init: RequestInit) => {
    const path = String(url);
    if (init.method === 'POST') return update.promise;
    if (path.includes('/places')) return Response.json({ places: [] });
    if (path.includes('/staff')) return Response.json({ profiles: [manager] });
    if (path.includes('/timetables')) return Response.json({ timetables: [] });
    throw new Error(`Unexpected request: ${path}`);
  });
  const view = await mountHook(
    context,
    () => null,
    () =>
      createElement(ShiftPlanView, {
        shift: { ...shift, plan },
        canManage: true,
        onPlan: (saved) => commits.push(saved),
      }),
  );
  await settleTimers();
  const select = view.container.querySelector<TestSelect>('tbody select')!;
  assert.equal(select.value, '');
  await act(async () => {
    select.value = manager.userId;
    select.dispatchEvent(new view.window.Event('change', { bubbles: true }));
  });
  assert.equal(select.value, manager.userId);
  assert.equal(select.disabled, true);
  assert.equal(commits.length, 0);
  assert.equal(plan.assignments.length, 0);
  await act(async () =>
    update.resolve(Response.json({ error: 'Already assigned elsewhere' }, { status: 409 })),
  );
  assert.equal(select.value, '');
  assert.equal(select.disabled, false);
  assert.equal(commits.length, 0);
  assert.match(view.window.document.body.textContent, /Already assigned elsewhere/);
  assert.doesNotMatch(view.container.textContent, /Already assigned elsewhere/);
});

test('document save finishes from its response while list refresh is still pending, and a refresh failure keeps the save', async (context) => {
  const refresh = deferred<Response>();
  const original = {
    $id: 'doc',
    title: 'Original title',
    category: 'spp',
    contentMarkdown: 'Content',
    isPublished: true,
    authorName: 'Operator',
    $updatedAt: '2026-11-28T12:00:00Z',
  };
  const saved = { ...original, title: 'Confirmed title' };
  let reads = 0;
  context.mock.method(account, 'get', async () => ({ $id: 'operator' }));
  context.mock.method(globalThis, 'fetch', async (url: unknown, init: RequestInit) => {
    const path = String(url);
    if (path.includes('/profile')) return Response.json({ profile: manager });
    if (path.includes('/documents')) {
      if (init.method === 'POST') return Response.json({ document: saved });
      if (++reads === 1) return Response.json({ documents: [original] });
      return refresh.promise;
    }
    throw new Error(`Unexpected request: ${path}`);
  });
  const view = await mountHook(
    context,
    () => null,
    () => authenticated(createElement(DocumentCenterView)),
  );
  await settleTimers();
  await settleTimers();
  const edit = [...view.container.querySelectorAll('button')].find((button) =>
    button.textContent.includes('Upravi'),
  )!;
  assert.ok(edit);
  await act(async () => edit.click());
  const form = view.container.querySelector('form')!;
  assert.ok(form);
  await act(async () =>
    form.dispatchEvent(new view.window.Event('submit', { bubbles: true, cancelable: true })),
  );
  assert.equal(view.container.querySelector('form'), null);
  assert.match(view.container.textContent, /Confirmed title/);
  assert.equal(reads, 2);
  await act(async () =>
    refresh.resolve(Response.json({ error: 'Refresh unavailable' }, { status: 503 })),
  );
  assert.match(view.container.textContent, /Confirmed title/);
  assert.match(
    view.window.document.body.querySelector('[role="alert"]')!.textContent,
    /Refresh unavailable/,
  );
});

test('staff assessment uses the confirmed profile and closes the dialog without another staff fetch', async (context) => {
  const employee = {
    ...profile,
    $id: 'employee',
    trainingStage: 'cadet',
    strikes: 0,
    callsign: '101',
  };
  const saved = { ...employee, trainingStage: 'certified', strikes: 2 };
  let reads = 0;
  context.mock.method(account, 'get', async () => ({ $id: 'operator' }));
  context.mock.method(globalThis, 'fetch', async (url: unknown, init: RequestInit) => {
    const path = String(url);
    if (path.includes('/profile')) return Response.json({ profile: manager });
    if (path.includes('/staff')) {
      if (init.method === 'POST') return Response.json({ profile: saved });
      reads++;
      return Response.json({ profiles: [employee] });
    }
    throw new Error(`Unexpected request: ${path}`);
  });
  const view = await mountHook(
    context,
    () => null,
    () => authenticated(createElement(StaffManagementView)),
  );
  await settleTimers();
  await settleTimers();
  const edit = view.container.querySelector<TestButton>('tbody button')!;
  assert.ok(edit);
  await act(async () => edit.click());
  const form = view.container.querySelector('dialog form')!;
  assert.ok(form);
  await act(async () =>
    form.dispatchEvent(new view.window.Event('submit', { bubbles: true, cancelable: true })),
  );
  assert.equal(view.container.querySelector('dialog'), null);
  assert.equal(reads, 1);
  assert.match(view.container.querySelector('tbody')!.textContent, /2/);
});

test('action feedback updates the shared status area without inserting content into the workspace', async (context) => {
  let message = '';
  let error = false;
  const view = await mountHook(
    context,
    () => null,
    () =>
      createElement(
        DispatcherFeedbackProvider,
        null,
        createElement(
          'main',
          { id: 'workspace' },
          'Controls',
          createElement(ActionFeedback, { message, error }),
        ),
        createElement('footer', null, createElement(DispatcherFeedbackStatus)),
      ),
  );
  const workspace = view.container.querySelector('main')!;
  const original = workspace.innerHTML;
  message = 'Saved';
  await view.render();
  assert.equal(workspace.innerHTML, original);
  assert.equal(view.container.querySelector('footer')!.textContent, 'Saved');
  message = 'Save rejected';
  error = true;
  await view.render();
  assert.equal(workspace.innerHTML, original);
  assert.equal(view.container.querySelector('footer')!.textContent, 'Save rejected');
  assert.equal(
    view.container.querySelector('.dispatcher-feedback')!.getAttribute('data-error'),
    'true',
  );
  assert.equal(view.window.document.querySelector('.runtime-feedback'), null);
});

test('standalone feedback is placed outside the workspace as a fixed feedback area', async (context) => {
  let message = '';
  const view = await mountHook(
    context,
    () => null,
    () => createElement('main', null, 'Controls', createElement(ActionFeedback, { message })),
  );
  const original = view.container.innerHTML;
  message = 'Saved';
  await view.render();
  assert.equal(view.container.innerHTML, original);
  assert.equal(view.window.document.body.querySelector('.runtime-feedback')!.textContent, 'Saved');
  message = '';
  await view.render();
  assert.equal(view.window.document.body.querySelector('.runtime-feedback'), null);
});

test('shared page chrome remains mounted when workspace content and loading state change', async (context) => {
  let loaded = false;
  const view = await mountHook(
    context,
    () => null,
    () =>
      createElement(
        WorkspacePage,
        {
          title: 'Documents',
          icon: 'documents',
          toolbar: createElement('button', { disabled: !loaded }, 'Save'),
        },
        loaded
          ? createElement('form', null, createElement('input', { defaultValue: 'Draft' }))
          : 'Loading',
      ),
  );
  const caption = view.container.querySelector('.workspace-page-caption');
  const toolbar = view.container.querySelector('.workspace-page-toolbar');
  const body = view.container.querySelector('.workspace-page-body')!;
  assert.ok(caption);
  assert.ok(toolbar);
  assert.equal(body.contains(caption), false);
  assert.equal(body.contains(toolbar), false);
  loaded = true;
  await view.render();
  assert.equal(view.container.querySelector('.workspace-page-caption'), caption);
  assert.equal(view.container.querySelector('.workspace-page-toolbar'), toolbar);
  assert.equal(body.querySelector('input')!.value, 'Draft');
  assert.equal(toolbar.querySelector('button')!.disabled, false);
});

test('shared page reserves its action row even when it has no actions', async (context) => {
  const view = await mountHook(
    context,
    () => null,
    () =>
      createElement(
        WorkspacePage,
        {
          title: 'Settings',
          icon: 'settings',
        },
        'Preferences',
      ),
  );
  assert.ok(view.container.querySelector('.workspace-page-toolbar'));
  assert.ok(view.container.querySelector('.workspace-page-body.is-scrollable'));
});

for (const outcome of ['completed', 'failed'] as const) {
  test(`route buttons retire socket-confirmed previews when HTTP is lost (${outcome})`, async (context) => {
    const layout = createInitialStationLayout(5, 1, tiles, stateGroups);
    const source = placePieceAt(layout, 'departureButton', 0, 0, tiles, stateGroups)!;
    const target = placePieceAt(layout, 'shuntButton', 3, 0, tiles, stateGroups)!;
    let station = stationDocumentSchema.parse({
      _id: 'station',
      sessionId: 'session',
      stationId: 'station',
      revision: 0,
      layout,
      runtime: {
        pendingActions: {},
        activeTrainRoutes: {},
        switchAlignments: {},
        lineblockPremainLinks: {},
        premainSignalStates: {},
        routeSelection: null,
      },
      createdAt: '',
      updatedAt: '',
    }) as StationDocument;
    const requests: {
      command: RouteInteractCommand;
      response: ReturnType<typeof deferred<Response>>;
    }[] = [];
    const errors: (string | null)[] = [];
    context.mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => {
      const response = deferred<Response>();
      requests.push({ command: JSON.parse(init.body as string), response });
      return response.promise;
    });
    const view = await mountHook(
      context,
      () => null,
      () =>
        createElement(StationRuntimeBoard, {
          station,
          onErrorChange: (message) => errors.push(message),
          onStationSnapshot: (snapshot) => {
            station = snapshot;
          },
          onLineblockSnapshots: () => {},
        }),
    );
    const buttonFor = (id: string, normal = false) => {
      const buttons = [...view.container.querySelectorAll<TestButton>('button[aria-label]')];
      const button = buttons.find(
        (button) =>
          button.getAttribute('aria-label')?.endsWith(id) && (!normal || button.style.width === ''),
      );
      assert.ok(button, `missing route control ${id}`);
      return button;
    };
    const sourceButton = [
      ...view.container.querySelectorAll<TestButton>('button[aria-label]'),
    ].find(
      (button) =>
        button.getAttribute('aria-label')?.endsWith(source) && button.style.left === '0px',
    )!;
    assert.ok(sourceButton);
    const click = async (button: TestButton) =>
      act(async () => button.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })));
    await click(sourceButton);
    assert.equal(requests.length, 1);
    const first = requests[0].command;
    station = structuredClone(station);
    station.revision++;
    station.runtime.routeSelection = {
      mode: 'build',
      routeType: 'normal',
      sourcePieceId: source,
      sourcePieceType: 'departureButton',
      sourceControl: 'normal',
      selectedAt: '',
      commandId: first.commandId,
    };
    station.layout.pieces[source].state.groups.button = { state: 'departure', variant: 'blinking' };
    await view.render();
    await click(buttonFor(target));
    assert.equal(requests.length, 2);
    const second = requests[1].command;
    await click(buttonFor(target));
    assert.equal(requests.length, 2, 'duplicate target clicks must not submit another request');
    station = structuredClone(station);
    station.revision++;
    station.runtime.routeSelection = null;
    station.runtime.pendingActions[second.commandId] = {
      id: second.commandId,
      type: 'route:build-normal',
      status: 'queued',
      sessionId: 'session',
      stationId: 'station',
      issuedAt: '',
      startedAt: null,
      dueAt: '',
      finishedAt: null,
      payload: {
        preparing: true,
        sourcePieceId: source,
        targetPieceId: target,
        routeType: 'normal',
      },
    };
    station.layout.pieces[target].state.groups.button = { state: 'shunt', variant: 'blinking' };
    await view.render();
    station = structuredClone(station);
    station.revision++;
    station.runtime.pendingActions = {};
    station.layout.pieces[source].state.groups.button = { state: 'default', variant: 'normal' };
    station.layout.pieces[target].state.groups.button = { state: 'default', variant: 'normal' };
    if (outcome === 'failed')
      station.runtime.lastRouteBuildFailure = {
        actionId: second.commandId,
        message: 'No valid route could be found for the selected endpoints.',
      };
    await view.render();
    const endpointSvgs = view.container.querySelectorAll(
      'svg[data-tile-key="departureButton"], svg[data-tile-key="shuntButton"]',
    );
    assert.equal(endpointSvgs.length, 2);
    for (const svg of endpointSvgs)
      assert.ok(
        !svg.getAttribute('style')?.includes('infinite'),
        'retired previews must not start blinking again',
      );
    assert.equal(
      buttonFor(target).disabled,
      false,
      'socket completion releases the HTTP interaction lock',
    );
    await click(sourceButton);
    assert.equal(
      requests.length,
      3,
      'another route can start before earlier HTTP responses finish',
    );
    await act(async () => requests[2].response.resolve(Response.json({ station })));
    await act(async () => {
      requests[1].response.reject(new Error('HTTP response lost'));
      requests[0].response.reject(new Error('first HTTP response lost'));
    });
    assert.ok(
      !errors.some((error) => error?.includes('HTTP response lost')),
      'socket confirmation takes precedence over HTTP failure',
    );
  });
}

test('odhlaska is silent; real approaches play once with autoplay recovery and duplicate suppression', async (context) => {
  const layout = createInitialStationLayout(4, 3, tiles, stateGroups);
  const block = placePieceAt(layout, 'lineblock', 0, 0, tiles, stateGroups)!;
  layout.pieces[block].state.groups.lineblock.state = 'receivingAwaitingConfirmation';
  let station = stationDocumentSchema.parse({
    _id: 'bell-station',
    sessionId: 'bell-session',
    stationId: 'a',
    layout,
    revision: 1,
    createdAt: '',
    updatedAt: '',
    runtime: {
      approachBellTokens: { [block + ':odhlaska']: 'crossing-1' },
      pendingActions: {},
      lineblockPremainLinks: {},
      premainSignalStates: {},
      routeSelection: null,
      activeTrainRoutes: {},
      switchAlignments: {},
    },
  });
  let plays = 0,
    pauses = 0;
  const sounds: TestAudio[] = [];
  class TestAudio {
    onended: (() => void) | null = null;
    constructor() {
      sounds.push(this);
    }
    volume = 0;
    loop = false;
    async play() {
      if (++plays === 1) throw new Error('Autoplay blocked');
    }
    pause() {
      pauses++;
    }
    removeAttribute() {}
    load() {}
  }
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'Audio');
  Object.defineProperty(globalThis, 'Audio', { configurable: true, value: TestAudio });
  context.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'Audio', descriptor);
    else Reflect.deleteProperty(globalThis, 'Audio');
  });
  const view = await mountHook(
    context,
    () => null,
    () => createElement(ApproachBell, { station, enabled: true }),
  );
  assert.equal(plays, 0, 'pending odhlaska on mount creates no audio');
  assert.doesNotMatch(view.window.document.body.textContent || '', /Odhláška/);
  station.runtime.approachBellTokens[block + ':odhlaska'] = 'crossing-2';
  station = structuredClone(station);
  await view.render();
  assert.equal(plays, 0, 'new odhlaska token creates no audio');
  station.layout.pieces[block].state.groups.lineblock.state = 'receivingFree';
  station = structuredClone(station);
  await view.render();
  assert.equal(plays, 0);
  assert.doesNotMatch(view.window.document.body.textContent || '', /Odhláška/);
  station.runtime.approachBellTokens = {};
  station = structuredClone(station);
  await view.render();
  station.runtime.approachBellTokens = { [block]: 'new-approach' };
  station = structuredClone(station);
  await view.render();
  assert.equal(plays, 1, 'real predhlaska attempts playback');
  await act(async () => view.window.dispatchEvent(new view.window.Event('pointerdown')));
  assert.equal(plays, 2, 'blocked approach retries on a real user gesture');
  assert.doesNotMatch(view.window.document.body.textContent || '', /Predhláška/);
  assert.equal(sounds.at(-1)!.loop, false);
  const approachPlays = plays;
  station.runtime.approachBellTokens[block + ':odhlaska'] = 'crossing-3';
  station.layout.pieces[block].state.groups.lineblock.state = 'receivingAwaitingConfirmation';
  station = structuredClone(station);
  await view.render();
  assert.equal(plays, approachPlays, 'odhlaska cannot interrupt or restart a real approach');
  await act(async () => view.window.dispatchEvent(new view.window.Event('pointerdown')));
  station = structuredClone(station);
  await view.render();
  assert.equal(
    plays,
    approachPlays,
    'successful predhlaska must not replay on clicks or duplicate snapshots',
  );
  await act(async () => sounds.at(-1)!.onended?.());
  station.runtime.approachBellTokens = { [block]: 'another-approach' };
  station = structuredClone(station);
  await view.render();
  assert.equal(plays, approachPlays + 1, 'a new notification plays once again');
  const pausesBeforeAcknowledgement = pauses;
  station.runtime.approachBellTokens = {}; // panel's acknowledge-bell command removes the token
  station = structuredClone(station);
  await view.render();
  assert.ok(pauses > pausesBeforeAcknowledgement);
  assert.doesNotMatch(view.window.document.body.textContent || '', /Predhláška/);
});

test('double right-click submits only emergency reset and suppresses duplicate commands while HTTP is delayed', async (context) => {
  const layout = createInitialStationLayout(4, 3, tiles, stateGroups);
  placePieceAt(layout, 'lineblock', 0, 0, tiles, stateGroups);
  const station = stationDocumentSchema.parse({
    _id: 'reset-station',
    sessionId: 'reset-session',
    stationId: 'a',
    layout,
    revision: 1,
    createdAt: '',
    updatedAt: '',
    runtime: {
      pendingActions: {},
      lineblockPremainLinks: {},
      premainSignalStates: {},
      routeSelection: null,
      activeTrainRoutes: {},
      switchAlignments: {},
    },
  });
  const response = deferred<Response>();
  const commands: { type: string }[] = [];
  context.mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => {
    commands.push(JSON.parse(init.body as string));
    return response.promise;
  });
  const view = await mountHook(
    context,
    () => null,
    () =>
      createElement(StationRuntimeBoard, {
        station,
        onErrorChange: () => {},
        onStationSnapshot: () => {},
        onLineblockSnapshots: () => {},
      }),
  );
  Object.defineProperty(view.window, 'confirm', { configurable: true, value: () => true });
  const button = view.container.querySelector<TestButton>('button[title^="Dvojité"]')!;
  assert.ok(button);
  const rightClick = () =>
    button.dispatchEvent(
      new view.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true }),
    );
  await act(async () => {
    rightClick();
    rightClick();
  });
  assert.deepEqual(
    commands.map((command) => command.type),
    ['lineblock:emergency-reset'],
  );
  await act(async () => {
    rightClick();
    rightClick();
  });
  assert.equal(commands.length, 1);
  await act(async () =>
    response.resolve(Response.json({ localStation: station, remoteStation: station })),
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 450));
  });
  assert.equal(commands.length, 1, 'double right-click cancelled the delayed single-click action');
});

test('lineblock buzzer uses confirmed transitions, deduplicates snapshots and stops cancelled requests', async (context) => {
  const layout = createInitialStationLayout(15, 4, tiles, stateGroups);
  const ah83 = placePieceAt(layout, 'lineblockAhSig', 0, 0, tiles, stateGroups)!;
  const ah82 = placePieceAt(layout, 'lineblockAhNoSig', 8, 0, tiles, stateGroups)!;
  layout.pieces[ah83].state.groups.lineblock.state = 'sendingFree';
  let station = stationDocumentSchema.parse({
    _id: 'audio',
    sessionId: 'audio',
    stationId: 'a',
    layout,
    revision: 0,
    createdAt: '',
    updatedAt: '',
    runtime: {
      pendingActions: {},
      lineblockPremainLinks: {},
      premainSignalStates: {},
      routeSelection: null,
      activeTrainRoutes: {},
      switchAlignments: {},
    },
  });
  const sounds: TestAudio[] = [];
  class TestAudio {
    volume = 0;
    loop = false;
    plays = 0;
    pauses = 0;
    constructor(public src: string) {
      sounds.push(this);
    }
    async play() {
      this.plays++;
      if (this.src.includes('request') && this.plays === 1) throw new Error('Autoplay blocked');
    }
    pause() {
      this.pauses++;
    }
    removeAttribute() {}
    load() {}
  }
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'Audio');
  Object.defineProperty(globalThis, 'Audio', { configurable: true, value: TestAudio });
  context.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'Audio', descriptor);
    else Reflect.deleteProperty(globalThis, 'Audio');
  });
  const view = await mountHook(
    context,
    () => null,
    () => createElement(LineblockBuzzer, { station, enabled: true }),
  );
  assert.equal(sounds.length, 0, 'old consent on load is silent');
  station.layout.pieces[ah83].state.groups.lineblock.state = 'default';
  station = structuredClone(station);
  await view.render();
  station.layout.pieces[ah83].state.groups.lineblock.state = 'sendingFree';
  station = structuredClone(station);
  await view.render();
  assert.equal(sounds.length, 1);
  assert.match(sounds[0].src, /lineblock-consent/);
  assert.equal(sounds[0].loop, false);
  station = structuredClone(station);
  await view.render();
  assert.equal(sounds.length, 1, 'poll does not repeat receipt');
  station.layout.pieces[ah82].state.groups.ahConsent.state = 'requested';
  station = structuredClone(station);
  await view.render();
  assert.equal(sounds.length, 2);
  assert.equal(sounds[1].loop, true);
  assert.match(view.window.document.body.textContent || '', /zablokovaný/);
  await act(async () => {
    view.window.dispatchEvent(new view.window.Event('pointerdown'));
  });
  assert.equal(sounds[1].plays, 2);
  assert.doesNotMatch(view.window.document.body.textContent || '', /zablokovaný/);
  station = structuredClone(station);
  await view.render();
  assert.equal(sounds.length, 2, 'poll does not restart looping request');
  station.layout.pieces[ah82].state.groups.ahConsent.state = 'sending';
  station = structuredClone(station);
  await view.render();
  assert.ok(sounds[1].pauses > 0);
  await act(async () => {
    view.window.dispatchEvent(new view.window.Event('pointerdown'));
  });
  assert.equal(sounds[1].plays, 2, 'cancelled request must not retry on later clicks');
  station = { ...station, stationId: 'b' };
  await view.render();
  assert.ok(sounds[0].pauses > 0);
});

test('lineblock continuous buffer loops once without restarting on repeated play', async (context) => {
  const sources: {
    loop: boolean;
    starts: number;
    stops: number;
    buffer?: unknown;
    connect: () => void;
    disconnect: () => void;
    start: () => void;
    stop: () => void;
  }[] = [];
  let closes = 0;
  class TestContext {
    destination = {};
    createGain() {
      return { gain: { value: 0 }, connect() {}, disconnect() {} };
    }
    createBufferSource() {
      const source = {
        loop: false,
        starts: 0,
        stops: 0,
        connect() {},
        disconnect() {},
        start() {
          this.starts++;
        },
        stop() {
          this.stops++;
        },
      };
      sources.push(source);
      return source;
    }
    async resume() {}
    async close() {
      closes++;
    }
    async decodeAudioData() {
      return {};
    }
  }
  const audioDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'AudioContext');
  const originalFetch = globalThis.fetch;
  Object.defineProperty(globalThis, 'AudioContext', { configurable: true, value: TestContext });
  globalThis.fetch = async () =>
    ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) }) as Response;
  context.after(() => {
    globalThis.fetch = originalFetch;
    if (audioDescriptor) Object.defineProperty(globalThis, 'AudioContext', audioDescriptor);
    else Reflect.deleteProperty(globalThis, 'AudioContext');
  });
  const player = createLineblockRequestPlayer();
  await Promise.all([player.play(), player.play()]);
  await player.play();
  assert.equal(sources.length, 1);
  assert.equal(sources[0].loop, true);
  assert.equal(sources[0].starts, 1, 'no seek/restart between repetitions or retry clicks');
  player.stop();
  player.stop();
  await player.play();
  assert.equal(sources[0].stops, 1);
  assert.equal(closes, 1);
  assert.equal(sources.length, 1);
});

test('Studio pairing locks duplicate clicks, aborts hidden reads and ignores their late reports', async (context) => {
  const { default: StudioConnection } = await import('@/app/components/linker/StudioConnection');
  const creation = deferred<Response>();
  const pendingStatus = deferred<Response>();
  let creates = 0;
  let statusSignal: AbortSignal | undefined;
  let active = true;
  const reports: string[][] = [];
  const manifest = { pieces: [], selection: [] };
  context.mock.method(globalThis, 'fetch', async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    if (body.action === 'create') {
      creates++;
      return creation.promise;
    }
    if (body.action === 'status') {
      statusSignal = init?.signal ?? undefined;
      return pendingStatus.promise;
    }
    throw new Error(`Unexpected Studio command ${body.action}`);
  });
  const view = await mountHook(
    context,
    () => null,
    () =>
      createElement(
        DisReadVisibility,
        { active },
        createElement(StudioConnection, {
          manifest,
          onLinked: (keys) => reports.push(keys),
          onNext: () => {},
        }),
      ),
  );
  const connect = view.container.querySelector('button')!;
  await act(async () => {
    connect.click();
    connect.click();
  });
  assert.equal(creates, 1, 'one pairing session for duplicate clicks before rerender');
  await act(async () =>
    creation.resolve(
      Response.json({
        id: 'pair-session',
        code: 'abcdefghijklmnop',
        pairUntil: '2099-01-01',
        expiresAt: '2099-01-01',
        revision: 0,
      }),
    ),
  );
  assert(statusSignal && !statusSignal.aborted);
  active = false;
  await view.render();
  assert(statusSignal.aborted, 'hiding the workspace cancels the real request');
  const before = reports.length;
  await act(async () =>
    pendingStatus.resolve(
      Response.json({
        paired: true,
        connected: true,
        revision: 0,
        report: { linked: ['old-station/old-piece'], dirty: false },
      }),
    ),
  );
  assert.equal(reports.length, before, 'a late hidden response must not restore stale coverage');
});

test('Studio selection sync uses the newest draft after a delayed status read', async (context) => {
  const { default: StudioConnection } = await import('@/app/components/linker/StudioConnection');
  const status = deferred<Response>();
  const initial = { pieces: [], selection: [{ stationId: 'station-a', pieceId: 'old' }] };
  let manifest = initial;
  const writes: unknown[] = [];
  context.mock.method(globalThis, 'fetch', async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    if (body.action === 'create')
      return Response.json({ id: 'pair-session', code: 'abcdefghijklmnop', revision: 0 });
    if (body.action === 'status') return status.promise;
    if (body.action === 'update') {
      writes.push(body.manifest);
      return Response.json({ revision: 1 });
    }
    throw new Error(`Unexpected Studio command ${body.action}`);
  });
  const view = await mountHook(
    context,
    () => null,
    () => createElement(StudioConnection, { manifest, onLinked: () => {}, onNext: () => {} }),
  );
  await act(async () => view.container.querySelector('button')!.click());
  manifest = { pieces: [], selection: [{ stationId: 'station-b', pieceId: 'new' }] };
  await view.render();
  await act(async () =>
    status.resolve(Response.json({ paired: true, connected: true, revision: 0, report: null })),
  );
  assert.deepEqual(
    writes,
    [manifest],
    'the old selection must never be published after a newer draft',
  );
});
