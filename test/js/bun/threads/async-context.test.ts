import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { locksEnvironment } from "../../../aot/hardened";
import { commandsIn } from "./compiled-modules";

const fixture = join(import.meta.dir, "async-context-fixture.cjs");
const oneVM = { BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" };

describe.concurrent("the AsyncLocalStorage store of an event", () => {
  const command = () => [bunExe(), "--useJSThreads", fixture];
  describe("with a VM for each Thread", () => testCases(command, {}));
  describe("with Threads that share a VM", () => testCases(command, oneVM));
});

describe.concurrent("the AsyncLocalStorage store of an event in a compiled program", () => {
  let dir: ReturnType<typeof tempDir>;
  const executable = () => join(String(dir), isWindows ? "program.exe" : "program");
  beforeAll(async () => {
    dir = tempDir("threads-async-context", {});
    const { run } = commandsIn(() => dir);
    expect(await run(bunExe(), "compile", fixture, "--outfile", executable())).toMatchObject({ exitCode: 0 });
  }, 120_000);
  afterAll(() => dir[Symbol.dispose]());

  describe("with a VM for each Thread", () => testCases(() => [executable()], {}));
  // Such an executable does not start with these variables set.
  describe.skipIf(locksEnvironment)("with Threads that share a VM", () => testCases(() => [executable()], oneVM));
});

test.concurrent.skipIf(isWindows).each([
  ["on a Thread", `new Thread(listen).join()`],
  ["again", `listen(); realm.evaluate('void process.removeAllListeners("SIGUSR2")'); listen()`],
  ["to a process that a Thread has made", `new Thread(() => realm.evaluate("void process.pid")).join(); listen()`],
])("a signal does not get the store of a ShadowRealm's listener that was added %s", async (_, add) => {
  const source = `
    const storage = new (require("node:async_hooks").AsyncLocalStorage)(), realm = new ShadowRealm();
    const listen = () => storage.run("realm", () => realm.evaluate('void process.on("SIGUSR2", () => {})'));
    ${add};
    const timer = setInterval(() => {}, 1000);
    process.on("SIGUSR2", () => (console.log(storage.getStore()), clearInterval(timer)));
    process.kill(process.pid, "SIGUSR2");`;
  await using proc = Bun.spawn({ cmd: [bunExe(), "--useJSThreads", "-e", source], env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "undefined\n", stderr: "", exitCode: 0 });
});

function testCases(command: () => string[], env: Record<string, string>) {
  async function passes(name: string) {
    await using proc = Bun.spawn({ cmd: [...command(), name], env: { ...bunEnv, ...env }, stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "ok\n", stderr: "", exitCode: 0 });
  }

  test.each([
    "MessagePort",
    "BroadcastChannel",
    "AbortSignal.timeout()",
    "PerformanceObserver",
    "Worker",
    "unhandledRejection on a Thread leaves the main thread's store alone",
    "unhandledRejection of the main thread's promise that a Thread rejects",
    "unhandledRejection of a Thread's promise that another Thread rejects",
    "unhandledRejection keeps its store alive while its Thread waits",
  ])("%s", passes);

  test.skipIf(isWindows).each(["a signal's first listener, added on a Thread"])("%s", passes);
}
