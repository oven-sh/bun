import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { chmodSync, linkSync, mkdirSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";

// Root makes files in every directory.
const isRoot = process.getuid?.() === 0;
const source = `console.log("new");`;

async function run(cmd: string[], cwd: string) {
  const tmpdir = join(cwd, "tmp");
  await using child = Bun.spawn({
    cmd,
    cwd,
    env: { ...bunEnv, BUN_TMPDIR: tmpdir, TMPDIR: tmpdir },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([child.stdout.text(), child.stderr.text(), child.exited]);
  return { stdout, stderr, exitCode };
}

async function buildIntoReadOnlyDirectory(cwd: string) {
  const out = join(cwd, "out");
  mkdirSync(join(cwd, "tmp"));
  chmodSync(out, 0o555);
  try {
    return await run([bunExe(), "build", "--compile", "--outfile=out/app", "./entry.ts"], cwd);
  } finally {
    chmodSync(out, 0o755);
  }
}

describe.skipIf(isWindows || isRoot).concurrent("bun build --compile into a directory that takes no new file", () => {
  test("writes over the executable that's there", async () => {
    using dir = tempDir("compile-read-only", { "entry.ts": source, "out/app": "old" });
    const cwd = String(dir);
    const { stderr, exitCode } = await buildIntoReadOnlyDirectory(cwd);
    expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
    expect(await run([join(cwd, "out/app")], cwd)).toEqual({ stdout: "new\n", stderr: "", exitCode: 0 });
    expect(readdirSync(join(cwd, "out"))).toEqual(["app"]);
    expect(readdirSync(join(cwd, "tmp"))).toEqual([]);
  });

  test("says which directory that is if there's no executable", async () => {
    using dir = tempDir("compile-read-only", { "entry.ts": source });
    const cwd = String(dir);
    const out = join(cwd, "out");
    mkdirSync(out);
    const { stderr, exitCode } = await buildIntoReadOnlyDirectory(cwd);
    expect(stderr).toContain(`failed to create a temporary file in ${realpathSync(out)}: EACCES`);
    expect(exitCode).toBe(1);
  });

  test("leaves a file that also has another name", async () => {
    using dir = tempDir("compile-read-only", { "entry.ts": source });
    const cwd = String(dir);
    mkdirSync(join(cwd, "out"));
    linkSync(join(cwd, "entry.ts"), join(cwd, "out/app"));
    const { stderr, exitCode } = await buildIntoReadOnlyDirectory(cwd);
    expect(stderr).toContain("failed to create a temporary file in ");
    expect(exitCode).toBe(1);
    expect(readFileSync(join(cwd, "entry.ts"), "utf8")).toBe(source);
  });
});
