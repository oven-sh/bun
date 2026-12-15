// What config-files.test.ts and config-files-eslint8-1.test.ts to config-files-eslint8-4.test.ts share.
import { afterAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { endChildren, spawn } from "../children";
import { cases as rowsOfESLint8 } from "./oracle/driver/eslintrc-cli-cases.mjs";
import differencesFromESLint8 from "./oracle/driver/eslintrc-cli.differences.json";
import expectedFromESLint8 from "./oracle/driver/eslintrc-cli.expected.json";
import { argumentsOf, difference, environment, outcome, write } from "./oracle/driver/eslintrc-cli.mjs";

export const command = [bunExe(), "lint"];

// Disable AI agent and CI detection regardless of the environment the tests run in.
export const env = {
  ...bunEnv,
  AGENT: "0",
  CLAUDECODE: undefined,
  REPL_ID: undefined,
  GITHUB_ACTIONS: undefined,
  GITHUB_WORKSPACE: undefined,
  NO_COLOR: undefined,
  FORCE_COLOR: undefined,
  ESLINT_USE_FLAT_CONFIG: undefined,
};

/**
 * The tests of "ESLint 8 config files" for the rows of oracle/driver/eslintrc-cli-cases.mjs. A test file has three
 * minutes on CI, and on a slow host the rows take more than one of them, so each file tests one of `parts` parts.
 */
export function rowsThatMatchESLint8(part: number, parts: number) {
  afterAll(endChildren);
  describe.concurrent("ESLint 8 config files", () => {
    // oracle/driver/eslintrc-cli.expected.json has ESLint 8.57.1's result for each row, recorded by eslintrc-cli.mjs in
    // that directory. eslintrc-cli.differences.json lists the rows where `bun lint` behaves differently, and how.
    const rows = rowsOfESLint8.filter(it => !(it.posix && isWindows));
    // Each row starts two processes, which is too slow for a debug build. Each test runs four rows because eight take too
    // long on a busy machine.
    for (let start = 4 * part; start < rows.length; start += 4 * parts) {
      const some = rows.slice(start, start + 4);
      test.skipIf(isDebug || isASAN)(
        `matches ESLint 8.57.1: ${some[0].name} ..`,
        async () => {
          const differs: Record<string, string> = {};
          for (const row of some) {
            using dir = tempDir("bun-lint-eslintrc", {});
            const directories = write(join(String(dir), "row"), row);
            await using proc = spawn({
              cmd: [...command, "--threads", "2", ...argumentsOf(row, directories.project)],
              env: environment(row, directories.home, env),
              cwd: directories.cwd,
              stdin: Buffer.from(row.stdin ?? ""),
              stdout: "pipe",
              stderr: "pipe",
            });
            const [stdout, stderr, status] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
            const expected = expectedFromESLint8[row.name as keyof typeof expectedFromESLint8];
            const what = difference(expected, outcome({ status, stdout, stderr }, directories, row));
            if (what) differs[row.name] = what;
          }
          const known = differencesFromESLint8 as Record<string, string>;
          expect(differs).toEqual(
            Object.fromEntries(some.filter(it => it.name in known).map(it => [it.name, known[it.name]])),
          );
        },
        30_000,
      );
    }
  });
}
