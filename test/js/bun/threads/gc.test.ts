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
