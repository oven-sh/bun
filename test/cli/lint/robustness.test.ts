// Runs alone: it judges by a clock.
// Runs `bun lint` on inputs that are large in one dimension. It must not overflow the stack or run out of memory, and
// its run time must be linear in the input size. The inputs, and what each one used to cause, are in
// oracle/robustness/cases.ts.
import { afterAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isLinux, isWindows, tempDir } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { endChildren, spawn } from "../children";
import { cases } from "./oracle/robustness/cases";
import { configOf, countByRule } from "./oracle/robustness/run";

afterAll(endChildren);

const env = {
  ...bunEnv,
  AGENT: "0",
  CLAUDECODE: undefined,
  REPL_ID: undefined,
  GITHUB_ACTIONS: undefined,
  NO_COLOR: "1",
};

// These limits aren't what's tested. They keep a regression from taking down the machine. A release build needs at most
// half a second for a case, and a tenth of that for most of them, while the old code either crashes or exceeds the
// limit.
const isSlowBuild = isDebug || isASAN;
const seconds = isSlowBuild ? 120 : 10;
// A sanitizer reserves terabytes of address space.
const limit = isLinux && !isASAN ? "ulimit -v 4000000; " : "";

describe.concurrent("bun lint", () => {
  test.each(cases.filter(it => !(it.isHeavy && isSlowBuild)).map(it => [it.name, it] as const))(
    "%s",
    async (_, it) => {
      const [configName, config] = configOf(it);
      using dir = tempDir("bun-lint-robustness", {
        [configName]: config,
        [it.file]: it.text(),
        ...(it.compilerOptions && { "tsconfig.json": JSON.stringify({ compilerOptions: it.compilerOptions }) }),
      });
      const args = ["lint", "-c", configName, "--threads", "2", ...(it.args ?? ["-f", "unix"]), it.file];
      // The output goes to files, not to pipes, so that the limit counts only the linter's own time. A long report is
      // printed in parts, and through a pipe each part waits until this process reads it. This process reads on the
      // thread that starts the other cases, and on a slow Windows machine one process start takes up to half a second.
      const output = { stdout: join(String(dir), "stdout.txt"), stderr: join(String(dir), "stderr.txt") };
      await using proc = spawn({
        cmd: isWindows ? [bunExe(), ...args] : ["sh", "-c", `ulimit -c 0; ${limit}exec "$0" "$@"`, bunExe(), ...args],
        env,
        cwd: String(dir),
        stdout: Bun.file(output.stdout),
        stderr: Bun.file(output.stderr),
        timeout: seconds * 1000,
      });
      const exitCode = await proc.exited;
      const [stdout, stderr] = [readFileSync(output.stdout, "utf8"), readFileSync(output.stderr, "utf8")];

      const text = readFileSync(join(String(dir), it.file), "utf8");
      if (it.keeps) expect(text.match(it.keeps[0])?.length ?? 0).toBe(it.keeps[1]);
      if (it.length === "as before") expect(text === it.text()).toBe(true);
      else if (it.length !== undefined) expect(Buffer.byteLength(text)).toBe(it.length);
      // Don't put the whole output in a failure message, because it's megabytes long.
      if (it.lacks) expect(stdout.match(it.lacks)?.[0]).toBeUndefined();
      if (it.reports && !it.orWarns?.test(stdout + stderr)) {
        const found = countByRule(stdout);
        const isAsExpected = Bun.deepEquals(found, it.reports);
        // If neither matched, include the end of the output, where the warning should have been.
        expect(it.orWarns && !isAsExpected ? [found, (stdout + stderr).slice(-500)] : found).toEqual(it.reports);
      }
      if (it.matches) expect(it.matches.test(stdout)).toBe(true);
      const allowed = [it.exitCode].flat();
      const isAllowed = allowed.includes(exitCode);
      expect({ signal: proc.signalCode, exitCode, stderr: isAllowed ? "" : stderr.slice(-500) }).toEqual({
        signal: null,
        exitCode: isAllowed ? exitCode : allowed[0],
        stderr: "",
      });
    },
    (seconds + 5) * 1000,
  );
});
