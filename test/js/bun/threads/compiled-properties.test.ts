import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isLinux, isWindows, tempDir } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const fixture = join(import.meta.dir, "compiled-properties-fixture.js");

async function run(...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

describe.each([
  ["as analyzed", ["--aot-check=Validate"]],
  ["with everything shared", ["--aot-testing=ShareEverything"]],
])("%s", (_, flags) => {
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-compiled-properties", {});
    executable = join(String(dir), isWindows ? "program.exe" : "program");
    expect(await run(bunExe(), "compile", ...flags, fixture, "--outfile", executable)).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  // The reader has to lose its core in the middle of a property table.
  test.each(["privateFieldsAreMatchedWhilePropertiesAreAdded", "objectIsInspectedWhilePropertiesAreAdded"])(
    "%s",
    async name => {
      const core =
        isLinux &&
        Bun.which("taskset") &&
        readFileSync("/proc/self/status", "utf8").match(/Cpus_allowed_list:\s*(\d+)/)?.[1];
      const prefix = core ? ["taskset", "-c", core] : [];
      expect(await run(...prefix, executable, name)).toEqual({ stdout: name + "\n", stderr: "", exitCode: 0 });
    },
  );

  test.each(["readsUnderKeys", "storesUnderKeys", "accessesByName"])("%s as in the interpreter", async name => {
    const [compiled, interpreted] = await Promise.all([
      run(executable, name),
      run(bunExe(), "--useJSThreads", fixture, name),
    ]);
    expect(interpreted).toEqual({ stdout: expect.stringContaining(name), stderr: "", exitCode: 0 });
    expect(compiled).toEqual(interpreted);
  });

  test.each([
    "restrictedObjects",
    "valueBecomesAccessor",
    "valueBecomesAccessorInUnknownStructure",
    "accessorBecomesValue",
    "fieldIsDeletedWhileRead",
    "fieldIsFrozenWhileStored",
    "publishedObjectGetsFieldsInOrder",
    "publishedObjectGetsFieldFromOtherThread",
    "bothAddToClosure",
    "dictionaryGrows",
    "absentKeyAppearsAbove",
    "absentNameAppearsAbove",
    "setterAppearsAbove",
    "linkChangesAboveInstance",
    "instanceChangesPrototypeWhileTested",
    "storesWhileStorageGrows",
    "bothAddProperties",
    "convertedWhileItGetsProperties",
    "elementsOfLiteralGrow",
    "elementsAreOverwrittenWhileJoined",
    "sparseElementsAreRehashed",
    "sparseElementsAreEnumerated",
    "arrayWithPrivateFieldsIsShifted",
    "arrayThatIsPrototypeIsShifted",
    "privateFieldsAreMatchedOnThreads",
    "hasInstanceGivesItsPlaceAway",
    "prototypePropertyGivesItsPlaceAway",
    "superReadsGettersOfView",
  ])("%s", async name => {
    expect(await run(executable, name)).toEqual({ stdout: name + "\n", stderr: "", exitCode: 0 });
  });
});
