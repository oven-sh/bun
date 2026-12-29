import "bun:sqlite";
import { describe, expect, test } from "bun:test";
import fs from "fs";
import {
  autoInstallTempDir,
  bunEnv,
  bunExe,
  bunRun,
  isASAN,
  isDebug,
  isWindows,
  normalizeBunSnapshot,
  ospath,
  tempDir,
} from "harness";
import Module, { _nodeModulePaths, builtinModules, createRequire, isBuiltin, wrap } from "module";
import path from "path";
import storesThatEndInADefinition from "../../bun/jsc/stores-that-end-in-a-definition-fixture.js";

const storesFixture = path.join(
  import.meta.dir,
  "..",
  "..",
  "bun",
  "jsc",
  "stores-that-end-in-a-definition-fixture.js",
);

describe.concurrent("node-module-module", () => {
  test("builtinModules exists", () => {
    expect(Array.isArray(builtinModules)).toBe(true);
    // "bun:wrap" is no longer listed: it is internal transpiler plumbing,
    // not a requireable public module.
    expect(builtinModules).toHaveLength(80);
  });

  test("isBuiltin() works", () => {
    expect(isBuiltin("fs")).toBe(true);
    expect(isBuiltin("path")).toBe(true);
    expect(isBuiltin("crypto")).toBe(true);
    expect(isBuiltin("assert")).toBe(true);
    expect(isBuiltin("util")).toBe(true);
    expect(isBuiltin("events")).toBe(true);
    expect(isBuiltin("node:events")).toBe(true);
    expect(isBuiltin("node:bacon")).toBe(false);
    expect(isBuiltin("node:test")).toBe(true);
    expect(isBuiltin("test")).toBe(false); // "test" does not alias to "node:test"
  });

  test("_stat() says what is at a path", () => {
    expect(Module._stat(import.meta.path)).toBe(0);
    expect(Module._stat(import.meta.dir)).toBe(1);
    expect(Module._stat(path.join(import.meta.dir, "does-not-exist"))).toBe(-1);
    // The path is converted to a string, an argument that was not passed included.
    expect(Module._stat()).toBe(-1);
    expect(Module._stat(undefined)).toBe(-1);
  });

  test("module.globalPaths exists", () => {
    expect(Array.isArray(require("module").globalPaths)).toBe(true);
  });

  test("Object.entries(Module) passes exception check validation", async () => {
    // jest-runtime copies Module's statics this way. Release builds ignore the option, so they only check that
    // the copy is complete.
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const Module = require("node:module");
         const copy = Object.fromEntries(Object.entries(Module));
         const missing = Object.keys(Module).filter(key => !(key in copy));
         console.log(JSON.stringify({ missing, builtinModules: copy.builtinModules.length, globalPaths: Array.isArray(copy.globalPaths) }));`,
      ],
      env: { ...bunEnv, BUN_JSC_validateExceptionChecks: "1" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({
      stdout: JSON.stringify({ missing: [], builtinModules: 80, globalPaths: true }),
      stderr: "",
      exitCode: 0,
    });
  });

  test("Module._findPath propagates an error thrown by an onResolve plugin", async () => {
    // Plugins are process-global; run in a child so the throwing resolver can't affect other tests.
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `Bun.plugin({ name: "throws", setup(b) { b.onResolve({ filter: /\\.findpathprobe$/ }, () => { throw new Error("onResolve threw"); }); } });
        try {
          console.log("returned", require("module")._findPath("thing.findpathprobe", [process.cwd()]));
        } catch (e) {
          console.log("threw", e.message);
        }`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout.trim()).toBe("threw onResolve threw");
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });

  test("Module.prototype is not enumerable", async () => {
    const Module = require("module");
    const { value, ...descriptor } = Object.getOwnPropertyDescriptor(Module, "prototype");
    expect(descriptor).toEqual({ writable: true, enumerable: false, configurable: false });
    expect(value).toBe(Module.prototype);
    expect(Object.keys(Module)).not.toContain("prototype");
    // and so, as in Node, it is not a named export of the ES module either
    const ns = await import("node:module");
    expect(Object.keys(ns)).not.toContain("prototype");
    expect(ns.default.prototype).toBe(Module.prototype);
  });

  // jest-runtime builds the `Module` it hands to tests this way. Assigning a class's `prototype` throws, so this
  // needs `prototype` to be non-enumerable; and the copy goes through the inherited `wrapper` / `_resolveFilename`
  // / `runMain` setters with their current values, which must not count as overriding them (an overridden wrapper
  // re-wraps every CommonJS module from source and bypasses the --isolate SourceProvider cache).
  test("Module's enumerable statics can be copied onto a subclass without overriding the CJS wrapper", async () => {
    using dir = tempDir("module-statics-copy", {
      "dep.cjs": `module.exports = "dep";`,
      "dep2.cjs": `module.exports = "dep2";`,
      "copy.test.js": `
        const { test, expect } = require("bun:test");
        const { isolatedModuleCacheSourceType } = require("bun:internal-for-testing");
        const Module = require("node:module");
        test("copy statics", () => {
          class Sub extends Module.Module {}
          for (const [key, value] of Object.entries(Module.Module)) Sub[key] = value;
          expect(Sub.prototype).toBeInstanceOf(Module);
          expect(Sub._extensions).toBe(Module._extensions);
          expect(Sub.wrapper[0]).toBe(Module.wrapper[0]);

          expect(require("./dep.cjs")).toBe("dep");
          expect(isolatedModuleCacheSourceType(require.resolve("./dep.cjs"))).toBe("Program");

          // A real override still takes effect (and such modules are not cached).
          Module.wrapper = ["(function(exports,require,module,__filename,__dirname){module.wrapped = true;", "})"];
          expect(require("./dep2.cjs")).toBe("dep2");
          expect(require.cache[require.resolve("./dep2.cjs")].wrapped).toBe(true);
          expect(isolatedModuleCacheSourceType(require.resolve("./dep2.cjs"))).toBe(null);
        });
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "--isolate", "./copy.test.js"],
      env: { ...bunEnv, BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING: "1" },
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout + stderr).toContain("1 pass");
    expect(exitCode).toBe(0);
  });

  test.skipIf(isWindows)("module.enableCompileCache keeps a backslash in the directory name", async () => {
    using dir = tempDir("compile-cache-backslash", {});
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", `console.log(require("node:module").enableCompileCache("c\\\\d").directory)`],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(path.basename(stdout.trim())).toBe("c\\d");
    expect(fs.readdirSync(String(dir))).toEqual(["c\\d"]);
    expect(exitCode).toBe(0);
  });

  test("module.enableCompileCache validates its argument", () => {
    expect(Module.enableCompileCache.length).toBe(1);
    for (const invalid of [0, null, false, 1, NaN, true, Symbol(0)]) {
      expect(() => Module.enableCompileCache(invalid)).toThrow(
        expect.objectContaining({ code: "ERR_INVALID_ARG_TYPE" }),
      );
    }
    expect(() => Module.enableCompileCache({ directory: 1 })).toThrow(
      expect.objectContaining({ code: "ERR_INVALID_ARG_TYPE" }),
    );
    // A function is not treated as an options bag (typeof === "object" in node).
    expect(() => Module.enableCompileCache(function () {})).toThrow(
      expect.objectContaining({ code: "ERR_INVALID_ARG_TYPE" }),
    );
    // A throwing getter propagates unchanged.
    expect(() =>
      Module.enableCompileCache({
        get directory() {
          throw new RangeError("boom");
        },
      }),
    ).toThrow(RangeError);
    // Node destructures `directory` then `portable` before validating, so a throwing
    // `portable` getter propagates even when `directory` is already invalid.
    const order = [];
    expect(() =>
      Module.enableCompileCache({
        get directory() {
          order.push("directory");
          return 42;
        },
        get portable() {
          order.push("portable");
          throw new RangeError("portable boom");
        },
      }),
    ).toThrow(new RangeError("portable boom"));
    expect(order).toEqual(["directory", "portable"]);
  });

  test("module.enableCompileCache accepts valid shapes", async () => {
    // Run in a child so enabling the cache doesn't affect this test process.
    using dir = tempDir("compile-cache-shapes", {});
    const cacheDir = JSON.stringify(path.join(String(dir), "cc"));
    // Valid shapes: string | {directory?, portable?} | undefined. The first
    // call enables the cache; the rest report ALREADY_ENABLED.
    const code = `
      const Module = require("module");
      const { ENABLED, ALREADY_ENABLED } = Module.constants.compileCacheStatus;
      const shapes = [
        ${cacheDir},
        undefined,
        {},
        [],
        Object.create(null),
        { directory: ${cacheDir} },
        { directory: undefined },
      ];
      for (const shape of shapes) {
        const r = Module.enableCompileCache(shape);
        if (r.status !== ENABLED && r.status !== ALREADY_ENABLED) {
          console.error("unexpected status", r.status, JSON.stringify(r));
          process.exit(1);
        }
        if (typeof r.directory !== "string") {
          console.error("missing directory", JSON.stringify(r));
          process.exit(1);
        }
      }
      console.log("shapes-ok");
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", code],
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout.trim()).toBe("shapes-ok");
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });

  test.skipIf(process.platform === "win32")(
    "compile cache persists modules loaded after a non-fatal self-kill",
    async () => {
      // A self-directed signal that proves non-fatal (SIGWINCH is ignored by
      // default) must not latch the exit-time persist: modules loaded after
      // the kill still reach the cache when the process really exits.
      using dir = tempDir("compile-cache-selfkill", {
        "late.js": "module.exports = 42;",
        "main.js": `process.kill(process.pid, "SIGWINCH");
console.log("survived", require("./late.js"));`,
      });
      const cacheDir = path.join(String(dir), "cc");
      await using proc = Bun.spawn({
        cmd: [bunExe(), "main.js"],
        env: { ...bunEnv, NODE_COMPILE_CACHE: cacheDir },
        cwd: String(dir),
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stdout.trim()).toBe("survived 42");
      expect(exitCode).toBe(0);
      // Both main.js and late.js are cached; pre-fix only main.js was.
      const files = [...new Bun.Glob("**/*").scanSync({ cwd: cacheDir, onlyFiles: true })];
      expect(files.length).toBe(2);
    },
  );

  test.skipIf(!isWindows)("enableCompileCache default dir prefers TEMP over TMP like os.tmpdir", async () => {
    using dir = tempDir("compile-cache-tmporder", {});
    const temp = path.join(String(dir), "from-temp");
    const tmp = path.join(String(dir), "from-tmp");
    fs.mkdirSync(temp);
    fs.mkdirSync(tmp);
    const env = { ...bunEnv, TEMP: temp, TMP: tmp };
    delete env.NODE_COMPILE_CACHE;
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const r = require("module").enableCompileCache();
        console.log(JSON.stringify(r.directory));`,
      ],
      env,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout.trim())).toStartWith(path.join(temp, "node-compile-cache"));
    expect(exitCode).toBe(0);
  });

  test("compile cache entries are keyed by sha256 and accepted on re-run", async () => {
    using dir = tempDir("compile-cache-sha", {
      "main.js": `console.log(require("./dep.js"));`,
      "dep.js": "module.exports = 7;",
    });
    const cacheDir = path.join(String(dir), "cc");
    const env = { ...bunEnv, NODE_COMPILE_CACHE: cacheDir, NODE_DEBUG_NATIVE: "COMPILE_CACHE" };
    {
      await using proc = Bun.spawn({ cmd: [bunExe(), "main.js"], env, cwd: String(dir), stderr: "pipe" });
      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
      expect(stdout.trim()).toBe("7");
      expect(exitCode).toBe(0);
    }
    // Entry names are the first 8 bytes of SHA256(type byte || path) in hex.
    const files = [...new Bun.Glob("**/*").scanSync({ cwd: cacheDir, onlyFiles: true })];
    expect(files.length).toBe(2);
    for (const f of files) {
      expect(path.basename(f)).toMatch(/^[0-9a-f]{16}$/);
    }
    {
      await using proc = Bun.spawn({ cmd: [bunExe(), "main.js"], env, cwd: String(dir), stderr: "pipe" });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stdout.trim()).toBe("7");
      // The second run accepts both entries from disk and rewrites nothing.
      expect(stderr).toContain("was accepted");
      expect(stderr).not.toContain("writing cache");
      expect(exitCode).toBe(0);
    }
  });

  test("compile cache writes do not run the bytecode optimizer", async () => {
    // The optimizer is for `bun build --bytecode`, where it runs once. A compile cache
    // write runs on every cold start, after `exit`, so it must skip the optimizer.
    // `BUN_JSC_reportBytecodeOptimizer=1` prints one line per code block the optimizer touches.
    using dir = tempDir("compile-cache-no-optimizer", {
      "main.mjs": `import { f } from "./dep.mjs"; console.log(f(1));`,
      "dep.mjs": `export function f(a) { let x = a + 1; return x; }`,
    });
    const cacheDir = path.join(String(dir), "cc");
    const env = {
      ...bunEnv,
      NODE_COMPILE_CACHE: cacheDir,
      NODE_DEBUG_NATIVE: "COMPILE_CACHE",
      BUN_JSC_reportBytecodeOptimizer: "1",
    };
    await using proc = Bun.spawn({ cmd: [bunExe(), "main.mjs"], env, cwd: String(dir), stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout.trim()).toBe("2");
    expect(stderr).toMatch(/writing cache for ESM .*dep\.mjs.*success/);
    expect(stderr).not.toContain("BytecodeOptimizer:");
    expect(exitCode).toBe(0);
  });

  test.skipIf(isWindows)("compile cache entries are created 0600 like Node", async () => {
    // Entries hold the module's post-transpile source, and the default cache
    // location is a world-readable tmpdir; Node creates entry files 0600.
    using dir = tempDir("compile-cache-mode", {
      "main.js": `process.umask(0o022); console.log(require("./dep.js"));`,
      "dep.js": "module.exports = 7;",
    });
    const cacheDir = path.join(String(dir), "cc");
    await using proc = Bun.spawn({
      cmd: [bunExe(), "main.js"],
      env: { ...bunEnv, NODE_COMPILE_CACHE: cacheDir },
      cwd: String(dir),
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout.trim()).toBe("7");
    expect(stderr).toBe("");
    const files = [...new Bun.Glob("**/*").scanSync({ cwd: cacheDir, onlyFiles: true })];
    expect(files.length).toBe(2);
    const modes = files.map(f => (fs.statSync(path.join(cacheDir, f)).mode & 0o777).toString(8));
    expect(modes).toEqual(["600", "600"]);
    expect(exitCode).toBe(0);
  });

  const compileCacheEnv = { ...bunEnv };
  delete compileCacheEnv.NODE_COMPILE_CACHE;
  delete compileCacheEnv.NODE_COMPILE_CACHE_PORTABLE;
  delete compileCacheEnv.NODE_DISABLE_COMPILE_CACHE;

  test.each([
    [`env.NODE_COMPILE_CACHE = "set"`, {}, "ENABLED set"],
    [`env.NODE_COMPILE_CACHE = "set\\0cut"`, {}, "ENABLED set"],
    [`env.NODE_COMPILE_CACHE = ""`, {}, "ENABLED tmp/node-compile-cache"],
    // Windows keeps the folder that the process started with, whose owner it checks.
    [`env.TMPDIR = env.TEMP = "set"`, {}, `ENABLED ${isWindows ? "tmp" : "set"}/node-compile-cache`],
    [`env.NODE_DISABLE_COMPILE_CACHE = "1"`, {}, "DISABLED"],
    [`env.NODE_COMPILE_CACHE_READONLY = "1"`, {}, "FAILED"],
    [`Object.prototype.NODE_COMPILE_CACHE = "inherited"`, {}, "ENABLED tmp/node-compile-cache"],
    [`assert(env.NODE_COMPILE_CACHE)`, { ".env": "NODE_COMPILE_CACHE=dotenv" }, "ENABLED tmp/node-compile-cache"],
  ])("enableCompileCache after %s with %j", async (change, files, expected) => {
    using dir = tempDir("compile-cache-env", { "tmp/.keep": "", ...files });
    const code = `const { env } = process, assert = require("assert"), { enableCompileCache, constants } = require("module");
      ${change};
      const { status, directory = "." } = enableCompileCache();
      const [name] = Object.entries(constants.compileCacheStatus).find(it => it[1] === status);
      console.log(name, require("path").relative(".", directory));`;
    const tmp = path.join(String(dir), "tmp");
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", code],
      cwd: String(dir),
      env: { ...compileCacheEnv, TMPDIR: tmp, TEMP: tmp },
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect([stdout.trim().replaceAll("\\", "/"), stderr, exitCode]).toEqual([expected, "", 0]);
  });

  test("the env of a Worker does not lift NODE_DISABLE_COMPILE_CACHE", async () => {
    const source = `console.log(require("module").enableCompileCache().message)`;
    const code = `new (require("worker_threads").Worker)(${JSON.stringify(source)}, { eval: true, env: {} })`;
    expect(await bunRun(["-e", code], { NODE_DISABLE_COMPILE_CACHE: "1" })).toSpawn(
      "Disabled by NODE_DISABLE_COMPILE_CACHE",
    );
  });

  let compileCacheTagPromise;
  function compileCacheTag() {
    return (compileCacheTagPromise ??= (async () => {
      using dir = tempDir("compile-cache-tag", {});
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `const m = require("module");
           m.enableCompileCache({ directory: ${JSON.stringify(String(dir))} });
           process.stdout.write(require("path").basename(m.getCompileCacheDir()));`,
        ],
        env: compileCacheEnv,
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stdout, stderr).toMatch(/^v/);
      expect(exitCode).toBe(0);
      return stdout;
    })());
  }

  test.skipIf(isWindows)(
    "enableCompileCache only uses a cache directory owned by the current user and not writable by others",
    async () => {
      using dir = tempDir("compile-cache-owner", {});
      const base = path.join(String(dir), "cc");
      const leaf = path.join(base, await compileCacheTag());
      fs.mkdirSync(leaf, { recursive: true });
      fs.chmodSync(leaf, 0o777);
      const code = `
        const fs = require("fs");
        const Module = require("module");
        const first = Module.enableCompileCache({ directory: ${JSON.stringify(base)} });
        fs.chmodSync(${JSON.stringify(leaf)}, 0o755);
        const second = Module.enableCompileCache({ directory: ${JSON.stringify(base)} });
        process.stdout.write(JSON.stringify({ first, second, dir: Module.getCompileCacheDir() }));
      `;
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", code],
        env: compileCacheEnv,
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stdout, stderr).toStartWith("{");
      const { FAILED, ENABLED } = Module.constants.compileCacheStatus;
      expect(JSON.parse(stdout)).toEqual({
        first: {
          status: FAILED,
          message:
            "Cannot use cache directory: it must be owned by the current user and not be group- or world-writable",
        },
        second: { status: ENABLED, directory: base },
        dir: leaf,
      });
      expect(exitCode).toBe(0);
    },
  );

  test.skipIf(isWindows)("enableCompileCache does not follow a symlink at the cache directory leaf", async () => {
    using dir = tempDir("compile-cache-symlink-leaf", {});
    const base = path.join(String(dir), "cc");
    const target = path.join(String(dir), "elsewhere");
    fs.mkdirSync(base, { recursive: true });
    fs.mkdirSync(target, { recursive: true });
    fs.chmodSync(target, 0o755);
    const leaf = path.join(base, await compileCacheTag());
    fs.symlinkSync(target, leaf);
    const code = `
      const Module = require("module");
      const result = Module.enableCompileCache({ directory: ${JSON.stringify(base)} });
      process.stdout.write(JSON.stringify({ result, dir: String(Module.getCompileCacheDir()) }));
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", code],
      env: compileCacheEnv,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout, stderr).toStartWith("{");
    const { FAILED } = Module.constants.compileCacheStatus;
    expect(JSON.parse(stdout)).toEqual({
      result: {
        status: FAILED,
        message: expect.stringMatching(/^Cannot create cache directory: (ENOTDIR|ELOOP)$/),
      },
      dir: "undefined",
    });
    expect(fs.readdirSync(target)).toEqual([]);
    expect(fs.lstatSync(leaf).isSymbolicLink()).toBe(true);
    expect(exitCode).toBe(0);
  });

  test("native module functions are not constructors", () => {
    // Constructing these used to crash instead of throwing.
    const compile = new Module("not-a-constructor-test")._compile;
    expect(typeof compile).toBe("function");
    expect(() => new compile()).toThrow(TypeError);
    expect(() => Reflect.construct(compile, [])).toThrow(TypeError);
    expect(() => new Module.runMain()).toThrow(TypeError);
    expect(() => Reflect.construct(Module.runMain, [])).toThrow(TypeError);
    expect(() => new Module._resolveFilename("fs")).toThrow(TypeError);
    expect(() => Reflect.construct(Module._resolveFilename, ["fs"])).toThrow(TypeError);
    // Calling still works.
    expect(Module._resolveFilename("fs")).toBe("fs");
  });

  test("Module.runMain propagates an error from stringifying its argument", () => {
    const boom = new Error("boom");
    expect(() =>
      Module.runMain({
        toString() {
          throw boom;
        },
      }),
    ).toThrow(boom);
  });

  test("module.filename/id/path setters propagate a failed string conversion", () => {
    const m = new Module("x");
    for (const key of ["filename", "id", "path"]) {
      expect(() => {
        m[key] = Symbol("s");
      }).toThrow(TypeError);
    }
  });

  test("Module._resolveFilename accepts an options object without paths", () => {
    // An options object without .paths used to segfault on the isArray() check.
    expect(Module._resolveFilename("fs", null, false, {})).toBe("fs");
    expect(Module._resolveFilename("fs", null, false, Object.create(null))).toBe("fs");
    expect(Module._resolveFilename("fs", null, false, [])).toBe("fs");
    expect(Module._resolveFilename("fs", null, false, { paths: undefined })).toBe("fs");
    expect(Module._resolveFilename("fs", null, false, { paths: null })).toBe("fs");
  });

  // Hitting the real limit needs 5 GB, so the child runs with a 64 KiB synthetic allocation limit (2730 entries).
  test("options.paths with too many entries for the native list throws a RangeError", async () => {
    const LIMIT_BYTES = 64 * 1024;
    const MAX_PATHS = Math.floor(LIMIT_BYTES / 24);
    using dir = tempDir("resolve-paths-limit", {
      "lib/node_modules/limit-pkg/package.json": JSON.stringify({ name: "limit-pkg", main: "index.js" }),
      "lib/node_modules/limit-pkg/index.js": "module.exports = 1;",
      "main.cjs": `
        const path = require("node:path");
        const Module = require("node:module");
        const resolvers = {
          "require.resolve": paths => require.resolve("limit-pkg", { paths }),
          "Module._resolveFilename": paths => Module._resolveFilename("limit-pkg", module, false, { paths }),
        };
        // Only the last entry contains the package, so resolving it proves the whole list reached the resolver.
        const resolveWith = (resolve, count) => {
          const paths = new Array(count).fill(path.join(__dirname, "missing"));
          paths[count - 1] = path.join(__dirname, "lib");
          try {
            return path.relative(__dirname, resolve(paths));
          } catch (e) {
            return e.name + ": " + e.message;
          }
        };
        const result = {};
        for (const [name, resolve] of Object.entries(resolvers)) {
          result[name] = { atLimit: resolveWith(resolve, ${MAX_PATHS}), onePast: resolveWith(resolve, ${MAX_PATHS + 1}) };
        }
        console.log(JSON.stringify(result));
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), path.join(String(dir), "main.cjs")],
      env: { ...bunEnv, BUN_FEATURE_FLAG_SYNTHETIC_MEMORY_LIMIT: String(LIMIT_BYTES) },
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const resolved = path.join("lib", "node_modules", "limit-pkg", "index.js");
    expect(stderr).toBe("");
    expect(JSON.parse(stdout || "null")).toEqual({
      "require.resolve": { atLimit: resolved, onePast: "RangeError: Out of memory" },
      "Module._resolveFilename": { atLimit: resolved, onePast: "RangeError: Out of memory" },
    });
    expect(exitCode).toBe(0);
  });

  test("createRequire trailing slash", () => {
    const req = createRequire(import.meta.dir + "/");
    expect(req.resolve("./node-module-module.test.js")).toBe(
      ospath(path.resolve(import.meta.dir, "./node-module-module.test.js")),
    );
  });

  // Runs in a child because a failure here crashes the process.
  test("module APIs don't crash on paths longer than a path buffer", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const m = require("node:module");
         const long = Buffer.alloc(100_000, "a").toString();
         // createRequire() joins "noop.js" onto a directory path.
         const req = m.createRequire("/" + Buffer.alloc(100_000, "d/").toString());
         let code;
         try { req.resolve("./x"); } catch (e) { code = e.code; }
         console.log(JSON.stringify({
           createRequire: code,
           nodeModulePaths: m._nodeModulePaths("/" + long).map(p => p.length),
           enableCompileCache: m.enableCompileCache(long).message,
         }));`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    const root = path.resolve("/").length;
    expect(JSON.parse(stdout)).toEqual({
      createRequire: "MODULE_NOT_FOUND",
      nodeModulePaths: [root + 100_000 + "/node_modules".length, root + "node_modules".length],
      enableCompileCache: "Cannot create cache directory: path too long",
    });
    expect(exitCode).toBe(0);
  });

  test("createRequire trailing slash file url", () => {
    const req = createRequire(Bun.pathToFileURL(import.meta.dir + "/"));
    expect(req.resolve("./node-module-module.test.js")).toBe(
      ospath(path.resolve(import.meta.dir, "./node-module-module.test.js")),
    );
  });

  test("Module exists", () => {
    expect(Module).toBeDefined();
  });

  test("module.Module works", () => {
    expect(Module.Module === Module).toBeTrue();

    const m = new Module("asdf");
    expect(m.exports).toEqual({});
  });

  test("_nodeModulePaths() works", () => {
    const root = path.resolve("/");
    expect(() => {
      _nodeModulePaths();
    }).toThrow();
    expect(_nodeModulePaths(".").length).toBeGreaterThan(0);
    expect(_nodeModulePaths(".").pop()).toBe(root + "node_modules");
    expect(_nodeModulePaths("")).toEqual(_nodeModulePaths("."));
    expect(_nodeModulePaths("/")).toEqual([root + "node_modules"]);
    expect(_nodeModulePaths("/a/b/c/d")).toEqual([
      ospath(root + "a/b/c/d/node_modules"),
      ospath(root + "a/b/c/node_modules"),
      ospath(root + "a/b/node_modules"),
      ospath(root + "a/node_modules"),
      ospath(root + "node_modules"),
    ]);
    expect(_nodeModulePaths("/a/b/../d")).toEqual([
      ospath(root + "a/d/node_modules"),
      ospath(root + "a/node_modules"),
      ospath(root + "node_modules"),
    ]);
    // Node resolves `from` through `path.resolve`, so a trailing separator is
    // dropped rather than producing an extra ".../<sep>/node_modules" entry.
    expect(_nodeModulePaths("/a/b/c/d/")).toEqual(_nodeModulePaths("/a/b/c/d"));
    expect(_nodeModulePaths(ospath("/a/b/c/d") + path.sep)).toEqual(_nodeModulePaths("/a/b/c/d"));
  });

  test.skipIf(isWindows)("_nodeModulePaths() keeps a backslash in a directory name", () => {
    expect(_nodeModulePaths("/x\\y/z")).toEqual(["/x\\y/z/node_modules", "/x\\y/node_modules", "/node_modules"]);
  });

  test("_nodeModulePaths() is stable across process.chdir()", async () => {
    // process.chdir() re-seeds the resolver's cached top-level dir with a
    // trailing separator; _nodeModulePaths("") then used to emit a duplicate
    // `<cwd>//node_modules` entry, which surfaced as a `--parallel` flake when
    // an earlier test file in the same worker had chdir'd.
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const m = require("module");
         const before = m._nodeModulePaths("");
         const here = process.cwd();
         process.chdir(require("os").tmpdir());
         process.chdir(here);
         process.stdout.write(JSON.stringify({
           before,
           empty: m._nodeModulePaths(""),
           dot: m._nodeModulePaths("."),
         }));`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    const { before, empty, dot } = JSON.parse(stdout);
    expect(empty).toEqual(before);
    expect(empty).toEqual(dot);
    for (const p of empty) expect(p).not.toMatch(/[/\\]{2}node_modules$/);
    expect(exitCode).toBe(0);
  });

  test("_nodeModulePaths() does not leak the input string", async () => {
    // 20 components keeps the joined path well under macOS PATH_MAX (1024)
    // while generating 21 result strings per call, so the leak signal
    // dominates RSS noise within a few thousand iterations.
    const code = /* js */ `
        const m = require("module");
        const rss = process.memoryUsage.rss;
        const comp = Buffer.alloc(30, "a").toString();
        const base = "/" + Array(20).fill(comp).join("/");
        for (let i = 0; i < 200; i++) m._nodeModulePaths(base + i);
        Bun.gc(true); Bun.gc(true);
        const before = rss();
        for (let i = 0; i < 5000; i++) m._nodeModulePaths(base + i);
        Bun.gc(true); Bun.gc(true); Bun.gc(true);
        process.stdout.write(String((rss() - before) / 1024 / 1024));
      `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "--smol", "-e", code],
      env: {
        ...bunEnv,
        // Disable ASAN's free-quarantine so the RSS delta reflects live
        // allocations only; harmless on non-ASAN builds.
        ASAN_OPTIONS: [bunEnv.ASAN_OPTIONS, "quarantine_size_mb=0"].filter(Boolean).join(":"),
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const growthMB = Number(stdout.trim());
    if (!Number.isFinite(growthMB)) {
      throw new Error(`subprocess did not report growth\nstdout: ${stdout}\nstderr: ${stderr}\nexit: ${exitCode}`);
    }
    expect(growthMB).toBeLessThan(25);
    expect(exitCode).toBe(0);
  }, 20_000);

  test("Module._stat truncates the path at the first null byte", async () => {
    using dir = tempDir("module-stat-null-byte", { "file.js": "", "directory": { "x": "" } });
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const { _stat } = require("node:module");
         const path = require("node:path");
         const file = path.join(process.cwd(), "file.js");
         const directory = path.join(process.cwd(), "directory");
         console.log(JSON.stringify({
           file: _stat(file + "\\0ignored"),
           directory: _stat(directory + "\\0ignored"),
           missing: _stat(path.join(process.cwd(), "missing\\0file.js")) < 0,
         }));`,
      ],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    // node v26.3.0 prints the same line. It passes the path to uv_fs_stat as a C string.
    expect(stdout).toBe('{"file":0,"directory":1,"missing":true}\n');
    expect(exitCode).toBe(0);
  });

  test.concurrent("a Worker has the builtin modules of its own flags", async () => {
    const script = `const code = 'const m = require("node:module"); console.log(m.isBuiltin("stream/iter"), m.builtinModules.includes("zlib/iter"))';
      new (require("node:worker_threads").Worker)(code, { eval: true, execArgv: ["--experimental-stream-iter"] }).on("exit", () => eval(code));`;
    expect(await bunRun(["-e", script])).toSpawn("true true\nfalse false");
  });

  test("Module.wrap", () => {
    var mod = { exports: {} };
    expect(eval(wrap("exports.foo = 1; return 42"))(mod.exports, mod)).toBe(42);
    expect(mod.exports.foo).toBe(1);
    expect(wrap()).toBe("(function (exports, require, module, __filename, __dirname) { undefined\n});");
  });

  test("Overwriting _resolveFilename", async () => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "run", path.join(import.meta.dir, "resolveFilenameOverwrite.cjs")],
      env: bunEnv,
      stderr: "inherit",
      stdout: "pipe",
    });

    const stdout = await proc.stdout.text();
    expect(stdout.trim().endsWith("--pass--")).toBe(true);
    expect(await proc.exited).toBe(0);
  });

  test("Overridden _resolveFilename receives Node-compatible arguments from a CJS entry", async () => {
    using dir = tempDir("resolve-filename-args-cjs", {
      "real.cjs": "module.exports = 'REAL';",
      "lvl2.cjs": "module.exports = require('./real.cjs');",
      "main.cjs": `
        const path = require("node:path");
        const { Module } = require("node:module");
        const oR = Module._resolveFilename;
        const rows = [];
        Module._resolveFilename = function (request, parent, isMain, options) {
          if (request.startsWith("./")) {
            rows.push({
              request,
              parentType: typeof parent,
              parentFilename: path.basename(String(parent && parent.filename)),
              isMain,
              options,
              argc: arguments.length,
              thisIsModule: this === Module,
            });
          }
          return oR.apply(this, arguments);
        };
        require("./lvl2.cjs");
        require.resolve("./real.cjs");
        const userOptions = { paths: [__dirname], conditions: ["custom"], extra: 1 };
        require.resolve("./real.cjs", userOptions);
        rows[rows.length - 1].optionsIsUserObject = rows[rows.length - 1].options === userOptions;
        rows[rows.length - 1].options = Object.keys(userOptions);
        console.log(JSON.stringify(rows));
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), path.join(String(dir), "main.cjs")],
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual([
      {
        request: "./lvl2.cjs",
        parentType: "object",
        parentFilename: "main.cjs",
        isMain: false,
        argc: 4,
        thisIsModule: true,
      },
      {
        request: "./real.cjs",
        parentType: "object",
        parentFilename: "lvl2.cjs",
        isMain: false,
        argc: 4,
        thisIsModule: true,
      },
      {
        request: "./real.cjs",
        parentType: "object",
        parentFilename: "main.cjs",
        isMain: false,
        options: {},
        argc: 4,
        thisIsModule: true,
      },
      {
        request: "./real.cjs",
        parentType: "object",
        parentFilename: "main.cjs",
        isMain: false,
        options: ["paths", "conditions", "extra"],
        optionsIsUserObject: true,
        argc: 4,
        thisIsModule: true,
      },
    ]);
    expect(exitCode).toBe(0);
  });

  test("require() throws when an overridden _resolveFilename returns a path with a null byte", async () => {
    using dir = tempDir("resolve-filename-null-byte", {
      "x.js": `module.exports = "loaded:" + __filename;`,
      "main.cjs": `
        const path = require("node:path");
        const { Module } = require("node:module");
        const real = path.join(__dirname, "x.js");
        Module._resolveFilename = () => real + "\\u0000IGNORED";
        const out = {};
        try {
          out.require = "loaded " + require("anything");
        } catch (e) {
          out.require = e.code;
          out.requireMessageMentionsNullBytes = e.message.includes("without null bytes");
        }
        // Node returns the override's value from require.resolve() unchanged.
        try {
          out.resolveKeepsNullByte = require.resolve("anything").endsWith("\\u0000IGNORED");
        } catch (e) {
          out.resolveKeepsNullByte = e.code;
        }
        console.log(JSON.stringify(out));
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), path.join(String(dir), "main.cjs")],
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    // Node v26.3.0 prints this exact object.
    expect(JSON.parse(stdout)).toEqual({
      require: "ERR_INVALID_ARG_VALUE",
      requireMessageMentionsNullBytes: true,
      resolveKeepsNullByte: true,
    });
    expect(exitCode).toBe(0);
  });

  test("Overridden _resolveFilename receives a parent Module for createRequire from ESM", async () => {
    using dir = tempDir("resolve-filename-args-esm", {
      "real.cjs": "module.exports = 'REAL';",
      "main.mjs": `
        import path from "node:path";
        import { Module, createRequire } from "node:module";
        const req = createRequire(import.meta.url);
        const oR = Module._resolveFilename;
        const rows = [];
        const parents = [];
        Module._resolveFilename = function (request, parent, isMain, options) {
          if (request.endsWith("real.cjs")) {
            parents.push(parent);
            rows.push({
              parentType: typeof parent,
              parentFilename: path.basename(String(parent && parent.filename)),
              isMain,
              options,
              argc: arguments.length,
              thisIsModule: this === Module,
            });
          }
          return oR.apply(this, arguments);
        };
        req("./real.cjs");
        req.resolve("./real.cjs");
        req.resolve("./real.cjs");
        Module._resolveFilename = oR;
        console.log(JSON.stringify({
          rows,
          sameParentAcrossRequireAndResolve: parents[0] === parents[1] && parents[1] === parents[2],
        }));
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), path.join(String(dir), "main.mjs")],
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({
      rows: [
        { parentType: "object", parentFilename: "main.mjs", isMain: false, argc: 4, thisIsModule: true },
        { parentType: "object", parentFilename: "main.mjs", isMain: false, options: {}, argc: 4, thisIsModule: true },
        { parentType: "object", parentFilename: "main.mjs", isMain: false, options: {}, argc: 4, thisIsModule: true },
      ],
      sameParentAcrossRequireAndResolve: true,
    });
    expect(exitCode).toBe(0);
  });

  test("require and require.resolve inside new Module(id)._compile() both resolve from cwd", async () => {
    using dir = tempDir("resolve-filename-compile", {
      "sib.cjs": "module.exports = 'ROOT';",
      "sub/sib.cjs": "module.exports = 'SUB';",
      "main.cjs": `
        const path = require("node:path");
        const { Module } = require("node:module");
        function run() {
          const m = new Module(path.join(__dirname, "sub", "a.cjs"));
          m._compile(
            'module.exports = { req: require("./sib.cjs"), res: require.resolve("./sib.cjs") };',
            path.join(__dirname, "sub", "a.cjs"),
          );
          return { req: m.exports.req, res: path.relative(__dirname, m.exports.res) };
        }
        const noHook = run();
        const oR = Module._resolveFilename;
        Module._resolveFilename = function () {
          return oR.apply(this, arguments);
        };
        const withHook = run();
        Module._resolveFilename = oR;
        console.log(JSON.stringify({ noHook, withHook }));
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "main.cjs"],
      env: bunEnv,
      cwd: String(dir),
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({
      noHook: { req: "ROOT", res: "sib.cjs" },
      withHook: { req: "ROOT", res: "sib.cjs" },
    });
    expect(exitCode).toBe(0);
  });

  test("Overwriting _resolveFilename with a non-callable makes require() throw like Node", async () => {
    // Node keeps _resolveFilename as a plain data property: any value can be
    // assigned and reads back, and require() throws when it goes to call it.
    using dir = tempDir("resolve-filename-non-callable", {
      "dep.cjs": `module.exports = "dep";`,
      "main.cjs": `
        const Module = require("module");
        const original = Module._resolveFilename;
        const attempt = fn => {
          try {
            return "returned " + String(fn());
          } catch (e) {
            return e.constructor.name + ": " + e.message;
          }
        };
        const results = {};
        for (const [label, value] of [
          ["object", {}],
          ["string", "not a function"],
          ["undefined", undefined],
          ["null", null],
          ["number", 42],
          ["symbol", Symbol("s")],
        ]) {
          Module._resolveFilename = value;
          results[label] = {
            readsBack: Object.is(Module._resolveFilename, value),
            require: attempt(() => require("./dep.cjs")),
            requireResolve: attempt(() => require.resolve("./dep.cjs")),
            createRequire: attempt(() => Module.createRequire(__filename)("./dep.cjs")),
          };
        }
        // Callable objects other than plain functions are still honored.
        Module._resolveFilename = new Proxy(original, {});
        results.callableProxy = attempt(() => require("./dep.cjs"));
        Module._resolveFilename = original;
        results.restored = {
          readsBack: Module._resolveFilename === original,
          require: attempt(() => require("./dep.cjs")),
        };
        console.log(JSON.stringify(results));
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), path.join(String(dir), "main.cjs")],
      env: bunEnv,
      cwd: String(dir),
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    const notAFunction = {
      readsBack: true,
      require: "TypeError: Module._resolveFilename is not a function",
      requireResolve: "TypeError: Module._resolveFilename is not a function",
      createRequire: "TypeError: Module._resolveFilename is not a function",
    };
    expect(JSON.parse(stdout)).toEqual({
      object: notAFunction,
      string: notAFunction,
      undefined: notAFunction,
      null: notAFunction,
      number: notAFunction,
      symbol: notAFunction,
      callableProxy: "returned dep",
      restored: { readsBack: true, require: "returned dep" },
    });
    expect(exitCode).toBe(0);
  });

  describe.concurrent(
    "Module._resolveFilename gives an ES module by a path the resolver would spell differently",
    () => {
      test.each([
        ["a . segment", `__dirname + "/./esm.mjs"`],
        ["a .. segment", `__dirname + "/sub/../esm.mjs"`],
        ["a doubled separator", `__dirname + "//esm.mjs"`],
        ["relative to the working directory", `"./esm.mjs"`],
        ["a symlink to the file", `__dirname + "/link.mjs"`],
        ["a symlink to its directory", `__dirname + "/linked/esm.mjs"`],
      ])("%s", async (_, filename) => {
        using dir = tempDir("resolve-filename-other-spelling", {
          "esm.mjs": `import { dep } from "./dep.mjs"; export const who = "esm, " + dep;`,
          "dep.mjs": `export const dep = "dep";`,
          "sub/empty.txt": "",
          "main.cjs": `
          const Module = require("node:module");
          Module._resolveFilename = () => ${filename};
          console.log(require("anything").who, require("anything") === require("something else"));
        `,
        });
        fs.symlinkSync("esm.mjs", path.join(String(dir), "link.mjs"), "file");
        fs.symlinkSync(".", path.join(String(dir), "linked"), "dir");
        await using proc = Bun.spawn({
          cmd: [bunExe(), "main.cjs"],
          env: bunEnv,
          cwd: String(dir),
          stdout: "pipe",
          stderr: "pipe",
        });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        expect({ stdout, stderr, exitCode }).toEqual({ stdout: "esm, dep true\n", stderr: "", exitCode: 0 });
      });
    },
  );

  test("Overwriting Module.prototype.require", async () => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "run", path.join(import.meta.dir, "modulePrototypeOverwrite.cjs")],
      env: bunEnv,
      stderr: "inherit",
      stdout: "pipe",
    });

    const stdout = await proc.stdout.text();
    expect(stdout.trim().endsWith("--pass--")).toBe(true);
    expect(await proc.exited).toBe(0);
  });

  // Module.prototype.require is a data property to a script, and native code keeps the function that require() calls.
  // Each store of the fixture ends in a definition of the value on Module.prototype, and that definition has to reach
  // the native side. "Object.defineProperty that repeats the attributes" is what wrap() of shimmer does.
  test("Module.prototype.require: every store that ends in a definition installs the function", async () => {
    using dir = tempDir("module-prototype-require-stores", {
      "dep.cjs": `module.exports = "dep";`,
      "main.cjs": `
        const stores = require(${JSON.stringify(storesFixture)});
        const Module = require("node:module");
        const original = Module.prototype.require;
        const results = {};
        for (const [what, store] of Object.entries(stores)) {
          const seen = [];
          const hook = who =>
            function (id) {
              seen.push(who + " " + id);
              return original.apply(this, arguments);
            };
          const first = hook("the first");
          store(Module.prototype, "require", first);
          const readBack = Module.prototype.require === first;
          require("./dep.cjs");
          Module.prototype.require = hook("the second");
          require("./dep.cjs");
          new Proxy(Module.prototype, {}).require = original;
          require("./dep.cjs");
          results[what] = [readBack, seen, JSON.stringify(Object.getOwnPropertyDescriptor(Module.prototype, "require"))];
        }
        console.log(JSON.stringify(results));
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "main.cjs"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout && JSON.parse(stdout), stderr }).toEqual({
      stdout: Object.fromEntries(
        Object.keys(storesThatEndInADefinition).map(what => [
          what,
          [
            true,
            ["the first ./dep.cjs", "the second ./dep.cjs"],
            `{"writable":true,"enumerable":true,"configurable":true}`,
          ],
        ]),
      ),
      stderr: "",
    });
    expect(exitCode).toBe(0);
  });

  // Object.preventExtensions() defines nothing, and Object.seal() marks a plain object like Module.prototype as a whole
  // and defines nothing either. After each of them the property is what it was, and a store reaches the native side.
  test.each(["preventExtensions", "seal"])(
    "Module.prototype.require: a store after Object.%s(Module.prototype) installs the function",
    async level => {
      using dir = tempDir("module-prototype-require-" + level, {
        "dep.cjs": `module.exports = "dep";`,
        "main.cjs": `
          const Module = require("node:module");
          const original = Module.prototype.require;
          const seen = [];
          const hook = who =>
            function (id) {
              seen.push(who + " " + id);
              return original.apply(this, arguments);
            };
          Object.${level}(Module.prototype);
          Object.defineProperty(Module.prototype, "require", { value: hook("a definition") });
          require("./dep.cjs");
          new Proxy(Module.prototype, {}).require = hook("a proxy");
          require("./dep.cjs");
          Module.prototype.require = hook("an assignment");
          require("./dep.cjs");
          console.log(JSON.stringify(seen));
        `,
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "main.cjs"],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout: stdout && JSON.parse(stdout), stderr }).toEqual({
        stdout: ["a definition ./dep.cjs", "a proxy ./dep.cjs", "an assignment ./dep.cjs"],
        stderr: "",
      });
      expect(exitCode).toBe(0);
    },
  );

  // Node's Module.prototype.require is `Module._load(id, this, false)`, so `this` is only used as the parent.
  test("Module.prototype.require accepts a `this` that isn't a module", async () => {
    using dir = tempDir("module-prototype-require-this", {
      "dep.cjs": `module.exports = { name: "dep" };`,
      "bad.cjs": `module.exports = ;`,
      "main.cjs": `
        const Module = require("node:module");
        const path = require("node:path");
        const dep = path.join(__dirname, "dep.cjs");
        const bad = path.join(__dirname, "bad.cjs");

        function load(parent, request) {
          try {
            return Module.prototype.require.call(parent, request);
          } catch (e) {
            return "threw " + e.name;
          }
        }

        const plain = { id: __filename, filename: __filename };
        const result = {};
        result.plainObject = load(plain, dep);
        result.parentIsThis = require.cache[dep].parent === plain;
        result.requireAgain = require(dep) === result.plainObject;
        delete require.cache[dep];
        result.number = load(5, dep);
        delete require.cache[dep];
        result.nullThis = load(null, dep);
        delete require.cache[dep];
        result.relative = load(plain, "./dep.cjs");
        result.builtin = load({}, "path") === path;
        // A failed load must remove its placeholder module from require.cache.
        result.failedLoad = load(plain, bad);
        result.leftInCache = bad in require.cache;
        console.log(JSON.stringify(result));
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "main.cjs"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({
      plainObject: { name: "dep" },
      parentIsThis: true,
      requireAgain: true,
      number: { name: "dep" },
      nullThis: { name: "dep" },
      relative: { name: "dep" },
      builtin: true,
      failedLoad: "threw BuildMessage",
      leftInCache: false,
    });
    expect(exitCode).toBe(0);
  });

  test.each([
    "/file/name/goes/here.js",
    "file/here.js",
    "file\\here.js",
    "/file\\here.js",
    "\\file\\here.js",
    "\\file/here.js",
  ])("Module.prototype._compile", filename => {
    const module = new Module("module id goes here");
    const starting_exports = module.exports;
    const r = module._compile("module.exports = { module, exports, require, __filename, __dirname }", filename);
    expect(r).toBe(undefined);
    expect(module.exports).not.toBe(starting_exports);
    const { module: m, exports: e, require: req, __filename: fn, __dirname: dn } = module.exports;
    expect(m).toBe(module);
    expect(e).toBe(starting_exports);
    expect(req).toBe(module.require);
    expect(fn).toBe(filename);
    expect(dn).toBe(path.dirname(filename));
  });

  test("Module.prototype._compile with a String object as the file name", () => {
    const module = new Module("module id goes here");
    module._compile("module.exports = __dirname", new String("/a/b.js"));
    expect(module.exports).toBe("/a");
  });

  test.each([
    ["#!/usr/bin/env node\nmodule.exports = /b\\.js:(\\d+)/.exec(new Error().stack)[1];", "2"],
    ["#!/usr/bin/env nöde ☃\r\n'use strict'; module.exports = (function () { return typeof this; })();", "undefined"],
    ["#!", {}],
  ])("Module.prototype._compile passes over the hashbang of %j", (source, expected) => {
    const module = new Module("id");
    module._compile(source, "/a/b.js");
    expect(module.exports).toEqual(expected);
    expect(() => module._compile(" " + source, "/a/b.js")).toThrow(SyntaxError);
  });

  test("Module._extensions", () => {
    expect(".js" in Module._extensions).toBeTrue();
    expect(".json" in Module._extensions).toBeTrue();
    expect(".node" in Module._extensions).toBeTrue();
    expect(require.extensions).toBe(Module._extensions);
  });

  test("Module._resolveLookupPaths", () => {
    expect(Module._resolveLookupPaths("foo")).toEqual([]);
    expect(Module._resolveLookupPaths("./bar", { id: "1", filename: "/baz/abc" })).toEqual(["/baz"]);
    expect(Module._resolveLookupPaths("./bar", {})).toEqual(["."]);
    expect(Module._resolveLookupPaths("./bar", { paths: ["a"] })).toEqual(["."]);
    expect(Module._resolveLookupPaths("bar", { paths: ["a"] })).toEqual(["a"]);
  });

  test("Module.findSourceMap doesn't throw", () => {
    expect(Module.findSourceMap("foo")).toEqual(undefined);
  });

  // Each script prints the same under node v26.13.0 with the same flags.
  describe("getSourceMapsSupport() and setSourceMapsSupport()", () => {
    const support = (enabled, nodeModules, generatedCode) => ({ enabled, nodeModules, generatedCode });

    test.each([
      { flags: [], initial: support(false, false, false) },
      { flags: ["--enable-source-maps"], initial: support(true, true, true) },
    ])("getSourceMapsSupport() with the flags $flags", async ({ flags, initial }) => {
      const script = `
        const support = require("node:module").getSourceMapsSupport();
        console.log(
          JSON.stringify({
            support,
            keys: Reflect.ownKeys(support),
            isFrozen: Object.isFrozen(support),
            prototype: Object.getPrototypeOf(support),
            enabled: process.sourceMapsEnabled,
          }),
        );
      `;
      expect(await bunRun([...flags, "-e", script])).toSpawn(
        JSON.stringify({
          support: initial,
          keys: ["enabled", "nodeModules", "generatedCode"],
          isFrozen: true,
          prototype: null,
          enabled: initial.enabled,
        }),
      );
    });

    test("setSourceMapsSupport() sets all three, and an option that is left out is false", async () => {
      const steps = [
        ["setSourceMapsSupport(true)", support(true, false, false)],
        ["setSourceMapsSupport(true, { nodeModules: true })", support(true, true, false)],
        ["setSourceMapsSupport(true, { generatedCode: true })", support(true, false, true)],
        ["setSourceMapsSupport(true, { nodeModules: true, generatedCode: true })", support(true, true, true)],
        ["setSourceMapsSupport(true, {})", support(true, false, false)],
        ["setSourceMapsSupport(true, undefined)", support(true, false, false)],
        [
          "setSourceMapsSupport(true, { nodeModules: undefined, generatedCode: undefined })",
          support(true, false, false),
        ],
        ["setSourceMapsSupport(false, { nodeModules: true, generatedCode: true })", support(false, true, true)],
        ["setSourceMapsSupport(false)", support(false, false, false)],
        ["process.setSourceMapsEnabled(true)", support(true, true, true)],
        ["setSourceMapsSupport(true)", support(true, false, false)],
        ["process.setSourceMapsEnabled(false)", support(false, false, false)],
      ];
      const script = `
        import { getSourceMapsSupport, setSourceMapsSupport } from "node:module";
        const seen = [];
        ${steps.map(([call]) => `seen.push([String(${call}), process.sourceMapsEnabled, getSourceMapsSupport()]);`).join("\n")}
        console.log(JSON.stringify(seen));
      `;
      expect(await bunRun(["-e", script])).toSpawn(
        JSON.stringify(steps.map(([, after]) => ["undefined", after.enabled, after])),
      );
    });

    test("getSourceMapsSupport() gives one object until the switch is set again", async () => {
      const script = `
        const { getSourceMapsSupport, setSourceMapsSupport } = require("node:module");
        const first = getSourceMapsSupport();
        const again = getSourceMapsSupport() === first;
        try { setSourceMapsSupport("no"); } catch {}
        const afterRejectedSet = getSourceMapsSupport() === first;
        setSourceMapsSupport(false);
        const afterRedundantSet = getSourceMapsSupport() === first;
        const second = getSourceMapsSupport();
        process.setSourceMapsEnabled(false);
        const afterProcessSetSourceMapsEnabled = getSourceMapsSupport() === second;
        console.log(JSON.stringify({ again, afterRejectedSet, afterRedundantSet, afterProcessSetSourceMapsEnabled }));
      `;
      expect(await bunRun(["-e", script])).toSpawn(
        JSON.stringify({
          again: true,
          afterRejectedSet: true,
          afterRedundantSet: false,
          afterProcessSetSourceMapsEnabled: false,
        }),
      );
    });

    test("setSourceMapsSupport() refuses what Node refuses and leaves the switch as it was", async () => {
      const enabled = received => `The "enabled" argument must be of type boolean. Received ${received}`;
      const options = received => `The "options" argument must be of type object. Received ${received}`;
      const option = (name, received) => `The "options.${name}" property must be of type boolean. Received ${received}`;
      const refused = [
        ["", enabled("undefined")],
        ["null", enabled("null")],
        ["1", enabled("type number (1)")],
        ['"true"', enabled("type string ('true')")],
        ["{}", enabled("an instance of Object")],
        ["true, null", options("null")],
        ["true, 1", options("type number (1)")],
        ["true, []", options("an instance of Array")],
        ["true, function named() {}", options("function named")],
        ["true, { nodeModules: null }", option("nodeModules", "null")],
        ["true, { nodeModules: 1 }", option("nodeModules", "type number (1)")],
        ['true, { generatedCode: "true" }', option("generatedCode", "type string ('true')")],
        ['false, { nodeModules: "no", generatedCode: "no" }', option("nodeModules", "type string ('no')")],
        // `enabled` is checked before an option is read, and both options are read before either is checked.
        ['"no", observed', enabled("type string ('no')")],
        ["false, observed", option("nodeModules", "type number (1)")],
      ];
      const script = `
        const { getSourceMapsSupport, setSourceMapsSupport } = require("node:module");
        const read = [];
        const observed = {
          get nodeModules() {
            read.push("nodeModules");
            return 1;
          },
          get generatedCode() {
            read.push("generatedCode");
            return 2;
          },
        };
        const thrown = [];
        ${refused
          .map(
            ([args]) =>
              `try { setSourceMapsSupport(${args}); thrown.push("no error"); } catch (error) { thrown.push([error.name, error.code, error.message]); }`,
          )
          .join("\n")}
        console.log(JSON.stringify({ thrown, read, support: getSourceMapsSupport() }));
      `;
      expect(await bunRun(["--enable-source-maps", "-e", script])).toSpawn(
        JSON.stringify({
          thrown: refused.map(([, message]) => ["TypeError", "ERR_INVALID_ARG_TYPE", message]),
          read: ["nodeModules", "generatedCode"],
          support: support(true, true, true),
        }),
      );
    });
  });

  test("require cache relative specifier", () => {
    require.cache["./bar.cjs"] = { exports: { default: "bar" } };
    expect(() => require("./bar.cjs")).toThrow("Cannot find module");
  });
  test("builtin resolution", () => {
    expect(require.resolve("fs")).toBe("fs");
    expect(require.resolve("node:fs")).toBe("node:fs");
  });
  test("require cache node builtins specifier", () => {
    // as js builtin
    try {
      const fake = { default: "bar" };
      const real = require("fs");
      expect(require.cache["fs"]).toBe(undefined);
      require.cache["fs"] = { exports: fake };
      expect(require("fs")).toBe(fake);
      expect(require("node:fs")).toBe(real);
    } finally {
      delete require.cache["fs"];
    }

    // as native module
    try {
      const fake = { default: "bar" };
      const real = require("util/types");
      expect(require.cache["util/types"]).toBe(undefined);
      require.cache["util/types"] = { exports: fake };
      expect(require("util/types")).toBe(fake);
      expect(require("node:util/types")).toBe(real);
    } finally {
      delete require.cache["util/types"];
    }
  });
  // https://github.com/oven-sh/bun/issues/40551
  test("require.cache does not expose builtins from the ESM registry", () => {
    // `fs` and `bun:sqlite` are ESM-imported at the top of this file, so the
    // ESM registry holds "node:fs" and "bun:sqlite". Node.js never puts
    // builtins in require.cache; serving the frozen module namespace object
    // here breaks require-in-the-middle consumers (dd-trace, OpenTelemetry)
    // that patch cached exports.
    expect(require.cache["node:fs"]).toBeUndefined();
    expect("node:fs" in require.cache).toBe(false);
    expect(Object.getOwnPropertyDescriptor(require.cache, "node:fs")).toBeUndefined();
    expect(Object.keys(require.cache).filter(k => k.startsWith("node:"))).toEqual([]);
    // bun:* builtins have the same frozen-namespace hazard. Other bun: keys
    // can legitimately be in require.cache via require() (for example the
    // harness requires "bun:jsc"), so only assert on the ESM-only import.
    expect(require.cache["bun:sqlite"]).toBeUndefined();
    expect("bun:sqlite" in require.cache).toBe(false);
    expect(Object.getOwnPropertyDescriptor(require.cache, "bun:sqlite")).toBeUndefined();
    expect(Object.keys(require.cache)).not.toContain("bun:sqlite");
  });
  test("require a cjs file uses the 'module.exports' export", () => {
    expect(require("./esm_to_cjs_interop.mjs")).toEqual(Symbol.for("meow"));
  });

  test("require.cache throws if it's first accessed near the stack limit, and the next access creates it", async () => {
    const code = `
      const Module = require("node:module");
      // Only the deepest frame catches the overflow, and any call into the builtin from there overflows again.
      function probe(useModuleCache) {
        let outcome;
        function recurse() {
          try {
            recurse();
          } catch {
            try {
              outcome = typeof (useModuleCache ? Module._cache : require.cache);
            } catch (err) {
              outcome = err.constructor.name;
            }
          }
        }
        recurse();
        return outcome;
      }
      const probes = [probe(false), probe(true)];
      const cache = require.cache;
      const hasEvalEntry = Object.keys(cache).some(key => key.endsWith("[eval]"));
      const marker = {};
      cache.fs = { exports: marker };
      console.log(
        JSON.stringify([
          probes,
          Object.getPrototypeOf(cache),
          Module._cache === cache,
          hasEvalEntry,
          require("fs") === marker,
        ]),
      );
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", code],
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout.trim()).toBe(JSON.stringify([["RangeError", "RangeError"], null, true, true, true]));
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });

  test("Module.runMain", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "--require",
        path.join(import.meta.dir, "overwrite-module-run-main-1.cjs"),
        path.join(import.meta.dir, "overwrite-module-run-main-2.cjs"),
      ],
      env: bunEnv,
      stderr: "inherit",
      stdout: "pipe",
    });

    const stdout = await proc.stdout.text();
    expect(stdout.trim()).toBe("pass");
    expect(await proc.exited).toBe(0);
  });
  test("Module.runMain 2", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "--require",
        path.join(import.meta.dir, "overwrite-module-run-main-3.cjs"),
        path.join(import.meta.dir, "overwrite-module-run-main-2.cjs"),
      ],
      env: bunEnv,
      stderr: "inherit",
      stdout: "pipe",
    });

    const stdout = await proc.stdout.text();
    expect(stdout.trim()).toBe("pass");
    expect(await proc.exited).toBe(0);
  });
  describe.concurrent("Module.runMain resolves its argument from the working directory", () => {
    test.each([
      ["a relative path", "./server.js", "server.js"],
      ["no extension", "./server", "server.js"],
      ["a directory", "./dir", "dir/index.js"],
      ["a . segment", "./dir/./index.js", "dir/index.js"],
      ["a symlink", "./link.js", "server.js"],
      ["a file that is missing", "./missing", "ResolveMessage"],
    ])("%s", async (_, argument, expected) => {
      const file = `console.log(require("node:path").relative(process.cwd(), __filename).replaceAll("\\\\", "/"));`;
      using dir = tempDir("run-main-argument", {
        "server.js": file,
        "dir/index.js": file,
        "main.cjs": `
          try {
            require("node:module").runMain(${JSON.stringify(argument)});
          } catch (error) {
            console.log(error.name);
          }
        `,
      });
      fs.symlinkSync("server.js", path.join(String(dir), "link.js"), "file");
      await using proc = Bun.spawn({
        cmd: [bunExe(), "main.cjs"],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr, exitCode }).toEqual({ stdout: expected + "\n", stderr: "", exitCode: 0 });
    });
  });

  describe.concurrent("Module.runMain set by a preload", () => {
    const handlers = `
      process.on("uncaughtException", error => console.log("uncaughtException: " + error.message));
      process.on("unhandledRejection", error => console.log("unhandledRejection: " + error.message));
    `;
    async function run(preload, inWorker = false, main = `console.log("main ran");`) {
      using dir = tempDir("module-run-main", {
        "preload.cjs": preload,
        "main.cjs": main,
        "worker.mjs": `new Worker(import.meta.dir + "/main.cjs", { preload: [import.meta.dir + "/preload.cjs"] });`,
      });
      await using proc = Bun.spawn({
        cmd: inWorker ? [bunExe(), "./worker.mjs"] : [bunExe(), "--require", "./preload.cjs", "./main.cjs"],
        env: bunEnv,
        cwd: String(dir),
        stderr: "pipe",
        stdout: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { stdout, stderr: normalizeBunSnapshot(stderr, dir), exitCode };
    }

    test.each([
      ["{}", "Object"],
      ["[]", "Array"],
      [`"a string"`, `"a string"`],
      [`Symbol("s")`, "Symbol(s)"],
      ["10n", "10"],
    ])("to %s, which is not a function", async (value, described) => {
      expect(await run(`require("module").runMain = ${value};`)).toEqual({
        stdout: "",
        stderr: `TypeError: ${described} is not a function\n\nBun v<bun-version>`,
        exitCode: 1,
      });
    });

    test("to a function that throws", async () => {
      const { stdout, stderr, exitCode } = await run(
        `require("module").runMain = () => {\n  throw new RangeError("from the override");\n};`,
      );
      expect(stderr).toMatchInlineSnapshot(`
        "1 | require("module").runMain = () => {
        2 |   throw new RangeError("from the override");
                        ^
        RangeError: from the override
            at <anonymous> (file:NN:NN)

        Bun v<bun-version>"
      `);
      expect({ stdout, exitCode }).toEqual({ stdout: "", exitCode: 1 });
    });

    test("to a function that calls the original and throws", async () => {
      const preload = `
        const Module = require("module");
        const runMain = Module.runMain;
        Module.runMain = (...args) => {
          runMain(...args);
          throw new Error("after the original");
        };
      `;
      expect(await run(preload)).toMatchObject({ stdout: "main ran\n", exitCode: 1 });
      expect(await run(handlers + preload)).toEqual({
        stdout: "main ran\nunhandledRejection: after the original\n",
        stderr: "",
        exitCode: 0,
      });
      // What the main file throws is not lost for it.
      expect(await run(handlers + preload, false, `throw new Error("from main");`)).toEqual({
        stdout: "uncaughtException: from main\nunhandledRejection: after the original\n",
        stderr: "",
        exitCode: 0,
      });
    });

    test.each([
      ["is not a function", "{}", "Object is not a function"],
      ["throws", `() => { throw new Error("thrown"); }`, "thrown"],
    ])("one that %s is reported once", async (_, value, message) => {
      const expected = { stdout: `uncaughtException: ${message}\n`, stderr: "", exitCode: 0 };
      expect(await run(`${handlers} require("module").runMain = ${value};`)).toEqual(expected);
      expect(await run(`${handlers} require("module").runMain = ${value};`, true)).toEqual(expected);
    });
  });
  test.each(["no args", "--access-early"])("children, %s", async arg => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), path.join(import.meta.dir, "children-fixture/a.cjs"), arg],
      env: bunEnv,
      stderr: "inherit",
      stdout: "pipe",
    });

    const stdout = await proc.stdout.text();
    expect(stdout.trim()).toBe(`. (./a.cjs)
 ./b.cjs
  . (./a.cjs) (seen)
  ./b.cjs (seen)
  ./c.cjs
   ./d.cjs
    ./d.cjs (seen)
 ./d.cjs (seen)
 ./f.cjs
  ./d.cjs (seen)
 ./g.cjs
  ./b.cjs (seen)
  . (./a.cjs) (seen)
  ./h.cjs
   ./i.cjs
    ./j.cjs
     ./i.cjs (seen)
     ./j.cjs (seen)
     ./k.cjs
      ./j.cjs (seen)
   ./j.cjs (seen)
   ./k.cjs (seen)`);
    expect(await proc.exited).toBe(0);
  });

  test.concurrent.each([
    // [distinct children, rounds over all of them]
    [1, 1000],
    [80, 3],
  ])(
    "require() of a cached module does not add a duplicate native child reference (children: %d, rounds: %d)",
    async (count, rounds) => {
      // Before module.children is read, the parent tracks its children in a
      // native vector that the GC visits. A cached require() used to append to
      // it every time, so GC cost grew with the number of require() calls.
      // The heap snapshot lists one edge per vector entry, so count the edges
      // between Module nodes before touching module.children.
      const files = {
        "parent.cjs": `
          const count = ${count}, rounds = ${rounds};
          for (let round = 0; round < rounds; round++) {
            // Every second round runs backwards, so a repeat is not always the oldest entry.
            for (let i = 0; i < count; i++) require("./child" + (round % 2 ? count - 1 - i : i) + ".cjs");
          }
          const snapshot = Bun.generateHeapSnapshot();
          const moduleClass = snapshot.nodeClassNames.indexOf("Module");
          const moduleIds = new Set();
          for (let i = 0; i < snapshot.nodes.length; i += 4) {
            if (snapshot.nodes[i + 2] === moduleClass) moduleIds.add(snapshot.nodes[i]);
          }
          let moduleEdges = 0;
          for (let i = 0; i < snapshot.edges.length; i += 4) {
            if (moduleIds.has(snapshot.edges[i]) && moduleIds.has(snapshot.edges[i + 1])) moduleEdges++;
          }
          const children = module.children.map(child => child.exports.value);
          console.log(JSON.stringify({ moduleNodes: moduleIds.size, moduleEdges, children }));
        `,
      };
      for (let i = 0; i < count; i++) files[`child${i}.cjs`] = `module.exports = { value: ${i} };`;
      using dir = tempDir("cjs-cached-require-children", files);
      await using proc = Bun.spawn({
        cmd: [bunExe(), "parent.cjs"],
        env: bunEnv,
        cwd: String(dir),
        stderr: "pipe",
        stdout: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr).toBe("");
      const { moduleNodes, moduleEdges, children } = JSON.parse(stdout);
      // The snapshot must have found the parent and every child.
      expect(moduleNodes).toBeGreaterThanOrEqual(count + 1);
      // Each child once, in the order of its first require().
      expect(children).toEqual(Array.from({ length: count }, (_, i) => i));
      // The parent points at each child once. The bound leaves room for a few
      // other edges between Module nodes, but not for one edge per call.
      expect(moduleEdges).toBeGreaterThanOrEqual(count);
      expect(moduleEdges).toBeLessThan(count + 10);
      expect(exitCode).toBe(0);
    },
  );

  test.concurrent.each([
    [
      "import() of a builtin whose export was replaced",
      `require("assert").strict = 1; import("assert/strict").then(module => console.log(module.default));`,
      "1",
    ],
    [
      "require() of a builtin after Object.create was replaced",
      `Object.create = () => undefined; console.log(typeof require("events"));`,
      "function",
    ],
    [
      "default options of a builtin after Object.create was replaced",
      `Object.create = () => undefined; require("cluster").Worker(); const stream = require("stream");` +
        `stream.finished(new stream.PassThrough().end().resume(), () => console.log("ok"));`,
      "ok",
    ],
  ])("%s", async (_, source, stdout) => {
    expect(await bunRun(["-e", source])).toEqual({ stdout, stderr: "", exitCode: 0, signalCode: null });
  });

  test("new Module().exports survives object spread", async () => {
    // exports was built with inline capacity 0, so spreading it hit JSC's
    // tryCreateObjectViaCloning hasInlineStorage() debug assert. Run in a
    // subprocess so a regressing assert shows up as missing stdout rather than
    // killing the test runner.
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const Module = require("node:module");
         const m = new Module("x");
         m.exports.a = 1;
         console.log(JSON.stringify({ ...m.exports }));`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout.trim()).toBe('{"a":1}');
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });
});

describe.concurrent("errors and flags of Node's loader", () => {
  async function run(files, ...args) {
    using dir = tempDir("node-loader", files);
    await using proc = Bun.spawn({ cmd: [bunExe(), ...args], env: bunEnv, cwd: String(dir), stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout: normalizeBunSnapshot(stdout, dir), stderr, exitCode };
  }

  test("findPackageJSON() finds no package whose name has a null byte", async () => {
    const result = await run(
      {
        "node_modules/pkg/package.json": `{}`,
        "main.cjs": `try { require("module").findPackageJSON("pkg\\0", __filename); } catch (e) { console.log(e.code); }`,
      },
      "main.cjs",
    );
    expect(result).toEqual({ stdout: "ERR_MODULE_NOT_FOUND", stderr: "", exitCode: 0 });
  });

  function runInVFS(files, code, flags = []) {
    const script = `const { posix, join, relative } = require("path");
      const vfs = require("node:vfs").create();
      for (const [name, text] of Object.entries(${JSON.stringify(files)})) {
        vfs.mkdirSync(posix.dirname(name), { recursive: true });
        vfs.writeFileSync(name, text);
      }
      const mount = vfs.mount();
      ${code}`;
    return bunRun(["--no-warnings", "--no-install", "--experimental-vfs", ...flags, "-e", script]);
  }

  test("a package.json in a virtual file system can start with a BOM", async () => {
    const files = {
      "/node_modules/a/package.json": '\uFEFF{ "main": "a.js" }',
      "/node_modules/a/a.js": "module.exports = 'main'",
      "/node_modules/b/package.json": '\uFEFF{ "exports": "./b.js" }',
      "/node_modules/b/b.js": "module.exports = 'exports'",
      "/app/index.js": "console.log(require('a'), require('b'))",
    };
    expect(await runInVFS(files, `require(join(mount, "app"))`)).toSpawn("main exports");
  });

  test("findPackageJSON() finds a package of a virtual file system by its name", async () => {
    const files = {
      "/app/package.json": '{ "name": "app", "exports": "./index.js" }',
      "/app/node_modules/@scope/a/package.json": "{}",
      "/node_modules/b/package.json": "{}",
    };
    const code = `for (const name of ["app", "@scope/a/sub", "b", "missing", "@scope"]) {
        try {
          console.log(relative(mount, require("module").findPackageJSON(name, join(mount, "app/index.js"))));
        } catch (error) {
          console.log(error.code);
        }
      }`;
    const found = Object.keys(files).map(name => ospath(name.slice(1)));
    expect(await runInVFS(files, code)).toSpawn(
      [...found, "ERR_MODULE_NOT_FOUND", "ERR_INVALID_MODULE_SPECIFIER"].join("\n"),
    );
  });

  // Mount points are below /dev/null.
  const makePackage = 'mount -t tmpfs none /dev && mkdir -p /dev/node_modules/outside && exec "$@"';
  const withPrivateDev = ["unshare", "-rm", "sh", "-c", makePackage, "sh"];
  const hasPrivateDev = !isWindows && Bun.which("unshare") && Bun.spawnSync([...withPrivateDev, "true"]).success;
  test.skipIf(!hasPrivateDev)("findPackageJSON() stays inside a virtual file system", async () => {
    const code = `for (const folder of ["/dev", require("node:vfs").create().mount()]) {
        try {
          console.log(require("module").findPackageJSON("outside", folder + "/index.js"));
        } catch (error) {
          console.log(error.code);
        }
      }`;
    await using proc = Bun.spawn({
      cmd: [...withPrivateDev, bunExe(), "--no-warnings", "--experimental-vfs", "-e", code],
      env: bunEnv,
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout).toBe("/dev/node_modules/outside/package.json\nERR_MODULE_NOT_FOUND\n");
    expect(exitCode).toBe(0);
  });

  const permission = ["--permission", "--allow-fs-vfs", "--allow-fs-read=*", "--allow-fs-write=*"];
  test.each([
    ["--no-addons", ["--no-addons"], "ERR_DLOPEN_DISABLED"],
    ["no permission", permission, "ERR_DLOPEN_DISABLED"],
    ["a dropped permission", [...permission, "--allow-addons"], "ERR_ACCESS_DENIED"],
  ])("an addon is not copied out of a virtual file system with %s", async (_, flags, expected) => {
    const code = `require("fs").mkdtempSync = () => { throw { code: "COPIED" }; };
      process.permission?.drop("addon");
      try {
        process.dlopen({ exports: {} }, join(mount, "app/addon.node"));
      } catch (error) {
        console.log(error.code);
      }`;
    expect(await runInVFS({ "/app/addon.node": "x" }, code, flags)).toSpawn(expected);
  });

  test.each([
    ["--permission-audit", "ERR_DLOPEN_FAILED"],
    ["--permission", "ERR_ACCESS_DENIED"],
  ])("an addon in a virtual file system publishes one event under %s", async (flag, expected) => {
    const code = `process.permission.drop("addon");
      let events = 0;
      require("diagnostics_channel").subscribe("node:permission-model:addon", () => events++);
      try {
        process.dlopen({ exports: {} }, join(mount, "app/addon.node"));
      } catch (error) {
        console.log(error.code, String(events));
      }`;
    const flags = [flag, ...permission.slice(1), "--allow-addons"];
    expect(await runInVFS({ "/app/addon.node": "x" }, code, flags)).toSpawn(`${expected} 1`);
  });

  test("require() of the mount point of a virtual file system loads its index", async () => {
    expect(await runInVFS({ "/index.js": "module.exports = 'ran'" }, "console.log(require(mount))")).toSpawn("ran");
  });

  test("what findPackageJSON() finds can be loaded", async () => {
    const result = await run(
      {
        "package.json": `{ "name": "pkg" }`,
        "a.cjs": `module.exports = {};`,
        "main.cjs": `
          const { findPackageJSON, createRequire } = require("module");
          const found = findPackageJSON(".", __filename);
          console.log(require(found).name, createRequire(found)("./a.cjs") === require("./a.cjs"));
          import(found, { with: { type: "json" } }).then(it => console.log(it.default.name));`,
      },
      "main.cjs",
    );
    expect(result).toEqual({ stdout: "pkg true\npkg", stderr: "", exitCode: 0 });
  });

  test("a failed resolution is a ResolveMessage with the code, the message and the require stack of Node.js", async () => {
    const result = await run(
      {
        "node_modules/pkg/package.json": `{ "exports": { ".": "./index.js" } }`,
        "main.cjs": `require("./a.cjs");`,
        "a.cjs": `
          for (const id of ["pkg/hidden", "./missing"]) {
            try { require(id); } catch (e) { console.log(e.name, e.code, String(e)); }
          }`,
      },
      "main.cjs",
    );
    expect(result).toEqual({
      stdout:
        `ResolveMessage ERR_PACKAGE_PATH_NOT_EXPORTED Error [ERR_PACKAGE_PATH_NOT_EXPORTED]: Package subpath './hidden' is not defined by "exports" in <dir>/node_modules/pkg/package.json\n` +
        `ResolveMessage MODULE_NOT_FOUND Error: Cannot find module './missing'\nRequire stack:\n- <dir>/a.cjs\n- <dir>/main.cjs`,
      stderr: "",
      exitCode: 0,
    });
  });

  test("--require-module: a module that catches the error about a cycle goes on", async () => {
    const files = {
      "main.cjs": `try { require("./a.mjs"); console.log("loaded"); } catch (e) { console.log(e.code); } exports.done = true;`,
      "a.mjs": `import "./main.cjs";`,
    };
    expect(await run(files, "--require-module", "main.cjs")).toEqual({
      stdout: "ERR_REQUIRE_CYCLE_MODULE",
      stderr: "",
      exitCode: 0,
    });
    expect(await run(files, "main.cjs")).toEqual({ stdout: "loaded", stderr: "", exitCode: 0 });
  });

  test("--require-module: nothing of a graph with top-level await runs", async () => {
    const files = {
      "main.cjs": `try { require("./a.mjs"); } catch (e) { console.log(e.code); }`,
      "a.mjs": `import "./b.cjs"; import "./c.mjs";`,
      "b.cjs": `console.log("b"); exports.b = 1;`,
      "c.mjs": `console.log("c"); await 0;`,
    };
    expect(await run(files, "--require-module", "main.cjs")).toEqual({
      stdout: "ERR_REQUIRE_ASYNC_MODULE",
      stderr: "",
      exitCode: 0,
    });
  });

  test("--frozen-intrinsics freezes after the preloads", async () => {
    const files = { "polyfill.cjs": `Array.prototype.polyfilled = 1;` };
    const script = `console.log([].polyfilled, Object.isFrozen(Array.prototype))`;
    expect(await run(files, "--no-warnings", "--frozen-intrinsics", "-r", "./polyfill.cjs", "-e", script)).toEqual({
      stdout: "1 true",
      stderr: "",
      exitCode: 0,
    });
  });

  test("hooks get the name of a builtin module as it is written", async () => {
    const files = {
      "hooks.cjs": `require("node:module").registerHooks({
        resolve(specifier, context, next) {
          if (specifier === "node:own") return { url: "node:os", shortCircuit: true };
          if (specifier.includes("path")) console.log(specifier);
          return next(specifier, context);
        },
      });`,
      "main.mjs": `import "path"; import "node:path/posix"; import os from "node:own"; console.log(typeof os.EOL);`,
    };
    expect(await run(files, "--bun", "node", "--require", "./hooks.cjs", "main.mjs")).toEqual({
      stdout: "path\nnode:path/posix\nstring",
      stderr: "",
      exitCode: 0,
    });
  });

  test("registerHooks() leaves Bun's loaders to the modules that it does not change", async () => {
    const files = {
      "hooks.mjs": `import { registerHooks } from "node:module";
        registerHooks({ resolve: (s, c, next) => next(s === "alias" ? "./data.toml" : s, c), load: (u, c, next) => next(u, c) });`,
      "data.toml": `a = 1`,
      "view.tsx": `export const n: number = 2;`,
      "main.mjs": `import data from "alias"; import { n } from "./view"; console.log(data.a, n);`,
    };
    expect(await run(files, "--bun", "node", "--import", "./hooks.mjs", "main.mjs")).toEqual({
      stdout: "1 2",
      stderr: "",
      exitCode: 0,
    });
  });

  test.each([
    [[], "undefined false false win32", false],
    [["--bun", "node"], "function true true posix", true],
  ])("registerHooks() and register() are for `node`: %j", async (prefix, stdout, warns) => {
    const files = {
      "hooks.mjs": `export const resolve = (s, c, next) => next(s === "node:path/win32" ? "node:path/posix" : s, c);`,
      "main.mjs": `import * as namespace from "node:module";
        namespace.register("./hooks.mjs", import.meta.url);
        const { sep } = await import("node:path/win32");
        const { registerHooks } = namespace.default;
        console.log(typeof registerHooks, "registerHooks" in namespace, "registerHooks" in namespace.default, sep === "/" ? "posix" : "win32");`,
    };
    const result = await run(files, ...prefix, "main.mjs");
    expect({ ...result, stderr: result.stderr.includes("DEP0205") }).toEqual({ stdout, stderr: warns, exitCode: 0 });
  });

  // .pnp.loader.mjs of Yarn answers this for the entry point.
  test.each([
    ["main.ts", `const n: number = 1; console.log(n, typeof module);`, "1 object"],
    ["main.ts", `import os from "node:os"; const n: number = 1; console.log(n, typeof os);`, "1 object"],
    ["main.js", `import os from "node:os"; console.log(1, typeof os);`, "1 object"],
    ["main.js", `console.log(1, typeof this);`, "1 object"],
  ])("a load hook that says commonjs and gives no source: %s %s", async (name, source, stdout) => {
    const files = {
      "loader.mjs": `export const load = (url, context, next) =>
        url.includes("/main.") ? { format: "commonjs", shortCircuit: true } : next(url, context);`,
      [name]: source,
    };
    expect(await run(files, "--no-warnings", "--experimental-loader", "./loader.mjs", name)).toEqual({
      stdout,
      stderr: "",
      exitCode: 0,
    });
  });

  describe("what loads without module hooks loads with them", () => {
    const passThrough = `resolve: (s, c, next) => next(s, c), load: (u, c, next) => next(u, c)`;
    const files = {
      "loader.mjs": `export const { resolve, load } = { ${passThrough} };`,
      "register.mjs": `import module from "node:module"; module.register("./loader.mjs", import.meta.url);`,
      "register-hooks.cjs": `require("node:module").registerHooks({ ${passThrough} });`,
      "resolve-hook.cjs": `require("node:module").registerHooks({ resolve: (s, c, next) => next(s, c) });`,
      "mock.cjs": `require("node:test").mock.module("./mocked.cjs", { exports: {} });`,
      "mocked.cjs": ``,
      "plugin.cjs": `Bun.plugin({
        name: "plugin",
        setup(build) {
          const text = value => ({ contents: "export default " + JSON.stringify(value), loader: "js" });
          build.module("virtual", () => ({ exports: { default: "virtual" }, loader: "object" }));
          build.onResolve({ filter: /^\\.\\/child$/ }, () => ({ path: "child", namespace: "space" }));
          build.onResolve({ filter: /replaced\\.js$/ }, () => ({ path: __dirname + "/replacement.js" }));
          build.onResolve({ filter: /missing\\.js$/ }, () => ({ path: __dirname + "/missing.js" }));
          build.onLoad({ filter: /^child$/, namespace: "space" }, () => text("child"));
          build.onLoad({ filter: /^parent$/, namespace: "space" }, () => ({ contents: "export { default } from './child'", loader: "js" }));
          build.onResolve({ filter: /^importer$/ }, ({ namespace }) => ({ path: "importer-in-" + namespace, namespace: "space" }));
          build.onLoad({ filter: /^importer-in-/, namespace: "space" }, ({ path }) => text(path));
          build.onLoad({ filter: /^requires$/, namespace: "space" }, () => ({ contents: "export default require('importer').default", loader: "js" }));
          build.onLoad({ filter: /^json$/, namespace: "space" }, () => ({ contents: '{ "named": "named" }', loader: "json" }));
          build.onLoad({ filter: /^names$/, namespace: "space" }, () => ({ contents: "export { named as default } from 'space:json'", loader: "js" }));
          build.onLoad({ filter: /missing\\.js$/ }, () => text("missing"));
          build.onLoad({ filter: /\\.svelte$/ }, () => text("svelte"));
        },
      });`,
      "replaced.js": `export default "replaced";`,
      "replacement.js": `export default "replacement";`,
      "component.svelte": `<p>`,
      "macro.ts": `export function macro() { console.log("macro"); return "inlined"; }`,
      "uses-macro.ts": `import { macro } from "./macro.ts" with { type: "macro" }; export default macro();`,
      "image.png": `x`,
      "data.json": `1`,
      "data": `2`,
      "attributes.mjs": `
        import image from "./image.png";
        import json from "./data.json" with { type: "json" };
        import text from "./data.json" with { type: "text" };
        import data from "./data" with { type: "json" };
        import raw from "./replaced.js?é&raw";
        export default [image.endsWith("image.png"), json, text, data, typeof raw].join();`,
      "main.mjs": `
        import { createRequire } from "node:module";
        const require = createRequire(import.meta.url);
        for (const name of [
          "ws", "ws/lib/websocket", "undici", "node-fetch", "isomorphic-fetch", "@vercel/fetch", "utf-8-validate", "abort-controller",
          "next/dist/compiled/ws", "bun", "bun:ffi", "bun:jsc", "bun:sqlite", "bun:test", "node:sys",
        ]) {
          console.log(name, typeof (await import(name)), typeof require(name), require.resolve(name), import.meta.resolve(name));
        }
        for (const load of [async name => require(name), name => import(name)]) {
          for (const name of [
            "virtual", "space:parent", "space:requires", "space:names", "./replaced.js", "./missing.js", "./component.svelte", "./uses-macro.ts", "./attributes.mjs",
            "data:text/javascript,export { default } from 'virtual'",
          ]) {
            console.log((await load(name)).default);
          }
          for (const key in require.cache) delete require.cache[key];
        }`,
    };
    const loaded = [
      "virtual",
      "child",
      "importer-in-space",
      "named",
      "replacement",
      "missing",
      "svelte",
      "macro",
      "inlined",
      "true,1,1,2,string",
      "virtual",
    ];
    const stdout = [
      "ws object function ws ws",
      "ws/lib/websocket object function ws ws",
      "undici object object undici undici",
      "node-fetch object function node-fetch node-fetch",
      "isomorphic-fetch object function isomorphic-fetch isomorphic-fetch",
      "@vercel/fetch object function @vercel/fetch @vercel/fetch",
      "utf-8-validate object function utf-8-validate utf-8-validate",
      "abort-controller object function abort-controller abort-controller",
      "next/dist/compiled/ws object function ws ws",
      "bun object object bun bun",
      "bun:ffi object object bun:ffi bun:ffi",
      "bun:jsc object object bun:jsc bun:jsc",
      "bun:sqlite object object bun:sqlite bun:sqlite",
      "bun:test object object bun:test bun:test",
      "node:sys object object node:sys node:sys",
      ...loaded,
      ...loaded,
    ].join("\n");

    test.each([
      [[]],
      [["--experimental-loader", "./loader.mjs"]],
      [["--experimental-test-module-mocks", "-r", "./mock.cjs"]],
      [["--bun", "node"]],
      [["--bun", "node", "--experimental-loader", "./loader.mjs"]],
      [["--bun", "node", "--experimental-test-module-mocks", "-r", "./mock.cjs"]],
      [["--bun", "node", "--import", "./register.mjs"]],
      [["--bun", "node", "-r", "./register-hooks.cjs"]],
      [["--bun", "node", "-r", "./resolve-hook.cjs"]],
      [["--bun", "node", "--import", "./register.mjs", "-r", "./register-hooks.cjs"]],
    ])("%j", async flags => {
      const env = ["--no-warnings", "-r", "./plugin.cjs"];
      expect(await run(files, ...flags, ...env, "main.mjs")).toEqual({ stdout, stderr: "", exitCode: 0 });
    });

    test("--no-macros", async () => {
      const result = await run(
        files,
        "--no-macros",
        "--no-warnings",
        "--experimental-loader=./loader.mjs",
        "uses-macro.ts",
      );
      expect(result).toEqual({ stdout: "", stderr: expect.stringContaining("Macros are disabled"), exitCode: 1 });
    });

    test("--preload and --tsconfig-override", async () => {
      const result = await run(
        {
          ...files,
          "preload.mjs": `await 1; console.log("preload");`,
          "other.json": `{ "compilerOptions": { "paths": { "@alias": ["./replacement.js"] } } }`,
          "main.mjs": `import value from "@alias"; console.log(value);`,
        },
        ...["--no-warnings", "--experimental-loader=./loader.mjs", "--preload", "./preload.mjs"],
        ...["--tsconfig-override", "./other.json", "main.mjs"],
      );
      expect(result).toEqual({ stdout: "preload\nreplacement", stderr: "", exitCode: 0 });
    });

    test.each([
      [["--experimental-loader=./loader.mjs"]],
      [["--bun", "node", "--experimental-loader=./loader.mjs"]],
      [["--bun", "node", "--import=./register-hooks.mjs"]],
    ])("what is imported as data is loaded as data, whatever format a resolve hook gives: %j", async flags => {
      const result = await run(
        {
          "loader.mjs": `export const resolve = (s, c, next) => next(s, { ...c, importAttributes: {} });`,
          "register-hooks.mjs": `import { registerHooks } from "node:module";
            registerHooks({ resolve: (s, c, next) => ({ ...next(s, c), format: s.includes("main") ? undefined : s.includes("mjs") ? "module" : "commonjs" }) });`,
          "a.mjs": `console.log(1)`,
          "a.cjs": `console.log(2)`,
          "main.mjs": `for (const name of ["./a.mjs", "./a.cjs"]) {
            console.log(await import(name, { with: { type: "json" } }).catch(error => error.name));
            console.log((await import(name, { with: { type: "text" } })).default);
          }`,
        },
        ...[...flags, "--no-warnings", "main.mjs"],
      );
      expect(result).toEqual({
        stdout: "SyntaxError\nconsole.log(1)\nSyntaxError\nconsole.log(2)",
        stderr: "",
        exitCode: 0,
      });
    });

    test("the default load step returns a format that only the hooks know", async () => {
      const result = await run(
        {
          "a.css": `a {}`,
          "main.mjs": `import { registerHooks } from "node:module";
            registerHooks({
              load(url, context, next) {
                const { format, source } = next(url, { ...context, format: "custom" });
                return { format: "module", source: "export default " + JSON.stringify(format + " " + source) };
              },
            });
            for (const type of ["css", "json"]) console.log((await import("./a.css", { with: { type } })).default);`,
        },
        ...["--bun", "node", "main.mjs"],
      );
      expect(result).toEqual({ stdout: "custom a {}\ncustom a {}", stderr: "", exitCode: 0 });
    });

    test("a preload that fails to require an asynchronous module runs once", async () => {
      const result = await run(
        {
          ...files,
          "preload.cjs": `console.log("preload"); require("./async.mjs");`,
          "async.mjs": `await 1;`,
          "main.mjs": `console.log("main");`,
        },
        ...["--no-warnings", "--experimental-loader=./loader.mjs", "-r", "./preload.cjs", "main.mjs"],
      );
      expect(result).toEqual({ stdout: "preload", stderr: expect.stringContaining("async.mjs"), exitCode: 1 });
    });

    test("a resolve hook that says that a module is not found has the last word", async () => {
      const result = await run(
        {
          "loader.mjs": `export function resolve(specifier, context, next) {
            if (specifier === "./a.mjs") throw Object.assign(new Error("hidden"), { code: "ERR_MODULE_NOT_FOUND" });
            return next(specifier === "./b.mjs" ? "./missing.mjs" : specifier, context);
          }`,
          "a.mjs": ``,
          "b.mjs": ``,
          "main.mjs": `for (const name of ["./a.mjs", "./b.mjs"]) await import(name).catch(error => console.log(error.code));`,
        },
        ...["--no-warnings", "--experimental-loader=./loader.mjs", "main.mjs"],
      );
      expect(result).toEqual({ stdout: "ERR_MODULE_NOT_FOUND\nERR_MODULE_NOT_FOUND", stderr: "", exitCode: 0 });
    });

    test("hooks and mock.module() can replace a builtin module of Bun", async () => {
      const result = await run(
        {
          ...files,
          "main.cjs": `
            require("node:module").registerHooks({
              load: (url, context, next) =>
                url === "bun:node-fetch" ? { format: "commonjs", source: "exports.a = 1", shortCircuit: true } : next(url, context),
            });
            (async () => {
              console.log(require("node-fetch").a, (await import("node-fetch")).a);
              for (const name of ["ws", "bun:sqlite", "virtual", "sys"]) {
                const mock = require("node:test").mock.module(name, { exports: { a: 2 } });
                console.log(require(name).a, (await import(name)).a);
                mock.restore();
                console.log(require(name).a, (await import(name)).a);
              }
            })();`,
        },
        ...["--bun", "node", "--no-warnings", "--experimental-test-module-mocks", "-r", "./plugin.cjs", "main.cjs"],
      );
      const mockedAndRestored = "\n2 2\nundefined undefined";
      expect(result).toEqual({ stdout: "1 1" + mockedAndRestored.repeat(4), stderr: "", exitCode: 0 });
    });
  });

  test("a resolve hook sees the imports of a file that is in the compile cache", async () => {
    const result = await run(
      {
        "hooks.cjs": `require("module").registerHooks({ resolve(s, c, next) { if (s === "os") console.log("os"); return next(s, c); } });`,
        "cached.ts": `import os from "os"; const a: string = typeof os; console.log(a);`,
        "main.cjs": `for (const flags of [[], ["-r", "./hooks.cjs"], []]) {
          const env = { ...process.env, NODE_COMPILE_CACHE: "cache" };
          require("child_process").spawnSync(process.execPath, [...flags, "cached.ts"], { env, stdio: "inherit" });
        }`,
      },
      ...["--bun", "node", "main.cjs"],
    );
    expect(result).toEqual({ stdout: "object\nos\nobject\nobject", stderr: "", exitCode: 0 });
  });

  test("a load hook can give JSON as a string with a byte order mark", async () => {
    const result = await run(
      {
        "a.json": ``,
        "b.json": ``,
        "main.cjs": `
          require("module").registerHooks({
            load: (url, context, next) =>
              url.endsWith(".json") ? { format: "json", source: "\\ufeff1", shortCircuit: true } : next(url, context),
          });
          import("./a.json", { with: { type: "json" } }).then(a => console.log(a.default, require("./b.json")));`,
      },
      ...["--bun", "node", "main.cjs"],
    );
    expect(result).toEqual({ stdout: "1 1", stderr: "", exitCode: 0 });
  });

  test("punycode is deprecated outside of node_modules only", async () => {
    const files = {
      "node_modules/p/index.js": `module.exports = typeof require("punycode").toASCII`,
      "dependency.cjs": `process.on("warning", w => console.log(w.code)); console.log(require("p"));`,
      "own.cjs": `process.on("warning", w => console.log(w.code)); require("punycode");`,
    };
    expect(await run(files, "dependency.cjs")).toEqual({ stdout: "function", stderr: "", exitCode: 0 });
    expect(await run(files, "--no-warnings", "own.cjs")).toEqual({ stdout: "DEP0040", stderr: "", exitCode: 0 });
  });
});

test.concurrent.each(["a.cts", "a.mts"])(
  "bun, node and their Workers all find %s transpiled in the compile cache",
  async file => {
    using dir = tempDir("compile-cache-worker", {
      [file]: `const a: number = 1; if (a) { console.log("ran"); }`,
      "main.cjs": `require("./${file}"); new Worker("./${file}");`,
    });
    const [miss, hit] = ["no transpile cache", "retrieving transpile cache"];
    for (const [argv0, ...lookups] of [
      ["node", miss, miss],
      ["bun", miss, hit],
      ["node", hit, hit],
      ["bun", hit, hit],
    ]) {
      await using proc = Bun.spawn({
        cmd: [bunExe(), "main.cjs"],
        argv0,
        cwd: String(dir),
        env: { ...bunEnv, NODE_COMPILE_CACHE: path.join(String(dir), "cache"), NODE_DEBUG_NATIVE: "COMPILE_CACHE" },
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, lookups: stderr.match(/\w+ transpile cache/g), exitCode }).toEqual({
        stdout: "ran\nran\n",
        lookups,
        exitCode: 0,
      });
    }
  },
);

test.concurrent("as node, --require-module finds export names in code, and not in comments or literals", async () => {
  using dir = tempDir("static-exports", {
    "a.cjs": [
      "// exports.line = 1",
      "/* exports.block = 1 */ 'exports.string = 1'; /[/`] exports.regexp = 1/;",
      "() => { `exports.template = ${exports.a = 1} exports.tail = 1`; other.exports.member = 1; exports.compared == 1; };",
      "() => { module.exports['b c'] = 4 / 2; module.exports = require('./b.cjs'); };",
    ].join("\n"),
    "b.cjs": "exports.d = 1; module.exports = require('./a.cjs'); // exports['",
    "main.mjs": `import * as a from "./a.cjs"; console.log(Object.keys(a).join());`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--require-module", "main.mjs"],
    argv0: "node",
    cwd: String(dir),
    env: bunEnv,
  });
  expect(await proc.stdout.text()).toBe("a,b c,d,default,module.exports\n");
  expect(await proc.exited).toBe(0);
});

describe.concurrent("a repeated require()", () => {
  const files = {
    "node_modules/pkg/package.json": `{"exports":{"custom":"./custom.js","default":"./default.js"}}`,
    "node_modules/pkg/custom.js": `module.exports = "custom"`,
    "node_modules/pkg/default.js": `module.exports = "default"`,
    "a.js": `module.exports = "a" + (globalThis.loads = (globalThis.loads ?? 0) + 1)`,
    "b.js": `module.exports = "b"`,
    "sub/a.js": `module.exports = "sub"`,
    "c/index.js": `module.exports = "folder"`,
  };
  const prelude = `const Module = require("module"), fs = require("fs"), path = require("path");
    const a = path.resolve("a.js"), b = path.resolve("b.js");
    const attempt = f => { try { return f() } catch (e) { return e.code ?? e.name } };
    const repeat = (id = "./a", load = require) => [...new Set([1, 2, 3].map(() => attempt(() => load(id))))].join();
    const rereadFolder = () => repeat("./missing");`;

  test.each(
    [
      ["a deleted entry", `delete require.cache[a]; return repeat()`, "a2"],
      ["a collected entry", `delete require.cache[a]; module.children = []; Bun.gc(true); return repeat()`, "a2"],
      ["an entry replaced by an object", `require.cache[a] = { exports: "fake" }; return repeat()`, "fake"],
      ["an entry replaced by a module", `require(b); require.cache[a] = require.cache[b]; return repeat()`, "b"],
      ["replaced exports", `require.cache[a].exports = "new"; return repeat()`, "new"],
      ["emptied children", `module.children.length = 0; repeat(); return module.children.length`, "1"],
      ["a loaded module whose file is gone", `fs.rmSync(a); rereadFolder(); return repeat()`, "a1"],
      [
        "a new file after the entry is deleted and loaded again",
        `repeat("./c");
      fs.writeFileSync("c.js", "module.exports = 'file'");
      rereadFolder();
      delete require.cache[path.resolve("c/index.js")];
      require("./c/index.js");
      return repeat("./c")`,
        "file",
      ],
      [
        "a new file after what require.resolve() answers is deleted",
        `repeat("./c");
      fs.writeFileSync("c.js", "module.exports = 'file'");
      rereadFolder();
      delete require.cache[require.resolve("./c")];
      return repeat("./c")`,
        "file",
      ],
      ["module.filename", `module.filename = path.resolve("sub/x.js"); return repeat()`, "sub"],
      ["chdir without a filename", `module.filename = "x"; repeat(); process.chdir("sub"); return repeat()`, "sub"],
      ["another requirer", `return repeat("./a", Module.createRequire(path.resolve("sub/x.js")))`, "sub"],
      ["paths", `return repeat("./a", id => module.require(id, { paths: [path.resolve("sub")] }))`, "sub"],
      ["a query", `return repeat("./a?x") + repeat()`, "a2a1"],
      [
        "Module._resolveFilename",
        `const original = Module._resolveFilename;
      Module._resolveFilename = () => b;
      const patched = repeat();
      Module._resolveFilename = original;
      return patched + repeat()`,
        "ba1",
      ],
      [
        "Module.prototype.require that calls a patched Module._load",
        `const original = Module._load;
      Module._load = (id, parent) => original(id, parent) + original("./b", parent);
      Module.prototype.require = function (id) { return Module._load(id, this) };
      return repeat()`,
        "a1b",
      ],
      [
        "a resolve hook",
        `const hooks = Module.registerHooks({ resolve: (id, context, next) => next("./b", context) });
      const hooked = repeat();
      hooks.deregister();
      return hooked + repeat()`,
        "ba1",
      ],
      [
        "the conditions of a resolve hook",
        `repeat("pkg");
      Module.registerHooks({ resolve: (id, context, next) => next(id, { ...context, conditions: ["custom"] }) });
      return repeat("pkg")`,
        "custom",
      ],
      [
        "an onResolve plugin",
        `Bun.plugin({ setup: build => void build.onResolve({ filter: /a$/ }, () => ({ path: b })) });
      const redirected = repeat();
      Bun.plugin.clearAll();
      return redirected + repeat()`,
        "ba1",
      ],
      [
        "a virtual module",
        `repeat("pkg");
      Bun.plugin({ setup: build => void build.module("pkg", () => ({ loader: "object", exports: { x: "virtual" } })) });
      return repeat("pkg", id => require(id).x)`,
        "virtual",
      ],
      [
        "mock.module of bun:test",
        `require("bun:test").mock.module(a, () => ({ x: "mock" })); return repeat("./a", id => require(id).x)`,
        "mock",
      ],
      [
        "mock.module of node:test",
        `const mock = require("node:test").mock.module("./a.js", { exports: { default: "mock" } });
      const mocked = repeat();
      mock.restore();
      return mocked + repeat()`,
        "mocka1",
        ["--experimental-test-module-mocks"],
      ],
      [
        "a revoked blob: URL",
        `const url = URL.createObjectURL(new Blob(["module.exports = 1"]));
      const before = repeat(url);
      URL.revokeObjectURL(url);
      return before + repeat(url)`,
        "1MODULE_NOT_FOUND",
      ],
      [
        "a dropped permission",
        `process.permission.drop("fs.read"); const loaded = repeat(); delete require.cache[a]; return loaded + repeat()`,
        "a1ERR_ACCESS_DENIED",
        ["--permission", "--allow-fs-read=*"],
      ],
    ].map(([name, body, expected, flags = []]) => [name, body, expected, flags]),
  )("respects %s", async (_, body, expected, flags) => {
    using dir = tempDir("repeated-require", {
      ...files,
      "main.cjs": `${prelude} console.log(repeat(), String((() => { ${body} })()));`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "--no-warnings", ...flags, "main.cjs"],
      argv0: body.includes("registerHooks") ? "node" : "bun",
      cwd: String(dir),
      env: bunEnv,
    });
    expect(await proc.stdout.text()).toBe(`a1 ${expected}\n`);
    expect(await proc.exited).toBe(0);
  });

  test("respects --hot, also in a function that outlives the reload", async () => {
    using dir = tempDir("repeated-require-hot", {
      ...files,
      "main.cjs": `${prelude}
        console.log((globalThis.firstRepeat ??= repeat)(), repeat());
        if (repeat !== firstRepeat) process.exit(0);
        setInterval(() => fs.appendFileSync(a, ";"), 20);`,
    });
    await using proc = Bun.spawn({ cmd: [bunExe(), "--hot", "main.cjs"], cwd: String(dir), env: bunEnv });
    expect(await proc.stdout.text()).toBe("a1 a1\na2 a2\n");
    expect(await proc.exited).toBe(0);
  });
});

describe.concurrent("CommonJS as node", () => {
  const strict = ["--require-module"];
  const late = "globalThis.f = () => { exports.late = 1 };";
  const names = (id = "./a.cjs") =>
    `import("${id}").then(m => Object.keys(m).filter(k => k !== "module.exports").join())`;
  const large = `(globalThis.seen ??= []).push(typeof this); //${Buffer.alloc(60_000, "x")}`;
  const home = { ".node_modules/foo.js": "module.exports = 'home'", "node_modules/.keep": "" };

  async function runWithRegistry(argv0, files) {
    const requests = [];
    using registry = Bun.serve({
      port: 0,
      fetch(request) {
        requests.push(new URL(request.url).pathname);
        return new Response(null, { status: 404 });
      },
    });
    using dir = autoInstallTempDir("find-path-registry", files);
    await using proc = Bun.spawn({
      cmd: [bunExe(), "main.cjs"],
      argv0,
      cwd: String(dir),
      env: {
        ...bunEnv,
        BUN_CONFIG_REGISTRY: registry.url.href,
        BUN_INSTALL_CACHE_DIR: path.join(String(dir), "cache"),
      },
    });
    return { stdout: await proc.stdout.text(), requests: [...new Set(requests)], exitCode: await proc.exited };
  }

  describe.each(["node", "bun"])("started as %s", argv0 => {
    test.each([
      ["module.paths", { "node_modules/.keep": "" }],
      ["module.paths", {}],
      ["[__dirname]", {}],
    ])("_findPath asks no registry: %s %j", async (paths, files) => {
      const main = `console.log(require("module")._findPath("foo", ${paths}))`;
      expect(await runWithRegistry(argv0, { ...files, "main.cjs": main })).toEqual({
        stdout: "false\n",
        requests: [],
        exitCode: 0,
      });
    });
  });

  test.each([
    ["bun", ""],
    ["bun", `Module._findPath("foo", module.paths); Module._findPath("foo", [__dirname]);`],
    ["bun", `const original = Module._resolveFilename; Module._resolveFilename = (...args) => original(...args);`],
    ["node", `Module.registerHooks({ resolve: (specifier, context, next) => next(specifier, context) });`],
    ["bun", `Module.register("data:text/javascript,export const resolve = (s, c, next) => next(s, c)");`],
  ])("require() as %s still auto-installs after %j", async (argv0, setup) => {
    const main = `const Module = require("module"); ${setup} try { require("foo") } catch (e) { console.log(e.code) }`;
    expect(await runWithRegistry(argv0, { "main.cjs": main })).toEqual({
      stdout: "MODULE_NOT_FOUND\n",
      requests: ["/foo"],
      exitCode: 0,
    });
  });

  test.each([
    ["node", [], "found true"],
    ["node", ["--no-global-search-paths"], "MODULE_NOT_FOUND false"],
    ["bun", [], "found true"],
  ])("NODE_PATH of %s %j", async (argv0, flags, expected) => {
    using dir = tempDir("node-path-flag", {
      "node_modules/.keep": "",
      "modules/foo.js": `module.exports = "found"`,
      "main.cjs": `let foo; try { foo = require("foo") } catch (e) { foo = e.code }
        console.log(foo, !!require("module")._findPath("foo", require.resolve.paths("foo")));`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...flags, "main.cjs"],
      argv0,
      cwd: String(dir),
      env: { ...bunEnv, NODE_PATH: "modules" },
    });
    expect(await proc.stdout.text()).toBe(expected + "\n");
    expect(await proc.exited).toBe(0);
  });

  test.each(["modules", "made/later", ".node_modules"])(
    "a package installed in %s after a failed lookup",
    async folder => {
      using dir = tempDir("installed-later", {
        "node_modules/.keep": "",
        "modules/.keep": "",
        ".node_modules/.keep": "",
        "store/index.js": "",
        "main.cjs": `const fs = require("fs"), path = require("path");
        const at = file => path.join(__dirname, ${JSON.stringify(folder)}, file);
        const find = name => { try { return require.resolve(name) } catch (e) { return e.code } };
        for (const [name, file] of [["a", "a/index.js"], ["begun", "begun/index.js"], ["c/d/e", "c/d/e.js"], ["@f/g", "@f/g/index.js"]]) {
          if (name === "begun") fs.mkdirSync(at(name));
          const before = [find(name), find(name)];
          fs.mkdirSync(path.dirname(at(file)), { recursive: true });
          fs.writeFileSync(at(file), "");
          console.log(name, ...before, find(name) === at(file));
        }
        const before = [find("link"), find("link")];
        fs.symlinkSync(path.join(__dirname, "store"), at("link"), "junction");
        console.log("link", ...before, find("link") === path.join(__dirname, "store", "index.js"));`,
      });
      const NODE_PATH = ["modules", "made/later"].join(path.delimiter);
      await using proc = Bun.spawn({
        cmd: [bunExe(), "main.cjs"],
        // The global folders are only searched as node.
        argv0: folder === ".node_modules" ? "node" : "bun",
        cwd: String(dir),
        env: { ...bunEnv, HOME: String(dir), USERPROFILE: String(dir), NODE_PATH },
      });
      expect((await proc.stdout.text()).trim().split("\n")).toEqual(
        ["a", "begun", "c/d/e", "@f/g", "link"].map(name => `${name} MODULE_NOT_FOUND MODULE_NOT_FOUND true`),
      );
      expect(await proc.exited).toBe(0);
    },
  );

  test.each([
    ["node", [], true],
    ["node", ["--no-global-search-paths"], false],
    ["bun", [], false],
  ])("globalPaths of %s %j", async (argv0, flags, isListed) => {
    using dir = tempDir("global-paths", {
      "main.cjs": `const Module = require("module");
        console.log(JSON.stringify([
          process.execPath,
          Module.globalPaths,
          require.resolve.paths("foo").slice(module.paths.length),
          Module._resolveLookupPaths("foo", { paths: ["own"] }).slice(1),
        ]));`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...flags, "main.cjs"],
      argv0,
      cwd: String(dir),
      env: { ...bunEnv, HOME: String(dir), USERPROFILE: String(dir), NODE_PATH: ["a", "", "b"].join(path.delimiter) },
    });
    const [execPath, ...lists] = await proc.stdout.json();
    const folders = [
      path.join(String(dir), ".node_modules"),
      path.join(String(dir), ".node_libraries"),
      path.resolve(execPath, isWindows ? ".." : "../..", "lib/node"),
    ];
    const expected = isListed ? ["a", "b", ...folders] : [];
    expect(lists).toEqual([expected, expected, expected]);
    expect(await proc.exited).toBe(0);
  });

  for (const [name, flags, files, expression, expected] of [
    [
      "this in .mjs",
      strict,
      { "a.mjs": "globalThis.seen = String(this)" },
      `import("./a.mjs").then(() => seen)`,
      "undefined",
    ],
    [
      "cache of .mjs and .js",
      strict,
      {
        "node_modules/p/package.json": `{"type":"module"}`,
        "node_modules/p/x.mjs": large,
        "node_modules/p/x.js": large,
      },
      `import("p/x.js").then(() => import("p/x.mjs")).then(() => seen[1])`,
      "undefined",
    ],
    ["global folders", [], home, `require("foo")`, "home"],
    ["--no-global-search-paths", ["--no-global-search-paths"], home, `require("foo")`, "MODULE_NOT_FOUND"],
    ["_findPath", [], home, `require("module")._findPath("foo", module.paths)`, "false"],
    [
      "import statement",
      ["--no-require-module"],
      { "a.js": "import fs from 'fs'; fs.x;" },
      `require("./a.js")`,
      "Cannot use import statement outside a module",
    ],
    [
      "hashbang",
      strict,
      { "a.cjs": "#!/bin/node\nthrow new Error('own')" },
      `import("./a.cjs").catch(() => require("./a.cjs"))`,
      "own",
    ],
    [
      "load hook",
      strict,
      { "a.cjs": "exports.old = 1" },
      `require("module").registerHooks({ load: () => ({ format: "commonjs", shortCircuit: true, source: "${late}" }) }), ${names()}`,
      "default,late",
    ],
    [
      ".cjs with an export",
      ["--no-require-module"],
      { "a.cjs": "export const a = 1" },
      `require("./a.cjs")`,
      "Unexpected token 'export'",
    ],
    [
      "unreadable .cjs",
      strict,
      { "a.cjs": "export const a = 1" },
      `await import("./a.cjs"), require("fs").rmSync("a.cjs"), require("fs").mkdirSync("a.cjs"), require("./a.cjs")`,
      "EISDIR",
    ],
    [".ts", strict, { "a.ts": `let n: number; ${late}` }, names("./a.ts"), "default,late"],
    [
      ".cts after require()",
      strict,
      { "a.cts": `let n: number = 1; n! / 2; // exports.old = 1\n() => { return!/[/*]/.test("") }; ${late}` },
      `require("./a.cts"), ${names("./a.cts")}`,
      "default,late",
    ],
    [".jsx", strict, { "a.jsx": late }, names("./a.jsx"), "default,late"],
    ["query", strict, { "a.cjs": late }, names("./a.cjs?v=1"), "default,late"],
    ["--permission", [...strict, "--permission", "--allow-fs-read=*"], { "a.cjs": late }, names(), "default,late"],
    [
      "accessor",
      strict,
      {
        "a.cjs": "let v; Object.defineProperty(exports, 'n', { get() { return v }, set(x) { v = x } }); exports.n = 3",
      },
      `import("./a.cjs").then(m => m.n)`,
      "3",
    ],
    [
      "division or regexp",
      strict,
      {
        "a.cjs": `let i = 0; i++ / 2; // exports.old = 1\ni.in / 2; // exports.old = 1\nif (i) /[/*]/.test(''); void /[/*]/; ${late}`,
      },
      names(),
      "default,late",
    ],
    [
      "computed require",
      strict,
      { "a.cjs": "module.exports = require('./d/' + 'x')", "d/x.js": "", "d/index.js": late },
      names(),
      "default",
    ],
  ]) {
    test(name, async () => {
      using dir = tempDir("commonjs-as-node", {
        ...files,
        "main.cjs": `(async () => (${expression}))().catch(e => e.code ?? e.message).then(console.log)`,
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "--no-warnings", ...flags, "main.cjs"],
        argv0: "node",
        cwd: String(dir),
        env: {
          ...bunEnv,
          HOME: String(dir),
          USERPROFILE: String(dir),
          BUN_RUNTIME_TRANSPILER_CACHE_PATH: path.join(String(dir), "cache"),
        },
      });
      expect(await proc.stdout.text()).toBe(expected + "\n");
      expect(await proc.exited).toBe(0);
    });
  }
});

test.concurrent.each([
  ["", ["--no-require-module", "--require-module"], "loaded"],
  ["", ["--no-experimental-require-module", "--experimental-require-module"], "loaded"],
  ["", ["--require-module", "--no-experimental-require-module"], "ERR_REQUIRE_ESM"],
  ["--no-require-module", ["--require-module"], "loaded"],
  ["--require-module", ["--no-require-module"], "ERR_REQUIRE_ESM"],
])("the last flag wins with NODE_OPTIONS=%j and %j", async (NODE_OPTIONS, flags, stdout) => {
  using dir = tempDir("require-module-order", {
    "main.cjs": `try { console.log(require("./a.mjs").default); } catch (e) { console.log(e.code); }`,
    "a.mjs": `export default "loaded";`,
  });
  const result = await bunRun([...flags, path.join(String(dir), "main.cjs")], { NODE_OPTIONS });
  expect(result).toMatchObject({ stdout, stderr: "", exitCode: 0 });
});

// Not concurrent: the edit has to come while the Worker parses.
test("the compile cache does not run the old output of a TypeScript file that is edited while a Worker loads it", async () => {
  const padding = isDebug ? 2e5 : isASAN ? 2e6 : 1e7;
  using dir = tempDir("compile-cache-edit", {
    // Slow to parse, so that the Worker stores its output last.
    "a.cts": `${Buffer.alloc(padding, "type T=1;\n")}module.exports = "old";`,
    "main.cjs": `new Worker("./a.cts"); require("fs").readFileSync(0); console.log(require("./a.cts"));`,
    "next.cjs": `console.log(require("./a.cts"));`,
  });
  const cwd = String(dir);
  const env = { ...bunEnv, NODE_COMPILE_CACHE: path.join(cwd, "cache") };
  await using first = Bun.spawn({
    cmd: [bunExe(), "main.cjs"],
    cwd,
    env: { ...env, NODE_DEBUG_NATIVE: "COMPILE_CACHE" },
    stdin: "pipe",
    stderr: "pipe",
  });
  let log = "";
  let isEdited = false;
  for await (const chunk of first.stderr) {
    log += Buffer.from(chunk);
    if (isEdited || !log.includes("no transpile cache")) continue;
    isEdited = true;
    await Bun.write(path.join(cwd, "a.cts"), `/*${Buffer.alloc(padding - 4, " ")}*/module.exports = "new";`);
    await first.stdin.end();
  }
  expect(await Promise.all([first.stdout.text(), first.exited]), log).toEqual(["new\n", 0]);

  await using next = Bun.spawn({ cmd: [bunExe(), "next.cjs"], cwd, env });
  expect(await Promise.all([next.stdout.text(), next.exited])).toEqual(["new\n", 0]);
});
