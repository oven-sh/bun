import { afterAll, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { TestRegistry } from "registry";

const registry = new TestRegistry().start();
afterAll(() => registry.stop());
const env = { ...bunEnv, BUN_CONFIG_REGISTRY: registry.url };

test("11806", async () => {
  using dir = tempDir("11806", {
    "package.json": JSON.stringify({
      "name": "project",
      "workspaces": ["apps/*"],
    }),
    "apps": {
      "api": {
        "package.json": JSON.stringify({
          "name": "api",
          "jest": {
            "testRegex": ".*\\.spec\\.ts$",
          },
          "devDependencies": {
            "no-deps": "^1.0.0",
          },
        }),
      },
    },
  });

  await using result1 = Bun.spawn({
    cmd: [bunExe(), "install"],
    stdio: ["inherit", "inherit", "inherit"],
    cwd: dir + "/apps/api",
    env,
  });
  expect(await result1.exited).toBe(0);

  await using result2 = Bun.spawn({
    cmd: [bunExe(), "add", "--dev", "no-deps"],
    stdio: ["inherit", "inherit", "inherit"],
    cwd: dir + "/apps/api",
    env,
  });
  expect(await result2.exited).toBe(0);
});
