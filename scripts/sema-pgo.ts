/**
 * Writes the profile that release builds optimize the type checker with (scripts/build/rust/sema-pgo.ts). Linux only.
 *
 *   bun run sema-pgo <tsconfig.json>...
 *
 * Give it several large open source projects in different styles (classes, React, heavy generics), with their
 * dependencies installed. Run it when much of the checker has changed, and after upgrading Rust.
 * It builds build/release with instrumentation; the next `bun run build:release` takes that out again.
 */

import { $ } from "bun";
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { configOf } from "./build/configure.ts";
import { checkedInProfile } from "./build/rust/sema-pgo.ts";

const projects = process.argv.slice(2).map(path => realpathSync(path));
if (projects.length === 0 || process.platform !== "linux") {
  console.error("usage, on Linux: bun run sema-pgo <tsconfig.json>...");
  process.exit(1);
}

const { cfg } = configOf({ profile: "release" });
const { cwd } = cfg;
await $`${process.execPath} scripts/build.ts --profile=release --sema-pgo=generate`.cwd(cwd);

const work = join(cfg.buildDir, "sema-pgo");
rmSync(work, { recursive: true, force: true });
mkdirSync(work);

const check = ["check", "--no-script", "--threads=8", "--noEmit", "--incremental", "false", "--composite", "false"];
const workloads = [
  ...projects.map(project => ({ args: [...check, "-p", project], cwd: dirname(project), weight: 1 })),
  // What else these crates serve. The weight makes up for the small input.
  { args: ["lint", "--no-script", "src/js", "scripts"], cwd, weight: 5 },
  { args: ["fmt", "--no-script", "--check", "src/js", "scripts"], cwd, weight: 10 },
  { args: ["check", "--no-script", "--aot", "scripts/build.ts"], cwd, weight: 1 },
];

// The counters are not atomic, so all threads of a workload run on one CPU.
const allowed = /^Cpus_allowed:\s+(.+)/m.exec(readFileSync("/proc/self/status", "utf8"))![1]!;
const allowedBits = [...BigInt(`0x${allowed.replaceAll(",", "")}`).toString(2)].reverse();
const cpus = allowedBits.flatMap((bit, cpu) => (bit === "1" ? [cpu] : []));

const inputs = await Promise.all(
  workloads.map(async ({ args, cwd, weight }, i) => {
    const { exitCode, stderr } = await $`taskset -c ${cpus[i % cpus.length]} ${join(cfg.buildDir, "bun")} ${args}`
      .cwd(cwd)
      // %c is continuous mode.
      .env({ ...process.env, LLVM_PROFILE_FILE: join(work, `${i}%c.profraw`) })
      .nothrow()
      .quiet();
    // 1 is for the errors that it found.
    if (exitCode > 1 || /Stopped before type checking|checked 0 files/.test(stderr.toString())) {
      throw new Error(`bun ${args.join(" ")} exited with ${exitCode}\n${stderr}`);
    }
    console.log(`bun ${args[0]} ${args.at(-1)}: ${stderr.toString().trim().split("\n")[0]}`);
    return `--weighted-input=${weight},${join(work, `${i}.profraw`)}`;
  }),
);

const profdata = join(cfg.rustSysroot!, "lib", "rustlib", cfg.rustHostTriple!, "bin", "llvm-profdata");
const text = await $`${profdata} merge --text ${inputs} -o -`.text();
// Five in six functions have no branch or hardly run. Their names would be most of the file.
const functions = text
  .replace(/^[#:].*\n/gm, "")
  .split("\n\n")
  .filter(record => {
    const [_name, _hash, _length, ...counts] = record.split("\n");
    return counts.length > 1 && counts.some(count => Number(count) >= 100);
  });
writeFileSync(join(work, "sema.proftext"), `:ir\n${functions.join("\n\n")}\n`);
await $`${profdata} merge sema.proftext -o sema.profdata`.cwd(work);
writeFileSync(checkedInProfile, Bun.zstdCompressSync(readFileSync(join(work, "sema.profdata")), { level: 19 }));
console.log(`wrote ${checkedInProfile} (${functions.length} functions)`);
