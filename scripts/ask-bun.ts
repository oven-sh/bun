// How scripts/runner.node.ts asks an executable of Bun what it is: `--revision`, `--print process.argv[0]`. The runner ends
// in `await main()`, so a test cannot import it. What test/internal/runner-ask-bun.test.ts has to reach lies here.

import { spawn } from "node:child_process";

/** What the executable printed, or why there is no answer. */
export type Answer = { stdout: string } | { error: string };

export interface AskOptions {
  /** Work that runs beside the start. The limit counts from its end, or from the call where there is none. */
  until?: Promise<unknown> | undefined;
  /** The limit in ms. An executable that has not ended by then is ended. */
  grace: number;
}

/**
 * Starts `execPath` with `args` and gives what it printed. It does not block the thread and it never rejects.
 *
 * This can be the first start of the file. A bare macOS agent scans a new executable before its first start, one at a
 * time for the whole machine: seconds for a Bun, behind every executable that the work beside it has started. So no
 * limit that counts from the start holds there, and the one here counts from the end of that work.
 */
export function askBun(execPath: string, args: string[], { until, grace }: AskOptions): Promise<Answer> {
  return new Promise(resolve => {
    let stdout = "";
    let givenUp: string | undefined;
    let deadline: NodeJS.Timeout | undefined;
    let hasEnded = false;
    const end = (answer: Answer) => {
      hasEnded = true;
      clearTimeout(deadline);
      resolve(answer);
    };
    try {
      // spawn() throws what spawnSync() returns: every error but the five that it emits.
      const child = spawn(execPath, args, {
        stdio: ["ignore", "pipe", "ignore"],
        env: { PATH: process.env.PATH, BUN_DEBUG_QUIET_LOGS: "1" },
      });
      // Before the output is touched: a start that failed for want of file descriptors has none.
      child.on("error", error => end({ error: error.message }));
      child.stdout?.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
      // The limit only ends the executable. What it was ended with, and whether it had answered before, is known here alone.
      child.on("close", (code, signal) => {
        const printed = stdout.trim();
        if (code === 0 && printed) return end({ stdout: printed });
        end({ error: givenUp ?? (signal ? `ended by ${signal}` : code ? `exit code ${code}` : "it printed nothing") });
      });
      const startLimit = () => {
        if (hasEnded) return;
        deadline = setTimeout(() => {
          givenUp = `no answer ${grace / 1000} s after ${until ? "the work beside it ended" : "it was asked"}`;
          child.kill("SIGKILL");
        }, grace);
      };
      // Work that failed has ended too.
      Promise.resolve(until).then(startLimit, startLimit);
    } catch (error) {
      end({ error: error instanceof Error ? error.message : String(error) });
    }
  });
}

/** Whether both are answers, and the same one. What was not read equals nothing: another that was not read neither. */
export const sameAnswer = (one: Answer, other: Answer): boolean =>
  "stdout" in one && "stdout" in other && one.stdout === other.stdout;
