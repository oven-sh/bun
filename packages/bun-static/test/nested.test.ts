// One collection starts others when memory is short. See static_tier/pending.h.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

const PROGRAMS = [
  ["joint/idle.mjs", "0"],
  ["joint/symbols.mjs", "200"],
  ["nested/listeners.mjs", "5000"],
  ["nested/remains.mjs", "1000"],
];

describe.skipIf(!hasTier || isASAN).each(["parts", "inference"])("feigned pressure, --without %s", without => {
  test.concurrent.each(PROGRAMS)(
    "%s",
    async (name, count) => {
      using directory = tempDir("bun-static-nested", {});
      async function run(cmd: string[], env = {}) {
        await using proc = Bun.spawn({ cmd, cwd: String(directory), stderr: "pipe", env: { ...bunEnv, ...env } });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        return { stdout, stderr, exitCode };
      }
      const source = join(import.meta.dir, name);
      const expected = { stdout: (await run([bunExe(), source, count])).stdout, stderr: "", exitCode: 0 };
      const build = [bunExe(), join(import.meta.dir, "../cli.ts"), source, "-o", "main", "--without", without];
      async function runWith(tool: string) {
        for (let seed = 1; seed <= 8; seed++)
          expect(await run(["./main", count], { [tool]: `${seed}`, BUN_STATIC_PRESSURE: "1" })).toEqual(expected);
      }
      expect(await run(build, { BUN_STATIC_INSPECT: "1" })).toMatchObject({ exitCode: 0 });
      await runWith("BUN_STATIC_INSPECT");
      expect(await run([...build, "--check"])).toMatchObject({ exitCode: 0 });
      await runWith("BUN_STATIC_STRESS");

      // Only a program without the engine prints its statistics.
      if (name !== "nested/remains.mjs") return;
      async function collections(BUN_STATIC_PRESSURE?: string) {
        const env = { BUN_STATIC_STRESS: "0", BUN_STATIC_STATS: "1", BUN_STATIC_PRESSURE };
        return Number(/collections: (\d+)/.exec((await run(["./main", count], env)).stderr)![1]);
      }
      expect(await collections("1")).toBeGreaterThan((await collections()) + 10);
    },
    600_000,
  );
});
