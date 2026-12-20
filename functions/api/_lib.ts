/**
 * Shared helpers for the Pages Functions. Files prefixed with `_` are not
 * routes, so this module is import-only.
 */

// ---- Minimal Cloudflare bindings (we don't vendor @cloudflare/workers-types) ----

export interface D1Result<T = unknown> {
  results: T[];
  success: boolean;
  meta?: { changes?: number };
}

export interface D1PreparedStatement {
  bind(...vals: unknown[]): D1PreparedStatement;
  first<T = unknown>(col?: string): Promise<T | null>;
  run(): Promise<D1Result>;
  all<T = unknown>(): Promise<D1Result<T>>;
}

export interface D1Database {
  prepare(sql: string): D1PreparedStatement;
}

export interface Env {
  DB?: D1Database;
}

export interface PagesContext {
  request: Request;
  env: Env;
}

// ---- JSON response ----

export function json(payload: unknown, status = 200, cacheSec = 0): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cacheSec > 0 ? `public, max-age=${cacheSec}` : 'no-store',
    },
  });
}

// ---- Validation ----

export const PROFANITY = new Set([
  'ASS', 'FAG', 'FUK', 'FUC', 'FCK', 'FUX', 'CUM', 'CNT', 'TWT', 'DIK', 'DIC',
  'COK', 'JIZ', 'TIT', 'SEX', 'NIG', 'NGR', 'NGA', 'KKK', 'KYS', 'POO', 'PIS',
  'HOE', 'STD', 'WAB', 'SPC',
]);

export function isProfane(initials: string): boolean {
  return PROFANITY.has(initials.toUpperCase());
}

export function isGroup(s: unknown): s is string {
  return typeof s === 'string' && /^[a-z0-9-]{2,24}$/.test(s);
}

export function isPlayer(s: unknown): s is string {
  return typeof s === 'string' && /^[a-f0-9]{16}$/.test(s);
}

export function isInitials(s: unknown): s is string {
  return typeof s === 'string' && /^[A-Z]{3}$/.test(s);
}

/** The value if it is a finite integer within [min, max], else null. */
export function clampInt(v: unknown, min: number, max: number): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v) || !Number.isInteger(v)) return null;
  return v >= min && v <= max ? v : null;
}

/** Parse a JSON body no larger than maxBytes; null if missing, oversize or invalid. */
export async function readJson(request: Request, maxBytes: number): Promise<unknown | null> {
  let text: string;
  try {
    text = await request.text();
  } catch {
    return null;
  }
  if (new TextEncoder().encode(text).length > maxBytes) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function bodyTooLarge(request: Request, maxBytes: number): boolean {
  const len = Number(request.headers.get('content-length'));
  return Number.isFinite(len) && len > maxBytes;
}
