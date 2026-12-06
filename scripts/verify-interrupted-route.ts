import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mock } from 'node:test';
import { stateGroups, tiles } from '../src/app/data/tiles';
import { getMongoClient, getMongoDb } from '../src/lib/server/mongo';
import { robloxRuntimeInterpreter } from '../src/lib/server/roblox/roblox-open-cloud-port';
import { stationService } from '../src/lib/server/services/station-service';
import { flushSessionActivity } from '../src/lib/server/session-activity';
import {
  sessionDocumentSchema,
  stationDocumentSchema,
  type StationDocument,
} from '../src/lib/station/domain';
import { createInitialStationLayout, placePieceAt } from '../src/lib/station/layout';
import { buildRouteFromSelection } from '../src/lib/station/routes';

async function main() {
  const cloud = mock.method(robloxRuntimeInterpreter, 'sessionChanged', async () => {});
  const db = await getMongoDb();
  const sessionId = `interrupt-qa-${randomUUID()}`;
  const now = new Date().toISOString();
  try {
    await db.collection('sessions').insertOne(
      sessionDocumentSchema.parse({
        _id: sessionId,
        status: 'active',
        mockMode: true,
        createdAt: now,
        updatedAt: now,
        topology: { lineblockLinks: {} },
        runtime: { trains: {}, lineblocks: {}, physicalOccupations: {} },
      }) as never,
    );
    const layout = createInitialStationLayout(10, 3, tiles, stateGroups);
    const source = placePieceAt(layout, 'premainSignal', 1, 1, tiles, stateGroups);
    const signal = placePieceAt(layout, 'entrySignal', 2, 1, tiles, stateGroups);
    layout.pieces[source].rotation = 180;
    const before = placePieceAt(layout, 'track', 3, 1, tiles, stateGroups);
    const middle = placePieceAt(layout, 'track', 4, 1, tiles, stateGroups);
    const after = placePieceAt(layout, 'departureSignal', 5, 1, tiles, stateGroups);
    const target = placePieceAt(layout, 'departureButton', 6, 1, tiles, stateGroups);
    placePieceAt(layout, 'track', 7, 1, tiles, stateGroups);
    placePieceAt(layout, 'departureButton', 8, 1, tiles, stateGroups);
    placePieceAt(layout, 'departureSignal', 9, 1, tiles, stateGroups);
    const station = stationDocumentSchema.parse({
      _id: `${sessionId}:qa`,
      sessionId,
      stationId: 'qa',
      revision: 0,
      layout,
      createdAt: now,
      updatedAt: now,
      runtime: {
        pendingActions: {},
        activeTrainRoutes: {},
        switchAlignments: {},
        routeSelection: null,
        lineblockPremainLinks: {},
        premainSignalStates: {},
      },
    });
    const built = buildRouteFromSelection(station, source, target, tiles, 'normal', false);
    station.runtime.activeTrainRoutes.route = {
      ...built,
      id: 'route',
      passedSignalPieceIds: [],
      createdAt: now,
    };
    await db.collection<StationDocument>('stations').insertOne(station);
    const initial = (await stationService.getStation(sessionId, 'qa'))!;
    assert.equal(initial.layout.pieces[middle].state.groups.occupation.state, 'reserved');
    await stationService.createMockTrain(sessionId, {
      stationId: 'qa',
      pieceId: middle,
      length: 1,
      direction: 'left-to-right',
      category: 'Os',
      number: '1',
    });
    const saved = (await db.collection<StationDocument>('stations').findOne({ _id: station._id }))!;
    assert.deepEqual(saved.runtime.activeTrainRoutes, {});
    assert.equal(saved.layout.pieces[before].state.groups.occupation.state, 'default');
    assert.equal(saved.layout.pieces[after].state.groups.occupation.state, 'default');
    assert.equal(saved.layout.pieces[middle].state.groups.occupation.state, 'occupied');
    assert.equal(saved.layout.pieces[signal].state.groups.signal.state, 'danger');
    const alarm = await db.collection('session_chat_messages').findOne({ sessionId });
    assert.equal(alarm?.system.kind, 'radiostop');
    assert.equal(alarm?.announcement, 'alarm');
    assert.deepEqual(alarm?.audience, [{ kind: 'station', id: 'qa' }]);
    const snapshot = (await stationService.getStation(sessionId, 'qa'))!;
    assert.equal(snapshot.layout.pieces[signal].state.groups.signal.state, 'danger');
    assert.deepEqual(snapshot.runtime.activeTrainRoutes, {});
    await db.collection('sessions').updateOne({ _id: sessionId } as never, {
      $set: {
        interpreter: { kind: 'roblox', universeId: '123', placeId: '456', serverId: 'qa' },
        mockMode: false,
        'runtime.trains': {},
      },
    });
    await db.collection<StationDocument>('stations').replaceOne({ _id: station._id }, station);
    const report = {
      eventId: randomUUID(),
      stationId: 'qa',
      pieceId: middle,
      occupied: true,
      vehicles: [],
      observedAt: new Date().toISOString(),
    };
    await stationService.applyRobloxOccupation(sessionId, report);
    const physical = (await stationService.getStation(sessionId, 'qa'))!;
    assert.deepEqual(physical.runtime.activeTrainRoutes, {});
    assert.equal(physical.layout.pieces[middle].state.groups.occupation.state, 'occupied');
    assert.equal(physical.layout.pieces[signal].state.groups.signal.state, 'danger');
    assert.equal(await db.collection('session_chat_messages').countDocuments({ sessionId }), 2);
    await stationService.applyRobloxOccupation(sessionId, report);
    assert.equal(await db.collection('session_chat_messages').countDocuments({ sessionId }), 2);
    console.log(
      'PASS: mock and physical interruption, persisted occupancy, danger signal, scoped RADIOSTOP, duplicate-event handling and refreshed snapshots.',
    );
  } finally {
    await flushSessionActivity();
    await Promise.all(
      [
        'stations',
        'station_actions',
        'session_chat_messages',
        'session_activity',
        'roblox_runtime_updates',
      ].map((name) => db.collection(name).deleteMany({ sessionId })),
    );
    await db.collection('roblox_runtime_state').deleteOne({ _id: sessionId } as never);
    cloud.mock.restore();
    await db.collection('sessions').deleteOne({ _id: sessionId } as never);
    await (await getMongoClient()).close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
