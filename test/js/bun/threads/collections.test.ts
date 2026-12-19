import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isDebug, isWindows, tempDir } from "harness";
import { join } from "node:path";

const fixture = join(import.meta.dir, "collections-fixture.js");

const names = [
  "no write is lost",
  "getOrInsert and delete have one winner",
  "iteration",
  "a shared iterator gives each entry once",
  "an iterator helper closes its source once",
  "cloning and inspecting",
  "WeakRef keeps its target for the job of the thread that read it",
  "FinalizationRegistry calls back on its thread, then on the main thread",
  "DisposableStack disposes of each resource once",
];

const done = { stdout: "done\n", stderr: "", exitCode: 0 };

async function run(...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, env: { ...bunEnv, STEPS: isDebug ? "200" : "2000" }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

describe("bun --useJSThreads", () => {
  test.concurrent.each(names)("%s", async name => {
    expect(await run(bunExe(), "--useJSThreads", fixture, name)).toEqual(done);
  });
});

describe("bun compile", () => {
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-collections", {});
    executable = join(String(dir), isWindows ? "collections.exe" : "collections");
    expect(await run(bunExe(), "compile", fixture, "--outfile", executable)).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  test.concurrent.each(names)("%s", async name => {
    expect(await run(executable, name)).toEqual(done);
  });
});
