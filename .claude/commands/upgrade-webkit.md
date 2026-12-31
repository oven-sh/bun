---
description: Merge upstream WebKit into vendor/jsc
---

Merge upstream WebKit into `vendor/jsc`, up to the commit in ARGUMENTS (its full id) or else `main`. Read `vendor/jsc/README.md` first. No clone of WebKit is needed.

- `git checkout -b claude/webkit-upgrade-<upstream-short-sha>` (the branch must start with `claude/` for CI)
- `bun run jsc:merge <commit>`. Keep what it prints: a `git log` of upstream's commits to the engine, and a `git diff` of its CMake files. Any other `git show` or `git diff` of upstream works in the same repository
- Resolve the conflicts, preserving Bun's changes, and commit. What Bun's code needs in order to follow goes in further commits
- If upstream changed offlineasm or another Ruby generator (bytecodes, Air opcodes, preferences), make the same change in its TypeScript port. The build runs only the ports, so a change to the Ruby merges without a conflict and does nothing
  - See what changed: `git diff origin/main... -- 'vendor/jsc/Source/JavaScriptCore/*.rb' 'vendor/jsc/Source/JavaScriptCore/*.erb' vendor/jsc/Source/JavaScriptCore/Scripts/postprocess-asm vendor/jsc/Source/WTF/Scripts/GeneratePreferences.rb vendor/jsc/Source/WTF/Scripts/GenerateAtomStrings.rb ':!*/BytecodeList.rb'` (`BytecodeList.rb` is read as it is)
  - Port all of it: `offlineasm/x86.rb` → `offlineasm/x86.ts`, and so on (`vendor/jsc/README.md` lists the ports)
  - `bun vendor/jsc/Tools/Scripts/compare-jsc-generators.ts` (needs `ruby`) has to pass: `jsc:test` runs it too. It does not replace reading the diff, because it misses an instruction that nothing uses yet
- Read the `git diff` of the CMake files. File lists come from `vendor/jsc`, but `scripts/build/deps/webkit.ts` restates the rest by hand, and nothing checks it: `add_custom_command`s (→ `gen()`), compiler flags (→ `webkitFlags()`), `WEBKIT_OPTION_*` / `SET_AND_EXPOSE_TO_BUILD` (→ `rows`), and the sources of the programs in `shell/CMakeLists.txt` (→ `jscPrograms()`). TestWTF's flags are in `scripts/build/jsc-tests.ts`
- `bun run jsc:build:debug` builds only the engine and its `jsc` shell
- While it compiles, in another task review the commits of that `git log`, also for what breaks Bun's changes (above all `aot/`) without a conflict. Write a summary in `webkit-changes.md`
- `bun run build:local -p '42'` builds Bun from the same objects, and runs it
- `bun run jsc:test --quick`. The last section of `vendor/jsc/JSTests/BUN-TEST-DIFFERENCES.md` says what to do with a test that fails. If the runner misses a file, upstream has moved it or added a collection: see `tests` in `scripts/build/jsc-tree.ts`
- Add tests. `test/js/bun/jsc/webkit-upgrade-<upstream-short-sha>.test.ts` gets one case for each change that a program can see, and one for each place where the merge changed Bun's own code in the engine. Copy upstream's new files in `build/jsc-tests/JSTests/stress` that pass under `test/js/bun/jsc-stress/preload.js` to `test/js/bun/jsc-stress/fixtures` and list them in `jsc-stress.test.ts`: CI runs JSTests on Linux with glibc only. Copy upstream's edits to the fixtures that are there already: `git -C <repository> diff --no-renames --name-only <from> <to> -- JSTests/stress JSTests/wasm/stress`, with the repository and commits of the printed `git log`, names the files that changed
- Commit and push, without `webkit-changes.md`
- Create a PR titled "Upgrade WebKit to <upstream-short-sha>" with `webkit-changes.md` as its description, and delete the file

Leave `WEBKIT_VERSION` alone. It is the release of oven-sh/WebKit that `--webkit=prebuilt` downloads, which does not get this merge. To take a merge that was made in the fork instead, replace `jsc:merge` with `bun run jsc:import <clone> <version> --upstream=<commit>` and `bun run pin-webkit`.

Things to check for a successful upgrade:

- Did Source/JavaScriptCore/runtime/JSType.h change? The enum values must align with Bun's mirror in src/jsc/JSType.rs.
- Do JavaScriptCore or WTF call ICU in another way (functions, arguments, number skeletons, pattern letters), or did icu/source.json change? src/icu has only what is called: see src/icu/README.md.
- Were there any changes to the WebCore code generator? If there are C++ compilation errors, check upstream's diff of the generated reference code in Source/WebCore/bindings/scripts/test/JS/
