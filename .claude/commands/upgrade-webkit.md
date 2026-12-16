---
description: Upgrade Bun's WebKit fork to the latest upstream version of WebKit
---

Upgrade Bun's WebKit fork (vendor/WebKit = oven-sh/WebKit) to the latest upstream WebKit.

Two modes — pick from ARGUMENTS:

- **Direct (default)**: push the merge straight to oven-sh/WebKit main. Confirm with the user before pushing.
- **Preview** (when ARGUMENTS contains `preview` or `pr`): never push to main. Open a PR on oven-sh/WebKit and use its auto-built preview release instead.

To do that:

- cd vendor/WebKit (must be a real clone with an `upstream` remote pointing at WebKit/WebKit)
- git fetch upstream
- OLD_BASE=$(git merge-base origin/main upstream/main) — save this for the changelog
- Preview mode: create a working branch (e.g. `bun/upgrade-to-<upstream-short-sha>`) instead of staying on main
- git merge upstream/main
- Fix the merge conflicts (preserve the fork's Bun-specific changes)
- Do the part of the merge that git does not show: "The ahead-of-time compiler" below, before the build
- bun run jsc:build:debug — from the bun repo root, builds just JSC (and its `jsc` shell), in bun's own build graph. File lists come from the checkout, but `scripts/build/deps/webkit.ts` restates WebKit's generator commands, compiler flags and option values by hand, and nothing checks them. Read `git diff $OLD_BASE upstream/main -- Source/cmake Source/JavaScriptCore/CMakeLists.txt Source/WTF/wtf/CMakeLists.txt Source/bmalloc/CMakeLists.txt` for changed `add_custom_command`s (→ `gen()`), compiler flags (→ `webkitFlags()`) and `WEBKIT_OPTION_*` / `SET_AND_EXPOSE_TO_BUILD` (→ `rows`), and carry them over in the bun PR
- While it compiles, in another task review the JSC commits between $OLD_BASE and upstream/main (Source/JavaScriptCore, Source/WTF, Source/bmalloc). Write up a summary in a file called "webkit-changes.md"
- bun run build:local — full Bun build with the local WebKit (same build directory and objects as the JSC build above)
- After it compiles, run some code to make sure things work: `bun run build:local -p '42'`
- Run the checks of "The ahead-of-time compiler" below, with the local build
- Add tests. `test/js/bun/jsc/webkit-upgrade-<upstream-short-sha>.test.ts` gets one case for each change that a program can see, and one for each place where the merge changed the fork's own code. Copy upstream's new `JSTests/stress` files that pass under `test/js/bun/jsc-stress/preload.js` to `test/js/bun/jsc-stress/fixtures` and list them in `jsc-stress.test.ts`: the fork's CI runs them on Linux with glibc only
- Publish the new WebKit:
  - Direct: cd vendor/WebKit, commit, `git push origin main`. The push triggers a release tagged `autobuild-<full-sha>`.
  - Preview: push the branch and open a PR on oven-sh/WebKit. CI publishes a prerelease tagged `autobuild-preview-pr-<PR#>-<first-8-chars-of-head-sha>`. (The branch has to be in oven-sh/WebKit itself: CI builds nothing for a PR from a fork.) The PR lands as a merge commit, never a squash: the next upgrade finds $OLD_BASE through the upstream parent.
- Wait until the release exists: `gh release view <tag> --repo oven-sh/WebKit`. For a push to main it is created only after ALL platform builds succeed (takes a while). A PR's release is published with the lanes that were built, even when some failed. Bun's CI downloads prebuilts from it, so don't open the bun PR before it's up.
- Read the rest of that CI run (`gh pr checks <PR#> --repo oven-sh/WebKit`, or `gh run list --repo oven-sh/WebKit --commit <sha>` for a push). The release does not wait for its `Test` jobs. They run upstream's JSTests and `testaot`, `testb3` and `testair` on the Linux lanes. `JSTests/BUN-TEST-DIFFERENCES.md` in the fork says how to sort a failing test. A lane itself can fail after its link, on a check of the finished `jsc`: the fork's `CLAUDE.md` lists those checks ("Behind the link").
- cd back to bun and update WEBKIT_VERSION in scripts/build/deps/webkit.ts:
  - Direct: the new vendor/WebKit commit sha
  - Preview: the full preview tag (`autobuild-preview-pr-...`)
- bun run pin-webkit — writes the sha256 of the release's tarballs to scripts/build/deps/webkit.sha256. Commit it with WEBKIT_VERSION, every time that changes
- git checkout -b claude/webkit-upgrade-<sha> (branch must start with `claude/` for CI)
- commit + push (without adding the webkit-changes.md file). The commit has what the ahead-of-time compiler's checks changed in bun, such as `src/codegen/builtins/data/own-properties.txt`
- create a PR titled "Upgrade WebKit to <upstream-short-sha>", paste webkit-changes.md into the description
  - Preview mode: also note in the description that WEBKIT_VERSION points at a preview build and must be bumped to the merge-commit's `autobuild-<sha>` after the oven-sh/WebKit PR merges — do that bump before merging the bun PR
- Bun's CI runs the tests of the ahead-of-time compiler (`test/aot`) on every pull request. Hold each one that fails against a recent build of `main` before you put it down to the upgrade, and list in the PR what fails only here. `test/bundler/compile-aot-size.test.ts` and `test/aot/compiler/budgets.json` have limits that only go down. When the new engine is over one, look first for the cause in the engine. A limit goes up only by hand, in the PR, with what the new engine and the engine before it measure, so that a reviewer sees it.
- delete the webkit-changes.md file

The ahead-of-time compiler (`bun build --compile --aot`). Its engine half is `Source/JavaScriptCore/aot` in the fork, and its front end is `src/aot` here. Upstream has no such folder, so the merge of upstream never conflicts in it. But it is written against upstream's code: it has its own code and descriptions for upstream's built-ins, and it calls JavaScriptCore's internals. So a merge can break it, or make a compiled program do something else than `bun run` does, where git shows nothing. `Source/JavaScriptCore/aot/README.md` in the fork explains the compiler.

Before the build, in vendor/WebKit:

- `git fetch origin` first, and `git fetch origin tag <tag>` if bun's WEBKIT_VERSION is a preview tag. Then `git log --oneline <bun's WEBKIT_VERSION>..origin/main -- Source/JavaScriptCore/aot` lists the compiler's commits that the fork's main has and bun's main has not pinned. The merge sits on top of them, so the new pin brings them too. The two halves of the compiler land together (a change to the schema under `aot/ir` needs both), so one of these commits can wait for a bun PR that is not merged yet. Name them in webkit-changes.md. When bun does not build or a test of `test/aot` fails later, look at them before you look at upstream.
- Read `git diff $OLD_BASE upstream/main -- Source/JavaScriptCore/builtins`, and note the upstream commits that change what a built-in does in C++. A compiled program gets such a change by itself only where the compiler calls upstream's code. Where the compiler has its own, make the change there too. Nothing compares these with upstream's:
  - The entry of the built-in in `aot/builtins/*.builtins.ts`: what it takes, returns, reads, writes and calls back, and how compiled code does it (`implementation`).
  - An emitter, for an entry with `b.inline(..)`: a `*Emitter.cpp` file in `aot/builtins/` or `aot/codegen/`. It writes the code of the built-in itself.
  - The compiler's own version of an upstream file in `aot/builtins/handwritten/`, for the files that `b.handwritten(..)` lists in `aot/builtins/engine-syntax.builtins.ts`. Compiled programs run it, not upstream's `builtins/<File>.js`.
  - `src/aot/prelude/` in bun: TypeScript that stands for native code of the engine in compiled programs (`Array.prototype.sort`, `indexOf` and `includes`, `Array.from`).
- Objects, closures and environments of compiled programs are cells of the fork's own types: `CompiledObjectType`, `CompiledClosureType`, `SlimClosureType`, `SlimClosureWithPropertiesType` and `CompiledEnvironmentType` in `runtime/JSType.h`. `CompiledClosureType` is inside `jsFunctionTypes`, and a compiled closure makes some of its properties only when they are asked for. Where upstream adds a fast path that goes by a range of `JSType`, or that reads properties off the `Structure` alone, check that it is right for these cells, or keep them out of it, as `JSFunction::canPerformFastEnumerablePropertyEnumeration` does.

With the local build, from the bun repo root:

- `bun run jsc:build:debug` also generates the table of built-ins from upstream's `builtins/*.js` and `aot/builtins/*.builtins.ts` (the steps `gen declarations of built-ins` and `gen the table of built-ins`). When one of them fails, its message names what to add or to take out: a new function of `builtins/*.js`, a function that an entry names and that upstream removed, an `@intrinsic` that nothing declares. No step fails when upstream removes a function from a file that has a version in `handwritten/`. WebKit's own cmake build checks less.
- Run `build/debug-local/jsc` on `vendor/WebKit/JSTests/stress/bun-aot-builtins-table.js`, with the options that the first line of that file lists and with `ASAN_OPTIONS=detect_leaks=0` in the environment. It prints nothing when the table agrees with the engine. Otherwise each line names an entry to correct: a built-in that the merge added, removed, moved or implemented another way.
- `bun run build:local --target=engine-test-programs` builds `testaot` and `jsc`, the programs that run the engine's tests, against the merged engine. `bun run build:local test test/aot/engine` runs those tests, and with them the tests in `test/aot/engine-tests` that need bun's table of built-ins. For one test, `build/debug-local/testaot run <file or folder> --show-output` shows what it printed. Set `ASAN_OPTIONS=detect_leaks=0` for that: the tests under `answers/` start the `jsc` beside `testaot`, and LeakSanitizer fails it at its exit. A debug build needs a long time for all of them. Before you put a failure down to the merge, run the same file on the engine that bun's main pins: `bun bd --target=engine-test-programs`, then `bun bd test <file>`. The fork's `Test` jobs run the engine's tests in a release build.
- `bun run build:local test/aot/run-parallel.ts test/aot/parallel/<topic>/<name>.ts ..` builds each of those programs four ways, and fails one that does not print what plain Bun prints. Run the topics that the upgrade touches. For a built-in that no program there uses, compile your own: `bun run build:local build --compile --aot <file> --outfile <exe>` has to print what `bun run build:local <file>` prints.
- `bun run build:local test test/aot/builtins/own-properties.test.ts` holds `src/codegen/builtins/data/own-properties.txt`, the own properties of every built-in object, against the new engine. With `AOT_BUILTINS_UPDATE=1` it rewrites the file. The fork has such a list for its own `jsc`, `Source/JavaScriptCore/aot/tests/host/own-properties.txt`: a property that upstream adds or removes changes both.

Things to check for a successful upgrade:

- Did Source/JavaScriptCore/runtime/JSType.h change? The enum values must align with Bun's mirror in src/jsc/JSType.rs.
- Do JavaScriptCore or WTF call ICU in another way (functions, arguments, number skeletons, pattern letters), or did icu/source.json change? src/icu has only what is called: see src/icu/README.md.
- Were there any changes to the WebCore code generator? If there are C++ compilation errors, check for differences in the generated reference code in vendor/WebKit/Source/WebCore/bindings/scripts/test/JS/
- If the merge touched the fork's .github/workflows or .github/scripts/lanes.mjs (the lanes and their names), the release tarball names must still match prebuiltSuffix() in scripts/build/deps/webkit.ts
