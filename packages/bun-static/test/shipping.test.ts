// Programs of several files, whose executables run where the sources are gone.

import { describe, expect, test } from "bun:test";
import { readFileSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

async function run(cwd: string, ...cmd: string[]) {
  if (isASAN) cmd.unshift("setarch", "-R");
  await using proc = Bun.spawn({ cmd, cwd, stderr: "pipe", env: bunEnv });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

const SECRET = "not for the executable";
const POSTS = `require("worker_threads").parentPort.postMessage`;
const packageWithSecrets = (name: string, head: string, here: string) => ({
  [`node_modules/${name}/package.json`]: JSON.stringify({ name }),
  [`node_modules/${name}/index.js`]: `${head} text => text && [fs.writeFileSync(${here} + "/debug.log", text), ${["link.txt", ".cache/token.txt", "yarn.lock"].map(file => `fs.readFileSync(${here} + "/${file}")`)}];`,
  [`node_modules/${name}/link.txt`]: "-> ../../key.txt",
  [`node_modules/${name}/.cache/token.txt`]: SECRET,
  [`node_modules/${name}/yarn.lock`]: SECRET,
  [`node_modules/${name}/debug.log`]: SECRET,
});
const OPTIONAL = `module.exports = name => { try { return require(name); } catch {} };`;
const PASSED = {
  "main.js": `const optional = require("optional"), p = require("p");
  console.log(optional("driver"), optional("@a/b/c"), optional("shared"), require("./load.js")("other"), p.part(), String("unused"));
  p.later(0, "modern").then(m => console.log(m.default));`,
  "load.js": OPTIONAL,
  "node_modules/optional/index.js": OPTIONAL,
  "node_modules/p/index.js": `require("shared"); const load = require("./load.js"); exports.part = () => load("./part.js"); exports.later = (_, name) => import(name);`,
  "node_modules/p/load.js": OPTIONAL,
  "node_modules/p/part.js": `module.exports = "part";`,
  "node_modules/driver/index.js": `exports.a = 1; exports.b = require("./cycle.js");`,
  "node_modules/driver/cycle.js": `module.exports = require("./index.js").a;`,
  "node_modules/@a/b/c.js": `module.exports = "c";`,
  "node_modules/shared/index.js": `console.log("once"); module.exports = "shared";`,
  "node_modules/other/index.js": `module.exports = "other";`,
  "node_modules/modern/index.mjs": `export default "modern";`,
  "node_modules/unused/index.js": `console.log("never");`,
};
const passesImported = (size: number, use: string) => ({
  "main.js":
    `import { next, count } from "modern"; import p from "p"; next(); console.log(p.text.length, ` + use + ", count);",
  "package.json": `{ "dependencies": { "modern": "*", "p": "*" } }`,
  "node_modules/p/index.js": `exports.text = "${Buffer.alloc(size, "x")}"; exports.now = name => require(name); exports.later = name => import(name);`,
  "node_modules/modern/package.json": `{ "version": "1.2.3", "type": "module" }`,
  "node_modules/modern/index.js": `console.log("once"); export let count = 0; export const next = () => ++count, other = () => next();`,
});

/** The first file is the entry, and one with an arrow is a link. The flags follow the files. */
const PROGRAMS: Record<string, [Record<string, string>, ...string[]]> = {
  "built-in modules that run from their texts": [
    {
      "main.mjs": `import { Worker } from "worker_threads";
        const names = JSON.stringify(["punycode", "http2", "dgram"].slice(process.argv.length - 2));
        new Worker("require('worker_threads').parentPort.postMessage(" + names + ".map(name => Object.keys(require(name))))", { eval: !!process.pid })
          .on("message", keys => console.log(keys.join()));`,
    },
  ],
  "a file that only a dropped package is seen to read": [
    {
      "main.mjs": `import fs from "fs"; import "./variants.mjs"; console.log(fs.readFileSync(new URL("./node_modules/a/a.wasm", import.meta.url)).length);`,
      "variants.mjs": `export const other = () => import("a");`,
      "node_modules/a/index.mjs": `import fs from "fs"; export const read = () => fs.readFileSync(new URL("a.wasm", import.meta.url));`,
      "node_modules/a/a.wasm": "\0asm\x01\0\0\0",
    },
  ],
  "a closed entry compares its path with the script's": [
    {
      "main.mjs": `import "./other.mjs"; console.log(process.argv[1].endsWith("/main.mjs"), process.argv.length);`,
      "other.mjs": `console.log(process.argv[1] === import.meta.path);`,
    },
    "--strict",
  ],
  "a CommonJS entry knows itself": [
    {
      "main.cjs": `console.log(process.argv[1] === __filename, require("./other.cjs"), String(() => this));`,
      "other.cjs": `module.exports = __filename === process.argv[1];`,
    },
  ],
  "a lone file looks at its loader": [
    {
      "main.cjs": `const old = require;
require = require("module").createRequire(__filename);
console.log(old === require, old.main.require("os").EOL);`,
    },
  ],
  "the cache has what came from the disk": [
    {
      "main.cjs": `
      const fs = require("fs"), path = require("path").resolve("settings.json");
      require("./other.cjs");
      for (const n of [1, 2]) {
        fs.writeFileSync(path, JSON.stringify({ n }));
        console.log(require(path), Object.keys(require.cache).includes(path), delete require.cache[path]);
      }`,
      "other.cjs": `exports.n = 1;`,
    },
  ],
  "an import that a require overtakes": [
    {
      "main.cjs": `import("./a.mjs").then(() => console.log("first")); require("./a.mjs"); import("./a.mjs").then(() => console.log("second"));`,
      "a.mjs": `export {};`,
    },
  ],
  "an import that a require overtakes under another": [
    {
      "main.cjs": `require("./outer.mjs");`,
      "outer.mjs": `import("./a.mjs").then(() => console.log("first")); require("./a.mjs"); import("./a.mjs").then(() => console.log("second"));`,
      "a.mjs": `export {};`,
    },
  ],
  "a default class in parentheses is moved up": [
    {
      "main.mjs": `import "./a.mjs";`,
      "a.mjs": `import { make } from "./b.mjs"; make(); export default (class { n = 1; });`,
      "b.mjs": `import A from "./a.mjs"; export const make = () => console.log(new A().n);`,
    },
  ],
  "a decorated file with an eval is a module": [
    {
      "main.ts": `const mark = (..._: unknown[]) => {}; class A { @mark m() {} } console.log((function () { return eval("typeof this"); }).call(1), A.name);`,
    },
  ],
  "a store to a member of an imported enum": [
    {
      "main.ts": `import { E } from "./e"; (E as any).A = 5; console.log(E.A, E.B);`,
      "e.ts": `export enum E { A, B }`,
    },
  ],
  ...Object.fromEntries(
    [
      `(E as any)["A"] = 5`,
      `(E as any)["S"] = "t"`,
      `(E as any)["a-b"]++`,
      `(E as any).é = 5`,
      `[(E as any).A] = [5]`,
      `[...(E as any).A] = [5]`,
      `({ x: (E as any).A } = { x: 5 })`,
      `for ((E as any).A of [5]) {}`,
      `for ((E as any).A in { x: 5 }) {}`,
      `delete (E as any).A`,
    ].map(store => [
      `an imported enum after ${store}`,
      [
        {
          "main.ts": `import { E } from "./e"; ${store}; console.log(E.A, E["a-b"], E.é, E.S);`,
          "e.ts": `export enum E { A, "a-b", é, S = "s" }`,
        },
      ],
    ]),
  ),
  "a sloppy file that is required in a try": [
    {
      "main.mjs": `try { console.log(require("p").x); } catch (e) { console.log(e.name); } console.log((await import("p")).x);`,
      "node_modules/p/index.js": `undeclared = 1; exports.x = undeclared + typeof (function () { return this; })();`,
    },
  ],
  "a file that is required in a try, beside a variable named like the bundler's helper": [
    {
      "main.mjs": `import { __commonJS } from "q"; try { console.log(require("p"), __commonJS); } catch (e) { console.log(e.name); }`,
      "node_modules/p/index.js": `module.exports = undeclared = 1;`,
      "node_modules/q/index.mjs": `export var __commonJS = [2];`,
    },
  ],
  "a package of CommonJS runs before the modules ahead of it": [
    {
      "main.mjs": `import { seen } from "./a.mjs"; import "fill"; console.log(seen);`,
      "a.mjs": `export const seen = typeof globalThis.filled;`,
      "node_modules/fill/index.js": `globalThis.filled = exports;`,
    },
  ],
  "what the bundler leaves undeclared": [
    {
      "main.mjs": `
      import { a } from "./a.mjs"; import { b } from "./b.mjs"; import * as star from "./star.mjs";
      await import("./a.mjs"); await import("./b.mjs");
      console.log(a + b, star.join("a", "b"), star.EOL, (await import("./c.mjs")).c, typeof require("bun:" + "os").EOL);`,
      "a.mjs": `export const a = await Promise.resolve(1);`,
      "b.mjs": `export const b = await Promise.resolve(2);`,
      "c.mjs": `if (process.argv) var c = 3; export { c };`,
      "star.mjs": `export * from "node:path"; export * from "node:os";`,
    },
    "--without",
    "linker",
  ],
  "a module of a large program waits for a later one": [
    {
      "main.mjs": `import "./a.mjs"; import "./b.mjs"; import large from "large"; console.log(large.length);`,
      "a.mjs": `await new Promise(resolve => (globalThis.ready = resolve));`,
      "b.mjs": `ready(); export {};`,
      "node_modules/large/index.js": `module.exports = "${Buffer.alloc(1_600_000, "x")}";`,
    },
  ],
  "names that packages compute": [
    {
      "main.js": `const p = require("p"); require("driver"); require("./own.js"); console.log(p.locale("de"), p.load("driver"), p.load(require.resolve("./own.js")), p.rule("a/b"), p.data("x"));`,
      "own.js": `module.exports = "own";`,
      "node_modules/p/index.js": `
      exports.locale = name => { const aliased = require; return aliased("./locale/" + name); };
      exports.load = name => require(name);
      exports.rule = name => require("./rules/" + name + ".js");
      exports.data = name => require("data/sets/" + name + ".js");`,
      "node_modules/p/locale/de.js": `module.exports = "de";`,
      "node_modules/p/rules/a/b.js": `module.exports = "rule";`,
      "node_modules/data/sets/x.js": `module.exports = "set";`,
      "node_modules/driver/index.js": `module.exports = "driver";`,
    },
  ],
  "names that are passed to the file which loads them": [PASSED],
  "such names without the linker": [PASSED, "--without", "linker"],
  "such a name of a manifest": [passesImported(1, `p.now("modern/package.json").version`)],
  "such a name of an imported ES module": [passesImported(1, `(await p.later("modern")).other()`)],
  "such a name of an imported ES module in a large program": [passesImported(1_600_000, `p.now("modern").other()`)],
  "such a name in a large program": [
    {
      "main.js": `console.log(require("large").length, require("p"));`,
      "node_modules/large/index.js": `module.exports = "${Buffer.alloc(1_600_000, "x")}";`,
      "node_modules/p/package.json": `{ "name": "p", "optionalDependencies": { "driver": "*" } }`,
      "node_modules/p/index.js": `module.exports = require("optional")("driver");`,
      "node_modules/optional/index.js": OPTIONAL,
      "node_modules/driver/index.js": `module.exports = "driver";`,
    },
  ],
  "further entries that a package loads by their paths in another": [
    {
      "main.js": `console.log(["driver/promise", "driver/promise.js", "@a/b/lib", "c/promise"].map(require("p")));`,
      "node_modules/p/index.js": `module.exports = name => require(name);`,
      "node_modules/driver/promise.js": `module.exports = "promise";`,
      "node_modules/@a/b/lib/index.js": `module.exports = "lib";`,
      "node_modules/c/package.json": `{ "name": "c", "exports": { "./promise": "./dist/p.js" } }`,
      "node_modules/c/dist/p.js": `module.exports = "exported";`,
    },
    "node_modules/c/dist/p.js",
    "node_modules/driver/promise.js",
    "node_modules/@a/b/lib/index.js",
  ],
  "packages that a bundler has made": [
    {
      "main.mjs": `import p from "p"; console.log(p, import.meta.resolve("p").endsWith("/p/index.mjs"));`,
      "node_modules/p/index.mjs": `import { n as __require, version } from "./chunk.mjs";
      const { file, main } = import.meta;
      export default [__require("dep"), version, file, main];`,
      "node_modules/p/chunk.mjs": `import { createRequire as c } from "module"; const r = c(import.meta.url); export const { version } = r("./package.json"); export { r as n };`,
      "node_modules/p/package.json": `{ "name": "p", "version": "2", "main": "index.mjs" }`,
      "node_modules/dep/index.js": `module.exports = 1;`,
    },
    "--without",
    "linker",
  ],
  "a package requires an export named module.exports": [
    {
      "main.js": `console.log(require("p"));`,
      "node_modules/p/index.js": `module.exports = require("./f.mjs")();`,
      "node_modules/p/f.mjs": `const f = () => 1; export { f as "module.exports" };`,
    },
  ],
  "files that packages read": [
    {
      "main.mjs": `import a from "a"; import b from "b"; console.log(a, b);`,
      "node_modules/a/package.json": `{ "name": "a" }`,
      "node_modules/a/index.js": `const fs = require("fs"); module.exports = [__dirname + "/t.txt", require.resolve("./u.txt")].map(path => fs.readFileSync(path, "utf8"));`,
      "node_modules/a/t.txt": "t",
      "node_modules/a/u.txt": "u",
      "node_modules/b/package.json": `{ "name": "b", "main": "index.mjs" }`,
      "node_modules/b/index.mjs": `import { readFileSync as read } from "fs"; import { dirname as up, join } from "path"; import { fileURLToPath as f } from "url";
      export default read(join(up(f(import.meta.url)), "v.txt"), "utf8");`,
      "node_modules/b/v.txt": "v",
    },
  ],
  "directories that are listed, and assets, from __dirname": [
    {
      "main.cjs": `
      const fs = require("fs"), path = require("path"), commands = path.join(__dirname, "commands");
      for (const name of fs.readdirSync(commands)) console.log(require(path.join(commands, name)));
      console.log(require("./models"), fs.readFileSync(path.join(__dirname, "public", "a.txt"), "utf8"));
      if (process.argv[2]) fs.readFileSync(path.join(__dirname, "key.txt"));`,
      "commands/a.js": `module.exports = "command";`,
      "models/index.js": `module.exports = require("fs").readdirSync(__dirname).filter(name => name !== "index.js").map(name => require("./" + name));`,
      "models/a.js": `module.exports = "model";`,
      "public/a.txt": "asset",
      "key.txt": SECRET,
    },
    "--asset",
    "public",
  ],
  "a path that another require resolves": [
    {
      "main.mjs": `import { createRequire } from "module"; const [r] = [createRequire(import.meta.url)], other = createRequire(import.meta.url);
      console.log(typeof r, other.resolve("p/package.json").endsWith("/p/package.json"), other("./" + ["a"][process.argv.length - 2] + ".cjs"));`,
      "a.cjs": `module.exports = 1;`,
      "node_modules/p/package.json": "{}",
    },
  ],
  "a file that only fits the pattern of a typed import": [
    {
      "main.mjs": `console.log((await import("./data/" + (process.argv[2] ?? "a.json"), { with: { type: "json" } })).default);`,
      "data/a.json": "1",
      "data/key.txt": SECRET,
    },
  ],
  "computed data in a bundle": [
    {
      "main.mjs": `const name = process.argv[2] ?? "a"; console.log((await import("./data/" + name + ".yaml")).default);`,
      "data/a.yaml": "n: 1",
      "data/key.txt": SECRET,
    },
    "--without",
    "linker",
  ],
  "workers under other names": [
    {
      "main.mjs": `
      import { Worker as Thread } from "worker_threads"; import { once } from "events";
      class Job extends Thread {}
      console.log(await once(new Thread(new URL("./a.cjs", import.meta.url)), "message"));
      console.log(await once(new Job(new URL("./jobs/" + (process.argv[2] ?? "b") + ".cjs", import.meta.url)), "message"));
      await import("pool");`,
      "a.cjs": `${POSTS}(require.main === module);`,
      "jobs/b.cjs": `${POSTS}("b");`,
      "node_modules/pool/index.js": `const { Worker } = require("worker_threads"), file = require("path").resolve(__dirname, "w.js"); new Worker(file).on("message", console.log);`,
      "node_modules/pool/w.js": `${POSTS}("pool");`,
    },
  ],
  ...Object.fromEntries(
    ["bundler", "linker"].map(without => [
      `the require of import.meta in a variable, without the ${without}`,
      [
        {
          "main.mjs": `import "built"; import "minified"; import "older"; import "./named.mjs";
          const { dir, require } = import.meta; console.log(require("./own.cjs"), typeof dir);`,
          "named.mjs": `const require = import.meta.require; console.log(require("./data.json"));`,
          "own.cjs": `module.exports = "own";`,
          "data.json": `[1]`,
          "node_modules/built/index.mjs": `// @bun\nvar __require = import.meta.require;
          console.log(__require("a"), __require("path").sep); export const never = () => __require("missing");`,
          "node_modules/minified/index.mjs": `var n=1,m=import.meta.require;console.log(m("b"),(m=>m("a"))(String));
          try{m("missing")}catch(e){console.log(e.code)}`,
          "node_modules/older/index.mjs": `var {require}=import.meta;console.log(require("c"));`,
          "node_modules/a/index.js": `module.exports = 1;`,
          "node_modules/b/index.js": `module.exports = 2;`,
          "node_modules/c/index.js": `module.exports = 3;`,
        },
        "--without",
        without,
      ],
    ]),
  ),
  "a listed directory has the name of a built-in module": [
    {
      "main.cjs": `console.log(typeof require("events")); if (process.argv[9]) require(__dirname);
      for (const name of require("fs").readdirSync(__dirname + "/events")) console.log(require("./events/" + name));`,
      "events/ready.cjs": `module.exports = "ready";`,
    },
  ],
  "a package checks for an optional one": [
    {
      "main.mjs": `import "asking";`,
      "node_modules/asking/index.mjs": `import { createRequire } from "module"; var __require = createRequire(import.meta.url);
      try { __require.resolve("peer"); console.log(__require("peer")); } catch (error) { console.log(error.code); }
      try { __require.resolve("absent"); console.log("found"); __require("absent"); } catch (error) { console.log(error.code); }`,
      "node_modules/peer/index.js": `module.exports = 1;`,
    },
  ],
  "the program has another name for createRequire": [
    {
      "main.mjs": `import { createRequire as make } from "node:module";
      const load = make(import.meta.url); console.log(load("./data.json"), load("a"), load("path").sep);`,
      "data.json": `[1]`,
      "node_modules/a/index.js": `module.exports = 1;`,
    },
    "--without",
    "linker",
  ],
  ...Object.fromEntries(
    [[], ["--without", "parts"], ["--asset-naming", "[name].[ext]"]].map(flags => [
      ["imported pages are served", ...flags].join(" "),
      [
        {
          "server/main.mjs": `import home from "../home/index.html"; import icon from "../home/icon.svg";
          const { default: other } = await import("./other/index.html");
          const server = Bun.serve({ port: 0, routes: { "/": home, "/a/b": other }, development: false });
          const get = async path => (await fetch(new URL(path, server.url))).text();
          for (const page of [await get("/"), await get("/a/b")])
            for (const [, path] of page.matchAll(/(?:src|href)="(.+?)"/g))
              console.log((await get(path)).match(/"production"|NODE_ENV|bunfs|color|<svg|job.js/g));
          console.log(await Bun.file(icon).text()); server.stop(true);`,
          "home/index.html": `<link rel="stylesheet" href="./style.css"><img src="./icon.svg"><script type="module" src="./client.ts"></script>`,
          "home/client.ts": `import icon from "./icon.svg"; console.log(process.env.NODE_ENV, icon, new Worker("./job.js"));`,
          "home/job.js": `console.log("${SECRET}");`,
          "home/style.css": `a { color: red }`,
          "home/icon.svg": `<svg/>`,
          "server/other/index.html": `<img src="./only.svg"><script type="module" src="../../home/client.ts"></script>`,
          "server/other/only.svg": `<svg></svg>`,
        },
        ...flags,
      ],
    ]),
  ),
  "workers by names that have to be resolved": [
    {
      "main.ts": `
      const answer = (worker: Worker) => new Promise((resolve, reject) => ((worker.onerror = reject), (worker.onmessage = event => resolve(event.data))));
      console.log(await answer(new Worker("./a")), await answer(new Worker("./b.js")), await answer(new Worker("c.ts")));
      console.log(await answer(new Worker("./a/")), await answer(new Worker("pool")));`,
      "a.ts": `postMessage(1);`,
      "b.ts": `postMessage(2);`,
      "c.ts": `postMessage(3);`,
      "a/index.ts": `postMessage(4);`,
      "node_modules/pool/index.js": `postMessage(5);`,
    },
  ],
  "workers from an asset and by a suffix": [
    {
      "main.ts": `
      import path from "./a.ts" with { type: "file" }; import Made from "./b.ts?worker";
      const answer = (worker: Worker) => new Promise((resolve, reject) => ((worker.onerror = reject), (worker.onmessage = event => resolve(event.data))));
      console.log(await answer(new Worker(path)), await answer(new Made()));`,
      "a.ts": `import { n } from "./n"; postMessage(n as number);`,
      "b.ts": `postMessage(2);`,
      "n.ts": `export const n = 1;`,
    },
  ],
  "another file starts the entry, which has an asset": [
    {
      "main.mjs": `import { start } from "./start.mjs"; import path from "./a.js" with { type: "file" }; start(import.meta.url, await Bun.file(path).text());`,
      "start.mjs": `import { isMainThread, Worker, parentPort } from "worker_threads";
      export const start = (url, text) => isMainThread ? new Worker(new URL(url)).on("message", other => console.log(text, other)) : parentPort.postMessage(text);`,
      "a.js": "asset",
    },
    "--asset-naming",
    "[name].[ext]",
  ],
  "files of a package that are private, written or never read": [
    {
      "main.mjs": `import a from "a"; import b from "b"; import c from "c"; console.log(a(process.argv[2]), b(process.argv[2]), c.n);`,
      ...packageWithSecrets("a", `const fs = require("fs"); module.exports =`, "__dirname"),
      ...packageWithSecrets("b", `import fs from "fs"; export default`, "import.meta.dirname"),
      "node_modules/c/package.json": `{ "name": "c" }`,
      "node_modules/c/index.js": `exports.n = typeof require("fs").existsSync(__dirname + "/login.json");`,
      "node_modules/c/login.json": JSON.stringify(SECRET),
      "key.txt": SECRET,
    },
  ],
  "a listed directory has no comments": [
    {
      "main.cjs": `for (const name of require("fs").readdirSync(__dirname + "/sets")) console.log(require("./sets/" + name).n);`,
      "sets/a.yaml": `n: 1 # ${SECRET}`,
    },
  ],
  "a pattern leaves the packages below it alone": [
    {
      "main.js": `console.log(require("./plugins/" + (process.argv[2] ?? "a")));`,
      "plugins/a/index.js": `module.exports = 1;`,
      "plugins/a/node_modules/tool/index.js": `module.exports = "${SECRET}";`,
    },
    "--without",
    "linker",
  ],
  "a method of strings asks for no locales": [
    {
      "main.mjs": `import p from "p"; console.log(p(process.argv[2]), "a".localeCompare("b"));`,
      "node_modules/p/index.js": `module.exports = name => { const other = require; return name && other("./locale/" + name); };`,
      "node_modules/p/locale/de.js": `module.exports = "${SECRET}";`,
    },
  ],
  "a package that loads any name brings no second copy of another": [
    {
      "main.mjs": `import p from "p"; console.log(p(process.argv[2]), (await import("both")).n);`,
      "node_modules/p/index.js": `module.exports = name => name && require(name);`,
      "node_modules/both/package.json": `{ "exports": { "import": "./a.mjs", "require": "./a.cjs" } }`,
      "node_modules/both/a.mjs": `export const n = 1;`,
      "node_modules/both/a.cjs": `exports.n = "${SECRET}";`,
    },
  ],
  "an asset is written over, and its path compared and handed on": [
    {
      "main.cjs": `
      const fs = require("fs"), { join, relative } = require("path"), read = require("./read.cjs"), { root, get } = require("./paths.cjs");
      const data = join(__dirname, "data"), file = join(data, "n.txt");
      console.log(fs.readFileSync(file, "utf8"), read(data), read([data]), read(root), read(get()), relative(__dirname, file));
      fs.mkdirSync(join(data, "more"), { recursive: true });
      fs.writeFileSync(file, "2");
      console.log(fs.readFileSync(file, "utf8"));`,
      "read.cjs": `module.exports = root => require("fs").readFileSync(root + "/n.txt", "utf8");`,
      "paths.cjs": `const root = __dirname + "/data"; module.exports = { root, get: () => root };`,
      "data/n.txt": "1",
    },
    "--asset",
    "data",
  ],
  "the path of an asset is compared with a property": [
    {
      "main.cjs": `const file = __dirname + "/data/n.txt", given = { file: [__dirname, "data", "n.txt"].join("/") };
      console.log(require("fs").readFileSync(file, "utf8"), given.file === file);`,
      "data/n.txt": "1",
    },
    "--asset",
    "data",
  ],
  "a package of a large program loads a file that the program has resolved": [
    {
      "main.js": `require("./a"); console.log(require("p").load(require.resolve("./a")));`,
      "a.js": `module.exports = 1;`,
      "node_modules/p/index.js": `exports.load = name => require(name); exports.text = "${Buffer.alloc(1.1e6, "x")}";`,
    },
  ],
  "an import of what import.meta has resolved": [
    {
      "main.mjs": `import q from "q"; console.log((await import(import.meta.resolve("p"))).default, await q());`,
      "node_modules/p/index.js": `module.exports = 1;`,
      "node_modules/o/index.js": `module.exports = 2;`,
      "node_modules/q/index.mjs": `export default async () => { const url = import.meta.resolve("o"); return (await import(url)).default; };`,
    },
  ],
  "all of import.meta beside variables with the names of globals": [
    {
      "main.mjs": `import "p";`,
      "node_modules/p/index.mjs": `const URL = "x", process = n => n, meta = import.meta; console.log(process(URL), typeof meta.env, meta.resolve("./a").endsWith("/p/a"));`,
    },
  ],
  "a package hands on its module to require with": [
    {
      "main.js": `console.log(require("p"));`,
      "node_modules/p/index.js": `const helpers = require("./helpers"), load = (mod, name) => mod.require(name);
      module.exports = [helpers.dynamicRequire(module, "os").EOL, load(module, "./helpers") === helpers];
      try { load(module, "missing"); } catch ({ code }) { console.log(code); }`,
      "node_modules/p/helpers.js": `exports.dynamicRequire = (mod, name) => mod.require(name);`,
    },
  ],
  "an entry that passes its path to something else is no worker": [
    {
      "main.ts": `import { work } from "./work.mjs"; const name = (url: string) => url.slice(-7); const mistyped: number = name(import.meta.url); console.log(mistyped); work();`,
      "work.mjs": `import { isMainThread, parentPort, Worker } from "worker_threads"; if (!isMainThread) parentPort.postMessage(1);
      export const work = () => new Worker(new URL(import.meta.url)).on("message", console.log);`,
    },
  ],
  "an imported class is only named Worker": [
    {
      "main.ts": `import { Worker } from "./queue"; console.log(new Worker("./seed.ts").name);`,
      "queue.ts": `export class Worker { constructor(public name: string) {} }`,
      "seed.ts": `console.log("${SECRET}");`,
    },
  ],
  "assets of one name in a worker": [
    {
      "main.mjs": `import own from "./x.bin" with { type: "file" }; console.log(await Bun.file(own).text(), await Bun.file(import.meta.dir + "/data/n.txt").text());
      new Worker(new URL("./w.mjs", import.meta.url)).onmessage = event => console.log(event.data);`,
      "w.mjs": `import own from "./x.bin" with { type: "file" }; import a from "./a/x.bin" with { type: "file" }; import b from "./b/x.bin" with { type: "file" }; postMessage(await Bun.file(own).text() + await Bun.file(a).text() + await Bun.file(b).text());`,
      "x.bin": "own",
      "a/x.bin": "a",
      "b/x.bin": "b",
      "data/n.txt": "1",
    },
    "--asset",
    "data",
  ],
};

test.skipIf(!hasTier)("AOT is not asked about a large program with nothing to find", async () => {
  using directory = tempDir("bun-static-shipping", {
    "main.js": `console.log(require("p"));`,
    "node_modules/p/index.js": `function parseWorker() {} exports.parse = parseWorker; exports.load = name => require(name); exports.text = "${Buffer.alloc(2e6, "x")}";`,
    "count.ts": `import { flatten } from ${JSON.stringify(join(import.meta.dir, "../src/bundle"))};
    const { build } = Bun; Bun.build = options => (console.log(!!options.compile), build(options));
    await flatten("main.js", false, { script: "main.js" }, {});`,
  });
  const { stdout, exitCode } = await run(`${directory}`, bunExe(), "count.ts");
  expect([new Set(stdout.trim().split("\n")), exitCode]).toEqual([new Set(["false"]), 0]);
});

test.skipIf(!hasTier)("an ordinary executable takes no addresses for an argument --static-tier", async () => {
  using directory = tempDir("bun-static-shipping", {
    "main.js": `const maps = require("fs").readFileSync("/proc/self/maps", "latin1");
      console.log(process.argv.slice(2).join(), /^\\w{8}-1\\w{8} /m.test(maps));`,
  });
  const cwd = `${directory}`;
  expect(await run(cwd, bunExe(), "build", "--compile", "main.js", "--outfile", "main")).toMatchObject({ exitCode: 0 });
  const result = await run(cwd, "./main", "--static-tier", "a");
  expect(result).toEqual({ stdout: "--static-tier,a false\n", stderr: "", exitCode: 0 });
});

// Only a Bun that was linked for trimming can fail this.
test.skipIf(!hasTier)("a program with no engine leaves out as much of Bun as AOT does", async () => {
  using directory = tempDir("bun-static-shipping", {
    "main.js": "console.log(process.argv.length);",
    "other/tsconfig.json": `{ "extends": "missing" }`,
  });
  const [cwd, cli] = [`${directory}`, join(import.meta.dir, "../cli.ts")];
  expect(await run(cwd, bunExe(), cli, "main.js", "-o", "static", "--strict")).toMatchObject({ exitCode: 0 });
  expect(await run(cwd, bunExe(), "compile", "main.js", "--outfile", "aot")).toMatchObject({ exitCode: 0 });
  for (const variable of ["A=1", "BUN_BE_BUN=1"]) {
    const start = (name: string) => run(cwd, "env", variable, name, "-p", "1 + 6");
    expect(await start("./static")).toEqual(await start("./aot"));
  }
  expect(Bun.file(join(cwd, "static")).size).toBeLessThan(1.2 * Bun.file(join(cwd, "aot")).size);

  expect(await run(cwd, bunExe(), cli, "main.js", "-o", "other/static", "--strict")).toMatchObject({ exitCode: 0 });
  const hashOf = async (name: string) => Bun.hash(await Bun.file(join(cwd, name)).bytes());
  expect(await hashOf("other/static")).toBe(await hashOf("static"));
});

test.skipIf(!hasTier)("a program with no engine keeps the libraries that the runtime calls", async () => {
  using directory = tempDir("bun-static-shipping", {
    "main.js": String.raw`const text = "\u00e9\ufb01Z\u{1f44d}\u{1f3fd}".repeat(process.argv.length);
      console.log(text.normalize("NFKD").length, text.toUpperCase(), text.localeCompare("\u00c9\u03b1"));
      console.log([...new Intl.Segmenter().segment(text)].length, new URL("http://" + text.slice(0, 3)).href);
      console.log(new RegExp("\\p{Script=Latin}{" + process.argv.length + "}", "u").test(text));`,
  });
  const [cwd, cli] = [`${directory}`, join(import.meta.dir, "../cli.ts")];
  expect(await run(cwd, bunExe(), cli, "main.js", "-o", "static", "--strict")).toMatchObject({ exitCode: 0 });
  expect(await run(cwd, "./static")).toEqual(await run(cwd, bunExe(), "main.js"));
});

test.concurrent.skipIf(!hasTier).each(["parts", "inference"])("imported databases, without %s", async without => {
  using directory = tempDir("bun-static-shipping", {
    "make.js": `for (const name of ["in", "out"]) new (require("bun:sqlite").Database)(name + ".db").run("create table t(a)");`,
    "main.js": `import inner from "./in.db" with { type: "sqlite", embed: "true" };
      import outer from "./out.db" with { type: "sqlite" }; import { same } from "./other.js";
      console.log(...[inner, outer].map(db => db.run("insert into t values (1)").lastInsertRowid), same(outer));`,
    "other.js": `import { db } from "./out.db" with { type: "sqlite" }; export const same = other => db === other;`,
  });
  const [cwd, cli] = [`${directory}`, join(import.meta.dir, "../cli.ts")];
  await run(cwd, bunExe(), "make.js");
  expect(await run(cwd, bunExe(), cli, "main.js", "-o", "static", "--without", without)).toMatchObject({ exitCode: 0 });
  rmSync(join(cwd, "in.db"));
  for (const n of [1, 2]) expect(await run(cwd, "./static")).toMatchObject({ stdout: `1 ${n} true\n`, exitCode: 0 });
  rmSync(join(cwd, "out.db"));
  expect(await run(cwd, "./static")).toMatchObject({ stdout: "", exitCode: 1 });
});

describe.concurrent.skipIf(!hasTier)("without the sources", () => {
  test.each(Object.entries(PROGRAMS))("%s", async (_, [files, ...flags]) => {
    using directory = tempDir("bun-static-shipping", { app: files });
    const [app, program, [entry]] = [`${directory}/app`, `${directory}/program`, Object.keys(files)];
    for (const [name, text] of Object.entries(files))
      if (text.startsWith("-> ")) (rmSync(join(app, name)), symlinkSync(text.slice(3), join(app, name)));
    const cli = join(import.meta.dir, "../cli.ts");
    expect(await run(app, bunExe(), cli, entry, "-o", program, "--check", ...flags)).toMatchObject({ exitCode: 0 });
    const expected = await run(app, bunExe(), entry);
    rmSync(app, { recursive: true });
    expect(await run(`${directory}`, program)).toEqual({ ...expected, exitCode: 0 });
    expect(readFileSync(program).includes(SECRET)).toBe(false);
  });
});

describe.concurrent.skipIf(!hasTier)("a directory that is listed", () => {
  const WARNING = 'warning: a listing of "pages" will lack "b.html". Add what the program needs with --asset\n';
  test.each([
    ["gets a warning if it is embedded in part", "b.html", "", [], WARNING],
    ["gets it from the bundler too", "b.html", "", ["--without", "linker,inference"], WARNING],
    ["gets none if it is an asset", "b.html", "", ["--asset", "pages"], ""],
    ["gets none if the rest is one", "more/b.html", "", ["--asset", "pages/more/b.html"], ""],
    ["gets none if it is whole", "b.json", "", [], ""],
    ["gets none if the program picks from it", "b.html", '.filter(name => name.endsWith(".json"))', [], ""],
  ])(
    "%s",
    async (_, other, choice, flags, stderr) => {
      using cwd = tempDir("static-listed", {
        "main.mjs": `import { readdirSync } from "node:fs"; import { join } from "node:path";
        const pages = join(import.meta.dir, "pages");
        console.log(readdirSync(pages)${choice}.sort(), require(join(pages, (process.argv[9] ?? "a") + ".json")));`,
        "pages/a.json": "[1]",
        [`pages/${other}`]: "[2]",
      });
      const built = await run(
        `${cwd}`,
        bunExe(),
        join(import.meta.dir, "../cli.ts"),
        "main.mjs",
        "-o",
        "main",
        ...flags,
      );
      expect(built).toMatchObject({ stderr, exitCode: 0 });
      const [actual, expected] = [await run(`${cwd}`, "./main"), await run(`${cwd}`, bunExe(), "main.mjs")];
      expect(actual.stdout === expected.stdout).toBe(!stderr);
    },
    600_000,
  );
});
