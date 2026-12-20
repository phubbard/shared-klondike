/** DOM rendering of the table and pointer input (tap + drag). The host
 *  supplies the state and decides what a tap or drop means. */
import { type Card, type State, SUITS, cardName, isRed, rankOf, suitOf } from '../shared/engine.ts';

export type Loc =
  | { kind: 'stock' }
  | { kind: 'waste' }
  | { kind: 'found'; suit: number }
  | { kind: 'tab'; col: number; idx: number }; // idx into up[]; -1 = empty column

export interface TableHandlers {
  onTap(loc: Loc): void;
  onDrop(from: Loc, to: Loc): boolean;
  /** Is a drag from here allowed (face-up run / top cards only)? */
  canDrag(loc: Loc): boolean;
}

const DRAG_THRESHOLD = 6;
/** Card flight time in ms; keep in step with `.card.flying` in styles.css. */
export const FLY_MS = 180;

const reduceMotion = (): boolean => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

export class Table {
  private root: HTMLElement;
  private tableau: HTMLElement;
  private stock: HTMLElement;
  private waste: HTMLElement;
  private founds: HTMLElement[];
  private h: TableHandlers;
  private state: State | null = null;
  private cw = 48;
  private fanUp = 20;
  private fanDown = 8;

  // drag
  private press: { loc: Loc; x: number; y: number; el: HTMLElement; pointerId: number } | null = null;
  private ghost: HTMLElement | null = null;
  private dragging = false;
  private hoverTarget: HTMLElement | null = null;

  constructor(root: HTMLElement, h: TableHandlers) {
    this.root = root;
    this.h = h;
    this.tableau = root.querySelector('#tableau') as HTMLElement;
    this.stock = root.querySelector('#stock') as HTMLElement;
    this.waste = root.querySelector('#waste') as HTMLElement;
    this.founds = Array.from(root.querySelectorAll('.pile.found')) as HTMLElement[];
    this.founds.forEach((f, i) => f.setAttribute('data-sym', SUITS[i]));
    for (let c = 0; c < 7; c++) {
      const col = document.createElement('div');
      col.className = 'col';
      col.dataset.col = String(c);
      this.tableau.appendChild(col);
    }
    root.addEventListener('pointerdown', this.onDown);
    root.addEventListener('pointermove', this.onMove);
    root.addEventListener('pointerup', this.onUp);
    root.addEventListener('pointercancel', this.onCancel);
    window.addEventListener('resize', () => this.measure());
    window.visualViewport?.addEventListener('resize', () => this.measure());
    this.measure();
  }

  measure(): void {
    const col = this.tableau.firstElementChild as HTMLElement | null;
    const w = col ? col.getBoundingClientRect().width : 48;
    if (w > 0) this.cw = Math.floor(w);
    this.root.style.setProperty('--cw', `${this.cw}px`);
    this.fanUp = Math.round(this.cw * 0.42);
    this.fanDown = Math.round(this.cw * 0.16);
    if (this.state) this.render(this.state);
  }

  /** Re-render and slide every card that changed place from where it was
   *  to where it is now (FLIP). Cards that turn face up get a flip. */
  renderAnimated(s: State): void {
    if (reduceMotion()) {
      this.render(s);
      return;
    }
    const before = new Map<string, { r: DOMRect; up: boolean }>();
    this.root.querySelectorAll<HTMLElement>('.card[data-card]').forEach((el) => {
      if (el.style.visibility === 'hidden') return; // being dragged: no origin to fly from
      before.set(el.dataset.card!, { r: el.getBoundingClientRect(), up: el.classList.contains('up') });
    });
    this.render(s);
    const movers: HTMLElement[] = [];
    this.root.querySelectorAll<HTMLElement>('.card[data-card]').forEach((el) => {
      const old = before.get(el.dataset.card!);
      if (!old) return;
      const now = el.getBoundingClientRect();
      const dx = old.r.left - now.left;
      const dy = old.r.top - now.top;
      const moved = Math.abs(dx) >= 1 || Math.abs(dy) >= 1;
      // A card that turned face up in place flips; one that also moved flies
      // instead (a running animation would override the flight transform).
      if (!old.up && el.classList.contains('up') && !moved) {
        el.classList.add('flip');
        window.setTimeout(() => el.classList.remove('flip'), 300);
      }
      if (!moved) return;
      el.classList.add('flying');
      el.style.transition = 'none';
      el.style.transform = `translate(${dx}px, ${dy}px)`;
      movers.push(el);
    });
    if (!movers.length) return;
    void this.root.offsetWidth; // commit the start positions
    movers.forEach((el) => {
      el.style.transition = '';
      el.style.transform = '';
    });
    window.setTimeout(() => movers.forEach((el) => el.classList.remove('flying')), FLY_MS + 40);
  }

  render(s: State): void {
    this.state = s;
    // stock
    this.stock.innerHTML = '';
    this.stock.classList.toggle('empty', s.stock.length === 0);
    if (s.stock.length) {
      const el = this.cardEl(s.stock[s.stock.length - 1], false);
      el.style.top = '0px';
      this.stock.appendChild(el);
    }
    // waste
    this.waste.innerHTML = '';
    if (s.waste.length) {
      const el = this.cardEl(s.waste[s.waste.length - 1], true);
      el.style.top = '0px';
      el.dataset.loc = 'waste';
      this.waste.appendChild(el);
    }
    // foundations
    this.founds.forEach((f, suit) => {
      f.innerHTML = '';
      const h = s.found[suit];
      if (h) {
        const el = this.cardEl(suit * 13 + (h - 1), true);
        el.style.top = '0px';
        el.dataset.loc = 'found';
        el.dataset.suit = String(suit);
        f.appendChild(el);
      }
    });
    // tableau: compress fans if a column would overflow the viewport
    const tabTop = this.tableau.getBoundingClientRect().top;
    const avail = Math.max(200, (window.visualViewport?.height ?? window.innerHeight) - tabTop - 12);
    const ch = this.cw * 1.4;
    const cols = Array.from(this.tableau.children) as HTMLElement[];
    let maxH = ch;
    cols.forEach((colEl, c) => {
      colEl.innerHTML = '';
      const col = s.tab[c];
      const natural = ch + col.down.length * this.fanDown + Math.max(0, col.up.length - 1) * this.fanUp;
      const k = natural > avail ? Math.max(0.35, (avail - ch) / (natural - ch)) : 1;
      const fd = this.fanDown * k,
        fu = this.fanUp * k;
      let y = 0;
      col.down.forEach((card) => {
        const el = this.cardEl(card, false);
        el.style.top = `${y}px`;
        colEl.appendChild(el);
        y += fd;
      });
      col.up.forEach((card, i) => {
        const el = this.cardEl(card, true);
        el.style.top = `${y}px`;
        el.dataset.loc = 'tab';
        el.dataset.col = String(c);
        el.dataset.idx = String(i);
        colEl.appendChild(el);
        y += fu;
      });
      const h = col.down.length + col.up.length ? y - (col.up.length ? fu : fd) + ch : ch;
      colEl.style.height = `${h}px`;
      maxH = Math.max(maxH, h);
    });
    this.tableau.style.minHeight = `${maxH}px`;
  }

  private cardEl(card: Card, up: boolean): HTMLElement {
    const el = document.createElement('div');
    el.className = up ? `card up${isRed(card) ? ' red' : ''}` : 'card down';
    el.dataset.card = String(card);
    if (up) {
      el.setAttribute('aria-label', cardName(card));
      const corner = document.createElement('span');
      corner.className = 'corner';
      corner.textContent = `${rankLabel(card)}${SUITS[suitOf(card)]}`;
      const pip = document.createElement('span');
      pip.className = 'pip';
      pip.textContent = SUITS[suitOf(card)];
      el.append(corner, pip);
    }
    return el;
  }

  shake(loc: Loc): void {
    const el = this.elFor(loc);
    if (!el) return;
    el.classList.remove('shake');
    void el.offsetWidth;
    el.classList.add('shake');
  }

  private elFor(loc: Loc): HTMLElement | null {
    switch (loc.kind) {
      case 'stock':
        return this.stock;
      case 'waste':
        return (this.waste.firstElementChild as HTMLElement | null) ?? this.waste;
      case 'found':
        return this.founds[loc.suit];
      case 'tab': {
        const col = this.tableau.children[loc.col] as HTMLElement;
        if (loc.idx < 0) return col;
        return (col.querySelector(`.card.up[data-idx="${loc.idx}"]`) as HTMLElement | null) ?? col;
      }
    }
  }

  // ---- hit testing ----

  private locFromElement(el: Element | null): { loc: Loc; el: HTMLElement } | null {
    const card = el?.closest('.card') as HTMLElement | null;
    if (card) {
      const l = card.dataset.loc;
      if (l === 'waste') return { loc: { kind: 'waste' }, el: card };
      if (l === 'found') return { loc: { kind: 'found', suit: +card.dataset.suit! }, el: card };
      if (l === 'tab') return { loc: { kind: 'tab', col: +card.dataset.col!, idx: +card.dataset.idx! }, el: card };
      if (card.parentElement === this.stock) return { loc: { kind: 'stock' }, el: this.stock };
      // face-down tableau card: treat as the column (no-op tap)
      const colEl = card.closest('.col') as HTMLElement | null;
      if (colEl) return { loc: { kind: 'tab', col: +colEl.dataset.col!, idx: -1 }, el: colEl };
      return null;
    }
    const pile = el?.closest('.pile, .col') as HTMLElement | null;
    if (!pile) return null;
    if (pile === this.stock) return { loc: { kind: 'stock' }, el: pile };
    if (pile === this.waste) return { loc: { kind: 'waste' }, el: pile };
    if (pile.classList.contains('found')) return { loc: { kind: 'found', suit: +pile.dataset.suit! }, el: pile };
    if (pile.classList.contains('col')) return { loc: { kind: 'tab', col: +pile.dataset.col!, idx: -1 }, el: pile };
    return null;
  }

  /** Drop target for a drag: the column or foundation that the dragged
   *  card overlaps most, judged by the card's rectangle rather than the
   *  pointer, so a card released a little short or long still lands.
   *  Columns count all the way down to the bottom of the table. */
  private dropTargetFor(pointerX: number, pointerY: number): { loc: Loc; el: HTMLElement } | null {
    const left = pointerX - this.ghostOff.x;
    const top = pointerY - this.ghostOff.y;
    const card = { left, top, right: left + this.cw, bottom: top + this.cw * 1.4 };
    const tableBottom = this.root.getBoundingClientRect().bottom;
    let best: { loc: Loc; el: HTMLElement; score: number } | null = null;
    const consider = (el: HTMLElement, loc: Loc, r: { left: number; top: number; right: number; bottom: number }) => {
      const w = Math.min(card.right, r.right) - Math.max(card.left, r.left);
      const h = Math.min(card.bottom, r.bottom) - Math.max(card.top, r.top);
      if (w <= 0 || h <= 0) return;
      const score = w * h;
      if (!best || score > best.score) best = { loc, el, score };
    };
    this.founds.forEach((f, suit) => consider(f, { kind: 'found', suit }, f.getBoundingClientRect()));
    (Array.from(this.tableau.children) as HTMLElement[]).forEach((colEl, c) => {
      const r = colEl.getBoundingClientRect();
      consider(colEl, { kind: 'tab', col: c, idx: -1 }, { left: r.left, top: r.top, right: r.right, bottom: Math.max(r.bottom, tableBottom) });
    });
    // Need a real overlap: at least a fifth of the card over the target.
    const minScore = this.cw * this.cw * 1.4 * 0.2;
    const b = best as { loc: Loc; el: HTMLElement; score: number } | null;
    return b && b.score >= minScore ? { loc: b.loc, el: b.el } : null;
  }

  // ---- pointer events ----

  private onDown = (e: PointerEvent): void => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const hit = this.locFromElement(e.target as Element);
    if (!hit) return;
    this.press = { loc: hit.loc, x: e.clientX, y: e.clientY, el: hit.el, pointerId: e.pointerId };
    this.dragging = false;
    this.root.setPointerCapture?.(e.pointerId);
  };

  private onMove = (e: PointerEvent): void => {
    const p = this.press;
    if (!p) return;
    const dx = e.clientX - p.x,
      dy = e.clientY - p.y;
    if (!this.dragging) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      if (!this.h.canDrag(p.loc)) return;
      this.startGhost(p.loc, p.el, e);
      this.dragging = true;
    }
    if (this.ghost) {
      this.ghost.style.transform = `translate(${e.clientX - this.ghostOff.x}px, ${e.clientY - this.ghostOff.y}px)`;
      const t = this.dropTargetFor(e.clientX, e.clientY);
      const tel = t?.el ?? null;
      if (tel !== this.hoverTarget) {
        this.hoverTarget?.classList.remove('drop-ok');
        this.hoverTarget = tel;
        tel?.classList.add('drop-ok');
      }
    }
  };

  private onUp = (e: PointerEvent): void => {
    const p = this.press;
    if (!p) return;
    this.press = null;
    if (!this.dragging) {
      this.h.onTap(p.loc);
      return;
    }
    const t = this.dropTargetFor(e.clientX, e.clientY);
    this.endGhost();
    const ok = t ? this.h.onDrop(p.loc, t.loc) : false;
    if (!ok && this.state) this.render(this.state); // snap back
  };

  private onCancel = (): void => {
    this.press = null;
    if (this.dragging) {
      this.endGhost();
      if (this.state) this.render(this.state);
    }
    this.dragging = false;
  };

  private ghostOff = { x: 0, y: 0 };

  private startGhost(loc: Loc, el: HTMLElement, e: PointerEvent): void {
    const cards: HTMLElement[] = [];
    if (loc.kind === 'tab' && loc.idx >= 0) {
      const col = el.closest('.col') as HTMLElement;
      col.querySelectorAll('.card.up').forEach((c) => {
        if (+(c as HTMLElement).dataset.idx! >= loc.idx) cards.push(c as HTMLElement);
      });
    } else cards.push(el);
    const first = cards[0].getBoundingClientRect();
    this.ghostOff = { x: e.clientX - first.left, y: e.clientY - first.top };
    const g = document.createElement('div');
    g.className = 'drag-ghost';
    g.style.width = `${first.width}px`;
    cards.forEach((c) => {
      const r = c.getBoundingClientRect();
      const clone = c.cloneNode(true) as HTMLElement;
      clone.style.top = `${r.top - first.top}px`;
      clone.style.left = '0px';
      g.appendChild(clone);
      c.style.visibility = 'hidden';
    });
    g.style.transform = `translate(${first.left}px, ${first.top}px)`;
    document.body.appendChild(g);
    this.ghost = g;
  }

  private endGhost(): void {
    this.ghost?.remove();
    this.ghost = null;
    this.hoverTarget?.classList.remove('drop-ok');
    this.hoverTarget = null;
  }
}

function rankLabel(card: Card): string {
  const r = rankOf(card);
  return r === 1 ? 'A' : r === 11 ? 'J' : r === 12 ? 'Q' : r === 13 ? 'K' : String(r);
}
