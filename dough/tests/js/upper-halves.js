// Whole numbers that come out of values, doubles and long sums, and short ways to compute with them
let seed = 5;
const next = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const show = v => (Object.is(v, -0) ? "-0" : typeof v + " " + String(v));
const attempt = f => { try { return f(); } catch (e) { return e.name; } };
const hash = text => { let sum = 0; for (const c of text) sum = (sum * 31 + c.charCodeAt(0)) | 0; return sum; };

const kinds = {
  places: () => Math.floor(next() * 16),
  small: () => Math.floor(next() * 200) - 100,
  large: () => (next() * 4294967296) | 0,
  unsigned: () => Math.floor(next() * 4294967296),
  fractions: () => next() * 2e10 - 1e10,
};
const edges = [0, -0, -1, 15, 16, 2 ** 31 - 1, -(2 ** 31), 2 ** 31, 2 ** 32, 2 ** 53, -(2 ** 63), 1e300, 0.5, NaN, Infinity, undefined, null, "7", true];
const uses = [
  "t[x]", "t[x & 15]", "u[x]", "u[x & 15]", "f[x & 15]", "w.charCodeAt(x)", "w[x & 15]", "x", "x | 0", "x >>> 0", "x + y", "(x + y) | 0", "x - y", "x * y", "Math.imul(x, y)", "x < y", "x === y", "-x", "~x",
  "x + 0.5", "(x | 0) + 0.5", "(x >>> 0) + 0.5", "x % 7", "(x >>> 0) % 7", "(x | 0) / 3 | 0", "Math.min(x | 0, y | 0)", "Math.abs(x | 0)", "Math.clz32(x)", "[x | 0][0]", "({ a: x | 0 }).a", "same(x | 0)",
  "far(x | 0, y | 0)", "pick(x & 7)", "(x + y + x + y + 4294967296) | 0", "(x * 3 + y * 5) & 255", "String.fromCharCode(x & 127)", "t[(x * 0.5) & 15]", "t[(x + y + 2147483647 + 2147483647) & 15]",
  "x & 255", "x & 65535", "(x >> 8) & 255", "(x >>> 16) & 255", "(x >> 24) & 255", "(x >>> 24) & 255", "(x >> 24) & 511", "(x >> 16) & 65535", "(x >> 17) & 65535", "(x >> 3) & 0x1fffffff", "(x >> 3) & -1",
  "(x & 0x3fff) << 14", "(x & 0x3fff) << 18", "(x & 0x3fff) << 19", "(x & 255) << 24", "(x & -256) << 1", "(x & 7) << 1", "x << 1", "x << 2", "x << 3", "x << 4", "(x << 1) + y | 0", "(y + (x << 2)) | 0",
  "((x << 3) + 7) | 0", "(x * 2 + 1) | 0", "(x * 4 + y) | 0", "(x * 8 + x) | 0", "(x + y + 5) | 0", "(x + y - 2147483648) | 0", "(x - 5) | 0", "(x - -2147483648) | 0", "((x | 0) + (x | 0) + 1) | 0",
  "x >>> 6 ^ x >>> 11 ^ x >>> 25 ^ x << 26 ^ x << 21 ^ x << 7", "x >>> 7 ^ x >>> 18 ^ x >>> 3 ^ x << 25 ^ x << 14", "x << 5 | y | x >>> 27", "((x << 9) + y + (x >>> 23)) | 0", "x >>> 6 ^ y << 26",
  "x >>> 6 ^ x << 25", "x >>> 6 ^ t[y & 15] ^ x << 26", "x >>> 1 ^ x << 31", "x << 1 ^ x >>> 31 ^ x << 1", "(x >>> 8 ^ x << 24) + (x >>> 8)", "x >> 6 ^ x << 26", "x >>> 6 & x << 26",
];
const shapes = [
  "out[i] = U;", "s = (s + (U)) | 0;", "o.p = U; out[i] = o.p;", "{ const v = U; if (i & 1) s = v; else out[i] = v; }", "{ let v = U; if (y > 3) v = x | 0; out[i] = v; s ^= v; }",
  "{ const v = U; for (let k = 0; k < 3; k++) s = (s + t[v & 15] + k) | 0; out[i] = v; }", "{ const v = (U) | 0; o.p = v; o.q = v; u[i & 15] = v; out[i] = v; }", "{ const a = s; s = (U) | 0; r = a; out[i] = t[r & 15]; }",
];
const helpers = `const t = Array.from({ length: 16 }, (_, i) => i * 3 - 7), u = Int32Array.from(t), f = Float64Array.from(t), w = "0123456789abcdef", o = { p: 0, q: 0 };
  const same = x => x, pick = x => { switch (x) { case 0: return 5; case 1: return 6; case 2: return 9; case 3: return 1; case 4: return 2; case 5: return 8; default: return -1; } };
  function far(a, b) { if (a === 123456789) return far(b, 1) + far(1, b) + eval("1"); return a ^ b; }`;
let serial = 0;
for (const use of uses) {
  const all = [];
  for (const shape of shapes) {
    for (const kind in kinds) {
      if (++serial % 3 !== 0) continue;
      const from = serial % 2 ? "x = l[i], y = m[i]" : "x = g[i].x, y = g[i].y";
      const run = new Function("show", `${helpers} return (l, m, out) => { /* ${serial} */ const g = l.map((x, i) => ({ x, y: m[i] })); let s = 0, r = 0;
        for (let i = 0; i < l.length; i++) { const ${from}; ${shape.replaceAll("U", use)} } return show(s) + show(r) + show(o.p) + u.join() + out.map(show); };`)(show);
      const list = () => Array.from({ length: 40 }, kinds[kind]), go = (l, m) => attempt(() => run(l, m, l.map(() => 0)));
      for (let r = 0; r < 4; r++) all.push(go(list(), list()));
      for (const edge of edges) {
        const [l, m] = [list().slice(0, 7), list().slice(0, 7)];
        [l[2], m[4], l[5], m[5]] = [edge, edge, edge, edge];
        all.push(go(l, m));
      }
    }
  }
  console.log(use, hash(all.join()), all.at(-1).slice(0, 50));
}

for (let k = 1; k < 32; k++) {
  const run = new Function("l", `let s = 0; for (let i = 0; i < l.length; i++) { const x = l[i]; s = (s ^ x >>> ${k} ^ i ^ x << ${32 - k}) + ((x >> ${k}) & ${2 ** (32 - k) - 1}) + ((x & ${2 ** (32 - k) - 1}) << ${k}) | 0; } return s;`);
  console.log(k, [0, 1, 2, 3].map(() => run(Array.from({ length: 50 }, kinds.large))).join());
}

function many(l) {
  let [a, b, c, d, e, f, g, h, p, q, r, s] = l;
  for (let i = 0; i < l.length; i++) {
    const x = l[i], y = l[x & 15];
    [a, b, c, d, e, f, g, h, p, q, r, s] = [x, a, y, c, (d + e) | 0, l[b & 15], f ^ g, h, l[p & 15], q, (r - s) | 0, l[(a ^ s) & 15]];
  }
  return [a, b, c, d, e, f, g, h, p, q, r, s].join();
}
for (const kind in kinds) console.log(kind, hash(Array.from({ length: 30 }, () => many(Array.from({ length: 40 }, kinds[kind]))).join()));
