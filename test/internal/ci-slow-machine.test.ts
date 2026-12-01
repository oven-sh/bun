import { expect, test } from "bun:test";
import { bunEnv, isWindows } from "harness";
import { pageTurnArguments, parseMachineReading, slowMachine } from "../../scripts/ci-slow-machine";

test("what the program prints is read", () => {
  expect(parseMachineReading("page turn: 7.9 host: LVL031053203005\r\n")).toEqual({
    microsecondsPerPageTurn: 7.9,
    host: "LVL031053203005",
  });
  // Not a Hyper-V guest.
  expect(parseMachineReading("page turn: 1292.4 host: \n")).toEqual({
    microsecondsPerPageTurn: 1292.4,
    host: undefined,
  });
  expect(parseMachineReading("Add-Type: Cannot add type. Compilation errors occurred.\n")).toBeUndefined();
});

test("the machine is read once, when a file first times out, and only a slow one is noted", async () => {
  const watch = (reading: () => Promise<{ microsecondsPerPageTurn: number; host: string | undefined }>) => {
    const logged: string[] = [];
    let reads = 0;
    const machine = slowMachine(
      () => (reads++, reading()),
      line => logged.push(line),
    );
    return { machine, logged, reads: () => reads };
  };

  const slow = watch(async () => ({ microsecondsPerPageTurn: 1292.4, host: "LVL071071717013" }));
  // A failure before any timeout: nothing is read.
  expect(await slow.machine.note()).toBeUndefined();
  expect(slow.reads()).toBe(0);
  slow.machine.timedOut();
  slow.machine.timedOut();
  expect(await slow.machine.note()).toBe("slow machine: a page turn takes 1292.4 microseconds on host LVL071071717013");
  expect({ reads: slow.reads(), logged: slow.logged }).toEqual({
    reads: 1,
    logged: [
      "This machine, read when a file first timed out: a page turn takes 1292.4 microseconds on host LVL071071717013 (slow from 100)",
    ],
  });

  const usual = watch(async () => ({ microsecondsPerPageTurn: 7.9, host: undefined }));
  usual.machine.timedOut();
  expect(await usual.machine.note()).toBeUndefined();
  expect(usual.logged).toEqual([
    "This machine, read when a file first timed out: a page turn takes 7.9 microseconds (slow from 100)",
  ]);

  const unread = watch(async () => {
    throw new Error("pwsh printed nothing");
  });
  unread.machine.timedOut();
  expect(await unread.machine.note()).toBeUndefined();
  expect(unread.logged).toEqual(["This machine, read when a file first timed out: no reading (pwsh printed nothing)"]);
});

// The program itself. CI's Windows machines have PowerShell 7, and a start of it takes seconds on a slow one.
test.skipIf(!isWindows || !Bun.which("pwsh"))(
  "the program reads this machine",
  async () => {
    await using pwsh = Bun.spawn({ cmd: ["pwsh", ...pageTurnArguments], env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([pwsh.stdout.text(), pwsh.stderr.text(), pwsh.exited]);
    expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
    expect(parseMachineReading(stdout)?.microsecondsPerPageTurn).toBeGreaterThan(0);
  },
  60_000,
);
