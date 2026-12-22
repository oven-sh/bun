// splice of one and of several elements, with and without an item, at every place of lists of every kind and of many lengths, known and unknown to the loop.
const told = (v: unknown): string =>
  v === undefined
    ? "u"
    : Object.is(v, -0)
      ? "-0"
      : Array.isArray(v)
        ? "[" + Array.from({ length: v.length }, (_, i) => (i in v ? told(v[i]) : "_")).join() + "]"
        : typeof v === "object" && v
          ? "{}"
          : typeof v === "string"
            ? JSON.stringify(v)
            : String(v);
const out: string[] = [];
let mixed = 7;
const note = (s: string) => {
  for (let i = 0; i < s.length; i++) mixed = (Math.imul(mixed, 31) + s.charCodeAt(i)) | 0;
};
const makers: Record<string, (n: number) => any[]> = {
  ints: n => Array.from({ length: n }, (_, i) => i * 3),
  doubles: n => Array.from({ length: n }, (_, i) => i + 0.5),
  texts: n => Array.from({ length: n }, (_, i) => "t" + i),
  objects: n => Array.from({ length: n }, (_, i) => ({ i })),
  mixed: n => Array.from({ length: n }, (_, i) => [i, "m" + i, null, i / 4, undefined][i % 5]),
  holes: n => {
    const l: any[] = [];
    for (let i = 0; i < n; i++) if (i % 3) l[i] = i;
    l.length = n;
    return l;
  },
  holesOfDoubles: n => {
    const l: any[] = [0.5];
    for (let i = 0; i < n; i++) if (i % 4) l[i] = i + 0.25;
    l.length = n;
    return l;
  },
};
const removeUnknown = (l: any, at: any, count: any) => l.splice(at, count),
  insertUnknown = (l: any, at: any, count: any, item: any) => l.splice(at, count, item);
for (const kind of Object.keys(makers))
  for (const n of [0, 1, 2, 3, 4, 5, 8, 9, 17, 40])
    for (let at = -2; at <= Math.min(n + 1, 12); at++)
      for (const count of [0, 1, 2, 3, 5, 100, -1]) {
        const a = makers[kind](n),
          b = makers[kind](n),
          c = makers[kind](n),
          d = makers[kind](n);
        note(told(removeUnknown(a, at, count)) + told(a) + a.length);
        note(told(b.splice(at, count)) + told(b));
        for (const item of [5, 1.5, "s"]) {
          note(told(insertUnknown(c, at, count, item)) + told(c));
          note(told(d.splice(at, count, item)) + told(d));
        }
        a.push(1);
        b.push("x");
        c.push(0.5);
        d.push(null);
        note(told(a) + told(b) + told(c) + told(d));
      }
out.push("every place " + mixed);
for (const n of [30, 33, 34, 63, 64, 100, 255, 256, 257, 258, 300, 700])
  for (const at of [0, 1, 2, 3, n >> 1, n - 5, n - 2, n - 1, n])
    for (const kind of ["ints", "texts", "doubles", "objects"]) {
      const a = makers[kind](n),
        b = makers[kind](n),
        c = makers[kind](n);
      a.length = n + 4;
      a.length = n;
      note(told(insertUnknown(a, at, 0, 9)) + told(a));
      note(told(removeUnknown(b, at, 1)) + told(b));
      note(told(c.splice(at, 7)) + told(c));
      note(told(c.splice(at, 0, "z")) + told(c));
    }
out.push("long " + mixed);
function queue(n: number) {
  const t: number[] = [];
  let s = 0;
  for (let i = 0; i < n; i++) {
    t.push(i);
    if (t.length > 20) {
      const r = t.splice(0, 8);
      s += r[7] + r.length;
      r.push(0.5);
    }
    if (i % 50 === 49) t.splice(1, 3);
    if (i % 90 === 89) t.splice(2, 0, -i);
    if (i % 110 === 109) t.splice(0, t.length);
  }
  return s + " " + told(t);
}
function sorted(n: number) {
  const t: number[] = [];
  for (let i = 0; i < n; i++) {
    const v = (i * 7919) % 1009;
    let k = 0;
    while (k < t.length && t[k] < v) k++;
    t.splice(k, 0, v);
    if (t.length > 120) t.splice(i % 100, 1);
  }
  return t.length + " " + t.slice(0, 5) + " " + t[60];
}
function objects(n: number) {
  const t: { i: number }[] = [];
  let s = 0;
  for (let i = 0; i < n; i++) {
    t.splice(i % (t.length + 1), 0, { i });
    if (t.length > 60) for (const o of t.splice(5, 30)) s += o.i;
  }
  return s + " " + t.length;
}
function changing(n: number) {
  const t: any[] = [1, 2, 3, 4, 5, 6];
  let s = "";
  for (let i = 0; i < n; i++) {
    if (i === 4) t[1] = 0.5;
    if (i === 8) t[2] = "x";
    if (i === 12) delete t[3];
    if (i === 16) t[30] = 1;
    if (i === 20) t.length = 3;
    s = told(t.splice(i % 4, 2)) + told(t.splice(1, 0, i)) + told(t);
    if (i < 24) out.push(s);
    t.push(i, i + 1);
  }
  return s;
}
function odd() {
  const r: string[] = [];
  const say = (f: () => unknown) => {
    try {
      r.push(told(f()));
    } catch (e) {
      r.push((e as Error).constructor.name + ":" + (e as Error).message);
    }
  };
  for (let i = 0; i < 20; i++) {
    r.length = 0;
    say(() => (Object.freeze([1, 2, 3]) as any).splice(0, 2));
    say(() => (Object.seal([1, 2, 3]) as any).splice(0, 2));
    say(() => (Object.freeze([]) as any).splice(0, 2));
    say(() => [1, 2, 3].splice(NaN, 2));
    say(() => [1, 2, 3].splice(1.9, 1.9));
    say(() => [1, 2, 3].splice("1" as any, "2" as any));
    say(() => [1, 2, 3].splice(1));
    say(() => ([1, 2, 3] as any).splice());
    say(() => [1, 2, 3].splice(-Infinity, Infinity));
    say(() => {
      class L extends Array<number> {}
      const l = L.of(1, 2, 3) as any,
        q = l.splice(0, 2);
      return q.constructor.name + told(q) + told(l);
    });
    say(() => {
      const l: any = [1, 2, 3];
      l.constructor = {
        [Symbol.species]: function (k: number) {
          return { k };
        },
      };
      return told(Object.keys(l.splice(0, 2))) + told(l);
    });
    say(() => Array.prototype.splice.call({ length: 3, 0: "a", 1: "b", 2: "c" } as any, 0, 2));
    say(() => {
      const l = [1, 2, 3, 4];
      Object.defineProperty(l, 1, {
        get() {
          return "g";
        },
        configurable: true,
      });
      return told(l.splice(0, 2)) + told(l);
    });
    say(() => {
      const l: any = [1, 2, 3, 4];
      Object.defineProperty(l, "length", { writable: false });
      return l.splice(0, 2);
    });
    say(() => {
      const l: any = [, 2, , 4];
      Object.setPrototypeOf(l, { __proto__: Array.prototype, 0: "p", 2: "q" });
      return told(l.splice(0, 3)) + told(l);
    });
  }
  return r.join(" ");
}
for (let round = 0; round < 2; round++) out.push(queue(700), sorted(500), objects(300), changing(40), odd());
for (const line of out) console.log(line);
export {};
