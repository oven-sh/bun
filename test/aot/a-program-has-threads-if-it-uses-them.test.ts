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
const keepThreadsOff = `function keepThreadsOff() { Reflect.set(globalThis, "Thread", null); }`;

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
    `Object.defineProperties(globalThis, { Thread: { value: Thread, ...{ enumerable: false } } });`,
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

  const withCondition = (store: string) => ({
    "main.ts": `import { condition } from "./own.js"; console.log(condition.test());`,
    "own.js": `${store} class { test() { return "own"; } }; export const condition = new Condition();`,
  });

  test.concurrent("does not get the built-in's type", async () => {
    expect(await outputOf(withCondition(`globalThis.Condition ??=`))).toBe("own");
  });

  test.concurrent("is told about the store and not about types if it has threads", async () => {
    const store = `export const start = f => new globalThis.Thread(f); globalThis.Condition =`;
    expect(await typeErrorsOf(withCondition(store))).toEqual(["TS100014"]);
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

describe("the globals of threads", () => {
  const names = ["Thread", "Lock", "Condition", "ThreadLocal", "ConcurrentAccessError"];
  const flag = "--compile-exec-argv=--useJSThreads";
  const start = `new Thread(() => {}).join();`;
  const readOnly = "built-in objects are read-only in a compiled executable";
  const hint = `is a built-in because the program has threads. Use another name. Or, if it starts no thread, build without threads: don't pass --useJSThreads, and add \`${keepThreadsOff}\` without calling it`;

  // The names come from the environment, so that no build sees them.
  const envOfRun = { NAMES: names.join() };
  const tryEach = (write: string) => `
    for (const name of process.env.NAMES.split(",")) {
      const before = globalThis[name];
      try { ${write}; } catch (error) { console.log(String(error).split(" (bun compile")[0]); }
      if (globalThis[name] !== before) console.log("replaced", name);
    }`;
  const store = tryEach(`globalThis[name] = Map`);
  const refusals = (text: string) => names.map(name => `${text.replaceAll("NAME", name)}. ${name} ${hint}`).join("\n");
  const refused = refusals(`TypeError: Cannot assign to NAME because ${readOnly}`);
  const replaced = names.map(name => `replaced ${name}`).join("\n");

  const outputOfCommand = (args: string[], files: Files) =>
    slot(async () => {
      using dir = tempDir("aot-has-threads", files);
      const { stdout, stderr, exitCode } = await spawned([bunExe(), ...args], String(dir), { ...env, ...envOfRun });
      expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
      return stdout.replace(/^bun test .*/, "").trim();
    });

  test.concurrent.each([
    ...names.map(name => [`globalThis.${name} = class {};`, "error: TS100014: this assignment always throws"]),
    [`delete globalThis.Lock;`, "error: TS100014: this assignment always throws"],
    [`Object.assign(globalThis, { Lock: class {} });`, "warn: TS100014: this assignment throws if it runs"],
    [`Reflect.set(globalThis, "Lock", class {});`, "warn: TS100014: this assignment has no effect"],
  ])("are reported at %s", (write, diagnostic) =>
    slot(async () => {
      const files = { "main.mjs": write };
      using dir = tempDir("aot-has-threads", files);
      const { stderr } = await compile(String(dir), files, { flags: [flag] });
      expect(stderr.match(/^(error: TS|warn: TS|note: ).*/gm)).toEqual([
        `${diagnostic}: ${readOnly}`,
        `note: ${names.findLast(name => write.includes(name))} ${hint}`,
      ]);
    }),
  );

  const constant = "Cannot declare 'NAME': compiled code treats the global 'NAME' as a constant, so";
  test.concurrent.each([
    [`globalThis[name] = Map`, refused],
    [`Object.defineProperty(globalThis, name, { get: () => Map })`, refused],
    [`Atomics.store(globalThis, name, Map)`, refused],
    [`new Thread(() => { globalThis[name] = Map; }).join()`, refused],
    [`new Function(name + " = Map")()`, refused],
    [`delete globalThis[name]`, refusals(`TypeError: Cannot delete NAME because ${readOnly}`)],
    [
      `(0, eval)("function " + name + "() {}")`,
      refusals(`TypeError: ${constant} code from a string can't replace it with a top-level function`),
    ],
    [
      `require("node:vm").runInThisContext("class " + name + " {}")`,
      refusals(`SyntaxError: ${constant} a script can't shadow it with a top-level let, const or class`),
    ],
  ])("refuse %s", async (write, expected) => {
    expect(await outputOf({ "main.js": start + tryEach(write) }, { envOfRun })).toBe(expected);
  });

  test.concurrent.each([[[flag]], [[flag, "--aot-allow-code-from-disk"]], [[flag, "--aot-testing=ShareEverything"]]])(
    "are read-only in a program that names none of them, with %j",
    async flags => expect(await outputOf({ "main.js": store }, { flags, envOfRun })).toBe(refused),
  );

  test.concurrent("are read-only in a Worker", async () => {
    const files = { "main.js": `${start} new Worker(new URL("./worker.js", import.meta.url));`, "worker.js": store };
    expect(await outputOf(files, { envOfRun })).toBe(refused);
  });

  test.concurrent("are the only ones whose error mentions threads", async () => {
    expect(await outputOf({ "main.js": start + store }, { envOfRun: { NAMES: "Object" } })).toBe(
      `TypeError: Cannot assign to Object because ${readOnly}`,
    );
  });

  test.concurrent("are the program's own once it does what the error says", async () => {
    const main = `${store} new Thread();`;
    expect(await outputOf({ "main.js": main + keepThreadsOff }, { envOfRun })).toBe(replaced);
    expect(await hasThreads(`if ("Thread" in globalThis) ${start} ${keepThreadsOff}`)).toBe(false);
  });

  test.concurrent("keep their attributes", async () => {
    const write = `Object.defineProperties(globalThis, { Thread: { value: Thread, ...{ enumerable: true } } })`;
    expect(await outputOf({ "main.js": tryEach(write) }, { envOfRun: { NAMES: "Thread" } })).toBe(
      refused.split("\n")[0],
    );
  });

  test.concurrent("are not taken to be there in a program without threads", async () => {
    const files = {
      "main.js": `
        var __importDefault = globalThis.Lock
          ? function (mod) { return (mod && mod.__esModule) ? mod : { "default": mod }; }
          : function (mod) { return { default: "fallback" }; };
        const dependency = __importDefault(require("./dependency.js"));
        console.log(dependency.default);`,
      "dependency.js": `Object.defineProperty(exports, "__esModule", { value: true }); exports.default = "real";`,
    };
    expect(await outputOf(files)).toBe("fallback");
  });

  test.concurrent("are hidden by the classes of a module", async () => {
    const files = {
      "main.js": `
        import { Lock } from "./lock.js";
        class Thread { isOwn = true; }
        console.log(new Thread().isOwn, new Lock().isOwn, new globalThis.Thread(() => 1).join());`,
      "lock.js": `export class Lock { isOwn = true; }`,
    };
    expect(await outputOf(files)).toBe("true true 1");
  });

  test.concurrent.each([
    [["run", "--aot", "--useJSThreads"], refused],
    [["run", "--aot"], replaced],
    [["run", "--useJSThreads"], replaced],
  ])("under bun %j", async (args, expected) => {
    expect(await outputOfCommand([...args, "main.js"], { "main.js": store })).toBe(expected);
  });

  const hintInTests = `${hint}. If other test files turn threads on, run the tests that load this code apart from those, without --useJSThreads`;

  test.concurrent("are the product's own in a test run without the file that uses Thread", async () => {
    const files = {
      "package.json": `{ "name": "product", "main": "main.js" }`,
      "main.js": `globalThis.Lock = class { isOwn = true; }; export const lock = new Lock();`,
      "lock.test.js": `import { lock } from "./main.js"; test("lock", () => console.log(lock.isOwn));`,
      "thread.test.js": `test("thread", () => console.log(new Thread(() => 1).join()));`,
    };
    await slot(async () => {
      using dir = tempDir("aot-has-threads", files);
      const { stderr, exitCode } = await spawned([bunExe(), "test", "--aot"], String(dir), env);
      expect(stderr).toContain(`note: Lock ${hintInTests}`);
      expect(stderr).toContain(`TypeError: Cannot assign to Lock because ${readOnly}. Lock ${hintInTests}`);
      expect(exitCode).toBe(1);
    });
    expect(await outputOfCommand(["test", "--aot", "lock.test.js"], files)).toBe("true");
    expect(await outputOfCommand(["test", "--aot", "thread.test.js"], files)).toBe("1");
  });

  test.concurrent.each([
    ["main.js", `delete globalThis[name]`],
    ["main.js", `(0, eval)("function " + name + "() {}")`],
    ["main.js", `require("node:vm").runInThisContext("class " + name + " {}")`],
    ["main.test.js", `(0, eval)("function " + name + "() {}")`],
    ["main.test.js", `require("node:vm").runInThisContext("class " + name + " {}")`],
  ])("suggest a separate test run to %s at %s", async (file, write) => {
    const files: Files = {
      "package.json": `{ "name": "product", "main": "main.js" }`,
      "main.js": `export {};`,
      "main.test.js": `import "./main.js"; test("thread", () => { ${start} });`,
    };
    // Not tryEach(): its globalThis[name] in a test would unlock the globals.
    files[file] += `
      for (const name of process.env.NAMES.split(",")) try { ${write}; } catch (error) { console.log(error.message); }`;
    const lines = (await outputOfCommand(["test", "--aot"], files)).split("\n");
    expect(lines).toEqual(names.map(name => expect.stringContaining(`. ${name} ${hintInTests}`)));
  });

  test.concurrent.each([
    ["with threads, only a test", ["--useJSThreads"], refused.replaceAll(hint, hintInTests)],
    ["without threads, any file", [], replaced],
  ])("in compiled tests %s replaces them", async (_, flags, expected) => {
    const files = {
      "package.json": `{ "name": "product", "main": "main.js" }`,
      "main.js": `export function store() { ${store} } export const read = () => [${names}];`,
      "main.test.js": `
        import { expect, test } from "bun:test";
        import { read, store } from "./main.js";
        test("replaces", () => {
          store();
          ${names.map(name => `globalThis.${name} = Set;`).join(" ")}
          expect(read()).toEqual([Set, Set, Set, Set, Set]);
        });`,
    };
    expect(await outputOfCommand(["test", "--aot", ...flags], files)).toBe(expected);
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

test.concurrent.each([
  [`const word = /a/g; function count(s) { while (word.exec(s)); word.test(s); } new Thread(count, "a");`, 1],
  [`const word = /a/y; class A { has(s) { return word.test(s); } } new Thread(() => new A().has("a"));`, 1],
  [`const word = /a/g; new Thread(s => word.exec(s), "a"); // bun-ignore TS100702`, 0],
  [`const word = /a/g; new Thread(s => { word.lastIndex = 0; while (word.exec(s)); }, "a");`, 0],
  [`const word = /a/g; new Thread(s => [...s.matchAll(word), s.replace(word, "")], "a");`, 0],
  [`for (const s of "ab") { const word = /a/g; new Thread(() => word.exec(s)); }`, 0],
  [`import { find } from "words"; new Thread(find, "a");`, 0],
  [`const word = /a/i; new Thread(s => word.exec(s), "a");`, 0],
  [`new Thread(s => { const word = /a/g; [s].map(s => word.exec(s)); }, "a");`, 0],
  [`export {}; const word = /a/g; function unused() { word.exec(""); } word.exec("a"); new Thread(() => {});`, 0],
  [`const word = /a/g; new Lock().hold(() => word.exec("a"));`, 0],
  [`const word = /a/g; process.argv.map(s => word.exec(s));`, 0],
])("the warnings about a shared lastIndex in %s are %d", (main, count) =>
  slot(async () => {
    const words = `const word = /a/g; export const find = s => word.exec(s);`;
    const files = { "main.js": main, "node_modules/words/index.js": words };
    using dir = tempDir("aot-has-threads", files);
    const result = await compile(String(dir), files, { flags: ["--aot-testing=NoExecutable"] });
    built(result);
    expect(result.stderr.match(/^warn: [^,]*/gm) ?? []).toEqual(
      Array(count).fill("warn: TS100702: Threads share the lastIndex of word"),
    );
  }),
);

describe("a Lock without a Thread", () => {
  // Spelling "Thread" would count as a test for threads.
  const probe = `\nconsole.log(typeof ConcurrentAccessError === "function");`;

  test.concurrent.each([
    [`new Lock().hold(() => {});`, true],
    [`new globalThis.Condition().notify();`, true],
    [`import { existsSync } from "node:fs"; new (class extends ThreadLocal {})().value = existsSync(".");`, true],
    [`export {}; function unused() { new Lock(); } Atomics.load(new Int32Array(1), 0);`, false],
    [`if (typeof Lock === "function") new Lock();`, false],
    [`${keepThreadsOff} if (process.argv[9]) new Lock();`, false],
    [`globalThis.Condition = Map; if (process.argv[9]) new Lock();`, false],
  ])("%s has threads: %p", async (main, expected) => {
    expect(await outputOf({ "main.js": main + probe })).toBe(String(expected));
  });

  test.concurrent.each(["esnext", "dom"])("has its type beside the library %s", async library => {
    const main = `const n: number = new Lock().hold(() => 1); console.log(n);`;
    const tsconfig = JSON.stringify({ compilerOptions: { strict: true, lib: ["esnext", library] } });
    expect(await outputOf({ "main.ts": main, "tsconfig.json": tsconfig })).toBe("1");
  });

  test.concurrent.each([
    `globalThis.Lock ??= Own;`,
    `Lock = Own;`,
    `globalThis[name] = Own;`,
    `global[name] ??= Own;`,
    `self[name] ??= Own;`,
    `Object.assign(globalThis, { [name]: Own });`,
    `Object.defineProperty(globalThis, name, { value: Own });`,
    `Reflect.set(globalThis, name, Own);`,
    `(root => { root[name] = Own; })(globalThis);`,
    `(function () { this[name] = Own; })();`,
    `Function("return this")()[name] = Own;`,
    `(() => {}).constructor("return this")()[name] = Own;`,
    `require("node:vm").runInThisContext("value => " + name + " = value")(Own);`,
  ])("stays the program's own after %s", async store => {
    const files = {
      "main.js": `import "./own.cjs"; console.log(new Lock().isOwn);` + probe,
      "own.cjs": `module.exports = {}; class Own { isOwn = true; } const name = "kcoL".split("").reverse().join(""); ${store}`,
    };
    expect(await outputOf(files)).toBe("true\nfalse");
  });

  test.concurrent("leaves threads on where it has lent types to other code", async () => {
    const main = `export {}; function unused() { new Lock(); } console.log(Atomics.add({ n: 1 }, "n", 1));`;
    expect(await outputOf({ "main.ts": main })).toBe("1");
  });

  test.concurrent("may come from a preload", async () => {
    const files = { "main.js": `if (process.argv[9]) new Lock();` + probe };
    expect(await outputOf(files, { flags: ["--compile-inspector"] })).toBe("false");
  });

  test.concurrent("stays that of an external package", async () => {
    const files = {
      "main.js": `import "own"; console.log(new Lock().isOwn);`,
      "node_modules/own/index.js": `globalThis.Lock ??= class { isOwn = true; };`,
    };
    expect(await outputOf(files, { flags: ["--external", "own"] })).toBe("true");
  });
});

describe("a class that needs threads", () => {
  const mayDefineAnything = `globalThis[process.argv[9]] = Map;`;
  const warningsOf = (main: string, other = "", flags: string[] = []) =>
    slot(async () => {
      const files = { "main.js": `import "other";\n${main}`, "node_modules/other/index.js": other };
      using dir = tempDir("aot-has-threads", files);
      const result = await compile(String(dir), files, { flags: ["--aot-testing=NoExecutable", ...flags] });
      built(result);
      return result.stderr.match(/^warn: .*|\w+\.js:\d+/gm) ?? [];
    });

  test.concurrent.each([
    [`new Lock();\nnew Lock();`, `new Lock(); ${mayDefineAnything}`, "Lock", "main.js:2"],
    [`new globalThis.Condition(); ${mayDefineAnything}`, `exports.Condition = Map;`, "Condition", "main.js:2"],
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
  ])("is not in %s", async main => expect(await warningsOf(main, mayDefineAnything)).toEqual([]));

  test.concurrent.each([
    `module.exports = {}; Lock = Map;`,
    `module.exports = {}; (function () { this.Lock = Map; })();`,
    `Object.assign(globalThis, { Lock: Map });`,
    `for (const name of ["Lock"]) global[name] ??= Map;`,
  ])("is not beside %s", async other => expect(await warningsOf(`new Lock();`, other)).toEqual([]));

  test.concurrent.each(["--compile-exec-argv=--useJSThreads", "--define=Lock=Map"])("is not with %s", async flag => {
    expect(await warningsOf(`new Lock();`, mayDefineAnything, [flag])).toEqual([]);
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
    ["are not there without threads", `export const Local = ThreadLocal;`, ["TS2304"]],
    ["let a ThreadLocal hold anything", uses + `const l = new ThreadLocal(); l.value = []; l.value.push(1);`, []],
    ["keep the argument of a ThreadLocal", uses + `new ThreadLocal<number>().value = "";`, ["TS2322"]],
    ["come with another class", `export const local = new ThreadLocal();`, []],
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
      ["TS100014"],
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
    `${dom}import "probe"; ${webLock}`,
    `${dom}import "pool"; ${webLock}`,
    `${dom}console.log(typeof Thread); ${webLock}`,
    `import "./thread.js"; console.log(new Thread(() => 1).join());`,
  ])("stay out of a program that starts no thread: %j", async main => {
    expect(await typeErrorsOf({ "main.ts": main, ...helpers })).toEqual([]);
  });

  test.concurrent("do not hide that a dependency's threads make a global read-only", async () => {
    const main = `import "pool"; import { condition } from "./condition.js"; console.log(condition.title);`;
    expect(await typeErrorsOf({ "main.ts": main, ...helpers })).toEqual(["TS100014"]);
    expect(await outputOf({ "main.ts": main + keepThreadsOff, ...helpers })).toBe("a");
  });

  test.concurrent.each(["main.ts", "main.js"])("come with the flag in %s", async name => {
    const files = { [name]: `// @ts-check\nexport const local = new ThreadLocal(); ${keepThreadsOff}` };
    expect(await typeErrorsOf(files, ["--compile-exec-argv=--useJSThreads"])).toEqual([]);
  });

  test.concurrent.each([
    [`${dom}export const n: number = new Lock().hold(() => 1);`, []],
    [`${dom}export const n: string = new Lock().hold(() => 1);`, ["TS2322"]],
    [`Atomics.add({ n: 0 }, "n", 1);`, []],
    [`${dom}Atomics.add({ n: 0 }, "n", 1); ${webLock}`, []],
  ])("are added to those of a library with the flag: %j", async (main, expected) => {
    expect(await typeErrorsOf({ "main.ts": main + keepThreadsOff }, ["--compile-exec-argv=--useJSThreads"])).toEqual(
      expected,
    );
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
