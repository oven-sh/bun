# bun-static

An experimental tier above AOT, in which types, layouts and lifetimes are decided at compile time.
It accepts a subset of the language, and runs before JavaScriptCore starts. `bun compile` does not call it yet.

It needs Linux with glibc, and a Bun built from this checkout against a WebKit that has `aot/image/AOTStaticCode.h`
(the branch of the same name in oven-sh/WebKit). `bun` below is that build.

```sh
BUN_WEBKIT_PATH=<WebKit> bun run build:release:local   # in the repository's root
bun install
bun cli.ts app.ts -o app --explain
```

**The build runs the program's top-level code**, up to the first statement that touches the outside world.
As with a build script, only compile code that you would run.
With `--assume-env`, reading `process.env` does not count as touching it: the variables read are taken to be unset,
and the executable refuses to start if one is set. An alias of `process.env` made during the build cannot be read at run time.

## Tiers

Static code runs on a stack of its own. The engine starts the first time that it is needed, and the two then take turns.

| What cannot be static                                                                                                                           | Where it runs                                                        |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| An operation: a host API, a built-in that `runtime/` lacks, BigInt arithmetic                                                                   | That call, in the engine                                             |
| Syntax, or something done to an object that the program makes at run time                                                                       | That function or top-level statement, in AOT. The build prints which |
| What the two tiers cannot share, such as a changed built-in, direct `eval`, a worker, `AsyncLocalStorage`, `WeakRef` or examining `error.stack` | The whole program, in AOT. The build prints why                      |
| One of the aborts under [Limits](#limits)                                                                                                       | **Nowhere: exit code 70**                                            |

`--strict` leaves the engine out, so the first three are build errors, or aborts where they depend on the input.
`--allow-traps` turns most of the third row into aborts. `BUN_STATIC_STATS=1` prints when the engine starts.
Neither tier loads `.env` or `bunfig.toml`.

An object of the engine is a handle in static code (`runtime/host.js`). A static object is a `Proxy` in the engine
(`runtime/engine.js`), behind a cell of its own if it is an array (`BunStaticTierArray.h`). A typed array shares its bytes. Whatever may reach the engine is inferred to be changed in any way,
**which slows it down even on runs that never start the engine**, and can exhaust inference. Printing only counts as reading.

A trip to the engine costs about half a microsecond, so **a loop that makes one on every turn can be tens of times slower than AOT**.
`runtime/node.js` has static versions of the common parts of `Buffer`, `node:path`, `EventEmitter` and `createHash` for that reason.

Where the tiers meet:

- The engine gets a copy of a date or a pattern, so its changes to the time or to `lastIndex` are lost. Each tier has its own `process.argv`, and static code does not see what the engine stores in `process.env`.
- So are properties that the engine adds to those, to a promise or to a buffer, and its detaching of a static buffer.
- Native code may not take a wrapper for the map or error that it stands for, and may print it as `{}`. C++ code that is given an array
  which the engine has kept may see the length that the engine last saw.
- A built-in object other than a function is another key of a `Map` once it has come back from the engine.
- The build finds changes to built-ins in moved code by their spelling, and can miss one. Static code then does not see it.
- Printing lists the symbol keys of a static object last.
- A promise takes more ticks to settle across the border, and static frames are in no stack trace.
- A cycle through both heaps is never freed, and neither is a static key of a `WeakMap` that moved code makes.

## Design

| Stage     | File               | Decides                                                                    |
| --------- | ------------------ | -------------------------------------------------------------------------- |
| Snapshot  | `src/snapshot.ts`  | Prototypes, classes and tables, as constants                               |
| Inference | `src/infer.ts`     | Every value's type, integer range and callee. TypeScript types are ignored |
| Plan      | `src/plan.ts`      | Layouts, value classes, regions, which classes can form cycles             |
| Ownership | `src/ownership.ts` | Borrows, moves and stack allocation                                        |
| Emit      | `src/emit.ts`      | The low-level IR of `src/lir.ts`                                           |
| Linearize | `src/linearize.ts` | Inlining and stack slots. B3 makes the machine code                        |

The standard library is `runtime/`. The allocator, strings and tables are part of Bun, in `src/jsc/bindings/static_tier`.

Each class gets the cheapest strategy that the compiler can prove correct:

| Strategy | In Rust           | Proof                                                                  |
| -------- | ----------------- | ---------------------------------------------------------------------- |
| value    | a struct by value | Small, immutable, and its identity is never observed                   |
| stack    | a local           | It does not escape                                                     |
| region   | an arena          | Nothing that outlives the `region()` can point at it                   |
| unique   | `Box`             | After borrow inference, no code takes a second reference               |
| counted  | `Rc`              | No store can close a cycle                                             |
| cyclic   |                   | None. Counted, with a backup collector that runs when the heap doubles |

Rust can borrow because it forbids mutation of what is aliased. JavaScript allows that, but the whole program is known:
a reference is borrowed if nothing that runs during its lifetime can overwrite a field on the path it was loaded through.

Four more things are moved out of run time:

- **Property keys are types** (`src/keys.ts`). A computed key is a set of names where possible, and `to[k] = from[k]` is typed key by key.
- **Patterns that the build knows become machine code** (`src/patterns.ts`). The others are interpreted.
- **`s += x` appends in place** when the string has one owner, like Rust's `String`.
- **Loops get an integer copy** (`src/integers.ts`), which jumps to the general copy when a guess fails.

## Annotations

[`index.ts`](index.ts) has `region`, `noHeap`, `i32` and `must`. None is trusted, and all run under plain Bun.
`--no-collector` fails the build unless no class is cyclic. `--explain` names the store or escape that is in the way.

## Signatures

`--signatures <file>` gives types and ownership to code that stays unmodified. [`bench/signatures`](bench/signatures) has examples.

| Rule                        | Meaning                                                                | If it is false                                        |
| --------------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------- |
| `<expression>: <type>`      | Every read or call of this form has the type. `_` matches anything     | The program aborts there                              |
| `generic <function>...`     | One copy for each call site                                            | It cannot be                                          |
| `weak <type>.<name>`        | The field, or a closure's captured variable, does not own its target   | Reading a freed target aborts                         |
| `acyclic`                   | What owns forms no cycle, so the collector is left out                 | **It leaks**, as `Rc` does. `--check` names the cycle |
| `sparse`                    | `length` may pass 2^29. Arrays of unknown length get slower and larger | It cannot be                                          |
| `build Date.now`            | Initialization may read the clock during the build                     | **Not checked:** it sees the time of the build        |
| `in <path or *> [function]` | Limits the expression and `generic` rules that follow                  |                                                       |
| `type <Name> = <type>`      | An alias                                                               |                                                       |

A type is a primitive, `object`, `plain`, `array`, `typed`, `function`, a class name, `{key,key}` for literals with
those keys, or `@function` for the arrays, closures and empty objects made in it, combined with `!`, `&` and `|`.
`unreached` says that an expression is never evaluated.

- Rules see the bundled code, in which a variable that is used once may be gone. `key` also matches `key2`, which the bundler
  may have renamed it to. Only a bundle has paths. Code that runs during the build is not checked.
- `{key}` does not see the keys after a spread. `@function` does not see build-time objects, or those of a shared built-in.
- With a `weak` rule, a variable holds its value until it is assigned or its scope ends. A temporary goes at its last use.
  A suspended function then holds all of its variables, which can close a cycle. Top-level variables that no function mentions
  go before promise jobs run.

`--explain`, and the error when inference gives up, list where types first mix.

## Results

Against `bun compile` of the same build (release, LTO), with `--assume-env` and the signatures of `bench/signatures`.
Geometric means of medians of 7 runs. The compiler was tuned on all of these programs. The ARM64 host was shared and busy.
On x64 each executable was dropped from the page cache and run once first. One that has just been written counts about 2 MB more. ARM64 was measured without that step.

| Programs                                      | x64 CPU | x64 peak MB | ARM64 CPU | ARM64 peak MB |
| --------------------------------------------- | ------- | ----------- | --------- | ------------- |
| 32 npm packages, of which 1 starts the engine | 0.63x   | 62 → 7.6    | 0.61x     | 86 → 9.8      |
| 10 from JetStream and acorn                   | 1.00x   | 58 → 7.0    | 1.00x     | 78 → 9.2      |
| 8 of `bench/programs`                         | 0.46x   | 180 → 16.5  | 0.49x     | 206 → 19.6    |

On x64, four of the 32 are slower than AOT, lodash by 1.8x. json, crypto and navier-stokes are 2.0x to 2.8x slower.

Of 860 programs of `test/aot/parallel` that import a module or need more than `--strict` had, measured before the bridge was developed on them,
396 are right, 412 go to AOT whole, **8 abort and 39 give another result**. Five do not build in two minutes.
That was at `1ce14266b`. With fixes made for those same programs, 400 are right, 423 go to AOT whole, 4 abort and 33 differ.

**On packages that it was not tuned on, the tier saves memory but no CPU.** These are the 59 of `test/libraries.ts odd`, with no
signatures or `--assume-env`, on x64 without LTO. Each repeats one small call, and the time includes making its input. None gave a wrong result.

| How it runs       | Packages | CPU   | Peak MB  |
| ----------------- | -------- | ----- | -------- |
| Static throughout | 33       | 0.96x | 42 → 4.9 |
| Starts the engine | 4        | 2.3x  | 46 → 40  |
| In AOT whole      | 22       |       |          |

## Results with signatures

This section and the next measured an earlier back end, which generated C and linked no Bun.

Measured at `4c4fb36eb`, in the same way as below. The signatures were written for these programs, so none is held out.
28 of the 32 packages run, 22 of them without a collector (26 and 13 without signatures). Over the 28, CPU is 0.59 of Bun AOT's
and peak RSS 0.059. Removing the collector from 9 packages left their CPU time as it was (0.99) and cut their RSS to 0.72.

Ten signature files were also tried on held-out inputs (`test/inputs.ts`), and all 1,233 runs agreed with Bun. That is no proof:
js-yaml's `acyclic` passes, and is false for `&a [*a]`. The other twelve have only seen their benchmark's input.

| Program         | Bun AOT      | Inferred    | With signatures | Collector |
| --------------- | ------------ | ----------- | --------------- | --------- |
| acorn           | 1.64 / 91.9  | 1.05 / 7.7  | 1.06 / 6.5      | no        |
| async           | 1.76 / 76.8  | 0.48 / 7.5  | 0.49 / 7.3      | no        |
| babel-parser    | 1.20 / 124.0 | 0.37 / 15.0 | 0.35 / 9.2      | no        |
| babylon         | 0.66 / 62.0  | 0.71 / 4.4  | 0.69 / 4.2      | no        |
| cache           | 3.50 / 401.4 | 1.90 / 47.2 | 2.03 / 47.9     | no        |
| cdjs            | 0.46 / 57.1  | 0.43 / 4.7  | 0.44 / 2.6      | no        |
| diff            | 0.77 / 64.1  | 0.24 / 3.2  | 0.24 / 3.1      | no        |
| fast-xml-parser | 0.58 / 60.7  | 0.56 / 3.9  | 0.56 / 3.9      | no        |
| graphql         | 0.79 / 84.0  | 0.60 / 11.4 | 0.60 / 6.0      | no        |
| hash-map        | 0.62 / 95.9  | 0.29 / 4.3  | 0.28 / 4.3      | no        |
| js-yaml         | 0.57 / 58.2  | 0.47 / 3.5  | 0.46 / 3.4      | no        |
| json            | 0.20 / 57.4  | 0.43 / 3.0  | 0.43 / 2.8      | no        |
| layout          | 1.87 / 62.3  | 1.52 / 4.4  | 1.31 / 2.8      | no        |
| lodash          | 0.81 / 67.0  | gives up    | 1.29 / 3.8      | yes       |
| micromark       | 0.75 / 76.7  | 0.55 / 24.0 | 0.46 / 20.6     | yes       |
| pako            | 2.10 / 55.0  | 1.34 / 4.0  | 1.34 / 3.9      | no        |
| parse5          | 0.76 / 63.1  | 0.37 / 7.0  | 0.38 / 3.8      | no        |
| picomatch       | 1.48 / 61.4  | 0.72 / 4.4  | 0.74 / 2.6      | no        |
| richards        | 0.45 / 39.7  | 0.54 / 4.3  | 0.58 / 2.0      | no        |
| splay           | 4.79 / 257.3 | 2.18 / 37.8 | 2.17 / 37.8     | no        |
| yaml            | 1.07 / 83.3  | gives up    | 0.58 / 18.9     | yes       |
| zod             | 1.00 / 62.0  | 0.77 / 4.8  | 0.75 / 2.6      | no        |

## Results without signatures

Measured at `9f68cca0d` against Bun `b05d24ecf`, built with LTO and a local WebKit. An empty program has an RSS of 30 MB there
and 2 MB here. Ratios are geometric means against Bun AOT, without annotations, **over the programs that run**.

| Group   | Tuned on | Run      | CPU  | Wall | Peak RSS |
| ------- | -------- | -------- | ---- | ---- | -------- |
| npm-b   | no       | 10 of 16 | 0.54 | 0.58 | 0.061    |
| npm-a   | yes      | 15 of 16 | 0.60 | 0.64 | 0.059    |
| classic | yes      | 10 of 14 | 0.90 | 1.06 | 0.075    |
| own     | yes      | 8 of 8   | 0.45 | 0.60 | 0.073    |

- npm-b was first compiled at that commit, so it cannot serve as a held-out set again. Its CPU ratio is 0.61 without js-sha3,
  0.60 on one core, and 0.72 against the better of AOT and JIT. AOT's CPU time varies by up to 25% between runs.
- The ratios compare two whole implementations, not a collector with its absence. Value classes, stack allocation and borrows
  together account for 0.89 in CPU on npm-b, and for nothing in memory.
- lodash, micromark and yaml do not build in 15 minutes. magic-string, jsbn, highlight.js and noble-hashes abort as unsupported.
  air, basic, ml and earley-boyer are refused.
- The packages and acorn are built with `--allow-traps --assume-env`, and each is checked on one input.
- The Rust versions were written for this comparison and not tuned. trees and symbolic use `Box` and `Rc`, not an arena.

CPU seconds over all threads / peak RSS in MB, median of 7 interleaved runs on 16 EPYC cores:

| Program                | Group   | Bun JIT     | Bun AOT    | Inferred  | Annotated | Rust       | Rust, mimalloc |
| ---------------------- | ------- | ----------- | ---------- | --------- | --------- | ---------- | -------------- |
| adobe-css-tools        | npm-b   | 1.71 / 85   | 0.61 / 61  | 0.40 / 7  |           |            |                |
| csstools-css-tokenizer | npm-b   | 2.18 / 138  | 1.63 / 182 | 0.76 / 7  |           |            |                |
| fast-xml-parser        | npm-b   | 1.14 / 79   | 0.54 / 60  | 0.57 / 4  |           |            |                |
| immutable              | npm-b   | 1.68 / 84   | 0.82 / 61  | 0.40 / 3  |           |            |                |
| js-sha3                | npm-b   | 0.99 / 46   | 6.25 / 39  | 1.18 / 2  |           |            |                |
| js-yaml                | npm-b   | 0.82 / 88   | 0.57 / 58  | 0.46 / 3  |           |            |                |
| lz-string              | npm-b   | 0.99 / 72   | 1.11 / 70  | 0.47 / 3  |           |            |                |
| pako                   | npm-b   | 1.14 / 84   | 2.10 / 54  | 1.35 / 4  |           |            |                |
| picomatch              | npm-b   | 1.16 / 72   | 1.48 / 61  | 0.88 / 4  |           |            |                |
| semver                 | npm-b   | 0.94 / 80   | 0.61 / 52  | 0.35 / 2  |           |            |                |
| babel-parser           | npm-a   | 2.41 / 168  | 1.21 / 131 | 0.37 / 15 |           |            |                |
| decimal.js             | npm-a   | 1.45 / 79   | 0.90 / 52  | 0.51 / 2  |           |            |                |
| diff                   | npm-a   | 1.09 / 84   | 0.76 / 64  | 0.24 / 3  |           |            |                |
| entities               | npm-a   | 2.72 / 121  | 0.34 / 63  | 0.21 / 3  |           |            |                |
| graphql                | npm-a   | 1.50 / 96   | 0.77 / 82  | 0.62 / 11 |           |            |                |
| ipaddr.js              | npm-a   | 1.10 / 73   | 0.84 / 53  | 0.89 / 2  |           |            |                |
| markdown-table         | npm-a   | 1.41 / 75   | 0.74 / 60  | 0.48 / 3  |           |            |                |
| parse5                 | npm-a   | 1.41 / 122  | 0.73 / 63  | 0.37 / 7  |           |            |                |
| rxjs                   | npm-a   | 1.16 / 84   | 1.26 / 63  | 0.60 / 3  |           |            |                |
| saxes                  | npm-a   | 1.07 / 82   | 0.98 / 63  | 0.41 / 3  |           |            |                |
| source-map-js          | npm-a   | 1.39 / 97   | 0.21 / 58  | 0.15 / 3  |           |            |                |
| three                  | npm-a   | 1.14 / 77   | 1.32 / 60  | 0.54 / 3  |           |            |                |
| tinycolor2             | npm-a   | 1.09 / 75   | 0.79 / 56  | 0.95 / 2  |           |            |                |
| uri-js                 | npm-a   | 1.00 / 78   | 0.71 / 64  | 0.65 / 3  |           |            |                |
| zod                    | npm-a   | 1.43 / 87   | 1.01 / 63  | 0.78 / 5  |           |            |                |
| acorn                  | classic | 2.15 / 144  | 1.66 / 90  | 1.04 / 8  | 1.01 / 7  |            |                |
| babylon                | classic | 1.43 / 114  | 0.66 / 62  | 0.69 / 4  |           |            |                |
| cdjs                   | classic | 0.90 / 78   | 0.46 / 57  | 0.42 / 5  |           |            |                |
| crypto                 | classic | 0.50 / 57   | 0.39 / 41  | 0.81 / 2  | 0.88 / 2  |            |                |
| deltablue              | classic | 1.04 / 75   | 1.42 / 51  | 0.53 / 4  | 0.42 / 2  |            |                |
| hash-map               | classic | 0.95 / 113  | 0.65 / 108 | 0.29 / 4  |           |            |                |
| navier-stokes          | classic | 0.81 / 43   | 0.28 / 32  | 0.79 / 3  |           |            |                |
| raytrace               | classic | 0.93 / 74   | 0.37 / 42  | 0.40 / 2  |           |            |                |
| richards               | classic | 0.66 / 50   | 0.46 / 40  | 0.54 / 4  |           |            |                |
| splay                  | classic | 5.45 / 1321 | 4.73 / 258 | 2.23 / 38 |           |            |                |
| async                  | own     | 3.08 / 118  | 1.68 / 78  | 0.47 / 7  |           |            |                |
| cache                  | own     | 6.70 / 835  | 3.54 / 405 | 1.90 / 47 |           | 2.46 / 63  | 1.87 / 64      |
| json                   | own     | 0.30 / 66   | 0.20 / 57  | 0.44 / 3  |           |            |                |
| layout                 | own     | 7.37 / 70   | 1.99 / 63  | 1.53 / 4  | 0.64 / 3  | 0.99 / 2   | 0.82 / 12      |
| logs                   | own     | 3.55 / 170  | 1.60 / 85  | 0.83 / 7  |           | 0.56 / 5   | 0.58 / 22      |
| particles              | own     | 5.41 / 479  | 4.72 / 464 | 0.46 / 29 |           | 0.35 / 25  | 0.36 / 28      |
| symbolic               | own     | 4.11 / 488  | 4.39 / 635 | 1.17 / 29 | 0.99 / 44 | 3.93 / 108 | 3.50 / 130     |
| trees                  | own     | 3.99 / 557  | 2.37 / 534 | 1.07 / 50 | 0.62 / 50 | 2.77 / 130 | 1.74 / 98      |

## Limits

- **Refused by `--strict`:** Bun, Node and Web APIs other than those in `HOST` of `runtime/library.js`. `eval`, `Proxy`, `BigInt`,
  `Date` objects, `error.stack`, extending `Array`, replacing a built-in, and classes and accessor descriptors made at run time. A run-time prototype other than one plain object. `--allow-traps` turns most of these into aborts.
- A module that calls the host while it initializes, `Math.random()` included, moves all later initialization to run time,
  where most classes then go to the engine. In a dependency, a statement that only sets variables is postponed alone (`src/postpone.ts`).
- **Aborts when reached:** a full heap, a buffer above 512 MB whose size is no constant, and most built-ins on an array longer than 2^29, or passing one to the engine. Indexing by a computed number or string and listing the keys work. `length` and `new Array(n)` need the `sparse` rule. The engine extending a static class, changing the
  prototype of a static object or giving attributes to one element, where the build has not seen it coming. The other `sys_trap` messages of the runtime.
- **Throws a `TypeError` where Bun does not:** setting a prototype through the computed key `"__proto__"`, and keeping a built-in
  method that a computed key has found to call it later, unless it is one of `Object.prototype`.
- Some features are only compiled in if the source spells them, such as `RegExp.$1`. See `SPELLINGS` in `src/snapshot.ts`.
- A tail call uses stack, so a few million of them in a row throw a `RangeError`.
- **Differs silently:** the text of errors that the engine throws, some TDZ and `super()` errors, patched iteration
  protocols, `#method in o`, the order from an inconsistent comparator, and other corners. `test/corpus.ts` lists the programs that differ.
- A weak collection keeps a key that is in a cycle, in a second weak collection or held by its value, until the collection is freed.
- Every file is compiled as a strict module. There are no ropes, so prepending to a string in a loop is quadratic.
- Generic code that mixes the types of unrelated objects can keep inference running for a very long time.
- One thread. The code and the heap of at most 2.5 GB are at fixed addresses, so they have no ASLR. `Map` hashing is not seeded.
  An object with more references than its header can count is never freed.

Known bugs:

- `test/test262.ts` lists the tests that give a wrong answer.
- The static tier resolves the `development` export condition, and AOT does not.
- The static tier ignores `tsconfig.json` for an entry that imports no file, and AOT does not.
- The descriptor of a run-time function's `prototype` has no value.
- In the engine, `Reflect.set` of a name with a static array as only the receiver is lost.
- An array is stored densely up to index 2^29, so `a[400000000] = x` can fill the heap.
- Local time comes from the system's zone files where they exist, which may be of another age than the engine's.
- Base64 of a large buffer, and hashing a large buffer of the engine, take about twice as long as in AOT.
- `o[key] += await x` converts an object `key` twice.
- The image is read from `/proc/self/exe`, so an executable that cannot read itself, or that `ld.so` starts, does not run.
- Needless refusals: copying into `process.env`.

## Test and measure

```sh
bun test --timeout 60000 ./test/static.test.ts
bun test/fuzz.ts 0 500 graph   # or weak, keys, strings, numbers, patterns
bun test/packages.ts <directory>
bun test/inputs.ts <directory> odd
bun test/corpus.ts results.json odd
bun test/corpus.ts results.json $(bun test/libraries.ts <directory> odd)
TEST262=<WebKit>/JSTests/test262 bun test/test262.ts results.json 0
JETSTREAM=<WebKit>/PerformanceTests/JetStream2 bun bench/run.ts --bun <release bun>
```

An AddressSanitizer build maps the tier reliably only under `setarch -R`.
A Bun that links the system's shared ICU starts with 60 MB more resident memory, which makes it an unfair baseline.
