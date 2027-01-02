// `Array.from({ length }, f)` has a loop of its own in parts.
const rounds = process.argv.length;
function show(f) {
  try {
    console.log(JSON.stringify(f(), (_, x) => (x === undefined ? "undefined" : x)));
  } catch (error) {
    console.log(error.name);
  }
}
function squares(length, step) {
  let list;
  for (let n = 0; n < rounds; n++) list = Array.from({ length }, (item, i) => (step?.(i), item ?? i * i + n));
  return list;
}
function others(length) {
  const all = [];
  for (let n = 0; n < rounds; n++)
    all.push(
      Array.from({ length }, () => []),
      Array.from({ length }, (_, i) => ({ i, name: "n" + i })),
      Array.from({ length }, (_, i) => () => i + n).map(f => f()),
      Array.from({ length }, (_, y) => Array.from({ length: y }, (_, x) => x + y / 2)),
      Array.from({ length }, (a = 7, b, c) => [a, b, c]),
      Array.from({ length }, (...args) => args),
      Array.from({ length }, function () {
        return [this, arguments.length];
      }),
      Array.from(
        {
          get length() {
            return n;
          },
        },
        (_, i) => i,
      ),
      Array.from({ [length]: 2 }, (_, i) => i),
    );
  return all;
}
const tree = depth => Array.from({ length: depth }, (_, i) => tree(i));
const endless = length => Array.from({ length }, () => endless(length));
function traced(length) {
  let list;
  for (let n = 0; n < rounds; n++)
    list = Array.from({ length }, function inner() {
      return [new Error().stack];
    });
  return list[0][0].match(/(?<=at )\w+/g).slice(0, 3);
}
const all = () => (show(() => squares(3)), show(() => others(2)));

for (const length of [0, -0, 1, 4, 40, 2.9, 0.5, -1, NaN, "2", null, undefined, true, [2], 2n, 2 ** 32, Infinity])
  show(() => squares(length));
show(() => squares(200000).reduce((sum, x) => sum + x));
(all(), show(() => tree(4)), show(() => endless(1)), show(() => traced(1)));
show(() => squares(5, i => i === 3 && JSON.parse("")));
show(() => squares(5, i => (i === 1 ? (Object.prototype[3] = "inherited") : i === 4 && delete Object.prototype[3])));
Object.defineProperty(Object.prototype, 1, {
  configurable: true,
  get() {
    return ((this[2] = "own"), this.length--);
  },
});
const read = squares(4);
delete Object.prototype[1];
(show(() => read), all());
Object.prototype[Symbol.iterator] = function* () {
  yield "iterated";
};
(all(), delete Object.prototype[Symbol.iterator]);
const Original = Array;
globalThis.Array = class List extends Original {
  toJSON = () => "list of " + this.length;
};
(all(), (globalThis.Array = Original));
Array.from = ({ length }, f) => [() => length, () => typeof f];
all();
export {};
