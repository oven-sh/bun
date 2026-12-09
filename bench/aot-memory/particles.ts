// Takes the number of particles. To compare, declare `type Exact<T> = T` and `type Value<T> = T` instead of importing them.
import type { Exact, Value, int32 } from "bun";
import { heapStats } from "bun:jsc";

type Vector = Value<{ x: number; y: number }>;
type Particle = Exact<{ id: int32; at: Vector; speed: Vector }>;

const count = Number(process.argv[2]);
const heap = () => (Bun.gc(true), heapStats().heapSize);
const make = (id: int32): Particle => ({ id, at: { x: id / 3, y: 0.5 }, speed: { x: 0.25, y: id / 7 } });
function fill(all: Particle[]) {
  for (let i = 0; i < count; i++) all[i] = make(i | 0);
  return 0;
}
function read(all: Particle[]) {
  let sum = 0;
  for (const p of all) sum += p.at.x * p.speed.x + p.at.y * p.speed.y;
  return sum;
}
function move(all: Particle[]) {
  for (const p of all) p.at = { x: p.at.x + p.speed.x, y: p.at.y + p.speed.y };
  return 0;
}

const all: Particle[] = [];
const before = heap();
fill(all);
const results = [`${Math.round((heap() - before) / count)} bytes`];
let sum = 0;
for (const [name, step] of [
  ["create", fill],
  ["read", read],
  ["replace", move],
] as const) {
  const start = process.cpuUsage();
  for (let i = 0; i < 3e7 / count; i++) sum += step(all);
  const { user, system } = process.cpuUsage(start);
  results.push(`${name} ${((user + system) / 3e4).toFixed(1)} ns`);
}
console.log(results.join(", "), sum);
