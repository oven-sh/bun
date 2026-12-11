import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, libcPathForDlopen, tempDir } from "harness";
import { join } from "node:path";

const fixture = join(import.meta.dir, "native-waits-fixture.js");

async function run(cmd: string[], env = {}) {
  using cwd = tempDir("threads-native-waits", {});
  await using proc = Bun.spawn({
    cmd,
    cwd: String(cwd),
    env: { ...bunEnv, LIBC: libcPathForDlopen(), ...env },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

const cases = [
  "SQLite: the busy handler waits for the transaction of another Thread",
  "SQLite: the other Threads run during a query",
  "SQLite: long queries on a shared cache",
  "FFI: a call waits for another Thread",
  "FFI: each Thread calls from one native thread of its own",
  "FFI: a Thread keeps its native thread when more Threads start",
  "FFI: a callback runs on the calling Thread, and can block, call and throw",
  "FFI: a string argument outlasts the calls of other Threads",
];

function testCases(command: () => string[]) {
  describe.each([
    ["one carrier", { BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" }],
    ["eight carriers", { BUN_JSC_jsThreadCarriers: "8" }],
  ])("%s", (_, env) => {
    test.concurrent.each(cases)("%s", async name => {
      expect(await run([...command(), name], env)).toEqual({ stdout: "ok\n", stderr: "", exitCode: 0 });
    });
  });
}

describe("bun --useJSThreads", () => testCases(() => [bunExe(), "--useJSThreads", fixture]));

describe("bun compile", () => {
  let dir: ReturnType<typeof tempDir>;
  const executable = () => join(String(dir), "native-waits");

  beforeAll(async () => {
    dir = tempDir("threads-native-waits", {});
    expect(await run([bunExe(), "compile", fixture, "--outfile", executable()])).toMatchObject({ exitCode: 0 });
  }, 300_000);

  afterAll(() => dir[Symbol.dispose]());

  testCases(() => [executable()]);
});
