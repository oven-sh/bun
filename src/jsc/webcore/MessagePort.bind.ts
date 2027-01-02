import * as b from "../../codegen/bindgen-lib.ts";
import { targetsOfEventsCell } from "../../codegen/builtins/host/native-cells.ts";
import * as table from "../../codegen/builtins/lib.ts";
import { Event } from "./Event.bind.ts";
import { EventTarget, NodeEventTarget } from "./EventTarget.bind.ts";

const eventHandler = { getter: b.any, capability: "heap", throws: true, passThis: true, setter: true } as const;
const flag = b.bool.loose.default(false);
const js = { capability: "js", throws: true } as const;
const firesEvents = table.createdIn(table.instance("MessageEvent"), table.nativeMemory);

export const MessagePort = b.class({
  rustPath: "crate::webcore::MessagePortRef",
  rustTarget: "crate::webcore::MessagePort",
  extends: NodeEventTarget,
  webIDL: true,
  construct: "illegal",
  errorCodeIfCalled: "ERR_CONSTRUCT_CALL_INVALID",
  thisValue: "this_value",
  // `wrap` and `emit` are functions of the context that moveMessagePortToContext() has moved it to.
  internalFields: { wrap: b.callable, emit: b.callable, asyncContext: b.any },
  proto: {
    onmessage: eventHandler,
    onmessageerror: eventHandler,
    postMessage: {
      args: { message: b.any, options: b.any },
      uses: { message: [table.everything, firesEvents], options: [table.everything] },
      requiredArguments: 1,
      length: 1,
      ...js,
    },
    start: { capability: "heap", passThis: true },
    close: {
      args: { callback: b.any },
      uses: {
        this: [...table.retainedByNativeCode, table.storedIn(table.nativeCell(targetsOfEventsCell))],
        callback: [table.everything],
      },
      length: 1,
      rustName: "do_close",
      passThis: true,
      ...js,
    },
    ref: { rustName: "do_ref" },
    unref: { rustName: "do_unref" },
    hasRef: { returns: b.bool },
  },
});

export const MessageChannel = b.class({
  rustPath: "crate::webcore::MessageChannel",
  webIDL: true,
  errorCodeIfCalled: "ERR_CONSTRUCT_CALL_REQUIRED",
  construct: { capability: "heap", throws: true, passStructure: true, fresh: true },
  internalFields: { port1: b.instance(() => MessagePort), port2: b.instance(() => MessagePort) },
  proto: {
    port1: { internalField: "port1" },
    port2: { internalField: "port2" },
  },
});

/** The body reads `ports` and `source`. */
export const MessageEventInit = b.dictionary(
  {
    bubbles: flag,
    cancelable: flag,
    composed: flag,
    data: b.any,
    lastEventId: b.string.loose.local.optional,
    origin: b.string.usv.local.optional,
  },
  { webIDL: true },
);
export const MessageEvent = b.class({
  rustPath: "crate::webcore::MessageEvent",
  extends: Event,
  webIDL: true,
  outlivesFeature: true,
  construct: {
    args: { type: b.string.atom, options: MessageEventInit.nullable.default({}).withValue },
    requiredArguments: 1,
    length: 1,
    passStructure: "onDemand",
    fresh: true,
    ...js,
  },
  internalFields: {
    data: b.any,
    origin: b.string.local,
    lastEventId: b.string.local,
    source: b.instance(() => MessagePort),
    ports: b.jsArray,
  },
  proto: {
    origin: { internalField: "origin" },
    lastEventId: { internalField: "lastEventId" },
    source: { internalField: "source", ifEmpty: null },
    data: { internalField: "data" },
    ports: { getter: b.jsArray, capability: "heap", throws: true, passThis: true },
    initMessageEvent: {
      args: {
        type: b.string.atom,
        bubbles: flag,
        cancelable: flag,
        data: b.any,
        origin: b.string.usv.local.optional,
        lastEventId: b.string.loose.local.optional,
        source: b.any,
        ports: b.any,
      },
      uses: { data: [table.everything], source: [table.everything], ports: [table.everything] },
      requiredArguments: 1,
      length: 1,
      passThis: true,
      ...js,
    },
  },
});

export const BroadcastChannelForInspect = b.dictionary({ name: b.any, active: b.bool }, { toJS: true });
export const BroadcastChannel = b.class({
  rustPath: "crate::webcore::BroadcastChannelRef",
  rustTarget: "crate::webcore::BroadcastChannel",
  extends: EventTarget,
  webIDL: true,
  nodeInvalidThis: true,
  thisValue: "this_value",
  construct: {
    args: { name: b.string.loose.local.refusingSymbolAsNode },
    requiredArguments: 1,
    webIDL: false,
    capability: "heap",
    throws: true,
    passStructure: true,
  },
  internalFields: { name: b.string.local, asyncContext: b.any },
  proto: {
    name: { internalField: "name" },
    onmessage: eventHandler,
    onmessageerror: eventHandler,
    postMessage: {
      args: { message: b.any },
      uses: { message: [table.everything, firesEvents] },
      requiredArguments: 1,
      webIDL: false,
      ...js,
    },
    close: { rustName: "do_close" },
    ref: { rustName: "do_ref", returns: b.self, passThis: true, answersThis: true },
    unref: { rustName: "do_unref", returns: b.self, passThis: true, answersThis: true },
    "@@inspectCustom": {
      args: { depth: b.any, options: b.any },
      returns: b.string.local,
      passThis: true,
      ...js,
    },
  },
});
