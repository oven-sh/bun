import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { names } from "./abort-fixture.js";

const fixture = join(import.meta.dir, "abort-fixture.js");
const limits = isDebug || isASAN ? { STEPS: "5", PATIENCE_MS: "60000" } : { STEPS: "20", PATIENCE_MS: "4000" };

async function run(cmd: string[], env = {}) {
  using dir = tempDir("threads-abort", {});
  await using proc = Bun.spawn({ cmd, cwd: String(dir), env: { ...bunEnv, ...limits, ...env }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

function testCases(command: () => string[]) {
  describe.each([
    ["one carrier", { BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" }],
    ["eight carriers", { BUN_JSC_jsThreadCarriers: "8" }],
  ])("%s", (_, env) => {
    test.concurrent.each(names)("%s", async name => {
      expect(await run([...command(), name], env)).toEqual({ stdout: "done\n", stderr: "", exitCode: 0 });
    });
  });
}

describe("bun --useJSThreads", () => testCases(() => [bunExe(), "--useJSThreads", fixture]));

describe("bun compile", () => {
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-abort-compiled", {});
    executable = join(String(dir), isWindows ? "abort.exe" : "abort");
    expect(await run([bunExe(), "compile", fixture, "--outfile", executable])).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  testCases(() => [executable]);
});
