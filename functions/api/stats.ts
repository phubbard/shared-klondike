import { isGroup, json } from './_lib.ts';
import type { PagesContext } from './_lib.ts';

/**
 * GET /api/stats?g=hubbards
 * Per-person totals across every deal the group has played: one row per
 * device, shown by its latest initials. Sums only the fields players chose
 * to post (official attempt numbers, attempt count, best win). The random
 * device id is used for grouping and never returned.
 */

interface StatsRow {
  initials: string;
  deals: number;
  wins: number;
  attempts: number;
  secs: number;
  moves: number;
  undos: number;
  best_moves: number | null;
  best_secs: number | null;
  last_ts: number;
}

export async function onRequestGet({ request, env }: PagesContext): Promise<Response> {
  const g = new URL(request.url).searchParams.get('g') ?? '';
  if (!isGroup(g)) return json({ error: 'bad group' }, 400);
  if (!env.DB) return json({ error: 'database not configured' }, 503);
  const { results } = await env.DB
    .prepare(
      `SELECT MAX(initials) AS initials,
              COUNT(*) AS deals,
              SUM(won) AS wins,
              SUM(attempts) AS attempts,
              SUM(secs) AS secs,
              SUM(moves) AS moves,
              SUM(undos) AS undos,
              MIN(CASE WHEN best_won = 1 THEN best_moves END) AS best_moves,
              MIN(CASE WHEN best_won = 1 THEN best_secs END) AS best_secs,
              MAX(ts) AS last_ts
       FROM results
       WHERE grp = ?
       GROUP BY player
       ORDER BY wins DESC, deals DESC, secs ASC
       LIMIT 200`,
    )
    .bind(g)
    .all<StatsRow>();
  const dealCount = await env.DB.prepare('SELECT COUNT(DISTINCT key) AS n FROM results WHERE grp = ?').bind(g).first<{ n: number }>();
  return json({
    group: g,
    deals: dealCount?.n ?? 0,
    rows: results.map((r) => ({
      initials: r.initials,
      deals: r.deals,
      wins: r.wins,
      attempts: r.attempts,
      secs: r.secs,
      moves: r.moves,
      undos: r.undos,
      bestMoves: r.best_moves,
      bestSecs: r.best_secs,
      lastTs: r.last_ts,
    })),
  });
}

export async function onRequest(): Promise<Response> {
  return json({ error: 'method not allowed' }, 405);
}
