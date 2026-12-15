import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";

async function run(cmd: string[], env: Record<string, string> = {}) {
  await using proc = Bun.spawn({ cmd, env: { ...bunEnv, ...env }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

let dir: ReturnType<typeof tempDir>;
let executable: string;
beforeAll(async () => {
  dir = tempDir("threads-compiled-marking", {});
  executable = join(String(dir), isWindows ? "program.exe" : "program");
  const fixture = join(import.meta.dir, "compiled-marking-fixture.js");
  expect(await run([bunExe(), "compile", fixture, "--outfile", executable])).toMatchObject({ exitCode: 0 });
}, 120_000);
afterAll(() => dir[Symbol.dispose]());

// One full collection follows the other, with pauses too short to do the marking.
const marking = {
  BUN_JSC_collectContinuously: "1",
  BUN_JSC_useGenerationalGC: "0",
  BUN_JSC_useStochasticMutatorScheduler: "1",
  BUN_JSC_minimumGCPauseMS: "0.01",
  BUN_JSC_gcPauseScale: "0.01",
  BUN_JSC_scribbleFreeCells: "1",
};

const oneMarker = { BUN_JSC_numberOfGCMarkers: "1" };
const fourMarkers = { BUN_JSC_numberOfGCMarkers: "4" };

// Not concurrent: the markers and the threads of one program have to run at the same time.
describe.each([
  ["by one marker", oneMarker],
  ["by four markers", fourMarkers],
  ["without plans", { BUN_JSC_useSoloMarking: "0" }],
])("%s", (_, options) => {
  const passes = async (name: string) => {
    const result = await run([executable, name], { ...marking, ...options });
    expect(result).toEqual({ stdout: name + "\n", stderr: "", exitCode: 0 });
  };
  test.each(["onlyReferenceMovesBetweenHolders", "cachedStructuresDie"])("%s", passes, 120_000);
  test("stringsAreBuilt", () => passes("stringsAreBuilt"));
});

describe.each(["full", "eden"])("%s collections miss nothing", scope => {
  test.each([
    ["with one marker", "mutators", oneMarker],
    ["with four markers", "markers", fourMarkers],
    ["with no core left for the collector", "markers", { ...fourMarkers, WTF_numberOfProcessorCores: "4" }],
  ])("%s", async (_, company, options) => {
    const { stdout, stderr, exitCode } = await run([executable, "fieldsAreSwapped"], {
      ...marking,
      ...options,
      BUN_JSC_useGenerationalGC: scope === "eden" ? "1" : "0",
      BUN_JSC_verifyGC: "1",
      BUN_JSC_verifySoloMarking: "1",
      BUN_JSC_logGC: "1",
    });
    expect({ stdout, hadCompany: stderr.includes(`beside ${company}=`), exitCode }).toEqual({
      stdout: "fieldsAreSwapped\n",
      hadCompany: true,
      exitCode: 0,
    });
  });
});

const busy = [
  ["eden", "one marker", "beside mutators=", oneMarker],
  ["eden", "four markers", "beside markers=", fourMarkers],
  ["full", "four markers", "beside markers=", fourMarkers],
  ["eden", "four markers without plans", "", { ...fourMarkers, BUN_JSC_useSoloMarking: "0" }],
] as const;

describe.each([
  ["referencesMoveBetweenThreads", busy],
  ["storesMeetVisits", busy],
  ["sparseElementsComeAndGo", busy.slice(2)],
  ["buildersOutliveWaits", busy.slice(2)],
  ["nativeObjectsAreKeptToTheirThreads", busy.slice(2)],
])("%s", (name, settings) => {
  test.each(settings)("in %s collections with %s", async (scope, _, company, options) => {
    const { stdout, stderr, exitCode } = await run([executable, name], {
      ...marking,
      ...options,
      BUN_JSC_useGenerationalGC: scope === "eden" ? "1" : "0",
      BUN_JSC_verifySoloMarking: "1",
      BUN_JSC_logGC: "1",
    });
    expect({ stdout, hadCompany: stderr.includes(company), exitCode }).toEqual({
      stdout: name + "\n",
      hadCompany: true,
      exitCode: 0,
    });
  });
});
