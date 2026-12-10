// COUNTER: operationAOTHasOnlyNames = 0
// COUNTER: operationAOTAllocateSlow <= 20
import type { Exact, Value } from "bun";

type Point = Value<{ x: number; y: number }>;
type Shape = Exact<{ at: Point; size: Value<[number, number]> }>;

function step(all: Shape[], to: Point) {
  let sum = 0;
  for (const shape of all) {
    shape.at = { ...to };
    const [width, height] = shape.size;
    sum += width * height;
  }
  return sum;
}
const all: Shape[] = [], points: Point[] = [{ x: 0.5, y: 1 }, { x: 1.5, y: 2 }];
for (let i = 0; i < 100; i++) all.push({ at: { x: 0, y: 0 }, size: [i, 0.5] });
let sum = 0;
for (let i = 0; i < 1000; i++) sum += step(all, points[i & 1]);
console.log(sum, JSON.stringify(all[7]));
