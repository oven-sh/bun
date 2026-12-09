import { swap } from "dough";
import { measure } from "./harness.ts";

type Particle = { x: number; y: number; vx: number; vy: number; life: i32 };

measure(8, () => {
  let all: Particle[] = [], seed: i32 = 1, gone = 0;
  for (let step = 0; step < 600; step++) {
    for (let i = 0; i < 200; i++) {
      seed = (Math.imul(seed, 1103515245) + 12345) | 0;
      all.push({ x: 0, y: 0, vx: (seed >> 20) / 1024, vy: ((seed >> 8) & 4095) / 512, life: 50 + ((seed >>> 4) & 127) });
    }
    let kept = 0;
    for (let i = 0; i < all.length; i++) {
      const p = all[i];
      p.vy -= 0.05;
      p.x += p.vx;
      p.y += p.vy;
      if (p.y < 0) {
        p.y = -p.y;
        p.vy *= -0.8;
      }
      if (--p.life > 0) swap(all, kept++, i);
      else gone++;
    }
    all.length = kept;
  }
  return gone + Math.floor(all.reduce<number>((s, p) => s + p.x + p.y, 0));
});
