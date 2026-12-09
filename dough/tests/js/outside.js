// Reads and writes outside of arrays, and built-in functions on arrays of doubles.
const isLate = process.env.DOUGH_PROFILE === undefined;
function doubles(n) {
  const a = [];
  for (let i = 0; i < n; i++) a.push(i + 0.25);
  return a;
}
function count(a, from, to) {
  let n = 0;
  for (let i = from; i < to; i++) n += a[i] === undefined ? 1 : 1000;
  return n;
}
function rounds(f) {
  let text = "";
  for (let r = 0; r < 200; r++) text = String(f(r));
  return text;
}
const show = (name, f) => console.log(name, rounds(f));

for (const make of [doubles, n => doubles(n).map(Math.floor), n => new Float64Array(n), n => new Uint8Array(2 * n).subarray(n), n => new BigInt64Array(n)]) {
  const a = make(20);
  show("outside", () => [count(a, -30, 0), count(a, 0, 20), count(a, 10, 50)]);
}
const shrinks = new ArrayBuffer(16, { maxByteLength: 64 }), follows = new Int32Array(shrinks);
show("resized", r => (shrinks.resize(r > 190 && isLate ? 64 : 16), count(follows, -2, 20)));
const goes = new Int16Array(8);
show("detached", r => (r === 190 && isLate && goes.buffer.transfer(), [count(goes, -1, 10), goes.byteLength]));
function below(a, r) {
  for (let i = -3; i < 3; i++) a[i] = i + r;
  return [a[-3], a[-1], a[2], a.length, Object.keys(a)];
}
show("below", r => [below([], r), below(new Int8Array(3), r), below({}, r)]);
let converted = 0;
show("converted", () => (new Int8Array(1)[-1] = { valueOf: () => ++converted }) && converted);
show("far below", r => { const a = []; a[-16384] = r; a[-16385] = 1; a[-2147483648] = 2; return [a[-16384], a[-16385], a[-2147483648], Object.keys(a)]; });
const inherits = doubles(4);
show("inherited", r => {
  if (r === 190 && isLate) Object.defineProperty(Array.prototype, "-2", { get: () => 7, configurable: true }), (Object.prototype[6] = 8);
  return [count(inherits, -3, 8), inherits[-2], inherits[6]];
});
delete Array.prototype[-2];
delete Object.prototype[6];
