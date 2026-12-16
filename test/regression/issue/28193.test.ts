import { afterAll, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { TestRegistry } from "registry";

const registry = new TestRegistry().start();
afterAll(() => registry.stop());
const env = { ...bunEnv, BUN_CONFIG_REGISTRY: registry.url };

test("bun install prints error when security scanner is unavailable", async () => {
  using dir = tempDir("issue-28193", {
    "package.json": JSON.stringify({
      name: "test-28193",
      dependencies: {
        "no-deps": "1.0.0",
      },
    }),
    "bunfig.toml": `[install.security]\nscanner = "@nonexistent-scanner/does-not-exist"\n`,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "install"],
    env: { ...env, BUN_INSTALL_CACHE_DIR: String(dir) + "/.cache" },
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  // Should print an error message about the scanner failure, not exit silently
  expect(stderr).toContain("security scanner");
  expect(exitCode).toBe(1);
}, 30_000);

test("bun install prints error when scanner package is invalid", async () => {
  // When the scanner is a devDependency but not a valid scanner module,
  // the install should fail with a clear error message
  using dir = tempDir("issue-28193-invalid", {
    "package.json": JSON.stringify({
      name: "test-28193-invalid",
      devDependencies: {
        "no-deps": "1.0.0",
      },
    }),
    "bunfig.toml": `[install.security]\nscanner = "no-deps"\n`,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "install"],
    env: { ...env, BUN_INSTALL_CACHE_DIR: String(dir) + "/.cache" },
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  // Should print an error about the scanner, not exit silently
  expect(stderr).toContain("security scanner");
  expect(exitCode).toBe(1);
}, 30_000);
