import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");
const here = (path: string) => join(import.meta.dir, path);

async function run(env: object, ...cmd: string[]) {
  if (isASAN) cmd.unshift("setarch", "-R");
  await using proc = Bun.spawn({ cmd, stderr: "pipe", env: { ...bunEnv, ...env } });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

describe.concurrent.skipIf(!hasTier)("proofs", () => {
  const STEPS = here("fuzzers/proofs/steps.txt");
  const steps = { STEPS, KINDS: "object", CASES: `${readFileSync(STEPS, "utf8").split(/[\xa6\n]/).length}` };
  test.each([
    ["steps that reviews have found, doubted", steps, 5],
    ["steps that reviews have found, relied on", steps, 6],
    ["effects in front of checks that fail", { SURPRISES: "1", CASES: "1500", BUN_STATIC_FICKLE: "1" }, 2],
    ["owned strings that are their own result", { TEXTS: "1", CASES: "1000" }, 4],
    ["a profile that lies", { PIPES: "1", CASES: "500", BUN_STATIC_CHAOS: "4" }, 2],
    ["pipes, audited", { PIPES: "1", CASES: "500", BUN_STATIC_AUDIT: "1" }, 2],
  ])("%s", async (_, env, seed) => {
    expect(await run(env, bunExe(), here("fuzzers/proofs/run.ts"), `${seed}`, "1")).toEqual({
      stdout: `0 findings in ${env.CASES} cases\n`,
      stderr: "",
      exitCode: 0,
    });
  });

  test("doubts accept an owned argument of a function's tail call of itself", async () => {
    using directory = tempDir("bun-static-proofs", {
      "main.mjs": `
        function sum(n, pair) { if (!n) return pair[0]; return sum(n - 1, [pair[0] + n, n]); }
        let total = 0;
        for (let n = 0; n < 2000; n++) total += sum(n % 9, [0, 0]);
        console.log(total);`,
    });
    const exe = `${directory}/main`;
    const build = [bunExe(), here("../cli.ts"), exe + ".mjs", "-o", exe, "--sealed"];
    expect(await run({ BUN_STATIC_DOUBT: "1" }, ...build)).toMatchObject({ exitCode: 0 });
    expect(await run({}, exe)).toEqual({ stdout: "26641\n", stderr: "", exitCode: 0 });
  });

  test("facts about patterns are checked after their fast paths have ended", async () => {
    using directory = tempDir("bun-static-proofs", {
      "main.mjs": `
        const hide = x => [x, JSON.parse("0")][process.argv.length - 2];
        try { hide(Object.defineProperty)(Object.getPrototypeOf(hide(/s/)), Symbol.match, { enumerable: true }); } catch {}
        console.log(new RegExp(/s/).test("s"), /s/.source);`,
    });
    const exe = `${directory}/main`;
    const build = [bunExe(), here("../cli.ts"), exe + ".mjs", "-o", exe, "--sealed", "--without=inference"];
    expect(await run({ BUN_STATIC_DOUBT: "1" }, ...build)).toMatchObject({ exitCode: 0 });
    expect(await run({}, exe)).toEqual({ stdout: "true s\n", stderr: "", exitCode: 0 });
  });

  test("nothing changes a sealed built-in", async () => {
    using directory = tempDir("bun-static-proofs", { "main.cjs": readFileSync(here("seal.js")) });
    const exe = `${directory}/main`;
    expect(await run({}, bunExe(), here("../cli.ts"), exe + ".cjs", "-o", exe, "--sealed")).toMatchObject({
      exitCode: 0,
    });
    const ways = +(await run({}, exe)).stdout;
    expect(ways).toBeGreaterThan(0);
    for (let way = 0; way < ways; way++)
      expect({ way, ...(await run({}, exe, `${way}`)) }).toEqual({ way, stdout: "", stderr: "", exitCode: 0 });
  });
});
