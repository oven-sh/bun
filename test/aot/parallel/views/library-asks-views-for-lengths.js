// The methods of views over views that are empty, detached in between, resizable, of a tracked length and out of bounds, with receivers and arguments that are no views.
const out = [];
const say = (...values) => out.push(values.map(String).join(" "));
const kinds = [Uint8Array, Int16Array, Float32Array, Float64Array, BigInt64Array, Uint8ClampedArray, Float16Array];
const fresh = {
  plain: K => new K([K === BigInt64Array ? 3n : 3, K === BigInt64Array ? 1n : 1, K === BigInt64Array ? 2n : 2]),
  empty: K => new K(0),
  detached: K => {
    const v = new K(4);
    structuredClone(v.buffer, { transfer: [v.buffer] });
    return v;
  },
  resizable: K => new K(new ArrayBuffer(16, { maxByteLength: 64 })),
  tracked: K => {
    const b = new ArrayBuffer(16, { maxByteLength: 64 });
    const v = new K(b);
    b.resize(32);
    return v;
  },
  shrunk: K => {
    const b = new ArrayBuffer(32, { maxByteLength: 64 });
    const v = new K(b, 8, 2);
    b.resize(8);
    return v;
  },
  grown: K => {
    const b = new ArrayBuffer(16, { maxByteLength: 64 });
    const v = new K(b, 8);
    b.resize(8);
    b.resize(24);
    return v;
  },
  shared: K => new K(new SharedArrayBuffer(16)),
  sub: K => new K(8).subarray(2, 5),
  frozenEmpty: K => Object.freeze(new K(0)),
  heir: K =>
    new (class extends K {
      get length() {
        return 99;
      }
    })(2),
};
const others = {
  array: [1, 2],
  dataview: new DataView(new ArrayBuffer(8)),
  object: { length: 2 },
  proto: Uint8Array.prototype,
  nul: null,
  undef: undefined,
  number: 5,
  text: "ab",
  proxy: new Proxy(new Uint8Array(2), {}),
  below: Object.create(new Uint8Array(2)),
  buffer: new ArrayBuffer(4),
};
const T = Object.getPrototypeOf(Uint8Array.prototype);
const one = v => (typeof v?.[0] === "bigint" || v instanceof BigInt64Array ? 1n : 1);
const uses = {
  map: v => T.map.call(v, x => x),
  filter: v => T.filter.call(v, x => x),
  forEach: v => {
    let n = 0;
    T.forEach.call(v, () => {
      n++;
    });
    return n;
  },
  every: v => T.every.call(v, x => x >= 0),
  some: v => T.some.call(v, x => x > 2),
  find: v => T.find.call(v, x => x > 1),
  findIndex: v => T.findIndex.call(v, x => x > 1),
  findLast: v => T.findLast.call(v, x => x >= 0),
  findLastIndex: v => T.findLastIndex.call(v, x => x >= 0),
  reduce: v => T.reduce.call(v, (a, b) => a + String(b), ""),
  reduceRight: v => T.reduceRight.call(v, (a, b) => a + String(b), ""),
  reduceNone: v => T.reduce.call(v, (a, b) => a),
  join: v => T.join.call(v, "-"),
  sort: v => T.sort.call(v),
  sortBy: v => T.sort.call(v, (a, b) => (a < b ? 1 : -1)),
  at: v => T.at.call(v, -1),
  keys: v => [...T.keys.call(v)].join(),
  values: v => [...T.values.call(v)].join(),
  entries: v => [...T.entries.call(v)].join(),
  fill: v => T.fill.call(v, one(v)),
  slice: v => T.slice.call(v, 1),
  subarray: v => T.subarray.call(v, 1),
  indexOf: v => T.indexOf.call(v, one(v)),
  includes: v => T.includes.call(v, one(v)),
  toSorted: v => T.toSorted.call(v),
  with: v => T.with.call(v, 0, one(v)),
  copyWithin: v => T.copyWithin.call(v, 0, 1),
  reverse: v => T.reverse.call(v),
  set: v => T.set.call(v, [one(v)]),
  length: v => v.length,
  byteLength: v => v.byteLength,
  toString: v => T.toString.call(v),
  locale: v => T.toLocaleString.call(v),
  from: v => Uint8Array.from(v, x => Number(x)),
  of: v => {
    let t = "";
    for (const x of v) t += x;
    return t;
  },
  spread: v => [...v].join(),
  construct: v => new Uint8Array(v instanceof BigInt64Array ? 2 : v),
};
const show = r =>
  ArrayBuffer.isView(r)
    ? r.constructor.name + (r.constructor.name === "" ? "" : "") + Array.from(r).join("/")
    : String(r);
const attempt = f => {
  try {
    return show(f());
  } catch (error) {
    return error.constructor.name + ": " + error.message;
  }
};
for (let turn = 0; turn < 2; turn++)
  for (const K of kinds)
    for (const [f, make] of Object.entries(fresh))
      for (const [u, use] of Object.entries(uses))
        say(
          K.name,
          f,
          u,
          attempt(() => use(make(K))),
        );
for (const [o, v] of Object.entries(others))
  for (const [u, use] of Object.entries(uses))
    say(
      o,
      u,
      attempt(() => use(v)),
    );
function detaches(method) {
  const v = new Uint8Array([1, 2, 3, 4]);
  let n = 0;
  return attempt(() => {
    const r = method(v, x => {
      if (n++ === 1) structuredClone(v.buffer, { transfer: [v.buffer] });
      return x;
    });
    return n + " " + show(r);
  });
}
function shrinks(method) {
  const b = new ArrayBuffer(8, { maxByteLength: 16 });
  const v = new Uint8Array(b);
  v.set([1, 2, 3, 4, 5, 6, 7, 8]);
  let n = 0;
  return attempt(() => {
    const r = method(v, x => {
      if (n++ === 1) b.resize(n === 2 ? 4 : 2);
      return x;
    });
    return n + " " + show(r);
  });
}
for (let turn = 0; turn < 3; turn++)
  for (const [name, method] of Object.entries({
    map: (v, f) => v.map(f),
    filter: (v, f) => v.filter(f),
    forEach: (v, f) => v.forEach(f),
    every: (v, f) => v.every(x => f(x) || true),
    some: (v, f) => v.some(x => f(x) > 9),
    find: (v, f) => v.find(x => f(x) > 9),
    findLast: (v, f) => v.findLast(x => f(x) > 9),
    reduce: (v, f) => v.reduce((a, b) => a + f(b), 0),
    reduceRight: (v, f) => v.reduceRight((a, b) => a + f(b), 0),
    sort: (v, f) => v.sort((a, b) => f(a) - b),
    from: (v, f) => Uint8Array.from(v, f),
    fromLike: (v, f) => Uint8Array.from({ length: 4, 0: 1, 1: 2, 2: 3 }, f),
    of: (v, f) => {
      let t = 0;
      for (const x of v) t += f(x);
      return t;
    },
    entries: (v, f) => {
      let t = 0;
      for (const [i, x] of v.entries()) t += f(x);
      return t;
    },
    keys: (v, f) => {
      let t = 0;
      for (const i of v.keys()) t += f(i);
      return t;
    },
    join: (v, f) =>
      v.join({
        toString() {
          f(1);
          f(2);
          return "|";
        },
      }),
    fill: (v, f) =>
      v.fill({
        valueOf() {
          f(1);
          f(2);
          return 7;
        },
      }),
    with: (v, f) =>
      v.with(0, {
        valueOf() {
          f(1);
          f(2);
          return 7;
        },
      }),
  }))
    say("in between", name, detaches(method), "|", shrinks(method));
{
  class Moves extends Uint8Array {
    static get [Symbol.species]() {
      return function (n) {
        const v = new Uint8Array(n);
        Moves.last = v;
        return v;
      };
    }
  }
  const v = new Moves([1, 2, 3]);
  say(
    attempt(() =>
      v.map(x => {
        if (x === 2) structuredClone(Moves.last.buffer, { transfer: [Moves.last.buffer] });
        return x;
      }),
    ),
  );
}
function loop(n) {
  let r = 0;
  const v = new Uint8Array(16).fill(1);
  for (let i = 0; i < n; i++) {
    r += v.map(x => x + i)[3] + v.reduce((a, b) => a + b, 0) + Float32Array.from({ length: 3 }, (_, k) => k + i)[2];
    for (const x of v.values()) r += x;
  }
  return r;
}
say(loop(7), loop(3));
console.log(out.join("\n"));
