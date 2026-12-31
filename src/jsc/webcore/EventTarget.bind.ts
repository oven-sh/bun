import * as b from "../../codegen/bindgen-lib.ts";
import { targetsOfEventsCell } from "../../codegen/builtins/host/native-cells.ts";
import * as table from "../../codegen/builtins/lib.ts";
import { Event } from "./Event.bind.ts";

export default b.module({ rustPath: "crate::webcore::event_target" });

const flag = b.bool.loose.default(false);
const js = { capability: "js", throws: true } as const;

export const EventListenerOptions = b.dictionary({ capture: flag }, { webIDL: true });
export const AddEventListenerOptions = b.dictionary(
  {
    capture: flag,
    once: flag,
    passive: flag,
    signal: b.instance(() => AbortSignal).optional,
    kResistStopPropagation: { type: flag, private: true, rustName: "resist_stop_propagation" },
    kWeakHandler: { type: b.any, private: true, rustName: "weak_owner" },
  },
  { webIDL: true },
);
export const ListenerToAdd = b.union({ undefined: b.undefined, null: b.null, object: b.object });
export const OptionsToRemove = b.union({ options: EventListenerOptions, capture: b.bool.loose });
export const OptionsToAdd = b.union({ options: AddEventListenerOptions, capture: b.bool.loose });

const nodeArgumentChecks = { webIDL: false, checksTermination: true } as const;
const eventHandler = { getter: b.any, capability: "heap", throws: true, passThis: true, setter: true } as const;

export const EventTarget = b.class({
  rustPath: "crate::webcore::EventTarget",
  webIDL: true,
  final: false,
  structSize: 24,
  structForCppSubclass: "in_realm",
  immutablePrototype: true,
  construct: { capability: "heap", passStructure: true, fresh: true },
  internalFields: {
    firstKept: b.any,
    otherKept: b.cell(
      "JSC::JSCellButterfly",
      "JavaScriptCore/JSCellButterfly.h",
      "bindgen::JsHidden<'a, bindgen::Slots<JSValue>>",
    ),
  },
  proto: {
    addEventListener: {
      args: { type: b.string.atom, listener: ListenerToAdd, options: OptionsToAdd },
      expected: { listener: ["EventListener"] },
      requiredArguments: 2,
      ...nodeArgumentChecks,
      length: 2,
      passThis: true,
      standInForThis: "global_scope_exposed_as",
      ...js,
    },
    removeEventListener: {
      args: { type: b.string.atom, listener: b.object.nullable, options: OptionsToRemove },
      expected: { listener: ["EventListener"] },
      requiredArguments: 2,
      ...nodeArgumentChecks,
      length: 2,
      capability: "heap",
      passThis: true,
      standInForThis: "global_scope_for",
    },
    dispatchEvent: {
      args: { event: b.instance(() => Event) },
      expected: { event: ["Event"] },
      returns: b.bool,
      requiredArguments: 1,
      ...nodeArgumentChecks,
      passThis: true,
      standInForThis: "global_scope_exposed_as",
      ...js,
    },
  },
  calledFromCpp: {
    /** `undefined` if `value` is no event target, `null` if it has no listener. */
    listenersForInspector: { static: true, args: { value: b.any }, returns: b.any, capability: "heap", throws: true },
    /** `[type, callback, flags, signal]` for each listener of a target or a global object. */
    listenersForSnapshot: { static: true, args: { target: b.any }, returns: b.any, capability: "heap", throws: true },
    addListenerFromSnapshot: {
      static: true,
      args: { target: b.any, type: b.any, callback: b.any, flags: b.u8, signal: b.any },
      ...js,
    },
    /** A boolean. */
    hasListenersFor: { args: { type: b.any }, returns: b.any, ...js },
    fireMessageEvent: { args: { type: b.any, data: b.any }, passThis: true, ...js },
  },
});

export const ListenerForInspector = b.dictionary(
  { callback: b.object, capture: b.bool, passive: b.bool, once: b.bool },
  { toJS: true },
);

export const AbortSignal = b.class({
  rustPath: "crate::webcore::AbortSignalRef",
  extends: EventTarget,
  webIDL: true,
  outlivesFeature: true,
  construct: "illegal",
  thisValue: "this_value",
  memoryCost: true,
  internalFields: {
    reason: b.any,
    asyncContext: b.any,
    // Of a dependent signal: the sources that have an `asyncContext`.
    sourcesWithContext: b.cell(
      "JSC::JSCellButterfly",
      "JavaScriptCore/JSCellButterfly.h",
      "bindgen::JsHidden<'a, bindgen::Slots<JSValue>>",
    ),
  },
  proto: {
    aborted: { getter: b.bool, pure: true },
    reason: { getter: b.any, capability: "heap" },
    onabort: eventHandler,
    throwIfAborted: { capability: "heap", throws: true },
    /** `callAbortListener` for a compiled program, which has the class of events only if it has signals. */
    callListener: {
      args: { listener: b.callable },
      privateSymbol: "callAbortListener",
      passThis: true,
      ...js,
    },
  },
  static: {
    abort: { args: { reason: b.any }, returns: b.instance(() => AbortSignal), length: 0, capability: "heap" },
    timeout: {
      args: { milliseconds: b.u64.enforceRange() },
      returns: b.instance(() => AbortSignal),
      requiredArguments: 1,
      capability: "heap",
    },
    any: { args: { signals: b.any }, returns: b.instance(() => AbortSignal), ...js },
  },
  calledFromCpp: {
    isAborted: { returns: b.bool, rustName: "get_aborted" },
    abortReason: { returns: b.any, capability: "heap", rustName: "get_reason" },
    /** It returns the `id`, which is not 0. */
    addAbortAlgorithm: { args: { algorithm: b.any }, returns: b.any, capability: "heap", throws: true, passThis: true },
    removeAbortAlgorithm: { args: { id: b.f64 }, capability: "heap", passThis: true },
    countDependents: { returns: b.u32 },
    /** An array, if `AbortSignal.any()` has made it. */
    sources: { returns: b.any, capability: "heap", throws: true },
  },
  calledFromRust: {
    /** Node.js keeps the set of dependent signals under a symbol of the source signal. */
    exposeDependents: { capability: "heap" },
  },
});

export const AbortController = b.class({
  rustPath: "crate::webcore::AbortController",
  webIDL: true,
  outlivesFeature: true,
  construct: { capability: "heap", passStructure: true, fresh: true },
  proto: {
    signal: { getter: b.instance(() => AbortSignal), capability: "heap", passThis: true },
    abort: { args: { reason: b.any }, length: 0, passThis: true, ...js },
  },
  internalFields: { signal: b.instance(() => AbortSignal) },
  calledFromCpp: {
    createForStream: { static: true, returns: b.any, capability: "heap" },
    abortForStream: { args: { reason: b.any }, capability: "js", throws: true, passThis: true },
    signal: { returns: b.any, capability: "heap", passThis: true, rustName: "get_signal" },
  },
});

export const getEventListeners = b.fn({
  args: { target: b.any, type: b.string.atom },
  returns: b.jsArray,
  uses: { target: table.retainedByNativeCode, type: [table.runs("ToPrimitive")] },
  checksTermination: true,
  ...js,
});
export const countEventListeners = b.fn({
  args: { target: b.any, type: b.any },
  returns: b.u32.optional,
  runsOnlyOperandCode: true,
  uses: { target: table.inspected, type: [table.runs("ToPrimitive")] },
  reads: ["ExternalState"],
  checksTermination: true,
  ...js,
});

export const getMaxListeners = b.fn({
  args: { target: b.any },
  returns: b.f64.optional,
  uses: { target: table.inspected },
  reads: ["ExternalState"],
  capability: "heap",
});
/** Without a target it sets the default. */
export const setMaxListeners = b.fn({
  // A startup snapshot knows it by this name.
  name: "setEventTargetMaxListeners",
  args: { target: b.any, count: b.f64 },
  uses: { target: table.inspected },
  writes: ["ExternalState"],
  capability: "heap",
});

/** As if `abort` were being dispatched on the signal. */
export const callAbortListener = b.fn({
  args: { signal: b.any, listener: b.callable },
  uses: {
    signal: [...table.retainedByNativeCode, table.storedIn(table.nativeCell(targetsOfEventsCell))],
    listener: [
      table.called({
        afterwards: "TouchesOnlyWhatRowNames",
        times: "Once",
        this: table.undefined,
        args: [table.instance("Event")],
        result: "Ignored",
      }),
    ],
  },
  ...js,
});
/** Unlike `AbortController.prototype.abort`, it keeps a reason that is `undefined`. */
export const abortWithReason = b.fn({ args: { signal: b.any, reason: b.any }, ...js });

/** The key of `kWeakHandler` in `AddEventListenerOptions`. */
export const weakHandlerSymbol = b.fn({
  returns: b.any,
  capability: "heap",
  cppSymbol: "Bun__EventTarget__weakHandlerSymbol",
});

// For `NodeEventTarget`. They do nothing with a `target` that is no `EventTarget`.
export const addNodeStyleListener = b.fn({
  args: { target: b.any, type: b.string.atom, listener: b.object, once: b.bool },
  ...js,
});
export const emitEvent = b.fn({ args: { target: b.any, event: b.any, value: b.any }, ...js });
export const eventNames = b.fn({ args: { target: b.any }, returns: b.jsArray, capability: "heap", throws: true });
export const removeListenersOfType = b.fn({ args: { target: b.any, type: b.string.atom }, capability: "heap" });

export const reportRejection = b.fn({ args: { reason: b.any }, export: "Bun__EventTarget__reportRejection", ...js });
export const reportRejectionOnNextTick = b.fn({
  args: { reason: b.any },
  export: "Bun__EventTarget__reportRejectionOnNextTick",
  ...js,
});
