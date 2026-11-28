#!/usr/bin/env bun
/**
 * `cargo miri test` for the crates Miri can interpret end to end.
 *
 * Miri interprets MIR and catches UB (use-after-free, out-of-bounds,
 * uninit reads, data races, aliasing violations) at runtime. It cannot call
 * foreign functions beyond the libc subset it ships shims for, so this only
 * covers the (nearly) pure-Rust corner of the workspace — which is also where
 * `unsafe` density is highest.
 *
 * Aliasing model: `-Zmiri-tree-borrows`, not the default Stacked Borrows.
 * Stacked Borrows invalidates every raw pointer derived from `&mut self` the
 * moment a later `&mut self` is formed — which is the entire premise of
 * `HiveArray`, `MultiArrayList`, the slot pools, etc. (claim a stable
 * `*mut T`, mutate the container, deref the pointer afterward). Tree Borrows
 * is the candidate replacement spec, allows that pattern, and still catches
 * the bugs we care about.
 *
 * Provenance: `-Zmiri-strict-provenance`. A pointer that was made from an
 * integer (`addr as *const T`, `ptr::with_exposed_provenance`) can have come
 * from any borrow whose address was taken. Miri accepts an access through it
 * when one of those allows the access, so it misses a use of a stale borrow.
 * By default it only warns about the cast. Under this flag the cast is an
 * error where it runs. A pointer keeps its provenance when a tag goes on and
 * off with `map_addr` / `mask` and is read with `addr()`. The tests of code
 * that needs a pointer made from an integer are in `MIRI_EXPOSED_PROVENANCE`.
 *
 * Usage:
 *   bun run rust:miri              # default crate set, crates run concurrently
 *   bun run rust:miri -p bun_foo   # extra args go straight to one `cargo miri test`
 */

import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { availableParallelism } from "node:os";
import { resolve } from "node:path";

const repo = resolve(import.meta.dirname, "..");

// Crates that pass `cargo miri test` under Tree Borrows. To add one it must
// (a) have at least one `#[test]`, (b) compile under `--cfg test`, (c) at test
// runtime only call `extern "C"` functions Miri has shims for (libc's futex and
// thread APIs are; vendored C is not) — otherwise Miri reports
// `unsupported operation: can't call foreign function`.
//
// Ordered longest-running-under-Miri first so the concurrent run below starts
// the long poles immediately; everything after bun_hash takes seconds.
const MIRI_CRATES = [
  "bun_collections",
  "bun_sema",
  "bun_sort_by_number",
  "bun_ast",
  "bun_paths",
  "bun_icu",
  "bun_hash",
  "bun_base64",
  "bun_bundler",
  "bun_clap",
  "bun_dispatch",
  "bun_errno",
  "bun_event_loop",
  "bun_highway",
  "bun_http_types",
  "bun_icu_data",
  "bun_jpeg",
  "bun_md",
  "bun_pod",
  "bun_ptr",
  "bun_resolve_builtins",
  "bun_semver",
  "bun_shell_parser",
  "bun_threading",
  "bun_url",
  "bun_wyhash",
];

// Crates of which Miri runs only the unit tests under these paths. The rest of
// their tests start other programs, call vendored C, or would take hours to interpret.
const MIRI_UNIT_TESTS: Record<string, string[]> = {
  bun_aot: ["ir::parallel"],
  bun_core: ["c_str_list", "scoped::tests", "string::tests", "util::tests"],
  bun_io: ["fd_wait", "max_buf"],
};

function run(cmd: string, args: string[], opts: Parameters<typeof spawnSync>[2] = {}) {
  return spawnSync(cmd, args, { stdio: "inherit", cwd: repo, ...opts });
}

// `bun_core/build.rs` needs `build_options.rs`; cargo can't resolve the
// workspace until the vendored path deps (`vendor/lolhtml/`,
// `vendor/rust-argon2/`) exist. All come from the configure step, which is a
// no-op when already done.
const buildOptionsRs = resolve(repo, "build/debug/codegen/build_options.rs");
const lolhtmlCargo = resolve(repo, "vendor/lolhtml/Cargo.toml");
const argon2Cargo = resolve(repo, "vendor/rust-argon2/Cargo.toml");
if (!existsSync(buildOptionsRs) || !existsSync(lolhtmlCargo) || !existsSync(argon2Cargo)) {
  console.log("\x1b[36m[setup]\x1b[0m bun run build --configure-only");
  if (run("bun", ["run", "build", "--configure-only"]).status !== 0) process.exit(1);
  if (
    (!existsSync(lolhtmlCargo) || !existsSync(argon2Cargo)) &&
    run("bun", ["run", "build", "--target=clone-lolhtml", "--target=clone-rust-argon2"]).status !== 0
  ) {
    process.exit(1);
  }
  // Re-check: configure can succeed without producing these (e.g. partial
  // checkout, ninja target rename) — fail fast instead of letting cargo
  // produce a confusing workspace-resolution error.
  for (const [path, hint] of [
    [buildOptionsRs, "bun run build --configure-only"],
    [lolhtmlCargo, "bun run build --target=clone-lolhtml"],
    [argon2Cargo, "bun run build --target=clone-rust-argon2"],
  ] as const) {
    if (!existsSync(path)) {
      console.error(`\x1b[31m[error]\x1b[0m ${path} still missing after setup — try: ${hint}`);
      process.exit(1);
    }
  }
}

// Tests of code that needs a pointer made from an integer, by crate. Miri runs
// them in a process of their own, without `-Zmiri-strict-provenance`, and the
// rest of their crate with it.
const MIRI_EXPOSED_PROVENANCE: Record<string, string[]> = {
  // `node::Queue::push` links its list to the address it loaded. Its
  // compare-exchange also succeeds for a node that was freed and pushed again
  // at that address, and only a pointer made from the address leads to that
  // node (rust-lang/unsafe-code-guidelines#480).
  bun_threading: ["thread_pool::node"],
};

// The caller's MIRIFLAGS come last, so they can override ours.
function miriEnv(strict: boolean) {
  const flags = ["-Zmiri-tree-borrows", strict ? "-Zmiri-strict-provenance" : "", process.env.MIRIFLAGS ?? ""];
  return { ...process.env, MIRIFLAGS: flags.filter(Boolean).join(" ") };
}
const env = miriEnv(true);

// Explicit args: one plain `cargo miri test`, output straight through. It is
// one process: a crate of `MIRI_EXPOSED_PROVENANCE` runs all of its tests
// without the strict flag.
const extraArgs = process.argv.slice(2);
if (extraArgs.length > 0) {
  const exposed = extraArgs.some((arg, i) => extraArgs[i - 1] === "-p" && Object.hasOwn(MIRI_EXPOSED_PROVENANCE, arg));
  console.log(`\x1b[36m[miri]\x1b[0m cargo miri test ${extraArgs.join(" ")}`);
  process.exit(run("cargo", ["miri", "test", ...extraArgs], { env: miriEnv(!exposed) }).status ?? 1);
}

// Default set: Miri interprets one test at a time per process, so a single
// `cargo miri test -p a -p b ...` is serial end to end. Build everything once,
// then run one `cargo miri test -p <crate>` per crate concurrently.
const allCrates = MIRI_CRATES.flatMap(c => ["-p", c]);
console.log(`\x1b[36m[miri]\x1b[0m cargo miri test --no-run ${allCrates.join(" ")}`);
if (run("cargo", ["miri", "test", "--no-run", ...allCrates], { env }).status !== 0) process.exit(1);
for (const crate of Object.keys(MIRI_UNIT_TESTS)) {
  console.log(`\x1b[36m[miri]\x1b[0m cargo miri test --no-run -p ${crate} --lib`);
  if (run("cargo", ["miri", "test", "--no-run", "-p", crate, "--lib"], { env }).status !== 0) process.exit(1);
}

type Result = { crate: string; ok: boolean; seconds: number; output: string };

async function testCrate(crate: string): Promise<Result> {
  const started = Date.now();
  const paths = MIRI_UNIT_TESTS[crate] ?? [];
  const exposed = MIRI_EXPOSED_PROVENANCE[crate] ?? [];
  const only = paths.length ? ["--lib", "--", ...paths] : exposed.length ? ["--"] : [];
  const runs = [await miriTest(crate, [...only, ...exposed.map(path => `--skip=${path}`)], true)];
  if (exposed.length) runs.push(await miriTest(crate, ["--lib", "--", ...exposed], false));
  let output = runs.map(run => run.output).join("");
  let ok = runs.every(run => run.code === 0);
  // A path that names no test any more passes with "0 passed". A test is of a
  // path when a segment of its name starts there.
  const tests = output.replace(/\x1b\[[0-9;]*m/g, "").match(/^test .*/gm) ?? [];
  const ran = (path: string) => tests.some(test => test.startsWith(`test ${path}`) || test.includes(`::${path}`));
  const stale = ok ? [...paths, ...exposed].filter(path => !ran(path)) : [];
  if (stale.length) {
    output += `\x1b[31m[miri]\x1b[0m no test of ${crate} ran under ${stale.join(", ")}\n`;
    ok = false;
  }
  return { crate, ok, seconds: (Date.now() - started) / 1000, output };
}

function miriTest(crate: string, args: string[], strict: boolean): Promise<{ code: number | null; output: string }> {
  return new Promise(done => {
    const chunks: Buffer[] = [];
    const child = spawn("cargo", ["miri", "test", "-p", crate, "--color", "always", ...args], {
      cwd: repo,
      env: miriEnv(strict),
    });
    child.stdout.on("data", chunk => chunks.push(chunk));
    child.stderr.on("data", chunk => chunks.push(chunk));
    child.on("close", code => done({ code, output: Buffer.concat(chunks).toString() }));
  });
}

const queue = [...MIRI_CRATES, ...Object.keys(MIRI_UNIT_TESTS)];
const width = Math.max(1, Math.min(availableParallelism(), queue.length));
console.log(`\x1b[36m[miri]\x1b[0m ${queue.length} crates, ${width} at a time`);
const results: Result[] = [];
const inActions = !!process.env.GITHUB_ACTIONS;

async function worker() {
  for (let crate = queue.shift(); crate; crate = queue.shift()) {
    const result = await testCrate(crate);
    results.push(result);
    const status = result.ok ? "\x1b[32mok\x1b[0m" : "\x1b[31mFAILED\x1b[0m";
    console.log(`\x1b[36m[miri]\x1b[0m ${result.crate} ${status} ${result.seconds.toFixed(0)}s`);
    if (!result.ok || !inActions) {
      console.log(result.output);
    } else {
      console.log(`::group::${result.crate} output\n${result.output}\n::endgroup::`);
    }
  }
}

await Promise.all(Array.from({ length: width }, worker));

const failed = results.filter(r => !r.ok).map(r => r.crate);
if (failed.length) {
  console.error(`\x1b[31m[miri]\x1b[0m failed: ${failed.join(", ")}`);
  process.exit(1);
}
console.log(`\x1b[36m[miri]\x1b[0m all ${results.length} crates passed`);
