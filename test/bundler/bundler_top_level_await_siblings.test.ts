import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "path";

// A module with a top-level await holds up the modules that import it, and no others. The output is the one of Node.js.
// `isCompiledToo`: also in an executable. It has the same bundle and is a copy of bun, so only a few are built.
type Case = {
  files: Record<string, string>;
  stdout: string[];
  functions?: string[];
  isBundleOnly?: boolean;
  isCompiledToo?: boolean;
};
const cases: Record<string, Case> = {
  "an import() that an import cycle calls while it starts": {
    files: {
      "main.mjs": `await import("./m0.mjs").catch(e => console.log("m0:", e.message)); await globalThis.m2; console.log("main");`,
      "m0.mjs": `import "./m1.mjs"; import "./m3.mjs"; import "./m2.mjs"; console.log("not reached");`,
      "m1.mjs": `import "./m3.mjs"; import "./m0.mjs"; console.log("m1"); await null; throw new Error("from m1");`,
      "m2.mjs": `import "./m4.mjs"; console.log("not reached");`,
      "m3.mjs": `globalThis.m2 = import("./m2.mjs").catch(e => console.log("m2:", e.message));`,
      "m4.mjs": `import "./m0.mjs"; import "./m1.mjs"; console.log("not reached"); await 0;`,
    },
    stdout: ["m1", "m0: from m1", "m2: from m1", "main"],
    isCompiledToo: true,
  },
  "an import() of a module without an await beside one with it": {
    files: {
      "main.mjs": `await Promise.all([import("./a.mjs").then(() => console.log("got a")), import("./c.cjs").then(() => console.log("got c"))]);`,
      "a.mjs": `import "./c.cjs"; console.log("a starts"); await 0; console.log("a ends");`,
      "c.cjs": `console.log("c"); exports.c = 1;`,
    },
    stdout: ["c", "a starts", "a ends", "got c", "got a"],
    // From source, "got c" comes as soon as that file is read, which can be before "a starts".
    isBundleOnly: true,
  },
  // Node.js ends with exit code 13.
  "an import() of a module that imports the entry point": {
    files: {
      "main.mjs": `await import("./b.mjs"); console.log("main");`,
      "b.mjs": `import "./main.mjs"; await 0; console.log("b");`,
    },
    stdout: ["b", "main"],
  },
  "an import() of a module that imports the entry point, awaited later": {
    files: {
      "main.mjs": `const b = import("./b.mjs"); const load = () => import("./c.mjs"); await b; await load(); console.log("main");`,
      "b.mjs": `import "./main.mjs"; await 0; console.log("b");`,
      "c.mjs": `import "./main.mjs"; await 0; console.log("c");`,
    },
    stdout: ["b", "c", "main"],
    isCompiledToo: true,
  },
  "an import() of a module that imports the entry point, which doesn't await it": {
    files: {
      "main.mjs": `import("./b.mjs").then(() => console.log("got b")); await 0; await 0; await 0; console.log("main");`,
      "b.mjs": `import "./main.mjs"; await 0; console.log("b");`,
    },
    stdout: ["main", "b", "got b"],
  },
  "a sibling runs during the await": {
    files: {
      "main.mjs": `import "./a.mjs"; import "./b.mjs"; console.log("main");`,
      "a.mjs": `console.log("a"); await 0; console.log("a sees", globalThis.b);`,
      "b.mjs": `globalThis.b = "set"; console.log("b");`,
    },
    stdout: ["a", "b", "a sees set", "main"],
    functions: ["init_a"],
  },
  "a sibling resolves what the module awaits": {
    files: {
      "main.mjs": `import "./w.mjs"; import "./a.mjs"; import "./b.mjs"; console.log("main");`,
      "w.mjs": `globalThis.w = Promise.withResolvers();`,
      "a.mjs": `console.log("a got", await w.promise);`,
      "b.mjs": `w.resolve("b");`,
    },
    stdout: ["a got b", "main"],
    functions: ["init_a"],
  },
  "two siblings wait at the same time": {
    files: {
      "main.mjs": `import { a } from "./a.mjs"; import { b } from "./b.mjs"; console.log("main", a, b);`,
      "a.mjs": `console.log("a starts"); for (let i = 0; i < 9; i++) await 0; export const a = "a"; console.log("a ends");`,
      "b.mjs": `console.log("b starts"); await 0; export const b = "b"; console.log("b ends");`,
    },
    stdout: ["a starts", "b starts", "b ends", "a ends", "main a b"],
    functions: ["init_a", "init_b"],
  },
  "what imports the module waits, and what follows doesn't": {
    files: {
      "main.mjs": `import { p } from "./p.mjs"; import "./c.mjs"; console.log("main", p);`,
      "p.mjs": `import { a } from "./a.mjs"; import "./d.mjs"; export const p = "p " + a; console.log("p");`,
      "a.mjs": `await 0; export const a = "a"; console.log("a");`,
      "c.mjs": `console.log("c");`,
      "d.mjs": `console.log("d");`,
    },
    stdout: ["d", "c", "a", "p", "main p a"],
    functions: ["init_a"],
  },
  "export * from the module": {
    files: {
      "main.mjs": `export * from "./a.mjs"; import * as b from "./b.mjs"; console.log("main", b.b);`,
      "a.mjs": `await 0; console.log("a sees", globalThis.b); export const a = 1;`,
      "b.mjs": `globalThis.b = "set"; export const b = 2;`,
    },
    stdout: ["a sees set", "main 2"],
    functions: ["init_a"],
  },
  "export * behind an import of a CommonJS module, in an import cycle": {
    files: {
      "main.mjs": `const top = await import("./top.mjs"); console.log(top.a, top.b(), top.x);`,
      "top.mjs": `export * from "./a.mjs"; import c from "./c.cjs"; export const x = c.x; export * from "./b.mjs";`,
      "a.mjs": `export const a = await Promise.resolve("a");`,
      "b.mjs": `import { a } from "./top.mjs"; export const b = () => a;`,
      "c.cjs": `const c = { x: 1 }; module.exports = c;`,
    },
    stdout: ["a a 1"],
  },
  "export * from an external module and from the file itself, in an import cycle": {
    files: {
      "main.mjs": `const top = await import("./top.mjs"); console.log(top.a, top.b(), typeof top.join);`,
      "top.mjs": `export * from "./a.mjs"; export * from "node:path"; export * from "./top.mjs"; export * from "./b.mjs";`,
      "a.mjs": `export const a = await Promise.resolve("a");`,
      "b.mjs": `import { a } from "./top.mjs"; export const b = () => a;`,
    },
    stdout: ["a a function"],
  },
  "export * from the file itself, behind an import of a CommonJS module": {
    files: {
      "main.mjs": `const top = await import("./top.mjs"); console.log(top.a);`,
      "top.mjs": `export * from "./a.mjs"; import "./c.cjs"; export * from "./top.mjs";`,
      "a.mjs": `export const a = await Promise.resolve("a");`,
      "c.cjs": `const c = { x: 1 }; module.exports = c;`,
    },
    stdout: ["a"],
  },
  "export * from a CommonJS module between two others, in an import cycle": {
    files: {
      "main.mjs": `const top = await import("./top.mjs"); console.log(top.a, top.b(), top.c);`,
      "top.mjs": `export * from "./a.mjs"; export * from "./c.cjs"; export * from "./b.mjs";`,
      "a.mjs": `console.log("a"); await 0; export const a = "a";`,
      "b.mjs": `import { a } from "./top.mjs"; console.log("b"); export const b = () => a;`,
      "c.cjs": `console.log("c"); exports.c = "c";`,
    },
    stdout: ["a", "c", "b", "a a c"],
    // The module loader runs CommonJS while it loads the graph.
    isBundleOnly: true,
  },
  "an import cycle with an await": {
    files: {
      "main.mjs": `import "./x.mjs"; import "./s.mjs"; console.log("main");`,
      "x.mjs": `import "./y.mjs"; console.log("x");`,
      "y.mjs": `import "./x.mjs"; console.log("y starts"); await 0; console.log("y sees", globalThis.s);`,
      "s.mjs": `globalThis.s = "set"; console.log("s");`,
    },
    stdout: ["y starts", "s", "y sees set", "x", "main"],
    functions: ["init_y", "init_x"],
  },
  "a module that fails during the await of another": {
    files: {
      "main.mjs": `await import("./m.mjs").catch(e => console.log("failed", e.message));`,
      "m.mjs": `import "./a.mjs"; import "./b.mjs"; console.log("not reached");`,
      "a.mjs": `await 0; console.log("a goes on");`,
      "b.mjs": `console.log("b"); await 0; throw new Error("b");`,
    },
    stdout: ["b", "a goes on", "failed b"],
  },
  "a module that waits imports CommonJS": {
    files: {
      "main.mjs": `import "./p.mjs"; import "./e.cjs"; import "./f.mjs"; console.log("main");`,
      "p.mjs": `import "./c.cjs"; import "./b.mjs"; import "./a.mjs"; console.log("p");`,
      "a.mjs": `console.log("a starts"); await 0; console.log("a ends");`,
      "b.mjs": `console.log("b");`,
      "c.cjs": `console.log("c");`,
      "e.cjs": `console.log("e");`,
      "f.mjs": `console.log("f");`,
    },
    stdout: ["c", "b", "a starts", "e", "f", "a ends", "p", "main"],
    functions: ["init_a"],
  },
  "a module that an import() mentions before its place": {
    files: {
      "main.mjs": `import "./x.mjs"; import "./a.mjs"; import "./b.mjs"; console.log("main");`,
      "x.mjs": `globalThis.load = () => import("./a.mjs"); console.log("x");`,
      "a.mjs": `console.log("a starts"); await 0; console.log("a ends");`,
      "b.mjs": `console.log("b");`,
    },
    stdout: ["x", "a starts", "b", "a ends", "main"],
  },
  "several modules import what waits": {
    files: {
      "main.mjs": `import "./u.mjs"; import "./v.mjs"; import "./b.mjs"; import { x } from "./a.mjs"; console.log("main", x);`,
      "u.mjs": `import { x } from "./a.mjs"; export { x as y } from "./a.mjs"; console.log("u", x);`,
      "v.mjs": `import { x } from "./a.mjs"; export * from "./a.mjs"; import { y } from "./u.mjs"; console.log("v", x, y);`,
      "a.mjs": `console.log("a starts"); await 0; export const x = "x";`,
      "b.mjs": `console.log("b");`,
    },
    stdout: ["a starts", "b", "u x", "v x x", "main x"],
    functions: ["init_a"],
  },
  "a module outside of an import cycle waits for all of it": {
    files: {
      "main.mjs": `import "./r.mjs"; import "./p.mjs"; import "./z.mjs"; console.log("main");`,
      "r.mjs": `import "./m.mjs"; console.log("r starts"); await 0; console.log("r ends");`,
      "m.mjs": `import "./r.mjs"; console.log("m");`,
      "p.mjs": `console.log("p");`,
      "z.mjs": `import "./m.mjs"; console.log("z");`,
    },
    stdout: ["m", "r starts", "p", "r ends", "z", "main"],
  },
  "a module loads the one that imports it": {
    files: {
      "main.mjs": `import "./app.mjs"; import "./log.mjs"; console.log("main");`,
      "app.mjs": `import { config } from "./config.mjs"; console.log("app uses", config); await 0; console.log("app");`,
      "config.mjs": `import("./app.mjs").then(() => console.log("app is there")); await 0; export const config = "config";`,
      "log.mjs": `console.log("log");`,
    },
    stdout: ["log", "app uses config", "app", "main", "app is there"],
  },
  "an import cycle that import() leads back to": {
    files: {
      "main.mjs": `import "./m0.mjs"; console.log("main");`,
      "m0.mjs": `import "./m1.mjs"; console.log("m0");`,
      "m1.mjs": `import "./m2.mjs"; import "./m3.mjs"; console.log("m1 sees", globalThis.v); globalThis.load = () => import("./m0.mjs");`,
      "m2.mjs": `import "./m4.mjs"; console.log("m2"); await 0; console.log("m2 ends");`,
      "m3.mjs": `import "./m4.mjs"; console.log("m3");`,
      "m4.mjs": `import "./m1.mjs"; console.log("m4"); globalThis.v = "set";`,
    },
    stdout: ["m4", "m2", "m3", "m2 ends", "m1 sees set", "m0", "main"],
  },
  "an import() of a module that waits for the importer, behind others that do": {
    files: {
      "main.mjs": `import "./first.mjs"; import "./set.mjs"; console.log("main");`,
      "first.mjs": `console.log("first"); await 0; import("./later.mjs").then(() => console.log("got later")); console.log("first ends");`,
      "set.mjs": `import "./first.mjs"; console.log("set"); globalThis.v = "set";`,
      "later.mjs": `import "./first.mjs"; console.log("later sees", globalThis.v);`,
    },
    stdout: ["first", "first ends", "set", "main", "later sees set", "got later"],
  },
  "a module that only an import() loads": {
    files: {
      "main.mjs": `import "./a.mjs"; import "./b.mjs"; console.log("main"); await import("./late.mjs");`,
      "a.mjs": `await 0; console.log("a sees", globalThis.b);`,
      "b.mjs": `globalThis.b = "set";`,
      "late.mjs": `await 0; console.log("late");`,
    },
    stdout: ["a sees set", "main", "late"],
  },
  "modules between, before and behind those that wait": {
    files: {
      "main.mjs": `import "./u.mjs"; import "./b.mjs"; import "./v.mjs"; import "./c.mjs"; console.log("main");`,
      "u.mjs": `import { db } from "./db.mjs"; console.log("u", db);`,
      "v.mjs": `import { db } from "./db.mjs"; await 0; console.log("v", db, globalThis.c);`,
      "db.mjs": `console.log("db starts"); await 0; export const db = "db"; console.log("db ends");`,
      "b.mjs": `console.log("b");`,
      "c.mjs": `globalThis.c = "set"; console.log("c");`,
    },
    stdout: ["db starts", "b", "c", "db ends", "u db", "v db set", "main"],
    functions: ["init_db"],
  },
  "a module that waits for one of two": {
    files: {
      "main.mjs": `import "./u.mjs"; import "./slow.mjs"; import "./v.mjs"; console.log("main");`,
      "u.mjs": `import "./fast.mjs"; console.log("u"); globalThis.u.resolve("from u");`,
      "fast.mjs": `globalThis.u = Promise.withResolvers(); await 0; console.log("fast");`,
      "slow.mjs": `console.log("slow", await globalThis.u.promise);`,
      "v.mjs": `import "./slow.mjs"; import "./fast.mjs"; console.log("v");`,
    },
    stdout: ["fast", "u", "slow from u", "v", "main"],
    functions: ["init_fast", "init_u", "init_slow"],
  },
  "an import() while modules are due after the await": {
    files: {
      "main.mjs": `import "./b.mjs"; console.log("main sees", globalThis.late);`,
      "b.mjs": `import "./a.mjs"; console.log("b");`,
      "a.mjs": `import "./wait.mjs"; console.log("a"); import("./late.mjs");`,
      "late.mjs": `import "./a.mjs"; globalThis.late = "set"; console.log("late");`,
      "wait.mjs": `await 0; console.log("wait");`,
    },
    stdout: ["wait", "a", "b", "main sees undefined", "late"],
  },
  "an import() of a module without imports while modules are due": {
    files: {
      "main.mjs": `import "./b.mjs"; console.log("main sees", globalThis.late); import("./a.mjs");`,
      "b.mjs": `import "./a.mjs"; console.log("b");`,
      "a.mjs": `import "./wait.mjs"; console.log("a"); import("./late.mjs");`,
      "late.mjs": `globalThis.late = "set"; console.log("late");`,
      "wait.mjs": `await 0; console.log("wait");`,
    },
    stdout: ["wait", "a", "b", "main sees undefined", "late"],
  },
  "a module that waits for nothing stands between two of an import cycle": {
    files: {
      "main.mjs": `import "./a.mjs"; console.log("main");`,
      "a.mjs": `import "./b.mjs"; import "./c.mjs"; console.log("a");`,
      "b.mjs": `import "./a.mjs"; console.log("b starts"); await 0; console.log("b ends");`,
      "c.mjs": `import "./d.mjs"; console.log("c");`,
      "d.mjs": `console.log("d");`,
    },
    stdout: ["b starts", "d", "c", "b ends", "a", "main"],
    functions: ["init_b", "init_d", "init_c", "init_a"],
  },
  "an import cycle that waits for nothing, entered through one module and imported through the other": {
    files: {
      "main.mjs": `import "./wait.mjs"; import "./p.mjs"; import "./y.mjs"; console.log("main"); import("./x.mjs");`,
      "p.mjs": `import "./x.mjs"; console.log("p");`,
      "x.mjs": `import "./y.mjs"; console.log("x");`,
      "y.mjs": `import "./x.mjs"; console.log("y");`,
      "wait.mjs": `console.log("wait starts"); await 0; console.log("wait ends");`,
    },
    stdout: ["wait starts", "y", "x", "p", "wait ends", "main"],
  },
  "a module that waits for nothing, imported by one that an import() loads too": {
    files: {
      "main.mjs": `import "./p.mjs"; import "./r.mjs"; console.log("main");`,
      "p.mjs": `import "./wait.mjs"; console.log("p");`,
      "q.mjs": `import "./wait.mjs"; console.log("q"); import("./r.mjs");`,
      "r.mjs": `import "./q.mjs"; import "./plain.mjs"; console.log("r");`,
      "plain.mjs": `console.log("plain");`,
      "wait.mjs": `console.log("wait starts"); await 0; console.log("wait ends");`,
    },
    stdout: ["wait starts", "plain", "wait ends", "p", "q", "r", "main"],
  },
  "an import cycle that an import() loads too, with a module that waits for nothing": {
    files: {
      "main.mjs": `import "./b.mjs"; import "./d.mjs"; console.log("main"); import("./c.mjs");`,
      "b.mjs": `import "./wait.mjs"; console.log("b");`,
      "c.mjs": `import "./d.mjs"; console.log("c");`,
      "d.mjs": `import "./wait.mjs"; import "./c.mjs"; console.log("d");`,
      "wait.mjs": `console.log("wait starts"); await 0; console.log("wait ends");`,
    },
    stdout: ["wait starts", "c", "wait ends", "b", "d", "main"],
  },
  "two modules wait for the same one, and the second is imported again": {
    files: {
      "main.mjs": `import "./a.mjs"; import "./d.mjs"; console.log("main");`,
      "a.mjs": `import "./wait.mjs"; console.log("a sees", globalThis.b); await Promise.resolve();`,
      "b.mjs": `export * from "./wait.mjs"; globalThis.b = "set"; console.log("b");`,
      "d.mjs": `import "./b.mjs"; console.log("d");`,
      "wait.mjs": `await new Promise(resolve => setImmediate(resolve)); console.log("wait");`,
    },
    stdout: ["wait", "a sees undefined", "b", "d", "main"],
  },
  "modules that wait for nothing, the second imported by a module that waits too": {
    files: {
      "main.mjs": `import "./wait.mjs"; import "./d.mjs"; import "./e.mjs"; console.log("main"); import("./a.mjs");`,
      "wait.mjs": `import "./a.mjs"; console.log("wait starts"); await 0; console.log("wait ends");`,
      "a.mjs": `import "./b.mjs"; import "./d.mjs"; console.log("a");`,
      "b.mjs": `console.log("b");`,
      "d.mjs": `console.log("d");`,
      "e.mjs": `console.log("e");`,
    },
    stdout: ["b", "d", "a", "wait starts", "e", "wait ends", "main"],
  },
  "an import() of a module that the entry point imports too": {
    files: {
      "main.mjs": `import "./a.mjs"; import "./b.mjs"; import "./c.mjs"; console.log("main");`,
      "a.mjs": `import "./wait.mjs"; console.log("a"); import("./c.mjs");`,
      "b.mjs": `import "./wait.mjs"; console.log("b"); import("./b.mjs");`,
      "c.mjs": `import "./wait.mjs"; console.log("c");`,
      "wait.mjs": `await 0; console.log("wait"); import("./b.mjs");`,
    },
    stdout: ["wait", "a", "b", "c", "main"],
  },
  "a module that an import() and then the entry point ask for while it waits": {
    files: {
      "main.mjs": `import "./a.mjs"; import "./b.mjs"; import "./c.mjs"; console.log("main");`,
      "a.mjs": `import "./wait.mjs"; console.log("a"); import("./c.mjs");`,
      "b.mjs": `import "./wait.mjs"; console.log("b");`,
      "c.mjs": `import "./wait.mjs"; console.log("c");`,
      "wait.mjs": `import "./plain.mjs"; await 0; console.log("wait");`,
      "plain.mjs": `import("./b.mjs"); console.log("plain");`,
    },
    stdout: ["plain", "wait", "a", "b", "c", "main"],
  },
  "an import cycle that the entry point and an import() enter through different modules": {
    files: {
      "main.mjs": `import "./a.mjs"; import "./b.mjs"; console.log("main");`,
      "a.mjs": `import "./wait.mjs"; console.log("a");`,
      "b.mjs": `import "./c.mjs"; import "./wait.mjs"; console.log("b");`,
      "c.mjs": `import "./b.mjs"; import "./wait.mjs"; console.log("c");`,
      "wait.mjs": `await 0; console.log("wait"); import("./c.mjs");`,
    },
    stdout: ["wait", "a", "c", "b", "main"],
  },
  "an import() of a module that calls import() itself": {
    files: {
      "main.mjs": `import "./a.mjs"; console.log("main");`,
      "a.mjs": `import "./wait.mjs"; console.log("a sees", globalThis.q);`,
      "wait.mjs": `import "./r.mjs"; await 0; console.log("wait"); import("./p.mjs");`,
      "r.mjs": `console.log("r"); import("./wait.mjs");`,
      "p.mjs": `import "./r.mjs"; console.log("p"); import("./q.mjs");`,
      "q.mjs": `globalThis.q = "set"; console.log("q");`,
    },
    stdout: ["r", "wait", "a sees undefined", "main", "p", "q"],
  },
  "two modules of an import cycle wait": {
    files: {
      "main.mjs": `import "./x.mjs"; import "./s.mjs"; console.log("main");`,
      "x.mjs": `import "./y.mjs"; import "./z.mjs"; console.log("x");`,
      "y.mjs": `import "./x.mjs"; console.log("y starts"); await 0; console.log("y ends", globalThis.s);`,
      "z.mjs": `import "./x.mjs"; console.log("z starts"); await 0; console.log("z ends");`,
      "s.mjs": `globalThis.s = "set"; console.log("s");`,
    },
    stdout: ["y starts", "z starts", "s", "y ends set", "z ends", "x", "main"],
    functions: ["init_y", "init_z", "init_x"],
  },
  "import() of modules that start in order": {
    files: {
      "main.mjs": `await import("./m.mjs"); console.log("end");`,
      "m.mjs": `import "./p.mjs"; import "./b.mjs"; import "./c.mjs"; console.log("m", globalThis.b);`,
      "p.mjs": `import "./a.mjs"; import "./d.mjs"; console.log("p");`,
      "a.mjs": `globalThis.b = 1; console.log("a starts"); await 0; console.log("a ends", globalThis.b);`,
      "b.mjs": `console.log("b sees", globalThis.b); globalThis.b = 2;`,
      "c.mjs": `console.log("c starts"); await 0; console.log("c ends");`,
      "d.mjs": `console.log("d");`,
    },
    stdout: ["a starts", "d", "b sees 1", "c starts", "a ends 2", "c ends", "p", "m 2", "end"],
  },
  "import() of a module that imports CommonJS": {
    files: {
      "main.mjs": `await import("./m.mjs"); console.log("end");`,
      "m.mjs": `import "./a.mjs"; import c from "./c.cjs"; import "./b.mjs"; import "./e.mjs"; console.log("m", c.x);`,
      "a.mjs": `console.log("a starts"); await 0; console.log("a ends");`,
      "b.mjs": `console.log("b");`,
      "c.cjs": `console.log("c"); exports.x = 1;`,
      "e.mjs": `console.log("e starts"); await 0; console.log("e ends");`,
    },
    stdout: ["a starts", "c", "b", "e starts", "a ends", "e ends", "m 1", "end"],
    // The module loader runs CommonJS while it loads the graph.
    isBundleOnly: true,
    isCompiledToo: true,
  },
  "import() of a module that imports a promise of CommonJS": {
    files: {
      "main.mjs": `await import("./m.mjs"); console.log("end");`,
      "m.mjs": `import "./a.mjs"; import c from "./c.cjs"; import "./b.mjs"; console.log("m", typeof c.then);`,
      "a.mjs": `console.log("a starts"); await 0; console.log("a ends");`,
      "b.mjs": `console.log("b");`,
      "c.cjs": `console.log("c"); module.exports = new Promise(() => {});`,
    },
    stdout: ["a starts", "c", "b", "a ends", "m function", "end"],
    isBundleOnly: true,
  },
  "import() of an import cycle beside CommonJS": {
    files: {
      "main.mjs": `await import("./m0.mjs"); console.log("end");`,
      "m0.mjs": `import "./m1.mjs"; import "./c.cjs"; console.log("m0"); await 0; console.log("m0 ends");`,
      "m1.mjs": `import "./m0.mjs"; globalThis.v = "set"; console.log("m1");`,
      "c.cjs": `console.log("c sees", globalThis.v);`,
    },
    stdout: ["m1", "c sees set", "m0", "m0 ends", "end"],
    isBundleOnly: true,
  },
  "import() of a module that fails beside an await": {
    files: {
      "main.mjs": `await import("./m.mjs").catch(e => console.log("failed", e.message)); console.log("end");`,
      "m.mjs": `import "./a.mjs"; import "./b.mjs"; import "./c.mjs"; console.log("not reached");`,
      "a.mjs": `console.log("a starts"); await 0; console.log("a ends");`,
      "b.mjs": `console.log("b"); throw new Error("b");`,
      "c.mjs": `console.log("not reached either");`,
    },
    stdout: ["a starts", "b", "a ends", "failed b", "end"],
  },
  "nothing runs during the await": {
    files: {
      "main.mjs": `import { a } from "./a.mjs"; import { f } from "./f.mjs"; console.log("main", a, f());`,
      "a.mjs": `import "./before.mjs"; await 0; export const a = "a"; console.log("a");`,
      "before.mjs": `console.log("before");`,
      "f.mjs": `export function f() { return "f"; }`,
    },
    stdout: ["before", "a", "main a f"],
    functions: [],
  },
};

async function run(cwd: string, file: string) {
  await using proc = Bun.spawn({ cmd: [bunExe(), file], cwd, env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

test("each entry point starts what it imports", async () => {
  using dir = tempDir("top-level-await-siblings-entries", {
    "one.mjs": `import "./a.mjs"; import "./b.mjs"; console.log("one");`,
    "two.mjs": `import "./b.mjs"; console.log("two"); await import("./a.mjs");`,
    "a.mjs": `console.log("a"); await 0; console.log("a sees", globalThis.b);`,
    "b.mjs": `globalThis.b = "set"; console.log("b");`,
  });
  const cwd = String(dir);
  const entrypoints = ["one", "two"].map(it => join(cwd, it + ".mjs"));
  await Bun.build({ entrypoints, target: "bun", outdir: join(cwd, "out") });
  const [one, two] = await Promise.all(["one", "two"].map(it => run(join(cwd, "out"), it + ".js")));
  expect(one).toEqual({ stdout: "a\nb\na sees set\none\n", stderr: "", exitCode: 0 });
  expect(two).toEqual({ stdout: "b\ntwo\na\na sees set\n", stderr: "", exitCode: 0 });
});

test("nothing runs after a module of an import cycle fails", async () => {
  using dir = tempDir("top-level-await-siblings-error", {
    "main.mjs": `import "./app.mjs"; console.log("not reached");`,
    "app.mjs": `import "./check.mjs"; import "./server.mjs"; await 0;`,
    "check.mjs": `import "./app.mjs"; console.log("check"); throw new Error("no URL");`,
    "server.mjs": `console.log("server");`,
  });
  const cwd = String(dir);
  await Bun.build({ entrypoints: [join(cwd, "main.mjs")], target: "bun", outdir: join(cwd, "out") });
  const { stdout, stderr, exitCode } = await run(join(cwd, "out"), "main.js");
  expect({ stdout, exitCode }).toEqual({ stdout: "check\n", exitCode: 1 });
  expect(stderr).toContain("no URL");
});

test("nothing runs after a module of an import cycle fails that others import too", async () => {
  using dir = tempDir("top-level-await-siblings-error", {
    "main.mjs": `import "./app.mjs"; console.log("not reached");`,
    "app.mjs": `import "./db.mjs"; import "./check.mjs"; import "./server.mjs";`,
    "db.mjs": `import "./check.mjs"; console.log("db"); await 0;`,
    "check.mjs": `import "./db.mjs"; console.log("check"); throw new Error("no URL");`,
    "server.mjs": `console.log("server");`,
  });
  const cwd = String(dir);
  await Bun.build({ entrypoints: [join(cwd, "main.mjs")], target: "bun", outdir: join(cwd, "out") });
  const { stdout, exitCode } = await run(join(cwd, "out"), "main.js");
  expect({ stdout, exitCode }).toEqual({ stdout: "check\n", exitCode: 1 });
});

test("no module of an import cycle runs after another module that the cycle imports fails", async () => {
  using dir = tempDir("top-level-await-siblings-error", {
    "main.mjs": `import "./app.mjs"; console.log("not reached");`,
    "app.mjs": `import "./check.mjs"; import "./server.mjs"; import "./db.mjs"; console.log("app");`,
    "check.mjs": `console.log("check"); await Promise.reject(new Error("no URL"));`,
    "server.mjs": `import "./db.mjs"; console.log("server");`,
    "db.mjs": `import "./app.mjs"; console.log("db"); await 0; console.log("db ends");`,
  });
  const cwd = String(dir);
  await Bun.build({ entrypoints: [join(cwd, "main.mjs")], target: "bun", outdir: join(cwd, "out") });
  const [source, bundle] = await Promise.all([run(cwd, "main.mjs"), run(join(cwd, "out"), "main.js")]);
  expect({ stdout: source.stdout, exitCode: source.exitCode }).toEqual({
    stdout: "check\ndb\ndb ends\n",
    exitCode: 1,
  });
  expect({ stdout: bundle.stdout, exitCode: bundle.exitCode }).toEqual({
    stdout: source.stdout,
    exitCode: source.exitCode,
  });
});

// A known difference. The import() in "starts.mjs" enters the cycle of "a.mjs" and "b.mjs" through "b.mjs", before the chunk gets to
// "a.mjs". So Node.js runs "b.mjs" first, and prints "b sees undefined", "a", "main". The bundle prints "a", "b sees set", "main". The
// whole program would have to line up at the start of the chunk.
test.todo("an import cycle that an import() enters from the other side before the chunk gets there", async () => {
  using dir = tempDir("top-level-await-siblings-entered", {
    "main.mjs": `import "./a.mjs"; console.log("main");`,
    "a.mjs": `import "./plain.mjs"; import "./b.mjs"; globalThis.a = "set"; console.log("a");`,
    "b.mjs": `import "./starts.mjs"; import "./wait.mjs"; import "./a.mjs"; console.log("b sees", globalThis.a);`,
    "starts.mjs": `import("./b.mjs");`,
    "plain.mjs": `import "./wait.mjs";`,
    "wait.mjs": `await null; await null;`,
  });
  const cwd = String(dir);
  await Bun.build({ entrypoints: [join(cwd, "main.mjs")], target: "bun", outdir: join(cwd, "out") });
  expect(await run(join(cwd, "out"), "main.js")).toEqual({
    stdout: "b sees undefined\na\nmain\n",
    stderr: "",
    exitCode: 0,
  });
});

// A known difference, with code splitting and without. Node.js runs "server.mjs" too before it exits. In the bundle, it
// stands behind the module that fails. To run it, each module behind an await would have to be a function of its own.
test.todo("a module that waited for the same one as a module that fails runs before the exit", async () => {
  using dir = tempDir("top-level-await-siblings-error", {
    "main.mjs": `import "./app.mjs"; console.log("not reached");`,
    "app.mjs": `import "./check.mjs"; import "./server.mjs";`,
    "check.mjs": `import "./config.mjs"; console.log("check"); throw new Error("no URL");`,
    "server.mjs": `import "./config.mjs"; console.log("server");`,
    "config.mjs": `console.log("config"); await 0;`,
  });
  const cwd = String(dir);
  await Bun.build({ entrypoints: [join(cwd, "main.mjs")], target: "bun", outdir: join(cwd, "out") });
  const { stdout, exitCode } = await run(join(cwd, "out"), "main.js");
  expect({ stdout, exitCode }).toEqual({ stdout: "config\ncheck\nserver\n", exitCode: 1 });
});

test("an entry point that enters an import cycle elsewhere changes no other", async () => {
  using dir = tempDir("top-level-await-siblings-cycle", {
    "one.mjs": `import "./m0.mjs"; console.log("one");`,
    "two.mjs": `import "./m1.mjs"; import "./m2.mjs"; console.log("two");`,
    "m0.mjs": `import "./m1.mjs"; console.log("m0", await globalThis.w.promise);`,
    "m1.mjs": `import "./m2.mjs"; import "./m0.mjs"; console.log("m1"); globalThis.w.resolve("from m1");`,
    "m2.mjs": `globalThis.w = Promise.withResolvers(); await 0; console.log("m2");`,
  });
  const cwd = String(dir);
  const entrypoints = ["one", "two"].map(it => join(cwd, it + ".mjs"));
  await Bun.build({ entrypoints, target: "bun", outdir: join(cwd, "out") });
  const one = await run(join(cwd, "out"), "one.js");
  expect(one).toEqual({ stdout: "m2\nm1\nm0 from m1\none\n", stderr: "", exitCode: 0 });
});

// Node.js ends with exit code 13 too: something waits for itself.
test.concurrent.each([
  {
    name: "a module that imports it doesn't start",
    files: {
      "main.mjs": `await import("./m1.mjs"); console.log("main");`,
      "m1.mjs": `import "./m3.mjs"; console.log("m1"); await import("./m1.mjs");`,
      "m3.mjs": `console.log("m3"); await import("./m3.mjs");`,
    },
    stdout: "m3\n",
  },
  {
    name: "an import cycle doesn't end",
    files: {
      "main.mjs": `import "./m2.mjs"; console.log("main");`,
      "m0.mjs": `import "./m1.mjs"; console.log("m0");`,
      "m1.mjs": `console.log("m1"); await import("./m2.mjs"); console.log("m1 ends");`,
      "m2.mjs": `import "./m0.mjs"; console.log("m2");`,
    },
    stdout: "m1\n",
  },
])("a module awaits the import() of what waits for it: $name", async ({ files, stdout }) => {
  using dir = tempDir("top-level-await-siblings-itself", files);
  const cwd = String(dir);
  await Bun.build({ entrypoints: [join(cwd, "main.mjs")], target: "bun", outdir: join(cwd, "out") });
  const [source, bundle] = await Promise.all([run(cwd, "main.mjs"), run(join(cwd, "out"), "main.js")]);
  expect({ stdout: source.stdout, exitCode: source.exitCode }).toEqual({ stdout, exitCode: 13 });
  expect({ stdout: bundle.stdout, exitCode: bundle.exitCode }).toEqual({ stdout, exitCode: 13 });
});

test("a top-level await changes no import() in a file that has nothing to do with it", async () => {
  using dir = tempDir("top-level-await-siblings-apart", {
    "main.mjs": `import "./waits.mjs"; import { load } from "./apart.mjs"; console.log((await load()).lazy);`,
    "waits.mjs": `await 0; await import("./late.mjs");`,
    "late.mjs": `await 0; console.log("late");`,
    "apart.mjs": `export const load = () => import("./lazy.mjs");`,
    "lazy.mjs": `export const lazy = "lazy";`,
  });
  const cwd = String(dir);
  const { outputs } = await Bun.build({ entrypoints: [join(cwd, "main.mjs")], target: "bun" });
  const text = await outputs[0].text();
  expect(text).toContain("__importAsync(");
  expect(text.match(/load = .*/)![0]).toBe("load = () => Promise.resolve().then(() => exports_lazy);");
  await Bun.write(join(cwd, "out.mjs"), text);
  expect(await run(cwd, "out.mjs")).toEqual({ stdout: "late\nlazy\n", stderr: "", exitCode: 0 });
});

describe.concurrent.each(Object.keys(cases))("%s", name => {
  const { files, stdout, functions, isBundleOnly, isCompiledToo } = cases[name];
  const expected = { stdout: stdout.join("\n") + "\n", stderr: "", exitCode: 0 };

  test.each([false, true])("minify: %p", async minify => {
    using dir = tempDir("top-level-await-siblings", files);
    const cwd = String(dir);
    const { outputs } = await Bun.build({ entrypoints: [join(cwd, "main.mjs")], target: "bun", minify });
    const text = await outputs[0].text();
    await Bun.write(join(cwd, "out.mjs"), text);
    expect(await run(cwd, "out.mjs")).toEqual(expected);
    if (functions && !minify) {
      const found = [...text.matchAll(/^var (init_\w+) = /gm)].map(it => it[1]);
      expect(found).toEqual(functions);
    }
  });

  if (isCompiledToo) {
    test("--compile --bytecode", async () => {
      using dir = tempDir("top-level-await-siblings-compiled", files);
      const cwd = String(dir);
      const outfile = join(cwd, isWindows ? "out.exe" : "out");
      await Bun.build({
        entrypoints: [join(cwd, "main.mjs")],
        target: "bun",
        format: "esm",
        bytecode: true,
        compile: { outfile },
      });
      await using proc = Bun.spawn({ cmd: [outfile], cwd, env: bunEnv, stdout: "pipe", stderr: "pipe" });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr, exitCode }).toEqual(expected);
    });
  }

  test.skipIf(!!isBundleOnly)("without a bundle", async () => {
    using dir = tempDir("top-level-await-siblings-source", files);
    expect(await run(String(dir), "main.mjs")).toEqual(expected);
  });
});
