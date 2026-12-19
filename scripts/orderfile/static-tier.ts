#!/usr/bin/env bun
/**
 * Writes static-tier.hints: the functions of bun that programs compiled by
 * packages/bun-static enter, the most common first. generate.ts cannot trace
 * those itself, since their compiler has dependencies to install.
 *
 *   bun scripts/orderfile/static-tier.ts build/release/bun-profile < commands
 *
 * Each line of the input is an executable compiled with that bun, and its
 * arguments. None should start the engine. A name that a later build lacks is
 * ignored, so a stale list only costs resident pages.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  buildTracerLibrary,
  readTextSymbols,
  readTrace,
  STATIC_TIER_HINTS,
  withoutCloneSuffix,
  withScratch,
  writeStarts,
} from "./generate.ts";

await withScratch("bun-orderfile-static-", async scratch => {
  const tracer = buildTracerLibrary(scratch);
  const symbols = readTextSymbols(resolve(process.argv[2]!));
  const [starts, out] = [join(scratch, "starts.bin"), join(scratch, "trace.bin")];
  writeStarts(
    starts,
    [...symbols.keys()].sort((a, b) => a - b),
  );
  const env = { [tracer.preloadVar]: tracer.library, BUN_FUNCTRACE_STARTS: starts, BUN_FUNCTRACE_OUT: out };
  const weights = new Map<number, number>();
  for (const line of readFileSync(0, "utf8").trim().split("\n")) {
    const [exe, ...args] = line.split(" ");
    rmSync(out, { force: true });
    const run = spawnSync(exe!, args, { env, stdio: ["ignore", "ignore", "inherit"] });
    if (run.status !== 0) throw new Error(`"${line}" exited ${run.signal ?? run.status}`);
    const trace = readTrace(out, line);
    // A page matters more to a small program.
    for (const address of trace) weights.set(address, (weights.get(address) ?? 0) + 1 / trace.length ** 2);
  }
  const names = [...weights].sort((a, b) => b[1] - a[1]).flatMap(([address]) => symbols.get(address)?.[0] ?? []);
  const lines = ["# Written by static-tier.ts.", "# format: elf", ...new Set(names.map(withoutCloneSuffix))];
  writeFileSync(STATIC_TIER_HINTS, lines.join("\n") + "\n");
});
