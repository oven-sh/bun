import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");
/** The megabytes that each case has to do with. With 0, only its result counts. */
// prettier-ignore
const LIMITS = {
  margins: { text: 0, texts: 0, decoding: 245, pieces: 200, letters: 160, normal: 0, numbers: 0, nested: 330, chain: 260, rows: 320, matches: 0, query: 220 },
  copies: { spread: 130, assign: 140, clone: 140, inspect: 250, variables: 250, cookies: 0, json5: 0, lengths: 200, form: 170, odd: 0 },
  chunks: { chunks: 280 },
};
/** Where only some kinds of programs have one. */
const OWN_LIMITS: Record<string, Record<string, number>> = {
  inference: { cookies: 145, json5: 300 },
  parts: { text: 195, matches: 155 },
  "parts,closed": { text: 195 },
};
const sourceOf = (name: string) => join(import.meta.dir, "scarcity", name + ".mjs");

describe.skipIf(!hasTier).each(Object.keys(OWN_LIMITS))("no more memory than Bun, --without %s", without => {
  let directory: ReturnType<typeof tempDir>;
  async function run(cmd: string[], env = {}) {
    await using proc = Bun.spawn({ cmd, cwd: String(directory), stderr: "pipe", env: { ...bunEnv, ...env } });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
    return stdout.split(" ");
  }
  const build = (name: string, output: string, ...flags: string[]) =>
    run([bunExe(), join(import.meta.dir, "../cli.ts"), sourceOf(name), "-o", output, "--without", without, ...flags]);
  beforeAll(async () => {
    directory = tempDir("bun-static-margins", {});
    await Promise.all(Object.keys(LIMITS).flatMap(p => [isASAN || build(p, p), build(p, p + "-checked", "--check")]));
  }, 900_000);
  afterAll(() => directory[Symbol.dispose]());

  for (const [program, limits] of Object.entries(LIMITS))
    describe.each(Object.entries(limits))("%s", (name, usual) => {
      const limit = OWN_LIMITS[without][name] ?? usual;
      test.skipIf(isASAN)(
        "within its limit",
        async () => {
          const [[expected], [result, peak]] = await Promise.all([
            run([bunExe(), sourceOf(program), name, "1"]),
            run(["./" + program, name, "1"], { BUN_STATIC_MEMORY_MB: String(limit || 300) }),
          ]);
          expect(result).toBe(expected);
          if (limit) expect(+peak).toBeLessThanOrEqual(limit);
        },
        120_000,
      );
      test("under stress", async () => {
        const scale = /^(text|decoding|pieces|letters|normal)/.test(name) ? "0.07" : "0.001";
        const [expected] = await run([bunExe(), sourceOf(program), name, scale]);
        const runs = ["2", "7", "13"].map(BUN_STATIC_STRESS =>
          run(["./" + program + "-checked", name, scale], { BUN_STATIC_STRESS }),
        );
        for (const [result] of await Promise.all(runs)) expect(result).toBe(expected);
      }, 300_000);
    });
});
