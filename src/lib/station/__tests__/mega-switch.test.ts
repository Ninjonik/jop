import { stateGroups, tiles } from '@/app/data/tiles';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { stationDocumentSchema } from '../domain';
import {
  buildPlacementVariants,
  canPiecesConnect,
  createInitialStationLayout,
  createPieceRecord,
  getAllConnectionEndpointKeysForPiece,
  getConnectionEndpointKey,
  getPieceCells,
  placePieceAt,
  transformPoint,
} from '../layout';
import { buildRouteFromSelection } from '../routes';
import {
  getConnectedSwitchControl,
  getDefaultSwitchMotorPositions,
  getRequiredSwitchMotorPositions,
  getTraversableStateForMotorPositions,
  isDivergingSwitchTraversal,
  isOccupationVisibleForSwitchAlignment,
  isPhysicalSwitchType,
} from '../switches';
import { resolveComponentStyles } from '../tile-state';

const orientations = [
  { rotation: 0, mirrored: false },
  { rotation: 0, mirrored: true },
  { rotation: 180, mirrored: false },
  { rotation: 180, mirrored: true },
] as const;

for (const type of ['singleMegaSwitch', 'singleMegaSwitchNoOcp']) {
  test(`${type}: editor orientations, six occupied cells and one physical motor`, () => {
    assert.equal(buildPlacementVariants(tiles).filter((v) => v.tileKey === type).length, 4);
    assert.ok(isPhysicalSwitchType(type));
    assert.ok(canPiecesConnect(type, 'switchButton'));
    assert.deepEqual(getDefaultSwitchMotorPositions(type), { main: 'left' });
    assert.deepEqual(getRequiredSwitchMotorPositions(type, 'blTtr'), { main: 'right' });
    assert.equal(getTraversableStateForMotorPositions(type, { main: 'right' }), 'blTtr');
    assert.ok(isDivergingSwitchTraversal(type, 'blTtr'));
    assert.ok(!isDivergingSwitchTraversal(type, 'blTbr'));
    for (const orientation of orientations) {
      const layout = createInitialStationLayout(15, 12, tiles, stateGroups);
      const id = placePieceAt(layout, type, 5, 3, tiles, stateGroups, orientation)!;
      assert.equal(getPieceCells(layout, id).length, 6);
      assert.deepEqual(getAllConnectionEndpointKeysForPiece(layout, id), [`${id}:main`]);
      for (let part = 0; part < 6; part++)
        assert.equal(getConnectionEndpointKey(layout, id, part), `${id}:main`);
      const button = placePieceAt(layout, 'switchButton', 0, 0, tiles, stateGroups)!;
      layout.connections[button] = `${id}:main`;
      assert.equal(getConnectedSwitchControl(layout, button)?.switchPieceId, id);
    }
  });

  for (const orientation of orientations) {
    for (const branch of ['blTbr', 'blTtr'] as const) {
      test(`${type}: ${branch}, rotation ${orientation.rotation}, mirrored ${orientation.mirrored}`, () => {
        const layout = createInitialStationLayout(20, 12, tiles, stateGroups);
        const x = 8,
          y = 4;
        const put = (t: string, a: number, b: number, rotation: 0 | 180 = 0) => {
          const id = placePieceAt(layout, t, a, b, tiles, stateGroups, {
            rotation,
            mirrored: false,
          });
          assert.ok(id, `Cannot place ${t} at ${a},${b}`);
          return id;
        };
        const id = placePieceAt(layout, type, x, y, tiles, stateGroups, orientation)!;
        const common = transformPoint(3, 3, tiles[type].space, orientation);
        const inside = transformPoint(2, 3, tiles[type].space, orientation);
        const step = common[0] - inside[0];
        const end = transformPoint(
          branch === 'blTbr' ? 1 : -1,
          branch === 'blTbr' ? 3 : 0,
          tiles[type].space,
          orientation,
        );
        const source = put(
          'premainSignal',
          x + common[0] + step,
          y + common[1],
          step > 0 ? 0 : 180,
        );
        const entry = put('entrySignal', x + common[0], y + common[1], step > 0 ? 180 : 0);
        const platformSignal = put('departureSignal', x + end[0], y + end[1], step > 0 ? 180 : 0);
        const target = put('departureButton', x + end[0] - step, y + end[1]);
        put('track', x + end[0] - step * 2, y + end[1]);
        put('departureButton', x + end[0] - step * 3, y + end[1]);
        put('departureSignal', x + end[0] - step * 4, y + end[1], step > 0 ? 180 : 0);
        const button = put('switchButton', 0, 0);
        layout.connections[button] = `${id}:main`;
        const station = stationDocumentSchema.parse({
          _id: 'mega-test',
          sessionId: 'mega-test',
          stationId: 'mega-test',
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
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
        const route = buildRouteFromSelection(station, source, target, tiles);
        assert.equal(route.path.find((s) => s.pieceId === id)?.traversalState, branch);
        assert.equal(
          route.reservedOccupations.some((r) => r.pieceId === id),
          type === 'singleMegaSwitch',
        );
        const shunt = structuredClone(station);
        shunt.layout.pieces[source] = createPieceRecord(
          'shuntButton',
          tiles.shuntButton,
          stateGroups,
        );
        shunt.layout.pieces[entry] = createPieceRecord(
          'shuntSignal',
          tiles.shuntSignal,
          stateGroups,
        );
        shunt.layout.pieces[entry].rotation = step > 0 ? 0 : 180;
        shunt.layout.pieces[platformSignal] = createPieceRecord('track', tiles.track, stateGroups);
        shunt.layout.pieces[target] = createPieceRecord(
          'shuntSignalButtonBuffer',
          tiles.shuntSignalButtonBuffer,
          stateGroups,
        );
        shunt.layout.pieces[target].rotation = step > 0 ? 0 : 180;
        const shuntRoute = buildRouteFromSelection(shunt, source, target, tiles, 'shunt');
        assert.equal(shuntRoute.path.find((s) => s.pieceId === id)?.traversalState, branch);
        station.layout.pieces[button].state.groups.switch.state =
          branch === 'blTbr' ? 'rightSet' : 'leftSet';
        assert.throws(
          () => buildRouteFromSelection(station, source, target, tiles),
          /No valid route/,
        );
        station.layout.pieces[button].state.groups.switch.state = 'default';
        if (type === 'singleMegaSwitch') {
          station.layout.pieces[id].state.groups.occupation = {
            state: branch,
            variant: 'occupied',
          };
          assert.throws(
            () => buildRouteFromSelection(station, source, target, tiles),
            /No valid route/,
          );
        }
      });
    }
  }
}

test('mega SVG shares original NOOCP artwork, binds all lamps, label and branch colours', () => {
  const normal = tiles.singleMegaSwitch;
  const marked = renderToStaticMarkup(
    createElement(normal.component, { bottomswitchtext: '123' } as never),
  );
  const noOcp = renderToStaticMarkup(
    createElement(tiles.singleMegaSwitchNoOcp.component, { bottomswitchtext: '123' } as never),
  );
  assert.match(marked, /viewBox="0 0 225 300"/);
  assert.match(marked, />123<\/text>/);
  assert.equal((marked.match(/fill="var\(--occupation-/g) ?? []).length, 5);
  assert.doesNotMatch(noOcp, /fill="var\(--occupation-/);
  for (const state of ['blTbr', 'blTtr']) {
    for (const variant of ['occupied', 'reserved']) {
      const styles = resolveComponentStyles(
        normal,
        { occupation: { state, variant } },
        stateGroups,
      );
      const color = variant === 'occupied' ? '#d32f2f' : '#ffffff';
      if (state === 'blTbr') {
        assert.equal(styles['--occupation-bottomLeft-color'], color);
        assert.equal(styles['--occupation-topRight-color'], '#6e6e6e');
      } else {
        assert.equal(styles['--occupation-middleLeft-color'], color);
        assert.equal(styles['--occupation-topRight-color'], color);
        assert.equal(styles['--occupation-bottomLeft-color'], '#6e6e6e');
      }
      assert.ok(isOccupationVisibleForSwitchAlignment('singleMegaSwitch', state, state));
    }
  }
});
