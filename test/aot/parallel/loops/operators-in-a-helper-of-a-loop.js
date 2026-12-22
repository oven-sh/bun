// Loops whose helpers use fields that nothing is known of as numbers. One turn finds something else.
class Item {}
class Priced extends Item {
  constructor(a, b) {
    super();
    this.a = a;
    this.b = b;
  }
}
class Other extends Item {
  constructor(q) {
    super();
    this.q = q;
  }
}

function plus(o) {
  if (o instanceof Priced) return o.a + o.b;
  return 0;
}
function sumOfPlus(list) {
  let result = 0;
  for (let i = 0; i < list.length; i++) result += plus(list[i]);
  return result;
}
function plusSum(o, sum) {
  if (o instanceof Priced) return sum + o.a;
  return sum;
}
function running(list) {
  let sum = 0;
  for (let i = 0; i < list.length; i++) sum = plusSum(list[i], sum);
  return sum;
}
function isLess(o) {
  if (o instanceof Priced) return o.a < o.b;
  return false;
}
function countLess(list) {
  let n = 0;
  for (let i = 0; i < list.length; i++) if (isLess(list[i])) n++;
  return n;
}
function larger(o, most) {
  if (o instanceof Priced) return o.a > most ? o.a : most;
  return most;
}
function largest(list) {
  let most = -1;
  for (let i = 0; i < list.length; i++) most = larger(list[i], most);
  return most;
}
function minus(o) {
  if (o instanceof Priced) return -o.a;
  return 0;
}
function sumOfMinus(list) {
  let sum = 0;
  for (let i = 0; i < list.length; i++) sum += minus(list[i]);
  return sum;
}
function bits(o) {
  if (o instanceof Priced) return (o.a | o.b) ^ ~o.a;
  return 0;
}
function sumOfBits(list) {
  let sum = 0;
  for (let i = 0; i < list.length; i++) sum += bits(list[i]);
  return sum;
}
const order = [];
const odd = {
  number: 4,
  half: 0.5,
  negativeZero: -0,
  nan: NaN,
  large: 2 ** 53,
  text: "7",
  word: "w",
  empty: "",
  nothing: null,
  missing: undefined,
  yes: true,
  list: [1],
  object: {},
  date: new Date(NaN),
  valueOf: { valueOf: () => (order.push("valueOf"), 3) },
  toString: { toString: () => (order.push("toString"), "9"), valueOf: () => ({}) },
  toPrimitive: { [Symbol.toPrimitive]: hint => (order.push(hint), 2) },
};
const thrown = {
  big: 5n,
  symbol: Symbol("s"),
  throws: {
    valueOf() {
      throw new RangeError("no");
    },
  },
};

const rows = JSON.parse(JSON.stringify(Array.from({ length: 200 }, (_, i) => ({ a: i, b: (i * 7) % 50 }))));
const make = (at, key, value) =>
  rows.map((row, i) =>
    i % 10 === 9
      ? new Other(row.a)
      : new Priced(i === at && key === "a" ? value : row.a, i === at && key === "b" ? value : row.b),
  );
const attempt = run => {
  order.length = 0;
  let result;
  try {
    result = run();
    result = Object.is(result, -0) ? "-0" : String(result);
    if (result.length > 60) result = result.slice(0, 20) + "..." + result.length;
  } catch (error) {
    result = error.name;
  }
  return result + (order.length ? " " + order.join() : "");
};

const check = (name, run) => {
  console.log(
    name,
    attempt(() => run(-1)),
  );
  for (const at of [0, 101, 198])
    for (const key of ["a", "b"])
      for (const [kind, value] of [...Object.entries(odd), ...Object.entries(thrown)])
        console.log(
          name,
          at,
          key,
          kind,
          attempt(() => run(at, key, value)),
        );
};
check("sumOfPlus", (at, key, value) => sumOfPlus(make(at, key, value)));
check("running", (at, key, value) => running(make(at, key, value)));
check("countLess", (at, key, value) => countLess(make(at, key, value)));
check("largest", (at, key, value) => largest(make(at, key, value)));
check("sumOfMinus", (at, key, value) => sumOfMinus(make(at, key, value)));
check("sumOfBits", (at, key, value) => sumOfBits(make(at, key, value)));
