// Whole numbers beyond 32 bits that go round loops
const show = v => (Object.is(v, -0) ? "-0" : String(v));
function sumTo(from, step, n) { let s = from; for (let i = 0; i < n; i++) s += step + i; return s; }
function downFrom(from, step, n) { let s = from; for (let i = 0; i < n; i++) s -= step; return s; }
function collatz(n) { let s = 0, most = n; while (n !== 1 && s < 2000) { n = n % 2 ? 3 * n + 1 : n / 2; if (n > most) most = n; s++; } return s + ":" + most + ":" + show(n); }
function halves(n, k) { for (let i = 0; i < k; i++) n = n % 3 ? n / 4 : n * 5 + 1; return n; }
function powers(x, by, n) { for (let i = 0; i < n; i++) x = (x % 7) + x * by; return x; }
function fib(n) { let a = 0, b = 1; for (let i = 0; i < n; i++) { const c = a + b; a = b; b = c; } return a; }
function nested(rows, from) { let s = from; for (let r = 0; r < rows.length; r++) { const row = rows[r]; for (let i = 0; i < row.length; i++) s += row[i]; } return s; }
function escapes(n, into, f) { let s = 2 ** 31 - 9; for (let i = 0; i < n; i++) { s += i; into[i & 3] = s; f(s, i); } return s; }
const out = [];
for (let n = 0; n < 400; n++) {
  const late = n > 300, k = n % 8;
  out.push(sumTo(2 ** 31 - 50, 3, 40), sumTo(late ? 2 ** 53 - 900 : 5, late ? 7 : 2 ** 30, 50), sumTo(n === 350 ? 0.5 : -(2 ** 31), -(2 ** 30), 30));
  out.push(show(downFrom(n === 360 ? -0 : 0, late ? 0 : 2 ** 30, 20)), downFrom(late ? -(2 ** 53) + 40 : 7, late ? 3 : 2 ** 29, 30));
  out.push(collatz(n === 380 ? 2 ** 53 - 1 : n === 381 ? -6 : n === 382 ? 7.5 : 113383 + n), show(halves(late ? [0, -0, -64, 6, 2 ** 40, 2 ** 52, 1, 9][k] : 3 * 2 ** 34, late ? 3 : 1)));
  out.push(show(powers(late ? -k : 3, 9, late ? 30 : 12)), fib(late ? 90 : 70));
  out.push(nested([new Int32Array(9).fill(2 ** 31 - 1), new Int32Array(k).fill(-(2 ** 31)), late ? new Int32Array(1) : new Int32Array(30).fill(n << 22)], n === 390 ? "x" : n === 391 ? 0.25 : 0));
  out.push(nested([[2 ** 30, 2 ** 30, 2 ** 30], [n, n === 370 ? 0.5 : 1, n === 371 ? undefined : 2]], 0));
  const into = [[0, 0, 0, 0], new Float64Array(4), new Int32Array(4), new Uint8Array(4)][n & 3];
  try { out.push(escapes(30, into, (s, i) => { if (n === 333 && i === 20) throw new Error("at " + s); }), into.join()); } catch (e) { out.push(e.message); }
}
let h = 0;
for (const c of out.join()) h = (h * 31 + c.charCodeAt(0)) % 1000000007;
console.log(h, out.slice(-40).join());

const made = (by, how) => new Function("x", "y", `const p = x * 1048576 + y; return ${how.replaceAll("by", by)};`);
for (const how of ["p % by", "Math.floor(p / by)", "(p / by) | 0", "(p / by) >>> 0", "(y >>> 0) % by", "Math.floor((y >>> 0) / by)", "((y >>> 0) / by) | 0"]) {
  const all = [];
  for (const by of [1, 2, 3, 4, 5, 7, 10, 255, 256, 65535, 65537, 1000000007, 2 ** 31 - 1, 2 ** 31, 2 ** 31 + 1, 2 ** 32 - 1, 2 ** 32, 2 ** 32 + 1]) {
    const f = made(by, how);
    let sum = 0;
    for (let i = 0; i < 300; i++) sum = (sum * 3 + f((Math.imul(i, 0x9e3779b1) >>> 1) | 0, Math.imul(i, 0x85ebca6b) >> (i & 15))) % 9007199254740881;
    all.push(sum, f(2 ** 31 - 1, 1048575), f(by & 0xffff, -1), show(f(0, 0)), show(f(-by & 0xfff, 0)), show(f(-1, 0)), show(f(-(2 ** 31), -by | 0)), show(f(0.5, 0)));
  }
  console.log(how, all.join());
}

function lehmer(seed, n) { let x = 0; for (let i = 0; i < n; i++) { seed = (seed * 16807) % 2147483647; x ^= seed; } return x + ":" + show(seed); }
function rounded(seed, n) { for (let i = 0; i < n; i++) seed = (seed * 1103515245 + 12345) % 2147483648; return seed; }
function squares(a) { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * a[i]; return s; }
function either(n, a) { let x = 0; for (let i = 0; i < n; i++) x = i & 1 ? a[i & 3] : -i; return x; }
function picks(n, a) { let at = 2 ** 32; for (let i = 0; i < n; i++) { at += i; switch (at % 3) { case 0: at += a[at % 4]; break; case 1: at -= 1; } } return at; }
for (let n = 0, u = new Uint32Array([4e9, 1, 2 ** 31, 7]); n < 200; n++) {
  const all = [lehmer(n === 190 ? -5 : n === 191 ? 0 : n + 1, 50), rounded(n, 50), squares(new Int32Array(20).fill(n > 180 ? 2 ** 30 + n : 70000 + n)), either(20 + (n & 1), u), picks(30, u)];
  if (n % 50 === 0 || n > 185) console.log(all.join());
}

function keccak(s) { const b = new Uint32Array(4); for (let r = 0; r < 3; r++) { for (let x = 0; x < 4; x++) b[x] = s[x] ^ r; for (let x = 0; x < 4; x++) s[x] = (s[x] ^ (~b[(x + 1) % 4] & b[(x + 2) % 4])) + 0x9e3779b9; } return s; }
function passes(list, f) { let n = 0; for (const a of list) { const t = a.k + 1; n += t; } for (const b of list) for (const c of b.in) n += f(c); return n; }
{
  const s = new Uint32Array([1, 2, 3, 4e9]), list = Array.from({ length: 9 }, (_, k) => ({ k, in: [k, k + 1] })), said = [];
  const own = { *[Symbol.iterator]() { try { yield 1; yield 2; } finally { said.push("closed"); } } };
  for (let n = 0; n < 500; n++) {
    keccak(s);
    if (n === 400) list[3].in = own;
    try { said[0] = passes(list, c => { if (n > 490 && c === 1 && n & 1 && list[0].in.length) throw new Error("c"); return c; }); } catch (e) { said.push(e.message); list[0].in = list[1].in = []; }
    try { if (n > 495) passes(list, c => { if (c === 1) throw new Error("d"); return c; }); } catch (e) { said.push(e.message); }
  }
  console.log(s.join(), said.length, said.slice(0, 2).join(), said.slice(-6).join());
}

function unsigned(s, from) { let h = 5381, g = from; for (let i = 0; i < s.length; i++) (h = ((h << 5) + h + s.charCodeAt(i)) >>> 0), (g = (g + h) >>> 0); return h + ":" + g + ":" + h / 4; }
function ring(at, step, size, n) { let s = 0; for (let i = 0; i < n; i++) (at = (at + step) % size), (s += at); return show(at) + ":" + show(s); }
function modular(q, step, n) { for (let i = 0; i < n; i++) q = (q + step) % 1000000007; return q; }
function halfway(q, step, n) { for (let i = 0; i < n; i++) q = (q + (step & 0xffff)) % 1073741825; return q; }
function parted(n, k) { let s = 0; for (let i = 0; i < k; i++) (n = n % 2 === 0 ? n / 2 : n * 3 + 1), (s += n); return show(n) + ":" + show(s); }
function rising(n, by, k, into) { for (let i = 0; i < k; i++) (n = n * by + i), (into[i & 1] = n); return n; }
{
  const said = [], into = [0, 0];
  for (let n = 0; n < 600; n++) {
    const late = n > 500, k = n % 10;
    said.push(unsigned("The quick brown fox".slice(k), late ? [-1, 0.5, 2 ** 32, "7", -0, NaN, 3, 2 ** 31, null, 2 ** 53][k] : n));
    said.push(ring(late ? [0, -0, -7, 2 ** 31 - 9, 1.5, 9, 9, 9, 9, 9][k] : k, late ? [0, 0, 1, 5, 1, 10, 11, 25, 2 ** 30, -3][k] : 3, late && k === 9 ? -4 : 10, 9));
    said.push(show(modular(late ? [0, -0, -5, 1000000006, 2000000013, 2000000014, 2147483647, 7.5, 2 ** 40, 1][k] : n * 1e6, late ? [0, 0, 1, 1, 0, 0, 0, 1, 1, 2147483646][k] : 999999999 - n, 7)));
    said.push(halfway(late ? 2147483647 - k * 30000 : n << 20, n * 977, 9));
    said.push(parted(late ? [0, -0, -6, 2 ** 48, 2 ** 48 + 1, 2 ** 52 + 1, 2 ** 53, 2.5, -(2 ** 47) - 1, 1e300][k] : 113383 + n, 40));
    said.push(rising(late ? -n : n, late ? [3, 7, 11, 1.5, -3, 0, 2 ** 20, 5, 1, -1][k] : 3, late ? 40 : 22, into), into.join());
  }
  let all = 0;
  for (const c of said.join()) all = (all * 31 + c.charCodeAt(0)) % 1000000007;
  console.log(all, said.slice(-70).join());
}
for (const by of [3, 10, 2 ** 31 - 1, 2 ** 31, 2 ** 31 + 1, 2 ** 32 - 5, 2 ** 32, 2 ** 32 + 1, 2 ** 40]) {
  const said = [];
  for (const x of [0, -0, -1, 0.5, 2 ** 53 + 2, 2 ** 61 - 256, 2 ** 61, 2 ** 62 + 2 ** 20, 2 ** 63 - 1024, 2 ** 63, 2 ** 64, 1e300, Infinity, -Infinity, NaN]) {
    const f = new Function("s", "a", "n", `for (let i = 0; i < n; i++) s = (s * a + 12345) % ${by}; return s;`), g = new Function("x", "y", `return (x * y) % ${by};`);
    for (let n = 0; n < 200; n++) said[n & 3] = f(n + 40, 1103515245, 5) + g(n * 7e8 + 1, 1234567);
    said.push(show(g(x, 1)), show(g(x, -1)), show(f(x, 1, 1)));
  }
  console.log(by, said.join());
}

function stepper(s, by) { return () => (s = (s * by + 1013904223) % 4294967296); }
function adder(s) { return k => (s += k); }
function drawn(next, n, meddle) { let x = 0; for (let i = 0; i < n; i++) { x = (x + next(i * 2 ** 20)) % 65521; if (meddle === i) next(0.5); } return x; }
function checksum(a, b, n) { for (let i = 0; i < n; i++) (a = (a + (i & 255)) % 65521), (b = (b + a) % 65521); return show(a) + ":" + show(b); }
function round(at, n) { let s = 0; for (let i = 0; i < n; i++) { if (i === 30) { at += 25; continue; } at = (at + 1) % 10; s += at; } return s; }
class Counter { constructor(n) { this.n = n; } many(k) { for (let i = 0; i < k; i++) this.n = (this.n * 33 + i) >>> 0; return this.n; } }
{
  const said = [], odd = [0, -0, -1, 65520, 65521, 2 ** 31, 2 ** 32, 2 ** 53, 0.5, "3", NaN, undefined];
  for (let n = 0; n < 500; n++) {
    const late = n > 400, it = late ? odd[n % 12] : n;
    said.push(drawn(stepper(it, 1664525), 20, -1), drawn(adder(late ? it : 2 ** 31 + n), 20, n > 450 ? 7 : -1), drawn(late && n & 1 ? Math.abs : stepper(n, late ? 2 ** 30 : 5), 9, -1));
    said.push(checksum(it, late ? odd[(n * 5) % 12] : 0, 30), round(it, late ? 40 : 20), new Counter(it).many(12));
  }
  let all = 0;
  for (const c of said.join()) all = (all * 31 + c.charCodeAt(0)) % 1000000007;
  console.log(all, said.slice(-72).join());
}

function prefix(p, a, from, to) { for (let i = from; i < to; i++) p[i + 1] = p[i] + a[i]; return show(p[to]); }
function backwards(p, a, from) { for (let i = from; i > 0; i -= 2) p[i - 2] = p[i] * 3 + a[i]; return show(p[0]); }
function atTimes(p, n, f) { for (let i = 1; i < n; i++) { const was = p[i - 1]; if (i % 3) p[i] = was + 1; else f(p, i); } return p.join(); }
function twoStores(p, q, n) { for (let i = 1; i < n; i++) { p[i] = p[i - 1] + 2; q[i] = i * 7; } return p.join(); }
function again(p, i, v) { p[i] = v; const x = p[i]; p[i + 1] = x; return show(p[i]) + show(p[i + 1]) + show(p[i + 1 - 1]); }
function distance(s, t) { let prev = [], cur = []; for (let j = 0; j <= t.length; j++) prev[j] = cur[j] = j; for (let i = 1; i <= s.length; i++) { cur[0] = i; for (let j = 1; j <= t.length; j++) cur[j] = Math.min(cur[j - 1] + 1, prev[j] + 1, prev[j - 1] + (s[i - 1] === t[j - 1] ? 0 : 1)); [prev, cur] = [cur, prev]; } return prev[t.length]; }
for (const make of [n => Array.from({ length: n }, (_, i) => i), n => Array.from({ length: n }, (_, i) => i + 0.5), n => Int32Array.from({ length: n }, (_, i) => i << 26), n => Float64Array.from({ length: n }, (_, i) => i / 4), n => Uint8Array.from({ length: n }, (_, i) => i * 40), n => Float32Array.from({ length: n }, (_, i) => i / 3), n => Uint32Array.from({ length: n }, (_, i) => i * 4e8)]) {
  const [f, g, h, k, m] = [prefix, backwards, atTimes, twoStores, again].map(it => new Function("show", `return ${it}`)(show)), said = [];
  for (let n = 0; n < 300; n++) {
    const late = n > 250, [p, a] = [make(12), make(12)], view = ArrayBuffer.isView(p) ? new p.constructor(p.buffer, p.BYTES_PER_ELEMENT) : p;
    if (late && n % 5 === 0) p[3] = [undefined, "x", -0, NaN, 2 ** 31, null][n % 6];
    said.push(f(p, late && n & 1 ? view : a, late ? (n % 7) - 1 : 0, late ? 8 + (n % 6) : 10), g(p, a, late ? 9 + (n % 4) : 10));
    said.push(h(make(9), late ? 11 : 9, late ? (q, i) => (n & 1 && q.pop ? (q.length = 4) : (q[i] = q[i - 1] = -i)) : (q, i) => void (q[i] = 5)), k(p, late ? view : a, 8));
    said.push(m(p, late ? (n % 14) - 1 : 2, late ? [1.5, -0, 2 ** 32 + 1, "7", NaN, -1, {}, 300][n % 8] : n), distance("kitten".repeat(1 + (n & 1)), late ? "" : "sitting"));
  }
  let all = 0;
  for (const c of said.join()) all = (all * 31 + c.charCodeAt(0)) % 1000000007;
  console.log(all, said.slice(-12).join());
}

function halved(x, y) { const a = (x << 15) >> 15, b = (y << 15) >> 15; return Math.floor((a * a) / 2) + " " + show(Math.floor((a * b + 1) / 2)) + " " + ((a * a) % 4294967296); }
function digits(from, i) { let n = from + i, all = 0, k = 0; while (n > 0 && k++ < 30) (all += n % 10), (n = Math.floor(n / 10)); return show(all) + " " + show(n); }
function common(x, y, i) { let a = x + i, b = y - i, k = 0; while (b !== 0 && k++ < 60) { const t = a % b; a = b; b = t; } return show(a) + " " + show(b); }
function stamps(from, n) { let x = 0, t = from * 1; for (const end = t + n; t < end && n-- > 0; t++) x += Math.floor(t / 86400000) + (t % 1000); return show(x) + " " + show(t); }
function parts(n, by) { let s = 0; for (let i = 0; i < 9; i++) (s += Math.floor(n / by) + (n % by)), (n = n + 2 ** 33); return show(s); }
function hashed(h, n, by) { for (let i = 0; i < n; i++) h = (h * 33 + (i & 127)) % by; return show(h); }
function unsignedFrom(h, n) { for (let i = 0; i < n; i++) h = (h * 1664525 + 1013904223) >>> 0; return show(h); }
{
  const said = [], odd = [0, -0, -1, 65536, -65536, 2 ** 31, 2 ** 32, 2 ** 48, 2 ** 48 + 1, 2 ** 53 - 1, 2 ** 53, -(2 ** 40), 2 ** 40 + 0.5, 0.5, NaN, Infinity, "7", undefined, 1e21];
  for (let n = 0; n < 700; n++) {
    const late = n > 500, [x, y] = [odd[n % 19], odd[(n * 7) % 19]];
    said.push(halved(late ? x : 60000 + n, late ? y : 61000 + n), digits(late ? x : 123456789012, late && n & 1 ? 0 : n), common(late ? x : 123456789012, late ? y : 9876543210, late && n & 1 ? 0 : n));
    said.push(stamps(late ? x : 1700000000000 + n, 20), parts(late ? x : 2 ** 40 + n, late ? y : 1000 + n), hashed(late ? x : n, 20, late ? y : 4294967296), unsignedFrom(late ? x : 2 ** 31 + n, late ? n & 3 : 9));
  }
  let all = 0;
  for (const c of said.join()) all = (all * 31 + c.charCodeAt(0)) % 1000000007;
  console.log(all, said.slice(-133).join());
}

function cross(out, a, b) { const ax = a[0], ay = a[1], az = a[2], bx = b[0], by = b[1], bz = b[2]; out[0] = ay * bz - az * by; out[1] = az * bx - ax * bz; out[2] = ax * by - ay * bx; return show(out[0]) + show(out[1]) + show(out[2]) + show(a[1]) + show(b[0]); }
function turned(p, q, i) { p[0] = q[1] + 1; p[1] = q[0] + 2; p[i] = 7.5; q[2] = p[0] + p[1]; p[i + 1] = 3; return show(p[0]) + show(p[1]) + show(p[2]) + show(p[i]) + show(q[1]) + show(q[2]); }
function between(p, f) { const x = p[0] + p[1] + p[2]; f(p); const y = p[0] + p[1] + p[2]; p[0] = y; p[1] = x; p[2] = x - y; f(p); return show(p[0]) + show(p[1]) + show(p[2]); }
function grown(p, n) { let s = ""; for (let i = 0; i < n; i++) { p[0] = i; p[1] = i + 0.25; p[2] = p[3]; s += show(p[0]) + show(p[2]); if (p.push) p.push(i), (p[1] = p[4]), (s += show(p[1]) + show(p[0]) + show(p[3])); } return s; }
const fixedOnes = [new Float64Array(4), new Float32Array(4), new Int32Array(4), new Uint8Array(4)];
for (const [k, T] of [Float64Array, Float32Array, Int32Array, Uint8Array, Array, Int16Array].entries()) {
  const [f, g, h, m] = [cross, turned, between, grown].map(it => new Function("show", `return ${it}`)(show)), said = [];
  const same = new Function("show", "p", "return (x, i) => { p[0] = x; p[1] = x * 3; p[3] = p[0] - p[1]; p[i] = 1; return show(p[0]) + show(p[1]) + show(p[2]) + show(p[3]) + show(p[4]); }")(show, fixedOnes[k & 3]);
  const make = (n, size) => T.from({ length: size }, (_, i) => n * 1.1 + i * 77.7);
  for (let n = 0; n < 300; n++) {
    const late = n > 220, [a, b, c] = [make(n, late ? n % 6 : 4), make(n + 1, 4), make(n + 2, late ? (n * 3) % 7 : 4)];
    const view = late && b.buffer ? new T(b.buffer, T.BYTES_PER_ELEMENT * (n % 3)) : b;
    if (late && n % 7 === 0) b[1] = [NaN, -0, "x", undefined, 2 ** 40, Infinity][n % 6];
    said.push(f(late && n & 1 ? b : a, b, late && n & 2 ? view : c), g(late && n & 1 ? view : a, b, late ? (n % 5) - 1 : 2), m(make(n, late ? n % 6 : 5), 3), same(n + 0.3, late ? n % 6 : 2));
    said.push(h(c, late ? p => (p.buffer ? n % 3 === 0 && !p.buffer.detached && p.buffer.transfer() : (p.length = n % 4)) : p => void (p[1] = 2)));
  }
  let all = 0;
  for (const c of said.join()) all = (all * 31 + c.charCodeAt(0)) % 1000000007;
  console.log(all, said.slice(-10).join());
}
