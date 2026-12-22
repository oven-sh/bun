import { test, expect, mock, spyOn, describe, beforeEach, afterAll, jest } from "bun:test";
import * as l from "./lib2";
import { Store, Temp, Matrix } from "./lib2";
import * as mocked from "./mocked";
import { viaImport } from "./uses-mocked";

test("01 emitter subclass", () => {
  const s = new Store<number>();
  const seen: number[] = [];
  s.on("add", v => seen.push(v));
  s.add(1).add(2);
  expect(seen).toEqual([1, 2]);
  expect(s.size).toBe(2);
  expect([...s]).toEqual([1, 2]);
  class S2 extends Store<string> {
    add(v: string) {
      return super.add(v + "!");
    }
  }
  expect(new S2().add("a").items).toEqual(["a!"]);
});
test("02 node path", () => expect(l.join("a", "..", "b")).toBe("b"));
test("03 static private", () => {
  expect(Temp.next()).toBe(11);
  expect(Temp.n).toBe(11);
  expect(Temp.isTemp(new Temp())).toBe(true);
  expect(Temp.isTemp({})).toBe(false);
  class T2 extends Temp {}
  expect(Temp.isTemp(new T2())).toBe(true);
});
test("04 frozen", () => {
  expect(Object.isFrozen(l.frozen)).toBe(true);
  expect(() => {
    (l.frozen as any).a = 2;
  }).toThrow();
  expect({ ...l.frozen }).toEqual({ a: 1, nested: { b: 2 } });
});
test("05 defaults", () => {
  expect(l.withDefaults()).toBe(3);
  expect(l.withDefaults({ a: 5 })).toBe(7);
  expect(l.withDefaults({ b: { c: 0 } })).toBe(1);
});
test("06 visit", () => {
  const k: string[] = [];
  l.visit({ a: 1, b: { c: 2, d: [3] } }, x => k.push(x));
  expect(k).toEqual(["a", "b", "c", "d", "0"]);
});
test("07 memo compose curry", () => {
  let n = 0;
  const m = l.memo((a: number) => {
    n++;
    return a * 2;
  });
  m(1);
  m(1);
  expect(n).toBe(1);
  expect(
    l.compose(
      (x: number) => x + 1,
      (x: number) => x * 2,
    )(3),
  ).toBe(7);
  expect(l.curry((a: number, b: number, c: number) => a + b + c)(1)(2)(3)).toBe(6);
});
test("08 retry", async () => {
  let n = 0;
  expect(
    await l.retry(async () => {
      if (++n < 3) throw new Error("no");
      return n;
    }, 5),
  ).toBe(3);
  await expect(
    l.retry(async () => {
      throw new Error("always");
    }, 2),
  ).rejects.toThrow("always");
});
test("09 promise combinators", async () => {
  expect(await l.all([async () => 1, async () => 2])).toEqual([1, 2]);
  expect(
    await l.settle([
      async () => 1,
      async () => {
        throw 1;
      },
    ]),
  ).toEqual(["fulfilled", "rejected"]);
  expect(await l.thenable(5)).toBe(5);
  expect(await Promise.race([l.all([]), new Promise(() => {})])).toEqual([]);
});
test("10 merge pick", () => {
  expect(l.deepMerge({ a: { b: 1, c: 2 } }, { a: { c: 3 }, d: 4 })).toEqual({ a: { b: 1, c: 3 }, d: 4 });
  expect(l.pick({ a: 1, b: 2, c: 3 }, "a", "c")).toEqual({ a: 1, c: 3 });
});
test("11 args", () => {
  expect(l.countArgs()).toBe(0);
  expect(l.countArgs(1, undefined, 3)).toBe(2);
  expect(l.swap([1, "b"])).toEqual(["b", 1]);
  expect(l.spreadCall((...a: any[]) => a.length, [1, 2, 3])).toBe(6);
});
test("12 labels", () => {
  class Mine {}
  expect([{}, [], null, new Mine(), Object.create(null), 1, "s", () => 1, new Store()].map(l.label)).toEqual([
    "Object",
    "array",
    "null",
    "Mine",
    "bare",
    "number",
    "string",
    "function",
    "Store",
  ]);
});
test("13 toJSON", () => {
  expect(
    l.toJSONUser({
      toJSON() {
        return "custom";
      },
    }),
  ).toBe('{"wrapped":"custom"}');
  class D {
    toJSON() {
      return { d: 1 };
    }
  }
  expect(l.toJSONUser(new D())).toBe('{"wrapped":{"d":1}}');
  expect(l.reviver('{"a":1,"b":{"c":2}}', (k, v) => (typeof v === "number" ? v + 1 : v))).toEqual({
    a: 2,
    b: { c: 3 },
  });
  expect(l.replacer({ a: 1, b: "x" }, (k, v) => (k === "b" ? undefined : v))).toBe('{"a":1}');
});
test("14 array helpers", () => {
  const a = [
    { id: 2, list: [1] },
    { id: 1, list: [2, 3] },
  ];
  expect(l.sortBy(a, "id").map(x => x.id)).toEqual([1, 2]);
  expect(l.flat(a)).toEqual([1, 2, 3]);
  expect(l.find(a, (x: any) => x.id === 1)).toEqual([a[1], 1, true, false, a[1]]);
  expect(l.fromIter(new Set(a))).toEqual([2, 1]);
  expect(l.fromIter("ab")).toEqual(["a", "b"]);
  expect(l.setOps(new Set([1]), new Set([1, 2]))).toBe(2);
});
test("15 accessors of mine", () => {
  let v = 1;
  const o = {
    get v() {
      return v;
    },
    set v(x) {
      v = x * 10;
    },
  };
  expect(l.getSet(o)).toBe(20);
  class A {
    #x = 1;
    get v() {
      return this.#x;
    }
    set v(n) {
      this.#x = n;
    }
  }
  expect(l.getSet(new A())).toBe(2);
});
test("16 updates", () => {
  expect(l.inc({ n: 1 })).toEqual({ n: 4 });
  expect(l.nullish({ c: 1 })).toEqual({ c: 3, a: 1, b: 2 });
  expect(l.nullish({ a: 0, b: 0, c: 0 })).toEqual({ a: 0, b: 2, c: 0 });
});
test("17 new target", () => {
  expect((l.newTarget as any)()).toBe("call");
  expect(typeof new (l.newTarget as any)()).toBe("object");
  expect(Reflect.construct(l.newTarget, [])).toBeInstanceOf(l.newTarget as any);
});
test("18 has instance species", () => {
  class Even {
    static [Symbol.hasInstance](n: any) {
      return n % 2 === 0;
    }
  }
  expect(l.instanceCheck(Even, 2)).toBe(true);
  expect((2 as any) instanceof Even).toBe(true);
  const m = Matrix.from([1, 2, 3]) as Matrix;
  expect(m.sum()).toBe(6);
  expect(l.species(m)).toBe("Matrix");
  class M2 extends Matrix {}
  expect(l.species(M2.of(1))).toBe("M2");
});
test("19 big objects", () => {
  const o = l.bigObject();
  expect(Object.keys(o).length).toBe(100);
  expect(o.k50).toBe(50);
  const mine: any = {};
  for (let i = 0; i < 100; i++) mine["m" + i] = i;
  expect(l.pick(mine, "m7")).toEqual({ m7: 7 });
  expect(l.toJSONUser(mine).length).toBeGreaterThan(500);
});
test("20 host", () => {
  process.env.CSO_TEST = "set";
  expect(l.env()).toBe("set");
  delete process.env.CSO_TEST;
  expect(l.env()).toBe("unset");
  expect(l.buffer("hi")).toBe("aGk=");
  expect(l.url("http://x/?q=1")).toBe("1");
});
test("21 lazy tdz", () => {
  const a = l.lazy.once;
  expect(l.lazy.once).toBe(a);
  expect(l.tdz()).toBe("ReferenceError");
});
test("22 stack overflow", () => {
  expect(() => l.overflow()).toThrow(RangeError);
  const f = (): number => l.spreadCall(f, []) + 1;
  expect(() => f()).toThrow(RangeError);
});
test("23 label loop", () => expect(l.labelLoop([[1, 2], [3, -1, 5], [4, 10, 1], [7]])).toBe(10));
test("24 json module", () => {
  expect(l.data).toEqual({ name: "data", list: [1, 2, 3], nested: { k: "v" } });
  expect(l.data.list.map(x => x * 2)).toEqual([2, 4, 6]);
});
test("25 commonjs", () => {
  expect(l.cjs.twice(4)).toBe(8);
  expect(l.cjs.obj).toEqual({ from: "cjs" });
  expect(new l.cjs.Klass().hi()).toBe("hi");
  expect(l.cjs.self()).toBe(l.cjs);
  expect(require("./cjs.cjs")).toBe(l.cjs);
  class K2 extends l.cjs.Klass {
    hi() {
      return super.hi() + "!";
    }
  }
  expect(new K2().hi()).toBe("hi!");
});
test("26 mock module", async () => {
  expect(viaImport()).toBe("real:1");
  mock.module("./mocked", () => ({ real: () => "fake", value: 2 }));
  expect(viaImport()).toBe("fake:2");
  expect(mocked.real()).toBe("fake");
  expect((await import("./mocked")).value).toBe(2);
});
test("27 preload", () => {
  expect((globalThis as any).preloaded).toBe(1);
  expect((globalThis as any).beforeAllRan).toBe(true);
});
test("28 query import", async () => {
  const a = await import("./mocked?one");
  const b = await import("./mocked?two");
  expect(a).not.toBe(b);
  expect(typeof a.real).toBe("function");
});
test("29 fake timers", () => {
  jest.useFakeTimers();
  let hit = 0;
  setTimeout(() => hit++, 1000);
  jest.advanceTimersByTime(1000);
  expect(hit).toBe(1);
  jest.useRealTimers();
});
test("30 spy console", () => {
  const s = spyOn(console, "log").mockImplementation(() => {});
  console.log("hidden");
  expect(s).toHaveBeenCalledWith("hidden");
  s.mockRestore();
});
describe("31 hooks", () => {
  let n = 0;
  beforeEach(() => {
    n++;
  });
  test("a", () => expect(n).toBe(1));
  test("b", () => expect(n).toBe(2));
  afterAll(() => expect(n).toBe(2));
});
test.each([
  [1, 2, 3],
  [2, 3, 5],
])("32 each %d %d", (a, b, c) => expect(l.compose((x: number) => x + b)(a)).toBe(c));
test("33 error output", () => {
  const e = new Error("outer", { cause: new TypeError("inner") });
  expect(Bun.inspect(e)).toContain("inner");
  expect(() =>
    l.visit({ a: 1 }, () => {
      throw e;
    }),
  ).toThrow(e);
});
test("34 matchers", () => {
  expect(new Store()).toBeInstanceOf(Store);
  expect(l.bigObject()).toHaveProperty("k1");
  expect(l.frozen).toMatchObject({ nested: { b: 2 } });
  expect([l.frozen]).toEqual([{ a: 1, nested: { b: 2 } }]);
  expect(l.pick({ a: 1 }, "a")).toStrictEqual({ a: 1 });
  expect(new Map([[l.frozen, 1]])).toEqual(new Map([[l.frozen, 1]]));
  expect(() => expect(l.frozen).toEqual({ a: 2 })).toThrow();
  expect(l.memo).toEqual(expect.any(Function));
  expect({ s: new Store() }).toEqual({ s: expect.any(Store) });
});
test("35 worker", async () => {
  const w = new Worker(new URL("./worker.ts", import.meta.url).href);
  const got = await new Promise(res => {
    w.onmessage = e => res(e.data);
    w.postMessage(20);
  });
  w.terminate();
  expect(got).toBe(41);
});
