import { isDealKey } from '../../shared/engine.ts';
import { bodyTooLarge, clampInt, isGroup, isInitials, isPlayer, isProfane, json, readJson } from './_lib.ts';
import type { PagesContext } from './_lib.ts';
import { applyPar } from './_par.ts';

const MAX_BODY = 8 * 1024;

interface ResultRow {
  initials: string;
  won: number;
  moves: number;
  secs: number;
  undos: number;
  attempts: number;
  best_won: number;
  best_moves: number;
  best_secs: number;
  ts: number;
}

export async function onRequestGet({ request, env }: PagesContext): Promise<Response> {
  const q = new URL(request.url).searchParams;
  const key = q.get('key') ?? '';
  const g = q.get('g') ?? '';
  if (!isDealKey(key)) return json({ error: 'bad key' }, 400);
  if (!isGroup(g)) return json({ error: 'bad group' }, 400);
  if (!env.DB) return json({ error: 'database not configured' }, 503);
  const deal = await env.DB.prepare('SELECT par FROM deals WHERE key = ?').bind(key).first<{ par: number | null }>();
  const { results } = await env.DB
    .prepare(
      `SELECT initials, won, moves, secs, undos, attempts, best_won, best_moves, best_secs, ts
       FROM results WHERE key = ? AND grp = ? ORDER BY ts ASC LIMIT 500`,
    )
    .bind(key, g)
    .all<ResultRow>();
  return json({
    key,
    group: g,
    par: deal?.par ?? null,
    rows: results.map((r) => ({
      initials: r.initials,
      won: !!r.won,
      moves: r.moves,
      secs: r.secs,
      undos: r.undos,
      attempts: r.attempts,
      bestWon: !!r.best_won,
      bestMoves: r.best_moves,
      bestSecs: r.best_secs,
      ts: r.ts,
    })),
  });
}

export async function onRequestPost({ request, env }: PagesContext): Promise<Response> {
  if (bodyTooLarge(request, MAX_BODY)) return json({ error: 'body too large' }, 413);
  if (!env.DB) return json({ error: 'database not configured' }, 503);
  const raw = await request.text().catch(() => null);
  if (raw === null) return json({ error: 'bad body' }, 400);
  if (new TextEncoder().encode(raw).length > MAX_BODY) return json({ error: 'body too large' }, 413);
  let body: Record<string, unknown>;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not object');
    body = parsed as Record<string, unknown>;
  } catch {
    return json({ error: 'bad body' }, 400);
  }

  const { key, g, player, initials, won, solution } = body;
  if (typeof key !== 'string' || !isDealKey(key)) return json({ error: 'bad key' }, 400);
  if (!isGroup(g)) return json({ error: 'bad group' }, 400);
  if (!isPlayer(player)) return json({ error: 'bad player' }, 400);
  if (!isInitials(initials) || isProfane(initials)) return json({ error: 'bad initials' }, 400);
  if (typeof won !== 'boolean') return json({ error: 'bad won' }, 400);
  const moves = clampInt(body.moves, 0, 5000);
  const secs = clampInt(body.secs, 0, 86400);
  const undos = clampInt(body.undos, 0, 5000);
  if (moves === null) return json({ error: 'bad moves' }, 400);
  if (secs === null) return json({ error: 'bad secs' }, 400);
  if (undos === null) return json({ error: 'bad undos' }, 400);
  if (won && moves < 52) return json({ error: 'too few moves for a win' }, 400);
  const wonInt = won ? 1 : 0;
  const db = env.DB;

  const existing = await db
    .prepare('SELECT attempts FROM results WHERE key = ? AND grp = ? AND player = ?')
    .bind(key, g, player)
    .first<{ attempts: number }>();

  // Atomic upsert: official columns are written only on first insert; later
  // posts bump attempts, refresh initials, and replace best_* only if better.
  await db
    .prepare(
      `INSERT INTO results (key, grp, player, initials, won, moves, secs, undos, attempts, best_won, best_moves, best_secs, ts)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 1, ?5, ?6, ?7, ?9)
       ON CONFLICT(key, grp, player) DO UPDATE SET
         initials = excluded.initials,
         attempts = results.attempts + 1,
         best_won = CASE WHEN excluded.best_won > results.best_won
           OR (excluded.best_won = results.best_won AND (excluded.best_moves < results.best_moves
             OR (excluded.best_moves = results.best_moves AND excluded.best_secs < results.best_secs)))
           THEN excluded.best_won ELSE results.best_won END,
         best_moves = CASE WHEN excluded.best_won > results.best_won
           OR (excluded.best_won = results.best_won AND (excluded.best_moves < results.best_moves
             OR (excluded.best_moves = results.best_moves AND excluded.best_secs < results.best_secs)))
           THEN excluded.best_moves ELSE results.best_moves END,
         best_secs = CASE WHEN excluded.best_won > results.best_won
           OR (excluded.best_won = results.best_won AND (excluded.best_moves < results.best_moves
             OR (excluded.best_moves = results.best_moves AND excluded.best_secs < results.best_secs)))
           THEN excluded.best_secs ELSE results.best_secs END`,
    )
    .bind(key, g, player, initials, wonInt, moves, secs, undos, Date.now())
    .run();

  const after = await db
    .prepare('SELECT attempts FROM results WHERE key = ? AND grp = ? AND player = ?')
    .bind(key, g, player)
    .first<{ attempts: number }>();

  // Par path: only for winning runs that carry a solution. Failures here never fail the post.
  let par: number | null = null;
  if (won && typeof solution === 'string' && solution.length <= 8000) {
    let idx = clampInt(body.index, 0, 9);
    if (idx === null) {
      const d = await db.prepare('SELECT idx FROM deals WHERE key = ?').bind(key).first<{ idx: number }>();
      idx = d ? d.idx : null;
    }
    if (idx !== null) {
      const out = await applyPar(db, key, idx, solution, initials);
      if (out.ok) par = out.par;
    }
  }
  if (par === null) {
    const d = await db.prepare('SELECT par FROM deals WHERE key = ?').bind(key).first<{ par: number | null }>();
    par = d?.par ?? null;
  }

  return json({ ok: true, first: !existing, attempts: after?.attempts ?? (existing ? existing.attempts + 1 : 1), par });
}

export async function onRequest(): Promise<Response> {
  return json({ error: 'method not allowed' }, 405);
}
