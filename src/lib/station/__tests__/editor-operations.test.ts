import { stateGroups, tiles } from '@/app/data/tiles';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  deserializeStationLayout,
  normalizeStationLayout,
  serializeStationLayout,
} from '../domain';
import {
  assertEditorGrid,
  canMoveEditorPieces,
  copyEditorPieces,
  deleteEditorPieces,
  editorLayoutIssues,
  moveEditorPieces,
  pasteEditorPieces,
  wholeEditorSelection,
} from '../editor-operations';
import {
  buildPlacementVariants,
  createInitialStationLayout,
  expandStationLayout,
  getPieceCells,
  parseCellRef,
  placePieceAt,
  type StationLayout,
} from '../layout';
function fixture() {
  const layout = createInitialStationLayout(28, 16, tiles, stateGroups);
  const signal = placePieceAt(layout, 'premainSignal', 1, 2, tiles, stateGroups)!;
  const panel = placePieceAt(layout, 'lineblockAhSig', 4, 3, tiles, stateGroups)!;
  const track = placePieceAt(layout, 'track', 1, 5, tiles, stateGroups)!;
  const counter = placePieceAt(layout, 'signButtonSealedCounter', 1, 7, tiles, stateGroups)!;
  layout.connections[panel] = signal;
  layout.connections[signal] = panel;
  layout.connections[`${counter}:pn:${signal}`] = track;
  layout.connections[track] = `${counter}:pn:${signal}`;
  layout.pieces[panel].ah = {
    variant: 'ah83',
    arrangement: 'split',
    combinedDistant: false,
    entrySignalPieceId: signal,
  };
  layout.pieces[panel].lineblockDetection = { linePieceIds: [track], arrivalPieceIds: [signal] };
  layout.pieces[track].trackLabel = '3a';
  return { layout, signal, panel, track, counter };
}
function validGrid(layout: StationLayout) {
  assert.equal(layout.map.length, layout.height);
  for (const row of layout.map) {
    assert.equal(row.length, layout.width);
    for (const ref of row) assert.ok(layout.pieces[parseCellRef(ref).pieceId], ref);
  }
}
test('moving a linked group preserves original records, synthetic endpoint keys, sensor IDs and every setting', () => {
  const { layout, signal, panel, track, counter } = fixture(),
    before = JSON.stringify(layout),
    ids = [signal, panel, track, counter];
  const moved = moveEditorPieces(layout, ids, 2, 1, tiles, stateGroups);
  assert.equal(JSON.stringify(layout), before);
  assert.equal(moved.connections, layout.connections);
  for (const id of ids) {
    assert.equal(moved.pieces[id], layout.pieces[id]);
    assert.deepEqual(
      getPieceCells(moved, id),
      getPieceCells(layout, id).map(([x, y]) => [x + 2, y + 1]),
    );
  }
  validGrid(moved);
  assert.deepEqual(editorLayoutIssues(moved), []);
});
test('overlapping self-moves are atomic; unrelated pieces, bounds and fractional offsets reject', () => {
  const { layout, track, signal } = fixture(),
    before = JSON.stringify(layout);
  assert.equal(canMoveEditorPieces(layout, [track], 0, -3), false);
  assert.throws(() => moveEditorPieces(layout, [track], 0, -3, tiles, stateGroups));
  assert.throws(() => moveEditorPieces(layout, [signal], -2, 0, tiles, stateGroups));
  assert.throws(() => moveEditorPieces(layout, [signal], 0.5, 0, tiles, stateGroups));
  assert.equal(JSON.stringify(layout), before);
  assert.equal(moveEditorPieces(layout, [track], 0, 0, tiles, stateGroups), layout);
});
test('every catalog footprint and permitted orientation retains all part indices when moved', () => {
  for (const variant of buildPlacementVariants(tiles)) {
    if (variant.tileKey === 'filler') continue;
    const layout = createInitialStationLayout(24, 18, tiles, stateGroups);
    const id = placePieceAt(
      layout,
      variant.tileKey,
      5,
      5,
      tiles,
      stateGroups,
      variant.orientation,
    )!;
    assert.ok(id, variant.tileKey);
    const selected = wholeEditorSelection(layout, [getPieceCells(layout, id)[0]]);
    assert.equal(selected.length, getPieceCells(layout, id).length);
    const moved = moveEditorPieces(layout, [id], 1, 1, tiles, stateGroups);
    assert.equal(moved.pieces[id], layout.pieces[id]);
    for (const [x, y] of getPieceCells(layout, id))
      assert.equal(moved.map[y + 1][x + 1], layout.map[y][x]);
    validGrid(moved);
  }
});
test('copy creates fresh IDs and remaps internal synthetic, AH and detection references without reusing external links', () => {
  const { layout, signal, panel, track, counter } = fixture(),
    before = JSON.stringify(layout);
  const pasted = pasteEditorPieces(
    layout,
    copyEditorPieces(layout, [signal, panel, track, counter])!,
    14,
    2,
  ).layout;
  const newIds = Object.keys(pasted.pieces).filter(
    (id) => !layout.pieces[id] && pasted.pieces[id].type !== 'filler',
  );
  assert.equal(newIds.length, 4);
  const ah = newIds.find((id) => pasted.pieces[id].type === 'lineblockAhSig')!;
  const newSignal = newIds.find((id) => pasted.pieces[id].type === 'premainSignal')!;
  assert.equal(pasted.pieces[ah].ah!.entrySignalPieceId, newSignal);
  assert.equal(pasted.connections[ah], newSignal);
  assert.ok(
    Object.keys(pasted.connections).some(
      (key) => key.includes(':pn:') && !Object.hasOwn(layout.connections, key),
    ),
  );
  assert.equal(JSON.stringify(layout), before);
  const single = pasteEditorPieces(layout, copyEditorPieces(layout, [panel])!, 14, 2).layout;
  const clone = Object.keys(single.pieces).find(
    (id) => !layout.pieces[id] && single.pieces[id].type === 'lineblockAhSig',
  )!;
  assert.equal(single.pieces[clone].ah!.entrySignalPieceId, undefined);
  assert.deepEqual(single.pieces[clone].lineblockDetection, {
    linePieceIds: [],
    arrivalPieceIds: [],
  });
  assert.equal(single.connections[clone], undefined);
});
test('paste rejects occupied targets without altering source; deletion cleans metadata and linked endpoints', () => {
  const { layout, signal, panel, track } = fixture(),
    before = JSON.stringify(layout);
  assert.throws(() => pasteEditorPieces(layout, copyEditorPieces(layout, [track])!, 1, 2));
  assert.equal(JSON.stringify(layout), before);
  const deleted = deleteEditorPieces(layout, [signal, track], tiles, stateGroups);
  assert.equal(deleted.pieces[panel].ah!.entrySignalPieceId, undefined);
  assert.deepEqual(deleted.pieces[panel].lineblockDetection, {
    linePieceIds: [],
    arrivalPieceIds: [],
  });
  assert.deepEqual(editorLayoutIssues(deleted), []);
  validGrid(deleted);
});
test('saved Chym and Vesele layouts round-trip and group-move without changing authored identities, links or configuration', () => {
  const stations = JSON.parse(readFileSync('scripts/editor-preview/stations.json', 'utf8')) as {
    stationId: string;
    layout: StationLayout;
  }[];
  for (const station of stations) {
    const original = normalizeStationLayout(station.layout),
      baseline = JSON.stringify(original);
    let expanded = expandStationLayout(original, 'right', 2, tiles, stateGroups);
    expanded = expandStationLayout(expanded, 'bottom', 2, tiles, stateGroups);
    const ids = Object.keys(original.pieces).filter((id) => original.pieces[id].type !== 'filler');
    const moved = moveEditorPieces(expanded, ids, 1, 1, tiles, stateGroups);
    const reloaded = deserializeStationLayout(
      JSON.parse(JSON.stringify(serializeStationLayout(moved))),
    );
    assert.deepEqual(reloaded.connections, original.connections);
    for (const id of ids)
      assert.deepEqual(reloaded.pieces[id], original.pieces[id], `${station.stationId}:${id}`);
    assert.equal(JSON.stringify(original), baseline);
    validGrid(reloaded);
  }
});

test('malformed imported grids are rejected before replacing a draft', () => {
  const { layout } = fixture();
  assert.doesNotThrow(() => assertEditorGrid(layout, tiles));
  assert.throws(() => assertEditorGrid({ ...layout, width: 900 }, tiles));
  const broken = structuredClone(layout);
  broken.map[0][0] = 'missing.0';
  assert.throws(() => assertEditorGrid(broken, tiles));
});
