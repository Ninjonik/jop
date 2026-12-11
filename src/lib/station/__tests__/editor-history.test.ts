import { useEditorHistory } from '@/app/components/editor/hooks/useEditorHistory';
import { stateGroups, tiles } from '@/app/data/tiles';
import { Window } from 'happy-dom';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { moveEditorPieces } from '../editor-operations';
import { createInitialStationLayout, placePieceAt } from '../layout';
test('one group move is one undo step; redo preserves links; a new edit clears redo; reset clears old station history', async (t) => {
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
  const initial = createInitialStationLayout(10, 4, tiles, stateGroups),
    id = placePieceAt(initial, 'track', 1, 1, tiles, stateGroups)!;
  let history!: ReturnType<typeof useEditorHistory>;
  function Harness() {
    history = useEditorHistory(() => initial);
    return null;
  }
  const root = createRoot(window.document.createElement('div') as unknown as HTMLElement);
  t.after(async () => {
    await act(async () => root.unmount());
    await window.happyDOM.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  });
  await act(async () => root.render(createElement(Harness)));
  const next = moveEditorPieces(initial, [id], 1, 0, tiles, stateGroups);
  await act(async () => history.setState(next));
  assert.equal(history.state, next);
  assert.equal(history.canUndo, true);
  await act(async () => history.undo());
  assert.equal(history.state, initial);
  assert.equal(history.canUndo, false);
  await act(async () => history.redo());
  assert.equal(history.state, next);
  assert.equal(history.state.connections, initial.connections);
  await act(async () => history.undo());
  await act(async () =>
    history.setState(moveEditorPieces(initial, [id], 2, 0, tiles, stateGroups)),
  );
  assert.equal(history.canRedo, false);
  await act(async () => history.reset(initial));
  assert.equal(history.canUndo, false);
  assert.equal(history.canRedo, false);
});
