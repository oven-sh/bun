import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { symlinkSync } from "node:fs";
import { join } from "node:path";

// The entry point imports this, so there is one of it. Packages reach it through a global.
const helpers = /* js */ `
  const lock = new Lock();
  const counters = new Map();
  const counter = name => lock.hold(() => counters.getOrInsert(name, [0]));
  export const runs = name => Atomics.load(counter(name), 0);
  export function ran(name) {
    const count = Atomics.add(counter(name), 0, 1) + 1;
    Atomics.notify(counter(name), 0);
    return count;
  }
  export function until(name, count = 1) {
    for (let seen; (seen = runs(name)) < count; ) Atomics.wait(counter(name), 0, seen);
  }
  // Nothing shows that a thread waits for a module. No right result depends on whether it has got that far.
  export const letOthersBlock = () => Bun.sleepSync(20);
  globalThis.probe = { ran, runs, until, letOthersBlock, patched: {} };

  export const onThread = fn => new Thread(fn).join();
  export const start = fn => Array.from({ length: 4 }, (_, i) => new Thread(() => (ran("all"), fn(i))));
  export const inParallel = fn => start(fn).map(thread => thread.join());
  export const distinct = values => new Set(values).size;
  export function caught(fn) {
    try { fn(); } catch (error) { return error; }
  }
`;
const importHelpers = `import { caught, distinct, inParallel, onThread, ran, runs, start, until } from "./helpers.mjs";`;

const common = {
  "package.json": `{ "name": "app" }`,
  "helpers.mjs": helpers,
  // An imported CommonJS file runs before the ES modules that are imported above it.
  "node_modules/dep/index.js": `exports.copy = (globalThis.probe ?? require("../../helpers.mjs")).ran("dep");`,
  "node_modules/lib/index.js": `
    exports.dep = require("dep");
    exports.lazily = () => require("./lazy.js");
    exports.importLazily = () => import("./lazy.mjs");`,
  "node_modules/lib/lazy.js": `exports.dep = require("dep");`,
  "node_modules/lib/lazy.mjs": `export { default as dep } from "dep"; export * as path from "node:path";`,
  "node_modules/@scope/esm/package.json": `{ "name": "@scope/esm", "type": "module", "main": "index.js" }`,
  "node_modules/@scope/esm/index.js": `export { default as dep } from "dep";`,
};

async function run(cwd: string, ...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, cwd, env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: stdout.trim(), stderr, exitCode };
}

const printed = (value: unknown) => ({ stdout: JSON.stringify(value), stderr: "", exitCode: 0 });

/** The body of an async function of the entry point, what it returns, and the files that it needs. */
type Case = [body: string, expected: unknown, files?: Record<string, string>];

/** One program for all cases, each of which runs in a process of its own. */
function program(title: string, entry: string, head: string, cases: Record<string, Case>) {
  const bodies = Object.values(cases).map(([body]) => `async () => { ${body} }`);
  const files = Object.assign({}, common, ...Object.values(cases).map(it => it[2]), {
    [entry]: `${head}
      const cases = [${bodies.join(",\n")}];
      setImmediate(async () => console.log(JSON.stringify(await cases[Number(process.argv[2])]())));`,
  });

  describe.each(["from source", "compiled"])(`${title}, %s`, mode => {
    let dir: ReturnType<typeof tempDir>;
    let command: string[];

    beforeAll(async () => {
      dir = tempDir("threads-module-copies", files);
      if ("packages/linked/package.json" in files)
        symlinkSync(join(String(dir), "packages/linked"), join(String(dir), "node_modules/linked"), "junction");
      command = [bunExe(), "--useJSThreads", entry];
      if (mode !== "compiled") return;
      command = [join(String(dir), isWindows ? "program.exe" : "program")];
      expect(await run(String(dir), bunExe(), "compile", entry, "--outfile", command[0])).toMatchObject({
        exitCode: 0,
      });
    }, 120_000);

    afterAll(() => dir[Symbol.dispose]());

    Object.entries(cases).forEach(([name, [, expected]], index) =>
      test.concurrent(name, async () => {
        expect(await run(String(dir), ...command, String(index))).toEqual(printed(expected));
      }),
    );
  });
}

const four = <T>(value: T) => [value, value, value, value];

program(
  "which modules are copied",
  "main.mjs",
  `${importHelpers}
   import * as path from "node:path";
   import lib from "lib";
   import linked from "linked";
   import * as state from "./state.mjs";
   import { loadLib } from "./folder/load.mjs";
   export const entry = { copy: ran("entry") };`,
  {
    "require() gives each thread a package and its dependencies": [
      `const copies = inParallel(() => [require("lib"), require("lib"), require("dep")]);
       return [copies.map(([a, b, dep]) => a === b && a.dep === dep), distinct([lib, ...copies.map(it => it[0])]), runs("dep")];`,
      [four(true), 5, 5],
    ],
    "import() gives the same copy as require()": [
      `const copies = await Promise.all(inParallel(async () => {
         const [a, b] = await Promise.all([import("@scope/esm"), import("@scope/esm")]);
         return [a, a === b && a === require("@scope/esm") && a.dep === require("dep") && (await import("lib")).default === require("lib")];
       }));
       return [copies.map(it => it[1]), distinct(copies.map(it => it[0])), runs("dep")];`,
      [four(true), 4, 5],
    ],
    "a top-level import stays shared": [`return [distinct(inParallel(() => lib.dep)), runs("dep")];`, [1, 1]],
    "a function of another file loads for the thread that calls it": [
      `return [loadLib() === lib, inParallel(() => loadLib() === require("lib") && loadLib() !== lib), loadLib() === lib];`,
      [true, four(true), true],
      {
        // Without a name, this does not begin a package.
        "folder/package.json": `{ "type": "module" }`,
        "folder/load.mjs": `export const loadLib = () => require("lib");`,
      },
    ],
    "a thread keeps its copies in callbacks": [
      `return Promise.all(inParallel(async () => {
         const first = require("lib");
         return first !== lib && first === (await new Promise(resolve => setImmediate(() => resolve(require("lib")))));
       }));`,
      four(true),
    ],
    "a thread inherits no copies": [
      `const later = Array.from({ length: 20 }, () => onThread(loadLib));
       return distinct([...later, ...onThread(() => [loadLib(), onThread(loadLib)])]);`,
      22,
    ],
    "what a shared package loads later is shared": [
      `const required = inParallel(() => (require("lib"), lib.lazily()));
       const imported = await Promise.all(inParallel(() => lib.importLazily()));
       return [distinct([...required, lib.lazily()]), distinct(imported), required[0].dep === lib.dep, imported[0].dep === lib.dep];`,
      [1, 1, true, true],
    ],
    "what a copy loads later stays in that copy": [
      `const [a, b] = inParallel(loadLib);
       const loaded = [a.lazily(), await a.importLazily(), onThread(b.lazily), await onThread(b.importLazily)];
       return [loaded.map(it => [a.dep, b.dep, lib.dep].indexOf(it.dep)), loaded[1].path === path, loaded[3] === (await b.importLazily())];`,
      [[0, 0, 1, 1], true, true],
    ],
    "a workspace package is a package": [
      `return [distinct(inParallel(() => linked.lazily())), distinct([linked, ...inParallel(() => require("linked"))])];`,
      [1, 5],
      {
        "packages/linked/package.json": `{ "name": "linked" }`,
        "packages/linked/index.js": `exports.lazily = () => require("./lazy.js");`,
        "packages/linked/lazy.js": `exports.value = 1;`,
      },
    ],
    "a file of the app is copied with what it imports": [
      `const jobs = await Promise.all(inParallel(() => import("./job.mjs")));
       return [distinct([lib, ...jobs.map(job => job.lib)]), runs("job")];`,
      [5, 4],
      { "job.mjs": `export { default as lib } from "lib"; probe.ran("job");` },
    ],
    "the files that the entry point imports are not copied": [
      `const users = await Promise.all(inParallel(() => import("./uses-state.mjs")));
       for (const user of users) user.add();
       const direct = await onThread(async () => [(await import("./state.mjs")) === state, require("./state.mjs") === state, require("./db.cjs") === state.db]);
       return [distinct(users), state.count, users.map(it => it.read()), users.map(it => it.state === state && it.db === state.db && it.settings === state.settings), direct, runs("db")];`,
      [4, 4, four(4), four(true), [true, true, true], 1],
      {
        "state.mjs": `
          export { default as db } from "./db.cjs";
          export { default as settings } from "./settings.json";
          export let count = 0;
          export const add = () => ++count;`,
        "db.cjs": `exports.copy = require("./helpers.mjs").ran("db");`,
        "settings.json": `{ "list": [] }`,
        "uses-state.mjs": `
          import { count } from "./state.mjs";
          export { add } from "./state.mjs";
          export * as state from "./state.mjs";
          export { default as settings } from "./settings.json";
          export const db = require("./db.cjs");
          export const read = () => count;`,
      },
    ],
    "the entry point runs once": [
      `const back = await Promise.all(inParallel(i => (i & 1 ? import("./main.mjs") : import("./back.mjs"))));
       return [back.map(it => it.entry === entry), runs("entry")];`,
      [four(true), 1],
      { "back.mjs": `export { entry } from "./main.mjs";` },
    ],
    "the top level of a shared file loads shared modules on a thread too": [
      `const host = require("host");
       const plugins = [onThread(host.cjs), await onThread(host.esm)];
       return plugins.map(it => [it.top === lib, onThread(it.later) === lib]);`,
      [
        [true, false],
        [true, false],
      ],
      {
        "node_modules/host/index.js": `exports.cjs = () => require("../../plugin.cjs"); exports.esm = () => import("../../plugin.mjs");`,
        "plugin.cjs": `exports.top = require("lib"); exports.later = () => require("lib");`,
        "plugin.mjs": `await 0; export const top = (await import("lib")).default; export const later = () => require("lib");`,
      },
    ],
    "built-in modules are shared": [
      `return Promise.all(inParallel(async () => {
         const copy = await import("./builtins.mjs");
         return copy.path === path && copy.required === path.default && (await import("node:path")) === path && require("path") === path.default;
       }));`,
      four(true),
      { "builtins.mjs": `export * as path from "node:path"; export const required = require("node:path");` },
    ],
    "JSON is copied and other data is not": [
      `const copies = inParallel(() => (require("./list.json").list.push(1), require("./data.mjs")));
       return [copies.map(it => it.json.list), require("./list.json").list, distinct(copies.map(it => it.toml)), copies[0].text, Object.keys(copies[0].json)];`,
      [four([1]), [], 1, "text", ["list", "__proto__"]],
      {
        "list.json": `{ "list": [], "__proto__": 1 }`,
        "data.toml": `a = 1`,
        "data.txt": `text`,
        "data.mjs": `import toml from "./data.toml"; import text from "./data.txt"; export const json = require("./list.json"); export { toml, text };`,
      },
    ],
    // These two poll, because a wait for a module ends once every thread is blocked.
    "copies of a file of the app run at the same time": [
      `return inParallel(() => require("./meets.cjs").met);`,
      four(true),
      { "meets.cjs": `probe.ran("meets"); while (probe.runs("meets") < 4) Bun.sleepSync(1); exports.met = true;` },
    ],
    "copies of a workspace package run at the same time": [
      `return inParallel(() => require("linked/meets.cjs").met);`,
      four(true),
      {
        "packages/linked/meets.cjs": `probe.ran("meets"); while (probe.runs("meets") < 4) Bun.sleepSync(1); exports.met = true;`,
      },
    ],
    "copies of an installed package take turns": [
      `await Promise.all(inParallel(() => (require("patch/a.cjs"), ran("between"), import("patch/b.mjs"))));
       return probe.patched;`,
      { a: 4, b: 4 },
      {
        "node_modules/patch/a.cjs": `const seen = probe.patched.a ?? 0; probe.until("all", 4); probe.letOthersBlock(); exports.a = probe.patched.a = seen + 1;`,
        "node_modules/patch/b.mjs": `const seen = probe.patched.b ?? 0; probe.until("between", 4); probe.letOthersBlock(); export const b = (probe.patched.b = seen + 1);`,
      },
    ],
    "threads that use one copy wait for what it loads": [
      `const copy = onThread(() => require("slow"));
       const loaded = await Promise.all(inParallel(async i => (i & 1 ? copy.load() : (await copy.import()).default).value));
       return [loaded, runs("slow")];`,
      [four(1), 1],
      {
        "node_modules/slow/index.js": `exports.load = () => require("./slow.js"); exports.import = () => import("./slow.js");`,
        "node_modules/slow/slow.js": `probe.ran("slow"); probe.until("all", 4); probe.letOthersBlock(); exports.value = 1;`,
      },
    ],
    "threads enter a cycle of a package from both ends": [
      `return inParallel(i => { const it = i & 1 ? require("ring/left.js") : require("ring/right.js"); return it.other.other === it; });`,
      four(true),
      {
        "node_modules/ring/left.js": `probe.ran("left"); probe.until("right"); exports.other = require("./right.js");`,
        "node_modules/ring/right.js": `probe.ran("right"); probe.until("left"); exports.other = require("./left.js");`,
      },
    ],
    "a copy joins a thread that loads it": [
      `return [onThread(() => require("./starts.cjs").seen), runs("starts")];`,
      [1, 1],
      {
        "starts.cjs": `probe.ran("starts"); exports.value = 1; exports.seen = new Thread(() => require("./starts.cjs").value).join();`,
      },
    ],
    "a copy's timer keeps its thread alive": [
      `return (await onThread(() => import("./timer.mjs"))).fired;`,
      true,
      { "timer.mjs": `export let fired = false; setTimeout(() => { fired = true; }, 1);` },
    ],
    "copies are collected after their thread": [
      `const threads = Array.from({ length: 40 }, () => new Thread(async () => [new WeakRef(require("lib")), new WeakRef(await import("./uses-state.mjs"))]));
       const references = (await Promise.all(threads.map(thread => thread.asyncJoin()))).flat();
       let alive = references.length;
       for (let i = 0; i < 20 && alive > 20; i++) {
         await new Promise(resolve => setImmediate(resolve));
         Bun.gc(true);
         alive = references.filter(it => it.deref()).length;
       }
       return [alive <= 20, threads.length];`,
      [true, 40],
    ],
  },
);

program("a copy behaves like any module", "main.mjs", importHelpers, {
  "import.meta, __filename and __dirname": [
    `const read = () => JSON.stringify([require("./where/a.mjs").where, require("./where/b.cjs").where]);
     const metas = inParallel(() => require("./where/a.mjs").meta);
     return [onThread(read) === read(), distinct(metas), metas[0].file, metas[0].main];`,
    [true, 4, "a.mjs", false],
    {
      "where/a.mjs": `export const meta = import.meta, where = [import.meta.url, import.meta.dirname, import.meta.resolve("./b.cjs")];`,
      "where/b.cjs": `exports.where = [__filename, __dirname, module.filename, require.resolve("./a.mjs")];`,
    },
  ],
  "sloppy and strict mode": [
    `return onThread(() => [require("./sloppy.cjs"), require("./strict.cjs"), require("./strict.mjs").default]);`,
    [[true, 2, 3, true], true, [true, true]],
    {
      "sloppy.cjs": `
        const isExports = this === exports;
        function aliases(a) { arguments[0] = 2; return a; }
        with ({ found: 3 }) module.exports = [(function () { return this === globalThis; })(), aliases(1), found, isExports];
        return;
        module.exports = "too far";`,
      "strict.cjs": `#!/usr/bin/env bun\n"use strict"; module.exports = (function () { return this === undefined; })(); // no newline`,
      "strict.mjs": `import { receiver } from "./receiver.mjs"; export default [(function () { return !this; })(), !receiver()]`,
      "receiver.mjs": `export function receiver() { return this; }`,
    },
  ],
  "names of classes and default exports": [
    `const read = () => require("./names/index.mjs").names;
     return [onThread(read).slice(0, 4), String(onThread(read)) === String(read()), runs("names")];`,
    [["Node", "Node", "named", "spaced"], true, 3],
    {
      "names/index.mjs": `
        import a, { Node as A } from "./a.mjs";
        import b, { Node as B } from "./b.mjs";
        import c, { "with space" as spaced } from "./c.mjs";
        import d from "./d.mjs";
        probe.ran("names");
        export const names = [A, B, d, spaced, a, b, c].map(it => it.name);`,
      "names/a.mjs": `export class Node {} export default class {}`,
      "names/b.mjs": `export class Node {} export default function () {}`,
      "names/c.mjs": `const spaced = () => {}; export { spaced as "with space" }; export default () => {};`,
      "names/d.mjs": `export default function named() {}`,
    },
  ],
  "each copy has its own classes": [
    `const [a, b] = inParallel(() => require("./class.mjs").Counter);
     return [new a() instanceof a, new a() instanceof b, a.has(new a()), a.has(new b()), a.count, b.count];`,
    [true, false, true, false, 3, 1],
    {
      "class.mjs": `export class Counter { static count = 0; #id = ++Counter.count; static has(it) { return #id in it; } }`,
    },
  ],
  "stack traces and the source of functions": [
    `const read = () => [require("./stack.mjs"), require("./stack.cjs")].flatMap(it => [it.first, it.third]).map(fn => [fn().stack.split("\\n")[1], String(fn)]);
     const copied = onThread(read);
     return [JSON.stringify(copied) === JSON.stringify(read()), copied.map(it => /stack\\.\\w+:\\d+/.exec(it[0])[0])];`,
    [true, ["stack.mjs:1", "stack.mjs:3", "stack.cjs:1", "stack.cjs:3"]],
    {
      "stack.mjs": `export function first() { const error = new Error("é"); error.code = 1; return error; }\nimport dep from "dep";\nexport function third() { const error = new Error(dep.copy); error.code = 1; return error; }`,
      "stack.cjs": `exports.first = function first() { const error = new Error("é"); error.code = 1; return error; };\n\nexports.third = function third() { const error = new Error(require("dep").copy); error.code = 1; return error; };`,
    },
  ],
  "live bindings and namespaces": [
    `return inParallel(() => {
       const live = require("./live/index.mjs");
       live.add();
       const { inner } = live;
       return [live.count, live.renamed, inner.count, live.read(), Object.keys(live), inner[Symbol.toStringTag], Reflect.set(inner, "count", 5), Object.isExtensible(inner)];
     });`,
    four([1, 1, 1, { count: 1 }, ["add", "count", "inner", "read", "renamed"], "Module", false, false]),
    {
      "live/index.mjs": `
        import { count } from "./count.mjs";
        export * from "./count.mjs";
        export * from "./other.mjs";
        export * as inner from "./count.mjs";
        export { count as renamed };
        export const read = () => ({ count });`,
      "live/count.mjs": `export let count = 0; export function add() { count++; } export const ambiguous = 1; export default 1;`,
      "live/other.mjs": `export const ambiguous = 2;`,
    },
  ],
  "a cycle of ES modules": [
    `return Promise.all(inParallel(async () => (await import("./cycle/a.mjs")).result));`,
    four(["hoisted", "undefined", "ReferenceError", 2]),
    {
      "cycle/a.mjs": `
        import { seen, read } from "./b.mjs";
        export function hoisted() { return "hoisted"; }
        export var early = Number("1");
        export let late = Number("2");
        export const result = [...seen, read()];`,
      "cycle/b.mjs": `
        import { hoisted, early, late } from "./a.mjs";
        export const read = () => late;
        export const seen = [hoisted(), typeof early];
        try { seen.push(read()); } catch (error) { seen.push(error.name); }`,
    },
  ],
  "a cycle of CommonJS modules": [
    `return inParallel(() => require("./cycle/a.cjs"));`,
    four({ seen: ["early"] }),
    {
      "cycle/a.cjs": `exports.early = 1; module.exports = { seen: require("./b.cjs") };`,
      "cycle/b.cjs": `module.exports = Object.keys(require("./a.cjs"));`,
    },
  ],
  "top-level await": [
    `const orders = await Promise.all(inParallel(async () => (await Promise.all([import("./awaits/index.mjs"), import("./awaits/slow.mjs")]))[0].order));
     return [orders, distinct(orders)];`,
    [four(["slow begins", "sibling", "slow ends", "index"]), 4],
    {
      "awaits/order.mjs": `export const order = [];`,
      "awaits/index.mjs": `import "./slow.mjs"; import "./sibling.mjs"; import { order } from "./order.mjs"; order.push("index"); export { order };`,
      "awaits/slow.mjs": `import { order } from "./order.mjs"; order.push("slow begins"); await new Promise(resolve => setImmediate(resolve)); order.push("slow ends");`,
      "awaits/sibling.mjs": `import { order } from "./order.mjs"; order.push("sibling");`,
    },
  ],
  "import() runs the module later": [
    `return onThread(async () => { const pending = import("@scope/esm"), before = runs("dep"); await pending; return [before, runs("dep")]; });`,
    [0, 1],
  ],
  "a CommonJS module that has thrown runs again": [
    `return onThread(() => [caught(() => require("./throws.cjs")).message, require("./throws.cjs").run, require("./throws.cjs").run]);`,
    ["first", 2, 2],
    { "throws.cjs": `if ((exports.run = probe.ran("throws")) === 1) throw new Error("first");` },
  ],
  "an ES module that has thrown stays failed, for its thread only": [
    `const load = () => import("./throws.mjs").then(it => it.run, error => error);
     const [a, b] = await onThread(async () => [await load(), await load()]);
     return [a.message, a === b, await onThread(load), await load()];`,
    ["first", true, 2, 3],
    { "throws.mjs": `export const run = probe.ran("throws"); if (run === 1) throw new Error("first");` },
  ],
  "a missing optional dependency": [
    `return onThread(() => require("optional"));`,
    "MODULE_NOT_FOUND",
    {
      "node_modules/optional/index.js": `try { require("not-installed"); } catch (error) { module.exports = error.code; }`,
    },
  ],
  "CommonJS and ES modules load each other": [
    `const read = async () => JSON.stringify([(await import("./interop/imports.mjs")).default, require("./interop/requires.cjs")]);
     const copied = await onThread(read);
     return [JSON.parse(copied), copied === (await read())];`,
    [
      [
        [{ named: 1 }, 1, "marked", "function", 1],
        [true, "default", 2, "replaced"],
      ],
      true,
    ],
    {
      "interop/imports.mjs": `
        import plain, { named } from "./plain.cjs";
        import marked from "./marked.cjs";
        import callable from "./callable.cjs";
        import * as star from "./star.mjs";
        export default [plain, named, marked, typeof callable, star.named];`,
      "interop/plain.cjs": `exports.named = 1;`,
      "interop/marked.cjs": `Object.defineProperty(exports, "__esModule", { value: true }); exports.default = "marked";`,
      "interop/callable.cjs": `module.exports = () => {};`,
      "interop/star.mjs": `export * from "./plain.cjs";`,
      "interop/requires.cjs": `const esm = require("./esm.mjs"); module.exports = [esm.__esModule, esm.default, esm.named, require("./replaced.mjs")];`,
      "interop/esm.mjs": `export default "default"; export const named = 2;`,
      "interop/replaced.mjs": `const value = "replaced"; export { value as "module.exports" };`,
    },
  ],
  "TypeScript": [
    `return inParallel(() => require("./typed/index.ts").result);`,
    four([1, "Green", 7, 1, 3, 1]),
    {
      "typed/index.ts": `
        import { Color, Size, Ids, Point, type Shape } from "./types";
        import type { Unused } from "./never";
        import assigned = require("./assigned.cts");
        export type { Shape, Unused };
        declare global { var declared: number; }
        const shape: Shape = new Point(3);
        export const result = [Color.Green, Color[1], Size.Large, Ids.next(), shape.x, ++assigned.count];`,
      "typed/types.ts": `
        export enum Color { Red, Green }
        export const enum Size { Large = 7 }
        export namespace Ids { let last = 0; export const next = () => ++last; }
        export interface Shape { x: number }
        export class Point implements Shape { constructor(public x: number) {} }`,
      "typed/never.ts": `export type Unused = 1; throw new Error("ran");`,
      "typed/assigned.cts": `export = { count: 0 };`,
    },
  ],
  "JSX uses the thread's runtime": [
    `const views = inParallel(() => [require("./view.jsx").render(), require("dep")]);
     return [views.map(([it, dep]) => it.dep === dep && it.props.children.type === dep), runs("dep")];`,
    [four(true), 4],
    {
      "view.jsx": `import Dep from "dep"; export const render = () => <><Dep /></>;`,
      "node_modules/react/package.json": `{ "name": "react", "version": "19.0.0" }`,
      "node_modules/react/jsx-dev-runtime.js": `module.exports = require("./jsx-runtime.js");`,
      "node_modules/react/jsx-runtime.js": `const dep = require("dep"); exports.Fragment = "fragment"; exports.jsx = exports.jsxs = exports.jsxDEV = (type, props) => ({ type, props, dep });`,
    },
  ],
});

program(
  "other ways to load",
  "main.cjs",
  `const { distinct, inParallel, onThread, ran, runs } = require("./helpers.mjs");
   const dep = require("dep");
   const alias = require;
   const created = require("node:module").createRequire(__filename);
   const meta = require("./meta.mjs");
   exports.copy = ran("entry");
   const isOwn = value => value === require("dep") && value !== dep;`,
  {
    "an alias of require": [`return onThread(() => isOwn(alias("dep")));`, true],
    "createRequire()": [`return onThread(() => isOwn(created("dep")));`, true],
    "module.require()": [`return onThread(() => isOwn(module.require("dep")));`, true],
    "import.meta.require()": [
      `return onThread(() => isOwn(meta.load()));`,
      true,
      { "meta.mjs": `export const load = () => import.meta.require("dep");` },
    ],
    "a name that is partly computed": [
      `return Promise.all(inParallel(async i => {
         const loaded = require(\`./numbered/\${i & 1}.cjs\`);
         return isOwn(loaded.dep) && loaded === (await import(\`./numbered/\${i & 1}.cjs\`)).default;
       }));`,
      four(true),
      { "numbered/0.cjs": `exports.dep = require("dep");`, "numbered/1.cjs": `exports.dep = require("dep");` },
    ],
    "one of several names": [`return inParallel(i => isOwn(require(i & 1 ? "lib" : "@scope/esm").dep));`, four(true)],
    "a resolved path": [`return onThread(() => isOwn(require(require.resolve("dep"))));`, true],
    "all of these in a copy, called by the main thread": [
      `const [loads, own] = onThread(() => [[...require("ways"), ...require("ways/more.mjs").default], require("dep")]);
       return [own === dep, loads.map(load => load("inner") === own)];`,
      [false, [true, true, true, true, true, true]],
      {
        "node_modules/ways/index.js": `
          const alias = require;
          const umd = (function (factory) { return factory(require); })(function (require) { return () => require("dep"); });
          module.exports = [() => alias("dep"), () => module.require("dep"), name => require("./parts/" + name + ".js"), umd];`,
        "node_modules/ways/parts/inner.js": `module.exports = require("dep");`,
        "node_modules/ways/more.mjs": `
          import { createRequire } from "node:module";
          const require = createRequire(import.meta.url);
          export default [() => require("dep"), () => import.meta.require("dep")];`,
      },
    ],
    "a CommonJS entry point runs once": [
      `const back = await Promise.all(inParallel(async i => (i & 1 ? require("./back.cjs") : await import("./back.mjs")).entry));
       return [back.map(it => it === exports), runs("entry")];`,
      [four(true), 1],
      {
        "back.cjs": `exports.entry = require("./main.cjs");`,
        "back.mjs": `export { default as entry } from "./main.cjs";`,
      },
    ],
    "the module object of a copy": [
      `const copy = onThread(() => require("./family/parent.cjs"));
       return [copy.facts, copy.module.loaded, copy.module.parent === module, copy.main === module, module.children.includes(copy.module)];`,
      [[false, true, true], true, true, true, false],
      {
        "family/parent.cjs": `
          const child = require("./child.cjs").module;
          exports.module = module;
          exports.main = require.main;
          exports.facts = [require.main === module, child.parent === module, module.children[0] === child];`,
        "family/child.cjs": `exports.module = module;`,
      },
    ],
    "require.cache has the thread's copies": [
      `const results = inParallel(() => {
         const first = require("dep");
         const isListed = require.cache[require.resolve("dep")].exports === first;
         delete require.cache[require.resolve("dep")];
         return [isListed, distinct([dep, first, require("dep"), require("./reloads.cjs")()])];
       });
       return [results, require("dep") === dep];`,
      [four([true, 4]), true],
      { "reloads.cjs": `module.exports = () => (delete require.cache[require.resolve("dep")], require("dep"));` },
    ],
  },
);

describe("from source", () => {
  function prints(name: string, args: string[], files: Record<string, string>, expected: unknown) {
    test.concurrent(name, async () => {
      using dir = tempDir("threads-module-copies", { ...common, ...files });
      expect(await run(String(dir), bunExe(), "--useJSThreads", ...args)).toEqual(printed(expected));
    });
  }
  const count = `${importHelpers}
    inParallel(() => [require("dep"), require("./helpers.mjs")]);
    const counted = JSON.stringify([runs("dep"), probe.ran === ran]);`;

  prints("--eval", ["-e", `${count} console.log(counted);`], {}, [4, true]);
  prints("--print", ["-p", `${count} counted`], {}, [4, true]);
  prints(
    "a preload",
    ["--preload=./preload.mjs", "main.mjs"],
    {
      "preload.mjs": `${count} console.log(counted);`,
      "main.mjs": `new Thread(() => require("./preload.mjs")).join();`,
    },
    [4, true],
  );
  prints(
    "a Worker",
    ["main.mjs"],
    {
      "main.mjs": `new Worker("./worker.mjs").onmessage = ({ data }) => console.log(data);`,
      "worker.mjs": `${count} postMessage(counted);`,
    },
    [4, true],
  );
  prints(
    "an entry point in node_modules",
    ["node_modules/tool/main.mjs"],
    { "node_modules/tool/main.mjs": `${count} console.log(counted);`, "node_modules/tool/helpers.mjs": helpers },
    [4, true],
  );
  prints(
    "a copy imports the entry point while that waits for it",
    ["main.mjs"],
    {
      "main.mjs": `${importHelpers}
        export const value = ran("entry");
        console.log(JSON.stringify([onThread(() => require("./back.mjs").seen), runs("entry")]));`,
      "back.mjs": `import { value } from "./main.mjs"; export const seen = value;`,
    },
    [1, 1],
  );
  prints(
    "the copies of a package wait for the shared one",
    ["main.mjs"],
    {
      "main.mjs": `${importHelpers}
        const threads = start(() => (until("patching"), require("patch")));
        require("patch");
        console.log(JSON.stringify([distinct(threads.map(thread => thread.join())), runs("patching")]));`,
      "node_modules/patch/index.js": `
        if (!probe.patched.done) {
          probe.ran("patching");
          probe.letOthersBlock();
          probe.patched.done = true;
        }
        exports.done = true;`,
    },
    [4, 1],
  );
  prints(
    "virtual modules are shared, also if they load asynchronously",
    ["main.mjs"],
    {
      "main.mjs": `${importHelpers}
        Bun.plugin({ setup(build) {
          build.module("virtual", async () => {
            await new Promise(resolve => setImmediate(resolve));
            return { loader: "js", contents: "export const value = {};" };
          });
        } });
        const copies = await Promise.all(start(() => import("./user.mjs")).map(thread => thread.asyncJoin()));
        console.log(JSON.stringify([distinct(copies), distinct([...copies, await import("virtual")].map(it => it.value)), distinct(copies.map(it => it.inline))]));`,
      "user.mjs": `export { value } from "virtual"; export { default as inline } from "data:text/javascript,export default {}";`,
    },
    [4, 1, 1],
  );
  prints(
    "code of a Bun.ModuleGraph loads into that graph",
    ["main.mjs"],
    {
      "main.mjs": `${importHelpers}
        const { load } = await new Bun.ModuleGraph().import(import.meta.dir + "/load.mjs");
        console.log(distinct([...inParallel(load), load()]));`,
      "load.mjs": `export const load = () => require("dep");`,
    },
    1,
  );

  test.concurrent("a test file is an entry point, and its mocks are shared", async () => {
    const file = (name: string) => `${importHelpers}
      import { expect, mock, test } from "bun:test";
      import { state } from "./${name}.mjs";
      test("copies", async () => {
        mock.module("dep", () => ({ default: state }));
        const copies = await Promise.all(inParallel(() => import("@scope/esm")));
        expect(distinct(copies)).toBe(4);
        for (const copy of copies) expect(copy.dep).toBe(state);
        expect(onThread(() => require("./${name}.mjs").state)).toBe(state);
      });`;
    using dir = tempDir("threads-module-copies", {
      ...common,
      "a.test.js": file("a"),
      "b.test.js": file("b"),
      "a.mjs": `export const state = {};`,
      "b.mjs": `export const state = {};`,
    });
    const { stderr, exitCode } = await run(String(dir), bunExe(), "test", "--useJSThreads");
    expect(stderr).toContain(" 2 pass\n 0 fail");
    expect(exitCode).toBe(0);
  });
});
