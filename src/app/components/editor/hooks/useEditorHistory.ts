'use client';
import { useCallback, useReducer, type SetStateAction } from 'react';
import type { EditorState } from '../types';
type History = { past: EditorState[]; present: EditorState; future: EditorState[] };
type Action =
  | { type: 'edit'; value: SetStateAction<EditorState> }
  | { type: 'reset'; value: EditorState }
  | { type: 'undo' | 'redo' };
function reduce(h: History, a: Action): History {
  if (a.type === 'reset') return { past: [], present: a.value, future: [] };
  if (a.type === 'edit') {
    const next = typeof a.value === 'function' ? a.value(h.present) : a.value;
    return next === h.present
      ? h
      : { past: [...h.past, h.present].slice(-50), present: next, future: [] };
  }
  if (a.type === 'undo' && h.past.length)
    return { past: h.past.slice(0, -1), present: h.past.at(-1)!, future: [h.present, ...h.future] };
  if (a.type === 'redo' && h.future.length)
    return { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) };
  return h;
}
export function useEditorHistory(initial: () => EditorState) {
  const [history, dispatch] = useReducer(reduce, null, () => ({
    past: [],
    present: initial(),
    future: [],
  }));
  return {
    state: history.present,
    setState: useCallback(
      (value: SetStateAction<EditorState>) => dispatch({ type: 'edit', value }),
      [],
    ),
    reset: useCallback((value: EditorState) => dispatch({ type: 'reset', value }), []),
    undo: useCallback(() => dispatch({ type: 'undo' }), []),
    redo: useCallback(() => dispatch({ type: 'redo' }), []),
    canUndo: !!history.past.length,
    canRedo: !!history.future.length,
  };
}
