/**
 * Convenience wrapper to register all rules in one call.
 *
 * A rule has to be defined before an edge
 * references it. Each module that emits edges has its own
 * `registerXxxRules()` function. The order of registration doesn't matter
 * (rules are named), but every register call must happen before the first
 * emit call.
 *
 * This wrapper exists so the main configure entry point doesn't need to
 * know which rules each phase uses. Call this once, then emit everything.
 *
 * ## Why not auto-register in each emit function?
 *
 * Considered. The problem: some rules are SHARED (e.g. cxx is used by
 * bun.ts for bun's sources AND by source.ts for the deps'). If each emit
 * function auto-registered, we'd need idempotent registration (rule
 * already exists → skip). That's not hard, but it makes the "which rule
 * lives where" question fuzzy. Explicit registration is clearer.
 */

import { registerCodegenRules } from "./codegen.ts";
import { registerCompileRules } from "./compile.ts";
import type { Config } from "./config.ts";
import type { Graph } from "./graph.ts";
import { registerRustRules } from "./rust.ts";
import { registerShimRules } from "./shims.ts";
import { registerDepRules } from "./source.ts";

/**
 * Register every rule. Call once at the top of configure, before
 * any `emitXxx()` or `resolveXxx()` calls.
 *
 * Safe to call even if some rules go unused for a given config.
 */
export function registerAllRules(n: Graph, cfg: Config): void {
  // cxx, cc, pch, link, ar
  registerCompileRules(n, cfg);

  // dep_fetch, dep_fetch_prebuilt, dep_gen, ...
  registerDepRules(n, cfg);

  // codegen, esbuild, bun_install
  registerCodegenRules(n, cfg);

  // rust_plan, rust_rustc, rust_build_script
  registerRustRules(n, cfg);

  // host_tool_cc (darwin cross)
  registerShimRules(n, cfg);
}
