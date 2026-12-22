export interface T {
  a?: number;
  b: number;
  c?: string;
  d?: number;
}
interface Wide {
  f01?: number;
  f02?: number;
  f03?: number;
  f04?: number;
  f05?: number;
  f06?: number;
  f07?: number;
  f08?: number;
  f09?: number;
  f10?: number;
  f11?: number;
  f12?: number;
  f13?: number;
  f14?: number;
  f15?: number;
  f16?: number;
  f17?: number;
  f18?: number;
  f19?: number;
  f20?: number;
}
interface Holder {
  id: number;
  inner: T;
  list: T[];
  at?: Date;
  re?: RegExp;
}
class P {
  constructor(
    public x: number,
    public y?: number,
  ) {}
}
class Q extends P {
  z = 1;
}
class R {
  #hidden = 1;
  constructor(public x: number) {}
  get twice() {
    return this.x * 2 + this.#hidden;
  }
}
function hide(value: unknown): any {
  return value;
}
const plain = (...entries: [string | symbol, unknown][]): any => {
  const o = JSON.parse("{}");
  for (const [k, v] of entries) o[k] = v;
  return o;
};
const withPrototype = <V extends object>(value: V, prototype: object | null): V =>
  Object.setPrototypeOf(value, prototype);
const withExtra = (value: T, key: string | symbol, extra: unknown): T => {
  hide(value)[key] = extra;
  return value;
};
const wide = (order: number[], undefinedAt: number[] = []): Wide => {
  const w: Wide = {};
  for (const i of order) hide(w)["f" + String(i).padStart(2, "0")] = undefinedAt.includes(i) ? undefined : i;
  return w;
};
const upTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
const cycle = (): { self?: unknown; v: number } => {
  const x: { self?: unknown; v: number } = { v: 1 };
  x.self = x;
  return x;
};
export const cases: [string, () => unknown, () => unknown][] = [
  ["typed | typed: the same", () => ({ b: 1 }) as T, () => ({ b: 1 }) as T],
  ["typed | typed: undefined first", () => ({ a: undefined, b: 1 }) as T, () => ({ b: 1 }) as T],
  ["typed | typed: undefined in the middle", () => ({ b: 1, c: undefined, d: 2 }) as T, () => ({ b: 1, d: 2 }) as T],
  ["typed | typed: undefined last", () => ({ b: 1, d: undefined }) as T, () => ({ b: 1 }) as T],
  ["typed | typed: undefined first and last", () => ({ a: undefined, b: 1, d: undefined }) as T, () => ({ b: 1 }) as T],
  [
    "typed | typed: undefined under other names",
    () => ({ a: undefined, b: 1 }) as T,
    () => ({ b: 1, d: undefined }) as T,
  ],
  ["typed | typed: undefined against a value", () => ({ a: undefined, b: 1 }) as T, () => ({ a: 1, b: 1 }) as T],
  [
    "typed | typed: every field undefined but one",
    () => ({ a: undefined, b: 1, c: undefined, d: undefined }) as T,
    () => ({ b: 1 }) as T,
  ],
  [
    "typed | typed: orders differ",
    () => {
      const x: T = { b: 1 };
      x.a = 1;
      x.c = "c";
      return x;
    },
    () => {
      const x: T = { b: 1 };
      x.c = "c";
      x.a = 1;
      return x;
    },
  ],
  ["typed | typed: one more", () => ({ a: 1, b: 1 }) as T, () => ({ b: 1 }) as T],
  ["typed | typed: values differ", () => ({ a: 1, b: 1 }) as T, () => ({ a: 2, b: 1 }) as T],
  [
    "typed | typed: set, then deleted",
    () => {
      const x: T = { a: 1, b: 1 };
      delete x.a;
      return x;
    },
    () => ({ b: 1 }) as T,
  ],
  [
    "typed | typed: other types with the same names",
    () => ({ b: 1, c: "c" }) as T,
    () => ({ b: 1, c: "c" }) as { b: number; c: string },
  ],
  ["typed | plain: the same", () => ({ a: 1, b: 1 }) as T, () => plain(["a", 1], ["b", 1])],
  ["typed | plain: orders differ", () => ({ a: 1, b: 1 }) as T, () => plain(["b", 1], ["a", 1])],
  ["typed | plain: undefined first in the typed one", () => ({ a: undefined, b: 1 }) as T, () => plain(["b", 1])],
  [
    "typed | plain: undefined in the middle of the typed one",
    () => ({ b: 1, c: undefined, d: 2 }) as T,
    () => plain(["b", 1], ["d", 2]),
  ],
  ["typed | plain: undefined last in the typed one", () => ({ b: 1, d: undefined }) as T, () => plain(["b", 1])],
  ["typed | plain: undefined first in the plain one", () => ({ b: 1 }) as T, () => plain(["a", undefined], ["b", 1])],
  [
    "typed | plain: undefined in the middle of the plain one",
    () => ({ b: 1, d: 2 }) as T,
    () => plain(["b", 1], ["c", undefined], ["d", 2]),
  ],
  ["typed | plain: undefined last in the plain one", () => ({ b: 1 }) as T, () => plain(["b", 1], ["zz", undefined])],
  ["typed | plain: one more in the plain one", () => ({ b: 1 }) as T, () => plain(["b", 1], ["zz", 1])],
  [
    "typed | plain: a non-enumerable name in the plain one",
    () => ({ a: 1, b: 1 }) as T,
    () => Object.defineProperty(plain(["b", 1]), "a", { value: 1, enumerable: false }),
  ],
  [
    "typed | plain: a non-enumerable name with another value, next to undefined",
    () => ({ a: 1, b: 1 }) as T,
    () => Object.defineProperty(plain(["b", 1], ["zz", undefined]), "a", { value: 2, enumerable: false }),
  ],
  [
    "typed | plain: undefined against a non-enumerable name",
    () => ({ a: undefined, b: 1 }) as T,
    () => Object.defineProperty(plain(["b", 1]), "a", { value: 1, enumerable: false }),
  ],
  [
    "typed | plain: undefined on both sides, in another order",
    () => ({ a: undefined, b: 1 }) as T,
    () => plain(["b", 1], ["a", undefined]),
  ],
  [
    "typed | plain: undefined on both sides, and one more in the plain one",
    () => ({ a: undefined, b: 1 }) as T,
    () => plain(["b", 1], ["a", undefined], ["zz", 1]),
  ],
  [
    "typed | plain: an own __proto__ in the plain one",
    () => ({ a: 1, b: 1 }) as T,
    () => JSON.parse('{"b":1,"__proto__":{}}'),
  ],
  [
    "typed | typed: an own __proto__ in both, and one inherits what the other has",
    () => Object.setPrototypeOf({ ["__proto__"]: 1 }, { b: 1 }),
    () => ({ ["__proto__"]: 1, b: 1 }),
  ],
  [
    "typed | plain: a non-enumerable __proto__ in the typed one, which inherits what the plain one has",
    () => Object.setPrototypeOf(Object.defineProperty({ b: 1 } as T, "__proto__", { value: 1 }), { a: 1 }),
    () => plain(["b", 1], ["a", 1]),
  ],
  [
    "typed | plain: a non-enumerable name nobody else has",
    () => ({ b: 1 }) as T,
    () => Object.defineProperty(plain(["b", 1]), "zz", { value: 1, enumerable: false }),
  ],
  [
    "typed | plain: an accessor in the plain one",
    () => ({ a: 1, b: 1 }) as T,
    () => Object.defineProperty(plain(["b", 1]), "a", { get: () => 1, enumerable: true }),
  ],
  ["typed | plain: a symbol key in the plain one", () => ({ b: 1 }) as T, () => plain(["b", 1], [Symbol.for("s"), 1])],
  [
    "typed | plain: a symbol key that is undefined",
    () => ({ b: 1 }) as T,
    () => plain(["b", 1], [Symbol.for("s"), undefined]),
  ],
  ["typed | plain: an index key in the plain one", () => ({ b: 1 }) as T, () => plain(["b", 1], ["0", 1])],
  [
    "inherited: one side has an enumerable name above it",
    () => withPrototype({ b: 1 } as T, plain(["zz", 1])),
    () => ({ b: 1 }) as T,
  ],
  [
    "inherited: both have it",
    () => withPrototype({ b: 1 } as T, plain(["zz", 1])),
    () => withPrototype({ b: 1 } as T, plain(["zz", 1])),
  ],
  [
    "inherited: both, with other values",
    () => withPrototype({ b: 1 } as T, plain(["zz", 1])),
    () => withPrototype({ b: 1 } as T, plain(["zz", 2])),
  ],
  [
    "inherited: what one inherits the other owns",
    () => withPrototype({ b: 1 } as T, plain(["a", 1])),
    () => ({ a: 1, b: 1 }) as T,
  ],
  ["inherited: against a plain object", () => withPrototype({ b: 1 } as T, plain(["zz", 1])), () => plain(["b", 1])],
  [
    "inherited: a plain object inherits, the typed one does not",
    () => ({ b: 1 }) as T,
    () => withPrototype(plain(["b", 1]), plain(["zz", 1])),
  ],
  ["inherited: a null prototype", () => withPrototype({ b: 1 } as T, null), () => ({ b: 1 }) as T],
  ["extras: the same extra on both", () => withExtra({ b: 1 }, "zz", 1), () => withExtra({ b: 1 }, "zz", 1)],
  ["extras: on one side", () => withExtra({ b: 1 }, "zz", 1), () => ({ b: 1 }) as T],
  ["extras: undefined, on one side", () => withExtra({ b: 1 }, "zz", undefined), () => ({ b: 1 }) as T],
  ["extras: against a plain object that has it", () => withExtra({ b: 1 }, "zz", 1), () => plain(["b", 1], ["zz", 1])],
  ["extras: a symbol", () => withExtra({ b: 1 }, Symbol.for("s"), 1), () => ({ b: 1 }) as T],
  [
    "extras: a symbol on both",
    () => withExtra({ b: 1 }, Symbol.for("s"), 1),
    () => withExtra({ b: 1 }, Symbol.for("s"), 1),
  ],
  [
    "extras: with undefined first among the fields",
    () => withExtra({ a: undefined, b: 1 }, "zz", 1),
    () => withExtra({ b: 1 }, "zz", 1),
  ],
  [
    "arrays of typed objects",
    () => [{ b: 1 } as T, { a: undefined, b: 2 } as T],
    () => [{ b: 1, d: undefined } as T, { b: 2 } as T],
  ],
  ["arrays: typed against plain elements", () => [{ a: undefined, b: 1 } as T], () => [plain(["b", 1])]],
  ["arrays: other lengths", () => [{ b: 1 } as T], () => [{ b: 1 } as T, { b: 1 } as T]],
  [
    "nested",
    () => ({ id: 1, inner: { a: undefined, b: 1 }, list: [{ b: 1, d: undefined }] }) as Holder,
    () => ({ id: 1, inner: { b: 1 }, list: [{ b: 1 }] }) as Holder,
  ],
  [
    "nested, against plain",
    () => ({ id: 1, inner: { a: undefined, b: 1 }, list: [{ b: 1 }] }) as Holder,
    () => plain(["id", 1], ["inner", plain(["b", 1])], ["list", [plain(["b", 1])]]),
  ],
  [
    "nested: a Date and a RegExp",
    () => ({ id: 1, inner: { b: 1 }, list: [], at: new Date(5), re: /x/g }) as Holder,
    () => ({ id: 1, inner: { b: 1 }, list: [], at: new Date(5), re: /x/g }) as Holder,
  ],
  [
    "nested: another Date",
    () => ({ id: 1, inner: { b: 1 }, list: [], at: new Date(5) }) as Holder,
    () => ({ id: 1, inner: { b: 1 }, list: [], at: new Date(6) }) as Holder,
  ],
  ["Map values", () => new Map([["k", { a: undefined, b: 1 } as T]]), () => new Map([["k", { b: 1 } as T]])],
  ["Map keys", () => new Map([[{ a: undefined, b: 1 } as T, 1]]), () => new Map([[{ b: 1 } as T, 1]])],
  [
    "Map values, typed against plain",
    () => new Map([["k", { b: 1 } as T]]),
    () => new Map([["k", plain(["a", undefined], ["b", 1])]]),
  ],
  ["Set members", () => new Set([{ a: undefined, b: 1 } as T]), () => new Set([{ b: 1 } as T])],
  [
    "Set members, the same",
    () => new Set([{ b: 1 } as T, { b: 2 } as T]),
    () => new Set([{ b: 2 } as T, { b: 1 } as T]),
  ],
  ["Set members, typed against plain", () => new Set([{ b: 1 } as T]), () => new Set([plain(["b", 1])])],
  ["instances: the same", () => new P(1, 2), () => new P(1, 2)],
  ["instances: undefined against absent", () => new P(1, undefined), () => new P(1)],
  ["instances: a class and its heir", () => new P(1), () => new Q(1)],
  ["instances: against a record", () => new P(1, 2), () => ({ x: 1, y: 2 }) as { x: number; y: number }],
  ["instances: against a plain object", () => new P(1, 2), () => plain(["x", 1], ["y", 2])],
  ["instances: a private field and an accessor", () => new R(1), () => new R(1)],
  ["empty | empty", () => ({}) as { o?: number }, () => ({}) as { o?: number }],
  ["empty | only undefined", () => ({}) as { o?: number }, () => ({ o: undefined }) as { o?: number }],
  ["empty | plain empty", () => ({}) as { o?: number }, () => plain()],
  ["empty | an array", () => ({}) as { o?: number }, () => []],
  ["NaN", () => ({ b: NaN }) as T, () => ({ b: NaN }) as T],
  ["0 | -0", () => ({ b: 0 }) as T, () => ({ b: -0 }) as T],
  ["1 | 1.5", () => ({ b: 1 }) as T, () => ({ b: 1.5 }) as T],
  ["null | undefined in a field", () => ({ v: null }) as { v: unknown }, () => ({ v: undefined }) as { v: unknown }],
  ["frozen | not", () => Object.freeze({ a: undefined, b: 1 } as T), () => ({ b: 1 }) as T],
  ["sealed | closed", () => Object.seal({ b: 1 } as T), () => Object.preventExtensions({ b: 1 } as T)],
  ["cycles", cycle, cycle],
  [
    "cycles, typed against plain",
    cycle,
    () => {
      const x = plain(["v", 1]);
      x.self = x;
      return x;
    },
  ],
  ["twenty fields, the same order", () => wide(upTo(20)), () => wide(upTo(20))],
  ["twenty fields, the other way round", () => wide(upTo(20)), () => wide(upTo(20).reverse())],
  [
    "twenty fields, some undefined on one side",
    () => wide(upTo(20), [1, 10, 20]),
    () => wide(upTo(20).filter(i => ![1, 10, 20].includes(i))),
  ],
  [
    "twenty fields, one differs",
    () => wide(upTo(20)),
    () => {
      const w = wide(upTo(20));
      w.f13 = -1;
      return w;
    },
  ],
  [
    "one object on both sides",
    (() => {
      const x: T = { a: undefined, b: 1 };
      return () => x;
    })(),
    (() => {
      const x: T = { a: undefined, b: 1 };
      return () => x;
    })(),
  ],
];
