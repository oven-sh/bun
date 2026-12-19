// References that only a frame holds, and exceptions through frames with and without counts.
const { log } = console;
function churn() {
  for (let i = 0; i < 20000; i++) {
    const ring = { text: "t" + i };
    ring.self = ring;
  }
}
function outlivesItsOwner(make) {
  const owner = { held: make() };
  const { held } = owner;
  owner.held = null;
  churn();
  return held;
}
log(
  outlivesItsOwner(() => "ab".repeat(9)),
  outlivesItsOwner(() => "c".repeat(1e5)).length,
  outlivesItsOwner(() => [[1]])[0][0],
);
log(
  outlivesItsOwner(() => {
    const a = { v: "cycle" };
    a.b = { a };
    return a;
  }).b.a.v,
);
function weakly() {
  const [table, key] = [new WeakMap(), {}];
  table.set(key, "kept");
  for (let i = 0; i < 999; i++) table.set({}, i);
  return table.get(key);
}
log(weakly());

class Secret {
  #v = 1;
  static read(o) {
    return o.#v;
  }
}
function deep(n, x, y) {
  const [a, b, c, d] = [x + 1, "b" + n, [n], y * 0.5];
  if (!n) throw { a };
  if (n % 7) return (n % 3 ? deep(n - 1, a, d) : [0].map(() => deep(n - 1, a, d))[0]) + a + b + c + d;
  let sum = n / 4;
  try {
    sum *= 3;
    sum += {
      get v() {
        return deep(n - 1, a, d);
      },
    }.v;
  } catch (e) {
    log(a, b, c[0], d, sum, e.a);
    if (n < 21) throw e;
  }
  return sum;
}
function throughGetters() {
  return {
    get v() {
      return throughGetters() + 1;
    },
  }.v;
}
log(deep(23, 0, 2 ** 20));
for (const f of [
  function f() {
    return 1 + f();
  },
  throughGetters,
  () =>
    new (class F extends Secret {
      constructor() {
        super(new F());
      }
    })(),
])
  try {
    f();
  } catch (e) {
    log(e.name);
  }

function* steps(name) {
  try {
    for (let i = 0; ; i++) name += (yield name + i) ?? "";
  } finally {
    log("closed", name);
  }
}
function consume() {
  outer: for (const a of steps("a"))
    for (const b of steps("b"))
      if (a === "a0") continue outer;
      else if (b === "b2") throw b;
}
try {
  consume();
} catch (e) {
  log(e);
}
async function* numbers(list) {
  for (const n of list) yield { n: await n };
}
async function total() {
  let text = "";
  for await (const { n } of numbers(Array.from({ length: 40 }, (_, n) => n)))
    try {
      text += [n, n % 9 ? await "." : await Promise.reject((churn(), [n]))].join("");
    } catch ([m]) {
      text += "!" + m;
    }
  return text;
}

function Six(a, b, c, d, e = 5, ...rest) {
  const text = [this?.t, a, b, c, d, e, rest.length, !!new.target].join();
  return new.target ? { text } : text;
}
function calls() {
  log(Six(1), Six(1, 2, 3, 4, 0, 6, 7), new Six(1, 2, 3, 4, 9).text, Reflect.construct(Six, [1]).text);
  log(
    Six.call(),
    Six.call({ t: 1 }, 1, 2, 3),
    Six.call(null, 1, 2, 3, 4),
    Six.call.call(Six, { t: 2 }, 1, 2, 3, 4, 8, 6),
    Math.max.call(0, 1, 2, 3, 4, 5),
  );
}
calls();
for (const f of [
  o => o.a.b,
  o => o.f(1),
  o => new o.C(),
  () => {
    log(late);
    let late = churn();
  },
])
  try {
    f({});
  } catch (e) {
    log(e.name);
  }
try {
  (Secret.read(new Secret()), Secret.read({}));
} catch (e) {
  log(e.name);
}
try {
  (o => o.first.second)({});
} catch (e) {
  log(e.message);
}
function inner() {
  return [new Error().stack];
}
function outer() {
  return inner()[0];
}
log(
  outer()
    .match(/at \w+/g)
    .slice(0, 2)
    .join(),
);

function second(o) {
  return o.y;
}
const gone = { x: 1, y: 2 };
delete gone.y;
const shapes = [
  { x: 1, y: 2 },
  { z: 0, y: 3 },
  {
    x: 1,
    get y() {
      return 4;
    },
  },
  gone,
  { x: 1 },
  Object.create({ x: 1, y: 5 }),
  "y",
  6,
  Symbol("y"),
  [7],
];
for (let i = 0; i < 99; i++) shapes.map(second);
log(shapes.map(second).join());
log(await total());
