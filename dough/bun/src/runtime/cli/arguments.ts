"use on demand";
import { Buf, concat, stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, isSame, isText, kept, startsWithText } from "../../../rust/bytes.ts";
import { systemProcessNumber } from "../../../rust/calls.ts";
import { caught, failureOf, holdsFor, isSomeAnd, unreachable } from "../../../rust/core.ts";
import { displayed, formatted, numberIsFinite } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { type Aim, aim } from "../../../rust/pointers.ts";
import { parseF32 } from "../../../rust/rare.ts";
import { beginOnce, endOnce } from "../../../rust/threads.ts";
import { Vec, mappedList, only, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { addressOfElement, ch, letters, subarray } from "dough";
import { checksBeforeEachRun, isAotRequested, parseBuildFlags, parseRuntimeFlags, rejectUnknownFlags } from "../../ahead.ts";
import { DEFAULT_LOG_LEVEL, type Level } from "../../ast/index.ts";
import { loaderFromString } from "../../ast/loader.ts";
import { targetFmt } from "../../ast/target.ts";
import { trim } from "../../bun-alloc/index.ts";
import {
  codeGenerationFromStringsFromFlagValue,
  disallowCodeGenerationFromStrings as codeGenerationDisallowCodeGenerationFromStrings,
} from "../../bun-core/code-generation.ts";
import { OperatingSystem, SHOW_CRASH_TRACE } from "../../bun-core/env.ts";
import { BUN_INSPECT_PRELOAD, NODE_PENDING_DEPRECATION } from "../../bun-core/env-var.ts";
import { ThrownErrorError } from "../../bun-core/error.ts";
import { BAKE_DEBUGGING_FEATURES } from "../../bun-core/feature-flags.ts";
import {
  OutOfRangeOptions,
  QuotedFormatter,
  ThrownParseIntError,
  outOfRange,
  parseInt,
  parseIntErrorFmt,
  quote,
} from "../../bun-core/fmt.ts";
import { crash, package_json_version_with_sha, setCaStoreFromFlags, setResolveBreakpoints } from "../../bun-core/global.ts";
import { Destination, errFmt, errGeneric, errSys, printTintedTo, printTo } from "../../bun-core/output.ts";
import {
  contains,
  hasPrefix,
  hasSuffixComptime,
  immutableConcat,
  immutableIndexOfChar,
  split,
  strUtf8,
} from "../../bun-core/string/immutable.ts";
import { stringViewFromBytes } from "../../bun-core/string/index.ts";
import { argv, argvGet, fdCwd, getThreadCount, getcwd, setAutoReloadOnCrash, zStrFromSliceWithNul } from "../../bun-core/util.ts";
import { findUnterminatedPlaceholder } from "../../bundler/options.ts";
import { loadConfigWithCmdArgs } from "../../bunfig/arguments.ts";
import { ThrownBunfigErrorError } from "../../bunfig/error.ts";
import {
  ConvertedTable,
  type LongEntry,
  buildLongIndex,
  buildLongIndex_Help110,
  buildLongIndex_Help122,
  buildLongIndex_Help148,
  convertParamsArray,
  convertParamsArray_Help121,
  convertParamsArray_Help122,
  convertParamsArray_Help123,
  convertParamsArray_Help124,
  convertParamsArray_Help149,
  countFlags,
  countMulti,
  countSingle,
} from "../../clap/comptime.ts";
import { ThrownClapErrorError } from "../../clap/error.ts";
import {
  type Args,
  Diagnostic,
  Help,
  IgnoredLongFlags,
  Names,
  ParamHelp,
  type ParamUsize,
  ParseOptions,
  type UnknownLongFlag,
  Values,
  paramSlicesConcat_10,
  paramSlicesConcat_112,
  paramSlicesConcat_114,
  paramSlicesConcat_12,
  paramSlicesConcat_121,
  paramSlicesConcat_122,
  paramSlicesConcat_123,
  paramSlicesConcat_124,
  paramSlicesConcat_149,
  paramSlicesConcat_9,
  paramSlicesConcat_96,
  parseWithTable,
} from "../../clap/index.ts";
import {
  u16TryFromTryFrom,
  u16TryFromWide,
  u32TryFromTryFrom,
  u32TryFromWide,
  u64TryFromTryFrom,
  u64TryFromWide,
  usizeTryFromTryFrom,
  usizeTryFromWide,
} from "../../common/answers.ts";
import { orderFromString_596, orderSetForConnect } from "../../dns/index.ts";
import {
  DOT_ENV_BEHAVIOR_LoadAll,
  DOT_ENV_BEHAVIOR_LoadAllWithoutInlining,
  DOT_ENV_BEHAVIOR_Prefix,
  HAS_NO_CLEAR_SCREEN_CLI_FLAG,
} from "../../dotenv/env-loader.ts";
import { detectGlobSyntax } from "../../glob/index.ts";
import { breaksHeaderLine } from "../../http/async-http.ts";
import { OVERRIDDEN_DEFAULT_USER_AGENT, setInsecureHttpParser, setMaxHttpHeaderSize } from "../../http/index.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { exit } from "../../model/core.ts";
import { errorWriter, flush } from "../../model/core/output.ts";
import { enable } from "../../model/io/parent-death-watchdog.ts";
import { isRemoved } from "../../model/removable-features/state.ts";
import { ownedRegularExpressionLeak, regularExpressionInit } from "../../model/yarr.ts";
import { Format, formatFromString, loaderToApi, targetFromApi } from "../../options-types/bundle-enums.ts";
import { Reporters } from "../../options-types/code-coverage-options.ts";
import { LOADS_CONFIG, Tag } from "../../options-types/command-tag.ts";
import { CompileTarget } from "../../options-types/compile-target.ts";
import {
  type ContextData,
  DebuggerKind,
  HotReload,
  type JunitSuites,
  type MacroOptions,
  MacroOptionsKind,
  ReactCompilerScope,
  Shard,
  type TestEnvironment,
  type TestGlobals,
  ToAssetNamingOfBundlerOptions,
  ToChunkNamingOfBundlerOptions,
  ToEntryNamingOfBundlerOptions,
  junitSuitesFromName,
  testEnvironmentFromName,
  testGlobalsFromName,
} from "../../options-types/context.ts";
import { GlobalCache, mapGet } from "../../options-types/global-cache.ts";
import { OfflineMode } from "../../options-types/offline-mode.ts";
import {
  Jsx,
  JsxRuntime,
  type Loader as SchemaLoader,
  LoaderMap,
  PackagesMode,
  SourceMapMode,
  StringMap,
  TARGET_Browser,
  TARGET_Bun,
  TARGET_BunMacro,
  TARGET_Node,
  type Target,
  type TransformOptions,
  loaderISLOADER,
  unhandledrejectionsmapGet,
} from "../../options-types/schema.ts";
import { isAbsolute, isPackagePath, withoutLeadingDotSlash } from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import { pathBufferPoolGet } from "../../paths/path-buffer-pool.ts";
import { fromPortable, fromPortableRooted } from "../../paths/portable.ts";
import { setExposeInternalsEnabled, setStreamIterEnabled } from "../../resolve-builtins/hardcoded-module.ts";
import { DEFAULT_LIBRARY_OUTDIR } from "./compile-command/configuration.ts";
import {
  Bun__Node__DisabledWarnings,
  Bun__Node__ProcessTitle,
  Bun__Node__RedirectWarnings,
  ColonListType,
  applyWatchModeFlags,
  getcwdOrExeDir,
  invalidTarget,
  loaderResolveValue,
  printRevisionAndExit,
  printVersionAndExit,
  resolveValue,
  tagPrintHelp,
  u8sISLOADER,
  watchInsteadOfHotForCheck,
} from "./index.ts";
import { countBeforeCommand, isLongFlagAboutScripts } from "./script-or-command.ts";
import {
  type RowName,
  RowNameKind,
  indexOfLong,
  mayRefuseOptions,
  rejectUnusableArguments,
  rejectUnusableBunfigSettings,
  rejectUnusableInspectPreload,
  requirementsOf,
} from "./startup-options.ts";
import { ErrorKind, ThrownRuntimeErrorError, errorFromBunfigErrorError, viaError } from "../error.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";
import { chdir, convertedSpelling, exists, existsZ, typedSpelling } from "../../sys/index.ts";
import { Feature } from "../../trim/removable-features/index.ts";
import { type RuntimeRequirement, RuntimeRequirementKind } from "../../trim/removable-features/requirement.ts";
import { Flags } from "../../yarr/index.ts";

const INTERNAL_RUN_AS: Bytes = letters("(internal) Run as a --parallel worker, receiving files over IPC.");

const ABSOLUTE_PATH_TO: Bytes = letters("Absolute path to resolve files & entry points from. This just changes the process' cwd.");

const ACTIVATE_BUN_S_DEBUGGER_SET: Bytes = letters("Activate Bun's debugger, set breakpoint on first line of code and wait");

const ACTIVATE_BUN_S_DEBUGGER_WAIT: Bytes = letters("Activate Bun's debugger, wait for a connection before executing");

const ADD_A_BANNER: Bytes = letters('Add a banner to the bundled output such as "use client"; for a bundle being used with RSCs');

const ADD_DEPENDENCIES_TO: Bytes = letters(
  'Add dependencies to bundle or keep them external. "external", "bundle" is supported. Defaults to "bundle".',
);

const AFTER_THE_RUN: Bytes = letters(
  "After the run, write measured per-file durations to the first --timings file (only this shard's files under --shard; merged with what was read otherwise).",
);

const BYTES_ALLOW_UNRESOLVED_DYNAMIC_IMPOR: Bytes = letters(
  "Allow unresolved dynamic import()/require() specifiers matching these glob patterns. Use '\\<empty\\>' for opaque specifiers. Default is '*' (allow all).",
);

const BYTES_ALLOW_UNRESOLVED_DYNAMIC_IMPOR_2: Bytes = letters(
  "Allow unresolved dynamic import()/require() specifiers matching these glob patterns. Use '<empty>' for opaque specifiers. Default is '*' (allow all).",
);

const AUTO_INSTALL_DEPENDENCIES: Bytes = letters("Auto-install dependencies during execution. Equivalent to --install=fallback.");

const BUILD_A_PACKAGE: Bytes = letters(
  'Build a package to publish: JavaScript, .d.ts files and a package.json, in --outdir (default: "dist")',
);

const BUILD_WITH_SOURCEMAPS: Bytes = letters("Build with sourcemaps - 'linked', 'inline', 'external', or 'none'");

const BUNDLE_THE_JAVASCRIPT: Bytes = letters(
  "Bundle the JavaScript into the executable instead of compiling it to machine code, like bun build --compile",
);

const CHANGES_THE_FUNCTION: Bytes = letters("Changes the function called when compiling JSX elements using the classic JSX runtime");

const BYTES_CHECK_THE_PROGRAM_LIKE_BUN_COM: Bytes = letters(
  "Check the program like bun compile does, then run it with built-in objects read-only. <b>bun test<r> compiles it and runs the compiled code",
);

const BYTES_CHECK_THE_PROGRAM_LIKE_BUN_COM_2: Bytes = letters(
  "Check the program like bun compile does, then run it with built-in objects read-only. bun test compiles it and runs the compiled code",
);

const CHUNK_CSS_FILES: Bytes = letters(
  "Chunk CSS files together to reduce duplicated CSS loaded in a browser. Only has an effect when multiple entrypoints import CSS",
);

const COMPILE_COMPONENTS_AND: Bytes = letters(
  "Compile components and hooks with the React Compiler. Test files, preloads and node_modules are left alone",
);

const COMPILE_JAVASCRIPT_AND: Bytes = letters("Compile JavaScript and TypeScript to machine code at build time. Requires --compile");

const CONFIGURE_AUTO_INSTALL: Bytes = letters(
  'Configure auto-install behavior. One of "auto" (default, auto-installs when no node_modules), "fallback" (missing packages only), "force" (always).',
);

const CONTINUE_RUNNING_OTHER: Bytes = letters("Continue running other scripts when one fails (with --parallel/--sequential)");

const CONTROL_THE_SHELL: Bytes = letters("Control the shell used for package.json scripts. Supports either 'bun' or 'system'");

const CUSTOMIZE_ASSET_FILENAMES: Bytes = letters('Customize asset filenames. Defaults to "[name]-[hash].[ext]"');

const CUSTOMIZE_CHUNK_FILENAMES: Bytes = letters('Customize chunk filenames. Defaults to "[name]-[hash].[ext]"');

const CUSTOMIZE_ENTRY_POINT: Bytes = letters('Customize entry point filenames. Defaults to "[dir]/[name].[ext]"');

const DEBUG_MODE_BREAKPOINT: Bytes = letters("DEBUG MODE: breakpoint when resolving something that includes this string");

const DECLARES_THE_MODULE: Bytes = letters(
  'Declares the module specifier to be used for importing the jsx and jsxs factory functions. Default: "react"',
);

const DEFAULT_RETRY_COUNT: Bytes = letters("Default retry count for all tests, overridden by per-test { retry: N }");

const DETERMINE_WHETHER_OR: Bytes = letters("Determine whether or not deprecation warnings result in errors.");

const DISABLE_AUTOLOADING_OF_PACKAGE_JSON: Bytes = letters("Disable autoloading of package.json at runtime in standalone executable");

const DISABLE_AUTOLOADING_OF_TSCONFIG_JSON: Bytes = letters("Disable autoloading of tsconfig.json at runtime in standalone executable");

const BYTES_DISABLE_CLEARING_THE_TERMINAL_20: Bytes = letters("Disable clearing the terminal screen on reload when --watch is enabled");

const BYTES_DISABLE_CLEARING_THE_TERMINAL_2: Bytes = letters(
  "Disable clearing the terminal screen on reload when --hot or --watch is enabled",
);

const DISABLE_MACROS_FROM: Bytes = letters("Disable macros from being executed in the bundler, transpiler and runtime");

const DOM_FOR_TEST: Bytes = letters(
  "DOM for test files: 'node' (default, no DOM), 'jsdom' or 'happy-dom'. A '@vitest-environment' or '@jest-environment' comment in a file overrides it.",
);

const EMBED_A_FILE: Bytes = letters(
  "Embed a file or directory into the compiled executable, preserving its relative path (requires --compile)",
);

const ENABLE_AUTOLOADING_OF_ENV_FILES: Bytes = letters("Enable autoloading of .env files in standalone executable (default: true)");

const ENABLE_AUTOLOADING_OF_BUNFIG_TOML: Bytes = letters("Enable autoloading of bunfig.toml in standalone executable (default: true)");

const ENABLE_AUTOLOADING_OF_PACKAGE_JSON: Bytes = letters(
  "Enable autoloading of package.json at runtime in standalone executable (default: false)",
);

const ENABLE_AUTOLOADING_OF_TSCONFIG_JSON: Bytes = letters(
  "Enable autoloading of tsconfig.json at runtime in standalone executable (default: false)",
);

const ENABLE_AUTO_RELOAD: Bytes = letters("Enable auto reload in the Bun runtime, test runner, or bundler");

const ENABLE_A_FEATURE: Bytes = letters("Enable a feature flag for dead-code elimination, e.g. --feature=SUPER_SECRET");

const ENABLE_REACT_FAST: Bytes = letters("Enable React Fast Refresh transform (does not emit hot-module code, use this for testing)");

const ENABLE_THE_EXPERIMENTAL: Bytes = letters("Enable the experimental stream/iter API (node:stream/iter, node:zlib/iter).");

const EXCLUDE_MODULE_FROM: Bytes = letters("Exclude module from transpilation (can use * wildcards). ex: -e react");

const EXIT_THE_TEST_SUITE_AFTER_FAILURES_IF_YOU: Bytes = letters(
  "Exit the test suite after <NUMBER> failures. If you do not specify a number, it defaults to 1.",
);

const EXIT_THE_TEST_SUITE_AFTER_NUMBER_FAILURES_IF: Bytes = letters(
  "Exit the test suite after \\<NUMBER\\> failures. If you do not specify a number, it defaults to 1.",
);

const EXIT_WHEN_THE: Bytes = letters("Exit when the parent process dies, and on exit kill every descendant.");

const FAIL_THE_BUILD: Bytes = letters("Fail the build on any dynamic import()/require() specifier that cannot be resolved at build time.");

const FORCE_A_SCRIPT: Bytes = letters("Force a script or package to use Bun's runtime instead of Node.js (via symlinking node)");

const GENERATE_A_STANDALONE: Bytes = letters("Generate a standalone Bun executable containing your bundled code. Implies --production");

const HONOR_ALT_SVC: Bytes = letters(
  "Honor Alt-Svc: h3 in fetch() and upgrade to HTTP/3. Same as BUN_FEATURE_FLAG_EXPERIMENTAL_HTTP3_CLIENT=1",
);

const BYTES_HOW_REPORTER_JUNIT_WRITES_DE: Bytes = letters(
  "How --reporter=junit writes describe blocks: 'nested' (default) gives each block its own \\<testsuite\\>, 'flat' prefixes test names with the block names.",
);

const BYTES_HOW_REPORTER_JUNIT_WRITES_DE_2: Bytes = letters(
  "How --reporter=junit writes describe blocks: 'nested' (default) gives each block its own <testsuite>, 'flat' prefixes test names with the block names.",
);

const HOW_MANY_LEVELS: Bytes = letters("How many levels of nested functions to compile to bytecode ahead of time. Defaults to all");

const INLINE_ENVIRONMENT_VARIABLES: Bytes = letters(
  "Inline environment variables into the bundle as process.env.${name}. Defaults to 'disable'. To inline environment variables matching a prefix, use my prefix like 'FOO_PUBLIC_*'.",
);

const IN_THE_EXECUTABLE: Bytes = letters(
  'In the executable, eval() and new Function() throw an EvalError. "strict" also blocks every other way to run code from a string. Requires --compile',
);

const JIT_TIER_UP: Bytes = letters(
  "JIT tier-up threshold scale the executable starts with (default 1 = normal; see Bun.unsafe.setJITPolicy)",
);

const JSON_FILE_S: Bytes = letters(
  "JSON file(s) of per-file durations (ms); several are merged, e.g. one per CI shard. Balances --shard by total time and makes --parallel start the slowest files first.",
);

const MAIN_FIELDS_TO: Bytes = letters("Main fields to lookup in package.json. Defaults to --target dependent");

const MAKE_BUNDLED_MODULE: Bytes = letters("Make bundled module namespace objects getter-only (the default in a future release)");

const MAXIMUM_NUMBER_OF: Bytes = letters("Maximum number of concurrent tests to execute at once. Default is 20.");

const MILLISECONDS_THE_FIRST: Bytes = letters(
  "Milliseconds the first --parallel worker must be busy before spawning the rest. 0 spawns all immediately. Default 5.",
);

const MODULE_THAT_TEST: Bytes = letters(
  "Module that 'test', 'expect' and the other globals come from: 'bun' (default) uses \"vitest\" in files that import from it and \"bun:test\" elsewhere, 'vitest' uses it everywhere.",
);

const NUMBER_OF_LINES: Bytes = letters("Number of lines of script output shown when using --filter (default: 0, show all lines)");

const OFFER_H2_IN: Bytes = letters("Offer h2 in fetch() TLS ALPN. Same as BUN_FEATURE_FLAG_EXPERIMENTAL_HTTP2_CLIENT=1");

const ONE_OF_STRICT: Bytes = letters('One of "strict", "throw", "warn", "none", or "warn-with-error-code"');

const ONLY_RUN_TEST: Bytes = letters(
  "Only run test files affected by changed files according to git. Optionally pass a commit or branch to compare against.",
);

const OUTPUT_CPU_PROFILE: Bytes = letters("Output CPU profile in markdown format (grep-friendly, designed for LLM analysis)");

const OUTPUT_FILE_PATH: Bytes = letters("Output file path for the reporter format (required with --reporter).");

const PARSE_FILES_WITH: Bytes = letters(
  "Parse files with .ext:loader, e.g. --loader .js:jsx. Valid loaders: js, jsx, ts, tsx, json, toml, text, file, wasm, napi",
);

const PATH_TO_A: Bytes = letters("Path to a Bun executable to use for cross-compilation instead of downloading");

const READ_TEST_FILE: Bytes = letters(
  "Read test file paths from a file, one per line, besides those on the command line. For lists longer than a command line may be.",
);

const REMOVE_FUNCTION_CALLS: Bytes = letters("Remove function calls, e.g. --drop=console removes all console.* calls.");

const REMOVE_THE_BUN: Bytes = letters("Remove the Bun and Node.js APIs your code never calls from the executable. Requires --compile");

const REPORT_COVERAGE_IN: Bytes = letters("Report coverage in 'text' and/or 'lcov'. Defaults to 'text'. Implies --coverage.");

const RE_EMIT_DCE: Bytes = letters("Re-emit DCE annotations in bundles. Enabled by default unless --minify-whitespace is passed.");

const RE_RUN_EACH_TEST_FILE_TIMES_HELPS_CATCH: Bytes = letters("Re-run each test file <NUMBER> times, helps catch certain bugs");

const RE_RUN_EACH_TEST_FILE_NUMBER_TIMES_HELPS: Bytes = letters("Re-run each test file \\<NUMBER\\> times, helps catch certain bugs");

const RUN_A_SCRIPT: Bytes = letters('Run a script in all workspace packages (from the "workspaces" field in package.json)');

const RUN_A_SUBSET: Bytes = letters(
  "Run a subset of test files, e.g. '--shard=1/3' runs the first of three shards. Useful for splitting tests across multiple CI jobs.",
);

const RUN_EACH_TEST: Bytes = letters(
  "Run each test file in a fresh global object. Leaked handles from one file cannot affect another. \"modules\": keep the global object and load each file's modules afresh (faster; files can see each other's changes to globals).",
);

const RUN_ONLY_TESTS: Bytes = letters('Run only tests that are marked with "test.only()" or "describe.only()"');

const RUN_TEST_FILES: Bytes = letters(
  "Run test files in parallel using N worker processes. Implies --isolate. Defaults to CPU core count.",
);

const RUN_THIS_COMMAND: Bytes = letters('Run this command even if package.json has a "compile" script');

const SET_THE_DEFAULT_DEPTH_FOR: Bytes = letters("Set the default depth for console.log object inspection (default: 2)");

const SET_THE_DEFAULT_ORDER_OF: Bytes = letters(
  "Set the default order of DNS lookup results. Valid orders: verbatim (default), ipv4first, ipv6first",
);

const SET_THE_MAXIMUM: Bytes = letters("Set the maximum size of HTTP headers in bytes. Default is 16KiB");

const SIGNAL_WHOSE_HANDLERS: Bytes = letters('Signal whose handlers run when --watch restarts the process (default: "SIGTERM")');

const SKIP_STALENESS_CHECKS: Bytes = letters("Skip staleness checks for packages in the Bun runtime and resolve from disk");

const SPECIFIES_THE_MODULE: Bytes = letters(
  'Specifies the module format to build to. "esm", "cjs" and "iife" are supported. Defaults to "esm", or "cjs" with --bytecode.',
);

const SPECIFY_CUSTOM_TSCONFIG: Bytes = letters("Specify custom tsconfig.json. Default <d>$cwd<r>/tsconfig.json");

const SPECIFY_PATH_TO: Bytes = letters("Specify path to Bun config file. Default <d>$cwd<r>/bunfig.toml");

const SPECIFY_THE_AVERAGE: Bytes = letters("Specify the average sampling interval in bytes for heap profiling (default: 524288)");

const SPECIFY_THE_SAMPLING: Bytes = letters("Specify the sampling interval in microseconds for CPU profiling (default: 1000)");

const SUBSTITUTE_K_V: Bytes = letters(
  'Substitute K:V while parsing, e.g. --define process.env.NODE_ENV:"development". Values are parsed as JSON.',
);

const TEST_OUTPUT_REPORTER: Bytes = letters(
  "Test output reporter format. Available: 'junit' (requires --reporter-outfile), 'dots'. Default: console output.",
);

const THE_INTENDED_EXECUTION: Bytes = letters('The intended execution environment for the bundle. "browser", "bun" or "node"');

const THROW_AN_ERROR_IF_BUN: Bytes = letters("Throw an error if bun:ffi cc() is called (disables the C compiler)");

const THROW_AN_ERROR_IF_PROCESS: Bytes = letters(
  'Throw an error if process.dlopen or bun:ffi cc() is called, and disable export condition "node-addons"',
);

const TREAT_JSX_ELEMENTS: Bytes = letters("Treat JSX elements as having side effects (disable pure annotations)");

const BYTES_TYPE_CHECK_BEFORE_RUNNING_NOT: Bytes = letters(
  "Type check before running. Nothing runs if there are type errors. Alone: <b>bun check<r>",
);

const BYTES_TYPE_CHECK_BEFORE_RUNNING_NOT_2: Bytes = letters(
  "Type check before running. Nothing runs if there are type errors. Alone: bun check",
);

const TYPE_CHECK_THE: Bytes = letters("Type check the entry points and what they import. Nothing is bundled if there are type errors");

const USE_THE_LATEST: Bytes = letters("Use the latest matching versions of packages in the Bun runtime, always checking npm");

const WHEN_APP_IS: Bytes = letters("When --app is set, dump all server files to disk even when building statically");

const WHEN_USING_COMPILE_TARGETING_WINDOWS_PREVENT_A_COMMAND: Bytes = letters(
  "When using --compile targeting Windows, prevent a Command prompt from opening alongside the executable",
);

const WHEN_USING_COMPILE_TARGETING_WINDOWS_ASSIGN_AN_EXECUTABLE: Bytes = letters(
  "When using --compile targeting Windows, assign an executable icon",
);

const BYTES_WHEN_USING_COMPILE_TARGETING_3: Bytes = letters("When using --compile targeting Windows, set the executable product name");

const BYTES_WHEN_USING_COMPILE_TARGETING_4: Bytes = letters("When using --compile targeting Windows, set the executable company name");

const BYTES_WHEN_USING_COMPILE_TARGETING_5: Bytes = letters(
  "When using --compile targeting Windows, set the executable version (e.g. 1.2.3.4)",
);

const BYTES_WHEN_USING_COMPILE_TARGETING_6: Bytes = letters("When using --compile targeting Windows, set the executable description");

const BYTES_WHEN_USING_COMPILE_TARGETING_7: Bytes = letters("When using --compile targeting Windows, set the executable copyright");

const WITH_AOT_BUILD: Bytes = letters("With --aot: build an executable that writes an order file when it runs (BUN_AOT_ORDER_OUT)");

const WITH_AOT_DON: Bytes = letters("With --aot: don't embed function source code. fn.toString() returns [native code]");

const WITH_AOT_KEEP: Bytes = letters(
  "With --aot: keep modules at their paths on disk and load anything that wasn't compiled from there. The executable only runs on the machine that built it",
);

const WITH_AOT_LAY: Bytes = letters(
  "With --aot: lay code and data out by order file(s) that runs of an executable built by --aot-record-order wrote; comma-separated or repeated, most important first",
);

const WITH_AOT_LET_A_DEBUGGER: Bytes = letters(
  "With --aot: let a debugger attach to the executable (BUN_INSPECT, --inspect). Makes it larger and slower",
);

const WITH_AOT_LET_IMPORT_AND: Bytes = letters(
  "With --aot: let import() and require() load code from disk that wasn't compiled. The build takes longer",
);

const WITH_AOT_LET_IMPORT_REQUIRE: Bytes = letters(
  "With --aot: let import(), require() and new Worker() load code that isn't in the executable from disk at run time. Makes it larger and slower",
);

const WITH_AOT_LIST: Bytes = letters(
  "With --aot: list the code that compiled to a slow path and how to fix it, worst first. Other reports: json, guards, guards-json, trim, allocations",
);

const WITH_AOT_MAKE: Bytes = letters(
  "With --aot: make a bug in the compiler harder to turn into a memory bug. Takes proof-checks, ignore-told-ranges. Runs slower",
);

const WITH_AOT_REMOVE: Bytes = letters("With --aot: remove the 32 GB heap limit per thread. Uses more memory and runs slower");

const BYTES_WITH_AOT_STRIP_FUNCTION_NAM: Bytes = letters(
  "With --aot: strip function names and source locations from the executable and write them to \\<outfile\\>.map. The name of every function and class is empty",
);

const BYTES_WITH_AOT_STRIP_FUNCTION_NAM_2: Bytes = letters(
  "With --aot: strip function names and source locations from the executable and write them to <outfile>.map. The name of every function and class is empty",
);

const WITH_BYTECODE_SKIP: Bytes = letters("With --bytecode: skip the build-time bytecode optimization passes");

const WITH_COMPILE_BYTECODE: Bytes = letters(
  "With --compile --bytecode: lay the bytecode out by order file(s) a run of the executable wrote (BUN_BYTECODE_ORDER_OUT); comma-separated or repeated, most important first",
);

const WITH_PARALLEL_LET: Bytes = letters(
  "With --parallel: let each worker keep one global and module registry across the files it runs (faster; files can see each other's leftovers).",
);

const WITH_SPLITTING_AND_TARGET_BUN: Bytes = letters(
  "With --splitting and --target bun: keep a require()'d ESM file in the calling chunk instead of emitting a chunk loaded at the call",
);

const BYTES_WITH_SPLITTING_AND_TARGET_2: Bytes = letters(
  "With --splitting and --target browser: don't emit <link rel=modulepreload> for the chunks an entry or import() loads",
);

const BYTES_WITH_SPLITTING_AND_TARGET_3: Bytes = letters(
  "With --splitting and --target browser: don't emit  for the chunks an entry or import() loads",
);

const WITH_SPLITTING_ALSO: Bytes = letters(
  "With --splitting, also fold side-effect-free chunks smaller than this many source bytes into a chunk more entry points load. Default: 0 (off); 16384 is a good value for browser builds",
);

const WRITE_A_MARKDOWN: Bytes = letters("Write a markdown file with a visualization of the module graph (LLM-friendly)");

const WRITE_DECLARATION_FILES: Bytes = letters(
  "Write declaration files (.d.ts), and each output file with its types kept (.aot.ts), to --outdir. Implies --check",
);

const WRITE_PROCESS_WARNINGS: Bytes = letters("Write process warnings to the given file instead of printing to stderr");

const LOADS_CONFIG_AT_HAND: Inline<Lasting<boolean[]>, 38> = LOADS_CONFIG.slice();

const PARSE_TABLE: Inline<Lasting<Level[]>, 6> = [4, 4, 3, 4, 4, 1];

const AUTO_OR_RUN_PARAMS: Lasting<Pinned<ParamHelp>[]> = [
  pinned(
    new ParamHelp(
      new Help(
        letters("Run a script in all workspace packages matching the pattern"),
        letters("Run a script in all workspace packages matching the pattern"),
        letters("STR"),
      ),
      new Names(70, letters("filter"), []),
      Values.Many,
    ),
  ),
  pinned(new ParamHelp(new Help(FORCE_A_SCRIPT, FORCE_A_SCRIPT, NOTHING), new Names(98, letters("bun"), []), Values.None)),
  pinned(new ParamHelp(new Help(EXIT_WHEN_THE, EXIT_WHEN_THE, NOTHING), new Names(null, letters("no-orphans"), []), Values.None)),
  pinned(new ParamHelp(new Help(CONTROL_THE_SHELL, CONTROL_THE_SHELL, letters("STR")), new Names(null, letters("shell"), []), Values.One)),
  pinned(new ParamHelp(new Help(RUN_A_SCRIPT, RUN_A_SCRIPT, NOTHING), new Names(null, letters("workspaces"), []), Values.None)),
  pinned(
    new ParamHelp(
      new Help(
        letters("Run multiple scripts concurrently with Foreman-style output"),
        letters("Run multiple scripts concurrently with Foreman-style output"),
        NOTHING,
      ),
      new Names(null, letters("parallel"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("Run multiple scripts sequentially with Foreman-style output"),
        letters("Run multiple scripts sequentially with Foreman-style output"),
        NOTHING,
      ),
      new Names(null, letters("sequential"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(CONTINUE_RUNNING_OTHER, CONTINUE_RUNNING_OTHER, NOTHING),
      new Names(null, letters("no-exit-on-error"), []),
      Values.None,
    ),
  ),
];

const AUTO_ONLY_PARAMS_PARTS: Lasting<Lasting<Pinned<ParamHelp>[]>[]> = [
  [
    pinned(
      new ParamHelp(
        new Help(letters("Don't print the script command"), letters("Don't print the script command"), NOTHING),
        new Names(null, letters("silent"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(new Help(NUMBER_OF_LINES, NUMBER_OF_LINES, letters("NUMBER")), new Names(null, letters("elide-lines"), []), Values.One),
    ),
    pinned(
      new ParamHelp(
        new Help(letters("Print version and exit"), letters("Print version and exit"), NOTHING),
        new Names(118, letters("version"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(letters("Print version with revision and exit"), letters("Print version with revision and exit"), NOTHING),
        new Names(null, letters("revision"), []),
        Values.None,
      ),
    ),
  ],
  AUTO_OR_RUN_PARAMS,
];

const AUTO_ONLY_PARAMS: Lasting<Pinned<ParamHelp>[]> = paramSlicesConcat_12(AUTO_ONLY_PARAMS_PARTS);

const RUNTIME_PARAMS: Lasting<Pinned<ParamHelp>[]> = [
  pinned(
    new ParamHelp(
      new Help(
        letters("Automatically restart the process on file change"),
        letters("Automatically restart the process on file change"),
        NOTHING,
      ),
      new Names(null, letters("watch"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(SIGNAL_WHOSE_HANDLERS, SIGNAL_WHOSE_HANDLERS, letters("STR")),
      new Names(null, letters("watch-kill-signal"), []),
      Values.One,
    ),
  ),
  pinned(new ParamHelp(new Help(ENABLE_AUTO_RELOAD, ENABLE_AUTO_RELOAD, NOTHING), new Names(null, letters("hot"), []), Values.None)),
  pinned(
    new ParamHelp(
      new Help(BYTES_DISABLE_CLEARING_THE_TERMINAL_2, BYTES_DISABLE_CLEARING_THE_TERMINAL_2, NOTHING),
      new Names(null, letters("no-clear-screen"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(BYTES_TYPE_CHECK_BEFORE_RUNNING_NOT, BYTES_TYPE_CHECK_BEFORE_RUNNING_NOT_2, NOTHING),
      new Names(null, letters("check"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(BYTES_CHECK_THE_PROGRAM_LIKE_BUN_COM, BYTES_CHECK_THE_PROGRAM_LIKE_BUN_COM_2, NOTHING),
      new Names(null, letters("aot"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(WITH_AOT_LET_IMPORT_AND, WITH_AOT_LET_IMPORT_AND, NOTHING),
      new Names(null, letters("aot-allow-code-from-disk"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("Use less memory, but run garbage collection more often"),
        letters("Use less memory, but run garbage collection more often"),
        NOTHING,
      ),
      new Names(null, letters("smol"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("Start a Node.js-compatible REPL, like node --interactive"),
        letters("Start a Node.js-compatible REPL, like node --interactive"),
        NOTHING,
      ),
      new Names(null, letters("interactive"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("Import a module before other modules are loaded"),
        letters("Import a module before other modules are loaded"),
        letters("STR"),
      ),
      new Names(114, letters("preload"), []),
      Values.Many,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("Alias of --preload, for Node.js compatibility"),
        letters("Alias of --preload, for Node.js compatibility"),
        letters("STR"),
      ),
      new Names(null, letters("require"), []),
      Values.Many,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("Alias of --preload, for Node.js compatibility"),
        letters("Alias of --preload, for Node.js compatibility"),
        letters("STR"),
      ),
      new Names(null, letters("import"), []),
      Values.Many,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Activate Bun's debugger"), letters("Activate Bun's debugger"), letters("STR")),
      new Names(null, letters("inspect"), []),
      Values.OneOptional,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(ACTIVATE_BUN_S_DEBUGGER_WAIT, ACTIVATE_BUN_S_DEBUGGER_WAIT, letters("STR")),
      new Names(null, letters("inspect-wait"), []),
      Values.OneOptional,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(ACTIVATE_BUN_S_DEBUGGER_SET, ACTIVATE_BUN_S_DEBUGGER_SET, letters("STR")),
      new Names(null, letters("inspect-brk"), []),
      Values.OneOptional,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("Start CPU profiler and write profile to disk on exit"),
        letters("Start CPU profiler and write profile to disk on exit"),
        NOTHING,
      ),
      new Names(null, letters("cpu-prof"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Specify the name of the CPU profile file"), letters("Specify the name of the CPU profile file"), letters("STR")),
      new Names(null, letters("cpu-prof-name"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("Specify the directory where the CPU profile will be saved"),
        letters("Specify the directory where the CPU profile will be saved"),
        letters("STR"),
      ),
      new Names(null, letters("cpu-prof-dir"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(new Help(OUTPUT_CPU_PROFILE, OUTPUT_CPU_PROFILE, NOTHING), new Names(null, letters("cpu-prof-md"), []), Values.None),
  ),
  pinned(
    new ParamHelp(
      new Help(SPECIFY_THE_SAMPLING, SPECIFY_THE_SAMPLING, letters("STR")),
      new Names(null, letters("cpu-prof-interval"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("Write a heap profile to disk on exit (.heapprofile)"),
        letters("Write a heap profile to disk on exit (.heapprofile)"),
        NOTHING,
      ),
      new Names(null, letters("heap-prof"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Specify the name of the heap profile file"), letters("Specify the name of the heap profile file"), letters("STR")),
      new Names(null, letters("heap-prof-name"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("Specify the directory where the heap profile will be saved"),
        letters("Specify the directory where the heap profile will be saved"),
        letters("STR"),
      ),
      new Names(null, letters("heap-prof-dir"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("Generate markdown heap profile on exit (for CLI analysis)"),
        letters("Generate markdown heap profile on exit (for CLI analysis)"),
        NOTHING,
      ),
      new Names(null, letters("heap-prof-md"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(SPECIFY_THE_AVERAGE, SPECIFY_THE_AVERAGE, letters("STR")),
      new Names(null, letters("heap-prof-interval"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("Exit without an error if the entrypoint does not exist"),
        letters("Exit without an error if the entrypoint does not exist"),
        NOTHING,
      ),
      new Names(null, letters("if-present"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Disable auto install in the Bun runtime"), letters("Disable auto install in the Bun runtime"), NOTHING),
      new Names(null, letters("no-install"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(CONFIGURE_AUTO_INSTALL, CONFIGURE_AUTO_INSTALL, letters("STR")),
      new Names(null, letters("install"), []),
      Values.One,
    ),
  ),
  pinned(new ParamHelp(new Help(AUTO_INSTALL_DEPENDENCIES, AUTO_INSTALL_DEPENDENCIES, NOTHING), new Names(105, null, []), Values.None)),
  pinned(
    new ParamHelp(
      new Help(letters("Evaluate argument as a script"), letters("Evaluate argument as a script"), letters("STR")),
      new Names(101, letters("eval"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("Evaluate argument as a script and print the result"),
        letters("Evaluate argument as a script and print the result"),
        letters("STR"),
      ),
      new Names(112, letters("print"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(SKIP_STALENESS_CHECKS, SKIP_STALENESS_CHECKS, NOTHING),
      new Names(null, letters("prefer-offline"), []),
      Values.None,
    ),
  ),
  pinned(new ParamHelp(new Help(USE_THE_LATEST, USE_THE_LATEST, NOTHING), new Names(null, letters("prefer-latest"), []), Values.None)),
  pinned(
    new ParamHelp(
      new Help(letters("Set the default port for Bun.serve"), letters("Set the default port for Bun.serve"), letters("STR")),
      new Names(null, letters("port"), []),
      Values.One,
    ),
  ),
  pinned(new ParamHelp(new Help(NOTHING, NOTHING, letters("STR")), new Names(117, letters("origin"), []), Values.One)),
  pinned(
    new ParamHelp(
      new Help(letters("Pass custom conditions to resolve"), letters("Pass custom conditions to resolve"), letters("STR")),
      new Names(null, letters("conditions"), []),
      Values.Many,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Preconnect to a URL while code is loading"), letters("Preconnect to a URL while code is loading"), letters("STR")),
      new Names(null, letters("fetch-preconnect"), []),
      Values.Many,
    ),
  ),
  pinned(new ParamHelp(new Help(OFFER_H2_IN, OFFER_H2_IN, NOTHING), new Names(null, letters("experimental-http2-fetch"), []), Values.None)),
  pinned(
    new ParamHelp(new Help(HONOR_ALT_SVC, HONOR_ALT_SVC, NOTHING), new Names(null, letters("experimental-http3-fetch"), []), Values.None),
  ),
  pinned(
    new ParamHelp(
      new Help(SET_THE_MAXIMUM, SET_THE_MAXIMUM, letters("INT")),
      new Names(null, letters("max-http-header-size"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("Use an insecure HTTP parser that accepts invalid HTTP headers"),
        letters("Use an insecure HTTP parser that accepts invalid HTTP headers"),
        NOTHING,
      ),
      new Names(null, letters("insecure-http-parser"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(SET_THE_DEFAULT_ORDER_OF, SET_THE_DEFAULT_ORDER_OF, letters("STR")),
      new Names(null, letters("dns-result-order"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(ENABLE_THE_EXPERIMENTAL, ENABLE_THE_EXPERIMENTAL, NOTHING),
      new Names(null, letters("experimental-stream-iter"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("Expose gc() on the global object. Has no effect on Bun.gc()."),
        letters("Expose gc() on the global object. Has no effect on Bun.gc()."),
        NOTHING,
      ),
      new Names(null, letters("expose-gc"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("Suppress all reporting of the custom deprecation."),
        letters("Suppress all reporting of the custom deprecation."),
        NOTHING,
      ),
      new Names(null, letters("no-deprecation"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(DETERMINE_WHETHER_OR, DETERMINE_WHETHER_OR, NOTHING),
      new Names(null, letters("throw-deprecation"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Silence all process warnings"), letters("Silence all process warnings"), NOTHING),
      new Names(null, letters("no-warnings"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Show stack traces on process warnings"), letters("Show stack traces on process warnings"), NOTHING),
      new Names(null, letters("trace-warnings"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Show stack traces on deprecations"), letters("Show stack traces on deprecations"), NOTHING),
      new Names(null, letters("trace-deprecation"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Emit pending deprecation warnings"), letters("Emit pending deprecation warnings"), NOTHING),
      new Names(null, letters("pending-deprecation"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(WRITE_PROCESS_WARNINGS, WRITE_PROCESS_WARNINGS, letters("STR")),
      new Names(null, letters("redirect-warnings"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("Silence specific process warnings by code or type"),
        letters("Silence specific process warnings by code or type"),
        letters("STR"),
      ),
      new Names(null, letters("disable-warning"), []),
      Values.Many,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Set the process title"), letters("Set the process title"), letters("STR")),
      new Names(null, letters("title"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("Boolean to force Buffer.allocUnsafe(size) to be zero-filled."),
        letters("Boolean to force Buffer.allocUnsafe(size) to be zero-filled."),
        NOTHING,
      ),
      new Names(null, letters("zero-fill-buffers"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Set the default TLS minimum to TLSv1.0"), letters("Set the default TLS minimum to TLSv1.0"), NOTHING),
      new Names(null, letters("tls-min-v1.0"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Set the default TLS minimum to TLSv1.1"), letters("Set the default TLS minimum to TLSv1.1"), NOTHING),
      new Names(null, letters("tls-min-v1.1"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Set the default TLS minimum to TLSv1.2"), letters("Set the default TLS minimum to TLSv1.2"), NOTHING),
      new Names(null, letters("tls-min-v1.2"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Set the default TLS minimum to TLSv1.3"), letters("Set the default TLS minimum to TLSv1.3"), NOTHING),
      new Names(null, letters("tls-min-v1.3"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Set the default TLS maximum to TLSv1.2"), letters("Set the default TLS maximum to TLSv1.2"), NOTHING),
      new Names(null, letters("tls-max-v1.2"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Set the default TLS maximum to TLSv1.3"), letters("Set the default TLS maximum to TLSv1.3"), NOTHING),
      new Names(null, letters("tls-max-v1.3"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Preconnect to $REDIS_URL at startup"), letters("Preconnect to $REDIS_URL at startup"), NOTHING),
      new Names(null, letters("redis-preconnect"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Preconnect to PostgreSQL at startup"), letters("Preconnect to PostgreSQL at startup"), NOTHING),
      new Names(null, letters("sql-preconnect"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(THROW_AN_ERROR_IF_PROCESS, THROW_AN_ERROR_IF_PROCESS, NOTHING),
      new Names(null, letters("no-addons"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(new Help(THROW_AN_ERROR_IF_BUN, THROW_AN_ERROR_IF_BUN, NOTHING), new Names(null, letters("no-ffi-cc"), []), Values.None),
  ),
  pinned(
    new ParamHelp(
      new Help(NOTHING, NOTHING, letters("STR")),
      new Names(null, letters("disallow-code-generation-from-strings"), []),
      Values.OneOptional,
    ),
  ),
  pinned(
    new ParamHelp(new Help(ONE_OF_STRICT, ONE_OF_STRICT, letters("STR")), new Names(null, letters("unhandled-rejections"), []), Values.One),
  ),
  pinned(
    new ParamHelp(
      new Help(SET_THE_DEFAULT_DEPTH_FOR, SET_THE_DEFAULT_DEPTH_FOR, letters("NUMBER")),
      new Names(null, letters("console-depth"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("Set the default User-Agent header for HTTP requests"),
        letters("Set the default User-Agent header for HTTP requests"),
        letters("STR"),
      ),
      new Names(null, letters("user-agent"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Title for cron execution mode"), letters("Title for cron execution mode"), letters("STR")),
      new Names(null, letters("cron-title"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Cron period for cron execution mode"), letters("Cron period for cron execution mode"), letters("STR")),
      new Names(null, letters("cron-period"), []),
      Values.One,
    ),
  ),
  pinned(new ParamHelp(new Help(NOTHING, NOTHING, NOTHING), new Names(null, letters("trace-events-enabled"), []), Values.None)),
  pinned(new ParamHelp(new Help(NOTHING, NOTHING, letters("STR")), new Names(null, letters("trace-event-categories"), []), Values.One)),
  pinned(new ParamHelp(new Help(NOTHING, NOTHING, letters("STR")), new Names(null, letters("trace-event-file-pattern"), []), Values.One)),
  pinned(new ParamHelp(new Help(NOTHING, NOTHING, NOTHING), new Names(null, letters("trace-env"), []), Values.None)),
  pinned(new ParamHelp(new Help(NOTHING, NOTHING, NOTHING), new Names(null, letters("trace-env-js-stack"), []), Values.None)),
  pinned(new ParamHelp(new Help(NOTHING, NOTHING, NOTHING), new Names(null, letters("trace-env-native-stack"), []), Values.None)),
  pinned(new ParamHelp(new Help(NOTHING, NOTHING, NOTHING), new Names(null, letters("trace-exit"), []), Values.None)),
  pinned(new ParamHelp(new Help(NOTHING, NOTHING, NOTHING), new Names(null, letters("expose-internals"), []), Values.None)),
  pinned(new ParamHelp(new Help(NOTHING, NOTHING, letters("STR")), new Names(null, letters("stack-trace-limit"), []), Values.One)),
  pinned(
    new ParamHelp(
      new Help(NOTHING, NOTHING, letters("STR")),
      new Names(null, letters("network-family-autoselection-attempt-timeout"), []),
      Values.One,
    ),
  ),
  pinned(new ParamHelp(new Help(NOTHING, NOTHING, letters("STR")), new Names(null, letters("tls-keylog"), []), Values.One)),
  pinned(new ParamHelp(new Help(NOTHING, NOTHING, NOTHING), new Names(null, letters("debug-aot"), []), Values.None)),
  pinned(new ParamHelp(new Help(NOTHING, NOTHING, NOTHING), new Names(null, letters("aot-huge-heap"), []), Values.None)),
  pinned(new ParamHelp(new Help(NOTHING, NOTHING, letters("STR")), new Names(null, letters("aot-graph-fd"), []), Values.One)),
  pinned(new ParamHelp(new Help(NOTHING, NOTHING, letters("STR")), new Names(null, letters("aot-checked"), []), Values.One)),
  pinned(new ParamHelp(new Help(NOTHING, NOTHING, letters("STR")), new Names(null, letters("aot-decode-crash-report"), []), Values.One)),
  pinned(new ParamHelp(new Help(NOTHING, NOTHING, NOTHING), new Names(null, letters("aot-build-id"), []), Values.None)),
];

const TRANSPILER_PARAMS: Lasting<Pinned<ParamHelp>[]> = [
  pinned(new ParamHelp(new Help(MAIN_FIELDS_TO, MAIN_FIELDS_TO, letters("STR")), new Names(null, letters("main-fields"), []), Values.Many)),
  pinned(
    new ParamHelp(
      new Help(letters("Preserve symlinks when resolving files"), letters("Preserve symlinks when resolving files"), NOTHING),
      new Names(null, letters("preserve-symlinks"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("Preserve symlinks when resolving the main entry point"),
        letters("Preserve symlinks when resolving the main entry point"),
        NOTHING,
      ),
      new Names(null, letters("preserve-symlinks-main"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Defaults to: .tsx,.ts,.jsx,.js,.json"), letters("Defaults to: .tsx,.ts,.jsx,.js,.json"), letters("STR")),
      new Names(null, letters("extension-order"), []),
      Values.Many,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(SPECIFY_CUSTOM_TSCONFIG, letters("Specify custom tsconfig.json. Default $cwd/tsconfig.json"), letters("STR")),
      new Names(null, letters("tsconfig-override"), []),
      Values.One,
    ),
  ),
  pinned(new ParamHelp(new Help(SUBSTITUTE_K_V, SUBSTITUTE_K_V, letters("STR")), new Names(100, letters("define"), []), Values.Many)),
  pinned(
    new ParamHelp(
      new Help(REMOVE_FUNCTION_CALLS, REMOVE_FUNCTION_CALLS, letters("STR")),
      new Names(null, letters("drop"), []),
      Values.Many,
    ),
  ),
  pinned(new ParamHelp(new Help(ENABLE_A_FEATURE, ENABLE_A_FEATURE, letters("STR")), new Names(null, letters("feature"), []), Values.Many)),
  pinned(new ParamHelp(new Help(PARSE_FILES_WITH, PARSE_FILES_WITH, letters("STR")), new Names(108, letters("loader"), []), Values.Many)),
  pinned(
    new ParamHelp(new Help(DISABLE_MACROS_FROM, DISABLE_MACROS_FROM, NOTHING), new Names(null, letters("no-macros"), []), Values.None),
  ),
  pinned(
    new ParamHelp(
      new Help(CHANGES_THE_FUNCTION, CHANGES_THE_FUNCTION, letters("STR")),
      new Names(null, letters("jsx-factory"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("Changes the function called when compiling JSX fragments"),
        letters("Changes the function called when compiling JSX fragments"),
        letters("STR"),
      ),
      new Names(null, letters("jsx-fragment"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(DECLARES_THE_MODULE, DECLARES_THE_MODULE, letters("STR")),
      new Names(null, letters("jsx-import-source"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters('"automatic" (default) or "classic"'), letters('"automatic" (default) or "classic"'), letters("STR")),
      new Names(null, letters("jsx-runtime"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(new Help(TREAT_JSX_ELEMENTS, TREAT_JSX_ELEMENTS, NOTHING), new Names(null, letters("jsx-side-effects"), []), Values.None),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("Ignore tree-shaking annotations such as @__PURE__"),
        letters("Ignore tree-shaking annotations such as @__PURE__"),
        NOTHING,
      ),
      new Names(null, letters("ignore-dce-annotations"), []),
      Values.None,
    ),
  ),
];

const DEBUG_PARAMS: Lasting<Pinned<ParamHelp>[]> = [
  pinned(
    new ParamHelp(
      new Help(DEBUG_MODE_BREAKPOINT, DEBUG_MODE_BREAKPOINT, letters("STR")),
      new Names(null, letters("breakpoint-resolve"), []),
      Values.Many,
    ),
  ),
];

const BASE_PARAMS_PARTS: Lasting<Lasting<Pinned<ParamHelp>[]>[]> = [
  SHOW_CRASH_TRACE ? DEBUG_PARAMS : [],
  [
    pinned(
      new ParamHelp(
        new Help(
          letters("Load environment variables from the specified file(s)"),
          letters("Load environment variables from the specified file(s)"),
          letters("STR"),
        ),
        new Names(null, letters("env-file"), []),
        Values.Many,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(letters("Disable automatic loading of .env files"), letters("Disable automatic loading of .env files"), NOTHING),
        new Names(null, letters("no-env-file"), []),
        Values.None,
      ),
    ),
    pinned(new ParamHelp(new Help(ABSOLUTE_PATH_TO, ABSOLUTE_PATH_TO, letters("STR")), new Names(null, letters("cwd"), []), Values.One)),
    pinned(
      new ParamHelp(
        new Help(SPECIFY_PATH_TO, letters("Specify path to Bun config file. Default $cwd/bunfig.toml"), letters("PATH")),
        new Names(99, letters("config"), []),
        Values.OneOptional,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(
          letters("Use the system's trusted certificate authorities"),
          letters("Use the system's trusted certificate authorities"),
          NOTHING,
        ),
        new Names(null, letters("use-system-ca"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(
          letters("Use OpenSSL's default CA store instead of the bundled one"),
          letters("Use OpenSSL's default CA store instead of the bundled one"),
          NOTHING,
        ),
        new Names(null, letters("use-openssl-ca"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(letters("Use bundled CA store"), letters("Use bundled CA store"), NOTHING),
        new Names(null, letters("use-bundled-ca"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(letters("Display this menu and exit"), letters("Display this menu and exit"), NOTHING),
        new Names(104, letters("help"), []),
        Values.None,
      ),
    ),
  ],
  [pinned(new ParamHelp(new Help(NOTHING, NOTHING, letters("POS")), new Names(null, null, []), Values.Many))],
];

const BASE_PARAMS: Lasting<Pinned<ParamHelp>[]> = paramSlicesConcat_9(BASE_PARAMS_PARTS);

const COMPILE_ONLY_PARAMS: Lasting<Pinned<ParamHelp>[]> = [
  pinned(
    new ParamHelp(new Help(BUNDLE_THE_JAVASCRIPT, BUNDLE_THE_JAVASCRIPT, NOTHING), new Names(null, letters("no-aot"), []), Values.None),
  ),
  pinned(new ParamHelp(new Help(RUN_THIS_COMMAND, RUN_THIS_COMMAND, NOTHING), new Names(null, letters("no-script"), []), Values.None)),
];

const BAKE_DEBUG_PARAMS: Lasting<Pinned<ParamHelp>[]> = [
  pinned(new ParamHelp(new Help(WHEN_APP_IS, WHEN_APP_IS, NOTHING), new Names(null, letters("debug-dump-server-files"), []), Values.None)),
  pinned(
    new ParamHelp(
      new Help(letters("When --app is set, do not minify anything"), letters("When --app is set, do not minify anything"), NOTHING),
      new Names(null, letters("debug-no-minify"), []),
      Values.None,
    ),
  ),
];

const BUILD_ONLY_PARAMS_PARTS: Lasting<Lasting<Pinned<ParamHelp>[]>[]> = [
  [
    pinned(
      new ParamHelp(
        new Help(
          letters("Set NODE_ENV=production and enable minification"),
          letters("Set NODE_ENV=production and enable minification"),
          NOTHING,
        ),
        new Names(null, letters("production"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(new Help(GENERATE_A_STANDALONE, GENERATE_A_STANDALONE, NOTHING), new Names(null, letters("compile"), []), Values.None),
    ),
    pinned(
      new ParamHelp(
        new Help(
          letters("Prepend arguments to the standalone executable's execArgv"),
          letters("Prepend arguments to the standalone executable's execArgv"),
          letters("STR"),
        ),
        new Names(null, letters("compile-exec-argv"), []),
        Values.One,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(WITH_COMPILE_BYTECODE, WITH_COMPILE_BYTECODE, letters("STR")),
        new Names(null, letters("bytecode-order"), []),
        Values.Many,
      ),
    ),
    pinned(
      new ParamHelp(new Help(JIT_TIER_UP, JIT_TIER_UP, letters("NUMBER")), new Names(null, letters("compile-jit-policy"), []), Values.One),
    ),
    pinned(
      new ParamHelp(
        new Help(ENABLE_AUTOLOADING_OF_ENV_FILES, ENABLE_AUTOLOADING_OF_ENV_FILES, NOTHING),
        new Names(null, letters("compile-autoload-dotenv"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(
          letters("Disable autoloading of .env files in standalone executable"),
          letters("Disable autoloading of .env files in standalone executable"),
          NOTHING,
        ),
        new Names(null, letters("no-compile-autoload-dotenv"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(ENABLE_AUTOLOADING_OF_BUNFIG_TOML, ENABLE_AUTOLOADING_OF_BUNFIG_TOML, NOTHING),
        new Names(null, letters("compile-autoload-bunfig"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(
          letters("Disable autoloading of bunfig.toml in standalone executable"),
          letters("Disable autoloading of bunfig.toml in standalone executable"),
          NOTHING,
        ),
        new Names(null, letters("no-compile-autoload-bunfig"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(ENABLE_AUTOLOADING_OF_TSCONFIG_JSON, ENABLE_AUTOLOADING_OF_TSCONFIG_JSON, NOTHING),
        new Names(null, letters("compile-autoload-tsconfig"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(DISABLE_AUTOLOADING_OF_TSCONFIG_JSON, DISABLE_AUTOLOADING_OF_TSCONFIG_JSON, NOTHING),
        new Names(null, letters("no-compile-autoload-tsconfig"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(ENABLE_AUTOLOADING_OF_PACKAGE_JSON, ENABLE_AUTOLOADING_OF_PACKAGE_JSON, NOTHING),
        new Names(null, letters("compile-autoload-package-json"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(DISABLE_AUTOLOADING_OF_PACKAGE_JSON, DISABLE_AUTOLOADING_OF_PACKAGE_JSON, NOTHING),
        new Names(null, letters("no-compile-autoload-package-json"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(new Help(PATH_TO_A, PATH_TO_A, letters("STR")), new Names(null, letters("compile-executable-path"), []), Values.One),
    ),
    pinned(new ParamHelp(new Help(EMBED_A_FILE, EMBED_A_FILE, letters("STR")), new Names(null, letters("asset"), []), Values.Many)),
    pinned(
      new ParamHelp(new Help(COMPILE_JAVASCRIPT_AND, COMPILE_JAVASCRIPT_AND, NOTHING), new Names(null, letters("aot"), []), Values.None),
    ),
    pinned(
      new ParamHelp(new Help(WITH_AOT_LIST, WITH_AOT_LIST, letters("STR")), new Names(null, letters("explain"), []), Values.ManyOptional),
    ),
    pinned(new ParamHelp(new Help(WITH_AOT_REMOVE, WITH_AOT_REMOVE, NOTHING), new Names(null, letters("aot-huge-heap"), []), Values.None)),
    pinned(
      new ParamHelp(new Help(WITH_AOT_DON, WITH_AOT_DON, NOTHING), new Names(null, letters("no-compile-function-source"), []), Values.None),
    ),
    pinned(new ParamHelp(new Help(WITH_AOT_KEEP, WITH_AOT_KEEP, NOTHING), new Names(null, letters("compile-in-place"), []), Values.None)),
    pinned(new ParamHelp(new Help(REMOVE_THE_BUN, REMOVE_THE_BUN, NOTHING), new Names(null, letters("trim"), []), Values.None)),
    pinned(
      new ParamHelp(
        new Help(
          letters("Keep only these locales, such as en,de-AT. Implies --trim"),
          letters("Keep only these locales, such as en,de-AT. Implies --trim"),
          letters("STR"),
        ),
        new Names(null, letters("trim-locales"), []),
        Values.Many,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(BYTES_WITH_AOT_STRIP_FUNCTION_NAM, BYTES_WITH_AOT_STRIP_FUNCTION_NAM_2, NOTHING),
        new Names(null, letters("obfuscate"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(WITH_AOT_LET_A_DEBUGGER, WITH_AOT_LET_A_DEBUGGER, NOTHING),
        new Names(null, letters("compile-inspector"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(WITH_AOT_LET_IMPORT_REQUIRE, WITH_AOT_LET_IMPORT_REQUIRE, NOTHING),
        new Names(null, letters("aot-allow-code-from-disk"), []),
        Values.None,
      ),
    ),
    pinned(new ParamHelp(new Help(WITH_AOT_MAKE, WITH_AOT_MAKE, letters("STR")), new Names(null, letters("aot-harden"), []), Values.Many)),
    pinned(
      new ParamHelp(
        new Help(IN_THE_EXECUTABLE, IN_THE_EXECUTABLE, letters("STR")),
        new Names(null, letters("disallow-code-generation-from-strings"), []),
        Values.OneOptional,
      ),
    ),
    pinned(new ParamHelp(new Help(NOTHING, NOTHING, letters("STR")), new Names(null, letters("aot-check"), []), Values.Many)),
    pinned(new ParamHelp(new Help(NOTHING, NOTHING, letters("STR")), new Names(null, letters("aot-testing"), []), Values.Many)),
    pinned(new ParamHelp(new Help(NOTHING, NOTHING, letters("STR")), new Names(null, letters("aot-references"), []), Values.One)),
    pinned(new ParamHelp(new Help(NOTHING, NOTHING, letters("STR")), new Names(null, letters("aot-cpu"), []), Values.One)),
    pinned(new ParamHelp(new Help(NOTHING, NOTHING, letters("STR")), new Names(null, letters("aot-threads"), []), Values.One)),
    pinned(new ParamHelp(new Help(NOTHING, NOTHING, NOTHING), new Names(null, letters("aot-erase-types"), []), Values.None)),
    pinned(new ParamHelp(new Help(NOTHING, NOTHING, NOTHING), new Names(null, letters("aot-refuse-code-from-disk"), []), Values.None)),
    pinned(new ParamHelp(new Help(NOTHING, NOTHING, letters("STR")), new Names(null, letters("aot-out"), []), Values.One)),
    pinned(new ParamHelp(new Help(WITH_AOT_LAY, WITH_AOT_LAY, letters("STR")), new Names(null, letters("aot-order"), []), Values.Many)),
    pinned(new ParamHelp(new Help(WITH_AOT_BUILD, WITH_AOT_BUILD, NOTHING), new Names(null, letters("aot-record-order"), []), Values.None)),
    pinned(new ParamHelp(new Help(NOTHING, NOTHING, letters("STR")), new Names(null, letters("aot-stored-strings"), []), Values.One)),
    pinned(new ParamHelp(new Help(NOTHING, NOTHING, letters("STR")), new Names(null, letters("aot-stored-strings-json"), []), Values.One)),
    pinned(new ParamHelp(new Help(NOTHING, NOTHING, NOTHING), new Names(null, letters("aot-symbols"), []), Values.None)),
    pinned(new ParamHelp(new Help(NOTHING, NOTHING, NOTHING), new Names(null, letters("no-builtin-modules"), []), Values.None)),
    pinned(new ParamHelp(new Help(NOTHING, NOTHING, letters("STR")), new Names(null, letters("trim-without"), []), Values.Many)),
    pinned(new ParamHelp(new Help(NOTHING, NOTHING, NOTHING), new Names(null, letters("trim-template"), []), Values.None)),
    pinned(
      new ParamHelp(
        new Help(letters("Use a bytecode cache"), letters("Use a bytecode cache"), NOTHING),
        new Names(null, letters("bytecode"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(HOW_MANY_LEVELS, HOW_MANY_LEVELS, letters("NUMBER")),
        new Names(null, letters("bytecode-depth"), []),
        Values.One,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(WITH_BYTECODE_SKIP, WITH_BYTECODE_SKIP, NOTHING),
        new Names(null, letters("no-optimize-bytecode"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(
          letters("Automatically restart the process on file change"),
          letters("Automatically restart the process on file change"),
          NOTHING,
        ),
        new Names(null, letters("watch"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(BYTES_DISABLE_CLEARING_THE_TERMINAL_20, BYTES_DISABLE_CLEARING_THE_TERMINAL_20, NOTHING),
        new Names(null, letters("no-clear-screen"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(THE_INTENDED_EXECUTION, THE_INTENDED_EXECUTION, letters("STR")),
        new Names(null, letters("target"), []),
        Values.One,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(letters('Default to "dist" if multiple files'), letters('Default to "dist" if multiple files'), letters("STR")),
        new Names(null, letters("outdir"), []),
        Values.One,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(letters("Write to a file"), letters("Write to a file"), letters("STR")),
        new Names(null, letters("outfile"), []),
        Values.One,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(
          letters("Write a JSON file with metadata about the build"),
          letters("Write a JSON file with metadata about the build"),
          letters("STR"),
        ),
        new Names(null, letters("metafile"), []),
        Values.OneOptional,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(WRITE_A_MARKDOWN, WRITE_A_MARKDOWN, letters("STR")),
        new Names(null, letters("metafile-md"), []),
        Values.OneOptional,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(BUILD_WITH_SOURCEMAPS, BUILD_WITH_SOURCEMAPS, letters("STR")),
        new Names(null, letters("sourcemap"), []),
        Values.OneOptional,
      ),
    ),
    pinned(new ParamHelp(new Help(ADD_A_BANNER, ADD_A_BANNER, letters("STR")), new Names(null, letters("banner"), []), Values.One)),
    pinned(
      new ParamHelp(
        new Help(
          letters("Add a footer to the bundled output such as // built with bun!"),
          letters("Add a footer to the bundled output such as // built with bun!"),
          letters("STR"),
        ),
        new Names(null, letters("footer"), []),
        Values.One,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(SPECIFIES_THE_MODULE, SPECIFIES_THE_MODULE, letters("STR")),
        new Names(null, letters("format"), []),
        Values.One,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(
          letters("Root directory used for multiple entry points"),
          letters("Root directory used for multiple entry points"),
          letters("STR"),
        ),
        new Names(null, letters("root"), []),
        Values.One,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(letters("Enable code splitting"), letters("Enable code splitting"), NOTHING),
        new Names(null, letters("splitting"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(WITH_SPLITTING_AND_TARGET_BUN, WITH_SPLITTING_AND_TARGET_BUN, NOTHING),
        new Names(null, letters("no-split-require"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(BYTES_WITH_SPLITTING_AND_TARGET_2, BYTES_WITH_SPLITTING_AND_TARGET_3, NOTHING),
        new Names(null, letters("no-module-preload"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(WITH_SPLITTING_ALSO, WITH_SPLITTING_ALSO, letters("INT")),
        new Names(null, letters("min-chunk-size"), []),
        Values.One,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(
          letters("A prefix to be appended to any import paths in bundled code"),
          letters("A prefix to be appended to any import paths in bundled code"),
          letters("STR"),
        ),
        new Names(null, letters("public-path"), []),
        Values.One,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(EXCLUDE_MODULE_FROM, EXCLUDE_MODULE_FROM, letters("STR")),
        new Names(101, letters("external"), []),
        Values.Many,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(BYTES_ALLOW_UNRESOLVED_DYNAMIC_IMPOR, BYTES_ALLOW_UNRESOLVED_DYNAMIC_IMPOR_2, letters("STR")),
        new Names(null, letters("allow-unresolved"), []),
        Values.Many,
      ),
    ),
    pinned(
      new ParamHelp(new Help(FAIL_THE_BUILD, FAIL_THE_BUILD, NOTHING), new Names(null, letters("reject-unresolved"), []), Values.None),
    ),
    pinned(
      new ParamHelp(
        new Help(ADD_DEPENDENCIES_TO, ADD_DEPENDENCIES_TO, letters("STR")),
        new Names(null, letters("packages"), []),
        Values.One,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(CUSTOMIZE_ENTRY_POINT, CUSTOMIZE_ENTRY_POINT, letters("STR")),
        new Names(null, letters("entry-naming"), []),
        Values.One,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(CUSTOMIZE_CHUNK_FILENAMES, CUSTOMIZE_CHUNK_FILENAMES, letters("STR")),
        new Names(null, letters("chunk-naming"), []),
        Values.One,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(CUSTOMIZE_ASSET_FILENAMES, CUSTOMIZE_ASSET_FILENAMES, letters("STR")),
        new Names(null, letters("asset-naming"), []),
        Values.One,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(ENABLE_REACT_FAST, ENABLE_REACT_FAST, NOTHING),
        new Names(null, letters("react-fast-refresh"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(
          letters("Enable the React Compiler optimizing transform"),
          letters("Enable the React Compiler optimizing transform"),
          NOTHING,
        ),
        new Names(null, letters("react-compiler"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(letters("Transpile file only, do not bundle"), letters("Transpile file only, do not bundle"), NOTHING),
        new Names(null, letters("no-bundle"), []),
        Values.None,
      ),
    ),
    pinned(new ParamHelp(new Help(TYPE_CHECK_THE, TYPE_CHECK_THE, NOTHING), new Names(null, letters("check"), []), Values.None)),
    pinned(
      new ParamHelp(new Help(WRITE_DECLARATION_FILES, WRITE_DECLARATION_FILES, NOTHING), new Names(null, letters("dts"), []), Values.None),
    ),
    pinned(new ParamHelp(new Help(BUILD_A_PACKAGE, BUILD_A_PACKAGE, NOTHING), new Names(null, letters("library"), []), Values.None)),
    pinned(new ParamHelp(new Help(RE_EMIT_DCE, RE_EMIT_DCE, NOTHING), new Names(null, letters("emit-dce-annotations"), []), Values.None)),
    pinned(
      new ParamHelp(
        new Help(MAKE_BUNDLED_MODULE, MAKE_BUNDLED_MODULE, NOTHING),
        new Names(null, letters("no-deprecated-namespace-object-setters"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(letters("Enable all minification flags"), letters("Enable all minification flags"), NOTHING),
        new Names(null, letters("minify"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(letters("Minify syntax and inline data"), letters("Minify syntax and inline data"), NOTHING),
        new Names(null, letters("minify-syntax"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(letters("Minify whitespace"), letters("Minify whitespace"), NOTHING),
        new Names(null, letters("minify-whitespace"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(letters("Minify identifiers"), letters("Minify identifiers"), NOTHING),
        new Names(null, letters("minify-identifiers"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(
          letters("Preserve original function and class names when minifying"),
          letters("Preserve original function and class names when minifying"),
          NOTHING,
        ),
        new Names(null, letters("keep-names"), []),
        Values.None,
      ),
    ),
    pinned(new ParamHelp(new Help(CHUNK_CSS_FILES, CHUNK_CSS_FILES, NOTHING), new Names(null, letters("css-chunking"), []), Values.None)),
    pinned(
      new ParamHelp(
        new Help(letters("Pass custom conditions to resolve"), letters("Pass custom conditions to resolve"), letters("STR")),
        new Names(null, letters("conditions"), []),
        Values.Many,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(
          letters("(EXPERIMENTAL) Build a web app for production using Bun Bake."),
          letters("(EXPERIMENTAL) Build a web app for production using Bun Bake."),
          NOTHING,
        ),
        new Names(null, letters("app"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(INLINE_ENVIRONMENT_VARIABLES, INLINE_ENVIRONMENT_VARIABLES, letters("inline|prefix*|disable")),
        new Names(null, letters("env"), []),
        Values.One,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(WHEN_USING_COMPILE_TARGETING_WINDOWS_PREVENT_A_COMMAND, WHEN_USING_COMPILE_TARGETING_WINDOWS_PREVENT_A_COMMAND, NOTHING),
        new Names(null, letters("windows-hide-console"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(
          WHEN_USING_COMPILE_TARGETING_WINDOWS_ASSIGN_AN_EXECUTABLE,
          WHEN_USING_COMPILE_TARGETING_WINDOWS_ASSIGN_AN_EXECUTABLE,
          letters("STR"),
        ),
        new Names(null, letters("windows-icon"), []),
        Values.One,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(BYTES_WHEN_USING_COMPILE_TARGETING_3, BYTES_WHEN_USING_COMPILE_TARGETING_3, letters("STR")),
        new Names(null, letters("windows-title"), []),
        Values.One,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(BYTES_WHEN_USING_COMPILE_TARGETING_4, BYTES_WHEN_USING_COMPILE_TARGETING_4, letters("STR")),
        new Names(null, letters("windows-publisher"), []),
        Values.One,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(BYTES_WHEN_USING_COMPILE_TARGETING_5, BYTES_WHEN_USING_COMPILE_TARGETING_5, letters("STR")),
        new Names(null, letters("windows-version"), []),
        Values.One,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(BYTES_WHEN_USING_COMPILE_TARGETING_6, BYTES_WHEN_USING_COMPILE_TARGETING_6, letters("STR")),
        new Names(null, letters("windows-description"), []),
        Values.One,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(BYTES_WHEN_USING_COMPILE_TARGETING_7, BYTES_WHEN_USING_COMPILE_TARGETING_7, letters("STR")),
        new Names(null, letters("windows-copyright"), []),
        Values.One,
      ),
    ),
  ],
  BAKE_DEBUGGING_FEATURES ? BAKE_DEBUG_PARAMS : [],
];

export const BUILD_ONLY_PARAMS: Lasting<Pinned<ParamHelp>[]> = paramSlicesConcat_96(BUILD_ONLY_PARAMS_PARTS);

const BUILD_PARAMS_PARTS: Lasting<Lasting<Pinned<ParamHelp>[]>[]> = [BUILD_ONLY_PARAMS, TRANSPILER_PARAMS, BASE_PARAMS];

const BUILD_PARAMS: Lasting<Pinned<ParamHelp>[]> = paramSlicesConcat_121(BUILD_PARAMS_PARTS);

export const TEST_ONLY_PARAMS: Lasting<Pinned<ParamHelp>[]> = [
  pinned(new ParamHelp(new Help(EXIT_WHEN_THE, EXIT_WHEN_THE, NOTHING), new Names(null, letters("no-orphans"), []), Values.None)),
  pinned(
    new ParamHelp(
      new Help(
        letters("Set the per-test timeout in milliseconds, default is 5000."),
        letters("Set the per-test timeout in milliseconds, default is 5000."),
        letters("NUMBER"),
      ),
      new Names(null, letters("timeout"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Update snapshot files"), letters("Update snapshot files"), NOTHING),
      new Names(117, letters("update-snapshots"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(RE_RUN_EACH_TEST_FILE_NUMBER_TIMES_HELPS, RE_RUN_EACH_TEST_FILE_TIMES_HELPS_CATCH, letters("NUMBER")),
      new Names(null, letters("rerun-each"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(new Help(DEFAULT_RETRY_COUNT, DEFAULT_RETRY_COUNT, letters("NUMBER")), new Names(null, letters("retry"), []), Values.One),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters('Include tests that are marked with "test.todo()"'),
        letters('Include tests that are marked with "test.todo()"'),
        NOTHING,
      ),
      new Names(null, letters("todo"), []),
      Values.None,
    ),
  ),
  pinned(new ParamHelp(new Help(RUN_ONLY_TESTS, RUN_ONLY_TESTS, NOTHING), new Names(null, letters("only"), []), Values.None)),
  pinned(
    new ParamHelp(
      new Help(letters("Exit with code 0 when no tests are found"), letters("Exit with code 0 when no tests are found"), NOTHING),
      new Names(null, letters("pass-with-no-tests"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Treat all tests as `test.concurrent()` tests"), letters("Treat all tests as `test.concurrent()` tests"), NOTHING),
      new Names(null, letters("concurrent"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Run tests in random order"), letters("Run tests in random order"), NOTHING),
      new Names(null, letters("randomize"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("Set the random seed for test randomization"),
        letters("Set the random seed for test randomization"),
        letters("INT"),
      ),
      new Names(null, letters("seed"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Generate a coverage profile"), letters("Generate a coverage profile"), NOTHING),
      new Names(null, letters("coverage"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(REPORT_COVERAGE_IN, REPORT_COVERAGE_IN, letters("STR")),
      new Names(null, letters("coverage-reporter"), []),
      Values.Many,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("Directory for coverage files. Defaults to 'coverage'."),
        letters("Directory for coverage files. Defaults to 'coverage'."),
        letters("STR"),
      ),
      new Names(null, letters("coverage-dir"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(EXIT_THE_TEST_SUITE_AFTER_NUMBER_FAILURES_IF, EXIT_THE_TEST_SUITE_AFTER_FAILURES_IF_YOU, letters("NUMBER")),
      new Names(null, letters("bail"), []),
      Values.OneOptional,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("Run only tests with a name that matches the given regex."),
        letters("Run only tests with a name that matches the given regex."),
        letters("STR"),
      ),
      new Names(116, letters("test-name-pattern"), [letters("grep")]),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(TEST_OUTPUT_REPORTER, TEST_OUTPUT_REPORTER, letters("STR")),
      new Names(null, letters("reporter"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(OUTPUT_FILE_PATH, OUTPUT_FILE_PATH, letters("STR")),
      new Names(null, letters("reporter-outfile"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(BYTES_HOW_REPORTER_JUNIT_WRITES_DE, BYTES_HOW_REPORTER_JUNIT_WRITES_DE_2, letters("STR")),
      new Names(null, letters("reporter-junit-suites"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("Enable dots reporter. Shorthand for --reporter=dots."),
        letters("Enable dots reporter. Shorthand for --reporter=dots."),
        NOTHING,
      ),
      new Names(null, letters("dots"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("Only display test failures, hiding passing tests."),
        letters("Only display test failures, hiding passing tests."),
        NOTHING,
      ),
      new Names(null, letters("only-failures"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(MAXIMUM_NUMBER_OF, MAXIMUM_NUMBER_OF, letters("NUMBER")),
      new Names(null, letters("max-concurrency"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("Glob patterns for test file paths to ignore."),
        letters("Glob patterns for test file paths to ignore."),
        letters("STR"),
      ),
      new Names(null, letters("path-ignore-patterns"), []),
      Values.Many,
    ),
  ),
  pinned(
    new ParamHelp(new Help(ONLY_RUN_TEST, ONLY_RUN_TEST, letters("STR")), new Names(null, letters("changed"), []), Values.OneOptional),
  ),
  pinned(
    new ParamHelp(new Help(RUN_EACH_TEST, RUN_EACH_TEST, letters("STR")), new Names(null, letters("isolate"), []), Values.OneOptional),
  ),
  pinned(new ParamHelp(new Help(WITH_PARALLEL_LET, WITH_PARALLEL_LET, NOTHING), new Names(null, letters("no-isolate"), []), Values.None)),
  pinned(
    new ParamHelp(
      new Help(RUN_TEST_FILES, RUN_TEST_FILES, letters("NUMBER")),
      new Names(null, letters("parallel"), []),
      Values.OneOptional,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(MILLISECONDS_THE_FIRST, MILLISECONDS_THE_FIRST, letters("NUMBER")),
      new Names(null, letters("parallel-delay"), []),
      Values.One,
    ),
  ),
  pinned(new ParamHelp(new Help(INTERNAL_RUN_AS, INTERNAL_RUN_AS, NOTHING), new Names(null, letters("test-worker"), []), Values.None)),
  pinned(new ParamHelp(new Help(READ_TEST_FILE, READ_TEST_FILE, letters("STR")), new Names(null, letters("files-from"), []), Values.Many)),
  pinned(new ParamHelp(new Help(RUN_A_SUBSET, RUN_A_SUBSET, letters("STR")), new Names(null, letters("shard"), []), Values.One)),
  pinned(new ParamHelp(new Help(JSON_FILE_S, JSON_FILE_S, letters("STR")), new Names(null, letters("timings"), []), Values.Many)),
  pinned(new ParamHelp(new Help(AFTER_THE_RUN, AFTER_THE_RUN, NOTHING), new Names(null, letters("update-timings"), []), Values.None)),
  pinned(new ParamHelp(new Help(DOM_FOR_TEST, DOM_FOR_TEST, letters("STR")), new Names(null, letters("environment"), []), Values.One)),
  pinned(
    new ParamHelp(
      new Help(MODULE_THAT_TEST, MODULE_THAT_TEST, letters("STR")),
      new Names(null, letters("globals"), []),
      Values.OneOptional,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(COMPILE_COMPONENTS_AND, COMPILE_COMPONENTS_AND, NOTHING),
      new Names(null, letters("react-compiler"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(new Help(WITH_AOT_DON, WITH_AOT_DON, NOTHING), new Names(null, letters("no-compile-function-source"), []), Values.None),
  ),
];

const RUN_ONLY_PARAMS_PARTS: Lasting<Lasting<Pinned<ParamHelp>[]>[]> = [
  [
    pinned(
      new ParamHelp(
        new Help(letters("Don't print the script command"), letters("Don't print the script command"), NOTHING),
        new Names(null, letters("silent"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(new Help(NUMBER_OF_LINES, NUMBER_OF_LINES, letters("NUMBER")), new Names(null, letters("elide-lines"), []), Values.One),
    ),
  ],
  AUTO_OR_RUN_PARAMS,
];

const RUN_ONLY_PARAMS: Lasting<Pinned<ParamHelp>[]> = paramSlicesConcat_10(RUN_ONLY_PARAMS_PARTS);

/**
 * Clone borrowed argv slices into the owning `Vec<Box<[u8]>>` shape used by
 * `api::TransformOptions` / `Context` fields.
 */
function sliceToOwned(input: Lasting<Bytes[]>): Vec<Bytes> {
  "use inline";
  return mappedList<Bytes, Bytes>(input, item => kept(item)).moved();
}

/** Whether `bun test` takes the argument for a path. One such argument makes paths of all. */
export function readsAsPathOfTests(argument: Bytes): boolean {
  "use inline";
  return !isPackagePath(argument) && !((argument.length === 1 && argument[0] === ch(".")) || isText(argument, ".."));
}

const AUTO_PARAMS_PARTS: Lasting<Lasting<Pinned<ParamHelp>[]>[]> = [AUTO_ONLY_PARAMS, RUNTIME_PARAMS, TRANSPILER_PARAMS, BASE_PARAMS];

const BASE_RUNTIME_TRANSPILER_PARAMS_PARTS: Lasting<Lasting<Pinned<ParamHelp>[]>[]> = [BASE_PARAMS, RUNTIME_PARAMS, TRANSPILER_PARAMS];

const COMPILE_HELP_PARAMS_PARTS: Lasting<Lasting<Pinned<ParamHelp>[]>[]> = [COMPILE_ONLY_PARAMS, BUILD_ONLY_PARAMS, TRANSPILER_PARAMS];

const COMPILE_PARAMS_PARTS: Lasting<Lasting<Pinned<ParamHelp>[]>[]> = [COMPILE_ONLY_PARAMS, BUILD_PARAMS];

const RUN_PARAMS_PARTS: Lasting<Lasting<Pinned<ParamHelp>[]>[]> = [RUN_ONLY_PARAMS, RUNTIME_PARAMS, TRANSPILER_PARAMS, BASE_PARAMS];

const TEST_PARAMS_PARTS: Lasting<Lasting<Pinned<ParamHelp>[]>[]> = [TEST_ONLY_PARAMS, RUNTIME_PARAMS, TRANSPILER_PARAMS, BASE_PARAMS];

/**
 * `bun test --files-from <list>`. Every line is a path, never a filter. A list
 * with no paths is an error: with no positionals `bun test` runs everything.
 */
function appendTestFilesFrom(list: Bytes, positionals: Pinned<Vec<Bytes>>): void {
  const contents = caught((): Pinned<Buf> => File.readFromFd(fdCwd(), list), ThrownSysErrorError);
  if (contents instanceof ThrownSysErrorError) {
    const err = contents.error;
    printTintedTo(
      Destination.Stderr,
      c => `${c.r}${c.red}error${c.r}: failed to read --files-from file ${c.b}${asUtf8(list)}${c.r}: ${displayed(err)}\n`,
    );
    exit(1);
  }
  const before = positionals.length;
  const iterator = split(contents.bytes(), letters("\n"));
  for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
    const path = trim(line, letters(" \t\r"));
    if (path.length === 0) continue;
    let bytes: Bytes;
    if (readsAsPathOfTests(path)) {
      bytes = kept(path);
    } else {
      const buffer = pinned(concat(letters("./"), path));
      bytes = buffer.bytes();
    }
    positionals.push(bytes);
  }
  if (positionals.length === before) {
    printTintedTo(
      Destination.Stderr,
      c => `${c.r}${c.red}error${c.r}: --files-from file ${c.b}${asUtf8(list)}${c.r} lists no test files\n`,
    );
    exit(1);
  }
}

export function loaderResolver(input: Bytes): SchemaLoader {
  "use inline";
  const optionLoader = loaderFromString(input);
  if (optionLoader === null) throw new ThrownRuntimeErrorError({ kind: ErrorKind.InvalidLoader });
  return loaderToApi(optionLoader);
}

/** The values of `--define`. `null`: there are none. */
export function resolveDefines(values: Lasting<Bytes[]>): Pinned<StringMap> | null {
  const defines = ColonListType.resolve(values, u8sISLOADER, resolveValue);
  if (defines.keys.length === 0) return null;
  return new StringMap(sliceToOwned(defines.keys.all()), sliceToOwned(defines.values.all()));
}

function resolveJsxRuntime(s: Bytes): JsxRuntime {
  if (isText(s, "automatic")) return JsxRuntime.Automatic;
  if (isText(s, "fallback") || isText(s, "classic")) return JsxRuntime.Classic;
  printTintedTo(
    Destination.Stderr,
    c => `${c.r}${c.red}error${c.r}: Invalid --jsx-runtime: "${asUtf8(s)}", expected "automatic" or "classic"\n`,
  );
  exit(1);
}

export const AUTO_PARAMS: Lasting<Pinned<ParamHelp>[]> = paramSlicesConcat_124(AUTO_PARAMS_PARTS);

const AUTO_TABLE_2: Lasting<Pinned<ParamHelp>[]> = AUTO_PARAMS;

/** Fallback table for `Command.tagParams`. */
const BASE_RUNTIME_TRANSPILER_PARAMS: Lasting<Pinned<ParamHelp>[]> = paramSlicesConcat_112(BASE_RUNTIME_TRANSPILER_PARAMS_PARTS);

const BASE_RUNTIME_TRANSPILER_TABLE_2: Lasting<Pinned<ParamHelp>[]> = BASE_RUNTIME_TRANSPILER_PARAMS;

const BUILD_TABLE_2: Lasting<Pinned<ParamHelp>[]> = BUILD_PARAMS;

const COMPILE_PARAMS: Lasting<Pinned<ParamHelp>[]> = paramSlicesConcat_123(COMPILE_PARAMS_PARTS);

const COMPILE_TABLE_2: Lasting<Pinned<ParamHelp>[]> = COMPILE_PARAMS;

export const RUN_PARAMS: Lasting<Pinned<ParamHelp>[]> = paramSlicesConcat_122(RUN_PARAMS_PARTS);

const RUN_TABLE_2: Lasting<Pinned<ParamHelp>[]> = RUN_PARAMS;

const TEST_PARAMS: Lasting<Pinned<ParamHelp>[]> = paramSlicesConcat_149(TEST_PARAMS_PARTS);

const TEST_TABLE_2: Lasting<Pinned<ParamHelp>[]> = TEST_PARAMS;

const AUTO_TABLE_CONV: Lasting<Pinned<ParamUsize>[]> = convertParamsArray_Help124(AUTO_TABLE_2);

const BASE_RUNTIME_TRANSPILER_TABLE_CONV: Lasting<Pinned<ParamUsize>[]> = convertParamsArray(BASE_RUNTIME_TRANSPILER_TABLE_2);

const BUILD_TABLE_CONV: Lasting<Pinned<ParamUsize>[]> = convertParamsArray_Help121(BUILD_TABLE_2);

const COMPILE_TABLE_CONV: Lasting<Pinned<ParamUsize>[]> = convertParamsArray_Help123(COMPILE_TABLE_2);

const RUN_TABLE_CONV: Lasting<Pinned<ParamUsize>[]> = convertParamsArray_Help122(RUN_TABLE_2);

const TEST_TABLE_CONV: Lasting<Pinned<ParamUsize>[]> = convertParamsArray_Help149(TEST_TABLE_2);

const AUTO_TABLE_LONG: Lasting<LongEntry[]> = buildLongIndex_Help122(AUTO_TABLE_2);

const BASE_RUNTIME_TRANSPILER_TABLE_LONG: Lasting<LongEntry[]> = buildLongIndex_Help110(BASE_RUNTIME_TRANSPILER_TABLE_2);

const BUILD_TABLE_LONG: Lasting<LongEntry[]> = buildLongIndex(BUILD_TABLE_2);

const COMPILE_TABLE_LONG: Lasting<LongEntry[]> = buildLongIndex_Help122(COMPILE_TABLE_2);

const RUN_TABLE_LONG: Lasting<LongEntry[]> = buildLongIndex(RUN_TABLE_2);

const TEST_TABLE_LONG: Lasting<LongEntry[]> = buildLongIndex_Help148(TEST_TABLE_2);

/** What each parameter of `AUTO_PARAMS` needs, in the same order. A parameter without a row fails the build. */
const AUTO_REQUIREMENT_ROWS: Lasting<[RowName, RuntimeRequirement][]> = [
  [{ kind: RowNameKind.Long, value: letters("silent") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("elide-lines") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("version") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("revision") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("filter") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("bun") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("no-orphans") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("shell") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("workspaces") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("parallel") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("sequential") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("no-exit-on-error") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("watch") }, { kind: RuntimeRequirementKind.RuntimeCode }],
  [{ kind: RowNameKind.Long, value: letters("watch-kill-signal") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("hot") }, { kind: RuntimeRequirementKind.RuntimeCode }],
  [{ kind: RowNameKind.Long, value: letters("no-clear-screen") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("check") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("aot") }, { kind: RuntimeRequirementKind.Nothing }],
  [
    { kind: RowNameKind.Long, value: letters("aot-allow-code-from-disk") },
    { kind: RuntimeRequirementKind.Feature, value: Feature.AotCompiler },
  ],
  [{ kind: RowNameKind.Long, value: letters("smol") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("interactive") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("preload") }, { kind: RuntimeRequirementKind.RuntimeCode }],
  [{ kind: RowNameKind.Long, value: letters("require") }, { kind: RuntimeRequirementKind.RuntimeCode }],
  [{ kind: RowNameKind.Long, value: letters("import") }, { kind: RuntimeRequirementKind.RuntimeCode }],
  [
    { kind: RowNameKind.Long, value: letters("inspect") },
    { kind: RuntimeRequirementKind.Feature, value: Feature.Inspector },
  ],
  [
    { kind: RowNameKind.Long, value: letters("inspect-wait") },
    { kind: RuntimeRequirementKind.Feature, value: Feature.Inspector },
  ],
  [
    { kind: RowNameKind.Long, value: letters("inspect-brk") },
    { kind: RuntimeRequirementKind.Feature, value: Feature.Inspector },
  ],
  [
    { kind: RowNameKind.Long, value: letters("cpu-prof") },
    { kind: RuntimeRequirementKind.Feature, value: Feature.Profilers },
  ],
  [{ kind: RowNameKind.Long, value: letters("cpu-prof-name") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("cpu-prof-dir") }, { kind: RuntimeRequirementKind.Nothing }],
  [
    { kind: RowNameKind.Long, value: letters("cpu-prof-md") },
    { kind: RuntimeRequirementKind.Feature, value: Feature.Profilers },
  ],
  [{ kind: RowNameKind.Long, value: letters("cpu-prof-interval") }, { kind: RuntimeRequirementKind.Nothing }],
  [
    { kind: RowNameKind.Long, value: letters("heap-prof") },
    { kind: RuntimeRequirementKind.Feature, value: Feature.Profilers },
  ],
  [{ kind: RowNameKind.Long, value: letters("heap-prof-name") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("heap-prof-dir") }, { kind: RuntimeRequirementKind.Nothing }],
  [
    { kind: RowNameKind.Long, value: letters("heap-prof-md") },
    { kind: RuntimeRequirementKind.Feature, value: Feature.Profilers },
  ],
  [{ kind: RowNameKind.Long, value: letters("heap-prof-interval") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("if-present") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("no-install") }, { kind: RuntimeRequirementKind.Nothing }],
  [
    { kind: RowNameKind.Long, value: letters("install") },
    { kind: RuntimeRequirementKind.Feature, value: Feature.Install },
  ],
  [
    { kind: RowNameKind.Short, value: ch("i") },
    { kind: RuntimeRequirementKind.Feature, value: Feature.Install },
  ],
  [{ kind: RowNameKind.Long, value: letters("eval") }, { kind: RuntimeRequirementKind.RuntimeCode }],
  [{ kind: RowNameKind.Long, value: letters("print") }, { kind: RuntimeRequirementKind.RuntimeCode }],
  [{ kind: RowNameKind.Long, value: letters("prefer-offline") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("prefer-latest") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("port") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("origin") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("conditions") }, { kind: RuntimeRequirementKind.Nothing }],
  [
    { kind: RowNameKind.Long, value: letters("fetch-preconnect") },
    { kind: RuntimeRequirementKind.Feature, value: Feature.Fetch },
  ],
  [{ kind: RowNameKind.Long, value: letters("experimental-http2-fetch") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("experimental-http3-fetch") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("max-http-header-size") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("insecure-http-parser") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("dns-result-order") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("experimental-stream-iter") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("expose-gc") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("no-deprecation") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("throw-deprecation") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("no-warnings") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("trace-warnings") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("trace-deprecation") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("pending-deprecation") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("redirect-warnings") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("disable-warning") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("title") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("zero-fill-buffers") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("use-system-ca") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("use-openssl-ca") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("use-bundled-ca") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("tls-min-v1.0") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("tls-min-v1.1") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("tls-min-v1.2") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("tls-min-v1.3") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("tls-max-v1.2") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("tls-max-v1.3") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("network-family-autoselection-attempt-timeout") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("tls-keylog") }, { kind: RuntimeRequirementKind.Nothing }],
  [
    { kind: RowNameKind.Long, value: letters("redis-preconnect") },
    { kind: RuntimeRequirementKind.Feature, value: Feature.Valkey },
  ],
  [
    { kind: RowNameKind.Long, value: letters("sql-preconnect") },
    { kind: RuntimeRequirementKind.Feature, value: Feature.Sql },
  ],
  [{ kind: RowNameKind.Long, value: letters("no-addons") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("no-ffi-cc") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("disallow-code-generation-from-strings") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("unhandled-rejections") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("console-depth") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("user-agent") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("cron-title") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("cron-period") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("trace-events-enabled") }, { kind: RuntimeRequirementKind.WholeRuntime }],
  [{ kind: RowNameKind.Long, value: letters("trace-event-categories") }, { kind: RuntimeRequirementKind.WholeRuntime }],
  [{ kind: RowNameKind.Long, value: letters("trace-event-file-pattern") }, { kind: RuntimeRequirementKind.WholeRuntime }],
  [{ kind: RowNameKind.Long, value: letters("trace-env") }, { kind: RuntimeRequirementKind.WholeRuntime }],
  [{ kind: RowNameKind.Long, value: letters("trace-env-js-stack") }, { kind: RuntimeRequirementKind.WholeRuntime }],
  [{ kind: RowNameKind.Long, value: letters("trace-env-native-stack") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("trace-exit") }, { kind: RuntimeRequirementKind.WholeRuntime }],
  [
    { kind: RowNameKind.Long, value: letters("expose-internals") },
    { kind: RuntimeRequirementKind.Feature, value: Feature.InternalForTesting },
  ],
  [{ kind: RowNameKind.Long, value: letters("stack-trace-limit") }, { kind: RuntimeRequirementKind.Nothing }],
  [
    { kind: RowNameKind.Long, value: letters("debug-aot") },
    { kind: RuntimeRequirementKind.Feature, value: Feature.AotCompiler },
  ],
  [{ kind: RowNameKind.Long, value: letters("aot-huge-heap") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("aot-graph-fd") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("aot-checked") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("aot-decode-crash-report") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("aot-build-id") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("main-fields") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("preserve-symlinks") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("preserve-symlinks-main") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("extension-order") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("tsconfig-override") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("define") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("drop") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("feature") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("loader") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("no-macros") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("jsx-factory") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("jsx-fragment") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("jsx-import-source") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("jsx-runtime") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("jsx-side-effects") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("ignore-dce-annotations") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("breakpoint-resolve") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("env-file") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("no-env-file") }, { kind: RuntimeRequirementKind.Nothing }],
  [{ kind: RowNameKind.Long, value: letters("cwd") }, { kind: RuntimeRequirementKind.Nothing }],
  [
    { kind: RowNameKind.Long, value: letters("config") },
    { kind: RuntimeRequirementKind.Feature, value: Feature.Bunfig },
  ],
  [
    { kind: RowNameKind.Long, value: letters("help") },
    { kind: RuntimeRequirementKind.Feature, value: Feature.Tools },
  ],
  [{ kind: RowNameKind.Positional }, { kind: RuntimeRequirementKind.Nothing }],
];

export const AUTO_REQUIREMENTS: Lasting<RuntimeRequirement[]> = requirementsOf(AUTO_PARAMS, AUTO_REQUIREMENT_ROWS);

export const UNHANDLED_REJECTIONS_PARAM: usize = indexOfLong(AUTO_PARAMS, letters("unhandled-rejections"));

export const CODE_GENERATION_PARAM: usize = indexOfLong(AUTO_PARAMS, letters("disallow-code-generation-from-strings"));

export const INSTALL_PARAM: usize = indexOfLong(AUTO_PARAMS, letters("install"));

/** These need `Feature.HotReload` besides what their rows say. */
export const HOT_RELOAD_PARAMS: [usize, usize] = [indexOfLong(AUTO_PARAMS, letters("watch")), indexOfLong(AUTO_PARAMS, letters("hot"))];

export const COMPILE_HELP_PARAMS: Lasting<Pinned<ParamHelp>[]> = paramSlicesConcat_114(COMPILE_HELP_PARAMS_PARTS);

export const AUTO_TABLE: Pinned<ConvertedTable> = ConvertedTable.fromConst(
  AUTO_TABLE_CONV,
  countFlags(AUTO_TABLE_2),
  countSingle(AUTO_TABLE_2),
  countMulti(AUTO_TABLE_2),
  AUTO_TABLE_LONG,
);

const RUN_TABLE: Pinned<ConvertedTable> = ConvertedTable.fromConst(
  RUN_TABLE_CONV,
  countFlags(RUN_TABLE_2),
  countSingle(RUN_TABLE_2),
  countMulti(RUN_TABLE_2),
  RUN_TABLE_LONG,
);

const BUILD_TABLE: Pinned<ConvertedTable> = ConvertedTable.fromConst(
  BUILD_TABLE_CONV,
  countFlags(BUILD_TABLE_2),
  countSingle(BUILD_TABLE_2),
  countMulti(BUILD_TABLE_2),
  BUILD_TABLE_LONG,
);

const COMPILE_TABLE: Pinned<ConvertedTable> = ConvertedTable.fromConst(
  COMPILE_TABLE_CONV,
  countFlags(COMPILE_TABLE_2),
  countSingle(COMPILE_TABLE_2),
  countMulti(COMPILE_TABLE_2),
  COMPILE_TABLE_LONG,
);

const TEST_TABLE: Pinned<ConvertedTable> = ConvertedTable.fromConst(
  TEST_TABLE_CONV,
  countFlags(TEST_TABLE_2),
  countSingle(TEST_TABLE_2),
  countMulti(TEST_TABLE_2),
  TEST_TABLE_LONG,
);

const BASE_RUNTIME_TRANSPILER_TABLE: Pinned<ConvertedTable> = ConvertedTable.fromConst(
  BASE_RUNTIME_TRANSPILER_TABLE_CONV,
  countFlags(BASE_RUNTIME_TRANSPILER_TABLE_2),
  countSingle(BASE_RUNTIME_TRANSPILER_TABLE_2),
  countMulti(BASE_RUNTIME_TRANSPILER_TABLE_2),
  BASE_RUNTIME_TRANSPILER_TABLE_LONG,
);

/**
 * Per-tag pre-converted clap table (rodata, built at compile time via
 * `comptime_table!`). This is what `parse` consumes so the startup path never
 * hits `ConvertedTable.build`'s alloc/sort/lock.
 */
function tagTable(cmd: Tag): Pinned<ConvertedTable> {
  "use inline";
  switch (cmd) {
    case Tag.AutoCommand:
      return AUTO_TABLE;
    case Tag.RunCommand:
    case Tag.RunAsNodeCommand:
      return RUN_TABLE;
    case Tag.BuildCommand:
      return BUILD_TABLE;
    case Tag.CompileCommand:
      return COMPILE_TABLE;
    case Tag.TestCommand:
      return TEST_TABLE;
    case Tag.BunxCommand:
      return RUN_TABLE;
    default:
      return BASE_RUNTIME_TRANSPILER_TABLE;
  }
}

const Bun__Node__ZeroFillBuffers: Lasting<boolean[]> = only<boolean>(false);

const Bun__Node__ProcessNoDeprecation: Lasting<boolean[]> = only<boolean>(false);

const Bun__Node__ProcessThrowDeprecation: Lasting<boolean[]> = only<boolean>(false);

const Bun__Node__ProcessNoWarnings: Lasting<boolean[]> = only<boolean>(false);

const Bun__Node__ProcessTraceWarnings: Lasting<boolean[]> = only<boolean>(false);

const Bun__Node__ProcessTraceDeprecation: Lasting<boolean[]> = only<boolean>(false);

const Bun__Node__ProcessPendingDeprecation: Lasting<boolean[]> = only<boolean>(false);

/** Node parity: `--cpu-prof-name` supports a `${pid}` placeholder. */
function replacePidPlaceholder(name: Bytes): Bytes {
  if (!contains(name, letters("${pid}"))) return name;
  const pid = String(systemProcessNumber() >>> 0);
  const out = pinned(new Buf(name.length + pid.length));
  let i: usize = 0;
  while (i < name.length) {
    if (startsWithText(name.subarray(i), "${pid}")) {
      out.addText(pid);
      i += 6;
    } else {
      out.push(name[i]);
      i++;
    }
  }
  return out.bytes();
}

/**
 * node aliases `-pe` to `--print --eval` as a whole token (node_options.cc):
 * it can't be a short in either runtime, being ambiguous with `-p` carrying
 * the attached value `e`. Bun's `-p` takes the code, so `-pe X` is `-p X`.
 */
export const NODE_SHORT_ALIASES: Lasting<[Bytes, Bytes][]> = [[letters("-pe"), letters("-p")]];

/** `--disallow-code-generation-from-strings[=<value>]`. Raises the process's level; never lowers it. */
function disallowCodeGenerationFromStrings(value: Bytes): void {
  const level = codeGenerationFromStringsFromFlagValue(value);
  if (level !== null) {
    codeGenerationDisallowCodeGenerationFromStrings(level);
    return;
  }
  errGeneric('Invalid value for --disallow-code-generation-from-strings: "{}". Must be "strict", or no value\n', [asUtf8(value)]);
  exit(1);
}

/**
 * The level a compiled executable was built with (`--compile-exec-argv`) is a floor. The parser
 * keeps an option's last value and reads `BUN_OPTIONS` after the embedded flags, so on its own it
 * would let the environment lower it. `embedded` is the embedded flags as the parser is given them.
 */
export function disallowCodeGenerationFromStringsAsCompiled(embedded: Lasting<Bytes[]>): void {
  for (const token of embedded) {
    const rest = stripPrefix(token, "--disallow-code-generation-from-strings");
    if (rest !== null && rest.length === 0) disallowCodeGenerationFromStrings(NOTHING);
    else if (rest !== null && rest.length >= 1 && rest[0] === ch("=")) disallowCodeGenerationFromStrings(rest.subarray(1));
  }
}

/**
 * Parse `argv` into `api::TransformOptions` for the given subcommand.
 *
 * `command::tagParams(cmd)` does a runtime lookup of the per-subcommand
 * param table, and the per-`cmd` blocks below are guarded by
 * `if matches!(cmd, …)`.
 */
export function parse(cmd: Tag, ctx: ContextData): Pinned<TransformOptions> {
  const diag = Diagnostic.default();
  const table = tagTable(cmd);
  const isBuild = cmd === Tag.BuildCommand || cmd === Tag.CompileCommand;
  const mayRefuseOptions2 = cmd === Tag.AutoCommand && mayRefuseOptions();
  const unknownLongFlags = pinned(new Vec<UnknownLongFlag>());
  // Only the paths standing in for `node` get node's aliases.
  const result = caught(
    (): Args =>
      parseWithTable(
        table,
        new ParseOptions(
          diag,
          /* stopAfterPositionalAt */ cmd === Tag.RunCommand ? 2 : cmd === Tag.AutoCommand || cmd === Tag.RunAsNodeCommand ? 1 : 0,
          cmd === Tag.AutoCommand || cmd === Tag.RunAsNodeCommand ? NODE_SHORT_ALIASES : [],
          /* unknownLongFlagsArePositional */ false,
          /* unknownLongFlagsAreErrors */ false,
          IgnoredLongFlags.default(),
          unknownLongFlags,
        ),
      ),
    ThrownClapErrorError,
  );
  if (result instanceof ThrownClapErrorError) {
    const err = result.error;
    // Report useful error and exit
    failureOf(() => diag.report(errorWriter(), err), ThrownClapErrorError);
    if (!isRemoved(Feature.Tools)) tagPrintHelp(cmd, false);
    exit(1);
    unreachable();
  }
  const args = result;
  if (mayRefuseOptions2) rejectUnusableArguments();
  if (args.flag(letters("--help"))) {
    tagPrintHelp(cmd, true);
    flush();
    exit(0);
    unreachable();
  }
  if (unknownLongFlags.length !== 0) rejectUnknownFlags(cmd, unknownLongFlags.all());
  if (cmd === Tag.AutoCommand) {
    if (args.flag(letters("--version"))) {
      printVersionAndExit();
      unreachable();
    }
    if (args.flag(letters("--revision"))) {
      printRevisionAndExit();
      unreachable();
    }
  }
  // ── --cwd ────────────────────────────────────────────────────────────────
  // `api::TransformOptions.absoluteWorkingDir` is `Option<Box<[u8]>>`,
  // so we dupe into a plain `Box<[u8]>`.
  const cwdArg = args.option(letters("--cwd"));
  let cwd: Bytes;
  if (cwdArg !== null) {
    const outbuf = pinned(pathBufferPoolGet());
    try {
      // An absolute --cwd needs no base; a relative one still requires a
      // live cwd (an exe-dir base would silently chdir somewhere else).
      let base: Bytes;
      if (isAbsolute(cwdArg)) {
        base = letters("/");
      } else {
        const originalCwd = viaError(() => getcwd(outbuf.buf));
        ctx.originalCwd = kept(originalCwd);
        base = originalCwd;
      }
      const outZ = pinned(GenericPath.resolve([base, cowDeref_U8s(typedSpelling(base, cwdArg, fromPortableRooted))]));
      const result = failureOf(() => chdir(outZ.asSlice()), ThrownSysErrorError);
      if (result instanceof ThrownSysErrorError) {
        const err = result.error;
        errSys(err, 'Could not change directory to "{}"\n', [asUtf8(cwdArg)]);
        exit(1);
        unreachable();
      }
      // Store the post-chdir physical path (mirrors process.chdir) so
      // process.cwd(), path.resolve, and the resolver agree on one form.
      const phys = pinned(pathBufferPoolGet());
      try {
        const result = caught((): Bytes => getcwd(phys.buf), ThrownErrorError);
        if (!(result instanceof ThrownErrorError)) cwd = kept(result);
        else cwd = kept(outZ.asSlice());
      } finally {
        phys.drop();
      }
    } finally {
      outbuf.drop();
    }
  } else {
    if (cmd === Tag.AutoCommand || cmd === Tag.RunCommand || cmd === Tag.RunAsNodeCommand) {
      // A deleted cwd must not abort the runtime (Node boots and lets
      // `process.cwd()` throw later); fall back to the executable's dir.
      using temp = pinned(pathBufferPoolGet());
      cwd = kept(getcwdOrExeDir(temp.buf));
    } else {
      // Everything else (install/test/build/...) must not silently act on
      // whatever project happens to live above the executable.
      const temp = pinned(pathBufferPoolGet());
      try {
        const originalCwd = viaError(() => getcwd(temp.buf));
        cwd = kept(originalCwd);
      } finally {
        temp.drop();
      }
    }
  }
  // Not gated on .BunxCommand: bunx skips Arguments.parse entirely
  // (uses_global_options=false). bunx picks up no-orphans via the
  // BUN_FEATURE_FLAG_NO_ORPHANS env var in main()→install() instead.
  if (cmd === Tag.RunCommand || cmd === Tag.AutoCommand || cmd === Tag.TestCommand) {
    if (args.flag(letters("--no-orphans"))) enable();
  }
  if (cmd === Tag.RunCommand || cmd === Tag.AutoCommand) {
    ctx.filters.become(sliceToOwned(args.options(letters("--filter"))));
    ctx.workspaces = args.flag(letters("--workspaces"));
    ctx.ifPresent = args.flag(letters("--if-present"));
    ctx.parallel = args.flag(letters("--parallel"));
    ctx.sequential = args.flag(letters("--sequential"));
    ctx.noExitOnError = args.flag(letters("--no-exit-on-error"));
    // Set before bunfig.toml is loaded so that `--silent` hides the warning about an unreadable
    // bunfig.toml. It is set again below so that the flag overrides `run.silent`.
    ctx.debug.silent = args.flag(letters("--silent"));
    const elideLines = args.option(letters("--elide-lines"));
    if (elideLines !== null) {
      if (elideLines.length !== 0) {
        const result = caught((): usize => parseInt(elideLines, 10, usizeTryFromTryFrom, usizeTryFromWide), ThrownParseIntError);
        if (result instanceof ThrownParseIntError) {
          printTintedTo(
            Destination.Stderr,
            c => `${c.r}${c.red}error${c.r}: Invalid --elide-lines: "${asUtf8(elideLines)}". Must be a non-negative integer\n`,
          );
          exit(1);
          unreachable();
        }
        ctx.bundlerOptions.elideLines = result;
      }
    }
  }
  if (cmd === Tag.TestCommand) parseTestCommandOptions(args, ctx);
  ctx.args.absoluteWorkingDir = cwd;
  ctx.positionals.become(sliceToOwned(args.positionals()));
  if (cmd === Tag.TestCommand) {
    const typed = ctx.positionals.length;
    for (const list of args.options(letters("--files-from"))) appendTestFilesFrom(list, ctx.positionals);
    // Beside a path every argument is a path, and one that leads nowhere is passed over: the listed files would run as if the filter were not there.
    const typed2 = subarray(ctx.positionals.room, 0, typed);
    const listed = subarray(ctx.positionals.room, typed, ctx.positionals.length);
    if (listed.length !== 0) {
      let filter: Bytes | null = null;
      for (let i = 1; i < typed2.length; i++) {
        const argument = typed2[i];
        if (!readsAsPathOfTests(argument)) {
          filter = argument;
          break;
        }
      }
      if (filter !== null) {
        const p = filter;
        const p2 = filter;
        printTintedTo(
          Destination.Stderr,
          c =>
            `${c.r}${c.red}error${c.r}: ${c.b}${asUtf8(p)}${c.r} is a filter, and --files-from can't be combined with filters. To pass the file or folder of that name, write ${c.b}./${asUtf8(p2)}${c.r}\n`,
        );
        exit(1);
        unreachable();
      }
    }
  }
  if (LOADS_CONFIG_AT_HAND[cmd]) {
    const loadConfig = loadConfigWithCmdArgs(cmd, args, ctx);
    let e: ThrownBunfigErrorError;
    if (loadConfig instanceof ThrownBunfigErrorError) {
      e = loadConfig;
      throw new ThrownRuntimeErrorError(errorFromBunfigErrorError(e.error));
    } else {
    }
    if (mayRefuseOptions2) {
      const option = args.option(letters("--config"));
      const namedFile = option !== null && option.length !== 0 ? option : null;
      rejectUnusableBunfigSettings(ctx, namedFile);
    }
  }
  // So far these are `[bundle] entryPoints`. An AOT build expands patterns, in which `\` escapes.
  const all: Lasting<Bytes[]> = ctx.args.entryPoints.all();
  for (let i = 0; i < all.length; i++) {
    const rooted = fromPortableRooted(all[i]);
    let path: Bytes;
    if (startsWithText(all[i], "\\") && exists(cowDeref_U8s(rooted))) {
      const buf: Pinned<Buf> = rooted.kind === CowKind.Borrowed ? Buf.of(rooted.value) : rooted.value;
      path = buf.bytes();
    } else {
      const portable = fromPortable(all[i]);
      const buf: Pinned<Buf> = portable.kind === CowKind.Borrowed ? Buf.of(portable.value) : portable.value;
      path = buf.bytes();
    }
    const isPattern =
      isAotRequested(cmd, args) && detectGlobSyntax(all[i]) && holdsFor(pinned(GenericPath.join([path])), self => !existsZ(self.asSlice()));
    if (!isPattern && !startsWithText(all[i], "data:")) all[i] = path;
  }
  const opts = pinned(ctx.args.clone());
  const define = resolveDefines(args.options(letters("--define")));
  if (define !== null) opts.define = define as Pinned<StringMap> | null;
  opts.drop.become(sliceToOwned(args.options(letters("--drop"))));
  opts.featureFlags.become(sliceToOwned(args.options(letters("--feature"))));
  // Node added a `--loader` flag (that's kinda like `--register`). It's
  // completely different from ours.
  const loaderTuple =
    cmd !== Tag.RunAsNodeCommand
      ? ColonListType.resolve(args.options(letters("--loader")), loaderISLOADER, loaderResolveValue)
      : pinned(new ColonListType<SchemaLoader>(new Vec<Bytes>(), new Vec<SchemaLoader>()));
  if (loaderTuple.keys.length !== 0) {
    opts.loaders = new LoaderMap(mappedList<Bytes, Bytes>(loaderTuple.keys.all(), item => kept(item)).moved(), loaderTuple.values.moved());
  }
  const ts = args.option(letters("--tsconfig-override"));
  let bytes: Bytes | null;
  if (ts !== null) {
    const cwd2: Bytes | null = ctx.args.absoluteWorkingDir;
    if (cwd2 === null) unreachable();
    const spelling: Cow<Bytes, Pinned<Buf>> = typedSpelling(cwd2, ts, fromPortable);
    const path = pinned(GenericPath.resolve([cwd2, cowDeref_U8s(spelling)]));
    path.copyTrailingSepFrom(ts);
    bytes = kept(path.asSlice());
  } else {
    bytes = null;
  }
  opts.tsconfigOverride = bytes;
  opts.mainFields.become(sliceToOwned(args.options(letters("--main-fields"))));
  // we never actually supported inject.
  // opts.inject = args.options(b"--inject");
  opts.envFiles.become(sliceToOwned(args.options(letters("--env-file"))));
  opts.extensionOrder.become(sliceToOwned(args.options(letters("--extension-order"))));
  if (args.flag(letters("--no-env-file"))) opts.disableDefaultEnvFiles = true as boolean;
  if (args.flag(letters("--preserve-symlinks"))) opts.preserveSymlinks = true as boolean | null;
  if (args.flag(letters("--preserve-symlinks-main"))) ctx.runtimeOptions.preserveSymlinksMain = true as boolean;
  ctx.passthrough.become(sliceToOwned(args.remaining()));
  switch (cmd) {
    case Tag.AutoCommand:
    case Tag.RunCommand:
    case Tag.BuildCommand:
    case Tag.CompileCommand:
    case Tag.TestCommand: {
      if (args.options(letters("--conditions")).length !== 0) opts.conditions.become(sliceToOwned(args.options(letters("--conditions"))));
      // `bun run --aot` runs the files that `bun build --compile --aot` compiles.
      const runsProgram = !(cmd === Tag.BuildCommand || cmd === Tag.CompileCommand);
      if (runsProgram && checksBeforeEachRun(cmd, args)) opts.conditions.push(letters("aot"));
      break;
    }
    default:
  }
  setCaStoreFromFlags((flag: Bytes): boolean => args.flag(flag));
  // runtime commands
  if (cmd === Tag.AutoCommand || cmd === Tag.RunCommand || cmd === Tag.TestCommand || cmd === Tag.RunAsNodeCommand) {
    const preloads = args.options(letters("--preload"));
    const preloads2 = args.options(letters("--require"));
    const preloads3 = args.options(letters("--import"));
    const preload = BUN_INSPECT_PRELOAD.get();
    if (mayRefuseOptions2 && preload !== null) rejectUnusableInspectPreload();
    const totalPreloads = ctx.preloads.length + preloads.length + preloads2.length + preloads3.length + (preload !== null ? 1 : 0);
    if (totalPreloads > 0) {
      const totalPreloadsRoomy = pinned(roomy<Bytes>(totalPreloads));
      if (ctx.preloads.length !== 0) {
        totalPreloadsRoomy.add(ctx.preloads.all());
        ctx.preloads.length = 0;
      }
      for (const p of preloads) totalPreloadsRoomy.push(kept(p));
      for (const p of preloads2) totalPreloadsRoomy.push(kept(p));
      for (const p of preloads3) totalPreloadsRoomy.push(kept(p));
      if (preload !== null) totalPreloadsRoomy.push(kept(preload));
      ctx.preloads.become(totalPreloadsRoomy);
    }
    if (args.flag(letters("--hot"))) {
      ctx.debug.hotReload = HotReload.Hot as HotReload;
    } else if (args.flag(letters("--watch"))) {
      ctx.debug.hotReload = HotReload.Watch as HotReload;
      // Windows applies this to the watcher child process.
      // The parent process is unable to re-launch itself
      setAutoReloadOnCrash(true);
    }
    ctx.debug.noClearScreen = args.flag(letters("--no-clear-screen"));
    ctx.debug.watchFlag = args.flag(letters("--watch"));
    const option = args.option(letters("--watch-kill-signal"));
    ctx.debug.watchKillSignalArg = option !== null ? kept(option) : null;
    const origin = args.option(letters("--origin"));
    if (origin !== null) opts.origin = kept(origin);
    if (args.flag(letters("--redis-preconnect"))) {
    }
    if (args.flag(letters("--sql-preconnect"))) {
    }
    // used for disabling process.dlopen and bun:ffi cc(), and
    // for disabling export condition "node-addons"
    if (args.flag(letters("--no-addons"))) opts.allowAddons = false as boolean | null;
    if (args.flag(letters("--no-ffi-cc"))) opts.allowFfiCc = false as boolean | null;
    const value = args.option(letters("--disallow-code-generation-from-strings"));
    if (value !== null) disallowCodeGenerationFromStrings(value);
    const unhandledRejections = args.option(letters("--unhandled-rejections"));
    if (unhandledRejections !== null) {
      const v = unhandledrejectionsmapGet(unhandledRejections);
      if (v === null) {
        errGeneric(
          'Invalid value for --unhandled-rejections: "{}". Must be one of "strict", "throw", "warn", "none", "warn-with-error-code"\n',
          [asUtf8(unhandledRejections)],
        );
        exit(1);
        unreachable();
      }
    }
    const portStr = args.option(letters("--port"));
    if (portStr !== null) {
      if ((cmd as Tag) === Tag.RunAsNodeCommand) {
        // TODO: prevent `node --port <script>` from working
        ctx.runtimeOptions.eval_.script = portStr;
        ctx.runtimeOptions.eval_.evalAndPrint = true as boolean;
      } else {
        const result = caught((): u16 => parseInt(portStr, 10, u16TryFromTryFrom, u16TryFromWide), ThrownParseIntError);
        if (result instanceof ThrownParseIntError) {
          errFmt(
            outOfRange(
              portStr,
              new OutOfRangeOptions(/* min */ 0n, /* max */ 0xffffn, /* fieldName */ letters("--port"), /* msg */ NOTHING),
            ),
          );
          printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} To evaluate TypeScript here, use 'bun --print'\n`);
          exit(1);
          unreachable();
        }
        opts.port = result;
      }
    }
    const sizeStr = args.option(letters("--max-http-header-size"));
    if (sizeStr !== null) {
      const result = caught((): usize => parseInt(sizeStr, 10, usizeTryFromTryFrom, usizeTryFromWide), ThrownParseIntError);
      if (result instanceof ThrownParseIntError) {
        errGeneric('Invalid value for --max-http-header-size: "{}". Must be a positive integer\n', [asUtf8(sizeStr)]);
        exit(1);
        unreachable();
      }
      const size: usize = result;
      setMaxHttpHeaderSize(size === 0 ? 0x40000000 : size);
    }
    if (args.flag(letters("--insecure-http-parser"))) setInsecureHttpParser(true);
    const userAgent = args.option(letters("--user-agent"));
    if (userAgent !== null) {
      if (breaksHeaderLine(userAgent)) {
        errGeneric("Invalid value for --user-agent: must not contain a newline or NUL byte");
        exit(1);
      }
      // argv slices returned by `clap::Args.option` borrow
      // process-lifetime `argv` storage.
      let isSet = false;
      const turn = beginOnce(addressOfElement(OVERRIDDEN_DEFAULT_USER_AGENT, 0));
      try {
        if (OVERRIDDEN_DEFAULT_USER_AGENT[0] === null) {
          OVERRIDDEN_DEFAULT_USER_AGENT[0] = userAgent as Bytes | null;
          isSet = true;
        }
      } finally {
        endOnce(turn);
      }
    }
    // Without a flag, `install.prefer` from bunfig.toml is kept.
    if (args.flag(letters("--prefer-offline"))) ctx.debug.offlineModeSetting = OfflineMode.Offline as OfflineMode | null;
    else if (args.flag(letters("--prefer-latest"))) ctx.debug.offlineModeSetting = OfflineMode.Latest;
    if (args.flag(letters("--no-install"))) {
      ctx.debug.globalCache = GlobalCache.disable;
    } else if (args.flag(letters("-i")) && (cmd as Tag) !== Tag.RunAsNodeCommand) {
      // Under node emulation `-i` is node's --interactive alias, not
      // --install=fallback (auto-install is meaningless there).
      ctx.debug.globalCache = GlobalCache.fallback;
    } else {
      const enumValue = args.option(letters("--install"));
      if (enumValue !== null) {
        // -i=auto --install=force, --install=disable
        const result = mapGet(true, enumValue);
        if (result !== null) {
          ctx.debug.globalCache = result;
        } else if (enumValue.length === 0) {
          // -i, --install
          ctx.debug.globalCache = GlobalCache.force;
        } else {
          errGeneric('Invalid value for --install: "{}". Must be either "auto", "fallback", "force", or "disable"\n', [asUtf8(enumValue)]);
          exit(1);
        }
      }
    }
    const script = args.option(letters("--print"));
    if (script !== null) {
      ctx.runtimeOptions.eval_.script = script;
      ctx.runtimeOptions.eval_.evalAndPrint = true;
    } else {
      const script = args.option(letters("--eval"));
      if (script !== null) ctx.runtimeOptions.eval_.script = script;
    }
    ctx.runtimeOptions.ifPresent = args.flag(letters("--if-present"));
    ctx.runtimeOptions.smol = args.flag(letters("--smol"));
    // To `node`, `--check` means something else.
    ctx.runtimeOptions.check_ = args.flag(letters("--check")) && (cmd as Tag) !== Tag.RunAsNodeCommand;
    // Decided here: on Windows the process that starts it again is set up right after this.
    if (ctx.runtimeOptions.check_ || checksBeforeEachRun(cmd, args)) watchInsteadOfHotForCheck(ctx);
    const restarts = ctx.debug.hotReload === HotReload.Watch;
    applyWatchModeFlags(ctx, restarts);
    // node's `-i` is an alias for --interactive; elsewhere `-i` is --install=fallback.
    ctx.runtimeOptions.interactive =
      args.flag(letters("--interactive")) || ((cmd as Tag) === Tag.RunAsNodeCommand && args.flag(letters("-i")));
    ctx.runtimeOptions.preconnect.become(vecOf(args.options(letters("--fetch-preconnect")).slice()));
    ctx.runtimeOptions.experimentalHttp2Fetch = args.flag(letters("--experimental-http2-fetch"));
    ctx.runtimeOptions.experimentalHttp3Fetch = args.flag(letters("--experimental-http3-fetch"));
    args.flag(letters("--expose-gc"));
    // Same gate the env var `BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING`
    // sets (VirtualMachine::configure_from_env): allows resolving
    // `bun:internal-for-testing` / `internal/test/binding` in release
    // builds. Debug builds always allow them.
    if (args.flag(letters("--expose-internals"))) setExposeInternalsEnabled(true);
    const depthStr = args.option(letters("--console-depth"));
    if (depthStr !== null) {
      const result = caught((): u16 => parseInt(depthStr, 10, u16TryFromTryFrom, u16TryFromWide), ThrownParseIntError);
      if (result instanceof ThrownParseIntError) {
        errGeneric('Invalid value for --console-depth: "{}". Must be a positive integer\n', [asUtf8(depthStr)]);
        exit(1);
      }
      const depth: u16 = result;
      // Treat depth=0 as maxInt(u16) for infinite depth
      ctx.runtimeOptions.consoleDepth = depth === 0 ? 0xffff : depth;
    }
    const order = args.option(letters("--dns-result-order"));
    if (order !== null) {
      ctx.runtimeOptions.dnsResultOrder = kept(order);
      // `runCommand` rejects an invalid value.
      const order2 = orderFromString_596(order);
      if (order2 !== null) orderSetForConnect(order2);
    }
    const hasCronTitle = args.option(letters("--cron-title"));
    const hasCronPeriod = args.option(letters("--cron-period"));
    if (hasCronTitle !== null) ctx.runtimeOptions.cronTitle = kept(hasCronTitle);
    if (hasCronPeriod !== null) ctx.runtimeOptions.cronPeriod = kept(hasCronPeriod);
    if ((hasCronTitle !== null) !== (hasCronPeriod !== null)) {
      errGeneric("--cron-title and --cron-period must be provided together");
      exit(1);
    }
    if (hasCronTitle !== null && (ctx.runtimeOptions.cronTitle.length === 0 || ctx.runtimeOptions.cronPeriod.length === 0)) {
      errGeneric("--cron-title and --cron-period must not be empty");
      exit(1);
    }
    const inspectFlag = args.option(letters("--inspect"));
    if (inspectFlag !== null) {
      ctx.runtimeOptions.debugger_ = inspectFlag.length === 0 ? { kind: DebuggerKind.Enable } : { kind: DebuggerKind.Enable };
    } else {
      const inspectFlag = args.option(letters("--inspect-wait"));
      if (inspectFlag !== null) {
        ctx.runtimeOptions.debugger_ = inspectFlag.length === 0 ? { kind: DebuggerKind.Enable } : { kind: DebuggerKind.Enable };
      } else {
        const inspectFlag = args.option(letters("--inspect-brk"));
        if (inspectFlag !== null) {
          ctx.runtimeOptions.debugger_ = inspectFlag.length === 0 ? { kind: DebuggerKind.Enable } : { kind: DebuggerKind.Enable };
        }
      }
    }
    const cpuProfFlag = args.flag(letters("--cpu-prof"));
    const cpuProfMdFlag = args.flag(letters("--cpu-prof-md"));
    // --cpu-prof-md alone enables profiling with markdown format
    // --cpu-prof alone enables profiling with JSON format
    // Both flags together enable profiling with both formats
    if (cpuProfFlag || cpuProfMdFlag) {
      ctx.runtimeOptions.cpuProf.enabled = true;
      const name = args.option(letters("--cpu-prof-name"));
      if (name !== null) replacePidPlaceholder(name);
      const dir = args.option(letters("--cpu-prof-dir"));
      if (dir !== null) ctx.runtimeOptions.cpuProf.dir = dir;
      // md_format is true if --cpu-prof-md is passed (regardless of --cpu-prof)
      ctx.runtimeOptions.cpuProf.mdFormat = cpuProfMdFlag;
      // json_format is true if --cpu-prof is passed (regardless of --cpu-prof-md)
      ctx.runtimeOptions.cpuProf.jsonFormat = cpuProfFlag;
      const intervalStr = args.option(letters("--cpu-prof-interval"));
      if (intervalStr !== null) {
        let result: u32;
        try {
          result = parseInt(intervalStr, 10, u32TryFromTryFrom, u32TryFromWide);
        } catch (e) {
          if (!(e instanceof ThrownParseIntError)) throw e;
          result = 1000;
        }
        ctx.runtimeOptions.cpuProf.interval = result;
      }
    } else {
      // Node parity: profiler-scoped options without a profiler flag are a
      // usage error printed as "<argv0>: <flag> must be used with --cpu-prof"
      // and exit code 9. The default interval value is a noop, like node.
      let badFlags: [string | null, string | null, string | null] = [null, null, null] as [string | null, string | null, string | null];
      if (args.option(letters("--cpu-prof-name")) !== null) badFlags = ["--cpu-prof-name", badFlags[1], badFlags[2]];
      if (args.option(letters("--cpu-prof-dir")) !== null) badFlags = [badFlags[0], "--cpu-prof-dir", badFlags[2]];
      const intervalStr = args.option(letters("--cpu-prof-interval"));
      if (intervalStr !== null) {
        let result: u32;
        try {
          result = parseInt(intervalStr, 10, u32TryFromTryFrom, u32TryFromWide);
        } catch (e) {
          if (!(e instanceof ThrownParseIntError)) throw e;
          result = 0;
        }
        if (result !== 1000) badFlags = [badFlags[0], badFlags[1], "--cpu-prof-interval"];
      }
      const all: Lasting<(string | null)[]> = [badFlags[0], badFlags[1], badFlags[2]];
      if (all.some(x => x !== null)) {
        const argv2 = argvGet(argv(), 0) ?? zStrFromSliceWithNul(letters("bun\u0000"));
        const all2: Lasting<(string | null)[]> = [badFlags[0], badFlags[1], badFlags[2]];
        for (const flag of all2) {
          if (flag === null) continue;
          printTo(Destination.Stderr, `${asUtf8(argv2)}: ${flag} must be used with --cpu-prof\n`);
        }
        flush();
        exit(9);
      }
    }
    const heapProfV = args.flag(letters("--heap-prof"));
    const heapProfMd = args.flag(letters("--heap-prof-md"));
    if (heapProfV && heapProfMd) {
      printTintedTo(
        Destination.Stderr,
        c => `${c.yellow}warn${c.r}${c.d}:${c.r} Both --heap-prof and --heap-prof-md specified; using --heap-prof-md (markdown format)\n`,
      );
      flush();
      // Both flags specified - warn and use markdown format
      ctx.runtimeOptions.heapProf.enabled = true;
      ctx.runtimeOptions.heapProf.textFormat = true;
      const name = args.option(letters("--heap-prof-name"));
      const dir = args.option(letters("--heap-prof-dir"));
      if (dir !== null) ctx.runtimeOptions.heapProf.dir = dir;
    } else if (heapProfV || heapProfMd) {
      // --heap-prof-interval is accepted for node CLI parity but unused:
      // JSC has no allocation-site sampler to configure.
      ctx.runtimeOptions.heapProf.enabled = true;
      ctx.runtimeOptions.heapProf.textFormat = heapProfMd;
      const name = args.option(letters("--heap-prof-name"));
      const dir = args.option(letters("--heap-prof-dir"));
      if (dir !== null) ctx.runtimeOptions.heapProf.dir = dir;
    } else {
      // Node parity: heap-profiler-scoped options without a profiler flag
      // exit 9, like the --cpu-prof block above. The default interval
      // value (512 KiB) is a noop, like node.
      let badFlags: [string | null, string | null, string | null] = [null, null, null] as [string | null, string | null, string | null];
      if (args.option(letters("--heap-prof-name")) !== null) badFlags = ["--heap-prof-name", badFlags[1], badFlags[2]];
      if (args.option(letters("--heap-prof-dir")) !== null) badFlags = [badFlags[0], "--heap-prof-dir", badFlags[2]];
      const intervalStr = args.option(letters("--heap-prof-interval"));
      if (intervalStr !== null) {
        let result: u32;
        try {
          result = parseInt(intervalStr, 10, u32TryFromTryFrom, u32TryFromWide);
        } catch (e) {
          if (!(e instanceof ThrownParseIntError)) throw e;
          result = 0;
        }
        if (result !== 0x80000) badFlags = [badFlags[0], badFlags[1], "--heap-prof-interval"];
      }
      const all: Lasting<(string | null)[]> = [badFlags[0], badFlags[1], badFlags[2]];
      if (all.some(x => x !== null)) {
        const argv2 = argvGet(argv(), 0) ?? zStrFromSliceWithNul(letters("bun\u0000"));
        const all2: Lasting<(string | null)[]> = [badFlags[0], badFlags[1], badFlags[2]];
        for (const flag of all2) {
          if (flag === null) continue;
          printTo(Destination.Stderr, `${asUtf8(argv2)}: ${flag} must be used with --heap-prof\n`);
        }
        flush();
        exit(9);
      }
    }
    if (args.flag(letters("--experimental-stream-iter"))) setStreamIterEnabled(true);
    if (args.flag(letters("--no-deprecation"))) Bun__Node__ProcessNoDeprecation[0] = true;
    if (args.flag(letters("--throw-deprecation"))) Bun__Node__ProcessThrowDeprecation[0] = true;
    if (args.flag(letters("--no-warnings"))) Bun__Node__ProcessNoWarnings[0] = true;
    if (args.flag(letters("--trace-warnings"))) Bun__Node__ProcessTraceWarnings[0] = true;
    if (args.flag(letters("--trace-deprecation"))) Bun__Node__ProcessTraceDeprecation[0] = true;
    if (args.flag(letters("--pending-deprecation")) || isSomeAnd(NODE_PENDING_DEPRECATION.get(), bytes => isText(bytes, "1")))
      Bun__Node__ProcessPendingDeprecation[0] = true;
    const path = args.option(letters("--redirect-warnings"));
    if (path !== null) {
      const given = kept(path);
      let isSet = false;
      const turn = beginOnce(addressOfElement(Bun__Node__RedirectWarnings, 0));
      try {
        if (Bun__Node__RedirectWarnings[0] === null) {
          Bun__Node__RedirectWarnings[0] = given;
          isSet = true;
        }
      } finally {
        endOnce(turn);
      }
    }
    const disabled = args.options(letters("--disable-warning"));
    if (disabled.length !== 0) {
      const list = mappedList<Bytes, Bytes>(disabled, item => kept(item));
      let isSet = false;
      const turn = beginOnce(addressOfElement(Bun__Node__DisabledWarnings, 0));
      try {
        if (Bun__Node__DisabledWarnings[0] === null) {
          Bun__Node__DisabledWarnings[0] = list;
          isSet = true;
        }
      } finally {
        endOnce(turn);
      }
    }
    const title = args.option(letters("--title"));
    if (title !== null) {
      // Static is `Mutex<Option<Box<[u8]>>>` so `process.title = "..."`
      // can drop the previous value; box the argv-borrowed slice up
      // front.
      const next = kept(title);
      using made = Bun__Node__ProcessTitle.lock();
      made.unsynchronizedValue = next;
    }
    if (args.flag(letters("--zero-fill-buffers"))) Bun__Node__ZeroFillBuffers[0] = true;
    if (args.flag(letters("--tls-min-v1.3")) && args.flag(letters("--tls-max-v1.2"))) {
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.r}${c.red}error${c.r}: --tls-min-v1.3 sets default TLS minimum to TLSv1.3 and is not compatible with --tls-max-v1.2, which sets default TLS maximum to TLSv1.2; use one or the other, not both\n`,
      );
      exit(1);
    }
    parseRuntimeFlags(cmd, args, ctx);
  }
  const port = opts.port;
  const x = opts.origin === null;
  if (port !== null && x) {
    const v = pinned(new Buf());
    v.addText("http://localhost:");
    v.addDigits(port);
    v.push(47);
    opts.origin = v.bytes();
  }
  const outputDir: Bytes | null = null as Bytes | null;
  const outputFile: Bytes | null = null as Bytes | null;
  ctx.bundlerOptions.ignoreDceAnnotations = args.flag(letters("--ignore-dce-annotations"));
  if (isBuild) parseBuildCommandOptions(cmd, args, unknownLongFlags.all(), opts, ctx, diag);
  if (opts.entryPoints.length === 0) {
    let entryPoints = ctx.positionals.all();
    if (cmd === Tag.BuildCommand || cmd === Tag.CompileCommand) {
      if (
        entryPoints.length !== 0 &&
        (isText(entryPoints[0], "build") || isText(entryPoints[0], "bun") || isText(entryPoints[0], "compile"))
      ) {
        let outEntry = subarray(entryPoints, 1);
        for (let i = 0; i < entryPoints.length; i++) {
          const entry = entryPoints[i];
          if (entry.length !== 0) {
            outEntry = subarray(outEntry, i);
            break;
          }
        }
        entryPoints = outEntry;
      }
    } else if (cmd === Tag.RunCommand) {
      if (entryPoints.length !== 0 && (isText(entryPoints[0], "run") || isText(entryPoints[0], "r")))
        entryPoints = subarray(entryPoints, 1);
    }
    opts.entryPoints.become(vecOf(entryPoints.map(x => kept(x))));
  }
  const jsxFactory = args.option(letters("--jsx-factory"));
  const jsxFragment = args.option(letters("--jsx-fragment"));
  const jsxImportSource = args.option(letters("--jsx-import-source"));
  const jsxRuntime = args.option(letters("--jsx-runtime"));
  const jsxSideEffects = args.flag(letters("--jsx-side-effects"));
  if (cmd === Tag.AutoCommand || cmd === Tag.RunCommand) {
    // "run.silent" in bunfig.toml
    if (args.flag(letters("--silent"))) ctx.debug.silent = true;
    const elideLines = args.option(letters("--elide-lines"));
    if (elideLines !== null) {
      if (elideLines.length !== 0) {
        const result = caught((): usize => parseInt(elideLines, 10, usizeTryFromTryFrom, usizeTryFromWide), ThrownParseIntError);
        if (result instanceof ThrownParseIntError) {
          printTintedTo(
            Destination.Stderr,
            c => `${c.r}${c.red}error${c.r}: Invalid --elide-lines: "${asUtf8(elideLines)}". Must be a non-negative integer\n`,
          );
          exit(1);
        }
        ctx.bundlerOptions.elideLines = result as usize | null;
      }
    }
  }
  if (cmd === Tag.RunCommand || cmd === Tag.AutoCommand || cmd === Tag.BunxCommand) {
    // "run.bun" in bunfig.toml
    if (args.flag(letters("--bun"))) ctx.debug.runInBun = true;
  }
  if (jsxFactory !== null || jsxFragment !== null || jsxImportSource !== null || jsxRuntime !== null) {
    if (opts.jsx === null) {
      const factory = kept(jsxFactory ?? NOTHING);
      const fragment = kept(jsxFragment ?? NOTHING);
      const importSource = kept(jsxImportSource ?? NOTHING);
      const runtime = jsxRuntime !== null ? resolveJsxRuntime(jsxRuntime) : JsxRuntime.Automatic;
      opts.jsx = new Jsx(factory, runtime, fragment, /* development */ false, importSource, jsxSideEffects);
    } else {
      const prev = opts.jsx;
      opts.jsx = null as Pinned<Jsx> | null;
      const factory = jsxFactory !== null ? kept(jsxFactory) : prev.factory;
      const fragment = jsxFragment !== null ? kept(jsxFragment) : prev.fragment;
      const importSource = jsxImportSource !== null ? kept(jsxImportSource) : prev.importSource;
      const runtime = jsxRuntime !== null ? resolveJsxRuntime(jsxRuntime) : prev.runtime;
      opts.jsx = new Jsx(factory, runtime, fragment, /* development */ false, importSource, jsxSideEffects);
    }
  }
  if (isBuild) {
    if ((cmd as Tag) === Tag.BuildCommand && opts.entryPoints.length === 0 && !ctx.bundlerOptions.bake && !ctx.bundlerOptions.library) {
      const p = package_json_version_with_sha;
      printTintedTo(Destination.Stdout, c => `${c.r}${c.b}bun build ${c.r}${c.d}v${p}${c.r}\n`);
      printTintedTo(Destination.Stdout, c => `${c.r}${c.red}error: Missing entrypoints. What would you like to bundle?${c.r}\n\n`);
      flush();
      printTintedTo(
        Destination.Stdout,
        c => `Usage:\n  ${c.d}$${c.r} ${c.b}${c.green}bun build${c.r} <entrypoint> [...<entrypoints>] ${c.cyan}[...flags]${c.r}  \n`,
      );
      printTintedTo(Destination.Stdout, c => `\nTo see full documentation:\n  ${c.d}$${c.r} ${c.b}${c.green}bun build${c.r} --help\n`);
      flush();
      exit(1);
    }
    if (args.flag(letters("--production"))) {
      const anyHtml = opts.entryPoints.all().some(x => hasSuffixComptime(x, letters(".html")));
      if (anyHtml) ctx.bundlerOptions.cssChunking = true;
      ctx.bundlerOptions.production = true;
    }
  }
  const logLevel = opts.logLevel;
  if (logLevel !== null) {
    DEFAULT_LOG_LEVEL.value = PARSE_TABLE[logLevel];
    ctx.log!.level = DEFAULT_LOG_LEVEL.value;
  }
  if (args.flag(letters("--no-macros"))) ctx.debug.macros = { kind: MacroOptionsKind.Disable } as MacroOptions;
  opts.outputDir = outputDir !== null ? kept(outputDir) : null;
  if (cmd === Tag.RunCommand || cmd === Tag.AutoCommand) {
    const shell = args.option(letters("--shell"));
    if (shell !== null) {
      if (isText(shell, "bun")) {
        ctx.debug.useSystemShell = false;
      } else if (isText(shell, "system")) {
        ctx.debug.useSystemShell = true;
      } else {
        errGeneric("Expected --shell to be one of 'bun' or 'system'. Received: \"{}\"", [asUtf8(shell)]);
        exit(1);
      }
    }
  }
  // argv slices are process-lifetime.
  if (SHOW_CRASH_TRACE) setResolveBreakpoints(vecOf(args.options(letters("--breakpoint-resolve")).slice()));
  return opts;
}

/**
 * Cold path: `bun test` option-group parsing — timeout / coverage / reporter /
 * shard / parallel / seed / etc. Split out of `parse` so the `bun run <script>`
 * and bare-`bun <file>` hot path (`USES_GLOBAL_OPTIONS` ⇒ `parse` runs on every
 * invocation) doesn't carry the test-runner flag handling in its instruction pages.
 */
function parseTestCommandOptions(args: Args, ctx: ContextData): void {
  "use cold";
  const timeoutMs = args.option(letters("--timeout"));
  if (timeoutMs !== null) {
    if (timeoutMs.length !== 0) {
      const result = caught((): u32 => parseInt(timeoutMs, 10, u32TryFromTryFrom, u32TryFromWide), ThrownParseIntError);
      if (result instanceof ThrownParseIntError) {
        printTintedTo(
          Destination.Stderr,
          c => `${c.r}${c.red}error${c.r}: Invalid --timeout: "${asUtf8(timeoutMs)}". Must be a non-negative integer (milliseconds)\n`,
        );
        flush();
        exit(1);
      }
      ctx.testOptions.defaultTimeoutMs = result;
    }
  }
  const maxConcurrency = args.option(letters("--max-concurrency"));
  if (maxConcurrency !== null) {
    if (maxConcurrency.length !== 0) {
      const result = caught((): u32 => parseInt(maxConcurrency, 10, u32TryFromTryFrom, u32TryFromWide), ThrownParseIntError);
      if (result instanceof ThrownParseIntError) {
        printTintedTo(
          Destination.Stderr,
          c => `${c.r}${c.red}error${c.r}: Invalid --max-concurrency: "${asUtf8(maxConcurrency)}". Must be a non-negative integer\n`,
        );
        exit(1);
      }
      ctx.testOptions.maxConcurrency = result;
    }
  }
  if (!ctx.testOptions.coverage.enabled) ctx.testOptions.coverage.enabled = args.flag(letters("--coverage"));
  if (args.options(letters("--coverage-reporter")).length !== 0) {
    ctx.testOptions.coverage.enabled = true;
    ctx.testOptions.coverage.reporters = new Reporters(false, false);
    for (const reporter of args.options(letters("--coverage-reporter"))) {
      if (isText(reporter, "text")) {
        ctx.testOptions.coverage.reporters = ctx.testOptions.coverage.reporters.withText(true);
      } else if (isText(reporter, "lcov")) {
        ctx.testOptions.coverage.reporters = ctx.testOptions.coverage.reporters.withLcov(true);
      } else {
        printTintedTo(
          Destination.Stderr,
          c =>
            `${c.r}${c.red}error${c.r}: invalid coverage reporter '${asUtf8(reporter)}'. Available options: 'text' (console output), 'lcov' (code coverage file)\n`,
        );
        exit(1);
      }
    }
  }
  const reporterOutfile = args.option(letters("--reporter-outfile"));
  if (reporterOutfile !== null) ctx.testOptions.reporterOutfile = kept(reporterOutfile);
  const name = args.option(letters("--reporter-junit-suites"));
  if (name !== null) {
    const suites = junitSuitesFromName(name);
    if (suites === null) {
      printTintedTo(
        Destination.Stderr,
        c => `${c.r}${c.red}error${c.r}: --reporter-junit-suites expects 'nested' or 'flat', received "${asUtf8(name)}"\n`,
      );
      exit(1);
    }
    ctx.testOptions.reporters.junitSuites = suites as JunitSuites | null;
  }
  const reporter = args.option(letters("--reporter"));
  if (reporter !== null) {
    if (isText(reporter, "junit")) {
      // A `--parallel` worker only collects for the coordinator's file.
      if (ctx.testOptions.reporterOutfile === null && !args.flag(letters("--test-worker"))) {
        errGeneric("--reporter=junit requires --reporter-outfile [file] to specify where to save the XML report");
        crash();
      }
      ctx.testOptions.reporters.junit = true;
    } else if (isText(reporter, "dots") || isText(reporter, "dot")) {
      ctx.testOptions.reporters.dots = true;
    } else {
      errGeneric("unsupported reporter format '{}'. Available options: 'junit' (for XML test results), 'dots'", [asUtf8(reporter)]);
      crash();
    }
  }
  // Handle --dots flag as shorthand for --reporter=dots
  if (args.flag(letters("--dots"))) ctx.testOptions.reporters.dots = true;
  // Handle --only-failures flag
  if (args.flag(letters("--only-failures"))) ctx.testOptions.reporters.onlyFailures = true;
  const dir = args.option(letters("--coverage-dir"));
  if (dir !== null) {
    const spelling = convertedSpelling(dir, fromPortable);
    const buf: Pinned<Buf> = spelling.kind === CowKind.Borrowed ? Buf.of(spelling.value) : spelling.value;
    ctx.testOptions.coverage.reportsDirectory = buf.bytes();
  }
  if (args.options(letters("--path-ignore-patterns")).length !== 0) {
    ctx.testOptions.pathIgnorePatterns.become(sliceToOwned(args.options(letters("--path-ignore-patterns"))));
    ctx.testOptions.pathIgnorePatternsFromCli = true;
  }
  const bail = args.option(letters("--bail"));
  if (bail !== null) {
    if (bail.length !== 0) {
      const result = caught((): u32 => parseInt(bail, 10, u32TryFromTryFrom, u32TryFromWide), ThrownParseIntError);
      if (result instanceof ThrownParseIntError) {
        const e = result.error;
        printTintedTo(
          Destination.Stderr,
          c => `${c.r}${c.red}error${c.r}: --bail expects a number: ${formatted(f => parseIntErrorFmt(e, f))}\n`,
        );
        flush();
        exit(1);
      }
      ctx.testOptions.bail = result;
      if (ctx.testOptions.bail === 0) {
        printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}: --bail expects a number greater than 0\n`);
        flush();
        exit(1);
      }
    } else {
      ctx.testOptions.bail = 1;
    }
  }
  const repeatCount = args.option(letters("--rerun-each"));
  if (repeatCount !== null) {
    if (repeatCount.length !== 0) {
      const result = caught((): u32 => parseInt(repeatCount, 10, u32TryFromTryFrom, u32TryFromWide), ThrownParseIntError);
      if (result instanceof ThrownParseIntError) {
        const e = result.error;
        printTintedTo(
          Destination.Stderr,
          c => `${c.r}${c.red}error${c.r}: --rerun-each expects a number: ${formatted(f => parseIntErrorFmt(e, f))}\n`,
        );
        exit(1);
      }
      ctx.testOptions.repeatCount = result;
    }
  }
  const retryCount = args.option(letters("--retry"));
  if (retryCount !== null) {
    if (retryCount.length !== 0) {
      const result = caught((): u32 => parseInt(retryCount, 10, u32TryFromTryFrom, u32TryFromWide), ThrownParseIntError);
      if (result instanceof ThrownParseIntError) {
        const e = result.error;
        printTintedTo(
          Destination.Stderr,
          c => `${c.r}${c.red}error${c.r}: --retry expects a number: ${formatted(f => parseIntErrorFmt(e, f))}\n`,
        );
        exit(1);
      }
      ctx.testOptions.retry = result;
    }
  }
  if (ctx.testOptions.retry !== 0 && ctx.testOptions.repeatCount !== 0) {
    printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}: --retry cannot be used with --rerun-each\n`);
    exit(1);
  }
  const namePattern = args.option(letters("--test-name-pattern"));
  if (namePattern !== null) {
    ctx.testOptions.testFilterPattern = kept(namePattern);
    const regex = regularExpressionInit(stringViewFromBytes(namePattern), Flags.None);
    if (regex === null) {
      const p = new QuotedFormatter(namePattern);
      printTintedTo(
        Destination.Stderr,
        c => `${c.r}${c.red}error${c.r}: --test-name-pattern expects a valid regular expression but received ${displayed(p)}\n`,
      );
      exit(1);
    }
    ctx.testOptions.testFilterRegex = ownedRegularExpressionLeak(regex);
  }
  const since = args.option(letters("--changed"));
  if (since !== null) ctx.testOptions.changed = kept(since);
  const shard = args.option(letters("--shard"));
  if (shard !== null) {
    const sep = immutableIndexOfChar(shard, ch("/"));
    if (sep === null) {
      printTintedTo(
        Destination.Stderr,
        c => `${c.r}${c.red}error${c.r}: --shard expects ${c.d}'${c.r}index/count${c.d}'${c.r}, e.g. --shard=1/3\n`,
      );
      exit(1);
    }
    const indexStr = shard.subarray(0, sep);
    const countStr: Bytes = shard.subarray(sep + 1);
    const result = caught((): u32 => parseInt(indexStr, 10, u32TryFromTryFrom, u32TryFromWide), ThrownParseIntError);
    if (result instanceof ThrownParseIntError) {
      const p = indexStr;
      printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}: --shard index must be a positive integer, got "${asUtf8(p)}"\n`);
      exit(1);
    }
    const v = result;
    const index: u32 = v;
    const result2 = caught((): u32 => parseInt(countStr, 10, u32TryFromTryFrom, u32TryFromWide), ThrownParseIntError);
    if (result2 instanceof ThrownParseIntError) {
      printTintedTo(
        Destination.Stderr,
        c => `${c.r}${c.red}error${c.r}: --shard count must be a positive integer, got "${asUtf8(countStr)}"\n`,
      );
      exit(1);
    }
    const count: u32 = result2;
    if (count === 0) {
      printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}: --shard count must be greater than 0\n`);
      exit(1);
    }
    if (index === 0 || index > count) {
      printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}: --shard index must be between 1 and ${count}, got ${index}\n`);
      exit(1);
    }
    ctx.testOptions.shard = new Shard(index, count);
  }
  for (const path of args.options(letters("--timings"))) {
    if (path.length === 0) {
      printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}: --timings expects a file path\n`);
      exit(1);
    }
    if (!ctx.testOptions.timingsFiles.all().some(x => isSame(x, path))) ctx.testOptions.timingsFiles.push(kept(path));
  }
  ctx.testOptions.updateTimings = args.flag(letters("--update-timings"));
  if (ctx.testOptions.updateTimings && ctx.testOptions.timingsFiles.length === 0) {
    printTintedTo(
      Destination.Stderr,
      c => `${c.r}${c.red}error${c.r}: --update-timings requires --timings, e.g. --timings=.bun-test-timings.json --update-timings\n`,
    );
    exit(1);
  }
  const argsName = args.option(letters("--environment"));
  if (argsName !== null) {
    const environment = testEnvironmentFromName(argsName);
    if (environment === null) {
      printTintedTo(
        Destination.Stderr,
        c => `${c.r}${c.red}error${c.r}: --environment expects 'node', 'jsdom' or 'happy-dom', received "${asUtf8(argsName)}"\n`,
      );
      exit(1);
    }
    ctx.testOptions.environment = environment as TestEnvironment | null;
  }
  // Vitest's --globals is a boolean, and Bun always defines the globals.
  const globals = args.option(letters("--globals"));
  if (globals !== null && !(globals.length === 0 || isText(globals, "true") || isText(globals, "false"))) {
    const globals2 = testGlobalsFromName(globals);
    if (globals2 === null) {
      printTintedTo(
        Destination.Stderr,
        c => `${c.r}${c.red}error${c.r}: --globals expects 'bun' or 'vitest', received "${asUtf8(globals)}"\n`,
      );
      exit(1);
    }
    ctx.testOptions.globals = globals2 as TestGlobals | null;
  }
  if (args.flag(letters("--react-compiler"))) ctx.testOptions.reactCompiler = ReactCompilerScope.default();
  ctx.testOptions.updateSnapshots = args.flag(letters("--update-snapshots"));
  ctx.testOptions.runTodo = args.flag(letters("--todo"));
  ctx.testOptions.only = args.flag(letters("--only"));
  ctx.testOptions.passWithNoTests = args.flag(letters("--pass-with-no-tests"));
  ctx.testOptions.concurrent = args.flag(letters("--concurrent"));
  ctx.testOptions.randomize = args.flag(letters("--randomize"));
  const noIsolate = args.flag(letters("--no-isolate"));
  const isolate = args.option(letters("--isolate"));
  ctx.testOptions.isolate = isolate !== null && !noIsolate;
  let isolateModules: boolean;
  if (isolate === null || (isolate !== null && (isolate.length === 0 || isText(isolate, "global")))) {
    isolateModules = false;
  } else if (isolate !== null && isText(isolate, "modules")) {
    isolateModules = !noIsolate;
  } else {
    printTintedTo(Destination.Stderr, c => `${c.red}error${c.r}: --isolate expects "global" or "modules", received "${asUtf8(isolate)}"\n`);
    exit(1);
  }
  ctx.testOptions.isolateModules = isolateModules;
  ctx.testOptions.testWorker = args.flag(letters("--test-worker"));
  const parallelStr = args.option(letters("--parallel"));
  if (parallelStr !== null) {
    let parsed: u32;
    if (parallelStr.length !== 0) {
      const result = caught((): u32 => parseInt(parallelStr, 10, u32TryFromTryFrom, u32TryFromWide), ThrownParseIntError);
      if (!(result instanceof ThrownParseIntError)) {
        parsed = result;
      } else {
        printTintedTo(
          Destination.Stderr,
          c => `${c.red}error${c.r}: --parallel expects a positive integer, received "${asUtf8(parallelStr)}"\n`,
        );
        exit(1);
      }
    } else {
      parsed = Math.max(getThreadCount(), 1);
    }
    if (parsed === 0) {
      printTintedTo(Destination.Stderr, c => `${c.red}error${c.r}: --parallel expects a positive integer, received "0"\n`);
      exit(1);
    }
    ctx.testOptions.parallel = parsed;
    ctx.testOptions.isolate = !noIsolate;
  }
  const delayStr = args.option(letters("--parallel-delay"));
  if (delayStr !== null) {
    const result = caught((): u32 => parseInt(delayStr, 10, u32TryFromTryFrom, u32TryFromWide), ThrownParseIntError);
    if (result instanceof ThrownParseIntError) {
      printTintedTo(
        Destination.Stderr,
        c => `${c.red}error${c.r}: --parallel-delay expects a non-negative integer (milliseconds), received "${asUtf8(delayStr)}"\n`,
      );
      exit(1);
    }
    ctx.testOptions.parallelDelayMs = result as u32 | null;
  }
  const seedStr = args.option(letters("--seed"));
  if (seedStr !== null) {
    // A --parallel worker always gets --seed, so for a worker it doesn't imply --randomize.
    ctx.testOptions.randomize ||= !ctx.testOptions.testWorker;
    const result = caught((): u32 => parseInt(seedStr, 10, u32TryFromTryFrom, u32TryFromWide), ThrownParseIntError);
    if (result instanceof ThrownParseIntError) {
      printTintedTo(Destination.Stderr, c => `${c.red}error${c.r}: Invalid --seed: ${asUtf8(seedStr)}. Must be a non-negative integer\n`);
      exit(1);
    }
    ctx.testOptions.seed = result as u32 | null;
  }
}

/**
 * Cold path: `bun build` option-group parsing — bundler flags, `--app` (Bake),
 * `--compile` / `CompileTarget`, sourcemap / format / minify, Windows executable
 * metadata, etc. Split out of `parse` for the same reason as
 * `parseTestCommandOptions`.
 */
function parseBuildCommandOptions(
  cmd: Tag,
  args: Args,
  unknownLongFlags: Lasting<UnknownLongFlag[]>,
  opts: Pinned<TransformOptions>,
  ctx: ContextData,
  diag: Pinned<Diagnostic>,
): void {
  "use cold";
  const library = args.flag(letters("--library"));
  const compiles = args.flag(letters("--compile")) || cmd === Tag.CompileCommand;
  if (library || cmd === Tag.CompileCommand) {
    const before = countBeforeCommand(args.positionals());
    ctx.positionals.drain(0, before).all();
  }
  ctx.bundlerOptions.transformOnly = args.flag(letters("--no-bundle"));
  ctx.bundlerOptions.check_ = args.flag(letters("--check"));
  if (library) {
    if (cmd === Tag.CompileCommand) {
      errGeneric("bun compile builds an executable. To build a package, run bun build --library");
      exit(1);
    }
    const unsupported: [[string, boolean], [string, boolean], [string, boolean], [string, boolean], [string, boolean]] = [
      ["--compile", args.flag(letters("--compile"))],
      ["--aot", args.flag(letters("--aot"))],
      ["--trim", args.flag(letters("--trim"))],
      ["--bytecode", args.flag(letters("--bytecode"))],
      ["--app", args.flag(letters("--app"))],
    ];
    let found: [string, boolean] | null = null;
    for (const item of [unsupported[0], unsupported[1], unsupported[2], unsupported[3], unsupported[4]] as const) {
      const isSet = item[1];
      if (isSet) {
        found = item;
        break;
      }
    }
    if (found !== null) {
      const flag = found[0];
      errGeneric("--library cannot be used with {}", [flag]);
      exit(1);
    }
    const flag = unknownLongFlags.find(item => !item.isFromBunOptions && isLongFlagAboutScripts(item.name)) ?? null;
    if (flag !== null) {
      errGeneric('--library builds one package, so it cannot be used with --{}. To run "build" scripts, use bun run', [asUtf8(flag.name)]);
      exit(1);
    }
    if (args.option(letters("--outfile")) !== null) {
      errGeneric("--library writes a folder. Use --outdir instead of --outfile");
      exit(1);
    }
    const format = args.option(letters("--format"));
    if (format !== null && !isText(format, "esm") && !isText(format, "cjs")) {
      errGeneric("--library only supports --format=esm and --format=cjs");
      exit(1);
    }
    const target = args.option(letters("--target"));
    if (target !== null && !(isText(target, "bun") || isText(target, "node") || isText(target, "browser"))) {
      errGeneric("--library only supports --target=bun, --target=node and --target=browser");
      exit(1);
    }
    ctx.bundlerOptions.outdir = kept(DEFAULT_LIBRARY_OUTDIR);
    ctx.bundlerOptions.envBehavior = DOT_ENV_BEHAVIOR_LoadAllWithoutInlining;
    opts.target = TARGET_Node;
  }
  ctx.bundlerOptions.library = library;
  ctx.bundlerOptions.dts = library || args.flag(letters("--dts"));
  ctx.bundlerOptions.bytecode = args.flag(letters("--bytecode"));
  const depth = args.option(letters("--bytecode-depth"));
  if (depth !== null) {
    const result = caught((): u32 => parseInt(depth, 10, u32TryFromTryFrom, u32TryFromWide), ThrownParseIntError);
    if (result instanceof ThrownParseIntError) {
      errGeneric('Invalid value for --bytecode-depth: "{}". Must be a non-negative integer\n', [asUtf8(depth)]);
      exit(1);
    }
    ctx.bundlerOptions.bytecodeDepth = result;
  }
  const production = args.flag(letters("--production"));
  if (args.flag(letters("--app"))) {
    ctx.bundlerOptions.bake = true;
    ctx.bundlerOptions.bakeDebugDumpServer = BAKE_DEBUGGING_FEATURES && args.flag(letters("--debug-dump-server-files"));
    ctx.bundlerOptions.bakeDebugDisableMinify = BAKE_DEBUGGING_FEATURES && args.flag(letters("--debug-no-minify"));
  }
  ctx.bundlerOptions.optimizeBytecode = !args.flag(letters("--no-optimize-bytecode"));
  if (ctx.bundlerOptions.bytecode) {
    ctx.bundlerOptions.outputFormat = Format.Cjs;
    ctx.args.target = TARGET_Bun;
  }
  const publicPath = args.option(letters("--public-path"));
  if (publicPath !== null) ctx.bundlerOptions.publicPath = kept(publicPath);
  const banner = args.option(letters("--banner"));
  if (banner !== null) ctx.bundlerOptions.banner = kept(banner);
  const footer = args.option(letters("--footer"));
  if (footer !== null) ctx.bundlerOptions.footer = kept(footer);
  const minifyFlag = args.flag(letters("--minify")) || production;
  ctx.bundlerOptions.minifySyntax = minifyFlag || args.flag(letters("--minify-syntax"));
  ctx.bundlerOptions.minifyWhitespace = minifyFlag || args.flag(letters("--minify-whitespace"));
  ctx.bundlerOptions.minifyIdentifiers = minifyFlag || args.flag(letters("--minify-identifiers"));
  ctx.bundlerOptions.keepNames = args.flag(letters("--keep-names"));
  ctx.bundlerOptions.cssChunking = args.flag(letters("--css-chunking"));
  ctx.bundlerOptions.emitDceAnnotations = args.flag(letters("--emit-dce-annotations")) || !ctx.bundlerOptions.minifyWhitespace;
  ctx.bundlerOptions.deprecatedNamespaceObjectSetters = !args.flag(letters("--no-deprecated-namespace-object-setters"));
  if (args.options(letters("--external")).length !== 0) opts.external.become(sliceToOwned(args.options(letters("--external"))));
  if (args.flag(letters("--reject-unresolved")) && args.options(letters("--allow-unresolved")).length !== 0) {
    printTintedTo(
      Destination.Stderr,
      c => `${c.r}${c.red}error${c.r}: --reject-unresolved and --allow-unresolved cannot be used together\n`,
    );
    crash();
  }
  if (args.flag(letters("--reject-unresolved"))) {
    ctx.bundlerOptions.allowUnresolved = new Vec<Bytes>();
  } else if (args.options(letters("--allow-unresolved")).length !== 0) {
    const raw = args.options(letters("--allow-unresolved"));
    const allow = pinned(roomy<Bytes>(raw.length));
    for (const val of raw) {
      // "<empty>" sentinel represents the empty-string pattern (for matching opaque specifiers)
      allow.push(kept(isText(val, "<empty>") ? NOTHING : val));
    }
    ctx.bundlerOptions.allowUnresolved = allow;
  }
  const packages = args.option(letters("--packages"));
  if (packages !== null) {
    if (isText(packages, "bundle")) {
      opts.packages = PackagesMode.Bundle as PackagesMode | null;
    } else if (isText(packages, "external")) {
      opts.packages = PackagesMode.External;
    } else {
      printTintedTo(
        Destination.Stderr,
        c => `${c.r}${c.red}error${c.r}: Invalid --packages: "${asUtf8(packages)}". Must be "bundle" or "external"\n`,
      );
      crash();
    }
  }
  const env = args.option(letters("--env"));
  if (env !== null) {
    const asterisk = immutableIndexOfChar(env, ch("*"));
    if (asterisk !== null) {
      if (asterisk === 0) {
        ctx.bundlerOptions.envBehavior = DOT_ENV_BEHAVIOR_LoadAll;
      } else {
        ctx.bundlerOptions.envBehavior = DOT_ENV_BEHAVIOR_Prefix;
        ctx.bundlerOptions.envPrefix = kept(env.subarray(0, asterisk));
      }
    } else if (isText(env, "inline") || isText(env, "1")) {
      ctx.bundlerOptions.envBehavior = DOT_ENV_BEHAVIOR_LoadAll;
    } else if (isText(env, "disable") || isText(env, "0")) {
      ctx.bundlerOptions.envBehavior = DOT_ENV_BEHAVIOR_LoadAllWithoutInlining;
    } else {
      printTintedTo(
        Destination.Stderr,
        c => `${c.r}${c.red}error${c.r}: Expected 'env' to be 'inline', 'disable', or a prefix with a '*' character\n`,
      );
      crash();
    }
  }
  const target = args.option(letters("--target"));
  if (target !== null) {
    if ((cmd === Tag.BuildCommand || cmd === Tag.CompileCommand) && compiles && target.length > 4 && hasPrefix(target, letters("bun-"))) {
      ctx.bundlerOptions.compileTarget.become(CompileTarget.from(target.subarray(3)));
      if (!ctx.bundlerOptions.compileTarget.isSupported()) {
        errGeneric("Unsupported compile target: {}\n", [displayed(ctx.bundlerOptions.compileTarget)]);
        exit(1);
      }
      opts.target = TARGET_Bun;
    } else {
      const optsTarget = opts.target;
      let target2: Target;
      if (optsTarget !== null && !library) {
        target2 = optsTarget;
      } else {
        if (isText(target, "browser")) {
          target2 = TARGET_Browser;
        } else if (isText(target, "node")) {
          target2 = TARGET_Node;
        } else if (isText(target, "macro")) {
          if (cmd === Tag.BuildCommand || cmd === Tag.CompileCommand) target2 = TARGET_BunMacro;
          else target2 = TARGET_Bun;
        } else if (isText(target, "bun")) {
          target2 = TARGET_Bun;
        } else {
          invalidTarget(diag, target);
        }
      }
      opts.target = target2 as Target | null;
      if (opts.target! === TARGET_Bun) {
        ctx.debug.runInBun = opts.target! === TARGET_Bun;
      } else {
        if (ctx.bundlerOptions.bytecode as boolean) {
          errGeneric("target must be 'bun' when bytecode is true. Received: {}", [
            `${formatted(f => targetFmt(targetFromApi(opts.target), f))}`,
          ]);
          exit(1);
        }
        if (ctx.bundlerOptions.bake) {
          errGeneric("target must be 'bun' when using --app. Received: {}", [formatted(f => targetFmt(targetFromApi(opts.target), f))]);
        }
      }
    }
  }
  if (args.flag(letters("--watch"))) {
    ctx.debug.hotReload = HotReload.Watch;
    setAutoReloadOnCrash(true);
    if (args.flag(letters("--no-clear-screen"))) {
      let isSet = false;
      const turn = beginOnce(addressOfElement(HAS_NO_CLEAR_SCREEN_CLI_FLAG, 0));
      try {
        if (HAS_NO_CLEAR_SCREEN_CLI_FLAG[0] === null) {
          HAS_NO_CLEAR_SCREEN_CLI_FLAG[0] = true as boolean | null;
          isSet = true;
        }
      } finally {
        endOnce(turn);
      }
    }
  }
  if (compiles) {
    ctx.bundlerOptions.compile = true;
    ctx.bundlerOptions.inlineEntrypointImportMetaMain = true;
  }
  const compileExecArgv = args.option(letters("--compile-exec-argv"));
  if (compileExecArgv !== null) {
    if (!ctx.bundlerOptions.compile) {
      errGeneric("--compile-exec-argv requires --compile");
      crash();
    }
    ctx.bundlerOptions.compileExecArgv = kept(compileExecArgv);
  }
  for (const orderFiles of args.options(letters("--bytecode-order"))) {
    if (!isAotRequested(cmd, args) && (!ctx.bundlerOptions.compile || !ctx.bundlerOptions.bytecode)) {
      errGeneric("--bytecode-order requires --compile --bytecode");
      crash();
    }
    const iterator = split(orderFiles, letters(","));
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (next.length === 0) continue;
      ctx.bundlerOptions.bytecodeOrder.push(kept(next));
    }
  }
  const jitPolicy = args.option(letters("--compile-jit-policy"));
  if (jitPolicy !== null) {
    if (!ctx.bundlerOptions.compile) {
      errGeneric("--compile-jit-policy requires --compile");
      crash();
    }
    const strUtf82 = strUtf8(jitPolicy);
    const scale = strUtf82 !== null ? parseF32(strUtf82) : null;
    if (scale !== null && numberIsFinite(+scale) && scale >= Math.fround(1)) {
      ctx.bundlerOptions.compileJitPolicy = scale;
    } else {
      errGeneric('Invalid value for --compile-jit-policy: "{}". Must be a number \\>= 1', [asUtf8(jitPolicy)]);
      exit(1);
    }
  }
  const assets = args.options(letters("--asset"));
  if (assets.length !== 0) {
    if (!ctx.bundlerOptions.compile) {
      errGeneric("--asset requires --compile");
      crash();
    }
    ctx.bundlerOptions.compileAssets.become(sliceToOwned(assets));
  }
  // Handle --compile-autoload-dotenv flags
  const hasPositive = args.flag(letters("--compile-autoload-dotenv"));
  const hasNegative = args.flag(letters("--no-compile-autoload-dotenv"));
  if (hasPositive || hasNegative) {
    if (!ctx.bundlerOptions.compile) {
      errGeneric("--compile-autoload-dotenv requires --compile");
      crash();
    }
    if (hasPositive && hasNegative) {
      errGeneric("Cannot use both --compile-autoload-dotenv and --no-compile-autoload-dotenv");
      crash();
    }
    ctx.bundlerOptions.compileAutoloadDotenv = hasPositive;
  }
  // Handle --compile-autoload-bunfig flags
  const argsHasPositive = args.flag(letters("--compile-autoload-bunfig"));
  const argsHasNegative = args.flag(letters("--no-compile-autoload-bunfig"));
  if (argsHasPositive || argsHasNegative) {
    if (!ctx.bundlerOptions.compile) {
      errGeneric("--compile-autoload-bunfig requires --compile");
      crash();
    }
    if (argsHasPositive && argsHasNegative) {
      errGeneric("Cannot use both --compile-autoload-bunfig and --no-compile-autoload-bunfig");
      crash();
    }
    ctx.bundlerOptions.compileAutoloadBunfig = argsHasPositive;
  }
  // Handle --compile-autoload-tsconfig flags (default: false, tsconfig not loaded at runtime)
  const hasPositive2 = args.flag(letters("--compile-autoload-tsconfig"));
  const hasNegative2 = args.flag(letters("--no-compile-autoload-tsconfig"));
  if (hasPositive2 || hasNegative2) {
    if (!ctx.bundlerOptions.compile) {
      errGeneric("--compile-autoload-tsconfig requires --compile");
      crash();
    }
    if (hasPositive2 && hasNegative2) {
      errGeneric("Cannot use both --compile-autoload-tsconfig and --no-compile-autoload-tsconfig");
      crash();
    }
    ctx.bundlerOptions.compileAutoloadTsconfig = hasPositive2;
  }
  // Handle --compile-autoload-package-json flags (default: false, package.json not loaded at runtime)
  const hasPositive3 = args.flag(letters("--compile-autoload-package-json"));
  const hasNegative3 = args.flag(letters("--no-compile-autoload-package-json"));
  if (hasPositive3 || hasNegative3) {
    if (!ctx.bundlerOptions.compile) {
      errGeneric("--compile-autoload-package-json requires --compile");
      crash();
    }
    if (hasPositive3 && hasNegative3) {
      errGeneric("Cannot use both --compile-autoload-package-json and --no-compile-autoload-package-json");
      crash();
    }
    ctx.bundlerOptions.compileAutoloadPackageJson = hasPositive3;
  }
  const path = args.option(letters("--compile-executable-path"));
  if (path !== null) {
    if (!ctx.bundlerOptions.compile) {
      errGeneric("--compile-executable-path requires --compile");
      crash();
    }
    ctx.bundlerOptions.compileExecutablePath = kept(path);
  }
  if (args.flag(letters("--windows-hide-console"))) {
    if (ctx.bundlerOptions.compileTarget.os !== OperatingSystem.Windows) {
      errGeneric("--windows-hide-console requires a Windows compile target");
      crash();
    }
    if (!ctx.bundlerOptions.compile) {
      errGeneric("--windows-hide-console requires --compile");
      crash();
    }
    ctx.bundlerOptions.windows.hideConsole = true;
  }
  const argsPath = args.option(letters("--windows-icon"));
  if (argsPath !== null) {
    errGeneric("Using --windows-icon is only available when compiling on Windows");
    crash();
  }
  const title = args.option(letters("--windows-title"));
  if (title !== null) {
    errGeneric("Using --windows-title is only available when compiling on Windows");
    crash();
  }
  const publisher = args.option(letters("--windows-publisher"));
  if (publisher !== null) {
    errGeneric("Using --windows-publisher is only available when compiling on Windows");
    crash();
  }
  const version = args.option(letters("--windows-version"));
  if (version !== null) {
    errGeneric("Using --windows-version is only available when compiling on Windows");
    crash();
  }
  const description = args.option(letters("--windows-description"));
  if (description !== null) {
    errGeneric("Using --windows-description is only available when compiling on Windows");
    crash();
  }
  const copyright = args.option(letters("--windows-copyright"));
  if (copyright !== null) {
    errGeneric("Using --windows-copyright is only available when compiling on Windows");
    crash();
  }
  const outdir = args.option(letters("--outdir"));
  if (outdir !== null) {
    if (outdir.length !== 0) ctx.bundlerOptions.outdir = kept(outdir);
  } else {
    const outfile = args.option(letters("--outfile"));
    if (outfile !== null) {
      if (outfile.length !== 0) ctx.bundlerOptions.outfile = kept(outfile);
    }
  }
  // If --metafile is passed without a value, default to "meta.json"
  const metafile = args.option(letters("--metafile"));
  if (metafile !== null) ctx.bundlerOptions.metafile = metafile.length !== 0 ? kept(metafile) : letters("meta.json");
  // If --metafile-md is passed without a value, default to "meta.md"
  const metafileMd = args.option(letters("--metafile-md"));
  if (metafileMd !== null) ctx.bundlerOptions.metafileMd = metafileMd.length !== 0 ? kept(metafileMd) : letters("meta.md");
  const rootDir = args.option(letters("--root"));
  if (rootDir !== null) {
    if (rootDir.length !== 0) ctx.bundlerOptions.rootDir = kept(rootDir);
  }
  const formatStr = args.option(letters("--format"));
  if (formatStr !== null) {
    const format = formatFromString(formatStr);
    if (format === null) {
      errGeneric("Invalid value for --format: {}. Must be 'esm', 'cjs', or 'iife'.", [displayed(quote(formatStr))]);
      crash();
    }
    if (format === Format.InternalBakeDev) {
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.yellow}warn${c.r}${c.d}:${c.r} --format=${asUtf8(formatStr)} is for debugging only, and may experience breaking changes at any moment\n`,
      );
      flush();
      flush();
    } else if (format === Format.Cjs) {
      if (ctx.args.target === null) ctx.args.target = TARGET_Node;
    }
    ctx.bundlerOptions.outputFormat = format;
    if (ctx.bundlerOptions.bytecode) {
      if (format !== Format.Cjs && format !== Format.Esm) {
        errGeneric("format must be 'cjs' or 'esm' when bytecode is true.");
        exit(1);
      }
      // ESM bytecode requires --compile because module_info (import/export metadata)
      // is only available in compiled binaries. Without it, JSC must parse the file
      // twice (once for module analysis, once for bytecode), which is a deopt.
      if (format === Format.Esm && !ctx.bundlerOptions.compile) {
        errGeneric("ESM bytecode requires --compile. Use --format=cjs for bytecode without --compile.");
        exit(1);
      }
    }
  }
  if (args.flag(letters("--splitting"))) ctx.bundlerOptions.codeSplitting = true;
  if (args.flag(letters("--no-split-require"))) ctx.bundlerOptions.splitRequire = false;
  if (args.flag(letters("--no-module-preload"))) ctx.bundlerOptions.modulePreload = false;
  const sizeStr = args.option(letters("--min-chunk-size"));
  if (sizeStr !== null) {
    const minChunkSize = caught(() => parseInt(sizeStr, 10, u64TryFromTryFrom, u64TryFromWide), ThrownParseIntError);
    if (minChunkSize instanceof ThrownParseIntError) {
      errGeneric('Invalid value for --min-chunk-size: "{}". Must be a non-negative integer\n', [asUtf8(sizeStr)]);
      exit(1);
    }
    if (minChunkSize > 0n && !ctx.bundlerOptions.codeSplitting) {
      errGeneric("--min-chunk-size requires --splitting");
      crash();
    }
    ctx.bundlerOptions.minChunkSize = minChunkSize;
  }
  const bytess: Lasting<[Bytes, Aim<Bytes>][]> = [
    [letters("--entry-naming"), new ToEntryNamingOfBundlerOptions(ctx.bundlerOptions)],
    [letters("--chunk-naming"), new ToChunkNamingOfBundlerOptions(ctx.bundlerOptions)],
    [letters("--asset-naming"), new ToAssetNamingOfBundlerOptions(ctx.bundlerOptions)],
  ];
  for (const [flag, slot] of bytess) {
    const value = args.option(flag);
    if (value !== null) {
      const unterminatedPlaceholder = findUnterminatedPlaceholder(value);
      if (unterminatedPlaceholder !== null) {
        const [pos, tail] = unterminatedPlaceholder;
        errGeneric('{}: unterminated "{}" placeholder (missing "]") at position {}', [asUtf8(flag), asUtf8(tail), `${pos}`]);
        exit(1);
      }
      aim<Bytes>(slot, immutableConcat([letters("./"), withoutLeadingDotSlash(value)]));
    }
  }
  if (args.flag(letters("--react-fast-refresh"))) ctx.bundlerOptions.reactFastRefresh = true;
  if (args.flag(letters("--react-compiler"))) ctx.bundlerOptions.reactCompiler = true;
  // When using --compile, only `external` sourcemaps work, as the
  // runtime does not look at the source map comment. That override
  // happens in build_command.rs once it's known whether --compile
  // produces an executable or a standalone HTML file (browsers do read
  // the comment, so standalone HTML keeps the user's choice).
  const setting = args.option(letters("--sourcemap"));
  if (setting !== null) {
    if (setting.length === 0) {
      // In the future, Bun is going to make this default to .linked
      opts.sourceMap = SourceMapMode.Linked as SourceMapMode | null;
    } else if (isText(setting, "inline")) {
      opts.sourceMap = SourceMapMode.Inline as SourceMapMode | null;
    } else if (isText(setting, "none")) {
      opts.sourceMap = SourceMapMode.None as SourceMapMode | null;
    } else if (isText(setting, "external")) {
      opts.sourceMap = SourceMapMode.External as SourceMapMode | null;
    } else if (isText(setting, "linked")) {
      opts.sourceMap = SourceMapMode.Linked;
    } else {
      printTintedTo(
        Destination.Stderr,
        c => `${c.r}${c.red}error${c.r}: Invalid --sourcemap: "${asUtf8(setting)}". Must be "none", "inline", "external" or "linked"\n`,
      );
      crash();
    }
  }
  parseBuildFlags(cmd, args, ctx);
}
