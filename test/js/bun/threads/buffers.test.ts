import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, compileFixture, isASAN, isLinux, isWindows, libcPathForDlopen, tempDir } from "harness";
import { join } from "node:path";
import { cases } from "./buffers-fixture";

// That takes the engine's fault handler.
const memoryGrowsInPlace = !isASAN || bunEnv.ASAN_OPTIONS!.includes("allow_user_segv_handler=1");

function testCase(name: string, title = name, env = {}) {
  const needsPosix = name.startsWith("ffi:");
  // It reads /proc/self/maps.
  const needsLinux = name.startsWith("ffi: a mapping goes");
  const needsGrowthInPlace = name.endsWith("the WebAssembly.Memory that it points into");
  const skip = (isWindows && needsPosix) || (!isLinux && needsLinux) || (!memoryGrowsInPlace && needsGrowthInPlace);
  test.concurrent.skipIf(skip)(title, async () => {
    using dir = tempDir("threads-buffers", {});
    await using proc = Bun.spawn({
      cmd: [bunExe(), "--useJSThreads", join(import.meta.dir, "buffers-fixture.ts"), name],
      env: { ...bunEnv, ...env, LIBC: needsPosix ? libcPathForDlopen() : undefined },
      cwd: String(dir),
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "done\n", stderr: "", exitCode: 0 });
  });
}

for (const name of Object.keys(cases)) {
  testCase(name);
  if (name.includes("another thread's WebAssembly.Memory"))
    testCase(name, `${name}, with useWasmMemoryToBufferAPIs=0`, { BUN_JSC_useWasmMemoryToBufferAPIs: "0" });
}

test.concurrent.each(["1", "0"])("a buffer knows its memory with useWasmMemoryToBufferAPIs=%s", async option => {
  using dir = tempDir("threads-buffers-memory", { contents: "abc" });
  const script = `
    import { heapStats } from "bun:jsc";
    import fs from "node:fs";
    import { promisify } from "node:util";
    const memory = new WebAssembly.Memory({ initial: 1 });
    const read = promisify(fs.read)(fs.openSync("contents"), new Uint8Array(memory.buffer), 0, 3, 0);
    memory.grow(1);
    await read;
    console.log(Buffer.from(memory.buffer, 0, 3).toString());

    // One that is detached does not keep it alive.
    const detached = Array.from({ length: 100 }, () => {
      const memory = new WebAssembly.Memory({ initial: 1 });
      const { buffer } = memory;
      memory.grow(1);
      return buffer;
    });
    Bun.gc(true);
    const alive = heapStats().objectTypeCounts["WebAssembly.Memory"];
    console.log(alive < 50, detached.every(it => it.detached));`;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--useJSThreads", "-e", script],
    env: { ...bunEnv, BUN_JSC_useWasmMemoryToBufferAPIs: option },
    cwd: String(dir),
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "abc\ntrue true\n", stderr: "", exitCode: 0 });
});

test.concurrent.each(["0", "1"])(
  "a stream detaches a view while another thread makes its ArrayBuffer, JIT=%s",
  async jit => {
    const script = `
    const state = { view: new Uint8Array(1), started: false, done: false };
    const thread = new Thread(() => {
      state.started = true;
      while (!state.done) state.view.buffer;
    });
    while (!state.started);
    let attached = 0;
    for (let i = 0; i < 300; i++) {
      new ReadableStream({
        type: "bytes",
        start(controller) {
          const view = (state.view = new Uint8Array(i & 1 ? 16 : 4096));
          for (let spins = 0; spins < i * ${jit === "1" ? 400 : 20}; spins++);
          controller.enqueue(view);
          attached += view.length;
        },
      });
    }
    state.done = true;
    thread.join();
    console.log(attached);`;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "--useJSThreads", "-e", script],
      env: { ...bunEnv, BUN_JSC_useJSThreadsJIT: jit, BUN_JSC_sleepAroundThreadLocks: "8" },
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "0\n", stderr: "", exitCode: 0 });
  },
);

describe.each([
  ["enqueue()", `streamOf({ start: it => it.enqueue(view) }).getReader().read()`],
  ["read(view)", `readInto(view, request => request.respond(request.view.byteLength))`],
  ["respondWithNewView()", `readInto(new Int32Array(size / 4), request => request.respondWithNewView(view))`],
])("%s of a byte stream", (method, take) => {
  // It needs a buffer as long as that of the request.
  const ifResized = method === "respondWithNewView()" ? /resized|same buffer length/ : undefined;
  test.concurrent.each([
    [
      "keeps another thread's last stores to a resizable buffer",
      `const { chunk, steps } = await race(resizable(), view => Atomics.add(view, 0, 1));
       assert.equal(chunk[0], steps);`,
    ],
    [
      "takes all of a buffer that another thread resizes",
      `const length = n => size + [0, 4, 0, -4][n % 4];
       const { chunk, steps } = await race(resizable(), (view, n) => view.buffer.resize(length(n)), ${ifResized});
       assert.deepEqual([chunk.byteLength, chunk.buffer.byteLength], [length(steps), length(steps)]);`,
    ],
    [
      "takes a view while another thread shrinks the rest of the buffer",
      `const length = n => size - (n % 2) * 4;
       const { chunk, steps } = await race(resizable(4), (view, n) => view.buffer.resize(length(n)), ${ifResized});
       assert.deepEqual([chunk.byteLength, chunk.buffer.byteLength], [16, length(steps)]);`,
    ],
    [
      "refuses a view that another thread has put out of bounds",
      `const length = n => (n % 2 ? 8 : size);
       const { chunk, steps } = await race(resizable(4), (view, n) => view.buffer.resize(length(n)), /resized|zero/);
       assert.equal(chunk.buffer.byteLength, length(steps));`,
    ],
    [
      "copies a pinned buffer between another thread's stores",
      `const view = new Int32Array(new ArrayBuffer(size));
       const pinned = promisify(fs.write)(fd, view);
       const { chunk } = await race(view, (view, n) => (Atomics.store(view, 0, n), Atomics.store(view, size / 4 - 1, n)));
       await pinned;
       assert.equal(view.byteLength, size);
       assert([0, 1].includes(chunk[0] - chunk.at(-1)), "torn");`,
    ],
  ])("%s", async (_, round) => {
    using dir = tempDir("threads-buffers-stream", {});
    const script = `
      import assert from "node:assert/strict";
      import fs from "node:fs";
      import { promisify } from "node:util";
      const fd = fs.openSync("out", "w");
      const size = 1 << 18;
      const resizable = length => new Int32Array(new ArrayBuffer(size, { maxByteLength: 2 * size }), 0, length);
      const streamOf = source => new ReadableStream({ type: "bytes", ...source });
      const readInto = (view, answer) => streamOf({ pull: it => answer(it.byobRequest) }).getReader({ mode: "byob" }).read(view);
      // Gives the view to a stream while a thread repeats step(). A view that is refused has to stay usable.
      async function race(view, step, allowedError) {
        const state = { started: false, done: false };
        const thread = new Thread(() => {
          let steps = 0;
          state.started = true;
          try { for (; !state.done; steps++) step(view, steps + 1); }
          catch (error) { if (!view.buffer.detached) throw error; }
          return steps;
        });
        while (!state.started);
        let chunk = view;
        try {
          const { value } = await ${take};
          chunk = new Int32Array(value.buffer, value.byteOffset, value.byteLength / 4);
        } catch (error) {
          if (!allowedError?.test(error.message)) throw error;
        } finally {
          state.done = true;
        }
        return { chunk, steps: thread.join() };
      }
      for (let i = 0; i < 20; i++) { ${round} }
      console.log("done");`;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "--useJSThreads", "-e", script],
      env: bunEnv,
      cwd: String(dir),
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "done\n", stderr: "", exitCode: 0 });
  });
});

test.concurrent.skipIf(isWindows || !Bun.which("cc"))("ffi: close() during another thread's call", async () => {
  using dir = tempDir("threads-dlclose", {
    "wait.c": "int wait_for(volatile int* flags) { flags[0] = 1; while (!flags[1]) {} return 7; }",
    "main.js": `
      const library = require("bun:ffi").dlopen(process.argv[2], { wait_for: { args: ["ptr"], returns: "int" } });
      const flags = new Int32Array(2);
      const thread = new Thread(() => library.symbols.wait_for(flags));
      while (!Atomics.load(flags, 0));
      library.close();
      Atomics.store(flags, 1, 1);
      console.log(thread.join());`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--useJSThreads", "main.js", compileFixture(join(String(dir), "wait.c"))],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "7\n", stderr: "", exitCode: 0 });
});
