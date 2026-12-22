// STATISTIC: BodiesCopiedForElementsOfViews >= 1
function round(l, r, P, S) {
  let n;
  l ^= P[0];
  n = S[l >>> 24];
  n += S[0x100 | ((l >> 16) & 0xff)];
  n ^= S[0x200 | ((l >> 8) & 0xff)];
  n += S[0x300 | (l & 0xff)];
  r ^= n ^ P[1];
  n = S[r >>> 24];
  n += S[0x100 | ((r >> 16) & 0xff)];
  n ^= S[0x200 | ((r >> 8) & 0xff)];
  n += S[0x300 | (r & 0xff)];
  l ^= n ^ P[2];
  n = S[l >>> 24];
  n += S[0x100 | ((l >> 16) & 0xff)];
  n ^= S[0x200 | ((l >> 8) & 0xff)];
  n += S[0x300 | (l & 0xff)];
  r ^= n ^ P[3];
  return l ^ r ^ P[17];
}
function mix(a, b, k) {
  const x = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[k & 7] * b[(k >> 3) & 7];
  const y = a[3] - b[3] + a[4] + (k >>> 29 ? a[7] : b[5]);
  return x + y;
}
function update(state, table, byte) {
  const low = state[0] ^ byte;
  state[0] = table[low & 0xff] ^ (state[1] >>> 8);
  state[1] = table[(low >>> 8) & 0xff] ^ state[2];
  state[2] = table[0x100 | (byte & 0x7f)] + state[3];
  return state[0] + table[byte & 15];
}
const ints = (length, Kind, seed) => Kind.from({ length }, (_, i) => Math.imul(i + seed, 0x9e3779b1) >> (i % 5));
const resizable = (length, most) => {
  const view = new Int32Array(new ArrayBuffer(length * 4, { maxByteLength: most * 4 }));
  view.set(ints(length, Int32Array, 3));
  return view;
};
const detached = length => {
  const view = ints(length, Int32Array, 5);
  structuredClone(view.buffer, { transfer: [view.buffer] });
  return view;
};
const said = new Set();
const tell = (name, value) => {
  const line = name + " " + String(value);
  if (!said.has(line)) {
    said.add(line);
    console.log(line);
  }
};
function runRounds(name, P, S) {
  let sum = 0;
  for (let i = 0; i < 300; i++) sum = (sum + round(i * 0x01020305, ~i, P, S)) | 0;
  tell(name, sum);
}
for (let turn = 0; turn < 3; turn++) {
  runRounds("round", ints(18, Int32Array, 1), ints(1024, Int32Array, 2));
  runRounds("P short", ints(17, Int32Array, 1), ints(1024, Int32Array, 2));
  runRounds("P of one", ints(1, Int32Array, 1), ints(1024, Int32Array, 2));
  runRounds("S short by one", ints(18, Int32Array, 1), ints(1023, Int32Array, 2));
  runRounds("S short", ints(18, Int32Array, 1), ints(300, Int32Array, 2));
  runRounds("empty", new Int32Array(0), new Int32Array(0));
  runRounds("resizable", resizable(18, 40), resizable(1024, 2048));
  runRounds("detached", ints(18, Int32Array, 1), detached(1024));
  const shrinking = resizable(1024, 2048),
    keys = ints(18, Int32Array, 1);
  let sum = 0;
  for (let i = 0; i < 300; i++) {
    if (i === 150) shrinking.buffer.resize(2000);
    if (i === 200) shrinking.buffer.resize(8192);
    sum = (sum + round(i * 0x01020305, ~i, keys, shrinking)) | 0;
  }
  tell("shrinking", sum);
}
for (let turn = 0; turn < 2; turn++)
  for (const lengths of [
    [8, 8],
    [5, 8],
    [8, 4],
    [0, 0],
    [3, 3],
  ]) {
    let sum = 0;
    const a = Float64Array.from({ length: lengths[0] }, (_, i) => i + 0.5),
      b = Float64Array.from({ length: lengths[1] }, (_, i) => 2 - i);
    for (let i = 0; i < 400; i++) sum += mix(a, b, i % 2 ? i : -i);
    tell("mix " + lengths.join(), sum);
  }
for (const length of [384, 383, 256, 10]) {
  const state = new Uint32Array(4),
    table = ints(length, Uint32Array, 9);
  let sum = 0;
  for (let i = 0; i < 500; i++) sum += update(state, table, i * 37);
  tell("update " + length, sum + " " + state.join());
}
const same = ints(384, Uint32Array, 4);
for (let i = 0; i < 300; i++) update(same, same, i);
tell(
  "one view for both",
  same.reduce((sum, value) => (sum + value) | 0, 0),
);
