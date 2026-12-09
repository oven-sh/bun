"use on demand";
import { systemHasRoom } from "../../../../rust/calls.ts";
import { letters } from "dough";
import { CrashReasonKind, TraceSeedKind, crashHandler, panicImpl } from "../../../crash-handler/index.ts";

export function segfault(): void {
  "use inline";
  crashHandler({ kind: CrashReasonKind.SegmentationFault, value: 0xdeadbeef }, { kind: TraceSeedKind.None });
}

export function segfaultHoldingThreadSuspendLock(): void {
  segfault();
}

export function rustPanic(): void {
  "use inline";
  panicImpl(letters("invoked rustPanic() handler"), null);
}

export function stackOverflow(): void {
  "use inline";
  crashHandler({ kind: CrashReasonKind.StackOverflow }, { kind: TraceSeedKind.None });
}

export function abort(): void {
  "use inline";
  crashHandler({ kind: CrashReasonKind.Abort }, { kind: TraceSeedKind.None });
}

export function trap(): void {
  "use inline";
  crashHandler({ kind: CrashReasonKind.Trap, value: 0 }, { kind: TraceSeedKind.None });
}

export function outOfMemory(): void {
  "use inline";
  crashHandler({ kind: CrashReasonKind.OutOfMemory }, { kind: TraceSeedKind.None });
}

export function operatorNew(nothrow: boolean): boolean | null {
  "use inline";
  const refused = !systemHasRoom(0x3fffffffffff);
  if (refused && !nothrow) outOfMemory();
  return nothrow ? refused : null;
}
