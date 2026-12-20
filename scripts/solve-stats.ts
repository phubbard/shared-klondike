// Solve rate / timing over many random deals. Usage:
//   node scripts/solve-stats.ts [count=100] [budget=150000]
import { deal, encodeMoves, replay } from '../shared/engine.ts';
import { solve } from '../shared/solver.ts';

const count = Number(process.argv[2] ?? 100);
const budget = Number(process.argv[3] ?? 150_000);
let solved = 0,
  totalMs = 0,
  totalNodes = 0,
  totalPar = 0,
  maxMs = 0;
const failNodes: number[] = [];
for (let i = 0; i < count; i++) {
  const key = `seed:stats-${i}`;
  const t0 = performance.now();
  const r = solve(deal(key, 0), budget);
  const ms = performance.now() - t0;
  totalMs += ms;
  maxMs = Math.max(maxMs, ms);
  totalNodes += r.nodes;
  if (r.solved) {
    solved++;
    totalPar += r.moves.length;
    const rep = replay(key, 0, encodeMoves(r.moves));
    if (!rep.won) throw new Error(`replay failed for ${key}: ${rep.error}`);
  } else failNodes.push(r.nodes);
}
console.log(
  JSON.stringify(
    {
      count,
      budget,
      solved,
      rate: +(solved / count).toFixed(3),
      meanMs: +(totalMs / count).toFixed(0),
      maxMs: +maxMs.toFixed(0),
      meanNodes: Math.round(totalNodes / count),
      meanPar: solved ? +(totalPar / solved).toFixed(1) : null,
    },
    null,
    1,
  ),
);
