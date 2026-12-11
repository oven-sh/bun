import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";

const fixture = join(import.meta.dir, "compiled-arrays-fixture.js");
const cases = [
  "fill",
  "grow",
  "push",
  "take",
  "readWhileShrinking",
  "readWhileConverting",
  "readWhileBecomingExotic",
  "pushDoubles",
  "storeDoublesWhileConverting",
  "callbacksWhileChanging",
  "moveElements",
  "searchWhileMoving",
  "loopOverOwnList",
  "shortLoopsWhileGrowing",
  "collections",
  "walkWhileRehashing",
  "sharedIterators",
  "readOnly",
  "views",
  "restrict",
];

async function run(...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

describe.each([
  ["as written", []],
  ["with proof checks", ["--aot-harden=proof-checks"]],
  ["with everything shared", ["--aot-testing=ShareEverything"]],
])("shared arrays and collections, compiled %s", (_, flags) => {
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-compiled-arrays", {});
    executable = join(String(dir), isWindows ? "program.exe" : "program");
    expect(await run(bunExe(), "compile", ...flags, fixture, "--outfile", executable)).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  test.each(cases)("%s", async name => {
    expect(await run(executable, name)).toEqual({ stdout: name + "\n", stderr: "", exitCode: 0 });
  });
});
