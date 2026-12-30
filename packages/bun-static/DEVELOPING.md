# Working on the static tier

Read [DESIGN.md](DESIGN.md) first. [README.md](README.md) has the results and the known limits.

## Where the code is

It is on a branch of the same name in two repositories.

| Repository     | Changes                                                                                                                   |
| -------------- | ------------------------------------------------------------------------------------------------------------------------- |
| oven-sh/bun    | This package. The runtime: `src/jsc/bindings/static_tier` and `BunStaticTier*`. Startup: `src/runtime/cli/static_tier.rs` |
| oven-sh/WebKit | `Source/JavaScriptCore/aot/image/AOTStatic{Code,Function}.{h,cpp}`, and `t_followsCConvention` in `aot/machine`           |

These changes are visible to programs that do not use the tier. The first two could land alone. The lists of this section are not complete.

- Wider array checks in `child_process`, `util`, `fs.writev` and `Bun.Archive`.
- WebKit: `apply` and `for...in` on a subclass of `JSArray`, and a debug assertion in BigInt arithmetic.
- `Bun.Image` shrinks an image in its own buffer, unless the system does the resizing on macOS.
- TLS does not parse a certificate in `ca` to validate it if it has the bytes of a bundled root.
- Bun has the flag `--static-tier`, and `Bun.Transpiler` the undocumented option `staticTierSourceMap`.
- `bun compile` has `--aot-testing=InputsOnly`, and reads `BUN_STATIC_KEEPS_RUNTIME` and `BUN_STATIC_KEEPS_CHECKS`. `Bun.embeddedFiles` leaves out `.static-wasm/`.
- An AOT build inside a running program leaves the engine's signal handlers in place, where the crash handler replaced them.
- `new Intl.Segmenter()` without a locale does not list the available ones.
- A trimmable link on Linux has another layout: `clusters.ts`, `group-order.ts` and `packing.ts` in `scripts/build/trim`.
- The executable is larger by the runtime, and by what that calls: entries into the code for files, spawning, terminals, compression, images, the HTTP parser and the queue of ticks. The runtime is the removable feature `StaticTier`, which an executable of `bun compile` only keeps if this package builds it.

These add a test to a path that such programs take, and are not meant to change a result:

| Test                                                               | In                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Has the executable an image?                                       | Startup: before the initializers, in `main`, before the payload is read and before it is run. Replacing a payload clears the mark. `process.binding` has the bridge only if there is one                                                     |
| Does this proxy, error or derived array stand for a static object? | `console`, `Bun.inspect`, `util.inspect` and `util.format`, the printers of errors and of `bun:test`, messages about arguments, deep equality, native `JSON.stringify`, the serializer, and the search for buffers of IPC and `v8.serialize` |
| Is this proxy a wrapper?                                           | The lookup of options; the parameters of `Bun.SQL`; reads, stores and `delete` on the global object of `node:vm`; and `JSValue::is_function`, which `expect` and `validate_object` now use                                                   |
| Is this agent or server the system library's?                      | `ws`, by two registered symbols                                                                                                                                                                                                              |
| Is a static program running?                                       | The options of the engine, for the size of heap at which it first collects; deep equality; sending a handle by IPC, which then reads a registered symbol of it                                                                               |
| Has the thread static frames?                                      | Formatting a stack, and parsing one to print an error                                                                                                                                                                                        |

The tier's `Bun.serve` (`src/runtime/server/static_tier`) calls some of Bun's server while there is no VM: `StaticRoute`, `write_head` of `FileRoute` and `DirectoryRoute`, `range_request` and `DevErrorPage`. So those must not come to need one, and `jsc_hooks::parse_date` tests for it. `uws_exchange_loop` gives uWS the tier's loop during a call.
`exchange.rs`, `file.rs` and `serve.js` have to follow changes to `RequestContext`, `FileResponseStream` and `ServerConfig`.

Bun's own server tells the tier when it calls a handler (`DispatchedRequest::call`). A static one keeps its promise, so `on_response` must not use the result before it has passed that to `take_result`.

The constructors of `Response`, `Request`, `Headers` and `Blob` may get copies of static records and lists, which have no prototypes (`newFromCopies` in `runtime/host.js`). So they must not come to keep or change those.

The slow paths of the allocator test whether a static program wants to know first (`src/malloc/gate.rs`).

`allocUnsafe` tests whether a static program is running, and then gives zeros. `calloc` tests an option that this turns on (`skip_blank_pages`).

Node-API also tells the tier when an addon wraps or tags an object, adds a finalizer to it, holds it weakly or changes one of its properties. That does nothing in other programs.

The queue of immediates may have entries that stand for those of static code (`QueuedImmediate::STATIC`), so running or cancelling any immediate tests for that.

`util.inspect` and the search for buffers call `jsFunctionLikenessOf` for that, the latter for every object of a static program, so `native-functions.builtins.ts` tells AOT what it does. The search and the serializer first ask for a copy of their whole root (`Bun__StaticTier__wholeOf`).

## Build

The pinned WebKit is the preview build of oven-sh/WebKit#1199, so `bun bd` and `bun run build:release` have the tier on Linux with glibc. Its runtime adds about 5.9 MB to a release build on x64, and 5.5 MB on ARM64. An untrimmed executable of `bun build --compile` grows by 7.7 MB on x64, since its file also has the runtime's `.bss`. **A hardened build, or one whose WebKit lacks `AOTStaticCode.h`, has no static tier, and every test that needs it is skipped.**

To change WebKit too, use a `-local` profile:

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
- For the memory of a large program, link Bun with an order file, as a release is (`scripts/orderfile/hints.ts`). Without one, more of Bun's code is resident. The release's order includes `scripts/orderfile/static-tier.hints` and `static-tier-engine.hints`. After large changes to the runtime or to AOT, write those again with `static-tier.ts` next to them.
- **Evict a new executable from the page cache before measuring its memory** (`sync`, then `dd if=<file> iflag=nocache count=0`). It can otherwise look twice as large.
- **Before measuring memory, link ICU statically.** In `scripts/build/bun.ts`, replace `"-licudata", "-licui18n", "-licuuc"` with
  `"-l:libicui18n.a", "-l:libicuuc.a", "-l:libicudata.a"`, and do not commit that. With the shared one, Bun starts with 60 MB more.
- **Before measuring a file's size, link Bun's own ICU**, as a release does: set `BUN_ICU_ROOT` to an unpacked prebuilt WebKit. That is 12 MB smaller. It only has the functions in `src/icu/capi`, so the runtime must use no others.

## Test

`bun test/run.ts` runs every `*.test.ts`, or those that it is given, as in `bun test/run.ts static system`. CI runs them all on x64 and ARM64 for a pull request that changes the tier, or has `[static tests]` in its commit's subject. `main` runs seven of them on x64, and a pull request that changes `src/js`, the bundler or WebKit two. Those fail no build.

After a change to `src/js` or to the bundler's helpers, `bun test/links.ts` says within seconds which names, bindings and helpers this package no longer finds. `links.test.ts` runs it.
After a larger change to the system library, or a new program in `bench/training`, `bun src/train.ts` makes `runtime/system.profile` anew. That also settles a conflict in that file.

Unset `BUN_OPTIONS` before any other test, or a measurement. With an option, a program starts by another path.

All but the first compare with plain Bun only. Times are for 16 cores.

| Command                                                                | Covers                                                                          | Time                   |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------- | ---------------------- |
| `bun test --timeout 120000 ./test/static.test.ts`                      | Each feature and fixed bug                                                      | 2 minutes              |
| `bun test --timeout 400000 ./test/arrays.test.ts`                      | Sparse and irregular arrays, views, and limits                                  | 2 minutes              |
| `bun test --timeout 120000 ./test/bridge.test.ts`                      | Static objects in the engine, and changes to host APIs                          | Under a minute         |
| `bun test --timeout 120000 ./test/library.test.ts`                     | Messages of errors, the steps of built-ins, and changes to those                | Under a minute         |
| `bun test --timeout 400000 ./test/spelled.test.ts`                     | `runtime/spelled`, with usual arguments and with those for the engine           | 2 minutes              |
| `bun test --timeout 400000 ./test/compute.test.ts`                     | Code from strings, WebAssembly, jobs, fast paths and large inputs               | Under a minute         |
| `bun test ./test/webassembly.test.ts`                                  | WebAssembly in parts: `src/webassembly`, `webassembly.js` and `webassembly.h`   | Under a minute         |
| `bun test --timeout 300000 ./test/modules.test.ts`                     | The linker and its loader, in three modes                                       | A minute               |
| `bun test ./test/entries.test.ts`                                      | An unsettled top-level `await`, and `fork()`                                    | A minute               |
| `bun test --timeout 300000 ./test/language.test.ts`                    | Classes, generators, sloppy code and modules, in three modes                    | A minute               |
| `bun test --timeout 120000 ./test/closed.test.ts`                      | Renamed closures, and the `closed` rule                                         | Under a minute         |
| `bun test --timeout 120000 ./test/aliases.test.ts`                     | Other spellings of what the build looks for                                     | Under a minute         |
| `bun test --timeout 120000 ./test/parts.test.ts`                       | Compilation in parts                                                            | Under a minute         |
| `bun test --timeout 900000 ./test/training.test.ts`                    | What a program gets of the system library, and whether its profile fits         | 1 minute               |
| `bun test --timeout 900000 ./test/hand-over.test.ts`                   | The order of turns and the identity of built-ins, with the engine               | 1 minute               |
| `bun test --timeout 900000 ./test/system.test.ts`                      | The system library, without the engine and with it starting midway              | 2 minutes              |
| `bun test --timeout 900000 ./test/serve.test.ts`                       | `Bun.serve`, without the engine and with it starting midway                     | 2 minutes              |
| `bun test --timeout 900000 ./test/storage.test.ts`                     | `bun:sqlite`, files, globs and data formats                                     | 2 minutes              |
| `bun test --timeout 900000 ./test/utilities.test.ts`                   | Replaced built-ins, changed prototypes, processes and utilities                 | 1 minute               |
| `bun test --timeout 900000 ./test/engine.test.ts`                      | `node:vm`, workers and addons in parts                                          | Under a minute         |
| `bun test --timeout 300000 ./test/traces.test.ts`                      | Stack traces, names and tail calls                                              | A minute               |
| `bun test --timeout 300000 ./test/safety.test.ts`                      | Ways out of a context, trusted instructions, a full stack and leaks             | A minute               |
| `bun test/fuzz.ts 0 200 graph`                                         | Random programs. Also each of the names in `test/generators.ts`                 | Under a minute each    |
| `bun test/fuzzers/modules/run.ts 0 200`                                | Random scopes, module graphs, evaluated texts, spellings and sizes              | Ten minutes            |
| `bun test/fuzzers/evaluator/run.ts 0 100`                              | Code from strings, valid and damaged                                            | A minute               |
| `bun test/fuzzers/system/run.ts 0 20`                                  | Files, streams, HTTP, children and timers. `TAME=1` mostly needs no engine      | Fifteen minutes        |
| `bun test/fuzzers/crypto/run.ts 0 20`                                  | Random calls of cryptography in parts. `crypto.test.ts` runs one seed           | Under a minute         |
| `bun test/fuzzers/parts/run.ts 0 29`                                   | Programs in parts, with inputs that their profiles have not seen                | Ten minutes            |
| `bun test/fuzzers/annotations.ts 1 3`                                  | Declared structs, with annotations that are often false                         | Five minutes           |
| `bun test/fuzzers/builtins/meddle.ts 0 150`                            | Callbacks and conversions that change what a built-in works on                  | 4 minutes              |
| `bun test/scaling.ts`                                                  | Whether each phase of a build in parts grows with the program, and no faster    | 7 minutes              |
| `bun test/fuzz-forecasts.ts 0 3`                                       | Random programs that break what is predicted of them                            | A minute for each seed |
| `bun test/fuzz-structs.ts 0 3`                                         | Random classes whose instances and prototypes change after the profile          | A minute for each seed |
| `bun test/fuzz-records.ts 0 3`                                         | Random moves, borrows and leaks of objects that may be embedded                 | A minute for each seed |
| `bun test/fuzz-layouts.ts 0 3`                                         | Random literals, classes and accesses, on objects that the profile has not seen | A minute for each seed |
| `bun test/corpus.ts out.json $(grep -v '^#' test/known-failures.txt)`  | Programs that abort or differ today                                             | 8 minutes              |
| `bun test/corpus.ts out.json odd`                                      | Half of `test/aot/parallel`, with `.cjs` and folders. Also `even`               | Tens of minutes        |
| `bun test/corpus.ts out.json $(bun test/libraries.ts <directory> odd)` | npm packages                                                                    | 5 minutes              |
| `bun test/conformance/run.ts <directory> sqlite`                       | Bun's and Node's tests of an API, in parts. The names are in `families.ts`      | Minutes for each name  |
| `bun test/conformance/controls.ts <directory>`                         | Whether that sees a failure, and a start of the engine                          | Under a minute         |
| `bun test/packages.ts <directory>`                                     | More packages                                                                   |                        |
| `bun test/inputs.ts <directory> odd`                                   | Signatures, on inputs that they were not written for                            |                        |
| `TEST262=<WebKit>/JSTests/test262 bun test/test262.ts out.json 0`      | An eighth of test262. With `SLOPPY=1`, its sloppy tests                         | 25 minutes             |

- After a change to `runtime/system`, give `test/conformance/run.ts` a `--base <checkout> --base-bun <executable>`. It then lists only the tests that newly fail, start the engine or are far slower. It needs `bwrap` 0.11, and `bun install` in `test`.
  With `--no-sandbox` it needs no `bwrap`, but is only for tests that start no process, take no fixed port and write to temporary directories. `conformance.test.ts` runs a few of those.
- `constants.test.ts` compares the numbers that this package has copied from the runtime's headers. Give a copy the name that it has there, and list its file in that test.
- A test that needs the engine to evaluate a text puts `/* bun:jsc */` into it.
- `bun test/harden/run.ts 1 180` takes a seed, and runs the fuzzers that check invariants for that many seconds each. It exits with 1 for a finding, and with 2 if it could not check.
  What they and the reviews beside them found is in `test/harden-*.test.ts`.
- The other `test/*.test.ts` are named for what they cover, such as `ownership`, `records`, `packing`, `annotations`, `moving`, `ropes`, `removal` and `pages`. `peaks` has bounds for memory, `scarcity` covers running near a limit, and `ration` a server whose code is evicted. To measure that, start with an executable that is not cached, or else its pages count against another group's limit.
- In `test/fuzzers`, each `run.ts` begins with its usage. They leave out known differences, and fresh seeds still find a few minor ones an hour.
  What they found is in `test/found-*.test.ts`. A fix for a corner often slows correct code that no benchmark has, so count the instructions of a loop before and after.
- Under load, the output of plain Bun varies for `processes.js` and `web-fetch.js` of `system.test.ts`.
- The corpus and test262 have failures, so compare the outcomes before and after a change. `test/known-failures.txt` is from the programs that were run last, and the rest of the corpus has more.
- **`--check` frees memory by another path**, so test the allocator without it too.
- **An exception in the closed attempt only makes the program open, or puts it in parts.** Watch that count.
- `--without bundler` gives any program of several files to the linker of `src/modules`, and `--without linker` none.
- `FLAGS="--without closed"` makes the corpus, the fuzzers and test262 build open programs. Add `,layouts` to make all objects dynamic, or `,snapshot` to run nothing during the build. `--without inference` builds all in parts, and `,system` does so without the system library. Each build then takes about 15 seconds of CPU.
- **A test without input runs during the build.** Make its values depend on `process.argv.length`.
- After a change to C++, run `static.test.ts` with a debug build too (`--timeout 1500000`, about 50 minutes), and on ARM64. Run a debug executable under `setarch -R`. Its heap has 400 MB, and `limits` and `long` of `arrays.test.ts` and one case of `tails.mjs` run out of memory there. `processes-self.js` needs a faster start.

## Measure

```sh
# Programs that the compiler was tuned on.
JETSTREAM=<WebKit>/PerformanceTests/JetStream2 bun bench/run.ts --variants aot,static,signed npm-a npm-b # or own, classic
# Packages without signatures.
bun bench/libraries.ts <directory> odd
# Single operations, to find those that are far slower than in AOT.
bun bench/libraries.ts <directory> operations
```

Both need a C compiler (`CC`) for `bench/measure.c`, and about 20 GB of disk.

Results on tuned programs have not carried over to others, so keep a set aside before each round of work:

| Set                                                                                    | State                                                                                 |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `bench/`, `test/packages.ts`, `test/libraries.ts even` and `wide`, `test/aot/parallel` | Used for development                                                                  |
| `test/libraries.ts odd`                                                                | Not tuned on, but their failures have been read, and 14 are in `test/packages.ts` too |
| `test/libraries.ts later`                                                              | **Only measured.** Keep it so. The exception is terser, on which parts were tuned     |

## Debug

| Question                                                              | Tool                                                                                                                                                                                                                                                                                |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Why is it open?                                                       | The build's note. `--strict` lists what is unsupported                                                                                                                                                                                                                              |
| Where does run time start, where do types mix, why is a class traced? | `--explain`. In an open program, it also says why each class is dynamic                                                                                                                                                                                                             |
| Does it work in the upper heap?                                       | Run any build, test or fuzzer with `BUN_STATIC_UPPER_HEAP=always`, or with `soon` for a change at a random point. At run time `BUN_STATIC_UPPER_SEED` repeats a layout: odd for the first, even for the second, 0 for neither, or the address to start at                           |
| What happens at the end of the lower heap?                            | Build with `BUN_STATIC_LOWER_HEAP=0.01`, the megabytes that are left below 4 GB. `BUN_STATIC_NO_SITES=1` tests each word instead, and at run time `BUN_STATIC_BYTES_INSIDE=1` lets the heap fill up                                                                                 |
| Did the engine start?                                                 | `BUN_STATIC_STATS=1`                                                                                                                                                                                                                                                                |
| Why did it start, and what crosses the bridge?                        | `BUN_STATIC_STATS=requests`. Names in capitals are the engine's requests. This turns off the fast paths of `bridge.h`                                                                                                                                                               |
| Is it a memory error?                                                 | `--check`. "Reached code that was inferred to be dead" means a type is too narrow                                                                                                                                                                                                   |
| Which optimization is wrong?                                          | `--without` with `values`, `stack`, `borrow`, `regions`, `integers`, `ropes` or `patterns`. In parts, `solver`, `removal`, `ownership`, `embedding`, `packing`, `structs`, `idioms`, `moving`, `compression`, `trimming`, `cold`, `leads` or `futures`. Or leave out `--with tours` |
| Is the machine code wrong?                                            | `BUN_STATIC_VERIFY=1` during the build runs `src/verify.ts`. The back end's checkers always run                                                                                                                                                                                     |
| What was generated?                                                   | `--keep <directory>` writes `program.ir`, `perf.map` and the engine's program                                                                                                                                                                                                       |
| Where is the time?                                                    | `perf script -F ip`. Look up addresses from `0x38000000` in `perf.map`, and those below in `bun-profile`                                                                                                                                                                            |

### Tail calls

With `BUN_STATIC_DEEP=1`, a program that checks or is sanitized starts so deep in its stack that every tail call of a ring goes through the loop.

### Audit

`BUN_STATIC_AUDIT=1` checks the lines of each function in parts for memory safety (`src/parts/audit.ts`), and fails the build at the first
access that lacks a guard on some path. A new form of access needs a rule there. `--keep` is of no use then, so the error has the lines before it.
With a path instead of `1`, the build goes on and adds each fault to that file.

### Chaos

`BUN_STATIC_CHAOS=<seed>` during a build with `--profile` makes all code that has run hot, and the profile wrong (`src/parts/chaos.ts`).
Half of that code also tests each proven type, and that no exception is left pending. It works with any test or fuzzer that records a profile.
`bun test/chaos.ts program.js 0 6 --sealed` tries six seeds on one program, and bisects a difference to a function.

`BUN_STATIC_FICKLE=1` keeps the profile, and lets the check of a fast path fail at random as the program runs. So a workload meets the slow paths that other input would.

`BUN_STATIC_SCRAMBLE=<seed>:<n>` during a build without a profile falsifies one in `n` predictions (`src/parts/forecast/scramble.ts`). It works with any test or fuzzer.

`BUN_STATIC_FREQUENT_LEAD=0` gives each call that may have a lead its longest one, and `2` makes them vary, also in a small program.
`BUN_STATIC_HEAT_BUDGET=2000` gives fast paths to at most so many operations without a profile, so that a small program has the mix of a large one.
`SURPRISES=1 bun test/fuzzers/proofs/run.ts 2 1` puts each kind of effect in front of each kind of check, and then changes the input. With `ESCAPES=1`, an object only escapes on a way that the profile has hardly seen.

### Doubts

`BUN_STATIC_DOUBT=1` during a build in parts solves the whole program, but uses no result (`src/parts/doubts.ts`). The program tests each fact
as it runs, and marks the objects of a plan as dropped instead of freeing them. It ends at the first wrong proof, or lists all of them in the file
that `BUN_STATIC_REFUTED` names. This does not test owned strings, the inner results of built-ins, or the code that is emitted for a proof.
`--with records` keeps its effect, since records do not come from the solver, and `--check` tests those.

It also tests the flows behind the facts. Each place has a bit for each kind of allocation that the solver lets get there, and one for all that escape.
An object that turns up at places with no bit in common refutes a `flow` or an `escape`, whether or not this program has a fact that depends on it.

| During a build            | Effect                                                                                                    |
| ------------------------- | --------------------------------------------------------------------------------------------------------- |
| `BUN_STATIC_DOUBT=2`      | The solver skips what it would for an ordinary build with that profile                                    |
| `BUN_STATIC_BUDGETS=2010` | Each digit but 0 replaces one of its limits, so a small program reaches it                                |
| `BUN_STATIC_RECHECK=1`    | The program still does the loads, operations and tests that the optimizer takes out, and compares the two |

`bun test/harden/types.ts 1 180` uses all of these. Its probes need no list of hooks: they call each modeled built-in on spies under Bun, and then put code wherever that has looked.
`types/calls.ts` does so for each model in turn. Its atoms give each operand of one trained operation every kind of value. A new step of the solver needs a line in `types/rules.txt` that is refuted without it.
`SUITE=<test262 or JSTests/stress> SIZES=suites:700 ONLY=facts` takes the cases from other people's tests.
A canary shows that the audit and the recheck are alive (`BUN_STATIC_PLANT_FAULTS`). `GUARDS=1` makes all its builds, or those of `own.ts`, go `--without trust`.

`bun test/harden/lies.ts 1 180` checks that such a build survives wrong facts. It falsifies them at random (`BUN_STATIC_LIES`), or makes the solver miss stores (`BUN_STATIC_PLANT_BLINDNESS`). A new use of a fact in `borrows.ts` needs a ground or `#trustedAt`.

The fuzzers in `test/fuzzers/proofs` build with and without it. Each kind of mistake needs its own:

| Mistake                                         | What finds it                                                                            |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------- |
| A rule or a model misses a flow                 | `run.ts`, and above all `STEPS` with lines that you write while you read the rule        |
| A proof misses an alias                         | `WEBS=1 run.ts`                                                                          |
| The proof is right, and its code is not         | `PIPES=1 run.ts` with a seed that has a profile, such as 2 or 6. Doubts cannot see these |
| A model does not hold for a proxy or the engine | `strangers.ts`                                                                           |

`test/checkers.test.ts` plants a mistake for each checker and fuzzer, which that has to find. Give a new one its own.

### Dangling references

`BUN_STATIC_DANGLING=1` during a build with `--check` tests the code that ownership really emits (`static_tier/dangling.h`). A dropped cell gets a
header of its own and is not used again, the objects of frames are moved to where they outlast those, and a collection does not release the region.
The program ends once one of these does not hold:

- No operand of an instruction has been dropped, or is a view of a string that has.
- No dropped object is reachable from the image, a variable or a cache of the runtime, or what the engine shares. Nor is its storage, or the runtime's scratch pair.
- No cell is dropped twice.

The second needs a search, which takes up to a third of the time and mostly follows the first drops of each kind. It takes any word of a variable
for a reference, unless that is half of a pointer to other memory. So run the program again before you believe it. It does not start from the stack, and the first does not cover records.
`BUN_STATIC_STATS=1` at run time names each function that drops something. If `<executable>.dangling` exists, all processes set a byte there for each such function instead, and append their reports. The seed of `BUN_STATIC_STRESS` is 0 unless one is given.

`bun test/harden/own.ts 1 180` generates programs for it, from the steps in `test/harden/own/*.txt`. Add a line there with each new rule of a proof.
Some of its programs are inferred ones, whose objects have one owner or are on the stack (`unique.txt`).

### Census

`BUN_STATIC_CENSUS` counts the runs, the allocations and the live bytes of each site of a program in parts. See `bench/census.ts`.

### Machine code

With `BUN_STATIC_VERIFY=1`, `src/parts/linked.ts` walks each function as the back end made it beside the linked bytes, and compares instructions, constants, callees and handlers on every way.
`bun test/harden/machine.ts 1 180` feeds it random code for both processors, with the reach of a call shrunk, and also compares the back end with an interpreter.

Addresses differ from run to run. In a program that was built with `--check` or `BUN_STATIC_INSPECT`, they do not: there `BUN_STATIC_LAYOUT=7` picks a layout. Odd ones have a small gap, and `0` has no gaps and no secret. Other programs ignore it. With `--check`, the default is the seed of the stress.

### Other checks

| Command                                   | What it checks                                                                                     | Run it after a change to |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------ |
| `bun test/matrix.ts --sealed`             | Each fast path, trained on one kind of value, gives Bun's result for every other kind              | A guard in `src/parts/`  |
| `bun test/reentry.ts <build directory>`   | The runtime uses no pointer, length or position from before a call that can run the program's code | `static_tier/`           |
| `bun test/truncations.ts <build folder>`  | The runtime cuts no address to 32 bits without a cast                                              | `static_tier/`           |
| `bun test/surface.ts --without inference` | No built-in holds an object that Bun's lacks, which would lead out of a context of `node:vm`       | `runtime/`               |

### Tests in the upper heap

These files pass with `BUN_STATIC_UPPER_HEAP=always`: appends, arrays, bridge, calls, compute, found-system, harden-types, integer-keys, keys, launch, lending, messages, objects, packing, prebuilt, records, room, serve and storage. `test/upper-suites.test.ts` runs four of them.

Some tests of other files expect tours, compression, lower addresses or cells without padding. A random start may leave only 4 GB, so give those that need more `BUN_STATIC_UPPER_SEED=4400000000`.

### Stress

```sh
bun scripts/build.ts --profile=release-local --asan=on --assertions=on --build-dir=build/asan # In the repository's root.
test/fuzzers/sanitized.sh sh -c 'bun cli.ts program.js -o program && ./program' # Or any test or fuzzer.
```

That sets `BUN_STATIC_TARGET`, so the ordinary Bun compiles for the one with the sanitizer. Generated code then tests each load and store,
and a forbidden one faults at `0xffffff00...`, or at address 0 if the sanitizer cannot tell. `BUN_STATIC_STRESS` is read when the program runs (`static_tier/stress.h`):

| Value   | Effect                                                                                                        |
| ------- | ------------------------------------------------------------------------------------------------------------- |
| Empty   | The ordinary allocator. The sanitizer sees the runtime's stack, variables and `malloc`, but not into the heap |
| 0       | Each collection overwrites what is free, and verifies the marks                                               |
| Above 0 | Also, any allocation, flattening or `malloc` may collect or look for unused symbols. The number is the seed   |

With `--check` this needs no special build, and the seed is 1 unless one is given. A seed also puts the bytes of half the typed arrays [outside the heap](DESIGN.md#bytes-outside). With the seeds 3, 7, 11 and so on, `scout.h` reads the heap between any two turns, also at random addresses. `--check` and the sanitizer's build abort if `DATA` is given a typed array, or `BYTES_OF` anything else. A program that is built with `BUN_STATIC_ACT_LARGE=1` has all its bytes outside, where a pointer that is cut to 32 bits faults, and its symbols in the heap. That needs no special build, so run the tests of new code for typed arrays with it. To fill the heap with buffers, a test runs its program with `BUN_STATIC_BYTES_INSIDE=1`.

With any value, `hand_over` overwrites its source. That shows code that reads moved bytes again.

The engine may collect the wrapper of a live object and make a new one later, unless `has_own_state` or a weak key ties it (`static_tier/joint.h`). To test that, build with `--check` and run with `BUN_STATIC_DROP=8`. Both heaps are then collected on both sides of a switch to the engine: the first 8 times at each place, and then ever more rarely. No output may change, unless it measures memory or time. Run the tests of new code for the bridge with it, and add a new kind of copy to `test/joint/owners.mjs`.

When memory is short, one call of `collect` may collect several times, and `malloc` may collect too. Stress alone never makes it short. With `BUN_STATIC_PRESSURE=1`, under stress or [inspection](#inspection), chance does so wherever the level of memory could. No output may change, unless it measures memory, time or collections. `static_tier/pending.h` lists what may follow a collection, and checks that nothing is left over when the next begins. If new code leaves work for later, or goes by the marks of a collection, add it there and give `test/nested.test.ts` a program for it.

Flattening a rope takes memory and cannot collect. If memory is short, it leaves a collection owed, which comes on the way back to generated code, before the runtime's next callback, or at `collect_between_items` (`static_tier/returns.h`). Any other loop of the runtime that may read many long strings needs that call. With `BUN_STATIC_READS=1`, under stress, each rope owes one, and the program ends if more than 16 are read with no chance to collect. With the seed 0 they are only counted, which is fast. `test/ropes/builtins.mjs` gives many ropes to each built-in function that it finds. Add new classes there.

In parts, a seed also moves cells between jobs. A large program skips most chances, and a value like `5x100` takes 100 times as many. `BUN_STATIC_STALE=<file>` then lists each place that still has an old address, whether or not that is ever read: in the image, in any variable of Bun, in the head of an object, or in memory from `malloc`.
Numbers cause false alarms, so only count the places that two seeds list with different values. `test/moving.test.ts` does that. What is left in other programs has been text, hashes, or the place in the image through which a value class is returned.
Set `LD_BIND_NOW=1` too. Lazy binding saves the vector registers, which are full of references that were once copied, on the engine's stack. From there they get into the unused bytes of Bun's structures.

Not listed are the parts of foreign pointers, which may be packed, the halves of what may be a time, the names of shapes, and the hashes and links in the cells of the engine. It is made to clear the secrets of its free lists.

The sanitizer's frames pin objects that those of a release would not. For that, build a release with `CCC_OVERRIDE_OPTIONS=+-DSTATIC_TIER_STRESS=1` and make it the target.
With a seed that is a multiple of 3, its heap starts just below 2^31.

### Fences

```sh
bun cli.ts program.js -o program --check && BUN_STATIC_FENCES=1 ./program # Or any build that can stress.
bun test/harden/native.ts 1 180 # A seed and seconds.
```

Routines for text read and write in chunks, and a cell is often larger than what was asked for. So a miscounted byte is usually harmless, and no sanitizer sees it.
With fences (`static_tier/fences.h`), each string, each storage, the stack of `text.h`, the sheet of `JSON.stringify` and the scratch of ropes is followed by up to 64 bytes that nothing may change.
Those and the room itself start out as quotes, digits, slashes or halves of a pair, so a result that depends on a byte that nobody wrote differs from Bun's.

`test/harden/native.ts` applies the operations of `native/grammar.txt` to strings, buffers and tables that live through thousands of steps, and reads most only when they leave, since reading flattens.
Callbacks change their receivers and collect, and threads, sockets and the engine hold the data meanwhile. `native/costs.js` gives each reader of data one huge, monotonous input, and compares time and memory too.
A large program interprets most of its patterns, so some builds get a small `BUN_STATIC_MATCHER_BUDGET`. What the routines rely on:

- No string of up to 256 characters is a rope, and the owner of a view is flat. Any longer one that is not pinned may be compressed between two jobs.
- `flatten` and `alloc` never collect, but an operation may on its way back, and so may the `malloc` of a native or of the engine. The top of `static_tier/tracing.h` lists all such places. The bytes of a typed array never move, nor does the text of a job.
- A copy in chunks writes up to 16 bytes too many, and an escape up to `ESCAPE_SLACK`. Whoever asks for the room adds those.
- A string of a pile has to pass `unowned` before anything keeps it. The room of a request is used again only once it has been sent.

Known cliffs: `\p{RGI_Emoji}` takes 0.3 µs for each emoji (3 µs for each character in a class or with a lookbehind), an interpreted pattern for the end of a text may scan all of it, each search of a pattern that backtracks badly spends a new budget for the whole text, a sum copies a slice of up to 64 KB of a much longer text and any operand of a few KB, a repeated group keeps up to 100 bytes for each round, and a loop that keeps and reads every version of a growing string has a copy of each.

### Inspection

```sh
BUN_STATIC_INSPECT=1 bun cli.ts program.js -o program && BUN_STATIC_INSPECT=7x3 ./program # Any flags but --check, and any build of Bun.
bun test/harden/gc.ts 1 180 # A seed and seconds.
```

Stress replaces the allocator's and the collector's own paths, and `--check` has no prebuilt heap. The inspector (`static_tier/inspector.h`) only wraps them, so the code is what would ship.
A program that was built without the variable ignores it. When it runs, the value is the seed: 0 is off, -1 is any, and `x3` spends three times as long. A report starts with `inspector:`, and the exit code is 70. It checks that:

- Each store to a survivor has set a card, and no card is forgotten too soon. It has a copy of all memory from the last collection, and gaps keep cells out of each other's cards.
- All objects are well formed, garbage too, and storage has one owner. No long text has been taken for storage while it was written. It reads them without the marker, before and after a collection.
- What a root points at stays, also storage that spells a header, and no cache has a free cell. An object that is said to have one owner has no more.
- The search for dead objects of the image finds each reference of each object, and trusts no layout of an unfinished one. A collection in malloc frees no text of the engine.
- A collection or a move changes nothing that the program can see. Idle slots are left out: `gc/waits.ts` has a model of what they must keep.
- No cell in use is handed out, and no free or unfilled one is read or written. Those are filled with an address that nothing maps, which is `0x68efdbe0` in a crash. A clean page is zeroed, also if some are locked.

The seed chooses how sparse the heap is and where it starts, how often cells age, move and get compressed, and whether the stack is wiped or gets stale words. Collections come first at call stacks that have had few.
A large program is not looked at around every collection, except with a third of the seeds. The build only collects more often, and its result is looked at. Not covered: the inside of frames and regions, and leaks.
Counts and reports also go to the file that `BUN_STATIC_INSPECTED` names, or to `<executable>.inspected` if that exists.

## Extend

- **A built-in:** `implement` or `__native` in `runtime/`. For a host API, add it to `HOST`, handle the ordinary input, and leave errors to `ask`. `test/hosts` has randomized comparisons to copy.
  One that few programs use goes in `runtime/spelled`, with a program in `test/spelled`. In parts, a `Map` or a `Set` of the prelude has to start empty.
  Read `__mentions` inside functions. If the top level reads it, or asks `__spells`, a program in parts that has the spelling cannot use a stock. `BUN_STATIC_STATS=1` says why one does not.
  In a closed program, narrow what the engine returns for other input, as `runtime/files.js` does.
- **A host API for programs in parts:** `$provide` it in `runtime/system`, as `core.top.js` explains, and add it to a program of `test/system`. An option that it lacks has to go to the engine.
  With `BUN_STATIC_STATS=requests`, the first `callers:` line says what started the engine.
- **A C++ function:** write it in `static_tier/`, list it with its effects in `RUNTIME_FUNCTIONS` of `layout.h`, give it a type in `src/natives.ts`, and call it as `$c_name`.
  Those effects only reach the back end. If it keeps or overwrites a reference, see invariant 9 of DESIGN.md.
  A string may be a rope, so read it with `CHARS`. An object may be packed, so use `body_of`, or `own_body` to change it. An address that it keeps has to follow the [rules of the collector](DESIGN.md#tracing).
- **Anything with a large result:** write it in place if its size is known, and otherwise move it with `hand_over` of `handover.h`, or `$sys.moveRange`. The tree of a parser goes through `documents.h`.
- **A function of `dynamic.h`:** as above, with its type in `src/open/natives.ts`.
- **An instruction:** add it to `transfer` in `src/infer.ts` and `operation` in `src/emit.ts`. If it stores, keeps an operand or throws, `written` and `src/ownership.ts` have to know.

After any change to the prelude, check that lodash, yaml, graphql and js-yaml are still closed. They are the first to exhaust inference, and the first three already do without their signatures.

```sh
bun bench/run.ts --variants signed --runs 1 lodash yaml graphql js-yaml
```

## Open work

### 1. Open programs

| Problem                                                                                                            | Seen in                        | Approach                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------ | ------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| A static subclass of a class of the engine crosses the bridge for each field                                       | Subclasses of sockets          | Compile the module with the program, as `src/library.ts` does streams                                                   |
| Host APIs that are still the engine's: `Headers`, `Response`, ciphers, `node:readline`, file streams, `process.on` | hono, jose, scripts            | Let an inferred program call the system library                                                                         |
| The results of `eval` are interpreted. WebAssembly with imports or floats is the engine's                          | ml                             | Compile what `eval` makes during the build, as `src/made.ts` does for `Function`                                        |
| Dynamic code runs about twice the instructions of AOT, with a flat profile                                         | TypeScript, postcss, jest-diff | Declared structs and their checked casts, which only a sealed program has so far. Take them from TypeScript's types too |
| Without a stock, the prelude is compiled on one thread. Without `--no-bundle`, a bundle is parsed on one           | TypeScript                     | Infer fewer instances for parts, and write out their procedures in workers                                              |
| Initialization that touches the host leaves all later modules to run time                                          | chalk, nopt, pretty-format     | Take a snapshot of each module                                                                                          |
| Dynamic objects are large, and all of them are visited by the collector                                            | TypeScript                     | Slots of 4 bytes, which only the packed objects of a sealed program have                                                |

### 2. Aborts and wrong results

`test/known-failures.txt`, and Limits in the README. The aborts that ordinary programs are most likely to meet are a full heap and an array of 2^29 elements.

Open findings of `test/harden` and the reviews beside it, which the README describes:

- **A full heap where Bun goes on:** more objects or short strings than it holds, more long text than that within one job, and reading every version of a growing string. Outside parts, there is no relief for long strings, kept sums or a huge `length`.
- **Very slow:** the cliffs under [Fences](#fences), and a loop over a buffer above 2 GB in parts (10 to 20 ns for each access).
- **Wrong:** a prebuilt value after a store that the build does not find, some CommonJS files that run again, a `WeakRef` to a captured variable's value, a changed segment, an asynchronous generator with another prototype, and the order of the first `nextTick`.

In the checks, `types.ts` reports the string that doubles in some runs. `drops.ts` may refuse a sound variant under chaos.
`own.ts` only believes a search that fails in four processes, and may report `a.join([a])`, in which the tier agrees with Node.js. Seed 473034 of the memory fuzzer times out at the brink, as Bun does there: it nests 61 proxies that each ask their target twice. A stale word fails `linked-queue.js` in a few of a thousand runs at most.

### 3. Speed

| Slower than AOT                             | What the profile shows                                                                                                           |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| crypto, navier-stokes                       | Elements are `V`, so each load tests and converts. navier-stokes also waits on one chain of floating-point operations            |
| json, lodash                                | Side tables and reflection                                                                                                       |
| glob-to-regexp                              | Patterns made at run time are interpreted                                                                                        |
| air, earley-boyer                           | air is open, with getters that are not inlined. 2x to 3.5x                                                                       |
| Strings that are joined and never read      | Only sums of more than 8 KB and repetitions of more than 1 KB are ropes. Beyond a million characters, see `may_defer`            |
| Listing an unchanged object, a long literal | No list of keys is cached, and no storage is shared until a write. Each takes time for every key or element                      |
| Loops over the engine's buffers and arrays  | A trip for each store to a property, each callback of `sort`, and most methods of a buffer. A handle for each element. 3x to 50x |

The rest of this section was measured with reference counts, when reaching 0.59x took a further factor of 0.86. On 320 packages for development, of which 70 are open:

| Change                                              | Factor       | Basis                                                                                   |
| --------------------------------------------------- | ------------ | --------------------------------------------------------------------------------------- |
| Close every open program                            | 0.86 to 0.90 | Estimated. 84 closed ones take 1.61x when forced open. There are about 50 first reasons |
| Allocation and frees at no cost                     | 0.87         | A bound, from profiles                                                                  |
| Halve the time that closed programs spend on text   | 0.89         | Estimated, and no way is known                                                          |
| No checks, an assumed environment, or more inlining | 0.99 to 1.00 | Each measured                                                                           |

A trial on 565 programs for development, of which 162 were open, got far less than that first row. The rule was kept where the measured input passed.

| Change                                          | Closed, of 162 | Their CPU against before | All 565 against AOT | The 54 set aside             |
| ----------------------------------------------- | -------------- | ------------------------ | ------------------- | ---------------------------- |
| None                                            | 0              |                          | 0.65x               | 0.69x                        |
| The name and length of a closure may be defined | 5              | 0.34x                    | 0.64x               | 0.69x, and none of 12 closed |
| Also the `closed` rule and `--assume-env`       | 44             | 0.47x                    | 0.61x               | 0.68x, and 3 of 12 closed    |

Closing is not always a gain: oniguruma-to-es takes 1.35x as long. And **the reason that the build prints is mostly a symptom**:

| First reason                         | Programs | Initialization stops early | Otherwise, inference gives up | Closed with the rule |
| ------------------------------------ | -------- | -------------------------- | ----------------------------- | -------------------- |
| A store that may reach a built-in    | 29       | 8                          | 17                            | 9                    |
| The prototype of a run-time function | 27       | 19                         | 3                             | 2                    |
| The name or length of a function     | 14       | 2                          | 3                             | 6                    |
| A class made at run time             | 12       | 10                         | 0                             | 4                    |
| Any other                            | 80       | 16                         | 18                            | 23                   |

Initialization stops for many reasons: looking for colors, `util.deprecate`, `process.cwd`, buffers, random numbers. A snapshot of each module was not tried.

### 4. Integration

`bun compile` does not call the tier, and the compiler depends on acorn and `node:vm`. There is no support for macOS, Windows, musl or hardened builds.

### Questions to settle first

1. **Is the tier a default, or something that a program opts into?** A default has to be as correct as AOT and never much slower, and it is neither. With `--strict` and signatures, most of the bridge's problems do not arise.
2. **Should the build move code to AOT for speed?** It would need a profile. Today only an `aot` rule does.
3. **Can initialization assume the environment by default?** More packages would be static, but an executable needs somewhere to go when the assumption is false.
