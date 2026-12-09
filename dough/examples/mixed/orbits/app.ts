// Gravity is native. The walls, the wind and the picture are TypeScript, on the same objects.
import { Body, World } from "./world.ts";

const world = new World(), bodies: Body[] = [], colors = new WeakMap<Body, string>();
let seed = 1;
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
for (let i = 0; i < 64; i++) {
  const body = world.add(new Body("b" + i, random() * 40, random() * 12, 0.5 + random()));
  bodies.push(body);
  colors.set(body, "*o+x"[i % 4]);
}

function walls() {
  for (const b of bodies) {
    if (b.x < 0 || b.x > 40) (b.vx = -b.vx), (b.x = Math.min(Math.max(b.x, 0), 40)), b.hits++;
    if (b.y < 0 || b.y > 12) (b.vy = -b.vy), (b.y = Math.min(Math.max(b.y, 0), 12)), b.hits++;
  }
}

function wind(t: number) {
  for (const b of bodies) {
    b.push(0.001 * (t % 7), -0.0005 * b.speed);
    if (b.nearest !== null && b.nearest.nearest === b) b.push((b.x - b.nearest.x) * 0.001, (b.y - b.nearest.y) * 0.001);
  }
}

const start = performance.now();
for (let t = 0; t < Number(process.argv[2] ?? 2000); t++) {
  world.step(0.01);
  for (let i = 0; i < 20; i++) wind(t), walls();
}
console.error(`${(performance.now() - start).toFixed(0)} ms`);

const rows = Array.from({ length: 13 }, () => Array(41).fill(" "));
for (const b of world) rows[Math.round(b.y)][Math.round(b.x)] = colors.get(b);
console.log(rows.map(row => row.join("")).join("\n"));
console.log(world.energy().toFixed(6), bodies.reduce((n, b) => n + b.hits, 0), bodies[0].nearest!.name);
