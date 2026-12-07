/** Isolated Mongo-backed regression for through routes, opposing reservations and TZZ. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mock } from 'node:test';
import { stateGroups, tiles } from '../src/app/data/tiles';
import { getMongoClient, getMongoDb } from '../src/lib/server/mongo';
import { mockRuntimeInterpreter } from '../src/lib/server/roblox/mock-roblox-port';
import { stationService } from '../src/lib/server/services/station-service';
import { flushSessionActivity } from '../src/lib/server/session-activity';
import {
  sessionDocumentSchema,
  stationDocumentSchema,
  type RouteInteractCommand,
  type StationDocument,
} from '../src/lib/station/domain';
import { createInitialStationLayout, placePieceAt } from '../src/lib/station/layout';

async function main() {
  const db = await getMongoDb();
  const sessionId = `route-exclusivity-qa-${randomUUID()}`;
  const now = new Date().toISOString();
  const notification = mock.method(mockRuntimeInterpreter, 'sessionChanged', async () => {});
  const stations = db.collection<StationDocument>('stations');
  const layout = createInitialStationLayout(12, 8, tiles, stateGroups);
  const put = (type: string, x: number) => placePieceAt(layout, type, x, 1, tiles, stateGroups)!;
  const source = put('premainSignal', 0);
  layout.pieces[source].rotation = 180;
  put('entrySignal', 1);
  const target = put('shuntButton', 2);
  layout.pieces[target].routeControlMode = 'train';
  const shared = put('track', 3);
  put('track', 4);
  put('track', 5);
  const oppositeTarget = put('shuntButton', 6);
  layout.pieces[oppositeTarget].routeControlMode = 'train';
  layout.pieces[put('entrySignal', 7)].rotation = 180;
  const outbound = put('premainSignal', 8);
  const block = placePieceAt(layout, 'lineblock', 0, 4, tiles, stateGroups)!;
  layout.connections[block] = outbound;
  const remoteLayout = createInitialStationLayout(12, 8, tiles, stateGroups);
  const remoteBlock = placePieceAt(remoteLayout, 'lineblock', 0, 4, tiles, stateGroups)!;
  const fixture = (stationId: string, stationLayout: typeof layout) =>
    stationDocumentSchema.parse({
      _id: randomUUID(),
      sessionId,
      stationId,
      revision: 0,
      layout: stationLayout,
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
  const read = async () => {
    const result = await stations.findOne({ sessionId, stationId: 'local' });
    assert.ok(result);
    return result;
  };
  const build = async (from: string, to: string) => {
    const command = (pieceId: string): RouteInteractCommand => ({
      commandId: randomUUID(),
      sessionId,
      stationId: 'local',
      type: 'route:interact',
      issuedAt: new Date().toISOString(),
      actor: { type: 'user', id: 'qa' },
      payload: { pieceId, button: 'left', control: 'normal' },
    });
    const first = command(from);
    await stationService.submitRouteInteract(first);
    const second = command(to);
    second.payload.expectedSelectionId = first.commandId;
    await stationService.submitRouteInteract(second);
    const deadline = Date.now() + 12000;
    for (;;) {
      const station = await read();
      if (
        station.runtime.activeTrainRoutes[second.commandId] ||
        station.runtime.lastRouteBuildFailure?.actionId === second.commandId
      )
        return { station, actionId: second.commandId };
      assert.ok(Date.now() < deadline, 'route did not finish');
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
  };
  try {
    await db.collection('sessions').insertOne(
      sessionDocumentSchema.parse({
        _id: sessionId,
        status: 'active',
        mockMode: true,
        createdAt: now,
        updatedAt: now,
        topology: {
          lineblockLinks: {
            link: {
              id: 'link',
              sessionId,
              a: { stationId: 'local', pieceId: block },
              b: { stationId: 'remote', pieceId: remoteBlock },
              defaultFlow: 'neutral',
              createdAt: now,
            },
          },
        },
        runtime: { trains: {}, lineblocks: {}, physicalOccupations: {} },
      }) as never,
    );
    await stations.insertMany([fixture('local', layout), fixture('remote', remoteLayout)]);
    const blocked = await build(source, target);
    assert.equal(Object.keys(blocked.station.runtime.activeTrainRoutes).length, 0);
    assert.match(blocked.station.runtime.lastRouteBuildFailure!.message, /lineblock/);
    await stationService.submitLineblockAction({
      commandId: randomUUID(),
      sessionId,
      stationId: 'remote',
      type: 'lineblock:grant-consent',
      issuedAt: now,
      actor: { type: 'user', id: 'qa' },
      payload: { pieceId: remoteBlock },
    });
    const accepted = await build(source, target);
    const original = accepted.station.runtime.activeTrainRoutes[accepted.actionId];
    assert.ok(original);
    assert.equal(accepted.station.layout.pieces[block].state.groups.lineblock.state, 'sending');
    const remote = await stations.findOne({ sessionId, stationId: 'remote' });
    assert.equal(remote!.layout.pieces[remoteBlock].state.groups.lineblock.state, 'receiving');
    const opposed = await build(outbound, oppositeTarget);
    assert.equal(Object.keys(opposed.station.runtime.activeTrainRoutes).length, 1);
    assert.deepEqual(opposed.station.runtime.activeTrainRoutes[accepted.actionId], original);
    assert.equal(opposed.station.layout.pieces[shared].state.groups.occupation.state, 'reserved');
    const snapshot = await stationService.getStation(sessionId, 'local');
    assert.equal(snapshot!.layout.pieces[shared].state.groups.occupation.state, 'reserved');
    assert.equal(Object.keys(snapshot!.runtime.activeTrainRoutes).length, 1);
    const log = await db
      .collection('station_actions')
      .findOne({ sessionId, actionId: opposed.actionId });
    assert.equal(log!.status, 'failed');
    console.log(
      'PASS: missing consent rejected; through route reserved both block endpoints; opposing route rejected without altering original reservations or snapshot.',
    );
  } finally {
    await flushSessionActivity();
    await stations.deleteMany({ sessionId });
    await db.collection('station_actions').deleteMany({ sessionId });
    await db.collection('session_activity').deleteMany({ sessionId });
    await db.collection('sessions').deleteOne({ _id: sessionId } as never);
    notification.mock.restore();
    await (await getMongoClient()).close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
