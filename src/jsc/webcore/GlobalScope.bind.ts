import * as b from "../../codegen/bindgen-lib.ts";
import { Event } from "./Event.bind.ts";
import { EventTarget, OptionsToAdd, OptionsToRemove } from "./EventTarget.bind.ts";
import { MessagePort } from "./MessagePort.bind.ts";

export default b.module({ rustPath: "crate::webcore::global_scope" });

const ofRealm = { static: true, capability: "heap" } as const;

/** What the global object has as a target of events, as that of a worker, and for `Bun.serve()` and `bun:sql`. Script never gets it. */
export const GlobalScope = b.class({
  rustPath: "crate::webcore::GlobalScope",
  internalFields: {
    eventTarget: b.instance(() => EventTarget),
    environmentData: b.any,
    entryEvaluatedHook: b.object,
    errorReporter: b.callable,
    stdioPorts: b.object,
    parentPort: b.instance(() => MessagePort),
    requestParamsPrototype: b.object,
    supportedEntryTypes: b.jsArray,
    postgresResolveQuery: b.object,
    postgresRejectQuery: b.object,
    postgresArrayLiteral: b.object,
    mysqlResolveQuery: b.object,
    mysqlRejectQuery: b.object,
  },
  proto: {},
  calledFromCpp: {
    onmessage: { returns: b.any, ...ofRealm },
    setOnmessage: { args: { value: b.any }, throws: true, ...ofRealm },
    onerror: { returns: b.any, ...ofRealm },
    setOnerror: { args: { value: b.any }, throws: true, ...ofRealm },
    /** An object, or `undefined`. */
    stdioPorts: { returns: b.any, ...ofRealm },
    /** That of `node:worker_threads`. */
    threadId: { returns: b.u32, ...ofRealm },
    /** `--experimental-web-worker` has started this thread. */
    isExperimentalWebWorker: { returns: b.bool, ...ofRealm },
  },
});

export const addEventListener = b.fn({
  args: { type: b.string.atom, listener: b.object.nullable, options: OptionsToAdd },
  expected: { listener: "Argument 2 ('listener') to EventTarget.addEventListener must be an object" },
  requiredArguments: 2,
  webIDL: true,
  capability: "heap",
  throws: true,
});
export const removeEventListener = b.fn({
  args: { type: b.string.atom, listener: b.object.nullable, options: OptionsToRemove },
  expected: { listener: "Argument 2 ('listener') to EventTarget.removeEventListener must be an object" },
  requiredArguments: 2,
  webIDL: true,
  capability: "heap",
});
export const dispatchEvent = b.fn({
  args: { event: b.instance(() => Event) },
  expected: { event: "Argument 1 ('event') to EventTarget.dispatchEvent must be an instance of Event" },
  returns: b.bool,
  requiredArguments: 1,
  webIDL: true,
  capability: "js",
  throws: true,
});
