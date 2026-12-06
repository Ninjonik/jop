import { stateGroups, tiles } from '@/app/data/tiles';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeStationLayout } from './domain';
import { createInitialStationLayout, placePieceAt } from './layout';
import { resolveComponentStyles } from './tile-state';

for (const type of ['blockSignal', 'entrySignal', 'entrySignalNoOcp']) {
  test(`${type} starts at danger and normalizes legacy default`, () => {
    const layout = createInitialStationLayout(2, 2, tiles, stateGroups);
    const id = placePieceAt(layout, type, 0, 0, tiles, stateGroups);
    const piece = layout.pieces[id];
    assert.equal(piece.state.groups.signal.state, 'danger');
    assert.equal(
      resolveComponentStyles(tiles[type], piece.state.groups, stateGroups)['--color-danger'],
      '#d32f2f',
    );
    piece.state.groups.signal = { state: 'default', variant: 'normal' };
    assert.equal(normalizeStationLayout(layout).pieces[id].state.groups.signal.state, 'danger');
    piece.state.groups.signal.state = 'departure';
    assert.equal(normalizeStationLayout(layout).pieces[id].state.groups.signal.state, 'departure');
  });
}
