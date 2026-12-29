# Where this fork's tests differ from upstream's, and why

`JSTests/`, `LayoutTests/js`, `LayoutTests/fast/regex` and the PerformanceTests collections are upstream's tests. This fork changes 142 of them and
three runner scripts. Every change is listed here by the reason for it, so that after an upstream sync a failing test can
be sorted into one of three piles:

1. **The fork behaves differently on purpose.** Update the expectation. Sections A1–A17 list every such behavior, how to
   recognize it in a failure, and the fork code that causes it. If a failure matches one of these and the fork code is
   still there, the test is the thing to change.
2. **The test cannot pass in a mode or build we run.** Skip it in that mode only, with the reason. Section B.
3. **A known gap or bug in the fork.** Skipped with `TODO(bun)`. Section C. Remove the skip when the gap is closed.

Anything that fits none of these is a regression from the sync: fix the engine, not the test. The exception is an
unchanged test whose result depends on the load of the machine: those have a section of their own after C.

Rules for an edit to an upstream test:

- A comment starting `// Bun:` or `// TODO(bun):` on the changed line says what upstream expects and why this fork differs.
- Compare exact values. Do not loosen a check (a regex over the message, `includes`, stripping text) to make it pass.
- Skip the narrowest thing: one mode (`$skipModes`), one build kind (`skip if $asan`), not the file.
- The baselines (`*.baseline-jsc`, `*-expected.txt`) are diffed against the test's whole output. After a sync, a baseline
  line that differs for a reason not listed here differs for a real reason.

---

## A. The fork behaves differently on purpose: expectations updated

### A1. `ReferenceError` text: `x is not defined` (upstream: `Can't find variable: x`)

- Fork code: `runtime/ExceptionHelpers.cpp:59` (`createUndefinedVariableError`). When the message itself cannot be
  allocated: `Variable is not defined` (upstream `Can't find variable`), line 61.
- Recognize: the only difference is that text. Node and V8 print `x is not defined`.
- Files (47). Only that text changes in each:
  - `ChakraCore/test/`: `Basics/IdsWithEscapes`, `Basics/With`, `Bugs/blue_245702`, `Error/CallNonFunction_3`,
    `Error/ErrorCtorProps_v3`, `Error/NativeErrors_v4`, `Function/defernested`, `Function/funcExpr5`, `LetConst/r`,
    `Miscellaneous/HasOnlyWritableDataPropertiesCache` (60 lines), `Object/var`, `Operators/new`, `Regex/blue_102584_1`,
    `es5/exceptions3`, `fieldopts/fieldhoist6`, `6b`, `7`, `_negzero`, `_stripbailouts`, `_undefined_global`,
    `_unreachable`, `strict/10.eval_sm` (all `.baseline-jsc`)
  - `modules/aliasing.js`, `modules/module-is-strict-code.js`
  - `stress/array-push-intrinsic.js`, eight `stress/eval-func-decl-*.js`,
    `stress/global-object-read-modify-write-remove-at-get-strict.js`,
    `stress/out-of-memory-while-creating-undefined-variable-error.js` (the no-name variant), `stress/regress-151324.js`,
    `stress/regress-277219.js`, `stress/reserved-word-with-escape.js`, `stress/superclass-expression-strictness.js`
  - `LayoutTests/js/`: `arrowfunction-lexical-bind-arguments-top-level`, `basic-strict-mode`, `class-syntax-name`,
    `kde/lval-exceptions`, `let-syntax`, `number-constructor`, `object-literal-shorthand-construction`,
    `reparsing-semicolon-insertion` (all `-expected.txt`)

### A2. A native function's `toString()` is one line: `function f() { [native code] }`

- Upstream prints three lines (`function f() {\n    [native code]\n}`).
- Fork code: `runtime/JSFunction.cpp:251`, `runtime/FunctionExecutable.cpp:206` (commit 3ad19d9e49d5).
- Files (11): `ChakraCore/test/` `Array/protoLookup`, `Error/ErrorCtorProps_v3`, `Function/prototype`,
  `Function/toString`, `Lib/toString` (163 functions), `es6/letconst_global_shadow_builtins`, `strict/05.arguments_sm`,
  `typedarray/set` (baselines); `LayoutTests/js/basic-strict-mode` (script and expected text);
  `stress/proxy-revocable-result-and-revoke-function.js` (the revoke function).

### A3. Module link errors are worded differently

- Fork code: `runtime/CyclicModuleRecord.cpp` under `USE(BUN_JSC_ADDITIONS)`, lines 153–303.

  | upstream | this fork |
  |---|---|
  | `Importing binding name 'B' is not found.` | `Export named 'B' not found in module '<url>'.` |
  | `Importing binding name 'B' cannot be resolved due to ambiguous multiple bindings.` | `Export named 'B' cannot be resolved due to ambiguous multiple bindings in module '<url>'.` |
  | `Importing binding name 'default' cannot be resolved by star export entries.` | `Missing 'default' export in module '<url>'.` |
  | `Indirectly exported binding name 'B' is not found.` | `export 'B' not found in './x.js'` |
  | `Indirectly exported binding name 'B' cannot be resolved due to ambiguous multiple bindings.` | `Cannot export 'B' multiple times in './x.js'` |
  | `Indirectly exported binding name 'default' cannot be resolved by star export entries.` | `export default cannot be used with export *` |

- Where the message has the module's URL the test builds it from `import.meta.url` / `callerSourceOrigin()`.
- Files (6): `modules/different-view.js`, `fallback-ambiguous.js`, `import-error.js`, `indirect-export-error.js`,
  `namespace-error.js`; `stress/re-execute-error-module.js`.

### A4. Import attributes: unknown keys and unknown types are the host's, not errors

- Upstream: a key other than `type` is `SyntaxError: Import attribute "k" is not supported`; an unknown `type` rejects.
- Fork code: `parser/NodesAnalyzeModule.cpp` `tryCreateAttributes` (the key check is compiled out, commit 24b83754f70c;
  an unknown type is `ScriptFetchParameters::Type::HostDefined`), `runtime/Completion.cpp` for `import()`'s
  `options.with`. Bun passes every attribute to its loaders (`with { type: "file" }`, `{ type: "sqlite", embed: "true" }`).
- Files (2): `modules/import-attributes-unsupported.js` (the unknown-key case expects no error; the two malformed-syntax
  cases are unchanged), `stress/invalid-import-assertion.js` (resolves instead of rejecting).

### A5. An array that contains itself joins as `""`, it does not overflow the stack

- Upstream removed the guard: `[a].join()` with `a` inside `a` throws `RangeError: Maximum call stack size exceeded`.
- Fork code: `StringRecursionChecker` in `runtime/ArrayPrototype.cpp:329` (`toString`) and `:470` (`join`), as V8 and
  SpiderMonkey. Only arrays: `Error` and `RegExp` that reach themselves overflow, as upstream.
- Files (6): `LayoutTests/js/` `array-string-recursion`, `array-tostring-and-join`, `toString-recursion` (each: the
  script under `script-tests/` and the `-expected.txt`). `array-string-recursion` is this fork's previous version of
  the test (upstream rewrote it to expect the `RangeError`).

### A6. `/u` regular expressions never start a match inside a surrogate pair

- Fork code: `RegExp::matchInlineAtCodePointBoundaries` (`runtime/RegExpInlines.h:115`, fork PR #299).
  - A sticky or global `/u` regexp whose `lastIndex` is inside a pair matches from the pair's start, as the spec's
    `RegExpBuiltinExec` and V8 do. Upstream: no match.
  - A match is not reported at an index between the two halves. Here the fork differs from V8 too.
- Files: `stress/regexp-unicode-code-unit-read-for-bmp-terms.js`, two expectations;
  `stress/regexp-stringlist-eol-length-groups.js`, one.

### A7. A host time-zone change is seen when the VM is next entered

- `$vm.setHostTimeZone()` bumps `WTF::lastTimeZoneID()`; the VM drops its date and Intl caches on the next entry
  (`runtime/JSDateMath.cpp:519`), not in the middle of the current task. Bun calls `timeZoneDidChange()` itself.
- File: `stress/intl-datetimeformat-default-timezone-change.js`: each check runs in its own `setTimeout`, as the other
  `setHostTimeZone` tests already do. The values expected are unchanged.

### A8. A builtin's stack frame has an empty URL, not `[native code]`

- The lanes build with `ALLOW_LINE_AND_COLUMN_NUMBER_IN_BUILTINS`, so `Array.prototype.map` keeps its code block on the
  frame and the frame's URL is that block's: empty.
- File: `LayoutTests/js/stack-trace-expected.txt`: `map at [native code]` → `map at ` (13 lines).

### A9. A string literal loaded from the bytecode cache is not flagged as an atom

- Fork code: `DecoderStringTable::jsStringFor` (`runtime/CachedTypes.h:132`): loading a cache interns nothing.
- File: `stress/jsstring-definitely-atom-bit.js`: `$skipModes << "bytecode-cache"`. The other modes run it unchanged.

### A10. The bundled ICU is 79.1 (CLDR 49)

- `icu/source.json`. The macOS lanes use the system's ICU, so each test keeps upstream's expectation for ICU older than 79
  (`$vm.icuVersion()`), or adds CLDR 49's text to the list where the test already accepts a list.
- `stress/intl-date-pattern-includes-literal-text.js`: CLDR 49 removed fr's `HH 'h'` pattern: `23 h` → `23`.
- `stress/intl-datetimeformat-resolved-options-am-pm.js`: th's short time pattern is now `HH:mm น.`, and ICU uses it for a
  2-digit hour but not for a numeric one. `resolvedOptions()` reports a 2-digit hour, so the recreated formatter prints
  `10:05 น.` where the original prints `10:05`.
- `stress/intl-extended-timezone-names.js`: CLDR 49 removed zh-Hant's short names for America/Los_Angeles: `PDT` → `GMT-7`,
  `PT` → `洛杉磯時間`.

### A11. A definition that gives a value to a custom value with a setter calls the setter

- Fork code: `validateAndApplyPropertyDescriptor` (`runtime/JSObject.cpp`), the block under `USE(BUN_JSC_ADDITIONS)` in front of
  its last `putDirect`. A definition that gives a value and changes no attribute hands the value to the setter of a
  `CustomValue` that has one and is not read-only, and the property stays what it is. Upstream puts the value in the
  property's place. Since 324876@main a store through a proxy that only forwards ends in such a definition, and Bun has
  custom values whose setters keep state elsewhere (`onmessage`, `Error.prepareStackTrace`). Upstream's comment in
  `definePropertyOnReceiverSlow`, that the definition "replaces the custom value", does not hold here for those.
- The rule stands in two more places. `canPutDirectFast` (`runtime/CommonSlowPaths.h`) sends a class field on a returned
  object to the definition where the name is a custom value: `putDirect()` would put the value in its place. The extra
  properties of a compiled object have it in `tryHandValueToSetterOfExtraProperty` (`aot/object/AOTObjectMethodTable.cpp`).
- What replaces the property as upstream has it: a definition that changes an attribute, a definition of an accessor,
  `delete`. `Object.seal()` and `Object.freeze()` are of the first kind for most objects: `setIntegrityLevel`
  (`runtime/ObjectConstructor.cpp`) defines each property again with `configurable: false`, so the custom value becomes a
  plain value, and a sealed one that can still be written reaches no setter. A `JSFinalObject` and a `JSArray` are sealed
  and frozen by one transition of the structure, which leaves a custom value what it is. Upstream moves that line: a final
  object with indexed properties and an array joined the transition in 325271@main. `Object.preventExtensions()` defines
  nothing.
- When it can go: the rule serves the custom values with a setter that Bun gives to scripts as data properties (`onmessage`
  and `onerror` of the global object, `Error.prepareStackTrace`, `Module.prototype.require`, the `exports` of a compiled
  module). When Bun has none left, the three places go, and the file below gets upstream's line back.
- How to recognize it: a test expects that a native setter did not run, or that a custom value became a plain value, behind
  `Object.defineProperty(o, k, { value })`, `Reflect.set(target, k, v, proxy)`, `proxy.k = v` or a class field
  (`class extends Base { k = v }` where the constructor of `Base` returns the object).
- File: `stress/reflect-set-proxy-receiver-custom-value.js`: `Object.hasOwn(reified, 'value2')` is `true` (upstream:
  `false`). A row of a static table that is not reified keeps upstream's result, so the other lines of the file stand.

### A12. A copy of more than 129 names is a dictionary (upstream: of more than 512)

- Fork code: `JSObject::putOwnDataPropertyBatching` (`runtime/JSObject.cpp`), the constants under `USE(BUN_JSC_ADDITIONS)`.
  `Object.assign()`, a spread and a rest copy are batched while the target stays within 128 transitions, and a name that
  is stored behind that has the limit of a keyed store: the target is a dictionary from its 130th name on. That is what
  upstream had before 328206@main, which gave the batch and the stores behind it the limit of `put_by_id`, 512.
- Why: the run time of compiled programs (`aot/`) builds and reads its copies to the old shape: `isCopiedAsDictionary`
  (`aot/object/AOTObjectAssign.cpp`), `tryAssignCollectedProperties` (`aot/runtime/AOTObjectCopyOperations.cpp`), and the
  extra properties of a compiled object, which it fills through this function. A compiled program must print what plain
  Bun prints, and `Bun.inspect()` shows the shape: it lists a symbol where it was created, unless the structure is an
  uncacheable dictionary. With upstream's limit a copy of 130 to 512 names is no dictionary, its chain of transitions is
  longer than 128, and the first change of an attribute or removal makes it an uncacheable dictionary
  (`shouldDoCacheableDictionaryTransitionForRemoveAndAttributeChange`). A compiled object does not follow that, so two of
  Bun's programs under `test/aot/parallel/objects` (`a-symbol-stands-where-it-was-when-one-of-many-names-is-*`) print
  another order than plain Bun.
- When it can go: when a compiled object lists its symbols last wherever the plain object would be an uncacheable
  dictionary. It does not today for an object literal of more than 128 names either. Then the constants go, and the file
  below gets upstream's lines back.
- How to recognize it: a test expects that the result of `Object.assign()`, of a spread or of a rest copy with 130 to 512
  names is no dictionary (`describe()`), or counts on the speed of one.
- File: `stress/object-assign-many-properties.js`: the copy is asked to be no dictionary up to 129 names (upstream: 512),
  and what a rest copy leaves up to 130 (upstream: every count).

### A13. A synchronous compile of a WebAssembly module runs on the thread that asks for it

- Fork code: `Wasm::Module::completeSync` (`wasm/WasmModule.cpp`). `new WebAssembly.Module()` and `WebAssembly.validate()`
  do the work of their plan themselves. A plan with work for one thread only (less than `wasmSmallPartialCompileLimit`
  bytes of functions, or code in an image) does not go to `Wasm::Worklist`. A larger one goes there first, and the threads
  of the pool compile beside the caller. Upstream enqueues every plan and waits for the pool.
- Why: the pool of helper threads may have no thread for the plan while another compile runs, and the thread that waits
  for it cannot end a collection of its heap meanwhile. With upstream's code an empty module waits 8 to 9 s on 2 to 8
  processors while one large function is optimized.
- How to recognize it: a test that needs a synchronous compile to take a thread of the pool does not get there. A larger
  module is compiled by its caller too, whether a thread of the pool comes or not.
- Files: none is changed. `wasm/stress/shared-helper-thread-pool-sync-compile-during-gc.js` passes as upstream has it, but
  it no longer holds what it was written for: upstream's synchronous compile waits for the thread that the pool promises
  the Wasm class, and here the caller compiles the module. The pool's minimums are upstream's code and have no test here.

### A14. A `var arguments` beside parameter expressions is a variable of its own

- Fork code: the loop over `varDeclarations()` in the constructor of `BytecodeGenerator` for a function. Upstream makes one
  variable of it and of the `arguments` that the parameters' scope has.
- Why: the language has two, and the second starts with the value of the first one.
- How to recognize it: a function that is made in a parameter's default value and reads `arguments` still sees the arguments
  object after the body has assigned to its `var arguments`.
- Files (1): `stress/arrow-functions-as-default-parameter-values.js` (one assertion).

### A15. A match that runs out of steps is made again with a table of failed searches

- Fork code: `interpretBehindMatchLimit()` and `matchRememberingFailedSearches()` in `yarr/YarrInterpreter.cpp`.
- Why: upstream gives a match up after `Yarr::matchLimit` steps (100,000,000) and reports no match, also where there is one. The
  fork still does where its flat program has no such table, or where the search reads a back reference over and over.
- How to recognize it: a pattern that upstream takes a second over and does not match, matches.
- Files (2): `stress/regexp-fixedcount-zero-length-content-backtrack.js` (one assertion),
  `LayoutTests/fast/regex/script-tests/slow.js` with `slow-expected.txt` (one assertion).

### A16. A WebAssembly function body is validated when its module is compiled

- Upstream since e780e1d628 (`--useWasmIPIntLazyParsing`, on): `new WebAssembly.Module()`, `WebAssembly.compile()` and
  `WebAssembly.instantiate()` take a module with a function body that does not validate, and the first call of that
  function throws the `CompileError`.
- Fork code: the default of `useWasmIPIntLazyParsing` in `runtime/OptionsList.h` is `false`. The mechanism is upstream's, and
  the option turns it on.
- Why: the three throw the `CompileError` themselves in V8, and did here before.
- How to recognize it: `new WebAssembly.Module()` throws a `CompileError` where a test expects it from a call of an export.
  A test that uses `assert.compileError()` (it passes `eagerValidate`) or names the option is the same with either default.
- Files (1): `wasm/regress/unreachable-illegal-load-parse-error.js`: `requireOptions("--useWasmIPIntLazyParsing=true")`.

### A17. Six built-ins make their methods when they are made themselves

- Upstream since fe29e6680e: 40 methods are rows of the lazy static tables of `Array` (`isArray`, `of`, `fromAsync`), `Number`
  (`isInteger`), `Object` (`hasOwn`, `groupBy`), `Promise` (`try`), `RegExp` (`escape`) and `String.prototype` (32, from
  `toString` to `toWellFormed`). A row is added to its holder at its first read. The keys of the rows stand in front of
  the keys of what `finishCreation()` makes, in the order of the table, and a read moves none of them. Once every row of
  a holder is added (a copy of the holder with `Object.entries()` does that, and so does a `delete` of one row), the rows
  stand behind the other keys: those that were read in the order of their first reads, then the rest.
- Fork code: `finishCreation()` of `ArrayConstructor`, `NumberConstructor`, `ObjectConstructor`, `JSPromiseConstructor`,
  `RegExpConstructor` and `StringPrototype` makes these methods, in the order from before fe29e6680e. Their rows are not in
  the tables. The members that were rows before (`Array.from`, `Number.isNaN`, the HTML methods of `String.prototype`)
  still are. The 40 names are static atoms, so that no realm looks one of them up by text: 18 are entries of the fork, a
  group of their own in `Source/WTF/wtf/text/AtomStrings.yaml`, and `Tools/Scripts/check-built-in-names-are-static-atoms.ts`
  fails on a name that is given as text.
- Why, first: what a program sees. The own keys of the six stand where they stood before fe29e6680e, whatever the program
  has read, also behind a copy of the holder. And a first read of one of the 40 does no work: as a row it makes the
  function, adds a key and gives the holder another `Structure` (measured for the rows: 8.7 to 9.1 thousand instructions,
  one `Structure`, one `StructureRareData` and about 270 bytes for each first read). A realm pays for the 40 when it is
  made instead: about 38 thousand instructions and 2.1 KB. So the rows are the cheaper form only for a realm that reads
  fewer than five of the 40.
- Why, second: the ahead-of-time compiler. A member that a static table adds at its first read is `isAddedAtFirstRead` in
  the compiler's table of built-ins: every `Function` row is (`attributeWords` in
  `aot/builtins/generator/collect-static-tables.ts`). The compiler counts each read and each call of such a member as its
  first read, which gives the holder a key: `ScanOfBody::noteEffectsOf()` in `aot/facts/AOTScan.cpp` and
  `CalleeSummarizerForLinkEffects::effectsOfCallItself()` in `aot/facts/AOTLinkEffects.cpp` add the bound of
  `InitializeBuiltin` to it, a read and a write of `ExternalState`, and neither asks whether the program lists the keys of
  the holder. So the compiler gives up what it knows about the holder's keys at every such call, and the code around the
  call is not pure. With these 40 as rows, a chain of callbacks that call `trim()` was not fused and a loop over
  `charCodeAt()` was not unrolled (in Bun, `test/aot/parallel/lists/callbacks-of-string-methods.mjs` and
  `test/aot/parallel/turns-laid-out-that-are-come-back-to/a-wide-text-has-turns-of-its-own.ts` count them). Where a
  program can list the keys, `aot/walk/AOTWalkBuiltins.cpp` also puts an `InitializeBuiltin` in front of the first read
  in a function, and it takes the keys of every prototype object for listed.
- These 40 are not all that the compiler's rule meets. 343 other functions of the engine and 134 of Bun are
  `isAddedAtFirstRead` in the table that Bun's build generates (`aot_builtin_table.json`): `Date.prototype.getTime`,
  `Number.prototype.toFixed`, `JSON.parse`, `Object.keys`, `Bun.file`. The engine's were rows before fe29e6680e as well. A
  compiled program pays the same for a call of each of them, so more lines in `finishCreation()` are not the cure for
  those.
- When the rows can come back: when no read of a row can be observed, neither in the order of the own keys nor in what the
  compiler takes a call to do, and when the rows cost a realm no more from its sixth first read on. Then the lines in the
  six `finishCreation()`, the 18 names in `AtomStrings.yaml`, the fork's test and this section go.
- The guard: `bun Tools/Scripts/aot/check-function-rows-of-static-tables.ts` fails when a static table has a function row
  that `Tools/Scripts/aot/function-rows-of-static-tables-expected.txt` does not list. After a sync that is a member that
  upstream added as a row or moved out of `finishCreation()`. A moved one belongs in this section.
- How to recognize it: a test lists the own keys of one of the six, and expects a method in the place of its row: in
  front of the keys that the holder is made with or, after a copy of the holder or a `delete` of a row, behind them in the
  order of the reads.
- Files (0). The fork's own test of it is `stress/bun-built-in-methods-are-made-with-their-holder.js`.

---

## B. The test cannot pass in a mode or build we run: narrowed, not changed

| file(s) | directive | reason |
|---|---|---|
| `stress/type-check-hoisting-array-check-contravened-by-other-callee.js` | `if $jitTests then defaultNoEagerRun(*NO_CJIT_OPTIONS) else skip end` (upstream: `defaultNoEagerRun`) | it expects `reoptimizationRetryCount()` of 0 for four functions. Beside a compiler thread, about one process in a hundred compiles `sumRowsOrSkip` with an array check that its rows then fail (`BadIndexingType` at bc#16, until the code is jettisoned), and the test reads 1: `bad value: 1 expected: 0`. 11 of 3,000 runs with the options of the `default` mode and the lto shell of Linux x64, 0 of 3,000 with `NO_CJIT_OPTIONS`. The directive is the one of upstream's other tests that count reoptimizations (`stress/reoptimize-from-loop-after-own-exits.js`) |
| 35 × `stress/ffi-*.js` | `--useExecutableAllocationFuzz=false` added to `requireOptions` | the `ftl-eager-no-cjit` mode fails executable allocations at random; `bun:ffi`'s thunks have no fallback tier and throw `RangeError: Out of memory`. Same opt-out as `wasm-loop-consistency.js` |
| `stress/taintedness-tracking-wasm-proxying.js`, `stress/wasm-funcref-table-grow-gc-marking-gap.js`, `stress/wasm-gc-structureid-cast-optimization.js`, `stress/wasm-table-constructor-wrapper-function-default.js` | `requireOptions("--useExecutableAllocationFuzz=false")` | since 328276@main a module allocates executable memory for its entry gates when it is instantiated (`CalleeGroup::tryCreateEntryGates()`), and a refusal is `LinkError: Out of executable memory`. Both are upstream's code. The `ftl-eager-no-cjit` mode refuses one such allocation in ten. 60 runs a file with the two fuzz options and the release shell of Linux x64: 13, 60, 5 and 10 fail with that message, and no run of the other stress tests that use WebAssembly. Same opt-out as upstream's `wasm-loop-consistency.js` and `wasm-error-message-cross-threads.js`. It goes when upstream's files have it, or when a group whose gates cannot be made runs without them |
| `stress/sampling-profiler-bound-function-name.js` | `requireOptions("--useExecutableAllocationFuzz=false")` | with the DFG enabled it waits for the stack `foo < baz`, which exists only once the DFG has inlined the bound function. In the same mode, a process in which the compilations of `baz` and its caller fail sees `foo < bound foo < baz` for the 50 s the test allows itself |
| `stress/sampling-profiler-line-column.js` | `$skipModes` for `ftl-eager`; the lines it waits for are 13 to 18 (upstream: 11 to 16), because the two lines added at the top move `test()` down by two | it waits for a sample of `test()` with a line inside `test()`. A frame of FTL code is sampled with no line (4294967295), so a sample has to fall into the few milliseconds before `test()` is compiled by the FTL; a process that misses them waits its 50 s in vain. 35 of 600 runs on a busy machine with `main`'s own shell (87ee10da), each over in under 5 s or never |
| `stress/intl-datetimeformat-language-change-mid-construction.js` | `serial!` | a worker changes the language every millisecond, and the test fails when the formatter that comes out of the cache names one old language for 25 turns of the event loop (1 ms) while a formatter built afresh names the new one. `WTF::overrideUserPreferredLanguages()` stores the new language, lets `languagesLock` go, and only then, in `languageDidChange()`, bumps the epoch by which a VM entry resets the cache. A worker that loses its processor in between leaves the main thread up to 360 such turns (10 ms, a time slice): the reset is late, not dropped, and no larger number of turns would do. 1,000 runs a cell with `main`'s own shell (b83d8a12, `linux-arm64-lto-hardened`): 0 alone, and 0 pinned to 4, to 2 and to 1 processor with nothing beside it; beside one busy loop a processor 2 on 4, 4 on 2 and 23 on 1; 7 with eight of it at once on 4. `serial!`, the runner's own directive, runs it behind the parallel tests |
| `stress/buffer-accessor-jit-byteoffset.js`, `-fractional-value.js`, `-large.js` | `$skipModes << :lockdown` | they check `numberOfDFGCompiles()`; lockdown runs with the JIT off |
| `stress/regress-174463162.js` | `$skipModes` for `dfg-eager`, `dfg-eager-no-cjit-validate`, `ftl-eager`, `ftl-eager-no-cjit`, `no-cjit-collect-continuously` | its `$vm` helper scribbles a live cell's header; a collection before the script ends marks a cell with no Structure. Only the `--collectContinuously=true` modes collect that early. Upstream's bots hit it too |
| `stress/regexp-legacy-static-properties-rematch-failure.js` | `$skipModes` for `regexp-image-mode`; two groups of one name at the end of the pattern | after a `test()` that matched, it expects the second match, which `RegExp.lastParen`, `RegExp.$1` and the setter of `RegExp.input` start for the captures, to run out of stack and throw a `RangeError` (upstream 191803bb23). `RegExp.lastMatch`, `leftContext` and `rightContext` start no second match since upstream 3a02a45241, and the test expects their values. A flat program, which runs the second match in every mode, and the code of an image make it within `--maxRegExpStackSize=65536`: the properties have their values and `exec()` returns the 1601 entries. No flat program takes two groups of one name, so that pattern still runs out of stack |
| `wasm/stress/prologue-stack-overflow.js` | `$skipModes` for `wasm-eager-jettison` | it counts the overflows that start the stack at a caller that runs FTL code, and expects one for each shape of call. The mode (`--forceCodeBlockToJettisonDueToOldAge=true`) takes the caller's FTL code at any collection. In this fork one full collection runs between the warm-up and the first frames that overflow (at about 12 MB of heap), and the 257 calls of the sweep do not bring the caller back to the FTL: the sweep finds 103 overflows at the caller and none of them below FTL code. Where the stack starts is as upstream expects |
| `wasm/regress/298930.js` | `skip if $asan` | ASan's fake stack moves `ConstExprInterpreter`'s `MarkedArgumentBuffer` off the stack the collector scans |
| `LayoutTests/.../wasm/core/js/simd/simd_f32x4_cmp.wast.js` | `skip if $asan` | `RunLoopGeneric`: the collector thread starts a timer while it is in `fired()` without the lock; `ASSERTION FAILED: !isScheduled()`. Only assertion builds see it, and of our lanes those are the asan ones |
| `wasm/stress/memory64-overflow.js` | `slow!` | past the 300 s hard timeout under ASan in `wasm-collect-continuously` |
| `stress/function-toString-native-one-line.js` | none; test fixed | its walker was a top-level `function`, so a property of `globalThis`, and its own source contains the `[native code]` it looks for. It is a `const` |
| `stress/new-largeish-contiguous-array-with-size.js` | `--smallHeapRAMFraction=0.25`, `--mediumHeapRAMFraction=0.5` added to `runWithRAMSize` | it allocates 1,000 arrays of 50,000 elements and then bounds `gcHeapSize()` at 10,000,000 without asking for a collection. With `USE(MEMORY_FOOTPRINT_API)`, which Bun's builds have, the two fractions are 0.8 and 0.9, so the heap may pass the bound before a full collection; more often, the more processes share the processors. The bound holds for the values of a build without it, which the test names |

`$asan` and `slow!` are fork additions to the runner, see D.

---

## C. Known gaps: skipped with `TODO(bun)`

| file(s) | what is missing |
|---|---|
| `microbenchmarks/parse-line-comment.js`, `stress/class-subclassing-function.js` | `SourceCodeKey::operator==` does not compare source text (3186362fe1a8). Two sources of the same length, flags, name and host whose 24-bit `StringImpl::hash()` collide share a code cache entry, and the second runs the first's code. 3 collisions in 20,000 same-length sources measured |
| `microbenchmarks/regexp-buffer-boundary-anchor-start.js`, `-anchor-end.js`, `stress/regexp-boundary-assertions.js`, `stress/regexp-buffer-boundaries-anchoring.js` | upstream's RegExp buffer boundaries (`\A \z \Z`, 2f66f5ed23f9). Sync #455 brought the tests but not the `yarr/` changes: no feature, no `--useRegExpBufferBoundaries` |
| `stress/module-loader-promise-then-tampered.js` | `globalFuncImportModule()` wraps the loader's promise and resolves the wrapper through `resolve()`, which looks up `Promise.prototype.then`. The fast path that avoided it (8a5ce3999589) is unreachable since the loader rewrite (4a638109b905) |

---

## Not changed: the result depends on the load of the machine

Upstream's tests as upstream has them. A failure with the message given here is not a regression.

None at present.

---

## TestWTF (`Tools/TestWebKitAPI/Tests/WTF`)

Upstream's too, and run by the `test` job.

| file | change | reason |
|---|---|---|
| `StringImpl.cpp` | `WTF.StringImplStaticToAtomString` expects the atom that `AtomStringImpl::add()` makes of a static string to be static, and `WTF.ExternalStringAtom` expects the atom of an external string to have characters of its own | on purpose, as in A. The atom of a static string that is no atom lives as long as the atom table (`holdAtomOfStaticString()` in `wtf/text/AtomStringImpl.cpp`) and is not counted, so that threads which share it write no count. An atom owns its characters (`AtomStringImpl::ownsCharacters()`): an external string never becomes the atom, so the free function of its embedder runs on the thread that drops the string |
| `AtomString.cpp` | `WTF.AtomStringConcurrentAddAndRemoveInShards`, `.AtomStringAddedWhileItDiesOnAnotherThread`, `.StaticAtomStringsAreFoundOnEveryThread`, `.AtomStringHasAtomOfLengthAtLeastSeesEveryShard` and `.StripedUniquedStringTableShardsDoNotWaitForEachOther` are the fork's own, compiled only with `USE(BUN_JSC_ADDITIONS)` | they hold the atom table of the process to its shards (`StripedUniquedStringTable`, `wtf/text/UniquedStringTable.h`): one atom for a text whichever way and on whichever thread it is asked for, each static atom found in the shard of its hash, an atom gone from its shard with its last reference, `AtomStringImpl::hasAtomOfLengthAtLeast()` seeing every shard, and a thread inside the lock of one shard not holding up a thread in another. Upstream has one table and one lock |
| `AtomString.cpp` | `WTF.ContendedNameBecomesImmortal`, `.ImmortalAtomsAreFoundAmongThreads`, `.OtherContendedStringStaysCounted` and `.AtomStringBecomesImmortalWhileOtherThreadsDropIt` are the fork's own, compiled only with `USE(BUN_JSC_ADDITIONS)` | they hold a short atom or registered symbol whose count threads with a VM contend for to becoming immortal (`StringImpl::didContendForRefCount()`), and any other string to staying counted |
| `Threading.cpp` | `WTF_Thread.SchedulingAttributesFollowQOS` and `.HighPriorityThreadsRestoresClampWhenReenabled` are compiled only without `USE(BUN_JSC_ADDITIONS)` | on purpose, as in A: `Thread::updateSchedulingAttributes()` (`wtf/posix/ThreadingPOSIX.cpp`) does nothing on Linux, so a thread keeps the scheduling policy, nice level and utilization clamp of the process that embeds it. The tests expect upstream's mapping from QOS |
| `StackTraceTest.cpp` | `StackTraceTest.StackTraceWorks` and `.CaptureStackTraceLimitAndSkip` are `DISABLED_` on Linux | the build, as in B: `DEFAULT_CFLAGS` in `Dockerfile` has `-fno-unwind-tables -fno-asynchronous-unwind-tables`, and glibc's `backtrace()` then returns its own frame alone |
| `HashMap.cpp` | the two `WTF_HashMapBorrow.*` tests and the five `WTF_HashMapBorrowDeathTest.*` tests are compiled only without `USE(BUN_JSC_ADDITIONS)` | on purpose, as in A: `HashTable::setIsBorrowed()` (`wtf/HashTable.h`) is deleted and `crashIfBorrowed()` is a debug assertion there, because no code of WTF, JavaScriptCore or bmalloc borrows a hash table; a `Borrow` of a `HashMap` does not compile. The tests make one and expect a change of the map under it to crash. The two borrow tests of `RobinHoodHashMap.cpp` run as upstream's: `RobinHoodHashTable` has upstream's flag and its `RELEASE_ASSERT`. The guard goes when that block of `HashTable.h` goes |
| `Packed.cpp` | `WTF_Packed.StructSize` and `.PackedAlignedPtr` expect the size and alignment of a plain pointer with ASan on Linux | on purpose: LeakSanitizer only follows whole, aligned pointers, so `PackedAlignedPtr` (`wtf/Packed.h`) does not pack there |
| `StringBuilder.cpp` | the `JSONEscape*` tests are the fork's own | they hold `appendEscapedJSONStringContent()` (`wtf/text/StringBuilderJSON.h`), which the fork vectorizes, to a scalar escaper, to its buffer, and to its check that the output has six characters of room for each one of the input |
| `PtrTag.cpp` | the file is the fork's own | `WTF::removeReturnAddressSignature()` (`wtf/PtrTag.h`) gives the return address of a function that signs the one it saves. The function is compiled with `pac-ret` on ARM64 Linux in every build. On a processor without pointer authentication nothing is signed and the test passes whatever the code does |
| `StringImpl.cpp` | `WTF.SymbolRegistryPrivateSymbolHashesByKey` is the fork's own | it holds a private registered symbol to the hash of its key's characters (`RegisteredSymbolImpl::create()`, `wtf/text/SymbolImpl.cpp`); upstream numbers every symbol as it is created. The parser's names for class fields with computed names are such symbols (`IdentifierArena::makePrivateIdentifier()`). The registry makes one again once the last reference to it is gone, and the order of a variable environment, which reaches the bytecode, goes by the hash |

---

## D. Runner scripts

- `Tools/Scripts/run-javascriptcore-tests`: `--no-slow` and `--asan`, passed on to `run-jsc-stress-tests`; the port lookup
  also runs wherever `--jsc-only` is given (so the JSCOnly port can be tested on macOS and Windows, where `jsc` is
  `<root>/bin/jsc`).
- `Tools/Scripts/run-jsc-stress-tests`: `--asan` sets `$asan`, for `//@ skip if $asan`.
- `Tools/Scripts/webkitdirs.pm`: on Windows the machine's architecture is read from the registry (no `uname`; an emulated
  x64 perl on Windows-on-ARM reports `AMD64`); `ARM64` as cmake on Windows spells it is `arm64`.

---

## The fork's own tests

Not upstream's: a sync neither brings nor changes them. Most are named `stress/bun-*.js`. Regression tests for fixes meant to go upstream are named the way upstream names its tests.

| file | what it holds the engine to |
|---|---|
| `stress/bun-name-of-a-key-cut-out-of-a-long-string-owns-its-characters.js` | the name that a property or a `Symbol.for()` symbol gets from a key that is a flat substring of a long string has characters of its own (`AtomStringImpl::ownsCharacters()`, `RegisteredSymbolImpl::create()`): in a snapshot of the heap the name's cell counts no more than a string of its text alone, where the key counts a part of the long string |
| `stress/bun-code-under-a-scope-extension-is-compiled-for-it.js` | a program, an indirect eval and a Function that run under a scope extension of the global object (`$vm.evaluateWithScopeExtension`) are compiled for it: a bare call of a function found on the extension has the extension as `this`, also where the code cache has the text compiled without an extension (`SourceCodeFlags::taintedByWithScope`), where the program is handed over compiled, in a nested function that the parser skips through the `SourceProviderCache` (`Parser::parseFunctionInfo`), and where the disk cache of the program holds code without an extension (`CodeCacheMap::fetchFromDiskImpl`; the bytecode-cache run without `--forceDiskCache=true`) |
| `wasm/gc/bun-ipint-array-get-set-with-aot.js` | with `--useAOT=1`, in a build without assertions, the 4-byte elements of a WebAssembly array begin behind the shape word of the cell, 4 bytes past `alignedOffsetOfData()`. IPInt's inline `array.get` and `array.set` know that offset alone and leave such an array to the slow path (`arrayGetSetMetadata()` in `wasm/WasmIPIntGenerator.cpp`). The test holds what they read and write against what `array.new_fixed`, `array.new_data`, `array.new` and `array.fill` wrote, at the first and the last index, for i32 and f32; an i64 array is the control |
| `stress/bun-async-context-propagation.js` | the embedder's async-context slot is captured when a job is scheduled and current while it runs |
| `stress/assignment-result-is-written-after-its-store.js` | the variable that takes the result of a compound or chained assignment gets it after the store: `o = (o.c += 1)` stores into the object |
| `stress/assignment-to-own-name-of-sloppy-function-expression.js` | an assignment to the name of a sloppy function expression, which changes nothing, has its value |
| `stress/with-binding-deleted-by-unscopables-getter.js` | a binding of `with` that its `@@unscopables` getter deletes reads as undefined in sloppy code |
| `stress/with-binding-deleted-by-unscopables-getter-loljit.js` | the same with `--useLOLJIT=1` |
| `stress/string-replace-remove-dense-character.js` | `replace()` removes every occurrence of one character (`appendRangesBetweenOccurrences()` in `runtime/StringPrototypeInlines.h`), in Latin-1 and UTF-16 texts, however close the occurrences are |
| `stress/eval-in-parameter-expression-declares-in-function.js` | a sloppy `eval()` in a parameter expression declares its variables in the function, outside of the parameters and the body |
| `stress/eval-that-declares-nothing-beside-parameter-expressions.js` | behind a sloppy `eval()` in the body, a parameter beside parameter expressions is looked up when it is read: it is found, whatever has the same name outside of the function |
| `stress/super-property-checks-this-first.js` | a `super` property that is written or deleted in front of `super()` throws before its key and its value are evaluated |
| `stress/proxy-call-throws-in-realm-of-caller.js` | a call of a proxy that cannot be made, and `new` of a host function that is no constructor, throw in the caller's realm |
| `stress/for-of-and-for-in-check-tdz-of-assigned-variable.js` | `for (x of ...)` and `for (x in ...)` throw where `x` is not initialized yet |
| `stress/object-literal-duplicate-accessors-keep-key-order.js` | two accessors of one kind and name in a literal or class keep the place of the first one |
| `stress/object-literal-computed-key-is-converted-before-value.js` | a computed key in a literal becomes a property key before its value is evaluated |
| `stress/async-function-rejects-when-its-body-is-too-deep.js` | an async function whose body is too deep to generate rejects, and does not throw at its caller |
| `stress/async-function-called-near-end-of-stack-compiles-later.js` | an async function whose body is too deep to compile where it is first called still compiles when it is called from an empty stack |
| `stress/async-function-body-is-generated-again-after-failure.js` | an async function whose body could not be generated with its wrapper rejects, and runs at a later call that has enough stack, with room for the locals that live across an `await` (`resizeAsyncFunctionGenerator` in `runtime/JSAsyncFunctionGenerator.cpp`) |
| `stress/instanceof-that-throws-keeps-destination.js` | an `instanceof` that throws after an OSR exit leaves the variable it assigns to alone |
| `stress/array-pattern-does-not-close-iterator-whose-value-throws.js` | an array pattern does not call `return()` of an iterator whose result throws from `done` or `value` |
| `stress/class-field-new-target-in-arrow-function.js` | `new.target` in a class field or static block is undefined, also inside an arrow function of global code |
| `stress/generator-arguments-eval-and-var.js` | `arguments` in a generator or async function is the one of its wrapper, also where only `eval()` asks for it and where the body has a `var arguments` |
| `stress/generator-var-arguments-is-variable-of-body.js` | a `var arguments` in a generator or async function is a variable of the body, as in a plain function: a function of that name in a block assigns to it, `eval()` finds it, and the closures of parameters do not (A14) |
| `stress/var-arguments-beside-parameter-expressions.js` | a `var arguments` beside parameter expressions is a variable of its own that starts as the arguments object (A14) |
| `wasm/stress/marking-helper-leaves-collection-of-sleeping-agent.js` | a marking helper with nothing to do gives its thread back to the pool of helper threads when its collection has waited `gcHelpersLeaveDelayMS` for a mutator to poll (`SlotVisitor::drainFromShared`): an agent sleeps in `Atomics.wait()` with a collection under way, once with the conn and once behind its collector thread, the pool then runs no helper and is asked for none, a collection of the main heap has helpers, and a module is compiled by more than one thread of the pool. It fails with `--gcHelpersLeaveWhenConductorIsAway=0` |
| `stress/marking-helper-comes-back-to-its-collection.js` | a helper that left is asked for again where its collection has work (`Collector::recallHelpers`): with `--gcHelpersLeaveDelayMS=0`, a synchronous collection takes more tasks of the pool than it has helpers |
| `stress/marking-helper-stays-in-its-collection-with-the-leave-off.js` | with `--gcHelpersLeaveWhenConductorIsAway=0` a helper has upstream's lifetime: no task of a helper ends without work, and no collection takes more tasks of the pool than it has helpers |
| `wasm/stress/sync-module-validation-runs-on-caller.js` | `new WebAssembly.Module()` and `WebAssembly.validate()` take no task of the pool for a module with work for one thread, are through while the only thread that the pool may run is in another compile, leave no plan in the queue of the worklist (`Wasm::Worklist::removeCompletedPlan`), and report the first function that does not validate (A13) |
| `wasm/stress/rejected-async-compile-keeps-nothing.js` | `WebAssembly.compile()` of a module that does not parse keeps no plan in the worklist (`Wasm::Worklist::enqueue`): 150 rejected modules of 1 MB leave the footprint of the process where it was |
| `wasm/stress/parse-error-keeps-nul-in-name.js` | the message of a WebAssembly parse error quotes a name whole, with the NULs in it: the module and the field of an import, which reach the message as `String`, and the name of an export, an `AtomString` (the two overloads of `FailureHelper::makeString`, `wasm/WasmParser.h`). Upstream formats them with `WTF::toString()`, which prints a name up to its first NUL |
| `stress/bun-aot-builtins-table.js` | the ahead-of-time compiler's table of built-ins (`Source/JavaScriptCore/aot/builtins/*.builtins.ts`) agrees with the engine. **After a sync that removes, renames, moves or reimplements a built-in that the table knows this fails, and each line it prints names the entry to fix.** |
| `stress/sort-scratch-double-pivot.js` | double arithmetic in the comparator of an inlined sort stores no double into an Int32 array |
| `stress/regexp-flat-program-drops-frames-of-empty-turns.js` | the flat program of a regular expression that drops the frames of empty turns (`DropsEmptyTurnFrames` in `yarr/YarrFlatProgramBuilder.cpp`, `matchDroppingFrames` in `yarr/YarrInterpreter.cpp`) answers as the program that keeps them |
| `stress/array-sort-inline-int32-double-comparator.js` | an earlier, smaller test for the sort fix |
| `stress/bun-definition-of-a-value-reaches-the-setter-of-a-custom-value.js` | a definition that gives a value and changes no attribute, and every store through a proxy that ends in one, calls the setter of a custom value with the holder and in the holder's realm, and leaves the property a custom value; a definition that changes an attribute, an accessor definition and `delete` replace it (A11) |
| `stress/bun-json-parse-long-string-has-the-width-of-its-text.js` | a long string value of `JSON.parse` has the width of the text it is parsed from, also where the same value was parsed from text of the other width before (`JSONCache::longStringMatches`) |
| `stress/bun-streaming-json-parse-text-that-ends-after-a-backslash-is-incomplete.js` | `streamingJSONParse()` (Bun.JSONL) answers "needMoreData" for text that ends right after a backslash in a string, as it did before WebKit/WebKit@25d03d20cc, and "error" for an escape that no further text completes (`Lexer::lexStringError`, `USE(BUN_JSC_ADDITIONS)`). This is one cut of several: text that ends inside a `\uXXXX` or behind the sign of an exponent is still an "error", as before the merge. oven-sh/WebKit#638 is open for those |
| `stress/generatorification-many-handlers.js` | `BytecodeGeneratorification` finds the exception handler of each `yield` and `await` without a table of one entry per bytecode: each of many nested handlers catches what the one inside it throws, and at every boundary of a block the innermost handler counts |
| `stress/bun-unshift-of-one-element-moves-the-start-of-a-long-dense-array.js` | with `--keepDenseArraysDense=1`, which a process that runs a compiled image has, `unshift()` of one element onto an Int32, Double or Contiguous array above the shift threshold moves the start of the elements and copies nothing: `JSArray::fastUnshift()` (WebKit/WebKit@293f970fc4) returns for it, as `fastShift()` does |
| `stress/bun-without-nonextensible-applies-to-private-*.js` (ten files), `wasm/gc/bun-without-nonextensible-applies-to-private-fields-and-methods.js` | with `--useNonExtensibleAppliesToPrivate=0`, which Bun and every process that runs a compiled image have, an object that is not extensible takes a private field and the brand of private methods, as before WebKit/WebKit@b0be2f45a9. Nine are upstream's tests from before that commit. One is a frozen array, whose elements stay read-only behind the definition. One runs `stress/immutable-properties-private-names.js` again: an object with immutable properties and a WebAssembly GC object are refused by tests of the engine's own (`JSObject::definePrivateField`, `JSObject::setPrivateBrand`) |
| `stress/bun-object-assign-calls-indexed-setters-on-the-chain.js` | `Object.assign()` stores with `[[Set]]` on its fast path too: an indexed setter on the target's prototype chain is called, and a read-only element there refuses the store |
| `stress/bun-object-assign-keeps-indexed-property-attributes.js` | `Object.assign()` stores onto an element that the target already has and keeps its attributes: one that is non-enumerable or not configurable stays so, and a read-only one refuses the store |
| `stress/bun-arrays-become-prototypes-below-immutable-prototypes.js` | with `Object.prototype` and `Array.prototype` immutable and a setter under an index on a class prototype, an array or an object with elements that becomes a prototype keeps the storage it has; reads, stores and changes of length on it and through its heirs answer as the language says |
| `stress/function-prototype-call-not-called-as-a-method.js` | `f.call(...)` is compiled to a call of `f`, so only other ways reach `Function.prototype.call` itself: `call.bind(f)`, `Reflect.apply`, `call.call` and `call.apply`. Through each of them `this`, the arguments and `new.target` arrive as they should, and a callee that is not callable is a `TypeError`, in every tier |
| `stress/regexp-greedy-group-in-tail-position.js` | a greedy `*` or `+` group that nothing can fail after runs without the state of its earlier iterations: `exec()`, `match()` and `replace()` give the listed results |
| `stress/regexp-greedy-group-with-minimum-can-match-empty.js` | `YarrPattern` drops the minimum of a greedy group that has no maximum and whose body can match the empty string: the results are the same as with the minimum |
| `stress/regexp-long-source.js` | the limit of 1 MiB on the source of a pattern does not include the text of character classes made only of characters and ranges, up to 4 MiB in all. Everything else is "too large" where it was before |
| `stress/regexp-lookaround-releases-paren-contexts.js` | YarrJIT frees the state of the groups in a lookaround once the lookaround has matched: a search over a long input finds its match, where it used to run out of stack and report none |
| `stress/regexp-jit-out-of-stack.js` | where the code of YarrJIT runs out of stack, the flat program or the bytecode that is run in its place finds the match |
| `stress/regexp-ignore-case-agrees-with-to-upper-case.js` | without the `u` and `v` flags, `i` compares characters by what `toUpperCase()` makes of them (`yarr/YarrCanonicalizeUCS2.cpp`), for every character that `Source/JavaScriptCore/ucd` has. ICU 79 has four pairs of Unicode 18 that `ucd` (17.0) doesn't: `toUpperCase()` maps them, and `i` leaves them apart with and without `u` |
| `stress/regexp-group-names-are-identifiers.js` | the name of a group is made of the characters that an identifier is made of (`isIdentifierStart()` and `isIdentifierPart()` in `yarr/YarrParser.h`) |
| `stress/regexp-failed-search-without-back-reference.js` | a search that has failed before it read a back reference is not made again for other captures, and one that has read it is (A15) |
| `stress/regexp-failed-search-with-same-captured-text.js` | beside references the table of failed searches goes by the captured text and not by its bounds: a search is left out where the same text was captured elsewhere, and is made where another was |
| `stress/regexp-match-behind-the-match-limit-again.js` | a regular expression that has reached the match limit once goes to the table of failed searches at once from then on (A15) |
| `stress/regexp-match-behind-the-match-limit.js` | a match that takes the JIT more steps than `Yarr::matchLimit` is made again with a table of failed searches (A15). One pattern spends the limit, which takes half a second, so it runs in one mode |
| `stress/regexp-table-of-failed-searches.js` | that table, without the JIT, where it comes in after a few steps for each character: the listed searches find their matches |
| `stress/regexp-many-single-character-alternatives.js` | a long run of neighbouring one-character alternatives becomes several character classes: matches are right at the sizes around each split, and at 50,000 alternatives, where finishing one class was quadratic |
| `stress/regexp-repeated-group-saves-the-alternative-that-matched.js` | before each iteration of a repeated group YarrJIT saves only the frame slots of the alternative that matched the iteration before: patterns that backtrack into earlier iterations give the listed results |
| `stress/regexp-repeated-group-with-many-alternatives.js` | a repeated group of up to 16,000 capturing alternatives matches, and only the last iteration's capture is set. Compiling such a group was quadratic |
| `stress/regexp-tail-loop-with-many-alternatives.js` | the pass that lets a tail loop match a run of characters stops after a fixed amount of work: matches are the same whether or not it reaches the end of the loop, up to 12,000 alternatives and with classes of a million code points |
| `stress/regexp-bytecode-of-deeply-nested-fixed-count-groups.js` | the bytecode compiler of regular expressions takes a time in proportion to the depth of a nest of groups with a fixed count: no more than three times what it takes for lazy groups, at two depths |
| `stress/regexp-flat-program-counts-turns-of-alternatives-tried-once.js` | a pattern with a `^` in one alternative and none in another: the flat program that counts turns (`yarr/YarrFlatProgram*`) walks the alternatives that are tried once and their copies in the bytecode's order, and counts the same turns |
| `stress/regexp-flat-program-many-groups-and-surrogates.js` | in unicode mode the flat program skips positions where the first characters cannot match, counting a surrogate pair as one character, and after a failed attempt resets only the captures the attempt can have written: results match the bytecode interpreter |
| `stress/regexp-flat-program-runs-before-back-references.js` | a run in front of a back reference: the flat program knows what the reference begins with, keeps no undo frame for a capture that is set again before anything reads it, and hands a long search to a second program that goes from one possible end of the run to the next: results match the bytecode interpreter |
| `stress/regexp-image-mode-skips-starts-behind-a-failed-run.js` | the code a build makes for a pattern, and a flat program: once a run without an upper bound has failed at all its ends, the next attempt begins behind the starts that would only enter the same run, and with several alternatives the run remembers how far it failed: results match the sticky form asked at one place after the other |
| `stress/regexp-lazy-run-that-stops-at-its-first-end.js` | where a pattern is analyzed, a lazy run in front of one unit becomes a run that never goes back (`.*?\]` as `[^\]]*\]`) if nothing stands behind the unit, or a run that takes all the first takes: results match the same pattern with an upper bound on the run, which is left as written |
| `stress/regexp-reference-to-a-group-that-reads-nothing.js` | flat programs: a reference to a group that holds only a lookahead reads nothing, so what stands in front of the reference is not limited to what the lookahead accepts; a group still open at the end of the input has no first unit to read |
| `stress/regexp-one-set-or-run.js` | flat programs: a pattern that is one set, or a run of one set, answers as the same pattern on the machine does |
| `stress/regexp-flat-program-memoizes-unbounded-runs.js` | the flat program memoizes where the rest of an unbounded run has failed, keys entries only by the capture bounds a backreference can still read, and records a failed search under the bounds it started with: results and turn counts match the bytecode interpreter |
| `stress/regexp-flat-program-remembers-failed-searches-beside-references.js` | beside references the flat program's table of failed searches has an entry for each set of the referenced groups' bounds: results and turns are the bytecode's |
| `stress/regexp-flat-program-rests-from-table-beside-references.js` | a search beside a back reference that finds no answer in the table of failed searches for a long time goes on mostly without it, and returns to it at the first answer, with the results and turns of the bytecode |
| `stress/regexp-flat-program-goes-on-behind-match-limit.js` | where the JIT counts no turns, the flat program goes on past `matchLimit` steps and finds the match |
| `stress/regexp-flat-program-texts-behind-runs.js` | a flat program whose start scan is selective (`\/[^\/]*\.log`) looks once for the text that every match holds behind a run without a bound, when its attempts have come 128 units without a match and as many are left: results are those of a search written out by hand, and the bytecode's |
| `stress/regexp-flat-program-guarded-loops-keep-ends-of-runs.js` | a search that walks the run of a loop like `(?:(?!-->).)*` again from many places keeps where such runs end (`UnguardedRunEnds` in `yarr/YarrFlatProgramMatcher.cpp`): it finds the same matches, in time in proportion to the subject. Without that the test times out |
| `stress/regexp-flat-program-guarded-loops-keep-ends-in-long-subjects.js` | the same where a pattern has many such loops and the subject is long: the ends are kept by longer blocks, so that every loop has room. Without that the test times out |
| `stress/regexp-flat-program-alternative-at-input-end.js` | a flat program of a pattern with an alternative that begins with `$` (`\/name\|$`) still searches for where a match can begin and for the text that the other alternatives hold, and tries the end of the subject last: `(?:R)\|$` finds what R finds, or the end |
| `stress/regexp-flat-program-start-pair.js` | a flat program of a pattern that begins with a text looks through a subject of 64 units or more for two units of the text, a vector at a time, before it asks its start table: it matches where `indexOf` finds the text |
| `stress/regexp-flat-program-guarded-loops.js` | the flat program takes the characters that a negative lookahead in a loop cannot begin with as a run (`runOfUnguardedCharacters()` in `yarr/YarrFlatProgramBuilder.cpp`): `(?:(?!\*\/).)*`, and the `(?:(?!(?:^\|\/)\.).)*?` of patterns made from globs |
| `stress/regexp-image-code-hands-long-searches-over.js` | with `--useRegExpImageMode=1`, in a `jsc` that has the ahead-of-time compiler: the code of a pattern stops after nine turns a unit and 65,537, and the match is made again by the flat programs, which find it. Nothing here takes the JIT to its own limit. In a `jsc` without the compiler the option changes nothing, and both runs hold the JIT to the same answers |
| `stress/switch-string-substring-of-base-widened-by-atomization.js` | a `switch` over strings that reads the characters of a substring in place, in its base, goes by the width that the base has now: atomizing the base may have put an equal 16-bit string in its place since the substring was made (DFG and FTL) |
| `stress/bun-weak-map-and-set-shrunk-before-eden-collection.js` | the buffer of a `WeakMap` or `WeakSet` counts in the heap's size as it is behind a collection (`WeakMapImpl::reconcileWeakReferencesAtGCEnd`; upstream counts it as the last visit found it), but an eden collection never leaves that size below what the collection before it left: a buffer that shrank stops counting at the next full collection |
| `stress/intl-timezone-posix-style.js` | `EST5EDT`, `CST6CDT`, `MST7MDT` and `PST8PDT` stay aliases of their `America/*` zones (tc39/ecma402#1103) on every ICU, including those where CLDR treats them as canonical zones (45 and earlier, 49 and later): accepted, kept as written, not in `supportedValuesOf`, same offsets and names as the primary zone, and resolved to it when they are the host's zone |
| `stress/temporal-calendar-gregory-near-min-date.js` | the `gregory` calendar agrees with the ISO calendar in the first years of Temporal's range: reading fields, building from fields and formatting (`prolepticGregorianChangeDate`, `runtime/JSDateMath.h`) |
| `stress/inline-cache-stub-freed-during-call-to-custom-setter.js` | an inline cache stub that has called native code stays until the call returns, also when the callee signed the return address that it saved (`JITStubRoutineSet::mark`). The setter of `$vm`'s `customAccessor` is compiled with `pac-ret` on ARM64 Linux in every build. On a processor without pointer authentication nothing is signed and the test passes whatever the code does |
| `stress/bun-return-address-of-function-is-signed.js` | with `ENABLE(RETURN_ADDRESS_SIGNING)` a function signs the return address that it saves in LLInt, Baseline, the DFG and the FTL alike: `$vm.returnAddressOfCallerIsSigned()` signs the address again and compares. Elsewhere, and on a processor without pointer authentication (`$vm.functionsSignReturnAddress()`), the test ends at once |
| `stress/bun-return-address-with-wrong-signature-is-not-returned-to.js` | with `ENABLE(RETURN_ADDRESS_SIGNING)` a function does not return once a bit of the signature of its saved return address was flipped, in each of the four tiers: the run must crash. Where nothing is signed the test crashes by itself |
| `stress/bun-frozen-array-push.js` | `push()` throws for an array that was frozen in place, with copy-on-write storage (`JSObject::tryFreezeArrayInPlace`), in every tier and with no arguments too: the DFG makes no `GetArrayLength` of that push (`ArrayPushIntrinsic` in `dfg/DFGByteCodeParser.cpp`) |
| `stress/bun-frozen-array-does-not-convert-other-arrays.js` | a site that has seen a frozen array, which keeps its elements in copy-on-write storage (`JSObject::tryFreezeWithCopyOnWrite`; with `--keepDenseArraysDense=1`, `JSObject::tryFreezeArrayInPlace`), converts no array because of it: the other arrays keep their storage and their shape, the frozen one stays as it is and refuses a sloppy store, a strict store and `push()` in LLInt, Baseline, the DFG and the FTL, and the site is generic once a frozen array has failed it, not compiled again and again (`ArrayMode::fromObserved` in `dfg/DFGArrayMode.cpp`, `ArrayProfileFlag::SpeculationFailedOnFrozenCopyOnWrite`). The site is compiled for its other arrays as if no frozen array had come. A literal has copy-on-write storage too and counts as at any other site (`ArrayProfileFlag::MayBeExtensibleCopyOnWriteInt32` and its two neighbours say which copy-on-write shapes arrays that are not frozen had): a site that got frozen arrays in its first tiers only is compiled once, for its literals and its writable arrays, whether it reads an element, reads the length or stores an element, and a literal that fails a site later does not make it generic. A frozen array that took a captured stack or a private field has left copy-on-write storage for plain array storage with a frozen sparse map (`JSObject::convertFrozenCopyOnWriteToArrayStorage`), and a site that it shares converts none of its other arrays (not an array that was frozen in place: `JSObject::moveFrozenElementsToSparseMap` gives it slow-put storage, as on main). Upstream converts every array of such a site to SlowPutArrayStorage. Four older tests of the same rule are named as upstream names its tests: `stress/array-should-not-be-converted-to-array-storage-by-frozen-array.js`, `stress/array-should-not-be-converted-to-array-storage-by-frequent-frozen-arrays.js`, `stress/array-without-elements-should-not-be-converted-to-array-storage-by-frozen-array.js` and `stress/array-allocation-profile-should-not-select-array-storage.js`, which has the allocation site of a frozen array that took a captured stack or a private field too |
| `stress/bun-built-in-methods-are-made-with-their-holder.js` | `finishCreation()` of the six holders of section A17 makes the 40 methods. The test writes out the complete own keys of each holder twice: as `Reflect.ownKeys()` lists them in a realm where nothing was read (`createGlobalObject()`), with the 40 in the places that they have on the fork's main, and as it lists them once `Object.entries()` has copied the holder, which adds the rows that are left, behind the other keys. A realm where each of the 40 was read before the copy, the last one first, has the same keys behind the copy as a realm where none was. With one of the 40 as a row of a static table, the first list has it in front of the keys that the holder is made with, and the keys behind the copy are in the order of the reads |
| `stress/bytecode-optimizer-generator-body-generated-again.js` | with `--useBytecodeOptimizer=1` the body of a generator or an async function keeps the same locals across a suspension each time its code is generated: a generator has the frame slots that its wrapper counted in the body's first code, so the body keeps the names of the scopes around it (`UnlinkedFunctionExecutable::parentDeclaredNames()`) and resolves them statically again after `$vm.deleteAllCodeWhenIdle()`, suspended or not yet started |
| `stress/regexp-flat-program-builder-at-end-of-stack.js` | the builder of flat programs checks the stack: a deep nest of groups near the end of the stack is declined, and the process goes on |
| `stress/regexp-image-start-search-large-minimum-size.js` | with `--useRegExpImageMode=1`: the search for a start reads inside the subject also where the minimum size of a match is 2^30 units |
| `stress/bun-inferred-function-name-is-not-observable.js` | the name of the property that an anonymous function is assigned to (`foo.bar = function () { }`), which the engine keeps with the function for symbolic breakpoints since WebKit/WebKit@cbae84d00b, is not the function's name: `name` is empty and the function's frame in a stack has none, also where the function was decoded from the bytecode cache, whose record says with a bit of its header that the name it holds is an inferred one (`CachedFunctionExecutable::IsInferredName`, `runtime/CachedTypes.cpp`) |
| `stress/promise-resolve-thenable-job-realm.js` | the resolving functions that a thenable gets are of the realm of its `then` |
| `stress/function-arguments-cross-realm-inlined.js` | `f.arguments` is of the realm of `f`, also where `f` is inlined into a function of another realm |
| `stress/proxy-call-error-realm-without-user-code.js` | the `TypeError` of a Proxy that a builtin or a promise job calls is not of the realm of the code further down the stack |
| the fr-CA block of `stress/intl-date-pattern-includes-literal-text.js` (the file is upstream's) | keeps the file's coverage on CLDR 49, where fr's pattern no longer has literal text: an `h` inside literal text is not mistaken for the hour field |
| the last block of `stress/regexp-test-sticky-first-char-filter.js` (the file is upstream's; nothing of upstream's text changes) | the first-character filter of a sticky `test()` comes from the first sets of the alternatives (`yarr/YarrFirstFollowSets.*`): behind a leading lookbehind, forward reference or lookahead, and in groups nested more than eight deep, a byte that passes the filter still reaches the matcher |

`jsc` cannot compile a program ahead of time by itself (the compiler's input comes from the front end, in Bun's repository), so
the programs that test ahead-of-time compilation are in Bun's `test/aot`.

---

## E. After a sync: a failing test, step by step

1. Does the difference match A1–A13 exactly (same text, same shape)? Check that the fork code named there is still in the
   tree, then update the expectation with a `// Bun:` comment and add the file to its list here.
2. Does it fail only in one mode or only with ASan, for a reason in the test and not the engine (it counts JIT compiles,
   depends on allocation never failing, needs more than 300 s)? Narrow it as in B.
3. Is it a new upstream test for a feature the sync did not bring over (compare `git log upstream/main -- Source/` for
   the commit that added the test)? Bring the feature over, or skip with `TODO(bun)` naming the upstream commit, as in C.
4. Is it listed under "Not changed: the result depends on the load of the machine", with the message given there? Run it
   alone with the flags of the failing mode. If it passes, change nothing.
5. Otherwise the sync broke something. Upstream's own results for the same test and mode:
   `https://results.webkit.org/api/results/javascriptcore-tests/<url-encoded test.mode>?limit=5000`.
