import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { dependsOnLoad, looksForRaces, mayBeRace } from "../../scripts/ci-retries";

const testPath = "test/js/bun/threads/a.test.ts";

async function failureOf(source: string) {
  using dir = tempDir("ci-retries", { "a.test.js": source });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--reporter=dots"],
    cwd: String(dir),
    env: { ...bunEnv, GITHUB_ACTIONS: "true", FORCE_COLOR: "1", NO_COLOR: undefined },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(exitCode).not.toBe(0);
  return { testPath, error: `code ${exitCode}`, stdout: stdout + stderr, exitCode };
}

const passing = `test("passes", () => {});`;
const wrong = `test("wrong", () => expect(1).toBe(2));`;
const slow = `test("slow, with: signs", () => new Promise(() => {}), 1);`;
const measured = `test("measured", () => { expect(2, "${dependsOnLoad}").toBeLessThan(1); });`;

describe.concurrent("a test of threads", () => {
  test.each([
    ["a wrong result", wrong],
    ["a wrong result behind a timeout", slow + passing + wrong],
    ["a wrong result in front of a measurement", wrong + measured],
    ["a bound that is not marked", `test("count", () => expect(2).toBeLessThan(1));`],
    ["a failure without an error, beside a timeout", slow + `test("few", () => expect.assertions(1));`],
    ["an error outside of a test", `throw new Error("early");`],
    ["an exit in the middle", `test("exits", () => process.exit(1));`],
    ["a death behind a timeout", slow + `test("dies", () => process.exit(3));`],
  ])("is not tried again after %s", async (_, source) => {
    const failure = await failureOf(source);
    expect(mayBeRace(failure)).toBe(true);
    expect(mayBeRace({ ...failure, testPath: "test/js/bun/http/a.test.ts" })).toBe(false);
  });

  test.each([
    ["a timeout", passing + slow],
    ["a timeout of a hook", `beforeAll(() => new Promise(() => {}), 1);` + passing],
    ["a measurement", passing + measured],
    ["both", slow + measured],
  ])("is tried again after %s", async (_, source) => {
    expect(mayBeRace(await failureOf(source))).toBe(false);
  });

  test("that the runner has ended is tried again, unless it had a wrong result by then", async () => {
    const { stdout } = await failureOf(wrong);
    expect(mayBeRace({ testPath, error: "timeout", stdout: "..." })).toBe(false);
    expect(mayBeRace({ testPath, error: "timeout", stdout })).toBe(true);
  });
});

test.each([
  ["test/js/bun/threads/a.test.ts", true],
  ["test\\js\\bun\\threads\\a.test.ts", true],
  ["js/bun/threads/a.test.ts", true],
  ["test/js/bun/threads-on/a.test.ts", false],
  ["test/js/node/worker_threads/a.test.ts", false],
])("%s looks for races: %p", (path, expected) => {
  expect(looksForRaces(path)).toBe(expected);
});
