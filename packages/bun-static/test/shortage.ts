import { readFileSync } from "node:fs";
import { join } from "node:path";

let count = 0;
/** Starts a server that tells how often it has found its memory short, and collected between its events. */
export function spawnWatched(cmd: string[], cwd: string, env: object) {
  const log = join(cwd, `stats-${count++}.txt`);
  const proc = Bun.spawn(cmd, { cwd, env: { ...env, BUN_STATIC_STATS: "1" }, stderr: Bun.file(log) });
  const errors = () => readFileSync(log, "utf8");
  return Object.assign(proc, { errors, shortages: () => errors().split("memory is short\n").length - 1 });
}

type Outcome = { stdout: string; stderr: string; exitCode: number | string | null };
/** For the first line of a failure. */
export const inShort = ({ stdout, stderr, exitCode }: Outcome) =>
  JSON.stringify([exitCode, stdout, /^(panic|fatal|oh no|\w*Error).*/m.exec(stderr)?.[0] ?? stderr.slice(0, 100)]);
