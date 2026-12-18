import { describe, expect, test } from "bun:test";
import {
  bunEnv,
  bunExe,
  isArm64,
  isASAN,
  isBroken,
  isCI,
  isDebug,
  isIntelMacOS,
  isLinux,
  isMacOS,
  isMusl,
  isWindows,
  tempDir,
  withoutAsanQuarantine,
} from "harness";
import { join } from "path";

// What each leak test below does on a debug build. One load of their larger modules takes 0.3 to 1.4 s there, so the
// loops that the other builds run would take 96 to 237 s, and RSS moves by up to 12 MB with nothing leaking. No CI
// lane is a debug build. So a child loads the module a few times, and three things are checked:
// - every load evaluated the module again, and every delete took it out of require.cache;
// - the loads left no module cells behind;
// - with ASAN on Linux, where this was measured (other debug builds stop at the two checks above): a child that loads
//   the module `many` times holds no more memory at its exit than a child that loads it `few` times. `atexit=1`
//   prints what the sanitizer's allocator gave out and took back, and `Malloc=1` sends JavaScriptCore's memory
//   through it. A leak of 5 MiB over the `many - few` loads always shows. The leak that each test was written for is
//   that much or more.
async function expectNoLeakOnDebug(
  kind: "require" | "import",
  // A file next to this one, or the files of a directory whose index.js is the module.
  source: string | { "index.js": string },
  [few, many]: [number, number],
  ...flags: string[]
) {
  using dir = typeof source === "string" ? undefined : tempDir("require-cache-debug", source);
  const target = dir ? join(String(dir), "index.js") : join(import.meta.dir, source);
  const exact = isASAN && isLinux;
  const env = {
    ...bunEnv,
    // `bun test` does not kill the children of a test that times out in a concurrent group.
    BUN_FEATURE_FLAG_NO_ORPHANS: "1",
    ...(exact && {
      Malloc: "1",
      // It would free the string, and whatever a module left behind that the VM still points to.
      BUN_DESTRUCT_VM_ON_EXIT: undefined,
      // LeakSanitizer is not the judge: it sees only what nothing points to any more.
      ASAN_OPTIONS: `${bunEnv.ASAN_OPTIONS}:detect_leaks=0:atexit=1`,
    }),
  };
  // Runs one child and returns how many MiB it held at its exit.
  async function run(loads: number, ...held: string[]) {
    const fixture = join(import.meta.dir, "require-cache-reload-loop-fixture.cjs");
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...flags, fixture, kind, target, String(loads), ...held],
      env,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    // The statistics are the last thing on stderr.
    const [said, statistics = ""] = stderr.split("AddressSanitizer exit stats:");
    const live = /Stats: (\d+)M malloced.*?Stats: (\d+)M freed/s.exec(statistics);
    expect({ stdout, stderr: said, exitCode, statistics: live !== null }).toEqual({
      stdout: JSON.stringify({ loads, fresh: loads, cached: loads, evicted: loads, cells: {} }) + "\n",
      stderr: "",
      exitCode: 0,
      statistics: exact,
    });
    return live ? Number(live[1]) - Number(live[2]) : 0;
  }
  if (!exact) {
    await run(many);
    return;
  }
  // The first child also holds a string: a reading that cannot see JavaScriptCore's memory does not show it.
  const heldMiB = 6;
  const [afterMany, afterFew] = await Promise.all([run(many, String(heldMiB * 1024 * 1024)), run(few)]);
  // Each of the four numbers is cut to whole MiB, so the difference is less than 2 MiB off. Without the string it
  // is 2 at most.
  expect(afterMany - afterFew).toBeWithin(heldMiB - 2, heldMiB + 3);
}

describe.concurrent("require.cache", () => {
  test("require.cache is not an empty object literal when inspected", () => {
    const inspected = Bun.inspect(require.cache);
    expect(inspected).not.toBe("{}");
    expect(inspected).toContain("Module {");
  });

  // This also tests __dirname and __filename
  test("require.cache", async () => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "run", join(import.meta.dir, "require-cache-fixture.cjs")],
      env: bunEnv,
      stderr: "inherit",
    });

    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);

    expect(stdout.trim()).toEndWith("--pass--");
    expect(exitCode).toBe(0);
  });

  // https://github.com/oven-sh/bun/issues/5188
  // msgpackr-extract has no prebuilt binary for win32-arm64, so it's unavailable there
  test.skipIf(isWindows && isArm64)("require.cache does not include unevaluated modules", async () => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "run", join(import.meta.dir, "require-cache-bug-5188.js")],
      env: bunEnv,
      stderr: "inherit",
    });

    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);

    expect(stdout.trim()).toEndWith("--pass--");
    expect(exitCode).toBe(0);
  });

  test("listing require.cache does not create a namespace object for each ES module", async () => {
    using dir = tempDir("require-cache-esm-namespaces", {
      "a.mjs": `export const a = 1;`,
      "b.mjs": `import { a } from "./a.mjs"; export const b = a + 1;`,
      "index.mjs": `
        import { heapStats } from "bun:jsc";
        import { b } from "./b.mjs";
        import { join } from "node:path";
        const namespaces = () => heapStats().objectTypeCounts.ModuleNamespaceObject ?? 0;
        const aPath = join(import.meta.dir, "a.mjs");
        const before = namespaces();
        const keys = Object.keys(require.cache)
          .filter(key => key.startsWith(import.meta.dir))
          .map(key => key.slice(import.meta.dir.length + 1))
          .sort();
        const has = aPath in require.cache;
        const descriptor = Object.getOwnPropertyDescriptor(require.cache, aPath);
        const createdByListing = namespaces() - before;
        const { a } = require.cache[aPath].exports;
        const createdByGet = namespaces() - before - createdByListing;
        // The key is now in both tables; it is still listed once.
        const listedAfterGet = Object.keys(require.cache).filter(key => key === aPath).length;
        console.log(JSON.stringify({ b, keys, has, descriptor, createdByListing, a, createdByGet, listedAfterGet }));
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "index.mjs"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({
      stdout: JSON.stringify({
        b: 2,
        keys: ["a.mjs", "b.mjs"],
        has: true,
        descriptor: { writable: false, enumerable: true, configurable: true },
        createdByListing: 0,
        a: 1,
        createdByGet: 1,
        listedAfterGet: 1,
      }),
      stderr: "",
      exitCode: 0,
    });
  });

  test("a specifier imported under two import attribute types is one key of require.cache", async () => {
    using dir = tempDir("require-cache-esm-attribute-types", {
      "a.mjs": `export const a = 1;`,
      "data.json": `{"x":1}`,
      // Never imported as JavaScript.
      "only.json": `{"y":2}`,
      "index.mjs": `
        import { join } from "node:path";
        import { a } from "./a.mjs";
        import text from "./a.mjs" with { type: "text" };
        import data from "./data.json";
        import sameData from "./data.json" with { type: "json" };
        import only from "./only.json" with { type: "json" };
        import onlyText from "./only.json" with { type: "text" };
        const keys = Object.keys(require.cache)
          .filter(key => key.startsWith(import.meta.dir))
          .map(key => key.slice(import.meta.dir.length + 1))
          .sort();
        // Every key that is listed is there when asked for by name.
        const present = keys.map(key => join(import.meta.dir, key)).every(key => key in require.cache && require.cache[key]);
        console.log(JSON.stringify({ a, text: text.length > 0, x: data.x + sameData.x, y: only.y, onlyText, keys, present }));
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "index.mjs"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({
      stdout: JSON.stringify({
        a: 1,
        text: true,
        x: 2,
        y: 2,
        onlyText: `{"y":2}`,
        keys: ["a.mjs", "data.json", "only.json"],
        present: true,
      }),
      stderr: "",
      exitCode: 0,
    });
  });

  describe.skipIf(isBroken && isIntelMacOS)("files transpiled and loaded don't leak the output source code", () => {
    test("via require() with a lot of long export names", async () => {
      let text = "";
      for (let i = 0; i < 10000; i++) {
        text += `exports.superDuperExtraCrazyLongNameWowSuchNameLongYouveNeverSeenANameThisLongForACommonJSModuleExport${i} = 1;\n`;
      }
      // v1.1.21 kept 1.8 MB for each load.
      if (isDebug) return expectNoLeakOnDebug("require", { "index.js": text }, [3, 7], "--smol");

      console.log("Text length:", text.length);

      await using dir = tempDir("require-cache-bug-leak-1", {
        "index.js": text,
        "require-cache-bug-leak-fixture.js": `
          const path = require.resolve("./index.js");
          const gc = global.gc || globalThis?.Bun?.gc || (() => {});
          const rss = process.memoryUsage.rss;
          const noChildren = module.children = { indexOf() { return 0; } }; // disable children tracking
          function bust() {
            const mod = require.cache[path];
            if (mod) {
              mod.parent = null;
              mod.children = noChildren;
              delete require.cache[path];
            }
          }

          for (let i = 0; i < 50; i++) {
            require(path);
            bust();
          }
          gc(true);
          const baseline = rss();
          for (let i = 0; i < 500; i++) {
            require(path);
            bust(path);
          }
          gc(true);
          const after = rss();
          const diff = after - baseline;
          console.log("RSS diff", (diff / 1024 / 1024) | 0, "MB");
          console.log("RSS", (diff / 1024 / 1024) | 0, "MB");
          if (diff > ${isASAN ? 400 : 100} * 1024 * 1024) {
            // Bun v1.1.21 reported 844 MB here on macOS arm64.
            throw new Error("Memory leak detected");
          }

          exports.abc = 123;
        `,
      });
      console.log({ dir });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "run", "--smol", join(dir, "require-cache-bug-leak-fixture.js")],
        env: bunEnv,
        stdio: ["inherit", "inherit", "inherit"],
      });

      const exitCode = await proc.exited;
      expect(exitCode).toBe(0);
    }, 60000);

    // The harness turns the transpiler cache off, so each import() parses the module again: ~15ms in release, 115 to
    // 185ms under ASAN, where the full counts are a minute of work. The ASAN counts still leak past the limit with the
    // bug (0.64 and 1.7 MB per import); its quarantine, which holds ~150 MB of what was freed, is off for these two.
    const noQuarantine = {
      ...bunEnv,
      ASAN_OPTIONS: [bunEnv.ASAN_OPTIONS, "quarantine_size_mb=0", "thread_local_quarantine_size_kb=0"]
        .filter(Boolean)
        .join(":"),
    };

    test("via await import() with a lot of function calls", async () => {
      let text = "function i() { return 1; }\n";
      for (let i = 0; i < 20000; i++) {
        text += `i();\n`;
      }
      text += "exports.forceCommonJS = true;\n";
      // v1.1.21 kept 0.7 MB for each load.
      if (isDebug) return expectNoLeakOnDebug("import", { "index.js": text }, [3, 11], "--smol");

      console.log("Text length:", text.length);

      await using dir = tempDir("require-cache-bug-leak-3", {
        "index.js": text,
        "require-cache-bug-leak-fixture.js": `
          const path = require.resolve("./index.js");
          const gc = global.gc || globalThis?.Bun?.gc || (() => {});
          const rss = process.memoryUsage.rss;
          function bust() {
            delete require.cache[path];
          }

          for (let i = 0; i < ${isASAN ? 25 : 100}; i++) {
            await import(path);
            bust();
          }
          gc(true);
          const baseline = rss();
          for (let i = 0; i < ${isASAN ? 150 : 400}; i++) {
            await import(path);
            bust(path);
          }
          gc(true);
          const after = rss();
          const diff = after - baseline;
          console.log("RSS diff", (diff / 1024 / 1024) | 0, "MB");
          console.log("RSS", (diff / 1024 / 1024) | 0, "MB");
          if (diff > 64 * 1024 * 1024) {
            // Bun v1.1.22 reported 1 MB here on macoS arm64.
            // Bun v1.1.21 reported 257 MB here on macoS arm64.
            throw new Error("Memory leak detected");
          }

          export default 123;
        `,
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "run", "--smol", join(dir, "require-cache-bug-leak-fixture.js")],
        env: noQuarantine,
        stdio: ["inherit", "inherit", "inherit"],
      });

      const exitCode = await proc.exited;
      expect(exitCode).toBe(0);
    }, 60000); // takes 4s on an M1 in release build

    test("via import() with a lot of long export names", async () => {
      let text = "";
      for (let i = 0; i < 10000; i++) {
        text += `export const superDuperExtraCrazyLongNameWowSuchNameLongYouveNeverSeenANameThisLongForACommonJSModuleExport${i} = 1;\n`;
      }
      // v1.1.21 kept 1.4 MB for each load.
      if (isDebug) return expectNoLeakOnDebug("import", { "index.js": text }, [3, 7], "--smol");

      await using dir = tempDir("require-cache-bug-leak-4", {
        "index.js": text,
        "require-cache-bug-leak-fixture.js": `
          const path = require.resolve("./index.js");
          const gc = global.gc || globalThis?.Bun?.gc || (() => {});
          const rss = process.memoryUsage.rss;
          function bust() {
            delete require.cache[path];
          }

          // Each import leaves 1.5 MB that the collector does not count, and ASAN gives back what is freed every 5 s.
          async function load(count) {
            for (let i = 1; i <= count; i++) {
              await import(path);
              bust();
              if (i % 10 === 0) gc(true);
            }
          }

          await load(${isASAN ? 40 : 50});
          const baseline = rss();
          await load(${isASAN ? 60 : 250});
          const after = rss();
          const diff = after - baseline;
          console.log("RSS diff", (diff / 1024 / 1024) | 0, "MB");
          console.log("RSS", (diff / 1024 / 1024) | 0, "MB");
          if (diff > 64 * 1024 * 1024) {
            // Bun v1.1.21 reported 423 MB here on macoS arm64.
            // Bun v1.1.22 reported 4 MB here on macoS arm64.
            throw new Error("Memory leak detected");
          }

          export default 124;
        `,
      });
      console.log({ dir });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "run", "--smol", join(dir, "require-cache-bug-leak-fixture.js")],
        env: noQuarantine,
        stdio: ["inherit", "inherit", "inherit"],
      });

      const exitCode = await proc.exited;
      expect(exitCode).toBe(0);
    }, 60000);

    test.todoIf(
      // Flaky specifically on macOS CI, and on musl-aarch64 under ThinLTO +
      // -Zshare-generics where RSS reports ~280 MB for the same workload
      // that measures under 64 MB elsewhere (intermittent).
      isBroken && isCI && (isMacOS || (isMusl && isArm64)),
    )(
      "via require() with a lot of function calls",
      async () => {
        let text = "function i() { return 1; }\n";
        for (let i = 0; i < 20000; i++) {
          text += `i();\n`;
        }
        text += "exports.forceCommonJS = true;\n";
        // v1.1.21 kept 0.7 MB for each load.
        if (isDebug) return expectNoLeakOnDebug("require", { "index.js": text }, [3, 11], "--smol");

        console.log("Text length:", text.length);

        await using dir = tempDir("require-cache-bug-leak-2", {
          "index.js": text,
          "require-cache-bug-leak-fixture.js": `
          const path = require.resolve("./index.js");
          const gc = global.gc || globalThis?.Bun?.gc || (() => {});
          const rss = process.memoryUsage.rss;
          function bust() {
            const mod = require.cache[path];
            if (mod) {
              mod.parent = null;
              mod.children = [];
              delete require.cache[path];
            }
          }

          for (let i = 0; i < ${isASAN ? 25 : 100}; i++) {
            require(path);
            bust();
          }
          gc(true);
          const baseline = rss();
          for (let i = 0; i < ${isASAN ? 150 : 400}; i++) {
            require(path);
            bust(path);
          }
          gc(true);
          const after = rss();
          const diff = after - baseline;
          console.log("RSS diff", (diff / 1024 / 1024) | 0, "MB");
          console.log("RSS", (diff / 1024 / 1024) | 0, "MB");
          if (diff > ${isASAN ? 320 : 64} * 1024 * 1024) {
            // Bun v1.1.22 reported 4 MB here on macoS arm64.
            // Bun v1.1.21 reported 248 MB here on macoS arm64.
            throw new Error("Memory leak detected");
          }

          exports.abc = 123;
        `,
        });
        await using proc = Bun.spawn({
          cmd: [bunExe(), "run", "--smol", join(dir, "require-cache-bug-leak-fixture.js")],
          env: noQuarantine,
          stdio: ["inherit", "inherit", "inherit"],
        });

        const exitCode = await proc.exited;
        expect(exitCode).toBe(0);
      },
      60000,
    ); // takes 4s on an M1 in release build
  });

  describe("files transpiled and loaded don't leak the AST", () => {
    test("via require()", async () => {
      // v1.0.0 kept 20 MB for each load.
      if (isDebug) return expectNoLeakOnDebug("require", "require-cache-bug-leak-fixture-large-ast.js", [3, 7]);
      await using proc = Bun.spawn({
        cmd: [bunExe(), "run", join(import.meta.dir, "require-cache-bug-leak-fixture.js")],
        env: bunEnv,
        stderr: "inherit",
      });

      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);

      expect(stdout.trim()).toEndWith("--pass--");
      expect(exitCode).toBe(0);
    }, 20000);

    test("via import()", async () => {
      // v1.0.0 kept 0.8 MB for each load.
      if (isDebug) return expectNoLeakOnDebug("import", "esm-leak-fixture-large-ast.mjs", [3, 11]);
      await using proc = Bun.spawn({
        cmd: [bunExe(), "run", join(import.meta.dir, "esm-bug-leak-fixture.mjs")],
        env: bunEnv,
        stderr: "inherit",
      });

      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);

      expect(stdout.trim()).toEndWith("--pass--");
      expect(exitCode).toBe(0);
    }, 20000);
  });

  // `delete require.cache[path]` of an ES module evicts its registry entry. A
  // module that is still loading or evaluating is not in require.cache (`in`
  // says false), so deleting it must be a no-op: evicting it mid-load made the
  // next import() of the same path create a second record for it, which the
  // loader's import cache did not expect (segfault at address 0x10 on the
  // next import(), or the module evaluating twice).
  describe("delete require.cache[esm] of a module that is still loading", () => {
    // Every fixture records into one object and prints it once the event loop
    // drains, so the test compares the whole outcome instead of line order.
    const report = `
      const result = (globalThis.__result ??= { evaluated: 0 });
      process.on("beforeExit", () => console.log(JSON.stringify(result)));
      module.exports = result;
    `;

    async function run(dir: string, entry: string) {
      await using proc = Bun.spawn({
        cmd: [bunExe(), entry],
        env: bunEnv,
        cwd: dir,
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { stdout, stderr, exitCode };
    }

    // a.mjs is fetched, then its CommonJS dependency runs before a.mjs evaluates.
    // The dependency evicts a.mjs and imports it again.
    const deleteThenImport = {
      "report.cjs": report,
      "a.mjs": `
        import "./b.cjs";
        export const x = 1;
        globalThis.__result.evaluated++;
      `,
      "b.cjs": `
        const result = require("./report.cjs");
        const key = require("node:path").join(__dirname, "a.mjs");
        result.inCacheBeforeDelete = key in require.cache;
        result.deleted = delete require.cache[key];
        import("./a.mjs").then(
          ns => { result.depImport = ns.x; },
          e => { result.depImport = String(e); },
        );
      `,
      "main.mjs": `
        const ns = await import("./a.mjs");
        globalThis.__result.mainImport = ns.x;
        globalThis.__result.secondImportIsSame = (await import("./a.mjs")) === ns;
      `,
    };

    test("import() of the module from its dependency", async () => {
      using dir = tempDir("require-cache-delete-loading-import", deleteThenImport);
      const { stdout, stderr, exitCode } = await run(String(dir), "main.mjs");
      expect(stderr).toBe("");
      expect(JSON.parse(stdout)).toEqual({
        evaluated: 1,
        inCacheBeforeDelete: false,
        deleted: true,
        mainImport: 1,
        secondImportIsSame: true,
        depImport: 1,
      });
      expect(exitCode).toBe(0);
    });

    test("import() of the module from its dependency, module is the entry point", async () => {
      using dir = tempDir("require-cache-delete-loading-entry", deleteThenImport);
      const { stdout, stderr, exitCode } = await run(String(dir), "a.mjs");
      expect(stderr).toBe("");
      expect(JSON.parse(stdout)).toEqual({ evaluated: 1, inCacheBeforeDelete: false, deleted: true, depImport: 1 });
      expect(exitCode).toBe(0);
    });

    test("require() of the module from its dependency", async () => {
      using dir = tempDir("require-cache-delete-loading-require", {
        ...deleteThenImport,
        "b.cjs": `
          const result = require("./report.cjs");
          const key = require("node:path").join(__dirname, "a.mjs");
          result.deleted = delete require.cache[key];
          result.depRequire = require("./a.mjs").x;
        `,
      });
      const { stdout, stderr, exitCode } = await run(String(dir), "main.mjs");
      expect(stderr).toBe("");
      expect(JSON.parse(stdout)).toEqual({
        evaluated: 1,
        deleted: true,
        depRequire: 1,
        mainImport: 1,
        secondImportIsSame: true,
      });
      expect(exitCode).toBe(0);
    });

    test("while the module's top level is running", async () => {
      using dir = tempDir("require-cache-delete-evaluating", {
        "report.cjs": report,
        "a.mjs": `
          import { createRequire } from "node:module";
          const require = createRequire(import.meta.url);
          require("./c.cjs");
          export const x = 1;
          globalThis.__result.evaluated++;
        `,
        "c.cjs": `
          const result = require("./report.cjs");
          const key = require("node:path").join(__dirname, "a.mjs");
          result.inCacheBeforeDelete = key in require.cache;
          result.deleted = delete require.cache[key];
          import("./a.mjs").then(
            ns => { result.depImport = ns.x; },
            e => { result.depImport = String(e); },
          );
        `,
        "main.mjs": `
          const ns = await import("./a.mjs");
          globalThis.__result.mainImport = ns.x;
        `,
      });
      const { stdout, stderr, exitCode } = await run(String(dir), "main.mjs");
      expect(stderr).toBe("");
      expect(JSON.parse(stdout)).toEqual({
        evaluated: 1,
        inCacheBeforeDelete: false,
        deleted: true,
        mainImport: 1,
        depImport: 1,
      });
      expect(exitCode).toBe(0);
    });

    test("an evaluated module is still evicted", async () => {
      using dir = tempDir("require-cache-delete-evaluated", {
        "report.cjs": report,
        "a.mjs": `
          export const x = 1;
          globalThis.__result.evaluated++;
        `,
        "main.mjs": `
          import { createRequire } from "node:module";
          import { join } from "node:path";
          const require = createRequire(import.meta.url);
          const result = require("./report.cjs");
          const key = join(import.meta.dir, "a.mjs");
          const first = await import("./a.mjs");
          result.inCacheBeforeDelete = key in require.cache;
          result.deleted = delete require.cache[key];
          result.inCacheAfterDelete = key in require.cache;
          result.secondImportIsSame = (await import("./a.mjs")) === first;
        `,
      });
      const { stdout, stderr, exitCode } = await run(String(dir), "main.mjs");
      expect(stderr).toBe("");
      expect(JSON.parse(stdout)).toEqual({
        evaluated: 2,
        inCacheBeforeDelete: true,
        deleted: true,
        inCacheAfterDelete: false,
        secondImportIsSame: false,
      });
      expect(exitCode).toBe(0);
    });
  });

  // These tests are extra slow in debug builds
  describe("files transpiled and loaded don't leak file paths", () => {
    test("via require()", async () => {
      // v1.0.0 kept 11 KB for each load.
      if (isDebug) return expectNoLeakOnDebug("require", "leak-fixture-small-ast.js", [202, 1002], "--smol");
      await using proc = Bun.spawn({
        cmd: [bunExe(), "--smol", "run", join(import.meta.dir, "cjs-fixture-leak-small.js")],
        env: withoutAsanQuarantine(bunEnv),
        stderr: "inherit",
      });

      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);

      expect(stdout.trim()).toEndWith("--pass--");
      expect(exitCode).toBe(0);
    }, 30000);

    test(
      "via import()",
      async () => {
        // v1.0.0 kept 1 KB for each load.
        if (isDebug) return expectNoLeakOnDebug("import", "leak-fixture-small-ast.js", [202, 5402], "--smol");
        await using proc = Bun.spawn({
          cmd: [bunExe(), "--smol", "run", join(import.meta.dir, "esm-fixture-leak-small.mjs")],
          env: withoutAsanQuarantine(bunEnv),
          stderr: "inherit",
        });

        const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);

        expect(stdout.trim()).toEndWith("--pass--");
        expect(exitCode).toBe(0);
      },
      // TODO: Investigate why this is so slow on Windows
      isWindows || isASAN ? 60000 : 30000,
    );
  });
});
