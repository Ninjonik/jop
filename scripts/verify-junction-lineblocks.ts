/** Isolated Mongo test: an unlabelled junction holds two RPB transits independently. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mock } from 'node:test';
import { stateGroups, tiles } from '../src/app/data/tiles';
import { getMongoClient, getMongoDb } from '../src/lib/server/mongo';
import { gsmRRepository } from '../src/lib/server/repositories/gsm-r-repository';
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
import { buildRouteFromSelection, firstDepartureSection } from '../src/lib/station/routes';

async function main() {
  const db = await getMongoDb();
  const sessionId = `junction-qa-${randomUUID()}`;
  const notification = mock.method(robloxRuntimeInterpreter, 'sessionChanged', async () => {});
  const now = new Date(Date.now() - 60000).toISOString();
  const create = (stationId: string) => {
    const layout = createInitialStationLayout(12, 8, tiles, stateGroups);
    const put = (type: string, x: number) => placePieceAt(layout, type, x, 1, tiles, stateGroups)!;
    const approach = put('premainSignal', 1);
    layout.pieces[approach].rotation = 180;
    const entry = put('entrySignal', 2);
    const inside = put('track', 3);
    const target = put('shuntButton', 4);
    layout.pieces[target].routeControlMode = 'train';
    const otherInside = put('track', 5);
    put('track', 6);
    layout.pieces[put('entrySignal', 7)].rotation = 180;
    const outbound = put('premainSignal', 8);
    put('track', 9);
    const block = placePieceAt(layout, 'lineblock', 1, 3, tiles, stateGroups)!;
    const outBlock = placePieceAt(layout, 'lineblock', 6, 3, tiles, stateGroups)!;
    layout.connections[block] = approach;
    layout.connections[outBlock] = outbound;
    // Incoming RPB uses automatic geometry; no numbered track/manual groups.
    layout.pieces[outBlock].lineblockDetection = {
      linePieceIds: [outbound],
      arrivalPieceIds: [otherInside],
    };
    const station = stationDocumentSchema.parse({
      _id: randomUUID(),
      sessionId,
      stationId,
      revision: 0,
      layout,
      runtime: {
        pendingActions: {},
        activeTrainRoutes: {},
        switchAlignments: {},
        lineblockPremainLinks: {},
        premainSignalStates: {},
        routeSelection: null,
      },
      createdAt: now,
      updatedAt: now,
    });
    return { station, approach, entry, inside, outbound, block, outBlock, target };
  };
  const junction = create('Chym'),
    origin = create('Vesele'),
    destination = create('Kolarovo');
  const sensor = randomUUID();
  let timestamp = Date.now();
  const report = (
    point: typeof junction,
    pieceId: string,
    occupied: boolean,
    distance = 0,
    observedAt = new Date(++timestamp).toISOString(),
  ) =>
    stationService.applyRobloxOccupation(sessionId, {
      eventId: randomUUID(),
      stationId: point.station.stationId.toLowerCase(),
      pieceId,
      occupied,
      vehicles: occupied ? [{ sensorId: sensor, distanceToFront: distance }] : [],
      observedAt,
    });
  const read = () =>
    db.collection<StationDocument>('stations').findOne({ sessionId, stationId: 'Chym' });
  try {
    await db.collection('sessions').insertOne(
      sessionDocumentSchema.parse({
        _id: sessionId,
        status: 'active',
        mockMode: false,
        createdAt: now,
        updatedAt: now,
        interpreter: { kind: 'roblox', universeId: '1', placeId: '1', serverId: sessionId },
        topology: {
          lineblockLinks: {
            incoming: {
              id: 'incoming',
              sessionId,
              a: { stationId: 'Vesele', pieceId: origin.block },
              b: { stationId: 'Chym', pieceId: junction.block },
              defaultFlow: 'neutral',
              createdAt: now,
            },
            outgoing: {
              id: 'outgoing',
              sessionId,
              a: { stationId: 'Chym', pieceId: junction.outBlock },
              b: { stationId: 'Kolarovo', pieceId: destination.block },
              defaultFlow: 'neutral',
              createdAt: now,
            },
          },
        },
        runtime: { trains: {}, lineblocks: {}, physicalOccupations: {} },
      }) as never,
    );
    for (const [point, block, state] of [
      [junction, junction.block, 'receiving'],
      [junction, junction.outBlock, 'sendingFree'],
      [origin, origin.block, 'sending'],
      [destination, destination.block, 'receiving'],
    ] as const)
      point.station.layout.pieces[block].state.groups.lineblock.state = state;
    await db
      .collection<StationDocument>('stations')
      .insertMany([junction.station, origin.station, destination.station]);
    const loaded = (await stationService.getStation(sessionId, 'Chym'))!;
    const route = {
      ...buildRouteFromSelection(loaded, junction.approach, junction.target, tiles),
      id: 'through',
      createdAt: now,
      passedSignalPieceIds: [],
    };
    assert.equal(firstDepartureSection(loaded, route), junction.outbound);
    await db
      .collection<StationDocument>('stations')
      .updateOne(
        { sessionId, stationId: 'Chym' },
        { $set: { 'runtime.activeTrainRoutes.through': route } },
      );
    await gsmRRepository.initialize(sessionId, [sensor]);
    const vehicle = (await gsmRRepository.listBySensors(sessionId, [sensor]))[0];
    await gsmRRepository.setBinding(vehicle, {
      userId: 'qa',
      driverId: '1',
      trainNumber: '123',
      trainType: 'Os',
      timetableId: null,
      functionCode: '01',
    });
    // Legacy singleton must survive the atomic upgrade when the same train departs again.
    const incoming = {
      id: randomUUID(),
      linkId: 'incoming',
      fromStation: 'Vesele',
      toStation: 'Chym',
      receivingPieceId: junction.block,
      trainNumber: '123',
      timetableId: null,
      enteredAt: now,
      arrived: false,
    };
    await db
      .collection('gsm_r_vehicles')
      .updateOne({ _id: vehicle._id } as never, { $set: { lineblockTransit: incoming } });
    await report(origin, origin.approach, true, 20);
    const occupiedAt = new Date(++timestamp).toISOString();
    await report(junction, junction.approach, true, 10, occupiedAt);
    // Reproduce Chým: one detector reports entry + receiving-side tile equally.
    await report(junction, junction.entry, true, -10);
    await report(junction, junction.inside, true, -10);
    assert.equal(
      (await read())!.runtime.lineblockPremainLinks[junction.block].lineblockPieceId,
      junction.block,
    );
    assert.equal(
      (await gsmRRepository.listLineblockTransits(sessionId, 'incoming'))[0].lineblockTransit
        .arrived,
      true,
    );
    // Equal-time contradictory reports and older free reports cannot clear the long rear.
    await report(junction, junction.approach, false, 0, occupiedAt);
    assert.equal(
      (await read())!.layout.pieces[junction.block].state.groups.lineblock.state,
      'receiving',
    );
    await report(junction, junction.outbound, true, -30);
    assert.equal((await gsmRRepository.listLineblockTransits(sessionId, 'incoming')).length, 1);
    assert.equal((await gsmRRepository.listLineblockTransits(sessionId, 'outgoing')).length, 1);
    await report(destination, destination.approach, false);
    await report(destination, destination.inside, true, -40);
    assert.equal(
      (await gsmRRepository.listLineblockTransits(sessionId, 'outgoing'))[0].lineblockTransit
        .arrived,
      true,
    );
    await report(junction, junction.approach, false);
    assert.equal(
      (await read())!.layout.pieces[junction.block].state.groups.lineblock.state,
      'receiving',
    );
    // Last incoming detector clears at the remote board, with no new junction report.
    const clearAt = new Date(++timestamp).toISOString();
    await report(origin, origin.approach, false, 0, clearAt);
    await report(origin, origin.approach, true, 20, clearAt);
    assert.equal(
      (await read())!.layout.pieces[junction.block].state.groups.lineblock.state,
      'receiving',
    );
    await report(origin, origin.approach, false);
    assert.equal(
      (await read())!.layout.pieces[junction.block].state.groups.lineblock.state,
      'receivingAwaitingConfirmation',
    );
    await stationService.submitLineblockAction({
      commandId: randomUUID(),
      sessionId,
      stationId: 'Chym',
      type: 'lineblock:mark-arrived',
      issuedAt: now,
      actor: { type: 'user', id: 'qa' },
      payload: { pieceId: junction.block },
    });
    const saved = (await read())!;
    assert.equal(saved.layout.pieces[junction.block].state.groups.lineblock.state, 'receivingFree');
    assert.equal(saved.layout.pieces[junction.outBlock].state.groups.lineblock.state, 'sending');
    assert.equal((await gsmRRepository.listLineblockTransits(sessionId, 'incoming')).length, 0);
    assert.equal((await gsmRRepository.listLineblockTransits(sessionId, 'outgoing')).length, 1);
    console.log(
      'PASS: unlabelled through junction; long rear; equal-time reports; case-insensitive Chym/Vesele/Kolarovo; legacy upgrade; independent incoming/outgoing transits and remote clearance.',
    );
  } finally {
    await notifyRuntimeInterpreter(sessionId, () =>
      stationService.getRobloxPhysicalSnapshot(sessionId),
    ).catch(() => {});
    await flushSessionActivity();
    notification.mock.restore();
    for (const name of [
      'sessions',
      'stations',
      'gsm_r_vehicles',
      'station_actions',
      'session_activity',
      'roblox_runtime_updates',
      'session_clocks',
    ])
      await db.collection(name).deleteMany({ sessionId });
    await db.collection('sessions').deleteOne({ _id: sessionId } as never);
    await (await getMongoClient()).close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
