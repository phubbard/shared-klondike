import type { RunResult } from './store.ts';

export function fmtSecs(s: number): string {
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r.toString().padStart(2, '0')}`;
}

export function fmtDay(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}

export function dealUrl(day: string | null, seed: string | null, group: string | null): string {
  const u = new URL(location.origin + '/');
  if (seed) u.searchParams.set('seed', seed);
  else if (day) u.searchParams.set('day', day);
  if (group) u.searchParams.set('g', group);
  return u.toString();
}

export function dealLabel(day: string | null, seed: string | null): string {
  return seed ? `deal "${seed}"` : day ? fmtDay(day) : 'today';
}

export function resultText(p: {
  day: string | null;
  seed: string | null;
  group: string | null;
  run: RunResult;
  par: number | null;
  attempt: number;
  first: RunResult | null;
}): string {
  const head = `♠ Shared Klondike · ${dealLabel(p.day, p.seed)}${p.group ? ` · ${p.group}` : ''}`;
  const outcome = p.run.won ? `✅ Won in ${p.run.moves} moves` : `❌ Gave up after ${p.run.moves} moves`;
  const par = p.par != null ? ` (par ${p.par})` : '';
  const line2 = `${outcome}${par} · ${fmtSecs(p.run.secs)} · ${p.run.undos} undo${p.run.undos === 1 ? '' : 's'}`;
  const lines = [head, line2];
  if (p.attempt > 1 && p.first) {
    lines.push(`Attempt ${p.attempt} · official first attempt: ${p.first.won ? `won in ${p.first.moves}` : `lost at ${p.first.moves}`} moves, ${fmtSecs(p.first.secs)}`);
  }
  lines.push(dealUrl(p.day, p.seed, p.group));
  return lines.join('\n');
}

export type ShareOutcome = 'native' | 'mail' | 'clipboard' | 'failed';

/** Share arbitrary text + URL: share sheet, else mailto, else clipboard. */
export async function shareText(title: string, text: string, url: string, preferMail = false): Promise<ShareOutcome> {
  const nav = navigator as Navigator & { share?: (d: ShareData) => Promise<void>; canShare?: (d: ShareData) => boolean };
  if (!preferMail && nav.share) {
    try {
      await nav.share({ title, text, url });
      return 'native';
    } catch (e) {
      if ((e as Error).name === 'AbortError') return 'failed';
    }
  }
  if (preferMail) {
    const href = `mailto:?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(text + '\n\n' + url)}`;
    location.href = href;
    return 'mail';
  }
  return copyText(text.includes(url) ? text : `${text}\n${url}`);
}

export async function copyText(text: string): Promise<ShareOutcome> {
  try {
    await navigator.clipboard.writeText(text);
    return 'clipboard';
  } catch {
    return 'failed';
  }
}
