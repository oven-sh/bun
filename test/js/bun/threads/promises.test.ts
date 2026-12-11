import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";

async function spawn(...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

function run(scenario: string) {
  return spawn(bunExe(), "--useJSThreads", join(import.meta.dir, "promises-fixture.ts"), scenario);
}

async function expectResult(scenario: string, result: unknown) {
  expect(await run(scenario)).toEqual({ stdout: JSON.stringify(result) + "\n", stderr: "", exitCode: 0 });
}

describe.concurrent("a rejection is reported by the thread that made the promise", () => {
  const events = ["unhandledRejection late here", "rejectionHandled here"];
  test.each(
    Object.entries({
      "handled in the same turn": ["direct", "derived", "call"],
      "handled in the same turn of a thread": ["direct", "derived", "call"],
      "handled late": events,
      "handled late on a thread": events,
      "handlers race with reports": [],
    }),
  )("%s", expectResult);

  test.each(["made by the main thread", "made by a thread that has ended"])("never handled, %s", async scenario => {
    expect(await run(scenario)).toEqual({
      stdout: "",
      stderr: expect.stringContaining("error: nobody handles this"),
      exitCode: 1,
    });
  });
});

describe.concurrent("a for-await loop goes on with the AsyncLocalStorage store that it awaited under", () => {
  const fixture = join(import.meta.dir, "for-await-fixture.mjs");
  // What Node.js 24 prints.
  const lines = [
    "first 1:undefined g:undefined 2:undefined end",
    "afterAwait 1:out g:out 2:out end",
    "beforeAwait 1:in 2:in in",
    "throws out",
    "delegates 1:out h:out out",
    "nested h:out 1:out out",
    "byHand out",
    "sync 1:in 2:in2 in2",
    "syncCloses out",
    "twoLoops a:0:a b:1:b a:2:a b:3:b a:a b:b",
    "breaks out",
    "timer 1:out out",
    "exits 1:undefined undefined",
    "fromAsync 1:out out",
    "module undefined",
  ];
  const asInNode = { stdout: lines.join("\n") + "\n", stderr: "", exitCode: 0 };

  test("interpreted", async () => {
    expect(await spawn(bunExe(), "--useJSThreads", fixture)).toEqual(asInNode);
  });

  test("compiled", async () => {
    using dir = tempDir("threads-for-await", {
      "main.mjs": `import ${JSON.stringify(fixture)}; new Thread(() => {}).join();`,
    });
    const executable = join(String(dir), isWindows ? "program.exe" : "program");
    const build = await spawn(bunExe(), "compile", join(String(dir), "main.mjs"), "--outfile", executable);
    expect(build).toMatchObject({ exitCode: 0 });
    expect(await spawn(executable)).toEqual(asInNode);
  }, 120_000);
});

describe.concurrent("shared promises", () => {
  test.each(
    Object.entries({
      "a pool that settles its callers' promises": { fulfilled: 200, rejected: 200, wrongStore: 0 },
      "an I/O error while other threads add reactions": ["ENOENT", 0],
      "threads that share an async generator with timers": [200, 200],
    }),
  )("%s", expectResult);
});
