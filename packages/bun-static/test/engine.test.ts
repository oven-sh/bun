// Programs in parts that have to start the engine.
import { describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");
const PROGRAMS = join(import.meta.dir, "engine");

async function run(cwd: string, ...cmd: string[]) {
  await using proc = Bun.spawn({ cmd: isASAN ? ["setarch", "-R", ...cmd] : cmd, stderr: "pipe", env: bunEnv, cwd });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
const build = (cwd: string, ...args: string[]) =>
  run(cwd, bunExe(), join(import.meta.dir, "../cli.ts"), "-o", "main", "--without", "inference", ...args);

describe.concurrent.skipIf(!hasTier)("parts and the engine", () => {
  test.each(readdirSync(PROGRAMS))("%s", async name => {
    using cwd = tempDir("bun-static-engine", {});
    const expected = await run(`${cwd}`, bunExe(), join(PROGRAMS, name));
    expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
    for (const flags of [["--check"], []]) {
      expect(await build(`${cwd}`, join(PROGRAMS, name), ...flags)).toMatchObject({ exitCode: 0 });
      expect(await run(`${cwd}`, `${cwd}/main`)).toEqual(expected);
    }
  });

  test("allocUnsafe gives the same on both sides", async () => {
    const source = `() => [Buffer.allocUnsafe, Buffer.allocUnsafeSlow, Bun.allocUnsafe].map(allocate => {
      for (let round = 0; round < 3; round++, Bun.gc(true))
        for (let size = 9; size < 2e6; size += size >> 2) {
          const bytes = allocate(size);
          if (!Buffer.alloc(size).equals(bytes)) return size;
          bytes.fill(1);
        }
      return allocate(1).constructor.name;
    }).join()`;
    using cwd = tempDir("bun-static-engine", {
      "main.js": `import vm from "node:vm";
        for (const f of [${source}, vm.runInThisContext(process.argv[2])]) console.log(f());`,
    });
    expect(await build(`${cwd}`, "main.js")).toMatchObject({ exitCode: 0 });
    const line = "Buffer,Buffer,Uint8Array\n";
    expect(await run(`${cwd}`, `${cwd}/main`, source)).toEqual({ stdout: line + line, stderr: "", exitCode: 0 });
  });

  const cc = Bun.which("cc") ?? Bun.which("clang");
  test.skipIf(!cc).each([
    ["freezing", "--without parts --check"],
    ["freezing", "--without inference"],
    ["imported", "--check"],
    ["lifetimes", "--check"],
    ["lifetimes", "--without closed --check"],
    ["lifetimes", "--without inference"],
    ["properties", "--without parts --check"],
    ["properties", "--without inference"],
    ["prototypes", "--check"],
    ["prototypes", "--without parts --check"],
    ["prototypes", "--without inference"],
    ["unnoticed", "--check"],
  ])("an addon and %s %s", async (name, flags) => {
    using cwd = tempDir("bun-static-engine", {});
    const at = (path: string) => join(import.meta.dir, path);
    const compile = [cc!, "-shared", "-fPIC", `-I${at("../../../src/runtime/napi")}`, at("addons/addon.c")];
    expect(await run(`${cwd}`, ...compile, "-o", "addon.node")).toMatchObject({ stderr: "", exitCode: 0 });
    const [entry, args] = [at(`addons/${name}.js`), [`${cwd}/addon.node`, "frees"]];
    const expected = await run(`${cwd}`, bunExe(), entry, ...args);
    expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
    const built = await run(`${cwd}`, bunExe(), at("../cli.ts"), entry, "-o", "main", ...flags.split(" "));
    expect(built).toMatchObject({ exitCode: 0 });
    if (name === "unnoticed") expected.stderr = expect.stringContaining("does not see what an addon does");
    expect(await run(`${cwd}`, `${cwd}/main`, ...args)).toEqual(expected);
  });

  const platform = `${process.platform}-${process.arch}`;
  /** The text of a package, and the place of its addon in node_modules. */
  const PACKAGES: Record<string, string[]> = {
    "an addon in a package for the platform": [
      `let name = "native-" + process.platform + "-" + process.arch;
      name += process.env.IS_MUSL ? "-musl" : "-gnu";
      try { module.exports = require(name) } catch { module.exports = require("./build/native.node") }`,
      `native-${platform}-gnu/native.node`,
    ],
    "an addon that another package searches for": [
      'module.exports = require("search")(__dirname);',
      `native/prebuilds/${platform}/native.node`,
    ],
    "an addon that needs a library": [
      'try { require.resolve("./lib/libanswer.so.1") } catch {} module.exports = require("./native.node");',
      "native/native.node",
      "native/lib/libanswer.so.1",
    ],
    "a library that only its addon names": [
      'module.exports = require("./native.node");',
      "native/native.node",
      "native/libanswer.so.1",
    ],
    "an addon that it opens if it is there": [
      `const path = require("path").join(__dirname, "prebuilds", process.platform + "-" + process.arch, "native.node");
      const addon = { exports: {} };
      if (require("fs").existsSync(path)) process.dlopen(addon, path);
      module.exports = addon.exports;`,
      `native/prebuilds/${platform}/native.node`,
    ],
    "a library that it also reads": [
      'if (require("fs").readFileSync(__dirname + "/lib/libanswer.so.1").length) module.exports = require("./native.node");',
      "native/native.node",
      "native/lib/libanswer.so.1",
    ],
    "a worker that a function names": [
      `const threads = require("worker_threads");
      function usual() { return __dirname + "/job.js" }
      class Pool {
        constructor(script) { this.script = script || usual() }
        start() { return new threads.Worker(this.script) }
      }
      exports.job = require("./lazy");
      exports.answer = new Promise(resolve => new Pool().start().on("message", resolve));`,
    ],
  };
  test.skipIf(!cc).each(Object.keys(PACKAGES).flatMap(name => ["closed", "inference"].map(mode => [name, mode])))(
    "a package with %s, without %s",
    async (name, mode) => {
      const [text, addon, library] = PACKAGES[name];
      using cwd = tempDir("bun-static-engine", {
        "src/main.mjs": 'import native from "native"; console.log(await native.answer);',
        "node_modules/native/index.js": text,
        "node_modules/native/lazy.js": 'module.exports = () => require("./job");',
        "node_modules/native/job.js": 'require("worker_threads").parentPort?.postMessage(42);',
        "node_modules/native/package.json": `{ "name": "native", "optionalDependencies": { "native-${platform}-gnu": "1" } }`,
        [`node_modules/native-${platform}-gnu/package.json`]: '{ "main": "native.node" }',
        "node_modules/search/index.js": `const load = require, { join } = require("path");
          module.exports = home => {
            const directory = join(home, "prebuilds", process.platform + "-" + process.arch);
            return load(join(directory, require("fs").readdirSync(directory).find(name => /[.]node$/.test(name))));
          };`,
        "answer.c": "int answer(void) { return 42; }",
        "addon.c": `#include <node_api.h>
          int answer(void);
          NAPI_MODULE_INIT() {
            napi_value value;
            napi_create_int32(env, answer(), &value);
            napi_set_named_property(env, exports, "answer", value);
            return exports;
          }`,
      });
      async function link(name: string, ...args: string[]) {
        const [file, headers] = [
          join(String(cwd), "node_modules", name),
          join(import.meta.dir, "../../../src/runtime/napi"),
        ];
        mkdirSync(dirname(file), { recursive: true });
        const linked = await run(String(cwd), cc!, "-shared", "-fPIC", "-I" + headers, ...args, "-o", file);
        expect(linked).toMatchObject({ stderr: "", exitCode: 0 });
        return file;
      }
      const inputs = library
        ? [await link(library, "answer.c", "-Wl,-soname,libanswer.so.1"), "-Wl,-rpath,$ORIGIN:$ORIGIN/lib"]
        : ["answer.c"];
      if (addon) await link(addon, "addon.c", ...inputs);
      expect(await build(String(cwd), "src/main.mjs", "--without", mode)).toMatchObject({ exitCode: 0 });
      if (!/__dirname|resolve/.test(text))
        expect(readFileSync(cwd + "/main").includes(cwd + "/node_modules")).toBe(false);
      const expected = { stdout: "42\n", stderr: "", exitCode: 0 };
      expect(await run(String(cwd), cwd + "/main")).toEqual(expected);
      rmSync(cwd + "/node_modules", { recursive: true });
      expect(await run(String(cwd), cwd + "/main")).toEqual(expected);
    },
  );

  test.each(["closed", "inference"])("an asset whose name has a directory, without %s", async mode => {
    using cwd = tempDir("bun-static-engine", {
      "main.js": 'import path from "./a.bin" with { type: "file" }; console.log(path, await Bun.file(path).text());',
      "a.bin": "text",
    });
    const flags = ["--without", mode, "--asset-naming=files/[name].[ext]"];
    expect(await build(String(cwd), "main.js", ...flags)).toMatchObject({ exitCode: 0 });
    const expected = { stdout: "/$bunfs/root/files/a.bin text\n", stderr: "", exitCode: 0 };
    expect(await run(String(cwd), cwd + "/main")).toEqual(expected);
  });

  test.each(["parts", "inference,system"])(
    "node:url falls back to the engine's own functions, without %s",
    async mode => {
      using cwd = tempDir("bun-static-engine", {
        "main.js": `import url from "node:url";
        import vm from "node:vm";
        vm.runInThisContext("1" + process.argv.slice(2));
        const inputs = { fileURLToPath: "file:///%C3%A9", domainToASCII: "bücher.de", domainToUnicode: "xn--bcher-kva.de" };
        for (const [key, input] of Object.entries(inputs)) {
          const original = url[key];
          url[key] = text => "<" + original(text) + ">";
          console.log(url[key](input));
        }
        console.log(new url.Url().parse("http://bücher.de/").host);`,
      });
      const cli = join(import.meta.dir, "../cli.ts");
      expect(await run(`${cwd}`, bunExe(), cli, "main.js", "-o", "main", "--without", mode)).toMatchObject({
        exitCode: 0,
      });
      const stdout = "</é>\n<xn--bcher-kva.de>\n<bücher.de>\nxn--bcher-kva.de\n";
      expect(await run(`${cwd}`, `${cwd}/main`)).toMatchObject({ stdout, exitCode: 0 });
    },
  );

  test.each(["parts", "inference"])("a plugin's constructor uses super on a static class, without %s", async mode => {
    using cwd = tempDir("bun-static-engine", {
      "main.js": `class Base { tell() { return "base"; } }
        Object.freeze(Base);
        (await import(process.cwd() + "/plugin" + process.argv.slice(2) + ".mjs")).default(Base);`,
    });
    const flags = ["-o", "main", "--allow-code-from-disk", "--without", mode];
    expect(await run(`${cwd}`, bunExe(), join(import.meta.dir, "../cli.ts"), "main.js", ...flags)).toMatchObject({
      exitCode: 0,
    });
    await Bun.write(
      `${cwd}/plugin.mjs`,
      `const extend = Base => class extends Base {
        constructor() { super(); super.told = super.tell() + " " + (() => super.tell())(); }
        tell() { return "heir"; }
      };
      export default Base => {
        for (const Parent of [Base, class extends Base {}, extend(Base)]) console.log(new (extend(Parent))().told);
        try { new (class extends Base { constructor() { super.tell; } })(); } catch (error) { console.log(error.name); }
      };`,
    );
    const stdout = "base base\nbase base\nheir heir\nReferenceError\n";
    expect(await run(`${cwd}`, `${cwd}/main`)).toMatchObject({ stdout, exitCode: 0 });
  });

  test("an import of a member that may be replaced, without the system library", async () => {
    using cwd = tempDir("bun-static-engine", {
      "main.js": `import { constants } from "node:fs";
        import query from "node:querystring";
        query.constants = 1;
        console.log(constants.R_OK);`,
    });
    expect((await build(`${cwd}`, "main.js", "--without", "inference,system")).stderr).toContain("no system library");
    expect(await run(`${cwd}`, `${cwd}/main`)).toEqual({ stdout: "4\n", stderr: "", exitCode: 0 });
  });

  test.each([[[]], [["--without", "inference"]]])(
    "createRequire looks from the place that it is given %j",
    async flags => {
      using cwd = tempDir("bun-static-engine", {
        "app/main.js": `import { createRequire } from "node:module";
        import { join, relative } from "node:path";
        console.log(createRequire(import.meta.url)("./own.js"));
        const load = createRequire(process.cwd() + "/project/");
        const [builtin, ...names] = process.argv.slice(2);
        for (const name of names) console.log(load(name), relative(".", load.resolve(name)));
        console.log(load(builtin).join === join);`,
        "app/own.js": "module.exports = 'own';",
        "project/settings.js": "module.exports = 'right';",
        "project/node_modules/plugin/index.js": "module.exports = 'right';",
        "settings.js": "module.exports = 'wrong';",
        "node_modules/plugin/index.js": "module.exports = 'wrong';",
      });
      expect(await build(`${cwd}`, "app/main.js", "--allow-code-from-disk", ...flags)).toMatchObject({ exitCode: 0 });
      expect(await run(`${cwd}`, `${cwd}/main`, "path", "plugin", "./settings.js")).toEqual({
        stdout: "own\nright project/node_modules/plugin/index.js\nright project/settings.js\ntrue\n",
        stderr: "",
        exitCode: 0,
      });
    },
  );

  test("other entries and assets keep their names", async () => {
    using cwd = tempDir("bun-static-engine", {
      "app/bin/main.js": `import { readFileSync } from "node:fs";
        import data from "../data.bin" with { type: "file" };
        const at = name => import.meta.dir + name;
        console.log(data, readFileSync(data, "utf8"), readFileSync(at("/addon.node"), "utf8"));
        try { require("../lib/addon.node") } catch (error) { console.log(error.code) }
        await import(process.cwd() + "/late.js");
        new Worker(at("/jobs/sum.js")).onmessage = event => console.log(event.data);`,
      "app/jobs/sum.ts": "postMessage(1 + (2 as number));",
      "late.js": "console.log('late');",
      "app/data.bin": "data",
      "app/lib/addon.node": "addon",
    });
    const entries = ["app/bin/main.js", "app/jobs/sum.ts", "app/lib/addon.node"];
    expect((await build(`${cwd}`, ...entries, "--root", "app/bin")).stderr).toContain("is not inside the root");
    expect(await build(`${cwd}`, ...entries, "--asset-naming", "[name].[ext]", "--allow-code-from-disk")).toMatchObject(
      { exitCode: 0 },
    );
    rmSync(`${cwd}/app`, { recursive: true });
    expect(await run(`${cwd}`, `${cwd}/main`)).toEqual({
      stdout: "/$bunfs/root/data.bin data addon\nERR_DLOPEN_FAILED\nlate\n3\n",
      stderr: "",
      exitCode: 0,
    });
  });
});
