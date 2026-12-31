import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

const reportsItsStart = (name: string) => `import { test } from "bun:test";
test("${name}", async () => {
  await fetch(new URL("${name}", process.env.STARTED!));
}, 100_000);
`;

test("with --timings the two slowest files start first, though they lie in one folder", async () => {
  using dir = tempDir("aot-test-run-with-timings", {
    "a/one.test.ts": reportsItsStart("one"),
    "a/two.test.ts": reportsItsStart("two"),
    "b/three.test.ts": reportsItsStart("three"),
    "b/four.test.ts": reportsItsStart("four"),
    "b/five.test.ts": reportsItsStart("five"),
    "timings.json": JSON.stringify({
      version: 1,
      files: {
        "a/one.test.ts": 135,
        "a/two.test.ts": 226,
        "b/three.test.ts": 67,
        "b/four.test.ts": 67,
        "b/five.test.ts": 67,
      },
    }),
  });
  const started: string[] = [];
  const twoStarted = Promise.withResolvers<void>();
  await using server = Bun.serve({
    port: 0,
    idleTimeout: 0,
    async fetch(request) {
      started.push(new URL(request.url).pathname.slice(1));
      if (started.length === 2) twoStarted.resolve();
      await twoStarted.promise;
      return new Response();
    },
  });
  const { stderr, exitCode } = await run(
    [bunExe(), "test", "--aot", "--parallel=2", "--timings=timings.json"],
    String(dir),
    { ...bunEnv, STARTED: server.url.href },
  );
  expect(stderr).toContain("5 pass");
  expect(started.slice(0, 2).sort()).toEqual(["one", "two"]);
  expect(exitCode).toBe(0);
}, 120_000);
