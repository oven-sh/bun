// Operands that are no numbers, and arrays of several kinds. With an argument, each place also meets what a profile has not.
const isWhole = process.argv.length > 2;
const odd = [undefined, null, true, false, 0, -0, 2.5, NaN, 2 ** 32 + 1, 2 ** 70, "", "3", [2], { valueOf: () => 5 }];
const show = x => (Object.is(x, -0) ? "-0" : String(x));

const isOdd = n => n % 2 === 1;
function ofFlags(list, n, out) {
  for (let at = 1; at < list.length; at++) {
    const [a, b] = [list[at - 1], list[at]];
    out.push(a + b, n + a, a - b, n * a, -n * b, n / b, a % b, a ** 2, n ** b, -a, ~b, +a);
    out.push(a | (b << 1), n & a, a ^ b, n >> a, -n >>> b, a == b, a == n, a == null, a < b, n >= a);
    out.push((at > 1) + n, (at > 1) - (at > 2), at > 1 == a, (at > 1) | b, (at > 1) + "");
  }
}
function ofMissing(list, table, text, out) {
  for (let at = 0; at < list.length + 3; at++)
    out.push(list[at] | at, (list[at + 1] << 1) & table[text[at]], ~list[at], list[at] >>> 0, list[at] + 1);
}
class Matrix {
  constructor(rows) {
    this.rows = rows;
  }
  get(row, column) {
    return this.rows[row][column];
  }
  set(row, column, value) {
    this.rows[row][column] = value;
  }
}
function swap(list, a, b) {
  const first = list[a];
  list[a] = list[b];
  list[b] = first;
}
function ofViews(kinds, value, out) {
  const matrix = new Matrix(kinds.map(Kind => Kind.from([1, -2.5, 300, 2 ** 31])));
  for (let row = 0; row < kinds.length; row++) {
    for (let column = 0; column < 4; column++) matrix.set(row, column, matrix.get(row, 3 - column) + value);
    (swap(matrix.rows[row], 0, 3), swap(matrix.rows[row], 1, isWhole ? 5 : 2));
    out.push(...matrix.rows[row]);
  }
}

let hash = 0;
const table = { a: 1, b: 6, undefined: 4, null: 2, true: 8 };
function round(n, flags, numbers, kinds) {
  const out = [];
  (ofFlags(flags, n, out), ofMissing(numbers, table, isWhole ? flags : "abc", out), ofViews(kinds, n, out));
  hash = Bun.hash.crc32(out.map(show).join() + hash);
}
for (let n = 0; n < 2e4; n++)
  round(n % 3, [n, n >> 1, n >> 2, n >> 3].map(isOdd), [n, , 7], [Float32Array, Uint16Array, Array]);
const kinds = [Int8Array, Uint8Array, Uint8ClampedArray, Buffer, Int32Array, Uint32Array, Float16Array, Float64Array];
// No prediction follows this call.
const unforeseen = new Function("f", process.argv.length + "; f(...[].slice.call(arguments, 1))");
for (const a of isWhole ? odd : []) for (const b of odd) unforeseen(round, a, [a, b, true, a], [a, b], kinds);
console.log(hash);

// These are predicted to be booleans.
const optionsOf = text => ({ scale: false, pad: false, ...JSON.parse(text) });
function scaled({ scale, pad }) {
  const out = [];
  for (let n = -2; n < 3; n++) out.push(n * scale + pad, scale - pad, scale ** 2, (scale << n) | pad, (n > 0) / scale);
  return out.map(show).join();
}
const settings = ["true", "false", "null", "-0", "2.5", "1e30", '"3"'];
for (let n = 0; n < 5e3; n++) scaled(optionsOf("{}"));
for (const a of isWhole ? settings : [])
  for (const b of settings) console.log(scaled(optionsOf(`{ "scale": ${a}, "pad": ${b} }`)));

class Link {
  constructor(count, isOn, name, any, next) {
    this.count = count;
    this.isOn = isOn;
    this.name = name;
    this.any = any;
    this.next = next;
  }
}
const [link, points] = [(...all) => new Link(all[0], all[1], all[2], all[3], all[4]), []];
let last = null;
for (let n = 0; n < 2e5; n++) {
  last = link(n, isOdd(n), "a" + (n & 7), n / 2, last);
  if (n < 5e4) points.push({ x: n, y: n });
}
Bun.gc(true);
// Few of these get another key, but it is those that are used.
const chosen = points.slice(0, 100);
for (const point of chosen) point.weight = 1;
for (let n = 0; n < 1e5; n++) for (const { x, weight } of chosen) hash = (hash + x * weight) | 0;
for (let at = 0; isWhole && at < 5; at++)
  console.log(odd.map(x => Object.values(link(...[1, true, "a", 0.5, null].with(at, x))).map(show)).join(" "));
for (; last; last = last.next) hash = (hash + last.count + last.isOn + last.name.length + last.any) | 0;
console.log(hash, points.length);
