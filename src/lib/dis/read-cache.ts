import { reconnectDelay } from '../reconnect';

type Snapshot = {
  value: unknown;
  loading: boolean;
  error: string | null;
  requestedAt: number;
  receivedAt: number;
};
export type DisRead = {
  snapshot: Snapshot;
  initial: unknown;
  loaded: boolean;
  dirty: boolean;
  generation: number;
  failures: number;
  listeners: Set<() => void>;
  consumers: Map<symbol, number>;
  load?: (signal: AbortSignal) => Promise<unknown>;
  request?: Promise<void>;
  controller?: AbortController;
  interval?: ReturnType<typeof setInterval>;
  retry?: ReturnType<typeof setTimeout>;
};
const reads = new Map<string, DisRead>();
const staticPaths = new Set([
  '/api/dis/timetables',
  '/api/dis/session-timetables',
  '/api/dis/lines',
  '/api/dis/railway-network',
  '/api/dis/gvd-profiles',
  '/api/dis/places',
  '/api/dis/station-catalogue',
  '/api/dis/documents',
  '/api/dis/staff',
  '/api/dis/preferences',
]);

export function getDisRead(url: string, initial: unknown) {
  let read = reads.get(url);
  if (!read) {
    if (reads.size >= 128) {
      for (const [key, candidate] of reads) {
        if (!candidate.listeners.size && !candidate.consumers.size) reads.delete(key);
        if (reads.size < 128) break;
      }
    }
    read = {
      snapshot: { value: initial, loading: true, error: null, requestedAt: 0, receivedAt: 0 },
      initial,
      loaded: false,
      dirty: true,
      generation: 0,
      failures: 0,
      listeners: new Set(),
      consumers: new Map(),
    };
    reads.set(url, read);
  }
  return read;
}
function publish(read: DisRead, patch: Partial<Snapshot>) {
  read.snapshot = { ...read.snapshot, ...patch };
  for (const listener of read.listeners) listener();
}
export function applyConfirmedRead(read: DisRead, update: (previous: unknown) => unknown) {
  read.generation++;
  read.controller?.abort();
  read.request = undefined;
  clearTimeout(read.retry);
  read.loaded = true;
  read.dirty = false;
  read.failures = 0;
  publish(read, { value: update(read.snapshot.value), loading: false, error: null });
}
export function refreshDisRead(read: DisRead): Promise<void> {
  if (read.request) return read.request;
  if (!read.load || !read.consumers.size) return Promise.resolve();
  clearTimeout(read.retry);
  const generation = ++read.generation;
  const controller = new AbortController();
  read.controller = controller;
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 12000);
  const load = read.load;
  const requestedAt = Date.now();
  let onAbort = () => {};
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(controller.signal.reason);
    controller.signal.addEventListener('abort', onAbort, { once: true });
  });
  read.request = (async () => {
    try {
      const value = await Promise.race([load(controller.signal), aborted]);
      if (generation !== read.generation) return;
      read.loaded = true;
      read.dirty = false;
      read.failures = 0;
      publish(read, { value, loading: false, error: null, requestedAt, receivedAt: Date.now() });
    } catch (error) {
      if (generation !== read.generation) return;
      publish(read, {
        loading: false,
        error: timedOut
          ? 'Načítanie trvalo príliš dlho. Skúste to znova.'
          : error instanceof Error
            ? error.message
            : 'Údaje sa nepodarilo načítať.',
      });
      if (read.consumers.size)
        read.retry = setTimeout(() => void refreshDisRead(read), reconnectDelay(read.failures++));
    } finally {
      clearTimeout(timeout);
      controller.signal.removeEventListener('abort', onAbort);
      if (generation === read.generation) read.request = undefined;
    }
  })();
  return read.request;
}
export function subscribeDisRead(
  url: string,
  read: DisRead,
  listener: () => void,
  intervalMs: number,
  visible: boolean,
  load: (signal: AbortSignal) => Promise<unknown>,
) {
  const consumer = Symbol();
  read.listeners.add(listener);
  read.load = load;
  // Rarely changed read models use realtime invalidation plus a recovery recheck.
  if (visible)
    read.consumers.set(
      consumer,
      staticPaths.has(url.split('?')[0]) ? Math.max(60000, intervalMs) : intervalMs,
    );
  scheduleRead(read);
  const maxAge = staticPaths.has(url.split('?')[0]) ? Math.max(60000, intervalMs) : intervalMs;
  const initial =
    visible &&
    (read.dirty || !read.loaded || (maxAge > 0 && Date.now() - read.snapshot.receivedAt >= maxAge))
      ? setTimeout(() => void refreshDisRead(read), 0)
      : undefined;
  return () => {
    clearTimeout(initial);
    read.listeners.delete(listener);
    read.consumers.delete(consumer);
    scheduleRead(read);
  };
}
function scheduleRead(read: DisRead) {
  clearInterval(read.interval);
  const intervals = [...read.consumers.values()].filter((ms) => ms > 0);
  if (intervals.length)
    read.interval = setInterval(
      () => {
        if (!read.failures) void refreshDisRead(read);
      },
      Math.min(...intervals),
    );
  if (!read.consumers.size) {
    if (read.request) read.dirty = true;
    read.generation++;
    read.controller?.abort();
    read.request = undefined;
    clearTimeout(read.retry);
  }
}
export function isCurrentDisRead(url: string, read: DisRead) {
  return reads.get(url) === read;
}
export function invalidateDisReads(paths?: readonly string[]) {
  for (const [url, read] of reads) {
    if (paths && !paths.includes(url.split('?')[0])) continue;
    read.dirty = true;
    read.generation++;
    read.controller?.abort();
    read.request = undefined;
    clearTimeout(read.retry);
    if (read.consumers.size) read.retry = setTimeout(() => void refreshDisRead(read), 0);
  }
}
export function clearDisReads() {
  for (const read of reads.values()) {
    read.generation++;
    read.controller?.abort();
    clearInterval(read.interval);
    clearTimeout(read.retry);
    publish(read, { value: read.initial, error: null, loading: true });
  }
  reads.clear();
}

let readIdentity: string | null | undefined;
export function setDisReadIdentity(userId: string | null) {
  const changed = readIdentity !== undefined && readIdentity !== userId;
  readIdentity = userId;
  return changed;
}
