// Short ways whose choice follows the data
let seed = 11;
const next = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const show = v => (Object.is(v, -0) ? "-0" : typeof v === "object" && v !== null ? JSON.stringify(v) : typeof v + " " + String(v));
const attempt = f => { try { return f(); } catch (e) { return e.name; } };
const hash = text => { let sum = 0; for (const c of text) sum = (sum * 31 + c.charCodeAt(0)) | 0; return sum; };

const kinds = {
  small: () => Math.floor(next() * 200) - 100,
  bits: () => Math.floor(next() * 2),
  large: () => (next() * 4294967296) | 0,
  unsigned: () => Math.floor(next() * 4294967296),
  fractions: () => next() * 200 - 100,
  halves: () => (Math.floor(next() * 40) - 20) / 2,
  long: () => Math.floor(next() * 2 ** 50),
};
const edges = [0, -0, 1, -1, 2 ** 31 - 1, -(2 ** 31), 2 ** 31, 2 ** 53 - 1, -(2 ** 53), 0.5, -0.5, NaN, Infinity, -Infinity, 5e-324, undefined, null, "7", "", true];
const tests = ["x < y", "x <= y", "x > y", "x >= y", "x === y", "x !== y", "!(x < y)", "!(x <= y)", "x < 0", "x > 0", "0 < x", "x >= 0", "x & 1", "!(x & 1)", "x & 6",
  "(x & 3) === 2", "x % 2 === 0", "x % 3 === 1", "x", "!x", "x < y && y < 50", "x < y || y < -50", "s < x", "x + y > 10", "(i & 1) === 0", "i === 3"];
const bodies = [
  "if (T) s += x;", "if (T) s -= y;", "if (T) s = x + s;", "if (T) { s += x; t++; }", "if (T) { t++; s += t; }", "if (T) s++; else t++;", "if (T) s += x; else s -= y;",
  "if (T) s += 2147483647; else t -= 2147483647;", "if (T) { s += x; s += y; t += s; }", "s += T ? x : y;", "s += T ? x - y : y - x;", "s += T ? -x : x;",
  "s += T ? x * 2 : y / 2;", "s = T ? s + 1 : s - 1;", "out[i] = T ? x : y;", "out[i] = T ? x : 0;", "out[i] = T ? 0 : -0;", "out[i] = T ? x | 0 : y >>> 0;",
  "out[i] = T ? 'a' : y;", "out[i] = T ? o : p;", "out[i] = T ? true : x > 3;", "out[i] = T ? -1 : x > y ? 1 : 0;", "out[i] = T ? x : y < 0 ? -y : y;",
  "if (T) { s = x; t = i; }", "if (T) { if (y > 0) s += y; else t += x; }", "if (T) { if (y > 0) { s++; } }", "{ let u = x; if (T) u = y; if (u > 5) u = 5; out[i] = u; }",
  "{ let u = x, w = y; if (T) { u = y; w = x; } out[i] = u - w; s += w; }", "s += pick(T, x, y);", "s += size(x) + size(T ? y : 1);", "out[i] = within(T ? x : y, -20, 30);",
  "out[i] = sign(T ? x : -y);", "if (T) { s ^= x; continue; } t ^= y;", "if (T) t = s; s += y;", "s = (T ? s ^ x : s + y) | 0;", "if (T) s = Math.sqrt(s * s + 1);",
];
const helpers = `const o = { a: 1 }, p = [2];
  function pick(c, x, y) { if (c) return x; return y; }
  function size(x) { if (x < 0) return -x; return x; }
  function within(x, lo, hi) { if (x < lo) return lo; if (x > hi) return hi; return x; }
  function sign(x) { if (x > 0) return 1; if (x < 0) return -1; return 0; }`;
let serial = 0;
for (const body of bodies) {
  const all = [];
  for (const test of tests) {
    for (const kind in kinds) {
      if (++serial % 3 !== 0) continue;
      const loop = serial % 2 ? `for (let i = 0; i < l.length; i++) { const x = l[i], y = m[i]; ${body} }` : `let i = -1; while (++i < l.length) { const x = l[i], y = m[i]; ${body} }`;
      const run = new Function("show", `${helpers} return (l, m, out) => { /* ${serial} */ let s = 0, t = 0; ${loop.replaceAll("T", test)} return show(s) + show(t) + out.map(show); };`)(show);
      const list = () => Array.from({ length: 70 }, kinds[kind]), go = (l, m) => attempt(() => run(l, m, l.map(() => 0)));
      for (let r = 0; r < 4; r++) all.push(go(list(), list()));
      for (const edge of edges) {
        const [l, m] = [list().slice(0, 9), list().slice(0, 9)];
        [l[2], m[4], l[6], m[6]] = [edge, edge, edge, edge];
        all.push(go(l, m));
      }
    }
  }
  console.log(body, hash(all.join()), all.at(-1).slice(0, 60));
}

function search(l, v) { let lo = 0, hi = l.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (l[mid] < v) lo = mid + 1; else hi = mid; } return lo; }
function merge(a, b) { const out = []; let i = 0, j = 0; while (i < a.length && j < b.length) out.push(a[i] <= b[j] ? a[i++] : b[j++]); return out.concat(a.slice(i), b.slice(j)); }
function divisor(a, b) { while (a !== b) { if (a > b) a -= b; else b -= a; } return a; }
function steps(n) { let k = 0; while (n !== 1) { n = n % 2 ? 3 * n + 1 : n / 2; k++; } return k; }
function partition(l, v) { let k = 0; for (let i = 0; i < l.length; i++) { const x = l[i]; l[i] = l[k]; l[k] = x; if (x < v) k++; } return k; }
function wrap(l) { let a = 0; for (const x of l) { a += x; if (a > 50) a -= 100; else if (a < -50) a += 100; } return a; }
for (const kind in kinds) {
  const all = [];
  for (let r = 0; r < 60; r++) {
    const [a, b] = [0, 1].map(() => Array.from({ length: 40 }, kinds[kind]).sort((p, q) => p - q));
    all.push(search(a, b[r % 40]), merge(a, b).join(), partition(a.slice().reverse(), b[20]), wrap(b), divisor(1 + r * 7, 1 + r * r), steps(27 + r * 100003));
  }
  console.log(kind, hash(all.join()));
}

for (const body of ["if (x > y) s += x;", "if (x >= y) s -= x;", "if (x === y) s = x + s;", "if (x < y) t++; else s += x;", "if (x <= y) t++; else s -= x;", "if (x !== y) t++; else s += x;"]) {
  const run = new Function("l", "y", "s", `let t = 0; for (let i = 0; i < l.length; i++) { const x = l[i]; ${body} } return s;`), all = [];
  for (let r = 0; r < 40; r++) all.push(run(Array.from({ length: 80 }, kinds.fractions), 0.25, 0.5));
  for (const from of [-0, 0, 0.5, NaN, -Infinity]) for (const l of [[0.5, 1.5], [-0, 0.5], [0, -0], [NaN, 0.5], [Infinity, 1e300]]) for (const y of [1000.5, -0, -1000.5, NaN]) all.push(run(l, y, from));
  console.log(body, hash(all.map(show).join()));
}

function grid(rows, n, a, b) { let s = 0; for (let i = 0; i < rows; i++) { let k = n; if (k > 0) { let j = 0; do s += a[j] * b[j++]; while (--k > 0); } s += i; } return s; }
function banded(rows, o) { let s = 0; for (let i = 0; i < rows; i++) { if (o.on !== 0) s += o.list[i & 3].x; else s -= 1; for (let j = 0; j < 2; j++) s += j; } return s; }
function bump(l, from, to) { for (let i = from; i < to; i++) l[i] = l[i] + 1; return l; }
const rest = [];
for (let r = 0; r < 300; r++) rest.push(grid(5, 3, [1, 2, 3], [4, 5, r]), banded(6, { on: 1, list: [{ x: 1 }, { x: 2 }, { x: 3 }, { x: r }] }), bump([1, 2, 3], 0, 3));
rest.push(grid(5, 0, null, undefined), grid(0, 3, null, 7), grid(2, -1, "ab", {}), attempt(() => grid(2, 1, null, [1])), grid(2, 2, "12", [1, 2]), banded(3, { on: 0, list: null }), banded(0, { on: 1, list: null }));
rest.push(attempt(() => banded(1, { on: 1, list: null })), bump([], 0, 2), bump([1], 0, 3), bump([1, , 3], 0, 3), attempt(() => bump(Object.freeze([1, 2]), 0, 2)), bump([0.5, "a"], -1, 2), bump(new Uint8Array(2), 0, 4));
console.log(hash(rest.join()), rest.slice(-14).join("|"));
