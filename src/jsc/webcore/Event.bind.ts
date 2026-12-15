import * as b from "../../codegen/bindgen-lib.ts";

/** The types of the events that native code fires. */
export const EventName = b.enumeration(
  {
    Abort: "abort",
    Change: "change",
    Close: "close",
    Error: "error",
    Handshake: "handshake",
    Message: "message",
    MessageError: "messageerror",
    Open: "open",
    Ping: "ping",
    Pong: "pong",
    Rename: "rename",
    ResourceTimingBufferFull: "resourcetimingbufferfull",
  },
  { toJS: true },
);

const flag = b.bool.loose.default(false);
const init = (members = {}) =>
  b.dictionary({ bubbles: flag, cancelable: flag, composed: flag, ...members }, { webIDL: true });
const construct = (options: ReturnType<typeof init>, expected?: string | string[]) => ({
  args: { type: b.string.atom, options: options.nullable.default({}) },
  ...(expected && { expected: { options: expected } }),
  requiredArguments: 1,
  capability: "heap" as const,
  passStructure: true,
  fresh: true,
});
const readAnywhere = { pure: true, threads: "any" } as const;
/** The setter refuses other threads itself. */
const settableFlag = {
  getter: b.bool.loose,
  setter: true,
  capability: "heap",
  throws: true,
  passThis: true,
  threads: "any",
} as const;
const initArguments = { type: b.string.atom, bubbles: flag, cancelable: flag };
const phases = {
  NONE: { constant: 0 },
  CAPTURING_PHASE: { constant: 1 },
  AT_TARGET: { constant: 2 },
  BUBBLING_PHASE: { constant: 3 },
};

export const EventInit = init();
export const Event = b.class({
  rustPath: "crate::webcore::Event",
  webIDL: true,
  final: false,
  structSize: 8,
  jsType: "WebCore::JSEventType",
  outlivesFeature: true,
  construct: construct(EventInit, ["object"]),
  internalFields: { type: b.string.atom, target: b.any, currentTarget: b.any },
  own: { isTrusted: { getter: b.bool, ...readAnywhere } },
  proto: {
    type: { internalField: "type" },
    target: { internalField: "target", ifEmpty: null },
    currentTarget: { internalField: "currentTarget", ifEmpty: null },
    eventPhase: { getter: b.u16, ...readAnywhere },
    cancelBubble: settableFlag,
    bubbles: { getter: b.bool, ...readAnywhere },
    cancelable: { getter: b.bool, ...readAnywhere },
    defaultPrevented: { getter: b.bool, ...readAnywhere },
    composed: { getter: b.bool, ...readAnywhere },
    timeStamp: { getter: b.f64, ...readAnywhere },
    srcElement: { internalField: "target", ifEmpty: null },
    returnValue: settableFlag,
    composedPath: { returns: b.jsArray, capability: "heap", throws: true, passThis: true },
    stopPropagation: {},
    stopImmediatePropagation: {},
    preventDefault: {},
    initEvent: { args: initArguments, requiredArguments: 1, capability: "heap", passThis: true },
    ...phases,
  },
  static: phases,
});

export const CustomEventInit = init({ detail: b.any });
export const CustomEvent = b.class({
  rustPath: "crate::webcore::CustomEvent",
  extends: Event,
  webIDL: true,
  outlivesFeature: true,
  construct: construct(CustomEventInit, 'The "options" argument must be of type object.'),
  internalFields: { detail: b.any },
  proto: {
    detail: { internalField: "detail" },
    initCustomEvent: {
      args: { ...initArguments, detail: b.any },
      requiredArguments: 1,
      length: 1,
      capability: "heap",
      passThis: true,
    },
  },
});

export const ErrorEventInit = init({
  colno: b.u32.wrap.default(0),
  error: b.any,
  filename: b.string.usv.local.optional,
  lineno: b.u32.wrap.default(0),
  message: b.string.loose.local.optional,
});
export const ErrorEvent = b.class({
  rustPath: "crate::webcore::ErrorEvent",
  extends: Event,
  webIDL: true,
  outlivesFeature: true,
  construct: construct(ErrorEventInit),
  internalFields: { message: b.string.local, filename: b.string.local, error: b.any },
  proto: {
    message: { internalField: "message" },
    filename: { internalField: "filename" },
    lineno: { getter: b.u32, ...readAnywhere },
    colno: { getter: b.u32, ...readAnywhere },
    error: { internalField: "error" },
  },
});

export const CloseEventInit = init({
  code: b.u16.wrap.default(0),
  reason: b.string.usv.local.optional,
  wasClean: flag,
});
export const CloseEvent = b.class({
  rustPath: "crate::webcore::CloseEvent",
  extends: Event,
  webIDL: true,
  outlivesFeature: true,
  construct: construct(CloseEventInit),
  internalFields: { reason: b.string.local },
  proto: {
    wasClean: { getter: b.bool, ...readAnywhere },
    code: { getter: b.u16, ...readAnywhere },
    reason: { internalField: "reason" },
  },
});
