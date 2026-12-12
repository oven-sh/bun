// A race shows in one run of many, so a retry hides it. The tests of threads are only tried again for what a busy machine explains.
import { stripVTControlCharacters } from "node:util";

export const looksForRaces = (testPath: string) =>
  /^(?:test\/)?js\/bun\/threads\//.test(testPath.replaceAll("\\", "/"));

/** The message for an `expect()` that holds a measured time or amount of memory to a bound. Never for a result. */
export const dependsOnLoad = "this measurement depends on the load of the machine";

const comesOfLoad = new RegExp(`^::error .*?\\btitle=error: (?:Test ".*" timed out after \\d+ms|${dependsOnLoad})::`);

interface Failure {
  testPath: string;
  error?: string | undefined;
  /** Both streams of `bun test` with GITHUB_ACTIONS and FORCE_COLOR set. */
  stdout: string;
  exitCode?: number | string | null | undefined;
}

export function mayBeRace({ testPath, error, stdout, exitCode }: Failure): boolean {
  if (!looksForRaces(testPath) || error === "spawn error") return false;
  const lines = stripVTControlCharacters(stdout).split("\n");
  const errors = lines.filter(line => line.startsWith("::error "));
  if (!errors.every(line => comesOfLoad.test(line))) return true;
  // A test can fail without an error, as one does that makes too few assertions.
  if (lines.filter(line => line.startsWith("✗ ")).length > errors.length) return true;
  // Node's own timer for the child can be a moment ahead of the runner's.
  if (error === "timeout" || error === "SIGTERM") return false;
  return exitCode !== 1 || errors.length === 0;
}
