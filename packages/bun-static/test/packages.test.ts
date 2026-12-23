// What a bundle would lose of the modules of packages, and some small things that a program could tell from Bun.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

const INFERRED = ["--without=parts", "--check"];
const OPEN = ["--without=closed,parts", "--check"];
const PARTS = ["--without=inference", "--check"];
const LINKED = ["--without=bundler", "--check"];
const SEALED = ["--without=inference,linker", "--sealed"];

/** The first file is the entry. Those below "p/" are of a package. */
function agrees(name: string, files: Record<string, string>, modes = [INFERRED, LINKED, SEALED]) {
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
      const expected = await run(bunExe(), entry);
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

// Namespaces and enums

const CHANGE = `${ATTEMPT} const change = o => console.log(attempt(() => (o.x = 2)), attempt(() => (o.added = 2)), attempt(() => delete o.x), o.x, o.added);`;
agrees("a namespace cannot be changed, and prints its values", {
  "main.mjs": `${CHANGE} import * as a from "p/a.mjs"; import { types } from "node:util";
    for (const o of [a, await import("p/b.mjs"), await import("p/c.cjs")]) change(o);
    console.log(a, types.isModuleNamespaceObject(a));`,
  "p/a.mjs": `export let x = 1;`,
  "p/b.mjs": `export let x = 1;`,
  "p/c.cjs": `module.exports = { x: 1 };`,
});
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

// Sparse arrays

agrees(
  "toSpliced and Buffer.from leave a long array sparse",
  {
    "main.mjs": `${ATTEMPT} const list = Array(2e9 * process.argv.length); list[2] = 1.5; list[list.length - 1] = 7;
    console.log(list.toSpliced(4).join(), list.toSpliced(3, list.length - 5, 9).join(), list.toSpliced(3 - list.length).join());
    const other = Array(1e6 * process.argv.length); other[1999999] = 258.5;
    console.log(Buffer.from(other).indexOf(2));
    if (import.meta.path.includes("$bunfs")) attempt(() => Buffer.from(list).length);`,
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
  "a byte stream refuses the memory of the engine's WebAssembly",
  {
    "main.mjs": `const memory = (0, eval)("(class { static async f() { Atomics; } }, new WebAssembly.Memory({ initial: 1 }))");
    new ReadableStream({ type: "bytes", start(c) { try { c.enqueue(new Uint8Array(memory.buffer, 0, 4)); } catch (error) { console.log(error.message); } } });`,
  },
  [PARTS],
);
