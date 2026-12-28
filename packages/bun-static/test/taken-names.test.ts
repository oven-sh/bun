// A program may use any name that the bundler's helpers or the loader have. Each has to print what it prints in Bun.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { emulateLoader } from "../src/loader";
import { Exchange } from "../src/modules/names";
import { loaderDeclarations } from "../src/modules/output";
import { Origins } from "../src/origins";
import { parse } from "../src/parse";
import { boundNames, children, type Node } from "../src/scope";
import { hasTier } from "./tier";

async function spawn(cwd: string, ...cmd: string[]) {
  await using proc = Bun.spawn(cmd, { cwd, env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
const PACKAGES = {
  "node_modules/script/index.js": `module.exports = { __esModule: true, default: 1, self: (function () { return typeof this; })() };`,
  "node_modules/child/index.js": "module.exports = [typeof module.parent, module.paths.length > 0];",
  "node_modules/imported/index.js": "export let z = [1], a = [2];",
  "node_modules/required/index.js": "export let list = [3];",
  "node_modules/thrower/index.js": `if (!globalThis.$threw) throw (globalThis.$threw = "once"); module.exports = "again";`,
  "node_modules/zone/index.js":
    "try { console.log(typeof $late); } catch ($e) { console.log($e.name); } export const $late = [1];",
};
/** The first file is the entry. */
function agrees(name: string, files: Record<string, string>, ...flags: string[]) {
  test.concurrent(
    [name, ...flags].join(" "),
    async () => {
      using directory = tempDir("static-names", { ...files, ...PACKAGES });
      const [cwd, entry] = [String(directory), Object.keys(files)[0]];
      const built = await spawn(cwd, bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", "program", ...flags);
      expect(built).toMatchObject({ stderr: "", exitCode: 0 });
      const expected = await spawn(cwd, bunExe(), entry);
      expect(expected).toMatchObject({ stdout: expect.stringMatching(/./), stderr: "", exitCode: 0 });
      expect(await spawn(cwd, ...(isASAN ? ["setarch", "-R"] : []), "./program")).toEqual(expected);
    },
    600_000,
  );
}

const declaredIn = (n: Node): string[] =>
  [n.id, n.param, ...(n.params ?? [])]
    .flatMap(p => (p ? boundNames(p).map(id => id.name) : []))
    .concat(children(n).flatMap(declaredIn));
const OF_RUNTIME = [
  ...new Set(declaredIn(parse(readFileSync(join(import.meta.dir, "../../../src/runtime.js"), "utf8")))),
];
/** This needs each helper that is replaced or edited. */
const LOADS = `
  console.log(require("script"), require("child"), require("required")[Symbol.toStringTag]);
  console.log(Object.getOwnPropertyDescriptor(require("required"), "list").value);
  for (const $n of [0, 1]) try { console.log(require("thrower")); } catch ($e) { console.log($e); }
  (async () => {
    for (const $all of [await import("script"), await import("imported"), await import("thrower"), await import("zone")])
      console.log(Object.entries($all), $all[Symbol.toStringTag]);
  })();`;
/** The ways to make the bundler give its own variables other names. */
const waysToTake = (names: string[]) =>
  Object.entries({
    "beside an eval": `function $f($text) { var ${names}; return eval($text); } $f(process.argv.length);`,
    "as globals": `console.log(new Set([${names.map(name => `typeof ${name}`)}]));`,
    "in a with": `function $f($o) { var ${names}; with ($o) return [${names}].join(); } console.log($f({ ${names.map((name, n) => `${name}: ${n}`)} }));`,
  });

test.each([
  ["(cb, mod) => () => (mod ||", "(cb, mod) => () => (mod ??"],
  ["get: all[name]", "get: () => all[name]()"],
  ["__defProp({}, ", "__defProp(Object(), "],
  ["__toESMCache_esm", "__otherCache"],
  ["__commonJS", "__otherWrapper"],
])("a bundler that no longer prints %s fails the build", async (old, by) => {
  using directory = tempDir("static-names", {
    "main.mjs": `import a from "script"; console.log(a, require("required"));`,
    ...PACKAGES,
  });
  const entry = join(String(directory), "main.mjs");
  const { outputs, metafile } = await Bun.build({ entrypoints: [entry], target: "bun", metafile: true });
  const printed = await outputs[0].text();
  function load(source: string) {
    const origins = new Origins(source, { sources: [], sourcesContent: [], mappings: "" });
    return emulateLoader({ source, origins, metafile, workers: [], assets: [] }, entry, false);
  }
  expect(load(printed)).toContain("__aboveExports");
  expect(() => load(printed.replaceAll(old, by))).toThrow("unknown helper of the bundler");
});

test("a name cannot be exchanged with two others", () => {
  for (const pairs of ["a b,a c", "a b,b c", "a c,b c"])
    expect(() => new Exchange(pairs.split(",").map(pair => pair.split(" ")))).toThrow("cannot exchange");
});

describe.skipIf(!hasTier)("the names", () => {
  agrees("of the parameter of __commonJS", {
    "main.cjs": `console.log("ran", module.parent); function f(s) { var mod = eval(s); } f("1");`,
  });
  for (const [way, text] of waysToTake(OF_RUNTIME.filter(name => !name.startsWith("__"))))
    agrees(`of the helpers' variables ${way}`, { "main.cjs": text + LOADS }, "--without", "linker");

  const ADDED = "__aboveExports __thisModule __thisModule0 __entry0 __entry1 __unused0 __unused1".split(" ");
  for (const [way, text] of waysToTake(OF_RUNTIME.filter(name => name.startsWith("__")).concat(ADDED)))
    agrees(`of the helpers ${way}`, { "main.cjs": text + LOADS }, "--without", "linker");
  agrees(
    "of a wrapper that the bundle lacks",
    { "main.mjs": `var __commonJS = [1]; try { console.log(require("script"), __commonJS); } catch {}` },
    "--without",
    "linker",
  );
  agrees(
    "of a helper that a package takes from another file",
    {
      "main.cjs": `import("built").then(all => console.log(all.default));`,
      "node_modules/built/index.js": `const { __toESM } = require("./runtime.js"); module.exports = [__toESM(require("script"), 1), __toESM()];`,
      "node_modules/built/runtime.js": "exports.__toESM = (mod, ...rest) => rest;",
    },
    "--without",
    "linker",
  );
  agrees("of the functions for a computed require", {
    "main.cjs": `console.log(require("computed"));`,
    "node_modules/computed/index.js": `module.exports = [1].map(__requireOwn => require("./" + __requireOwn + ".js") + typeof __keyOf);`,
    "node_modules/computed/1.js": "module.exports = 1;",
  });

  agrees(
    "of files that are not ASCII",
    {
      "入口.cjs": `try { console.log(require("./古い.cjs").self); } catch {}
        import("./新しい.mjs").then(() => import("./古い.cjs")).then(all => console.log(Object.keys(all)));`,
      "古い.cjs": PACKAGES["node_modules/script/index.js"],
      "新しい.mjs": `import { self } from "./é.cjs"; import { f } from "./è.cjs"; console.log(self, f());`,
      "é.cjs": "exports.self = (function () { return typeof this; })();",
      "è.cjs": `"use strict"; module.exports = Object({ f() { return typeof this; } });`,
    },
    "--without",
    "linker",
  );

  agrees(
    "in a line of a template that looks like a comment",
    {
      "main.cjs": 'console.log(`\n// ${require("./é.cjs")}`);',
      "é.cjs": "module.exports = module.parent === require.main;",
    },
    "--without",
    "linker",
  );
  agrees(
    "after an escape in the text of an eval",
    {
      "main.cjs": String.raw`with ({ __toESM: 1, __thisModule: 2, __esm: () => 3 })
      console.log(eval("0;\t__toESM"), eval("0;\xa0__thisModule"), eval("0;\u2028__toESM"), __esm()); ${LOADS}`,
    },
    "--without",
    "linker",
  );
  agrees(
    "that the functions for module objects give way to",
    {
      "main.mjs": `import "./other.cjs"; export const __adopt = [1]; console.log(__adopt, typeof __adoptOfLoader);`,
      "other.cjs": `console.log(require("child"), module.children.length);`,
    },
    "--without",
    "linker",
  );

  for (const [way, text] of waysToTake([...loaderDeclarations().keys(), "__thisModule"]))
    agrees(`of the loader ${way}`, { "main.cjs": text + LOADS }, "--without", "bundler");
  agrees(
    "of the loader around its calls",
    {
      "main.mjs": `import "./other.cjs";`,
      "other.cjs": `let __thisModule = [1]; ((${[...loaderDeclarations().keys()]}) => { ${LOADS} })(); console.log(__thisModule);`,
    },
    "--without",
    "bundler",
  );
  agrees(
    "of the loader, assigned without a declaration",
    { "main.cjs": `__modules = [1]; ${LOADS} console.log(__modules);` },
    "--without",
    "bundler",
  );

  agrees(
    "that several files have",
    {
      "main.mjs": `import a from "./a/index.mjs"; import b from "./b/index.mjs";
          const { default: c } = await import("./c/index.mjs");
          console.log(a(), b(), c(), "__dirname2 __assign2", typeof __esm);
          await import("zone");`,
      ...Object.fromEntries(
        ["a", "b", "c"].flatMap(name => [
          [
            `${name}/index.mjs`,
            `import { __assign } from "./helpers.cjs"; export default () => [__dirname.at(-1), __filename.slice(-11), __assign()];`,
          ],
          [`${name}/helpers.cjs`, `module.exports = { __assign: () => "${name}" };`],
        ]),
      ),
    },
    "--without",
    "bundler",
  );

  agrees("of helpers in the text of an eval", {
    "main.cjs": `require("bundled"); ${LOADS}`,
    "node_modules/bundled/index.js": `var __commonJS = 1, __toESM = () => {}, __export = 2, __export_ = 3;
      for (const text of ["__commonJS++", "__toESM.name", "__export + __export_"]) console.log(eval(text + " ".repeat(process.argv.length)));
      module.exports = (__require => console.log(eval("__" + "require".padEnd(process.argv.length)), __commonJS))(4);`,
  });
  agrees("of helpers that an eval declares", {
    "main.cjs": `function f() { eval("var __esm = 1; var init_x = 2"); return __esm + init_x; } console.log(f());`,
  });

  agrees(
    "of the globals that added code uses",
    { "main.mjs": `class Math {} class ReferenceError {} console.log(Math, ReferenceError); ${LOADS}` },
    "--without",
    "linker",
  );

  agrees("of a wrapper, for a function that runs twice", {
    "main.mjs": `const __esm = f => [f(), f()];
      const [A, B] = __esm(() => class { #own; static has = x => #own in x; });
      console.log(process.argv.length, A.has(new A()), A.has(new B()));`,
  });

  agrees("of the loader in the text of an eval", {
    "main.cjs": `function f(__addModule, text) { return eval(text); } console.log(f(1, "__add" + "Module".padEnd(process.argv.length)));`,
  });

  agrees("__dirname and __filename in two modules", {
    "main.ts": `import { paths } from "./a/a.ts"; console.log(paths(), __dirname, __filename, String(paths));`,
    "a/a.ts": "export const paths = () => [__dirname, __filename];",
  });
  agrees(
    "__dirname and __filename in each kind of file",
    {
      "main.mjs": `import { a } from "./a/a.mjs"; import { b } from "./b/b.cjs"; import c from "./c/c.cjs";
        const { d } = await import("./é/d.mjs"), __dirname2 = [1];
        console.log(JSON.stringify([a(), b(), c(), d(), __dirname, __dirname2, __filename]));`,
      "a/a.mjs": `__filename += "!";
        export const a = () => [{ __dirname }, { __filename: 1 }.__filename, __filename, (__dirname => __dirname)(2)];`,
      "b/b.cjs": `"use strict"; exports.b = () => [__dirname, __filename];`,
      "c/c.cjs": "module.exports = () => [__dirname, __filename];",
      "é/d.mjs": "const directory = () => __dirname; export function d() { return [directory(), __filename]; }",
    },
    "--without",
    "linker",
  );
  agrees(
    "__dirname and __filename in evaluated text",
    {
      "main.mjs": `import "./a/a.mjs"; import "./b/b.mjs"; import "./c/c.mjs"; console.log(__dirname, __filename);`,
      "a/a.mjs": `__dirname += "/sub"; console.log(eval("__dirname"));`,
      "b/b.mjs": `eval("__dirname = 1"); console.log(__dirname);`,
      "c/c.mjs": `function f() { return { __dirname: __dirname, __filename }; }
        console.log(new Function("__dirname", "__filename", "return (" + f + ")()")(2, 3));`,
    },
    "--without",
    "linker",
  );
  agrees("__dirname in a first file that starts with a comment", {
    "main.mjs": `import { f } from "./a/a.mjs"; console.log(f(), __dirname);`,
    "a/a.mjs": "/*! license */\nexport const f = () => __dirname;",
  });

  agrees(
    "of a file in a line of a template",
    {
      "main.mjs": `import "./a.mjs"; console.log(require("./a.mjs").text());`,
      "a.mjs":
        'import "./b.mjs"; import n from "./c.cjs"; export const text = () => n; console.log(`\n// main.mjs\n${n}`);',
      "b.mjs": `console.log("b");`,
      "c.cjs": `console.log("c"); module.exports = 1;`,
    },
    "--without",
    "linker",
  );
  for (const start of ["", "#!/usr/bin/env bun\n"])
    agrees(`of a first file that starts with a comment${start && ", after a hashbang"}`, {
      "main.mjs": start + `import { seen } from "./a.mjs"; import { x } from "polyfill"; console.log(x, seen);`,
      "a.mjs": "/*! license */\nexport const seen = globalThis.added;",
      "node_modules/polyfill/index.js": `"use strict"; globalThis.added = 5; exports.x = 1;`,
    });
});
