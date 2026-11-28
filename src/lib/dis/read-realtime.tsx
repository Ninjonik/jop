'use client';
import { Realtime } from 'appwrite';
import { useEffect } from 'react';
import { io } from 'socket.io-client';
import { apiOrigin } from '../api-client';
import { getDisToken } from './api-client';
import { appwriteClient, DIS_DB_ID } from './appwrite-client';
import { invalidateDisReads } from './read-cache';
import { appwriteReadCollections, pathsForCollection } from './read-invalidation';

/** Events invalidate read models; all refreshed data still passes backend authorization. */
export function DisReadRealtime({ userId }: { userId: string }) {
  useEffect(() => {
    let stopped = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const events = new Realtime(appwriteClient);
    events.onOpen(() => {
      if (!stopped) invalidateDisReads();
    });
    events.onError(() => {
      /* Periodic recovery reads remain enabled if realtime is unavailable. */
    });
    const subscription = events
      .subscribe(
        appwriteReadCollections.map(
          (name) => `databases.${DIS_DB_ID}.collections.${name}.documents`,
        ),
        (event) => {
          if (stopped) return;
          const collections = appwriteReadCollections.filter((name) =>
            event.events.some((key) => key.includes(`.collections.${name}.`)),
          );
          invalidateDisReads(collections.flatMap(pathsForCollection));
        },
      )
      .catch(() => undefined);
    const socket = io(`${apiOrigin}/dis-resources`, {
      transports: ['websocket'],
      autoConnect: false,
      auth: (done) => {
        void getDisToken()
          .then((token) => {
            if (!stopped) done({ token });
          })
          .catch(() => {});
      },
    });
    socket.on('connect', () => {
      clearTimeout(retry);
      invalidateDisReads();
    });
    socket.on('connect_error', () => {
      clearTimeout(retry);
      if (!stopped) retry = setTimeout(() => socket.connect(), 5000);
    });
    socket.on('read:changed', (collection: string) => {
      if (!stopped) {
        if (collection === 'reconnect') invalidateDisReads();
        else invalidateDisReads(pathsForCollection(collection));
      }
    });
    socket.on('disconnect', (reason) => {
      if (!stopped && reason === 'io server disconnect') socket.connect();
    });
    socket.connect();
    const reconnect = () => invalidateDisReads();
    window.addEventListener('online', reconnect);
    return () => {
      stopped = true;
      clearTimeout(retry);
      socket.disconnect();
      window.removeEventListener('online', reconnect);
      void subscription.then((handle) => handle?.unsubscribe()).catch(() => {});
      void events.disconnect().catch(() => {});
    };
  }, [userId]);
  return null;
}
