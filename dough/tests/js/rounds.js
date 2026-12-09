// Loops whose indices are tested before they start, and instructions that are done again by the interpreter. The profile is only of the first part.
const out = [];
const show = x => (Object.is(x, -0) ? "-0" : typeof x === "object" && x !== null ? Array.prototype.join.call(x) : String(x));
const say = (...a) => out.push(a.map(show).join(" "));
const attempt = f => { try { return f(); } catch (e) { return e.name; } };
const late = n => n > 150;
let calls = 0;
const counted = v => ({ valueOf() { calls++; return v; } });

function up(a, from, to) { let t = 0; for (let i = from; i < to; i++) t = (t * 3 + a[i]) | 0; return t; }
function upTo(a, from, to) { let t = 0; for (let i = from; i <= to; i++) t = (t * 3 + a[i]) | 0; return t; }
function down(a, from, to) { let t = 0; for (let i = from; i >= to; i--) t = (t * 3 + a[i]) | 0; return t; }
function downTo(a, from, to) { let t = 0; for (let i = from; i > to; --i) t = (t * 3 + a[i - 1]) | 0; return t; }
function turned(a, from, to) { let t = 0; for (let i = from; to > i; i++) t = (t * 3 + a[i + 2] - a[i]) | 0; return t; }
function limbs(a, i, x, w, j, c, n) {
  const xl = x & 0x3fff, xh = x >> 14;
  while (--n >= 0) {
    let l = a[i] & 0x3fff;
    const h = a[i++] >> 14, m = xh * l + h * xl;
    l = xl * l + ((m & 0x3fff) << 14) + w[j] + c;
    c = (l >> 28) + (m >> 14) + xh * h;
    w[j++] = l & 0xfffffff;
  }
  return c + " " + i + " " + j + " " + n;
}
function copy(to, at, from, start, n) { let k = 0; for (; k < n; k++) to[at + k] = from[start + k]; return k; }
function pixels(p, n) { let r = 0, i = 0, k = 0; for (; k < n; k++, i += 4) { r += p[i] + p[i + 3]; p[i + 1] = r; } return r + " " + i; }
function against(a, b, n) { let t = 0; for (let i = 0, j = n - 1; i < n; i++, j--) t = (t + a[i] * b[j]) | 0; return t; }
function skips(a, n) { let t = 0; for (let i = 0; i < n; i++) { if (a[i] & 1) continue; t += a[i + 1]; } return t; }
function leaves(a, n, stop) { let i = 0; for (; i < n; i++) { if (a[i] === stop) break; } return i; }
function jumps(a, n) { let t = 0; for (let i = 0; i < n; i++) { t += a[i]; if (a[i] === 5) i += 2; } return t; }
function shrinks(a, n) { let t = 0; for (let i = 0; i < n; i++) { t += a[i]; if (a[i] === 5) n -= 3; } return t; }
function fixed(a, n, k) { let t = 0; for (let i = 0; i < n; i++) t += a[k] * a[i]; return t; }
function afterwards(a, n) { let i = 0, t = 0; do { t += a[i]; } while (++i < n); return t + " " + i; }
function overwrites(a, n) { for (let i = 0; i < n; i++) a[i] = (a[i] + 1) | 0; return a; }
function again(a, b, c, log) { let x = a + 1; const y = x * b; log.n++; x = x - c; const z = (y + x) | 0; return x + " " + y + " " + z + " " + log.n; }
function swaps(a, b, n) { for (let i = 0; i < n; i++) { const t = a; a = b + i; b = t; } return a + " " + b; }
function caught(a, i) { let x = i + 1; try { x = x * 2; x += a[i].length; } catch { x = -x; } return x; }
function* yields(a, n) { let t = 0; for (let i = 0; i < n; i++) { t += a[i]; if (i === 3) t += yield t; } return t; }
const edges = [0, 1, -1, -2, 11, 12, 13, 14, 2 ** 31 - 1, -(2 ** 31), 2 ** 31 - 2, 1.5, 2 ** 31, NaN];
const lists = [n => Array.from({ length: n }, (_, i) => i + 1), n => Int32Array.from({ length: n }, (_, i) => i + 1), n => Uint8Array.from({ length: n }, (_, i) => i + 1)];
const spoil = [a => a, a => ((a[4] = 0.5), a), a => ((a[7] = counted(3)), a), a => (Reflect.deleteProperty(a, 5), a), a => ((a[2] = 2 ** 31 - 1), a), a => ((a[9] = { keep: 1 }), a), a => ((a[0] = "1"), a)];

for (let round = 0; round < (process.env.DOUGH_PROFILE ? 150 : 700); round++) {
  const k = round - 151;
  const make = n => (late(round) ? spoil[k % 7](lists[k % 5 === 4 ? 1 + (k & 1) : 0](n)) : lists[0](n));
  const edge = (usual, shift) => (late(round) && (k >> shift) % 3 !== 0 ? edges[(k + shift * 5 + (k / 14 | 0) * shift) % edges.length] : usual);
  const near = (x, y) => (Math.abs(x - y) < 100 ? [x, y] : [x, x + 5]);
  const [from, to] = near(edge(1, 0), edge(10, 1));
  const n = Math.min(edge(10, 2), 20);
  say(up(make(12), from, to), upTo(make(12), from, Math.min(to, 2 ** 31)), down(make(12), to, from), downTo(make(12), to, from), turned(make(12), from, to));
  const w = make(14);
  say(limbs(make(12), edge(0, 0), late(round) ? (k * 7654321) | 0 : 123456789, w, edge(2, 1), edge(0, 3), n), w.slice(0, 20));
  const target = make(12);
  say(attempt(() => copy(target, Math.min(edge(1, 1), 30), make(12), edge(2, 0), n)), target.slice(0, 40), pixels(new Uint8ClampedArray(late(round) ? 30 + (k % 14) : 40).fill(3), n));
  say(against(make(12), make(late(round) ? 6 + (k % 7) : 12), n), skips(make(12), n), leaves(make(12), late(round) ? 40 : 12, edge(9, 0)), jumps(make(12), n), shrinks(make(12), n));
  say(fixed(make(12), n, edge(3, 0)), afterwards(make(12), n), overwrites(make(12), n), calls);
  say(again(edge(1, 0), edge(2, 1), late(round) && k & 1 ? counted(4) : edge(3, 2), { n: 0 }), swaps(edge(1, 0), edge(2, 1), n), caught(["ab", "c"], edge(1, 0)), calls);
  const g = yields(make(12), n);
  say(g.next().value, g.next(edge(1, 1)).value);
}
console.log(out.join("\n"));

// The interpreter comes back into the inner loop, and what that does not write is another value the next time.
let keys = "";
for (const make of [Uint8Array, Int8Array, Uint16Array, Int16Array, Uint32Array, Int32Array, Float32Array, Float64Array, Uint8ClampedArray, Array, String]) {
  const made = make === String ? "abc" : make === Array ? [1, 2, 3] : new make(3);
  let some = "";
  for (const key in made) some += key;
  keys += some + ",";
}
console.log(keys);
{
  let seed = 12345, sum = 0;
  const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (let i = 0; i < 300; i++) sum += Math.floor(next() * 1000);
  console.log(sum, seed);
}
