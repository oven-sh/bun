import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { attachDebugger, read } from "./debugger";
import { names } from "./jit-host-fixture.js";

const eager = {
  ...bunEnv,
  BUN_JSC_useJSThreadsJIT: "1",
  BUN_JSC_fireNoThreadsWatchpointAtStart: "1",
  BUN_JSC_useConcurrentJIT: "0",
  BUN_JSC_thresholdForJITAfterWarmUp: "50",
  BUN_JSC_thresholdForOptimizeAfterWarmUp: "100",
  BUN_JSC_thresholdForFTLOptimizeAfterWarmUp: "1000",
};

describe.concurrent.each([
  ["DFG", { ...eager, BUN_JSC_useFTLJIT: "0" }],
  ["FTL", eager],
])("%s", (_, env) => {
  test.each(names)("%s", async name => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "--useJSThreads", join(import.meta.dir, "jit-host-fixture.js"), name],
      env,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "done\n", stderr: "", exitCode: 0 });
  });

  test.each(["main", "thread"])("a breakpoint in a function that %s optimized first pauses only main", async first => {
    using dir = tempDir("threads-jit-debugger", {
      "main.js": `
        import { noInline, numberOfDFGCompiles } from "bun:jsc";
        function work(who) {
          const list = [who];
          return list;
        }
        noInline(work);
        function optimize(who) {
          for (let i = 0; i < 2000; i++) work(who);
          return numberOfDFGCompiles(work);
        }
        globalThis.state = { rounds: 0 };
        if (${first === "thread"}) new Thread(() => optimize("thread")).join();
        const compiles = optimize("main");
        new Thread(() => {
          for (;;) {
            optimize("thread");
            if (state.rounds && ++state.rounds === 5) console.log("went on");
          }
        });
        setInterval(optimize, 1, "main");
        console.log("compiles:", compiles);
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "--useJSThreads", "--inspect=127.0.0.1:0", "main.js"],
      cwd: String(dir),
      env,
      stderr: "pipe",
    });
    const [url, compiles] = await Promise.all([read(proc.stderr, /ws:\S+(?=\s)/), read(proc.stdout, /\d+(?=\s)/)]);
    expect(compiles).toBe("1");

    const { send, receive } = await attachDebugger(url);
    let paused = receive("Debugger.paused");
    await send("Debugger.enable");
    await send("Debugger.setBreakpointsActive", { active: true });
    await send("Debugger.setBreakpointByUrl", { urlRegex: "main\\.js$", lineNumber: 2 });
    expect((await paused).callFrames[0].functionName).toBe("work");

    paused = receive("Debugger.paused");
    await send("Debugger.stepOver");
    const [{ callFrameId }] = (await paused).callFrames;
    const expression = "state.rounds = 1, list[0]";
    const { result } = await send("Debugger.evaluateOnCallFrame", { callFrameId, expression });
    expect([result.value, await read(proc.stdout, /went on/)]).toEqual(["main", "went on"]);
  });
});

test.concurrent.each(["0", "1"])("a native function with a breakpoint throws on a thread, JIT %s", async jit => {
  const source = `
    // The debugger only sees a native function that the main thread is the first to use.
    globalThis.parse = JSON.parse;
    globalThis.start = () => {
      new Thread(() => {
        let caught = 0;
        for (let i = 0; i < 2000; i++) {
          try { JSON.parse("{"); caught = NaN; } catch { caught++; }
        }
        return caught;
      }).asyncJoin().catch(String).then(function report(caught) {
        console.log("caught", caught);
        JSON.parse("1");
      });
    };
    setInterval(() => {}, 1000);
    console.log("ready");`;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--useJSThreads", "--inspect=127.0.0.1:0", "-e", source],
    env: { ...eager, BUN_JSC_useJSThreadsJIT: jit },
    stderr: "pipe",
  });
  const [url] = await Promise.all([read(proc.stderr, /ws:\S+(?=\s)/), read(proc.stdout, /ready/)]);
  const { send, receive } = await attachDebugger(url);
  const paused = jit === "1" && receive("Debugger.paused");
  await send("Debugger.enable");
  await send("Debugger.setBreakpointsActive", { active: true });
  await send("Debugger.addSymbolicBreakpoint", { symbol: "parse" });
  await send("Runtime.evaluate", { expression: "start()" });
  expect(await read(proc.stdout, /caught.*(?=\n)/)).toBe("caught 2000");
  if (paused) expect((await paused).reason).toBe("FunctionCall");
});

test.concurrent("breakpoints on native functions come and go while threads call them", async () => {
  const source = `
    globalThis.used = [Map, JSON.parse];
    globalThis.state = { isDone: false };
    const threads = [1, 2, 3].map(() => new Thread(() => {
      // Neither is inlined through a proxy.
      const [Constructor, parse] = used.map(target => new Proxy(target, {}));
      while (!state.isDone) new Constructor().set(1, parse("1"));
    }).asyncJoin());
    Promise.all(threads).then(() => console.log("done"));
    setInterval(() => {}, 1000);
    console.log("ready");`;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--useJSThreads", "--inspect=127.0.0.1:0", "-e", source],
    env: eager,
    stderr: "pipe",
  });
  const [url] = await Promise.all([read(proc.stderr, /ws:\S+(?=\s)/), read(proc.stdout, /ready/)]);
  const { send } = await attachDebugger(url);
  await send("Debugger.enable");
  const breakpoint = { symbol: "^(Map|parse)$", isRegex: true };
  for (let i = 0; i < 20; i++) {
    expect(await send("Debugger.addSymbolicBreakpoint", breakpoint)).toEqual({});
    expect(await send("Debugger.removeSymbolicBreakpoint", breakpoint)).toEqual({});
  }
  await send("Debugger.addSymbolicBreakpoint", breakpoint);
  await send("Debugger.disable");
  await send("Runtime.evaluate", { expression: "state.isDone = true" });
  expect(await read(proc.stdout, /done/)).toBe("done");
});

// Such code has no polls where traps come by a signal. Windows always polls.
describe.concurrent.each([
  ["DFG", { BUN_JSC_useFTLJIT: "0" }],
  ["FTL", {}],
  ["FTL with polls", { BUN_JSC_usePollingTraps: "1" }],
])("before the first thread, %s", (_, options) => {
  const env = { ...eager, ...options, BUN_JSC_fireNoThreadsWatchpointAtStart: "0" };
  const spin = `
    function spin(step) { for (let i = 0; i < 100; i += step); }
    require("bun:jsc").noInline(spin);
    for (let i = 0; i < 2000; i++) spin(1);
    require("node:assert").equal(require("bun:jsc").numberOfDFGCompiles(spin) % 1e6 > 0, true);`;

  test("a timeout and terminate() end an optimized loop", async () => {
    using dir = tempDir("threads-jit-no-polls", {
      "worker.js": `${spin} postMessage(0); spin(0);`,
      "main.js": `${spin}
        try {
          require("node:vm").runInNewContext("spin(0)", { spin }, { timeout: 10 });
        } catch (error) {
          console.log(error.code);
        }
        const worker = new Worker("./worker.js");
        worker.onmessage = () => worker.terminate();
        worker.addEventListener("close", () => console.log(new Thread(() => "closed").join()));`,
    });
    await using proc = Bun.spawn({ cmd: [bunExe(), "--useJSThreads", "main.js"], cwd: String(dir), env });
    expect(await proc.stdout.text()).toBe("ERR_SCRIPT_EXECUTION_TIMEOUT\nclosed\n");
    expect(await proc.exited).toBe(0);
  });

  test.each(["start(state)", "inlined(state)", "state.getter", "[state].forEach(start)"])(
    "%s starts it under a hot frame",
    async statement => {
      const source = `
      import { noInline, numberOfDFGCompiles, reoptimizationRetryCount } from "bun:jsc";
      class State {
        list = [];
        constructor(turns, stop) { this.turns = turns; this.stop = stop; }
        get getter() { return start(this); }
      }
      let other, retries;
      function start(state) {
        if (state.stop) return;
        const before = reoptimizationRetryCount(hot), gate = { isOpen: false };
        other = new Thread(() => {
          Atomics.store(gate, "isOpen", true);
          for (let i = 0; i < state.turns; i++) state.list.push(i);
          state.stop = true;
        });
        retries = reoptimizationRetryCount(hot) - before;
        while (!Atomics.load(gate, "isOpen"));
      }
      const inlined = state => [start(state)];
      // If it went on in the same code, it would lose elements and never see the flag.
      function hot(state) {
        globalThis.sink = ${statement};
        for (let i = 0; i < state.turns; i++) state.list.push(i);
        for (let i = 0; !state.stop | (i < 2); i = Math.min(i + 1, 2));
      }
      noInline(start);
      noInline(hot);
      function optimize() {
        for (let i = 0; i < 3000; i++) hot(new State(3, true));
        return numberOfDFGCompiles(hot);
      }
      const compiles = optimize();
      const state = new State(50000, false);
      hot(state);
      other.join();
      console.log(JSON.stringify({ length: state.list.length, retries, wasCompiled: compiles > 0, isCompiledAgain: optimize() > compiles }));`;
      await using proc = Bun.spawn({ cmd: [bunExe(), "--useJSThreads", "-e", source], env });
      expect(await proc.stdout.json()).toEqual({
        length: 100000,
        retries: 0,
        wasCompiled: true,
        isCompiledAgain: true,
      });
      expect(await proc.exited).toBe(0);
    },
  );
});
