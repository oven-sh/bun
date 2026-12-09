"use on demand";
import { Buf, listed, repeated, zeros } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isText } from "../../rust/bytes.ts";
import { Ref, caught, failureOf, orNull } from "../../rust/core.ts";
import { Formatter, displayed, formatted } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { maxI64, usizeOf } from "../../rust/integers.ts";
import { ToRef } from "../../rust/pointers.ts";
import { absent } from "../../rust/system.ts";
import { beginOnce, endOnce } from "../../rust/threads.ts";
import { only, pinned } from "../../rust/vec.ts";
import { Ordered, addressOfElement, catchUp, ch, int, isArm64, letters, subarray, u64 } from "dough";
import {
  OperatingSystem,
  forOs,
  formatterFmt,
  kernelVersion,
  packedFeatures,
  packedFeaturesBits,
  unsupported_uv_function,
} from "../analytics/index.ts";
import { VLQ, VLQ_ZERO, encodeLen } from "../base64/index.ts";
import { trimRight } from "../bun-alloc/index.ts";
import { boundedArrayAlignedDefault2 } from "../bun-core/bounded-array.ts";
import { GIT_SHA as BUN_CORE_ENV_GIT_SHA, IS_LINUX, SHOW_CRASH_TRACE, VERSION_STRING } from "../bun-core/env.ts";
import { BUN_CRASH_REPORT_URL, USER } from "../bun-core/env-var.ts";
import { type CoreError, ThrownErrorError } from "../bun-core/error.ts";
import { QuotedFormatter, bytes, nullableFallback } from "../bun-core/fmt.ts";
import { PANICKING, USE_MIMALLOC } from "../bun-core/global.ts";
import { cstr, withoutTrailingSlash } from "../bun-core/index.ts";
import { Destination, enableAnsiColorsStderr, err as outputErr, printTintedTo, restore, strIntoPrettyBuf } from "../bun-core/output.ts";
import {
  OfBridgeBoundedArrayAlignedU81024AsWrite_2,
  OfBridgeStderrWriterAsWrite_2,
  WriteWriteFmt,
  argv,
  argvIter,
  autoReloadOnCrash,
  encode,
  fdStderr,
  isProcessReloadInProgressOnAnotherThread,
  maybeHandlePanicDuringProcessReload,
  milliTimestamp,
  setAutoReloadOnCrash,
  writeByte,
} from "../bun-core/util.ts";
import { ownWriteAll } from "../common/traits.ts";
import { buildId, writeHexadecimal } from "./build-id.ts";
import { cpuFeaturesFmt, cpuFeaturesGet, cpuFeaturesHasAnyAvx, cpuFeaturesIsEmpty } from "./cpufeatures.ts";
import {
  type CrashHandlerErrorError,
  ErrorKind as CrashHandlerErrorErrorKind,
  ThrownCrashHandlerErrorError,
  errorFrom,
  viaError as errorViaError,
} from "./error.ts";
import { FmtAdapter } from "../io/write.ts";
import { exit } from "../model/core.ts";
import { flush } from "../model/core/output.ts";
import { reloadProcess } from "../model/core/util.ts";
import { type SignalContext, abort, crash, gnuGetLibcVersion, isReportingEnabled, report } from "../model/crash-handler/draft.ts";
import { miProcessInfo } from "../model/mimalloc-sys/mimalloc.ts";
import { LocalKey } from "../model/std/thread/local.ts";
import { getrlimit } from "../model/sys/posix.ts";
import { compress } from "../model/zlib/deflate.ts";
import { ThrownSysErrorError } from "../sys/error.ts";
import { Rlimit, RlimitResource, write } from "../sys/index.ts";
import { GuardedBy2 } from "../threading/guarded.ts";
import { currentThreadId } from "../threading/index.ts";
import { runRemovableBody2 } from "../trim/removable-features/index.ts";
import { Container, LEVEL_BEST, Options, Strategy } from "../zlib/deflate/index.ts";
import { ErrorKind as ZlibErrorErrorKind, ThrownZlibErrorError } from "../zlib/error.ts";
import { MAX_WINDOW_BITS } from "../zlib/format.ts";

const BYTES_3D: Bytes = letters("============================================================\n");

const BUN_HAS_CRASHED: Bytes = letters(
  "Bun has crashed. This indicates a bug in Bun, not your code.\n\nTo send a redacted crash report to Bun's team,\nplease file a GitHub issue using the link below:\n\n",
);

const BUN_HAS_RUN: Bytes = letters(
  "Bun has run out of memory.\n\nTo send a redacted crash report to Bun's team,\nplease file a GitHub issue using the link below:\n\n",
);

const CURRENT_ACTION_AT_FIRST: Action | null = null;

let CURRENT_ACTION_HERE: PerThread<Pinned<LocalKey<Action | null>> | null> = null;

function CURRENT_ACTION(): Pinned<LocalKey<Action | null>> {
  return (CURRENT_ACTION_HERE ??= pinned(new LocalKey<Action | null>(CURRENT_ACTION_AT_FIRST)));
}

const PLATFORM_CURRENT: u8 = 108;

const ENCODE_TRACE_STRING_TABLE: Bytes = listed([PLATFORM_CURRENT]);

const INSIDE_NATIVE_PLUGIN_AT_FIRST: Bytes | null | undefined = undefined;

let INSIDE_NATIVE_PLUGIN_HERE: PerThread<Pinned<LocalKey<Bytes | null | undefined>> | null> = null;

function INSIDE_NATIVE_PLUGIN(): Pinned<LocalKey<Bytes | null | undefined>> {
  return (INSIDE_NATIVE_PLUGIN_HERE ??= pinned(new LocalKey<Bytes | null | undefined>(INSIDE_NATIVE_PLUGIN_AT_FIRST)));
}

const PANIC_STAGE_AT_FIRST: usize = 0;

let PANIC_STAGE_HERE: PerThread<Pinned<LocalKey<usize>> | null> = null;

function PANIC_STAGE(): Pinned<LocalKey<usize>> {
  return (PANIC_STAGE_HERE ??= pinned(new LocalKey<usize>(PANIC_STAGE_AT_FIRST)));
}

const UNSUPPORTED_UV_FUNCTION_AT_FIRST: Bytes | null = null;

let UNSUPPORTED_UV_FUNCTION_HERE: PerThread<Pinned<LocalKey<Bytes | null>> | null> = null;

function UNSUPPORTED_UV_FUNCTION(): Pinned<LocalKey<Bytes | null>> {
  return (UNSUPPORTED_UV_FUNCTION_HERE ??= pinned(new LocalKey<Bytes | null>(UNSUPPORTED_UV_FUNCTION_AT_FIRST)));
}

function filled20Usize(x: usize): Lasting<usize[]> {
  "use inline";
  return pinned(new Room20Usize(new Array<usize>(20).fill(x))).all;
}

/**
 * Link-time target for `outOfMemory()` — declared
 * with `declare_linked!` in `bun_alloc` (which is below this crate in the dep graph)
 * and defined here.
 * `pub(crate)` so external callers route through the T0 `bun_alloc` entry
 * rather than bypassing it.
 */
function outOfMemory(): never {
  "use cold";
  crashHandler({ kind: CrashReasonKind.OutOfMemory }, { kind: TraceSeedKind.BeginAddr, value: 0 });
}

/**
 * Raw, unbuffered stderr writer for the crash path. Stand-in for
 * `stderrWriter()` (not yet exposed by T1).
 * Only impls `Write` — `write!` resolves to `Write.writeFmt`
 * (alloc-free stack `Bridge`, async-signal-safe).
 */
export class StderrWriter implements Value {
  unused: u8 = 0;

  writeAll(this: Pinned<StderrWriter>, bytes: Bytes): void {
    "use inline";
    // Not the C runtime, whose lock of the descriptor this thread may hold.
    caught(() => write(fdStderr(), bytes), ThrownSysErrorError);
  }
}

function stderrWriter(): Pinned<StderrWriter> {
  return new StderrWriter();
}

/**
 * D101: maps the `Write.writeFmt` error into this crate's Error so
 * the ~22 `.map_err(fmt_err)?` sites compose with `Result`.
 */
function fmtErr(e: CoreError): CrashHandlerErrorError {
  return errorFrom(e);
}

const MAIN_THREAD_ID: Lasting<u64[]> = only<u64>(0n);

/** 0 = unset → encoded as `_` in the trace string. */
const CMD_CHAR: Bytes = repeated(0, 1);

export function setMainThreadId(id: u64): void {
  MAIN_THREAD_ID[0] = id;
}

export function isMainThread(): boolean {
  return MAIN_THREAD_ID[0] === currentThreadId();
}

/**
 * Zig: `Cli.cmd = command` (cli.zig `createContextData`). `bun_runtime`
 * stores `Command.Tag.char()` here at dispatch so crash-report trace
 * strings encode which subcommand was running instead of `_` (pre-init).
 */
export function setCmdChar(c: u8): void {
  CMD_CHAR[0] = c;
}

function cmdChar(): u8 | null {
  "use inline";
  const c = CMD_CHAR[0];
  if (c === 0) return null;
  return c;
}

/** Overridable with BUN_CRASH_REPORT_URL environment variable. */
const DEFAULT_REPORT_BASE_URL: string = "https://bun.report";

/**
 * Only print the `Bun has crashed` message once. Once this is true, control
 * flow is not returned to the main application.
 */
const HAS_PRINTED_MESSAGE: Lasting<boolean[]> = only<boolean>(false);

const PANIC_MUTEX: Pinned<GuardedBy2<true>> = GuardedBy2.new<true>(true);

/**
 * Prevents crash reports from being uploaded to any server. Reports will still be printed and
 * abort the process. Overrides BUN_CRASH_REPORT_URL, BUN_ENABLE_CRASH_REPORTING, and all other
 * things that affect crash reporting. See suppressReporting() for intended usage.
 */
export const SUPPRESS_REPORTING: Lasting<boolean[]> = only<boolean>(false);

/** This structure and formatter must be kept in sync with `bun.report`'s decoder implementation. */
export const enum CrashReasonKind {
  /** From @panic() */
  Panic,
  /** "reached unreachable code" */
  Unreachable,
  SegmentationFault,
  IllegalInstruction,
  /** Posix-only */
  BusError,
  /** Posix-only */
  FloatingPointError,
  /** Posix-only; libc/mimalloc `abort()`, `std::terminate`, etc. */
  Abort,
  /** Posix-only; `__builtin_trap()` / WTF `CRASH()` / `brk` on aarch64. */
  Trap,
  /** Windows-only */
  DatatypeMisalignment,
  /** Windows-only */
  StackOverflow,
  /** Either `main` returned an error, or somewhere else in the code a trace string is printed. */
  ZigError,
  OutOfMemory,
}
export type CrashReason =
  | { readonly kind: CrashReasonKind.Panic; readonly value: Bytes }
  | { readonly kind: CrashReasonKind.Unreachable }
  | { readonly kind: CrashReasonKind.SegmentationFault; readonly value: usize }
  | { readonly kind: CrashReasonKind.IllegalInstruction; readonly value: usize }
  | { readonly kind: CrashReasonKind.BusError; readonly value: usize }
  | { readonly kind: CrashReasonKind.FloatingPointError; readonly value: usize }
  | { readonly kind: CrashReasonKind.Abort }
  | { readonly kind: CrashReasonKind.Trap; readonly value: usize }
  | { readonly kind: CrashReasonKind.DatatypeMisalignment }
  | { readonly kind: CrashReasonKind.StackOverflow }
  | { readonly kind: CrashReasonKind.ZigError; readonly value: Bytes }
  | { readonly kind: CrashReasonKind.OutOfMemory };

/**
 * Signal to terminate the process with after the crash report has
 * been printed. Signal-originated crashes re-raise the original
 * fault so the parent process (and core-dump analyzers) see the
 * real cause instead of a misleading SIGILL/SIGTRAP from a trap
 * instruction; everything else (panics, OOM) uses SIGABRT.
 */
export function crashReasonTerminalSignal(self: CrashReason): i32 {
  switch (self.kind) {
    case CrashReasonKind.SegmentationFault:
      return 11;
    case CrashReasonKind.IllegalInstruction:
      return 4;
    case CrashReasonKind.BusError:
      return 7;
    case CrashReasonKind.FloatingPointError:
      return 8;
    case CrashReasonKind.Trap:
      return 5;
    case CrashReasonKind.Abort:
    case CrashReasonKind.Panic:
    case CrashReasonKind.Unreachable:
    case CrashReasonKind.DatatypeMisalignment:
    case CrashReasonKind.StackOverflow:
    case CrashReasonKind.ZigError:
    case CrashReasonKind.OutOfMemory:
      return 6;
  }
}

function crashReasonFmt(self: CrashReason, writer: Formatter): true | null {
  switch (self.kind) {
    case CrashReasonKind.Panic: {
      const message = self.value;
      writer.add(asUtf8(message));
      return true;
    }
    case CrashReasonKind.Unreachable:
      writer.add("reached unreachable code");
      return true;
    case CrashReasonKind.SegmentationFault: {
      const addr = self.value;
      writer.add(`Segmentation fault at address 0x${addr.toString(16).toUpperCase()}`);
      return true;
    }
    case CrashReasonKind.IllegalInstruction: {
      const addr = self.value;
      writer.add(`Illegal instruction at address 0x${addr.toString(16).toUpperCase()}`);
      return true;
    }
    case CrashReasonKind.BusError: {
      const addr = self.value;
      writer.add(`Bus error at address 0x${addr.toString(16).toUpperCase()}`);
      return true;
    }
    case CrashReasonKind.FloatingPointError: {
      const addr = self.value;
      writer.add(`Floating point error at address 0x${addr.toString(16).toUpperCase()}`);
      return true;
    }
    case CrashReasonKind.Abort:
      writer.add("abort() called");
      return true;
    case CrashReasonKind.Trap: {
      const addr = self.value;
      writer.add(`Trap instruction at address 0x${addr.toString(16).toUpperCase()}`);
      return true;
    }
    case CrashReasonKind.DatatypeMisalignment:
      writer.add("Unaligned memory access");
      return true;
    case CrashReasonKind.StackOverflow:
      writer.add("Stack overflow");
      return true;
    case CrashReasonKind.ZigError: {
      const errName = self.value;
      writer.add(`error.${asUtf8(errName)}`);
      return true;
    }
    case CrashReasonKind.OutOfMemory:
      writer.add("Bun ran out of memory");
      return true;
  }
}

const enum ActionKind {
  Parse,
  Visit,
  Print,
  Resolver,
  Dlopen,
}
type Action =
  | { readonly kind: ActionKind.Parse; readonly value: Bytes }
  | { readonly kind: ActionKind.Visit; readonly value: Bytes }
  | { readonly kind: ActionKind.Print; readonly value: Bytes }
  | { readonly kind: ActionKind.Resolver }
  | { readonly kind: ActionKind.Dlopen; readonly value: Bytes };

function actionFmt(self: Action, writer: Formatter): true | null {
  switch (self.kind) {
    case ActionKind.Parse: {
      const path = self.value;
      writer.add(`parsing ${asUtf8(path)}`);
      return true;
    }
    case ActionKind.Visit: {
      const path = self.value;
      writer.add(`visiting ${asUtf8(path)}`);
      return true;
    }
    case ActionKind.Print: {
      const path = self.value;
      writer.add(`printing ${asUtf8(path)}`);
      return true;
    }
    case ActionKind.Resolver:
      writer.add("resolving a module");
      return true;
    case ActionKind.Dlopen: {
      const path = self.value;
      writer.add(`loading native module: ${asUtf8(path)}`);
      return true;
    }
  }
}

/** Where the crash trace is seeded from. Each call site has exactly one. */
export const enum TraceSeedKind {
  /** See `capture_from_fault`. */
  FaultOnStack,
  /** Walk the current stack and trim the capture machinery above this PC. */
  BeginAddr,
  /**
   * Walk the current stack with no trim (the handler's own `returnAddress()`
   * is used as a best-effort trim point).
   */
  None,
}
export type TraceSeed =
  | {
      readonly kind: TraceSeedKind.FaultOnStack;
      readonly pc: usize;
      readonly behindPc: usize;
      readonly fp: usize;
      readonly sp: usize;
      readonly context: SignalContext;
    }
  | { readonly kind: TraceSeedKind.BeginAddr; readonly value: usize }
  | { readonly kind: TraceSeedKind.None };

/** This function is invoked when a crash happens. A crash is classified in `CrashReason`. */
export function crashHandler(reason: CrashReason, seed: TraceSeed): never {
  "use cold";
  const traceStrBuf = boundedArrayAlignedDefault2(1024);
  const localkey = PANIC_STAGE();
  const t = localkey.value;
  switch (t) {
    case 0: {
      maybeHandlePanicDuringProcessReload();
      const localkey = PANIC_STAGE();
      localkey.value = 1;
      const old = Ordered.add(PANICKING, 0, 1);
      const panicGuard = PANIC_MUTEX.lock();
      let addressesInTrace: Lasting<usize[]>;
      let traceAddressCount: usize;
      try {
        // Use an raw unbuffered writer to stderr to avoid losing information on
        // panic in a panic. There is also a possibility that `Output` related code
        // is not configured correctly, so that would also mask the message.
        //
        // Output.errorWriter() is not used here because it may not be configured
        // if the program crashes immediately at startup.
        // A local raw StderrWriter is used
        // because bun_sys's FileWriter only impls std::io::Write, not the local byte-Write trait.
        const stderr = stderrWriter();
        // The format of the panic trace is slightly different in debug
        // builds. Mainly, we demangle the backtrace immediately instead
        // of using a trace string.
        //
        // To make the release-mode behavior easier to demo, debug mode
        // checks for this CLI flag.
        let debugTrace = SHOW_CRASH_TRACE;
        if (debugTrace) {
          block: {
            for (const arg of argv()) {
              if (isText(arg, "--debug-crash-handler-use-trace-string")) {
                debugTrace = false;
                break block;
              }
            }
            // Act like release build when explicitly enabling reporting
            if (isReportingEnabled()) {
              debugTrace = false;
              break block;
            }
            debugTrace = true;
          }
        }
        if (!HAS_PRINTED_MESSAGE[0]) {
          flush();
          restore();
          if (failureOf(() => stderr.writeAll(BYTES_3D), ThrownErrorError) instanceof ThrownErrorError) abort();
          const result = failureOf(() => printMetadata(stderr), ThrownCrashHandlerErrorError);
          if (result instanceof ThrownCrashHandlerErrorError) abort();
          const localkey = INSIDE_NATIVE_PLUGIN();
          const name = localkey.value;
          if (name !== undefined) {
            const nativePluginName = cstr(name);
            const result = failureOf(
              () =>
                WriteWriteFmt(
                  stderr,
                  `\nBun has encountered a crash while running the \u001b[31m\u001b[2m"${asUtf8(nativePluginName)}"\u001b[0m native plugin.\n\nThis indicates either a bug in the native plugin or in Bun.\n`,
                  OfBridgeStderrWriterAsWrite_2,
                ),
              ThrownErrorError,
            );
            if (result instanceof ThrownErrorError) abort();
          } else if (unsupported_uv_function[0] > 0) {
            const localkey = UNSUPPORTED_UV_FUNCTION();
            const name = localkey.value ?? letters("<unknown>");
            const result = failureOf(
              () =>
                WriteWriteFmt(
                  stderr,
                  `Bun encountered a crash when running a NAPI module that tried to call\nthe \u001b[31m${asUtf8(name)}\u001b[0m libuv function.\n\nBun is actively working on supporting all libuv functions, please see\nthis issue to track our progress:\n\n\u001b[36mhttps://github.com/oven-sh/bun/issues/18546\u001b[0m\n\n`,
                  OfBridgeStderrWriterAsWrite_2,
                ),
              ThrownErrorError,
            );
            if (result instanceof ThrownErrorError) abort();
            HAS_PRINTED_MESSAGE[0] = true;
          }
        } else {
          if (enableAnsiColorsStderr()) {
            if (failureOf(() => stderr.writeAll(strIntoPrettyBuf("<red>", true).bytes()), ThrownErrorError) instanceof ThrownErrorError) {
              abort();
            }
          }
          if (failureOf(() => stderr.writeAll(letters("oh no")), ThrownErrorError) instanceof ThrownErrorError) abort();
          if (enableAnsiColorsStderr()) {
            const result = failureOf(
              () => stderr.writeAll(strIntoPrettyBuf("<r><d>: multiple threads are crashing<r>\n", true).bytes()),
              ThrownErrorError,
            );
            if (result instanceof ThrownErrorError) abort();
          } else {
            const result = failureOf(
              () => stderr.writeAll(strIntoPrettyBuf(": multiple threads are crashing\n", true).bytes()),
              ThrownErrorError,
            );
            if (result instanceof ThrownErrorError) abort();
          }
        }
        if (reason.kind !== CrashReasonKind.OutOfMemory || debugTrace) {
          if (enableAnsiColorsStderr()) {
            if (failureOf(() => stderr.writeAll(strIntoPrettyBuf("<red>", true).bytes()), ThrownErrorError) instanceof ThrownErrorError) {
              abort();
            }
          }
          if (failureOf(() => stderr.writeAll(letters("panic")), ThrownErrorError) instanceof ThrownErrorError) abort();
          if (enableAnsiColorsStderr()) {
            const result = failureOf(() => stderr.writeAll(strIntoPrettyBuf("<r><d>", true).bytes()), ThrownErrorError);
            if (result instanceof ThrownErrorError) abort();
          }
          if (isMainThread()) {
            const result = failureOf(() => stderr.writeAll(letters("(main thread)")), ThrownErrorError);
            if (result instanceof ThrownErrorError) abort();
          }
          const result = failureOf(() => stderr.writeAll(letters(": ")), ThrownErrorError);
          if (result instanceof ThrownErrorError) abort();
          if (enableAnsiColorsStderr()) {
            const result = failureOf(() => stderr.writeAll(strIntoPrettyBuf("<r>", true).bytes()), ThrownErrorError);
            if (result instanceof ThrownErrorError) abort();
          }
          const result2 = failureOf(
            () => WriteWriteFmt(stderr, `${formatted(f => crashReasonFmt(reason, f))}\n`, OfBridgeStderrWriterAsWrite_2),
            ThrownErrorError,
          );
          if (result2 instanceof ThrownErrorError) abort();
        }
        const localkey = CURRENT_ACTION();
        const action = localkey.value;
        if (action !== null) {
          if (
            failureOf(
              () => WriteWriteFmt(stderr, `Crashed while ${formatted(f => actionFmt(action, f))}\n`, OfBridgeStderrWriterAsWrite_2),
              ThrownErrorError,
            ) instanceof ThrownErrorError
          ) {
            abort();
          }
        }
        const addrBuf = filled20Usize(0);
        let idx: usize;
        switch (seed.kind) {
          case TraceSeedKind.FaultOnStack:
            // For an actual fault the signal/exception handler hands
            // us the saved register context. Seeding the walk from
            // the fault `pc`/`fp` is the only reliable way to recover
            // the faulting stack: the POSIX handler runs on an
            // `SA_ONSTACK` altstack, so its own frame chain is
            // disjoint from the faulting thread's, and release builds
            // strip the unwind tables a CFI-based capture would need.
            absent("bun_core::debug::capture_from_fault");
          case TraceSeedKind.BeginAddr:
          case TraceSeedKind.None:
            idx = 0;
            break;
        }
        const trace = subarray(addrBuf, 0, Math.min(idx, 20));
        addressesInTrace = addrBuf.slice();
        traceAddressCount = trace.length;
        if (debugTrace) {
          HAS_PRINTED_MESSAGE[0] = true;
          absent("bun_crash_handler::draft::dump_stack_trace");
        }
        if (!HAS_PRINTED_MESSAGE[0]) {
          HAS_PRINTED_MESSAGE[0] = true;
          if (failureOf(() => stderr.writeAll(letters("oh no")), ThrownErrorError) instanceof ThrownErrorError) abort();
          if (enableAnsiColorsStderr()) {
            const result = failureOf(() => stderr.writeAll(strIntoPrettyBuf("<r><d>:<r> ", true).bytes()), ThrownErrorError);
            if (result instanceof ThrownErrorError) abort();
          } else {
            const result = failureOf(() => stderr.writeAll(strIntoPrettyBuf(": ", true).bytes()), ThrownErrorError);
            if (result instanceof ThrownErrorError) abort();
          }
          const localkey = INSIDE_NATIVE_PLUGIN();
          const name = localkey.value;
          if (name !== undefined) {
            const nativePluginName = cstr(name);
            const result = failureOf(
              () =>
                WriteWriteFmt(
                  stderr,
                  `Bun has encountered a crash while running the \u001b[31m\u001b[2m"${asUtf8(nativePluginName)}"\u001b[0m native plugin.\n\nTo send a redacted crash report to Bun's team,\nplease file a GitHub issue using the link below:\n\n`,
                  OfBridgeStderrWriterAsWrite_2,
                ),
              ThrownErrorError,
            );
            if (result instanceof ThrownErrorError) abort();
          } else if (unsupported_uv_function[0] > 0) {
            const localkey = UNSUPPORTED_UV_FUNCTION();
            const name = localkey.value ?? letters("<unknown>");
            const result = failureOf(
              () =>
                WriteWriteFmt(
                  stderr,
                  `Bun encountered a crash when running a NAPI module that tried to call\nthe \u001b[31m${asUtf8(name)}\u001b[0m libuv function.\n\nBun is actively working on supporting all libuv functions, please see\nthis issue to track our progress:\n\n\u001b[36mhttps://github.com/oven-sh/bun/issues/18546\u001b[0m\n\n`,
                  OfBridgeStderrWriterAsWrite_2,
                ),
              ThrownErrorError,
            );
            if (result instanceof ThrownErrorError) abort();
          } else {
            if (reason.kind === CrashReasonKind.OutOfMemory) {
              const result = failureOf(() => stderr.writeAll(BUN_HAS_RUN), ThrownErrorError);
              if (result instanceof ThrownErrorError) abort();
            } else {
              const result = failureOf(() => stderr.writeAll(BUN_HAS_CRASHED), ThrownErrorError);
              if (result instanceof ThrownErrorError) abort();
            }
          }
        }
        if (enableAnsiColorsStderr()) {
          if (failureOf(() => stderr.writeAll(strIntoPrettyBuf("<cyan>", true).bytes()), ThrownErrorError) instanceof ThrownErrorError) {
            abort();
          }
        }
        if (failureOf(() => stderr.writeAll(letters(" ")), ThrownErrorError) instanceof ThrownErrorError) abort();
        const result = failureOf(
          () =>
            WriteWriteFmt(
              traceStrBuf,
              displayed(new TraceString(trace, reason, TraceStringAction.OpenIssue)),
              OfBridgeBoundedArrayAlignedU81024AsWrite_2,
            ),
          ThrownErrorError,
        );
        if (result instanceof ThrownErrorError) abort();
        const result2 = failureOf(() => stderr.writeAll(traceStrBuf.constSliceU8()), ThrownErrorError);
        if (result2 instanceof ThrownErrorError) abort();
        const result3 = failureOf(() => stderr.writeAll(letters("\n")), ThrownErrorError);
        if (result3 instanceof ThrownErrorError) abort();
        if ((seed as TraceSeed).kind === TraceSeedKind.FaultOnStack) {
          const fault = reason.kind === CrashReasonKind.SegmentationFault || reason.kind === CrashReasonKind.BusError ? reason.value : null;
          absent("bun_crash_handler::fault_registers::write_to");
        }
        if (enableAnsiColorsStderr()) {
          const result = failureOf(() => stderr.writeAll(strIntoPrettyBuf("<r>\n", true).bytes()), ThrownErrorError);
          if (result instanceof ThrownErrorError) abort();
        } else {
          const result = failureOf(() => stderr.writeAll(letters("\n")), ThrownErrorError);
          if (result instanceof ThrownErrorError) abort();
        }
      } finally {
        panicGuard.drop();
      }
      // Be aware that this function only lets one thread return from it.
      // This is important so that we do not try to run the following reload logic twice.
      report(traceStrBuf.constSliceU8());
      // At this point, the crash handler has performed it's job. Reset the segfault handler
      // so that a crash will actually crash. We need this because we want the process to
      // exit with a signal, and allow tools to be able to gather core dumps.
      //
      // This is done this late
      // because if multiple threads segfault (more often the case on Windows), we don't
      // want another thread to interrupt the crashing of the first one.
      if (autoReloadOnCrash() && !isProcessReloadInProgressOnAnotherThread()) {
        // Do not reload if the panic arose FROM the reload function.
        // attempt to prevent a double panic
        setAutoReloadOnCrash(false);
        const p = maxI64(milliTimestamp(), 0n);
        printTintedTo(
          Destination.Stderr,
          c => `${c.d}--- Bun is auto-restarting due to crash ${c.d}[time: ${c.b}${p}${c.r}${c.d}] ---${c.r}\n`,
        );
        flush();
        runRemovableBody2(
          () => {
            IS_RELOADING_PROCESS[0] = true;
            reloadProcess(false, true);
          },
          () => {
            absent("bun_removable_features::state::abort_for_removed_feature");
          },
          293,
        );
      }
      break;
    }
    case 1:
    case 2: {
      if (t === 1) {
        const localkey = PANIC_STAGE();
        localkey.value = 2;
        flush();
      }
      const localkey = PANIC_STAGE();
      localkey.value = 3;
      // A panic happened while trying to print a previous panic message,
      // we're still holding the mutex but that's fine as we're going to
      // call abort()
      const stderr = stderrWriter();
      if (
        failureOf(
          () => WriteWriteFmt(stderr, `\npanic: ${formatted(f => crashReasonFmt(reason, f))}\n`, OfBridgeStderrWriterAsWrite_2),
          ThrownErrorError,
        ) instanceof ThrownErrorError
      ) {
        abort();
      }
      const result = failureOf(
        () => WriteWriteFmt(stderr, "panicked during a panic. Aborting.\n", OfBridgeStderrWriterAsWrite_2),
        ThrownErrorError,
      );
      if (result instanceof ThrownErrorError) abort();
      break;
    }
    case 3: {
      // Panicked while printing "Panicked during a panic."
      const localkey = PANIC_STAGE();
      localkey.value = 4;
      break;
    }
    default:
      // Panicked or otherwise looped into the panic handler while trying to exit.
      abort();
  }
  crash(reason);
}

/**
 * This is called when `main` returns an error.
 * We don't want to treat it as a crash under certain error codes.
 */
export function handleRootError<U>(err: U, nameU: (runtimeErrorError: U) => Bytes): never {
  const name = nameU(err);
  if (isText(name, "OutOfMemory")) outOfMemory();
  if (!(isText(name, "InvalidArgument") || isText(name, "Invalid Bunfig") || isText(name, "InstallFailed"))) {
    if (isText(name, "SyntaxError")) {
      // Already printed their own diagnostics; exit quietly below.
      outputErr("SyntaxError", "An error occurred while parsing code");
    } else if (isText(name, "CurrentWorkingDirectoryUnlinked")) {
      printTintedTo(
        Destination.Stderr,
        c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} The current working directory was deleted, so that command didn't work\n`,
      );
      printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} cd into another directory and try again\n`);
    } else if (isText(name, "SystemFdQuotaExceeded")) {
      const nofile = getrlimitNofile();
      const limit = nofile !== null ? nofile.cur : null;
      const p = nullableFallback(limit, letters("<unknown>"));
      printTintedTo(
        Destination.Stderr,
        c =>
          `\n${c.r}${c.red}error${c.r}: Your computer ran out of file descriptors ${c.d}(${c.red}SystemFdQuotaExceeded${c.r}${c.d})${c.r}\n\n${c.d}Current limit: ${displayed(p)}${c.r}\n\nTo fix this, try running:\n\n  ${c.cyan}sudo echo -e "\\nfs.file-max=2147483646\\n"  /etc/sysctl.conf${c.r}\n  ${c.cyan}sudo sysctl -p${c.r}\n  ${c.cyan}ulimit -n 2147483646${c.r}\n`,
      );
      const user = USER.get();
      if (user !== null) {
        if (user.length !== 0) {
          printTintedTo(
            Destination.Stderr,
            c =>
              `\nIf that still doesn't work, you may need to add these lines to /etc/security/limits.conf:\n\n ${c.cyan}${asUtf8(user)} soft nofile 2147483646${c.r}\n ${c.cyan}${asUtf8(user)} hard nofile 2147483646${c.r}\n`,
          );
        }
      }
    } else if (isText(name, "ProcessFdQuotaExceeded")) {
      const nofile = getrlimitNofile();
      const limit = nofile !== null ? nofile.cur : null;
      const p = nullableFallback(limit, letters("<unknown>"));
      printTintedTo(
        Destination.Stderr,
        c =>
          `\n${c.r}${c.red}error${c.r}: bun ran out of file descriptors ${c.d}(${c.red}ProcessFdQuotaExceeded${c.r}${c.d})${c.r}\n\n${c.d}Current limit: ${displayed(p)}${c.r}\n\nTo fix this, try running:\n\n  ${c.cyan}ulimit -n 2147483646${c.r}\n\nThat will only work for the current shell. To fix this for the entire system, run:\n\n  ${c.cyan}sudo echo -e "\\nfs.file-max=2147483646\\n"  /etc/sysctl.conf${c.r}\n  ${c.cyan}sudo sysctl -p${c.r}\n`,
      );
      const user = USER.get();
      if (user !== null) {
        if (user.length !== 0) {
          printTintedTo(
            Destination.Stderr,
            c =>
              `\nIf that still doesn't work, you may need to add these lines to /etc/security/limits.conf:\n\n ${c.cyan}${asUtf8(user)} soft nofile 2147483646${c.r}\n ${c.cyan}${asUtf8(user)} hard nofile 2147483646${c.r}\n`,
          );
        }
      }
    } else if (isText(name, "NotOpenForReading") || isText(name, "Unexpected")) {
      // The file descriptor problem may show up as other errors
      const limit = getrlimitNofile() ?? new Rlimit(0n, 0n);
      if (limit.cur > 0n && limit.cur < 0x4000n) {
        const p = limit.cur;
        printTintedTo(
          Destination.Stderr,
          c =>
            `\n${c.r}${c.red}error${c.r}: An unknown error occurred, possibly due to low max file descriptors ${c.d}(${c.red}Unexpected${c.r}${c.d})${c.r}\n\n${c.d}Current limit: ${p}${c.r}\n\nTo fix this, try running:\n\n  ${c.cyan}ulimit -n 2147483646${c.r}\n`,
        );
        const user = USER.get();
        if (user !== null) {
          if (user.length !== 0) {
            printTintedTo(
              Destination.Stderr,
              c =>
                `\nIf that still doesn't work, you may need to add these lines to /etc/security/limits.conf:\n\n ${c.cyan}${asUtf8(user)} soft nofile 2147483646${c.r}\n ${c.cyan}${asUtf8(user)} hard nofile 2147483646${c.r}\n`,
            );
          }
        }
      } else {
        printTintedTo(
          Destination.Stderr,
          c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} An unknown error occurred ${c.d}(${c.red}${asUtf8(name)}${c.r}${c.d})${c.r}\n`,
        );
      }
    } else if (isText(name, "ENOENT") || isText(name, "FileNotFound")) {
      outputErr("ENOENT", "a file or folder that Bun needed does not exist, and this part of Bun does not say which one");
      printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} Report this at https://github.com/oven-sh/bun/issues\n`);
    } else if (isText(name, "MissingPackageJSON")) {
      printTintedTo(
        Destination.Stderr,
        c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} Bun could not find a package.json file to install from\n`,
      );
      printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} Run "bun init" to initialize a project\n`);
    } else if (SHOW_CRASH_TRACE) {
      // The macros need
      // `:literal`, so branch on the const and call separately.
      printTintedTo(
        Destination.Stderr,
        c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} 'main' returned ${c.red}error.${asUtf8(name)}${c.r}\n`,
      );
    } else {
      printTintedTo(
        Destination.Stderr,
        c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} An internal error occurred (${c.red}${asUtf8(name)}${c.r})\n`,
      );
    }
  }
  exit(1);
}

function getrlimitNofile(): Rlimit | null {
  "use inline";
  return orNull(() => getrlimit(RlimitResource.NOFILE), ThrownSysErrorError);
}

export function panicImpl(msg: Bytes, beginAddr: usize | null): never {
  "use cold";
  // Not `unwrap_or_else(debug::returnAddress)`: the default trim anchor
  // must be read from *this* function's frame. Evaluated lazily, the
  // `#[inline(always)]` intrinsic reads the closure's frame instead,
  // which is popped before the capture walks the stack — the anchor then
  // matches no captured frame and the capture/handler frames survive the
  // trim, burying the real crash site in every report.
  const beginAddr2 = beginAddr ?? 0;
  crashHandler(
    isText(msg, "reached unreachable code") ? { kind: CrashReasonKind.Unreachable } : { kind: CrashReasonKind.Panic, value: msg },
    { kind: TraceSeedKind.BeginAddr, value: beginAddr2 },
  );
}

function reportBaseUrl(): Bytes {
  // PORTING.md §Concurrency: OnceLock for lazy global init (was a raw mutable global Option).
  if (BASE_URL[0] === null) {
    const turn = beginOnce(addressOfElement(BASE_URL, 0));
    try {
      if (BASE_URL[0] === null) {
        BASE_URL[0] = null;
        const f = (): Bytes => {
          const url = BUN_CRASH_REPORT_URL.get();
          if (url !== null) return withoutTrailingSlash(url);
          return bytesOf(DEFAULT_REPORT_BASE_URL);
        };
        BASE_URL[0] = f();
      }
    } finally {
      endOnce(turn);
    }
  }
  catchUp();
  return BASE_URL[0]!;
}

const BASE_URL: Lasting<(Bytes | null)[]> = only<Bytes | null>(null);

const METADATA_VERSION_LINE: string = isArm64()
  ? "Bun Canary v1.4.6-canary.1 (626d01310) Linux arm64\n"
  : "Bun Canary v1.4.6-canary.1 (626d01310) Linux x64\n";

const IS_RELOADING_PROCESS: Lasting<boolean[]> = only<boolean>(false);

const Bun__reported_memory_size: Lasting<usize[]> = only<usize>(0);

function printMetadata(writer: Pinned<StderrWriter>): void {
  if (enableAnsiColorsStderr()) errorViaError(() => writer.writeAll(strIntoPrettyBuf("<r><d>", true).bytes()));
  errorViaError(() => writer.writeAll(bytesOf(METADATA_VERSION_LINE)));
  const id = buildId();
  if (id !== null) {
    errorViaError(() => writer.writeAll(letters("Build ID: ")));
    errorViaError(() => writer.writeAll(writeHexadecimal(id)));
    errorViaError(() => writer.writeAll(letters("\n")));
  }
  const cpuFeatures = cpuFeaturesGet();
  // end  — bun_analytics platform block
  const platform = forOs();
  const version = gnuGetLibcVersion();
  const versionBytes = version === null ? NOTHING : cstr(version);
  const kernelVersion2 = kernelVersion();
  if (platform.os === OperatingSystem.Wsl) {
    viaError(() =>
      WriteWriteFmt(
        writer,
        `WSL Kernel v${kernelVersion2.major}.${kernelVersion2.minor}.${kernelVersion2.patch} | glibc v${asUtf8(versionBytes)}\n`,
        OfBridgeStderrWriterAsWrite_2,
      ),
    );
  } else {
    viaError(() =>
      WriteWriteFmt(
        writer,
        `Linux Kernel v${kernelVersion2.major}.${kernelVersion2.minor}.${kernelVersion2.patch} | glibc v${asUtf8(versionBytes)}\n`,
        OfBridgeStderrWriterAsWrite_2,
      ),
    );
  }
  const isAncientCpu = !cpuFeaturesHasAnyAvx(cpuFeatures);
  if (!cpuFeaturesIsEmpty(cpuFeatures)) {
    viaError(() => WriteWriteFmt(writer, `CPU: ${formatted(f => cpuFeaturesFmt(cpuFeatures, f))}\n`, OfBridgeStderrWriterAsWrite_2));
  }
  viaError(() => WriteWriteFmt(writer, "Args: ", OfBridgeStderrWriterAsWrite_2));
  let argCharsLeft: usize = 196;
  const iterator = argvIter(argv());
  let count = 0;
  for (let arg = iterator.next(); arg !== null; arg = iterator.next()) {
    const i = count++;
    if (i !== 0) errorViaError(() => writer.writeAll(letters(" ")));
    try {
      WriteWriteFmt(
        writer,
        displayed(new QuotedFormatter(arg.subarray(0, Math.min(arg.length, argCharsLeft)))),
        OfBridgeStderrWriterAsWrite_2,
      );
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      throw new ThrownCrashHandlerErrorError(fmtErr(e.error));
    }
    argCharsLeft = Math.max(argCharsLeft - arg.length, 0);
    if (argCharsLeft === 0) {
      errorViaError(() => writer.writeAll(letters("...")));
      break;
    }
  }
  viaError(() => WriteWriteFmt(writer, `\n${formatted(f => formatterFmt(f))}`, OfBridgeStderrWriterAsWrite_2));
  errorViaError(() => writer.writeAll(letters("\n")));
  if (USE_MIMALLOC) {
    const elapsedMsecs: Gc<Ref<usize>> = new Ref<usize>(0);
    const userMsecs: Gc<Ref<usize>> = new Ref<usize>(0);
    const systemMsecs: Gc<Ref<usize>> = new Ref<usize>(0);
    const currentRss: Gc<Ref<usize>> = new Ref<usize>(0);
    const peakRss: Gc<Ref<usize>> = new Ref<usize>(0);
    const currentCommit: Gc<Ref<usize>> = new Ref<usize>(0);
    const peakCommit: Gc<Ref<usize>> = new Ref<usize>(0);
    const pageFaults: Gc<Ref<usize>> = new Ref<usize>(0);
    miProcessInfo(
      new ToRef<usize>(elapsedMsecs),
      new ToRef<usize>(userMsecs),
      new ToRef<usize>(systemMsecs),
      new ToRef<usize>(currentRss),
      new ToRef<usize>(peakRss),
      new ToRef<usize>(currentCommit),
      new ToRef<usize>(peakCommit),
      new ToRef<usize>(pageFaults),
    );
    viaError(() =>
      WriteWriteFmt(
        writer,
        `Elapsed: ${elapsedMsecs.value}ms | User: ${userMsecs.value}ms | Sys: ${systemMsecs.value}ms\n`,
        OfBridgeStderrWriterAsWrite_2,
      ),
    );
    // Match process.memoryUsage().rss: mi_process_info reads resident_size on macOS.
    const currentRss2 = currentRss.value;
    const peakRss2 = peakRss.value;
    // bun_fmt::bytes() — human-readable metadata, not the trace string.
    viaError(() =>
      WriteWriteFmt(
        writer,
        `RSS: ${displayed(bytes(currentRss2))} | Peak: ${displayed(bytes(peakRss2))} | Commit: ${displayed(bytes(currentCommit.value))} | Faults: ${pageFaults.value}`,
        OfBridgeStderrWriterAsWrite_2,
      ),
    );
    const reported = Bun__reported_memory_size[0];
    if (reported > 0) {
      viaError(() => WriteWriteFmt(writer, ` | Machine: ${displayed(bytes(reported))}`, OfBridgeStderrWriterAsWrite_2));
    }
    errorViaError(() => writer.writeAll(letters("\n")));
  }
  if (enableAnsiColorsStderr()) errorViaError(() => writer.writeAll(strIntoPrettyBuf("<r>", true).bytes()));
  errorViaError(() => writer.writeAll(letters("\n")));
  if (isAncientCpu) errorViaError(() => writer.writeAll(letters("CPU lacks AVX support. Consider upgrading to a newer CPU.\n")));
}

/**
 * Note to the decoder on how to process this string. This ensures backwards
 * compatibility with older versions of the tracestring.
 *
 * '1' - original. uses 7 char hash with VLQ encoded stack-frames
 * '2' - same as '1' but this build is known to be a canary build
 */
const VERSION_CHAR: string = ((): string => {
  if (IS_LINUX) return "2";
  return "1";
})();

const GIT_SHA: string = ((): string => {
  if (!(BUN_CORE_ENV_GIT_SHA === "")) return BUN_CORE_ENV_GIT_SHA.slice(0, 7);
  return "unknown";
})();

class StackLine implements Value {
  constructor(
    public address: i32,
    public object: Bytes | null,
  ) {}

  static writeEncoded(self_: Pinned<StackLine> | null, writer: Pinned<FmtAdapter<Formatter, Formatter>>): void {
    if (self_ === null) {
      errorViaError(() => writer.writeAll(letters("_")));
      return;
    }
    const object = self_.object;
    if (object !== null) {
      errorViaError(() => writer.writeAll(VLQ.encode(1).slice()));
      errorViaError(() => writer.writeAll(VLQ.encode(object.length).slice()));
      errorViaError(() => writer.writeAll(object));
    }
    errorViaError(() => writer.writeAll(VLQ.encode(self_.address).slice()));
  }
}

class TraceString implements Value {
  constructor(
    readonly trace: Lasting<usize[]>,
    readonly reason: CrashReason,
    readonly action: TraceStringAction,
  ) {}

  fmt(writer: Formatter): true | null {
    "use inline";
    // encode_trace_string takes a byte writer; bridge fmt::Formatter via adapter
    failureOf(() => encodeTraceString(this, FmtAdapter.new<Formatter, Formatter>(writer)), ThrownCrashHandlerErrorError);
    return true;
  }
}

const enum TraceStringAction {
  /** Open a pre-filled GitHub issue with the expanded trace */
  OpenIssue,
  /** View the trace with nothing else */
  ViewTrace,
}

function encodeTraceString(opts: TraceString, writer: Pinned<FmtAdapter<Formatter, Formatter>>): void {
  errorViaError(() => writer.writeAll(reportBaseUrl()));
  errorViaError(() => writer.writeAll(letters("/")));
  errorViaError(() => writer.writeAll(bytesOf(VERSION_STRING)));
  errorViaError(() => writer.writeAll(letters("/")));
  errorViaError(() => writer.writeAll(ENCODE_TRACE_STRING_TABLE));
  errorViaError(() => writeByte(writer, cmdChar() ?? ch("_"), ownWriteAll));
  errorViaError(() => writer.writeAll(bytesOf(VERSION_CHAR)));
  errorViaError(() => writer.writeAll(bytesOf(GIT_SHA)));
  const packedFeatures2 = packedFeaturesBits(packedFeatures());
  writeU64AsTwoVlqs(writer, usizeOf(packedFeatures2));
  for (const addr of opts.trace) {
    const line: Pinned<StackLine> | null = null;
    StackLine.writeEncoded(line, writer);
  }
  errorViaError(() => writer.writeAll(VLQ_ZERO.slice()));
  // The following switch must be kept in sync with `bun.report`'s decoder implementation.
  const reason = opts.reason;
  switch (reason.kind) {
    case CrashReasonKind.Panic: {
      const message = reason.value;
      errorViaError(() => writeByte(writer, ch("0"), ownWriteAll));
      const compressed = pinned(new Buf());
      const options = new Options(LEVEL_BEST, Strategy.Default, MAX_WINDOW_BITS, /* memoryLevel */ 8);
      try {
        compress(message, compressed, Container.Zlib, options);
      } catch (e) {
        if (!(e instanceof ThrownZlibErrorError)) throw e;
        const error = e.error;
        throw new ThrownCrashHandlerErrorError(
          error.kind === ZlibErrorErrorKind.Alloc
            ? { kind: CrashHandlerErrorErrorKind.Alloc }
            : { kind: CrashHandlerErrorErrorKind.Unexpected },
        );
      }
      const b64Bytes = zeros(2048);
      if (encodeLen(compressed.bytes()) > 0x800) throw new ThrownCrashHandlerErrorError({ kind: CrashHandlerErrorErrorKind.Sys });
      const b64Len = encode(b64Bytes, compressed.bytes());
      errorViaError(() => writer.writeAll(trimRight(b64Bytes.subarray(0, b64Len), letters("="))));
      break;
    }
    case CrashReasonKind.Unreachable:
      errorViaError(() => writeByte(writer, ch("1"), ownWriteAll));
      break;
    case CrashReasonKind.SegmentationFault: {
      const addr = reason.value;
      errorViaError(() => writeByte(writer, ch("2"), ownWriteAll));
      writeU64AsTwoVlqs(writer, addr);
      break;
    }
    case CrashReasonKind.IllegalInstruction: {
      const addr = reason.value;
      errorViaError(() => writeByte(writer, ch("3"), ownWriteAll));
      writeU64AsTwoVlqs(writer, addr);
      break;
    }
    case CrashReasonKind.BusError: {
      const addr = reason.value;
      errorViaError(() => writeByte(writer, ch("4"), ownWriteAll));
      writeU64AsTwoVlqs(writer, addr);
      break;
    }
    case CrashReasonKind.FloatingPointError: {
      const addr = reason.value;
      errorViaError(() => writeByte(writer, ch("5"), ownWriteAll));
      writeU64AsTwoVlqs(writer, addr);
      break;
    }
    case CrashReasonKind.DatatypeMisalignment:
      errorViaError(() => writeByte(writer, ch("6"), ownWriteAll));
      break;
    case CrashReasonKind.StackOverflow:
      errorViaError(() => writeByte(writer, ch("7"), ownWriteAll));
      break;
    case CrashReasonKind.ZigError: {
      const errName = reason.value;
      errorViaError(() => writeByte(writer, ch("8"), ownWriteAll));
      errorViaError(() => writer.writeAll(errName));
      break;
    }
    case CrashReasonKind.OutOfMemory:
      errorViaError(() => writeByte(writer, ch("9"), ownWriteAll));
      break;
    case CrashReasonKind.Abort:
      errorViaError(() => writeByte(writer, ch("a"), ownWriteAll));
      break;
    case CrashReasonKind.Trap: {
      const addr = reason.value;
      errorViaError(() => writeByte(writer, ch("b"), ownWriteAll));
      writeU64AsTwoVlqs(writer, addr);
      break;
    }
  }
  if (opts.action === TraceStringAction.ViewTrace) errorViaError(() => writer.writeAll(letters("/view")));
}

function writeU64AsTwoVlqs(writer: Pinned<FmtAdapter<Formatter, Formatter>>, addr: usize): void {
  // `as u32 as i32` reinterprets the 32-bit halves, preserving bits.
  const first = VLQ.encode(int((u64(addr) & 0xffffffff00000000n) >> 32n));
  const second = VLQ.encode(int(u64(addr) & 0xffffffffn) | 0);
  errorViaError(() => writer.writeAll(first.slice()));
  errorViaError(() => writer.writeAll(second.slice()));
}

/**
 * From now on, prevent crashes from being reported to bun.report or the URL overridden in
 * BUN_CRASH_REPORT_URL. Should only be used for tests that are going to intentionally crash,
 * so that they do not fail CI due to having a crash reported. And those cases should guard behind
 * a feature flag and call right before the crash, in order to make sure that crashes other than
 * the expected one are not suppressed.
 */
export function suppressReporting(): void {
  SUPPRESS_REPORTING[0] = true;
}

class Room20Usize implements Value {
  constructor(readonly all: Inline<Lasting<usize[]>, 20>) {}
}

function viaError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    throw new ThrownCrashHandlerErrorError(fmtErr(e.error));
  }
}
