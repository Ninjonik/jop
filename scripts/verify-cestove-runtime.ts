/** Isolated persisted commands; never writes an existing session or station. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mock } from 'node:test';
import { getMongoClient, getMongoDb } from '../src/lib/server/mongo';
import { robloxRuntimeInterpreter } from '../src/lib/server/roblox/roblox-open-cloud-port';
import { notifyRuntimeInterpreter } from '../src/lib/server/roblox/runtime-interpreter';
import { stationService } from '../src/lib/server/services/station-service';
import { flushSessionActivity } from '../src/lib/server/session-activity';
import {
  sessionDocumentSchema,
  type RouteInteractCommand,
  type StationDocument,
} from '../src/lib/station/domain';
import { cestoveFixture } from './fixtures/cestove';

async function main() {
  const db = await getMongoDb(),
    sessionId = 'cestove-qa-' + randomUUID();
  const notifications = mock.method(robloxRuntimeInterpreter, 'sessionChanged', async () => {});
  const f = cestoveFixture(false, false, true);
  f.station._id = randomUUID();
  f.station.sessionId = sessionId;
  f.station.createdAt = new Date().toISOString();
  f.station.updatedAt = f.station.createdAt;
  const stations = db.collection<StationDocument>('stations');
  try {
    await db.collection('sessions').insertOne(
      sessionDocumentSchema.parse({
        _id: sessionId,
        status: 'active',
        mockMode: true,
        createdAt: f.station.createdAt,
        updatedAt: f.station.updatedAt,
        topology: { lineblockLinks: {} },
        runtime: { trains: {}, lineblocks: {}, physicalOccupations: {} },
      }) as never,
    );
    await stations.insertOne(f.station);
    const command = (pieceId: string): RouteInteractCommand => ({
      commandId: randomUUID(),
      sessionId,
      stationId: f.station.stationId,
      type: 'route:interact',
      issuedAt: new Date().toISOString(),
      actor: { type: 'user', id: 'isolated-test' },
      payload: { pieceId, button: 'left', control: 'normal' },
    });
    const through = process.argv.includes('--through');
    for (const [from, to] of through
      ? [
          [f.approach, f.departureButton],
          [f.departureButton, f.outward],
        ]
      : [
          [f.approach, f.scButton],
          [f.scButton, f.departureButton],
          [f.departureButton, f.outward],
        ]) {
      const first = command(from),
        second = command(to);
      await stationService.submitRouteInteract(first);
      const selected = await stations.findOne({ _id: f.station._id });
      assert.equal(selected?.runtime.routeSelection?.sourcePieceId, from);
      assert.equal((await stationService.submitRouteInteract(second)).kind, 'build-queued');
      const deadline = Date.now() + 10000;
      for (;;) {
        const saved = await stations.findOne({ _id: f.station._id });
        if (saved?.runtime.activeTrainRoutes[second.commandId]) break;
        assert.ok(
          Date.now() < deadline,
          JSON.stringify({ from, to, pending: saved?.runtime.pendingActions }),
        );
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    }
    const saved = await stations.findOne({ _id: f.station._id });
    assert.equal(Object.keys(saved!.runtime.activeTrainRoutes).length, through ? 2 : 3);
    assert.equal(saved!.layout.pieces[f.sc].signalRole, 'route');
    assert.deepEqual(saved!.layout.connections, f.station.layout.connections);
    await db.collection('sessions').updateOne({ _id: sessionId } as never, {
      $set: {
        interpreter: { kind: 'roblox', universeId: '123', placeId: '456', serverId: sessionId },
      },
    });
    const snapshot = await stationService.getRobloxPhysicalSnapshot(sessionId);
    assert.equal(snapshot.stations[0].pieces[f.sc].resolvedSignalAspect, 'proceed');
    assert.equal(snapshot.stations[0].pieces[f.entry].resolvedSignalAspect, 'proceed40Proceed');
    console.log(
      'PASS: Mongo persisted endpoint selections, queued route builds, separate ordered paths and final Roblox aspects; existing saved layouts/links untouched.',
    );
  } finally {
    await notifyRuntimeInterpreter(sessionId, () =>
      stationService.getRobloxPhysicalSnapshot(sessionId),
    ).catch(() => {});
    await flushSessionActivity();
    notifications.mock.restore();
    for (const collection of [
      'stations',
      'station_actions',
      'session_activity',
      'session_clocks',
      'roblox_runtime_state',
      'roblox_runtime_updates',
    ])
      await db.collection(collection).deleteMany({ sessionId });
    await db.collection('sessions').deleteMany({ _id: sessionId } as never);
    await (await getMongoClient()).close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
