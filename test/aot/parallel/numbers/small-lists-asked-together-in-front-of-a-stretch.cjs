// STATISTIC: RowStoreRegionsRestartingIterations >= 1
// A loop calls functions over several small lists of numbers that read them and store into one: all lists are asked for their kind in front of the first access, and where one is of another kind the turn begins again as written.
"use strict";
function poured(into, a, b) {
  into[0] = a[0] + b[0] * 0.5;
  into[1] = a[1] - b[1];
  into[2] = a[2] * b[2] + 1;
  return into;
}
function weighed(into, rows, a) {
  into[0] = rows[0] * a[0] + rows[1] * a[1] - a[2];
  into[1] = rows[2] * a[1] - rows[3] * a[2] + a[0];
  into[2] = rows[4] * a[2] + rows[5] * a[0] - a[1];
  return into;
}
function pulled(a, b) {
  return a[0] * b[2] - a[1] * b[1] + a[2] * b[0];
}
function leaned(into, a, k) {
  into[0] = a[1] * k;
  into[1] = a[2] - k;
  into[2] = a[0] / (k + 4);
  return into;
}
function path(starts, rows, n) {
  const at = [0, 0, 0],
    step = [0, 0, 0];
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const s = starts[i % starts.length];
    poured(at, at, s);
    weighed(step, rows, at);
    leaned(at, step, i % 3);
    sum += pulled(at, s) - pulled(step, at);
  }
  return [sum, ...at, ...step];
}
function each(list, f) {
  for (let i = 0; i + 1 < list.length; i++) f(list[i], list[i], list[i + 1]);
  return list.map(r => Array.from(r).join(",")).join(" ");
}
const told = run => {
  try {
    const v = run();
    return Array.isArray(v)
      ? v.map(x => (Object.is(x, -0) ? "-0" : typeof x === "number" ? +x.toPrecision(10) : String(x))).join(" ")
      : String(v);
  } catch (error) {
    return error.constructor.name;
  }
};
const rows = [0.5, 0.25, 0.125, 0.75, -0.5, 0.1],
  starts = () => [
    [1.5, 2.5, 0.5],
    [0.25, 3, 1],
    [2, 2, 2.75],
  ],
  whole = () => [
    [1, 2, 3],
    [3, 1, 2],
    [0, 4, 1],
  ];
for (let k = 0; k < 150; k++) {
  path(k & 1 ? starts() : whole(), rows, 9);
  each(starts(), poured);
}
console.log(
  told(() => path(starts(), rows, 12)),
  told(() => path(whole(), rows, 12)),
  told(() => path(whole(), [1, 0, 2, 0, 1, 1], 7)),
  told(() => each(starts(), poured)),
  told(() => each(whole(), poured)),
);
const odd = {
  hole: [1, , 3],
  short: [1.5],
  none: [],
  text: ["1", 2, "3"],
  word: ["x", 1, 2],
  gone: [undefined, null, true],
  nan: [NaN, 1, 2],
  zero: [-0, 0, -0],
  wide: [2 ** 31, -(2 ** 53), 0.5],
  great: [1e308, 1e308, -1e308],
  big: [1n, 2n, 3n],
  object: [{ valueOf: () => 2 }, 1, 2],
  view: new Float32Array([0.1, 0.2, 0.3]),
  bytes: new Uint8Array([200, 100, 50]),
  shorts: new Int16Array([-5, 5, 32767]),
  frozen: Object.freeze([1, 2, 3]),
  far: Object.assign([1.5, 2, 3], { 400: 1 }),
  record: { 0: 1, 1: 2, 2: 3 },
  letters: "abc",
  proxy: new Proxy([3, 2, 1], {}),
  heir: Object.setPrototypeOf([1, , 3], { __proto__: Array.prototype, 1: 8 }),
};
for (const name of Object.keys(odd)) {
  const copy = () =>
    Array.isArray(odd[name]) && !Object.isFrozen(odd[name]) && name !== "proxy"
      ? name === "heir"
        ? Object.setPrototypeOf(
            Array.prototype.slice.call(odd[name], 0, 0).concat([1, , 3]),
            Object.getPrototypeOf(odd[name]),
          )
        : odd[name].slice()
      : odd[name];
  console.log(
    name,
    told(() => path([[1, 2, 3], copy(), [0.5, 0.5, 0.5]], rows, 8)),
    told(() => path(starts(), copy(), 4)),
    told(() => poured(copy(), [1, 2, 3], [0.5, 1, 2])),
    told(() => poured([0, 0, 0], copy(), [4, 5, 6])),
    told(() => weighed([0, 0, 0], rows, copy())),
    told(() => pulled(copy(), [1, 2.5, 3])),
    told(() => leaned(copy(), [1, 2, 3], 2)),
  );
}
const own = [1.5, 2.5, 3.5];
console.log(
  told(() => poured(own, own, own)),
  told(() => leaned(own, own, 1)),
  told(() => weighed(own, rows, own)),
  told(() => leaned([], [1, 2, 3], "2")),
  told(() => leaned([], [1, 2, 3], undefined)),
  told(() => leaned([], [1, 2, 3], 2n)),
  told(() => poured(null, own, own)),
  told(() => poured([], null, own)),
  told(() => path([], rows, 2)),
  told(() => path([null], rows, 1)),
);
let stored = "";
const watched = [0, 0, 0];
Object.defineProperty(watched, 1, {
  set(v) {
    stored += "s" + v;
    own.length = 2;
  },
  get() {
    return 7;
  },
});
console.log(
  told(() => poured(watched, [1, 2, 3], own)),
  stored,
  own.length,
);
const shut = [1, 2, 3];
Object.defineProperty(shut, 2, { writable: false });
console.log(
  told(() => poured(shut, [1.5, 2, 3], [4, 5, 6])),
  shut.join(),
);
const sealed = Object.preventExtensions([1]);
console.log(
  told(() => poured(sealed, [1.5, 2, 3], [4, 5, 6])),
  sealed.join(),
);
