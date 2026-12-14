// Ways from one thread to another through prototypes. harness/sharing.ts says how the programs are checked.
import { expect } from "bun:test";
import { compileFixture, isMacOS, isWindows, tempDir } from "harness";
import { join } from "path";
import { without } from "./harness/capabilities";
import { analyze, inBothModes, lose, passed, withLog, type HeadsAndBodies } from "./harness/sharing";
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
  const races = (store: string, read: string) => `const map = new Map();
    ${store};
    const same = ${read};
    const thread = new Thread(() => void same.set(1, 1)); // shared
    map.set(0, 0); // shared
    thread.join();
    console.log(map.size === 2);`;

  test.each([
    [`${lose} Object.box = map`, `lose({ __proto__: Object }).box`],
    [`Promise.box = map`, `Bun.$.ShellPromise.box`],
    [`WebAssembly.compile.box = map`, `Object.values(WebAssembly).find(it => it.box).box`],
    [`({ ...WebAssembly }).compile.box = map`, `WebAssembly.compile.box`],
    [`Object.entries(WebAssembly.Module).forEach(it => it[1].box = map)`, `WebAssembly.Module.exports.box`],
  ])("by %s is found by %s", async (store, read) => {
    expect(await analyze(races(store, read))).toMatchObject({ missed: [], run: passed });
  });

  // On Windows an addon needs an import library.
  test.skipIf(isWindows || !!without("C compiler")).each([
    [`Map.box = map`, `addon.exports.it.box`],
    [`addon.exports.it.box = map`, `Map.box`],
    [`addon.exports.box = map`, `Map.added.box`],
    [`addon.exports.box = map`, `({ ...Map }).added.box`],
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
    expect(await analyze(program)).toMatchObject({ missed: [], run: passed });
  });

  test.each([
    ["Array.prototype", `${lose} lose({}).__lookupGetter__("__proto__").call([]).box = map`],
    [
      "({}).valueOf",
      `import Emitter from "node:events"; const it = new Emitter(); it._events = {}; it.rawListeners("valueOf")[0].box = map`,
    ],
  ])("is found on %s, which native code or the library has handed out", async (holder, store) => {
    expect(await analyze(races(store, `${holder}.box`))).toMatchObject({ missed: [], run: passed });
  });

  // Neither can race. This is the price of the cases above, which an exception for these has to keep passing.
  test.each([
    ["an untracked value", `process.env.TZ = "UTC";`, `if (process.argv[9]) console.log(index);`],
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
