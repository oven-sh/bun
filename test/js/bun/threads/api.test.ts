import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isWindows } from "harness";

async function spawn(...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, env: bunEnv, stderr: "pipe" });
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
