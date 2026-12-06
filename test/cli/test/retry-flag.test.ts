import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";

test("--retry retries failed tests", async () => {
  using dir = tempDir("retry-flag", {
    "flaky.test.ts": `
      import { test, expect } from "bun:test";
      let count = 0;
      test("flaky test", () => {
        count++;
        if (count < 3) throw new Error("fail attempt " + count);
        expect(true).toBe(true);
      });
    `,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--retry", "3", "flaky.test.ts"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stderr).toContain("flaky test");
  expect(stderr).toContain("attempt 3");
  expect(exitCode).toBe(0);
});

test("per-test { retry } overrides --retry", async () => {
  using dir = tempDir("retry-override", {
    "override.test.ts": `
      import { test, expect } from "bun:test";
      let countA = 0;
      let countB = 0;

      // Per-test retry=1 overrides --retry 5. Fails twice, so retry=1 not enough.
      test("limited retry", { retry: 1 }, () => {
        countA++;
        if (countA < 3) throw new Error("fail attempt " + countA);
      });

      // Uses global --retry 5 default, fails once then passes.
      test("default retry", () => {
        countB++;
        if (countB < 2) throw new Error("fail attempt " + countB);
        expect(true).toBe(true);
      });
    `,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--retry", "5", "override.test.ts"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stderr).toContain("limited retry");
  expect(stderr).toContain("default retry");
  expect(exitCode).not.toBe(0);
});

test("--retry works with describe blocks and beforeEach/afterEach hooks", async () => {
  using dir = tempDir("retry-hooks", {
    "hooks.test.ts": `
      import { test, expect, describe, beforeEach, afterEach } from "bun:test";
      let hookLog: string[] = [];
      let attempt = 0;

      describe("suite with hooks", () => {
        beforeEach(() => {
          hookLog.push("before");
        });

        afterEach(() => {
          hookLog.push("after");
        });

        test("flaky with hooks", () => {
          attempt++;
          hookLog.push("test:" + attempt);
          if (attempt < 3) throw new Error("fail attempt " + attempt);
          // On passing attempt, verify hooks ran each time
          expect(hookLog).toEqual([
            "before", "test:1", "after",
            "before", "test:2", "after",
            "before", "test:3",
          ]);
        });
      });
    `,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--retry", "3", "hooks.test.ts"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stderr).toContain("flaky with hooks");
  expect(exitCode).toBe(0);
});

test("--retry with multiple tests where only some need retries", async () => {
  using dir = tempDir("retry-multi", {
    "multi.test.ts": `
      import { test, expect } from "bun:test";
      let flakyCount = 0;

      test("always passes", () => {
        expect(1 + 1).toBe(2);
      });

      test("flaky test", () => {
        flakyCount++;
        if (flakyCount < 2) throw new Error("fail");
        expect(true).toBe(true);
      });

      test("always fails", () => {
        throw new Error("permanent failure");
      });

      test("another passing test", () => {
        expect("hello").toBe("hello");
      });
    `,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--retry", "3", "multi.test.ts"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  // "always fails" should still fail after all retries
  expect(exitCode).not.toBe(0);
  // Both passing tests and the flaky test should show as passing
  expect(stderr).toContain("always passes");
  expect(stderr).toContain("flaky test");
  expect(stderr).toContain("always fails");
  expect(stderr).toContain("another passing test");
});

test("--retry with async tests", async () => {
  using dir = tempDir("retry-async", {
    "async.test.ts": `
      import { test, expect } from "bun:test";
      let count = 0;

      test("async flaky test", async () => {
        count++;
        await Bun.sleep(1);
        if (count < 3) throw new Error("async fail attempt " + count);
        expect(true).toBe(true);
      });
    `,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--retry", "3", "async.test.ts"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stderr).toContain("async flaky test");
  expect(stderr).toContain("attempt 3");
  expect(exitCode).toBe(0);
});

test("--retry with nested describe blocks", async () => {
  using dir = tempDir("retry-nested", {
    "nested.test.ts": `
      import { test, expect, describe, beforeEach } from "bun:test";
      let outerSetup = 0;
      let innerSetup = 0;
      let attempt = 0;

      describe("outer", () => {
        beforeEach(() => { outerSetup++; });

        describe("inner", () => {
          beforeEach(() => { innerSetup++; });

          test("deeply nested flaky", () => {
            attempt++;
            if (attempt < 2) throw new Error("fail");
            // Both outer and inner beforeEach should have run for each attempt
            expect(outerSetup).toBe(2);
            expect(innerSetup).toBe(2);
          });
        });
      });
    `,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--retry", "3", "nested.test.ts"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stderr).toContain("deeply nested flaky");
  expect(exitCode).toBe(0);
});

test("--retry with a large retry count still retries correctly", async () => {
  using dir = tempDir("retry-max", {
    "max.test.ts": `
      import { test, expect } from "bun:test";
      let count = 0;

      // Fails 19 times, passes on attempt 20
      test("fails many times", { retry: 20 }, () => {
        count++;
        if (count < 20) throw new Error("fail attempt " + count);
        expect(true).toBe(true);
      });
    `,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "max.test.ts"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stderr).toContain("fails many times");
  expect(exitCode).toBe(0);
});

test("--retry with test.skip and test.todo does not retry them", async () => {
  using dir = tempDir("retry-skip-todo", {
    "skip-todo.test.ts": `
      import { test, expect } from "bun:test";

      test.skip("skipped test", () => {
        throw new Error("should not run");
      });

      test.todo("todo test");

      let count = 0;
      test("normal flaky", () => {
        count++;
        if (count < 2) throw new Error("fail");
        expect(true).toBe(true);
      });
    `,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--retry", "3", "skip-todo.test.ts"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stderr).toContain("normal flaky");
  expect(stderr).toContain("skipped test");
  expect(stderr).toContain("todo test");
  expect(exitCode).toBe(0);
});

test("bunfig.toml retry works equivalently", async () => {
  using dir = tempDir("retry-bunfig", {
    "bunfig.toml": `
[test]
retry = 3
`,
    "flaky.test.ts": `
      import { test, expect } from "bun:test";
      let count = 0;
      test("flaky via bunfig", () => {
        count++;
        if (count < 3) throw new Error("fail attempt " + count);
        expect(true).toBe(true);
      });
    `,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "flaky.test.ts"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stderr).toContain("flaky via bunfig");
  expect(stderr).toContain("attempt 3");
  expect(exitCode).toBe(0);
});

// The time limit that ends the first attempt is the one of the last attempt too, which a busy machine can run past.
async function runWithTimeLimit(cwd: string, args: string[]) {
  for (let limit = 250; ; limit *= 4) {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", ...args],
      env: { ...bunEnv, LIMIT: String(limit) },
      cwd,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    if (!stderr.includes("timed out") || limit === 4000) return { stdout, stderr, exitCode };
  }
}

test("leftover work from an earlier attempt doesn't end or fail the retry", async () => {
  using dir = tempDir("retry-stale", {
    "stale.test.ts": `
      import { test, expect } from "bun:test";
      const timeout = Number(process.env.LIMIT);
      const turn = () => new Promise(resolve => setImmediate(resolve));
      const turns = async () => { for (let i = 0; i < 5; i++) await turn(); };
      const attempts = {};
      function secondAttempt(name) {
        attempts[name] = (attempts[name] ?? 0) + 1;
        return attempts[name] === 2;
      }
      async function failAtTheEnd(name) {
        await turns();
        console.log(name + ": the second attempt ran to its end");
        throw new Error(name + ": the second attempt fails");
      }

      const fulfilledLate = Promise.withResolvers();
      test("times out, then its promise is fulfilled", async () => {
        if (!secondAttempt("fulfilled late")) return fulfilledLate.promise;
        fulfilledLate.resolve();
        await failAtTheEnd("fulfilled late");
      }, { retry: 1, timeout });

      const rejectedLate = Promise.withResolvers();
      test("times out, then its promise is rejected", async () => {
        if (!secondAttempt("rejected late")) return rejectedLate.promise;
        rejectedLate.reject(new Error("rejected late: the first attempt"));
        await turns();
        console.log("rejected late: the second attempt ran to its end");
      }, { retry: 1, timeout });

      test("done(error), then throws", async done => {
        if (!secondAttempt("done")) {
          await 1;
          done(new Error("done: the first attempt"));
          throw new Error("done: thrown by the first attempt");
        }
        await failAtTheEnd("done");
      }, { retry: 1 });

      let lateDone;
      test("times out, then calls done()", done => {
        if (!secondAttempt("late done")) return void (lateDone = done);
        lateDone();
        failAtTheEnd("late done").catch(done);
      }, { retry: 1, timeout });

      test("a rejection nobody handles, and the end of the test", async () => {
        if (!secondAttempt("floating")) return void Promise.reject(new Error("floating: the first attempt"));
        await failAtTheEnd("floating");
      }, { retry: 1 });

      test("next", () => {});
    `,
  });

  const { stdout, stderr, exitCode } = await runWithTimeLimit(String(dir), ["stale.test.ts"]);

  expect(stdout.split("\n").filter(line => line.includes("ran to its end"))).toEqual([
    "fulfilled late: the second attempt ran to its end",
    "rejected late: the second attempt ran to its end",
    "done: the second attempt ran to its end",
    "late done: the second attempt ran to its end",
    "floating: the second attempt ran to its end",
  ]);
  expect(
    stderr
      .split("\n")
      .filter(line => /^\((pass|fail)\)|^# Unhandled error/.test(line))
      .map(line => line.replace(/ \[[\d.]+ms\]$/, "")),
  ).toEqual([
    "(fail) times out, then its promise is fulfilled (attempt 2)",
    "(pass) times out, then its promise is rejected (attempt 2)",
    "(fail) done(error), then throws (attempt 2)",
    "(fail) times out, then calls done() (attempt 2)",
    "(fail) a rejection nobody handles, and the end of the test (attempt 2)",
    "(pass) next",
  ]);
  expect(exitCode).toBe(1);
});

// As in Vitest and Jest. The time limit is already reported, as the reason for the retry.
test("a first attempt that throws after its time limit doesn't fail the run", async () => {
  using dir = tempDir("retry-throws-after-timeout", {
    "late.test.ts": `
      import { afterEach, beforeEach, test } from "bun:test";
      const timeout = Number(process.env.LIMIT);
      const turn = () => new Promise(resolve => setImmediate(resolve));
      const late = { test: Promise.withResolvers(), hook: Promise.withResolvers() };
      let attempt = 0;
      let calls = 0;

      beforeEach(async () => {
        if (++attempt === 1) await late.hook.promise;
      }, timeout);

      test("retried", async () => {
        if (++calls === 1) await late.test.promise;
        late.hook.reject(new Error("thrown late by the hook"));
        late.test.reject(new Error("thrown late by the test"));
        for (let i = 0; i < 5; i++) await turn();
        console.log("attempt", attempt, "ran to its end");
      }, { retry: 2, timeout });
    `,
  });
  const { stdout, stderr, exitCode } = await runWithTimeLimit(String(dir), [
    "late.test.ts",
    "--reporter=junit",
    "--reporter-outfile=junit.xml",
  ]);
  expect(stderr).not.toContain("thrown late");
  expect(stderr).toContain("(pass) retried (attempt 3)");
  expect(stdout).toContain("attempt 3 ran to its end\n");
  expect((await Bun.file(join(String(dir), "junit.xml")).text()).match(/<(testcase|\w*[fF]ailure) /g)).toEqual([
    "<testcase ",
    "<flakyFailure ",
    "<flakyFailure ",
  ]);
  expect(exitCode).toBe(0);
});
