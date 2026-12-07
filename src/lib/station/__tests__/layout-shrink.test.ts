import { stateGroups, tiles } from '@/app/data/tiles';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createInitialStationLayout, placePieceAt, shrinkStationLayout } from '../layout';

test('each edge removes one row or column and preserves remaining IDs without mutating input', () => {
  for (const edge of ['left', 'right', 'top', 'bottom'] as const) {
    const layout = createInitialStationLayout(4, 4, tiles, stateGroups);
    const original = JSON.stringify(layout);
    const result = shrinkStationLayout(layout, edge, tiles, stateGroups);
    const horizontal = edge === 'left' || edge === 'right';
    assert.equal(result.width, horizontal ? 3 : 4);
    assert.equal(result.height, horizontal ? 4 : 3);
    assert.equal(result.map[0][0], layout.map[edge === 'top' ? 1 : 0][edge === 'left' ? 1 : 0]);
    assert.equal(Object.keys(result.pieces).length, result.width * result.height);
    assert.equal(JSON.stringify(layout), original);
  }
});

test('cannot shrink below one cell', () => {
  const layout = createInitialStationLayout(1, 1, tiles, stateGroups);
  for (const edge of ['left', 'right', 'top', 'bottom'] as const) {
    assert.equal(shrinkStationLayout(layout, edge, tiles, stateGroups), layout);
  }
});

test('cut pieces are removed whole and connections are cleaned in both directions', () => {
  const layout = createInitialStationLayout(6, 6, tiles, stateGroups);
  const id = placePieceAt(layout, 'singleMegaSwitch', 0, 0, tiles, stateGroups);
  // Placement normally removes the replaced fillers in the editor.
  const referenced = new Set(layout.map.flat().map((ref) => ref.split('.')[0]));
  layout.pieces = Object.fromEntries(
    Object.entries(layout.pieces).filter(([id]) => referenced.has(id)),
  );
  const other = layout.map[5][5].split('.')[0];
  const from = `${id}:main`;
  const to = other;
  layout.connections = { [from]: to, [to]: from };
  const result = shrinkStationLayout(layout, 'left', tiles, stateGroups);
  assert.equal(result.pieces[id], undefined);
  assert.deepEqual(result.connections, {});
  assert.ok(result.map.flat().every((ref) => result.pieces[ref.split('.')[0]]));
  assert.equal(
    result.map.flat().some((ref) => ref.startsWith(`${id}.`)),
    false,
  );
});
