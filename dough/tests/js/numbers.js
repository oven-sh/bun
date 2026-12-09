// Numbers and typed arrays that behave for a long time, and then do not. The profile is only of the first part.
const out = [];
const show = x => (Object.is(x, -0) ? "-0" : String(x));
const say = (...a) => out.push(a.map(show).join(" "));
const attempt = f => { try { return f(); } catch (e) { return e.name; } };
const late = n => n > 150;
const nothing = () => {};

const heap = new ArrayBuffer(256);
const heap8 = new Int8Array(heap), heapU8 = new Uint8Array(heap), heap16 = new Int16Array(heap), heapU16 = new Uint16Array(heap);
const heap32 = new Int32Array(heap), heapU32 = new Uint32Array(heap), heapFloat = new Float32Array(heap), heapDouble = new Float64Array(heap);
const other = new Int32Array(8), odd = new Uint8Array(7), part = new Int32Array(heap, 16, 4);
let swapped = new Int32Array(8);

function mixed(p, v) {
  heap32[p >> 2] = v;
  heap16[(p + 4) >> 1] = v + 1;
  heap8[p + 6] = v - 1;
  return heapU32[p >> 2] + heapU16[(p + 4) >> 1] + heapU8[p + 6] + other[p >> 4];
}
function neighbours(a, i) { return [a[i - 1], a[i], a[i + 1], a[i + 2]].map(show).join(); }
function around(a, i, f) { const before = a[i]; f(a); a[i + 1] = 5; return show(before) + show(a[i]) + show(a[i + 1]) + a.length; }
function aroundHeap(i, f) { const before = heap32[i]; f(); heap32[i + 1] = 5; return show(before) + show(heap32[i]) + show(heapFloat[i + 1]) + heap32.length; }
function inLoop(n, f) { let t = 0; for (let i = 0; i < n; i++) { t += heapU8[i] | 0; if (i === 3) f(); heap8[i] = i; } return t; }
function fromSwapped(i, f) { const x = swapped[i]; f(); return show(x) + show(swapped[i]); }
function constants(a) { return show(a[6]) + show(a[3]) + show(a[0]) + show(a[7]); }
function upToLength(a) { let t = 0; for (let i = 0; i < a.length; i++) t += a[i]; return t; }
function floats(i) { const x = heapFloat[i], y = heapDouble[i]; return [x, y, x + y, x * 2, -x, x | 0, x < y, x === x, [x][0], { y }.y, typeof (x - y)].map(show).join(); }
function carried(n) { let t = 0; for (let i = 0; i < n; i++) t = t * 0.5 + heapFloat[i]; heapDouble[20] = t; heapFloat[42] = t; return [t]; }
function passes(i) { return show(heapFloat[i]) + Math.sqrt(heapFloat[i]) + Math.abs(heapDouble[i]) + Math.floor(heapFloat[i]); }
function asIndex(a, i) { return a[heapFloat[i]]; }

function sum3(a, b, c) { return a + b + c; }
function later(a, b, f) { const s = a + b; if (f(s)) return s; return [s - b]; }
function compares(a, b, c) { return a + b < c ? 1 : a - b === c ? 2 : a + 1 > c ? 3 : 4; }
function walks(list, from, n) { let t = 0, j = from; while (n-- > 0) t += list[j++] | 0; return t + ":" + j; }
function pre(list, from, n) { let t = 0, j = from; for (let i = 0; i < n; i++) t += list[++j] | 0; return t + ":" + j; }
function joins(a, b, c) { let s = a + b; if (c) s = s - 1; return s * 2; }
function counts(from, to) { let n = 0; for (let i = from; i <= to && n < 5; i++) n++; return n; }
function stores(list, a, b) { list[a + b] = a - b; return list.length; }
function storesProduct(list, a, b) { list[0] = a * b; return list[0]; }
function unsigned(a, b) { const u = a >>> 0; return u < b ? u : u + 1; }
function ranges(x, y) { return [(x >> 2) + 3, (x >>> 3) - 1, (x & 255) << 4, ((x & 15) | (y & 240)) + 1, (x & 1023) % 7, (x << 1) + 1, ((x & 7) ^ (y & 3)) * 3].join(); }
function throwsWith(a, b, f) { let s = a + b; try { f(); } catch { return s; } return s - 1; }

const MAX = 2147483647, MIN = -2147483648;
const extremes = [MAX, MIN, MAX - 1, MIN + 1, -1, 2 ** 30, 2 ** 32, 2 ** 53, 0.5, -0, NaN, "3", undefined, 255, 256, 63, 64];
const patterns = [0xffffffff, 0x7fc00001, 0xfffe0000, 0xfffc0000, 0x7ff00001, 0xfff80000, 0xffff0001];
const victims = [
  () => new Int32Array(8), () => new Int32Array(new ArrayBuffer(64), 8, 4), () => new Float64Array(8), () => new Uint8Array(3), () => [1, 2, 3],
  () => new Int32Array(new ArrayBuffer(32, { maxByteLength: 64 })), () => new Int32Array(0), () => new Int32Array(new SharedArrayBuffer(32)),
  () => new Int32Array(new ArrayBuffer(34), 0, 8), () => new BigInt64Array(2), () => new Uint8ClampedArray(8), () => "text",
];
const blows = [
  a => a.buffer?.transfer?.(), a => a.buffer?.resize?.(8), a => a.buffer?.resize?.(64), a => a.buffer?.transfer?.(4), nothing,
  a => a.buffer && structuredClone(a.buffer, { transfer: [a.buffer] }),
];

for (let round = 0; round < (process.env.DOUGH_PROFILE ? 150 : 330); round++) {
  const k = round - 151;
  const x = late(round) ? extremes[k % extremes.length] : round & 31;
  const y = late(round) ? extremes[((k / extremes.length) | 0) % extremes.length] : 2;
  const a = late(round) ? victims[k % victims.length]() : new Int32Array(8).fill(round);
  const blow = late(round) ? blows[((k / victims.length) | 0) % blows.length] : nothing;
  const list = [1, 2, 3, 4, 5, 6, 7, 8];
  heapFloat[10] = 1.5, heapDouble[10] = 2.25, heapFloat[11] = 2;
  if (late(round)) heapU32[10] = heapU32[21] = heapU32[3] = patterns[k % patterns.length];
  say(mixed(x, round), mixed(x, y), neighbours(heap32, 1 + x), neighbours(odd, 1 + (x & 3) + (late(round) ? 3 : 0)), neighbours(part, 1), neighbours(list, 1 + (late(round) ? x : 0)));
  say(attempt(() => constants(a)), attempt(() => upToLength(a)), attempt(() => around(a, 2, blow)), attempt(() => constants(a)), attempt(() => upToLength(a)));
  say(floats(10), carried(12), passes(10), asIndex(list, late(round) ? 10 + (k & 1) : 11), heapDouble[20], heapFloat[42]);
  say(fromSwapped(2, round > 200 ? () => { swapped = victims[k % victims.length](); } : nothing));
  say(aroundHeap(5, round === 290 ? () => heap.transfer() : nothing), inLoop(8, round === 240 ? () => other.buffer.transfer() : nothing));
  say(sum3(x, y, -y), later(x, y, s => s > 20), compares(x, y, 9), compares(y, x, x), joins(x, y, round & 1), counts(x, late(round) ? MAX : 40));
  say(walks(list, late(round) ? x : 1, 3), pre(list, late(round) ? x : 1, 3), walks(heap32, x, 3), pre(heapU8, x, 3));
  say(attempt(() => stores(other, x & (late(round) ? -1 : 3), y)), attempt(() => stores([1, 2, 3, 4, 5, 6], late(round) && x > 300 ? -x : late(round) ? x : x & 3, y & 3)));
  say(attempt(() => storesProduct(late(round) ? victims[k % victims.length]() : other, late(round) ? 0 : x, late(round) ? -1 : y)), unsigned(x, y), ranges(x, y));
  say(throwsWith(x, y, round & 1 ? nothing : () => { throw 1; }));
}
console.log(out.join("\n"));
