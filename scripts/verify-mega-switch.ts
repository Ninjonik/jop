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
import { describeStudioLayout } from '../src/lib/station/studio-link';

async function main() {
  const cloud = mock.method(robloxRuntimeInterpreter, 'sessionChanged', async () => {});
  const db = await getMongoDb();
  const sessionId = `mega-switch-qa-${randomUUID()}`;
  const now = new Date().toISOString();
  try {
    await db.collection('sessions').insertOne(
      sessionDocumentSchema.parse({
        _id: sessionId,
        status: 'active',
        mockMode: false,
        interpreter: { kind: 'roblox', universeId: '1', placeId: '1', serverId: sessionId },
        createdAt: now,
        updatedAt: now,
        topology: { lineblockLinks: {} },
        runtime: { trains: {}, lineblocks: {}, physicalOccupations: {} },
      }) as never,
    );
    let tick = Date.now();
    for (const type of ['singleMegaSwitch', 'singleMegaSwitchNoOcp']) {
      const layout = createInitialStationLayout(12, 9, tiles, stateGroups);
      const id = placePieceAt(layout, type, 4, 2, tiles, stateGroups)!;
      const button = placePieceAt(layout, 'switchButton', 0, 0, tiles, stateGroups)!;
      layout.connections[button] = `${id}:main`;
      const manifestPiece = describeStudioLayout('test', layout, tiles).find(
        (p) => p.pieceId === id,
      )!;
      assert.equal(manifestPiece.capabilities?.switch, true);
      assert.equal(manifestPiece.capabilities?.occupation, type === 'singleMegaSwitch');
      const stationId = type.toLowerCase();
      const station = stationDocumentSchema.parse({
        _id: `${sessionId}:${stationId}`,
        sessionId,
        stationId,
        revision: 0,
        layout,
        runtime: {
          pendingActions: {},
          activeTrainRoutes: {},
          switchAlignments: {},
          routeSelection: null,
          lineblockPremainLinks: {},
          premainSignalStates: {},
        },
        createdAt: now,
        updatedAt: now,
      });
      await db.collection<StationDocument>('stations').insertOne(station);
      await stationService.applyRobloxSwitchFeedback(sessionId, {
        stationId,
        pieceId: id,
        controlSlot: 'main',
        position: 'right',
        observedAt: new Date(++tick).toISOString(),
      });
      const aligned = (await stationService.getStation(sessionId, stationId))!;
      assert.equal(aligned.runtime.switchAlignments[id].traversableState, 'blTtr');
      if (type === 'singleMegaSwitch') {
        for (const state of ['t', 'blTbr']) {
          const send = async (occupied: boolean) =>
            stationService.applyRobloxOccupation(sessionId, {
              eventId: randomUUID(),
              stationId,
              pieceId: id,
              traversalState: state,
              occupied,
              vehicles: [],
              observedAt: new Date(++tick).toISOString(),
            });
          if (state === 'blTbr')
            await stationService.applyRobloxSwitchFeedback(sessionId, {
              stationId,
              pieceId: id,
              controlSlot: 'main',
              position: 'left',
              observedAt: new Date(++tick).toISOString(),
            });
          await send(true);
          const occupied = (await stationService.getStation(sessionId, stationId))!;
          assert.equal(occupied.layout.pieces[id].state.groups.occupation.variant, 'occupied');
          assert.equal(
            occupied.layout.pieces[id].state.groups.occupation.state,
            state === 't' ? 'blTtr' : 'blTbr',
          );
          await assert.rejects(
            () =>
              stationService.submitSwitchSetPosition({
                commandId: randomUUID(),
                sessionId,
                stationId,
                type: 'switch:set-position',
                issuedAt: new Date().toISOString(),
                actor: { type: 'user', id: 'mega-test' },
                payload: { pieceId: button, position: 'rightSet' },
              }),
            /occupied/i,
          );
          await send(false);
          const free = (await stationService.getStation(sessionId, stationId))!;
          assert.notEqual(free.layout.pieces[id].state.groups.occupation.variant, 'occupied');
        }
      } else assert.equal(aligned.layout.pieces[id].state.groups.occupation, undefined);
    }
    for (const noOcp of [false, true]) {
      for (const panel of ['lineblock', 'lineblockAhNoSig', 'lineblockAhSig']) {
        const layout = createInitialStationLayout(12, 4, tiles, stateGroups);
        const premain = placePieceAt(
          layout,
          noOcp ? 'premainSignalNoOcp' : 'premainSignal',
          0,
          2,
          tiles,
          stateGroups,
        )!;
        layout.pieces[premain].rotation = 180;
        placePieceAt(layout, 'entrySignal', 1, 2, tiles, stateGroups);
        placePieceAt(layout, 'departureSignal', 2, 2, tiles, stateGroups);
        const target = placePieceAt(layout, 'departureButton', 3, 2, tiles, stateGroups)!;
        placePieceAt(layout, 'track', 4, 2, tiles, stateGroups);
        placePieceAt(layout, 'departureButton', 5, 2, tiles, stateGroups);
        placePieceAt(layout, 'departureSignal', 6, 2, tiles, stateGroups);
        const block = placePieceAt(layout, panel, 1, 0, tiles, stateGroups)!;
        layout.connections[block] = premain;
        const stationId = `${panel.toLowerCase()}-${noOcp}`;
        const station = stationDocumentSchema.parse({
          _id: `${sessionId}:${stationId}`,
          sessionId,
          stationId,
          revision: 0,
          layout,
          runtime: {
            pendingActions: {},
            lineblockPremainLinks: {},
            premainSignalStates: {},
            routeSelection: null,
            activeTrainRoutes: {},
            switchAlignments: {},
          },
          createdAt: now,
          updatedAt: now,
        });
        await db.collection<StationDocument>('stations').insertOne(station);
        const unpaired = (await stationService.getStation(sessionId, stationId))!;
        assert.equal(unpaired.runtime.premainSignalStates[premain].withoutTzz, true);
        assert.equal(unpaired.runtime.premainSignalStates[premain].canBuildPath, true);
        assert.equal(
          buildRouteFromSelection(unpaired, premain, target, tiles).routeClass,
          'premain-to-platform',
        );
        assert.equal(
          buildRouteFromSelection(unpaired, target, premain, tiles).routeClass,
          'platform-to-premain',
        );
        // A paired block retains its protection even if its remote station is unavailable.
        await db.collection('sessions').updateOne({ _id: sessionId } as never, {
          $set: {
            'topology.lineblockLinks.qa': {
              id: 'qa',
              sessionId,
              a: { stationId, pieceId: block },
              b: { stationId: 'remote', pieceId: 'remote-block' },
              defaultFlow: 'neutral',
              createdAt: now,
            },
          },
        });
        const paired = (await stationService.getStation(sessionId, stationId))!;
        assert.equal(paired.runtime.premainSignalStates[premain].withoutTzz, false);
        assert.equal(paired.runtime.premainSignalStates[premain].canBuildPath, false);
        assert.throws(() => buildRouteFromSelection(paired, target, premain, tiles), /lineblock/);
        assert.equal(
          buildRouteFromSelection(paired, premain, target, tiles).routeClass,
          'premain-to-platform',
        );
        await db
          .collection('sessions')
          .updateOne({ _id: sessionId } as never, { $unset: { 'topology.lineblockLinks.qa': '' } });
        assert.equal(
          (await stationService.getStation(sessionId, stationId))!.runtime.premainSignalStates[
            premain
          ].withoutTzz,
          true,
        );
      }
    }
    console.log(
      'PASS: Server-derived without-TZZ routes for RPB/AH82A/AH83, OCP/NOOCP, pairing/unpairing and missing remote protection; latest Studio linker compatibility.',
    );
    console.log(
      'PASS: Mongo-persisted mega switch feedback, straight/legacy diagonal occupation, clearing and NOOCP alignment.',
    );
  } finally {
    // Barrier for the service's queued, fire-and-forget physical snapshot updates.
    await notifyRuntimeInterpreter(sessionId, () =>
      stationService.getRobloxPhysicalSnapshot(sessionId),
    );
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
    await db.collection('sessions').deleteOne({ _id: sessionId } as never);
    cloud.mock.restore();
    await (await getMongoClient()).close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
