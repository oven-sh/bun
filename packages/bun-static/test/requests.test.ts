// Which file a request for a module leads to, and when that runs. It is what Bun does, or else the build or the program says so.

import { describe, expect, test } from "bun:test";
import { Order } from "../src/modules/order";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

type Files = Record<string, string>;
/** The first file is the entry. */
async function buildAndRun(files: Files, ...flags: string[]) {
  using directory = tempDir("bun-static-requests", files);
  const [cwd, [entry]] = [`${directory}`, Object.keys(files)];
  async function run(...cmd: string[]) {
    if (isASAN) cmd.unshift("setarch", "-R");
    await using proc = Bun.spawn({ cmd, cwd, stderr: "pipe", env: bunEnv });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }
  const expected = await run(bunExe(), entry);
  expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
  const built = await run(bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", "program", "--check", ...flags);
  return { expected, built, actual: built.exitCode ? built : await run(`${cwd}/program`) };
}

const CODE_OF = `const attempt = f => { try { return f(); } catch (error) { return error.code ?? error.name; } };`;
const MADE = `const made = name => process.env.NO_SUCH_NAME ?? name;`;
const DUAL = {
  "node_modules/dual/package.json": `{ "name": "dual", "exports": { "import": "./esm.mjs", "require": "./cjs.cjs" } }`,
  "node_modules/dual/esm.mjs": `export const kind = "esm";`,
  "node_modules/dual/cjs.cjs": `exports.kind = "cjs";`,
};
const RINGS = Array.from({ length: 16 }, (_, n) => `ring${n}`);

const PROGRAMS: Record<string, Files> = {
  "sixteen files that export everything of each other": {
    "main.mjs": `import * as all from "rings/ring3.mjs"; console.log(Object.entries(all).sort().join());`,
    ...Object.fromEntries(
      RINGS.map((name, n) => [
        `node_modules/rings/${name}.mjs`,
        RINGS.map(other => `export * from "./${other}.mjs";`).join("") + `export const ${name} = ${n};`,
      ]),
    ),
  },
  "a member of an enum counts on from a computed one": {
    "main.ts": `import { Kind, inner, Space } from "./kinds"; console.log(JSON.stringify([Kind, Kind.Next, inner(), Space]));`,
    "kinds.ts": `const BASE = 10;
      export enum Kind { Length = "text".length, Next, Twice = Next * 2, Last }
      export function inner() { enum Kind { X = BASE, Next } return Kind; }
      export namespace Space { export enum E { X = BASE + 1, Y, "a b", Z = Math.abs(1), W } }`,
  },
  "require.resolve in a package goes by the rules of require": {
    "main.mjs": `import "tool";`,
    "node_modules/tool/index.js": `const { basename } = require("path");
      const [own, other] = [require.resolve("./x"), require.resolve("dual")];
      console.log(basename(own), basename(other), require(own).kind, require(other).kind);
      import(require.resolve("./x")).then(async m => console.log(m.kind, (await import(other)).kind, (await import(own)).kind));`,
    "node_modules/tool/x.js": `exports.kind = "js";`,
    "node_modules/tool/x.mjs": `export const kind = "mjs";`,
    ...DUAL,
  },
  "a computed name has the conditions of its kind of request": {
    "main.mjs": `${CODE_OF}${MADE}
      for (const name of ["#x", "dual", "self/a"]) console.log(attempt(() => require(made(name)).kind), (await import(made(name))).kind);`,
    "package.json": `{"name":"self","exports":{"./a":"./a.mjs"},"imports":{"#x":{"import":"./a.mjs","require":"./b.cjs"}}}`,
    "a.mjs": `export const kind="a"`,
    "b.cjs": `exports.kind="b"`,
    ...DUAL,
  },
  "a slash at the end asks for a directory": {
    "main.cjs": `${CODE_OF}${MADE}
      for (const name of ["a", "a/", "a/.", "b", "b/", "c/"]) console.log(name, attempt(() => require("./all/" + made(name)).kind)); require("tool");`,
    "all/a.js": `exports.kind = "file";`,
    "all/a/index.js": `exports.kind = "index";`,
    "all/b/index.js": `exports.kind = "b";`,
    "all/c.js": `exports.kind = "c";`,
    "node_modules/tool/index.js": `${CODE_OF}${MADE}
      for (const name of ["a", "a/", "a/.", "b", "b/", "c/"]) console.log(name, attempt(() => require("./all/" + made(name)).kind));`,
    "node_modules/tool/all/a.js": `exports.kind = "file";`,
    "node_modules/tool/all/a/index.js": `exports.kind = "index";`,
    "node_modules/tool/all/b/index.js": `exports.kind = "b";`,
    "node_modules/tool/all/c.js": `exports.kind = "c";`,
  },
  "a computed name finds a Markdown file": {
    "main.mjs": `${MADE} console.log((await import("./d/"+made("a")+".md")).default)`,
    "d/a.md": `# x

|a|b|
|-|-|
|1|~~2~~|

- [x] www.example.com <b>c</b>
`,
  },
  "a deferred module runs when its namespace is first used": {
    "main.mjs": `import defer * as lazy from "./lazy.mjs"; import defer * as failing from "./failing.mjs"; import { use } from "tool";
      ${CODE_OF}
      console.log("main", lazy[Symbol.toStringTag], lazy.then, lazy === (await import.defer("./lazy.mjs")));
      console.log(lazy.count, lazy.add(), lazy.count, Object.keys(lazy));
      console.log(attempt(() => failing.a), attempt(() => "a" in failing), use());`,
    "lazy.mjs": `import "./script.cjs"; import "./slow.mjs"; console.log("lazy"); export let count = 0; export const add = () => ++count;`,
    "script.cjs": `console.log("script"); exports.a = 1;`,
    "slow.mjs": `await 0; console.log("slow");`,
    "failing.mjs": `console.log("failing"); export const a = 1; throw new RangeError();`,
    "node_modules/tool/index.js": `import defer * as inner from "./inner.js"; export const use = () => inner.a;`,
    "node_modules/tool/inner.js": `console.log("inner"); export const a = 2;`,
  },
  "only a package defers an import": {
    "main.mjs": `import { use } from "tool"; console.log("main"); console.log(use());`,
    "node_modules/tool/index.js": `import defer * as inner from "./inner.js"; export const use = () => inner.a;`,
    "node_modules/tool/inner.js": `console.log("inner"); export const a = 2;`,
  },
  "packages of CommonJS run before the ES modules that are imported ahead of them": {
    "main.mjs": `import { seen } from "first"; import "wrapped"; import { value } from "lifted"; console.log(seen, value);`,
    "node_modules/first/index.js": `export const seen = [process.env.SET_BY_PACKAGE, globalThis.setByPackage];`,
    "node_modules/wrapped/index.js": `process.env.SET_BY_PACKAGE = "set"; module.exports = 1;`,
    "node_modules/lifted/index.js": `"use strict"; globalThis.setByPackage = 1; exports.value = 2;`,
  },
  "so they do in a graph that is loaded later": {
    "main.mjs": `await import("lazy"); require("lazy2")`,
    "node_modules/lazy/index.js": `import "./a.js"; import "./b.cjs"; console.log("lazy")`,
    "node_modules/lazy/a.js": `console.log("a"); export {}`,
    "node_modules/lazy/b.cjs": `console.log("b"); module.exports=1`,
    "node_modules/lazy2/index.js": `import "./a.js"; import "./b.cjs"; console.log("lazy")`,
    "node_modules/lazy2/a.js": `import "./c.cjs"; console.log("a"); export {}`,
    "node_modules/lazy2/b.cjs": `console.log("b"); module.exports=1`,
    "node_modules/lazy2/c.cjs": `console.log("c"); module.exports=1`,
  },
  "a package that awaits does not hold up the next one": {
    "main.mjs": `import "a"; import "b"; console.log("main")`,
    "node_modules/a/index.js": `await new Promise(resolve => (globalThis.go = resolve)); console.log("a"); export {};`,
    "node_modules/b/index.js": `console.log("b"); globalThis.go(); export {}`,
  },
  "a later import sees what a package has put into a built-in module": {
    "main.mjs": `import { patch } from "patcher"; patch(require("fs")); await import("./app.mjs");`,
    "app.mjs": `import { hostname, arch } from "node:os"; import { readlinkSync } from "fs"; console.log(hostname(), arch(), readlinkSync("/"));`,
    "node_modules/patcher/index.js": `const os = require("os");
      os.hostname = () => "named";
      for (const key of ["arch"]) os[key] = () => "computed";
      exports.patch = fs => void (fs.readlinkSync = () => "given");`,
  },
  "a function that is imported from CommonJS is called without a receiver": {
    "main.mjs": `import f, { g } from "lib"; import * as all from "lib"; import { again, other } from "via"; import plain from "plain";
      console.log(f(), g(), f.g(), all.g(), again.g(), other.g(), plain.g(), typeof new g());`,
    "node_modules/via/index.js": `export * as again from "lib"; export { default as other } from "lib";`,
    "node_modules/plain/index.js": `exports.g = function () { return this === exports; };`,
    "node_modules/lib/index.js": `"use strict"; module.exports = function () { return typeof this; };
      module.exports.g = function () { return typeof this; };`,
  },
  "the namespace of a built-in module is no function": {
    "main.mjs": `import * as events from "node:events"; console.log(typeof events, typeof events.once);`,
  },
  "a listing has the modules that statements import": {
    "main.mjs": `import { readdirSync } from "node:fs"; import { b } from "./all/b.mjs"; ${MADE}
      console.log(readdirSync(import.meta.dir + "/all").sort(), require("./all/" + made("a") + ".json"), b);`,
    "all/a.json": `[1]`,
    "all/b.mjs": `export const b = 2;`,
  },
};

describe.concurrent.skipIf(!hasTier).each(Object.entries(PROGRAMS))("%s", (_, files) => {
  test.each(["parts", "closed,snapshot", "inference"])("without %p", async without => {
    const { expected, actual } = await buildAndRun(files, "--without", without);
    expect(actual).toEqual(expected);
  });
});

test.concurrent.skipIf(!hasTier)("no other file answers for one that the executable lacks", async () => {
  const { actual } = await buildAndRun({
    "main.cjs": `${CODE_OF} const hidden = name => JSON.parse(JSON.stringify(name));
      require("./table.json"), require("./tool/index.js"), require("dual");
      for (const name of ["./table", "./tool", "./tool/"]) console.log(attempt(() => require(hidden(name)).kind));
      import(hidden("dual")).then(m => console.log(m.kind), error => console.log(error.code));`,
    "table.json": `{ "kind": "data" }`,
    "table.js": `exports.kind = "code";`,
    "tool.js": `exports.kind = "file";`,
    "tool/index.js": `exports.kind = "index";`,
    ...DUAL,
  });
  expect(actual.stdout).toBe("MODULE_NOT_FOUND\nMODULE_NOT_FOUND\nindex\nERR_MODULE_NOT_FOUND\n");
});

describe.concurrent.skipIf(!hasTier)("a warning tells of", () => {
  test.each<[string, Files, string, ...string[]]>([
    [
      "a patch that races with an import",
      {
        "main.mjs": `import "patcher"; import "./app.mjs";`,
        "app.mjs": `import { hostname } from "node:os"; hostname();`,
        "node_modules/patcher/index.js": `require("os").hostname = () => "patched";`,
      },
      "may replace os.hostname, but an import by name will keep the original",
    ],
    [
      "the hook of a package",
      {
        "main.cjs": `require("hook");`,
        "node_modules/hook/index.js": `require.extensions[".conf"] = () => {};`,
      },
      '"node_modules/hook/index.js" hooks require()',
    ],
    [
      "a hook that wants the source",
      {
        "main.cjs": `const usual = require.extensions[".js"];
        require.extensions[".js"] = (module, path) => usual(Object.assign(module, { _compile() {} }), path);
        require("./a.js");`,
        "a.js": `exports.a = 1;`,
      },
      "module._compile is not called for",
    ],
    [
      "a partial listing that the program filters",
      {
        "main.mjs": `import { readdirSync } from "node:fs"; ${MADE}
        for (const name of readdirSync(import.meta.dir + "/all")) if (name.endsWith(".html")) console.log(name);
        require("./all/" + made("a") + ".json");`,
        "all/a.json": "[1]",
        "all/a.txt": "",
        "all/b.html": "",
      },
      'a listing of "all" will lack "b.html". Add',
    ],
    [
      "a deferred import in a bundle",
      PROGRAMS["only a package defers an import"],
      "will run at once",
      "--without",
      "linker",
    ],
    [
      "an await and a using in a bundle",
      {
        "main.mjs": `import "./a.mjs"; import "./b.mjs";`,
        "a.mjs": `await 0; console.log("a");`,
        "b.mjs": `using b = { [Symbol.dispose]() {} }; console.log("b");`,
      },
      '"b.mjs" will wait for the top-level await of "a.mjs"\nwarning: a "using" at the top level of "b.mjs"',
      "--without",
      "linker",
    ],
  ])("%s", async (_, files, warning, ...flags) => {
    const { built, actual } = await buildAndRun(files, ...flags);
    expect(built.stderr + actual.stderr).toContain(warning);
    expect(actual.exitCode).toBe(0);
  });
});

test.concurrent.skipIf(!hasTier)("the program's hooks get the files of the disk", async () => {
  const files = {
    "main.cjs": `${CODE_OF} const hidden = name => JSON.parse(JSON.stringify(name));
      require("./own.js");
      const usual = require.extensions[".js"];
      require.extensions[".conf"] = (module, path) => void (module.exports = require("fs").readFileSync(path, "utf8"));
      require.extensions[".js"] = (module, path) => {
        const compile = module._compile;
        module._compile = (text, name) => compile.call(module, text.replace("41", "42"), name);
        usual(module, path);
      };
      for (const name of ["a.conf", "b.js", "b.js"]) console.log(attempt(() => require(hidden(process.cwd() + "/disk/" + name))));`,
    "own.js": `exports.a = 1;`,
    "disk/a.conf": `one`,
    "disk/b.js": `console.log("runs"); module.exports = 41;`,
  };
  const { expected, actual } = await buildAndRun(files, "--allow-code-from-disk");
  expect(actual).toEqual(expected);
});

test.concurrent.skipIf(!hasTier)("many later graphs do not each repeat the calls of their CommonJS files", async () => {
  const each = (text: (n: number) => string) => Array.from({ length: 50 }, (_, n) => text(n)).join("\n");
  const files: Files = {
    "main.mjs": each(n => `await import("./later${n}.mjs");`),
    "first.mjs": `console.log(globalThis.isSet);`,
    "setter.cjs": `module.exports = globalThis.isSet = true;`,
    "all.mjs": `import "./first.mjs"; import "./setter.cjs";` + each(n => `import "./script${n}.cjs";`),
  };
  for (let n = 0; n < 50; n++) {
    files[`later${n}.mjs`] = `import "./all.mjs"; console.log(${n});`;
    files[`script${n}.cjs`] = `module.exports = process.env.NAME${n};`;
  }
  const { expected, actual } = await buildAndRun(files, "--without", "linker");
  expect(actual).toEqual(expected);
  using directory = tempDir("bun-static-requests", files);
  const entry = `${directory}/main.mjs`;
  const { outputs, metafile } = await Bun.build({ entrypoints: [entry], metafile: true });
  const { corrected } = new Order(await outputs[0].text(), metafile!, entry);
  expect([/require_script7\(/g, /require_setter\(/g].map(call => corrected.match(call)!.length)).toEqual([1, 51]);
});
