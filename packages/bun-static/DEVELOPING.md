# Working on the static tier

Read [DESIGN.md](DESIGN.md) first. [README.md](README.md) has the results and the known limits.

## Where the code is

It is on a branch of the same name in two repositories. Neither has a pull request.

| Repository     | Branched from | Changes                                                                                                                   |
| -------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------- |
| oven-sh/bun    | `b05d24ecf`   | This package. The runtime: `src/jsc/bindings/static_tier` and `BunStaticTier*`. Startup: `src/runtime/cli/static_tier.rs` |
| oven-sh/WebKit | `ad69458b4d`  | `Source/JavaScriptCore/aot/image/AOTStaticCode.{h,cpp}`                                                                   |

A few changes affect programs that do not use the tier, and could land alone:

- Bun: wider array checks in `child_process`, `util`, `fs.writev` and `Bun.Archive`.
- WebKit: `apply` and `for...in` on a subclass of `JSArray`, and a debug assertion in BigInt arithmetic.

## Build

The pinned WebKit lacks `AOTStaticCode.h`. So use a `-local` profile. **Any other, `bun bd` included, builds a Bun with no static tier, under which `static.test.ts` skips every test.**

```sh
# In the repository's root, with both branches checked out.
export BUN_WEBKIT_PATH=<WebKit>
bun scripts/build.ts --profile=release-local --build-dir=build/tier
export PATH=$PWD/build/tier:$PATH # `bun` is that build from here on.
bun --static-tier --describe | head -1
(cd test && bun install) # The packages that the benchmarks use.
cd packages/bun-static && bun install
```

Changes to this package need no rebuild. Changes to C++ do.

- For benchmarks, add `--lto=on` and use another build directory.
- For a debug build, use `--profile=debug-local --build-dir=build/debug`.
- For ARM64 from x64, use `--arch=aarch64 --build-dir=build/tier-arm`, with `LINUX_GLIBC_SYSROOT` set to a sysroot that has the aarch64 headers and
  libraries of glibc, libstdc++ 13 **and ICU**. The repository's own sysroot lacks ICU.
- **Before measuring memory, link ICU statically.** In `scripts/build/bun.ts`, replace `"-licudata", "-licui18n", "-licuuc"` with
  `"-l:libicui18n.a", "-l:libicuuc.a", "-l:libicudata.a"`, and do not commit that. With the shared one, Bun starts with 60 MB more.

## Test

All but the first compare with plain Bun only. Times are for 16 cores.

| Command                                                                | Covers                                                                    | Time                |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------- | ------------------- |
| `bun test --timeout 120000 ./test/static.test.ts`                      | Each feature and fixed bug                                                | 2 minutes           |
| `bun test/fuzz.ts 0 200 graph`                                         | Random programs. Also `weak`, `keys`, `strings`, `numbers` and `patterns` | Under a minute each |
| `bun test/corpus.ts out.json $(cat test/known-failures.txt)`           | Programs that abort or differ today                                       | 1 minute            |
| `bun test/corpus.ts out.json odd`                                      | Half of `test/aot/parallel`. Also `even`                                  | Tens of minutes     |
| `bun test/corpus.ts out.json $(bun test/libraries.ts <directory> odd)` | npm packages                                                              | 5 minutes           |
| `bun test/packages.ts <directory>`                                     | More packages                                                             |                     |
| `bun test/inputs.ts <directory> odd`                                   | Signatures, on inputs that they were not written for                      |                     |
| `TEST262=<WebKit>/JSTests/test262 bun test/test262.ts out.json 0`      | An eighth of test262                                                      | 25 minutes          |

- The corpus and test262 have failures, so compare the outcomes before and after a change. `test/known-failures.txt` is from the 4,451 programs that were run last, and the rest of the corpus has more.
- **A program that goes to AOT whole always passes**, and an exception in the compiler causes that too. Watch that count.
- **A test without input runs during the build.** Make its values depend on `process.argv.length`.
- After a change to C++, run `static.test.ts` with a debug build too (`--timeout 1500000`, about 50 minutes), and on ARM64. Run a debug executable under `setarch -R`.

## Measure

```sh
# Programs that the compiler was tuned on.
JETSTREAM=<WebKit>/PerformanceTests/JetStream2 bun bench/run.ts --variants aot,static,signed npm-a npm-b # or own, classic
# Packages without signatures.
bun bench/libraries.ts <directory> odd
```

Both need a C compiler (`CC`) for `bench/measure.c`, and about 20 GB of disk.

Results on tuned programs have not carried over to others, so keep a set aside before each round of work:

| Set                                                                         | State                                                                                                                           |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `bench/`, `test/packages.ts`, `test/libraries.ts even`, `test/aot/parallel` | Used for development                                                                                                            |
| `test/libraries.ts odd`                                                     | Not tuned on, but their failures have been read, and 14 are in `test/packages.ts` too                                           |
| `test/libraries.ts later`                                                   | **These programs have never been compiled**, though some share dependencies with the others. Keep them for the next measurement |

## Debug

| Question                                                              | Tool                                                                                                     |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Why did it go to AOT?                                                 | The build's note. `--strict` lists what is unsupported                                                   |
| Where does run time start, where do types mix, why is a class cyclic? | `--explain`. Add `--strict --allow-traps` if it goes to AOT whole                                        |
| Did the engine start?                                                 | `BUN_STATIC_STATS=1`                                                                                     |
| Is it a memory error?                                                 | `--check`. "Reached code that was inferred to be dead" means a type is too narrow                        |
| Which optimization is wrong?                                          | `--without` with `values`, `stack`, `borrow`, `regions`, `integers` or `patterns`                        |
| What was generated?                                                   | `--keep <directory>` writes `program.b3`, `perf.map` and the engine's program                            |
| Where is the time?                                                    | `perf script -F ip`. Look up addresses from `0x58000000` in `perf.map`, and those below in `bun-profile` |

## Extend

- **A built-in:** `implement` or `__native` in `runtime/`. For a host API, add it to `HOST`, handle the ordinary input, and leave errors to `ask`. `test/hosts` has randomized comparisons to copy.
- **A C++ function:** write it in `static_tier/`, list it with its effects in `RUNTIME_FUNCTIONS` of `layout.h`, give it a type in `src/natives.ts`, and call it as `$c_name`.
  Those effects only reach B3. If it keeps, overwrites or releases a reference, see invariant 9 of DESIGN.md.
- **An instruction:** add it to `#transfer` in `src/infer.ts` and `#operation` in `src/emit.ts`. If it stores, keeps an operand or throws, `written` and `src/ownership.ts` have to know.

After any change to the prelude, check that lodash, yaml, graphql and js-yaml still build statically. They are the first to exhaust inference, and the first three already do without their signatures.

```sh
bun bench/run.ts --variants signed --runs 1 lodash yaml graphql js-yaml
```

## Open work

### 1. Programs that go to AOT whole

These are the first obstacles in packages of `test/libraries.ts`. Most have another behind it.

| Cause                                                           | Packages                                                                                                                                                            | Approach                                                                     |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Class fields with computed keys                                 | lru-cache, minipass                                                                                                                                                 | Accept a key that is a build-time constant (`classFields` in `src/lower.ts`) |
| A missing built-in brings in the engine, and inference gives up | whatwg-url and oniguruma-to-es (`new TextDecoder`), clone-deep (`new Number`), jsonschema (`node:url`), xmlbuilder and rrweb-cssom (array methods on other objects) | Implement it, or give engine calls typed results                             |
| The paths to the engine are themselves the cause                | color and sprintf-js, which build with `--strict`                                                                                                                   | Find the call that inference cannot rule out                                 |
| Any symbol key on an array is refused                           | json-parse-even-better-errors                                                                                                                                       | Refuse only well-known symbols (`changesProtocol`)                           |
| Initialization reads the environment or the terminal            | minimatch, pretty-format, nopt, ignore, chalk, jest-diff, jsonwebtoken                                                                                              | `--assume-env` covers some. Postpone stores to properties too                |
| Initialization uses a stand-in                                  | argparse and debug (`util.deprecate`), iconv-lite and xml2js (copying a module's constants)                                                                         | Provide them during the build                                                |
| A module is loaded at run time, with its classes                | webpack-sources, postcss                                                                                                                                            | Support classes in code that runs once                                       |
| Streams                                                         | mute-stream, split2, bl, pngjs                                                                                                                                      | Static streams. Splitting would cross on every chunk                         |
| A dependency keeps an engine object                             | string-width, wrap-ansi and boxen (`Intl.Segmenter`), long (WebAssembly), chai (`EventTarget`)                                                                      | Deliberate. See the second question below                                    |
| Others                                                          | ip-address (the clock during initialization), bson (top-level `await`), http-errors (call sites), find-my-way (`new Function`)                                      |                                                                              |

A trial of computed fields, symbol keys, `new Number`, `new TextDecoder`, `util.deprecate` and some constants, which is not committed, made only minipass and
json-parse-even-better-errors build statically. lru-cache then stopped at extending `Array`, and argparse at a meta property. The rest mostly still exhausted inference, from calls
such as `table[key](...)`, `new x.constructor` and conversions to a primitive, whose callee **may** be a built-in of the engine. Containing the types of those calls is likely to gain more than adding built-ins.

### 2. Aborts and wrong results

`test/known-failures.txt`, and Limits in the README. The aborts that ordinary programs are most likely to meet are a `Buffer` above 512 MB and the length of a sparse array.

### 3. Speed

| Slower than AOT       | What the profile shows                                                                                                |
| --------------------- | --------------------------------------------------------------------------------------------------------------------- |
| crypto, navier-stokes | Elements are `V`, so each load tests and converts. navier-stokes also waits on one chain of floating-point operations |
| json, lodash          | Side tables and reflection                                                                                            |
| richards              | Counts on linked queues                                                                                               |
| kleur                 | The cycle collector                                                                                                   |
| prismjs               | Patterns made at run time are interpreted                                                                             |
| pg-connection-string  | It starts the engine. Not profiled                                                                                    |

### 4. Integration

`bun compile` does not call the tier, and the compiler depends on acorn and `node:vm`. There is no support for macOS, Windows, musl or hardened builds, no stack traces, and no CI.

### Questions to settle first

1. **Is the tier a default, or something that a program opts into?** A default has to be as correct as AOT and never much slower, and it is neither. With `--strict` and signatures, most of the bridge's problems do not arise.
2. **How does the whole-program fallback go away?** Most of a program has to be static, with a small part in AOT. That needs inference that gives up on a part instead of the whole, and a much cheaper bridge or a way to move whole loops with their data. None of these is designed yet.
3. **Can initialization assume the environment by default?** More packages would be static, but an executable needs somewhere to go when the assumption is false.
