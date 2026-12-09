"use on demand";
import { Buf, charIn, utf8Of, zeros } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isSame, isText, lower, startsWithText } from "../../rust/bytes.ts";
import { Ref, failureOf, holdsFor } from "../../rust/core.ts";
import { Formatter, Tints, displayed, formatted, numberRound, shownFloat64, stripSuffixOfText, tinted } from "../../rust/formatting.ts";
import { asUtf8, isSameInAnyCase } from "../../rust/highway.ts";
import { i64OfFloat } from "../../rust/integers.ts";
import { type Aim, ToRef, aim, aimed } from "../../rust/pointers.ts";
import { restoreStdio } from "../../rust/testing.ts";
import { beginOnce, endOnce, makeOnce } from "../../rust/threads.ts";
import { only, pinned } from "../../rust/vec.ts";
import { Wide } from "../../rust/wide.ts";
import { addressOfElement, catchUp, ch, i64, int, latin1, letters, storeLatin1, u64, wrapI64 } from "dough";
import { FormatterAsWrite_2, bunSysRead, bunSysWriteAllToStdio } from "../ahead.ts";
import { coreutilsErrorMapGet } from "./comptime-string-map.ts";
import { ENABLE_LOGS, IS_MAC, IS_NATIVE } from "./env.ts";
import {
  AGENT,
  BUN_DEBUG_ALL,
  BUN_DEBUG_QUIET_LOGS,
  CI,
  CLAUDECODE,
  COLORTERM,
  FORCE_COLOR,
  GITHUB_ACTIONS,
  NO_COLOR,
  REPL_ID,
  RUNNER_DEBUG,
  TERM,
  TERM_PROGRAM,
  TMUX,
} from "./env-var.ts";
import { type CoreError, ErrorTag, ThrownErrorError, errorName as bunCoreErrorErrorName } from "./error.ts";
import {
  EscapeControlCharsWriter,
  EscapeControlCharsWriterAsWrite_2,
  type NewOutOfRangeFormatter,
  escapeControlCharsMultilineFmt,
  u8sTypeName,
} from "./fmt.ts";
import { isPanicking } from "./global.ts";
import { contains } from "./string/immutable.ts";
import {
  type ArgvIter,
  FD_INVALID,
  type Fd,
  NS_PER_MS,
  argv as bunCoreUtilArgv,
  argvIntoIter,
  fdStderr,
  fdStdin,
  mutexLock_Unit,
  newRacyCell,
  racyCellGet,
  zStrFromSliceWithNul,
} from "./util.ts";
import { ANSI_RESET, colorForBytes } from "../bun-output-tags/index.ts";
import "../common/traits.ts";
import { Write } from "../model/core/fmt.ts";
import { errorWriter, errorWriterBuffered, flush, rawWriter, stdioTtyFlag, writer, writerBuffered } from "../model/core/output.ts";
import { getenvZAnyCase, newOnce } from "../model/core/util.ts";
import type { Writer } from "../model/core/util/io.ts";
import { LocalKey } from "../model/std/thread/local.ts";
import type { SysErrorError } from "../sys/error.ts";
import "../tar/error.ts";

class AdapterAsWrite_2 extends Write {
  constructor(readonly it: Aim<i32>) {
    super();
  }

  writeStr(a: string): true | null {
    const lent = new Ref<i32>(aimed(this.it));
    const result = adapterWriteStr(lent, a);
    aim<i32>(this.it, lent.value);
    return result;
  }

  writeChar(a: u32): true | null {
    const lent = new Ref<i32>(aimed(this.it));
    const result = adapterWriteStr(lent, utf8Of(a));
    aim<i32>(this.it, lent.value);
    return result;
  }

  writeFmt(a: string): true | null {
    const lent = new Ref<i32>(aimed(this.it));
    const result = adapterWriteStr(lent, a);
    aim<i32>(this.it, lent.value);
    return result;
  }
}

const DISABLE_INSIDE_LOG_AT_FIRST: int = 0;

let DISABLE_INSIDE_LOG_HERE: PerThread<Pinned<LocalKey<int>> | null> = null;

function DISABLE_INSIDE_LOG(): Pinned<LocalKey<int>> {
  return (DISABLE_INSIDE_LOG_HERE ??= pinned(new LocalKey<int>(DISABLE_INSIDE_LOG_AT_FIRST)));
}

const SOURCE_SET_AT_FIRST: boolean = false;

let SOURCE_SET_HERE: PerThread<Pinned<LocalKey<boolean>> | null> = null;

function SOURCE_SET(): Pinned<LocalKey<boolean>> {
  return (SOURCE_SET_HERE ??= pinned(new LocalKey<boolean>(SOURCE_SET_AT_FIRST)));
}

/**
 * Opaque file handle. Replaces `File` in this crate.
 * repr matches `File` (transparent over a single Fd).
 */
export type File = i32;

export function fileStderr(): File {
  return fdStderr();
}

/** Write all bytes (best-effort: errors are swallowed). Progress.rs uses this. */
function fileWriteAll(self: File, bytes: Bytes): void {
  "use inline";
  failureOf(() => bunSysWriteAllToStdio(self, bytes), ThrownErrorError);
}

export function fileWrite(self: File, bytes: Bytes): usize {
  "use inline";
  fileWriteAll(self, bytes);
  return bytes.length;
}

export function fileWriteFmt(self: File, args: string): void {
  "use inline";
  new AdapterAsWrite_2(new ToRef<i32>(new Ref<i32>(self))).writeStr(args);
}

type Adapter = i32;

function adapterWriteStr(self: Ref<Adapter>, s: string): true | null {
  failureOf(() => fileWriteAll(self.value, bytesOf(s)), ThrownErrorError);
  return true;
}

export function fileFrom(fd: Fd): File {
  return fd;
}

/** `bun.argv` — process argv as borrowed byte slices. Owned by the process. */
function argv(): Pinned<ArgvIter> {
  "use inline";
  // Delegates to the canonical `argv()` which reads the raw
  // `(argc,argv)` captured by `init_argv` in `main` (musl-safe) and falls
  // back to `std::env::args_os()` for tests/tools.
  return argvIntoIter(bunCoreUtilArgv());
}

/**
 * `bun.Output.debugWarn` — yellow `debug warn:` prefix to stderr in debug
 * builds, through the Bun output sink (so colour/redirect logic applies),
 * followed by an explicit flush.
 *
 * Function form takes a single `PrettyFmtInput` payload — callers pass
 * `format_args!("template {}", x)` (the dominant convention across the
 * codebase) or a bare `&str`. The payload is rendered first, then
 * `<tag>`-rewritten. For the compile-time-literal fast path use the macro form.
 */
export function debugWarn(payload: string): void {
  if (IS_MAC) {
    const buf = pinned(argumentsIntoPrettyBufPrettyFmtInput(payload, enableAnsiColorsStderr()));
    printTintedTo(Destination.Stderr, c => `${c.yellow}debug warn${c.r}${c.d}:${c.r} ${formatted(f => prettyBufFmt(buf, f))}\n`);
    flush();
  }
}

export function restore(): void {
  restoreStdio();
}

const STDERR_STREAM: Lasting<i32[]> = only<i32>(FD_INVALID);

const STDOUT_STREAM: Lasting<i32[]> = only<i32>(FD_INVALID);

const STDOUT_STREAM_SET: Lasting<boolean[]> = only<boolean>(false);

function sourceIsNoColor(): boolean {
  "use inline";
  // Parsed bool, default false. NO_COLOR=0 → false.
  return NO_COLOR.get() ?? false;
}

function sourceGetForceColorDepth(): ColorDepth | null {
  const forceColor = FORCE_COLOR.get();
  if (forceColor === null) return null;
  // Supported by Node.js, if set will ignore NO_COLOR.
  // - "0" to indicate no color support
  // - "1", "true", or "" to indicate 16-color support
  // - "2" to indicate 256-color support
  // - "3" to indicate 16 million-color support
  switch (forceColor) {
    case 0n:
      return ColorDepth.None;
    case 1n:
      return ColorDepth.C16;
    case 2n:
      return ColorDepth.C256;
    default:
      return ColorDepth.C16m;
  }
}

function sourceIsForceColor(): boolean {
  "use inline";
  return (sourceGetForceColorDepth() ?? ColorDepth.None) !== ColorDepth.None;
}

export function sourceColorDepth(): ColorDepth {
  makeOnce(LAZY_COLOR_DEPTH, 0, () => computeColorDepth());
  catchUp();
  return LAZY_COLOR_DEPTH[0]!;
}

export function sourceSetInit(stdout: File, stderr: File): void {
  const localkey = SOURCE_SET();
  localkey.value = true;
  if (!STDOUT_STREAM_SET[0]) {
    STDOUT_STREAM_SET[0] = true;
    const isStdoutTty = stdioTtyFlag(1);
    if (isStdoutTty) {
      let result: true | ThrownOutputStreamDescriptor;
      try {
        let isSet = false;
        const turn = beginOnce(addressOfElement(STDOUT_DESCRIPTOR_TYPE, 0));
        try {
          if (STDOUT_DESCRIPTOR_TYPE[0] === null) {
            STDOUT_DESCRIPTOR_TYPE[0] = OutputStreamDescriptor.Terminal;
            isSet = true;
          }
        } finally {
          endOnce(turn);
        }
        const result2 = isSet || new ThrownOutputStreamDescriptor(OutputStreamDescriptor.Terminal);
        if (result2 instanceof ThrownOutputStreamDescriptor) throw result2;
        result = result2;
      } catch (e) {
        if (!(e instanceof ThrownOutputStreamDescriptor)) throw e;
        result = e;
      }
    }
    const isStderrTty = stdioTtyFlag(2);
    if (isStderrTty) {
      let result: true | ThrownOutputStreamDescriptor;
      try {
        let isSet = false;
        const turn = beginOnce(addressOfElement(STDERR_DESCRIPTOR_TYPE, 0));
        try {
          if (STDERR_DESCRIPTOR_TYPE[0] === null) {
            STDERR_DESCRIPTOR_TYPE[0] = OutputStreamDescriptor.Terminal;
            isSet = true;
          }
        } finally {
          endOnce(turn);
        }
        const result2 = isSet || new ThrownOutputStreamDescriptor(OutputStreamDescriptor.Terminal);
        if (result2 instanceof ThrownOutputStreamDescriptor) throw result2;
        result = result2;
      } catch (e) {
        if (!(e instanceof ThrownOutputStreamDescriptor)) throw e;
        result = e;
      }
    }
    // FORCE_COLOR and NO_COLOR override both streams; otherwise each stream uses its own isatty result.
    let enableColor: boolean | null = null;
    if (sourceIsForceColor()) enableColor = true;
    else if (sourceIsNoColor()) enableColor = false;
    const given = enableColor ?? isStdoutTty;
    ENABLE_ANSI_COLORS_STDOUT[0] = given;
    const given2 = enableColor ?? isStderrTty;
    ENABLE_ANSI_COLORS_STDERR[0] = given2;
    STDOUT_STREAM[0] = stdout;
    STDERR_STREAM[0] = stderr;
  }
}

export const enum ColorDepth {
  None,
  C16,
  C256,
  C16m,
}

const LAZY_COLOR_DEPTH: Lasting<(ColorDepth | null)[]> = only<ColorDepth | null>(newOnce<ColorDepth>());

function computeColorDepth(): ColorDepth {
  const depth = sourceGetForceColorDepth();
  if (depth !== null) return depth;
  if (sourceIsNoColor()) return ColorDepth.None;
  const term = TERM.get() ?? NOTHING;
  if (isText(term, "dumb")) return ColorDepth.None;
  // tmux supports 24-bit color since 2.2 (2016); Node also reports 16m here.
  if (TMUX.get() !== null) return ColorDepth.C16m;
  if (CI.get() !== null) return ColorDepth.C16;
  const termProgram = TERM_PROGRAM.get();
  if (termProgram !== null) {
    for (const program of [USE_16M[0], USE_16M[1], USE_16M[2], USE_16M[3], USE_16M[4]] as const) {
      if (isSame(termProgram, program)) return ColorDepth.C16m;
    }
  }
  let hasColorTermSet: boolean = false;
  const colorTerm = COLORTERM.get();
  if (colorTerm !== null) {
    if (isText(colorTerm, "truecolor") || isText(colorTerm, "24bit")) return ColorDepth.C16m;
    hasColorTermSet = true;
  }
  if (term.length !== 0) {
    if (startsWithText(term, "xterm-256")) return ColorDepth.C256;
    for (const [name, depth] of PAIRS) if (isSame(term, name)) return depth;
    if (
      contains(term, letters("con")) ||
      contains(term, letters("ansi")) ||
      contains(term, letters("rxvt")) ||
      contains(term, letters("color")) ||
      contains(term, letters("linux")) ||
      contains(term, letters("vt100")) ||
      contains(term, letters("xterm")) ||
      contains(term, letters("screen"))
    )
      return ColorDepth.C16;
  }
  if (hasColorTermSet) return ColorDepth.C16;
  return ColorDepth.None;
}

const USE_16M: [Bytes, Bytes, Bytes, Bytes, Bytes] = [
  letters("ghostty"),
  letters("MacTerm"),
  letters("WezTerm"),
  letters("HyperTerm"),
  letters("iTerm.app"),
];

const PAIRS: Lasting<[Bytes, ColorDepth][]> = [
  [letters("st"), ColorDepth.C16],
  [letters("hurd"), ColorDepth.C16],
  [letters("eterm"), ColorDepth.C16],
  [letters("gnome"), ColorDepth.C16],
  [letters("kterm"), ColorDepth.C16],
  [letters("mosh"), ColorDepth.C16m],
  [letters("putty"), ColorDepth.C16],
  [letters("cons25"), ColorDepth.C16],
  [letters("cygwin"), ColorDepth.C16],
  [letters("dtterm"), ColorDepth.C16],
  [letters("mlterm"), ColorDepth.C16],
  [letters("console"), ColorDepth.C16],
  [letters("jfbterm"), ColorDepth.C16],
  [letters("konsole"), ColorDepth.C16],
  [letters("terminator"), ColorDepth.C16m],
  [letters("xterm-ghostty"), ColorDepth.C16m],
  [letters("rxvt-unicode-24bit"), ColorDepth.C16m],
];

export const enum OutputStreamDescriptor {
  Unknown,
  Terminal,
}

export const ENABLE_ANSI_COLORS_STDERR: Lasting<boolean[]> = only<boolean>(IS_NATIVE);

export const ENABLE_ANSI_COLORS_STDOUT: Lasting<boolean[]> = only<boolean>(IS_NATIVE);

const ENABLE_BUFFERING: Lasting<boolean[]> = only<boolean>(IS_NATIVE);

const IS_VERBOSE: Lasting<boolean[]> = only<boolean>(false);

export const IS_GITHUB_ACTION: Lasting<boolean[]> = only<boolean>(false);

const STDERR_DESCRIPTOR_TYPE: Lasting<(OutputStreamDescriptor | null)[]> = only<OutputStreamDescriptor | null>(
  newOnce<OutputStreamDescriptor>(),
);

const STDOUT_DESCRIPTOR_TYPE: Lasting<(OutputStreamDescriptor | null)[]> = only<OutputStreamDescriptor | null>(
  newOnce<OutputStreamDescriptor>(),
);

/** Safe getter for the stderr descriptor type. */
export function stderrDescriptorType(): OutputStreamDescriptor {
  "use inline";
  const isSet = STDERR_DESCRIPTOR_TYPE[0] !== null;
  catchUp();
  return isSet ? STDERR_DESCRIPTOR_TYPE[0]! : OutputStreamDescriptor.Unknown;
}

/** Safe getter for the stdout descriptor type. */
export function stdoutDescriptorType(): OutputStreamDescriptor {
  "use inline";
  const isSet = STDOUT_DESCRIPTOR_TYPE[0] !== null;
  catchUp();
  return isSet ? STDOUT_DESCRIPTOR_TYPE[0]! : OutputStreamDescriptor.Unknown;
}

export function isStdoutTty(): boolean {
  return stdioTtyFlag(1);
}

export function isStdinTty(): boolean {
  return stdioTtyFlag(0);
}

export function isStderrTty(): boolean {
  return stdioTtyFlag(2);
}

export function isGithubAction(): boolean {
  "use inline";
  // Do not print github annotations for AI agents because that wastes the context window.
  if (GITHUB_ACTIONS.get() ?? false) return !isAiAgent();
  return false;
}

export function isAiAgent(): boolean {
  makeOnce(ONCE, 0, () => {
    const given = evaluate();
    VALUE[0] = given;
    return true;
  });
  catchUp();
  return VALUE[0];
}

const VALUE: Lasting<boolean[]> = only<boolean>(false);

const ONCE: Lasting<(true | null)[]> = only<true | null>(null);

function evaluate(): boolean {
  const env = AGENT.get();
  if (env !== null) return isText(env, "1");
  if (isVerbose()) return false;
  // Claude Code.
  if (CLAUDECODE.get() ?? false) return true;
  // Replit.
  if (REPL_ID.get() ?? false) return true;
  // Other agents we'd like to detect, but which do not appear to set
  // any identifying environment variables: Gemini, Codex, Cursor
  // Background Agents. Add checks here if they ever grow one.
  return false;
}

export function setIsVerbose(verbose: boolean): void {
  IS_VERBOSE[0] = verbose;
}

export function isVerbose(): boolean {
  "use inline";
  // Set by Github Actions when a workflow is run using debug mode.
  return IS_VERBOSE[0] || (RUNNER_DEBUG.get() ?? false);
}

export function enableBuffering(): void {
  "use inline";
  if (IS_NATIVE) ENABLE_BUFFERING[0] = true;
}

class EnableBufferingScope implements Value {
  constructor(public prevBuffering: boolean) {}

  static init(): Pinned<EnableBufferingScope> {
    "use inline";
    const prevBuffering = ENABLE_BUFFERING[0];
    ENABLE_BUFFERING[0] = true;
    return new EnableBufferingScope(prevBuffering);
  }

  /** Does not call Output.flush(). */
  drop(this: Pinned<EnableBufferingScope>): void {
    "use inline";
    const given = this.prevBuffering;
    ENABLE_BUFFERING[0] = given;
  }

  [Symbol.dispose](this: Pinned<EnableBufferingScope>): void {
    "use inline";
    this.drop();
  }
}

export function enableBufferingScope(): Pinned<EnableBufferingScope> {
  "use inline";
  return EnableBufferingScope.init();
}

export function disableBuffering(): void {
  "use inline";
  flush();
  if (IS_NATIVE) ENABLE_BUFFERING[0] = false;
}

/**
 * RAII: `disableBuffering()` now, `enableBuffering()` on drop. Used
 * around child-process exec where the child writes directly to inherited
 * stdio and Bun's buffer must not interleave.
 */
class DisableBufferingScope implements Value {
  unused: u8 = 0;

  static init(): Pinned<DisableBufferingScope> {
    "use inline";
    disableBuffering();
    return new DisableBufferingScope();
  }

  drop(this: Pinned<DisableBufferingScope>): void {
    "use inline";
    enableBuffering();
  }

  [Symbol.dispose](this: Pinned<DisableBufferingScope>): void {
    "use inline";
    this.drop();
  }
}

export function disableBufferingScope(): Pinned<DisableBufferingScope> {
  "use inline";
  return DisableBufferingScope.init();
}

export function resetTerminalAll(): void {
  // Reached from `reloadProcess`, which any thread may call. A thread that
  // never ran `Source.configure_thread` has no file descriptors to write to.
  const localkey = SOURCE_SET();
  if (!localkey.value) return;
  if (ENABLE_ANSI_COLORS_STDERR[0]) {
    let result: true | ThrownErrorError;
    try {
      errorWriter().writeAll(letters("\u001b[2J\u001b[3J\u001b[H"));
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      result = e;
    }
  }
  if (ENABLE_ANSI_COLORS_STDOUT[0]) {
    let result: true | ThrownErrorError;
    try {
      writer().writeAll(letters("\u001b[2J\u001b[3J\u001b[H"));
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      result = e;
    }
  }
}

/**
 * RAII guard that calls `flush` on `Drop`.
 *
 * Hold one of these across a scope with early returns to guarantee buffered
 * stdout/stderr is drained on every exit path.
 */
class FlushGuard implements Value {
  unused: u8 = 0;

  drop(this: Pinned<FlushGuard>): void {
    "use inline";
    flush();
  }

  [Symbol.dispose](this: Pinned<FlushGuard>): void {
    "use inline";
    this.drop();
  }
}

/**
 * Returns a guard that flushes buffered stdout & stderr when it goes out of
 * scope.
 */
export function flushGuard(): Pinned<FlushGuard> {
  return new FlushGuard();
}

export class ElapsedFormatter implements Value {
  constructor(
    readonly colors: boolean,
    readonly durationNs: u64,
  ) {}

  fmt(w: Formatter): true | null {
    const ms: number = Number(this.durationNs) / Number(NS_PER_MS);
    if (this.durationNs <= 0x989680n) {
      if (this.colors) {
        const how = Formatter.with(805306400, null, 2);
        w.add(`\u001b[0m\u001b[2m[${how.number(shownFloat64(ms, how.precision))}ms\u001b[0m\u001b[2m]\u001b[0m`);
        return true;
      }
      const how = Formatter.with(805306400, null, 2);
      w.add(`[${how.number(shownFloat64(ms, how.precision))}ms]`);
      return true;
    }
    if (this.durationNs >= 0x1dcd65000n) {
      if (this.colors) {
        const how = Formatter.with(805306400, null, 2);
        w.add(`\u001b[0m\u001b[2m[\u001b[0m\u001b[33m${how.number(shownFloat64(ms, how.precision))}ms\u001b[0m\u001b[2m]\u001b[0m`);
        return true;
      }
      const how = Formatter.with(805306400, null, 2);
      w.add(`[${how.number(shownFloat64(ms, how.precision))}ms]`);
      return true;
    }
    if (this.colors) {
      const how = Formatter.with(805306400, null, 2);
      w.add(`\u001b[0m\u001b[2m[\u001b[1m${how.number(shownFloat64(ms, how.precision))}ms\u001b[0m\u001b[2m]\u001b[0m`);
      return true;
    }
    const how = Formatter.with(805306400, null, 2);
    w.add(`[${how.number(shownFloat64(ms, how.precision))}ms]`);
    return true;
  }
}

/** What `printElapsed` prints, for a caller that formats into a buffer. */
export class Elapsed implements Value {
  constructor(
    readonly colors: boolean,
    readonly ms: number,
  ) {}

  fmt(w: Formatter): true | null {
    const { colors, ms } = this;
    const i64OfFloat2 = i64OfFloat(numberRound(+ms));
    if (i64OfFloat2 >= 0n && i64OfFloat2 <= 1500n) {
      if (colors) {
        const how = Formatter.with(805306400, null, 2);
        w.add(`\u001b[0m\u001b[2m[\u001b[1m${how.number(shownFloat64(ms, how.precision))}ms\u001b[0m\u001b[2m]\u001b[0m`);
        return true;
      }
      const how = Formatter.with(805306400, null, 2);
      w.add(`[${how.number(shownFloat64(ms, how.precision))}ms]`);
      return true;
    }
    if (colors) {
      const how = Formatter.with(805306400, null, 2);
      w.add(`\u001b[0m\u001b[2m[\u001b[1m${how.number(shownFloat64(ms / 1000, how.precision))}s\u001b[0m\u001b[2m]\u001b[0m`);
      return true;
    }
    const how = Formatter.with(805306400, null, 2);
    w.add(`[${how.number(shownFloat64(ms / 1000, how.precision))}s]`);
    return true;
  }
}

export function printElapsed(elapsed: number): void {
  const i64OfFloat2 = i64OfFloat(numberRound(+elapsed));
  if (i64OfFloat2 >= 0n && i64OfFloat2 <= 1500n) {
    if (enableColorFor(Destination.Stderr)) {
      const how = Formatter.with(805306400, null, 2);
      printTo(
        Destination.Stderr,
        `\u001b[0m\u001b[2m[\u001b[1m${how.number(shownFloat64(elapsed, how.precision))}ms\u001b[0m\u001b[2m]\u001b[0m`,
      );
      return;
    }
    const how = Formatter.with(805306400, null, 2);
    printTo(Destination.Stderr, `[${how.number(shownFloat64(elapsed, how.precision))}ms]`);
    return;
  }
  const p: number = elapsed / 1000;
  if (enableColorFor(Destination.Stderr)) {
    const how = Formatter.with(805306400, null, 2);
    printTo(Destination.Stderr, `\u001b[0m\u001b[2m[\u001b[1m${how.number(shownFloat64(p, how.precision))}s\u001b[0m\u001b[2m]\u001b[0m`);
    return;
  }
  const how = Formatter.with(805306400, null, 2);
  printTo(Destination.Stderr, `[${how.number(shownFloat64(p, how.precision))}s]`);
}

function printElapsedStdout(elapsed: number): void {
  const i64OfFloat2 = i64OfFloat(numberRound(+elapsed));
  if (i64OfFloat2 >= 0n && i64OfFloat2 <= 1500n) {
    if (enableColorFor(Destination.Stdout)) {
      const how = Formatter.with(805306400, null, 2);
      printTo(
        Destination.Stdout,
        `\u001b[0m\u001b[2m[\u001b[1m${how.number(shownFloat64(elapsed, how.precision))}ms\u001b[0m\u001b[2m]\u001b[0m`,
      );
      return;
    }
    const how = Formatter.with(805306400, null, 2);
    printTo(Destination.Stdout, `[${how.number(shownFloat64(elapsed, how.precision))}ms]`);
    return;
  }
  const p: number = elapsed / 1000;
  if (enableColorFor(Destination.Stdout)) {
    const how = Formatter.with(805306400, null, 2);
    printTo(Destination.Stdout, `\u001b[0m\u001b[2m[\u001b[1m${how.number(shownFloat64(p, how.precision))}s\u001b[0m\u001b[2m]\u001b[0m`);
    return;
  }
  const how = Formatter.with(805306400, null, 2);
  printTo(Destination.Stdout, `[${how.number(shownFloat64(p, how.precision))}s]`);
}

export function printElapsedStdoutTrim(elapsed: number): void {
  const i64OfFloat2 = i64OfFloat(numberRound(+elapsed));
  if (i64OfFloat2 >= 0n && i64OfFloat2 <= 1500n) {
    if (enableColorFor(Destination.Stdout)) {
      const how = Formatter.with(536870944, null, null);
      printTo(
        Destination.Stdout,
        `\u001b[0m\u001b[2m[\u001b[1m${how.number(shownFloat64(elapsed, how.precision))}ms\u001b[0m\u001b[2m]\u001b[0m`,
      );
      return;
    }
    const how = Formatter.with(536870944, null, null);
    printTo(Destination.Stdout, `[${how.number(shownFloat64(elapsed, how.precision))}ms]`);
    return;
  }
  const p: number = elapsed / 1000;
  if (enableColorFor(Destination.Stdout)) {
    const how = Formatter.with(536870944, null, null);
    printTo(Destination.Stdout, `\u001b[0m\u001b[2m[\u001b[1m${how.number(shownFloat64(p, how.precision))}s\u001b[0m\u001b[2m]\u001b[0m`);
    return;
  }
  const how = Formatter.with(536870944, null, null);
  printTo(Destination.Stdout, `[${how.number(shownFloat64(p, how.precision))}s]`);
}

export function printStartEnd(start: Wide, end: Wide): void {
  "use inline";
  const elapsed: i64 = wrapI64(end.sub(start).low) / wrapI64(NS_PER_MS);
  printElapsed(Number(elapsed));
}

export function printStartEndStdout(start: Wide, end: Wide): void {
  "use inline";
  const elapsed: i64 = wrapI64(end.sub(start).low) / wrapI64(NS_PER_MS);
  printElapsedStdout(Number(elapsed));
}

/** Pick the active writer for `dest`, honoring `enableBuffering`. */
function destWriter(dest: Destination): Pinned<Writer> {
  "use alone";
  "use among threads";
  const x = ENABLE_BUFFERING[0];
  if (dest === Destination.Stdout && x) return writerBuffered();
  if (dest === Destination.Stdout && !x) return writer();
  if (dest === Destination.Stderr && x) return errorWriterBuffered();
  return errorWriter();
}

/** Single shared write path for pre-formatted bytes. */
function writeBytes(dest: Destination, bytes: Bytes): void {
  "use noinline";
  let result: true | ThrownErrorError;
  try {
    destWriter(dest).writeAll(bytes);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    result = e;
  }
}

/** Single shared write path for what is still to be formatted. */
function writeArgs(dest: Destination, args: string): void {
  "use noinline";
  let result: true | ThrownErrorError;
  try {
    destWriter(dest).print(args);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    result = e;
  }
}

export function printTo(dest: Destination, args: string): void {
  "use inline";
  // wasm32 is not built yet; output is dropped.
  // PERF: `fmt::Arguments.asStr()` returns Some only when there are no
  // interpolations, giving a single `writeBytes(dest, str)` fast path per
  // such call site.
  if (args !== null) {
    writeBytes(dest, bytesOf(args));
    return;
  }
  // There's not much we can do if this errors. Especially if it's something like BrokenPipe.
  writeArgs(dest, args);
}

export function printTintedTo(dest: Destination, write: (c: Tints) => string): void {
  "use inline";
  printTo(dest, tinted(enableColorFor(dest), write));
}

export function print(args: string): void {
  "use inline";
  printTo(Destination.Stdout, args);
}

/** Bytes to stdout exactly as given (no UTF-8 replacement), through the same writer `print` uses. */
export function printBytes(bytes: Bytes): void {
  writeBytes(Destination.Stdout, bytes);
}

/** `bun.Output.println(fmt, args)` — `print()` with a trailing newline. */
export function println(args: string): void {
  "use inline";
  printTo(Destination.Stdout, args);
  writeBytes(Destination.Stdout, letters("\n"));
}

/**
 * Default visibility of a [`ScopedLogger`]: whether it emits without
 * `BUN_DEBUG_${TAG}=1` set.
 */
export const enum Visibility {
  /** Hide logs for this scope by default. */
  Hidden,
  /** Show logs for this scope by default. */
  Visible,
}

/** Runtime state for one scoped logger. One static instance per `declare_scope!`. */
export class ScopedLogger implements Value {
  readonly reallyDisableAt: Inline<Lasting<boolean[]>, 1>;

  get reallyDisable(): boolean {
    return this.reallyDisableAt[0];
  }

  set reallyDisable(x: boolean) {
    this.reallyDisableAt[0] = x;
  }

  readonly isVisibleOnceAt: Inline<Lasting<(true | null)[]>, 1>;

  get isVisibleOnce(): true | null {
    return this.isVisibleOnceAt[0];
  }

  set isVisibleOnce(x: true | null) {
    this.isVisibleOnceAt[0] = x;
  }

  constructor(
    readonly tagname: string,
    reallyDisable: boolean,
    isVisibleOnce: true | null,
  ) {
    this.reallyDisableAt = [reallyDisable];
    this.isVisibleOnceAt = [isVisibleOnce];
  }

  static new(tagname: string, visibility: Visibility): Pinned<ScopedLogger> {
    return new ScopedLogger(tagname, visibility === Visibility.Hidden, null);
  }

  evaluateIsVisible(this: Pinned<ScopedLogger>): void {
    // BUN_DEBUG_<tagname> — tag length is uncapped, so size the buffer
    // from the tag instead of a fixed `[u8; 64]`.
    const tag = bytesOf(this.tagname);
    const keyLen = len(letters("BUN_DEBUG_"), 10) + tag.length;
    const envKey = pinned(Buf.filled(keyLen + 1, 0));
    // +1 NUL
    storeLatin1(envKey.room, 0, "BUN_DEBUG_");
    envKey.room.set(tag, len(letters("BUN_DEBUG_"), 10));
    const key: Bytes = zStrFromSliceWithNul(envKey.bytes());
    const val: Bytes | null = getenvZAnyCase(key);
    if (val !== null) {
      const given = isText(val, "0");
      this.reallyDisableAt[0] = given;
      return;
    }
    const val2: boolean | null = BUN_DEBUG_ALL.get();
    if (val2 !== null) {
      const given = !val2;
      this.reallyDisableAt[0] = given;
      return;
    }
    const val3: boolean | null = BUN_DEBUG_QUIET_LOGS.get();
    if (val3 !== null) {
      const given = this.reallyDisableAt[0] || val3;
      this.reallyDisableAt[0] = given;
      return;
    }
    const flag = pinned(Buf.filled(len(letters("--debug-"), 8) + tag.length, 0));
    // --debug-<tagname> / --debug-all
    storeLatin1(flag.room, 0, "--debug-");
    flag.room.set(tag, len(letters("--debug-"), 8));
    const flagSlice = flag.bytes();
    const iterator: Pinned<ArgvIter> = argv();
    for (let arg: Bytes | null = iterator.next(); arg !== null; arg = iterator.next()) {
      if (isSameInAnyCase(arg, flagSlice, true) || isSameInAnyCase(arg, letters("--debug-all"), true)) {
        this.reallyDisableAt[0] = false;
        break;
      }
    }
  }

  isVisible(this: Pinned<ScopedLogger>): boolean {
    if (!ENABLE_LOGS) return false;
    makeOnce(this.isVisibleOnceAt, 0, () => {
      this.evaluateIsVisible();
      return true;
    });
    catchUp();
    return !this.reallyDisableAt[0];
  }

  /**
   * Debug-only logs which should not appear in release mode
   * To enable a specific log at runtime, set the environment variable
   *   BUN_DEBUG_${TAG} to 1
   * For example, to enable the "foo" log, set the environment variable
   *   BUN_DEBUG_foo=1
   * To enable all logs, set the environment variable
   *   BUN_DEBUG_ALL=1
   */
  log(this: Pinned<ScopedLogger>, args: string): void {
    "use noinline";
    if (!ENABLE_LOGS) return;
    const localkey = SOURCE_SET();
    if (!localkey.value) return;
    const localkey2 = DISABLE_INSIDE_LOG();
    if (localkey2.value > 0) return;
    // MOVE_DOWN: bun_crash_handler::is_panicking → bun_core (move-in pass).
    if (isPanicking()) return;
    using guard = DisableGuard.new();
    if (!this.isVisible()) return;
    // Format the whole line first, then hand it to the fd in one write,
    // so lines from other scopes and threads cannot land inside it.
    // `LineBuffer` never fails; an `Err` here is a `Display` impl that
    // gave up, and the line keeps what it produced.
    const line = LineBuffer.new();
    line.writeStr(args);
    const fd = scopedFd();
    mutexLock_Unit(true);
    if (failureOf(() => bunSysWriteAllToStdio(fd, line.asBytes()), ThrownErrorError) instanceof ThrownErrorError) {
      // Write failure → disable scope.
      this.reallyDisableAt[0] = true;
    }
  }
}

export function _LowerTagFmt(self: string, f: Formatter): true | null {
  for (let next: usize = 0; next < self.length;) {
    const at: usize = next;
    const found = charIn(self, at);
    next = at + found[1];
    const c = found[0];
    f.add(utf8Of(lower(c)));
  }
  return true;
}

export function up(n: usize): void {
  "use inline";
  print(`\u001b[${n}A`);
}

export function clearToEnd(): void {
  "use inline";
  print("\u001b[0J");
}

function colorMapGet(name: Bytes): string | null {
  "use inline";
  return colorForBytes(name);
}

/**
 * Write to stdout with `<tag>` color expansion.
 * Function form: performs the `<tag>` → ANSI rewrite at runtime on the rendered
 * payload (using stdout's colour state). Prefer the `pretty!` macro for literal
 * templates so the rewrite happens at compile time.
 *
 * `inline(always)`: with plain `#[inline]` the `<core::fmt::Arguments>`
 * monomorphization materializes once in `bun_runtime` and every other crate's
 * single startup-banner call jumps to that island, dragging a cold .text page
 * into the install/no-op fault-around set. Forcing the body into each caller
 * keeps it next to the call site (and the body is two calls — cheap).
 */
export function pretty(payload: string, intoPrettyBuf: (self: string, isEnabled: boolean) => Buf): void {
  "use inline";
  const buf = pinned(intoPrettyBuf(payload, enableAnsiColorsStdout()));
  writeBytes(Destination.Stdout, buf.bytes());
}

/**
 * `bun.Output.prettyln(fmt, args)` — `pretty()` with a trailing newline.
 * Function form: performs the `<tag>` → ANSI rewrite at runtime on the rendered
 * payload and appends `\n` if the result does not already end in one.
 * Prefer the `prettyln!` macro for literal templates.
 * `inline(always)` for the same .text-layout reason as `pretty`.
 */
export function prettyln(payload: string): void {
  "use inline";
  const buf = pinned(argumentsIntoPrettyBufPrettyFmtInput(payload, enableAnsiColorsStdout()));
  writeBytes(Destination.Stdout, buf.bytes());
  if (!(buf.length > 0 && buf.room[buf.length - 1] === 10)) writeBytes(Destination.Stdout, letters("\n"));
}

export function strIntoPrettyBuf(self: string, isEnabled: boolean): Buf {
  return prettyFmtRuntime(bytesOf(self), isEnabled);
}

export function argumentsIntoPrettyBufPrettyFmtInput(self: string, isEnabled: boolean): Buf {
  "use inline";
  const rendered = `${self}`;
  // Render the `Arguments` first, then rewrite `<tag>` markers.
  return prettyFmtRuntime(bytesOf(rendered), isEnabled);
}

/**
 * `Output.prettyFmt` — runtime `<tag>` → ANSI rewrite. Const-generic
 * `ENABLE_ANSI_COLORS` lets callers do
 * `Output::pretty_fmt::<ENABLE_ANSI_COLORS>("…")`.
 *
 * For a runtime bool (e.g. from `enableAnsiColorsStderr()`), see
 * `prettyFmtRt`.
 */
export function prettyFmt<ENABLE_ANSI_COLORS extends Exact<boolean>>(
  input: string,
  enableAnsiColors: ENABLE_ANSI_COLORS,
  intoPrettyBuf: (self: string, isEnabled: boolean) => Buf,
): Buf {
  "use inline";
  return intoPrettyBuf(input, enableAnsiColors);
}

/**
 * Runtime-bool form of `prettyFmt` for call sites that don't have a
 * const-generic colour flag (crash handler, dynamic templates).
 */
export function prettyFmtRt(input: string, isEnabled: boolean): Buf {
  return strIntoPrettyBuf(input, isEnabled);
}

export function prettyBufAsRef_1473(self: Pinned<Buf>): Bytes {
  return self.bytes();
}

function prettyBufAsRef_1479(self: Pinned<Buf>): string {
  return latin1(self.bytes());
}

export function prettyBufFmt(self: Pinned<Buf>, f: Formatter): true | null {
  "use inline";
  f.add(prettyBufAsRef_1479(self));
  return true;
}

function len<N extends Exact<number>>(self: Bytes, n: N): usize {
  return n;
}

/**
 * Substitute `{}` / `{s}` / `{d}` / `{any}` / `{f}` placeholders in `template`
 * with successive entries from `args`. `{{` / `}}` are emitted as literal
 * braces. The spec inside any other `{...}` is ignored.
 */
function substituteTemplate(template: Bytes, args: Lasting<string[]>, f: Write): true | null {
  let i: usize = 0;
  let argi: usize = 0;
  while (i < template.length) {
    const b = template[i];
    if (b === ch("{")) {
      if (i + 1 < template.length && template[i + 1] === ch("{")) {
        if (f.writeStr("{") === null) return null;
        i += 2;
        continue;
      }
      // Find closing '}'.
      let j: usize = i + 1;
      while (j < template.length && template[j] !== ch("}")) j++;
      if (j < template.length) {
        // Only the template colors a message, so control characters in a value are escaped.
        const value: Gc<Ref<Pinned<EscapeControlCharsWriter>>> = new Ref<Pinned<EscapeControlCharsWriter>>(
          new EscapeControlCharsWriter(f, true),
        );
        if (argi < args.length && new EscapeControlCharsWriterAsWrite_2(value.value).writeFmt(args[argi++]) === null) return null;
        i = j + 1;
        continue;
      }
    } else if (b === ch("}") && i + 1 < template.length && template[i + 1] === ch("}")) {
      if (f.writeStr("}") === null) return null;
      i += 2;
      continue;
    }
    // Literal run: copy raw bytes verbatim up to the next brace, no UTF-8
    // processing. Templates are not required to be valid UTF-8; the bytes
    // pass through to the sink unchanged.
    let j: usize = i + 1;
    while (j < template.length && template[j] !== ch("{") && template[j] !== ch("}")) j++;
    const run = template.subarray(i, j);
    if (f.writeStr(latin1(run)) === null) return null;
    i = j;
  }
  return true;
}

/** `Display` adapter pairing a runtime template with its arguments. */
class TemplateDisplay implements Value {
  constructor(
    readonly template: Pinned<Buf>,
    readonly args: Lasting<string[]>,
  ) {}

  fmt(f: Formatter): true | null {
    "use inline";
    return substituteTemplate(this.template.bytes(), this.args, new FormatterAsWrite_2(f));
  }
}

/**
 * Runtime `<tag>` → ANSI rewrite *with* a positional-argument tuple
 * substituted at each `{}` / `{s}` / `{d}` placeholder. Returns a `Display`
 * impl so callers can `write!(w, "{}", pretty_fmt_args(fmt, true, &(a, b)))`.
 *
 * Port of `Output.prettyFmt` + `print` fused for the dynamic-template case
 * (crash_handler builds the template at runtime).
 */
function prettyFmtArgs(fmt: string, isEnabled: boolean, args: Lasting<string[]>): TemplateDisplay {
  "use inline";
  return new TemplateDisplay(prettyFmtRuntime(bytesOf(fmt), isEnabled), args);
}

/**
 * Runtime `<tag>` → ANSI rewriter, used for testing the proc-macro and for
 * the rare dynamic case.
 *
 * Colour table lives in `bun_output_tags`; the state machine is kept duplicated
 * vs `rewrite` because the two intentionally diverge in the
 * `{` arm (proc-macro rewrites specs `{s}`→`{}`; this side copies braces
 * verbatim) and on unknown tags (proc-macro errors; this side emits `""`).
 */
export function prettyFmtRuntime(fmt: Bytes, isEnabled: boolean): Buf {
  const out = pinned(new Buf(fmt.length * 4));
  let i: usize = 0;
  while (i < fmt.length) {
    switch (fmt[i]) {
      case ch("\\"):
        i++;
        if (i < fmt.length) {
          const item = fmt[i];
          if (item === ch("<") || item === ch(">")) {
            out.push(fmt[i]);
            i++;
          } else {
            out.push(ch("\\"));
            out.push(fmt[i]);
            i++;
          }
        }
        break;
      case ch(">"):
        i++;
        break;
      case ch("{"):
        while (i < fmt.length && fmt[i] !== ch("}")) {
          out.push(fmt[i]);
          i++;
        }
        break;
      case ch("<"): {
        i++;
        let isReset: boolean = i < fmt.length && fmt[i] === ch("/");
        if (isReset) i++;
        const start = i;
        while (i < fmt.length && fmt[i] !== ch(">")) i++;
        const colorName = fmt.subarray(start, i);
        const lit = colorMapGet(colorName);
        let colorStr: string;
        if (lit !== null) {
          colorStr = lit;
        } else if (isText(colorName, "r")) {
          isReset = true;
          // Unknown tag: the `prettyFmt!` proc-macro rejects
          // this at its call sites; this runtime path drops the
          // tag.
          colorStr = "";
        } else {
          colorStr = "";
        }
        if (isEnabled) out.add(isReset ? bytesOf(ANSI_RESET) : bytesOf(colorStr));
        break;
      }
      default:
        out.push(fmt[i]);
        i++;
    }
  }
  return out.moved();
}

export function enableColorFor(dest: Destination): boolean {
  "use inline";
  if (dest === Destination.Stdout) return ENABLE_ANSI_COLORS_STDOUT[0];
  return ENABLE_ANSI_COLORS_STDERR[0];
}

/**
 * Exposed for the `scopedLog!` macro so it can pick the colored / plain
 * branch *before* building `format_args!` (single arg evaluation).
 */
export function scopedUseAnsi(): boolean {
  "use inline";
  return ENABLE_ANSI_COLORS_STDOUT[0] && holdsFor(SOURCE_SET(), localkey => localkey.value) && SCOPED_FD[0] === rawWriter();
}

/** Argument shape accepted by `command`/`commandOut`. */
export const enum CommandArgvKind {
  List,
  Single,
}
export type CommandArgv =
  | { readonly kind: CommandArgvKind.List; readonly value: Lasting<Bytes[]> }
  | { readonly kind: CommandArgvKind.Single; readonly value: Bytes };

function printCommand(argv: CommandArgv, destination: Destination): void {
  const printf = (args: string): void => {
    printTo(destination, args);
  };
  if (argv.kind === CommandArgvKind.List) {
    const argv2 = argv.value;
    if (destination === Destination.Stdout) {
      printTintedTo(Destination.Stdout, c => `${c.r}${c.d}${c.magenta}$${c.r} ${c.d}${c.b}`);
    } else if (enableColorFor(Destination.Stderr)) {
      printTo(Destination.Stderr, "\u001b[0m\u001b[2m\u001b[35m$\u001b[0m \u001b[2m\u001b[1m");
    } else {
      printTo(Destination.Stderr, "$ ");
    }
    printf(formatted(f => escapeControlCharsMultilineFmt(argv2[0], f)));
    if (argv2.length > 1) {
      for (let i = 1; i < argv2.length; i++) {
        const arg = argv2[i];
        printf(` ${formatted(f => escapeControlCharsMultilineFmt(arg, f))}`);
      }
    }
    if (destination === Destination.Stdout) {
      printTintedTo(Destination.Stdout, c => `${c.r}\n`);
    } else if (enableColorFor(Destination.Stderr)) {
      printTo(Destination.Stderr, "\u001b[0m\n");
    } else {
      printTo(Destination.Stderr, "\n");
    }
  } else {
    const argv2 = argv.value;
    if (destination === Destination.Stdout) {
      const p = argv2;
      printTintedTo(
        Destination.Stdout,
        c => `${c.r}${c.d}${c.magenta}$${c.r} ${c.d}${c.b}${formatted(f => escapeControlCharsMultilineFmt(p, f))}${c.r}\n`,
      );
    } else {
      const p = argv2;
      printTintedTo(
        Destination.Stderr,
        c => `${c.r}${c.d}${c.magenta}$${c.r} ${c.d}${c.b}${formatted(f => escapeControlCharsMultilineFmt(p, f))}${c.r}\n`,
      );
    }
  }
  flush();
}

export function commandOut(argv: CommandArgv): void {
  printCommand(argv, Destination.Stdout);
}

export function command(argv: CommandArgv): void {
  printCommand(argv, Destination.Stderr);
}

export const enum Destination {
  Stderr,
  Stdout,
}

/**
 * `Output.printError` — function form. No `<tag>` rewrite; takes anything
 * `Display` (so both `format_args!(..)` and bare `&str` call sites compile)
 * and writes it to stderr without a trailing newline.
 */
export function outputPrintError(args: string): void {
  "use inline";
  printTo(Destination.Stderr, `${args}`);
}

/**
 * Function form (the `printErrorln!` macro at crate
 * root is the compile-time-string variant). Takes anything `Display` so both
 * `format_args!(..)` and bare `&str` call sites compile; appends `\n`.
 *
 * NOTE: unlike the macro, this fn form cannot
 * inspect the template and therefore *always* appends `\n`. Callers
 * must NOT pass a template that already ends in `\n` or output will contain a
 * doubled newline. Prefer the `printErrorln!` macro where possible.
 */
export function printErrorln(args: string): void {
  "use inline";
  printTo(Destination.Stderr, `${args}\n`);
}

/**
 * `Output.enableAnsiColorsStdout` — safe relaxed-load wrapper over the
 * startup-initialized atomic.
 */
export function enableAnsiColorsStdout(): boolean {
  return ENABLE_ANSI_COLORS_STDOUT[0];
}

/** `Output.enableAnsiColorsStderr`. */
export function enableAnsiColorsStderr(): boolean {
  return ENABLE_ANSI_COLORS_STDERR[0];
}

/** Prints a red error message, with `name` in place of "error". `args` go where `fmt` has `{}`. */
export function err(name: string | Bytes, fmt: string, args: Lasting<string[]> = []): void {
  printError(typeof name === "string" ? asUtf8(bytesOf(name)) : asUtf8(name), null, fmt, args);
}

/** The same for an error of the system: "EACCES: Permission denied: Couldn't open package.json (open)" */
export function errSys(error: Pinned<SysErrorError>, fmt: string, args: Lasting<string[]> = []): void {
  const info = error.asSysErrInfo();
  printError(info === null ? asUtf8(error.errNameName()) : "", info, fmt, args);
}

function printError(name: string, e: SysErrInfo | null, fmt: string, args: Lasting<string[]>): void {
  "use noinline";
  // Rendered into a `{}` arg: strip a trailing \n, pretty_errorln! adds exactly one.
  const fmt2 = stripSuffixOfText(fmt, utf8Of(10)) ?? fmt;
  const body = prettyFmtArgs(fmt2, enableAnsiColorsStderr(), args);
  if (e !== null) {
    // MOVE_DOWN: bun_sys::coreutils_error_map → bun_core (move-in pass).
    const label = coreutilsErrorMapGet(e.errno);
    if (label !== null) {
      const { tagName: p, syscall: p2 } = e;
      printTintedTo(
        Destination.Stderr,
        c => `${c.r}${c.red}${asUtf8(p)}${c.r}${c.d}:${c.r} ${label}: ${displayed(body)} ${c.d}(${p2})${c.r}\n`,
      );
    } else {
      const { tagName: p, syscall: p2 } = e;
      printTintedTo(Destination.Stderr, c => `${c.r}${c.red}${asUtf8(p)}${c.r}${c.d}:${c.r} ${displayed(body)} ${c.d}(${p2})${c.r}\n`);
    }
    return;
  }
  printTintedTo(Destination.Stderr, c => `${c.red}${name}${c.r}${c.d}:${c.r} ${displayed(body)}\n`);
}

/**
 * `Output.err(.TAG, fmt, args)` with a bare string tag — e.g.
 * `Output::err_tag("EACCES", format_args!(...))`. Thin sugar over `err` for
 * call sites that already hold a fully-formatted body (not a positional
 * `{}` template).
 */
export function errTag(tag: string, body: string): void {
  "use inline";
  printTintedTo(Destination.Stderr, c => `${c.red}${tag}${c.r}${c.d}:${c.r} ${body}\n`);
}

/**
 * `Output.errGeneric` — function form. `<red>error<r>:` prefix to stderr with
 * a `<tag>`-rewritten template + positional args.
 */
export function errGeneric(fmt: string, args: Lasting<string[]> = []): void {
  "use noinline";
  const fmt2 = stripSuffixOfText(fmt, utf8Of(10)) ?? fmt;
  const p = prettyFmtArgs(fmt2, enableAnsiColorsStderr(), args);
  printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} ${displayed(p)}\n`);
}

/**
 * What `err()` needs from a `Error` without naming the type.
 * Populated by bun_sys's `ErrName` impl (move-in pass).
 */
export class SysErrInfo implements Value {
  constructor(
    readonly tagName: Bytes,
    readonly errno: i32,
    readonly syscall: string,
  ) {}
}

export function asSysErrInfo<Self>(self: Self): SysErrInfo | null {
  return null;
}

export function name(self: string): Bytes {
  return bytesOf(self);
}

export function errorName(self: CoreError): Bytes {
  return bytesOf(bunCoreErrorErrorName(self));
}

/** Written once in `stdio::init`, before other threads start, so `Relaxed` suffices. */
const SCOPED_FD: Lasting<i32[]> = only<i32>(0);

/**
 * One fully formatted log line. Fits most lines on the stack and spills
 * the whole line to the heap when it grows past that, so the caller can
 * always write it in one piece.
 */
class LineBuffer implements Value {
  constructor(
    readonly stack: Bytes,
    public len: usize,
    readonly heap: Inline<Pinned<Buf>>,
  ) {}

  static new(): Pinned<LineBuffer> {
    "use inline";
    return new LineBuffer(zeros(4096), 0, new Buf());
  }

  asBytes(this: Pinned<LineBuffer>): Bytes {
    "use inline";
    if (this.heap.length === 0) return this.stack.subarray(0, this.len);
    return this.heap.bytes();
  }

  writeStr(this: Pinned<LineBuffer>, s: string): true | null {
    if (this.heap.length === 0) {
      const to = this.len + s.length;
      if (this.len <= to && to <= 4096) {
        const dst: Bytes = this.stack.subarray(this.len, to);
        storeLatin1(dst, 0, s);
        this.len += s.length;
        return true;
      }
      this.heap.reserve(this.len + s.length);
      this.heap.add(this.stack.subarray(0, this.len));
    }
    this.heap.addText(s);
    return true;
  }
}

/** RAII guard that suppresses scoped logging for the lifetime of the guard. */
class DisableGuard implements Value {
  unused: u8 = 0;

  static new(): Pinned<DisableGuard> {
    "use inline";
    const disableinsidelog = DISABLE_INSIDE_LOG();
    const localkey = DISABLE_INSIDE_LOG();
    disableinsidelog.value = localkey.value + 1;
    return new DisableGuard();
  }

  drop(this: Pinned<DisableGuard>): void {
    "use inline";
    const disableinsidelog = DISABLE_INSIDE_LOG();
    const localkey = DISABLE_INSIDE_LOG();
    disableinsidelog.value = localkey.value - 1;
  }

  [Symbol.dispose](this: Pinned<DisableGuard>): void {
    "use inline";
    this.drop();
  }
}

function scopedFd(): Fd {
  "use inline";
  // All callers are already gated on `Environment.ENABLE_LOGS`; this is a
  // Debug-build self-check (release-asan/release-assertions enable
  // `debug_assertions` with `ENABLE_LOGS == false`, so keying on
  // `debug_assertions` would turn it into a guaranteed abort there).
  return SCOPED_FD[0];
}

/** Print a red error message with "error: " as the prefix and a formatted message. */
export function errFmt(formatter: NewOutOfRangeFormatter<Bytes>): void {
  printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} ${formatted(f => formatter.fmt(f, u8sTypeName))}\n`);
}

/**
 * `bun.deprecated.BufferedReader(4096, File.Reader)` over the process stdin.
 * Layout is local to bun_core; bun_sys never casts into this (it only fills
 * `.fd` during Windows startup).
 */
class BufferedStdin implements Value {
  constructor(
    public fd: Fd,
    readonly buf: Bytes,
    public start: usize,
    public end: usize,
  ) {}

  /**
   * Fill `dest` from the buffer, refilling from
   * the underlying fd until `dest` is full or EOF. Returns `Ok(0)` on EOF.
   *
   * Matches std `BufferedReader.read` fill-to-completion semantics
   * (loops on the underlying fd), not POSIX partial-read.
   */
  read(this: Pinned<BufferedStdin>, dest: Bytes): usize {
    let written: usize = 0;
    for (;;) {
      const current = this.buf.subarray(this.start, this.end);
      if (current.length !== 0) {
        const n = Math.min(current.length, dest.length - written);
        dest.set(current.subarray(0, n), written);
        this.start += n;
        written += n;
        if (written === dest.length) return written;
      }
      const remaining = dest.length - written;
      if (remaining >= 0x1000) {
        // Large dest tail: bypass the buffer.
        const n = bunSysRead(this.fd, dest.subarray(written));
        if (n === 0) return written;
        written += n;
        if (written === dest.length) return written;
        continue;
      }
      this.end = bunSysRead(this.fd, this.buf);
      this.start = 0;
      if (this.end === 0) return written;
    }
  }

  /** Read one byte — `Err` on I/O error *or* EOF (`EndOfStream`). */
  readByte(this: Pinned<BufferedStdin>): u8 {
    if (this.start < this.end) {
      const b = this.buf[this.start];
      this.start++;
      return b;
    }
    const one = zeros(1);
    if (this.read(one) === 0) throw new ThrownErrorError({ kind: ErrorTag.EndOfStream });
    return one[0];
  }

  /**
   * Appends bytes (not
   * including `delimiter`) into `out`; errors with `StreamTooLong`
   * semantics if `out.len()` would exceed `maxSize`.
   */
  readUntilDelimiterArrayList(this: Pinned<BufferedStdin>, out: Pinned<Buf>, delimiter: u8, maxSize: usize): void {
    "use inline";
    out.length = 0;
    for (;;) {
      if (out.length >= maxSize) throw new ThrownErrorError({ kind: ErrorTag.StreamTooLong });
      const b = this.readByte();
      if (b === delimiter) return;
      out.push(b);
    }
  }
}

const BUFFERED_STDIN: Pinned<BufferedStdin> = newRacyCell<Pinned<BufferedStdin>>(
  pinned(new BufferedStdin(fdStdin(), /* buf */ zeros(4096), /* start */ 0, /* end */ 0)),
);

/**
 * Unbuffered stdin byte reader.
 * Each `takeByte` is a 1-byte blocking read on the process stdin.
 */
class StdinReader implements Value {
  constructor(public fd: Fd) {}

  /** Read one byte — `Err` on I/O error *or* EOF. */
  takeByte(this: Pinned<StdinReader>): u8 {
    "use inline";
    const one = zeros(1);
    if (bunSysRead(this.fd, one) === 0) throw new ThrownErrorError({ kind: ErrorTag.EndOfStream });
    return one[0];
  }
}

/**
 * Fresh, unbuffered stdin
 * reader. Used by `alert()`/`confirm()` which read a handful of bytes.
 */
export function stdinReader(): Pinned<StdinReader> {
  return new StdinReader(fdStdin());
}

/**
 * `bun.Output.bufferedStdin` — raw pointer to the process-global 4 KiB
 * buffered stdin. Used by `prompt()`/`bun init`/`bun publish` line reads.
 *
 * Returns `*mut` (not `&'static mut`) to avoid handing out two live aliasing
 * `&mut` to the same static (PORTING.md §Forbidden); callers materialise the
 * `&mut` at the use site.
 *
 * SAFETY: the static is single-threaded by construction (only ever touched
 * from the main JS/CLI thread while blocked on user input).
 */
function bufferedStdin(): Pinned<BufferedStdin> | null {
  return racyCellGet<Pinned<BufferedStdin>>(BUFFERED_STDIN);
}

/** Convenience for `bun.Output.bufferedStdin.reader().readUntilDelimiterArrayList`. */
export function bufferedStdinReadUntilDelimiter(out: Pinned<Buf>, delimiter: u8, maxSize: usize): void {
  "use inline";
  bufferedStdin()!.readUntilDelimiterArrayList(out, delimiter, maxSize);
}

/** https://gist.github.com/christianparpart/d8a62cc1ab659194337d73e399004036 */
export const SYNCHRONIZED_START: string = "\u001b[?2026h";

/** https://gist.github.com/christianparpart/d8a62cc1ab659194337d73e399004036 */
export const SYNCHRONIZED_END: string = "\u001b[?2026l";

/** https://gist.github.com/christianparpart/d8a62cc1ab659194337d73e399004036 */
export function synchronized(): Pinned<Synchronized> {
  "use inline";
  print(SYNCHRONIZED_START);
  return new Synchronized();
}

class Synchronized implements Value {
  unused: u8 = 0;

  drop(this: Pinned<Synchronized>): void {
    "use inline";
    print(SYNCHRONIZED_END);
  }

  [Symbol.dispose](this: Pinned<Synchronized>): void {
    "use inline";
    this.drop();
  }
}

class ThrownOutputStreamDescriptor {
  constructor(readonly error: OutputStreamDescriptor) {}
}
