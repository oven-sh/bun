// Functions that read several bytes in a row out of a parameter, under a position that is a parameter too.
const said = [];
function say(run) {
  try {
    said.push(String(run()));
  } catch (error) {
    said.push(error.constructor.name);
  }
}
const doubles = new Float64Array([-0]);
const bytes = new Uint8Array(doubles.buffer);
const readers = {
  double(from, at) {
    bytes[0] = from[at];
    bytes[1] = from[at + 1];
    bytes[2] = from[at + 2];
    bytes[3] = from[at + 3];
    bytes[4] = from[at + 4];
    bytes[5] = from[at + 5];
    bytes[6] = from[at + 6];
    bytes[7] = from[at + 7];
    return doubles[0];
  },
  fixed(from, end) {
    return (from[end - 4] | (from[end - 3] << 8) | (from[end - 2] << 16) | (from[end - 1] << 24)) >>> 0;
  },
  big(from, at) {
    return (from[at] * 0x1000000 + ((from[at + 1] << 16) | (from[at + 2] << 8) | from[at + 3])) >>> 0;
  },
  stepped(from, at) {
    const one = from[at++] & 255,
      two = from[at++] & 255,
      three = from[at++] & 255,
      four = from[at++] & 255;
    return [one, two, three, four, at].join(".");
  },
  first(from) {
    return (from[0] << 24) ^ (from[1] << 16) ^ (from[2] << 8) ^ from[3];
  },
  changes(from, at, change) {
    const one = from[at] & 255;
    change(from);
    return one + ":" + ((from[at + 1] << 24) | (from[at + 2] << 16) | (from[at + 3] << 8) | (from[at + 4] & 255));
  },
};
globalThis.readers = readers;
const call = (name, ...given) => globalThis.readers[name](...given);
const asked = [];
const spy = new Proxy([1, 2, 3, 4, 5, 6, 7, 8, 9], { get: (target, key) => (asked.push(String(key)), target[key]) });
const shared = new Uint8Array(Array.from({ length: 40 }, (_, i) => (i * 37) & 255));
const resizable = new ArrayBuffer(16, { maxByteLength: 32 });
new Uint8Array(resizable).set([9, 8, 7, 6, 5, 4, 3, 2, 1, 250, 251, 252, 253, 254, 255, 128]);
const sources = [
  shared,
  Buffer.from(shared),
  shared.subarray(3, 12),
  new Uint8Array(resizable),
  new Uint8Array(resizable, 4),
  new Uint8ClampedArray(shared),
  new Int8Array(shared),
  new Uint16Array(shared),
  new Float32Array([1.5, -2.5, 300, NaN, 1e20, 0, 0, 0, 3]),
  Array.from(shared),
  [1, , 3, "4", 5.5, undefined, null, {}, 9],
  "0123456789abcdef",
  { 0: 1, 1: 2, 2: 3, 3: 4, 4: 5, length: 5 },
  spy,
  new BigUint64Array(9),
  null,
  undefined,
  7,
];
const places = [
  0,
  1,
  4,
  8,
  31,
  32,
  33,
  36,
  39,
  40,
  2147483640,
  2147483645,
  2147483647,
  -1,
  -4,
  -0,
  0.5,
  NaN,
  Infinity,
  "1",
  "x",
  undefined,
  null,
  1n,
  { valueOf: () => 2 },
  Symbol.iterator,
];
for (const name of ["double", "fixed", "big", "stepped", "first"]) {
  for (const source of sources) {
    for (const place of places) say(() => call(name, source, place));
  }
}
say(() => asked.join());
for (const change of [
  from => from.fill(255),
  from => structuredClone(from.buffer, { transfer: [from.buffer] }),
  () => {},
  from => Object.setPrototypeOf(from, null),
]) {
  for (const place of [0, 2, 10, 60]) say(() => call("changes", new Uint8Array(shared), place, change));
}
for (const change of [() => resizable.resize(6), () => resizable.resize(32)]) {
  for (const place of [0, 4, 12]) say(() => call("changes", new Uint8Array(resizable), place, change));
}
let sum = 0;
for (let i = 0; i < 3000; i++)
  sum = (sum + call("fixed", shared, 4 + (i % 33)) + call("big", shared, i % 36) + call("first", shared)) % 1000000007;
say(() => sum);
console.log(said.length, said.join("\n"));
