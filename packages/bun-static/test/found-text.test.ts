// What test/fuzzers/text has found. Each program must print what it does in Bun.

import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const hasTier = Bun.spawnSync([process.execPath, "--static-tier", "--describe"]).stdout.includes("function ");
const directory = mkdtempSync(join(tmpdir(), "bun-static-found-text-"));
afterAll(() => rmSync(directory, { recursive: true }));

async function run(...cmd: string[]) {
  // The system's files do not have the second.
  const TZ = cmd.at(-1)!.includes("zones") ? "America/New_York" : "asia/tokyo";
  await using proc = Bun.spawn({
    cmd,
    env: { ...process.env, BUN_OPTIONS: undefined, BUN_STATIC_VERIFY: "1", BUN_STATIC_STATS: "1", TZ },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
const MODES: [string, string[], RegExp][] = [
  ["closed", [], /^\d+ functions;/],
  ["open", ["--without", "closed"], /^some objects are dynamic/],
  ["parts", ["--without", "inference"], /in parts/],
];
const programs = join(import.meta.dir, "found/text");

describe.skipIf(!hasTier).each(readdirSync(programs).filter(name => name !== "common.js"))("%s", name => {
  test.concurrent.each(MODES.slice(+name.startsWith("open-")))("%s", async (mode, flags, summary) => {
    const [path, exe] = [join(programs, name), join(directory, `${mode}-${name}.exe`)];
    const build = await run(process.execPath, join(import.meta.dir, "../cli.ts"), path, "-o", exe, ...flags);
    expect(build).toMatchObject({ stdout: expect.stringMatching(summary), exitCode: 0 });
    const [actual, expected] = await Promise.all([run(exe), run(process.execPath, path)]);
    expect(actual).toMatchObject({ stdout: expected.stdout, exitCode: 0 });
    if (/bigints|limits|urls/.test(name)) expect(actual.stderr).not.toContain("starting the engine");
  });
});

test.skipIf(!hasTier)("a pattern that carries its source keeps the mark that saved profiles have", async () => {
  const { compilePattern, markOf } = await import("../src/parts/matchers");
  const { hashOfPattern } = await import("../src/patterns");
  const hash = hashOfPattern(compilePattern("/^(?:a+b)*c").code!);
  expect(hash).toBe(584808829);

  // The interpreter sets the same one.
  const [path, exe, profile] = ["mark.js", "mark.exe", "mark.profile"].map(name => join(directory, name));
  await Bun.write(path, 'console.log(/^(?:a+b)*c/.test("ab".repeat(500 * process.argv.length) + "c"))');
  const flags = ["--without", "inference,patterns", "--record", profile];
  expect(await run(process.execPath, join(import.meta.dir, "../cli.ts"), path, "-o", exe, ...flags)).toMatchObject({
    exitCode: 0,
  });
  const lane = Bun.file(profile).size / 4;
  expect(await run(exe)).toMatchObject({ stdout: "true\n", exitCode: 0 });
  expect(new Uint32Array(await Bun.file(profile).arrayBuffer())[lane + markOf(hash)]).toBeGreaterThan(0);
});
