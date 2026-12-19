import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";

async function run(cwd: unknown, ...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, cwd: String(cwd), env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: stdout.trim(), stderr, exitCode };
}

async function compile(cwd: unknown, main: string, ...flags: string[]) {
  const executable = join(String(cwd), isWindows ? "program.exe" : "program");
  expect(await run(cwd, bunExe(), "compile", main, "--outfile", executable, ...flags)).toMatchObject({ exitCode: 0 });
  return executable;
}

describe.each(["from source", "compiled"])("%s", way => {
  let dir: ReturnType<typeof tempDir>;
  let cmd: string[];

  beforeAll(async () => {
    dir = tempDir("threads-compiled-host", {});
    const fixture = join(import.meta.dir, "compiled-host-fixture.js");
    cmd = way === "compiled" ? [await compile(dir, fixture)] : [bunExe(), "--useJSThreads", fixture];
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  test.each([
    "cloneWhileKeysChange",
    "headersWhileKeysChange",
    "cloneWhileTablesGetObjects",
    "sortWhileBufferResizes",
    "eachThreadHasItsOwnStore",
    "fileErrorsThatNobodySees",
    "serversRememberNamesOfHeaders",
    "threadsAreFirstToAwaitAnImport",
    "threadsAreFirstToResolve",
    "threadsAreFirstToAskForTheLocale",
  ])("%s", async name => {
    expect(await run(dir, ...cmd, name)).toEqual({ stdout: name, stderr: "", exitCode: 0 });
  });

  test("printErrorsWhoseFramesChange", async () => {
    const name = "printErrorsWhoseFramesChange";
    const { stderr, ...rest } = await run(dir, ...cmd, name);
    const printed = stderr.match(/^error: shared/gm)?.length;
    expect({ printed, ...rest }).toEqual({ printed: 500, stdout: name, exitCode: 1 });
  });
});

test("a Worker of a Thread loads no .env file that was written after the start", async () => {
  using dir = tempDir("threads-late-env", {
    "main.js": `
      await Bun.write(".env", "WRITTEN_LATE=1");
      function ask() {
        const worker = new Worker(new URL("./worker.js", import.meta.url));
        return new Promise(resolve => (worker.onmessage = event => resolve(event.data))).finally(() => worker.terminate());
      }
      console.log(await ask(), await new Thread(ask).asyncJoin());`,
    "worker.js": `postMessage(String(process.env.WRITTEN_LATE));`,
  });
  const executable = await compile(dir, "main.js", "--compile-autoload-dotenv");
  expect(await run(dir, executable)).toEqual({ stdout: "undefined undefined", stderr: "", exitCode: 0 });
}, 120_000);
