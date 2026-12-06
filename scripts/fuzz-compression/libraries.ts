// bun libraries.ts <zlib> <zstd> <brotli> <libFuzzer>: builds the references from these directories; see README.md.
import { $, Glob } from "bun";
import { join, resolve } from "node:path";
import { libraries } from "./modes.ts";

const [zlib, zstd, brotli, fuzzer] = process.argv.slice(2).map(it => resolve(it));
for (const triple of ["x86_64-unknown-linux-gnu", "aarch64-unknown-linux-gnu"]) {
  for (const [name, cwd, pattern, ...flags] of [
    ["z", zlib, "[!g]*.c"],
    ["zstrict", zlib, "[!g]*.c", "-DINFLATE_STRICT", "-DZ_PREFIX", "-Dz_errmsg=z_z_errmsg"],
    // What it accepts would depend on the CPU.
    ["zstd", zstd, "lib/{common,compress,decompress}/*.c", "-DZSTD_DISABLE_ASM", "-DDYNAMIC_BMI2=0"],
    ["brotli", brotli, "c/{common,dec,enc}/*.c", `-I${brotli}/c/include`],
    ["Fuzzer", fuzzer, "*.cpp", "-std=c++17"],
  ]) {
    const [objects, sources] = [
      join(libraries, triple, name),
      [...new Glob(pattern).scanSync({ cwd, absolute: true })],
    ];
    await $`mkdir -p ${objects} && cd ${objects} && clang --target=${triple} -O2 -fPIC -w ${flags} -c ${sources} && llvm-ar rcs ../lib${name}.a *.o`;
  }
}
