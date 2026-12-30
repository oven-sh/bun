#!/usr/bin/env bun
/**
 * `cargo test` for the crates whose tests link without JavaScriptCore and
 * Bun's C++.
 *
 * A crate's test binary links everything the crate can reach, so a crate that
 * declares functions of the engine or of vendored C cannot be tested this way:
 * its tests run as part of Bun, from test/.
 *
 * Usage:
 *   bun run rust:test              # every crate of the list
 *   bun run rust:test -p bun_foo   # extra args go straight to `cargo test`
 *
 * `cargo test` runs one test program behind another. For the whole list each program starts when cargo has linked it,
 * beside those that still run and beside the rest of the build. What a program prints is shown when it ends.
 *
 * TESTAOT=<testaot>: the engine reads what the front end writes in some tests of bun_aot. With it, and in CI, a test that
 * the engine did not see fails. Without it such a test leaves that part out.
 *
 * BUN_UNDER_TEST=<bun>: beside the crates it builds and runs the programs of test/aot/library-sweeps, which compile all of
 * Bun's library or much of it. This step has the processors for them, and no shard of the tests waits for it.
 *
 * Windows has a list of its own, which needs neither.
 *
 * On Buildkite a test program that fails is an annotation of the build, under its name, with the end of what it
 * printed, and so is an error of rustc in the test build (scripts/rust-test-report.ts). The job is then marked as
 * reported, if the agent took each of them. A test build that fails with no error of rustc, a run with arguments and
 * whatever else ends the script are left to .buildkite/hooks/pre-exit.
 */

import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { readdirSync } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { formatAnnotationToHtml } from "./build/annotations.ts";
import { isBuildkite, markBuildkiteStepReported, reportAnnotationToBuildkite } from "./buildkite.ts";
import {
  buildErrors,
  failedProgram,
  readerOfCargoMessages,
  type BuildError,
  type TestExecutable,
} from "./rust-test-report.ts";

const repo = resolve(import.meta.dirname, "..");
const isWindows = process.platform === "win32";

// To add a crate it must have at least one `#[test]` and link by itself.
const windowsCrates = ["bun_iocp", "bun_malloc"];
const crates = [
  "bun_alloc",
  "bun_aot",
  "bun_base64",
  "bun_brotli",
  "bun_builtin_sources",
  "bun_bundler",
  "bun_collections",
  "bun_crash_handler",
  "bun_cron",
  "bun_deflate",
  "bun_dispatch",
  "bun_dns_client",
  "bun_errno",
  "bun_exe_format",
  "bun_hash",
  "bun_hpack",
  "bun_http1",
  "bun_http_types",
  "bun_icu",
  "bun_icu_data",
  "bun_lint_react_compiler",
  "bun_malloc",
  "bun_md",
  "bun_options_types",
  "bun_paths",
  "bun_pod",
  "bun_removable_features",
  "bun_resolve_builtins",
  "bun_resolver",
  "bun_s3_signing",
  "bun_sema",
  "bun_sema_driver",
  "bun_sema_parser",
  "bun_sema_standalone",
  "bun_shell_parser",
  "bun_shim_impl",
  "bun_sort",
  "bun_sql",
  "bun_sql_jsc",
  "bun_standalone_graph",
  "bun_sys",
  "bun_threading",
  "bun_test_schedule",
  "bun_text_diff",
  "bun_trim",
  "bun_valkey",
  "bun_webp",
  "bun_websocket",
  "bun_wyhash",
  "bun_zip",
  "bun_zlib",
  "bun_zstd",
  "bun_zstd_decoder",
  "bun_zstd_encoder",
];

// Not `spawnSync`: what runs beside it writes into pipes that this process empties.
async function run(cmd: string, args: string[], env: NodeJS.ProcessEnv = process.env) {
  console.log(`\x1b[36m[test]\x1b[0m ${cmd} ${args.join(" ")}`);
  const child = spawn(cmd, args, { stdio: "inherit", cwd: repo, env });
  const status = await new Promise<number | null>(done => child.on("close", done).on("error", () => done(1)));
  if (status === 0) return;
  // Asked to end, a program ends what it has started itself.
  for (const program of running) program.kill();
  await Promise.all(programs);
  process.exit(status ?? 1);
}

const requiresEngine = !!process.env.TESTAOT || (!!process.env.CI && !isWindows);
if (requiresEngine && !process.env.TESTAOT) {
  console.error("TESTAOT is not set: in CI the step downloads testaot from the build (.buildkite/ci.ts)");
  process.exit(1);
}

const bunUnderTest = process.env.BUN_UNDER_TEST;
if (process.env.CI && !isWindows && !bunUnderTest) {
  console.error("BUN_UNDER_TEST is not set: in CI the step downloads Bun from the build (.buildkite/ci.ts)");
  process.exit(1);
}

interface TestProgram {
  name: string;
  status: number | NodeJS.Signals | null;
  /** Of one that failed: what it printed, for the report. */
  output?: Buffer;
}

/** What it prints is shown when it ends. */
function start(name: string, command: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv }) {
  const started = performance.now();
  const program = spawn(command, args, { ...options, stdio: ["ignore", "pipe", "pipe"] });
  running.add(program);
  const output: Buffer[] = [];
  program.stdout.on("data", chunk => output.push(chunk));
  program.stderr.on("data", chunk => output.push(chunk));
  return new Promise<TestProgram>(done => {
    program.on("error", error => {
      running.delete(program);
      console.error(`\x1b[31m[test]\x1b[0m ${name}: ${error.message}`);
      done({ name, status: 1, output: Buffer.from(error.message) });
    });
    program.on("close", (code, signal) => {
      running.delete(program);
      const seconds = ((performance.now() - started) / 1000).toFixed(1);
      console.log(`\x1b[36m[test]\x1b[0m ${name} (${seconds} s)`);
      const printed = Buffer.concat(output);
      process.stdout.write(printed);
      done({ name, status: code ?? signal, ...(code !== 0 && { output: printed }) });
    });
  });
}

const extraArgs = process.argv.slice(2);
const programs: Promise<TestProgram>[] = [];
const running = new Set<ChildProcess>();

// The crates `include!()` generated sources, and cargo cannot resolve the workspace until the vendored path
// dependencies exist. Of WebKit the code generators are enough.
await run("bun", ["install", "--frozen-lockfile"]);
// They need nothing of what follows, which leaves most of the processors idle until cargo starts.
if (bunUnderTest && !extraArgs.length) {
  const sweeps = "test/aot/library-sweeps";
  const files = readdirSync(resolve(repo, sweeps)).filter(name => /\.[cm]?[jt]s$/.test(name));
  const args = ["test/aot/run-parallel.ts", `--root=${sweeps}`, ...files.map(name => join(sweeps, name))];
  programs.push(start(sweeps, bunUnderTest, args, { cwd: repo, env: process.env }));
}
// `windowsCrates` include only what configuring the build writes.
const targets = [...(isWindows && !extraArgs.length ? [] : ["codegen"]), "clone-lolhtml", "clone-rust-argon2"];
await run(
  // A CI machine runs the build with the node of its image, and the build checks the version of what runs it.
  isBuildkite ? "node" : "bun",
  ["scripts/build.ts", ...targets.map(name => `--target=${name}`)],
  { BUN_WEBKIT_GENERATORS_ONLY: "1", ...process.env },
);

// .cargo/config.toml has flags for the target, and cargo joins these to them. Flags for the build would be passed over.
const host = /^host: (.+)$/m.exec(spawnSync("rustc", ["-vV"], { encoding: "utf8", cwd: repo }).stdout)?.[1] ?? "";
const flagsOfHost = `CARGO_TARGET_${host.toUpperCase().replaceAll("-", "_")}_RUSTFLAGS`;

const env = {
  // A panic says its file and line without it, and a quarter of the build is writing it.
  CARGO_PROFILE_DEV_DEBUG: "0",
  // A CI machine builds once, from nothing: nobody reads what a later build would start from.
  ...(process.env.CI && { CARGO_INCREMENTAL: "0" }),
  ...process.env,
  BUN_CODEGEN_DIR: resolve(repo, "build/debug/codegen"),
  ...(requiresEngine && { AOT_IR_REQUIRES_ENGINE: "1" }),
  // Without optimization a frame is several times as large, and the tests of the nesting limits reach the end of the
  // stack before the limit.
  CARGO_PROFILE_DEV_OPT_LEVEL: "1",
  // The linkers of Windows resolve symbols before they drop unused functions, so rustc has to drop those first.
  ...(isWindows && { CARGO_PROFILE_DEV_LTO: "fat" }),
  // With optimization the frame pointer goes unless it is forced, as scripts/build/rust.ts does:
  // `bun_core::return_address()` reads it. The two largest crates are compiled one behind the other, each with most of
  // the processors idle until it generates code: see `-Zthreads` there.
  [flagsOfHost]: "-Cforce-frame-pointers=yes -Zthreads=8",
};

if (extraArgs.length) {
  await run("cargo", ["test", "--no-fail-fast", ...extraArgs], env);
  process.exit(0);
}

// What the allocator does for a build with `--cfg=bun_hardened_malloc`. Other flags need another target folder.
if (process.platform === "linux") {
  const args = ["test", "-p", "bun_malloc"];
  const flags = "--cfg=bun_hardened_malloc --cfg=bun_hardened";
  programs.push(
    start("bun_malloc with domains", "cargo", args, {
      cwd: repo,
      env: { ...env, [flagsOfHost]: `${env[flagsOfHost]} ${flags}`, CARGO_TARGET_DIR: resolve(repo, "target/domains") },
    }),
  );
}

// The crates of the list whose documentation has examples that run. `--no-run` builds none of them.
const cratesWithExamples = ["bun_collections", "bun_pod"];

// It asks for a path below `/` that a test cannot create.
const programArgs = ["--skip", "realpath_under_the_marked_root_stays_under_it"];

// The test program of a crate of macros loads Rust's standard library when it starts.
const libraryPath =
  { win32: "PATH", darwin: "DYLD_FALLBACK_LIBRARY_PATH" }[process.platform as string] ?? "LD_LIBRARY_PATH";
const libraryFolders = [
  spawnSync("rustc", ["--print", "target-libdir"], { encoding: "utf8", cwd: repo }).stdout.trim(),
  // What the loader of macOS falls back to where the variable is not set.
  process.env[libraryPath] ?? (process.platform === "darwin" ? `${process.env.HOME}/lib:/usr/local/lib:/usr/lib` : ""),
];

/** As `cargo test` starts it: in the folder of its package, with the libraries of the toolchain in reach. */
function startProgram({ name, executable, manifestPath }: TestExecutable) {
  const cwd = dirname(manifestPath);
  return start(name, executable, programArgs, {
    cwd,
    env: {
      ...env,
      CARGO_MANIFEST_DIR: cwd,
      CARGO_MANIFEST_PATH: manifestPath,
      [libraryPath]: libraryFolders.filter(Boolean).join(delimiter),
    },
  });
}

/**
 * An annotation of the build for each failed program, as scripts/runner.node.ts has one for a failed test file, and
 * for each error of rustc in a test build that failed, as scripts/build/ci.ts has one for an error of a build.
 *
 * The job is marked, and .buildkite/hooks/pre-exit then adds nothing, when the agent took each annotation, there was
 * one, and a test build that failed has an error of rustc. A build that a build script or a signal ended has none, and
 * that job is left to the hook.
 */
function report(failed: TestProgram[], errorsOfFailedBuild: BuildError[] | undefined) {
  const errors = buildErrors(errorsOfFailedBuild ?? []);
  const programs = failed.map(({ output, ...program }) => failedProgram({ ...program, output: `${output ?? ""}` }));
  // It ends at the first one that the agent does not take.
  const isEachTaken = [...errors, ...programs].every(({ context, annotation, priority }) =>
    reportAnnotationToBuildkite({ label: context, content: formatAnnotationToHtml(annotation), priority }),
  );
  if (isEachTaken && errors.length + programs.length && (!errorsOfFailedBuild || errors.length)) {
    markBuildkiteStepReported();
  }
}

// The report reads rustc's diagnostics as records, and this script prints them. Where nothing reports, cargo prints
// them itself, between the lines of its progress.
const messageFormat = isBuildkite ? "json-diagnostic-rendered-ansi" : "json-render-diagnostics";
const buildArgs = ["test", "--no-run", "--no-fail-fast", `--message-format=${messageFormat}`];
// Of `windowsCrates` only the tests in the libraries run, and no example of the documentation.
buildArgs.push(
  ...(isWindows ? ["--lib"] : []),
  ...(isWindows ? windowsCrates : crates).flatMap(crate => ["-p", crate]),
);
console.log(`\x1b[36m[test]\x1b[0m cargo ${buildArgs.join(" ")}`);
const build = spawn("cargo", buildArgs, { cwd: repo, env, stdio: ["ignore", "pipe", "inherit"] });
const built = new Promise<number | NodeJS.Signals | null>(done =>
  build.on("close", (code, signal) => done(code ?? signal)),
);
const messages = readerOfCargoMessages(repo);
for await (const line of createInterface({ input: build.stdout })) {
  const { program, text } = messages.read(line);
  if (program) programs.push(startProgram(program));
  if (text) process.stderr.write(text);
}
const buildStatus = await built;
if (buildStatus === 0 && !isWindows) {
  const args = ["test", "--doc", ...cratesWithExamples.flatMap(crate => ["-p", crate])];
  programs.push(start(`cargo ${args.join(" ")}`, "cargo", args, { cwd: repo, env }));
}
const failed = (await Promise.all(programs)).filter(program => program.status !== 0);
for (const { name, status } of failed) {
  console.error(`\x1b[31m[test]\x1b[0m ${name} ended with ${status}`);
}
if (buildStatus !== 0) {
  console.error(`\x1b[31m[test]\x1b[0m cargo ended with ${buildStatus}`);
}
console.log(`\x1b[36m[test]\x1b[0m ${programs.length - failed.length} of ${programs.length} test programs pass`);
if (isBuildkite && (failed.length || buildStatus !== 0)) {
  try {
    report(failed, buildStatus === 0 ? undefined : messages.errors);
  } catch (error) {
    console.error(error);
  }
}
process.exit(failed.length || buildStatus !== 0 ? 1 : 0);
