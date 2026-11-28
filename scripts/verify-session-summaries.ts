import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { loadJopData } from '../src/lib/server/dis/jop-data';
import { getMongoClient, getMongoDb } from '../src/lib/server/mongo';
import { sessionRepository } from '../src/lib/server/repositories/session-repository';
import { stationRepository } from '../src/lib/server/repositories/station-repository';
import { stationService } from '../src/lib/server/services/station-service';
import { sessionDocumentSchema, stationDocumentSchema } from '../src/lib/station/domain';

async function main() {
  const db = await getMongoDb();
  const now = Date.now();
  const universeId = String(now);
  const placeId = '999999999999';
  const ids = Array.from({ length: 7 }, () => `summary-qa-${randomUUID()}`);
  const [live, stale, closed, mock, otherPlace, otherUniverse, missingHeartbeat] = ids;
  const sessions = db.collection<ReturnType<typeof sessionDocumentSchema.parse>>('sessions');
  const stations = db.collection<ReturnType<typeof stationDocumentSchema.parse>>('stations');
  try {
    for (const id of ids) {
      const heartbeat =
        id === stale ? new Date(now - 90_000).toISOString() : new Date(now).toISOString();
      await sessions.insertOne(
        sessionDocumentSchema.parse({
          _id: id,
          createdAt: new Date(now).toISOString(),
          updatedAt: heartbeat,
          status: id === closed ? 'closed' : 'active',
          mockMode: id === mock,
          interpreter:
            id === mock
              ? { kind: 'mock' }
              : {
                  kind: 'roblox',
                  universeId: id === otherUniverse ? `${universeId}1` : universeId,
                  placeId: id === otherPlace ? `${placeId}1` : placeId,
                  serverId: id,
                  heartbeat: { lastHeartbeatAt: id === missingHeartbeat ? null : heartbeat },
                },
          topology: { lineblockLinks: {} },
          runtime: { trains: {}, lineblocks: {}, physicalOccupations: {} },
        }),
      );
      for (const stationId of ['kolarovo', ' Inter ', 'empty']) {
        await stations.insertOne(
          stationDocumentSchema.parse({
            _id: `${id}:${stationId}`,
            sessionId: id,
            stationId,
            revision: 0,
            layout: {
              width: 1,
              height: 1,
              map: [['']],
              connections: {},
              pieces:
                stationId === 'empty'
                  ? {}
                  : {
                      rail: { type: 'track', state: { texts: { number: '1', suffix: 'a' } } },
                      platform: { type: 'peron', state: { texts: {} } },
                      signal: {
                        type: 'signal',
                        state: { texts: { ignored: 'not-a-track'.repeat(5000) } },
                      },
                    },
            },
            runtime: {
              pendingActions: {},
              lineblockPremainLinks: {},
              premainSignalStates: {},
              routeSelection: null,
              activeTrainRoutes: {},
              switchAlignments: {},
            },
            createdAt: new Date(now).toISOString(),
            updatedAt: new Date(now).toISOString(),
          }),
        );
      }
    }
    const result = await loadJopData(universeId, placeId);
    assert.deepEqual(
      result.sessions.map((session) => session.sessionId),
      [live],
    );
    assert.deepEqual(result.sessions[0].stationIds.sort(), ['empty', 'kolarovo']);
    const station = result.stations.find((item) => item.stationId === 'kolarovo')!;
    assert.equal(station.name, 'Kolárovo');
    assert.deepEqual(station.tracks, [
      { pieceId: 'rail', type: 'track', label: '1 a', hasPlatform: false },
      { pieceId: 'platform', type: 'peron', label: 'platform', hasPlatform: true },
    ]);
    assert.equal(station.trackCount, 2);
    assert.equal(result.stations.find((item) => item.stationId === 'empty')?.trackCount, 0);
    const history = await loadJopData(universeId, placeId, true);
    assert.deepEqual(
      history.sessions.map((session) => session.sessionId).sort(),
      [live, stale, closed, missingHeartbeat].sort(),
    );
    assert.equal(history.sessions.filter((session) => session.isLive).length, 1);
    assert.ok(
      history.stations.every((item) =>
        [live, stale, closed, missingHeartbeat].includes(item.sessionId),
      ),
    );
    const liveList = (await stationService.listLiveRobloxSessions()).filter((item) =>
      ids.includes(item.sessionId),
    );
    assert.deepEqual(
      liveList.map((item) => item.sessionId).sort(),
      [live, otherPlace, otherUniverse].sort(),
    );
    assert.equal(
      liveList.find((item) => item.sessionId === live)?.stations.length,
      3,
      'Live service retains internal IDs for administrator filtering',
    );
    const metadata = await sessionRepository.listDisSessionSummaries(
      universeId,
      placeId,
      false,
      now,
    );
    assert.deepEqual(Object.keys(metadata[0]).sort(), [
      '_id',
      'createdAt',
      'interpreter',
      'status',
    ]);
    const stationIds = await stationRepository.listSessionStationIds([live]);
    assert.ok(
      stationIds.every((item) => Object.keys(item).sort().join(',') === 'sessionId,stationId'),
    );
    const tracks = await stationRepository.listSessionStationTracks([live]);
    assert.ok(!JSON.stringify(tracks).includes('not-a-track'));
    assert.ok(!JSON.stringify(tracks).includes('runtime'));
    assert.deepEqual(await stationRepository.listSessionStationTracks([]), []);
    assert.deepEqual(await stationRepository.listSessionStationIds([]), []);
    assert.deepEqual(await loadJopData(universeId, '888888888888'), {
      placeId: '888888888888',
      stations: [],
      sessions: [],
    });
    console.log(
      'Mongo-backed live/history scope, universe/place isolation, track summaries, projections and empty results passed.',
    );
  } finally {
    await stations.deleteMany({ sessionId: { $in: ids } });
    await sessions.deleteMany({ _id: { $in: ids } });
    await db.collection('session_activity').deleteMany({ sessionId: { $in: ids } });
    await (await getMongoClient()).close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
