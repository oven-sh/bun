import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { asksForThread } from "../src/computed";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");
const { flatten } = hasTier ? await import("../src/bundle") : ({} as never);

async function run(cwd: string, ...cmd: string[]) {
  if (isASAN) cmd.unshift("setarch", "-R");
  await using proc = Bun.spawn({ cmd, cwd, stderr: "pipe", env: bunEnv });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
const build = (cwd: string, entry: string, ...flags: string[]) =>
  run(cwd, bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", "program", "--check", ...flags);

const ATTEMPT = `const attempt = f => { try { return f(); } catch (error) { return error.name + ": " + error.message; } };`;
const AT_SEVERAL_DEPTHS = {
  "app.mjs": `import "./setup.mjs"; import client from "client"; import "./last.cjs"; console.log(client.mode);`,
  "setup.mjs": `import "./deeper.mjs"; import "./second.cjs"; console.log("setup");`,
  "deeper.mjs": `import "settings"; console.log("deeper");`,
  "second.cjs": `exports.n = 2; console.log("second");`,
  "last.cjs": `exports.n = 3; console.log("last");`,
  "node_modules/settings/index.js": `exports.mode = process.env.CLIENT_MODE = "set";`,
  "node_modules/client/index.js": `module.exports = { mode: process.env.CLIENT_MODE };`,
};
/** The first file is the entry. A program whose name starts with "closed" also has to keep its layouts. */
const PROGRAMS: Record<string, Record<string, string>> = {
  "closed: a cycle, names that collide, and a module on demand": {
    "main.ts": `
      import tree, { Leaf, count as total } from "./tree";
      import * as sizes from "./sizes";
      const count = process.argv.length + 3;
      const report = (sizeOf: number) => console.log(sizeOf, sizes.sizeOf(new Leaf()), { total }.total, tree.name);
      report(sizes.sizeOf(tree(count)));
      const { Square, made } = await import("./shapes");
      console.log(new Square(count).area(), made, Square.name);`,
    "tree.ts": `
      import { sizeOf } from "./sizes";
      export let count = 0;
      export class Leaf { id = count++; }
      export class Fork { constructor(public left: Leaf | Fork, public right: Leaf | Fork) {} size() { return sizeOf(this.left) + sizeOf(this.right); } }
      const grow = (n: number): Leaf | Fork => (n ? new Fork(grow(n - 1), grow(n - 1)) : new Leaf());
      export default function (n: number) { return grow(n); }`,
    "sizes.ts": `import { Fork, type Leaf } from "./tree"; export function sizeOf(n: Leaf | Fork): number { return n instanceof Fork ? n.size() : 1; }`,
    "shapes.ts": `
      class Leaf { constructor(public side: number) {} }
      export class Square extends Leaf { area() { return this.side * this.side; } }
      for (var count = 0; count < 3; count++);
      export const [made] = [count];`,
  },
  "a .cjs file without exports runs once for import and require": {
    "main.mjs": `import "./first.mjs"; import "./stated.cjs"; import "setup/stated.cjs"; import load from "./load.cjs";
      load();
      await import("./required.cjs");
      await import("setup/required.cjs");
      await import("./failing.cjs").catch(error => console.log("import", error));`,
    "package.json": "{}",
    "first.mjs": `console.log("first");`,
    "load.cjs": `module.exports = () => {
        require("./view.mjs"), require("setup/stated.cjs"), require("./required.cjs"), require("setup/required.cjs");
        try { require("./failing.cjs"); } catch (error) { console.log("require", error); }
      };`,
    "view.mjs": `import "./stated.cjs";`,
    "stated.cjs": `console.log("stated");`,
    "required.cjs": `console.log("required");`,
    "failing.cjs": `throw "fails";`,
    "node_modules/setup/package.json": `{ "name": "setup", "type": "module" }`,
    "node_modules/setup/stated.cjs": `console.log("stated of a package");`,
    "node_modules/setup/required.cjs": `console.log("required of a package");`,
  },
  "an imported .cjs file without exports runs again once it has left require.cache": {
    "main.mjs": `import "./own.cjs"; import "setup/index.cjs"; import reload from "./reload.cjs";
      for (const drops of [false, true, false, true]) console.log(drops), reload(drops);`,
    "package.json": "{}",
    "reload.cjs": `module.exports = drops => {
        if (drops) delete require.cache[require.resolve("./own.cjs")], delete require.cache[require.resolve("setup/index.cjs")];
        require("./own.cjs"), require("setup/index.cjs");
      };`,
    "own.cjs": `console.log("own");`,
    "node_modules/setup/package.json": `{ "name": "setup" }`,
    "node_modules/setup/index.cjs": `console.log("of a package");`,
  },
  "a .cjs file without exports that has thrown for a require is a module for an import": {
    "main.mjs": `import load from "./load.cjs";
      load();
      await import("./always.cjs").catch(error => console.log("import", error));
      await import("./once.cjs");
      await import("setup/always.cjs").catch(error => console.log("import", error));
      load();`,
    "package.json": "{}",
    "load.cjs": `module.exports = () => {
        for (let n = 0; n < 2; n++) {
          try { require("./always.cjs"); } catch (error) { console.log("require", error); }
          try { require("./once.cjs"); } catch (error) { console.log("require", error); }
          try { require("setup/always.cjs"); } catch (error) { console.log("require", error); }
        }
      };`,
    "always.cjs": `console.log("always", (function () { return typeof this; })()); throw "fails";`,
    "once.cjs": `console.log("once", (function () { return typeof this; })());
      if (!globalThis.hasThrown) throw (globalThis.hasThrown = true);`,
    "node_modules/setup/package.json": `{ "name": "setup", "type": "module" }`,
    "node_modules/setup/always.cjs": `console.log("package", (function () { return typeof this; })()); throw "fails";`,
  },
  "CommonJS files run in the order of their imports": AT_SEVERAL_DEPTHS,
  "CommonJS files run in the order of their imports, beside a module on demand": {
    "main.mjs": `import "./app.mjs"; await import("./setup.mjs");`,
    ...AT_SEVERAL_DEPTHS,
  },
  "CommonJS files run in the order of their imports, below an import()": {
    "main.mjs": `await import("./app.mjs");`,
    ...AT_SEVERAL_DEPTHS,
  },
  "CommonJS files run in the order of their imports, but by level below a require": {
    ...AT_SEVERAL_DEPTHS,
    "last.cjs": `require("./view.mjs");`,
    "view.mjs": `import "./part.mjs"; import "./near.cjs";`,
    "part.mjs": `import "./far.cjs";`,
    "near.cjs": `exports.n = 4; console.log("near");`,
    "far.cjs": `exports.n = 5; console.log("far");`,
  },
  "closed: a load inside of another finishes that one": {
    "main.cjs": `console.log(require("./app.mjs").default);`,
    "app.mjs": `import old from "./old.cjs"; console.log("app", typeof old); export default process.argv.length;`,
    "old.cjs": `console.log("old"); require("./view.mjs"); module.exports = () => {}; console.log("end");`,
    "view.mjs": `import old from "./old.cjs"; console.log("view", typeof old);`,
  },
  "a required graph that leads back to the entry is evaluated first": {
    "main.mjs": `import "./old.cjs"; import "./back.mjs"; console.log("entry", process.argv.length);`,
    "old.cjs": `exports.view = require("./view.mjs"); console.log("old");`,
    "view.mjs": `import "./back.mjs"; console.log("view");`,
    "back.mjs": `import "./main.mjs"; console.log("back");`,
  },
  "plugins of another file answer for computed and missing names": {
    "main.mjs": `
      import "./setup.mjs";
      console.log(require("virtual").default, (await import("./port.env")).default);
      for (const name of ["kept", "swapped"]) console.log((await import("./" + name + ".mjs")).default);`,
    "setup.mjs": `
      import { plugin } from "bun";
      const give = value => ({ exports: { default: value }, loader: "object" });
      const mine = { name: "mine", setup(build) {
        build.module("virtual", () => give("virtual"));
        build.onResolve({ filter: /kept/ }, () => {});
        build.onResolve({ filter: /swapped|env$/ }, ({ path }) => ({ path, namespace: "mine" }));
        build.onLoad({ filter: /./, namespace: "mine" }, ({ path }) => give(path));
      } };
      plugin(mine);`,
    "kept.mjs": `export default "kept";`,
    "swapped.mjs": `export default "file";`,
  },
  "a variable that only evaluated text sets": {
    "main.mjs": `const { run } = await import("./a.mjs"); console.log(run("n += " + process.argv.length));`,
    "a.mjs": `let n = 1; export const run = text => (eval(text), n);`,
  },
  "require finishes the awaits of promises that have settled": {
    "main.cjs": `${ATTEMPT}
      Promise.resolve().then(() => console.log("job"));
      console.log(require("./both.mjs").sum, require("./never.mjs").default, attempt(() => require("./throws.mjs")));
      console.log(attempt(() => require("./waits.mjs")).slice(0, 33));
      if (process.argv[2]) require("./later.mjs");
      import("./later.mjs").then(({ n }) => console.log(n, require("./later.mjs").n));`,
    "both.mjs": `import a from "./a.mjs"; import { b } from "./b.mjs"; export const sum = a + b + await Promise.resolve(4);`,
    "a.mjs": `const get = async n => n; console.log("a", typeof this);
      for (var n = 0; n < 2; n++) console.log("a", await get(await get(n) + 1));
      try { await Promise.reject(new Error("caught")); } catch ({ message }) { console.log(message); }
      export default await get(n);`,
    "b.mjs": `console.log("b", require("./never.mjs").default); export const { b } = await Promise.resolve({ b: 1 }); console.log("b", b);`,
    "never.mjs": `export default process.argv[2] ? await import("./a.mjs") : "never";`,
    "throws.mjs": `await Promise.reject(new RangeError("refused"));`,
    "waits.mjs": `await new Promise(resolve => setTimeout(resolve));`,
    "later.mjs": `try { await Promise.reject(1); } catch {} export const n = await 1 + (await import("./b.mjs")).b;`,
  },
  "dead zones": {
    "main.mjs": `import "./a.mjs"; await import("./a.mjs?again"); await import("./c.mjs");`,
    "a.mjs": `import "./b.mjs"; export const late = [1].length; export class Late {} export function read() { return late; } console.log("a");`,
    "b.mjs": `import { late, Late, read } from "./a.mjs"; ${ATTEMPT} console.log(attempt(() => late), attempt(() => new Late()), attempt(read));`,
    "c.mjs": `import "./d.mjs"; export { peek } from "./e.mjs"; export let n = 1; export var v = 2; export function bump() { return n++; } console.log(bump(), n);`,
    "d.mjs": `import * as c from "./c.mjs"; ${ATTEMPT} console.log(attempt(() => c.n), c.v, attempt(c.bump), attempt(c.peek), attempt(() => (c.v = 1)));`,
    "e.mjs": `const late = [2].length; export function peek() { return late; }`,
  },
  "order, awaits and errors": {
    "main.mjs": `
      import "./first.mjs"; import { slow } from "./slow.mjs"; import "./quick.mjs"; import "./script.cjs";
      console.log("main", slow);
      const caught = promise => promise.then(() => "fine", error => error);
      const [one, two] = [await caught(import("./ring.mjs")), await caught(import("./back.mjs"))];
      console.log(one.message, one === two, (await caught(import("./unlinked.mjs"))).name, (await caught(import("./none.mjs"))).code);
      const later = import("./later.mjs");
      await 0; await 0;
      console.log("before");
      console.log(await later);`,
    "first.mjs": `console.log("first"); export {};`,
    "slow.mjs": `console.log("slow"); export const slow = await new Promise(resolve => setImmediate(resolve, 1));`,
    "quick.mjs": `console.log("quick"); await 0; console.log("quick ends");`,
    "script.cjs": `console.log("script"); exports.x = 1;`,
    "ring.mjs": `import "./back.mjs"; throw new Error("ring");`,
    "back.mjs": `import "./ring.mjs"; console.log("back");`,
    "unlinked.mjs": `import { y } from "./script.cjs"; console.log("never", y);`,
    "later.mjs": `console.log("later"); export const then = resolve => resolve("thenable");`,
  },
  "awaits around a cycle": {
    "main.mjs": `import "./waits.mjs"; import "./back.mjs"; setImmediate(() => import("./outer.mjs"));`,
    "waits.mjs": `await 0; console.log("waits");`,
    "back.mjs": `import "./main.mjs"; console.log("back");`,
    "outer.mjs": `import "./inner.mjs"; console.log("outer");`,
    "inner.mjs": `import "./main.mjs"; await 0; console.log("inner");`,
  },
  "a file that claims to have no side effects": {
    "main.mjs": `import "./part/index.js";`,
    "part/index.js": `console.log("it runs"); export {};`,
    "part/package.json": `{ "name": "part", "sideEffects": false }`,
  },
  "stars and namespaces": {
    "main.mjs": `
      import * as all from "./all.mjs";
      import { made, add } from "./all.mjs";
      add();
      console.log(Object.keys(all).join(), made, all.twice, all.sum, all.inner.sum, all[Symbol.toStringTag]);
      console.log(JSON.stringify(Object.getOwnPropertyDescriptor(all, "sum")), Object.isSealed(all), Object.isFrozen(all), Reflect.set(all, "sum", 0));
      console.log(all.inner);`,
    "all.mjs": `export * from "./module.mjs"; export * from "./script.cjs"; export * as inner from "./module.mjs";`,
    "module.mjs": `export let sum = 0, twice = 1; export const add = () => sum++;`,
    "script.cjs": `for (const name of ["made", "twice"]) exports[name] = name;`,
  },
  "require of ES modules": {
    "main.cjs": `
      const ns = require("./module.mjs");
      console.log(ns.__esModule, Object.keys(ns).join(), ns.default, require("./replaced.mjs"), require("./note.txt").default);
      try { require("./waits.mjs"); } catch (error) { console.log(error.name); }
      import("./module.mjs").then(same => console.log(same === ns));`,
    "module.mjs": `export default 1; export const b = 2;`,
    "replaced.mjs": `const value = "replaced"; export { value as "module.exports" };`,
    "waits.mjs": `await new Promise(setImmediate);`,
    "note.txt": "a note",
  },
  "module objects and the cache": {
    "main.cjs": `
      const [first, path] = [require("./counts.cjs"), require.resolve("./counts.cjs")];
      console.log(require.cache[path].parent === module, module.children.length, require.main === module);
      delete require.cache[path];
      console.log(require("./counts.cjs").run(), first.run());
      require.cache[path] = { exports: "replaced" };
      console.log(require("./counts.cjs"), require("node:module").createRequire(__dirname + "/inner/")("../counts.cjs"));`,
    "counts.cjs": `const run = (globalThis.runs = (globalThis.runs ?? 0) + 1); exports.run = () => run;`,
  },
  "hooks": {
    "main.cjs": `
      const Module = require("node:module");
      const [resolve, load] = [Module._resolveFilename, require.extensions[".js"]];
      Module._resolveFilename = function (name, ...rest) { return resolve.call(this, name.replace("@/", "./"), ...rest); };
      require.extensions[".js"] = (module, path) => { load(module, path); module.exports.isSeen = true; };
      console.log(require("@/part.js") === require("./part.js"), require("./part.js"), Module.isBuiltin("fs"));`,
    "part.js": `exports.value = 1;`,
  },
  "types": {
    "main.mjs": `
      import text from "./data.toml" with { type: "text" };
      import { port } from "./config.json";
      console.log(text, port, (await import("./data.toml")).default, (await import("./data.toml", { with: { type: "toml" } })).default);`,
    "data.toml": "a = 1",
    "config.json": `{ "port": 80, "token": "not-for-the-executable" }`,
  },
  "computed names that leave and enter the entry's directory": {
    "bin/main.mjs": `
      import { createRequire } from "node:module";
      import { load } from "../lib/load.mjs";
      const name = "ab"[process.argv.length - 2];
      console.log((await import("../texts/" + name + ".json")).default, createRequire(import.meta.url)("../steps/" + name), await load(name));`,
    "lib/load.mjs": `export const load = async name => (await import("../bin/commands/" + name + ".mjs")).default;`,
    "bin/commands/a.mjs": `export default "command";`,
    "steps/a.js": `module.exports = "step";`,
    "texts/a.json": `"text"`,
  },
  "a name that may be anything, and data that is partly imported": {
    "main.mjs": `import { port } from "./config.json"; for (const name of ["./a.mjs"]) console.log(port, (await import(name)).default);`,
    "a.mjs": `export default 1;`,
    "config.json": `{ "port": 80, "token": "not-for-the-executable" }`,
  },
  "a name that the build cannot know": {
    "main.mjs": `import { port } from "./c.json"; console.log(port, (await import(decodeURI("./%63.json"))).default.host);`,
    "c.json": `{ "port": 80, "host": "here" }`,
  },
  "disposal at the end of a module": {
    "main.mjs": `import "./eager.mjs"; const __loading = [1].join(); console.log("main", __loading); await import("./lazy.mjs");`,
    "lock.mjs": `export const lock = name => (console.log("lock", name), { [Symbol.dispose]: () => console.log("unlock", name) });`,
    "eager.mjs": `import { lock } from "./lock.mjs"; using first = lock("eager"); console.log("body");`,
    "lazy.mjs": `import { lock } from "./lock.mjs"; using second = lock("lazy"); console.log("body");`,
  },
  "two graphs at once": {
    "main.mjs": `
      import log from "./log.cjs";
      await Promise.all([import("./a.mjs"), import("./b.mjs")]);
      console.log(/^(aabb|bbaa)$/.test(log.join("")));`,
    "log.cjs": `module.exports = [];`,
    "a.mjs": `import log from "./a.cjs"; log.push("a");`,
    "b.mjs": `import log from "./b.cjs"; log.push("b");`,
    "a.cjs": `(module.exports = require("./log.cjs")).push("a");`,
    "b.cjs": `(module.exports = require("./log.cjs")).push("b");`,
  },
  "positions": {
    "main.mjs": `
      function where() {}
      where(process.argv);
      const { place } = await import("./lazy.ts");
      console.log(place.split("\\n").slice(1, 3).map(line => line.replace(/[^ (]*\\//, "")).join());`,
    "lazy.ts": `
      type Unused = number;
      export const place: string = where()!;
      function where() {
        const error = new Error();
        return [error.stack, error][0];
      }`,
  },
};

describe.concurrent.skipIf(!hasTier).each(Object.entries(PROGRAMS))("%s", (name, files) => {
  test.each(["", "closed,snapshot", "inference"])("without %p", async function check(without) {
    using directory = tempDir("bun-static-modules", files);
    const [cwd, [entry]] = [`${directory}`, Object.keys(files)];
    const [expected, built] = await Promise.all([
      run(cwd, bunExe(), entry),
      build(cwd, entry, ...(without ? ["--without", without] : [])),
    ]);
    expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
    expect(built).toMatchObject({ exitCode: 0 });
    if (name.startsWith("closed") && !without) expect(built.stdout).not.toContain("dynamic");
    expect(readFileSync(`${cwd}/program`).includes("not-for-the-executable")).toBe(false);
    expect(await run(cwd, `${cwd}/program`)).toEqual(expected);
    if (!without && built.stdout.includes("in parts")) await check("parts");
  });
});

test.skipIf(!hasTier)("the bundler keeps a program that cannot tell", async () => {
  using directory = tempDir("bun-static-modules", {
    "main.mjs": `import { used } from "ring"; import { own } from "./own.mjs"; console.log(used(), own);`,
    "own.mjs": `export const own = 1;`,
    "node_modules/ring/index.js": `export { used } from "./other.js"; export const unused = () => "shaken out", n = 1;`,
    "node_modules/ring/other.js": `import { n } from "./index.js"; export const used = () => n;`,
  });
  expect((await flatten(`${directory}/main.mjs`, false, { script: "" }, {})).source).not.toContain("shaken out");
});

test.skipIf(!hasTier).each(["linker", "bundler"])(
  "a direct eval makes no setters for the variables of other files, without the %s",
  async without => {
    using directory = tempDir("bun-static-modules", {
      "main.mjs": `import run from "./run.cjs"; const table = [1]; console.log(run(process.argv[2]), table);`,
      "run.cjs": `"use strict"; let own = 1; module.exports = text => eval(text);`,
    });
    const options = { script: "", without: [without] };
    const { source, origins } = await flatten(`${directory}/main.mjs`, true, options, {});
    const { captureScopesForEval } = await import("../src/open/eval");
    expect(captureScopesForEval(source, origins).match(/set (own|table)\b/g)).toEqual(["set own"]);
  },
);

test.skipIf(!hasTier)("a computed name finds another entry, which shares the program's modules", async () => {
  using directory = tempDir("bun-static-modules", {
    "main.mjs": `import { list } from "./list.mjs"; await import(process.argv[2]); console.log(list.join());`,
    "list.mjs": `export const list = [];`,
    "extra.ts": `import { list } from "./list.mjs"; list.push("extra");`,
  });
  expect(await build(`${directory}`, "main.mjs", "extra.ts")).toMatchObject({ exitCode: 0 });
  expect(await run("/", `${directory}/program`, "./extra")).toEqual({ stdout: "extra\n", stderr: "", exitCode: 0 });
});

test.concurrent.skipIf(!hasTier).each(["linker", "linker,inference", "bundler"])(
  "a file that is a bundle keeps its helpers, without %s",
  async without => {
    using directory = tempDir("bun-static-modules", {
      "main.mjs": `import "./out.js";`,
      "in.js": `import * as a from "./a.js"; const o = [a][process.argv.length >> 9]; console.log(Reflect.set(o, "x", 2), o.x, o.hasOwnProperty("x"));`,
      "a.js": `export const x = 1;`,
    });
    const cwd = `${directory}`;
    expect(await run(cwd, bunExe(), "build", "in.js", "--outfile", "out.js")).toMatchObject({ exitCode: 0 });
    expect(await build(cwd, "main.mjs", "--without", without)).toMatchObject({ exitCode: 0 });
    expect(await run(cwd, `${cwd}/program`)).toEqual(await run(cwd, bunExe(), "main.mjs"));
  },
);

const TSCONFIG = `{ "compilerOptions": { "experimentalDecorators": true, "useDefineForClassFields": false } }`;
const TYPED = `
  const note = (target: any, key: any, at: any) => console.log(key, at);
  class Base { side = 1; }
  class Square extends Base { side!: number; grow(@note by: Shape) {} }
  console.log(new Square().side);`;
/** Files take other ways through the transpiler if they are alone, edited for the bundler, or linked. */
const TRANSPILED: Record<string, Record<string, string>> = {
  "tsconfig.json, alone": { "main.ts": TYPED, "tsconfig.json": TSCONFIG },
  "tsconfig.json, and a hidden request": {
    "main.ts": `import { Shape } from "not-installed"; ${TYPED} console.log(import.meta.require("./a.cjs"), __dirname, process.browser);`,
    "a.cjs": `module.exports = 1;`,
    "tsconfig.json": TSCONFIG,
  },
  "the paths of a module that is alone": { "main.mjs": `console.log(__dirname, __filename);` },
  "evaluated text sees the names of its own file, and no others": {
    "main.mjs": `
      import { run } from "./a.mjs"; import old from "./b.cjs"; import { hidden, escape } from "./c.mjs";
      const texts = ["hidden", "escape", "shared", "own", "spelled", "größe"].map(name => "typeof " + name);
      console.log(hidden, escape, texts.map(run).join(), run("++own + shared"), texts.slice(0, 2).map(old).join());
      console.log(old("typeof module + typeof exports + typeof require + inner"));`,
    "a.mjs": `
      import { shared } from "./c.mjs";
      export let own = shared, sp\\u0065lled = [], gr\\u{f6}ße = "";
      export const run = text => eval(text);
      //# sourceMappingURL=data:application/json;base64,${btoa(
        JSON.stringify({ version: 3, sources: ["a.ts"], sourcesContent: ["eval"], mappings: "AAAA;AAAA;AAAA;AAAA" }),
      )}`,
    "b.cjs": `var inner = 1; module.exports = text => eval(text);`,
    "c.mjs": `export let shared = 2, hidden = 3, escape = 4;`,
  },
  "the evaluated text of a function, and a call that is spread": {
    "main.mjs": `
      import { one as first } from "./a.mjs"; import { two } from "./b.cjs"; import { spread } from "./c.mjs";
      const sum = () => first + two + require("./b.cjs").two;
      console.log(eval(String(sum))(), spread("list").join());`,
    "a.mjs": `export const one = process.argv.length;`,
    "b.cjs": `exports.two = eval(String(() => (require.main === module ? 0 : 2)))();`,
    "c.mjs": `export const list = [3], spread = text => [...eval(text)];`,
  },
  "the evaluated text of a function from another file": {
    "main.mjs": `
      import { run } from "./a.mjs"; import list, * as b from "./b.mjs"; import call from "call";
      console.log(run(String(() => list.concat(b.other)))().join());
      call(() => require("dep").push(4)), call(() => require("late").list.push(5));
      console.log(require("dep").join(), require("late").list.join());`,
    "a.mjs": `import list, * as b from "./b.mjs"; export const run = text => eval(text);`,
    "b.mjs": `export default [1]; export const other = [2];`,
    "node_modules/call/index.js": `module.exports = f => eval("(" + f + ")()");`,
    "node_modules/dep/index.js": `module.exports = [3];`,
    "node_modules/late/index.js": `console.log("late"); export const list = [];`,
  },
  "a warning": { "main.mjs": `export class C { set #x(value) {} read() { return this.#x; } } console.log(C.name);` },
  "a hashbang": {
    "main.mjs": `#!/usr/bin/env bun
      import { join } from "node:path"; import { EOL } from "node:os"; import { existsSync } from "node:fs"; import a from "./a.mjs";
      console.log(join(a, "b"), EOL, existsSync("/"));`,
    "a.mjs": `export default "a";`,
  },
  "code that is asked for as data does not run": {
    "main.cjs": `
      const kind = { type: "json" };
      try { require("./steps/" + ["a.cjs"][process.argv.length - 2], kind); } catch { console.log("refused"); }
      import("./steps/" + ["a.cjs"][process.argv.length - 2], { with: { type: "json" } }).catch(() => console.log("refused"));`,
    "steps/a.cjs": `console.log("ran");`,
  },
  "a folder whose package names another file is not its index": {
    "main.cjs": `
      const index = require("./lib/index.js");
      let found;
      try { found = require(process.argv[2] ?? atob("Li9saWI=")); } catch {}
      console.log(found === index);`,
    "lib/package.json": `{ "main": "start.js" }`,
    "lib/index.js": `module.exports = 1;`,
    "lib/start.js": `module.exports = 2;`,
  },
  "an imported page": {
    "main.mjs": `import page from "./page.html"; console.log(typeof page);`,
    "page.html": `<p>Text</p>`,
  },
  "an entry with types that starts itself": {
    "main.ts": `
      import { Worker as Thread, isMainThread, parentPort } from "node:worker_threads";
      isMainThread ? new Thread(Bun.main).on("message", (n: number) => console.log(n)) : parentPort!.postMessage(1);`,
  },
};
describe.concurrent.skipIf(!hasTier).each(["linker", "bundler"])("without the %s", without => {
  async function compare(cwd: string, entry: string) {
    expect(await build(cwd, entry, "--without", without)).toMatchObject({ exitCode: 0 });
    expect(await run(cwd, `${cwd}/program`)).toEqual({ ...(await run(cwd, bunExe(), entry)), exitCode: 0 });
  }
  test.each(Object.entries(TRANSPILED))("%s", async (_, files) => {
    using directory = tempDir("bun-static-modules", files);
    await compare(`${directory}`, Object.keys(files)[0]);
  });
  test("module objects have no paths of the build unless the program reads one", async () => {
    using directory = tempDir("bun-static-modules", {
      "main.cjs": `if (!module.parent) Promise.resolve(require("./steps/" + "ab"[process.argv.length - 2])).then(console.log);`,
      "steps/a.js": `module.exports = !!module.parent;`,
    });
    await compare(`${directory}`, "main.cjs");
    expect(readFileSync(`${directory}/program`).includes(`${directory}`)).toBe(false);
  });
});

test.each([true, "inline"])("Bun.Transpiler makes no source map for sourcemap: %p", sourcemap => {
  expect(new Bun.Transpiler({ sourcemap } as Bun.TranspilerOptions).transformSync("f()")).toBe("f();\n");
});

test.each([
  [true, 'import { Worker, isMainThread as main } from "node:worker_threads";'],
  [true, 'const { isMainThread } = await import("worker_threads");'],
  [true, 'import * as threads from "worker_threads"; threads.isMainThread;'],
  [true, 'const threads = require("worker_threads"), { isMainThread } = threads;'],
  [true, 'require("worker_threads").isMainThread;'],
  [true, "Bun.isMainThread;"],
  [true, 'const t = await import("bun", {}); t.isMainThread;'],
  [true, 'const t = wrap(load("worker_threads",), 1); t.isMainThread;'],
  [false, 'const t = await run("bun", ["--version"]), color = t => t.isMainThread;'],
  [false, 'import { Worker } from "worker_threads"; const color = isMainThread => (isMainThread ? 1 : 2);'],
  [false, 'import threads from "worker_threads"; row.isMainThread;'],
])("whether an entry may be its own worker is %p: %s", (expected, source) =>
  expect(asksForThread(source)).toBe(expected),
);

test.skipIf(!hasTier)(
  "AOT lists the same inputs when it does not compile them",
  async () => {
    using dir = tempDir("static-inputs", {
      "main.js": `
        import { used } from "lib";
        import text from "./note.txt";
        new Worker(new URL("./worker.js", import.meta.url));
        console.log(used(), text, await import("./plugins/" + process.argv[2] + ".js"));`,
      "note.txt": "a note",
      "secret.json": "{}",
      "worker.js": "postMessage(1);",
      "plugins/a.js": "module.exports = 1;",
      "node_modules/lib/package.json": `{ "type": "module", "sideEffects": false }`,
      "node_modules/lib/index.js": `export * from "./used.js"; export * from "./unused.js";`,
      "node_modules/lib/used.js": `
        import { readFileSync } from "node:fs";
        export const used = () => readFileSync(new URL("./table.bin", import.meta.url));`,
      "node_modules/lib/unused.js": "export const unused = () => 1;",
      "node_modules/lib/table.bin": "data",
    });
    async function inputs(...aotTesting: string[]) {
      const compile = { aot: true, aotTesting, outfile: join(dir, "program") };
      const config = { entrypoints: [join(dir, "main.js")], compile, metafile: true } as Bun.BuildConfig;
      return Object.entries((await Bun.build(config)).metafile!.inputs);
    }
    const listed = await inputs("InputsOnly");
    expect(await Bun.file(join(dir, "program")).exists()).toBe(false);
    const names = listed.map(([path]) => basename(path));
    expect(names).toEqual(expect.arrayContaining(["a.js", "note.txt", "table.bin", "used.js", "worker.js"]));
    expect(listed).toEqual(await inputs());
  },
  120_000,
);
