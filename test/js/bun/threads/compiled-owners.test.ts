import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isLinux, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { badSchedules, compiled, run as runOnSchedule } from "./schedules";

async function run(cmd: string[], env = {}) {
  await using proc = Bun.spawn({ cmd, env: { ...bunEnv, ...env }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

describe.each([
  ["as analyzed", []],
  ["with everything shared", ["--aot-testing=ShareEverything"]],
])("%s", (_, flags) => {
  let dir: ReturnType<typeof tempDir>;
  let executable: string;
  let symbols: string;
  let parser: string;

  beforeAll(async () => {
    dir = tempDir("threads-compiled-owners", {});
    async function compile(fixture: string) {
      const outfile = join(String(dir), fixture.split(".")[0] + (isWindows ? ".exe" : ""));
      const result = await run([bunExe(), "compile", ...flags, join(import.meta.dir, fixture), "--outfile", outfile]);
      expect(result).toMatchObject({ exitCode: 0 });
      return outfile;
    }
    [executable, symbols, parser] = await Promise.all([
      compile("compiled-owners-fixture.js"),
      compile("compiled-owners-symbols-fixture.ts"),
      compile("compiled-owners-parser-fixture.js"),
    ]);
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  test.each([
    "pushesAreNotLost",
    "lateFieldIsStoredTwice",
    "eachElementIsPoppedOnce",
    "storesOfOwnerSurviveGrowthAndConversion",
    "readersSeeWholeSteps",
    "fieldsAreNotLost",
    "frozenObjectsStayAsTheyAre",
    "entriesAreNotLost",
    "piecesOfTextAreKeys",
    "methodsOfAnyReceiver",
    "storesByNameMeetFreezingAndDeletion",
    "tableThatAllReadIsWritten",
    "storesOfAllSurviveGrowth",
    "loopsGoOnWhileAnotherThreadAppends",
    "spreadKeepsPushOfOther",
    "concatSeesNoHalfClearedList",
    "writerDoesNotWaitForSpreadsOfOthers",
  ])("%s", async name => {
    expect(await run([executable, name])).toEqual({ stdout: name + "\n", stderr: "", exitCode: 0 });
  });

  // With more cores, the call is over before the other thread could get into it.
  test.skipIf(!isLinux).each(["spreadKeepsPushOfOther", "concatSeesNoHalfClearedList"])(
    "%s on one core",
    async name => {
      const result = await runOnSchedule([executable, name], badSchedules["on one core"]);
      expect(result).toEqual({ stdout: name + "\n", stderr: "", exitCode: 0 });
    },
  );

  test.each([
    "factoryKeepsFieldsOfOthers",
    "comparisonSeesNewField",
    "comparisonSeesPublishedField",
    "clearMeetsInsertions",
    "walkGoesOnBehindClear",
    "joinedKeysAreFound",
    "idsAreClaimedOnce",
    "atomicsTellLowestIntegersFromNone",
    "reservationHidesNoEntry",
  ])("%s", async name => {
    expect(await run([symbols, name])).toEqual({ stdout: name + "\n", stderr: "", exitCode: 0 });
  });

  test.each([
    "textIsReplacedAndResolved",
    "lateFieldsStayInPlaceForReaders",
    "lateFieldsOfOthersAreKept",
    "fieldIsDeletedBetweenReads",
    "baseClassKeepsFieldsOfOthers",
    "heirOfUnknownClassKeepsFieldsOfOthers",
    "storesUnderSymbolsKeepFieldsOfOthers",
  ])("%s", async name => {
    expect(await run([parser, name])).toEqual({ stdout: name + "\n", stderr: "", exitCode: 0 });
  });

  // Each makes over 30,000 stores.
  test.each(["oldObjectsKeepNewExtensions", "undefinedFieldsKeepTheirPlaces"])("%s, by the stub", async name => {
    const counts = join(String(dir), name + ".txt");
    const result = await run([symbols, name], { BUN_JSC_aotCountsPath: counts, BUN_JSC_verifyGC: "1" });
    expect(result).toEqual({ stdout: name + "\n", stderr: "", exitCode: 0 });
    const lines = (await Bun.file(counts).text()).split("\n").filter(line => line.includes("StoreSharedField"));
    expect(lines.reduce((sum, line) => sum + parseInt(line), 0)).toBeWithin(1, 8000);
  });
});

describe("a thread that has acted for a stopped one", () => {
  const command = compiled("compiled-ownership-stops-fixture.ts");

  // It takes an assertion to find this in a second. A release build aborts only after minutes.
  test("does not go on as the owner of its cells", async () => {
    expect(await run(command())).toEqual({ stdout: "0,0,0,0\n", stderr: "", exitCode: 0 });
  });
});
