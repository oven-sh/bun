// Ways from one thread to another through modules. harness/sharing.ts says how the programs are checked.
import { expect } from "bun:test";
import { analyze, inBothModes, lose, passed, withLog, type HeadsAndBodies } from "./harness/sharing";
import { describe, test } from "./supported";

inBothModes("the library on a thread", flags => {
  const wide: HeadsAndBodies = {
    "a module that is patched under a computed name": [
      `import fs from "node:fs"; ((object, name) => (object[name] = note))(fs, "statSync".trim());`,
      `fs.statSync("none");`,
    ],
    "a module that untracked code is given": [
      `import fs from "node:fs"; ${lose} lose(fs).statSync = note;`,
      `fs.statSync("none");`,
    ],
    "a module that is found by name": [
      `import path from "node:path"; process.getBuiltinModule("path".trim()).join = note;`,
      `path.join();`,
    ],
    "a module that is imported later": [
      `import path from "node:path"; (await import("node:path")).default.join = note;`,
      `path.join();`,
    ],
    "an accessor on a module": [
      `import path from "node:path"; Object.defineProperty(path, "sep", { get: note });`,
      `own.push(path.sep);`,
    ],
    "an object on a module": [`import path from "node:path"; path.kept = log;`, `path.kept.push(1); // shared`],
    "a constructor that is called as a method of its module": [
      `import http from "node:http"; try { http.IncomingMessage(note); } catch {}`,
      `http.socket();`,
    ],
    "an import from a module without marks": [
      `import { create } from "node:domain"; const box = { run() {} }; create().bind(it => (it.run = note))(box);`,
      `box.run();`,
    ],
    "an import from a module that reaches other threads": [
      `import { MessageChannel } from "node:worker_threads"; const box = { run() {} };
      Object.assign(new MessageChannel(), { box }).box.run = note;`,
      `box.run();`,
    ],
    "a class that a module exports": [
      `import fs from "node:fs"; fs.Stats.prototype.isFile = note;`,
      `fs.statSync(".").isFile();`,
    ],
    "a global that is patched as an export": [
      `import { performance as same } from "node:perf_hooks"; same.now = note;`,
      `performance.now();`,
    ],
    "a global function that is changed as an export": [
      `import timers from "node:timers"; timers.setTimeout.kept = note;`,
      `setTimeout.kept();`,
    ],
    "a module that is patched as an export": [
      `import util from "node:util"; import types from "node:util/types"; util.types.isDate = note;`,
      `types.isDate();`,
    ],
    "an export that is changed as a global": [
      `import { webcrypto } from "node:crypto"; crypto.kept = log;`,
      `webcrypto.kept.push(1); // shared`,
    ],
    "the prototype of an export": [
      `import { webcrypto } from "node:crypto"; Object.getPrototypeOf(webcrypto).randomUUID = note;`,
      `crypto.randomUUID();`,
    ],
    "the value of a module": [`import path from "node:path"; path.valueOf().join = note;`, `path.join();`],
    "a patch that the library makes": [
      `import util from "node:util"; class Base { note() { note(); } } util.inherits(EventEmitter, Base);`,
      `new EventEmitter().note();`,
    ],
    "a method that is borrowed for an export": [
      `import { ok } from "node:assert"; EventEmitter.prototype.on.call(ok, "note", note);`,
      `EventEmitter.prototype.emit.call(ok, "note");`,
    ],
    "a warning of an export that has a row": [
      `import { hash } from "node:crypto"; process.removeAllListeners("warning"); process.on("warning", note);`,
      `hash("shake128", "a"); while (!log.length) await Bun.sleep(1);`,
    ],
  };
  test.each(Object.keys(wide))("shares what goes through %s", async name => {
    expect(await analyze(withLog(wide[name]), ...flags)).toMatchObject({ missed: [], run: passed });
  });
});

describe.concurrent("start-up", () => {
  const onThread = (code: string) => `new Thread(async () => { ${code}; }).join();`;
  const endsOnThread = `await new Promise(resolve => setTimeout(() => new Thread(() => resolve())));`;
  const importsFirst = (path: string) =>
    `globalThis.begun = new Int32Array(1); new Thread(() => import("${path}")); while (!Atomics.load(begun, 0));`;
  const beginsOnThread = `Atomics.store(begun, 0, 1); await new Promise(resolve => setTimeout(resolve, 40));`;
  const fromDisk = ["--aot-allow-code-from-disk", "--external=pkg/*"];

  // Which thread the loader picks is its own business. The report has to allow for any.
  const taken: Record<string, [imports: string, files: Record<string, string>, flags?: string[]]> = {
    "requires the entry": [`import "./s.cjs";`, { "s.cjs": onThread(`require("./main.mjs")`) }],
    "imports the entry": [`import "./s.cjs";`, { "s.cjs": `new Thread(() => import("./main.mjs"));` }],
    "requires an importer of a file that is running": [
      `import "./s.cjs";`,
      { "s.cjs": onThread(`require("./o.mjs")`), "o.mjs": `import "./s.cjs";` },
    ],
    "imports a CommonJS file by a computed name": [
      `import "./s.cjs"; import "./p.cjs";`,
      {
        "s.cjs": `const { at } = require("./e.mjs"); ${onThread(`await import(["./p.cjs", "./e.mjs"][at[0]])`)}`,
        "p.cjs": `require("./e.mjs");`,
        "e.mjs": `export const at = new Int32Array(1);`,
      },
    ],
    "is the first to import a module that awaits": [
      `import "./s.mjs"; import "./t.mjs";`,
      { "s.mjs": `new Thread(() => import("./t.mjs"));`, "t.mjs": `await new Promise(setImmediate);` },
    ],
    "ends an await behind import defer": [`import defer * as ns from "./t.mjs";`, { "t.mjs": endsOnThread }],
    "begins an await behind import defer": [
      `import "./s.mjs"; import defer * as ns from "./t.mjs";`,
      { "s.mjs": importsFirst("./t.mjs"), "t.mjs": beginsOnThread },
    ],
    "begins an await in a package from disk": [
      `import "./s.mjs"; import "pkg/t.mjs";`,
      { "s.mjs": importsFirst("pkg/t.mjs"), "node_modules/pkg/t.mjs": beginsOnThread },
      fromDisk,
    ],
    "ends an await in a package from disk": [
      `import "pkg/t.mjs"; new Thread(() => {});`,
      { "node_modules/pkg/t.mjs": endsOnThread },
      fromDisk,
    ],
  };
  test.each(Object.keys(taken))("can go on on a thread that %s", async name => {
    const [imports, files, flags = []] = taken[name];
    const main = `${imports}
      let count = 0;
      function add() { return ++count; } // shared
      add();
      console.log(add() === 2);`;
    expect(await analyze({ "main.mjs": main, ...files }, ...flags)).toMatchObject({ missed: [], run: passed });
  });

  test("runs beside a thread that was started behind import defer", async () => {
    const result = await analyze({
      "main.mjs": `import { map } from "./map.mjs"; import defer * as ns from "./t.mjs";
        map.set(0, 0); // shared
        console.log(ns.ready);`,
      "map.mjs": `export const map = new Map();`,
      "t.mjs": `import { map } from "./map.mjs"; new Thread(() => void map.set(1, 1)); export const ready = await true;`,
    });
    expect(result).toMatchObject({ missed: [], run: passed });
  });

  test("runs beside a thread that a package from disk has started", async () => {
    const files = {
      "main.mjs": `import "pkg/s.cjs"; const map = new Map(); globalThis.fill = () => map.set(1, 1);
        map.set(0, 0); // shared
        new Thread(() => console.log(true));`,
      "node_modules/pkg/s.cjs": `new Thread(() => globalThis.fill?.());`,
    };
    expect(await analyze(files, ...fromDisk)).toMatchObject({ missed: [], run: passed });
  });

  test("runs beside a thread that a Worker's preload from disk has started", async () => {
    const files = {
      "main.mjs": `const map = new Map(); globalThis.fill = () => map.set(1, 1);
        map.set(0, 0); // shared
        if (process.argv[9]) await import(process.argv[9]);
        if (Bun.isMainThread) new Worker(import.meta.url, { preload: [process.cwd() + "/s.cjs".trim()] });
        else new Thread(() => console.log(true));`,
      "s.cjs": `new Thread(() => globalThis.fill?.());`,
    };
    expect(await analyze(files, fromDisk[0])).toMatchObject({ missed: [], run: passed });
  });

  test("runs beside a thread that the entry has started because an import required it", async () => {
    const result = await analyze({
      "main.mjs": `import "./c.cjs"; import "./a.mjs"; import { map } from "./map.mjs"; new Thread(() => void map.set(1, 1));`,
      "c.cjs": `require("./a.mjs");`,
      "a.mjs": `import { map } from "./map.mjs"; require("./main.mjs");
        map.set(0, 0); // shared
        console.log(true);`,
      "map.mjs": `export const map = new Map();`,
    });
    expect(result).toMatchObject({ missed: [], run: passed });
  });

  test("leaves a module to a thread that is started while its error is printed", async () => {
    const result = await analyze({
      "main.mjs": `import "./s.mjs"; import "./text.mjs";`,
      "s.mjs": `class Failure extends Error { get message() { return new Thread(() => require("./text.mjs").text).join(); } }
        if (Date.now()) throw new Failure();`,
      "text.mjs": `export const text = "at " + typeof Date.now();`,
    });
    expect(result.run).toMatchObject({ stderr: expect.stringContaining("error: at number"), exitCode: 1 });
  });

  test.each([
    [
      "a Worker's script that is named at run time",
      {
        "main.mjs": `if (process.argv[9]) await import(process.argv[9]);
          process.env.SCRIPT = Bun.fileURLToPath(import.meta.resolve("./w.mjs"));
          if (Bun.isMainThread) new Worker(process.env.SCRIPT); else console.log(true);`,
        "w.mjs": `new Thread(() => {}).join(); await import("./main.mjs");`,
      },
    ],
    [
      "an importer that import defer runs first",
      {
        "main.mjs": `import "./a.mjs"; import "./s.mjs";`,
        "a.mjs": `import defer * as ns from "./s.mjs"; console.log(true);`,
        "s.mjs": `import "./a.mjs"; new Thread(() => {}).join(); await null;`,
      },
    ],
  ])("can begin after a thread of %s", async (_, files) => {
    expect(await analyze(files)).toMatchObject({ run: passed });
  });

  test.each([`"./main.mjs"`, `new URL("./main.mjs", import.meta.url)`])(
    "can begin after a thread of what new Worker(%s) preloads",
    async script => {
      const result = await analyze({
        "main.mjs": `class Plugins { load(name) { return import(name); } } new Plugins();
          process.env.SCRIPT = Bun.fileURLToPath(import.meta.resolve("./w.mjs"));
          if (Bun.isMainThread) new Worker(${script}, { preload: [process.env.SCRIPT] }); else console.log(true);`,
        "w.mjs": `new Thread(() => {}).join();`,
      });
      expect(result).toMatchObject({ run: passed });
    },
  );

  test.each([
    ["script", `script`, `import "./s.mjs"; await import("./main.mjs");`],
    ["preload", `import.meta.path, { preload: [script] }`, `await import("./s.mjs");`],
    ["evaluated preload", `import.meta.path, { preload: [script] }`, `eval("new Thread(() => {}).join()");`],
  ])("can begin after a thread of the %s of a Worker that is started out of sight", async (_, operands, script) => {
    const result = await analyze({
      "main.mjs": `if (process.argv[9]) await import(process.argv[9]);
        const script = Bun.fileURLToPath(import.meta.resolve("./w.mjs"));
        if (Bun.isMainThread) new Function("a", "b", "new Worker(a, b)")(${operands}); else console.log(new Thread(() => true).join());`,
      "w.mjs": script,
      "s.mjs": `new Thread(() => {}).join();`,
    });
    expect(result).toMatchObject({ run: passed });
  });

  test("begins before the threads if a module that is found by name starts none", async () => {
    const result = await analyze({
      "main.mjs": `const index = new Map();
        const read = () => index.get(0);
        index.set(0, true);
        if (process.argv[9]) import(process.argv[9] + import.meta.resolve("./w.mjs"));
        process.on("start", () => console.log(new Thread(read).join())).emit("start");`,
      "w.mjs": `export {};`,
    });
    expect(result).toMatchObject({ needless: [], run: passed });
  });

  const throws = `const list = [];
    const add = () => list.push(1); // shared
    if (process.argv.length > 9) throw { add };`;
  const catches = (load: string) =>
    `new Thread(async () => { try { ${load}; } catch (error) { error.add(); } console.log(true); });`;
  test.each([
    ["the entry", { "main.mjs": catches(`await import("./main.mjs")`) + throws }],
    ["its import", { "main.mjs": `import "./s.mjs";`, "s.mjs": catches(`await import("./main.mjs")`) + throws }],
    ["a CommonJS entry", { "main.cjs": catches(`require("./main.cjs")`) + throws }],
  ])("hands what %s throws to a thread that loads the entry", async (_, files) => {
    expect(await analyze(files)).toMatchObject({ missed: [], run: passed });
  });

  const own = `let count = 0;
    function add() { return ++count; }
    add();
    console.log(add() === 2); // either`;
  test.each([
    [
      "the entry starts the threads",
      `import "./s.mjs"; ${onThread(`await import("./s.mjs")`)} // either`,
      `export {};`,
    ],
    ["no thread runs untracked code", `import "./s.mjs";`, `new Thread(() => {});`],
  ])("stays on the main thread if %s", async (_, head, first) => {
    const result = await analyze({ "main.mjs": `${head}\n${own}`, "s.mjs": first });
    expect(result).toMatchObject({ needless: [], run: passed });
  });
});

const getter = `get value() { console.log(new Thread(() => true).join()); }`;
test.concurrent.each([
  [`import "./c.cjs";`, "its own", getter],
  [`export * from "./c.cjs";`, "its own", getter],
  [`import "./c.cjs";`, "uncovered", `get first() { delete this.value; }, value: 1, __proto__: { ${getter} }`],
])("%s runs a getter of the file that is %s", async (head, _, members) => {
  const result = await analyze({
    "main.mjs": `${head} new Thread(() => {}).join();`,
    "c.cjs": `module.exports = { ${members} };`,
  });
  expect(result).toMatchObject({ run: passed });
});
