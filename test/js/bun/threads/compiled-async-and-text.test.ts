import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";

const fixtures = {
  "compiled-async-fixture.js": [
    "an async function whose thread has ended goes on on the settling thread",
    "reactions race with settling",
    "reactions under a store race with settling",
    "a callee ends before its caller awaits it",
    "a callee throws on another thread",
    "the elements of a combinator settle on several threads",
    "an async generator moves between threads",
    "threads take turns at one async generator",
    "threads take turns at one generator",
    "a generator loses its prototype while it is stepped",
    "a store follows its continuation",
    "a store ends with a job in which another thread made the first one",
    "results arrive in the order in which they were settled",
    "a promise that is made fulfilled does not overtake earlier results",
  ],
  "compiled-errors-fixture.js": [
    "threads list the async callers of another thread's errors",
    "errors are made in a function while other threads begin to await it",
    "errors are made in a function whose caller goes on on another thread",
    "captureStackTrace() replaces frames that other threads are reading",
    "the properties of an error outgrow its cell",
    "the then of an awaited object comes and goes",
    "jobs that throw keep the stores of each thread apart",
  ],
  "compiled-text-fixture.js": [
    "a rope is read while another thread resolves it",
    "threads add to one growing text",
    "threads match with one RegExp",
    "lastIndex and the pattern change under a match",
    "the thread that made a RegExp compiles it while others match",
    "a RegExp turns out to be plain text after it was copied",
    "fields leave their slots while JSON is written",
    "a replacer changes the fields that come later",
    "JSON of nested lists and records",
    "nested lists are reversed while JSON is written",
    "nested lists and records change while JSON is written",
    "threads parse and write JSON",
  ],
};

async function run(...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

describe.each<[keyof typeof fixtures, string[]]>([
  ["compiled-async-fixture.js", []],
  ["compiled-async-fixture.js", ["--aot-testing=ShareEverything"]],
  ["compiled-errors-fixture.js", []],
  ["compiled-text-fixture.js", []],
])("%s %j", (fixture, flags) => {
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-compiled", {});
    executable = join(String(dir), isWindows ? "program.exe" : "program");
    const build = await run(bunExe(), "compile", ...flags, join(import.meta.dir, fixture), "--outfile", executable);
    expect(build).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  test.each(fixtures[fixture])("%s", async name => {
    expect(await run(executable, name)).toEqual({ stdout: "ok\n", stderr: "", exitCode: 0 });
  });
});
