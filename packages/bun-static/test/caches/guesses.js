// What the compiler guesses about a callee or an array is replaced through a computed key, which it does not follow.
import { note, pick, random, report } from "./common.js";

const escaped = o => (new Proxy(o, {}), o);
function make(step) {
  return escaped({
    total: 0,
    advance(x, y = 2) {
      return x + y + step;
    },
    gather: (...all) => all.length,
    counted() {
      return arguments.length + this.total;
    },
    fail(x) {
      if (x === 7) throw new RangeError("seven");
      return x;
    },
    get doubled() {
      return this.total * 2;
    },
    words: new Int32Array(8),
    halves: new Uint16Array(8),
    floats: new Float32Array(8),
    bytes: Buffer.alloc(8),
  });
}
function calls(o) {
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    sum += o.advance(o.advance(i), o.gather(i, i, i)) + o.gather() + o.counted(1, 2) + o.doubled;
    try {
      o.total = o.fail(i);
    } catch (error) {
      sum += error.message.length;
    }
  }
  return sum;
}
function elements(o, value, end) {
  let sum = 0;
  for (let i = 0; i < end; i++) {
    ((o.words[i] = value), (o.halves[i] = i - 3), (o.floats[i] = value), (o.bytes[i] = o.words[i]));
    sum += (o.words[i] ^ o.halves[i]) + o.floats[i] * 2 + o.bytes[i] * 3 + o.words[i] * o.halves[i];
  }
  return [sum, o.words[value], o.bytes[end - 0.5]].join();
}
const functions = [
  undefined,
  1,
  {},
  x => x,
  Math.max,
  make(5).advance,
  make(1).gather,
  make(2).advance.bind(0, 1),
  new Proxy(() => 4, {}),
  class {},
];
const arrays = [
  () => [1.5],
  () => Object.freeze([1, 2]),
  () => ({}),
  () => "abcdefgh",
  () => null,
  () => {
    const a = new Int32Array(8);
    return (a.buffer.transfer(), a);
  },
  ...[Int8Array, Uint8ClampedArray, Int16Array, Uint32Array, Float64Array, BigInt64Array].map(C => () => new C(8)),
];
const values = [
  0,
  -0,
  1,
  -1,
  300,
  2.5,
  2 ** 31,
  2 ** 32 + 5,
  1e30,
  NaN,
  -Infinity,
  "7",
  null,
  undefined,
  true,
  1n,
  { valueOf: () => 9 },
];
for (let round = 0; round < 3000; round++) {
  const o = make(round);
  if (random(2)) Object.defineProperty(o, pick(["advance", "gather", "counted"]), { value: pick(functions) });
  if (!random(9))
    Object.defineProperty(
      o,
      pick(["doubled", "doubled"]),
      pick([{ value: 1 }, { get: undefined }, { get: o.counted?.bind?.(o) }]),
    );
  if (random(2)) o[Object.keys(o).at(-1 - random(4))] = pick(arrays)();
  (note(() => calls(o)), note(() => elements(o, pick(values), 6 + random(4))));
  if (round % 100 === 0) report(round);
}
const deep = escaped({
  there(n) {
    return 1 + this.back(n);
  },
  back(n) {
    return 1 + this.there(n);
  },
  get loop() {
    return 1 + this.loop;
  },
});
(note(() => deep.there(1)), note(() => deep.loop), report("deep"));
