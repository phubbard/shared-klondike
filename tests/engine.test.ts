import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  deal,
  shuffledDeck,
  encodeMoves,
  decodeMoves,
  replay,
  apply,
  illegalReason,
  legalMoves,
  isWon,
  stateKey,
  dayKey,
  seedKey,
  type Move,
} from '../shared/engine.ts';

test('shuffle is a permutation and deterministic', () => {
  const a = shuffledDeck('day:2026-12-20', 0);
  const b = shuffledDeck('day:2026-12-20', 0);
  assert.deepEqual(a, b);
  assert.equal(new Set(a).size, 52);
  assert.notDeepEqual(a, shuffledDeck('day:2026-12-20', 1));
  assert.notDeepEqual(a, shuffledDeck('day:2026-12-21', 0));
});

test('layout has 28 tableau cards and 24 in stock', () => {
  const s = deal('day:2026-12-20', 0);
  let n = 0;
  s.tab.forEach((c, i) => {
    assert.equal(c.down.length, i);
    assert.equal(c.up.length, 1);
    n += c.down.length + c.up.length;
  });
  assert.equal(n, 28);
  assert.equal(s.stock.length, 24);
  assert.equal(s.waste.length, 0);
});

test('move encoding round-trips', () => {
  const ms: Move[] = [
    { k: 'D' },
    { k: 'R' },
    { k: 'WF' },
    { k: 'WT', to: 3 },
    { k: 'TF', from: 6 },
    { k: 'TT', from: 2, count: 12, to: 0 },
    { k: 'FT', suit: 1, to: 4 },
  ];
  const enc = encodeMoves(ms);
  assert.equal(enc, 'D R WF W3 T6F T2-12-0 F1T4');
  assert.deepEqual(decodeMoves(enc), ms);
  assert.throws(() => decodeMoves('X9'));
});

test('draw and recycle count and behave', () => {
  let s = deal('seed:test', 0);
  const top = s.stock[s.stock.length - 1];
  s = apply(s, { k: 'D' });
  assert.equal(s.waste[0], top);
  assert.equal(illegalReason(s, { k: 'R' }), 'stock not empty');
  for (let i = 0; i < 23; i++) s = apply(s, { k: 'D' });
  assert.equal(s.stock.length, 0);
  assert.equal(illegalReason(s, { k: 'D' }), 'stock empty');
  const wasteOrder = s.waste.slice();
  s = apply(s, { k: 'R' });
  assert.equal(s.waste.length, 0);
  assert.equal(s.stock[s.stock.length - 1], wasteOrder[0], 'first-drawn card comes back on top');
});

test('illegal moves are rejected with reasons', () => {
  const s = deal('seed:test', 0);
  assert.equal(illegalReason(s, { k: 'WF' }), 'waste empty');
  assert.equal(illegalReason(s, { k: 'TT', from: 0, count: 2, to: 1 }), 'bad count');
  assert.equal(illegalReason(s, { k: 'TT', from: 0, count: 1, to: 0 }), 'same column');
  assert.equal(illegalReason(s, { k: 'FT', suit: 0, to: 0 }), 'foundation empty');
  assert.throws(() => apply(s, { k: 'WF' }));
});

test('legalMoves only returns legal moves', () => {
  let s = deal('seed:legal', 0);
  for (let i = 0; i < 30; i++) {
    const ms = legalMoves(s);
    for (const m of ms) assert.equal(illegalReason(s, m), null);
    if (!ms.length) break;
    s = apply(s, ms[i % ms.length]);
  }
});

test('replay rejects garbage and reports position', () => {
  const r = replay('day:2026-12-20', 0, 'D D WF');
  assert.equal(r.ok, false);
  assert.match(r.error ?? '', /move 2/);
  const ok = replay('day:2026-12-20', 0, 'D D D');
  assert.equal(ok.ok, true);
  assert.equal(ok.won, false);
  assert.equal(ok.moves, 3);
});

test('stateKey ignores nothing that matters', () => {
  const a = deal('seed:k', 0);
  const b = apply(a, { k: 'D' });
  assert.notEqual(stateKey(a), stateKey(b));
  assert.equal(stateKey(a), stateKey(deal('seed:k', 0)));
  assert.equal(isWon(a), false);
});

test('keys validate', () => {
  assert.equal(dayKey('2026-12-20'), 'day:2026-12-20');
  assert.throws(() => dayKey('tomorrow'));
  assert.equal(seedKey(' Grand Ma! '), 'seed:grandma');
});
