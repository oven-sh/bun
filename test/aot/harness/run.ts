import { bunEnv, isWindows } from "harness";
import { rm } from "node:fs/promises";
import { describeKill } from "./killed-for-memory";
import { endAtMemoryLimitTogether } from "./memory-limit";
import { hasSmallHeap, saysWhereItIs } from "./where-a-child-is";
import { reportsToTheRunnerAlone, throughAtOnce } from "./without-core-dump";

const { watch } = endAtMemoryLimitTogether();

/** Removes an executable, by what was given to --outfile, at the end of the block. Each is as large as Bun, and a file of tests may build dozens. */
export const removedAtTheEnd = (outfile: string): AsyncDisposable => ({
  async [Symbol.asyncDispose]() {
    for (const path of isWindows ? [outfile, outfile + ".exe"] : [outfile])
      // Windows may hold it for a moment longer. Then it goes with its folder.
      await rm(path, { force: true }).catch(() => {});
  },
});

/** Runs a command to completion. With `limit`, kills it after that many milliseconds and returns what it printed so far. */
export async function run(
  cmd: string[],
  cwd?: string,
  env: Record<string, string | undefined> = bunEnv,
  limit?: number,
) {
  await using proc = Bun.spawn({
    cmd: throughAtOnce(cmd),
    cwd,
    env: reportsToTheRunnerAlone(env),
    stdout: "pipe",
    stderr: "pipe",
    ...(limit && { timeout: limit, killSignal: "SIGKILL" as const }),
  });
  using held = watch(proc);
  // A program with a small heap fills it in a second or two. One that goes on for much longer says where its threads are.
  using _where = hasSmallHeap(env) ? saysWhereItIs(proc.pid, cmd) : undefined;
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  if (held.exceeded) throw new Error(describeKill(held.held, cmd));
  return { stdout, stderr, exitCode };
}
