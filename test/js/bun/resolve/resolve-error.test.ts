import { describe, expect, it } from "bun:test";
import {
  bunEnv,
  bunExe,
  isWindows,
  MAX_PATH_BYTES,
  normalizeBunSnapshot,
  tempDir,
  withoutAsanQuarantine,
} from "harness";
import { renameSync } from "node:fs";
import path from "node:path";

describe("ResolveMessage", () => {
  it("carries what the resolver logged while failing as notes", async () => {
    // The resolver records the reason it gave up (here: the dependency's
    // package.json does not parse) in the log of the failing resolve. That
    // used to be discarded, leaving a bare "Cannot find package".
    using dir = tempDir("resolve-error-notes", {
      "index.js": `import "badjson";\n`,
      "node_modules/badjson/package.json": `{ "name": "badjson", "main":\n`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "index.js"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout).toBe("");
    expect(normalizeBunSnapshot(stderr, String(dir))).toMatchInlineSnapshot(`
      "error: Cannot find package 'badjson' from '<dir>/index.js'

      1 | { "name": "badjson", "main":
                                      ^
      note: Unexpected end of file
         at <dir>/node_modules/badjson/package.json:1:29

      Bun v<bun-version>"
    `);
    expect(exitCode).toBe(1);
  });

  it('of a build says why "exports" or "imports" led to no file', async () => {
    const specifiers = [
      ..."/dist/main.js /dist/locales/ca /locales/folder /locales/missing /require /invalid /locales/../x"
        .split(" ")
        .map(subpath => "pkg" + subpath),
      "#missing",
      "not-installed",
    ];
    using dir = tempDir("resolve-error-exports", {
      "entry.js": specifiers.map(specifier => `import "${specifier}";`).join("\n"),
      "package.json": `{ "imports": {} }`,
      "node_modules/pkg/package.json": JSON.stringify({
        exports: {
          ".": "./dist/main.js",
          "./locales/*": "./dist/locales/*",
          "./require": { require: "./dist/main.js" },
          "./invalid": "dist/main.js",
        },
      }),
      "node_modules/pkg/dist/main.js": "",
      "node_modules/pkg/dist/locales/ca.js": "",
      "node_modules/pkg/dist/locales/folder/index.js": "",
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "entry.js"],
      env: bunEnv,
      cwd: String(dir),
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    expect(stderr.match(/^(error|note): .*/gm)!.join("\n")).toMatchInlineSnapshot(`
      "error: Could not resolve: "pkg/dist/main.js"
      note: The path "./dist/main.js" is not exported by "node_modules/pkg/package.json"
      error: Could not resolve: "pkg/dist/locales/ca"
      note: The path "./dist/locales/ca" is not exported by "node_modules/pkg/package.json"
      error: Could not resolve: "pkg/locales/folder"
      note: Importing the directory "./dist/locales/folder" is forbidden by "node_modules/pkg/package.json"
      error: Could not resolve: "pkg/locales/missing"
      note: The module "./dist/locales/missing" that "node_modules/pkg/package.json" names was not found on the file system
      error: Could not resolve: "pkg/require"
      note: None of the conditions for "./require" in "node_modules/pkg/package.json" match the active conditions ("import", "browser", "module", "node-addons", "default")
      error: Could not resolve: "pkg/invalid"
      note: The package target "dist/main.js" in "node_modules/pkg/package.json" is invalid
      error: Could not resolve: "pkg/locales/../x"
      note: The path "./locales/../x" is invalid for "node_modules/pkg/package.json"
      error: Could not resolve: "#missing"
      note: The package import "#missing" is not defined in the "imports" map of "package.json"
      error: Could not resolve: "not-installed". Maybe you need to "bun install"?"
    `);
    expect(exitCode).toBe(1);
  });

  it('of a build about "exports" does not hide a folder that is made later', async () => {
    using dir = tempDir("resolve-error-exports-later", {
      "wrong.js": `import "pkg/dist/index.js";`,
      "right.js": `import "pkg";`,
      "node_modules/pkg/package.json": `{ "exports": "./dist/index.js" }`,
      "built/index.js": "",
    });
    const at = (name: string) => path.join(String(dir), name);
    expect(await Bun.build({ entrypoints: [at("wrong.js")], throw: false })).toMatchObject({ success: false });
    renameSync(at("built"), at("node_modules/pkg/dist"));
    expect(await Bun.build({ entrypoints: [at("right.js")], throw: false })).toMatchObject({ success: true });
  });

  it("position object does not segfault", async () => {
    try {
      await import("./file-importing-nonexistent-file.js");
    } catch (e: any) {
      expect(Bun.inspect(e.position).length > 0).toBe(true);
      expect(e.column).toBeGreaterThanOrEqual(0);
      expect(e.line).toBeGreaterThanOrEqual(0);
    }
  });

  it(".message is modifiable", async () => {
    try {
      await import("./file-importing-nonexistent-file.js");
    } catch (e: any) {
      const orig = e.message;
      expect(() => (e.message = "new message")).not.toThrow();
      expect(e.message).toBe("new message");
      expect(e.message).not.toBe(orig);
    }
  });

  it("has code for esm", async () => {
    try {
      await import("./file-importing-nonexistent-file.js");
    } catch (e: any) {
      expect(e.code).toBe("ERR_MODULE_NOT_FOUND");
    }
  });

  it("has code for require.resolve", () => {
    try {
      require.resolve("./file-importing-nonexistent-file.js");
    } catch (e: any) {
      expect(e.code).toBe("MODULE_NOT_FOUND");
    }
  });

  it("has code for require", () => {
    try {
      require("./file-importing-nonexistent-file.cjs");
    } catch (e: any) {
      expect(e.code).toBe("MODULE_NOT_FOUND");
    }
  });

  it("preserves non-ASCII specifier in .message and .specifier (import)", async () => {
    const spec = "./caf\u00e9-missing-\u{1F389}";
    let err: any;
    try {
      await import(spec);
      expect.unreachable();
    } catch (e) {
      err = e;
    }
    expect(err.name).toBe("ResolveMessage");
    expect(err.specifier).toBe(spec);
    expect(err.message).toContain(spec);
    expect(String(err)).toContain(spec);
    expect(JSON.parse(JSON.stringify(err))).toMatchObject({ specifier: spec });
  });

  it("preserves non-ASCII specifier in .message and .specifier (require node:)", () => {
    const spec = "node:sql\u0131te"; // dotless i U+0131
    let err: any;
    try {
      require(spec);
      expect.unreachable();
    } catch (e) {
      err = e;
    }
    expect(err.code).toBe("ERR_UNKNOWN_BUILTIN_MODULE");
    expect(err.specifier).toBe(spec);
    expect(err.message).toBe(`No such built-in module: ${spec}`);
  });

  it("preserves non-ASCII referrer in .referrer and .message", () => {
    const referrer = "/tmp/caf\u00e9-tr\u00e8s-\u{1F389}/file.js";
    let err: any;
    try {
      Bun.resolveSync("./does-not-exist", referrer);
      expect.unreachable();
    } catch (e) {
      err = e;
    }
    expect(err.referrer).toBe(referrer);
    expect(err.message).toContain(referrer);
  });

  it("preserves non-ASCII in position.lineText and position.file", async () => {
    const lineText = `const caf\u00e9 = 1; import "./na\u00efve-missing.js"; // \u{1F389}`;
    const fileName = "entry-caf\u00e9-\u{1F389}.js";
    using dir = tempDir("resolve-position-utf8", {
      [fileName]: lineText + "\n",
    });
    const result = await Bun.build({ entrypoints: [path.join(String(dir), fileName)], throw: false });
    expect(result.success).toBe(false);
    const log: any = result.logs.find(l => l.name === "ResolveMessage");
    expect(log).toBeDefined();
    expect(log.position.lineText).toBe(lineText);
    expect(path.basename(log.position.file)).toBe(fileName);
    expect(log.specifier).toBe("./na\u00efve-missing.js");
  });

  it("invalid data URL import", async () => {
    expect(async () => {
      // @ts-ignore
      await import("data:Hello%2C%20World!");
    }).toThrow("Cannot resolve invalid data URL");
  });

  it("doesn't crash", async () => {
    expect(async () => {
      // @ts-ignore
      await import(":://filesystem");
    }).toThrow("Cannot find package '::'");
  });

  it("referrer is not freed before it is read", () => {
    // Non-ASCII in the source path forces resolveMaybeNeedsTrailingSlash to
    // allocate a new UTF-8 buffer which is freed on return. ResolveMessage
    // used to borrow that buffer for .referrer, causing a use-after-free
    // when the property was read later.
    let err: any;
    try {
      Bun.resolveSync("./does-not-exist", "/tmp/caf\u00e9-tr\u00e8s-long-\u{1F389}/file.js");
    } catch (e) {
      err = e;
    }
    Bun.gc(true);
    expect(err.referrer).toStartWith("/tmp/caf");
    expect(err.referrer).toEndWith("/file.js");
  });

  it("finalize frees with the same allocator it was created with", () => {
    // ResolveMessage.create() clones the message with the VM's arena
    // allocator but finalize() was freeing it with bun.default_allocator
    // and never destroying the struct itself. Under ASAN with mimalloc's
    // per-heap tracking this surfaced as a flaky use-after-poison in the
    // resolver after many failed require()s + GCs in a long-running
    // process (Fuzzilli REPRL). Use relative specifiers so auto-install
    // does not kick in.
    for (let i = 0; i < 50; i++) {
      let errs: any[] = [];
      for (let j = 0; j < 10; j++) {
        try {
          Bun.resolveSync("./does-not-exist-" + j, import.meta.dir);
        } catch (e) {
          errs.push(e);
        }
      }
      for (const e of errs) {
        void e.message;
        void e.code;
        void e.specifier;
        void e.referrer;
        void e.level;
        void e.importKind;
        void e.position;
        void String(e);
      }
      errs = [];
      Bun.gc(true);
    }
    expect().pass();
  });
});

// These tests reproduce panics where the module resolver wrote past fixed-size
// PathBuffers when given very long import specifiers. The bug triggers when
// `import_path < PATH_MAX` but `baseUrl + import_path > PATH_MAX` (otherwise a
// syscall returns ENAMETOOLONG first). PATH_MAX is 1024 on macOS, 4096 on
// Linux/Windows, so pick a length just under it per platform.
// Any length > 512 also exercises the `esm_subpath` buffer.
describe.concurrent("long import path overflow", () => {
  const len = process.platform === "darwin" ? 1020 : 4090;
  // "a".repeat is slow in debug builds; use Buffer.alloc instead.
  const long = Buffer.alloc(len, "a").toString();

  function makeDir() {
    // package.json + node_modules/ prevent the resolver from attempting
    // auto-install (which has an unrelated pre-existing bug).
    return tempDir("resolve-long-path", {
      "package.json": `{"name": "test", "version": "0.0.0"}`,
      "node_modules/.keep": "",
      "tsconfig.json": `{"compilerOptions": {"baseUrl": ".", "paths": {"@x/*": ["./src/*"]}}}`,
    });
  }

  async function run(dir: string, importExpr: string) {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", `try { await import(${importExpr}); } catch {} console.log("ok");`],
      env: bunEnv,
      cwd: dir,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout.trim()).toBe("ok");
    expect(exitCode).toBe(0);
  }

  it("bare package specifier (tsconfig baseUrl + import_path join)", async () => {
    using dir = makeDir();
    // normalizeStringGenericTZ: `@memcpy(buf[buf_i..][0..count], ...)` past PathBuffer
    await run(String(dir), `\`@nonexistent/pkg/build/${long}.js\``);
  });

  it("tsconfig paths wildcard (matched text captured from import path)", async () => {
    using dir = makeDir();
    // matchTSConfigPaths: bun.concat into fixed tsconfig_match_full_buf3
    await run(String(dir), `\`@x/${long}\``);
  });

  it("relative path (source_dir + import_path join)", async () => {
    using dir = makeDir();
    // checkRelativePath / resolveWithoutRemapping absBuf
    await run(String(dir), `\`./${long}.js\``);
  });

  it("relative path full of `..` segments (exercises normalization fallback)", async () => {
    using dir = makeDir();
    // Concat length >> PATH_MAX but normalizes down; JoinScratch heap fallback
    await run(String(dir), `\`./\${"x/../".repeat(${len})}${long}.js\``);
  });

  it("absolute path longer than PATH_MAX (dirInfoCached buffer)", async () => {
    using dir = makeDir();
    // dirInfoCachedMaybeLog: bun.copy into dir_info_uncached_path
    await run(String(dir), `\`/${long}/mixed\``);
  });

  it("absolute path with >256 short components (dir_entry_paths_to_resolve queue)", async () => {
    using dir = makeDir();
    // Walk-up loop indexed into a fixed [256]DirEntryResolveQueueItem
    await run(String(dir), `\`/\${"a/".repeat(300)}x\``);
  });
});

// The resolver builds every candidate path in a MAX_PATH_BYTES buffer and treats one that's too long as missing.
describe.concurrent("candidate paths longer than a path buffer", () => {
  const longName = Buffer.alloc(MAX_PATH_BYTES, "a").toString();

  // package.json and node_modules/ keep the resolver from auto-installing the bare specifiers.
  async function run(files: Record<string, string>) {
    using dir = tempDir("resolve-too-long", {
      "package.json": `{"name": "test", "version": "0.0.0"}`,
      "node_modules/.keep": "",
      ...files,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "main.cjs"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { result: stdout && JSON.parse(stdout), stderr, exitCode };
  }

  const helpers = `
    const outcome = fn => { try { return "resolved: " + fn(); } catch (e) { return e.code; } };
  `;

  it("throws MODULE_NOT_FOUND for a missing file whose path length is near the limit", async () => {
    const lengths = [-5, -4, -1, 0, 1, 300].map(delta => MAX_PATH_BYTES + delta);
    expect(
      await run({
        "main.cjs": `${helpers}
          const cwd = process.cwd();
          const out = {};
          for (const length of ${JSON.stringify(lengths)}) {
            const file = cwd + "/" + Buffer.alloc(length - Buffer.byteLength(cwd) - 1, "f").toString();
            out[length] = [outcome(() => require(file)), outcome(() => require.resolve(file))];
          }
          console.log(JSON.stringify(out));`,
      }),
    ).toEqual({
      result: Object.fromEntries(lengths.map(length => [length, ["MODULE_NOT_FOUND", "MODULE_NOT_FOUND"]])),
      stderr: "",
      exitCode: 0,
    });
  });

  it("throws when package.json main or module is too long", async () => {
    expect(
      await run({
        "node_modules/relative/package.json": JSON.stringify({ name: "relative", main: `./${longName}` }),
        "node_modules/absolute/package.json": JSON.stringify({ name: "absolute", module: `/${longName}` }),
        "main.cjs": `${helpers}
          import("absolute").then(() => "resolved", e => e.code).then(absolute => {
            console.log(JSON.stringify({ relative: outcome(() => require("relative")), absolute }));
          });`,
      }),
    ).toEqual({
      result: { relative: "MODULE_NOT_FOUND", absolute: "ERR_MODULE_NOT_FOUND" },
      stderr: "",
      exitCode: 0,
    });
  });

  it("throws MODULE_NOT_FOUND when a require.extensions key is too long", async () => {
    expect(
      await run({
        "dir/.keep": "",
        "main.cjs": `${helpers}
          require.extensions[${JSON.stringify("." + longName)}] = () => {};
          console.log(JSON.stringify({
            file: outcome(() => require("./missing")),
            directory: outcome(() => require("./dir")),
          }));`,
      }),
    ).toEqual({
      result: { file: "MODULE_NOT_FOUND", directory: "MODULE_NOT_FOUND" },
      stderr: "",
      exitCode: 0,
    });
  });

  it("fails the build when the package.json browser field remaps main to a path that's too long", async () => {
    expect(
      await run({
        "node_modules/m/package.json": JSON.stringify({
          name: "m",
          main: "./x.js",
          browser: { "./x.js": `./${longName}` },
        }),
        "node_modules/m/x.js": "module.exports = 1;",
        "entry.js": `import "m";`,
        "main.cjs": `
          Bun.build({ entrypoints: ["./entry.js"], target: "browser", throw: false }).then(build => {
            console.log(JSON.stringify({ success: build.success, messages: build.logs.map(log => log.message) }));
          });`,
      }),
    ).toEqual({
      result: { success: false, messages: ['Could not resolve: "m". Maybe you need to "bun install"?'] },
      stderr: "",
      exitCode: 0,
    });
  });

  it("skips tsconfig.json extends, baseUrl and paths values that are too long", async () => {
    // Each use.cjs uses the tsconfig.json next to it.
    expect(
      await run({
        "extends/tsconfig.json": JSON.stringify({ extends: `./${longName}` }),
        "extends/use.cjs": `module.exports = "loaded";`,
        "baseUrl/tsconfig.json": JSON.stringify({ compilerOptions: { baseUrl: longName } }),
        "baseUrl/use.cjs": `module.exports = require("x");`,
        "paths/tsconfig.json": JSON.stringify({ compilerOptions: { baseUrl: ".", paths: { x: [longName] } } }),
        "paths/use.cjs": `module.exports = require("x");`,
        "main.cjs": `${helpers}
          console.log(JSON.stringify({
            extends: outcome(() => require("./extends/use.cjs")),
            baseUrl: outcome(() => require("./baseUrl/use.cjs")),
            paths: outcome(() => require("./paths/use.cjs")),
          }));`,
      }),
    ).toEqual({
      result: { extends: "resolved: loaded", baseUrl: "MODULE_NOT_FOUND", paths: "MODULE_NOT_FOUND" },
      stderr: "",
      exitCode: 0,
    });
  });
});

// matchTSConfigPaths sliced `path[prefix.len()..path.len() - suffix.len()]`
// after only checking starts_with/ends_with. When the prefix and suffix bytes
// overlap inside the import path (e.g. key "ab*ba" vs import "aba"), the slice
// start exceeds the end and Rust panics.
describe.concurrent("tsconfig paths wildcard with overlapping prefix/suffix", () => {
  async function run(key: string, specifier: string) {
    using dir = tempDir("tsconfig-paths-overlap", {
      "package.json": `{"name": "test", "version": "0.0.0"}`,
      "node_modules/.keep": "",
      "tsconfig.json": JSON.stringify({
        compilerOptions: { baseUrl: ".", paths: { [key]: ["./impl/*"] } },
      }),
      "main.ts": `try { require(${JSON.stringify(specifier)}); } catch (e) { console.log("ERR:" + e.code); }`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "main.ts"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({
      stdout: "ERR:MODULE_NOT_FOUND",
      stderr: "",
      exitCode: 0,
    });
  }

  it("ab*ba vs aba", async () => {
    await run("ab*ba", "aba");
  });

  it("test*test vs testest", async () => {
    await run("test*test", "testest");
  });

  it("xy*xy vs xy", async () => {
    await run("xy*xy", "xy");
  });
});

// Bun.resolve() resolves synchronously and returns an already-settled promise.
// A rejected one has to be reported like any other unhandled rejection.
describe.concurrent("Bun.resolve() rejections are tracked", () => {
  async function run(body: string) {
    using dir = tempDir("bun-resolve-unhandled", {});
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", `const dir = ${JSON.stringify(String(dir))};\n${body}`],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }

  it("an unhandled rejection is reported", async () => {
    const { stdout, stderr, exitCode } = await run(`Bun.resolve("./does-not-exist", dir);`);
    expect(stdout).toBe("");
    expect(stderr).toContain("Cannot find module './does-not-exist'");
    expect(exitCode).toBe(1);
  });

  it("the returned promise is the one passed to 'unhandledRejection'", async () => {
    const { stdout, stderr, exitCode } = await run(`
      process.on("unhandledRejection", (reason, promise) => {
        console.log(reason.code, promise === p);
      });
      const p = Bun.resolve("./does-not-exist", dir);
    `);
    expect(stdout).toBe("ERR_MODULE_NOT_FOUND true\n");
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });

  it("a handled rejection is not reported", async () => {
    const { stdout, stderr, exitCode } = await run(`
      Bun.resolve("./does-not-exist", dir).catch(e => console.log("caught", e.code));
    `);
    expect(stdout).toBe("caught ERR_MODULE_NOT_FOUND\n");
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });
});

// Bun.resolve() allocates its rejected promise while the exception the resolve
// threw is still pending on the VM. That allocation is a GC safepoint, and the
// concurrent collector's end phase materializes the stack of every live Error
// whose frames died, through the onComputeErrorInfo hook. The hook used to
// clear whatever exception was pending, so the rejection then found nothing:
// `panic: A JavaScript exception was thrown, but it was cleared before it could be read.`
//
// Each call comes from a fresh closure and the reasons are kept in a ring, so
// every collection has live Errors with a dead top frame to materialize. The
// calls have to be awaited one at a time (64 per tick never fires), and
// collectContinuously keeps an end phase always imminent. The unfixed debug
// build panics after 2500 to 8500 iterations. Not concurrent with the tests
// above: a busy machine starves the collector and hides the race.
//
// Skipped on Windows: collectContinuously is several times slower under
// Windows + ASAN in CI, and the fixed C++ path is not platform-specific.
it.skipIf(isWindows)(
  "Bun.resolve() rejection survives a GC stack-trace finalizer",
  async () => {
    using dir = tempDir("bun-resolve-rejection-gc", {
      "fixture.mjs": `
        const keep = [];
        let rejections = 0;
        for (let i = 0; i < 20000; i++) {
          const call = () => Bun.resolve();
          await call().catch(e => {
            rejections++;
            keep.push(e);
            if (keep.length > 1024) keep.shift();
          });
        }
        console.log("ok rejections=" + rejections);
      `,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "fixture.mjs"],
      env: { ...bunEnv, BUN_JSC_collectContinuously: "1" },
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), exitCode }).toEqual({ stdout: "ok rejections=20000", exitCode: 0 });
    void stderr;
  },
  // 20000 awaited rejections under collectContinuously on a debug+ASAN build
  // take well over the default 5s.
  120_000,
);

it("a refusal of exports or imports has the code and the message of Node.js", async () => {
  using dir = tempDir("resolve-error-exports", {
    "package.json": JSON.stringify({
      imports: { "#null": null, "#gone": "./gone.js", "#url": "some:url", "#package": "gone" },
    }),
    "node_modules/p/package.json": JSON.stringify({
      exports: {
        "./a": [{ other: "./gone.js" }, "./a.js"],
        "./number": 1,
        "./bare": "a.js",
        "./gone": "./gone.js",
        "./folder": "./folder",
      },
    }),
    "node_modules/p/a.js": "module.exports = 'a'",
    "node_modules/p/folder/index.js": "",
    "node_modules/mixed/package.json": JSON.stringify({ exports: { ".": "./a.js", default: "./a.js" } }),
    "node_modules/main/package.json": JSON.stringify({ main: "gone.js" }),
    "index.cjs": `
      const show = error => error.code + " " + error.message.split(__dirname).join("").replaceAll("\\\\", "/");
      (async () => {
        for (const name of ["p", "p/a", "p/x", "p/number", "p/bare", "p/gone", "mixed", "main", "#", "#x", "#null", "#gone", "#url", "#package"]) {
          try { console.log(require(name)) } catch (error) { console.log(show(error).split("\\n")[0]) }
          console.log(await import(name).then(it => it.default, show));
        }
        for (const name of ["./gone%20.mjs", "other://x", "@x"])
          console.log(await import(name).then(it => it.default, show));
      })();`,
  });
  await using proc = Bun.spawn({ cmd: [bunExe(), "--no-install", "index.cjs"], env: bunEnv, cwd: String(dir) });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(stdout).toMatchInlineSnapshot(`
    "ERR_PACKAGE_PATH_NOT_EXPORTED No "exports" main defined in /node_modules/p/package.json
    ERR_PACKAGE_PATH_NOT_EXPORTED No "exports" main defined in /node_modules/p/package.json imported from /index.cjs
    a
    a
    ERR_PACKAGE_PATH_NOT_EXPORTED Package subpath './x' is not defined by "exports" in /node_modules/p/package.json
    ERR_PACKAGE_PATH_NOT_EXPORTED Package subpath './x' is not defined by "exports" in /node_modules/p/package.json imported from /index.cjs
    ERR_INVALID_PACKAGE_TARGET Invalid "exports" target "1" defined for './number' in the package config /node_modules/p/package.json; targets must start with "./"
    ERR_INVALID_PACKAGE_TARGET Invalid "exports" target "1" defined for './number' in the package config /node_modules/p/package.json imported from /index.cjs; targets must start with "./"
    ERR_INVALID_PACKAGE_TARGET Invalid "exports" target "a.js" defined for './bare' in the package config /node_modules/p/package.json; targets must start with "./"
    ERR_INVALID_PACKAGE_TARGET Invalid "exports" target "a.js" defined for './bare' in the package config /node_modules/p/package.json imported from /index.cjs; targets must start with "./"
    MODULE_NOT_FOUND Cannot find module '/node_modules/p/gone.js'
    ERR_MODULE_NOT_FOUND Cannot find module '/node_modules/p/gone.js' imported from /index.cjs
    ERR_INVALID_PACKAGE_CONFIG Invalid package config /node_modules/mixed/package.json. "exports" cannot contain some keys starting with '.' and some not. The exports object must either be an object of package subpath keys or an object of main entry condition name keys only.
    ERR_INVALID_PACKAGE_CONFIG Invalid package config /node_modules/mixed/package.json. "exports" cannot contain some keys starting with '.' and some not. The exports object must either be an object of package subpath keys or an object of main entry condition name keys only.
    MODULE_NOT_FOUND Cannot find module '/node_modules/main/gone.js'. Please verify that the package.json has a valid "main" entry
    ERR_MODULE_NOT_FOUND Cannot find package '/node_modules/main/gone.js' imported from /index.cjs
    ERR_INVALID_MODULE_SPECIFIER Invalid module "#" is not a valid internal imports specifier name imported from /index.cjs
    ERR_INVALID_MODULE_SPECIFIER Invalid module "#" is not a valid internal imports specifier name imported from /index.cjs
    ERR_PACKAGE_IMPORT_NOT_DEFINED Package import specifier "#x" is not defined in package /package.json imported from /index.cjs
    ERR_PACKAGE_IMPORT_NOT_DEFINED Package import specifier "#x" is not defined in package /package.json imported from /index.cjs
    ERR_PACKAGE_IMPORT_NOT_DEFINED Package import specifier "#null" is not defined in package /package.json imported from /index.cjs
    ERR_PACKAGE_IMPORT_NOT_DEFINED Package import specifier "#null" is not defined in package /package.json imported from /index.cjs
    MODULE_NOT_FOUND Cannot find module '/gone.js'
    ERR_MODULE_NOT_FOUND Cannot find module '/gone.js' imported from /index.cjs
    ERR_INVALID_PACKAGE_TARGET Invalid "imports" target "some:url" defined for '#url' in the package config /package.json imported from /index.cjs
    ERR_INVALID_PACKAGE_TARGET Invalid "imports" target "some:url" defined for '#url' in the package config /package.json imported from /index.cjs
    MODULE_NOT_FOUND Cannot find module '#package'
    ERR_MODULE_NOT_FOUND Cannot find package '#package' imported from /index.cjs
    ERR_MODULE_NOT_FOUND Cannot find module '/gone .mjs' imported from /index.cjs
    ERR_UNSUPPORTED_ESM_URL_SCHEME Only URLs with a scheme in: file, data, and node are supported by the default ESM loader. Received protocol 'other:'
    ERR_INVALID_MODULE_SPECIFIER Invalid module "@x" is not a valid package name imported from /index.cjs
    "
  `);
  expect(exitCode).toBe(0);
});

it.each(["fixture.cjs", "no/such/folder/file.cjs"])(
  "a path that is missing from an installed package can be asked for again and again from %s",
  async importer => {
    const names = Array.from({ length: 1000 }, (_, i) => `./file-${i}`);
    const targets = (name: string) => ({ import: { default: name + ".mjs" }, require: { default: name + ".js" } });
    using dir = tempDir("resolve-error-missing-subpath", {
      "package.json": "{}",
      "node_modules/kit/package.json": JSON.stringify({
        name: "kit",
        exports: Object.fromEntries(names.map(name => [name, targets(name)])),
      }),
      "fixture.cjs": `
      const fs = require("node:fs");
      const load = require("node:module").createRequire(__dirname + "/${importer}");
      const ask = () => {
        // The time of the folder changes, its entries do not.
        fs.writeFileSync("node_modules/kit/temporary", "");
        fs.unlinkSync("node_modules/kit/temporary");
        try {
          return load("kit/file-1");
        } catch (error) {
          return error.code;
        }
      };
      const rssAfter = times => {
        for (let i = 0; i < times; i++) ask();
        Bun.gc(true);
        return process.memoryUsage.rss();
      };
      const before = rssAfter(20);
      const megabytes = (rssAfter(300) - before) / 1024 / 1024;
      const missing = ask();
      fs.writeFileSync("node_modules/kit/file-1.js", "module.exports = 'found';");
      console.log(JSON.stringify({ megabytes, missing, later: ask() }));
    `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "fixture.cjs"],
      env: withoutAsanQuarantine(bunEnv),
      cwd: String(dir),
      stdout: "pipe",
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    const { megabytes, ...answers } = JSON.parse(stdout);
    expect(answers).toEqual({ missing: "MODULE_NOT_FOUND", later: "found" });
    // It was hundreds when each failure parsed the package.json again.
    expect(megabytes).toBeLessThan(50);
    expect(exitCode).toBe(0);
  },
);

it("paths that are missing from an installed package that stays as it is", async () => {
  using dir = tempDir("resolve-error-package-at-rest", {
    "package.json": "{}",
    "node_modules/small/package.json": `{ "name": "small" }`,
    "node_modules/large/package.json": `{ "name": "large" }`,
    "node_modules/soon/package.json": `{ "name": "soon" }`,
    "node_modules/late/package.json": `{ "name": "late" }`,
    "store/linked/package.json": `{ "name": "linked" }`,
    "app/package.json": "{}",
    "app/node_modules/other/package.json": `{ "name": "other" }`,
    "fixture.cjs": `
      const fs = require("node:fs");
      const modules = __dirname + "/node_modules/";
      // As package managers link a package: on Windows with a junction.
      fs.symlinkSync(__dirname + "/store/linked", modules + "linked", "junction");
      for (let i = 0; i < 5000; i++) fs.writeFileSync(modules + "large/icon-" + i + ".js", "");
      // On Windows, the name of this importer has both kinds of slashes.
      const requireFromApp = require("node:module").createRequire(__dirname + "/app/entry.js");
      fs.symlinkSync(modules + "large", __dirname + "/app/node_modules/large", "junction");
      const ask = (path, load = require) => {
        try {
          return load(path);
        } catch (error) {
          return error.code;
        }
      };
      const write = path => fs.writeFileSync(path, "module.exports = 'found';");

      const before = [ask("late/file")];
      // The time of a folder tells nothing until it's older than what a file system tells apart, and it can't be set.
      Bun.sleepSync(4000);
      before.push(...["small", "large", "soon", "linked"].map(name => ask(name + "/file")));
      before.push(ask("large/file", requireFromApp));

      let names = 0;
      const timeOfFailures = (name, load) => {
        const start = performance.now();
        for (let i = 0; i < 20; i++) ask(name + "/missing-" + names++, load);
        return performance.now() - start;
      };
      const times = { small: Infinity, large: Infinity, largeFromApp: Infinity, largeByPath: Infinity };
      for (let i = 0; i < 10; i++) {
        times.small = Math.min(times.small, timeOfFailures("small"));
        times.large = Math.min(times.large, timeOfFailures("large"));
        times.largeFromApp = Math.min(times.largeFromApp, timeOfFailures("large", requireFromApp));
        times.largeByPath = Math.min(times.largeByPath, timeOfFailures("./node_modules/large"));
      }

      write(modules + "soon/file.js");
      write(__dirname + "/store/linked/file.js");
      write(modules + "late/file.js");
      write(modules + "large/file.js");
      const after = ["soon", "linked", "late"].map(name => ask(name + "/file"));
      after.push(ask("large/file", requireFromApp));
      console.log(JSON.stringify({ before, after, times }));
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "fixture.cjs"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  const { before, after, times } = JSON.parse(stdout);
  expect(before).toEqual(Array(6).fill("MODULE_NOT_FOUND"));
  expect(after).toEqual(["found", "found", "found", "found"]);
  // The folder with 5,000 files took more than 25 times as long when each failure listed it.
  expect(times.large).toBeLessThan(times.small * 10);
  expect(times.largeFromApp).toBeLessThan(times.small * 10);
  expect(times.largeByPath).toBeLessThan(times.small * 10);
  expect(exitCode).toBe(0);
});

it("a failed require() is asked again after the folder has changed", async () => {
  using dir = tempDir("resolve-error-changed-folders", {
    "fixture.cjs": `
      const fs = require("node:fs");
      const path = require("node:path");
      const changes = {
        "a file": ["./late.js", {}, dir => fs.writeFileSync(dir + "/late.js", "")],
        "a file in a folder": ["./sub/late", { "sub/a.js": "" }, dir => fs.writeFileSync(dir + "/sub/late.js", "")],
        "a folder with an index": ["./late", {}, dir => {
          fs.mkdirSync(dir + "/late");
          fs.writeFileSync(dir + "/late/index.js", "");
        }],
        "an index in a folder": ["./sub", { "sub/a.txt": "" }, dir => fs.writeFileSync(dir + "/sub/index.js", "")],
        "a file instead of a folder": ["./sub", { "sub/a.txt": "" }, dir => {
          fs.rmSync(dir + "/sub", { recursive: true });
          fs.writeFileSync(dir + "/sub.js", "");
        }],
        "a folder in the place of another": ["./one/b.js", { "one/a.js": "", "two/b.js": "" }, dir => {
          fs.renameSync(dir + "/one", dir + "/three");
          fs.renameSync(dir + "/two", dir + "/one");
        }],
        "a link to another folder": ["./link/b.js", { "one/a.js": "", "two/b.js": "", link: "one" }, dir => {
          fs.rmSync(dir + "/link");
          fs.symlinkSync(dir + "/two", dir + "/link", "junction");
        }],
        "a file behind a link": ["./link/b.js", { "one/a.js": "", link: "one" }, dir => fs.writeFileSync(dir + "/one/b.js", "")],
        "imports": ["#b", { "package.json": '{ "imports": { "#a": "./a.js" } }', "a.js": "" }, dir =>
          fs.writeFileSync(dir + "/package.json", '{ "imports": { "#b": "./a.js" } }')],
        "a file that imports names": ["#b", { "package.json": '{ "imports": { "#b": "./sub/b.js" } }', "sub/a.js": "" }, dir =>
          fs.writeFileSync(dir + "/sub/b.js", "")],
        "a file in a folder of a package": ["pkg/sub/late", { "node_modules/pkg/sub/a.js": "" }, dir =>
          fs.writeFileSync(dir + "/node_modules/pkg/sub/late.js", "")],
        "a folder in a package": ["@scope/pkg/sub/late", { "node_modules/@scope/pkg/a.js": "" }, dir => {
          fs.mkdirSync(dir + "/node_modules/@scope/pkg/sub");
          fs.writeFileSync(dir + "/node_modules/@scope/pkg/sub/late.js", "");
        }],
        "a file that exports names": ["pkg/late", {
          "node_modules/pkg/package.json": '{ "exports": { "./*": "./dist/*.js" } }',
          "node_modules/pkg/dist/a.js": "",
        }, dir => fs.writeFileSync(dir + "/node_modules/pkg/dist/late.js", "")],
        "a file that main names": ["pkg", {
          "node_modules/pkg/package.json": '{ "main": "./dist/main.js" }',
          "node_modules/pkg/dist/a.js": "",
        }, dir => fs.writeFileSync(dir + "/node_modules/pkg/dist/main.js", "")],
        "a package that is built late": ["pkg", { "node_modules/pkg/package.json": '{ "main": "./dist" }' }, dir => {
          fs.mkdirSync(dir + "/node_modules/pkg/dist");
          fs.writeFileSync(dir + "/node_modules/pkg/dist/index.js", "");
        }],
      };
      const root = fs.realpathSync.native(__dirname);
      const folderOf = (name, age) => path.join(root, name.replaceAll(" ", "-") + "-" + age);
      for (const age of ["new", "old"]) {
        for (const name in changes) {
          const dir = folderOf(name, age);
          fs.mkdirSync(dir);
          const { link, ...files } = changes[name][1];
          for (const file in files) {
            fs.mkdirSync(path.dirname(dir + "/" + file), { recursive: true });
            fs.writeFileSync(dir + "/" + file, files[file]);
          }
          if (link) fs.symlinkSync(dir + "/" + link, dir + "/link", "junction");
        }
      }
      const found = {};
      for (const age of ["new", "old"]) {
        // The time of a folder tells nothing until it's older than what a file system tells apart.
        if (age === "old") Bun.sleepSync(4000);
        for (const name in changes) {
          const dir = folderOf(name, age);
          const { resolve } = require("node:module").createRequire(dir + "/entry.js");
          const ask = () => {
            try {
              return path.relative(dir, resolve(changes[name][0])).replaceAll("\\\\", "/");
            } catch (error) {
              return error.code;
            }
          };
          const before = [ask(), ask()];
          changes[name][2](dir);
          (found[name] ??= []).push(...before, ask());
        }
      }
      console.log(JSON.stringify(found));
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "fixture.cjs"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  const then = (path: string, code = "MODULE_NOT_FOUND") => [code, code, path, code, code, path];
  expect(JSON.parse(stdout)).toEqual({
    "a file": then("late.js"),
    "a file in a folder": then("sub/late.js"),
    "a folder with an index": then("late/index.js"),
    "an index in a folder": then("sub/index.js"),
    "a file instead of a folder": then("sub.js"),
    "a folder in the place of another": then("one/b.js"),
    "a link to another folder": then("two/b.js"),
    "a file behind a link": then("one/b.js"),
    // Node.js reads a package.json only once.
    "imports": then("a.js", "ERR_PACKAGE_IMPORT_NOT_DEFINED"),
    "a file that imports names": then("sub/b.js"),
    "a file in a folder of a package": then("node_modules/pkg/sub/late.js"),
    "a folder in a package": then("node_modules/@scope/pkg/sub/late.js"),
    "a file that exports names": then("node_modules/pkg/dist/late.js"),
    "a file that main names": then("node_modules/pkg/dist/main.js"),
    "a package that is built late": then("node_modules/pkg/dist/index.js"),
  });
  expect(exitCode).toBe(0);
});

it("a file of an installed package is found after it was moved away and back", async () => {
  using dir = tempDir("resolve-error-moved-back", {
    "package.json": "{}",
    "node_modules/kit/package.json": `{ "name": "kit" }`,
    "node_modules/kit/index.js": `exports.load = name => require(name);`,
    "node_modules/kit/there.js": `module.exports = "found";`,
    "fixture.cjs": `
      const { renameSync } = require("node:fs");
      const ask = (load, name) => {
        try {
          return load(name);
        } catch (error) {
          return error.code;
        }
      };
      const { load } = require("kit");
      const answers = [ask(require, "kit/missing")];
      renameSync("node_modules/kit/there.js", "there.js");
      answers.push(ask(load, "./missing"));
      renameSync("there.js", "node_modules/kit/there.js");
      answers.push(ask(require, "kit/there"));
      console.log(answers.join());
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "fixture.cjs"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(stdout).toBe("MODULE_NOT_FOUND,MODULE_NOT_FOUND,found\n");
  expect(exitCode).toBe(0);
});

it.concurrent.each([
  ["a package.json that names the folder", "", `{ "name": "late", "exports": "./found.js" }`, "package.json"],
  ["the name in its package.json", `{ "name": "app" }`, `{ "name": "late", "exports": "./found.js" }`, "package.json"],
  ["a tsconfig.json with paths", "", `{ "compilerOptions": { "paths": { "late": ["./found.js"] } } }`, "tsconfig.json"],
  ["a node_modules with the package", "", `module.exports = "found";`, "node_modules/late/index.js"],
])(
  "a failed lookup of a package by its name is followed by %s in the importer's folder",
  async (_, before, after, name) => {
    using dir = tempDir("resolve-error-importer", {
      "package.json": "{}",
      ...(before && { "lib/package.json": before }),
      "lib/found.js": `module.exports = "found";`,
      "lib/index.js": `
      const { mkdirSync, writeFileSync } = require("node:fs");
      const { dirname, join } = require("node:path");
      const ask = () => {
        try {
          return require("late");
        } catch (error) {
          return error.code;
        }
      };
      const answers = [ask(), ask()];
      const [name, text] = process.argv.slice(2);
      mkdirSync(dirname(join(__dirname, name)), { recursive: true });
      writeFileSync(join(__dirname, name), text);
      console.log([...answers, ask()].join());
    `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "--no-install", "lib/index.js", name, after],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout).toBe("MODULE_NOT_FOUND,MODULE_NOT_FOUND,found\n");
    expect(exitCode).toBe(0);
  },
);
