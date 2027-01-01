import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isLinux, isWindows, tempDir } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInterpreted } from "./schedules";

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
    const [compiled, interpreted] = await Promise.all([run(executable, name), runInterpreted(fixture, name)]);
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
    "ownDictionariesGetSameNames",
    "fieldsAreFirstAskedForUnderComputedKeys",
    "keysAreResolvedWhileLookedUp",
    "wideKeysComeAndGo",
    "longNameIsDeletedAboveWhileCompared",
    "objectsAreComparedWhileNamesMove",
    "siteReadsStorageOfSeveralStructures",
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

// A program of its own, in which the analysis can tell the two objects apart.
test("a shared object and another of its structure are read under the same keys", async () => {
  using dir = tempDir("threads-compiled-places", {
    "main.mjs": `
      const keys = ["a", "b", "absent", "toString"];
      const shared = Object.fromEntries([["a", 1], ["b", 2]]);
      const own = Object.fromEntries([["a", 1], ["b", 2]]);
      const thread = new Thread(() => (shared[keys[1]] = 2));
      let differences = 0;
      for (let i = 0; i < 10_000; i++) {
        const key = keys[(i >> 2) & 3];
        if (shared[key] !== own[key]) differences++;
      }
      thread.join();
      console.log(differences);`,
  });
  const executable = join(String(dir), isWindows ? "program.exe" : "program");
  const built = await run(bunExe(), "compile", join(String(dir), "main.mjs"), "--outfile", executable);
  expect(built).toMatchObject({ exitCode: 0 });
  expect(await run(executable)).toEqual({ stdout: "0\n", stderr: "", exitCode: 0 });
}, 120_000);
