import { stateGroups, tiles } from '@/app/data/tiles';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { serializeStationLayout, stationLayoutSchema } from '../domain';
import {
  createInitialStationLayout,
  parseCellRef,
  placePieceAt,
  type GridCellRef,
} from '../layout';

test('layout boundary retains typed cell references through JSON export and import', () => {
  const layout = createInitialStationLayout(4, 3, tiles, stateGroups);
  placePieceAt(layout, 'singleSwitch', 1, 0, tiles, stateGroups);
  const exported = serializeStationLayout(layout);
  const parsed = stationLayoutSchema.parse(JSON.parse(JSON.stringify(exported)));
  const reference: GridCellRef = parsed.map[0][1];
  assert.deepEqual(parsed, exported);
  assert.ok(parsed.pieces[parseCellRef(reference).pieceId]);
  const dotted = stationLayoutSchema.parse({ ...exported, map: [['piece.with.dots.3']] });
  assert.deepEqual(parseCellRef(dotted.map[0][0]), { pieceId: 'piece.with.dots', part: 3 });
});

test('layout boundary rejects cell values that cannot identify a numeric piece part', () => {
  const layout = createInitialStationLayout(1, 1, tiles, stateGroups);
  for (const reference of ['', 'piece', 'piece.not-a-number', null, 3]) {
    assert.equal(stationLayoutSchema.safeParse({ ...layout, map: [[reference]] }).success, false);
  }
});
