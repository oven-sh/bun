// Compares src/malloc with mimalloc, each built as a release build of Bun builds or built it. Linux only.
//
//   bun bench/malloc/run.ts <checkout of oven-sh/mimalloc> [--runs=9] [--filter=regexp] [--json=file]
import { $ } from "bun";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    runs: { type: "string", default: "9" },
    filter: { type: "string", default: "" },
    json: { type: "string" },
  },
});
const mimalloc = resolve(positionals[0]);
const repo = resolve(import.meta.dir, "../..");
const out = join(repo, "build", "bench-malloc");
const isX64 = process.arch === "x64";
const flags = ["-O3", "-std=c++20", "-fno-pic", "-fno-omit-frame-pointer", "-mno-omit-leaf-frame-pointer"];
if (isX64) flags.push("-march=nehalem");

await Bun.write(
  join(out, "Cargo.toml"),
  `workspace = {}
package = { name = "linked", edition = "2024" }
lib = { path = "lib.rs", crate-type = ["staticlib"] }
dependencies.bun_malloc.path = "../../src/malloc"
profile.release = { panic = "abort", codegen-units = 1, lto = true, debug = "line-tables-only" }`,
);
await Bun.write(join(out, "lib.rs"), "pub use bun_malloc::*;");
await $`cargo build --release --quiet`.cwd(out).env({
  ...process.env,
  RUSTFLAGS: `-Cforce-frame-pointers=yes -Crelocation-model=static ${isX64 ? "-Ctarget-cpu=nehalem" : ""} ${process.env.RUSTFLAGS ?? ""}`,
});
if (!existsSync(join(out, "mimalloc.o"))) {
  const defines = [
    "NDEBUG",
    "MI_STATIC_LIB",
    "MI_NO_PROCESS_DETACH=1",
    "MI_FREE_USE_PAGEMAP=1",
    "MI_DEFAULT_ALLOW_THP=0",
  ];
  await $`clang++ ${flags} -w -fno-exceptions ${defines.map(it => `-D${it}`)} -I${mimalloc}/include -x c++ -c ${mimalloc}/src/static.c -o ${out}/mimalloc.o`;
}
await $`clang++ ${flags} -c ${import.meta.dir}/workloads.cpp -o ${out}/workloads.o`;
const link = [...flags, "-no-pie", "-fuse-ld=lld", "-Wl,--gc-sections", `${out}/workloads.o`];
await $`clang++ ${link} ${out}/mimalloc.o -o ${out}/mimalloc`;
await $`clang++ ${link} ${out}/target/release/liblinked.a -o ${out}/bun_malloc`;

const median = (numbers: number[]) => numbers.toSorted((a, b) => a - b)[numbers.length >> 1];
const names = (await $`${out}/mimalloc`.text()).trim().split("\n");
const results: Record<string, unknown> = {};
console.log("".padEnd(24) + ["ms", "peak MiB", "final MiB", "page faults"].map(it => it.padStart(26)).join(""));
for (const name of names.filter(name => new RegExp(values.filter).test(name))) {
  const samples: Record<string, number[][]> = { mimalloc: [], bun_malloc: [] };
  for (let run = 0; run < Number(values.runs); run++) {
    for (const allocator of run % 2 ? ["bun_malloc", "mimalloc"] : ["mimalloc", "bun_malloc"]) {
      samples[allocator].push((await $`${out}/${allocator} ${name}`.text()).split(" ").map(Number));
    }
  }
  results[name] = samples;
  const cells = [1, 1024, 1024, 1].map((divisor, column) => {
    const [before, after] = Object.values(samples).map(runs => median(runs.map(run => run[column])) / divisor);
    const show = (value: number) => value.toFixed(column === 3 ? 0 : value < 1 ? 2 : 1);
    return `${show(before)} → ${show(after)} ${(after / before).toFixed(2)}x`.padStart(26);
  });
  console.log(name.padEnd(24) + cells.join(""));
}
if (values.json) await Bun.write(values.json, JSON.stringify(results));
