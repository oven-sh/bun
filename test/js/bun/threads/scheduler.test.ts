import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  bunEnv,
  bunExe,
  compileFixture,
  isArm64,
  isASAN,
  isDebug,
  isLinux,
  isMusl,
  isWindows,
  libcPathForDlopen,
  tempDir,
} from "harness";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { dependsOnLoad } from "../../../../scripts/ci-retries";
import { isHardened, locksEnvironment } from "../../../aot/hardened";

const fixture = join(import.meta.dir, "scheduler-fixture.js");

const oneCarrier = {
  BUN_JSC_jsThreadCarriers: "1",
  BUN_JSC_jsThreadSpareCarriers: "0",
  BUN_JSC_jsThreadTimeSlice: "50",
};
const eightCarriers = { BUN_JSC_jsThreadCarriers: "8" };
const keptApart = { BUN_JSC_jsThreadCarriers: "2", BUN_JSC_jsThreadsKeptApart: "16" };
const moving = { BUN_JSC_useJSThreadMigration: "1", BUN_JSC_jsThreadsMoveAtEveryWait: "1" };

async function run(cmd: string[], env = {}, cwd?: string) {
  await using proc = Bun.spawn({ cmd, cwd, env: { ...bunEnv, BUN_UNDER_TEST: bunExe(), ...env }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

const cases = [
  "state of a Thread",
  "preemption",
  "many blocked Threads",
  "each Thread ends its own holds",
  "a bound function with many arguments blocks",
  "a getter waits under the lock of an emitter",
  "a child does not wait for its parent's timer",
  "an event loop lets a blocked Thread of its VM go on",
  "each Thread gets its own events",
  "a Thread clears the timer of another",
  "timers keep their order while other Threads clear and collect them",
  "a Thread collects the WebSocket server of another",
  "a request handler waits for the socket of another Thread",
  "a Thread does not write the HTTP/2 frames of another",
  "many Threads with timers",
  "readFileSync() waits for another Thread",
  "spawnSync() waits for another Thread",
  "WebAssembly spins until another Thread has run",
  ...(isWindows ? [] : ["process.setgid() returns", "process.setgid() returns on a Thread"]),
  "process.threadCpuUsage() counts what the main thread has used",
  "os.setPriority() changes that of the main thread",
  "a read that was given up stays so when the owner's join times out",
  "the timeout of node:vm ends only its own Thread's script",
  "a listener uses the WebAssembly memory of its Thread, which has ended",
  "each Thread hears of an abort and of its own garbage",
  "a wait below native code for a Thread of the same stack",
  "waits below native code for Threads whose frames have been copied",
  "a Lock has waiters below native code and others",
  "a Thread does not end before what it has started",
  "a getter takes a Lock",
  "a paused read goes on when its Thread has ended and later Threads are blocked",
  ...(isWindows ? [] : ["a paused pipe does not start one heir after another"]),
  "a rewrite goes on when its Thread has ended and later Threads are blocked",
  "a Thread has the rest of its turn to handle what another has rejected",
  "a rejection is reported while the other Threads are blocked",
  "a rejection is reported when its maker has ended and later Threads are blocked",
  "a blocked Thread has the rest of its turn to handle what the main thread has rejected",
  "a Thread with an event loop is the holder of its asyncHold()",
];

function testCases(command: () => string[], takesAnyOption = true) {
  const passesWith = (env: object) => async (name: string) =>
    expect(await run([...command(), name], env)).toEqual({ stdout: "ok\n", stderr: "", exitCode: 0 });

  // It fetches from a closed port, and would hang if a concurrent case took that and never answered.
  const testClosing = (env: object) => {
    const names = ["a Thread ends without the others, and closes only its own"];
    test.serial.each(names)("eight carriers: %s", passesWith({ ...eightCarriers, ...env }));
    test.serial.each(names)("one carrier: %s", passesWith({ ...oneCarrier, ...env }));
    test.serial.each(names)("kept apart: %s", passesWith({ ...keptApart, ...env }));
  };

  test.concurrent.each(cases)("eight carriers: %s", passesWith(eightCarriers));
  test.concurrent.each(cases)("one carrier: %s", passesWith(oneCarrier));
  test.concurrent.each(["the handlers in a chain of then() keep their captures when preempted"])(
    "%s",
    passesWith(oneCarrier),
  );
  const slowBesideOthers = "many Threads with timers";
  const fastBesideOthers = cases.filter(name => name !== slowBesideOthers);
  test.concurrent.each(fastBesideOthers)("kept apart: %s", passesWith(keptApart));
  test.concurrent.each([
    "state of a Thread",
    "preemption",
    "each Thread ends its own holds",
    "a bound function with many arguments blocks",
  ])("frames are copied at every switch: %s", passesWith({ ...oneCarrier, BUN_JSC_jsThreadStacksPerCarrier: "1" }));
  test.concurrent.each([
    "process.exit() while each Thread has something open",
    "process.exit() while each Thread has a subprocess with a timeout",
  ])("the VM is destroyed: %s", passesWith({ ...oneCarrier, BUN_DESTRUCT_VM_ON_EXIT: "1" }));
  // This is about RLIMIT_DATA of Linux. The same cases run on every system under "injected failures".
  test.concurrent.skipIf(isASAN || !isLinux).each([
    ["a getter takes a Lock", 8_000_000],
    ["waits below native code for Threads whose frames have been copied", 16_000_000],
    ["a getter takes a Lock until there is no room for another stack", 800_000],
  ])("with a limit on data: %s", async (name, spare) => {
    const limit = parseInt((await run([...command(), "mapped kilobytes"], oneCarrier)).stdout) + spare;
    const cmd = ["sh", "-c", `ulimit -d ${limit} && exec "$@"`, "sh", ...command(), name];
    expect(await run(cmd, oneCarrier)).toEqual({ stdout: "ok\n", stderr: "", exitCode: 0 });
  });
  test.concurrent.skipIf(process.platform !== "linux").each(["each stack ends in a guard"])(
    "%s",
    passesWith(oneCarrier),
  );
  test.concurrent.each(["a Thread spins until the one that it has woken has run"])(
    "one core: %s",
    passesWith({ WTF_numberOfProcessorCores: "1", BUN_JSC_jsThreadTimeSlice: "1000000000" }),
  );
  test.concurrent.skipIf(process.platform !== "linux").each(["native threads keep their affinity"])(
    "%s",
    passesWith(eightCarriers),
  );
  // Each Thread takes three, so they run out at each step in turn.
  test.concurrent.skipIf(isWindows).each([128, 129, 130])(
    "Threads listen until none of %d descriptors is left",
    async limit => {
      const cmd = ["sh", "-c", `ulimit -n ${limit} && exec "$@"`, "sh", ...command()];
      expect(await run([...cmd, "Threads listen until there is no descriptor left"], oneCarrier)).toEqual({
        stdout: "ok\n",
        stderr: "",
        exitCode: 0,
      });
    },
  );
  test.concurrent
    .skipIf(isWindows)
    .each(["a closed socket", "an unref'd listener", "a child that has exited", "a child that outlives its Thread"])(
    "Threads that have ended give their descriptors back: %s",
    async job => {
      const cmd = ["sh", "-c", 'ulimit -n 256 && exec "$@"', "sh", ...command()];
      expect(await run([...cmd, "Threads that have ended give their descriptors back", job], oneCarrier)).toEqual({
        stdout: "ok\n",
        stderr: "",
        exitCode: 0,
      });
    },
  );
  test.concurrent.each(["the main thread stays where it is"])("%s", passesWith(eightCarriers));
  // With one core, no Thread starts beside one that spins until it is overdue.
  describe.if(availableParallelism() > 1)("two carriers", () => {
    const names = ["a Thread starts when a server has one carrier and a blocked Thread the other"];
    // With this time slice no Thread is overdue, which would add the third carrier too early.
    const twoCarriers = { BUN_JSC_jsThreadCarriers: "2", BUN_JSC_jsThreadTimeSlice: "1000000" };
    test.concurrent.each(names)("%s", passesWith(twoCarriers));
  });

  describe.if(takesAnyOption)("injected failures", () => {
    test.concurrent.each([
      ["a getter takes a Lock", "1300"],
      ["waits below native code for Threads whose frames have been copied", "2600"],
      ["a getter takes a Lock until there is no room for another stack", "110"],
    ])("with a limit on stacks: %s", (name, limit) =>
      passesWith({ ...oneCarrier, BUN_JSC_jsThreadStacksUnderLimit: limit })(name),
    );
    // A child would need a stack of its own if its parent were preempted in front of join().
    test.concurrent.each([
      "a new Thread fails, and the others go on",
      "the next turn of a Thread waits for one",
      "a child runs its event loop on its joiner's",
    ])(
      "no memory for a stack: %s",
      passesWith({ ...oneCarrier, BUN_JSC_jsThreadTimeSlice: "60000000", BUN_JSC_jsThreadStacksBeforeFailure: "6" }),
    );
  });

  describe.if(takesAnyOption)("moving at every wait", () => {
    test.concurrent.each(cases)("eight carriers: %s", passesWith({ ...eightCarriers, ...moving }));
    test.concurrent.each(cases)("one carrier: %s", passesWith({ ...oneCarrier, ...moving }));
    test.concurrent.each(fastBesideOthers)("kept apart: %s", passesWith({ ...keptApart, ...moving }));
    test.serial.each([slowBesideOthers])("kept apart: %s", passesWith({ ...keptApart, ...moving }));
    testClosing(moving);
  });

  // With assertions, its 5000 Threads can take longer than the default timeout beside the other cases.
  test.serial.each([slowBesideOthers])("kept apart: %s", passesWith(keptApart));
  testClosing({});
}

describe("bun --useJSThreads", () => testCases(() => [bunExe(), "--useJSThreads", fixture]));

test.concurrent("a Thread runs the immediate of a close listener although tasks come while it ends", async () => {
  const cmd = [bunExe(), "--useJSThreads", join(import.meta.dir, "scheduler-ending-fixture.js")];
  expect(await run(cmd, oneCarrier)).toEqual({ stdout: "ok\n", stderr: "", exitCode: 0 });
});

test.concurrent("a stray QUIC packet does not make a Thread handle the events of another", async () => {
  const cmd = [bunExe(), "--no-warnings", "--useJSThreads", join(import.meta.dir, "scheduler-quic-fixture.js")];
  expect(await run(cmd, oneCarrier)).toEqual({ stdout: "closed while blocked: false\n", stderr: "", exitCode: 0 });
});

describe.concurrent("what the host keeps for a Thread stays its own on a shared carrier", () => {
  const prelude = `
    import { expect } from "bun:test";
    const state = { step: 0 };
    const go = step => (Atomics.store(state, "step", step), Atomics.notify(state, "step"));
    function until(step) {
      for (let now; (now = Atomics.load(state, "step")) < step; ) Atomics.wait(state, "step", now);
    }
    const all = (...functions) => Promise.all(functions.map(run => new Thread(run).asyncJoin()));
    // Each gets a function to call below native code. The first to call it is also the first to return from it.
    const overlap = (first, second = first) => all(
      () => { try { return first(() => (go(1), until(2))); } finally { go(3); } },
      () => (until(1), second(() => (go(2), until(3)))),
    );
    function serveOnThread(options) {
      const server = { url: "" };
      all(() => (Atomics.store(server, "url", Bun.serve({ port: 0, ...options }).url.href), Atomics.notify(server, "url")));
      Atomics.wait(server, "url", "");
      return server.url;
    }
    async function poll(isDone) {
      for (const deadline = Date.now() + 4000; !isDone() && Date.now() < deadline; ) await Bun.sleep(1);
    }
    const callsWhenPrinted = (message, call) =>
      Object.assign(new Error(message), { map: new (class extends Map { get size() { const once = call; call = null; once?.(); return 0; } })() });
  `;

  async function runScript(script: string, { flags = [] as string[], env = {} } = {}) {
    using dir = tempDir("threads-shared-carrier", { "main.mjs": prelude + script });
    const cmd = [bunExe(), "--no-warnings", "--useJSThreads", ...flags, join(String(dir), "main.mjs")];
    return await run(cmd, { ...oneCarrier, ...env }, String(dir));
  }
  const prints = (stdout: string) => ({ stdout, stderr: "", exitCode: 0 });

  test("the event loop, after a wait in setImmediate()", async () => {
    const result = await runScript(`
      const urls = [];
      function serve() {
        const owner = Thread.current;
        urls.push(Bun.serve({ port: 0, fetch: () => new Response(String(Thread.current === owner)) }).url.href);
      }
      all(
        () => void setImmediate(() => (go(1), until(2), serve(), go(3))),
        () => (until(1), serve(), go(2), until(4)),
      );
      until(3);
      // The first server cannot answer yet, because its Thread is blocked.
      const answers = urls.map(url => fetch(url).then(response => response.text()));
      await Promise.race(answers);
      go(4);
      console.log(await answers[0], await answers[1]);
      process.exit();`);
    expect(result).toEqual(prints("true true\n"));
  });

  test("the event loop of a QUIC endpoint that has no socket", async () => {
    const result = await runScript(`
      import { QuicEndpoint } from "node:quic";
      const close = () => new QuicEndpoint().close().then(() => "closed");
      console.log(...(await all(close)), ...(await all(close, close)));`);
    expect(result).toEqual(prints("closed closed closed\n"));
  });

  test.each([
    ["during", `all(() => expect(() => (go(1), until(2))).not.toThrow()); until(1);`],
    ["after", `await overlap(wait => expect(wait).not.toThrow());`],
  ])("an uncaught exception %s the toThrow() of others", async (_, others) => {
    const result = await runScript(`
      ${others}
      await all(() => void setTimeout(() => { throw new Error("not " + "caught"); }));
      console.log("still running");
      process.exit(0);`);
    expect(result).toEqual({ stdout: "", stderr: expect.stringContaining("error: not caught"), exitCode: 1 });
  });

  test("the rejections that toThrow() holds back", async () => {
    const result = await runScript(`
      const reported = [];
      process.on("unhandledRejection", reason => reported.push(reason));
      const [first, second] = ["first", "second"].map((name, index) => all(() => {
        until(index);
        Promise.reject(name);
        const late = Promise.reject("handled");
        expect(() => (go(index + 1), until(index + 2))).not.toThrow();
        late.catch(() => {});
      }));
      await first;
      await all(() => Bun.gc(true));
      go(3);
      await second;
      Bun.gc(true);
      process.on("exit", () => console.log(reported.sort().join()));`);
    expect(result).toEqual(prints("first,second\n"));
  });

  test("the matcher that is running", async () => {
    const result = await runScript(`
      expect.extend({ toBeLater: () => Bun.sleep(1).then(() => ({ pass: true })) });
      await overlap(
        wait => expect({ get x() { return wait(); } }).toEqual({ x: undefined }),
        wait => expect({ get x() { wait?.(); wait = null; return 1; }, y: 1 }).toEqual({ x: 1, y: expect.toBeLater() }),
      );
      console.log("passed");`);
    expect(result).toEqual(prints("passed\n"));
  });

  test("the errors on the page of a development server", async () => {
    const { stdout, exitCode } = await runScript(`
      const serve = (development, error) => serveOnThread({ development, fetch() { throw error; } });
      const names = [1, 2].map(n => "failure-" + n);
      const development = serve(true, callsWhenPrinted(names[0], () => (go(1), until(2))));
      const production = serve(false, new Error(names[1]));
      const response = fetch(development);
      await all(() => until(1));
      await fetch(production);
      go(2);
      const page = await (await response).text();
      console.log(names.filter(name => page.includes(name)).join());
      process.exit();`);
    expect({ stdout, exitCode }).toEqual({ stdout: "failure-1\n", exitCode: 0 });
  });

  test("whether an error is being printed", async () => {
    const result = await runScript(`
      const error = Object.assign(new Error("outer"), { inner: new Error("inner") });
      const [before] = await all(() => Bun.inspect(error));
      await overlap(wait => Bun.inspect(callsWhenPrinted("other", wait)));
      const [after] = await all(() => Bun.inspect(error));
      console.log(before === after);`);
    expect(result).toEqual(prints("true\n"));
  });

  test("the text of an error that is being reported", async () => {
    const { stderr, exitCode } = await runScript(`
      const serve = error => serveOnThread({ development: false, fetch() { throw error; } });
      const slow = serve(Object.assign(callsWhenPrinted("mark-" + 1, () => (go(1), until(2))), { last: "mark-" + 2 }));
      const quick = serve(new Error("mark-" + 3));
      const response = fetch(slow);
      await all(() => until(1));
      await fetch(quick);
      go(2);
      await response;
      process.exit();`);
    expect({ marks: stderr.match(/mark-\d/g), exitCode }).toEqual({
      marks: ["mark-3", "mark-1", "mark-2"],
      exitCode: 0,
    });
  });

  test("the observers of the Thread that is the first to use `performance`", async () => {
    const result = await runScript(`
      for (const name of ["first", "second"]) await all(async () => {
        const seen = [];
        new PerformanceObserver(list => seen.push(...list.getEntries())).observe({ type: "mark", buffered: true });
        performance.mark(name);
        await poll(() => seen.length);
        console.log(seen.map(entry => entry.name).join());
      });`);
    expect(result).toEqual(prints("first\nsecond\n"));
  });

  test("the listeners of the Thread that is the first to use `performance`", async () => {
    const result = await runScript(`
      import { getEventListeners, listenerCount } from "node:events";
      console.log(...(await all(() => {
        performance.addEventListener("x", () => {});
        return getEventListeners(performance, "x").length + " " + listenerCount(performance, "x");
      })));`);
    expect(result).toEqual(prints("1 1\n"));
  });

  test("the wait of a spawnSync() without pipes", async () => {
    const result = await runScript(`
      const url = serveOnThread({ fetch: () => new Response("7") });
      const child = "process.exit(+(await (await fetch(process.argv[1])).text()))";
      console.log(...(await all(() => Bun.spawnSync([process.execPath, "-e", child, url], { stdio: ["ignore", "ignore", "ignore"] }).exitCode)));
      process.exit();`);
    expect(result).toEqual(prints("7\n"));
  });

  test.skipIf(isWindows).each(["ignore", "pipe"])("spawnSync() does not spin once terminated: %s", async stdout => {
    const script = `
      import fs from "node:fs";
      import { Worker, isMainThread } from "node:worker_threads";
      const flags = ["a", "b"].map(name => import.meta.dir + "/" + name);
      if (isMainThread) {
        const worker = new Worker(import.meta.path);
        await poll(() => flags.every(flag => fs.existsSync(flag) && fs.statSync(flag).size));
        const children = flags.map(flag => parseInt(fs.readFileSync(flag, "utf8")));
        const ended = worker.terminate();
        let isIdle = false;
        for (let tries = 0; tries < 20 && !isIdle; tries++) {
          const before = process.cpuUsage();
          await Bun.sleep(100);
          const { user, system } = process.cpuUsage(before);
          isIdle = user + system < 25_000;
        }
        for (const pid of children) process.kill(pid);
        await ended;
        console.log(isIdle);
      } else all(...flags.map((flag, index) => () => {
        until(index), go(index + 1), until(2);
        Bun.spawnSync(["sh", "-c", 'echo $$ > "$0"; exec sleep 20', flag], { stdio: ["ignore", "${stdout}", "ignore"] });
      }));`;
    expect(await runScript(script, { env: { BUN_JSC_jsThreadTimeSlice: "10000" } })).toEqual(prints("true\n"));
  });

  test.skipIf(isWindows).each(["bytes", "bytes.toString()"])("the wait of Bun.write(pipe, %s)", async data => {
    const result = await runScript(`
      import fs from "node:fs";
      const path = import.meta.dir + "/pipe";
      Bun.spawnSync(["mkfifo", path]);
      const fd = fs.openSync(path, "r+"), bytes = Buffer.alloc(200_000, "x");
      console.log(...(await all(
        () => (until(1), Bun.write(Bun.file(fd), ${data})),
        () => {
          go(1);
          let total = 0;
          while (total < bytes.length) total += fs.readSync(fd, Buffer.alloc(10_000));
          return total;
        },
      )));`);
    expect(result).toEqual(prints("200000 200000\n"));
  });

  test.each([
    ["it ends by itself", "server.stop(true)", {}],
    ["process.exit()", "process.exit()", {}],
    ["the waiter thread", "server.stop(true)", { BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: isLinux ? "1" : undefined }],
  ])("the IPC channel of an unref'd child outlives its Thread: %s", async (_, end, env) => {
    const script = `
      const ended = Promise.withResolvers();
      const server = Bun.serve({ port: 0, fetch: () => ended.promise.then(() => new Response()) });
      const child = 'process.on("message", () => {}); process.send("started"); await fetch(process.argv[1]); process.send("connected");';
      const outcomes = [null, null, null];
      await all(...outcomes.map((_, index) => async () => {
        const started = Promise.withResolvers();
        until(index);
        const subprocess = Bun.spawn([process.execPath, "-e", child, server.url.href], {
          stdio: ["ignore", "ignore", "ignore"],
          // Only its Thread or the heir of that can use it.
          ipc: message => (message === "started" ? started.resolve() : (subprocess.unref(), (outcomes[index] ??= message))),
          onDisconnect: () => started.reject(new Error((outcomes[index] ??= "disconnected"))),
        });
        go(index + 1);
        await started.promise;
        until(outcomes.length);
        subprocess.unref();
      }));
      ended.resolve();
      await poll(() => !outcomes.includes(null));
      console.log(...outcomes);
      ${end};`;
    const result = await runScript(script, { env: { BUN_DESTRUCT_VM_ON_EXIT: "1", ...env } });
    expect(result).toEqual(prints("connected connected connected\n"));
  });

  test.skipIf(!isLinux).each([
    ["a stream as stdin", `{ stdin: new ReadableStream({ start: controller => controller.enqueue("a") }) }`, 4],
    ["a pipe as stdin", `{ stdin: "pipe" }`, 4],
    ["a terminal", `{ terminal: { exit: terminal => use(terminal) } }`, 8],
  ])("the waiter thread tells the heir of a Thread that a child with %s has exited", async (_, options, count) => {
    const script = `
      const outcomes = [], children = [];
      function use(owned) {
        try { owned.unref(); outcomes.push("used"); } catch (error) { outcomes.push(error.name); }
      }
      for (let i = 0; i < 4; i++) {
        children.push(await new Thread(() => {
          const child = Bun.spawn(["sleep", "100"], { stdout: "ignore", stderr: "ignore", onExit: use, ...${options} });
          // Its exit goes to a loop of its own.
          Bun.spawnSync(["echo"]);
          child.unref();
          child.terminal?.unref();
          return { child, pid: child.pid };
        }).asyncJoin());
      }
      for (const { pid } of children) process.kill(pid);
      await poll(() => outcomes.length === ${count} || outcomes.some(outcome => outcome !== "used"));
      console.log(...new Set(outcomes), outcomes.length, children.length);`;
    const env = { BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1", BUN_GARBAGE_COLLECTOR_LEVEL: "0" };
    expect(await runScript(script, { env })).toEqual(prints(`used ${count} 4\n`));
  });

  test.skipIf(isWindows)("--isolate does not wait for an heir that is due while it terminates Threads", async () => {
    using dir = tempDir("threads-isolated-heirs", {
      "a.test.js": `${prelude}
        import { test } from "bun:test";
        test("leaves children behind", async () => {
          const stdio = ["ignore", "ignore", "ignore"], count = 16;
          // The children exit while the termination waits for this one. No result depends on that.
          new Thread(() => (until(count), Bun.spawnSync(["sleep", "0.2"], { stdio })));
          await Promise.all(Array.from({ length: count }, (_, index) => new Thread(() => {
            until(index);
            const onExit = () => void (state.hasEnded && setInterval(() => {}, 1000));
            Bun.spawn(["sleep", String(0.1 + index / 1500)], { stdio, onExit }).unref();
            go(index + 1);
            until(count);
          }).asyncJoin()));
          state.hasEnded = true;
        });`,
      "b.test.js": `require("bun:test").test("runs", () => {});`,
    });
    const cmd = [bunExe(), "test", `--cwd=${dir}`, "--useJSThreads", "--isolate", "./a.test.js", "./b.test.js"];
    const runs = Array.from({ length: 8 }, () => run(cmd, { BUN_JSC_jsThreadCarriers: "20" }));
    for (const result of await Promise.all(runs)) {
      expect(result).toMatchObject({ stderr: expect.stringContaining(" 2 pass\n 0 fail"), exitCode: 0 });
    }
  });

  const repeatedOnLinux = test.skipIf(!isLinux).each(isDebug || isASAN ? [1] : [1, 2, 3, 4, 5]);
  repeatedOnLinux("--isolate loses no heir on a carrier that goes idle while it terminates others (%d)", async () => {
    const carriers = 128;
    const header = `${prelude}
      import { test } from "bun:test";
      const leaveChild = onExit => new Thread(() => {
        const child = Bun.spawn(["sleep", "100"], { stdio: ["ignore", "ignore", "ignore"], onExit });
        child.unref();
        return child.pid;
      }).asyncJoin();`;
    using dir = tempDir("threads-isolated-spared", {
      "a.test.js": `${header}
        // The termination goes through these carriers first.
        for (let step = 1; step < ${carriers}; step++) {
          new Thread(() => (go(step), Atomics.wait({ never: 0 }, "never", 0)));
          until(step);
        }
        test("ends with one heir behind another", async () => {
          // Some heirs are still to start when the termination does. No result depends on that.
          function onExit() {
            go(${carriers});
            for (const end = performance.now() + 0.2; performance.now() < end; );
          }
          const pids = [];
          for (let i = 0; i < 8; i++) pids.push(await leaveChild(onExit));
          // Keeps the last carrier until they have been reaped.
          new Thread(() => {
            for (const pid of pids) process.kill(pid);
            for (const pid of pids) try { for (;;) process.kill(pid, 0); } catch {}
          });
          until(${carriers});
        });`,
      "b.test.js": `${header}
        test("hears of its own child", async () => {
          process.kill(await leaveChild(() => go(1)));
          await poll(() => state.step);
          expect(state.step).toBe(1);
        });`,
    });
    const cmd = [bunExe(), "test", `--cwd=${dir}`, "--useJSThreads", "--isolate", "./a.test.js", "./b.test.js"];
    const env = {
      BUN_JSC_jsThreadCarriers: String(carriers),
      BUN_JSC_jsThreadTimeSlice: "1000000000",
      BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1",
      BUN_GARBAGE_COLLECTOR_LEVEL: "0",
    };
    expect(await run(cmd, env)).toMatchObject({ stderr: expect.stringContaining(" 2 pass\n 0 fail"), exitCode: 0 });
  });

  test("--isolate does not wait for a late task on a carrier that was idle when the file ended", async () => {
    const file = `
      require("bun:test").test("leaves a task for a Thread that has ended, and a Thread that has not started", async () => {
        const { promise, resolve } = Promise.withResolvers();
        new Thread(() => {
          const rewriter = new HTMLRewriter()
            .on("a", { async element() { await promise; } })
            .on("b", { element() { setInterval(() => {}, 500); } });
          rewriter.transform(new Response("<a></a><b></b>")).text().catch(() => {});
        }).join();
        // Its carrier goes idle. No result depends on that.
        await Bun.sleep(5);
        resolve();
        // Until the rewriter has sent its task.
        for (let i = 0; i < 3; i++) await 0;
        new Thread(() => {});
      });`;
    const count = isDebug || isASAN ? 4 : 24;
    const files = Array.from({ length: count }, (_, index) => [index + ".test.js", file]);
    using dir = tempDir("threads-isolated-late", Object.fromEntries(files));
    const cmd = [bunExe(), "test", `--cwd=${dir}`, "--useJSThreads", "--isolate"];
    for (const result of await Promise.all(Array.from({ length: 4 }, () => run(cmd)))) {
      expect(result).toMatchObject({ stderr: expect.stringContaining(` ${count} pass\n 0 fail`), exitCode: 0 });
    }
  });

  test.skipIf(isWindows)("--isolate keeps an heir from calling into a file that has finished", async () => {
    const header = `${prelude}
      import { test } from "bun:test";
      import fs from "node:fs";
      const path = import.meta.dir + "/pid", stdio = ["ignore", "ignore", "ignore"];`;
    using dir = tempDir("threads-isolated-exit", {
      "a.test.js": `${header}
        test("leaves a child behind", () => new Thread(() => {
          const child = Bun.spawn(["sleep", "100"], { stdio, onExit: () => fs.writeFileSync(path, "called") });
          fs.writeFileSync(path, String(child.pid));
          child.unref();
        }).asyncJoin());`,
      "b.test.js": `${header}
        test("does not hear of it", async () => {
          const pid = fs.readFileSync(path, "utf8");
          const isReaped = () => { try { return !process.kill(+pid, 0); } catch { return true; } };
          process.kill(+pid);
          await poll(isReaped);
          // Behind the heir, on the same carrier.
          await new Thread(() => new Promise(onExit => Bun.spawn(["true"], { stdio, onExit: () => onExit() }))).asyncJoin();
          expect([isReaped(), fs.readFileSync(path, "utf8")]).toEqual([true, pid]);
        });`,
    });
    const cmd = [bunExe(), "test", `--cwd=${dir}`, "--useJSThreads", "--isolate", "./a.test.js", "./b.test.js"];
    expect(await run(cmd, oneCarrier)).toMatchObject({
      stderr: expect.stringContaining(" 2 pass\n 0 fail"),
      exitCode: 0,
    });
  });

  test.skipIf(isWindows)(
    "--isolate can start Threads after a file that ended while carriers were being added",
    async () => {
      const file = (index: number) => `
      require("bun:test").test("starts them", async () => {
        Array.from({ length: 4 }, () => new Thread(() => {})).forEach(thread => thread.join());
        for (let i = 0; i < 32; i++) new Thread(() => void Bun.spawn(["true"]));
        // Each ends at another point.
        await Bun.sleep(${index % 8});
      });`;
      const files = Array.from({ length: 24 }, (_, index) => [index + ".test.js", file(index)]);
      using dir = tempDir("threads-isolated-growth", Object.fromEntries(files));
      const cmd = [bunExe(), "test", `--cwd=${dir}`, "--useJSThreads", "--isolate"];
      const runs = Array.from({ length: isDebug || isASAN ? 1 : 8 }, () =>
        run(cmd, { BUN_JSC_jsThreadCarriers: "32" }),
      );
      for (const result of await Promise.all(runs)) {
        expect(result).toMatchObject({ stderr: expect.stringContaining(" 24 pass\n 0 fail"), exitCode: 0 });
      }
    },
    60_000,
  );

  test("--isolate gives a carrier the node:quic callbacks of each file", async () => {
    const file = `
      import { test } from "bun:test";
      import { QuicEndpoint } from "node:quic";
      test("closes an endpoint", () => new Thread(() => new QuicEndpoint().close()).asyncJoin());`;
    using dir = tempDir("threads-isolated-quic", { "a.test.js": file, "b.test.js": file });
    const cmd = [bunExe(), "test", `--cwd=${dir}`, "--useJSThreads", "--isolate"];
    expect(await run(cmd, oneCarrier)).toMatchObject({
      stderr: expect.stringContaining(" 2 pass\n 0 fail"),
      exitCode: 0,
    });
  });

  test.skipIf(isWindows)("the IPC channel of a child is closed when --isolate terminates its Thread", async () => {
    const header = `${prelude}
      import { test } from "bun:test";
      import fs from "node:fs";
      const flags = ["a", "b", "c"].map(name => import.meta.dir + "/" + name);`;
    using dir = tempDir("threads-shared-carrier", {
      "child.js": `
        process.on("SIGTERM", () => {}).on("message", () => {});
        process.on("disconnect", () => require("fs").writeFileSync(process.argv[2], "")).send("started");`,
      "a.test.js": `${header}
        test("starts them", async () => {
          for (const flag of flags) new Thread(() => void Bun.spawn([process.execPath, import.meta.dir + "/child.js", flag], {
            stdio: ["ignore", "ignore", "ignore"],
            ipc: () => Atomics.add(state, "step", 1),
          }));
          await poll(() => state.step === flags.length);
          expect(state.step).toBe(flags.length);
        });`,
      "b.test.js": `${header}
        test("finds them disconnected", async () => {
          await poll(() => flags.every(fs.existsSync));
          expect(flags.map(fs.existsSync)).toEqual([true, true, true]);
        });`,
    });
    const cmd = [bunExe(), "test", `--cwd=${dir}`, "--useJSThreads", "--isolate", "./a.test.js", "./b.test.js"];
    expect(await run(cmd, oneCarrier)).toMatchObject({
      stderr: expect.stringContaining(" 2 pass\n 0 fail"),
      exitCode: 0,
    });
  });

  test.skipIf(isWindows)("short and long Bun.write() calls compete for the room in a pipe", async () => {
    const result = await runScript(`
      import { openSync, readSync } from "node:fs";
      Bun.spawnSync(["mkfifo", import.meta.dir + "/fifo"]);
      const fd = openSync(import.meta.dir + "/fifo", "r+"), total = 20_000_000;
      const write = (step, bytes) => () => {
        until(step), go(step + 1), until(3);
        for (let sent = 0; sent < total / 2; sent += bytes.length) Bun.write(Bun.file(fd), bytes);
      };
      await all(write(0, Buffer.alloc(200_000)), write(1, Buffer.alloc(4000)), () => {
        until(2), go(3);
        for (let read = 0, page = Buffer.alloc(65536); read < total; ) read += readSync(fd, page);
      });
      console.log("done");`);
    expect(result).toEqual(prints("done\n"));
  });

  test.skipIf(!isLinux)("a short Bun.write() to a socket with room keeps the carrier", async () => {
    const script = `
      let turns = 0;
      function keepsCarrier() {
        const before = turns;
        for (let i = 0; i < 5; i++) Bun.write(Bun.stderr, "x");
        return turns === before;
      }
      await all(() => {
        // Started from here, so that neither has to be preempted.
        new Thread(async () => { for (go(1); state.step < 2; turns++) await new Promise(setImmediate); });
        until(1);
        // The helper that writes can be late.
        console.log(Array(10).fill().some(keepsCarrier));
        go(2);
      });`;
    const { stdout, exitCode } = await runScript(script, { env: { BUN_JSC_jsThreadTimeSlice: "60000000" } });
    expect({ stdout, exitCode }).toEqual({ stdout: "true\n", exitCode: 0 });
  });

  test.skipIf(isWindows)("a child waits for another Thread to open the FIFO that is its stdin", async () => {
    const script = `
      import { writeFileSync } from "node:fs";
      const path = import.meta.dir + "/fifo";
      expect(Bun.spawnSync(["mkfifo", path]).exitCode).toBe(0);
      const [, exitCode] = await all(
        () => (go(1), until(2), writeFileSync(path, "a\\n")),
        () => (until(1), go(2), Bun.spawn(["head", "-n", "1"], { stdin: Bun.file(path), stdout: "inherit" }).exited),
      );
      console.log(exitCode);`;
    // The writer only runs when the spawn lets it.
    expect(await runScript(script, { env: { BUN_JSC_jsThreadTimeSlice: "10000000" } })).toEqual(prints("a\n0\n"));
  });

  test("a timeout of node:vm that has to wait for a built-in to be made", async () => {
    const result = await runScript(`
      import { Readable } from "node:stream";
      import vm from "node:vm";
      const { on } = Readable.prototype;
      // Termination is deferred here, so nothing shows when the time is up.
      Readable.prototype.on = function (...args) {
        // If the timer is late, the first switch reads the clock and the second finds the time up.
        if (Atomics.wait(state, "step", 0, 100) === "timed-out") go(1), until(2), go(3), until(4), console.log("waited");
        return on.apply(this, args);
      };
      function run() {
        let didRead = false;
        const context = vm.createContext({ read: () => (didRead = !!process.stdin) });
        // The time can be up before read() is called.
        for (let tries = 0; tries < 40; tries++) {
          try { vm.runInContext("read(); for (;;);", context, { timeout: 50 }); }
          catch ({ code }) { if (state.step || didRead || code !== "ERR_SCRIPT_EXECUTION_TIMEOUT") return go(5), code; }
        }
        return go(5), "never read";
      }
      const answer = step => (until(step), state.step === step && go(step + 1));
      console.log(...(await all(run, () => (answer(1), answer(3), "unharmed"))));`);
    expect(result).toEqual(prints("waited\nERR_SCRIPT_EXECUTION_TIMEOUT unharmed\n"));
  });

  test("a frozen property stays while another Thread waits in mockRestore()", async () => {
    const script = `
      import { spyOn } from "bun:test";
      let isRestored = false;
      const results = all(
        () => { until(1); const spy = spyOn(Bun, "main", "get"); go(2), spy.mockRestore(); return (isRestored = true); },
        () => (until(2), [isRestored, Reflect.deleteProperty(Object.freeze({ x: 1 }), "x"), go(3)].slice(0, 2)),
      );
      // mockRestore() creates every property of Bun, so it waits for Bun.sql, the next one that calls Symbol().
      Bun.$;
      const original = Symbol;
      Symbol = new Proxy(Symbol, { apply: (_, __, [name]) => ((Symbol = original), go(1), until(3), Symbol(name)) });
      ({ ...Bun });
      console.log((await results).join());`;
    expect(await runScript(script, { env: { BUN_JSC_jsThreadTimeSlice: "10000000" } })).toEqual(
      prints("true,false,false\n"),
    );
  });

  test("native code calls script while another Thread waits in a lookup that may not run any", async () => {
    const script = `
      const error = new Error();
      Error.appendStackTrace(error, new Error());
      // Bun.inspect() reads "stack", and then looks up "sourceURL", which waits for the formatter.
      const get = () => (Error.appendStackTrace(new Error(), error), go(1), until(2), void go(3));
      Object.setPrototypeOf(error, Object.create(Error.prototype, { stack: { get } }));
      Error.prepareStackTrace = () => (go(2), until(4), "formatted");
      let isInspected = false;
      const results = await all(
        () => (Bun.inspect(error), (isInspected = true)),
        () => (until(1), error.stack),
        () => (until(3), [isInspected, JSON.parse("0", () => "called"), go(4)].slice(0, 2)),
      );
      console.log(results.join());`;
    expect(await runScript(script, { env: { BUN_JSC_jsThreadTimeSlice: "10000000" } })).toEqual(
      prints("true,formatted,false,called\n"),
    );
  });

  test.skipIf(isWindows).each([
    ["on the same native thread", {}],
    ["on another native thread", keptApart],
  ])("spawnSync() reads a slice of a FIFO whose writer is a Thread %s", async (_, env) => {
    const script = `
      import { open } from "node:fs/promises";
      const path = import.meta.dir + "/fifo";
      expect(Bun.spawnSync(["mkfifo", path]).exitCode).toBe(0);
      const stdin = Bun.file(path).slice(1, 3);
      const [, text] = await all(
        async () => {
          go(1);
          // This waits until the reader has opened it.
          await using file = await open(path, "w");
          // One takes the lock of the Blob, and the other pauses every thread.
          stdin.type, new ArrayBuffer(8).transfer();
          await file.write("abcd");
        },
        () => (until(1), Bun.spawnSync(["cat"], { stdin }).stdout.toString()),
      );
      console.log(text);`;
    expect(await runScript(script, { env })).toEqual(prints("bc\n"));
  });

  describe.skipIf(!isLinux)("output that waits for another Thread", () => {
    const setup = () => `
      import { dlopen } from "bun:ffi";
      import { closeSync, openSync, readdirSync, readFileSync, readSync, writeFileSync, writeSync } from "node:fs";
      const takes = (...args) => ({ args, returns: "i32" });
      const libc = dlopen(${JSON.stringify(libcPathForDlopen())}, {
        pipe: takes("ptr"),
        dup2: takes("i32", "i32"),
        socketpair: takes("i32", "i32", "i32", "ptr"),
        send: takes("i32", "ptr", "usize", "i32"),
        splice: takes("i32", "ptr", "i32", "ptr", "usize", "i32"),
        mkfifo: takes("ptr", "i32"),
        unlockpt: takes("i32"),
        ptsname: { args: ["i32"], returns: "cstring" },
      }).symbols;
      const pipe = new Int32Array(2), sockets = new Int32Array(2);
      libc.pipe(pipe), libc.socketpair(1, 1, 0, sockets), libc.dup2(pipe[1], 2);
      function read(fd, length) {
        const bytes = Buffer.alloc(length);
        for (let at = 0; at < length; ) at += readSync(fd, bytes, at, length - at);
        return String(bytes);
      }
      const hasNativeThread = text => readdirSync("/proc/self/task").some(id => {
        try { return readFileSync("/proc/self/task/" + id + "/stat", "utf8").includes(text); } catch {}
      });
      const line = length => Buffer.alloc(length, "x").fill("\\n", length - 1);`;

    test.each([
      ["console.error()", 100, "console.error(String(bytes).trim())"],
      ["process.stderr.write()", 100, "stream.write(bytes)"],
      ["process.stderr.write() of more than fits", 200_000, "new Promise(done => stream.write(bytes, done))"],
      ["Bun.write()", 100, "Bun.write(Bun.stderr, bytes)"],
      [
        "a builtin of Bun.$",
        100,
        "state.writesLater = true, Bun.$`echo ${String(bytes).trim()} 1>&2`.then(() => (state.writesLater = false))",
      ],
      ["Bun.$ with a redirection", 100, "Bun.$`echo ${String(bytes).trim()} > /dev/stderr`.then(() => {})"],
      ["flush() of a FileSink", 100, "sink.write(bytes), sink.flush()"],
      ["a FileSink that flushes by itself", 100, "sink.write(bytes)"],
      ["a FileSink with more than fits", 200_000, "sink.write(bytes)"],
    ])("%s, while splice() has the mutex of the pipe", async (_, length, write) => {
      const script = `${setup()}
        const MSG_DONTWAIT = 64, bytes = line(${length}), stream = process.stderr;
        let filler = 0;
        for (let sent; (sent = libc.send(sockets[0], line(4096), 4096, MSG_DONTWAIT)) > 0; ) filler += sent;
        writeSync(2, "x");
        const results = all(
          () => {
            for (go(1), until(3); state.writesLater && !hasNativeThread("(JS Blocking) D "); ) Bun.sleepSync(1);
            return bytes.buffer.transfer(0), read(sockets[1], filler + 1), read(sockets[1], ${length});
          },
          () => {
            const sink = Bun.stderr.writer();
            // Until the main thread sleeps in splice().
            for (until(2); !readFileSync("/proc/self/stat", "utf8").includes(") S "); );
            return go(3), ${write};
          },
        );
        until(1), go(2);
        for (let left = ${length} + 1; left; ) left -= libc.splice(pipe[0], null, sockets[0], null, left, 0);
        console.log((await results)[0] === String(line(${length})));`;
      // The reader only runs when the writer lets it.
      expect(await runScript(script, { env: { BUN_JSC_jsThreadTimeSlice: "10000000" } })).toEqual(prints("true\n"));
    });

    test.each([
      "console.clear()",
      `expect(() => console.log("a", { [Bun.inspect.custom]() { throw new Error("b"); } })).toThrow("b")`,
    ])("%s, behind a message that waits for room", async call => {
      const script = `${setup()}
        libc.dup2(1, 2), libc.dup2(pipe[1], 1);
        await all(
          () => (go(1), until(3), read(pipe[0], 199_999)),
          () => (until(1), go(2), read(pipe[0], 1), go(3), ${call}),
          () => (until(2), console.log(String(line(200_000)))),
        );
        console.error("done");`;
      expect(await runScript(script, { env: { BUN_JSC_jsThreadTimeSlice: "10000000" } })).toEqual(prints("done\n"));
    });

    test("console.clear() with colors, while the pipe is full", async () => {
      const script = `${setup()}
        const clear = "\\x1B[2J\\x1B[3J\\x1B[H";
        const [got] = await all(
          () => (go(1), until(3), read(pipe[0], 199_999 + clear.length)),
          () => (until(1), go(2), read(pipe[0], 1), go(3), console.clear()),
          () => (until(2), writeSync(2, line(200_000))),
        );
        console.log(String(got.includes(clear)));`;
      const env = { BUN_JSC_jsThreadTimeSlice: "10000000", FORCE_COLOR: "1", NO_COLOR: undefined };
      expect(await runScript(script, { env })).toEqual(prints("true\n"));
    });

    test("a Thread that waits for a terminal can be paused", async () => {
      const result = await runScript(`${setup()}
        const master = openSync("/dev/ptmx", "r+"), bytes = Buffer.alloc(200_000, "x"), text = String(bytes);
        libc.unlockpt(master);
        all(() => Bun.file(openSync(String(libc.ptsname(master)), "w")).writer().write(bytes));
        const first = read(master, 1);
        bytes.buffer.transfer(0), Bun.gc(true);
        console.log(first + read(master, text.length - 1) === text);`);
      expect(result).toEqual(prints("true\n"));
    });

    test("no other Thread can use a FileSink while it waits", async () => {
      const result = await runScript(`${setup()}
        const master = openSync("/dev/ptmx", "r+"), text = String(Buffer.alloc(200_000, "x"));
        libc.unlockpt(master);
        let sink;
        const [got] = await all(
          () => {
            const first = (go(1), read(master, 1));
            for (const use of [() => sink.write("y"), () => sink.flush(), () => sink.end(), () => sink.close(), () => sink.start({ fd: 1 })])
              expect(use).toThrow(ConcurrentAccessError);
            sink = null, Bun.gc(true);
            return first + read(master, text.length - 1);
          },
          () => (until(1), (sink = Bun.file(openSync(String(libc.ptsname(master)), "w")).writer()).write(text)),
        );
        console.log(got === text);`);
      expect(result).toEqual(prints("true\n"));
    });

    test("an earlier process.stderr.write() ends while the next one waits", async () => {
      const script = `${setup()}
        const stream = process.stderr, ended = [];
        const write = (id, bytes) => new Promise(done => stream.write(bytes, () => done(ended.push(id))));
        await all(
          () => (go(1), until(4), read(pipe[0], 250_000), Bun.gc(true), read(pipe[0], 150_100)),
          () => (until(1), write(1, line(200_000)), go(2), until(3), go(4), write(2, line(100))),
          () => (until(2), go(3), console.error(String(line(200_000)).trim())),
        );
        console.log(...ended);`;
      expect(await runScript(script, { env: { BUN_JSC_jsThreadTimeSlice: "10000000" } })).toEqual(prints("1 2\n"));
    });

    test.each([
      ["a builtin", "echo ${text} 1>&2"],
      ["a redirection", "echo ${text} > ${path}"],
      ["a child process", "sh -c 'cat >&2' < ${Buffer.from(text)}"],
    ])("Bun.$ writes to a terminal: %s", async (_, command) => {
      const result = await runScript(`${setup()}
        const master = openSync("/dev/ptmx", "r+"), text = String(Buffer.alloc(200_000, "x"));
        libc.unlockpt(master);
        const path = String(libc.ptsname(master));
        libc.dup2(openSync(path, "w"), 2);
        const [got] = await all(
          () => (go(1), until(2), read(master, 1) + (Bun.gc(true), read(master, text.length - 1))),
          async () => (until(1), go(2), await Bun.$\`${command}\`),
        );
        console.log(got === text);`);
      expect(result).toEqual(prints("true\n"));
    });

    test.each([
      ["echo a > ${path}", "cat < ${path}"],
      ["cat < ${path}", "echo a > ${path}"],
      ["cat ${path}", "echo a > ${path}"],
      ["sh -c 'echo a' > ${path}", "sh -c cat < ${path}"],
    ])("Bun.$ waits for the other end of a FIFO: %s", async (first, second) => {
      using dir = tempDir("threads-fifo", {});
      const script = `${setup()}
        const path = ${JSON.stringify(join(String(dir), "fifo"))};
        libc.mkfifo(Buffer.from(path + "\\0"), 0o600);
        await all(
          async () => (go(1), until(2), Bun.gc(true), await Bun.$\`${second}\`),
          async () => (await Bun.$\`true\`, until(1), go(2), Bun.$\`${first}\`.run()),
        );`;
      const env = { BUN_ENABLE_EXPERIMENTAL_SHELL_BUILTINS: "1", BUN_JSC_jsThreadTimeSlice: "10000000" };
      expect(await runScript(script, { env })).toEqual(prints("a\n"));
    });

    describe.each([
      ["on its VM", { BUN_JSC_jsThreadTimeSlice: "10000000" }],
      ["on another VM", { BUN_JSC_jsThreadCarriers: "2", BUN_JSC_jsThreadsKeptApart: "16" }],
    ])("which pauses all threads first, %s", (_, options) => {
      const env = { BUN_ENABLE_EXPERIMENTAL_SHELL_BUILTINS: "1", ...options };
      const setupWithFifo = () => `${setup()}
        const path = import.meta.dir + "/fifo", pauseAll = () => Buffer.alloc(10_000).buffer.transfer(0);
        libc.mkfifo(Buffer.from(path + "\\0"), 0o600);`;

      test.each([
        "Bun.$`sh -c cat < ${new Response(Bun.file(path))} | cat > ${path + 2}`",
        `Bun.spawn(["cat"], { stdin: Bun.file(path), stdout: Bun.file(path + 2) }).exited`,
        `Bun.spawnSync(["cat"], { stdin: Bun.file(path), stdout: Bun.file(path + 2) })`,
      ])("a child is given FIFOs: %s", async spawn => {
        const script = `${setupWithFifo()}
          libc.mkfifo(Buffer.from(path + "2\\0"), 0o600);
          const [text] = await all(
            () => (go(1), until(2), writeFileSync(path, "a"), pauseAll(), readFileSync(path + 2, "utf8")),
            async () => (await Bun.$\`true\`, until(1), go(2), await ${spawn}),
          );
          console.log(text);`;
        expect(await runScript(script, { env })).toEqual(prints("a\n"));
      });
    });

    test.each(["fail()", "all(fail)"])("an exit waits for the error of a listener of process: %s", async start => {
      // Nothing shows that an exit waits, so the reader stalls for longer than the second that the main thread gets.
      const script = `${setup()}
        Bun.spawn(["sh", "-c", "dd bs=1 count=1 2>/dev/null >&3; sleep 1.5; grep -c 'x[!]'"], { stdio: [pipe[0], "inherit", "ignore", sockets[0]] });
        closeSync(pipe[1]);
        process.on("uncaughtException", () => { throw new Error(String(line(2_000_000)).trim() + "!"); });
        const fail = () => void setTimeout(() => { throw 1; });
        all(() => (go(1), read(sockets[1], 1), process.exit(7)));
        until(1), ${start};`;
      const env = {
        BUN_JSC_jsThreadCarriers: "2",
        BUN_JSC_jsThreadsKeptApart: "16",
        BUN_FEATURE_FLAG_NO_ORPHANS: undefined,
      };
      expect(await runScript(script, { env })).toEqual({ stdout: "1\n", stderr: "", exitCode: 7 });
    });

    test("spawnSync() at both ends of a FIFO", async () => {
      const script = `${setup()}
        const path = import.meta.dir + "/fifo";
        libc.mkfifo(Buffer.from(path + "\\0"), 0o600), libc.mkfifo(Buffer.from(path + "2\\0"), 0o600);
        const [, text] = await all(
          () => (go(1), until(2), Bun.spawnSync(["sh", "-c", 'echo a > "$0"; cat "$0"2', path])),
          () => {
            const { stdout } = (until(1), go(2), Bun.spawnSync(["cat"], { cwd: "/", stdin: Bun.file(path.slice(1)) }));
            return writeFileSync(path + 2, ""), stdout;
          },
        );
        console.log(String(text).trim());`;
      expect(await runScript(script, { env: { BUN_JSC_jsThreadTimeSlice: "10000000" } })).toEqual(prints("a\n"));
    });

    test("a child that is given a FIFO has the priority of its caller, and a parent thread until it ends", async () => {
      const script = `${setup()}
        import { getPriority, setPriority } from "node:os";
        const path = import.meta.dir + "/fifo";
        libc.mkfifo(Buffer.from(path + "\\0"), 0o600);
        const writer = openSync(path, "r+");
        await all(
          () => (go(1), until(2)),
          async () => {
            until(1), writeSync(writer, "a"), setPriority(Math.min(getPriority() + 1, 19));
            const child = Bun.spawn(["cat"], { stdin: Bun.file(path) });
            await child.stdout.getReader().read();
            console.log(getPriority(child.pid) === getPriority(), hasNativeThread("(JS Spawn)"));
            closeSync(writer), console.log(await child.exited), go(2);
          },
        );
        while (hasNativeThread("(JS Spawn)")) await Bun.sleep(1);`;
      expect(await runScript(script)).toEqual(prints("true true\n0\n"));
    });

    test.each([
      ["pipe", true],
      ["sockets", false],
    ])("Bun.$ takes a helper thread for %s: %p", async (ends, takesHelper) => {
      const result = await runScript(`${setup()}
        const text = String(line(1_000_000));
        libc.dup2(${ends}[1], 2);
        all(() => (go(1), until(2)), async () => (until(1), await Bun.$\`echo \${text.trim()} 1>&2\`));
        console.log(read(${ends}[0], text.length) === text, hasNativeThread("(JS Blocking)"));
        go(2);`);
      expect(result).toEqual(prints(`true ${takesHelper}\n`));
    });

    test.each([
      ["the entry point", "fail()", 1],
      ["a timer", "setTimeout(fail)", 1],
      ["a promise", "Promise.resolve().then(fail)", 1],
      ["a listener", `process.on("uncaughtException", fail), setTimeout(fail)`, 7],
      ["a capture callback", "process.setUncaughtExceptionCaptureCallback(fail), setTimeout(fail)", 1],
      ["a Thread that nobody joins", "new Thread(fail)", 1],
    ])("a Thread calls process.exit(0) while the main thread writes the error of %s", async (name, start, exitCode) => {
      // The error of a listener is written under the lock of the emitter, which the exit waits for.
      const beforeExit = name === "a listener" ? "startReader()" : "0";
      const script = `${setup()}
        const message = String(line(400_000)), fail = () => { throw new Error(message); };
        Bun.spawn(["sh", "-c", "read start; exec cat <&3"], { stdio: [sockets[1], "ignore", "ignore", pipe[0]] });
        const startReader = () => writeSync(sockets[0], "\\n");
        process.on("exit", code => (console.log(code), startReader()));
        all(() => (read(pipe[0], 1), ${beforeExit}, process.exit(CODE)));
        ${start};`;
      for (const code of ["0", ""]) {
        const result = await runScript(script.replace("CODE", code), { env: { BUN_JSC_jsThreadCarriers: "2" } });
        expect(result).toEqual({ stdout: `${exitCode}\n`, stderr: "", exitCode });
      }
    });

    test("a FileSink of a terminal", async () => {
      const result = await runScript(`${setup()}
        const master = openSync("/dev/ptmx", "r+"), text = String(Buffer.alloc(200_000, "x"));
        libc.unlockpt(master);
        const terminal = openSync(String(libc.ptsname(master)), "w");
        const [got] = await all(
          () => (go(1), until(2), read(master, text.length)),
          () => (until(1), go(2), Bun.file(terminal).writer().write(text)),
        );
        console.log(got === text);`);
      expect(result).toEqual(prints("true\n"));
    });

    test.each(["pipe", "sockets"])("console.error() of many Threads takes few native threads: %s", async ends => {
      const result = await runScript(`${setup()}
        libc.dup2(${ends}[1], 2);
        const count = 200, lines = Array.from({ length: count }, (_, i) => String(i).padEnd(9999, i + " "));
        const helpers = () => readdirSync("/proc/self/task").length, started = { count: 0 };
        const before = helpers();
        await all(
          () => {
            go(1), until(2);
            const added = helpers() - before, got = read(${ends}[0], count * 10_000).split("\\n");
            console.log(added < count / 4, lines.every(line => got.includes(line)));
          },
          ...lines.map(line => () => (until(1), Atomics.add(started, "count", 1) === count - 1 && go(2), console.error(line))),
        );`);
      expect(result).toEqual(prints("true true\n"));
    });
  });

  test("a Thread cannot attach a shared cache of SQLite, also while a function computes with it", async () => {
    const result = await runScript(`
      import { DatabaseSync } from "node:sqlite";
      const uri = "file:shared?mode=memory&cache=shared", kept = new DatabaseSync(uri);
      kept.exec("create table t(x); insert into t values (7)");
      function query(call) {
        const plain = new DatabaseSync(":memory:");
        plain.exec("attach '" + uri + "' as a");
        plain.function("f", x => (call(), x));
        return plain.prepare("select f(x) x from t").get().x;
      }
      const compute = () => { for (go(1); Atomics.load(state, "step") < 2; ); };
      const results = all(() => {
        until(1);
        try { query(compute); } catch (error) { return error.message; } finally { go(2); }
      });
      console.log(query(compute), ...(await results));`);
    const message = "SQLite's shared cache cannot be used on a Thread. Use a database file in WAL mode instead.";
    expect(result).toEqual(prints(`7 ${message}\n`));
  });

  test("SQLite waits for a lock while another Thread has deferred collections", async () => {
    const script = `
      import { Database } from "bun:sqlite";
      // Its report defers them, and waits for the stack of its prototype.
      const error = new Error();
      error.stack;
      delete error.stack;
      Error.prepareStackTrace = () => {
        const db = new Database("locked.db");
        db.run("BEGIN IMMEDIATE"), go(1), until(3), db.run("COMMIT"), until(4);
      };
      await all(
        () => Object.getPrototypeOf(Object.setPrototypeOf(error, new Error())).stack,
        () => (until(1), void setTimeout(() => { go(2); throw error; })),
        () => {
          until(2);
          const db = new Database("locked.db");
          db.run("PRAGMA busy_timeout = 3000"), go(3);
          try { db.run("BEGIN IMMEDIATE"), console.log("locked"); } catch ({ code }) { console.log(code); }
          go(4);
        },
      );`;
    const result = await runScript(script, { env: { BUN_JSC_jsThreadTimeSlice: "10000000" } });
    expect(result).toMatchObject({ stdout: "locked\n", exitCode: 1 });
  });

  describe("while another Thread waits with collections deferred", () => {
    // The deferral lasts until step 3.
    const runMeanwhile = (code: string) =>
      runScript(
        `
        import * as jsc from "bun:jsc";
        process.on("exit", () => until(4));
        const targets = Array.from({ length: 50 }, () => ({}));
        const [references] = await all(() => targets.map(target => new WeakRef(target)));
        const error = new Error();
        error.stack;
        delete error.stack;
        Error.prepareStackTrace = () => {
          Error.prepareStackTrace = undefined;
          go(1), until(3), console.log(references.filter(reference => reference.deref()).length, "alive");
        };
        await all(
          () => Object.getPrototypeOf(Object.setPrototypeOf(error, new Error())).stack,
          () => (until(1), void setTimeout(() => { go(2); throw error; })),
          () => { until(2), targets.fill(null); ${code}; console.log("returned"), go(4); },
        );`,
        { env: { BUN_JSC_jsThreadTimeSlice: "10000000" } },
      );

    test.each([
      "Bun.gc(true)",
      "jsc.fullGC()",
      "for (let i = 0; i < 20; i++) new WebAssembly.Memory({ initial: 1 })",
      "go(3), Bun.generateHeapSnapshot()",
      "go(3), Bun.generateHeapSnapshot('v8')",
      "go(3), jsc.generateHeapSnapshotForDebugging()",
      "go(3), console.takeHeapSnapshot()",
    ])("nothing is freed by %s", async code => {
      const { stdout, exitCode } = await runMeanwhile(code);
      expect(stdout.match(/^(\d+ alive|returned)$/gm)?.sort()).toEqual(["50 alive", "returned"]);
      expect(exitCode).toBe(1);
    });

    test("heapStats() does not report an empty heap", async () => {
      const result = await runMeanwhile("const it = jsc.heapStats(); console.log(it.heapSize > 0, it.objectCount > 0)");
      expect(result).toMatchObject({ stdout: "true true\nreturned\n50 alive\n", exitCode: 1 });
    });

    test("a heap snapshot gives up after three seconds if that one depends on it", async () => {
      const result = await runMeanwhile("try { Bun.generateHeapSnapshot(); } catch (e) { console.log(e.message); }");
      const message = "Cannot take a heap snapshot while another thread keeps garbage from being collected";
      expect(result).toMatchObject({ stdout: `${message}\nreturned\n50 alive\n`, exitCode: 1 });
    }, 30_000);
  });

  test("a callback of SQLite can wait, and on the main thread also with a shared cache", async () => {
    const result = await runScript(`
      import { DatabaseSync } from "node:sqlite";
      const uri = "file:shared?mode=memory&cache=shared";
      function query(path) {
        const db = new DatabaseSync(path);
        db.exec("create table t(x); insert into t values (7)");
        const refuse = () => (Bun.sleepSync(1), expect(() => new DatabaseSync(uri)).toThrow("cannot be used on a Thread"));
        db.function("f", x => (new Thread(refuse).join(), x));
        return db.prepare("select f(x) x from t").get().x;
      }
      console.log(query(uri), ...(await all(() => query(":memory:"))));`);
    expect(result).toEqual(prints("7 7\n"));
  });

  test("a server under --hot", async () => {
    const script = `
      const serve = text => Bun.serve({ port: 0, fetch: () => new Response(text) });
      const read = async url => (await fetch(url)).text();
      const urls = ["first", "second"].map(text => serveOnThread({ fetch: () => new Response(text) }));
      await all(async () => {
        const server = serve("old");
        const reloaded = serve("reloaded");
        console.log(reloaded === server, await read(server.url));
        await Promise.all([server.stop(true), reloaded.stop(true)]);
        using next = serve("new");
        console.log(next === server, await read(next.url));
      }).catch(error => console.log(error.name));
      for (const url of urls) console.log(await read(url).catch(error => error.code));
      process.exit();`;
    const result = await runScript(script, { flags: ["--hot", "--no-clear-screen"] });
    expect(result).toEqual(prints("true reloaded\nfalse new\nfirst\nsecond\n"));
  });
});

describe("bun compile", () => {
  let dir: ReturnType<typeof tempDir>;
  const executable = () => join(String(dir), isWindows ? "scheduler.exe" : "scheduler");

  beforeAll(async () => {
    dir = tempDir("threads-scheduler", {});
    expect(await run([bunExe(), "compile", fixture, "--outfile", executable()])).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  testCases(() => [executable()], !locksEnvironment);

  test("a built-in can be made at the end of the stack while another Thread is set aside", async () => {
    using dir = tempDir("threads-end-of-stack", {
      "deep.cjs": `
        let sum = 0;
        function tick(i) { sum += i; }
        const calls = [function () { for (let i = 0; i < 300; i++) process.nextTick(tick, i); }, () => {}];
        exports.descend = function descend(which) { try { descend(which); } catch { calls[which](); } };`,
      "main.mjs": `
        import { descend } from "./deep.cjs";
        const state = { waits: 0, done: 0 };
        const set = key => (Atomics.store(state, key, 1), Atomics.notify(state, key));
        await Promise.all([
          () => (queueMicrotask(() => {}), set("waits"), Atomics.wait(state, "done", 0)),
          () => (Atomics.wait(state, "waits", 0), descend(process.argv.length >> 4), set("done")),
        ].map(run => new Thread(run).asyncJoin()));
        process.nextTick(() => console.log("ok"));`,
    });
    const program = join(String(dir), isWindows ? "deep.exe" : "deep");
    const built = await run([bunExe(), "compile", join(String(dir), "main.mjs"), "--outfile", program]);
    expect(built).toMatchObject({ exitCode: 0 });
    const result = await run([program], { ...oneCarrier, BUN_JSC_jsThreadTimeSlice: "10000000" });
    expect(result).toEqual({ stdout: "ok\n", stderr: "", exitCode: 0 });
  }, 120_000);

  test("Threads that make the first calls of process.nextTick() are not stuck behind one that spins", async () => {
    using dir = tempDir("threads-first-tick", {
      // In a loop, the function is made with collections deferred.
      "ticks.cjs": `
        let sum = 0;
        function tick(i) { sum += i; }
        exports.queueTicks = function () { for (let i = 0; i < 300; i++) process.nextTick(tick, i); };`,
      "main.mjs": `
        import { queueTicks } from "./ticks.cjs";
        const left = { toStart: 24, toTick: 12 };
        const end = Date.now() + 20_000;
        function run(id) {
          if (Atomics.sub(left, "toStart", 1) === 1) Atomics.notify(left, "toStart");
          for (let count; (count = Atomics.load(left, "toStart")); ) Atomics.wait(left, "toStart", count);
          if (id % 2) return queueTicks(), Atomics.sub(left, "toTick", 1);
          while (Atomics.load(left, "toTick")) if (Date.now() > end) process.exit(1);
        }
        await Promise.all(Array.from({ length: 24 }, (_, id) => new Thread(run, id).asyncJoin()));
        console.log("ok");`,
    });
    const program = join(String(dir), isWindows ? "ticks.exe" : "ticks");
    const built = await run([bunExe(), "compile", join(String(dir), "main.mjs"), "--outfile", program]);
    expect(built).toMatchObject({ exitCode: 0 });
    for (let i = 0; i < 10; i++) {
      const result = await run([program], { ...oneCarrier, BUN_JSC_jsThreadCarriers: "3" });
      expect(result).toEqual({ stdout: "ok\n", stderr: "", exitCode: 0 });
    }
  }, 120_000);
});

const canPreload = isLinux && ["cc", "clang", "gcc"].some(name => Bun.which(name));
test.skipIf(!canPreload || !isASAN)("a watch for an heir that never fires does not outlive its VM", async () => {
  using dir = tempDir("threads-late-watcher", {
    "shim.c": `
      #include <string.h>
      #include <sys/epoll.h>
      #include <sys/prctl.h>
      #include <unistd.h>

      int epoll_wait(int queue, struct epoll_event* events, int count, int timeout) {
        char name[16] = {0};
        prctl(PR_GET_NAME, name);
        if (strcmp(name, "JS Watcher")) return epoll_pwait(queue, events, count, timeout, NULL);
        unlink("not-held");
        for (;;) pause();
      }`,
    "not-held": "",
    "main.mjs": `
      import { existsSync } from "node:fs";
      const state = { started: 0 };
      function leaveChild() {
        // Each on its own carrier: a stale pointer can hide one handle from LeakSanitizer.
        for (Atomics.add(state, "started", 1); Atomics.load(state, "started") < 8; );
        const child = Bun.spawn(["cat"], { stdin: "pipe", stderr: "ignore", env: { PATH: process.env.PATH } });
        return child.unref(), child;
      }
      globalThis.children = await Promise.all(Array.from({ length: 8 }, () => new Thread(leaveChild).asyncJoin()));
      for (const deadline = Date.now() + 30_000; existsSync("not-held"); await Bun.sleep(1))
        if (Date.now() > deadline) throw new Error("the shim has not caught the watcher");
      console.log("ok");`,
  });
  const env = {
    ...eightCarriers,
    LD_PRELOAD: compileFixture(join(String(dir), "shim.c"), { flags: ["-nostdlib"] }),
    BUN_DESTRUCT_VM_ON_EXIT: "1",
    ASAN_OPTIONS: `${bunEnv.ASAN_OPTIONS}:detect_leaks=1`,
    LSAN_OPTIONS: `print_suppressions=0:suppressions=${join(import.meta.dir, "../../../leaksan.supp")}`,
  };
  const result = await run([bunExe(), "--useJSThreads", "main.mjs"], env, String(dir));
  expect(result).toEqual({ stdout: "ok\n", stderr: "", exitCode: 0 });
});

// LD_PRELOAD cannot intercept the calls in a static executable.
test.concurrent.skipIf(!canPreload || isMusl)(
  "a carrier that sleeps through a collection is not replaced",
  async () => {
    using dir = tempDir("threads-late-carrier", {
      "shim.c": `
      #include <pthread.h>
      #include <string.h>
      #include <sys/prctl.h>
      #include <unistd.h>

      int pthread_cond_signal(pthread_cond_t* condition) {
        int result = pthread_cond_broadcast(condition);
        char name[16] = {0};
        prctl(PR_GET_NAME, name);
        if (strcmp(name, "JS Thread")) return result;
        unlink("not-held");
        usleep(20000);
        return result;
      }`,
      "main.mjs": `
      import { existsSync, writeFileSync } from "node:fs";
      const state = { rounds: 0, isOver: 0 };
      // fill() has no poll, so the collector falls asleep and the carrier has to wake it.
      new Thread(() => {
        const bytes = new Uint8Array(1 << 24);
        for (; !Atomics.load(state, "isOver"); Atomics.add(state, "rounds", 1)) bytes.fill(1);
      });
      function waitForRound() {
        for (const end = Atomics.load(state, "rounds") + 2; Atomics.load(state, "rounds") < end; ) Bun.sleepSync(1);
      }
      waitForRound();
      const queued = new Thread(() => (Atomics.load(state, "isOver") ? "ok" : "on another carrier"));
      for (let timesHeld = 0, tries = 0; timesHeld < 5; timesHeld += !existsSync("not-held")) {
        if (++tries > 500) throw new Error("the shim has not caught the carrier");
        writeFileSync("not-held", "");
        Bun.gc(true);
        waitForRound();
      }
      Atomics.store(state, "isOver", 1);
      console.log(queued.join());`,
    });
    const env = {
      ...oneCarrier,
      BUN_JSC_jsThreadTimeSlice: "60000000",
      LD_PRELOAD: compileFixture(join(String(dir), "shim.c")),
    };
    const result = await run([bunExe(), "--useJSThreads", "main.mjs"], env, String(dir));
    expect(result).toEqual({ stdout: "ok\n", stderr: "", exitCode: 0 });
  },
);

const notifiedByRoot = `(
  setInterval(() => Atomics.notify(state, "done"), 100).unref(),
  () => { while (!Atomics.load(state, "done")) Atomics.wait(state, "done", 0); }
)`;

test.skipIf(!isLinux).each([
  ["computes and none waits", `() => { while (!Atomics.load(state, "done")); }`, false],
  ["keeps sleeping", `() => { while (!Atomics.load(state, "done")) Bun.sleepSync(2); }`, false],
  ["sleeps during a join()", `() => { while (!Atomics.load(state, "done")) Bun.sleepSync(2); }`, true],
  // A Thread that is woken while no core is free ends the doze.
  ...(availableParallelism() < 2 ? [] : [["is notified now and then", notifiedByRoot, false]]),
  ["sleeps for longer", `() => { while (!Atomics.load(state, "done")) Bun.sleepSync(16); }`, false],
  ["keeps awaiting a timer", `async () => { while (!Atomics.load(state, "done")) await Bun.sleep(2); }`, false],
])("the monitor seldom wakes while a Thread %s", async (_, body, joins) => {
  const script = `
    import { readdirSync, readFileSync } from "node:fs";
    const state = { done: 0 };
    const thread = new Thread(${body});
    function countSleeps() {
      for (const task of readdirSync("/proc/self/task")) {
        let status = "";
        try { status = readFileSync("/proc/self/task/" + task + "/status", "utf8"); }
        catch (error) { if (error.code !== "ENOENT" && error.code !== "ESRCH") throw error; }
        if (status.includes("JS Monitor")) return Number(/^voluntary_ctxt_switches:(.*)/m.exec(status)[1]);
      }
    }
    // Once in each time slice would be 100 times.
    let sleeps;
    async function measure() {
      for (let tries = 0; tries < 15 && !(sleeps < 10); tries++) {
        const before = countSleeps();
        await Bun.sleep(200);
        sleeps = countSleeps() - before;
      }
    }
    await ${joins ? "new Thread(measure).join()" : "measure()"};
    new Thread(() => Atomics.store(state, "done", 1));
    await thread.asyncJoin();
    console.log(sleeps < 10 ? "seldom" : sleeps);`;
  const result = await run([bunExe(), "--no-warnings", "--useJSThreads", "-e", script]);
  expect(result).toEqual({ stdout: "seldom\n", stderr: "", exitCode: 0 });
});

// Each keeps a carrier. With that many for one core, an idle carrier does not look for work.
const manyDormantThreads = `
  const dormant = { count: 0 };
  for (let i = 0; i < 8; i++) new Thread(async () => { Atomics.add(dormant, "count", 1); await new Promise(() => {}); });
  while (Atomics.load(dormant, "count") < 8) await Bun.sleep(1);`;

// Elsewhere these times would measure the system's time slices, which can be longer than the limits.
const monitorDozes = !isWindows;
// Nothing can run beside a Thread that spins then, until its time slice ends.
const hasOneCore = availableParallelism() < 2;
const spinForNewThread = `new Thread(() => Atomics.store(state, "value", 1)); while (!Atomics.exchange(state, "value", 0));`;

// Its next look is over 30 ms away.
test.each([
  ["Bun.sleepSync()", "Bun.sleepSync(2);", ""],
  ["a timer", "await Bun.sleep(2);", ""],
  ["a timer among many carriers", "await Bun.sleep(2);", manyDormantThreads],
  ["Atomics.wait()", `Atomics.wait(state, "value", 0, 2);`, ""],
  ...(hasOneCore ? [] : [["a new Thread", spinForNewThread, ""]]),
])("%s does not wait for the next look of a monitor that dozes", async (_, step, before) => {
  const script = `${before}
    console.log(await new Thread(async () => {
      const state = { value: 0 }, times = [];
      for (let i = 0; i < 9; i++) {
        // Or its core would count as free after a while.
        Bun.sleepSync(1);
        for (const end = performance.now() + 18; performance.now() < end;);
        const start = performance.now();
        ${step}
        times.push(performance.now() - start);
      }
      return times.sort((a, b) => a - b)[2];
    }).asyncJoin());`;
  const result = await run([bunExe(), "--no-warnings", "--useJSThreads", "-e", script], {
    WTF_numberOfProcessorCores: "1",
  });
  expect(result).toEqual({ stdout: expect.stringMatching(/^[\d.]+\n$/), stderr: "", exitCode: 0 });
  if (monitorDozes) expect(Number(result.stdout), dependsOnLoad).toBeLessThan(22);
});

describe("a monitor that dozes", () => {
  // Load only adds time, and a wait for the monitor would be in nearly every round.
  async function lowTime(body: string, cores: number) {
    const script = `
      const now = () => performance.now(), state = { value: 0 }, times = [];
      const spin = ms => { for (const end = now() + ms; now() < end;); };
      const nap = count => { while (count--) Bun.sleepSync(1); };
      ${body}
      console.log(Math.round(times.sort((a, b) => a - b)[times.length >> 3]));
      process.exit();`;
    const result = await run([bunExe(), "--no-warnings", "--useJSThreads", "-e", script], {
      WTF_numberOfProcessorCores: String(cores),
    });
    expect(result).toEqual({ stdout: expect.stringMatching(/^\d+\n$/), stderr: "", exitCode: 0 });
    return Number(result.stdout);
  }

  // With twice as many Threads, the tests below pass whatever the monitor does during a doze.
  const deadlockAmongOldDeadlines = `
    const started = { count: 0 };
    for (let i = 0; i < 40; i++) new Thread(() => {
      Atomics.add(started, "count", 1);
      Atomics.wait(state, "value", 0);
      Atomics.wait(state, "value", 1, 100 + 35 * i);
      Atomics.wait({ value: 0 }, "value", 0);
    });
    while (Atomics.load(started, "count") < 40) nap(1);
    const last = new Thread(async () => {
      Atomics.add(started, "count", 1);
      for (const value of [1, 2]) {
        Atomics.store(state, "value", value);
        Atomics.notify(state, "value");
        nap(30);
      }
      state.start = now();
      await new Promise(() => {});
    });
    while (Atomics.load(started, "count") <= 40) nap(1);`;

  test("tells a blocked root of a deadlock while old deadlines pass", async () => {
    const body = `${deadlockAmongOldDeadlines}
      try {
        last.join();
      } catch (error) {
        if (!error.message.startsWith("Deadlock")) throw error;
        times.push(now() - state.start);
      }`;
    expect(await lowTime(body, 16), dependsOnLoad).toBeLessThan(600);
  });

  // It collects first, which takes too long in a slow build.
  test.skipIf(isDebug || isASAN)("tells an idle root of a deadlock while old deadlines pass", async () => {
    const body = `${deadlockAmongOldDeadlines}
      new Thread(() => last.join());
      const error = await new Promise(resolve => process.once("uncaughtException", resolve));
      if (!error.message.startsWith("Deadlock")) throw error;
      times.push(now() - state.start);`;
    expect(await lowTime(body, 16), dependsOnLoad).toBeLessThan(1100);
  });

  // Threads spin for each other, and the limits are too tight for the timers of other systems and for slow builds.
  const isTooSlow = availableParallelism() < 4 || !isLinux || isDebug || isASAN;

  test.skipIf(isTooSlow)("hears of a Thread that is started while another wakes up", async () => {
    const body = `
      const bell = { value: 0 };
      for (let i = 0; i < 20; i++) new Thread(() => Atomics.wait({ value: 0 }, "value", 0));
      new Thread(() => { for (;;) { Atomics.wait(bell, "value", 0); spin(1); } });
      new Thread(() => {
        for (let i = 0; i < 31; i++) {
          nap(1);
          spin(18);
          const start = now();
          Atomics.notify(bell, "value");
          ${spinForNewThread}
          times.push(now() - start);
        }
      }).join();`;
    expect(await lowTime(body, 3), dependsOnLoad).toBeLessThan(15);
  });

  test.skipIf(isTooSlow)("knows since when a carrier has been running", async () => {
    const body = `
      const bell = { value: 0 };
      new Thread(() => {
        for (;;) {
          nap(16);
          spin(14);
          Atomics.store(bell, "value", 1);
          while (Atomics.load(bell, "value"));
        }
      });
      for (let i = 0; i < 21; i++) {
        while (!Atomics.load(bell, "value"));
        const start = now();
        ${spinForNewThread}
        times.push(now() - start);
        Atomics.store(bell, "value", 0);
      }`;
    expect(await lowTime(body, 1), dependsOnLoad).toBeLessThan(8);
  });
});

// The limit is too tight for the timers of other systems, and for sweeping a single block in a slow build.
test.skipIf(!isLinux || isDebug || isASAN)("a sleep ends during a sweep without waiting for the monitor", async () => {
  const script = `
    import { fullGC } from "bun:jsc";
    const state = { objects: null, isCollected: 0 };
    const thread = new Thread(() => {
      state.objects = Array.from({ length: 400_000 }, (_, i) => new Response("a" + i));
      Atomics.wait(state, "isCollected", 0);
      // This wakes the monitor, so that the sweep begins 50 ms from now.
      new Thread(() => {}).join();
      const end = performance.now() + 58;
      Bun.sleepSync(58);
      return Math.max(0, Math.round(performance.now() - end));
    });
    while (!state.objects) await Bun.sleep(1);
    state.objects.fill(null);
    fullGC();
    Atomics.store(state, "isCollected", 1);
    Atomics.notify(state, "isCollected");
    console.log(await thread.asyncJoin());`;
  const result = await run([bunExe(), "--no-warnings", "--useJSThreads", "-e", script]);
  expect(result).toEqual({ stdout: expect.stringMatching(/^\d+\n$/), stderr: "", exitCode: 0 });
  expect(Number(result.stdout), dependsOnLoad).toBeLessThan(10);
});

test.each([
  ["with only an unref'd timer left", "", "setTimeout(() => {}, 1e6).unref();", "new Promise(() => {})"],
  ["with nothing left", "", "", "new Promise(() => {})"],
  ["that is the last of many", manyDormantThreads, "", "new Promise(() => {})"],
  ["that ends beside dormant ones", manyDormantThreads, "for (let i = 0; i < 13; i++) Bun.sleepSync(4);", "0"],
])("a Thread %s does not keep the process until the next look of the monitor", async (_, before, first, value) => {
  const script = `${before}
    const state = { end: 0 };
    process.on("exit", () => console.log(Math.round(performance.now() - state.end)));
    new Thread(() => {
      ${first}
      for (const end = performance.now() + 125; performance.now() < end;);
      state.end = performance.now();
      return ${value};
    });`;
  const result = await run([bunExe(), "--no-warnings", "--useJSThreads", "-e", script], {
    WTF_numberOfProcessorCores: "1",
  });
  expect(result).toEqual({ stdout: expect.stringMatching(/^\d+\n$/), stderr: "", exitCode: 0 });
  if (monitorDozes) expect(Number(result.stdout), dependsOnLoad).toBeLessThan(60);
});

test.skipIf(!isLinux)("the monitor wakes for a joiner that becomes ready after a long run", async () => {
  // The second part is shorter than the time between two looks. The next test rules out that one falls into it.
  const script = `
    const spin = ms => { for (const end = performance.now() + ms; performance.now() < end;); };
    await new Thread(() => {
      for (let i = 0; i < 2; i++) new Thread(async () => { spin(125); await 0; spin(40); }).join();
    }).asyncJoin();`;
  const cmd = [bunExe(), "--no-warnings", "--useJSThreads", "-e", script];
  const preempted = / [1-9]\d* preempted/;
  let result;
  // Another carrier can take the Thread before it is joined, and the monitor can be left without a core.
  for (let tries = 0; tries < 8 && !preempted.test(result?.stderr ?? ""); tries++)
    result = await run(cmd, { BUN_JSC_logJSThreadScheduler: "1" });
  expect(result).toEqual({ stdout: "", stderr: expect.stringMatching(preempted), exitCode: 0 });
});

test.skipIf(!isLinux || hasOneCore)("a monitor that dozes wakes for a joiner that becomes ready", async () => {
  // The monitor also looks by itself, but not during the second part of all three.
  const script = `
    const spin = ms => { for (const end = performance.now() + ms; performance.now() < end;); };
    await new Thread(() => {
      for (let i = 0; i < 3; i++) new Thread(async () => { spin(125 + 20 * i); await 0; spin(15); }).join();
    }).asyncJoin();`;
  const cmd = [bunExe(), "--no-warnings", "--useJSThreads", "-e", script];
  const preempted = / ([3-9]|\d{2,}) preempted/;
  let result;
  // Another carrier can take the Thread before it is joined, and the monitor can be left without a core.
  for (let tries = 0; tries < 8 && !preempted.test(result?.stderr ?? ""); tries++)
    result = await run(cmd, { BUN_JSC_logJSThreadScheduler: "1" });
  expect(result).toEqual({ stdout: "", stderr: expect.stringMatching(/ \d+ preempted/), exitCode: 0 });
  expect(result!.stderr, dependsOnLoad).toMatch(preempted);
});

describe("ptr() of bun:ffi keeps its buffer", () => {
  const source = join(import.meta.dir, "ffi-ptr-fixture.mjs");
  let dir: ReturnType<typeof tempDir>;
  const executable = () => join(String(dir), isWindows ? "ptr.exe" : "ptr");

  beforeAll(async () => {
    dir = tempDir("threads-ffi-ptr", {});
    expect(await run([bunExe(), "compile", source, "--outfile", executable()])).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  const returned = "Threads wait after the function has returned";
  const names = [
    "Threads wait",
    "Threads are preempted",
    "a Thread joins its child",
    "Threads end in turn",
    "Threads wait after an inner function has returned",
    returned,
  ];
  const passes = async (cmd: string[], env: object) =>
    expect(await run(cmd, env)).toEqual({ stdout: "ok\n", stderr: "", exitCode: 0 });

  test.concurrent.each(names)("from source: %s", name =>
    passes([bunExe(), "--useJSThreads", source, name], oneCarrier),
  );
  test.concurrent.each(names)("compiled: %s", name => passes([executable(), name], oneCarrier));

  describe.if(!locksEnvironment)("moving at every wait", () => {
    test.concurrent.each(names)("%s", name =>
      passes([executable(), name], { ...moving, BUN_JSC_jsThreadCarriers: "2" }),
    );
  });

  const threadsCanMove = !locksEnvironment && !(isArm64 && isHardened);
  test.if(threadsCanMove)("a function that has returned does not keep its Thread on a VM", async () => {
    const result = await run([executable(), returned], {
      BUN_JSC_useJSThreadMigration: "1",
      BUN_JSC_jsThreadCarriers: "2",
      BUN_JSC_jsThreadsKeptApart: "512",
      BUN_JSC_jsThreadTimeSlice: "60000000",
      BUN_JSC_logJSThreadScheduler: "1",
    });
    expect(result).toMatchObject({ stdout: "ok\n", exitCode: 0 });
    // Each of the 64 Threads gets its own if it cannot move.
    expect(Number(/(\d+) carriers/.exec(result.stderr)?.[1])).toBeLessThan(16);
  });
});
