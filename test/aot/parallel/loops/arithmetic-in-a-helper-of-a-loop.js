// A helper that a loop copies does arithmetic with fields that nothing is known of. Most turns find numbers, some don't.
class Shape {}
class Circle extends Shape {
  constructor(r) {
    super();
    this.r = r;
  }
}
class Rect extends Shape {
  constructor(w, h) {
    super();
    this.w = w;
    this.h = h;
  }
}
class Line extends Shape {
  constructor(b) {
    super();
    this.b = b;
  }
}

function area(shape) {
  if (shape instanceof Circle) return shape.r * 3;
  if (shape instanceof Rect) return shape.w * shape.h;
  if (shape instanceof Line) return shape.b;
  return 0;
}

function total(start, list) {
  let sum = start & 1;
  for (let i = 0; i < list.length; i++) sum += area(list[i]);
  return sum;
}

const rest = row => row.a - ((row.b / row.c) % 7);
function rests(list) {
  let sum = 0;
  for (let i = 0; i < list.length; i++) sum += rest(list[i]);
  return sum;
}

const parse = value => JSON.parse(JSON.stringify(value));
const numbers = parse(Array.from({ length: 300 }, (_, i) => ({ x: i, y: (i * 7) % 5 })));
const make = change =>
  numbers.map((row, i) => {
    const x = change(i, row.x);
    return i % 3 === 0 ? new Circle(x) : i % 3 === 1 ? new Rect(x, row.y) : new Line(row.y);
  });
const attempt = run => {
  try {
    return String(run());
  } catch (error) {
    return error.name + ": " + error.message;
  }
};

const calls = [];
const counting = value => ({
  valueOf() {
    calls.push(value);
    return value;
  },
});

console.log(
  "numbers",
  attempt(() =>
    total(
      1,
      make((i, x) => x),
    ),
  ),
);
for (const at of [0, 1, 150, 151, 297, 298]) {
  const odd = {
    text: "12",
    words: "two",
    nothing: null,
    missing: undefined,
    yes: true,
    big: 5n,
    symbol: Symbol.iterator,
    list: [4],
    object: {},
    half: 0.5,
    negative: -0,
    huge: 2 ** 60,
    nan: NaN,
  };
  for (const [name, value] of Object.entries(odd))
    console.log(
      at,
      name,
      attempt(() =>
        total(
          1,
          make((i, x) => (i === at ? value : x)),
        ),
      ),
    );
  calls.length = 0;
  console.log(
    at,
    "valueOf",
    attempt(() =>
      total(
        1,
        make((i, x) => (i === at || i === at + 3 ? counting(x) : x)),
      ),
    ),
    calls.join(),
  );
  console.log(
    at,
    "throws",
    attempt(() =>
      total(
        1,
        make((i, x) =>
          i === at
            ? {
                valueOf() {
                  throw new RangeError("no");
                },
              }
            : x,
        ),
      ),
    ),
  );
}

const list = make((i, x) => x);
list[150] = new Circle({
  valueOf() {
    list[153].r = 1000;
    list.length = 200;
    return 1;
  },
});
console.log(
  "changes the list",
  attempt(() => total(0, list)),
  list.length,
);

const getters = make((i, x) => x);
let asked = 0;
Object.defineProperty(getters[99], "r", { get: () => ++asked });
console.log(
  "getter",
  attempt(() => total(0, getters)),
  attempt(() => total(0, getters)),
  asked,
);

const strange = [
  null,
  undefined,
  5,
  "s",
  new Proxy(new Circle(2), {}),
  Object.create(Rect.prototype),
  class extends Circle {},
];
console.log(
  "others",
  attempt(() => total(0, [...make((i, x) => x), ...strange])),
  attempt(() => total(0, strange)),
);

const rows = parse(Array.from({ length: 300 }, (_, i) => ({ a: i, b: i * 2.5, c: 1 + (i % 4) })));
console.log(
  "rests",
  attempt(() => rests(rows)),
);
for (const [key, value] of [
  ["a", "9"],
  ["b", null],
  ["c", 0],
  ["c", "x"],
  ["a", 2n],
  ["b", { valueOf: () => 3 }],
]) {
  const changed = rows.map(row => ({ ...row }));
  changed[123][key] = value;
  console.log(
    "rests",
    key,
    attempt(() => rests(changed)),
  );
}
for (const like of [{ length: 3, 0: rows[0], 1: rows[1], 2: rows[2] }, "abc", new Map(), [], [rows[5]]])
  console.log(
    "list-like",
    attempt(() => rests(like)),
  );
