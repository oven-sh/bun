// reduceRight, findLast and findLastIndex over arrays of every storage, with callbacks that change the array, throw, and take this and the array.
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
class List extends Array {}
const makers = {
  ints: () => [1, 2, 3, 4],
  none: () => [],
  one: () => [7],
  doubles: () => [1.5, 2.5, -0],
  nan: () => [1.5, NaN, 2.5, NaN],
  mixed: () => [1, "a", null, undefined, { x: 1 }, 2.5],
  holes: () => [1, , 3, , 5],
  holeEnd: () => [1, 2, , ,],
  doubleHoles: () => [1.5, , 2.5],
  texts: () => ["a", "bb", ""],
  objects: () => [{ v: 1 }, { v: 2 }, { v: 1 }],
  list: () => List.from([1, 2, 3]),
  frozen: () => Object.freeze([1, 2, 3]),
  named: () => Object.assign([1, 2], { tag: 1 }),
  sparse: () => {
    const a = [1];
    a[60] = 2;
    return a;
  },
  undef: () => [undefined, undefined, 1],
  bigs: () => [2 ** 31, 2 ** 40, -1],
  long: () => Array.from({ length: 50 }, (_, i) => i),
  accessor: () => {
    const a = [1, 2, 3];
    Object.defineProperty(a, 1, {
      get() {
        return "got";
      },
    });
    return a;
  },
  rows: () => [[1], [2, 3]],
  bools: () => [true, false],
};
const like = { length: 3, 0: "x", 2: "z" };
const uses = {
  sum: a => a.reduceRight((s, x) => s + x, 0),
  text: a => a.reduceRight((s, x) => s + String(x) + ";", ""),
  noInitial: a => a.reduceRight((s, x) => s + "," + x),
  index: a => a.reduceRight((s, x, i) => s + i + ".", ""),
  self: a => a.reduceRight((s, x, i, all) => s + all.length, 0),
  push: a =>
    a.reduceRight((s, x, i, all) => {
      if (Object.isExtensible(all) && all.length < 8) all.push(i);
      return s + String(x);
    }, ""),
  cut: a =>
    a.reduceRight((s, x, i, all) => {
      if (Object.isExtensible(all)) all.length = Math.max(0, i - 1);
      return s + String(x);
    }, ""),
  erase: a =>
    a.reduceRight((s, x, i, all) => {
      if (Object.isExtensible(all)) delete all[i - 1];
      return s + String(x);
    }, ""),
  write: a =>
    a.reduceRight((s, x, i, all) => {
      if (Object.isExtensible(all) && i > 0 && !Object.getOwnPropertyDescriptor(all, i - 1)?.get) all[i - 1] = "w" + i;
      return s + String(x);
    }, ""),
  toDouble: a =>
    a.reduceRight((s, x, i, all) => {
      if (Object.isExtensible(all) && i > 0 && !Object.getOwnPropertyDescriptor(all, i - 1)?.get) all[i - 1] = i + 0.5;
      return s + String(x);
    }, ""),
  throws: a =>
    a.reduceRight((s, x, i) => {
      if (i === 1) throw new Error("at " + i);
      return s;
    }, 0),
  build: a => a.reduceRight((s, x) => [x, ...s], []),
  compose: a =>
    a.reduceRight(
      (f, x) => v => f(v + String(x)),
      v => v,
    )("<"),
  undefInitial: a => a.reduceRight((s, x) => String(s) + x, undefined),
  last: a => a.findLast(x => x !== undefined),
  lastSmall: a => a.findLast(x => x < 3),
  lastNone: a => a.findLast(() => false),
  lastHole: a => a.findLast(x => x === undefined),
  lastIndex: a => a.findLastIndex(x => x === 2 || x === 1.5),
  lastIndexNone: a => a.findLastIndex(x => x === "nope"),
  lastNaN: a => a.findLastIndex(x => x !== x),
  lastThis: a =>
    a.findLast(
      function (x, i, all) {
        return this.k === i || all.length === i + this.k;
      },
      { k: 2 },
    ),
  lastArgs: a =>
    a.findLastIndex(function () {
      return arguments.length === 3 && arguments[1] === 1;
    }),
  lastPush: a =>
    a.findLast((x, i, all) => {
      if (Object.isExtensible(all) && all.length < 9) all.push(i);
      return i === 0;
    }),
  lastCut: a =>
    a.findLastIndex((x, i, all) => {
      if (Object.isExtensible(all)) all.length = 0;
      return i === 0;
    }),
  lastErase: a =>
    a.findLast((x, i, all) => {
      if (Object.isExtensible(all)) delete all[i - 1];
      return x === undefined;
    }),
  lastThrows: a =>
    a.findLast((x, i) => {
      if (i === 0) throw new Error("zero");
    }),
  lastObject: a => a.findLast(x => x && x.v === 1) === a[2],
  lastTruthy: a => a.findLast(x => x),
  lastIndexTruthy: a => a.findLastIndex(Boolean),
  lastString: a => a.findLast(x => typeof x === "string"),
};
const attempt = f => {
  try {
    return show(f());
  } catch (e) {
    return e.name + ":" + e.message;
  }
};
for (let turn = 0; turn < 3; turn++) {
  for (const [m, make] of Object.entries(makers)) {
    let line = m;
    for (const [u, use] of Object.entries(uses)) {
      const a = make();
      line += " " + u + "=" + attempt(() => use(a)) + (/push|cut|erase|write|toDouble/i.test(u) ? "!" + show(a) : "");
    }
    console.log(line);
  }
}
const others = {
  like: () => Array.prototype.reduceRight.call(like, (s, x, i) => s + i + x, ""),
  likeLast: () => Array.prototype.findLast.call(like, x => x === undefined || x === "z"),
  likeIndex: () => Array.prototype.findLastIndex.call(like, x => x === undefined),
  text: () => Array.prototype.reduceRight.call("abc", (s, x) => s + x),
  view: () => new Uint8Array([1, 2, 3]).reduceRight((s, x) => s * 10 + x),
  nul: () => Array.prototype.reduceRight.call(null, () => 1),
  nulLast: () => Array.prototype.findLast.call(undefined, () => 1),
  noCallback: () => [1].reduceRight(),
  noCallbackLast: () => [1].findLast({}),
  noCallbackIndex: () => [].findLastIndex(5),
  empty: () => [].reduceRight((a, b) => a),
  emptyHoles: () => [, , ,].reduceRight((a, b) => a),
  proxy: () => new Proxy([1, 2], {}).reduceRight((s, x) => s + x),
  byKey: () => [1, 2, 3]["reduce" + "Right"]((s, x) => s - x),
  bound: () => [].findLast.bind([1, 2, 3])(x => x < 3),
  args: () =>
    (function () {
      return Array.prototype.reduceRight.call(arguments, (s, x) => s + x);
    })("a", "b"),
};
for (const [n, f] of Object.entries(others)) console.log(n, attempt(f));
function sums(list) {
  let r = 0;
  for (let i = 0; i < 6; i++) r += list.reduceRight((s, x) => s + x * i, i);
  return r;
}
function finds(list, k) {
  let r = 0;
  for (let i = 0; i < 6; i++) r += list.findLast(x => x < i + k) ?? -100;
  return r;
}
function indexes(list, k) {
  let r = 0;
  for (let i = 0; i < 6; i++) r += list.findLastIndex(x => x < i + k);
  return r;
}
const compose =
  (...fns) =>
  x =>
    fns.reduceRight((v, f) => f(v), x);
for (let turn = 0; turn < 3; turn++)
  console.log(
    sums([1, 2, 3]),
    sums([0.5, 1.5]),
    finds([3, 1, 2], turn),
    finds([1.5, 2.5], turn),
    indexes([5, 1, 9], turn),
    compose(
      x => x + 1,
      x => x * 2,
      x => x - turn,
    )(5),
  );
try {
  [1, 2].reduceRight(function inner() {
    throw new Error("x");
  }, 0);
} catch (e) {
  console.log(
    e.stack
      .split("\n")
      .map(l => /at (\w+)/.exec(l)?.[1] ?? "-")
      .join(),
  );
}
try {
  [1, 2].findLast(function inner() {
    throw new Error("x");
  });
} catch (e) {
  console.log(
    e.stack
      .split("\n")
      .map(l => /at (\w+)/.exec(l)?.[1] ?? "-")
      .join(),
  );
}
try {
  [1.5, 2].findLastIndex(function inner() {
    throw new Error("x");
  });
} catch (e) {
  console.log(
    e.stack
      .split("\n")
      .map(l => /at (\w+)/.exec(l)?.[1] ?? "-")
      .join(),
  );
}
try {
  [1].flatMap(function inner() {
    throw new Error("x");
  });
} catch (e) {
  console.log(
    e.stack
      .split("\n")
      .map(l => /at (\w+)/.exec(l)?.[1] ?? "-")
      .join(),
  );
}
function holder() {
  return [1, 2].flatMap(function inner() {
    throw new Error("x");
  });
}
try {
  holder();
} catch (e) {
  console.log(
    e.stack
      .split("\n")
      .map(l => /at (\w+)/.exec(l)?.[1] ?? "-")
      .join(),
  );
}
function holderLater() {
  const r = [1, 2].flatMap(function inner() {
    throw new Error("x");
  });
  return r;
}
try {
  holderLater();
} catch (e) {
  console.log(
    e.stack
      .split("\n")
      .map(l => /at (\w+)/.exec(l)?.[1] ?? "-")
      .join(),
  );
}
