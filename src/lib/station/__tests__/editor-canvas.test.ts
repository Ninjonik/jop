import PlacementToolbar from '@/app/components/editor/components/PlacementToolbar';
import StationCanvas from '@/app/components/editor/components/StationCanvas';
import { stateGroups, tiles } from '@/app/data/tiles';
import { Window } from 'happy-dom';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, createElement, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { moveEditorPieces, selectedEditorPieces, type Cell } from '../editor-operations';
import { createInitialStationLayout, placePieceAt } from '../layout';
test('canvas drag moves an entire selected group, blocks occupied drops and Escape cancels an active drag', async (t) => {
  const window = new Window();
  const previous = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({
    window,
    document: window.document,
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  const initial = createInitialStationLayout(8, 6, tiles, stateGroups),
    first = placePieceAt(initial, 'track', 1, 1, tiles, stateGroups)!,
    second = placePieceAt(initial, 'track', 2, 1, tiles, stateGroups)!;
  placePieceAt(initial, 'track', 1, 3, tiles, stateGroups);
  let result = initial,
    moves = 0;
  const noop = () => {};
  function Harness() {
    const [layout, setLayout] = useState(initial),
      [selection, setSelection] = useState<Cell[]>([
        [1, 1],
        [2, 1],
      ]);
    result = layout;
    return createElement(StationCanvas, {
      editorState: layout,
      tiles,
      stateGroups,
      tileSize: 48,
      selectedCells: selection,
      pendingVariants: [],
      pendingPosition: null,
      contextMenu: null,
      pendingConnectionPieceId: null,
      showTraversablePaths: false,
      onSelectionChange: setSelection,
      onMove: (ids, dx, dy) => {
        moves++;
        setLayout(moveEditorPieces(layout, ids, dx, dy, tiles, stateGroups));
        setSelection(selection.map(([x, y]) => [x + dx, y + dy]));
      },
      onTileClick: noop,
      onTileContextMenu: noop,
      onVariantPick: noop,
      onContextMenuRotate: noop,
      onContextMenuMirror: noop,
      onContextMenuEditText: noop,
      onContextMenuEditLevelCrossingTimings: noop,
      onContextMenuEditSwitchSpeed: noop,
      onContextMenuStartConnection: noop,
      onContextMenuCancelConnection: noop,
      onContextMenuConnect: noop,
      onContextMenuDisconnect: noop,
      onContextMenuRemove: noop,
      onSetRouteControlMode: noop,
    });
  }
  const container = window.document.createElement('div');
  window.document.body.append(container);
  const root = createRoot(container as unknown as HTMLElement);
  t.after(async () => {
    await act(async () => root.unmount());
    await window.happyDOM.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  });
  await act(async () => root.render(createElement(Harness)));
  const cell = () => container.querySelector('[data-cell="1,1"]')!;
  const board = () => container.querySelector('.editor-canvas > div')!;
  const event = (type: string, x: number, y: number) =>
    new window.PointerEvent(type, {
      bubbles: true,
      clientX: x,
      clientY: y,
      pointerId: 1,
      button: 0,
    });
  await act(async () => {
    cell().dispatchEvent(event('pointerdown', 72, 72));
    board().dispatchEvent(event('pointermove', 72, 120));
    board().dispatchEvent(event('pointerup', 72, 120));
    board().dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  });
  assert.equal(moves, 1);
  assert.equal(result.map[2][1], `${first}.0`);
  assert.equal(result.map[2][2], `${second}.0`);
  assert.deepEqual(
    selectedEditorPieces(result, [
      [1, 2],
      [2, 2],
    ]),
    [first, second],
  );
  await act(async () => {
    board().dispatchEvent(event('pointerdown', 72, 120));
    board().dispatchEvent(event('pointermove', 72, 168));
    board().dispatchEvent(event('pointerup', 72, 168));
  });
  assert.equal(moves, 1);
  assert.equal(result.map[2][1], `${first}.0`);
  await act(async () => {
    board().dispatchEvent(event('pointerdown', 72, 120));
    board().dispatchEvent(event('pointermove', 72, 216));
    container
      .querySelector('.editor-canvas')!
      .dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    board().dispatchEvent(event('pointerup', 72, 216));
  });
  assert.equal(moves, 1);
});
test('piece library renders every non-filler tile and gives controls accessible names', () => {
  const markup = renderToStaticMarkup(
    createElement(PlacementToolbar, {
      tileKeys: Object.keys(tiles),
      tiles,
      stateGroups,
      onSelect: () => {},
    }),
  );
  assert.equal(
    (markup.match(/class="editor-library-piece"/g) ?? []).length,
    Object.keys(tiles).filter((key) => key !== 'filler').length,
  );
  assert.match(markup, /Vyhľadať prvok/);
  assert.match(markup, /aria-label=/);
});
