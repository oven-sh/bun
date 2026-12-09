// Short typed arrays that need not be made, and lengths of vectors
let serial = 0;
const hash = s => { let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h; };
const show = v => (ArrayBuffer.isView(v) ? v.constructor.name + Array.from(v, show) : Array.isArray(v) ? "[" + v.map(show) + "]" : Object.is(v, -0) ? "-0" : String(v));
const far = f => JSON.parse("1", () => f());
const odd = [NaN, -0, 0.1, 300, -1, 2 ** 31, 2 ** 53, 1e40, Infinity, "7", undefined, null, true, { valueOf: () => 5 }, 3n];
const bodies = [
  "o[0] = x; o[1] = y; return o[0] + o[1] + o[2];", "o[0] = x; o[2] = y; return o;", "o[0] = x; if (y > 2) o[1] = y; return o[0] + o[1];", "o[0] = x; if (y > 2) keep.push(o); o[1] = y; return o[0] + o[1] + show(keep.pop());",
  "o[0] = x; o[1] = o[0] * 2; o[0] = y; return [o[0], o[1]];", "o[3] = x; o[-1] = y; return [o[3], o[-1], o];", "o[0] = x; return o.length + o[0];", "o[0] = x; new Uint8Array(o.buffer)[0] = 9; return o[0];",
  "o[0] = x; o[1] = y; let s = 0; for (let k = 0; k < 3; k++) s += o[k]; return s;", "o[0] = x; let s = 0; for (let k = 0; k < n; k++) { s += o[0]; o[0] = k; } return s + o[0];",
  "o[1] = y; let s = 0; for (let k = 0; k < n; k++) { s += o[1]; if (k === 2) far(() => (o[1] = 8)); } return s;", "o[0] = x; const [a, b] = o; return [a, b];", "o[0] = x; let s = ''; for (const v of o) s += v; return s;",
  "o[0] = x; const p = new T(3); p[0] = y; return [o === p, o === o, add(o, o, p), p];", "o[0] = x; const p = new T(3); p[0] = y; return add(new T(3), o, p)[0];", "o[0] = x; const p = y > 2 ? o : new T(3); p[1] = 4; return [o[1], p[0]];",
  "o[0] = x; try { o[1] = y; if (n > 2) throw o; } catch (e) { e[2] = 6; } return o[0] + o[1] + o[2];", "o[0] = x; const get = () => o[0]; o[0] = y; return get();", "o[0] = x; const h = { o }; h.o[1] = y; return o[1];",
  "o[0] = x; o[n] = y; return [o[0], o[1], o[2]];", "o[0] = x; o[0] += y; o[1]++; o[2] -= 1; return [o[0], o[1], o[2]];", "o[0] = x; o.fill(2, 1); return o[1] + o[0];", "o[0] = x; return [typeof o, o instanceof T, 0 in o, 5 in o, delete o[7]];",
  "o[0] = { valueOf() { o[1] = 3; return x; } }; return [o[0], o[1]];", "o[0] = x; function* each() { yield o[0]; o[0] = y; yield o[0]; } return [...each()];", "const p = new T([x, y, 1]); return p[0] + p[1] + p[2];", "return new T([x, y]);",
  "return new T([x, , y]);", "const l = [x, y], p = new T(l); l[0] = 5; return [p[0], l];", "let p = o; for (let k = 0; k < n; k++) { const q = new T(3); q[0] = p[0] + x; p = q; } return p[0];", "o[0] = o[1] = o[2] = x; return o[1];",
  "let s = 0; for (let k = 0; k < n; k++) { const q = new T(2); q[1] = all[0] + k; keep[0] = q; s += all[0] + q[1]; } return s + show(keep.pop());", "o[0] = -0; o[1] = 0.1; o[2] = 256; return [o[0], o[1], o[2], o];",
];
const add = (o, a, b) => { o[0] = a[0] + b[0]; o[1] = a[1] + b[0]; o[2] = a[0] + b[2]; return o; };
for (const T of [Float32Array, Float64Array, Int32Array, Uint8Array, Int16Array, Uint8ClampedArray]) for (const body of bodies) {
  const run = new Function("T", "far", "add", "show", "keep", "all", `/* ${++serial} */ return (x, y, n) => { const o = new T(3); ${body} };`)(T, far, add, show, [], T.of(4)), all = [];
  for (let r = 0; r < 70; r++) {
    try { all.push(show(run(r < 40 || r & 1 ? r + 0.5 * (r & 2) : odd[(r >> 1) % odd.length], r < 40 || !(r & 1) ? r & 3 : odd[(r >> 1) % odd.length], r % 5))); } catch (e) { all.push(e.constructor.name); }
  }
  console.log(T.name, body.slice(0, 60), hash(all.join()));
}
const values = Array.prototype[Symbol.iterator], pair = (x, y) => new Float64Array([x, y])[1];
let sum = 0;
for (let r = 0; r < 200; r++) { if (r === 150) Array.prototype[Symbol.iterator] = function* () { yield 1; yield 2; }; sum += pair(r, r); }
Array.prototype[Symbol.iterator] = values;
console.log(sum);

const sides = [0, -0, 3, -4, 0.1, 1e-200, 1e200, 5e-324, 1.7976931348623157e308, Infinity, -Infinity, NaN, "2", undefined];
for (const call of ["Math.hypot(x, y)", "Math.hypot(x, y, z)", "Math.hypot(x)", "Math.hypot(x, y, z, x)", "Math.hypot(x, 0, z)", "1 / Math.hypot(x, x, x)"]) {
  const run = new Function(`/* ${++serial} */ return (x, y, z) => ${call};`)(), all = [];
  for (let r = 0; r < 60; r++) all.push(run(r * 0.37, 1.5 - r, r / 7));
  for (const x of sides) for (const y of sides) for (const z of sides) all.push(show(run(x, y, z)));
  console.log(call, hash(all.join()));
}
{
  const run = (x, y, z) => Math.hypot(x, y, z), seen = new Set();
  for (let r = 0; r < 900; r++) seen.add(r & 1 ? run(Number.MAX_VALUE, Number.MAX_VALUE, NaN) : run(r * 0.5, 0.5, 0.25) > 0);
  console.log([...seen].join());
}
for (const key of ["Math.min(w - 1, Math.max(0, i - h))", "clamp(i - h, w)", "Math.floor(i - h)", "Math.abs(i - h)"]) {
  const run = new Function("clamp", `/* ${++serial} */ return (l, w, h) => { let s = 0.5; for (let i = 0; i < 9; i++) s += (l[${key}] ?? 7) * 0.25; return s; };`)((v, w) => (v < 0 ? 0 : v >= w ? w - 1 : v)), all = [];
  for (let r = 0; r < 60; r++) all.push(run([1, 2, 3, 4, 5, 6], 6, r < 40 ? r & 3 : [0.5, -0, NaN, "1", 2 ** 31, -(2 ** 31)][r % 6]));
  console.log(key, hash(all.join()));
}
