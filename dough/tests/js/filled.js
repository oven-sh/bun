// `fill` with a number, on whatever comes.
let serial = 0;
const hash = s => { let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h; };
const show = a => a.length + ":" + Object.entries(a).map(([k, v]) => k + "=" + (Object.is(v, -0) ? "-0" : String(v)));
const usual = [n => new Array(n), n => new Array(n).fill(0.5), n => Array.from({ length: n }, (_, i) => ({ i })), n => new Uint8Array(n), n => new Uint8ClampedArray(n), n => new Int16Array(n),
  n => new Uint32Array(n), n => new Float16Array(n), n => new Float32Array(n), n => new Float64Array(n), n => new Int32Array(n + 3).subarray(2, n + 2)];
const detached = Kind => n => { const a = new Kind(n); a.buffer.transfer(); return a; };
const odd = [n => Object.freeze(new Array(n).fill(1)), n => Object.seal(new Array(n)), n => Object.defineProperty(new Array(n).fill(1), 1, { set(v) { this.was = v; }, get() { return 7; }, enumerable: true }),
  n => { const a = new Array(n + 60).fill(2); a.shift(); return a; }, n => new BigInt64Array(n), detached(Uint8Array), detached(Float64Array), n => new Uint8Array(new ArrayBuffer(n, { maxByteLength: 99 })),
  n => ({ length: n, fill: Array.prototype.fill }), n => Object.assign(new Array(n), { fill: Uint8Array.prototype.fill }), n => Object.assign(new Uint8Array(n), { fill: Array.prototype.fill }),
  n => new (class extends Array {})(n), () => [], () => new Uint8Array(0)];
for (const call of ["a.fill(v)", "a.fill(v, p)", "a.fill(v, p, q)", "a.fill(0)", "a.fill(-1, 1)", "a.fill(0.25, 0, -1)", "a.fill(v * 0.5)"]) {
  for (const [k, make] of usual.entries()) {
    const all = [], run = new Function("a", "v", "p", "q", `/* ${"-".repeat(++serial)} */ const x = a[1]; let s = 0; for (let i = 0; i < 3; i++) { const y = a[1], r = ${call}; s += y + ":" + a[1] + (r === a); } return x + s;`);
    const once = (a, v, p, q) => { try { all.push(run(a, v, p, q)); } catch (e) { all.push(e.name); } all.push(show(a)); };
    for (let r = 0; r < 30; r++) once(make(r % 3 ? 6 : 200), r, 1, 4);
    for (const [v, p, q] of [[300, -2, 99], [-1, -99, -1], [2 ** 31, 4, 2], [0.5, 6, 6], [NaN, 0, 2], [-0, 0, 2], ["7", 0, 2], [1, 0.5, 2.5], [1, "1", undefined], [true, 0, 2], [{ valueOf: () => 3 }, 0, 2], [5n, 0, 2], [3, 2147483647, -2147483648]]) once(make(6), v, p, q);
    once(odd[(k + serial) % odd.length](6), 4, 1, 4);
    for (const other of [...odd, ...usual]) once(other(6), 4, 1, 4);
    console.log(call, k, hash(all.join()));
  }
}
const table = [1, 2, 3];
let sum = 0;
function clear(a) { a.fill(9); }
for (let r = 0; r < 40000; r++) {
  for (let i = 0; i < table.length; i++) sum += table[i];
  clear(r === 30000 ? table : [0, 0]);
}
console.log(sum);
const above = Object.create(Array.prototype), saw = [];
for (let r = 0; r < 300; r++) {
  if (r === 290) Object.defineProperty(above, 1, { set(v) { saw.push(v); } });
  const a = Object.setPrototypeOf(new Array(3), above);
  clear(a);
  if (r > 287) saw.push(show(a));
}
console.log(saw.join());
