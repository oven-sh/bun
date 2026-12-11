import { bunEnv } from "harness";
import { describeKill } from "./killed-for-memory";
import { endAtMemoryLimitTogether } from "./memory-limit";
import { hasSmallHeap, saysWhereItIs } from "./where-a-child-is";
import { reportsToTheRunnerAlone, throughAtOnce } from "./without-core-dump";

const { watch } = endAtMemoryLimitTogether();

/**
 * Runs a command to completion. With `limit`, kills it after that many milliseconds and returns what it printed so far.
 * `hasChildren`: the memory of what the command starts counts as its own, as that of the workers of `bun test --parallel`. That holds on Linux:
 * elsewhere `processesBelow()` of ./memory-limit.ts finds no children, and the command is watched alone.
 */
export async function run(
  cmd: string[],
  cwd?: string,
  env: Record<string, string | undefined> = bunEnv,
  limit?: number,
  hasChildren = false,
) {
  await using proc = Bun.spawn({
    cmd: throughAtOnce(cmd),
    cwd,
    env: reportsToTheRunnerAlone(env),
    stdout: "pipe",
    stderr: "pipe",
    ...(limit && { timeout: limit, killSignal: "SIGKILL" as const }),
  });
  using held = watch(proc, hasChildren);
  // A program with a small heap fills it in a second or two. One that goes on for much longer says where its threads are.
  using _where = hasSmallHeap(env) ? saysWhereItIs(proc.pid, cmd) : undefined;
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  if (held.exceeded) throw new Error(describeKill(held.held, cmd));
  return { stdout, stderr, exitCode };
}
