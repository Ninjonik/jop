'use client';
import { useEffect, useState } from 'react';
import type { SessionClockSnapshot } from './clock';
import { useDisResource } from './use-dis-resource';
export function useSessionClock(sessionId: string) {
  const { value, error, refresh, requestedAt, receivedAt } = useDisResource<{
    clock?: SessionClockSnapshot;
  }>(sessionId ? '/api/dis/session-clock?' + new URLSearchParams({ sessionId }) : null, {}, 10000);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const clock = value.clock?.sessionId === sessionId ? value.clock : undefined;
  const deltaMs = clock && receivedAt ? clock.serverUnixMs - (requestedAt + receivedAt) / 2 : 0;
  return { clock, now: now + deltaMs, error: error || '', serverDeltaMs: deltaMs, refresh };
}
