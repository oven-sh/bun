import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "path";
import "./hardened";
import { without } from "./harness/capabilities";
import { built, slot, spawned } from "./harness/commands";
import { describe, test } from "./supported";

type Files = Record<string, string>;
type Options = { flags?: string[]; envOfBuild?: Files; envOfRun?: Files };

const env = { ...bunEnv, BUN_DEBUG_TEST_AOT_THREADS: undefined };
const executable = isWindows ? "program.exe" : "program";
const printWhetherThreadsExist = `\nconsole.log("Thread" in globalThis);`;

/** The first file is the entry point. */
const compile = (folder: string, files: Files, { flags = [], envOfBuild }: Options = {}) =>
  spawned([bunExe(), "compile", Object.keys(files)[0], "--outfile", executable, ...flags], folder, {
    ...env,
    ...envOfBuild,
  });

const outputOf = (files: Files, options: Options = {}) =>
  slot(async () => {
    using dir = tempDir("aot-has-threads", files);
    built(await compile(String(dir), files, options));
    const { stdout, stderr, exitCode } = await spawned([join(String(dir), executable)], String(dir), {
      ...env,
      ...options.envOfRun,
    });
    expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
    return stdout.trim();
  });

const typeErrorsOf = (files: Files, flags: string[] = []) =>
  slot(async () => {
    using dir = tempDir("aot-has-threads", files);
    const { stderr } = await compile(String(dir), files, { flags: ["--aot-testing=NoExecutable", ...flags] });
    return stderr.match(/(?<=^error: )TS\d+/gm) ?? [];
  });

const pool = {
  "node_modules/pool/package.json": `{ "name": "pool", "type": "module", "main": "index.js" }`,
  "node_modules/pool/index.js": `
    export const double = x => x * 2;
    export const count = counter => Atomics.add(counter, "n", 1);
    export function start(f) { return { thread: new Thread(f) }; }
    export class Pool { lock = new Lock(); run(f) { return new Thread(f).join(); } }`,
};
const hasThreads = async (main: string, options?: Options) =>
  JSON.parse(await outputOf({ "main.js": main + printWhetherThreadsExist, ...pool }, options));

describe("has threads", () => {
  test.concurrent.each([
    `new Thread(() => {}).join();`,
    `import "pool"; new Lock().hold(() => {});`,
    `import "pool"; new (class extends Lock {})();`,
    `import "pool"; new globalThis.ThreadLocal();`,
    `const { Thread: T } = globalThis; T.current;`,
    `if (typeof Thread === "function") new Thread(() => {}).join();`,
    `Thread.current; Object.getOwnPropertyDescriptor(globalThis, "Thread"); Reflect.set(globalThis, "Thread", Map, {});`,
    `globalThis.Thread.current; Object.assign({}, { Thread: Map }); (root => { root.Thread = Map; })({});`,
    `Thread ??= Map; globalThis.Thread &&= Thread; Object.defineProperty(globalThis, "Thread", { enumerable: false });`,
    `globalThis.Lock ??= Map; new Thread(() => {}).join();`,
    `Thread.prototype.join;`,
    `new (Thread.bind(null))(() => {}).join();`,
    `Thread.start ??= function (f) { return new this(f); }; Thread.start(() => {}).join();`,
    `Object.assign(globalThis, { Thread, Lock }); Reflect.set(globalThis, "Thread", Thread);`,
    `(root => { root.Thread = Thread; })(globalThis); const T = Thread; globalThis.Thread ??= T;`,
    `const api = { Thread }; Object.assign(globalThis, { ...api });`,
    `Thread.current; Object.defineProperty(globalThis, "Thread", Object.getOwnPropertyDescriptor(globalThis, "Thread"));`,
    `Thread.current; const d = Reflect.getOwnPropertyDescriptor(globalThis, "Thread"); Reflect.defineProperty(globalThis, "Thread", { ...d, enumerable: true });`,
    `Object.defineProperties(globalThis, { Thread: { value: Thread, ...{ enumerable: true } } });`,
    `Thread.current; (g => { for (const k of ["Thread"]) Object.defineProperty(g, k, Object.getOwnPropertyDescriptor(g, k)); })(globalThis);`,
    `Thread.current; Object.defineProperties(globalThis, { Thread: { enumerable: false } });`,
    `var { Thread: T } = globalThis; var start = f => new T(f); start(() => {}).join();`,
    `var wrap = (cb, mod) => () => (mod || cb((mod = { exports: {} }).exports, mod), mod.exports); var load = wrap(e => { e.start = f => new Thread(f); }); load().start(() => {}).join();`,
    `var __defProp = Object.defineProperty; var __export = (target, all) => { for (var name in all) __defProp(target, name, { get: all[name], enumerable: true }); }; var ns = {}; __export(ns, { T: () => Thread }); new ns.T(() => {}).join();`,
    `import { Pool } from "pool"; new Pool().run(() => {});`,
    `import { count } from "pool"; count({ n: 0 });`,
    `import "pool"; const A = Atomics; A.add({ n: 0 }, "n", 1);`,
  ])("%s", async main => expect(await hasThreads(main)).toBe(true));

  test.concurrent.each<Options>([
    { flags: ["--compile-exec-argv=--useJSThreads"] },
    { flags: ["--aot-testing=Threads"] },
    { envOfBuild: { BUN_DEBUG_TEST_AOT_THREADS: "1" } },
  ])("without a use, if built with %j", async options => expect(await hasThreads("", options)).toBe(true));

  test.concurrent("with the flag, where the global object is a parameter", async () => {
    const main = `(root => new root.Thread(() => {}).join())(globalThis);`;
    expect(await hasThreads(main, { flags: ["--compile-exec-argv=--useJSThreads"] })).toBe(true);
  });
});

describe("has no threads", () => {
  test.concurrent.each([
    `globalThis.found = [typeof Thread, globalThis.Lock, Atomics.load(new Int32Array(1), 0)];`,
    `class Thread {} new Thread(); new ({ Lock: Map }).Lock();`,
    `globalThis.Condition = class {}; new Condition();`,
    `for (const name of ["Lock", "Condition"]) globalThis[name] ??= Map; new Lock().has(1); new Condition().has(1);`,
    `if (typeof Lock === "function") new Lock(); if (globalThis.ThreadLocal) new ThreadLocal(); const { Condition: C } = globalThis;`,
    `const previous = globalThis.Thread; globalThis.noConflict = () => { globalThis.Thread = previous; };`,
    `if (typeof Thread !== "undefined") globalThis.Thread = Thread;`,
    `if (typeof Thread !== "undefined") { const T = Thread; globalThis.Thread = T; }`,
    `const root = typeof window !== "undefined" ? window : globalThis; if (root.Thread) new root.Thread(() => {}).start();`,
    `(root => root.Thread && new root.Thread(process.argv[0]))(globalThis);`,
    `if (typeof Thread !== "undefined") Thread.sleep(1); globalThis.Thread?.find();`,
    `if (false) new Thread(() => {});`,
    `export {}; function unused() { new Thread(() => {}); }`,
    `import { double } from "pool"; import { Readable } from "node:stream"; await Readable.from([double(1)]).toArray();`,
  ])("%s", async main => expect(await hasThreads(main)).toBe(false));

  test.concurrent("where Thread is defined away", async () => {
    const main = `if (typeof Thread === "function") new Thread(() => {});`;
    expect(await hasThreads(main, { flags: ["--define", "Thread=undefined"] })).toBe(false);
  });

  test.concurrent("where globalThis.Thread is defined away", async () => {
    const main = `const previous = globalThis.Thread; new (globalThis.Thread || Map)(previous);`;
    expect(await hasThreads(main, { flags: ["--define", "globalThis.Thread=undefined"] })).toBe(false);
  });

  test.skipIf(!without("locked environment"))(
    "whatever the options of the engine are, in the build and in the run",
    async () => {
      const withOption = { BUN_JSC_useJSThreads: "1" };
      expect(await hasThreads("", { envOfBuild: withOption, envOfRun: withOption })).toBe(false);
    },
  );
});

describe("a program with a global of its own", () => {
  const filesOf = (store: string) => ({
    "main.js": `import "./own.js"; console.log(new Thread(() => {}).isOwn, new Lock().isOwn, "ThreadLocal" in globalThis);`,
    "own.js": `class Own { isOwn = true; } ${store.replaceAll("NAME", "Thread")} ${store.replaceAll("NAME", "Lock")}`,
  });
  const fallback = `if (typeof NAME === "undefined") globalThis.NAME = Own;`;

  test.concurrent.each([
    fallback,
    `globalThis.NAME ??= Own;`,
    `global.NAME ||= Own;`,
    `if (!globalThis.NAME) globalThis.NAME = Own;`,
    `(function (root) { if (!root.NAME) root.NAME = Own; })(globalThis);`,
    `{ const root = typeof window !== "undefined" ? window : globalThis; root.NAME ??= Own; }`,
    `if (!("NAME" in globalThis)) Object.defineProperty(globalThis, "NAME", { value: Own });`,
    `Object.defineProperty(globalThis, "NAME", Object.getOwnPropertyDescriptor([Own], 0));`,
    `Object.defineProperties(globalThis, { NAME: { value: Own } });`,
    `Reflect.defineProperty(globalThis, "NAME", { get: () => Own });`,
    `Reflect.set(globalThis, "NAME", Own);`,
    `Object.assign(globalThis, { NAME: Own });`,
    `Reflect.set(globalThis, ["NAME"].join(), Map); Object.assign(globalThis, { NAME }, { NAME: Own });`,
    `Object.defineProperty(globalThis, "NAME", Object.getOwnPropertyDescriptor({ NAME: Own }, "NAME"));`,
    `globalThis.Mine = Own; Object.defineProperty(globalThis, "NAME", Object.getOwnPropertyDescriptor(globalThis, "Mine"));`,
    `{ const all = { NAME: {} }; all.NAME.value = Own; Object.defineProperties(globalThis, all); }`,
    `Object.defineProperties(globalThis, { NAME: { __proto__: { value: Own } } });`,
    `{ const NAME = Own; Object.assign(globalThis, { NAME }); }`,
    `{ const api = { NAME: globalThis.NAME }; api.NAME ??= Own; Object.assign(globalThis, api); }`,
    `{ const d = { ...Object.getOwnPropertyDescriptor(globalThis, "NAME") }; d.value ??= Own; Object.defineProperty(globalThis, "NAME", d); }`,
    `module.exports = {}; with ({ NAME: Own }) globalThis.NAME ??= NAME;`,
    `globalThis.NAME = globalThis.NAME || Own;`,
    `[globalThis.NAME = NAME] = [Own];`,
    `(root => { [root.NAME = NAME] = [Own]; })(globalThis);`,
    `module.exports = {}; (function () { this.NAME = this.NAME || Own; })(); globalThis.NAME = NAME;`,
    `Object.defineProperty(globalThis, "NAME", { value: Own, ...Object.getOwnPropertyDescriptor(globalThis, "NAME") });`,
  ])("keeps it: %s", async store => expect(await outputOf(filesOf(store))).toBe("true true false"));

  test.concurrent.each([
    `globalThis.Condition ??=`,
    `export const start = f => new globalThis.Thread(f); globalThis.Condition =`,
  ])("does not get the built-in's type: %s", async store => {
    const files = {
      "main.ts": `import { condition } from "./own.js"; console.log(condition.test());`,
      "own.js": `${store} class { test() { return "own"; } }; export const condition = new Condition();`,
    };
    expect(await outputOf(files)).toBe("own");
  });

  test.concurrent.each([
    `module.exports = {}; (function () { this.NAME ??= Own; })();`,
    `for (const [key, value] of Object.entries({ NAME: Own })) globalThis[key] ??= value;`,
  ])("keeps it if the use does not name the global object: %s", async definition => {
    const files = {
      ...filesOf(definition),
      "main.js": `import "./own.js"; (root => console.log(new root.Thread(() => {}).isOwn))(globalThis);`,
    };
    expect(await outputOf(files)).toBe("true");
  });

  test.concurrent("does not use its fallback if it is built with threads", async () => {
    const flags = ["--compile-exec-argv=--useJSThreads"];
    expect(await outputOf(filesOf(fallback), { flags })).toBe("undefined undefined true");
  });
});

describe("a dependency that may define Thread", () => {
  const umd = {
    "node_modules/umd/index.js": `(function (root, factory) {
      if (typeof module === "object" && module.exports) module.exports = factory();
      else root.Thread = factory();
    })(typeof self !== "undefined" ? self : this, () => class {});`,
    "node_modules/umd/use.js": `require("./index.js"); new Thread();`,
  };
  const start = `import "umd"; new Thread(() => {});`;
  const flag = "--compile-exec-argv=--useJSThreads";
  const warningsOf = (main: string, flags: string[] = []) =>
    slot(async () => {
      const files = { "main.js": main, ...umd, ...pool };
      using dir = tempDir("aot-has-threads", files);
      const result = await compile(String(dir), files, { flags });
      built(result);
      return result.stderr.replaceAll("\\", "/").match(/^warn: .*|(main|pool\/index)\.js:\d+/gm) ?? [];
    });

  test.concurrent.each([`new Thread(() => {});`, `const { Thread: T } = globalThis; new T(() => {});`])(
    "is named in a warning at %s",
    async use => {
      expect(
        await warningsOf(`import "umd"; console.log(typeof Thread, new Function("return Thread"));\n${use}`),
      ).toEqual([
        `warn: TS100700: This program is compiled without threads, because "node_modules/umd/index.js" may define its own global Thread. To turn threads on, add --useJSThreads to --compile-exec-argv, or pass it to bun run or bun test`,
        "main.js:2",
      ]);
    },
  );

  test.concurrent.each([
    [`import "umd";`, "pool/index.js:4"],
    [start, "main.js:1"],
  ])("is named if another package uses it: %s", async (main, place) => {
    expect(await warningsOf(`${main} import { start } from "pool"; start(() => {});`)).toEqual([
      expect.stringContaining(
        `TS100700: This program is compiled without threads, because "node_modules/umd/index.js"`,
      ),
      place,
    ]);
  });

  test.concurrent.each([
    ["the build asks for threads", start, [flag]],
    ["the program defines it too", `${start} globalThis.Thread = Map;`, []],
    ["the program defines it for a package", `import { start } from "pool"; globalThis.Thread = Map; start();`, []],
    ["the program imports it", `import Thread from "umd"; new Thread();`, []],
    ["the program only tests for it", `import "umd"; console.log(typeof Thread);`, []],
    ["the use is left out", `import "umd"; function unused() { new Thread(() => {}); }`, []],
    ["a comment says so", `// bun-ignore TS100700\n${start}`, []],
    ["a pattern is left out", `import "umd"; function unused() { const { Thread: T } = globalThis; }`, []],
    ["a dependency's use is left out", `import "umd"; import { double } from "pool"; double(1);`, []],
    ["a default is left out", `import "umd"; function unused({ T = Thread }) {}`, []],
    ["only that dependency uses it", `import "umd/use.js";`, []],
  ])("is not if %s", async (_, main, flags) => expect(await warningsOf(main, flags)).toEqual([]));
});

describe("a class that needs threads", () => {
  const warningsOf = (main: string, other = "", flags: string[] = []) =>
    slot(async () => {
      const files = { "main.js": `import "other";\n${main}`, "node_modules/other/index.js": other };
      using dir = tempDir("aot-has-threads", files);
      const result = await compile(String(dir), files, { flags: ["--aot-testing=NoExecutable", ...flags] });
      built(result);
      return result.stderr.match(/^warn: .*|\w+\.js:\d+/gm) ?? [];
    });

  test.concurrent.each([
    [`new Lock();\nnew Lock();`, `new Lock();`, "Lock", "main.js:2"],
    [`new globalThis.Condition();`, `exports.Condition = Map;`, "Condition", "main.js:2"],
    [``, `new (class extends ThreadLocal {})();`, "ThreadLocal", "index.js:1"],
  ])("is named in a warning: %j and %j", async (main, other, name, place) => {
    expect(await warningsOf(main, other)).toEqual([
      `warn: TS100701: ${name} is not defined, because this program is compiled without threads. To turn threads on, add --useJSThreads to --compile-exec-argv, or pass it to bun run or bun test`,
      place,
    ]);
  });

  test.concurrent.each([
    `new Thread(() => new Lock());`,
    `new Lock("name");`,
    `if (typeof Lock === "function") new Lock();`,
    `if ("Thread" in globalThis) new Lock();`,
    `function unused() { new Lock(); }`,
    `new Lock(); // bun-ignore TS100701`,
  ])("is not in %s", async main => expect(await warningsOf(main)).toEqual([]));

  test.concurrent.each([
    `module.exports = {}; Lock = Map;`,
    `module.exports = {}; (function () { this.Lock = Map; })();`,
    `Object.assign(globalThis, { Lock: Map });`,
    `for (const name of ["Lock"]) global[name] ??= Map;`,
  ])("is not beside %s", async other => expect(await warningsOf(`new Lock();`, other)).toEqual([]));

  test.concurrent.each(["--compile-exec-argv=--useJSThreads", "--define=Lock=Map"])("is not with %s", async flag => {
    expect(await warningsOf(`new Lock();`, "", [flag])).toEqual([]);
  });
});

test.concurrent.each([
  [["--debug-aot", "plain.js"], "false"],
  [["--debug-aot", "--useJSThreads", "plain.js"], "true"],
  [["--debug-aot", "threads.js"], "true"],
  [["--aot", "--useJSThreads", "threads.js"], "true"],
  [["test", "--aot", "./threads.test.js"], "3"],
])("bun %j", (words, expected) =>
  slot(async () => {
    using dir = tempDir("aot-has-threads", {
      "plain.js": printWhetherThreadsExist,
      "threads.js": `new Thread(() => {}).join();` + printWhetherThreadsExist,
      "threads.test.js": `import { test } from "bun:test"; test("join", () => console.log(new Thread(() => 3).join()));`,
    });
    const { stdout, exitCode } = await spawned([bunExe(), ...words], String(dir), env);
    expect({ last: stdout.trim().split("\n").at(-1), exitCode }).toEqual({ last: expected, exitCode: 0 });
  }),
);

test.concurrent.each([
  ["class {}", "false"],
  ["undefined", "true"],
  ["Thread", "true"],
])("a test stubs Thread with %s", (value, expected) =>
  slot(async () => {
    using dir = tempDir("aot-has-threads", {
      "stub.test.js": `import { test, vi } from "bun:test";
        test("stub", () => {
          vi.stubGlobal("Thread", ${value});
          if (Thread) new Thread(() => {});
          vi.unstubAllGlobals();
          console.log(typeof Thread === "function");
        });`,
    });
    const { stdout, exitCode } = await spawned([bunExe(), "test", "--aot"], String(dir), env);
    expect({ last: stdout.trim().split("\n").at(-1), exitCode }).toEqual({ last: expected, exitCode: 0 });
  }),
);

describe("what the API brings into a program", () => {
  const usesOf = (main: string) =>
    slot(async () => {
      const files = { "main.js": main };
      using dir = tempDir("aot-has-threads", files);
      const flags = ["--explain=trim", "--aot-testing=NoExecutable"];
      const result = await compile(String(dir), files, { flags });
      built(result);
      return (result.stdout + result.stderr).match(/(?<=^aot: trim: uses ).*/gm) ?? [];
    });

  test.concurrent("nothing without threads, even where any global may be read", async () => {
    const uses = await usesOf(`console.log(typeof globalThis[process.argv[2]]);`);
    expect(uses).toContain("global WeakRef");
    expect(uses.filter(use => /^(global )?(Thread|Lock|Condition|ConcurrentAccessError)/.test(use))).toEqual([]);
  });

  test.concurrent.each(["", "new Thread(() => {});"])("not util.inspect: %j", async start => {
    const uses = await usesOf(`${start}
      function Made() {
        const own = Object.getPrototypeOf(this);
        console.log(typeof own.toExponential === "function" ? own.toExponential.call(5, 1) : "none");
      }
      console.log(typeof new Made());
      setTimeout(Made.bind(5), 1);`);
    expect(uses).toContain("Object getPrototypeOf");
    expect(uses.filter(use => use.includes("UtilInspect"))).toEqual([]);
  });
});

test.concurrent("a Worker is the only one to start a thread", async () => {
  const files = {
    "main.js": `new Worker(new URL("./worker.js", import.meta.url)).onmessage = event => console.log(event.data);`,
    "worker.js": `postMessage(new Thread(x => x + 1, 2).join());`,
  };
  expect(await outputOf(files)).toBe("3");
});

test.skipIf(!without("hardened build"))(
  "a thread of a Worker that runs none of the compiled program evaluates text",
  async () => {
    const main = `
    const code = 'postMessage(new Thread(() => eval("1 + 2")).join());' + " ".repeat(process.argv.length);
    new Worker(URL.createObjectURL(new Blob([code]))).onmessage = event => console.log(event.data);`;
    expect(await outputOf({ "main.js": main }, { flags: ["--compile-exec-argv=--useJSThreads"] })).toBe("3");
  },
);

test.concurrent("the build works out the patterns that a thread makes", () =>
  slot(async () => {
    const files = {
      "main.js": `
        const matches = word => new RegExp("^" + word + "+$").test("aaa");
        const run = words => words.map(word => matches(word));
        console.log(new Thread(() => run(["a", "b"])).join());`,
    };
    using dir = tempDir("aot-has-threads", files);
    const { stderr, exitCode } = await compile(String(dir), files);
    expect({ warnings: stderr.match(/(?<=^warn: )TS\d+/gm) ?? [], exitCode }).toEqual({ warnings: [], exitCode: 0 });
  }),
);

describe("types", () => {
  const uses = `
    export const counter = { n: 0 };
    const thread: Thread<number> = new Thread((by: number) => new Lock().hold(() => Atomics.add(counter, "n", by)), 1);`;

  test.concurrent.each([
    ["need no reference", uses, []],
    ["are added to the Lock of the DOM", `/// <reference lib="dom" />` + uses, []],
    ["are not there without Thread", `export const local = new ThreadLocal();`, ["TS2304"]],
    ["come with globalThis.Thread", `const c = new Condition(); new globalThis.Thread(() => c.notify()).join();`, []],
    ["come with a pattern", `const { Thread: T } = globalThis; new T(() => new ThreadLocal<number>());`, []],
    ["come with a pattern alone", `const { Thread } = globalThis; export const n = new Thread(() => 1).join();`, []],
    [
      "do not come with Atomics and a read of globalThis.Thread",
      `export const found = [(globalThis as any).Thread, Atomics.load];
      export const operands: Parameters<typeof Atomics.load> = [new BigInt64Array(1), 0];`,
      [],
    ],
    [
      "do not come with a Thread of its own",
      `const g: any = globalThis; g.Thread = g.Thread ?? Map; new g.Thread(); new ThreadLocal();`,
      ["TS2304"],
    ],
    [
      "do not come with a Condition of its own",
      `// @ts-ignore\nglobalThis.Condition = Map; const c = new Condition(), T = globalThis.Thread;\nc.has(T);`,
      [],
    ],
    ["are checked", uses + `export const wrong: string = thread.join();`, ["TS2322"]],
    [
      "give way to the program's own",
      uses + `declare global { interface Condition { a: 1 } } export const c: Condition = { a: 1 };`,
      [],
    ],
    ["are not there without a use", `export let thread: Thread; Atomics.add({ n: 0 }, "n", 1);`, ["TS2304", "TS2769"]],
  ])("%s", async (_, main, expected) => expect(await typeErrorsOf({ "main.ts": main })).toEqual(expected));

  const dom = `/// <reference lib="dom" />\n`;
  const webLock = `export const lock: Lock = { name: "a", mode: "exclusive" };`;
  const helpers = {
    ...pool,
    "node_modules/probe/index.js": `globalThis.found = typeof Thread;`,
    "thread.js": `globalThis.Thread = class { title = "a" }; export const thread = new Thread();`,
    "condition.js": `globalThis.Condition = class { title = "a" }; export const condition = new Condition();`,
  };

  test.concurrent.each([
    `import { thread } from "./thread.js"; console.log(thread.title);`,
    `import "./thread.js";\n// @ts-expect-error\nconst thread = new Thread();\nconsole.log(thread.title);`,
    `import "probe"; import { condition } from "./condition.js"; console.log(condition.title);`,
    `import "pool"; import { condition } from "./condition.js"; console.log(condition.title);`,
    `${dom}import "probe"; ${webLock}`,
    `${dom}import "pool"; ${webLock}`,
    `${dom}console.log(typeof Thread); ${webLock}`,
    `import "./thread.js"; console.log(new Thread(() => 1).join());`,
  ])("stay out of a program that starts no thread: %j", async main => {
    expect(await typeErrorsOf({ "main.ts": main, ...helpers })).toEqual([]);
  });

  test.concurrent.each(["main.ts", "main.js"])("come with the flag in %s", async name => {
    const files = { [name]: `// @ts-check\nexport const local = new ThreadLocal();` };
    expect(await typeErrorsOf(files, ["--compile-exec-argv=--useJSThreads"])).toEqual([]);
  });

  test.concurrent.each([
    [`${dom}export const n: number = new Lock().hold(() => 1);`, []],
    [`${dom}export const n: string = new Lock().hold(() => 1);`, ["TS2322"]],
    [`Atomics.add({ n: 0 }, "n", 1);`, []],
    [`${dom}Atomics.add({ n: 0 }, "n", 1); ${webLock}`, []],
  ])("are added to those of a library with the flag: %j", async (main, expected) => {
    expect(await typeErrorsOf({ "main.ts": main }, ["--compile-exec-argv=--useJSThreads"])).toEqual(expected);
  });
});

test.concurrent("threads bring no module into a program with a stream but their own", async () => {
  const modulesOf = (main: string) =>
    slot(async () => {
      const files = { "main.js": `new ReadableStream().getReader(); ${main}` };
      using dir = tempDir("aot-has-threads", files);
      const { stdout, stderr } = await compile(String(dir), files, { flags: ["--explain=trim"] });
      return new Set((stdout + stderr).match(/(?<=uses module )\S+/g));
    });
  const [alone, withThreads] = await Promise.all([modulesOf(""), modulesOf("new Thread(() => {});")]);
  expect([...withThreads.difference(alone)].sort()).toEqual(["%PrivateGlobals%", "internal/threads"]);
});
