// What compiled code with threads costs, in counts that a slow or busy machine does not raise.
import { describe, expect, test } from "bun:test";
import { bunExe, isArm64, isASAN, tempDir } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { compiled, run } from "./schedules";

const fixture = "costs-fixture.js";

// Accesses in its source that can race, and bytes that it allocates in a turn. On ARM64 a closure that may be shared is a full one.
const budgets: Record<string, { sharedAccesses: number; bytes: number }> = {
  ownObjects: { sharedAccesses: 0, bytes: 32 },
  ownArrays: { sharedAccesses: 0, bytes: 0 },
  ownMaps: { sharedAccesses: 0, bytes: 0 },
  ownClosures: { sharedAccesses: 0, bytes: isArm64 ? 64 : 48 },
  readOnlyTables: { sharedAccesses: 0, bytes: 0 },
  sharedFields: { sharedAccesses: 4, bytes: 0 },
  sharedElements: { sharedAccesses: 5, bytes: 0 },
  sharedStack: { sharedAccesses: 4, bytes: 0 },
  sharedMap: { sharedAccesses: 8, bytes: 0 },
  sharedDictionary: { sharedAccesses: 4, bytes: 0 },
  sharedLoops: { sharedAccesses: 4, bytes: 0 },
  atomics: { sharedAccesses: 3, bytes: 0 },
  holds: { sharedAccesses: 3, bytes: 0 },
  forkAndJoin: { sharedAccesses: 0, bytes: isArm64 ? 160 : 128 },
};
const workloads = Object.keys(budgets);

const sum = (text: string, pattern: RegExp) => text.matchAll(pattern).reduce((total, match) => total + +match[1], 0);

test.each([
  [["--aot-testing=AssumeNothingAdded"], {}],
  // The read of `id` in readOnlyTables may find what untracked code has added to a built-in.
  [[], { readOnlyTables: 2, sharedElements: 6, run: 3 }],
])(
  "only the accesses that can race are compiled as shared %j",
  async (flags, overBudget) => {
    using dir = tempDir("threads-costs", {});
    const source = join(import.meta.dir, fixture);
    const build = await run([
      bunExe(),
      "compile",
      "--explain=sharing",
      ...flags,
      source,
      "--outfile",
      join(String(dir), "a.exe"),
    ]);
    expect(build).toMatchObject({ exitCode: 0 });
    const lines = readFileSync(source, "utf8").split("\n");
    const found = Object.fromEntries(workloads.map(name => [name, 0]));
    for (const [, line] of (build.stdout + build.stderr).matchAll(/^aot: sharing: [^,\n]*costs-fixture\.js:(\d+)/gm)) {
      const heads = lines.slice(0, +line).map(text => /^(?:function|class) (\w+)/.exec(text)?.[1]);
      const name = heads.findLast(Boolean)!;
      found[name] = (found[name] ?? 0) + 1;
    }
    expect(found).toEqual({
      ...Object.fromEntries(workloads.map(name => [name, budgets[name].sharedAccesses])),
      ...overBudget,
    });
  },
  120_000,
);

describe.each([
  ["as analyzed", []],
  ["with everything shared", ["--aot-testing=ShareEverything"]],
])("%s", (_, flags) => {
  const command = compiled(fixture, ...flags);

  async function logOf(name: string, turns: number, options: Record<string, string>) {
    // No Thread is stolen or preempted.
    const env = { BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadTimeSlice: "100000000", BUN_OPTIONS: undefined };
    const result = await run([...command(), name, `${turns / 2}`], { env }, options);
    expect(result).toMatchObject({ stdout: `${turns / 2}\n${turns / 2}\n`, exitCode: 0 });
    return result.stderr;
  }

  // What remains is the start of the program, first uses, new blocks and the pauses of loops.
  test.concurrent.each(workloads)("%s calls the runtime in less than one turn of 50", async name => {
    using dir = tempDir("threads-costs", {});
    const [turns, path] = [128_000, join(String(dir), "counts")];
    await logOf(name, turns, { BUN_JSC_aotCountsPath: path, BUN_JSC_useGC: "0" });
    let counts = readFileSync(path, "utf8");
    // Red zones cut the free lists short.
    if (isASAN) counts = counts.replace(/.*operationAOT(?:Allocate|NewClosure)Slow/g, "");
    const frequent = counts.match(/^\d{3,}\toperation:.*/gm)?.join("\n") ?? "none is frequent";
    expect(sum(counts, /^(\d+)\toperation:/gm), frequent).toBeWithin(1, turns / 50);
  });

  test.concurrent.each(workloads)(
    "%s keeps to its bytes, and collects at most once for each megabyte",
    async name => {
      const turns = 2 ** 20;
      // The scheduler for fewer than four cores does not log what has been allocated.
      const options = { BUN_JSC_logGC: "1", BUN_JSC_useStochasticMutatorScheduler: "1" };
      const [, log] = (await logOf(name, turns, options)).split(/threads start|threads have ended/);
      // With room for the ends of blocks and the start of the program.
      const megabytes = budgets[name].bytes * 1.1 + 2;
      expect(sum(log, /\bca=(\d+)/g) / 1024).toBeLessThanOrEqual(megabytes);
      expect(log.match(/\bca=/g)?.length ?? 0).toBeWithin(budgets[name].bytes ? 1 : 0, megabytes);
      expect(log).not.toContain("one stopped the others");
    },
    120_000,
  );

  test.concurrent("join() runs a Thread that has not started, on the joiner's stack", async () => {
    const log = await logOf("forkAndJoin", 2000, { BUN_JSC_logJSThreadScheduler: "1" });
    // Another thread writes that line in pieces.
    expect(log.replace("threads have ended\n", "")).toMatch(
      /\[Threads: 1 carriers, 2000 run by join, .* \d switches, 0 copies/,
    );
  });
});

test("stubs find the 8-bit atoms of 16-bit keys without the runtime", async () => {
  using dir = tempDir("threads-costs", {
    "main.mjs": `
      import { describe } from "bun:jsc";
      const name = (i, dash) => ["too long to be found by its text", i].join(dash);
      const count = Number(process.argv[2]);
      const table = Object.fromEntries(Array.from({ length: count }, (_, i) => [name(i, "-"), 0]));
      const keys = Array.from({ length: count }, (_, i) => name(i, "\\u2014").replace(/\\u2014/, "-"));
      new Thread(() => {
        for (let i = 0; i < 512_000; i++) if (keys[i % count] in table) table[keys[i % count]]++;
      }).join();
      console.log(table[name(0, "-")] * count, keys.every(key => describe(key).includes("8Bit:(0)")));`,
  });
  const [source, executable, path] = ["main.mjs", "a.exe", "counts"].map(name => join(String(dir), name));
  expect(await run([bunExe(), "compile", source, "--outfile", executable])).toMatchObject({ exitCode: 0 });
  // A single key stays the thread's latest. More of them go into its table.
  for (const keys of ["1", "64"]) {
    const result = await run(
      [executable, keys],
      { env: { BUN_OPTIONS: undefined } },
      { BUN_JSC_aotCountsPath: path, BUN_JSC_useGC: "0" },
    );
    expect(result).toMatchObject({ stdout: "512000 true\n", exitCode: 0 });
    expect(sum(readFileSync(path, "utf8"), /^(\d+)\toperation:/gm), `${keys} keys`).toBeWithin(1, 512_000 / 50);
  }
}, 120_000);
