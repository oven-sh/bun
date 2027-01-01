import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, compileFixture, isASAN, isDebug, isLinux, isMusl, isWindows, tempDir } from "harness";
import { join } from "node:path";

const cc = Bun.which("cc") || Bun.which("gcc") || Bun.which("clang");

const spawn = (...cmd: string[]) => spawnWith({}, ...cmd);

async function spawnWith(env: Record<string, string>, ...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, env: { ...bunEnv, ...env }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: stdout.trim(), stderr, exitCode };
}

const run = (source: string) => spawn(bunExe(), "--useJSThreads", "-e", source);
const prints = (stdout: string) => ({ stdout, stderr: "", exitCode: 0 });

describe.concurrent("Thread", () => {
  test("exists only with --useJSThreads", async () => {
    const source = `
      console.log(["Thread", "Lock", "Condition", "ThreadLocal", "ConcurrentAccessError"].filter(name => name in globalThis).length);
      try {
        console.log(Atomics.load({ key: "value" }, "key"));
      } catch (error) {
        console.log(error.name);
      }
    `;
    expect(await Promise.all([run(source), spawn(bunExe(), "-e", source)])).toEqual([
      prints("5\nvalue"),
      prints("0\nTypeError"),
    ]);
  });

  test("the value of a ThreadLocal cannot be replaced by another property", async () => {
    expect(
      await run(`
        const { prototype } = ThreadLocal, { configurable, get, set } = Object.getOwnPropertyDescriptor(prototype, "value");
        const local = new ThreadLocal();
        set.call(local, 1);
        console.log(configurable, get.call(local), Reflect.defineProperty(prototype, "value", { value: 2 }), Reflect.deleteProperty(prototype, "value"), local.value);
      `),
    ).toEqual(prints("false 1 false false 1"));
  });

  test("the rejection of its function is the joiner's to handle", async () => {
    expect(
      await run(`
        process.on("unhandledRejection", error => console.log("unhandled", error));
        const fail = async reason => { await Bun.sleep(0); throw reason; };
        await new Thread(fail, "asyncJoin").asyncJoin().catch(console.log);
        await new Thread(fail, "join").join().catch(console.log);
        new Thread(fail, "ignored").join();
      `),
    ).toEqual(prints("asyncJoin\njoin\nunhandled ignored"));
  });

  test.each([
    ["a property", "[0]"],
    ["a typed array", "new Int32Array(new SharedArrayBuffer(4))"],
  ])("Atomics.waitAsync on %s keeps it alive and settles on it", async (_, place) => {
    expect(
      await run(`
        const place = ${place}, progress = { isWaiting: false }, log = [];
        const thread = new Thread(async () => {
          log.push(await Atomics.waitAsync(place, 0, 0, 1).value);
          const { value } = Atomics.waitAsync(place, 0, 0, 1e9);
          Atomics.store(progress, "isWaiting", true);
          Atomics.notify(progress, "isWaiting");
          log.push(await value, Thread.current.id);
        });
        Atomics.wait(progress, "isWaiting", false);
        const woken = Atomics.notify(place, 0);
        thread.join();
        console.log(woken, log.join());
      `),
    ).toEqual(prints("1 timed-out,ok,1"));
  });

  test("Thread.current belongs to the realm that asks", async () => {
    expect(
      await run(`
        const { runInNewContext } = require("node:vm");
        const source = "(Thread.current instanceof Thread) + ':' + Thread.current.id";
        const realm = new ShadowRealm();
        console.log(runInNewContext(source), (0, eval)(source), new Thread(() => realm.evaluate(source)).join());
      `),
    ).toEqual(prints("true:0 true:0 true:1"));
  });

  test("does not cost a copy of the application", async () => {
    const { stdout, stderr, exitCode } = await run(`
      const application = [require("node:http"), Array.from({ length: 200_000 }, (_, id) => ({ id }))];
      const gate = { waiting: 0, isOpen: false };
      function park(count) {
        const total = gate.waiting + count;
        while (count--) {
          new Thread(() => {
            Atomics.add(gate, "waiting", application[1][1].id);
            Atomics.notify(gate, "waiting");
            Atomics.wait(gate, "isOpen", false);
          });
        }
        for (let waiting; (waiting = Atomics.load(gate, "waiting")) < total; ) Atomics.wait(gate, "waiting", waiting);
        return process.memoryUsage.rss();
      }
      const before = park(1);
      console.log((park(32) - before) / 32 / 2 ** 20);
      Atomics.store(gate, "isOpen", true);
      Atomics.notify(gate, "isOpen");
    `);
    expect(stderr).toBe("");
    expect(parseFloat(stdout)).toBeLessThan(isASAN || isDebug ? 8 : 2);
    expect(exitCode).toBe(0);
  });

  test("can use console and the globals, but not a host object of another thread", async () => {
    expect(
      await run(`
        using server = Bun.serve({ port: 0, fetch: () => new Response() });
        globalThis.greeting = "hello";
        new Thread(() => {
          console.log(greeting, new URL("http://a/b").pathname);
          try {
            server.reload({ fetch: () => new Response() });
          } catch (error) {
            console.log(error instanceof ConcurrentAccessError);
          }
        }).join();
      `),
    ).toEqual(prints("hello /b\ntrue"));
  });

  test.skipIf(isWindows)("join() throws if there was no file descriptor for its event loop", async () => {
    const source = `
      const { openSync, closeSync } = require("node:fs");
      const fds = [];
      try {
        for (;;) fds.push(openSync("/dev/null"));
      } catch {}
      const error = await new Thread(() => "started").asyncJoin().catch(error => error);
      fds.forEach(fd => closeSync(fd));
      console.log(String(error), "/", new Thread(() => "started").join());
    `;
    expect(
      await spawn("sh", "-c", 'ulimit -n 256 && exec "$@"', "sh", bunExe(), "--useJSThreads", "-e", source),
    ).toEqual(prints("RangeError: Thread could not be started / started"));
  });

  // A program cannot see that a native thread failed to start until it lets the Thread fail too. So these compute for a while.
  function runWithShortage(rest: string) {
    const source = `
      const { openSync, closeSync, readFileSync } = require("node:fs");
      const compute = time => { for (const end = performance.now() + time; performance.now() < end;); };
      const start = () => new Thread(() => "started").asyncJoin().catch(error => error.name);
      function useUpDescriptors() {
        const fds = [];
        try {
          for (;;) fds.push(openSync("/dev/null"));
        } catch (error) {
          if (error.code !== "EMFILE") throw error;
        }
        return () => fds.forEach(fd => closeSync(fd));
      }
      ${rest}
    `;
    const limited = ["sh", "-c", 'ulimit -n 256 && exec "$@"', "sh"];
    return spawnWith({ BUN_JSC_jsThreadCarriers: "8" }, ...limited, bunExe(), "--useJSThreads", "-e", source);
  }

  test.skipIf(isWindows)("starts if the file descriptors were freed before it was made", async () => {
    const source = `const free = useUpDescriptors(); start(); compute(50); free(); console.log(await start());`;
    expect(await runWithShortage(source)).toEqual(prints("started"));
  });

  test.skipIf(isWindows)("starts if a thread that serves has freed the file descriptors and made it", async () => {
    const source = `
      const state = { isMade: false };
      const parent = new Thread(async () => {
        using server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
        await new Promise(setImmediate);
        const free = useUpDescriptors();
        start();
        await Bun.sleep(20);
        free();
        const outcome = start();
        Atomics.store(state, "isMade", true);
        return await outcome;
      });
      for (const end = performance.now() + 20_000; !Atomics.load(state, "isMade") && performance.now() < end;);
      console.log(await parent.asyncJoin());
    `;
    expect(await runWithShortage(source)).toEqual(prints("started"));
  });

  test.skipIf(!isLinux)("leaves nothing behind for each try to start without file descriptors", async () => {
    const source = `
      const mappings = () => readFileSync("/proc/self/maps", "latin1").split("\\n").length;
      const before = mappings();
      const free = useUpDescriptors();
      const outcomes = Array.from({ length: 16 }, start);
      compute(250);
      for (let i = 0; i < 300; i++) outcomes.push(await start());
      console.log(...new Set(await Promise.all(outcomes)));
      free();
      console.log(Math.max(mappings() - before, 400), await start());
    `;
    expect(await runWithShortage(source)).toEqual(prints("RangeError\n400 started"));
  });

  // LD_PRELOAD cannot intercept the calls in a static executable, nor in one that has ASAN's interceptors.
  test.skipIf(!isLinux || isMusl || isASAN || !cc)(
    "starts when there is no memory for the attributes of its native thread",
    async () => {
      using dir = tempDir("thread-attributes", {
        "shim.c": /* c */ `
        #define _GNU_SOURCE
        #include <dlfcn.h>
        #include <errno.h>
        #include <pthread.h>
        #include <stdlib.h>
        #include <unistd.h>

        static pthread_t mainThread;
        static __thread pthread_attr_t* destroyed;

        __attribute__((constructor)) static void start(void) { mainThread = pthread_self(); }

        // As glibc does it: the bounds are there, but the attributes have been destroyed.
        int pthread_getattr_np(pthread_t thread, pthread_attr_t* attributes) {
          int result = ((int (*)(pthread_t, pthread_attr_t*))dlsym(RTLD_NEXT, "pthread_getattr_np"))(thread, attributes);
          if (pthread_equal(thread, mainThread)) return result;
          destroyed = attributes;
          return ENOMEM;
        }

        int pthread_attr_destroy(pthread_attr_t* attributes) {
          if (attributes == destroyed) {
            (void)!write(2, "destroyed twice\\n", 16);
            _exit(1);
          }
          return ((int (*)(pthread_attr_t*))dlsym(RTLD_NEXT, "pthread_attr_destroy"))(attributes);
        }

        int pthread_attr_init(pthread_attr_t* attributes) {
          if (attributes == destroyed) destroyed = NULL;
          return ((int (*)(pthread_attr_t*))dlsym(RTLD_NEXT, "pthread_attr_init"))(attributes);
        }
      `,
      });
      const shim = compileFixture(join(String(dir), "shim.c"), { flags: ["-ldl"] });
      const source = `
        const threads = Array.from({ length: 8 }, (_, id) => new Thread(() => id));
        console.log(threads.map(thread => thread.join()).join());
      `;
      const LD_PRELOAD = [shim, bunEnv.LD_PRELOAD].filter(Boolean).join(":");
      expect(await spawnWith({ LD_PRELOAD }, bunExe(), "--useJSThreads", "-e", source)).toEqual(
        prints("0,1,2,3,4,5,6,7"),
      );
    },
  );
});

test.concurrent.skipIf(!isLinux || !cc)("os.cpus() reports a read error as it does without threads", async () => {
  using dir = tempDir("thread-cpus", {
    "fail.c": /* c */ `
      #include <errno.h>
      #include <linux/filter.h>
      #include <linux/seccomp.h>
      #include <stddef.h>
      #include <sys/prctl.h>
      #include <sys/syscall.h>

      int failReads(int fd) {
        struct sock_filter filter[] = {
          BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, nr)),
          BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, SYS_read, 1, 0),
          BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, SYS_pread64, 0, 3),
          BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, args[0])),
          BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, fd, 0, 1),
          BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | EIO),
          BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW),
        };
        struct sock_fprog program = { sizeof(filter) / sizeof(*filter), filter };
        return prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) || prctl(PR_SET_SECCOMP, SECCOMP_MODE_FILTER, &program);
      }
    `,
  });
  const source = `
    const [fs, os] = [require("node:fs"), require("node:os")];
    const library = ${JSON.stringify(compileFixture(join(String(dir), "fail.c")))};
    const { failReads } = require("bun:ffi").dlopen(library, { failReads: { args: ["int"], returns: "int" } }).symbols;
    const nextDescriptor = fs.openSync("/dev/null");
    fs.closeSync(nextDescriptor);
    const status = failReads(nextDescriptor);
    const cpus = os.cpus();
    const details = ["model", "speed", "times"].map(key => { try { return cpus[0][key]; } catch (error) { return error.code; } });
    fs.openSync("/dev/null");
    console.log(status, ...details, typeof os.cpus()[0].times.idle);
  `;
  const expected = prints("0 ERR_SYSTEM_ERROR ERR_SYSTEM_ERROR ERR_SYSTEM_ERROR number");
  expect(await Promise.all([spawn(bunExe(), "-e", source), run(source)])).toEqual([expected, expected]);
});

describe.concurrent("Thread.restrict", () => {
  const prelude = `
    const util = require("node:util");
    class Point { x = 1; }
    const kinds = { object: () => ({ a: 1 }), instance: () => new Point(), array: () => [1, 2] };
    const operations = {
      inspect: value => Bun.inspect(value),
      utilInspect: value => util.inspect(value),
      structuredClone: value => JSON.stringify(structuredClone({ value })),
      deepEquals: (value, create) => Bun.deepEquals(value, create(), true),
      isDeepStrictEqual: (value, create) => util.isDeepStrictEqual(create(), value),
    };
    function check(isRight) {
      for (const [kind, create] of Object.entries(kinds))
        for (const [name, operation] of Object.entries(operations))
          if (!isRight(operation, create)) console.log(name, kind);
      console.log("done");
    }
  `;

  test("changes nothing for the owner", async () => {
    expect(
      await run(`${prelude}
        check((operation, create) => operation(Thread.restrict(create()), create) === operation(create(), create));
        console.log(require("node:child_process").execFileSync(process.execPath, Thread.restrict(["-p", "1 + 1"])).toString());
      `),
    ).toEqual(prints("done\n2"));
  });

  test("leaves an array an array for the owner", async () => {
    using dir = tempDir("thread-restricted-array", { "found.js": "", "one.c": "int one(void) { return 1; }" });
    const source = (wrap: string) => `
      const util = require("node:util");
      const fs = require("node:fs");
      const dir = ${JSON.stringify(String(dir))};
      const list = (...values) => ${wrap}(values);
      using server = Bun.serve({ port: 0, fetch: request => new Response(request.headers.get("x-list")) });
      let edit;
      require("node:diagnostics_channel").subscribe("undici:request:create", ({ request }) => edit(request));
      const send = async callback => ((edit = callback), (await fetch(server.url)).text());
      async function build(hook, messages) {
        const filter = hook === "onResolve" || hook === "onLoad" ? [{ filter: /found/ }] : [];
        const plugin = { name: "plugin", setup: builder => void builder[hook](...filter, () => messages) };
        const { success, logs } = await Bun.build({ entrypoints: [dir + "/found.js"], plugins: [plugin], throw: false });
        return ["built", hook, success, ...logs.map(log => log.level + ":" + log.message)].join(" ");
      }
      const uses = [
        ...["onStart", "onResolve", "onLoad", "onEnd"].flatMap(hook => [
          () => build(hook, { errors: list({ text: "e" }) }),
          () => build(hook, { warnings: list("w"), errors: false }),
          () => build(hook, { errors: new Proxy(list("e"), {}), warnings: new Proxy(list("w"), {}), contents: "" }),
        ]),
        () => util.styleText(list("red"), "x", { validateStream: false }),
        () => util.diff(list("a"), list("b")),
        () => util.inspect(Object.assign(new AggregateError([]), { stack: "", errors: list(1) })),
        () => new console.Console(process.stdout).table([{ a: list(1, 2, 3) }]),
        () => console.table([{ a: 1, b: 2 }], list("a")),
        () => import.meta.resolve("./found.js", { paths: list(dir + "/from.js") }),
        () => import.meta.resolveSync("./found.js", { paths: list(dir + "/from.js") }),
        () => require("node:assert").throws(() => process.emitWarning("x", list()), { code: "ERR_INVALID_ARG_TYPE" }),
        async () => [...(await new Bun.Archive({ a: "", b: "" }).files(list("a"))).keys()],
        () => {
          const { expect } = require("bun:test");
          expect({ a: list(1, 2) }).toMatchObject({ a: [expect.any(Number), 3] });
        },
        () => send(request => request.addHeader("x-list", list("a", "b"))),
        () => send(request => (request.headers = list("x-list", "c"))),
        () => fs.writevSync(fs.openSync(dir + "/written", "a"), list(Buffer.alloc(3))),
        // TinyCC's use of setjmp conflicts with ASAN.
        () => ${!isASAN} && require("bun:ffi").cc({ source: list(Bun.pathToFileURL(dir + "/one.c")), symbols: { one: { returns: "int" } } }).symbols.one(),
      ];
      for (const use of uses) await Promise.try(use).then(console.log, error => console.log("threw", error.message));
    `;
    const [plain, restricted] = await Promise.all([run(source("")), run(source("Thread.restrict"))]);
    expect(restricted).toEqual(prints(plain.stdout));
    expect(plain.stdout.match(/^threw .*/gm)).toEqual(["threw expect(received).toMatchObject(expected)"]);
    expect(plain.stdout.match(/(?<=^built ).*/gm)).toEqual(
      ["onStart", "onResolve", "onLoad", "onEnd"].flatMap(hook => [
        `${hook} false error:e`,
        `${hook} true warn:w`,
        `${hook} true`,
      ]),
    );
  });

  test.each(["onStart", "onResolve", "onLoad", "onEnd"])(
    "fails a build whose %s returns errors of another thread",
    async hook => {
      using dir = tempDir("thread-restricted-errors", { "entry.js": "" });
      expect(
        await run(`
        const errors = new Thread(() => Thread.restrict(["e"])).join();
        const filter = ${hook === "onResolve" || hook === "onLoad"} ? [{ filter: /entry/ }] : [];
        await Promise.try(Bun.build, {
          entrypoints: [${JSON.stringify(join(String(dir), "entry.js"))}],
          plugins: [{ name: "plugin", setup: builder => void builder.${hook}(...filter, () => ({ errors, contents: "" })) }],
        }).catch(error => console.log((error.errors?.[0] ?? error).message));
      `),
      ).toEqual(prints("Object is restricted to another thread"));
    },
  );

  test("keeps other threads from inspecting the errors of an AggregateError", async () => {
    expect(
      await run(`
        const error = new AggregateError([1]);
        Thread.restrict(error.errors);
        await new Thread(require("node:util").inspect, error).asyncJoin().catch(error => console.log(error.name));
      `),
    ).toEqual(prints("ConcurrentAccessError"));
  });

  test("keeps other threads out", async () => {
    expect(
      await run(`${prelude}
        check((operation, create) => {
          try {
            new Thread(operation, Thread.restrict(create()), create).join();
          } catch (error) {
            return error instanceof ConcurrentAccessError;
          }
        });
      `),
    ).toEqual(prints("done"));
  });
});
