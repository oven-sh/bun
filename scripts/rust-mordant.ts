#!/usr/bin/env bun
/**
 * `cargo mordant` over the workspace for every target the `mordant` job
 * checks. This file is the one place that names them: the job, `bun run
 * rust:mordant` and `bun run rust:mordant:baseline` all come through here.
 * The matrix of the `prove` job repeats them, and `--prove` checks it.
 *
 * Several targets in one run, because `unused_pub` counts a use only from a
 * unit the run builds: a `pub fn` whose one caller is `#[cfg(windows)]` is
 * unused to a Linux-only run. It also puts the Windows- and macOS-only code
 * in front of the other lints. `cargo check` never links, so any host can
 * check every target once its std is installed.
 *
 * Usage:
 *   bun run rust:mordant               # lint; exits 101 when the baseline is too low or too high
 *   bun run rust:mordant --lower-baseline  # take fixed findings out of mordant-baseline
 *   bun run rust:mordant -p bun_paths  # extra args go to `cargo mordant`
 *   bun run rust:mordant:baseline      # regenerate mordant-baseline
 *   bun run rust:mordant:test          # mordant's own tests and lints
 *   bun run rust:mordant --build       # only build mordant
 *   bun run rust:prove                 # prove the `#[mordant::..]` attributes; extra args go to `cargo mordant prove`
 */

import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { resolveConfig, type Abi, type Arch, type OS, type Toolchain } from "./build/config.ts";
import { cargoBuildInvocation, rustTriple } from "./build/rust.ts";

const repo = resolve(import.meta.dirname, "..");
const source = join(repo, "tools/mordant");

// Once any `--target` is given, cargo checks only the targets listed, so the
// Linux one is named too. One target per OS: a second Windows or macOS
// target would lint the same `cfg(windows)` / `cfg(target_os = "macos")` code
// again for the few dozen arch gates.
const PLATFORMS: { os: OS; arch: Arch; abi?: Abi }[] = [
  { os: "linux", arch: "x64", abi: "gnu" },
  { os: "windows", arch: "x64" },
  { os: "darwin", arch: "aarch64" },
];
const TARGETS = PLATFORMS.map(({ os, arch, abi }) => rustTriple(os, arch, abi));

// Mordant's nightly can be older than rust-toolchain.toml's, so `#[allow]`s of
// lints added since then are unknown to it.
const RUSTFLAGS = "-A unknown_lints";

const toolchain: string = (Bun.TOML.parse(readFileSync(join(source, "rust-toolchain"), "utf8")) as any).toolchain
  .channel;

function run(cmd: string, args: string[], env: Record<string, string> = {}, cwd = repo): number {
  console.log(`\x1b[36m[mordant]\x1b[0m ${cmd} ${args.join(" ")}`);
  const all = { ...process.env, RUSTUP_TOOLCHAIN: toolchain, ...env };
  const { status, error } = spawnSync(cmd, args, { stdio: "inherit", cwd, env: all });
  if (error) console.error(`rust-mordant: ${error.message}`);
  return status ?? 1;
}

function must(status: number) {
  if (status !== 0) process.exit(status);
}

function mordant(targets: string[], extra: string[], env: Record<string, string> = {}): number {
  const args = ["mordant", "--workspace", ...targets.flatMap(t => ["--target", t]), ...extra];
  return run(join(bin, "cargo-mordant"), args, { MORDANT_RUSTFLAGS: RUSTFLAGS, ...env });
}

/** The pinned z3. pip picks the wheel for this machine, and only the program in it is used. */
function z3Env(): Record<string, string> {
  if (process.env.MORDANT_Z3) return {};
  const pin = join(source, "z3.txt");
  const isWindows = process.platform === "win32";
  const name = isWindows ? "z3.exe" : "z3";
  const program = join(source, "target", `${Bun.hash(readFileSync(pin)).toString(16)}-${name}`);
  if (!existsSync(program)) {
    mkdirSync(dirname(program), { recursive: true });
    const wheel = mkdtempSync(`${program}-`);
    const pip = ["-m", "pip", "install", "--quiet", "--require-hashes", "--no-deps", "--only-binary=:all:"];
    // A pip.conf that asks for a virtualenv or for --user refuses --target.
    const env = { PIP_REQUIRE_VIRTUALENV: "0", PIP_USER: "0" };
    const status = run(isWindows ? "python" : "python3", [...pip, "--target", wheel, "-r", pin], env);
    if (status === 0 && !existsSync(program)) renameSync(join(wheel, "bin", name), program);
    rmSync(wheel, { recursive: true, force: true });
    if (status !== 0) {
      console.warn("rust-mordant: pip did not install tools/mordant/z3.txt. Put that z3 in PATH or in MORDANT_Z3.");
      return {};
    }
  }
  return { MORDANT_Z3: program };
}

/** A proof is about the build that ships. Its flags do not depend on where the tools and sysroots are. */
function releaseBuild(platform: (typeof PLATFORMS)[number]) {
  const tools = "cc cxx hostCc hostCxx ar ld ld64Lld strip llvmStrip dsymutil clangResourceDir".split(" ");
  const toolchain = Object.fromEntries(tools.map(tool => [tool, tool])) as unknown as Toolchain;
  const sysroots = { linuxSysroot: "/none", winsysroot: "/none" };
  const cfg = resolveConfig({ ...platform, ...sysroots, buildType: "Release", ci: true }, toolchain);
  return cargoBuildInvocation(cfg);
}

const args = process.argv.slice(2);
const isTest = args.includes("--test");
const isProve = args.includes("--prove");

// Idempotent, and a fraction of a second once they are there.
const components = ["rustc-dev", "llvm-tools-preview"];
if (isTest || isProve) components.push("rust-src");
if (isTest) components.push("rustfmt", "clippy");
if (spawnSync("rustup", ["run", toolchain, "rustc", "-V"]).status !== 0) {
  must(run("rustup", ["toolchain", "install", toolchain, "--profile", "minimal"]));
}
must(run("rustup", ["component", "add", ...components]));
// A proof reads the standard library, so it checks a copy of its own from rust-src.
if (!isProve) must(run("rustup", ["target", "add", ...TARGETS]));

// Named, so that a `build.target` in a cargo config moves neither the platform nor the directory of the binaries.
const host = spawnSync("rustup", ["run", toolchain, "rustc", "--print", "host-tuple"], {
  encoding: "utf8",
}).stdout.trim();

if (isTest) {
  // Outside the repository: the tests write workspaces under the target directory, and
  // mordant looks for a baseline upward from there, where it would find this repository's.
  const env = { CARGO_TARGET_DIR: join(homedir(), ".cache/bun-mordant-test"), CARGO_BUILD_TARGET: host };
  must(run("cargo", ["fmt", "--all", "--check"], env, source));
  must(run("cargo", ["test", "--workspace", "--locked"], { ...env, ...z3Env() }, source));
  must(run("cargo", ["clippy", "--workspace", "--locked", "--all-targets", "--", "-D", "warnings"], env, source));
  const itself = join(env.CARGO_TARGET_DIR, host, "debug/cargo-mordant");
  process.exit(
    run(itself, ["mordant", "--workspace", "--all-targets"], { ...env, MORDANT_RUSTFLAGS: "-D warnings" }, source),
  );
}

// CI caches the two binaries and names their directory.
const bin = resolve(repo, process.env.MORDANT_BIN_DIR ?? join(source, "target", host, "release"));
if (process.env.MORDANT_BIN_DIR === undefined) {
  must(run("cargo", ["build", "--release", "--locked", "--target-dir", "target", "--target", host], {}, source));
}
if (args.includes("--build")) process.exit(0);

if (isProve) {
  const [given, named]: string[][] = [[], []];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--target") named.push(args[++i]);
    else if (args[i].startsWith("--target=")) named.push(args[i].slice("--target=".length));
    else if (args[i] !== "--prove") given.push(args[i]);
  }
  const jobs = Number(process.env.PROVE_JOBS ?? TARGETS.length);
  if (named.some(target => !TARGETS.includes(target)) || jobs !== TARGETS.length) {
    console.error(`rust-mordant: the targets are ${TARGETS.join(", ")}`);
    process.exit(1);
  }
  // The generated sources of a debug build name modules that a release build leaves out.
  const build = ["scripts/build.ts", "--profile=release", "--build-dir=build/prove", "--target=codegen"];
  build.push("--target=clone-lolhtml", "--target=clone-rust-argon2");
  // With the real revision, each commit would check the whole workspace again.
  const fixed = { BUN_WEBKIT_GENERATORS_ONLY: "1", GIT_SHA: "0".repeat(40) };
  // In the cache that checkouts share, the generators would replace the whole WebKit of release builds.
  must(run(process.execPath, [...build, "--cache-dir=build/prove/cache"], fixed));
  const env = { ...z3Env(), BUN_CODEGEN_DIR: join(repo, "build/prove/codegen") };
  const statuses = PLATFORMS.map((platform, i) => {
    if (named.length > 0 && !named.includes(TARGETS[i])) return 0;
    const { args, rustflags } = releaseBuild(platform);
    const std = args.filter(arg => arg.startsWith("-Zbuild-std"));
    const words = ["mordant", "prove", "--target", TARGETS[i], ...std, ...given];
    return run(join(bin, "cargo-mordant"), words, { ...env, CARGO_ENCODED_RUSTFLAGS: rustflags.join("\x1f") });
  });
  process.exit(Math.max(...statuses));
}

if (!args.includes("--baseline")) {
  const harmless =
    /^([^-]|-[qvj]|--(fix|lower-baseline|deny-stale-baseline|color|message-format|quiet|verbose|jobs|locked|offline)(=|$))/;
  const given = args.filter(arg => arg !== "--keep-going");
  const other = given.find(arg => !harmless.test(arg));
  if (other !== undefined && args.includes("--lower-baseline")) {
    console.error(`rust-mordant: with ${other} the run does not build what the baseline covers`);
    process.exit(1);
  }
  process.exit(mordant(TARGETS, ["--keep-going", ...(other === undefined ? ["--deny-stale-baseline"] : []), ...given]));
}

// Write mode replaces a crate's section from every rustc process, and a run
// over several targets has one process per crate per target: the last one to
// finish wins, and an entry only another target has is lost. So each target
// writes a baseline of its own, and a count is the largest any target
// recorded, which is what every process of a later run is held to. The workspace
// lints are the other way round: only a run over all the targets sees everything,
// and `cargo mordant` writes their entries itself, once, after the build.
const listed = spawnSync(join(bin, "cargo-mordant"), ["--list-workspace-lints"], { encoding: "utf8" });
if (listed.status !== 0) {
  console.error(`rust-mordant: --list-workspace-lints failed: ${listed.error?.message ?? listed.stderr}`);
  process.exit(1);
}
const isOfWorkspace = (key: string) => listed.stdout.split("\n").includes(key.split(":")[0]);
type Doc = Record<string, Record<string, number>>;
const config = readFileSync(join(repo, "mordant.toml"), "utf8");
const scratch = "target/mordant/baseline";
rmSync(join(repo, scratch), { recursive: true, force: true });
mkdirSync(join(repo, scratch), { recursive: true });

function write(name: string, targets: string[]): Doc {
  const file = `${scratch}/${name}.toml`;
  const toml = config.replace(/^baseline = .*$/m, `baseline = ${JSON.stringify(file)}`);
  if (toml === config) {
    console.error("rust-mordant: mordant.toml names no baseline");
    process.exit(1);
  }
  if (mordant(targets, [], { MORDANT_TOML: toml, MORDANT_BASELINE_WRITE: "1" }) !== 0) process.exit(1);
  // No file: nothing to record for these targets.
  return existsSync(join(repo, file)) ? (Bun.TOML.parse(readFileSync(join(repo, file), "utf8")) as Doc) : {};
}

const merged: Doc = {};
const record = (section: string, key: string, count: number) => {
  (merged[section] ??= {})[key] = Math.max(merged[section][key] ?? 0, count);
};
for (const target of TARGETS) {
  for (const [section, entries] of Object.entries(write(target, [target]))) {
    for (const [key, count] of Object.entries(entries)) {
      if (!isOfWorkspace(key)) record(section, key, count);
    }
  }
}
for (const [section, entries] of Object.entries(write("all", TARGETS))) {
  for (const [key, count] of Object.entries(entries)) {
    if (isOfWorkspace(key)) record(section, key, count);
  }
}

// As mordant writes it: a file for each key, with sections and keys in byte order.
const parts: Record<string, Doc> = {};
for (const section of Object.keys(merged).sort()) {
  for (const key of Object.keys(merged[section]).sort()) {
    const colon = key.indexOf(":");
    const part = join(key.slice(0, colon), `${key.slice(colon + 1).replace(/[/\\:]/g, ".")}.toml`);
    ((parts[part] ??= {})[section] ??= {})[key] = merged[section][key];
  }
}
const baseline = join(repo, "mordant-baseline");
mkdirSync(baseline, { recursive: true });
writeFileSync(join(baseline, ".keep"), "");
for (const entry of readdirSync(baseline, { withFileTypes: true })) {
  if (entry.isDirectory()) rmSync(join(baseline, entry.name), { recursive: true });
}
for (const [part, doc] of Object.entries(parts)) {
  const tables = Object.entries(doc).map(([section, entries]) => {
    // A binary's section is `crate (bin name)`, which is not a bare key.
    const header = /^[A-Za-z0-9_-]+$/.test(section) ? section : JSON.stringify(section);
    const lines = Object.entries(entries).map(([key, count]) => `${JSON.stringify(key)} = ${count}\n`);
    return `[${header}]\n${lines.join("")}`;
  });
  mkdirSync(dirname(join(baseline, part)), { recursive: true });
  writeFileSync(join(baseline, part), tables.join("\n"));
}
console.log(`\x1b[36m[mordant]\x1b[0m wrote mordant-baseline (${Object.keys(parts).length} files)`);
