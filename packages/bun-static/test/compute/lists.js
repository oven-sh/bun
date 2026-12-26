// The short ways to make, pass on, walk and free a list.
const two = process.argv.length;
const unknown = x => [x, x, x, x][two];
const attempt = f => {
  try {
    return JSON.stringify(f());
  } catch (error) {
    return error.name;
  }
};
const all = (...list) => list;
const { slice } = Array.prototype;
const odd = {
  slice() {
    return this.length;
  },
};
for (const f of [
  function () {
    return Array.prototype.slice.call(arguments);
  },
  function (a) {
    return [a, [].slice.call(arguments, 1), slice.call(arguments, 5)];
  },
  function () {
    slice.call(arguments).fill(0);
    return slice.call(arguments, 0);
  },
  function () {
    return odd.slice.call(arguments, 2);
  },
  function () {
    const missing = arguments[two + 5];
    slice.call(arguments).pop();
    return [missing, slice.call(arguments)];
  },
  function () {
    for (var count = arguments.length, list = new Array(count > 1 ? count - 1 : 0), n = 1; n < count; n++)
      list[n - 1] = arguments[n];
    return list;
  },
  function () {
    for (var list = [], n = 0; n < arguments.length; n++) list[n] = arguments[n];
    return list;
  },
  (a, ...rest) => [a, all(...rest), slice.call(rest, 1), 0 + rest.length],
  (a = "a", { length } = "", ...rest) => ((a += length), [a, all.apply(null, rest), "" + rest[two - 2] + rest[two]]),
  (a, b, c, ...rest) => [c, all(...rest)],
  (a, b, c, d, ...rest) => [d, all(...rest)],
])
  for (let count = 0; count < 7; count++)
    console.log(attempt(() => f(...Array.from({ length: count }, (_, n) => n + "" + two))));

let spread;
function empties(a, ...rest) {
  if (Array.isArray(spread)) spread.length = 0;
  return [a, rest, Object.keys(rest), rest === spread];
}
for (spread of [[], ["a" + two, { two }], [1, , 3], [1, 2, 3, 4, "e" + two], "ab", new Set([two]), null, two])
  console.log(attempt(() => unknown(empties)(...spread)));
const doubled = [two, "x" + two];
console.log(doubled.push(...doubled), doubled.unshift(...doubled), doubled.join());

class List extends Array {}
for (const length of [0, -0, 3, 29, 1025, -1, 1.5, NaN, "3", undefined])
  console.log(
    attempt(() =>
      [Array(unknown(length)), new Array(unknown(length)), new List(length)].map(list => [
        list.length,
        0 in list,
        list instanceof List,
      ]),
    ),
  );
for (const lock of [
  list => list,
  Object.freeze,
  Object.preventExtensions,
  list => Object.defineProperty(list, "length", { writable: false }),
]) {
  const list = lock(unknown([]));
  console.log(
    attempt(() => (list[two * 0] = two)),
    list.length,
  );
}

for (const make of [Uint8Array, Int16Array, Float64Array]) {
  const [view, seen] = [make.of(-1, 2.5, two), []];
  for (const x of view) (seen.push(x), view[2]++);
  for (const entry of view.entries()) seen.push(entry);
  console.log(seen.join(), [...view.keys()].join());
}
const [words, floats] = [new Int32Array(two + 4), new Float32Array(two + 4)];
const values = unknown([2 ** 31, 0.1, "7", { valueOf: () => 5 }, undefined, 1e30, 1, 2, 3]);
for (let n = -1; n < values.length; n++) words[n] = floats[n] = values[n];
console.log(words.join(), floats.join());

let kept = "";
for (let n = 0; n < 3000; n++) {
  const list = unknown(["a", "b", "c", 3, 4, 5, 6, 7, 8, 9, null, true, 12, 13, 14, 15, 16, 17, -0.5, "y", "z"]);
  list[n % 23] = "item" + n;
  if (n % 500 === 0) kept += list.join() + list.indexOf("y");
}
console.log(kept);

const wrapper = Object("a text that is long enough " + two);
Object.defineProperty(wrapper, "self", {
  get() {
    return this;
  },
});
console.log(
  wrapper.slice(2),
  wrapper.length,
  wrapper.self === wrapper,
  wrapper["2"],
  wrapper[two],
  wrapper[99],
  wrapper.none,
);
console.log(
  Reflect.get(Object(wrapper + ""), "3"),
  Object.create(Object(wrapper + ""))[4],
  Object(wrapper + "")[unknown("5")],
);
