/** localStorage persistence. Keys are prefixed `sk.`; nothing identifying is
 *  stored beyond a random per-device player id. */

export interface RunResult {
  won: boolean;
  moves: number;
  secs: number;
  undos: number;
  ts: number;
  solution?: string; // encoded move list, wins only
}

export interface DealRecord {
  key: string;
  index: number;
  par: number | null;
  parBy?: string | null;
  parSource?: 'solver' | 'player' | null;
  solution?: string | null; // our solver's solution, kept until posted
  posted?: boolean;
}

export interface ResultRecord {
  first: RunResult;
  best: RunResult;
  attempts: number;
  posted: boolean; // official row reached the server
  pendingBest?: boolean; // best changed since last successful post
}

function get<T>(k: string): T | null {
  try {
    const v = localStorage.getItem(k);
    return v ? (JSON.parse(v) as T) : null;
  } catch {
    return null;
  }
}
function set(k: string, v: unknown): void {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {
    /* quota / private mode */
  }
}

export function playerId(): string {
  let id = get<string>('sk.player');
  if (!id || !/^[a-f0-9]{16}$/.test(id)) {
    const b = crypto.getRandomValues(new Uint8Array(8));
    id = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
    set('sk.player', id);
  }
  return id;
}

export function getInitials(): string | null {
  const v = get<string>('sk.initials');
  return v && /^[A-Z]{3}$/.test(v) ? v : null;
}
export function setInitials(v: string): void {
  set('sk.initials', v);
}

export function getDeal(key: string): DealRecord | null {
  return get<DealRecord>(`sk.deal.${key}`);
}
export function setDeal(rec: DealRecord): void {
  set(`sk.deal.${rec.key}`, rec);
}

function resultKey(key: string, group: string | null): string {
  return `sk.result.${key}|${group ?? ''}`;
}
export function getResult(key: string, group: string | null): ResultRecord | null {
  return get<ResultRecord>(resultKey(key, group));
}
export function setResult(key: string, group: string | null, rec: ResultRecord): void {
  set(resultKey(key, group), rec);
}

/** A run is "better" only if it is a win that beats the other: a loss is
 *  never a best, whatever its move count. */
export function isBetter(a: RunResult, b: RunResult): boolean {
  if (!a.won) return false;
  if (!b.won) return true;
  if (a.moves !== b.moves) return a.moves < b.moves;
  return a.secs < b.secs;
}

/** Every result this device holds for a group (null = solo), keyed by deal. */
export function listResults(group: string | null): { key: string; rec: ResultRecord }[] {
  const suffix = `|${group ?? ''}`;
  const out: { key: string; rec: ResultRecord }[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith('sk.result.') || !k.endsWith(suffix)) continue;
      const rec = get<ResultRecord>(k);
      if (rec) out.push({ key: k.slice('sk.result.'.length, -suffix.length), rec });
    }
  } catch {
    /* storage unavailable */
  }
  return out;
}

/** Record a finished run; returns the updated record and whether it was the
 *  official first attempt. */
export function recordRun(key: string, group: string | null, run: RunResult): { rec: ResultRecord; first: boolean } {
  const prev = getResult(key, group);
  if (!prev) {
    const rec: ResultRecord = { first: run, best: run, attempts: 1, posted: false };
    setResult(key, group, rec);
    return { rec, first: true };
  }
  const better = isBetter(run, prev.best);
  const rec: ResultRecord = {
    ...prev,
    attempts: prev.attempts + 1,
    best: better ? run : prev.best,
    pendingBest: true,
  };
  setResult(key, group, rec);
  return { rec, first: false };
}

export function getLastGroup(): string | null {
  return get<string>('sk.group');
}
export function setLastGroup(g: string | null): void {
  if (g) set('sk.group', g);
  else localStorage.removeItem('sk.group');
}
