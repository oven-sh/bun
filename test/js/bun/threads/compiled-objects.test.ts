import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";

async function run(...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

describe.each([
  ["as analyzed", []],
  ["with everything shared", ["--aot-testing=ShareEverything"]],
])("%s", (_, flags) => {
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-compiled-objects", {});
    executable = join(String(dir), isWindows ? "program.exe" : "program");
    const fixture = join(import.meta.dir, "compiled-objects-fixture.ts");
    expect(await run(bunExe(), "compile", ...flags, fixture, "--outfile", executable)).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  test.each([
    "optionalFields",
    "oneFieldIsCreatedOnce",
    "lateFields",
    "computedKeys",
    "dictionary",
    "globalObject",
    "deleteOutOfSight",
    "deleteInSight",
    "nullishInTypedField",
    "otherTypeInField",
    "placeIsReused",
    "firstCallOfGetter",
    "listsOfProperties",
    "freeze",
    "prototypeCycle",
    "privateNames",
    "propertiesOfClosures",
    "methodsOfLiteralsHaveOneIdentity",
    "atomics",
    "atomicsOnEachKindOfValue",
    "atomicsEndAtFreezeOrDelete",
    "atomicsKeepPlainStores",
    "restrict",
  ])("%s", async name => {
    expect(await run(executable, name)).toEqual({ stdout: name + "\n", stderr: "", exitCode: 0 });
  });
});
