let seed = 7;
const next = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const show = v => (Object.is(v, -0) ? "-0" : String(v));
const kinds = [i => (next() < 0.5 ? i : i + 0.37), i => (next() < 0.9 ? -i : i / 3), () => Math.floor(next() * 400) / 4, () => (next() < 0.5 ? 0 : next()), i => (next() < 0.5 ? 2147483647 - (i & 1) : 2147483648.5), i => (next() < 0.5 ? -2147483648 : -0),
  () => Math.floor(next() * 2 ** 32), () => next() < 0.5, i => (next() < 0.5 ? -i : 1.7e12 + i), () => (next() * 2 ** 32) | 0];
const odd = [-0, NaN, Infinity, -Infinity, 2 ** 31, -(2 ** 31), 5e-324, "7", null, undefined, true, { valueOf: () => 0.5 }, 0, 1e21, 2 ** 63, -(2 ** 63), false, ""];
const steps = ["s += l[i]", "s += l[i] * l[n - 1 - i]", "if (l[i] > s) s = l[i]", "out[i] = l[i] * 2", "out[i] = -l[i]", "out[i] = l[i] + l[0]", "s += a[i].x", "a[i].z = a[i].x * a[i].y", "c.t += a[i].x", "s += far[i & 1](l[i])", "f[i] = l[i]", "out[i] = f[i]",
  "out[i] = f[i] / 2", "s += wide[i].p9 - wide[i].p0", "s += rows[i][0] - rows[i][1]", "out[i] = Math.min(l[i], 3)", "s += l[i] < a[i].y ? 1 : 0", "out[i] = Math.fround(l[i])", "s = l[i] - s", "s = l[(s ^ i) & 255] ^ (s >>> 8)", "s ^= a[i].x >>> 3",
  "s += l[i] < l[n - 1 - i] ? 1 : 0", "s += l[i] < 9 ? -1 : 1", "s += l[i] >= a[i].x ? 0 : 255", "out[i] = l[i] <= a[i].x ? true : false", "out[i] = l[i] === a[i].x ? false : true", "if (l[i] > a[i].x) s++", "if (l[i] & 1) s -= 3",
  "{ const p = l[i], q = a[i].x; out[i] = p < q ? p : q; }", "{ const p = l[i], q = a[i].x; out[i] = p > q ? p : q; }", "{ const p = l[i], q = a[i].x; out[i] = p <= q ? q : p; }", "{ const p = l[i], q = a[i].x; out[i] = !(p < q) ? q : p; }",
  "{ let p = l[i]; if (p < 0) p = 0; if (p > 255) p = 255; out[i] = p; }", "{ const p = l[i]; out[i] = p < 0 ? 0 : p > 255 ? 255 : p; }", "{ if (!i) s = 2147483000; if (l[i] < a[i].x) s++; }", "{ if (!i) s = 2 ** 53 - 900; if (l[i] < a[i].x) s++; }",
  "{ if (!i) s = -2147483000; if (l[i] < a[i].x && i & 1) s -= 2; }", "s += (l[i] < 5 ? 2147483647 : -2147483648) + (l[i] > 7 ? 70000 : 3)", "{ let p = l[i] | 0; if (p > s) s = p; }",
  "s = (s + l[i]) | 0", "s = (s - a[i].x + l[i]) >>> 0", "s += l[i] ? 1 : 2", "s += l[i] || 7", "s += (l[i] / 7) | 0", "s ^= (l[i] / 8) | 0", "out[i] = ~l[i]", "out[i] = +l[i]", "out[i] = l[i] + l[(i + 3) & 63]", "out[i] = l[i] + '' + l[3]", "c.t += l[i]", "out[i] = l[i] >= a[i].x", "out[i] = (i & 31).toString(16) + (3 - (i & 7)).toString(2)",
  "out[i] = 1 / l[i]", "if (!(i & 511)) for (const v of l) s += v",
  "if (!(i & 511)) s += l.reduce((p, v) => p + v, 0)", "if (!(i & 511)) out = l.map(v => v * 0.5)", "s += l[i] / 4 + a[i].x / 8 + a[i].y * 2 + wide[i].p3 + rows[i][1] - l[n - 1 - i] + wide[i].p9"];
for (const kind of kinds) {
  const said = [];
  for (const step of steps) {
    const l = [], a = [], wide = [], rows = [];
    for (let i = 0; i < 1024; i++) {
      l.push(kind(i)), a.push({ x: kind(i), y: kind(i), z: 0 }), rows.push([kind(i), kind(i)]);
      wide.push({ p0: kind(i), p1: 1, p2: 2, p3: kind(i), p4: 4, p5: 5, p6: 6, p7: 7, p8: 8, p9: kind(i) });
    }
    const run = new Function("l", "a", "wide", "rows", "f", "c", "show", `const far = [x => x + 1, x => x * 2]; let out = l.slice();
      return n => { let s = 0; for (let i = 0; i < n; i++) ${step}; return show(s) + show(out[n >> 1]) + show(out[3]) + show(c.t) + show(a[3].z) + show(f[3]); };`)(l, a, wide, rows, Float64Array.from(l), { t: 0 }, show);
    for (let r = 0; r < 6; r++) said.push(run(1024));
    for (const v of odd) (l[3] = a[3].x = wide[3].p9 = rows[3][0] = v), said.push(run(64));
  }
  let h = 0;
  for (const c of said.join()) h = (h * 31 + c.charCodeAt(0)) % 1000000007;
  console.log(h, said.slice(-3).join(" | "));
}
{
  // a total that grows beyond 32 bits, and one that begins now whole, now not
  const o = { total: 0, part: 0 }, add = n => { for (let i = 0; i < n; i++) o.total += i * 977, o.part += 3; }, said = [];
  for (let r = 0; r < 60; r++) (o.part = r % 3 ? r : r + 0.5), add(3000), said.push(o.total, o.part);
  o.total = "t";
  add(2);
  const keys = Array.from({ length: 50 }, (_, i) => "key" + i), copies = keys.map(k => k.split("").join("")), m = new Map(keys.map((k, i) => [k, i])), get = k => m.get(k);
  let n = 0;
  for (let r = 0; r < 400; r++) for (const k of r & 64 ? keys : copies) n += get(k);
  for (const k of ["", "key", "key50", "k\u0165y1", "key" + 7, 7]) said.push(get(k));
  console.log(said.slice(-12).join(), o.total, n, [1, 2.5, "x"].fill(7, 1).join(), Array(40).fill(-3, 2, 39).join("").length);
}
