import { isDealKey } from '../../shared/engine.ts';
import { bodyTooLarge, clampInt, json, readJson } from './_lib.ts';
import type { PagesContext } from './_lib.ts';
import { applyPar } from './_par.ts';

const MAX_BODY = 16 * 1024;

interface DealRow {
  idx: number;
  par: number | null;
  par_by: string | null;
  par_source: string | null;
}

export async function onRequestGet({ request, env }: PagesContext): Promise<Response> {
  const key = new URL(request.url).searchParams.get('key') ?? '';
  if (!isDealKey(key)) return json({ error: 'bad key' }, 400);
  if (!env.DB) return json({ error: 'database not configured' }, 503);
  const row = await env.DB
    .prepare('SELECT idx, par, par_by, par_source FROM deals WHERE key = ?')
    .bind(key)
    .first<DealRow>();
  if (!row) return json({ known: false });
  return json({ known: true, key, index: row.idx, par: row.par, parBy: row.par_by, parSource: row.par_source });
}

export async function onRequestPost({ request, env }: PagesContext): Promise<Response> {
  if (bodyTooLarge(request, MAX_BODY)) return json({ error: 'body too large' }, 413);
  if (!env.DB) return json({ error: 'database not configured' }, 503);
  const body = (await readJson(request, MAX_BODY)) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object') return json({ error: 'bad body' }, 400);
  const { key, solution, by } = body;
  if (typeof key !== 'string' || !isDealKey(key)) return json({ error: 'bad key' }, 400);
  const index = clampInt(body.index, 0, 9);
  if (index === null) return json({ error: 'bad index' }, 400);
  if (typeof solution !== 'string' || solution.length > 8000) return json({ error: 'bad solution' }, 400);

  const out = await applyPar(env.DB, key, index, solution, by);
  if (!out.ok) {
    return json(out.index !== undefined ? { error: out.error, index: out.index } : { error: out.error }, out.status);
  }
  return json({ ok: true, index: out.index, par: out.par, parBy: out.parBy, parSource: out.parSource, improved: out.improved });
}

export async function onRequest(): Promise<Response> {
  return json({ error: 'method not allowed' }, 405);
}
