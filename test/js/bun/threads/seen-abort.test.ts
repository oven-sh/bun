import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir, tls } from "harness";
import { join } from "node:path";
import { names as reads } from "./read-abort-fixture.js";
import { names as uploads } from "./seen-abort-fixture.js";

async function run(cmd: string[], env = {}) {
  using dir = tempDir("threads-seen-abort", {});
  await using proc = Bun.spawn({
    cmd,
    cwd: String(dir),
    env: { ...bunEnv, BUN: bunExe(), TLS: JSON.stringify(tls), ...env },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

const carriers = {
  "one carrier": { BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" },
  "eight carriers": { BUN_JSC_jsThreadCarriers: "8" },
};

describe.each([
  ["seen-abort-fixture.js", uploads],
  ["read-abort-fixture.js", reads],
  ["read-abort-optimized-fixture.js", ["no value is kept across a read"]],
])("%s", (file, names) => {
  const fixture = join(import.meta.dir, file);

  function testCases(names: string[], modes: object, command: () => string[]) {
    describe.each(Object.entries(modes))("%s", (_, env) => {
      test.concurrent.each(names)("%s", async name => {
        expect(await run([...command(), name], env)).toEqual({ stdout: "done\n", stderr: "", exitCode: 0 });
      });
    });
  }

  describe("bun --useJSThreads", () => {
    testCases(names, { ...carriers, interpreter: { BUN_JSC_useJIT: "0" } }, () => [
      bunExe(),
      "--useJSThreads",
      fixture,
    ]);
  });

  describe("bun compile", () => {
    let dir: ReturnType<typeof tempDir>;
    let executable: string;

    beforeAll(async () => {
      dir = tempDir("threads-seen-abort-compiled", {});
      executable = join(String(dir), isWindows ? "abort.exe" : "abort");
      expect(await run([bunExe(), "compile", fixture, "--outfile", executable])).toMatchObject({ exitCode: 0 });
    }, 120_000);

    afterAll(() => dir[Symbol.dispose]());

    // The others load code at run time.
    testCases(
      names.filter(it => !/node:vm|require\(\)/.test(it)),
      carriers,
      () => [executable],
    );
  });
});

test.concurrent.each(["aborted", "reason", "throwIfAborted()"])(
  "the compiler expects code behind %s",
  async read => {
    using dir = tempDir("threads-seen-abort-sharing", {
      "main.js": `const signal = AbortSignal.timeout(1e6);\nnew Thread(() => void signal.${read});`,
    });
    const { stdout, stderr, exitCode } = await run([
      bunExe(),
      "compile",
      "--explain=sharing",
      join(String(dir), "main.js"),
    ]);
    expect(stdout + stderr).toMatch(/a thread may run untracked code at .*main\.js:2:/);
    expect(exitCode).toBe(0);
  },
  120_000,
);
