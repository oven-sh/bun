// Runs race fixtures under bad schedules, and shorter than their own test files do. A new case of one of them is run here too.
import { afterAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir, withoutAsanQuarantine } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { dependsOnLoad } from "../../../../scripts/ci-retries";
import { generateRaces, kindNames } from "./race-generator.mjs";
import { badSchedules, compiled, hasLongTimeSlices, interpreted, run, withJIT } from "./schedules";

type Fixture = {
  ways?: (typeof interpreted)[];
  args?: string[];
  env?: Record<string, string>;
  /** Otherwise a case prints its name. */
  prints?: string;
  /** Cases that ask about one schedule, or need options of their own. */
  notRaces?: string[];
  /** By schedule: cases that would take more than ten seconds under it on some lane. */
  tooSlow?: Record<string, string[]>;
  measuresMemory?: string[];
};

const compiledWithEverythingShared = (file: string) => compiled(file, "--aot-testing=ShareEverything");

const fixtures: Record<string, Fixture> = {
  "interrupted-reads-fixture.js": { ways: [interpreted, withJIT, compiled] },
  "compiled-arrays-fixture.js": { env: { SCALE: "0.2" } },
  "compiled-ordering-fixture.js": {
    ways: [compiledWithEverythingShared],
    args: ["100"],
    notRaces: ["ownArray", "ownMap", "ownObject", "searchesGetPastLoopThatLocks"],
  },
  "compiled-owners-fixture.js": { args: ["0.2"] },
  "compiled-stubs-fixture.js": { args: ["0.2"] },
  "compiled-objects-fixture.ts": { args: ["0.2"] },
  "compiled-synchronization-fixture.ts": {
    args: ["0.5"],
    notRaces: ["sleeperIsHandedTheLock"],
    measuresMemory: ["readsOfUnsetThreadLocalsAreFree"],
  },
  "compiled-striped-tables-fixture.js": {
    args: ["0.1"],
    env: { BUN_JSC_contendedWritesToStripeMap: "1", BUN_JSC_pauseFactorAfterSettlingMap: "0" },
    notRaces: [
      "contentionStripes",
      "contentionOutlastsEdenCollections",
      "deadTablesLeaveNoContention",
      "deadTablesLeaveNoSoughtStrings",
      "soughtStringsStripeAtNextWrite",
      "copiesAreSmall",
      "insertionThrows",
      "stripedMapsAreSettled",
      "fullMapCanBeRead",
    ],
    // Each verification marks their whole heap.
    tooSlow: { "collecting": ["largeTablesAreSettledInOrder", "shortStrings"] },
  },
  "compiled-async-fixture.js": { prints: "ok" },
  "compiled-text-fixture.js": { prints: "ok" },
  "collections-fixture.js": { prints: "done" },
  "reflect-fixture.js": {
    prints: "done",
    tooSlow: { "on one core": hasLongTimeSlices ? ["for-in", "a store through a proxy races a deletion"] : [] },
  },
  "natives-fixture.js": { ways: [interpreted, withJIT], env: { STEPS: "20" }, prints: "done" },
  "web-classes-fixture.js": { ways: [interpreted, withJIT], env: { STEPS: "200" }, prints: "done" },
  "strings-fixture.ts": { ways: [interpreted, withJIT], env: { STEPS: "200" }, prints: "done" },
  "functions-fixture.ts": { ways: [interpreted, withJIT], prints: "done" },
};

// Most fixtures run a case when they are imported.
function casesOf(file: string) {
  const [, body] = /^const cases\b.*\{$([^]*?)^\};/m.exec(readFileSync(join(import.meta.dir, file), "utf8"))!;
  const names = Array.from(body.matchAll(/^ {2}(?:async )?(?:"(.+?)"|(\w+))[(:]/gm), match => match[1] ?? match[2]);
  if (!names.length) throw new Error(`found no cases in ${file}`);
  return names;
}

// In front of the others, which take minutes without this.
test.if("on one core" in badSchedules)("threads on one core get short time slices", async () => {
  const script = `
    const state = { last: -1, times: [] };
    function spin(id) {
      while (state.times.length < 12) if (Atomics.exchange(state, "last", id) !== id) state.times.push(performance.now());
    }
    for (const thread of [new Thread(spin, 0), new Thread(spin, 1)]) thread.join();
    console.log((state.times[11] - state.times[1]) / 10);`;
  const result = await run([bunExe(), "--useJSThreads", "-e", script], badSchedules["on one core"]);
  expect(result).toEqual({ stdout: expect.stringMatching(/^\d/), stderr: "", exitCode: 0 });
  expect(Number(result.stdout), dependsOnLoad).toBeLessThan(90);
});

for (const [file, { ways = [compiled], args = [], env, prints, notRaces, tooSlow, measuresMemory }] of Object.entries(
  fixtures,
)) {
  describe.each(ways.map(way => [way.name, way] as const))(`${file}, %s`, (_, way) => {
    const command = way(file);
    const races = casesOf(file).filter(name => !notRaces?.includes(name));
    for (const [title, schedule] of Object.entries(badSchedules)) {
      test.concurrent.each(races.filter(name => !tooSlow?.[title]?.includes(name)))(
        `%s, ${title}`,
        async name => {
          const { ASAN_OPTIONS } = measuresMemory?.includes(name) ? withoutAsanQuarantine(bunEnv) : bunEnv;
          const result = await run([...command(), name, ...args], schedule, { ASAN_OPTIONS, ...env });
          expect(result).toEqual({ stdout: (prints ?? name) + "\n", stderr: "", exitCode: 0 });
        },
        120_000,
      );
    }
  });
}

describe("random operations race", () => {
  const seeds = Array.from({ length: 24 }, (_, index) => index + 1);
  const dir = tempDir("threads-generated", { "races.js": generateRaces(kindNames, seeds) });
  const command = compiled(join(String(dir), "races.js"));
  afterAll(() => dir[Symbol.dispose]());

  test.concurrent.each(Object.entries(badSchedules))(
    "%s",
    async (_, schedule) => {
      const { stderr, exitCode } = await run([...command(), "500"], schedule);
      expect(stderr.slice(stderr.lastIndexOf("seed "))).toMatch(/^seed 24,.*(\n {4}.*)+\n$/);
      expect(exitCode).toBe(0);
    },
    120_000,
  );
});

describe.concurrent("the schedule is in force", () => {
  const under = (title: string, script: string) => run([bunExe(), "--useJSThreads", "-e", script], badSchedules[title]);

  test("preempted", async () => {
    const script = `
      let last, switches = 0, briefTurns = 0;
      function spin(id) {
        for (let steps = 0; switches < 300; steps++) {
          if (last !== id) (last = id), switches++, (briefTurns += steps === 1), (steps = 0);
        }
      }
      for (const thread of [new Thread(spin, 0), new Thread(spin, 1)]) thread.join();
      console.log(briefTurns > 150);`;
    expect(await under("preempted", script)).toEqual({ stdout: "true\n", stderr: "", exitCode: 0 });
  });

  test("collecting", async () => {
    // Nothing here allocates enough for a collection, or lets a timer ask for one.
    const script = `
      const refs = new Thread(() => Array.from({ length: 100 }, () => new WeakRef({}))).join();
      const { releaseWeakRefs } = require("bun:jsc");
      while (refs.every(ref => ref.deref())) releaseWeakRefs(), Bun.sleepSync(20);`;
    expect(await under("collecting", script)).toEqual({ stdout: "", stderr: "", exitCode: 0 });
  });

  test("collecting uses the marker of compiled programs", async () => {
    using dir = tempDir("threads-marker", { "main.js": "new Thread(() => Bun.gc(true)).join();" });
    const [source, executable] = ["main.js", "main.exe"].map(name => join(String(dir), name));
    expect(await run([bunExe(), "compile", source, "--outfile", executable])).toMatchObject({ exitCode: 0 });
    const { stderr, exitCode } = await run([executable], badSchedules.collecting, { BUN_JSC_logGC: "1" });
    expect(stderr).toMatch(/(solo|beside markers|beside mutators)=[1-9]/);
    expect(exitCode).toBe(0);
  }, 120_000);

  test.if("on one core" in badSchedules)("on one core", async () => {
    const script = `
      import { allowedCores } from ${JSON.stringify(join(import.meta.dir, "affinity.ts"))};
      console.log(allowedCores().length);`;
    expect(await under("on one core", script)).toEqual({ stdout: "1\n", stderr: "", exitCode: 0 });
  });
});
