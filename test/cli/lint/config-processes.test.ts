// A config file that's a program runs in a process of its own. A monorepo can have dozens of them, and each can take
// seconds to load its plugins.
import { afterAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isLinux, isWindows, tempDir } from "harness";
import { readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { endChildren, spawn } from "../children";

afterAll(endChildren);

const env = {
  ...bunEnv,
  AGENT: "0",
  CLAUDECODE: undefined,
  REPL_ID: undefined,
  GITHUB_ACTIONS: undefined,
  NO_COLOR: "1",
};

describe.concurrent("eslint.config.mjs files in sibling directories", () => {
  const slow = isDebug || isASAN;
  const timeout = slow ? 240_000 : 60_000;
  // More directories than the walk visits before it starts threads.
  const names = ["a", "b", "c", "d", "e", "f", "g", "h", "i"];
  const sources = Object.fromEntries(names.map(name => [`packages/${name}/index.js`, "var x;\ndebugger;\n"]));

  test.each([
    ["", {}],
    // In this mode bun supervises a child that it waits for in the foreground.
    [" with --no-orphans", { BUN_FEATURE_FLAG_NO_ORPHANS: "1" }],
  ])(
    "are loaded at the same time%s",
    async (_, more) => {
      // The one that starts first sees the other only if both run at once.
      const config = (other: string) => `import { existsSync, writeFileSync } from "node:fs";
        writeFileSync(new URL("./started", import.meta.url), "");
        const other = new URL("../${other}/started", import.meta.url);
        const deadline = Date.now() + ${slow ? 60_000 : 20_000};
        while (!existsSync(other) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 5));
        export default [{ rules: { [existsSync(other) ? "no-var" : "no-debugger"]: "error" } }];`;
      using dir = tempDir("bun-lint-config-processes", {
        "eslint.config.mjs": "export default [{}];",
        ...sources,
        "packages/a/eslint.config.mjs": config("b"),
        "packages/b/eslint.config.mjs": config("a"),
      });
      await using proc = spawn({
        cmd: [bunExe(), "lint", "--threads", "2", "-f", "json-with-metadata"],
        env: { ...env, ...more },
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      if (exitCode !== 1) console.error(stderr);
      type Result = { filePath: string; messages: { ruleId: string | null }[] };
      const results: Result[] = JSON.parse(stdout).results;
      const rules = results.map(it => [basename(dirname(it.filePath)), it.messages.map(it => it.ruleId)] as const);
      expect(rules.filter(([, rules]) => rules.length > 0).sort()).toEqual([
        ["a", ["no-var"]],
        ["b", ["no-var"]],
      ]);
      expect(exitCode).toBe(1);
    },
    timeout,
  );

  // No signal handler forwards it to one of several children.
  test.skipIf(isWindows)(
    "a signal that ends bun lint ends every process that loads one",
    async () => {
      const config = `import { writeFileSync } from "node:fs";
        writeFileSync(new URL("./pid.txt", import.meta.url), String(process.pid));
        await new Promise(() => setInterval(() => {}, 1000));
        export default [];`;
      using dir = tempDir("bun-lint-config-processes", {
        "eslint.config.mjs": "export default [{}];",
        ...sources,
        "packages/a/eslint.config.mjs": config,
        "packages/b/eslint.config.mjs": config,
      });
      const deadline = Date.now() + (slow ? 60_000 : 15_000);
      const until = async (condition: () => boolean) => {
        while (!condition() && Date.now() < deadline) await new Promise(resolve => setImmediate(resolve));
        return condition();
      };
      const isRunning = (pid: number) => {
        try {
          // An exited process keeps its pid until it's reaped: state Z (zombie), then briefly X (dead).
          if (isLinux) return !/^\d+ \(.*\) [ZX] /s.test(readFileSync(`/proc/${pid}/stat`, "utf8"));
          process.kill(pid, 0);
          return true;
        } catch {
          return false;
        }
      };
      const pids = () =>
        ["a", "b"].map(name => {
          try {
            return Number(readFileSync(join(String(dir), "packages", name, "pid.txt"), "utf8"));
          } catch {
            return 0;
          }
        });
      await using proc = spawn({
        cmd: [bunExe(), "lint", "--threads", "2"],
        env,
        cwd: String(dir),
        stdout: "ignore",
        stderr: "ignore",
      });
      try {
        expect(await until(() => pids().every(pid => pid !== 0))).toBe(true);
        expect(pids().map(isRunning)).toEqual([true, true]);
        proc.kill("SIGTERM");
        await proc.exited;
        expect(proc.signalCode).toBe("SIGTERM");
        expect(await until(() => !pids().some(isRunning))).toBe(true);
      } finally {
        for (const pid of pids()) {
          // It may exit at any moment, so don't check first. ESRCH means it's already gone.
          try {
            if (pid !== 0) process.kill(pid, "SIGKILL");
          } catch {}
        }
      }
    },
    timeout,
  );
});
