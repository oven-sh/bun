/**
 * Profile-guided optimization of the type checker, with its parser and binder, which `bun lint` and `bun fmt` share.
 *
 * The profile is checked in, because most targets are cross-compiled and could not run an instrumented build.
 * `bun run sema-pgo` writes it. One profile serves every target: LLVM looks a function up by its symbol, which is the
 * same everywhere (`symbolHash` in units.ts), and by a hash of its control flow. A function that has been renamed or
 * changed since is compiled without a profile, so an old profile costs a part of the gain and nothing else.
 *
 * As a build step: `sema-pgo.ts <compressed profile> <output>`.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { zstdDecompressSync } from "node:zlib";
import type { Config } from "../config.ts";
import type { Graph } from "../graph.ts";
import type { RustUnit } from "./units.ts";

export const checkedInProfile = resolve(import.meta.dirname, "sema.profdata.zst");

const crates = ["bun_sema", "bun_sema_parser", "bun_sema_driver"];

export function semaPgoOf(cfg: Config, unit: RustUnit): Config["semaPgo"] {
  return unit.kind === "lib" && unit.platform !== "host" && crates.includes(unit.crateName) ? cfg.semaPgo : "off";
}

export function semaProfilePath(cfg: Config): string {
  return resolve(cfg.buildDir, "sema.profdata");
}

export function semaPgoFlags(cfg: Config, unit: RustUnit): string[] {
  const common = [
    // Or a function's hash would cover what is inlined into it, which differs between targets.
    "-Cllvm-args=-disable-preinline",
    // Continuous mode cannot record values.
    "-Cllvm-args=-disable-vp",
  ];
  switch (semaPgoOf(cfg, unit)) {
    case "off":
      return [];
    case "generate":
      return [
        ...common,
        "-Cprofile-generate",
        // The link takes clang's (flags.ts).
        "-Zno-profiler-runtime",
        // For continuous mode, which maps the counters to the file: bun exits without running atexit handlers.
        "-Cllvm-args=-runtime-counter-relocation",
      ];
    case "use":
      return [
        ...common,
        `-Cprofile-use=${semaProfilePath(cfg)}`,
        "-Cllvm-args=-no-pgo-warn-mismatch",
        // Or a function that the profile does not know would be optimized for size.
        "-Cllvm-args=-pgso=false",
        // Inlining as much as LLVM would with a profile adds 3 MB and no speed.
        "-Cllvm-args=-inline-enable-cost-benefit-analysis=false",
        "-Cllvm-args=-hot-callsite-threshold=1000",
        // Calls that are not hot are left to the link, which knows the unlikely ones in a function without a profile.
        "-Cllvm-args=-inline-threshold=50",
        "-Cllvm-args=-inlinehint-threshold=100",
        "-Cllvm-args=-inline-cold-callsite-threshold=0",
      ];
  }
}

export function emitSemaProfile(n: Graph, cfg: Config): void {
  if (cfg.semaPgo !== "use") return;
  n.build({
    outputs: [semaProfilePath(cfg)],
    rule: "rust_sema_profile",
    inputs: [checkedInProfile],
    implicitInputs: [import.meta.filename],
  });
}

if (process.argv[1] === import.meta.filename) {
  writeFileSync(process.argv[3]!, zstdDecompressSync(readFileSync(process.argv[2]!)));
}
