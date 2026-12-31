import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { runInterpreted } from "./schedules";

const fixture = join(import.meta.dir, "compiled-calls-fixture.js");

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
    dir = tempDir("threads-compiled-calls", {});
    executable = join(String(dir), isWindows ? "program.exe" : "program");
    expect(await run(bunExe(), "compile", ...flags, fixture, "--outfile", executable)).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  test.each([
    "tableOfSpreads",
    "tableOfIterators",
    "tableOfMethods",
    "tableOfAssignments",
    "tableOfProxies",
    "tableOfPrivateNames",
    "tableOfMaps",
    "tableOfAsyncSteps",
    "tableOfSecondFreezes",
  ])("%s is as in the interpreter", async name => {
    const [compiled, interpreted] = await Promise.all([run(executable, name), runInterpreted(fixture, name)]);
    expect(interpreted).toEqual({ stdout: expect.stringContaining(name), stderr: "", exitCode: 0 });
    expect(compiled).toEqual(interpreted);
  });

  test.each([
    "restrictedObjectsRefuse",
    "overflowLetsGoOfList",
    "getterThrowsLateInList",
    "callTakesListAtOneMoment",
    "callWithWordsTakesListAtOneMoment",
    "constructionTakesListAtOneMoment",
    "nativeConstructionTakesListAtOneMoment",
    "spreadTakesListAtOneMoment",
    "destructuringSeesNoHalfConvertedList",
    "spreadTakesSetAtOneMoment",
    "pushOfSpreadLosesNothing",
    "spreadBehindNumbersTakesNoObjectForOne",
    "arrayIteratorGivesEachOnce",
    "viewIteratorGivesEachOnce",
    "setIteratorGivesEachOnce",
    "mapIteratorGivesEachOnce",
    "walkDoesNotEndWhereTableGrows",
    "firstWalkKeepsTableFromCompacting",
    "keyIsDeletedOnce",
    "freezingKeepsAddedProperty",
    "newPrototypeKeepsAddedProperty",
    "privateStoreSurvivesGrowth",
    "restrictedProxiesRefuse",
    "trapIsReadFromChangingHandler",
    "reflectSetTellsWhetherItStored",
    "privateNameIsDefinedOnce",
    "privateNameKeepsAddedProperty",
    "privateSlotKeepsAddedProperty",
    "mapReadsEachPairOnce",
    "walkPassesOnlyOverDeletedEntries",
    "asyncGeneratorGivesEachOnce",
    "asyncGeneratorThatAwaitsGivesEachOnce",
    "contextOfBodyStaysThere",
    "contextOfThenStaysThere",
    "callThatOnlyCountsLetsGoOfList",
    "searchAmongConstantWordsLetsGoOfList",
    "truthOfElementsIsAskedWhileListIsConverted",
    "entriesThatAreTakenApartComeOnce",
    "tableOfNumbersGrowsWhileItIsWalked",
    "storeThroughProxyWithoutTrapIsNotLost",
    "otherThreadSettlesWhatConsumerAwaits",
    "builtinsAreTailCalledByValue",
    "stubsCallCodeWithSharedValues",
  ])("%s", async name => {
    expect(await run(executable, name)).toEqual({ stdout: name + "\n", stderr: "", exitCode: 0 });
  });
});

test("from source: nativeConstructionTakesListAtOneMoment", async () => {
  const name = "nativeConstructionTakesListAtOneMoment";
  expect(await run(bunExe(), "--useJSThreads", fixture, name)).toEqual({
    stdout: name + "\n",
    stderr: "",
    exitCode: 0,
  });
});
