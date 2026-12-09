let seed = 5;
const next = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const show = (v, depth = 0) => (Array.isArray(v) ? (depth > 1 ? "[]" : "[" + Array.from(v, it => show(it, depth + 1)).join() + "]") : Object.is(v, -0) ? "-0" : typeof v === "object" && v !== null ? "{" + Object.keys(v).length + "}" : String(v));
const bodies = ["a[i][j] = a[i][j] * 2", "b[i][j] = a[i][j]", "c[i][j] = a[i][j] + b[i][j]", "c[i][j] = k", "c[i][j] += a[i][j]", "c[j][i] = a[i][j]", "l[j] = a[i][j] * 2", "l[j] += a[i][j]", "l[i] = a[i][j]", "l[j] = true; s += a[i][j]", "c[i][j] = a[i][j] > 3",
  "if (a[i][j] > 3) c[i][j] = 1; else l[j] = 0", "{ const t = a[i][j]; a[i][j] = b[i][j]; b[i][j] = t; }", "s += a[i][j]; l[j] = k; s += a[i][j]", "s += a[i][j]; a[i] = b[i]; s += a[i][j]", "s += a[i][j]; l[j] = null; c[i][j] = s", "m.set(i, j, m.get(i, j) + 1)",
  "m.set(i, j, k); s += m.get(i, 0)", "c[i][j] = a[0][j] + a[i][0]", "s += a[i][j]; if (j === 2) a.reverse(); c[i][j] = 1", "s += a[i][j]; if (j === 2) [a[i], a[0]] = [a[0], a[i]]; c[i][j] = 1", "s += a[i][j]; l.fill(k, j, j + 1); c[i][j] = 1",
  "s += a[i][j]; if (j === 3) l.length = 2; c[i][j] = 1", "s += a[i][j]; if (j === 3) l.pop(), l.push(7); c[i][j] = 1", "s += a[i][j]; l[j + 1] = 5; c[i][j] = 2", "c[i][j] = '#'; s += a[i][j]", "a[i][j][0] = 1", "s += a[i][a[i][j] & 3]; a[i][j] = s & 7",
  "c[i][j] = i > 0 && j > 0 ? c[i - 1][j] + c[i][j - 1] : 1", "l[j]++; s += a[i][j]", "l[0] = a[0][j]; c[i][j] = a[0][0]", "delete l[j]; c[i][j] = a[i][j]", "touch(l, j); c[i][j] = a[i][j]", "l.copyWithin(0, 1); c[i][j] = a[i][j]", "for (const x of a[i]) l[j] = x"];
const n = 5, whole = () => Math.floor(next() * 9), broken = () => next() * 9;
class Grid {
  constructor(d) {
    this.d = d;
  }
  get(i, j) {
    return this.d[i][j];
  }
  set(i, j, v) {
    this.d[i][j] = v;
  }
}
const twists = [x => x, x => ((x.l = x.a), x), x => ((x.l = x.c), x), x => ((x.c = x.a), x), x => ((x.b = x.a), x), x => ((x.a[1] = x.a), x), x => ((x.c[2] = x.c), x), x => ((x.c[1] = x.a), x), x => ((x.c[0] = x.b[0] = x.a), x), x => ((x.k = [1, 2, 3, 4, 5]), x),
  x => ((x.k = x.b[0]), (x.l = x.a), x), x => ((x.a[2] = 7), (x.l = x.a), (x.k = x.b[1]), x), x => ((x.a[3] = new Float64Array(n).fill(0.5)), x), x => ((x.a[3] = "hello"), x), x => ((x.c[3] = { 0: 1 }), x), x => (delete x.a[2], x), x => (delete x.c[1][1], x),
  x => (Object.freeze(x.c[2]), x), x => ((x.a[1] = null), x), x => ((x.c[1][2] = x.a[0]), x), x => ((x.l[2] = x.a[0]), x), x => ((x.d[1] = x.d), x), x => ((x.a[1].length = 2), x), x => ((x.c[4].length = 0), x), x => ((x.l = x.a[1]), x), x => ((x.l = x.c[0] = x.a), x),
  x => (x.a.shift(), x.a.push(x.a), x), x => (Object.defineProperty(x.a, 2, { get: () => x.b[1] }), x), x => (Object.defineProperty(x.c[1], 1, { set: v => void (x.a[1] = x.b[0]) }), x), x => ((x.a = new Proxy(x.a, {})), x)];
for (const body of bodies) {
  let sum = 0, last = "";
  for (const make of [whole, broken]) {
    for (const [t, twist] of twists.entries()) {
      const run = new Function("a", "b", "c", "l", "m", "k", "n", "touch", `/* ${t} ${make} */ let s = 0; for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { ${body}; } return s;`);
      const grid = () => Array.from({ length: n }, () => Array.from({ length: n }, body.includes("[0] = 1") ? () => [make()] : make));
      const go = x => {
        let result;
        try {
          result = show(run(x.a, x.b, x.c, x.l, new Grid(x.d), x.k, n, (l, j) => void (l[j] = 1))).slice(0, 40);
        } catch (e) {
          result = e.constructor.name;
        }
        return [result, ...[x.a, x.b, x.c, x.l, x.d].map(v => show(v))].join(" ");
      };
      const fresh = () => ({ a: grid(), b: grid(), c: grid(), l: grid()[0], d: grid(), k: make() });
      for (let r = 0; r < 8; r++) go(fresh());
      last = go(twist(fresh())) + go(fresh()) + go(twist(fresh()));
      for (const c of last) sum = (sum * 31 + c.charCodeAt(0)) | 0;
    }
  }
  console.log(body, sum, last.slice(0, 60));
}
