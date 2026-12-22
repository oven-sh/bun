const lists = [
  [],
  [1],
  [1, 2, 3, 70000, -1, 255, 256, -2147483648, 2147483647],
  Array.from({ length: 41 }, (_, i) => i * 7919 - 40000),
  [0.5, -0.5, 1e10, NaN, -0, 3],
  [1, , 3],
  [0.5, , 3.5],
  [1, undefined, 2.5, , -3],
  Array.from({ length: 41 }, (_, i) => i * 1234.75 - 9999),
  Object.seal([1, 2, 3]),
];
const kinds = [
  Int8Array,
  Uint8Array,
  Uint8ClampedArray,
  Int16Array,
  Uint16Array,
  Int32Array,
  Uint32Array,
  Float32Array,
  Float64Array,
];
for (const list of lists)
  for (const Kind of kinds)
    console.log(Kind.name, [...new Kind(list)].map(it => (Object.is(it, -0) ? "-0" : String(it))).join());
const grown = [];
for (let turn = 0; turn < 300; turn++) grown.push(turn * 300);
console.log(
  new Uint16Array(grown).join(),
  new Uint8Array(grown).join(),
  new Int32Array(grown).join(),
  new Float32Array(grown).join(),
);
