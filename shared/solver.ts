/**
 * Deterministic thoughtful-Klondike solver (draw one, unlimited passes).
 *
 * Weighted best-first search over engine states with a *draw macro*: because
 * every card in the stock/waste cycle is reachable by drawing, a successor is
 * "draw until card X is on the waste, then play it", costed at the real
 * number of D (and R) moves. The returned move list is therefore a complete,
 * replayable game and its length is the deal's par.
 *
 * Deterministic by construction: fixed node budget, no clocks, no
 * Math.random, insertion-ordered Map, sequence-numbered heap ties. Every
 * client gets the same answer for the same deal, which is what lets the
 * daily deal index be chosen without a server.
 */
import {
  type Card,
  type Move,
  type State,
  cloneState,
  canBuildOn,
  canGoToFoundation,
  deal,
  isRed,
  isWon,
  rankOf,
  stateKey,
  suitOf,
} from './engine.ts';

export const DEFAULT_BUDGET = 150_000;
export const MAX_DAILY_CANDIDATES = 10;
const H_WEIGHT = 2;

export interface SolveResult {
  solved: boolean;
  moves: Move[]; // full replayable game when solved
  nodes: number; // expansions used
}

interface Node {
  state: State;
  g: number;
  f: number;
  seq: number;
  parent: Node | null;
  step: Move[]; // moves from parent to here (macro expands to several)
}

// ---- binary heap keyed on (f asc, g desc, seq asc) ----
class Heap {
  private a: Node[] = [];
  get size(): number {
    return this.a.length;
  }
  private less(x: Node, y: Node): boolean {
    if (x.f !== y.f) return x.f < y.f;
    if (x.g !== y.g) return x.g > y.g;
    return x.seq < y.seq;
  }
  push(n: Node): void {
    const a = this.a;
    a.push(n);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this.less(a[i], a[p])) break;
      const t = a[i];
      a[i] = a[p];
      a[p] = t;
      i = p;
    }
  }
  pop(): Node {
    const a = this.a;
    const top = a[0];
    const last = a.pop() as Node;
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1,
          r = l + 1;
        let m = i;
        if (l < a.length && this.less(a[l], a[m])) m = l;
        if (r < a.length && this.less(a[r], a[m])) m = r;
        if (m === i) break;
        const t = a[i];
        a[i] = a[m];
        a[m] = t;
        i = m;
      }
    }
    return top;
  }
}

function heuristic(s: State): number {
  const onF = s.found[0] + s.found[1] + s.found[2] + s.found[3];
  let down = 0;
  for (const c of s.tab) down += c.down.length;
  return 52 - onF + down;
}

/** FreeCell-style safe move: both opposite-colour foundations hold rank−1
 *  (or the card is an Ace/Two), so promoting it can never block anything. */
function isSafeToFoundation(card: Card, found: number[]): boolean {
  const r = rankOf(card);
  if (r <= 2) return true;
  const red = isRed(card);
  const o1 = red ? found[0] : found[1];
  const o2 = red ? found[3] : found[2];
  return o1 >= r - 1 && o2 >= r - 1;
}

/** The stock/waste cycle in the order cards become the waste top:
 *  waste bottom..top, then stock top..bottom. */
function cycle(s: State): Card[] {
  const c = s.waste.slice();
  for (let i = s.stock.length - 1; i >= 0; i--) c.push(s.stock[i]);
  return c;
}

/** Cost in moves and the D/R tokens to bring cycle index m to the waste top. */
function drawPath(s: State, m: number): Move[] {
  const nW = s.waste.length,
    nS = s.stock.length;
  const out: Move[] = [];
  if (m === nW - 1) return out;
  if (m >= nW) {
    for (let i = 0; i < m - nW + 1; i++) out.push({ k: 'D' });
    return out;
  }
  for (let i = 0; i < nS; i++) out.push({ k: 'D' });
  out.push({ k: 'R' });
  for (let i = 0; i < m + 1; i++) out.push({ k: 'D' });
  return out;
}

/** State after drawing to cycle index m and removing that card from the
 *  waste (the caller then places it). */
function afterDrawAndTake(s: State, cyc: Card[], m: number): State {
  const n = cloneState(s);
  n.waste = cyc.slice(0, m); // everything before the taken card
  const rest = cyc.slice(m + 1);
  rest.reverse();
  n.stock = rest; // bottom..top
  return n;
}

function flip(n: State, col: number): void {
  const c = n.tab[col];
  if (c.up.length === 0 && c.down.length > 0) c.up.push(c.down.pop() as Card);
}

function firstEmptyColumn(s: State): number {
  for (let t = 0; t < 7; t++) if (s.tab[t].up.length === 0 && s.tab[t].down.length === 0) return t;
  return -1;
}

interface Succ {
  state: State;
  step: Move[];
}

function successors(s: State): Succ[] {
  const out: Succ[] = [];
  const cyc = cycle(s);
  const nW = s.waste.length;

  // --- forced safe foundation moves (tableau tops, then current waste top)
  for (let f = 0; f < 7; f++) {
    const col = s.tab[f];
    if (!col.up.length) continue;
    const c = col.up[col.up.length - 1];
    if (canGoToFoundation(c, s.found) && isSafeToFoundation(c, s.found)) {
      const n = cloneState(s);
      n.tab[f].up.pop();
      n.found[suitOf(c)]++;
      flip(n, f);
      return [{ state: n, step: [{ k: 'TF', from: f }] }];
    }
  }
  if (nW) {
    const c = s.waste[nW - 1];
    if (canGoToFoundation(c, s.found) && isSafeToFoundation(c, s.found)) {
      const n = cloneState(s);
      n.waste.pop();
      n.found[suitOf(c)]++;
      return [{ state: n, step: [{ k: 'WF' }] }];
    }
  }

  const empty = firstEmptyColumn(s);

  // --- tableau top → foundation (unsafe ones)
  for (let f = 0; f < 7; f++) {
    const col = s.tab[f];
    if (!col.up.length) continue;
    const c = col.up[col.up.length - 1];
    if (canGoToFoundation(c, s.found)) {
      const n = cloneState(s);
      n.tab[f].up.pop();
      n.found[suitOf(c)]++;
      flip(n, f);
      out.push({ state: n, step: [{ k: 'TF', from: f }] });
    }
  }

  // --- tableau → tableau (whole or partial run)
  for (let f = 0; f < 7; f++) {
    const col = s.tab[f];
    const L = col.up.length;
    if (!L) continue;
    for (let count = 1; count <= L; count++) {
      const head = col.up[L - count];
      if (rankOf(head) === 13) {
        // King-led run to an empty column: only worth it if it uncovers something.
        if (empty >= 0 && (count < L || col.down.length > 0)) {
          const n = cloneState(s);
          const run = n.tab[f].up.splice(L - count, count);
          for (const c of run) n.tab[empty].up.push(c);
          flip(n, f);
          out.push({ state: n, step: [{ k: 'TT', from: f, count, to: empty }] });
        }
        continue; // a King cannot build on anything else
      }
      for (let t = 0; t < 7; t++) {
        if (t === f) continue;
        const tc = s.tab[t];
        if (!tc.up.length) continue;
        if (!canBuildOn(head, tc.up[tc.up.length - 1])) continue;
        const n = cloneState(s);
        const run = n.tab[f].up.splice(L - count, count);
        for (const c of run) n.tab[t].up.push(c);
        flip(n, f);
        out.push({ state: n, step: [{ k: 'TT', from: f, count, to: t }] });
      }
    }
  }

  // --- stock/waste cycle: draw to card m, then play it
  for (let m = 0; m < cyc.length; m++) {
    const c = cyc[m];
    const path = drawPath(s, m);
    if (canGoToFoundation(c, s.found)) {
      const n = afterDrawAndTake(s, cyc, m);
      n.found[suitOf(c)]++;
      out.push({ state: n, step: [...path, { k: 'WF' }] });
    }
    if (rankOf(c) === 13) {
      if (empty >= 0) {
        const n = afterDrawAndTake(s, cyc, m);
        n.tab[empty].up.push(c);
        out.push({ state: n, step: [...path, { k: 'WT', to: empty }] });
      }
      continue;
    }
    for (let t = 0; t < 7; t++) {
      const tc = s.tab[t];
      if (!tc.up.length) continue;
      if (!canBuildOn(c, tc.up[tc.up.length - 1])) continue;
      const n = afterDrawAndTake(s, cyc, m);
      n.tab[t].up.push(c);
      out.push({ state: n, step: [...path, { k: 'WT', to: t }] });
    }
  }
  return out;
}

export function solve(start: State, budget = DEFAULT_BUDGET): SolveResult {
  const open = new Heap();
  const best = new Map<string, number>();
  let seq = 0;
  const root: Node = { state: start, g: 0, f: H_WEIGHT * heuristic(start), seq: seq++, parent: null, step: [] };
  open.push(root);
  best.set(stateKey(start), 0);
  let nodes = 0;
  while (open.size) {
    const n = open.pop();
    if (isWon(n.state)) {
      const moves: Move[] = [];
      const chain: Node[] = [];
      for (let p: Node | null = n; p; p = p.parent) chain.push(p);
      chain.reverse();
      for (const c of chain) for (const m of c.step) moves.push(m);
      return { solved: true, moves, nodes };
    }
    if (nodes >= budget) break;
    nodes++;
    for (const sc of successors(n.state)) {
      const g = n.g + sc.step.length;
      const key = stateKey(sc.state);
      const prev = best.get(key);
      if (prev !== undefined && prev <= g) continue;
      best.set(key, g);
      open.push({ state: sc.state, g, f: g + H_WEIGHT * heuristic(sc.state), seq: seq++, parent: n, step: sc.step });
    }
  }
  return { solved: false, moves: [], nodes };
}

export interface DailyPick {
  index: number;
  solution: Move[] | null; // null only if no candidate solved within budget
  tried: number;
}

/** The first candidate index for `key` the solver can win. Deterministic. */
export function pickDeal(key: string, budget = DEFAULT_BUDGET, maxCandidates = MAX_DAILY_CANDIDATES): DailyPick {
  for (let i = 0; i < maxCandidates; i++) {
    const r = solve(deal(key, i), budget);
    if (r.solved) return { index: i, solution: r.moves, tried: i + 1 };
  }
  return { index: 0, solution: null, tried: maxCandidates };
}
