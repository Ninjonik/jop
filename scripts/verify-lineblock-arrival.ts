import type { SessionDocument } from '../src/lib/station/domain';
import { buildRouteFromSelection, firstDepartureSection } from '../src/lib/station/routes';
/** Isolated Mongo regression for front passage and paired odhlaska states. */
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
  const endpoints = ['a', 'b'].map((stationId, index) => {
    const layout = createInitialStationLayout(12, 5, tiles, stateGroups);
    // Opposite boundaries exercise both outward directions.
    const x = (column: number) => (index === 0 ? column : 11 - column);
    const approach = placePieceAt(layout, 'track', x(0), 2, tiles, stateGroups)!;
    const premain = placePieceAt(layout, 'premainSignal', x(1), 2, tiles, stateGroups)!;
    layout.pieces[premain].rotation = index === 0 ? 180 : 0;
    const entry = placePieceAt(layout, 'entrySignal', x(2), 2, tiles, stateGroups)!;
    layout.pieces[entry].rotation = index === 0 ? 0 : 180;
    placePieceAt(layout, 'departureSignal', x(3), 2, tiles, stateGroups);
    placePieceAt(layout, 'departureButton', x(4), 2, tiles, stateGroups);
    const platform = placePieceAt(layout, 'track', x(5), 2, tiles, stateGroups)!;
    placePieceAt(layout, 'departureButton', x(6), 2, tiles, stateGroups);
    placePieceAt(layout, 'departureSignal', x(7), 2, tiles, stateGroups);
    const lineblock = placePieceAt(layout, 'lineblock', 4, 0, tiles, stateGroups)!;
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
  const occupy = (endpoint: typeof a, pieceId: string, occupied: boolean) =>
    stationService.applyRobloxOccupation(sessionId, {
      eventId: randomUUID(),
      stationId: endpoint.stationId,
      pieceId,
      occupied,
      observedAt: new Date(++observation).toISOString(),
    });
  const acknowledge = () =>
    stationService.submitLineblockAction({
      commandId: randomUUID(),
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
    await db
      .collection<StationDocument>('stations')
      .updateOne(
        { sessionId, stationId: b.stationId },
        { $set: { 'runtime.activeTrainRoutes.qa-departure': departure } },
      );
    await occupy(b, b.approach, true);
    const token = (await read(a))?.runtime.approachBellTokens?.[a.lineblock];
    assert.ok(token, 'first departure section notifies receiving station');
    await occupy(b, b.approach, true);
    assert.equal(
      (await read(a))?.runtime.approachBellTokens?.[a.lineblock],
      token,
      'duplicate occupancy does not ring again',
    );
    assert.equal(
      (await read(b))?.runtime.approachBellTokens?.[b.lineblock],
      undefined,
      'sending station does not ring',
    );
    await occupy(b, b.approach, false);
    await db.collection('sessions').updateOne({ _id: sessionId } as never, {
      $set: {
        'runtime.blockTrains.link': {
          trainNumber: '3150',
          timetableId: 'fixture',
          fromStation: b.stationId,
          toStation: a.stationId,
          enteredAt: now,
        },
      },
    });
    await assert.rejects(acknowledge(), /Arrival acknowledgement/);
    // Interior occupancy alone is not evidence of a new arrival.
    await occupy(a, a.platform, true);
    await assertPair('receiving', 'sending');
    await occupy(a, a.entry, false);
    await assertPair('receiving', 'sending');
    await occupy(a, a.approach, true);
    await occupy(a, a.entry, true);
    await assertPair('receivingAwaitingConfirmation', 'sending');
    // A repeated occupied event must not replay passage or enable another acknowledgement.
    await acknowledge();
    await assertPair('receiving', 'sending');
    await occupy(a, a.entry, true);
    await assertPair('receiving', 'sending');
    await assert.rejects(acknowledge(), /Arrival acknowledgement/);
    await occupy(a, a.entry, false);
    await occupy(a, a.platform, false);
    await occupy(a, a.platform, true);
    await assertPair('receiving', 'sending');
    // The far endpoint's approach also keeps the interstation segment occupied.
    await occupy(a, a.approach, false);
    await occupy(b, b.approach, true);
    await occupy(a, a.entry, true);
    await acknowledge();
    await assertPair('receiving', 'sending');
    // Final train: interior/entrance occupancy does not count as interstation occupancy.
    await occupy(a, a.entry, false);
    await occupy(b, b.approach, false);
    await occupy(a, a.entry, true);
    await acknowledge();
    await assertPair('receivingFree', 'sendingFree');
    assert.equal(
      (await db.collection('sessions').findOne({ _id: sessionId } as never))!.runtime
        .blockClearances?.length || 0,
      0,
      'front passage must not invent whole-train clearance',
    );
    assert.equal(
      (await read(a))?.runtime.approachBellTokens?.test,
      'persisted-alert',
      'bell token survives physical events, normalization and block commands',
    );
    await occupy(a, a.entry, false);
    const clearance = (await db.collection('sessions').findOne({ _id: sessionId } as never))!
      .runtime.blockClearances;
    assert.equal(clearance.length, 1);
    assert.equal(clearance[0].method, 'rpb');
    assert.match(clearance[0].time, /^\d{2}:\d{2}$/);
    await occupy(a, a.entry, true);
    await assertPair('receivingFree', 'sendingFree');
    await assert.rejects(acknowledge(), /Arrival acknowledgement/);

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
            pieceId: a.entry,
            traversalState: '0',
            occupationState: 'reserved',
            signalPieceId: a.entry,
          },
        ],
      },
    };
    await db.collection('sessions').updateOne({ _id: sessionId } as never, {
      $set: { 'runtime.trains': { [train.id]: train }, 'runtime.physicalOccupations': {} },
    });
    await stationService.getSession(sessionId);
    const deadline = Date.now() + 5000;
    while (state((await read(a))!, a) !== 'receivingAwaitingConfirmation') {
      assert.ok(Date.now() < deadline, 'mock front passage must enable odhlaska');
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    await assertPair('receivingAwaitingConfirmation', 'sending');
    await acknowledge();
    await assertPair('receiving', 'sending');
    const saved = await db.collection('sessions').findOne({ _id: sessionId } as never);
    assert.equal(saved!.runtime.trains[train.id].lineblockTransit, null);
    console.log(
      'PASS: physical and mock front passage, no duplicate acknowledgement, both outward sections, paired persistence and Roblox snapshots.',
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
