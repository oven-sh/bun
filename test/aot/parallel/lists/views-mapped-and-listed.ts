// map of views, Array.from of views and of lists: every kind of element, conversions, buffers that shrink or are detached under the callback, species, heirs, replaced iteration.
const told = (v: unknown): string =>
  Object.is(v, -0)
    ? "-0"
    : typeof v === "bigint"
      ? v + "n"
      : v === undefined
        ? "u"
        : Array.isArray(v)
          ? "[" + Array.from({ length: v.length }, (_, i) => (i in v ? told(v[i]) : "_")).join() + "]"
          : ArrayBuffer.isView(v)
            ? v.constructor.name + "(" + Array.prototype.map.call(v, told).join() + ")"
            : typeof v === "object" && v
              ? "{}"
              : typeof v === "string"
                ? JSON.stringify(v)
                : String(v);
const out: string[] = [];
const say = (name: string, f: () => unknown) => {
  let r: string;
  try {
    r = told(f());
  } catch (e) {
    r = (e as Error).constructor.name + ": " + (e as Error).message;
  }
  out.push(name + " " + r);
};
const bytes = new Uint8Array(9).map((_, i) => i * 31),
  ints = new Int32Array([1, -2, 3, 2 ** 31 - 1, -(2 ** 31)]),
  floats = new Float64Array([0.5, -0, NaN, Infinity, 1e300]),
  big = new BigInt64Array([1n, -2n, 2n ** 62n]);
const all: any[] = [
  new Int8Array([1, -1, 127]),
  bytes,
  new Uint8ClampedArray([0, 128, 255]),
  new Int16Array([1, -1]),
  new Uint16Array([65535, 1]),
  ints,
  new Uint32Array([2 ** 32 - 1, 7]),
  new Float32Array([0.1, -0, NaN]),
  floats,
  big,
  new BigUint64Array([2n ** 64n - 1n, 5n]),
  new Uint8Array(0),
];
let kept: any;
function ofBytes(n: number) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const r = bytes.map(x => x + i);
    s += r[i % 9] + r.length;
    kept = r;
  }
  return s;
}
function ofInts(n: number) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const r = ints.map((x, k) => x * 2 + k),
      q = ints.map(x => x / 2),
      p = ints.map(x => -x);
    s += r[i % 5] + q[i % 5] + p[3];
    kept = [r, q, p];
  }
  return s;
}
function ofFloats(n: number) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const r = floats.map(x => x * 0.5),
      q = floats.map((x, k) => k + i);
    s += r[0] + q[4];
    kept = [r, q];
  }
  return s;
}
function ofBigs(n: number) {
  let s = 0n;
  for (let i = 0; i < n; i++) {
    const r = big.map(x => x * 2n + BigInt(i));
    s += r[i % 3];
    kept = r;
  }
  return s;
}
function strange(n: number) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    kept = [
      bytes.map(x => x * 1.7 - 40),
      bytes.map(x => "12" as any),
      bytes.map(x => undefined as any),
      bytes.map(x => ({ valueOf: () => 300 }) as any),
      new Uint8ClampedArray(4).map((x, k) => k * 100 - 50),
      floats.map(x => "0x10" as any),
      bytes.map(x => null as any),
      bytes.map(x => true as any),
    ];
    s += kept[0][3];
  }
  return s;
}
function unknown(n: number) {
  let s = "";
  for (let i = 0; i < n; i++) {
    const v = all[i % all.length];
    let r: any;
    try {
      r = v.map((x: any, k: number, w: any) => (typeof x === "bigint" ? x + 1n : x + k + w.length));
    } catch (e) {
      r = (e as Error).message;
    }
    s = told(r) + told(Array.from(v)) + told([...v]);
    if (i < 12) out.push(s);
  }
  return s;
}
function listed(n: number) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const a = Array.from(bytes),
      b = Array.from(ints),
      c = Array.from(floats),
      d = Array.from(big),
      e = [...bytes];
    s += a[i % 9] + b[0] + c[0] + Number(d[0]) + e.length;
    a.push(0.5);
    (b as any[]).push("s");
    kept = [a, b, c, d, e];
  }
  return s;
}
function lists(n: number) {
  const l = [1, 2, 3],
    d = [0.5, 1.5],
    w = ["a", "b"],
    h = [1, , 3],
    o: any[] = [1, "a", null, {}];
  let s = 0;
  for (let i = 0; i < n; i++) {
    const a = Array.from(l),
      b = Array.from(d),
      c = Array.from(w),
      e = Array.from(h),
      f = Array.from(o);
    s += a.length + b.length + c.length + e.length + f.length;
    a.push(i);
    b[0] = i;
    kept = [a, b, c, e, f];
    if (i === 20) l.push(0.5);
    if (i === 25) (w as any[]).push(3);
    if (i === 30) l.length = 1;
  }
  return s;
}
function under(n: number) {
  let s = "";
  for (let i = 0; i < n; i++) {
    const buffer = new ArrayBuffer(8, { maxByteLength: 16 }),
      v = new Uint8Array(buffer).fill(3),
      w = new Uint8Array(buffer, 0, 8);
    const r = v.map((x, k) => {
        if (k === 2) buffer.resize(i & 1 ? 4 : 12);
        return x;
      }),
      q = w.map((x, k) => {
        if (k === 1) buffer.resize(2);
        return x as any;
      });
    const gone = new Uint8Array([1, 2, 3, 4]);
    let t = "";
    try {
      t = told(
        gone.map((x, k) => {
          if (k === 1) structuredClone(gone.buffer, { transfer: [gone.buffer] });
          return x as any;
        }),
      );
    } catch (e) {
      t = (e as Error).message;
    }
    if (i < 4) s += told(r) + told(q) + t + gone.length;
  }
  return s;
}
function thrown(n: number) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    try {
      s += bytes.map((x, k) => {
        if (k === i % 11) throw k;
        return x;
      }).length;
    } catch (e) {
      s += (e as number) * 3;
    }
    try {
      s += ints.map(x => Symbol() as any).length;
    } catch (e) {
      s += 1000;
    }
    try {
      s += Number(big.map(x => 5 as any)[0]);
    } catch (e) {
      s += 10;
    }
  }
  return s;
}
class Heir extends Uint8Array {
  get tag() {
    return 1;
  }
}
class Other extends Uint8Array {
  static get [Symbol.species]() {
    return Float32Array;
  }
}
function heirs(n: number) {
  let s = "";
  for (let i = 0; i < n; i++)
    s = told(Heir.of(1, 2).map(x => x + 1)) + told(Other.of(1, 2).map(x => x + 0.5)) + told(Array.from(Heir.of(3)));
  return s;
}
for (let round = 0; round < 2; round++)
  for (const f of [ofBytes, ofInts, ofFloats, ofBigs, strange, unknown, listed, lists, under, thrown, heirs])
    say(f.name, () => [f(40), kept]);
say("gone", () => {
  const v = new Uint8Array(4);
  structuredClone(v.buffer, { transfer: [v.buffer] });
  return v.map(x => x);
});
say("gone listed", () => {
  const v = new Uint8Array(4);
  structuredClone(v.buffer, { transfer: [v.buffer] });
  return Array.from(v);
});
say("no function", () => bytes.map(5 as any));
say("none", () => (bytes.map as any)());
say("no view", () => bytes.map.call([1] as any, x => x));
say("from null", () => Array.from(null as any));
say("from no function", () => Array.from(bytes, 5 as any));
say("from mapped", () => Array.from(bytes, x => x * 2));
say("from undefined", () => (Array.from as any)(bytes, undefined));
say("from with this", () => (Array.from as any).call(Object, bytes) instanceof Object);
say("from heir", () => class L extends Array<number> {}.from(bytes).constructor.name);
say("own constructor", () => {
  const v: any = new Uint8Array([1, 2]);
  v.constructor = { [Symbol.species]: Int16Array };
  let r = "";
  for (let i = 0; i < 20; i++) r = told(v.map((x: number) => x - 5));
  return r;
});
for (const line of out) console.log(line);
export {};
