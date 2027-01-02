import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { once } from "node:events";
import { Worker } from "node:worker_threads";

// A JS pull() that returns undefined used to go through promiseResolvedWith + performPromiseThen,
// allocating a wrapper JSPromise per chunk. callPullIfNeeded now queues the fulfilled handler
// directly, so only reader.read()'s own result promise remains per chunk.
describe.each(["default", "bytes"] as const)("pull() sync fast path (%s controller)", kind => {
  test("no wrapper promise allocated per chunk", async () => {
    const src = `
      const { heapStats } = require("bun:jsc");
      const READS = 4000;
      async function drain() {
        let i = 0;
        const rs = new ReadableStream({
          ${kind === "bytes" ? 'type: "bytes",' : ""}
          pull(c) {
            if (i++ < READS) c.enqueue(new Uint8Array(1));
            else c.close();
          },
        });
        const reader = rs.getReader();
        while (!(await reader.read()).done) {}
      }
      await drain();
      Bun.gc(true);
      const before = heapStats().objectTypeCounts.Promise || 0;
      await drain();
      const after = heapStats().objectTypeCounts.Promise || 0;
      console.log(JSON.stringify({ delta: after - before, reads: READS }));
    `;
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", src], env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const { delta, reads } = JSON.parse(stdout.trim());
    // Old path: ~2*reads (wrapper + its resolve-chain). Fast path: ~1*reads (read()'s own).
    expect({ belowThreshold: delta < reads * 1.5, stderr, exitCode }).toEqual({
      belowThreshold: true,
      stderr: "",
      exitCode: 0,
    });
  });

  test("many-chunk Response(stream).arrayBuffer() does not overflow the stack", async () => {
    const N = 20000;
    const src = `
      let i = 0;
      const stream = new ReadableStream({
        ${kind === "bytes" ? 'type: "bytes",' : ""}
        pull(c) {
          if (i++ < ${N}) c.enqueue(new Uint8Array([1]));
          else c.close();
        },
      });
      console.log((await new Response(stream).arrayBuffer()).byteLength);
    `;
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", src], env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({ stdout: String(N), stderr: "", exitCode: 0 });
  });

  // callPullIfNeeded must not spin synchronously: a pull() that always enqueues would pin
  // a sync re-pull loop at 100% CPU and never return from read(). The microtask-deferred
  // re-pull lets read() resolve, then cancel() stops the fill and the process exits.
  test("re-pull after a sync enqueue is not a synchronous loop", async () => {
    const src = `
      const rs = new ReadableStream({
        ${kind === "bytes" ? 'type: "bytes",' : ""}
        pull(c) { c.enqueue(new Uint8Array(1)); },
      });
      const reader = rs.getReader();
      const { done } = await reader.read();
      await reader.cancel();
      console.log(done ? "bad" : "ok");
    `;
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", src], env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({ stdout: "ok", stderr: "", exitCode: 0 });
  });
});

// writableStreamDefaultControllerProcessWrite wrapped each sink write() return in a new
// JSPromise + performPromiseThen. The sync fast path queues onWSSinkWriteFulfilled directly,
// so only writer.write()'s own request promise remains per chunk.
test("writer.write() with a sync sink does not allocate a wrapper promise per chunk", async () => {
  const src = `
    const { heapStats } = require("bun:jsc");
    const WRITES = 4000;
    async function drain() {
      const ws = new WritableStream({ write() {} });
      const writer = ws.getWriter();
      for (let i = 0; i < WRITES; i++) await writer.write(i);
      await writer.close();
    }
    await drain();
    Bun.gc(true);
    const before = heapStats().objectTypeCounts.Promise || 0;
    await drain();
    const after = heapStats().objectTypeCounts.Promise || 0;
    console.log(JSON.stringify({ delta: after - before, writes: WRITES }));
  `;
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", src], env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const { delta, writes } = JSON.parse(stdout.trim());
  // Only writer.write()'s own request promise (~1/write); the old path also allocated the
  // sink-write wrapper and a fresh readyPromise on each backpressure flip (~3/write).
  expect({ belowThreshold: delta < writes * 1.5, stderr, exitCode }).toEqual({
    belowThreshold: true,
    stderr: "",
    exitCode: 0,
  });
});

describe.concurrent("the job that writes a piped chunk", () => {
  // send() queues the job at once, and resolves to whether it ran with a call frame.
  const prelude = `
    const session = new (require("node:inspector").Session)();
    let controller, hadFrame;
    const sink = new WritableStream({
      write(work) {
        hadFrame = new Error().stack.includes("onPipeChunkDeferredWrite");
        work?.();
      },
    });
    new ReadableStream({ start: it => void (controller = it) }).pipeTo(sink);
    const turn = () => new Promise(resolve => setImmediate(resolve));
    const send = work => ((hadFrame = undefined), controller.enqueue(work), turn().then(() => hadFrame));
    const post = method => new Promise((resolve, reject) => session.post(method, (e, it) => (e ? reject(e) : resolve(it))));
    await turn();
  `;
  async function expectOutput(flags: string[], src: string, expected: string) {
    using dir = tempDir("stream-jobs", {});
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...flags, "-e", prelude + src],
      env: { ...bunEnv, BUN_JSC_showPrivateScriptsInStackTraces: "1" },
      cwd: String(dir),
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: expected + "\n", stderr: "", exitCode: 0 });
  }

  test.each([
    ["a profiler", `post("Profiler.enable"); post("Profiler.start");`],
    ["a debugger", `post("Debugger.enable");`],
  ])("gets a call frame once %s starts, even if it was queued before", (_, start) => {
    const src = `
      const before = await send();
      const queued = send();
      session.connect();
      ${start}
      console.log(before, await queued, await send());
      session.disconnect();
    `;
    return expectOutput([], src, "false true true");
  });

  test("has a call frame with --cpu-prof", () => expectOutput(["--cpu-prof"], `console.log(await send());`, "true"));

  test("is in a profile that starts in the middle of the stream", () => {
    const src = `
      await send();
      session.connect();
      await post("Profiler.enable");
      let names;
      do {
        await post("Profiler.start");
        await send(function busy() {
          for (const end = performance.now() + 10; performance.now() < end; );
        });
        names = (await post("Profiler.stop")).profile.nodes.map(node => node.callFrame.functionName);
      } while (!names.includes("busy"));
      console.log(names.includes("onPipeChunkDeferredWrite"));
    `;
    return expectOutput([], src, "true");
  });

  test("runs in the async context it was queued in, with or without a call frame", () => {
    const src = `
      const storage = new (require("node:async_hooks").AsyncLocalStorage)();
      const seen = [];
      const sendIn = store => storage.run(store, send, () => seen.push(storage.getStore()));
      await sendIn("before");
      const queued = sendIn("queued");
      session.connect();
      post("Profiler.enable");
      post("Profiler.start");
      await queued;
      await sendIn("after");
      console.log(...seen);
    `;
    return expectOutput([], src, "before queued after");
  });

  test.each(["", "for (;;);"])("ends with its Worker, whose sink runs %p", async body => {
    await using worker = new Worker(
      `let count = 0;
       function write() {
         if (++count !== 3) return;
         require("node:worker_threads").parentPort.postMessage("writing");
         ${body}
       }
       new ReadableStream({ pull: it => it.enqueue(1) }, { highWaterMark: 0 }).pipeTo(new WritableStream({ write }));`,
      { eval: true },
    );
    await once(worker, "message");
    expect(await worker.terminate()).toBe(1);
  });
});
