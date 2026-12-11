// Arithmetic on objects and arrays that stay with their thread.
import { count, measure, parallel, scale } from "./harness.mjs";

function simulate(seed) {
  const bodies = Array.from({ length: 16 }, (_, i) => ({ x: i + 0.5, y: ((seed + i) % 7) + 0.5, vx: 0.1, vy: 0.1 }));
  for (let step = 0; step < 500; step++) {
    for (const a of bodies) {
      for (const b of bodies) {
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const pull = 0.01 / (dx * dx + dy * dy + 1);
        a.vx += dx * pull;
        a.vy += dy * pull;
      }
      a.x += a.vx;
      a.y += a.vy;
    }
  }
  return Math.round(bodies[0].x);
}

measure(() =>
  parallel(index => {
    let sum = 0;
    for (let job = index; job < 320 * scale; job += count) sum += simulate(job);
    return sum;
  }),
);
