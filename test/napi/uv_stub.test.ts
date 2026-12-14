import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isWindows, makeTree, tempDirWithFiles } from "harness";
import { readFileSync } from "node:fs";
import path from "node:path";
import { npmAtOneMoment } from "../_util/npm-at-one-moment";
import goodSource from "./uv-stub-stuff/good_plugin.c" with { type: "file" };
import source from "./uv-stub-stuff/plugin.c" with { type: "file" };

const symbols = Array.from(
  readFileSync(path.join(import.meta.dir, "../../src/runtime/napi/uv_stubs.rs"), "utf8").matchAll(/^ +(uv_\w+),/gm),
  match => match[1],
);
const test_skipped = [
  "uv_getrusage_thread",
  "uv_thread_detach",
  "uv_thread_getname",
  "uv_thread_getpriority",
  "uv_thread_setname",
  "uv_udp_try_send2",
  "uv_utf16_length_as_wtf8",
  "uv_utf16_to_wtf8",
  "uv_wtf8_length_as_utf16",
  "uv_wtf8_to_utf16",
  "uv_thread_setpriority",
];

const all_symbols_to_test = symbols.filter(s => !test_skipped.includes(s));
// Each per-symbol test spawns a fresh bun subprocess that aborts in the stub.
// Under asan, process startup is ~2.3s and the CI agent exposes 2 vCPUs, so
// the full set is ~11 minutes of CPU-bound work regardless of
// concurrency and overruns the file timeout. All stubs route through the
// same unsupported_uv_function formatter, so a strided sample
// exercises the mechanism on asan while every non-asan lane still runs the
// full set.
const symbols_to_test = isASAN ? all_symbols_to_test.filter((_, i) => i % 6 === 0) : all_symbols_to_test;

describe("uv stubs", () => {
  const cwd = process.cwd();
  let tempdir: string = "";
  let outdir: string = "";

  beforeAll(async () => {
    expect(all_symbols_to_test).toContain("uv_accept");
    const files = {
      "plugin.c": await Bun.file(source).text(),
      "symbols.h": all_symbols_to_test.map(symbol => `SYMBOL(${symbol})\n`).join(""),
      "good_plugin.c": await Bun.file(goodSource).text(),
      "package.json": JSON.stringify({
        "name": "fake-plugin",
        "module": "index.ts",
        "type": "module",
        "devDependencies": {
          "@types/bun": "latest",
        },
        "peerDependencies": {
          "typescript": "^5.0.0",
        },
        "scripts": {
          "build:napi": "node-gyp configure && node-gyp build",
        },
        "dependencies": {
          "node-gyp": "11.2.0",
        },
      }),
      "index.ts": `const symbol = process.argv[2]; const foo = require("./build/Release/xXx123_foo_counter_321xXx.node"); foo.callUVFunc(symbol)`,
      "nocrash.ts": `const foo = require("./build/Release/good_plugin.node");console.log('HI!')`,
      "binding.gyp": `{
  "targets": [
    {
      "target_name": "xXx123_foo_counter_321xXx",
      "sources": [ "plugin.c" ],
      "include_dirs": [ ".", "./libuv" ],
      "cflags": ["-fPIC"],
      "ldflags": ["-Wl,--export-dynamic"]
    },
    {
      "target_name": "good_plugin",
      "sources": [ "good_plugin.c" ],
      "include_dirs": [ ".", "./libuv" ],
      "cflags": ["-fPIC"],
      "ldflags": ["-Wl,--export-dynamic"]
    }
  ]
}
`,
    };

    tempdir = tempDirWithFiles("native-plugins", files);

    await makeTree(tempdir, files);
    outdir = path.join(tempdir, "dist");

    process.chdir(tempdir);

    const libuvDir = path.join(__dirname, "../../src/jsc/bindings/libuv");
    await Bun.$`cp -R ${libuvDir} ${path.join(tempdir, "libuv")}`;
    // node-gyp copies the flags that node was built with, and MSVC rejects the ones for clang-cl.
    const flags = isWindows ? ["--bun"] : [];
    await Bun.$`${bunExe()} i --ignore-scripts && ${bunExe()} ${flags} build:napi`
      .env({ ...bunEnv, ...npmAtOneMoment() })
      .cwd(tempdir);
    console.log("tempdir:", tempdir);
  });

  afterAll(() => {
    process.chdir(cwd);
  });

  // The bodies share no mutable state (tempdir is read-only after
  // beforeAll), so run them concurrently.
  for (const symbol of symbols_to_test) {
    test.concurrent(`unsupported: ${symbol}`, async () => {
      const { stderr } = await Bun.$`BUN_INTERNAL_SUPPRESS_CRASH_ON_UV_STUB=1 ${bunExe()} run index.ts ${symbol}`
        .cwd(tempdir)
        .throws(false)
        .quiet();
      const stderrStr = stderr.toString();
      expect(stderrStr).toContain("Bun encountered a crash when running a NAPI module that tried to call");
      expect(stderrStr).toContain(symbol);
    });
  }

  test("should not crash when calling supported uv functions", async () => {
    const { stdout, exitCode } = await Bun.$`${bunExe()} run nocrash.ts`.cwd(tempdir).throws(false).quiet();
    expect(exitCode).toBe(0);
    expect(stdout.toString()).toContain("HI!");
  });
});
