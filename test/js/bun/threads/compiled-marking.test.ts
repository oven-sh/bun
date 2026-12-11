import { afterAll, beforeAll, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";

async function run(cmd: string[], env: Record<string, string> = {}) {
  await using proc = Bun.spawn({ cmd, env: { ...bunEnv, ...env }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

let dir: ReturnType<typeof tempDir>;
let executable: string;
beforeAll(async () => {
  dir = tempDir("threads-compiled-marking", {});
  executable = join(String(dir), isWindows ? "program.exe" : "program");
  const fixture = join(import.meta.dir, "compiled-marking-fixture.js");
  expect(await run([bunExe(), "compile", fixture, "--outfile", executable])).toMatchObject({ exitCode: 0 });
}, 120_000);
afterAll(() => dir[Symbol.dispose]());

// One full collection follows the other, in batches, and with pauses too short to do the marking.
const marking = {
  BUN_JSC_minBytesToMarkInBatches: "0",
  BUN_JSC_collectContinuously: "1",
  BUN_JSC_useGenerationalGC: "0",
  BUN_JSC_minimumGCPauseMS: "0.01",
  BUN_JSC_gcPauseScale: "0.01",
  BUN_JSC_scribbleFreeCells: "1",
};

test.each(["onlyReferenceMovesBetweenHolders", "cachedStructuresDie"])(
  "%s",
  async name => {
    expect(await run([executable, name], marking)).toEqual({ stdout: name + "\n", stderr: "", exitCode: 0 });
  },
  120_000,
);
