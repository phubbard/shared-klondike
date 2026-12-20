/// <reference lib="webworker" />
/** Web Worker: pick the day's winnable deal index and its par solution. */
import { deal, encodeMoves } from '../shared/engine.ts';
import { solve, DEFAULT_BUDGET, MAX_DAILY_CANDIDATES } from '../shared/solver.ts';

export interface SolveRequest {
  key: string;
  budget?: number;
  maxCandidates?: number;
}
export type SolveMessage =
  | { type: 'progress'; candidate: number; of: number }
  | { type: 'done'; index: number; solution: string | null; par: number | null; tried: number };

self.onmessage = (ev: MessageEvent<SolveRequest>) => {
  const { key, budget = DEFAULT_BUDGET, maxCandidates = MAX_DAILY_CANDIDATES } = ev.data;
  for (let i = 0; i < maxCandidates; i++) {
    (self as unknown as Worker).postMessage({ type: 'progress', candidate: i + 1, of: maxCandidates } as SolveMessage);
    const r = solve(deal(key, i), budget);
    if (r.solved) {
      const msg: SolveMessage = { type: 'done', index: i, solution: encodeMoves(r.moves), par: r.moves.length, tried: i + 1 };
      (self as unknown as Worker).postMessage(msg);
      return;
    }
  }
  const msg: SolveMessage = { type: 'done', index: 0, solution: null, par: null, tried: maxCandidates };
  (self as unknown as Worker).postMessage(msg);
};
