import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isWindows, tempDir } from "harness";
import { join } from "node:path";

async function spawn(...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

function run(scenario: string) {
  return spawn(bunExe(), "--useJSThreads", join(import.meta.dir, "promises-fixture.ts"), scenario);
}

async function expectResult(scenario: string, result: unknown) {
  expect(await run(scenario)).toEqual({ stdout: JSON.stringify(result) + "\n", stderr: "", exitCode: 0 });
}

describe.concurrent("a rejection is reported by the thread that made the promise", () => {
  const events = ["unhandledRejection late here", "rejectionHandled here"];
  test.each(
    Object.entries({
      "handled in the same turn": ["direct", "derived", "call"],
      "handled in the same turn of a thread": ["direct", "derived", "call"],
      "handled late": events,
      "handled late on a thread": events,
      "handlers race with reports": [],
    }),
  )("%s", expectResult);

  test.each(["made by the main thread", "made by a thread that has ended"])("never handled, %s", async scenario => {
    expect(await run(scenario)).toEqual({
      stdout: "",
      stderr: expect.stringContaining("error: nobody handles this"),
      exitCode: 1,
    });
  });
});

describe.concurrent("a for-await loop goes on with the AsyncLocalStorage store that it awaited under", () => {
  const fixture = join(import.meta.dir, "for-await-fixture.mjs");
  // What Node.js 24 prints.
  const lines = [
    "first 1:undefined g:undefined 2:undefined end",
    "afterAwait 1:out g:out 2:out end",
    "beforeAwait 1:in 2:in in",
    "throws out",
    "delegates 1:out h:out out",
    "nested h:out 1:out out",
    "byHand out",
    "sync 1:in 2:in2 in2",
    "syncCloses out",
    "twoLoops a:0:a b:1:b a:2:a b:3:b a:a b:b",
    "breaks out",
    "timer 1:out out",
    "exits 1:undefined undefined",
    "fromAsync 1:out out",
    "module undefined",
  ];
  const asInNode = { stdout: lines.join("\n") + "\n", stderr: "", exitCode: 0 };

  test("interpreted", async () => {
    expect(await spawn(bunExe(), "--useJSThreads", fixture)).toEqual(asInNode);
  });

  test("compiled", async () => {
    using dir = tempDir("threads-for-await", {
      "main.mjs": `import ${JSON.stringify(fixture)}; new Thread(() => {}).join();`,
    });
    const executable = join(String(dir), isWindows ? "program.exe" : "program");
    const build = await spawn(bunExe(), "compile", join(String(dir), "main.mjs"), "--outfile", executable);
    expect(build).toMatchObject({ exitCode: 0 });
    expect(await spawn(executable)).toEqual(asInNode);
  }, 120_000);
});

describe("a promise that another thread has settled, while other results wait", () => {
  const fixture = join(import.meta.dir, "promises-settled-fixture.js");
  const cases = Object.entries({
    "a loop that races its work with a stop": "stopped",
    "a rejection is handled after threads were joined": "it has a handler",
    "a joined thread awaits what follows from a settled promise": 42,
    "a handler of HTMLRewriter awaits a settled promise": "<a>settled</a>",
    "a node:vm context runs all reactions when it has evaluated": ["early", "late"],
    "the event loop turns while answers and newer promises arrive": "turned",
    "a rejection is handled while its sender still runs": "it has a handler",
  });
  const asExpected = (result: unknown) => ({ stdout: JSON.stringify(result) + "\n", stderr: "", exitCode: 0 });

  test.concurrent.each(cases)("%s", async (name, result) => {
    expect(await spawn(bunExe(), "--useJSThreads", fixture, name)).toEqual(asExpected(result));
  });

  describe("compiled", () => {
    let dir: ReturnType<typeof tempDir>;
    let executable: string;

    beforeAll(async () => {
      dir = tempDir("threads-settled", {});
      executable = join(String(dir), isWindows ? "program.exe" : "program");
      const build = await spawn(bunExe(), "compile", fixture, "--outfile", executable);
      expect(build).toMatchObject({ exitCode: 0 });
    }, 120_000);

    afterAll(() => dir[Symbol.dispose]());

    test.concurrent.each(cases)("%s", async (name, result) => {
      expect(await spawn(executable, name)).toEqual(asExpected(result));
    });
  });
});

describe.concurrent("shared promises", () => {
  test.each(
    Object.entries({
      "a pool that settles its callers' promises": { fulfilled: 200, rejected: 200, wrongStore: 0 },
      "an I/O error while other threads add reactions": ["ENOENT", 0],
      "threads that share an async generator with timers": [200, 200],
    }),
  )("%s", expectResult);
});

test.concurrent("a debugger looks for the handler of a rejection while other threads add reactions", async () => {
  using dir = tempDir("threads-debugger-promises", {
    "main.js": `
      const shared = { promises: [], isDone: false, busy: 0 };
      const noop = () => {};
      async function wait(promise) { try { await promise; } catch {} }
      const threads = [0, 1].map(id => new Thread(() => {
        for (let last; !shared.isDone; ) {
          const { promises } = shared;
          if (promises === last) continue;
          last = promises;
          for (let i = id; i < promises.length; i += 2) promises[i].catch(noop);
          Atomics.sub(shared, "busy", 1);
        }
      }));
      for (let round = 0; round < ${isASAN || isDebug ? 50 : 2000}; round++) {
        const promises = [];
        const root = Promise.resolve().then(() => {
          shared.busy = 2;
          shared.promises = promises;
          // At each throw the debugger walks the promises that depend on this reaction.
          for (let i = 0; i < 200 && Atomics.load(shared, "busy") > 0; i++) try { throw 1; } finally { continue; }
        });
        for (let i = 0; i < 32; i++) wait((promises[i] = root.then(noop)));
        await root.catch(noop);
      }
      shared.isDone = true;
      for (const thread of threads) thread.join();
      // The debugger pauses here, which shows that it was looking.
      process.on("unhandledRejection", reason => { console.log(reason); process.exit(0); });
      Promise.resolve().then(() => { throw "unhandled"; });
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--useJSThreads", "--inspect-wait=127.0.0.1:0", "main.js"],
    cwd: String(dir),
    // Debugger::pauseIfNeeded() fails this validation at any throw, with or without threads.
    // With Malloc, LeakSanitizer reports the inspector controller, which is leaked on purpose at exit.
    env: { ...bunEnv, BUN_JSC_validateExceptionChecks: undefined, Malloc: undefined },
    stderr: "pipe",
  });
  const events: unknown[] = [];
  function attach(url: string) {
    const socket = new WebSocket(url);
    let id = 0;
    const send = (method: string, params = {}) => socket.send(JSON.stringify({ id: ++id, method, params }));
    socket.onerror = () => (events.push("cannot connect"), proc.kill());
    socket.onopen = () => {
      socket.onerror = null;
      send("Inspector.enable");
      send("Debugger.enable");
      send("Debugger.setBreakpointsActive", { active: true });
      send("Debugger.setPauseOnExceptions", { state: "uncaught" });
      send("Inspector.initialized");
    };
    socket.onmessage = ({ data }) => {
      const { error, method, params } = JSON.parse(data);
      if (error) events.push(error);
      if (method !== "Debugger.paused") return;
      events.push(params.data.value);
      send("Debugger.resume");
    };
    return socket;
  }
  const stdout = proc.stdout.text();
  let stderr = "";
  let socket: WebSocket | undefined;
  for await (const chunk of proc.stderr) {
    const url = /ws:\S+(?=\s)/.exec((stderr += Buffer.from(chunk)));
    if (url) socket ??= attach(url[0]);
  }
  socket?.close();
  expect({ stdout: await stdout, events }, stderr).toEqual({ stdout: "unhandled\n", events: ["unhandled"] });
  expect(await proc.exited).toBe(0);
});
