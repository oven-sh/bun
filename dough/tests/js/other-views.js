// Halves, views of buffers that change their length, and numbers at any place among bytes
let serial = 0;
const make = (names, body) => new Function(`/* ${++serial} */ return (${names}) => { ${body} }`)();
const text = v => (Object.is(v, -0) ? "-0" : String(v));
const attempt = f => { try { return text(f()); } catch (e) { return e.name; } };
const sum = all => all.join().split("").reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 0);

const bits = new Uint16Array(65536).map((_, i) => i), halves = new Float16Array(bits.buffer);
const read = make("h, out", "for (let i = 0; i < h.length; i++) out[i] = h[i];"), back = make("h, from", "for (let i = 0; i < h.length; i++) h[i] = from[i];");
const wide = new Float64Array(65536), again = new Float16Array(65536);
for (let r = 0; r < 3; r++) read(halves, wide), back(again, wide);
console.log("all halves", sum(Array.from(wide, text)), sum(Array.from(new Uint16Array(again.buffer), (x, i) => (wide[i] === wide[i] ? x : -1))));
const near = make("from, h, d, out", "for (let i = 0; i < h.length; i++) { const x = (from[i] + from[i + 1]) / 2 * d; h[i] = x; out[i] = h[i] + Math.f16round(x); }");
for (const d of [1, 1 + 2 ** -52, 1 - 2 ** -53, 1 + 2 ** -24, -1, 2, 1e-3]) {
  const out = new Float64Array(31744);
  near(wide, new Float16Array(31744), d, out);
  console.log("between", d, sum(Array.from(out, text)));
}
const odd = [0, -0, NaN, Infinity, -Infinity, 65504, 65519.999, 65520, -65520, 2 ** -24, 2 ** -25, 2 ** -25 * 1.0001, 1e-300, 1e300, 7, true, "1.5", null, undefined];
const one = make("h, i, v", "h[i] = v; return h[i];"), part = new Float16Array(new ArrayBuffer(32), 6, 5);
for (let r = 0; r < 200; r++) one(part, r % 5, r / 7);
console.log("odd", odd.map(v => text(one(part, 1, v))).join(), [5, -1, 9].map(i => text(one(part, i, 1))).join());

const kinds = [Uint8Array, Int16Array, Uint32Array, Float16Array, Float64Array];
const loops = {
  all: "let t = 0; for (let i = 0; i < a.length; i++) t += a[i] = i + 1; return t + a.length;",
  fixed: "let t = 0; for (let i = 0; i < n; i++) { a[i] = i; t += a[i]; } return t;",
  resizes: "let t = 0; for (let i = 0; i < a.length; i++) { t += a[i] = i + 1; if (i === at) act(); } return t + a.length;",
  stale: "let t = 0; const l = a.length; for (let i = 0; i < l; i++) { a[i] = 3; if (i === at) act(); t += a[i]; } return t + a.length;",
  steps: "let t = 0, i = 0; for (const v of a) { t += v + 1; if (i++ === at) act(); } return t;",
  ends: "const p = a[0], q = a[n - 1]; act(); return p + q + a[0] + a[n - 1] + a.length + a.byteLength + a.byteOffset;",
  spreads: "const [p, q] = a; act(); return p + q + [...a].length + a.at(-1) + a.indexOf(0);",
};
for (const [name, body] of Object.entries(loops)) {
  const seen = [];
  for (const Kind of kinds) for (const how of ["follows", "from", "fixed", "shared", "sharedFixed"]) {
    const f = make("a, n, at, act", body), size = Kind.BYTES_PER_ELEMENT;
    const fresh = () => {
      const b = new (how.startsWith("shared") ? SharedArrayBuffer : ArrayBuffer)(12 * size, { maxByteLength: 64 * size });
      return how === "from" ? new Kind(b, 2 * size) : how === "fixed" || how === "sharedFixed" ? new Kind(b, 2 * size, 8) : new Kind(b);
    };
    for (let r = 0; r < 30; r++) f(fresh(), 8, r % 5, () => {});
    for (const to of [0, 1, 3, 9, 11, 12, 40, 64, -1]) {
      const a = fresh(), b = a.buffer;
      seen.push(attempt(() => f(a, 8, 2, () => (to < 0 ? b.transfer() : b.resize ? b.resize(to * size) : b.grow(to * size)))));
      seen.push(attempt(() => f(a, 8, 2, () => {})));
    }
    seen.push(attempt(() => f(new Kind(9), 8, 2, () => {})), attempt(() => f(new Kind(20).subarray(3), 8, 2, () => {})));
  }
  console.log(name, sum(seen));
}

const names = ["Int8", "Uint8", "Int16", "Uint16", "Int32", "Uint32", "Float16", "Float32", "Float64"];
const bytes = n => Uint8Array.from({ length: n }, (_, i) => i * 37 + 11).buffer;
const views = {
  whole: () => new DataView(bytes(32)), tail: () => new DataView(bytes(40), 8), head: () => new DataView(bytes(40), 0, 32), inner: () => new DataView(bytes(48), 5, 32),
  short: () => new DataView(bytes(48), 5, 3), empty: () => new DataView(bytes(8), 8), shared: () => new DataView(new SharedArrayBuffer(32)),
  follows: () => new DataView(new ArrayBuffer(32, { maxByteLength: 64 })), out: () => { const v = new DataView(new ArrayBuffer(40, { maxByteLength: 64 }), 4, 32); v.buffer.resize(30); return v; },
  grows: () => new DataView(new SharedArrayBuffer(32, { maxByteLength: 64 })), gone: () => { const v = new DataView(bytes(32)); v.buffer.transfer(); return v; }, none: () => new Uint8Array(32),
};
for (const first of ["whole", "inner", "follows"]) for (const little of ["", ", true"]) {
  const seen = [];
  for (const it of names) {
    const once = make("v, at, x", `const was = v.get${it}(at${little}); v.set${it}(at, x${little}); return was + " " + v.get${it}(at${little}) + " " + v.getUint8(at);`);
    const often = make("v, from, to, x", `let t = 0; for (let i = from; i < to; i++) { t += v.get${it}(i${little}); v.set${it}(i, x + i${little}); t += v.getUint8(i); } return t;`);
    for (let r = 0; r < 40; r++) once(views[first](), r % 24, r * 3.5), often(views[first](), 0, 24, r);
    for (const view of Object.values(views)) {
      for (const at of [0, 1, 24, 25, 28, 29, 30, 31, 32, -1, 2 ** 31 - 1, -(2 ** 31)]) seen.push(attempt(() => once(view(), at, -1234.5678)));
      for (const [from, to] of [[0, 24], [0, 33], [-1, 4], [20, 32], [0, 2]]) seen.push(attempt(() => often(view(), from, to, 1e5 + 0.25)));
    }
  }
  console.log("views", first, little, sum(seen));
}
const buffers = { whole: () => Buffer.from(bytes(32)), inner: () => Buffer.from(bytes(48), 7, 32), short: () => Buffer.from(bytes(48), 7, 3), head: () => Buffer.from(bytes(48), 0, 32), gone: () => { const b = Buffer.from(bytes(32)); b.buffer.transfer(); return b; } };
for (const first of ["whole", "inner"]) {
  const seen = [];
  for (const it of ["Int8", "UInt8", "Int16LE", "UInt16BE", "Int32BE", "UInt32LE", "FloatLE", "FloatBE", "DoubleLE", "DoubleBE"]) {
    const once = make("b, at, x", `const was = b.read${it}(at); return was + " " + b.write${it}(x, at) + " " + b.read${it}(at) + " " + b[at];`);
    const often = make("b, from, to", `let t = 0; for (let i = from; i < to; i++) { t += b.read${it}(i) + b[i]; t += b.write${it}(i & 63, i); } return t;`);
    for (let r = 0; r < 40; r++) once(buffers[first](), r % 24, r), often(buffers[first](), 0, 24);
    for (const b of Object.values(buffers)) {
      for (const at of [0, 24, 25, 28, 29, 31, 32, -1]) seen.push(attempt(() => once(b(), at, 100)));
      for (const [from, to] of [[0, 24], [0, 33], [-1, 4], [0, 2]]) seen.push(attempt(() => often(b(), from, to)));
    }
  }
  console.log("buffers", first, sum(seen));
}
const fixedView = new DataView(bytes(32)), fixedPart = new DataView(bytes(32), 4, 16);
const known = (from, to) => { let t = 0; for (let i = from; i < to; i++) t += fixedView.getInt16(i) + fixedPart.getFloat32(i & 15, true); return t; };
for (let r = 0; r < 200; r++) known(0, 12);
console.log("known", attempt(() => known(0, 13)), attempt(() => known(0, 14)), attempt(() => known(16, 28)), attempt(() => known(31, 32)), (fixedPart.buffer.transfer(), attempt(() => known(0, 4))));
const resizing = (v, to) => { let t = 0; for (let i = 0; i < 24; i += 4) { v.setInt32(i, i + 1); if (i === 8) v.buffer.resize(to); t += v.getInt32(i); } return t; };
const follows = () => new DataView(new ArrayBuffer(32, { maxByteLength: 64 }));
for (let r = 0; r < 200; r++) resizing(follows(), 32);
console.log("resizing", [0, 11, 12, 23, 24, 64].map(to => attempt(() => resizing(follows(), to))).join());

const counted = {
  length: "for (let i = 0; i < a.length; i++) t += a[i];",
  given: "for (let i = 0; i < n; i++) t += a[i];",
  from: "for (let i = m; i < n; i++) t += a[i];",
  next: "for (let i = 0; i < n; i++) t += a[i + 1];",
  before: "for (let i = 1; i < a.length; i++) t += a[i - 1];",
  nought: "for (let i = 0; i < a.length; i++) t += a[i - 1];",
  beyond: "for (let i = 0; i < a.length; i++) t += a[i + 1];",
  strides: "for (let i = 0; i < n; i += 2) t += a[i] + a[i + 1];",
  leaves: "for (let i = 0; i < n; i++) { t += a[i]; if (i === m) break; }",
  skips: "for (let i = 0; i < n; i++) { if (i === m) { i += 3; continue; } t += a[i]; }",
  jumps: "for (let i = 0; i < n; i++) { if (i === m) i += 3; t += a[i]; }",
  other: "for (let i = 0; i < b.length; i++) t += a[i];",
  once: "let i = 0; do t += a[i]; while (++i < n);",
  upTo: "for (let i = 0; i <= n; i++) t += a[i];",
  asked: "for (let i = 0; i < n; i++) if (i + 1 < a.length) t += a[i + 1];",
  wraps: "for (let i = m; i < a.length; i = (i + 1) | 0) { const j = (i - 1) | 0; if (j >= 0) t += a[j]; if (i < -9) break; }",
  shrinks: "for (let i = 0; i < n; i++) { t += a[i]; if (i === m) n--; }",
  writes: "for (let i = 0; i < n; i++) a[i] = t++; t += b[b.length - 1] + new Uint8Array(a.buffer).join();",
};
for (const [name, body] of Object.entries(counted)) {
  const f = make("a, b, n, m", `let t = 0; ${body} return t;`), seen = [], part = n => new Uint8Array(bytes(20), 4, n);
  for (let r = 0; r < 80; r++) f(part(9), part(8), 7, r & 1);
  for (const size of [0, 1, 6, 9]) for (const n of [-1, 0, 1, 5, 6, 7, 9, 10, 12]) for (const m of [0, 2, 5, -2, name === "wraps" ? -(2 ** 31) : 3]) seen.push(text(f(part(size), part(n & 7), n, m)));
  console.log(name, sum(seen));
}
