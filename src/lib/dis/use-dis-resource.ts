'use client';
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { disFetch } from './api-client';
import {
  applyConfirmedRead,
  getDisRead,
  isCurrentDisRead,
  refreshDisRead,
  subscribeDisRead,
} from './read-cache';
import { useDisReadVisible } from './read-visibility';

export function useDisResource<T>(url: string | null, initial: T, intervalMs = 15000) {
  const visible = useDisReadVisible();
  const emptyKey = useId();
  const [lastUrl, setLastUrl] = useState(url);
  if (url && url !== lastUrl) setLastUrl(url);
  const read = getDisRead(url ?? lastUrl ?? `inactive:${emptyKey}`, initial);
  const scope = useRef(url);
  const mounted = useRef(true);
  useEffect(() => {
    scope.current = url;
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, [url]);
  const subscribe = useCallback(
    (listener: () => void) => {
      if (!url) return () => {};
      return subscribeDisRead(url, read, listener, intervalMs, visible, (signal) =>
        disFetch<T>(url, { signal }),
      );
    },
    [url, read, intervalMs, visible],
  );
  const getSnapshot = useCallback(() => read.snapshot, [read]);
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const refresh = useCallback(async () => {
    if (url && mounted.current && scope.current === url && isCurrentDisRead(url, read))
      await refreshDisRead(read);
  }, [url, read]);
  const applyConfirmed = useCallback(
    (update: (previous: T) => T) => {
      if (url && mounted.current && scope.current === url && isCurrentDisRead(url, read))
        applyConfirmedRead(read, (previous) => update(previous as T));
    },
    [url, read],
  );
  return {
    value: snapshot.value as T,
    requestedAt: snapshot.requestedAt,
    receivedAt: snapshot.receivedAt,
    error: url ? snapshot.error : null,
    loading: !!url && snapshot.loading,
    refresh,
    applyConfirmed,
  };
}
