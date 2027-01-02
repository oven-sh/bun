import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");
const PROGRAMS = join(import.meta.dir, "utilities");
const PARTS = ["--without", "inference"];

async function run(cmd: string[], variables = {}) {
  using cwd = tempDir("bun-static-utilities", {});
  const env = { ...bunEnv, PLAIN_BUN: bunExe(), ...variables };
  await using proc = Bun.spawn({ cmd: isASAN ? ["setarch", "-R", ...cmd] : cmd, stderr: "pipe", env, cwd: `${cwd}` });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr: stderr.replace(/^collections.*\n/gm, ""), exitCode };
}

// Each program prints what it does in plain Bun, also if the engine starts at one of its checkpoints.
describe.concurrent.skipIf(!hasTier)("processes and utilities", () => {
  test.each(readdirSync(PROGRAMS))("%s", async name => {
    using directory = tempDir("bun-static-utilities", {});
    const [source, output] = [join(PROGRAMS, name), `${directory}/main`];
    const text = readFileSync(source, "utf8");
    const checkpoints = text.match(/\bcheckpoint\b/g)?.length ?? 0;
    const atFirst = text.includes("// It needs no engine.") ? { BUN_STATIC_STATS: "requests" } : {};
    for (const flags of [[...PARTS, "--check"], PARTS, ...(text.includes("// Also with inference.") ? [[]] : [])]) {
      const built = await run([bunExe(), join(import.meta.dir, "../cli.ts"), source, "-o", output, ...flags]);
      expect(built).toMatchObject({ exitCode: 0 });
      for (let at = 0; at <= checkpoints; at++) {
        const variables = at ? { ENGINE_AT: `${at}` } : flags.length ? atFirst : {};
        let expected = await run([bunExe(), source], variables);
        const actual = await run([output], variables);
        // Under load, plain Bun takes a signal a turn later in about one run of 1,000. The executable has one try.
        if (name === "signal-comes-first.js" && expected.stdout !== actual.stdout)
          expected = await run([bunExe(), source], variables);
        expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
        expect({ at, flags, ...actual }).toEqual({ at, flags, ...expected });
      }
    }
  });
});
