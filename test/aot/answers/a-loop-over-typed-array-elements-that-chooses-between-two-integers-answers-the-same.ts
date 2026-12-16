// answers: with-library
// # Loops that choose between two integers by a comparison, and loops over typed arrays that come from callers: sums, stores, clamps, texts of every length around a vector's, the least and the greatest integers, loops that leave, and loops inside which the array's memory grows, shrinks or is taken away.
// # At the end the shell runs the same text itself: every answer is the same.
// # RUN: run-in-shell $SHELL
// # CHECK: 74 of 74 of 74
// # CHECK-NEXT: exited with 0
declare function report(value: unknown): void;
function say(...values: unknown[]) { report(values.join(" ")); }
let seed = 7; const next = () => (seed = (Math.imul(seed, 1103515245) + 12345) | 0) >> 8;
function below(v: Uint8Array) { let s = 0; for (let i = 0; i < v.length; i++) { const x = v[i]!; s += x < 128 ? x : 256 - x; } return s; }
function each(v: Uint8Array) { let s = 0; for (const x of v) s += x < 128 ? x : 256 - x; return s; }
function atMost(v: Uint8Array) { let s = 0; for (let i = 0; i < v.length; i++) { const x = v[i]!; s = (s + (x <= 100 ? x * 3 : x - 100)) | 0; } return s; }
function above(v: Int8Array) { let s = 0; for (let i = 0; i < v.length; i++) { const x = v[i]!; s = (s + (x > 0 ? x : -x)) | 0; } return s; }
function atLeast(v: Int16Array) { let s = 0; for (let i = 0; i < v.length; i++) { const x = v[i]!; s = (s ^ (x >= 300 ? 300 : x)) | 0; } return s; }
function clamped(v: Int16Array, low: number, high: number) { low |= 0; high |= 0; let s = 0; for (let i = 0; i < v.length; i++) { let x = v[i]!; if (x < low) x = low; if (x > high) x = high; s = (s + x) | 0; } return s; }
function stored(v: Int16Array, w: Int32Array) { for (let i = 0; i < v.length; i++) { const x = v[i]!; w[i] = x < 0 ? x + 65536 : x; } return w.join().length + w[3]!; }
function bytes(v: Uint8Array, w: Uint8Array) { for (let i = 0; i < v.length; i++) { const x = v[i]!; w[i] = x < 128 ? x + 5 : x - 5; } return w[1]! + w[2]!; }
function words(v: Int32Array) { let s = 0; for (let i = 0; i < v.length; i++) { const x = v[i]!; s = (s + (x < 0 ? -x : x)) | 0; } return s; }
function masked(v: Int32Array) { let s = 0; for (let i = 0; i < v.length; i++) { const x = v[i]! & 0xffff; s = (s + (x > 40000 ? x - 65536 : x)) | 0; } return s; }
function by(v: Uint8Array, w: Uint8Array) { let s = 0; for (let i = 0; i < v.length; i++) { const a = v[i]!, b = w[i]!; s += a > b ? a - b : b - a; } return s; }
function least(v: Uint8Array, w: Uint8Array) { let s = 0; for (let i = 0; i < v.length; i++) { const a = v[i]!, b = w[i]!; s = (s + (a < b ? a : b)) | 0; } return s; }
function counted(v: Uint8Array, k: number) { let s = 0; for (let i = 0; i < v.length; i++) { if (v[i]! > k) s++; } return s; }
function nested(v: Int16Array) { let s = 0; for (let i = 0; i < v.length; i++) { const x = v[i]!; s = (s + (x < 0 ? (x < -50 ? 1 : 2) : 3)) | 0; } return s; }
function index(v: Uint8Array) { let s = 0; for (let i = 0; i < v.length; i++) { s = (s + (i < 100 ? v[i]! : i)) | 0; } return s; }
function leaves(v: Uint8Array) { let s = 0; for (let i = 0; i < v.length; i++) { const x = v[i]!; if (x === 77) break; s += x < 9 ? x : 9; } return s; }
function last(v: Uint8Array) { let s = 0, l = 0; for (let i = 0; i < v.length; i++) { const x = v[i]!; l = x < 128 ? x : -x; s = (s + l) | 0; } return s * 1000 + l; }
for (let t = 0; t < 4; t++) for (const n of [0, 1, 7, 8, 15, 16, 17, 33, 64, 300]) { const b = new Uint8Array(n), c = new Uint8Array(n), h = new Int16Array(n), w = new Int32Array(n), o = new Int32Array(n + 4), p = new Uint8Array(n + 4), z = new Int8Array(b.buffer); for (let i = 0; i < n; i++) { b[i] = t % 4 ? next() : t; c[i] = next(); h[i] = next(); w[i] = t % 3 ? next() << 9 : i % 2 ? -2147483648 : 2147483647; } say(t, n, below(b), each(b), atMost(b), above(z), atLeast(h), clamped(h, -700, 900), clamped(h, -2147483648, 2147483647), clamped(h, 5, -5), stored(h, o), bytes(b, p), words(w), masked(w), by(b, c), least(b, c), counted(b, 90), nested(h), index(b), leaves(b), last(b)); }
function total(v: Uint8Array): number { let s = 0; for (const x of v) s += x; return s; }
function chosen(v: Uint8Array): number { let s = 0; for (const x of v) s += x < 128 ? x : 256 - x; return s; }
function words32(v: Int32Array): number { let s = 0; for (const x of v) s = (s + x) | 0; return s; }
function doubles(v: Float64Array): number { let s = 0; for (const x of v) s += x; return s; }
function acting(v: Uint8Array, at: number, act: () => void): string { let s = 0, n = 0; for (const x of v) { s += x; if (n++ === at) act(); if (n > 100) break; } return s + " " + n; }
function twice(v: Uint8Array): number { let s = 0; for (const x of v) for (const y of v) s += x < y ? x : y; return s; }
const all: any = globalThis; all.handed = { total, chosen, words32, doubles, acting, twice };
function tell(f: () => unknown) { try { say(f()); } catch (e) { say((e as Error).name); } }
const bytes5 = new Uint8Array(70); for (let i = 0; i < 70; i++) bytes5[i] = i * 37;
for (const v of [bytes5, new Uint8Array(0), bytes5.subarray(3, 50), new Uint8Array(new SharedArrayBuffer(40)), new Uint8ClampedArray([300, -1, 200]), [1, 2, 300], "123", new Set([1, 200])] as any[]) { tell(() => all.handed.total(v)); tell(() => all.handed.chosen(v)); tell(() => all.handed.twice(v)); }
tell(() => all.handed.words32(new Int32Array([1, -5, 2147483647, 7, 9, -2147483648, 3, 4, 5]))); tell(() => all.handed.doubles(new Float64Array([1.5, NaN, 2])));
tell(() => { const m = new (SharedArrayBuffer as any)(20, { maxByteLength: 64 }), v = new Uint8Array(m); v.fill(1); const before = [all.handed.total(v), all.handed.chosen(v)]; m.grow(50); return [...before, all.handed.total(v), all.handed.chosen(v), all.handed.acting(v, 3, () => { m.grow(60); })].join(); });
tell(() => { const m = new (ArrayBuffer as any)(20, { maxByteLength: 64 }), v = new Uint8Array(m); v.fill(2); const before = [all.handed.total(v), all.handed.chosen(v)]; m.resize(9); return [...before, all.handed.total(v), all.handed.acting(v, 3, () => { m.resize(5); }), all.handed.acting(v, 3, () => { m.resize(30); }), all.handed.total(v)].join(); });
tell(() => { const v = new Uint8Array(20).fill(3); return all.handed.acting(v, 3, () => { (v.buffer as any).transfer(); }); });
tell(() => { const v = new Uint8Array(20).fill(3); (v.buffer as any).transfer(); return all.handed.total(v); });
tell(() => { const v: any = new Uint8Array([5, 6, 7]); v[Symbol.iterator] = function* () { yield 100; yield 200; }; return all.handed.total(v) + " " + all.handed.chosen(v); });
tell(() => all.handed.total(null)); tell(() => all.handed.total(5));
report("end");
