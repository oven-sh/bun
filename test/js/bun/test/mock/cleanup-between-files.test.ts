import { afterEach, describe, expect, jest, mock, spyOn, test, vi } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";

async function run(files: Record<string, string>, args: string[] = []) {
  using dir = tempDir("cleanup-between-files", files);
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "test",
      ...args,
      ...Object.keys(files)
        .filter(name => name.includes(".test."))
        .map(name => "./" + name),
    ],
    env: bunEnv,
    cwd: String(dir),
    stdout: "ignore",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  const results = stderr
    .split("\n")
    .filter(line => /^\((pass|fail)\)/.test(line))
    .map(line => line.replace(/ \[[\d.]+ms\]$/, ""));
  return { results, exitCode };
}

// Test files that share a global object, unlike with --isolate.
describe.concurrent("what a test file leaves for the next one", () => {
  const cases: Record<string, { files: Record<string, string>; args?: string[] }> = {
    "a module that took a function while a spy was on it goes on calling the original": {
      files: {
        "clock.ts": `export const clock = { now: () => 42 };`,
        "service.ts": `
          import { clock } from "./clock";
          const { now } = clock;
          export const read = () => now();
        `,
        "a.test.ts": `
          import { expect, spyOn, test } from "bun:test";
          import { clock } from "./clock";
          test("a", async () => {
            const spy = spyOn(clock, "now");
            const { read } = await import("./service");
            expect(read()).toBe(42);
            expect(spy).toHaveBeenCalledTimes(1);
          });
        `,
        "b.test.ts": `
          import { beforeEach, expect, jest, mock, test } from "bun:test";
          import { clock } from "./clock";
          import { read } from "./service";
          beforeEach(() => {
            jest.resetAllMocks();
            mock.restore();
          });
          test("b", () => {
            expect(jest.isMockFunction(clock.now)).toBe(false);
            expect(read()).toBe(42);
          });
        `,
      },
    },
    ...Object.fromEntries(
      ["spyOn", "vi.spyOn"].map(spyOn => [
        `${spyOn}() with a fake return value calls the original again`,
        {
          files: {
            "target.ts": `
          export const target = {
            method: () => "real",
            once: () => "real",
            wrapped: () => "real",
            get getter() {
              return "real";
            },
            value: "real",
            data: "real",
          };
        `,
            "exports.ts": `export const exported = () => "real";`,
            "holder.ts": `
          import { target } from "./target";
          const { method, once } = target;
          const getterOf = name => Object.getOwnPropertyDescriptor(target, name).get;
          const getters = ["getter", "value", "data"].map(getterOf);
          export const readAll = () => [method(), once(), target.wrapped(), ...getters.map(get => get())];
        `,
            "a.test.ts": `
          import { expect, mock, spyOn, test, vi } from "bun:test";
          import * as namespace from "./exports";
          import { target } from "./target";
          test("a", async () => {
            ${spyOn}(target, "method").mockReturnValue("fake");
            ${spyOn}(target, "once").mockReturnValueOnce("fake").mockReturnValueOnce("fake");
            const wrapped = ${spyOn}(target, "wrapped").mockImplementation(() => "fake");
            target.wrapped = () => wrapped();
            ${spyOn}(target, "getter", "get").mockReturnValue("fake");
            ${spyOn}(target, "value").mockReturnValue("fake");
            ${spyOn}(target, "data", "get").mockReturnValue("fake");
            const { readAll } = await import("./holder");
            expect(readAll()).toEqual(Array(6).fill("fake"));
            ${spyOn}(namespace, "exported").mockReturnValue("fake");
            mock.module("./exports", () => ({ exported: () => "mocked" }));
          });
        `,
            "b.test.ts": `
          import { expect, jest, test } from "bun:test";
          import { readAll } from "./holder";
          import { exported } from "./exports";
          test("b", () => {
            expect(readAll()).toEqual(Array(6).fill("real"));
            expect(exported()).toBe("real");
            jest.resetAllMocks();
            expect(readAll()).toEqual(Array(6).fill("real"));
            expect(exported()).toBe("real");
          });
        `,
          },
        },
      ]),
    ),
    "a built-in module that loaded while a spy was on setTimeout() works": {
      files: {
        "a.test.ts": `
          import { spyOn, test } from "bun:test";
          test("a", async () => {
            spyOn(globalThis, "setTimeout");
            await import("node:timers/promises");
          });
        `,
        "b.test.ts": `
          import { expect, test } from "bun:test";
          import { setTimeout as sleep } from "node:timers/promises";
          test("b", async () => {
            expect(await sleep(1, "slept")).toBe("slept");
          });
        `,
      },
    },
    "a property that the file put back itself stays as it is": {
      files: {
        "tool.ts": `
          export const tool = { run: () => "real" };
          export const inherits = Object.create({ run: () => "real" });
        `,
        "a.test.ts": `
          import { afterAll, expect, spyOn, test } from "bun:test";
          import { inherits, tool } from "./tool";
          const { run } = tool;
          const spies = [];
          afterAll(() => {
            expect(spies.length).toBe(2);
            tool.run = run;
            delete inherits.run;
          });
          test("a", () => {
            for (const object of [tool, inherits]) {
              object.run = () => "stub";
              spies.push(spyOn(object, "run"));
              expect(object.run()).toBe("stub");
            }
          });
        `,
        "b.test.ts": `
          import { expect, test } from "bun:test";
          import { inherits, tool } from "./tool";
          test("b", () => {
            expect(tool.run()).toBe("real");
            expect(inherits.run()).toBe("real");
            expect(Object.hasOwn(inherits, "run")).toBe(false);
          });
        `,
      },
    },
    "a spy under a stub, under fake timers or on a fake is gone": {
      files: {
        "real.ts": `export const real = { setTimeout, setInterval, setImmediate, fetch };`,
        "a.test.ts": `
          import { expect, jest, spyOn, test, vi } from "bun:test";
          import { real } from "./real";
          test("a", () => {
            spyOn(globalThis, "setInterval");
            spyOn(globalThis, "fetch");
            vi.stubGlobal("fetch", () => {});
            jest.useFakeTimers();
            spyOn(globalThis, "setTimeout");
            vi.stubGlobal("setImmediate", () => {});
            for (const name in real) expect(globalThis[name]).not.toBe(real[name]);
          });
        `,
        "b.test.ts": `
          import { expect, test } from "bun:test";
          import { real } from "./real";
          test("b", () => {
            for (const name in real) expect(globalThis[name]).toBe(real[name]);
          });
        `,
      },
    },
    "spies under and on a fake timer function or a stub are gone": {
      files: {
        "real.ts": `
          export const real = { setTimeout, setInterval, fetch };
          export const { now } = Date;
        `,
        "a.test.ts": `
          import { expect, jest, spyOn, test, vi } from "bun:test";
          import { now, real } from "./real";
          test("a", () => {
            for (const name in real) spyOn(globalThis, name);
            spyOn(Date, "now");
            vi.stubGlobal("fetch", () => {});
            jest.useFakeTimers();
            vi.stubGlobal("setInterval", () => {});
            for (const name in real) spyOn(globalThis, name);
            spyOn(Date, "now");
            for (const name in real) expect(globalThis[name]).not.toBe(real[name]);
            expect(Date.now).not.toBe(now);
          });
        `,
        "b.test.ts": `
          import { expect, test } from "bun:test";
          import { now, real } from "./real";
          test("b", () => {
            for (const name in real) expect(globalThis[name]).toBe(real[name]);
            expect(Date.now).toBe(now);
          });
        `,
      },
    },
    "a spy that was restored before useRealTimers() stays away": {
      files: {
        "real.ts": `export const real = { setTimeout, clearTimeout };`,
        "a.test.ts": `
          import { afterEach, beforeEach, expect, jest, mock, spyOn, test } from "bun:test";
          import { real } from "./real";
          beforeEach(() => {
            expect(setTimeout).toBe(real.setTimeout);
            spyOn(globalThis, "setTimeout");
            spyOn(globalThis, "clearTimeout");
            jest.useFakeTimers();
          });
          afterEach(() => {
            mock.restore();
            jest.useRealTimers();
          });
          test("a", () => {});
          test("a again", () => {});
        `,
        "b.test.ts": `
          import { expect, test } from "bun:test";
          import { real } from "./real";
          test("b", () => {
            expect(setTimeout).toBe(real.setTimeout);
            expect(clearTimeout).toBe(real.clearTimeout);
          });
        `,
      },
    },
    "an instance that was made through a spy on its class keeps its methods": {
      files: {
        "format.ts": `
          let cached;
          export const format = number => (cached ??= new Intl.NumberFormat("en-US")).format(number);
        `,
        "a.test.ts": `
          import { expect, spyOn, test } from "bun:test";
          import { format } from "./format";
          test("a", () => {
            const spy = spyOn(Intl, "NumberFormat");
            expect(format(1000)).toBe("1,000");
            expect(spy).toHaveBeenCalledWith("en-US");
          });
        `,
        "b.test.ts": `
          import { expect, test } from "bun:test";
          import { format } from "./format";
          test("b", () => expect(format(2000)).toBe("2,000"));
        `,
      },
    },
    "a clock that a preload sets in beforeAll() stays on": {
      args: ["--preload", "./preload.ts"],
      files: {
        "preload.ts": `
          import { beforeAll, setSystemTime } from "bun:test";
          beforeAll(() => setSystemTime(new Date("2020-01-01")));
        `,
        "a.test.ts": `
          import { expect, test } from "bun:test";
          test("a", () => expect(new Date().getUTCFullYear()).toBe(2020));
        `,
        "b.test.ts": `
          import { expect, test } from "bun:test";
          test("b", () => expect(new Date().getUTCFullYear()).toBe(2020));
        `,
      },
    },
    "a clock that a preload sets in a beforeAll() that runs for each file is off while the next file loads": {
      args: ["--isolate=modules", "--preload", "./preload.ts"],
      files: {
        "preload.ts": `
          import { beforeAll, setSystemTime } from "bun:test";
          beforeAll(() => setSystemTime(new Date("2020-01-01")));
        `,
        "a.test.ts": `
          import { expect, test } from "bun:test";
          test("a", () => expect(new Date().getUTCFullYear()).toBe(2020));
        `,
        "b.test.ts": `
          import { expect, test } from "bun:test";
          const year = new Date().getUTCFullYear();
          test("b", () => {
            expect(year).not.toBe(2020);
            expect(new Date().getUTCFullYear()).toBe(2020);
          });
        `,
      },
    },
    "fake timers that a preload turns on in beforeAll() stay on": {
      args: ["--preload", "./preload.ts"],
      files: {
        "preload.ts": `
          import { beforeAll, jest } from "bun:test";
          beforeAll(() => void jest.useFakeTimers({ now: 0 }));
        `,
        "a.test.ts": `
          import { expect, jest, spyOn, test } from "bun:test";
          test("a", () => {
            spyOn(globalThis, "setTimeout");
            expect(jest.isFakeTimers()).toBe(true);
          });
        `,
        "b.test.ts": `
          import { expect, jest, test } from "bun:test";
          test("b", () => {
            let fired = false;
            setTimeout(() => (fired = true), 1000);
            jest.advanceTimersByTime(1000);
            expect(fired).toBe(true);
            expect(Date.now()).toBe(1000);
          });
        `,
      },
    },
    "fake timers that a preload turns on over a spy of the test file can be turned off": {
      args: ["--preload", "./preload.ts"],
      files: {
        "preload.ts": `
          import { beforeAll, jest } from "bun:test";
          globalThis.realSetTimeout = setTimeout;
          beforeAll(() => void jest.useFakeTimers());
        `,
        "a.test.ts": `
          import { expect, jest, spyOn, test } from "bun:test";
          spyOn(globalThis, "setTimeout");
          test("a", () => expect(jest.isFakeTimers()).toBe(true));
        `,
        "b.test.ts": `
          import { expect, jest, test } from "bun:test";
          test("b", () => {
            expect(jest.isFakeTimers()).toBe(true);
            jest.useRealTimers();
            expect(setTimeout).toBe(realSetTimeout);
          });
        `,
      },
    },
    "a clock that a preload sets in beforeEach() is off while the next file loads": {
      args: ["--preload", "./preload.ts"],
      files: {
        "preload.ts": `
          import { beforeEach, setSystemTime } from "bun:test";
          beforeEach(() => setSystemTime(new Date("2020-01-01")));
        `,
        "a.test.ts": `
          import { expect, test } from "bun:test";
          test("a", () => expect(new Date().getUTCFullYear()).toBe(2020));
        `,
        "b.test.ts": `
          import { expect, test } from "bun:test";
          const year = new Date().getUTCFullYear();
          test("b", () => {
            expect(year).not.toBe(2020);
            expect(new Date().getUTCFullYear()).toBe(2020);
          });
        `,
      },
    },
  };

  test.each(Object.keys(cases))("%s", async name => {
    const { files, args } = cases[name];
    const { results, exitCode } = await run(files, args);
    expect(results).not.toBeEmpty();
    expect(results.filter(line => !line.startsWith("(pass)"))).toEqual([]);
    expect(exitCode).toBe(0);
  });
});

test("a test file may replace many spies", async () => {
  const { results, exitCode } = await run({
    "object.ts": `export const object = {};`,
    "a.test.ts": `
      import { spyOn, test } from "bun:test";
      import { object } from "./object";
      test("a", () => {
        for (let i = 0; i < 100; i++) {
          object["key" + i] = () => "real";
          spyOn(object, "key" + i);
          object["key" + i] = () => "replaced";
        }
      });
    `,
    "b.test.ts": `
      import { expect, test } from "bun:test";
      import { object } from "./object";
      test("b", () => expect(new Set(Object.values(object).map(fn => fn()))).toEqual(new Set(["replaced"])));
    `,
  });
  expect(results).toEqual(["(pass) a", "(pass) b"]);
  expect(exitCode).toBe(0);
});

test("a Proxy trap that makes a spy each time it runs doesn't keep the file from ending", async () => {
  const { results, exitCode } = await run({
    "proxy.ts": `
      import { spyOn } from "bun:test";
      export const state = { isArmed: false, made: [] };
      export const proxy = new Proxy({ method: () => "real" }, {
        getOwnPropertyDescriptor(target, key) {
          // The limit only keeps a broken build from running forever.
          if (state.isArmed && state.made.length < 1000) {
            const object = { method: () => "real" };
            state.made.push(object);
            spyOn(object, "method");
          }
          return Reflect.getOwnPropertyDescriptor(target, key);
        },
      });
    `,
    "a.test.ts": `
      import { spyOn, test } from "bun:test";
      import { proxy, state } from "./proxy";
      test("a", () => {
        globalThis.spy = spyOn(proxy, "method");
        proxy.method = () => "replaced";
        state.isArmed = true;
      });
    `,
    "b.test.ts": `
      import { expect, jest, test } from "bun:test";
      import { proxy, state } from "./proxy";
      test("b", () => {
        state.isArmed = false;
        expect(proxy.method()).toBe("replaced");
        expect(state.made.length).toBeWithin(1, 10);
        expect(state.made.some(object => jest.isMockFunction(object.method))).toBe(false);
      });
    `,
  });
  expect(results).toEqual(["(pass) a", "(pass) b"]);
  expect(exitCode).toBe(0);
});

describe("a spy that is restored while fake timers are on", () => {
  afterEach(() => {
    mock.restore();
    vi.useRealTimers();
  });

  test.each([
    ["bun:test", spyOn],
    ["jest", jest.spyOn],
    ["vi", vi.spyOn],
  ] as const)("useRealTimers() leaves the original: %s", (_, spyOn) => {
    const real = setTimeout;
    const spy = spyOn(globalThis, "setTimeout");
    jest.useFakeTimers();
    spy.mockRestore();
    jest.useRealTimers();
    expect(setTimeout).toBe(real);
  });

  test("also after another useFakeTimers()", () => {
    const real = setTimeout;
    const spy = spyOn(globalThis, "setTimeout");
    jest.useFakeTimers();
    spy.mockRestore();
    jest.useFakeTimers();
    expect(setTimeout).not.toBe(real);
    jest.useRealTimers();
    expect(setTimeout).toBe(real);
  });

  test.each(["Date", "performance"] as const)("useRealTimers() leaves a later spy on %s.now", name => {
    const spy = spyOn(globalThis[name], "now");
    jest.useFakeTimers();
    spy.mockRestore();
    const later = spyOn(globalThis[name], "now").mockReturnValue(5);
    jest.useRealTimers();
    expect(globalThis[name].now).toBe(later);
    expect(globalThis[name].now()).toBe(5);
  });

  test("useRealTimers() works after the test deleted `Date.prototype.constructor`", () => {
    const descriptor = Object.getOwnPropertyDescriptor(Date.prototype, "constructor")!;
    const spy = spyOn(Date, "now");
    jest.useFakeTimers();
    spy.mockRestore();
    delete (Date.prototype as any).constructor;
    try {
      expect(jest.useRealTimers()).toBe(jest);
    } finally {
      Object.defineProperty(Date.prototype, "constructor", descriptor);
    }
  });

  test("a spy that isn't restored comes back", () => {
    const spy = spyOn(globalThis, "setTimeout");
    jest.useFakeTimers();
    jest.useRealTimers();
    expect(setTimeout).toBe(spy as any);
  });
});

describe.each(["fetch", "crypto"] as const)("unstubAllGlobals() puts back what a restored spy on %s replaced", name => {
  test.each([1, 2])("after %d stubGlobal() call(s)", calls => {
    const real = globalThis[name];
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name)!;
    try {
      const spy = spyOn(globalThis, name);
      vi.stubGlobal(name, {});
      spy.mockRestore();
      if (calls === 2) vi.stubGlobal(name, {});
      expect(vi.unstubAllGlobals()).toBe(vi);
      expect(globalThis[name]).toBe(real);
    } finally {
      Object.defineProperty(globalThis, name, descriptor);
    }
  });
});

test.each([1, 2])(
  "unstubAllGlobals() removes a global that a restored spy added, after %d stubGlobal() call(s)",
  calls => {
    try {
      const spy = spyOn(globalThis as any, "missingGlobal");
      vi.stubGlobal("missingGlobal", {});
      spy.mockRestore();
      if (calls === 2) vi.stubGlobal("missingGlobal", {});
      vi.unstubAllGlobals();
      expect("missingGlobal" in globalThis).toBe(false);
    } finally {
      delete (globalThis as any).missingGlobal;
    }
  },
);

test("unstubAllGlobals() keeps a global non-enumerable after a spy on it was restored", () => {
  const descriptor = { value: {}, writable: true, enumerable: false, configurable: true };
  Object.defineProperty(globalThis, "hiddenGlobal", descriptor);
  try {
    const spy = spyOn(globalThis as any, "hiddenGlobal");
    vi.stubGlobal("hiddenGlobal", {});
    spy.mockRestore();
    vi.unstubAllGlobals();
    expect(Object.getOwnPropertyDescriptor(globalThis, "hiddenGlobal")).toEqual(descriptor);
  } finally {
    delete (globalThis as any).hiddenGlobal;
  }
});

describe("a spy on a Proxy that refuses to delete it", () => {
  // Like happy-dom's `localStorage`, which also hides the methods from its descriptors.
  const makeStorage = () => {
    class Storage {
      data: Record<string, string> = {};
      getItem(key: string) {
        return this.data[key] ?? null;
      }
    }
    return new Proxy(new Storage(), {
      deleteProperty: (target, key) => key in target.data && delete target.data[String(key)],
      getOwnPropertyDescriptor: (target, key) =>
        key in target ? undefined : Reflect.getOwnPropertyDescriptor(target.data, key),
    });
  };

  test.each(["mockRestore", "mock.restore"])("%s() puts the method back", how => {
    const storage = makeStorage();
    storage.data.key = "value";
    const { getItem } = storage;
    const spy = spyOn(storage, "getItem");
    expect(storage.getItem("key")).toBe("value");
    expect(spy).toHaveBeenCalledTimes(1);
    if (how === "mockRestore") spy.mockRestore();
    else mock.restore();
    expect(storage.getItem).toBe(getItem);
    expect(storage.getItem("key")).toBe("value");
  });
});

test.each(["freeze", "seal"] as const)("a spy is restored after Object.%s()", protect => {
  const object = Object.create({ run: () => "real" });
  const spy = spyOn(object, "run");
  Object[protect](object);
  spy.mockRestore();
  expect(object.run()).toBe("real");
  expect(Object.hasOwn(object, "run")).toBe(false);
});

describe("an instance that was made through a spy on its class", () => {
  class Greeter {
    greet() {
      return "hello";
    }
  }

  test.each(["mockRestore", "mockReset", "mockReturnValue"] as const)("keeps its methods after %s()", method => {
    const module = { Greeter };
    const spy = spyOn(module, "Greeter");
    const greeter = new module.Greeter();
    expect(greeter).toBeInstanceOf(Greeter);
    spy[method](undefined as any);
    expect(greeter.greet()).toBe("hello");
    expect(greeter).toBeInstanceOf(Greeter);
    spy.mockRestore();
    expect(module.Greeter).toBe(Greeter);
  });
});
