import { measure } from "./harness.ts";

type Body = { x: number; y: number; z: number; vx: number; vy: number; vz: number; mass: number };

function advance(bodies: Body[], dt: number): void {
  for (let i = 0; i < bodies.length; i++) {
    const a = bodies[i];
    for (let j = i + 1; j < bodies.length; j++) {
      const b = bodies[j];
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      const dz = a.z - b.z;
      const squared = dx * dx + dy * dy + dz * dz;
      const mag = dt / (squared * Math.sqrt(squared));
      a.vx -= dx * b.mass * mag;
      a.vy -= dy * b.mass * mag;
      a.vz -= dz * b.mass * mag;
      b.vx += dx * a.mass * mag;
      b.vy += dy * a.mass * mag;
      b.vz += dz * a.mass * mag;
    }
  }
  for (const b of bodies) {
    b.x += dt * b.vx;
    b.y += dt * b.vy;
    b.z += dt * b.vz;
  }
}

measure(8, () => {
  const bodies: Body[] = [];
  for (let i = 0; i < 5; i++) bodies.push({ x: i * 3, y: i * i, z: 0 - i, vx: i / 10, vy: 0.5, vz: i / -20, mass: 1 + i / 7 });
  for (let i = 0; i < 2000000; i++) advance(bodies, 0.001);
  return Math.floor(bodies[0].x * 1000);
});
