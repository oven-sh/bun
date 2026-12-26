import * as b from "../../codegen/bindgen-lib.ts";
import { EventTarget } from "./EventTarget.bind.ts";

export default b.module({ rustPath: "crate::webcore::worker_threads" });

export const WorkerHeapStatistics = b.dictionary(
  {
    total_heap_size: b.f64,
    total_heap_size_executable: b.f64,
    total_physical_size: b.f64,
    total_available_size: b.f64,
    used_heap_size: b.f64,
    heap_size_limit: b.f64,
    malloced_memory: b.f64,
    peak_malloced_memory: b.f64,
    does_zap_garbage: b.bool,
    number_of_native_contexts: b.f64,
    number_of_detached_contexts: b.f64,
    total_global_handles_size: b.f64,
    used_global_handles_size: b.f64,
    external_memory: b.f64,
    total_allocated_bytes: b.f64,
  },
  { toJS: true },
);
export const ThreadCpuUsage = b.dictionary({ user: b.f64, system: b.f64 }, { toJS: true });
export const EventLoopTimes = b.dictionary({ idle: b.f64, active: b.f64 }, { toJS: true });
export const MessageFromPort = b.dictionary({ message: b.any }, { toJS: true });

const eventHandler = { getter: b.any, capability: "heap", throws: true, passThis: true, setter: true } as const;
const js = { capability: "js", throws: true } as const;
const request = { returns: b.any, ...js } as const;

export const Worker = b.class({
  rustPath: "crate::webcore::WorkerRef",
  rustTarget: "crate::webcore::Worker",
  extends: EventTarget,
  webIDL: true,
  thisValue: "this_value",
  construct: {
    // node:worker_threads passes its own object as the third argument.
    args: { filename: b.any, options: b.any, rest: b.any.variadic },
    requiredArguments: 1,
    length: 1,
    passStructure: "onDemand",
    ...js,
  },
  internalFields: { asyncContext: b.any },
  proto: {
    onerror: eventHandler,
    onmessage: eventHandler,
    onmessageerror: eventHandler,
    postMessage: { args: { message: b.any, options: b.any }, requiredArguments: 1, length: 1, ...js },
    ref: { rustName: "do_ref" },
    terminate: {},
    threadId: { getter: b.f64, configurable: false },
    unref: { rustName: "do_unref" },
    getHeapSnapshot: { args: { options: b.any }, length: 0, ...request },
    getHeapStatistics: request,
    startCpuProfileInternal: { enumerable: false, ...request },
    stopCpuProfileInternal: { enumerable: false, ...request },
    heapProfileInternal: { args: { interval: b.any, stackDepth: b.any }, length: 0, enumerable: false, ...request },
    cpuUsageInternal: { enumerable: false, ...request },
    loopTimesInternal: { returns: b.any, capability: "heap", throws: true, enumerable: false },
  },
  calledFromCpp: {
    /** A string, or `undefined`. */
    name: { returns: b.any, capability: "heap" },
    wasTerminated: { returns: b.bool },
  },
});

const toParent = { args: { message: b.any, options: b.any }, length: 1, ...js } as const;
/** That of the global object. */
export const postMessage = b.fn(toParent);
/** The same, whatever script has done to the global object. */
export const postMessageToParent = b.fn({
  ...toParent,
  name: "postMessage",
  rustPath: "crate::webcore::worker_threads::post_message",
});

/** What src/js/node/worker_threads.ts starts from. */
export const binding = b.value({ returns: b.any, ...js });
export const nodeWorkerConstructor = b.value({ returns: b.any, capability: "heap" });

/** For src/js/internal/worker/bootstrap.ts, ahead of the entry point. `reportError` gets what the worker does not catch. */
export const configure = b.fn({
  args: { runsScript: b.bool, preloads: b.array(b.string), reportError: b.callable },
  capability: "heap",
});
/** For `trackUnmanagedFds`. Each answers whether the set has changed. */
export const addUnmanagedFd = b.fn({ args: { fd: b.u32.wrap }, returns: b.bool });
export const removeUnmanagedFd = b.fn({ args: { fd: b.u32.wrap }, returns: b.bool });
/** For `--experimental-web-worker`, if `url` has no script. */
export const workerWithoutScript = b.fn({ args: { url: b.string }, returns: b.any, capability: "heap", throws: true });

/** Detaches the port, and answers the one that takes its place, or `undefined` if it is closed. */
export const transferPort = b.fn({ args: { port: b.object.otherAsNull }, returns: b.any, capability: "heap" });
/** `wrap(port)` and `emit(port, didFail, data, ...ports)` are functions of the context. */
export const movePortToVmContext = b.fn({
  args: { port: b.any, wrap: b.callable, emit: b.callable },
  capability: "heap",
});

const inBinding = (name: string, options: Parameters<typeof b.fn>[0]) =>
  b.fn({ export: `Bun__WorkerThreads__${name}`, feature: "Worker", capability: "heap", ...options });

export const receiveMessageOnPort = inBinding("receiveMessageOnPort", {
  args: { port: b.any.ifPassed },
  returns: b.any,
  capability: "js",
  throws: true,
  checksTermination: true,
});
/** `undefined` if this end is closed or transferred. */
export const isMessagePortActive = inBinding("isMessagePortActive", {
  args: { port: b.any },
  returns: b.bool.optional,
  capability: "none",
});
export const markAsUntransferable = inBinding("markAsUntransferable", { args: { value: b.object.otherAsNull } });
export const isMarkedAsUntransferable = inBinding("isMarkedAsUntransferable", {
  args: { value: b.object.otherAsNull },
  returns: b.bool,
});
export const markAsUncloneable = inBinding("markAsUncloneable", { args: { value: b.object.otherAsNull } });
export const setEntryEvaluatedHook = inBinding("setEntryEvaluatedHook", { args: { hook: b.object.otherAsNull } });
export const setParentPort = inBinding("setParentPort", { args: { port: b.any } });
export const setStdioPorts = inBinding("setStdioPorts", { args: { ports: b.object.otherAsNull } });
