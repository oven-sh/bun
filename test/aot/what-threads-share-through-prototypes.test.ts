// Ways from one thread to another through prototypes. harness/sharing.ts says how the programs are checked.
import { expect } from "bun:test";
import { bunEnv, bunExe, compileFixture, isMacOS, isWindows, tempDir } from "harness";
import { join } from "path";
import "./hardened"; // Declares "locked environment".
import { without } from "./harness/capabilities";
import { slot, spawned } from "./harness/commands";
import {
  analyze,
  analyzeAsIs,
  inBothModes,
  isExact,
  lose,
  nothingAdded,
  passed,
  withLog,
  type HeadsAndBodies,
} from "./harness/sharing";
import { describe, test } from "./supported";

inBothModes("the library on a thread", flags => {
  const wide: HeadsAndBodies = {
    "the prototype of an instance": [
      `Object.getPrototypeOf(new EventEmitter()).eventNames = note;`,
      `new EventEmitter().eventNames();`,
    ],
    "a method that is called on a prototype": [
      `Object.getPrototypeOf(new EventEmitter()).on("note", note);`,
      `Object.getPrototypeOf(new EventEmitter()).emit("note");`,
    ],
    "a method that is called on what a computed name finds": [
      `const name = "__PROTO__".toLowerCase(); new EventEmitter()[name].on("note", note);`,
      `new EventEmitter()[name].emit("note");`,
    ],
    "an element that is pushed on a prototype of the program": [
      `${lose} class List extends Array {} lose(new List()).__proto__.push(log);`,
      `new List()[0].push(1); // shared`,
    ],
    "an object that a getter leaves on a prototype": [
      `import { ServerResponse } from "node:http"; ServerResponse.prototype.socket.on("note", note);`,
      `ServerResponse.prototype.socket.emit("note");`,
    ],
    "an object that a getter leaves on the prototype of an instance": [
      `import { ServerResponse } from "node:http"; new ServerResponse({}).__proto__.socket.on("note", note);`,
      `new ServerResponse({}).__proto__.socket.emit("note");`,
    ],
    "a list that a class of the library has": [
      `import { PerformanceObserver } from "node:perf_hooks"; const list = PerformanceObserver.supportedEntryTypes; list.push(note);`,
      `list.at(-1)();`,
    ],
    "a property of a method": [`new EventEmitter().on.kept = log;`, `new EventEmitter().on.kept.push(1); // shared`],
    "a property that threads give to a method": [
      ``,
      `note(); new EventEmitter().on.kept ??= own;
      own.push(1); // shared`,
    ],
    "a method that is added to a built-in": [`Array.prototype.note = note;`, `new EventEmitter().eventNames().note();`],
    "the prototype of the environment": [
      `Object.setPrototypeOf(process.env, { kept: log });`,
      `process.env.kept.push(1); // shared`,
    ],
    "a method that is borrowed for standard output": [
      `Reflect.apply(EventEmitter.prototype.on, process.stdout, ["note", note]);`,
      `process.stdout.emit("note");`,
    ],
    "a function that a listener asks for its prototype": [
      `function work() {} work.limit = 1;`,
      `note(); new EventEmitter().on("note", it =>
        it.prototype // shared
      ).emit("note", work);
      own.push(work.limit); // shared`,
    ],
    "a flag on a prototype": [
      `setImmediate(() => (EventEmitter.prototype.stop = true));`,
      `note(); const mine = new EventEmitter();
      while (!mine.stop); // shared`,
    ],
    "a primitive on a method": [
      `setImmediate(() =>
        new EventEmitter().on.count); // shared`,
      `note(); const { on } = new EventEmitter(); on.count = 1; delete on.count;`,
    ],
  };
  test.each(Object.keys(wide))("shares what goes through %s", async name => {
    expect(await analyze(withLog(wide[name]), ...flags)).toMatchObject({ missed: [], run: passed });
  });
});

describe.concurrent("a name that the program adds to a locked built-in", () => {
  const onTwoThreads = (head: string, body: string) => `${lose}
    const log = [];
    const note = () => log.push(1); // shared
    ${head}
    for (const thread of [0, 1].map(() => new Thread(() => {
      ${body}
    }))) thread.join();
    console.log(log.length > 0);`;
  const defines = (holder: string, name: string, descriptor: string) =>
    `Object.defineProperty(${holder}, "${name}", { ${descriptor}, configurable: true });`;

  test("shares nothing by itself", async () => {
    const program = `${defines("Function.prototype", "once", "value() { return this; }")}
      const own = [];
      const thread = new Thread(() => [].push(1));
      (() => own.push(1)).once()();
      console.log(thread.join() === own.length);`;
    expect(await analyze(program)).toEqual({ missed: [], needless: [], untracked: [], run: passed });
  });

  test.each([
    [
      "a method under a name that the host has too",
      defines("Function.prototype", "once", "value: note"),
      `(() => {}).once();`,
    ],
    ["a method under a name of its own", `Array.prototype.madeUp = note;`, `[].madeUp();`],
    ["a method of a primitive", `String.prototype.once = note;`, `"a".once();`],
    ["a method of a built-in function", `Function.prototype.once = note;`, `Math.abs.once();`],
    ["a static function", `Promise.once = note;`, `Promise.once();`],
    ["a getter", defines("Array.prototype", "once", "get: note"), `[].once;`],
    ["a setter", defines("Array.prototype", "once", "set: note"), `[].once = 1;`],
    ["a computed key", `Array.prototype.once = note;`, `[]["onc" + String.fromCharCode(101)]();`],
    ["an enumeration", `Array.prototype.once = note;`, `for (const key in []) [][key]();`],
    ["an option that the engine reads", defines("Array.prototype", "cause", "get: note"), `new Error("", []);`],
    [
      "a store to the holder as an untracked value",
      `Array.prototype.once = 1; lose(Array.prototype).once = note;`,
      `[].once();`,
    ],
    ["a store by a thread", ``, `(Array.prototype.once ??= []).push(note()); // shared`],
  ])("is followed through %s", async (_, head, body) => {
    expect(await analyze(onTwoThreads(head, body))).toMatchObject({ missed: [], run: passed });
  });
});

describe.concurrent("what is stored on a built-in", () => {
  // By index, because a call on what the analysis takes for a primitive is untracked code, which would hide the mistake.
  const races = (store: string, read: string) => `const list = [];
    ${store};
    const same = ${read};
    const thread = new Thread(() => void (same[1] = 1)); // shared
    list[0] = 0; // shared
    thread.join();
    console.log(list.length === 2);`;

  test.each([
    [`${lose} Object.box = list`, `lose({ __proto__: Object }).box`],
    [`Promise.box = list`, `Bun.$.ShellPromise.box`],
    [`WebAssembly.compile.box = list`, `Object.values(WebAssembly).find(it => it.box).box`],
    [`({ ...WebAssembly }).compile.box = list`, `WebAssembly.compile.box`],
    [`Object.entries(WebAssembly.Module).forEach(it => it[1].box = list)`, `WebAssembly.Module.exports.box`],
  ])("by %s is found by %s", async (store, read) => {
    expect(await analyze(races(store, read))).toMatchObject({ missed: [], run: passed });
  });

  // On Windows an addon needs an import library.
  test.skipIf(isWindows || !!without("C compiler")).each([
    [`Map.box = list`, `addon.exports.it.box`],
    [`addon.exports.it.box = list`, `Map.box`],
    [`addon.exports.box = list`, `Map.added.box`],
    [`addon.exports.box = list`, `({ ...Map }).added.box`],
  ])("by %s is found by %s", async (store, read) => {
    using dir = tempDir("addon-with-a-built-in", {
      "addon.c": `int napi_get_global(void*, void**);
        int napi_get_named_property(void*, void*, const char*, void**);
        int napi_set_named_property(void*, void*, const char*, void*);
        void* napi_register_module_v1(void* env, void* exports) {
          void *global, *map;
          napi_get_global(env, &global);
          napi_get_named_property(env, global, "Map", &map);
          napi_set_named_property(env, exports, "it", map);
          napi_set_named_property(env, map, "added", exports);
          return exports;
        }`,
    });
    const flags = isMacOS ? ["-undefined", "dynamic_lookup"] : [];
    const path = JSON.stringify(compileFixture(join(String(dir), "addon.c"), { flags }));
    const program = races(`const addon = { exports: {} }; process.dlopen(addon, ${path}); ${store}`, read);
    expect(await analyzeAsIs(program)).toMatchObject({ missed: [], run: passed });
  });

  test.each([
    ["Array.prototype", `${lose} lose({}).__lookupGetter__("__proto__").call([]).box = list`],
    [
      "({}).valueOf",
      `import Emitter from "node:events"; const it = new Emitter(); it._events = {}; it.rawListeners("valueOf")[0].box = list`,
    ],
  ])("is found on %s, which native code or the library has handed out", async (holder, store) => {
    expect(await analyze(races(store, `${holder}.box`))).toMatchObject({ missed: [], run: passed });
  });

  const head = `import { _extend, inherits } from "node:util"; ${lose} class Own { method() {} }
    const above = object => lose({}).__lookupGetter__("__proto__").call(object); let found;`;
  const hooks = `_extend(above(TypeError), { ["prepare Stack Trace".replaceAll(" ", "")]: error => found = error.cause })`;
  test.each([
    [`above(new Own()).box = list`, `Own.prototype.box`],
    [`_extend(above(new Own()), { box: list })`, `new Own().box`],
    [`_extend(lose(Reflect.get)(new Own(), "method"), { box: list })`, `Own.prototype.method.box`],
    [`_extend(above(new Set()), { box: list })`, `Set.prototype.box`],
    [`_extend(above(TypeError), { stackTraceLimit: list })`, `Error.stackTraceLimit`],
    [`_extend(above(new Error()), { message: list })`, `new Error().message`],
    [`_extend(above(new Error()), { cause: list })`, `new Error().cause`],
    [
      `process.on("unhandledRejection", (_, it) => { it.box = list; found = true; }); const promise = Promise.reject(1); while (!found) await Bun.sleep(1)`,
      `({ ...promise }).box`,
    ],
    [hooks, `(Error.captureStackTrace({ cause: list }), found)`],
    [hooks, `("stack" in Object.create(new Error("", { cause: list })), found)`],
    [`_extend(Bun.peek.call, { box: list })`, `Function.prototype.call.box`],
    [
      `const view = new Uint8Array(1); inherits({ prototype: view }, { prototype: { undefined: list } })`,
      `view[[][0]]`,
    ],
    [hooks, `(Object.getOwnPropertyNames(new Error("", { cause: list })), found)`],
  ])("or on a prototype by %s is found by %s", async (store, read) => {
    expect(await analyzeAsIs(races(head + store, read))).toMatchObject({ missed: [], run: passed });
  });

  test("does not race with the length of an array", async () => {
    const result = await analyze(`import Emitter from "node:events"; process.env.TZ = "UTC";
      const list = new Thread(() => (new Emitter().emit("a"), [])).join(); // either
      for (let i = 0; i < 10; i++) list.push(i);
      while (list.length > 1) list.pop();
      console.log(list[0] === 0); // either`);
    expect(result).toMatchObject({ needless: [], run: passed });
  });

  // Neither can race. This is the price of the cases above, which an exception for these has to keep passing.
  test.each([
    ["a prototype that the console reads", `if (process.argv[9]) console.log(index);`, `process.env.TZ = "UTC";`],
    ["an entry of a dictionary", `for (const word of Date().split(" ")) (all[word] ??= {}).index = index;`, ``],
  ])("may be what is stored on %s", async (_, store, rest) => {
    const reads = (head: string) =>
      analyze(`const index = new Map([[0, true]]), all = {};
      ${head} ${rest}
      console.log(new Thread(() => index.get(0)).join());`);
    expect(await reads("")).toEqual({ missed: [], needless: [], untracked: [], run: passed });
    expect(await reads(store)).toMatchObject({ untracked: expect.arrayContaining([expect.any(String)]), run: passed });
  });

  test("is called by what inspects an instance", async () => {
    const program = `WebAssembly.Memory.prototype.grow[Symbol.for("nodejs.util.inspect.custom")] = () => "hooked";
      console.log(new Thread(() => Bun.inspect(new WebAssembly.Memory({ initial: 1 }))).join().includes("hooked"));`;
    expect(await analyze(program)).toMatchObject({ run: passed });
  });

  test("is called by what enumerates the holder", async () => {
    const program = `WebAssembly.compile.toJSON = () => true;
      console.log(JSON.parse(new Thread(() => JSON.stringify(WebAssembly)).join()).compile);`;
    expect(await analyze(program)).toMatchObject({ run: passed });
  });
});

describe.concurrent("code that the build does not see", () => {
  const skipped = "not analyzed, so everything counts as shared: ";
  const addon = `${skipped}the program may load a native addon`;
  const library = `${skipped}the program may both load a native library and evaluate text`;
  const lists = `${skipped}the program may call getProtectedObjects()`;
  test.each([
    [`if (process.argv[9]) process.dlopen({}, "a.node");`, `${addon} at main.mjs:1:`, []],
    [`if (process.argv[9]) require("./a.node");`, `${addon} at a.node:1:`, []],
    [`import { cc } from "bun:ffi"; if (process.argv[9]) cc({ source: "a.c", symbols: {} });`, addon, []],
    [`import { dlopen } from "node:process"; if (process.argv[9]) dlopen({}, process.argv[9]);`, addon, []],
    [`import path from "./a.node" with { type: "file" }; require(path);`, addon, []],
    [`import { getProtectedObjects } from "bun:jsc"; getProtectedObjects();`, lists, []],
    [`process.getBuiltinModule("bun:jsc").getProtectedObjects();`, lists, []],
    [`import jsc from "bun:jsc"; ${lose} if (process.argv[9]) lose(jsc)[process.argv[9]]();`, lists, []],
    [`import(process.argv[9]);`, `${skipped}the program loads code from disk`, ["--aot-allow-code-from-disk"]],
    [`import "other";`, `${skipped}the program loads code from disk`, ["--external=other"]],
    [``, `${skipped}the executable allows a debugger`, ["--compile-inspector"]],
    [``, `${skipped}the analysis is turned off`, ["--aot-testing=ShareEverything"]],
    [`if (process.argv[9]) (0, eval)(process.argv[9]);`, "none", []],
    [`new (JSON.parse(process.argv[9]).constructor)(1);`, "none", []],
    [`console.log(globalThis[process.argv[9]]);`, "none", []],
    [`require(process.argv[9]);`, "none", []],
    [`process.emit("any");`, "none", []],
    [`import { dlopen } from "bun:ffi"; dlopen("a", (0, eval)(process.argv[9]));`, library, []],
    [`new (class extends (0, eval)(process.argv[9]) { it = super.loadExtension("a"); })();`, library, []],
    [`(0, eval)(process.argv[9]).setCustomSQLite("a");`, library, []],
    [`Bun.FFI.linkSymbols({}); (0, eval)(process.argv[9]);`, library, []],
    [`import { FFI } from "bun"; FFI.linkSymbols({}); (0, eval)(process.argv[9]);`, library, []],
    [`(0, eval)(process.argv[9]).loadExtension("a");`, library, []],
    [`process.emit("Thread " + process.pid, "Thread 1 is done", "on a Thread.");`, "none", []],
    [`import about from "./about.json"; (0, eval)(about[process.argv[9]] + "ThreadPool");`, "none", []],
    [`import { dlopen } from "bun:ffi"; if (process.argv[9]) dlopen("a", { a: {} });`, "none", []],
    [`import { heapSize } from "bun:jsc"; heapSize();`, "none", []],
    [
      `import http from "node:http"; import fs from "node:fs"; http.createServer(() => fs.readFileSync("a"));`,
      "none",
      [],
    ],
  ])("%s is reported as: %s", async (head, report, flags) => {
    using dir = tempDir("unseen-code", {
      "main.mjs": `${head} new Thread(() => {}).join();`,
      "a.node": "not a library",
      "about.json": `{ "description": "Writes to a Worker Thread" }`,
    });
    const cmd = [bunExe(), "compile", "main.mjs", ...flags, "--explain=sharing", "--outfile=main.exe"];
    const { stdout, stderr, exitCode } = await slot(() => spawned(cmd, String(dir), bunEnv));
    expect(stdout + stderr).toContain(`sharing: ${report}`);
    expect(exitCode).toBe(0);
  });

  const hidden = (text: string) => `atob("${btoa(text)}")`;
  const evaluated = (text: string) => `(0, eval)(${hidden(text)})`;
  const protectedObjects = evaluated(`process.getBuiltinModule("bun:jsc").getProtectedObjects()`);

  const dlopen = `process.dlopen({ exports: {} }, "./missing")`;
  const start = `new Thread(() => {}).join();`;
  const bunSqlite = `import { Database } from "bun:sqlite"; ${start}`;
  const nodeSqlite = `new (process.getBuiltinModule("node:sqlite").DatabaseSync)(":memory:", { allowExtension: true })`;
  const refused = (name: string) =>
    `ERR_CODE_NOT_COMPILED Cannot use ${name}: the build worked out what threads share without seeing this use. Use it by name in compiled code that can run.`;
  const failed = "ERR_DLOPEN_FAILED";
  test.each([
    ["by evaluated text", start, evaluated(dlopen), refused("process.dlopen()")],
    [
      "by a computed name",
      start,
      `process[${hidden("dlopen")}]({ exports: {} }, "./missing")`,
      refused("process.dlopen()"),
    ],
    [
      "by the receiver of a listener, beside bun:ffi",
      `import "bun:ffi"; ${start} let found; process.on("newListener", function () { found = this; }); process.on("any", () => {});`,
      `found[${hidden("dlopen")}]({ exports: {} }, "./missing")`,
      refused("process.dlopen()"),
    ],
    ["by Bun.FFI.dlopen()", start, evaluated(`Bun.FFI.dlopen("./missing", { f: {} })`), refused("Bun.FFI")],
    ["by Bun.FFI.linkSymbols()", start, evaluated(`Bun.FFI.linkSymbols({})`), refused("Bun.FFI")],
    ["by Bun.FFI.cfunction()", start, evaluated(`Bun.FFI.cfunction({})`), refused("Bun.FFI")],
    [
      "by bun:sqlite",
      bunSqlite,
      `${evaluated(`db => db.loadExtension("./missing")`)}(new Database())`,
      refused("loadExtension()"),
    ],
    // Only macOS loads SQLite as a library, and the one of the system has no extensions.
    isMacOS
      ? [
          "by setCustomSQLite()",
          bunSqlite,
          `${evaluated(`it => it.setCustomSQLite("./missing")`)}(Database)`,
          refused("setCustomSQLite()"),
        ]
      : ["by node:sqlite", start, evaluated(`${nodeSqlite}.loadExtension("./missing")`), refused("loadExtension()")],
    ["beside a load that the build sees", `${start} if (process.argv[9]) ${dlopen};`, evaluated(dlopen), failed],
    ["by name, of an untracked process", start, `${evaluated("this")}.${dlopen}`, failed],
    ["by Reflect.get()", start, `Reflect.get(process, "dlopen")({ exports: {} }, "./missing")`, failed],
    ["by require.extensions", start, `require.extensions[".node"]({ exports: {} }, "./missing")`, failed],
    ["by bun:ffi in sight", `import { dlopen } from "bun:ffi"; ${start}`, `dlopen("./missing", { f: {} })`, failed],
    ["without threads", "", evaluated(dlopen), failed],
  ])("loads native code only if the build sees a load: %s", async (_, head, load, printed) => {
    using dir = tempDir("unseen-addon", {
      "main.mjs": `${head} try { ${load}; } catch (error) { console.log(error.code, error.message); }`,
    });
    const spawn = (...cmd: string[]) => slot(() => spawned(cmd, String(dir), bunEnv));
    expect(await spawn(bunExe(), "compile", "main.mjs", "--outfile=main.exe")).toMatchObject({ exitCode: 0 });
    expect(await spawn(join(String(dir), "main.exe"))).toMatchObject({
      stdout: expect.stringContaining(printed),
      exitCode: 0,
    });
  });

  test("cannot list the objects that the host keeps alive", async () => {
    const result = await analyze(`new Thread(() => {}).join();
      try { ${protectedObjects}; } catch (error) { console.log(error.code, error.message); }`);
    expect(result.run).toEqual({
      ...passed,
      stdout: `ERR_CODE_NOT_COMPILED Cannot use getProtectedObjects from bun:jsc: the build worked out what threads share without seeing this use. Import it from "bun:jsc" and call it by name in a file that the build compiles.\n`,
    });
  });

  test.each([
    ["has no threads", ""],
    [
      "calls that by name",
      `import { getProtectedObjects } from "bun:jsc"; new Thread(() => {}).join(); getProtectedObjects();`,
    ],
  ])("can list them in a program that %s", async (_, head) => {
    expect(await analyze(`${head} console.log(Array.isArray(${protectedObjects}));`)).toMatchObject({ run: passed });
  });

  test.each([
    `"return Thread;" + (process.argv[9] ?? "")`,
    `["return 1", "const T = Thread; return T"][Math.sign(process.pid)]`,
    "String.raw`return Thread`",
  ])("can start a thread if its text is %s", async text => {
    const result = await analyze(`new Thread(() => {}).join();
      const list = [], Found = new Function(${text})();
      const thread = new Found(() => void (list[1] = 1)); // shared
      list[0] = 0; // shared
      thread.join();
      console.log(list.length === 2);`);
    expect(result).toMatchObject({ missed: [], run: passed });
  });

  const writesBesideThread = (finds: string) => `const list = []; let same;
      ${finds};
      const thread = new Thread(() => void (same[1] = 1)); // shared
      list[0] = 0; // shared
      thread.join();
      console.log(list.length === 2);`;

  test.each([
    [`Error.prepareStackTrace = error => found(error.cause)`, `new Error("", { cause: list }).stack`],
    [`process.on("uncaughtException", found)`, `reportError(list)`],
    [`structuredClone = found`, `globalThis.gc?.(); structuredClone(list)`],
  ])("shares what it gets by %s", async (hook, use) => {
    const program = writesBesideThread(`${evaluated(`found => { ${hook}; }`)}(value => same = value); ${use}`);
    expect(await analyzeAsIs(program)).toMatchObject({ missed: [], run: passed });
  });

  test("is still analyzed if a thread runs it in thousands of places", async () => {
    const calls = Array.from({ length: 2100 }, () => "pass();").join("");
    const result = await analyzeAsIs(
      writesBesideThread(`const pass = ${evaluated("value => value")}; // either
        new Thread(() => { ${calls} }).join(); same = pass(list) // either
        const own = []; own[0] = 1`),
    );
    expect(result).toMatchObject({ missed: [], run: passed });
    expect(result.needless).not.toContain("const own = []; own[0] = 1;");
  });
});

describe.concurrent("a member that is replaced out of sight", () => {
  const head = `const event = new Event("any"); dispatchEvent(event);
    const root = event.target, get = (object, key) => root.Atomics.load(object, key), list = [];`;

  test.each([
    ["Thread.current", `get(root, "Thread"), "current"`, `Thread.current`],
    ["Date.prototype.toLocaleString", `get(root.Date, "prototype"), "toLocaleString"`, `Date.prototype.toLocaleString`],
  ])("cannot be %s, which the analysis has followed", async (name, place, use) => {
    const result = await analyze(`${head}
      const found = new Thread(() => ${use}).join();
      try { get(root.Object, "defineProperty")(${place}, { value: list }); }
      catch (error) { console.log(found !== list && error.message.startsWith("Cannot assign to ${name} ")); }`);
    expect(result).toMatchObject({ run: passed });
  });

  test.each(["globalThis.gc?.()", "global.gc && global.gc()", "lose(globalThis)"])(
    "is not Thread or Lock after %s",
    async before => {
      const result = await analyze(`${lose} ${before};
      const fib = n => n < 2 ? n : fib(n - 1) + fib(n - 2);
      console.log(new Thread(n => new Lock().hold(() => fib(n)), 10).join() === 55);`);
      expect(result).toEqual(isExact);
    },
  );

  test.each([
    [`lose(globalThis)[atob("${btoa("Lock")}")]`, /^Cannot assign to Lock .* as in Lock = value/],
    [`lose(globalThis)[atob("${btoa("Condition")}")]`, /^1\n$/],
    [`lose(globalThis).Lock`, /^1\n$/],
  ])("is refused only as a class of threads that the program uses: %s", async (place, printed) => {
    const result = await analyzeAsIs(`${lose} new Thread(() => new Lock().hold(() => {})).join();
      try { ${place} = 1; console.log(${place}); } catch (error) { console.log(error.message); }`);
    expect(result.run).toEqual({ ...passed, stdout: expect.stringMatching(printed) });
  });

  test("can be a class of threads in a program that is not analyzed", async () => {
    const program = `${lose} new Thread(() => new Lock().hold(() => {})).join();
      lose(globalThis)[atob("${btoa("Lock")}")] = true;
      console.log(Lock);`;
    expect(await analyzeAsIs(program, "--aot-testing=ShareEverything")).toMatchObject({ run: passed });
  });

  test("cannot be deleted from a constructor, to uncover what that inherits", async () => {
    const result = await analyze(`${head}
      const found = new Thread(() => Thread.current).join();
      console.log(!get(get(root, "Reflect"), "deleteProperty")(get(root, "Thread"), "current") && found !== list);`);
    expect(result).toMatchObject({ run: passed });
  });

  test("cannot be a method of a timer that the analysis has followed", async () => {
    const result = await analyze(`${head}
      const hasRef = new Thread(() => setTimeout(() => {}).hasRef()).join();
      const prototype = get(root.Object, "getPrototypeOf")(get(root, "setTimeout")(() => {}));
      try { get(root.Object, "defineProperty")(prototype, "hasRef", { value: list }); }
      catch (error) { console.log(hasRef && /^Cannot assign to .*hasRef /.test(error.message)); }`);
    expect(result).toMatchObject({ run: passed });
  });

  test.each([
    [`delete Object.getPrototypeOf(new Set()).union`, `new Set().union`],
    [`delete [[Math]].flat()[0].random`, `Math.random`],
    [`delete [[Math]].flat()[0][["ran", "dom"].join("")]`, `Math.random`],
    [`delete Object.getPrototypeOf(new CustomEvent("any", { detail: new Set() }).detail).union`, `new Set().union`],
    [`Reflect.deleteProperty(new WeakRef(Math).deref(), "random")`, `Math.random`],
  ])("can be deleted by %s", async (deletion, member) => {
    const result = await analyze(`console.log(${deletion} && new Thread(() => ${member} === undefined).join());`);
    expect(result).toMatchObject({ run: passed });
  });

  test("can be the console's, through its module", async () => {
    const result = await analyze(`import same from "node:console"; import { mock } from "node:test";
      const logger = process.argv[3] ? { warn() {} } : console;
      mock.method(same, "warn", value => console.log(value));
      logger.warn(new Thread(() => true).join());`);
    expect(result).toMatchObject({ run: passed });
  });

  test("is untracked code if the program lets go of its holder", async () => {
    const result = await analyze(`${head}
      root.Atomics.store(new Map([[0, Date]]).get(0), "parse", value => value);
      const same = Date.parse(list);
      const thread = new Thread(() => void (same[1] = 1)); // shared
      list[0] = 0; // shared
      thread.join();
      console.log(list.length === 2);`);
    expect(result).toMatchObject({ missed: [], run: passed });
  });

  test.each([
    [`new Lock().hold(() => 1)`, `class Latch extends Lock {} new Latch();`],
    [`Math.random()`, `Math.max.apply(Math, [1, Date.now()]);`],
    [`Date.now()`, `new Set([Date]);`],
    [`Thread.current.id`, `for (const key of "A,B".split(",")) delete process.env[key];`],
    [`Thread.current.id`, `const table = { a() {}, b() {} }; for (const name of "a,b".split(",")) table[name](name);`],
    [
      `new Bag()`,
      `class Bag {} for (const [key, value] of Object.entries({ MODE: "fast" })) process.env[key] = value;`,
    ],
  ])("is not expected in %s after %s", async (value, before) => {
    const result = await analyze(`${before}
      const list = new Thread(() => [${value}]).join();
      list.push(1);
      console.log(list.length === 2);`);
    expect(result).toEqual({ missed: [], needless: [], untracked: [], run: passed });
  });
});

describe.concurrent.each([
  `({}).__lookupGetter__("__proto__")`,
  `({}).__lookupSetter__("__proto__")`,
  `Object.getOwnPropertyDescriptor(Object.prototype, "__proto__").get`,
])("%s", accessor => {
  test.each([`[0]`, `.box`])("has the same %s on a thread", async key => {
    const result = await analyze(`const list = []; ${accessor}${key} = list;
      const thread = new Thread(() => void (${accessor}${key}[1] = 1)); // shared
      list[0] = 0; // shared
      thread.join();
      console.log(list.length === 2);`);
    expect(result).toMatchObject({ missed: [], run: passed });
  });

  test.each([`[0]`, `.box`])("has the same %s wherever it is found", async key => {
    const result = await analyze(`const list = []; ${accessor}${key} = list;
      const same = ${accessor}${key};
      const thread = new Thread(() => void (same[1] = 1)); // shared
      list[0] = 0; // shared
      thread.join();
      console.log(list.length === 2);`);
    expect(result).toMatchObject({ missed: [], run: passed });
  });
});

describe.concurrent.each([`Date`, `({}).__lookupGetter__("__proto__")`])("what is stored on %s", builtin => {
  test.each([
    ["toISOString", `Date.prototype.toJSON.call(holder)`],
    ["dotAll", `Reflect.get(RegExp.prototype, "flags", holder)`],
    ["message", `Error.prototype.toString.call(holder)`],
  ])("as %s runs in %s", async (name, use) => {
    const result = await analyze(`const list = [], holder = ${builtin};
      function get() { list[1] = 1; return Boolean; } // shared
      Object.defineProperty(holder, "${name}", { get });
      const thread = new Thread(() => void ${use});
      list[0] = 0; // shared
      thread.join();
      console.log(list.length === 2);`);
    expect(result).toMatchObject({ missed: [], run: passed });
  });
});

describe.concurrent("a name that the prototype of a function or a number lacks", () => {
  describe.each([`function () {}`, `async () => {}`, `function* () {}`, `async function* () {}`, `1`, `true`, `1n`])(
    "of %s",
    value => {
      const head = `const list = [], heir = Object(${value});`;

      test("is followed if the program stores it", async () => {
        const result = await analyze(`${head} Object.getPrototypeOf(heir).data = list;
        const same = Reflect.get(heir, "data");
        const thread = new Thread(() => void (same[1] = 1)); // shared
        list[0] = 0; // shared
        thread.join();
        console.log(list.length === 2);`);
        expect(result).toMatchObject({ missed: [], run: passed });
      });

      test("is untracked code if the library stores it out of sight", async () => {
        const result = await analyzeAsIs(`import { _extend } from "node:util"; ${lose} ${head}
        _extend(lose({}).__lookupGetter__("__proto__").call(${value}), { data: list });
        const same = Reflect.get(heir, "data");
        const thread = new Thread(() => void (same[1] = 1)); // shared
        list[0] = 0; // shared
        thread.join();
        console.log(list.length === 2);`);
        expect(result).toMatchObject({ missed: [], run: passed });
      });
    },
  );

  test.each(["d\\u00e9", "d\\ud800"])("is untracked code however it is spelled: %s", async name => {
    const result = await analyzeAsIs(`import { _extend } from "node:util"; ${lose} const list = [];
      _extend(lose({}).__lookupGetter__("__proto__").call(1), { "${name}": list });
      const same = Object(1)["${name}"];
      const thread = new Thread(() => void (same[1] = 1)); // shared
      list[0] = 0; // shared
      thread.join();
      console.log(list.length === 2);`);
    expect(result).toMatchObject({ missed: [], run: passed });
  });
});

const inherits = `Object.defineProperty(Function.prototype, NAME, { get })`;
const memory = `new WebAssembly.Memory({ initial: 0 })`;
const relinks = `${lose} lose(${memory}).__proto__.__proto__ = Object.defineProperty({}, NAME, { get })`;
describe.concurrent.each([
  ["Iterator", "zip", false, inherits],
  ["Iterator", "zip", true, inherits],
  ["new Map([[0, Iterator]]).get(0)", "zip", true, inherits],
  ["Promise", "allKeyed", true, inherits],
  [memory, "toResizableBuffer", true, relinks],
  [memory, "toFixedLengthBuffer", true, relinks],
])("an inherited getter behind %s.%s (a thread is known to run its code: %p)", (holder, name, isKnown, define) => {
  const program = `const list = [], holder = ${holder};
    const writerOf = target => () => void (target[1] = 1); // shared
    ${isKnown ? "new Thread(() => writerOf([])()).join();" : ""}
    const get = writerOf(list);
    ${define.replace("NAME", JSON.stringify(name))};
    const thread = new Thread(() => typeof holder.${name});
    list[0] = 0; // shared
    console.log(thread.join(), list.length);`;

  test("is followed", async () => {
    expect(await analyze(program)).toMatchObject({ missed: [], run: { ...passed, stdout: "function 1\n" } });
  });

  // Such an executable takes no options.
  test.skipIf(!without("locked environment"))("runs where an option leaves the member out", async () => {
    using dir = tempDir("absent-member", { "main.mjs": program });
    const cmd = [bunExe(), "compile", "main.mjs", "--aot-testing=CheckSharingAtRunTime", "--outfile=main.exe"];
    expect(await slot(() => spawned(cmd, String(dir), bunEnv))).toMatchObject({ exitCode: 0 });
    const env = {
      ...bunEnv,
      BUN_JSC_useJointIteration: "0",
      BUN_JSC_useAwaitDictionary: "0",
      BUN_JSC_useWasmMemoryToBufferAPIs: "0",
    };
    const run = await slot(() => spawned([join(String(dir), "main.exe")], String(dir), env));
    expect(run).toMatchObject({ ...passed, stdout: "undefined 2\n" });
  });
});

test.concurrent.skipIf(!without("locked environment"))(
  "no option makes a thread look past the global object",
  async () => {
    using dir = tempDir("absent-global", {
      "main.mjs": `const asked = [];
      globalThis.__proto__ = new Proxy({}, { has: (_, name) => !asked.push(name), get: (_, name) => void asked.push(name) });
      new Thread(() => [typeof Temporal, typeof SharedArrayBuffer, typeof DisposableStack, typeof AsyncDisposableStack, typeof SuppressedError]).join();
      console.log(asked.join() || true);`,
    });
    const cmd = [bunExe(), "compile", "main.mjs", "--outfile=main.exe"];
    expect(await slot(() => spawned(cmd, String(dir), bunEnv))).toMatchObject({ exitCode: 0 });
    const options = ["useTemporal", "alwaysUseSharedArrayBuffer", "useExplicitResourceManagement"];
    const env = { ...bunEnv, ...Object.fromEntries(options.map(name => [`BUN_JSC_${name}`, "0"])) };
    expect(await slot(() => spawned([join(String(dir), "main.exe")], String(dir), env))).toMatchObject(passed);
  },
);

test.concurrent("a thread may look past the global object for WebAssembly, which a build can lack", async () => {
  const result = await analyze(`const list = [];
    globalThis.__proto__ = new Proxy({}, { has: () => void (list[1] = 1) }); // shared
    const thread = new Thread(() => typeof WebAssembly);
    list[0] = 0; // shared
    console.log(thread.join() === typeof WebAssembly);`);
  expect(result).toMatchObject({ missed: [], run: passed });
});

test.concurrent("a global that an option can leave out stays tracked", async () => {
  const program = `const buffer = new SharedArrayBuffer(4);
    console.log(new Thread(() => typeof Temporal === "object" && buffer instanceof SharedArrayBuffer && !new Int32Array(buffer)[0]).join());`;
  expect(await analyze(program)).toEqual(isExact);
});

inBothModes("becoming a prototype is a write", flags => {
  const reading = (made: string, inherit = "Object.create(it)") => `
    const it = ${made};
    const thread = new Thread(() => { ${inherit}; });
    const found = it.absent; // shared
    thread.join();
    console.log(found === undefined);`;

  test.each(["Buffer.alloc(2)", "[1]", "new Map()", "() => {}", "{ a: 1 }"])("to %s", async made => {
    expect(await analyze(reading(made), nothingAdded, ...flags)).toMatchObject({ missed: [], run: passed });
  });

  test.each([
    "Object.setPrototypeOf({}, it)",
    "Reflect.setPrototypeOf({}, it)",
    "return { __proto__: it }",
    "({}).__proto__ = it",
    "(class extends it {})",
    "function F() {} F.prototype = it; new F()",
    "function F() {} F.prototype = it; (class extends F {})",
    "function F() {} F.prototype = it; Reflect.construct(Map, [], F)",
    "function* g() {} g.prototype = it; g()",
  ])("by %s", async inherit => {
    expect(await analyze(reading("class {}", inherit), nothingAdded, ...flags)).toMatchObject({
      missed: [],
      run: passed,
    });
  });

  test("but not to its heirs", async () => {
    const program = `
      const it = { inherited: 1 };
      const thread = new Thread(() => {
        const heir = Object.create(it); // either
        heir.own = 1;
        return heir.own + heir.inherited;
      });
      console.log(thread.join() === 2);`;
    expect(await analyze(program, nothingAdded, ...flags)).toMatchObject(isExact);
  });
});

inBothModes("a store on a prototype races with", flags => {
  test.each(["new Base()", "new Derived()", "(class extends Base {})"])("%s", async inherit => {
    const program = `
      function Base() {}
      function Derived() {}
      const { prototype } = Base;
      Derived.prototype = Object.create(prototype);
      new Base();
      const thread = new Thread(() => void ${inherit});
      prototype.added = 1; // shared
      console.log(!thread.join());`;
    expect(await analyze(program, ...flags)).toMatchObject({ missed: [], run: passed });
  });
});

test.concurrent.each(["Math.max", "Math", "Date", "TextEncoder"])(
  "a store on %s races with its becoming a prototype",
  async it => {
    const storesOn = (alias: string) => `${lose} const alias = ${alias};
    const thread = new Thread(() => void Object.create(${it}));
    alias.tag = 1; // shared
    thread.join();
    console.log(true);`;
    expect(await analyze(storesOn(it))).toMatchObject({ missed: [], run: passed });
    expect(await analyzeAsIs(storesOn(`lose(${it})`))).toMatchObject({ missed: [], run: passed });
  },
);
