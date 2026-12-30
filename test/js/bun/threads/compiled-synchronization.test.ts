import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isArm64, isASAN, isWindows, tempDir } from "harness";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { isHardened } from "../../../aot/hardened";

async function run(cmd: string[], env = {}) {
  await using proc = Bun.spawn({ cmd, env: { ...bunEnv, ...env }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

const printing = (stdout: string) => ({ stdout, stderr: "", exitCode: 0 });
const moving = {
  BUN_JSC_useJSThreadMigration: "1",
  BUN_JSC_jsThreadsMoveAtEveryWait: "1",
  BUN_JSC_jsThreadCarriers: "4",
};
const eagerly = { BUN_JSC_contendedWritesToStripeMap: "1", BUN_JSC_pauseFactorAfterSettlingMap: "0" };
const casesOfStripedTables = [
  "codeForOneThreadSeesTheEntries",
  "keysOfEveryKind",
  "shortStrings",
  "settledAgainAndAgain",
  "largeTablesAreSettledInOrder",
  "iterationsBesideWriter",
  "overwritesSurviveSplitsAndSettling",
  "slotsAreReused",
  "slotIsReusedDuringComparison",
  "oneThreadWinsEachKey",
  "orderFollowsWhatThreadsHaveSeen",
  "sizeIsOfOneMoment",
  "sizeAgreesWithLookups",
  "sizeLeavesStripes",
  "copiesAreSmall",
  "iterationsGoOn",
  "everyOtherUseSeesTheEntries",
  "stripedInsideOfCallback",
  "oldSegmentsKeepNewKeys",
  "oldSegmentsKeepNewEntries",
  "segmentsOfNumbersKeepNewValues",
  "deletedEntriesAreCollected",
  "keysThatDoNotSpread",
  "sparseDirectoryIsGivenUp",
];

describe("striped tables with the JITs", () => {
  const jit = { BUN_JSC_useJSThreadsJIT: "1", BUN_JSC_fireNoThreadsWatchpointAtStart: "1" };
  async function check(fixture: string, name: string, env = {}) {
    const cmd = [bunExe(), "--useJSThreads", join(import.meta.dir, fixture), name];
    expect(await run(cmd, { ...jit, ...env })).toEqual(printing(name + "\n"));
  }

  test.each(casesOfStripedTables)("%s", name => check("compiled-striped-tables-fixture.js", name, eagerly));
  test.each(["holderHasCalledJavaScript", "holderHasWaitedForAnotherThread"])("%s", name =>
    check("compiled-settling-fixture.js", name, eagerly),
  );
  test.skipIf(availableParallelism() < 2)("come of contention", () =>
    check("compiled-striped-tables-fixture.js", "contentionStripes"),
  );
});

describe.each([
  ["as analyzed", []],
  ["with everything shared", ["--aot-testing=ShareEverything"]],
])("%s", (_, flags) => {
  function compiled(fixture: string) {
    let dir: ReturnType<typeof tempDir>;
    const executable = () => join(String(dir), isWindows ? "program.exe" : "program");
    beforeAll(async () => {
      dir = tempDir("threads-compiled-synchronization", {});
      const cmd = [bunExe(), "compile", ...flags, join(import.meta.dir, fixture), "--outfile", executable()];
      expect(await run(cmd)).toMatchObject({ exitCode: 0 });
    }, 120_000);
    afterAll(() => dir[Symbol.dispose]());
    return executable;
  }

  describe("Lock, Condition and Atomics", () => {
    const executable = compiled("compiled-synchronization-fixture.ts");
    test.each([
      "loadsComeBehindEarlierStores",
      "holdExcludes",
      "holdEndsWhenItThrows",
      "holdEndsWhenStackOverflows",
      "refusedHoldLeavesLockAsItIs",
      "holdIsCompiled",
      "holdsOfCoroutines",
      "asyncWaitEndsHold",
      "onlyReleaseWakesSleeper",
      "longHoldWakesWaiters",
      "oldLocksKeepTheirWaiters",
      "waitersGetTheirTurn",
      "queueDeliversEachItemOnce",
      "notifyAllCountsAndWakes",
      "eachIsSynchronizationPointOfLastIndex",
      "conversionUnderLockSeesNewMethod",
      "threadLocalsAreApart",
      "readsOfUnsetThreadLocalsAreFree",
      "threadLocalsKeepTheirValues",
      "threadLocalsAreFoundWhileTheyMove",
      "threadLocalsFollowTheirThread",
      "atomicsAgreeWithRuntime",
      "atomicsLoseNoUpdate",
      "atomicsOnNeighboringBytes",
      "atomicsKeepWhatTheyStore",
      "atomicsSeeFrozenAndDeletedFields",
    ])("%s", async name => {
      expect(await run([executable(), name])).toEqual(printing(name + "\n"));
    });

    test("sleeperIsHandedTheLock", async () => {
      const env = { BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" };
      expect(await run([executable(), "sleeperIsHandedTheLock"], env)).toEqual(printing("sleeperIsHandedTheLock\n"));
    });

    test.skipIf(isArm64 && isHardened)("threadLocalsFollowTheirThread, moving", async () => {
      const name = "threadLocalsFollowTheirThread";
      const env = { ...moving, BUN_JSC_logJSThreadScheduler: "1" };
      const { stdout, stderr, exitCode } = await run([executable(), name], env);
      expect({ stdout, exitCode }).toEqual({ stdout: name + "\n", exitCode: 0 });
      expect(Number(/ (\d+) moved,/.exec(stderr)?.[1])).toBeGreaterThan(0);
    });
  });

  test("a ThreadLocal is used in line beside stores to the value of objects that nobody knows", async () => {
    const source = `
      const local = new ThreadLocal();
      const box = JSON.parse('{ "value": 1 }');
      box.value = 2;
      Object.defineProperty(box, process.argv[2] ?? "other", { get: () => 3 });
      const count = () => {
        local.value ??= 0;
        for (let i = 0; i < 100; i++) local.value = local.value + 1;
        return local.value;
      };
      console.log(new Thread(count).join(), box.value, box.other);
    `;
    using dir = tempDir("threads-compiled-thread-locals", { "main.mjs": source });
    const [main, program] = ["main.mjs", isWindows ? "main.exe" : "main"].map(name => join(String(dir), name));
    const built = await run([bunExe(), "compile", ...flags, main, "--explain=statistics", "--outfile", program]);
    expect(built.stdout + built.stderr).toMatch(/^ThreadLocalsReadInLine [1-9]/m);
    expect(built.stdout + built.stderr).toMatch(/^ThreadLocalsWrittenInLine [1-9]/m);
    expect(built.exitCode).toBe(0);
    expect(await run([program])).toEqual(printing("100 2 3\n"));
  });

  describe("a time limit", () => {
    const executable = compiled("compiled-hold-time-limit-fixture.js");
    test("ends the holds that were begun under it", async () => {
      const expected = "ERR_SCRIPT_EXECUTION_TIMEOUT held free free free 0\nfree\n";
      expect(await run([executable()])).toEqual(printing(expected + expected));
    });
  });

  describe("a long search holds up no collection", () => {
    const executable = compiled("compiled-long-searches-fixture.js");
    test.each([
      "test",
      "exec",
      "group",
      "search",
      "wide",
      "interpreted",
      "unknown",
      "sticky",
      "stickyBehindDenseOnes",
      "match",
      "matchAll",
      "replace",
      "replaceFirst",
      "replaceByFunction",
      "split",
    ])("%s", async name => {
      expect(await run([executable(), name])).toEqual(printing(name + "\n"));
    });
  });

  describe("striped tables", () => {
    const executable = compiled("compiled-striped-tables-fixture.js");
    test.each(casesOfStripedTables)("%s", async name => {
      expect(await run([executable(), name], eagerly)).toEqual(printing(name + "\n"));
    });

    test.skipIf(availableParallelism() < 2)("come of contention", async () => {
      expect(await run([executable(), "contentionStripes"])).toEqual(printing("contentionStripes\n"));
    });

    test.each(["contentionOutlastsEdenCollections", "deadTablesLeaveNoContention", "deadTablesLeaveNoSoughtStrings"])(
      "%s",
      async name => {
        expect(await run([executable(), name])).toEqual(printing(name + "\n"));
      },
    );

    test("come of many lookups of short strings, at the next write", async () => {
      const name = "soughtStringsStripeAtNextWrite";
      expect(await run([executable(), name], { BUN_JSC_useJSThreadMigration: "0" })).toEqual(printing(name + "\n"));
    });

    test.each(["iterationsBesideWriter", "iterationsBesideDeletions"])("%s without stripes", async name => {
      const env = { BUN_JSC_contendedWritesToStripeMap: "0" };
      expect(await run([executable(), name], env)).toEqual(printing(name + "\n"));
    });

    test.each([
      ["insertionThrows", eagerly],
      ["stripedMapsAreSettled", eagerly],
      ["fullMapCanBeRead", {}],
    ])("in a small cage: %s", async (name, options) => {
      const env = { ...options, BUN_JSC_markedBlockCageSizeInMB: "128" };
      expect(await run([executable(), name], env)).toEqual(printing(name + "\n"));
    });

    test("keep their order without a clock", async () => {
      const name = "orderFollowsWhatThreadsHaveSeen";
      const env = { ...eagerly, BUN_JSC_useClockToOrderMapEntries: "0" };
      expect(await run([executable(), name], env)).toEqual(printing(name + "\n"));
    });
  });

  describe("settling", () => {
    const executable = compiled("compiled-settling-fixture.js");
    test.each(["holderHasCalledJavaScript", "holderHasWaitedForAnotherThread"])("%s", async name => {
      expect(await run([executable(), name], eagerly)).toEqual(printing(name + "\n"));
    });

    test.each(["tableFillsTheHeap", "othersFillTheHeap", "deadTablesGiveTheirRoomBack"])("%s", async name => {
      const env = { ...eagerly, BUN_JSC_markedBlockCageSizeInMB: isASAN ? "256" : "128" };
      expect(await run([executable(), name], env)).toEqual(printing(name + "\n"));
    });
  });

  describe("changes of prototypes that are applied for a stopped thread", () => {
    const executable = compiled("compiled-posted-changes-fixture.js");
    const ofTable = "undefined true\nstriped true\nadded false\n1 -1n\n";
    const ofStore = "stored true\nTypeError false\n";
    test.concurrent.each([
      ["stripedMap", ofTable],
      ["stripedSet", ofTable],
      ["frozenObjectPrototype", ofStore],
      ["readOnlyMember", ofStore],
    ])("%s", async (name, expected) => {
      expect(await run([executable(), name], eagerly)).toEqual(printing(expected));
    });
  });

  describe("tables with owners, and of Threads that move", () => {
    const executable = compiled("compiled-moving-tables-fixture.js");
    test.each([
      ["ownerGrowsTableUnderSteps", "staying", {}],
      ["substringsAreFoundUnderTags", "staying", {}],
      ["substringsAreFoundUnderTags", "moving", moving],
      ["ownTablesAreNotStriped", "moving", moving],
      ["ownTablesKeepTheirEntries", "moving and striped", { ...moving, BUN_JSC_contendedWritesToStripeMap: "1" }],
      ["iterationsGoOnAfterWaits", "moving", moving],
      ["iterationsGoOnAfterWaits", "moving and striped", { ...moving, ...eagerly }],
    ])("%s, %s", async (name, _, env) => {
      expect(await run([executable(), name], env)).toEqual(printing(name + "\n"));
    });
  });
});
