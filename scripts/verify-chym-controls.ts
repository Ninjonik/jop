import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mock } from 'node:test';
import { tiles } from '../src/app/data/tiles';
import { getMongoClient, getMongoDb } from '../src/lib/server/mongo';
import { robloxRuntimeInterpreter } from '../src/lib/server/roblox/roblox-open-cloud-port';
import { notifyRuntimeInterpreter } from '../src/lib/server/roblox/runtime-interpreter';
import { stationService } from '../src/lib/server/services/station-service';
import { flushSessionActivity } from '../src/lib/server/session-activity';
import { sessionDocumentSchema, stationDocumentSchema } from '../src/lib/station/domain';
import {
  getLineblockPremainLinksFromLayout,
  getPrivolavaciaSignalLinksFromLayout,
  isTrainRouteButton,
} from '../src/lib/station/layout';
import {
  buildRouteFromSelection,
  getOutboundRoutePremainPieceId,
  getPremainEntrySignal,
} from '../src/lib/station/routes';

// Run with a read-only exported audit snapshot; never operates its original session.
async function main() {
  const source = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  const original = source.stations[0];
  const station = stationDocumentSchema.parse({
    ...original,
    _id: randomUUID(),
    sessionId: `chym-qa-${randomUUID()}`,
  });
  station.runtime = {
    approachBellTokens: {},
    physicalTrainLabels: {},
    privolavaciaSelection: null,
    activePrivolavaciaSignals: {},
    pendingActions: {},
    activeTrainRoutes: {},
    switchAlignments: {},
    routeSelection: null,
    lineblockPremainLinks: {},
    premainSignalStates: {},
  };
  for (const piece of Object.values(station.layout.pieces)) {
    if (piece.state.groups.occupation)
      piece.state.groups.occupation = { state: 'default', variant: 'normal' };
  }
  const approaches = Object.keys(station.layout.pieces).filter((id) =>
    station.layout.pieces[id].type.startsWith('premainSignal'),
  );
  const targets = Object.keys(station.layout.pieces).filter((id) =>
    isTrainRouteButton(station.layout.pieces[id]),
  );
  let routes = 0;
  const validRoutes: ReturnType<typeof buildRouteFromSelection>[] = [];
  for (const from of approaches) {
    assert.ok(getPremainEntrySignal(station, from, tiles), `Missing entry for ${from}`);
    for (const to of targets) {
      try {
        const r = buildRouteFromSelection(station, from, to, tiles);
        assert.equal(r.targetPieceId, to);
        assert.ok(r.path.some((step) => step.pieceId === to));
        validRoutes.push(r);
        routes++;
      } catch (e) {
        if (
          !(e instanceof Error) ||
          !/No valid route|derive route|route endpoints|entrance target must not pass/.test(
            e.message,
          )
        )
          throw e;
      }
    }
  }
  assert.ok(routes >= approaches.length);
  console.log(
    `PASS: actual Chým layout: ${approaches.length} independent PN approach lookups and ${routes} train routes.`,
  );
  const db = await getMongoDb();
  const cloud = mock.method(robloxRuntimeInterpreter, 'sessionChanged', async () => {});
  const now = new Date().toISOString();
  try {
    await db.collection('sessions').insertOne(
      sessionDocumentSchema.parse({
        _id: station.sessionId,
        status: 'active',
        mockMode: false,
        interpreter: {
          kind: 'roblox',
          universeId: '1',
          placeId: '1',
          serverId: station.sessionId,
        },
        createdAt: now,
        updatedAt: now,
        topology: { lineblockLinks: {} },
        runtime: { trains: {}, lineblocks: {}, physicalOccupations: {} },
      }) as never,
    );
    await db.collection('stations').insertOne(station as never);
    let throughCount = 0;
    for (const [index, route] of validRoutes.entries()) {
      const active = { ...route, id: `route-${index}`, createdAt: now, passedSignalPieceIds: [] };
      await db.collection('stations').updateOne(
        { sessionId: station.sessionId, stationId: station.stationId },
        {
          $set: { 'runtime.activeTrainRoutes': { [active.id]: active } },
        },
      );
      const snapshot = await stationService.getRobloxPhysicalSnapshot(station.sessionId);
      const rendered = snapshot.stations.find((s) => s.stationId === station.stationId)!;
      for (const reservation of route.reservedOccupations) {
        assert.deepEqual(
          rendered.pieces[reservation.pieceId].groups.occupation,
          { state: reservation.state, variant: reservation.variant },
          'every continuation reservation is rendered separately from red occupation',
        );
      }
      if (getOutboundRoutePremainPieceId(station, active)) {
        const entryId = getPremainEntrySignal(station, route.sourcePieceId, tiles)!;
        assert.match(rendered.pieces[entryId].resolvedSignalAspect!, /^proceed/);
        assert.ok(!rendered.pieces[entryId].resolvedSignalAspect!.includes('Caution'));
        throughCount++;
      }
    }
    await db
      .collection('stations')
      .updateOne(
        { sessionId: station.sessionId, stationId: station.stationId },
        { $set: { 'runtime.activeTrainRoutes': {} } },
      );
    console.log(
      `PASS: ${validRoutes.length} actual route reservation snapshots, including ${throughCount} outbound through-route aspects.`,
    );
    const pnLinks = getPrivolavaciaSignalLinksFromLayout(station.layout);
    let cancelled = 0;
    for (const from of approaches) {
      const signal = getPremainEntrySignal(station, from, tiles)!;
      const counter = Object.keys(pnLinks).find((id) => pnLinks[id].includes(signal));
      if (!counter) continue;
      const command = (pieceId: string, button: 'left' | 'middle' | 'right') => ({
        commandId: randomUUID(),
        sessionId: station.sessionId,
        stationId: station.stationId,
        type: 'privolavacia:interact' as const,
        issuedAt: now,
        actor: { type: 'user' as const, id: 'qa' },
        payload: { pieceId, button },
      });
      await stationService.submitPrivolavaciaInteract(command(counter, 'middle'));
      const active = (await stationService.getStation(station.sessionId, station.stationId))!;
      assert.ok(active.runtime.activePrivolavaciaSignals[signal]);
      const digits = JSON.stringify(active.layout.pieces[counter].state.texts);
      await stationService.submitPrivolavaciaInteract(command(from, 'right'));
      const cleared = (await stationService.getStation(station.sessionId, station.stationId))!;
      assert.equal(cleared.runtime.activePrivolavaciaSignals[signal], undefined);
      assert.equal(JSON.stringify(cleared.layout.pieces[counter].state.texts), digits);
      cancelled++;
    }
    assert.equal(
      cancelled,
      Object.keys(getPrivolavaciaSignalLinksFromLayout(station.layout)).length,
    );
    const points = Object.keys(station.layout.pieces).find(
      (id) => station.layout.pieces[id].type === 'singleMegaSwitch',
    )!;
    await stationService.applyRobloxSwitchFeedback(station.sessionId, {
      stationId: station.stationId.toLowerCase(),
      pieceId: points,
      controlSlot: 'main',
      position: 'right',
      observedAt: new Date().toISOString(),
    });
    assert.equal(
      (await stationService.getStation(station.sessionId, station.stationId))!.runtime
        .switchAlignments[points].traversableState,
      'blTtr',
    );
    const track = Object.keys(station.layout.pieces).find(
      (id) => station.layout.pieces[id].type === 'track',
    )!;
    for (const occupied of [true, false]) {
      await stationService.applyRobloxOccupation(station.sessionId, {
        eventId: randomUUID(),
        stationId: station.stationId.toLowerCase(),
        pieceId: track,
        occupied,
        observedAt: new Date().toISOString(),
      });
      const saved = await db.collection('sessions').findOne({ _id: station.sessionId } as never);
      const occupations = Object.values(saved!.runtime.physicalOccupations) as Array<{
        stationId: string;
        occupied: boolean;
      }>;
      assert.equal(occupations[0].stationId, station.stationId);
      assert.equal(occupations[0].occupied, occupied);
      const rendered = (await stationService.getStation(station.sessionId, station.stationId))!;
      assert.equal(
        rendered.layout.pieces[track].state.groups.occupation.state === 'occupied' ||
          rendered.layout.pieces[track].state.groups.occupation.variant === 'occupied',
        occupied,
      );
    }
    console.log(
      `PASS: ${cancelled} actual PN activation/cancellation cycles retain counters; lowercase bridge reports occupy/clear the capitalised station.`,
    );
    console.log(
      'Authored RPB approach links:',
      Object.keys(getLineblockPremainLinksFromLayout(station.layout)).length,
    );
  } finally {
    await notifyRuntimeInterpreter(station.sessionId, () =>
      stationService.getRobloxPhysicalSnapshot(station.sessionId),
    );
    await flushSessionActivity();
    for (const name of [
      'stations',
      'station_actions',
      'session_chat_messages',
      'session_activity',
      'roblox_runtime_updates',
    ])
      await db.collection(name).deleteMany({ sessionId: station.sessionId });
    await db.collection('roblox_runtime_state').deleteOne({ _id: station.sessionId } as never);
    await db.collection('sessions').deleteOne({ _id: station.sessionId } as never);
    cloud.mock.restore();
    await (await getMongoClient()).close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
