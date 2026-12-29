// What a case of bake-harness.ts that fails does to the others. Each fixture is a run of `bun test`.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows } from "harness";
import { WAIT_MULTIPLIER } from "../bake-harness";

async function runFixture(name: string) {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", require.resolve(name)],
    env: { ...bunEnv, DEV_SERVER_STRESS: undefined },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const cases = Array.from(stderr.matchAll(/^\((pass|fail)\).*: ([a-z ]+) \[/gm), it => `${it[2]}: ${it[1]}`).sort();
  return { output: stdout + stderr, cases, exitCode };
}
// Longer than the cases of a fixture may take, so that they report first.
const timeOfFixture = 60_000 * WAIT_MULTIPLIER;

// On Windows cases run one by one, and the two of the fixture wait for each other.
test.concurrent.skipIf(isWindows)(
  "a case beside others fails when its server ends, and its client ends with it",
  async () => {
    const { output, ...end } = await runFixture("./harness-server-ends-fixture.ts");
    expect(output).toContain("DevServer ended with SIGTERM");
    expect(end, output).toEqual({ cases: ["goes on: pass", "loses its server: fail"], exitCode: 1 });
  },
  timeOfFixture,
);

test.concurrent(
  "a case that is out of time leaves the server of the next one alone",
  async () => {
    const { output, ...end } = await runFixture("./harness-out-of-time-fixture.ts");
    expect(end, output).toEqual({ cases: ["comes next: pass", "hangs: fail"], exitCode: 1 });
  },
  timeOfFixture,
);
