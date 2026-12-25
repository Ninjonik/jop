import { stateGroups, tiles } from '@/app/data/tiles';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ActiveTrainRoute, StationDocument } from '../domain';
import { deserializeStationLayout, serializeStationLayout } from '../domain';
import { createInitialStationLayout, getLevelCrossingConnectionKey, placePieceAt } from '../layout';
import {
  advanceCrossings,
  approachSeconds,
  crossingHeld,
  holdCrossingRoute,
} from '../level-crossings';

function road(mode: 'line' | 'station') {
  const layout = createInitialStationLayout(10, 6, tiles, stateGroups);
  function row(y: number) {
    const put = (x: number, type = 'track') => placePieceAt(layout, type, x, y, tiles, stateGroups);
    const id = put(4, 'trackCrossing'),
      left = put(3),
      right = put(5),
      far = put(1),
      exit = put(7),
      start = put(2, 'departureSignal');
    layout.pieces[id].crossingMode = mode;
    for (const t of [left, right, far, exit])
      layout.connections[getLevelCrossingConnectionKey(id, t)] = t;
    return { id, left, right, far, exit, start };
  }
  const a = row(1),
    b = row(2);
  const station: StationDocument = {
    _id: 'test',
    stationId: 'demo',
    sessionId: 'session',
    revision: 0,
    createdAt: '',
    updatedAt: '',
    layout: deserializeStationLayout(serializeStationLayout(layout)),
    runtime: {
      pendingActions: {},
      activeTrainRoutes: {},
      routeSelection: null,
      privolavaciaSelection: null,
      lineblockPremainLinks: {},
      premainSignalStates: {},
      activePrivolavaciaSignals: {},
      switchAlignments: {},
    },
  };
  function reserve(track: typeof a) {
    const route: ActiveTrainRoute = {
      id: track.id,
      routeClass: 'signal-to-signal',
      routeType: 'normal',
      direction: 'left-to-right',
      sourcePieceId: track.start,
      targetPieceId: track.exit,
      createdAt: '',
      passedSignalPieceIds: [],
      signalPieceIds: [track.start],
      targetPlatformDepartureSignalPieceId: null,
      reservedOccupations: [{ pieceId: track.id, state: 'reserved', variant: 'normal' }],
      path: [track.start, track.left, track.id, track.right].map((pieceId) => ({
        pieceId,
        occupationState: 'occupied',
        traversalState: 'occupied',
        signalPieceId: null,
      })),
    };
    station.runtime.activeTrainRoutes[route.id] = route;
    return route;
  }
  function step(now: number, ...ids: string[]) {
    const deadlines = advanceCrossings(station, new Set(ids), now);
    const states = station.runtime.crossingStates!;
    assert.equal(states[a.id].warningSince, states[b.id].warningSince);
    assert.equal(states[a.id].whiteAllowed, states[b.id].whiteAllowed);
    return { ...states[a.id], deadlines };
  }
  return { station, step, reserve, a, b };
}

test('a shunt protects an empty approach before clearing, in either direction', () => {
  for (const reverse of [false, true]) {
    const { station, a, step, reserve } = road('station');
    const route = reserve(a);
    route.routeType = 'shunt';
    if (reverse) route.direction = 'right-to-left';
    const first = step(1000);
    const deadline = 1000 + approachSeconds(undefined) * 1000;
    assert.equal(first.deadlines.get(route.id), deadline);
    holdCrossingRoute(station, route.id, deadline);
    assert.equal(crossingHeld(station, route), true);
    assert.equal(step(5000).warningSince, 1000);
    delete station.runtime.pendingActions['crossing-' + route.id];
    assert.equal(step(deadline).warningSince, 1000);
    step(deadline + 100, a.id);
    assert.equal(step(deadline + 200, reverse ? a.left : a.right).warningSince, null);
  }
});

test('an immediate shunt back across the road starts a fresh warning after a passage', () => {
  const { station, a, step, reserve } = road('station');
  step(0, a.left);
  step(1000, a.id);
  assert.equal(step(2000, a.right).warningSince, null);
  const route = reserve(a);
  route.routeType = 'shunt';
  route.direction = 'right-to-left';
  const due = advanceCrossings(station, new Set([a.right]), 3000, route.id);
  assert.equal(due.get(route.id), 3000 + approachSeconds(undefined) * 1000);
  assert.equal(step(4000, a.right).warningSince, 3000);
});

test('parking the road leaves its track circuits wired without warnings or signal holds', () => {
  const { station, a, b, step, reserve } = road('line');
  step(1000, a.left);
  const links = structuredClone(station.layout.connections);
  for (const row of [a, b]) station.layout.pieces[row.id].crossingMode = 'disabled';
  station.layout = deserializeStationLayout(serializeStationLayout(station.layout));
  reserve(a);
  for (const section of [a.far, a.left, a.id, a.right, a.exit, b.id]) {
    assert.equal(advanceCrossings(station, new Set([section]), 2000).size, 0);
    assert.deepEqual(station.runtime.crossingStates, {});
  }
  assert.deepEqual(station.layout.connections, links);
  for (const row of [a, b]) station.layout.pieces[row.id].crossingMode = 'line';
  assert.equal(step(3000, b.right).warningSince, 3000);
});

test('line approaches work both ways, inhibit white on exit and detect reversal', () => {
  const { a, step } = road('line');
  for (const [incoming, outgoing, far] of [
    [a.left, a.right, a.exit],
    [a.right, a.left, a.far],
  ]) {
    assert.equal(step(1, incoming).warningSince, 1);
    assert.equal(step(2, incoming, a.id).warningSince, 1);
    step(3, a.id, outgoing);
    assert.equal(step(4, outgoing).warningSince, null);
    assert.equal(step(5, far).whiteAllowed, false);
    assert.equal(step(6, far, outgoing).warningSince, 6);
    assert.equal(step(7).whiteAllowed, true);
  }
});

test('station reservations arm only the selected approach and release behind the island', () => {
  const { a, b, step, reserve, station } = road('station');
  assert.equal(step(10, a.far).warningSince, null);
  const route = reserve(a);
  assert.equal(step(20, b.far).warningSince, null);
  assert.equal(step(30, a.far).deadlines.get(route.id), 20030);
  assert.equal(step(40, a.start).warningSince, 30);
  step(50, a.left, a.id);
  step(60, a.id, a.right);
  assert.equal(step(70, a.right).warningSince, null);
  assert.equal(step(80).whiteAllowed, true);
  delete station.runtime.activeTrainRoutes[a.id];
  assert.equal(step(90, a.far).warningSince, null);
  assert.equal(step(100, a.left).warningSince, 100);
});

test('simultaneous movements share elapsed warning time but retain separate direction locks', () => {
  const { a, b, step, reserve, station } = road('station');
  const r = reserve(a);
  step(10, a.far);
  const other = reserve(b);
  const due = step(8000, a.id, b.far).deadlines.get(other.id);
  assert.equal(due, 20010);
  const hold = holdCrossingRoute(station, other.id, due!);
  assert.equal(crossingHeld(station, r), false);
  assert.equal(crossingHeld(station, other), true);
  assert.equal(step(9000, a.right, b.far).warningSince, 10);
  delete station.runtime.pendingActions[hold.id];
  assert.equal(crossingHeld(station, other), false);
  assert.equal(step(21000, b.left).warningSince, 10);
  assert.equal(approachSeconds({ warningSeconds: 12, lowerSeconds: 10, approachSeconds: 1 }), 22);
});

test('missing approach requires a hold, legacy boards remain opt-in', () => {
  const { a, step, reserve, station } = road('station');
  delete station.layout.connections[getLevelCrossingConnectionKey(a.id, a.far)];
  reserve(a);
  assert.equal(step(12).deadlines.get(a.id), 20012);
  const legacy = road('line').station;
  for (const p of Object.values(legacy.layout.pieces)) delete p.crossingMode;
  advanceCrossings(legacy, new Set());
  assert.equal(legacy.runtime.crossingStates, undefined);
});
