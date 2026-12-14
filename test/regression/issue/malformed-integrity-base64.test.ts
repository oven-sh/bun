import { afterAll, expect, test } from "bun:test";
import { bunEnv, bunExe, normalizeBunSnapshot, tempDir } from "harness";
import { TestRegistry } from "registry";

const registry = new TestRegistry().start();
afterAll(() => registry.stop());
const env = { ...bunEnv, BUN_CONFIG_REGISTRY: registry.url };

test("malformed integrity base64 in lockfile should be handled gracefully", async () => {
  await using dir = tempDir("malformed-integrity-test", {
    "package.json": JSON.stringify({
      name: "test-malformed-integrity",
      version: "1.0.0",
      dependencies: {
        "no-deps": "1.0.0",
      },
    }),
  });

  // First create a normal lockfile by running install
  const installExitCode = await Bun.spawn({
    cmd: [bunExe(), "install"],
    cwd: dir,
    env,
  }).exited;

  if (installExitCode !== 0) {
    throw new Error("Initial install failed");
  }

  // Now modify the lockfile to have malformed integrity data
  // The original panic occurs when parsing this during lockfile loading
  const oversizedBytes = new Uint8Array(100); // Way larger than any hash digest (max 64 bytes)
  oversizedBytes.fill(0xaa);
  const oversizedBase64 = Buffer.from(oversizedBytes).toString("base64");

  const lockfile = {
    lockfileVersion: 1,
    workspaces: {
      "": {
        name: "test-malformed-integrity",
        dependencies: {
          "no-deps": "1.0.0",
        },
      },
    },
    packages: {
      "no-deps": ["no-deps@1.0.0", "", {}, `sha256-${oversizedBase64}`], // This causes the panic
    },
  };

  await Bun.write(`${dir}/bun.lock`, JSON.stringify(lockfile, null, 2));

  // Now run any command that would parse the lockfile - this should not panic
  await using proc = Bun.spawn({
    cmd: [bunExe(), "install", "--dry-run"],
    cwd: dir,
    env,
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(normalizeBunSnapshot(stdout, dir)).toMatchInlineSnapshot(`
    "bun install <version> (<revision>)

     no-deps@1.0.0 done"
  `);
  const err = normalizeBunSnapshot(stderr, dir);
  expect(err).toContain("warn: Unsupported or malformed integrity hash; ignoring");
  expect(err).not.toContain("error:");
  expect(exitCode).toMatchInlineSnapshot(`0`);
});
