import { Reader, after, before, element, inTry, local } from "./steps-lib.mjs";
let converted = 0;
const values = [
  0,
  1,
  -1,
  2147483646,
  2147483647,
  2147483648,
  -2147483647,
  -2147483648,
  -2147483649,
  0.5,
  -0,
  NaN,
  Infinity,
  2 ** 53,
  1e300,
  "7",
  "x",
  "",
  true,
  null,
  undefined,
  3n,
  -(2n ** 70n),
  Symbol("s"),
  [4],
  {},
  {
    valueOf() {
      converted++;
      return 41;
    },
  },
  {
    valueOf() {
      throw new RangeError("v");
    },
  },
  {
    [Symbol.toPrimitive]() {
      converted++;
      return 9n;
    },
  },
];
const show = v =>
  Object.is(v, -0)
    ? "-0"
    : typeof v === "symbol"
      ? "symbol"
      : typeof v === "object" && v
        ? "object"
        : typeof v + ":" + String(v);
const run = f => {
  try {
    const r = f();
    return Array.isArray(r) ? r.map(show).join("/") : show(r);
  } catch (e) {
    return e.constructor.name;
  }
};
const out = [];
for (let t = 0; t < 40; t++) {
  for (const value of values) {
    const line = [];
    for (const f of [after, before, inTry]) {
      const o = { x: value };
      line.push(
        run(() => f(o)),
        show(o.x),
      );
    }
    const frozen = Object.freeze({ x: value });
    line.push(
      run(() => after(frozen)),
      run(() => local(value)),
      run(() => element([value, 2], 0)),
    );
    let gets = 0,
      sets = 0;
    const watched = {
      get x() {
        gets++;
        return value;
      },
      set x(v) {
        sets++;
      },
    };
    line.push(
      run(() => after(watched)),
      gets,
      sets,
    );
    for (const list of ["text", [10, 20, 30], new Uint8Array([5, 6, 7]), { 7: "seven" }]) {
      const r = new Reader(list, value);
      line.push(
        run(() => r.next()),
        run(() => r.ahead()),
        run(() => r.back()),
        run(() => r.step()),
        show(r.position),
      );
    }
    if (t === 39) out.push(line.join(" "));
  }
}
let hash = 0;
const reader = new Reader(
  new Uint8Array(5000).map((_, i) => i * 7),
  0,
);
for (let i = 0; i < 4000; i++) hash = (hash * 31 + reader.next()) | 0;
out.push(hash, reader.position, converted);
console.log(out.join("\n"));
