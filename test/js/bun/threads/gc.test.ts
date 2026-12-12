import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isWindows, tempDir } from "harness";
import { join } from "node:path";

const fixture = join(import.meta.dir, "gc-fixture.ts");

const cases = [
  "statistics count the objects of every thread",
  "heap snapshots have the objects of every thread",
  "a thread that waits in its event loop frees its dead objects",
  "threads collect while the main thread waits in its event loop",
  "an error keeps its stack when its function has been collected",
  "the callbacks for one thread's heap run in collections that another conducts",
  "the sampling profiler sees a function that another thread has made",
  "precise coverage has a script that only another thread has run",
  "Workers end while their threads collect",
];

async function run(...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

const ok = { stdout: "ok\n", stderr: "", exitCode: 0 };

describe("bun --useJSThreads", () => {
  test.concurrent.each(cases)("%s", async name => {
    expect(await run(bunExe(), "--useJSThreads", fixture, name)).toEqual(ok);
  });
});

describe("bun compile", () => {
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-gc", {});
    executable = join(String(dir), isWindows ? "gc.exe" : "gc");
    expect(await run(bunExe(), "compile", fixture, "--outfile", executable)).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  test.concurrent.each(cases)("%s", async name => {
    // With ASAN a compiled program keeps dead cells poisoned until the next collection.
    expect(await run(executable, name, ...(isASAN ? ["keeps dead cells"] : []))).toEqual(ok);
  });
});

test.concurrent("a debugger that attaches late pauses the main thread, and the others go on collecting", async () => {
  using dir = tempDir("threads-debugger", {
    "main.js": `
      function work(who) {
        debugger;
        return [who];
      }
      globalThis.state = { collections: 0 };
      work("main");
      new Thread(() => {
        for (;;) {
          work("thread");
          Bun.gc(true);
          if (state.collections && ++state.collections === 5) console.log("collected");
        }
      });
      setInterval(work, 1, "main");
      console.log("ready");
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--useJSThreads", "--inspect=127.0.0.1:0", "main.js"],
    cwd: String(dir),
    env: bunEnv,
    stderr: "pipe",
  });
  async function read(stream: ReadableStream<Uint8Array>, pattern: RegExp) {
    let text = "";
    for await (const chunk of stream.values({ preventCancel: true })) {
      const match = pattern.exec((text += Buffer.from(chunk)));
      if (match) return match[0];
    }
    throw new Error(`No ${pattern} in: ${text}`);
  }
  const [url] = await Promise.all([read(proc.stderr, /ws:\S+(?=\s)/), read(proc.stdout, /ready/)]);

  const socket = new WebSocket(url);
  const waiters = new Map<number | string, (message: any) => void>();
  const closed = new Promise<never>((_, reject) => (socket.onclose = () => reject(new Error("The socket closed"))));
  const receive = (key: number | string) => Promise.race([new Promise<any>(r => waiters.set(key, r)), closed]);
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    waiters.get(message.id ?? message.method)?.(message.result ?? message.params);
  };
  let id = 0;
  function send(method: string, params = {}) {
    socket.send(JSON.stringify({ id: ++id, method, params }));
    return receive(id);
  }
  await Promise.race([new Promise(resolve => (socket.onopen = resolve)), closed]);

  const paused = receive("Debugger.paused");
  await send("Debugger.enable");
  await send("Debugger.setBreakpointsActive", { active: true });
  await send("Debugger.setPauseOnDebuggerStatements", { enabled: true });
  const [{ callFrameId, functionName }] = (await paused).callFrames;
  const { result } = await send("Debugger.evaluateOnCallFrame", {
    callFrameId,
    expression: "state.collections = 1, who",
  });
  expect([functionName, result.value, await read(proc.stdout, /collected/)]).toEqual(["work", "main", "collected"]);
});

test("a thread that never waits sweeps a large heap in pieces", async () => {
  const program = /* js */ `
    import { fullGC, heapStats } from "bun:jsc";
    // This counts towards the size of the heap. In a small one, threads give back their blocks earlier.
    const buffer = new ArrayBuffer(100 << 20);
    const sizeOfBlocks = () => heapStats().heapCapacity - buffer.byteLength;
    const state = { isBuilt: false, isDone: false };
    const build = () => Array.from({ length: 40_000 }, (_, i) => new Array(500).fill(i)).length;
    const makeGarbage = () => {
      for (let i = 0; i < 10_000; i++) globalThis.last = [i, i + 1];
    };
    const thread = new Thread(() => {
      build();
      Atomics.store(state, "isBuilt", true);
      while (!Atomics.load(state, "isDone")) makeGarbage();
    });
    while (!Atomics.load(state, "isBuilt")) makeGarbage();
    const largest = sizeOfBlocks();
    fullGC();
    // Eden gets as large as what the last one has freed.
    fullGC();
    console.error("begin");
    while (sizeOfBlocks() > largest / 2) makeGarbage();
    console.error("end");
    Atomics.store(state, "isDone", true);
    thread.join();
    console.log(largest > 100 << 20);
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--useJSThreads", "-e", program],
    env: { ...bunEnv, BUN_JSC_logGC: "1", BUN_OPTIONS: "" },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout).toBe("true\n");
  const log = stderr.split(/^.*begin$|^.*end$/m)[1];
  expect(log).toContain("START");
  expect(log).not.toContain("Full sweep");
  expect(exitCode).toBe(0);
});

test("threads run while a full collection that their allocations have started is marking", async () => {
  // One long list, which more markers do not make shorter.
  const program = /* js */ `
    globalThis.list = null;
    for (let i = 0; i < 300_000; i++) list = { next: list };
    function allocate() {
      const kept = new Array(4000);
      for (let i = 0; ; i++) kept[i % kept.length] = new Array(600).fill(i);
    }
    new Thread(allocate);
    new Thread(allocate);
    console.error("threads have started");
    allocate();
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--useJSThreads", "-e", program],
    env: { ...bunEnv, BUN_JSC_logGC: "1" },
    stderr: "pipe",
  });
  let log = "";
  let pauses: string[] = [];
  for await (const chunk of proc.stderr.pipeThrough(new TextDecoderStream())) {
    log += chunk;
    // The log of a pause ends in "...]" if the collection goes on behind it.
    const firstPauses = (log.split("threads have started")[1] ?? "").matchAll(/FullCollection.*?(\.\.\.\]|END\])/gs);
    pauses = Array.from(firstPauses, match => match[1]);
    if (pauses.includes("...]") || pauses.length >= 20) break;
  }
  expect(pauses).toContain("...]");
}, 60_000);

// Without threads, JavaScriptCore stops the program every other millisecond while it marks on fewer than four cores.
test.concurrent.each([1, 2, 3])("threads on %d cores are not stopped while the markers have work", async cores => {
  // One long list, which more markers do not make shorter.
  const program = /* js */ `
    globalThis.list = null;
    for (let i = 0; i < 1_000_000; i++) list = { next: list };
    const state = new Int32Array(1);
    const thread = new Thread(() => {
      Atomics.store(state, 0, 1);
      while (Atomics.load(state, 0) === 1);
    });
    while (!Atomics.load(state, 0));
    Bun.gc(true);
    console.error("<collections>");
    for (let i = 0; i < 4; i++) Bun.gc(true);
    console.error("<collections>");
    Atomics.store(state, 0, 2);
    thread.join();
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--useJSThreads", "-e", program],
    env: { ...bunEnv, WTF_numberOfProcessorCores: `${cores}`, BUN_JSC_logGC: "1", BUN_JSC_minimumGCPauseMS: "0.01" },
    stderr: "pipe",
  });
  const [log, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  // A pause that finds no work left starts with the constraints, "i#". Any other logs the sizes of the mark stacks.
  const laterPauses = log.split("<collections>")[1].matchAll(/\.\.\.\].*? b=\d+ (i#|\d+\+\d+)/gs);
  const starts = Array.from(laterPauses, match => match[1]);
  expect(starts).not.toBeEmpty();
  expect(starts.filter(start => start !== "i#")).toEqual([]);
  expect(exitCode).toBe(0);
});

describe.each(["bun --useJSThreads", "bun compile"])("marking between pauses in %s", mode => {
  const fixture = join(import.meta.dir, "gc-marking-fixture.ts");
  const isCompiled = mode === "bun compile";
  let dir: ReturnType<typeof tempDir>;
  let cmd = [bunExe(), "--useJSThreads", fixture];

  beforeAll(async () => {
    dir = tempDir("threads-gc-marking", {});
    if (!isCompiled) return;
    cmd = [join(String(dir), isWindows ? "marking.exe" : "marking")];
    expect(await run(bunExe(), "compile", fixture, "--outfile", cmd[0])).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  async function runOnCores(name: string, cores: number, options: Record<string, string>) {
    await using proc = Bun.spawn({
      cmd: [...cmd, name, isCompiled ? "4000" : "1200"],
      env: {
        ...bunEnv,
        WTF_numberOfProcessorCores: `${cores}`,
        BUN_JSC_numberOfGCMarkers: "4",
        BUN_JSC_gcMaxHeapSize: "8000000",
        BUN_JSC_concurrentGCMaxHeadroom: "8",
        BUN_JSC_minimumGCPauseMS: "0.01",
        BUN_JSC_scribbleFreeCells: "1",
        ...options,
      },
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }

  const names = [
    "cells of other threads on a stack",
    "cells in one that another thread has remembered",
    "cells in storage that grows",
    "keys that were joined before",
  ];
  describe.each([
    [2, "verifyGC"],
    [4, "verifyGC"],
    [4, "collectContinuously"],
    [16, "verifyGC"],
  ])("on %d cores with %s", (cores, option) => {
    test.concurrent.each(names)("%s stay alive", async name => {
      const result = await runOnCores(name, cores, { ["BUN_JSC_" + option]: "1" });
      expect(result).toEqual({ stdout: "[0,0,0,0]\n", stderr: "", exitCode: 0 });
    });
  });

  // One that had no cells used to take the shared mark stacks apart while the last pause was reading them.
  test.concurrent.each([2, 4])("markers beyond %d cores step back while they have no work", async cores => {
    const options = { BUN_JSC_collectContinuously: "1", BUN_JSC_numberOfGCMarkers: "8" };
    expect(await runOnCores(names[1], cores, options)).toEqual({ stdout: "[0,0,0,0]\n", stderr: "", exitCode: 0 });
  });

  test.concurrent.each([
    [2, "mark as they allocate", /assists=[0.]*[1-9]/],
    [16, "hand over their roots without marking", /rounds=[1-9]\d* assists=[0.]+ms/],
  ])("on %d cores, four threads %s", async (cores, _, pattern) => {
    // These collections start long before eden is full, so the threads do not mark merely because the markers are behind.
    const options = { BUN_JSC_logGC: "1", BUN_JSC_collectContinuously: "1", BUN_JSC_gcMaxHeapSize: "0" };
    const { stdout, stderr, exitCode } = await runOnCores("large lists", cores, options);
    expect(stdout).toBe("[0,0,0,0]\n");
    expect(stderr.match(/rounds=\d+ assists=[\d.]+ms/g) ?? []).toContainEqual(expect.stringMatching(pattern));
    expect(exitCode).toBe(0);
  });
});

describe.each(["bun --useJSThreads", "bun compile"])("marking while events are served in %s", mode => {
  const fixture = join(import.meta.dir, "gc-serving-fixture.ts");
  let dir: ReturnType<typeof tempDir>;
  let cmd = [bunExe(), "--useJSThreads", fixture];

  beforeAll(async () => {
    dir = tempDir("threads-gc-serving", {});
    if (mode !== "bun compile") return;
    cmd = [join(String(dir), isWindows ? "serving.exe" : "serving")];
    expect(await run(bunExe(), "compile", fixture, "--outfile", cmd[0])).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  function start(name: string, turns: number, options: Record<string, string>) {
    return Bun.spawn({
      cmd: [...cmd, name, `${turns}`],
      env: {
        ...bunEnv,
        WTF_numberOfProcessorCores: "4",
        BUN_JSC_numberOfGCMarkers: "4",
        BUN_JSC_gcMaxHeapSize: "8000000",
        BUN_JSC_concurrentGCMaxHeadroom: "8",
        BUN_JSC_minimumGCPauseMS: "0.01",
        BUN_JSC_scribbleFreeCells: "1",
        ...options,
      },
      stderr: "pipe",
    });
  }

  describe.each([
    ["eden collections", "1"],
    ["full collections", "0"],
  ])("long arrays in %s", (_, BUN_JSC_useGenerationalGC) => {
    const names = ["new cells", "cells from other arrays", "pushed cells", "more cells than a log takes"];
    test.concurrent.each(names)("keep %s alive", async name => {
      await using proc = start(name, 200, { BUN_JSC_verifyGC: "1", BUN_JSC_useGenerationalGC });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr, exitCode }).toEqual({ stdout: "[0,0,0,0]\n", stderr: "", exitCode: 0 });
    });
  });

  test.concurrent("an event loop marks instead of waiting", async () => {
    await using proc = start("new cells", 10_000, { BUN_JSC_logGC: "1", BUN_JSC_useGenerationalGC: "0" });
    const pattern = /idle=[0.]*[1-9]/;
    let log = "";
    for await (const chunk of proc.stderr) {
      log = log.slice(-100) + Buffer.from(chunk).toString();
      if (pattern.test(log)) break;
    }
    expect(log).toMatch(pattern);
  });
});

test("marking is paced for a server that is too busy to wait often", async () => {
  const program = /* js */ `
    globalThis.list = null;
    for (let i = 0; i < 100_000; i++) list = { next: list };
    new Thread(() => {}).join();
    const server = Bun.serve({
      port: 0,
      fetch() {
        Bun.sleepSync(2);
        return new Response();
      },
    });
    console.log(server.url.href);
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--useJSThreads", "-e", program],
    env: {
      ...bunEnv,
      BUN_JSC_logGC: "1",
      BUN_JSC_collectContinuously: "1",
      BUN_JSC_collectContinuouslyPeriodMS: "100",
      BUN_JSC_useGenerationalGC: "0",
      BUN_JSC_minimumGCPauseMS: "0.01",
    },
    stderr: "pipe",
  });
  // Only a group that serves events logs its idle time.
  let isPaced = false;
  async function readLog() {
    let log = "";
    for await (const chunk of proc.stderr) {
      log = log.slice(-100) + Buffer.from(chunk).toString();
      isPaced ||= log.includes("idle=");
    }
  }
  const endOfLog = readLog();
  const url = Buffer.from((await proc.stdout.getReader().read()).value!).toString();
  async function ask() {
    for (let i = 0; i < 30 && !isPaced; i++) await (await fetch(url)).bytes();
  }
  await Promise.all(Array.from({ length: 64 }, ask));
  proc.kill();
  await endOfLog;
  expect(isPaced).toBe(true);
});
