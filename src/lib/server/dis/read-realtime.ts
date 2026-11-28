import { mongoReadCollections } from '@/lib/dis/read-invalidation';
import type { Db } from 'mongodb';
import type { Namespace } from 'socket.io';
import { requireDisProfile } from './appwrite';

export async function startDisReadRealtime(namespace: Namespace, db: Db) {
  namespace.use((socket, next) => {
    const token = socket.handshake.auth.token;
    void requireDisProfile(
      new Request('http://localhost/api/dis/profile', {
        headers: { Authorization: typeof token === 'string' ? `Bearer ${token}` : '' },
      }),
    )
      .then(() => next())
      .catch(() => next(new Error('Prihláste sa znova do DIS.')));
  });
  namespace.on('connection', (socket) => {
    const expiration = setTimeout(() => socket.disconnect(), 10 * 60_000);
    expiration.unref();
    socket.on('disconnect', () => clearTimeout(expiration));
  });
  let stopped = false;
  let changes: ReturnType<Db['watch']> | undefined;
  async function watch() {
    while (!stopped) {
      try {
        changes = db.watch([
          {
            $match: {
              $or: [
                {
                  'ns.coll': {
                    $in: mongoReadCollections.filter(
                      (name) => !['stations', 'sessions'].includes(name),
                    ),
                  },
                },
                {
                  'ns.coll': { $in: ['stations', 'sessions'] },
                  operationType: { $in: ['insert', 'delete'] },
                },
              ],
            },
          },
        ]);
        await changes.tryNext();
        globalThis.__jopStationCatalogues?.clear();
        globalThis.__jopSessionTimetableCache?.clear();
        namespace.emit('read:changed', 'reconnect');
        for await (const change of changes) {
          if (!('ns' in change) || !('coll' in change.ns)) continue;
          const name = change.ns.coll;
          if (
            ['stations', 'sessions'].includes(name) &&
            !['insert', 'delete'].includes(change.operationType)
          )
            continue;
          if (
            change.operationType === 'update' &&
            (change.updateDescription.removedFields?.length ?? 0) === 0 &&
            Object.keys(change.updateDescription.updatedFields || {}).length > 0 &&
            Object.keys(change.updateDescription.updatedFields).every((key) => key === 'expiresAt')
          )
            continue;
          if (name === 'stations' || name === 'sessions')
            globalThis.__jopStationCatalogues?.clear();
          if (name === 'session_timetables') globalThis.__jopSessionTimetableCache?.clear();
          namespace.emit('read:changed', name);
        }
      } catch (error) {
        if (stopped) return;
        console.error('[dis-reads] Read invalidation stream disconnected:', error);
        await new Promise((resolve) => setTimeout(resolve, 1000));
      } finally {
        await changes?.close();
        changes = undefined;
      }
    }
  }
  void watch();
  return async () => {
    stopped = true;
    await changes?.close();
    namespace.disconnectSockets();
  };
}
