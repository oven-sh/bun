import * as b from "../../codegen/bindgen-lib.ts";
import * as table from "../../codegen/builtins/lib.ts";
import { EventTarget } from "./EventTarget.bind.ts";

const js = { capability: "js", throws: true } as const;
const allocates = { capability: "heap", throws: true } as const;
const withThis = { ...allocates, passThis: true } as const;
/** A class of `src/js` that can be cloned makes its own clones. */
const readsClone = { ...js, passThis: true } as const;
const name = b.string.atom;
const time = b.f64.loose.finite;
const each = <T>(names: readonly string[], value: T) => Object.fromEntries(names.map(name => [name, value]));

// `finish.PerformanceObserver` in src/js/internal/v8/snapshot_natives.ts repeats this order.
export const PerformanceEntryType = b.enumeration(
  { Mark: "mark", Measure: "measure", Resource: "resource", Navigation: "navigation" },
  { toJS: true },
);

const partsOfEntry = { name: b.string.local, entryType: PerformanceEntryType, startTime: b.f64, duration: b.f64 };
export const PerformanceEntryJSON = b.dictionary(partsOfEntry, { toJS: true });
export const PerformanceEntry = b.class({
  rustPath: "crate::webcore::PerformanceEntryRef",
  rustTarget: "crate::webcore::PerformanceEntry",
  webIDL: true,
  final: false,
  structSize: 8,
  thisValue: "this_value",
  construct: "illegal",
  internalFields: { name: b.string.local, detail: b.any },
  proto: {
    name: { getter: b.string.local, ...withThis },
    entryType: { getter: PerformanceEntryType, capability: "heap" },
    startTime: { getter: b.f64, pure: true },
    duration: { getter: b.f64, pure: true },
    toJSON: { returns: b.any, checksTermination: true, rustName: "to_json", ...withThis },
    "@@inspectCustom": {
      args: { depth: b.any, options: b.any, inspect: b.any },
      returns: b.any,
      length: 2,
      invalidThis: "accept",
      ...js,
    },
  },
});

export const UserTimingJSON = b.dictionary({ ...partsOfEntry, detail: b.any }, { toJS: true });
const userTiming = {
  detail: { getter: b.any, ...readsClone },
  toJSON: { returns: b.any, checksTermination: true, rustName: "to_json", enumerable: false, ...readsClone },
};

export const PerformanceMarkOptions = b.dictionary({ detail: b.any, startTime: b.any }, { webIDL: true });
const markOptions = PerformanceMarkOptions.nullable.default({});
export const PerformanceMark = b.class({
  rustPath: "crate::webcore::PerformanceMark",
  extends: PerformanceEntry,
  webIDL: true,
  construct: {
    args: { name, options: markOptions },
    uses: { options: [table.everything] },
    requiredArguments: 1,
    passStructure: "onDemand",
    fresh: true,
    ...js,
  },
  proto: userTiming,
});

export const MarkOrTime = b.union({ time: b.f64.finite, mark: name });
export const PerformanceMeasureOptions = b.dictionary(
  { detail: b.any, duration: time.optional, end: MarkOrTime.optional, start: MarkOrTime.optional },
  { webIDL: true },
);
export const StartOrMeasureOptions = b.union({ neither: b.null, options: PerformanceMeasureOptions, mark: name });
export const PerformanceMeasure = b.class({
  rustPath: "crate::webcore::PerformanceMeasure",
  extends: PerformanceEntry,
  webIDL: true,
  construct: "illegal",
  proto: userTiming,
});
/** For a startup snapshot: one that `performance.clearMeasures()` has removed. */
export const createUnbufferedMeasure = b.fn({
  args: { name, start: b.f64, end: b.f64, detail: b.any },
  returns: b.instance(() => PerformanceEntry),
  rustPath: "crate::webcore::PerformanceMeasure::create_unbuffered",
  ...js,
});

/** In the order of `Attribute` in PerformanceResourceTiming.rs. */
const resourceAttributes = [
  "initiatorType",
  "nextHopProtocol",
  "workerStart",
  "redirectStart",
  "redirectEnd",
  "fetchStart",
  "domainLookupStart",
  "domainLookupEnd",
  "connectStart",
  "connectEnd",
  "secureConnectionStart",
  "requestStart",
  "finalResponseHeadersStart",
  "firstInterimResponseStart",
  "responseStart",
  "responseEnd",
  "transferSize",
  "encodedBodySize",
  "decodedBodySize",
  "deliveryType",
  "responseStatus",
  "renderBlockingStatus",
  "contentType",
  "contentEncoding",
];
export const PerformanceResourceTiming = b.class({
  rustPath: "crate::webcore::PerformanceResourceTiming",
  extends: PerformanceEntry,
  webIDL: true,
  nodeInvalidThis: true,
  construct: "illegal",
  proto: {
    ...each(resourceAttributes, { getter: b.any, ...readsClone }),
    toJSON: { returns: b.any, checksTermination: true, rustName: "to_json", ...readsClone },
  },
});

const never = (getter: typeof b.f64 | typeof b.string) => ({ getter, rustName: "never" });
export const PerformanceServerTiming = b.class({
  rustPath: "crate::webcore::PerformanceServerTiming",
  webIDL: true,
  construct: "illegal",
  proto: {
    name: never(b.string),
    duration: never(b.f64),
    description: never(b.string),
    toJSON: { returns: b.object, checksTermination: true, capability: "heap", rustName: "to_json" },
  },
});

const momentsOfPageLoad = [
  "navigationStart",
  "unloadEventStart",
  "unloadEventEnd",
  "redirectStart",
  "redirectEnd",
  "fetchStart",
  "domainLookupStart",
  "domainLookupEnd",
  "connectStart",
  "connectEnd",
  "secureConnectionStart",
  "requestStart",
  "responseStart",
  "responseEnd",
  "domLoading",
  "domInteractive",
  "domContentLoadedEventStart",
  "domContentLoadedEventEnd",
  "domComplete",
  "loadEventStart",
  "loadEventEnd",
];
export const PerformanceTimingJSON = b.dictionary(each(momentsOfPageLoad, b.u32), { toJS: true });
export const PerformanceTiming = b.class({
  rustPath: "crate::webcore::PerformanceTiming",
  webIDL: true,
  outlivesFeature: true,
  construct: "illegal",
  proto: {
    ...each(momentsOfPageLoad, { getter: b.u32, pure: true, rustName: "moment" }),
    toJSON: { returns: b.any, checksTermination: true, rustName: "to_json", ...allocates },
  },
});

const lists = (messageOfMissingArgument: { webIDL: boolean }) => {
  const list = { returns: b.jsArray, ...withThis };
  const byArgument = { requiredArguments: 1, ...messageOfMissingArgument, ...list };
  return {
    getEntries: list,
    getEntriesByType: { args: { type: name }, ...byArgument },
    getEntriesByName: { args: { name, type: name.optional }, ...byArgument },
  };
};

export const PerformanceObserverEntryList = b.class({
  rustPath: "crate::webcore::PerformanceObserverEntryList",
  webIDL: true,
  construct: "illegal",
  proto: lists({ webIDL: true }),
});

export const PerformanceObserverInit = b.dictionary({ buffered: b.bool.loose.default(false) }, { webIDL: true });
export const PerformanceObserver = b.class({
  rustPath: "crate::webcore::PerformanceObserverRef",
  rustTarget: "crate::webcore::PerformanceObserver",
  webIDL: true,
  thisValue: "this_value",
  construct: {
    args: { callback: b.callable },
    expected: { callback: "Argument 1 ('callback') to the PerformanceObserver constructor must be a function" },
    requiredArguments: 1,
    capability: "heap",
    passStructure: true,
  },
  internalFields: { callback: b.callable, performance: b.instance(() => Performance), asyncContext: b.any },
  proto: {
    observe: { args: { options: PerformanceObserverInit.nullable.default({}).withValue }, passThis: true, ...js },
    disconnect: { capability: "heap", passThis: true },
    takeRecords: { returns: b.jsArray, ...withThis },
  },
  static: {
    supportedEntryTypes: { getter: b.jsArray, looksLikeData: true, ...allocates },
  },
  calledFromCpp: {
    /** A bit for each `PerformanceEntryType`. */
    observedTypes: { returns: b.u8 },
    isTypeObserver: { returns: b.bool },
  },
});

export const PerformanceJSON = b.dictionary(
  { timeOrigin: b.f64, timing: b.instance(() => PerformanceTiming) },
  { toJS: true },
);
const clear = { args: { name: name.refusingSymbolAsNode.optional } };
export const Performance = b.class({
  rustPath: "crate::webcore::Performance",
  extends: EventTarget,
  webIDL: true,
  outlivesFeature: true,
  construct: "illegal",
  memoryCost: true,
  internalFields: { timing: b.instance(() => PerformanceTiming) },
  ownClocks: ["now"],
  proto: {
    timeOrigin: { getter: b.f64 },
    timing: { getter: b.instance(() => PerformanceTiming), capability: "heap", passThis: true },
    onresourcetimingbufferfull: { getter: b.any, setter: true, ...withThis },
    toJSON: { returns: b.any, checksTermination: true, rustName: "to_json", ...withThis },
    ...lists({ webIDL: false }),
    clearResourceTimings: {},
    setResourceTimingBufferSize: { args: { maxSize: b.any }, requiredArguments: 1, ...js },
    mark: {
      args: { name: name.refusingSymbolAsNode, options: markOptions },
      returns: b.instance(() => PerformanceEntry),
      requiredArguments: 1,
      passThis: true,
      ...js,
    },
    clearMarks: clear,
    measure: {
      args: { name, startOrOptions: StartOrMeasureOptions, endMark: name.optional },
      returns: b.instance(() => PerformanceEntry),
      requiredArguments: 1,
      length: 1,
      passThis: true,
      ...js,
    },
    clearMeasures: clear,
    markResourceTiming: {
      args: {
        timingInfo: b.any,
        requestedUrl: name,
        initiatorType: b.any,
        globalScope: b.any,
        cacheMode: b.any,
        bodyInfo: b.any,
        responseStatus: b.any,
        deliveryType: b.any,
      },
      returns: b.instance(() => PerformanceEntry),
      length: 7,
      // undici calls it without a receiver.
      invalidThis: "accept",
      ...js,
    },
  },
  calledFromCpp: {
    createForRealm: { static: true, returns: b.any, capability: "heap" },
    /** Arrays, for a startup snapshot. */
    marksAndMeasures: { returns: b.any, ...withThis },
    observers: { returns: b.any, ...withThis },
  },
});
