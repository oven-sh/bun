import { expect, test } from "bun:test";
import { bunEnv, bunExe, compileFixture, isWindows, libcPathForDlopen, tempDir } from "harness";
import { join } from "node:path";
import { cases } from "./buffers-fixture";

function testCase(name: string, title = name, env = {}) {
  const needsPosix = name.startsWith("ffi:");
  test.concurrent.skipIf(isWindows && needsPosix)(title, async () => {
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

test.concurrent("a stream detaches a view while another thread makes its ArrayBuffer", async () => {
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
          for (let spins = 0; spins < i * 20; spins++);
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
    env: { ...bunEnv, BUN_JSC_sleepAroundThreadLocks: "8" },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "0\n", stderr: "", exitCode: 0 });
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
