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
