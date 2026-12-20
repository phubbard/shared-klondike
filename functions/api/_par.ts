import { replay } from '../../shared/engine.ts';
import { isInitials, isProfane } from './_lib.ts';
import type { D1Database } from './_lib.ts';

export type ParOutcome =
  | { ok: true; index: number; par: number; parBy: string | null; parSource: string; improved: boolean }
  | { ok: false; status: number; error: string; index?: number };

interface DealRow {
  idx: number;
  par: number | null;
  par_by: string | null;
  par_source: string | null;
}

/** Initials usable as a par credit, or null. */
export function cleanBy(by: unknown): string | null {
  if (typeof by !== 'string') return null;
  const u = by.toUpperCase();
  return isInitials(u) && !isProfane(u) ? u : null;
}

/**
 * Verify a winning move list by replay and create/lower the deal's par.
 * Shared by POST /api/deal and POST /api/board.
 */
export async function applyPar(
  db: D1Database,
  key: string,
  index: number,
  solution: string,
  by: unknown,
): Promise<ParOutcome> {
  const r = replay(key, index, solution);
  if (!r.ok || !r.won) {
    return { ok: false, status: 422, error: r.error ?? (r.ok ? 'solution does not win' : 'invalid solution') };
  }
  const who = cleanBy(by);
  const source = who ? 'player' : 'solver';
  const now = Date.now();
  const row = await db
    .prepare('SELECT idx, par, par_by, par_source FROM deals WHERE key = ?')
    .bind(key)
    .first<DealRow>();

  if (!row) {
    await db
      .prepare(
        `INSERT INTO deals (key, idx, par, par_by, par_source, solution, created_ts, updated_ts)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(key) DO NOTHING`,
      )
      .bind(key, index, r.moves, who, source, solution, now, now)
      .run();
    // A concurrent writer may have won the insert; re-read and fall through to the compare path.
    const again = await db
      .prepare('SELECT idx, par, par_by, par_source FROM deals WHERE key = ?')
      .bind(key)
      .first<DealRow>();
    if (!again) return { ok: false, status: 500, error: 'deal row missing' };
    if (again.idx !== index) {
      return { ok: false, status: 409, error: 'deal index differs from stored index', index: again.idx };
    }
    const inserted = again.par === r.moves && again.par_by === who && again.par_source === source;
    if (inserted || again.par === null || r.moves >= again.par) {
      return {
        ok: true, index, par: again.par ?? r.moves, parBy: again.par_by, parSource: again.par_source ?? source,
        improved: inserted,
      };
    }
    return lower(db, key, index, r.moves, solution, who, source, now);
  }

  if (row.idx !== index) {
    return { ok: false, status: 409, error: 'deal index differs from stored index', index: row.idx };
  }
  if (row.par === null || r.moves < row.par) {
    return lower(db, key, index, r.moves, solution, who, source, now);
  }
  return { ok: true, index, par: row.par, parBy: row.par_by, parSource: row.par_source ?? 'solver', improved: false };
}

async function lower(
  db: D1Database,
  key: string,
  index: number,
  moves: number,
  solution: string,
  who: string | null,
  source: string,
  now: number,
): Promise<ParOutcome> {
  // Conditional so a concurrent better par is never overwritten.
  const res = await db
    .prepare(
      `UPDATE deals SET par = ?, solution = ?, par_by = ?, par_source = ?, updated_ts = ?
       WHERE key = ? AND (par IS NULL OR par > ?)`,
    )
    .bind(moves, solution, who, source, now, key, moves)
    .run();
  const changed = (res.meta?.changes ?? 0) > 0;
  const cur = await db
    .prepare('SELECT par, par_by, par_source FROM deals WHERE key = ?')
    .bind(key)
    .first<{ par: number | null; par_by: string | null; par_source: string | null }>();
  return {
    ok: true,
    index,
    par: cur?.par ?? moves,
    parBy: cur?.par_by ?? null,
    parSource: cur?.par_source ?? source,
    improved: changed,
  };
}
