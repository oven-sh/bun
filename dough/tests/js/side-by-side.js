// Fractions that lie side by side, places that are asked for twice, and what goes round loops
let seed = 11;
const next = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const show = v => (Object.is(v, -0) ? "-0" : typeof v + " " + String(v));
const attempt = f => { try { return f(); } catch (e) { return e.name; } };
const hash = text => { let sum = 0; for (const c of text) sum = (sum * 31 + c.charCodeAt(0)) | 0; return sum; };
const odd = [0, -0, 1, -7, 2 ** 31, 2 ** 53, NaN, -NaN, Infinity, -Infinity, 5e-324, 1e308, undefined, null, "2.5", true, {}, [3], { valueOf: () => 4.5 }];

const makers = {
  literal: (x, y, z) => ({ x, y, z }),
  behind: (x, y, z) => ({ tag: "t", x, y, z }),
  turned: (x, y, z) => ({ z, y, x }),
  grown: (x, y, z) => { const o = { a: 1 }; o.b = 2; o.c = 3; o.d = 4; o.e = 5; o.f = 6; o.g = 7; o.h = 8; o.x = x; o.y = y; o.z = z; return o; },
  made: (() => { class V { constructor(x, y, z) { this.x = x; this.y = y; this.z = z; } } return (x, y, z) => new V(x, y, z); })(),
};
const uses = [
  "a.x * b.x + a.y * b.y", "a.y * b.y + a.x * b.x", "a.x * b.y - a.y * b.x", "a.x + a.y + a.z", "a.z - a.y - a.x", "a.x * a.z", "(a.x - b.x) * (a.y - b.y) * (a.z - b.z)", "a.x * (a.y = b.x * 0.5) + a.y",
  "a.x * (b.y = a.x + 0.25) + a.y", "a.x * poke(b) + a.y", "a.x < 0.5 ? a.y : a.z", "a.x * 2 + (a.y > 0.5 ? a.y : b.y)", "Math.sqrt(a.x * a.x + a.y * a.y)", "dot(a, b) + dot(b, a)", "a.x / a.y + b.y / b.z",
  "(a.x += b.x) + (a.y += b.y)", "a.x * b.x + far(a) + a.y * b.y", "[a.x * 1.5, a.y * 1.5][i & 1]", "a.x + a.y + '' + a.z", "(a.x * 8 | 0) + (a.y * 8 | 0)",
];
let serial = 0;
for (const use of uses) {
  const all = [];
  for (const how in makers) {
    const run = new Function("show", `const dot = (p, q) => p.x * q.x + p.y * q.y, poke = o => (o.y = 0.75), far = o => { if (o === 5) return eval("far(1) + far(2)"); o.y = 1.25; return 0.5; };
      return (l, out) => { /* ${++serial} */ let s = 0.5; for (let i = 0; i + 1 < l.length; i++) { const a = l[i], b = (i & 3) === 3 ? a : l[i + 1], v = ${use}; out[i] = v; s += v; } return show(s) + out.map(show); };`)(show);
    const list = n => Array.from({ length: n }, () => makers[how](next(), next() - 0.5, next() * 100)), go = l => attempt(() => run(l, []));
    for (let r = 0; r < 5; r++) all.push(go(list(40)));
    for (const edge of odd) for (const key of "xyz") { const l = list(6); l[2][key] = l[4][key] = edge; all.push(go(l)); }
    for (const key of "xyz") for (let r = 0; r < 3; r++) { const l = list(90); for (const o of l) if (next() < 0.6) o[key] = (next() * 5) | 0; all.push(go(l)); }
    const l = list(8);
    [l[3], l[5]] = [makers.turned(0.5, 1.5, 2.5), { y: 0.5 }];
    all.push(go(l));
  }
  console.log(use, hash(all.join()), all.at(-1).slice(0, 40));
}

const stores = {
  values: n => Array.from({ length: n }, () => (next() * 9) | 0), fractions: n => Array.from({ length: n }, next), mixed: n => Array.from({ length: n }, () => (next() < 0.5 ? 2 : next())),
  bytes: n => Uint8Array.from({ length: n }, () => next() * 256), halves: n => Int16Array.from({ length: n }, () => next() * 65536), words: n => Int32Array.from({ length: n }, () => next() * 9),
  singles: n => Float32Array.from({ length: n }, next), doubles: n => Float64Array.from({ length: n }, next), things: n => Array.from({ length: n }, (_, i) => (i % 3 ? { valueOf: () => i } : i)),
};
const twice = [
  "a[k] += 1;", "a[k] += b[k];", "b[k] = a[k] * b[k];", "a[k] = b[k]; b[k] = a[k] + 1;", "{ const t = a[k]; a[k] = a[j]; a[j] = t; }", "if (a[k] > 3) a[k] = 3;", "if (a[k] > b[k]) a[k] = b[k]; else b[k] = a[k];",
  "a[k]++; k = (k + 1) | 0; a[k]--;", "s += a[k]; grow(a); a[k] = s;", "s += a[k]; cut(a, k); a[k] = 1;", "s += a[k]; for (let q = 0; q < 2; q++) a[k] += q;", "s += a[k]; if (i & 1) k = j; a[k] = 2;",
  "s += a[k] + c[k] + d[k]; c[k] = s; d[k] = s; a[k] = 0;", "s += c[k >> 1]; d[k >> 1] = c[k >> 1] + d[k >> 1];", "s += a[k]; far(); a[k] = s & 7; s += a[k];", "a[k] = a[k] === 2 ? undefined : a[k]; s += a[k] | 0;",
  "while (a[k] >= 4) { a[k] -= 4; a[++k]++; }", "a[k] = i; s += a[k]; a[k] = 0.5; s += a[k];",
];
for (const body of twice) {
  const all = [];
  for (const how in stores) {
    const run = new Function("show", `const room = new ArrayBuffer(64), c = new Uint8Array(room), d = new Uint32Array(room), grow = l => void (l.push && l.length < 30 && l.push(1)), cut = (l, k) => void (l.push && k === 5 && (l.length = 3));
      const far = o => (o === 5 ? eval("far(1) + far(2)") : 0);
      return (a, b, places) => { /* ${++serial} */ let s = 0; for (let i = 0; i < places.length; i++) { let k = places[i]; const j = places[places.length - 1 - i]; ${body} } return show(s) + [...a].map(show) + [...b].map(show) + d.join(); };`)(show);
    const go = (most, edge) => { const p = Array.from({ length: 40 }, () => (next() * most) | 0); if (edge !== go) p[20] = edge; const a = stores[how](16); return attempt(() => run(a, next() < 0.2 ? a : stores[how](12), p)); };
    for (let r = 0; r < 6; r++) all.push(go(11, go));
    for (const edge of [11, 12, 15, 16, 17, 63, 64, -1, 2 ** 31 - 1, -(2 ** 31), 1.5, "3", undefined]) if (!(edge > 1e6) || how !== "values") all.push(go(11, edge > 1e6 && Array.isArray(stores[how](0)) ? 900 : edge));
    all.push(go(20, go));
  }
  console.log(body, hash(all.join()), all.at(-1).slice(0, 40));
}

const rounds = [
  "let v = 0; for (const p of l) { const w = p.x * 2; if (w > v) v = w; } return v;", "let v = 0, u = 1; for (const p of l) { u = v; v = p.x; } return u + v;", "let n = null; for (const p of l) if (n === null || p.x < n.x) n = p; return n && n.x;",
  "o.n = 0; for (const p of l) o.n += p.x; return o.n;", "o.n = 0; for (const p of l) { let k = 0; while (o.n < p.x % 50) o.n++, k++; o.m = k; } return o.n + o.m;", "for (const p of l) m.set(p); return m.last + m.count;",
  "let s = 0; for (const p of l) { s += m.count; m.set(p); } return s;", "let s = 0; for (const p of l) { s += m.list.length; m.add(p); } m.list.length = 0; return s;", "let at = l[0], s = 0; for (let i = 0; i < l.length; i++) { s += at.x; at = at.next; } return s;",
];
for (const body of rounds) {
  const run = new Function("l", "o", "m", body), all = [];
  class M { count = 0; last = 0; list = []; set(p) { this.note(p.x); } note(x) { this.last = x; this.count++; } add(p) { this.list[this.list.length] = p; } }
  for (const make of [() => (next() * 9) | 0, next, () => (next() * 9) | 0, () => (next() < 0.5 ? "1" : 2), () => 2 ** 31 * next()]) {
    for (let r = 0; r < 12; r++) { const l = Array.from({ length: 30 }, () => ({ x: make(), next: null })); l.forEach((p, i) => (p.next = l[(i * 7 + 1) % 30])); all.push(show(run(l, { n: 0, m: 0 }, new M()))); }
  }
  console.log(body.slice(0, 50), hash(all.join()), all.at(-1));
}
