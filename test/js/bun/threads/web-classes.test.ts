import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isLinux, isWindows, libcPathForDlopen, tempDir } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { names } from "./web-classes-fixture.js";

const fixture = join(import.meta.dir, "web-classes-fixture.js");
const passed = { stdout: "done\n", stderr: "", exitCode: 0 };

const preempted = {
  BUN_JSC_jsThreadCarriers: "1",
  BUN_JSC_jsThreadSpareCarriers: "0",
  BUN_JSC_jsThreadTimeSlice: "50",
  BUN_JSC_jsThreadsPreemptAtPolls: "1000",
};

async function run(cmd: string[], env: Record<string, string> = {}) {
  using dir = tempDir("threads-web-classes", {});
  await using proc = Bun.spawn({
    cmd,
    cwd: String(dir),
    env: { ...bunEnv, ...env, STEPS: isDebug || isASAN ? "200" : "2000" },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

describe("bun --useJSThreads", () => {
  test.concurrent.each(names)("%s", async name => {
    expect(await run([bunExe(), "--useJSThreads", fixture, name])).toEqual(passed);
  });

  describe.each([
    ["a record is read under its lock", `new Headers({ a: "b" }), new URLSearchParams({ a: "b" })`],
    [
      "an invalid expires is printed without the lock of the cookie",
      `assert.throws(() => (new Bun.Cookie("a", "b").expires = new Blob()), { code: "ERR_INVALID_ARG_VALUE" })`,
    ],
  ])("%s", (_, code) => {
    const cmd = [bunExe(), "--useJSThreads", "-e", `${code}; console.log("done")`];
    test.concurrent.each(["0", "1"])("JIT=%s", async jit => {
      expect(await run(cmd, { BUN_JSC_validateCellLocks: "1", BUN_JSC_useJSThreadsJIT: jit })).toEqual(passed);
    });
  });

  // An outdated stat is too rare to wait for, so the Threads find another file at the same path.
  // A container's seccomp filter can refuse unshare().
  const canUnshare = isLinux && !/Seccomp:\s*2/.test(readFileSync("/proc/self/status", "utf8"));
  test.skipIf(!canUnshare)("the size of a Bun.file() is not what another thread has seen", async () => {
    const code = `
      const CLONE_FS = 0x200;
      const { unshare, chdir } = require("bun:ffi").dlopen(${JSON.stringify(libcPathForDlopen())}, {
        unshare: { args: ["int"], returns: "int" },
        chdir: { args: ["ptr"], returns: "int" },
      }).symbols;
      await Bun.write("file", "new text");
      await Bun.write("old/file", "text");
      const [file, state] = [Bun.file("/proc/thread-self/cwd/file"), { started: 0, isOver: false }];
      const old = Buffer.from(path.resolve("old") + "\\0");
      const ask = whole => {
        assert.deepEqual([unshare(CLONE_FS), chdir(old)], [0, 0]);
        Atomics.add(state, "started", 1);
        while (!Atomics.load(state, "isOver")) whole.slice().size;
      };
      for (let i = 0; i < 3; i++) new Thread(ask, file.slice());
      while (Atomics.load(state, "started") < 3) await Bun.sleep(1);
      for (const end = performance.now() + 1000; performance.now() < end;) assert.equal(file.slice().size, 8);
      Atomics.store(state, "isOver", true);
      console.log("done");`;
    expect(await run([bunExe(), "--useJSThreads", "-e", code], { BUN_JSC_jsThreadCarriers: "8" })).toEqual(passed);
  });

  // The reader has to lose its core to the writer between two loads, and only ASAN notices.
  test.skipIf(!isASAN || !isLinux || !Bun.which("taskset")).each([
    ["FormData.from()", 4000, `for (let i = 0; i < 100; i++) FormData.from(file);`],
    ["a TLS option", 500, `assert.throws(() => Bun.listen(options), /is not a valid BunFile/);`],
  ])(
    "%s reads a Bun.file() whose store a write replaces",
    async (_, milliseconds, read) => {
      const code = `
        fs.writeFileSync("file", "text");
        const file = Bun.file(Buffer.from(Buffer.alloc(200, "./") + "file"));
        const tls = { ca: [...Array(50).fill(file), new Blob(["text"])] };
        const options = { hostname: "127.0.0.1", port: 0, tls, socket: { data() {} } };
        const locked = new ReadableStream();
        locked.getReader();
        assert.equal(file.size, 4);
        fs.appendFileSync("file", "s");
        await assert.rejects(file.write(locked));
        assert.equal(file.size, 5, "a refused write replaces the store");

        const state = { hasRead: false, isOver: false };
        const reader = new Thread(() => {
          do {
            ${read}
            Atomics.store(state, "hasRead", true);
            Atomics.notify(state, "hasRead");
          } while (!Atomics.load(state, "isOver"));
        });
        Atomics.wait(state, "hasRead", false);
        for (const end = performance.now() + ${milliseconds}; performance.now() < end;) {
          Atomics.wait(state, "isOver", false, 0.02);
          file.size;
          await file.write(locked).catch(() => {});
        }
        Atomics.store(state, "isOver", true);
        reader.join();
        console.log("done");`;
      const [, core] = /Cpus_allowed_list:\s*(\d+)/.exec(readFileSync("/proc/self/status", "utf8"))!;
      const cmd = ["taskset", "-c", core, bunExe(), "--useJSThreads", "-e", code];
      expect(await run(cmd, { BUN_JSC_jsThreadCarriers: "8" })).toEqual(passed);
    },
    30_000,
  );
});

describe("bun compile", () => {
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-web-classes-compiled", {});
    executable = join(String(dir), isWindows ? "web-classes.exe" : "web-classes");
    expect(await run([bunExe(), "compile", fixture, "--outfile", executable])).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  test.concurrent.each(names)("%s", async name => {
    expect(await run([executable, name])).toEqual(passed);
  });

  test.concurrent.each(names)("%s, preempted on one VM", async name => {
    expect(await run([executable, name], preempted)).toEqual(passed);
  });

  test.concurrent(
    "a list is locked although only its iterator is shared",
    async () => {
      using dir = tempDir("threads-web-classes-iterator", {
        "main.js": `
        function race(list) {
          for (let i = 0; i < 1000; i++) list.append("a", "a");
          const state = { isOver: false };
          const iterator = list.keys();
          const thread = new Thread(() => {
            for (let i = 0; i < 1000; i++) iterator.next();
            Atomics.store(state, "isOver", true);
          });
          while (!Atomics.load(state, "isOver")) list.set("b", "b");
          thread.join();
        }
        for (let i = 0; i < 3; i++) race(new URLSearchParams()), race(new FormData());
        console.log("done");
      `,
      });
      const outfile = join(String(dir), isWindows ? "main.exe" : "main");
      expect(await run([bunExe(), "compile", join(String(dir), "main.js"), "--outfile", outfile])).toMatchObject({
        exitCode: 0,
      });
      expect(await run([outfile])).toEqual(passed);
    },
    120_000,
  );
});
