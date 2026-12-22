// Object.is of anything with anything: numbers in both forms, every NaN, zeros, texts made anew, bigints, objects; constants on either side; numbers out of views, sums, lists of doubles.
const texts = ["", "a", "ab"],
  bytes = new Uint8Array([0, 1, 255]),
  floats = new Float64Array([0, -0, NaN, 1, 0.5, 2147483648, -1]),
  singles = new Float32Array([NaN, -0, 0.5]),
  bits = new Uint32Array([0xffffffff, 0x7fc00001, 0]),
  odd = new Float32Array(bits.buffer),
  doubles = [0.5, 1.5, -0.5];
const values = [
  0,
  -0,
  1,
  -1,
  1.5,
  NaN,
  Infinity,
  -Infinity,
  2147483647,
  2147483648,
  -2147483648,
  4294967295,
  0 / 0,
  -(0 / 0),
  Math.sqrt(-1),
  0 * -1,
  0.5 + 0.5,
  floats[0],
  floats[1],
  floats[2],
  floats[3],
  floats[5],
  singles[0],
  singles[1],
  odd[0],
  odd[1],
  bytes[1],
  doubles[0] + doubles[0],
  "",
  "a",
  "1",
  "a" + texts[0],
  texts[1],
  ["a", "b"].join(""),
  "ab",
  true,
  false,
  null,
  undefined,
  1n,
  2n - 1n,
  10n ** 20n,
  10n ** 20n,
  Symbol.iterator,
  {},
  [],
  () => 1,
  Object(1),
  new Date(0),
];
const same = values[values.length - 4],
  lines = [];
function any(a, b) {
  return Object.is(a, b) ? 1 : 0;
}
function nan(a) {
  return (
    (Object.is(a, NaN) ? 1 : 0) +
    (Object.is(NaN, a) ? 2 : 0) +
    (Object.is(a, -0) ? 4 : 0) +
    (Object.is(0, a) ? 8 : 0) +
    (Object.is(a, 1) ? 16 : 0) +
    (Object.is(a, "a") ? 32 : 0) +
    (Object.is(a, undefined) ? 64 : 0) +
    (Object.is(a, 1.5) ? 128 : 0) +
    (Object.is(a, 2147483648) ? 256 : 0) +
    (Object.is(null, a) ? 512 : 0)
  );
}
function grid() {
  let s = "";
  for (let i = 0; i < values.length; i++) {
    for (let k = 0; k < values.length; k++) s += any(values[i], values[k]);
    s += "\n";
  }
  return s;
}
function numbers(list) {
  let s = 0;
  for (let i = 0; i < list.length; i++)
    for (let k = 0; k < list.length; k++) s = (s * 3 + (Object.is(list[i], list[k]) ? 1 : 0)) | 0;
  return s;
}
function sums(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const a = i / 2 - 3,
      b = (i >> 1) - 3;
    s =
      (s * 5 +
        (Object.is(a, b) ? 1 : 2) +
        (Object.is(a * 0, 0) ? 4 : 8) +
        (Object.is(a % 1, -0) ? 16 : 0) +
        (Object.is(Math.round(a), b) ? 3 : 0)) |
      0;
  }
  return s;
}
function fields(n) {
  const o = { x: 0, y: -0, z: NaN, t: "" };
  let s = 0;
  for (let i = 0; i < n; i++) {
    o.x = i & 1 ? i : i + 0.5;
    o.y = -o.y;
    o.t += i < 5 ? "q" : "";
    s =
      (s * 7 +
        (Object.is(o.x, i) ? 1 : 0) +
        (Object.is(o.y, 0) ? 2 : 0) +
        (Object.is(o.z, o.z) ? 4 : 0) +
        (Object.is(o.t, "qqqqq") ? 8 : 0)) |
      0;
  }
  return s;
}
for (let round = 0; round < 2; round++)
  lines.push(
    grid(),
    values.map(nan).join(),
    numbers([NaN, 0, -0, 1]),
    numbers([0.5, NaN, -0]),
    numbers([1, 2, 3]),
    numbers(floats),
    numbers(odd),
    numbers(["a", "b", "a"]),
    sums(60),
    fields(30),
    any(same, same),
    any(values[0] + 0.5 - 0.5, 0),
    [NaN, -0, 1].findIndex(v => Object.is(v, -0)),
    Object.is(),
    Object.is(undefined),
    Object.is.apply(null, [NaN, 0 / 0]),
  );
console.log(lines.join("\n"));
