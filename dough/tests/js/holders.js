// Arrays of several kinds at one place, rounded stores, floats that are no numbers, loops in closures that are made again and again.
const out = [];
const show = x => (Object.is(x, -0) ? "-0" : typeof x === "object" && x !== null && "length" in x ? Array.from(x, show).join() : typeof x === "bigint" ? x + "n" : String(x));
const say = (...a) => out.push(a.map(show).join(" "));
const attempt = f => { try { return f(); } catch (e) { return e.name; } };

function sum(a) { let s = 0; for (let i = 0; i < a.length; i++) s = (s * 3 + a[i]) % 1000003; return s; }
function fill(a, by) { for (let i = 0; i < a.length; i++) a[i] = i * by; return a; }
function copy(from, to) { for (let i = 0; i < from.length; i++) to[i] = from[i]; return to; }
function inTurn(all, n) { let s = 0; for (let i = 0; i < n; i++) { const a = all[i % all.length]; s += a[i % a.length] + a.length; a[(i + 1) % a.length] = i / 2; } return s; }
function meddled(a, at, f) { let s = 0; for (let i = 0; i < a.length; i++) { if (i === at) f(a); s += a[i]; } return s; }
function rounded(d, x, by) { for (let i = 0; i < d.length; i++) d[i] = x + i * by; return d; }
function boxes(a) { const all = []; for (let i = 0; i < a.length; i++) all.push(a[i], a[i] + 1, -a[i]); return all; }
class Attribute {
  constructor(array, size) { this.array = array; this.size = size; }
  x(i) { return this.array[i * this.size]; }
  setX(i, v) { this.array[i * this.size] = v; }
}
function moved(p, q, n) { let s = 0; for (let i = 0; i < n; i++) { q.setX(i, p.x(i) + 0.5); s += q.x(i); } return s; }
function anew(k) {
  const step = k + 1;
  function count(n) { let s = 0; for (let i = 0; i < n; i++) for (let j = 0; j < 20; j++) s += step; return s; }
  function within(n) { let s = 0; for (let i = 0; i < n; i++) s += i === 5 && k % 4 === 0 && k < 200 ? anew(k + 201) : step; return s; }
  return count(150) + within(400);
}

class Mine extends Uint8Array {}
class List extends Array {}
const numbers = n => Array.from({ length: 24 }, (_, i) => (i * 37 + n) % 300);
const kinds = [Uint8Array, Float32Array, Array, Uint8ClampedArray, Int32Array, Float64Array, Uint32Array, Int16Array, Uint16Array, Int8Array, Mine, List];
const impure = new BigUint64Array([0xfffe000000000005n, 0xffff400000100000n, 0x7ff0000000000001n, 0xfff8000000000000n, 0x7ff0000000000000n, 0xfff0000000000000n, 0x8000000000000000n, 1n]);
const impure32 = new Uint32Array([0xffffffff, 0x7f800001, 0xffc00000, 0x7f800000, 0xff800000, 0x80000000, 1, 0x3f800000]);

for (let n = 0; n < 160; n++) {
  const few = 1 + Math.min(n >> 4, 3), kind = kinds[n % (n < 100 ? few : kinds.length)], other = kinds[(n >> 1) % (n < 100 ? few : kinds.length)];
  const part = kind === Array || kind === List || n % 5 ? kind.from(numbers(n)) : kind.from(numbers(n)).subarray(4, 20);
  for (let k = 0; k < 6; k++) sum(part), fill(kind.from(numbers(n)), 3), copy(part, other.from(numbers(1)));
  say(sum(part), fill(kind.from(numbers(n)), n % 3 ? 7 : 13.25), copy(part, other.from(numbers(1))));
  say(inTurn(kinds.slice(0, n < 120 ? few : 6).map(it => it.from(numbers(n))), 200), moved(new Attribute(part, 2), new Attribute(other.from(numbers(2)), 3), 8));
  say(rounded(new Uint8ClampedArray(16), n < 80 ? 0.5 : [-3.5, 250.5, NaN, Infinity, -Infinity, 1e300, -0, 0.49999999999999994][n % 8], n % 2 ? 0.5 : 1), anew(n));
  say(boxes(n < 60 ? new Float64Array([1.5, 2.5]) : new Float64Array(impure.buffer)), boxes(n < 60 ? new Float32Array([1.5]) : new Float32Array(impure32.buffer)));
  const ways = [() => {}, a => a.buffer?.transfer(), a => (a.length = 3), a => Object.setPrototypeOf(a, null), a => Object.defineProperty(a, "length", { value: 9 }), a => delete a[7], a => (a.more = 1)];
  say(attempt(() => meddled(kind.from(numbers(n)), 5, ways[n < 90 ? 0 : n % ways.length])));
  if (n < 130) continue;
  const odd = ["text", { length: 2, 0: 1, 1: 2 }, new BigInt64Array(2), [1, , 3], Object.freeze([1, 2]), null, new Float16Array([1.5]), new Uint8Array(new ArrayBuffer(4, { maxByteLength: 8 })), ["1", {}], new Proxy([1], {})][n % 10];
  say(attempt(() => sum(odd)), attempt(() => fill(odd, 2)), attempt(() => copy(odd, part)), attempt(() => copy(part, odd)), attempt(() => moved(new Attribute(part, 9), new Attribute(odd, 1), 5)));
}
function rests(x, y) { const by = y | 0; return [x % 2, x % 7, x % 1000003, x % by, (x + 0.25) % by, -x % 3]; }
for (let n = 0; n < 3000; n++) rests(n * 1e7 + 0.5, 3);
for (const x of [0, -0, 1, 6.999999999999999, 2 ** 31, 2 ** 52 - 1, 2 ** 52 - 0.5, 2 ** 52, 2 ** 53 + 2, 1e300, 5e-324, -7.5, NaN, Infinity, 4503599627370495 - 3, 3 * 2 ** 40 - 2 ** -12]) {
  for (const y of [1, 3, 10, 2 ** 31 - 1, 0, -3]) say(rests(x, y));
}
const byKind = kinds.map(() => new Function("a", "v", "a[0] = v; a[3] = a[0] + 1; a[65535] = a[3] * 1.5; a[65536] = v; return [a[0], a[3] | 0, a[1], a[2] * 2, a[65535], a[65536], a[-1], a.length];"));
for (const [k, kind] of kinds.entries()) {
  const make = n => (kind === Array || kind === List ? kind.from({ length: n }, (_, i) => i & 7) : new kind(n));
  const large = make(65540);
  for (let n = 0; n < 2500; n++) byKind[k](large, n);
  for (const n of [65540, 65537, 65536, 65535, 4, 3, 1, 0]) for (const v of [5, -1.5, NaN, "7", undefined]) say(byKind[k](make(n), v));
}
function flags(a, i) { a[i] = true; a[i + 1] = false; a[i + 2] = i > 2; return a; }
function signs(x, a) { return [(x << 24) >> 24, (x << 16) >> 16, (a[0] << 24) >> 24, (a[1] << 16) >> 16, (x << 24) >> 16, (x << 24) >>> 24, ((x & 255) << 24) >> 24, ((x & 127) << 24) >> 24]; }
for (let n = 0; n < 2500; n++) flags([{}, 1, "x", 2, 3, 4], n & 3), signs(n * 77, new Uint8Array([n, n >> 2]));
for (const i of [0, 3, 4, 5, 9, -1, 1.5]) say(flags([{}, 1, "x", 2, 3, 4], i), attempt(() => flags(Object.freeze([1, 2, 3]), i)), flags(new Uint8Array(6), i));
for (const x of [0, 127, 128, 255, 256, 32767, 32768, 65535, -128, -129, 2 ** 31, -(2 ** 31), 1.5, "200", NaN]) say(signs(x, new Uint8Array([x, x])), signs(x, new Uint16Array([x, x])), signs(x, [x, x]));
function halves(size, a) { const half = size / 2; let s = 0; for (let j = 0; j < half; j++) s += a[(j + half) & 7] + (j * half) + (half - j); return [s, 1 / (half * 0), half + 1]; }
for (let n = 0; n < 3000; n++) halves(8, [1, 2, 3, 4, 5, 6, 7, 8]);
for (const size of [8, 7, 0, -0, -4, 1, 2 ** 5 + 0.5, NaN, "6", null]) say(halves(size, [1, 2, 3, 4, 5, 6, 7, 8]));
const added = (x, y) => { const low = (x & 0xffff) + (y & 0xffff), high = (x >> 16) + (y >> 16) + (low >> 16); return (high << 16) | (low & 0xffff); };
const nearly = (x, y) => { const low = (x & 0xffff) + (y & 0xffff), high = (x >> 16) + (x >> 16) + (low >> 16); return (high << 16) | (low & 0xffff); };
const turned = (x, y) => [(x << 5) | (x >>> 27), (x >>> 1) ^ (x << 31), (x << 5) | (x >> 27), (x << 5) | (y >>> 27), (x << 5) | (x >>> 26), (x << 16) | (x >>> 16), (x << 0) | (x >>> 32)];
function mixed(x, y) { return [added(x, y), added(x, -271733879), added(5, y), nearly(x, y), turned(x, y)]; }
class Flags { constructor() { this.a = {}; this.b = "b"; this.c = 1; this.d = []; } set(x) { this.a = true; this.b = false; this.c = null; this.d = x > 2; return [this.a, this.b, this.c, this.d]; } }
for (let n = 0; n < 3000; n++) mixed(n * 104729, ~n), new Flags().set(n & 7);
for (const x of [0, -1, 0x7fffffff, -0x80000000, 0xffff, 0x10000, 2 ** 32 + 5, 1.5, undefined, "9"]) for (const y of [1, -1, 0x7fffffff, 0xffff0000, null]) say(mixed(x, y), new Flags().set(x));
globalThis.total = 0;
let kept = 0;
function outside(n, f) { for (let i = 0; i < n; i++) { total += i; if (i === 4) f(); } return total; }
for (let n = 0; n < 40; n++) {
  say(attempt(() => outside(8, () => n % 10 === 9 && Object.defineProperty(globalThis, "total", { get: () => 4, set(v) { kept = v; }, configurable: true }))), kept);
  Object.defineProperty(globalThis, "total", { value: n, writable: true, configurable: true });
}
console.log(out.join("\n"));
