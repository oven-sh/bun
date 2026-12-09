"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes, trimAscii } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, bytesOf, cut, endsWithText, isSame, isText, startsWith } from "../../../rust/bytes.ts";
import { caught, failureOf, isSomeAnd, orNull, orderOf, unreachable } from "../../../rust/core.ts";
import { Formatter, orderOfTexts, shownFloat64, tinted } from "../../../rust/formatting.ts";
import { addAsUtf8 } from "../../../rust/highway.ts";
import { divCeil, saturatingSubU64, usizeOf } from "../../../rust/integers.ts";
import { at2, positionFrom } from "../../../rust/lists.ts";
import { type One, boxed, oneOf } from "../../../rust/pointers.ts";
import { Records, recordsOf, recordsOver, roomyRecords } from "../../../rust/records.ts";
import { nanoseconds } from "../../../rust/system.ts";
import {
  Pulled,
  Vec,
  mappedList,
  only,
  partitionPoint,
  pinned,
  reversePart,
  roomy,
  sortPart,
  vecCopied,
  vecOf,
} from "../../../rust/vec.ts";
import { beginOneGo, endOneGo, expectJobs, Relaxed, bitOf, ch, i64, int, letters, subarray, u64, wrapU64 } from "dough";
import { HELP_CATCH_MEMORY_ISSUES } from "../../bun-core/feature-flags.ts";
import { fileFrom } from "../../bun-core/output.ts";
import { fileWinsize } from "../../bun-core/progress.ts";
import { contains, immutableLastIndexOfChar, orderUtf16 } from "../../bun-core/string/immutable.ts";
import { fdStdout, zBoxAsZstr, zBoxFromBytes } from "../../bun-core/util.ts";
import {
  applyPermutationInPlace2,
  mergeSortSliceBy,
  mergeSortSliceBy2,
  sortIndices,
  sortSliceByCachedKey,
  sortSliceByKey,
  sortSliceUnstable_VecU8,
} from "../../collections/index-sort.ts";
import { reverseRunNeedsAndU64Cmp, reverseUsizeCmp } from "../../common/answers.ts";
import { OfBuf, OfBytes4, OfMaybeResolvedConfig } from "../../common/manuals.ts";
import { ThrownFatal, ThrownVecU8 } from "../../common/records.ts";
import { Severity } from "../context.ts";
import { Options } from "./cli.ts";
import { Flavor, type Loaded, Loader, emulatesOxlint as configsEmulatesOxlint } from "./configs.ts";
import { type Status, StatusKind, type Target, findFiles, findFilesNotOnDisk, listAsEslint8, statusFrom } from "./discover.ts";
import { How, lint as driverDoctorLint, watching } from "./doctor.ts";
import type { Part } from "./evaluate.ts";
import { explain, writeRules, writeRulesAsJson, writeRulesByPlugin } from "./explain.ts";
import { ForRules, ForRulesAsFormats } from "./fmt/for-rules.ts";
import {
  Format,
  Meta as DriverFormatMeta,
  annotations as driverFormatAnnotations,
  formatByName,
  formatFormat,
  formatGroups,
  formatIsHumanReadable,
  formatIsOxlintOutput,
  formatReadsFixTexts,
  formatReadsFixes,
  formatReadsHelp,
  formatReadsSuppressions,
  formatReadsText,
  formatUnknownFormatError,
} from "./format/index.ts";
import { Run as FormatOxlintRun } from "./format/oxlint.ts";
import { suppressionErrors, tooManyWarnings, withoutFiles, write, writeError, writeFixed } from "./format/summary.ts";
import { Kind, describe, isFile, kind, readStdin, writeAtomically, writeNew } from "./fs.ts";
import { type Command, Files as DriverGitFiles, type Finished, onlyStdinConflictError } from "./git.ts";
import { Inferred } from "./inferred.ts";
import { LINT } from "./init.ts";
import { Context, elapsed } from "./lint.ts";
import { dropLintGraphStore } from "./members.ts";
import { print } from "./print-config.ts";
import { Counts, type FileResult } from "./results.ts";
import { LANGUAGES } from "./rules.ts";
import {
  DEFAULT_FILE_NAME,
  OXLINT_FILE_NAME,
  ruleOf,
  suppressionsApply,
  suppressionsIsEmpty,
  suppressionsLoad,
  suppressionsPrune,
  suppressionsSave,
  suppressionsSuppress,
} from "./suppressions.ts";
import { REGISTRY_TABLE } from "./tables.ts";
import {
  InvalidTsconfigs,
  type NotTypeChecked,
  Typed,
  isOutOfProportion,
  lint as driverTypedLint,
  reportNotTypeChecked,
  warningsAboutNotTypeChecked,
} from "./typed.ts";
import { Reason, reasonText } from "../formats.ts";
import { Graph, Store } from "../graph/index.ts";
import { DynWork, type Engine, HEAVY, finishHere, realmsFor } from "../js-plugin/engine.ts";
import { Host, type Loading } from "../js-plugin/host.ts";
import { Route } from "../js-plugin/processor.ts";
import type { RulesRule } from "../js-plugin/rules.ts";
import { Parser, inferGlobalsIsFor } from "../language.ts";
import { FileConfigKind } from "../linter/config/index.ts";
import { isParseError } from "../linter/fixer.ts";
import { Linter } from "../linter/index.ts";
import { LintMessage, type RuleId, ruleIdToVec, writeJsonIndented } from "../linter/message.ts";
import { Registry, cloneNativePlugins, formattingRule as registryFormattingRule } from "../linter/registry.ts";
import type { ResolvedConfig } from "../linter/resolved.ts";
import type { Listed } from "../modules.ts";
import { basename, dirname, escaped, fromNative, join, relativeEscaped, resolve, toNative } from "../paths.ts";
import { type Meta as LintRuleMeta, pluginPrefix } from "../rule.ts";
import { getThreadCount, getenvZ } from "../../model/core/util.ts";
import "../../model/rustc-hash.ts";
import { forEachParallelInRuns, useDedicatedPool } from "../../model/sema-driver.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import type { ThreadId } from "../../model/std/thread/id.ts";
import type { Instant } from "../../model/std/time.ts";
import { InternerPerThread, InternerPerThreadAsIntern } from "../../sema/atom.ts";
import { plural } from "../../sema/driver/format.ts";
import { type Libs, ThreadCaches, type WithoutInclude, allowThreads } from "../../sema/driver/index.ts";
import { REJECTION_ALL, type Rejection, rejectionFmt } from "../../sema/parser/index.ts";
import { COUNTS } from "../../sema/parser/summarize.ts";
import { VERSION_C, scriptKindFromFileName, scriptKindIsJavascript } from "../../sema/resolve.ts";
import { Session } from "../../sema/session.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { GuardedBy, GuardedBy2 } from "../../threading/guarded.ts";
import { Bands } from "./bands.ts";

const DID_NOT_RUN: Bytes = letters(" did not run because rules that run in JavaScript cannot use type information: ");

const FILES_WERE_NOT: Bytes = letters(" files were not linted because only the parser in your config can read them: ");

const FILE_WAS_NOT: Bytes = letters(" file was not linted because only the parser in your config can read it: ");

const IT_IS_LIKELY: Bytes = letters(". It is likely that you have conflicting rules in your configuration.");

const ENABLE_AT_LEAST: Bytes = letters("\n  Enable at least one rule from the same plugin in your config.");

const EVERYTHING_ELSE_WAS: Bytes = letters("\n  Everything else was linted. Use --allow-unsupported to make this a warning.");

const TO_LINT_WITH: Bytes = letters("\n  To lint with that parser, install eslint: bun add -d eslint");

const USE_NATIVE_PLUGIN: Bytes = letters("\n  Use --native-plugin-rules=@typescript-eslint to run the built-in versions.");

const THERE_ARE_SUPPRESSIONS: Bytes = letters(
  "There are suppressions left that do not occur anymore. To resolve this, re-run the command with `--prune-suppressions` to remove unused suppressions. To ignore unused suppressions, use `--pass-on-unpruned-suppressions`.",
);

const THE_FIX_OPTION_AND_THE: Bytes = letters("The --fix option and the --fix-dry-run option cannot be used together.");

const THE_FIX_OPTION_IS_NOT: Bytes = letters("The --fix option is not available for piped-in code; use --fix-dry-run instead.");

const THE_PRINT_CONFIG: Bytes = letters("The --print-config option must be used with exactly one file name.");

const THE_REPORT_UNUSED: Bytes = letters(
  "The --report-unused-disable-directives option and the --report-unused-disable-directives-severity option cannot be used together.",
);

const THE_SUPPRESS_ALL_OPTION_AND_THE_SUPPRESS_RULE: Bytes = letters(
  "The --suppress-all option and the --suppress-rule option cannot be used together.",
);

const THE_SUPPRESS_ALL_OPTION_AND_THE_PRUNE_SUPPRESSIONS: Bytes = letters(
  "The --suppress-all option and the --prune-suppressions option cannot be used together.",
);

const THE_SUPPRESS_ALL_SUPPRESS_RULE: Bytes = letters(
  "The --suppress-all, --suppress-rule, and --prune-suppressions options cannot be used with piped-in code.",
);

const THE_SUPPRESS_RULE: Bytes = letters("The --suppress-rule option and the --prune-suppressions option cannot be used together.");

const THE_TYPE_CHECK: Bytes = letters(
  "The `--type-check` option requires type-aware linting.\nUse `--type-aware --type-check` or enable `options.typeAware` in your config.",
);

class RunFilesAsWork extends DynWork {
  constructor(readonly it: Pinned<Files>) {
    super();
  }

  hasHeavy(): boolean {
    return this.it.hasHeavy();
  }

  heavy(): boolean {
    return this.it.workHeavy();
  }

  light(a: usize): boolean {
    return this.it.light(a);
  }

  needsRealms(): boolean {
    return this.it.needsRealms();
  }

  finishHere(): void {
    finishHere(this.it);
  }
}

const SEMA_PARSER_REJECTION_ALL_AT_HAND: Inline<Lasting<Rejection[]>, 18> = REJECTION_ALL.slice();

function dropUntilExitLintGraphStore(store: Pinned<Store> | null): void {
  if (store !== null) dropLintGraphStore(store);
}

function dropUntilExitSession(session: Pinned<Session> | null): void {
  if (session !== null) session.drop();
}

function dropUntilExitVecSession(sessions: Pinned<Vec<Pinned<Session>>> | null): void {
  if (sessions !== null) {
    for (const session of sessions.all()) session.drop();
  }
}

/** The ESLint version whose behavior this matches. */
const ESLINT_VERSION: string = "10.12.0";

/** Standard output or standard error. */
export class Stream implements Value {
  constructor(
    readonly isTty: boolean,
    readonly colors: boolean,
  ) {}
}

/** A program for the running executable to run: `head`, then `source`. */
export class Script implements Value {
  constructor(
    /** The program's input, as a declaration. */
    readonly head: Bytes,
    readonly source: Lasting<Part[]>,
    /** The working directory. */
    readonly cwd: Bytes,
    /** No `require` waits until its result is used. */
    readonly loadsAll: boolean,
  ) {}
}

/** Printed right before and after the result, because the file itself can print too, and once a `require` waits. */
export const SCRIPT_MARKER: Bytes = bytesOf("\u001e--bun-lint-configuration--\u001e");

/**
 * Environment variables that control a `bun` process and aren't meant for the one that runs the program. It
 * inherits all the others. ESLint and Prettier run a config file in their own process, so it sees the environment
 * they were started with.
 */
export const SCRIPT_NOT_INHERITED: Lasting<Bytes[]> = [
  letters("BUN_OPTIONS"),
  letters("BUN_INSPECT"),
  letters("BUN_INSPECT_CONNECT_TO"),
  letters("BUN_INSPECT_NOTIFY"),
  letters("BUN_INSPECT_PRELOAD"),
  letters("NODE_CHANNEL_FD"),
  letters("NODE_CHANNEL_SERIALIZATION_MODE"),
];

/** Everything `bun lint` needs from the process it runs in. */
export class Environment implements Value {
  constructor(
    /** The working directory: absolute, and converted by `from_native_path`. */
    readonly cwd: Inline<Pinned<Buf>>,
    readonly stdout: Stream,
    readonly stderr: Stream,
    /** Width of stdout's terminal, in columns. */
    readonly columns: () => u16,
    /** `Output.isAiAgent()` */
    readonly isAiAgent: boolean,
    /** `Output.isGithubAction()` */
    readonly isGithubAction: boolean,
    /** TypeScript's `lib.*.d.ts`, for the rules that need types. */
    readonly libs: Libs,
    /** Runs a script to completion. `Ok` is what it printed to standard output. `Err` is why it failed. */
    readonly runScript: (a: Script) => Pinned<Buf>,
    /** Runs git and waits for it to exit. */
    readonly runGit: (a: Command) => Finished,
    /** The command line of this process, without the executable. */
    readonly commandLine: Lasting<Bytes[]>,
    /** Runs the JavaScript rules. */
    readonly jsEngine: Engine,
    /** Bun's version. */
    readonly version: Bytes,
    /**
     * The memory of the machine, or of the container the process is in, in bytes. 0 if unknown, in which case a run
     * with types checks its programs one after the other.
     */
    readonly memory: usize,
  ) {}
}

/** The output to print and the exit code: 0, 1 if there are problems in the code, 2 if linting failed. */
export class Outcome implements Value {
  constructor(
    readonly stdout: Inline<Pinned<Buf>>,
    readonly stderr: Inline<Pinned<Buf>>,
    public exitCode: u8,
  ) {}

  moved(): Outcome {
    return new Outcome(this.stdout.moved(), this.stderr.moved(), this.exitCode);
  }

  static default(): Outcome {
    "use inline";
    return new Outcome(new Buf(), new Buf(), 0);
  }
}

/** Environment variables that tell oxlint an agent is running it. Any non-empty value counts. */
const OXLINT_AGENT_VARIABLES: Lasting<Bytes[]> = [
  letters("AI_AGENT"),
  letters("CLAUDECODE"),
  letters("CLAUDE_CODE"),
  letters("REPL_ID"),
  letters("GEMINI_CLI"),
  letters("CODEX_SANDBOX"),
  letters("CODEX_THREAD_ID"),
  letters("COPILOT_CLI"),
  letters("OPENCODE"),
  letters("JUNIE_DATA"),
  letters("JUNIE_SHIM_PATH"),
  letters("CURSOR_AGENT"),
];

/** True if oxlint would default to its `agent` format. If `AGENT` is set, only it decides, like everywhere in Bun. */
function isAgentForOxlint(): boolean {
  if (getenvZ(zBoxAsZstr(zBoxFromBytes(letters("AGENT")))) !== null) return false;
  let holds = OXLINT_AGENT_VARIABLES.some(x => {
    const getenvZ2 = getenvZ(zBoxAsZstr(zBoxFromBytes(x)));
    return getenvZ2 !== null && getenvZ2.length !== 0;
  });
  if (!holds) {
    const self_ = getenvZ(zBoxAsZstr(zBoxFromBytes(letters("PATH"))));
    holds = self_ !== null && contains(self_, letters(".pi/agent"));
  }
  const holds2 =
    holds || isSomeAnd(getenvZ(zBoxAsZstr(zBoxFromBytes(letters("PATH")))), getenvZ2 => contains(getenvZ2, letters(".pi\\agent")));
  const holds3 =
    holds2 || isSomeAnd(getenvZ(zBoxAsZstr(zBoxFromBytes(letters("EDITOR")))), getenvZ2 => contains(getenvZ2, letters("devin")));
  return holds3 || isSomeAnd(getenvZ(zBoxAsZstr(zBoxFromBytes(letters("TERM_PROGRAM")))), getenvZ2 => contains(getenvZ2, letters("kiro")));
}

/**
 * Error text for `error`, an invalid config found while resolving a file that uses `loaded`. With an oxlint config the
 * message goes to stdout and has to match oxlint's, so it isn't changed.
 */
function invalidConfig(loader: Pinned<Loader>, loaded: Pinned<Loaded>, error: Bytes): Buf {
  const flavor = loaded.flavor;
  if (flavor === Flavor.Eslint || flavor === Flavor.EslintRc) {
    const file = loaded.file;
    return loader.prefixWithSource(file !== null ? file.bytes() : null, error);
  }
  return Buf.of(error);
}

export class Pool implements Value {
  constructor(
    readonly caches: ThreadCaches,
    readonly threads: usize,
  ) {}

  static new(threads: usize): Pool {
    return new Pool(ThreadCaches.default(), threads === 0 ? getThreadCount() : Math.min(threads, POOL_MAX_THREADS));
  }

  /** Calls `work` with every index below `count`, `run` consecutive ones at a time. */
  forEach(count: usize, run: usize, work: (a: usize) => void): void {
    forEachParallelInRuns(this.caches, this.threads, count, run, work);
  }

  /** How many threads are worth starting for files of `size` bytes in all. */
  threadsFor(size: u64): usize {
    "use inline";
    return Math.min(Math.max(usizeOf(size / 0x8000n), 1), this.threads);
  }

  /** With files of `size` bytes in all, it can't be a short run. See `start_threads_gradually`. */
  expectFiles(size: u64): void {
    "use inline";
    if (this.threads !== 0 && size >= 0x2000000n) allowThreads(this.threads);
  }

  /** Like `forEach`, for workers that take one file after the other. */
  forEachWorker(count: usize, work: (a: usize) => void): void {
    if (count > 1) expectJobs();
    this.forEach(count, 1, work);
  }

  /** Like `forEach`, on at most `threads` threads. */
  forEachOn(threads: usize, count: usize, work: (a: usize) => void): void {
    forEachParallelInRuns(this.caches, threads, count, 1, work);
  }

  /** `values` were used for files of `size` bytes in all, each by the thread it comes with. */
  freeBeforeExit(size: u64, values: Pinned<Vec<[ThreadId, u8]>>): void {
    "use inline";
    if (size >= 0x1000000n || HELP_CATCH_MEMORY_ISSUES) return;
  }

  /** `items.iter().map(of).collect()` */
  map<U, V extends W, W, X>(items: Lasting<V[]>, of: (a: W) => U): Vec<U> {
    if (items.length < 4 * AT_A_TIME) {
      const all = pinned(new Vec<U>());
      all.reserve(items.length);
      for (const item of items) all.push(of(item));
      return all.moved();
    }
    const count = Math.trunc((items.length + AT_A_TIME - 1) / AT_A_TIME);
    const parts = pinned(new Vec<[Lasting<V[]>, Pinned<GuardedBy<Pinned<Vec<U>>, X>>]>());
    parts.reserve(count);
    for (let i = 0; i < count; i++) {
      const from = i * AT_A_TIME;
      const to = Math.min(i * AT_A_TIME + AT_A_TIME, items.length);
      parts.push([subarray(items, from, to), GuardedBy.new<Pinned<Vec<U>>, X>(new Vec<U>())]);
    }
    this.forEach(parts.length, 1, at => {
      const [part, mapped] = parts.room[at];
      const vec = pinned(new Vec<U>());
      vec.reserve(part.length);
      for (const item of part) vec.push(of(item));
      using made = mapped.lock();
      made.unsynchronizedValue.become(vec);
    });
    const roomy2 = pinned(roomy<U>(items.length));
    const guardedBys = parts.all();
    for (const [, mapped] of guardedBys) {
      using made = mapped.lock();
      roomy2.add(made.unsynchronizedValue.all());
      made.unsynchronizedValue.length = 0;
    }
    return roomy2.moved();
  }

  sortByPath<T extends { moved(): T; become(other: T): void }>(items: Lasting<Inline<T>[]>, path: (a: T) => Bytes): void {
    "use inline";
    const compare = (a: usize, b: usize): int => orderOfBytes(path(items[a]), path(items[b]));
    const order = pinned(this.sorted(items.length, compare));
    applyPermutationInPlace2<T>(items, order.all());
  }

  /** The indices below `count`, in the order of a stable sort. */
  sorted(count: usize, compare: (a: usize, b: usize) => int): Vec<u32> {
    const end = count >>> 0;
    const all = pinned(new Vec<u32>());
    all.reserve(end);
    for (let item = 0; item < end; item++) all.push(item);
    const atATime = Math.max(divCeil(count, Math.min(this.threads, 16)), 0x400);
    const count2 = Math.trunc((all.length + atATime - 1) / atATime);
    const vec = pinned(new Vec<Pinned<GuardedBy<Pinned<Vec<u32>>, Vec<u32>>>>());
    vec.reserve(count2);
    for (let i = 0; i < count2; i++) {
      const from = i * atATime;
      const to = Math.min(i * atATime + atATime, all.length);
      vec.push(GuardedBy.new<Pinned<Vec<u32>>, Vec<u32>>(vecCopied(subarray(all.room, from, to))));
    }
    let runs = vec;
    const sortRun = (at: usize): void => {
      using made = runs.room[at].lock();
      sortIndices(made.unsynchronizedValue.all(), (a, b) => compare(a, b));
    };
    const runsCount = runs.length;
    if (runsCount === 1) sortRun(0);
    else this.forEach(runsCount, 1, sortRun);
    while (runs.length > 1) {
      const merge = (at: usize): void => {
        const first = runs.room[2 * at].lock();
        const second = runs.room[2 * at + 1].lock();
        using first2: Pinned<GuardedBy<Pinned<Vec<u32>>, Vec<u32>>> = first;
        using second2: Pinned<GuardedBy<Pinned<Vec<u32>>, Vec<u32>>> = second;
        const merged = pinned(roomy<u32>(first.unsynchronizedValue.length + second.unsynchronizedValue.length));
        let left = first.unsynchronizedValue.all();
        let right = second.unsynchronizedValue.all();
        while (left.length >= 1 && right.length >= 1) {
          const a = left[0];
          const afterA = subarray(left, 1);
          const b = right[0];
          const afterB = subarray(right, 1);
          if (compare(b, a) < 0) {
            merged.push(b);
            right = afterB;
          } else {
            merged.push(a);
            left = afterA;
          }
        }
        merged.add(left);
        merged.add(right);
        first.unsynchronizedValue.become(merged);
        return;
      };
      const pairs = Math.trunc(runs.length / 2);
      if (pairs === 1) merge(0);
      else this.forEach(pairs, 1, merge);
      const guardedBys = runs.all();
      const vec = pinned(new Vec<Pinned<GuardedBy<Pinned<Vec<u32>>, Vec<u32>>>>());
      for (let i = 0; i < guardedBys.length; i += 2) vec.push(guardedBys[i]);
      runs = vec;
    }
    const x: Pinned<Vec<u32>> = runs.length > 0 ? pinned(runs.room[0].getMut().taken()) : new Vec<u32>();
    return x.moved();
  }
}

function newUntilExit<T>(value: T): T | null {
  return value;
}

function newUntilExit_LintGraphStore(value: Pinned<Store>): Pinned<Store> | null {
  "use inline";
  return value;
}

function newUntilExit_Session(value: Pinned<Session>): Pinned<Session> | null {
  "use inline";
  return value;
}

function newUntilExit_VecSession(value: Pinned<Vec<Pinned<Session>>>): Pinned<Vec<Pinned<Session>>> | null {
  "use inline";
  return value;
}

export function needsCmp(self: Needs, other: Needs): int {
  return orderOf(self, other);
}

/** The resources that linting a file needs beyond the native code. */
export const enum Needs {
  Nothing,
  /** A rule or a processor in JavaScript. */
  Engine,
  /** A rule or processor for which the engine has to run the config file and everything it imports. */
  Configuration,
  /** A file of at least `HEAVY` bytes, which makes an engine's memory grow. */
  Heavy,
  /** ESLint's own `Linter` with a parser that builds a TypeScript program, which takes gigabytes. */
  Program,
}

/** The files that are linted without types, as a work queue for the threads that have a VM. */
export class Files implements Value {
  readonly nextHeavyAt: Inline<Lasting<usize[]>, 1>;

  get nextHeavy(): usize {
    return this.nextHeavyAt[0];
  }

  set nextHeavy(x: usize) {
    this.nextHeavyAt[0] = x;
  }

  readonly handedOutAt: Inline<Lasting<usize[]>, 1>;

  get handedOut(): usize {
    return this.handedOutAt[0];
  }

  set handedOut(x: usize) {
    this.handedOutAt[0] = x;
  }

  constructor(
    readonly heavy: Lasting<Pinned<Target>[]>,
    /** Files that need a VM, largest first. */
    readonly withEngine: Lasting<Pinned<Target>[]>,
    readonly plain: Lasting<Pinned<Target>[]>,
    nextHeavy: usize,
    /**
     * `handedOut` counts the `withEngine` files handed out so far. `ends` counts how many of them came from the
     * start and how many from the end.
     */
    handedOut: usize,
    readonly ends: Inline<Lasting<usize[]>, 2>,
    private readonly bands: Bands,
    readonly lint: (a: Pinned<Target>) => void,
  ) {
    this.nextHeavyAt = [nextHeavy];
    this.handedOutAt = [handedOut];
  }

  lintPlain(this: Pinned<Files>, worker: usize): boolean {
    const next = this.bands.take(worker);
    if (next !== null) this.lint(this.plain[next]);
    return next !== null;
  }

  hasHeavy(this: Pinned<Files>): boolean {
    return this.nextHeavyAt[0] < this.heavy.length;
  }

  workHeavy(this: Pinned<Files>): boolean {
    let was: usize = this.nextHeavyAt[0];
    let isDone = false;
    while (!isDone) {
      const old = Relaxed.compareExchange(this.nextHeavyAt, 0, was, was + 1);
      isDone = old === was;
      was = old;
    }
    const next = was < this.heavy.length ? this.heavy[was] : null;
    let x: true | null;
    if (next !== null) {
      this.lint(next);
      x = true;
    } else {
      x = null;
    }
    return x !== null;
  }

  light(this: Pinned<Files>, realm: usize): boolean {
    let was: usize = this.handedOutAt[0];
    let isDone = false;
    while (!isDone) {
      const old = Relaxed.compareExchange(this.handedOutAt, 0, was, was + 1);
      isDone = old === was;
      was = old;
    }
    if (was >= this.withEngine.length) return this.lintPlain(0);
    // A VM never gives back the memory its largest file needed. So a few VMs work down from the largest files and the
    // rest work up from the smallest, until they meet.
    let at: usize | null;
    if (realm % 4 === 0) {
      let was: usize = this.ends[0];
      let isDone = false;
      while (!isDone) {
        const old = Relaxed.compareExchange(this.ends, 0, was, was + 1);
        isDone = old === was;
        was = old;
      }
      at = was;
    } else {
      const x = this.withEngine.length - 1;
      let was: usize = this.ends[1];
      let isDone = false;
      while (!isDone) {
        const old = Relaxed.compareExchange(this.ends, 1, was, was + 1);
        isDone = old === was;
        was = old;
      }
      at = x >= was ? x - was : null;
    }
    const target = at !== null ? (at < this.withEngine.length ? this.withEngine[at] : null) : null;
    if (target !== null) this.lint(target);
    return true;
  }

  needsRealms(this: Pinned<Files>): boolean {
    return this.handedOutAt[0] < this.withEngine.length;
  }
}

function needs(target: Pinned<Target>): Needs {
  const status = target.status;
  if (status.kind !== StatusKind.Matched) return Needs.Nothing;
  const config = status.value;
  const all = config.jsRules.all();
  const route = target.route();
  if (route === Route.Language) return Needs.Nothing;
  if ((route as Route) !== Route.Native && config.language.wantsTypes) return Needs.Program;
  const processorLocation = config.processorLocation;
  const processor = processorLocation !== null && (route as Route) === Route.Processor ? processorLocation : null;
  let holds: boolean =
    (processor !== null && processor.needsConfigFile) || ((route as Route) === Route.Eslint && config.forEslint === null);
  if (!holds) {
    const found = all.some(item => {
      if (item.severity === Severity.Off) return false;
      return item.configured.rule.getAbout().needsConfigFile;
    });
    holds = found;
  }
  if (holds) return needsOrHeavy(Needs.Configuration, target);
  const found = all.find(item => item.severity !== Severity.Off) ?? null;
  if (found !== null || (route as Route) !== Route.Native) return needsOrHeavy(Needs.Engine, target);
  return Needs.Nothing;
}

/**
 * How many of the `heavy` files, largest first, go to the first realm. With many realms it would still be busy with them long
 * after the others have linted their `light` bytes, so it gets its share of the work, and the rest is linted like other files.
 */
function countForOneRealm(heavy: Lasting<Pinned<Target>[]>, light: u64, realms: usize): usize {
  if (realms < 5) return heavy.length;
  let sum: u64 = 0n;
  for (const item of heavy) sum += item.size;
  let left: u64 = wrapU64(light + sum) / u64(realms);
  let count = 0;
  for (const item of heavy) {
    const hasRoom = left > 0n;
    left = saturatingSubU64(left, item.size);
    if (!hasRoom) break;
    count++;
  }
  return count;
}

/** True if a rule that's on for the file can hand the file back to its package's JavaScript version. */
function mayBeHandedBack(target: Pinned<Target>): boolean {
  "use inline";
  const status = target.status;
  if (status.kind === StatusKind.Matched) {
    const config = status.value;
    if (config.mayHandBack) return true;
  }
  return false;
}

function needsOrHeavy(self: Needs, target: Pinned<Target>): Needs {
  "use inline";
  if (target.size >= u64(HEAVY)) return Needs.Heavy;
  return self;
}

/**
 * The maximum size of Bun's pool (`getThreadCount`). Per-thread state is allocated for every requested thread,
 * and a `bunfig.toml` can request any number.
 */
const POOL_MAX_THREADS: usize = 0x400;

const AT_A_TIME: usize = 0x100;

/** `--timing`: total time spent in each phase, summed over all threads, in nanoseconds. */
export class Timing implements Value {
  readonly readAt: Inline<Lasting<u64[]>, 1>;

  get read(): u64 {
    return this.readAt[0];
  }

  set read(x: u64) {
    this.readAt[0] = x;
  }

  readonly parseAt: Inline<Lasting<u64[]>, 1>;

  get parse(): u64 {
    return this.parseAt[0];
  }

  set parse(x: u64) {
    this.parseAt[0] = x;
  }

  readonly rulesAt: Inline<Lasting<u64[]>, 1>;

  get rules(): u64 {
    return this.rulesAt[0];
  }

  set rules(x: u64) {
    this.rulesAt[0] = x;
  }

  readonly withoutFilterAt: Inline<Lasting<u64[]>, 1>;

  get withoutFilter(): u64 {
    return this.withoutFilterAt[0];
  }

  set withoutFilter(x: u64) {
    this.withoutFilterAt[0] = x;
  }

  constructor(
    readonly isOn: boolean,
    read: u64,
    parse: u64,
    rules: u64,
    /** Files in which `File.mentions` returns true for every name, so no rule that looks for a name can be skipped. */
    withoutFilter: u64,
  ) {
    this.readAt = [read];
    this.parseAt = [parse];
    this.rulesAt = [rules];
    this.withoutFilterAt = [withoutFilter];
  }

  static default(): Timing {
    return new Timing(/* isOn */ false, /* read */ 0n, /* parse */ 0n, /* rules */ 0n, /* withoutFilter */ 0n);
  }

  now(this: Pinned<Timing>): Instant | null {
    return this.isOn ? nanoseconds(true) : null;
  }

  /** Adds the time since `started` to `to`. Returns the current time. */
  add(this: Pinned<Timing>, to: Lasting<u64[]>, started: Instant | null): Instant | null {
    if (started === null) return null;
    const old = Relaxed.add(to, 0, elapsed(started));
    return this.now();
  }
}

/**
 * True if comparing `path` by bytes gives the same order as `a.filePath < b.filePath` in JavaScript
 * (`strings::orderUtf16`).
 */
function isOrderedByBytes(path: Bytes): boolean {
  return path.every(x => x < 238);
}

class Run implements Value {
  constructor(
    readonly options: Pinned<Options>,
    readonly environment: Pinned<Environment>,
    readonly out: Inline<Pinned<Outcome>>,
    readonly began: Instant,
    /** True if the run emulates oxlint. `null` until that's known. */
    public emulatesOxlint: boolean | null,
    /** `--doctor` */
    readonly modules: Pinned<GuardedBy<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>> | null,
  ) {}

  error(this: Pinned<Run>, text: Bytes): void {
    writeError(this.out.stderr, this.environment.stderr.colors, text);
  }

  warn(this: Pinned<Run>, text: Bytes): void {
    let x: true | null;
    if (this.environment.stderr.colors) {
      const out = this.out.stderr;
      out.addText("\u001b[33mwarn\u001b[0m\u001b[2m:\u001b[0m ");
      addAsUtf8(out, text);
      out.push(10);
      x = true;
    } else {
      const out = this.out.stderr;
      out.addShort(0x203a6e726177n, 6);
      addAsUtf8(out, text);
      out.push(10);
      x = true;
    }
  }

  /** Fails with ESLint's exit code, or with oxlint's, which prints the reason to standard output. */
  fail(this: Pinned<Run>, text: Bytes): Outcome {
    "use inline";
    this.failed(text);
    return this.out.moved();
  }

  /** Prints the error and sets the exit code. */
  failed(this: Pinned<Run>, text: Bytes): void {
    if (this.getEmulatesOxlint()) {
      const colors = this.options.color ?? this.environment.stdout.colors;
      writeError(this.out.stdout, colors, text);
      this.out.exitCode = 1;
      return;
    }
    this.error(text);
    this.out.exitCode = 2;
  }

  /** Prints a note that ESLint and oxlint both have a config for the same files, and which one is used. */
  noteIgnoredConfig(this: Pinned<Run>, eslintPath: Bytes, oxlintPath: Bytes): void {
    const out = this.out.stderr;
    out.addText(tinted(this.environment.stderr.colors, c => `${c.blue}note${c.r}${c.d}:${c.r} Using `));
    addAsUtf8(out, oxlintPath);
    out.addShort(0x202en, 2);
    addAsUtf8(out, eslintPath);
    out.addText(" is ignored. Use --config to pick it.\n");
  }

  /** Rejects the command line. Both tools print that to standard error. */
  reject(this: Pinned<Run>, text: Bytes): Outcome {
    this.error(text);
    const emulatesOxlint = this.getEmulatesOxlint();
    this.out.exitCode = emulatesOxlint ? 1 : 2;
    return this.out.moved();
  }

  /** Rejects flags of a tool this run isn't emulating. */
  rejectFlag(this: Pinned<Run>, text: Bytes): Outcome {
    "use inline";
    this.error(text);
    this.out.exitCode = 2;
    return this.out.moved();
  }

  getEmulatesOxlint(this: Pinned<Run>): boolean {
    "use inline";
    return this.emulatesOxlint ?? configsEmulatesOxlint(this.options.flavor, this.environment.cwd.bytes());
  }

  /** `isOxlint` means the working directory's config is oxlint's. `isNative` means it has no config. */
  format(this: Pinned<Run>, isOxlint: boolean, isNative: boolean): Format {
    // This format shows the code, so an agent doesn't have to open the files.
    const name = this.options.format;
    const name2 =
      name !== null
        ? name.bytes()
        : name === null && this.environment.isAiAgent
          ? letters("agent")
          : name === null && isOxlint && isAgentForOxlint()
            ? letters("agent")
            : name === null && isOxlint && this.environment.isGithubAction
              ? letters("github")
              : name === null && (isOxlint || isNative)
                ? letters("default")
                : letters("stylish");
    const byName2 = formatByName(name2, isOxlint);
    if (byName2 === null) throw new ThrownVecU8(formatUnknownFormatError(name2));
    return byName2;
  }

  /** Returns the error for an option combination that ESLint's `cli.execute` rejects. */
  rejection(this: Pinned<Run>): Pinned<Buf> | null {
    const options = this.options;
    let text: Bytes;
    if (options.printConfig !== null && options.patterns.length !== 0) {
      text = THE_PRINT_CONFIG;
    } else if (options.printConfig !== null && options.stdin) {
      text = letters("The --print-config option is not available for piped-in code.");
    } else if (options.fix && options.fixDryRun) {
      text = THE_FIX_OPTION_AND_THE;
    } else if (options.stdin && options.fix) {
      text = THE_FIX_OPTION_IS_NOT;
    } else if (options.fixType !== null && !options.fix && !options.fixDryRun) {
      text = letters("The --fix-type option requires either --fix or --fix-dry-run.");
    } else if (options.reportUnusedDisableDirectives && options.reportUnusedDisableDirectivesSeverity !== null) {
      text = THE_REPORT_UNUSED;
    } else {
      const ext = options.ext;
      if (ext !== null && ext.length === 0) {
        text = letters("The --ext option value cannot be empty.");
      } else {
        const all = options.ext;
        if (all !== null) {
          const all2 = all.all();
          const position = positionFrom(0, all2.length, i => all2[i].length === 0);
          if (position !== null) {
            return Buf.ofText(`The --ext option arguments cannot be empty strings. Found an empty string at index ${position}.`);
          }
        }
        if (options.suppressAll && options.suppressRule !== null) {
          text = THE_SUPPRESS_ALL_OPTION_AND_THE_SUPPRESS_RULE;
        } else if (options.suppressAll && options.pruneSuppressions) {
          text = THE_SUPPRESS_ALL_OPTION_AND_THE_PRUNE_SUPPRESSIONS;
        } else if (options.suppressRule !== null && options.pruneSuppressions) {
          text = THE_SUPPRESS_RULE;
        } else if (options.stdin && (options.suppressAll || options.suppressRule !== null || options.pruneSuppressions)) {
          text = THE_SUPPRESS_ALL_SUPPRESS_RULE;
        } else {
          const tsconfig = options.tsconfig;
          const project: Pinned<Buf> | null =
            tsconfig !== null ? resolve(this.environment.cwd.bytes(), fromNative(tsconfig.bytes()).bytes()) : null;
          if (project !== null && kind(project.bytes()) === null) {
            const buffer = pinned(toNative(project));
            return concat(
              letters('The tsconfig file "'),
              buffer.bytes(),
              letters('" does not exist, Please provide a valid tsconfig file.'),
            );
          }
          const flag: Bytes | null = options.ignoredFlags.all().find(item => !isText(item, "cache")) ?? null;
          if (flag === null) return null;
          return concat(letters("bun lint does not support --"), flag);
        }
      }
    }
    return Buf.of(text);
  }

  /** ESLint's `lintText`. */
  lintText(this: Pinned<Run>, loader: Pinned<Loader>, context: Pinned<Context>, text: Pinned<Buf>): Linted {
    const cwd = this.environment.cwd;
    const stdinFilename = this.options.stdinFilename;
    const name = stdinFilename !== null && stdinFilename.length !== 0 ? stdinFilename.bytes() : null;
    const path = pinned(resolve(cwd.bytes(), fromNative(name ?? letters("__placeholder__.js")).bytes()));
    loader.withName(dirname(path.bytes()));
    const loaded = loader.forDirectory(dirname(path.bytes()));
    const status: Status = loader.isIgnoredByFlags(path.bytes(), loaded)
      ? { kind: StatusKind.Ignored }
      : statusFrom(loader.configOf(loaded, path.bytes()));
    if (status.kind !== StatusKind.Matched) {
      const results: Pinned<FileResult> | null = this.options.warnIgnored ? context.ignored(path.bytes(), status, loaded.flavor) : null;
      const all: Lasting<Pinned<FileResult>[]> = results !== null ? [results] : [];
      const records = pinned(new Records<FileResult>());
      records.reserve(all.length);
      for (const item of all) records.push(item);
      return new Linted(records, 0, null);
    }
    const config = status.value;
    const route = loaded.routes(config, path.bytes());
    // For files that ESLint lints, it reports an invalid config itself.
    const error = config.error;
    if (error !== null && route !== Route.Eslint) throw new ThrownFatal(invalidConfig(loader, loaded, error.bytes()));
    if (route === Route.Unsupported && config.routeWithoutProcessor(path.bytes()) === Route.Eslint) {
      {
        using made = context.needsEslint.lock();
        made.unsynchronizedValue.push([path, loaded.flavor]);
      }
      return new Linted(new Records<FileResult>(), 0, null);
    }
    const displayPath = endsWithText(path.bytes(), "__placeholder__.js") ? pinned(Buf.ofText("<text>")) : pinned(toNative(path.clone()));
    const onCircularFixes = (path: Bytes): void => {
      warnAboutCircularFixes(loader, path);
    };
    const framework = loaded.framework(path.bytes());
    if (framework !== null) {
      const result = pinned(
        context.verifyTextBy(displayPath, path.bytes(), [text, false], config, onCircularFixes, (text, given) =>
          context.verifyScripts(framework, path.bytes(), text, config),
        ),
      );
      return new Linted(recordsOver(recordsOf([result])), 1, null);
    }
    // With another parser, whether the text can be parsed here is only known once it's read.
    if (route === Route.Processor || route === Route.Language || route === Route.Eslint || config.language.parser === Parser.Other) {
      const result = context.verifyProcessedText(loaded, displayPath, path.bytes(), text, config, onCircularFixes);
      const files = bitOf(result !== null);
      const all: Lasting<Pinned<FileResult>[]> = result !== null ? [result] : [];
      const results = pinned(new Records<FileResult>());
      results.reserve(all.length);
      for (const item of all) results.push(item);
      return new Linted(results, files, null);
    }
    const scriptKind = scriptKindFromFileName(path.bytes());
    const isJavascript2 = scriptKind !== null && scriptKindIsJavascript(scriptKind);
    const infers = name !== null && inferGlobalsIsFor(config.language.infersGlobals, isJavascript2);
    const inferred = context.inferred;
    if (inferred !== null && infers) inferred.files(vecOf([path.clone()]));
    const hasRulesWithTypes = config.hasEnabled(it => it.triggersTypeCheck());
    const needsTypes = name !== null && loader.withWantsTypes(loaded, config) && (hasRulesWithTypes || context.checksTypes);
    if (needsTypes) {
      const file = new Typed(path.bytes(), config, text.clone());
      const room = pinned(driverTypedLint(context, this.environment, [file], onCircularFixes));
      const result = room.length > 0 ? room.pop() : undefined;
      if (result !== undefined && result !== null) return new Linted(recordsOver(recordsOf([result])), 1, null);
    }
    return new Linted(recordsOver(recordsOf([context.verifyText(displayPath, path.bytes(), text, config, onCircularFixes)])), 1, null);
  }

  /** ESLint's `lintFiles`. */
  lintFiles(this: Pinned<Run>, loader: Pinned<Loader>, context: Pinned<Context>, pool: Pool, phases: Pinned<Phases>): Linted {
    const dot = pinned(Buf.ofText("."));
    if (this.options.patterns.length === 0 && this.options.passOnNoPatterns) return new Linted(new Records<FileResult>(), 0, null);
    let patterns: Lasting<Pinned<Buf>[]>;
    if (this.options.patterns.length === 0) {
      patterns = [dot];
    } else {
      const patterns2 = this.options.patterns.all();
      patterns = patterns2;
    }
    if (patterns.some(x => trimAscii(x.bytes()).length === 0))
      throw new ThrownFatal(Buf.ofText("'patterns' must be a non-empty string or an array of non-empty strings"));
    const started = nanoseconds(true);
    // oxlint doesn't complain about an argument that matches nothing, as long as some file is found.
    const result = caught((): Pinned<Loaded> => loader.forDirectory(this.environment.cwd.bytes()), ThrownFatal);
    const isOxlint = !(result instanceof ThrownFatal) && result.flavor === Flavor.Oxlint;
    const targets = pinned(findFiles(loader, pool, patterns, this.options.errorOnUnmatchedPattern && !isOxlint));
    const only = context.only;
    if (only !== null) {
      targets.retain((it: Pinned<Target>): boolean => only.has(it.path.bytes()));
      const all = only.notOnDisk.all();
      const vec = pinned(new Vec<[Bytes, u64]>());
      for (const item of all) {
        const f = (path: Pinned<Buf>): [Bytes, u64] | null => {
          const onlyIsSame = only.indexContents.find(path);
          if (onlyIsSame === null) return null;
          return [path.bytes(), u64(only.indexContents.rows.values.room[onlyIsSame].length)];
        };
        const f2 = f(item);
        if (f2 === null) continue;
        vec.push(f2);
      }
      const gone = pinned(findFilesNotOnDisk(loader, patterns, vec.all()));
      if (gone.length !== 0) {
        targets.add(gone.all());
        gone.length = 0;
        mergeSortSliceBy2(targets.all(), (a: Pinned<Target>, b: Pinned<Target>): int => orderOfBytes(a.path.bytes(), b.path.bytes()));
      }
    }
    phases.discovery = Number(saturatingSubU64(nanoseconds(true), started)) / 1000000000;
    if (this.options.listFiles) {
      const all = targets.all();
      const listed = pinned(new Vec<Pinned<Buf>>());
      for (const item of all) {
        if (item.status.kind !== StatusKind.Matched) continue;
        listed.push(item.path.moved());
      }
      return new Linted(new Records<FileResult>(), 0, listed);
    }
    // ESLint only notices when it gets to the file.
    const all = targets.all();
    let found: Pinned<Buf> | null = null;
    for (const item of all) {
      const f = (target: Pinned<Target>): Pinned<Buf> | null => {
        const status = target.status;
        if (status.kind === StatusKind.Matched) {
          const config = status.value;
          if (target.route() !== Route.Eslint) {
            const error = config.error;
            if (error === null) return null;
            return invalidConfig(loader, target.loaded, error.bytes());
          }
        }
        return null;
      };
      const buf = f(item);
      if (buf !== null) {
        found = buf;
        break;
      }
    }
    const invalid = found;
    if (invalid !== null) throw new ThrownFatal(invalid);
    const targets2 = targets.all();
    const yes = pinned(new Records<Target>());
    const no = pinned(new Records<Target>());
    for (const item of targets2) {
      const status = item.status;
      if (status.kind !== StatusKind.Matched || item.loaded.routes(status.value, item.path.bytes()) !== Route.Unsupported) yes.push(item);
      else no.push(item);
    }
    const noTargets = no.all();
    const yes2 = pinned(new Records<Target>());
    const no2 = pinned(new Records<Target>());
    for (const noTarget of noTargets) {
      const status = noTarget.status;
      if (status.kind === StatusKind.Matched && status.value.routeWithoutProcessor(noTarget.path.bytes()) === Route.Eslint) {
        yes2.push(noTarget);
      } else {
        no2.push(noTarget);
      }
    }
    const targets3 = no2.all();
    const withProcessor = pinned(new Vec<Pinned<Buf>>());
    withProcessor.reserve(targets3.length);
    for (const item of targets3) withProcessor.push(item.path.moved());
    notLinted(
      loader,
      this.environment.cwd.bytes(),
      withProcessor.all(),
      [letters("only an ESLint config can have a processor"), letters("only an ESLint config can have a processor")],
      NOTHING,
    );
    const targets4 = yes2.all();
    {
      using made = context.needsEslint.lock();
      for (const item of targets4) made.unsynchronizedValue.push([item.path.moved(), item.loaded.flavor]);
    }
    const made = context.needsEslint.lock();
    let knownToNeedEslint: usize;
    try {
      knownToNeedEslint = made.unsynchronizedValue.length;
    } finally {
      made.drop();
    }
    const onCircularFixes = (path: Bytes): void => {
      warnAboutCircularFixes(loader, path);
    };
    const results = pinned(roomyRecords<FileResult>(yes.length));
    const inferred = context.inferred;
    if (inferred !== null) {
      const targets = yes.all();
      let kept: Pinned<GuardedBy<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>> | null = null;
      let kept2: Pinned<GuardedBy<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>> | null = null;
      try {
        const made = loader.searchedFrom.lock();
        kept = made;
        const x = pinned(made.unsynchronizedValue.taken());
        const loaderMade = loader.tsconfigs.lock();
        kept2 = loaderMade;
        inferred.withSearched(x, pinned(loaderMade.unsynchronizedValue.taken()));
      } finally {
        if (kept2 !== null) kept2.drop();
        if (kept !== null) kept.drop();
      }
      const vec = pinned(new Vec<Pinned<Buf>>());
      for (const target of targets) {
        const status = target.status;
        if (status.kind !== StatusKind.Matched) continue;
        const config = status.value;
        const kind = scriptKindFromFileName(target.path.bytes());
        if (!inferGlobalsIsFor(config.language.infersGlobals, kind !== null && scriptKindIsJavascript(kind))) continue;
        vec.push(target.path.clone());
      }
      inferred.files(vec);
    }
    // Files that need types go first. Any that turn out to be in no program are linted without types.
    const started2 = nanoseconds(true);
    const withoutTypes = pinned(roomy<Pinned<Target>>(yes.length));
    const withTypes = pinned(new Vec<[Pinned<Target>, Typed]>());
    const rulesWithoutTypes = pinned(new Vec<string>());
    // The configs whose rules are already in that list. Many files share a config.
    const listed = pinned(HashSet.default2<Pinned<ResolvedConfig> | null, typeof OfMaybeResolvedConfig>(OfMaybeResolvedConfig));
    let last: Pinned<ResolvedConfig> | null | undefined = undefined;
    for (const ye of yes.all()) {
      const status = ye.status;
      if (status.kind !== StatusKind.Matched) {
        withoutTypes.push(ye);
        continue;
      }
      const config = status.value;
      if (ye.route() !== Route.Native || ye.framework() !== null) {
        withoutTypes.push(ye);
        continue;
      }
      const configuredRules = config.rules.all();
      if (loader.withWantsTypes(ye.loaded, config)) {
        if (config.hasEnabled((it: Pinned<LintRuleMeta>): boolean => it.triggersTypeCheck()) || context.checksTypes) {
          withTypes.push([ye, new Typed(ye.path.bytes(), config, null)]);
        } else {
          withoutTypes.push(ye);
        }
        continue;
      }
      withoutTypes.push(ye);
      const config2: Pinned<ResolvedConfig> | null = config;
      const old = last;
      last = config2;
      if ((old !== undefined && old === config2) || !listed.insert(config2)) continue;
      for (const configuredRule of configuredRules) {
        if (!(configuredRule.severity !== Severity.Off && configuredRule.entry.meta.requiresTypes)) continue;
        const rule = configuredRule.entry.meta.name;
        if (!rulesWithoutTypes.all().includes(rule)) rulesWithoutTypes.push(rule);
      }
    }
    // oxlint silently skips these too.
    if (rulesWithoutTypes.length !== 0 && !isOxlint) {
      const count = pinned(Buf.ofText(`${rulesWithoutTypes.length}`));
      let rules: Bytes;
      let them: Bytes;
      if (rulesWithoutTypes.length === 1) {
        rules = letters(" rule that needs type information\n  ");
        them = letters(" to run it.");
      } else {
        rules = letters(" rules that need type information\n  ");
        them = letters(" to run them.");
      }
      const typeAware = this.options.typeAware;
      const remedy =
        typeAware !== null && !typeAware ? letters("Remove typeAware = false or --no-type-aware") : letters("Use --type-aware");
      loader.warn([letters("Skipped "), count.bytes(), rules, remedy, them]);
    }
    const yesTargets = yes.all();
    let size: u64 = 0n;
    for (const yesTarget of yesTargets) {
      if (needs(yesTarget) === Needs.Nothing) continue;
      if (!(needsCmp(needs(yesTarget), Needs.Heavy) < 0)) continue;
      size += yesTarget.size;
    }
    // Files that a rule may hand back to its package's JavaScript version.
    const targets5 = yes.all();
    const announced = pinned(HashSet.default2<Pinned<ResolvedConfig> | null, typeof OfMaybeResolvedConfig>(OfMaybeResolvedConfig));
    const configs = pinned(new Vec<Pinned<ResolvedConfig>>());
    for (const yesTarget of yesTargets) {
      if (needs(yesTarget) === Needs.Nothing) continue;
      const status = yesTarget.status;
      const resolvedConfig = status.kind === StatusKind.Matched ? (announced.insert(status.value) ? status.value : null) : null;
      if (resolvedConfig === null) continue;
      configs.push(resolvedConfig);
    }
    const yesTargetsFound = yesTargets.some(item => {
      if (needs(item) === Needs.Nothing) return false;
      return item.route() !== Route.Native;
    });
    let loadsMore = yesTargetsFound;
    if (!loadsMore) {
      const found = configs.all().some(item => {
        const jsSettings = item.jsSettings;
        if (jsSettings === null) return false;
        return jsSettings.needConfigFile();
      });
      loadsMore = found;
    }
    const resolvedConfigs = configs.all();
    const vec = pinned(new Vec<Pinned<RulesRule>>());
    for (const part of resolvedConfigs) {
      for (const jsRule of part.jsRules.all()) {
        if (jsRule.severity === Severity.Off) continue;
        vec.push(jsRule.configured.rule);
      }
    }
    const hasMemoryToSpare = context.jsPlugins.expectRules(vec.all(), loadsMore);
    let count = 0;
    for (const yesTarget of yesTargets) {
      if (needs(yesTarget) === Needs.Nothing) continue;
      count++;
    }
    let count2 = 0;
    for (const item of targets5) {
      if (!(mayBeHandedBack(item) && item.size < u64(HEAVY))) continue;
      count2++;
    }
    const count3 = count + count2;
    context.jsPlugins.expect(count3, size, pool.threads);
    let sum: u64 = 0n;
    for (const item of targets5) {
      if (!(mayBeHandedBack(item) && item.size < u64(HEAVY))) continue;
      sum += item.size;
    }
    context.jsPlugins.mayNeedRealm(sum);
    if (withTypes.length !== 0) {
      if (!isOxlint) loader.adviseAboutTypescript();
      const targets = withTypes.all();
      const targets2 = pinned(new Vec<Pinned<Target>>());
      const files = pinned(new Vec<Typed>());
      for (const target of targets) {
        targets2.push(target[0]);
        files.push(target[1]);
      }
      const since = beginOneGo(1 << 24);
      const linted = pinned(driverTypedLint(context, this.environment, files.all(), onCircularFixes));
      endOneGo(1 << 25, since);
      const targets3 = targets2.all();
      const fileResults = linted.all();
      const count = Math.min(targets3.length, fileResults.length);
      for (let i = 0; i < count; i++) {
        const target = targets3[i];
        const fileResult = fileResults[i];
        if (fileResult !== null) results.push(fileResult);
        else withoutTypes.push(target);
      }
      using made = context.invalidTsconfigs.lock();
      results.add(made.unsynchronizedValue.results.all());
      made.unsynchronizedValue.results.length = 0;
    }
    phases.checking = Number(saturatingSubU64(nanoseconds(true), started2)) / 1000000000;
    const started3 = nanoseconds(true);
    // Slowest first, so no thread starts a slow file when the others are nearly done: files that need JavaScript,
    // then the largest.
    sortSliceByCachedKey(
      withoutTypes.all(),
      (target: Pinned<Target>): [Needs, u64] => [needs(target), target.size],
      reverseRunNeedsAndU64Cmp,
    );
    const at = partitionPoint(
      withoutTypes.room,
      0,
      withoutTypes.length,
      (target: Pinned<Target>): boolean => needsCmp(needs(target), Needs.Engine) >= 0,
    );
    const withEngine = subarray(withoutTypes.room, 0, at);
    const plain = subarray(withoutTypes.room, at, withoutTypes.length);
    const programs = partitionPoint(
      withoutTypes.room,
      0,
      withoutTypes.length,
      (target: Pinned<Target>): boolean => needsCmp(needs(target), Needs.Program) >= 0,
    );
    const heavy = partitionPoint(
      withoutTypes.room,
      0,
      withoutTypes.length,
      (target: Pinned<Target>): boolean => needsCmp(needs(target), Needs.Heavy) >= 0,
    );
    const realms = realmsFor(size, pool.threads);
    const sharing = Math.min(realms, context.jsPlugins.realmsThatFit());
    const withExtra = realms + bitOf(heavy > 0) + bitOf(hasMemoryToSpare);
    // They take a few megabytes.
    // Two such files at once would take more.
    const canHaveHelpers =
      (hasMemoryToSpare || size >= 0x100000n) &&
      realms < 5 &&
      3 * withExtra <= pool.threads &&
      !(this.options.fix || this.options.fixDryRun) &&
      withEngine.every(x => x.route() === Route.Native && x.framework() === null);
    const heavy2 = programs + countForOneRealm(subarray(withEngine, programs, heavy), size, sharing);
    const heavy3 = subarray(withEngine, 0, heavy2);
    const withEngine2 = subarray(withEngine, heavy2);
    const withoutTypesTargets = withoutTypes.all();
    let sum2: u64 = 0n;
    for (const withoutTypesTarget of withoutTypesTargets) sum2 += withoutTypesTarget.size;
    pool.expectFiles(sum2);
    const results2 = GuardedBy.new<Pinned<Records<FileResult>>, never>(results);
    const failure = GuardedBy2.new<Pinned<Buf> | null>(null);
    const lint = (target: Pinned<Target>): void => {
      const pinned2 = caught((): Pinned<FileResult> | null => context.lintFile(target, onCircularFixes), ThrownFatal);
      if (!(pinned2 instanceof ThrownFatal) && pinned2 !== null) {
        using made = results2.lock();
        made.unsynchronizedValue.push(pinned2);
        return;
      }
      if (!(pinned2 instanceof ThrownFatal) && pinned2 === null) return;
      if (!(pinned2 instanceof ThrownFatal)) unreachable();
      const error = pinned2.error;
      using made = failure.lock();
      if (made.unsynchronizedValue === null) made.unsynchronizedValue = error;
    };
    const x = heavy3.length === 0 && withEngine2.length === 0;
    let workers: usize;
    if (x) {
      let sum: u64 = 0n;
      for (const item of plain) sum += item.size;
      workers = pool.threadsFor(sum);
    } else {
      workers = pool.threads;
    }
    const workers2 = workers;
    // Where there are VMs, nobody knows who has time for these.
    const bands = new Bands(plain.length, x ? workers2 : 0, file => plain[file].size);
    const files = pinned(new Files(heavy3, withEngine2, plain, /* nextHeavy */ 0, /* handedOut */ 0, /* ends */ [0, 0], bands, lint));
    const lintPlain = (): void => {
      pool.forEachWorker(workers2, (worker: usize): void => {
        // Not on a thread that starts late
        if (worker + 1 === Math.min(workers2, 8)) {
          const inferred = context.inferred;
          if (inferred !== null) inferred.begin();
        }
        // A thread with a VM that's busy counts as one of `--threads`. It continues with these files once it's
        // free.
        while (worker + context.jsPlugins.busy() < pool.threads && files.lintPlain(worker)) {}
      });
    };
    const x2 = heavy3.length === 0 && withEngine2.length === 0;
    if (x2) {
      // No VM could start. Lint them here anyway, so that each one fails with the reason.
      lintPlain();
    } else if (!x2) {
      const result = failureOf(() => context.jsPlugins.workOff(new RunFilesAsWork(files), lintPlain), ThrownVecU8);
      if (result instanceof ThrownVecU8) finishHere(files);
    }
    phases.linting = Number(saturatingSubU64(nanoseconds(true), started3)) / 1000000000;
    const error = failure.unsynchronizedValue;
    failure.unsynchronizedValue = null;
    if (error !== null) throw new ThrownFatal(error);
    // A comment in a file can turn on a rule that needs `eslint`, which is only discovered when the file is read.
    using needsEslint = context.needsEslint.lock();
    const foundLate: Lasting<[Pinned<Buf>, Flavor][]> =
      knownToNeedEslint <= needsEslint.unsynchronizedValue.length
        ? subarray(needsEslint.unsynchronizedValue.room, knownToNeedEslint, needsEslint.unsynchronizedValue.length)
        : [];
    const set = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
    for (const item of foundLate) set.insert(item[0].bytes());
    const targets6 = yes.all();
    let count4 = 0;
    for (const item of targets6) {
      if (item.status.kind !== StatusKind.Matched) continue;
      if (set.has(item.path.bytes())) continue;
      count4++;
    }
    return new Linted(pinned(results2.getMut().taken()), count4, null);
  }

  execute(this: Pinned<Run>): Outcome {
    const { options, environment } = this;
    if (options.version) {
      this.out.stdout.become(concat(environment.version, letters("\n")));
      return this.out.moved();
    }
    if (options.envInfo) {
      const out = this.out.stdout;
      out.addText("Environment Info:\n\nBun version: ");
      addAsUtf8(out, environment.version);
      out.addText("\nESLint version: ");
      out.addText(ESLINT_VERSION);
      out.addText(" (the version bun lint is compatible with)\nTypeScript version: ");
      addAsUtf8(out, VERSION_C);
      out.push(10);
      return this.out.moved();
    }
    const rejection = this.rejection();
    if (rejection !== null) return this.reject(rejection.bytes());
    const optionsOnly = options.only;
    if (optionsOnly !== null && options.stdin) return this.rejectFlag(onlyStdinConflictError(optionsOnly, "--stdin").bytes());
    const registry = pinned(Registry.new(REGISTRY_TABLE).withLanguages(LANGUAGES));
    const rule = options.explain;
    if (rule !== null) {
      const page = caught((): Pinned<Buf> => explain(registry, rule.bytes(), environment, options.color), ThrownVecU8);
      if (!(page instanceof ThrownVecU8)) {
        this.out.stdout.become(page);
      } else {
        const why = page.error;
        this.error(why.bytes());
        this.out.exitCode = 2;
      }
      return this.out.moved();
    }
    const registry2 = pinned(registry.withNativePlugins(cloneNativePlugins(options.nativePluginRules)));
    const linter = newUntilExit<Linter>(Linter.new(registry2));
    useDedicatedPool("Bun Lint");
    const pool = newUntilExit<Pool>(Pool.new(options.threads));
    // Nothing starts unless a config has a JavaScript plugin.
    const jsPlugins = pinned(Host.withEngine(environment.jsEngine, toNative(environment.cwd.clone()).bytes()).measuring(options.timing));
    const loader = newUntilExit<Pinned<Loader>>(Loader.new(linter!, options, environment, jsPlugins));
    // `--rules` prints the same list either way, and `--doctor` has this in its report.
    const printsNote = !options.rules && !options.doctor && !options.silent;
    const ignoredEslintConfig = loader!.getIgnoredEslintConfig();
    if (ignoredEslintConfig !== null && printsNote) {
      const [eslintPath, oxlintPath] = ignoredEslintConfig;
      this.noteIgnoredConfig(eslintPath.bytes(), oxlintPath.bytes());
    }
    if (options.init) {
      const result = caught((): Pinned<Loaded> => loader!.forDirectory(environment.cwd.bytes()), ThrownFatal);
      if (!(result instanceof ThrownFatal)) {
        const file = result.file;
        return LINT.add(file !== null ? file.bytes() : null, options.bunfigAbove(), environment);
      }
      return this.fail(result.error.bytes());
    }
    // An unreadable config is reported when a file is linted with it.
    const cwdConfig: Pinned<Loaded> | null = orNull(() => loader!.forDirectory(environment.cwd.bytes()), ThrownFatal);
    const isOxlint = cwdConfig !== null && cwdConfig.flavor === Flavor.Oxlint;
    this.emulatesOxlint = isOxlint || (cwdConfig === null && loader!.emulatesOxlint());
    const rejection2 = loader!.getRefused();
    if (rejection2 !== null) return this.rejectFlag(rejection2);
    // Recorded as the loader's mistake, which is printed next.
    let x: true | ThrownFatal | null;
    if (cwdConfig !== null) {
      try {
        loader!.checkWildcards(cwdConfig);
        x = true;
      } catch (e) {
        if (!(e instanceof ThrownFatal)) throw e;
        x = e;
      }
    } else {
      x = null;
    }
    const mistake = loader!.getMistake();
    if (mistake !== null) {
      this.out.stderr.add(mistake);
      this.out.exitCode = 2;
      return this.out.moved();
    }
    const isNative = cwdConfig !== null && cwdConfig.flavor === Flavor.BuiltIn;
    const store = pinned(Store.new(environment.cwd.bytes()));
    let storeLives = true;
    try {
      let store2: Pinned<Store>;
      if (isNative) {
        storeLives = false;
        store2 = store.withNearestTsconfig();
      } else {
        storeLives = false;
        store2 = store;
      }
      let store2Lives = true;
      try {
        const path = options.tsconfig;
        let store: Pinned<Store>;
        if (path !== null) {
          store2Lives = false;
          store = store2.withTsconfig(path.bytes());
        } else {
          store2Lives = false;
          store = store2;
        }
        const store4 = newUntilExit_LintGraphStore(store);
        try {
          const modules = newUntilExit<Pinned<Graph>>(Graph.new(store4!));
          modules!.listFilesBy((patterns: Lasting<Bytes[]>, extensions: Lasting<Bytes[]>): Pinned<Vec<Listed>> =>
            listAsEslint8([linter!, environment, jsPlugins], pool!, patterns, extensions),
          );
          const result = caught((): Format => this.format(isOxlint, isNative), ThrownVecU8);
          if (result instanceof ThrownVecU8) return this.reject(result.error.bytes());
          const format = result;
          const checksTypes = options.typeCheck || (cwdConfig !== null && cwdConfig.checksTypes);
          const configWantsTypes = cwdConfig !== null ? cwdConfig.wantsTypes : null;
          if (checksTypes && (options.typeAware ?? configWantsTypes) !== true) return this.fail(THE_TYPE_CHECK);
          if (options.rules) {
            const out = this.out.stdout;
            const registry = linter!.registry;
            const colors = options.color ?? environment.stdout.colors;
            if (format === Format.Json || format === Format.OxlintJson) writeRulesAsJson(out, registry);
            else if (environment.stdout.isTty) writeRulesByPlugin(out, registry, colors);
            else writeRules(out, registry);
            return this.out.moved();
          }
          const loaded = this.modules;
          if (loaded !== null) {
            const how = new How(format === Format.Json || format === Format.OxlintJson, options.color ?? environment.stdout.colors);
            const report = caught((): Pinned<Buf> => driverDoctorLint([loader!, options], pool!, jsPlugins, loaded, how), ThrownFatal);
            if (!(report instanceof ThrownFatal)) {
              this.out.stdout.become(report);
              return this.out.moved();
            }
            return this.fail(report.error.bytes());
          }
          const timing = pinned(
            new Timing(/* isOn */ options.timing, /* read */ 0n, /* parse */ 0n, /* rules */ 0n, /* withoutFilter */ 0n),
          );
          const end = Math.max(pool!.threads, 1);
          const names = pinned(new Vec<Pinned<Session>>());
          names.reserve(end);
          for (let i = 0; i < end; i++) names.push(Session.new());
          const names3 = newUntilExit_VecSession(names);
          try {
            const atoms = newUntilExit<Pinned<InternerPerThread>>(InternerPerThread.newIn(names3!.all()));
            const memory = newUntilExit_Session(Session.new());
            try {
              const skippedInComments = GuardedBy.new<Pinned<Vec<Bytes>>, never>(new Vec<Bytes>());
              const notTypeChecked = GuardedBy.new<Pinned<Vec<NotTypeChecked>>, never>(new Vec<NotTypeChecked>());
              const withoutInclude = GuardedBy.new<Pinned<Records<WithoutInclude>>, never>(new Records<WithoutInclude>());
              const brokenFixes = GuardedBy.new<Pinned<Vec<[Pinned<Buf>, Pinned<Vec<RuleId>>]>>, never>(
                new Vec<[Pinned<Buf>, Pinned<Vec<RuleId>>]>(),
              );
              const handedBack = GuardedBy.new<Pinned<Vec<[Reason, usize]>>, never>(new Vec<[Reason, usize]>());
              const unread = GuardedBy.new<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>(new Vec<Pinned<Buf>>());
              const needsEslint = GuardedBy.new<Pinned<Vec<[Pinned<Buf>, Flavor]>>, never>(new Vec<[Pinned<Buf>, Flavor]>());
              const formatter = ForRules.new(environment, options.bunFormatDefaults);
              const optionsOnly = options.only;
              let only2: Pinned<DriverGitFiles> | ThrownFatal | null;
              if (optionsOnly !== null) {
                const result = caught((): Pinned<DriverGitFiles> => DriverGitFiles.read(optionsOnly, environment, true), ThrownFatal);
                only2 = result;
              } else {
                only2 = null;
              }
              let files2: Pinned<DriverGitFiles> | null | ThrownFatal;
              try {
                if (only2 !== null) {
                  const pinned2 = only2;
                  if (pinned2 instanceof ThrownFatal) throw pinned2;
                  files2 = pinned2;
                } else {
                  files2 = null;
                }
              } catch (e) {
                if (!(e instanceof ThrownFatal)) throw e;
                files2 = e;
              }
              if (files2 instanceof ThrownFatal) {
                const error = files2.error;
                return this.rejectFlag(error.bytes());
              }
              const only4 = files2;
              if (only4 !== null) store4!.provide(only4.alreadyRead(false));
              // Opt-in, because loading the libraries and types takes longer than linting a small project. A file that's
              // linted with types has them anyway. See `typed::FileGlobals`.
              const byOptions = options.inferGlobals === null && options.infersGlobalsByOptions;
              const inferred: Pinned<Inferred> | null =
                options.inferGlobals === true || byOptions ? Inferred.new(environment, pool!.threads, byOptions) : null;
              const invalidTsconfigs = GuardedBy2.new(InvalidTsconfigs.default());
              const context = pinned(
                new Context(
                  linter!,
                  options,
                  environment.cwd.bytes(),
                  only4,
                  cwdConfig !== null && cwdConfig.flavor === Flavor.Oxlint ? cwdConfig : null,
                  checksTypes,
                  /* keepsText */ formatReadsText(format) && !options.silent,
                  formatReadsFixes(format) && !options.silent,
                  formatReadsFixTexts(format) && !options.silent,
                  formatReadsHelp(format) && !options.silent,
                  /* helpOnDemand */ formatGroups(format) && !options.all,
                  formatReadsSuppressions(format) && !options.silent,
                  jsPlugins,
                  skippedInComments,
                  notTypeChecked,
                  withoutInclude,
                  brokenFixes,
                  unread,
                  needsEslint,
                  handedBack,
                  invalidTsconfigs,
                  modules!,
                  new ForRulesAsFormats(boxed<ForRules>(formatter)),
                  inferred,
                  timing,
                  new InternerPerThreadAsIntern(atoms!),
                  memory!,
                ),
              );
              const file = options.printConfig;
              if (file !== null) {
                const fileName = file.length === 0 ? letters("__placeholder__.js") : file.bytes();
                const path = pinned(resolve(environment.cwd.bytes(), fromNative(fileName).bytes()));
                loader!.withName(dirname(path.bytes()));
                const loaded = caught((): Pinned<Loaded> => loader!.forDirectory(dirname(path.bytes())), ThrownFatal);
                if (!(loaded instanceof ThrownFatal) && loaded.flavor === Flavor.Oxlint) {
                  const printed = loaded.config.getOxlintPrintConfig();
                  writeJsonIndented(this.out.stdout, printed, 0);
                  this.out.stdout.push(10);
                  return this.out.moved();
                }
                if (!(loaded instanceof ThrownFatal) && file.length === 0) {
                  const flavor = loaded.flavor;
                  if (flavor === Flavor.Eslint || flavor === Flavor.EslintRc)
                    return rejectCommandLine(letters("Value for 'print-config' of type 'path' required."), environment);
                }
                if (loaded instanceof ThrownFatal) {
                  if (!(loaded instanceof ThrownFatal)) unreachable();
                  return this.fail(loaded.error.bytes());
                }
                const config = loader!.configOf(loaded, path.bytes());
                const resolvedConfig = config.kind === FileConfigKind.Matched ? config.value : null;
                this.out.stdout.become(print(resolvedConfig));
                this.out.stdout.push(10);
                // The printed config is the same whether a rule is built in or runs in JavaScript, so add a note.
                if (config.kind === FileConfigKind.Matched) {
                  const config2 = config.value;
                  const configuredJsRules = config2.jsRules.all();
                  const ids = pinned(new Vec<Bytes>());
                  for (const configuredJsRule of configuredJsRules) {
                    if (configuredJsRule.severity === Severity.Off) continue;
                    ids.push(configuredJsRule.configured.rule.id);
                  }
                  if (ids.length !== 0) {
                    const buf = pinned(new Buf());
                    let isFirst = true;
                    for (const id of ids.all()) {
                      if (!isFirst) buf.addShort(0x202cn, 2);
                      isFirst = false;
                      buf.add(id);
                    }
                    const out = this.out.stderr;
                    out.addText(tinted(environment.stderr.colors, c => `${c.blue}note${c.r}${c.d}:${c.r} these rules run in JavaScript: `));
                    addAsUtf8(out, buf.bytes());
                    out.addText(". All other rules are built in.\n");
                  }
                }
                return this.out.moved();
              }
              const phases = pinned(Phases.default());
              let linted: Linted | ThrownFatal;
              if (options.stdin) {
                const text = caught((): Pinned<Buf> => readStdin(), ThrownSysErrorError);
                if (!(text instanceof ThrownSysErrorError)) {
                  const result2 = caught((): Linted => this.lintText(loader!, context, text), ThrownFatal);
                  linted = result2;
                } else {
                  const error = text.error;
                  linted = new ThrownFatal(concat(letters("Cannot read standard input: "), describe(error).bytes()));
                }
              } else {
                const result = caught((): Linted => this.lintFiles(loader!, context, pool!, phases), ThrownFatal);
                linted = result;
              }
              const made = loader!.warnings.lock();
              let warnings: Pinned<Vec<Pinned<Buf>>>;
              try {
                warnings = pinned(made.unsynchronizedValue.taken());
              } finally {
                made.drop();
              }
              for (const warning of warnings.all()) {
                if (!!(isNative && options.silent)) continue;
                this.warn(warning.bytes());
              }
              const ignoredEslintConfig = pinned(loader!.getIgnoredEslintConfigsBelow());
              for (const item of ignoredEslintConfig.all()) {
                if (options.silent) continue;
                const [eslintPath, oxlintPath] = item;
                this.noteIgnoredConfig(eslintPath.bytes(), oxlintPath.bytes());
              }
              const withoutTypes = pinned(jsPlugins.rulesThatAskedForTypes());
              if (withoutTypes.length !== 0) {
                const rules = withoutTypes.all();
                const ids = pinned(new Vec<Bytes>());
                ids.reserve(rules.length);
                for (const rule of rules) ids.push(rule.id);
                const noun = ids.length === 1 ? letters(" rule") : letters(" rules");
                const string2 = String(ids.length);
                const buf = pinned(new Buf());
                let isFirst = true;
                for (const id of ids.all()) {
                  if (!isFirst) buf.addShort(0x202cn, 2);
                  isFirst = false;
                  buf.add(id);
                }
                const replacesPlugin = linter!.registry.replacesPlugin(letters("@typescript-eslint"));
                loader!.addUnsupported([bytesNear(string2), noun, DID_NOT_RUN, buf.bytes(), replacesPlugin ? NOTHING : USE_NATIVE_PLUGIN]);
              }
              {
                using made = handedBack.lock();
                const reasons = made.unsynchronizedValue.taken().all();
                for (const [reason, files] of reasons) {
                  // This only happens where no formatter is wired up, and means nothing to the user.
                  if (reason !== Reason.NoFormatter) {
                    const noun = files === 1 ? "file" : "files";
                    const text = reasonText(reason);
                    loader!.advise(Buf.ofText(`prettier/prettier ran in JavaScript for ${files} ${noun} because ${text}`));
                  }
                }
              }
              const brokenFixesMade = brokenFixes.lock();
              let broken: Pinned<Vec<[Pinned<Buf>, Pinned<Vec<RuleId>>]>>;
              try {
                broken = pinned(brokenFixesMade.unsynchronizedValue.taken());
              } finally {
                brokenFixesMade.drop();
              }
              mergeSortSliceBy<[Pinned<Buf>, Pinned<Vec<RuleId>>]>(
                broken.all(),
                (a: [Pinned<Buf>, Pinned<Vec<RuleId>>], b: [Pinned<Buf>, Pinned<Vec<RuleId>>]): int =>
                  orderOfBytes(a[0].bytes(), b[0].bytes()),
              );
              const bufs = broken.all();
              for (const [path, rules] of bufs) {
                const rules2 = mappedList<RuleId, Pinned<Buf>>(rules.all(), item => ruleIdToVec(item));
                const of = rules2.length === 0 ? NOTHING : letters(" from ");
                const buf = pinned(new Buf());
                let isFirst = true;
                for (const item of rules2.all()) {
                  if (!isFirst) buf.addShort(0x202cn, 2);
                  isFirst = false;
                  buf.add(item.bytes());
                }
                const buffer = pinned(relativeEscaped(environment.cwd.bytes(), fromNative(path.bytes()).bytes()));
                this.warn(
                  concat(
                    letters("Fixes"),
                    of,
                    buf.bytes(),
                    letters(" were not applied to "),
                    buffer.bytes(),
                    letters(" because they would cause a syntax error"),
                  ).bytes(),
                );
              }
              const results: Lasting<FileResult[]> = !(linted instanceof ThrownFatal) ? linted.results.all() : [];
              for (const warning of warningsAboutNotTypeChecked(context, results).all()) this.warn(warning.bytes());
              // With `--staged`, `--changed` or standard input, the user already knows that only a few files are linted.
              const withoutIncludeMade = withoutInclude.lock();
              let withoutInclude2: Pinned<Records<WithoutInclude>>;
              try {
                withoutInclude2 = pinned(withoutIncludeMade.unsynchronizedValue.taken());
              } finally {
                withoutIncludeMade.drop();
              }
              if (options.only !== null || options.stdin || options.silent) withoutInclude2.length = 0;
              withoutInclude2.retain(isOutOfProportion);
              for (const item of withoutInclude2.all()) {
                const seconds: number = Number(item.loadTime) / 1000000000;
                const x = seconds >= 1;
                let took: string;
                if (x) {
                  const how = Formatter.with(1879048224, null, 1);
                  took = `${how.number(shownFloat64(seconds, how.precision))}s`;
                } else {
                  const how = Formatter.with(1879048224, null, 0);
                  took = `${how.number(shownFloat64(seconds * 1000, how.precision))}ms`;
                }
                const path = item.configPath.bytes();
                const config = pinned(relativeEscaped(environment.cwd.bytes(), fromNative(path).bytes()));
                const path2 = item.example.bytes();
                const example = pinned(relativeEscaped(environment.cwd.bytes(), fromNative(path2).bytes()));
                let linted: Pinned<Buf>;
                if ((item.requestedFiles as usize) === 1) {
                  linted = example;
                } else {
                  const many = item.requestedFiles as usize;
                  linted = concat(
                    plural(many, letters("file"), letters("files")).bytes(),
                    letters(" ("),
                    example.bytes(),
                    letters(", ..)"),
                  );
                }
                // With an oxlint config the flag doesn't select the project.
                const orTheFlag = options.tsconfig !== null || isOxlint ? letters(".") : letters(" or pass --tsconfig.");
                this.warn(
                  concat(
                    letters("Loaded "),
                    plural(item.included, letters("file"), letters("files")).bytes(),
                    letters(" in "),
                    bytesNear(took),
                    letters(" to lint "),
                    linted.bytes(),
                    letters("\n  "),
                    config.bytes(),
                    letters(' has no "include", so it covers every file under it.'),
                    letters('\n  To speed this up, add "include" to it'),
                    orTheFlag,
                  ).bytes(),
                );
              }
              const skippedInCommentsMade = skippedInComments.lock();
              let inComments: Pinned<Vec<Bytes>>;
              try {
                inComments = pinned(skippedInCommentsMade.unsynchronizedValue.taken());
              } finally {
                skippedInCommentsMade.drop();
              }
              const notBuiltIn = pinned(NotBuiltIn.default());
              inComments.retain((it: Bytes): boolean => !notBuiltIn.recordFormattingRule(it));
              if (inComments.length !== 0) {
                mergeSortSliceBy<Bytes>(inComments.all(), (a: Bytes, b: Bytes): int => orderOfBytes(a, b));
                const noun = inComments.length === 1 ? letters(" rule enabled in a comment") : letters(" rules enabled in comments");
                // With no config file there's no plugin package these rules could come from, so skip the advice.
                const isNative = cwdConfig !== null && (cwdConfig.flavor as Flavor) === Flavor.BuiltIn;
                const string2 = String(inComments.length);
                const buf = pinned(new Buf());
                let isFirst = true;
                for (const inComment of inComments.all()) {
                  if (!isFirst) buf.addShort(0x202cn, 2);
                  isFirst = false;
                  buf.add(inComment);
                }
                loader!.addUnsupported([
                  bytesNear(string2),
                  noun,
                  letters(" did not run: "),
                  buf.bytes(),
                  isNative ? NOTHING : ENABLE_AT_LEAST,
                ]);
              }
              const unreadMade = unread.lock();
              let unread2: Pinned<Vec<Pinned<Buf>>>;
              try {
                unread2 = pinned(unreadMade.unsynchronizedValue.taken());
              } finally {
                unreadMade.drop();
              }
              if (unread2.length !== 0) {
                sortSliceUnstable_VecU8(unread2.all());
                unread2.dedup((x, y) => isSame(x.bytes(), y.bytes()));
                const noun = unread2.length === 1 ? FILE_WAS_NOT : FILES_WERE_NOT;
                const bufs = unread2.all();
                const count = Math.min(bufs.length, 3);
                const first = pinned(new Vec<Pinned<Buf>>());
                first.reserve(count);
                for (let i = 0; i < count; i++) first.push(relativeEscaped(environment.cwd.bytes(), bufs[i].bytes()));
                const string2 = String(unread2.length);
                const buf = pinned(new Buf());
                let isFirst = true;
                for (const item of first.all()) {
                  if (!isFirst) buf.addShort(0x202cn, 2);
                  isFirst = false;
                  buf.add(item.bytes());
                }
                loader!.addUnsupported([
                  bytesNear(string2),
                  noun,
                  buf.bytes(),
                  unread2.length > 3 ? letters(", ..") : NOTHING,
                  TO_LINT_WITH,
                ]);
              }
              const needsEslintMade = needsEslint.lock();
              let needsEslint2: Pinned<Vec<[Pinned<Buf>, Flavor]>>;
              try {
                needsEslint2 = pinned(needsEslintMade.unsynchronizedValue.taken());
              } finally {
                needsEslintMade.drop();
              }
              mergeSortSliceBy<[Pinned<Buf>, Flavor]>(needsEslint2.all(), (a: [Pinned<Buf>, Flavor], b: [Pinned<Buf>, Flavor]): int =>
                orderOfBytes(a[0].bytes(), b[0].bytes()),
              );
              // Each pass of `--fix` finds the same blocks.
              needsEslint2.dedup((x, y) => {
                const buffer = x[0];
                const buffer2 = y[0];
                return isSame(buffer.bytes(), buffer2.bytes()) && x[1] === y[1];
              });
              const bufs2 = needsEslint2.all();
              const first = pinned(new Vec<Pinned<Buf>>());
              for (const item of bufs2) {
                if ((item[1] === Flavor.Eslint) !== true) continue;
                first.push(item[0].clone());
              }
              notLinted(
                loader!,
                environment.cwd.bytes(),
                first.all(),
                [letters("it needs eslint, which is not installed"), letters("they need eslint, which is not installed")],
                letters("\n  Run bun add -d eslint"),
              );
              // An `.eslintrc` has no languages, so only a custom parser can read such a file.
              const bufs3 = needsEslint2.all();
              const vec = pinned(new Vec<Pinned<Buf>>());
              for (const item of bufs3) {
                if (((item[1] as Flavor) === Flavor.Eslint) !== false) continue;
                vec.push(item[0].clone());
              }
              notLinted(
                loader!,
                environment.cwd.bytes(),
                vec.all(),
                [
                  letters("the parser in your config only works with an eslint.config.js"),
                  letters("the parser in your config only works with an eslint.config.js"),
                ],
                NOTHING,
              );
              const seen = pinned(new Vec<Pinned<ResolvedConfig>>());
              const linteds: Lasting<Linted[]> = linted instanceof ThrownFatal ? [] : [linted];
              for (const part of linteds) {
                for (const result of part.results.all()) {
                  const linted = result.linted;
                  if (linted === null) continue;
                  const config = linted.config;
                  if (!seen.all().some(x => x === config)) {
                    seen.push(config);
                    notBuiltIn.add(config);
                  }
                }
              }
              const made2 = loader!.unsupported.lock();
              let unsupported: Pinned<Vec<Pinned<Buf>>>;
              try {
                unsupported = pinned(made2.unsynchronizedValue.taken());
              } finally {
                made2.drop();
              }
              if (options.allowUnsupported) {
                for (const line of unsupported.drainFrom(0)) this.warn(line.bytes());
              }
              const rejection = loader!.getRefused();
              if (rejection !== null) return this.rejectFlag(rejection);
              const mistake = loader!.getMistake();
              if (mistake !== null) {
                this.out.stderr.add(mistake);
                this.out.exitCode = 2;
                return this.out.moved();
              }
              if (linted instanceof ThrownFatal) {
                const error = linted.error;
                return this.fail(error.bytes());
              }
              const linted2 = linted as Linted;
              const { results: results2, files } = linted2;
              const listed = linted2.listed;
              const results3 = newUntilExit<Pinned<Records<FileResult>>>(results2);
              if (listed !== null) {
                for (const path of listed.all()) {
                  this.out.stdout.add(toNative(path).bytes());
                  this.out.stdout.push(10);
                }
                return this.out.moved();
              }
              // Rules that look at several files now revisit the files they have something to report in.
              const started = nanoseconds(true);
              const list = pinned(
                modules!.withComplete((count: usize, work: (a: usize) => void): void => {
                  pool!.forEach(count, 1, work);
                }),
              );
              const listBufs = list.all();
              const set = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
              for (const value of listBufs) set.insert(value);
              if (set.all.length !== 0) {
                const end = results3!.length;
                const at = pinned(new Vec<usize>());
                for (let item = 0; item < end; item++) {
                  const value = pinned(fromNative(results3!.room[item].path.bytes()));
                  if (!set.has(value)) continue;
                  at.push(item);
                }
                reversePart(at.room, 0, at.length);
                const all = at.all();
                const picked = mappedList<usize, Pinned<GuardedBy2<Pinned<FileResult> | null>>>(all, item =>
                  GuardedBy2.new<Pinned<FileResult> | null>(results3!.swapRemove(item)),
                );
                const failure = GuardedBy2.new<Pinned<Buf> | null>(null);
                pool!.forEach(picked.length, 1, (index: usize): void => {
                  using made = picked.room[index].lock();
                  const result = made.unsynchronizedValue;
                  if (result !== null) {
                    const result2 = failureOf(() => context.lintAgain(result), ThrownFatal);
                    if (result2 instanceof ThrownFatal) {
                      const error = result2.error;
                      using made = failure.lock();
                      if (made.unsynchronizedValue === null) made.unsynchronizedValue = error;
                      return;
                    }
                  }
                  return;
                });
                const error = failure.unsynchronizedValue;
                failure.unsynchronizedValue = null;
                if (error !== null) return this.fail(error.bytes());
                const x = results3!;
                for (const item of picked.all()) {
                  const old10 = item.unsynchronizedValue;
                  item.unsynchronizedValue = null;
                  if (old10 === null) continue;
                  x.push(old10);
                }
              }
              const more: number = Number(saturatingSubU64(nanoseconds(true), started)) / 1000000000;
              phases.linting += more;
              reportNotTypeChecked(context, results3!.all());
              // ESLint lints files one at a time, so it stops at the first path that throws. Threads race here, so pick the
              // first path to get the same error every time.
              const fileResults = results3!.all();
              let best: Pinned<FileResult> | null = null;
              for (const fileResult of fileResults) {
                if (fileResult.thrown === null) continue;
                best = best === null ? fileResult : orderUtf16(best.path.bytes(), fileResult.path.bytes()) > 0 ? fileResult : best;
              }
              const thrown = best !== null ? best.thrown : null;
              if (thrown !== null) return this.fail(thrown.bytes());
              let fixed: usize = 0;
              let fixes: usize = 0;
              // Printed after the report, which also covers all the other files.
              let notWritten: Pinned<Vec<Pinned<Buf>>> = new Vec<Pinned<Buf>>();
              const notStaged = pinned(new Vec<Pinned<Buf>>());
              if (options.fix) {
                const fileResults = results3!.all();
                const changed = pinned(new Vec<Pinned<FileResult>>());
                for (const fileResult of fileResults) {
                  if (!fileResult.isFixed) continue;
                  changed.push(fileResult);
                }
                const failures = GuardedBy.new<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>(new Vec<Pinned<Buf>>());
                const writtenPaths = GuardedBy.new<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>(new Vec<Pinned<Buf>>());
                const fixesWritten = only<u64>(0n);
                const writtenFiles = GuardedBy.default<Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>, HashSet<Pinned<Buf>, typeof OfBuf>>(() =>
                  HashSet.default<Pinned<Buf>, typeof OfBuf>(OfBuf),
                );
                pool!.forEach(changed.length, 1, (index: usize): void => {
                  const item = changed.room[index];
                  const text = item.textToWrite();
                  let done: true | ThrownVecU8;
                  if (text === null) {
                    // Never write an empty file instead. Fixes that delete everything produce an empty text, which is
                    // `Some` and gets saved.
                    done = new ThrownVecU8(Buf.ofText("the fixed code was lost. This is a bug in Bun."));
                  } else {
                    const result = failureOf(
                      () => writeAtomically(writtenFiles, environment.cwd.bytes(), item.path.bytes(), text),
                      ThrownVecU8,
                    );
                    done = result;
                  }
                  if (!(done instanceof ThrownVecU8)) {
                    {
                      using made = writtenPaths.lock();
                      made.unsynchronizedValue.push(fromNative(item.path.bytes()));
                    }
                    const old = Relaxed.add(fixesWritten, 0, u64(item.fixes));
                    return;
                  }
                  const why = done.error;
                  const line = pinned(concat(letters("Cannot write "), item.path.bytes(), letters(": "), why.bytes()));
                  using made = failures.lock();
                  made.unsynchronizedValue.push(line);
                });
                if (only4 !== null) {
                  const only2 = only4 as Pinned<DriverGitFiles>;
                  // See `Context.fixesFile`.
                  const fileResults = results3!.all();
                  const partlyStaged = pinned(new Vec<Pinned<Buf>>());
                  for (const fileResult of fileResults) {
                    if (!fileResult.messages.all().some(x => x.fix !== null && context.shouldFix(x))) continue;
                    const native = pinned(fromNative(fileResult.path.bytes()));
                    if (!only2.isPartlyStaged(native.bytes())) continue;
                    partlyStaged.push(native);
                  }
                  if (partlyStaged.length !== 0) notStaged.push(only2.partlyStagedError(partlyStaged.all(), "fixed"));
                  let buf: Pinned<Buf> | null;
                  try {
                    only2.stage(writtenPaths.getMut().all());
                    buf = null;
                  } catch (e) {
                    if (!(e instanceof ThrownFatal)) throw e;
                    buf = e.error;
                  }
                  if (buf !== null) notStaged.push(buf);
                }
                notWritten = pinned(failures.getMut().taken()) as Pinned<Vec<Pinned<Buf>>>;
                sortSliceUnstable_VecU8(notWritten.all());
                fixed = changed.length - notWritten.length;
                fixes = usizeOf(fixesWritten[0]);
              }
              let suppressed: Suppressed;
              if (options.stdin as boolean) {
                suppressed = Suppressed.default();
              } else {
                const result = caught((): Suppressed => this.applySuppressions(results3!.all(), isOxlint, isNative), ThrownFatal);
                if (!(result instanceof ThrownFatal)) {
                  const suppressed2 = result as Suppressed;
                  suppressed = suppressed2;
                } else {
                  return this.fail(result.error.bytes());
                }
              }
              for (const item of results3!.all()) {
                if (LintMessage.hideClaimed(item.messages)) item.counts.become(Counts.of(item.messages.all()));
              }
              const hasUnused = suppressed.hasUnused && !options.passOnUnprunedSuppressions;
              // oxlint reports these like problems, after every file's problems.
              const suppressionErrors2 = isOxlint ? suppressionErrors(hasUnused, suppressed.hasNew) : null;
              const counts = pinned(Counts.default());
              const fileResults2 = results3!.all();
              const fileResults3: Lasting<Pinned<FileResult>[]> = suppressionErrors2 !== null ? [suppressionErrors2] : [];
              for (const item of fileResults2) counts.add(item.counts.copy());
              for (const item of fileResults3) counts.add(item.counts.copy());
              if (options.quiet) {
                for (const item of results3!.all()) item.keepErrorsOnly();
                results3!.retain((it: Pinned<FileResult>): boolean => it.messages.length !== 0);
              }
              // The `options` of an `.oxlintrc.json` fill in what the command line doesn't set.
              let maxWarnings: i64;
              if (options.maxWarnings === -1n) {
                const x = cwdConfig !== null ? cwdConfig.maxWarnings : null;
                maxWarnings = x ?? -1n;
              } else {
                maxWarnings = options.maxWarnings as i64;
              }
              const deniesWarnings = options.denyWarnings || (cwdConfig !== null && cwdConfig.deniesWarnings);
              // Outside oxlint mode, `--deny-warnings` is `--max-warnings 0`.
              const maxWarnings2 = deniesWarnings && !isOxlint ? i64(0) : maxWarnings;
              const hasTooManyWarnings = maxWarnings2 >= 0n && i64(counts.warnings) > maxWarnings2;
              const failsOnProblems = counts.errors > 0 || hasTooManyWarnings || (deniesWarnings && counts.warnings > 0);
              // Only these two formats print files without problems.
              if (!(format === Format.Json || format === Format.JsonWithMetadata)) {
                results3!.retain((it: Pinned<FileResult>): boolean => it.messages.length !== 0);
              }
              if (results3!.all().every(x => isOrderedByBytes(x.path.bytes()))) {
                mergeSortSliceBy2(results3!.all(), (a: Pinned<FileResult>, b: Pinned<FileResult>): int =>
                  orderOfBytes(a.path.bytes(), b.path.bytes()),
                );
              } else {
                mergeSortSliceBy2(results3!.all(), (a: Pinned<FileResult>, b: Pinned<FileResult>): int =>
                  orderUtf16(a.path.bytes(), b.path.bytes()),
                );
              }
              const list2 = results3!;
              if (suppressionErrors2 !== null) list2.push(suppressionErrors2);
              // oxlint prints its parser's message without ESLint's `Parsing error: ` prefix.
              if (isOxlint) {
                for (const item of results3!.all()) {
                  for (const message of item.messages.all()) {
                    if (!isParseError(message)) continue;
                    message.message.cut(0, 15);
                  }
                }
              }
              // With `--silent`, oxlint's formats print what they print when there are no problems.
              if (isOxlint && options.silent) results3!.length = 0;
              const hasNoFiles = isOxlint && files === 0 && !options.stdin && !options.passOnNoPatterns && only4 === null;
              const started2 = nanoseconds(true);
              const withHelp = (fileResults: Pinned<FileResult>, only2: Lasting<RuleId[]>): Pinned<Vec<Pinned<LintMessage>>> =>
                context.withHelp(fileResults, only2);
              const color = options.color ?? environment.stdout.colors;
              const toTerminal = (environment.stdout.isTty as boolean) && options.outputFile === null;
              const help: ((a: Pinned<FileResult>, b: Lasting<RuleId[]>) => Pinned<Vec<Pinned<LintMessage>>>) | null =
                context.readsHelp && context.helpOnDemand ? withHelp : null;
              const links = color && toTerminal;
              let width: usize;
              if (toTerminal) {
                const winsize2 = fileWinsize(fileFrom(fdStdout()));
                width = winsize2 !== null ? winsize2.col : 0;
              } else {
                width = 0;
              }
              const colorOption = options.color;
              const maxWarningsExceeded: [i64, usize] | null = hasTooManyWarnings ? [maxWarnings2, counts.warnings] : null;
              const showsAll = options.all;
              const githubAnnotations = environment.isGithubAction && !isOxlint;
              const x = pinned(counts.copy());
              const updatedSuppressions = suppressed.updated;
              const loaded = cwdConfig !== null && isOxlint && !loader!.hasNestedConfigurations() ? cwdConfig : null;
              let rules: usize | null;
              if (loaded !== null) {
                const withTypes = (options.typeAware ?? configWantsTypes) === true;
                rules = loaded.config.oxlintNumberOfRules(linter!.registry, withTypes);
              } else {
                rules = null;
              }
              const run = new FormatOxlintRun(
                files,
                rules,
                pool!.threads,
                Number(saturatingSubU64(nanoseconds(true), this.began)) / 1000000000,
              );
              const meta = pinned(
                new DriverFormatMeta(
                  help,
                  environment.cwd.bytes(),
                  color,
                  links,
                  width,
                  colorOption,
                  maxWarningsExceeded,
                  /* found */ x.moved(),
                  /* fixed */ fixed,
                  updatedSuppressions,
                  showsAll,
                  githubAnnotations,
                  run,
                  isOxlint,
                  isNative,
                  pool!,
                  environment.version,
                ),
              );
              const output = hasNoFiles
                ? pinned(withoutFiles(format, meta, options.errorOnUnmatchedPattern))
                : (options.silent && !isOxlint) || (only4 !== null && files === 0 && formatIsHumanReadable(format))
                  ? pinned(new Buf())
                  : pinned(formatFormat(format, results3!.all(), meta));
              const annotations =
                hasNoFiles || options.silent
                  ? pinned(new Buf())
                  : pinned(driverFormatAnnotations(format, results3!.all(), meta, options.outputFile !== null));
              phases.formatting = Number(saturatingSubU64(nanoseconds(true), started2)) / 1000000000;
              const optionsFile = options.outputFile;
              if (optionsFile !== null) {
                const path = pinned(resolve(environment.cwd.bytes(), fromNative(optionsFile.bytes()).bytes()));
                if (kind(path.bytes()) === Kind.Directory)
                  return this.fail(concat(letters("Cannot write to output file path, it is a directory: "), optionsFile.bytes()).bytes());
                const result = failureOf(() => writeNew(environment.cwd.bytes(), path.bytes(), output.bytes()), ThrownVecU8);
                if (result instanceof ThrownVecU8) {
                  const why = result.error;
                  return this.fail(concat(letters("There was a problem writing the output file:\n"), why.bytes()).bytes());
                }
              } else if (output.length !== 0) {
                this.out.stdout.become(output);
                if (!formatIsOxlintOutput(format)) this.out.stdout.push(10);
              }
              if (annotations.length !== 0) {
                this.out.stdout.add(annotations.bytes());
                this.out.stdout.push(10);
              }
              if (!isOxlint && !options.silent && counts.errors === 0 && hasTooManyWarnings)
                this.error(tooManyWarnings(maxWarnings2).bytes());
              if (!options.silent) {
                const colors = environment.stderr.colors as boolean;
                writeFixed(this.out.stderr, colors, fixes, fixed);
              }
              if (only4 !== null && files === 0 && !options.silent) {
                const only2 = only4 as Pinned<DriverGitFiles>;
                const out = this.out.stderr;
                out.addText(only2.noFilesMessage("lint"));
                out.push(10);
              } else if (!isOxlint && !options.stdin && !options.silent) {
                write(
                  this.out.stderr,
                  environment.stderr.colors,
                  counts,
                  files,
                  0,
                  (Number(saturatingSubU64(nanoseconds(true), this.began)) / 1000000000) * 1000,
                );
              }
              // In a run that passes, advice is noise. `--doctor` always prints it.
              if (failsOnProblems && formatIsHumanReadable(format) && !options.quiet && !options.silent) {
                using made = loader!.advice.lock();
                for (const line of made.unsynchronizedValue.taken().all()) {
                  let x: true | null;
                  if (environment.stderr.colors as boolean) {
                    const out = this.out.stderr;
                    out.addText("\u001b[34mnote\u001b[0m\u001b[2m:\u001b[0m ");
                    addAsUtf8(out, line.bytes());
                    out.push(10);
                    x = true;
                  } else {
                    const out = this.out.stderr;
                    out.addShort(0x203a65746f6en, 6);
                    addAsUtf8(out, line.bytes());
                    out.push(10);
                    x = true;
                  }
                }
              }
              if (!failsOnProblems && formatIsHumanReadable(format)) notBuiltIn.aboutLayout.length = 0;
              const cursor = notBuiltIn.notes();
              while (!!cursor.has()) {
                const note = cursor.take();
                if (options.silent) continue;
                let x: true | null;
                if (environment.stderr.colors as boolean) {
                  const out = this.out.stderr;
                  out.addText("\u001b[34mnote\u001b[0m\u001b[2m:\u001b[0m ");
                  out.addText(note);
                  out.push(10);
                  x = true;
                } else {
                  const out = this.out.stderr;
                  out.addShort(0x203a65746f6en, 6);
                  out.addText(note);
                  out.push(10);
                  x = true;
                }
              }
              if (options.timing) this.writeTiming(timing, phases, pool!, jsPlugins.loading());
              for (const item of notStaged.all()) this.error(item.bytes());
              if (notWritten.length !== 0) {
                for (const item of notWritten.all()) this.failed(item.bytes());
                return this.out.moved();
              }
              if (notStaged.length !== 0) {
                this.out.exitCode = 2;
                return this.out.moved();
              }
              if (hasUnused && !isOxlint) {
                this.error(THERE_ARE_SUPPRESSIONS);
                this.out.exitCode = 2;
                return this.out.moved();
              }
              if (unsupported.length !== 0) {
                const bufs = unsupported.all();
                for (let at = 0; at < bufs.length; at++) {
                  const line = bufs[at];
                  if (at + 1 === unsupported.length) this.error(concat(line.bytes(), EVERYTHING_ELSE_WAS).bytes());
                  else this.error(line.bytes());
                }
                this.out.exitCode = 2;
                return this.out.moved();
              }
              // oxlint exits 0 once it has saved the suppressions file, even if problems remain.
              this.out.exitCode =
                options.exitOnFatalError && counts.fatalErrors > 0
                  ? 2
                  : isOxlint && options.suppressAll && !hasNoFiles
                    ? 0
                    : bitOf(failsOnProblems || (hasNoFiles && options.errorOnUnmatchedPattern));
              return this.out.moved();
            } finally {
              dropUntilExitSession(memory);
            }
          } finally {
            dropUntilExitVecSession(names3);
          }
        } finally {
          dropUntilExitLintGraphStore(store4);
        }
        unreachable();
      } finally {
        if (store2Lives) dropLintGraphStore(store2);
      }
      unreachable();
    } finally {
      if (storeLives) dropLintGraphStore(store);
    }
    unreachable();
  }

  /** Handles `eslint-suppressions.json` the way ESLint's `cli.execute` does. */
  applySuppressions(this: Pinned<Run>, results: Lasting<FileResult[]>, isOxlint: boolean, isNative: boolean): Suppressed {
    const options = this.options;
    const cwd = this.environment.cwd;
    const suppressionsLocation = options.suppressionsLocation;
    const location: Pinned<Buf> | null = suppressionsLocation !== null ? fromNative(suppressionsLocation.bytes()) : null;
    const default_: Bytes = isOxlint ? OXLINT_FILE_NAME : DEFAULT_FILE_NAME;
    // One file serves runs from any directory in the project, so its paths are relative to bunfig.toml's directory.
    // If no location is configured, the nearest file between the working directory and that directory is used, and
    // its paths are relative to its own directory. With an ESLint or oxlint config, a new file is created where
    // that tool would look for it.
    const project = pinned(options.bunfigBaseDirectory(cwd.bytes()));
    let start: Pinned<Buf>;
    if (location !== null && options.suppressionsLocationIsFromFlag) {
      start = cwd.clone();
    } else if (location !== null) {
      start = project;
    } else {
      let next: Bytes | null = cwd.bytes();
      const next2 = (): Bytes | null => {
        const current = next;
        if (current === null) return null;
        const parent = dirname(current);
        next = parent.length < current.length ? parent : null;
        return current;
      };
      let found: Bytes | null = null;
      for (let item = next2(); item !== null; item = next2()) {
        if (!startsWith(item, project.bytes())) break;
        if (isFile(join(item, default_).bytes())) {
          found = item;
          break;
        }
      }
      start = found !== null ? Buf.of(found) : isNative ? project.clone() : cwd.clone();
    }
    const path = location !== null ? pinned(resolve(cwd.bytes(), location.bytes())) : pinned(resolve(start.bytes(), default_));
    const writes = options.suppressAll || options.suppressRule !== null;
    const exists = isFile(path.bytes());
    if (location !== null && !exists && !writes)
      throw new ThrownFatal(
        Buf.ofText("The suppressions file does not exist. Please run the command with `--suppress-all` or `--suppress-rule` to create it."),
      );
    if (!writes && !options.pruneSuppressions && !exists) return Suppressed.default();
    const updated: boolean | null = writes || (options.pruneSuppressions && exists) ? exists : null;
    const suppressed = pinned(suppressionsLoad(path.bytes()));
    if (writes) {
      const suppressRule = options.suppressRule;
      suppressionsSuppress(suppressed, results, start.bytes(), suppressRule !== null ? suppressRule.all() : null, isOxlint);
      suppressionsSave(suppressed, start.bytes(), path.bytes());
    }
    const unused = pinned(suppressionsApply(suppressed, results, start.bytes(), isOxlint));
    if (options.pruneSuppressions) {
      suppressionsPrune(suppressed, unused, start.bytes());
      suppressionsSave(suppressed, start.bytes(), path.bytes());
      return new Suppressed(false, false, updated);
    }
    return new Suppressed(
      !suppressionsIsEmpty(unused),
      isOxlint &&
        !writes &&
        results.some(x => {
          return x.messages.all().some(x => x.severity === Severity.Error && ruleOf(x, true) !== null);
        }),
      updated,
    );
  }

  writeTiming(this: Pinned<Run>, timing: Pinned<Timing>, phases: Pinned<Phases>, pool: Pool, loading: Pinned<Loading>): void {
    const how = Formatter.with(1879048224, null, 1);
    const how2 = Formatter.with(1879048224, null, 1);
    const how3 = Formatter.with(1879048224, null, 1);
    const how4 = Formatter.with(1879048224, null, 1);
    const how5 = Formatter.with(1879048224, null, 1);
    const how6 = Formatter.with(1879048224, null, 1);
    const how7 = Formatter.with(1879048224, null, 1);
    const how8 = Formatter.with(1879048224, null, 1);
    const out = this.out.stderr;
    out.addShort(0x203a6c6c61772020n, 8);
    out.addText(how.number(shownFloat64(phases.discovery * 1000, how.precision)));
    out.addText("ms finding files and configs, ");
    out.addText(how2.number(shownFloat64(phases.checking * 1000, how2.precision)));
    out.addText("ms type checking and linting, ");
    out.addText(how3.number(shownFloat64(phases.linting * 1000, how3.precision)));
    out.addText("ms linting without types, ");
    out.addText(how4.number(shownFloat64(phases.formatting * 1000, how4.precision)));
    out.addText("ms formatting, ");
    out.addText(how5.number(shownFloat64((Number(saturatingSubU64(nanoseconds(true), this.began)) / 1000000000) * 1000, how5.precision)));
    out.addText("ms total, ");
    out.addDigits(pool.threads);
    out.addText(" threads\n  all threads: ");
    out.addText(how6.number(shownFloat64(Number(timing.readAt[0]) / 1000000, how6.precision)));
    out.addText("ms reading, ");
    out.addText(how7.number(shownFloat64(Number(timing.parseAt[0]) / 1000000, how7.precision)));
    out.addText("ms parsing and binding, ");
    out.addText(how8.number(shownFloat64(Number(timing.rulesAt[0]) / 1000000, how8.precision)));
    out.addText("ms in rules\n");
    const how9 = Formatter.with(1879048224, null, 1);
    const how10 = Formatter.with(1879048224, null, 1);
    const out2 = this.out.stderr;
    out2.addText("  JavaScript: ");
    out2.addDigits(loading.realms);
    out2.addText(" engines loaded ");
    out2.addText(String(loading.modules));
    out2.addText(" modules, ");
    out2.addText(how9.number(shownFloat64(Number(loading.bytes) / 1000000, how9.precision)));
    out2.addText(" MB of source, in ");
    out2.addText(how10.number(shownFloat64(loading.milliseconds, how10.precision)));
    out2.addShort(0x736dn, 2);
    const all = loading.needConfigFile.all();
    for (let i = 0; i < all.length; i++) {
      const plugin = all[i];
      const before = i === 0 ? "; loaded the whole config file for " : ", ";
      const out = this.out.stderr;
      out.addText(before);
      addAsUtf8(out, plugin);
    }
    if (loading.lintedByEslint > 0n) {
      const out = this.out.stderr;
      out.addText("; the eslint package linted ");
      out.addText(String(loading.lintedByEslint));
      out.addShort(0x73656c696620n, 6);
    }
    const sizes = loading.sizes;
    if (sizes[0] >= 1) {
      const [most, freed] = sizes;
      const most2: number = most / 1000000;
      const how11 = Formatter.with(1879048224, null, 0);
      const out = this.out.stderr;
      out.addShort(0x206b616570203bn, 7);
      out.addText(how11.number(shownFloat64(most2, how11.precision)));
      out.addShort(0x424d20n, 3);
      if (freed > 0) {
        const out = this.out.stderr;
        out.addText(", engines freed to save memory: ");
        out.addDigits(freed);
      }
    }
    this.out.stderr.push(10);
    // A valid file that falls back to the error-recovering parser is a bug in the fast parser.
    const counts = COUNTS;
    const out3 = this.out.stderr;
    out3.addText("  fast parser: ");
    out3.addText(String(counts.parsedAt[0]));
    out3.addShort(0x73656c696620n, 6);
    for (let i = 0; i < 18; i++) {
      const why = SEMA_PARSER_REJECTION_ALL_AT_HAND[i];
      const count = counts.refused[i];
      if (count !== 0n) {
        const formatter = new Formatter();
        rejectionFmt(why, formatter);
        const out = this.out.stderr;
        out.addText(", fell back (");
        out.addText(formatter.text);
        out.addShort(0x203a29n, 3);
        out.addText(String(count));
      }
    }
    const withoutFilter = timing.withoutFilterAt[0];
    const out4 = this.out.stderr;
    out4.addText("\n  linted without the name filter: ");
    out4.addText(String(withoutFilter));
    out4.addShort(0xa73656c696620n, 7);
  }
}

/** Facts to report about the suppressions file. */
class Suppressed implements Value {
  constructor(
    /** It has unused suppressions. */
    readonly hasUnused: boolean,
    /** There are errors from rules it doesn't list. Only oxlint reports that. */
    readonly hasNew: boolean,
    /** Set if this run saved it. `Some(true)` if it already existed. */
    readonly updated: boolean | null,
  ) {}

  static default(): Suppressed {
    return new Suppressed(false, false, null);
  }
}

class Linted implements Value {
  constructor(
    readonly results: Pinned<Records<FileResult>>,
    readonly files: usize,
    /** `--list-files` */
    readonly listed: Pinned<Vec<Pinned<Buf>>> | null,
  ) {}
}

/**
 * Rules that `bun lint` leaves out on purpose but that the linted files' configs or comments turn on: deprecated
 * formatting rules, whose job `bun fmt` does, and plugins with no rules here, whose rules oxlint's `categories` turn
 * on without naming them. Every format prints a note that they didn't run. The formats for people only mention the
 * formatting rules if the run fails.
 */
class NotBuiltIn implements Value {
  constructor(
    /** `formattingRule` */
    readonly aboutLayout: Inline<Pinned<Vec<string>>>,
    /** `ResolvedConfig.pluginsWithoutRules` */
    readonly plugins: Inline<Pinned<Vec<string>>>,
  ) {}

  static default(): NotBuiltIn {
    "use inline";
    return new NotBuiltIn(new Vec<string>(), new Vec<string>());
  }

  /** Records the rule `id`, which a comment turns on, if it's such a rule. Returns whether it is. */
  recordFormattingRule(this: Pinned<NotBuiltIn>, id: Bytes): boolean {
    "use inline";
    const rule = registryFormattingRule(id);
    if (rule !== null) this.aboutLayout.push(rule[0]);
    return rule !== null;
  }

  add(this: Pinned<NotBuiltIn>, config: Pinned<ResolvedConfig>): void {
    for (const formattingRule of config.formattingRules.all()) {
      if (formattingRule.severity === Severity.Off) continue;
      this.aboutLayout.push(formattingRule.rule[0]);
    }
    for (const pluginsWithoutRule of config.pluginsWithoutRules.all()) this.plugins.push(pluginPrefix(pluginsWithoutRule));
  }

  notes(this: Pinned<NotBuiltIn>): Pulled<string> {
    const self = this;
    const all: Lasting<Pinned<Vec<string>>[]> = [self.aboutLayout, self.plugins];
    for (const names of all) {
      sortPart(names.room, 0, names.length, (x, y) => orderOfTexts(x, y));
      names.dedup((x, y) => x === y);
    }
    let aboutLayout: string | null;
    if (self.aboutLayout.length === 0) {
      aboutLayout = null;
    } else if (self.aboutLayout.length === 1) {
      const one = self.aboutLayout.room[0];
      aboutLayout = `1 deprecated formatting rule did not run: ${one}\n  Use bun fmt instead.`;
    } else {
      const all = self.aboutLayout.all();
      aboutLayout = `${all.length} deprecated formatting rules did not run: ${subarray(all, 0, Math.min(all.length, 3)).join(", ")}${all.length > 3 ? ", .." : ""}\n  Use bun fmt instead.`;
    }
    const aboutLayout2 = aboutLayout;
    let plugins: string | null;
    if (self.plugins.length === 0) {
      plugins = null;
    } else if (self.plugins.length === 1) {
      const one = self.plugins.room[0];
      plugins = `bun lint has no "${one}" rules, so none of them ran\n  Remove "${one}" from "plugins".`;
    } else {
      plugins = `bun lint has no "${self.plugins.all().join('" or "')}" rules, so none of them ran\n  Remove them from "plugins".`;
    }
    const plugins2 = plugins;
    return new Pulled<string>(
      [],
      (function* (): Generator<string> {
        for (const item of [aboutLayout2, plugins2] as const) {
          if (item === null) continue;
          yield item;
        }
      })(),
    );
  }
}

/** How long each phase of a run took, in seconds. */
class Phases implements Value {
  constructor(
    public discovery: number,
    /** Type checking, plus linting the files that need types. */
    public checking: number,
    public linting: number,
    public formatting: number,
  ) {}

  static default(): Phases {
    return new Phases(/* discovery */ 0, /* checking */ 0, /* linting */ 0, /* formatting */ 0);
  }
}

/**
 * Tells the user that the files at `paths` weren't linted. `because` is the reason, worded for one file and for
 * several.
 */
function notLinted(loader: Pinned<Loader>, cwd: Bytes, paths: Lasting<Pinned<Buf>[]>, because: [Bytes, Bytes], hint: Bytes): void {
  if (paths.length === 0) return;
  const isSingle = paths.length === 1;
  // The extensions, most frequent first, and the first few files.
  const kinds = pinned(new Vec<[Bytes, usize]>());
  for (const path of paths) {
    const name = basename(path.bytes());
    const dot = immutableLastIndexOfChar(name, ch(".")) ?? 0;
    const all = kinds.all();
    let kind: One<[Bytes, usize]> | null = null;
    for (let i = 0; i < all.length; i++) {
      if (isSame(all[i][0], cut(name, dot))) {
        kind = oneOf(all, i);
        break;
      }
    }
    if (kind !== null) kind[0] = [kind[0][0], kind[0][1] + 1];
    else kinds.push([cut(name, dot), 1]);
  }
  sortSliceByKey<[Bytes, usize], usize>(kinds.all(), it => it[1], reverseUsizeCmp);
  const all = kinds.all();
  const kinds2 = pinned(new Vec<Pinned<Buf>>());
  kinds2.reserve(all.length);
  for (const item of all) {
    kinds2.push(concat(bytesNear(`${item[1]} *`), escaped(item[0]).bytes()));
  }
  const count = Math.min(paths.length, 3);
  const first = pinned(new Vec<Pinned<Buf>>());
  first.reserve(count);
  for (let i = 0; i < count; i++) first.push(relativeEscaped(cwd, paths[i].bytes()));
  const string2 = String(paths.length);
  const bytes = isSingle ? letters(" file was") : letters(" files were");
  const at22 = at2(because, bitOf(!isSingle));
  const buf = pinned(new Buf());
  let isFirst = true;
  for (const item of kinds2.all()) {
    if (!isFirst) buf.addShort(0x202cn, 2);
    isFirst = false;
    buf.add(item.bytes());
  }
  const buf2 = pinned(new Buf());
  let isFirst2 = true;
  for (const item of first.all()) {
    if (!isFirst2) buf2.addShort(0x202cn, 2);
    isFirst2 = false;
    buf2.add(item.bytes());
  }
  loader.addUnsupported([
    bytesNear(string2),
    bytes,
    letters(" not linted because "),
    at22,
    letters(" ("),
    buf.bytes(),
    letters("): "),
    buf2.bytes(),
    paths.length > 3 ? letters(", ..") : NOTHING,
    hint,
  ]);
}

function warnAboutCircularFixes(loader: Pinned<Loader>, path: Bytes): void {
  loader.warn([letters("Circular fixes detected while fixing "), escaped(toNative(Buf.of(path)).bytes()).bytes(), IT_IS_LIKELY]);
}

/** The outcome for a command line that can't be parsed. `message` is the error. */
export function rejectCommandLine(message: Bytes, environment: Pinned<Environment>): Outcome {
  const run = pinned(
    new Run(
      Options.default(),
      environment,
      Outcome.default(),
      /* began */ nanoseconds(true),
      /* emulatesOxlint */ null,
      /* modules */ null,
    ),
  );
  const out = pinned(run.reject(message));
  out.stderr.addText(
    tinted(environment.stderr.colors, c => `${c.blue}note${c.r}${c.d}:${c.r} run 'bun lint --help' for more information\n`),
  );
  return out.moved();
}

/** Runs `bun lint`. The caller handles `options.help` and `options.cwd`. */
export function runRun(options: Pinned<Options>, environment: Pinned<Environment>): Outcome {
  const options2 = pinned(options.clone());
  const loaded = failureOf(() => options2.loadPipes(environment.cwd.bytes()), ThrownVecU8);
  if (options2.doctor) {
    return watching(environment, (environment2, modules) => {
      const modules2: Pinned<GuardedBy<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>> | null = modules;
      const run = pinned(
        new Run(options2, environment2, Outcome.default(), /* began */ nanoseconds(true), /* emulatesOxlint */ null, modules2),
      );
      const outcome: Pinned<Outcome> = !(loaded instanceof ThrownVecU8) ? run.execute() : run.rejectFlag(loaded.error.bytes());
      return outcome;
    });
  }
  const modules: Pinned<GuardedBy<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>> | null = null as Pinned<
    GuardedBy<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>
  > | null;
  const run = pinned(new Run(options2, environment, Outcome.default(), /* began */ nanoseconds(true), /* emulatesOxlint */ null, modules));
  const outcome: Pinned<Outcome> = !(loaded instanceof ThrownVecU8) ? run.execute() : run.rejectFlag(loaded.error.bytes());
  return outcome.moved();
}
