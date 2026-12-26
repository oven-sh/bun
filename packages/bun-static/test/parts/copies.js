// Loops that copy elements, stores of what a slot has already, and instanceof.
function copy(to, from, first, end) {
  for (let i = first; i < end; i++) to[i] = from[i];
}
function shift(to, a, from, b, end) {
  outer: for (let i = 0; i < end; ++i) {
    to[a + i] = from[i + b];
  }
}
function early(to, end) {
  for (let i = 0; i < end; i++) to[i] = late[i];
  const late = to;
}
const attempt = f => {
  try {
    f();
  } catch (error) {
    return error.name;
  }
};
const kinds = [Uint8Array, Int8Array, Uint8ClampedArray, Uint16Array, Int32Array, Float32Array, Float64Array, Array];
const make = (C, seed) => C.from({ length: 9 }, (_, n) => (n + seed) * 77.5 - 100);
const numbers = [0, -0, 1, 3, 9, 10, -1, 2.5, NaN, "2", undefined, null, true];
for (const A of kinds)
  for (const B of kinds) {
    let text = "";
    for (const x of numbers)
      for (const y of numbers) {
        const [a, b, c, from] = [make(A, 0), make(A, 1), make(A, 2), make(B, 20)];
        copy(a, from, x, y);
        shift(b, x, from, y, 6);
        shift(c, x, c, y, 6);
        text += [a, b, c].join(";");
      }
    console.log(
      A.name,
      B.name,
      [...text].reduce((hash, c) => (hash * 31 + c.charCodeAt(0)) | 0, 0),
    );
  }
const whole = make(Int32Array, 3);
copy(whole.subarray(1), whole, 0, 5);
copy(whole.subarray(4), whole.subarray(6), 0, 3);
console.log(whole.join());
for (const C of [Float32Array, Float64Array]) {
  const bits = new Uint32Array(4);
  copy(new C(bits.buffer), new C(Uint32Array.of(0x7f800001, 0xfff12345, 1, 2).buffer), 0, 2);
  console.log(bits.includes(0xfff12345), bits[3]);
}
const big = new BigInt64Array(3);
copy(big, BigInt64Array.of(1n, -2n, 3n), 0, 3);
console.log(
  big.join(),
  attempt(() => copy(big, make(Float64Array, 0), 0, 3)),
);
for (const end of [0, 1])
  console.log(
    attempt(() => copy(null, whole, 0, end)),
    attempt(() => early(whole, end)),
  );

function mirror(to, from) {
  to.item = from.item;
  to.n = from.n;
}
const pair = [0, 1].map(n => ({ item: { n }, n }));
let sum = 0;
for (let n = 0; n < 50000; n++) {
  if (n % 7 === 0) pair[n & 1].item = { n };
  pair[0].n = n % 3 ? 0 : -0;
  mirror(pair[n & 1], pair[~n & 1]);
  sum += pair[0].item.n + Math.sign(1 / pair[1].n);
}
console.log(
  sum,
  attempt(() => mirror(Object.freeze(pair[0]), pair[1])),
);

function Shape() {}
const shape = new Shape();
const values = [shape, Object.create(shape), new Proxy(shape, {}), Object.create(new Proxy(shape, {})), [], whole, 1];
const show = C =>
  console.log([0, 1, 2].map(() => values.map(v => attempt(() => v instanceof C) ?? +(v instanceof C))).join());
for (const C of [Shape, Object, Array, Int32Array, Shape.bind(null), () => {}, {}]) show(C);
Shape.prototype = Array.prototype;
show(Shape);
Object.defineProperty(Shape, Symbol.hasInstance, { value: v => v === 1 });
show(Shape);
export {};
