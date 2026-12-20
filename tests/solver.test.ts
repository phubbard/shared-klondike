import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deal, encodeMoves, replay } from '../shared/engine.ts';
import { solve, pickDeal } from '../shared/solver.ts';

test('solver produces a replayable winning game', () => {
  let found = 0;
  for (let i = 0; i < 6 && found < 2; i++) {
    const r = solve(deal('seed:solver-test', i), 60_000);
    if (!r.solved) continue;
    found++;
    const rep = replay('seed:solver-test', i, encodeMoves(r.moves));
    assert.equal(rep.ok, true, rep.error);
    assert.equal(rep.won, true);
    assert.equal(rep.moves, r.moves.length);
    assert.ok(r.moves.length >= 52, 'a win needs at least 52 card moves');
  }
  assert.ok(found >= 1, 'solver should win at least one of six deals');
});

test('solver is deterministic', () => {
  const a = solve(deal('day:2026-12-20', 0), 40_000);
  const b = solve(deal('day:2026-12-20', 0), 40_000);
  assert.equal(a.solved, b.solved);
  assert.equal(a.nodes, b.nodes);
  assert.deepEqual(a.moves, b.moves);
});

test('pickDeal returns a winnable index and is deterministic', () => {
  const p = pickDeal('day:2026-12-20', 60_000, 4);
  const q = pickDeal('day:2026-12-20', 60_000, 4);
  assert.equal(p.index, q.index);
  if (p.solution) {
    const rep = replay('day:2026-12-20', p.index, encodeMoves(p.solution));
    assert.equal(rep.won, true);
  }
});
