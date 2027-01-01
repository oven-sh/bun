import { afterAll, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { TestRegistry } from "registry";

const [defaultRegistry, scopedRegistry] = [new TestRegistry().start(), new TestRegistry().start()];
afterAll(() => (defaultRegistry.stop(), scopedRegistry.stop()));
const env = { ...bunEnv, BUN_CONFIG_REGISTRY: defaultRegistry.url };

// Test for https://github.com/oven-sh/bun/issues/26039
// When parsing a bun.lock file with an empty registry URL for a scoped package,
// bun should use the scope-specific registry from bunfig.toml, not the default npm registry.
test("frozen lockfile should use scope-specific registry for scoped packages", async () => {
  await using dir = tempDir("scoped-registry-test", {
    "package.json": JSON.stringify({
      name: "test-scoped-registry",
      version: "1.0.0",
      dependencies: {
        "@example/test-package": "^1.0.0",
      },
    }),
    "bunfig.toml": `
[install.scopes]
example = { url = "${scopedRegistry.url}" }
`,
    // bun.lock with empty string for registry URL - this should trigger the scope lookup
    "bun.lock": JSON.stringify(
      {
        lockfileVersion: 1,
        workspaces: {
          "": {
            dependencies: {
              "@example/test-package": "^1.0.0",
            },
          },
        },
        packages: {
          "@example/test-package": ["@example/test-package@1.0.0", "", {}, "sha512-AAAA"],
        },
      },
      null,
      2,
    ),
  });

  // Run bun install --frozen-lockfile. It will fail because the package doesn't exist,
  // but the error message should show the correct registry URL
  await using proc = Bun.spawn({
    cmd: [bunExe(), "install", "--frozen-lockfile"],
    cwd: dir,
    env,
    stdout: "ignore",
    stderr: "pipe",
  });

  const [stderrText, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);

  expect(stderrText).toContain(`GET ${scopedRegistry.url}@example/test-package/-/test-package-1.0.0.tgz - 404`);
  expect(stderrText).not.toContain(defaultRegistry.url);
  // The install should fail because the package doesn't exist on the registry
  expect(exitCode).not.toBe(0);
});

// Test that non-scoped packages still use the default registry when registry URL is empty
test("frozen lockfile should use default registry for non-scoped packages", async () => {
  await using dir = tempDir("non-scoped-registry-test", {
    "package.json": JSON.stringify({
      name: "test-non-scoped-registry",
      version: "1.0.0",
      dependencies: {
        "fake-nonexistent-package": "^1.0.0",
      },
    }),
    "bunfig.toml": `
[install.scopes]
example = { url = "${scopedRegistry.url}" }
`,
    // bun.lock with empty string for registry URL for non-scoped package
    "bun.lock": JSON.stringify(
      {
        lockfileVersion: 1,
        workspaces: {
          "": {
            dependencies: {
              "fake-nonexistent-package": "^1.0.0",
            },
          },
        },
        packages: {
          "fake-nonexistent-package": ["fake-nonexistent-package@1.0.0", "", {}, "sha512-BBBB"],
        },
      },
      null,
      2,
    ),
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "install", "--frozen-lockfile"],
    cwd: dir,
    env,
    stdout: "ignore",
    stderr: "pipe",
  });

  const [stderrText, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);

  // Non-scoped packages should still use the default registry
  expect(stderrText).toContain(
    `GET ${defaultRegistry.url}fake-nonexistent-package/-/fake-nonexistent-package-1.0.0.tgz - 404`,
  );
  expect(stderrText).not.toContain(scopedRegistry.url);
  // The install should fail because the package doesn't exist on the registry
  expect(exitCode).not.toBe(0);
});
