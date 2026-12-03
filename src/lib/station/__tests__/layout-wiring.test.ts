import { stateGroups, tiles } from '@/app/data/tiles';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createInitialStationLayout,
  getAhBlockSignalConnectionKey,
  getLevelCrossingConnectionKey,
  getPrivolavaciaConnectionKey,
  placePieceAt,
} from '../layout';
import { getLayoutWiring } from '../layout-wiring';
import { indexRouteGeometry } from '../route-geometry';

test('authored lineblock, AH, PN and crossing wiring survives live states and refreshes after rewiring', () => {
  const layout = createInitialStationLayout(16, 10, tiles, stateGroups);
  const put = (type: string, x: number, y: number) =>
    placePieceAt(layout, type, x, y, tiles, stateGroups)!;
  const lineblock = put('lineblockAhSig', 0, 0);
  const premain = put('premainSignal', 5, 0);
  const otherPremain = put('premainSignal', 9, 0);
  const blockSignal = put('blockSignal', 6, 0);
  const counter = put('signButtonSealedCounter', 0, 3);
  const entry = put('entrySignal', 4, 3);
  const crossing = put('trackCrossing', 8, 3);
  const track = put('track', 10, 3);
  layout.connections[lineblock] = premain;
  layout.connections[getAhBlockSignalConnectionKey(lineblock, blockSignal)] = blockSignal;
  layout.connections[getPrivolavaciaConnectionKey(counter, entry)] = entry;
  layout.connections[getLevelCrossingConnectionKey(crossing, track)] = track;
  const key = JSON.stringify(['wiring-test', 'station']);
  const first = getLayoutWiring(indexRouteGeometry(layout, key, tiles));
  assert.equal(first.lineblockPremainLinks[lineblock].premainSignalPieceId, premain);
  assert.deepEqual(first.ahBlockSignals, [
    { lineblockPieceId: lineblock, blockSignalPieceId: blockSignal },
  ]);
  assert.deepEqual(first.privolavaciaSignals[counter], [entry]);
  assert.deepEqual(first.crossingTracks.get(crossing), [track]);
  assert.deepEqual(first.crossingsByColumn.get(8), [crossing]);
  const next = structuredClone(layout);
  next.pieces[entry].state.groups.signal.state = 'departure';
  assert.equal(getLayoutWiring(indexRouteGeometry(next, key, tiles)), first);
  next.connections[lineblock] = otherPremain;
  delete next.connections[getPrivolavaciaConnectionKey(counter, entry)];
  const rewired = getLayoutWiring(indexRouteGeometry(next, key, tiles));
  assert.notEqual(rewired, first);
  assert.equal(rewired.lineblockPremainLinks[lineblock].premainSignalPieceId, otherPremain);
  assert.equal(rewired.privolavaciaSignals[counter], undefined);
  assert.equal(first.lineblockPremainLinks[lineblock].premainSignalPieceId, premain);
});
