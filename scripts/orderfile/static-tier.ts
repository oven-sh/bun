#!/usr/bin/env bun
/**
 * Writes the functions of bun that programs compiled by packages/bun-static
 * enter, the most common first: static-tier.hints until they start the engine,
 * if they ever do, and static-tier-engine.hints for what that adds. generate.ts
 * cannot trace those itself, since their compiler has dependencies to install.
 *
 *   bun scripts/orderfile/static-tier.ts build/release
 *   bun run orderfile
 *
 * It compiles and runs the package's benchmarks and test programs, which takes
 * some minutes. A name that a later build lacks is ignored, so a stale list only
 * costs resident pages. On x64, use a processor with AVX-512 VBMI2: a few functions
 * of the runtime are entered on no other.
 */
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join, resolve } from "node:path";
import {
  buildTracerLibrary,
  readTextSymbols,
  readTrace,
  runCommandAsync,
  STATIC_TIER_ENGINE_HINTS,
  STATIC_TIER_HINTS,
  withoutCloneSuffix,
  withScratch,
  writeStarts,
} from "./generate.ts";

const PACKAGE = resolve(import.meta.dirname, "../../packages/bun-static");
const [CLOSED, OPEN, PARTS] = [[], ["--without=closed,parts"], ["--without=inference"]];
// prettier-ignore
const BENCHMARKS = { trees: 16, particles: 20, symbolic: 10, cache: 500000, layout: 400, logs: 50, async: 50, json: 100 };
const TESTS = ["bridge", "compute", "language", "library", "moving", "parts", "system"];
/** The upper heap replaces the code with a patched copy, from which the tracer cannot take its breakpoints. */
const WITH_UPPER_HEAP = ["compute/watches.js"];
/** The tests reach far more of the engine than an application does. What fewer runs enter would only dilute the rest. */
const MIN_RUNS_WITH_ENGINE = [60, 20, 6];
/** Like those, for each paragraph of the list. See clustersOf in generate.ts. */
const MIN_RUNS = [40, 3, 1];
/** It is entered before the tracer is loaded. */
const FIRST_OF_ALL = "Bun__StaticTier__reserveAddresses";

function* programs(tiny: string): Generator<{ source: string; flags: string[]; args?: string[] }> {
  for (const flags of [CLOSED, OPEN, PARTS, ["--without=inference,system"]]) yield { source: tiny, flags };
  for (const [name, size] of Object.entries(BENCHMARKS))
    for (const flags of [CLOSED, OPEN, PARTS]) yield { source: `bench/programs/${name}.ts`, flags, args: [`${size}`] };
  for (const directory of TESTS)
    for (const name of readdirSync(join(PACKAGE, "test", directory)).sort())
      if (/(?<!^common)\.[cm]?js$/.test(name) && !WITH_UPPER_HEAP.includes(`${directory}/${name}`))
        yield { source: `test/${directory}/${name}`, flags: PARTS };
}

function mostCommon(traces: number[][], minRuns: number): number[] {
  const found = new Map<number, { runs: number; weight: number }>();
  for (const trace of traces)
    for (const address of trace) {
      const { runs, weight } = found.get(address) ?? { runs: 0, weight: 0 };
      // A page matters more to a small program.
      found.set(address, { runs: runs + 1, weight: weight + 1 / trace.length ** 2 });
    }
  return [...found]
    .filter(([, { runs }]) => runs >= minRuns)
    .sort(([, a], [, b]) => b.weight - a.weight)
    .map(([address]) => address);
}

await withScratch("bun-orderfile-static-", async scratch => {
  const buildDir = resolve(process.argv[2] ?? "build/release");
  const bun = join(buildDir, "bun");
  const tracer = buildTracerLibrary(scratch);
  const symbols = readTextSymbols(join(buildDir, "bun-profile"));
  const [starts, tiny] = [join(scratch, "starts.bin"), join(scratch, "tiny.js")];
  writeStarts(
    starts,
    [...symbols.keys()].sort((a, b) => a - b),
  );
  writeFileSync(tiny, `console.log("arguments:", process.argv.length);`);

  const all = [...programs(tiny)];
  const runs = all.map((): { trace: number[]; hasEngine: boolean }[] => []);
  const pending = all.entries();
  async function work() {
    for (const [n, { source, flags, args = [] }] of pending) {
      const directory = mkdtempSync(join(scratch, "program-"));
      const exe = join(directory, "main");
      const built = await runCommandAsync([bun, "cli.ts", source, "-o", exe, ...flags], { cwd: PACKAGE });
      if (built.status !== 0) throw new Error(`could not compile ${source}\n${built.output}`);
      // See test/system/common.js.
      for (const engineAt of source.startsWith("test/system/") ? ["0", "1"] : ["0"]) {
        const out = join(directory, `trace-${engineAt}.bin`);
        const env = {
          [tracer.preloadVar]: tracer.library,
          BUN_FUNCTRACE_STARTS: starts,
          BUN_FUNCTRACE_OUT: out,
          ENGINE_AT: engineAt,
          PLAIN_BUN: bun,
          PEERS: join(PACKAGE, "test/system/peers"),
        };
        const cwd = mkdtempSync(join(directory, "cwd-"));
        const { status } = await runCommandAsync([exe, ...args], { env, cwd, timeout: 120_000 });
        // A few of the tests fail on purpose, or lack their input. What they enter until then still counts.
        if (status !== 0) console.warn(`note: ${source} exited ${status}`);
        const trace = readTrace(out, source);
        const hasEngine = trace.some(address => symbols.get(address)?.some(name => name.startsWith("_ZN3JSC2VMC")));
        runs[n]!.push({ trace, hasEngine });
      }
      rmSync(directory, { recursive: true, force: true });
    }
  }
  await Promise.all(Array.from({ length: Math.min(12, availableParallelism()) }, work));

  function write(path: string, traces: number[][], minRuns: number[], known: string[]) {
    const seen = new Set(known.map(withoutCloneSuffix));
    const paragraphs = minRuns.map(least =>
      mostCommon(traces, least)
        .flatMap(address => symbols.get(address)?.[0] ?? [])
        .map(withoutCloneSuffix)
        .filter(name => seen.size < seen.add(name).size),
    );
    if (paragraphs.some(names => !names.length)) throw new Error(`found too little for ${path}`);
    const text = paragraphs.map(names => names.join("\n")).join("\n\n");
    writeFileSync(path, `# Written by static-tier.ts.\n# format: elf\n${text}\n`);
    console.log(`${path}: ${paragraphs.map(names => names.length).join(" + ")} functions from ${traces.length} runs`);
    return paragraphs.flat();
  }
  const first = [...symbols.keys()].filter(address => symbols.get(address)!.includes(FIRST_OF_ALL));
  const untilEngine = runs.flat().map(({ trace, hasEngine }) => {
    if (!hasEngine) return [...first, ...trace];
    const end = trace.findIndex(address => symbols.get(address)?.some(name => name.includes("make_bridge")));
    if (end < 0) throw new Error("a program has started the engine without entering make_bridge");
    return [...first, ...trace.slice(0, end)];
  });
  const withEngine = runs.flat().flatMap(run => (run.hasEngine ? [run.trace] : []));
  const alone = write(STATIC_TIER_HINTS, untilEngine, MIN_RUNS, []);
  write(STATIC_TIER_ENGINE_HINTS, withEngine, MIN_RUNS_WITH_ENGINE, alone);
});
