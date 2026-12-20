/** API client (fails soft) and board rendering. */
import type { RunResult } from './store.ts';
import { fmtSecs } from './share.ts';

export interface DealInfo {
  known: boolean;
  key?: string;
  index?: number;
  par?: number | null;
  parBy?: string | null;
  parSource?: 'solver' | 'player' | null;
}

export interface BoardRow {
  initials: string;
  won: boolean | number;
  moves: number;
  secs: number;
  undos: number;
  attempts: number;
  bestWon: boolean | number;
  bestMoves: number;
  bestSecs: number;
  ts: number;
  me?: boolean;
}

export interface BoardData {
  key: string;
  group: string;
  par: number | null;
  rows: BoardRow[];
}

async function getJson<T>(url: string, ms = 5000): Promise<T | null> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const res = await fetch(url, { cache: 'no-store', signal: ctl.signal });
    if (!res.ok || !(res.headers.get('content-type') || '').includes('json')) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

async function postJson<T>(url: string, body: unknown, ms = 8000): Promise<{ status: number; data: T | null }> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      keepalive: true,
      signal: ctl.signal,
    });
    const ct = res.headers.get('content-type') || '';
    const data = ct.includes('json') ? ((await res.json()) as T) : null;
    return { status: res.status, data };
  } catch {
    return { status: 0, data: null };
  } finally {
    clearTimeout(t);
  }
}

export function fetchDeal(key: string): Promise<DealInfo | null> {
  return getJson<DealInfo>(`/api/deal?key=${encodeURIComponent(key)}`, 4000);
}

export interface DealPostResult {
  ok?: boolean;
  index?: number;
  par?: number;
  parBy?: string | null;
  parSource?: 'solver' | 'player';
  improved?: boolean;
  error?: string;
}

export function postDeal(key: string, index: number, solution: string, by?: string) {
  return postJson<DealPostResult>('/api/deal', { key, index, solution, by });
}

export function fetchBoard(key: string, group: string): Promise<BoardData | null> {
  return getJson<BoardData>(`/api/board?key=${encodeURIComponent(key)}&g=${encodeURIComponent(group)}`);
}

export interface HistoryItem {
  key: string;
  players: number;
  won: number;
  bestMoves: number | null;
  bestBy: string | null;
  lastTs: number;
  par: number | null;
}

export interface HistoryData {
  group: string;
  items: HistoryItem[];
}

export function fetchHistory(group: string): Promise<HistoryData | null> {
  return getJson<HistoryData>(`/api/history?g=${encodeURIComponent(group)}`);
}

export interface GroupStatsRow {
  initials: string;
  deals: number;
  wins: number;
  attempts: number;
  secs: number;
  moves: number;
  undos: number;
  bestMoves: number | null;
  bestSecs: number | null;
  lastTs: number;
}

export interface GroupStatsData {
  group: string;
  deals: number;
  rows: GroupStatsRow[];
}

export function fetchGroupStats(group: string): Promise<GroupStatsData | null> {
  return getJson<GroupStatsData>(`/api/stats?g=${encodeURIComponent(group)}`);
}

export interface BoardPostResult {
  ok?: boolean;
  first?: boolean;
  attempts?: number;
  par?: number | null;
  error?: string;
}

export function postResult(p: {
  key: string;
  index: number;
  g: string;
  player: string;
  initials: string;
  run: RunResult;
}) {
  const { run } = p;
  return postJson<BoardPostResult>('/api/board', {
    key: p.key,
    index: p.index,
    g: p.g,
    player: p.player,
    initials: p.initials,
    won: run.won,
    moves: run.moves,
    secs: run.secs,
    undos: run.undos,
    solution: run.won ? run.solution : undefined,
  });
}

// ---- rendering ----

type SortKey = 'initials' | 'won' | 'moves' | 'secs' | 'undos' | 'attempts' | 'best';

export function renderBoard(rows: BoardRow[], sort: SortKey, onSort: (k: SortKey) => void): HTMLElement {
  const cols: { k: SortKey; label: string }[] = [
    { k: 'initials', label: 'Who' },
    { k: 'won', label: 'Result' },
    { k: 'moves', label: 'Moves' },
    { k: 'secs', label: 'Time' },
    { k: 'undos', label: 'Undos' },
    { k: 'attempts', label: 'Tries' },
    { k: 'best', label: 'Best' },
  ];
  const sorted = rows.slice().sort((a, b) => cmp(a, b, sort));
  const table = document.createElement('table');
  table.className = 'board';
  const thead = document.createElement('thead');
  const tr = document.createElement('tr');
  for (const c of cols) {
    const th = document.createElement('th');
    th.textContent = c.label;
    th.scope = 'col';
    if (c.k === sort) th.classList.add('sorted');
    th.addEventListener('click', () => onSort(c.k));
    tr.appendChild(th);
  }
  thead.appendChild(tr);
  table.appendChild(thead);
  const tbody = document.createElement('tbody');
  for (const r of sorted) {
    const row = document.createElement('tr');
    if (r.me) row.className = 'me';
    const won = !!r.won;
    // Best is only ever a win, and only shown when it adds to the official entry.
    const sameAsOfficial = won && r.bestMoves === r.moves && r.bestSecs === r.secs;
    const best = r.bestWon && !sameAsOfficial ? `✅ ${r.bestMoves} · ${fmtSecs(r.bestSecs)}` : '–';
    const cells = [
      r.initials,
      won ? '✅ won' : '❌ lost',
      String(r.moves),
      fmtSecs(r.secs),
      String(r.undos),
      String(r.attempts),
      best,
    ];
    cells.forEach((text, i) => {
      const td = document.createElement('td');
      td.textContent = text;
      if (i === 1) td.className = won ? 'ok' : 'bad';
      row.appendChild(td);
    });
    tbody.appendChild(row);
  }
  table.appendChild(tbody);
  return table;
}

function cmp(a: BoardRow, b: BoardRow, k: SortKey): number {
  switch (k) {
    case 'initials':
      return a.initials.localeCompare(b.initials) || a.ts - b.ts;
    case 'won':
      return Number(!!b.won) - Number(!!a.won) || a.moves - b.moves;
    case 'moves':
      return Number(!!b.won) - Number(!!a.won) || a.moves - b.moves || a.secs - b.secs;
    case 'secs':
      return Number(!!b.won) - Number(!!a.won) || a.secs - b.secs || a.moves - b.moves;
    case 'undos':
      return a.undos - b.undos || a.moves - b.moves;
    case 'attempts':
      return b.attempts - a.attempts || a.ts - b.ts;
    case 'best':
      return Number(!!b.bestWon) - Number(!!a.bestWon) || a.bestMoves - b.bestMoves || a.bestSecs - b.bestSecs;
  }
}
