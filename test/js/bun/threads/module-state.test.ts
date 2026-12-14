import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isWindows, tempDir, tls } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const fixture = join(import.meta.dir, "module-state-fixture.cjs");
const rows = Array.from(readFileSync(fixture, "utf8").matchAll(/^row\("(.+?)"/gm), ([, name]) => name);

// Finds races where the machine has no free cores too.
const takingTurns = {
  BUN_JSC_jsThreadCarriers: "1",
  BUN_JSC_jsThreadSpareCarriers: "0",
  BUN_JSC_jsThreadTimeSlice: "100",
  BUN_JSC_jsThreadsPreemptAtPolls: "200",
};

async function run(cmd: string[], env = {}) {
  using dir = tempDir("threads-module-state", {});
  await using proc = Bun.spawn({
    cmd,
    env: { ...bunEnv, ...env, TLS_OPTIONS: JSON.stringify(tls), SLOWDOWN: isDebug || isASAN ? "10" : "1" },
    cwd: String(dir),
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

function testRows(command: () => string[], env = {}) {
  test.concurrent.each(rows)("%s", async name => {
    expect(await run([...command(), name], env)).toEqual({ stdout: "done\n", stderr: "", exitCode: 0 });
  });
}

describe("bun --useJSThreads", () => testRows(() => [bunExe(), "--useJSThreads", fixture]));

describe("on one native thread", () => testRows(() => [bunExe(), "--useJSThreads", fixture], takingTurns));

describe("bun compile", () => {
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-module-state", {});
    executable = join(String(dir), isWindows ? "module-state.exe" : "module-state");
    expect(await run([bunExe(), "compile", fixture, "--outfile", executable])).toMatchObject({ exitCode: 0 });
  }, 240_000);

  afterAll(() => dir[Symbol.dispose]());

  testRows(() => [executable]);
});
