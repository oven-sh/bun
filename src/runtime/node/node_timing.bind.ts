import * as b from "../../codegen/bindgen-lib.ts";

export default b.module({ rustPath: "crate::node::node_timing" });

export const LoopTimes = b.dictionary({ idle: b.f64, active: b.f64 });

export const didLoadPerfHooks = b.fn({});
export const enableLoopMetrics = b.fn({});
export const milestone = b.fn({ args: { index: b.u32 }, returns: b.f64 });
/** `null` until the event loop has started. */
export const loopTimes = b.fn({ returns: LoopTimes.nullable });
export const loopCounter = b.fn({ args: { index: b.u32 }, returns: b.f64 });
export const loopCounterBigInt = b.fn({ args: { index: b.u32 }, returns: b.u64.asBigInt });
