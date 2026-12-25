import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stateGroups } from '@/app/data/_tiles/state-groups';
import { tiles } from '@/app/data/tiles';
import type { StationDocument } from '../domain';
import { serializeStationLayout } from '../domain';
import { createInitialStationLayout, placePieceAt } from '../layout';
import {
  applyTrainOccupationVisualState,
  assertRouteReservationsAvailable,
  buildRouteFromSelection,
} from '../routes';

test('entrance routes do not require lineblock consent', () => {
  const station = createTestStation();
  station.layout = createInitialStationLayout(12, 5, tiles, stateGroups);
  const premain = placePieceAt(station.layout, 'premainSignal', 0, 2, tiles, stateGroups)!;
  station.layout.pieces[premain].rotation = 180;
  placePieceAt(station.layout, 'entrySignal', 1, 2, tiles, stateGroups);
  placePieceAt(station.layout, 'departureSignal', 2, 2, tiles, stateGroups);
  const target = placePieceAt(station.layout, 'departureButton', 3, 2, tiles, stateGroups)!;
  placePieceAt(station.layout, 'track', 4, 2, tiles, stateGroups);
  placePieceAt(station.layout, 'departureButton', 5, 2, tiles, stateGroups);
  placePieceAt(station.layout, 'departureSignal', 6, 2, tiles, stateGroups);
  const lineblock = placePieceAt(station.layout, 'lineblock', 0, 0, tiles, stateGroups)!;
  station.runtime.premainSignalStates[premain] = {
    linkedLineblockPieceId: lineblock,
    canBuildPath: false,
  };
  for (const state of ['default', 'sending', 'receivingAwaitingConfirmation', 'receiving']) {
    station.layout.pieces[lineblock].state.groups.lineblock.state = state;
    const route = buildRouteFromSelection(station, premain, target, tiles);
    assert.equal(route.routeClass, 'premain-to-platform');
    assert.throws(
      () => buildRouteFromSelection(station, target, premain, tiles),
      /lineblock does not currently allow an outbound route/,
    );
  }
  station.layout.pieces[lineblock].state.groups.lineblock.state = 'sendingFree';
  assert.equal(buildRouteFromSelection(station, target, premain, tiles).routeClass, 'platform-to-premain');
});

for (const reverse of [false, true]) {
  for (const noOcp of [false, true]) {
    test(`entrance reservations start at the main signal (${reverse ? 'right-to-left' : 'left-to-right'}, ${noOcp ? 'no OCP' : 'OCP'})`, () => {
      const station = createTestStation();
      station.layout = createInitialStationLayout(12, 3, tiles, stateGroups);
      const place = (type: string, x: number) =>
        placePieceAt(station.layout, type, reverse ? 11 - x : x, 1, tiles, stateGroups)!;
      const behind = place('track', 0);
      const premain = place(noOcp ? 'premainSignalNoOcp' : 'premainSignal', 1);
      station.layout.pieces[premain].rotation = reverse ? 0 : 180;
      const approach = place('track', 2);
      const entrance = place(noOcp ? 'entrySignalNoOcp' : 'entrySignal', 3);
      station.layout.pieces[entrance].rotation = reverse ? 180 : 0;
      const inside = place('track', 4);
      place('departureSignal', 5);
      const target = place('departureButton', 6);
      place('track', 7);
      place('departureButton', 8);
      place('departureSignal', 9);
      for (const id of [behind, premain, approach]) {
        station.layout.pieces[id].state.groups.occupation = { state: 'occupied', variant: 'normal' };
      }
      const route = buildRouteFromSelection(station, premain, target, tiles);
      for (const id of [behind, premain, approach]) {
        assert.ok(!route.reservedOccupations.some((reservation) => reservation.pieceId === id));
        if (id !== behind) {
          assert.equal(route.path.find((step) => step.pieceId === id)?.occupationState, null);
        }
      }
      assert.equal(route.reservedOccupations[0].pieceId, noOcp ? inside : entrance);
      assert.ok(route.reservedOccupations.some((reservation) => reservation.pieceId === inside));
      station.layout.pieces[noOcp ? inside : entrance].state.groups.occupation = { state: 'occupied', variant: 'normal' };
      assert.throws(() => buildRouteFromSelection(station, premain, target, tiles), /No valid route/);
    });
  }
}

function createTestStation(): StationDocument {
  const layout = createInitialStationLayout(10, 5, tiles, stateGroups);

  // Layout track:
  // (x=1, y=2): shuntButton ('btn1')
  // (x=2, y=2): shuntSignal ('sig1')
  // (x=3, y=2): track ('trk1')
  // (x=4, y=2): shuntButton ('btn2')
  // (x=5, y=2): shuntSignal ('sig2')
  // (x=6, y=2): track ('trk2')
  // (x=7, y=2): shuntButton ('btn3')
  placePieceAt(layout, 'shuntButton', 1, 2, tiles, stateGroups);
  placePieceAt(layout, 'shuntSignal', 2, 2, tiles, stateGroups);
  placePieceAt(layout, 'track', 3, 2, tiles, stateGroups);
  placePieceAt(layout, 'shuntButton', 4, 2, tiles, stateGroups);
  placePieceAt(layout, 'shuntSignal', 5, 2, tiles, stateGroups);
  placePieceAt(layout, 'track', 6, 2, tiles, stateGroups);
  placePieceAt(layout, 'shuntButton', 7, 2, tiles, stateGroups);

  return {
    _id: 'test-station',
    sessionId: 'test-session',
    stationId: 'test-station',
    revision: 0,
    layout: serializeStationLayout(layout),
    runtime: {
      pendingActions: {},
      lineblockPremainLinks: {},
      premainSignalStates: {},
      privolavaciaSelection: null,
      activePrivolavaciaSignals: {},
      routeSelection: null,
      activeTrainRoutes: {},
      switchAlignments: {},
    },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

for (const noOcp of [false, true]) {
  for (const panel of ['lineblock', 'lineblockAhNoSig', 'lineblockAhSig']) {
    test(`without-TZZ entrance/departure with an unpaired ${panel}, no OCP ${noOcp}`, () => {
      const station = createTestStation();
      station.layout = createInitialStationLayout(12, 4, tiles, stateGroups);
      const premain = placePieceAt(
        station.layout,
        noOcp ? 'premainSignalNoOcp' : 'premainSignal',
        0,
        2,
        tiles,
        stateGroups,
      )!;
      station.layout.pieces[premain].rotation = 180;
      placePieceAt(station.layout, 'entrySignal', 1, 2, tiles, stateGroups);
      placePieceAt(station.layout, 'departureSignal', 2, 2, tiles, stateGroups);
      const target = placePieceAt(station.layout, 'departureButton', 3, 2, tiles, stateGroups)!;
      placePieceAt(station.layout, 'track', 4, 2, tiles, stateGroups);
      placePieceAt(station.layout, 'departureButton', 5, 2, tiles, stateGroups);
      placePieceAt(station.layout, 'departureSignal', 6, 2, tiles, stateGroups);
      const id = placePieceAt(station.layout, panel, 1, 0, tiles, stateGroups)!;
      station.runtime.premainSignalStates[premain] = {
        linkedLineblockPieceId: id,
        canBuildPath: true,
        withoutTzz: true,
      };
      assert.equal(
        buildRouteFromSelection(station, premain, target, tiles).routeClass,
        'premain-to-platform',
      );
      assert.equal(
        buildRouteFromSelection(station, target, premain, tiles).routeClass,
        'platform-to-premain',
      );
      station.runtime.premainSignalStates[premain].withoutTzz = false;
      assert.throws(() => buildRouteFromSelection(station, target, premain, tiles), /lineblock/);
      station.runtime.premainSignalStates[premain].linkedLineblockPieceId = 'removed';
      assert.equal(
        buildRouteFromSelection(station, target, premain, tiles).routeClass,
        'platform-to-premain',
      );
      delete station.runtime.premainSignalStates[premain];
      assert.equal(
        buildRouteFromSelection(station, target, premain, tiles).routeClass,
        'platform-to-premain',
      );
    });
  }
}

function createFinalShuntSignalStation(withFollowingFacingShuntSignal: boolean) {
  const layout = createInitialStationLayout(8, 3, tiles, stateGroups);
  const targetPieceId = placePieceAt(
    layout,
    'shuntSignalButtonBuffer',
    3,
    1,
    tiles,
    stateGroups,
  );
  placePieceAt(layout, 'track', 4, 1, tiles, stateGroups);
  placePieceAt(layout, 'shuntSignal', 5, 1, tiles, stateGroups);
  const sourcePieceId = placePieceAt(layout, 'shuntButton', 6, 1, tiles, stateGroups);

  if (withFollowingFacingShuntSignal) {
    placePieceAt(layout, 'shuntSignal', 2, 1, tiles, stateGroups, {
      rotation: 180,
      mirrored: false,
    });
  }

  return {
    station: {
      _id: 'test-final-shunt-signal-station',
      sessionId: 'test-session',
      stationId: 'test-final-shunt-signal-station',
      revision: 0,
      layout: serializeStationLayout(layout),
      runtime: {
        pendingActions: {},
        lineblockPremainLinks: {},
        premainSignalStates: {},
        privolavaciaSelection: null,
        activePrivolavaciaSignals: {},
        routeSelection: null,
        activeTrainRoutes: {},
        switchAlignments: {},
      },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    } satisfies StationDocument,
    sourcePieceId,
    targetPieceId,
  };
}

test('shunting route does not reserve the ending target shunt control tile', () => {
  const station = createTestStation();
  const pieces = station.layout.pieces;
  const btn1 = Object.keys(pieces).find((id) => pieces[id].type === 'shuntButton' && station.layout.map[2][1].startsWith(id))!;
  const trk1 = Object.keys(pieces).find((id) => pieces[id].type === 'track' && station.layout.map[2][3].startsWith(id))!;
  const btn2 = Object.keys(pieces).find((id) => pieces[id].type === 'shuntButton' && station.layout.map[2][4].startsWith(id))!;

  const route = buildRouteFromSelection(
    station,
    btn1,
    btn2,
    tiles,
    'shunt',
    true,
    'shunt',
  );

  // The intermediate track trk1 should be reserved
  assert.ok(route.reservedOccupations.some((occ) => occ.pieceId === trk1));

  // The target shunt button btn2 should NOT be reserved
  assert.ok(!route.reservedOccupations.some((occ) => occ.pieceId === btn2));
});

for (const reverse of [false, true]) {
  test(`shunt buttons are skipped only at physical path endpoints (${reverse ? 'right-to-left' : 'left-to-right'})`, () => {
    const station = createTestStation();
    station.layout = createInitialStationLayout(9, 3, tiles, stateGroups);
    const place = (type: string, x: number) =>
      placePieceAt(station.layout, type, reverse ? 8 - x : x, 1, tiles, stateGroups)!;
    const source = place('shuntButton', 1);
    place('shuntSignal', 2);
    place('track', 3);
    const target = place('shuntButton', 4);
    const tailTrack = place('track', 5);
    const last = place('shuntButton', 6);
    place('shuntSignal', 7);

    const route = buildRouteFromSelection(station, source, target, tiles, 'shunt');
    assert.equal(route.path[0].pieceId, source);
    assert.equal(route.path.at(-1)?.pieceId, last);
    assert.ok(route.reservedOccupations.some((reservation) => reservation.pieceId === target));
    assert.ok(route.reservedOccupations.some((reservation) => reservation.pieceId === tailTrack));
    for (const id of [source, last]) {
      assert.ok(!route.reservedOccupations.some((reservation) => reservation.pieceId === id));
      assert.equal(route.path.find((step) => step.pieceId === id)?.occupationState, null);
    }
    station.layout.pieces[target].state.groups.occupation = { state: 'occupied', variant: 'normal' };
    assert.throws(() => buildRouteFromSelection(station, source, target, tiles, 'shunt'), /No valid route/);
  });
}

test('shunting route reserves an intermediate shunt control tile', () => {
  const station = createTestStation();
  const pieces = station.layout.pieces;
  const btn1 = Object.keys(pieces).find((id) => pieces[id].type === 'shuntButton' && station.layout.map[2][1].startsWith(id))!;
  const btn2 = Object.keys(pieces).find((id) => pieces[id].type === 'shuntButton' && station.layout.map[2][4].startsWith(id))!;
  const btn3 = Object.keys(pieces).find((id) => pieces[id].type === 'shuntButton' && station.layout.map[2][7].startsWith(id))!;

  const route = buildRouteFromSelection(
    station,
    btn1,
    btn3,
    tiles,
    'shunt',
    true,
    'shunt',
  );

  assert.ok(route.reservedOccupations.some((occ) => occ.pieceId === btn2));
  assert.ok(!route.reservedOccupations.some((occ) => occ.pieceId === btn3));
});

test('shunting route does not include its final shunt signal without a following facing shunt signal', () => {
  const { station, sourcePieceId, targetPieceId } = createFinalShuntSignalStation(false);

  const route = buildRouteFromSelection(
    station,
    sourcePieceId,
    targetPieceId,
    tiles,
    'shunt',
    true,
    'shunt',
  );

  assert.ok(!route.signalPieceIds.includes(targetPieceId));
});

test('shunting route includes its final shunt signal when followed by a facing shunt signal', () => {
  const { station, sourcePieceId, targetPieceId } = createFinalShuntSignalStation(true);

  const route = buildRouteFromSelection(
    station,
    sourcePieceId,
    targetPieceId,
    tiles,
    'shunt',
    true,
    'shunt',
  );

  assert.ok(route.signalPieceIds.includes(targetPieceId));
});

test('shunting route can be built even if the target shunt button is occupied or has a route ending there', () => {
  const station = createTestStation();
  const pieces = station.layout.pieces;
  const btn1 = Object.keys(pieces).find((id) => pieces[id].type === 'shuntButton' && station.layout.map[2][1].startsWith(id))!;
  const trk1 = Object.keys(pieces).find((id) => pieces[id].type === 'track' && station.layout.map[2][3].startsWith(id))!;
  const btn2 = Object.keys(pieces).find((id) => pieces[id].type === 'shuntButton' && station.layout.map[2][4].startsWith(id))!;

  // Mark btn2 as occupied
  station.layout.pieces[btn2].state.groups.occupation = {
    ...station.layout.pieces[btn2].state.groups.occupation!,
    state: 'occupied',
  };

  // Building route to btn2 should succeed because ending shunt button is not blocked by occupancy
  const route = buildRouteFromSelection(
    station,
    btn1,
    btn2,
    tiles,
    'shunt',
    true,
    'shunt',
  );

  assert.equal(route.sourcePieceId, btn1);
  assert.equal(route.targetPieceId, btn2);
  assert.ok(route.reservedOccupations.some((occ) => occ.pieceId === trk1));
  assert.ok(!route.reservedOccupations.some((occ) => occ.pieceId === btn2));
});

test('subsequent shunting route starting from btn2 can be built while route 1 terminates at btn2', () => {
  const station = createTestStation();
  const pieces = station.layout.pieces;
  const btn1 = Object.keys(pieces).find((id) => pieces[id].type === 'shuntButton' && station.layout.map[2][1].startsWith(id))!;
  const btn2 = Object.keys(pieces).find((id) => pieces[id].type === 'shuntButton' && station.layout.map[2][4].startsWith(id))!;
  const trk2 = Object.keys(pieces).find((id) => pieces[id].type === 'track' && station.layout.map[2][6].startsWith(id))!;
  const btn3 = Object.keys(pieces).find((id) => pieces[id].type === 'shuntButton' && station.layout.map[2][7].startsWith(id))!;

  // Build first route from btn1 to btn2
  const route1 = buildRouteFromSelection(
    station,
    btn1,
    btn2,
    tiles,
    'shunt',
    true,
    'shunt',
  );

  // Apply route1 reservations onto station layout
  route1.reservedOccupations.forEach((occ) => {
    station.layout.pieces[occ.pieceId].state.groups.occupation = {
      ...station.layout.pieces[occ.pieceId].state.groups.occupation!,
      state: 'reserved',
    };
  });

  // Now build second route from btn2 to btn3
  const route2 = buildRouteFromSelection(
    station,
    btn2,
    btn3,
    tiles,
    'shunt',
    true,
    'shunt',
  );

  assert.equal(route2.sourcePieceId, btn2);
  assert.equal(route2.targetPieceId, btn3);
  assert.ok(route2.reservedOccupations.some((occ) => occ.pieceId === trk2));
  assert.ok(!route2.reservedOccupations.some((occ) => occ.pieceId === btn3));
});

test('incremental and cached search preserve the ordered route and check fresh occupancy', async () => {
  const { searchRouteFromSelection } = await import('../routes');
  const station = createTestStation();
  station.layout = createInitialStationLayout(104, 1, tiles, stateGroups);
  const source = placePieceAt(station.layout, 'departureButton', 0, 0, tiles, stateGroups)!;
  const signal = placePieceAt(station.layout, 'departureSignal', 1, 0, tiles, stateGroups)!;
  station.layout.pieces[signal].rotation = 180;
  const trackIds: string[] = [];
  for (let x = 2; x < 102; x++)
    trackIds.push(placePieceAt(station.layout, 'track', x, 0, tiles, stateGroups)!);
  placePieceAt(station.layout, 'premainSignal', 102, 0, tiles, stateGroups);
  const target = placePieceAt(station.layout, 'shuntButton', 103, 0, tiles, stateGroups)!;
  const expected = buildRouteFromSelection(station, source, target, tiles);
  for (let pass = 0; pass < 2; pass++) {
    const search = searchRouteFromSelection(
      structuredClone(station),
      source,
      target,
      tiles,
      'normal',
      true,
      'normal',
      true,
    );
    let yields = 0;
    let step = search.next();
    while (!step.done) {
      yields++;
      step = search.next();
    }
    assert.ok(yields >= 3, 'a long search provides event-loop yield points');
    assert.deepEqual(step.value, expected);
  }
  station.layout.pieces[trackIds[50]].state.groups.occupation = {
    state: 'occupied',
    variant: 'normal',
  };
  assert.throws(
    () => buildRouteFromSelection(station, source, target, tiles, 'normal', true, 'normal', true),
    /No valid route/,
  );
});

test('cached endpoint candidate falls back around occupation and fixed switches, then restores the preferred route', () => {
  const station = createTestStation();
  station.sessionId = 'candidate-fallback';
  station.layout = createInitialStationLayout(10, 7, tiles, stateGroups);
  const put = (type: string, x: number, y: number) => placePieceAt(station.layout, type, x, y, tiles, stateGroups)!;
  const source = put('departureButton', 0, 1);
  station.layout.pieces[put('departureSignal', 1, 1)].rotation = 180;
  const split = put('singleSwitch', 2, 0);
  const upper = put('track', 3, 0);
  const lower = put('track', 3, 1);
  station.layout.pieces[put('singleSwitch', 4, 0)].rotation = 180;
  const premain = put('premainSignal', 5, 0);
  const target = put('shuntButton', 6, 0);
  const button = put('switchButton', 0, 3);
  station.layout.connections[button] = `${split}:main`;
  const lineblock = put('lineblock', 2, 3);
  station.runtime.premainSignalStates[premain] = { linkedLineblockPieceId: lineblock, canBuildPath: true };
  station.layout.pieces[lineblock].state.groups.lineblock.state = 'sendingFree';
  const search = (cache: boolean) => buildRouteFromSelection(station, source, target, tiles, 'normal', true, 'normal', cache);
  const preferred = search(false);
  assert.deepEqual(search(true), preferred);
  const preferredTrack = preferred.path.some((step) => step.pieceId === lower) ? lower : upper;
  const alternativeTrack = preferredTrack === lower ? upper : lower;
  station.layout.pieces[preferredTrack].state.groups.occupation = { state: 'occupied', variant: 'normal' };
  const alternative = search(false);
  assert.ok(alternative.path.some((step) => step.pieceId === alternativeTrack));
  assert.deepEqual(search(true), alternative);
  station.layout.pieces[preferredTrack].state.groups.occupation = { state: 'default', variant: 'normal' };
  assert.deepEqual(search(true), preferred, 'a previous alternative must not replace the static preferred route');
  for (const state of ['rightSet', 'leftSet', 'rightSetting', 'default']) {
    station.layout.pieces[button].state.groups.switch.state = state;
    if (state === 'rightSetting') {
      assert.throws(() => search(false), /No valid route/);
      assert.throws(() => search(true), /No valid route/);
    } else assert.deepEqual(search(true), search(false), `fresh fixed handle state ${state}`);
  }
  station.layout.pieces[lineblock].state.groups.lineblock.state = 'sending';
  assert.throws(() => search(true), /lineblock does not currently allow/);
  station.layout.pieces[lineblock].state.groups.lineblock.state = 'sendingFree';
  assert.deepEqual(search(true), preferred);
  const result = search(true);
  result.debugSteps[0].cells.push('corrupted');
  result.debugSteps[0].entry = 'corrupted';
  result.reservedOccupations[0].state = 'occupied';
  result.path[0].pieceId = 'corrupted';
  result.signalPieceIds.length = 0;
  assert.deepEqual(search(true), preferred, 'returned records never mutate static cache entries');
  station.layout.pieces[split].mirrored = true;
  try { const expected = search(false); assert.deepEqual(search(true), expected); }
  catch (error) { assert.throws(() => search(true), { message: (error as Error).message }); }
});

test('cached structural errors preserve live validation ordering and recover after layout repair', () => {
  const station = createTestStation();
  station.sessionId = 'cache-error-ordering';
  station.layout = createInitialStationLayout(8, 3, tiles, stateGroups);
  const put = (type: string, x: number) => placePieceAt(station.layout, type, x, 1, tiles, stateGroups)!;
  const source = put('premainSignal', 0);
  station.layout.pieces[source].rotation = 180;
  const entrance = put('entrySignal', 1);
  put('departureSignal', 2);
  const target = put('departureButton', 3);
  put('shuntButton', 4);
  const search = (cache: boolean) => buildRouteFromSelection(station, source, target, tiles, 'normal', true, 'normal', cache);
  assert.throws(() => search(true), /must not pass a shunt control/);
  station.layout.pieces[entrance].state.groups.occupation = { state: 'occupied', variant: 'normal' };
  assert.throws(() => search(false), /No valid route/);
  assert.throws(() => search(true), /No valid route/, 'cached geometry errors must not bypass earlier live blockage');
  station.layout.pieces[entrance].state.groups.occupation = { state: 'default', variant: 'normal' };
  assert.throws(() => search(true), /must not pass a shunt control/);

  const disconnected = createTestStation();
  disconnected.sessionId = 'cache-unreachable';
  disconnected.layout = createInitialStationLayout(6, 1, tiles, stateGroups);
  const start = placePieceAt(disconnected.layout, 'departureButton', 0, 0, tiles, stateGroups)!;
  disconnected.layout.pieces[placePieceAt(disconnected.layout, 'departureSignal', 1, 0, tiles, stateGroups)!].rotation = 180;
  placePieceAt(disconnected.layout, 'premainSignal', 3, 0, tiles, stateGroups);
  const end = placePieceAt(disconnected.layout, 'shuntButton', 4, 0, tiles, stateGroups)!;
  for (let i=0; i<2; i++) assert.throws(() => buildRouteFromSelection(disconnected, start, end, tiles, 'normal', true, 'normal', true), /No valid route/);
  placePieceAt(disconnected.layout, 'track', 2, 0, tiles, stateGroups);
  assert.deepEqual(buildRouteFromSelection(disconnected, start, end, tiles, 'normal', true, 'normal', true), buildRouteFromSelection(disconnected, start, end, tiles));
});

test('cached shunt-tail geometry filters current occupations without retaining stale reservations', () => {
  const station = createTestStation();
  station.sessionId = 'cached-shunt-tail';
  station.layout = createInitialStationLayout(9, 3, tiles, stateGroups);
  const put = (type: string, x: number) => placePieceAt(station.layout, type, x, 1, tiles, stateGroups)!;
  const source = put('shuntButton', 1);
  put('shuntSignal', 2);
  put('track', 3);
  const target = put('shuntButton', 4);
  const tail = put('track', 5);
  put('shuntSignal', 6);
  const search = (cache: boolean) => buildRouteFromSelection(station, source, target, tiles, 'shunt', true, 'shunt', cache);
  const free = search(false);
  assert.deepEqual(search(true), free);
  station.layout.pieces[tail].state.groups.occupation = { state: 'occupied', variant: 'normal' };
  const occupiedTail = search(false);
  assert.ok(!occupiedTail.reservedOccupations.some((occupation) => occupation.pieceId === tail));
  assert.deepEqual(search(true), occupiedTail);
  station.layout.pieces[tail].state.groups.occupation = { state: 'default', variant: 'normal' };
  assert.deepEqual(search(true), free);
});

for (const reverse of [false, true]) {
  for (const cache of [false, true]) {
    test(`opposing entrance routes cannot share reserved track: reverse ${reverse}, cache ${cache}`, () => {
      const station = createTestStation();
      station.layout = createInitialStationLayout(10, 3, tiles, stateGroups);
      const put = (type: string, x: number) => placePieceAt(station.layout, type, reverse ? 9 - x : x, 1, tiles, stateGroups)!;
      const left = put('premainSignal', 0);
      station.layout.pieces[left].rotation = reverse ? 0 : 180;
      station.layout.pieces[put('entrySignal', 1)].rotation = reverse ? 180 : 0;
      const target = put('shuntButton', 2);
      station.layout.pieces[target].routeControlMode = 'train';
      const shared = put('track', 3);
      put('track', 4);
      const oppositeTarget = put('shuntButton', 5);
      station.layout.pieces[oppositeTarget].routeControlMode = 'train';
      station.layout.pieces[put('entrySignal', 6)].rotation = reverse ? 0 : 180;
      const right = put('premainSignal', 7);
      station.layout.pieces[right].rotation = reverse ? 180 : 0;
      const search = (from: string, to: string) => buildRouteFromSelection(station, from, to, tiles, 'normal', true, 'normal', cache);
      const original = search(left, target);
      // Cache the opposing candidate while the track is still free.
      search(right, oppositeTarget);
      station.runtime.activeTrainRoutes.first = {
        ...original, id: 'first', createdAt: station.createdAt, passedSignalPieceIds: [],
      };
      assert.throws(() => search(right, oppositeTarget), /No valid route/);
      assert.throws(() => search(left, target), /No valid route/);
      // A conflict confined to the continuation must also be rejected.
      station.runtime.activeTrainRoutes.first.reservedOccupations = original.reservedOccupations.filter((o) => o.pieceId === shared);
      assert.throws(() => search(left, target), /No valid route/);
      delete station.runtime.activeTrainRoutes.first;
      station.layout.pieces[shared].state.groups.occupation = { state: 'reserved', variant: 'normal' };
      assert.throws(() => search(left, target), /No valid route/);
      station.layout.pieces[shared].state.groups.occupation = { state: 'default', variant: 'normal' };
      assert.deepEqual(search(left, target), original);
    });
  }
}


test('an occupied diagonal stays diagonal on both crossover orientations', () => {
  for (const mirrored of [false, true]) {
    const station = createTestStation();
    station.layout = createInitialStationLayout(6, 4, tiles, stateGroups);
    const pieceId = placePieceAt(station.layout, 'crossoverSwitch', 1, 1, tiles, stateGroups)!;
    const piece = station.layout.pieces[pieceId];
    piece.mirrored = mirrored;
    const groups = piece.state.groups;
    groups.occupation = { state: 'blTtr', variant: 'reserved' };
    const sensor = { pieceId, occupationState: 'blTtr' };
    applyTrainOccupationVisualState(station, [sensor, sensor]);
    assert.deepEqual(groups.occupation, { state: 'blTtr', variant: 'occupied' });
    for (const state of ['t', 'b', 'blTtr']) {
      assert.throws(() =>
        assertRouteReservationsAvailable(station, [{ pieceId, state, variant: 'reserved' }]),
      );
    }
    groups.occupation = { state: 't', variant: 'reserved' };
    applyTrainOccupationVisualState(station, [{ pieceId, occupationState: 'b' }]);
    assert.deepEqual(groups.occupation, {
      state: 'tlTtrAblTbr',
      variant: 'topReservedBottomOccupied',
    });
    applyTrainOccupationVisualState(station, [{ pieceId, occupationState: 't' }]);
    assert.deepEqual(groups.occupation, { state: 'tlTtrAblTbr', variant: 'occupied' });
  }
});

test('reservation guard preserves independent crossover branches and rejects shared or diagonal traversal', () => {
  const station = createTestStation();
  station.layout = createInitialStationLayout(6, 4, tiles, stateGroups);
  const crossing = placePieceAt(station.layout, 'crossoverSwitch', 1, 1, tiles, stateGroups)!;
  const reserved = { pieceId: crossing, state: 't', variant: 'reserved' };
  station.layout.pieces[crossing].state.groups.occupation = { state: 't', variant: 'reserved' };
  assert.doesNotThrow(() => assertRouteReservationsAvailable(station, [{ ...reserved, state: 'b' }]));
  for (const state of ['t', 'blTtr', 'tlTtrAblTbr']) {
    assert.throws(() => assertRouteReservationsAvailable(station, [{ ...reserved, state }]), /No valid route/);
  }
  station.layout.pieces[crossing].state.groups.occupation = { state: 'tlTtrAblTbr', variant: 'topOccupiedBottomReserved' };
  assert.throws(() => assertRouteReservationsAvailable(station, [{ ...reserved, state: 'b' }]), /No valid route/);
});
