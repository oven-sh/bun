import { cc, CString, JSCallback, linkSymbols, ptr, type FFIFunction, type Library } from "bun:ffi";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { promises as fs, readdirSync } from "fs";
import {
  bunEnv,
  bunExe,
  canHideFdPaths,
  dirWithoutFdPaths,
  expectRssDeltaBelow,
  isArm64,
  isLinux,
  isMacOS,
  isMusl,
  isWindows,
  makeTreeSync,
  normalizeBunSnapshot,
  tempDir,
  tempDirWithFiles,
} from "harness";
import path from "path";

it("can run a .c file", () => {
  const result = Bun.spawnSync({
    cmd: [bunExe(), path.join(__dirname, "cc-fixture.js")],
    cwd: __dirname,
    env: bunEnv,
    stdio: ["inherit", "inherit", "inherit"],
  });

  expect(result.exitCode).toBe(0);
});

describe("given an add(a, b) function", () => {
  const source = /* c */ `
      int add(int a, int b) {
        return a + b;
      }
    `;
  let dir: string;

  beforeAll(() => {
    dir = tempDirWithFiles("bun-ffi-cc-test", {
      "add.c": source,
    });
  });

  afterAll(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  describe("when compiled", () => {
    let res: Library<{ add: { args: ["int", "int"]; returns: "int" } }>;

    beforeAll(() => {
      res = cc({
        source: path.join(dir, "add.c"),
        symbols: {
          add: {
            returns: "int",
            args: ["int", "int"],
          },
        },
      });
    });

    afterAll(() => {
      res.close();
    });

    it("provides an add symbol", () => {
      expect(res.symbols.add(1, 2)).toBe(3);
    });

    // FIXME: produces junk
    it.skip("when passed arguments with incorrect types, throws an error", () => {
      // @ts-expect-error
      expect(() => res.symbols.add("1", "2")).toThrow();
    });

    it("when passed too many arguments, still works", () => {
      // @ts-expect-error
      expect(res.symbols.add(1, 2, 3)).toBe(3);
    });

    it("Only contains 1 symbol", () => {
      expect(Object.keys(res.symbols)).toHaveLength(1);
    });
  }); // </when compiled>

  it("when compiled with a symbol that doesn't exist, throws an error", () => {
    expect(() => {
      cc({
        source: path.join(dir, "add.c"),
        symbols: { subtract: { args: ["int", "int"], returns: "int" } },
      });
    }).toThrow(/"subtract" is missing/);
  });
}); // </given add(a, b) function>

// Runs in a subprocess because reading past the passed arguments as a pointer or napi_value can crash.
it("treats a missing argument as undefined", async () => {
  using dir = tempDir("bun-ffi-cc-short-call", {
    "short-call.c": /* c */ `
      typedef struct test_env* env_t;
      typedef struct test_value* value_t;
      int add(int a, int b) { return a + b; }
      int first_byte(int unused, const unsigned char* p) { return p ? p[0] : -1; }
      _Bool is_nan(double a, double b) { return b != b; }
      value_t echo(env_t env, value_t value) { return value; }
    `,
    "fixture.js": /* js */ `
      import { cc } from "bun:ffi";
      import path from "path";

      const { symbols } = cc({
        source: path.join(import.meta.dir, "short-call.c"),
        symbols: {
          add: { args: ["i32", "i32"], returns: "i32" },
          first_byte: { args: ["i32", "ptr"], returns: "i32" },
          is_nan: { args: ["f64", "f64"], returns: "bool" },
          echo: { args: ["napi_env", "napi_value"], returns: "napi_value" },
        },
      });
      const { add, first_byte, is_nan, echo } = symbols;
      console.log(JSON.stringify({
        add: [add(1) === add(1, undefined), add() === add(undefined, undefined), add(1, 2), add(1, 2, 3)],
        first_byte: [first_byte(), first_byte(0), first_byte.call(null, 0), first_byte(0, new Uint8Array([7]))],
        is_nan: [is_nan(), is_nan(1), is_nan(1, 2)],
        echo: [typeof echo(), typeof echo(null), echo(null, 42)],
      }));
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "fixture.js"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(JSON.parse(stdout)).toEqual({
    add: [true, true, 3, 3],
    first_byte: [-1, -1, -1, 7],
    is_nan: [true, true, false],
    echo: ["undefined", "undefined", 42],
  });
  expect(exitCode).toBe(0);
});

it("the ptr of a symbol is the address of the C function", async () => {
  using dir = tempDir("bun-ffi-cc-symbol-ptr", {
    "symbols.c": /* c */ `
      int add(int a, int b) { return a + b; }
      int apply(int (*f)(int, int), int a, int b) { return f(a, b); }
    `,
    "fixture.js": /* js */ `
      import { cc, CFunction } from "bun:ffi";
      import path from "path";

      const { symbols } = cc({
        source: path.join(import.meta.dir, "symbols.c"),
        symbols: {
          add: { args: ["i32", "i32"], returns: "i32" },
          apply: { args: ["function", "i32", "i32"], returns: "i32" },
        },
      });
      console.log(JSON.stringify({
        cfunction: new CFunction({ ptr: symbols.add.ptr, args: ["i32", "i32"], returns: "i32" })(40, 2),
        argument: symbols.apply(symbols.add.ptr, 20, 22),
      }));
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "fixture.js"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(stdout).toBe('{"cfunction":42,"argument":42}\n');
  expect(exitCode).toBe(0);
});

// Runs in a subprocess because a value misread as a double becomes the pointer -1.
it("pointer and 64-bit integer arguments accept what dlopen() accepts and throw a TypeError otherwise", async () => {
  using dir = tempDir("bun-ffi-cc-fallible-args", {
    "args.c": /* c */ `
      typedef struct test_env* env_t;
      static int native_calls = 0;
      int get_native_calls(void) { return native_calls; }
      int call_callback(int (*callback)(int)) { native_calls++; return callback ? callback(21) * 2 : -1; }
      void* echo_ptr(void* p) { native_calls++; return p; }
      void* echo_cstring(const char* s) { native_calls++; return (void*)s; }
      void* echo_buffer(void* p) { native_calls++; return p; }
      long long echo_i64(long long x) { native_calls++; return x; }
      unsigned long long echo_u64(unsigned long long x) { native_calls++; return x; }
      int with_env(env_t env, void* a, long long b) { native_calls++; return env != 0 && a != 0 && b == 5; }
    `,
    "fixture.js": /* js */ `
      import { cc, JSCallback, ptr } from "bun:ffi";
      import path from "path";

      const { symbols } = cc({
        source: path.join(import.meta.dir, "args.c"),
        symbols: {
          get_native_calls: { args: [], returns: "i32" },
          call_callback: { args: ["function"], returns: "i32" },
          echo_ptr: { args: ["ptr"], returns: "ptr" },
          echo_cstring: { args: ["cstring"], returns: "ptr" },
          echo_buffer: { args: ["buffer"], returns: "ptr" },
          echo_i64: { args: ["i64"], returns: "i64" },
          echo_u64: { args: ["u64"], returns: "u64" },
          with_env: { args: ["napi_env", "ptr", "i64"], returns: "i32" },
        },
      });
      const callback = new JSCallback(x => x + 1, { args: ["i32"], returns: "i32" });
      const buffer = new ArrayBuffer(8);
      const view = new Uint8Array(buffer);
      const address = ptr(view);

      function outcomes(name, ...inputs) {
        return inputs.map(input => {
          const before = symbols.get_native_calls();
          try {
            const result = symbols[name](...[].concat(input));
            return result === address ? "address" : String(result);
          } catch (error) {
            return error.name + (symbols.get_native_calls() === before ? "" : " after the call");
          }
        });
      }
      const object = { ptr: address };
      console.log(JSON.stringify({
        call_callback: outcomes("call_callback", callback, callback.ptr, { ptr: callback.ptr }, null, undefined, () => 1, {}, "x"),
        echo_ptr: outcomes("echo_ptr", address, 8, view, buffer, BigInt(address), { ptr: address }, null, undefined, {}, "x", true),
        echo_cstring: outcomes("echo_cstring", address, view, null, {}, "x"),
        echo_buffer: outcomes("echo_buffer", view, new DataView(buffer), buffer, address, null, {}),
        echo_i64: outcomes("echo_i64", 5, -5.5, 2 ** 40, -(2n ** 63n), undefined, null, true, "5", {}),
        echo_u64: outcomes("echo_u64", 5, 2 ** 40, 2n ** 64n - 1n, undefined, null, true, "5", {}),
        with_env: outcomes("with_env", [null, object, 5], [null, {}, 5], [null, object, "5"], [null, "x", object], [null, view, 5n]),
      }));
      callback.close();
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "fixture.js"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  const T = "TypeError";
  expect(JSON.parse(stdout)).toEqual({
    call_callback: ["44", "44", "44", "-1", "-1", T, T, T],
    echo_ptr: ["address", "8", "address", "address", "address", "address", "null", "null", T, T, T],
    echo_cstring: ["address", "address", "null", T, T],
    echo_buffer: ["address", "address", T, T, T, T],
    echo_i64: ["5", "-5", String(2 ** 40), String(-(2n ** 63n)), T, T, T, T, T],
    echo_u64: ["5", String(2 ** 40), String(2n ** 64n - 1n), T, T, T, T, T],
    with_env: ["1", T, T, T, "1"],
  });
  expect(exitCode).toBe(0);
});

it("does not run a \`ptr\` getter, which could detach the buffer of an earlier argument", () => {
  using dir = tempDir("bun-ffi-cc-ptr-getter", {
    "echo.c": "void* echo_first(void* first, void* second) { return first; }",
  });
  const library = cc({
    source: path.join(String(dir), "echo.c"),
    symbols: { echo_first: { args: ["ptr", "ptr"], returns: "ptr" } },
  });
  const buffer = new ArrayBuffer(8);
  const detaches = {
    get ptr() {
      buffer.transfer();
      return 0;
    },
  };
  try {
    expect(() => library.symbols.echo_first(new Uint8Array(buffer), detaches)).toThrow(
      "bun:ffi cannot convert argument to 'ptr'",
    );
    expect(buffer.detached).toBe(false);
  } finally {
    library.close();
  }
});

it("throws for an empty source array", () => {
  expect(() => cc({ source: [] as any, symbols: { add: { args: ["int", "int"], returns: "int" } } })).toThrow(
    expect.objectContaining({
      code: "ERR_INVALID_ARG_VALUE",
      message: 'The "source" argument must have at least one file. Received an instance of Array',
    }),
  );
});

it.each([
  ["a symbol is missing", "", '"missing" is missing'],
  ["the source does not parse", "int missing() { return 1 2; }", "';' expected"],
  ["a reference is unresolved", "int nowhere(); int missing() { return nowhere(); }", "nowhere"],
])("frees the compiled code when %s", async (_, code, message) => {
  using dir = tempDir("bun-ffi-cc-throw-leak", {
    "big.c": `char big[4 << 20] = { 1 }; ${code}`,
    "fixture.js": `
      import { cc } from "bun:ffi";
      import path from "path";
      const source = path.join(import.meta.dir, "big.c");
      const fail = () => {
        try {
          cc({ source, symbols: { missing: { args: [], returns: "int" } } });
        } catch (e) {
          if ((e.errors ?? [e]).some(e => e.message.includes(${JSON.stringify(message)}))) return;
          throw e;
        }
        throw new Error("cc() did not throw");
      };
      fail();
      const before = process.memoryUsage.rss();
      for (let i = 0; i < 24; i++) fail();
      console.log(JSON.stringify({ deltaMiB: (process.memoryUsage.rss() - before) / 1024 / 1024 }));
    `,
  });
  // Unfixed: 96 MiB.
  await expectRssDeltaBelow([path.join(String(dir), "fixture.js")], { release: 40, debug: 48 });
});

describe("given a source file with syntax errors", () => {
  const source = /* c */ `
    int add(int a, int b) {
      return a  b;
    }
  `;
  let dir: string;

  beforeAll(() => {
    dir = tempDirWithFiles("bun-ffi-cc-test", {
      "add.c": source,
    });
  });

  afterAll(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("when compiled, throws an error", () => {
    expect(() => {
      cc({
        source: path.join(dir, "add.c"),
        symbols: {
          add: {
            returns: "int",
            args: ["int", "int"],
          },
        },
      });
    }).toThrow("add.c:3:17: ';' expected\n      return a  b;");
  });

  it("shows a part of a long line", () => {
    const zeros = Buffer.alloc(30_000, "0, ").toString();
    using dir = tempDir("bun-ffi-cc-long-line", { "long.c": `int a[] = { ${zeros}1 2, ${zeros}};\r\n` });
    const compile = () => cc({ source: path.join(String(dir), "long.c"), symbols: { f: {} } });
    expect(compile).toThrow(/expected\n[0, ]{90,100}1 2[0, ]{90,100}$/);
  });
});

// cc() wraps a symbol that returns a cstring in a closure, not in script made from a string.
describe("given a symbol that returns a cstring", () => {
  for (const flag of ["--disallow-code-generation-from-strings", "--disallow-code-generation-from-strings=strict"]) {
    it(`is called with ${flag}`, async () => {
      using dir = tempDir("bun-ffi-cc-cstring", {
        "hello.c": /* c */ `const char* hello(int n) { return n ? "hello from c" : 0; }`,
        "index.js": /* js */ `
          const { cc } = require("bun:ffi");
          const { symbols, close } = cc({
            source: require("path").join(__dirname, "hello.c"),
            symbols: { hello: { args: ["int"], returns: "cstring" } },
          });
          console.log(JSON.stringify([String(symbols.hello(1)), symbols.hello(0), typeof symbols.hello.native]));
          close();
        `,
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), flag, "index.js"],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, , exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(JSON.parse(stdout)).toEqual(["hello from c", null, "function"]);
      expect(exitCode).toBe(0);
    });
  }
});

describe.skip("given a ping(cstr) function", () => {
  const library = makeValidCase(
    "ping",
    /* c */ `
    char* ping(char* str) {
      return str;
    }
  `,
    {
      ping: {
        args: ["cstring"],
        returns: "cstring",
      },
    },
  );

  it("given a valid CString, returns the same pointer", () => {
    const buf = Buffer.from("hello\0");
    const arr = new Uint8Array(buf);
    const cstr = new CString(ptr(arr));

    expect(library.symbols.ping(cstr)).toBe(cstr);
  });
}); // </given a ping(cstr) function>

// FIXME: bus error
describe.skip("given a strlen(cstring) function", () => {
  const library = makeValidCase(
    "strlen",
    /* c */ `
      size_t strlen(char* str) {
        char* s = str;
        while (*s) s++;
        return s - str;
      }
    `,
    {
      strlen: {
        args: ["cstring"],
        returns: "usize",
      },
    },
  );

  it("given a valid CString containing 'hello', returns the correct length", () => {
    const buf = Buffer.from("hello\0");
    const arr = new Uint8Array(buf);
    const cstr = new CString(ptr(arr));

    expect<number | bigint>(library.symbols.strlen(cstr)).toBe(5);
  });

  it("given a JSString, throws", () => {
    expect(() => library.symbols.strlen("hello")).toThrow(TypeError);
  });
}); // </given a strlen(cstring) function>

// =============================================================================

function makeValidCase<Fns extends Record<string, FFIFunction>>(
  name: string,
  source: string,
  symbols: Fns,
): Library<Fns> {
  const filename = `${name}.c`;

  var library: Library<Fns>;

  beforeAll(() => {
    try {
      var dir = tempDirWithFiles(`bun-ffi-cc-${name}`, {
        [filename]: source,
      });

      library = cc({
        source: path.join(dir, filename),
        symbols,
      });
    } finally {
      // @ts-ignore -- `var` gets hoisted
      if (dir) fs.rm(dir, { recursive: true, force: true });
    }
  });

  afterAll(() => {
    library.close();
  });

  // @ts-ignore
  return library;
}

// =============================================================================

describe.skipIf(isWindows)("threadsafe JSCallback invoked from a foreign thread", () => {
  // pthread_t is `unsigned long` on glibc and a pointer on macOS/musl; both fit in 8 bytes.
  const source = /* c */ `
    typedef unsigned long bun_test_pthread_t;
    extern int pthread_create(bun_test_pthread_t*, const void*, void* (*)(void*), void*);
    extern int pthread_join(bun_test_pthread_t, void**);

    typedef void (*bun_test_callback)(int);

    static bun_test_pthread_t bun_test_thread;
    static bun_test_callback bun_test_cb;
    static int bun_test_count;

    static void* bun_test_thread_main(void* arg) {
      for (int i = 0; i < bun_test_count; i++) {
        bun_test_cb(i);
      }
      return 0;
    }

    int start(void* cb, int n) {
      bun_test_cb = (bun_test_callback)cb;
      bun_test_count = n;
      return pthread_create(&bun_test_thread, 0, bun_test_thread_main, 0);
    }

    int join_thread(void) {
      return pthread_join(bun_test_thread, 0);
    }

    int enqueue_n(void* cb, int n) {
      bun_test_cb = (bun_test_callback)cb;
      bun_test_count = n;
      if (pthread_create(&bun_test_thread, 0, bun_test_thread_main, 0) != 0) {
        return 1;
      }
      return pthread_join(bun_test_thread, 0);
    }
  `;
  let dir: string;
  let library: Library<{
    start: { args: ["ptr", "int"]; returns: "int" };
    join_thread: { args: []; returns: "int" };
    enqueue_n: { args: ["ptr", "int"]; returns: "int" };
  }>;

  beforeAll(() => {
    dir = tempDirWithFiles("bun-ffi-cc-threadsafe", {
      "threadsafe-callback.c": source,
      // Test B fixture: enqueue invocations from a foreign thread, close the
      // callback while they are still queued, then wait for all of them to be
      // delivered anyway.
      "close-while-enqueued.js": /* js */ `
        import { cc, JSCallback } from "bun:ffi";
        import source from "./threadsafe-callback.c" with { type: "file" };

        const N = 50;
        const { symbols } = cc({
          source,
          symbols: {
            enqueue_n: { args: ["ptr", "int"], returns: "int" },
          },
        });

        let count = 0;
        const cb = new JSCallback(
          () => {
            count++;
          },
          { args: ["int"], threadsafe: true },
        );

        // enqueue_n joins the worker thread before returning, so all N tasks
        // are sitting in the event-loop queue and none have run yet.
        if (symbols.enqueue_n(cb.ptr, N) !== 0) {
          throw new Error("enqueue_n failed");
        }
        cb.close();

        while (count < N) {
          await new Promise(r => setImmediate(r));
        }
        console.log("ok");
      `,
    });
    library = cc({
      source: path.join(dir, "threadsafe-callback.c"),
      symbols: {
        start: { args: ["ptr", "int"], returns: "int" },
        join_thread: { args: [], returns: "int" },
        enqueue_n: { args: ["ptr", "int"], returns: "int" },
      },
    });
  });

  afterAll(async () => {
    library?.close();
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("delivers all callbacks invoked from a foreign thread while the JS thread churns GC handles", async () => {
    const N = 200;
    const received = new Set<number>();
    const { promise, resolve } = Promise.withResolvers<void>();

    const cb = new JSCallback(
      (value: number) => {
        received.add(value);
        if (received.size === N) {
          resolve();
        }
      },
      { args: ["int"], threadsafe: true },
    );

    expect(library.symbols.start(cb.ptr, N)).toBe(0);

    // Churn JS-thread GC handle allocation while the foreign thread is
    // invoking the callback. Each iteration allocates and frees Strong
    // handles from the same HandleSet the foreign thread used to race with.
    // The setImmediate yield is required: the foreign thread's invocations
    // arrive as concurrent event-loop tasks and are only drained on
    // event-loop ticks.
    let done = false;
    promise.then(() => {
      done = true;
    });
    while (!done) {
      const tmp = new JSCallback(() => {}, { returns: "void" });
      tmp.close();
      await new Promise(r => setImmediate(r));
    }

    expect(library.symbols.join_thread()).toBe(0);
    expect([...received].sort((a, b) => a - b)).toEqual(Array.from({ length: N }, (_, i) => i));
    cb.close();
  });

  it("close() with foreign-thread invocations still enqueued delivers the pending invocations", async () => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "close-while-enqueued.js"],
      env: bunEnv,
      cwd: dir,
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stderr).toBe("");
    expect(stdout).toBe("ok\n");
    expect(exitCode).toBe(0);
  });
});

// Pins GC liveness: compiled trampolines survive the library wrapper being
// collected, and a JSCallback's closure stays alive until close().
describe("GC liveness of compiled symbols and callbacks", () => {
  it("keeps symbol functions and callback closures alive across forced GC", async () => {
    using dir = tempDir("bun-ffi-cc-gc-liveness", {
      "lib.c": /* c */ `
        int twice(int x) { return x + x; }
        int invoke(int (*cb)(int), int value) { return cb(value); }
      `,
      "fixture.js": /* js */ `
        import { cc, JSCallback } from "bun:ffi";
        import path from "path";

        function makeSymbols() {
          // Only the bound functions escape; the library wrapper becomes collectible.
          const { symbols } = cc({
            source: path.join(import.meta.dir, "lib.c"),
            symbols: {
              twice: { args: ["int"], returns: "int" },
              invoke: { args: ["ptr", "int"], returns: "int" },
            },
          });
          return [symbols.twice, symbols.invoke];
        }

        function makeCallback() {
          // Closure has no reference outside the JSCallback.
          return new JSCallback(x => x * 3, { args: ["int"], returns: "int" });
        }

        const [twice, invoke] = makeSymbols();
        const cb = makeCallback();
        let total = 0;
        for (let i = 0; i < 100; i++) {
          Bun.gc(true);
          const doubled = twice(21);
          if (doubled !== 42) {
            throw new Error("twice() returned " + doubled + " at iteration " + i);
          }
          const tripled = invoke(cb.ptr, i);
          if (tripled !== i * 3) {
            throw new Error("callback returned " + tripled + " at iteration " + i);
          }
          total++;
        }
        cb.close();
        console.log("OK " + total);
      `,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "fixture.js"],
      env: bunEnv,
      cwd: String(dir),
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    // stderr is included in the received object so failures show it, but is not
    // asserted empty: debug builds emit benign startup warnings.
    expect({ stdout: normalizeBunSnapshot(stdout), stderr, exitCode }).toMatchObject({
      stdout: "OK 100",
      exitCode: 0,
    });
  });
});

describe.concurrent("close()", () => {
  const closed = (name: string) => `TypeError: bun:ffi: cannot call '${name}' because its library was closed`;

  // fixture.js prints `results` as JSON.
  async function run(c: string, js: string) {
    using dir = tempDir("bun-ffi-cc-close", {
      "lib.c": c,
      "fixture.js": `
        import { cc, JSCallback } from "bun:ffi";
        import path from "path";
        const open = symbols => cc({ source: path.join(import.meta.dir, "lib.c"), symbols });
        const attempt = fn => {
          try {
            return fn();
          } catch (e) {
            return e.name + ": " + e.message;
          }
        };
        const results = {};
        ${js}
        console.log(JSON.stringify(results));
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "fixture.js"],
      env: bunEnv,
      cwd: String(dir),
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { results: stdout.startsWith("{") ? JSON.parse(stdout) : stdout, stderr, exitCode };
  }

  it("throws a TypeError when a symbol is called after its library's close()", async () => {
    const c = `
      int add(int a, int b) { return a + b; }
      int answer(void) { return 42; }
    `;
    const js = `
      const symbols = { add: { args: ["int", "int"], returns: "int" }, answer: { args: [], returns: "int" } };
      const lib = open(symbols);
      const other = open(symbols);
      const { add, answer } = lib.symbols;
      results.open = [add(40, 2), answer()];
      // close() must not depend on the current contents of \`symbols\`.
      delete lib.symbols.answer;
      lib.close();
      results.closed = [attempt(() => add(40, 2)), attempt(() => answer())];
      results.other = other.symbols.add(40, 2);
    `;
    expect(await run(c, js)).toMatchObject({
      results: { open: [42, 42], closed: [closed("add"), closed("answer")], other: 42 },
      exitCode: 0,
    });
  });

  it("lets the C call finish when a JSCallback it invokes calls close()", async () => {
    const c = `
      typedef int (*callback_t)(int);
      int invoke(callback_t callback, int value) { return callback(value) + 1; }
    `;
    const js = `
      const lib = open({ invoke: { args: ["ptr", "int"], returns: "int" } });
      const { invoke } = lib.symbols;
      const callback = new JSCallback(
        value => {
          lib.close();
          return value * 2;
        },
        { args: ["int"], returns: "int" },
      );
      results.closing = invoke(callback.ptr, 20);
      results.next = attempt(() => invoke(callback.ptr, 20));
      callback.close();
    `;
    expect(await run(c, js)).toMatchObject({ results: { closing: 41, next: closed("invoke") }, exitCode: 0 });
  });

  it("callbacks that the C code registered with Node-API still work after close()", async () => {
    const c = `
      typedef struct napi_env_fake* napi_env_t;
      typedef struct napi_value_fake* napi_value_t;
      typedef napi_value_t (*napi_callback_t)(napi_env_t env, void* info);
      extern int napi_create_function(napi_env_t env, const char* name, unsigned long length, napi_callback_t cb, void* data, napi_value_t* result);
      extern int napi_create_int32(napi_env_t env, int value, napi_value_t* result);
      extern int napi_add_env_cleanup_hook(napi_env_t env, void (*hook)(void* arg), void* arg);
      extern long write(int fd, const void* buf, unsigned long count);

      static napi_value_t seven(napi_env_t env, void* info) {
        napi_value_t result;
        napi_create_int32(env, 7, &result);
        return result;
      }
      static void on_exit_hook(void* arg) {
        write(2, "cleanup hook ran\\n", 17);
      }
      napi_value_t make_function(napi_env_t env) {
        napi_value_t result;
        napi_add_env_cleanup_hook(env, on_exit_hook, 0);
        napi_create_function(env, "seven", 5, seven, 0, &result);
        return result;
      }
    `;
    const js = `
      const lib = open({ make_function: { args: ["napi_env"], returns: "napi_value" } });
      const { make_function } = lib.symbols;
      const seven = make_function();
      lib.close();
      results.symbol = attempt(() => make_function());
      results.seven = seven();
    `;
    const { stderr, ...rest } = await run(c, js);
    expect({ ...rest, hookRan: stderr.includes("cleanup hook ran") }).toEqual({
      results: { symbol: closed("make_function"), seven: 7 },
      exitCode: 0,
      hookRan: true,
    });
  });
});

describe("variadic functions inside cc()-compiled C", () => {
  it("va_arg over ints, doubles, and the stack overflow area", async () => {
    using dir = tempDir("bun-ffi-cc-varargs", {
      "varargs.c": /* c */ `
        #include <stdarg.h>

        static long long sum_ints(int count, ...) {
          va_list ap;
          va_start(ap, count);
          long long total = 0;
          for (int i = 0; i < count; i++) total += va_arg(ap, int);
          va_end(ap);
          return total;
        }

        static double sum_doubles(int count, ...) {
          va_list ap;
          va_start(ap, count);
          double total = 0;
          for (int i = 0; i < count; i++) total += va_arg(ap, double);
          va_end(ap);
          return total;
        }

        /* alternating int/double reads from one va_list: gp_offset and
           fp_offset must advance independently */
        static double sum_pairs(int count, ...) {
          va_list ap;
          va_start(ap, count);
          double total = 0;
          for (int i = 0; i < count; i++) {
            total += va_arg(ap, int);
            total += va_arg(ap, double);
          }
          va_end(ap);
          return total;
        }

        /* a 16-byte all-double struct occupies two SSE register save slots */
        struct dd { double a, b; };
        static double sum_dd(int count, ...) {
          va_list ap;
          va_start(ap, count);
          double total = 0;
          for (int i = 0; i < count; i++) {
            struct dd v = va_arg(ap, struct dd);
            total += v.a + v.b;
          }
          va_end(ap);
          return total;
        }

        /* 10 ints: exhausts the 6 integer registers and spills to the stack. */
        long long ten_ints(void) { return sum_ints(10, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10); }
        /* 10 doubles: exhausts the 8 SSE registers and spills to the stack. */
        double ten_doubles(void) { return sum_doubles(10, 0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5, 8.5, 9.5); }
        double interleaved(void) { return sum_pairs(9, 1,0.5, 2,0.5, 3,0.5, 4,0.5, 5,0.5, 6,0.5, 7,0.5, 8,0.5, 9,0.5); }
        double double_pairs(void) {
          struct dd x = { 1.5, 2.5 }, y = { 3.0, 4.0 };
          return sum_dd(2, x, y);
        }
      `,
      "fixture.js": /* js */ `
        import { cc } from "bun:ffi";
        import path from "path";

        const { symbols } = cc({
          source: path.join(import.meta.dir, "varargs.c"),
          symbols: {
            ten_ints: { args: [], returns: "i64" },
            ten_doubles: { args: [], returns: "f64" },
            interleaved: { args: [], returns: "f64" },
            double_pairs: { args: [], returns: "f64" },
          },
        });
        console.log(
          JSON.stringify({
            ten_ints: Number(symbols.ten_ints()),
            ten_doubles: symbols.ten_doubles(),
            interleaved: symbols.interleaved(),
            double_pairs: symbols.double_pairs(),
          }),
        );
      `,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "fixture.js"],
      env: bunEnv,
      cwd: String(dir),
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    // stderr is included in the received object so failures show it, but is not
    // asserted empty: debug builds emit benign startup warnings.
    const results = stdout.startsWith("{") ? JSON.parse(stdout) : stdout;
    expect({ results, stderr, exitCode }).toMatchObject({
      results: {
        ten_ints: 55,
        ten_doubles: 50,
        interleaved: 49.5,
        double_pairs: 11,
      },
      exitCode: 0,
    });
  });
});

describe("long double varargs inside cc()-compiled C", () => {
  it("va_arg over long double", async () => {
    using dir = tempDir("bun-ffi-cc-varargs-ld", {
      "ld.c": /* c */ `
        #include <stdarg.h>

        static double sum_long_doubles(int count, ...) {
          va_list ap;
          va_start(ap, count);
          long double total = 0;
          for (int i = 0; i < count; i++) total += va_arg(ap, long double);
          va_end(ap);
          return (double)total;
        }

        double long_doubles(void) { return sum_long_doubles(3, 1.5L, 2.25L, 3.25L); }
      `,
      "fixture.js": /* js */ `
        import { cc } from "bun:ffi";
        import path from "path";

        const { symbols } = cc({
          source: path.join(import.meta.dir, "ld.c"),
          symbols: { long_doubles: { args: [], returns: "f64" } },
        });
        console.log(JSON.stringify({ long_doubles: symbols.long_doubles() }));
      `,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "fixture.js"],
      env: bunEnv,
      cwd: String(dir),
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    const results = stdout.startsWith("{") ? JSON.parse(stdout) : stdout;
    expect({ results, stderr, exitCode }).toMatchObject({
      results: { long_doubles: 7 },
      exitCode: 0,
    });
  });
});

describe("thread-local storage inside cc()-compiled C", () => {
  it.each([
    ["_Thread_local", " = 5", 6],
    ["__thread", " = 5", 6],
    ["_Thread_local", "", 1],
    ["__thread", "", 1],
  ])("%s int x%s; starts anew in each library", (keyword, init, first) => {
    using dir = tempDir("bun-ffi-cc-tls", {
      "tls.c": `${keyword} int bun_test_tls_counter${init};\nint bump(void) { return ++bun_test_tls_counter; }\n`,
    });
    for (let i = 0; i < 2; i++) {
      const { symbols, close } = cc({
        source: path.join(String(dir), "tls.c"),
        symbols: { bump: { args: [], returns: "int" } },
      });
      expect([symbols.bump(), symbols.bump()]).toEqual([first, first + 1]);
      close();
    }
  });
});

function call(files: Record<string, string>, options: (dir: string) => object, name = "f") {
  using dir = tempDir("bun-ffi-cc-options", files);
  const sources = Object.keys(files).filter(file => file.endsWith(".c"));
  const library = cc({
    source: sources.map(file => path.join(String(dir), file)),
    symbols: { [name]: { args: [], returns: "int" } },
    ...options(String(dir)),
  });
  try {
    return library.symbols[name]();
  } finally {
    library.close();
  }
}

describe("flags", () => {
  const hasAvx2 = "\n#ifdef __AVX2__\n1 +\n#endif\n0";
  it.each([
    ["-DA", "A", 1],
    ["-D A=2", "A", 2],
    ['"-DA=1 + 2"', "A", 3],
    ['-DA=\\"four\\"', "sizeof A - 1", 4],
    ["-DA(x)=x+x", "A(3)", 6],
    ["-DA=1 -UA -DA=7", "A", 7],
    ["-Wp,-DA=8", "A", 8],
    ["-pthread", "_REENTRANT", 1],
    ["-std=c99", "__STDC_VERSION__", 199901],
    ["-std=gnu17", "__STDC_VERSION__", 201710],
    ["-std=c99", "({ int asm = 1, typeof = 2, unix = 4; asm + typeof + unix + __STRICT_ANSI__ * 8; })", 15],
    ["-ansi", `({ int ${isWindows ? "a" : "inline"} = 1, restrict = 2; restrict; })`, 2],
    ["-fno-asm", "({ int asm = 1; asm; })", 1],
    ["-std=c99 -fasm", "({ typeof(1) a = 1; a; })", 1],
    ["-ffreestanding", '({ static char a[__builtin_strlen("ab")]; sizeof a + __STDC_HOSTED__; })', 2],
    ["-fno-builtin-abs", "({ int abs(int); __builtin_constant_p(abs(-1)); })", 0],
    ["-fno-builtin-labs", "({ int abs(int); __builtin_constant_p(abs(-1)); })", 1],
    ["-fno-math-errno -mpreferred-stack-boundary=4 -finput-charset=utf-8", "__NO_MATH_ERRNO__", 1],
    ["-std=iso9899:2011", "__STDC_VERSION__", 201112],
    ["-std=c23", '_Generic(u8"", unsigned char *: BOOL_WIDTH) + _Generic(f, int (*)(int): 0, default: 2)', 3],
    ["-std=gnu2x -include stddef.h -include stdbool.h", "sizeof(nullptr_t) + sizeof true", 9],
    ["-funsigned-char", "(char)200 + '\\xc8' + __CHAR_UNSIGNED__ + CHAR_MIN", 401],
    ["-fsigned-char", "(char)200 + '\\xc8' + CHAR_MIN", -240],
    ["-fms-extensions", "sizeof(struct { struct a; int y; })", 8],
    ["-ansi", isWindows ? "__GNUC_STDC_INLINE__" : "__GNUC_GNU_INLINE__", 1],
    ["-fshort-enums", "sizeof(enum { b = 300 })", isWindows ? 4 : 2],
    ["-fshort-wchar", 'sizeof L"ab" + sizeof(__WCHAR_TYPE__)', 8],
    ["-fpack-struct=2", "sizeof(struct { char x; int y; })", 6],
    ["-mms-bitfields", "sizeof(struct { char x : 1; int y : 1; })", 8],
    [
      "-bt10 -Xlinker -x -z now",
      "sizeof(struct __attribute__((ms_struct)) { char x : 1; int y : 1; })",
      isLinux && isArm64 ? 4 : 8,
    ],
    ["-g", "__BUNC__ > 1000000", 1],
    ["-U__BUNC__ -D__BUNC__=2", "__BUNC__", 2],
    ["--std=c99", "__STDC_VERSION__", 199901],
    ["-O0", "__NO_INLINE__", 1],
    ["-O0 -Os", "__OPTIMIZE__ + __OPTIMIZE_SIZE__", 2],
    ["-Ofast", "__FAST_MATH__ + __FINITE_MATH_ONLY__ + __NO_MATH_ERRNO__", 3],
    ["-ffast-math -fno-finite-math-only", "__FAST_MATH__ + __FINITE_MATH_ONLY__", 1],
    ["-fno-inline", "__NO_INLINE__", 1],
    ["-ffreestanding -fhosted", "__STDC_HOSTED__", 1],
    ["-Xpreprocessor -DA=3 -Wp,-MD,there-is-none/a.d,-DB=4", "A + B", 7],
    ["-falign-functions=256", "(int)((__UINTPTR_TYPE__)f % 256)", 0],
    ["-fshort-wchar", "__WCHAR_MAX__", 65535],
    ["-fpack-struct", "sizeof(struct { char x; int y; })", 5],
    [
      "-fpack-struct",
      '({ _Pragma("pack(2)") struct s { char x; int y __attribute__((aligned(8))); }; sizeof(struct s); })',
      isLinux || isWindows ? 16 : 6,
    ],
    [
      "-fpack-struct=2",
      '({ _Pragma("pack(16)") struct s { char x; long long y; }; sizeof(struct s); })',
      isWindows ? 10 : 16,
    ],
    ["-std=gnu17", "({ auto a = 1.5; sizeof a; })", 4],
    ["-std=gnu23", "({ auto a = 1.5; sizeof a; })", 8],
    ["-std=gnu89", "({ if (sizeof(enum { b = 2 })); b; })", 2],
    [
      "-std=gnu23",
      "({ enum e { b = 1 } *p; union u { int x; char y; } *q; ({ enum e { b = 2 }; union u { char y; int x; }; _Generic(p, enum e *: 1, default: 0) + _Generic(q, union u *: 2, default: 0); }); })",
      0,
    ],
    [
      "-std=gnu23",
      "({ enum e { b, c } *p; ({ enum e { c = 1, b = 0 }; _Generic(p, enum e *: 1, default: 0); }); })",
      1,
    ],
    ["-std=gnu89 -std=gnu99", "__GNUC_STDC_INLINE__", 1],
    ['-std=c11 -DR=\\"ab\\"', 'sizeof R"(c)"', 6],
    ["-fexcess-precision=16", "({ volatile _Float16 a = 2048, b = 1; (int)(a + b + b); })", 2048],
    [
      "-ftrivial-auto-var-init=zero",
      '({ volatile char *a = __builtin_alloca(1); int b[64]; __asm__ volatile("" :: "r"(b) : "memory"); int c = 0; for (int i = 0; i < 64; i++) c |= b[i]; c; })',
      0,
    ],
    [isArm64 ? "-mcpu=cortex-a77" : "-march=rocketlake", isArm64 ? "__ARM_FEATURE_DOTPROD" : "__AVX2__", 1],
    ...(isArm64
      ? ([["-march=armv8.2-a+fp16", "__FLT_EVAL_METHOD__", isLinux ? 16 : 0]] as [string, string, number][])
      : ([
          ["-mavx512fp16", "__FLT_EVAL_METHOD__", isLinux ? 16 : 0],
          ["-mavx512fp16 -std=c17", "__FLT_EVAL_METHOD__", 0],
          ["-mavx10.2", "__AVX10_2__ + __AVX512FP16__", 2],
          ["-march=haswell -march=nehalem", hasAvx2, 0],
          ["-mno-avx2 -march=haswell", hasAvx2, 0],
          ["-mavx2 -mno-sse4", hasAvx2, 0],
          ["-mavxvnniint8", hasAvx2, 1],
          ["-mavx512f", "__BIGGEST_ALIGNMENT__", isLinux ? 64 : 16],
        ] as [string, string, number][])),
    ["-w", "__has_attribute(ms_struct)", isLinux && isArm64 ? 0 : 1],
    ["-std=c11 -Wl,--export-all-symbols -g -O2 -Wall -fPIC -m64 -arch x -o x -lthere-is-none -lm", "9", 9],
  ])("%s", (flags, expression, expected) => {
    const source = `#include <limits.h>\nstruct a { int x; }; int f(void) { return ${expression}; }`;
    expect(call({ "f.c": source }, () => ({ flags }))).toBe(expected);
  });

  it("-fshort-enums counts among parameters", () => {
    const source = "int g(enum { a } e) { return sizeof e; } int f(void) { return g(0); }";
    expect(call({ "f.c": source }, () => ({ flags: "-fshort-enums" }))).toBe(isWindows ? 4 : 1);
  });

  it.skipIf(isArm64)("-mavx2 counts for calls from one file to another", () => {
    const type = "typedef int v8 __attribute__((vector_size(32))); v8 twice(v8 a);";
    using dir = tempDir("bun-ffi-cc-flags", {
      "a.c": `${type} v8 twice(v8 a) { return a + a; }`,
      "b.c": `${type} static int with(void) { v8 r = twice((v8){ 1, 2, 3, 4, 5, 6, 7, 8 }); return r[0] * 100 + r[7]; }
        __attribute__((target("no-avx"))) int f(void) { return __builtin_cpu_supports("avx2") ? with() : 216; }`,
    });
    const { symbols, close } = cc({
      source: ["a.c", "b.c"].map(name => path.join(String(dir), name)),
      flags: "-mavx2",
      symbols: { f: { returns: "int" } },
    });
    expect(symbols.f()).toBe(216);
    close();
  });

  it.each([
    ["-fno-optimize-sibling-calls", 1],
    ["-fno-optimize-sibling-calls -foptimize-sibling-calls", 0],
  ])("%s", (flags, expected) => {
    const source = `
      static char *volatile top;
      static int down(int n);
      static int (*volatile next)(int) = down;
      static int down(int n) { char here; if (n) return next(n - 1); char *volatile at = &here; return top - at > 1000; }
      int f(void) { char here; top = &here; return down(100); }`;
    expect(call({ "f.c": source }, () => ({ flags }))).toBe(expected);
  });

  it.each([
    ["-fstack-reuse=none", 0],
    ["-fstack-reuse=named_vars", 1],
    ["-fstack-reuse=none -fstack-reuse=all", 1],
  ])("%s", (flags, expected) => {
    const source = `
      static int *volatile seen[2];
      int f(void) {
        { int a[4]; seen[0] = a; }
        { int b[4]; seen[1] = b; }
        return seen[0] == seen[1];
      }`;
    expect(call({ "f.c": source }, () => ({ flags }))).toBe(expected);
  });

  it.skipIf(isWindows || isArm64).each([
    ["-mno-red-zone", 1],
    ["-mno-red-zone -mred-zone", 0],
  ])("%s", (flags, expected) => {
    const source = `
      register char *sp __asm__("rsp");
      static char *volatile seen;
      __attribute__((noinline)) static int leaf(void) { volatile int a = 1; seen = (char *)&a; return a; }
      int f(void) { leaf(); return seen < sp - 16; }`;
    expect(call({ "f.c": source }, () => ({ flags }))).toBe(expected);
  });

  it("name directories and files", () => {
    const files = {
      "f.c": `#include <a.h>\n#include <b.h>\n#include <c.h>\n#include <stdbool.h>\nint f(void) { return A + B + C + D + true; }`,
      "a/a.h": "#define A 1",
      "b/b.h": "#define B 20",
      "b/stdbool.h": "#define true 50000",
      "c c/c.h": "#define C 300",
      "d.h": "#define D 4000",
    };
    const options = (dir: string) => ({
      flags: [`-I${dir}/a`, `-isystem ${dir}/b`, `-include ${dir}/d.h`],
      include: `${dir}/c c`,
    });
    expect(call(files, options)).toBe(54321);
  });

  it("have their order", () => {
    const files = {
      "f.c": `#include "who.h"\nint z = 1;\nint f(void) { return WHO + A + B + sizeof __FILE__ * 1000; }`,
      "a/who.h": "#define WHO 1",
      "b/who.h": "#define WHO 2",
      "included.h": "#ifdef LATER\n#define A 10\n#endif",
      "macros.h": "#define B 100\nint z = 2;",
    };
    const options = (dir: string) => ({
      flags: [
        `-I${dir}/a -iquote ${dir}/b -include ${dir}/included.h -imacros ${dir}/macros.h -DLATER`,
        `-fmacro-prefix-map=${dir}=`,
      ].map(it => it.replaceAll("\\", "\\\\")),
    });
    expect(call(files, options)).toBe(5112);
  });

  it("say what is in a file", () => {
    const files = {
      "f.c": "extern int a, b; int g(void); int f(void) { return a + b + g(); }",
      "g.txt": "int g(void) { return 1; }",
      "a.txt": ".data\n.balign 4\n.globl a, _a\na: _a: .long GIVEN\n",
      "b.txt": "#define B 100\n.data\n.balign 4\n.globl b, _b\nb: _b: .long B\n",
    };
    const flags = (dir: string) =>
      `-Wa,--defsym,GIVEN=10 -x c ${dir}/g.txt -x assembler ${dir}/a.txt -x assembler-with-cpp ${dir}/b.txt -x none`;
    expect(call(files, dir => ({ flags: flags(dir.replaceAll("\\", "/")) }))).toBe(111);
  });

  it.skipIf(isWindows)("name the root of the system", () => {
    const files = { "f.c": "#include <a.h>\nint f(void) { return A; }", "root/usr/include/a.h": "#define A 1" };
    expect(call(files, dir => ({ flags: `--sysroot=${dir}/root` }))).toBe(1);
    expect(call(files, dir => ({ flags: `-isysroot ${dir}/root` }))).toBe(1);
  });

  it.each([
    [{ flags: "--what" }, 'unknown flag "--what"'],
    [{ flags: "-I" }, '"-I" lacks its argument'],
    [{ flags: "-mpreferred-stack-boundary=6" }, "unsupported: -mpreferred-stack-boundary=6"],
    [{ flags: "-funsigned-bitfields" }, "unsupported: -funsigned-bitfields"],
    [{ flags: "-fexec-charset=latin1" }, "unsupported: -fexec-charset=latin1"],
    [{ flags: "-masm=intel" }, "unsupported: -masm=intel"],
    [{ flags: "-mfpmath=387" }, "unsupported: -mfpmath=387"],
    ...["-mdaz-ftz", "-mno-80387", "-mno-fp-ret-in-387", "-mpc32", "-mpc64", "-msoft-float"].map(
      flags => [{ flags }, `unsupported: ${flags}`] as [{ flags: string }, string],
    ),
    [{ flags: "-finstrument-functions" }, "unsupported: -finstrument-functions"],
    [{ flags: "-fplan9-extensions" }, "unsupported: -fplan9-extensions"],
    [{ flags: "-x c++" }, "unsupported: -x c++"],
    [{ flags: "-Wa,--32" }, "unsupported: --32"],
    [{ flags: "-Wl,--wrap=f" }, "unsupported: --wrap=f"],
    [{ library: "there-is-none" }, 'could not load the library "there-is-none"'],
    [{ source: "there-is-none.c" }, 'could not read "there-is-none.c"'],
  ])("%j throws", (options, message) => {
    expect(() => call({ "f.c": "int f(void) { return 0; }" }, () => options)).toThrow(message);
  });

  it.skipIf(!isMacOS)("-framework", () => {
    const source = `
      #include <CoreFoundation/CoreFoundation.h>
      #include <Security/Security.h>
      static const CFStringRef constant = CFSTR("abc");
      int f(void) {
        char bytes[4];
        return SecRandomCopyBytes(kSecRandomDefault, 4, bytes) + CFStringGetLength(constant);
      }`;
    expect(call({ "f.c": source }, () => ({ flags: ["-framework CoreFoundation", "-framework Security"] }))).toBe(3);
  });

  it
    .skipIf(!isMacOS)
    .each([
      "ApplicationServices",
      "AudioToolbox",
      "CoreServices",
      "IOKit/IOKitLib",
      "OpenGL/gl",
      "SystemConfiguration",
    ])("the headers of %s", name => {
    const source = `#include <${name.includes("/") ? name : name + "/" + name}.h>\nint f(void) { return 1; }`;
    expect(call({ "f.c": source }, () => ({}))).toBe(1);
  });

  it.skipIf(!isWindows)("-l finds what the SDK has in static libraries", () => {
    const source = `
      #define STRSAFE_LIB
      #include <windows.h>
      #include <strsafe.h>
      int f(void) {
        char text[4];
        StringCchPrintfA(text, 4, "%d", 7);
        return text[0] - '0' + IID_IUnknown.Data4[0];
      }`;
    expect(call({ "f.c": source }, () => ({ flags: "-luuid" }))).toBe(7 + 0xc0);
  });
});

describe("several files", () => {
  const weak = "__attribute__((weak))";
  it.each([
    ["a function", "int g(void); int f(void) { return g(); }", "int g(void) { return 1; }"],
    ["an array", "extern int a[]; int *p = a + 1; int f(void) { return *p; }", "int a[] = { 0, 1 };"],
    ["what is static", "static int g = 1; int f(void) { return g; }", "static int g(void) { return 0; }"],
    ["a weak function", `${weak} int g(void) { return 0; } int f(void) { return g(); }`, "int g(void) { return 1; }"],
    [
      "a weak function, late",
      "int g(void) { return 1; } int f(void) { return g(); }",
      `${weak} int g(void) { return 0; }`,
    ],
    ["a weak object", `${weak} int g = 2; int *p = &g; int f(void) { return g * *p; }`, "int g = 1;"],
    ["two weak objects", `${weak} int g = 1; int f(void) { return g; }`, `${weak} int g = 2;`],
    [
      "a weak alias",
      `static int h(void) { return 0; } int g(void) __attribute__((weak, alias("h"))); int f(void) { return g(); }`,
      "int g(void) { return 1; }",
    ],
    ["an alias", `static int h(void) { return 1; } int f(void) __attribute__((alias("h")));`, ""],
    ["no initializer", "int g; int f(void) { return g; }", "int g = 1;"],
    [
      "nothing",
      "struct s { int n, more[]; } g; int f(void) { return g.n; } struct s g = { 1, { 2 } };",
      "static int g;",
    ],
    [
      "a thread-local array",
      "extern _Thread_local int a[]; int f(void) { return a[99]; }",
      "_Thread_local int a[100] = { [99] = 1 };",
    ],
    ["a variable that one takes for a function", "int g(void); int f(void) { return *(int *)g; }", "int g = 1;"],
    [
      "a function that one takes for a variable",
      "extern char g; void *h(void); int f(void) { return &g == h(); }",
      "void g(void) {} void *h(void) { return g; }",
    ],
  ])("share %s", (_, a, b) => {
    expect(call({ "a.c": a, "b.c": b }, () => ({}))).toBe(1);
  });

  it
    .skipIf(!isLinux)
    .each([
      [
        "a function that turns out to be weak",
        "int g(void) { return 1; }",
        "int g(void) { return 0; }\n#pragma weak g\nint f(void) { return g(); }",
      ],
      ["an object that turns out to be weak", "int g = 1;", "int g = 0;\n#pragma weak g\nint f(void) { return g; }"],
      [
        "what is weak in a block",
        `int f(void) { extern int g ${weak}; int h(void) ${weak}; return g * h(); } int g = 2; int h(void) { return 2; }`,
        "int g = 1; int h(void) { return 1; }",
      ],
      [
        "a common array without a length",
        "int g[] __attribute__((common)), behind[] __attribute__((common)); void fill(void); int f(void) { fill(); return g[0] + behind[0]; }",
        "int g[99] __attribute__((common)); void fill(void) { for (int i = 0; i < 99; i++) g[i] = 1; }",
      ],
      [
        "a common array that is aligned late",
        "int g[99] __attribute__((common)); void fill(void) { }",
        "int g[1] __attribute__((common)), behind[9]; extern int g[1] __attribute__((aligned(256))); int f(void) { int *volatile p = g; for (int i = 0; i < 99; i++) p[i] = 1; return g[0] + behind[0] + (long)p % 256; }",
      ],
      [
        "a function whose section is up to its definition",
        'int a __attribute__((section("s"))) = 1; int g(void) __attribute__((section("s"))); extern int __start_s[]; int f(void) { return g() * __start_s[0]; }',
        "int g(void) { return 1; }",
      ],
      [
        "an inline function that has been declared without extern",
        "inline int g(void) __attribute__((gnu_inline)); extern inline __attribute__((gnu_inline)) int g(void) { return 1; }",
        "int g(void); int f(void) { return g(); }",
      ],
      [
        "a function of which there is an inline definition that is used",
        "int g(void) { return 1; } int h(void) { return g(); }",
        "int h(void); inline int g(void) __attribute__((used)); inline int g(void) { return 0; } int f(void) { return h(); }",
      ],
      ...(isArm64
        ? []
        : [
            [
              "an inline function with ms_abi",
              "inline __attribute__((ms_abi)) int g(int a) { return a; } int f(void) { return g(1); }",
              "__attribute__((ms_abi)) int g(int a) { return a; }",
            ],
          ]),
    ])("share %s", (_, a, b) => {
    expect(call({ "a.c": a, "b.c": b }, () => ({}))).toBe(1);
  });

  it.skipIf(isLinux)("share a weak inline function", () => {
    const files = {
      "a.c": `inline ${weak} int g(void) { return 0; } int f(void) { return g(); }`,
      "b.c": "int g(void) { return 1; }",
    };
    expect(call(files, () => ({}))).toBe(1);
  });

  it.each([
    ["a function", "int g(void) { return 1; }"],
    ["an object", "int g = 1;"],
  ])("do not define %s twice", (_, definition) => {
    const files = { "a.c": definition, "b.c": definition + " int f(void) { return 1; }" };
    expect(() => call(files, () => ({}))).toThrow("redefinition of g");
  });

  // For Microsoft an inline function is the same everywhere.
  it.skipIf(isWindows).each([
    ["calls", "return g();", 1],
    ["but not the address", "int (*volatile p)(void) = g; return p();", 2],
  ])("an inline definition is for %s", (_, body, expected) => {
    const own = `__attribute__((noinline)) inline int g(void) { return 1; } int f(void) { ${body} }`;
    const external = "inline int g(void) { return 2; } extern int g(void);";
    expect(call({ "a.c": own, "b.c": external }, () => ({}))).toBe(expected);
    expect(call({ "a.c": external, "b.c": own }, () => ({}))).toBe(expected);
  });

  it("agree on the size of an object, or take -fcommon", () => {
    const files = {
      "a.c": "int g[1], behind; void fill(void); int f(void) { fill(); return g[0] + behind; }",
      "b.c": "int g[99]; void fill(void) { for (int i = 0; i < 99; i++) g[i] = 1; }",
    };
    expect(() => call(files, () => ({}))).toThrow("-fcommon");
    expect(call(files, () => ({ flags: "-fcommon" }))).toBe(1);
  });

  it("do not move what has found its place", () => {
    const files = { "a.c": "int g[1]; int f(void) { return g[0]; }", "b.c": "int g[] = { 1 };" };
    expect(() => call(files, () => ({}))).toThrow("-fcommon");
    expect(call(files, () => ({ flags: "-fcommon" }))).toBe(1);
  });

  it.skipIf(!isWindows)("share what is inline for Microsoft, whatever the standard", () => {
    const shared = "__inline int g(void) { return 1; }";
    expect(call({ "a.c": shared + "int f(void) { return g(); }", "b.c": shared }, () => ({ flags: "-std=c89" }))).toBe(
      1,
    );
  });

  it("do not move into a section what has found its place", () => {
    const files = {
      "a.c": "long g;",
      "b.c": `__attribute__((section("${isWindows ? "s$a" : isMacOS ? "__DATA,s" : "s"}"))) long g = 1;
        extern long first[] asm("${isMacOS ? "section$start$__DATA$s" : "__start_s"}");
        int f(void) { return *first; }`,
    };
    expect(() => call(files, () => ({}))).toThrow("has first been defined without it");
  });

  it("keep a definition that gets its label late", () => {
    const files = {
      "a.c": "extern int g; int *p = &g;",
      "b.c": 'int g = 7; extern int g __asm__("h"); int f(void) { return g; }',
    };
    expect(call(files, () => ({}))).toBe(7);
  });

  it.skipIf(!isLinux)("do not name the bounds of a section by having functions there", () => {
    const files = {
      "a.c": '__attribute__((section("s"))) char a[1 << 28], b[1 << 28];',
      "b.c": '__attribute__((section("s"))) int f(void) { return 2; }',
    };
    expect(call(files, () => ({}))).toBe(2);
  });

  it.skipIf(!isLinux).each([
    [
      "the labels of their assembly",
      'asm(".data\\ng: .long 1\\n.text"); extern int g; int h(void); int f(void) { return g * 10 + h(); }',
      "int g = 2; int h(void) { return g; }",
      12,
    ],
    [
      "what a declaration takes for a constructor",
      "int n; __attribute__((constructor)) void g(void); int f(void) { return n; }",
      "extern int n; void g(void) { n++; }",
      0,
    ],
    [
      "the call of a weak constructor",
      `int n; ${weak} __attribute__((constructor)) void g(void) { n++; } int f(void) { return n; }`,
      `extern int n; ${weak} __attribute__((constructor)) void g(void) { n++; }`,
      2,
    ],
  ])("keep to themselves %s", (_, a, b, expected) => {
    expect(call({ "a.c": a, "b.c": b }, () => ({}))).toBe(expected);
    expect(call({ "a.c": b, "b.c": a }, () => ({}))).toBe(expected);
  });

  it.each([
    [
      "--allow-multiple-definition",
      "int g(void) { return 1; } int f(void) { return g(); }",
      "int g(void) { return 2; }",
    ],
    ["--unresolved-symbols=ignore-all", "int g(void), no; int f(void) { return no ? g() : 1; }", ""],
    ["--gc-sections", "int f(void) { return 1; }", "int g(void); int unused(void) { return g(); }"],
  ])("follow %s", (flag, a, b) => {
    expect(() => call({ "a.c": a, "b.c": b }, () => ({}))).toThrow();
    expect(call({ "a.c": a, "b.c": b }, () => ({ flags: "-Wl," + flag }))).toBe(1);
  });

  it("report an error behind a late #pragma weak", () => {
    const files = {
      "a.c": "int g(void) { return 0; }",
      "b.c": "int f(void) { g();\n#pragma weak g\nreturn missing; }",
    };
    expect(() => call(files, () => ({}))).toThrow("missing is not declared");
  });

  it("are compiled at once, however large", () => {
    const files = { "a.c": "int f(void) { return missing; }", "b.c": Buffer.alloc(1 << 20, "\n").toString() };
    expect(() => call(files, () => ({}))).toThrow("missing is not declared");
  });

  it("define a function once", () => {
    const f = "int f(void) { return 0; }";
    expect(() => call({ "a.c": f, "b.c": f }, () => ({}))).toThrow("b.c:1:13: redefinition");
  });
});

const compiler = Bun.which("clang") ?? Bun.which("cc");
const ofCpp = Bun.which("clang++") ?? Bun.which("c++");
const archiver = Bun.which("llvm-ar") ?? Bun.which("ar");
const nests = isLinux && Bun.which("ar") && Bun.spawnSync(["ar", "--version"]).stdout.includes("GNU ar");
it.skipIf(!isLinux || isMusl).each(["-ftrapping-math", "-ffp-exception-behavior=strict", "-ffp-model=strict"])(
  "%s keeps a division behind its condition",
  async flags => {
    using dir = tempDir("bun-ffi-cc-traps", {
      "a.c": `
        #define _GNU_SOURCE
        #include <dlfcn.h>
        #include <fenv.h>
        __attribute__((noinline)) float sum(const float *a, float by, int n) {
          float all = 0;
          for (int i = 0; i < n; i++) if (a[i] > 5) all += 1 / by; else all += a[i];
          return all;
        }
        int f(void) {
          static const float a[64] = { 1, 2 }; volatile float zero = 0;
          ((int (*)(int))dlsym(RTLD_DEFAULT, "feenable" "except"))(FE_DIVBYZERO);
          int result = sum(a, zero, 64);
          ((int (*)(int))dlsym(RTLD_DEFAULT, "fedisable" "except"))(FE_DIVBYZERO);
          return result;
        }`,
      "index.js": `
        const symbols = { f: { returns: "int" } };
        console.log(require("bun:ffi").cc({ source: "a.c", flags: "${flags}", symbols }).symbols.f());`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "index.js"],
      cwd: String(dir),
      env: { ...bunEnv, BUN_DEBUG_C_OPTIMIZE_AFTER: "1" },
      stderr: "inherit",
    });
    expect(await proc.stdout.text()).toBe("3\n");
    expect(await proc.exited).toBe(0);
  },
);

it.skipIf(!isLinux || isMusl)("close() takes back what pthread_atfork has been given", async () => {
  using dir = tempDir("bun-ffi-cc-atfork", {
    "handles.c": `
      #include <pthread.h>
      #include <time.h>
      static void handle(void) {}
      int f(void) { return pthread_atfork(handle, handle, handle) + pthread_atfork(handle, tzset, 0); }`,
    "forks.c": `
      #include <sys/wait.h>
      #include <unistd.h>
      int f(void) { int status, child = fork(); if (!child) _exit(7); waitpid(child, &status, 0); return WEXITSTATUS(status); }`,
    "index.js": `
      const [handles, forks] = ["handles.c", "forks.c"].map(source =>
        require("bun:ffi").cc({ source, symbols: { f: { returns: "int" } } }));
      console.log(handles.symbols.f(), forks.symbols.f());
      handles.close();
      console.log(forks.symbols.f());`,
  });
  await using proc = Bun.spawn({ cmd: [bunExe(), "index.js"], cwd: String(dir), env: bunEnv, stderr: "inherit" });
  expect(await proc.stdout.text()).toBe("0 7\n7\n");
  expect(await proc.exited).toBe(0);
});

describe("assembly", () => {
  const name = isMacOS ? "_f" : "f";
  const returns = (value: string) =>
    `.text\n.globl ${name}\n${name}: ${isArm64 ? `mov w0, #${value}` : `movl $${value}, %eax`}\nret\n`;
  const inC = (text: string) => `asm(".data\\n${name}g: ${text}"); extern signed char fg[];`;
  const inGroup = (flags: string) =>
    `.section .text.g,"axG",@progbits,g,comdat\n.weak g\ng: ret\n.section set,${flags}\n.quad g`;
  const count =
    "void g(void); extern long __start_set[], __stop_set[]; int f(void) { g(); return __stop_set - __start_set; }";
  const ofSeveralFiles: [string[], Record<string, string>, number][] = [
    [["a.s"], { "a.s": ".globl f\nf: movl $7, /* a\nb */ %eax /* c\nd */ ret" }, 7],
    [["a.c", "a.s"], { "a.c": "int foo(void) { return 2; }", "a.s": "foo: ud2\n.globl f\nf: jmp foo\n.weak foo" }, 2],
    [["a.c", "a.s", "a.s"], { "a.c": count, "a.s": inGroup('"a?"') }, 1],
    [["a.c", "a.s", "a.s"], { "a.c": count, "a.s": inGroup('"awoG",@progbits,g,g,comdat') }, 1],
    [
      ["a.s", "b.s"],
      {
        "a.s": '.section .a,"axG",@progbits,x\n.globl f\nf: jmp g',
        "b.s": '.section .b,"axG",@progbits,x\n.globl g\ng: movl $3,%eax;ret',
      },
      3,
    ],
    [
      ["a.c", "b.c"],
      {
        "a.c": String.raw`int abs(int); asm(".set abs,1"); long labs(long); void a(void) { asm(".set labs,1"); }`,
        "b.c":
          "int abs(int), (*volatile p)(int) = abs; long labs(long), (*volatile q)(long) = labs; int f(void) { return p(-2) + q(-3); }",
      },
      5,
    ],
    [
      ["a.c", "b.c"],
      {
        "a.c": "int g(void) { return 1; }",
        "b.c": String.raw`int g(void); int f(void) { int r, a = g(); asm(".ifdef g\n movl $1,%0\n.else\n movl $2,%0\n.endif" : "=r"(r)); return r + a; }`,
      },
      3,
    ],
    [
      ["a.c", "b.c"],
      {
        "a.c": String.raw`asm(".globl g, h, i"); void a(int x) { asm("ret\n g: movl $7,%%eax\n ret" :: "r"(x)); }
          static __attribute__((used)) int h(void) { return 8; } static __attribute__((used)) int i = 9;`,
        "b.c": "int g(void), h(void); extern int i; int f(void) { return g() + h() + i; }",
      },
      24,
    ],
  ];

  it.each([
    [["a.s"], { "a.s": ".set X, 3\n" + returns("X") }, 3],
    [["a.S"], { "a.S": "#undef X\n#define X 4\n" + returns("X") }, 4],
    [["a.S"], { "a.S": returns("X") }, 5],
    [["a.S"], { "a.S": '#include "a.h"\n' + returns("Y"), "a.h": "#ifdef __ASSEMBLER__\n#define Y 6\n#endif" }, 6],
    [
      ["a.S", "a.c"],
      { "a.S": `.data\n.globl ${name}g\n${name}g: .long 7`, "a.c": "extern int fg; int f(void) { return fg; }" },
      7,
    ],
    [["a.c"], { "a.c": inC(String.raw`.incbin \"a.bin\"`) + "int f(void) { return fg[1]; }", "a.bin": "\0\b" }, 8],
    [["a.c"], { "a.c": inC(String.raw`.ascii \"\xff\xfe\"`) + "int f(void) { return fg[0] - fg[1]; }" }, 1],
    ...(isLinux && !isArm64 ? ofSeveralFiles : []),
  ])("%j %j", (names, files, expected) => {
    using dir = tempDir("bun-ffi-cc-assembly", files);
    const { symbols, close } = cc({
      source: names.map(name => path.join(String(dir), name)),
      define: { X: "5" },
      symbols: { f: { returns: "int" } },
    });
    expect(symbols.f()).toBe(expected);
    close();
  });
});

describe.skipIf(!compiler || !archiver)("what another compiler has made", () => {
  let files: ReturnType<typeof tempDir>, dir: string;
  const run = async (...cmd: string[]) => {
    await using proc = Bun.spawn({ cmd, cwd: dir, env: bunEnv, stdio: ["ignore", "inherit", "inherit"] });
    expect(await proc.exited).toBe(0);
  };
  beforeAll(async () => {
    files = tempDir("bun-ffi-cc-objects", {
      "a.c": `
        #include <stdio.h>
        #include <stdlib.h>
        int from_b(int), from_source(int);
        extern int of_source;
        int zeros[1000], started, (*pointer)(int) = from_source;
        static const char *const words[] = { "one", "three" };
        __attribute__((constructor)) static void start(void) { started = 1; }
        __attribute__((weak)) int replaced(void) { return 0; }
        static int choose(int x) {
          switch (x) { case 0: return abs(zeros[9]); case 1: return from_b(2); case 2: return pointer(3); case 3: return of_source;
            case 4: return replaced(); case 5: return words[1][4] == 'e'; case 6: return pointer == from_source; default: return fflush(stderr); }
        }
        int from_a(void) { int all = started; for (int i = 0; i < 8; i++) all = all * 10 + choose(i); return all; }`,
      "b.c": `
        static const double half[] = { 0.5, 1.5 };
        int from_b(int x) { return x * half[x & 1] * 2; }
        __attribute__((weak)) int getpid(void) { return -7; }
        __attribute__((weak)) int absent(void);
        int calls_weak(void) { return absent ? absent() : getpid(); }`,
      "unused.c": "int nowhere(void); int unused(void) { return nowhere(); }",
      "names.c": `
        static int *kept, calls;
        void write(int *p) { kept = p; }
        void change(void) { *kept = 9; }
        int round(void) { return ++calls; }
        void trunc(char *p) { *p = 3; }`,
      "named.c": `
        #pragma comment(lib, "some")
        void write(int *), change(void), trunc(char *);
        int round(void);
        int f(void) {
          int x = 1, first = round();
          char c = 0;
          write(&x), x = 2, change(), trunc(&c);
          return x * 100 + (round() - first) * 10 + c;
        }`,
      "named.js": `import { f } from "./named.c"; console.log(f());`,
      "source.c": `
        int from_a(void), of_source = 4;
        int from_source(int x) { return x; }
        int replaced(void) { return 5; }
        int f(void) { return from_a(); }`,
      "pragma.c": `#pragma comment(lib, "some")\n#include "source.c"`,
      "pragma.js": `import { f } from "./pragma.c"; console.log(f());`,
      "empty.a": "!<arch>\n",
      "asks.c": `#pragma comment(lib, "changes")\nint from_b(int); int f(void) { return from_b(2); }`,
      "asks.js": `
        const { copyFileSync } = require("fs");
        const again = () => (delete require.cache[require.resolve("./asks.c")], require("./asks.c").f);
        copyFileSync("libsome.a", "libchanges.a");
        console.log(again()());
        copyFileSync("empty.a", "libchanges.a");
        try { again(); } catch (error) { console.log(error.message); }`,
      "walks.c": `
        extern int __start_set[], __stop_set[];
        int member(void), versioned(void);
        static int own __attribute__((used, section("set"))) = 1;
        int walks(void) { int sum = member() + versioned(); for (int *it = __start_set; it < __stop_set; it++) sum += *it; return sum; }`,
      "member.c": `
        static volatile int own __attribute__((section("set"))) = 10, *volatile again = &own;
        int member(void) { own += 4; *again += 6; return 300; }`,
      "versioned.c": `int newer(void) { return 4000; } asm(".symver newer, versioned@@V2");`,
      "unwanted.c": `static int own __attribute__((used, section("set"))) = 50000; int unwanted;`,
      "adds.c": `int own __attribute__((section("set"))) = 600000, walks(void); int f(void) { return walks(); }`,
      "calls-back.c": `
        #include <stdlib.h>
        __attribute__((constructor)) static void start(void) { ((void (*)(void))strtoull(getenv("CALLBACK"), 0, 10))(); }`,
      "loads.c": `
        #include <dlfcn.h>
        #include <signal.h>
        #include <stdio.h>
        #include <stdlib.h>
        #include <unistd.h>
        #ifdef __linux__
        #include <sys/prctl.h>
        #endif
        static int result;
        static void handle(int number) {}
        static void callback(void) { result = 2 + (getppid() != 0); }
        int main(void) {
          char address[32];
          sigset_t one;
          snprintf(address, sizeof address, "%llu", (unsigned long long)callback);
          setenv("CALLBACK", address, 1);
          signal(SIGUSR1, handle);
          sigemptyset(&one), sigaddset(&one, SIGUSR1), sigprocmask(SIG_BLOCK, &one, 0);
          #ifdef __linux__
          prctl(PR_SET_PDEATHSIG, SIGKILL);
          #endif
          dlopen("./calls-back.so", RTLD_NOW);
          return result;
        }${Buffer.alloc(1 << 20, "\n")}`,
      "passes.c": `
        #ifdef __x86_64__
        #define WIDE __attribute__((target("avx2")))
        #define RUNS __builtin_cpu_supports("avx2")
        typedef float wide __attribute__((vector_size(32)));
        #ifdef __APPLE__
        struct empty { long : 64; long : 64; long : 64; };
        #else
        struct empty { long : 17; };
        #endif
        #else
        #define WIDE
        #define RUNS 1
        typedef __int128 wide __attribute__((vector_size(16)));
        struct empty {};
        #endif
        #if defined __aarch64__ && defined __linux__ && defined __clang__
        typedef int given __attribute__((vector_size(16))); /* comes back where GCC returns the other */
        #else
        typedef wide given;
        #endif
        WIDE int take(wide, int);
        WIDE given give(int);
        int last(int, int, int, int, int, int, struct empty, int);
        #ifdef MADE
        WIDE int take(wide a, int b) { return a[0] + b; }
        WIDE given give(int a) { return (given){ a }; }
        int last(int a, int b, int c, int d, int e, int f, struct empty g, int h) { return h; }
        #else
        WIDE static int both(void) { return take((wide){ 1 }, 2) * 10 + give(4)[0]; }
        int f(void) { static struct empty e; return (RUNS ? both() : 34) * 10 + last(0, 0, 0, 0, 0, 0, e, 5); }
        #endif`,
      "damaged.a": "!<arch>\n/               0",
      "helpers.c": `
        volatile unsigned __int128 x = (unsigned __int128)6 << 100, y = (unsigned __int128)1 << 100;
        volatile unsigned long long bits = 7, at = 2;
        int count;
        int f(void) {
          volatile char protected[9000];
          protected[at] = __builtin_popcountll(bits);
          __atomic_fetch_add(&count, 4, __ATOMIC_SEQ_CST);
          return (int)(x / y) * 100 + protected[2] * 10 + __atomic_exchange_n(&count, 0, __ATOMIC_ACQUIRE);
        }`,
      "statics.cpp": `
        int *to;
        struct Lives { int id; Lives(int id) : id(id) {} ~Lives() { *to = *to * 10 + id; } };
        Lives first(2), second(1);
        extern "C" void f(int *p) { *(to = p) = 0; }`,
      "throws.cpp": `
        int unwound;
        struct Guard { ~Guard() { unwound++; } };
        __attribute__((noinline)) void thrower(int n) { Guard guard; throw n; }
        extern "C" int f() { try { thrower(40); } catch (int n) { return n + unwound; } return 0; }`,
    });
    dir = String(files);
    await Promise.all([
      ...["a", "b", "unused", "names"].map(name => run(compiler!, "-O1", "-w", "-c", name + ".c", "-o", name + ".o")),
      run(compiler!, "-O1", "-fstack-protector-all", "-c", "helpers.c", "-o", "helpers.o"),
      run(compiler!, "-O1", "-w", "-DMADE", isArm64 ? "-w" : "-mavx2", "-c", "passes.c", "-o", "passes.o"),
      ...["statics", "throws"].map(name => ofCpp && run(ofCpp, "-O1", "-c", name + ".cpp", "-o", name + ".o")),
    ]);
    await run(archiver!, "rcs", "libsome.a", "a.o", "b.o", "unused.o", "names.o");
    if (!isLinux) return;
    if (!isArm64) await run(compiler!, "-O1", "-w", "-fPIC", "-mcmodel=large", "-c", "a.c", "-o", "large.o");
    const ofSet = ["walks", "member", "versioned", "unwanted"];
    await Promise.all(ofSet.map(name => run(compiler!, "-O1", "-fPIC", "-c", name + ".c", "-o", name + ".o")));
    await run(archiver!, "rcs", "libset.a", ...ofSet.map(name => name + ".o"));
    await fs.copyFile(path.join(dir, "a.o"), path.join(dir, "fifteen_chars.o"));
    await run(archiver!, "rcsT", "libthin.a", "fifteen_chars.o", path.join(dir, "b.o"), "unused.o");
    await Promise.all(["a:.o", "gone.o"].map(name => fs.copyFile(path.join(dir, "a.o"), path.join(dir, name))));
    await run(archiver!, "rcs", "libinner.a", "unused.o", "b.o");
    await run(nests ? "ar" : archiver!, "rcsT", "libouter.a", "a:.o", nests ? "libinner.a" : "b.o", "gone.o");
    await fs.rm(path.join(dir, "gone.o"));
  });
  afterAll(() => files[Symbol.dispose]());

  const link = (names: string[], options = {}, name = "f") =>
    cc({ source: names.map(name => path.join(dir, name)), symbols: { [name]: { returns: "int" } }, ...options });

  it.each([
    [["source.c", "a.o", "b.o"], () => ({})],
    [["a.o", "source.c", "libsome.a"], () => ({})],
    [["source.c"], () => ({ library: "some", flags: "-L" + dir })],
    [["source.c"], () => ({ flags: ["-L", dir, "-lsome", "-static"] })],
    [["source.c"], () => ({ flags: `-Wl,-L,${dir},-lsome` })],
    [["pragma.c"], () => ({})],
    ...(isLinux && !isArm64 ? [[["source.c", "large.o", "b.o"], () => ({})] as [string[], () => {}]] : []),
    ...(isLinux ? ["libthin.a", "libouter.a"] : []).map(it => [["source.c", it], () => ({})] as [string[], () => {}]),
  ])("is linked with %j", (files, options) => {
    const { symbols, close } = link(files, options());
    expect(symbols.f()).toBe(102345110);
    close();
  });

  it.each([
    [["source.c", "a.o", "b.o"], "from_a", 102345110],
    [["libsome.a"], "from_b", 0],
    [["b.o"], "getpid", -7],
    [["b.o"], "calls_weak", -7],
  ])("is called from JavaScript: %j %s", (names, name, expected) => {
    const { symbols, close } = cc({
      source: names.map(name => path.join(dir, name)),
      symbols: { [name]: { args: ["int"], returns: "int" } },
    });
    expect(symbols[name](0)).toBe(expected);
    close();
  });

  it.skipIf(isWindows)("takes its arguments where they are put", () => {
    const { symbols, close } = link(["passes.c", "passes.o"]);
    expect(symbols.f()).toBe(345);
    close();
  });

  it.skipIf(isWindows)("may be assembly", async () => {
    const translate = (name: string) =>
      Bun.spawn({ cmd: [compiler!, "-O2", "-g", "-S", name], cwd: dir, env: bunEnv }).exited;
    expect(await Promise.all([translate("a.c"), translate("b.c")])).toEqual([0, 0]);
    const { symbols, close } = link(["source.c", "a.s", "b.s"]);
    expect(symbols.f()).toBe(102345110);
    close();
  });

  it
    .skipIf(!isLinux)
    .each([
      [["adds.c", "libset.a"]],
      [["adds.c", "walks.c", "libset.a"]],
      [["adds.c", "walks.o", "member.c", "versioned.o"]],
    ])("adds to the sections that a program walks through: %j", names => {
    const { symbols, close } = link(names);
    expect(symbols.f()).toBe(604321);
    close();
  });

  it.skipIf(isWindows)("may call back from a constructor while signals are held back", async () => {
    await run(compiler!, "-shared", "-fPIC", "calls-back.c", "-o", "calls-back.so");
    await using proc = Bun.spawn({ cmd: [bunExe(), "loads.c"], cwd: dir, env: bunEnv, stderr: "inherit" });
    expect(await proc.exited).toBe(3);
  });

  it("finds what comes with its compiler", () => {
    const { symbols, close } = link(["helpers.o"]);
    expect(symbols.f()).toBe(634);
    close();
  });

  it.skipIf(!ofCpp)("has the destructors of C++ run by close()", () => {
    const { symbols, close } = cc({
      source: path.join(dir, "statics.o"),
      library: isWindows ? [] : [isMacOS ? "c++" : "stdc++"],
      symbols: { f: { args: ["ptr"] } },
    });
    const seen = new Int32Array(1);
    symbols.f(seen);
    close();
    expect(seen[0]).toBe(12);
  });

  it.todoIf(!ofCpp || isMacOS)("catches the exceptions of C++", () => {
    const { symbols, close } = link(["throws.o"], { library: isWindows ? [] : ["stdc++"] });
    expect(symbols.f()).toBe(41);
    close();
  });

  it.each([
    ["pragma.js", "102345110\n"],
    ["named.js", "913\n"],
  ])("becomes a part of the bundle of %s", async (name, expected) => {
    const { outputs } = await Bun.build({
      entrypoints: [path.join(dir, name)],
      outdir: path.join(dir, "out"),
      target: "bun",
    });
    await using proc = Bun.spawn({ cmd: [bunExe(), outputs[0].path], env: bunEnv, stderr: "inherit" });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout).toBe(expected);
    expect(exitCode).toBe(0);
  });

  it("is read again if it has changed", async () => {
    await using proc = Bun.spawn({ cmd: [bunExe(), "asks.js"], cwd: dir, env: bunEnv, stderr: "inherit" });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout).toBe('2\nundefined symbol "from_b"\n');
    expect(exitCode).toBe(0);
  });

  it.each([
    [["source.c", "a.o", "b.o", "b.o"], /"(from_b|calls_weak)" is defined twice/],
    [["source.c", "a.o", "b.o", "unused.o"], 'undefined symbol "nowhere"'],
    [["source.c", "damaged.a"], 'damaged.a" is damaged'],
  ])("%j throws", (files, message) => {
    expect(() => link(files)).toThrow(message);
  });

  it("may be damaged anywhere", async () => {
    const bytes = await fs.readFile(path.join(dir, "b.o"));
    for (let at = 0; at < bytes.length; at += 37) {
      await fs.writeFile(path.join(dir, "changed.o"), Buffer.from(bytes).fill(0xff, at, at + 2));
      try {
        link(["changed.o"], {}, "from_b").close();
      } catch {}
    }
  });
});

describe.skipIf(!isLinux || !compiler || !archiver)("the rules of a linker", () => {
  const start = "__attribute__((constructor)) static void start(void)";
  const sum = `extern int __start_set[], __stop_set[];
    static int sum(void) { int all = 0; for (int *it = __start_set; it < __stop_set; it++) all += *it; return all; }`;
  const adds = (n: number) => `static int own __attribute__((used, section("set"))) = ${n};`;
  // What another compiler makes into NAME.o, libNAME.a and libNAME.so, what is left as NAME.c, and by flags the result.
  const cases: Record<string, [string, string, Record<string, number>]> = {
    replaces: [
      "int optional(void) { return 5; } int hook(void) { return 2; } int x = 3; int g(void) { return hook() * 10 + x; }",
      `int optional(void) __attribute__((weak)), x, g(void); __attribute__((weak)) int hook(void) { return 1; }
       int f(void) { return (optional ? optional() : 9) * 10000 + hook() * 1000 + x * 100 + g(); }`,
      { "-fcommon c a": 52323 },
    ],
    enlarges: [
      "int x[100]; void g(void) { for (int i = 0; i < 100; i++) x[i] = 1; }",
      "int x[1], behind[8]; void g(void); int f(void) { g(); return x[0] + behind[0] + behind[7]; }",
      { "-fcommon c a": 1, "-fcommon c o": 1 },
    ],
    common: [
      "int x = 5; int g(void) { return x; }",
      "int x __attribute__((common)), g(void); int f(void) { return x * 10 + g(); }",
      { "c o": 55, "o c": 55 },
    ],
    weakref: [
      "int g(void) { return 22; }",
      'int g(void); static int h(void) __attribute__((weakref("g"))); int f(void) { return (h != 0) * 100 + g(); }',
      { "c a": 122 },
    ],
    firm: [
      "int g(int a) { return a; }",
      "int g(int), h(void); int f(void) { return g(1) * 10 + h(); }",
      { "c weakens.c a": 12, "weakens.c c a": 12 },
    ],
    weakened: [
      "int g(void) { return 1; }",
      `int a(void) { int g(void); return g(); } int b(void) { int g(void); return g(); }
       int g(void) __attribute__((weak)), (*volatile p)(void) = g; int f(void) { return p == 0; }`,
      { "c a": 1 },
    ],
    declares: [
      "static int n; __attribute__((constructor)) void g(void) { n++; } int h(void) { return n; }",
      "__attribute__((constructor)) void g(void); int h(void); int f(void) { return h(); }",
      { "c o": 1, "c a": 1 },
    ],
    inlines: [
      "int g(void) { return 2; } int h(void) { return g(); }",
      "int h(void); inline int g(void) { return 1; } int (*volatile p)(void) = g; int f(void) { return p() * 10 + h(); }",
      { "c o": 22, "c a": 22 },
    ],
    order: [
      `extern int order; ${start} { order = order * 10 + 1; }`,
      `int order; ${start} { order = order * 10 + 2; } int f(void) { return order; }`,
      { "o c": 12, "c o": 21, "c a": 2, "c -Wl,--whole-archive a -Wl,--no-whole-archive": 21 },
    ],
    named: [
      `extern int n; int wanted; ${start} { n = 1; }`,
      "int n; int f(void) { return n; }",
      { "c a": 0, "-u wanted c a": 1, "c a -Wl,--undefined=wanted": 1 },
    ],
    code: [
      `extern char __start_code[], __stop_code[];
       __attribute__((section("code"), noinline)) int g(void) { return 1; }
       int has(void *it) { return (char *)it >= __start_code && (char *)it < __stop_code; }`,
      "int g(void), has(void *); int f(void) { return has(g) * 10 + has(f); }",
      { "c o": 10 },
    ],
    hidden: [
      `${adds(10)} void *memcpy(void *to, const void *from, __SIZE_TYPE__ n) {
         for (char *volatile it = to; n--; it++) *it = ((char *)from)[it - (char *)to];
         return to; }`,
      `${sum} ${adds(1)} struct { char it[10000]; } x, y; int f(void) { x = y; return sum(); }`,
      {},
    ],
    unused: [
      `${adds(10)} int g(void) { return 0; }`,
      `${sum} ${adds(1)} int g(void); static inline int h(void) { return g(); } int f(void) { return sum() + sizeof g(); }`,
      { "c a": 5 },
    ],
    unwinds: [
      `#include <unwind.h>
       void __register_frame(void *); void add(void *it) { __register_frame(it); }
       static _Unwind_Reason_Code step(struct _Unwind_Context *context, void *n) { ++*(int *)n; return _URC_NO_REASON; }
       int depth(void) { int n = 0; _Unwind_Backtrace(step, &n); return n; }`,
      "int depth(void); int f(void) { return depth() > 0; }",
      { "c o -l:libgcc_s.so.1": 1 },
    ],
    both: [
      "#ifdef SHARED\nint of_both(void) { return 1; }\n#else\nint of_both(void) { return 2; }\n#endif",
      "int of_both(void); int f(void) { return of_both(); }",
      {
        "c so a": 1,
        "c a so": 2,
        "c -Wl,--push-state,-Bstatic -lboth -Wl,--pop-state": 2,
        "c -l:libboth.a": 2,
        "c -Wl,--library=:libboth.a": 2,
        "c -linput": 2,
        "c -lgroup": 2,
        "c -ltext": 2,
        "c -l:made/../libboth.so": 1,
        "c -Wl,-Map,a.so.map,--version-script,b.so,/implib:c.lib a": 2,
      },
    ],
    needless: [
      "void absent(void); void *memset(void *to) { absent(); return to; } int main(void) { absent(); }",
      "int f(void) { return 1; }",
      { "c a": 1 },
    ],
    former: [
      `#ifdef SHARED
       int older(void) { return 1; } asm(".symver older, versioned_once@V1");
       #else
       int versioned_once(void) { return 2; }
       #endif`,
      "int versioned_once(void); int f(void) { return versioned_once(); }",
      isMusl ? {} : { "c so a": 2 },
    ],
    global: [
      "int of_global;",
      `void *dlsym(void *, const char *); extern int of_global; int f(void) { return dlsym(0, "of_global") == &of_global; }`,
      { "c so": 1 },
    ],
    versions: [
      `int newer(void) { return 2; } asm(".symver newer, versioned@@V2");
       int older(void) { return 1; } asm(".symver older, versioned@V1");`,
      `int versioned(void), old(void); asm(".symver old, versioned@V1"); int f(void) { return versioned() * 10 + old(); }`,
      isMusl ? {} : { "c so": 21 },
    ],
    namesake: [
      `static const char *kept; void keep(const char *) asm("round");
       void keep(const char *it) { kept = it; } int peek(void) { return *kept; }`,
      `void round(const char *); int peek(void);
       int look(int n) { volatile char room[256]; for (int i = 0; i < 256; i++) room[i] = n; return peek(); }
       int f(void) { char line[64] = "abc"; round(line); return look(0); }`,
      { "c so": 97 },
    ],
  };
  let files: ReturnType<typeof tempDir>, dir: string;
  const run = async (...cmd: string[]) => {
    await using proc = Bun.spawn({ cmd, cwd: dir, env: bunEnv, stdio: ["ignore", "inherit", "inherit"] });
    expect(await proc.exited).toBe(0);
  };
  beforeAll(async () => {
    const names = Object.keys(cases);
    const large = Buffer.alloc(1 << 20, "\n");
    files = tempDir("bun-ffi-cc-linker", {
      ...Object.fromEntries(names.map(name => [name + ".c", cases[name][1]])),
      ...Object.fromEntries(names.map(name => [`made/${name}.c`, cases[name][0]])),
      "libinput.so": "/* GNU ld script */\nINPUT(-l:libboth.a)\n",
      "libgroup.a": "OUTPUT_FORMAT(elf64-little)\nGROUP ( both.o AS_NEEDED ( libnamed.a ) )\n",
      "empty.c": "",
      "weakens.c": "int g(); int h(void) { return g(2); } int g(int); int g(int) __attribute__((weak));",
      "versions.map": "V1 { global: versioned*; }; V2 { global: versioned; local: *; } V1;",
      "made/ends.c": `int puts(const char *); __attribute__((destructor)) static void end(void) { puts("end"); } int g;`,
      "made/main.c": "int g(void); int main(void) { return g(); }",
      "ends.c": `#pragma comment(lib, "ends")\nextern int g; int main(void) { return g; }${large}`,
      "large.c": `#pragma comment(lib, "hidden")\n#include "hidden.c"\nint main(void) { return f(); }${large}`,
      "inlined.c": `#pragma comment(lib, "declares")
        int h(void); static inline __attribute__((always_inline)) int wraps(void) { return h(); }
        int main(void) { return wraps(); }${large}`,
      "library.c": `#pragma comment(lib, "needless")\nint f(void) { return 1; }`,
      "imports.js": `import { f } from "./library.c"; process.exitCode = f();`,
      "main.c": `#pragma comment(lib, "main")\nint g(void) { return 7; }`,
    });
    dir = String(files);
    const all = [...names, "ends", "main"];
    const shared = (name: string, ...more: string[]) =>
      run(compiler!, "-DSHARED", "-fPIC", "-shared", `made/${name}.c`, "-o", `lib${name}.so`, ...more);
    await Promise.all([
      run(compiler!, "-O1", "-w", "-fPIC", "-fcommon", "-fno-builtin", "-c", ...all.map(name => `made/${name}.c`)),
      shared("both"),
      shared("global"),
      shared("namesake"),
      ...["versions", "former"].map(name => shared(name, "-Wl,--version-script=versions.map")),
    ]);
    await Promise.all(all.map(name => run(archiver!, "rcs", `lib${name}.a`, name + ".o")));
    await run(archiver!, "rcs", "libtext.a", "versions.map", "both.o");
  });
  afterAll(() => files[Symbol.dispose]());

  it.each(Object.entries(cases).flatMap(([name, it]) => Object.entries(it[2]).map(each => [name, ...each] as const)))(
    "%s: %s",
    (name, words, expected) => {
      const made = { c: name + ".c", o: name + ".o", a: `lib${name}.a`, so: `lib${name}.so` };
      const flags = words.split(" ").map(it => (it in made || it.endsWith(".c") ? path.join(dir, made[it] ?? it) : it));
      const { symbols, close } = cc({
        source: path.join(dir, "empty.c"),
        flags: ["-L" + dir, ...flags],
        symbols: { f: { returns: "int" } },
      });
      expect(symbols.f()).toBe(expected);
      close();
    },
  );

  it.concurrent.each([
    ["ends.c", "end\n", 0],
    ["main.c", "", 7],
    ["large.c", "", 11],
    ["inlined.c", "", 1],
    ["imports.js", "", 1],
  ])("hold for the program %s", async (name, stdout, exitCode) => {
    await using proc = Bun.spawn({ cmd: [bunExe(), name], cwd: dir, env: bunEnv, stderr: "inherit" });
    expect(await proc.stdout.text()).toBe(stdout);
    expect(await proc.exited).toBe(exitCode);
  });
});

it("constructors run ahead of the first call, and close() runs what is due at the end", () => {
  using dir = tempDir("bun-ffi-cc-lifetime", {
    "f.c": `
      int atexit(void (*)(void));
      static int started, *to;
      static void handler(void) { *to = *to * 10 + 2; }
      __attribute__((constructor)) static void start(void) { started = 1; atexit(handler); }
      __attribute__((destructor)) static void end(void) { *to = *to * 10 + 3; }
      void f(int *p) { to = p; *p = started; }`,
  });
  const { symbols, close } = cc({ source: path.join(String(dir), "f.c"), symbols: { f: { args: ["ptr"] } } });
  const seen = new Int32Array(1);
  symbols.f(seen);
  close();
  expect(seen[0]).toBe(123);
});

it("converts integers as linkSymbols() does", () => {
  const types = { i8: "signed char", u8: "unsigned char", i16: "short", u16: "unsigned short", i32: "int" };
  Object.assign(types, { u32: "unsigned", i64_fast: "long long", u64_fast: "unsigned long long", bool: "_Bool" });
  const all = Object.entries(types);
  using dir = tempDir("bun-ffi-cc-integers", {
    "f.c": all.map(([name, type]) => `${type} same_${name}(${type} x) { return x; }`).join("\n"),
  });
  const wanted = all.map(([name]) => ["same_" + name, { args: [name], returns: name }] as const);
  const { symbols, close } = cc({ source: path.join(String(dir), "f.c"), symbols: Object.fromEntries(wanted) });
  const linked = linkSymbols(Object.fromEntries(wanted.map(([name, it]) => [name, { ...it, ptr: symbols[name].ptr }])));
  const values = [0, 1, -1, ...new Float64Array([0, 5, 200, -3, 1.5]), -0, 2 ** 31 - 1, 2 ** 31, 3e9, 2 ** 32, 2 ** 53];
  values.push(-(2 ** 31), -(2 ** 31) - 1, NaN, Infinity, 5n, -1n, true, false, null, undefined, "1", Symbol.iterator);
  const results = from =>
    wanted.map(([name]) =>
      values.map(value => {
        try {
          return from[name](value);
        } catch (error) {
          return error.name;
        }
      }),
    );
  expect(results(symbols)).toEqual(results(linked.symbols));
  expect([symbols.same_u32(3e9), symbols.same_u32(2 ** 31), symbols.same_bool(1)]).toEqual([3e9, 2 ** 31, true]);
  expect(() => symbols.same_i32({})).toThrow(TypeError);
  close();
});

it("calls a function with a variable number of arguments as such", () => {
  using dir = tempDir("bun-ffi-cc-variadic", {
    "f.c": `#include <stdarg.h>
      int f(int n, ...) { va_list l; va_start(l, n); int x = va_arg(l, double); x += va_arg(l, int); va_end(l); return x; }`,
  });
  const { symbols, close } = cc({
    source: path.join(String(dir), "f.c"),
    symbols: { f: { args: ["int", "f64", "int"], returns: "int" } },
  });
  expect([symbols.f(1, 6.5, 1), symbols.f(256, 6.5, 2)]).toEqual([7, 8]);
  close();
});

describe("double <-> JSValue conversions", () => {
  // JSC NaN-boxes doubles, so a NaN whose payload collides with the tag space
  // ("impure NaN", see JSC's PureNaN.h) must never be encoded as-is: it would
  // decode as a native-chosen JSValue (true, undefined, an Int32, or a cell
  // pointer). Every native -> JS double boundary has to purify first.
  // All scenarios run in one spawned fixture: a forged cell-pointer JSValue
  // can crash the process, which must not take the test runner with it.
  it("impure NaNs are purified: f64/f32 returns, JSCallback arguments, read.f64/f32", async () => {
    using dir = tempDir("bun-ffi-impure-nan", {
      "impure.c": /* c */ `
        typedef unsigned long long bits64;
        union caster { bits64 u; double d; float f; };

        /* 0xfffe000000000007 + DoubleEncodeOffset(2^49) == 0x7 == JSValue(true) */
        double forge_true(void) { union caster c; c.u = 0xfffe000000000007ULL; return c.d; }
        /* 0xfffe00000000000a encodes to 0xa == JSValue(undefined) */
        double forge_undefined(void) { union caster c; c.u = 0xfffe00000000000aULL; return c.d; }
        /* 0xfffc...: encoded value lands in the Int32 tag range, reads back as 0x12345678 */
        double forge_int32(void) { union caster c; c.u = 0xfffc000012345678ULL; return c.d; }
        /* 0xfffe000012345678: encodes to a cell pointer 0x12345678 */
        double forge_cell(void) { union caster c; c.u = 0xfffe000012345678ULL; return c.d; }
        /* float NaN with a full payload widens to an impure double NaN */
        float forge_f32(void) { union caster c; c.u = 0xffffffffULL; return c.f; }
        /* the canonical quiet NaN and ordinary values must be unaffected */
        double pure_nan(void) { union caster c; c.u = 0x7ff8000000000000ULL; return c.d; }
        double normal_double(void) { return 1.5; }
        double echo_f64(double x) { return x; }

        typedef double (*js_cb)(double);
        /* the JSCallback argument direction uses the same NaN-boxing */
        double invoke_with_impure(js_cb cb) {
          union caster c; c.u = 0xfffe000000000007ULL;
          return cb(c.d);
        }
      `,
      "fixture.js": /* js */ `
        import { cc, ptr, read, JSCallback } from "bun:ffi";
        import path from "path";

        const { symbols } = cc({
          source: path.join(import.meta.dir, "impure.c"),
          symbols: {
            forge_true: { args: [], returns: "f64" },
            forge_undefined: { args: [], returns: "f64" },
            forge_int32: { args: [], returns: "f64" },
            forge_cell: { args: [], returns: "f64" },
            forge_f32: { args: [], returns: "f32" },
            pure_nan: { args: [], returns: "f64" },
            normal_double: { args: [], returns: "f64" },
            echo_f64: { args: ["f64"], returns: "f64" },
            invoke_with_impure: { args: ["ptr"], returns: "f64" },
          },
        });

        const show = value => [typeof value, String(value)];
        const results = {};
        for (const name of [
          "forge_true",
          "forge_undefined",
          "forge_int32",
          "forge_cell",
          "forge_f32",
          "pure_nan",
          "normal_double",
        ]) {
          results[name] = show(symbols[name]());
        }
        results.echo_f64 = show(symbols.echo_f64(2.5));

        let callbackArg = null;
        const callback = new JSCallback(
          x => {
            callbackArg = show(x);
            return 0;
          },
          { args: ["f64"], returns: "f64" },
        );
        results.callback_return = show(symbols.invoke_with_impure(callback.ptr));
        results.callback_arg = callbackArg;
        callback.close();

        results.read_f64 = show(read.f64(ptr(new BigUint64Array([0xfffe000000000007n])), 0));
        results.read_f32 = show(read.f32(ptr(new Uint32Array([0xffffffff])), 0));

        console.log(JSON.stringify(results));
      `,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "fixture.js"],
      env: bunEnv,
      cwd: String(dir),
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    // stderr is included in the received object so failures show it, but is not
    // asserted empty: debug builds emit benign startup warnings.
    const results = stdout.startsWith("{") ? JSON.parse(stdout) : stdout;
    expect({ results, stderr, exitCode }).toMatchObject({
      results: {
        forge_true: ["number", "NaN"],
        forge_undefined: ["number", "NaN"],
        forge_int32: ["number", "NaN"],
        forge_cell: ["number", "NaN"],
        forge_f32: ["number", "NaN"],
        pure_nan: ["number", "NaN"],
        normal_double: ["number", "1.5"],
        echo_f64: ["number", "2.5"],
        callback_return: ["number", "0"],
        callback_arg: ["number", "NaN"],
        read_f64: ["number", "NaN"],
        read_f32: ["number", "NaN"],
      },
      exitCode: 0,
    });
  });

  // JSVALUE_TO_DOUBLE must decode int32-tagged JSValues: JSC tags integral
  // numbers as int32, so treating every numeric JSValue as double-encoded
  // hands C an impure NaN instead of the number. The C-side observers report
  // what the native code actually received, so these cannot pass by a
  // JS -> C -> JS round trip cancelling an encode bug against a decode bug.
  it("integral JS numbers reach C as the exact double, not NaN", async () => {
    using dir = tempDir("bun-ffi-int32-double", {
      "int32args.c": /* c */ `
        /* 1 => C saw the expected value, 2 => C saw NaN, 3 => something else */
        static int classify(double got, double expected) {
          if (got == expected) return 1;
          if (got != got) return 2;
          return 3;
        }
        int int32_arg_seen_by_c(double x) { return classify(x, 42.0); }
        int double_arg_seen_by_c(double x) { return classify(x, 1.5); }
        int f32_int32_arg_seen_by_c(float x) { return classify(x, 7.0f); }
        double echo_f64(double x) { return x; }

        typedef double (*js_cb)(double);
        int int32_callback_return_seen_by_c(js_cb cb) { return classify(cb(0.5), 3.0); }
      `,
      "fixture.js": /* js */ `
        import { cc, JSCallback } from "bun:ffi";
        import path from "path";

        const { symbols } = cc({
          source: path.join(import.meta.dir, "int32args.c"),
          symbols: {
            int32_arg_seen_by_c: { args: ["f64"], returns: "int" },
            double_arg_seen_by_c: { args: ["f64"], returns: "int" },
            f32_int32_arg_seen_by_c: { args: ["f32"], returns: "int" },
            echo_f64: { args: ["f64"], returns: "f64" },
            int32_callback_return_seen_by_c: { args: ["ptr"], returns: "int" },
          },
        });

        const results = {
          int32_arg: symbols.int32_arg_seen_by_c(42),
          double_arg: symbols.double_arg_seen_by_c(1.5),
          f32_int32_arg: symbols.f32_int32_arg_seen_by_c(7),
          echo_int32: [typeof symbols.echo_f64(7), String(symbols.echo_f64(7))],
        };

        const callback = new JSCallback(() => 3, { args: ["f64"], returns: "f64" });
        results.int32_callback_return = symbols.int32_callback_return_seen_by_c(callback.ptr);
        callback.close();

        console.log(JSON.stringify(results));
      `,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "fixture.js"],
      env: bunEnv,
      cwd: String(dir),
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    const results = stdout.startsWith("{") ? JSON.parse(stdout) : stdout;
    expect({ results, stderr, exitCode }).toMatchObject({
      results: {
        int32_arg: 1,
        double_arg: 1,
        f32_int32_arg: 1,
        echo_int32: ["number", "7"],
        int32_callback_return: 1,
      },
      exitCode: 0,
    });
  });

  // The f64 argument wrapper (ffiWrappers[FFIType.double] in ffi.ts) used
  // `if (!val) return 0`, which rewrote NaN and -0.0 to +0.0 before C ever
  // saw them, and its BigInt branch returned Math.abs() of the value. The C
  // functions report the value they received, so a JS round trip cannot mask
  // an argument-conversion bug. CFunction goes through the same
  // FFIBuilder/ffiWrappers path as dlopen; cc() only provides the pointers.
  it("f64 arguments reach C with NaN, -0.0, and BigInt sign intact", async () => {
    using dir = tempDir("bun-ffi-f64-args", {
      "observe.c": /* c */ `
        union f64bits { double d; unsigned long long u; };
        int isnan_f64(double x) { return x != x; }
        int signbit_f64(double x) { union f64bits c; c.d = x; return (int)(c.u >> 63); }
        double echo_f64(double x) { return x; }
        void* addr_isnan_f64(void) { return (void*)isnan_f64; }
        void* addr_signbit_f64(void) { return (void*)signbit_f64; }
        void* addr_echo_f64(void) { return (void*)echo_f64; }
      `,
      "fixture.js": /* js */ `
        import { cc, CFunction } from "bun:ffi";
        import path from "path";

        const { symbols } = cc({
          source: path.join(import.meta.dir, "observe.c"),
          symbols: {
            addr_isnan_f64: { args: [], returns: "ptr" },
            addr_signbit_f64: { args: [], returns: "ptr" },
            addr_echo_f64: { args: [], returns: "ptr" },
          },
        });

        const isnan_f64 = new CFunction({ ptr: symbols.addr_isnan_f64(), args: ["f64"], returns: "i32" });
        const signbit_f64 = new CFunction({ ptr: symbols.addr_signbit_f64(), args: ["f64"], returns: "i32" });
        const echo_f64 = new CFunction({ ptr: symbols.addr_echo_f64(), args: ["f64"], returns: "f64" });

        // Report a thrown conversion as a value so one failure cannot hide the rest.
        const show = fn => {
          try {
            const value = fn();
            return [typeof value, String(value)];
          } catch (err) {
            return ["threw", err.name];
          }
        };
        const results = {
          nan_isnan: isnan_f64(NaN),
          one_point_five_isnan: isnan_f64(1.5),
          negative_zero_signbit: signbit_f64(-0),
          positive_zero_signbit: signbit_f64(0),
          negative_one_signbit: signbit_f64(-1),
          negative_bigint: show(() => echo_f64(-5n)),
          positive_bigint: show(() => echo_f64(5n)),
          huge_bigint: show(() => echo_f64(2n ** 1024n)),
          negative_huge_bigint: show(() => echo_f64(-(2n ** 1024n))),
          fractional: show(() => echo_f64(-2.5)),
          string: show(() => echo_f64("2.5")),
          null_arg: show(() => echo_f64(null)),
          undefined_arg: show(() => echo_f64(undefined)),
        };
        console.log(JSON.stringify(results));
      `,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "fixture.js"],
      env: bunEnv,
      cwd: String(dir),
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    // stderr is included in the received object so failures show it, but is not
    // asserted empty: debug builds emit benign startup warnings.
    const results = stdout.startsWith("{") ? JSON.parse(stdout) : stdout;
    expect({ results, stderr, exitCode }).toMatchObject({
      results: {
        nan_isnan: 1,
        one_point_five_isnan: 0,
        negative_zero_signbit: 1,
        positive_zero_signbit: 0,
        negative_one_signbit: 1,
        negative_bigint: ["number", "-5"],
        positive_bigint: ["number", "5"],
        huge_bigint: ["number", "Infinity"],
        negative_huge_bigint: ["number", "-Infinity"],
        fractional: ["number", "-2.5"],
        string: ["threw", "TypeError"],
        null_arg: ["number", "0"],
        undefined_arg: ["number", "NaN"],
      },
      exitCode: 0,
    });
  });

  // JSVALUE_TO_INT32 must decode double-encoded JSValues: whether a JS number
  // is int32-tagged or double-encoded is the engine's choice (JIT tier, double
  // speculation, Math.* provenance), so an int-typed JSCallback return that
  // truncates the raw encoded bits hands C 0 once the callback tiers up.
  it("double-encoded JS numbers returned from an int-typed JSCallback reach C as the integer", async () => {
    using dir = tempDir("bun-ffi-int32-cb-return", {
      "cb.c": /* c */ `
        typedef int (*cb_i32)(int);
        int call_i32(cb_i32 f, int x) { return f(x); }
        typedef unsigned int (*cb_u32)(int);
        unsigned int call_u32(cb_u32 f, int x) { return f(x); }
        typedef signed char (*cb_i8)(int);
        int call_i8(cb_i8 f, int x) { return (int)f(x); }
        typedef unsigned short (*cb_u16)(int);
        int call_u16(cb_u16 f, int x) { return (int)f(x); }
      `,
      "fixture.js": /* js */ `
        import { cc, JSCallback } from "bun:ffi";
        import path from "path";

        const { symbols } = cc({
          source: path.join(import.meta.dir, "cb.c"),
          symbols: {
            call_i32: { args: ["function", "i32"], returns: "i32" },
            call_u32: { args: ["function", "i32"], returns: "u32" },
            call_i8: { args: ["function", "i32"], returns: "i32" },
            call_u16: { args: ["function", "i32"], returns: "i32" },
          },
        });

        // +0.5 then -0.5 on a runtime value: integer-valued, but the intermediate
        // pins a double-represented result regardless of JIT tier or const-folding.
        const asDouble = x => {
          const v = x + 0.5;
          return v - 0.5;
        };
        const echoDouble = new JSCallback(asDouble, { args: ["i32"], returns: "i32" });
        // Plain int32-tagged return must keep working.
        const echoInt = new JSCallback(x => x, { args: ["i32"], returns: "i32" });
        const fractional = new JSCallback(() => 5.7, { args: ["i32"], returns: "i32" });
        const negFractional = new JSCallback(() => -5.7, { args: ["i32"], returns: "i32" });
        const u32Double = new JSCallback(x => asDouble(x) + 3000000000, { args: ["i32"], returns: "u32" });
        const i8Double = new JSCallback(asDouble, { args: ["i32"], returns: "i8" });
        const u16Double = new JSCallback(asDouble, { args: ["i32"], returns: "u16" });

        const results = {
          echo_double: symbols.call_i32(echoDouble.ptr, 938),
          echo_int: symbols.call_i32(echoInt.ptr, 938),
          fractional: symbols.call_i32(fractional.ptr, 0),
          neg_fractional: symbols.call_i32(negFractional.ptr, 0),
          u32_double: symbols.call_u32(u32Double.ptr, 0),
          i8_double: symbols.call_i8(i8Double.ptr, -7),
          u16_double: symbols.call_u16(u16Double.ptr, 40000),
        };
        for (const cb of [echoDouble, echoInt, fractional, negFractional, u32Double, i8Double, u16Double]) cb.close();
        console.log(JSON.stringify(results));
      `,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "fixture.js"],
      env: bunEnv,
      cwd: String(dir),
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    const results = stdout.startsWith("{") ? JSON.parse(stdout) : stdout;
    expect({ results, stderr, exitCode }).toMatchObject({
      results: {
        echo_double: 938,
        echo_int: 938,
        fractional: 5,
        neg_fractional: -5,
        u32_double: 3000000000,
        i8_double: -7,
        u16_double: 40000,
      },
      exitCode: 0,
    });
  });

  // napi_create_double and napi_create_date take the double from the addon
  // verbatim, so they are the same boundary. cc()-compiled C resolves napi_*
  // from the host process; that lookup is only exercised on POSIX today (see
  // cc-fixture.c).
  it("impure NaNs through napi_create_double and napi_create_date are purified", async () => {
    using dir = tempDir("bun-ffi-impure-nan-napi", {
      "impure_napi.c": /* c */ `
        typedef struct napi_env_fake* napi_env_t;
        typedef struct napi_value_fake* napi_value_t;
        union caster { unsigned long long u; double d; };
        extern int napi_create_double(napi_env_t env, double value, napi_value_t* result);
        extern int napi_create_date(napi_env_t env, double time, napi_value_t* result);
        napi_value_t impure_from_napi(napi_env_t env) {
          union caster c; c.u = 0xfffe000000000007ULL;
          napi_value_t result;
          napi_create_double(env, c.d, &result);
          return result;
        }
        napi_value_t impure_date_from_napi(napi_env_t env) {
          union caster c; c.u = 0xfffe000000000007ULL;
          napi_value_t result;
          napi_create_date(env, c.d, &result);
          return result;
        }
      `,
      "fixture.js": /* js */ `
        import { cc } from "bun:ffi";
        import path from "path";

        const { symbols } = cc({
          source: path.join(import.meta.dir, "impure_napi.c"),
          symbols: {
            impure_from_napi: { args: ["napi_env"], returns: "napi_value" },
            impure_date_from_napi: { args: ["napi_env"], returns: "napi_value" },
          },
        });

        const value = symbols.impure_from_napi();
        // Unpurified, the Date constructor receives JSValue(true) and
        // produces new Date(1) instead of an Invalid Date.
        const date = symbols.impure_date_from_napi();
        console.log(
          JSON.stringify({
            double: [typeof value, String(value)],
            date: [date instanceof Date, String(date.getTime())],
          }),
        );
      `,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "fixture.js"],
      env: bunEnv,
      cwd: String(dir),
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    const results = stdout.startsWith("{") ? JSON.parse(stdout) : stdout;
    expect({ results, stderr, exitCode }).toMatchObject({
      results: {
        double: ["number", "NaN"],
        date: [true, "NaN"],
      },
      exitCode: 0,
    });
  });
});

it("a compiled symbol isn't a constructor", async () => {
  using dir = tempDir("bun-ffi-cc-construct", {
    "returns_true.c": "_Bool returns_true(void) { return 1; }\n",
    "fixture.js": /* js */ `
      import { cc } from "bun:ffi";
      import path from "path";

      const { symbols, close } = cc({
        source: path.join(import.meta.dir, "returns_true.c"),
        symbols: { returns_true: { args: [], returns: "bool" } },
      });
      console.log(symbols.returns_true());
      try {
        console.log(Reflect.construct(symbols.returns_true, []));
      } catch (e) {
        console.log(e.constructor.name);
      }
      console.log(Array.of.call(symbols.returns_true, 1, 2, 3));
      close();
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "fixture.js"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(stdout).toBe("true\nTypeError\n[ 1, 2, 3 ]\n");
  expect(exitCode).toBe(0);
});

it("returns undefined for a NULL napi_value and throws a pending napi exception", async () => {
  using dir = tempDir("bun-ffi-napi-null-return", {
    "napi_null.c": /* c */ `
      typedef struct napi_env_fake* napi_env_t;
      typedef struct napi_value_fake* napi_value_t;
      extern int napi_throw_error(napi_env_t env, const char* code, const char* msg);

      napi_value_t returns_null(napi_env_t env) {
        return 0;
      }
      napi_value_t throws_then_returns_null(napi_env_t env) {
        napi_throw_error(env, "ERR_FROM_C", "thrown from C");
        return 0;
      }
    `,
    "fixture.js": /* js */ `
      import { cc } from "bun:ffi";
      import path from "path";

      const { symbols } = cc({
        source: path.join(import.meta.dir, "napi_null.c"),
        symbols: {
          returns_null: { args: ["napi_env"], returns: "napi_value" },
          throws_then_returns_null: { args: ["napi_env"], returns: "napi_value" },
        },
      });

      console.log(typeof symbols.returns_null());
      try {
        symbols.throws_then_returns_null();
        console.log("no throw");
      } catch (e) {
        console.log(e.code, e.message);
      }
      console.log(typeof symbols.returns_null());
    `,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "fixture.js"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "inherit",
  });

  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(stdout).toBe("undefined\nERR_FROM_C thrown from C\nundefined\n");
  expect(exitCode).toBe(0);
});

// Only macOS reads it.
it.skipIf(isWindows)("SDKROOT with the name of an SDK is not a directory below the cwd", async () => {
  using dir = tempDir("bun-ffi-cc-sdkroot", {
    "macosx/usr/include/in_cwd.h": "",
    "one.c": `#include <in_cwd.h>\nint one(void) { return 1; }`,
    "fixture.js": `require("bun:ffi").cc({ source: "./one.c", symbols: { one: { args: [], returns: "i32" } } });`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "fixture.js"],
    env: { ...bunEnv, SDKROOT: "macosx" },
    cwd: String(dir),
    stdout: "ignore",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  expect(stderr).toContain('could not find "in_cwd.h"');
  expect(exitCode).toBe(1);
});

it("neither reads headers from the temporary directory nor writes any", async () => {
  const planted = "#define bool int\n#define true 100\n#define false 0\n";
  const names = ["bun-cc", `bun-cc-${process.getuid?.()}`];
  using dir = tempDir("bun-ffi-cc-tmpdir", {
    ...Object.fromEntries(names.map(name => [`tmp/${name}/stdbool.h`, planted])),
    "add.c": `#include <stdbool.h>\nint add(int a, int b) { return a + b + (int)true - 1; }`,
    "fixture.js": `
      const { symbols } = require("bun:ffi").cc({
        source: "add.c",
        symbols: { add: { args: ["int", "int"], returns: "int" } },
      });
      console.log(symbols.add(1, 2));
    `,
  });
  const tmp = path.join(String(dir), "tmp");
  await using proc = Bun.spawn({
    cmd: [bunExe(), "fixture.js"],
    env: { ...bunEnv, BUN_TMPDIR: tmp },
    cwd: String(dir),
    stdout: "pipe",
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(stdout).toBe("3\n");
  expect(readdirSync(tmp, { recursive: true }).sort()).toEqual(
    names.flatMap(name => [name, path.join(name, "stdbool.h")]).sort(),
  );
  expect(exitCode).toBe(0);
});

it.skipIf(!isLinux || !canHideFdPaths())(
  "finds its headers without paths of open files and after a chdir",
  async () => {
    using place = dirWithoutFdPaths();
    makeTreeSync(place.dir, {
      "add.c": "#include <stdbool.h>\nint add(int a, int b) { return a + b + (int)true - 1; }",
      "tmp": {},
      "fixture.js": /* js */ `
      import { cc } from "bun:ffi";
      const options = { source: import.meta.dir + "/add.c", symbols: { add: { args: ["int", "int"], returns: "int" } } };
      console.log(cc(options).symbols.add(1, 2));
      process.chdir("tmp");
      console.log(cc(options).symbols.add(3, 4));
    `,
    });
    await using proc = Bun.spawn({
      cmd: [...place.cmd, bunExe(), "fixture.js"],
      env: { ...bunEnv, BUN_TMPDIR: "tmp" },
      cwd: place.dir,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "3\n7\n", stderr: "", exitCode: 0 });
  },
);

describe("cc() called by several Workers at once", () => {
  const workers = 8;
  const files: Record<string, string> = {
    "fixture.mjs": /* js */ `
      import { cc } from "bun:ffi";
      import { join } from "node:path";
      import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";

      const workers = ${workers};
      if (isMainThread) {
        // gate[0]: set when every Worker is up. gate[1]: Workers that woke up.
        const gate = new Int32Array(new SharedArrayBuffer(8));
        const results = [];
        let ready = 0;
        let exited = 0;
        for (let index = 0; index < workers; index++) {
          const worker = new Worker(import.meta.filename, { workerData: { gate, index } });
          worker.on("message", message => {
            if (message !== "ready") results[index] = message;
            else if (++ready === workers) {
              Atomics.store(gate, 0, 1);
              Atomics.notify(gate, 0);
            }
          });
          worker.on("exit", () => {
            if (++exited === workers) console.log(JSON.stringify(results));
          });
        }
      } else {
        const { gate, index } = workerData;
        const name = "add" + index;
        const options = {
          source: join(import.meta.dirname, name + ".c"),
          symbols: { [name]: { args: ["int", "int"], returns: "int" } },
        };
        parentPort.postMessage("ready");
        Atomics.wait(gate, 0, 0);
        // The wake-ups arrive microseconds apart. Spin until the last one, so
        // that every Worker starts to compile together.
        Atomics.add(gate, 1, 1);
        while (Atomics.load(gate, 1) < workers);
        const sums = [];
        for (let i = 0; i < 2; i++) {
          const lib = cc(options);
          sums.push(lib.symbols[name](i, 100));
          lib.close();
        }
        parentPort.postMessage(sums);
      }
    `,
  };
  for (let index = 0; index < workers; index++) {
    files[`add${index}.c`] = `int add${index}(int a, int b) { return a + b + ${index}; }\n`;
  }
  const expected = JSON.stringify(Array.from({ length: workers }, (_, index) => [100 + index, 101 + index]));

  it("compiles every source correctly", async () => {
    using dir = tempDir("bun-ffi-cc-workers", files);
    await using proc = Bun.spawn({
      cmd: [bunExe(), "fixture.mjs"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout.trim()).toBe(expected);
    expect(exitCode).toBe(0);
  });
});

// The gate runs before any option is read or any C is compiled. Without the gate, the
// empty `symbols` object makes cc() fail with a plain validation error, which
// is the control for "cc() was not blocked".
describe.concurrent("disabling cc()", () => {
  // `report` receives one string: the error code, or the message for an
  // error without a code, or "no-error".
  const probeWith = (report: string) => /* js */ `
    const { cc } = require("bun:ffi");
    try {
      cc({ source: "does-not-exist.c", symbols: {} });
      ${report}("no-error");
    } catch (e) {
      ${report}(e.code ?? e.message);
    }
  `;
  const probe = probeWith("console.log");

  async function run(...args: string[]): Promise<[stdout: string, stderr: string, exitCode: number]> {
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...args],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    return await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  }

  it("cc() is allowed by default", async () => {
    const [stdout, stderr, exitCode] = await run("-e", probe);
    expect(stdout).toBe("Expected at least one exported symbol\n");
    expect(exitCode).toBe(0);
  });

  it("--no-ffi-cc makes cc() throw ERR_FFI_CC_DISABLED", async () => {
    const [stdout, stderr, exitCode] = await run("--no-ffi-cc", "-e", probe);
    expect(stdout).toBe("ERR_FFI_CC_DISABLED\n");
    expect(exitCode).toBe(0);
  });

  it("--no-addons makes cc() throw ERR_FFI_CC_DISABLED", async () => {
    const [stdout, stderr, exitCode] = await run("--no-addons", "-e", probe);
    expect(stdout).toBe("ERR_FFI_CC_DISABLED\n");
    expect(exitCode).toBe(0);
  });

  it("the error message names the disabled compiler", async () => {
    const [stdout, stderr, exitCode] = await run(
      "--no-ffi-cc",
      "-p",
      'require("bun:ffi").cc({ source: "does-not-exist.c", symbols: {} })',
    );
    expect(stdout).toBe("");
    expect(stderr).toContain("error: Cannot compile C code because the bun:ffi C compiler is disabled.");
    expect(stderr).toContain('code: "ERR_FFI_CC_DISABLED"');
    expect(exitCode).toBe(1);
  });

  it("BUN_OPTIONS=--no-ffi-cc makes cc() throw ERR_FFI_CC_DISABLED", async () => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", probe],
      env: { ...bunEnv, BUN_OPTIONS: "--no-ffi-cc" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout).toBe("ERR_FFI_CC_DISABLED\n");
    expect(exitCode).toBe(0);
  });

  // The Worker runs the probe and posts its one line back to the parent. A
  // worker that fails before it posts is reported on stdout instead of
  // hanging the process.
  const workerHost = (execArgv: string) => /* js */ `
    const { Worker } = require("node:worker_threads");
    const source = ${JSON.stringify(probeWith("require('node:worker_threads').parentPort.postMessage"))};
    const worker = new Worker(source, { eval: true, execArgv: ${execArgv} });
    let reported = false;
    worker.on("message", msg => {
      reported = true;
      console.log(msg);
      worker.terminate();
    });
    worker.on("error", e => {
      reported = true;
      console.log("worker error: " + (e.code ?? e.message));
      worker.terminate();
    });
    worker.on("exit", code => {
      if (!reported) console.log("worker exited with " + code + " before posting");
    });
  `;

  it("--no-ffi-cc stays in effect inside a Worker with an empty execArgv", async () => {
    const [stdout, stderr, exitCode] = await run("--no-ffi-cc", "-e", workerHost("[]"));
    expect(stdout).toBe("ERR_FFI_CC_DISABLED\n");
    expect(exitCode).toBe(0);
  });

  it("--no-addons stays in effect inside a Worker with an empty execArgv", async () => {
    const [stdout, stderr, exitCode] = await run("--no-addons", "-e", workerHost("[]"));
    expect(stdout).toBe("ERR_FFI_CC_DISABLED\n");
    expect(exitCode).toBe(0);
  });

  it("a Worker can disable cc() for itself with execArgv", async () => {
    const [stdout, stderr, exitCode] = await run("-e", workerHost('["--no-ffi-cc"]'));
    expect(stdout).toBe("ERR_FFI_CC_DISABLED\n");
    expect(exitCode).toBe(0);
  });

  it("a Worker cannot re-enable cc() that its parent disabled", async () => {
    const [stdout, stderr, exitCode] = await run("--no-ffi-cc", "-e", workerHost('["--smol"]'));
    expect(stdout).toBe("ERR_FFI_CC_DISABLED\n");
    expect(exitCode).toBe(0);
  });
});
