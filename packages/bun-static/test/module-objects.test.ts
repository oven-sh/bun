import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");
const { flatten } = hasTier ? await import("../src/bundle") : ({} as never);

async function run(cwd: string, ...cmd: string[]) {
  if (isASAN) cmd.unshift("setarch", "-R");
  await using proc = Bun.spawn({ cmd, cwd, stderr: "pipe", env: bunEnv });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
async function buildAndRun(cwd: string, entry: string, flags: string) {
  const cli = join(import.meta.dir, "../cli.ts");
  const built = await run(cwd, bunExe(), cli, entry, "-o", "program", "--check", ...flags.split(" "));
  expect(built).toMatchObject({ exitCode: 0 });
  return run(cwd, `${cwd}/program`);
}

const NAME = `const name = m => m && m.filename.split("/").pop();`;
const ATTEMPT = `const attempt = f => { try { return f(); } catch (error) { return error.code ?? error.name; } };`;
const PACKAGE = "node_modules/pk/index.js";
/** The first file is the entry. */
const PROGRAMS: Record<string, Record<string, string>> = {
  "the main module is found through a copy of require": {
    "main.cjs": `console.log(require("pk")());`,
    [PACKAGE]: `${NAME} module.exports = function (load) { load = load || require; var main = load.main; return name(main); };`,
  },
  "the main module is found through the require of another package": {
    "main.cjs": `console.log(require("pk"));`,
    [PACKAGE]: `module.exports = require("other")(require);`,
    "node_modules/other/index.js": `module.exports = load => load.main.id;`,
  },
  "all spellings lead to the main module, and no others do": {
    "main.cjs": `require("pk");`,
    [PACKAGE]: `${ATTEMPT}
      var load = require, none, holder = { require };
      const { main, resolve } = require, { mainModule: { id } } = process, { mainModule } = require("process");
      console.log(main.id, typeof resolve, id, mainModule.id, global.process?.mainModule?.id, holder.require.main.id);
      console.log((none || load).main.id, load?.main["id"], none?.require.main.id, new load.main.exports.constructor());
      console.log((process => process.mainModule)({ mainModule: 1 }), (myRequire => myRequire.main)({ main: 2 }));
      console.log(attempt(myRequire => myRequire.main), module["id"] === module.filename);`,
  },
  "a package requires constant names through its relatives": {
    "main.cjs": `require("./settings.json"); require("front"); require("./lib/user.js");`,
    "settings.json": `{ "port": 1 }`,
    "lib/user.js": `exports.later = () => require("./late.js"); require("pk"); console.log(exports.later());`,
    "lib/late.js": `console.log("once"); exports.late = true;`,
    "node_modules/front/index.js": `module.exports = require("./back.js");`,
    "node_modules/front/back.js": `exports.back = 1;`,
    [PACKAGE]: `${ATTEMPT}
      console.log(require.main.require("./settings"), require.main.require("front"), module.parent.require("./late"));
      console.log(process.mainModule.require("node:path").sep, attempt(() => module.parent.require("./absent")));`,
  },
  "a package requires computed names through the main module": {
    "main.cjs": `require("./lib/a.js"); require("other"); require("pk");`,
    "lib/a.js": `exports.a = 1;`,
    "node_modules/other/index.js": `exports.other = 1;`,
    [PACKAGE]: `${ATTEMPT}
      const load = require.main.require.bind(require.main);
      for (const name of ["./lib/a", "./lib/../lib/a.js", "other", "./absent", "./lib/a/", "", 5]) console.log(attempt(() => load(name)));
      console.log(load(require.main.path + "/lib/a.js"), load("os").EOL, load("stream") === require("stream"));`,
  },
  "a module object that is handed to a package": {
    "main.cjs": `require("./lib/a.js");`,
    "lib/a.js": `require("./b.js"); console.log(require("pk")(module, "./b.js"));`,
    "lib/b.js": `exports.b = 1;`,
    [PACKAGE]: `${NAME} module.exports = (m, other) => [name(m), m.parent.id, m.children.map(name), m.require(other)];`,
  },
  "a module object that is handed to a factory": {
    "main.cjs": `console.log(require("pk"));`,
    [PACKAGE]: `(function (factory) { factory(module); })(function (m) { m.exports = [m.loaded, m.parent.id, m.paths.at(-1)]; });`,
  },
  "an ES module is the parent of what it requires, and not of what it imports": {
    "main.mjs": `import "first"; import "second"; require("pk");`,
    "node_modules/first/index.js": `console.log(module.id, module.parent, require.main, process.mainModule);`,
    "node_modules/second/index.js": `console.log(module.id === module.filename, module.parent);`,
    [PACKAGE]: `${NAME} console.log(name(module.parent));`,
  },
  "import() gives no parent": {
    "main.cjs": `exports.loading = import("pk");`,
    [PACKAGE]: `console.log(typeof module.parent, require.main.children.length, require.main.require("path").sep);`,
  },
  "a file that only forwards is a parent": {
    "main.mjs": `import "pk";`,
    [PACKAGE]: `module.exports = require("./middle.js");`,
    "node_modules/pk/middle.js": `module.exports = require("./last.js");`,
    "node_modules/pk/last.js": `${NAME} for (let m = module; m; m = m.parent) console.log(name(m), m.id === ".");`,
  },
  "a child is listed once it has run": {
    "main.cjs": `for (let n = 0; n < 3; n++) try { require("flaky"); } catch {} require("pk");`,
    "node_modules/flaky/index.js": `if ((globalThis.runs = (globalThis.runs | 0) + 1) < 2) throw 1; exports.a = 1;`,
    [PACKAGE]: `console.log(module.parent.children.map(m => m.exports), require.main.children.at(-1).require("path").sep);`,
  },
  "the exports of a parent that needs no function of its own": {
    "main.js": `"use strict"; exports.a = 1; require("pk");`,
    [PACKAGE]: `const { parent } = module; console.log(parent.exports);`,
  },
  "the members are accessors, which convert what they are given": {
    "main.cjs": `require("pk");`,
    [PACKAGE]: `
      const keys = [];
      for (const key in module) keys.push(key);
      console.log(Object.keys(module), keys, JSON.stringify(module));
      [module.id, module.loaded, module.parent] = [1, 0, {}];
      module.paths.push("/more");
      process.mainModule = undefined;
      console.log([module.id, module.loaded, module.parent], module.paths.slice(-2), process.mainModule, require.main.id);`,
  },
  "code from a string finds the main module": {
    "main.cjs": `exports.a = 1; console.log(new Function("return process.mainModule.exports.a")());`,
  },
  "members that only look like the main module are left alone": {
    "main.cjs": `require("pk");`,
    [PACKAGE]: `${ATTEMPT}
      class A { #mainModule = 2; static read = processor => processor.#mainModule; }
      const holder = { required: { main: { x: 1 } } }, find = () => holder, required = { v: 1, main() { return this.v; } };
      (a => (find(a?.b).required.main.x = 2))({ b: 1 });
      console.log(A.read(new A()), holder, required.main\`x\`, attempt((a = { required: {} }) => a?.required.main.x));`,
  },
  "a variable that is called process": {
    "main.mjs": `import "./a.mjs"; const process = { mainModule: 5 }; console.log(process.mainModule);`,
    "a.mjs": `console.log(1);`,
  },
  "an import that is called process": {
    "main.mjs": `import process from "./a.mjs"; console.log(process.mainModule);`,
    "a.mjs": `export default { mainModule: 5 };`,
  },
  "a package opens a file beside the main module": {
    "main.cjs": `console.log(require("pk")(require("path").dirname(require.main.filename) + "/settings.txt"));`,
    "settings.txt": `hello`,
    [PACKAGE]: `module.exports = path => require("fs").existsSync(path);`,
  },
  "the directory of a module is scanned": {
    "main.cjs": `console.log([...new Bun.Glob("*.txt").scanSync(module.path)]);`,
    "settings.txt": `hello`,
  },
  "the path of a parent meets its __filename": {
    "main.cjs": `console.log(require("pk"));`,
    [PACKAGE]: `module.exports = require("./a.js")() === __filename;`,
    "node_modules/pk/a.js": `module.exports = () => module.parent.filename;`,
  },
  "a file that declares module again has a parent": {
    "main.cjs": `console.log(require("pk"));`,
    [PACKAGE]: `var module = module || {}; module.exports = !module.parent;`,
  },
  "a file whose require the bundler makes an import has a parent": {
    "main.mjs": `import "pk";`,
    [PACKAGE]: `var R = require("react"); exports.f = () => import("react"); console.log(R.a); module.exports.z = module.exports;`,
    "node_modules/react/index.js": `console.log(!module.parent); exports.a = 1;`,
  },
  "a file that is also required with a query has a parent": {
    "main.cjs": `require("./a.js"); require("./a.js?x");`,
    "a.js": `console.log(!module.parent); exports.a = 1;`,
  },
  "a package prefers the main module for one of its own packages": {
    "main.cjs": `console.log(require("pk")("other").a);`,
    [PACKAGE]: `module.exports = name => { const m = require.main; return m && m.require ? m.require(name) : require("other"); };`,
    "node_modules/other/index.js": `exports.a = 1;`,
  },
  "a package can do without the require of a module object": {
    "main.cjs": `console.log(require("pk")());`,
    [PACKAGE]: `var m = typeof module == "object" && module; module.exports = () => (m.require ? m.require("./a.js").a : 1);`,
    "node_modules/pk/a.js": `exports.a = 1;`,
  },
  "either require has a resolve": {
    "main.cjs": `console.log(require("pk")());`,
    [PACKAGE]: `module.exports = () => { const load = (require.main && require.main.require) || require; return typeof load.resolve; };`,
  },
  "the program has the names of globals": {
    "main.mjs": `import a from "pk"; const WeakMap = 1, Symbol = 2, globalThis = 3; console.log(a, WeakMap, Symbol, globalThis);`,
    [PACKAGE]: `let n = 0; for (const key in module) n++; module.exports = [n > 0, !module.parent];`,
  },
  "the program has the names of the loader": {
    "main.cjs": `var __Module = 1, __placeOf = 2; require("pk"); console.log(__Module, __placeOf);`,
    [PACKAGE]: `console.log(module.parent.require("path").sep);`,
  },
};

describe.concurrent.skipIf(!hasTier).each(["--without linker", "--without bundler", "--sealed"])("%s", flags => {
  test.each(Object.entries(PROGRAMS))("%s", async (_, files) => {
    using directory = tempDir("bun-static-module-objects", files);
    const [cwd, [entry]] = [`${directory}`, Object.keys(files)];
    expect(await buildAndRun(cwd, entry, flags)).toEqual({ ...(await run(cwd, bunExe(), entry)), exitCode: 0 });
  });
  test("the paths are those of AOT", async () => {
    using directory = tempDir("bun-static-module-objects", {
      "main.cjs": `require("pk");`,
      [PACKAGE]: `const { filename, path, paths } = require.main;
        console.log(module.id, filename, path, paths.join(), filename === process.argv[1]);`,
    });
    const paths = "/$bunfs/root/node_modules,/$bunfs/node_modules,/node_modules";
    const stdout = `/$bunfs/root/${PACKAGE} /$bunfs/root/main.cjs /$bunfs/root ${paths} true\n`;
    expect(await buildAndRun(`${directory}`, "main.cjs", flags)).toEqual({ stdout, stderr: "", exitCode: 0 });
  });
});

test.skipIf(!hasTier)("a function in the place of require.resolve is called on require", async () => {
  using directory = tempDir("bun-static-module-objects", {
    "main.cjs": `require("./a.js"); require.resolve = function () { return this.main; }; console.log(require.resolve("./a.js").id);`,
    "a.js": `exports.a = 1;`,
  });
  expect(await buildAndRun(`${directory}`, "main.cjs", "--without bundler")).toEqual({
    stdout: ".\n",
    stderr: "",
    exitCode: 0,
  });
});

describe.skipIf(!hasTier).each(["linker", "bundler"])("without the %s, no module object is made for", without => {
  test.each([
    `(function (factory) { factory(module); })(function (m) { m.exports = 1; });`,
    `if (typeof module === "object" && module && module.hasOwnProperty("exports")) module["exports"] = 1;`,
    `Object.defineProperty(module, "exports", { get: () => 1 });`,
    `module.exports = module => ((module.paths = []), module.children || module.id);`,
    `module.exports = require.main === module;`,
    `module.exports = requiredPackage => requiredPackage.main;`,
    `(function (define) { define((require, exports, module) => (module.exports = 1)); })(globalThis.define || (f => f(require, exports, module)));`,
    `((name, holder) => (holder[name] = 1))(typeof module !== "undefined" ? "exports" : "X", module);`,
    `Object.assign(module, { exports: 1 });`,
    `module.exports = options => options.main.filename + options.mainModule;`,
  ])("%s", async text => {
    using directory = tempDir("bun-static-module-objects", {
      "main.cjs": `console.log(require("pk"));`,
      [PACKAGE]: text,
    });
    const { source } = await flatten(join(directory, "main.cjs"), true, { without: [without] } as never, {});
    expect(source).not.toContain("__mainModule");
  });
  test.each([
    [PACKAGE, `require("path"); Object.assign(module, { exports: 1 });`],
    [
      "own.js",
      `(define => define((require, exports, module) => (module.exports = 1)))(f => f(require, exports, module));`,
    ],
  ])("%s with %s, where a tree has members of the same names", async (path, text) => {
    using directory = tempDir("bun-static-module-objects", {
      "main.cjs": `console.log(require("./${path}"), tree => [tree.parent, tree.children]);`,
      [path]: text,
    });
    const { source } = await flatten(join(directory, "main.cjs"), true, { without: [without] } as never, {});
    // The linker makes them for any use of `module` in the program's own files.
    expect(source.includes("__mainModule")).toBe(without === "bundler" && path !== PACKAGE);
  });
  test("a list of words", async () => {
    using directory = tempDir("bun-static-module-objects", {
      "main.cjs": `console.log(["process.mainModule"], require("node:vm").runInNewContext("1"));`,
    });
    const { source } = await flatten(join(directory, "main.cjs"), true, { without: [without] } as never, {});
    expect(source).not.toContain('defineProperty(process, "mainModule"');
  });
});

test.skipIf(!hasTier)("a repeated require does not search the children again", async () => {
  using directory = tempDir("bun-static-module-objects", {
    "main.cjs": `let searches = 0;
      for (const key of ["indexOf", "includes"]) module.children[key] = function (m) { return (searches++, [][key].call(this, m)); };
      for (let n = 0; n < 100; n++) require("pk");
      console.log(searches < 2, module.children.length);`,
    [PACKAGE]: `module.exports = 1;`,
  });
  expect(await buildAndRun(`${directory}`, "main.cjs", "--without linker")).toMatchObject({ stdout: "true 1\n" });
});

test.skipIf(!hasTier || isASAN)("a long line is searched for members in linear time", async () => {
  using directory = tempDir("bun-static-module-objects", {
    "main.cjs": `globalThis.log?.(module); console.log(require("./text.js").length);`,
    "text.js": `module.exports = "${Buffer.alloc(900_000, "parent children ")}";`,
  });
  const before = process.cpuUsage();
  await flatten(join(directory, "main.cjs"), true, {} as never, {});
  expect(process.cpuUsage(before).user).toBeLessThan(10e6);
});
