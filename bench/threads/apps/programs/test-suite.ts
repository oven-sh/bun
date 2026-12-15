// For `bun test`: matchers, mocks, hooks and fake timers beside threads.
import { test, expect, describe, beforeAll, afterAll, mock, spyOn, jest, setSystemTime } from "bun:test";
import { AsyncPool, par, Pool, range } from "./lib/shared.ts";

let pool: Pool;
beforeAll(() => {
  pool = new Pool(3);
});
afterAll(() => pool[Symbol.asyncDispose]());
test.each([1, 2, 3])("pool %d", async n => {
  expect.assertions(1);
  expect(await pool.run(() => n * 2)).toBe(n * 2);
});
test("resolves", async () => {
  await expect(pool.run(() => 1)).resolves.toBe(1);
  await expect(
    new Thread(() => {
      throw new Error("x");
    }).asyncJoin(),
  ).rejects.toThrow("x");
});
test("resolves on a thread", () =>
  par(3, async () => {
    await expect(pool.run(() => 1)).resolves.toBe(1);
    await expect(
      Bun.sleep(1).then(() => {
        throw new Error("y");
      }),
    ).rejects.toThrow("y");
    expect(async () => {
      await Bun.sleep(1);
      throw new Error("z");
    }).toThrow("z");
  }));
test("resolves, settled by a thread", async () => {
  await expect(new Promise(r => new Thread(() => void setTimeout(r, 5, 1)))).resolves.toBe(1);
});
test("toThrow", () => {
  expect(() =>
    new Thread(() => {
      throw new TypeError("t");
    }).join(),
  ).toThrow(TypeError);
});
test("done from a thread", done => {
  new Thread(() => {
    expect(1).toBe(1);
    done();
  });
});
test("done from a thread's timer", done => {
  new Thread(() => void setTimeout(() => done(), 5));
});
test("ends on a thread", async () => {
  expect(await new Promise(r => new Thread(() => void setTimeout(r, 2, 5)))).toBe(5);
});
test("next is on main", () => {
  expect(Thread.current.id).toBe(0);
});
test("mock", async () => {
  const f = mock((i: number) => i + 1);
  await par(4, () => range(500).forEach(i => f(i)));
  expect(f).toHaveBeenCalledTimes(2000);
  expect(f.mock.results.every((r, i) => r.value == f.mock.calls[i][0] + 1)).toBe(true);
});
test("once", async () => {
  const f = mock(async () => 0);
  for (const i of range(100)) f.mockResolvedValueOnce(1);
  expect(
    (
      await par(4, async () => {
        let s = 0;
        for (const _ of range(50)) s += await f();
        return s;
      })
    ).reduce((a, b) => a + b),
  ).toBe(100);
});
test("spy", async () => {
  using s = spyOn(console, "warn").mockImplementation(() => {});
  using f = spyOn(globalThis, "fetch").mockImplementation((async () => Response.json(1)) as any);
  await par(4, async () => console.warn(await (await fetch("http://127.0.0.1:1")).json()));
  expect(s.mock.calls).toEqual([[1], [1], [1], [1]]);
});
test("time", async () => {
  setSystemTime(new Date(1000));
  try {
    expect(await pool.run(() => Date.now())).toBe(1000);
  } finally {
    setSystemTime();
  }
});
test("fake timers", async () => {
  jest.useFakeTimers();
  try {
    const f = mock();
    setTimeout(f, 1000);
    expect(await pool.run(() => 1)).toBe(1);
    await new Thread(() => Bun.sleep(2)).asyncJoin();
    jest.advanceTimersByTime(1000);
    expect(f).toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});
expect.extend({
  toBeEven(n: any) {
    return { pass: n % 2 == 0, message: () => this.utils.printReceived(n) + " odd" };
  },
});
const shape = { a: expect.any(Number), b: expect.stringMatching(/x/), c: expect.arrayContaining([1]) };
test("matchers on threads", () =>
  par(4, () => {
    for (const i of range(100)) {
      (expect(2) as any).toBeEven();
      expect(() => (expect(3) as any).toBeEven()).toThrow("odd");
      expect({ a: i, b: "x", c: [1, 2] }).toEqual(shape);
      expect(() => expect({ a: i }).toEqual({ a: -1 })).toThrow("toEqual");
    }
  }));
test.failing("failure on a thread", () => par(1, () => expect(1).toBe(2)));
test("snapshot", async () => {
  expect(await pool.run(() => "a")).toMatchInlineSnapshot(`"a"`);
});
describe.concurrent("concurrent", () => {
  for (const i of range(8))
    test("c" + i, async () => {
      await using p = new AsyncPool(2);
      expect(
        await p.run(async () => {
          using s = Bun.serve({ port: 0, fetch: () => new Response("" + i) });
          return await (await fetch(s.url)).text();
        }),
      ).toBe("" + i);
    });
});
