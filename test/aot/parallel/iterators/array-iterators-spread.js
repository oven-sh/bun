// Spreads and Array.from of keys(), values() and entries() of arrays of every storage: fresh, stepped and spent iterators, own and replaced `next`, named iterators, subclasses, array-likes, views, arguments, into arrays that hold other kinds.
const show = v => {
  if (v === undefined) return "u";
  if (Object.is(v, -0)) return "-0";
  if (typeof v !== "object" || v === null) return typeof v === "string" ? JSON.stringify(v) : String(v);
  if (Array.isArray(v)) {
    let t = "[";
    for (let i = 0; i < v.length; i++) t += (i ? "," : "") + (i in v ? show(v[i]) : "_");
    return t + "]";
  }
  return (
    "{" +
    Object.keys(v)
      .map(k => k + ":" + show(v[k]))
      .join(",") +
    "}"
  );
};
const attempt = f => {
  try {
    return show(f());
  } catch (e) {
    return e.name + ":" + e.message;
  }
};
class List extends Array {}
let log = "";
const makers = {
  ints: () => [1, 2, 3],
  none: () => [],
  one: () => [7],
  doubles: () => [1.5, NaN, -0],
  mixed: () => [1, "a", null, undefined, { x: 1 }, 2.5],
  holes: () => [1, , 3, ,],
  doubleHoles: () => [1.5, , 2.5],
  texts: () => ["a", "b"],
  list: () => List.from([1, 2]),
  frozen: () => Object.freeze([1, 2]),
  named: () => Object.assign([1, 2], { tag: 1 }),
  sparse: () => {
    const a = [1];
    a[30] = 2;
    return a;
  },
  accessor: () => {
    const a = [1, 2, 3];
    Object.defineProperty(a, 1, {
      get() {
        log += "g";
        a.push(9);
        return "got";
      },
    });
    return a;
  },
  length: () => Array(4),
  filled: () => Array(3).fill(0),
  bigs: () => [2 ** 31, -1],
  long: () => Array.from({ length: 100 }, (_, i) => i),
  below: () => Object.setPrototypeOf([1, , 3], { __proto__: Array.prototype, 1: "above" }),
  nul: () => Object.setPrototypeOf([1, 2], Object.create(Array.prototype)),
};
const kinds = {
  keys: a => Array.prototype.keys.call(a),
  values: a => Array.prototype.values.call(a),
  entries: a => Array.prototype.entries.call(a),
  iterator: a => Array.prototype[Symbol.iterator].call(a),
};
const uses = {
  spread: it => [...it],
  spreadInts: it => [1, 2, ...it, 3],
  spreadDoubles: it => [1.5, ...it],
  spreadTexts: it => ["x", ...it, "y"],
  from: it => Array.from(it),
  fromMapped: it => Array.from(it, (x, i) => [x, i]),
  again: it => [[...it], [...it], it.next().done],
  fromAgain: it => [Array.from(it), it.next().done],
  stepped: it => {
    it.next();
    return [...it];
  },
  steppedTwice: it => {
    it.next();
    it.next();
    return [[...it], it.next().value];
  },
  spent: it => {
    while (!it.next().done);
    return [[...it], Array.from(it)];
  },
  named: it => {
    it.tag = 1;
    return [...it];
  },
  ownNext: it => {
    let n = 0;
    it.next = () => ({ done: n++ > 1, value: "own" + n });
    return [...it];
  },
  ownIterator: it => {
    it[Symbol.iterator] = () => [7, 8].values();
    return [...it];
  },
  ownReturn: it => {
    it.return = () => {
      log += "r";
      return {};
    };
    return [...it];
  },
  below: it => {
    const o = Object.create(it);
    return [...o];
  },
  setProto: it => {
    Object.setPrototypeOf(it, {
      __proto__: Object.getPrototypeOf(it),
      get next() {
        log += "n";
        return Object.getPrototypeOf(Object.getPrototypeOf(this)).next;
      },
    });
    return [...it];
  },
  args: it => Math.max(...it),
  call: it =>
    (function (...r) {
      return r;
    })(0, ...it),
  construct: it => new Array(...it).length,
  push: it => {
    const a = ["p"];
    a.push(...it);
    return a;
  },
  set: it => [...new Set(it)],
  map: it => {
    try {
      return [...new Map(it)];
    } catch (e) {
      return e.name;
    }
  },
  pattern: it => {
    const [a, b, ...r] = it;
    return [a, b, r];
  },
  forOf: it => {
    const r = [];
    for (const x of it) r.push(x);
    return r;
  },
  nested: it => [...[...it]],
  concat: it => [].concat([...it]),
  pairs: it => {
    const p = [...it];
    return p.map(x => (Array.isArray(x) ? x.length + ":" + (p[0] === x) : x));
  },
  changed: it => {
    const p = [...it];
    p.push("end");
    if (Array.isArray(p[0])) {
      p[0].push("more");
      p[0][0] = "zero";
    }
    return p;
  },
  mapped: it => [...it].map(x => x),
  fromThis: it => Array.from.call(List, it).constructor.name,
  entriesObject: it => {
    try {
      return Object.fromEntries(it);
    } catch (e) {
      return e.name;
    }
  },
  toArray: it => it.toArray(),
};
for (let turn = 0; turn < 3; turn++)
  for (const [m, make] of Object.entries(makers))
    for (const [k, kind] of Object.entries(kinds)) {
      let line = m + "." + k;
      for (const [u, use] of Object.entries(uses)) {
        log = "";
        line += " " + u + "=" + attempt(() => use(kind(make()))) + (log && "<" + log + ">");
      }
      console.log(line);
    }
const others = {
  like: () => [...Array.prototype.keys.call({ length: 3 })],
  likeValues: () => [...Array.prototype.values.call({ length: 2, 0: "a" })],
  text: () => [...Array.prototype.entries.call("ab")],
  view: () => [...new Uint8Array([4, 5]).keys()],
  viewValues: () => [...new Float32Array([0.5]).values()],
  viewEntries: () => [...new Int8Array([4, 5]).entries()],
  args: () =>
    (function () {
      return [...Array.prototype.entries.call(arguments), ...arguments];
    })("x", "y"),
  range: () => [...Array(5).keys()],
  rangeNew: () => [...new Array(3).keys()],
  rangeText: () => [..."abc".split("").keys()],
  rangeFrom: () => Array.from(Array(4).keys()),
  rangeMapped: () => [...Array(3).keys()].map(x => x * 2),
  rangeBad: () => [...Array(-1).keys()],
  rangeOne: () => [...Array("3").keys()],
  rangeZero: () => [...Array(0).keys()],
  changing: () => {
    const a = [1, 2];
    const it = a.values();
    a.push(3);
    return [...it];
  },
  shrinking: () => {
    const a = [1, 2, 3];
    const it = a.entries();
    a.length = 1;
    return [...it];
  },
  proxy: () => [...new Proxy([1, 2], {}).entries()],
  self: () => {
    const a = [1];
    a.push(...a.entries());
    return a.length;
  },
  big: () => [...Array(70000).keys()].length,
  bigSum: () => [...Array(70000).entries()].reduce((s, [i]) => s + i, 0),
  destructured: () => {
    const r = [];
    for (const [i, v] of [...["a", "b"].entries()]) r.push(i + v);
    return r;
  },
  objects: () => Object.fromEntries([...["a", "b"].entries()].map(([i, v]) => [v, i])),
};
for (let turn = 0; turn < 2; turn++) for (const [n, f] of Object.entries(others)) console.log(n, attempt(f));
function ranges(n) {
  let r = 0;
  for (let i = 0; i < n; i++) {
    const a = [...Array(i & 7).keys()];
    r += a.length + (a[a.length - 1] ?? 0);
    const b = Array.from(Array(i & 3).keys());
    r += b.length;
    for (const [k, v] of [...["x", "y"].entries()]) r += k + v.length;
  }
  return r;
}
console.log(ranges(50));
const kept = [];
for (let i = 0; i < 3000; i++) {
  const p = [...[i, { i }].entries()];
  if (i % 100 === 0) kept.push(p);
}
console.log(
  kept.every((p, k) => p.length === 2 && p[0][1] === k * 100 && p[1][1].i === k * 100 && p[1][0] === 1),
  kept.length,
);
