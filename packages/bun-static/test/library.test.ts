// The programs of test/library must print what they print under Bun, however they are compiled.

import { expect, test } from "bun:test";
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

async function run(...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, stderr: "pipe", env: { ...process.env, BUN_DEBUG_QUIET_LOGS: "1" } });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { lines: stdout.split("\n"), stderr, exitCode };
}
const hasTier = !(await run(process.execPath, "--static-tier", "--describe")).exitCode;

for (const [name, without] of [
  ["messages", ""],
  ["messages", "closed"],
  ["messages", "inference"],
  ["protocols", "closed"],
  ["protocols", "inference"],
  ["polyfills", "closed"],
  ["early", "closed"],
  ...["text", "patterns", "costs"].flatMap(name => ["", "closed", "inference"].map(without => [name, without])),
])
  test.concurrent.skipIf(!hasTier)(`${name}${without && ` without ${without}`}`, async () => {
    using directory = mkdtempDisposableSync(join(tmpdir(), "bun-static-library-"));
    const [entry, exe] = [join(import.meta.dir, `library/${name}.js`), join(directory.path, name)];
    const build = await run(
      process.execPath,
      join(import.meta.dir, "../cli.ts"),
      entry,
      "-o",
      exe,
      "--check",
      ...(without ? ["--without", without] : []),
    );
    expect(build).toMatchObject({ stderr: "", exitCode: 0 });
    if (!without) expect(build.lines[0]).not.toContain("dynamic");
    expect(await run(exe)).toEqual({ ...(await run(process.execPath, entry)), exitCode: 0 });
  });
