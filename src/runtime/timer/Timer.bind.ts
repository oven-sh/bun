import * as b from "../../codegen/bindgen-lib.ts";
import * as table from "../../codegen/builtins/lib.ts";

export default b.module({ rustPath: "crate::timer::timer::internal_bindings" });

export const timerClockMs = b.fn({ returns: b.f64 });
/** `timerClockMs()` if `timer` still waits and its `_idleTimeout` is `idleTimeout`, -1 if not. */
export const timerClockMsIfArmed = b.fn({ args: { timer: b.any, idleTimeout: b.f64 }, returns: b.f64 });
export const monotonicNowMs = b.fn({ returns: b.f64 });
export const setCronClock = b.fn({ args: { ms: b.f64.optional }, length: 1, returns: b.f64 });
export const setNextTimerId = b.fn({ args: { id: b.u64.optional }, length: 1, capability: "heap", throws: true });

// These change the state of the native timer and its place among the timers that wait. None of them keeps the wrapper or hands it to anybody but the caller.
const inspectsTimer = { this: table.inspected };
const answersTimer = { this: [table.returned] };
// The handle of the native timer holds the wrapper again. Only the firing takes it out, as `this` of the callback of that timer, which the entry that stored the callback says.
const keepsTimer = { this: [table.returned, table.storedIn(table.nativeCell("Timeout.wrapper"))] };

const chainable = {
  returns: b.self,
  passThis: true,
  answersThis: true,
  invalidThis: "undefined",
  uses: answersTimer,
} as const;
const ref = { ...chainable, rustName: "do_ref" } as const;
const unref = { ...chainable, rustName: "do_unref" } as const;
const destroyed = { getter: b.bool, pure: true } as const;
const hasRef = { returns: b.bool, invalidThis: "undefined", uses: inspectsTimer } as const;
const dispose = { capability: "js", invalidThis: "undefined", name: "", uses: inspectsTimer } as const;
const toPrimitive = { returns: b.u64, invalidThis: "undefined", name: "", uses: inspectsTimer } as const;

export const Timeout = b.class({
  rustPath: "crate::timer::TimeoutObject",
  refCounted: true,
  types: [table.exactType("$Node.Timeout"), table.exactType("$Bindgen.Timeout")],
  construct: "illegal",
  internalFields: ["arguments", "callback", "idleTimeout", "repeat", "idleStart"],
  proto: {
    _destroyed: destroyed,
    _idleStart: { getter: b.any, setter: { capability: "js" }, passThis: true },
    _idleTimeout: { setter: true, internalField: "idleTimeout" },
    _onTimeout: { getter: b.any, setter: { capability: "js" }, passThis: true },
    _repeat: { setter: true, internalField: "repeat" },
    close: { ...chainable, capability: "js" },
    hasRef,
    ref,
    refresh: { ...chainable, capability: "js", uses: keepsTimer },
    unref,
    "@@dispose": dispose,
    "@@toPrimitive": { ...toPrimitive, throws: true },
  },
});

// For a timer that a startup snapshot saves and restores.
export const timerDelay = b.fn({ args: { timer: Timeout }, returns: b.u32 });
export const timerRepeats = b.fn({ args: { timer: Timeout }, returns: b.bool });
export const timerWasCleared = b.fn({ args: { timer: Timeout }, returns: b.bool });
export const markAsFired = b.fn({ args: { timer: Timeout } });
export const firstTimerId = b.fn({ returns: b.u64 });
export const replaceNextTimerId = b.fn({ args: { id: b.u64 }, returns: b.u64 });

export const Immediate = b.class({
  rustPath: "crate::timer::ImmediateObject",
  refCounted: true,
  construct: "illegal",
  internalFields: ["arguments", "callback"],
  proto: {
    _destroyed: destroyed,
    hasRef,
    ref,
    unref,
    "@@dispose": dispose,
    "@@toPrimitive": toPrimitive,
  },
});
