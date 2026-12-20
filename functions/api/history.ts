import { isGroup, json } from './_lib.ts';
import type { PagesContext } from './_lib.ts';

/**
 * GET /api/history?g=hubbards
 * Every deal the group has at least one result for, newest activity first.
 * Reads only aggregates of fields the players already chose to post.
 */

interface HistoryRow {
  key: string;
  players: number;
  won: number;
  best_moves: number | null;
  best_by: string | null;
  last_ts: number;
  par: number | null;
}

export async function onRequestGet({ request, env }: PagesContext): Promise<Response> {
  const g = new URL(request.url).searchParams.get('g') ?? '';
  if (!isGroup(g)) return json({ error: 'bad group' }, 400);
  if (!env.DB) return json({ error: 'database not configured' }, 503);
  const { results } = await env.DB
    .prepare(
      `SELECT r.key AS key,
              COUNT(*) AS players,
              SUM(r.won) AS won,
              MIN(CASE WHEN r.best_won = 1 THEN r.best_moves END) AS best_moves,
              (SELECT r2.initials FROM results r2
                 WHERE r2.key = r.key AND r2.grp = r.grp AND r2.best_won = 1
                 ORDER BY r2.best_moves ASC, r2.best_secs ASC LIMIT 1) AS best_by,
              MAX(r.ts) AS last_ts,
              d.par AS par
       FROM results r LEFT JOIN deals d ON d.key = r.key
       WHERE r.grp = ?
       GROUP BY r.key
       ORDER BY last_ts DESC
       LIMIT 200`,
    )
    .bind(g)
    .all<HistoryRow>();
  return json({
    group: g,
    items: results.map((r) => ({
      key: r.key,
      players: r.players,
      won: r.won,
      bestMoves: r.best_moves,
      bestBy: r.best_by,
      lastTs: r.last_ts,
      par: r.par,
    })),
  });
}

export async function onRequest(): Promise<Response> {
  return json({ error: 'method not allowed' }, 405);
}
