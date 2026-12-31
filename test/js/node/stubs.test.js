import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows } from "harness";
import { totalmem } from "node:os";

const weirdInternalSpecifiers = [
  "_http_agent",
  "_http_client",
  "_http_common",
  "_http_incoming",
  "_http_outgoing",
  "_http_server",
  "_stream_duplex",
  "_stream_passthrough",
  "_stream_readable",
  "_stream_transform",
  "_stream_wrap",
  "_stream_writable",
  "_tls_common",
  "_tls_wrap",
];

// Check that all the node modules comply with the expected interface in bun
var specifiers = [
  "assert",
  "assert/strict",
  "async_hooks",
  "buffer",
  "child_process",
  "cluster",
  "console",
  "constants",
  "crypto",
  "dgram",
  "diagnostics_channel",
  "dns",
  "dns/promises",
  "domain",
  "events",
  "fs",
  "fs/promises",
  "http",
  "http2",
  "https",
  "inspector",
  "inspector/promises",
  "module",
  "net",
  "os",
  "path",
  "path/posix",
  "path/win32",
  "perf_hooks",
  "process",
  "punycode",
  "querystring",
  "readline",
  "readline/promises",
  "repl",
  "stream",
  "stream/consumers",
  "stream/promises",
  "stream/web",
  "string_decoder",
  "sys",
  "timers",
  "timers/promises",
  "tls",
  "trace_events",
  "tty",
  "url",
  "util",
  "util/types",
  "v8",
  "vm",
  "worker_threads",
  "zlib",
];
specifiers = [...weirdInternalSpecifiers, ...specifiers.flatMap(a => ["node:" + a, a])];

for (let specifier of specifiers) {
  test(`stubbed CJS import.meta.require ${specifier}`, async () => {
    import.meta.require(specifier);
  });

  test(`stubbed CJS require ${specifier}`, async () => {
    require(specifier);
  });

  test(`stubbed import ${specifier}`, async () => {
    const mod = await import(specifier);
    if ("default" in mod) {
      expect(mod).toHaveProperty("default");
    } else {
      throw new Error(`Module ${specifier} has no default export`);
    }
  });
}

test("you can import bun:test", async () => {
  const bunTest1 = await import("bun:test" + String(""));
  const bunTest2 = require("bun:test" + String(""));
});

describe("v8.getHeapStatistics", () => {
  const stats = require("v8").getHeapStatistics();

  for (let key in stats) {
    test(key, () => {
      if (key === "does_zap_garbage" || key === "number_of_detached_contexts") {
        expect(stats[key]).toBe(0);
        return;
      }
      expect(stats[key]).toBeNumber();
      expect(stats[key]).toBePositive();
    });
  }

  // Nothing touches the buffers, so they take address space only. Windows has to commit it, and gets one.
  test.skipIf(totalmem() < 4 * 1024 ** 3).each(isWindows ? [2] : [2, 4])(
    "total_heap_size_executable of a heap over %d GiB",
    async gib => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `globalThis.held = Array.from({ length: ${gib / 2} }, () => new ArrayBuffer(2 ** 31));
           const stats = require("v8").getHeapStatistics();
           console.log(stats.total_heap_size >= ${gib} * 2 ** 30, stats.total_heap_size_executable >= ${gib} * 2 ** 29);`,
        ],
        env: bunEnv,
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr, exitCode }).toEqual({ stdout: "true true\n", stderr: "", exitCode: 0 });
    },
  );
});

describe("v8.startupSnapshot", () => {
  // https://github.com/oven-sh/bun/issues/32501
  test("isBuildingSnapshot() returns false", () => {
    const { startupSnapshot } = require("node:v8");
    expect(startupSnapshot.isBuildingSnapshot()).toBe(false);
  });

  test("isBuildingSnapshot() returns false via process.getBuiltinModule", () => {
    const { startupSnapshot } = process.getBuiltinModule("v8");
    expect(startupSnapshot.isBuildingSnapshot()).toBe(false);
  });
});
