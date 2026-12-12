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

const slow = isDebug || isASAN;
// Each test starts three or more processes. On one core, those of a debug build with ASAN take 4.9 s.
const timeout = slow ? 30_000 : undefined;
// More directories than the walk visits before it starts threads.
const names = ["a", "b", "c", "d", "e", "f", "g", "h", "i"];
// As many config files are loaded at the same time as fit in half of the memory, at 512 MB each.
const memoryForOne = String(1 << 30);
const memoryForMany = String(16 * (1 << 30));

/** Polls until `condition` holds. False if it doesn't in time. */
async function until(condition: () => boolean) {
  const deadline = Date.now() + (slow ? 20_000 : 4_000);
  while (!condition() && Date.now() < deadline) await new Promise(resolve => setImmediate(resolve));
  return condition();
}

/** Field `index` of /proc/pid/stat, counted like proc(5) does, or undefined if the process is gone. */
function stat(pid: number, index: number) {
  try {
    // The second field is the name in parentheses, and the name can have spaces.
    return readFileSync(`/proc/${pid}/stat`, "utf8")
      .replace(/^.*\) /s, "")
      .split(" ")[index - 3];
  } catch {}
}

function isRunning(pid: number) {
  // An exited process keeps its pid until it's reaped: state Z (zombie), then briefly X (dead).
  if (isLinux) return !["Z", "X", undefined].includes(stat(pid, 3));
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** The pid that each of `files` holds. 0 for a file that isn't written yet. */
function pidsIn(files: string[]) {
  return files.map(file => {
    try {
      return Number(readFileSync(file, "utf8"));
    } catch {
      return 0;
    }
  });
}

function end(pids: number[]) {
  for (const pid of pids) {
    // It may exit at any moment, so don't check first. ESRCH means it's already gone.
    try {
      if (pid !== 0) process.kill(pid, "SIGKILL");
    } catch {}
  }
}

/** A config file's text. The one that starts first sees the one in `other` only if both run at once. */
const seesOther = (other: string, config: string) => `import { existsSync, writeFileSync } from "node:fs";
  writeFileSync(new URL("./started", import.meta.url), "");
  const other = new URL("../${other}/started", import.meta.url);
  const deadline = Date.now() + ${slow ? 15_000 : 3_000};
  while (!existsSync(other) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 5));
  const seen = existsSync(other);
  export default ${config};`;

/** The rules that report something in each directory, from the output of `-f json-with-metadata`. */
function rulesByDirectory(stdout: string) {
  type Result = { filePath: string; messages: { ruleId: string | null }[] };
  const results: Result[] = JSON.parse(stdout).results;
  const rules = results.map(it => [basename(dirname(it.filePath)), it.messages.map(it => it.ruleId)] as const);
  return rules.filter(([, rules]) => rules.length > 0).sort();
}

describe.concurrent("config files in sibling directories", () => {
  test.each([
    ["", {}],
    // In this mode bun supervises a child that it waits for in the foreground.
    [" with --no-orphans", { BUN_FEATURE_FLAG_NO_ORPHANS: "1" }],
  ])(
    "bun lint loads them at the same time%s",
    async (_, more) => {
      const config = `[{ rules: { [seen ? "no-var" : "no-debugger"]: "error" } }]`;
      using dir = tempDir("bun-lint-config-processes", {
        "eslint.config.mjs": "export default [{}];",
        ...Object.fromEntries(names.map(name => [`packages/${name}/index.js`, "var x;\ndebugger;\n"])),
        "packages/a/eslint.config.mjs": seesOther("b", config),
        "packages/b/eslint.config.mjs": seesOther("a", config),
      });
      await using proc = spawn({
        cmd: [bunExe(), "lint", "--threads", "2", "-f", "json-with-metadata"],
        env: { ...env, BUN_LINT_MEMORY: memoryForMany, ...more },
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      if (exitCode !== 1) console.error(stderr);
      expect(rulesByDirectory(stdout)).toEqual([
        ["a", ["no-var"]],
        ["b", ["no-var"]],
      ]);
      expect(exitCode).toBe(1);
    },
    timeout,
  );

  test(
    "bun fmt loads them at the same time",
    async () => {
      using dir = tempDir("bun-fmt-config-processes", {
        ".prettierignore": "prettier.config.mjs\n",
        // Right only with semicolons.
        ...Object.fromEntries(names.map(name => [`packages/${name}/index.js`, "x;\n"])),
        "packages/a/prettier.config.mjs": seesOther("b", "{ semi: seen }"),
        "packages/b/prettier.config.mjs": seesOther("a", "{ semi: seen }"),
      });
      await using proc = spawn({
        cmd: [bunExe(), "fmt", "--check", "--threads", "2"],
        env: { ...env, BUN_LINT_MEMORY: memoryForMany },
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      // The files that need formatting are listed on stdout.
      expect({ stdout, stderr }).toEqual({ stdout: "", stderr: expect.stringContaining("All 9 files are formatted.") });
      expect(exitCode).toBe(0);
    },
    timeout,
  );

  test(
    "bun lint loads only as many at the same time as fit in memory",
    async () => {
      // The first one gives the other one the time that a process needs to start. The other one starts only when the
      // first has finished, and then doesn't wait.
      const config = (other: string) => `import { existsSync, writeFileSync } from "node:fs";
        writeFileSync(new URL("./started", import.meta.url), "");
        const [started, finished] = ["started", "finished"].map(name => new URL("../${other}/" + name, import.meta.url));
        const deadline = Date.now() + ${slow ? 3_000 : 1_000};
        while (!existsSync(started) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 5));
        const alone = existsSync(finished) || !existsSync(started);
        writeFileSync(new URL("./finished", import.meta.url), "");
        export default [{ rules: { [alone ? "no-var" : "no-debugger"]: "error" } }];`;
      using dir = tempDir("bun-lint-config-processes", {
        "eslint.config.mjs": "export default [{}];",
        ...Object.fromEntries(names.map(name => [`packages/${name}/index.js`, "var x;\ndebugger;\n"])),
        "packages/a/eslint.config.mjs": config("b"),
        "packages/b/eslint.config.mjs": config("a"),
      });
      await using proc = spawn({
        cmd: [bunExe(), "lint", "--threads", "2", "-f", "json-with-metadata"],
        env: { ...env, BUN_LINT_MEMORY: memoryForOne },
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      if (exitCode !== 1) console.error(stderr);
      expect(rulesByDirectory(stdout)).toEqual([
        ["a", ["no-var"]],
        ["b", ["no-var"]],
      ]);
      expect(exitCode).toBe(1);
    },
    timeout,
  );

  // No signal handler forwards it to one of several children.
  test.skipIf(isWindows).each([
    ["waits", "await new Promise(() => setInterval(() => {}, 1000));"],
    // On other platforms the parent's exit arrives as an event, and an event loop that never turns doesn't get it.
    ...(isLinux ? [["spins", "for (;;);"]] : []),
  ])(
    "a signal that ends bun lint ends every process that loads one and %s forever",
    async (_, forever) => {
      const config = `import { writeFileSync } from "node:fs";
        writeFileSync(new URL("./pid.txt", import.meta.url), String(process.pid));
        ${forever}
        export default [];`;
      using dir = tempDir("bun-lint-config-processes", {
        "eslint.config.mjs": "export default [{}];",
        ...Object.fromEntries(names.map(name => [`packages/${name}/index.js`, "var x;\n"])),
        "packages/a/eslint.config.mjs": config,
        "packages/b/eslint.config.mjs": config,
      });
      const pids = () => pidsIn(["a", "b"].map(name => join(String(dir), "packages", name, "pid.txt")));
      await using proc = spawn({
        cmd: [bunExe(), "lint", "--threads", "2"],
        env: { ...env, BUN_LINT_MEMORY: memoryForMany },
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
        end(pids());
      }
    },
    timeout,
  );

  // Only a child that bun supervises in the foreground gets a process group of its own, and there can be only one.
  test.skipIf(!isLinux)(
    "with --no-orphans, a process that loads one stays in bun lint's process group",
    async () => {
      using dir = tempDir("bun-lint-config-processes", {
        "eslint.config.mjs": `import { writeFileSync } from "node:fs";
          writeFileSync(new URL("./pid.txt", import.meta.url), String(process.pid));
          await new Promise(() => setInterval(() => {}, 1000));
          export default [];`,
        "a.js": "a;\n",
      });
      const pids = () => pidsIn([join(String(dir), "pid.txt")]);
      await using proc = spawn({
        cmd: [bunExe(), "lint"],
        env: { ...env, BUN_FEATURE_FLAG_NO_ORPHANS: "1" },
        cwd: String(dir),
        stdout: "ignore",
        stderr: "ignore",
      });
      try {
        expect(await until(() => pids()[0] !== 0)).toBe(true);
        const group = (pid: number) => stat(pid, 5);
        expect(group(pids()[0])).toBe(group(proc.pid));
        proc.kill("SIGTERM");
        await proc.exited;
        expect(proc.signalCode).toBe("SIGTERM");
        expect(await until(() => !pids().some(isRunning))).toBe(true);
      } finally {
        end(pids());
      }
    },
    timeout,
  );

  // For example a supervisor that is killed when its own time is up.
  test.skipIf(isWindows)(
    "with --no-orphans, bun lint and a process that loads one end when the parent of bun lint is killed",
    async () => {
      using dir = tempDir("bun-lint-config-processes", {
        "eslint.config.mjs": `import { writeFileSync } from "node:fs";
          writeFileSync(new URL("./pid.txt", import.meta.url), String(process.pid));
          for (;;);
          export default [];`,
        "a.js": "a;\n",
        "parent.mjs": `import { writeFileSync } from "node:fs";
          const lint = Bun.spawn({
            cmd: [process.execPath, "lint"],
            env: { ...process.env, BUN_FEATURE_FLAG_NO_ORPHANS: "1" },
            stdio: ["ignore", "ignore", "ignore"],
          });
          writeFileSync("lint-pid.txt", String(lint.pid));
          await lint.exited;`,
      });
      const pids = () => pidsIn(["lint-pid.txt", "pid.txt"].map(name => join(String(dir), name)));
      await using parent = spawn({
        cmd: [bunExe(), "parent.mjs"],
        env,
        cwd: String(dir),
        stdout: "ignore",
        stderr: "ignore",
      });
      try {
        expect(await until(() => pids().every(pid => pid !== 0))).toBe(true);
        expect(pids().map(isRunning)).toEqual([true, true]);
        parent.kill("SIGKILL");
        await parent.exited;
        expect(await until(() => !pids().some(isRunning))).toBe(true);
      } finally {
        end(pids());
      }
    },
    timeout,
  );
});
