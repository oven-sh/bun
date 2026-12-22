const show = value =>
  typeof value === "bigint"
    ? value + "n"
    : typeof value === "symbol"
      ? value.toString()
      : Object.is(value, -0)
        ? "-0"
        : typeof value === "function"
          ? "function"
          : typeof value === "object" && value
            ? "object"
            : typeof value + " " + value;

class Plain {
  constructor(value) {
    this.value = value;
    this.other = 1;
  }
}
class Integers {
  constructor(value) {
    this.value = value | 0;
    this.other = 1;
  }
}
class Booleans {
  constructor(value) {
    this.other = 1;
    this.value = !!value;
  }
}
class Doubles {
  constructor(value) {
    this.value = +value + 0.5 - 0.5;
  }
}
class Texts {
  constructor(value) {
    this.value = "" + value;
    this.more = null;
  }
}
class Late {
  constructor(value) {
    if (value !== 7) this.value = value;
  }
}
class Nested {
  constructor(value) {
    this.value = value ? new Plain(value) : null;
  }
}
class Optional {
  constructor(value) {
    this.value = value ? value : undefined;
  }
}
class Got {
  constructor(value) {
    this.held = value;
  }
  get value() {
    return this.held;
  }
}
class Below extends Plain {}
class Private {
  #value;
  constructor(value) {
    this.#value = value;
  }
  get value() {
    return this.#value;
  }
}

const values = [
  0,
  1,
  -1,
  -0,
  NaN,
  0.5,
  2 ** 40,
  Infinity,
  "",
  "a",
  "a long text that is no single character",
  true,
  false,
  null,
  undefined,
  0n,
  -5n,
  2n ** 70n,
  Symbol.iterator,
  {},
  [],
  () => 1,
  new Date(0),
  /x/,
  7,
];
const makers = {
  plain: value => new Plain(value),
  below: value => new Below(value),
  integers: value => new Integers(typeof value === "number" ? value : 3),
  booleans: value => new Booleans(value),
  doubles: value => new Doubles(typeof value === "number" ? value : 4),
  texts: value => new Texts(typeof value === "symbol" ? "" : value),
  late: value => new Late(value),
  nested: value => new Nested(value),
  optional: value => new Optional(value),
  got: value => new Got(value),
  private: value => new Private(value),
  literal: value => ({ value }),
  literalWithMore: value => ({ first: 1, second: 2, value }),
  bare: value => Object.assign(Object.create(null), { value }),
  inherited: value => Object.create({ value }),
  lacking: () => ({ other: 1 }),
  list: value => Object.assign([1], { value }),
  map: value => Object.assign(new Map(), { value }),
  lambda: value => Object.assign(() => 1, { value }),
  proxy: value => new Proxy({ value }, {}),
  trapped: value => new Proxy({}, { get: (target, key) => (key === "value" ? value : undefined) }),
  text: () => "text",
  number: () => 5,
  boolean: () => true,
  symbol: () => Symbol.iterator,
  bigint: () => 5n,
  frozen: value => Object.freeze({ value }),
  many: value => {
    const made = {};
    for (let i = 0; i < 40; i++) made["name" + i] = i;
    made.value = value;
    return made;
  },
};

function tested(object) {
  if (object.value) return "yes";
  return "no";
}
function testedNot(object) {
  return !object.value ? "no" : "yes";
}
function kept(object) {
  const value = object.value;
  if (value) return "yes " + show(value);
  return "no " + show(value);
}
function or(object) {
  return object.value || "nothing";
}
function and(object) {
  return object.value && "something";
}
function usedByCall(object) {
  const value = object.value;
  if (!value) return show(value);
  return [show(value), show(object.value), show(value)].join();
}
function chain(object, next) {
  return object.value ? (next.value ? object.value : "second") : next.value || "neither";
}
function optional(object) {
  return object?.value ? "yes" : "no";
}
function inLoop(objects) {
  let count = 0;
  for (const object of objects) {
    const value = object.value;
    if (value) count += typeof value === "number" ? value : 1;
  }
  return count;
}
function inTry(object) {
  try {
    const value = object.value;
    if (value) return "yes " + show(value);
    return "no";
  } catch (error) {
    return error.name;
  } finally {
    done++;
  }
}
function manyLive(object, a, b, c, d, e, f, g) {
  const value = object.value;
  if (value) return [a, b, c, d, e, f, g, show(value)].join();
  return [g, f, e, d, c, b, a].join();
}
async function acrossAwait(object) {
  const value = object.value;
  if (value) {
    await null;
    return show(value);
  }
  await null;
  return "no";
}
function length(object) {
  const length = object.length;
  if (length) return length;
  return "none";
}
function element(list, index) {
  const value = list[index];
  if (value) return show(value);
  return "falsy " + show(value);
}
let done = 0;

for (const name in makers) {
  const lines = [];
  for (const value of values) {
    const object = makers[name](value);
    for (let round = 0; round < 3; round++) {
      const said = [
        tested(object),
        testedNot(object),
        kept(object),
        show(or(object)),
        show(and(object)),
        usedByCall(object),
        show(chain(object, makers[name](1))),
        optional(object),
        inTry(object),
        manyLive(object, 1, 2, 3, 4, 5, 6, 7),
      ].join(" | ");
      if (!round || lines.at(-1) !== said) lines.push(said);
    }
  }
  console.log(name, [...new Set(lines)].join("\n  "));
  console.log(name, inLoop(values.map(makers[name])));
}
for (const value of values) console.log(await acrossAwait({ value }));
for (const value of [
  [],
  [1, 2],
  "",
  "abc",
  new Uint8Array(0),
  new Uint8Array(3),
  {},
  { length: 0 },
  { length: "x" },
  (a, b) => 1,
  5,
])
  console.log(length(value), element(value, 0), element(value, "length"));
for (const value of [null, undefined])
  for (const test of [tested, testedNot, kept, or, and, inTry])
    try {
      console.log(test(value));
    } catch (error) {
      console.log(error.name, error.message.length > 0);
    }

const thrower = {
  get value() {
    throw new RangeError("no value");
  },
};
for (const test of [tested, testedNot, kept, or, and, usedByCall, optional, inTry])
  try {
    console.log(test(thrower));
  } catch (error) {
    console.log(error.name, error.message, error.stack.includes(test.name));
  }
let counted = 0;
const counter = {
  get value() {
    counted++;
    return counted % 2;
  },
};
console.log(tested(counter), tested(counter), kept(counter), kept(counter), counted);

function bits(left, right) {
  if (left & right) return "set";
  return "clear";
}
function bitsKept(left, right) {
  const both = left & right;
  return both ? both : "clear " + both;
}
function bitsOfField(object) {
  if (object.flags & 4) return "set";
  if (!(object.flags & 2)) return "clear";
  return "second";
}
for (const left of [
  0,
  1,
  4,
  6,
  -1,
  4.7,
  -0.5,
  NaN,
  2 ** 32,
  2 ** 32 + 4,
  "4",
  "x",
  null,
  undefined,
  true,
  [],
  [4],
  { valueOf: () => 4 },
  2 ** 31,
])
  console.log(bits(left, 4), bits(4, left), bitsKept(left, 6), bitsOfField({ flags: left }));
for (const pair of [
  [4n, 4n],
  [4n, 3n],
  [2n ** 70n, 2n ** 70n],
])
  console.log(bits(...pair), show(bitsKept(...pair) || 0));
for (const pair of [
  [4n, 4],
  [Symbol.iterator, 1],
])
  try {
    console.log(bits(...pair));
  } catch (error) {
    console.log(error.name);
  }

function same(left, right) {
  if (left === right) return "same";
  return "different";
}
function sameTexts(left, right) {
  const a = "" + left,
    b = String(right);
  return a === b ? "same" : a !== b ? "different" : "neither";
}
const texts = [
  "",
  "a",
  "b",
  "ab",
  "a longer text",
  "a longer tex" + "t",
  "é",
  "☃",
  "a☃",
  ["a", "☃"].join(""),
  "x".repeat(100),
  "x".repeat(99) + "y",
  "x".repeat(50) + "x".repeat(50),
];
for (const a of texts)
  console.log(
    texts.map(b => same(a, b)[0] + sameTexts(a, b)[0] + sameTexts(a.slice(0, 1) + a.slice(1), b)[0]).join(" "),
  );
console.log(
  values.map(value => [value, 1, "a", NaN, null].map(other => same(value, other)[0]).join("")).join(" "),
  done,
);
