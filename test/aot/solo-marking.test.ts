import { expect } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { without } from "./harness/capabilities";
import { afterAll } from "./harness/default-timeout";
import { run } from "./harness/run";
import { beforeAll, describe, test } from "./supported";

const each = (length: number, text: (i: number) => string) => Array.from({ length }, (_, i) => text(i)).join("\n");

// Each kind of holder has the only reference to a box, and the boxes change holders while the collector runs.
const program = `
  import { edenGC } from "bun:jsc";

  class Box { constructor(n) { this.n = n; this.text = ("box number " + n).slice(4); } }
  class Sparse { ${each(40, i => `declare f${i}?: Box;`)} }
  const anyName = process.argv[2];
  const kinds = [
    [box => ({ box, next: null }), it => it.box],
    [box => ({ left: { inner: box, other: null }, right: null }), it => it.left.inner],
    [box => ({ any: box.n < 0 ? 1.5 : box }), it => it.any],
    [box => ({ ${each(80, i => `g${i}: ${i === 79 ? "box" : "box.n < 0 ? box : 0.5"},`)} }), it => it.g79],
    [box => { const it = new Sparse(); ${each(40, i => `if (box.n % 40 === ${i}) it.f${i} = box;`)} return it; }, it => Object.values(it)[0]],
    [box => { const it = { known: 1 }; it[anyName] = box; return it; }, it => it[anyName]],
    [box => Object.assign(JSON.parse('{"a":1}'), { b: box }), it => it.b],
    [box => [1, box], it => it[1]],
    [box => new Map([[1, box]]), it => it.get(1)],
    [box => new Set([box]), it => [...it][0]],
    [box => () => box, it => it()],
    [box => (function* () { yield box; })(), it => it.next().value],
    [box => new WeakMap([[Box, box]]), it => it.get(Box)],
    // More structures than the marker has plans.
    ${each(160, i => `[box => ({ k${i}: box }), it => it.k${i}],`)}
  ];
  const kindOf = i => kinds[i & 1 ? i % 13 : i % kinds.length];
  const tree = depth => ({ left: depth ? tree(depth - 1) : null, right: depth ? tree(depth - 1) : null });
  const count = node => (node.left ? 1 + count(node.left) + count(node.right) : 1);

  const holders = Array.from({ length: 4000 }, (_, i) => kindOf(i)[0](new Box(i)));
  let kept = tree(12);
  let wrong = 0;
  for (let turn = 0; turn < ${isASAN || isDebug ? 4 : 30}; turn++) {
    for (let i = 0; i < holders.length; i++) {
      const box = kindOf(i + turn)[1](holders[i]);
      if (box.n !== i || box.text !== "number " + i) wrong++;
      holders[i] = kindOf(i + turn + 1)[0](i % 3 ? box : new Box(i));
    }
    kept = { left: kept.right, right: tree(11) };
  }
  // Too few roots to start the helpers at once.
  for (let i = 0; i < 8; i++) {
    kept.right = tree(11);
    edenGC();
  }
  console.log(wrong, count(kept));
`;

describe.skipIf(!without("locked environment"))("a thread that marks alone", () => {
  const builds = { plain: [], threads: ["--aot-testing=Threads"] };
  let dir: ReturnType<typeof tempDir>;
  const executable = (name: string) => join(String(dir), isWindows ? `${name}.exe` : name);

  beforeAll(async () => {
    dir = tempDir("aot-solo-marking", { "main.ts": "// @ts-nocheck\n" + program });
    for (const [name, flags] of Object.entries(builds)) {
      const command = [bunExe(), "build", "--compile", "--aot", ...flags, "main.ts", "--outfile", executable(name)];
      expect(await run(command, String(dir))).toMatchObject({ exitCode: 0 });
    }
  }, 120_000);
  afterAll(() => dir?.[Symbol.dispose]());

  const modes = {
    "in one pause": { BUN_JSC_numberOfGCMarkers: "1", BUN_JSC_useConcurrentGC: "0" },
    "between the program's allocations": {
      BUN_JSC_numberOfGCMarkers: "1",
      BUN_JSC_useGenerationalGC: "0",
      BUN_JSC_useStochasticMutatorScheduler: "0",
      BUN_JSC_concurrentGCPeriodMS: "0.1",
      BUN_JSC_gcIncrementScale: "1",
    },
    "until helpers join it": { BUN_JSC_numberOfGCMarkers: "4" },
  };
  for (const name of Object.keys(builds)) {
    test.each(Object.entries(modes))(`misses nothing %s (${name})`, async (_, options) => {
      const ran = await run([executable(name), "unknown"], String(dir), {
        ...bunEnv,
        BUN_JSC_verifyGC: "1",
        BUN_JSC_verifySoloMarking: "1",
        BUN_JSC_scribbleFreeCells: "1",
        BUN_JSC_gcMaxHeapSize: String(1 << 20),
        BUN_JSC_logGC: "1",
        ...options,
      });
      expect({ stdout: ran.stdout, markedAlone: / solo=\d/.test(ran.stderr), exitCode: ran.exitCode }).toEqual({
        stdout: "0 8191\n",
        markedAlone: true,
        exitCode: 0,
      });
    });
  }

  // Its 17 million objects take too long in those builds.
  test.skipIf(isASAN || isDebug)("does not visit many large arrays in one pause", async () => {
    const length = 50_000;
    using dir = tempDir("aot-solo-marking-arrays", {
      "main.js": `
        globalThis.kept = Array.from({ length: 40 }, () => Array.from({ length: ${length} }, (_, i) => ({ i })));
        for (let i = 0; i < 3e4; i++) globalThis.last = Array.from({ length: 500 }, (_, k) => ({ k }));
        console.log(kept.length);`,
    });
    const command = [bunExe(), "compile", "main.js", "--outfile", executable("arrays")];
    expect(await run(command, String(dir), { ...bunEnv, BUN_DEBUG_TEST_AOT_THREADS: undefined })).toMatchObject({
      exitCode: 0,
    });
    const { stdout, stderr, exitCode } = await run([executable("arrays")], String(dir), {
      ...bunEnv,
      BUN_JSC_logGC: "1",
      BUN_JSC_numberOfGCMarkers: "1",
      BUN_JSC_useGenerationalGC: "0",
      BUN_JSC_gcIncrementScale: "0",
      BUN_JSC_useStochasticMutatorScheduler: "1",
      BUN_JSC_gcPauseScale: "0",
      BUN_JSC_minimumGCPauseMS: "0.3",
    });
    expect({ stdout, exitCode }).toEqual({ stdout: "40\n", exitCode: 0 });
    // Each pause logs how many cells wait for a visit. An array that has been visited adds its elements.
    const waiting = Array.from(stderr.matchAll(/ (\d+)\+\d+ /g), match => Number(match[1]));
    expect(waiting.length).toBeGreaterThan(1);
    expect(Math.max(...waiting.map((count, i) => count - (waiting[i - 1] ?? 0)))).toBeLessThan(4 * length);
  });

  // It would visit a large table that keeps changing in more rounds, and take longer in all.
  test.skipIf(isASAN || isDebug)("leaves a collection that takes many rounds to the usual marker", async () => {
    using dir = tempDir("aot-solo-marking-rounds", {
      "map.js": `
        const map = new Map();
        for (let i = 0; i < 1e6; i++) map.set(i, { i });
        for (let i = 0; i < 5e5; i++) map.set((i * 7919) % 5e4, { a: { i }, b: { i } });
        console.log(map.size);`,
    });
    const command = [bunExe(), "compile", "map.js", "--outfile", executable("map")];
    expect(await run(command, String(dir), { ...bunEnv, BUN_DEBUG_TEST_AOT_THREADS: undefined })).toMatchObject({
      exitCode: 0,
    });
    const env = {
      ...bunEnv,
      BUN_JSC_logGC: "1",
      BUN_JSC_verifySoloMarking: "1",
      BUN_JSC_gcMaxHeapSize: String(16 << 20),
      BUN_JSC_numberOfGCMarkers: "1",
      BUN_JSC_useStochasticMutatorScheduler: "0",
    };
    // On a busy machine, a run can do without a collection that takes many.
    let collections: string[][], stdout: string, exitCode: number | null;
    let attempts = 0;
    do {
      let stderr: string;
      ({ stdout, stderr, exitCode } = await run([executable("map")], String(dir), env));
      collections = stderr.split(": START ").map(log => log.split("i#17:"));
    } while (exitCode === 0 && !collections.some(rounds => rounds.length > 1) && ++attempts < 20);
    expect({
      stdout,
      hasManyRounds: collections.some(rounds => rounds.length > 1),
      marksAlone: collections.some(([early]) => early.includes(" solo=")),
      marksAloneForLong: collections.some(([, late]) => late?.includes(" solo=")),
      exitCode,
    }).toEqual({ stdout: "1000000\n", hasManyRounds: true, marksAlone: true, marksAloneForLong: false, exitCode: 0 });
  });
});
