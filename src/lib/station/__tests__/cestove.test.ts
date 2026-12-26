import { stateGroups, tiles } from '@/app/data/tiles';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeStationLayout } from '../domain';
import { placePieceAt } from '../layout';
import { getLineblockEndpoints } from '../lineblock-endpoints';
import {
  composeMainSignalAspect,
  getSignalSectionSpeeds,
  resolveRouteSignalAspects,
} from '../route-signal-aspects';
import {
  applyActiveRouteVisualState,
  assertRouteReservationsAvailable,
  buildRouteFromSelection,
  buildSignalRoutePlans,
} from '../routes';
import { getPremainAspect } from '../signal-aspects';

import { cestoveFixture } from '../../../../scripts/fixtures/cestove';

for (const reverse of [false, true])
  test(`existing green/white controls serve cestove, mirrored=${reverse}`, () => {
    const f = cestoveFixture(reverse);
    const arrival = f.build(f.approach, f.scButton);
    assert.equal(arrival.routeClass, 'signal-to-signal');
    f.station.runtime.activeTrainRoutes[arrival.id] = arrival;
    applyActiveRouteVisualState(f.station, tiles);
    const onward = f.build(f.scButton, f.departureButton);
    assert.equal(onward.routeClass, 'signal-to-signal');
    assert.ok(onward.signalPieceIds.includes(f.sc));
    assert.ok(!onward.signalPieceIds.includes(f.departure));
    const plans = buildSignalRoutePlans(f.station, [arrival, onward], tiles);
    assert.equal(plans.get(f.entry)?.nextSignalPieceId, f.sc);
    assert.equal(plans.get(f.sc)?.nextSignalPieceId, f.departure);
    // Platform clicks can refer to the opposite end of the arrival track.
    // Follow the facing control at the end of the locked path, in either direction.
    const nearEndArrival = {
      ...arrival,
      routeClass: 'premain-to-platform' as const,
      targetPieceId: f.departureButton,
    };
    const chain = buildSignalRoutePlans(f.station, [nearEndArrival, onward], tiles);
    assert.equal(chain.get(f.entry)?.nextSignalPieceId, f.sc);
    assert.equal(chain.get(f.sc)?.nextSignalPieceId, f.departure);
    assert.equal(f.build(f.departureButton, f.outward).routeClass, 'platform-to-premain');
    const shunt = buildRouteFromSelection(f.station, f.scButton, f.departureButton, tiles, 'shunt');
    assert.equal(shunt.routeType, 'shunt');
    assert.ok(shunt.signalPieceIds.includes(f.sc));
  });

for (const reverse of [false, true])
  for (const noOcp of [false, true]) {
    test(`through route via Sc, mirrored=${reverse}, noOCP=${noOcp}`, () => {
      const f = cestoveFixture(reverse, noOcp);
      for (const target of [f.departure, f.departureButton]) {
        const route = f.build(f.approach, target);
        assert.ok(route.signalPieceIds.includes(f.entry));
        assert.ok(route.signalPieceIds.includes(f.sc));
        assert.ok(!route.signalPieceIds.includes(f.departure));
        const plans = buildSignalRoutePlans(f.station, [route], tiles);
        assert.equal(plans.get(f.entry)?.nextSignalPieceId, f.sc);
        assert.equal(plans.get(f.sc)?.nextSignalPieceId, f.departure);
        const onward = f.build(f.scButton, f.departureButton);
        f.station.runtime.activeTrainRoutes[route.id] = route;
        applyActiveRouteVisualState(f.station, tiles);
        assert.throws(() =>
          assertRouteReservationsAvailable(f.station, onward.reservedOccupations),
        );
        delete f.station.runtime.activeTrainRoutes[route.id];
        applyActiveRouteVisualState(f.station, tiles);
        const blocked = onward.reservedOccupations.find((s) => s.pieceId !== f.sc)!;
        const group = f.station.layout.pieces[blocked.pieceId].state.groups.occupation;
        const before = group.state;
        group.state = 'occupied';
        assert.throws(() => f.build(f.approach, target), /No valid route/);
        group.state = before;
      }
    });
    test(`cestove sections remain separate, mirrored=${reverse}, noOCP=${noOcp}`, () => {
      const f = cestoveFixture(reverse, noOcp);
      const arrival = f.build(f.approach, f.sc);
      assert.equal(arrival.routeClass, 'signal-to-signal');
      assert.ok(!arrival.signalPieceIds.includes(f.sc));
      assert.ok(!arrival.reservedOccupations.some((s) => s.pieceId === f.sc));
      assert.ok(!arrival.reservedOccupations.some((s) => s.pieceId === f.approach));
      f.station.runtime.activeTrainRoutes[arrival.id] = arrival;
      applyActiveRouteVisualState(f.station, tiles);
      const onward = f.build(f.sc, f.departure);
      assertRouteReservationsAvailable(f.station, onward.reservedOccupations);
      assert.ok(!onward.signalPieceIds.includes(f.departure));
      f.station.runtime.activeTrainRoutes[onward.id] = onward;
      applyActiveRouteVisualState(f.station, tiles);
      assert.equal(f.station.layout.pieces[f.entry].state.groups.signal.state, 'departure');
      assert.equal(f.station.layout.pieces[f.sc].state.groups.signal.state, 'departure'); // green on board even at physical caution
      assert.equal(f.station.layout.pieces[f.departure].state.groups.signal.state, 'default');
      const plans = buildSignalRoutePlans(f.station, [arrival, onward], tiles);
      assert.equal(plans.get(f.entry)?.nextSignalPieceId, f.sc);
      assert.equal(plans.get(f.sc)?.nextSignalPieceId, f.departure);

      const exit = f.build(f.departure, f.outward);
      assert.equal(exit.routeClass, 'platform-to-premain');
      const stopPiece = onward.reservedOccupations.find((s) => s.pieceId !== f.sc)!;
      f.station.layout.pieces[stopPiece.pieceId].state.groups.occupation.state = 'occupied';
      assert.throws(() => f.build(f.sc, f.departure), /No valid route/);
    });
  }

test('switch restrictions are per signal section, lowest actual diverging speed wins', () => {
  const f = cestoveFixture();
  const route = f.build(f.sc, f.departure);
  const steps = route.path.filter((s) => !s.signalPieceId).slice(0, 3);
  for (const [i, step] of steps.entries()) {
    f.station.layout.pieces[step.pieceId].type = 'singleSwitch';
    f.station.layout.pieces[step.pieceId].switchSpeed = i === 0 ? 60 : 40;
    step.traversalState = i === 2 ? '0' : 'blTtr';
  }
  assert.equal(getSignalSectionSpeeds(f.station, [route]).get(f.sc), 40);
  steps[1].traversalState = '0';
  assert.equal(getSignalSectionSpeeds(f.station, [route]).get(f.sc), 60);
  steps[0].traversalState = '0';
  assert.equal(getSignalSectionSpeeds(f.station, [route]).get(f.sc), undefined);
});

test('current and next speeds remain independent, including 40 followed by 60', () => {
  assert.equal(composeMainSignalAspect(40, 60), 'proceed40Expect60');
  assert.equal(composeMainSignalAspect(60, 40), 'proceed60Expect40');
  assert.equal(composeMainSignalAspect(80, 0), 'proceed80Caution');
  assert.equal(composeMainSignalAspect(100, null), 'proceed100Proceed');
  assert.equal(getPremainAspect('proceed80Caution'), 'expect80');
});

test('Z1 article 72 repeats further reductions and announces them one signal earlier', () => {
  const f = cestoveFixture();
  const arrival = f.build(f.approach, f.sc),
    onward = f.build(f.sc, f.departure);
  f.station.layout.pieces[f.sc].signalBrakingDistance = 'repeated';
  const plans = buildSignalRoutePlans(f.station, [arrival, onward], tiles);
  const base = new Map([
    [f.entry, 'proceed'],
    [f.sc, 'proceed'],
    [f.departure, 'danger'],
  ] as const);
  const resolved = resolveRouteSignalAspects(f.station, [arrival, onward], plans, base);
  assert.equal(resolved.get(f.sc), 'cautionRepeated');
  assert.equal(resolved.get(f.entry), 'caution');
  assert.equal(getPremainAspect('cautionRepeated'), 'caution');
  assert.equal(composeMainSignalAspect(40, 0, true), 'proceed40CautionRepeated');
  assert.equal(composeMainSignalAspect(40, 40, true), 'proceed40Expect40');
  assert.equal(composeMainSignalAspect(40, 0, false), 'proceed40Caution');
  assert.equal(composeMainSignalAspect(40, 60, true), 'proceed40Expect60');
  assert.equal(composeMainSignalAspect(60, 40, true), 'proceed60Expect40Repeated');
  base.set(f.sc, 'danger');
  assert.equal(
    resolveRouteSignalAspects(f.station, [arrival, onward], plans, base).get(f.sc),
    'danger',
  );
});

test('metadata survives normalization without changing board text, IDs, map or links', () => {
  const f = cestoveFixture();
  f.station.layout.pieces[f.sc].signalBrakingDistance = 'repeated';
  const normalized = normalizeStationLayout(f.station.layout);
  assert.deepEqual(normalized.map, f.station.layout.map);
  assert.deepEqual(normalized.connections, f.station.layout.connections);
  assert.equal(normalized.pieces[f.sc].signalRole, 'route');
  assert.equal(normalized.pieces[f.sc].signalBrakingDistance, 'repeated');
  assert.deepEqual(normalized.pieces[f.sc].state.texts, f.station.layout.pieces[f.sc].state.texts);
});

test('lineblock descriptions expose placement and assigned track without renaming labels', () => {
  const f = cestoveFixture();
  const left = placePieceAt(f.station.layout, 'lineblock', 0, 0, tiles, stateGroups)!;
  const right = placePieceAt(f.station.layout, 'lineblock', 12, 0, tiles, stateGroups)!;
  f.station.layout.pieces[left].trackLabel = '1';
  const before = JSON.stringify(f.station.layout);
  const endpoints = getLineblockEndpoints(f.station);
  assert.equal(endpoints.find((e) => e.pieceId === left)?.side, 'left');
  assert.equal(endpoints.find((e) => e.pieceId === left)?.track, '1');
  assert.equal(endpoints.find((e) => e.pieceId === right)?.side, 'right');
  assert.equal(endpoints.find((e) => e.pieceId === right)?.track, undefined);
  assert.equal(JSON.stringify(f.station.layout), before);
});

for (const reverse of [false, true]) {
  test(`Sc to Se button reserves only the platform, reversed=${reverse}`, () => {
    const f = cestoveFixture(reverse);
    const { layout } = f.station;
    const at = (x: number) => layout.map[2][reverse ? 17 - x : x].split('.')[0];
    layout.pieces[at(6)].type = 'shuntSignal';
    layout.pieces[at(7)].type = 'shuntButton';
    const route = f.build(f.scButton, at(7));
    assert.equal(route.routeClass, 'signal-to-signal');
    assert.equal(route.path.at(-1)?.pieceId, f.departureButton);
    assert.ok(route.path.some(step => step.pieceId === at(7)));
    assert.ok(!route.signalPieceIds.includes(f.departure));
    layout.pieces[at(8)].state.groups.occupation.state = 'occupied';
    assert.throws(() => f.build(f.scButton, at(7)));
  });
  test(`Sc to near platform control stops before departure, reversed=${reverse}`, () => {
    const f = cestoveFixture(reverse);
    const { layout } = f.station;
    const at = (x: number) => layout.map[2][reverse ? 17 - x : x].split('.')[0];
    const replace = (x: number, original: string) => {
      layout.pieces[at(x)] = structuredClone(layout.pieces[original]);
    };
    replace(6, f.departure);
    layout.pieces[at(6)].rotation = reverse ? 180 : 0;
    replace(7, f.departureButton);
    layout.pieces[f.scButton].routeControlMode = 'train';
    const route = f.build(f.scButton, at(7));
    assert.equal(route.targetPieceId, f.departureButton);
    const queued = { ...route, targetPieceId: at(7) };
    const plans = buildSignalRoutePlans(f.station, [queued], tiles);
    assert.equal(plans.get(f.sc)?.nextSignalPieceId, f.departure);
    assert.ok(route.signalPieceIds.includes(f.sc));
    assert.ok(!route.signalPieceIds.includes(f.departure));
    assert.ok(!route.signalPieceIds.includes(f.outward));
    assert.throws(() =>
      buildRouteFromSelection(f.station, f.scButton, f.departureButton, tiles, 'shunt'),
    );
    replace(15, f.sc);
    layout.pieces[at(15)].rotation = reverse ? 180 : 0;
    replace(16, f.departureButton);
    const exit = f.build(f.departureButton, at(16));
    assert.equal(exit.path.at(-1)?.pieceId, at(17));
    layout.pieces[at(15)].signalRole = 'departure';
    assert.throws(() => f.build(f.departureButton, at(16)));
  });
}
