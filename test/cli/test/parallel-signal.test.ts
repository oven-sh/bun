// Kept separate from parallel.test.ts for the reason parallel-startup-failure.test.ts gives: file-level pass/fail is
// what the surrounding tooling checks, and that file has cases that depend on how fast a debug build starts its
// workers.

import { expect, test } from "bun:test";
import { readFileSync } from "fs";
import { bunEnv, bunExe, isLinux, tempDir } from "harness";

// With every worker in the middle of a file, nothing arrives on the loop of the coordinator, and a signal does not
// end the poll that it waits in: the poll retries on EINTR. The handler only records the signal, so the coordinator
// acts on it at the next turn of its loop. It bounds its wait at a second for that.
//
// The signal is sent just after a turn, which is the longest wait. On Linux a turn shows as a voluntary context
// switch of the coordinator. Other platforms do not show it: the test runs on Linux only.
async function afterLoopTurn(pid: number) {
  const switches = () =>
    Number(/voluntary_ctxt_switches:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, "utf8"))![1]);
  const deadline = Date.now() + 10_000;
  let last = switches();
  // A turn, with no other turn in the 100 ms after it: the worker events of the start are over.
  for (let turnedAt = 0; !turnedAt || Date.now() - turnedAt < 100;) {
    if (Date.now() > deadline) throw new Error("the loop of the coordinator did not turn and then rest");
    await Bun.sleep(1);
    const now = switches();
    if (now !== last) {
      last = now;
      turnedAt = Date.now();
    }
  }
}

test.skipIf(!isLinux).concurrent.each([
  ["SIGTERM", 143],
  ["SIGINT", 130],
] as const)(
  "--parallel: the coordinator acts on %s within its one-second wait while every worker is mid-file",
  async (signal, code) => {
    const fixture = `
      import { test } from "bun:test";
      import { appendFileSync } from "fs";
      test("slow", async () => {
        appendFileSync(process.env.PIDS, process.pid + "\\n");
        await Bun.sleep(60000);
      }, 60000);
    `;
    using dir = tempDir("parallel-signal", { "a.test.ts": fixture, "b.test.ts": fixture });
    const pids = String(dir) + "/pids.txt";

    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "--parallel=2", "--parallel-delay=0"],
      // The idle GC timer turns the loop of a young process once a second too.
      env: { ...bunEnv, PIDS: pids, BUN_GC_TIMER_DISABLE: "1" },
      cwd: String(dir),
      stdout: "ignore",
      stderr: "pipe",
    });

    const workersRunning = () => {
      try {
        return readFileSync(pids, "utf8").split("\n").filter(Boolean).length;
      } catch {
        return 0;
      }
    };
    while (workersRunning() < 2 && proc.exitCode === null) await Bun.sleep(10);
    expect(workersRunning()).toBe(2);
    await afterLoopTurn(proc.pid);

    // "Interrupted" is the first thing the coordinator prints once it has seen the signal. The time up to that
    // leaves out how long the processes take to go away.
    const stderr = proc.stderr.getReader();
    const decoder = new TextDecoder();
    let seen = "";
    const start = performance.now();
    proc.kill(signal);
    while (!seen.includes("Interrupted")) {
      const { value, done } = await stderr.read();
      if (done) break;
      seen += decoder.decode(value, { stream: true });
    }
    const reactedAfterMs = performance.now() - start;

    expect(seen).toContain("Interrupted");
    // Without the bound the loop turns next for the sweep of the socket timeouts, 4 seconds after the last one.
    expect(reactedAfterMs).toBeLessThan(2500);
    expect(await proc.exited).toBe(code);
  },
);
