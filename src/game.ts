/** One attempt at one deal: state, undo history, move list, timer. */
import {
  type Move,
  type State,
  apply,
  canAutoFinish,
  canGoToFoundation,
  deal,
  encodeMoves,
  illegalReason,
  isWon,
} from '../shared/engine.ts';

export type Outcome = 'won' | 'lost' | null;

export class Game {
  readonly key: string;
  readonly index: number;
  state: State;
  private history: { state: State; move: Move }[] = [];
  undos = 0;
  outcome: Outcome = null;
  private activeMs = 0;
  private runningSince: number | null = null;

  constructor(key: string, index: number) {
    this.key = key;
    this.index = index;
    this.state = deal(key, index);
  }

  get moveCount(): number {
    return this.history.length;
  }
  get moves(): Move[] {
    return this.history.map((h) => h.move);
  }
  get encoded(): string {
    return encodeMoves(this.moves);
  }
  get started(): boolean {
    return this.history.length > 0 || this.activeMs > 0;
  }

  elapsedSecs(): number {
    const live = this.runningSince != null ? performance.now() - this.runningSince : 0;
    return Math.floor((this.activeMs + live) / 1000);
  }

  /** Timer runs between the first move and the end of the attempt, and stops
   *  while the page is hidden. */
  resume(): void {
    if (this.outcome || !this.started) return;
    if (this.runningSince == null) this.runningSince = performance.now();
  }
  pause(): void {
    if (this.runningSince != null) {
      this.activeMs += performance.now() - this.runningSince;
      this.runningSince = null;
    }
  }

  canPlay(m: Move): boolean {
    return !this.outcome && illegalReason(this.state, m) === null;
  }

  play(m: Move): boolean {
    if (!this.canPlay(m)) return false;
    const next = apply(this.state, m);
    this.history.push({ state: this.state, move: m });
    this.state = next;
    if (this.runningSince == null) this.runningSince = performance.now();
    if (isWon(this.state)) {
      this.outcome = 'won';
      this.pause();
    }
    return true;
  }

  canUndo(): boolean {
    return !this.outcome && this.history.length > 0;
  }
  undo(): boolean {
    if (!this.canUndo()) return false;
    const h = this.history.pop()!;
    this.state = h.state;
    this.undos++;
    return true;
  }

  giveUp(): void {
    if (this.outcome) return;
    this.outcome = 'lost';
    this.pause();
  }

  canAutoFinish(): boolean {
    return !this.outcome && canAutoFinish(this.state);
  }

  /** One step of auto-finish: the first card that can go up. Each step is a
   *  counted move, as in Microsoft Solitaire. */
  autoFinishStep(): boolean {
    if (!this.canAutoFinish()) return false;
    const s = this.state;
    for (let f = 0; f < 7; f++) {
      const up = s.tab[f].up;
      if (up.length && canGoToFoundation(up[up.length - 1], s.found)) return this.play({ k: 'TF', from: f });
    }
    return false;
  }
}
