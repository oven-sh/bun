// What a bundle would lose of the modules of packages, and some small things that a program could tell from Bun.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { flatten } from "../src/bundle";
import { storesThroughAlias } from "../src/modules/enums";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

const INFERRED = ["--without=parts", "--check"];
const OPEN = ["--without=closed,parts", "--check"];
const PARTS = ["--without=inference", "--check"];
const LINKED = ["--without=bundler", "--check"];
const SEALED = ["--without=inference,linker", "--sealed"];

/** The first file is the entry. Those below "p/" are of a package. */
function agrees(name: string, files: Record<string, string>, modes = [INFERRED, LINKED, SEALED], stdout?: string) {
  const placed = Object.entries(files).map(([path, text]) => [path.replace(/^p\//, "node_modules/p/"), text]);
  describe.concurrent.skipIf(!hasTier)(name, () => {
    test.each(modes.map(flags => flags.join(" ")))("%s", async flags => {
      using directory = tempDir("bun-static-packages", Object.fromEntries(placed));
      const [cwd, [[entry]]] = [`${directory}`, placed];
      async function run(...cmd: string[]) {
        if (isASAN) cmd.unshift("setarch", "-R");
        await using proc = Bun.spawn({ cmd, cwd, stderr: "pipe", env: bunEnv });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        return { stdout, stderr, exitCode };
      }
      const expected = stdout ? { stdout, stderr: "", exitCode: 0 } : await run(bunExe(), entry);
      expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
      const built = await run(
        bunExe(),
        join(import.meta.dir, "../cli.ts"),
        entry,
        "-o",
        "program",
        ...flags.split(" "),
      );
      expect(built.exitCode ? built : await run(`${cwd}/program`)).toEqual(expected);
    });
  });
}
const ATTEMPT = `const attempt = f => { try { return String(f()); } catch (error) { return error.name; } };`;

// Patches

const PATCHED = {
  "user.mjs": `import { hostname } from "os"; console.log(hostname() === "patched");`,
  "p/index.js": `const os = require("os"); os.hostname = () => "patched";`,
};
agrees(
  "an import sees a patch although the module also has an import()",
  {
    "main.mjs": `import "p"; await import("./user.mjs"); console.log((await import("os")).hostname() === "patched");`,
    ...PATCHED,
  },
  [INFERRED, PARTS],
);
agrees(
  "beside a patch, an import() has the members that the build does not see being added",
  {
    "main.mjs": `const os = require("node:os");
      os.hostname = () => "patched";
      Object.assign(os, { assigned: 1 })[["comp", "uted"].join("")] = 2;
      const names = await import("node:os");
      console.log(names.hostname(), names.assigned, names.computed, Object.keys(names).join());`,
  },
  [LINKED, ["--without=bundler,inference", "--check"], ["--without=bundler,parts", "--check"]],
);

for (const patch of ["", `os.hostname = () => "patched";`])
  agrees(
    `an import() has the members that were added before it${patch && ", beside a patch"}`,
    {
      "main.mjs": `const os = require("node:os");
        let reads = 0;
        Object.defineProperty(os, "counted", { enumerable: true, get: () => ++reads });
        os.added = 1; ${patch}
        const names = await import("node:os");
        console.log(reads);
        os.added = os.late = 2;
        console.log(names.counted, names.added, "late" in names, reads, Object.keys(names).join());
        console.log(names.hostname() === "patched", names.default === os, names === (await import("os")));
        console.log(names === (await import("./user.mjs")).names);`,
      "user.mjs": `export * as names from "os";`,
    },
    [LINKED, ["--without=bundler,inference", "--check"], ["--without=bundler,parts", "--check"]],
  );
agrees(
  "an import() keeps what is patched later",
  {
    "main.mjs": `const os = await import("os"); await import("p"); await import("./user.mjs"); console.log(os.hostname() === "patched");`,
    ...PATCHED,
  },
  [INFERRED, PARTS],
);

// Order

agrees("an import() of a module that awaits starts later", {
  "main.mjs": `const loading = import("p/a.mjs"); console.log("main"); await loading;`,
  "p/a.mjs": `console.log("a"); await 0; export const x = 1;`,
});
agrees("modules that await start in the order of their imports", {
  "main.mjs": `await import("p/root.mjs");`,
  "p/root.mjs": `import "./a.mjs"; import "./b.mjs"; import "./c.mjs"; console.log("root");`,
  "p/a.mjs": `import "./between.mjs"; console.log("a");`,
  "p/between.mjs": `import "./waits.mjs"; console.log("between");`,
  "p/b.mjs": `console.log("b");`,
  "p/c.mjs": `import "./waits.mjs"; console.log("c");`,
  "p/waits.mjs": `console.log("before"); await 0; console.log("after");`,
});
agrees("a module awaits the import() of one that imports it", {
  "main.mjs": `await import("p/a.mjs");`,
  "p/a.mjs": `await new Promise(setImmediate); await import("./b.mjs"); export var x = [1]; console.log("a");`,
  "p/b.mjs": `import { x } from "./a.mjs"; console.log("b", x);`,
});
agrees("an import() waits for a module that awaits something else", {
  "main.mjs": `const started = Promise.withResolvers(); globalThis.started = started.resolve;
    const first = import("p/a.mjs"); await started.promise;
    await (await import("p/tools.mjs")).load(); await first;`,
  "p/a.mjs": `import "./tools.mjs"; started(); await Bun.sleep(50); export var x = [1]; console.log("a");`,
  "p/tools.mjs": `export const load = () => import("./b.mjs");`,
  "p/b.mjs": `import { x } from "./a.mjs"; console.log("b", x);`,
});
for (const [how, imports, call, helper] of [
  ["a list", "{ list }", "list[0]()", `export const list = [], count = list.push(() => import("./b.mjs"));`],
  ["a name that is not ASCII", "{ é }", "é()", `export const é = () => import("./b.mjs");`],
  ["a namespace", "* as all", "Object.values(all)[0]()", `export * from "./more.mjs";`],
])
  agrees(`a module awaits the import() of its importer through ${how}`, {
    "main.mjs": `await import("p/a.mjs");`,
    "p/a.mjs": `import ${imports} from "./helper.mjs"; await ${call}; console.log("a");`,
    "p/helper.mjs": helper,
    "p/more.mjs": `export const load = () => import("./b.mjs");`,
    "p/b.mjs": `import "./a.mjs"; console.log("b");`,
  });
agrees(
  "a module awaits the import() of one that imports its importer",
  {
    "main.mjs": `await import("p/root.mjs");`,
    "p/root.mjs": `import "./a.mjs"; console.log("root");`,
    "p/a.mjs": `await import("./b.mjs"); console.log("a");`,
    "p/b.mjs": `import "./root.mjs"; console.log("b");`,
  },
  [INFERRED, SEALED],
);
agrees(
  "an import() waits for a module that has only started it",
  {
    "main.mjs": `await import("p/a.mjs");`,
    "p/a.mjs": `import { started } from "./helper.mjs"; await started.promise; await 0; export var x = [1];`,
    "p/helper.mjs": `export const started = Promise.withResolvers(); setImmediate(() => import("./b.mjs"));`,
    "p/b.mjs": `import "./c.mjs"; import { x } from "./a.mjs"; console.log(x);`,
    "p/c.mjs": `import { started } from "./helper.mjs"; started.resolve();`,
  },
  [INFERRED, SEALED],
);
// On a busy machine, Bun's own order varies.
agrees(
  "of two import()s, the one with fewer levels of files runs first",
  {
    "main.mjs": `await Promise.all([import("p/deep.mjs"), import("p/waits.mjs")]);
    await Promise.all([import("p/flat.mjs"), import("p/too.mjs")]);`,
    "p/deep.mjs": `import "./below.mjs"; console.log("deep");`,
    "p/below.mjs": `export {}; console.log("below");`,
    "p/waits.mjs": `console.log("waits"); await 0;`,
    "p/flat.mjs": `export {}; console.log("flat");`,
    "p/too.mjs": `console.log("too"); await 0;`,
  },
  undefined,
  "waits\nbelow\ndeep\nflat\ntoo\n",
);
const WAITS = {
  "p/waits.mjs": `import { d } from "./data.mjs"; export const w = await d;`,
  "p/data.mjs": `export const d = [1];`,
};
agrees("a module that awaits has a name that is not ASCII", {
  "main.mjs": `await import("p/a.mjs");`,
  "p/a.mjs": `import { e } from "./é.mjs"; import { w } from "./waits.mjs"; console.log(e, w);`,
  "p/é.mjs": `import { w } from "./waits.mjs"; export const e = [await w];`,
  ...WAITS,
});
agrees("a module that awaits is a bundle itself", {
  "main.mjs": `await import("p/a.mjs");`,
  "p/a.mjs": `import { w } from "./waits.mjs";
    var __promiseAll = list => Promise.all(list), init_b = [async () => console.log(await w)][0];
    await __promiseAll([init_b(), init_b()]);`,
  ...WAITS,
});
agrees("a module that awaits has the text of a bundle", {
  "main.mjs": `await import("p/a.mjs");`,
  "p/a.mjs": 'import { w } from "./waits.mjs"; console.log(w, `\n// node_modules/p/data.mjs\nvar d;\n`);',
  ...WAITS,
});
agrees(
  "a script requires a module that imports it",
  {
    "main.mjs": `import("p/root.mjs");`,
    "p/root.mjs": `import "./inner.mjs"; import "./script.cjs"; console.log("root");`,
    "p/script.cjs": `exports.early = 1; require("./inner.mjs"); exports.late = 2; console.log("script");`,
    "p/inner.mjs": `import "./script.cjs"; console.log("inner");`,
  },
  [INFERRED, PARTS],
);
agrees(
  "the import() of such a script gets all of its exports",
  {
    "main.cjs": `require("./loads.mjs");`,
    "loads.mjs": `import("p/script.cjs").then(() => import("p/later.mjs"));`,
    "p/script.cjs": `exports.early = 1; require("./inner.mjs"); exports.late = 2;`,
    "p/inner.mjs": `import { early } from "./script.cjs"; console.log(early);`,
    "p/later.mjs": `import { late } from "./script.cjs"; console.log(late);`,
  },
  [INFERRED, PARTS],
);

// Dead zones

agrees("the variables of a module have dead zones", {
  "main.mjs": `await import("p/a.mjs");`,
  "p/a.mjs": `${ATTEMPT}
    class Early { field = flag; static outer() { return this.inner(); } static inner() { return b; } }
    const holder = { method() { return typeof c; } };
    function all() {
      console.log(attempt(() => new Early()), attempt(() => Early.outer()), attempt(() => holder.method()));
      console.log(attempt(() => [1].map(() => ({ list }))), attempt(() => old), attempt(() => new Late()));
    }
    all();
    const flag = Date.now() > 0, { b, c } = { b: flag, c: flag };
    let list = [flag];
    var old = [flag];
    class Late extends Early { static copy = flag; }
    all();`,
});
agrees("a cycle reads a dead zone", {
  "main.mjs": `await import("p/a.mjs");`,
  "p/a.mjs": `import "./b.mjs"; export const x = [1];`,
  "p/b.mjs": `${ATTEMPT} import { x } from "./a.mjs"; console.log(attempt(() => x));`,
});
agrees("the variables of a script have dead zones", {
  "main.mjs": `import "p";`,
  "p/index.js": `${ATTEMPT} function f() { return x; } console.log(attempt(f)); const x = [1]; console.log(attempt(f)); module.exports = f;`,
});
agrees("the variables of TypeScript have dead zones", {
  "main.mjs": `await import("p/a.ts");`,
  "p/a.ts": `${ATTEMPT} function f() { return g(g(1)); } console.log(attempt(f)); const g = [(x: number) => [x]][0]; console.log(attempt(f)); export {};`,
});
test("the loops of a package's functions check no dead zone", async () => {
  using directory = tempDir("bun-static-packages", {
    "main.mjs": `import "p/a.mjs";`,
    "node_modules/p/a.mjs": `function f(n) { while (n--) a.push(n); return n > 0 && b; } f(0); const a = [], b = [];`,
  });
  const { source } = await flatten(join(`${directory}`, "main.mjs"), true, { script: "/program" }, {});
  expect(source.match(/__isReady\(".*?"/g)).toEqual(['__isReady("b"']);
});
agrees("a pattern reads its own variables", {
  "main.mjs": `import "p/a.mjs";`,
  "p/a.mjs": `function f(reads) { return reads && a; } f(false); export const { a, b = f(true) } = { a: [1] }; console.log(b);`,
});
agrees("a script has new.target ahead of a declaration", {
  "main.mjs": `import "p";`,
  "p/index.js": `function f(reads) { return reads && a; } console.log(f(new.target)); const a = [1]; exports.f = f;`,
});
agrees("a cycle is entered through a file that the build passes over", {
  "main.mjs": `await import("p/user.mjs");`,
  "p/package.json": `{ "sideEffects": false }`,
  "p/user.mjs": `import { a } from "./all.mjs"; console.log(a.length);`,
  "p/all.mjs": `export { b } from "./b.mjs"; export { a } from "./a.mjs";`,
  "p/a.mjs": `import { b } from "./b.mjs"; export const a = [() => b];`,
  "p/b.mjs": `import { a } from "./a.mjs"; export const b = [a];`,
});

// Namespaces and enums

const CHANGE = `${ATTEMPT} const change = o => console.log(attempt(() => (o.x = 2)), attempt(() => (o.added = 2)), attempt(() => delete o.x), o.x, o.added);`;
agrees("a namespace cannot be changed, and prints its values", {
  "main.mjs": `${CHANGE} import * as a from "p/a.mjs"; import { types } from "node:util";
    for (const o of [a, await import("p/b.mjs"), await import("p/c.cjs")]) change(o);
    console.log(a, types.isModuleNamespaceObject(a));
    const tagged = Object.defineProperty(Object.create(null), Symbol.toStringTag, { value: "Module", writable: true });
    for (const other of [new Proxy(a, {}), tagged]) console.log(types.isProxy(other), types.isModuleNamespaceObject(other));`,
  "p/a.mjs": `export let x = 1;`,
  "p/b.mjs": `export let x = 1;`,
  "p/c.cjs": `module.exports = { x: 1 };`,
});
agrees("a namespace equals an object with its values", {
  "main.mjs": `import * as a from "p/a.mjs"; console.log(Bun.deepEquals(a, { x: 1 }));`,
  "p/a.mjs": `export let x = 1;`,
});
agrees(
  "Object.assign marks a namespace",
  {
    "main.mjs": `import * as a from "p/a.mjs"; console.log(Object.assign(a, { __esModule: true }).__esModule);`,
    "p/a.mjs": `export let x = 1;`,
  },
  [INFERRED, SEALED],
);
agrees("the exports of a script can still be added to", {
  "main.mjs": `import a from "p/a.js"; import React from "react";
    for (const o of [a, React, require("react"), require("p/b.json")]) console.log((o.added = 1), o.added);`,
  "p/a.js": `exports.x = 1;`,
  "p/b.json": `{ "x": 1 }`,
  "node_modules/react/index.js": `exports.x = 1;`,
});
for (const store of [
  `const alias: any = Kind; alias.A = 5;`,
  `Object.assign(Kind, { A: 5 });`,
  `function translate(o: any) { for (const key in o) o[key] = key + "!"; } translate(Kind);`,
])
  agrees(
    `an enum after ${store}`,
    {
      "main.ts": `import { Kind } from "./kind"; ${store} console.log(Kind.A);`,
      "kind.ts": `export enum Kind { A = 1, B }`,
    },
    [INFERRED],
  );
test("a function that only reads an enum does not store to it", () => {
  const source = "\nvar names = (o) => Object.keys(o);\nfunction put(o, k) {\n  o[k] = 1;\n}\n";
  expect(["names", "put"].map(f => storesThroughAlias(`${source}${f}(Kind);`, new Set(["Kind.A"])))).toEqual([
    false,
    true,
  ]);
});

// Sparse arrays

agrees(
  "toSpliced and Buffer.from leave a long array sparse",
  {
    "main.mjs": `${ATTEMPT} const list = Array(2e9 * process.argv.length); list[2] = 1.5; list[list.length - 1] = 7;
    console.log(list.toSpliced(4).join(), list.toSpliced(3, list.length - 5, 9).join(), list.toSpliced(3 - list.length).join());
    const other = Array(1e6 * process.argv.length); other[1999999] = 258.5;
    console.log(Buffer.from(other).indexOf(2));
    // To go through all of it takes minutes, as in Bun.
    const last = Array(list.length); last[2] = { valueOf() { throw new RangeError(); } };
    if (import.meta.path.includes("$bunfs")) attempt(() => Buffer.from(last).length);`,
  },
  [INFERRED, OPEN, PARTS],
);

// Stack traces

const FRAMES = String.raw`const show = error => console.log(error.stack.replace(/[^\s(]*main\.mjs:(\d+):\d+/g, "$1"));`;
agrees(
  "the line of a call on the spot and of a disposal",
  {
    "main.mjs": `${FRAMES} Error.stackTraceLimit = 2;
    (function () {
      show(new Error("called"));
      if (process.argv.length) {
        console.log("}");
      }
    })();
    function dispose() { show(new Error("disposed")); }
    function use() {
      using resource = { [Symbol.dispose]: dispose };
      console.log("used");
    }
    use();`,
  },
  [OPEN, PARTS],
);
agrees(
  "the frames that await",
  {
    "main.mjs": `${FRAMES} import { readFile } from "node:fs/promises";
    const arrow = async () => await readFile("/no/such/file");
    async function* generator() { yield await arrow(); }
    generator().next().catch(show);`,
  },
  [OPEN, PARTS],
);
agrees(
  "a comment names an evaluated text",
  {
    "main.mjs": String.raw`for (const end of ["//# sourceURL=é.js", "//# sourceURL=a b", "//# sourceURL=a\n//@ sourceURL=b ", "'//# sourceURL=c'"])
    console.log(Function("return new Error();\n" + end + " ".repeat(process.argv.length))().stack.split("\n")[1].replace(/file:.*/, ""));`,
  },
  [OPEN, PARTS],
);
agrees(
  "an error keeps its place when its stack is assigned",
  {
    "main.mjs": `const error = new Error("" + process.argv.length); error.stack = "assigned"; console.log(Object.getOwnPropertyNames(error).join());`,
  },
  [OPEN, PARTS],
);
agrees(
  "a SyntaxError has a frame of the parser",
  {
    "main.mjs": `import { inspect } from "node:util"; console.log(inspect(new SyntaxError("" + process.argv.length)).includes("<parse>"));`,
  },
  [INFERRED],
);

// The engine's objects

agrees(
  "the engine's objects inherit what is added to Object.prototype",
  {
    "main.mjs": `import vm from "node:vm";
    const objects = [vm.runInThisContext("var a = { x: 1 }; a"), vm.runInThisContext("var b = Object.create(null); b"), vm.runInNewContext("({})")];
    Object.prototype.toJSON = () => 7;
    Object.defineProperty(Object.prototype, "should", { get() { return this.x; } });
    for (const o of objects) console.log(JSON.stringify(o), o.should, "should" in o);`,
  },
  [OPEN, PARTS],
);
agrees(
  "what is added to Object.prototype is no option of native code",
  {
    "main.mjs": `import vm from "node:vm"; import fs from "node:fs"; import path from "node:path";
    using server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: request => new Response(request.method) });
    for (const options of [vm.runInThisContext("var a = {}; a"), {}])
      for (const [key, value, call] of [
        ["encoding", "hex", () => typeof fs.readFileSync("main.mjs", options)],
        ["method", "PUT", async () => (await fetch(server.url, options)).text()],
        ["fatal", true, () => new TextDecoder("utf-8", options).fatal],
        ["stream", true, () => new TextDecoder().decode(new Uint8Array([226]), options).length],
        ["countAnsiEscapeCodes", true, () => Bun.stringWidth("\x1b[1ma", options)],
        ["dir", "/x", () => path.format(options)],
      ])
        for (const d of [{ value, writable: true }, { get: () => value, set(value) { Object.defineProperty(this, key, { value, writable: true }); } }]) {
          Object.defineProperty(Object.prototype, key, { ...d, configurable: true });
          const result = await call();
          delete Object.prototype[key];
          console.log(key, result);
        }`,
  },
  [OPEN, PARTS],
);
agrees(
  "a byte stream refuses the memory of the engine's WebAssembly",
  {
    "main.mjs": `const memory = (0, eval)("(class { static async f() { Atomics; } }, new WebAssembly.Memory({ initial: 1 }))");
    new ReadableStream({ type: "bytes", start(c) { try { c.enqueue(new Uint8Array(memory.buffer, 0, 4)); } catch (error) { console.log(error.message); } } });`,
  },
  [PARTS],
);

// Names, marks and texts

agrees("the only import is an import() of a name beyond ASCII", {
  "main.mjs": `console.log((await import("p/設定.mjs")).default);`,
  "p/設定.mjs": `export default 1;`,
});
agrees("a namespace can be marked", {
  "main.mjs": `import * as a from "p/a.mjs"; import b from "p/b.cjs";
  const mark = m => ((m.__esModule ??= true), m);
  console.log(mark(a).__esModule, b);`,
  "p/a.mjs": `export const x = 1;`,
  "p/b.cjs": `"use strict"; const m = require("./c.mjs"); m.__esModule = true; module.exports = m.y;`,
  "p/c.mjs": `export const y = 2;`,
});
agrees("a namespace is sealed and not frozen", {
  "main.mjs": `import * as a from "p/a.mjs"; ${ATTEMPT}
  for (const m of [a, await import("p/a.mjs")]) console.log(Object.isFrozen(m), Object.isSealed(m), attempt(() => (m.x = 2)));`,
  "p/a.mjs": `export const x = 1;`,
});
agrees("the default of a file that exports a required module is its namespace", {
  "main.mjs": `import a from "p/a.cjs"; import b from "p/b.cjs"; console.log(typeof a, a.x, a.default, a === b);`,
  "p/a.cjs": `module.exports = require("./m.mjs");`,
  "p/b.cjs": `const m = require("./m.mjs"); console.log(m.x); module.exports = m;`,
  "p/m.mjs": `export const x = 1; export default 2;`,
});
agrees("the text of a function has no checks of dead zones", {
  "main.mjs": `import { read } from "p/a.mjs"; console.log(new Function("late", "return " + read)([5])(true));`,
  "p/a.mjs": `import "./b.mjs"; export function read(now) { return now ? late[0] + late.length : 0; }
  read(process.argv.length > 9); export const late = [1];`,
  "p/b.mjs": `import { read } from "./a.mjs"; read(process.argv.length > 9);`,
});
agrees("the text of a function requires as it was written", {
  "main.mjs": `import f from "p/a.cjs"; console.log(new Function("require", "return " + f)(() => ({ sep: 1 }))(), f());`,
  "p/a.cjs": `module.exports = () => require("path").sep;`,
});
agrees("the text of a function keeps a require of its own", {
  "main.mjs": `import { f } from "p/a.mjs"; import g from "p/b.cjs"; for (const h of [f, g]) console.log(new Function("return " + h)()());`,
  "p/a.mjs": `export function f() { function __module(name) { return name; } return __module("a") + __module("b"); }`,
  "p/b.cjs": `module.exports = () => 'var fs = __require("fs");';`,
});

// Cycles in a package without side effects

for (const main of [`import { i } from "p/i.mjs"; console.log(i);`, `console.log((await import("p/i.mjs")).i);`])
  agrees(`a cycle is entered where its barrel enters it: ${main}`, {
    "main.mjs": main,
    "p/package.json": `{ "sideEffects": false }`,
    "p/i.mjs": `import { base } from "./all.mjs"; export const i = base.make();`,
    "p/all.mjs": `export * from "./index.mjs";`,
    "p/index.mjs": `export { derived } from "./derived.mjs"; export { base } from "./base.mjs";`,
    "p/base.mjs": `import { derived } from "./derived.mjs"; export const base = { name: "base", make: () => derived };`,
    "p/derived.mjs": `import { base } from "./base.mjs"; export const derived = { of: base.name };`,
  });

// What surrounds an import()

const EVERY_LOADER = [INFERRED, OPEN, LINKED, SEALED, ["--without=inference,bundler", "--check"]];
for (const rest of ["", "await 0;"])
  agrees(
    `an import() runs its modules in no context ${rest}`,
    {
      "main.mjs": `import { AsyncLocalStorage } from "node:async_hooks";
      const storage = new AsyncLocalStorage();
      globalThis.show = where => console.log(where, storage.getStore());
      storage.run(1, async () => {
        const loading = import("p/a.mjs");
        show("asked"), await loading, await import("p/b.cjs").then(() => show("then")), show("loaded");
      });`,
      "p/a.mjs": `${rest} show("a");`,
      "p/b.cjs": `module.exports = show("b"); setTimeout(show, 0, "timer");`,
    },
    EVERY_LOADER,
  );
agrees(
  "an import() does not wait for a module that awaits it by way of a table",
  {
    "main.mjs": `import("p/root.mjs").then(() => console.log("done"));`,
    "p/root.mjs": `import "./setup.mjs"; import "./core.mjs";`,
    "p/table.mjs": `export const table = []; export const add = f => table.push(f);`,
    "p/setup.mjs": `import { add } from "./table.mjs"; add(async () => import("./plugin.mjs").finally(() => {}));`,
    "p/core.mjs": `import { table } from "./table.mjs"; export const early = 1; await Promise.all(table.map(f => f()));`,
    "p/plugin.mjs": `import { early } from "./core.mjs"; console.log(early);`,
  },
  EVERY_LOADER,
);
const PRELOADS = {
  "p/core.mjs": `import { start } from "./start.mjs"; await start(); export const late = [1];`,
  "p/start.mjs": `export async function start() { import("./plugin.mjs"); for (let n = 0; n < 1000; n++) await 0; }`,
  "p/plugin.mjs": `import { late } from "./core.mjs"; console.log(late[0]);`,
};
agrees(
  "an import() waits for a module that only starts it",
  { "main.mjs": `import("p/core.mjs");`, ...PRELOADS },
  EVERY_LOADER,
);
agrees("an import() waits for an entry that only starts it", PRELOADS, EVERY_LOADER);
agrees(
  "an import() does not wait for a module that awaits it some jobs later",
  {
    "main.mjs": `import("p/core.mjs").then(() => console.log("done"));`,
    "p/core.mjs": `import { start } from "./start.mjs"; const loading = start(); for (let n = 0; n < 50; n++) await 0; await loading;`,
    "p/start.mjs": `export const start = () => import("./plugin.mjs");`,
    "p/plugin.mjs": `import "./core.mjs";`,
  },
  EVERY_LOADER,
);
agrees("an import() waits for a referrer that was not pending yet", {
  "main.mjs": `import("p/root.mjs");`,
  "p/root.mjs": `import "./early.mjs"; export function load() { import("./plugin.mjs"); } await 0; console.log("root");`,
  "p/early.mjs": `import { load } from "./root.mjs"; load(); for (let n = 0; n < 1000; n++) await 0;`,
  "p/plugin.mjs": `import "./root.mjs"; console.log("plugin");`,
});
agrees("a require in a job keeps its context", {
  "main.mjs": `import { AsyncLocalStorage } from "node:async_hooks"; import load from "p/load.cjs";
  (globalThis.storage = new AsyncLocalStorage()).run(1, load);`,
  "p/load.cjs": `module.exports = () => Promise.resolve().then(() => require("./a.cjs")).then(() => import("./a.cjs"));`,
  "p/a.cjs": `module.exports = console.log(storage.getStore());`,
});
agrees(
  "an import() in the handler of a server waits for the module that has started it",
  {
    "main.mjs": `import("p/core.mjs");`,
    "p/core.mjs": `import { start } from "./start.mjs"; await new Promise(start); export const late = ["late"];`,
    "p/start.mjs": `export async function start(goOn) {
      const answer = async () => (await Bun.sleep(1), setImmediate(setImmediate, goOn), new Response((await import("./plugin.mjs")).text));
      using server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: answer });
      console.log(await (await fetch(server.url)).text());
    }`,
    "p/plugin.mjs": `import { late } from "./core.mjs"; export const text = late[0];`,
  },
  [PARTS, SEALED],
);

// Bun finishes these if its files take long enough.

const CYCLE = {
  "main.mjs": `import("p/core.mjs").then(() => console.log("done"));`,
  "p/start.mjs": `export const start = () => import("./plugin.mjs"), preload = () => void import("./above.mjs");`,
  "p/plugin.mjs": `import "./core.mjs"; console.log("plugin");`,
  "p/above.mjs": `import "./plugin.mjs";`,
};
const TURN = "await new Promise(resolve => setImmediate(resolve));";
for (const [when, text] of Object.entries({
  "in a later turn": `const loading = start(); ${TURN} await loading;`,
  "step by step": `const a = start(); a.catch(() => {}); ${TURN} const b = Promise.all([a]); ${TURN} await (async () => b)();`,
  "behind another import()": `preload(); ${TURN} await start();`,
  "in many ways": `const loading = start(); await Promise.all(Array.from({ length: 5000 }, () => loading.then(() => 1)));`,
}))
  agrees(
    `an import() does not wait for a module that awaits it ${when}`,
    { ...CYCLE, "p/core.mjs": `import { preload, start } from "./start.mjs"; ${text}` },
    EVERY_LOADER,
    "plugin\ndone\n",
  );
agrees(
  "a cycle is not entered by the wrong one of two import()s",
  {
    ...CYCLE,
    "main.mjs": `Promise.all([import("p/above.mjs"), import("p/core.mjs")]).then(() => console.log("done"));`,
    "p/core.mjs": `await import("./plugin.mjs");`,
  },
  [INFERRED, LINKED, SEALED],
  "plugin\ndone\n",
);
agrees("a cycle that always waits for itself still does", {
  ...CYCLE,
  "main.mjs": `import("p/plugin.mjs").then(() => console.log("done"));`,
  "p/core.mjs": `console.log("core"); await import("./plugin.mjs");`,
});
agrees(
  "a deferred import() does not wait for a module that awaits it",
  {
    "main.mjs": `export const early = [1]; console.log((await import.defer("./plugin.mjs")).value);`,
    "plugin.mjs": `import { early } from "./main.mjs"; await 0; export const value = early;`,
  },
  [LINKED],
);
