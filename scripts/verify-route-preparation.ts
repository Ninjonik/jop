/** Persisted route preparation: prompt acceptance, long searches, stale inputs and recovery. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mock } from 'node:test';
import { stateGroups, tiles } from '../src/app/data/tiles';
import { getMongoClient, getMongoDb } from '../src/lib/server/mongo';
import { routePreparation } from '../src/lib/server/services/route-preparation';
import { waitForRouteSelection } from '../src/lib/server/services/route-selection-wait';
import {
  resumePendingRouteActions,
  stationService,
} from '../src/lib/server/services/station-service';
import {
  sessionDocumentSchema,
  stationDocumentSchema,
  type RouteInteractCommand,
  type SessionDocument,
  type StationDocument,
} from '../src/lib/station/domain';
import { createInitialStationLayout, placePieceAt } from '../src/lib/station/layout';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function until<T>(
  read: () => Promise<T>,
  matches: (value: T) => boolean,
  message: string,
): Promise<T> {
  const deadline = Date.now() + 10000;
  for (;;) {
    const value = await read();
    if (matches(value)) return value;
    assert.ok(Date.now() < deadline, message);
    await sleep(20);
  }
}

async function main() {
  const db = await getMongoDb();
  const sessionId = `route-preparation-qa-${randomUUID()}`;
  const now = new Date().toISOString();
  const stations = db.collection<StationDocument>('stations');
  const sessions = db.collection<SessionDocument>('sessions');
  const originalSearch = routePreparation.search;
  const gates: ReturnType<typeof deferred>[] = [];
  const fixture = async (stationId: string) => {
    const layout = createInitialStationLayout(7, 1, tiles, stateGroups);
    const source = placePieceAt(layout, 'departureButton', 0, 0, tiles, stateGroups)!;
    const signal = placePieceAt(layout, 'departureSignal', 1, 0, tiles, stateGroups)!;
    layout.pieces[signal].rotation = 180;
    const track = placePieceAt(layout, 'track', 2, 0, tiles, stateGroups)!;
    placePieceAt(layout, 'premainSignal', 3, 0, tiles, stateGroups);
    const target = placePieceAt(layout, 'shuntButton', 4, 0, tiles, stateGroups)!;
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
    }) as StationDocument;
    await stations.insertOne(station);
    const read = async () => {
      const result = await stations.findOne({ sessionId, stationId });
      assert.ok(result);
      return result;
    };
    const command = (pieceId: string): RouteInteractCommand => ({
      commandId: randomUUID(),
      sessionId,
      stationId,
      issuedAt: new Date().toISOString(),
      type: 'route:interact',
      actor: { type: 'user', id: 'qa' },
      payload: { pieceId, button: 'left', control: 'normal' },
    });
    const start = async () => {
      const first = command(source);
      await stationService.submitRouteInteract(first);
      const second = command(target);
      second.payload.expectedSelectionId = first.commandId;
      const result = await stationService.submitRouteInteract(second);
      assert.equal(result.kind, 'build-queued');
      return { result, first, second };
    };
    return { stationId, source, target, signal, track, read, command, start };
  };
  let searchMock: ReturnType<typeof mock.method> | undefined;
  try {
    await sessions.insertOne(
      sessionDocumentSchema.parse({
        _id: sessionId,
        status: 'active',
        mockMode: true,
        createdAt: now,
        updatedAt: now,
        topology: { lineblockLinks: {} },
        runtime: { trains: {}, lineblocks: {}, physicalOccupations: {} },
      }),
    );
    const slow = await fixture('slow');
    const unrelated = await fixture('unrelated');
    const entered = deferred();
    const release = deferred();
    gates.push(release);
    searchMock = mock.method(
      routePreparation,
      'search',
      async (...args: Parameters<typeof originalSearch>) => {
        entered.resolve();
        await release.promise;
        return originalSearch(...args);
      },
    );
    const acceptedAt = Date.now();
    const { result, first, second } = await slow.start();
    await entered.promise;
    assert.ok(Date.now() - acceptedAt < 1500, 'acceptance must not wait for route preparation');
    assert.equal(result.station.layout.pieces[slow.source].state.groups.button.variant, 'blinking');
    assert.equal(result.station.layout.pieces[slow.target].state.groups.button.variant, 'blinking');
    assert.equal(result.station.runtime.pendingActions[second.commandId].payload.path, undefined);
    await waitForRouteSelection(sessionId, slow.stationId, first.commandId, second.commandId);
    assert.equal((await stationService.submitRouteInteract(second)).kind, 'build-queued');
    await assert.rejects(stationService.submitRouteInteract(slow.command(slow.source)), /Počkajte/);
    // Preparation never holds the session mutation lock.
    assert.equal(
      (await stationService.submitRouteInteract(unrelated.command(unrelated.source))).kind,
      'selection-started',
    );
    await sleep(2200);
    const pending = await slow.read();
    assert.equal(pending.runtime.pendingActions[second.commandId].payload.preparing, true);
    assert.equal(Object.keys(pending.runtime.activeTrainRoutes).length, 0);
    assert.equal(pending.layout.pieces[slow.signal].state.groups.signal.state, 'default');
    const releasedAt = Date.now();
    release.resolve();
    const completed = await until(
      slow.read,
      (s) => !!s.runtime.activeTrainRoutes[second.commandId],
      'slow route never completed',
    );
    assert.ok(Date.now() - releasedAt < 1500, 'no second two-second delay after preparation');
    assert.equal(Object.keys(completed.runtime.pendingActions).length, 0);
    assert.ok(
      stationDocumentSchema.safeParse(completed).success,
      'persisted success must be a valid realtime snapshot',
    );
    searchMock.mock.restore();
    searchMock = undefined;
    console.log(
      'Long preparation: prompt persisted blinking, duplicate protection, unrelated commands responsive, no extra delay',
    );

    const fast = await fixture('fast');
    const fastAt = Date.now();
    const fastBuild = await fast.start();
    await sleep(150);
    assert.equal(Object.keys((await fast.read()).runtime.activeTrainRoutes).length, 0);
    await until(
      fast.read,
      (s) => !!s.runtime.activeTrainRoutes[fastBuild.second.commandId],
      'fast route never completed',
    );
    assert.ok(Date.now() - fastAt >= 2000, 'fast preparation must retain two seconds of blinking');
    console.log('Fast preparation: two-second minimum retained');

    const stale = await fixture('stale');
    const searched = deferred();
    const resume = deferred();
    gates.push(resume);
    let searches = 0;
    searchMock = mock.method(
      routePreparation,
      'search',
      async (...args: Parameters<typeof originalSearch>) => {
        searches++;
        const route = await originalSearch(...args);
        if (searches === 1) {
          searched.resolve();
          await resume.promise;
        }
        return route;
      },
    );
    const staleBuild = await stale.start();
    await searched.promise;
    await sessions.updateOne(
      { _id: sessionId },
      {
        $set: {
          [`runtime.physicalOccupations.${stale.stationId}`]: {
            stationId: stale.stationId,
            pieceId: stale.track,
            occupied: true,
            traversalState: null,
            vehicles: [],
            eventId: randomUUID(),
            observedAt: new Date().toISOString(),
          },
        },
      },
    );
    resume.resolve();
    const failed = await until(
      stale.read,
      (s) => !!s.runtime.lastRouteBuildFailure,
      'stale route did not report failure',
    );
    assert.ok(searches >= 2, 'changed occupancy must invalidate a successful preparation');
    assert.equal(Object.keys(failed.runtime.activeTrainRoutes).length, 0);
    assert.equal(Object.keys(failed.runtime.pendingActions).length, 0);
    assert.equal(failed.runtime.lastRouteBuildFailure?.actionId, staleBuild.second.commandId);
    assert.ok(
      stationDocumentSchema.safeParse(failed).success,
      'persisted failure must be a valid realtime snapshot',
    );
    assert.equal(failed.layout.pieces[stale.track].state.groups.occupation.state, 'occupied');
    assert.equal(failed.layout.pieces[stale.target].state.groups.button.variant, 'normal');
    assert.equal(
      (await db.collection('station_actions').findOne({ actionId: staleBuild.second.commandId }))
        ?.status,
      'failed',
    );
    await stationService.submitRouteInteract(stale.command(stale.source));
    assert.equal((await stale.read()).runtime.lastRouteBuildFailure, undefined);
    searchMock.mock.restore();
    searchMock = undefined;
    console.log(
      'Changed occupancy: stale result rejected, route searched again, failure persisted and displayed, next selection clears it',
    );

    const reset = await fixture('reset');
    const resetEntered = deferred();
    const resetRelease = deferred();
    gates.push(resetRelease);
    searchMock = mock.method(
      routePreparation,
      'search',
      async (...args: Parameters<typeof originalSearch>) => {
        const route = await originalSearch(...args);
        resetEntered.resolve();
        await resetRelease.promise;
        return route;
      },
    );
    await reset.start();
    await resetEntered.promise;
    await stationService.resetReservations({
      commandId: randomUUID(),
      sessionId,
      stationId: reset.stationId,
      issuedAt: now,
      type: 'route:reset-reservations',
      actor: { type: 'user', id: 'qa' },
      payload: {},
    });
    resetRelease.resolve();
    await sleep(2200);
    assert.equal(Object.keys((await reset.read()).runtime.activeTrainRoutes).length, 0);
    searchMock.mock.restore();
    searchMock = undefined;
    console.log('Reset during preparation: removed pending action cannot resurrect a route');

    const recovered = await fixture('recovered');
    const recoveryId = randomUUID();
    await stations.updateOne(
      { sessionId, stationId: recovered.stationId },
      {
        $set: {
          [`runtime.pendingActions.${recoveryId}`]: {
            id: recoveryId,
            type: 'route:build-normal',
            status: 'queued',
            sessionId,
            stationId: recovered.stationId,
            issuedAt: now,
            startedAt: null,
            dueAt: now,
            finishedAt: null,
            payload: {
              routeType: 'normal',
              sourcePieceId: recovered.source,
              targetPieceId: recovered.target,
              sourceControl: 'normal',
              targetControl: 'normal',
              preparing: true,
            },
          },
        },
      },
    );
    await resumePendingRouteActions(sessionId);
    await until(
      recovered.read,
      (s) => !!s.runtime.activeTrainRoutes[recoveryId],
      'persisted route preparation did not recover',
    );
    console.log(
      'Recovery: persisted unfinished preparation resumes without a browser subscription',
    );
  } finally {
    for (const gate of gates) gate.resolve();
    searchMock?.mock.restore();
    await stations.deleteMany({ sessionId });
    await db.collection('station_actions').deleteMany({ sessionId });
    await db.collection('session_activity').deleteMany({ sessionId });
    await sessions.deleteOne({ _id: sessionId });
    await (await getMongoClient()).close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
