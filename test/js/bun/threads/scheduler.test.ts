import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isLinux, isMacOS, isWindows, libcPathForDlopen, tempDir } from "harness";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { locksEnvironment } from "../../../aot/hardened";

const fixture = join(import.meta.dir, "scheduler-fixture.js");

const oneCarrier = {
  BUN_JSC_jsThreadCarriers: "1",
  BUN_JSC_jsThreadSpareCarriers: "0",
  BUN_JSC_jsThreadTimeSlice: "50",
};
const eightCarriers = { BUN_JSC_jsThreadCarriers: "8" };
const moving = { BUN_JSC_useJSThreadMigration: "1", BUN_JSC_jsThreadsMoveAtEveryWait: "1" };

async function run(cmd: string[], env = {}) {
  await using proc = Bun.spawn({ cmd, env: { ...bunEnv, BUN_UNDER_TEST: bunExe(), ...env }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

const cases = [
  "state of a Thread",
  "preemption",
  "many blocked Threads",
  "each Thread ends its own holds",
  "a bound function with many arguments blocks",
  "a child does not wait for its parent's timer",
  "an event loop lets a blocked Thread of its VM go on",
  "each Thread gets its own events",
  "a Thread ends without the others, and closes only its own",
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
  "a Thread has the rest of its turn to handle what another has rejected",
  "a rejection is reported while the other Threads are blocked",
  "a Thread with an event loop is the holder of its asyncHold()",
];

function testCases(command: () => string[], takesAnyOption = true) {
  const passesWith = (env: object) => async (name: string) =>
    expect(await run([...command(), name], env)).toEqual({ stdout: "ok\n", stderr: "", exitCode: 0 });

  test.concurrent.each(cases)("eight carriers: %s", passesWith(eightCarriers));
  test.concurrent.each(cases)("one carrier: %s", passesWith(oneCarrier));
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
  });
}

describe("bun --useJSThreads", () => testCases(() => [bunExe(), "--useJSThreads", fixture]));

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
    return await run(cmd, { ...oneCarrier, ...env });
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
      await all(
        async () => { for (go(1); state.step < 2; turns++) await new Promise(setImmediate); },
        // It can be preempted.
        () => (until(1), console.log(Array(10).fill().some(keepsCarrier)), go(2)),
      );`;
    const { stdout, exitCode } = await runScript(script, { env: { BUN_JSC_jsThreadTimeSlice: "2000" } });
    expect({ stdout, exitCode }).toEqual({ stdout: "true\n", exitCode: 0 });
  });

  describe.skipIf(!isLinux)("output that waits for another Thread", () => {
    const setup = () => `
      import { dlopen } from "bun:ffi";
      import { openSync, readdirSync, readFileSync, readSync, writeSync } from "node:fs";
      const takes = (...args) => ({ args, returns: "i32" });
      const libc = dlopen(${JSON.stringify(libcPathForDlopen())}, {
        pipe: takes("ptr"),
        dup2: takes("i32", "i32"),
        socketpair: takes("i32", "i32", "i32", "ptr"),
        send: takes("i32", "ptr", "usize", "i32"),
        splice: takes("i32", "ptr", "i32", "ptr", "usize", "i32"),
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
      const line = length => Buffer.alloc(length, "x").fill("\\n", length - 1);`;

    test.each([
      ["console.error()", 100, "console.error(String(bytes).trim())"],
      ["process.stderr.write()", 100, "stream.write(bytes)"],
      ["process.stderr.write() of more than fits", 200_000, "new Promise(done => stream.write(bytes, done))"],
      ["Bun.write()", 100, "Bun.write(Bun.stderr, bytes)"],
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
          () => (go(1), until(3), bytes.buffer.transfer(0), read(sockets[1], filler + 1), read(sockets[1], ${length})),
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

  describe("a shared cache of SQLite", () => {
    const setup = `
      import { Database, constants } from "bun:sqlite";
      import { DatabaseSync } from "node:sqlite";
      const uri = "file:shared?mode=memory&cache=shared";
      const flags = constants.SQLITE_OPEN_URI | constants.SQLITE_OPEN_READWRITE | constants.SQLITE_OPEN_CREATE;
      const open = () => new DatabaseSync(uri);
      globalThis.kept = open();
      kept.exec("create table t(x); insert into t values (7)");
      const select = (db, what = "x") => db.prepare("select " + what + " x from t").get().x;
      const inFunction = (call, db = open()) => (db.function("f", x => (call(), x)), select(db, "f(x)"));
      function compute() { for (const end = performance.now() + 150; performance.now() < end; ); }`;
    const message = "A thread cannot wait in a callback of a SQLite connection that has a shared cache";

    test.each([
      ["a function of node:sqlite", "inFunction(call)"],
      ["a function of bun:sqlite", "inFunction(call, new Database(uri, flags))"],
      ["an aggregate", `db.aggregate("a", { start: 0, step: (_, x) => (call(), x) }), select(db, "a(x)")`],
      ["an authorizer", "db.setAuthorizer(() => (call(), 0)), select(db)"],
      ["a hook", `Object.assign(new Database(uri, flags), { onInsert: call }).run("insert into t values (8)"), 7`],
      // Nothing tells which mutexes the library of macOS holds.
      ...(isMacOS
        ? []
        : [["an attached database", `plain.exec("attach '" + uri + "' as a"), inFunction(call, plain)`]]),
    ])("others query, collect and close it while %s computes", async (_, query) => {
      const result = await runScript(`${setup}
        const later = (step, use) => () => { until(step); const box = [open()]; go(step + 1), until(4); return use(box); };
        console.log(...(await all(
          later(0, ([db]) => select(db)),
          later(1, box => (box.pop(), Bun.gc(true), "collected")),
          later(2, () => "ended"),
          () => {
            until(3);
            const db = open(), plain = new DatabaseSync(":memory:"), call = () => (go(4), compute());
            return ${query};
          },
        )));`);
      expect(result).toEqual(prints("7 collected ended 7\n"));
    });

    test.each([
      "Bun.sleepSync(1000)",
      "until(2)",
      "Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0)",
      "holder.join()",
      "new Thread(() => {}).join()",
      "held.hold(() => {})",
      "free.hold(() => new Condition().wait(free))",
    ])("%s throws in a callback", async wait => {
      const result = await runScript(`${setup}
        const held = new Lock(), free = new Lock();
        const holder = new Thread(() => held.hold(() => (go(1), until(2))));
        await all(() => {
          until(1);
          try { inFunction(() => ${wait}); } catch (error) { console.log(String(error)); }
          go(2);
          holder.join();
          console.log(held.hold(() => free.hold(() => select(open()))));
        });`);
      expect(result).toEqual(prints(`TypeError: ${message}\n7\n`));
    });

    test("a callback gets a Lock from the main thread and makes system calls", async () => {
      const result = await runScript(`${setup}
        import { readFileSync } from "node:fs";
        const lock = new Lock();
        const use = () => (go(2), lock.hold(() => {}), readFileSync(import.meta.path), Bun.spawnSync([process.execPath, "--version"]));
        const results = lock.hold(() => {
          const results = all(() => (go(1), until(2), select(open())), () => (until(1), inFunction(use)));
          return until(2), compute(), results;
        });
        console.log(...(await results));`);
      expect(result).toEqual(prints("7 7\n"));
    });

    test.each([
      ["waits for it", "(until(1), go(2), lock.hold(() => {}))", ""],
      ["has been notified", "lock.hold(() => (go(2), condition.wait(lock)))", "until(2)"],
    ])("a callback gets a Lock while another Thread of its carrier %s", async (_, wait, first) => {
      const result = await runScript(`${setup}
        const lock = new Lock(), condition = new Condition();
        function use() {
          for (go(3); Atomics.load(state, "step") < 4; );
          for (let i = 0; i < 3; i++) lock.hold(() => {});
        }
        const results = all(() => (${wait}, "other"), () => (until(2), Bun.sleepSync(1), inFunction(use)));
        ${first};
        lock.hold(() => (state.step || go(1), until(3), condition.notify(), go(4), compute()));
        console.log(...(await results));`);
      expect(result).toEqual(prints("other 7\n"));
    });

    test("a callback gets a Lock that has just been handed to another Thread of its carrier", async () => {
      const result = await runScript(`${setup}
        const lock = new Lock();
        console.log(...(await all(() => (until(1), go(2), lock.hold(() => "other")), () => {
          const db = open();
          db.function("f", x => lock.hold(() => x));
          const query = db.prepare("select f(x) x from t");
          // Only a waiter of more than a millisecond is handed the lock.
          lock.hold(() => (go(1), until(2), Bun.sleepSync(5)));
          return query.get().x;
        })));`);
      expect(result).toEqual(prints("other 7\n"));
    });

    test("the main thread does not wait for a Lock behind a Thread that a callback keeps from running", async () => {
      const result = await runScript(`${setup}
        const outer = new Lock(), inner = new Lock();
        const results = all(() => (until(1), go(2), inner.hold(() => "other")), async () => {
          const release = await inner.asyncHold();
          go(1), until(2), Bun.sleepSync(1), go(3), until(4);
          // Nothing shows that a thread sleeps for a Lock, so each is given time to.
          return inFunction(() => (compute(), release(), outer.hold(() => {})));
        });
        until(3);
        outer.hold(() => (go(4), inner.hold(() => {})));
        console.log(...(await results));`);
      expect(result).toEqual(prints("other 7\n"));
    });

    test("a callback gets the exports so far of a module that waits for it", async () => {
      const result = await runScript(`${setup}
        const path = import.meta.dir + "/slow.cjs";
        await Bun.write(path, "exports.value = 1; whileLoading(); exports.value = 2;");
        globalThis.whileLoading = () => (go(2), until(3));
        const user = new Thread(() => (go(1), until(2), Bun.sleepSync(1), inFunction(() => console.log(require(path).value)), go(3)));
        until(1);
        const loader = new Thread(() => require(path).value);
        user.join();
        console.log(loader.join());`);
      expect(result).toEqual(prints("1\n2\n"));
    });

    test("a callback gives up early on a module that another Thread of its carrier is loading", async () => {
      const result = await runScript(`${setup}
        const path = import.meta.dir + "/slow.cjs";
        await Bun.write(path, "whileLoading(); exports.value = 1;");
        globalThis.whileLoading = () => (go(1), until(2));
        console.log(...(await all(() => require(path).value, () => {
          until(1);
          const start = Date.now();
          expect(() => inFunction(() => require(path))).toThrow("${message}");
          go(2);
          return Date.now() - start < 4000 && require(path).value;
        })));`);
      expect(result).toEqual(prints("1 1\n"));
    });

    test("a callback waits for a module that the main thread is loading", async () => {
      const result = await runScript(`${setup}
        const path = import.meta.dir + "/slow.cjs";
        await Bun.write(path, "whileLoading(); exports.value = 1;");
        globalThis.whileLoading = () => (go(1), until(2), compute());
        const results = all(() => (until(1), inFunction(() => (go(2), console.log(require(path).value)))));
        require(path);
        await results;`);
      expect(result).toEqual(prints("1\n"));
    });

    test("a refused join() does not hide the failure of that Thread", async () => {
      const result = await runScript(`${setup}
        process.on("uncaughtException", error => console.log(error.message));
        await all(() => {
          const child = new Thread(() => { until(1); throw new Error("failed"); });
          expect(() => inFunction(() => child.join())).toThrow(TypeError);
          go(1);
        });`);
      expect(result).toEqual(prints("failed\n"));
    });

    test("others run between the queries", async () => {
      const result = await runScript(`${setup}
        await all(() => (until(1), select(open()), go(2)), () => {
          for (const db = open(); Atomics.load(state, "step") < 2; ) inFunction(() => (state.step || go(1), compute()), db);
        });
        console.log("done");`);
      expect(result).toEqual(prints("done\n"));
    });

    test("a callback can wait without one, and on the main thread", async () => {
      const result = await runScript(`${setup}
        const wait = () => new Thread(() => Bun.sleepSync(1)).join();
        console.log(inFunction(wait), ...(await all(() => {
          const shared = open(), plain = new DatabaseSync(":memory:");
          plain.exec("create table t(x); insert into t values (1)");
          return inFunction(wait, plain) + select(shared);
        })));`);
      expect(result).toEqual(prints("7 8\n"));
    });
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
});
