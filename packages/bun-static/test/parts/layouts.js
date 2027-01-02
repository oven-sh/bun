// Without an argument, each access sees only what it is meant for. With one, it then sees everything else.
export const all = process.argv.includes("all");
const log = [];
const note = x => (log.push(x), x);
const show = o =>
  Object(o) !== o
    ? String(o)
    : Reflect.ownKeys(o)
        .filter(key => typeof o !== "function" || key.length < 3)
        .map(key => [
          String(key),
          ...Object.values(Object.getOwnPropertyDescriptor(o, key)).map(x => (Object(x) === x ? typeof x : x)),
        ])
        .join(" ");
const text = s => JSON.parse(`"${s}"`) + Math.PI;
const grown = (...keys) => keys.reduce((o, key) => ((o[key] = text(key)), o), {});

class Pair {
  a = text("a");
  b = [];
  #c = 3;
  d = note(Object.keys(this).join());
  e = () => this.#c;
  a = 5;
  f;
  static c = o => o.#c++;
  m() {
    return this.a;
  }
  get g() {
    return this.#c;
  }
}
class Other extends Pair {
  x = 1;
  b = 2;
  y = note(Object.keys(this).join());
  z = {};
  m() {
    return this.x;
  }
}
class Given {
  constructor(o) {
    return o;
  }
}
class Stamp extends Given {
  b = 1;
  p = [];
  q = note("q");
}
class One extends Given {
  p = text("p");
}

const usual = {
  literal: [() => ({ a: 1, b: text("b") })],
  grown: [() => grown("a", "b")],
  instance: [() => new Pair()],
  several: [() => ({ b: 1 }), () => ({ a: 1, b: 2 }), () => grown("x", "y", "b")],
  optional: [() => ({ b: 1 }), () => ({ a: 1 }), () => grown("x", "y")],
};
const changes = [
  o => o,
  Object.freeze,
  Object.seal,
  Object.preventExtensions,
  o => Object.create(o),
  o => new Proxy(o, {}),
  o => Object.setPrototypeOf(o, null),
  o =>
    Object.setPrototypeOf(o, {
      b: "inherited",
      none: "inherited",
      m: () => "inherited",
      set p(x) {
        note("setter");
      },
    }),
  o => (delete o.a, o),
  o => (delete o.b, o),
  o => Object.assign(o, { none: 1, m: () => "own", 0: 1, [Symbol.iterator]: 2 }),
  o => Object.defineProperty(o, "b", { get: () => note("got"), set: note, enumerable: true }),
  o => Object.defineProperty(o, "b", { writable: false }),
  o => Object.defineProperty(o, "b", { enumerable: false }),
  o => Object.assign([], o),
  o => Object.assign(() => {}, o),
];
const letters = [..."acdefghijklnoqrstuvwxyz"];
const unusual = [
  ...Object.values(usual)
    .flat()
    .flatMap(make => changes.map(change => () => change(make()))),
  ...[undefined, null, true, 0, 1.5, "", "text", 1n, Symbol.iterator].map(x => () => x),
  ...letters.flatMap(x => letters.map((y, n) => () => grown(...[x, y].toSpliced(n % 3, 0, "b")))),
  () => new Other(),
  () => grown(...Array.from({ length: 300 }, (_, n) => "k" + n), "b"),
];
function trial(kind, rounds, f) {
  for (let n = 0; n < rounds; n++) f(usual[kind][n % usual[kind].length]());
  const results = (all ? [...unusual, ...unusual] : []).map(make => {
    const o = make();
    log.length = 0;
    try {
      return [show(f(o)), show(o), ...log];
    } catch (e) {
      return [e.name, show(o)];
    }
  });
  console.log(kind, rounds, results.join("|"));
}

trial("literal", 3, o => o.b);
trial("literal", 3, o => o.none);
trial("literal", 3, o => (o.b = text("new")));
trial("literal", 3, o => new One(o));
trial("literal", 2000, o => o.b);
trial("literal", 2000, o => o.none);
trial("literal", 2000, o => (o.b = text("new")));
trial("literal", 2000, o => new One(o));
trial("grown", 3, o => o.b);
trial("grown", 3, o => o.none);
trial("grown", 3, o => (o.b = text("new")));
trial("grown", 3, o => new One(o));
trial("grown", 2000, o => o.b);
trial("grown", 2000, o => o.none);
trial("grown", 2000, o => (o.b = text("new")));
trial("grown", 2000, o => new One(o));
trial("instance", 2000, o => o.b);
trial("instance", 2000, o => o.none);
trial("instance", 2000, o => (o.b = text("new")));
trial("instance", 2000, o => new One(o));
trial("several", 2000, o => o.b);
trial("several", 2000, o => o.none);
trial("several", 2000, o => (o.b = text("new")));
trial("several", 2000, o => new One(o));
trial("optional", 2000, o => o.b);
trial("optional", 2000, o => o.none);
trial("optional", 2000, o => (o.b = text("new")));
trial("optional", 2000, o => new One(o));
trial("instance", 2000, Pair.c);
trial("instance", 2000, o => o.m());
trial("instance", 2000, o => o.g);
trial("literal", 2000, o => o.b === "inherited");
trial("literal", 2000, o => new Stamp(o));
trial("literal", 2000, o => ({ ...o }));
trial("literal", 2000, o => ({
  get b() {
    return o;
  },
  c: 1,
  get c() {
    return note(this.d);
  },
  ...o,
  get a() {
    return 1;
  },
  d: 2,
}));
trial("literal", 2000, o => ({
  ...{
    ...o,
    get z() {
      return note(this.b);
    },
  },
}));
trial("literal", 2000, o => ({ ...o, b: note(1), c: note(2), b: note(3) }));
trial("literal", 2000, o => ({ z: o, y: (o = { ...o }), ...o, x: o, w: (o = 1) }));
trial("literal", 2000, o => ({
  ...(o && { b: note(1), ...o, c() {} }),
  ...(o?.a ? { d: 1 } : o),
  ...(o?.b ? {} : { e: 1, b: 2 }),
}));
trial("literal", 2000, o => ({
  ...o,
  ...{
    __proto__: { a: 1 },
    get c() {
      return note("c");
    },
  },
  ...{ "": 1, length: 2 },
}));
trial("literal", 2000, o => {
  const steps = (function* () {
    yield { ...o, c: yield, ...((yield) && { d: text("d"), e: yield }), f: 1 };
  })();
  return [0, 1, 2, 3].map(n => steps.next(text(n))).at(-1).value;
});

// One read has found a getter and another a value, in one shape and with closures of one function.
const constant = x => () => x;
const twins = [Object.defineProperty({}, "twin", { get: constant(1) }), { twin: constant(2) }].map(o =>
  Object.create(o),
);
const reads = [o => o.twin, o => o.twin];
for (const n of [0, 1]) {
  for (let round = 0; round < 2000; round++) reads[n](twins[n]);
  if (all) console.log(typeof reads[1 - n](twins[n]));
}
