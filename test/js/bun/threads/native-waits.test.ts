import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, compileFixture, isLinux, isWindows, tempDir } from "harness";
import { join } from "node:path";

const fixture = join(import.meta.dir, "native-waits-fixture.js");
const hasCompiler = ["cc", "clang", "gcc"].some(name => Bun.which(name));
const library = hasCompiler ? compileFixture(join(import.meta.dir, "native-waits-fixture.c")) : undefined;

async function run(cmd: string[], env = {}) {
  using cwd = tempDir("threads-native-waits", {});
  await using proc = Bun.spawn({
    cmd,
    cwd: String(cwd),
    env: { ...bunEnv, LIBRARY: library, ...env },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

const cases = [
  "fs: short calls on local files keep the carrier",
  "SQLite: the busy handler waits for the transaction of another Thread",
  "SQLite: the other Threads run during a query",
  "SQLite: long queries with an attached database",
  "SQLite: a shared cache from a flag",
  "SQLite: a shared cache from a URI",
  "SQLite: a shared cache from an escaped URI",
  "SQLite: a shared cache that a script attaches",
  "SQLite: a shared cache that a statement of node:sqlite attaches",
  "SQLite: a shared cache that a statement of bun:sqlite attaches",
  "SQLite: a shared cache in memory",
  "SQLite: each way to name the file of ATTACH",
  "SQLite: a blob does not get a shared cache past a UTF-16 database",
  "SQLite: ATTACH looks the same on a Thread",
  "SQLite: what only looks like a shared cache",
  "SQLite: a busy handler that cannot give way waits for a Thread that computes",
  "SQLite: the first database is attached during the query of another Thread",
  "FFI: a call waits for another Thread",
  "FFI: each Thread calls from one native thread of its own",
  "FFI: errno outlasts a wait",
  "FFI: a Thread keeps its native thread when more Threads start",
  "FFI: a callback runs on the calling Thread, and can block, call and throw",
  "FFI: a string argument outlasts the calls of other Threads",
  "FFI: a task wakes a Thread that has made a call",
  "FFI: a threadsafe callback reaches a Thread that its joiner has started",
  "FFI: a threadsafe callback uses the objects of its Thread, which has ended",
  "FFI: a call that is given the memory of WebAssembly is made from the same native thread",
  "FFI: a call that is given memory of WebAssembly that stays in place waits for another Thread",
  "FFI: a call has megabytes of stack",
  "FFI: a recursion through callbacks ends in a RangeError",
];

function testCases(command: () => string[]) {
  describe.each([
    ["one carrier", { BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" }],
    ["eight carriers", { BUN_JSC_jsThreadCarriers: "8" }],
    ["kept apart", { BUN_JSC_jsThreadCarriers: "2", BUN_JSC_jsThreadsKeptApart: "16" }],
  ])("%s", (_, env) => {
    for (const name of cases)
      test.concurrent.skipIf(name.startsWith("FFI") && !hasCompiler)(name, async () => {
        // Each write to a pipe waits for a helper to get a core, so on a busy machine twenty outlast any usual time slice.
        const slice = isLinux && name.endsWith("keep the carrier") && { BUN_JSC_jsThreadTimeSlice: "60000000" };
        expect(await run([...command(), name], { ...env, ...slice })).toEqual({
          stdout: "ok\n",
          stderr: "",
          exitCode: 0,
        });
      });
  });
}

describe("bun --useJSThreads", () => testCases(() => [bunExe(), "--useJSThreads", fixture]));

describe.concurrent("a top-level await waits as long as a threadsafe callback is open", () => {
  const runModule = (body: string) =>
    run([
      bunExe(),
      "--useJSThreads",
      "-e",
      `import { dlopen, JSCallback } from "bun:ffi";
      const { promise, resolve } = Promise.withResolvers();
      const make = (f = resolve) => new JSCallback(f, { threadsafe: true });
      const onThread = f => new Thread(f).join();
      const callLater = ({ ptr }) =>
        dlopen(process.env.LIBRARY, { call_back_later: { args: ["ptr"] } }).symbols.call_back_later(ptr);
      ${body};
      await promise;
      console.log("settled");`,
    ]);
  const unsettled = { stdout: "", stderr: expect.stringContaining("unsettled top-level await"), exitCode: 13 };

  test.skipIf(!hasCompiler).each([
    ["one of a Thread that has ended", `callLater(onThread(make))`],
    ["one of the main thread, which has closed one of a Thread", `onThread(make).close(); callLater(make())`],
  ])("%s", async (_, body) => {
    expect(await runModule(body)).toEqual({ stdout: "settled\n", stderr: "", exitCode: 0 });
  });

  test.each([
    ["a Thread has closed one of the main thread", `const it = make(); onThread(() => it.close())`],
    ["the main thread has closed one of a Thread", `onThread(make).close()`],
    [
      "several Threads have closed the same ones",
      `const all = Array.from({ length: 500 }, () => make());
      for (let i = 0; i < 4; i++) new Thread(() => all.forEach(it => it.close()))`,
    ],
  ])("not after %s", async (_, body) => {
    expect(await runModule(body)).toEqual(unsettled);
  });

  test.skipIf(!hasCompiler)("not after one of a Thread that has ended has closed itself", async () => {
    const body = `const it = onThread(() => make(() => (console.log("called"), it.close()))); callLater(it)`;
    expect(await runModule(body)).toEqual({ ...unsettled, stdout: "called\n" });
  });
});

// A compiled program cannot use cc().
test.concurrent.skipIf(!hasCompiler).each(["1", "8"])("cc() calls as dlopen() does, on %s carriers", async count => {
  const result = await run([bunExe(), "--useJSThreads", join(import.meta.dir, "native-waits-cc-fixture.js")], {
    BUN_JSC_jsThreadCarriers: count,
    BUN_JSC_jsThreadSpareCarriers: String(+count - 1),
  });
  expect(result).toEqual({ stdout: "ok\n", stderr: "", exitCode: 0 });
});

describe("bun compile", () => {
  let dir: ReturnType<typeof tempDir>;
  const executable = () => join(String(dir), isWindows ? "native-waits.exe" : "native-waits");

  beforeAll(async () => {
    dir = tempDir("threads-native-waits", {});
    expect(await run([bunExe(), "compile", fixture, "--outfile", executable()])).toMatchObject({ exitCode: 0 });
  }, 300_000);

  afterAll(() => dir[Symbol.dispose]());

  testCases(() => [executable()]);
});
