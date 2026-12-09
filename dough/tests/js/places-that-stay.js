// Loops that read and write a place that is the same in each round, until it is not.
let serial = 0;
const hash = s => { let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h; };
const show = v => (v === null || typeof v !== "object" ? (Object.is(v, -0) ? "-0" : String(v)) : "length" in v ? (v.buffer?.detached ? "gone" : "[" + Array.from(v, show) + "]") : "o");
const far = f => JSON.parse("1", () => f());
const places = [
  "w.in.x", "w.in.in.x", "c.in.x", "w.list[1].x", "w.list[p & 1].x", "a[2]", "a[p]", "a[p + 1]", "a[q - 1]", "a[p * n + q]", "a[p * w.n + q]", "a[(p + 1) & 3]", "a[p << 1]", "a[big * big + p]",
  "w.a[0]", "w.a[p * w.n + q]", "w.in.a[q]", "M[p][q]", "M[1][2]", "w.M[p][q]", "w.in.M[p][q + 1]", "T[p & 1][p][q]", "M[w.n - 1][p]", "e[p]",
];
const rounds = [
  "@ += b[k] * 0.5", "@ = @ * 77 + k; s += @; @ <<= 9; s += @ >>> 3", "@ = (@ * 3 + k) % 101", "@ ^= k; @ += 1", "@ = Math.max(@, b[k] + N[1][k])", "@++; s += a[k] + M[p][k] + w.a[k]", "@ -= N[q][k]; b[k] = @; N[q][k] = 1", "if (k === m) break; @ += k", "add(w.in, k); @ += w.in.x",
];
const deeds = [
  "", "w.in = w.in.in", "w.in.in = w", "c = w", "w.list.reverse()", "w.list[1] = w", "p = q", "q = 3", "n = 2", "w.n = 3", "w.a = b", "w.in.a = a", "M[p] = N[q]", "w.M = N", "w.in.M = M", "T[p & 1] = N", "e = b", "[a, b] = [b, a]",
  "M.length = 1", "a.length = 1", "M[p].length = 0", "M[p].pop?.()", "@ = 'x'", "@ = null", "@ = 2 ** 31", "@ = -0", "@ = { valueOf: () => 4 }", "delete M[p][q]", "delete w.in.x", "far(() => (@ = 9))",
  "far(() => a.buffer?.transfer())", "far(() => w.a.buffer?.resize?.(8))", "Object.freeze(w.in)", "Object.defineProperty(w.in, 'x', { get: () => 5, set() {} })", "throw new RangeError()",
];
const makers = [
  f => { const a = []; for (let i = 0; i < 16; i++) a.push(f(i)); return a; }, f => Array.from({ length: 16 }, (_, i) => f(i) + 0.5), f => Float64Array.from({ length: 16 }, (_, i) => f(i) / 4),
  f => Int32Array.from({ length: 16 }, (_, i) => f(i)), f => Float32Array.from({ length: 16 }, (_, i) => f(i) / 3), f => Uint8Array.from({ length: 16 }, (_, i) => f(i)),
  ...[Uint32Array, Int16Array, Uint16Array, Int8Array, Uint8ClampedArray].map(Kind => f => Kind.from({ length: 16 }, (_, i) => f(i) * 60 - 70)),
  f => Object.assign(new Float64Array(new ArrayBuffer(128, { maxByteLength: 256 })), Array.from({ length: 16 }, (_, i) => f(i))),
];
for (const [at, place] of places.entries()) {
  const all = [];
  for (const [id, deed] of deeds.entries()) {
    const round = rounds[(at + id) % rounds.length], make = makers[(at * 3 + id) % makers.length];
    const body = `let s = 0; for (let j = 0; j < 2; j++) for (let k = 0; k < count; k++) { ${round}; if (k === when) { ${deed}; } } return s;`.replaceAll("@", place);
    const made = new Function("far", "c", "e", `/* ${"-".repeat(++serial)} */ const add = (o, v) => { o.x += v; }; return function (a, b, M, N, T, w, p, q, n, m, big, count, when) { ${body} };`);
    for (let r = 0; r < 40; r++) {
      const late = r >= 24, list = k => make(i => (i + k + r) % 5), rows = k => [0, 1, 2, 3].map(i => list(k + i)), object = (x, a, M) => ({ x, n: 4, a, M, in: null, list: null });
      let [a, b, M, N] = [list(0), list(1), rows(2), rows(3)];
      const w = object(1, list(4), rows(5));
      w.in = object(id & 1 ? 0.5 : 2, list(6), rows(7));
      w.in.in = object(3, a, M);
      w.in.in.in = w;
      w.list = [object(4, b, N), w.in];
      if (late) [() => (b = a), () => (N = M), () => (N[1] = M[r & 3]), () => (w.a = a), () => (w.in = w), () => (b = M[r & 3]), () => {}, () => {}][(r >> 1) & 7]();
      let result;
      try { result = made(far, w.in, w.a)(a, b, M, N, [M, N], w, r & 3, 1 + (r % 3), 4, late ? r & 7 : 9, r === 39 ? 65536 : 0, r === 30 ? 0 : 8, late && r & 1 ? r % 5 : -1); } catch (e) { result = e.name; }
      all.push([result, a, b, M, N, w.a, w.M, w.in.a, w.in.M, w.x, w.in.x, w.in.in.x, w.list[0].x, w.list[1].x].map(show).join());
    }
  }
  console.log(place, hash(all.join()));
}
