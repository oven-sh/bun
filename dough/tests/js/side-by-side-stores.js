// Numbers that are stored next to each other, and what may come between them.
class V { constructor(x, y, z, w) { this.x = x; this.y = y; this.z = z; this.w = w; } }
const bodies = [
  "t.x = a.x + b.x; t.y = a.y + b.y; t.z = a.z + b.z;", "t.y = a.y * k; t.x = a.x * k;", "t.x = a.y * k; t.y = a.x * k;", "t.x = a.x + k; t.y = t.x * b.x;", "t.x += b.x * k; t.y += b.y * k; t.z += b.z * k; t.w += k;",
  "t.z = a.x / 3; t.w = b.w / 7; t.x = a.z / 9; t.y = b.y / 5;", "t.y = a.x * k; t.z = a.z * k;", "t.x = e[0] * a.x + e[1] * a.y; t.y = e[2] * a.x + e[3] * a.y;", "t.x = a.x * k; a.x = k; t.y = a.x * b.y;",
  "t.x = a.x * k; f(t); t.y = a.y * k;", "t.x = a.x * k; t.x = t.x * k; t.y = a.y - k;", "t.x = a.x * k; t.y = n * k;", "t.x = a.x * k; if (i & 1) return; t.y = a.y * k;", "t.x = a.x * k; t.y = a.y * k; a.x = t.y / 3; a.y = t.x / 3;",
  "try { t.x = a.x * k; t.y = b.q.y * k; } catch { t.z = t.x; }", "t.x = Math.sqrt(a.x * a.x); t.y = Math.floor(a.y * k);", "t.x = a.x * 0.5; t.y = b.y | 0;",
  "const g = a.e, h = b.e; t.z = (g[0] - h[0]) * (g[1] - h[1]);", "const g = a.e; t.x = g[1] * k + g[0]; t.y = g[3] * k - g[2];", "const g = a.e; t.w = g[0] * k; g[1] = k; t.z = g[1] * g[0];", "const g = a.e; t.w = g[1] * g[2] * g[3] * g[0];",
];
const odd = [0, -0, 3, NaN, Infinity, 2 ** 31, -(2 ** 31), 0.5, "7", null, undefined, { valueOf() { seen.push(1 / last.x, last.y); return 1.25; } }, 5n];
let seen = [], last;
const makers = [(x, y, z, w) => new V(x, y, z, w), (x, y, z, w) => { const o = {}; for (let i = 0; i < 20; i++) o["p" + i] = i; return Object.assign(o, { x, y, z, w }); }, (x, y, z, w) => ({ id: "s", x, y, z, w })];
for (const [m, make] of makers.entries()) for (const body of bodies) for (const key of ["x", "y"]) {
  const run = new Function("t", "a", "b", "k", "e", "n", "i", "f", body + " // " + m + key);
  let s = 3, h = 0;
  const r = () => (s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 4294967296 + 0.01, one = () => Object.assign(make(r(), r(), r(), r()), { q: { y: r() }, e: [r(), r(), r(), r()] });
  seen = [];
  for (let i = 0; i < 420; i++) {
    const [a, b, e] = [one(), one(), [r(), r(), r(), r()]], t = (last = i > 200 && i % 5 === 0 ? a : i > 200 && i % 7 === 0 ? b : one()), late = odd[i % odd.length];
    let n = r();
    if (i > 300) (i & 8 ? a : b)[key] = late;
    if (i > 330) (a.e[i & 3] = late), i % 6 === 0 && (b.e.length = 1), i % 10 === 0 && (a.e.length = 3), i % 17 === 0 && delete a.e[1];
    if (i > 360) (e[i & 3] = late), (n = late), i % 9 === 0 && (b.q = null), i % 11 === 0 && (e.length = 2), i % 13 === 0 && (t.x = t.y = { i });
    try { run(t, a, b, i % 4 || i < 250 ? r() : i & 4 ? 0 : 2, e, n, i, o => seen.push(o.x, o.y)); } catch (e) { h = (h + e.name.length) | 0; }
    for (const o of [t, a, b]) for (const v of [o.x, o.y, o.z, o.w]) for (const c of typeof v + String(v) + Object.is(v, -0) + [7, 8, 9, 10][v]) h = (Math.imul(h, 31) + c.charCodeAt(0)) | 0;
  }
  console.log(m, key, h, seen.length, String(seen.at(-1)), body.slice(0, 30));
}
// Places that are now whole and now not, in functions that are called all along
function add(t, a, b) { t.x = a.x + b.x; t.y = a.y + b.y; t.z = a.z * b.z; return t; }
function extremes(list, k) { let lo = list[0].x * k, hi = lo; for (let j = 1; j < list.length; j++) { const d = list[j].x * k + list[j].y; if (d > hi) hi = d; else if (d < lo) lo = d; } return hi - lo + 1 / lo; }
const all = Array.from({ length: 50 }, (_, i) => new V(i + 0.37, i * 0.73 + 1, i % 3 ? i : i + 0.13, 0)), t = new V(0.1, 0.2, 0.3, 0.4);
let sum = 0;
for (let k = 0; k < 6000; k++) {
  if (k % 1500 === 1499) for (const v of all) [v.x, v.y, v.z] = [Math.round(v.y), v.z + 0.31, v.x];
  for (let i = 1; i < 50; i++) sum += add(t, all[i], all[i - 1]).z - t.x;
  sum += Math.min(extremes(all.slice(k % 40, (k % 40) + 5), (k % 7) - 3.3), 9) || 0;
}
console.log(sum, [NaN, 0, -0, 1].map(x => [NaN, 0, -0, -1].map(y => extremes([new V(x, 0), new V(y, -0), new V(x, y)], 1)).join()).join(";"));
