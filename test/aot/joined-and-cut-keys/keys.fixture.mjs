const told = text => Buffer.from(String(text)).toString("latin1");
const any = value => JSON.parse(JSON.stringify([value]))[0];
let sum = 0;
const add = value => {
  sum =
    (sum * 31 + (typeof value === "number" ? value : typeof value === "function" ? 11 : String(value).length + 7)) %
    1000003;
};
const line = name => {
  console.log(name, sum);
  sum = 0;
};
class Shelf {
  constructor() {
    this.own = 1;
  }
  get far() {
    return 2;
  }
}
const makers = {
  literal: () => ({}),
  nothing: () => Object.create(null),
  parsed: () => JSON.parse('{"own":1}'),
  instance: () => new Shelf(),
  inheriting: () => Object.create({ inherited: 5, "a name that is inherited by it": 6, 77: 8 }),
  list: () => [],
  callable: () => function () {},
  proxy: () => new Proxy({}, { get: (target, key) => (key in target ? target[key] : -1) }),
  frozen: () => Object.freeze({ "0123456789abcdef0": 4, 12: 9 }),
  sealed: () => Object.seal({ "0123456789abcdef0": 4, 12: 9 }),
  accessors: () => {
    let held = 3;
    return Object.defineProperties(
      {},
      {
        "0123456789abcdef0": {
          get: () => held,
          set: v => {
            held = v * 2;
          },
        },
        12: {
          get: () => held + 1,
          set: v => {
            held = v;
          },
        },
      },
    );
  },
  readonly: () => Object.defineProperties({}, { "0123456789abcdef0": { value: 1 }, 12: { value: 2 } }),
};
const texts = [];
for (const length of [1, 2, 7, 8, 9, 15, 16, 17, 31, 64, 127, 128, 129, 300])
  for (let i = 0; i < 12; i++) texts.push(told((i + "0123456789abcdef").repeat(40).slice(0, length)));
for (const length of [3, 4, 5, 7, 8, 14, 16, 45, 63, 128, 129])
  for (const letters of ["жабвгд", "漢字仮名交", "éa\u0301ж", "😀x"])
    for (let i = 0; i < 6; i++) texts.push((i + letters).repeat(130).slice(0, length));
for (const digits of [
  0,
  5,
  12,
  77,
  123,
  4096,
  99999,
  1000000,
  4294967294,
  4294967295,
  4294967296,
  "007",
  "1e3",
  "12px",
  "-1",
])
  texts.push(told(digits));
texts.push(
  told("a name that is inherited by it"),
  told("constructor"),
  told("__proto__"),
  told("hasOwnProperty"),
  "naïve façade of it all",
  "ключ длинный очень",
);
const spell = [
  (t, n) => t.slice(0, n) + t.slice(n),
  (t, n) => ("<" + t + ">").slice(1, -1),
  (t, n) => `${t.slice(0, n)}${t.slice(n)}`,
  t => t,
  (t, n) => t.slice(0, 1) + (t.slice(1, n) + t.slice(Math.max(1, n))),
];

for (const [name, make] of Object.entries(makers)) {
  for (let way = 0; way < spell.length; way++) {
    const table = make();
    for (let turn = 0; turn < 3; turn++) {
      for (let i = turn % 2; i < texts.length; i++) {
        const text = texts[i],
          key = spell[way](text, text.length >> 1);
        add(table[key]);
        add(key in table ? 1 : 0);
        add(Object.hasOwn(table, key) ? 3 : 4);
        if (key === "__proto__") continue;
        try {
          table[key] = (Number(table[key]) || 0) + 1;
        } catch (error) {
          add(error.name);
        }
        add(table[spell[(way + 1) % spell.length](text, 1)]);
        if (i % 7 === 0) {
          try {
            add(delete table[key]);
          } catch (error) {
            add(error.name);
          }
          add(table[key]);
        }
        if (i % 11 === 0) {
          try {
            table[key] = i % 2 ? "text" : 1.5;
          } catch (error) {
            add(error.name);
          }
          add(table[text]);
        }
      }
      if (turn === 1) Bun.gc(true);
    }
    add(Object.keys(table).join());
  }
  line(name);
}

const held = [];
for (let i = 0; i < 20000; i++) {
  const key = "key number " + (i % 3000) + " of many";
  held[i & 63] = key;
  const other = held[(i * 7) & 63];
  if (other !== undefined) add({ [other]: i }[other]);
}
line("many");

const counts = any({});
for (let i = 0; i < 4000; i++) {
  const key = told("row ").slice(0, 3) + "/" + (i % 97) + "/of the field";
  counts[key] = (counts[key] ?? 0) + 1;
}
for (let i = 0; i < 4000; i++) {
  const key = ("#" + (i % 50) * 41).slice(1);
  counts[key] = (counts[key] ?? 0) + (i % 9 ? 1 : 0.5);
}
line(JSON.stringify(Object.entries(counts).slice(0, 60)));

const late = any({ "a key that gets an accessor": 1, 41: 1 });
for (let i = 0; i < 400; i++) {
  if (i === 200) {
    Object.defineProperty(late, "a key that gets an accessor", {
      get: () => 50,
      set() {
        add(9);
      },
    });
    Object.defineProperty(late, 41, {
      get: () => 60,
      set() {
        add(8);
      },
    });
  }
  if (i === 300) Object.freeze(late);
  const key = "a key that " + "gets an accessor".slice(0),
    digits = "x41".slice(1);
  add(late[key]);
  add(late[digits]);
  try {
    late[key] = i;
    late[digits] = i;
  } catch (error) {
    add(error.name);
  }
}
line("late");

const below = any({}),
  above = {};
Object.setPrototypeOf(below, above);
for (let i = 0; i < 300; i++) {
  const key = "found above " + "or not at all",
    digits = "v900".slice(1);
  add(below[key]);
  add(below[digits]);
  if (i === 100) {
    above[key] = 5;
    above[900] = 6;
  }
  if (i === 200) {
    below[key] = 7;
    below[digits] = 8;
  }
}
line("above");

class Counter {
  total = 0;
}
class Tagged extends Counter {
  5() {
    return 1;
  }
  get 6() {
    return 12;
  }
  static 7 = 3;
}
const base = {};
const bare = [
  any({}),
  Object.create(base),
  JSON.parse('{"4":1}'),
  {},
  { a: 1 },
  new Counter(),
  new Tagged(),
  Tagged,
  Object.create(null),
  Object.create({ 6: 9 }),
  [1],
  Object.assign([], { x: 1 }),
  any({ 3: 1, 900000: 2 }),
  new Map(),
  "text".split(""),
  Object.freeze({ 2: 2 }),
];
for (let turn = 0; turn < 600; turn++) {
  for (const object of bare) {
    for (const digits of "2345678") {
      const other = "90000" + digits;
      add(typeof object[digits] === "function" ? 1 : (object[digits] ?? 2));
      add(object[other] ?? 3);
      add(digits in object ? 4 : 5);
    }
  }
  if (turn === 200) bare[0][7] = 70;
  if (turn === 250) delete bare[0][7];
  if (turn === 300) base[8] = 80;
  if (turn === 400) delete base[8];
  if (turn === 500)
    Object.defineProperty(base, 900003, {
      get() {
        return this === bare[1] ? 6 : 7;
      },
      configurable: true,
    });
}
delete base[900003];
line("lacking");
