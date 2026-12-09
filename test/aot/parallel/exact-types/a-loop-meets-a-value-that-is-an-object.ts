// The turn of the loop starts again in its generic version, and nothing that it has done is done twice.
// STATISTIC: WalkLoopsVersioned >= 10
import type { Exact, Value } from "bun";

type Particle = Exact<{ hits: number; at: Value<{ x: number; y: number }> }>;

let turns = 0;
function sum(all: Particle[]) { let sum = 0; for (const p of all) sum += p.at.x * p.at.y; return sum; }
function count(all: Particle[]) { let sum = 0; for (let i = 0; i < all.length; i++) { const p = all[i]; turns++; p.hits++; sum += p.at.x; } return sum; }
function move(all: Particle[]) { let last = all[0], sum = 0; for (const p of all) { last.at = { x: last.at.x + 1, y: last.at.y }; sum += p.at.x; last = p; } return sum; }
function guard(all: Particle[]) { let sum = 0; for (const p of all) try { sum += 1; sum += p.at.x; } catch { sum += 100; } finally { turns++; } return sum; }

const spoilers: ((p: any) => unknown)[] = [
  p => p, p => (p.at.x++, p), p => JSON.parse(JSON.stringify(p)), p => ((p.at = { x: "1", y: 2 }), p), p => ((p.at = null), p),
  () => ({ hits: 0, get at() { return { x: turns++, y: 1 }; }, set at(_) {} }), Object.freeze, () => undefined,
];
for (const loop of [sum, count, move, guard]) for (const spoil of spoilers) for (const place of [0, 3, 5]) {
  const all = Array.from({ length: 6 }, (_, i): Particle => ({ hits: 0, at: { x: i + 0.5, y: 2 } }));
  all[place] = spoil(all[place]) as Particle;
  let result;
  try { result = loop(all); } catch (error) { result = (error as Error).name; }
  console.log(result, turns, all.map(p => `${p?.hits}:${p?.at?.x}`).join());
}
