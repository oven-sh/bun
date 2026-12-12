import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, compileFixture, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { locksEnvironment } from "../../../aot/hardened";

const fixture = join(import.meta.dir, "starvation-fixture.js");
const hasCompiler = ["cc", "clang", "gcc"].some(name => Bun.which(name));
const library = hasCompiler ? compileFixture(join(import.meta.dir, "native-waits-fixture.c")) : undefined;
const dir = tempDir("threads-starvation", {});
const executable = join(String(dir), isWindows ? "program.exe" : "program");

async function run(cmd: string[], env = {}) {
  await using proc = Bun.spawn({ cmd, env: { ...bunEnv, LIBRARY: library, ...env }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

const done = { stdout: "done\n", stderr: "", exitCode: 0 };

beforeAll(async () => {
  expect(await run([bunExe(), "compile", fixture, "--outfile", executable])).toMatchObject({ exitCode: 0 });
}, 300_000);

afterAll(() => dir[Symbol.dispose]());

describe.skipIf(!hasCompiler || locksEnvironment).each([
  ["bun --useJSThreads", [bunExe(), "--useJSThreads", fixture], {}],
  ["bun compile", [executable], { BUN_JSC_useJSThreadMigration: "0" }],
  ["bun compile, Threads move", [executable], { BUN_JSC_useJSThreadMigration: "1" }],
])("a native call holds up no other Thread: %s", (_, cmd, env) => {
  const ways = [
    "wait",
    "timedWait",
    "condition",
    "compute",
    "promise",
    "timer",
    "join",
    "newThreads",
    "afterCrowd",
    "afterBurst",
    "twoRealms",
  ];
  test.concurrent.each(ways)("%s", async way => {
    const twoCarriers = { BUN_JSC_jsThreadCarriers: "2", BUN_JSC_jsThreadsKeptApart: "64" };
    expect(await run([...cmd, way, "10", "5"], { ...env, ...twoCarriers })).toEqual(done);
  });

  test.concurrent("with the default options", async () => {
    expect(await run([...cmd, "mixed", "35", "8"], env)).toEqual(done);
  });
});

test.concurrent.skipIf(isWindows)("waiting Threads leave the program its file descriptors", async () => {
  const source = `
    const state = { waiting: 0, isOpen: 0 };
    for (let i = 1; i <= 200; i++) {
      new Thread(() => (Atomics.add(state, "waiting", 1), Atomics.wait(state, "isOpen", 0, 1e6)));
      while (Atomics.load(state, "waiting") < i) Bun.sleepSync(0.1);
    }
    for (let i = 0; i < 64; i++) require("fs").openSync("/dev/null");
    Atomics.store(state, "isOpen", 1);
    Atomics.notify(state, "isOpen");
    console.log("done");`;
  const limit = 200 + 4 * navigator.hardwareConcurrency;
  expect(
    await run(["sh", "-c", `ulimit -n ${limit} && exec "$@"`, "sh", bunExe(), "--useJSThreads", "-e", source]),
  ).toEqual(done);
});
