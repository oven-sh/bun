import { random } from "./lib/work.mjs";
import { parallelFor } from "./lib/parallel.mjs";
class Body {
  constructor(r) {
    this.x = r();
    this.y = r();
    this.z = r();
    this.vx = this.vy = this.vz = 0;
    this.mass = r();
  }
}
const r = random(5),
  bodies = Array.from({ length: 1000 }, () => new Body(r));
for (let step = 0; step < 15; step++) {
  parallelFor(bodies.length, i => {
    const a = bodies[i];
    for (const b of bodies) {
      const dx = b.x - a.x,
        dy = b.y - a.y,
        dz = b.z - a.z,
        d = dx * dx + dy * dy + dz * dz + 0.01,
        f = b.mass / (d * Math.sqrt(d));
      a.vx += dx * f;
      a.vy += dy * f;
      a.vz += dz * f;
    }
  });
  for (const b of bodies) {
    b.x += b.vx * 1e-5;
    b.y += b.vy * 1e-5;
    b.z += b.vz * 1e-5;
  }
}
console.log(bodies[3].x);
