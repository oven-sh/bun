# JavaScriptCore

The part of [WebKit](https://github.com/WebKit/WebKit) that Bun is built from, with Bun's changes, at WebKit's own paths. `upstream.json` names the upstream commit that was last merged, and `scripts/build/jsc-tree.ts` says which paths belong here.

- `Source/` and `icu/` are the engine.
- `JSTests/`, `LayoutTests/` and `Tools/` have **only the files that differ from upstream's**. They are not part of the engine's hash.

The commands below need no clone of upstream. They fetch what they read (70 MB for the tests) into `webkit-upstream` in the build cache, from `$BUN_WEBKIT_REMOTE` if it is set. The commit in `upstream.json`, and one given to `jsc:merge` or `--upstream`, must be on that remote's `main`. `jsc:apply` takes any commit, a fork's too: read what it stages.

## Tests

```sh
bun run jsc:test                          # everything, on a release build: about 20 minutes on 16 cores
bun run jsc:test stress/big-int           # the JSTests whose names match, in every mode
bun run jsc:test --quick --suite=JSTests  # all JSTests, in a few modes
bun run jsc:test --suite=TestWTF HashMap
bun run jsc:test --profile=debug promise  # with assertions. Takes any --option=value of scripts/build.ts
```

It needs perl, ruby, python3 and make, and does not run on Windows. It puts upstream's tests and the ones here together in `build/jsc-tests`, where edits are overwritten, and logs to `build/jsc-tests/logs`.

- **Add a test:** put it in `JSTests/stress/`.
- **Change one of upstream's:** copy it from `build/jsc-tests` to the same path here. Say what upstream expects in a `// Bun:` comment (`// TODO(bun):` for a known gap), and list the file in [`JSTests/BUN-TEST-DIFFERENCES.md`](JSTests/BUN-TEST-DIFFERENCES.md).
- **Delete one of upstream's:** add it to `deletedTests` in `upstream.json`.
- **A test fails:** read `BUN-TEST-DIFFERENCES.md` first. A failure that matches nothing there is a bug in the engine.

CI runs them for a pull request that changes the engine, its tests or how it is built (`affectsJscTests()`), and for `[jsc tests]` in a commit's subject:

| Step          | For                                     | What                                                          |
| ------------- | --------------------------------------- | ------------------------------------------------------------- |
| `jsc-build`   | Linux x64 and arm64, plain and hardened | Links the programs, then `--suite=checks`                     |
| `jsc-test`    | The same four                           | The other suites                                              |
| `jsc-symbols` | Every target that ships, except Windows | `--symbols` on `bun-profile`                                  |

None of these has assertions. A harmless row of "structures decoded behind calls" goes in `Tools/Scripts/aot/structures-decoded-behind-calls-expected.txt`, with its reason.

## Generators

The build runs TypeScript ports of upstream's Ruby generators. Under `Source/JavaScriptCore` they are `offlineasm/*.ts`, `generator/*.ts`, `b3/air/opcode_generator.ts`, `Scripts/generate-web-preference-options.ts` (for WTF's `GeneratePreferences.rb`) and, for GCC, `Scripts/postprocess-asm.ts` and `Scripts/resolve-asm-file-conflicts.ts`. Under `Source/WTF` it is `Scripts/GenerateAtomStrings.ts`, which reads only as much of YAML as `wtf/text/AtomStrings.yaml` uses.

The Ruby stays, so that upstream's changes merge. **A change to it does nothing until it is made in the `.ts` too**, except in `bytecode/BytecodeList.rb` and the `DSL::types` of `generator/main.rb`, which are read as data. `bun vendor/jsc/Tools/Scripts/compare-jsc-generators.ts` (needs `ruby`, no build) fails where their outputs differ, and so does `--suite=checks`. Neither compares the ARM64E, RISCV64 and C_LOOP backends or the two scripts for GCC.

## Upstream

```sh
bun run jsc:merge <commit>              # merge upstream up to a commit (its full id), or `main`
bun run jsc:apply <commit>              # cherry-pick one upstream commit
bun run jsc:apply <clone> main..topic   # cherry-pick from a clone of WebKit, or of a fork
bun run jsc:patch main..HEAD > a.patch  # commits of this repository, for `git apply` in WebKit
```

`jsc:merge` and `jsc:apply` stage a three-way merge and commit nothing. Resolve conflicts as usual, or give up with `git reset --merge`. The next merge starts from `upstream.json`, so the result can be squashed.

`Source/cmake` is not here: `scripts/build/deps/webkit.ts` restates it by hand, and both commands print the diff to carry over. [`upgrade-webkit.md`](../../.claude/commands/upgrade-webkit.md) has the whole procedure.

After an upstream merge, `bun vendor/jsc/Tools/Scripts/aot/check-function-rows-of-static-tables.ts` (no build; also in `--suite=checks`) names each method that upstream has moved from `finishCreation()` into a static table, where the first read adds it.

## oven-sh/WebKit

Only `--webkit=prebuilt` uses the fork. Changing `WEBKIT_VERSION` by hand changes no other build, so a lint refuses it.

```sh
bun run jsc:import <clone> <version>    # merge the fork's changes since the last import, and set WEBKIT_VERSION
bun run jsc:export <clone> <branch>     # a branch in the clone: that version plus the changes here
```

If the fork has merged upstream since, name that commit with `jsc:import --upstream=<commit>`. An export after a `jsc:merge` lacks what upstream changed outside of this directory, so merge the same commit in the fork.

If you worked in the fork:

- **A clone at `vendor/WebKit`** is left alone, and no build reads it by default. To build it, run `BUN_WEBKIT_PATH=vendor/WebKit bun run build:local`.
- **`$BUN_WEBKIT_PATH` in your shell's profile** makes `build:local` and `jsc:build` compile that clone, without your edits here. The AoT tests and tools read and write that clone too. Unset it.
- **An unmerged branch** moves here with `bun run jsc:apply <clone> origin/main..<branch>`.
- **A preview build** still works with `bun bd --webkit-version=<tag>`.
- **The prebuilt** lacks what was changed only here. Once Bun depends on such a change, `--webkit=prebuilt` needs a `jsc:export`, a new release of the fork, then `jsc:import` and `pin-webkit`.
