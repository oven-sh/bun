import { nextTurns } from "../host.ts";
let sink: unknown;
interface Q {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}
type Mixed = number | string | boolean | null;
class K {
  x: number;
  y: number;
  z: number;
  constructor(x: number) {
    this.x = x;
    this.y = x + 1;
    this.z = x + 2;
  }
  get value(): number {
    return this.x;
  }
  set value(v: number) {
    this.x = v;
  }
  m(): number {
    return this.x + this.y;
  }
  static s(v: number): number {
    return v + 1;
  }
  static count = 3;
}
function f156(r: Q, weak: WeakMap<object, number>, pad0: number) {
  if (pad0 < 0) {
    let t0 = pad0 | 0;
    t0 = ((t0 ^ 5) * 3) | 0;
    t0 = ((t0 ^ 6) * 3) | 0;
    t0 = ((t0 ^ 7) * 3) | 0;
    t0 = ((t0 ^ 8) * 3) | 0;
    t0 = ((t0 ^ 9) * 3) | 0;
    t0 = ((t0 ^ 10) * 3) | 0;
    t0 = ((t0 ^ 11) * 3) | 0;
    t0 = ((t0 ^ 12) * 3) | 0;
    t0 = ((t0 ^ 13) * 3) | 0;
    t0 = ((t0 ^ 14) * 3) | 0;
    t0 = ((t0 ^ 15) * 3) | 0;
    t0 = ((t0 ^ 16) * 3) | 0;
    t0 = ((t0 ^ 17) * 3) | 0;
    t0 = ((t0 ^ 18) * 3) | 0;
    t0 = ((t0 ^ 19) * 3) | 0;
    t0 = ((t0 ^ 20) * 3) | 0;
    t0 = ((t0 ^ 21) * 3) | 0;
    t0 = ((t0 ^ 22) * 3) | 0;
    t0 = ((t0 ^ 23) * 3) | 0;
    t0 = ((t0 ^ 24) * 3) | 0;
    t0 = ((t0 ^ 25) * 3) | 0;
    t0 = ((t0 ^ 26) * 3) | 0;
    t0 = ((t0 ^ 27) * 3) | 0;
    t0 = ((t0 ^ 28) * 3) | 0;
    sink = t0;
  }
  let hit = weak.get(r);
  if (hit === undefined) {
    hit = 1;
    weak.set(r, hit);
  }
  return hit;
}
function bench(r0: Q, r1: Q, weak: WeakMap<object, number>, n: number): number {
  if (n < 0) {
    let t = n | 0;
    t = ((t ^ 5) * 3) | 0;
    t = ((t ^ 6) * 3) | 0;
    t = ((t ^ 7) * 3) | 0;
    t = ((t ^ 8) * 3) | 0;
    t = ((t ^ 9) * 3) | 0;
    t = ((t ^ 10) * 3) | 0;
    t = ((t ^ 11) * 3) | 0;
    t = ((t ^ 12) * 3) | 0;
    t = ((t ^ 13) * 3) | 0;
    t = ((t ^ 14) * 3) | 0;
    t = ((t ^ 15) * 3) | 0;
    t = ((t ^ 16) * 3) | 0;
    t = ((t ^ 17) * 3) | 0;
    t = ((t ^ 18) * 3) | 0;
    t = ((t ^ 19) * 3) | 0;
    t = ((t ^ 20) * 3) | 0;
    t = ((t ^ 21) * 3) | 0;
    t = ((t ^ 22) * 3) | 0;
    t = ((t ^ 23) * 3) | 0;
    t = ((t ^ 24) * 3) | 0;
    t = ((t ^ 25) * 3) | 0;
    t = ((t ^ 26) * 3) | 0;
    t = ((t ^ 27) * 3) | 0;
    t = ((t ^ 28) * 3) | 0;
    sink = t;
  }
  let s = 0;
  for (let i = 0; i < n; i++) {
    const r = (i & 1) === 0 ? r0 : r1;
    s += f156(r, weak, 1);
  }
  return s;
}
const A0: Q = { a: 1, b: 2, c: 3, d: 4, e: 5, f: 6 };
const A1: Q = { a: 7, b: 8, c: 9, d: 10, e: 11, f: 12 };
const A2: WeakMap<object, number> = new WeakMap();
sink = [bench, f156];
let check = 0;
for (let n = nextTurns(0); n > 0; n = nextTurns(check)) check += bench(A0, A1, A2, n);
console.log(check, typeof sink);
