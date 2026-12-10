import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe } from "harness";
import { AsyncLocalStorage } from "node:async_hooks";

// Promise.allKeyed and Promise.allSettledKeyed (TC39 await-dictionary) ship enabled by default:
// ZigGlobalObject.cpp turns useAwaitDictionary on. BUN_JSC_useAwaitDictionary=0 is the opt-out.

const entriesOf = (object: object) => Reflect.ownKeys(object).map(key => [key, Reflect.get(object, key)]);

describe.each(["allKeyed", "allSettledKeyed"] as const)("Promise.%s", name => {
  const combinator: (this: PromiseConstructor, promises: object) => Promise<object> = Promise[name];

  test("is a method of Promise that takes one argument", () => {
    expect(Object.getOwnPropertyDescriptor(Promise, name)).toEqual({
      value: expect.any(Function),
      writable: true,
      enumerable: false,
      configurable: true,
    });
    expect({ length: combinator.length, name: combinator.name }).toEqual({ length: 1, name });
  });

  test("rejects with a TypeError when its argument is not an object", async () => {
    for (const value of [undefined, null, 1, "text", Symbol("symbol"), 1n, true]) {
      const error = await combinator.call(Promise, value as never).then(
        () => "fulfilled",
        error => error,
      );
      expect(error).toBeInstanceOf(TypeError);
      expect(error.message).toBe("Keyed promise combinators require that the first argument be an object");
    }
  });

  test("fulfills with an empty object without a prototype for an empty object", async () => {
    const result = await combinator.call(Promise, {});
    expect(Object.getPrototypeOf(result)).toBe(null);
    expect(Reflect.ownKeys(result)).toEqual([]);
  });

  test("reads no inherited property and no property that is not enumerable", async () => {
    const read: string[] = [];
    const input = Object.create(
      {
        get inherited() {
          read.push("inherited");
          return 0;
        },
      },
      {
        hidden: {
          get() {
            read.push("hidden");
            return 0;
          },
          enumerable: false,
        },
        shown: {
          get() {
            read.push("shown");
            return 0;
          },
          enumerable: true,
        },
      },
    );
    expect(Reflect.ownKeys(await combinator.call(Promise, input))).toEqual(["shown"]);
    expect(read).toEqual(["shown"]);
  });

  test("makes its promise with the constructor that it is called on", async () => {
    class Derived<T> extends Promise<T> {}
    const promise = combinator.call(Derived, { key: Derived.resolve(1) });
    expect(promise).toBeInstanceOf(Derived);
    const result = await promise;
    expect(Object.getPrototypeOf(result)).toBe(null);
    expect(Reflect.ownKeys(result)).toEqual(["key"]);
  });

  test.each([
    ["Promise", Promise],
    ["a subclass of Promise", class Derived<T> extends Promise<T> {}],
  ] as const)("on %s, calls then() of a value in the AsyncLocalStorage store of its caller", async (_, constructor) => {
    const storage = new AsyncLocalStorage<string>();
    const seen: (string | undefined)[] = [];
    const thenable = {
      then(resolve: (value: number) => void) {
        seen.push(storage.getStore());
        resolve(1);
      },
    };
    // run() returns before a job runs: a job that does not carry the store reads undefined in then().
    const promise = storage.run("store", () => combinator.call(constructor, { thenable }));
    const outside = promise.then(() => storage.getStore());
    const other = storage.run("other", () => promise.then(() => storage.getStore()));
    expect({ outside: await outside, other: await other, seen }).toEqual({
      outside: undefined,
      other: "other",
      seen: ["store"],
    });
  });
});

describe("Promise.allKeyed", () => {
  test("fulfills with the values under the keys of its argument, in the order of the keys", async () => {
    const symbol = Symbol("symbol");
    const late = Promise.withResolvers<string>();
    const result = Promise.allKeyed({
      late: late.promise,
      value: 1,
      promise: Promise.resolve("two"),
      thenable: {
        then(resolve: (value: number) => void) {
          resolve(3);
        },
      },
      2: "index",
      [symbol]: Promise.resolve("four"),
    });
    late.resolve("last");
    const object = await result;
    expect(Object.getPrototypeOf(object)).toBe(null);
    expect(entriesOf(object)).toEqual([
      ["2", "index"],
      ["late", "last"],
      ["value", 1],
      ["promise", "two"],
      ["thenable", 3],
      [symbol, "four"],
    ]);
    expect(Object.getOwnPropertyDescriptor(object, "late")).toEqual({
      value: "last",
      writable: true,
      enumerable: true,
      configurable: true,
    });
  });

  test("rejects with the reason of the first promise that rejects", async () => {
    const reason = new Error("reason");
    const settled = await Promise.allKeyed({
      pending: new Promise(() => {}),
      rejected: Promise.reject(reason),
      fulfilled: 1,
    }).then(
      () => "fulfilled",
      error => error,
    );
    expect(settled).toBe(reason);
  });

  test("gives a subclass of Promise the values too", async () => {
    class Derived<T> extends Promise<T> {}
    const object = await Derived.allKeyed({ first: Derived.resolve(1), second: 2 });
    expect(entriesOf(object)).toEqual([
      ["first", 1],
      ["second", 2],
    ]);
  });
});

describe("Promise.allSettledKeyed", () => {
  test("fulfills with how each promise settled under the keys of its argument", async () => {
    const reason = new Error("reason");
    const symbol = Symbol("symbol");
    const object = await Promise.allSettledKeyed({
      fulfilled: Promise.resolve(1),
      rejected: Promise.reject(reason),
      value: 2,
      [symbol]: new Promise(resolve => setImmediate(resolve, 3)),
    });
    expect(Object.getPrototypeOf(object)).toBe(null);
    expect(entriesOf(object)).toEqual([
      ["fulfilled", { status: "fulfilled", value: 1 }],
      ["rejected", { status: "rejected", reason }],
      ["value", { status: "fulfilled", value: 2 }],
      [symbol, { status: "fulfilled", value: 3 }],
    ]);
    expect(Object.getPrototypeOf(object.fulfilled)).toBe(Object.prototype);
  });

  test("gives a subclass of Promise how each promise settled too", async () => {
    class Derived<T> extends Promise<T> {}
    const reason = new Error("reason");
    const object = await Derived.allSettledKeyed({ first: Derived.resolve(1), second: Derived.reject(reason) });
    expect(entriesOf(object)).toEqual([
      ["first", { status: "fulfilled", value: 1 }],
      ["second", { status: "rejected", reason }],
    ]);
  });
});

describe("useAwaitDictionary", () => {
  const typesWith = async (value: string | undefined) => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", `process.stdout.write(typeof Promise.allKeyed + " " + typeof Promise.allSettledKeyed)`],
      env: { ...bunEnv, BUN_JSC_useAwaitDictionary: value },
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  };

  test.concurrent("is on by default", async () => {
    expect(await typesWith(undefined)).toEqual({ stdout: "function function", stderr: "", exitCode: 0 });
  });

  test.concurrent("BUN_JSC_useAwaitDictionary=0 turns both methods off", async () => {
    expect(await typesWith("0")).toEqual({ stdout: "undefined undefined", stderr: "", exitCode: 0 });
  });
});
