import { expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { chmodSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";

// Root makes files in every directory.
const isRoot = process.getuid?.() === 0;

test.skipIf(isWindows || isRoot)("bun build --compile says which directory takes no new file", async () => {
  using dir = tempDir("compile-read-only", { "entry.ts": `console.log("new");`, "out/app": "old" });
  const out = join(String(dir), "out");
  chmodSync(out, 0o555);
  try {
    await using child = Bun.spawn({
      cmd: [bunExe(), "build", "--compile", "--outfile=out/app", "./entry.ts"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "ignore",
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([child.stderr.text(), child.exited]);
    expect(stderr).toContain(`failed to create a temporary file in ${realpathSync(out)}: EACCES`);
    expect(exitCode).toBe(1);
    expect(readdirSync(out)).toEqual(["app"]);
    expect(readFileSync(join(out, "app"), "utf8")).toBe("old");
  } finally {
    chmodSync(out, 0o755);
  }
});
