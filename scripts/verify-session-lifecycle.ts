/** Isolated session IDs only; never expires unrelated production sessions. */
import { Collection, type DeleteOptions, type Document, type Filter } from 'mongodb';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mock as testMock } from 'node:test';
import { getMongoClient, getMongoDb } from '../src/lib/server/mongo';
import { pruneExpiredRobloxSessions } from '../src/lib/server/repositories/session-lifecycle-repository';
import { isRobloxSessionLive, stationService } from '../src/lib/server/services/station-service';
import { sessionDocumentSchema } from '../src/lib/station/domain';

async function main() {
  const db = await getMongoDb();
  const now = Date.now();
  const ids = Array.from({ length: 5 }, () => `lifecycle-qa-${randomUUID()}`);
  const [live, recovering, expired, mock, legacy] = ids;
  const collections = [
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
    'session_chat_messages',
    'edd_diary_entries',
  ];
  const sessions = db.collection<ReturnType<typeof sessionDocumentSchema.parse>>('sessions');
  try {
    for (const [id, age] of [
      [live, 20_000],
      [recovering, 80_000],
      [expired, 140_000],
      [mock, 140_000],
      [legacy, 140_000],
    ] as const) {
      const timestamp = new Date(now - age).toISOString();
      await sessions.insertOne(
        sessionDocumentSchema.parse({
          _id: id,
          status: 'active',
          mockMode: id === mock,
          createdAt: timestamp,
          updatedAt: timestamp,
          interpreter:
            id === mock
              ? { kind: 'mock' }
              : {
                  kind: 'roblox',
                  universeId: '999999999999',
                  placeId: '999999999999',
                  serverId: id,
                  heartbeat: { lastHeartbeatAt: id === legacy ? null : timestamp },
                },
          topology: { lineblockLinks: {} },
          runtime: { trains: {}, lineblocks: {}, physicalOccupations: {} },
        }),
      );
    }
    for (const name of collections) {
      await db
        .collection(name)
        .insertMany([expired, live].map((sessionId) => ({ sessionId, qa: true })));
    }
    await pruneExpiredRobloxSessions(now, live);
    assert.equal((await sessions.findOne({ _id: live }))?.status, 'active');
    await pruneExpiredRobloxSessions(now, recovering);
    const inactive = await sessions.findOne({ _id: recovering });
    assert.equal(inactive?.status, 'inactive');
    assert.equal(isRobloxSessionLive(inactive!, now), false);
    await stationService.heartbeatRobloxSession(recovering, recovering);
    const recovered = await sessions.findOne({ _id: recovering });
    assert.equal(recovered?.status, 'active');
    assert.equal(isRobloxSessionLive(recovered!), true);
    await pruneExpiredRobloxSessions(now + 40_000, recovering);
    assert.ok(await sessions.findOne({ _id: recovering }), 'Fresh heartbeat must prevent deletion');
    const deleteOne = Collection.prototype.deleteOne;
    const racingHeartbeat = testMock.method(
      Collection.prototype,
      'deleteOne',
      async function (this: Collection, filter: Filter<Document>, options?: DeleteOptions) {
        if (String(filter._id) === expired) {
          await sessions.updateOne(
            { _id: expired },
            {
              $set: {
                status: 'active',
                'interpreter.heartbeat.lastHeartbeatAt': new Date(now).toISOString(),
              },
            },
          );
        }
        return deleteOne.call(this, filter, options);
      },
    );
    try {
      await pruneExpiredRobloxSessions(now, expired);
      assert.ok(
        await sessions.findOne({ _id: expired }),
        'Heartbeat after candidate selection must prevent deletion',
      );
    } finally {
      racingHeartbeat.mock.restore();
    }
    await sessions.updateOne(
      { _id: expired },
      {
        $set: {
          'interpreter.heartbeat.lastHeartbeatAt': new Date(now - 140_000).toISOString(),
        },
      },
    );
    const deleteMany = Collection.prototype.deleteMany;
    const failedCleanup = testMock.method(
      Collection.prototype,
      'deleteMany',
      function (this: Collection, filter: Filter<Document>, options?: DeleteOptions) {
        if (this.collectionName === 'station_actions' && filter.sessionId === expired)
          throw new Error('Simulated cleanup failure');
        return deleteMany.call(this, filter, options);
      },
    );
    try {
      await assert.rejects(pruneExpiredRobloxSessions(now, expired), /Simulated cleanup failure/);
      assert.ok(await sessions.findOne({ _id: expired }), 'Failed cascade must retain the session');
      assert.equal(
        await db.collection('stations').countDocuments({ sessionId: expired }),
        1,
        'Failed cascade must roll back station deletion',
      );
    } finally {
      failedCleanup.mock.restore();
    }
    await pruneExpiredRobloxSessions(now, expired);
    assert.equal(await sessions.findOne({ _id: expired }), null);
    for (const name of collections) {
      assert.equal(await db.collection(name).countDocuments({ sessionId: expired }), 0, name);
      assert.equal(
        await db.collection(name).countDocuments({ sessionId: live }),
        1,
        `${name}: preserve live records`,
      );
    }
    await pruneExpiredRobloxSessions(now, mock);
    assert.ok(await sessions.findOne({ _id: mock }), 'Mock sessions must not expire');
    await pruneExpiredRobloxSessions(now, legacy);
    assert.equal(
      await sessions.findOne({ _id: legacy }),
      null,
      'Legacy missing heartbeat uses creation time',
    );
    console.log(
      'Mongo-backed liveness, grace recovery, expiry, cascade cleanup, legacy and mock preservation passed.',
    );
  } finally {
    for (const name of collections)
      await db.collection(name).deleteMany({ sessionId: { $in: ids } });
    await sessions.deleteMany({ _id: { $in: ids } });
    await (await getMongoClient()).close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
