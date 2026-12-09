// Calls after which the loop does not come round again
let serial = 0;
const far = f => JSON.parse("1", () => f());
const spoil = [
  () => {},
  w => w.a.fill(7),
  w => (w.l.length = 0),
  w => w.l.push(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17),
  w => (w.o.x = "text"),
  w => delete w.o.x,
  w => structuredClone(w.a.buffer, { transfer: [w.a.buffer] }),
  w => w.b.set(w.a),
  w => { throw new Error("out"); },
  w => { for (let i = 0; i < 3000; i++) w.junk = { i, s: "x" + i }; },
];
const after = "a[0] + b[1] + l[0] + l.length + o.x + s.charCodeAt(1) + t + k + a.length";
const loops = {
  returns: `for (let i = 0; i < n; i++) { t += a[i] * k + b[0] + l[i] + o.x + s.charCodeAt(i); if (i === at) { far(act); return ${after}; } } return t;`,
  breaks: `for (let i = 0; i < n; i++) { t += a[i] * k + b[0] + l[i] + o.x + s.charCodeAt(i); if (i === at) { far(act); t += ${after}; break; } } return ${after};`,
  forks: `for (let i = 0; i < n; i++) { t += a[i] * k + l[i] + s.charCodeAt(i); if (i === at) { if (n & 1) far(act); else t += a[1]; t += a[2] + l[1] + s.charCodeAt(2); if (n & 2) far(act); return ${after}; } } return t;`,
  writes: `for (let i = 0; i < n; i++) { b[i] = a[0] + a[i] * k; t += l[0]; if (i === at) { const u = a[0]; far(act); return u + a[0] + b[0] + t; } } return t + b[1];`,
  lists: `for (let i = 0; i < n; i++) { m[i] = l[0] + l[i]; if (i === at) { const u = l[0]; far(act); return u + l[0] + m[0]; } } return m[1];`,
  outer: `for (let j = 0; j < 3; j++) { for (let i = 0; i < n; i++) { t += a[i] * k + b[j] + l[i] + o.x; if (i === at && j === 1) { far(act); break; } } t += a[j] + l[j]; } return ${after};`,
  onward: `out: for (let j = 0; j < 3; j++) { for (let i = 0; i < n; i++) { t += a[i] * k + l[i] + s.charCodeAt(j); if (i === at) { far(act); continue out; } } t += 1; } return ${after};`,
  inner: `for (let i = 0; i < n; i++) { t += a[i] * k + l[i]; if (i === at) { for (let j = 0; j < 3; j++) { t += a[j] + l[j]; far(act); } return ${after}; } } return t;`,
  caught: `for (let i = 0; i < n; i++) { t += a[i] * k + l[i]; if (i === at) { try { far(act); return ${after}; } catch { t += 0.5; } } } return t;`,
  written: `for (let i = 0; i < n; i++) for (const q of [1, 2, 3]) { t += a[q] * k; if (i === at && q === 2) return "at " + i + " " + far(act) + o.x + l[q]; } return t;`,
  steps: `for (const v of l) { t += v * k + a[1]; if (v === l[at]) { far(act); return ${after}; } } return t;`,
  floats: `let p = k, q = k * 2, r = k * 3, u = k * 4, v = k * 5, x = k * 6, y = k * 7, z = k * 8; for (let i = 0; i < n; i++) { p += q; q += r; r += u; u += v; v += x; x += y; y += z; z += a[i]; if (i === at) { far(act); return p + q + r + u + v + x + y + z; } } return p - z;`,
};
for (const [name, body] of Object.entries(loops)) {
  const seen = [];
  for (const it of spoil) {
    const f = new Function("far", `/* ${++serial} */ return (a, b, l, m, o, s, k, n, at, act) => { let t = 0; ${body} }`)(far);
    const call = (n, at, act) => {
      const w = { a: Float64Array.from({ length: 8 }, (_, i) => i + 0.5), b: new Float64Array(8), l: [1.5, 2, 3, 4, 5, 6, 7, 8], m: [0, 0, 0, 0, 0, 0, 0, 0], o: { x: 2, y: 3 } };
      try { return String(f(w.a, w.b, w.l, w.m, w.o, "abcdefgh" + n, 0.25, n, at, () => (act(w), 1))); } catch (e) { return e.message; }
    };
    for (let r = 0; r < 70; r++) call(4 + (r & 3), r % 9, () => {});
    for (let n = 4; n < 8; n++) for (const at of [0, 2, 9]) seen.push(call(n, at, it));
  }
  console.log(name, seen.join().split("").reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 0));
}
