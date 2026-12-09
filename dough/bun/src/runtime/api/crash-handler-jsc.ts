"use on demand";
import { bytesOf } from "../../../rust/bytes.ts";
import { maxI64 } from "../../../rust/integers.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { letters, wrapU64 } from "dough";
import { PACKED_FEATURES_LIST } from "../../analytics/index.ts";
import { GIT_SHA, IS_LINUX } from "../../bun-core/env.ts";
import { SignalCode, package_json_version, raiseIgnoringPanicHandler as globalRaiseIgnoringPanicHandler } from "../../bun-core/global.ts";
import { name } from "../../bun-core/output.ts";
import { CoreString } from "../../bun-core/string/index.ts";
import { milliTimestamp } from "../../bun-core/util.ts";
import { FeatureData } from "../../codegen/generated-bindgen-bun-runtime.ts";
import { handleRootError, panicImpl } from "../../crash-handler/index.ts";
import { cloneLatin1 } from "../../model/core/string.ts";
import { segfault } from "../../model/runtime/api/crash-handler-jsc.ts";

export function getMachOImageZeroOffset(): number | null {
  return null;
}

/**
 * Triggers a segfault with the fault PC inside a system DLL rather than
 * inside bun.exe. Exercises the Windows fault-context unwinder: the walk
 * must recover the bun frames that called into the DLL.
 */
export function segfaultInDll(): void {
  "use inline";
  // `RtlFillMemory` is exported by ntdll.dll, so the faulting
  // instruction is outside bun.exe's image.
  // No equivalent on POSIX (the fault-context walk is fp-based and
  // doesn't care which image the fault is in); fall through to the
  // in-bun segfault so the test hook is defined everywhere.
  segfault();
}

export function panic(): void {
  "use inline";
  panicImpl(letters("invoked crashByPanic() handler"), null);
}

/**
 * Dies like foreign native code, with Bun's crash handler provably out
 * of the way on both platforms: `__fastfail` on Windows (uncatchable,
 * exit code 0xC0000409, same as UCRT abort(), Rust aborts, /GS checks)
 * and a raw SIGABRT on POSIX (handlers reset first, like the
 * `raiseIgnoringPanicHandler` binding below). The `abort` binding
 * above is the opposite: it routes into the crash handler on purpose.
 */
export function fastfail(): void {
  "use inline";
  globalRaiseIgnoringPanicHandler(SignalCode.SIGABRT);
}

export function rootError(): void {
  "use inline";
  handleRootError("Unexpected", name);
}

export function raiseIgnoringPanicHandler(): void {
  "use inline";
  globalRaiseIgnoringPanicHandler(SignalCode.SIGSEGV);
}

/**
 * Whether a stack trace from below a frame with a signed return address,
 * trimmed to that address, starts there: the walk and the address to trim by
 * must both come without the signature. `null` where the test does not run.
 */
export function stackTraceStartsAtSignedReturnAddress(): boolean | null {
  "use inline";
  // PACIASP
  // AUTIASP
  // x20 outlives the call, and nothing writes x8 before it.
  return null;
}

export function getFeatureData(): FeatureData {
  // Not `static_`: a feature can be named like a common string ("s3").
  // This is the source of truth for the git sha.
  // Not the github ref or the git tag.
  const features = pinned(new Vec<CoreString>());
  features.reserve(PACKED_FEATURES_LIST.length);
  for (const item of PACKED_FEATURES_LIST) features.push(cloneLatin1(bytesOf(item)));
  return new FeatureData(
    features,
    CoreString.staticString(package_json_version),
    IS_LINUX,
    /* revision */ CoreString.staticString(GIT_SHA),
    /* generatedAt */ wrapU64(maxI64(milliTimestamp(), 0n)),
  );
}
