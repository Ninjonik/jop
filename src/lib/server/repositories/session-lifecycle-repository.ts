import type { SessionDocument } from '@/lib/station/domain';
import { invalidateRuntimeRouteGeometry } from '@/lib/station/route-geometry';
import type { Filter } from 'mongodb';
import { getMongoClient, getMongoDb } from '../mongo';
import {
  ROBLOX_SESSION_DELETE_AFTER_MS,
  ROBLOX_SESSION_HEARTBEAT_TIMEOUT_MS,
} from '../roblox/session-liveness';

const sessionCollections = [
  'stations',
  'station_actions',
  'roblox_runtime_state',
  'roblox_runtime_updates',
  'gsm_r_vehicles',
  'radio_terminals',
  'radio_control_commands',
  'session_station_claims',
  'session_driver_trains',
  'station_reminders',
  'session_timetables',
  'session_clocks',
  'session_activity',
  'passenger_board_revisions',
  'passenger_board_inventory',
  'passenger_board_controls',
  'passenger_board_overrides',
  'session_chat_messages',
  'edd_diary_entries',
];

function missedHeartbeats(now: number, timeout: number): Filter<SessionDocument> {
  return {
    'interpreter.kind': 'roblox',
    $expr: {
      $lt: [
        {
          $convert: {
            input: '$interpreter.heartbeat.lastHeartbeatAt',
            to: 'date',
            // Legacy sessions without a usable heartbeat get their creation grace period.
            onError: {
              $convert: {
                input: '$createdAt',
                to: 'date',
                onError: new Date(0),
                onNull: new Date(0),
              },
            },
            onNull: {
              $convert: {
                input: '$createdAt',
                to: 'date',
                onError: new Date(0),
                onNull: new Date(0),
              },
            },
          },
        },
        new Date(now - timeout),
      ],
    },
  };
}

export async function pruneExpiredRobloxSessions(now = Date.now(), onlySessionId?: string) {
  const db = await getMongoDb();
  const sessions = db.collection<SessionDocument>('sessions');
  const scope = onlySessionId ? { _id: onlySessionId } : {};
  await sessions.updateMany(
    { ...missedHeartbeats(now, ROBLOX_SESSION_HEARTBEAT_TIMEOUT_MS), ...scope, status: 'active' },
    { $set: { status: 'inactive' } },
  );
  const expired = { ...missedHeartbeats(now, ROBLOX_SESSION_DELETE_AFTER_MS), ...scope };
  const candidates = await sessions.find(expired, { projection: { _id: 1 } }).toArray();
  const client = await getMongoClient();
  for (const candidate of candidates) {
    await client.withSession(async (transaction) => {
      await transaction.withTransaction(async () => {
        // Recheck inside the transaction: a recovered heartbeat must win over expiry.
        const result = await sessions.deleteOne(
          { ...expired, _id: candidate._id },
          { session: transaction },
        );
        if (!result.deletedCount) return;
        for (const name of sessionCollections) {
          await db
            .collection(name)
            .deleteMany({ sessionId: candidate._id }, { session: transaction });
        }
      });
    });
    invalidateRuntimeRouteGeometry(candidate._id);
    globalThis.__jopStationCatalogues?.delete(candidate._id);
    globalThis.__jopSessionTimetableCache?.delete(candidate._id);
  }
}
