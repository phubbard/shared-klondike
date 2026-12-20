/**
 * Shared Klondike — rules, deterministic deal, move encoding, replay.
 *
 * Pure and deterministic: no Math.random, no Date, no timers. Runs in the
 * browser, in Cloudflare Pages Functions and directly under Node's type
 * stripping (erasable syntax only, explicit .ts imports).
 *
 * Variant: Klondike, draw one, unlimited passes through the stock.
 * Move counting: every card action is one move; every stock→waste flip is
 * one move; recycling the waste back to the stock is one move.
 */

/** Bump when the deal derivation or the solver that picks the daily index
 *  changes behaviour, so old links keep meaning what they meant. */
export const DEAL_VERSION = 1;

export type Card = number; // 0..51 = suit*13 + (rank-1)
export const SUITS = ['♠', '♥', '♦', '♣'] as const;
export const SUIT_NAMES = ['spades', 'hearts', 'diamonds', 'clubs'] as const;
export const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'] as const;

export function suitOf(c: Card): number {
  return (c / 13) | 0;
}
export function rankOf(c: Card): number {
  return (c % 13) + 1;
}
export function isRed(c: Card): boolean {
  const s = suitOf(c);
  return s === 1 || s === 2;
}
export function cardName(c: Card): string {
  return RANKS[rankOf(c) - 1] + SUITS[suitOf(c)];
}

export interface Column {
  down: Card[]; // face-down, last = nearest the face-up run
  up: Card[]; // face-up run, last = top (exposed) card
}

export interface State {
  stock: Card[]; // last = top
  waste: Card[]; // last = top
  found: number[]; // height per suit, 0..13
  tab: Column[]; // 7 columns
}

export type Move =
  | { k: 'D' }
  | { k: 'R' }
  | { k: 'WF' }
  | { k: 'WT'; to: number }
  | { k: 'TF'; from: number }
  | { k: 'TT'; from: number; count: number; to: number }
  | { k: 'FT'; suit: number; to: number };

// ---------------------------------------------------------------- PRNG

/** FNV-1a 32-bit over UTF-16 code units. */
export function fnv1a32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function splitmix32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x9e3779b9) >>> 0;
    let t = a ^ (a >>> 16);
    t = Math.imul(t, 0x21f0aaad);
    t ^= t >>> 15;
    t = Math.imul(t, 0x735a2d97);
    t ^= t >>> 15;
    return t >>> 0;
  };
}

/** xoshiro128** seeded from one 32-bit value via splitmix32. */
export function xoshiro128ss(seed: number): () => number {
  const sm = splitmix32(seed);
  let s0 = sm(),
    s1 = sm(),
    s2 = sm(),
    s3 = sm();
  if ((s0 | s1 | s2 | s3) === 0) s0 = 1;
  const rotl = (x: number, k: number) => ((x << k) | (x >>> (32 - k))) >>> 0;
  return () => {
    const result = (Math.imul(rotl(Math.imul(s1, 5) >>> 0, 7), 9) >>> 0) >>> 0;
    const t = (s1 << 9) >>> 0;
    s2 ^= s0;
    s3 ^= s1;
    s1 ^= s2;
    s0 ^= s3;
    s2 ^= t;
    s3 = rotl(s3, 11);
    return result;
  };
}

// ---------------------------------------------------------------- deal

export function dayKey(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) throw new Error('bad date');
  return `day:${isoDate}`;
}

export function seedKey(text: string): string {
  const t = text.trim().toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 32);
  if (!t) throw new Error('bad seed');
  return `seed:${t}`;
}

export function isDealKey(key: string): boolean {
  return /^day:\d{4}-\d{2}-\d{2}$/.test(key) || /^seed:[a-z0-9-]{1,32}$/.test(key);
}

/** The 52-card order for a deal key and candidate index. */
export function shuffledDeck(key: string, index: number): Card[] {
  const rng = xoshiro128ss(fnv1a32(`${key}#${index}#v${DEAL_VERSION}`));
  const deck: Card[] = [];
  for (let i = 0; i < 52; i++) deck.push(i);
  for (let i = 51; i > 0; i--) {
    const j = rng() % (i + 1);
    const t = deck[i];
    deck[i] = deck[j];
    deck[j] = t;
  }
  return deck;
}

/** Standard layout: column c gets c+1 cards, last face up; 24 to stock. */
export function dealFromDeck(deck: Card[]): State {
  let p = 0;
  const tab: Column[] = [];
  for (let c = 0; c < 7; c++) {
    const down: Card[] = [];
    for (let i = 0; i < c; i++) down.push(deck[p++]);
    tab.push({ down, up: [deck[p++]] });
  }
  // Stock: remaining cards; deck order top-first, so reverse into bottom..top.
  const rest = deck.slice(p);
  rest.reverse();
  return { stock: rest, waste: [], found: [0, 0, 0, 0], tab };
}

export function deal(key: string, index: number): State {
  return dealFromDeck(shuffledDeck(key, index));
}

export function cloneState(s: State): State {
  return {
    stock: s.stock.slice(),
    waste: s.waste.slice(),
    found: s.found.slice(),
    tab: s.tab.map((c) => ({ down: c.down.slice(), up: c.up.slice() })),
  };
}

// ---------------------------------------------------------------- rules

export function canBuildOn(card: Card, target: Card): boolean {
  return rankOf(target) === rankOf(card) + 1 && isRed(target) !== isRed(card);
}

/** Can `card` go on tableau column `col` (empty takes a King only)? */
export function canPlaceOnColumn(card: Card, col: Column): boolean {
  if (col.up.length === 0) return col.down.length === 0 && rankOf(card) === 13;
  return canBuildOn(card, col.up[col.up.length - 1]);
}

export function canGoToFoundation(card: Card, found: number[]): boolean {
  return found[suitOf(card)] === rankOf(card) - 1;
}

export function isWon(s: State): boolean {
  return s.found[0] + s.found[1] + s.found[2] + s.found[3] === 52;
}

export function foundationCount(s: State): number {
  return s.found[0] + s.found[1] + s.found[2] + s.found[3];
}

export function faceDownCount(s: State): number {
  let n = 0;
  for (const c of s.tab) n += c.down.length;
  return n;
}

/** Every card face up and stock+waste empty: the game is a formality. */
export function canAutoFinish(s: State): boolean {
  return s.stock.length === 0 && s.waste.length === 0 && faceDownCount(s) === 0;
}

function flipIfNeeded(col: Column): void {
  if (col.up.length === 0 && col.down.length > 0) col.up.push(col.down.pop() as Card);
}

/** Validate a move against a state. Returns null if legal, else a reason. */
export function illegalReason(s: State, m: Move): string | null {
  switch (m.k) {
    case 'D':
      return s.stock.length ? null : 'stock empty';
    case 'R':
      if (s.stock.length) return 'stock not empty';
      return s.waste.length ? null : 'waste empty';
    case 'WF': {
      if (!s.waste.length) return 'waste empty';
      return canGoToFoundation(s.waste[s.waste.length - 1], s.found) ? null : 'not next on foundation';
    }
    case 'WT': {
      if (!s.waste.length) return 'waste empty';
      if (m.to < 0 || m.to > 6) return 'bad column';
      return canPlaceOnColumn(s.waste[s.waste.length - 1], s.tab[m.to]) ? null : 'cannot build there';
    }
    case 'TF': {
      if (m.from < 0 || m.from > 6) return 'bad column';
      const col = s.tab[m.from];
      if (!col.up.length) return 'column empty';
      return canGoToFoundation(col.up[col.up.length - 1], s.found) ? null : 'not next on foundation';
    }
    case 'TT': {
      if (m.from < 0 || m.from > 6 || m.to < 0 || m.to > 6) return 'bad column';
      if (m.from === m.to) return 'same column';
      const col = s.tab[m.from];
      if (m.count < 1 || m.count > col.up.length) return 'bad count';
      const head = col.up[col.up.length - m.count];
      return canPlaceOnColumn(head, s.tab[m.to]) ? null : 'cannot build there';
    }
    case 'FT': {
      if (m.suit < 0 || m.suit > 3) return 'bad suit';
      if (m.to < 0 || m.to > 6) return 'bad column';
      const h = s.found[m.suit];
      if (h === 0) return 'foundation empty';
      const card = m.suit * 13 + (h - 1);
      return canPlaceOnColumn(card, s.tab[m.to]) ? null : 'cannot build there';
    }
  }
}

/** Apply a legal move in place. Throws on an illegal move. */
export function applyInPlace(s: State, m: Move): void {
  const why = illegalReason(s, m);
  if (why) throw new Error(`illegal ${encodeMove(m)}: ${why}`);
  switch (m.k) {
    case 'D':
      s.waste.push(s.stock.pop() as Card);
      break;
    case 'R':
      s.stock = s.waste.reverse();
      s.waste = [];
      break;
    case 'WF': {
      const c = s.waste.pop() as Card;
      s.found[suitOf(c)]++;
      break;
    }
    case 'WT':
      s.tab[m.to].up.push(s.waste.pop() as Card);
      break;
    case 'TF': {
      const col = s.tab[m.from];
      const c = col.up.pop() as Card;
      s.found[suitOf(c)]++;
      flipIfNeeded(col);
      break;
    }
    case 'TT': {
      const col = s.tab[m.from];
      const run = col.up.splice(col.up.length - m.count, m.count);
      for (const c of run) s.tab[m.to].up.push(c);
      flipIfNeeded(col);
      break;
    }
    case 'FT': {
      const h = s.found[m.suit];
      s.found[m.suit] = h - 1;
      s.tab[m.to].up.push(m.suit * 13 + (h - 1));
      break;
    }
  }
}

/** Apply a move to a copy. */
export function apply(s: State, m: Move): State {
  const n = cloneState(s);
  applyInPlace(n, m);
  return n;
}

/** All legal moves from a state, in a fixed order (used by UI hints). */
export function legalMoves(s: State): Move[] {
  const out: Move[] = [];
  if (s.stock.length) out.push({ k: 'D' });
  else if (s.waste.length) out.push({ k: 'R' });
  if (s.waste.length) {
    const w = s.waste[s.waste.length - 1];
    if (canGoToFoundation(w, s.found)) out.push({ k: 'WF' });
    for (let t = 0; t < 7; t++) if (canPlaceOnColumn(w, s.tab[t])) out.push({ k: 'WT', to: t });
  }
  for (let f = 0; f < 7; f++) {
    const col = s.tab[f];
    if (!col.up.length) continue;
    if (canGoToFoundation(col.up[col.up.length - 1], s.found)) out.push({ k: 'TF', from: f });
    for (let count = 1; count <= col.up.length; count++) {
      const head = col.up[col.up.length - count];
      for (let t = 0; t < 7; t++) {
        if (t === f) continue;
        if (canPlaceOnColumn(head, s.tab[t])) out.push({ k: 'TT', from: f, count, to: t });
      }
    }
  }
  for (let su = 0; su < 4; su++) {
    const h = s.found[su];
    if (!h) continue;
    const card = su * 13 + (h - 1);
    for (let t = 0; t < 7; t++) if (canPlaceOnColumn(card, s.tab[t])) out.push({ k: 'FT', suit: su, to: t });
  }
  return out;
}

// ---------------------------------------------------------------- encoding

export function encodeMove(m: Move): string {
  switch (m.k) {
    case 'D':
      return 'D';
    case 'R':
      return 'R';
    case 'WF':
      return 'WF';
    case 'WT':
      return `W${m.to}`;
    case 'TF':
      return `T${m.from}F`;
    case 'TT':
      return `T${m.from}-${m.count}-${m.to}`;
    case 'FT':
      return `F${m.suit}T${m.to}`;
  }
}

export function decodeMove(tok: string): Move {
  let mm: RegExpMatchArray | null;
  if (tok === 'D') return { k: 'D' };
  if (tok === 'R') return { k: 'R' };
  if (tok === 'WF') return { k: 'WF' };
  if ((mm = /^W([0-6])$/.exec(tok))) return { k: 'WT', to: +mm[1] };
  if ((mm = /^T([0-6])F$/.exec(tok))) return { k: 'TF', from: +mm[1] };
  if ((mm = /^T([0-6])-(\d{1,2})-([0-6])$/.exec(tok))) return { k: 'TT', from: +mm[1], count: +mm[2], to: +mm[3] };
  if ((mm = /^F([0-3])T([0-6])$/.exec(tok))) return { k: 'FT', suit: +mm[1], to: +mm[2] };
  throw new Error(`bad move token ${JSON.stringify(tok)}`);
}

export function encodeMoves(ms: Move[]): string {
  return ms.map(encodeMove).join(' ');
}

export function decodeMoves(text: string): Move[] {
  const t = text.trim();
  if (!t) return [];
  return t.split(/\s+/).map(decodeMove);
}

// ---------------------------------------------------------------- replay

export interface ReplayResult {
  ok: boolean;
  won: boolean;
  moves: number;
  error?: string;
  state: State;
}

/** Replay an encoded move list on deal(key, index). Never throws. */
export function replay(key: string, index: number, encoded: string, maxTokens = 2000): ReplayResult {
  const state = deal(key, index);
  let moves: Move[];
  try {
    moves = decodeMoves(encoded);
  } catch (e) {
    return { ok: false, won: false, moves: 0, error: (e as Error).message, state };
  }
  if (moves.length > maxTokens) return { ok: false, won: false, moves: 0, error: 'too many moves', state };
  for (let i = 0; i < moves.length; i++) {
    const why = illegalReason(state, moves[i]);
    if (why) return { ok: false, won: false, moves: i, error: `move ${i} (${encodeMove(moves[i])}): ${why}`, state };
    applyInPlace(state, moves[i]);
  }
  return { ok: true, won: isWon(state), moves: moves.length, state };
}

/** A compact canonical key for a state (face-down cards are implied by their
 *  count: within one deal, a column's face-down cards are only ever removed
 *  from the top, so the count identifies them). */
export function stateKey(s: State): string {
  let k = s.found.join('') + '|' + s.waste.join(',') + '/' + s.stock.join(',');
  for (const c of s.tab) k += '|' + c.down.length + ':' + c.up.join(',');
  return k;
}
