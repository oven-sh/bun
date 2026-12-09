import assert from "assert";
import { AsyncLocalStorage, AsyncResource } from "async_hooks";
import { bunEnv, bunExe, bunRun } from "harness";

test("enterWith at main-module scope does not drop a subsequent process.nextTick", async () => {
  const source = `const { AsyncLocalStorage } = require("async_hooks"); new AsyncLocalStorage().enterWith(1); process.nextTick(() => console.log("tick"));`;
  expect(await bunRun(["-e", source])).toSpawn("tick");
});

test("AsyncResource does not read process.domain when node:domain is not loaded", async () => {
  const source = `
    let calls = 0;
    Object.defineProperty(process, "domain", { get() { calls++; return null; }, configurable: true });
    const { AsyncResource } = require("async_hooks");
    new AsyncResource("a");
    new AsyncResource("b");
    process.domain; // observable read: proves the getter itself works
    console.log(JSON.stringify({ calls, hasOwn: Object.hasOwn(new AsyncResource("c"), "domain") }));`;
  expect(await bunRun(["-e", source])).toSpawn(`{"calls":1,"hasOwn":false}`);
});

test("node async_hooks.AsyncLocalStorage enable disable", async done => {
  const asyncLocalStorage = new AsyncLocalStorage<Map<string, any>>();

  asyncLocalStorage.run(new Map(), () => {
    asyncLocalStorage.getStore()!.set("foo", "bar");
    process.nextTick(() => {
      assert.strictEqual(asyncLocalStorage.getStore()!.get("foo"), "bar");
      process.nextTick(() => {
        assert.strictEqual(asyncLocalStorage.getStore(), undefined);
      });

      asyncLocalStorage.disable();
      assert.strictEqual(asyncLocalStorage.getStore(), undefined);

      // Calls to exit() should not mess with enabled status
      asyncLocalStorage.exit(() => {
        assert.strictEqual(asyncLocalStorage.getStore(), undefined);
      });
      assert.strictEqual(asyncLocalStorage.getStore(), undefined);

      process.nextTick(() => {
        assert.strictEqual(asyncLocalStorage.getStore(), undefined);
        asyncLocalStorage.run(new Map().set("bar", "foo"), () => {
          assert.strictEqual(asyncLocalStorage.getStore()!.get("bar"), "foo");
          done();
        });
      });
    });
  });
});

test("node async_hooks.AsyncLocalStorage enable disable multiple times", async () => {
  const asyncLocalStorage = new AsyncLocalStorage();

  asyncLocalStorage.enterWith("first value");
  expect(asyncLocalStorage.getStore()).toBe("first value");
  asyncLocalStorage.disable();
  expect(asyncLocalStorage.getStore()).toBe(undefined);

  asyncLocalStorage.enterWith("second value");
  expect(asyncLocalStorage.getStore()).toBe("second value");
  asyncLocalStorage.disable();
  expect(asyncLocalStorage.getStore()).toBe(undefined);

  const { promise, resolve, reject } = Promise.withResolvers();
  asyncLocalStorage.run("first run value", () => {
    try {
      expect(asyncLocalStorage.getStore()).toBe("first run value");
      asyncLocalStorage.disable();
      expect(asyncLocalStorage.getStore()).toBe(undefined);
      asyncLocalStorage.run("second run value", () => {
        try {
          expect(asyncLocalStorage.getStore()).toBe("second run value");
          asyncLocalStorage.disable();
          expect(asyncLocalStorage.getStore()).toBe(undefined);

          resolve(undefined);
        } catch (e) {
          reject(e);
        }
      });
    } catch (e) {
      reject(e);
    }
  });

  await promise;
});

test("AsyncResource.prototype.bind", () => {
  const localStorage = new AsyncLocalStorage<true>();
  let ar!: AsyncResource;
  localStorage.run(true, () => {
    ar = new AsyncResource("test");
  });
  expect(ar.bind(() => localStorage.getStore())()).toBe(true);
});

test("AsyncResource.bind", () => {
  const localStorage = new AsyncLocalStorage<true>();
  let fn!: () => true | undefined;
  localStorage.run(true, () => {
    fn = AsyncResource.bind(() => localStorage.getStore());
  });
  expect(fn()).toBe(true);
});

test.concurrent.each([
  ["before", `executionAsyncId();`, ""],
  ["during", "", `executionAsyncId();`],
  ["after", "", ""],
])("a vm timeout leaves the scope of an AsyncResource, ids asked for %s it", async (_, before, during) => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const { AsyncResource, executionAsyncId } = require("async_hooks");
       const [outer, inner] = [new AsyncResource("outer"), new AsyncResource("inner")];
       const run = () => inner.runInAsyncScope(() => { ${during} for (;;); });
       ${before}
       outer.runInAsyncScope(() => {
         try {
           require("vm").runInNewContext("run()", { run }, { timeout: 5 });
         } catch (error) {
           console.log(error.code, executionAsyncId() === outer.asyncId());
         }
       });
       console.log("done");`,
    ],
    env: bunEnv,
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(stdout).toBe("ERR_SCRIPT_EXECUTION_TIMEOUT true\ndone\n");
  expect(exitCode).toBe(0);
});

test("createHook() leaves the order of a socket's events as it is", async () => {
  const source = `
    const { createHook, executionAsyncId } = require("async_hooks");
    const { once } = require("events");
    const net = require("net");
    async function orderOfEnd(isInRequest) {
      const order = [];
      const socket = net.connect(server.address().port, "127.0.0.1").resume();
      await once(socket, "connect");
      socket.on("prefinish", () => order.push("prefinish", isInRequest()));
      socket.end(() => order.push("finish"));
      setImmediate(() => order.push("immediate"));
      await once(socket, "close");
      return order;
    }
    const server = net.createServer(socket => socket.resume()).listen(0, "127.0.0.1", async () => {
      console.log(...(await orderOfEnd(() => false)));
      const requests = new Set();
      createHook({ init: (id, type) => type === "SHUTDOWNWRAP" && requests.add(id) }).enable();
      console.log(...(await orderOfEnd(() => requests.has(executionAsyncId()))));
      server.close();
    });`;
  expect(await bunRun(["-e", source])).toSpawn("prefinish false finish immediate\nprefinish true finish immediate");
});
