// Allocates small objects, of which only the last few are alive at any time.
import { count, measure, parallel, scale } from "./harness.mjs";

function run(job) {
  const recent = [];
  for (let i = 0; i < 16; i++) recent.push({ x: job, y: i });
  for (let i = 0; i < 10_000; i++) {
    const point = recent[(i + 5) & 15];
    recent[i & 15] = { x: point.y, y: (point.x + i) & 0xffff };
  }
  return recent[0].y;
}

measure(() =>
  parallel(index => {
    let sum = 0;
    for (let job = index; job < 2400 * scale; job += count) sum += run(job);
    return sum;
  }),
);
