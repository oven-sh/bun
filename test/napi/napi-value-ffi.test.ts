import { spawnSync } from "bun";
import { cc, dlopen, type FFIFunction } from "bun:ffi";
import { beforeAll, describe, expect, it } from "bun:test";
import { existsSync } from "fs";
import { bunEnv, bunExe, canBuildNodeAddons, compileFixture, isASAN, isMacOS, isWindows, tempDir } from "harness";
import { join, resolve } from "path";

import source from "./napi-app/ffi_addon_1.c" with { type: "file" };

// The napi-app fixture needs a toolchain that can compile the reported
// Node headers.
const isFFIUnavailable = !canBuildNodeAddons();

const symbols: Record<string, FFIFunction> = {
  set_instance_data: {
    args: ["napi_env", "int"],
    returns: "void",
  },
  get_instance_data: {
    args: ["napi_env"],
    returns: "int",
  },
  get_type: {
    args: ["napi_env", "napi_value"],
    returns: "cstring",
  },
};

let cc1, cc2;

const nodeApiHeadersInclude = join(__dirname, "napi-app/node_modules/node-api-headers/include");

function needsInstall(): boolean {
  return !existsSync(nodeApiHeadersInclude);
}

beforeAll(() => {
  if (isFFIUnavailable) return;

  if (needsInstall()) {
    // Only the headers: the install script builds every addon.
    const install = spawnSync({
      cmd: [bunExe(), "install", "--ignore-scripts"],
      cwd: join(__dirname, "napi-app"),
      stderr: "inherit",
      env: bunEnv,
      stdout: "inherit",
      stdin: "inherit",
    });
    if (!install.success) {
      throw new Error("install failed");
    }
  }
  // TinyCC's setjmp/longjmp error handling conflicts with ASan.
  // Skip cc() calls on ASan, and catch errors on Windows.
  if (!isASAN) {
    try {
      cc1 = cc({
        source,
        symbols,
        flags: `-I${nodeApiHeadersInclude}`,
      }).symbols;
      cc2 = cc({
        source,
        symbols,
        flags: `-I${nodeApiHeadersInclude}`,
      }).symbols;
    } catch (e) {
      // ignore compilation failure on Windows
      if (!isWindows) throw e;
    }
  }
});

describe.skipIf(isFFIUnavailable)("cc() bundled N-API headers", () => {
  it.todoIf(isWindows || isASAN)("resolves <node_api.h> without any -I flag", () => {
    const { symbols } = cc({
      source: join(__dirname, "napi-app/bundled_napi_headers.c"),
      symbols: { passthrough: { args: ["napi_env", "napi_value"], returns: "napi_value" } },
    });
    const marker = { marker: 42 };
    expect(symbols.passthrough(undefined, marker)).toBe(marker);
  });

  it.todoIf(isWindows || isASAN)("provides the Node 26 type surface and NAPI_MODULE_INIT()", () => {
    const { symbols } = cc({
      source: join(__dirname, "napi-app/bundled_napi_headers_node26.c"),
      symbols: {
        node_api_module_get_api_version_v1: { args: [], returns: "i32" },
        use_node26_types: { args: ["napi_env"], returns: "i32" },
      },
    });
    expect(symbols.node_api_module_get_api_version_v1()).toBe(10);
    expect(symbols.use_node26_types(undefined)).toBe(10);
  });

  it.todoIf(isWindows || isASAN)("compiles with NAPI_EXPERIMENTAL defined", () => {
    const { symbols } = cc({
      source: join(__dirname, "napi-app/bundled_napi_headers_experimental.c"),
      symbols: { passthrough: { args: ["napi_env", "napi_value"], returns: "napi_value" } },
    });
    const marker = { marker: 42 };
    expect(symbols.passthrough(undefined, marker)).toBe(marker);
  });
});

// Bun's in-tree N-API headers (src/runtime/napi) are what napi.cpp compiles
// against and what cc() bundles for `#include <node_api.h>`. Compile a file
// that references the Node 26 type surface directly against them so the build
// asserts they stay in sync with upstream.
const systemCC = process.env.CC || Bun.which("cc") || Bun.which("gcc") || Bun.which("clang");
describe.skipIf(isWindows || !systemCC)("in-tree N-API headers", () => {
  it("provide the Node 26 type surface and modern NAPI_MODULE_INIT()", async () => {
    const bunHeaders = resolve(__dirname, "../../src/runtime/napi");
    expect(existsSync(join(bunHeaders, "node_api.h"))).toBe(true);

    using dir = tempDir("napi-headers-node26", {});
    const out = join(String(dir), "addon.node");
    await using compile = Bun.spawn({
      cmd: [
        systemCC!,
        "-shared",
        "-fPIC",
        ...(process.platform === "darwin" ? ["-undefined", "dynamic_lookup"] : []),
        `-I${bunHeaders}`,
        join(__dirname, "napi-app/bundled_napi_headers_node26.c"),
        "-o",
        out,
      ],
      env: bunEnv,
      stderr: "pipe",
      stdout: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      compile.stdout.text(),
      compile.stderr.text(),
      compile.exited,
    ]);
    expect(stderr).not.toContain("error:");
    expect({ stdout, exitCode }).toEqual({ stdout: "", exitCode: 0 });

    // NAPI_MODULE_INIT() must emit node_api_module_get_api_version_v1 returning
    // the header's default NAPI_VERSION; dlopen it and call it.
    const lib = dlopen(out, {
      node_api_module_get_api_version_v1: { args: [], returns: "i32" },
      use_node26_types: { args: ["ptr"], returns: "i32" },
    });
    try {
      expect(lib.symbols.node_api_module_get_api_version_v1()).toBe(10);
      expect(lib.symbols.use_node26_types(null)).toBe(10);
    } finally {
      lib.close();
    }
  });
});

const canCompileFixtures = ["cc", "clang", "gcc"].some(name => Bun.which(name));
it.skipIf(isWindows || !canCompileFixtures)(
  "napi_create_threadsafe_function() takes any size_t but 0 as the thread count",
  async () => {
    using dir = tempDir("napi-thread-count", {
      "addon.c": `
      #include <node_api.h>
      #include <stdint.h>
      #include <stdio.h>
      static const size_t counts[] = {SIZE_MAX / 2, SIZE_MAX / 2 + 1, SIZE_MAX};
      static napi_threadsafe_function functions[3];
      static void call_js(napi_env env, napi_value callback, void *context, void *data) {}
      static void finalize(napi_env env, void *data, void *hint) { puts("finalized"); }
      NAPI_MODULE_INIT() {
        napi_value name;
        napi_create_string_utf8(env, "name", NAPI_AUTO_LENGTH, &name);
        setbuf(stdout, NULL);
        printf("create %d\\n", napi_create_threadsafe_function(env, NULL, NULL, name, 0, 0, NULL, finalize, NULL,
                                                              call_js, &functions[0]));
        for (int i = 0; i < 3; i++) {
          printf("create %d", napi_create_threadsafe_function(env, NULL, NULL, name, 0, counts[i], NULL, finalize,
                                                              NULL, call_js, &functions[i]));
          printf(" acquire %d", napi_acquire_threadsafe_function(functions[i]));
          printf(" release %d", napi_release_threadsafe_function(functions[i], napi_tsfn_release));
          printf(" abort %d\\n", napi_release_threadsafe_function(functions[i], napi_tsfn_abort));
        }
        return exports;
      }
    `,
    });
    const addon = compileFixture(join(String(dir), "addon.c"), {
      flags: [
        `-I${resolve(__dirname, "../../src/runtime/napi")}`,
        ...(isMacOS ? ["-undefined", "dynamic_lookup"] : []),
      ],
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", `process.dlopen({ exports: {} }, ${JSON.stringify(addon)})`],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim().split("\n"), stderr, exitCode }).toEqual({
      stdout: [
        "create 1",
        "create 0 acquire 0 release 0 abort 0",
        "create 0 acquire 0 release 0 abort 0",
        // napi_generic_failure. Node wraps the count around to 0.
        "create 0 acquire 9 release 0 abort 0",
        "finalized",
        "finalized",
        "finalized",
      ],
      stderr: "",
      exitCode: 0,
    });
  },
);

it.skipIf(isWindows || isFFIUnavailable)("bytes that are not UTF-8 are replaced in names and messages", async () => {
  using dir = tempDir("napi-invalid-utf8", {
    "addon.c": `
      #define NAPI_VERSION 9
      #include <node_api.h>
      static napi_value fail(napi_env env, napi_callback_info info) {
        napi_throw_error(env, "code \\xff", "caf\\xe9");
        return NULL;
      }
      NAPI_MODULE_INIT() {
        napi_value symbol, function;
        node_api_symbol_for(env, "symbol \\xff", NAPI_AUTO_LENGTH, &symbol);
        napi_set_named_property(env, exports, "name \\xff", symbol);
        napi_create_function(env, NULL, 0, fail, NULL, &function);
        napi_set_named_property(env, exports, "fail", function);
        return exports;
      }
    `,
    "main.js": `
      const addon = { exports: {} };
      process.dlopen(addon, process.argv[2]);
      console.log(Symbol.keyFor(addon.exports["name \\ufffd"]));
      try {
        addon.exports.fail();
      } catch (error) {
        console.log(error.code);
        console.log(error.message);
      }
    `,
  });
  const addon = compileFixture(join(String(dir), "addon.c"), {
    flags: [`-I${resolve(__dirname, "../../src/runtime/napi")}`, ...(isMacOS ? ["-undefined", "dynamic_lookup"] : [])],
  });
  await using proc = Bun.spawn({ cmd: [bunExe(), "main.js", addon], cwd: String(dir), env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({
    stdout: "symbol \ufffd\ncode \ufffd\ncaf\ufffd\n",
    stderr: "",
    exitCode: 0,
  });
});

it.skipIf(isWindows || isFFIUnavailable)(
  "every thread that waits for room in the queue of a threadsafe function gets its turn",
  async () => {
    using dir = tempDir("napi-blocked-producers", {
      "addon.c": `
      #include <node_api.h>
      #include <pthread.h>
      #include <stdio.h>
      #include <unistd.h>
      enum { QUEUE_SIZE = 2, THREADS = 8 };
      static napi_threadsafe_function function;
      static _Atomic int started;
      static int calls;
      static void call_js(napi_env env, napi_value callback, void *context, void *data) { calls++; }
      static void finalize(napi_env env, void *data, void *hint) { printf("%d calls\\n", calls); }
      static void *produce(void *unused) {
        started++;
        napi_call_threadsafe_function(function, NULL, napi_tsfn_blocking);
        napi_release_threadsafe_function(function, napi_tsfn_release);
        return NULL;
      }
      NAPI_MODULE_INIT() {
        napi_value name;
        napi_create_string_utf8(env, "name", NAPI_AUTO_LENGTH, &name);
        setbuf(stdout, NULL);
        napi_create_threadsafe_function(env, NULL, NULL, name, QUEUE_SIZE, THREADS, NULL, finalize, NULL, call_js,
                                        &function);
        for (int i = 0; i < QUEUE_SIZE; i++) napi_call_threadsafe_function(function, NULL, napi_tsfn_nonblocking);
        for (int i = 0; i < THREADS; i++) {
          pthread_t thread;
          pthread_create(&thread, NULL, produce, NULL);
          pthread_detach(thread);
        }
        while (started < THREADS) usleep(1000);
        return exports;
      }
    `,
    });
    const addon = compileFixture(join(String(dir), "addon.c"), {
      flags: [
        `-I${resolve(__dirname, "../../src/runtime/napi")}`,
        ...(isMacOS ? ["-undefined", "dynamic_lookup"] : []),
      ],
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", `process.dlopen({ exports: {} }, ${JSON.stringify(addon)})`],
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "10 calls\n", stderr: "", exitCode: 0 });
  },
);

// The addon resolves the napi_* symbols from the executable, which Windows cannot do without an import library.
describe.concurrent.skipIf(isWindows || !canCompileFixtures)("finalizers of a buffer that native code uses", () => {
  let setup: string;
  beforeAll(() => {
    using dir = tempDir("napi-buffer-finalizers", {
      "addon.c": /* c */ `
        #include <node_api.h>
        #include <stdio.h>
        #include <stdlib.h>

        static void finalize(napi_env env, void *data, void *line) {
          bool is_pending = false;
          napi_is_exception_pending(env, &is_pending);
          free(data);
          puts(is_pending ? "finalized with a pending exception" : line);
          fflush(stdout);
        }

        static napi_value create_external(napi_env env, napi_callback_info info) {
          napi_value result;
          napi_create_external_arraybuffer(env, calloc(1, 8), 8, finalize, "buffer finalized", &result);
          return result;
        }

        static napi_value add_finalizer(napi_env env, napi_callback_info info) {
          size_t argc = 1;
          napi_value view;
          napi_get_cb_info(env, info, &argc, &view, NULL, NULL);
          napi_add_finalizer(env, view, NULL, finalize, "view finalized", NULL);
          return view;
        }

        NAPI_MODULE_INIT() {
          napi_property_descriptor properties[] = {
            { "createExternal", NULL, create_external },
            { "addFinalizer", NULL, add_finalizer },
          };
          napi_define_properties(env, exports, 2, properties);
          napi_set_instance_data(env, malloc(1), finalize, "instance data finalized");
          return exports;
        }
      `,
    });
    const addon = compileFixture(join(String(dir), "addon.c"), {
      flags: [
        `-I${resolve(__dirname, "../../src/runtime/napi")}`,
        ...(isMacOS ? ["-undefined", "dynamic_lookup"] : []),
      ],
    });
    setup = `
      const addon = { exports: {} };
      process.dlopen(addon, ${JSON.stringify(addon)});
      const { createExternal, addFinalizer } = addon.exports;
      const fs = require("fs");
    `;
  });

  async function run(script: string) {
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout: stdout.trim().split("\n"), stderr, exitCode };
  }

  it("an external ArrayBuffer is finalized after the callback of the fs.write that was its last user", async () => {
    expect(
      await run(`${setup}
        fs.write(fs.openSync("/dev/null", "w"), new Uint8Array(createExternal()), () => fs.writeSync(1, "written\\n"));
        Bun.gc(true);`),
    ).toEqual({ stdout: ["written", "buffer finalized", "instance data finalized"], stderr: "", exitCode: 0 });
  });

  it.each([
    ["fs.writeFile", `fs.writeFile("/dev/null", view, () => {})`],
    ["Bun.zstdCompress", `Bun.zstdCompress(view)`],
  ])("the instance data is finalized last when a worker exits during %s", async (_, call) => {
    const inWorker = `${setup}
      (view => void ${call})(addFinalizer(Buffer.alloc(64)));
      process.exit(0);`;
    const { stdout, ...rest } = await run(
      `new (require("worker_threads").Worker)(${JSON.stringify(inWorker)}, { eval: true });`,
    );
    expect({ last: stdout.at(-1), ...rest }).toEqual({ last: "instance data finalized", stderr: "", exitCode: 0 });
  });
});

describe.skipIf(isFFIUnavailable)("cc napi integration", () => {
  // fails on windows as TCC can't link the napi_ functions
  // TinyCC's setjmp/longjmp error handling conflicts with ASan.
  it.todoIf(isWindows || isASAN)("has a different napi_env for each cc invocation", () => {
    cc1.set_instance_data(undefined, 5);
    cc2.set_instance_data(undefined, 6);
    expect(cc1.get_instance_data()).toBe(5);
    expect(cc2.get_instance_data()).toBe(6);
  });

  // broken
  it.todo("passes values correctly", () => {
    expect(cc1.get_type(undefined, 123).toString()).toBe("number");
    expect(cc1.get_type(undefined, "hello").toString()).toBe("string");
    expect(cc1.get_type(undefined, 190n).toString()).toBe("bigint");
  });
});
