import './styles.css';
import { type Move, type State, canPlaceOnColumn, canGoToFoundation, dayKey, decodeMoves, seedKey, rankOf, suitOf } from '../shared/engine.ts';
import { Game } from './game.ts';
import { Table, FLY_MS, type Loc } from './table.ts';
import * as store from './store.ts';
import * as api from './board.ts';
import { dealLabel, dealUrl, fmtDay, fmtSecs, resultText, shareText, copyText } from './share.ts';
import { registerServiceWorker } from './pwa.ts';
import { randomSeedWord } from './words.ts';
import type { SolveMessage } from './solver.worker.ts';

// ---------------------------------------------------------------- URL

function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function validDay(v: string | null): string | null {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const [y, m, d] = v.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d ? v : null;
}
export function normalizeGroup(v: string | null): string | null {
  if (!v) return null;
  const g = v.trim().toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '').slice(0, 24);
  return g.length >= 2 ? g : null;
}

/** First day the game existed; the archive lists every day from here on. */
const LAUNCH_DAY = '2026-12-19';

const params = new URLSearchParams(location.search);
const seedParam = params.get('seed');
const seed = seedParam ? seedKey(seedParam).slice(5) : null;
const day = seed ? null : (validDay(params.get('day')) ?? localToday());
let group = normalizeGroup(params.get('g'));
const key = seed ? seedKey(seed) : dayKey(day!);
history.replaceState(null, '', dealUrl(day, seed, group));
store.setLastGroup(group);

// ---------------------------------------------------------------- DOM

const $ = <T extends HTMLElement>(sel: string): T => document.querySelector(sel) as T;
const movesEl = $('#moves');
const timeEl = $('#time');
const subhead = $('#subhead');
const undoBtn = $<HTMLButtonElement>('#undo-btn');
const menuBtn = $<HTMLButtonElement>('#menu-btn');
const boardBtn = $<HTMLButtonElement>('#board-btn');
const giveupBtn = $<HTMLButtonElement>('#giveup-btn');
const menu = $('#menu');
const overlay = $('#overlay');
const sheet = $('#sheet');

let game: Game | null = null;
let dealIndex = 0;
let par: number | null = null;
let parBy: string | null = null;
let updateReady = false;
let timerId: number | null = null;
let boardCache: api.BoardData | null = null; // latest board for the leader line

// ---------------------------------------------------------------- overlay

function showSheet(html: string, actions: Record<string, (ev: Event) => void> = {}): void {
  sheet.innerHTML = html;
  overlay.hidden = false;
  sheet.querySelectorAll<HTMLElement>('[data-action]').forEach((el) => {
    const a = el.dataset.action!;
    if (actions[a]) el.addEventListener('click', actions[a]);
  });
  // Focus an input if there is one; never a button, so a key that closed the
  // previous sheet cannot activate the first button of the next.
  sheet.querySelector<HTMLElement>('input')?.focus();
}
function hideSheet(): void {
  overlay.hidden = true;
  sheet.innerHTML = '';
}
function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

// ---------------------------------------------------------------- deal resolution

function solveInWorker(onProgress: (c: number, of: number) => void): Promise<Extract<SolveMessage, { type: 'done' }>> {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('./solver.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (ev: MessageEvent<SolveMessage>) => {
      if (ev.data.type === 'progress') onProgress(ev.data.candidate, ev.data.of);
      else {
        resolve(ev.data);
        w.terminate();
      }
    };
    w.onerror = (e) => {
      reject(e);
      w.terminate();
    };
    w.postMessage({ key });
  });
}

async function resolveDeal(): Promise<void> {
  const cached = store.getDeal(key);
  if (cached) {
    dealIndex = cached.index;
    par = cached.par;
    parBy = cached.parBy ?? null;
    void refreshDealFromServer(cached);
    return;
  }
  const server = await api.fetchDeal(key);
  if (server?.known && typeof server.index === 'number') {
    dealIndex = server.index;
    par = server.par ?? null;
    parBy = server.parBy ?? null;
    store.setDeal({ key, index: dealIndex, par, parBy, parSource: server.parSource ?? null, posted: true });
    return;
  }
  showSheet(
    `<h2>Shuffling ${esc(dealLabel(day, seed))}</h2>
     <p><span class="spinner"></span><span id="solve-progress">Checking that the deal can be won…</span></p>
     <p class="muted">Runs once per deal on your device, a few seconds.</p>`,
  );
  try {
    const r = await solveInWorker((c, of) => {
      const el = document.getElementById('solve-progress');
      if (el && c > 1) el.textContent = `Candidate ${c} of ${of} — the first ${c - 1} could not be won.`;
    });
    dealIndex = r.index;
    par = r.par;
    parBy = null;
    store.setDeal({ key, index: dealIndex, par, parSource: r.par != null ? 'solver' : null, solution: r.solution, posted: false });
    if (r.solution) void publishSolverPar(r.index, r.solution);
  } catch {
    dealIndex = 0;
    par = null;
  }
  hideSheet();
}

async function publishSolverPar(index: number, solution: string): Promise<void> {
  const res = await api.postDeal(key, index, solution);
  if (res.status === 0 || !res.data) return;
  const rec = store.getDeal(key);
  if (res.status === 409 && typeof res.data.index === 'number') {
    // Server (and everyone else) settled on a different index: adopt it.
    store.setDeal({ key, index: res.data.index, par: res.data.par ?? null, parBy: res.data.parBy ?? null, posted: true });
    if (!game || !game.started) {
      dealIndex = res.data.index;
      par = res.data.par ?? null;
      newAttempt();
    }
    return;
  }
  if (res.data.ok && rec) {
    par = res.data.par ?? par;
    parBy = res.data.parBy ?? null;
    store.setDeal({ ...rec, par, parBy, parSource: res.data.parSource ?? rec.parSource, posted: true });
    renderSubhead();
  }
}

async function refreshDealFromServer(cached: store.DealRecord): Promise<void> {
  if (!cached.posted && cached.solution) {
    await publishSolverPar(cached.index, cached.solution);
    return;
  }
  const server = await api.fetchDeal(key);
  if (server?.known && server.index === cached.index) {
    par = server.par ?? par;
    parBy = server.parBy ?? null;
    store.setDeal({ ...cached, par, parBy, parSource: server.parSource ?? cached.parSource, posted: true });
    renderSubhead();
  }
}

// ---------------------------------------------------------------- game host

const tableEl = $('#table');
const table = new Table(tableEl, {
  onTap: (loc) => {
    if (!game || game.outcome) return;
    const m = smartMove(game.state, loc);
    if (m && game.play(m)) afterMove();
    else table.shake(loc);
  },
  onDrop: (from, to) => {
    if (!game || game.outcome) return false;
    const m = moveFor(game.state, from, to);
    if (m && game.play(m)) {
      afterMove();
      return true;
    }
    return false;
  },
  canDrag: (loc) => {
    if (!game || game.outcome) return false;
    const s = game.state;
    if (loc.kind === 'waste') return s.waste.length > 0;
    if (loc.kind === 'found') return s.found[loc.suit] > 0;
    if (loc.kind === 'tab') return loc.idx >= 0;
    return false;
  },
});

function smartMove(s: State, loc: Loc): Move | null {
  switch (loc.kind) {
    case 'stock':
      return s.stock.length ? { k: 'D' } : s.waste.length ? { k: 'R' } : null;
    case 'waste': {
      if (!s.waste.length) return null;
      const c = s.waste[s.waste.length - 1];
      if (canGoToFoundation(c, s.found)) return { k: 'WF' };
      const t = bestColumnFor(s, c, -1);
      return t >= 0 ? { k: 'WT', to: t } : null;
    }
    case 'found': {
      const h = s.found[loc.suit];
      if (!h) return null;
      const t = bestColumnFor(s, loc.suit * 13 + (h - 1), -1);
      return t >= 0 ? { k: 'FT', suit: loc.suit, to: t } : null;
    }
    case 'tab': {
      if (loc.idx < 0) return null;
      const col = s.tab[loc.col];
      const count = col.up.length - loc.idx;
      const head = col.up[loc.idx];
      if (count === 1 && canGoToFoundation(head, s.found)) return { k: 'TF', from: loc.col };
      // A King-led whole column with nothing underneath has nowhere useful to go.
      const t = bestColumnFor(s, head, loc.col, rankOf(head) === 13 && loc.idx === 0 && col.down.length === 0);
      return t >= 0 ? { k: 'TT', from: loc.col, count, to: t } : null;
    }
  }
}

/** Prefer a non-empty destination; a King goes to the first empty column. */
function bestColumnFor(s: State, card: number, from: number, forbidEmpty = false): number {
  let empty = -1;
  for (let t = 0; t < 7; t++) {
    if (t === from) continue;
    const col = s.tab[t];
    if (!canPlaceOnColumn(card, col)) continue;
    if (col.up.length) return t;
    if (empty < 0) empty = t;
  }
  return forbidEmpty ? -1 : empty;
}

function moveFor(s: State, from: Loc, to: Loc): Move | null {
  if (to.kind === 'found') {
    if (from.kind === 'waste') return s.waste.length && suitOf(s.waste[s.waste.length - 1]) === to.suit ? { k: 'WF' } : null;
    if (from.kind === 'tab' && from.idx === s.tab[from.col].up.length - 1) {
      return suitOf(s.tab[from.col].up[from.idx]) === to.suit ? { k: 'TF', from: from.col } : null;
    }
    return null;
  }
  if (to.kind === 'tab') {
    if (from.kind === 'waste') return { k: 'WT', to: to.col };
    if (from.kind === 'found') return { k: 'FT', suit: from.suit, to: to.col };
    if (from.kind === 'tab' && from.idx >= 0 && from.col !== to.col) {
      return { k: 'TT', from: from.col, count: s.tab[from.col].up.length - from.idx, to: to.col };
    }
  }
  return null;
}

function afterMove(): void {
  if (!game) return;
  table.renderAnimated(game.state);
  renderHud();
  if (game.outcome === 'won') void finishAttempt();
  else if (game.canAutoFinish()) offerAutoFinish();
}

let autoOffered = false;
function offerAutoFinish(): void {
  if (autoOffered || !game) return;
  autoOffered = true;
  const run = () => {
    const step = () => {
      if (!game || !game.autoFinishStep()) return;
      table.renderAnimated(game.state);
      renderHud();
      if (game.outcome === 'won') void finishAttempt();
      else setTimeout(step, FLY_MS * 0.6);
    };
    step();
  };
  showSheet(
    `<h2>Nothing left to think about</h2>
     <p>Every card is face up and the stock is empty. Finish automatically? Each card still counts as a move.</p>
     <div class="row"><button class="btn primary" data-action="go">Auto-finish</button><button class="btn" data-action="no">I'll do it</button></div>`,
    {
      go: () => {
        hideSheet();
        run();
      },
      no: () => hideSheet(),
    },
  );
}

function renderHud(): void {
  if (!game) return;
  movesEl.textContent = String(game.moveCount);
  timeEl.textContent = fmtSecs(game.elapsedSecs());
  undoBtn.disabled = !game.canUndo();
  giveupBtn.disabled = !game.started || !!game.outcome;
}

function renderSubhead(): void {
  const rec = store.getResult(key, group);
  const bits: string[] = [];
  bits.push(`<b>${esc(dealLabel(day, seed))}</b>`);
  if (par != null && parBy) bits.push(`par set by <b>${esc(parBy)}</b>`);
  if (rec) bits.push(`attempt <b>${rec.attempts + (game && !game.outcome ? 1 : 0)}</b>`);
  else bits.push('first attempt');
  subhead.innerHTML = bits.join(' · ');
  renderBar();
}

/** The leader is the best official win: fewest moves, then least time. */
function leaderText(rows: api.BoardRow[]): string {
  const wins = rows.filter((r) => !!r.won).sort((a, b) => a.moves - b.moves || a.secs - b.secs);
  if (wins.length) return `👑 ${esc(wins[0].initials)} ${wins[0].moves} · ${fmtSecs(wins[0].secs)}`;
  if (rows.length) return `${rows.length} played, no win`;
  return 'nobody yet';
}

function renderBar(): void {
  const parBit = par != null ? `par <b>${par}</b>` : 'par pending';
  if (!group) {
    boardBtn.innerHTML = `🏆 Solo · ${parBit} · <span class="lead">tap to join a board</span>`;
    return;
  }
  const rows = boardCache && boardCache.key === key && boardCache.group === group ? boardCache.rows : null;
  const lead = rows ? leaderText(rows) : store.getResult(key, group) ? 'loading…' : 'nobody yet';
  boardBtn.innerHTML = `🏆 <b>${esc(group)}</b> · ${parBit} · <span class="lead">${lead}</span>`;
}

/** Fetch the board for the leader line; the board sheet reuses the result. */
async function refreshLeader(): Promise<api.BoardData | null> {
  if (!group) return null;
  const data = await api.fetchBoard(key, group);
  if (data) {
    boardCache = data;
    if (data.par != null && (par == null || data.par < par)) par = data.par;
    renderBar();
  }
  return data;
}

function startTimer(): void {
  if (timerId != null) return;
  timerId = window.setInterval(renderHud, 500);
}

function newAttempt(): void {
  game = new Game(key, dealIndex);
  autoOffered = false;
  table.render(game.state);
  renderHud();
  renderSubhead();
  startTimer();
}

// ---------------------------------------------------------------- finishing

async function finishAttempt(): Promise<void> {
  if (!game || !game.outcome) return;
  const run: store.RunResult = {
    won: game.outcome === 'won',
    moves: game.moveCount,
    secs: game.elapsedSecs(),
    undos: game.undos,
    ts: Date.now(),
    solution: game.outcome === 'won' ? game.encoded : undefined,
  };
  const { rec, first } = store.recordRun(key, group, run);
  const initials = await ensureInitials();
  const prevPar = par;
  if (run.won && run.solution && par != null && run.moves < par) {
    par = run.moves;
    parBy = initials;
    renderSubhead();
  }
  void publishRun(rec, run, initials, first, prevPar);
  showResult(rec, run, first);
}

async function publishRun(rec: store.ResultRecord, run: store.RunResult, initials: string, first: boolean, prevPar: number | null) {
  if (group) {
    const res = await api.postResult({ key, index: dealIndex, g: group, player: store.playerId(), initials, run });
    if (res.data?.ok) {
      const cur = store.getResult(key, group) ?? rec;
      store.setResult(key, group, { ...cur, posted: true, pendingBest: false });
      if (typeof res.data.par === 'number') {
        par = res.data.par;
        renderSubhead();
      }
      void refreshLeader();
    }
  } else if (run.won && run.solution && (prevPar == null || run.moves < prevPar)) {
    // Solo wins still improve the shared par for this deal.
    const res = await api.postDeal(key, dealIndex, run.solution, initials);
    if (res.data?.ok && typeof res.data.par === 'number') {
      par = res.data.par;
      parBy = res.data.parBy ?? null;
      renderSubhead();
    }
  }
  void first;
}

function showResult(rec: store.ResultRecord, run: store.RunResult, first: boolean): void {
  const text = resultText({ day, seed, group, run, par, attempt: rec.attempts, first: first ? null : rec.first });
  const title = run.won ? '🎉 You won' : '🏳️ Attempt over';
  const parLine =
    par != null && run.won ? (run.moves <= par ? `<p class="ok">That ties or beats par (${par}).</p>` : `<p class="muted">Par for this deal is ${par}.</p>`) : '';
  showSheet(
    `<h2>${title}</h2>
     <div class="big">${run.moves} moves · ${fmtSecs(run.secs)} · ${run.undos} undo${run.undos === 1 ? '' : 's'}</div>
     ${parLine}
     <p class="muted">${first ? 'This was your first attempt, so it is your official entry.' : `Attempt ${rec.attempts}. Your official entry stays your first attempt; your best is shown beside it.`}</p>
     <pre id="result-text">${esc(text)}</pre>
     <div class="row">
       <button class="btn primary" data-action="copy">Copy result</button>
       <button class="btn" data-action="share">Share…</button>
       ${group ? '<button class="btn" data-action="board">Board</button>' : ''}
       <button class="btn" data-action="again">Play again</button>
     </div>
     <p class="muted" id="result-note"></p>`,
    {
      copy: async () => {
        const r = await copyText(text);
        note(r === 'clipboard' ? 'Copied.' : 'Could not copy — select the text above.');
      },
      share: async () => {
        const r = await shareText('Shared Klondike result', text, dealUrl(day, seed, group));
        note(r === 'clipboard' ? 'Copied to clipboard.' : r === 'failed' ? 'Share cancelled.' : '');
      },
      board: () => void showBoard(),
      again: () => {
        hideSheet();
        newAttempt();
      },
    },
  );
  const note = (s: string) => {
    const el = document.getElementById('result-note');
    if (el) el.textContent = s;
  };
}

function ensureInitials(): Promise<string> {
  const have = store.getInitials();
  if (have) return Promise.resolve(have);
  return promptInitials();
}

function promptInitials(): Promise<string> {
  return new Promise((resolve) => {
    const cur = store.getInitials() ?? '';
    showSheet(
      `<h2>Your initials</h2>
       <p class="muted">Three letters, shown on the board next to your result. Nothing else about you is stored.</p>
       <input type="text" id="initials" maxlength="3" autocomplete="off" autocapitalize="characters" value="${esc(cur)}" />
       <div class="row"><button class="btn primary" data-action="ok">Save</button></div>`,
      {
        ok: () => {
          const v = (document.getElementById('initials') as HTMLInputElement).value.toUpperCase().replace(/[^A-Z]/g, '');
          if (v.length !== 3) return;
          store.setInitials(v);
          hideSheet();
          resolve(v);
        },
      },
    );
    const input = document.getElementById('initials') as HTMLInputElement;
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') (sheet.querySelector('[data-action="ok"]') as HTMLButtonElement).click();
    });
  });
}

// ---------------------------------------------------------------- board & sharing

type SortKey = Parameters<typeof api.renderBoard>[1];
let boardSort: SortKey = 'moves';

async function showBoard(): Promise<void> {
  if (!group) {
    promptGroup();
    return;
  }
  showSheet(`<h2>Board · ${esc(group)}</h2><p><span class="spinner"></span>Loading…</p>`);
  const data = await refreshLeader();
  const mine = store.getResult(key, group);
  let rows: api.BoardRow[] = data?.rows ?? [];
  const myInitials = store.getInitials();
  if (data && mine && myInitials) {
    // Mark our own row (same initials + same official numbers).
    rows = rows.map((r) => ({ ...r, me: r.initials === myInitials && r.moves === mine.first.moves && r.secs === mine.first.secs }));
  }
  if (!data && mine && myInitials) {
    rows = [
      {
        initials: myInitials,
        won: mine.first.won,
        moves: mine.first.moves,
        secs: mine.first.secs,
        undos: mine.first.undos,
        attempts: mine.attempts,
        bestWon: mine.best.won,
        bestMoves: mine.best.moves,
        bestSecs: mine.best.secs,
        ts: mine.first.ts,
        me: true,
      },
    ];
  }
  const render = () => {
    const tbl = api.renderBoard(rows, boardSort, (k) => {
      boardSort = k;
      render();
    });
    const host = document.getElementById('board-host');
    if (host) {
      host.innerHTML = '';
      host.appendChild(tbl);
    }
  };
  showSheet(
    `<h2>Board · ${esc(group)} · ${esc(dealLabel(day, seed))}</h2>
     <p class="muted">${
       data ? `${rows.length} player${rows.length === 1 ? '' : 's'}${data.par != null ? ` · par ${data.par}` : ''}. Tap a column to sort. No single ranking on purpose.` : 'Offline or no server: showing only this device.'
     }</p>
     <div id="board-host"></div>
     <div class="row"><button class="btn primary" data-action="share">✉️ Send the link</button><button class="btn" data-action="gstats">📊 Group stats</button><button class="btn" data-action="close">Close</button></div>`,
    { share: () => void shareLink(), gstats: () => void showGroupStats(), close: hideSheet },
  );
  render();
}

async function shareLink(preferMail = false): Promise<void> {
  const url = dealUrl(day, seed, group);
  const title = `Shared Klondike — ${dealLabel(day, seed)}`;
  const text = `${seed ? 'Klondike challenge deal' : 'Klondike deal'}${group ? ` for the "${group}" board` : ''}: ${day ? fmtDay(day) : `"${seed}"`}. Same cards for everyone; first attempt counts.`;
  const r = await shareText(title, text, url, preferMail);
  if (r === 'clipboard') toast('Link copied to clipboard.');
}

function promptGroup(): void {
  showSheet(
    `<h2>Group board</h2>
     <p class="muted">A group is just a word in the link. Everyone who opens the link with this word is on the same board. Letters, digits and dashes.</p>
     <input type="text" id="group" class="lower" maxlength="24" autocomplete="off" autocapitalize="none" value="${esc(group ?? store.getLastGroup() ?? '')}" placeholder="e.g. hubbards" />
     <div class="row"><button class="btn primary" data-action="ok">Use this group</button>${group ? '<button class="btn" data-action="solo">Play solo</button>' : ''}<button class="btn" data-action="cancel">Cancel</button></div>`,
    {
      ok: () => {
        const v = normalizeGroup((document.getElementById('group') as HTMLInputElement).value);
        if (!v) return;
        switchGroup(v);
      },
      solo: () => switchGroup(null),
      cancel: hideSheet,
    },
  );
  (document.getElementById('group') as HTMLInputElement).addEventListener('keydown', (e) => {
    if (e.key === 'Enter') (sheet.querySelector('[data-action="ok"]') as HTMLButtonElement).click();
  });
}

function switchGroup(g: string | null): void {
  group = g;
  store.setLastGroup(g);
  history.replaceState(null, '', dealUrl(day, seed, group));
  hideSheet();
  renderSubhead();
  if (g) void showBoard();
}

// ---------------------------------------------------------------- history & challenges

interface ArchiveItem {
  key: string;
  day: string | null;
  seed: string | null;
  sortDay: string; // ISO date used for ordering
  server?: api.HistoryItem;
  mine?: store.ResultRecord;
}

function isoFromTs(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d + n);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

/** Merge the group's server history, this device's results and the run of
 *  days since launch into one list, newest first. */
function buildArchive(server: api.HistoryItem[] | null): ArchiveItem[] {
  const items = new Map<string, ArchiveItem>();
  const ensure = (k: string): ArchiveItem | null => {
    const have = items.get(k);
    if (have) return have;
    let it: ArchiveItem;
    if (k.startsWith('day:')) it = { key: k, day: k.slice(4), seed: null, sortDay: k.slice(4) };
    else if (k.startsWith('seed:')) it = { key: k, day: null, seed: k.slice(5), sortDay: '' };
    else return null;
    items.set(k, it);
    return it;
  };
  const today = localToday();
  for (let d = today; d >= LAUNCH_DAY; d = addDays(d, -1)) ensure(dayKey(d));
  for (const h of server ?? []) {
    const it = ensure(h.key);
    if (!it) continue;
    it.server = h;
    if (!it.day) it.sortDay = isoFromTs(h.lastTs);
  }
  for (const { key: k, rec } of store.listResults(group)) {
    const it = ensure(k);
    if (!it) continue;
    it.mine = rec;
    if (!it.day) it.sortDay = isoFromTs(rec.first.ts) > it.sortDay ? isoFromTs(rec.first.ts) : it.sortDay;
  }
  ensure(key)!; // the current deal is always listed
  return Array.from(items.values()).sort((a, b) => b.sortDay.localeCompare(a.sortDay) || (a.day ? -1 : 1));
}

async function showHistory(): Promise<void> {
  const title = group ? `History · ${esc(group)}` : 'History';
  showSheet(`<h2>${title}</h2><p><span class="spinner"></span>Loading…</p>`);
  const data = group ? await api.fetchHistory(group) : null;
  const items = buildArchive(data?.items ?? null);
  const table = document.createElement('table');
  table.className = 'board';
  table.innerHTML = `<thead><tr><th>Deal</th><th>${group ? 'Group' : ''}</th><th>You</th><th>Par</th></tr></thead>`;
  const tbody = document.createElement('tbody');
  for (const it of items) {
    const tr = document.createElement('tr');
    if (it.key === key) tr.className = 'now';
    const label = document.createElement('td');
    label.className = 'lbl';
    const a = document.createElement('a');
    a.href = dealUrl(it.day, it.seed, group);
    a.textContent = it.key === key ? `${dealLabel(it.day, it.seed)} (open)` : dealLabel(it.day, it.seed);
    label.appendChild(a);
    tr.appendChild(label);
    const grp = document.createElement('td');
    if (it.server) {
      const s = it.server;
      const best = s.bestMoves != null ? ` · best ${s.bestMoves}${s.bestBy ? ` ${s.bestBy}` : ''}` : '';
      grp.textContent = `${s.players} played, ${s.won} won${best}`;
    } else grp.textContent = group ? '–' : '';
    tr.appendChild(grp);
    const me = document.createElement('td');
    if (it.mine) {
      const f = it.mine.first;
      me.textContent = `${f.won ? '✅' : '❌'} ${f.moves}` + (it.mine.attempts > 1 && it.mine.best.won && (!f.won || it.mine.best.moves < f.moves) ? ` · best ${it.mine.best.moves}` : '');
      me.className = f.won ? 'ok' : 'bad';
    } else me.textContent = '–';
    tr.appendChild(me);
    const parTd = document.createElement('td');
    const p = it.server?.par ?? (it.key === key ? par : store.getDeal(it.key)?.par ?? null);
    parTd.textContent = p != null ? String(p) : '–';
    tr.appendChild(parTd);
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  const played = items.filter((i) => i.server || i.mine).length;
  showSheet(
    `<h2>${title}</h2>
     <p class="muted">${
       group
         ? data
           ? `Every deal this group has played, plus every day since launch. ${played} with results. Tap a deal to play or replay it; a first attempt on an old deal is still your official entry for that day.`
           : 'Offline or no server: showing only this device and the calendar.'
         : 'No group: showing this device only. Join a group to see what others have played.'
     }</p>
     <div id="archive-host"></div>
     <form class="row" id="any-day"><input type="date" id="pick-day" min="2000-01-01" max="${localToday()}" value="${day ?? localToday()}" /><button class="btn" type="submit">Open that day</button></form>
     <div class="row"><button class="btn primary" data-action="challenge">🎲 New challenge deal</button><button class="btn" data-action="stats">⏱️ Your stats</button><button class="btn" data-action="close">Close</button></div>`,
    { challenge: () => showChallenge(), stats: () => showStatsGate(), close: hideSheet },
  );
  document.getElementById('archive-host')!.appendChild(table);
  document.getElementById('any-day')!.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = validDay((document.getElementById('pick-day') as HTMLInputElement).value);
    if (v) location.href = dealUrl(v, null, group);
  });
}

// ---------------------------------------------------------------- personal stats (device only)

function fmtLong(secs: number): string {
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  return h ? `${h}h ${m}m` : m ? `${m}m ${s}s` : `${s}s`;
}

/** "Do you really want to look?" gate, then the totals. Nothing here
 *  leaves the device; it is computed from the results stored locally. */
function showStatsGate(): void {
  showSheet(
    `<h2>Your stats</h2>
     <p>This adds up every attempt recorded on this device, time included. Some people would rather not know.</p>
     <p class="muted">Computed locally from your own results; nothing is sent anywhere.</p>
     <div class="row"><button class="btn primary" data-action="yes">Show me</button><button class="btn" data-action="no">I'd rather not</button></div>`,
    { yes: () => showStats(), no: hideSheet },
  );
}

function showStats(): void {
  const all = store.listAllResults();
  let deals = 0, attempts = 0, wins = 0, secs = 0, moves = 0, undos = 0, exact = true;
  let bestWin: { moves: number; secs: number; key: string } | null = null;
  const dayWins = new Set<string>();
  for (const { key: k, rec } of all) {
    deals++;
    attempts += rec.attempts;
    const t = store.totals(rec);
    wins += t.wins;
    secs += t.secs;
    moves += t.moves;
    undos += t.undos;
    exact = exact && t.exact;
    if (rec.best.won && (!bestWin || rec.best.moves < bestWin.moves || (rec.best.moves === bestWin.moves && rec.best.secs < bestWin.secs))) {
      bestWin = { moves: rec.best.moves, secs: rec.best.secs, key: k };
    }
    if (rec.best.won && k.startsWith('day:')) dayWins.add(k.slice(4));
  }
  // Longest run of consecutive calendar days with a win.
  let streak = 0;
  for (const d of dayWins) {
    if (dayWins.has(addDays(d, -1))) continue;
    let n = 1;
    while (dayWins.has(addDays(d, n))) n++;
    streak = Math.max(streak, n);
  }
  const labelFor = (k: string) => (k.startsWith('day:') ? fmtDay(k.slice(4)) : `deal "${k.slice(5)}"`);
  const row = (k: string, v: string) => `<tr><td class="lbl">${k}</td><td>${v}</td></tr>`;
  const pct = attempts ? Math.round((wins / attempts) * 100) : 0;
  showSheet(
    `<h2>Your stats</h2>
     <p class="muted">Everything recorded on this device${exact ? '' : ', with early records reconstructed from first and best attempts'}. Abandoned attempts are not counted.</p>
     <table class="board"><tbody>
       ${row('Deals played', String(deals))}
       ${row('Attempts', String(attempts))}
       ${row('Wins', `${wins} (${pct}%)`)}
       ${row('Time spent', `<b>${fmtLong(secs)}</b>`)}
       ${row('Average attempt', attempts ? fmtSecs(Math.round(secs / attempts)) : '–')}
       ${row('Cards moved', String(moves))}
       ${row('Undos', String(undos))}
       ${row('Best win', bestWin ? `${bestWin.moves} moves · ${fmtSecs(bestWin.secs)} · ${esc(labelFor(bestWin.key))}` : '–')}
       ${row('Longest daily win streak', streak ? `${streak} day${streak === 1 ? '' : 's'}` : '–')}
     </tbody></table>
     <div class="row"><button class="btn" data-action="history">🗓️ History</button>${group ? '<button class="btn" data-action="gstats">📊 Group stats</button>' : ''}<button class="btn" data-action="close">Close</button></div>`,
    { history: () => void showHistory(), gstats: () => void showGroupStats(), close: hideSheet },
  );
}

// ---------------------------------------------------------------- group stats (unlocked by a win)

/** Has this device won any attempt on any deal of this group? */
function hasWonInGroup(g: string): boolean {
  return store.listResults(g).some(({ rec }) => rec.best.won || rec.first.won);
}

async function showGroupStats(): Promise<void> {
  if (!group) {
    promptGroup();
    return;
  }
  if (!hasWonInGroup(group)) {
    showSheet(
      `<h2>Group stats · ${esc(group)}</h2>
       <p>🔒 Everyone's totals on this board unlock once you have won a deal here. Any attempt counts, on any day or challenge deal.</p>
       <div class="row"><button class="btn primary" data-action="history">🗓️ Pick a deal</button><button class="btn" data-action="close">Close</button></div>`,
      { history: () => void showHistory(), close: hideSheet },
    );
    return;
  }
  showSheet(`<h2>Group stats · ${esc(group)}</h2><p><span class="spinner"></span>Loading…</p>`);
  const data = await api.fetchGroupStats(group);
  if (!data) {
    showSheet(
      `<h2>Group stats · ${esc(group)}</h2><p class="muted">Offline or no server; try again later.</p>
       <div class="row"><button class="btn" data-action="close">Close</button></div>`,
      { close: hideSheet },
    );
    return;
  }
  const me = store.getInitials();
  const table = document.createElement('table');
  table.className = 'board';
  table.innerHTML = '<thead><tr><th>Who</th><th>Deals</th><th>Wins</th><th>Tries</th><th>Time</th><th>Best</th></tr></thead>';
  const tbody = document.createElement('tbody');
  for (const r of data.rows) {
    const tr = document.createElement('tr');
    if (me && r.initials === me) tr.className = 'me';
    const pct = r.deals ? Math.round((r.wins / r.deals) * 100) : 0;
    const cells = [
      r.initials,
      String(r.deals),
      `${r.wins} (${pct}%)`,
      String(r.attempts),
      fmtLong(r.secs),
      r.bestMoves != null ? `${r.bestMoves} · ${fmtSecs(r.bestSecs ?? 0)}` : '–',
    ];
    cells.forEach((text, i) => {
      const td = document.createElement('td');
      td.textContent = text;
      if (i === 0) td.className = 'lbl';
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  showSheet(
    `<h2>Group stats · ${esc(group)}</h2>
     <p class="muted">${data.rows.length} player${data.rows.length === 1 ? '' : 's'} over ${data.deals} deal${data.deals === 1 ? '' : 's'}. Wins and time count official first attempts; Best is the fewest-move win on any attempt. Unlocked because you have won here.</p>
     <div id="gstats-host"></div>
     <div class="row"><button class="btn" data-action="mine">⏱️ Your stats</button><button class="btn" data-action="close">Close</button></div>`,
    { mine: () => showStatsGate(), close: hideSheet },
  );
  document.getElementById('gstats-host')!.appendChild(table);
}

function showChallenge(word = randomSeedWord()): void {
  const render = (w: string) => {
    showSheet(
      `<h2>Challenge deal</h2>
       <p class="muted">A seed word picks a fixed deal that anyone can play any time, ${group ? `on the <b>${esc(group)}</b> board` : 'solo'}. Send the link and the same cards come up for everyone. The first person to open it checks that it can be won.</p>
       <div class="seedword">${esc(w)}</div>
       <pre>${esc(dealUrl(null, w, group))}</pre>
       <div class="row">
         <button class="btn primary" data-action="play">Play it now</button>
         <button class="btn" data-action="send">✉️ Send the link</button>
         <button class="btn" data-action="copy">Copy link</button>
         <button class="btn" data-action="another">Another word</button>
         <button class="btn" data-action="close">Close</button>
       </div>
       <p class="muted" id="challenge-note"></p>`,
      {
        play: () => {
          location.href = dealUrl(null, w, group);
        },
        send: async () => {
          const r = await shareText(
            `Shared Klondike — challenge "${w}"`,
            `A Klondike challenge deal${group ? ` for the "${group}" board` : ''}: "${w}". Same cards for everyone; first attempt counts.`,
            dealUrl(null, w, group),
          );
          const el = document.getElementById('challenge-note');
          if (el) el.textContent = r === 'clipboard' ? 'Copied to clipboard.' : r === 'failed' ? 'Share cancelled.' : '';
        },
        copy: async () => {
          const r = await copyText(dealUrl(null, w, group));
          const el = document.getElementById('challenge-note');
          if (el) el.textContent = r === 'clipboard' ? 'Copied.' : 'Could not copy — select the link above.';
        },
        another: () => render(randomSeedWord()),
        close: hideSheet,
      },
    );
  };
  render(word);
}

function showAbout(): void {
  fetch('/build.json', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)
    .then((b: { builtAt?: string; commit?: string } | null) => {
      const el = document.getElementById('build-info');
      if (el && b) el.textContent = `Build ${b.commit || '?'} · ${b.builtAt?.slice(0, 16).replace('T', ' ') ?? ''}`;
    });
  showSheet(
    `<h2>About</h2>
     <p>Draw-one Klondike, unlimited passes through the stock. One deal per calendar day; the link pins the day and the group, so everyone on it plays the same cards.</p>
     <p><b>Moves:</b> every card action is one move and every flip from the stock is one move, as in Windows Solitaire. Undo takes the move back but is counted separately.</p>
     <p><b>Par</b> is the fewest moves a solver found for this deal, checked on your device or fetched from the shared record. Beat it with a real game and your initials go on it.</p>
     <p><b>Replays</b> are unlimited. Your first attempt is your official entry; your best winning replay is shown beside it. A loss is never a best.</p>
     <p><b>History</b> lists every day since launch and every challenge deal your group has played, so you can go back to an old one; a first attempt on an old deal is still your official entry for it. <b>Challenge deals</b> are seed words in the link: fixed deals anyone can play at any time.</p>
     <p><b>Privacy:</b> no accounts, cookies, analytics or third-party code. When you post to a board, the server stores your three initials, won/lost, moves, seconds, undo count, a random per-device id (so your replays update one row) and the move list of a winning game (to verify par). Nothing else. Anyone with the group word can see the board, the list of deals the group has played, and each player's totals across those deals (by initials). Everything also works offline with a device-only board.</p>
     <p class="muted" id="build-info"></p>
     <div class="row"><button class="btn" data-action="close">Close</button></div>`,
    { close: hideSheet },
  );
}

let toastId: number | null = null;
function toast(msg: string): void {
  subhead.dataset.prev = subhead.innerHTML;
  subhead.textContent = msg;
  if (toastId) clearTimeout(toastId);
  toastId = window.setTimeout(() => renderSubhead(), 2500);
}

// ---------------------------------------------------------------- menu & wiring

function setMenu(open: boolean): void {
  menu.hidden = !open;
  menuBtn.setAttribute('aria-expanded', String(open));
}
menuBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  setMenu(menu.hidden);
});
// Tap anywhere else, or Escape, closes the menu.
document.addEventListener('pointerdown', (e) => {
  if (!menu.hidden && !menu.contains(e.target as Node) && e.target !== menuBtn) setMenu(false);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !menu.hidden) setMenu(false);
});
menu.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-action]');
  if (!btn) return;
  setMenu(false);
  switch (btn.dataset.action) {
    case 'share-link':
      void shareLink();
      break;
    case 'board':
      void showBoard();
      break;
    case 'history':
      void showHistory();
      break;
    case 'challenge':
      showChallenge();
      break;
    case 'stats':
      showStatsGate();
      break;
    case 'group-stats':
      void showGroupStats();
      break;
    case 'group':
      promptGroup();
      break;
    case 'restart':
      confirmSheet('Start a new attempt?', 'The current attempt is abandoned and not recorded.', () => newAttempt());
      break;
    case 'giveup':
      if (game && !game.outcome && game.started) {
        confirmSheet('Give up this attempt?', 'It is recorded as a loss with your moves and time so far.', () => {
          game!.giveUp();
          void finishAttempt();
        });
      }
      break;
    case 'initials':
      void promptInitials();
      break;
    case 'about':
      showAbout();
      break;
  }
});
function confirmSheet(title: string, body: string, yes: () => void): void {
  showSheet(
    `<h2>${esc(title)}</h2><p>${esc(body)}</p>
     <div class="row"><button class="btn primary" data-action="yes">Yes</button><button class="btn" data-action="no">No</button></div>`,
    {
      yes: () => {
        hideSheet();
        yes();
      },
      no: hideSheet,
    },
  );
}

boardBtn.addEventListener('click', () => void showBoard());
giveupBtn.addEventListener('click', () => {
  if (game && !game.outcome && game.started) {
    confirmSheet('Give up this attempt?', 'It is recorded as a loss with your moves and time so far.', () => {
      game!.giveUp();
      void finishAttempt();
    });
  }
});
undoBtn.addEventListener('click', () => {
  if (game?.undo()) {
    table.renderAnimated(game.state);
    renderHud();
  }
});
/** A sheet can be dismissed unless it is busy or waiting for initials. */
function sheetDismissible(): boolean {
  return !overlay.hidden && !sheet.querySelector('.spinner') && !sheet.querySelector('#initials');
}
overlay.addEventListener('click', (e) => {
  if (e.target === overlay && sheetDismissible()) hideSheet();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && sheetDismissible()) {
    e.preventDefault();
    hideSheet();
  }
});
document.addEventListener('visibilitychange', () => {
  if (!game) return;
  if (document.hidden) game.pause();
  else {
    game.resume();
    void refreshLeader();
  }
  if (!document.hidden && updateReady && !game.started) location.reload();
});
document.addEventListener('keydown', (e) => {
  if (!game || !overlay.hidden) return;
  if ((e.metaKey || e.ctrlKey) && e.key === 'z') {
    e.preventDefault();
    undoBtn.click();
  } else if (e.key === ' ' || e.key === 'Enter') {
    e.preventDefault();
    const m = smartMove(game.state, { kind: 'stock' });
    if (m && game.play(m)) afterMove();
  } else if (import.meta.env.DEV && e.key === 'S' && e.shiftKey) {
    // Dev only: replay the stored par solution so the win path can be tested.
    const sol = store.getDeal(key)?.solution;
    if (!sol || game.started) return;
    const moves = decodeMoves(sol);
    let i = 0;
    const step = () => {
      if (!game || i >= moves.length || game.outcome) return;
      game.play(moves[i++]);
      table.renderAnimated(game.state);
      renderHud();
      if (game.outcome === 'won') void finishAttempt();
      else setTimeout(step, FLY_MS * 0.6);
    };
    step();
  }
});

registerServiceWorker(() => {
  updateReady = true;
  if (game && !game.started) location.reload();
});

// ---------------------------------------------------------------- boot

async function boot(): Promise<void> {
  await resolveDeal();
  newAttempt();
  requestAnimationFrame(() => table.measure());
  void refreshLeader();
  // Retry an unposted official result (we may have been offline).
  const rec = store.getResult(key, group);
  const initials = store.getInitials();
  if (rec && group && initials && (!rec.posted || rec.pendingBest)) {
    void api.postResult({ key, index: dealIndex, g: group, player: store.playerId(), initials, run: rec.posted ? rec.best : rec.first }).then((res) => {
      if (res.data?.ok) store.setResult(key, group!, { ...rec, posted: true, pendingBest: false });
    });
  }
}
void boot();
