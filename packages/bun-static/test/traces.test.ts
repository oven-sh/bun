// The programs of test/traces must print what they print under Bun, but for directories and excerpts of the source.

import { expect, test } from "bun:test";
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const cwd = join(import.meta.dir, "traces");
const linesOf = (text: string) =>
  text
    .replace(/[^\s("]*\//g, "")
    .split("\n")
    .filter(line => !/^( *\d+ \|.*| *\^|Bun v.*|)$/.test(line));
async function run(...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, cwd, stderr: "pipe", env: { ...process.env, BUN_DEBUG_QUIET_LOGS: "1" } });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  // Bun's reports have other columns than its stacks.
  return { stdout: linesOf(stdout), stderr: linesOf(stderr.replace(/^ +|:\d+(?=\)?$)/gm, "")), exitCode };
}
const hasTier = !(await run(process.execPath, "--static-tier", "--describe")).exitCode;

for (const [name, modes, exitCode] of [
  ["frames.ts", ["closed", "closed,layouts", "inference", "inference,system"], 0],
  ["uncaught.mjs", ["", "inference", "inference,system"], 1],
  ["reports.mjs", ["", "closed", "inference", "inference,system"], 1],
  ["tails.mjs", ["", "closed,layouts", "inference"], 0],
  ["dynamic-tails.mjs", ["inference", "inference,system"], 0],
] as const)
  for (const without of modes)
    test.concurrent.skipIf(!hasTier)(`${name}${without && ` without ${without}`}`, async () => {
      using directory = mkdtempDisposableSync(join(tmpdir(), "bun-static-traces-"));
      const exe = join(directory.path, "program");
      const flags = without ? ["--without", without] : [];
      const build = await run(process.execPath, "../../cli.ts", name, "-o", exe, "--check", ...flags);
      const warnings = without.includes("system") ? ["warning: there is no system library"] : [];
      expect(build).toMatchObject({ stderr: warnings, exitCode: 0 });
      if (!without) expect(build.stdout[0]).not.toContain("dynamic");
      const { stdout, stderr } = await run(process.execPath, name);
      expect(await run(exe)).toEqual({ stdout, stderr, exitCode });
    });
