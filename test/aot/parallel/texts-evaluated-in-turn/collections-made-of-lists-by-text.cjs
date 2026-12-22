// Text evaluated at run time makes Sets and Maps of lists of every kind, of texts, of iterators and of other iterables: elements of every kind, holes, pairs that are no pairs, pairs that throw, lists that tell their own iteration, subclasses that tell their own add and set, and uses the collections and the lists afterwards.
const hidden = t => [t, "0"][process.argv.length > 90 ? 1 : 0],
  F = (...a) => new Function(...a.slice(0, -1), hidden(a[a.length - 1]));
const lines = [];
const text = v =>
  v === null
    ? "null"
    : typeof v === "function"
      ? "function"
      : typeof v === "object"
        ? "{" + Object.keys(v).join() + "}"
        : Object.is(v, -0)
          ? "-0"
          : typeof v === "bigint"
            ? v + "n"
            : typeof v === "symbol"
              ? v.toString()
              : typeof v === "string"
                ? JSON.stringify(v)
                : String(v);
const sum = list => {
  let k = 0;
  for (const c of list.map(text).join()) k = (k * 31 + c.charCodeAt(0)) | 0;
  return list.length + ":" + k;
};
const tried = f => {
  try {
    return f();
  } catch (e) {
    return [e instanceof TypeError ? "TypeError" : e instanceof Error ? e.name : String(e)];
  }
};
const object = { a: 1 },
  symbol = Symbol("s"),
  range = (n, f) => Array.from({ length: n }, (_, i) => f(i)),
  head = process.argv.length > 90 ? "" : "t";
const lists = {
  empty: () => [],
  one: () => [1],
  integers: n => range(n, i => i),
  "with repeats": n => range(n, i => i % 7),
  doubles: n => range(n, i => i + 0.5),
  "doubles and integers": n => range(n, i => (i & 1 ? i : i + 0.25)),
  zeros: () => [0, -0, 0, NaN, -NaN, 1],
  "negative zero": () => [-0],
  "large numbers": n => range(n, i => 2147483640 + i),
  texts: n => range(n, i => "t" + i),
  "texts with repeats": n => range(n, i => "t" + (i % 5)),
  ropes: n => range(n, i => head + i),
  "long texts": n => range(n, i => "a text that is much longer than others, number " + i),
  wide: n => range(n, i => "ключ" + i),
  latin: n => range(n, i => "é" + i),
  letters: () => [..."hello world"],
  objects: n => range(n, i => ({ ["k" + i]: i })),
  "one object": n => range(n, () => object),
  functions: n => range(n, i => () => i),
  others: () => [null, undefined, true, false, symbol, 7n, 7n, 8n, "", object, object],
  mixed: n => range(n, i => [i, "t" + i, null, i + 0.5, object, undefined, true, 2n][i % 8]),
  "texts then a number": n => [...range(n, i => "t" + i), 1],
  "numbers then a text": n => [...range(n, i => i), "t"],
  holes: n => {
    const l = range(n, i => i);
    delete l[1];
    return l;
  },
  "holes among texts": n => {
    const l = range(n, i => "t" + i);
    delete l[1];
    l.length += 3;
    return l;
  },
  "holes among doubles": n => {
    const l = range(n, i => i + 0.5);
    delete l[2];
    return l;
  },
  "new Array": n => new Array(n),
  "far apart": n => {
    const l = [1];
    l[n * 50] = 2;
    return l;
  },
  frozen: n => Object.freeze(range(n, i => "t" + i)),
  "with a property": n =>
    Object.assign(
      range(n, i => i),
      { more: 1 },
    ),
  subclass: n => class List extends Array {}.from(range(n, i => i)),
  constant: () => [3, 1, 2, 3],
  "constant texts": () => ["b", "a", "b"],
};
const useSet = F(
  "l",
  "const q = new Set(l); const size = q.size, first = [...q].slice(0, 4); q.add('added'); q.add(-0); return [size, q.size, q.has(0), q.has('t1'), q.has(NaN), q.has(undefined), q.delete('added'), ...first, ...q];",
);
for (const [of, make] of Object.entries(lists)) {
  const seen = [];
  for (const n of [3, 8, 40, 300]) {
    const l = make(n),
      before = sum(l);
    seen.push(sum(tried(() => useSet(l))) + (sum(l) === before ? "" : " changed"));
  }
  lines.push("Set of " + of + ": " + seen.join(" "));
}
const pairs = {
  empty: () => [],
  texts: n => range(n, i => ["t" + i, i]),
  "texts with repeats": n => range(n, i => ["t" + (i % 5), i]),
  ropes: n => range(n, i => [head + i, "v" + i]),
  integers: n => range(n, i => [i, i * 2]),
  doubles: n => range(n, i => [i + 0.5, i + 0.25]),
  "not numbers": n => range(n, i => [i & 1 ? NaN : i + 0.5, NaN]),
  objects: n => range(n, i => [{ i }, { i }]),
  others: () => [
    [null, 1],
    [undefined, 2],
    [true, 3],
    [NaN, 4],
    [NaN, 5],
    [-0, 6],
    [0, 7],
    [7n, 8],
    [7n, 9],
    [symbol, 10],
    ["", 11],
  ],
  "values of kinds": n => range(n, i => ["t" + i, [i, "v", null, i + 0.5, object, undefined, true, 2n][i % 8]]),
  longer: n => range(n, i => ["t" + i, i, "more"]),
  shorter: n => range(n, i => ["t" + i]),
  "no elements": n => range(n, () => []),
  "an empty value": n => range(n, i => [i, , 1]),
  "one object of two": n => [...range(n, i => ["t" + i, i]), { 0: "zero", 1: "one" }],
  texts2: n => [...range(n, i => ["t" + i, i]), "ab"],
  number: n => [...range(n, i => [i, i]), 5],
  nothing: n => [["a", 1], undefined, ["b", 2]],
  nulls: n => [null],
  hole: n => {
    const l = range(n, i => [i, i]);
    delete l[1];
    return l;
  },
  getters: n => [
    ...range(n, i => ["t" + i, i]),
    {
      get 0() {
        return "got";
      },
      get 1() {
        return "it";
      },
    },
  ],
  throws: n => [
    ...range(n, i => ["t" + i, i]),
    {
      get 0() {
        return "a";
      },
      get 1() {
        throw new RangeError("thrown");
      },
    },
  ],
  frozen: n => range(n, i => Object.freeze(["t" + i, i])),
  "subclasses of Array": n => range(n, i => class Pair extends Array {}.of("t" + i, i)),
  entries: n => Object.entries(Object.fromEntries(range(n, i => ["t" + i, i]))),
  "typed arrays": n => range(n, i => new Uint8Array([i, i * 2])),
  proxies: n => range(n, i => new Proxy(["t" + i, i], {})),
  constant: () => [
    ["a", 1],
    ["b", 2],
    ["a", 3],
  ],
  functions: n => range(n, i => ["f" + i, () => i]),
};
const useMap = F(
  "l",
  "const m = new Map(l); const size = m.size, first = [...m.keys()].slice(0, 3); m.set('added', 1); m.set('t1', 'changed'); return [size, m.size, m.get('t1'), m.get(0), m.has(NaN), m.get(0.5), m.delete('added'), ...first, ...m.keys(), ...m.values()];",
);
for (const [of, make] of Object.entries(pairs)) {
  const seen = [];
  for (const n of [3, 8, 40, 300]) {
    const l = make(n);
    seen.push(sum(tried(() => useMap(l))));
  }
  lines.push("Map of " + of + ": " + seen.join(" "));
}
{
  // other iterables
  const seen = [],
    set = F("i", "return [...new Set(i)];"),
    map = F("i", "return [...new Map(i)].flat();"),
    m = new Map([
      ["a", 1],
      ["b", [2]],
      [3, "c"],
    ]),
    q = new Set(["x", "y", 5]);
  const iterables = {
    "a text": () => "hello world",
    "a wide text": () => "ключ😀ключ\ud800",
    "an empty text": () => "",
    keys: () => m.keys(),
    values: () => m.values(),
    entries: () => m.entries(),
    map: () => m,
    set: () => q,
    "values of a set": () => q.values(),
    "entries of a set": () => q.entries(),
    "keys of a list": () => ["a", "b"].keys(),
    "values of a list": () => ["a", "b", "a"].values(),
    "entries of a list": () => ["a", , "b"].entries(),
    "values that were stepped": () => {
      const i = [1, 2, 3, 2].values();
      i.next();
      return i;
    },
    "keys that were stepped": () => {
      const i = m.keys();
      i.next();
      return i;
    },
    "a generator": () =>
      (function* () {
        yield ["g", 1];
        yield ["h", 2];
        yield ["g", 3];
      })(),
    arguments: () =>
      (function () {
        return arguments;
      })("a", "b", "a"),
    "a typed array": () => new Float64Array([1.5, NaN, 1.5, -0]),
    "an object that iterates": () => ({
      *[Symbol.iterator]() {
        yield* [
          ["o", 1],
          ["p", 2],
        ];
      },
    }),
    "pairs of an iterator": () =>
      [
        ["a", 1],
        ["b", 2],
      ].values(),
    undefined: () => undefined,
    null: () => null,
    "a number": () => 5,
    "an object": () => ({}),
    "a match": () => "a1b2".matchAll(/[a-z](\d)/g),
    headers: () => new URLSearchParams("a=1&b=2&a=3"),
  };
  for (const [of, make] of Object.entries(iterables))
    seen.push(of + " " + sum(tried(() => set(make()))) + " " + sum(tried(() => map(make()))));
  lines.push(...seen);
  const i = ["a", "b"].values(),
    ended = F("i", "const q = new Set(i); return [q.size, i.next().done];")(i);
  lines.push("ended: " + ended.join());
}
{
  // own iteration and own methods are told
  const told = [];
  const l = [1, 2, 3];
  l[Symbol.iterator] = function* () {
    told.push("iterated");
    yield "own";
  };
  lines.push("own: " + F("l", "return [...new Set(l)].join();")(l) + " " + told.join());
  class Adds extends Set {
    add(v) {
      told.push("add " + String(v));
      return super.add(v);
    }
  }
  class Sets extends Map {
    set(k, v) {
      told.push("set " + k);
      return super.set(k, v);
    }
  }
  const make = F(
    "S",
    "M",
    "class A extends S {} class B extends M {} return [new S([1, 2, 1]).size, new M([['a', 1], ['b', 2]]).size, new A([3]).size, new B([['c', 3]]).size, new A([4]) instanceof S];",
  );
  lines.push("told: " + make(Adds, Sets).join() + " " + told.join("; "));
  class Plain extends Set {}
  class PlainMap extends Map {}
  const plain = F(
    "S",
    "M",
    "const s = new S([1, 2, 2]), m = new M([['a', 1]]); return [s.size, s.constructor.name, m.get('a'), m.constructor.name, s instanceof Set];",
  );
  lines.push("subclasses: " + plain(Plain, PlainMap).join());
  const reflect = F(
    "S",
    "const a = Reflect.construct(Set, [[1, 2, 2]]), b = Reflect.construct(Set, [['x']], S); return [a.size, b.size, b.constructor.name, a.constructor.name];",
  );
  lines.push("Reflect: " + reflect(Plain).join());
  const bound = F(
    "const S = Set.bind(null, [1, 1, 2]), M = Map.bind(null, [['a', 1]]); return [new S().size, new M().size];",
  );
  lines.push("bound: " + bound().join());
  lines.push("no new: " + tried(F("return [Set([1])];")).join() + " " + tried(F("return [Map([])];")).join());
}
{
  // in loops, with collections meanwhile
  const unique = F(
      "l",
      "n",
      "let s = 0; for (let i = 0; i < n; i++) { const q = new Set(l); s += q.size + [...new Set(l.map(x => x + '!'))].length; } return s;",
    ),
    group = F(
      "l",
      "n",
      "let s = 0; for (let i = 0; i < n; i++) { const m = new Map(l.map((x, i) => [x, i])); for (const x of l) s += m.get(x); } return s;",
    );
  lines.push(
    "loops: " +
      [
        unique(lists.texts(30), 40),
        unique(lists.integers(30), 40),
        group(lists.texts(30), 40),
        group(lists.integers(30), 40),
        group(lists.mixed(30), 20),
      ].join(),
  );
  const keep = F(
      "n",
      "const kept = []; for (let i = 0; i < n; i++) { const l = []; for (let k = 0; k < 10; k++) l.push({ i, k }); kept.push(new Set(l), new Map(l.map(o => [o, o.k]))); } return kept;",
    ),
    kept = keep(60);
  if (typeof Bun === "object") Bun.gc(true);
  lines.push(
    "kept: " +
      kept.every(
        (c, i) =>
          c.size === 10 &&
          [...c.keys()].every((o, k) => o.i === i >> 1 && o.k === k && (c instanceof Set || c.get(o) === k)),
      ),
  );
}
console.log(lines.join("\n"));
