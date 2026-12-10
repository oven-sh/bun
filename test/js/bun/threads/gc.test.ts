import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";

test.concurrent.each([
  "statistics count the objects of every thread",
  "heap snapshots have the objects of every thread",
  "a thread that waits in its event loop frees its dead objects",
  "threads collect while the main thread waits in its event loop",
  "an error keeps its stack when its function has been collected",
  "the sampling profiler sees a function that another thread has made",
  "precise coverage has a script that only another thread has run",
  "Workers end while their threads collect",
])("%s", async name => {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--useJSThreads", join(import.meta.dir, "gc-fixture.ts"), name],
    env: bunEnv,
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "ok\n", stderr: "", exitCode: 0 });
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
