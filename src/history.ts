import { useCallback, useReducer } from 'react';
import type { PageRef } from './model';

interface State {
  past: PageRef[][];
  pages: PageRef[];
  future: PageRef[][];
}
type Action = { type: 'change'; update: (pages: PageRef[]) => PageRef[] } | { type: 'undo' } | { type: 'redo' };

function reduce(s: State, a: Action): State {
  if (a.type === 'change') {
    const pages = a.update(s.pages);
    return pages === s.pages ? s : { past: [...s.past.slice(-99), s.pages], pages, future: [] };
  }
  if (a.type === 'undo') {
    if (!s.past.length) return s;
    return { past: s.past.slice(0, -1), pages: s.past.at(-1)!, future: [s.pages, ...s.future] };
  }
  if (!s.future.length) return s;
  return { past: [...s.past, s.pages], pages: s.future[0], future: s.future.slice(1) };
}

export type Change = (update: (pages: PageRef[]) => PageRef[]) => void;

export function usePages() {
  const [state, dispatch] = useReducer(reduce, { past: [], pages: [], future: [] });
  const change: Change = useCallback((update) => dispatch({ type: 'change', update }), []);
  const undo = useCallback(() => dispatch({ type: 'undo' }), []);
  const redo = useCallback(() => dispatch({ type: 'redo' }), []);
  return { pages: state.pages, canUndo: !!state.past.length, canRedo: !!state.future.length, change, undo, redo };
}
