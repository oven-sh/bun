/**
 * Rust build step — every crate an edge.
 *
 * The Rust port lives in the workspace rooted at the repo's `Cargo.toml`; the root of the crate graph is
 * `src/executable` (`bun_executable`), an empty library that depends on the crates the link takes and nothing else
 * depends on. `main` is in `bun_runtime`, exported `#[no_mangle] extern "C"`.
 * Every crate's rlib, std's included, is an input of bun's own link, beside the C/C++ objects: no crate is a
 * final Rust artifact, and nothing copies the crate graph into one archive.
 *
 * cargo plans, we execute: `rust/plan.ts` asks cargo for the unit graph it would build for
 * exactly the arguments computed here (`cargoBuildInvocation`: profile, target, `-Zbuild-std`, the
 * profile overrides) and `rust/emit.ts` turns each unit into one rustc edge, `rust/units.ts` holding
 * cargo's rules for the command line. The rustc invocations are then scheduled together with the
 * C++ ones instead of handing all of Rust to one opaque `cargo build` job, and what every crate is
 * compiled with is in `rust-target/units/*.json` to read. Dependents start on a crate's `.rmeta`, as under cargo.
 *
 * The plan is itself a build edge (`rust-target/plan.json`, rerun when `Cargo.lock`, a manifest or the
 * toolchain changes) that the graph follows from: the first configure of a fresh tree emits only
 * that edge, and once it has run the graph is made again, per crate.
 *
 * A Windows target has a second graph of the same kind, `rust-target/shim/`: the `.bin/` launcher
 * (`src/install/windows-shim`), planned with its own profile, flags and `-Zbuild-std`, whose root is a
 * `bin`. Its executable lands in the codegen directory, where `bun_install` embeds it from.
 *
 * ## How Rust reaches the link
 *
 * Like the C/C++ objects: every crate's rlib has a name known at configure and is an input of the link edge
 * (`rust/units.ts` `linkedRlibs`), between the C++ objects and the dependency archives. An rlib is an archive, so
 * a member is linked when something needs a symbol it defines: crt1.o's undefined `main` plus the C++ side's
 * hundreds of `extern "C"` `Bun__*`/`Zig*` references pull every reachable member, and the release link's
 * `--gc-sections` still DCEs per-function. A member is one codegen unit's object, as it was inside the single
 * archive rustc used to make of all of them, so what gets pulled is unchanged.
 */

import { existsSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import type { Abi, Arch, Config, OS } from "./config.ts";
import { assert } from "./error.ts";
import { computeCpuTargetFlags, rustLtoInLink, usesBranchProtection, usesIcuOfLinuxSystem } from "./flags.ts";
import type { Graph } from "./graph.ts";
import { envify } from "./rust/cargo-env.ts";
import { emitGeneratedInputsCheck, emitRustPlan, emitRustUnits, registerRustUnitRules } from "./rust/emit.ts";
import { type PlanInput, planEnv, readPlan } from "./rust/plan.ts";
import { asanRustflag, buildRustGraph, linkedRlibs } from "./rust/units.ts";

// ───────────────────────────────────────────────────────────────────────────
// Target / profile mapping
// ───────────────────────────────────────────────────────────────────────────

/**
 * Rust target triple. Arch is `x86_64`/`aarch64`, not `x64`/`arm64`.
 *
 * Passed explicitly via `--target` for two reasons:
 *   - `-Z sanitizer=address` requires it (rustc refuses on the implicit
 *     host triple)
 *   - Cross-compiles (Android/FreeBSD) need it anyway
 */
export function rustTarget(cfg: Config): string {
  return rustTriple(cfg.os, cfg.arch, cfg.abi);
}

/** `rustTarget()` on the bare target platform; `abi` is linux-only. */
export function rustTriple(os: OS, arch: Arch, abi: Abi | undefined): string {
  const rustArch = arch === "x64" ? "x86_64" : "aarch64";
  if (os === "darwin") return `${rustArch}-apple-darwin`;
  if (os === "windows") return `${rustArch}-pc-windows-msvc`;
  if (os === "freebsd") return `${rustArch}-unknown-freebsd`;
  // linux
  assert(abi !== undefined, "linux build missing abi");
  if (abi === "android") return `${rustArch}-linux-android`;
  if (abi === "musl") return `${rustArch}-unknown-linux-musl`;
  return `${rustArch}-unknown-linux-gnu`;
}

/**
 * Cargo profile name. `cfg.asan` does NOT change the profile (it changes rustflags); a debug-asan build still
 * uses `dev`. RelWithDebInfo / MinSizeRel collapse to `release` — cargo's stock release already keeps debuginfo
 * (`debug = 1` is the workspace default), and we don't ship a `MinSizeRel` Rust path yet.
 */
function cargoProfile(cfg: Config): string {
  return cfg.buildType === "Debug" ? "dev" : "release";
}

/**
 * All target triples CI builds (`buildPlatforms` in .buildkite/ci.ts, one
 * triple per os/arch/abi; test/internal/source-lints/build-rust.test.ts keeps
 * the two in sync). Drives `rust:check-all` and the generated
 * `.cargo/config.toml` (cargo-config.ts). `rust-toolchain.toml`'s `targets`
 * is this list.
 */
export const allRustTargets = [
  "x86_64-unknown-linux-gnu",
  "aarch64-unknown-linux-gnu",
  "x86_64-unknown-linux-musl",
  "aarch64-unknown-linux-musl",
  "x86_64-linux-android",
  "aarch64-linux-android",
  "x86_64-apple-darwin",
  "aarch64-apple-darwin",
  "x86_64-pc-windows-msvc",
  "aarch64-pc-windows-msvc",
  "x86_64-unknown-freebsd",
  "aarch64-unknown-freebsd",
] as const;

/**
 * Build std/core/alloc from source instead of linking the rustup prebuilt.
 * The workspace is `panic = "abort"` (see Cargo.toml). `proc_macro` is
 * needed because `cargo build --target` still resolves proc-macro crates for
 * the host through the same `-Zbuild-std` flag set. Requires the `rust-src`
 * component, which `rust-toolchain.toml` requests and CI images preinstall
 * (the `rust` tool of ci-images/spec.ts).
 */
export const cargoBuildStdArg = "-Zbuild-std=core,alloc,std,proc_macro,panic_abort";

/**
 * The C++ side's `cpuTargetFlags` (flags.ts) spelled as rustflags, derived
 * from that table so the two halves of the binary can't drift apart. They
 * have to agree: the Rust half runs on whatever CPU the C++ baseline admits,
 * and under LTO (`cfg.lto`, which is cross-language: rustc's bitcode joins the C++ link) LLVM only inlines a call
 * when the callee's CPU feature set is a subset of the caller's (a CPU's own
 * tuning features and the tune CPU count too), so a mismatch turns off
 * inlining across the Rust/C++ boundary in both directions.
 *
 *   -mcpu=X   → -Ctarget-cpu=X   (both take LLVM CPU names)
 *   -mtune=X  → -Ztune-cpu=X     (nightly-only, like the other -Z flags here)
 *   -march=X  → x64:   -Ctarget-cpu=X, since x86 -march values are CPU names
 *               arm64: -Ctarget-cpu=generic -Ctarget-feature=+ext,...
 *
 * The arm64 `-march` value is an architecture level plus extensions
 * (`armv8-a+crc`), which clang itself lowers to LLVM's `generic` aarch64 CPU
 * plus the extensions as features (`clang -### ...` shows `-target-cpu
 * generic`); rustc's target features use the same names. This used to name a
 * real CPU instead (cortex-a72), which also assumed aes, sha2 and pmuv3
 * (`rustc --print cfg`), none of which the C++ side does.
 *
 * clang-cl (windows) spells the same flags `/clang:-march=...`. For apple-m1,
 * that is not enough: see `ccidx` in flags.ts.
 */
function rustCpuTargetFlags(cfg: Config): string[] {
  const rustflags: string[] = [];
  for (const clangFlag of computeCpuTargetFlags(cfg)) {
    const parsed = /^(?:\/clang:)?-m(cpu|tune|arch)=(.+)$/.exec(clangFlag);
    assert(parsed !== null, `rustCpuTargetFlags() can't translate cpuTargetFlags entry '${clangFlag}'`);
    const kind = parsed[1]!;
    const value = parsed[2]!;
    if (kind === "tune") {
      rustflags.push(`-Ztune-cpu=${value}`);
    } else if (kind === "cpu" || cfg.x64) {
      rustflags.push(`-Ctarget-cpu=${value}`);
    } else {
      const [level, ...extensions] = value.split("+");
      assert(level === "armv8-a", `rustCpuTargetFlags() only knows how to spell -march=armv8-a, not -march=${value}`);
      rustflags.push("-Ctarget-cpu=generic");
      if (extensions.length > 0) rustflags.push(`-Ctarget-feature=${extensions.map(ext => `+${ext}`).join(",")}`);
    }
  }
  // clang turns this on by itself for the target and rustc does not, so LTO would inline no C++ into Rust.
  if (cfg.abi === "android" && cfg.arm64) rustflags.push("-Zllvm-target-feature=+fix-cortex-a53-835769");
  return rustflags;
}

/**
 * The Windows .bin/ shim PE as `bun_install` embeds it:
 * `include_bytes!(concat!(env!("BUN_CODEGEN_DIR"), "/bun-shim-impl.exe"))`, beside the other generated files the
 * crates include. It is the shim graph's `bin` under its target's name (run.ts copies it there, as cargo would).
 */
export function windowsShimPath(cfg: Config): string {
  return resolve(cfg.codegenDir, "bun-shim-impl.exe");
}

// ───────────────────────────────────────────────────────────────────────────
// Paths
// ───────────────────────────────────────────────────────────────────────────

/**
 * `<buildDir>/rust-target`: everything Rust. Each planned graph has a directory of its own there — its plan, unit
 * manifests and artifacts; bun_executable's is that directory itself, the Windows shim's is `rust-target/shim`. It is
 * also the `--target-dir` the planner gives cargo, which writes nothing there, and cargo's own layout
 * (`<triple>/<profile>/…`) does not meet the units' (`<triple>/deps`, `host/`, `units/`).
 */
function rustTargetDir(cfg: Config): string {
  return resolve(cfg.buildDir, "rust-target");
}

function shimGraphDir(cfg: Config): string {
  return resolve(rustTargetDir(cfg), "shim");
}

// ───────────────────────────────────────────────────────────────────────────
// Rules
// ───────────────────────────────────────────────────────────────────────────

export function registerRustRules(n: Graph, cfg: Config): void {
  if (cfg.cargo === undefined) return; // emitRust() asserts with a hint
  registerRustUnitRules(n, cfg);
}

// ───────────────────────────────────────────────────────────────────────────
// Rust build emission
// ───────────────────────────────────────────────────────────────────────────

/**
 * Inputs to the Rust step. Assembled by the caller from emitted codegen
 * outputs + globbed sources.
 */
export interface RustBuildInputs {
  /**
   * Generated files the workspace crates `include!` / `include_bytes!` or need to exist. Order-only for the edges
   * of the crates that read them (`generatedFilesReadBy`): they must exist before such a crate compiles, and from
   * then on rustc's dep-info names exactly the files each crate read, so a changed one rebuilds just its includers.
   */
  codegenOrderOnly: string[];
  /**
   * All `*.rs` source files + workspace `Cargo.toml`/`Cargo.lock` (globbed at configure time). The manifests
   * and lockfile are inputs of the plan edges (they are what changes the crate graph); the `.rs` files are
   * not inputs of anything here: per-crate rustc edges track their sources through dep-info.
   */
  rustSources: string[];
  /** Checks of the Windows shim's executable (bun.ts): validations of the edge that links it. Empty off Windows. */
  shimValidations: string[];
  /**
   * Fetch stamps for vendored Rust crates the workspace consumes as path dependencies (lol-html, rust-argon2).
   * Inputs of the plan edge — cargo cannot load the workspace before their manifests exist, and a commit bump
   * re-plans. The crates wait for the plan.
   */
  vendorStamps: string[];
}

/**
 * The packages that read generated files, with what each reads: paths in the codegen directory, or in the repository
 * when they start with `src/`, where a trailing `/` names a directory. A package's crates wait for those files alone,
 * and every other crate for none.
 */
const generatedBuiltinTables = ["aot_builtin_ids.rs", "aot_builtin_syntax.rs", "aot_builtin_table.rs"];

const generatedFilesReadBy: Record<string, string[] | "all"> = {
  bun_aot: [...generatedBuiltinTables, "aot_schema.rs", "compressed/src/aot/"],
  bun_aot_builtins: [...generatedBuiltinTables, "aot_schema_builtins.rs"],
  bun_aot_interface: ["aot_schema_interface.rs"],
  bun_ast: ["runtime.out.js"],
  bun_bundler: ["bake.server.js", "compressed/codegen/bake.client.js.zst"],
  bun_core: ["build_options.rs"],
  bun_css_jsc: ["generated_bindgen_bun_css_jsc.rs"],
  bun_http_jsc: ["generated_bindgen_bun_http_jsc.rs"],
  bun_install: ["bun-shim-impl.exe"],
  bun_install_jsc: ["generated_bindgen_bun_install_jsc.rs"],
  bun_js_parser: ["src/js_parser/defines_table.generated.rs"],
  bun_js_parser_jsc: ["generated_bindgen_bun_js_parser_jsc.rs"],
  bun_jsc: [
    "ErrorCode.generated.rs",
    "cpp.rs",
    "generated_bindgen_bun_jsc.rs",
    "generated_builtin_module_key_index.rs",
    "generated_resolved_source_tag.rs",
  ],
  bun_lint: ["compressed/lint/", "compressed/src/lint/"],
  bun_lint_driver: ["compressed/lint/", "compressed/codegen/lint-rule-pages.txt.zst"],
  bun_lint_plugins: ["compressed/src/lint/"],
  bun_parsers: ["json_byte_class.rs", "xml_byte_class.rs"],
  bun_patch_jsc: ["generated_bindgen_bun_patch_jsc.rs"],
  bun_removable_features: ["removable_features.rs"],
  bun_resolver: ["node-fallbacks/"],
  bun_runtime: "all",
  bun_sema: ["compressed/src/sema/"],
  bun_semver_jsc: ["generated_bindgen_bun_semver_jsc.rs"],
  bun_sourcemap_jsc: ["generated_bindgen_bun_sourcemap_jsc.rs"],
  bun_sql_jsc: ["generated_bindgen_bun_sql_jsc.rs"],
  bun_sys_jsc: ["generated_bindgen_bun_sys_jsc.rs"],
};

function generatedFilesOf(packageName: string): string[] | "all" {
  return generatedFilesReadBy[packageName] ?? [];
}

/** The `cargo build` invocation the Rust step plans with (`cargo build <args> --unit-graph`), and what it implies for every unit. */
export interface CargoInvocation {
  /** `cargo build <args>` — everything after `build`. */
  args: string[];
  /** The environment `cargo build` runs under (planning): `unitEnv` plus what configures cargo itself — profile overrides, `CARGO_ENCODED_RUSTFLAGS`, the target linker, terminal colour. */
  env: Record<string, string>;
  /** The environment every rustc and build script runs under — what cargo's children inherit from it: toolchain forwarding (CARGO_HOME, RUSTUP_*), CC/CXX/AR for cc-rs, BUN_CODEGEN_DIR, cross-compile SDK variables. */
  unitEnv: Record<string, string>;
  /** The target rustflags (what `CARGO_ENCODED_RUSTFLAGS` joins): appended to a target unit's rustc command (rust/units.ts `unitRustflags`). */
  rustflags: string[];
  /** `-C linker=` for target units (cargo: `CARGO_TARGET_<TRIPLE>_LINKER`). */
  linker: string;
  /** `--target-dir` absolute path (also present in `args`). */
  targetDir: string;
  /** `--target` triple (also present in `args`). */
  triple: string;
}

/**
 * Compute the cargo command line + environment for `cargo build -p bun_executable`.
 * Pure function of `cfg`; does no I/O.
 */
export function cargoBuildInvocation(cfg: Config): CargoInvocation {
  const targetDir = rustTargetDir(cfg);
  const triple = rustTarget(cfg);
  const profile = cargoProfile(cfg);

  // ─── Build args ───
  const args: string[] = [
    "-p",
    "bun_executable",
    "--lib",
    "--target-dir",
    targetDir,
    "--target",
    triple,
    "--profile",
    profile,
    "--locked",
  ];
  // std is compiled from source (cargoBuildStdArg) in every build: the link is bun's own and takes each crate's rlib
  // as the output of an edge (rust/units.ts linkedRlibs), so std's crates have to be units of the graph like the
  // rest; the toolchain's prebuilt std is not. It also gives:
  // release: prebuilt std is native code built for generic x86-64 with no
  //          `.llvm_addrsig`. Rebuilding with our RUSTFLAGS gets it
  //          `-Ctarget-cpu=` (AVX2/BMI in core::str / hashbrown), and under
  //          `cfg.lto` it becomes bitcode that joins the cross-language LTO
  //          unit + safe ICF instead of being an opaque blob in the link.
  // asan:    prebuilt std is uninstrumented; rebuilding applies
  //          `-Zsanitizer=address` so OOB/UAF inside Vec/String/HashMap are
  //          visible instead of stopping at the std boundary.
  args.push(cargoBuildStdArg);
  if (cfg.release && !cfg.asan) {
    // Cargo's default build-std feature set is `panic-unwind,backtrace,default`.
    // `backtrace` links std's symbolizer (gimli, addr2line, miniz_oxide,
    // rustc-demangle, ~200 KB on linux-x64) for `std::backtrace` and the
    // default panic hook; bun installs its own panic hook and symbolizes
    // crash traces out of process, so nothing reads it.
    args.push("-Zbuild-std-features=panic-unwind,default");
  }
  if (cfg.release) {
    // bun_aot is at opt-level z (Cargo.toml), whose inline threshold of 5 leaves one-line accessors as calls.
    args.push(
      "-Zprofile-rustflags",
      "--config",
      `profile.release.package.bun_aot.rustflags=["-Cllvm-args=-inline-threshold=25"]`,
    );
  }

  // ─── rustflags ───
  // CARGO_ENCODED_RUSTFLAGS: U+001F-separated so multi-arg flags survive.
  const rustflags: string[] = [];
  // Match the C/C++ side's `-fno-pic` / `-Wl,-no-pie` (flags.ts:929,1001) on
  // the targets where bun links as a position-dependent ET_EXEC. With the
  // default `pic`, every Rust `&'static [T]` / `&'static str` / vtable is a
  // GOT-relative reference and the constant ends up in `.data.rel.ro` (RW
  // segment, eagerly faulted) instead of `.rodata`; the Rust crates alone
  // contributes ~561 KiB of `.data.rel.ro` that the Zig binary placed in
  // shareable read-only pages. `static` lets rustc emit absolute references
  // and the constants land in `.rodata`. This is a *target* RUSTFLAG: with
  // `--target` set, cargo does NOT apply it to host artifacts (proc-macro
  // dylibs / build scripts), so those still build PIC. Darwin (Mach-O is
  // always PIC), Android (bionic loader requires PIE — flags.ts:934), and
  // Windows (COFF has its own model) are excluded.
  if ((cfg.linux && cfg.abi !== "android") || cfg.freebsd) {
    rustflags.push(
      ...(cfg.hardened ? ["-Crelocation-model=pie", "-Zplt=yes", "--cfg=bun_hardened"] : ["-Crelocation-model=static"]),
    );
    if (cfg.hardened && !cfg.requireMdwe) rustflags.push("--cfg=bun_starts_without_mdwe");
    if (cfg.lockEnvironment) rustflags.push("--cfg=bun_locked_environment");
    if (!cfg.executeOnlyStart) rustflags.push("--cfg=bun_refuses_execute_only_start");
  }
  // The C++ side's `/GA`: thread locals are the executable's, so an access need not load `_tls_index`.
  if (cfg.windows) rustflags.push("-Ztls-model=local-exec");
  // Keep frame pointers — matches the C++ side's `-fno-omit-frame-pointer`
  // (flags.ts:293-301). Needed so profilers and crash backtraces can walk Rust frames.
  rustflags.push("-Cforce-frame-pointers=yes");
  // The one of `hardeningFlags` (flags.ts) rustc has and does not already do:
  // its stack probes are inline on this target with or without this.
  if (cfg.hardened) rustflags.push("-Zstack-protector=strong");
  if (usesBranchProtection(cfg)) rustflags.push("-Zbranch-protection=pac-ret,bti");
  if (cfg.hardened) rustflags.push("-Coverflow-checks=on");
  if (cfg.hardened) rustflags.push("-Zub-checks=yes");
  // Parallel frontend: rustc's default is single-threaded for parse / macro
  // expansion / typeck / borrowck, so the critical-path crate (`bun_runtime`)
  // sits on one core while the rest idle. With this, independent compiler
  // queries run on a rayon pool and the long pole roughly halves. These are
  // threads inside one rustc process; the process counts as one job,
  // as a multi-threaded link does.
  //
  // Why 8, not nproc: returns flatten past ~8 (the query DAG has its own
  // serial spine — macro expansion in particular), and `-Zthreads=0` (= nproc)
  // measured marginally *worse* on a 32-core box from sharded-lock contention.
  // 8 is also the upstream proposal for the eventual default
  // (rust-lang/compiler-team#681).
  //
  // Local-only: CI/release builds want byte-identical output across runs, and
  // the parallel frontend can reorder diagnostics (and is still nightly
  // `-Z`-gated). The shipped binaries stay on the serial path.
  if (!cfg.ci) {
    rustflags.push("-Zthreads=8");
  }
  // rustc does not emit `.llvm_addrsig` by default on *any* target (verified
  // empirically — Linux-gnu, musl, darwin, msvc all missing it). lld's
  // `--icf=safe` (flags.ts:960) and lld-link's `/OPT:SAFEICF` (flags.ts:778)
  // need the table to know which functions are safe to fold; without it every
  // Rust monomorphization is treated as address-taken and *none* fold
  // (#53159: 33,162 extra `.pdata` entries vs Zig main on Windows, all from
  // Rust functions). C++ already emits it via `-faddrsig` (flags.ts:350).
  // `-Cllvm-args=-addrsig` sets the same LLVM module flag clang's `-faddrsig`
  // does. Harmless on Apple ld64 (ignores the section).
  rustflags.push("-Cllvm-args=-addrsig");
  // Reuse an upstream crate's monomorphization instead of re-instantiating
  // it locally. rustc defaults this on only at opt-level 0/1/s/z: at O2/O3 a
  // shared generic is an out-of-line upstream symbol the caller can't
  // inline. Cross-language ThinLTO re-imports and inlines any callee under
  // the import threshold at link time, so here it only dedups the large
  // bodies nobody inlines. Nightly-only; the pinned toolchain is nightly.
  // Not under ASAN: routing Box/Vec allocs through the shared alloc-crate
  // instantiation moves their frames and LSAN's conservative reachability
  // loses some at-exit allocations it previously found (bun-info, bun-audit,
  // issue 30205), turning benign at-exit state into reported leaks.
  if (!cfg.asan) rustflags.push("-Zshare-generics=y");
  // The release profile has crates at opt-level s and z.
  else if (cfg.release) rustflags.push("-Zshare-generics=n");
  rustflags.push(...rustCpuTargetFlags(cfg));
  // `bun_core::build_options::ENABLE_ASAN = cfg!(bun_asan)` — must agree with
  // the C++ `ASAN_ENABLED` macro so Global::exit() picks the same libc exit
  // path (`exit` vs `quick_exit`) that c-bindings.cpp registered Bun__onExit on.
  rustflags.push("--check-cfg=cfg(bun_asan)");
  if (cfg.asan) {
    // Match the C/C++ side's instrumentation so cross-language stack traces
    // and shadow-memory bookkeeping agree. Nightly-only flag; the pinned
    // toolchain in `rust-toolchain.toml` is nightly.
    rustflags.push(asanRustflag);
    // The C/C++ side's `-fsanitize-address-use-after-return=never` (flags.ts).
    // rustc builds the ASAN pass in `runtime` mode and has no flag to change
    // that; the pass's own LLVM option overrides the mode.
    rustflags.push("-Cllvm-args=-asan-use-after-return=never");
    rustflags.push("--cfg=bun_asan");
  }
  // `bun_debug`: the cargo profile is `dev` (a Debug-buildtype build).
  // `bun_core::env::IS_DEBUG` and `build_options::ENABLE_LOGS` key on this
  // instead of `cfg!(debug_assertions)` so that release-asan /
  // release-assertions (which enable `debug-assertions` below for
  // `debug_assert!()` coverage) don't also flip on Debug-only conveniences:
  // `DUMP_SOURCE` (per-module writes to /tmp/bun-debug-src/), `debug_warn!`
  // stderr noise, the `bun-debug` self-name for `npm run` rewrites,
  // experimental feature-flag defaults. Mirrors Zig's
  // `builtin.mode == .Debug`, which the Rust port had proxied via
  // `debug_assertions` only because the two were coextensive until now.
  rustflags.push("--check-cfg=cfg(bun_debug)");
  rustflags.push("--check-cfg=cfg(bun_hardened_malloc)");
  if (cfg.hardenedMalloc) rustflags.push("--cfg=bun_hardened_malloc");
  rustflags.push("--check-cfg=cfg(bun_hardened)");
  rustflags.push("--check-cfg=cfg(bun_bti)");
  if (usesBranchProtection(cfg)) rustflags.push("--cfg=bun_bti");
  rustflags.push("--check-cfg=cfg(bun_starts_without_mdwe)");
  rustflags.push("--check-cfg=cfg(bun_locked_environment)");
  rustflags.push("--check-cfg=cfg(bun_refuses_execute_only_start)");
  if (cfg.debug) {
    rustflags.push("--cfg=bun_debug");
  }
  // `bun_codegen_embed`: embed codegen-output `.js` (`include_bytes!`) instead
  // of reading them from `BUN_CODEGEN_DIR` at runtime. Mirrors Zig
  // `BunBuildOptions.shouldEmbedCode() = optimize != .Debug or codegen_embed`.
  // Debug builds skip it for faster iteration (and the dir always exists
  // locally); anything else needs it for the binary to be portable across
  // machines — without it `bun_runtime::bake`/`bun_resolver::node_fallbacks`
  // panic with `Failed to load '<build-machine-path>/codegen/...'` when a CI
  // test runner runs an artifact built on a different agent.
  rustflags.push("--check-cfg=cfg(bun_codegen_embed)");
  if (!cfg.debug) {
    rustflags.push("--cfg=bun_codegen_embed");
  }
  // `socket_fault_injection`: usockets bsd_* fault-injection hooks compiled
  // in (LIBUS_SOCKET_FAULT_INJECTION=1 on the C side). The Rust FFI for
  // us_fault_set/us_fault_clear_all and the JS control surface gate on this
  // so the C symbol and the Rust extern are either both present or both
  // absent regardless of profile.
  rustflags.push("--check-cfg=cfg(socket_fault_injection)");
  if (cfg.socketFaultInjection) {
    rustflags.push("--cfg=socket_fault_injection");
  }
  // `bun_disallow_code_generation_from_strings`: `bun_core::code_generation_from_strings()` is the
  // constant `Strict` (BUN_DISALLOW_CODE_GENERATION_FROM_STRINGS=1 on the C++ side, which then
  // does not import the Rust symbol).
  // `bun_fuzzilli`: the loop that compiles the programs Fuzzilli sends, and what only that loop uses.
  rustflags.push("--check-cfg=cfg(bun_fuzzilli)");
  if (cfg.fuzzilli) {
    rustflags.push("--cfg=bun_fuzzilli");
  }
  rustflags.push("--check-cfg=cfg(bun_disallow_code_generation_from_strings)");
  if (!cfg.codeGenerationFromStrings) {
    rustflags.push("--cfg=bun_disallow_code_generation_from_strings");
  }
  // `bun_system_icu`: `bun_icu` is empty.
  rustflags.push("--check-cfg=cfg(bun_system_icu)");
  if (usesIcuOfLinuxSystem(cfg)) {
    rustflags.push("--cfg=bun_system_icu");
  }
  // Drop `#[track_caller]` source-location capture in release. Every
  // `Option::unwrap`/`slice[i]`/`RefCell::borrow` etc. otherwise emits a
  // `&'static core::panic::Location` (file/line/col) plus the file-path string
  // and a per-call-site `lea` to load it — ~320 KB across the crate graph
  // (measured macOS arm64). Release ships `panic = "abort"` and the crash
  // handler captures a frame-pointer backtrace that bun.report symbolizes to
  // file:line server-side, so the panic call site is recoverable from the trace
  // without embedding the location in the binary — same as the Zig build, which
  // had ~0 embedded source paths. Kept off for debug and `release-assertions`
  // where panic messages are read locally. Nightly-only; the pinned toolchain
  // is nightly.
  if (cfg.release && !cfg.assertions) {
    rustflags.push("-Zlocation-detail=none");
  }
  // Path remapping (CI reproducibility) — rustc equivalent of the C/C++
  // `-ffile-prefix-map` entries in flags.ts. Without this, `file!()` /
  // panic locations and the DWARF compilation-dir from every workspace
  // crate and vendored Rust dep (lol-html) embed the absolute checkout
  // path into the release binary (`strings bun | grep $PWD` shows them).
  // Gated on `cfg.ci` to match the flags.ts entry.
  if (cfg.ci) {
    rustflags.push(`--remap-path-prefix=${cfg.cwd}=.`);
    rustflags.push(`--remap-path-prefix=${cfg.vendorDir}=vendor`);
  }
  // IR PGO, Rust half — mirrors the C++ `-fprofile-generate`/`-fprofile-use`
  // (flags.ts) so the Rust ~half of bun's `.text` participates too (a port-era
  // `bun` is mostly Rust now; instrumenting only C++ would leave most of the
  // cold-start working set un-ordered). One merged `.profdata` covers both:
  // clang and rustc share LLVM's IR-PGO format, and scripts/build-pgo.ts
  // resolves `llvm-profdata` from the build's own toolchain so the versions
  // line up. Stale/partial coverage is expected (codegen drifts; prebuilt
  // WebKit isn't instrumented) — `-fprofile-use`'s C++ warnings are already
  // silenced in flags.ts; rustc just emits "no profile data" notes and skips
  // those functions, it does not fail. Driven end-to-end by
  // scripts/build-pgo.ts. RUSTFLAGS only reach target crates (with `--target`), so
  // host build scripts / proc-macros stay un-instrumented, which is what we
  // want. Not on Windows (the C++ PGO flags are `c.unix`-gated; keep parity).
  if (!cfg.windows && cfg.pgoGenerate) {
    rustflags.push(`-Cprofile-generate=${cfg.pgoGenerate}`);
  }
  if (!cfg.windows && cfg.pgoUse) {
    // Functions absent from the profile (or whose CFG hash drifted) just don't
    // get PGO applied — rustc emits a stderr warning, not an error, so a
    // stale/partial profile degrades gracefully rather than failing the build.
    rustflags.push(`-Cprofile-use=${cfg.pgoUse}`);
  }
  // Force lld for any target link rustc itself performs. None exists today
  // (`bun_runtime` is a staticlib with no link step; `lol_html` is a plain rlib
  // path dep), so this is defensive — see the Windows note below. The
  // default `cc` driver picks BFD `/usr/bin/ld`, which doesn't match the
  // semantics the C/C++ object set assumes (and, under `-Clinker-plugin-lto`,
  // doesn't understand `-plugin-opt`). This used to live only behind
  // `cfg.lto`, with the non-LTO build relying on `.cargo/config.toml`'s
  // `rustflags`; but `CARGO_ENCODED_RUSTFLAGS` (always set below) *replaces*
  // the config-file `rustflags` rather than merging, so the config entry was
  // dead for any of our builds. Push it unconditionally so the build's
  // behavior doesn't depend on the generated `.cargo/config.toml` at all.
  //
  // Not on Windows: the per-target linker there is `link.exe` / `lld-link.exe`
  // (see `CARGO_TARGET_*_LINKER` below), which take `/X` args, not the GCC/clang
  // `-fuse-ld=`. RUSTFLAGS only reach *target* crates when `--target` is given,
  // and the `bun_runtime` staticlib has no link step, so it's normally dead — but
  // if a target cdylib ever appears it'd fail with "could not open '-fuse-ld=lld'".
  if (!cfg.windows) rustflags.push(`-Clink-arg=-fuse-ld=lld`);
  // Keep the clang driver quiet about link args that don't apply to a given
  // artifact kind: rustc adds `-no-pie` under `-Crelocation-model=static`,
  // which is meaningless when it links a target cdylib, and rustc's
  // `linker_messages` lint then re-surfaces clang's
  // "argument unused during compilation: '-no-pie'" as a warning on every
  // build-rust job. No target cdylib exists today (same story as
  // `-fuse-ld=lld` above), so this too is defensive. Same approach as the
  // WebKit configure (`-Qunused-arguments`); real linker errors still fail
  // the link.
  if (!cfg.windows) rustflags.push(`-Clink-arg=-Qunused-arguments`);
  // And allow the lint itself: CI treats new warnings as failures, and the
  // lint forwards anything any platform's linker prints to stderr - the
  // -Qunused-arguments above only covers the clang-driver case. Real linker
  // errors are unaffected (they fail the link, not the lint).
  rustflags.push(`-Alinker_messages`);
  if (rustLtoInLink(cfg)) {
    // Every release build but ASan's: the crates carry ThinLTO bitcode, not machine code, and bun's link optimises
    // it. Where cross-language LTO is on that is one ThinLTO graph with the C/C++ and JSC, and importing works across
    // the languages; with `--lto=off` it is ThinLTO over the crates alone.
    // Thin, not fat: a pre-merged fat module cannot take part in a thin link's importing, and the backends run in
    // parallel. The release profile's `lto = "off"` is what leaves each crate's bitcode with its summary.
    //
    // The linker has to read rustc's bitcode, which it can because rustc's LLVM and clang's are the same major
    // version (resolveConfig() refuses anything else).
    rustflags.push("-Clinker-plugin-lto");
    rustflags.push("-Cembed-bitcode=yes");
    // EnableSplitLTOUnit consistency: lld errors with "inconsistent LTO Unit
    // splitting" if any bitcode module in the link disagrees with the others.
    // Every LTO platform now links ThinLTO with the C/C++ side passing
    // -fno-split-lto-unit (index-based WPD, no hybrid split), so every C/C++
    // module (ours and the WebKit -lto prebuilts) says 0. rustc's default is
    // also 0, so pass nothing. (`-Clink-arg=-fuse-ld=lld` is pushed
    // unconditionally above — under LTO it doubles as making rustc's bitcode
    // link go through the LTO-aware linker our final link uses, not BFD
    // `/usr/bin/ld`.)
    if (cfg.lto && !cfg.darwin && !cfg.windows) {
      // Rust functions default to carrying the `uwtable(async)` attribute.
      // When the LTO inliner inlines such a callee into one of our C++
      // callers (compiled without unwind tables), the caller inherits the
      // attribute — so cross-language inlining sprays full .eh_frame FDEs
      // across thousands of C++ functions (~+1.8 MB on the linux links;
      // the musl release binary keeps .eh_frame so it pays it in full).
      // We build with panic=abort and always keep frame pointers, and the
      // glibc release binary already ships without .eh_frame entirely, so
      // the tables are pure dead weight here — turn them off for the Rust
      // side of the merged module. (The prebuilt std bitcode keeps its own
      // uwtable attrs; this only stops our crates from spreading them.)
      rustflags.push("-Cforce-unwind-tables=no");
    }
  } else if (cfg.trimmable) {
    rustflags.push("-Zmerge-functions=disabled");
  }

  // ─── Environment ───
  // What every rustc and build script sees (cargo's children inherit cargo's environment).
  const unitEnv: Record<string, string> = {
    // `include!(concat!(env!("BUN_CODEGEN_DIR"), "/generated_*.rs"))` and `include_bytes!` in
    // `bun_js_parser`/`bun_runtime` resolve against this. `bun_core::build_options` is also `include!()`'d from
    // here — its values come from `buildOptionsRs.ts` (written at configure time), not env vars.
    BUN_CODEGEN_DIR: cfg.codegenDir,
    // Toolchain forwarding: build.rs of crates in the dep graph (anything using `cc`) must use the SAME clang/ar
    // `tools.ts` resolved — not whatever is first in PATH. On CI the LLVM toolchain lives at a versioned path
    // (`/opt/llvm-N/`) and the system `cc` may be absent or mismatched. cc-rs honours `CC`/`CXX`/`AR`.
    CC: cfg.cc,
    CXX: cfg.cxx,
    AR: cfg.ar,
  };
  if (cfg.cargoHome !== undefined) unitEnv.CARGO_HOME = cfg.cargoHome;
  if (cfg.rustupHome !== undefined) unitEnv.RUSTUP_HOME = cfg.rustupHome;
  // Pin the toolchain explicitly. `vendor/` is commonly a symlink shared across worktrees; rustup's directory walk
  // could otherwise resolve a different worktree's `rust-toolchain.toml`.
  if (cfg.rustToolchain !== undefined) unitEnv.RUSTUP_TOOLCHAIN = cfg.rustToolchain;
  if (cfg.rustc !== undefined) unitEnv.RUSTC = cfg.rustc;
  // Darwin cross-compile from a non-darwin host: point anything in the dep graph that cares about the Apple SDK at
  // the extracted sysroot. rustc itself doesn't need it for a staticlib, but cc-rs (build scripts compiling target C)
  // honours CFLAGS_<triple>/SDKROOT, and MACOSX_DEPLOYMENT_TARGET keeps the LC_BUILD_VERSION minos rustc stamps into
  // its objects consistent with the C++ side's -mmacosx-version-min.
  if (cfg.darwin && cfg.host.os !== "darwin") {
    if (cfg.osxDeploymentTarget !== undefined) unitEnv.MACOSX_DEPLOYMENT_TARGET = cfg.osxDeploymentTarget;
    if (cfg.osxSysroot !== undefined && cfg.crossTarget !== undefined && cfg.osxDeploymentTarget !== undefined) {
      unitEnv.SDKROOT = cfg.osxSysroot;
      const sdkFlags = `--target=${cfg.crossTarget} -isysroot ${cfg.osxSysroot} -mmacosx-version-min=${cfg.osxDeploymentTarget}`;
      const tripleEnv = triple.replace(/-/g, "_");
      unitEnv[`CFLAGS_${tripleEnv}`] = sdkFlags;
      unitEnv[`CXXFLAGS_${tripleEnv}`] = sdkFlags;
    }
  }

  // The linker for target units (cargo: `CARGO_TARGET_<TRIPLE>_LINKER`). The `bun_runtime` artifact is a staticlib
  // (no link step); what actually gets linked are host executables/dylibs in the dep graph (build scripts,
  // proc-macros) — and on a native build the target *is* the host triple, so this sets their linker too.
  //
  // Non-Windows: `cfg.cxx` (clang++) drives lld with the same flag dialect the C++ side uses;
  // `-Clink-arg=-fuse-ld=lld` (in rustflags) selects lld for any rustc-driven link.
  //
  // Windows: rustc's `*-msvc` linker flavor passes `link.exe`-style args directly (`/NOLOGO`, `/OUT:`, …).
  // `clang-cl` is a *compiler driver*, not a linker — it reads `/N…` args as input filenames — so use the
  // discovered MSVC `link.exe`, falling back to
  // `lld-link.exe` (`cfg.ld`); both speak the `/X` dialect rustc emits.
  const linker = cfg.windows ? (cfg.msvcLinker ?? cfg.ld) : cfg.cxx;

  // What configures cargo itself, on top of the children's environment.
  const env: Record<string, string> = {
    ...unitEnv,
    CARGO_TERM_COLOR: "always",
    [`CARGO_TARGET_${envify(triple)}_LINKER`]: linker,
  };
  if (cfg.asan) {
    // ASan links machine code (no LTO), so `codegen-units = 1` only serializes each crate's LLVM pass over IR the
    // instrumentation has about doubled; nothing built with ASan ships, so take cargo's release default instead.
    env.CARGO_PROFILE_RELEASE_CODEGEN_UNITS = "16";
  }
  if (cfg.rustCodegenUnits !== undefined) {
    env.CARGO_PROFILE_RELEASE_CODEGEN_UNITS = String(cfg.rustCodegenUnits);
  }
  if (cfg.rustIncremental) {
    env.CARGO_PROFILE_RELEASE_INCREMENTAL = "true";
  }
  if (cfg.assertions) {
    // Turn `debug_assert!()` / `#[cfg(debug_assertions)]` on in the release
    // cargo profile. `cfg.assertions` defaults to `debug || asan`
    // (config.ts), so release-asan and release-assertions both get Rust
    // invariant checks to match the C++ side's `-DASSERT_ENABLED=1` (keyed
    // on the same `cfg.assertions` in flags.ts). Without this override the
    // workspace `[profile.release]` leaves debug-assertions off and ~3k
    // `debug_assert!` sites compile to nothing under ASAN. The `dev` profile
    // (debug builds) already defaults it on, so this is a no-op there.
    env.CARGO_PROFILE_RELEASE_DEBUG_ASSERTIONS = "true";
  }
  if (rustflags.length > 0) env.CARGO_ENCODED_RUSTFLAGS = rustflags.join("\x1f");

  return { args, env, unitEnv, rustflags, linker, targetDir, triple };
}

/**
 * What cargo is asked to plan for the Windows .bin/ shim: `src/install/windows-shim` as a freestanding release PE,
 * which `bun_install` embeds. Without it `bun install` would write empty `.exe`s into `node_modules/.bin/`.
 *
 * Always `--profile shim` (workspace `[profile.shim]`: panic=abort, opt-level=z, lto, codegen-units=1, strip)
 * regardless of bun's own profile — a debug bun should still write release shims (matches Zig's unconditional
 * `.ReleaseFast`).
 *
 * `-Zbuild-std=core,compiler_builtins` rebuilds the sysroot for the freestanding `#![no_std]` crate so LTO can
 * inline across `core`. Nightly + `rust-src` are guaranteed by `rust-toolchain.toml`.
 *
 * None of the main build's rustflags: the shim has its own panic strategy (abort) so `-Zsanitizer=address` (which
 * assumes unwind) and `-Clinker-plugin-lto` (the PE is final-linked by rustc, not deferred to bun's lld link) don't
 * apply, and `-Cforce-frame-pointers` / `-Ctarget-cpu` cost size we don't want. A freestanding flag set instead:
 *   - `-Cpanic=immediate-abort` — every panic call (incl. the core::fmt-carrying assert/unreachable/unwrap, slice
 *                                 indexing) compiles to a bare trap with no `Arguments` payload; that machinery
 *                                 is otherwise the bulk of `.text`.
 *   - `/ENTRY:shim_main`        — bypass the CRT (`mainCRTStartup`) entirely; the launcher reads argv from
 *                                 TEB→PEB itself.
 *   - `/SUBSYSTEM:CONSOLE`      — link.exe can't infer subsystem without a recognised entry symbol.
 *   - `/NODEFAULTLIB`           — don't pull msvcrt/vcruntime/ucrt; the only imports are kernel32 + ntdll (named
 *                                 via `#[link]` on the externs).
 *   - `/Brepro`                 — the link time and the PDB signature in the PE headers come from the contents
 *                                 instead of the clock, so the same inputs give the same bytes, and with them
 *                                 the same bun_install, which embeds this file.
 *
 * (`-Cforce-unwind-tables=no` would drop `.pdata`, but the `*-windows-msvc` target spec sets
 * `requires_uwtable: true` so rustc rejects it. The section is ~3 KiB; not worth a custom target JSON.)
 */
function shimCargoInvocation(
  cfg: Config,
  main: { env: Record<string, string>; targetDir: string; triple: string },
): { args: string[]; env: Record<string, string>; rustflags: string[] } {
  const args = [
    "-p",
    "bun_shim_impl",
    "--bin",
    "bun-shim-impl",
    "--features",
    "shim_standalone",
    "--target-dir",
    main.targetDir,
    "--target",
    main.triple,
    "--profile",
    "shim",
    "--locked",
    "-Zbuild-std=core,compiler_builtins",
    "-Zbuild-std-features=compiler-builtins-mem",
  ];
  const rustflags = [
    "-Zunstable-options",
    "-Cpanic=immediate-abort",
    "-Clink-arg=/ENTRY:shim_main",
    "-Clink-arg=/SUBSYSTEM:CONSOLE",
    "-Clink-arg=/NODEFAULTLIB",
    "-Clink-arg=/Brepro",
    "-Clink-arg=kernel32.lib",
    "-Clink-arg=ntdll.lib",
    // Cross-compiling from a unix host: this is the only rustc-driven link of a *target* artifact, and the linker
    // is lld-link (no MSVC install), so point it at the xwin splat for the kernel32/ntdll import libs.
    ...(cfg.winsysroot !== undefined ? [`-Clink-arg=/winsysroot:${cfg.winsysroot}`] : []),
  ];
  return { args, env: { ...main.env, CARGO_ENCODED_RUSTFLAGS: rustflags.join("\x1f") }, rustflags };
}

export interface RustOutputs {
  /** What bun's link takes. */
  rlibs: string[];
  /** What the link of another program takes for these crates of bun. */
  rlibsFor: (crateNames: readonly string[]) => string[];
}

/**
 * Emit the Rust step: for bun_executable — and on Windows targets the .bin/ shim — a plan edge and, once the plans
 * exist, one edge per unit. Returns what the link takes beside the C/C++ objects: the rlib of `bun_executable` and of
 * every library it depends on, std's included. No crate is a final Rust artifact; the link is bun's own.
 */
export function emitRust(n: Graph, cfg: Config, inputs: RustBuildInputs): RustOutputs {
  assert(cfg.cargo !== undefined, "building bun's Rust crates requires cargo but no rust toolchain was found", {
    hint: "Install rust: curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh",
  });
  assert(
    cfg.rustc !== undefined && cfg.rustSysroot !== undefined && cfg.rustHostTriple !== undefined,
    "could not ask rustc for its sysroot and host triple",
    {
      hint:
        "What rustc (or the rustup proxy) printed is above. The toolchain rust-toolchain.toml pins has to be " +
        "installed (`rustup toolchain install` in the repository), or BUN_TOOLCHAIN_RUST has to name a toolchain directory.",
    },
  );
  const { cargo, rustc, rustSysroot, rustHostTriple } = cfg;
  // cargo runs rustc through RUSTC_WRAPPER (sccache, …). These edges run rustc directly and rely on its JSON
  // artifact notifications, which a wrapper need not forward, so it is not used. Say so once.
  const wrapper = process.env.RUSTC_WRAPPER || process.env.CARGO_BUILD_RUSTC_WRAPPER;
  if (wrapper) process.stderr.write(`note: RUSTC_WRAPPER (${wrapper}) is not used: the build runs rustc directly\n`);

  const { args, env, unitEnv, rustflags, linker, targetDir, triple } = cargoBuildInvocation(cfg);

  // ─── Plans ───
  // cargo resolves a unit graph for exactly the arguments and environment it is given; rerun when the lockfile, any
  // workspace manifest (from the source glob), the toolchain pin, or a vendored path dependency's pinned commit (its
  // fetch stamp — those manifests live under vendor/, outside the glob) changes, or when what is asked for does
  // (plan.input.json). The vendored crates also have to be on disk: cargo refuses to load the workspace manifest if
  // any path dependency's `Cargo.toml` is missing.
  const manifests = inputs.rustSources.filter(p => p.endsWith("Cargo.toml") || p.endsWith("Cargo.lock"));
  const manifestDirs = new Set(manifests.map(p => dirname(p)));
  const buildScripts = inputs.rustSources
    .filter(p => basename(p) === "build.rs" && manifestDirs.has(dirname(p)))
    .map(p => relative(cfg.cwd, p))
    .sort();
  const planEdgeInputs = [cargo, rustc, ...manifests, resolve(cfg.cwd, "rust-toolchain.toml"), ...inputs.vendorStamps];
  const planned = (dir: string, what: { args: string[]; env: Record<string, string>; rustflags: string[] }) => {
    const input: PlanInput = {
      cwd: cfg.cwd,
      cargo,
      rustc,
      host: rustHostTriple,
      sysroot: rustSysroot,
      triple,
      rustflags: what.rustflags,
      buildScripts,
      args: what.args,
      env: planEnv(what.env),
    };
    return { dir, file: emitRustPlan(n, cfg, dir, { input, inputs: planEdgeInputs }), plan: readPlan(dir, input) };
  };
  const runtime = planned(rustTargetDir(cfg), { args, env, rustflags });
  const shim = cfg.windows
    ? planned(shimGraphDir(cfg), shimCargoInvocation(cfg, { env, targetDir, triple }))
    : undefined;
  const planFiles = [runtime.file, ...(shim !== undefined ? [shim.file] : [])];
  n.phony("rust-plan", planFiles);

  // ─── Units ───
  // On a fresh tree there is no plan yet, so the rlibs have no names. The plans stand in for them: what would take
  // the rlibs waits, and never runs, since the graph is made again once the plans are written.
  if (runtime.plan === undefined || (shim !== undefined && shim.plan === undefined)) {
    n.phony("bun-rust", planFiles);
    return { rlibs: planFiles, rlibsFor: () => planFiles };
  }
  const toolchainBin = (tool: string) => join(rustSysroot, "bin", `${tool}${cfg.host.exeSuffix}`);
  const context = {
    cfg,
    baseEnv: unitEnv,
    linker: { host: hostLinker(cfg, triple, linker), target: linker },
    // cargo exports CARGO as the toolchain's own binary, not the rustup proxy that found it.
    cargo: existsSync(toolchainBin("cargo")) ? toolchainBin("cargo") : cargo,
    rustdoc: toolchainBin("rustdoc"),
  };
  n.phony("rust-codegen-ready", inputs.codegenOrderOnly);

  // The shim first: bun_install embeds its executable, so every edge of that package waits for it. Its crates
  // (bun_windows_sys, bun_opaque, bun_pod and the shim itself) include nothing generated, so they wait for no codegen.
  const packageInputs: Record<string, string[]> = {};
  if (shim?.plan !== undefined) {
    const graph = buildRustGraph(shim.plan, shim.dir);
    assert(
      graph.root.kind === "bin",
      `shim plan root ${graph.root.crateName} is a ${graph.root.kind}, expected the bin`,
    );
    const exe = windowsShimPath(cfg);
    emitRustUnits(
      n,
      { ...context, graph, binDestination: exe },
      {
        generatedInputs: () => [],
        implicitInputs: {},
        plan: shim.file,
        rootValidations: inputs.shimValidations,
      },
    );
    n.phony("bun-shim", [exe]);
    packageInputs.bun_install = [exe];
  }

  const graph = buildRustGraph(runtime.plan, runtime.dir);
  assert(
    graph.root.kind === "lib",
    `rust plan root ${graph.root.crateName} is a ${graph.root.kind}, expected a library`,
  );
  const generatedInputs = (packageName: string): string[] => {
    const reads = generatedFilesOf(packageName);
    if (reads === "all") return ["rust-codegen-ready"];
    const paths = reads.map(
      entry => resolve(entry.startsWith("src/") ? cfg.cwd : cfg.codegenDir, entry) + (entry.endsWith("/") ? sep : ""),
    );
    return inputs.codegenOrderOnly.filter(file =>
      paths.some(path => (path.endsWith(sep) ? file.startsWith(path) : file === path)),
    );
  };
  emitRustUnits(
    n,
    { ...context, graph },
    {
      generatedInputs,
      implicitInputs: packageInputs,
      plan: runtime.file,
      rootValidations: [emitGeneratedInputsCheck(n, graph, cfg.codegenDir, generatedFilesOf)],
    },
  );
  const linked = linkedRlibs(graph);
  const rlibs = linked.map(unit => unit.output);
  n.phony("bun-rust", rlibs);
  const rlibsFor = (crateNames: readonly string[]): string[] => {
    const roots = linked.filter(unit => crateNames.includes(unit.crateName));
    assert(roots.length === crateNames.length, `not all of ${crateNames.join(", ")} are crates that bun links`);
    return [...new Set(roots.flatMap(root => linkedRlibs(graph, root)))].map(unit => unit.output);
  };
  return { rlibs, rlibsFor };
}

/**
 * `-C linker` for host units (build scripts, proc-macros). Under cargo the `[target.<triple>]` linker setting
 * applies to host units too whenever the host *is* the target triple (the common, non-cross case), so those
 * builds keep one linker for everything; when cross-compiling, host units get the discovered host C++ driver, or
 * on a Windows host the MSVC-style linker. (The generated `.cargo/config.toml`, cargo-config.ts, names the same
 * for the gnu and darwin hosts that build bun; it has no entry for a Windows host.)
 */
function hostLinker(cfg: Config, targetTriple: string, targetLinker: string): string | undefined {
  if (cfg.rustHostTriple === targetTriple) return targetLinker;
  if (cfg.host.os === "windows") return cfg.msvcLinker ?? cfg.ld;
  return cfg.hostCxx;
}
