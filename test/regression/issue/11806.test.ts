import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { npmAtOneMoment } from "../../_util/npm-at-one-moment";

test("11806", () => {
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
            "typescript": "^5.7.3",
          },
        }),
      },
    },
  });

  const result1 = Bun.spawnSync({
    cmd: [bunExe(), "install"],
    stdio: ["inherit", "inherit", "inherit"],
    cwd: dir + "/apps/api",
    env: { ...bunEnv, ...npmAtOneMoment() },
  });
  expect(result1.exitCode).toBe(0);

  const result2 = Bun.spawnSync({
    cmd: [bunExe(), "add", "--dev", "typescript"],
    stdio: ["inherit", "inherit", "inherit"],
    cwd: dir + "/apps/api",
    env: { ...bunEnv, ...npmAtOneMoment() },
  });
  expect(result2.exitCode).toBe(0);
});
