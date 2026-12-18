// What the hooks of a plugin of `Bun.build` are told, and when, with `compile: { aot: true }` and without `aot`: build-both-ways.ts.
import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "path";
import { buildBothWays } from "./build-both-ways";
import { spawned } from "./harness/commands";
import { test } from "./supported";

const tellEverything = `build.onResolve({ filter: /.*/ }, (args: any) => void tell("onResolve", args));
build.onLoad({ filter: /.*/ }, (args: any) => void tell("onLoad", args));`;

buildBothWays("compile/aot/what the plugins of Bun.build are told", {
  "every kind of import": {
    files: {
      "main.ts": `import { a } from "./a";
import * as b from "./b.js";
export * from "./c";
import d from "./d.cjs";
const e = require("./e.cjs");
const f = await import("./f");
const g = require.resolve("./g.cjs");
const h = import.meta.resolve("./h");
console.log(a, b.b, d.d, e.e, f.f, typeof g, typeof h);`,
      "a.ts": `export const a = "a";`,
      "b.js": `export const b = "b";`,
      "c.ts": `export const c = "c";`,
      "d.cjs": `exports.d = "d";`,
      "e.cjs": `exports.e = "e";`,
      "f.ts": `export const f = "f";`,
      "g.cjs": `exports.g = "g";`,
      "h.ts": `export const h = "h";`,
      "types.d.ts": `declare const require: any;`,
    },
    plugins: [tellEverything],
    prints: "a b d e f string string\n",
    // What import.meta.resolve names is in the executable too.
    differs: {
      told: [
        ...[
          "a.ts ts",
          "b.js jsx",
          "c.ts ts",
          "d.cjs js",
          "e.cjs js",
          "f.ts ts",
          "g.cjs js",
          "h.ts ts",
          "main.ts ts",
        ].map(
          file =>
            `onLoad path="<folder>/${file.split(" ")[0]}" namespace="file" loader="${file.split(" ")[1]}" defer=function side="server" suffix="" pluginData=undefined`,
        ),
        ...[
          "./a import-statement",
          "./b.js import-statement",
          "./c import-statement",
          "./d.cjs import-statement",
          "./e.cjs require-call",
          "./f dynamic-import",
          "./g.cjs require-resolve",
          "./h require-resolve",
        ].map(
          it =>
            `onResolve path="${it.split(" ")[0]}" importer="<folder>/main.ts" namespace="file" resolveDir="<folder>" kind="${it.split(" ")[1]}" with={} pluginData=undefined`,
        ),
        `onResolve path="./main.ts" importer="" namespace="file" resolveDir="." kind="entry-point-build" with={} pluginData=undefined`,
      ],
    },
  },
  "imports of one file from several files, and twice from one": {
    files: {
      "main.ts": `import { one } from "./shared"; import { two } from "./shared"; import { other } from "./other"; console.log(one, two, other);`,
      "other.ts": `import { one } from "./shared"; export const other = one + 1;`,
      "shared.ts": `export const one = 1; export const two = 2;`,
    },
    plugins: [tellEverything],
    prints: "1 2 2\n",
  },
  "several imports of a file, one with attributes": {
    files: {
      "main.ts": `import { a } from "./a.ts"; import { b } from "./b.ts"; import c from "./c.json" with { type: "json" }; console.log(a, b, c.c);`,
      "a.ts": `export const a = 1;`,
      "b.ts": `export const b = 2;`,
      "c.json": `{ "c": 3 }`,
    },
    plugins: [tellEverything],
    prints: "1 2 3\n",
  },
  "packages, built-in modules and subpaths": {
    files: {
      "main.ts": `import { sep } from "node:path"; import { join } from "path"; import { name } from "pkg"; import { deep } from "pkg/deep"; import { scoped } from "@scope/pkg"; console.log(typeof sep, typeof join, name, deep, scoped, typeof Bun.version);`,
      "types.d.ts": `declare module "node:path" { export const sep: string; } declare module "path" { export function join(...parts: string[]): string; } declare const Bun: { version: string };`,
      "node_modules/pkg/package.json": `{ "name": "pkg", "version": "1.0.0", "exports": { ".": "./index.js", "./deep": "./lib/deep.js" } }`,
      "node_modules/pkg/index.js": `import { inner } from "./lib/inner.js"; export const name = "pkg " + inner;`,
      "node_modules/pkg/index.d.ts": `export const name: string;`,
      "node_modules/pkg/lib/inner.js": `export const inner = "inner";`,
      "node_modules/pkg/lib/deep.js": `export const deep = "deep";`,
      "node_modules/pkg/lib/deep.d.ts": `export const deep: string;`,
      "node_modules/@scope/pkg/package.json": `{ "name": "@scope/pkg", "version": "1.0.0", "main": "./main.js", "types": "./main.d.ts" }`,
      "node_modules/@scope/pkg/main.js": `exports.scoped = "scoped";`,
      "node_modules/@scope/pkg/main.d.ts": `export const scoped: string;`,
    },
    plugins: [tellEverything],
    prints: "string function pkg inner deep scoped string\n",
  },
  "imports with attributes": {
    files: {
      "main.ts": `import text from "./words.txt" with { type: "text" };
import asText from "./data.json" with { type: "text" };
import toml from "./settings.conf" with { type: "toml" };
import path from "./blob.bin" with { type: "file" };
console.log(text.trim(), (asText as unknown as string).trim(), toml.n, typeof path);`,
      "types.d.ts": `declare module "*.txt" { const text: string; export default text; } declare module "*.conf" { const value: any; export default value; } declare module "*.bin" { const path: string; export default path; }`,
      "words.txt": "words\n",
      "data.json": `{"n":1}\n`,
      "settings.conf": "n = 2\n",
      "blob.bin": "blob",
    },
    plugins: [tellEverything],
  },
  "an HTML file that is imported as text, as a file and as a page": {
    files: {
      "main.ts": `import text from "./text.html" with { type: "text" };
import path from "./file.html" with { type: "file" };
import page from "./page.html";
import asText from "./both.html" with { type: "text" };
import asPage from "./both.html";
console.log(text, await Bun.file(path as unknown as string).text(), typeof page, asText, typeof asPage);`,
      "text.html": "<p>text</p>",
      "file.html": "<p>file</p>",
      "page.html": "<p>page</p>",
      "both.html": "<p>both</p>",
    },
    plugins: [
      `build.onLoad({ filter: /.*/ }, async (args: any) => {
  tell("onLoad", args);
  const loader = args.path.endsWith("text.html") ? "text" : args.path.endsWith("file.html") ? "file" : undefined;
  if (loader) return { contents: (await Bun.file(args.path).text()).toUpperCase(), loader };
});`,
    ],
  },
  "declaration files that code imports, and one that is read for its types": {
    files: {
      "main.ts": `import "./effects.d.ts";
// @ts-ignore
import { answer } from "./answer.d.ts";
import "./untouched.d.ts";
import type { Shape } from "./shape";
const shape: Shape = { answer };
console.log(shape.answer);`,
      "effects.d.ts": `export {};`,
      "answer.d.ts": `export declare const answer: number;`,
      "untouched.d.ts": `export type Unused = string;`,
      "shape.d.ts": `export interface Shape { answer: number }`,
    },
    plugins: [
      `build.onLoad({ filter: /.*/ }, (args: any) => {
  tell("onLoad", args);
  if (args.path.endsWith("effects.d.ts")) return { contents: 'console.log("effects");', loader: "js" };
  if (args.path.endsWith("answer.d.ts")) return { contents: "export const answer: number = 42;", loader: "ts" };
});`,
    ],
    prints: "effects\n42\n",
  },
  "the importer and the folder of an import from a module in a namespace": {
    files: {
      "main.ts": `// @ts-ignore\nimport { outer } from "virtual:outer"; console.log(outer);`,
      "real.ts": `export const real = "real";`,
    },
    plugins: [
      `build.onResolve({ filter: /.*/ }, (args: any) => {
  tell("onResolve", args);
  if (args.path.startsWith("virtual:")) return { path: args.path.slice(8), namespace: "virtual" };
  if (args.importer === "inner") return { path: join(folder, "real.ts") };
});
build.onResolve({ filter: /.*/, namespace: "virtual" }, (args: any) => void tell("onResolve in virtual", args));
build.onLoad({ filter: /.*/, namespace: "virtual" }, (args: any) => {
  tell("onLoad in virtual", args);
  if (args.path === "outer") return { contents: 'import { inner } from "virtual:inner"; export const outer = "outer " + inner;', loader: "js" };
  return { contents: 'import { real } from "./real"; export const inner = "inner " + real;', loader: "js" };
});
build.onLoad({ filter: /.*/ }, (args: any) => void tell("onLoad", args));`,
    ],
    prints: "outer inner real\n",
  },
  "an onResolve with a namespace is asked for the imports of the modules in that namespace": {
    files: {
      "main.ts": `// @ts-ignore\nimport { outer } from "virtual:outer"; console.log(outer);`,
      "real.ts": `export const real = "real";`,
    },
    plugins: [
      `build.onResolve({ filter: /.*/, namespace: "file" }, (args: any) => {
  tell("onResolve in file", args);
  if (args.path.startsWith("virtual:")) return { path: args.path.slice(8), namespace: "virtual" };
});
build.onResolve({ filter: /.*/, namespace: "elsewhere" }, (args: any) => void tell("onResolve elsewhere", args));
build.onResolve({ filter: /.*/, namespace: "virtual" }, (args: any) => {
  tell("onResolve in virtual", args);
  return args.path === "inner" ? { path: "inner", namespace: "virtual" } : { path: join(folder, "real.ts") };
});
build.onResolve({ filter: /.*/ }, (args: any) => void tell("onResolve", args));
build.onLoad({ filter: /.*/, namespace: "virtual" }, (args: any) => {
  tell("onLoad in virtual", args);
  if (args.path === "outer") return { contents: 'import { inner } from "inner"; export const outer = "outer " + inner;', loader: "js" };
  return { contents: 'import { real } from "./real"; export const inner = "inner " + real;', loader: "js" };
});`,
    ],
    prints: "outer inner real\n",
  },
  "the resolveDir that an onLoad returns": {
    files: {
      "main.ts": `// @ts-ignore\nimport { virtual } from "virtual:module"; import { onDisk } from "./on-disk"; console.log(virtual, onDisk);`,
      "on-disk.ts": `export const onDisk: string = "";`,
      "word.ts": `export const word = "next to main";`,
      "lib/word.ts": `export const word = "in lib";`,
    },
    plugins: [
      `build.onResolve({ filter: /^virtual:/ }, (args: any) => ({ path: args.path.slice(8), namespace: "virtual" }));
build.onResolve({ filter: /word(\\.ts)?$/ }, (args: any) => void tell("onResolve", args));
build.onLoad({ filter: /.*/, namespace: "virtual" }, () => ({ contents: 'import { word } from "./word"; export const virtual = word;', loader: "js", resolveDir: join(folder, "lib") }));
build.onLoad({ filter: /on-disk\\.ts$/ }, () => ({ contents: 'import { word } from "./word.ts"; export const onDisk = word;', loader: "ts", resolveDir: join(folder, "lib") }));`,
    ],
    prints: "in lib in lib\n",
  },
  "the resolveDir that an onLoad returns is for the globs of the module too": {
    files: {
      "main.ts": `// @ts-ignore\nimport "virtual:globs"; import "./globs";\n// @ts-ignore\nimport "./globs.cjs";`,
      "globs.ts": ``,
      "globs.cjs": ``,
      "words/beside.ts": `export const word = "next to main";`,
      "lib/words/a.ts": `export const word = "in lib";`,
    },
    plugins: [
      `const glob = 'console.log(JSON.stringify(import.meta.glob("./words/*.ts", { eager: true, import: "word" })));';
const load = (end: string) => () => ({ contents: glob + end, loader: "js", resolveDir: join(folder, "lib") });
build.onResolve({ filter: /^virtual:/ }, (args: any) => ({ path: args.path.slice(8), namespace: "virtual" }));
build.onLoad({ filter: /.*/, namespace: "virtual" }, load("export {};"));
build.onLoad({ filter: /globs\\.ts$/ }, load("export {};"));
build.onLoad({ filter: /globs\\.cjs$/ }, load("module.exports = 1;"));`,
    ],
    prints: `{"./words/a.ts":"in lib"}\n{"./words/a.ts":"in lib"}\n{"./words/a.ts":"in lib"}\n`,
  },
  "the namespace of each importer of a chain of modules": {
    files: {
      "main.ts": `// @ts-ignore\nimport { word } from "first"; console.log(word);`,
      "on-disk.ts": `// @ts-ignore\nexport { word } from "fourth";`,
      "word.ts": `export const word = "word";`,
    },
    plugins: [
      `const answers: Record<string, any> = { first: { path: "first", namespace: "a" }, second: { path: "second", namespace: "b" }, third: { path: join(folder, "on-disk.ts") }, fourth: { path: join(folder, "word.ts") } };
build.onLoad({ filter: /.*/, namespace: "a" }, () => ({ contents: 'export { word } from "second";', loader: "js" }));
build.onLoad({ filter: /.*/, namespace: "b" }, () => ({ contents: 'export { word } from "third";', loader: "js" }));
for (const namespace of ["file", "a", "b"])
  build.onResolve({ filter: /^(first|second|third|fourth)$/, namespace }, (args: any) => { tell("onResolve in " + namespace, args); return answers[args.path]; });`,
    ],
    prints: "word\n",
  },
  "an onResolve with a namespace is the only one for a specifier that a file imports first": {
    alone: true,
    files: {
      "main.ts": `import { who } from "dep";\n// @ts-ignore\nimport { who as inVirtual } from "virtual:module"; console.log(who, inVirtual);`,
      "node_modules/dep/package.json": `{ "name": "dep", "version": "1.0.0", "main": "./index.js", "types": "./index.d.ts" }`,
      "node_modules/dep/index.js": `exports.who = "the package";`,
      "node_modules/dep/index.d.ts": `export const who: string;`,
      "for-virtual.ts": `export const who = "the file for virtual";`,
    },
    plugins: [
      `build.onResolve({ filter: /^virtual:/ }, (args: any) => ({ path: args.path.slice(8), namespace: "virtual" }));
build.onLoad({ filter: /.*/, namespace: "virtual" }, () => ({ contents: 'export { who } from "dep";', loader: "js" }));
build.onResolve({ filter: /^dep$/, namespace: "virtual" }, (args: any) => { tell("onResolve in virtual", args); return { path: join(folder, "for-virtual.ts") }; });`,
    ],
    prints: "the package the file for virtual\n",
  },
  "an import from a module that a data: URL holds": {
    alone: true,
    files: {
      "main.ts": `// @ts-ignore\nimport { y } from "data:text/javascript,export { y } from 'data:text/javascript,export const y = 1'"; console.log(y);`,
    },
    plugins: [
      `build.onResolve({ filter: /.*/, namespace: "file" }, (args: any) => void tell("onResolve in file", { ...args, path: args.path.slice(0, 20), importer: args.importer.slice(0, 20) }));
build.onResolve({ filter: /.*/, namespace: "dataurl" }, (args: any) => void tell("onResolve in dataurl", args));
build.onResolve({ filter: /.*/, namespace: "entrytext" }, (args: any) => void tell("onResolve in entrytext", args));`,
    ],
    prints: "1\n",
  },
  "imports that are erased, and files of the project that nothing imports": {
    alone: true,
    files: {
      "main.ts": `import type { Shape } from "./shape"; import { type Size, size } from "./size"; import { Unused } from "./unused"; import { OnlyAType } from "./only-a-type";
const shape: Shape = { sides: 3 }; const one: Size = size; const other: OnlyAType = 2; console.log(shape.sides, one, other, typeof ambient);`,
      "shape.ts": `export interface Shape { sides: number }`,
      "size.ts": `export type Size = number; export const size: Size = 1;`,
      "unused.ts": `export const Unused = 1; console.log("unused runs");`,
      "only-a-type.ts": `export type OnlyAType = number; console.log("only-a-type runs");`,
      "not-imported.ts": `declare global { var ambient: undefined | string; }\nexport {};`,
    },
    plugins: [tellEverything],
    prints: "3 1 2 undefined\n",
  },
  "the entry point": {
    alone: true,
    files: { "main.ts": `console.log("from the disk");` },
    plugins: [
      `build.onResolve({ filter: /main/ }, (args: any) => void tell("onResolve", args));
build.onLoad({ filter: /main\\.ts$/ }, (args: any) => { tell("onLoad", args); return { contents: 'console.log("from the plugin");', loader: "ts" }; });`,
    ],
    prints: "from the plugin\n",
  },
  "an entry point that a plugin resolves to another file": {
    alone: true,
    files: { "main.ts": `console.log("main");`, "other.ts": `console.log("other");` },
    plugins: [
      `build.onResolve({ filter: /main/ }, (args: any) => { tell("onResolve", args); return { path: join(folder, "other.ts") }; });`,
    ],
    prints: "other\n",
  },
  "an entry point in a namespace": {
    alone: true,
    files: { "main.ts": `console.log("main");` },
    plugins: [
      `build.onResolve({ filter: /^virtual:/ }, (args: any) => { tell("onResolve", args); return { path: "entry", namespace: "virtual" }; });
build.onLoad({ filter: /.*/, namespace: "virtual" }, (args: any) => { tell("onLoad", args); return { contents: 'console.log("virtual entry");', loader: "ts" }; });`,
    ],
    options: `entrypoints: ["virtual:entry"]`,
    prints: "virtual entry\n",
  },
  "several plugins: each is asked in order until one answers": {
    files: {
      "main.ts": `import { a } from "./a"; import { b } from "./b"; import { c } from "./c"; console.log(a, b, c);`,
      "a.ts": `export const a = "disk";`,
      "b.ts": `export const b = "disk";`,
      "c.ts": `export const c = "disk";`,
    },
    plugins: [
      `build.onLoad({ filter: /[abc]\\.ts$/ }, (args: any) => { tell("first onLoad", args); if (args.path.endsWith("a.ts")) return { contents: 'export const a = "first";', loader: "ts" }; });`,
      `build.onLoad({ filter: /[abc]\\.ts$/ }, async (args: any) => { tell("second onLoad", args); if (!args.path.endsWith("c.ts")) return { contents: 'export const a = "second", b = "second";', loader: "ts" }; return null; });`,
      `build.onLoad({ filter: /[abc]\\.ts$/ }, (args: any) => { tell("third onLoad", args); return {}; });
build.onLoad({ filter: /[abc]\\.ts$/ }, (args: any) => { tell("fourth onLoad", args); return undefined; });`,
    ],
    fails: "",
  },
  "several plugins resolve: the first answer counts": {
    files: {
      "main.ts": `import { a } from "./a"; import { b } from "./b"; console.log(a, b);`,
      "a.ts": `export const a = "a";`,
      "b.ts": `export const b = "b";`,
      "first.ts": `export const a = "first", b = "first";`,
      "second.ts": `export const a = "second", b = "second";`,
    },
    plugins: [
      `build.onResolve({ filter: /^\\.\\/[ab]$/ }, (args: any) => { tell("first onResolve", args); if (args.path === "./a") return { path: join(folder, "first.ts") }; });`,
      `build.onResolve({ filter: /^\\.\\/[ab]$/ }, async (args: any) => { tell("second onResolve", args); return { path: join(folder, "second.ts") }; });`,
      `build.onResolve({ filter: /^\\.\\/[ab]$/ }, (args: any) => { tell("third onResolve", args); return { path: join(folder, "a.ts") }; });`,
    ],
    prints: "first second\n",
  },
  "filters: only what matches is asked": {
    files: {
      "main.ts": `import { a } from "./match-a"; import { b } from "./other-b"; console.log(a, b);`,
      "match-a.ts": `export const a = "a";`,
      "other-b.ts": `export const b = "b";`,
    },
    plugins: [
      `build.onResolve({ filter: /match/ }, (args: any) => void tell("onResolve", args));
build.onLoad({ filter: /match/ }, (args: any) => void tell("onLoad", args));
build.onLoad({ filter: /MATCH/i }, (args: any) => void tell("onLoad without case", args));
build.onLoad({ filter: /match/, namespace: "elsewhere" }, (args: any) => void tell("onLoad elsewhere", args));
build.onResolve({ filter: /match/, namespace: "elsewhere" }, (args: any) => void tell("onResolve elsewhere", args));`,
    ],
    prints: "a b\n",
  },
  "onStart and onEnd": {
    files: { "main.ts": `import { a } from "./a"; console.log(a);`, "a.ts": `export const a = "a";` },
    plugins: [
      `let started = 0;
build.onStart(() => { started++; tell("first onStart"); });
build.onStart(async () => { await Bun.sleep(20); started++; tell("second onStart"); });
build.onResolve({ filter: /a$/ }, (args: any) => void tell("onResolve after " + started + " onStart"));
build.onLoad({ filter: /a\\.ts$/ }, (args: any) => void tell("onLoad after " + started + " onStart"));
build.onEnd((result: any) => void tell("first onEnd", { success: result.success, outputs: result.outputs.length, logs: result.logs.length }));
build.onEnd(async (result: any) => { await Bun.sleep(20); tell("second onEnd", { kinds: result.outputs.map((output: any) => output.kind) }); });`,
      `build.onStart(() => tell("onStart of the second plugin"));
build.onEnd(() => tell("onEnd of the second plugin"));`,
    ],
    prints: "a\n",
  },
  "what setup is given": {
    files: { "main.ts": `console.log("main");` },
    plugins: [
      `tell("setup", { config: Object.keys(build.config).sort(), entrypoints: build.config.entrypoints, define: build.config.define, members: Object.keys(build).sort(), target: build.config.target });`,
    ],
    options: `define: { WORD: '"word"' }`,
    prints: "main\n",
  },
  "defer waits for every other module": {
    files: {
      "main.ts": `import { seen } from "./seen"; import { a } from "./a"; import { b } from "./b"; console.log(seen, a, b);`,
      "seen.ts": `export const seen: string = "";`,
      "a.ts": `import { c } from "./c"; export const a = "a" + c;`,
      "b.ts": `export const b = "b";`,
      "c.ts": `export const c = "c";`,
    },
    plugins: [
      `const loaded: string[] = [];
build.onLoad({ filter: /[abc]\\.ts$/ }, (args: any) => void loaded.push(basename(args.path)));
build.onLoad({ filter: /seen\\.ts$/ }, async (args: any) => { await args.defer(); tell("onLoad behind defer", { loaded: loaded.sort() }); return { contents: "export const seen: string = " + JSON.stringify(loaded.sort().join()) + ";", loader: "ts" }; });`,
    ],
    prints: "a.ts,b.ts,c.ts ac b\n",
  },
});

// Without `aot` the import with a query does not resolve.
test.concurrent("the resolveDir that an onLoad returns is not for a worker of that file", async () => {
  using dir = tempDir("aot-resolve-dir-worker", {
    "main.js": `
      import { word } from "./job.ts";
      import JobWorker from "./job.ts?worker";
      const worker = new JobWorker();
      worker.onmessage = ({ data }) => { console.log(word, data); worker.terminate(); };
      worker.onerror = ({ message }) => { console.log("error", message); worker.terminate(); };
    `,
    "job.ts": "",
    "lib/word.ts": `export const word = "in lib";`,
    "lib/job.ts": `postMessage("the job.ts of lib");`,
    "build.ts": `
      await Bun.build({
        entrypoints: ["./main.js"],
        compile: { outfile: process.argv[2], aot: true },
        plugins: [{
          name: "plugin",
          setup(build) {
            build.onLoad({ filter: /job\\.ts$/ }, ({ path }) => {
              if (/lib.job\\.ts$/.test(path)) return;
              return {
                contents: 'import { word } from "./word"; export { word }; if (!Bun.isMainThread) postMessage("job.ts " + word);',
                loader: "ts",
                resolveDir: import.meta.dir + "/lib",
              };
            });
          },
        }],
      });
    `,
  });
  const executable = join(String(dir), isWindows ? "out.exe" : "out");
  const build = await spawned([bunExe(), "build.ts", executable], String(dir), bunEnv);
  expect({ stdout: build.stdout, exitCode: build.exitCode }).toEqual({ stdout: "", exitCode: 0 });
  const ran = await spawned([executable], String(dir), bunEnv);
  expect({ stdout: ran.stdout, exitCode: ran.exitCode }).toEqual({ stdout: "in lib job.ts in lib\n", exitCode: 0 });
});

// Without `aot` the import with a query does not resolve.
test.concurrent("the resolveDir that an onLoad returns is also for a module with a query", async () => {
  using dir = tempDir("aot-resolve-dir-query", {
    "main.js": `import { v } from "./on-disk.ts"; import { v as q } from "./on-disk.ts?query"; console.log(v, q);`,
    "on-disk.ts": `export const v = "";`,
    "word.ts": `export const word = "next to main";`,
    "lib/word.ts": `export const word = "in lib";`,
    "build.ts": `
      await Bun.build({
        entrypoints: ["./main.js"],
        compile: { outfile: process.argv[2], aot: true },
        plugins: [{
          name: "plugin",
          setup(build) {
            build.onLoad({ filter: /on-disk\\.ts/ }, () => ({
              contents: 'import { word } from "./word"; export const v = word;',
              loader: "ts",
              resolveDir: import.meta.dir + "/lib",
            }));
          },
        }],
      });
    `,
  });
  const executable = join(String(dir), isWindows ? "out.exe" : "out");
  const build = await spawned([bunExe(), "build.ts", executable], String(dir), bunEnv);
  expect({ stdout: build.stdout, exitCode: build.exitCode }).toEqual({ stdout: "", exitCode: 0 });
  const ran = await spawned([executable], String(dir), bunEnv);
  expect({ stdout: ran.stdout, exitCode: ran.exitCode }).toEqual({ stdout: "in lib in lib\n", exitCode: 0 });
});

test.concurrent("the resolveDir that an onLoad returns does not move import.meta", async () => {
  using dir = tempDir("aot-resolve-dir-import-meta", {
    "main.js": `
      import { createRequire } from "node:module";
      import { word } from "./word.js";
      const ask = worker =>
        new Promise(resolve => {
          worker.onmessage = ({ data }) => resolve(data);
          worker.onerror = ({ message }) => resolve(message);
        }).finally(() => worker.terminate());
      console.log(word);
      console.log(await ask(new Worker(new URL("./by-url.js", import.meta.url))));
      console.log(await ask(new Worker(import.meta.dir + "/by-dir.js")));
      console.log((await import(import.meta.dir + "/word.js")).word);
      console.log(createRequire(import.meta.url)("./word.js").word);
      console.log((await import("./word.js")).word);
    `,
    "by-url.js": `postMessage("by url");`,
    "by-dir.js": `postMessage("by dir");`,
    "word.js": `export const word = "next to main";`,
    "lib/word.js": `export const word = "in lib";`,
    "build.ts": `
      await Bun.build({
        entrypoints: ["./main.js"],
        compile: { outfile: process.argv[2], aot: true },
        plugins: [{
          name: "plugin",
          setup(build) {
            build.onLoad({ filter: /main\\.js$/ }, async ({ path }) => ({
              contents: await Bun.file(path).text(),
              resolveDir: import.meta.dir + "/lib",
            }));
          },
        }],
      });
    `,
  });
  const executable = join(String(dir), isWindows ? "out.exe" : "out");
  const build = await spawned([bunExe(), "build.ts", executable], String(dir), bunEnv);
  expect({ stdout: build.stdout, exitCode: build.exitCode }).toEqual({ stdout: "", exitCode: 0 });
  const ran = await spawned([executable], String(dir), bunEnv);
  expect({ stdout: ran.stdout, exitCode: ran.exitCode }).toEqual({
    stdout: "in lib\nby url\nby dir\nnext to main\nnext to main\nin lib\n",
    exitCode: 0,
  });
});

/** Builds "src/main.ts" with `aot` and `resolveDir: "lib"`, and runs it. `setup` has more hooks. */
async function runWithResolveDir(files: Record<string, string>, setup = "") {
  using dir = tempDir("aot-resolve-dir", {
    ...files,
    "build.mjs": `
      import { basename, join } from "node:path";
      const resolveDir = join(import.meta.dir, "lib");
      const { logs } = await Bun.build({
        entrypoints: ["./src/main.ts"],
        define: { LETTER: '"a"' },
        compile: { outfile: process.argv[2], aot: true },
        plugins: [{
          name: "plugin",
          setup(build) {
            build.onLoad({ filter: /main\\.ts$/ }, async ({ path }) => ({ contents: await Bun.file(path).text(), resolveDir }));
            ${setup}
          },
        }],
      });
      for (const log of logs) console.log(log.message);
    `,
  });
  const executable = join(String(dir), isWindows ? "out.exe" : "out");
  const build = await spawned([bunExe(), "build.mjs", executable], String(dir), bunEnv);
  expect(build).toMatchObject({ exitCode: 0 });
  const ran = await spawned([executable], String(dir), bunEnv);
  expect(ran).toMatchObject({ exitCode: 0 });
  return { built: build.stdout, ran: ran.stdout };
}

test.concurrent("resolveDir: onResolve is told the real importer of a load that does not start there", async () => {
  const { built, ran } = await runWithResolveDir(
    {
      "src/main.ts": `
        // @ts-ignore
        import "virtual:module";
        console.log((await import(import.meta.dir + "/word.js")).word, (await import("./word.js")).word);
      `,
      "src/word.js": `export const word = "own";`,
      "lib/word.js": `export const word = "lib";`,
      "dep.cjs": `module.exports = "dep";`,
    },
    `build.onResolve({ filter: /^virtual:/ }, () => ({ path: "module", namespace: "virtual" }));
     build.onLoad({ filter: /.*/, namespace: "virtual" }, () => ({
       contents: 'console.log(import.meta.require("dep"));', loader: "js", resolveDir, pluginData: "data",
     }));
     build.onResolve({ filter: /^dep$/ }, ({ importer, namespace, pluginData }) => {
       console.log(basename(importer), namespace, pluginData);
       return { path: join(import.meta.dir, "dep.cjs") };
     });
     build.onResolve({ filter: /^\\..word\\.js$/ }, args => ({ path: join(args.resolveDir, args.path) }));`,
  );
  expect({ built, ran }).toEqual({ built: "module virtual data\n", ran: "dep\nown lib\n" });
});

test.concurrent("resolveDir: a path that is not a constant embeds nothing from there", async () => {
  const { built, ran } = await runWithResolveDir({
    "src/main.ts": `
      const load = (name: string) => import("./" + name).then(it => JSON.stringify(it.default), () => "not found");
      for (const name of ["Y3JlZGVudGlhbHMuanNvbg==", "b3duLmpzb24="]) console.log(await load(atob(name) + (process.argv[9] ?? "")));
      export {};
    `,
    "src/own.json": `"own"`,
    "lib/credentials.json": `"secret"`,
  });
  expect(ran).toBe("not found\nnot found\n");
  expect(built).toContain("own.json");
});

test.concurrent("resolveDir: only a name that is written out in a load starts there", async () => {
  const { ran } = await runWithResolveDir({
    "src/main.ts": `
      console.log("written", require("./a.cjs"), require(process.argv[9] ? "./a.cjs" : "./b.cjs"));
      for (const name of ["a.cjs", "b.cjs"]) console.log("computed", (await import("./" + name)).default);
      require(require.resolve("./a.cjs"));
      console.log("neighbor", require("../src/neighbor.cjs")(atob("Li9hLmNqcw==") + (process.argv[9] ?? "")));
      require.resolve("./job.js");
      const worker = new Worker(new URL("./job.js", import.meta.url));
      worker.onmessage = ({ data }) => { console.log("worker", data); worker.terminate(); };
      worker.onerror = ({ message }) => { console.log(message); worker.terminate(); };
    `,
    "src/neighbor.cjs": `require("./a.cjs"); module.exports = name => require(name);`,
    ...Object.fromEntries(
      ["src", "lib"].flatMap(folder => [
        ...["a", "b"].map(name => [`${folder}/${name}.cjs`, `module.exports = "${folder}";`]),
        [`${folder}/job.js`, `postMessage("${folder}");`],
      ]),
    ),
  });
  expect(ran).toBe("written lib lib\ncomputed src\ncomputed src\nneighbor src\nworker src\n");
});

test.concurrent(
  "resolveDir: a name that the build folds starts there, and the answer of a resolver does not",
  async () => {
    const { ran } = await runWithResolveDir({
      "src/main.ts": `
      import { createRequire } from "node:module";
      import { fileURLToPath } from "node:url";
      declare const LETTER: string;
      console.log("folded", require("./" + LETTER + ".cjs"), (await import(\`./\${LETTER}.cjs\`)).default);
      console.log("require.resolve", require(require.resolve("./b.cjs")));
      console.log("import.meta.resolve", require(fileURLToPath(import.meta.resolve("./b.cjs"))));
      console.log("createRequire", require(createRequire(import.meta.url).resolve("./b.cjs")));
      console.log("mixed", require(process.argv[9] ? process.argv[9] : "./b.cjs"));
    `,
      "src/a.cjs": `module.exports = "src";`,
      "src/b.cjs": `module.exports = "src";`,
      "lib/a.cjs": `module.exports = "lib";`,
      "lib/b.cjs": `module.exports = "lib";`,
    });
    expect(ran).toBe("folded lib lib\nrequire.resolve src\nimport.meta.resolve src\ncreateRequire src\nmixed src\n");
  },
);
