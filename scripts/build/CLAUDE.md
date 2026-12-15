# TypeScript Build System

This directory is the build. Configure **describes** it as a graph in memory (`graph.ts`); `execute.ts` **performs** it, in the same process.

## Goals

**Idempotent.** Run `bun run build` over and over — that's it. Same inputs produce the same graph, nothing is out of date, the build exits. No state drift between runs, no "did I clean first?", no sticky flags from last time. The mechanisms:

- **Configure always runs.** Every `bun run build` makes the graph anew — no separate first-time configure step, no cached options that persist across runs. Config is `profile + overrides` evaluated fresh each time. It is most of the time a build with nothing to do takes (`BUN_BUILD_TRACE=1` prints where it goes).
- `writeIfChanged()` — preserves mtimes on unchanged content, at configure and in the commands: an output that a command leaves alone reruns nothing downstream

**Explicit over implicit.** Every decision traceable to a line of code you can grep for. No hidden defaults, no order-dependent global state, no "it works because something else happened to set this."

- **One flat `Config` struct.** All derived booleans computed once in `resolveConfig()`. No `if(ENABLE_X)` depending on `if(CI)` depending on `if(RELEASE)` — the chain resolves here, the result is a plain value.
- **One flat table per flag category.** Each flag has a `when` predicate and a `desc`. To find why `-fno-unwind-tables` is set, grep for it in `flags.ts`. Related flags live adjacent so coupling is visible.
- **Explicit rule registration** — see "registerXxxRules vs emitXxx" below.
- **One concern per file** — see Module inventory.

**Minimal cross-platform diffs.** Platform-specific logic is abstracted once, consumed everywhere. `Config` derives `cfg.exeSuffix`/`cfg.objSuffix`/`cfg.libPrefix`/`cfg.libSuffix` so callers write `lib${name}${cfg.libSuffix}` not `if windows ".lib" else ".a"`. Flag tables use `when: c => c.darwin` predicates — one table entry, not a new branch in N files. `shell.ts`/`execute.ts`/`tools.ts`/`compile.ts` absorb the remaining cmd.exe-vs-sh, `.exe` suffix, and clang-vs-clang-cl differences. Where a branch is unavoidable (Windows resources, Darwin dsymutil, Linux setarch), it lives in one function and returns empty on other platforms.

**Deps in our graph.** `BuildSpec` variants:

- `direct` — list the dep's sources explicitly; each becomes a first-class `cc`/`cxx` edge in our graph and the `.o`s go straight into bun's link. Every C/C++ dep that is compiled (boringssl, lsquic, … and WebKit). Skips a sub-process configure entirely and lets LTO see across the dep boundary. `groups` are further flag sets (a cmake "target" each), `steps` are generators and target executables.
- `none` — only fetched: headers, and lolhtml and rust-argon2, which are path dependencies compiled as units of bun's own Rust graph.
- `prebuilt` — skip build entirely, download a release tarball (nodejs-headers, the sources of ICU and zstd, WebKit with `--webkit=prebuilt`).

The `dep` pool (depth 4) throttles concurrent fetches.

**Self-obsoleting workarounds** — see "Adding a workaround" below.

## Configure time vs build time

Configure time is Phase 1 below — resolve tools, compute flags, glob sources, make the graph, validate. Build time is running the edges: turning source files into outputs.

**Configure writes nothing.** A file whose content it knows (a unified source, a manifest) is `n.file(path, content)`, and one that an earlier configuration left in the way is `n.remove(path)`. `build.ts` applies them with `graph.writeFiles()`, under the lock. That is what lets `-t` and `-n` answer while a build is running.

**The smell:** if configure code calls `spawnSync` to compile something, or compares mtimes with `statSync`, it's doing `execute.ts`'s job. Make it a build edge — `n.rule()` + `n.build()`. Size doesn't matter; a 1-file compile is still a build edge.

**Legitimate `spawnSync` at configure time:** tool detection (`clang --version`), git revision, `xcrun --show-sdk-path` — these probe the environment. None of these compile or fetch anything. One more decides which edges exist: unless WebKit is prebuilt, its own `generate-unified-source-bundles.py` turns `Sources.txt` into JSC's list of translation units (as WebKit's cmake does at its configure).

## The graph

A **rule** is a command template. An **edge** instantiates a rule with specific files. The graph is just edges; rules are deduplication.

```ts
n.rule("cc", {
  command: "clang $cflags -MMD -MT $out -MF $out.d -c $in -o $out",
  description: "cc $out",
  depfile: "$out.d",
  pool: "compile",
});

n.build({
  rule: "cc",
  outputs: ["obj/src/foo.c.o"],
  inputs: ["/repo/src/foo.c"],
  implicitInputs: ["toolchain-identity/cc.txt"],
  orderOnlyInputs: ["obj/.headers-ready"],
  vars: { cflags: "-O2 -I..." },
});
```

Commands run in the build directory, through `/bin/sh -c`; on a Windows host there is no shell. A rule's `cwd`, `env`, `stamp`, `responseFile` and `stream`, and an edge's `env` and `stdoutIsOutput`, are there so that no rule spells `cd`, `VAR=`, `touch` or `>` once per shell.

Edge dependency types:

- **explicit inputs** (`$in`) — passed to the command
- **implicit inputs** — tracked for rebuild but not in `$in`. Use for the PCH, a script, a tool's identity, a file no depfile names
- **order-only inputs** — must exist before this edge runs, but a change doesn't rerun it. Use for generated and fetched headers: "must be there first, but the compiler's depfile will track which ones I actually read". A group of them goes behind one phony (`obj/.headers-ready`) so each compile edge names one input, not the list
- **validations** — built whenever this edge is wanted, but not an input of it or of anything downstream. The smoke test is a validation of bun's link: relinking runs it, nothing waits on it

**`depfile` / `showIncludes`** — the compiler says which headers it read. The list goes into the log, and each of those files is an input of the edge from then on. One that is missing reruns the edge.

**`reportsReads`** — the same for a generator that bun or node runs. `report-reads.ts`, loaded in front of it, lists the modules it loaded, what it read through `node:fs` or `Bun.file()`, what `Bun.build()` bundled, and the directories it listed and found one of those under. It does not see what a child process or a worker reads, or `Bun.Glob`. A file that an edge writes still has to be an input, to be there the first time.

**`earlyOutputs`** — a command can announce an output as complete while it is still running, and what reads that output starts then (a crate's `.rmeta`).

**`followsFrom(file)`** — configure reads `file` to make the graph, and an edge writes it (cargo's plan, the stamp of the WebKit tarball). When that edge changes the file, configure makes the graph again and the build goes on with the new one; the commands that are running are taken over. An edge that would come out differently must wait for that edge. Call it before reading the file. A target the graph does not have is looked for again once those files are up to date.

**`console` pool** — depth 1 and owns the terminal; without one, it is named as it starts and prints as it goes. Only for jobs with a TTY UI worth watching (cargo, dsymutil); never for links, checks, or anything else the graph has several of, since it serializes them.

## What runs, and when (`execute.ts`)

- **Up to date** means: `<buildDir>/.build-log` has this edge succeeding with this command (directory, environment and response file included) on files with these names, mtimes and sizes, and its outputs exist. Equal, not older: a file that goes back in time reruns its readers. Or equal to the second, if none of those files has a fraction of one any more: a Docker layer drops them. A directory counts by the names in it, without dotfiles and what the build puts there. What a compiler wrote (an edge with `depfile` or `showIncludes`) has to be as it left it too. Other outputs are not compared, so a generated file edited by hand stays until its generator's inputs change.
- **It is asked when the edge could start**, after everything it waits for has run, of the files as they are then. So what a fetch or a generator writes without declaring it is seen, in the same build, by every edge ordered after it.
- **The log is written as commands start and end**, and a start withdraws what vouched for those outputs. A build can be killed at any point. Deleting the log rebuilds everything.
- **Order:** the longest remaining chain first, by how long each command last took (a crate up to its `.rmeta`). What the graph follows from goes before everything. With no log, as in CI, every other command counts the same; ties go by emission order.
- **Priority:** the C and C++ compiles, and the links of the test programs, are niced, so that the Rust crate chain and bun's link do not share their cores with work that can wait.
- **One build per build directory at a time** (`lock.ts`): a second one says so and waits, until the first exits or, without being suspended, has stopped touching the lock.
- **What the build keeps for itself** in the build directory: `.build-log`, `.build-lock/`, `.build-clock` (touched to read the filesystem's time), `.configured` (what it was last configured with), and each edge's `.rsp`.

## Iterating on the build system

```sh
bun scripts/build.ts --configure-only       # make the graph, don't run it
bunx tsc --noEmit -p scripts/build/tsconfig.json   # typecheck
bun run build --target=<target>             # build a specific target (e.g. tinycc, bun-rust)
bun run build -n -d explain                 # what would rebuild, and why (dry run)
bun run build -t targets                    # the names --target takes (`-t targets all`: every file)
bun run build -t query <path>               # what <path> is made from, and what is made from it
bun run build -t commands <target>          # the command that writes <target> (or what a phony names), to run in the build directory
bun run build -t commands | grep <flag>     # every command of the graph
bun run build -t deps <target>              # what headers does foo.o depend on?
bun run build --timings                     # where the build's time went (see "Timings")
bun run build --configure-only --timings    # the same report for the directory as it is, without building
```

`-t` takes paths from the build directory, and everything after it is the tool's. Like `-n`, it answers for the options it is given, changes nothing and does not wait for a running build. Until the first build has planned them, the graph has no Rust edges.

## CLI arg parsing

`bun scripts/build.ts [build-flags] [exec-args...]`. The cutoff: first arg that isn't a recognized build flag ends build-flag parsing — it and everything after go to the built binary.

| Arg shape                                            | Goes to                                        |
| ---------------------------------------------------- | ---------------------------------------------- |
| `-j<N>`, `-k<N>`, `-v`, `-n`, `-d explain`           | build.ts (how the graph is run)                |
| `-t <tool> [args…]`                                  | `inspect.ts`, after configure, with no build   |
| `--configure-only`, `--quiet`, `--timings`, `--help` | build.ts                                       |
| `--<known-field>=<val>` or `--<known-field> <val>`   | build.ts (profile/target/config overrides)     |
| `--`                                                 | ends parsing — rest to runtime unconditionally |
| `--<unknown-field>=<val>`                            | **errors** (typo detection)                    |
| Anything else                                        | runtime, and everything after too              |

Build flags must come before exec args. `bun bd --asan=off test foo.ts` works; `bun bd test --asan=off foo.ts` sends `--asan=off` to bun-debug. Use `--` when a runtime flag collides with a build flag: `bun bd -- --target=browser script.ts`.

**`--target=<name>`** builds a specific target instead of the full binary. A dep that is compiled has the phony `<name>`, and one that is fetched from GitHub `clone-<name>`. Where WebKit is compiled: `bmalloc`, `WTF`, `JavaScriptCore`, and the on-request executables `jsc`, `testFFI`, `testb3`, `testair`, `testmasm`, `testRegExp` and `testaot`. With a prebuilt WebKit whose tarball has their objects (`prebuiltHasProgramObjects()` in `deps/webkit.ts`): `jsc` and `testaot`. `engine-test-programs` is those two in every configuration; with a tarball that only has them linked, it is the fetch. Also `bun`, `check`, `bun-rust`. List all: `bun run build -t targets`.

## Common tasks

**Add a compiler flag** — one entry in the right table in `flags.ts`:

```ts
{ flag: "-fno-foo", when: c => c.linux && c.release, desc: "why this flag" },
```

Tables: `cpuTargetFlags` (`-march`/`-mcpu`/`-mtune`), `globalFlags` (bun + all deps), `bunOnlyFlags` (just bun), `linkerFlags`, `stripFlags`. Use `lang: "cxx"` to restrict to C++.

**Bump a dependency** — edit the `commit` in `scripts/build/deps/<name>.ts`, then the `sha256` beside it, which `bun bd --target=clone-<name>` prints as it fails. See `deps/README.md` for adding/removing deps. For upstream WebKit, run `bun run jsc:merge` (`vendor/jsc/README.md`). For a version of oven-sh/WebKit, run `bun run jsc:import <clone> <version>` and `bun run pin-webkit`: every download of a prebuilt is checked against `deps/webkit.sha256`, except one that `--webkit-version` asks for.

**Iterate on a dependency from a local checkout** — `bun bd --local-deps=tinycc=~/code/tinycc …` builds that dep from the clone instead of the pinned tarball (no fetch, no patches; edits rebuild incrementally). Any `github-archive` dep the graph compiles (not lolhtml or rust-argon2 — cargo reads those via `Cargo.toml`); details in `deps/README.md`.

**Work on JavaScriptCore** — edit `vendor/jsc` and run `bun bd`. The default (`--webkit=vendored`) compiles `vendor/jsc` and ICU (`deps/icu.ts`) in this graph, or unpacks an archive of that (`ENGINE.md`). `bun run build:local` (`--webkit=local`) always compiles, from `$BUN_WEBKIT_PATH` if it is set. `[engine check]` in a commit's subject has CI compile each engine on a second machine and compare. Which files are compiled, generated from and exposed as headers is read from the checkout at configure (its CMake lists through `cmake.ts`, `Sources.txt` through WebKit's bundler), so adding a file to WebKit needs nothing here. `aot/` is bundled by the same bundler, 8 sources in a bundle (WebKit's cmake build takes 16; `aotBundleSize` has the numbers); `--unified-sources=off` compiles each of its sources by itself, and `compile_commands.json` has an entry for each either way. Under `aot/` people keep two lists, `aot/SourcesCompiledForSize.txt` and `aot/SourcesCompiledForMinimumSize.txt`. `bun scripts/build/aot-source-lists.ts` writes the others: `aot/Sources.txt` (every other source of the library) and, in `aot/AOT.cmake`, the test sources, the include directories and the exported headers (those that the schema's generator writes too: it asks the generator for their text), for the tree as it is. Configure fails with the differences if they are not current (`checkAotSourceLists()`). What `deps/webkit.ts` restates by hand, and nothing checks against the checkout: the other generators' commands (`gen()` ↔ `add_custom_command`), WebKit's compiler flags (`webkitFlags()` ↔ `WebKitCompilerFlags.cmake`, `Options*.cmake`) and the option values (`rows` ↔ `cmakeconfig.h`; the prebuilt tarball has one to diff against). After a WebKit upgrade, read the diff of `Source/cmake/` and of the `add_custom_command`s in `Source/JavaScriptCore/CMakeLists.txt`.

**The AoT compiler's generated code** — none of it is checked in, in either repository. Three generators write it: the schema's and the table's, which write code for both halves of the compiler and have their steps in `aot.ts`, and the one for the layout numbers, which writes for the engine alone. The schema's is the engine's: WebKit's `aot/ir/generator/index.ts` reads `aot/ir/AOTSchema.def` beside it and writes the C++ half (`--engine-out`) and what Bun compiles (`--rust-out`): `aot_schema.rs`, `aot_schema_builtins.rs`, `aot_schema_interface.rs`, one for each crate that includes generated code, and `AOTSchemaHash.h`, all in the codegen directory. Those four names never change, because with a prebuilt WebKit this graph is written before the tarball is fetched. With `vendor/jsc` or `--webkit=local` one step writes both halves, the C++ into `<build>/deps/WebKit/JavaScriptCore/DerivedSources/aot` (`JavaScriptCore_AOT_GENERATED_DIR` in `aot/AOT.cmake`), before anything that includes it is compiled; which files those are is `aot/ir/AOTSchemaFiles.cmake`, a list that people keep and the generator checks. With the prebuilt WebKit the step runs the tarball's generator on the tarball's schema and writes Bun's half alone. WebKit's own cmake build runs the same generator with node while it configures. `BunAOTCompile.cpp` holds `AOTSchemaHash.h` against the engine's `AOTWire.h` in a `static_assert`, so two halves of different schemas do not compile. `aot/image/generator/runtime-facts.ts`, also the engine's, collects the layout numbers that the compiler's sources name; it is a step of the local WebKit build (`aotRuntimeFactsStep()` in `deps/webkit.ts`) and of WebKit's cmake build. Both builds also run a check that generates no code: `aot/codegen/generator/reads-that-assume.ts` (`aotReadsThatAssumeStep()`) holds the compiler's sources to `aot/codegen/AOTReadsThatAssume.txt`, and the header it writes says only that they have passed. No step writes `aot/support/AOTVector.h`: it is a file of the checkout. The table's generator has two parts. Its core (the model, the checks, the emitters) is the engine's, `aot/builtins/generator/`; `src/codegen/builtins/` has Bun's driver `index.ts`, the collectors of Bun's natives, `host/` and `data/`, and at each old path of a file of the core that something here imports a shim that hands on what the engine's file exports (`src/codegen/engine-directory.ts` finds the engine: `--engine-directory=`, `--javascriptcore=`, `$AOT_ENGINE_DIRECTORY`, `$BUN_WEBKIT_PATH`, `aot-engine` beside the Bun that runs a test, `vendor/jsc`). `index.ts` reads WebKit's `aot/builtins/*.builtins.ts` and Bun's own declarations and writes the tables in the codegen directory. In a build it gets Bun's half from the steps that read the sources (its first lines name them). The table of built-ins is not in `libJavaScriptCore.a`: the library names its symbols, and Bun compiles `AOTBuiltinTable*.cpp` from the codegen directory like its own sources. What the engine is compiled with (`AOTBuiltinIDs.h`, `AOTBuiltinFeatures.h`, `AOTBuiltinTableEnums.h`, `AOTBuiltinTableEngineBindings.cpp`, `AOTBuiltinTableWords.h`) follows from the engine's declarations alone, so a change to Bun's natives needs no build of WebKit; only the entries that `aot/builtins/host-roles.builtins.ts` lists, which code of the engine names, may not go. With `vendor/jsc` or `--webkit=local` the step writes those files too (`--engine-out`), beside the schema's in `DerivedSources/aot`. WebKit's own cmake build runs `aot/builtins/generator/engine.ts` with node while it configures: it writes the same files, and for `jsc`, `testaot` and `testFFI` the table of a stand-in host (`aot/tests/host`), which has few entries: a native test that needs Bun's is left out and counted by WebKit's own `testaot`, and the `testaot` of this build runs it. This build always links its own `jsc` and `testaot`, with Bun's table (`jscPrograms()` in `deps/webkit.ts`): from WebKit's sources, or from `lib/libjsc-objects.a` and `lib/libtestaot-objects.a` of the tarball with the prebuilt. They go together: an image runs in a `jsc` whose table is the one its compiler had. Both are on request (`--target=testaot`, or `engine-test-programs` for the two), and default targets in CI, which packs them beside Bun for `test/aot`. Whether a tarball has the two archives is asked of the unpacked tarball, so the graph follows from the tarball (`contentsDecideGraph` in `source.ts`): in a fresh cache it is made again once the fetch is done. A tarball without them (a lane nothing tests, a WebKit from before them) gives what it has in `bin/`. With the prebuilt WebKit the step reads the engine's half from the tarball (`--prebuilt-generated`) and fails, with the first line that differs, if what the engine was compiled with is not what this tree writes. `webkitAotFile()` (`deps/webkit.ts`) names what Bun reads under `aot/`; `webkitEngineSources()` turns that into the steps' inputs and outputs. With `--webkit=prebuilt`, `--target=codegen` therefore fetches the tarball; `--mode=codegen` has no WebKit, leaves those steps out and prints no guards of removable features. `bun scripts/build/aot-paths.ts` prints where everything is.

**Make something removable by `--trim`** — declare the feature in `src/trim/features/*.def` and enter it only through a guard: `removable_body!`, `call_removable!` or `call_removable_or!` (the caller supplies the removed arm, any stub kind) in Rust; `removableEntryPoint`, `callRemovable` or `BUN_BEGIN_REMOVABLE_ENTRY_POINT` in C++; a generator asks `src/codegen/removable-entry-points.ts`. The trimmable link (`scripts/build/trim/link.ts`, with `cfg.trimmable`) computes what only the feature reaches, and fails if retained code refers to an entry point without a guard. `<exe>.trim/retained-by.txt` says what keeps bytes in. An `Abort` guard asks nothing at run time: where a built-in comes to one, list the feature in the built-in's `usesFeature`. Naming the built-in then keeps the feature, and a program that has the name only at run time gets an error from the call (`<exe>.trim/needs.txt` lists these built-ins).

**Add a codegen step** — add a function in `codegen.ts` following the shape of `emitErrorCode`: one `generate()`, whose `Step` says what to declare. The script starts with `readOptions()` and ends with `writeOutputs()` (`src/codegen/generator.ts`), which fails unless it is given exactly the files that the step declares. It has no scratch files: `Bun.build()` takes text in `files`. What it imports and reads is found out (`reportsReads`); the files of a tree that it lists are `inputs`, from a pattern in `glob-sources.ts`. It runs with `cfg.jsRuntime`, so under node and bun, unless the step says `needsBun`. Everything that includes or links an output waits for the script, so a slow one should not read what people edit all day: have a fast step write down what it found, and only that is the input (`emitBuiltinsTable`). Call it from `emitCodegen()` and add outputs to the right `CodegenOutputs` group (`rustInputs` if the Rust build reads it (the `include!`d generated `.rs` files) — `cppSources` if it's a `.cpp` to compile, `cppHeaders` if it's a header. `emitCodegen()` builds `cppAll` from those groups at the end, so do not push to it). A type declaration `src/js/builtins.d.ts` references goes in `cfg.typesDir` and the `generatedTypes` group. The functions take `CodegenFields`: a config field a generator newly reads is added to that `Pick` and must be one `resolveBase()` can decide without a native tool.

**Add a rule** — add its name to `ruleVars` in `graph.ts` with the `$variables` its text reads and to `ruleLane` in `timings.ts`, and `n.rule()` it in the module's `registerXxxRules()`. `n.build({ rule, vars })` is typed by the table, and configure fails if the table and the rule's text disagree. Text that needs other variables on some platform is another rule (`pch` / `pch_msvc`).

**Add a Config field** — add to `Config` interface and `PartialConfig` in `config.ts`, resolve in `resolveConfig()`. Add its entry to `configFlags` in `build.ts`: every `PartialConfig` field is a `--<field>` flag, and tsc fails without one.

**Add a profile** — one entry in `profiles.ts`. Copy `debug` or `release-asan`.

## Build flow: `bun run build` → binary

### Phase 0 — Entry (`scripts/build.ts`)

1. Parse CLI: `--profile=<name>`, `--<field>=<value>` overrides, `--target=<name>`, `-j`/`-v`/`-k`, bare positionals = exec args for built binary.
2. Windows: re-exec inside VS dev shell if `VSINSTALLDIR` unset (provides PATH/INCLUDE/LIB for msbuild, which builds a local WebKit's ICU).
3. `configOf()` (steps 1 and 2 below), `validateBunConfig(cfg)`, lock the build directory, `provision()` (a missing SDK or sysroot), `configure()` (the rest), `graph.writeFiles()`.

### Phase 1 — Configure (`configure.ts`)

1. `resolveToolchain()` — find clang/ar/lld/strip/cmake/cargo/bun/esbuild. Version-checked where it matters; paths stored on `Toolchain`.
2. `resolveConfig(partial, toolchain)` — produce the flat `Config`. Detect host, derive all target booleans, compute paths, read package.json version + git sha. Fails if clang's LLVM and rustc's LLVM are not the same major version: the link reads LLVM bitcode from both compilers. So the pinned LLVM (`pins.llvm.version`) and the nightly in `rust-toolchain.toml` move together.
3. `checkWorkarounds(cfg)` — fail early with clear errors.
   - `generateCargoConfig(n, cfg)` — the repo-root `.cargo/config.toml` (git-ignored) with the per-target `linker = ` from the discovered `cfg.hostCxx`. Advisory only for `bun bd` (the rustc edges pass `-C linker` themselves); it's there for `cargo build`/`cargo check`/rust-analyzer run directly.
4. `globAllSources()` — one filesystem snapshot of all `.cpp`/`.c`/`.rs`/codegen-input globs.
5. `new Graph({buildDir})` + `registerAllRules(n, cfg)` — register every rule template.
6. `emitBun(n, cfg, sources)` — assemble the build graph (see Phase 2).
7. `n.default([...])`, and `compile_commands.json` (for clangd/LSP).

Steps 5 to 7 are what runs again, in the middle of a build, when a file the graph follows from changes.

### Phase 2 — emitBun (`bun.ts::emitBun`)

For `mode: "full"` (the normal case):

1. **Codegen** — `emitCodegen(n, cfg, sources, engine)` emits ~20 generation steps (bindgen, bundled modules, LUTs). Returns grouped outputs.
2. **Rust** — `emitRust(n, cfg, {...})` emits one rustc edge per crate and returns the crates' rlibs, `bun_runtime`'s and std's included, which the link takes beside the C/C++ objects (after resolving the vendored path deps, lolhtml and rust-argon2). cargo plans, we execute: the `rust_plan` edge runs `cargo build … --unit-graph` + `cargo metadata` for exactly the arguments `cargoBuildInvocation()` computes and writes `rust-target/plan.json`; the graph follows from that file, so a new plan (lockfile/manifest/toolchain change) makes it again. `rust/units.ts` turns each unit into a rustc argv/env (cargo's rules, transcribed and diffed against `cargo -vv`), written to `rust-target/units/<crate>-<hash>.json`; `rust/emit.ts` emits the edges; `rust/run.ts` executes them. Every edge is one process from start to exit, and a crate is one edge: one rustc with the `.rlib` and the `.rmeta` as outputs. Dependent libraries name only the `.rmeta`, which rustc writes long before it has generated code; it is an early output of the edge: `rust/run.ts` announces it when rustc reports the file written, and dependents start while rustc goes on — cargo's pipelining. Build scripts are a compile edge plus a `rust_build_script` run edge whose parsed directives (`output.json`, written only when changed) feed the package's rustc edges. A Windows target has a second graph built the same way, under `rust-target/shim/`: the `.bin/` launcher (`src/install/windows-shim`), planned with `--profile shim` and `-Zbuild-std`, with a `bin` root that `run.ts` also writes to `<codegenDir>/bun-shim-impl.exe`, where `bun_install` embeds it from (every edge of that package waits for it). Codegen and Rust are emitted before the deps on purpose: with no log (every CI build) ties go by emission order.
3. **Deps** — loop `allDeps`, call `resolveDep(n, cfg, dep)`. Each emits fetch → direct cc/cxx edges, or prebuilt download. Collects objects, lib paths, include dirs, outputs.
4. **Flags** — `computeFlags(cfg)` evaluates flag tables → cflags/cxxflags/defines/ldflags/stripflags.
5. **PCH** — compile `root-pch.h` → PCH.
6. **Compile** — loop sources, `cxx()`/`cc()` per file.
7. **Link** — `emitShims(n, cfg)` for platform workaround dylibs, then `link(n, cfg, exeName, objects, {libs, flags})`.
8. **Post-link** — strip (release only), dsymutil (darwin release only).
9. **Checks** — validations of the link edge (`--target=check` names them too), all static except the first: `<exe> --revision` (load-time failures; only when the host can run the target), `verify-binary.ts binary` (exported symbols vs the lists in src/, exact NEEDED/dylib/DLL set and glibc/FBSD symbol-version ceilings, forbidden imports, static-initializer allowlist, miscompiled weak references on Windows arm64, symbols that must not be defined (code that only the AoT compiler's tests call; not checked in a build with assertions), W^X / nx-stack / PIE / DllCharacteristics, debug-info shape — expectations in `binary-expectations.ts`), and `verify-binary.ts duplicates` (no symbol strongly defined by two link inputs). Only CI fails on a finding: local builds (`cfg.ci` unset), and ASan and debug builds in CI, run the two scans with `--warn-only` (`binaryChecksWarnOnly` in `bun.ts`) — same report, the step passes.

CI's `build-bun` step builds the same graph (`ci-build` profile: release, `vendor/jsc`); `build.ts` then packages and uploads the zips.

**No crate is a final Rust artifact.** `bun_runtime` is a library like the rest and bun's link takes the rlibs, so what rustc decides only when _it_ links is decided here: the allocator marker `__rust_no_alloc_shim_is_unstable_v2` is defined in `src/global_allocator/lib.rs` (the allocator itself comes from `#[global_allocator]` there, the error handler from std), and `rust.ts` leaves the panic runtime the profile does not use (`panic_unwind` under `panic = "abort"`) out of the link. Release Rust is bitcode in the rlibs (`-C linker-plugin-lto`) and lld optimises it, together with the C++ where cross-language LTO is on.

### `mode: "codegen"` — the code generators alone

`--mode=codegen` configures a graph of the codegen steps only, default target `codegen`, for what needs their outputs and no binary. It has a build directory of its own (`build/debug-codegen`): its graph has no native edges in it. `bun run build:types` (`--mode=codegen --target=generated-types`) is what `lint.yml` runs before typechecking `src/js`.

**`build/types/` (`cfg.typesDir`)** holds the type declarations `src/js/builtins.d.ts` references: `generated.d.ts`, `ErrorCode.d.ts`, `WebCoreJSBuiltins.d.ts`, `Bindgen.d.ts`. They are made from source alone (byte-identical between debug and release), so they do not live under a profile's build directory: every profile's graph declares the same files there, the way a dep's `vendor/<name>/.ref` is, and any build keeps them current for the editor. They are declared outputs of the edges that write them (`CodegenOutputs.generatedTypes`, target `generated-types`), so the build regenerates one that is deleted or whose edge inputs changed. `src/runtime/bake/generated.ts` (the dev server's message enums, which the bake project imports) is in the same target, written by an edge of its own.

It is configured by `configureCodegen()`, not `configure()`, and resolves a `CodegenConfig`, not a `Config`:

- `resolveJsToolchain()` looks for bun and the root install's esbuild. No compiler, linker, cmake or cargo is looked for, no SDK or sysroot is fetched, and `.cargo/config.toml` is not written.
- `CodegenFields` (`config.ts`) is the `Pick` of `Config` the generators read, and `codegen.ts` takes that type, so a generator that starts reading a native tool does not compile.
- `resolveBase()` decides the build type, the paths, the JavaScript tools and what `build_options.rs` is generated from, for both `resolveConfig()` and `resolveCodegenConfig()`.

### Phase 3 — Execute

- **CI:** collapsible log groups, compiler errors parsed into Buildkite annotations (`reportBuildFailure`), upload/download artifacts.
- **Local:** on a terminal, one status line naming the command that last started or ended; the rules with `stream` (fetches, WebKit's generators, the checks of the executable) print as they go, the others when they end. If positionals given, nothing is printed unless a command fails, and the built binary is exec'd with them.

## Module inventory

| File                           | Owns                                                                                                                                                                    |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `build.ts` (parent dir)        | CLI entry — parse args, call configure, run the graph, optionally exec                                                                                                  |
| `configure.ts`                 | `configure()` — toolchain → config → graph; `configureCodegen()` for `mode: "codegen"`                                                                                  |
| `config.ts`                    | `Config`/`PartialConfig`/`Toolchain`/`Host` types, `resolveConfig()`; `CodegenFields`/`CodegenConfig`, `resolveCodegenConfig()`                                         |
| `profiles.ts`                  | Named `PartialConfig` presets + `getProfile()`                                                                                                                          |
| `tools.ts`                     | Tool discovery: `findTool()`, `resolveLlvmToolchain()`, version parsing, `checkImageTools()`                                                                            |
| `flags.ts`                     | Flat flag tables, `computeFlags()`, `computeDepFlags()`, `computeCpuTargetFlags()`                                                                                      |
| `graph.ts`                     | `Graph` — rules, edges, pools; expands commands                                                                                                                         |
| `execute.ts`                   | `build()` — what is out of date, in what order, running it                                                                                                              |
| `build-log.ts`                 | `.build-log`: what ran, on what, and when                                                                                                                               |
| `depfile.ts`                   | Depfiles and `/showIncludes`                                                                                                                                            |
| `report-reads.ts`              | Loaded in front of a generator, to write its depfile                                                                                                                    |
| `progress.ts`                  | What a build prints                                                                                                                                                     |
| `lock.ts`                      | One build of a build directory at a time                                                                                                                                |
| `inspect.ts`                   | The `-t` tools                                                                                                                                                          |
| `timings.ts`                   | `--timings`: where a build directory's time went, from the log and the graph: the report, and `timings.html`, the same as a chart                                       |
| `rules.ts`                     | `registerAllRules()` — calls each module's `registerXxxRules()`                                                                                                         |
| `compile.ts`                   | `cc`/`cxx`/`pch`/`link`/`ar` + `registerCompileRules()`                                                                                                                 |
| `unified.ts`                   | WebKit-style unified-source bundling, `generateUnifiedSources()`                                                                                                        |
| `cmake.ts`                     | Reads file lists out of a project's CMake files without cmake: `parseCMake()`, `evaluateCMake()` (deps/webkit.ts, local mode)                                           |
| `source.ts`                    | `Dependency` types, `resolveDep()`, fetch/configure/build emission                                                                                                      |
| `codegen.ts`                   | Code generation steps, `emitCodegen()`, `CodegenOutputs`                                                                                                                |
| `rust.ts`                      | Rust step entry: target/rustflags/env (`cargoBuildInvocation()`), `emitRust()`, the Windows shim's plan, cross-compile matrix                                           |
| `rust/plan.ts`                 | `cargo --unit-graph` + `cargo metadata` + `rustc --print` → `rust-target/plan.json` (build-time CLI and the types configure reads)                                      |
| `rust/units.ts`                | Plan → per-unit rustc argv/env/outputs (cargo's command-line rules), unit manifests                                                                                     |
| `rust/emit.ts`                 | `rust_plan`/`rust_rustc`/`rust_build_script` rules and edges                                                                                                            |
| `rust/run.ts`                  | Build-time driver for one unit: rustc with build-script-derived flags and a depfile, or the build-script protocol                                                       |
| `rust/toml.ts`                 | TOML reader for the `[lints]` tables cargo's JSON doesn't export                                                                                                        |
| `rust/cargo-env.ts`            | cargo conventions shared by configure and the build-time driver: build-script `output.json` shape, `envify`, dylib path variable                                        |
| `cargo-config.ts`              | Generates the git-ignored `.cargo/config.toml` (per-target `linker` from `cfg.hostCxx`)                                                                                 |
| `bun.ts`                       | `emitBun()` — assembles deps+codegen+rust+compile+link                                                                                                                  |
| `shims.ts`                     | Platform/toolchain workaround dylibs, `emitShims()`                                                                                                                     |
| `workarounds.ts`               | Self-obsoleting workaround registry, `checkWorkarounds()`                                                                                                               |
| `macos-sdk.ts`                 | Which macOS SDK, and its download: for cross-compiles, and on a Mac for LTO unless `--webkit=local`                                                                     |
| `features-json.ts`             | Host-side `features.json` for cross lanes — `parsePackedFeaturesList()`, `crossFeaturesJson()`                                                                          |
| `darwin-allocator.ts`          | The allocation functions that the macOS executable replaces                                                                                                             |
| `depVersionsHeader.ts`         | Generates `bun_dependency_versions.h` and `bun_webkit_version.c` for `process.versions`                                                                                 |
| `buildOptionsRs.ts`            | Generates `build_options.rs` (`bun_core::build_options`) from `Config`                                                                                                  |
| `jsonByteClass.ts`             | Generates `json_byte_class.{h,rs}` — the JSON byte classification shared by the SIMD kernel and the Rust scalar indexer                                                 |
| `xmlByteClass.ts`              | Generates `xml_byte_class.{h,rs}` — the XML byte classification shared by the SIMD kernels and the Rust scalar indexer                                                  |
| `shell.ts`                     | `quote()`/`unquote()`/`slash()` — shell escaping for commands                                                                                                           |
| `fs.ts`                        | `writeIfChanged()`                                                                                                                                                      |
| `error.ts`                     | `BuildError` with hint/file/cause, `assert()`                                                                                                                           |
| `download.ts`                  | `downloadWithRetry()`, archive extraction                                                                                                                               |
| `winsysroot.ts`                | Windows MSVC CRT + SDK sysroot (xwin): validates, adds case aliases, CI fetch                                                                                           |
| `fetch-cli.ts`                 | Build-time CLI for downloads and the `forbidUndefined` symbol check                                                                                                     |
| `verify-binary.ts`             | Build-time CLI: static scans of the linked executable (exports, dynamic deps, initializers, hardening, debug info) and the duplicate-definition scan of the link inputs |
| `binary-expectations.ts`       | What each target's executable must look like for `verify-binary.ts`; serialized to `<exe>.verify.json` at configure                                                     |
| `annotations.ts`               | Compiler output from a failed step, parsed into Buildkite annotations                                                                                                   |
| `aot.ts`                       | The steps that exist for `bun compile`: removable features, the IR schema, the table of built-ins, the archive of Bun's own sources                                     |
| `aot-source-lists.ts`          | Writes and checks the lists of WebKit's `aot/`: library and test sources, include directories, exported headers                                                         |
| `aot-paths.ts`                 | Prints where this configuration finds `testaot`, `jsc`, the engine's `aot/`, the schema and the engine's half of the table: for CI steps and shells                     |
| `ci.ts`                        | CI integration — annotations, artifacts, log groups                                                                                                                     |
| `clean.ts`                     | `bun run clean` preset-based cleanup                                                                                                                                    |
| `glob-sources.ts` (parent dir) | Source glob patterns + CLI to print them                                                                                                                                |
| `ci-images/spec.ts`            | CI's machines in one file: images, version pins, locations, every tool, and the generator of the bake scripts; `bun run ci:images`                                      |
| `deps/*.ts`                    | One `Dependency` object per vendored dep                                                                                                                                |
| `deps/index.ts`                | `allDeps` array — fetch order + link order                                                                                                                              |
| `shims/*.c`                    | Platform workaround sources                                                                                                                                             |
| `trim/*.ts`                    | The trimmable link: section graph, partition by feature, layout, the trim table (`link.ts` is the entry)                                                                |
| `engine-cache.ts`              | The engine's key, and the edges that pack or unpack its archive (`ENGINE.md`)                                                                                           |
| `engine-cli.ts`                | Build-time CLI for those edges                                                                                                                                          |
| `engine-store.ts`              | The store's signed records; its URL and public keys are in `engine-store.json`                                                                                          |
| `engine-lookup.ts`             | Asks the store for a key's record                                                                                                                                       |
| `jsc-tree.ts`                  | Which of WebKit's paths `vendor/jsc` has, and its hash                                                                                                                  |
| `jsc-tests.ts`                 | `--jsc-tests=on`: TestWTF, and what `bun run jsc:test` knows of a build (`vendor/jsc/README.md`)                                                                        |

## Timings

`bun run build --timings` builds as usual, then reports where the time went (`timings.ts`) and writes `<buildDir>/timings.html`: each of the most recent builds as a Gantt chart with a lane per sort of command, the critical path outlined, and a strip of how many commands were running. Hovering a bar draws the chain of commands it waited on; clicking pins that and joins everything it held up. `--configure-only --timings` reports on the directory as it is, without building. Every CI build does the same: the report is the "Build timings" group of the step's log, and the chart is uploaded as `timings-<step key>.html`, which Buildkite serves as a page, linked from one folded "Build timings" annotation on the build page that lists every step's chart (`ci.ts` `publishTimings`). There an error in the report is printed and the build goes on; locally it fails the command. Nothing is measured for it and no second build runs: it reads what every build leaves behind.

- `.build-log` — for each command, the build that ran it, its start and end on that build's clock, and when it announced an early output (a library crate's dependents start at its `.rmeta`, long before the edge ends). A command that caused the graph to be made again ends when that is done.
- The graph — each edge's rule, pool, inputs and outputs. An edge is named the way the build prints it (the rule's `description`).

**The report describes the build directory, not one invocation**: for every edge, the last time it ran. It reads the same after a build that had nothing to do, and it is all the log keeps once it is compacted. Totals per rule, the slowest edges and the critical path come from that. The critical path is computed (longest chain through the graph, each edge taking what it last took and starting when its inputs exist), so it does not depend on which run built what; it is what a build of everything takes with every core free. What exists only within one build — stretches with few commands running, how long commands were queued after their inputs existed (per pool) — is reported for the last build, the one build nothing can have overwritten part of. The page and the report use the same words for the same things: `total` is the last build's time, `queued` is how long a command sat ready before it started.

**Why an edge is slow** is the compilers' to say, and costs a rebuild: `--time-trace=on` adds `-ftime-trace` to bun's C++ (a `.json` beside each `.o`) and `-Z time-passes` to every rustc (`run.ts` records the passes in `<output>.phases.json`; the flag is not a rustflag, so crates keep their hashes). The report shows the largest phases under each slow edge, and the chart shows them on hover.

## CI machine images (`ci-images/`)

What is on CI's build and test machines, and the generator of what bakes them. `ci-images/spec.ts` is also where the versions this build system uses are written (LLVM, Node.js, xwin and the Windows SDK, the macOS SDK, the Android API level, FreeBSD): `tools.ts`, `deps/nodejs-headers.ts`, `winsysroot.ts`, `macos-sdk.ts` and `config.ts` import them from `pins`, and the sysroot and download-cache lookups import where things are from `locations`. `findLlvmTool()` accepts only the pinned LLVM release series on every machine, and on a Buildkite agent `checkImageTools()` compares `bun`, `cmake`, `clang` and `node` with their pins exactly. How the images work and how to change them: `ci-images/CLAUDE.md`.

## Key types

**`Dependency`** (`source.ts`) — `{name, source, patches?, fetchDeps?, build, provides, enabled?, versionMacro?}`. The `source`/`build`/`provides` fields are functions of `Config` so they vary per-target. `Source` variants: `github-archive`, `local`, `in-tree`, `prebuilt`. `BuildSpec` variants covered in Goals above.

**`Graph`** — Accumulates rules/edges/pools/defaults. A file is its absolute path, however an edge, a depfile or the command line spelled it; commands name it from the build directory.

## registerXxxRules vs emitXxx

A rule has to be defined before an edge references it. Hence:

1. `registerXxxRules(n, cfg)` — each module registers its rules. Called once via `registerAllRules()`.
2. `emitXxx(n, cfg, ...)` — each module emits build edges.

Why not auto-register in emit functions? Some rules are shared (`cxx` used by both `bun.ts` and `source.ts`). Explicit registration keeps "which rule lives where" clear.

## Gotchas

**Dep order in `allDeps` matters.** `fetchDeps: ["X"]` means X must come first (its `.ref` stamp node must exist). Link order matters too: static linking resolves left→right, providers after users.

**A step that succeeds prints nothing,** unless it used the network, checked the executable or has a warning. Statistics go behind `VERBOSE=1`.

**`isExecutable` must check `isFile()`.** `X_OK` on a directory means traversable — a `cmake/` dir in PATH would shadow the real cmake binary.

**cmd.exe quoting is partial.** `shell.ts` quote() handles spaces/special chars but NOT `%VAR%` expansion, `^` escape, `&|>` redirection. If an arg contains those, switch to powershell.

**A tool is named by path, so the build cannot see it replaced.** An LLVM upgrade behind a stable path (scoop's `current`, a Homebrew `opt/` symlink) leaves every command line unchanged. Configure writes `<buildDir>/toolchain-identity/<tool>.txt` (`tools.ts` `toolIdentities`) with what `cc`, `cxx`, `hostCc`, `nasm` and `ld` report for `--version` (for an llvm.org build: the release and the exact commit, the same on every machine), and an edge takes the file of each tool it runs as an implicit input (`toolIdentityFile(cfg, tool)`): a replaced compiler recompiles, a replaced linker only relinks. The Rust units get the same from the rustc version and commit in their hash. A new edge that runs one of those tools should name its file too. Not covered: a toolchain rebuilt in place at the same version and commit (`bun run clean`).

**`rm -rf build/` doesn't clear the cache locally.** `cfg.cacheDir` is machine-shared at `$BUN_INSTALL/build-cache` for non-CI builds (ccache, tarballs, engine archives, prebuilt WebKit); `$BUN_BUILD_CACHE_DIR` puts it somewhere else, in CI too (`--cacheDir` still wins for one build). Everything there is content-addressed or version-stamped, so a stale entry can't be hit — don't reach for `bun run clean cache` as a debugging step. If a build misbehaves, the bug is in the inputs or the graph, not the cache; nuking it just costs you a cold rebuild. CI keeps `<buildDir>/cache` so `rm -rf build/` is still a full reset there.

## Node compatibility

The build system runs under Node 25+ (configure checks the version). CI images have Node 26, and the build steps `.buildkite/ci.ts` generates run `node scripts/build.ts` (literal `node`: the steps run on a different machine from the generator).

`cfg.jsRuntime` holds the shell-ready command prefix for running `.ts` subprocesses (fetch-cli.ts, `rust/plan.ts`, the `codegen` rule) — it's `process.execPath` when bun runs configure, or `node --experimental-strip-types` when node does. The subprocesses inherit whichever runtime started the build.

**Remaining `cfg.bun` usage:** For a fully bun-optional build:

- `cfg.packageManager` — `--package-manager=npm` runs the codegen installs with npm (`npm-ci.ts`). The default is bun.
- Codegen scripts on the `codegen_bun` rule still need bun. Move a script to the `codegen` rule once it runs under node, and check that both runtimes write the same output.
- `rust/run.ts` (every rustc and build-script edge) is launched with `cfg.bun` for its startup time: it starts once per edge along a crate chain ~30 deep (bun ~20 ms, node ~80 ms). Its code uses only `node:` modules, so launching it with `cfg.jsRuntime` is a one-line change in `rust/emit.ts`.
- `cfg.esbuild` — already separate.

With those done, `cfg.bun` disappears.

## Adding a workaround

Every temporary fix for a toolchain/OS bug registers a self-obsoleting check so it can't rot silently:

1. Put the artifact under `scripts/build/shims/` (or `patches/` for source patches).
2. Emit it as a build edge from `shims.ts` (or the appropriate module).
3. Register an entry in `workarounds.ts` with an `expectedToBeFixed` predicate — configure fails with cleanup instructions once the upstream fix ships.

`expectedToBeFixed` typically checks a tool version against a threshold (e.g. `cfg.clangVersion >= "23.0.0"`). When you know exactly which release has the fix, use that. When you don't — fix merged upstream but not released yet — pick your best guess for the likely release. The check might trip on a version that turns out not to have the fix; that's okay. The error message tells the dev to bump the threshold, which takes 30 seconds. That's cheaper than leaving the check blank and the workaround living forever because nobody remembered to come back.
