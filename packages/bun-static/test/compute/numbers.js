// Comparisons, counters, hashes and dispatch, at the edges of their quick paths.
const one = Math.min(process.argv.length, 1);
const show = x => (Object.is(x, -0) ? "-0" : String(x));
const print = (...all) => console.log(all.map(show).join(" "));

// Integers that may be undefined or NaN.
const [bytes, words, text] = [new Uint8Array([0, one, 255]), new Int32Array([-(2 ** 31), -one, 0]), "\0a".repeat(one)];
for (let i = -one; i < 4; i++)
  for (let k = -one; k < 4; k++) {
    const [a, b, c, n] = [bytes[i], words[k], text.charCodeAt(k), k & 255];
    print(a < b, a <= b, a > b, a >= b, a < c, a <= c, a > c, a >= c);
    print(a < n, a <= n, n > a, n >= a, n < a, a < k, a >= k, b < n, b >= 0, c <= 0, c < 0, 97 >= c);
    const d = i ? (k ? i : null) : true;
    print(d < n, d <= 0, d >= a);
  }

// Counters that leave 32 bits, and those that stop being exact.
function walk(list, from, count) {
  let [up, down, sum] = [from, from, 0];
  for (let n = 0; n < count; n++) sum += (list[up++] | 0) + (list[--down] | 0);
  return [up, down, sum];
}
function smooth(list, at, count) {
  for (let n = 0; n < count; n++) list[at] = list[at] * 0.5 + list[++at];
  return [at, ...list];
}
for (const from of [0, 2, -2, 0.5, 2 ** 31 - 2, 1 - 2 ** 31, 2 ** 32 + 1, -(2 ** 32), 2 ** 53 - 2])
  print(...walk([1, 2, 3, 4], from * one, 4), ...smooth(new Float64Array([1, 2, 3, 4]), from * one, 4));
for (let n = 0, up = 2 ** 53 - 3, down = 3 - 2 ** 53; n < 6 * one; n++) print(++up, --down, up - 1, down + 1, up + 2);

// Keys of each kind, in tables of the build and of the run.
const token = {};
const KEYS = [0, -0, NaN, 1, 1.5, -1, 2 ** 53, "", "1", undefined, null, true, false, token, Symbol.iterator];
const early = new Map(KEYS.map((key, n) => [key, n]));
const late = new Map(KEYS.map((key, n) => [typeof key === "number" ? key * one : key, n]));
for (const key of [...KEYS, (one - 1) / (one - 1), Math.sqrt(-one), `${one}`, {}]) print(early.get(key), late.get(key));
const whole = new Set([one - 1, one, 7]);
print(
  whole.has(-0 * one),
  whole.has(one / 1),
  whole.has(bytes[0]),
  whole.has(bytes[9]),
  whole.has(Math.sqrt(49 * one)),
);

// Characters of narrow and wide strings, and of ropes.
for (const s of [
  "a\xff",
  "a\u0100",
  "x".repeat(300 * one) + "\xe9".repeat(300),
  "y".repeat(300) + "\u4e00".repeat(300 * one),
])
  print(s[0], s[one], s[s.length - 1], s[s.length], s[-one], s[0] === "a");

// Receivers of many kinds.
class Sized {
  constructor(n) {
    if (n) this.length = n;
  }
}
const things = [
  "ab".repeat(one),
  [one],
  ["x", one],
  [[]],
  new Sized(one),
  new Sized(0),
  bytes,
  5,
  true,
  { length: "?" },
  show,
];
for (const thing of things) print(thing.length, thing[0], thing.missing);
