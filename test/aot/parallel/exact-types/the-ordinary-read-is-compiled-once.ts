// The ordinary read beside an embedded one is no guess that has to be made again behind its own test.
// STATISTIC: SpeculationsEmitted <= 100
import type { Exact, Value } from "bun";

type Vector = Value<{ x: number; y: number }>;
type Particle = Exact<{ at: Vector; speed: Vector }>;

function move(all: Particle[]) {
  for (const p of all) p.at = { x: p.at.x + p.speed.x, y: p.at.y + p.speed.y };
}
const all: Particle[] = [];
for (let i = 0; i < 100; i++) all.push({ at: { x: i, y: 0.5 }, speed: { x: 0.25, y: i } });
for (const step of [move, move]) step(all);
console.log(JSON.stringify(all[7]));
