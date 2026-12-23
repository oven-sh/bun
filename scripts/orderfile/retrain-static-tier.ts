#!/usr/bin/env bun
/**
 * Renews everything that orders the code which static programs share: the
 * profile of the prelude and the system library, the hints of static-tier.ts,
 * and the build's order file. Link again afterwards, and commit the first two.
 *
 *   bun scripts/orderfile/retrain-static-tier.ts build/release
 */
import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";

const buildDir = resolve(process.argv[2] ?? "build/release");
const cwd = resolve(import.meta.dirname, "../../packages/bun-static");

// The second only makes the hundreds of compilations that follow faster.
for (const script of ["src/train.ts", "build.ts"])
  execFileSync(join(buildDir, "bun"), ["--no-install", script], { cwd, stdio: "inherit" });
for (const [script, argument] of [
  ["static-tier.ts", buildDir],
  ["generate.ts", `--build-dir=${buildDir}`],
] as const)
  execFileSync(process.execPath, [join(import.meta.dirname, script), argument], { stdio: "inherit" });
