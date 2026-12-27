// What test/fuzzers/modules has found. Each program has to print what it prints in Bun.

import { describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasInCode } from "../src/skim";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

async function spawn(cwd: string, ...cmd: string[]) {
  await using proc = Bun.spawn(cmd, { cwd, env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
/** The first file is the entry. */
function agrees(name: string, files: Record<string, string>, ...flags: string[]) {
  test.concurrent(
    [name, ...flags].join(" "),
    async () => {
      using directory = tempDir("static-found", files);
      const [cwd, entry] = [String(directory), Object.keys(files)[0]];
      const built = await spawn(
        cwd,
        bunExe(),
        join(import.meta.dir, "../cli.ts"),
        entry,
        "-o",
        "program",
        // A build that checks evaluates no declarations.
        ...(flags.includes("--sealed") ? [] : ["--check"]),
        ...flags,
      );
      expect(built).toMatchObject({ stderr: "", exitCode: 0 });
      const { stdout } = await spawn(cwd, bunExe(), entry);
      expect(await spawn(cwd, ...(isASAN ? ["setarch", "-R"] : []), "./program")).toEqual({
        stdout,
        stderr: "",
        exitCode: 0,
      });
    },
    600_000,
  );
}
const found = (name: string) => ({ [name]: readFileSync(join(import.meta.dir, "found/modules", name), "utf8") });
const [OPEN, PARTS] = [
  ["--without", "closed"],
  ["--without", "inference"],
];
const ATTEMPT = "function attempt(f) { try { console.log(f()); } catch (error) { console.log(error.name); } }";

describe.skipIf(!hasTier)("found by the corpus of AOT", () => {
  test("packages that Bun replaces, without node_modules", async () => {
    // The temporary directory of the tests has one.
    const cwd = mkdtempSync("/tmp/static-found-");
    using _ = { [Symbol.dispose]: () => rmSync(cwd, { recursive: true }) };
    await Bun.write(join(cwd, "a.mjs"), 'import "./b.cjs"; console.log(typeof (await import("abort-controller")));');
    await Bun.write(join(cwd, "b.cjs"), 'console.log(typeof require("node-fetch"), require.resolve("node-fetch"));');
    await spawn(cwd, bunExe(), join(import.meta.dir, "../cli.ts"), "a.mjs", "-o", "program", ...PARTS);
    expect(await spawn(cwd, ...(isASAN ? ["setarch", "-R"] : []), "./program")).toEqual({
      stdout: "function node-fetch\nobject\n",
      stderr: "",
      exitCode: 0,
    });
  }, 600_000);
  agrees("data files with only a line break", {
    "main.cjs": 'console.log(require("./a.yaml"), require("./b.json5"), require("./c.yaml"));',
    "a.yaml": "\n",
    "b.json5": " \r\n",
    "c.yaml": "#\n",
  });
  for (const flags of [[], ["--without", "linker"]])
    agrees(
      "blank data in a package of modules",
      {
        "main.js": `import bundle from "./bundle.txt"; import a from "./a.toml"; import * as b from "./b.yml";
          import all from "settings"; import code from "./code.txt";
          console.log(JSON.stringify([bundle, a, a.port, b, code, await all()]));`,
        "bundle.txt": "\n// a.toml\nvar a_default = undefined;\n\n// code.txt\nmodule.exports = undefined;\n",
        "code.txt": "module.exports = undefined;\n",
        "package.json": '{ "type": "module" }',
        "a.toml": "",
        "b.yml": "\n",
        "node_modules/settings/package.json": '{ "type": "module" }',
        "node_modules/settings/index.js": `import c from "./c.yaml"; import text from "./c.yaml" with { type: "text" };
          export default async () => [c, text, (await import("./d.jsonc")).default, (await import("./late.js")).e];`,
        "node_modules/settings/late.js": 'export { default as e } from "./e.conf" with { type: "toml" };',
        "node_modules/settings/c.yaml": "\n",
        "node_modules/settings/d.jsonc": "",
        "node_modules/settings/e.conf": "",
      },
      ...flags,
    );
  agrees(
    "blank data that is asked for as text or as a file",
    {
      "main.js":
        'import a from "./a.yaml" with { type: "text" }; import b from "./b.xml" with { type: "file" }; console.log([a], typeof b);',
      "a.yaml": "\n",
      "b.xml": "",
    },
    "--without",
    "linker",
  );
  const HIDDEN = `async function load() {
      console.log((await eval('import("modern")')).default, (await (0, eval)(\`import('./a.mjs')\`)).default)
      await new Function("return import(\\"./b.mjs\\");")().then(b => console.log(b.default))
      Function(
        'return import("./c.mjs")'
      ).call().then(c => console.log(c.default))
    }
    if (process.argv[9]) eval('import("./broken.mjs")'), eval('import("missing")');
    load();`;
  for (const home of ["", "node_modules/old/"])
    agrees(`an import in a constant text of ${home}index.cjs`, {
      "main.cjs": `require("${home ? "old" : "."}/index.cjs");`,
      [home + "index.cjs"]: HIDDEN,
      ...Object.fromEntries([..."abc"].map(name => [`${home}${name}.mjs`, `export default "${name}";`])),
      [home + "broken.mjs"]: "export default = ;",
      "node_modules/modern/package.json": '{ "exports": { "import": "./index.mjs" } }',
      "node_modules/modern/index.mjs": "export default 1;",
    });
});

describe.skipIf(!hasTier)("a computed name without an extension", () => {
  const files = (directory: string) => ({
    [`${directory}/load.js`]: `exports.required = name => require("./forms/" + name);
      exports.imported = name => import("./forms/" + name);`,
    ...Object.fromEntries(
      ["a.js", "a.mjs", "b.js", "b.cjs", "c/index.js", "c/index.mjs", "d.mjs"].map(name => [
        `${directory}/forms/${name}`,
        `${name.endsWith(".mjs") ? "export const " : "exports."}file = "${name}";`,
      ]),
    ),
  });
  const main = (from: string) => `import load from "${from}/load.js";
    for (const name of ["a", "b", "c", "d"]) console.log(load.required(name).file, (await load.imported(name)).file);`;
  agrees("that a package resolves first", {
    "main.mjs": main("dual"),
    ...files("node_modules/dual"),
    "node_modules/dual/load.js": `exports.required = name => require(require.resolve("./forms/" + name));
      exports.imported = name => import(require.resolve("./forms/" + name));`,
  });
  for (const flags of [[], PARTS]) {
    agrees("in the program", { "main.mjs": main("./own"), ...files("own") }, ...flags);
    agrees("in a package", { "main.mjs": main("dual"), ...files("node_modules/dual") }, ...flags);
  }
});

describe.skipIf(!hasTier)("the paths of a file that only an eval spells", () => {
  const asks = `${ATTEMPT} attempt(() => eval("__dirname")); attempt(() => eval('__filename + "!"'));`;
  const packages = {
    "node_modules/a/index.js": `${asks} exports.a = 1;`,
    "node_modules/b/index.js": `"use strict"; ${asks} module.exports = 2;`,
    "node_modules/c/index.js": `${asks} export const module = 3;`,
  };
  const imports = `import "a"; import "b"; import "c";`;
  agrees("not in a package of modules", {
    "main.js": 'console.log(eval("typeof __dirname"), "require");',
    "package.json": '{ "type": "module" }',
  });
  agrees("a package does not take itself for the entry", {
    "main.mjs": 'import tool from "tool"; console.log(tool);',
    "node_modules/tool/index.js":
      'try { if (require.main === require.cache[eval("__filename")]) console.log("main"); } catch {} module.exports = 1;',
  });
  for (const flags of [[], PARTS, ["--sealed"]]) {
    agrees("in the entry", { "main.cjs": `${asks} exports.a = 1;` }, ...flags);
    agrees("in packages", { "main.mjs": imports, ...packages }, ...flags);
    agrees(
      "with the linker",
      { "main.mjs": `import "./own.cjs"; ${imports}`, "own.cjs": `${asks} exports.a = 1;`, ...packages },
      ...flags,
    );
  }
});

describe.skipIf(!hasTier)("found by the tests of Bun", () => {
  for (const flags of [[], PARTS, ["--sealed"]])
    agrees(
      "syncBuiltinESMExports",
      {
        "main.mjs": `import fs, { existsSync } from "node:fs";
          import * as namespace from "node:fs";
          import { cwd } from "node:process";
          import { syncBuiltinESMExports } from "node:module";
          const show = () => console.log(existsSync("/"), namespace.existsSync("/"), cwd() === "replaced");
          const original = fs.existsSync;
          fs.existsSync = process.cwd = () => "replaced";
          show(), syncBuiltinESMExports(), show();
          fs.existsSync = original;
          show(), syncBuiltinESMExports(), show();`,
      },
      ...flags,
    );
  for (const flags of [[], PARTS, ["--sealed"]]) {
    agrees(
      "a built-in module that is changed before anything imports it",
      {
        "main.cjs": `const os = require("os");
          os.hostname = os.release = () => "first";
          require("node:fs").existsSync = () => "replaced";
          Object.defineProperty(os, "homedir", { value: () => "defined" });
          require("./app.mjs").show();
          os.hostname = os.release = () => "second";
          import("./later.mjs");`,
        "app.mjs": `import { hostname, homedir, EOL } from "node:os";
          import * as fs from "fs";
          export const show = () => console.log(hostname(), homedir(), EOL.length, fs.existsSync("/"), typeof fs.rm);`,
        "later.mjs": `import { hostname } from "os";
          import { release } from "./barrel.mjs";
          console.log(hostname(), release());`,
        "barrel.mjs": `export * from "node:os";`,
      },
      ...flags,
    );
    agrees(
      "a replaced member of a built-in module that reads this",
      {
        "main.cjs": `require("path").join = function (...parts) { return parts.join(this.sep); };
          require("./app.mjs");`,
        "app.mjs": `import * as path from "path"; console.log(path.join("a", "b"));`,
      },
      ...flags,
    );
    agrees(
      "a built-in module that is changed once it has been imported",
      {
        "main.mjs": `import "node:path";
          import "./early.cjs";
          await import("./app.mjs");`,
        "early.cjs": `require("path").sep = "!";`,
        "app.mjs": `import { hostname } from "node:os";
          import { sep } from "node:path";
          import "./late.cjs";
          console.log(hostname() === "!", sep);`,
        "late.cjs": `require("os").hostname = () => "!";`,
      },
      ...flags,
    );
  }
  agrees("an accessor that takes the place of a host API's data at run time", {
    "main.cjs": `const http = require("node:http");
      const size = process.argv.length;
      Object.defineProperty(http, "maxHeaderSize", { get: () => size });
      Object.defineProperty(http.ServerResponse.prototype, "headersSent", { get: () => size });
      console.log(http.maxHeaderSize, http.ServerResponse.prototype.headersSent);`,
  });
  for (const flags of [[], ["--sealed"]])
    agrees(
      "an import that is first read behind a store, or on a full stack",
      {
        "main.mjs": `import { syncBuiltinESMExports as sync } from "node:module";
        import { accessSync } from "node:fs";
        import path, { join, normalize, relative } from "node:path";
        import vm, { isContext } from "node:vm";
        const replace = (o, key) => (o[key] = replace);
        replace(path, "join"), replace(path, "relative"), replace(vm, "isContext");
        console.log(join === replace, isContext === replace);
        sync();
        replace(path, "normalize");
        console.log(join === replace, relative === replace, normalize === replace);
        const fill = () => { try { return fill(); } catch { return typeof accessSync; } };
        console.log(fill(), typeof accessSync);`,
      },
      ...flags,
    );
  for (const flags of [[], PARTS]) {
    agrees(
      "typeof module beside an import",
      {
        "main.js": `import { sep } from "node:path";
          if (typeof module === "object" && module.exports) module.exports = { sep };
          console.log(typeof module, typeof exports, sep);`,
      },
      ...flags,
    );
    agrees(
      "import source",
      {
        "main.mjs": `import source empty from "./empty.wasm";
          import source inline from "data:application/wasm;base64,AGFzbQEAAAA=";
          console.log(empty instanceof WebAssembly.Module, inline instanceof WebAssembly.Module);
          console.log(empty === (await import.source("./empty.wasm")));
          await import.source(process.cwd() + "/missing.wasm").catch(error => console.log(error.code));`,
        "empty.wasm": "\0asm\x01\0\0\0",
      },
      ...flags,
    );
    agrees(
      "import source below its use",
      {
        "main.mjs": `console.log(typeof empty, require("./required.mjs").default, (await import("./later.mjs")).default);
          import source empty from "./empty.wasm";`,
        "required.mjs": `export default typeof empty; import source empty from "./empty.wasm";`,
        "later.mjs": `export default typeof empty; import source empty from "./empty.wasm";`,
        "empty.wasm": "\0asm\x01\0\0\0",
      },
      ...flags,
    );
    agrees(
      "import source is not undefined around a cycle",
      {
        "main.mjs": `import source above from "./empty.wasm";
          import "./other.mjs";
          import source below from "./empty.wasm";
          export { above, below };`,
        "other.mjs": `import { above, below } from "./main.mjs";
          console.log(typeof above);
          try { console.log(below === above); } catch (error) { console.log(error instanceof ReferenceError); }`,
        "empty.wasm": "\0asm\x01\0\0\0",
      },
      ...flags,
    );
    agrees(
      "import source by the path of an imported file",
      {
        "main.mjs": `import path from "./an empty.wasm";
          import source empty from "./an empty.wasm";
          const { process, Buffer, WebAssembly } = globalThis;
          console.log(empty instanceof WebAssembly.Module, typeof process, typeof Buffer);
          for (const name of [path, { toString: () => path }, Bun.pathToFileURL(path)])
            console.log(empty === (await import.source(name)));`,
        "an empty.wasm": "\0asm\x01\0\0\0",
      },
      ...flags,
    );
  }
  test.concurrent.each([
    "`./ops/${name}.wasm`",
    `"./ops/" + name + ".wasm"`,
    `new URL("./ops/empty.wasm", import.meta.url)`,
  ])(
    "import source of %s finds an asset",
    async path => {
      using directory = tempDir("static-found", {
        "main.mjs": `const name = process.argv[2]; console.log((await import.source(${path})) instanceof WebAssembly.Module);`,
        "ops/empty.wasm": "\0asm\x01\0\0\0",
      });
      const cwd = String(directory);
      const build = [bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "program"];
      expect(await spawn(cwd, ...build, "--asset", "ops")).toMatchObject({ stderr: "", exitCode: 0 });
      expect(await spawn(cwd, ...(isASAN ? ["setarch", "-R"] : []), "./program", "empty")).toEqual({
        stdout: "true\n",
        stderr: "",
        exitCode: 0,
      });
    },
    600_000,
  );
  agrees("import source of a computed path that is missing", {
    "main.mjs": `console.log(await import.source("./ops/" + process.argv[2]).catch(() => "fallback"));`,
  });
  agrees("the build runs no getter of an error", {
    "main.mjs": `class Invalid extends Error { issues = []; get message() { return (this.text ??= this.issues.join()); } }
      const kept = new Invalid(), db = { prepare: key => new Proxy({}, {})[key] };
      kept.issues.push(process.argv.length);
      console.log(kept.message, db.prepare("x"), kept[process.argv[7]], kept.stack.split("\\n")[0]);`,
  });
  agrees("typeof module beside what is no import", {
    "main.cjs": `console.log(Object.keys(require("./typed.ts")), Object.keys(require("./quoted.ts")));`,
    "typed.ts": `import { Stats } from "node:fs";
      class A { @(() => {}) m(stats: Stats) {} }
      if (typeof module !== "undefined") module.exports = { A };`,
    "quoted.ts": `class A { @(() => {}) m() {} }
      const text = \`
      import x from "y";\`;
      if (typeof module === "object") module.exports = { A, text };`,
  });
  agrees(
    "a variable named __later",
    { "main.mjs": "(__later => console.log(__later.push(1)))([process.pid]);" },
    ...PARTS,
  );
  agrees("XML that is empty or is not UTF-8", {
    "main.cjs": `import("./empty.xml").then(async empty => console.log(JSON.stringify([empty.default, (await import("./latin.xml")).default])));`,
    "empty.xml": "",
    "latin.xml": Buffer.from('<?xml version="1.0" encoding="ISO-8859-1"?><a>\xe9</a>', "latin1") as never,
  });
  agrees("names are resolved from other directories", {
    "main.cjs": `${ATTEMPT}
      const { createRequire } = require("node:module"), { relative } = require("node:path");
      require("./other.cjs");
      const directory = [process.cwd(), "elsewhere"].join("/"), there = createRequire(directory + "/index.js");
      attempt(() => there("./data"));
      attempt(() => relative(".", there.resolve("./data")));
      attempt(() => relative(".", there.resolve("found")));
      attempt(() => relative(".", require.resolve("./data", { paths: [directory] })));
      attempt(() => require.resolve("found", { paths: directory }));
      attempt(() => require.resolve("node:missing"));
      attempt(() => require.resolve("./other.cjs", { paths: null }).endsWith("other.cjs"));
      require.cache["./missing.cjs"] = { exports: 1 };
      attempt(() => require("./missing.cjs"));`,
    "other.cjs": "",
    "elsewhere/data.json": "[1]",
    "elsewhere/node_modules/found/index.js": "",
  });
});

describe.skipIf(!hasTier)("found in modules and scopes", () => {
  for (const [entry, text] of [
    ["main.cjs", 'console.log(require("built"));'],
    ["main.mjs", 'import built from "built"; console.log(built);'],
  ])
    agrees(`a package of ${entry} has a __toESM of its own`, {
      [entry]: text,
      "node_modules/built/index.js": `var __toESM = (mod, isNodeMode) => (isNodeMode || !mod.__esModule ? { default: mod } : mod);
        module.exports = [__toESM(require("marked"), 1).default, __toESM(require("marked")).default];`,
      "node_modules/marked/index.js": 'exports.__esModule = true; exports.default = "inner";',
    });
  agrees(
    "this makes a script of a file that is linked",
    {
      "main.mjs": 'import "./a.js"; import "./b.js"; console.log(require("old"), require("./a.js"));',
      "a.js": "(function (root) { root.a = 1; })(this);",
      "b.js": "console.log(new (class { self = typeof this })().self, (function () { return typeof this; })());",
      "node_modules/old/index.js": "(function () { this.old = 2; }).call(this);",
    },
    "--without",
    "bundler",
  );
  for (const code of [
    'globalThis.f = () => 1; console.log(vm.runInThisContext("f()"));',
    'globalThis.n = 2; console.log(vm.compileFunction("return n")());',
    'new vm.Script("var declared = 3").runInThisContext(); console.log(globalThis.declared);',
  ])
    agrees(`a script shares the global variables: ${code}`, { "main.mjs": `import vm from "node:vm"; ${code}` });
  agrees(
    "a script without exports runs once if it is required and then imported",
    {
      "main.cjs": 'require("./setup.cjs"); import("./setup.cjs").then(() => console.log("imported"));',
      "setup.cjs": 'console.log("runs");',
      "package.json": "{}",
    },
    "--without",
    "bundler",
  );
  let finalizers = "if (n === 99) throw 0;";
  for (let depth = 0; depth < 30; depth++)
    finalizers = `for (const k of [1, 2]) { try { if (n === ${depth}) return [n]; if (n % 2) break; } finally { steps++; ${finalizers} } break; }`;
  for (const flags of [[], OPEN, PARTS]) {
    agrees("scopes", found("scopes.cjs"), ...flags);
    agrees(
      "with makes a script of a file that is bundled",
      {
        "main.js": `import "./other.js"; console.log("main");`,
        "other.js": `function f(o) { with (o) return [a, typeof this]; } console.log(f({ a: process.argv.length }));`,
      },
      ...flags,
    );
    agrees(
      "with makes a script of a file in node_modules",
      {
        "main.js": `import "lib"; console.log("main");`,
        "node_modules/lib/package.json": `{ "name": "lib" }`,
        "node_modules/lib/index.js": `function f(o) { with (o) return [a, typeof this]; } console.log(f({ a: process.argv.length }));`,
      },
      ...flags,
    );
    agrees(
      "with makes a script of a file in a package of modules",
      {
        "main.js": `function f(o) { with (o) return [a, typeof this]; } console.log(f({ a: process.argv.length }));`,
        "package.json": `{ "type": "module" }`,
      },
      ...flags,
    );
    agrees(
      "nested finalizers",
      {
        "main.mjs": `let steps = 0; function f(n) { ${finalizers} } for (const n of [0, 9, 40]) console.log(f(n + process.argv.length), steps);`,
      },
      ...flags,
    );
  }
  test("a pattern as the default export is skipped", () => {
    expect(hasInCode("export default /'/;\nmark;", /mark/g)).toBe(true);
  });
  for (const flags of [[], OPEN]) {
    for (const name of ["DisposableStack", "AsyncDisposableStack"])
      agrees(
        `a top-level ${name}`,
        {
          "main.mjs": `
            const stack = new ${name}();
            stack.defer(() => console.log("disposed"));
            console.log(process.argv.length, stack.disposed);
            stack.dispose ? stack.dispose() : stack.disposeAsync();`,
        },
        ...flags,
      );
    agrees(
      "a top-level JSON.rawJSON",
      {
        "main.mjs": `
          const limit = JSON.rawJSON("18446744073709551615");
          console.log(process.argv.length, JSON.stringify({ limit }));`,
      },
      ...flags,
    );
  }
  agrees("the prelude's names at the top level", {
    "main.mjs": `import { join } from "path"; const __module = [1]; function __outside() {} function* g() { yield 1; }
      const all = [...g()]; console.log(__module, join("a"), all, __outside.name);`,
  });
  agrees("another name for Symbol", {
    "main.mjs": `const S = Symbol; console.log("a".match({ [S.match]: () => process.argv.length }));`,
  });
  agrees("a sum of 15000 terms", {
    "main.mjs": `const f = x => x${' + "a" + x'.repeat(7500)}; console.log(f(process.argv.length).length);`,
  });
  agrees(
    "a store of the first value to an object of another module",
    {
      "main.mjs": `setTimeout(() => { const { state, bytes, change } = require("./a.mjs"); change(); require("./b.mjs"), require("./c.mjs"); console.log(state.n, bytes[0]); }); export {};`,
      "a.mjs": `export const state = { n: 1 }, bytes = new Uint8Array([1]); export function change() { state.n = bytes[0] = 2; }`,
      "b.mjs": `import { state } from "./a.mjs"; state.n = 1; export {};`,
      "c.mjs": `import { bytes } from "./a.mjs"; bytes[0] = 1; export {};`,
    },
    "--sealed",
    "--without",
    "linker",
  );
  agrees(
    "stores of modules, and the declarations behind them",
    {
      "main.mjs": `setTimeout(() => {
        const a = require("./a.mjs");
        console.log(a.tagged.tag), a.change();
        require("./alias.mjs"), require("./value.mjs"), require("./symbol.mjs"), require("./builtin.mjs");
        console.log(a.first, a.second, Error.stackTraceLimit, require("./own.mjs").own, require("./reader.mjs").seen());
      }); export {};`,
      "a.mjs": `export const first = { n: 1 }, second = { n: 1 }, changed = { n: 1 }, pending = {}, tagged = { tag: Symbol("a") };
        export function change() { first.n = second.n = [Error][0].stackTraceLimit = 2; }`,
      "builtin.mjs": `export const E = Error; E.stackTraceLimit = 10;`,
      "alias.mjs": `import { first } from "./a.mjs"; export const mine = { first }; mine.first.n = 1;`,
      "value.mjs": `import { second } from "./a.mjs"; export const usual = { n: 1 }; second.n = usual.n;`,
      "symbol.mjs": `import { tagged } from "./a.mjs"; export const n = [0].map(() => (tagged.tag = Symbol("b")));`,
      "own.mjs": `export const own = { n: 0 }, given = Object.assign(own, { n: process.argv.length }); own.n = 0;`,
      "writer.mjs": `import { changed, pending } from "./a.mjs";
        changed.n = 5; pending.n = process.argv.length;
        export function f() {} f.n = process.argv.length;`,
      "reader.mjs": `import { changed, pending } from "./a.mjs"; import { f } from "./writer.mjs";
        const w = Object.values(changed), y = pending.n, z = f.n;
        export const seen = () => [w, y, z];`,
    },
    "--sealed",
    "--without",
    "linker",
  );
  agrees(
    "declarations behind a store that changes nothing, or that is left",
    {
      "main.mjs": `setTimeout(() => console.log(require("./reader.mjs").seen())); export {};`,
      "a.mjs": `export const options = { strict: true, n: 1, m: 1 }, registry = {}, pattern = /a/g, parser = { stack: [], size: 3 };
        export function reset() { parser.stack = []; }`,
      "same.mjs": `import { options, pattern } from "./a.mjs";
        options.strict = true;
        export function Shape() {} Shape.prototype.kind = "shape";
        export const later = { m: 1 }; options.m = later.m; later.m = 2;
        export const added = []; options.n = added.push(1);
        export const count = (pattern.lastIndex = 0, added.push(2)), all = [...added];`,
      "plugin.mjs": `import { reset } from "./a.mjs"; export function plugin() {} reset(); plugin.id = "one";`,
      "register.mjs": `import { registry } from "./a.mjs"; import { plugin } from "./plugin.mjs"; registry[plugin.id] = plugin;`,
      "reader.mjs": `import { options, parser, registry } from "./a.mjs"; import { Shape, added, all } from "./same.mjs"; import "./register.mjs";
        const sizes = [], n = sizes.push(parser.size), copy = [...sizes], kind = new Shape().kind, ids = Object.keys(registry);
        export const seen = () => [n, copy, kind, ids, options, added, all];`,
    },
    "--sealed",
    "--without",
    "linker",
  );
  agrees("an eval that spells the name of a helper of the bundler", {
    "main.mjs": `import bundled from "bundled"; console.log(bundled(process.argv.length));`,
    "node_modules/bundled/index.js": `"use strict"; var __toESM = x => x; module.exports = n => eval("__toESM(" + n + ")");`,
  });
  agrees("a strict eval inside of a variable whose name it cannot spell", {
    "main.cjs": `var package = [1]; class A { f(text) { return eval(text); } } console.log(package, new A().f(process.argv.length + ""));`,
  });
  agrees("createRequire as a member", {
    "main.mjs": `import { createRequire } from "module"; const tools = { createRequire };
      console.log(tools.createRequire(import.meta.url)("./other.cjs"));`,
    "other.cjs": `module.exports = 5;`,
  });
  agrees("eval beside an import under another name", {
    "main.mjs": `import { list as t } from "./other.mjs";
      const early = eval(["t", 2].join("+"));
      class A { #x = t.length; f() { return eval("this.#x"); } }
      console.log(process.argv.length, early, new A().f(), eval(...process.argv.slice(9)));`,
    "other.mjs": `export const list = [1];`,
  });
  agrees("a top-level await that looks like a call", {
    "main.js": `function f() { return Array.from(arguments); } console.log(await (async () => f(process.argv.length))());`,
  });
  agrees("a package with eval and the names of the bundler's helpers", {
    "main.mjs": `import bundled from "bundled"; import sloppy from "sloppy"; console.log(bundled(), sloppy());`,
    "node_modules/bundled/index.js": `var __commonJS = 1, __toESM = 2; module.exports = () => [{ __commonJS }, __toESM, eval("3")];`,
    "node_modules/sloppy/index.js": `module.exports = function (x) { return [delete x, (count = process.argv.length)]; };`,
  });
  test.concurrent(
    "evaluated text that needs no engine",
    async () => {
      using directory = tempDir("static-found", {
        "main.cjs": `const hide = text => text + " ".repeat(process.argv.length); let count = 0;
        console.log(eval(hide("let x = 5; x; const y = x++ + count++;")), count);
        with ({ other: 1 }) console.log(eval(hide("count + 1")), eval("({ other: 'other' }).other"));`,
      });
      await spawn(String(directory), bunExe(), join(import.meta.dir, "../cli.ts"), "main.cjs", "-o", "program");
      const { stdout, stderr } = await spawn(
        String(directory),
        "env",
        "BUN_STATIC_STATS=1",
        ...(isASAN ? ["setarch", "-R"] : []),
        "./program",
      );
      expect(stdout).toBe("5 1\n2 other\n");
      expect(stderr).not.toContain("starting the engine");
    },
    600_000,
  );
  agrees("a variable named Math beside the loader", {
    "main.cjs": `var Math = 0; console.log(Math, "./a.js", typeof module.path, module.children);`,
  });
  agrees("direct eval", found("texts.cjs"));
  agrees("a sloppy entry", {
    "main.cjs": `"use strict".length;
      function twice() {} var twice, local = 1;
      const counter = ((__value, __code) => () => __value++ + __code)(1, 2);
      (function await() { "use strict"; })();
      console.log(process.argv.length, typeof twice, delete local, counter(), counter(), (function () { return typeof this; })());`,
  });
  agrees("a strict entry that reads its exports", {
    "main.cjs": `"use strict"; exports.x = 1; module.exports; console.log(module.exports);`,
  });
  agrees("the compiler's spellings in strings", {
    "main.mjs": `console.log(${JSON.stringify('(()=>{throw new Error("Cannot require module "+"a");})()')});`,
  });
  agrees("linked modules", {
    "main.cjs": `const early = require("./strict.mjs").f();
      require("./with.mjs"), require("./early.mjs"), require("./eval.mjs");
      const maker = { createRequire: x => x };
      console.log(early, maker.createRequire(1), require("./nameless.mjs").default.kind);
      if (process.argv[9]) require("waits");`,
    "strict.mjs": `export const x = "other"; function g(a = 1) { return typeof this; } export const f = () => g();`,
    "with.mjs": `console.log("\\nwith (", (function () { return typeof this; })());`,
    "early.mjs": `${ATTEMPT} attempt(() => typeof K); attempt(() => ([y] = [1])); export class K {} let y = 0;`,
    "eval.mjs": `import { x as y } from "./strict.mjs"; const x = "own", Map = 1; console.log(eval("[x, y, Map]"));`,
    "nameless.mjs": `export default class { static kind = typeof import.meta.url; }`,
    "node_modules/waits/index.js": `await 0; export {};`,
  });
  agrees("a module of a package with eval and no exports", {
    "main.mjs": `import "pkg";`,
    "node_modules/pkg/index.js": `import "./other.js";\nconsole.log(eval("1"), (function () { return typeof this; })());`,
    "node_modules/pkg/other.js": `console.log("other"); export {};`,
  });
  agrees("files of a package that name the loader's variables", {
    "main.mjs": `import "pkg/script.js"; import "pkg/module.mjs";`,
    "node_modules/pkg/script.js": `"use strict"; exports.v = 1; console.log(module.exports);`,
    "node_modules/pkg/module.mjs": `const load = name => require("./lib/" + name); export { load as require }; console.log(load("a.js"));`,
    "node_modules/pkg/lib/a.js": `module.exports = 5;`,
  });
  agrees("a default function that has no name and uses its path", {
    "main.mjs": `import where from "./where.js"; import load from "./load.mjs";
      console.log(where.name, where(), load.name, (await load(process.argv[9] ?? "a")).value);`,
    "where.js": `export default function () { return typeof __dirname + typeof import.meta.url; }`,
    "load.mjs": `export default async function (name) { return import("./lib/" + name + ".mjs"); }`,
    "lib/a.mjs": `export const value = 1;`,
  });
  for (const flags of [[], PARTS])
    agrees(
      "stores to the constants of a module on demand",
      {
        "main.cjs": `console.log(require("./other.mjs").count);`,
        "other.mjs": `${ATTEMPT}
          attempt(() => (count = 1));
          export const count = process.argv.length;
          attempt(() => (count = 1));
          attempt(() => count++);
          attempt(() => (count ||= 1));
          attempt(() => ({ count = 1 } = {}));
          attempt(() => { for (count of [1]); });`,
      },
      ...flags,
    );
  agrees("import.meta in CommonJS", {
    "main.cjs": `require(process.argv[9] ?? "./other.js");`,
    "other.js": `const meta = import.meta; __dirname = 1; console.log(typeof meta.url);`,
  });
  const fields = Array.from({ length: 2100 }, (_, n) => `f${n} = [n];`).join("\n");
  agrees("a class with thousands of fields", {
    "main.mjs": `const n = process.argv.length; class A { ${fields} } console.log(Object.values([new A(), new A()][n & 1]).length);`,
  });
  agrees("a symbol of patterns that is destructured", {
    "main.mjs": `const { replace } = Symbol; console.log("a".replace({ [replace]: () => process.argv.length }, ""));`,
  });
});

describe.skipIf(!hasTier)("code that spells nothing unusual still matters:", () => {
  agrees("a function sees what an eval around it declares", {
    "main.cjs": `var x = "outer";
      function f() { eval("var x = 'inner'"); return [1].map(function () { return x; }); }
      function g() { eval("function helper() { return 42 }"); function run() { return helper(); } return run(); }
      console.log(f(), g());`,
  });
  agrees(
    "a computed name with a list that is joined by dots",
    {
      "main.cjs": `const version = process.argv.slice(2).concat(1, 2);
        console.log(require("./versions/" + version.join(".") + ".js"));`,
      "versions/1.2.js": `module.exports = "by a list";`,
    },
    "--without",
    "linker",
  );
  for (const other of ["other.ts", "macro.ts"])
    agrees(`a macro beside the entry, with ${other} in the working directory`, {
      "src/main.ts": `import { place } from "./macro" with { type: "macro" }; console.log(place());`,
      "src/macro.ts": `export const place = () => "beside the entry";`,
      [other]: `export const place = () => "in the working directory";`,
    });
  agrees("objects that look like the attributes of a macro", {
    "main.mjs": `import "./a.mjs"; import "./b.mjs"; console.log({ type: "macro" }, { "type": "macro", });`,
    "a.mjs": `console.log("a1"); await 0; console.log("a2");`,
    "b.mjs": `console.log("b");`,
  });
  agrees("objects, functions and patterns inside of a with", {
    "main.js": `console.log(JSON.stringify(require("lib")));`,
    "node_modules/lib/index.js": `exports.E = ReferenceError.name; var x = "outer";
      with ({ x: "inner" }) exports.a = { v: x };
      with ({ title: "T" }) exports.b = [1, 2].map(function (i) { return title + i; });
      with ({ x: "with" }) exports.c = [{ x: "param" }].map(({ x }) => x);`,
  });
  for (const code of [
    "[...a,] = c;",
    "class A { m() { delete x } } return A;",
    "class A { m() { with (x) {} } } return A;",
  ])
    agrees(`a syntax error that the bundler lets through: ${code}`, {
      "main.js": `if (process.argv[2]) console.log(await import("lib")); console.log("ok");`,
      "node_modules/lib/index.js": `export function f() { ${code} }`,
    });
  test.concurrent(
    "a path that is made in an object",
    async () => {
      using directory = tempDir("static-found", {
        "main.js": `console.log(require("lib").load());`,
        "node_modules/lib/package.json": '{ "name": "lib" }',
        "node_modules/lib/data/a.txt": "AAA",
        "node_modules/lib/index.js": `const fs = require("fs"), path = require("path");
          const root = path.join(__dirname, "data");
          module.exports = { file: path.join(root, "a.txt") };
          module.exports.load = function () { return fs.readFileSync(this.file, "utf8"); };`,
      });
      const cwd = String(directory);
      const built = await spawn(cwd, bunExe(), join(import.meta.dir, "../cli.ts"), "main.js", "-o", "program");
      expect(built).toMatchObject({ stderr: "", exitCode: 0 });
      rmSync(join(cwd, "node_modules"), { recursive: true });
      const result = await spawn(cwd, ...(isASAN ? ["setarch", "-R"] : []), "./program");
      expect(result).toEqual({ stdout: "AAA\n", stderr: "", exitCode: 0 });
    },
    300_000,
  );
});

test.concurrent.skipIf(!hasTier).each([
  ["a worker", 'new Worker(new URL("./worker.js", import.meta.url));'],
  [
    "WebAssembly",
    'new WebAssembly.Instance(new WebAssembly.Module(require("fs").readFileSync(__dirname + "/empty.wasm")));',
  ],
])(
  "a program with %s gives the same executable twice",
  async (_, main) => {
    using directory = tempDir("static-found", {
      "main.js": main,
      "worker.js": "console.log(1);",
      "empty.wasm": Buffer.from("0061736d01000000010401600000030201000a040102000b", "hex"),
    });
    async function build() {
      const built = await spawn(
        String(directory),
        bunExe(),
        join(import.meta.dir, "../cli.ts"),
        "main.js",
        "-o",
        "program",
      );
      expect(built).toMatchObject({ stderr: "", exitCode: 0 });
      return Bun.hash(readFileSync(join(directory, "program")));
    }
    expect(await build()).toBe(await build());
  },
  300_000,
);

test.concurrent.skipIf(!hasTier)(
  "a profile fits a program whose workers are named in many modules",
  async () => {
    const names = [..."abcdefghijkl"];
    const files = { "main.js": names.map(name => `import "./${name}/start.js";`).join("\n") };
    for (const name of names) {
      files[name + "/start.js"] =
        `if (process.argv[2] === "${name}") new Worker(new URL("./job.js", import.meta.url));`;
      files[name + "/job.js"] = `console.log("${name}");`;
    }
    using directory = tempDir("static-found", files);
    const cwd = String(directory);
    async function build(flag: string, name: string) {
      const flags = ["-o", "program", "--without", "inference", flag, "profile"];
      const built = await spawn(cwd, bunExe(), join(import.meta.dir, "../cli.ts"), "main.js", ...flags);
      expect(built).toMatchObject({ stderr: "", exitCode: 0 });
      expect(await spawn(cwd, "./program", name)).toMatchObject({ stdout: name + "\n", exitCode: 0 });
      return Bun.hash(readFileSync(join(cwd, "program")));
    }
    await build("--record", "a");
    expect(await build("--profile", "f")).toBe(await build("--profile", "l"));
  },
  300_000,
);

describe.skipIf(!hasTier)("a computed name among the imports of package.json", () => {
  const FILES = {
    "package.json": JSON.stringify({ imports: { "#locales/*": "./locales/*.mjs", "#db": { default: "./db.mjs" } } }),
    "locales/ja.mjs": `export default "ja";`,
    "locales/en.mjs": `export default "en";`,
    "db.mjs": `export default "db";`,
  };
  const loads = (how: string) => `const language = process.env.NO_LANGUAGE ?? "ja";
    console.log((${how}(\`#locales/\${language}\`)).default, (${how}(process.env.NO_DRIVER ?? "#db")).default);`;
  agrees("is imported", { "main.mjs": loads("await import"), ...FILES });
  agrees("is required", { "main.cjs": loads("require"), ...FILES }, ...PARTS);
  agrees("is linked", { "main.cjs": loads("require") + "console.log(module.children.length);", ...FILES });
  agrees("is found in a package", {
    "main.mjs": `import "other";`,
    "node_modules/other/index.mjs": loads("await import"),
    ...Object.fromEntries(Object.entries(FILES).map(([name, text]) => [`node_modules/other/${name}`, text])),
  });
});

test.concurrent.skipIf(!hasTier)(
  "a build that is interrupted leaves nothing",
  async () => {
    using directory = tempDir("static-found", { "main.js": "Array.prototype.x = process.argv.length;" });
    await using proc = Bun.spawn([bunExe(), join(import.meta.dir, "../cli.ts"), "main.js", "-o", "program"], {
      cwd: String(directory),
      env: { ...bunEnv, BUN_STATIC_STATS: "1" },
      stderr: "pipe",
    });
    let printed = "";
    for await (const bytes of proc.stderr) if ((printed += Buffer.from(bytes)).includes(": ran ")) proc.kill("SIGINT");
    await proc.exited;
    while (readdirSync(directory).includes("program.tmp0")) await Bun.sleep(10);
    expect([proc.signalCode, readdirSync(directory)]).toEqual(["SIGINT", ["main.js"]]);
  },
  120_000,
);
