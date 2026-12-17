import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";

// `bun bd <file>` has neither the flag nor the variable that the runner gives a test of Node.js.
test.concurrent.each(["--expose-internals", "--expose-gc --expose-internals"])(
  "a test of Node.js gets %s",
  async flags => {
    using dir = tempDir("node-expose-internals", {
      "test-flag.js": `// Flags: ${flags}
      require(${JSON.stringify(join(import.meta.dir, "../js/node/test/common"))});
      console.log(typeof require("internal/timers").setUnrefTimeout, typeof require("internal/worker").assignEnvironmentData);`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "--no-install", join(String(dir), "test-flag.js")],
      env: { ...bunEnv, BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING: undefined },
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout.trim().split("\n").at(-1)).toBe("function function");
    expect(exitCode).toBe(0);
  },
);
