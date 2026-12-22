// Array.of() with every number and kind of items, on subclasses and other receivers, by value, spread, and with the array stored into afterwards.
const show = v => {
  if (v === undefined) return "u";
  if (Object.is(v, -0)) return "-0";
  if (typeof v !== "object" || v === null) return typeof v === "string" ? JSON.stringify(v) : String(v);
  if (Array.isArray(v)) {
    let t = "[";
    for (let i = 0; i < v.length; i++) t += (i ? "," : "") + (i in v ? show(v[i]) : "_");
    return t + "]" + (v.constructor !== Array ? v.constructor.name : "");
  }
  return (
    "{" +
    Object.keys(v)
      .map(k => k + ":" + show(v[k]))
      .join(",") +
    "}" +
    (v.constructor?.name ?? "")
  );
};
class List extends Array {
  constructor(...a) {
    super(...a);
    this.made = a.length;
  }
}
class Plain {
  constructor(n) {
    this.n = n;
  }
}
const attempt = f => {
  try {
    return show(f());
  } catch (e) {
    return e.name + ":" + e.message;
  }
};
let side = "";
const note = v => {
  side += show(v) + ";";
  return v;
};
const forms = {
  none: () => Array.of(),
  one: i => Array.of(i),
  three: i => Array.of(i, 2, 3),
  doubles: i => Array.of(i + 0.5, 2.5),
  mixed: i => Array.of(i, "a", null, undefined, {}, 2.5, true),
  undef: () => Array.of(undefined),
  seven: () => Array.of(7),
  nan: () => Array.of(NaN, -0),
  nested: i => Array.of(Array.of(i), Array.of()),
  big: i => Array.of(2 ** 31 + i, i),
  objects: i => Array.of({ i }, { i: i + 1 }),
  functions: i => Array.of(() => i).length,
  texts: i => Array.of("t" + i, "u"),
  bigints: i => Array.of(BigInt(i), 2n),
  many: i =>
    Array.of(
      i,
      1,
      2,
      3,
      4,
      5,
      6,
      7,
      8,
      9,
      10,
      11,
      12,
      13,
      14,
      15,
      16,
      17,
      18,
      19,
      20,
      21,
      22,
      23,
      24,
      25,
      26,
      27,
      28,
      29,
      30,
      31,
    ),
  tooMany: i =>
    Array.of(
      i,
      1,
      2,
      3,
      4,
      5,
      6,
      7,
      8,
      9,
      10,
      11,
      12,
      13,
      14,
      15,
      16,
      17,
      18,
      19,
      20,
      21,
      22,
      23,
      24,
      25,
      26,
      27,
      28,
      29,
      30,
      31,
      32,
      33,
    ),
  order: i => Array.of(note(i), note("b"), note(i + 1)),
  throws: i =>
    Array.of(
      note(i),
      (() => {
        throw new Error("e" + i);
      })(),
      note("never"),
    ),
  pushed: i => {
    const a = Array.of(i, 2);
    a.push("x");
    a[0] = 1.5;
    return a;
  },
  doublesPushed: i => {
    const a = Array.of(1.5, i + 0.25);
    a.push({});
    return a;
  },
  emptyPushed: i => {
    const a = Array.of();
    a.push(i);
    a.push("x");
    a.push(0.5);
    return a;
  },
  grown: i => {
    const a = Array.of(i);
    for (let k = 0; k < 20; k++) a.push(k + 0.5);
    return a.length + a[20];
  },
  named: i => {
    const a = Array.of(i, 1);
    a.tag = 1;
    return [a.tag, a.length, Object.keys(a).join()];
  },
  popped: i => {
    const a = Array.of(i, 2, 3);
    return [a.pop(), a.shift(), a.length];
  },
  sparse: i => {
    const a = Array.of(i);
    a[5] = 1;
    return a;
  },
  cut: i => {
    const a = Array.of(1, 2, i);
    a.length = 1;
    return a;
  },
  read: i => {
    const a = Array.of(i, 2, 3);
    return a[0] + a.length + a[2];
  },
  out: i => Array.of(i, 2)[5],
  index: i => Array.of(5, 6, 7)[i % 4],
  negative: i => Array.of(5, 6)[-1],
  destructured: i => {
    const [a, b, ...c] = Array.of(i, 2, 3, 4);
    return [a, b, c];
  },
  spread: i => [...Array.of(i, 2), ...Array.of()],
  spreadIn: i => Array.of(...[i, 2], 3, ...[]),
  spreadText: () => Array.of(..."abc"),
  mapped: i => Array.of(i, 2).map(x => x * 2),
  same: i => {
    const a = Array.of(i);
    return a === Array.of(i);
  },
  isArray: i => Array.isArray(Array.of(i)),
  ctor: i => Array.of(i).constructor === Array,
  frozen: i => Object.isFrozen(Object.freeze(Array.of(i))),
  json: i => JSON.stringify(Array.of(i, [i])),
  joined: i => Array.of(i, "x").join("-"),
  loop: i => {
    let r = 0;
    for (const x of Array.of(i, 2, 3)) r += x;
    return r;
  },
  loop2: i => {
    let r = 0;
    const a = Array.of(i, 2, 3);
    for (let k = 0; k < a.length; k++) r += a[k];
    return r;
  },
  sorted: i => Array.of(3, i, 1).sort(),
  concat: i => Array.of(i).concat(Array.of(2)),
  includes: i => Array.of(1, 2, 3).includes(i),
  destr: i => {
    let a = i,
      b = 2;
    [a, b] = Array.of(b, a);
    return [a, b];
  },
  list: i => List.of(i, 2),
  listNone: () => List.of(),
  plain: i => Array.of.call(Plain, i, 2),
  object: i => Array.of.call(Object, i),
  none2: i => Array.of.call(undefined, i, 1),
  five: i => Array.of.call(5, i),
  arrow: i => Array.of.call(() => 1, i),
  bound: i => Array.of.bind(Array)(i, 1),
  boundList: i => Array.of.bind(List)(i, 1),
  apply: i => Array.of.apply(Array, [i, 2]),
  byValue: i => {
    const { of } = Array;
    return of(i, 2);
  },
  byKey: i => Array["o" + "f"](i, 2),
  reflect: i => Reflect.apply(Array.of, List, [i]),
  view: i => Uint8Array.of(i, 300),
  passed: i => [1, 2].map(Array.of),
  passed3: i => [i].flatMap(Array.of),
  optional: i => Array?.of?.(i, 1),
  length: () => Array.of.length + Array.of.name,
};
for (let turn = 0; turn < 4; turn++) {
  for (const [n, f] of Object.entries(forms)) {
    let line = n;
    for (let i = 0; i < 4; i++) line += " " + attempt(() => f(i));
    if (turn === 0 || turn === 3) console.log(line);
  }
  console.log(side.length);
}
const kept = [];
for (let i = 0; i < 2000; i++) {
  const a = Array.of(i, { i }, "t" + i);
  if (i % 10 === 0) kept.push(a);
}
console.log(
  kept.length,
  show(kept[7]),
  kept.every((a, k) => a[0] === k * 10 && a[1].i === k * 10 && a[2] === "t" + k * 10),
);
