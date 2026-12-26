import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

async function run(cwd: string, cmd: string[], env = {}) {
  await using proc = Bun.spawn({ cmd, cwd: `${cwd}`, stderr: "pipe", env: { ...bunEnv, ...env } });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ cmd, stderr, exitCode }).toMatchObject({ exitCode: 0 });
  return stdout;
}
const [cli, program] = [join(import.meta.dir, "../cli.ts"), join(import.meta.dir, "integer-keys.js")];
const build = (cwd: string, env = {}) =>
  run(cwd, [bunExe(), cli, program, "-o", "main", "--without", "inference"], env);

describe.concurrent.skipIf(!hasTier)("objects with ascending integer keys", () => {
  test.skipIf(isASAN)(
    "take little memory",
    async () => {
      using cwd = tempDir("bun-static-integer-keys", {});
      await build(cwd);
      expect(parseInt(await run(cwd, ["./main", "12000"]))).toBeLessThan(66);
    },
    300_000,
  );

  test("are intact under the inspector", async () => {
    using cwd = tempDir("bun-static-integer-keys", {});
    const env = { BUN_STATIC_INSPECT: "1" };
    await build(cwd, env);
    await run(cwd, ["./main", "2400"], env);
  }, 300_000);
});
