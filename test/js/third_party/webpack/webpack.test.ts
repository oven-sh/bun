import { expect, test } from "bun:test";
import { existsSync } from "fs";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "path";

test("webpack works", async () => {
  using dir = tempDir("webpack", {});
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--bun", "webpack", "--mode=production", "--entry", "./test.js", "-o", String(dir)],
    cwd: import.meta.dir,
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stderr).toBe("");
  expect(stdout).toContain("compiled successfully");
  expect(existsSync(join(String(dir), "main.js"))).toBe(true);
  expect(exitCode).toBe(0);
});

test("webpack --watch works", async () => {
  using dir = tempDir("webpack-watch", {});
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--bun", "webpack", "--mode=development", "--entry", "./test.js", "-o", String(dir), "--watch"],
    cwd: import.meta.dir,
    env: bunEnv,
    stdout: "pipe",
    stderr: "inherit",
  });

  let stdout = "";
  for await (const chunk of proc.stdout.pipeThrough(new TextDecoderStream())) {
    stdout += chunk;
    if (stdout.includes("compiled")) break;
  }

  expect(stdout).toContain("compiled successfully");
  expect(existsSync(join(String(dir), "main.js"))).toBe(true);
  expect(proc.exitCode).toBeNull();
});
