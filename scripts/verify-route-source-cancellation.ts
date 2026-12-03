import type { SessionDocument } from '../src/lib/station/domain';
/** Real service/Mongo regression for retained routes sharing an entrance source. */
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
import { buildRouteFromSelection } from '../src/lib/station/routes';

async function main() {
  const db = await getMongoDb();
  const sessionId = `cancel-source-qa-${randomUUID()}`;
  const now = new Date().toISOString();
  const notification = mock.method(robloxRuntimeInterpreter, 'sessionChanged', async () => {});
  const layout = createInitialStationLayout(12, 5, tiles, stateGroups);
  const premain = placePieceAt(layout, 'premainSignal', 0, 2, tiles, stateGroups)!;
  layout.pieces[premain].rotation = 180;
  const entry = placePieceAt(layout, 'entrySignal', 1, 2, tiles, stateGroups)!;
  placePieceAt(layout, 'singleSwitch', 2, 1, tiles, stateGroups);
  const branches = [2, 1].map((y) => {
    const departure = placePieceAt(layout, 'departureSignal', 3, y, tiles, stateGroups)!;
    const target = placePieceAt(layout, 'departureButton', 4, y, tiles, stateGroups)!;
    const track = placePieceAt(layout, 'track', 5, y, tiles, stateGroups)!;
    placePieceAt(layout, 'departureButton', 6, y, tiles, stateGroups);
    placePieceAt(layout, 'departureSignal', 7, y, tiles, stateGroups);
    return { departure, target, track };
  });
  const station = stationDocumentSchema.parse({
    _id: randomUUID(),
    sessionId,
    stationId: 'cancel-qa',
    revision: 0,
    layout,
    runtime: {
      pendingActions: {},
      activeTrainRoutes: {},
      lineblockPremainLinks: {},
      premainSignalStates: {},
      switchAlignments: {},
      routeSelection: null,
    },
    createdAt: now,
    updatedAt: now,
  });
  const retained = {
    ...buildRouteFromSelection(station, premain, branches[0].target, tiles),
    id: 'retained',
    passedSignalPieceIds: [entry, branches[0].departure],
    createdAt: now,
  };
  retained.reservedOccupations = retained.reservedOccupations.filter(
    (o) => o.pieceId === branches[0].track,
  );
  const current = {
    ...buildRouteFromSelection(station, premain, branches[1].target, tiles),
    id: 'current',
    passedSignalPieceIds: [],
    createdAt: now,
  };
  station.runtime.activeTrainRoutes = { retained, current };
  const command = (emergencyCancel = false) =>
    stationService.submitRouteInteract({
      commandId: randomUUID(),
      sessionId,
      stationId: station.stationId,
      type: 'route:interact',
      issuedAt: now,
      actor: { type: 'user', id: 'cancel-qa' },
      payload: { pieceId: premain, button: 'right', control: 'normal', emergencyCancel },
    });
  const read = () => db.collection<StationDocument>('stations').findOne({ sessionId });
  try {
    await db.collection<SessionDocument>('sessions').insertOne(
      sessionDocumentSchema.parse({
        _id: sessionId,
        status: 'active',
        mockMode: false,
        createdAt: now,
        updatedAt: now,
        interpreter: { kind: 'roblox', universeId: '123', placeId: '456', serverId: sessionId },
        topology: { lineblockLinks: {} },
        runtime: {
          trains: {},
          lineblocks: {},
          physicalOccupations: {
            parked: {
              stationId: station.stationId,
              pieceId: branches[0].track,
              traversalState: null,
              occupied: true,
              eventId: 'parked',
              observedAt: now,
            },
          },
        },
      }),
    );
    await db.collection<StationDocument>('stations').insertOne(station);
    const result = await command();
    assert.equal(result.kind, 'cancel-queued');
    if (result.kind !== 'cancel-queued') throw new Error('Expected queued cancellation');
    assert.equal(result.action.payload.routeId, current.id);
    assert.equal(result.action.payload.cancelDelayLabel, '5s');
    await command(true);
    let saved = (await read())!;
    assert.ok(saved.runtime.activeTrainRoutes.retained, 'retain the occupied older route');
    assert.equal(saved.runtime.activeTrainRoutes.current, undefined);
    assert.deepEqual(
      saved.runtime.activeTrainRoutes.retained.reservedOccupations,
      retained.reservedOccupations,
    );
    // Restore the current route, queue cancellation, then simulate entry during the delay.
    await db.collection<StationDocument>('stations').updateOne(
      { sessionId },
      {
        $set: { 'runtime.activeTrainRoutes.current': current },
      },
    );
    const second = await command();
    assert.equal(second.kind, 'cancel-queued');
    await stationService.applyRobloxOccupation(sessionId, {
      eventId: 'entered',
      stationId: station.stationId,
      pieceId: entry,
      occupied: true,
      observedAt: new Date(Date.now() + 1).toISOString(),
    });
    await command(true);
    saved = (await read())!;
    assert.ok(
      saved.runtime.activeTrainRoutes.current,
      'a physical train entering during the delay prevents release',
    );
    const log = await db
      .collection('station_actions')
      .findOne({ actionId: second.kind === 'cancel-queued' ? second.action.id : '' });
    assert.equal(log?.status, 'failed');
    assert.match(log?.error.message, /train occupies/);
    await assert.rejects(command(), /train has already entered/);
    console.log(
      'PASS: cancellation targets the current entrance, preserves retained occupied reservations, and rechecks physical entry before release.',
    );
  } finally {
    // Scheduled callbacks are deliberately bounded to the normal five-second delay.
    await new Promise((resolve) => setTimeout(resolve, 5100));
    await notifyRuntimeInterpreter(sessionId, () =>
      stationService.getRobloxPhysicalSnapshot(sessionId),
    ).catch(() => {});
    await flushSessionActivity();
    notification.mock.restore();
    await db.collection('stations').deleteMany({ sessionId });
    await db.collection('sessions').deleteOne({ _id: sessionId } as never);
    for (const collection of [
      'station_actions',
      'session_activity',
      'roblox_runtime_state',
      'roblox_runtime_updates',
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
