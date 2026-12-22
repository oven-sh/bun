// Pushes of two to eighteen values at a time, in loops and outside, onto arrays of every kind of storage, with and without room.
const out: string[] = [];
const show = (name: string, f: () => unknown) => {
  let r: unknown;
  try {
    r = f();
  } catch (e: any) {
    r = e.constructor.name + ": " + e.message;
  }
  out.push(name + " " + String(r));
};
const text = (list: readonly unknown[]) =>
  list.length +
  "[" +
  Array.from({ length: list.length }, (_, i) =>
    i in list
      ? Object.is(list[i], -0)
        ? "-0"
        : typeof list[i] === "symbol"
          ? "symbol"
          : typeof list[i] === "object" && list[i]
            ? "{}"
            : typeof list[i] + " " + String(list[i])
      : "hole",
  ).join(",") +
  "]";
const values: any[] = [
  1,
  -1,
  2 ** 31,
  -(2 ** 31),
  2 ** 32,
  2 ** 53,
  0.5,
  -0,
  0,
  NaN,
  Infinity,
  -Infinity,
  undefined,
  null,
  true,
  "",
  "text",
  "a" + "b".repeat(1 + out.length),
  10n,
  Symbol.iterator,
  { x: 1 },
  [1],
];
function ints(n: number) {
  const t: number[] = [];
  let last = 0;
  for (let i = 0; i < n; i++) last = t.push(i, i + 1);
  for (let i = 0; i < n; i++) t.push(i, 2 * i, 3 * i, i ^ 5, i & 3, i | 8);
  return text(t) + last;
}
function doubles(n: number) {
  const t: number[] = [];
  for (let i = 0; i < n; i++) t.push(i * 0.5, 0.25, i / 3);
  for (let i = 0; i < n; i++) t.push(i, i + 0.5, NaN, -0);
  return text(t);
}
function mixed(n: number) {
  const t: number[] = [1, 2, 3];
  for (let i = 0; i < n; i++) t.push(i, i === 3 ? 0.5 : i, i === 5 ? NaN : i, i === 6 ? 2 ** 40 : i);
  return text(t);
}
function texts(n: number) {
  const t: string[] = [];
  for (let i = 0; i < n; i++) t.push("a" + i, "x");
  for (let i = 0; i < n; i++) t.push("b", String(i), "c" + i, "d", "e");
  return text(t);
}
function objects(n: number) {
  const t: object[] = [];
  for (let i = 0; i < n; i++) t.push({ i }, [i]);
  return text(t) + (t[2] as any).i;
}
function anything(n: number, list: any[]) {
  for (let i = 0; i < n; i++) list.push(values[i % values.length], values[(i * 7) % values.length], i);
  return text(list);
}
function unknown(n: number, list: any) {
  let r;
  for (let i = 0; i < n; i++) r = list.push(i, i + 1, "z");
  return String(r);
}
function many(n: number) {
  const t: number[] = [];
  for (let i = 0; i < n; i++) {
    t.push(1, 2, 3, 4, 5, 6, 7, i);
    t.push(1, 2, 3, 4, 5, 6, 7, 8, i);
    t.push();
    t.push(i);
  }
  return text(t);
}
function ten(n: number) {
  const t: number[] = [];
  let k = 0,
    last = 0;
  for (let i = 0; i < n; i++, k += 4) last = t.push(k, k + 1, k + 1, k + 2, k + 2, k + 3, k + 3, k, k, k + 3);
  return text(t) + last;
}
function sixteen(n: number, list: any[]) {
  for (let i = 0; i < n; i++) {
    const v = (k: number) => values[(i + k) % values.length];
    list.push(v(0), v(1), v(2), v(3), v(4), v(5), v(6), v(7), v(8), v(9), v(10), v(11), v(12), v(13), v(14), v(15));
    list.push(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17);
    list.push(0.5, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, i, 16, 17, 18);
  }
  return text(list);
}
function literals(n: number) {
  const r: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = [1, 2, 3];
    t.push(i, 4);
    r.push(t.length, t[3], t[4]);
  }
  return text(r);
}
function results(n: number) {
  const t: number[] = [5];
  let sum = 0;
  for (let i = 0; i < n; i++) {
    if (t.push(i, i) > 10) t.length = 2;
    sum += t.push(1, 2) * t.length;
  }
  return sum + text(t);
}
function order(n: number) {
  const t: string[] = [];
  const log: string[] = [];
  const say = (s: string) => {
    log.push(s);
    return s;
  };
  for (let i = 0; i < n; i++) t.push(say("a" + i), say("b" + t.length), ((t.length = i), say("c")));
  return text(t) + log.join();
}
function itself(n: number) {
  const t: any[] = [];
  for (let i = 0; i < n; i++) t.push(t.length, t.push(i, i), t);
  return t.length + " " + t.filter(x => x === t).length;
}
function fields(n: number) {
  const o = { list: [] as number[], more: [0.5] };
  for (let i = 0; i < n; i++) {
    o.list.push(i, o.more.length);
    o.more.push(i, i + 0.5);
  }
  return text(o.list) + text(o.more);
}
function nested(n: number) {
  const r: number[][] = [];
  for (let i = 0; i < n; i++) {
    r.push([], [i]);
    for (let k = 0; k < i; k++) {
      r[i].push(k, i);
      r[r.length - 1].push(k, k * 0.5);
    }
  }
  return r.map(text).join(";");
}
for (const n of [0, 1, 2, 3, 5, 8, 13, 40])
  for (const f of [ints, doubles, mixed, texts, objects, many, ten, literals, results, order, itself, fields, nested])
    show(f.name + n, () => f(n));
const lists: [string, () => any][] = [
  ["empty", () => []],
  ["ints", () => [1, 2]],
  ["doubles", () => [0.5, 1.5]],
  ["texts", () => ["a"]],
  ["objects", () => [{}]],
  ["holes", () => [1, , 3]],
  ["hole of doubles", () => [0.5, , 1.5]],
  ["new Array(5)", () => new Array(5)],
  ["new Array(3).fill(0)", () => new Array(3).fill(0)],
  [
    "long",
    () => {
      const t: any[] = [];
      t.length = 100;
      return t;
    },
  ],
  [
    "sparse",
    () => {
      const t: any[] = [];
      t[100000] = 1;
      return t;
    },
  ],
  [
    "named",
    () => {
      const t: any = [1];
      t.name = "n";
      return t;
    },
  ],
  [
    "accessor",
    () => {
      const t: any = [1];
      Object.defineProperty(t, 0, {
        get() {
          return 7;
        },
        configurable: true,
      });
      return t;
    },
  ],
  ["frozen", () => Object.freeze([1])],
  ["sealed", () => Object.seal([1])],
  ["not extensible", () => Object.preventExtensions([1])],
  ["length is fixed", () => Object.defineProperty([1, 2], "length", { writable: false })],
  ["heir", () => new (class List extends Array {})()],
  [
    "heir with push",
    () =>
      new (class List extends Array {
        push(...v: any[]) {
          return super.push(v.length, ...v);
        }
      })(),
  ],
  [
    "heir with setter",
    () => {
      class List extends Array {
        set 2(v: any) {
          out.push("set 2");
        }
      }
      return new List();
    },
  ],
  [
    "proxy",
    () =>
      new Proxy([1] as any[], {
        set(t, k, v) {
          out.push("proxy " + String(k));
          (t as any)[k] = v;
          return true;
        },
      }),
  ],
  ["array-like", () => ({ length: 2, push: Array.prototype.push })],
  [
    "own push",
    () => {
      const t: any = [];
      t.push = function (...v: any[]) {
        return "own " + v.length;
      };
      return t;
    },
  ],
  [
    "near the end",
    () => {
      const t: any[] = [];
      t.length = 2 ** 32 - 2;
      return t;
    },
  ],
];
for (const [name, make] of lists) {
  show("unknown " + name, () => {
    const t = make();
    let r;
    try {
      r = unknown(7, t);
    } catch (e: any) {
      r = e.constructor.name + ": " + e.message;
    }
    return r + " " + (t.length < 200 ? text(t) : t.length + " " + Object.keys(t).join());
  });
  if (!["proxy", "array-like", "near the end"].includes(name))
    show("typed " + name, () => {
      const t = make();
      let r;
      try {
        r = anything(9, t);
      } catch (e: any) {
        r = e.constructor.name + ": " + e.message;
      }
      return r + " " + t.length;
    });
}
for (let i = 0; i < values.length; i++)
  show("value " + i, () => {
    const r: string[] = [];
    for (const make of [() => [] as any[], () => [1] as any[], () => [0.5] as any[], () => ["a"] as any[]]) {
      const t = make();
      for (let k = 0; k < 3; k++) t.push(values[i], values[(i + k) % values.length]);
      r.push(text(t));
    }
    return r.join(";");
  });
for (const [name, make] of lists)
  if (!["proxy", "array-like", "near the end"].includes(name))
    show("sixteen " + name, () => {
      const t = make();
      let r;
      try {
        r = sixteen(5, t);
      } catch (e: any) {
        r = e.constructor.name + ": " + e.message;
      }
      return r + " " + t.length;
    });
show("collected", () => {
  const all: any[][] = [];
  for (let i = 0; i < 300; i++) {
    const t: any[] = [];
    for (let k = 0; k < 20; k++) t.push({ k }, "t" + k + i, [k]);
    all.push(t);
    if (i % 100 === 99 && typeof Bun === "object") Bun.gc(true);
  }
  return all.every((t, i) => t.length === 60 && t[58] === "t19" + i && t[57].k === 19 && t[59][0] === 19);
});
for (const line of out) console.log(line);
