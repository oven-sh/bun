import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isLinux, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { hasHardenedMalloc } from "../../../aot/hardened-malloc";

async function spawn(...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: stdout.trim(), stderr, exitCode };
}

const prints = (...lines: string[]) => ({ stdout: lines.join("\n"), stderr: "", exitCode: 0 });
const fixture = join(import.meta.dir, "failures-fixture.js");
const dir = tempDir("threads-failures", {});
const executable = join(String(dir), isWindows ? "program.exe" : "program");

beforeAll(async () => {
  expect(await spawn(bunExe(), "compile", fixture, "--outfile", executable)).toMatchObject({ exitCode: 0 });
}, 120_000);

afterAll(() => dir[Symbol.dispose]());

describe.concurrent.each([
  ["interpreted", [bunExe(), "--useJSThreads", fixture]],
  ["compiled", [executable]],
])("%s", (_, cmd) => {
  describe("the exception of a thread that nobody joins", () => {
    test.each(["no listener", "no listener, async"])("ends the process: %s", async name => {
      const { stdout, stderr, exitCode } = await spawn(...cmd, name);
      expect({ stdout, errors: stderr.match(/^error: .*/gm), exitCode }).toEqual({
        stdout: "",
        errors: ["error: from the thread"],
        exitCode: 1,
      });
    });

    const uncaught = "uncaughtException the error on 0";
    test.each(
      Object.entries({
        "listener and monitor": ["monitor the error", uncaught],
        "capture callback": ["captured the error"],
        "undefined": ["uncaughtException undefined on 0"],
        "an object that only the listener gets": ["1,2 2"],
        "joined in the same turn": ["join the error", "join the error"],
        "asyncJoin in a microtask": ["asyncJoin the error"],
        "joined too late": [uncaught, "join the error"],
        "the thread is still running": [uncaught],
        "rejected at once": [uncaught],
        "rejected later": [uncaught, "join the error"],
        "rejected by another thread": [uncaught],
        "rejected after a join": ["unhandledRejection the error"],
        "the rejection has a handler": ["catch the error"],
        "its starter is busy while the main thread is not": ["join the error"],
        "its starter joins too late": ["join the error", uncaught],
        "its starter has ended": [uncaught],
        "starters end meanwhile": ["100 100"],
        "another realm": [uncaught],
        "termination": [],
        "in a Worker": ["worker error from the thread", "worker exit 1"],
      }),
    )("%s", async (name, lines) => {
      expect(await spawn(...cmd, name)).toEqual(prints(...lines));
    });
  });

  test("hold() throws where it would wait for its own thread's asyncHold()", async () => {
    expect(await spawn(...cmd, "hold() during asyncHold()")).toEqual(
      prints("held", "Lock is not recursive", "Lock is not recursive", "held"),
    );
  });

  test("a Condition does not release the asyncHold() of another thread", async () => {
    const refusal = (name: string) =>
      `join TypeError: Condition.prototype.${name} requires the lock to be held by this thread`;
    expect(await spawn(...cmd, "a wait during the asyncHold() of another thread")).toEqual(
      prints(refusal("asyncWait"), refusal("wait")),
    );
  });

  test.skipIf(!isLinux || isASAN)("new Thread() throws when its memory cannot be mapped", async () => {
    const limit = Number((await spawn(...cmd, "mapped kilobytes")).stdout) + 400_000;
    const within = (limit: number) =>
      spawn("sh", "-c", `ulimit -d ${limit} && exec "$@"`, "sh", ...cmd, "as many threads as can be mapped");
    const recovers = prints("RangeError", "true 2");
    if (!hasHardenedMalloc) return expect(await within(limit)).toEqual(recovers);

    // That malloc leaves a sixteenth of the limit unused. This is nearly all the room, so the first thread may be refused.
    const refusal = expect.stringContaining("RangeError: Cannot start another thread");
    expect(await within(limit)).toBeOneOf([recovers, { stdout: "", stderr: refusal, exitCode: 1 }]);
    for (let more = 100_000; more <= 1_200_000; more += 100_000) expect(await within(limit + more)).toEqual(recovers);
  });
});
