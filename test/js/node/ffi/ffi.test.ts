import { describe, expect, test } from "bun:test";
import {
  bunEnv,
  bunExe,
  compileFixture,
  isArm64,
  isASAN,
  isDebug,
  isLinux,
  isMacOS,
  isMusl,
  isWindows,
  tempDir,
} from "harness";
import { readdirSync } from "node:fs";
import { totalmem } from "node:os";
import { join } from "node:path";

// What test/js/node/test/ffi does not cover.
const library = compileFixture(join(import.meta.dir, "ffi.fixture.c"));

const helpers = `
  const isLoaded = () => require("node:fs").readFileSync("/proc/self/maps", "utf8").includes(library);
  // A WeakRef holds its target until the turn ends.
  const collect = () => new Promise(setImmediate).then(() => Bun.gc(true));
  const until = async condition => {
    for (const deadline = performance.now() + 10_000; !condition(); await collect()) {
      if (performance.now() > deadline) throw new Error("still not " + condition);
    }
  };`;

// musl unloads nothing.
const seesUnloading = isLinux && !isMusl;

async function run(source: string, flags: string[] = [], env: Record<string, string> = {}, argv0?: string) {
  await using proc = Bun.spawn({
    argv0,
    cmd: [
      bunExe(),
      ...flags,
      "-e",
      `const ffi = require("node:ffi"), library = ${JSON.stringify(library)};\n${helpers}\n${source}`,
    ],
    env: { ...bunEnv, ...env },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: stdout.trim().replaceAll("\r\n", "\n"), stderr: stderr.trim(), exitCode };
}

const prints = (...lines: string[]) => ({ stdout: lines.join("\n"), stderr: "", exitCode: 0 });

const eager = { BUN_JSC_jitPolicyScale: "0.001", BUN_JSC_useConcurrentJIT: "0" };
const tiers: [string, string[], Record<string, string>][] = [
  ["--jitless", ["--jitless"], {}],
  ["baseline", [], { ...eager, BUN_JSC_useDFGJIT: "0" }],
  ["DFG", [], { ...eager, BUN_JSC_useFTLJIT: "0" }],
  ["FTL", [], eager],
];

describe.concurrent.each(tiers)("%s", (tier, flags, env) => {
  test("accepts and refuses the same values after any warm-up", async () => {
    const source = `
      const others = [undefined, null, true, "1", {}, Symbol.iterator, { valueOf() { throw new Error("converted"); } }];
      const fractions = [0.5, NaN, Infinity, 2 ** 53, -(2 ** 53)];
      const small = (min, max) => [[min, max, 0], [min - 1, max + 1, 1n, ...fractions, ...others]];
      const cases = {
        i8: ["an int8", ...small(-128, 127)],
        u8: ["a uint8", ...small(0, 255)],
        i16: ["an int16", ...small(-32768, 32767)],
        u16: ["a uint16", ...small(0, 65535)],
        i32: ["an int32", ...small(-(2 ** 31), 2 ** 31 - 1)],
        u32: ["a uint32", ...small(0, 2 ** 32 - 1)],
        i64: ["an int64", [-(2n ** 63n), 2n ** 63n - 1n, 0n, -5, 2 ** 53 - 1], [2n ** 63n, -(2n ** 63n) - 1n, ...fractions, ...others]],
        u64: ["a uint64", [2n ** 64n - 1n, 0n, 5, 2 ** 53 - 1], [2n ** 64n, -1n, -1, ...fractions, ...others]],
        f32: ["a float", [1, 0.25, -0, NaN, Infinity], [1n, ...others]],
        f64: ["a double", [1, 0.1, -0, NaN, -Infinity], [1n, ...others]],
        pointer: ["a buffer, an ArrayBuffer, a string, or a bigint", [0n, 2n ** 64n - 1n], [1, true, {}, [], () => {}, new SharedArrayBuffer(1)]],
      };
      const lib = new ffi.DynamicLibrary(library);
      let checks = 0;
      for (const [type, [description, valid, invalid]] of Object.entries(cases)) {
        const echo = lib.getFunction("echo_" + type, { arguments: [type], return: type });
        const expected = value => (/[iu]64/.test(type) ? BigInt(value) : value);
        for (const warm of valid) {
          const call = new Function("echo", "return value => echo(value)")(echo);
          for (let i = 0; i < 500; i++) call(warm);
          for (const value of valid) {
            if (!Object.is(call(value), expected(value))) console.log(type, value, call(value));
            checks++;
          }
          for (const value of invalid) {
            try {
              console.log(type, value, call(value));
            } catch ({ code, message }) {
              if (code !== "ERR_INVALID_ARG_VALUE" || message !== "Argument 0 must be " + description) console.log(type, value, message);
              checks++;
            }
          }
        }
      }
      console.log(checks);`;
    expect(await run(source, flags, env)).toEqual(prints("641"));
  });

  test("a hot call notices close(), detached buffers and resized buffers", async () => {
    const source = `
      const { lib, functions: { echo_pointer } } = ffi.dlopen(library, { echo_pointer: { arguments: ["buffer"], return: "pointer" } });
      const call = value => echo_pointer(value);
      const tell = value => { try { call(value); console.log("called"); } catch (error) { console.log(error.code, error.message); } };
      const small = new Uint8Array(4), view = new DataView(new ArrayBuffer(8), 2), resizable = new Uint8Array(new ArrayBuffer(8, { maxByteLength: 65536 }), 4);
      const addresses = [small, view, resizable].map(call);
      for (let i = 0; i < 2000; i++) call([small, view, resizable][i % 3]);
      for (const size of [65536, 2]) resizable.buffer.resize(size);
      tell(resizable);
      try { ffi.getRawPointer(resizable); } catch (error) { console.log(error.code); }
      resizable.buffer.resize(8);
      Bun.gc(true);
      console.log([small, view, resizable].every((value, i) => call(value) === addresses[i] && ffi.getRawPointer(value) === addresses[i]));
      for (const value of [small, view, resizable]) {
        value.buffer.transfer();
        tell(value);
      }
      tell(small.buffer);
      tell(-1n);
      tell("a\\0b");
      let calls = 0;
      try {
        for (;;) {
          if (++calls === 5000) lib.close();
          call(null);
        }
      } catch (error) {
        console.log(calls, error.code);
      }`;
    expect(await run(source, flags, env)).toEqual(
      prints(
        "ERR_INVALID_ARG_VALUE Argument 0 is an ArrayBufferView backed by a detached ArrayBuffer",
        "ERR_INVALID_ARG_VALUE",
        "true",
        ...Array(3).fill("ERR_INVALID_ARG_VALUE Argument 0 is an ArrayBufferView backed by a detached ArrayBuffer"),
        "ERR_INVALID_ARG_VALUE Argument 0 is a detached ArrayBuffer",
        "ERR_INVALID_ARG_VALUE Argument 0 must be a non-negative pointer bigint",
        "ERR_INVALID_ARG_VALUE Argument 0 must not contain null bytes",
        "5000 ERR_FFI_LIBRARY_CLOSED",
      ),
    );
  });

  test("32 arguments, and no more", async () => {
    const source = `
      const types = Array(8).fill(["i8", "f64", "u16", "f32"]).flat();
      const values = Array.from({ length: 8 }, (_, n) => [-n, n + 0.5, 65535 - n, n + 0.25]).flat();
      const lib = new ffi.DynamicLibrary(library);
      const sum = lib.getFunction("sum_32", { arguments: types, return: "f64" });
      const call = new Function("sum", "return () => sum(" + values + ")")(sum);
      const results = new Set();
      for (let i = 0; i < 2000; i++) results.add(call()).add(sum(...values));
      console.log(...results);
      for (const use of [signature => lib.getFunction("echo_i8", signature), signature => lib.registerCallback(signature, () => {})]) {
        try {
          use({ arguments: [...types, "i8"] });
        } catch (error) {
          console.log(error.code, error.message);
        }
      }`;
    expect(await run(source, flags, env)).toEqual(
      prints(
        "2359287",
        "ERR_FFI_CALL_FAILED Function echo_i8 has 33 arguments, but at most 32 are supported",
        "ERR_FFI_CALL_FAILED Function <callback> has 33 arguments, but at most 32 are supported",
      ),
    );
  });

  // Those pass variadic arguments in other places than fixed ones, and a signature cannot tell them apart.
  test.skipIf(isArm64 && (isWindows || isMacOS))("variadic functions get doubles", async () => {
    const source = `
      const sum = new ffi.DynamicLibrary(library).getFunction("sum_variadic", { arguments: ["i32", "f64", "f64"], return: "f64" });
      let wrong = 0;
      for (let i = 0; i < 5000; i++) wrong += sum(2, 256 * i, 0.5) !== 256 * i + 0.5;
      console.log(wrong);`;
    expect(await run(source, flags, env)).toEqual(prints("0"));
  });

  if (tier === "--jitless") {
    test("registerCallback() throws", async () => {
      const source = `
        try {
          new ffi.DynamicLibrary(library).registerCallback(() => {});
        } catch (error) {
          console.log(error.code, error.message);
        }`;
      expect(await run(source, flags, env)).toEqual(
        prints(
          "ERR_RX_MEMORY_NOT_SUPPORTED Executable memory is not supported in this environment, but is required for FFI callbacks",
        ),
      );
    });
    return;
  }

  test("a buffer and a string outlive a collection in a callback", async () => {
    const source = `
      const { lib, functions: { call_then_read } } = ffi.dlopen(library, { call_then_read: { arguments: ["function", "pointer"], return: "i32" } });
      let collects = false, depth = 0, wrong = 0;
      const callback = lib.registerCallback(() => {
        if (depth++ < 2) wrong += call_then_read(callback, Buffer.alloc(5000, "z").toString()) !== 122;
        depth--;
        if (collects) Bun.gc(true);
      });
      for (let i = 0; i < 1000; i++) {
        collects = i % 250 === 249;
        wrong += call_then_read(callback, Uint8Array.of(i & 255)) !== (i & 255);
        wrong += call_then_read(callback, "a" + i) !== 97;
      }
      console.log(wrong);`;
    expect(await run(source, flags, env)).toEqual(prints("0"));
  });
});

describe.concurrent("callbacks", () => {
  const repeat = `const open = () => ffi.dlopen(library, { call_repeatedly: { arguments: ["function", "i32"], return: "i32" } });
    const signature = { arguments: ["i32"], return: "i32" };`;

  test("32 arguments", async () => {
    const source = `
      const { lib, functions } = ffi.dlopen(library, { call_with_32: { arguments: ["function"], return: "f64" } });
      const callback = lib.registerCallback({ arguments: Array(8).fill(["i8", "f64", "u16", "f32"]).flat(), return: "f64" }, (...values) => {
        console.log(values.slice(-8).join());
        return values.length + 0.5;
      });
      console.log(functions.call_with_32(callback));`;
    expect(await run(source)).toEqual(prints("-6,6.5,65529,6.25,-7,7.5,65528,7.25", "32.5"));
  });

  test.each(["lib.unregisterCallback(callback)", "lib.close()"])(
    "%s while native code goes on calling",
    async statement => {
      const source = `${repeat}
      const other = open();
      const collects = other.lib.registerCallback(signature, () => (Bun.gc(true), other.lib.registerCallback(signature, () => 1000), 0));
      const { lib, functions } = open();
      const callback = lib.registerCallback(signature, i => {
        if (i === 2) {
          ${statement};
          other.functions.call_repeatedly(collects, 2);
        }
        return 1;
      });
      console.log(functions.call_repeatedly(callback, 6));
      other.lib.close();
      Bun.gc(true);`;
      expect(await run(source)).toEqual(prints("3"));
    },
  );

  test("outlive every reference to the library", async () => {
    const source = `${repeat}
      const callback = (() => open().lib.registerCallback(signature, i => i * 2))();
      await collect();
      console.log(open().functions.call_repeatedly(callback, 4));`;
    expect(await run(`(async () => {${source}})()`)).toEqual(prints("12"));
  });

  test("take a bounded number of addresses while native code goes on calling", async () => {
    const source = `${repeat}
      const { lib, functions } = open();
      const addresses = new Set();
      const callback = lib.registerCallback(signature, () => {
        const address = lib.registerCallback(signature, () => 1);
        lib.unregisterCallback(address);
        addresses.add(address);
        return functions.call_repeatedly(address, 1);
      });
      console.log(functions.call_repeatedly(callback, 5000), addresses.size);`;
    expect(await run(source)).toEqual(prints("0 1025"));
  });

  test.skipIf(!seesUnloading).each(["close()", "functions.call_repeatedly(lib.registerCallback(signature, close), 1)"])(
    "do nothing for the finalizer of a library after %s",
    async statement => {
      const source = `${repeat}
      const other = new ffi.DynamicLibrary(null);
      let { lib, functions } = open();
      lib.getFunction("call_on_unload", { arguments: ["function"] })(lib.registerCallback(() => console.log("called")));
      const close = () => (lib.close(), 0);
      ${statement};
      other.unregisterCallback(other.registerCallback(() => {}));
      await collect();
      lib = functions = undefined;
      await until(() => !isLoaded());
      console.log("unloaded");`;
      expect(await run(`(async () => {${source}})()`)).toEqual(prints("unloaded"));
    },
  );

  const stores = `const { lib, functions } = ffi.dlopen(library, {
      store: { arguments: ["function"] },
      store_for_exit: { arguments: ["function"] },
      call_stored: { arguments: ["i32"], return: "i32" },
    });
    const signature = { arguments: ["i32"], return: "i32" };`;

  test.each(["", "process.exit()"])("do nothing after their Worker has ended with %j", async ending => {
    const source = `${stores}
      const body = \`const ffi = require("node:ffi"), library = \${JSON.stringify(library)}; ${stores}
        functions.store_for_exit(lib.registerCallback(signature, i => i + 1));
        require("node:worker_threads").parentPort.postMessage(functions.call_stored(1));
        ${ending}\`;
      new (require("node:worker_threads").Worker)(body, { eval: true })
        .on("message", console.log)
        .on("exit", () => console.log(functions.call_stored(1)));`;
    expect(await run(source)).toEqual(prints("2", "0"));
  });

  test("do nothing after their file has ended under bun test --isolate", async () => {
    const file = `const ffi = require("node:ffi"), library = ${JSON.stringify(library)}; ${stores}
      require("bun:test").test("calls", () => {
        if (process.env.STORED) {
          console.log(functions.call_stored(1));
          Bun.gc(true);
          console.log(functions.call_stored(1));
        }
        functions.store(lib.registerCallback(signature, i => i + 1));
        console.log(functions.call_stored(1));
      });`;
    using dir = tempDir("node-ffi-isolate", {
      "a.test.js": file,
      "b.test.js": `process.env.STORED = "1";\n${file}`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "--isolate", "./a.test.js", "./b.test.js"],
      cwd: String(dir),
      env: bunEnv,
      stderr: "ignore",
    });
    expect((await proc.stdout.text()).trim().split(/\r?\n/).slice(1)).toEqual(["2", "0", "0", "2"]);
    expect(await proc.exited).toBe(0);
  });

  test.each(["", "process.exit()"])("do nothing while the process ends with %j", async ending => {
    const source = `${stores}
      functions.store_for_exit(lib.registerCallback(signature, () => { throw new Error("called"); }));
      ${ending}`;
    const ASAN_OPTIONS = `${bunEnv.ASAN_OPTIONS ?? ""}:detect_leaks=0`;
    expect(await run(source, [], { BUN_DESTRUCT_VM_ON_EXIT: "0", ASAN_OPTIONS })).toEqual(prints());
    expect(await run(source, [], { BUN_DESTRUCT_VM_ON_EXIT: "1" })).toEqual(prints());
  });

  test("a Worker ends with callbacks registered", async () => {
    const source = `
      const { Worker } = require("node:worker_threads");
      const body = \`const ffi = require("node:ffi"), library = \${JSON.stringify(library)}; ${repeat}
        const { lib, functions } = open();
        functions.call_repeatedly(lib.registerCallback(signature, i => (i === 1 && process.exit(7), 0)), 3);\`;
      new Worker(body, { eval: true }).on("exit", console.log);`;
    expect(await run(source)).toEqual(prints("7"));
  });

  test("keep the async context of the caller", async () => {
    const source = `${repeat}
      const storage = new (require("node:async_hooks").AsyncLocalStorage)();
      const { lib, functions } = open();
      const callback = lib.registerCallback(signature, () => storage.getStore());
      console.log(storage.run(5, () => functions.call_repeatedly(callback, 2)));`;
    expect(await run(source)).toEqual(prints("10"));
  });
});

describe.concurrent("DynamicLibrary", () => {
  test("signatures, names and life cycle", async () => {
    const source = `
      const i32 = { arguments: ["i32"], return: "i32" };
      const lib = new ffi.DynamicLibrary(library);
      const echo = lib.getFunction("echo_i32", i32);
      const disposed = () => {
        using opened = ffi.dlopen(library, { echo_i32: i32 });
        return opened.functions.echo_i32;
      };
      for (const use of [
        () => [echo.name, echo.length, echo === lib.getFunction("echo_i32", i32), echo === lib.functions.echo_i32, echo.pointer === ffi.dlsym(lib, "echo_i32")].join(),
        () => lib.getFunction("echo_u8", { arguments: ["bool"], return: "bool" })(1),
        () => lib.getFunction("echo_u8", { arguments: ["bool"], return: "bool" })(true),
        () => echo(),
        () => echo(1, 2),
        () => ffi.DynamicLibrary(library),
        () => ffi.dlopen(library + "\\0"),
        () => lib.getSymbol("echo_i32\\0"),
        () => lib.getFunction("echo_i32\\0", i32),
        () => lib.getFunction("echo_i32", { arguments: ["i32"], return: "u32" }),
        () => lib.getFunction("echo_i8", { return: "i8\\0" }),
        () => lib.getFunction("echo_i8", { arguments: ["i8\\0"] }),
        () => lib.getFunction("echo_i8", { return: 1 }),
        () => lib.getFunction("echo_i8", { arguments: "i8" }),
        () => lib.getFunction("echo_i8", { arguments: [1] }),
        () => lib.getFunction("echo_i8", { return: "i9" }),
        () => lib.getFunction("echo_i8", new Proxy({}, { has() { throw new Error("has"); } })),
        () => lib.getFunctions([]),
        () => lib.getFunctions({ echo_i8: 1 }),
        () => { try { lib.getFunctions({ echo_i8: {}, missing: {} }); } catch (error) { return error.code + " " + Object.keys(lib.functions).sort(); } },
        () => disposed()(1),
        () => [lib[Symbol.dispose](), ffi.dlclose(lib), lib.path === library].join(),
        () => echo(1),
        () => lib.getFunction("echo_i32", i32),
        () => lib.getFunctions(),
        () => lib.getSymbol("echo_i32"),
        () => lib.symbols,
        () => lib.registerCallback(() => {}),
      ]) {
        try {
          console.log(use());
        } catch (error) {
          console.log(error.code, error.message);
        }
      }`;
    expect(await run(source)).toEqual(
      prints(
        "echo_i32,1,true,true,true",
        "1",
        "ERR_INVALID_ARG_VALUE Argument 0 must be a uint8",
        "ERR_INVALID_ARG_VALUE Invalid argument count: expected 1, got 0",
        "ERR_INVALID_ARG_VALUE Invalid argument count: expected 1, got 2",
        "ERR_CONSTRUCT_CALL_REQUIRED Class constructor DynamicLibrary cannot be invoked without 'new'",
        "ERR_INVALID_ARG_VALUE Library path must not contain null bytes",
        "ERR_INVALID_ARG_VALUE Symbol name must not contain null bytes",
        "ERR_INVALID_ARG_VALUE Function name must not contain null bytes",
        "ERR_INVALID_ARG_VALUE Function echo_i32 was already requested with a different signature",
        "ERR_INVALID_ARG_VALUE Return value type of function echo_i8 must not contain null bytes",
        "ERR_INVALID_ARG_VALUE Argument 0 of function echo_i8 must not contain null bytes",
        "ERR_INVALID_ARG_TYPE Return value type of function echo_i8 must be a string",
        "ERR_INVALID_ARG_TYPE Arguments list of function echo_i8 must be an array",
        "ERR_INVALID_ARG_TYPE Argument 0 of function echo_i8 must be a string",
        "ERR_INVALID_ARG_VALUE Unsupported FFI type: i9",
        "undefined has",
        "ERR_INVALID_ARG_TYPE Functions signatures must be an object",
        "ERR_INVALID_ARG_TYPE Signature of function echo_i8 must be an object",
        "ERR_FFI_CALL_FAILED echo_i32,echo_u8",
        "ERR_FFI_LIBRARY_CLOSED Library is closed",
        ",,true",
        "ERR_FFI_LIBRARY_CLOSED Library is closed",
        "ERR_FFI_LIBRARY_CLOSED Library is closed",
        "ERR_FFI_LIBRARY_CLOSED Library is closed",
        "ERR_FFI_LIBRARY_CLOSED Library is closed",
        "ERR_FFI_LIBRARY_CLOSED Library is closed",
        "ERR_FFI_LIBRARY_CLOSED Library is closed",
      ),
    );
  });

  test("a getter of a signature closes the library", async () => {
    const source = `
      for (const use of [
        (lib, signature) => lib.getFunction("echo_i8", signature),
        (lib, signature) => lib.getFunctions({ echo_u8: {}, echo_i8: signature }),
        (lib, signature) => lib.getFunctions({ echo_i8: {}, get echo_u8() { lib.close(); return {}; } }),
        (lib, signature) => lib.registerCallback(signature, () => {}),
      ]) {
        const lib = new ffi.DynamicLibrary(library);
        try {
          console.log(use(lib, { get arguments() { lib.close(); return []; } }));
        } catch (error) {
          console.log(error.code);
        }
      }`;
    expect(await run(source)).toEqual(prints(...Array(4).fill("ERR_FFI_LIBRARY_CLOSED")));
  });

  test("a getter of a signature requests the function with another one", async () => {
    const source = `
      const lib = new ffi.DynamicLibrary(library);
      try {
        lib.getFunctions({
          echo_i32: { arguments: ["i32"], return: "i32" },
          get echo_i8() { lib.getFunction("echo_i32", {}); return {}; },
        });
      } catch (error) {
        console.log(error.message, Object.keys(lib.functions).join());
      }`;
    expect(await run(source)).toEqual(
      prints("Function echo_i32 was already requested with a different signature echo_i32"),
    );
  });

  test("a function keeps its library loaded", async () => {
    const source = `
      const echo = (() => new ffi.DynamicLibrary(library).getFunction("echo_i32", { arguments: ["i32"], return: "i32" }))();
      await collect();
      console.log(echo(3));`;
    expect(await run(`(async () => {${source}})()`)).toEqual(prints("3"));
  });

  test.skipIf(!seesUnloading)("stays loaded when it is collected", async () => {
    const source = `
      let isCollected = false;
      const registry = new FinalizationRegistry(() => (isCollected = true));
      const callback = new (require("bun:ffi").JSCallback)(() => console.log("called"), {});
      const keeps = (() => {
        const { lib, functions } = ffi.dlopen(library, { call_on_unload: { arguments: ["function"] } });
        functions.call_on_unload(BigInt(callback.ptr));
        registry.register(lib);
        return functions.call_on_unload.pointer;
      })();
      await until(() => isCollected);
      await collect();
      console.log(isLoaded());
      require("bun:ffi").CFunction({ ptr: Number(keeps), args: ["ptr"] })(null);`;
    expect(await run(`(async () => {${source}})()`)).toEqual(prints("true"));
  });

  test.skipIf(!seesUnloading).each([
    ["node:ffi", `lib.registerCallback(signature, callback)`],
    ["bun:ffi", `BigInt(new (require("bun:ffi").JSCallback)(callback, { args: ["i32"], returns: "i32" }).ptr)`],
  ])("is unloaded once it is off the stack, closed in a callback of %s", async (_, register) => {
    const source = `
      const signature = { arguments: ["i32"], return: "i32" };
      const { lib, functions } = ffi.dlopen(library, { call_repeatedly: { arguments: ["function", "i32"], return: "i32" } });
      const callback = () => {
        lib.close();
        // This runs the event loop.
        require("bun:test").expect(collect()).resolves.toBeNumber();
        return Number(isLoaded());
      };
      console.log(functions.call_repeatedly(${register}, 1));
      await until(() => !isLoaded());
      console.log("unloaded", lib.path === library);`;
    expect(await run(`(async () => {${source}})()`)).toEqual(prints("1", "unloaded true"));
  });

  describe.skipIf(isMusl)("close()", () => {
    const opens = `const open = (path = library) => ffi.dlopen(path, {
        version: { return: "i32" },
        count_unload: { arguments: ["buffer"] },
        print_on_unload: {},
        call_repeatedly: { arguments: ["function", "i32"], return: "i32" },
      });
      const signature = { arguments: ["i32"], return: "i32" };
      const inCallback = (use, { lib, functions } = open()) =>
        functions.call_repeatedly(lib.registerCallback(signature, () => (use(lib, functions), 0)), 1);
      const close = (lib, functions) => (functions.print_on_unload(), lib.close());
      const closeNow = ({ lib, functions } = open()) => close(lib, functions);`;

    test("has unloaded the library when it returns", async () => {
      const source = `${opens}
        const { lib, functions } = open(), unloads = new Int32Array(1);
        functions.count_unload(unloads);
        lib.close();
        console.log(unloads[0]);`;
      expect(await run(source)).toEqual(prints("1"));
    });

    test.each(["closeNow(first)", "inCallback(close, first)"])("%s lets another file take the path", async close => {
      using dir = tempDir("node-ffi-replace", {});
      const next = compileFixture(join(import.meta.dir, "ffi.fixture.c"), { flags: ["-DVERSION=2"] });
      const source = `${opens}
        const fs = require("node:fs"), path = ${JSON.stringify(join(String(dir), "library"))} + "." + ffi.suffix;
        fs.copyFileSync(library, path);
        const first = open(path);
        ${close};
        open().lib.close();
        fs.rmSync(path);
        fs.copyFileSync(${JSON.stringify(next)}, path);
        const { lib, functions } = open(path);
        console.error(functions.version());
        lib.close();`;
      expect(await run(source)).toEqual({ stdout: "unloaded", stderr: "2", exitCode: 0 });
    });

    test.each(["closeNow()", "inCallback(close)"])("%s on beforeExit does not emit it again", async close => {
      const source = `${opens}
        let calls = 0;
        process.on("beforeExit", () => (++calls > 3 ? process.exit() : ${close}));
        process.on("exit", () => console.error(calls));`;
      expect(await run(source)).toEqual({ stdout: "unloaded", stderr: "1", exitCode: 0 });
    });

    const inWorker = (body: string) =>
      `const worker = new (require("node:worker_threads").Worker)(${JSON.stringify(
        `const ffi = require("node:ffi"), library = ${JSON.stringify(library)}; ${opens} ${body}`,
      )}, { eval: true });`;

    test.each([`closeNow(); process.exit()`, `process.on("exit", () => closeNow())`])(
      "unloads with %s, also in a Worker",
      async ending => {
        expect(await run(`${opens} ${ending}`)).toEqual(prints("unloaded"));
        expect(await run(inWorker(ending))).toEqual(prints("unloaded"));
      },
    );

    const endings = [
      `inCallback(() => lib.close(), first); process.exit()`,
      `inCallback(() => (lib.close(), process.exit()), first)`,
      `process.on("exit", () => inCallback(() => lib.close(), first))`,
    ];

    test.skipIf(!seesUnloading).each(endings)(
      "leaves the library loaded if the process ends first: %s",
      async ending => {
        const source = `${opens}
        const other = new ffi.DynamicLibrary(null), first = open(), { lib } = first;
        lib.getFunction("call_on_unload", { arguments: ["function"] })(other.registerCallback(() => console.log("called")));
        first.functions.print_on_unload();
        ${ending}`;
        // With a sanitizer the process ends through exit(), which runs the finalizers of what is loaded.
        expect(await run(source)).toEqual(prints(isASAN ? "unloaded" : ""));
      },
    );

    test
      .skipIf(!seesUnloading)
      .each([
        ...endings,
        `inCallback(() => { lib.close(); require("node:worker_threads").parentPort.postMessage(0); for (;;); }, first)`,
      ])("leaves the library loaded if the Worker ends first: %s", async ending => {
      const source = `${inWorker(`const first = open(), { lib } = first; ${ending}`)}
        worker.on("message", () => worker.terminate()).on("exit", () => console.log(isLoaded()));`;
      expect(await run(source)).toEqual(prints("true"));
    });

    test("throws what a callback of the finalizer throws", async () => {
      const source = `${opens}
        const { lib } = open();
        lib.registerCallback(() => {});
        const throws = new (require("bun:ffi").JSCallback)(() => { throw new Error("thrown"); }, {});
        lib.getFunction("call_on_unload", { arguments: ["function"] })(BigInt(throws.ptr));
        try { lib.close(); } catch (error) { console.log(error.message); }`;
      expect(await run(source)).toEqual(prints("thrown"));
    });

    test
      .skipIf(!seesUnloading)
      .each([
        "lib.close()",
        "inCallback(() => lib.close(), first)",
        "const user = new ffi.DynamicLibrary(process.env.USER_OF_LIBRARY); lib.close(); user.close()",
      ])("of what the finalizer opens again: %s", async ending => {
      const user = compileFixture(join(import.meta.dir, "ffi.fixture.c"), { flags: ["-Wl,--no-as-needed", library] });
      const source = `${opens}
        const other = new ffi.DynamicLibrary(null), first = open(), { lib } = first;
        lib.getFunction("call_on_unload", { arguments: ["function"] })(other.registerCallback(() => {
          const { lib, functions } = open();
          console.log(functions.version());
          lib.close();
        }));
        ${ending};
        setImmediate(() => console.log(isLoaded()));`;
      expect(await run(source, [], { USER_OF_LIBRARY: user })).toEqual(prints("1", "false"));
    });

    test("leaves no copy of a library from a virtual file system", async () => {
      using dir = tempDir("node-ffi-vfs", {});
      const next = compileFixture(join(import.meta.dir, "ffi.fixture.c"), { flags: ["-DVERSION=2"] });
      const source = `${opens}
        const fs = require("node:fs"), files = require("node:vfs").create();
        files.writeFileSync("/1", fs.readFileSync(library));
        files.writeFileSync("/2", fs.readFileSync(${JSON.stringify(next)}));
        const root = files.mount(), at = name => open(require("node:path").join(root, name));
        const first = at("1"), second = at("2");
        console.log(first.functions.version(), second.functions.version());
        first.lib.close();
        console.log(at("2").functions.version(), at("1").functions.version());`;
      const env = { TMPDIR: String(dir), TMP: String(dir), TEMP: String(dir) };
      expect(await run(source, ["--experimental-vfs", "--no-warnings"], env)).toEqual(prints("1 2", "2 1"));
      if (!isWindows) expect(readdirSync(String(dir))).toEqual([]);
    });

    test.skipIf(isWindows)("leaves no copy if the Worker ends while it loads", async () => {
      using dir = tempDir("node-ffi-vfs-worker", { copies: {} });
      const waits = compileFixture(join(import.meta.dir, "ffi.fixture.c"), { flags: ["-DWAITS_ON_LOAD"] });
      const source = `process.chdir(${JSON.stringify(String(dir))});
        ${inWorker(`const files = require("node:vfs").create();
          files.writeFileSync("/1", require("node:fs").readFileSync(${JSON.stringify(waits)}));
          open(files.mount() + "/1");`)}
        const fs = require("node:fs");
        while (!fs.existsSync("loading"));
        console.log(fs.readdirSync("copies").length);
        worker.terminate().then(() => console.log(fs.readdirSync("copies").length));
        fs.writeFileSync("go", "");`;
      const env = { TMPDIR: join(String(dir), "copies") };
      expect(await run(source, ["--experimental-vfs", "--no-warnings"], env)).toEqual(prints("1", "0"));
    });

    test("disables every callback while the script is being ended", async () => {
      const source = `${opens}
        const other = open(), { lib } = open();
        const spin = other.lib.getFunction("spin", { arguments: ["i32"] });
        const use = (lib, milliseconds) => (spin(milliseconds), lib.close());
        for (let i = 0; i < 3; i++) use(open().lib, 0);
        const callbacks = Array.from({ length: 10 }, () => lib.registerCallback(signature, () => 1));
        try {
          // The time runs out in native code, and nothing looks at it before close().
          require("node:vm").runInNewContext("use(lib, 50); for (;;);", { use, lib }, { timeout: 20 });
        } catch (error) {
          console.log(error.code);
        }
        lib.close();
        console.log(callbacks.filter(callback => other.functions.call_repeatedly(callback, 1)).length);`;
      expect(await run(source)).toEqual(prints("ERR_SCRIPT_EXECUTION_TIMEOUT", "0"));
    });
  });

  test.skipIf(!seesUnloading)("refuses a library for glibc where the process runs on musl", async () => {
    const source = `
      try {
        new ffi.DynamicLibrary(library);
      } catch (error) {
        console.log(error.code, error.message.includes("is linked against glibc"));
      }`;
    expect(await run(source, [], { BUN_INTERNAL_NAPI_FORCE_MUSL_CHECK: "1" })).toEqual(
      prints("ERR_FFI_CALL_FAILED true"),
    );
  });

  test("odd names, receivers and subclasses", async () => {
    const source = `
      class Library extends ffi.DynamicLibrary {}
      const lib = new Library(library);
      console.log(lib instanceof Library, lib.path === library, Object.keys(lib).join());
      for (const use of [
        () => lib.getSymbol(""),
        () => lib.getFunctions({ 0: {} }),
        () => lib.unregisterCallback(0n),
        () => lib.unregisterCallback(2n ** 64n - 1n),
        () => Library.prototype.close.call({}),
        () => Object.create(lib).path,
        () => new (lib.getFunction("echo_i8", {}))(),
        () => new ffi.DynamicLibrary(Buffer.alloc(1 << 24, "x").toString()),
      ]) {
        try {
          console.log(use());
        } catch (error) {
          console.log(error.name, error.code);
        }
      }`;
    expect(await run(source)).toEqual(
      prints(
        "true true path,symbols",
        "Error ERR_FFI_CALL_FAILED",
        "Error ERR_FFI_CALL_FAILED",
        "TypeError ERR_INVALID_ARG_VALUE",
        "TypeError ERR_INVALID_ARG_VALUE",
        "TypeError undefined",
        "TypeError undefined",
        "TypeError undefined",
        "Error ERR_FFI_CALL_FAILED",
      ),
    );
  });
});

test.concurrent("the result of getRawPointer() keeps the buffer alive, and no longer than itself", async () => {
  const source = `
    const make = () => {
      const bytes = Buffer.from([1, 2, 3, 4]);
      return { buffer: new WeakRef(bytes), pointer: ffi.getRawPointer(bytes) };
    };
    const held = make(), dropped = make();
    dropped.pointer = undefined;
    await until(() => !dropped.buffer.deref());
    console.log(ffi.getUint8(held.pointer, 3), held.buffer.deref()[3]);
    held.pointer = undefined;
    await until(() => !held.buffer.deref());`;
  expect(await run(`(async () => {${source}})()`)).toEqual(prints("4 4"));
});

test.concurrent("getRawPointer() leaks no buffer", async () => {
  const source = `
    const count = () => (Bun.gc(true), require("bun:jsc").heapStats().objectTypeCounts);
    const before = count();
    for (let i = 0; i < 20000; i++) ffi.getRawPointer(new Uint8Array(16));
    const after = count();
    console.log(["Uint8Array", "HeapBigInt"].map(name => (after[name] ?? 0) - (before[name] ?? 0) < 100).join());`;
  expect(await run(source)).toEqual(prints("true,true"));
});

test.concurrent("memory helpers", async () => {
  const source = `
    const bytes = new Uint8Array(16), pointer = ffi.getRawPointer(bytes);
    ffi.setUint64(pointer, 1, 0x7ff4000000000001n);
    console.log(ffi.getFloat64(pointer, 1), ffi.getUint64(pointer, 1));
    ffi.setUint32(pointer, 0, 0xffa00001);
    console.log(ffi.getFloat32(pointer), ffi.getInt8(pointer, 3), ffi.getUint16(pointer, 2), ffi.getInt32(pointer));
    bytes.set([0x61, 0xff, 0xc3, 0xa9, 0]);
    console.log(JSON.stringify(ffi.toString(pointer)));
    for (const empty of [ffi.toArrayBuffer(0n, 0, false), ffi.toBuffer(pointer, 0, false).buffer]) console.log(empty.byteLength, empty.detached);
    const borrowed = ffi.toArrayBuffer(pointer, 4, false).transfer();
    bytes[0] = 9;
    console.log(new Uint8Array(borrowed)[0]);
    ffi.exportArrayBufferView(bytes.subarray(0, 8), pointer + 1n, 8);
    console.log(bytes.subarray(0, 4).join());`;
  expect(await run(source)).toEqual(
    prints("NaN 9219994337134247937n", "NaN -1 65440 -6291455", '"a�é"', "0 false", "0 false", "9", "9,9,255,195"),
  );
});

test.concurrent("views without a copy", async () => {
  const source = `
    const { isMarkedAsUntransferable } = require("node:worker_threads");
    const { echo_pointer } = ffi.dlopen(library, { echo_pointer: { arguments: ["buffer"], return: "pointer" } }).functions;
    const bytes = Buffer.alloc(8), pointer = ffi.getRawPointer(bytes);
    for (const make of [ffi.toBuffer, ffi.toArrayBuffer]) {
      for (const length of [0, 8]) {
        const value = make(pointer, length, false), buffer = value.buffer ?? value;
        console.log(ffi.getRawPointer(value) === pointer, echo_pointer(value) === pointer, isMarkedAsUntransferable(buffer));
      }
    }
    const { buffer } = ffi.toBuffer(pointer, 8, false);
    try {
      structuredClone(buffer, { transfer: [buffer] });
    } catch (error) {
      console.log(error.name);
    }
    console.log(ffi.getRawPointer(ffi.toBuffer(pointer, 0)), isMarkedAsUntransferable(ffi.toBuffer(pointer, 8).buffer));`;
  expect(await run(source)).toEqual(
    prints("true true true", "true true true", "true true false", "true true false", "DataCloneError", "0n false"),
  );
});

test.skipIf(isASAN || isDebug || totalmem() < 8 * 2 ** 30)(
  "strings of a gigabyte",
  async () => {
    const source = `
      const tell = use => { try { console.log(use()); } catch (error) { console.log(error.code ?? error.name); } };
      const bytes = Buffer.alloc(2 ** 30 + 3, "é");
      bytes[2 ** 30 + 2] = 0;
      tell(() => ffi.toString(ffi.getRawPointer(bytes)).length);
      const name = Buffer.alloc(2 ** 30 + 1, 0xe9).toString("latin1");
      tell(() => new ffi.DynamicLibrary(name));
      const lib = new ffi.DynamicLibrary(library);
      tell(() => lib.getSymbol(name));
      tell(() => lib.getFunction(name, {}));
      tell(() => lib.getFunction("version", { return: name }));`;
    expect(await run(source)).toEqual(
      prints(String(2 ** 29 + 1), "ERR_FFI_CALL_FAILED", ...Array(3).fill("ERR_INVALID_ARG_VALUE")),
    );
  },
  60_000,
);

test.concurrent.skipIf(isWindows)('as node, "ffi" is a package, but for Bun.build()', async () => {
  using dir = tempDir("node-ffi-build", {
    "package.json": JSON.stringify({ imports: { "#ffi": "ffi" } }),
    "node_modules/ffi/index.js": `exports.dlopen = () => "package";`,
    "entry.js": `export { dlopen } from "ffi"; export { dlopen as other } from "#ffi";`,
    "macro.mjs": `import { dlopen } from "ffi" with { type: "macro" };
      import { dlopen as other } from "#ffi" with { type: "macro" };
      export default [dlopen(), other()];
      export * from "#ffi";`,
    "main.cjs": `module.exports = Promise.all([require("ffi").dlopen(), require("#ffi").dlopen()]);`,
  });
  const path = (name: string) => JSON.stringify(join(String(dir), name));
  const source = `(async () => {
    console.log(...(await require(${path("main.cjs")})));
    for (const entry of [${path("entry.js")}, ${path("macro.mjs")}]) {
      const { outputs } = await Bun.build({ entrypoints: [entry], target: "bun" });
      console.log(...(await outputs[0].text()).match(/"bun:ffi"|"package"/g));
    }
  })()`;
  expect(await run(source, ["--no-warnings"], {}, "node")).toEqual(
    prints("package package", '"bun:ffi" "bun:ffi"', '"bun:ffi" "package" "package"'),
  );
});

test.concurrent("export functions", async () => {
  const source = `
    const bytes = Buffer.alloc(6), pointer = ffi.getRawPointer(bytes);
    const resizable = new ArrayBuffer(8, { maxByteLength: 8 });
    const outside = [new Uint8Array(resizable, 4, 4), new DataView(resizable, 4, 4)];
    resizable.resize(2);
    for (const use of [
      () => ffi.exportString("é", pointer, 6, ""),
      () => ffi.exportString("é", pointer, 6, "LATIN1"),
      () => ffi.exportString("é", pointer, 4, "ucs2"),
      () => ffi.exportString("", pointer, 1),
      () => ffi.exportString("é", pointer, 2),
      () => ffi.exportString("é", pointer, 6, "buffer"),
      () => ffi.exportString("", 0n, 1),
      () => ffi.exportBuffer(Object.setPrototypeOf(Uint8Array.of(1), Object.create(Buffer.prototype)), pointer, 1),
      () => ffi.exportBuffer(new Uint8Array(1), pointer, 1),
      () => ffi.exportBuffer(Object.defineProperty(Buffer.alloc(4), "length", { value: 1 }), pointer, 1),
      () => ffi.exportArrayBuffer(new SharedArrayBuffer(1), pointer, 1),
      () => ffi.exportArrayBufferView(outside[0], pointer, 0),
      () => ffi.exportArrayBufferView(outside[1], pointer, 0),
    ]) {
      bytes.fill(7);
      try {
        use();
        console.log(bytes.toString("hex"));
      } catch (error) {
        console.log(error.name, error.code, bytes.toString("hex"));
      }
    }`;
  expect(await run(source)).toEqual(
    prints(
      "c3a900070707",
      "e90007070707",
      "e90000000707",
      "000707070707",
      "RangeError ERR_OUT_OF_RANGE 070707070707",
      "TypeError ERR_UNKNOWN_ENCODING 070707070707",
      "Error ERR_FFI_INVALID_POINTER 070707070707",
      "010707070707",
      "TypeError ERR_INVALID_ARG_TYPE 070707070707",
      "RangeError ERR_OUT_OF_RANGE 070707070707",
      "TypeError ERR_INVALID_ARG_TYPE 070707070707",
      "070707070707",
      "TypeError undefined 070707070707",
    ),
  );
});

test.concurrent("results do not pass through Object.prototype", async () => {
  const source = `
    const reached = new Set();
    for (const key of ["lib", "functions", "pointer", "path", "symbols", "loader", "code", "echo_i8"]) {
      Object.defineProperty(Object.prototype, key, { __proto__: null, get: () => void reached.add(key), set: () => void reached.add(key) });
    }
    const { lib, functions } = ffi.dlopen(library, { echo_i8: { arguments: ["i8"], return: "i8" } });
    let code;
    try {
      functions.echo_i8(128);
    } catch (error) {
      code = error.code;
    }
    console.log(functions.echo_i8(-3), functions.echo_i8.pointer === lib.symbols.echo_i8, lib.path === library, code, reached.size);`;
  expect(await run(source)).toEqual(prints("-3 true true ERR_INVALID_ARG_VALUE 0"));
});

test.concurrent("node:vm contexts", async () => {
  const source = `
    const vm = require("node:vm");
    const { lib, functions } = ffi.dlopen(library, {
      echo_pointer: { arguments: ["buffer"], return: "pointer" },
      call_repeatedly: { arguments: ["function", "i32"], return: "i32" },
    });
    const register = text => lib.registerCallback({ arguments: ["i32"], return: "i32" }, vm.runInNewContext(text));
    const adds = register("var k = 7; i => k + i"), spins = register("() => { for (;;); }");
    Bun.gc(true);
    console.log(vm.runInNewContext("const b = new Uint8Array(4); functions.echo_pointer(b) === ffi.getRawPointer(b)", { ffi, functions }));
    try {
      vm.runInNewContext("functions.call_repeatedly(spins, 3)", { functions, spins }, { timeout: 20 });
    } catch (error) {
      console.log(error.code);
    }
    console.log(functions.call_repeatedly(adds, 2));`;
  expect(await run(source)).toEqual(prints("true", "ERR_SCRIPT_EXECUTION_TIMEOUT", "15"));
});

test.concurrent.each([
  [["--permission", "--allow-worker"], {}, "ERR_ACCESS_DENIED"],
  [[], { NODE_OPTIONS: "--permission --allow-worker" }, "ERR_ACCESS_DENIED"],
  [["--permission", "--allow-worker"], { NODE_OPTIONS: "--allow-ffi" }, "ERR_INVALID_ARG_TYPE"],
])("every function under %j %j, also in a Worker", async (flags, env, expected) => {
  const probe = `{
    const { dlclose, dlsym, getCurrentEventLoop, suffix, types, ...functions } = require("node:ffi");
    const codes = new Set();
    for (const [name, use] of Object.entries(functions)) {
      try {
        codes.add(name === "DynamicLibrary" ? new use(1) : use(1));
      } catch (error) {
        codes.add(error.code);
      }
    }
    console.log(...codes);
  }`;
  const source = `${probe}
    new (require("node:worker_threads").Worker)(${JSON.stringify(probe)}, { eval: true });`;
  expect((await run(source, [...flags, "--allow-fs-read=*"], env)).stdout).toBe(`${expected}\n${expected}`);
});

describe.concurrent("--no-experimental-ffi", () => {
  const probe = `const { isBuiltin, builtinModules } = require("node:module");
    let code;
    try { require("node:" + "ffi"); } catch (error) { code = error.code; }
    console.log(isBuiltin("node:ffi"), builtinModules.includes("node:ffi"), typeof process.getBuiltinModule("node:ffi"), code, typeof require("bun:ffi").dlopen);`;
  const enabled = "true true object undefined function";
  const disabled = "false false undefined ERR_UNKNOWN_BUILTIN_MODULE function";

  test.each([
    [[], {}, enabled],
    [["--experimental-ffi"], {}, enabled],
    [["--no-experimental-ffi"], {}, disabled],
    [[], { NODE_OPTIONS: "--no-experimental-ffi" }, disabled],
    [["--experimental-ffi"], { NODE_OPTIONS: "--no-experimental-ffi" }, enabled],
  ])("%j %j", async (flags, env, expected) => {
    using dir = tempDir("node-ffi-flag", { "probe.cjs": probe });
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...flags, "probe.cjs"],
      cwd: String(dir),
      env: { ...bunEnv, ...env },
    });
    expect((await proc.stdout.text()).trim()).toBe(expected);
    expect(await proc.exited).toBe(0);
  });

  test("leaves --allow-ffi to child processes", async () => {
    using dir = tempDir("node-ffi-child", {
      "parent.cjs": `require("node:child_process").spawnSync(process.execPath, ["-p", "typeof require('bun:ffi').dlopen"], { stdio: "inherit" });`,
    });
    await using proc = Bun.spawn({
      cmd: [
        ...[bunExe(), "--no-experimental-ffi", "--permission", "--allow-ffi", "--allow-child-process"],
        ...["--allow-fs-read=*", "parent.cjs"],
      ],
      cwd: String(dir),
      env: bunEnv,
      stderr: "ignore",
    });
    expect((await proc.stdout.text()).trim()).toBe("function");
    expect(await proc.exited).toBe(0);
  });

  test.each([
    [{}, enabled],
    [{ execArgv: ["--no-experimental-ffi"] }, disabled],
    [{ env: { NODE_OPTIONS: "--no-experimental-ffi" } }, disabled],
  ])("new Worker(source, %j)", async (options, expected) => {
    const source = `new (require("node:worker_threads").Worker)(${JSON.stringify(probe)}, { eval: true, ...${JSON.stringify(options)} });`;
    expect((await run(source)).stdout).toBe(expected);
  });
});
