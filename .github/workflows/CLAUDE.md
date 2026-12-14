# GitHub Actions Workflow Maintenance Guide

This document provides guidance for maintaining the GitHub Actions workflows in this repository.

## format.yml Workflow

### Overview

The `format.yml` workflow runs code formatters (`bun fmt`, clang-format, and `cargo fmt`) on pull requests and pushes to main. It's optimized for speed by running all formatters in parallel. It also regenerates the checked-in `*.generated.rs` string maps (`bun run codegen:string-maps`) before the formatters start: everything the step leaves modified, formatting or codegen, is what the autofix.ci action at the end of the job pushes back to the PR (failing the run when it had anything to push), so nothing that produces fixes may run after it, and nothing that only verifies should run before it.

### Key Components

#### 1. Clang-format Script (`scripts/run-clang-format.sh`)

- **Purpose**: Formats C++ source and header files
- **What it does**:
  - Globs C++ files via `bun scripts/glob-sources.ts cxx`
  - Finds all header files in `src/` and `packages/`
  - Excludes third-party directories (libuv, napi, deps, vendor, sqlite, etc.)
  - Requires specific clang-format version (no fallbacks)

**Important exclusions**:

- `src/runtime/napi/` - Node API headers (third-party)
- `src/jsc/bindings/libuv/` - libuv headers (third-party)
- `src/jsc/bindings/sqlite/` - SQLite headers (third-party)
- `src/runtime/ffi/ffi-*.h` - FFI headers (generated/third-party)
- `src/deps/` - Dependencies (third-party)
- Files in `vendor/`, `third_party/`, `generated/` directories

#### 2. Parallel Execution

The workflow runs all three formatters simultaneously:

- Each formatter outputs with a prefix (`[bun fmt]`, `[clang-format]`, `[rustfmt]`)
- Output is streamed in real-time without blocking
- Uses GitHub Actions groups (`::group::`) for collapsible sections

#### 3. Tool Installation

##### Clang-format-23

- Installs ONLY `clang-format-23` package (not the entire LLVM toolchain)
- Uses `--no-install-recommends --no-install-suggests` to skip unnecessary packages
- Quiet installation with `-qq` and `-o=Dpkg::Use-Pty=0`

##### Rustfmt

- The pinned nightly is set via `RUSTUP_TOOLCHAIN` in the step `env:` (kept in sync with `channel` in `rust-toolchain.toml`); `cargo fmt --all` runs against the workspace at the repo root.
- `RUSTUP_TOOLCHAIN` makes rustup ignore `rust-toolchain.toml` entirely, so the workflow installs only the host toolchain + `rustfmt` (`rustup toolchain install --profile minimal --component rustfmt`) rather than the file's full cross-target list.

### Updating the Workflow

#### To update the Rust toolchain:

1. Bump `channel` in `rust-toolchain.toml`.
2. Bump `RUSTUP_TOOLCHAIN` in the `Format Code` step's `env:` block in `format.yml` to the same value.
3. Bump `RUSTUP_TOOLCHAIN` in the workflow-level `env:` block in `rust-lints.yml` and `safer-cpp.yml` to the same value.
4. `cargo fmt` formatting can change between nightlies; run `cargo fmt --all` locally on the new toolchain and include the resulting diff in the same PR.

#### To update clang-format version:

1. Update `LLVM_VERSION_MAJOR` environment variable at the top of format.yml
2. Update the version check in `scripts/run-clang-format.sh`

#### To add/remove file exclusions:

1. Edit the exclusion patterns in `scripts/run-clang-format.sh` (lines 34-39)
2. Test locally to ensure the right files are being formatted

### Performance Optimizations

1. **Parallel execution**: All formatters run simultaneously
2. **Minimal installations**: Only required packages, no extras
3. **Streaming output**: Real-time feedback without buffering
4. **Early start**: Formatting begins immediately after each tool is ready

### Troubleshooting

**If formatters appear to run sequentially:**

- Check if output is being buffered (should use `sed` for line prefixing)
- Ensure background processes use `&` and proper wait commands

**If third-party files are being formatted:**

- Review exclusion patterns in `scripts/run-clang-format.sh`
- Check if new third-party directories were added that need exclusion

**If clang-format installation is slow:**

- Ensure using minimal package installation flags
- Check if apt cache needs updating
- Consider caching the clang-format binary between runs

### Testing Changes Locally

```bash
# Test the clang-format script
export LLVM_VERSION_MAJOR=23
./scripts/run-clang-format.sh format

# Test with check mode (no modifications)
./scripts/run-clang-format.sh check

# Test specific file exclusions
./scripts/run-clang-format.sh format 2>&1 | grep -E "(libuv|napi|deps)"
# Should return nothing if exclusions work correctly
```

### Important Notes

- The script defaults to **format** mode (modifies files)
- Always test locally before pushing workflow changes
- Keep the exclusion list updated as new third-party code is added

## rust-lints.yml Workflow

Four independent jobs over the Rust workspace. They share `.github/actions/rust-lint-setup`, a composite action that installs LLVM from apt.llvm.org (configure resolves a clang even though nothing here compiles C++), Bun, optionally a pinned Rust toolchain plus components, runs `bun install`, then builds the targets a job asks for with `bun scripts/build.ts`: `clone-lolhtml clone-rust-argon2` (cargo cannot resolve the workspace until the vendored `lol_html` and `rust-argon2` path dependencies exist) and, for jobs that check `bun_runtime`/`bun_jsc`/`bun_core`, `codegen` (their `include!()`d sources under `build/debug/codegen`). `codegen` reads the code generators of the prebuilt WebKit and nothing else of it: a job that links no C++ passes `webkit-generators-only: "1"`, and the build fetches the release's `bun-webkit-aot-sources.tar.gz` (half a megabyte) in place of the tarball (440 MB).

| Job       | Check name            | Runs                                                                | Blocking                       |
| --------- | --------------------- | ------------------------------------------------------------------- | ------------------------------ |
| `clippy`  | `cargo clippy`        | `bun run rust:clippy`, then `cargo check --workspace --all-targets` | yes                            |
| `miri`    | `cargo miri test`     | `bun run rust:miri` (`scripts/rust-miri.ts`)                        | yes                            |
| `lolhtml` | `lol-html cargo test` | `cargo test` in `vendor/lolhtml`                                    | yes                            |
| `mordant` | `mordant`             | `bun run rust:mordant`                                              | advisory (`continue-on-error`) |

- `clippy` lints the default targets only (lib and bin): test code was never held to the clippy lint set. Its second step, `cargo check --workspace --all-targets`, type-checks `#[cfg(test)]` code, `tests/` and `benches/` so they keep compiling. Nothing else builds them except the crates `rust:miri` runs.
- `clippy`, `miri` and `lolhtml` pin `RUSTUP_TOOLCHAIN` at the workflow level (kept in sync with `channel` in `rust-toolchain.toml`) so rustup does not install that file's cross-target list; the action installs the toolchain with `--profile minimal` plus the components the job names (`clippy`, `miri rust-src`, none).
- `lolhtml` exists because the vendored lol-html is a fork (oven-sh/lol-html, `bun` branch) whose own test suite is the only thing guarding the fork's invariants. It used to trigger only on `scripts/build/deps/lolhtml.ts`; it now shares the workflow's wider path filter.
- `cargo test` is not here: Buildkite runs it on every pull request (`getCargoTestStep()` in `.buildkite/ci.ts`, `bun run rust:test`, `scripts/rust-test.ts`), for the crates whose tests link without JavaScriptCore. `bun test test/internal/aot-schema-generator.test.ts` runs in `lint.yml`, which fetches the engine's code generators anyway: it skips itself without `AOT_SCHEMA`, as on Buildkite's test machines. The Rust files that the schema gives are written by the `codegen` target, by the generator and from the schema of the **pinned** WebKit. The schema, its generator and its C++ output belong to WebKit, so a schema change is made with `--webkit=local`; it lands in WebKit first, then in Bun as one change: the new `WEBKIT_VERSION` (`scripts/build/deps/webkit.ts`) and the hand-written Rust that follows it.
- `mordant` runs the mordant lint pack (`tools/mordant`) as an advisory (`continue-on-error`) job. Mordant ships its own runner, the way clippy does. `cargo mordant` is `cargo check` with `mordant-driver` (rustc with the lints linked in) as `RUSTC_WORKSPACE_WRAPPER`, and it builds into `target/mordant/check`. `scripts/rust-mordant.ts` installs mordant's nightly (`tools/mordant/rust-toolchain`) with `rustc-dev` and `llvm-tools-preview`, builds the two binaries with it and runs `cargo mordant` under it. One cache covers `cargo-mordant` and `mordant-driver`, keyed on the files of `tools/mordant`. The job restores it with `actions/cache/restore` and saves it with `actions/cache/save` right after the build, because the post step of `actions/cache` does not run in a job that failed, and a pull request with a finding over the baseline would then build mordant again on every push. Because that nightly can be older than ours, the script passes `-A unknown_lints` through `MORDANT_RUSTFLAGS`. It is skipped on `merge_group`.
- Mordant's nightly is the compiler that checks this workspace while the lints run, so it must still be able to compile it. When a `rust-toolchain.toml` bump brings in an API that nightly lacks, the job fails on every PR until mordant moves to a newer nightly. #42851 was one: the job was off from then until mordant moved to 2026-09-01.

### mordant: source, baseline, disabled lints

- The source is `tools/mordant`, a Cargo workspace of its own. `mordant.yml` runs its tests, rustfmt, clippy and mordant itself on it (`bun run rust:mordant:test`) when it changes.
- `mordant.toml` at the workspace root is the configuration. Mordant reads only its `[mordant]` table, which points `baseline` at `mordant-baseline.toml` (per-(lint, file) counts of the findings that predate the job) and lists the lints this repo has switched off under `disabled`, each with its reason.
- The baseline holds a count for each lint and file, not which findings. A file within its count prints nothing. A file that goes over prints every finding of that lint as a warning, followed by one line with the number found and the number the baseline allows: the new finding is among them, and it need not be the last one in the file. When any crate goes over, `cargo mordant` prints one closing `error: mordant: N finding(s) over the baseline in ...` line and exits with status 101, which fails the job, and lists each such crate with its count in `target/mordant/over-baseline.txt` (relative to the workspace root). Fixing baselined findings needs no baseline update.
- A count that is higher than what the run finds fails the job too (`--deny-stale-baseline`, which the script passes unless an argument can change what is built). The error points at the line of `mordant-baseline.toml` and gives the new count. `bun run rust:mordant --lower-baseline` makes those edits in one run, and never raises a count.
- `cargo mordant` decides the workspace lints (`cargo mordant --list-workspace-lints`) itself, after cargo is done. For those in `tools/mordant/world`, each compilation records its types and MIR. For `unused_pub`, each compilation records the `pub` items it defines and the workspace items it uses under `target/mordant/unused_pub/`, and `cargo mordant` judges the records of the units the run built. Its baseline entries sit in the section of the crate that defines the item. A use counts only from a target the run builds, and a member is judged only when the run leaves out no member that depends on it: a run under `-p` says little, and the job and the scripts pass `--workspace`. `scripts/rust-mordant.ts` names three triples (`x86_64-unknown-linux-gnu`, `x86_64-pc-windows-msvc`, `aarch64-apple-darwin`), so a use under `cfg(windows)` or `cfg(target_os = "macos")` counts; the host must be named too, since any `--target` drops it. The job and both package.json scripts go through that file, so the list is in one place. The job does not pass `--all-targets`, so an item that only tests use is reported. Passing it needs every test target in the workspace to compile on mordant's nightly, which no other CI job checks.
- The baseline file and `MORDANT_BASELINE_WRITE` are inputs of every member's compilation: mordant's driver names them in the dep-info. So a baseline write, or a change to `mordant-baseline.toml`, re-lints every member on the next run, and a warm `target/mordant/check` is safe to keep. On a warm run where nothing changed, cargo replays a crate's warnings and does not run the driver, but each compilation saved its count under `target/mordant/over_baseline_counts/`, so `cargo mordant` still judges every crate, rewrites `over-baseline.txt` and exits 101 as on a cold run (the workspace lints are judged again on every run). A `target/mordant` left by an old mordant build has no saved counts, and the run then stops with an error that says to remove that directory.
- Every other lint is counted per rustc process, so a file compiled under three triples is weighed against its recorded count three times, not summed. A baseline write is different: each process rewrites its crate's whole section, so over several `--target`s the last target to finish a crate wins and an entry only another target sees can be dropped. So `bun run rust:mordant:baseline` does not write in one run: the script writes one baseline per target, keeps the largest count for each entry, and takes the entries of the workspace lints from a fourth run over all three targets, the only kind that sees every use. Four runs, about four minutes on 16 cores.
- Locally, `bun run rust:mordant` is the same invocation and `bun run rust:mordant:baseline` regenerates the baseline. The script installs mordant's nightly, its components and the three targets' std, and builds mordant into `tools/mordant/target`. Both expect `build/debug/codegen`, `vendor/lolhtml` and `vendor/rust-argon2` to exist, which any normal `bun bd` leaves behind.

To move mordant to another nightly, change `tools/mordant/rust-toolchain` and the `clippy_utils` commit in its `Cargo.toml` together. After any change to a lint, run `bun run rust:mordant`, fix what it reports or regenerate `mordant-baseline.toml` with `bun run rust:mordant:baseline`, and put the triage in the PR description.

## safer-cpp.yml Workflow

`bun run cpp:safer` runs clang's WebKit checkers ([Safer C++](https://github.com/WebKit/WebKit/wiki/Safer-CPP-Guidelines)) over the handwritten C++ of a debug build. They report a raw pointer or reference to a ref-counted object that nothing is known to keep alive.

`scripts/safer-cpp-baseline.json` holds a count for each file and checker, for Linux x64. The job fails when a count differs. On macOS and on arm64 the script only lists the findings. It does not run on Windows.

- **`NEW`:** hold the object in a `Ref` or `RefPtr`. If the code is safe as it is, use `SUPPRESS_UNCOUNTED_LOCAL`, `SUPPRESS_UNCOUNTED_ARG`, `SUPPRESS_UNCOUNTED_MEMBER` or `SUPPRESS_UNCOUNTED_LAMBDA_CAPTURE` (`wtf/Compiler.h`) and say what keeps the object alive.
- **`FIXED`:** lower the count by hand, or run `bun run cpp:safer --baseline`.
- Moving code, or upgrading WebKit or LLVM, can change counts in both directions. Regenerate the baseline in the same PR.
- The checkers know nothing about the garbage collector. They trust a `const Ref` member even when the cell that has it can be collected, so making `JSDOMWrapper::m_wrapped` const would hide findings without fixing them.
