// What build.ts builds and run.ts runs; see README.md.
import { join, resolve } from "node:path";

export const root = resolve(import.meta.dir, "../..");
export const out = resolve(process.env.FUZZ_OUT ?? join(root, "build/fuzz-compression"));
export const libraries = resolve(process.env.FUZZ_LIBRARIES ?? join(out, "libraries"));

const encoders = ["brotli", "deflate", "zstd"];
const decoders = encoders.map(it => (it === "deflate" ? "inflate" : `un${it}`));
const kernels = (codecs: string[]) => codecs.map(it => `${it}_kernels`);
const all = [...encoders, ...decoders, ...kernels(encoders), ...kernels(decoders), "zstd_blocks"];
const searching = [...encoders, ...kernels(encoders)];
const racing = [...encoders, ...decoders, "brotli_kernels", "zstd_kernels"];

/** Any other combination of parts can be built, too. */
export const fuzzed: Record<string, string[]> = {
  "checked": all,
  "cmp": all,
  "guard": all,
  "guard-release": all,
  "asan": all,
  "msan": all,
  "tsan": ["zstd"],
  "tsan-small": ["zstd"],
  "arm64-guard": all,
  "arm64-guard-release": all,
  "asan-gaps": searching,
  "msan-gaps": [...searching, "inflate"],
  "guard-weak": searching,
  "guard-weak-chance": ["zstd", "zstd_kernels"],
  "asan-gaps-weak-chance": searching,
  "msan-gaps-weak": searching,
  "arm64-guard-weak-chance": searching,
  "guard-small": ["brotli", "unbrotli", "zstd"],
  "msan-gaps-small": ["brotli", "zstd"],
  "asan-race": racing,
  "asan-race-small": ["brotli", "unbrotli"],
  "asan-gaps-race-weak-chance": ["brotli", "brotli_kernels", "zstd", "zstd_kernels"],
  "msan-gaps-race": racing,
  "guard-race": racing,
  "arm64-guard-race": racing,
  "guard-release-asm": ["unbrotli", "unbrotli_kernels", "unzstd", "unzstd_kernels", "zstd_blocks"],
  "arm64-guard-release-asm": ["unbrotli", "unbrotli_kernels"],
  "roundtrip": encoders,
  "plain-guard-lto": all,
  "arm64-plain-guard-lto": all,
  "arm64-m1-plain-guard-lto": all,
};

export const replayed: Record<string, string[]> = {
  "plain": [...all, "deflate_long"],
  "plain-guard": all,
  "arm64-plain-guard": all,
  "plain-coverage": all,
  "plain-coverage-small-weak-chance": encoders,
};
