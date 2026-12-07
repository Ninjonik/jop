import { stateGroups, tiles } from '@/app/data/tiles';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeStationLayout, stationDocumentSchema } from '../domain';
import { createInitialStationLayout, createPieceRecord, placePieceAt } from '../layout';
import { getButtonVisualState } from '../route-button-state';
import { routeGeometrySignature } from '../route-geometry';
import {
  applyActiveRouteVisualState,
  buildRouteFromSelection,
  buildSignalRoutePlans,
  getPremainEntrySignal,
} from '../routes';

for (const reverse of [false, true])
  for (const noOcp of [false, true]) {
    test(`train endpoint and independent PN lookup: reverse ${reverse}, NOOCP ${noOcp}`, () => {
      const layout = createInitialStationLayout(10, 3, tiles, stateGroups);
      const place = (type: string, x: number) =>
        placePieceAt(layout, type, reverse ? 9 - x : x, 1, tiles, stateGroups)!;
      const approach = place(noOcp ? 'premainSignalNoOcp' : 'premainSignal', 1);
      layout.pieces[approach].rotation = reverse ? 0 : 180;
      const entry = place(noOcp ? 'entrySignalNoOcp' : 'entrySignal', 2);
      layout.pieces[entry].rotation = reverse ? 180 : 0;
      const track = place('track', 3);
      const endpoint = place(noOcp ? 'shuntButtonNoOcp' : 'shuntButton', 4);
      const tail = place('track', 5);
      const station = stationDocumentSchema.parse({
        _id: 'test',
        stationId: 'Chym',
        sessionId: 'qa',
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
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      assert.equal(getPremainEntrySignal(station, approach, tiles), entry);
      const before = routeGeometrySignature(layout);
      layout.pieces[endpoint].routeControlMode = 'train';
      assert.equal(
        getButtonVisualState(layout.pieces[endpoint].type, 'normal', null, 'train'),
        'departure',
      );
      assert.equal(getButtonVisualState(layout.pieces[endpoint].type, 'normal', null), 'shunt');
      assert.notEqual(routeGeometrySignature(layout), before);
      assert.equal(normalizeStationLayout(layout).pieces[endpoint].routeControlMode, 'train');
      const route = buildRouteFromSelection(station, approach, endpoint, tiles);
      assert.equal(route.targetPieceId, endpoint);
      assert.equal(route.path.at(-1)?.pieceId, tail);
      assert.ok(route.reservedOccupations.some((o) => o.pieceId === tail));
      assert.ok(route.reservedOccupations.some((o) => o.pieceId === track));
      assert.throws(
        () => buildRouteFromSelection(station, endpoint, approach, tiles),
        /derive route endpoints/,
      );
      assert.throws(
        () => buildRouteFromSelection(station, endpoint, approach, tiles, 'shunt'),
        /Train route buttons/,
      );
      station.layout.pieces[tail].state.groups.occupation = {
        state: 'occupied',
        variant: 'normal',
      };
      assert.throws(
        () => buildRouteFromSelection(station, approach, endpoint, tiles),
        /No valid route/,
      );
      station.layout.pieces[tail].state.groups.occupation = { state: 'default', variant: 'normal' };
      const outbound = place(noOcp ? 'premainSignalNoOcp' : 'premainSignal', 6);
      const block = 'outbound-block';
      layout.pieces[block] = createPieceRecord('lineblock', tiles.lineblock, stateGroups);
      station.layout.map = layout.map;
      station.layout.pieces[outbound] = layout.pieces[outbound];
      station.layout.pieces[block] = layout.pieces[block];
      station.runtime.premainSignalStates[outbound] = {
        linkedLineblockPieceId: block,
        canBuildPath: true,
      };
      for (const state of ['default', 'receivingFree', 'receiving', 'sending']) {
        station.layout.pieces[block].state.groups.lineblock.state = state;
        assert.throws(
          () => buildRouteFromSelection(station, approach, endpoint, tiles),
          /lineblock does not currently allow/,
        );
      }
      station.layout.pieces[block].state.groups.lineblock.state = 'sendingFree';
      assert.ok(
        buildRouteFromSelection(station, approach, endpoint, tiles).signalPieceIds.includes(
          outbound,
        ),
      );
      const through = {
        ...buildRouteFromSelection(station, approach, endpoint, tiles),
        id: 'through',
        createdAt: '',
        passedSignalPieceIds: [],
      };
      station.runtime.activeTrainRoutes = { through };
      assert.equal(
        buildSignalRoutePlans(station, [through], tiles).get(entry)?.clearsStation,
        true,
      );
      applyActiveRouteVisualState(station, tiles);
      assert.equal(station.layout.pieces[entry].state.groups.signal.state, 'departure');
      station.runtime.activeTrainRoutes = {};
      for (const piece of Object.values(station.layout.pieces)) {
        if (piece.state.groups.occupation)
          piece.state.groups.occupation = { state: 'default', variant: 'normal' };
      }
      delete layout.pieces[outbound];
      delete station.layout.pieces[outbound];
      const stopSignal = place(noOcp ? 'departureSignalNoOcp' : 'departureSignal', 6);
      const beyond = place('track', 7);
      // The departure signal stays outside the entrance route and at danger.
      station.layout.pieces[stopSignal] = layout.pieces[stopSignal];
      station.layout.pieces[beyond] = layout.pieces[beyond];
      const stopped = buildRouteFromSelection(station, approach, endpoint, tiles);
      assert.equal(
        buildSignalRoutePlans(
          station,
          [{ ...stopped, id: 'stop', createdAt: '', passedSignalPieceIds: [] }],
          tiles,
        ).get(entry)?.clearsStation,
        false,
      );
      assert.equal(stopped.path.at(-1)?.pieceId, tail);
      assert.ok(
        !stopped.path.some((step) => step.pieceId === stopSignal || step.pieceId === beyond),
      );
      assert.ok(!stopped.signalPieceIds.includes(stopSignal));
      const oldTrack = layout.pieces[track];
      station.layout.pieces[track] = layout.pieces[track] = createPieceRecord(
        'departureSignal',
        tiles.departureSignal,
        stateGroups,
      );
      layout.pieces[track].rotation = reverse ? 180 : 0;
      assert.equal(
        buildRouteFromSelection(station, endpoint, approach, tiles).routeClass,
        'platform-to-premain',
      );
      station.layout.pieces[track] = layout.pieces[track] = oldTrack;
      layout.pieces[track].state.groups.occupation = { state: 'occupied', variant: 'normal' };
      assert.throws(
        () => buildRouteFromSelection(station, approach, endpoint, tiles),
        /No valid route/,
      );
      assert.equal(getPremainEntrySignal(station, approach, tiles), entry);
      // Missing route destinations must not prevent PN lookup.
      delete layout.pieces[endpoint];
      delete station.layout.pieces[endpoint];
      assert.equal(getPremainEntrySignal(station, approach, tiles), entry);
    });
  }
