import * as b from "../../codegen/bindgen-lib.ts";
import * as table from "../../codegen/builtins/lib.ts";
import { EventTarget } from "../../jsc/webcore/EventTarget.bind.ts";

export default b.module({ rustPath: "crate::webcore::websocket::for_ws" });

const eventHandler = { getter: b.any, capability: "heap", throws: true, passThis: true, setter: true } as const;
const flag = b.bool.loose.default(false);
const js = { capability: "js", throws: true } as const;
const states = {
  CONNECTING: { constant: 0 },
  OPEN: { constant: 1 },
  CLOSING: { constant: 2 },
  CLOSED: { constant: 3 },
};

export const WebSocketBinaryType = b.enumeration(
  { Blob: "blob", ArrayBuffer: "arraybuffer", NodeBuffer: "nodebuffer" },
  { toJS: true },
);
/** `data` of a `handshake` event. */
export const HandshakeResponse = b.dictionary(
  { statusCode: b.u16, statusMessage: b.string.local, rawHeaders: b.jsArray, body: b.bufferSource },
  { toJS: true },
);

export const WebSocket = b.class({
  rustPath: "crate::webcore::WebSocketRef",
  rustTarget: "crate::webcore::WebSocket",
  extends: EventTarget,
  webIDL: true,
  thisValue: "this_value",
  memoryCost: true,
  construct: {
    args: { url: b.string.usv, options: b.any },
    requiredArguments: 1,
    length: 1,
    passStructure: "onDemand",
    ...js,
  },
  internalFields: {
    url: b.string.local,
    origin: b.string.local,
    protocol: b.string.local,
    extensions: b.string.local,
    checkServerIdentity: b.callable,
    proxyCheckServerIdentity: b.callable,
    asyncContext: b.any,
    requestTracer: b.callable,
    owner: b.object,
    handlers: b.object,
  },
  proto: {
    URL: { internalField: "url", enumerable: false },
    url: { internalField: "url" },
    readyState: { getter: b.u16, pure: true },
    bufferedAmount: { getter: b.u32 },
    onopen: eventHandler,
    onmessage: eventHandler,
    onerror: eventHandler,
    onclose: eventHandler,
    protocol: { internalField: "protocol" },
    extensions: { internalField: "extensions" },
    binaryType: { getter: b.string.loose.local, capability: "heap", throws: true, setter: true },
    send: { args: { data: b.any }, requiredArguments: 1, ...js },
    close: { args: { code: b.u16.clamp.optional, reason: b.string.usv.optional }, rustName: "do_close", ...js },
    ping: { args: { data: b.any }, length: 1, ...js },
    pong: { args: { data: b.any }, length: 1, ...js },
    terminate: { rustName: "do_terminate", ...js },
    pause: { returns: b.bool },
    resume: { returns: b.bool, ...js },
    isPaused: { getter: b.bool, pure: true },
    ...states,
  },
  static: states,
});

// The `ws` module.

/** `ClientHandlers` in src/js/thirdparty/ws.ts. */
export const WsHandler = b.enumeration(
  [
    "open",
    "message",
    "ping",
    "pong",
    "drain",
    "write",
    "end",
    "destroy",
    "handshake",
    "body",
    "conclude",
    "close",
    "error",
  ],
  { toJS: true },
);
export const DeflateParams = b.dictionary({
  serverMaxWindowBits: b.f64.loose.nullable.default(15),
  clientMaxWindowBits: b.f64.loose.nullable.default(15),
  serverNoContextTakeover: b.bool.loose.default(false),
  clientNoContextTakeover: b.bool.loose.default(false),
});
const connected = { maxPayload: b.f64.otherAsNull, autoPong: b.bool.loose.default(true), skipUTF8Validation: flag };
export const WsClientOptions = b.dictionary({ ...connected, extensions: b.string.loose.optional }, { fromJS: true });
export const WsStreamOptions = b.dictionary({
  ...connected,
  isServer: flag,
  url: b.string.loose,
  protocol: b.string.loose.local.optional,
  extensions: b.string.loose.local.optional,
  deflate: DeflateParams.optional,
});
export const WsAcceptedUpgrade = b.dictionary({ deflate: DeflateParams.optional }, { fromJS: true });
export const WsAddressFamily = b.enumeration({ IPv4: "IPv4", IPv6: "IPv6" });
export const WsRemoteAddress = b.dictionary({ address: b.string, family: WsAddressFamily, port: b.u16 });

const forWs = { ...js, checksTermination: true } as const;
const kept = [table.everything];
const called = [...kept, table.createdIn(table.any, table.nativeMemory)];
/** As `new WebSocket(url, options)`, but it calls `handlers` in place of firing events. */
export const createWebSocket = b.fn({
  args: { url: b.string.usv, options: b.object, owner: b.object, handlers: b.object },
  uses: { options: kept, owner: kept, handlers: called },
  returns: b.instance(() => WebSocket),
  ...forWs,
});
/** It is open, gets its bytes from `feed()` and hands those to send to `handlers.write()`. */
export const createWebSocketOverStream = b.fn({
  args: { options: WsStreamOptions, owner: b.object, handlers: b.object },
  uses: { owner: kept, handlers: called },
  returns: b.instance(() => WebSocket),
  ...forWs,
});
/** False if the socket is not open. */
export const sendFrame = b.fn({
  args: { socket: WebSocket, data: b.any, opcode: b.u8.validateInteger(0, 15), fin: b.bool, compress: b.bool },
  returns: b.bool,
  ...forWs,
});
export const setRef = b.fn({ args: { socket: WebSocket, keepsAlive: b.bool } });
export const detach = b.fn({ args: { socket: b.instance(() => WebSocket) } });
export const remoteAddress = b.fn({ args: { socket: WebSocket }, returns: WsRemoteAddress.optional });
export const feed = b.fn({ args: { socket: WebSocket, chunk: b.any }, ...js });
export const streamClosed = b.fn({ args: { socket: WebSocket }, ...js });
