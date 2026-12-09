// What a loop reads from one buffer while it writes to another, which turns out to be the same
let serial = 0;
const hash = s => { let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h; };
const far = f => JSON.parse("1", () => f());
const pairs = {
  same: T => { const a = new T(16); return [a, a]; },
  views: T => { const a = new T(16); return [a, new T(a.buffer)]; },
  shifted: T => { const b = new ArrayBuffer(17 * T.BYTES_PER_ELEMENT); return [new T(b, 0, 16), new T(b, T.BYTES_PER_ELEMENT, 16)]; },
  bytes: T => { const a = new T(16); return [a, new Uint8Array(a.buffer)]; },
  shared: T => { const b = new SharedArrayBuffer(16 * T.BYTES_PER_ELEMENT); return [new T(b), new T(structuredClone(b))]; },
  short: T => [new T(2), new T(16)],
};
class List extends Array { constructor(n) { super(n); this.fill(0); } static get [Symbol.species]() { return Array; } set(l) { l.forEach((v, i) => (this[i] = v)); } }
const lists = { same: () => { const a = Array(16).fill(0); return [a, a]; }, short: () => [[0, 0], Array(16).fill(0)], derived: () => { const a = new List(16); return [a, a]; }, holes: () => [Array(16), Array(16)] };
const bodies = [
  "s += a[i]; b[i] = s & 63; s += a[i];", "b[i] = a[3] + 1; s += a[3];", "s += a[i + 1]; b[i + 1] = 7; s += a[i + 1] * 2;", "if (i & 1) b[2] = i; else b[3] = i; s += a[2] + a[3];",
  "s += a[i]; if (a[i] > 2) b[i] = 1; else b[i] = 5; s += a[i];", "for (let k = 0; k < 3; k++) { b[i] = a[k] + i; s += a[k]; }", "s += a[i]; c[i] = 1; b[i] = 2; s += a[i] + c[i];",
  "s += a[1]; b.fill(i, 0, 2); c[i] = 1; s += a[1];", "s += a[1]; new DataView(b.buffer).setInt8(b.byteOffset + a.BYTES_PER_ELEMENT, i); c[i] = 1; s += a[1];", "s += a[1]; c[i] = 1; if (i === 9) far(() => a[1]++); s += a[1];",
  "s += one(a[1]) + one(a[1]);", "s += a[1]; c[i] = 1; if (i === 9) { b[1] = 9; return s + a[1]; }",
  "s += a[1]; c[i] = 1; if (i === 9) { far(() => (a[1] = 9)); return s + a[1]; }", "s += a[1]; c[i] = 1; if (i === 9) { a.fill(9); s += a[1]; break; }", "s += a[1]; c[i] = 1; if (i === 9) { a[1] = 9; s += a[1]; break; }",
  "t = a[i]; c[i] = 1; if (i === 9) { a[i] = 9; return s + t + a[i]; } s += a[i];", "b[i] = a[i]; s += b[i]; c[i] = 2; s += a[i] + b[i];", "t = i < 11 ? i : -2147483648; s += a[(t - 2147483647 - 1 + 2147483647 + 1) | 0] ?? 3; b[i] = 1; s += a[t] ?? 5;", "s += a[1]; t = i & 1 ? b : c; t[1] = i; s += a[1];", "s += a[1]; b.set([i, i]); s += a[1];", "s += a[1]; c[0] = i; b.copyWithin(1, 0, 1); b[0] = i; s += a[1];",
];
const loops = ["for (let i = 0; i < 12; i++) { B }", "for (let j = 0; j < n; j++) for (let i = 0; i < 12; i++) { B }", "for (let j = 0; j < n; j++) { for (let i = 0; i < 12; i++) { B } a[1]++, a[2]++, a[3]++; }",
  "for (let j = 0; j < n; j++) { for (let i = 0; i < 12; i++) { B } [a, b] = [b, a]; }", "for (let j = 0; j < n; j++) { far(() => a[3]++); for (let i = 0; i < 12; i++) { B } }"];
for (const T of [Float64Array, Int32Array, Uint8Array]) for (const loop of loops) for (const body of bodies) {
  const all = [];
  for (const name in pairs) {
    const run = new Function("far", `/* ${++serial} */ const one = v => v + 1; return (a, b, c, n) => { let s = 0, t; ${loop.replace("B", body)} return s; };`)(far);
    for (let r = 0; r < 14; r++) {
      const [a, b] = r === 9 || r > 11 ? pairs[name](T) : [new T(16), name === "bytes" ? new Uint8Array(128) : new T(16)];
      for (let i = 0; i < a.length; i++) a[i] = (i * 3 + r) & 7;
      all.push(run(a, b, new T(16), 3), a.join(""));
    }
  }
  console.log(T.name, loop.length, body, hash(all.join()));
}
for (const [kind, second] of [["Int32Array", "new Int32Array(16)"], ["Int32Array", "a"], ["Int32Array", "new Int32Array(a.buffer)"], ["Int32Array", "a.subarray(1)"], ["Int32Array", "Array(16).fill(0)"], ["Array", "Array(16).fill(0)"], ["Array", "a"], ["Array", "new Int32Array(16)"]]) {
  const run = new Function(`/* ${++serial} */ const a = ${kind}.from({ length: 16 }, (_, i) => i), b = ${second};
    return n => { let s = 0; for (let j = 0; j < n; j++) for (let i = 0; i < 12; i++) { s += a[i] + a[2]; b[i] = s & 15; s += a[i] + a[2]; } return s; };`)();
  let sum = 0;
  for (let r = 0; r < 200; r++) sum += run(3);
  console.log(kind, second, sum);
}
const more = ["s += a[1]; b.push(i); c[i] = 1; s += a[1] + a.length;", "s += a[15]; c[i] = 1; b.pop(); s += a[15 - i];", "s += a[0]; c[i] = 1; b.shift(); s += a[0];", "s += a[0]; b[0] = i > 5; s += a[0];", "s += a[0]; b[0] = true; c[i] = 1; s += a[0];",
  "s += a[0]; b[0] = 'x'; s += a[0];", "s += a[0]; b[0] = i / 2; s += a[0];", "s += a[0]; c[i] = 1; b.length = 16 - i; s += a[15];", "s += a[0]; c[i] = 1; b.reverse(); s += a[0];", "s += a[0]; c[i] = 1; [b[0], b[1]] = [b[1], i]; s += a[0];",
  "s += a[0]; c[i] = 1; b[16 + i] = i; s += a[16] ?? 0;", "s += a[0]; c[i] = 1; delete b[0]; s += a[0] ?? 7;", "s += a[0]; c[i] = 1; b.splice(0, 1, i); s += a[0];", "s += a[0]; c[i] = 1; b.unshift(i); s += a[0];"];
for (const part of [1, 0.5]) for (const loop of loops) for (const body of [...bodies.filter(it => !/DataView|set\(/.test(it)), ...more]) {
  const all = [];
  for (const name in lists) {
    const run = new Function("far", `/* ${++serial} */ const one = v => v + 1; return (a, b, c, n) => { let s = 0, t; ${loop.replace("B", body)} return s; };`)(far);
    for (let r = 0; r < 14; r++) {
      const [a, b] = r === 9 || r > 11 ? lists[name]() : [Array(16).fill(0), Array(16).fill(0)];
      for (let i = name === "holes" && r > 11 ? 5 : 0; i < a.length; i++) a[i] = ((i * 3 + r) & 7) * part;
      all.push(run(a, b, Array(16).fill(0), 3), a.join(""));
    }
  }
  console.log(part, loop.length, body, hash(all.join()));
}
