import { bunExe, tempDir } from "harness";
import { installEnv, TestRegistry } from "registry";

it("duplicate dependencies should warn instead of error", async () => {
  using registry = new TestRegistry().start();
  const package_json = JSON.stringify({
    devDependencies: {
      "no-deps": "1.0.0",
    },
    dependencies: {
      "no-deps": "1.0.0",
    },
  });

  using dir = tempDir("07740", {
    "package.json": package_json,
  });

  await using proc = Bun.spawn([bunExe(), "install"], {
    env: { ...installEnv(String(dir)), BUN_CONFIG_REGISTRY: registry.url },
    cwd: dir,
    stdout: "ignore",
    stderr: "pipe",
  });

  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);

  expect(stderr).not.toContain("error: Duplicate dependency:");
  expect(stderr).toContain("warn: Duplicate dependency");
  expect(exitCode).toBe(0);
});
