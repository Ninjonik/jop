import type { SessionDocument } from '../src/lib/station/domain';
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
  const notifications = mock.method(robloxRuntimeInterpreter, 'sessionChanged', async () => {});
  const ids: string[] = [];
  try {
    for (const { variant, arrangement } of [
      { variant: 'ah83', arrangement: 'split' },
      { variant: 'ah82a', arrangement: 'single' },
    ] as const) {
      const sessionId = 'ah-qa-' + randomUUID();
      ids.push(sessionId);
      const now = new Date().toISOString();
      const endpoints = ['a', 'b'].map((stationId, index) => {
        const layout = createInitialStationLayout(12, 5, tiles, stateGroups);
        // Opposite boundaries exercise both outward directions.
        const x = (column: number) => (index === 0 ? column : 11 - column);
        const approach = placePieceAt(layout, 'shuntButton', x(0), 2, tiles, stateGroups)!;
        const premain = placePieceAt(layout, 'premainSignal', x(1), 2, tiles, stateGroups)!;
        layout.pieces[premain].rotation = index === 0 ? 180 : 0;
        const entry = placePieceAt(layout, 'entrySignal', x(2), 2, tiles, stateGroups)!;
        layout.pieces[entry].rotation = index === 0 ? 0 : 180;
        const departureSignal = placePieceAt(
          layout,
          'departureSignal',
          x(3),
          2,
          tiles,
          stateGroups,
        )!;
        layout.pieces[departureSignal].rotation = index === 0 ? 180 : 0;
        placePieceAt(layout, 'departureButton', x(4), 2, tiles, stateGroups);
        const platform = placePieceAt(layout, 'track', x(5), 2, tiles, stateGroups)!;
        layout.pieces[platform].trackLabel = '1';
        placePieceAt(layout, 'departureButton', x(6), 2, tiles, stateGroups);
        placePieceAt(layout, 'departureSignal', x(7), 2, tiles, stateGroups);
        const lineblock = placePieceAt(
          layout,
          arrangement === 'split' ? 'lineblockAhSig' : 'lineblockAhNoSig',
          4,
          0,
          tiles,
          stateGroups,
        )!;
        layout.connections[lineblock] = premain;
        layout.connections[premain] = lineblock;
        layout.pieces[lineblock].state.groups.lineblock.state =
          index === 0 ? 'receiving' : 'sending';
        layout.pieces[lineblock].ah = {
          variant,
          arrangement,
          combinedDistant: arrangement === 'split',
          entrySignalPieceId: entry,
        };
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
      await db.collection<StationDocument>('stations').insertMany(endpoints.map((e) => e.station));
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
                a: { stationId: 'a', pieceId: a.lineblock },
                b: { stationId: 'b', pieceId: b.lineblock },
                defaultFlow: variant === 'ah83' ? 'neutral' : 'b-receiving',
                createdAt: now,
              },
            },
          },
          runtime: {
            trains: {},
            lineblocks: {
              link: {
                arrivalAcknowledgementEligible: false,
                entryPassed: false,
                entryReleasePieceIds: [],
                trainId: null,
                updatedAt: now,
              },
            },
            physicalOccupations: {},
          },
        }),
      );
      // No heartbeat or observations: a live link must still reject both edits.
      const changeDirection = () =>
        stationService.updateLineblockLinkDefaultFlow(sessionId, 'link', 'a-receiving');
      const disconnect = () => stationService.removeLineblockLink(sessionId, 'link');
      await assert.rejects(changeDirection(), /occupied, unknown or reserved/);
      await assert.rejects(disconnect(), /occupied, unknown or reserved/);
      const sessions = db.collection<SessionDocument>('sessions');
      const original = (await sessions.findOne({ _id: sessionId }))!;
      await sessions.updateOne(
        { _id: sessionId },
        { $set: { mockMode: true, interpreter: { kind: 'mock' } } },
      );
      if (variant === 'ah82a')
        await assert.rejects(
          stationService.updateLineblockLinkDefaultFlow(sessionId, 'link', 'neutral'),
          /requires a direction/,
        );
      await changeDirection();
      const draft = (await sessions.findOne({ _id: sessionId }))!;
      assert.equal(draft.topology.lineblockLinks.link.defaultFlow, 'a-receiving');
      assert.equal(draft.runtime.lineblocks.link.ah?.sender, 'b');
      await sessions.updateOne(
        { _id: sessionId },
        { $set: { 'runtime.lineblocks.link.ah.locked.a': true } },
      );
      await assert.rejects(disconnect(), /occupied, unknown or reserved/);
      await assert.rejects(changeDirection(), /occupied, unknown or reserved/);
      await sessions.replaceOne({ _id: sessionId }, draft);
      await disconnect();
      const removed = (await sessions.findOne({ _id: sessionId }))!;
      assert.equal(removed.topology.lineblockLinks.link, undefined);
      assert.equal(removed.runtime.lineblocks.link, undefined);
      await sessions.replaceOne({ _id: sessionId }, original);
      for (const { station } of endpoints)
        await db.collection<StationDocument>('stations').replaceOne({ _id: station._id }, station);
      console.log('PASS: offline configuration and live/locked guards', variant);
      let observation = Date.now();
      const occupy = (
        endpoint: typeof a,
        ahSection: 'near' | 'far' | 'whole',
        occupied: boolean,
        sourceId: string,
        unknown = false,
      ) =>
        stationService.applyRobloxOccupation(sessionId, {
          stationId: endpoint.stationId,
          pieceId: endpoint.lineblock,
          eventId: randomUUID(),
          ahSection,
          sourceId,
          occupied,
          unknown,
          observedAt: new Date(++observation).toISOString(),
        });
      const command = (
        endpoint: typeof a,
        type: import('../src/lib/station/automatic-block').AhCommand,
        commandId = randomUUID(),
      ) =>
        stationService.submitLineblockAction({
          commandId,
          sessionId,
          stationId: endpoint.stationId,
          type,
          issuedAt: now,
          actor: { type: 'user', id: 'ah-qa' },
          payload: { pieceId: endpoint.lineblock },
        });
      const snapshot = () => stationService.getRobloxPhysicalSnapshot(sessionId);
      const piece = async (endpoint: typeof a) =>
        (await snapshot()).stations.find((s) => s.stationId === endpoint.stationId)!.pieces[
          endpoint.lineblock
        ];
      await assert.rejects(command(b, 'ah:grant-consent'));
      await occupy(a, arrangement === 'split' ? 'near' : 'whole', false, 'detector-a');
      if (arrangement === 'split') await occupy(b, 'near', false, 'detector-b');
      if (variant === 'ah83') await command(b, 'ah:grant-consent');
      else {
        await command(b, 'ah:request-consent');
        assert.equal((await piece(b)).groups.ahFree.state, 'request');
        assert.equal((await piece(a)).groups.ahConsent.state, 'requested');
        await command(b, 'ah:cancel-request');
      }
      assert.equal((await piece(a)).groups.lineblock.state, 'sendingFree');
      if (arrangement === 'split') {
        assert.equal((await piece(b)).resolvedSignalAspect, 'caution');
        const pnId = randomUUID();
        await command(b, 'ah:call-on', pnId);
        await command(b, 'ah:call-on', pnId);
        assert.equal((await piece(b)).resolvedSignalAspect, 'callOn');
        const stored = await db.collection<SessionDocument>('sessions').findOne({ _id: sessionId });
        assert.equal(stored!.runtime.lineblocks.link.ah!.pnCount.b, 1);
        const stopId = randomUUID();
        await command(b, 'ah:stop-signal', stopId);
        await command(b, 'ah:stop-signal', stopId);
        assert.equal((await piece(b)).texts.stopcounter, '000001');
        assert.equal((await piece(b)).texts.blockresetcounter, '000000');
        assert.equal((await piece(b)).resolvedSignalAspect, 'danger');
        await assert.rejects(command(b, 'ah:call-on'));
        await command(b, 'ah:release-signal');
      }
      await occupy(a, arrangement === 'split' ? 'near' : 'whole', true, 'detector-a');
      assert.equal((await piece(a)).groups.lineblock.state, 'sending');
      await assert.rejects(command(b, 'ah:request-consent'));
      await occupy(a, arrangement === 'split' ? 'near' : 'whole', false, 'detector-a');
      assert.equal((await piece(a)).groups.lineblock.state, 'sendingFree');
      if (arrangement === 'split') {
        await occupy(b, 'near', true, 'detector-b');
        assert.equal((await piece(b)).resolvedSignalAspect, 'danger');
        assert.equal(
          (await piece(a)).groups.lineblock.state,
          variant === 'ah83' ? 'sendingFree' : 'sending',
        );
        await occupy(b, 'near', false, 'detector-b', true);
        assert.equal((await piece(b)).resolvedSignalAspect, 'danger');
        await occupy(b, 'near', false, 'detector-b');
        assert.equal((await piece(b)).resolvedSignalAspect, 'caution');
      }
      assert.equal((await piece(a)).groups.lineblock.state, 'sendingFree');
      const departureButton = Object.keys(a.station.layout.pieces).find(
        (id) => a.station.layout.pieces[id].type === 'departureButton',
      )!;
      const routeClick = (pieceId: string, button: 'left' | 'right', emergencyCancel = false) =>
        stationService.submitRouteInteract({
          commandId: randomUUID(),
          sessionId,
          stationId: a.stationId,
          type: 'route:interact',
          issuedAt: new Date().toISOString(),
          actor: { type: 'user', id: 'ah-qa' },
          payload: { pieceId, button, control: 'normal', emergencyCancel },
        });
      if (variant === 'ah83') {
        await occupy(b, 'near', true, 'detector-b');
        assert.equal((await piece(a)).groups.ahFree.state, 'free');
      }
      await routeClick(departureButton, 'left');
      await routeClick(a.approach, 'left');
      let built: StationDocument | null = null;
      for (let i = 0; i < 80; i++) {
        built = await stationService.getStation(sessionId, a.stationId);
        if (Object.keys(built!.runtime.activeTrainRoutes).length) break;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      assert.ok(
        Object.keys(built!.runtime.activeTrainRoutes).length,
        'AH departure route was not established: ' +
          JSON.stringify(built!.runtime.lastRouteBuildFailure),
      );
      assert.equal((await piece(a)).groups.lineblock.state, 'sending');
      assert.equal((await piece(a)).groups.ahFree.state, 'held');
      assert.equal((await piece(b)).groups.ahFree.state, 'held');
      if (variant === 'ah83') {
        assert.equal((await piece(b)).resolvedSignalAspect, 'danger');
        await occupy(b, 'near', false, 'detector-b');
        assert.equal((await piece(b)).groups.ahFree.state, 'held');
        assert.equal((await piece(b)).resolvedSignalAspect, 'caution');
        assert.equal((await piece(a)).groups.ahFree.state, 'held');
      }
      await assert.rejects(command(b, 'ah:request-consent'));
      await routeClick(departureButton, 'right');
      await routeClick(departureButton, 'right', true);
      if (variant === 'ah83') {
        assert.equal((await piece(a)).groups.lineblock.state, 'sending');
        const resetId = randomUUID();
        await command(a, 'ah:reset-block-condition', resetId);
        await command(a, 'ah:reset-block-condition', resetId);
        assert.equal((await piece(a)).texts.blockresetcounter, '000001');
        assert.equal((await piece(a)).texts.stopcounter, '000000');
        assert.equal((await piece(b)).texts.stopcounter, '000001');
      }
      assert.equal((await piece(a)).groups.lineblock.state, 'sendingFree');
      console.log(
        'PASS persisted AH',
        variant,
        arrangement,
        'paired snapshots, physical aspects, detector release, duplicate commands and exceptional controls',
      );
    }
  } finally {
    // Forced test cancellation leaves the regular deferred callback scheduled.
    // Clear only callbacks belonging to these UUID fixtures before closing Mongo.
    for (const [key, timer] of globalThis.__jopRouteActionTasks ?? []) {
      if (ids.includes(JSON.parse(key)[0])) {
        clearTimeout(timer);
        globalThis.__jopRouteActionTasks?.delete(key);
      }
    }
    for (const sessionId of ids) {
      await notifyRuntimeInterpreter(sessionId, () =>
        stationService.getRobloxPhysicalSnapshot(sessionId),
      ).catch(() => {});
    }
    await flushSessionActivity();
    notifications.mock.restore();
    for (const collection of [
      'stations',
      'gsm_r_vehicles',
      'roblox_runtime_state',
      'roblox_runtime_updates',
      'session_activity',
      'station_actions',
      'session_clocks',
    ])
      await db.collection(collection).deleteMany({ sessionId: { $in: ids } });
    await db.collection('sessions').deleteMany({ _id: { $in: ids } } as never);
    await (await getMongoClient()).close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
