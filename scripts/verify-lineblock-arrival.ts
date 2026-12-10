import { gsmRRepository } from '../src/lib/server/repositories/gsm-r-repository';
import type { SessionDocument } from '../src/lib/station/domain';
import { buildRouteFromSelection, firstDepartureSection } from '../src/lib/station/routes';
/** Isolated Mongo regression for registered crossings, arrival identity and recovery. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mock } from 'node:test';
import { stateGroups, tiles } from '../src/app/data/tiles';
import { getMongoClient, getMongoDb } from '../src/lib/server/mongo';
import { robloxRuntimeInterpreter } from '../src/lib/server/roblox/roblox-open-cloud-port';
import { notifyRuntimeInterpreter } from '../src/lib/server/roblox/runtime-interpreter';
import { stationService } from '../src/lib/server/services/station-service';
import { flushSessionActivity } from '../src/lib/server/session-activity';
import {
  sessionDocumentSchema,
  stationDocumentSchema,
  type StationDocument,
} from '../src/lib/station/domain';
import { createInitialStationLayout, placePieceAt } from '../src/lib/station/layout';

async function main() {
  const db = await getMongoDb();
  const sessionId = `arrival-qa-${randomUUID()}`;
  const now = new Date().toISOString();
  const notifications = mock.method(robloxRuntimeInterpreter, 'sessionChanged', async () => {});
  const unregistered = process.argv.includes('--unregistered');
  const endpoints = ['a', 'b'].map((stationId, index) => {
    const layout = createInitialStationLayout(12, 5, tiles, stateGroups);
    // Opposite boundaries exercise both outward directions.
    const leftBoundary = (index === 0) !== process.argv.includes('--reverse');
    const x = (column: number) => (leftBoundary ? column : 11 - column);
    const approach = placePieceAt(layout, 'track', x(0), 2, tiles, stateGroups)!;
    const premain = placePieceAt(layout, 'premainSignal', x(1), 2, tiles, stateGroups)!;
    layout.pieces[premain].rotation = leftBoundary ? 180 : 0;
    const entry = placePieceAt(layout, 'entrySignal', x(2), 2, tiles, stateGroups)!;
    layout.pieces[entry].rotation = leftBoundary ? 0 : 180;
    placePieceAt(layout, 'departureSignal', x(3), 2, tiles, stateGroups);
    placePieceAt(layout, 'departureButton', x(4), 2, tiles, stateGroups);
    const platform = placePieceAt(layout, 'track', x(5), 2, tiles, stateGroups)!;
    layout.pieces[platform].trackLabel = '1';
    placePieceAt(layout, 'departureButton', x(6), 2, tiles, stateGroups);
    placePieceAt(layout, 'departureSignal', x(7), 2, tiles, stateGroups);
    const lineblock = placePieceAt(layout, 'lineblock', 4, 0, tiles, stateGroups)!;
    layout.pieces[lineblock].lineblockDetection = {
      linePieceIds: [approach],
      arrivalPieceIds: [platform],
    };
    layout.connections[lineblock] = premain;
    layout.connections[premain] = lineblock;
    layout.pieces[lineblock].state.groups.lineblock.state = index === 0 ? 'receiving' : 'sending';
    const station = stationDocumentSchema.parse({
      _id: randomUUID(),
      sessionId,
      stationId,
      revision: 0,
      layout,
      runtime: {
        pendingActions: {},
        lineblockPremainLinks: {},
        premainSignalStates: {},
        activeTrainRoutes: {},
        switchAlignments: {},
        routeSelection: null,
      },
      createdAt: now,
      updatedAt: now,
    });
    return { stationId, approach, premain, entry, platform, lineblock, station };
  });
  const [a, b] = endpoints;
  const read = (endpoint: typeof a) =>
    db
      .collection<StationDocument>('stations')
      .findOne({ sessionId, stationId: endpoint.stationId });
  const state = (station: StationDocument, endpoint: typeof a) =>
    station.layout.pieces[endpoint.lineblock].state.groups.lineblock.state;
  let observation = Date.now();
  let mockPhase = false;
  const sensors = [randomUUID(), randomUUID(), randomUUID()];
  const occupy = (
    endpoint: typeof a,
    pieceId: string,
    occupied: boolean,
    sensorIds: string[] = [],
    distanceToFront = 0,
  ) =>
    stationService.applyRobloxOccupation(sessionId, {
      eventId: randomUUID(),
      stationId: endpoint.stationId,
      pieceId,
      occupied,
      vehicles: sensorIds.map((sensorId) => ({ sensorId, distanceToFront })),
      observedAt: new Date(++observation).toISOString(),
    });
  const acknowledge = (commandId = randomUUID()) =>
    stationService.submitLineblockAction({
      commandId,
      sessionId,
      stationId: a.stationId,
      type: 'lineblock:mark-arrived',
      issuedAt: now,
      actor: { type: 'user', id: 'arrival-qa' },
      payload: { pieceId: a.lineblock },
    });
  async function assertPair(local: string, remote: string) {
    assert.equal(state((await read(a))!, a), local);
    assert.equal(state((await read(b))!, b), remote);
    if (mockPhase) return;
    const snapshot = await stationService.getRobloxPhysicalSnapshot(sessionId);
    assert.equal(
      snapshot.stations.find((s) => s.stationId === a.stationId)!.pieces[a.lineblock].groups
        .lineblock.state,
      local,
    );
    assert.equal(
      snapshot.stations.find((s) => s.stationId === b.stationId)!.pieces[b.lineblock].groups
        .lineblock.state,
      remote,
    );
  }
  try {
    await db.collection<SessionDocument>('sessions').insertOne(
      sessionDocumentSchema.parse({
        _id: sessionId,
        status: 'active',
        mockMode: false,
        createdAt: now,
        updatedAt: now,
        interpreter: {
          kind: 'roblox',
          universeId: '999999999999',
          placeId: '999999999999',
          serverId: sessionId,
        },
        topology: {
          lineblockLinks: {
            link: {
              id: 'link',
              sessionId,
              a: { stationId: a.stationId, pieceId: a.lineblock },
              b: { stationId: b.stationId, pieceId: b.lineblock },
              defaultFlow: 'neutral',
              createdAt: now,
            },
          },
        },
        runtime: { trains: {}, lineblocks: {}, physicalOccupations: {} },
      }),
    );
    await db.collection<StationDocument>('stations').insertMany(endpoints.map((e) => e.station));
    await db
      .collection<StationDocument>('stations')
      .updateOne(
        { sessionId, stationId: a.stationId },
        { $set: { 'runtime.approachBellTokens': { test: 'persisted-alert' } } },
      );
    const button = Object.keys(b.station.layout.pieces).find(
      (id) => b.station.layout.pieces[id].type === 'departureButton',
    )!;
    const departure = {
      ...buildRouteFromSelection(b.station, button, b.premain, tiles, 'normal', false),
      id: 'qa-departure',
      passedSignalPieceIds: [],
      createdAt: now,
    };
    assert.equal(firstDepartureSection(b.station, departure), b.approach);
    if (!unregistered) await gsmRRepository.initialize(sessionId, sensors);
    for (const [index, vehicle] of (unregistered
      ? []
      : await gsmRRepository.list(sessionId)
    ).entries()) {
      await gsmRRepository.setBinding(vehicle, {
        userId: 'qa-' + index,
        driverId: String(100 + index),
        trainNumber: String(9000 + index),
        trainType: 'Os',
        timetableId: null,
        functionCode: '01',
      });
    }
    // Local shunting near the entry must not manufacture an incoming journey.
    await occupy(a, a.entry, true, [sensors[0]], 10);
    await occupy(a, a.platform, true, [sensors[0]], -10);
    await occupy(a, a.entry, false);
    await occupy(a, a.platform, false);
    await occupy(a, a.approach, false);
    await occupy(b, b.approach, false);
    assert.equal((await gsmRRepository.listLineblockTransits(sessionId, 'link')).length, 0);
    await assertPair('receiving', 'sending');
    await assert.rejects(acknowledge(), /Arrival acknowledgement/);
    // Even a shunting route touching the departure section cannot start a crossing.
    await db.collection<StationDocument>('stations').updateOne(
      { sessionId, stationId: b.stationId },
      {
        $set: {
          'runtime.activeTrainRoutes.qa-shunt': {
            ...departure,
            id: 'qa-shunt',
            routeType: 'shunt',
            routeClass: 'shunt',
          },
        },
      },
    );
    await occupy(b, b.approach, true, [sensors[0]]);
    await occupy(b, b.approach, false);
    assert.equal((await gsmRRepository.listLineblockTransits(sessionId, 'link')).length, 0);
    await assertPair('receiving', 'sending');
    await assert.rejects(acknowledge(), /Arrival acknowledgement/);
    await db
      .collection<StationDocument>('stations')
      .updateOne(
        { sessionId, stationId: b.stationId },
        { $set: { 'runtime.activeTrainRoutes': { 'qa-departure': departure } } },
      );
    await occupy(b, b.approach, true, [sensors[0]]);
    const token = (await read(a))?.runtime.approachBellTokens?.[a.lineblock];
    assert.ok(token, 'departure rings the existing approach bell');
    const first = (await gsmRRepository.listBySensors(sessionId, [sensors[0]]))[0];
    assert.ok(first.lineblockTransits?.[0]);
    if (unregistered) {
      assert.equal(first.binding, null);
      assert.equal(first.lineblockTransits![0].trainNumber, null);
    }
    await occupy(b, b.approach, true, [sensors[0]]);
    assert.equal(
      (await gsmRRepository.listBySensors(sessionId, [sensors[0]]))[0].lineblockTransits?.[0]?.id,
      first.lineblockTransits![0].id,
      'duplicate report preserves crossing',
    );
    assert.equal((await read(a))?.runtime.approachBellTokens?.[a.lineblock], token);
    // Another train enters the same occupied section: no axle-counter transition.
    await occupy(b, b.approach, true, [sensors[0], sensors[1]]);
    assert.equal((await gsmRRepository.listLineblockTransits(sessionId, 'link')).length, 2);
    await occupy(b, b.approach, false);
    await assert.rejects(acknowledge(), /Arrival acknowledgement/);
    // Wrong train on the destination track does not qualify either pending crossing.
    await occupy(a, a.platform, true, [sensors[2]]);
    await assertPair('receiving', 'sending');
    // No receiving route exists. Its cancellation cannot erase the physical journey.
    await occupy(a, a.entry, true, [sensors[0]], 10);
    await assertPair('receiving', 'sending');
    // Identity changes on the already-occupied track, while the rear remains at entry.
    await occupy(a, a.platform, true, [sensors[0]], -10);
    await assertPair('receiving', 'sending');
    await assert.rejects(acknowledge(), /Arrival acknowledgement/);
    await occupy(a, a.approach, false);
    await assertPair('receivingAwaitingConfirmation', 'sending');
    const bell = (await read(a))?.runtime.approachBellTokens?.[a.lineblock + ':odhlaska'];
    assert.equal(bell, first.lineblockTransits![0].id);
    // Deregistering the radio must preserve the journey.
    const registered = (await gsmRRepository.listBySensors(sessionId, [sensors[0]]))[0];
    await gsmRRepository.setBinding(registered, null);
    assert.ok(
      (await gsmRRepository.listBySensors(sessionId, [sensors[0]]))[0].lineblockTransits?.[0],
    );
    const firstAcknowledgementId = randomUUID();
    await acknowledge(firstAcknowledgementId);
    await assertPair('receiving', 'sending');
    assert.equal((await gsmRRepository.listLineblockTransits(sessionId, 'link')).length, 1);
    await occupy(a, a.platform, true, [sensors[0]], -10);
    await assertPair('receiving', 'sending');
    await assert.rejects(acknowledge(), /Arrival acknowledgement/);
    await occupy(a, a.entry, false);
    await occupy(a, a.platform, true, [sensors[1]], -10);
    await assertPair('receivingAwaitingConfirmation', 'sending');
    await acknowledge(firstAcknowledgementId);
    await assertPair('receivingAwaitingConfirmation', 'sending');
    assert.equal(
      (await gsmRRepository.listLineblockTransits(sessionId, 'link')).length,
      1,
      'retrying an older acknowledgement cannot acknowledge the next train',
    );
    await occupy(b, b.approach, true, [sensors[1]], 10);
    await assert.rejects(acknowledge(), /Arrival acknowledgement|preukázateľne/);
    await occupy(b, b.approach, false);
    await acknowledge();
    await assertPair('receivingFree', 'sendingFree');
    assert.equal((await gsmRRepository.listLineblockTransits(sessionId, 'link')).length, 0);
    const savedClearances = (await db.collection('sessions').findOne({ _id: sessionId } as never))!
      .runtime.blockClearances;
    assert.equal(savedClearances.length, 2);
    assert.ok(
      savedClearances.every(
        (clearance: { timetableId: string | null }) => clearance.timetableId === null,
      ),
      'custom numbers do not require a GVD',
    );
    // A disappeared train stays unresolved, including after radio deregistration.
    await db
      .collection('stations')
      .updateOne(
        { sessionId, stationId: b.stationId },
        { $set: { 'runtime.activeTrainRoutes.qa-departure': departure } },
      );
    await occupy(b, b.approach, true);
    await db
      .collection('stations')
      .updateOne(
        { sessionId, stationId: b.stationId },
        { $set: { 'runtime.activeTrainRoutes': {} } },
      );
    await occupy(b, b.approach, true, [sensors[2]]);
    await occupy(b, b.approach, false);
    await assertPair('receiving', 'sending');
    assert.equal((await gsmRRepository.listLineblockTransits(sessionId, 'link')).length, 1);
    await stationService.submitLineblockAction({
      commandId: randomUUID(),
      sessionId,
      stationId: a.stationId,
      type: 'lineblock:emergency-reset',
      issuedAt: now,
      actor: { type: 'user', id: 'arrival-qa' },
      payload: { pieceId: a.lineblock },
    });
    await assertPair('default', 'default');
    assert.equal((await gsmRRepository.listLineblockTransits(sessionId, 'link')).length, 0);
    await occupy(a, a.platform, true, [sensors[2]], -10);
    await assertPair('default', 'default');
    assert.equal(
      await db
        .collection('station_actions')
        .countDocuments({ sessionId, type: 'lineblock:emergency-reset' }),
      1,
    );
    assert.equal((await read(a))?.runtime.approachBellTokens?.test, 'persisted-alert');

    // Drive one actual mock movement tick: front reaches the entrance while
    // the rear still occupies its approach circuit.
    for (const [endpoint, visual] of [
      [a, 'receiving'],
      [b, 'sending'],
    ] as const) {
      await db.collection('stations').updateOne(
        { sessionId, stationId: endpoint.stationId },
        {
          $set: { [`layout.pieces.${endpoint.lineblock}.state.groups.lineblock.state`]: visual },
        },
      );
    }
    const transit = {
      linkId: 'link',
      fromStationId: b.stationId,
      toStationId: a.stationId,
      receivingLineblockPieceId: a.lineblock,
      receivingRouteId: 'mock-route',
      platformPieceId: a.platform,
      entrySignalPieceId: a.entry,
      protectedPieceIds: [a.approach, a.premain, a.entry],
    };
    const train = {
      id: 'mock-arrival',
      category: 'Os',
      number: '1',
      length: 2,
      direction: 'left-to-right',
      status: 'moving',
      occupiedSensors: [
        { stationId: a.stationId, pieceId: a.approach, occupationState: 'occupied', routeId: null },
      ],
      location: {
        stationId: a.stationId,
        pieceId: a.approach,
        routeId: null,
        routeStepIndex: null,
      },
      lineblockTransit: transit,
      createdAt: now,
      updatedAt: now,
      movement: {
        id: 'mock-movement',
        status: 'running',
        nextStepIndex: 0,
        dueAt: now,
        routeRefs: [],
        lineblockTransit: transit,
        steps: [
          {
            stationId: a.stationId,
            routeId: 'mock-route',
            routeStepIndex: 1,
            pieceId: a.platform,
            traversalState: '0',
            occupationState: 'reserved',
            signalPieceId: a.entry,
          },
        ],
      },
    };
    await db.collection('sessions').updateOne({ _id: sessionId } as never, {
      $set: {
        mockMode: true,
        interpreter: { kind: 'mock' },
        'runtime.trains': { [train.id]: train },
        'runtime.physicalOccupations': {},
      },
    });
    mockPhase = true;
    await stationService.getSession(sessionId);
    const deadline = Date.now() + 5000;
    while (state((await read(a))!, a) !== 'receivingAwaitingConfirmation') {
      assert.ok(Date.now() < deadline, 'mock destination track must enable odhlaska');
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    await assertPair('receivingAwaitingConfirmation', 'sending');
    await acknowledge();
    await assertPair('receiving', 'sending');
    const saved = await db.collection('sessions').findOne({ _id: sessionId } as never);
    assert.equal(saved!.runtime.trains[train.id].lineblockTransit, null);
    console.log(
      `PASS (${unregistered ? 'no GSM-R initialization/registration' : 'registered'}): local and outgoing shunting rejected; physical crossings, multiple trains, paired clearance, deregistration, recovery and mock arrival.`,
    );
  } finally {
    // Drain queued snapshot publications before deleting the isolated session.
    await notifyRuntimeInterpreter(sessionId, () =>
      stationService.getRobloxPhysicalSnapshot(sessionId),
    ).catch(() => {});
    await flushSessionActivity();
    notifications.mock.restore();
    await db.collection('stations').deleteMany({ sessionId });
    await db.collection('sessions').deleteOne({ _id: sessionId } as never);
    for (const collection of [
      'gsm_r_vehicles',
      'roblox_runtime_state',
      'roblox_runtime_updates',
      'session_activity',
      'station_actions',
      'session_clocks',
    ]) {
      await db.collection(collection).deleteMany({ sessionId });
    }
    await (await getMongoClient()).close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
