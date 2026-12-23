import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir, tempDirWithFiles } from "harness";

const onlyDisabledInCI =
  "error: .only is disabled in CI environments to prevent accidentally skipping tests. To override, set the environment variable CI=false.";

async function runInCI(source: string, cmd: string[] = ["test", "./only.test.js"]) {
  using dir = tempDir("ci-only", { "only.test.js": source });
  await using proc = Bun.spawn({
    cmd: [bunExe(), ...cmd],
    env: { ...bunEnv, CI: "true" },
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return {
    log: stdout.split("\n").filter(line => line && !line.startsWith("bun test ")),
    errors: stderr.split("\n").filter(line => line.startsWith("error: ")),
    exitCode,
  };
}

describe.skipIf(Bun.semver.satisfies(Bun.version.split("-")[0], "< 1.3"))("CI restrictions", () => {
  describe("test.only restrictions", () => {
    test("test.only should work when CI=false", async () => {
      const dir = tempDirWithFiles("ci-test-only-false", {
        "test.test.js": `
import { test, expect } from "bun:test";

test.only("should run in non-CI", () => {
  expect(1 + 1).toBe(2);
});

test("should be skipped", () => {
  expect(false).toBe(true);
});
        `,
      });

      await using proc = Bun.spawn({
        cmd: [bunExe(), "test", "test.test.js"],
        env: { ...bunEnv, CI: "false" },
        cwd: dir,
        stdout: "pipe",
        stderr: "pipe",
      });

      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect(exitCode).toBe(0);
      expect(stderr).toContain("1 pass");
    });

    test("test.only should fail when GITHUB_ACTIONS=1", async () => {
      const dir = tempDirWithFiles("ci-test-only-true", {
        "test.test.js": `
import { test, expect } from "bun:test";

test.only("should fail in CI", () => {
  expect(1 + 1).toBe(2);
});
        `,
      });

      await using proc = Bun.spawn({
        cmd: [bunExe(), "test", "test.test.js"],
        env: { ...bunEnv, GITHUB_ACTIONS: "1" },
        cwd: dir,
        stdout: "pipe",
        stderr: "pipe",
      });

      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect(exitCode).toBe(1);
      expect(stderr).toContain(
        "error: .only is disabled in CI environments to prevent accidentally skipping tests. To override, set the environment variable CI=false.",
      );
    });

    test("describe.only should fail when GITHUB_ACTIONS=1", async () => {
      const dir = tempDirWithFiles("ci-describe-only", {
        "test.test.js": `
import { test, expect, describe } from "bun:test";

describe.only("CI test", () => {
  test("should fail", () => {
    expect(1 + 1).toBe(2);
  });
});
        `,
      });

      await using proc = Bun.spawn({
        cmd: [bunExe(), "test", "test.test.js"],
        env: { ...bunEnv, GITHUB_ACTIONS: "1" },
        cwd: dir,
        stdout: "pipe",
        stderr: "pipe",
      });

      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect(exitCode).toBe(1);
      expect(stderr).toContain(
        "error: .only is disabled in CI environments to prevent accidentally skipping tests. To override, set the environment variable CI=false.",
      );
    });

    // The guard rejects a call that registers a focused test or block. A read of the property registers nothing.
    describe.concurrent("reading .only when CI=true", () => {
      test.each([
        ["bun:test", "xit.only"],
        ["bun:test", "it.skip.only"],
        ["bun:test", "it.concurrent.only"],
        ["bun:test", "it.only.each"],
        ["bun:test", "it.each([1]).only"],
        ["bun:test", "it.if(true).only"],
        ["bun:test", "(({ only }) => only)(it)"],
        ["vitest", "it.skip.only"],
        ["vitest", "it.each([1]).only"],
      ])("from %j, %s does not throw", async (module, expression) => {
        const result = await runInCI(`
          import { it, test, describe, xit } from "${module}";
          const only = ${expression};
          it("ordinary", () => console.log("RAN ordinary", typeof only));
        `);
        expect(result).toEqual({ log: ["RAN ordinary function"], errors: [], exitCode: 0 });
      });

      test("outside of bun test", async () => {
        const result = await runInCI("", ["-e", `console.log(typeof require("bun:test").it.only)`]);
        expect(result).toEqual({ log: ["function"], errors: [], exitCode: 0 });
      });

      test("with no rows, .only.each registers nothing", async () => {
        const result = await runInCI(`
          import { test } from "bun:test";
          test.only.each([])("never %s", () => console.log("RAN focused"));
          test("ordinary", () => console.log("RAN ordinary"));
        `);
        expect(result).toEqual({ log: ["RAN ordinary"], errors: [], exitCode: 0 });
      });
    });

    describe.concurrent("calling a saved .only when CI=true", () => {
      test.each([
        ["bun:test", "describe.only", `only("block", () => { console.log("RAN block"); });`],
        ["bun:test", "test.each([1]).only", `only("focused %i", () => console.log("RAN focused"));`],
        ["bun:test", "test.skip.only", `only("focused", () => console.log("RAN focused"));`],
        ["vitest", "describe.only", `only("block", () => { console.log("RAN block"); });`],
      ])("from %j, %s throws at the call", async (module, expression, call) => {
        const result = await runInCI(`
          import { test, describe } from "${module}";
          const only = ${expression};
          console.log("READ");
          ${call}
        `);
        expect(result).toEqual({ log: ["READ"], errors: [onlyDisabledInCI], exitCode: 1 });
      });

      test("an error in the arguments comes first", async () => {
        const result = await runInCI(`
          import { test } from "bun:test";
          test.only("no callback");
        `);
        expect(result).toEqual({
          log: [],
          errors: ["error: test.only expects a function as the second argument"],
          exitCode: 1,
        });
      });

      test("the error for a call inside a test comes first", async () => {
        const result = await runInCI(`
          import { test } from "bun:test";
          test("outer", () => { test.only("inner", () => {}); });
        `);
        expect(result).toEqual({
          log: [],
          errors: ["error: Cannot call test.only() inside a test. Call it inside describe() instead."],
          exitCode: 1,
        });
      });
    });
  });

  describe("snapshot restrictions", () => {
    test("toMatchSnapshot should work for existing snapshots when GITHUB_ACTIONS=1", async () => {
      const dir = tempDirWithFiles("ci-existing-snapshot", {
        "test.test.js": `
import { test, expect } from "bun:test";

test("existing snapshot", () => {
  expect("hello world").toMatchSnapshot();
});
        `,
        "__snapshots__/test.test.js.snap": `// Bun Snapshot v1, https://bun.sh/docs/test/snapshots

exports[\`existing snapshot 1\`] = \`"hello world"\`;
`,
      });

      await using proc = Bun.spawn({
        cmd: [bunExe(), "test", "test.test.js"],
        env: { ...bunEnv, GITHUB_ACTIONS: "1" },
        cwd: dir,
        stdout: "pipe",
        stderr: "pipe",
      });

      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect(exitCode).toBe(0);
      expect(stderr).toContain("1 pass");
    });

    test("toMatchSnapshot should fail for new snapshots 2 when GITHUB_ACTIONS=1", async () => {
      const dir = tempDirWithFiles("ci-new-snapshot", {
        "test.test.js": `
import { test, expect } from "bun:test";

test("new snapshot", () => {
  expect("this is new").toMatchSnapshot();
});
        `,
        "__snapshots__/test.test.js.snap": `// Bun Snapshot v1, https://bun.sh/docs/test/snapshots

exports[\`existing snapshot 1\`] = \`"hello world"\`;
`,
      });

      await using proc = Bun.spawn({
        cmd: [bunExe(), "test", "test.test.js"],
        env: { ...bunEnv, GITHUB_ACTIONS: "1" },
        cwd: dir,
        stdout: "pipe",
        stderr: "pipe",
      });

      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect(exitCode).toBe(1);
      expect(stderr).toContain("Snapshot creation is disabled in CI environments");
      expect(stderr).toContain('Snapshot name: "new snapshot 1"');
      expect(stderr).toContain('Received: "this is new"');
    });

    test("toMatchSnapshot should fail for new snapshots when GITHUB_ACTIONS=1", async () => {
      const dir = tempDirWithFiles("ci-new-snapshot", {
        "test.test.js": `
import { test, expect } from "bun:test";

test("new snapshot", () => {
  expect("this is new").toMatchSnapshot();
});
        `,
      });

      await using proc = Bun.spawn({
        cmd: [bunExe(), "test", "test.test.js"],
        env: { ...bunEnv, GITHUB_ACTIONS: "1" },
        cwd: dir,
        stdout: "pipe",
        stderr: "pipe",
      });

      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect(exitCode).toBe(1);
      expect(stderr).toContain("Snapshot creation is disabled in CI environments");
      expect(stderr).toContain('Snapshot name: "new snapshot 1"');
      expect(stderr).toContain('Received: "this is new"');
    });

    test("toMatchSnapshot should work for new snapshots when CI=false", async () => {
      const dir = tempDirWithFiles("ci-new-snapshot-allowed", {
        "test.test.js": `
import { test, expect } from "bun:test";

test("new snapshot allowed", () => {
  expect("this should work").toMatchSnapshot();
});
        `,
      });

      await using proc = Bun.spawn({
        cmd: [bunExe(), "test", "test.test.js"],
        env: { ...bunEnv, CI: "false" },
        cwd: dir,
        stdout: "pipe",
        stderr: "pipe",
      });

      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect(exitCode).toBe(0);
      expect(stderr).toContain("1 pass");
      expect(stderr).toContain("snapshots: +1 added");
    });

    test("toMatchInlineSnapshot should work for existing inline snapshots when GITHUB_ACTIONS=1", async () => {
      const dir = tempDirWithFiles("ci-existing-inline", {
        "test.test.js": `
import { test, expect } from "bun:test";

test("existing inline snapshot", () => {
  expect("hello").toMatchInlineSnapshot(\`"hello"\`);
});
        `,
      });

      await using proc = Bun.spawn({
        cmd: [bunExe(), "test", "test.test.js"],
        env: { ...bunEnv, GITHUB_ACTIONS: "1" },
        cwd: dir,
        stdout: "pipe",
        stderr: "pipe",
      });

      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect(exitCode).toBe(0);
      expect(stderr).toContain("1 pass");
    });

    test("toMatchInlineSnapshot should fail for new inline snapshots when GITHUB_ACTIONS=1", async () => {
      const dir = tempDirWithFiles("ci-new-inline", {
        "test.test.js": `
import { test, expect } from "bun:test";

test("new inline snapshot", () => {
  expect("this is new").toMatchInlineSnapshot();
});
        `,
      });

      await using proc = Bun.spawn({
        cmd: [bunExe(), "test", "test.test.js"],
        env: { ...bunEnv, GITHUB_ACTIONS: "1" },
        cwd: dir,
        stdout: "pipe",
        stderr: "pipe",
      });

      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect(exitCode).toBe(1);
      expect(stderr).toContain("Inline snapshot creation is disabled in CI environments");
      expect(stderr).toContain('Received: "this is new"');
    });

    test("toMatchInlineSnapshot should work for new inline snapshots when CI=false", async () => {
      const dir = tempDirWithFiles("ci-new-inline-allowed", {
        "test.test.js": `
import { test, expect } from "bun:test";

test("new inline snapshot allowed", () => {
  expect("this should work").toMatchInlineSnapshot();
});
        `,
      });

      await using proc = Bun.spawn({
        cmd: [bunExe(), "test", "test.test.js"],
        env: { ...bunEnv, CI: "false" },
        cwd: dir,
        stdout: "pipe",
        stderr: "pipe",
      });

      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect(exitCode).toBe(0);
      expect(stderr).toContain("1 pass");
    });

    test("toMatchSnapshot should allow new snapshots with --update-snapshots even when GITHUB_ACTIONS=1", async () => {
      const dir = tempDirWithFiles("ci-update-snapshots-flag", {
        "test.test.js": `
import { test, expect } from "bun:test";

test("new snapshot with update flag", () => {
  expect("new snapshot content").toMatchSnapshot();
});
        `,
      });

      await using proc = Bun.spawn({
        cmd: [bunExe(), "test", "test.test.js", "--update-snapshots"],
        env: { ...bunEnv, GITHUB_ACTIONS: "1" },
        cwd: dir,
        stdout: "pipe",
        stderr: "pipe",
      });

      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect(exitCode).toBe(0);
      expect(stderr).toContain("1 pass");
      expect(stderr).toContain("snapshots: +1 added");
    });

    test("toMatchInlineSnapshot should allow updates with --update-snapshots even when GITHUB_ACTIONS=1", async () => {
      const dir = tempDirWithFiles("ci-update-inline-snapshots-flag", {
        "test.test.js": `
import { test, expect } from "bun:test";

test("new inline snapshot with update flag", () => {
  expect("inline snapshot content").toMatchInlineSnapshot();
});
        `,
      });

      await using proc = Bun.spawn({
        cmd: [bunExe(), "test", "test.test.js", "--update-snapshots"],
        env: { ...bunEnv, GITHUB_ACTIONS: "1" },
        cwd: dir,
        stdout: "pipe",
        stderr: "pipe",
      });

      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect(exitCode).toBe(0);
      expect(stderr).toContain("1 pass");
    });
  });
});
