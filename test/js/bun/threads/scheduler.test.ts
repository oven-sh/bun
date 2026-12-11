import { afterAll, beforeAll, describe, expect, test } from "bun:test";
<<<<<<< HEAD
import { bunEnv, bunExe, isASAN, isWindows, tempDir } from "harness";
=======
import { bunEnv, bunExe, isASAN, isLinux, isWindows, tempDir } from "harness";
>>>>>>> 3357cf899d
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { locksEnvironment } from "../../../aot/hardened";

const fixture = join(import.meta.dir, "scheduler-fixture.js");

const oneCarrier = {
  BUN_JSC_jsThreadCarriers: "1",
  BUN_JSC_jsThreadSpareCarriers: "0",
  BUN_JSC_jsThreadTimeSlice: "50",
};
const eightCarriers = { BUN_JSC_jsThreadCarriers: "8" };
const moving = { BUN_JSC_useJSThreadMigration: "1", BUN_JSC_jsThreadsMoveAtEveryWait: "1" };

async function run(cmd: string[], env = {}) {
  await using proc = Bun.spawn({ cmd, env: { ...bunEnv, BUN_UNDER_TEST: bunExe(), ...env }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

const cases = [
  "state of a Thread",
  "preemption",
  "many blocked Threads",
  "each Thread ends its own holds",
  "a bound function with many arguments blocks",
  "a child does not wait for its parent's timer",
  "an event loop lets a blocked Thread of its VM go on",
  "each Thread gets its own events",
  "a Thread ends without the others, and closes only its own",
  "a Thread clears the timer of another",
  "timers keep their order while other Threads clear and collect them",
  "a Thread collects the WebSocket server of another",
  "a request handler waits for the socket of another Thread",
  "a Thread does not write the HTTP/2 frames of another",
  "many Threads with timers",
  "readFileSync() waits for another Thread",
  "spawnSync() waits for another Thread",
  "WebAssembly spins until another Thread has run",
  ...(isWindows ? [] : ["process.setgid() returns", "process.setgid() returns on a Thread"]),
  "process.threadCpuUsage() counts what the main thread has used",
  "os.setPriority() changes that of the main thread",
  "the timeout of node:vm ends only its own Thread's script",
  "a listener uses the WebAssembly memory of its Thread, which has ended",
  "each Thread hears of an abort and of its own garbage",
  "a wait below native code for a Thread of the same stack",
  "waits below native code for Threads whose frames have been copied",
  "a Lock has waiters below native code and others",
  "a Thread does not end before what it has started",
  "a getter takes a Lock",
  "a Thread has the rest of its turn to handle what another has rejected",
  "a rejection is reported while the other Threads are blocked",
  "a Thread with an event loop is the holder of its asyncHold()",
];

function testCases(command: () => string[], takesAnyOption = true) {
  const passesWith = (env: object) => async (name: string) =>
    expect(await run([...command(), name], env)).toEqual({ stdout: "ok\n", stderr: "", exitCode: 0 });

  test.concurrent.each(cases)("eight carriers: %s", passesWith(eightCarriers));
  test.concurrent.each(cases)("one carrier: %s", passesWith(oneCarrier));
  test.concurrent.each([
    "state of a Thread",
    "preemption",
    "each Thread ends its own holds",
    "a bound function with many arguments blocks",
  ])("frames are copied at every switch: %s", passesWith({ ...oneCarrier, BUN_JSC_jsThreadStacksPerCarrier: "1" }));
<<<<<<< HEAD
  test.concurrent.each([
    "process.exit() while each Thread has something open",
    "process.exit() while each Thread has a subprocess with a timeout",
  ])("the VM is destroyed: %s", passesWith({ ...oneCarrier, BUN_DESTRUCT_VM_ON_EXIT: "1" }));
  test.concurrent.skipIf(isASAN).each([
=======
  // This is about RLIMIT_DATA of Linux. The same cases run on every system under "injected failures".
  test.concurrent.skipIf(isASAN || !isLinux).each([
>>>>>>> 3357cf899d
    ["a getter takes a Lock", 8_000_000],
    ["waits below native code for Threads whose frames have been copied", 16_000_000],
    ["a getter takes a Lock until there is no room for another stack", 800_000],
  ])("with a limit on data: %s", async (name, spare) => {
    const limit = parseInt((await run([...command(), "mapped kilobytes"], oneCarrier)).stdout) + spare;
    const cmd = ["sh", "-c", `ulimit -d ${limit} && exec "$@"`, "sh", ...command(), name];
    expect(await run(cmd, oneCarrier)).toEqual({ stdout: "ok\n", stderr: "", exitCode: 0 });
  });
  test.concurrent.skipIf(process.platform !== "linux").each(["each stack ends in a guard"])(
    "%s",
    passesWith(oneCarrier),
  );
  test.concurrent.each(["a Thread spins until the one that it has woken has run"])(
    "one core: %s",
    passesWith({ WTF_numberOfProcessorCores: "1", BUN_JSC_jsThreadTimeSlice: "1000000000" }),
  );
  test.concurrent.skipIf(process.platform !== "linux").each(["native threads keep their affinity"])(
    "%s",
    passesWith(eightCarriers),
  );
  // Each Thread takes three, so they run out at each step in turn.
  test.concurrent.skipIf(isWindows).each([128, 129, 130])(
    "Threads listen until none of %d descriptors is left",
    async limit => {
      const cmd = ["sh", "-c", `ulimit -n ${limit} && exec "$@"`, "sh", ...command()];
      expect(await run([...cmd, "Threads listen until there is no descriptor left"], oneCarrier)).toEqual({
        stdout: "ok\n",
        stderr: "",
        exitCode: 0,
      });
    },
  );
  test.concurrent.each(["the main thread stays where it is"])("%s", passesWith(eightCarriers));
  // With one core, no Thread starts beside one that spins until it is overdue.
  describe.if(availableParallelism() > 1)("two carriers", () => {
    const names = ["a Thread starts when a server has one carrier and a blocked Thread the other"];
    // With this time slice no Thread is overdue, which would add the third carrier too early.
    const twoCarriers = { BUN_JSC_jsThreadCarriers: "2", BUN_JSC_jsThreadTimeSlice: "1000000" };
    test.concurrent.each(names)("%s", passesWith(twoCarriers));
  });

  describe.if(takesAnyOption)("injected failures", () => {
    test.concurrent.each([
      ["a getter takes a Lock", "1300"],
      ["waits below native code for Threads whose frames have been copied", "2600"],
      ["a getter takes a Lock until there is no room for another stack", "110"],
    ])("with a limit on stacks: %s", (name, limit) =>
      passesWith({ ...oneCarrier, BUN_JSC_jsThreadStacksUnderLimit: limit })(name),
    );
    // A child would need a stack of its own if its parent were preempted in front of join().
    test.concurrent.each([
      "a new Thread fails, and the others go on",
      "the next turn of a Thread waits for one",
      "a child runs its event loop on its joiner's",
    ])(
      "no memory for a stack: %s",
      passesWith({ ...oneCarrier, BUN_JSC_jsThreadTimeSlice: "60000000", BUN_JSC_jsThreadStacksBeforeFailure: "6" }),
    );
  });

  describe.if(takesAnyOption)("moving at every wait", () => {
    test.concurrent.each(cases)("eight carriers: %s", passesWith({ ...eightCarriers, ...moving }));
    test.concurrent.each(cases)("one carrier: %s", passesWith({ ...oneCarrier, ...moving }));
  });
}

describe("bun --useJSThreads", () => testCases(() => [bunExe(), "--useJSThreads", fixture]));

test.concurrent("a stray QUIC packet does not make a Thread handle the events of another", async () => {
  const cmd = [bunExe(), "--no-warnings", "--useJSThreads", join(import.meta.dir, "scheduler-quic-fixture.js")];
  expect(await run(cmd, oneCarrier)).toEqual({ stdout: "closed while blocked: false\n", stderr: "", exitCode: 0 });
});

describe("bun compile", () => {
  let dir: ReturnType<typeof tempDir>;
  const executable = () => join(String(dir), isWindows ? "scheduler.exe" : "scheduler");

  beforeAll(async () => {
    dir = tempDir("threads-scheduler", {});
    expect(await run([bunExe(), "compile", fixture, "--outfile", executable()])).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  testCases(() => [executable()], !locksEnvironment);
});
