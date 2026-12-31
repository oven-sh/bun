import * as b from "../../codegen/bindgen-lib.ts";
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
  },
  { webIDL: true },
);
export const ListenerToAdd = b.union({ undefined: b.undefined, null: b.null, object: b.object });
export const OptionsToRemove = b.union({ options: EventListenerOptions, capture: b.bool.loose });
export const OptionsToAdd = b.union({ options: AddEventListenerOptions, capture: b.bool.loose });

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
      expected: { listener: "Argument 2 ('listener') to EventTarget.addEventListener must be an object" },
      requiredArguments: 2,
      length: 2,
      passThis: true,
      standInForThis: "global_scope_exposed_as",
      ...js,
    },
    removeEventListener: {
      args: { type: b.string.atom, listener: b.object.nullable, options: OptionsToRemove },
      expected: { listener: "Argument 2 ('listener') to EventTarget.removeEventListener must be an object" },
      requiredArguments: 2,
      length: 2,
      capability: "heap",
      passThis: true,
      standInForThis: "global_scope_for",
    },
    dispatchEvent: {
      args: { event: b.instance(() => Event) },
      expected: { event: "Argument 1 ('event') to EventTarget.dispatchEvent must be an instance of Event" },
      returns: b.bool,
      requiredArguments: 1,
      passThis: true,
      standInForThis: "global_scope_exposed_as",
      ...js,
    },
  },
  calledFromCpp: {
    /** `undefined` if `value` is no event target, `null` if it has no listener. */
    listenersForInspector: { static: true, args: { value: b.any }, returns: b.any, capability: "heap", throws: true },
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
  ownerTakesTasks: true,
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
    // The reads call listeners only with threads, which is what their entries in web-constructors.builtins.ts say.
    aborted: { getter: b.bool, ...js, passThis: true, threads: "any" },
    reason: { getter: b.any, ...js, passThis: true, threads: "any" },
    onabort: eventHandler,
    throwIfAborted: { ...js, passThis: true, threads: "any" },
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
    findStandIn: { returns: b.any, capability: "heap", passThis: true, threads: "any" },
    createStandIn: { returns: b.any, capability: "heap", passThis: true, threads: "any" },
    isAbortingInsideRead: { static: true, returns: b.bool },
    isAheadOfAbortTask: { static: true, returns: b.bool },
    hasSeenAborts: { static: true, returns: b.bool },
    deliverSeenAborts: { static: true, ...js },
    isAborted: { returns: b.bool, capability: "heap", passThis: true, rustName: "is_aborted_for_consumer" },
    abortReason: { returns: b.any, capability: "heap", passThis: true, rustName: "reason_for_consumer" },
    /** It returns the `id`, which is not 0. */
    addAbortAlgorithm: { args: { algorithm: b.any }, returns: b.any, capability: "heap", throws: true, passThis: true },
    removeAbortAlgorithm: { args: { id: b.f64 }, capability: "heap", passThis: true },
  },
});

export const AbortController = b.class({
  rustPath: "crate::webcore::AbortController",
  webIDL: true,
  outlivesFeature: true,
  construct: { capability: "heap", passStructure: true, fresh: true },
  proto: {
    signal: { getter: b.instance(() => AbortSignal), capability: "heap", passThis: true, threads: "any" },
    abort: { args: { reason: b.any }, length: 0, passThis: true, ...js, threads: "any" },
  },
  internalFields: { signal: b.instance(() => AbortSignal) },
  calledFromCpp: {
    createForStream: { static: true, returns: b.any, capability: "heap" },
    abortForStream: { args: { reason: b.any }, capability: "js", throws: true, passThis: true, threads: "any" },
    signal: { returns: b.any, capability: "heap", passThis: true, rustName: "get_signal", threads: "any" },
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

export const reportRejection = b.fn({ args: { reason: b.any }, export: "Bun__EventTarget__reportRejection", ...js });
export const reportRejectionOnNextTick = b.fn({
  args: { reason: b.any },
  export: "Bun__EventTarget__reportRejectionOnNextTick",
  ...js,
});
