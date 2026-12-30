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
 * Usage:
 *   bun run rust:miri              # default crate set, crates run concurrently; lists the slow tests
 *   bun run rust:miri -p bun_foo   # extra args go straight to one `cargo miri test`
 */

import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, existsSync } from "node:fs";
import { availableParallelism } from "node:os";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs, stripVTControlCharacters } from "node:util";

const repo = resolve(import.meta.dirname, "..");

// Crates that pass `cargo miri test` with the flags of `envFor`. To add one it must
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
  "bun_sort",
  "bun_ast",
  "bun_paths",
  "bun_icu",
  "bun_malloc",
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
  "bun_standalone_graph",
  "bun_threading",
  "bun_url",
  "bun_wyhash",
];

// Crates of which Miri runs only the unit tests under these paths. The rest of
// their tests start other programs, call vendored C, or would take hours to interpret.
const MIRI_UNIT_TESTS: Record<string, string[]> = {
  bun_alloc: ["baby_vec"],
  bun_aot: ["ir::parallel"],
  bun_core: ["c_str_list", "scoped::tests", "text_for_json_parse", "util::tests"],
  bun_io: ["fd_wait", "max_buf"],
};

function run(cmd: string, args: string[], opts: Parameters<typeof spawnSync>[2] = {}) {
  return spawnSync(cmd, args, { stdio: "inherit", cwd: repo, ...opts });
}

// `bun_core/build.rs` needs `build_options.rs`; cargo can't resolve the
// workspace until the vendored path deps (`vendor/lolhtml/`,
// `vendor/rust-argon2/`) exist. Configure writes the first.
const buildOptionsRs = resolve(repo, "build/debug/codegen/build_options.rs");
const lolhtmlCargo = resolve(repo, "vendor/lolhtml/Cargo.toml");
const argon2Cargo = resolve(repo, "vendor/rust-argon2/Cargo.toml");
if (!existsSync(buildOptionsRs) || !existsSync(lolhtmlCargo) || !existsSync(argon2Cargo)) {
  const setup = ["run", "build", "--target=clone-lolhtml", "--target=clone-rust-argon2"];
  console.log(`\x1b[36m[setup]\x1b[0m bun ${setup.join(" ")}`);
  if (run("bun", setup).status !== 0) process.exit(1);
  // Re-check: configure can succeed without producing these (e.g. partial
  // checkout, target rename) — fail fast instead of letting cargo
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

function envFor(crate?: string) {
  // The allocator is too slow with aliasing checks, keeps addresses as integers, and never frees its records.
  const flags =
    crate === "bun_malloc"
      ? "-Zmiri-disable-stacked-borrows -Zmiri-permissive-provenance -Zmiri-ignore-leaks"
      : "-Zmiri-tree-borrows";
  return { ...process.env, MIRIFLAGS: [flags, process.env.MIRIFLAGS ?? ""].join(" ").trim() };
}

// Explicit args: one plain `cargo miri test`, output straight through.
const extraArgs = process.argv.slice(2);
if (extraArgs.length > 0) {
  console.log(`\x1b[36m[miri]\x1b[0m cargo miri test ${extraArgs.join(" ")}`);
  const options = { package: { type: "string", short: "p", multiple: true } } as const;
  const crates = parseArgs({ args: extraArgs, options, strict: false }).values.package;
  const env = envFor(crates?.length === 1 ? String(crates[0]) : undefined);
  process.exit(run("cargo", ["miri", "test", ...extraArgs], { env }).status ?? 1);
}

// Default set: Miri interprets one test at a time per process, so a single
// `cargo miri test -p a -p b ...` is serial end to end. Build everything once,
// then run one `cargo miri test -p <crate>` per crate concurrently.
const env = envFor();
const allCrates = MIRI_CRATES.flatMap(c => ["-p", c]);
console.log(`\x1b[36m[miri]\x1b[0m cargo miri test --no-run ${allCrates.join(" ")}`);
if (run("cargo", ["miri", "test", "--no-run", ...allCrates], { env }).status !== 0) process.exit(1);
for (const crate of Object.keys(MIRI_UNIT_TESTS)) {
  console.log(`\x1b[36m[miri]\x1b[0m cargo miri test --no-run -p ${crate} --lib`);
  if (run("cargo", ["miri", "test", "--no-run", "-p", crate, "--lib"], { env }).status !== 0) process.exit(1);
}

type Result = { crate: string; ok: boolean; seconds: number; output: string };

const SLOW_TEST_SECONDS = 10;
const slowTests: { name: string; seconds: number }[] = [];

// Miri's clock is virtual, so a test is timed from the result before it to its own.
function recordSlowTests(crate: string, stdout: NodeJS.ReadableStream) {
  let previous = performance.now();
  createInterface({ input: stdout }).on("line", line => {
    const match = /^running \d+ tests?$|^test (.+) \.\.\. /.exec(stripVTControlCharacters(line));
    if (!match) return;
    const seconds = (performance.now() - previous) / 1000;
    previous = performance.now();
    if (match[1] && seconds > SLOW_TEST_SECONDS) slowTests.push({ name: `${crate} ${match[1]}`, seconds });
  });
}

function testCrate(crate: string): Promise<Result> {
  return new Promise(done => {
    const started = Date.now();
    const chunks: Buffer[] = [];
    const paths = MIRI_UNIT_TESTS[crate];
    const only = paths ? ["--lib", "--", ...paths] : [];
    const child = spawn("cargo", ["miri", "test", "-p", crate, "--color", "always", ...only], {
      cwd: repo,
      env: envFor(crate),
    });
    recordSlowTests(crate, child.stdout);
    child.stdout.on("data", chunk => chunks.push(chunk));
    child.stderr.on("data", chunk => chunks.push(chunk));
    child.on("close", code => {
      const output = Buffer.concat(chunks).toString();
      // A path that names no test any more passes with "0 passed".
      const ranSome = !paths || /test result: ok\. [1-9]/.test(output.replace(/\x1b\[[0-9;]*m/g, ""));
      done({ crate, ok: code === 0 && ranSome, seconds: (Date.now() - started) / 1000, output });
    });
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

if (slowTests.length) {
  const title = `Tests to optimize (over ${SLOW_TEST_SECONDS}s): ${slowTests.length}`;
  const list = slowTests
    .sort((a, b) => b.seconds - a.seconds)
    .map(test => `${test.seconds.toFixed(0).padStart(5)}s ${test.name}`)
    .join("\n");
  console.log(`\x1b[33m[miri]\x1b[0m ${title}\n${list}`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, [`### ${title}`, "```", list, "```", ""].join("\n"));
  }
}

const failed = results.filter(r => !r.ok).map(r => r.crate);
if (failed.length) {
  console.error(`\x1b[31m[miri]\x1b[0m failed: ${failed.join(", ")}`);
  process.exit(1);
}
console.log(`\x1b[36m[miri]\x1b[0m all ${results.length} crates passed`);
