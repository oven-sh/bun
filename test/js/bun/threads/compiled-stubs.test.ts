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
    dir = tempDir("threads-compiled-stubs", {});
    executable = join(String(dir), isWindows ? "program.exe" : "program");
    const fixture = join(import.meta.dir, "compiled-stubs-fixture.js");
    expect(await run(bunExe(), "compile", ...flags, fixture, "--outfile", executable)).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  test.each([
    "elementsWhileStorageChanges",
    "vectorsGrowAndWiden",
    "storesSurviveGrowth",
    "spreadOfChangingList",
    "propertiesAreAdded",
    "fieldsAreCreatedByName",
    "placeOfCachedReadIsReused",
    "cachedReadSeesNewProperty",
    "dictionaryIsUpdatedWhileItGrows",
    "restrictedObjectsGetNoFields",
    "methodsOfRestrictedReceivers",
    "setsFindSubstringsOfWideText",
    "methodsOfRestrictedRegExps",
    "lastIndexOfRegExpThatIsRestrictedLater",
    "wordsOfViews",
    "ownPropertyTestAsValue",
    "sourceOfSpreadRunsCode",
    "runsOfHolesAreJoined",
    "atomicsOnIntegers",
    "atomicsOnMoreFieldsThanAreRemembered",
    "atomicsSeeChangedObjects",
    "atomicsSynchronize",
    "atomicsHaveOneOrder",
    "newObjectsAreSeenWhole",
    "conversionAfterAtomicsSeesNewMethod",
    "assignedObjectIsPublished",
    "publishedTargetIsAssignedInOrder",
    "assignedFieldsAreListedInOrder",
    "sourcesOfCopiesChange",
    "smallWeakMapIsRehashedInPlace",
    "namedPropertiesOfArrayAreOverwritten",
    "sourcesOfCopiesInLineChange",
    "placeOfUncachedReadIsReused",
    "trapIsReplacedByOtherProperty",
    "keyOrdersAreAddedWhileRead",
    "substringsAreFoundWhileTableChanges",
    "substringsOfBothWidthsAreFound",
    "weakTablesAreReadWhileRehashed",
    "loopGoesOnAfterStepsOfAnotherThread",
    "tablesChangeUnderSteps",
    "tablesGrow",
    "closuresGetPropertiesWhileCalled",
    "closuresGetPropertiesOnTwoThreads",
    "inheritedGetterIsReplaced",
  ])("%s", async name => {
    expect(await run(executable, name)).toEqual({ stdout: name + "\n", stderr: "", exitCode: 0 });
  });

  test("built-in methods are shadowed while they are called", async () => {
    const fixture = join(import.meta.dir, "compiled-builtin-methods-fixture.js");
    const outfile = join(String(dir), isWindows ? "methods.exe" : "methods");
    expect(await run(bunExe(), "compile", ...flags, fixture, "--outfile", outfile)).toMatchObject({ exitCode: 0 });
    expect(await run(outfile)).toEqual({ stdout: "ok\n", stderr: "", exitCode: 0 });
  }, 120_000);
});
