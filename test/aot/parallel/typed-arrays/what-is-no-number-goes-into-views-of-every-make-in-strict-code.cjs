// What is no number, and numbers beside it, go into every class of views, inside, at the end, beyond and below, in strict and in sloppy code, into views that are detached, resized, shared, of a class below and read through other views.
"use strict";
const log = [],
  made = {
    int8: n => new Int8Array(n),
    uint8: n => new Uint8Array(n),
    clamped: n => new Uint8ClampedArray(n),
    int16: n => new Int16Array(n),
    uint16: n => new Uint16Array(n),
    int32: n => new Int32Array(n),
    uint32: n => new Uint32Array(n),
    float16: n => new Float16Array(n),
    float32: n => new Float32Array(n),
    float64: n => new Float64Array(n),
    bigInt64: n => new BigInt64Array(n),
    bigUint64: n => new BigUint64Array(n),
    buffer: n => Buffer.alloc(n),
    heir: n => new (class V extends Float32Array {})(n),
    heirOfBytes: n => new (class W extends Uint8Array {})(n),
    ofPart: n => new Uint16Array(new ArrayBuffer(2 * n + 8), 4, n),
    resizable: n => new Uint8Array(new ArrayBuffer(n, { maxByteLength: 64 })),
    tracking: n => new Float64Array(new ArrayBuffer(8 * n, { maxByteLength: 256 })),
    shared: n => new Int32Array(new SharedArrayBuffer(4 * n)),
    detached: n => {
      const v = new Float64Array(n);
      structuredClone(v.buffer, { transfer: [v.buffer] });
      return v;
    },
    frozenBuffer: n => new Uint8Array(Object.freeze(new ArrayBuffer(n))),
    list: n => new Array(n).fill(0),
    doubles: n => new Array(n).fill(0.5),
    holes: n => [, , 1],
    object: () => ({}),
    dataView: n => new DataView(new ArrayBuffer(n)),
    args: () =>
      (function () {
        return arguments;
      })(1, 2, 3, 4),
    text: () => "abcd",
  };
const values = {
  undef: () => undefined,
  nul: () => null,
  yes: () => true,
  no: () => false,
  zero: () => 0,
  minusZero: () => -0,
  one: () => 1,
  half: () => 1.5,
  minusHalf: () => -1.5,
  wide: () => 300,
  minus: () => -1,
  nan: () => NaN,
  infinite: () => Infinity,
  far: () => 1e10,
  text: () => "7",
  wrongText: () => "x",
  empty: () => "",
  big: () => 5n,
  symbol: () => Symbol("s"),
  object: () => ({
    valueOf() {
      log.push("v");
      return 9;
    },
  }),
  nested: () => [3],
  callee: () => () => 1,
  hole: () => [, 1][0],
  boxed: () => Object(true),
  throws: () => ({
    valueOf() {
      throw new RangeError("t");
    },
  }),
};
const indexes = [0, 1, 3, 4, 5, -1, 2147483647, -2147483648, 1.5, NaN, -0, "2", "-0", "x"];
function loose(v, i, x) {
  v[i] = x;
  return v[i];
}
function strict(v, i, x) {
  v[i] = x;
  return v[i];
}
const bytes = v => {
  try {
    return ArrayBuffer.isView(v)
      ? Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString("hex")
      : typeof v === "object"
        ? JSON.stringify(v)
        : String(v);
  } catch (e) {
    return e.name;
  }
};
for (const name in made)
  for (const put of [loose, strict]) {
    let line = "";
    for (const key in values) {
      const v = made[name](4);
      for (let round = 0; round < 2; round++)
        for (const i of indexes) {
          if (i > 5 && !ArrayBuffer.isView(v)) continue;
          try {
            const back = put(v, i, values[key]());
            line +=
              typeof back === "object" || typeof back === "function"
                ? "o"
                : String(back) + (Object.is(back, -0) ? "-" : "");
          } catch (e) {
            line += e.name[0];
          }
          line += " ";
        }
      line += key + ":" + bytes(v) + (ArrayBuffer.isView(v) ? "" : "") + " ";
    }
    console.log(name, put.name, line.length, line, log.splice(0).length);
  }
function mark(v, n, x) {
  for (let i = 0; i < n; i++) v[i] = x;
  return v;
}
function compare(v, n) {
  for (let i = -2; i < n; i++) v[i] = i > 2;
  let s = 0;
  for (let i = 0; i < v.length; i++) s += Number(v[i]);
  return s;
}
function beyond(v, list) {
  for (let i = 0; i < v.length; i++) v[i] = list[i + 2];
  return bytes(v);
}
for (let t = 0; t < 60; t++)
  for (const name of [
    "int8",
    "uint8",
    "clamped",
    "uint16",
    "int32",
    "float16",
    "float32",
    "float64",
    "buffer",
    "heir",
    "tracking",
  ]) {
    const v = made[name](6),
      all = [
        bytes(mark(v, 8, true)),
        bytes(mark(v, 8, undefined)),
        bytes(mark(v, 8, null)),
        bytes(mark(v, 8, false)),
        compare(v, 8),
        beyond(v, [1, 2, 3, 4.5]),
        beyond(v, [true, false, true, null, undefined]),
      ];
    if (t % 59 === 0) console.log(name, all.join(" "));
  }
for (const name of ["bigInt64", "bigUint64"])
  for (const x of [undefined, null, true, false, 1, 1n, "2", "x"]) {
    const v = made[name](2);
    for (const i of [0, 5, -1])
      try {
        mark(v, 1, x);
        v[i] = x;
        log.push(String(v[0]));
      } catch (e) {
        log.push(e.name + e.message.length);
      }
  }
console.log(log.splice(0).join(" "));
{
  const b = new ArrayBuffer(8, { maxByteLength: 32 }),
    v = new Uint8Array(b),
    fixed = new Uint8Array(b, 0, 8),
    out = [];
  for (const n of [8, 2, 0, 16, 4]) {
    b.resize(n);
    for (let i = 0; i < 10; i++) {
      v[i] = i & 1 ? true : undefined;
      fixed[i] = null;
      fixed[i] = true;
    }
    out.push(bytes(v), fixed.length);
  }
  console.log(out.join());
}
{
  const out = [],
    say = f => {
      try {
        const v = f();
        out.push(Object.is(v, -0) ? "-0" : typeof v + String(v));
      } catch (e) {
        out.push(e.name);
      }
    };
  const dv = new DataView(new ArrayBuffer(8));
  for (const x of [true, undefined, null, 1]) {
    say(() => {
      dv[0] = x;
      dv[99] = x;
      return [dv[0], dv[99], dv.getInt32(0)].join();
    });
  }
  const none = Object.freeze(new Uint8Array(0));
  for (const x of [true, undefined, 5, "t"])
    say(() => {
      none[0] = x;
      return none.length;
    });
  say(() => {
    none[0] = Symbol();
    return 1;
  });
  say(() => {
    none[0] = 1n;
    return 1;
  });
  const sab = new SharedArrayBuffer(8),
    s = new Int16Array(sab),
    f = new Float32Array(sab);
  for (const x of [true, false, undefined, null]) {
    s[0] = x;
    s[1] = x;
    f[1] = x;
    out.push([...s].join());
  }
  const words = new Float32Array(1),
    bits = new Uint32Array(words.buffer),
    wide = new Float64Array(1),
    halves = new Uint32Array(wide.buffer);
  words[0] = undefined;
  wide[0] = undefined;
  out.push(bits[0].toString(16), [...halves].map(x => x.toString(16)).join());
  const below = Object.create(new Uint8Array(4));
  say(() => {
    below[0] = true;
    return Object.hasOwn(below, "0") + String(below[0]);
  });
  say(() => Reflect.set(new Uint8Array(2), 0, true, {}));
  const over = new Proxy(new Int8Array(4), {});
  say(() => {
    over[1] = true;
    return over[1];
  });
  for (const make of [() => new Float64Array(4), () => new Uint8Array(4), () => new BigInt64Array(4)]) {
    const v = make();
    let order = "";
    const take = {
      valueOf() {
        order += "v";
        structuredClone(v.buffer, { transfer: [v.buffer] });
        return 7;
      },
    };
    say(() => {
      v[0] = true;
      v[1] = take;
      v[0] = true;
      v[2] = undefined;
      return order + v.length + String(v[0]);
    });
  }
  const key = {
      toString() {
        out.push("key");
        return "1";
      },
    },
    v = new Uint8Array(4);
  say(() => {
    v[key] = true;
    v[1.5] = true;
    v["-0"] = true;
    v["1e0"] = true;
    return [...v].join() + Object.keys(v).length;
  });
  console.log(out.join("|"));
}
