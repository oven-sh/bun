// Small functions that compute with bits are copied into the loops that call them, in parts.
const { imul } = Math;
function mix(a, b) {
  const x = Math.imul(a ^ (a >>> 15), 0x2c1b3c6d) ^ Math.imul(b + 1, 0x297a2d39);
  return Math.imul(x ^ (x >>> 13), 0x45d9f3b) >>> 2;
}
const fnv = (hash, byte) => imul(hash ^ byte, 16777619);
const width = (a, b) => (32 - Math.clz32(a) + Math.floor(b)) >>> 0;
const xor = (a, b) => a ^ (b << a);
const same = (a, b) => (b | 0, a);
const labeled = (a, b) => Math.imul(Math.imul(a, 3) >>> 1, 5) / 4 + b;
const loops = [
  (hash, list) => {
    for (const x of list) hash = mix(hash, x);
    return hash;
  },
  (hash, list) => {
    for (let i = 0; i < list.length; i++) hash = fnv(hash, list[i]);
    return hash;
  },
  (hash, list) => {
    for (const x of list) if (x) hash = width(hash, x);
    return hash;
  },
  (hash, list) => {
    for (const x of list) hash = xor(hash, x);
    return hash;
  },
  (hash, list) => {
    for (const x of list) hash = same(hash, x);
    return hash;
  },
  (hash, list) => {
    for (let i = 0; i < list.length; i++) hash = mix(hash) + fnv(...list);
    return hash;
  },
  // These go on from slow paths.
  (hash, list) => {
    for (const x of new Set(list).values()) hash = mix(hash, x % 1000) ^ mix(-hash % 7, 1);
    return hash;
  },
  (hash, list) => {
    const rows = list.map((x, i) => ({ ["k" + (calls % 32) + i]: 0, x }));
    for (const row of [...rows, new Proxy({ x: 3 }, {})]) hash = mix(mix(hash, row.x), row["k" + (calls % 32) + 1]);
    return hash;
  },
  (hash, list) => {
    for (const x of list) hash = labeled(x % 3, hash);
    return hash;
  },
  (hash, list) => list.map((x, i) => (mix(hash, i) % 7) / 2 + xor(hash, x)),
];
let calls = 0;
const counted = { valueOf: () => ++calls };
const VALUES = [
  0,
  -0,
  3,
  -1.5,
  2 ** 31,
  2 ** 32 - 1,
  2 ** 53,
  1e30,
  NaN,
  -Infinity,
  "7",
  "a",
  null,
  undefined,
  1n,
  counted,
];
function all() {
  for (const loop of loops)
    for (const first of VALUES) {
      const attempt = list => {
        try {
          const result = loop(first, list);
          return Object.is(result, -0) ? "-0" : typeof result + result;
        } catch (error) {
          return error.name;
        }
      };
      console.log([[], ...VALUES.map(x => [x, x])].map(attempt).join(" "), calls);
    }
}
all();
const original = Math.imul;
// The call that is under way still has the original.
VALUES.push({ valueOf: () => ((Math.imul = Math.imul === original ? (a, b) => a + b + 0.5 : original), 5) });
all();
globalThis.Math = {
  get imul() {
    return (calls++, original);
  },
  clz32: String,
  floor: x => -x,
};
all();
