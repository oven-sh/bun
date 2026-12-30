// For the tests that compare a program with plain Bun, with and without the engine.
import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

export const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes(
  "INTERFACE",
);

type Variables = Record<string, string | undefined>;

export async function run(cmd: string[], cwd: string, variables: Variables = {}) {
  const env = { ...bunEnv, ...variables };
  await using proc = Bun.spawn({ cmd: isASAN ? ["setarch", "-R", ...cmd] : cmd, stderr: "pipe", env, cwd });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr: stderr.replace(/collections: \d+\n/g, ""), exitCode };
}
export async function buildInParts(source: string, directory: string, ...flags: string[]) {
  const [cli, output] = [join(import.meta.dir, "../cli.ts"), join(directory, "main")];
  const built = await run([bunExe(), cli, source, "-o", output, "--without", "inference", ...flags], directory);
  expect(built).toMatchObject({ exitCode: 0 });
  return output;
}
/** Makes "main" in that directory too, but returns what the build has printed. */
export async function buildClosed(source: string, directory: string, ...flags: string[]) {
  const cli = join(import.meta.dir, "../cli.ts");
  const built = await run([bunExe(), cli, source, "-o", "main", "--without", "parts", ...flags], directory);
  expect(built).toMatchObject({ exitCode: 0 });
  expect(built.stdout + built.stderr).not.toContain("objects are dynamic");
  return built.stdout + built.stderr;
}

/** The engine must not start with any of the settings. With the first, it is also made to start at each checkpoint of system/common.js. */
export async function expectSameAsBun(name: string, settings: Variables[] = [{}], varying = /$^/) {
  using directory = tempDir("bun-static-compared", {});
  const source = join(import.meta.dir, name);
  const output = await buildInParts(source, `${directory}`, "--check");
  const checkpoints = readFileSync(source, "utf8").match(/\bcheckpoint\b/g)?.length ?? 1;
  async function resultOf(cmd: string[], variables: Variables) {
    const { stdout, stderr, exitCode } = await run(cmd, `${directory}`, variables);
    return { variables, stdout: stdout.replace(varying, ""), stderr: stderr.replace(varying, ""), exitCode };
  }
  for (const variables of [
    ...settings.map(setting => ({ ...setting, BUN_STATIC_STATS: "requests" })),
    ...Array.from({ length: checkpoints }, (_, n) => ({ ...settings[0], ENGINE_AT: `${n + 1}` })),
  ]) {
    const expected = await resultOf([bunExe(), "--no-install", source], variables);
    expect(expected.stdout + expected.stderr).not.toBe("");
    expect(await resultOf([output], variables)).toEqual(expected);
  }
}
