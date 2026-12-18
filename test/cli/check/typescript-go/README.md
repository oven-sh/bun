# TypeScript's tests, with TypeScript's results

`bun check` reports what [TypeScript](https://github.com/microsoft/TypeScript) 7.1 reports. `bundle.zst` holds the tests
that TypeScript runs on itself and what it expects of them, unchanged, one file after the other, compressed with zstd.
`sync.ts` writes it, and `version.json` says from which commit. The paths in it are those of a checkout:

| Path                                | What                                                                     |
| ----------------------------------- | ------------------------------------------------------------------------ |
| `/tsc/testdata/tests/cases`         | the compiler and conformance tests                                       |
| `/tsc/testdata/tests/lib`           | library files that some of them name                                     |
| `/tsc/testdata/baselines/reference` | what is expected of each test, see below. `names.txt`: all the baselines |
| `/tsc/internal/bundled/libs`        | `lib.*.d.ts`, as that version of TypeScript has them                     |

The files in `../conformance` run them all and compare byte for byte. CI limits the time of a test file, so each file runs an eighth of the tests, in one process:

| Baseline            | What                                                                                       |
| ------------------- | ------------------------------------------------------------------------------------------ |
| `<test>.errors.txt` | the errors                                                                                 |
| `<test>.types`      | the type of every expression and name                                                      |
| `<test>.symbols`    | the symbol of every name, with its declarations                                            |
| `<test>.js`         | the files that are emitted. The declaration files in it are compared, the JavaScript isn't |
| `<test>.trace.json` | what `traceResolution` logs                                                                |
| `<test>.contentmapper` | the files that content mappers produce, and the errors in them                          |

TypeScript also has `.js.map` and `.sourcemap.txt` baselines. They aren't in the bundle.
So no baseline has what a declaration map says. The runner emits each declaration file a second time, the way
`bun build --dts` does when it writes a map of it. The text has to be the same, and each place that the map would lead
to the source from has to be a copy of what the source has there. Otherwise the declaration file has that message
instead of its text, which no baseline has.

One test is skipped. `deprecatedReferenceInEnumComputedNameNoFlake` expects TS6385, "'oldValue' is deprecated". That's a
suggestion for editors, which `tsc` doesn't print, and `bun check` makes no suggestions about deprecated declarations.

One is compared with another baseline. `clonedTypeParameterUnionOrder(checkorder=default).types` has what
`tsc --singleThreaded` prints, where one checker checks both files of the test. By default `tsc` checks each with a
checker of its own and prints what `bun check` prints, which is the baseline of `checkorder=reverse`.

A test can list the orders in which TypeScript's runner asks the checker, with `// @checkOrder: default, reverse`. Each
order is a configuration with baselines of its own, `<test>(checkorder=reverse).errors.txt`, because what TypeScript
answers can depend on what it was asked before:

| Order         | TypeScript's runner, and the one here                                                       |
| ------------- | ------------------------------------------------------------------------------------------- |
| `default`     | checks the files in the order of the program                                                |
| `reverse`     | checks one file at a time, the last one first                                               |
| `isolated`    | checks each file in a program of its own, which has checked no other file                   |
| `typesfirst`  | first asks for the type, symbol, contextual type and signature of every expression and name |
| `editorfirst` | first asks what an editor asks: signature help at every argument, inlay hints, hover        |

For `reverse`, one task checks all the files, the last one of the program first, and a file's diagnostics are what is
reported in it by the end of its own check. For `isolated`, each file is checked by a program of its own, which visits
no other file and emits nothing, and each declaration file is written by a program that emits only that file. The
diagnostics of the declaration files, the types and the symbols of `isolated` come from a program that checks nothing.

For `typesfirst` and `editorfirst`, one task asks the questions (`src/sema/standalone/questions.rs`) and then checks all
the files. No baseline has the answers. There's no language service here, so `editorfirst` makes the calls to the checker
that TypeScript's makes for those requests. Where TypeScript compares the ids of two types, that task goes by the order in
which it created them, and so does the one for the types of `isolated`. `bun check` can't, because it runs many tasks.

The baselines of every order but `default` are those of one schedule, so `--last-file-first` and
`--discard-first-visits` don't apply to them.

A test has one configuration for each combination of the values that its options list, named after them:
`deleteExpressionMustBeOptional(checkorder=default,strict=true)`. TypeScript's runner neither writes nor reads a
baseline with another name, so a baseline that no configuration has is not run here either. TypeScript 7.1.2 has 25
of them. They are left from the time before `// @checkOrder: default, typesfirst` was added to their tests:
`deleteExpressionMustBeOptional(strict=true)` and `(strict=false)`, and the baselines without a configuration in their
name of `bigintArbirtraryIdentifier`, `checkIndexConstraintOfJavascriptClassExpression`, `circularAccessorAnnotations`,
`circularInlineMappedGenericTupleTypeNoCrash`, `contextualOuterTypeParameters`, `contextualReturnArrayPatternCallback`,
`dependentDestructuredVariablesReferenceInDeclaration1`, `dependentDestructuringBindingElementInitializer`,
`destructuringWithLiteralInitializers`, `exhaustiveSwitchCheckCircularity`, `fallbackToBindingPatternForTypeInference`,
`fixingTypeParametersRepeatedly2`, `importTag13`, `jsxImportSourceNonPragmaComment`,
`jsxIntrinsicElementsExtendsRecord`, `limitDeepInstantiations`, `overloadresolutionWithConstraintCheckingDeferred`,
`privateNameNestedClassFieldShadowing`, `relationComplexityError`, `returnTypeInferenceNotTooBroad`,
`sharedMemberLayoutThisIntersectionBase`, `typeParameterHasSelfAsConstraint` and
`unusedLocalsOnFunctionDeclarationWithinFunctionDeclaration1`.

```sh
bun bd test test/cli/check/conformance
# One test, or all whose path contains the text
ONLY=arrowFunctionErrorSpan bun bd test test/cli/check/conformance
# The test and what is expected of it, as files
bun test/cli/check/typescript-go/sync.ts --extract arrowFunctionErrorSpan
# Another version of TypeScript
bun test/cli/check/typescript-go/sync.ts v7.1.2
```

Some tests are about byte order marks, line endings and malformed text, so every file in the bundle is preceded by its
length in bytes.
