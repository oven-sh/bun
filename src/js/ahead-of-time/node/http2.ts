// What the compiler reads in place of src/js/node/http2.ts, which `bun run` evaluates. The two do the same.
// Written against that file with the SHA-256 aa983005d0fdf7f704cce3d91ac6a2af1af155a726df1a15ed29ad99422a83cd.
// When that file changes, bring the change here and write the new hash: test/internal/second-texts-of-modules.test.ts.

// Hardcoded module "node:http2"
/*
 * Portions of this code are derived from the Node.js project (https://nodejs.org/),
 * originally developed by Node.js contributors and Joyent, Inc.
 *
 * Copyright Node.js contributors. All rights reserved.
 * Copyright Joyent, Inc. and other Node contributors. All rights reserved.
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 *
 * Modifications were made to the original code.
 */
const { isTypedArray } = require("node:util/types");
const {
  hideFromStack,
  hasObserver,
  enqueueNodeEntry,
  PerformanceNodeEntry,
  builtinChannel,
} = require("internal/shared");
const { STATUS_CODES, utcDate } = require("internal/http");
const timers = require("internal/timers");
const kTimeout: typeof timers.kTimeout = timers.kTimeout;
const getTimerDuration = timers.getTimerDuration;
const tls = require("node:tls");
const net = require("node:net");
const fs = require("node:fs");
const { $data } = require("node:fs/promises");
const FileHandle = $data.FileHandle;
const netSymbols = require("internal/net/symbols");
const kCarriesHttp2: typeof netSymbols.kCarriesHttp2 = netSymbols.kCarriesHttp2;
const bunSocketServerOptions: typeof netSymbols.bunSocketServerOptions = CAN_REPLACE_BUILT_IN_FUNCTIONS
  ? (Symbol.for("::bunnetserveroptions::") as typeof netSymbols.bunSocketServerOptions)
  : netSymbols.bunSocketServerOptions;
const kInfoHeaders = Symbol("sent-info-headers");
const kDeferWriteCallback = Symbol("deferWriteCallback");
const kTransportClosed = Symbol("transportClosed");
const kProxySocket = Symbol("proxySocket");
const kSessions = Symbol("sessions");
const kOptions = Symbol("options");
const kQuotedString = /^[\x09\x20-\x5b\x5d-\x7e\x80-\xff]*$/;
const MAX_ADDITIONAL_SETTINGS = 10;
const Stream = require("node:stream");

// Built-in HTTP/2 diagnostics channels (mirror node's lib/internal/http2/core.js).
const onClientStreamCreatedChannel = builtinChannel("http2.client.stream.created");
const onClientStreamStartChannel = builtinChannel("http2.client.stream.start");
const onClientStreamErrorChannel = builtinChannel("http2.client.stream.error");
const onClientStreamBodyChunkSentChannel = builtinChannel("http2.client.stream.bodyChunkSent");
const onClientStreamBodySentChannel = builtinChannel("http2.client.stream.bodySent");
const onClientStreamFinishChannel = builtinChannel("http2.client.stream.finish");
const onClientStreamCloseChannel = builtinChannel("http2.client.stream.close");
const onServerStreamCreatedChannel = builtinChannel("http2.server.stream.created");
const onServerStreamStartChannel = builtinChannel("http2.server.stream.start");
const onServerStreamErrorChannel = builtinChannel("http2.server.stream.error");
const onServerStreamFinishChannel = builtinChannel("http2.server.stream.finish");
const onServerStreamCloseChannel = builtinChannel("http2.server.stream.close");
const { Readable } = Stream;
type Http2ConnectOptions = {
  settings?: Settings;
  protocol?: "https:" | "http:";
  createConnection?: (url: URL, options: Http2ConnectOptions) => $Node.Socket;
  host?: string;
  port?: string | number;
  servername?: string;
  ALPNProtocols?: string[];
  maxConcurrentStreams?: number;
  maxOutstandingSettings?: number;
  maxOriginSetSize?: number;
  connectionWindowSize?: number;
  maxReservedRemoteStreams?: number;
  remoteCustomSettings?: number[];
  strictFieldWhitespaceValidation?: boolean;
  strictSingleValueFields?: boolean;
};
const TLSSocket = tls.TLSSocket;
const EventEmitter = require("node:events");
const { Duplex } = Stream;
const { SafeArrayIterator, SafeSet } = require("internal/primordials");
const { promisify } = require("internal/promisify");

const ObjectAssign = Object.assign;
const ArrayIsArray = Array.isArray;
const ObjectKeys = Object.keys;
const FunctionPrototypeBind = Function.prototype.bind;
const StringPrototypeTrim = String.prototype.trim;
const ArrayPrototypePush = Array.prototype.push;
const ArrayPrototypeSlice = Array.prototype.slice;
const StringPrototypeToLowerCase = String.prototype.toLowerCase;
const RegExpPrototypeExec = RegExp.prototype.exec;
const StringPrototypeIncludes = String.prototype.includes;
const StringPrototypeSlice = String.prototype.slice;
const StringPrototypeStartsWith = String.prototype.startsWith;
const ObjectPrototypeHasOwnProperty = Object.prototype.hasOwnProperty;

const H2FrameParser = $bindgen("h2_frame_parser.bind.ts", "H2FrameParser") as $Node.H2FrameParserConstructor;

const kSettingIds: Record<number, string> = {
  0x1: "headerTableSize",
  0x2: "enablePush",
  0x3: "maxConcurrentStreams",
  0x4: "initialWindowSize",
  0x5: "maxFrameSize",
  0x6: "maxHeaderListSize",
  0x8: "enableConnectProtocol",
};

const kDefaultSettings = {
  headerTableSize: 4096,
  enablePush: true,
  initialWindowSize: 65535,
  maxFrameSize: 16384,
  maxConcurrentStreams: 2 ** 32 - 1,
  maxHeaderSize: 65535,
  maxHeaderListSize: 65535,
  enableConnectProtocol: false,
};

// Pre-ACK localSettings view: node's getSettings() reads nghttp2's effective local settings
// (protocol defaults until the first ACK) but carries submitted customSettings forward from
// the SETTINGS frame buffer, so only customSettings is visible pre-ACK.
function initialLocalSettings(submitted: any) {
  const settings: any = { ...kDefaultSettings };
  const custom = submitted?.customSettings;
  if (custom != null && typeof custom === "object") {
    settings.customSettings = { ...custom };
  }
  return settings;
}

function throwSettingRangeError(name: string, value: any) {
  const err = new RangeError(`Invalid value for setting "${name}": ${value}`);
  (err as any).code = "ERR_HTTP2_INVALID_SETTING_VALUE";
  throw err;
}

function throwSettingTypeError(name: string, value: any) {
  const err = new TypeError(`Invalid value for setting "${name}": ${value}`);
  (err as any).code = "ERR_HTTP2_INVALID_SETTING_VALUE";
  throw err;
}

function validateSettings(settings: any) {
  if (settings === undefined) return;
  if (typeof settings !== "object" || settings === null || $isArray(settings)) {
    throw $ERR_INVALID_ARG_TYPE("settings", "object", settings);
  }
  validateSettingValues(settings);
}
function validateSettingValues(settings: any) {
  if (settings.headerTableSize !== undefined) {
    const v = settings.headerTableSize;
    if (typeof v !== "number" || v < 0 || v > kMaxInt || Number.isNaN(v)) {
      throwSettingRangeError("headerTableSize", v);
    }
  }

  if (settings.enablePush !== undefined) {
    const v = settings.enablePush;
    if (typeof v !== "boolean") {
      throwSettingTypeError("enablePush", v);
    }
  }

  if (settings.initialWindowSize !== undefined) {
    const v = settings.initialWindowSize;
    // RFC 9113 6.5.2: the maximum flow-control window is 2^31-1 (kMaxInt is 2^32-1 here).
    if (typeof v !== "number" || v < 0 || v > 2147483647 || Number.isNaN(v)) {
      throwSettingRangeError("initialWindowSize", v);
    }
  }

  if (settings.maxFrameSize !== undefined) {
    const v = settings.maxFrameSize;
    if (typeof v !== "number" || v < 16384 || v > 16777215 || Number.isNaN(v)) {
      throwSettingRangeError("maxFrameSize", v);
    }
  }

  if (settings.maxConcurrentStreams !== undefined) {
    const v = settings.maxConcurrentStreams;
    if (typeof v !== "number" || v < 0 || v > kMaxInt || Number.isNaN(v)) {
      throwSettingRangeError("maxConcurrentStreams", v);
    }
  }

  if (settings.maxHeaderListSize !== undefined) {
    const v = settings.maxHeaderListSize;
    if (typeof v !== "number" || v < 0 || v > kMaxInt || Number.isNaN(v)) {
      throwSettingRangeError("maxHeaderListSize", v);
    }
  }

  if (settings.maxHeaderSize !== undefined) {
    const v = settings.maxHeaderSize;
    if (typeof v !== "number" || v < 0 || v > kMaxInt || Number.isNaN(v)) {
      throwSettingRangeError("maxHeaderSize", v);
    }
  }

  if (settings.enableConnectProtocol !== undefined) {
    const v = settings.enableConnectProtocol;
    if (typeof v !== "boolean") {
      throwSettingTypeError("enableConnectProtocol", v);
    }
  }

  if (settings.customSettings !== undefined) {
    const cs = settings.customSettings;
    if (typeof cs !== "object" || cs === null) {
      throwSettingRangeError("customSettings", cs);
    }
    const keys = ObjectKeys(cs);
    if (keys.length > MAX_ADDITIONAL_SETTINGS) {
      const err = new Error("Number of custom settings exceeds MAX_ADDITIONAL_SETTINGS");
      (err as any).code = "ERR_HTTP2_TOO_MANY_CUSTOM_SETTINGS";
      throw err;
    }
    for (const key of keys) {
      const id = Number(key);
      // Only a plain decimal id, which is what the native session parses.
      if (!Number.isInteger(id) || id < 0 || id > 0xffff || `${id}` !== key) {
        throwSettingRangeError(key, cs[key]);
      }
      const val = cs[key];
      if (typeof val !== "number" || val < 0 || val > kMaxInt || !Number.isFinite(val)) {
        throwSettingRangeError(key, val);
      }
    }
  }
}

function getPackedSettings(settings?: any): Buffer {
  if (settings === undefined) return Buffer.alloc(0);
  validateSettings(settings);

  const entries: Array<[number, number]> = [];

  if (settings.headerTableSize !== undefined) {
    entries.push([0x1, settings.headerTableSize]);
  }
  if (settings.enablePush !== undefined) {
    entries.push([0x2, settings.enablePush ? 1 : 0]);
  }
  if (settings.maxConcurrentStreams !== undefined) {
    entries.push([0x3, settings.maxConcurrentStreams]);
  }
  if (settings.initialWindowSize !== undefined) {
    entries.push([0x4, settings.initialWindowSize]);
  }
  if (settings.maxFrameSize !== undefined) {
    entries.push([0x5, settings.maxFrameSize]);
  }
  if (settings.maxHeaderListSize !== undefined) {
    entries.push([0x6, settings.maxHeaderListSize]);
  } else if (settings.maxHeaderSize !== undefined) {
    entries.push([0x6, settings.maxHeaderSize]);
  }
  if (settings.enableConnectProtocol !== undefined) {
    entries.push([0x8, settings.enableConnectProtocol ? 1 : 0]);
  }
  if (settings.customSettings) {
    const cs = settings.customSettings;
    const keys = ObjectKeys(cs);
    // Sort custom settings by ID for consistent output
    keys.sort((a, b) => Number(a) - Number(b));
    for (const key of keys) {
      entries.push([Number(key), cs[key]]);
    }
  }

  const buf: Buffer = Buffer.alloc(entries.length * 6);
  for (let i = 0; i < entries.length; i++) {
    const offset = i * 6;
    buf.writeUInt16BE(entries[i][0], offset);
    buf.writeUInt32BE(entries[i][1], offset + 2);
  }
  return buf;
}

function getUnpackedSettings(buf?: any, options?: any): any {
  // `as unknown`: `buf` keeps its type below, where its elements are read as numbers whatever the array.
  if (!Buffer.isBuffer(buf as unknown) && !isTypedArray(buf as unknown)) {
    throw $ERR_INVALID_ARG_TYPE("buf", ["Buffer", "TypedArray"], buf);
  }

  if (buf.length % 6 !== 0) {
    const err = new RangeError("Packed settings length must be a multiple of six");
    (err as any).code = "ERR_HTTP2_INVALID_PACKED_SETTINGS_LENGTH";
    throw err;
  }

  const settings: any = {};
  const customSettings: Record<string, number> = {};
  let hasCustom = false;

  // Use element-by-element access so it works for both Buffer and TypedArrays.
  // For Buffer, buf[i] returns a byte. For Uint16Array etc., buf[i] returns
  // the i-th element. Node.js reads settings this way too.
  for (let i = 0; i < buf.length; i += 6) {
    const type = buf[i] * 256 + buf[i + 1];
    const value = ((buf[i + 2] << 24) | (buf[i + 3] << 16) | (buf[i + 4] << 8) | buf[i + 5]) >>> 0;

    const name = kSettingIds[type];
    if (name) {
      if (name === "enablePush") {
        settings[name] = value !== 0;
      } else if (name === "enableConnectProtocol") {
        settings[name] = value !== 0;
      } else {
        settings[name] = value;
      }
      if (name === "maxHeaderListSize") {
        settings.maxHeaderSize = value;
      }
    } else {
      customSettings[String(type)] = value;
      hasCustom = true;
    }
  }

  if (hasCustom) {
    settings.customSettings = customSettings;
  }

  if (options && options.validate) {
    validateSettings(settings);
  }

  return settings;
}

const sensitiveHeaders = Symbol.for("nodejs.http2.sensitiveHeaders");
const bunHTTP2Native = Symbol.for("::bunhttp2native::");

const bunHTTP2Socket = Symbol.for("::bunhttp2socket::");
// The sessions that show their closing socket, from a request() to the next microtask.
let closingSockets: WeakMap<WeakKey, SessionSocket> | undefined;
const bunHTTP2OriginSet = Symbol("::bunhttp2originset::");
const bunHTTP2StreamFinal = Symbol.for("::bunHTTP2StreamFinal::");
const bunHTTP2WaitForTrailers = Symbol("::bunhttp2waitfortrailers::");

const bunHTTP2StreamStatus = Symbol.for("::bunhttp2StreamStatus::");

const bunHTTP2Session = Symbol.for("::bunhttp2session::");
const bunHTTP2Headers = Symbol.for("::bunhttp2headers::");
const bunHTTP2AsyncContextFrame = Symbol("::bunhttp2asynccontextframe::");
const bunHTTP2SessionTeardownFrame = Symbol("::bunhttp2sessionteardownframe::");
// Sentinel for bunHTTP2SessionTeardownFrame: a captured frame can itself be
// undefined (the root context), so "no teardown in progress" needs its own value.
const kNoSessionTeardown = Symbol("::bunhttp2noteardown::");
const runInFrame = require("internal/async_context_frame").run;
const moduleGraphOfFrame = require("internal/async_context_frame").graphOf;

const ReflectGetPrototypeOf = Reflect.getPrototypeOf;

const kBeginSend = Symbol("begin-send");
const kServer = Symbol("server");
const kState = Symbol("state");
const kStream = Symbol("stream");
const kResponse = Symbol("response");
const kHeaders = Symbol("headers");
const kRawHeaders = Symbol("rawHeaders");
const kTrailers = Symbol("trailers");
const kRawTrailers = Symbol("rawTrailers");
const kSetHeader = Symbol("setHeader");
const kAppendHeader = Symbol("appendHeader");
const kAborted = Symbol("aborted");
const kSetStreamId = Symbol("setStreamId");
const kRequest = Symbol("request");
const kHeadRequest = Symbol("headRequest");
const kSessionDestroyError = Symbol("sessionDestroyError");
// Streams the parser already freed that wait for 'end' before they destroy themselves.
// Set on a ServerHttp2Stream by respondWithFile(): the stream opened the descriptor itself and is
// responsible for closing it exactly once. respondWithFD() descriptors belong to the caller.
const kOwnsFd = Symbol("ownsFd");
const kRequestHeaders = Symbol("requestHeaders");
// True only for the synchronous extent of the native call in respond() and sendTrailers(). node
// sends the frame on a later turn, so the streamEnd(closed) dispatch waits a tick when this is set:
// pipeline() refuses a closed stream, and a second sendTrailers() in the same tick reports
// ERR_HTTP2_TRAILERS_ALREADY_SENT, not ERR_HTTP2_INVALID_STREAM.
const kSendingHeaders = Symbol("sendingHeaders");
const kSettingsAckGraceTimer = Symbol("settingsAckGraceTimer");
// node: a socket can be bound to at most one Http2Session (ERR_HTTP2_SOCKET_BOUND).
const kBoundSession = Symbol("boundSession");
const kInspect = Symbol.for("nodejs.util.inspect.custom");
let addAbortListener: typeof import("internal/abort_listener").default.addAbortListener | undefined; // lazy internal/abort_listener
let priorityDeprecationWarned = false;
// DEP0194 for the request `weight` option (distinct from the Http2Stream#priority() warning above).
let priorityWeightDeprecationWarned = false;
// Marks a client stream created from a received PUSH_PROMISE: its response HEADERS fire 'push'.
const kPush = Symbol("pushStream");
const kOpenPushes = Symbol("openPushes");
const kPendingWrite = Symbol("pendingWrite");
const kAwaitedUnreadStreams = Symbol("awaitedUnreadStreams");
// Set on a client request while it waits in its session's queue: the arguments it's submitted with.
const kQueuedRequest = Symbol("queuedRequest");
const kRemoveQueuedRequest = Symbol("removeQueuedRequest");
const kCancelQueuedRequest = Symbol("cancelQueuedRequest");
const kReceivedGoaway = Symbol("receivedGoaway");
// The error code carried by a received GOAWAY; like Node's state.goawayCode it
// takes precedence over the destroy code when streams are torn down.
const kGoawayCode = Symbol("goawayCode");
// The Last-Stream-ID carried by a received GOAWAY (Node's state.goawayLastStreamID).
const kGoawayLastStreamID = Symbol("goawayLastStreamID");
const kReleaseUnannouncedStream = Symbol("releaseUnannouncedStream");
const kGoawaySent = Symbol("goawaySent");
// Set by destroySessionInternally().
const kInternalDestroy = Symbol("internalDestroy");

// Node's socketOnError: once a GOAWAY has been received the peer is fully
// within its rights to drop the connection, so an ECONNRESET behind it is
// teardown, not an error - the session is destroyed without one. Whether the
// RST is actually observed is timing- and platform-dependent (routine on
// Windows loopback), so this must not depend on 'error' listener count.
function isEconnresetAfterGoaway(session: Http2Session, error: Error): boolean {
  return error?.code === "ECONNRESET" && session[kGoawayCode] !== undefined;
}
const kMaxStreams = 2 ** 32 - 1;
const kMaxUint32 = 4294967295;
const kMaxInt = 4294967295;
const kMaxWindowSize = 2 ** 31 - 1;
const {
  validateInteger,
  validateString,
  validateObject,
  validateFunction,
  checkIsHttpToken,
  validateLinkHeaderValue,
  validateInt32,
  validateUint32,
  validateBuffer,
  validateNumber,
  validateBoolean,
  validateAbortSignal,
} = require("internal/validators");

function emitEventNT(self: $Node.EventEmitter, event: string, ...args: unknown[]) {
  if (self.listenerCount(event) > 0) {
    self.emit(event, ...args);
  }
}
// The frame is passed in: destroy() clears it off the session before emitting
// 'error', so a throwing listener on either event cannot leave a retained
// session pinning the store.
function emitSessionCloseNT(self: Http2Session, frame: import("./async_hooks").Frame | undefined) {
  if (self.listenerCount("close") > 0) {
    runInFrame(frame, self.emit, self, "close");
  }
}
function failRequestNT(req: Http2Stream) {
  req.destroy($ERR_HTTP2_OUT_OF_STREAMS());
}
function getAuthority(headers: HeadersObject) {
  // For non-CONNECT requests, HTTP/2 allows either :authority
  // or Host to be used equivalently. The first is preferred
  // when making HTTP/2 requests, and the latter is preferred
  // when converting from an HTTP/1 message.
  if (headers[HTTP2_HEADER_AUTHORITY] !== undefined) return headers[HTTP2_HEADER_AUTHORITY];
  if (headers[HTTP2_HEADER_HOST] !== undefined) return headers[HTTP2_HEADER_HOST];
}
function onStreamData(this: ServerHttp2Stream, chunk: Buffer) {
  const request = this[kRequest];
  if (request !== undefined && !request.push(chunk)) this.pause();
}

function onStreamTrailers(this: ServerHttp2Stream, trailers: HeadersObject, flags: number, rawTrailers: string[]) {
  const request = this[kRequest];
  if (request !== undefined) {
    ObjectAssign(request[kTrailers], trailers);
    ArrayPrototypePush.$call(request[kRawTrailers], ...new SafeArrayIterator(rawTrailers));
  }
}

function onStreamEnd(this: ServerHttp2Stream) {
  // Cause the request stream to end as well.
  const request = this[kRequest];
  if (request !== undefined) this[kRequest]!.push(null);
}

function onStreamError(error: Error) {
  // This is purposefully left blank
  //
  // errors in compatibility mode are
  // not forwarded to the request
  // and response objects.
}

function onRequestPause(this: Http2ServerRequest) {
  this[kStream].pause();
}

function onRequestResume(this: Http2ServerRequest) {
  this[kStream].resume();
}

function onStreamDrain(this: ServerHttp2Stream) {
  const response = this[kResponse];
  if (response !== undefined) response.emit("drain");
}

function onStreamAbortedResponse() {
  // no-op for now
}

function onStreamAbortedRequest(this: ServerHttp2Stream) {
  const request = this[kRequest];
  if (request !== undefined && request[kState].closed === false) {
    request[kAborted] = true;
    request.emit("aborted");
  }
}

function resumeStream(stream: Http2Stream) {
  stream.resume();
}

function onStreamTrailersReady(this: ServerHttp2Stream) {
  const trailers = this[kResponse]![kTrailers];
  try {
    this.sendTrailers(trailers);
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== "ERR_HTTP2_INVALID_HEADER_VALUE") throw error;
    // The trailers end the stream, and the program has no call here that it could retry.
    this.sendTrailers(withoutInvalidValues(trailers));
  }
}

function withoutInvalidValues(fields: HeadersObject): HeadersObject {
  const result = { ...fields };
  const names = ObjectKeys(result);
  for (let i = 0; i < names.length; i++) {
    const value = result[names[i]];
    const values = $isArray(value) ? value : [value];
    const valid: string[] = [];
    for (let j = 0; j < values.length; j++) {
      const text = `${values[j]}`;
      if (RegExpPrototypeExec.$call(/[\0\n\r]/, text) === null) $arrayPush(valid, text);
    }
    result[names[i]] = valid;
  }
  return result;
}

function onStreamCloseResponse(this: ServerHttp2Stream) {
  const res = this[kResponse];
  if (res === undefined) return;

  const state = res[kState];

  if (this.headRequest !== state.headRequest) return;

  state.closed = true;

  this.removeListener("wantTrailers", onStreamTrailersReady);
  this[kResponse] = undefined;
  res.emit("finish");

  res.emit("close");
}
function onStreamCloseRequest(this: ServerHttp2Stream) {
  const req = this[kRequest];

  if (req === undefined) return;

  const state = req[kState];
  state.closed = true;

  req.push(null);
  // If the user didn't interact with incoming data and didn't pipe it,
  // dump it for compatibility with http1
  if (!state.didRead && !req._readableState.resumeScheduled) req.resume();

  this[kRequest] = undefined;

  req.emit("close");
}

function onStreamTimeout(this: Http2ServerRequest | Http2ServerResponse) {
  this.emit("timeout");
}

function isPseudoHeader(name: string) {
  switch (name) {
    case HTTP2_HEADER_STATUS: // :status
    case HTTP2_HEADER_METHOD: // :method
    case HTTP2_HEADER_PATH: // :path
    case HTTP2_HEADER_AUTHORITY: // :authority
    case HTTP2_HEADER_SCHEME: // :scheme
      return true;
    default:
      return false;
  }
}

let statusConnectionHeaderWarned = false;
let statusMessageWarned = false;
function statusMessageWarn() {
  if (statusMessageWarned === false) {
    process.emitWarning("Status message is not supported by HTTP/2 (RFC7540 8.1.2.4)", "UnsupportedWarning");
    statusMessageWarned = true;
  }
}

function connectionHeaderMessageWarn() {
  if (statusConnectionHeaderWarned === false) {
    process.emitWarning(
      "The provided connection header is not valid, " +
        "the value will be dropped from the header and " +
        "will never be in use.",
      "UnsupportedWarning",
    );
    statusConnectionHeaderWarned = true;
  }
}

function assertValidHeader(name: string, value) {
  if (name === "" || typeof name !== "string" || StringPrototypeIncludes.$call(name, " ")) {
    throw $ERR_INVALID_HTTP_TOKEN("Header name", name);
  }
  if (isPseudoHeader(name)) {
    throw $ERR_HTTP2_PSEUDOHEADER_NOT_ALLOWED();
  }
  if (value === undefined || value === null) {
    throw $ERR_HTTP2_INVALID_HEADER_VALUE(value, name);
  }
  if (isConnectionSpecificHeader(name, value)) {
    connectionHeaderMessageWarn();
  }
}
function assertIsObject(value: any, name: string, types?: string | string[]): asserts value is object {
  if (value !== undefined && (value === null || typeof value !== "object" || $isArray(value))) {
    throw $ERR_INVALID_ARG_TYPE(name, $isArray(types) ? types : [types || "Object"], value);
  }
}

function assertIsArray(value: any, name: string, types?: string | string[]): asserts value is any[] {
  if (value !== undefined && !$isArray(value)) {
    throw $ERR_INVALID_ARG_TYPE(name, $isArray(types) ? types : [types || "Array"], value);
  }
}
hideFromStack(assertIsObject);
hideFromStack(assertIsArray);
hideFromStack(assertValidHeader);

class Http2ServerRequest extends Readable {
  [kState]: { closed: boolean; didRead: boolean };
  [kHeaders]: HeadersObject;
  [kRawHeaders]: string[];
  [kTrailers]: HeadersObject;
  [kRawTrailers]: string[];
  [kStream]: ServerHttp2Stream;
  [kAborted]: boolean;

  constructor(
    stream: ServerHttp2Stream,
    headers: HeadersObject,
    options: $Node.ReadableOptions | undefined,
    rawHeaders: string[],
  ) {
    super({ autoDestroy: false, ...options });
    this[kState] = {
      closed: false,
      didRead: false,
    };
    // Headers in HTTP/1 are not initialized using Object.create(null) which,
    // although preferable, would simply break too much code. Ergo header
    // initialization using Object.create(null) in HTTP/2 is intentional.
    this[kHeaders] = headers;
    this[kRawHeaders] = rawHeaders;
    this[kTrailers] = {};
    this[kRawTrailers] = [];
    this[kStream] = stream;
    this[kAborted] = false;
    stream[kRequest] = this;

    // Pause the stream..
    stream.on("trailers", onStreamTrailers);
    stream.on("end", onStreamEnd);
    stream.on("error", onStreamError);
    stream.on("aborted", onStreamAbortedRequest);
    stream.on("close", onStreamCloseRequest);
    stream.on("timeout", onStreamTimeout.bind(this));
    this.on("pause", onRequestPause);
    this.on("resume", onRequestResume);
  }

  get aborted() {
    return this[kAborted];
  }

  get complete() {
    return this[kAborted] || this.readableEnded || this[kState].closed || this[kStream].destroyed;
  }

  get stream() {
    return this[kStream];
  }

  get headers() {
    return this[kHeaders];
  }

  get rawHeaders() {
    return this[kRawHeaders];
  }

  get trailers() {
    return this[kTrailers];
  }

  get rawTrailers() {
    return this[kRawTrailers];
  }

  get httpVersionMajor() {
    return 2;
  }

  get httpVersionMinor() {
    return 0;
  }

  get httpVersion() {
    return "2.0";
  }

  get socket() {
    const stream = this[kStream];
    const proxySocket = stream[kProxySocket];
    if (proxySocket == null) return (stream[kProxySocket] = new Proxy(stream, proxyCompatSocketHandler));
    return proxySocket;
  }

  get connection() {
    return this.socket;
  }

  _read(nread: number) {
    const state = this[kState];
    if (!state.didRead) {
      state.didRead = true;
      this[kStream].on("data", onStreamData);
    } else {
      process.nextTick(resumeStream, this[kStream]);
    }
  }

  get method() {
    return this[kHeaders][HTTP2_HEADER_METHOD];
  }

  set method(method: string) {
    validateString(method, "method");
    if (StringPrototypeTrim.$call(method) === "") throw $ERR_INVALID_ARG_VALUE("method", method);
    this[kHeaders][HTTP2_HEADER_METHOD] = method;
  }

  get authority() {
    return getAuthority(this[kHeaders]);
  }

  get scheme() {
    return this[kHeaders][HTTP2_HEADER_SCHEME];
  }

  get url() {
    return this[kHeaders][HTTP2_HEADER_PATH];
  }

  set url(url: string) {
    this[kHeaders][HTTP2_HEADER_PATH] = url;
  }

  setTimeout(msecs: number, callback?: () => void) {
    if (!this[kState].closed) this[kStream].setTimeout(msecs, callback);
    return this;
  }
}
class Http2ServerResponse extends Stream {
  declare writable: boolean;
  declare req: Http2ServerRequest | undefined;
  [kState]: {
    closed: boolean;
    ending: boolean;
    destroyed: boolean;
    headRequest: boolean;
    sendDate: boolean;
    statusCode: number;
  };
  [kHeaders]: HeadersObject;
  [kTrailers]: HeadersObject;
  [kStream]: ServerHttp2Stream;

  constructor(stream: ServerHttp2Stream, options?: $Node.EventEmitterOptions) {
    super(options);
    this[kState] = {
      closed: false,
      ending: false,
      destroyed: false,
      headRequest: false,
      sendDate: true,
      statusCode: HTTP_STATUS_OK,
    };
    this[kHeaders] = Object.create(null);
    this[kTrailers] = Object.create(null);
    this[kStream] = stream;
    stream[kResponse] = this;
    this.writable = true;
    this.req = stream[kRequest];
    stream.on("drain", onStreamDrain);
    stream.on("aborted", onStreamAbortedResponse);
    stream.on("close", onStreamCloseResponse);
    stream.on("wantTrailers", onStreamTrailersReady);
    stream.on("timeout", onStreamTimeout.bind(this));
  }

  // User land modules such as finalhandler just check truthiness of this
  // but if someone is actually trying to use this for more than that
  // then we simply can't support such use cases
  get _header() {
    return this.headersSent;
  }

  get writableEnded() {
    const state = this[kState];
    return state.ending;
  }

  get finished() {
    const state = this[kState];
    return state.ending;
  }

  get socket() {
    // This is compatible with http1 which removes socket reference
    // only from ServerResponse but not IncomingMessage
    if (this[kState].closed) return undefined;
    const stream = this[kStream];
    const proxySocket = stream[kProxySocket];
    if (proxySocket == null) return (stream[kProxySocket] = new Proxy(stream, proxyCompatSocketHandler));
    return proxySocket;
  }

  get connection() {
    return this.socket;
  }

  get stream() {
    return this[kStream];
  }

  get headersSent() {
    return this[kStream].headersSent;
  }

  get sendDate() {
    return this[kState].sendDate;
  }

  set sendDate(bool) {
    this[kState].sendDate = Boolean(bool);
  }

  get statusCode() {
    return this[kState].statusCode;
  }

  get writableCorked() {
    return this[kStream].writableCorked;
  }

  get writableHighWaterMark() {
    return this[kStream].writableHighWaterMark;
  }

  get writableObjectMode() {
    return this[kStream].writableObjectMode;
  }

  get writableNeedDrain() {
    return this[kStream].writableNeedDrain;
  }

  get writableFinished() {
    return this[kStream].writableFinished;
  }

  get writableLength() {
    return this[kStream].writableLength;
  }

  set statusCode(code) {
    code |= 0;
    if (code >= 100 && code < 200) throw $ERR_HTTP2_INFO_STATUS_NOT_ALLOWED();
    if (code < 100 || code > 599) throw $ERR_HTTP2_STATUS_INVALID(code);
    this[kState].statusCode = code;
  }

  setTrailer(name: string, value: unknown) {
    validateString(name, "name");
    name = StringPrototypeToLowerCase.$call(StringPrototypeTrim.$call(name));
    assertValidHeader(name, value);
    if (isConnectionSpecificHeader(name, value)) return;
    this[kTrailers][name] = value;
  }

  addTrailers(headers: HeadersObject) {
    const keys = ObjectKeys(headers);
    let key = "";
    for (let i = 0; i < keys.length; i++) {
      key = keys[i];
      this.setTrailer(key, headers[key]);
    }
  }

  getHeader(name: string) {
    validateString(name, "name");
    name = StringPrototypeToLowerCase.$call(StringPrototypeTrim.$call(name));
    return this[kHeaders][name];
  }

  getHeaderNames() {
    return ObjectKeys(this[kHeaders]);
  }

  getHeaders() {
    const headers = Object.create(null);
    return ObjectAssign(headers, this[kHeaders]);
  }

  hasHeader(name: string) {
    validateString(name, "name");
    name = StringPrototypeToLowerCase.$call(StringPrototypeTrim.$call(name));
    return ObjectPrototypeHasOwnProperty.$call(this[kHeaders], name);
  }

  removeHeader(name: string) {
    validateString(name, "name");
    if (this[kStream].headersSent) throw $ERR_HTTP2_HEADERS_SENT();

    name = StringPrototypeToLowerCase.$call(StringPrototypeTrim.$call(name));

    if (name === "date") {
      this[kState].sendDate = false;

      return;
    }

    delete this[kHeaders][name];
  }

  setHeader(name: string, value: unknown) {
    validateString(name, "name");
    if (this[kStream].headersSent) throw $ERR_HTTP2_HEADERS_SENT();

    this[kSetHeader](name, value);
  }

  [kSetHeader](name: string, value: unknown) {
    name = StringPrototypeToLowerCase.$call(StringPrototypeTrim.$call(name));
    assertValidHeader(name, value);

    // Node throws from respond() for all of these but `connection`. They often come from an upstream's HTTP/1.1 response, so drop them all.
    if (isConnectionSpecificHeader(name, value)) {
      return;
    }

    if (name[0] === ":") assertValidPseudoHeader(name);
    else if (!checkIsHttpToken(name)) this.destroy($ERR_INVALID_HTTP_TOKEN("Header name", name));

    this[kHeaders][name] = value;
  }

  appendHeader(name: string, value: unknown) {
    validateString(name, "name");
    if (this[kStream].headersSent) throw $ERR_HTTP2_HEADERS_SENT();

    this[kAppendHeader](name, value);
  }

  [kAppendHeader](name: string, value: unknown) {
    name = StringPrototypeToLowerCase.$call(StringPrototypeTrim.$call(name));
    assertValidHeader(name, value);

    // Node throws from respond() for all of these but `connection`. They often come from an upstream's HTTP/1.1 response, so drop them all.
    if (isConnectionSpecificHeader(name, value)) {
      return;
    }

    if (name[0] === ":") assertValidPseudoHeader(name);
    else if (!checkIsHttpToken(name)) this.destroy($ERR_INVALID_HTTP_TOKEN("Header name", name));

    // Handle various possible cases the same as OutgoingMessage.appendHeader:
    const headers = this[kHeaders];
    if (headers === null || !headers[name]) {
      return this.setHeader(name, value);
    }

    if (!ArrayIsArray(headers[name])) {
      headers[name] = [headers[name]];
    }

    const existingValues: unknown[] = headers[name];
    if (ArrayIsArray(value)) {
      for (let i = 0, length = value.length; i < length; i++) {
        existingValues.push(value[i]);
      }
    } else {
      existingValues.push(value);
    }
  }

  get statusMessage() {
    statusMessageWarn();

    return "";
  }

  set statusMessage(msg) {
    statusMessageWarn();
  }

  flushHeaders() {
    const state = this[kState];
    if (!state.closed && !this[kStream].headersSent) this.writeHead(state.statusCode);
  }

  writeHead(statusCode: number, statusMessage?, headers?) {
    const state = this[kState];

    // Node also bails on stream.closed: writeHead() after stream.close() must not send the
    // response HEADERS — the peer treats HEADERS on a stream it already saw end as a session
    // error (nghttp2 STREAM_CLOSED).
    if (state.closed || this.stream.destroyed || this.stream.closed) return this;
    if (this[kStream].headersSent) throw $ERR_HTTP2_HEADERS_SENT();

    if (typeof statusMessage === "string") statusMessageWarn();

    if (headers === undefined && typeof statusMessage === "object") headers = statusMessage;

    let i;
    if (ArrayIsArray(headers)) {
      if (this[kHeaders]) {
        // Headers in obj should override previous headers but still
        // allow explicit duplicates. To do so, we first remove any
        // existing conflicts, then use appendHeader. This is the
        // slow path, which only applies when you use setHeader and
        // then pass headers in writeHead too.

        // We need to handle both the tuple and flat array formats, just
        // like the logic further below.
        if (headers.length && ArrayIsArray(headers[0])) {
          for (let n = 0; n < headers.length; n += 1) {
            const key = headers[n + 0][0];
            this.removeHeader(key);
          }
        } else {
          for (let n = 0; n < headers.length; n += 2) {
            const key = headers[n + 0];
            this.removeHeader(key);
          }
        }
      }

      // Append all the headers provided in the array:
      if (headers.length && ArrayIsArray(headers[0])) {
        for (i = 0; i < headers.length; i++) {
          const header = headers[i];
          this[kAppendHeader](header[0], header[1]);
        }
      } else {
        if (headers.length % 2 !== 0) {
          throw $ERR_INVALID_ARG_VALUE("headers", headers);
        }

        for (i = 0; i < headers.length; i += 2) {
          this[kAppendHeader](headers[i], headers[i + 1]);
        }
      }
    } else if (typeof headers === "object") {
      const keys = ObjectKeys(headers);
      let key = "";
      for (i = 0; i < keys.length; i++) {
        key = keys[i];
        this[kSetHeader](key, headers[key]);
      }
    }

    state.statusCode = statusCode;
    this[kBeginSend]();

    return this;
  }

  cork() {
    this[kStream].cork();
  }

  uncork() {
    this[kStream].uncork();
  }

  write(chunk, encoding, cb?) {
    const state = this[kState];

    if (typeof encoding === "function") {
      cb = encoding;
      encoding = "utf8";
    }

    let err;
    if (state.ending) {
      err = $ERR_STREAM_WRITE_AFTER_END();
    } else if (state.closed) {
      err = $ERR_HTTP2_INVALID_STREAM();
    } else if (state.destroyed) {
      return false;
    }

    if (err) {
      if (typeof cb === "function") process.nextTick(cb, err);
      this.destroy(err);
      return false;
    }

    const stream = this[kStream];
    if (!stream.headersSent) this.writeHead(state.statusCode);
    return stream.write(chunk, encoding, cb);
  }

  end(chunk?, encoding?, cb?) {
    const stream = this[kStream];
    const state = this[kState];

    if (typeof chunk === "function") {
      cb = chunk;
      chunk = null;
    } else if (typeof encoding === "function") {
      cb = encoding;
      encoding = "utf8";
    }

    if ((state.closed || state.ending) && state.headRequest === stream.headRequest) {
      if (typeof cb === "function") {
        process.nextTick(cb);
      }
      return this;
    }

    if (chunk !== null && chunk !== undefined) this.write(chunk, encoding);

    state.headRequest = stream.headRequest;
    state.ending = true;

    if (typeof cb === "function") {
      if (stream.writableEnded) this.once("finish", cb);
      else {
        // A stream that is destroyed first never finishes. The response emits its own 'finish' at the stream's 'close'.
        const onFinish = () => {
          stream.removeListener("finish", onFinish);
          this.removeListener("finish", onFinish);
          cb();
        };
        stream.once("finish", onFinish);
        this.once("finish", onFinish);
      }
    }

    if (!stream.headersSent) this.writeHead(this[kState].statusCode);

    if (this[kState].closed || stream.destroyed) onStreamCloseResponse.$call(stream);
    else stream.end();

    return this;
  }

  destroy(err?: Error) {
    if (this[kState].destroyed) return;

    this[kState].destroyed = true;
    this[kStream].destroy(err);
  }

  setTimeout(msecs: number, callback?: () => void) {
    if (this[kState].closed) return;
    this[kStream].setTimeout(msecs, callback);
  }

  createPushResponse(headers: HeadersObject, callback: (err: Error | null, response?: Http2ServerResponse) => void) {
    validateFunction(callback, "callback");
    if (this[kState].closed) {
      const error = $ERR_HTTP2_INVALID_STREAM();
      process.nextTick(callback, error);
      return;
    }
    this[kStream].pushStream(headers, {}, (err, stream, headers, options?: undefined) => {
      if (err) {
        callback(err);
        return;
      }
      callback(null, new Http2ServerResponse(stream!));
    });
  }

  [kBeginSend]() {
    const state = this[kState];
    const headers = this[kHeaders];
    headers[HTTP2_HEADER_STATUS] = state.statusCode;
    const options = {
      endStream: state.ending,
      waitForTrailers: true,
      sendDate: state.sendDate,
    };
    this[kStream].respond(headers, options);
  }

  // TODO doesn't support callbacks
  writeContinue() {
    const stream = this[kStream];
    if (stream.headersSent || this[kState].closed) return false;
    stream.additionalHeaders({
      [HTTP2_HEADER_STATUS]: HTTP_STATUS_CONTINUE,
    });
    return true;
  }

  writeInformation(statusCode: number, headers?: HeadersObject | null) {
    if (
      typeof statusCode !== "number" ||
      (statusCode | 0) !== statusCode ||
      statusCode < 100 ||
      statusCode > 199 ||
      statusCode === 101
    ) {
      throw $ERR_HTTP2_STATUS_INVALID(statusCode);
    }
    const stream = this[kStream];
    if (stream.headersSent || this[kState].closed) return false;
    const outHeaders = { __proto__: null };
    const keys = ObjectKeys(headers || {});
    for (let i = 0; i < keys.length; i++) {
      const value = headers![keys[i]];
      if (isConnectionSpecificHeader(StringPrototypeToLowerCase.$call(keys[i]), value)) connectionHeaderMessageWarn();
      else outHeaders[keys[i]] = value;
    }
    outHeaders[HTTP2_HEADER_STATUS] = statusCode;
    stream.additionalHeaders(outHeaders);
    return true;
  }

  writeEarlyHints(hints: HeadersObject) {
    validateObject(hints, "hints");
    const headers = Object.create(null);
    const linkHeaderValue = validateLinkHeaderValue(hints.link);
    for (const key of ObjectKeys(hints)) {
      if (key !== "link") {
        const name = StringPrototypeToLowerCase.$call(StringPrototypeTrim.$call(key));
        assertValidHeader(name, hints[key]);
        if (!checkIsHttpToken(name)) {
          throw $ERR_INVALID_HTTP_TOKEN("Header name", name);
        }
        headers[name] = hints[key];
      }
    }
    if (linkHeaderValue.length === 0) {
      return false;
    }
    headers.Link = linkHeaderValue;
    return this.writeInformation(HTTP_STATUS_EARLY_HINTS, headers);
  }
}

type RequestHandler = (request: Http2ServerRequest, response: Http2ServerResponse) => void;
type Http2ServerRequestClass = typeof Http2ServerRequest;
type Http2ServerResponseClass = typeof Http2ServerResponse;
function onServerStream(
  this: Http2Server | Http2SecureServer,
  Http2ServerRequest: Http2ServerRequestClass,
  Http2ServerResponse: Http2ServerResponseClass,
  stream: ServerHttp2Stream,
  headers: HeadersObject,
  flags: number,
  rawHeaders: string[],
) {
  const server = this;
  const request = new Http2ServerRequest(stream, headers, undefined, rawHeaders);
  const response = new Http2ServerResponse(stream);

  // Check for the CONNECT method
  const method = headers[HTTP2_HEADER_METHOD];
  if (method === "CONNECT") {
    if (!server.emit("connect", request, response)) {
      response.statusCode = HTTP_STATUS_METHOD_NOT_ALLOWED;
      response.end();
    }
    return;
  }

  // Check for Expectations
  if (headers.expect !== undefined) {
    if (headers.expect === "100-continue") {
      if (server.listenerCount("checkContinue")) {
        server.emit("checkContinue", request, response);
      } else {
        response.writeContinue();
        server.emit("request", request, response);
      }
    } else if (server.listenerCount("checkExpectation")) {
      server.emit("checkExpectation", request, response);
    } else {
      response.statusCode = HTTP_STATUS_EXPECTATION_FAILED;
      response.end();
    }
    return;
  }

  server.emit("request", request, response);
}

// The h2 frame writer flushes through the native socket directly, bypassing the JS
// Writable accounting net.Socket's bytesWritten getter is built on — the native
// counter is the ground truth once frames hit the wire.
function socketBytesWritten(socket: { _handle?: { bytesWritten: number } | null; bytesWritten?: number }) {
  const native = socket._handle?.bytesWritten || 0;
  const js = socket.bytesWritten || 0;
  return native > js ? native : js;
}

const proxyCompatSocketHandler = {
  has(stream: ServerHttp2Stream, prop: string | symbol) {
    const ref = stream.session !== undefined ? stream.session[bunHTTP2Socket] : stream;
    return prop in stream || prop in ref!;
  },

  get(stream: ServerHttp2Stream, prop: string | symbol) {
    switch (prop) {
      case "on":
      case "once":
      case "end":
      case "emit":
      case "destroy":
        return stream[prop].bind(stream);
      case "writable":
      case "destroyed":
        return stream[prop];
      case "readable": {
        if (stream.destroyed) return false;
        const request = stream[kRequest];
        return request ? request.readable : stream.readable;
      }
      case "setTimeout": {
        const session = stream.session;
        if (session !== undefined) return session.setTimeout.bind(session);
        return stream.setTimeout.bind(stream);
      }
      case "write":
      case "read":
      case "pause":
      case "resume":
        throw $ERR_HTTP2_NO_SOCKET_MANIPULATION();
      case "bytesWritten": {
        const ref = stream.session !== undefined ? stream.session[bunHTTP2Socket] : stream;
        return socketBytesWritten(ref as SessionSocket);
      }
      default: {
        const ref = stream.session !== undefined ? stream.session[bunHTTP2Socket] : stream;
        const value: unknown = ref![prop];
        return typeof value === "function" ? value.bind(ref) : value;
      }
    }
  },
  getPrototypeOf(stream: ServerHttp2Stream) {
    if (stream.session !== undefined) return ReflectGetPrototypeOf(stream.session[bunHTTP2Socket]!);
    return ReflectGetPrototypeOf(stream);
  },
  set(stream, prop, value) {
    switch (prop) {
      case "writable":
      case "readable":
      case "destroyed":
      case "on":
      case "once":
      case "end":
      case "emit":
      case "destroy":
        stream[prop] = value;
        return true;
      case "setTimeout": {
        const session = stream.session;
        if (session !== undefined) session.setTimeout = value;
        else stream.setTimeout = value;
        return true;
      }
      case "write":
      case "read":
      case "pause":
      case "resume":
        throw $ERR_HTTP2_NO_SOCKET_MANIPULATION();
      default: {
        const ref = stream.session !== undefined ? stream.session[bunHTTP2Socket] : stream;
        ref[prop] = value;
        return true;
      }
    }
  },
};
const proxySocketHandler = {
  get(session, prop) {
    switch (prop) {
      case "setTimeout":
      case "ref":
      case "unref":
      case "destroy":
        return FunctionPrototypeBind.$call(session[prop], session);
      case "emit":
      case "end":
      case "pause":
      case "read":
      case "resume":
      case "write":
      case "setEncoding":
      case "setKeepAlive":
      case "setNoDelay":
        throw $ERR_HTTP2_NO_SOCKET_MANIPULATION();
      case "bytesWritten": {
        const socket = session[bunHTTP2Socket] ?? closingSockets?.get(session);
        if (!socket) {
          throw $ERR_HTTP2_SOCKET_UNBOUND();
        }
        return socketBytesWritten(socket);
      }
      default: {
        const socket = session[bunHTTP2Socket] ?? closingSockets?.get(session);
        if (!socket) {
          throw $ERR_HTTP2_SOCKET_UNBOUND();
        }
        const value = socket[prop];
        return typeof value === "function" ? FunctionPrototypeBind.$call(value, socket) : value;
      }
    }
  },
  getPrototypeOf(session) {
    const socket = session[bunHTTP2Socket] ?? closingSockets?.get(session);
    if (!socket) {
      throw $ERR_HTTP2_SOCKET_UNBOUND();
    }
    return ReflectGetPrototypeOf(socket);
  },
  set(session, prop, value) {
    switch (prop) {
      case "setTimeout":
      case "ref":
      case "unref":
      case "destroy":
        session[prop] = value;
        return true;
      case "emit":
      case "end":
      case "pause":
      case "read":
      case "resume":
      case "write":
      case "setEncoding":
      case "setKeepAlive":
      case "setNoDelay":
        throw $ERR_HTTP2_NO_SOCKET_MANIPULATION();
      default: {
        const socket = session[bunHTTP2Socket] ?? closingSockets?.get(session);
        if (!socket) {
          throw $ERR_HTTP2_SOCKET_UNBOUND();
        }
        socket[prop] = value;
        return true;
      }
    }
  },
};
const nameForErrorCode = [
  "NGHTTP2_NO_ERROR",
  "NGHTTP2_PROTOCOL_ERROR",
  "NGHTTP2_INTERNAL_ERROR",
  "NGHTTP2_FLOW_CONTROL_ERROR",
  "NGHTTP2_SETTINGS_TIMEOUT",
  "NGHTTP2_STREAM_CLOSED",
  "NGHTTP2_FRAME_SIZE_ERROR",
  "NGHTTP2_REFUSED_STREAM",
  "NGHTTP2_CANCEL",
  "NGHTTP2_COMPRESSION_ERROR",
  "NGHTTP2_CONNECT_ERROR",
  "NGHTTP2_ENHANCE_YOUR_CALM",
  "NGHTTP2_INADEQUATE_SECURITY",
  "NGHTTP2_HTTP_1_1_REQUIRED",
];
const constants = {
  NGHTTP2_ERR_FRAME_SIZE_ERROR: -522,
  NGHTTP2_SESSION_SERVER: 0,
  NGHTTP2_SESSION_CLIENT: 1,
  NGHTTP2_STREAM_STATE_IDLE: 1,
  NGHTTP2_STREAM_STATE_OPEN: 2,
  NGHTTP2_STREAM_STATE_RESERVED_LOCAL: 3,
  NGHTTP2_STREAM_STATE_RESERVED_REMOTE: 4,
  NGHTTP2_STREAM_STATE_HALF_CLOSED_LOCAL: 5,
  NGHTTP2_STREAM_STATE_HALF_CLOSED_REMOTE: 6,
  NGHTTP2_STREAM_STATE_CLOSED: 7,
  NGHTTP2_FLAG_NONE: 0,
  NGHTTP2_FLAG_END_STREAM: 1,
  NGHTTP2_FLAG_END_HEADERS: 4,
  NGHTTP2_FLAG_ACK: 1,
  NGHTTP2_FLAG_PADDED: 8,
  NGHTTP2_FLAG_PRIORITY: 32,
  DEFAULT_SETTINGS_HEADER_TABLE_SIZE: 4096,
  DEFAULT_SETTINGS_ENABLE_PUSH: 1,
  DEFAULT_SETTINGS_MAX_CONCURRENT_STREAMS: 4294967295,
  DEFAULT_SETTINGS_INITIAL_WINDOW_SIZE: 65535,
  DEFAULT_SETTINGS_MAX_FRAME_SIZE: 16384,
  DEFAULT_SETTINGS_MAX_HEADER_LIST_SIZE: 65535,
  DEFAULT_SETTINGS_ENABLE_CONNECT_PROTOCOL: 0,
  MAX_MAX_FRAME_SIZE: 16777215,
  MIN_MAX_FRAME_SIZE: 16384,
  MAX_INITIAL_WINDOW_SIZE: 2147483647,
  NGHTTP2_SETTINGS_HEADER_TABLE_SIZE: 1,
  NGHTTP2_SETTINGS_ENABLE_PUSH: 2,
  NGHTTP2_SETTINGS_MAX_CONCURRENT_STREAMS: 3,
  NGHTTP2_SETTINGS_INITIAL_WINDOW_SIZE: 4,
  NGHTTP2_SETTINGS_MAX_FRAME_SIZE: 5,
  NGHTTP2_SETTINGS_MAX_HEADER_LIST_SIZE: 6,
  NGHTTP2_SETTINGS_ENABLE_CONNECT_PROTOCOL: 8,
  PADDING_STRATEGY_NONE: 0,
  PADDING_STRATEGY_ALIGNED: 1,
  PADDING_STRATEGY_MAX: 2,
  PADDING_STRATEGY_CALLBACK: 1,
  NGHTTP2_NO_ERROR: 0,
  NGHTTP2_PROTOCOL_ERROR: 1,
  NGHTTP2_INTERNAL_ERROR: 2,
  NGHTTP2_FLOW_CONTROL_ERROR: 3,
  NGHTTP2_SETTINGS_TIMEOUT: 4,
  NGHTTP2_STREAM_CLOSED: 5,
  NGHTTP2_FRAME_SIZE_ERROR: 6,
  NGHTTP2_REFUSED_STREAM: 7,
  NGHTTP2_CANCEL: 8,
  NGHTTP2_COMPRESSION_ERROR: 9,
  NGHTTP2_CONNECT_ERROR: 10,
  NGHTTP2_ENHANCE_YOUR_CALM: 11,
  NGHTTP2_INADEQUATE_SECURITY: 12,
  NGHTTP2_HTTP_1_1_REQUIRED: 13,
  NGHTTP2_DEFAULT_WEIGHT: 16,
  HTTP2_HEADER_STATUS: ":status",
  HTTP2_HEADER_METHOD: ":method",
  HTTP2_HEADER_AUTHORITY: ":authority",
  HTTP2_HEADER_SCHEME: ":scheme",
  HTTP2_HEADER_PATH: ":path",
  HTTP2_HEADER_PROTOCOL: ":protocol",
  HTTP2_HEADER_ACCEPT_ENCODING: "accept-encoding",
  HTTP2_HEADER_ACCEPT_LANGUAGE: "accept-language",
  HTTP2_HEADER_ACCEPT_RANGES: "accept-ranges",
  HTTP2_HEADER_ACCEPT: "accept",
  HTTP2_HEADER_ACCESS_CONTROL_ALLOW_CREDENTIALS: "access-control-allow-credentials",
  HTTP2_HEADER_ACCESS_CONTROL_ALLOW_HEADERS: "access-control-allow-headers",
  HTTP2_HEADER_ACCESS_CONTROL_ALLOW_METHODS: "access-control-allow-methods",
  HTTP2_HEADER_ACCESS_CONTROL_ALLOW_ORIGIN: "access-control-allow-origin",
  HTTP2_HEADER_ACCESS_CONTROL_EXPOSE_HEADERS: "access-control-expose-headers",
  HTTP2_HEADER_ACCESS_CONTROL_REQUEST_HEADERS: "access-control-request-headers",
  HTTP2_HEADER_ACCESS_CONTROL_REQUEST_METHOD: "access-control-request-method",
  HTTP2_HEADER_AGE: "age",
  HTTP2_HEADER_AUTHORIZATION: "authorization",
  HTTP2_HEADER_CACHE_CONTROL: "cache-control",
  HTTP2_HEADER_CONNECTION: "connection",
  HTTP2_HEADER_CONTENT_DISPOSITION: "content-disposition",
  HTTP2_HEADER_CONTENT_ENCODING: "content-encoding",
  HTTP2_HEADER_CONTENT_LENGTH: "content-length",
  HTTP2_HEADER_CONTENT_TYPE: "content-type",
  HTTP2_HEADER_COOKIE: "cookie",
  HTTP2_HEADER_DATE: "date",
  HTTP2_HEADER_ETAG: "etag",
  HTTP2_HEADER_FORWARDED: "forwarded",
  HTTP2_HEADER_HOST: "host",
  HTTP2_HEADER_IF_MODIFIED_SINCE: "if-modified-since",
  HTTP2_HEADER_IF_NONE_MATCH: "if-none-match",
  HTTP2_HEADER_IF_RANGE: "if-range",
  HTTP2_HEADER_LAST_MODIFIED: "last-modified",
  HTTP2_HEADER_LINK: "link",
  HTTP2_HEADER_LOCATION: "location",
  HTTP2_HEADER_RANGE: "range",
  HTTP2_HEADER_REFERER: "referer",
  HTTP2_HEADER_SERVER: "server",
  HTTP2_HEADER_SET_COOKIE: "set-cookie",
  HTTP2_HEADER_STRICT_TRANSPORT_SECURITY: "strict-transport-security",
  HTTP2_HEADER_TRANSFER_ENCODING: "transfer-encoding",
  HTTP2_HEADER_TE: "te",
  HTTP2_HEADER_UPGRADE_INSECURE_REQUESTS: "upgrade-insecure-requests",
  HTTP2_HEADER_UPGRADE: "upgrade",
  HTTP2_HEADER_USER_AGENT: "user-agent",
  HTTP2_HEADER_VARY: "vary",
  HTTP2_HEADER_X_CONTENT_TYPE_OPTIONS: "x-content-type-options",
  HTTP2_HEADER_X_FRAME_OPTIONS: "x-frame-options",
  HTTP2_HEADER_KEEP_ALIVE: "keep-alive",
  HTTP2_HEADER_PROXY_CONNECTION: "proxy-connection",
  HTTP2_HEADER_X_XSS_PROTECTION: "x-xss-protection",
  HTTP2_HEADER_ALT_SVC: "alt-svc",
  HTTP2_HEADER_CONTENT_SECURITY_POLICY: "content-security-policy",
  HTTP2_HEADER_EARLY_DATA: "early-data",
  HTTP2_HEADER_EXPECT_CT: "expect-ct",
  HTTP2_HEADER_ORIGIN: "origin",
  HTTP2_HEADER_PURPOSE: "purpose",
  HTTP2_HEADER_TIMING_ALLOW_ORIGIN: "timing-allow-origin",
  HTTP2_HEADER_X_FORWARDED_FOR: "x-forwarded-for",
  HTTP2_HEADER_PRIORITY: "priority",
  HTTP2_HEADER_ACCEPT_CHARSET: "accept-charset",
  HTTP2_HEADER_ACCESS_CONTROL_MAX_AGE: "access-control-max-age",
  HTTP2_HEADER_ALLOW: "allow",
  HTTP2_HEADER_CONTENT_LANGUAGE: "content-language",
  HTTP2_HEADER_CONTENT_LOCATION: "content-location",
  HTTP2_HEADER_CONTENT_MD5: "content-md5",
  HTTP2_HEADER_CONTENT_RANGE: "content-range",
  HTTP2_HEADER_DNT: "dnt",
  HTTP2_HEADER_EXPECT: "expect",
  HTTP2_HEADER_EXPIRES: "expires",
  HTTP2_HEADER_FROM: "from",
  HTTP2_HEADER_IF_MATCH: "if-match",
  HTTP2_HEADER_IF_UNMODIFIED_SINCE: "if-unmodified-since",
  HTTP2_HEADER_MAX_FORWARDS: "max-forwards",
  HTTP2_HEADER_PREFER: "prefer",
  HTTP2_HEADER_PROXY_AUTHENTICATE: "proxy-authenticate",
  HTTP2_HEADER_PROXY_AUTHORIZATION: "proxy-authorization",
  HTTP2_HEADER_REFRESH: "refresh",
  HTTP2_HEADER_RETRY_AFTER: "retry-after",
  HTTP2_HEADER_TRAILER: "trailer",
  HTTP2_HEADER_TK: "tk",
  HTTP2_HEADER_VIA: "via",
  HTTP2_HEADER_WARNING: "warning",
  HTTP2_HEADER_WWW_AUTHENTICATE: "www-authenticate",
  HTTP2_HEADER_HTTP2_SETTINGS: "http2-settings",
  HTTP2_METHOD_ACL: "ACL",
  HTTP2_METHOD_BASELINE_CONTROL: "BASELINE-CONTROL",
  HTTP2_METHOD_BIND: "BIND",
  HTTP2_METHOD_CHECKIN: "CHECKIN",
  HTTP2_METHOD_CHECKOUT: "CHECKOUT",
  HTTP2_METHOD_CONNECT: "CONNECT",
  HTTP2_METHOD_COPY: "COPY",
  HTTP2_METHOD_DELETE: "DELETE",
  HTTP2_METHOD_GET: "GET",
  HTTP2_METHOD_HEAD: "HEAD",
  HTTP2_METHOD_LABEL: "LABEL",
  HTTP2_METHOD_LINK: "LINK",
  HTTP2_METHOD_LOCK: "LOCK",
  HTTP2_METHOD_MERGE: "MERGE",
  HTTP2_METHOD_MKACTIVITY: "MKACTIVITY",
  HTTP2_METHOD_MKCALENDAR: "MKCALENDAR",
  HTTP2_METHOD_MKCOL: "MKCOL",
  HTTP2_METHOD_MKREDIRECTREF: "MKREDIRECTREF",
  HTTP2_METHOD_MKWORKSPACE: "MKWORKSPACE",
  HTTP2_METHOD_MOVE: "MOVE",
  HTTP2_METHOD_OPTIONS: "OPTIONS",
  HTTP2_METHOD_ORDERPATCH: "ORDERPATCH",
  HTTP2_METHOD_PATCH: "PATCH",
  HTTP2_METHOD_POST: "POST",
  HTTP2_METHOD_PRI: "PRI",
  HTTP2_METHOD_PROPFIND: "PROPFIND",
  HTTP2_METHOD_PROPPATCH: "PROPPATCH",
  HTTP2_METHOD_PUT: "PUT",
  HTTP2_METHOD_REBIND: "REBIND",
  HTTP2_METHOD_REPORT: "REPORT",
  HTTP2_METHOD_SEARCH: "SEARCH",
  HTTP2_METHOD_TRACE: "TRACE",
  HTTP2_METHOD_UNBIND: "UNBIND",
  HTTP2_METHOD_UNCHECKOUT: "UNCHECKOUT",
  HTTP2_METHOD_UNLINK: "UNLINK",
  HTTP2_METHOD_UNLOCK: "UNLOCK",
  HTTP2_METHOD_UPDATE: "UPDATE",
  HTTP2_METHOD_UPDATEREDIRECTREF: "UPDATEREDIRECTREF",
  HTTP2_METHOD_VERSION_CONTROL: "VERSION-CONTROL",
  HTTP_STATUS_CONTINUE: 100,
  HTTP_STATUS_SWITCHING_PROTOCOLS: 101,
  HTTP_STATUS_PROCESSING: 102,
  HTTP_STATUS_EARLY_HINTS: 103,
  HTTP_STATUS_OK: 200,
  HTTP_STATUS_CREATED: 201,
  HTTP_STATUS_ACCEPTED: 202,
  HTTP_STATUS_NON_AUTHORITATIVE_INFORMATION: 203,
  HTTP_STATUS_NO_CONTENT: 204,
  HTTP_STATUS_RESET_CONTENT: 205,
  HTTP_STATUS_PARTIAL_CONTENT: 206,
  HTTP_STATUS_MULTI_STATUS: 207,
  HTTP_STATUS_ALREADY_REPORTED: 208,
  HTTP_STATUS_IM_USED: 226,
  HTTP_STATUS_MULTIPLE_CHOICES: 300,
  HTTP_STATUS_MOVED_PERMANENTLY: 301,
  HTTP_STATUS_FOUND: 302,
  HTTP_STATUS_SEE_OTHER: 303,
  HTTP_STATUS_NOT_MODIFIED: 304,
  HTTP_STATUS_USE_PROXY: 305,
  HTTP_STATUS_TEMPORARY_REDIRECT: 307,
  HTTP_STATUS_PERMANENT_REDIRECT: 308,
  HTTP_STATUS_BAD_REQUEST: 400,
  HTTP_STATUS_UNAUTHORIZED: 401,
  HTTP_STATUS_PAYMENT_REQUIRED: 402,
  HTTP_STATUS_FORBIDDEN: 403,
  HTTP_STATUS_NOT_FOUND: 404,
  HTTP_STATUS_METHOD_NOT_ALLOWED: 405,
  HTTP_STATUS_NOT_ACCEPTABLE: 406,
  HTTP_STATUS_PROXY_AUTHENTICATION_REQUIRED: 407,
  HTTP_STATUS_REQUEST_TIMEOUT: 408,
  HTTP_STATUS_CONFLICT: 409,
  HTTP_STATUS_GONE: 410,
  HTTP_STATUS_LENGTH_REQUIRED: 411,
  HTTP_STATUS_PRECONDITION_FAILED: 412,
  HTTP_STATUS_PAYLOAD_TOO_LARGE: 413,
  HTTP_STATUS_URI_TOO_LONG: 414,
  HTTP_STATUS_UNSUPPORTED_MEDIA_TYPE: 415,
  HTTP_STATUS_RANGE_NOT_SATISFIABLE: 416,
  HTTP_STATUS_EXPECTATION_FAILED: 417,
  HTTP_STATUS_TEAPOT: 418,
  HTTP_STATUS_MISDIRECTED_REQUEST: 421,
  HTTP_STATUS_UNPROCESSABLE_ENTITY: 422,
  HTTP_STATUS_LOCKED: 423,
  HTTP_STATUS_FAILED_DEPENDENCY: 424,
  HTTP_STATUS_TOO_EARLY: 425,
  HTTP_STATUS_UPGRADE_REQUIRED: 426,
  HTTP_STATUS_PRECONDITION_REQUIRED: 428,
  HTTP_STATUS_TOO_MANY_REQUESTS: 429,
  HTTP_STATUS_REQUEST_HEADER_FIELDS_TOO_LARGE: 431,
  HTTP_STATUS_UNAVAILABLE_FOR_LEGAL_REASONS: 451,
  HTTP_STATUS_INTERNAL_SERVER_ERROR: 500,
  HTTP_STATUS_NOT_IMPLEMENTED: 501,
  HTTP_STATUS_BAD_GATEWAY: 502,
  HTTP_STATUS_SERVICE_UNAVAILABLE: 503,
  HTTP_STATUS_GATEWAY_TIMEOUT: 504,
  HTTP_STATUS_HTTP_VERSION_NOT_SUPPORTED: 505,
  HTTP_STATUS_VARIANT_ALSO_NEGOTIATES: 506,
  HTTP_STATUS_INSUFFICIENT_STORAGE: 507,
  HTTP_STATUS_LOOP_DETECTED: 508,
  HTTP_STATUS_BANDWIDTH_LIMIT_EXCEEDED: 509,
  HTTP_STATUS_NOT_EXTENDED: 510,
  HTTP_STATUS_NETWORK_AUTHENTICATION_REQUIRED: 511,
};
const {
  NGHTTP2_SESSION_SERVER,
  NGHTTP2_SESSION_CLIENT,
  NGHTTP2_NO_ERROR,
  NGHTTP2_INTERNAL_ERROR,
  NGHTTP2_CANCEL,
  HTTP2_HEADER_STATUS,
  HTTP2_HEADER_METHOD,
  HTTP2_HEADER_AUTHORITY,
  HTTP2_HEADER_SCHEME,
  HTTP2_HEADER_PATH,
  HTTP2_HEADER_PROTOCOL,
  HTTP2_HEADER_CONTENT_LENGTH,
  HTTP2_HEADER_COOKIE,
  HTTP2_HEADER_DATE,
  HTTP2_HEADER_HOST,
  HTTP2_HEADER_SET_COOKIE,
  HTTP2_HEADER_ORIGIN,
  HTTP2_METHOD_CONNECT,
  HTTP2_METHOD_DELETE,
  HTTP2_METHOD_GET,
  HTTP2_METHOD_HEAD,
  HTTP_STATUS_CONTINUE,
  HTTP_STATUS_SWITCHING_PROTOCOLS,
  HTTP_STATUS_EARLY_HINTS,
  HTTP_STATUS_OK,
  HTTP_STATUS_NO_CONTENT,
  HTTP_STATUS_RESET_CONTENT,
  HTTP_STATUS_NOT_MODIFIED,
  HTTP_STATUS_METHOD_NOT_ALLOWED,
  HTTP_STATUS_EXPECTATION_FAILED,
} = constants;

//TODO: desconstruct used constants.

// This set is defined strictly by the HTTP/2 specification. Only
// :-prefixed headers defined by that specification may be added to
// this set.
const { kSingleValueFields: kSingleValueHeaders, assertValidPseudoHeader } = require("internal/quic/http2util");

// node's internal/http2/util sessionName() — used for debug output and exposed to the ported
// node test suite through the internals object below.
function sessionName(type: number) {
  switch (type) {
    case NGHTTP2_SESSION_SERVER:
      return "server";
    case NGHTTP2_SESSION_CLIENT:
      return "client";
    default:
      return "<invalid>";
  }
}

// node's internal/http2/util assertWithinRange(): settings-style range check that reports
// ERR_HTTP2_INVALID_SETTING_VALUE instead of ERR_OUT_OF_RANGE.
function assertWithinRange(name: string, value: number, min = 0, max = Infinity) {
  if (value !== undefined && (value < min || value > max || !Number.isFinite(value))) {
    throwSettingRangeError(name, value);
  }
}

// nghttp2_strerror() messages for the codes the runtime/test-suite surface; everything else uses
// nghttp2's default branch ("Unknown error code").
// https://github.com/nghttp2/nghttp2/blob/master/lib/nghttp2_helper.c (nghttp2_strerror)
const kNghttp2ErrorMessages = {
  0: "Success",
  [-501]: "Invalid argument",
  [-502]: "Out of buffer space",
  [-505]: "Protocol error",
  [-510]: "Stream was already closed or invalid",
  [-517]: "GOAWAY has already been sent",
  [-522]: "The length of the frame is invalid",
  [-523]: "Header compression/decompression error",
  [-524]: "Flow control error",
  [-901]: "Out of memory",
  [-903]: "Received bad client magic byte string",
  [-904]: "Flooding was detected in this HTTP/2 session, and it must be closed",
  [-905]: "Too many CONTINUATION frames following a HEADER frame",
};

class NghttpError extends Error {
  code: string;
  errno: number;
  constructor(integerCode: number, customErrorCode?: string) {
    super(customErrorCode ? customErrorCode : kNghttp2ErrorMessages[integerCode] || "Unknown error code");
    this.code = customErrorCode || "ERR_HTTP2_ERROR";
    this.errno = integerCode;
  }

  toString() {
    return `${this.name} [${this.code}]: ${this.message}`;
  }
}

const NGHTTP2_ERR_STREAM_ID_NOT_AVAILABLE = -509;
Object.defineProperties(constants, {
  NGHTTP2_HCAT_REQUEST: { __proto__: null, value: 0 },
  NGHTTP2_HCAT_RESPONSE: { __proto__: null, value: 1 },
  NGHTTP2_HCAT_PUSH_RESPONSE: { __proto__: null, value: 2 },
  NGHTTP2_HCAT_HEADERS: { __proto__: null, value: 3 },
  NGHTTP2_NV_FLAG_NONE: { __proto__: null, value: 0 },
  NGHTTP2_NV_FLAG_NO_INDEX: { __proto__: null, value: 1 },
  NGHTTP2_ERR_DEFERRED: { __proto__: null, value: -508 },
  NGHTTP2_ERR_STREAM_ID_NOT_AVAILABLE: { __proto__: null, value: NGHTTP2_ERR_STREAM_ID_NOT_AVAILABLE },
  NGHTTP2_ERR_INVALID_ARGUMENT: { __proto__: null, value: -501 },
  NGHTTP2_ERR_STREAM_CLOSED: { __proto__: null, value: -510 },
  NGHTTP2_ERR_NOMEM: { __proto__: null, value: -901 },
});

function reserveStreamId(parser: $Bindgen.H2FrameParser): number {
  const id = parser.getNextStream();
  return id < 0 ? NGHTTP2_ERR_STREAM_ID_NOT_AVAILABLE : id;
}

// The indexes are those of SessionOption in h2_frame_parser.rs. The second element is the least value.
const kNumericSessionOptions: [string, number | undefined][] = [
  ["maxDeflateDynamicTableSize", undefined],
  ["maxReservedRemoteStreams", undefined],
  ["maxSendHeaderBlockLength", undefined],
  ["peerMaxConcurrentStreams", undefined],
  ["paddingStrategy", undefined],
  ["maxHeaderListPairs", undefined],
  ["maxOutstandingPings", undefined],
  ["maxOutstandingSettings", 1],
  ["maxSessionMemory", 1],
  ["maxSettings", 1],
  ["streamResetRate", 1],
  ["streamResetBurst", 1],
];
const IDX_OPTIONS_STRICT_HTTP_FIELD_WHITESPACE_VALIDATION = 12;
const IDX_OPTIONS_CONNECTION_WINDOW_SIZE = 13;
const IDX_OPTIONS_FLAGS = 14;
const optionsBuffer = new Uint32Array(IDX_OPTIONS_FLAGS + 1);

function updateOptionsBuffer(options) {
  let flags = 0;
  for (let i = 0; i < kNumericSessionOptions.length; i++) {
    const least = kNumericSessionOptions[i][1];
    const value = options[kNumericSessionOptions[i][0]];
    if (typeof value !== "number") continue;
    flags |= 1 << i;
    optionsBuffer[i] = Math.min(least === undefined ? value : Math.max(least, value), 0xffffffff);
  }
  const { strictFieldWhitespaceValidation, connectionWindowSize } = options;
  if (typeof strictFieldWhitespaceValidation === "boolean") {
    flags |= 1 << IDX_OPTIONS_STRICT_HTTP_FIELD_WHITESPACE_VALIDATION;
    optionsBuffer[IDX_OPTIONS_STRICT_HTTP_FIELD_WHITESPACE_VALIDATION] = strictFieldWhitespaceValidation ? 0 : 1;
  }
  if (typeof connectionWindowSize === "number") {
    flags |= 1 << IDX_OPTIONS_CONNECTION_WINDOW_SIZE;
    optionsBuffer[IDX_OPTIONS_CONNECTION_WINDOW_SIZE] = connectionWindowSize;
  }
  optionsBuffer[IDX_OPTIONS_FLAGS] = flags;
}

const debug: ((...args: unknown[]) => void) | undefined = process.env.NODE_DEBUG
  ? require("internal/util/debuglog").debuglog("http2")
  : undefined;
const isNativeDebugEnabled = /http2/i.test(process.env.NODE_DEBUG_NATIVE ?? "");
let debugIds: WeakMap<object, number> | undefined;
let lastDebugId = 0;

function debugId(object: object) {
  debugIds ??= new WeakMap();
  let id = debugIds.get(object);
  if (id === undefined) debugIds.set(object, (id = ++lastDebugId));
  return id;
}
function debugNativeSession(session: ClientHttp2Session | ServerHttp2Session, message: string) {
  fs.writeSync(2, `Http2Session ${sessionName(session.type)} (${debugId(session)}) ${message}\n`);
}
function debugNativeStream(stream: Http2Stream, message: string) {
  const session = stream[bunHTTP2Session];
  if (!session || !stream.id) return;
  const name = `Http2Session ${sessionName(session.type)} (${debugId(session)})`;
  fs.writeSync(2, `HttpStream ${stream.id} (${debugId(stream)}) [${name}] ${message}\n`);
}

// Like Node.js, which hands a stream written in JavaScript each frame apart, and each part of a DATA frame.
function writeFrames(socket: import("node:stream").Duplex, buffer: Buffer) {
  const { length } = buffer;
  let offset = 0;
  function writeUntil(end: number) {
    if (end > offset) socket.write(buffer.subarray(offset, end));
    offset = end;
  }
  socket.cork();
  try {
    // No frame is long enough to start like the "PRI" of the connection preface.
    if (buffer[0] === 0x50 && buffer[1] === 0x52 && buffer[2] === 0x49 && length >= 24) writeUntil(24);
    while (length - offset >= 9) {
      const end = offset + 9 + buffer.readUIntBE(offset, 3);
      if (end > length) break;
      if (buffer[offset + 3] === 0) {
        const isPadded = (buffer[offset + 4] & constants.NGHTTP2_FLAG_PADDED) !== 0;
        writeUntil(offset + 9);
        if (isPadded && end > offset) {
          const dataEnd = end - buffer[offset];
          writeUntil(offset + 1);
          if (dataEnd > offset) writeUntil(dataEnd);
        }
      }
      writeUntil(end);
    }
    writeUntil(length);
  } finally {
    socket.uncork();
  }
  const { writableLength } = socket;
  return !writableLength || writableLength < socket.writableHighWaterMark;
}

const NoPayloadMethods = new Set([HTTP2_METHOD_DELETE, HTTP2_METHOD_GET, HTTP2_METHOD_HEAD]);

type Settings = {
  headerTableSize: number;
  enablePush: boolean;
  maxConcurrentStreams: number;
  initialWindowSize: number;
  maxFrameSize: number;
  maxHeaderListSize: number;
  maxHeaderSize: number;
  enableConnectProtocol?: boolean;
  customSettings?: Record<string, number>;
};

type HeadersObject = { [name: string | symbol]: any };
interface ClientRequestOptions {
  endStream?: boolean;
  exclusive?: boolean;
  parent?: number;
  protocol?: string;
  signal?: AbortSignal;
  silent?: boolean;
  weight?: number;
}
type Socket = $Node.Socket & { alpnProtocol?: undefined };
type TLSSocket = $Node.TLSSocket;
type SessionSocket = TLSSocket | Socket;
// The options of `respondWithFile()` and `respondWithFD()`.
interface FileResponseOptions {
  offset?: number;
  length?: number;
  waitForTrailers?: boolean;
  // `respond()` gets these two as they came.
  sendDate?: unknown;
  paddingStrategy?: unknown;
  statCheck?: (
    this: ServerHttp2Stream,
    stat: $Node.Stats,
    headers: HeadersObject,
    options: FileResponseOptions,
  ) => unknown;
  onError?: (err: Error) => void;
}
type ConnectListener = (this: ClientHttp2Session, session: ClientHttp2Session) => void;
type SettingsCallback = (err: Error | null, settings?: Settings, duration?: number) => void;
type PingCallback = (err: Error | null, duration?: number, payload?: Buffer) => void;
type PushStreamCallback = (err: Error | null, pushStream?: ServerHttp2Stream, headers?: HeadersObject) => void;

interface SessionPerfStats {
  type: "server" | "client";
  start: number;
  streamCount: number;
  streamDurationSum: number;
  closedStreams: number;
  live: number;
  maxConcurrentStreams: number;
  pingRTT: number;
  emitted: boolean;
  frameSnapshot?: { framesReceived: number; framesSent: number };
}
interface StreamPerfState {
  start: number;
  bytesRead: number;
  bytesWritten: number;
  firstHeader: number;
  firstByte: number;
  firstByteSent: number;
}

abstract class Http2Session extends EventEmitter {
  declare timeout: number | undefined;
  declare [kTimeout]: NodeJS.Timeout | null | undefined;
  declare [kPerfStats]: SessionPerfStats | undefined;
  declare [kServer]: Http2Server | Http2SecureServer | null | undefined;
  abstract get [bunHTTP2Native](): $Node.H2FrameParser | null;
  abstract get closed(): boolean;
  abstract close(callback?: () => void): void;
  abstract get destroyed(): boolean;
  abstract destroy(error?: Error | number | null, code?: number): void;
  [bunHTTP2SessionTeardownFrame]: typeof kNoSessionTeardown | import("./async_hooks").Frame | undefined =
    kNoSessionTeardown;
  [bunHTTP2Socket]: SessionSocket | null | undefined;
  [bunHTTP2OriginSet]: Set<string> | undefined = undefined;
  // Session-level frame (Node's Http2Session AsyncWrap): destroy()'s emits
  // run inside it so 'close' doesn't inherit the last stream's frame.
  [bunHTTP2AsyncContextFrame] = $getInternalField($asyncContext, 0);
  // process.nextTick or setImmediate.
  [kDeferWriteCallback]: (callback: $Node.ErrorCallback) => unknown = setImmediate;
  [kTransportClosed] = false;
  // The GOAWAY this side received (not one it sent), like node's Http2Session getters.
  get goawayCode() {
    return this[kGoawayCode] || NGHTTP2_NO_ERROR;
  }
  get goawayLastStreamID() {
    return this[kGoawayLastStreamID] || 0;
  }
  goaway(code = NGHTTP2_NO_ERROR, lastStreamID = 0, opaqueData?) {
    if (this.destroyed) throw $ERR_HTTP2_INVALID_SESSION();
    sendGoaway(this, code, lastStreamID, opaqueData);
  }
  [EventEmitter.captureRejectionSymbol](err: Error, event: string | symbol, ...args: unknown[]) {
    switch (event) {
      case "stream": {
        const stream = args[0] as Http2Stream;
        stream.destroy(err);
        break;
      }
      default:
        this.destroy(err);
    }
  }
}

// goaway() without its check for a destroyed session, which the GOAWAY of destroy() wouldn't pass.
function sendGoaway(session: Http2Session, code: number, lastStreamID: number, opaqueData?: Buffer) {
  if (opaqueData !== undefined) {
    validateBuffer(opaqueData, "opaqueData");
  }
  validateInteger(code, "code", 0, kMaxUint32);
  validateNumber(lastStreamID, "lastStreamID");
  session[bunHTTP2Native]?.goaway(code, lastStreamID, opaqueData ?? kNoOpaqueData);
}

function streamErrorFromCode(code: number) {
  return $ERR_HTTP2_STREAM_ERROR(nameForErrorCode[code] || code);
}
hideFromStack(streamErrorFromCode);
// One per SETTINGS frame a settings() call sent: [callback, start time, async context frame].
type PendingSettings = [Function | undefined, number, unknown];
function submitSettings(self, parser, pending: Array<PendingSettings | null>, settings, callback) {
  // A getter on `settings` can destroy the session during validation.
  if (!parser) return;
  const socket = self[bunHTTP2Socket];
  // While the socket connects, node submits from a 'connect' listener, so the ACK runs in that event's context.
  const connecting = socket?.connecting || socket?.secureConnecting;
  const frame = connecting ? self[bunHTTP2AsyncContextFrame] : $getInternalField($asyncContext, 0);
  const entry: PendingSettings = [callback || undefined, Date.now(), frame];
  parser.settings(settings, pending, entry);
  // Node schedules a write for every settings() call. A late frame could miss a session that closes at the next response.
  parser.flush();
}
// Node's settingsCallback runs the callback first, then emits 'localSettings', both in the settings() caller's context.
function deliverSettingsAck(self, settings, callback, start) {
  if (callback !== undefined) callback(null, settings, Date.now() - start);
  self.emit("localSettings", settings);
}
function onSettingsAck(self, settings, queued: PendingSettings | null | undefined) {
  if (queued == null) return void self.emit("localSettings", settings);
  const current = $getInternalField($asyncContext, 0);
  // A caller inside another Bun.ModuleGraph doesn't get its context installed around the session's listeners.
  const frame = moduleGraphOfFrame(queued[2]) === moduleGraphOfFrame(current) ? queued[2] : current;
  runInFrame(frame, deliverSettingsAck, undefined, self, settings, queued[0], queued[1]);
}
// Pending ping callbacks are invoked with the cancel error when their session goes away (node
// semantics) instead of being silently dropped. Like node's pingCallback wrapper, a cancelled
// ping reports only the error (no duration/payload arguments).
// Each ping() call is a tracked async resource (node's Http2Ping); the test
// asserts init/before/after/destroy fire for type 'HTTP2PING'.
const { AsyncResource } = require("node:async_hooks");
const kEmptyPingPayload = Buffer.alloc(8);
const kNoOpaqueData = Buffer.alloc(0);
function makeHttp2Ping(callback: PingCallback): PingCallback {
  const resource = new AsyncResource("HTTP2PING");
  return function done(err: Error | null, duration?: number, payload?: Buffer) {
    if (err) {
      resource.runInAsyncScope(callback, null, err);
    } else {
      resource.runInAsyncScope(callback, null, null, duration, payload);
    }
    resource.emitDestroy();
  };
}

function cancelPendingPings(callbacks: Array<[PingCallback, number]> | null): void {
  if (!callbacks) return;
  const err = $ERR_HTTP2_PING_CANCEL();
  for (let i = 0; i < callbacks.length; i++) {
    process.nextTick(callbacks[i][0], err);
  }
}

// ERR_HTTP2_STREAM_CANCEL is not in the native error-code registry (the registry is positional
// and shared across Rust/C++/the JS bundle, so additions need a coordinated regeneration);
// construct the node-shaped error directly. Mirrors node's ERR_HTTP2_STREAM_CANCEL(error).
function createPendingStreamCancelError(cause?: any) {
  let message = "The pending stream has been canceled";
  const cancelError = new Error(message);
  if (cause != null && typeof cause === "object") {
    cancelError.cause = cause;
    if (typeof cause.message === "string") {
      cancelError.message = `${message} (caused by: ${cause.message})`;
    }
  }
  cancelError.code = "ERR_HTTP2_STREAM_CANCEL";
  return cancelError;
}
// The native settings object for a server session: session options + the user's settings, with
// enablePush forced off only when the caller explicitly provided it (see the RFC 9113 §6.5.2 note
// at the construction site). Only explicitly-present settings are serialized by the native layer.
// What the native session reads: the session's options and its initial settings. An option named like a setting counts as one.
function nativeSessionSettings(options) {
  const settings = options?.settings;
  if (settings !== undefined && (typeof settings !== "object" || settings === null || $isArray(settings))) {
    throw $ERR_INVALID_ARG_TYPE("settings", "object", settings);
  }
  const merged = { __proto__: null, ...options, ...settings };
  validateSettingValues(merged);
  return merged;
}
function serverNativeSettings(options) {
  const merged = nativeSessionSettings(options);
  if (merged.enablePush !== undefined) merged.enablePush = false;
  return merged;
}

function sessionErrorFromCode(code: number) {
  return $ERR_HTTP2_SESSION_ERROR(code);
}
hideFromStack(sessionErrorFromCode);

function assertSession(session: unknown): asserts session {
  if (!session) {
    throw $ERR_HTTP2_INVALID_SESSION();
  }
}
hideFromStack(assertSession);

// node validates with validateInt32(windowSize, 'windowSize', 0) whose range string is literally
// `>= ${min} && <= ${max}`:
// https://github.com/nodejs/node/blob/v26.3.0/lib/internal/validators.js#L126
function validateWindowSize(windowSize: number) {
  if (typeof windowSize !== "number") {
    throw $ERR_INVALID_ARG_TYPE("windowSize", "number", windowSize);
  }
  if (!Number.isInteger(windowSize)) {
    throw $ERR_OUT_OF_RANGE("windowSize", "an integer", windowSize);
  }
  if (windowSize < 0 || windowSize > kMaxWindowSize) {
    throw $ERR_OUT_OF_RANGE("windowSize", `>= 0 && <= ${kMaxWindowSize}`, windowSize);
  }
}
hideFromStack(validateWindowSize);

function pushToStream(stream: Http2Stream, data: Buffer | null) {
  // close() ends the readable before it sets Closed, and an in-process transport can deliver DATA in between.
  if (data && (stream[bunHTTP2StreamStatus] & StreamState.Closed || stream._readableState.ended)) return;

  // Node's onStreamRead (lib/internal/stream_base_commons.js): push() returning false
  // is the readable side's backpressure signal, and the reader must readStop()
  // synchronously - a consumer's read()/_read() from this very push must be the LAST
  // word on the window, not overwritten by a deferred stop. Without this half,
  // _read()'s readStart makes pause() unenforceable: one reopen lets the peer flood
  // past the buffer's high-water mark instead of stalling on the receive window.
  // setStreamReading(id, false) only records the paused bit natively, so calling it
  // from inside the dispatch that delivered `data` cannot re-enter the engine.
  const perf = stream[kPerfState];
  if (perf !== undefined && data !== null) {
    if (perf.firstByte === 0) perf.firstByte = performance.now() - perf.start;
    perf.bytesRead += data.length;
  }
  if (stream[kTimeout]) stream[kTimeout].refresh();
  const sessionTimer = stream[bunHTTP2Session]?.[kTimeout];
  if (sessionTimer) sessionTimer.refresh();
  if (!stream.push(data) && data !== null) {
    streamOnPause.$call(stream);
  }
}

// Like node's onSessionHeaders, a HEADERS frame with END_STREAM ends the readable before its event.
function endInboundHalf(stream: Http2Stream) {
  if (!stream.rstCode) stream.rstCode = 0;
  pushToStream(stream, null);
}

function endReadableAtHalfClose(stream: Http2Stream) {
  if (!stream.readable || stream.closed) return;
  if (stream._readableState.ended) {
    // streamHeaders already pushed this EOF. It waits for a late reader, unless an 'end' listener with no reader is already waiting for it.
    if (stream.readableFlowing === null && stream.readableLength === 0 && stream.listenerCount("end") > 0) {
      stream.resume();
    }
    return;
  }
  endInboundHalf(stream);
  stream.read(0);
}
function endReadableAtClose(stream: Http2Stream) {
  endInboundHalf(stream);
  if (stream instanceof ServerHttp2Stream && !stream.readableDidRead && stream.readableFlowing === null) {
    // Like node's onStreamClose, dump an unread request so the stream can finish.
    stream.resume();
  } else if (stream.writableFinished) {
    // Only read(0) ends a paused, empty readable. It waits for 'finish', which the destroy() after 'end' would swallow.
    stream.read(0);
  } else {
    stream.once("finish", readNothing);
  }
}

// What the `Http2Stream` object has done. The state of the stream on the wire is in the native stream table.
enum StreamState {
  EndedCalled = 1 << 0,
  WantTrailer = 1 << 1,
  Closed = 1 << 2,
  StreamResponded = 1 << 3,
  WritableClosed = 1 << 4,
  // END_STREAM already rode the final DATA frame from _write/_writev; _final must not
  // emit the empty END_STREAM frame on top of it.
  EndStreamSent = 1 << 5,
  // The server stream has been handed to user code (the 'stream' event or the pushStream
  // callback). Until then no 'error' listener can exist, so stream errors must not be emitted:
  // node never constructs the JS stream object before a complete header block arrives.
  Delivered = 1 << 6,
  // close() ends the stream with an RST_STREAM, so a write still in flight doesn't get END_STREAM behind it.
  RstPending = 1 << 7,
  // The request HEADERS that opened this server stream carried END_STREAM.
  EndAfterHeaders = 1 << 8,
  // User code didn't end the writable side. respond() did (HEAD, 204, 205, 304, endStream), or the peer's RST_STREAM with NO_ERROR or CANCEL.
  EndedForUser = 1 << 9,
  // The stream closed on the wire and waits for a reader before it emits 'end' and 'close'. Session teardown destroys it.
  AwaitsReader = 1 << 10,
  // The server ended the stream before respond(), which then puts END_STREAM on the HEADERS frame.
  EndedBeforeHeaders = 1 << 11,
  // One 'close' listener is not the program's: it lets go of the request's AbortSignal.
  HasSignal = 1 << 12,
}
// native.writeStream() return-value flag (mirrors WRITE_FLUSHED_WITHOUT_CALLBACK in
// h2_frame_parser.rs): the chunk was handed to the socket without queueing and the engine did
// not invoke the write callback. The Writable callback is completed on a later turn instead, so
// write() never settles synchronously — node's Http2Stream writes also only complete after the
// session flushes to the socket, which is what makes write() return false past the
// highWaterMark and 'drain' fire afterwards. When the chunk was queued (flow-control or socket
// backpressure), the engine keeps the callback and invokes it once the queued frames flush.
const kWriteFlushedWithoutCallback = 0x10;
// Over a native socket the deferred callback can fire on nextTick (after write() returns) — the
// frame was already handed to the OS. Over a JS-side socket (duplexPair / generic Duplex) the
// frame is dispatched into the JS socket via onWrite, and the callback must wait a full
// event-loop turn so the JS-side delivery has run before 'drain' is observed
// (test-http2-backpressure). Chosen once per session.
function deferWriteCallbackForSocket(nativeSocket: object | null | undefined) {
  return nativeSocket ? process.nextTick : setImmediate;
}
// Whether this chunk is the writable's last: end() ran, nothing queued behind it (writableLength
// includes the in-flight chunk, string chunks in code units), no trailers pending (END_STREAM
// rides trailer HEADERS). Node packs END_STREAM onto the final DATA frame, not a trailing empty one.
function isFinalWrite(stream: Http2Stream, pendingLength: number) {
  // `ending` is set only after end()'s own synchronous write has already dispatched, so
  // end(chunk) — the common case — needs kEndingWithChunk to see the last chunk as final.
  return (
    (stream._writableState.ending || stream[kEndingWithChunk] === true) &&
    stream.writableLength === pendingLength &&
    !stream[bunHTTP2WaitForTrailers] &&
    (stream[bunHTTP2StreamStatus] & StreamState.RstPending) === 0
  );
}

// write() and then end(): the DATA frame gets END_STREAM if it has not left yet.
function endWithLastWrite(stream: Http2Stream) {
  const state = stream._writableState;
  if (!state.writing || state.bufferedRequestCount !== 0 || state.destroyed || stream[bunHTTP2WaitForTrailers]) return;
  if ((stream[bunHTTP2StreamStatus] & (StreamState.RstPending | StreamState.Closed)) !== 0 || stream.pending) return;
  const settled = stream[bunHTTP2Session]?.[bunHTTP2Native]?.endLastDataFrame(stream.id!);
  if (!settled) return;
  stream[bunHTTP2StreamStatus] |= StreamState.EndStreamSent;
  if (settled === 5) markWritableDone(stream);
}

function markWritableDone(stream: Http2Stream) {
  const _final = stream[bunHTTP2StreamFinal];
  if (typeof _final === "function") {
    stream[bunHTTP2StreamFinal] = null;
    _final();
  }
  stream[bunHTTP2StreamStatus] |= StreamState.WritableClosed;
  if (stream instanceof ServerHttp2Stream) maybeCloseUnreadServerStream(stream);
}
const kCloseChannelPublished = Symbol("closeChannelPublished");
function publishStreamCloseChannel(stream: Http2Stream) {
  // Diagnostics channels: the stream is transitioning to closed. Published exactly once per stream,
  // from whichever of markStreamClosed / _destroy runs first (with rstCode already established).
  if (stream[kCloseChannelPublished]) return;
  stream[kCloseChannelPublished] = true;
  if (stream instanceof ClientHttp2Stream) {
    if (onClientStreamCloseChannel.hasSubscribers) onClientStreamCloseChannel.publish({ stream });
  } else if (
    onServerStreamCloseChannel.hasSubscribers &&
    (stream[bunHTTP2StreamStatus] & StreamState.Delivered) !== 0
  ) {
    onServerStreamCloseChannel.publish({ stream });
  }
}
function publishClientStreamCreated(stream: ClientHttp2Stream, headers: HeadersObject) {
  if (onClientStreamCreatedChannel.hasSubscribers) onClientStreamCreatedChannel.publish({ stream, headers });
}
function publishClientStreamStart(stream: ClientHttp2Stream, headers: HeadersObject) {
  if (onClientStreamStartChannel.hasSubscribers && !stream.destroyed) {
    onClientStreamStartChannel.publish({ stream, headers });
  }
}
function startQueuedRequest(stream: ClientHttp2Stream, headers: HeadersObject) {
  process.nextTick(emitEventNT, stream, "ready");
  publishClientStreamStart(stream, headers);
}
function deliverPushedStreamNT(callback, stream: ServerHttp2Stream, headers: HeadersObject) {
  if (onServerStreamStartChannel.hasSubscribers) onServerStreamStartChannel.publish({ stream, headers });
  callback(null, stream, headers);
}
// The flags of a stream in node's lib/internal/http2/core.js.
const enum NodeStreamFlags {
  Ready = 0x1,
  HeadersSent = 0x4,
  HeadRequest = 0x8,
  HasTrailers = 0x20,
}
// Set across end(chunk)'s synchronous super.end() only: bridges the window where the final
// chunk dispatches before Writable marks the stream ending.
const kEndingWithChunk = Symbol("http2EndingWithChunk");
const kPerfStats = Symbol("http2PerfStats");
const kPerfState = Symbol("http2PerfState");

// perf_hooks 'http2' entries, mirroring node's Http2Session/Http2Stream statistics.
// All tracking is armed at construction only while an 'http2' observer exists, so
// unobserved sessions pay a single hasObserver() check.
function initHttp2SessionPerf(session: Http2Session, type: "server" | "client") {
  if (!hasObserver("http2")) return;
  session[kPerfStats] = {
    type,
    start: performance.now(),
    streamCount: 0,
    streamDurationSum: 0,
    closedStreams: 0,
    live: 0,
    maxConcurrentStreams: 0,
    pingRTT: 0,
    emitted: false,
  };
}

function trackHttp2StreamStart(stream: Http2Stream, session: Http2Session | null | undefined) {
  const stats = session?.[kPerfStats];
  if (stats === undefined) return;
  stats.streamCount++;
  stats.live++;
  if (stats.live > stats.maxConcurrentStreams) stats.maxConcurrentStreams = stats.live;
  stream[kPerfState] = {
    start: performance.now(),
    bytesRead: 0,
    bytesWritten: 0,
    firstHeader: 0,
    firstByte: 0,
    firstByteSent: 0,
  };
}

function emitHttp2StreamPerf(stream: Http2Stream) {
  const state = stream[kPerfState];
  if (state === undefined) return;
  stream[kPerfState] = undefined;
  const now = performance.now();
  const stats = stream[bunHTTP2Session]?.[kPerfStats];
  if (stats !== undefined) {
    stats.live--;
    stats.closedStreams++;
    stats.streamDurationSum += now - state.start;
  }
  enqueueNodeEntry(
    new PerformanceNodeEntry("Http2Stream", "http2", state.start, now - state.start, {
      id: typeof stream.id === "number" ? stream.id : 0,
      timeToFirstByte: state.firstByte,
      timeToFirstByteSent: state.firstByteSent,
      timeToFirstHeader: state.firstHeader,
      bytesWritten: state.bytesWritten,
      bytesRead: state.bytesRead,
    }),
  );
}

// Counters as of the moment the session's graceful close completed and the destroy was
// scheduled: frames arriving during the deferral (e.g. the peer's GOAWAY reply) belong
// to teardown, which is where node's own accounting stops.
function captureHttp2PerfFrameSnapshot(session: Http2Session, parser: $Node.H2FrameParser | null | undefined) {
  const stats = session[kPerfStats];
  if (stats !== undefined && stats.frameSnapshot === undefined && parser) {
    stats.frameSnapshot = parser.getFrameCounters();
  }
}

function emitHttp2SessionPerf(
  session: Http2Session,
  parser: $Node.H2FrameParser | null | undefined,
  socket: SessionSocket | null | undefined,
) {
  const stats = session[kPerfStats];
  if (stats === undefined || stats.emitted) return;
  stats.emitted = true;
  const now = performance.now();
  const counters = stats.frameSnapshot ?? parser?.getFrameCounters() ?? { framesReceived: 0, framesSent: 0 };
  enqueueNodeEntry(
    new PerformanceNodeEntry("Http2Session", "http2", stats.start, now - stats.start, {
      bytesWritten: socket?.bytesWritten ?? 0,
      bytesRead: (socket as Socket | null | undefined)?.bytesRead ?? 0,
      framesReceived: counters.framesReceived,
      framesSent: counters.framesSent,
      maxConcurrentStreams: stats.maxConcurrentStreams,
      pingRTT: stats.pingRTT,
      streamAverageDuration: stats.closedStreams > 0 ? stats.streamDurationSum / stats.closedStreams : 0,
      streamCount: stats.streamCount,
      type: stats.type,
    }),
  );
}

function emitAbortedOnce(stream: Http2Stream) {
  if (stream[kAborted]) return;
  stream[kAborted] = true;
  stream.emit("aborted");
}
// Returns false if the stream was closed already.
function closeStreamOnce(stream: Http2Stream, endWritable = false) {
  const status = stream[bunHTTP2StreamStatus];
  if ((status & StreamState.Closed) !== 0) return false;
  stream[bunHTTP2StreamStatus] = status | StreamState.Closed;
  if (isNativeDebugEnabled) debugNativeStream(stream, `closed with code ${stream.rstCode ?? 0}`);
  if (stream[kPush]) (stream[bunHTTP2Session] as ClientHttp2Session)[kOpenPushes]--;
  if (stream[kTimeout]) clearTimeout(stream[kTimeout]);
  stream[kTimeout] = null;
  stream.removeAllListeners("timeout");
  if (endWritable && !stream._writableState.ending) {
    emitAbortedOnce(stream);
    endWritableForUser(stream);
  }
  publishStreamCloseChannel(stream);
  return true;
}
function markStreamClosed(stream: Http2Stream) {
  if (closeStreamOnce(stream)) markWritableDone(stream);
}
// Like node's closeStream(), which runs once per stream. Returns true if the caller still has to end() the writable side.
function abortIfWritableOpen(stream: Http2Stream) {
  if (stream._writableState.ending) return false;
  if ((stream[bunHTTP2StreamStatus] & StreamState.Closed) === 0) emitAbortedOnce(stream);
  return true;
}
function endWritableForUser(stream: Http2Stream) {
  if (stream.destroyed) return;
  stream[bunHTTP2StreamStatus] |= StreamState.EndedForUser;
  stream.end();
}
// Like node, the code of close(code) stays when the peer's RST_STREAM arrives before ours is written.
function keepsOwnRstCode(stream: Http2Stream) {
  return (stream[bunHTTP2StreamStatus] & StreamState.Closed) !== 0 && !!stream.rstCode;
}
// Like node's onStreamClose, the peer's CANCEL ends an open writable side before the stream is destroyed, so 'finish' still fires.
function abortOnPeerCancel(stream: Http2Stream) {
  stream[bunHTTP2StreamStatus] |= StreamState.WritableClosed;
  // Without an 'error' listener the stream's own code would be an uncaught error that only this timing raises.
  if (!keepsOwnRstCode(stream) || stream.listenerCount("error") === 0) stream.rstCode = NGHTTP2_CANCEL;
  if (abortIfWritableOpen(stream)) endWritableForUser(stream);
}
// Does nothing for a stream that is closed by now.
function rstNextTick(session: Http2Session, id: number, rstCode: number) {
  session[bunHTTP2Native]?.rstStream(id, rstCode);
}
// node streamOnPause/streamOnResume (lib/internal/http2/core.js): the readable's flow state
// drives the native receive window. While paused, the stream's window is not replenished; on
// resume the deferred WINDOW_UPDATE is sent. A pending stream (no id yet) has nothing on the
// wire to backpressure.
function streamOnPause(this: Http2Stream) {
  const session = this[bunHTTP2Session];
  const id = this.id;
  if (isNativeDebugEnabled) debugNativeStream(this, "reading stopped");
  if (session && id) session[bunHTTP2Native]?.setStreamReading(id, false);
}
function streamOnResume(this: Http2Stream) {
  const session = this[bunHTTP2Session];
  const id = this.id;
  if (isNativeDebugEnabled) debugNativeStream(this, "reading starting");
  if (session && id) session[bunHTTP2Native]?.setStreamReading(id, true);
}
// A close() on a stream that has not been submitted yet (no id): the RST_STREAM has to follow the
// HEADERS frame, which is sent when the queued request becomes ready (node's finishCloseStream).
function sendRstOnReady(this: Http2Stream, session: Http2Session, code: number) {
  const id = this.id;
  // A request rejected by request() emits 'ready' without an id. The peer never saw it, so skip the RST_STREAM.
  if (typeof id !== "number") return;
  setImmediate(rstNextTick, session, id, code);
}
function uncorkNT(stream: Http2Stream) {
  stream.uncork();
}
function runPendingWrite(this: Http2Stream) {
  const write = this[kPendingWrite];
  this[kPendingWrite] = undefined;
  write?.();
}
function readNothing(this: Http2Stream) {
  this.read(0);
}
function ignoreError() {}
// Per-request AbortSignal handler: node destroys the stream with an AbortError when the signal
// fires (lib/internal/http2/core.js request()).
function abortRequestStream(this: Http2Stream, signal: AbortSignal) {
  this.destroy($makeAbortError(undefined, { cause: signal.reason }));
}
// Shared tail of ClientHttp2Session.request(): node closes the writable side when endStream is
// set (the END_STREAM flag itself rides on the HEADERS frame) and attaches exactly one 'abort'
// listener per request, detached when the stream closes.
function setupRequestEndAndSignal(req: Http2Stream, options: any, signal: AbortSignal | undefined) {
  if (options?.endStream) req.end();
  if (signal?.aborted) {
    abortRequestStream.$call(req, signal);
  } else if (signal) {
    addAbortListener ??= require("internal/abort_listener").addAbortListener;
    const disposable = addAbortListener(signal, abortRequestStream.bind(req, signal));
    req.once("close", disposable[Symbol.dispose]);
    req[bunHTTP2StreamStatus] |= StreamState.HasSignal;
  }
}
// node destroys every open stream synchronously from inside session.destroy(): a write() issued
// right after destroy() must already observe an ended + destroyed stream (write-after-end without
// an 'error' event), and stream teardown must not wait a tick.
function destroyStreamForSessionDestroy(
  error: Error | undefined,
  rstCode: number,
  stream: Http2Stream,
  closedOnWire: boolean,
) {
  if (stream.destroyed) return;
  if (rstCode && !stream.rstCode) stream.rstCode = rstCode;
  // The session is destroyed from inside the handler of this stream's close. Its reader still gets what has arrived, and 'end'.
  if (error === undefined && closedOnWire && stream.readable && stream.readableFlowing !== null) {
    stream.push(null);
    stream.once("end", destroySelfOnEnd);
    return;
  }
  // Only surface the session error on streams that are listening for it (the
  // same guard emitStreamErrorNT applies): a still-open stream with no 'error'
  // listener would otherwise turn session.destroy(code) into an uncaught
  // exception (e.g. grpc-js forceShutdown destroying sessions with
  // NGHTTP2_CANCEL while unread UNIMPLEMENTED streams are still around).
  stream.destroy(error !== undefined && stream.listenerCount("error") > 0 ? error : undefined);
}
function cancelStreamForSessionDestroy(session: ClientHttp2Session, rstCode: number, stream: Http2Stream) {
  if (stream.destroyed || stream.closed) return;
  emitStreamErrorNT(session, stream, rstCode, false);
}
interface Http2Stream {
  /** A stream ignores a second argument that is no function. */
  destroy(error?: Error | null, callback?: $Node.ErrorCallback | number): this;
}
class Http2Stream extends (Duplex as $Node.DuplexConstructor) {
  // `undefined` while the request waits for the peer's limit of concurrent streams (`pending`).
  #id: number;
  [bunHTTP2Session]: ClientHttp2Session | ServerHttp2Session | null = null;
  [bunHTTP2StreamFinal]: (() => void) | null = null;
  [bunHTTP2StreamStatus]: number = 0;
  // Async-context frame captured at construction so native-driven callbacks
  // (response/data/end/…) on client streams observe the AsyncLocalStorage
  // context that request() ran in, matching Node's Http2Stream AsyncWrap.
  // Read only by withStreamFrame; user-initiated emit() is untouched. The raw
  // frame is snapshotted directly so session.request() does not flip on
  // async-context tracking when no AsyncLocalStorage is in use.
  [bunHTTP2AsyncContextFrame] = $getInternalField($asyncContext, 0);

  rstCode: number = 0;
  timeout: number | undefined = undefined;
  [kTimeout]: ReturnType<typeof setTimeout> | null = null;
  [bunHTTP2Headers]: any;
  [kRequestHeaders]: any;
  [kInfoHeaders]: any;
  #sentTrailers: any;
  [kSendingHeaders]: boolean = false;
  [kAborted]: boolean = false;
  [kHeadRequest]: boolean = false;
  [kPendingWrite]: (() => void) | undefined = undefined;
  declare [kPerfState]: StreamPerfState | undefined;
  constructor(
    streamId: number | undefined,
    session: ClientHttp2Session | ServerHttp2Session,
    headers: HeadersObject | null | undefined,
    writable = true,
  ) {
    super({
      decodeStrings: false,
      autoDestroy: false,
      writable,
    });
    this.#id = streamId!;
    this[bunHTTP2Session] = session;
    this[bunHTTP2Headers] = headers;
    trackHttp2StreamStart(this, session);
    // node ties the stream's receive window to JS-side consumption (readStart/readStop on the
    // native handle): while the readable is paused the peer is not granted more window, so it
    // backpressures instead of the session buffering the whole body.
    this.on("pause", streamOnPause);
    this.on("resume", streamOnResume);
  }

  get scheme() {
    const headers = this[kRequestHeaders] || this[bunHTTP2Headers];
    if (headers) return headers[":scheme"] || "https";
    return "https";
  }

  get id() {
    return this.#id;
  }

  get pending() {
    return !this.#id;
  }

  // A request queued behind the peer's SETTINGS_MAX_CONCURRENT_STREAMS limit is created without
  // an id; the id is assigned right before its HEADERS frame is actually submitted.
  [kSetStreamId](id: number) {
    this.#id = id;
  }

  // Mirrors node's Http2Stream[kInspect] (lib/internal/http2/core.js).
  [kInspect](depth, opts) {
    if (typeof depth === "number" && depth < 0) return this;

    const obj = {
      id: this.#id || "<pending>",
      closed: this.closed,
      destroyed: this.destroyed,
      state: this.state,
      readableState: this._readableState,
      writableState: this._writableState,
    };
    const inspected = require("node:util").inspect(obj, opts);
    return `Http2Stream ${inspected}`;
  }

  get bufferSize() {
    // node: kState.writeQueueSize + writableLength
    // (https://github.com/nodejs/node/blob/v26.3.0/lib/internal/http2/core.js Http2Stream#bufferSize).
    // There is no separate native write-queue counter here: bytes that have not reached the
    // native session yet (a pending stream, or chunks buffered behind an in-flight write) are all
    // accounted for by writableLength.
    return this.writableLength;
  }

  get sentHeaders() {
    return this[bunHTTP2Headers];
  }

  get sentInfoHeaders() {
    return this[kInfoHeaders] || [];
  }

  get sentTrailers() {
    return this.#sentTrailers;
  }
  get headRequest() {
    return !!this[kHeadRequest];
  }

  sendTrailers(headers?: HeadersObject | null) {
    const session = this[bunHTTP2Session];

    if (this.destroyed || this.closed) {
      throw $ERR_HTTP2_INVALID_STREAM();
    }

    if (this.#sentTrailers) {
      throw $ERR_HTTP2_TRAILERS_ALREADY_SENT();
    }
    assertSession(session);

    if ((this[bunHTTP2StreamStatus] & StreamState.WantTrailer) === 0) {
      throw $ERR_HTTP2_TRAILERS_NOT_READY();
    }
    if (this[kTimeout]) this[kTimeout].refresh();

    if (headers == undefined) {
      headers = {};
    } else if (!$isObject(headers) || $isArray(headers)) {
      throw $ERR_INVALID_ARG_TYPE("headers", "object", headers);
    } else {
      headers = { ...headers };
    }
    const sensitives = headers[sensitiveHeaders];
    if (sensitives !== undefined && !$isArray(sensitives)) {
      throw $ERR_INVALID_ARG_VALUE("headers[http2.neverIndex]", sensitives);
    }
    // Note: the sensitiveHeaders symbol stays on the object — the native header walk skips
    // symbol keys, and deleting it here would flip the object into dictionary mode,
    // pessimizing every later property access on it.
    const sensitiveNames = buildSensitiveNames(sensitives);
    assertNoConnectionHeaders(headers);
    // node keeps the never-index list visible on sentTrailers (symbol keys are not iterated by
    // the wire-encoding path, so re-attaching is safe).
    if (sensitives !== undefined) headers[sensitiveHeaders] = sensitives;
    // Mark before the native call so a re-entrant sendTrailers() from a header-value
    // coercion hits ERR_HTTP2_TRAILERS_ALREADY_SENT, but clear it if validation throws
    // (no frame is written then) so a corrected retry succeeds like node.
    this.#sentTrailers = headers;
    this[kSendingHeaders] = true;
    try {
      session[bunHTTP2Native]?.sendTrailers(this.#id, headers, sensitiveNames);
    } catch (error) {
      this.#sentTrailers = undefined;
      throw error;
    } finally {
      this[kSendingHeaders] = false;
    }
  }

  setTimeout(msecs: number, callback?: () => void) {
    return setIdleTimeout.$call(this, msecs, callback, this[bunHTTP2Session], streamTimerExpired);
  }

  get closed() {
    return (this[bunHTTP2StreamStatus] & StreamState.Closed) !== 0;
  }

  get destroyed() {
    return (
      this[bunHTTP2Session] === null ||
      (this._readableState !== undefined &&
        this._writableState !== undefined &&
        this._readableState.destroyed === true &&
        this._writableState.destroyed === true)
    );
  }

  set destroyed(value) {
    // Backwards-compat assignment (node's Duplex exposes the same setter); the http2 compat
    // socket proxy forwards `socket.destroyed = x` here.
    if (this._readableState !== undefined && this._writableState !== undefined) {
      this._readableState.destroyed = value;
      this._writableState.destroyed = value;
    }
  }

  get state() {
    const session = this[bunHTTP2Session];
    if (session && !this.destroyed && typeof this.#id === "number") {
      const native = session[bunHTTP2Native];
      if (!native) return {};
      // Like Node, where nghttp2 has dropped the id of a stream that only lives on for its unread data, and Http2Stream::RefreshState then reports an idle stream.
      const awaitsReader = (this[bunHTTP2StreamStatus] & StreamState.AwaitsReader) !== 0;
      return (
        (awaitsReader ? undefined : native.getStreamState(this.#id)) ?? {
          state: constants.NGHTTP2_STREAM_STATE_IDLE,
          weight: 0,
          sumDependencyWeight: 0,
          localClose: 0,
          remoteClose: 0,
          localWindowSize: 0,
        }
      );
    }
    // node reports an empty object while the stream is still pending (no id yet) and once the
    // stream has been destroyed.
    return {};
  }

  priority(_options?: unknown) {
    // RFC 9113 deprecated stream priority signalling; node's Http2Stream#priority() is a no-op
    // that emits DEP0194 once.
    if (!priorityDeprecationWarned) {
      priorityDeprecationWarned = true;
      process.emitWarning(
        "http2Stream.priority is longer supported after priority signalling was deprecated in RFC 9113",
        "DeprecationWarning",
        "DEP0194",
      );
    }
    if (this.destroyed || this.session === undefined) {
      throw $ERR_HTTP2_INVALID_STREAM();
    }
    return true;
  }

  get endAfterHeaders() {
    return (this[bunHTTP2StreamStatus] & StreamState.EndAfterHeaders) !== 0;
  }

  get aborted() {
    return this[kAborted] || false;
  }

  get session() {
    // The listeners that the session's teardown runs still get it, as in Node, though `session.destroyed` is already true.
    const session = this[bunHTTP2Session];
    if (session == null || session[bunHTTP2Socket] === null) return undefined;
    return session;
  }

  get pushAllowed() {
    // node: pushAllowed is only meaningful on server streams (session.type === 0) - it reflects
    // whether the connected client advertised SETTINGS_ENABLE_PUSH=1. A client stream can never
    // push, regardless of the server-settings default.
    const session = this[bunHTTP2Session];
    return (
      session != null &&
      session.type === 0 &&
      !session.closed &&
      !!session.remoteSettings?.enablePush &&
      !this.destroyed &&
      !this.closed
    );
  }
  close(code?: number, callback?: () => void) {
    if ((this[bunHTTP2StreamStatus] & StreamState.Closed) === 0) {
      const session = this[bunHTTP2Session];
      assertSession(session);
      if (code === undefined) code = 0;
      validateInteger(code, "code");
      if (code < 0 || code > kMaxInt) {
        // node validates with validateInteger(code, 'code', 0, kMaxInt) whose range string is
        // literally `>= ${min} && <= ${max}`:
        // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/validators.js#L102
        throw $ERR_OUT_OF_RANGE("code", `>= 0 && <= ${kMaxInt}`, code);
      }

      if (typeof callback !== "undefined") {
        validateFunction(callback, "callback");
        this.once("close", callback);
      }
      // An 'aborted' listener such as pipeline()'s can destroy the stream, and _destroy() resets it with this code.
      this.rstCode = code;
      // Before the readable ends, or that listener takes a body that was cut short for whole.
      const endWritable = abortIfWritableOpen(this);
      if (this.pending || code === NGHTTP2_NO_ERROR || code === NGHTTP2_CANCEL) {
        // For other rstCodes _destroy ends the readable so 'end' is suppressed.
        this.push(null);
      }
      if (endWritable) {
        // Set first: with nothing left to write, end() calls _final() before it returns.
        if (!this.pending) this[bunHTTP2StreamStatus] |= StreamState.RstPending;
        this.end();
      }
      this.rstCode = code;
      markStreamClosed(this);
      if (this.pending) {
        // Like node, only close() after end(body) still sends the request. Its reset waits for 'finish'.
        const resetsNow = endWritable || code !== NGHTTP2_NO_ERROR || this.writableLength === 0;
        if (resetsNow && (session as ClientHttp2Session)[kCancelQueuedRequest](this as unknown as ClientHttp2Stream))
          return;
        // No id yet (the HEADERS frame is still queued behind connect/concurrency limits): the
        // RST_STREAM has to be sent after the HEADERS frame, once the id is assigned.
        this.once("ready", sendRstOnReady.bind(this, session, code));
      } else if (this.writableFinished || code) {
        this[bunHTTP2StreamStatus] |= StreamState.RstPending;
        setImmediate(rstNextTick, session, this.#id, code);
      } else {
        this.once("finish", rstNextTick.bind(null, session, this.#id, code));
      }
      // node destroys the stream once both halves have finished; without this a stream closed
      // while idle never emits 'close'.
      if (this.writableFinished) {
        scheduleDestroyIfNotDestroyed(this);
      } else {
        this.once("finish", scheduleDestroyIfNotDestroyed.bind(null, this));
      }
    }
  }
  _destroy(err: Error | null, callback: $Node.ErrorCallback) {
    // Cleared first: everything below can reach user code ('aborted', end(),
    // push(null)) and a throwing listener would otherwise skip the clear and
    // leave a retained stream pinning the store.
    this[bunHTTP2AsyncContextFrame] = undefined;
    if (isNativeDebugEnabled) debugNativeStream(this, "tearing down stream");
    if (this[kQueuedRequest] !== undefined) this[bunHTTP2Session]?.[kRemoveQueuedRequest](this);
    this.push(null);
    // `destroyed` is already set, so end() skips _final and the peer gets RST_STREAM instead of END_STREAM.
    if (abortIfWritableOpen(this)) this.end();

    const session = this[bunHTTP2Session];
    assertSession(session);
    const id = this.#id;
    const native = session[bunHTTP2Native];
    // The table forgets a closed stream once it's released. A session without a parser has closed all of its streams.
    const closedOnWire = typeof id === "number" && (!native || native.releaseStream(id));

    let rstCode = this.rstCode;
    if (!rstCode) {
      // Like Node, a stream that already closed cleanly keeps its code.
      if (err != null && !closedOnWire) {
        if (err.code === "ABORT_ERR") {
          // Enables using AbortController to cancel requests with RST code 8.
          rstCode = NGHTTP2_CANCEL;
        } else {
          rstCode = NGHTTP2_INTERNAL_ERROR;
        }
      } else {
        rstCode = this.rstCode = 0;
      }
    }
    this.rstCode = rstCode;
    emitHttp2StreamPerf(this);
    // Like Node, a local destroy() closes the stream here, so its close channel sees `destroyed` and the final rstCode. A close on the wire has published already.
    markStreamClosed(this);
    // RST code 8 not emitted as an error as its used by clients to signify
    // abort and is already covered by aborted event, also allows more
    // seamless compatibility with http1. When the session is being torn down with an error
    // (closeSession in node passes the session error to every stream), surface that error
    // instead of a generic stream error so the same error reaches both client.on('error')
    // and req.on('error') regardless of which dispatch path reached _destroy first.
    if (err == null && rstCode !== NGHTTP2_NO_ERROR && rstCode !== NGHTTP2_CANCEL) {
      err = session?.[kSessionDestroyError] ?? $ERR_HTTP2_STREAM_ERROR(nameForErrorCode[rstCode] || rstCode);
    }
    // A server stream user code was never handed (e.g. the peer's header block failed to decode,
    // so the 'stream' event never fired) cannot have an 'error' listener; emitting would raise an
    // uncaught exception any peer can trigger. The session already reported the protocol error.
    if (
      err != null &&
      this instanceof ServerHttp2Stream &&
      (this[bunHTTP2StreamStatus] & StreamState.Delivered) === 0
    ) {
      err = null;
    }
    // The client didn't ask for a pushed stream, so its 'error' is never uncaught. It stays errored, or a body the peer cut short would emit 'end'.
    if (err != null && this[kPush] && this.listenerCount("error") === 0) this.on("error", ignoreError);

    session[kAwaitedUnreadStreams]?.delete(this);
    this[bunHTTP2Session] = null;
    // No 'ready' may follow, and every later callback of the writable side waits behind this one.
    if (this[kPendingWrite] !== undefined) process.nextTick(FunctionPrototypeBind.$call(runPendingWrite, this));
    // This notifies the session that this stream has been destroyed and
    // gives the session the opportunity to clean itself up. The session
    // will destroy if it has been closed and there are no other open or
    // pending streams. Delay with setImmediate so we don't do it on the
    // nghttp2 stack.
    if (typeof id === "number" && !closedOnWire) {
      setImmediate(rstNextTick, session, id, rstCode);
    }

    // Diagnostics channels: published after the stream is closed and destroyed, with the same error
    // instance the stream is destroyed with (node publishes from this same point in its _destroy).
    if (err != null) {
      if (this instanceof ClientHttp2Stream) {
        if (onClientStreamErrorChannel.hasSubscribers) onClientStreamErrorChannel.publish({ stream: this, error: err });
      } else if (onServerStreamErrorChannel.hasSubscribers) {
        onServerStreamErrorChannel.publish({ stream: this, error: err });
      }
    }
    callback(err);
  }

  _final(callback: $Node.ErrorCallback) {
    if (this.pending) {
      // Not submitted yet (queued behind the peer's concurrency limit): wait for the id.
      this.once("ready", this._final.bind(this, callback));
      return;
    }
    const status = this[bunHTTP2StreamStatus];

    if (onClientStreamBodySentChannel.hasSubscribers && this instanceof ClientHttp2Stream) {
      onClientStreamBodySentChannel.publish({ stream: this });
    }
    if ((status & StreamState.EndStreamSent) !== 0) {
      if ((status & (StreamState.WritableClosed | StreamState.Closed)) !== 0) {
        callback();
      } else {
        // The final DATA is still in flight; the drain-side streamEnd(5) dispatch
        // completes the writable through markWritableDone.
        this[bunHTTP2StreamFinal] = callback;
      }
      return;
    }
    // Like node, close() with nothing left to write still sends END_STREAM ahead of its RST_STREAM, unless trailers would carry it.
    if (
      (status & StreamState.RstPending) !== 0 &&
      ((status & StreamState.Closed) !== 0 || this[bunHTTP2WaitForTrailers])
    ) {
      this[bunHTTP2WaitForTrailers] = false;
      this[bunHTTP2StreamStatus] |= StreamState.WritableClosed;
      callback();
      return;
    }
    const session = this[bunHTTP2Session];
    if (session) {
      const native = session[bunHTTP2Native];
      if (native) {
        if (this instanceof ServerHttp2Stream && !this.headersSent && !native.isStreamClosed(this.#id)) {
          // An empty DATA frame ahead of the response HEADERS is a connection error for the peer. Like node, send nothing and emit 'finish'.
          this[bunHTTP2StreamStatus] |= StreamState.EndedBeforeHeaders | StreamState.WritableClosed;
          callback();
          return;
        }
        // When waitForTrailers is active, writing an empty DATA frame with
        // close=true emits a bare empty DATA frame (flags=0) to the wire
        // before the trailer/noTrailers path runs, which then emits ANOTHER
        // empty DATA (with END_STREAM). Two consecutive empty DATA frames
        // confuse strict peers (nghttp2 callback failure). Skip the empty
        // writeStream and drive the wantTrailers path directly — the
        // eventual `sendTrailers({})` → `noTrailers` call terminates the
        // stream with a single empty DATA END_STREAM frame, matching Node.
        if (this[bunHTTP2WaitForTrailers]) {
          this[bunHTTP2WaitForTrailers] = false;
          if ((this[bunHTTP2StreamStatus] & StreamState.WantTrailer) === 0) {
            this[bunHTTP2StreamStatus] |= StreamState.WantTrailer;
            // The native call below can settle the stream to CLOSED synchronously (the peer
            // already half-closed) and the streamEnd(7) handler runs markStreamClosed →
            // markWritableDone before control returns here: stash the callback there so the
            // writable finishes ('finish' before 'close') instead of being torn down mid-final.
            this[bunHTTP2StreamFinal] = callback;
            if (
              (this[bunHTTP2StreamStatus] & StreamState.Closed) !== 0 ||
              // Nobody is left to send trailers to.
              session[kTransportClosed] ||
              this.listenerCount("wantTrailers") === 0
            ) {
              // No 'wantTrailers' listener — or the stream was close()d while the last write
              // was still in flight, in which case node never asks for trailers (the compat
              // onStreamTrailersReady would throw ERR_HTTP2_INVALID_STREAM on a closed
              // stream): end the writable with the empty END_STREAM DATA frame directly.
              native.noTrailers(this.#id);
              // Mark trailers as "sent" so a later stream.sendTrailers()
              // call hits the ERR_HTTP2_TRAILERS_ALREADY_SENT guard instead
              // of invoking native noTrailers() a second time on an
              // already-half-closed stream. The emit("wantTrailers") path
              // below reaches the same result via sendTrailers({}) which
              // assigns #sentTrailers itself.
              this.#sentTrailers = {};
            } else {
              this.emit("wantTrailers");
            }
            // Hand the END_STREAM (or trailer) frame to the socket now: with deferred write
            // completion, _final can run on the program's last live turn and a frame left in
            // the cork for the auto-flusher would strand a generic-streams (duplexPair) peer
            // waiting for 'end'.
            native.flush();
            if (this[bunHTTP2StreamFinal] !== callback) {
              // markWritableDone already consumed and invoked the callback during the
              // synchronous streamEnd dispatch above.
              return;
            }
            this[bunHTTP2StreamFinal] = null;
          }
          callback();
          return;
        }
        const settled = native.writeStream(this.#id, "", "ascii", true, callback);
        // Same as above: don't leave the END_STREAM frame in the cork on what may be the
        // program's last live turn.
        native.flush();
        if (settled === 5) {
          // HALF_CLOSED_LOCAL settled synchronously; the dispatch was suppressed.
          markWritableDone(this);
        }
        return;
      }
    }
    if ((status & StreamState.WritableClosed) !== 0 || (status & StreamState.Closed) !== 0) {
      callback();
    } else {
      this[bunHTTP2StreamFinal] = callback;
    }
  }

  _read(_size: number) {
    // Node's Http2Stream._read (lib/internal/http2/core.js): every read re-opens the
    // stream's receive window (readStart). A pull-mode read() after pause() never
    // emits 'resume', so this is the only path that reopens the window for it. This
    // is only correct together with pushToStream's readStop-on-full-buffer above:
    // Node's Readable calls _read even while paused (maybeReadMore), so an unbounded
    // reopen here would otherwise defeat pause() entirely.
    if (this.destroyed) {
      this.push(null);
      return;
    }
    if (!this.pending) {
      streamOnResume.$call(this);
    } else {
      this.once("ready", streamOnResume);
    }
  }

  write(chunk, encoding?, callback?) {
    // respond() (HEAD, 204, 304) and the peer's reset end the writable side themselves. A write() after that is dropped, unless the stream has an 'error' listener.
    const status = this[bunHTTP2StreamStatus];
    if ((status & StreamState.EndedForUser) !== 0 && this.listenerCount("error") === 0) {
      if (typeof encoding === "function") callback = encoding;
      if (typeof callback === "function") process.nextTick(callback, $ERR_STREAM_WRITE_AFTER_END());
      return false;
    }
    return super.write(chunk, encoding, callback);
  }

  end(chunk?, encoding?, callback?: () => void) {
    const status = this[bunHTTP2StreamStatus];
    if (typeof callback === "undefined") {
      if (typeof chunk === "function") {
        callback = chunk;
        chunk = undefined;
      } else if (typeof encoding === "function") {
        callback = encoding;
        encoding = undefined;
      }
    }

    if ((status & StreamState.EndedCalled) !== 0) {
      // The writable is already ending, so this only queues the callback and never reaches _final.
      return super.end(undefined, undefined as unknown as BufferEncoding, callback);
    }
    this[bunHTTP2StreamStatus] = status | StreamState.EndedCalled;
    // Don't create an empty buffer for end() without data - let the Duplex stream
    // handle it naturally (just calls _final without _write for empty data).
    // Creating an empty buffer here causes an extra empty DATA frame to be sent.
    const hasChunk = chunk !== undefined && chunk !== null && chunk.length > 0;
    if (hasChunk) this[kEndingWithChunk] = true;
    else if (chunk == null) endWithLastWrite(this);
    try {
      return super.end(chunk, encoding, callback);
    } catch (err) {
      // A chunk that write() refuses leaves the writable open.
      if (!this._writableState.ending) this[bunHTTP2StreamStatus] &= ~StreamState.EndedCalled;
      throw err;
    } finally {
      // Only the synchronous window is bridged: a chunk buffered behind an in-flight
      // write dispatches later, when `ending` is already set.
      if (hasChunk) this[kEndingWithChunk] = false;
    }
  }

  _writev(data, callback: $Node.ErrorCallback) {
    if (this.pending) {
      if (this.destroyed) return callback($ERR_STREAM_DESTROYED("write"));
      // Not submitted yet (queued behind the peer's concurrency limit): wait for the id.
      this[kPendingWrite] = this._writev.bind(this, data, callback);
      this.once("ready", runPendingWrite);
      return;
    }
    const writevPerf = this[kPerfState];
    if (writevPerf !== undefined) {
      if (writevPerf.firstByteSent === 0) writevPerf.firstByteSent = performance.now() - writevPerf.start;
      for (let i = 0; i < data.length; i++) {
        const { chunk, encoding } = data[i];
        writevPerf.bytesWritten += typeof chunk === "string" ? Buffer.byteLength(chunk, encoding) : chunk.length;
      }
    }
    const session = this[bunHTTP2Session];
    if (session) {
      const native = session[bunHTTP2Native];
      if (native) {
        if (session[kTransportClosed]) {
          // Sent, see writeToClosedTransport. No frames are built for it.
          session[kDeferWriteCallback](callback);
          return;
        }
        let batchLength = 0;
        for (let i = 0; i < data.length; i++) {
          batchLength += data[i].chunk.length;
        }
        const allBuffers = data.allBuffers;
        let chunks;
        if (allBuffers) {
          // Same in-place unwrap node's writevGeneric does: the published `data` ends up as a plain
          // array of Buffers when every chunk is a Buffer.
          chunks = data;
          for (let i = 0; i < data.length; i++) {
            data[i] = data[i].chunk;
          }
        } else {
          // Mixed chunks: keep the published `data` as the original { chunk, encoding } entries.
          chunks = new Array(data.length);
          for (let i = 0; i < data.length; i++) {
            const { chunk, encoding } = data[i];
            if (typeof chunk === "string") {
              chunks[i] = Buffer.from(chunk, encoding);
            } else {
              chunks[i] = chunk;
            }
          }
        }
        const chunk = Buffer.concat(chunks || []);
        if (session[kTimeout]) session[kTimeout].refresh();
        if (this[kTimeout]) this[kTimeout].refresh();
        const endStream = isFinalWrite(this, batchLength);
        const status = native.writeStream(this.#id, chunk, undefined, endStream, callback, true);
        // The stream is closed, and native has called the callback.
        if (status === false) return;
        if (status & kWriteFlushedWithoutCallback) session[kDeferWriteCallback](callback);
        if (endStream) {
          this[bunHTTP2StreamStatus] |= StreamState.EndStreamSent;
          // HALF_CLOSED_LOCAL settled synchronously; the dispatch was suppressed.
          if ((status & ~kWriteFlushedWithoutCallback) === 5) markWritableDone(this);
        }
        if (onClientStreamBodyChunkSentChannel.hasSubscribers && this instanceof ClientHttp2Stream) {
          onClientStreamBodyChunkSentChannel.publish({ stream: this, writev: true, data, encoding: "" });
        }
        return;
      }
    }
    if (typeof callback == "function") {
      callback();
    }
  }
  _write(chunk, encoding, callback: $Node.ErrorCallback) {
    if (this.pending) {
      if (this.destroyed) return callback($ERR_STREAM_DESTROYED("write"));
      // Not submitted yet (queued behind the peer's concurrency limit): wait for the id.
      this[kPendingWrite] = this._write.bind(this, chunk, encoding, callback);
      this.once("ready", runPendingWrite);
      return;
    }
    const writePerf = this[kPerfState];
    if (writePerf !== undefined) {
      if (writePerf.firstByteSent === 0) writePerf.firstByteSent = performance.now() - writePerf.start;
      writePerf.bytesWritten += typeof chunk === "string" ? Buffer.byteLength(chunk, encoding) : chunk.length;
    }
    const session = this[bunHTTP2Session];
    if (session) {
      const native = session[bunHTTP2Native];
      if (native) {
        if (session[kTransportClosed]) {
          // Sent, see writeToClosedTransport. No frames are built for it.
          session[kDeferWriteCallback](callback);
          return;
        }
        let wireChunk = chunk;
        let wireEncoding = encoding;
        if (typeof chunk === "string" && (encoding === "utf-16le" || encoding === "utf16le" || encoding === "ucs-2")) {
          // The native write path does not know the utf-16 aliases; encode here. Diagnostics
          // subscribers still see the user-provided string and encoding.
          wireChunk = Buffer.from(chunk, encoding);
          wireEncoding = undefined;
        }
        if (session[kTimeout]) session[kTimeout].refresh();
        if (this[kTimeout]) this[kTimeout].refresh();
        const endStream = isFinalWrite(this, chunk.length);
        const status = native.writeStream(this.#id, wireChunk, wireEncoding, endStream, callback, true);
        // The stream is closed, and native has called the callback.
        if (status === false) return;
        if (status & kWriteFlushedWithoutCallback) session[kDeferWriteCallback](callback);
        if (endStream) {
          this[bunHTTP2StreamStatus] |= StreamState.EndStreamSent;
          // HALF_CLOSED_LOCAL settled synchronously; the dispatch was suppressed.
          if ((status & ~kWriteFlushedWithoutCallback) === 5) markWritableDone(this);
        }
        if (onClientStreamBodyChunkSentChannel.hasSubscribers && this instanceof ClientHttp2Stream) {
          onClientStreamBodyChunkSentChannel.publish({ stream: this, writev: false, data: chunk, encoding });
        }
        return;
      }
    }
    if (typeof callback == "function") {
      callback();
    }
  }
}

// Not a member of the class body: the compiler does not know this name there, and gives up on the fields of every stream.
const captureRejectionSymbol: typeof EventEmitter.captureRejectionSymbol = EventEmitter.captureRejectionSymbol;
const rejectionMember = {
  [captureRejectionSymbol](this: Http2Stream, err: Error, event: string | symbol, ...args: unknown[]) {
    switch (event) {
      case "stream": {
        const stream = args[0] as Http2Stream;
        stream.destroy(err);
        break;
      }
      default:
        this.destroy(err);
    }
  },
};
$Object.$defineProperty(Http2Stream.prototype, captureRejectionSymbol, {
  __proto__: null,
  value: rejectionMember[captureRejectionSymbol],
  writable: true,
  enumerable: false,
  configurable: true,
});

class ClientHttp2Stream extends Http2Stream {
  declare authority: string | undefined;
  headersSent = true;
  [kQueuedRequest]:
    | {
        headers: HeadersObject;
        wireHeaders: HeadersObject | any[];
        sensitiveNames: Record<string, boolean>;
        options: any;
      }
    | undefined = undefined;
}

// Wrap a native→JS #Handlers callback so its body runs inside the target
// stream's captured async-context frame — the JS-side equivalent of Node's
// AsyncWrap MakeCallback re-entering the resource scope. Applied only at the
// native seam, not to public emit(), so user-driven emit()/destroy() observe
// the caller's ALS context (matching Node).
function withStreamFrame<A = undefined, B = undefined, C = undefined>(
  handler: (self: ClientHttp2Session, stream: ClientHttp2Stream, a: A, b: B, c: C) => void,
) {
  return function (self: ClientHttp2Session, stream: ClientHttp2Stream, a: A, b: B, c: C) {
    if (typeof stream !== "object" || stream === null) return handler(self, stream, a, b, c);
    // A session mid-destroy() fans onStreamError out via emitErrorToAllStreams
    // under the destroy() caller's captured frame (Node's teardown context),
    // scoped to that session so a coincident dispatch elsewhere is unaffected.
    const teardownFrame = self != null ? self[bunHTTP2SessionTeardownFrame] : kNoSessionTeardown;
    const frame = teardownFrame !== kNoSessionTeardown ? teardownFrame : stream[bunHTTP2AsyncContextFrame];
    return runInFrame(frame, handler, undefined, self, stream, a, b, c);
  };
}
// Only for a descriptor that the stream opened itself, which is a number.
function tryClose(fd: number | InstanceType<typeof FileHandle>) {
  try {
    fs.close(fd as number);
  } catch {}
}

// Shared by respondWithFile (the stream owns the descriptor it opened: every terminal path closes
// it exactly once) and respondWithFD (the caller owns the descriptor: nothing here may close it,
// matching node's doSendFD).
function doSendFileFD(
  this: ServerHttp2Stream,
  options: FileResponseOptions,
  // Whatever `respondWithFD()` was given: the number, or a FileHandle.
  fd: number | InstanceType<typeof FileHandle>,
  headers: HeadersObject,
  err: Error | null,
  stat: $Node.Stats,
) {
  const onError = options.onError;
  const ownsFd = this[kOwnsFd] === true;
  // Built before statCheck can write to `options`. Like node, a file response ignores endStream.
  const respondOptions = {
    waitForTrailers: options.waitForTrailers,
    sendDate: options.sendDate,
    paddingStrategy: options.paddingStrategy,
  };
  if (err) {
    if (ownsFd && err.code !== "EBADF") {
      tryClose(fd);
    }

    if (onError) onError(err);
    else {
      if (!this.destroyed && !this.closed) this.respond(headers, respondOptions);
      this.destroy(streamErrorFromCode(NGHTTP2_INTERNAL_ERROR));
    }
    return;
  }

  if (!stat.isFile()) {
    const isDirectory = stat.isDirectory();
    if (
      options.offset !== undefined ||
      options.offset! > 0 ||
      options.length !== undefined ||
      options.length! >= 0 ||
      isDirectory
    ) {
      const err = isDirectory ? $ERR_HTTP2_SEND_FILE() : $ERR_HTTP2_SEND_FILE_NOSEEK();
      if (ownsFd) tryClose(fd);
      if (onError) onError(err);
      else {
        // Like node, respondWithFile() fails before any headers go out.
        if (!ownsFd && !this.destroyed && !this.closed) this.respond(headers, respondOptions);
        this.destroy(err);
      }
      return;
    }

    options.offset = 0;
    options.length = -1;
  }

  if (this.destroyed || this.closed) {
    if (ownsFd) tryClose(fd);
    this.destroy($ERR_HTTP2_INVALID_STREAM());
    return;
  }

  const statOptions: { offset: number; length: number | undefined } = {
    offset: options.offset !== undefined ? options.offset : 0,
    length: options.length !== undefined ? options.length : -1,
  };
  if (statOptions.offset <= 0) {
    statOptions.offset = 0;
  }
  if (statOptions.length! < 0) {
    if (stat.isFile()) {
      statOptions.length = stat.size;
    } else {
      statOptions.length = undefined;
    }
  }
  // options.statCheck is a user-provided function that can be used to
  // verify stat values, override or set headers, or even cancel the
  // response operation. If statCheck explicitly returns false, the
  // response is canceled. The user code may also send a separate type
  // of response so check again for the HEADERS_SENT flag
  if (
    (typeof options.statCheck === "function" && options.statCheck.$call(this, stat, headers, options) === false) ||
    this.headersSent
  ) {
    if (this[kOwnsFd] === true) tryClose(fd);
    return;
  }

  if (stat.isFile()) {
    statOptions.length =
      statOptions.length! < 0
        ? stat.size - +statOptions.offset
        : Math.min(stat.size - +statOptions.offset, statOptions.length!);
    // Validate here because nothing can catch a throw from fs.createReadStream inside this fstat callback.
    let rangeError;
    if (!Number.isInteger(statOptions.offset) || statOptions.offset > stat.size) {
      rangeError = $ERR_OUT_OF_RANGE("options.offset", `>= 0 && <= ${stat.size}`, statOptions.offset);
    } else if (!Number.isInteger(statOptions.length)) {
      rangeError = $ERR_OUT_OF_RANGE("options.length", "an integer", statOptions.length);
    }
    if (rangeError) {
      if (ownsFd) tryClose(fd);
      this.destroy(rangeError);
      return;
    }
    // remove content-length header
    for (let i in headers) {
      if (i?.toLowerCase() === HTTP2_HEADER_CONTENT_LENGTH) {
        delete headers[i];
      }
    }
    headers[HTTP2_HEADER_CONTENT_LENGTH] = statOptions.length;
  }
  try {
    this.respond(headers, respondOptions);
  } catch (err) {
    // respond() rejected the headers (e.g. a request pseudo-header in the response): the fd opened
    // for the file never reaches a read stream, so close it here before the stream is destroyed.
    if (this[kOwnsFd] === true) tryClose(fd);
    if (typeof onError === "function") {
      onError(err as Error);
    } else {
      this.destroy(err as Error);
    }
    return;
  }

  if (this.destroyed) {
    if (ownsFd) tryClose(fd);
    return;
  }

  // The file is piped to the native stream directly below; its completion runs the regular
  // _final (END_STREAM / wantTrailers) logic returned here.
  const finishNativeStream = closeWritableForFileResponse(this);

  if (statOptions.length === 0) {
    // The file is empty or the offset is at the end.
    if (ownsFd) tryClose(fd);
    finishNativeStream(() => {});
    return;
  }

  const stream = this;
  const fileStream: $Node.Readable = fs.createReadStream(null, {
    fd: fd,
    // An fd opened by respondWithFile is closed by its read stream once the transfer ends or
    // fails; an fd handed to respondWithFD stays the caller's to close (node semantics).
    autoClose: this[kOwnsFd] === true,
    // Read a regular file by position. The caller can reuse a respondWithFD() descriptor, whose own position is at EOF by then.
    start: stat.isFile() ? statOptions.offset : undefined,
    end: typeof statOptions.length === "number" ? statOptions.length + (statOptions.offset || 0) - 1 : undefined,
    emitClose: false,
  });
  const sink = new Stream.Writable({
    write(chunk, _encoding, cb) {
      const native = stream[bunHTTP2Session]?.[bunHTTP2Native];
      if (!native || stream.destroyed || stream.closed) {
        cb();
        return;
      }
      if (stream[kTimeout]) stream[kTimeout].refresh();
      const status = native.writeStream(stream.id, chunk as Uint8Array, undefined, false, cb, true) as number;
      if (status & kWriteFlushedWithoutCallback) process.nextTick(cb);
    },
    final(cb) {
      if (stream.destroyed || stream.closed) {
        cb();
        return;
      }
      finishNativeStream(cb);
    },
  });
  // A read error mid-transfer tears the stream down like node's onPipedFileHandleRead; if the
  // stream itself goes away (peer reset, session destroy), stop reading the file. Like node's
  // onFileUnpipe, only an fd the stream opened itself (respondWithFile) is closed here; an fd
  // handed to respondWithFD stays the caller's to close.
  fileStream.on("error", onFileStreamError.bind(this));
  this.once("close", () => {
    fileStream.unpipe(sink);
    if (ownsFd) fileStream.destroy();
    else fileStream.pause();
  });
  fileStream.pipe(sink);
}
function onFileStreamError(this: Http2Stream) {
  if (!this.destroyed && !this.closed) this.close(NGHTTP2_INTERNAL_ERROR);
}
const kFileResponseFinal = Symbol("fileResponseFinal");
// node processRespondWithFD: a file response closes the user-facing writable side
// (`self._final = null; self.end()`), so a stream.end() issued by the user afterwards cannot cut
// the transfer short. Returns the original _final, which the file sink runs once the whole file
// has been handed to the native stream. Idempotent: respondWithFD() (no statCheck) neutralizes
// synchronously, like node, while doSendFileFD — shared with respondWithFile — runs after fstat.
function closeWritableForFileResponse(stream: Http2Stream) {
  let final: ((callback: $Node.ErrorCallback) => void) | undefined = stream[kFileResponseFinal];
  if (final === undefined) {
    final = stream._final.bind(stream);
    stream[kFileResponseFinal] = final;
    (stream as { _final: unknown })._final = null;
    stream.end();
  }
  return final;
}
function afterOpen(
  this: ServerHttp2Stream,
  options: FileResponseOptions,
  headers: HeadersObject,
  err: Error | null,
  fd: number,
) {
  const onError = options.onError;
  if (err) {
    tryClose(fd);
    if (onError) onError(err);
    else this.destroy(err);
    return;
  }
  if (this.destroyed || this.closed) {
    tryClose(fd);
    return;
  }

  fs.fstat(fd, doSendFileFD.bind(this, options, fd, headers));
}

// Like node's kMaybeDestroy, RST_STREAM(NO_ERROR) closes an answered stream whose request was never read.
function maybeCloseUnreadServerStream(stream: ServerHttp2Stream) {
  // An ended request closes through streamEnd(7).
  if (stream._readableState.ended || stream.destroyed || stream.closed) return;
  if (!stream.writableFinished || !stream.headersSent) return;
  // A reset drops queued frames, so the response's END_STREAM or trailers have to leave first.
  if ((stream[bunHTTP2StreamStatus] & StreamState.WritableClosed) === 0) return;
  // A file response ends the writable while native still writes the file. Node doesn't auto-close it either.
  if (stream[kFileResponseFinal] !== undefined) return;
  if (!stream.readableDidRead && stream.readableFlowing === null) {
    setImmediate(closeUnreadServerStream, stream);
  }
}
function serverStreamOnFinish(this: ServerHttp2Stream) {
  maybeCloseUnreadServerStream(this);
}
function closeUnreadServerStream(stream: ServerHttp2Stream) {
  if (stream.destroyed || stream.closed) return;
  // Checked again: 'finish' can come before a handler attaches its reader behind an await.
  if (!stream.readableDidRead && stream.readableFlowing === null) stream.close();
}
class ServerHttp2Stream extends Http2Stream {
  headersSent = false;
  // The compatibility API's view of this stream.
  declare [kRequest]: Http2ServerRequest | undefined;
  declare [kResponse]: Http2ServerResponse | undefined;
  declare [kProxySocket]: object | null | undefined;
  constructor(streamId: number, session: ServerHttp2Session, headers: HeadersObject | null | undefined) {
    super(streamId, session, headers);
  }
  // Node registers its 'finish' -> kMaybeDestroy hook inside shutdownWritable (its
  // _final): a file response (respondWithFile/FD) nulls out _final and ends the
  // user-facing writable while the file is still being written natively, so it must
  // never install the hook - the early 'finish' would RST and truncate the transfer.
  _final(callback: $Node.ErrorCallback) {
    if (!this._readableState.ended) this.once("finish", serverStreamOnFinish);
    super._final(callback);
  }
  // Node sends the implicit response headers (:status 200) when the stream is written to before
  // respond() was called; without this the DATA frames would go out with no preceding HEADERS.
  _write(chunk, encoding, callback: $Node.ErrorCallback) {
    // `this.session === undefined` covers the window where the session was destroyed
    // synchronously but the stream-level flags only flip on nextTick - respond() would throw.
    if (!this.headersSent && !this.destroyed && !this.closed && this.session !== undefined) {
      this.respond();
    }
    super._write(chunk, encoding, callback);
  }
  _writev(data, callback: $Node.ErrorCallback) {
    if (!this.headersSent && !this.destroyed && !this.closed && this.session !== undefined) {
      this.respond();
    }
    super._writev(data, callback);
  }
  pushStream(
    headers: HeadersObject,
    options?: { exclusive?: boolean; parent?: number; endStream?: boolean } | PushStreamCallback,
    callback?: PushStreamCallback,
  ) {
    if (typeof options === "function") {
      callback = options;
      options = undefined;
    }
    {
      const session = this[bunHTTP2Session];
      if (session == null || session.destroyed || session.closed) {
        throw $ERR_HTTP2_PUSH_DISABLED();
      }
    }
    if (typeof callback !== "function") {
      throw $ERR_INVALID_ARG_TYPE("callback", "function", callback);
    }
    // RFC 9113 §8.4: a pushed (even-id) stream cannot itself initiate a push.
    if ((this.id & 1) === 0) {
      const err = new Error("A push stream cannot initiate another push stream.");
      err.code = "ERR_HTTP2_NESTED_PUSH";
      throw err;
    }
    if (!this.pushAllowed) {
      throw $ERR_HTTP2_PUSH_DISABLED();
    }
    const session = this[bunHTTP2Session];
    const parser = session?.[bunHTTP2Native];
    if (!parser) {
      throw $ERR_HTTP2_INVALID_STREAM();
    }
    if (this[kTimeout]) this[kTimeout].refresh();
    headers = { ...headers };
    assertNoConnectionHeaders(headers);
    const sensitives = headers[sensitiveHeaders];
    // Note: the sensitiveHeaders symbol stays on the object — the native header walk skips
    // symbol keys, and deleting it here would flip the object into dictionary mode,
    // pessimizing every later property access on it.
    if (sensitives !== undefined && !$isArray(sensitives)) {
      throw $ERR_INVALID_ARG_VALUE("headers[http2.neverIndex]", sensitives);
    }
    const sensitiveNames = buildSensitiveNames(sensitives);
    // A PUSH_PROMISE carries a request; default the method/path/scheme/authority like node does.
    const parentRequestHeaders = this[kRequestHeaders];
    if (headers[HTTP2_HEADER_METHOD] === undefined) headers[HTTP2_HEADER_METHOD] = "GET";
    if (headers[HTTP2_HEADER_PATH] === undefined) headers[HTTP2_HEADER_PATH] = "/";
    if (headers[HTTP2_HEADER_SCHEME] === undefined) {
      headers[HTTP2_HEADER_SCHEME] = parentRequestHeaders?.[HTTP2_HEADER_SCHEME] || this.scheme;
    }
    if (getAuthority(headers) === undefined && parentRequestHeaders) {
      headers[HTTP2_HEADER_AUTHORITY] = getAuthority(parentRequestHeaders);
    }
    // Like node, a repeated single-value field throws. The callback gets every other error. Neither reserves a stream id.
    let wireHeaders;
    try {
      parser.validateRequest(headers);
      wireHeaders = stringifyFields(headers);
    } catch (err: any) {
      if (err?.code === "ERR_HTTP2_HEADER_SINGLE_VALUE") throw err;
      process.nextTick(callback, err);
      return;
    }
    const pushId = reserveStreamId(parser);
    if (pushId < 0) {
      process.nextTick(callback, $ERR_HTTP2_OUT_OF_STREAMS());
      return;
    }
    // getNextStream() created the pushed ServerHttp2Stream via the streamStart handler.
    const pushedStream = parser.getStreamContext(pushId) as ServerHttp2Stream | undefined;
    if (pushedStream && pushedStream[bunHTTP2Headers] == null) {
      pushedStream[bunHTTP2Headers] = headers;
      pushedStream[kRequestHeaders] = headers;
    }
    if (pushedStream) endInboundHalf(pushedStream);
    let pushResult;
    try {
      // getNextStream() can run another session's transport.
      if (session.closed || session.remoteSettings?.enablePush === false) throw $ERR_HTTP2_PUSH_DISABLED();
      pushResult = parser.pushPromise(this.id, pushId, wireHeaders, sensitiveNames);
    } catch (err) {
      // pushPromise() throws synchronously on an invalid header block. The pushed stream was
      // already created by getNextStream's streamStart; tear it down without an error so the
      // callback is the only error channel, matching node.
      if (pushedStream && !pushedStream.destroyed) {
        // The PUSH_PROMISE never reached the wire; sending RST_STREAM for the reserved id would
        // be a protocol violation (the peer sees an idle stream). The skipped reset dispatch is
        // also what releases the session's bookkeeping - do that explicitly.
        (session as ServerHttp2Session)[kReleaseUnannouncedStream](pushId);
        pushedStream.destroy();
      }
      process.nextTick(callback, err);
      return;
    }
    if (pushedStream?.destroyed) {
      // From the transport's write(). Its 'close' comes before the callback could listen for it.
      process.nextTick(callback, $ERR_HTTP2_INVALID_STREAM());
      return;
    }
    if (pushResult === -1) {
      // Block not encodable: session failing with COMPRESSION_ERROR. Node still delivers the
      // reserved stream to the callback and lets session teardown error it (so it is Delivered:
      // the session error must reach its 'error' listener). PUSH_PROMISE never reached the wire,
      // so teardown must not RST the reserved id.
      if (pushedStream) {
        pushedStream[bunHTTP2StreamStatus] |= StreamState.Delivered;
      }
    } else if (pushedStream) {
      // node: a HEAD push (or options.endStream) carries no response body, so the pushed stream's
      // writable side is already ended when the callback runs; respond() then forces endStream so
      // END_STREAM rides on the response HEADERS frame.
      // The callback is how user code receives the pushed stream; from here on it may have an
      // 'error' listener.
      pushedStream[bunHTTP2StreamStatus] |= StreamState.Delivered;
      if (headers[HTTP2_HEADER_METHOD] === HTTP2_METHOD_HEAD) {
        pushedStream[kHeadRequest] = true;
        pushedStream.end();
      } else if (options?.endStream) {
        pushedStream.end();
      }
    }
    process.nextTick(deliverPushedStreamNT, callback, pushedStream, headers);
    if (onServerStreamCreatedChannel.hasSubscribers) {
      onServerStreamCreatedChannel.publish({ stream: pushedStream, headers });
    }
  }

  respondWithFile(path: string | Buffer | URL, headers?: HeadersObject | null, options?: FileResponseOptions) {
    if (this.destroyed || this.closed) {
      throw $ERR_HTTP2_INVALID_STREAM();
    }
    if (this.headersSent) throw $ERR_HTTP2_HEADERS_SENT();

    if ($isArray(headers)) {
      // node rejects the raw-array form here (only respond() accepts it) - same
      // ERR_INVALID_ARG_TYPE shape as node v26.3.0, contradictory wording included.
      throw $ERR_INVALID_ARG_TYPE("headers", ["Array", "Object"], headers);
    }
    if (headers == undefined) {
      headers = {};
    } else if (!$isObject(headers)) {
      throw $ERR_INVALID_ARG_TYPE("headers", "object", headers);
    } else {
      headers = { ...headers };
    }

    if (headers[HTTP2_HEADER_STATUS] === undefined) {
      headers[HTTP2_HEADER_STATUS] = 200;
    }
    const statusCode = (headers[HTTP2_HEADER_STATUS] |= 0);
    if (statusCode < 200 || statusCode > 599) {
      throw $ERR_HTTP2_STATUS_INVALID(statusCode);
    }
    options = { ...options };

    // Payload/DATA frames are not permitted in these cases
    if (
      statusCode === HTTP_STATUS_NO_CONTENT ||
      statusCode === HTTP_STATUS_RESET_CONTENT ||
      statusCode === HTTP_STATUS_NOT_MODIFIED ||
      this.headRequest
    ) {
      throw $ERR_HTTP2_PAYLOAD_FORBIDDEN(statusCode);
    }

    if (options.offset !== undefined && typeof options.offset !== "number") {
      throw $ERR_INVALID_ARG_VALUE("options.offset", options.offset);
    }
    if (options.length !== undefined && typeof options.length !== "number") {
      throw $ERR_INVALID_ARG_VALUE("options.length", options.length);
    }
    if (options.statCheck !== undefined && typeof options.statCheck !== "function") {
      throw $ERR_INVALID_ARG_VALUE("options.statCheck", options.statCheck);
    }
    this[kOwnsFd] = true;
    fs.open(path, "r", afterOpen.bind(this, options || {}, headers));
  }
  // `fd`: a number or a FileHandle.
  respondWithFD(fd, headers?: HeadersObject | null, options?: FileResponseOptions) {
    if (typeof fd !== "number") {
      // node accepts a FileHandle too; unwrap its descriptor.
      if (fd !== null && typeof fd === "object" && typeof fd.fd === "number") {
        fd = fd.fd;
      } else {
        const err = new TypeError(
          `The "fd" argument must be of type number or an instance of FileHandle.` +
            ` Received ${receivedValueLabel(fd)}`,
        );
        err.code = "ERR_INVALID_ARG_TYPE";
        throw err;
      }
    }
    if (this.destroyed || this.closed) {
      throw $ERR_HTTP2_INVALID_STREAM();
    }
    if (this.headersSent) throw $ERR_HTTP2_HEADERS_SENT();

    if ($isArray(headers)) {
      // node rejects the raw-array form here (only respond() accepts it) - same
      // ERR_INVALID_ARG_TYPE shape as node v26.3.0, contradictory wording included.
      throw $ERR_INVALID_ARG_TYPE("headers", ["Array", "Object"], headers);
    }
    if (headers == undefined) {
      headers = {};
    } else if (!$isObject(headers)) {
      throw $ERR_INVALID_ARG_TYPE("headers", "object", headers);
    } else {
      headers = { ...headers };
    }

    if (headers[HTTP2_HEADER_STATUS] === undefined) {
      headers[HTTP2_HEADER_STATUS] = 200;
    }
    const statusCode = (headers[HTTP2_HEADER_STATUS] |= 0);
    if (statusCode < 200 || statusCode > 599) {
      throw $ERR_HTTP2_STATUS_INVALID(statusCode);
    }

    // Payload/DATA frames are not permitted in these cases
    if (
      statusCode === HTTP_STATUS_NO_CONTENT ||
      statusCode === HTTP_STATUS_RESET_CONTENT ||
      statusCode === HTTP_STATUS_NOT_MODIFIED ||
      this.headRequest
    ) {
      throw $ERR_HTTP2_PAYLOAD_FORBIDDEN(statusCode);
    }
    options = { ...options };
    if (options.offset !== undefined && typeof options.offset !== "number") {
      throw $ERR_INVALID_ARG_VALUE("options.offset", options.offset);
    }
    if (options.length !== undefined && typeof options.length !== "number") {
      throw $ERR_INVALID_ARG_VALUE("options.length", options.length);
    }
    if (options.statCheck !== undefined && typeof options.statCheck !== "function") {
      throw $ERR_INVALID_ARG_VALUE("options.statCheck", options.statCheck);
    }
    // The caller owns this fd; clear any stale flag left by a prior respondWithFile()
    // on the same stream so doSendFileFD will not close it (node semantics).
    this[kOwnsFd] = false;
    if (options.statCheck === undefined) {
      // node's processRespondWithFD runs synchronously when no statCheck is given: the
      // user-facing writable side is already closed by the time respondWithFD() returns, so a
      // stream.end() right after it is a no-op instead of ending the stream before the file.
      closeWritableForFileResponse(this);
    }
    if (fd instanceof FileHandle) {
      fs.fstat(fd.fd, doSendFileFD.bind(this, options, fd, headers));
    } else {
      fs.fstat(fd, doSendFileFD.bind(this, options, fd, headers));
    }
  }
  additionalHeaders(headers?: HeadersObject | null) {
    if (this.destroyed || this.closed || this.session === undefined) {
      throw $ERR_HTTP2_INVALID_STREAM();
    }

    if (this.sentTrailers) {
      throw $ERR_HTTP2_TRAILERS_ALREADY_SENT();
    }
    if (this.headersSent) {
      throw $ERR_HTTP2_HEADERS_AFTER_RESPOND();
    }
    if (this[kTimeout]) this[kTimeout].refresh();

    if (headers == undefined) {
      headers = {};
    } else if (!$isObject(headers) || $isArray(headers)) {
      throw $ERR_INVALID_ARG_TYPE("headers", "object", headers);
    } else {
      headers = { ...headers };
    }

    for (const name in headers) {
      if (name.startsWith(":") && name !== HTTP2_HEADER_STATUS) {
        throw $ERR_HTTP2_INVALID_PSEUDOHEADER(name);
      }
    }

    const sensitives = headers[sensitiveHeaders];
    // Note: the sensitiveHeaders symbol stays on the object — the native header walk skips
    // symbol keys, and deleting it here would flip the object into dictionary mode,
    // pessimizing every later property access on it.
    if (sensitives !== undefined && !$isArray(sensitives)) {
      throw $ERR_INVALID_ARG_VALUE("headers[http2.neverIndex]", sensitives);
    }
    const sensitiveNames = buildSensitiveNames(sensitives);
    assertNoConnectionHeaders(headers);
    if (headers[HTTP2_HEADER_STATUS] != null) {
      const statusCode = (headers[HTTP2_HEADER_STATUS] |= 0);
      if (statusCode === HTTP_STATUS_SWITCHING_PROTOCOLS) throw $ERR_HTTP2_STATUS_101();
      if (statusCode < 100 || statusCode >= 200) {
        throw $ERR_HTTP2_INVALID_INFO_STATUS(statusCode);
      }
    }
    const session = this[bunHTTP2Session];
    assertSession(session);
    if (!this[kInfoHeaders]) {
      this[kInfoHeaders] = [headers];
    } else {
      ArrayPrototypePush.$call(this[kInfoHeaders], headers);
    }

    // The last argument keeps the stream open for respond() if this block is over maxSendHeaderBlockLength.
    session[bunHTTP2Native]?.request(this.id!, undefined, headers, sensitiveNames, undefined, true);
  }
  respond(headers?: HeadersObject | any[] | null, options?: any) {
    if (this.destroyed || this.closed || this.session === undefined) {
      throw $ERR_HTTP2_INVALID_STREAM();
    }

    const session = this[bunHTTP2Session];
    assertSession(session);
    if (this.headersSent) throw $ERR_HTTP2_HEADERS_SENT();
    if (this.sentTrailers) {
      throw $ERR_HTTP2_TRAILERS_ALREADY_SENT();
    }
    if (options !== null) assertIsObject(options, "options");
    if (this[kTimeout]) this[kTimeout].refresh();

    // Raw (flat [name, value, ...] array) headers form: the pairs are encoded
    // on the wire in their given order; a default :status is prepended and a
    // date header appended when missing. The derived object form (original-case
    // keys, array values for duplicates) backs sentHeaders.
    let rawHeadersList: any[] | null = null;
    let statusCode;
    if (headers == undefined) {
      headers = {};
    } else if ($isArray(headers)) {
      statusCode = 0;
      let statusFound = false;
      let isDateSet = false;
      // Never mutate the caller's array: the :status/date defaults below are appended to a copy.
      // Symbol-keyed own properties (the never-index list) do not survive a copy; carry it over.
      const sensitiveNamesForCopy = headers[sensitiveHeaders];
      headers = headers.slice();
      if (sensitiveNamesForCopy !== undefined) headers[sensitiveHeaders] = sensitiveNamesForCopy;
      for (let i = 0; i < headers.length; i += 2) {
        const key = headers[i];
        if (typeof key !== "string") continue;
        const lowered = key.toLowerCase();
        if (lowered === HTTP2_HEADER_STATUS) {
          statusFound = true;
          statusCode = headers[i + 1] | 0;
        } else if (lowered === HTTP2_HEADER_DATE) isDateSet = true;
      }
      if (!statusFound) {
        // Only default :status when it is genuinely absent - a present-but-invalid value (0, a
        // non-numeric string) must fall through to the range validation instead of being doubled.
        statusCode = 200;
        (headers as unknown[]).unshift(HTTP2_HEADER_STATUS, statusCode);
      }
      const sendDateOption = options?.sendDate;
      if (!isDateSet && (sendDateOption == null || sendDateOption)) {
        (headers as unknown[]).push(HTTP2_HEADER_DATE, utcDate());
      }
      rawHeadersList = headers as any[];
      const headersObject = headerListToObject(rawHeadersList);
      if (rawHeadersList[sensitiveHeaders] !== undefined) {
        headersObject[sensitiveHeaders] = rawHeadersList[sensitiveHeaders];
      }
      headers = headersObject;
    } else if (!$isObject(headers)) {
      throw $ERR_INVALID_ARG_TYPE("headers", "object", headers);
    } else {
      headers = { ...headers };
    }

    const sensitives = headers[sensitiveHeaders];
    // Note: the sensitiveHeaders symbol stays on the object — the native header walk skips
    // symbol keys, and deleting it here would flip the object into dictionary mode,
    // pessimizing every later property access on it.
    if (sensitives !== undefined && !$isArray(sensitives)) {
      throw $ERR_INVALID_ARG_VALUE("headers[http2.neverIndex]", sensitives);
    }
    const sensitiveNames = buildSensitiveNames(sensitives);
    assertNoConnectionHeaders(headers);
    // node keeps the never-index list visible on sentHeaders (symbol keys are not iterated by the
    // wire-encoding path, so re-attaching is safe).
    if (sensitives !== undefined) headers[sensitiveHeaders] = sensitives;
    if (rawHeadersList === null) {
      for (const name in headers) {
        if (headerValueIsUnsendable(headers[name])) {
          delete headers[name];
        }
      }
      if (headers[HTTP2_HEADER_STATUS] === undefined) {
        headers[HTTP2_HEADER_STATUS] = 200;
      }
      statusCode = headers[HTTP2_HEADER_STATUS] |= 0;
    }
    // A 1xx block goes through additionalHeaders().
    if (statusCode < 200 || statusCode > 599) {
      throw $ERR_HTTP2_STATUS_INVALID(statusCode);
    }
    let endStream = !!options?.endStream;
    if (
      endStream ||
      statusCode === HTTP_STATUS_NO_CONTENT ||
      statusCode === HTTP_STATUS_RESET_CONTENT ||
      statusCode === HTTP_STATUS_NOT_MODIFIED ||
      this.headRequest === true ||
      (this[bunHTTP2StreamStatus] & StreamState.EndedBeforeHeaders) !== 0
    ) {
      endStream = true;
    }
    const waitForTrailers = !endStream && !!options?.waitForTrailers;
    const sendDate = options?.sendDate;
    if (rawHeadersList === null && (sendDate == null || sendDate)) {
      const current_date = headers["date"];
      if (current_date == null) {
        headers["date"] = utcDate();
      }
    }

    const wireHeaders = rawHeadersList !== null ? rawHeadersList : headers;
    this[kSendingHeaders] = true;
    try {
      const paddingStrategy = options?.paddingStrategy;
      debug?.("Http2Stream %s [Http2Session server]: initiating response", this.id);
      session[bunHTTP2Native]?.request(
        this.id!,
        undefined,
        wireHeaders,
        sensitiveNames,
        // request() shares the native writer, which also reads parent, weight, exclusive and silent.
        !endStream && !waitForTrailers && paddingStrategy === undefined
          ? undefined
          : { endStream, waitForTrailers, paddingStrategy },
      );
      if (waitForTrailers) this[bunHTTP2WaitForTrailers] = true;
      this[kSendingHeaders] = false;
      this.headersSent = true;
      this[bunHTTP2Headers] = headers;
      if (endStream) {
        if (!this._writableState.ending) this[bunHTTP2StreamStatus] |= StreamState.EndedForUser;
        this.end();
      }
      if (onServerStreamFinishChannel.hasSubscribers) {
        let flags = NodeStreamFlags.Ready | NodeStreamFlags.HeadersSent;
        if (this.headRequest) flags |= NodeStreamFlags.HeadRequest;
        if (this[bunHTTP2WaitForTrailers]) flags |= NodeStreamFlags.HasTrailers;
        onServerStreamFinishChannel.publish({ stream: this, headers, flags });
      }
    } finally {
      this[kSendingHeaders] = false;
    }

    return;
  }
}

function connectWithProtocol(protocol: string, options: Http2ConnectOptions, listener?: () => void) {
  // node accepts a string `port`; @types/node only declares a number.
  switch (protocol) {
    case "http:":
      return net.connect(options, listener);
    case "https:":
      return tls.connect(options, listener);
    default:
      throw $ERR_HTTP2_UNSUPPORTED_PROTOCOL(protocol);
  }
}

function emitConnectNT(self: ClientHttp2Session, socket: SessionSocket) {
  self.emit("connect", self, socket);
}

function destroyWithInvalidSessionNT(stream: Http2Stream) {
  if (!stream.destroyed) stream.destroy($ERR_HTTP2_INVALID_SESSION());
}
function destroyUnsentRequestNT(stream: Http2Stream, error: Error, rstCode: number) {
  if (stream.destroyed) return;
  stream.rstCode ||= rstCode;
  stream.destroy(error);
}
// A gracefully closed, idle session whose settings() ACK has not arrived yet gets a short,
// bounded grace instead of an immediate destroy. Node never needs this: it coalesces the
// SETTINGS frame into the same write as the request, so its ACK always beats the response
// the caller is closing from. Bun flushes the request first, so the ACK can still be one
// round-trip away when close() runs - destroying then silently drops the user's settings
// callback and its 'localSettings' event. An ACK is mandatory (RFC 9113 6.5.3) and its
// dispatch completes the destroy at once; a peer that never sends one only delays the
// teardown by the grace, never past it.
function scheduleSettingsAckGraceNT(session: Http2Session) {
  if (session[kSettingsAckGraceTimer] !== undefined) return;
  const timer: NodeJS.Timeout = setTimeout(destroySessionInternally, 250, session);
  // Never keeps the event loop alive: if nothing else does, the process is exiting anyway.
  timer.unref?.();
  session[kSettingsAckGraceTimer] = timer;
}
// Every destroy() with no error that the session decides on itself goes through here, so destroy() can tell it from the program's.
function destroySessionInternally(session: Http2Session) {
  session[kInternalDestroy] = true;
  session.destroy();
}
function destroyIfNotDestroyedNT(target: Http2Session | Http2Stream) {
  if (!target.destroyed) target.destroy();
}
function scheduleDestroyIfNotDestroyed(target: Http2Session | Http2Stream) {
  if (!target.destroyed) {
    setImmediate(destroyIfNotDestroyedNT, target);
  }
}
// Like node's onStreamClose, a stream that user code already closed keeps its code and doesn't emit 'error'.
function rejectRequestNT(session: ClientHttp2Session, req: ClientHttp2Stream) {
  if (req.closed) {
    req.destroy();
    return;
  }
  req.rstCode = constants.NGHTTP2_PROTOCOL_ERROR;
  emitStreamErrorNT(session, req, constants.NGHTTP2_PROTOCOL_ERROR, false);
}

// Runs before the writes that the reset drops call back, so no 'drain' follows.
function closeOnResetWithNoError(session: Http2Session, stream: Http2Stream) {
  if (stream.closed || session.destroyed) return;
  stream.rstCode = NGHTTP2_NO_ERROR;
  if (closeStreamOnce(stream, true)) markWritableDone(stream);
}
// Like node's onStreamClose, RST_STREAM(NO_ERROR) closes the stream but leaves buffered data for its reader.
function closeStreamResetWithNoError(session: Http2Session, stream: Http2Stream) {
  closeOnResetWithNoError(session, stream);
  // An 'aborted' listener or a close-channel subscriber can destroy the stream.
  if (stream.destroyed) return;
  endReadableAtClose(stream);
  destroyClosedStream(session, stream, true);
}

function emitStreamErrorNT(
  self: Http2Session,
  stream: Http2Stream | null | undefined,
  error: Error | number | undefined,
  destroy_self?: boolean,
) {
  if (stream) {
    if (stream.destroyed && stream.listenerCount("error") === 0) {
      // Already destroyed with no consumer listening: re-destroying with an
      // error re-emits it as an uncaught exception (the Windows agents hit
      // this in grpc-js test-server, "Session closed with error code 8").
      // A destroyed stream that IS listened keeps the delivery below -
      // node's errorEmitted de-dupes the re-emission, and grpc's status
      // codes ride exactly this deferred path.
      if (destroy_self) destroySessionInternally(self);
      return;
    }
    if (typeof error === "number" && self != null && self[kSessionDestroyError] != null) {
      // The stream is being torn down because its session was destroyed with an error: surface
      // that session error on the stream (node semantics) instead of a generic stream error. The
      // numeric code still becomes the stream's rstCode (node uses the session's destroy code).
      if (error !== 0 && !stream.rstCode) stream.rstCode = error;
      error = self[kSessionDestroyError];
    }
    if (typeof error === "number" && keepsOwnRstCode(stream)) error = stream.rstCode;
    let error_instance: Error | number | undefined = undefined;
    if (stream.listenerCount("error") > 0) {
      if (typeof error === "number") {
        stream.rstCode = error;
        if (error !== NGHTTP2_NO_ERROR && error !== NGHTTP2_CANCEL) {
          error_instance = streamErrorFromCode(error);
        }
      } else {
        error_instance = error;
      }
    }
    // A stream that already emitted 'end' goes this way too while its writable side is open, so end() still emits 'finish'.
    if (error === NGHTTP2_NO_ERROR && !self.destroyed && (stream.readable || !stream._writableState.ending)) {
      closeStreamResetWithNoError(self, stream);
    } else {
      // Like Node's onStreamClose, a reset on the wire closes the stream and publishes its close channel before destroy(). Only a local destroy() publishes from _destroy.
      let closedHere = false;
      if (typeof error !== "object" && !stream.destroyed) {
        abortIfWritableOpen(stream);
        closedHere = closeStreamOnce(stream);
      }
      stream.destroy(error_instance, stream.rstCode);
      if (closedHere) markWritableDone(stream);
    }

    if (destroy_self) destroySessionInternally(self);
  }
}
// Outbound guard: header values carrying code points above 0xFF (or raw CR/LF/NUL) cannot be
// legally serialized as an HTTP field value; node's stack drops such headers at submit time
// (response-splitting probes rely on them). Returns true when the value must be dropped.
const kForbiddenConnectionHeaders = new SafeSet([
  "connection",
  "upgrade",
  "http2-settings",
  "keep-alive",
  "proxy-connection",
  "transfer-encoding",
]);
// `name` is lowercase. Only a `te` value is stringified here, so a user toString() on any other field runs once, in the native walk.
function isConnectionSpecificHeader(name: string, value): boolean {
  if (kForbiddenConnectionHeaders.has(name)) return true;
  if (name !== "te") return false;
  if ($isArray(value) && value.length === 1) value = value[0];
  return `${value}` !== "trailers";
}
function assertNoConnectionHeaders(headers: HeadersObject): void {
  const keys = ObjectKeys(headers);
  for (let i = 0; i < keys.length; i++) {
    const value = headers[keys[i]];
    if (value === undefined || ($isArray(value) && value.length === 0)) continue;
    const lower = keys[i].toLowerCase();
    if (isConnectionSpecificHeader(lower, value)) {
      throw $ERR_HTTP2_INVALID_CONNECTION_HEADERS(`HTTP/1 Connection specific headers are forbidden: "${lower}"`);
    }
  }
}

function stringifyFieldValue(value: unknown) {
  if (!$isObject(value)) return value;
  if (!$isArray(value)) return `${value}`;
  const values: string[] = [];
  for (let i = 0; i < value.length; i++) $arrayPush(values, `${value[i]}`);
  return values;
}
// Like node, runs every toString() before a stream id is taken. A stream opened from one afterwards would reach the wire ahead of a lower id.
function stringifyFields(headers: HeadersObject | any[]) {
  if ($isArray(headers)) {
    const list: unknown[] = [];
    for (let i = 0; i < headers.length; i++) $arrayPush(list, stringifyFieldValue(headers[i]));
    return list;
  }
  let copy: HeadersObject | undefined;
  const keys = ObjectKeys(headers);
  for (let i = 0; i < keys.length; i++) {
    const value = headers[keys[i]];
    if ($isObject(value)) (copy ??= { ...headers })[keys[i]] = stringifyFieldValue(value);
  }
  return copy ?? headers;
}

function headerValueIsUnsendable(value: unknown): boolean {
  if ($isArray(value)) {
    // Array-valued headers (e.g. set-cookie): unsendable if any element is.
    for (let i = 0; i < value.length; i++) {
      if (headerValueIsUnsendable(value[i])) return true;
    }
    return false;
  }
  if (typeof value !== "string") return false;
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c > 0xff || c === 0x0d || c === 0x0a || c === 0x00) return true;
  }
  return false;
}

// RFC 9113 §8.2.1: a field value must not start or end with SP or HTAB. With strict validation
// (the default) such received fields are ignored; strictFieldWhitespaceValidation: false keeps them.
function stripInvalidWhitespaceFields(rawheaders: string[]): string[] {
  let filtered: string[] | null = null;
  for (let i = 0; i < rawheaders.length; i += 2) {
    const value = rawheaders[i + 1];
    let bad = false;
    if (typeof value === "string" && value.length > 0) {
      const first = value.charCodeAt(0);
      const last = value.charCodeAt(value.length - 1);
      bad = first === 32 || first === 9 || last === 32 || last === 9;
    }
    if (bad) {
      if (filtered === null) filtered = rawheaders.slice(0, i);
    } else if (filtered !== null) {
      filtered.push(rawheaders[i], value);
    }
  }
  return filtered === null ? rawheaders : filtered;
}
//TODO: do this in C++

// Build the never-index name map handed to the native encoder. Mirrors nghttp2's behavior:
// the user's sensitive-headers list matches case-insensitively, and `authorization` (always)
// plus short `cookie` values (< 20 chars) are never indexed even when not listed.

// Renders a received value the way node's determineSpecificType does for error messages.
function receivedValueLabel(value: unknown) {
  if (value === null) return "null";
  if (typeof value === "object") return "an instance of " + (value.constructor?.name || "Object");
  if (typeof value === "function") return `function ${value.name}`;
  if (typeof value === "string") return `type string ('${value}')`;
  if (typeof value === "symbol") return `type symbol (${String(value)})`;
  if (typeof value === "number") return `type number (${String(value)})`;
  return `type ${typeof value} (${JSON.stringify(value)})`;
}

function buildSensitiveNames(sensitives: unknown[] | null | undefined): Record<string, boolean> {
  const map: Record<string, boolean> = {};
  if (sensitives) {
    for (let i = 0; i < sensitives.length; i++) {
      map[String(sensitives[i]).toLowerCase()] = true;
    }
  }
  return map;
}

// Copies an array value so a repeated name is never pushed into the caller's array.
function headerListToObject(list: any[]) {
  const headers = { __proto__: null };
  for (let i = 0; i < list.length; i += 2) {
    const key = list[i];
    const value = list[i + 1];
    const existing = headers[key];
    if (existing === undefined) headers[key] = $isArray(value) ? ArrayPrototypeSlice.$call(value) : value;
    else if ($isArray(existing)) existing.push(value);
    else headers[key] = [existing, value];
  }
  return headers;
}

function toHeaderObject(headers, sensitiveHeadersValue) {
  const obj = { __proto__: null, [sensitiveHeaders]: sensitiveHeadersValue };
  for (let n = 0; n < headers.length; n += 2) {
    const name = headers[n];
    let value = headers[n + 1] || "";
    if (name === HTTP2_HEADER_STATUS) value |= 0;
    const existing = obj[name];
    if (existing === undefined) {
      obj[name] = name === HTTP2_HEADER_SET_COOKIE ? [value] : value;
    } else if (!kSingleValueHeaders.has(name)) {
      switch (name) {
        case HTTP2_HEADER_COOKIE:
          // https://tools.ietf.org/html/rfc7540#section-8.1.2.5
          // "...If there are multiple Cookie header fields after decompression,
          //  these MUST be concatenated into a single octet string using the
          //  two-octet delimiter of 0x3B, 0x20 (the ASCII string "; ") before
          //  being passed into a non-HTTP/2 context."
          obj[name] = `${existing}; ${value}`;
          break;
        case HTTP2_HEADER_SET_COOKIE:
          // https://tools.ietf.org/html/rfc7230#section-3.2.2
          // "Note: In practice, the "Set-Cookie" header field ([RFC6265]) often
          // appears multiple times in a response message and does not use the
          // list syntax, violating the above requirements on multiple header
          // fields with the same name.  Since it cannot be combined into a
          // single field-value, recipients ought to handle "Set-Cookie" as a
          // special case while processing header fields."
          ArrayPrototypePush.$call(existing, value);
          break;
        default:
          // https://tools.ietf.org/html/rfc7230#section-3.2.2
          // "A recipient MAY combine multiple header fields with the same field
          // name into one "field-name: field-value" pair, without changing the
          // semantics of the message, by appending each subsequent field value
          // to the combined field value in order, separated by a comma."
          obj[name] = `${existing}, ${value}`;
          break;
      }
    }
  }
  return obj;
}

function getOrigin(origin: any, isAltSvc: boolean): string {
  if (typeof origin === "string") {
    try {
      origin = new URL(origin).origin;
    } catch (e) {
      if (isAltSvc) {
        throw $ERR_HTTP2_ALTSVC_INVALID_ORIGIN();
      } else {
        throw $ERR_INVALID_URL(origin);
      }
    }
  } else if (origin != null && typeof origin === "object") {
    origin = origin.origin;
  }
  validateString(origin, "origin");
  if (!origin || origin === "null") {
    if (isAltSvc) {
      throw $ERR_HTTP2_ALTSVC_INVALID_ORIGIN();
    } else {
      throw $ERR_HTTP2_INVALID_ORIGIN();
    }
  }

  return origin;
}
function initOriginSet(session: Http2Session, socket: SessionSocket) {
  let originSet = session[bunHTTP2OriginSet];
  if (originSet === undefined) {
    session[bunHTTP2OriginSet] = originSet = new Set<string>();
    let hostName = socket.servername;
    if (!hostName) {
      if (socket.remoteFamily === "IPv6") {
        hostName = `[${socket.remoteAddress}]`;
      } else {
        hostName = socket.remoteAddress;
      }
    }
    let originString = `https://${hostName}`;
    if (socket.remotePort != null) originString += `:${socket.remotePort}`;
    originSet.add(originString);
  }
  return originSet;
}
function removeOriginFromSet(session: Http2Session, stream: ClientHttp2Stream) {
  const originSet = session[bunHTTP2OriginSet];
  const origin = `https://${stream.authority}`;
  if (originSet && origin) {
    originSet.delete(origin);
  }
}
class ServerHttp2Session extends Http2Session {
  [kServer]: Http2Server | Http2SecureServer | null | undefined = null;
  /// close indicates that the session is shutting down (close() or destroy() was called)
  #closed: boolean = false;
  // One-shot destroy latch (Node: "if (this.destroyed) return;" opens destroy()).
  #destroying: boolean = false;
  /// closeCalled tracks whether close() specifically was called: `session.closed` only reports a
  /// graceful close() in node — destroy() leaves it false while `session.destroyed` flips to true.
  #closeCalled: boolean = false;
  /// connected indicates that the connection/socket is connected
  #connected: boolean = false;
  #socket_proxy: import("node:net").Socket | import("node:tls").TLSSocket | undefined;
  #parser: $Node.H2FrameParser | null;
  #alpnProtocol: string | undefined = undefined;
  #localSettings: Settings | null = null;
  #encrypted: boolean = false;
  #maxOutstandingSettings: number = 10;
  // node's Http2Settings queue: one entry per SETTINGS frame the peer hasn't ACKed yet (null for the initial one).
  #pendingSettingsCallbacks: Array<PendingSettings | null> = [null];
  #remoteSettings: Settings | null = null;
  #pingCallbacks: Array<[PingCallback, number]> | null = null;
  #strictFieldWhitespaceValidation: boolean = true;
  // The streams whose close waits a tick. The native table has reported it, so forEachStream() skips them.
  #closingStreams: Set<ServerHttp2Stream> = new SafeSet();
  static #Handlers = {
    streamStart(self: ServerHttp2Session, stream_id: number) {
      if (!self) return;
      const stream = new ServerHttp2Stream(stream_id, self, undefined);
      // Returned to the native caller, which stores it as the stream context — no
      // setStreamContext host call needed.
      return stream;
    },
    // Server handlers are NOT withStreamFrame-wrapped: streamStart runs in
    // the native handler_pair! wrap's parser-construction context, so a
    // peer-initiated stream's captured frame equals what every handler sees.
    frameError(self: ServerHttp2Session, stream: ServerHttp2Stream, frameType: number, errorCode: number) {
      if (!self || typeof stream !== "object") return;
      // Emit the frameError event with the frame type and error code
      process.nextTick(emitFrameErrorEventNT, stream, frameType, errorCode);
      setImmediate(closeAfterFrameError, self, stream, errorCode);
    },
    aborted(self: ServerHttp2Session, stream: ServerHttp2Stream, error: any) {
      if (!self || typeof stream !== "object") return;
      abortOnPeerCancel(stream);
      process.nextTick(emitStreamErrorNT, self, stream, error, self.#isClosedAndIdle());
    },
    streamError(self: ServerHttp2Session, stream: ServerHttp2Stream, error: number) {
      if (!self || typeof stream !== "object") return;
      if (error === NGHTTP2_NO_ERROR) closeOnResetWithNoError(self, stream);
      process.nextTick(emitStreamErrorNT, self, stream, error, self.#isClosedAndIdle());
    },
    streamEnd(self: ServerHttp2Session, stream: ServerHttp2Stream, state: number) {
      if (!self || typeof stream !== "object") return;
      if (state === 7 && stream[kSendingHeaders]) {
        if (!stream.headersSent) stream[bunHTTP2StreamStatus] |= StreamState.EndStreamSent | StreamState.WritableClosed;
        self.#closingStreams.add(stream);
        process.nextTick(ServerHttp2Session.#finishClose, self, stream);
        return;
      }
      if (state == 6) {
        endReadableAtHalfClose(stream);
      } else if (state == 7 && stream.readable) {
        // Keep the 'end' this schedules out of the AsyncLocalStorage store of the respond(), end() or close() call that closed the stream.
        runInFrame(stream[bunHTTP2AsyncContextFrame], endReadableAtClose, undefined, stream);
      }
      // 7 = closed, in this case we already send everything and received everything
      if (state === 7) {
        markStreamClosed(stream);
        destroyClosedStream(self, stream);
        if (self.#isClosedAndIdle()) {
          if (
            self.#pendingSettingsCallbacks.length > 0 ||
            (self.#pingCallbacks !== null && self.#pingCallbacks.length > 0)
          ) {
            scheduleSettingsAckGraceNT(self);
          } else {
            captureHttp2PerfFrameSnapshot(self, self[bunHTTP2Native]);
            setImmediate(destroySessionInternally, self);
          }
        }
      } else if (state === 5) {
        // 5 = local closed aka write is closed
        markWritableDone(stream);
      }
    },
    streamData(self: ServerHttp2Session, stream: ServerHttp2Stream, data: Buffer) {
      if (!self || typeof stream !== "object" || !data) return;
      if (isNativeDebugEnabled) debugNativeSession(self, `handling data frame for stream ${stream.id}`);
      pushToStream(stream, data);
    },
    streamHeaders(
      self: ServerHttp2Session,
      stream: ServerHttp2Stream,
      headersTuple: [string[], Record<string, any>, string[] | undefined],
      flags: number,
    ) {
      if (!self || typeof stream !== "object" || stream.closed) return;
      const socket = self[bunHTTP2Socket];
      if (
        (stream[bunHTTP2StreamStatus] & StreamState.Delivered) === 0 &&
        (self.closed ||
          socket?.writable === false ||
          socket?.destroyed ||
          (socket?._parent?.writableEnded && !socket._parent.readableEnded))
      ) {
        // Refuse a request that crossed our GOAWAY or socket.end(), or its stream would keep the session open.
        self.#parser?.rstStream(stream.id, constants.NGHTTP2_REFUSED_STREAM);
        // Behind a GOAWAY, the parser refuses requests itself and limits how many. close() would turn the timeout off.
        if (!self.closed && !self.destroyed) sendGoaway(self, NGHTTP2_NO_ERROR, 0);
        return;
      }
      if (self[kTimeout]) self[kTimeout].refresh();
      const requestPerf = stream[kPerfState];
      if (requestPerf !== undefined && requestPerf.firstHeader === 0) {
        requestPerf.firstHeader = performance.now() - requestPerf.start;
      }
      let rawheaders = headersTuple[0];
      let headers = headersTuple[1];
      if (self.#strictFieldWhitespaceValidation) {
        // stripInvalidWhitespaceFields returns its input by identity when nothing was
        // stripped (the common case) — only then can the native-built object be reused.
        const filtered = stripInvalidWhitespaceFields(rawheaders);
        if (filtered !== rawheaders) {
          rawheaders = filtered;
          headers = toHeaderObject(filtered, headersTuple[2] || []);
        }
      }
      // Only the first HEADERS block is the request. This handler also fires for trailers.
      if (stream[kRequestHeaders] === undefined) {
        stream[kRequestHeaders] = headers;
      }
      if (headers[HTTP2_HEADER_METHOD] === HTTP2_METHOD_HEAD) {
        stream[kHeadRequest] = true;
      }
      const status = stream[bunHTTP2StreamStatus];
      const endOfStream = (flags & constants.NGHTTP2_FLAG_END_STREAM) !== 0;
      if ((status & StreamState.StreamResponded) !== 0) {
        if (endOfStream) endInboundHalf(stream);
        stream.emit("trailers", headers, flags, rawheaders);
      } else {
        // Set before the 'stream' event. A write-back afterwards would lose the bits the handler's respond() and end() set.
        stream[bunHTTP2StreamStatus] |= StreamState.StreamResponded | StreamState.Delivered;
        if (endOfStream) stream[bunHTTP2StreamStatus] |= StreamState.EndAfterHeaders;
        if (onServerStreamCreatedChannel.hasSubscribers) {
          onServerStreamCreatedChannel.publish({ stream, headers });
        }
        if (onServerStreamStartChannel.hasSubscribers) {
          onServerStreamStartChannel.publish({ stream, headers });
        }
        if (endOfStream) endInboundHalf(stream);
        // performServerHandshake() sessions have no owning server.
        self[kServer]?.emit("stream", stream, headers, flags, rawheaders);
        self.emit("stream", stream, headers, flags, rawheaders);
      }
    },
    localSettings(self: ServerHttp2Session, settings: Settings) {
      if (!self) return;
      self.#localSettings = settings;
      const acked = self.#pendingSettingsCallbacks.shift();
      // This ACK may be the only thing a gracefully closed, idle session was waiting for.
      const pingsDrained = self.#pingCallbacks === null || self.#pingCallbacks.length === 0;
      if (self.#pendingSettingsCallbacks.length === 0 && pingsDrained && self[kSettingsAckGraceTimer] !== undefined) {
        clearTimeout(self[kSettingsAckGraceTimer]);
        self[kSettingsAckGraceTimer] = undefined;
      }
      if (self.#isClosedAndIdle() && self.#pendingSettingsCallbacks.length === 0 && pingsDrained && !self.destroyed) {
        captureHttp2PerfFrameSnapshot(self, self[bunHTTP2Native]);
        setImmediate(destroySessionInternally, self);
      }
      onSettingsAck(self, settings, acked);
    },
    remoteSettings(self: ServerHttp2Session, settings: Settings) {
      if (!self) return;
      if (self[kTimeout]) self[kTimeout].refresh();
      self.#remoteSettings = settings;
      self.emit("remoteSettings", settings);
    },
    ping(self: ServerHttp2Session, payload: Buffer, isACK: boolean) {
      if (!self) return;
      if (!isACK) {
        if (self[kTimeout]) self[kTimeout].refresh();
        // node emits 'ping' only for pings initiated by the peer, not for ACKs of our own.
        self.emit("ping", payload);
      }
      if (isACK) {
        const callbacks = self.#pingCallbacks;
        if (callbacks) {
          const callbackInfo = callbacks.shift();
          if (callbackInfo) {
            const [callback, start] = callbackInfo;
            const rtt = Date.now() - start;
            const stats = self[kPerfStats];
            if (stats !== undefined) stats.pingRTT = rtt;
            callback(null, rtt, payload);
            if (callbacks.length === 0 && self.#pendingSettingsCallbacks.length === 0) {
              if (self[kSettingsAckGraceTimer] !== undefined) {
                clearTimeout(self[kSettingsAckGraceTimer]);
                self[kSettingsAckGraceTimer] = undefined;
              }
              // A server session has no pending-request queue.
              if (self.#isClosedAndIdle() && !self.destroyed) {
                captureHttp2PerfFrameSnapshot(self, self[bunHTTP2Native]);
                setImmediate(destroySessionInternally, self);
              }
            }
          }
        }
      }
    },
    error(self: ServerHttp2Session, errorCode: number | string, lastStreamId: number, opaqueData: Buffer) {
      if (!self) return;
      if (errorCode === "ERR_HTTP2_TOO_MANY_INVALID_FRAMES") {
        self.destroy($ERR_HTTP2_TOO_MANY_INVALID_FRAMES());
        return;
      }
      // A negative code is an nghttp2-style library error for a violation our own engine
      // detected; node surfaces those as NghttpError (code ERR_HTTP2_ERROR) via
      // onSessionInternalError.
      if (typeof errorCode === "number" && errorCode < 0) {
        // The responses of a client that is gone are still queued. Only the session reports the error, and its streams end as they do when the socket closes.
        if (self.#parser?.hasRejectedSend()) self.#parser.forEachStream(streamSocketClosed);
        self.destroy(new NghttpError(errorCode));
        return;
      }
      self.destroy(errorCode as number);
    },
    wantTrailers(self: ServerHttp2Session, stream: ServerHttp2Stream) {
      if (!self || typeof stream !== "object") return;
      const status = stream[bunHTTP2StreamStatus];
      if ((status & StreamState.WantTrailer) !== 0) return;

      stream[bunHTTP2StreamStatus] = status | StreamState.WantTrailer;

      if (stream.listenerCount("wantTrailers") === 0) {
        self[bunHTTP2Native]?.noTrailers(stream.id);
      } else {
        stream.emit("wantTrailers");
      }
    },
    goaway(self: ServerHttp2Session, errorCode: number, lastStreamId: number, opaqueData: Buffer) {
      if (!self) return;
      if (self.destroyed) return;
      self[kGoawayCode] = errorCode;
      self[kGoawayLastStreamID] = lastStreamId;
      self.emit("goaway", errorCode, lastStreamId, opaqueData || Buffer.allocUnsafe(0));
      if (errorCode === constants.NGHTTP2_NO_ERROR) {
        // Graceful shutdown: no new streams, existing ones may finish.
        self.#parser?.refusePushesAbove(lastStreamId);
        self.close();
      } else if (self.closed && self.#isClosedAndIdle()) {
        // Mutual teardown: this side already sent its own graceful GOAWAY
        // (close()) and every stream is done, so the peer's error code cannot
        // affect anything user-visible - both ends agreed the connection is
        // over. Destroy cleanly instead of surfacing a session error: node
        // never observes this state (its socket is torn down before the
        // peer's late GOAWAY could be read - grpc-js forceShutdown sends
        // GOAWAY(NGHTTP2_CANCEL) at a client that just close()d, and on the
        // Windows agents the frame deterministically arrived first).
        destroySessionInternally(self);
      } else {
        // Like Node, destroy with an error but send our own goaway with
        // NGHTTP2_NO_ERROR since this side had no error.
        self.destroy(sessionErrorFromCode(errorCode), constants.NGHTTP2_NO_ERROR);
      }
    },
    end(self: ServerHttp2Session, errorCode: number, lastStreamId: number, opaqueData: Buffer) {
      if (!self) return;
      destroySessionInternally(self);
    },
    write(self: ServerHttp2Session, buffer: Buffer, transportClosed: boolean) {
      if (!self) return -1;
      const socket = self[bunHTTP2Socket];
      if (transportClosed) return writeToClosedTransport(self, socket);
      if (socket && !socket.writableEnded && self.#connected) {
        // redirect writes to socket
        return (socket instanceof net.Socket ? socket.write(buffer) : writeFrames(socket, buffer)) === false ? 0 : 1;
      }
      return -1;
    },
  };
  static #socketOnRead(this: any, data: Uint8Array) {
    const session: ServerHttp2Session | undefined = this[kBoundSession];
    if (session !== undefined) session.#onRead(data);
  }
  static #socketOnClose(this: any) {
    const session: ServerHttp2Session | undefined = this[kBoundSession];
    if (session !== undefined) session.#onClose();
  }
  static #socketOnError(this: any, error: Error) {
    const session: ServerHttp2Session | undefined = this[kBoundSession];
    if (session !== undefined) session.#onError(error);
  }
  static #socketOnDrain(this: any) {
    const session: ServerHttp2Session | undefined = this[kBoundSession];
    if (session !== undefined) session.#onDrain();
  }
  #onRead(data: Uint8Array) {
    // Inbound traffic refreshes the session's idle timer (node's [kUpdateTimer]).
    if (this[kTimeout]) this[kTimeout].refresh();
    this.#parser?.read(data);
  }
  #onClose() {
    this[kTransportClosed] = true;
    this.#parser?.readHeldInput();
    this.#finishClosingStreams();
    const parser = this.#parser;
    // Read before the sweep and close() below, which make a lost transport look like a graceful close.
    const closedAndIdle = this.#isClosedAndIdle();
    const unread = unreadClosedStreams(parser);
    if (parser) {
      // Frames corked before the transport closed count as sent, so a response that already ended closes cleanly.
      parser.flush(true);
      // detach() completes the queued writes, so destroy the streams first or they emit 'drain'.
      parser.forEachStream(streamCancel);
      parser.forEachStream(streamSocketClosed);
      parser.detach();
      this.#parser = null;
    }
    settleUnreadClosedStreams(unread, null, closedAndIdle, true);
    // Like Node's socketOnClose, a dead socket always tears the session down
    // (close() followed by closeSession() upstream). close() alone is not
    // enough: it early-returns once a received GOAWAY has already marked the
    // session closed, and the destroy it deferred to the last stream's close
    // never comes once the peer is gone — leaving the session (and the
    // server's open-connection count) alive forever.
    this.close();
    destroySessionInternally(this);
  }
  #onError(error: Error) {
    this.#parser?.readHeldInput();
    // Node's socketOnError reads `const session = this[kSession]` and does
    // nothing when it is undefined: destroying the session detaches it from the
    // socket, so a transport error that lands afterwards (the peer's RST racing
    // our own teardown - routine on Windows loopback) is not re-reported on an
    // already-destroyed session.
    if (this.destroyed) {
      return;
    }
    if (isEconnresetAfterGoaway(this, error)) {
      destroySessionInternally(this);
      return;
    }
    if (this.listenerCount("error") === 0 && (error as NodeJS.ErrnoException)?.code === "ECONNRESET") {
      // An unobserved transport teardown (the peer dropped a connection
      // nobody is listening to anymore): destroy quietly - the destroy still
      // errors any remaining streams - instead of re-emitting on a session
      // with no 'error' listener and crashing the process. (The server
      // attaches sessionOnError at accept time, so this branch only matters
      // for standalone sessions.) Anything that is not teardown noise keeps
      // Node's EventEmitter contract and surfaces when unobserved.
      destroySessionInternally(this);
      return;
    }
    this.destroy(error);
  }
  #onDrain() {
    const parser = this.#parser;
    if (parser) {
      parser.flush(true);
    }
  }
  altsvc(alt: string, originOrStream?: string | number | URL | { origin: string }) {
    const MAX_LENGTH = 16382;
    const parser = this.#parser;
    if (this.destroyed || !parser) throw $ERR_HTTP2_INVALID_SESSION();
    let stream = 0;
    let origin;

    if (typeof originOrStream === "string") {
      origin = getOrigin(originOrStream, true);
    } else if (typeof originOrStream === "number") {
      if (originOrStream >>> 0 !== originOrStream || originOrStream === 0) {
        throw $ERR_OUT_OF_RANGE("originOrStream", `> 0 && < ${2 ** 32}`, originOrStream);
      }
      stream = originOrStream;
    } else if (originOrStream !== undefined) {
      // Allow origin to be passed a URL or object with origin property
      if (originOrStream !== null && typeof originOrStream === "object") origin = originOrStream.origin;
      // Note: if originOrStream is an object with an origin property other
      // than a URL, then it is possible that origin will be malformed.
      // We do not verify that here. Users who go that route need to
      // ensure they are doing the right thing or the payload data will
      // be invalid.
      if (typeof origin !== "string") {
        throw $ERR_INVALID_ARG_TYPE("originOrStream", ["string", "number", "URL", "object"], originOrStream);
      } else if (origin === "null" || origin === "") {
        throw $ERR_HTTP2_ALTSVC_INVALID_ORIGIN();
      }
    }

    validateString(alt, "alt");

    if (!kQuotedString.test(alt)) {
      throw $ERR_INVALID_CHAR("alt");
    }
    origin = origin || "";
    // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/http2/core.js#L1760
    if (origin.length + alt.length > MAX_LENGTH) {
      throw $ERR_HTTP2_ALTSVC_LENGTH();
    }
    parser.altsvc(origin, alt, stream);
  }
  origin(...origins) {
    const parser = this.#parser;
    if (this.destroyed || !parser) throw $ERR_HTTP2_INVALID_SESSION();
    let length = origins.length;
    if (length === 0) {
      return;
    }
    if (length === 1) {
      return parser.origin(getOrigin(origins[0], false));
    }

    let validOrigins: string[] = new Array(length);
    for (let i = 0; i < length; i++) {
      validOrigins[i] = getOrigin(origins[i], false);
    }
    parser.origin(validOrigins);
  }

  // close() or destroy() was called and no stream is open on the wire.
  #isClosedAndIdle() {
    return this.#closed && !this.#parser?.hasOpenStreams();
  }

  static #finishClose(self: ServerHttp2Session, stream: ServerHttp2Stream) {
    if (self.#closingStreams.delete(stream)) ServerHttp2Session.#Handlers.streamEnd(self, stream, 7);
  }

  #finishClosingStreams() {
    for (const stream of this.#closingStreams) {
      if (!stream[kSendingHeaders]) ServerHttp2Session.#finishClose(this, stream);
    }
  }

  [kReleaseUnannouncedStream](streamId: number) {
    // A pushed stream that is torn down before its PUSH_PROMISE left was never on the wire, so it's closed without a reset.
    this.#parser?.setStreamContext(streamId, undefined);
  }

  constructor(socket: SessionSocket, options?: Http2ConnectOptions, server?: Http2Server) {
    super();
    // node: a socket can only ever be bound to a single Http2Session
    // (ERR_HTTP2_SOCKET_BOUND is not in the native error-code registry; construct it directly).
    if (socket[kBoundSession] !== undefined) {
      const err = new Error("The socket is already bound to an Http2Session");
      err.code = "ERR_HTTP2_SOCKET_BOUND";
      throw err;
    }
    socket[kBoundSession] = this;
    this[kServer] = server;
    if (options?.strictFieldWhitespaceValidation === false) {
      this.#strictFieldWhitespaceValidation = false;
    }
    if (server) {
      server[kSessions].add(this);
    }
    this.#connected = true;
    if (socket instanceof TLSSocket) {
      // server will receive the preface to know if is or not h2
      this.#alpnProtocol = socket.alpnProtocol || "h2";
    } else {
      this.#alpnProtocol = "h2c";
    }
    this[bunHTTP2Socket] = socket;
    socket[kCarriesHttp2] = true;
    const nativeSocket = socket._handle;
    this[kDeferWriteCallback] = deferWriteCallbackForSocket(nativeSocket);
    this.#encrypted = socket instanceof TLSSocket;

    if (typeof options?.maxOutstandingSettings === "number") {
      this.#maxOutstandingSettings = Math.max(1, options.maxOutstandingSettings);
    }
    const nativeSettings = serverNativeSettings(options);
    this.#localSettings = initialLocalSettings(nativeSettings);
    updateOptionsBuffer(nativeSettings);
    debug?.("Http2Session %s: created", sessionName(this.type));
    if (isNativeDebugEnabled) debugNativeSession(this, "session created");
    this.#parser = new H2FrameParser({
      native: nativeSocket,
      context: this,
      // RFC 9113 §6.5.2: a server MUST NOT send SETTINGS_ENABLE_PUSH with a
      // value other than 0 — any non-zero value is treated by a client as a
      // PROTOCOL_ERROR (nghttp2 reports this as callback failure). When the
      // caller asked for enablePush it is forced to false; when it is absent
      // the setting is simply never serialized (node's initial SETTINGS frame
      // is empty for default options).
      settings: nativeSettings,
      optionsBuffer,
      type: 0, // server type
      handlers: ServerHttp2Session.#Handlers,
    });
    const connectionWindowSize = options?.connectionWindowSize;
    if (connectionWindowSize !== undefined) this.#parser.setLocalWindowSize(connectionWindowSize);
    socket.on("close", ServerHttp2Session.#socketOnClose);
    socket.on("error", ServerHttp2Session.#socketOnError);
    closeDuplexTransportOnEnd(socket);
    initHttp2SessionPerf(this, "server");
    socket.on("data", ServerHttp2Session.#socketOnRead);
    // on("data") leaves a socket paused that was handed over after pause() and unshift().
    socket.resume();
    socket.on("drain", ServerHttp2Session.#socketOnDrain);

    process.nextTick(emitConnectNT, this, socket);
  }

  // undefined for performServerHandshake() sessions; node never clears it, not even on destroy().
  // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/http2/core.js (ServerHttp2Session#server)
  get server() {
    return this[kServer];
  }

  get originSet() {
    const socket = this[bunHTTP2Socket];
    if (!this.encrypted || !socket) return undefined;
    return Array.from(initOriginSet(this, socket));
  }

  get alpnProtocol() {
    return this.#alpnProtocol;
  }
  get connecting() {
    const socket = this[bunHTTP2Socket];
    if (!socket) {
      return false;
    }
    return socket.connecting || false;
  }
  get connected() {
    return this[bunHTTP2Socket]?.connecting === false;
  }
  get destroyed() {
    // Like Node's flag, true before a teardown reaches the first stream. The socket slot is cleared last.
    return this.#destroying || this[bunHTTP2Socket] === null;
  }
  get encrypted() {
    return this.#encrypted;
  }
  get closed() {
    return this.#closeCalled;
  }

  get remoteSettings(): Partial<Settings> {
    if (this[bunHTTP2Socket] === null || this.connecting) return {};
    return (this.#remoteSettings ??= getDefaultSettings());
  }

  get localSettings() {
    if (this[bunHTTP2Socket] === null || this.connecting) return {};
    return (this.#localSettings ??= getDefaultSettings());
  }

  get pendingSettingsAck() {
    return this.#pendingSettingsCallbacks.length > 0;
  }

  get type() {
    return 0;
  }

  get socket() {
    // After the session detaches from its socket node reports undefined, even
    // when the proxy had been handed out earlier.
    const socket = this[bunHTTP2Socket];
    if (!socket) return undefined;
    if (this.#socket_proxy) return this.#socket_proxy;
    this.#socket_proxy = new Proxy(this, proxySocketHandler);
    return this.#socket_proxy;
  }
  get state() {
    return this.#parser?.getCurrentState() ?? {};
  }

  get [bunHTTP2Native]() {
    return this.#parser;
  }

  unref() {
    // Generic-stream sockets (e.g. duplexPair) have no unref; node treats it as a no-op.
    const socket = this[bunHTTP2Socket];
    if (typeof socket?.unref === "function") return socket.unref();
  }
  ref() {
    const socket = this[bunHTTP2Socket];
    if (typeof socket?.ref === "function") return socket.ref();
  }
  setTimeout(msecs: number, callback?: () => void) {
    // node's setStreamTimeout: the session owns its own unref'd idle timer under kTimeout
    // (refreshed on inbound frames and writes), it does not arm the socket's timeout.
    return setIdleTimeout.$call(this, msecs, callback, this, sessionTimerExpired);
  }

  ping(payload?: ArrayBufferView | PingCallback, callback?: PingCallback) {
    if (this.destroyed) throw $ERR_HTTP2_INVALID_SESSION();
    if (typeof payload === "function") {
      callback = payload;
      payload = undefined;
    }
    if (payload) {
      validateBuffer(payload, "payload");
      if (payload.byteLength !== 8) throw $ERR_HTTP2_PING_LENGTH();
    }
    validateFunction(callback, "callback");

    const cb = makeHttp2Ping(callback!);
    const parser = this.#parser;
    if (!parser || !this[bunHTTP2Socket]) {
      process.nextTick(cb, $ERR_HTTP2_PING_CANCEL(), 0, payload);
      return false;
    }
    if (parser.ping(payload || kEmptyPingPayload, (this.#pingCallbacks ??= []), [cb, Date.now()]) === false) {
      process.nextTick(cb, $ERR_HTTP2_PING_CANCEL(), 0, payload);
      return false;
    }
    return true;
  }

  setLocalWindowSize(windowSize: number) {
    if (this.destroyed) throw $ERR_HTTP2_INVALID_SESSION();

    validateWindowSize(windowSize);
    return this.#parser?.setLocalWindowSize?.(windowSize);
  }

  settings(settings: Settings, callback?: SettingsCallback) {
    if (this.destroyed) throw $ERR_HTTP2_INVALID_SESSION();
    // node treats an omitted/undefined settings object as an empty update.
    if (settings === undefined) settings = {} as Settings;
    // Validate the caller-supplied object FIRST so null / arrays / primitives
    // still throw ERR_INVALID_ARG_TYPE — spreading ({ ...null }) would hide
    // these from the type guard in validateSettings.
    validateSettings(settings);
    if (callback) validateFunction(callback, "callback");
    // RFC 9113 §6.5.2: a server MUST NOT advertise SETTINGS_ENABLE_PUSH != 0.
    // Force-override whatever the caller passes so a mid-connection SETTINGS
    // frame stays compliant (the initial SETTINGS frame already clamps this
    // in ServerHttp2Session's constructor). Clients still accept `enablePush`
    // via their own `settings()` method.
    settings = { ...settings, enablePush: false };
    // node: enforce maxOutstandingSettings - the session is destroyed with
    // ERR_HTTP2_MAX_PENDING_SETTINGS_ACK when too many SETTINGS are un-ACKed.
    if (this.#pendingSettingsCallbacks.length >= this.#maxOutstandingSettings) {
      this.destroy($ERR_HTTP2_MAX_PENDING_SETTINGS_ACK(), constants.NGHTTP2_INTERNAL_ERROR);
      return;
    }
    submitSettings(this, this.#parser, this.#pendingSettingsCallbacks, settings, callback);
  }

  // Gracefully closes the Http2Session, allowing any existing streams to complete on their own and preventing new Http2Stream instances from being created. Once closed, http2session.destroy() might be called if there are no open Http2Stream instances.
  // If specified, the callback function is registered as a handler for the 'close' event.
  close(callback?: (...args: any[]) => void) {
    if (this.#closed || this.destroyed) return;
    this.#closed = true;
    this.#closeCalled = true;

    if (typeof callback === "function") {
      this.once("close", callback);
    }
    // node submits a graceful GOAWAY as soon as close() is called; the peer observes the shutdown
    // ('goaway' event) while in-flight streams are still allowed to finish. The session is only
    // destroyed once there is nothing in flight, and never before the GOAWAY had a chance to leave.
    this.goaway();
    this[kGoawaySent] = true;
    this.#parser?.flush?.();
    if (this.#isClosedAndIdle()) {
      // Same bounded grace the client applies: an unACKed SETTINGS or ping still
      // reaches its callback/'localSettings' before the session is destroyed.
      if (
        this.#pendingSettingsCallbacks.length > 0 ||
        (this.#pingCallbacks !== null && this.#pingCallbacks.length > 0)
      ) {
        scheduleSettingsAckGraceNT(this);
      } else {
        captureHttp2PerfFrameSnapshot(this, this.#parser);
        setImmediate(destroySessionInternally, this);
      }
    }
  }

  destroy(error: Error | number | undefined = NGHTTP2_NO_ERROR, code?: number) {
    this.#finishClosingStreams();
    // Idempotent like Node's. `destroyed` reads this latch.
    // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/http2/core.js (Http2Session#destroy)
    if (this.#destroying) {
      return;
    }
    this.#destroying = true;
    emitHttp2SessionPerf(this, this.#parser, this[bunHTTP2Socket]);
    const socket = this[bunHTTP2Socket];
    let destroysSocket = false;
    try {
      const server = this[kServer];
      if (server) {
        server[kSessions].delete(this);
      }
      if (this[kTimeout]) {
        clearTimeout(this[kTimeout]);
        this[kTimeout] = null;
      }
      cancelPendingPings(this.#pingCallbacks);
      this.#pingCallbacks = null;
      if (typeof error === "number") {
        code = error;
        error = code !== NGHTTP2_NO_ERROR ? $ERR_HTTP2_SESSION_ERROR(code) : undefined;
      }
      if (code === undefined && error != null) {
        code = constants.NGHTTP2_INTERNAL_ERROR;
      }
      if (error) {
        // Streams torn down by this destroy surface the same session error (node semantics).
        this[kSessionDestroyError] = error;
      }

      if (!this.#connected) return;
      // Only a teardown the session starts itself ends a graceful close(). A destroy() that the program calls destroys every stream.
      const endsGracefulClose = this[kInternalDestroy] === true && this.#isClosedAndIdle();
      const unread = unreadClosedStreams(this.#parser);
      this.#closed = true;
      if (socket && (!this[kGoawaySent] || code)) {
        // close() already sent GOAWAY(NO_ERROR), so only an error code is worth a second frame.
        sendGoaway(this, code || constants.NGHTTP2_NO_ERROR, 0);
      }
      const parser = this.#parser;
      if (parser) {
        // node destroys every open stream synchronously from inside session.destroy(); the native
        // dispatch below still runs for connection bookkeeping, but by then each stream is already
        // ended + destroyed (a write() racing the destroy reports write-after-end without 'error').
        // Like Node's Http2Stream._destroy: a received GOAWAY's code takes
        // precedence over the destroy code when streams are torn down.
        const streamRstCode = this[kGoawayCode] || code || constants.NGHTTP2_NO_ERROR;
        parser.forEachStream(
          FunctionPrototypeBind.$call(destroyStreamForSessionDestroy, undefined, error, streamRstCode),
        );
        parser.emitErrorToAllStreams(streamRstCode);
        // A Duplex transport can deliver the peer's answer from inside the flush below. Drop it.
        this.#parser = null;
        // detach() flushes the corked GOAWAY, and #Handlers.write drops it once the socket has ended.
        parser.detach(!error && this.#closeCalled && !hasOwnEnding(socket));
      }
      settleUnreadClosedStreams(unread, error, endsGracefulClose, !socket || socket.destroyed);
      this.#connected = false;
      if (socket) {
        destroysSocket = !!error || !this.#closeCalled;
        if (destroysSocket) {
          endThenDestroySessionSocket(socket, error);
        } else {
          // Unread inbound bytes (a late GOAWAY from the peer) would turn the close into an RST.
          socket.resume();
          socket.end();
        }
      }
    } catch (e) {
      // A throwing destroy did not destroy: argument validation (goaway's
      // validateInteger, the native session rejecting a non-numeric error
      // code) throws mid-teardown, and a corrected retry must still run.
      this.#destroying = false;
      throw e;
    }
    this[bunHTTP2Socket] = null;
    if (socket) socket[kBoundSession] = undefined;
    // No ACK can arrive now, so a retained session shouldn't pin its callers' callbacks and stores. `pendingSettingsAck` stays as it is.
    this.#pendingSettingsCallbacks.fill(null);

    // Read-and-clear the frame first: emitting 'error' with no listener throws,
    // which would skip the clear and leave a retained session pinning the store.
    const asyncFrame = this[bunHTTP2AsyncContextFrame];
    this[bunHTTP2AsyncContextFrame] = undefined;
    if (error) {
      runInFrame(asyncFrame, this.emit, this, "error", error);
    }
    // node emits the session 'close' event asynchronously (a listener attached right after
    // close()/destroy() returns must still observe it), after the socket's. Only wait for that one
    // if this call also destroys the socket: after close(), it closes when the peer does, if ever.
    // A Duplex from createConnection may never emit it (node wraps that one in a socket of its own).
    if (destroysSocket && socket instanceof net.Socket && !socket.destroyed) {
      socket.once("close", FunctionPrototypeBind.$call(emitSessionCloseNT, undefined, this, asyncFrame));
    } else {
      process.nextTick(emitSessionCloseNT, this, asyncFrame);
    }
  }
}
// Outbound-progress snapshot taken the last time the session's idle timer expired while writes
// were still pending (see sessionTimerExpired / node's chunksSentSinceLastWrite).
const kTimeoutBytesSnapshot = Symbol("timeoutBytesSnapshot");
const kTimeoutWrittenSnapshot = Symbol("timeoutWrittenSnapshot");
function sessionBytesWritten(session: Http2Session | null) {
  const socket = session?.[bunHTTP2Socket];
  return socket ? socketBytesWritten(socket) : 0;
}
let sessionHasPendingWrite = false;
function checkStreamWritePending(stream: Http2Stream) {
  if (stream.writableLength > 0) sessionHasPendingWrite = true;
}
// node setStreamTimeout (lib/internal/stream_base_commons.js): a session or stream owns an unref'd idle
// timer stored under kTimeout; activity (inbound frames, writes) refreshes it.
function setIdleTimeout(this: any, msecs: number, callback: (() => void) | undefined, session, onExpired) {
  if (this.destroyed) return this;
  this.timeout = msecs;
  msecs = getTimerDuration(msecs, "msecs");
  clearTimeout(this[kTimeout]!);
  this[kTimeout] = null;
  if (msecs === 0) {
    if (callback !== undefined) {
      validateFunction(callback, "callback");
      this.removeListener("timeout", callback);
    }
  } else {
    // Snapshot the monotonic written counter at arm time so the first expiry
    // only refreshes if bytes actually went out during the period (see
    // sessionTimerExpired for why the native handle's counter, not the JS
    // getter's drain-driven mirror).
    this[kTimeoutWrittenSnapshot] = sessionBytesWritten(session);
    this[kTimeout] = (setTimeout(onExpired, msecs, this) as NodeJS.Timeout).unref();
    if (callback !== undefined) {
      validateFunction(callback, "callback");
      this.once("timeout", callback);
    }
  }
  return this;
}

// Node's finishSessionClose without close(): socket.end() flushes and sends the FIN
// first, and the hard destroy runs a tick later - "If session.destroy() was
// called, destroy the underlying socket. Delay it a bit to try to avoid
// ECONNRESET on Windows" - so the peer reads our final frames off a FIN'd
// socket instead of observing an abortive close.
// https://github.com/nodejs/node/blob/v26.3.0/lib/internal/http2/core.js#L1188
function destroySessionSocketDelayedNT(socket: SessionSocket, error: Error | null | undefined) {
  if (!socket.destroyed) {
    socket.destroy(error);
  }
}
// What the session still owes stays behind an end or a write of the socket's own.
function hasOwnEnding(socket: SessionSocket | null | undefined) {
  return !!socket && (socket.writableEnded || socket._writableState?.writing);
}

function hideClosingSocket(session: Http2Session) {
  closingSockets?.delete(session);
}

function endThenDestroySessionSocket(socket: SessionSocket, error: Error | null | undefined) {
  // libuv completes a shutdown in the next turn of the loop, so that node polls once ahead of its immediate.
  socket.end(() => setImmediate(() => setImmediate(destroySessionSocketDelayedNT, socket, error)));
}
function destroyTransportSoon(this: $Node.Duplex) {
  if (this.writable) this.end();
  if (this.writableFinished) this.destroy();
  else this.once("finish", this.destroy);
}
// Node wraps a transport that isn't a net.Socket in a JSStreamSocket, which has allowHalfOpen off.
function closeDuplexTransportOnEnd(socket) {
  if (!(socket instanceof net.Socket)) socket.on("end", destroyTransportSoon);
}
// node callTimeout (lib/internal/http2/core.js): when the timer expires while writes are still in
// flight and bytes have reached the wire since the previous expiry, the session is not idle —
// refresh instead of emitting 'timeout' (a large flow-controlled response trickling out to a slow
// peer must not be treated as an idle connection).
function sessionTimerExpired(session: Http2Session) {
  if (session.destroyed) return;
  const parser = session[bunHTTP2Native];
  if (parser) {
    // Node compares a monotonic chunks-sent counter, not instantaneous buffer
    // levels: a write that filled and fully drained between two expiries is
    // still progress, and sampling the (empty) buffer would misread it as an
    // idle session. The native handle's bytesWritten is the live cumulative
    // counter (advanced by the parser's direct native writes); the JS socket's
    // getter only mirrors it on drain events, which the native write path does
    // not raise - reading the mirror missed every native write on Windows.
    // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/http2/core.js (callTimeout)
    const bytesWritten = sessionBytesWritten(session);
    if (bytesWritten !== (session[kTimeoutWrittenSnapshot] ?? 0)) {
      session[kTimeoutWrittenSnapshot] = bytesWritten;
      session[kTimeout]?.refresh();
      return;
    }
    sessionHasPendingWrite = false;
    parser.forEachStream(checkStreamWritePending);
    // Bytes still queued natively (flow-control or socket backpressure). A change since the
    // previous expiry means the pending writes are draining (or growing) — not an idle session.
    const nativeBuffered = parser.bufferSize();
    const previousBuffered = session[kTimeoutBytesSnapshot] ?? 0;
    if (sessionHasPendingWrite || nativeBuffered > 0 || previousBuffered > 0) {
      if (nativeBuffered !== previousBuffered) {
        session[kTimeoutBytesSnapshot] = nativeBuffered;
        session[kTimeout]?.refresh();
        return;
      }
    }
  }
  session.emit("timeout");
}
// A stream whose pending write still reaches the wire isn't idle (node's callTimeout).
function streamTimerExpired(stream: Http2Stream) {
  if (stream.destroyed) return;
  if (stream.writableLength > 0) {
    const bytesWritten = sessionBytesWritten(stream[bunHTTP2Session]);
    if (bytesWritten !== stream[kTimeoutWrittenSnapshot]) {
      stream[kTimeoutWrittenSnapshot] = bytesWritten;
      stream[kTimeout]?.refresh();
      return;
    }
  }
  stream.emit("timeout");
}
function destroySelfOnEnd(this: Http2Stream) {
  this.destroy();
}
// Like node's kMaybeDestroy, wait for 'finish' too. destroy() would swallow it.
function destroySelfOnEndAndFinish(this: Http2Stream) {
  if (this.writableEnded && !this.writableFinished) this.once("finish", destroySelfOnEnd);
  else this.destroy();
}
// An errored stream never emits 'end', so a write() after end() would leave it open forever.
function destroySelfIfErrored(this: Http2Stream) {
  if (this.errored != null) process.nextTick(destroyIfNotDestroyedNT, this);
}
// The native side fully closed the stream and freed it: streamEnd(7), or RST_STREAM(NO_ERROR) from the peer.
function destroyClosedStream(session: Http2Session, stream: Http2Stream, isResetByPeer = false) {
  if (stream.readable && !stream.rstCode && !session.destroyed) {
    // Like node's onStreamClose, wait for 'end' so a reader that attaches late still gets the buffered data.
    stream.once("end", isResetByPeer ? destroySelfOnEnd : destroySelfOnEndAndFinish);
    stream.on(EventEmitter.errorMonitor, destroySelfIfErrored);
    // A flowing stream with nothing buffered emits 'end' within a few ticks, whatever happens to its session.
    if (!stream.readableFlowing || stream.readableLength > 0) {
      stream[bunHTTP2StreamStatus] |= StreamState.AwaitsReader;
      session[bunHTTP2Native]?.releaseStream(stream.id, true);
      // Only for requests of this side's, or the peer could make a session keep any number of them.
      if (stream instanceof ClientHttp2Stream && !stream[kPush]) {
        const own = (stream[bunHTTP2StreamStatus] & StreamState.HasSignal) !== 0 ? 1 : 0;
        if (stream.listenerCount("close") > own) keepUntilClose.$call(stream, "close");
        else stream.on("newListener", keepUntilClose);
      }
    }
  } else if (!stream.writableFinished && !stream.destroyed && stream.errored == null) {
    // END_STREAM closed the stream from inside end(), or from respond() just before its end(). Destroying now would swallow 'finish'. An errored stream never emits it.
    if (!stream[kEndingWithChunk]) stream.end();
    stream.once("finish", destroySelfOnEnd);
  } else {
    stream.destroy();
  }
}
function keepUntilClose(this: ClientHttp2Stream, event: string | symbol) {
  const session = this[bunHTTP2Session] as ClientHttp2Session | null;
  if (event === "close" && session && !session.destroyed) (session[kAwaitedUnreadStreams] ??= new SafeSet()).add(this);
}
// Read before the parser is detached, which forgets them.
function unreadClosedStreams(parser: $Bindgen.H2FrameParser | null) {
  const streams: Http2Stream[] = [];
  parser?.forEachStream(stream => {
    if (!stream.destroyed) streams.push(stream);
  }, true);
  return streams;
}
// Session teardown destroys them here or they never emit 'close'.
function settleUnreadClosedStreams(
  streams: Http2Stream[],
  error: Error | null | undefined,
  endsGracefulClose: boolean,
  transportGone: boolean,
) {
  // A graceful close finishes without waiting for unread streams, so they stay readable.
  if (error == null && endsGracefulClose) return;
  for (const stream of streams) {
    // When the transport just went away, a stream with a reader keeps its buffered data.
    if (error == null && transportGone && stream.readableFlowing !== null) continue;
    stream.destroy(error != null && stream.listenerCount("error") > 0 ? error : undefined);
  }
}
function streamCancel(stream: Http2Stream) {
  stream.close(NGHTTP2_CANCEL);
}
function writeToClosedTransport(session: Http2Session, socket: TLSSocket | Socket | null | undefined) {
  session[kTransportClosed] = true;
  // allowHalfOpen keeps the socket open past 'end', and nothing else ends it once its handle closed.
  if (socket?.allowHalfOpen && !socket.writableEnded) socket.end();
  // Sent, like node's Http2Session::ClearOutgoing: a frame for a closed transport completes.
  return 1;
}

// After the socket is gone a graceful close can never complete — the parser
// is detached, so the stream's writable side has nothing left to flush
// through and 'finish'/'close' would never fire. Mirror Node's closeSession,
// which hard-destroys every stream that is still alive after the
// close(NGHTTP2_CANCEL) pass.
function streamSocketClosed(stream: Http2Stream) {
  if (!stream.destroyed) {
    stream.destroy();
  }
}
// A stream whose session was close()d before the socket finished connecting never reached the
// peer; node destroys it with ERR_HTTP2_GOAWAY_SESSION (no $ERR intrinsic exists for this code).
function rejectStreamAboveGoawayLastId(lastStreamId: number, stream: Http2Stream) {
  // RFC 9113 §6.8: the last-stream-id only covers streams this side opened, not pushed ones.
  if (typeof stream?.id === "number" && stream.id > lastStreamId && !stream[kPush]) {
    streamRejectedByGoawaySession(stream);
  }
}
function streamRejectedByGoawaySession(stream: Http2Stream) {
  if (!stream.destroyed) {
    const err = new Error("New streams cannot be created after receiving a GOAWAY");
    err.code = "ERR_HTTP2_GOAWAY_SESSION";
    // nghttp2 closes unprocessed streams with REFUSED_STREAM, the signal clients (grpc) treat
    // as safely retryable on a fresh connection.
    stream.rstCode = constants.NGHTTP2_REFUSED_STREAM;
    stream.destroy(err);
  }
}
class ClientHttp2Session extends Http2Session {
  /// close indicates that the session is shutting down (close() or destroy() was called)
  #closed: boolean = false;
  // One-shot destroy latch (Node: "if (this.destroyed) return;" opens destroy()).
  #destroying: boolean = false;
  // An error GOAWAY has arrived. destroy() follows once the streams that the peer left out are rejected.
  #failedByGoaway: boolean = false;
  // What destroy() reset the streams with.
  #streamRstCode: number = NGHTTP2_CANCEL;
  /// closeCalled tracks whether close() specifically was called: `session.closed` only reports a
  /// graceful close() in node — destroy() leaves it false while `session.destroyed` flips to true.
  #closeCalled: boolean = false;
  /// connected indicates that the connection/socket is connected
  #connected: boolean = false;

  #socket_proxy: import("node:net").Socket | import("node:tls").TLSSocket | undefined;
  #parser: $Node.H2FrameParser | null;
  #defaultScheme: string;
  #authority: string;
  #alpnProtocol: string | undefined = undefined;
  #localSettings: Settings | null = null;
  #encrypted: boolean = false;
  #maxOutstandingSettings: number = 10;
  // node's Http2Settings queue: one entry per SETTINGS frame the peer hasn't ACKed yet (null for the initial one).
  #pendingSettingsCallbacks: Array<PendingSettings | null> = [null];
  #remoteSettings: Settings | null = null;
  #pingCallbacks: Array<[PingCallback, number]> | null = null;
  // RFC 9113 reserved (pushed) streams the peer may have open at once (node session option).
  #maxReservedRemoteStreams: number = 200;
  [kOpenPushes]: number = 0;
  // The unread streams whose 'close' somebody waits for. The parser only has weak references to them.
  [kAwaitedUnreadStreams]: Set<Http2Stream> | null = null;
  #maxOriginSetSize: number = 128;
  #strictFieldWhitespaceValidation: boolean = true;
  // Requests without an id yet, like node's: they wait, in order, for the socket to connect or for a slot under the peer's SETTINGS_MAX_CONCURRENT_STREAMS.
  #pendingRequests: Set<ClientHttp2Stream> | null = null;

  static #Handlers = {
    streamPush(
      self: ClientHttp2Session,
      pushId: number,
      headersTuple: [string[], Record<string, any>, string[] | undefined],
      flags: number,
    ) {
      if (!self) return;
      // Without a 'stream' listener nothing could read the stream or handle its 'error'.
      if (self.listenerCount("stream") === 0 || self[kOpenPushes] >= self.#maxReservedRemoteStreams) {
        // Too many reserved (pushed) streams: refuse this one (node cancels it instead of
        // surfacing it).
        self.#parser?.rstStream(pushId, constants.NGHTTP2_CANCEL);
        return;
      }
      self[kOpenPushes]++;
      // PUSH_PROMISE: surface the server-pushed stream (with its REQUEST headers) on the session
      // 'stream' event; its eventual response HEADERS will fire 'push' on the pushed stream.
      let rawheaders = headersTuple[0];
      let headers = headersTuple[1];
      if (self.#strictFieldWhitespaceValidation) {
        // stripInvalidWhitespaceFields returns its input by identity when nothing was
        // stripped (the common case) — only then can the native-built object be reused.
        const filtered = stripInvalidWhitespaceFields(rawheaders);
        if (filtered !== rawheaders) {
          rawheaders = filtered;
          headers = toHeaderObject(filtered, headersTuple[2] || []);
        }
      }
      // A client never sends on a pushed stream. Like node, its writable side has finished before 'stream', so closing it isn't an abort.
      const pushedStream = new ClientHttp2Stream(pushId, self, undefined, false);
      pushedStream[kRequestHeaders] = headers;
      pushedStream[kPush] = true;
      self.#parser?.setStreamContext(pushId, pushedStream);
      publishClientStreamCreated(pushedStream, headers);
      publishClientStreamStart(pushedStream, headers);
      if (onClientStreamBodySentChannel.hasSubscribers && !pushedStream.destroyed) {
        onClientStreamBodySentChannel.publish({ stream: pushedStream });
      }
      self.emit("stream", pushedStream, headers, flags, rawheaders);
    },
    frameError: withStreamFrame(
      (self: ClientHttp2Session, stream: ClientHttp2Stream, frameType: number, errorCode: number) => {
        if (!self || typeof stream !== "object") return;
        // Emit the frameError event with the frame type and error code
        process.nextTick(emitFrameErrorEventNT, stream, frameType, errorCode);
        setImmediate(closeAfterFrameError, self, stream, errorCode);
      },
    ),
    aborted: withStreamFrame((self: ClientHttp2Session, stream: ClientHttp2Stream, error: any) => {
      if (!self || typeof stream !== "object") return;
      abortOnPeerCancel(stream);
      self.#flushPendingRequests();
      process.nextTick(emitStreamErrorNT, self, stream, error, self.#isClosedAndIdle());
    }),
    streamError: withStreamFrame((self: ClientHttp2Session, stream: ClientHttp2Stream, error: number) => {
      if (!self) return;
      // A refused push has no Http2Stream, but it can be the last stream that close() waits for.
      if (typeof stream !== "object") return self.#maybeDestroy();
      if (error === NGHTTP2_NO_ERROR) closeOnResetWithNoError(self, stream);
      self.#flushPendingRequests();
      process.nextTick(emitStreamErrorNT, self, stream, error, self.#isClosedAndIdle());
    }),
    streamEnd: withStreamFrame((self: ClientHttp2Session, stream: ClientHttp2Stream, state: number) => {
      if (!self || typeof stream !== "object") return;
      if (state === 7 && stream[kSendingHeaders]) {
        // The trailer frame submitted by an in-flight sendTrailers() fully closed the stream:
        // re-queue the close so it is not observable from inside sendTrailers() (node defers the
        // submission itself via setImmediate, see kSendingHeaders).
        process.nextTick(ClientHttp2Session.#Handlers.streamEnd, self, stream, state);
        return;
      }
      if (state == 6) {
        endReadableAtHalfClose(stream);
      } else if (state == 7 && stream.readable) {
        endInboundHalf(stream);
        stream.read(0);
      }

      // 7 = closed, in this case we already send everything and received everything
      if (state === 7) {
        markStreamClosed(stream);
        self.#flushPendingRequests();
        destroyClosedStream(self, stream);
        if (self.#isClosedAndIdle()) {
          // Deferred like close()'s own destroy: runs inside a native dispatch batch and
          // not-yet-dispatched frames must still reach JS. An outstanding settings() ACK or
          // ping gets bounded grace (scheduleSettingsAckGraceNT); its arrival completes destroy.
          if (
            self.#pendingSettingsCallbacks.length > 0 ||
            (self.#pingCallbacks !== null && self.#pingCallbacks.length > 0)
          ) {
            scheduleSettingsAckGraceNT(self);
          } else {
            captureHttp2PerfFrameSnapshot(self, self[bunHTTP2Native]);
            setImmediate(destroySessionInternally, self);
          }
        }
      } else if (state === 5) {
        // 5 = local closed aka write is closed
        markWritableDone(stream);
      }
    }),
    streamData: withStreamFrame((self: ClientHttp2Session, stream: ClientHttp2Stream, data: Buffer) => {
      if (!self || typeof stream !== "object" || !data) return;
      if (isNativeDebugEnabled) debugNativeSession(self, `handling data frame for stream ${stream.id}`);
      pushToStream(stream, data);
    }),
    streamHeaders: withStreamFrame(
      (
        self: ClientHttp2Session,
        stream: ClientHttp2Stream,
        headersTuple: [string[], Record<string, any>, string[] | undefined],
        flags: number,
      ) => {
        // close() and destroy() send their RST_STREAM later, so the rest of this read still arrives for the stream.
        if (!self || typeof stream !== "object" || stream.rstCode || stream.closed) return;
        if (self[kTimeout]) self[kTimeout].refresh();
        let rawheaders = headersTuple[0];
        let headers = headersTuple[1];
        if (self.#strictFieldWhitespaceValidation) {
          // stripInvalidWhitespaceFields returns its input by identity when nothing was
          // stripped (the common case) — only then can the native-built object be reused.
          const filtered = stripInvalidWhitespaceFields(rawheaders);
          if (filtered !== rawheaders) {
            rawheaders = filtered;
            headers = toHeaderObject(filtered, headersTuple[2] || []);
          }
        }
        const status = stream[bunHTTP2StreamStatus];
        const header_status = headers[HTTP2_HEADER_STATUS];
        const endOfStream = (flags & constants.NGHTTP2_FLAG_END_STREAM) !== 0;
        if (header_status === HTTP_STATUS_CONTINUE) {
          stream.emit("continue");
        }

        if ((status & StreamState.StreamResponded) !== 0) {
          if (endOfStream) endInboundHalf(stream);
          stream.emit("trailers", headers, flags, rawheaders);
        } else {
          if (header_status >= 100 && header_status < 200) {
            stream.emit("headers", headers, flags, rawheaders);
          } else {
            // Set the bit BEFORE dispatching synchronously to user code — a
            // 'response' handler that mutates stream state would otherwise be
            // clobbered by a stale read-modify-write (see the server-side note
            // at the stream handler above).
            stream[bunHTTP2StreamStatus] |= StreamState.StreamResponded;
            if (header_status === 421) {
              // 421 Misdirected Request
              removeOriginFromSet(self, stream);
            }
            if (onClientStreamFinishChannel.hasSubscribers && !stream.destroyed) {
              onClientStreamFinishChannel.publish({ stream, headers, flags });
            }
            if (endOfStream) endInboundHalf(stream);
            if (stream[kPush]) {
              // A pushed stream delivers its response via 'push'; the session 'stream' event already
              // fired (with the promised request headers) when the PUSH_PROMISE arrived.
              stream.emit("push", headers, flags, rawheaders);
            } else {
              // Node's ClientHttp2Session emits 'stream' only for pushed streams; a normal request's
              // response arrives solely via the stream's own 'response' event.
              const responsePerf = stream[kPerfState];
              if (responsePerf !== undefined && responsePerf.firstHeader === 0) {
                responsePerf.firstHeader = performance.now() - responsePerf.start;
              }
              stream.emit("response", headers, flags, rawheaders);
            }
          }
        }
      },
    ),
    localSettings(self: ClientHttp2Session, settings: Settings) {
      if (!self) return;
      self.#localSettings = settings;
      const acked = self.#pendingSettingsCallbacks.shift();
      // This ACK may be the only thing a gracefully closed, idle session was waiting for.
      const pingsDrained = self.#pingCallbacks === null || self.#pingCallbacks.length === 0;
      if (self.#pendingSettingsCallbacks.length === 0 && pingsDrained && self[kSettingsAckGraceTimer] !== undefined) {
        clearTimeout(self[kSettingsAckGraceTimer]);
        self[kSettingsAckGraceTimer] = undefined;
      }
      if (self.#isClosedAndIdle() && self.#pendingSettingsCallbacks.length === 0 && pingsDrained && !self.destroyed) {
        captureHttp2PerfFrameSnapshot(self, self[bunHTTP2Native]);
        setImmediate(destroySessionInternally, self);
      }
      onSettingsAck(self, settings, acked);
    },
    remoteSettings(self: ClientHttp2Session, settings: Settings) {
      if (!self) return;
      if (self[kTimeout]) self[kTimeout].refresh();
      self.#remoteSettings = settings;
      self.emit("remoteSettings", settings);
      // The peer may have raised maxConcurrentStreams: queued requests might fit now.
      self.#flushPendingRequests();
    },
    ping(self: ClientHttp2Session, payload: Buffer, isACK: boolean) {
      if (!self) return;
      if (!isACK) {
        if (self[kTimeout]) self[kTimeout].refresh();
        // node emits 'ping' only for pings initiated by the peer, not for ACKs of our own.
        self.emit("ping", payload);
      }
      if (isACK) {
        const callbacks = self.#pingCallbacks;
        if (callbacks) {
          const callbackInfo = callbacks.shift();
          if (callbackInfo) {
            const [callback, start] = callbackInfo;
            const rtt = Date.now() - start;
            const stats = self[kPerfStats];
            if (stats !== undefined) stats.pingRTT = rtt;
            callback(null, rtt, payload);
            if (callbacks.length === 0 && self.#pendingSettingsCallbacks.length === 0) {
              if (self[kSettingsAckGraceTimer] !== undefined) {
                clearTimeout(self[kSettingsAckGraceTimer]);
                self[kSettingsAckGraceTimer] = undefined;
              }
              self.#maybeDestroy();
            }
          }
        }
      }
    },
    error(self: ClientHttp2Session, errorCode: number | string, lastStreamId: number, opaqueData: Buffer) {
      if (!self) return;
      // The native parser reports the maxSessionInvalidFrames violation with a string code
      // (it is a JS-level error, not an HTTP/2 error code). A negative numeric code is an
      // nghttp2-style library error for a violation our own engine detected; node surfaces
      // those as NghttpError (code ERR_HTTP2_ERROR) via onSessionInternalError.
      const error_instance =
        errorCode === "ERR_HTTP2_TOO_MANY_INVALID_FRAMES"
          ? $ERR_HTTP2_TOO_MANY_INVALID_FRAMES()
          : typeof errorCode === "number" && errorCode < 0
            ? new NghttpError(errorCode)
            : sessionErrorFromCode(errorCode as number);
      self.destroy(error_instance);
    },

    wantTrailers: withStreamFrame((self: ClientHttp2Session, stream: ClientHttp2Stream) => {
      if (!self || typeof stream !== "object") return;
      const status = stream[bunHTTP2StreamStatus];
      if ((status & StreamState.WantTrailer) !== 0) return;
      stream[bunHTTP2StreamStatus] = status | StreamState.WantTrailer;
      if (stream.listenerCount("wantTrailers") === 0) {
        self[bunHTTP2Native]?.noTrailers(stream.id);
      } else {
        stream.emit("wantTrailers");
      }
    }),
    goaway(self: ClientHttp2Session, errorCode: number, lastStreamId: number, opaqueData: Buffer) {
      if (!self) return;
      if (self.destroyed) return;
      self[kGoawayCode] = errorCode;
      self[kGoawayLastStreamID] = lastStreamId;
      // node: once a GOAWAY is received, new streams cannot be created on this session -
      // request() throws ERR_HTTP2_GOAWAY_SESSION (clients like grpc rely on the throw to
      // fail over to a fresh connection).
      self[kReceivedGoaway] = true;
      self.emit("goaway", errorCode, lastStreamId, opaqueData || Buffer.allocUnsafe(0));
      if (errorCode !== constants.NGHTTP2_NO_ERROR) self.#failedByGoaway = true;
      // node: streams the peer did not process (id above the GOAWAY's lastStreamId) are
      // destroyed with ERR_HTTP2_GOAWAY_SESSION - clients (grpc) rely on that error class to
      // retry on a fresh connection instead of reporting a cancellation.
      self.#parser?.forEachStream(rejectStreamAboveGoawayLastId.bind(null, lastStreamId));
      // Requests still queued behind the concurrency limit never got a stream id; they can never
      // be submitted on this session, so reject them the same way.
      self.#rejectPendingRequests();
      // A GOAWAY carrying an error code is a session error: the session and every open stream
      // error with ERR_HTTP2_SESSION_ERROR; like Node, our own goaway goes out with
      // NGHTTP2_NO_ERROR since this side had no error. A graceful GOAWAY (NO_ERROR) begins a
      // shutdown: no new streams permitted, existing streams may finish naturally.
      if (errorCode === constants.NGHTTP2_NO_ERROR) {
        // A closed session may have been waiting only for the requests rejected above.
        if (self.#closed) self.#maybeDestroy();
        else self.close();
      } else if (self.closed && self.#isClosedAndIdle()) {
        // Mutual teardown: this side already sent its own graceful GOAWAY
        // (close()) and every stream is done, so the peer's error code cannot
        // affect anything user-visible - both ends agreed the connection is
        // over. Destroy cleanly instead of surfacing a session error: node
        // never observes this state (its socket is torn down before the
        // peer's late GOAWAY could be read - grpc-js forceShutdown sends
        // GOAWAY(NGHTTP2_CANCEL) at a client that just close()d, and on the
        // Windows agents the frame deterministically arrived first).
        destroySessionInternally(self);
      } else {
        self.destroy(sessionErrorFromCode(errorCode), constants.NGHTTP2_NO_ERROR);
      }
    },
    end(self: ClientHttp2Session, errorCode: number, lastStreamId: number, opaqueData: Buffer) {
      if (!self) return;
      destroySessionInternally(self);
    },
    altsvc(self: ClientHttp2Session, origin: string, value: string, streamId: number) {
      if (!self) return;
      // node.js emits value, origin, streamId
      self.emit("altsvc", value, origin, streamId);
    },
    origin(self: ClientHttp2Session, origin: string | Array<string>) {
      if (!self) return;
      const socket = self[bunHTTP2Socket];
      if (self.encrypted && socket && origin) {
        const originSet = initOriginSet(self, socket);
        const origins = $isArray(origin) ? origin : [origin];
        for (let i = 0; i < origins.length; i++) {
          if (originSet.size >= self.#maxOriginSetSize) {
            self.destroy($ERR_HTTP2_TOO_MANY_ORIGINS(self.#maxOriginSetSize));
            return;
          }
          originSet.add(origins[i]);
        }
        self.emit("origin", origins);
      }
    },
    write(self: ClientHttp2Session, buffer: Buffer, transportClosed: boolean) {
      if (!self) return -1;
      const socket = self[bunHTTP2Socket];
      if (transportClosed) return writeToClosedTransport(self, socket);
      if (socket && !socket.writableEnded && self.#connected) {
        // redirect writes to socket
        return (socket instanceof net.Socket ? socket.write(buffer) : writeFrames(socket, buffer)) === false ? 0 : 1;
      }
      return -1;
    },
  };

  #onRead(data: Uint8Array) {
    // Inbound traffic refreshes the session's idle timer (node's [kUpdateTimer]).
    if (this[kTimeout]) this[kTimeout].refresh();
    this.#parser?.read(data);
  }

  get originSet() {
    const socket = this[bunHTTP2Socket];
    if (!this.encrypted || !socket) return undefined;
    return Array.from(initOriginSet(this, socket));
  }
  get alpnProtocol() {
    return this.#alpnProtocol;
  }
  #onConnect(ignored?: IArguments): void;
  #onConnect() {
    const socket = this[bunHTTP2Socket];
    if (!socket) return;
    this.#connected = true;
    // check if h2 is supported only for TLSSocket
    if (socket instanceof TLSSocket) {
      // client must check alpnProtocol
      if (socket.alpnProtocol !== "h2") {
        socket.end();
        const error = $ERR_HTTP2_ERROR("h2 is not supported");
        this.emit("error", error);
      }
      this.#alpnProtocol = "h2";
    } else {
      this.#alpnProtocol = "h2c";
    }
    const nativeSocket = socket._handle;
    if (nativeSocket) {
      this.#parser!.setNativeSocket(nativeSocket);
      this[kDeferWriteCallback] = deferWriteCallbackForSocket(nativeSocket);
    }
    this.#parser!.flush();
  }

  // Requests made while connecting go out after the 'connect' listeners, which can still destroy() or close() the session.
  #emitConnect(socket, wasConnecting: boolean) {
    // On a transport that was already connected, Node sends a request from inside request(). So it goes out first, and close() waits for it.
    if (!wasConnecting) this.#flushPendingRequests();
    this.emit("connect", this, socket);
    // Like Node, close() rejects the requests that waited for the socket to connect.
    if (this.#closed && wasConnecting) this.#rejectPendingRequests();
    else this.#flushPendingRequests();
    // A 'connect' listener can open a request and then close(). That request still completes.
    if (this.#isClosedAndIdle()) destroySessionInternally(this);
  }

  #onClose() {
    this[kTransportClosed] = true;
    this.#parser?.readHeldInput();
    const parser = this.#parser;
    const err = this.connecting ? $ERR_SOCKET_CLOSED() : null;
    // Read before streamCancel, which can close the last open stream.
    const closedAndIdle = this.#isClosedAndIdle();
    const unread = unreadClosedStreams(parser);
    if (parser) {
      parser.forEachStream(streamCancel);
      parser.forEachStream(streamSocketClosed);
      parser.detach();
      this.#parser = null;
    }
    settleUnreadClosedStreams(unread, err, closedAndIdle, true);
    // Node's socketOnClose calls close() on a session that's still attached to the socket.
    if (!this.destroyed) this.#closeCalled = true;
    // Like Node's socketOnClose, before the session counts as destroyed.
    this.#cancelPendingRequests(err, NGHTTP2_NO_ERROR);
    this.destroy(err, NGHTTP2_NO_ERROR);
    this[bunHTTP2Socket] = null;
  }
  #onError(error: Error) {
    this.#parser?.readHeldInput();
    // See the client session's #onError: Node's socketOnError is a no-op once
    // the session has been detached from the socket, so a transport error that
    // races our own teardown is not re-reported.
    if (this.destroyed) {
      return;
    }
    if (this.#closed) {
      destroySessionInternally(this);
      return;
    }
    if (isEconnresetAfterGoaway(this, error)) {
      destroySessionInternally(this);
      return;
    }
    if (this.listenerCount("error") === 0 && (error as NodeJS.ErrnoException)?.code === "ECONNRESET") {
      // A transport teardown on a session nobody observes (an idle pooled
      // connection dropped by the peer): shut down quietly - the destroy
      // still errors any remaining streams. Anything else (handshake
      // failure, ECONNREFUSED, ...) keeps Node's EventEmitter contract and
      // surfaces when unobserved.
      destroySessionInternally(this);
      return;
    }
    this.destroy(error);
  }
  #onDrain() {
    const parser = this.#parser;
    if (parser) {
      parser.flush(true);
    }
  }
  get connecting() {
    const socket = this[bunHTTP2Socket];
    if (!socket) {
      return false;
    }
    return socket.connecting || false;
  }
  get connected() {
    return this[bunHTTP2Socket]?.connecting === false;
  }
  get destroyed() {
    // Like Node's flag, true before a teardown reaches the first stream. The socket slot is cleared last.
    return this.#destroying || this.#failedByGoaway || this[bunHTTP2Socket] === null;
  }
  get encrypted() {
    return this.#encrypted;
  }
  get closed() {
    return this.#closeCalled;
  }

  get remoteSettings(): Partial<Settings> {
    if (this[bunHTTP2Socket] === null || this.connecting) return {};
    return (this.#remoteSettings ??= getDefaultSettings());
  }

  get localSettings() {
    if (this[bunHTTP2Socket] === null || this.connecting) return {};
    return (this.#localSettings ??= getDefaultSettings());
  }

  get pendingSettingsAck() {
    return this.#pendingSettingsCallbacks.length > 0;
  }

  get type() {
    return 1;
  }
  unref() {
    // Generic-stream sockets (e.g. duplexPair) have no unref; node treats it as a no-op.
    const socket = this[bunHTTP2Socket];
    if (typeof socket?.unref === "function") return socket.unref();
  }
  ref() {
    const socket = this[bunHTTP2Socket];
    if (typeof socket?.ref === "function") return socket.ref();
  }
  setNextStreamID(id: number) {
    if (this.destroyed) throw $ERR_HTTP2_INVALID_SESSION();

    validateNumber(id, "id");
    if (id <= 0 || id > kMaxStreams) throw $ERR_OUT_OF_RANGE("id", `> 0 and <= ${kMaxStreams}`, id);
    this.#parser?.setNextStreamID(id);
  }
  setTimeout(msecs: number, callback?: () => void) {
    // node's setStreamTimeout: the session owns its own unref'd idle timer under kTimeout
    // (refreshed on inbound frames and writes), it does not arm the socket's timeout.
    return setIdleTimeout.$call(this, msecs, callback, this, sessionTimerExpired);
  }
  ping(payload?: ArrayBufferView | PingCallback, callback?: PingCallback) {
    if (this.destroyed) throw $ERR_HTTP2_INVALID_SESSION();
    if (typeof payload === "function") {
      callback = payload;
      payload = undefined;
    }
    if (payload) {
      validateBuffer(payload, "payload");
      if (payload.byteLength !== 8) throw $ERR_HTTP2_PING_LENGTH();
    }
    validateFunction(callback, "callback");

    const cb = makeHttp2Ping(callback!);
    const parser = this.#parser;
    if (!parser || !this[bunHTTP2Socket]) {
      process.nextTick(cb, $ERR_HTTP2_PING_CANCEL(), 0, payload);
      return false;
    }
    if (parser.ping(payload || kEmptyPingPayload, (this.#pingCallbacks ??= []), [cb, Date.now()]) === false) {
      process.nextTick(cb, $ERR_HTTP2_PING_CANCEL(), 0, payload);
      return false;
    }
    return true;
  }

  setLocalWindowSize(windowSize: number) {
    if (this.destroyed) throw $ERR_HTTP2_INVALID_SESSION();

    validateWindowSize(windowSize);
    return this.#parser?.setLocalWindowSize?.(windowSize);
  }
  get socket() {
    // After the session detaches from its socket node reports undefined, even
    // when the proxy had been handed out earlier.
    const socket = this[bunHTTP2Socket] ?? closingSockets?.get(this);
    if (!socket) return undefined;
    if (this.#socket_proxy) return this.#socket_proxy;
    this.#socket_proxy = new Proxy(this, proxySocketHandler);
    return this.#socket_proxy;
  }
  get state() {
    return this.#parser?.getCurrentState() ?? {};
  }

  settings(settings: Settings, callback?: SettingsCallback) {
    if (this.destroyed) throw $ERR_HTTP2_INVALID_SESSION();
    // node treats an omitted/undefined settings object as an empty update.
    if (settings === undefined) settings = {} as Settings;
    validateSettings(settings);
    if (callback) validateFunction(callback, "callback");
    // node: when more SETTINGS are submitted than maxOutstandingSettings allows un-ACKed, the
    // session is destroyed with ERR_HTTP2_MAX_PENDING_SETTINGS_ACK (surfaced via 'error').
    if (this.#pendingSettingsCallbacks.length >= this.#maxOutstandingSettings) {
      this.destroy($ERR_HTTP2_MAX_PENDING_SETTINGS_ACK(), constants.NGHTTP2_INTERNAL_ERROR);
      return;
    }
    submitSettings(this, this.#parser, this.#pendingSettingsCallbacks, settings, callback);
  }

  constructor(url: string | URL, options?: Http2ConnectOptions, listener?: ConnectListener) {
    super();

    if (typeof options === "function") {
      listener = options;
      options = undefined;
    }

    assertIsObject(options, "options");
    options = { ...options };

    const { maxOriginSetSize } = options;
    if (maxOriginSetSize != null) {
      validateNumber(maxOriginSetSize, "options.maxOriginSetSize", 0);
      this.#maxOriginSetSize = maxOriginSetSize;
    }

    assertIsArray(options.remoteCustomSettings, "options.remoteCustomSettings");
    if (options.remoteCustomSettings) {
      options.remoteCustomSettings = [...options.remoteCustomSettings];
      if (options.remoteCustomSettings.length > MAX_ADDITIONAL_SETTINGS) throw $ERR_HTTP2_TOO_MANY_CUSTOM_SETTINGS();
    }

    if (options.strictSingleValueFields !== undefined) {
      validateBoolean(options.strictSingleValueFields, "options.strictSingleValueFields");
    } else {
      options.strictSingleValueFields = true;
    }

    validateConnectionWindowSize(options);

    if (typeof url === "string") url = new URL(url);

    assertIsObject(url, "authority", ["string", "Object", "URL"]);

    if (options.maxReservedRemoteStreams !== undefined) {
      this.#maxReservedRemoteStreams = options.maxReservedRemoteStreams;
    }
    if (options.strictFieldWhitespaceValidation === false) {
      this.#strictFieldWhitespaceValidation = false;
    }

    const protocol = url.protocol || options?.protocol || "https:";
    this.#defaultScheme = StringPrototypeSlice.$call(protocol, 0, -1);
    const port = url.port ? parseInt(url.port, 10) : protocol === "http:" ? 80 : 443;

    let host = "localhost";
    if (url.hostname) {
      host = url.hostname;
      if (host[0] === "[") host = host.slice(1, -1);
    } else if (url.host) {
      host = url.host;
    }

    // Store computed authority like Node.js does (session[kAuthority] = `${host}:${port}`).
    // node derives the default authority from the TLS servername when one is configured (the
    // SNI the client presents), falling back to the URL host. Only the *authority* uses the
    // servername - the connection itself still goes to the URL host.
    const authorityHost =
      typeof options?.servername === "string" && options.servername !== "" ? options.servername : host;
    // node always includes the port: session[kAuthority] = `${servername || host}:${port}`.
    {
      // IPv6 literals need brackets when appending the port (e.g., [::1]:8080)
      const needsBrackets =
        StringPrototypeIncludes.$call(authorityHost, ":") && !StringPrototypeStartsWith.$call(authorityHost, "[");
      this.#authority = needsBrackets ? `[${authorityHost}]:${port}` : `${authorityHost}:${port}`;
    }

    let constructorThrew = false;
    function onConnect(this: ClientHttp2Session) {
      if (constructorThrew) return;
      // The parser's construction re-enters JS and can drain the tick queue, so a
      // connect that fires from that drain arrives before the constructor finished.
      if (this.#parser === undefined) {
        process.nextTick(onConnect.bind(this));
        return;
      }
      try {
        this.#onConnect();
      } catch (e) {
        this.destroy(e as Error);
      }
      // Outside the try, so a listener that throws doesn't destroy the session.
      if (connectOnNextTick) this.#emitConnect(socket, false);
      else process.nextTick(() => this.#emitConnect(socket, true));
    }

    // h2 with ALPNProtocols
    let socket: TLSSocket | Socket;
    if (typeof options?.maxOutstandingSettings === "number") {
      this.#maxOutstandingSettings = Math.max(1, options.maxOutstandingSettings);
    }
    let connectOnNextTick = false;
    if (typeof options?.createConnection === "function") {
      socket = options.createConnection(url, options);
      this[bunHTTP2Socket] = socket;
      socket[kCarriesHttp2] = true;

      if (socket.connecting || socket.secureConnecting) {
        const connectEvent = socket instanceof tls.TLSSocket ? "secureConnect" : "connect";
        socket.once(connectEvent, onConnect.bind(this));
      } else {
        connectOnNextTick = true;
      }
    } else {
      // Like node, https only: https://github.com/nodejs/node/blob/v26.3.0/lib/internal/http2/core.js#L3638
      if (protocol === "https:") initializeOptions(options);
      socket = connectWithProtocol(
        protocol,
        options
          ? {
              host,
              port: String(port),
              ALPNProtocols: ["h2"],
              ...options,
            }
          : {
              host,
              port: String(port),
              ALPNProtocols: ["h2"],
            },
        onConnect.bind(this),
      );
      this[bunHTTP2Socket] = socket;
      socket[kCarriesHttp2] = true;
    }
    this.#encrypted = socket instanceof TLSSocket;
    const nativeSocket = socket._handle;
    this[kDeferWriteCallback] = deferWriteCallbackForSocket(nativeSocket);

    try {
      const nativeSettings = nativeSessionSettings(options);
      this.#localSettings = initialLocalSettings(nativeSettings);
      // #onConnect attaches the native socket; frames written before that (the preface) queue.
      updateOptionsBuffer(nativeSettings);
      debug?.("Http2Session %s: created", sessionName(this.type));
      if (isNativeDebugEnabled) debugNativeSession(this, "session created");
      this.#parser = new H2FrameParser({
        context: this,
        settings: nativeSettings,
        optionsBuffer,
        handlers: ClientHttp2Session.#Handlers,
      });
      const { connectionWindowSize } = options;
      if (connectionWindowSize !== undefined) this.#parser.setLocalWindowSize(connectionWindowSize);
    } catch (e) {
      // The caller never gets this session, so close the socket it started connecting.
      constructorThrew = true;
      this[bunHTTP2Socket] = null;
      socket.destroy();
      throw e;
    }
    socket.on("data", this.#onRead.bind(this));
    // on("data") leaves a socket paused that was handed over after pause() and unshift().
    socket.resume();
    socket.on("drain", this.#onDrain.bind(this));
    socket.on("close", this.#onClose.bind(this));
    socket.on("error", this.#onError.bind(this));
    closeDuplexTransportOnEnd(socket);
    initHttp2SessionPerf(this, "client");
    if (connectOnNextTick) {
      // Queued only now that the session is fully built: the parser's construction
      // re-enters JS, which can drain the tick queue, and an earlier-queued onConnect
      // would then run against a session whose #parser is not assigned yet.
      process.nextTick(onConnect.bind(this));
    }
    if (typeof listener === "function") this.once("connect", listener);
  }

  // Gracefully closes the Http2Session, allowing any existing streams to complete on their own and preventing new Http2Stream instances from being created. Once closed, http2session.destroy() might be called if there are no open Http2Stream instances.
  // If specified, the callback function is registered as a handler for the 'close' event.
  close(callback?: (...args: any[]) => void) {
    if (this.#closed || this.destroyed) return;
    this.#closed = true;
    this.#closeCalled = true;

    if (typeof callback === "function") {
      this.once("close", callback);
    }
    // node submits a graceful GOAWAY as soon as close() is called; the peer observes the shutdown
    // ('goaway' event) while in-flight streams are still allowed to finish. The session is only
    // destroyed once there is nothing in flight, and never before the GOAWAY had a chance to leave.
    this.goaway();
    this[kGoawaySent] = true;
    this.#parser?.flush?.();
    // Requests queued while the socket is still connecting count as in-flight too: they are
    // rejected with ERR_HTTP2_GOAWAY_SESSION from #onConnect (node's requestOnConnect), not
    // canceled by an early destroy.
    //
    // A settings() whose ACK has not arrived also keeps the graceful close from destroying
    // the session yet: node always observes that ACK before it gets here because it batches
    // the SETTINGS frame into the same write as the request (so the ACK beats the response),
    // and the vendored tests close() from the response's 'end' relying on it. The wait is
    // bounded: an ACK is mandatory (RFC 9113 6.5.3) and arrives one round-trip later; the
    // localSettings dispatch finishes the deferred destroy, and a dead socket still tears
    // the session down. destroy() remains immediate.
    this.#maybeDestroy();
  }

  // Finishes a graceful close() once no stream is open and no request is queued.
  #maybeDestroy() {
    if (!this.#closed || this.#destroying || this.destroyed) return;
    if (!this.#isClosedAndIdle() || (this.#pendingRequests !== null && this.#pendingRequests.size > 0)) return;
    // An unACKed ping gets the same bounded grace as an unACKed SETTINGS, so its callback gets an RTT, not a cancel error.
    if (this.#pendingSettingsCallbacks.length > 0 || (this.#pingCallbacks !== null && this.#pingCallbacks.length > 0)) {
      scheduleSettingsAckGraceNT(this);
    } else {
      captureHttp2PerfFrameSnapshot(this, this.#parser);
      setImmediate(destroySessionInternally, this);
    }
  }

  [kRemoveQueuedRequest](req: ClientHttp2Stream) {
    req[kQueuedRequest] = undefined;
    if (this.#pendingRequests?.delete(req)) this.#maybeDestroy();
  }

  // Like nghttp2, a reset drops a request that waits for a stream slot. Returns false for one made before the connect, which node still sends.
  [kCancelQueuedRequest](req: ClientHttp2Stream) {
    if (!this.#connected || req[kQueuedRequest] === undefined) return false;
    scheduleDestroyIfNotDestroyed(req);
    this[kRemoveQueuedRequest](req);
    return true;
  }

  #rejectPendingRequests() {
    const pendingRequests = this.#pendingRequests;
    if (pendingRequests === null) return;
    this.#pendingRequests = null;
    for (const req of pendingRequests) {
      runInFrame(req[bunHTTP2AsyncContextFrame], streamRejectedByGoawaySession, undefined, req);
    }
  }

  // Requests that wait for the connect or for a stream slot never reached the wire. Like Node, cancel them with ERR_HTTP2_STREAM_CANCEL, whose cause is the session's error.
  #cancelPendingRequests(error: Error | null | undefined, code: number | undefined) {
    const pendingRequests = this.#pendingRequests;
    this.#pendingRequests = null;
    if (pendingRequests === null || pendingRequests.size === 0) return;
    const cancelError = createPendingStreamCancelError(error);
    const sessionCode = this[kGoawayCode] || code;
    for (const req of pendingRequests) {
      if (!req.destroyed) {
        // Without a code, Http2Stream#_destroy picks NGHTTP2_INTERNAL_ERROR for the cancel error, like Node.
        if (sessionCode && !req.rstCode) req.rstCode = sessionCode;
        req.destroy(cancelError);
      }
    }
  }

  destroy(error?: Error | number | null, code?: number) {
    // Idempotent like Node's. `destroyed` reads this latch.
    // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/http2/core.js (Http2Session#destroy)
    if (this.#destroying) {
      return;
    }
    const socket = this[bunHTTP2Socket];
    if (this.#closed && !this.#connected && !this.#parser) {
      // Nothing left to tear down. Do NOT latch here: latching on this
      // early-out left the session permanently un-destroyable when a
      // redundant destroy() ran first (zombie sessions on the darwin agents:
      // half-torn sockets surfacing ECONNRESET, writes into closed handles).
      return;
    }
    this.#destroying = true;
    emitHttp2SessionPerf(this, this.#parser, socket);
    let destroysSocket = false;
    try {
      if (this[kTimeout]) {
        clearTimeout(this[kTimeout]);
        this[kTimeout] = null;
      }
      cancelPendingPings(this.#pingCallbacks);
      this.#pingCallbacks = null;
      if (error === undefined) {
        // node's signature is destroy(error = NGHTTP2_NO_ERROR, code): the defaulted error is a
        // number and replaces code, so destroy(undefined, code) is destroy(). An explicit code only
        // reaches the wire next to an Error (or null).
        code = undefined;
      } else if (typeof error === "number") {
        code = error;
        error = code !== constants.NGHTTP2_NO_ERROR ? $ERR_HTTP2_SESSION_ERROR(code) : undefined;
      }
      if (code === undefined && error != null) {
        code = constants.NGHTTP2_INTERNAL_ERROR;
      }
      if (error) {
        // Streams torn down by this destroy surface the same session error (node semantics).
        this[kSessionDestroyError] = error;
      }
      // Only a teardown the session starts itself ends a graceful close(). A destroy() that the program calls destroys every stream.
      const endsGracefulClose = this[kInternalDestroy] === true && this.#isClosedAndIdle();
      const unread = unreadClosedStreams(this.#parser);
      this.#closed = true;
      this.#cancelPendingRequests(error, code);
      if (socket && (!this[kGoawaySent] || code)) {
        // close() already sent GOAWAY(NO_ERROR), so only an error code is worth a second frame.
        sendGoaway(this, code || constants.NGHTTP2_NO_ERROR, 0);
      }
      const parser = this.#parser;
      if (parser) {
        // node cancels streams still open when their session is destroyed: each gets
        // ERR_HTTP2_STREAM_CANCEL (or the session error when one was provided), with the CANCEL
        // rst code.
        if (this[kSessionDestroyError] == null && error == null) {
          this[kSessionDestroyError] = createPendingStreamCancelError();
        }
        // Like Node's Http2Stream._destroy: a received GOAWAY's code takes
        // precedence over the destroy code when streams are torn down.
        const streamRstCode = this[kGoawayCode] || (code !== undefined ? code : constants.NGHTTP2_CANCEL);
        // The native sweep completes queued writes, so destroy the streams first or they emit 'drain'.
        if (typeof streamRstCode === "number") {
          this.#streamRstCode = streamRstCode;
          parser.forEachStream(
            FunctionPrototypeBind.$call(cancelStreamForSessionDestroy, undefined, this, streamRstCode),
          );
        }
        this[bunHTTP2SessionTeardownFrame] = $getInternalField($asyncContext, 0);
        try {
          parser.emitErrorToAllStreams(streamRstCode);
        } finally {
          this[bunHTTP2SessionTeardownFrame] = kNoSessionTeardown;
        }
        this.#parser = null;
        // Flushes the corked GOAWAY, so the socket ends afterwards (see the server session's destroy).
        parser.detach(!error && this.#closeCalled && !hasOwnEnding(socket));
      }
      settleUnreadClosedStreams(unread, error, endsGracefulClose, !socket || socket.destroyed);
      this.#connected = false;
      if (socket) {
        destroysSocket = !!error || !this.#closeCalled;
        if (destroysSocket) {
          endThenDestroySessionSocket(socket, error);
        } else {
          // Unread inbound bytes (a late GOAWAY from the peer) would turn the close into an RST.
          socket.resume();
          socket.end();
        }
      }
    } catch (e) {
      // A throwing destroy did not destroy: argument validation (goaway's
      // validateInteger, the native session rejecting a non-numeric error
      // code) throws mid-teardown, and a corrected retry must still run.
      this.#destroying = false;
      throw e;
    }
    this.#parser = null;
    this[kAwaitedUnreadStreams] = null;
    this[bunHTTP2Socket] = null;
    // No ACK can arrive now, so a retained session shouldn't pin its callers' callbacks and stores. `pendingSettingsAck` stays as it is.
    this.#pendingSettingsCallbacks.fill(null);

    // Read-and-clear the frame first: emitting 'error' with no listener throws,
    // which would skip the clear and leave a retained session pinning the store.
    const asyncFrame = this[bunHTTP2AsyncContextFrame];
    this[bunHTTP2AsyncContextFrame] = undefined;
    if (error) {
      runInFrame(asyncFrame, this.emit, this, "error", error);
    }
    // node emits the session 'close' event asynchronously (a listener attached right after
    // close()/destroy() returns must still observe it), after the socket's. Only wait for that one
    // if this call also destroys the socket: after close(), it closes when the peer does, if ever.
    // A Duplex from createConnection may never emit it (node wraps that one in a socket of its own).
    if (destroysSocket && socket instanceof net.Socket && !socket.destroyed) {
      if (error || this[kInternalDestroy]) {
        this.#closingSocket = socket;
        socket.once("close", FunctionPrototypeBind.$call(this.#onClosingSocketClose, this));
      }
      socket.once("close", FunctionPrototypeBind.$call(emitSessionCloseNT, undefined, this, asyncFrame));
    } else {
      process.nextTick(emitSessionCloseNT, this, asyncFrame);
    }
  }

  #closingSocket: SessionSocket | undefined;
  #onClosingSocketClose() {
    this.#closingSocket = undefined;
  }

  request(headers?: HeadersObject | any[] | null, options?: ClientRequestOptions) {
    // Set once a stream id was allocated.
    let allocated = false;
    try {
      // node validates arguments synchronously and only defers session-state failures
      // (destroyed/closed/GOAWAY) to the returned stream, so bad options throw even on
      // a destroyed session (lib/internal/http2/core.js request()).
      if (options !== undefined) {
        if (options.endStream !== undefined) validateBoolean(options.endStream, "options.endStream");
        if (options.parent !== undefined) validateNumber(options.parent, "options.parent", 0);
        if (options.exclusive !== undefined) validateBoolean(options.exclusive, "options.exclusive");
        if (options.silent !== undefined) validateBoolean(options.silent, "options.silent");
      }
      if (!this.destroyed && (this[kReceivedGoaway] || this.closed)) {
        // node: a closed (close() called / GOAWAY pending) session reports
        // ERR_HTTP2_GOAWAY_SESSION on the stream (verified node v26.3.0); the test
        // contract accepts a synchronous throw of the same error.
        const err = new Error("New streams cannot be created after receiving a GOAWAY");
        err.code = "ERR_HTTP2_GOAWAY_SESSION";
        throw err;
      }

      // Raw (flat [name, value, ...] array) headers form: missing pseudo-header
      // defaults are prepended and the pairs are encoded on the wire in their
      // given order. The derived object form (original-case keys, array values
      // for duplicates) backs sentHeaders.
      let rawHeadersList: any[] | null = null;
      if (headers == undefined) {
        headers = {};
      } else if ($isArray(headers)) {
        const raw = headers;
        let method, scheme, authority, path, protocol;
        for (let i = 0; i < raw.length; i += 2) {
          const key = raw[i];
          if (typeof key !== "string" || key.charCodeAt(0) !== 0x3a /* ':' */) continue;
          const lowered = key.toLowerCase();
          const value = raw[i + 1];
          if (lowered === HTTP2_HEADER_METHOD) method = value;
          else if (lowered === HTTP2_HEADER_SCHEME) scheme = value;
          else if (lowered === HTTP2_HEADER_AUTHORITY) authority = value;
          else if (lowered === HTTP2_HEADER_PATH) path = value;
          else if (lowered === HTTP2_HEADER_PROTOCOL) protocol = value;
        }
        const additionalPseudoHeaders: any[] = [];
        if (method === undefined) {
          method = HTTP2_METHOD_GET;
          additionalPseudoHeaders.push(HTTP2_HEADER_METHOD, method);
        }
        if (method !== HTTP2_METHOD_CONNECT || protocol !== undefined) {
          // `raw` is a flat [name, value, ...] array - scan the name slots for a host header
          // instead of reading a string key off the array.
          let rawHasHost = false;
          for (let i = 0; i < raw.length; i += 2) {
            if (typeof raw[i] === "string" && (raw[i] as string).toLowerCase() === HTTP2_HEADER_HOST) {
              rawHasHost = true;
              break;
            }
          }
          if (authority === undefined && !rawHasHost) {
            authority = this.#authority;
            additionalPseudoHeaders.push(HTTP2_HEADER_AUTHORITY, authority);
          }
          if (scheme === undefined) {
            scheme = this.#defaultScheme;
            additionalPseudoHeaders.push(HTTP2_HEADER_SCHEME, scheme);
          }
          if (path === undefined) {
            additionalPseudoHeaders.push(HTTP2_HEADER_PATH, "/");
          }
        } else {
          if (authority === undefined) throw $ERR_HTTP2_CONNECT_AUTHORITY();
          if (scheme !== undefined) throw $ERR_HTTP2_CONNECT_SCHEME();
          if (path !== undefined) throw $ERR_HTTP2_CONNECT_PATH();
        }
        rawHeadersList = additionalPseudoHeaders.length ? additionalPseudoHeaders.concat(raw) : raw;
        const headersObject = headerListToObject(rawHeadersList);
        if (raw[sensitiveHeaders] !== undefined) {
          headersObject[sensitiveHeaders] = raw[sensitiveHeaders];
        }
        headers = headersObject;
      } else if (!$isObject(headers)) {
        throw $ERR_INVALID_ARG_TYPE("headers", "object", headers);
      } else {
        headers = { ...headers };
      }

      // Copy options so user-supplied getters run now, before the header block
      // is encoded — a getter that re-entrantly calls request() would otherwise
      // reorder header blocks on the wire (Node does the same).
      if ($isObject(options)) {
        options = { ...options };
      }

      if ($isObject(options) && "weight" in options) {
        // RFC 9113 deprecated priority signalling: node emits DEP0194 when the option is present
        // and ignores it. HEADERS frames never carry priority fields.
        if (!priorityWeightDeprecationWarned) {
          priorityWeightDeprecationWarned = true;
          process.emitWarning(
            "Priority signaling has been deprecated as of RFC 9113.",
            "DeprecationWarning",
            "DEP0194",
          );
        }
      }

      const sensitives = headers[sensitiveHeaders];
      // Note: the sensitiveHeaders symbol stays on the object — the native header walk skips
      // symbol keys, and deleting it here would flip the object into dictionary mode,
      // pessimizing every later property access on it.
      if (sensitives !== undefined && !$isArray(sensitives)) {
        throw $ERR_INVALID_ARG_VALUE("headers[http2.neverIndex]", sensitives);
      }
      const sensitiveNames = buildSensitiveNames(sensitives);
      assertNoConnectionHeaders(headers);
      // node keeps the never-index list visible on the request's sentHeaders (symbol keys are
      // not iterated by the wire-encoding path, so re-attaching is safe).
      if (sensitives !== undefined) headers[sensitiveHeaders] = sensitives;

      // RFC 9113 §8.5: CONNECT must carry an explicit :authority and no :scheme/:path — validated
      // before any defaults are applied.
      if (headers[":method"] === HTTP2_METHOD_CONNECT && headers[":protocol"] === undefined) {
        if (!headers[":authority"]) {
          throw $ERR_HTTP2_CONNECT_AUTHORITY();
        }
        if (headers[":scheme"] !== undefined) {
          throw $ERR_HTTP2_CONNECT_SCHEME();
        }
        if (headers[":path"] !== undefined) {
          throw $ERR_HTTP2_CONNECT_PATH();
        }
      }

      // node injects defaulted pseudo-headers in this order: :method, :authority, :scheme,
      // :path - the object's insertion order is the wire order.
      let method: string = headers[":method"];
      if (!method) {
        method = "GET";
        headers[":method"] = method;
      }
      let authority = headers[":authority"];
      if (!authority) {
        // Use precomputed authority (like Node.js's session[kAuthority])
        authority = this.#authority;
        if (!headers["host"]) {
          headers[":authority"] = authority;
        }
      }

      if (method !== HTTP2_METHOD_CONNECT || headers[":protocol"] !== undefined) {
        if (!headers[":scheme"]) {
          headers[":scheme"] = this.#defaultScheme;
        }

        if (headers[":path"] == undefined) {
          headers[":path"] = "/";
        }
      }

      if (this.destroyed) {
        // Callers can read `session.socket` right after request().
        const closingSocket = this.#closingSocket;
        if (closingSocket) {
          (closingSockets ??= new (require("internal/primordials").SafeWeakMap)()).set(this, closingSocket);
          queueMicrotask(FunctionPrototypeBind.$call(hideClosingSocket, undefined, this));
        }
        const req = new ClientHttp2Stream(undefined, this, headers);
        process.nextTick(destroyWithInvalidSessionNT, req);
        publishClientStreamCreated(req, headers);
        return req;
      }

      let rejectContentLengthOnNoPayload = false;
      if (NoPayloadMethods.has(method.toUpperCase())) {
        // Like Node, a payload-meaningless method only defaults endStream to
        // true when the caller expressed no preference; an explicit endStream
        // (validated above) is honored, so { endStream: false } stays open.
        if (!options || !$isObject(options)) {
          options = { endStream: true };
        } else if (options.endStream === undefined) {
          options = { ...options, endStream: true };
        }
        // nghttp2 resets a request whose HEADERS carry END_STREAM and a nonzero content-length (async PROTOCOL_ERROR).
        if (options.endStream) {
          for (const key of Object.keys(headers)) {
            if (key.toLowerCase() === "content-length") {
              const value = headers[key];
              if (value !== undefined && String(value) !== "0") {
                rejectContentLengthOnNoPayload = true;
                break;
              }
            }
          }
        }
      }

      {
        // nghttp2 rejects :path values containing control characters, SP or DEL at send time and
        // surfaces it as a stream error rather than a synchronous throw; mirror that. Validate
        // before a stream id is allocated AND before the concurrency queue, so queued requests are
        // validated exactly like immediate ones.
        const path = headers[":path"];
        if (typeof path === "string") {
          for (let i = 0; i < path.length; i++) {
            const c = path.charCodeAt(i);
            if (c <= 0x20 || c === 0x7f) {
              const req = new ClientHttp2Stream(undefined, this, headers);
              req.authority = authority;
              req[kHeadRequest] = method === HTTP2_METHOD_HEAD;
              process.nextTick(rejectRequestNT, this, req);
              process.nextTick(emitEventNT, req, "ready");
              publishClientStreamCreated(req, headers);
              return req;
            }
          }
        }
      }

      if (rejectContentLengthOnNoPayload) {
        // Reject before a stream id is allocated and before the concurrency queue, so queued
        // requests are validated exactly like immediate ones. No native stream state means no
        // late native callbacks; node surfaces this as a stream error with no 'end' event.
        const req = new ClientHttp2Stream(undefined, this, headers);
        req.authority = authority;
        req[kHeadRequest] = method === HTTP2_METHOD_HEAD;
        process.nextTick(rejectRequestNT, this, req);
        process.nextTick(emitEventNT, req, "ready");
        publishClientStreamCreated(req, headers);
        return req;
      }

      // Like Node, a request whose signal is already aborted never touches the
      // wire: the stream is created without an id and destroyed synchronously
      // with an AbortError (_destroy skips the RST for id-less streams).
      // Sending an RST for a stream the peer never saw is a connection error
      // that makes conforming servers reply with GOAWAY.
      let signal;
      if ($isObject(options) && options.signal) {
        // Node validates the signal before reading .aborted: any object with an
        // 'aborted' property passes (so a duck-typed { aborted: true } takes
        // the abort fast path), while objects without one and non-objects
        // throw ERR_INVALID_ARG_TYPE synchronously.
        signal = options.signal;
        validateAbortSignal(signal, "options.signal");
        if (signal.aborted) {
          const req = new ClientHttp2Stream(undefined, this, headers);
          // The writable side is ended first (endStream requests), so the stream is destroyed
          // without counting as aborted — only the AbortError is reported.
          if (options.endStream) req.end();
          publishClientStreamCreated(req, headers);
          req.destroy($makeAbortError(undefined, { cause: signal.reason }));
          return req;
        }
      }

      const wireHeaders = stringifyFields(rawHeadersList !== null ? rawHeadersList : headers);
      // A request made before the socket finished connecting, or while the peer's
      // SETTINGS_MAX_CONCURRENT_STREAMS limit leaves no slot, is not submitted yet — node returns
      // a "pending" stream (no id) and sends its HEADERS frame once the session connects / a slot
      // frees, keeping stream id allocation in submission order. Deferring until connect is what
      // lets a stream destroyed before connect never reach the wire.
      const parser = this.#parser;
      // A getter or a toString() has run since the check above.
      if (!parser || this.destroyed) {
        const req = new ClientHttp2Stream(undefined, this, headers);
        process.nextTick(destroyWithInvalidSessionNT, req);
        publishClientStreamCreated(req, headers);
        return req;
      }
      // 0 if the limit leaves no slot.
      const stream_id: number =
        this.#connected && (this.#pendingRequests === null || this.#pendingRequests.size === 0)
          ? reserveStreamId(parser)
          : 0;
      // getNextStream() can run another session's transport.
      const refused = this.destroyed || this.closed || this[kReceivedGoaway];
      if (stream_id === 0 || refused) {
        if (stream_id > 0) parser.setStreamContext(stream_id, undefined);
        // The encoder only sees the headers when the request is submitted, and request() has to throw now.
        parser.validateRequest(wireHeaders);
        const req = new ClientHttp2Stream(undefined, this, headers);
        req.authority = authority;
        req[kHeadRequest] = method === HTTP2_METHOD_HEAD;
        if (!refused) {
          // Preserve both forms: the on-wire (array) form keeps duplicate-header interleaving the
          // object form cannot represent; the object form is what diagnostics channels publish.
          req[kQueuedRequest] = {
            headers,
            wireHeaders,
            sensitiveNames,
            options,
          };
          (this.#pendingRequests ??= new SafeSet()).add(req);
        } else if (this[kReceivedGoaway] || !this.destroyed) {
          process.nextTick(streamRejectedByGoawaySession, req);
        } else {
          const error = this[kSessionDestroyError] ?? createPendingStreamCancelError();
          process.nextTick(destroyUnsentRequestNT, req, error, this.#streamRstCode);
        }
        // node corks every Http2Stream until its native handle is assigned; same here so
        // synchronous writes after a queued request() batch through _writev once the slot frees.
        req.cork();
        process.nextTick(uncorkNT, req);
        setupRequestEndAndSignal(req, options, signal);
        publishClientStreamCreated(req, headers);
        return req;
      }

      if (stream_id < 0) {
        const req = new ClientHttp2Stream(undefined, this, headers);
        process.nextTick(failRequestNT, req);
        publishClientStreamCreated(req, headers);
        return req;
      }
      const req = new ClientHttp2Stream(stream_id, this, headers);
      req.authority = authority;
      req[kHeadRequest] = method === HTTP2_METHOD_HEAD;
      allocated = true;
      parser.request(stream_id, req, wireHeaders, sensitiveNames, options);
      allocated = false;
      // Bun's own one-tick cork. Node uncorks inside request() on a connected session. Chunks written in this tick go out together through _writev.
      req.cork();
      process.nextTick(uncorkNT, req);
      // On a connected session Node publishes `bodySent`, `start` and `created`, in that order.
      publishClientStreamCreated(req, headers);
      publishClientStreamStart(req, headers);
      setupRequestEndAndSignal(req, options, signal);
      process.nextTick(emitEventNT, req, "ready");
      return req;
    } catch (e: any) {
      // Nothing reached the wire, so the session is still usable. Node only throws here.
      if (allocated) {
        this.#flushPendingRequests();
        if (this.#isClosedAndIdle()) setImmediate(destroySessionInternally, this);
      }
      throw e;
    }
  }

  // close() or destroy() was called and no stream is open on the wire.
  #isClosedAndIdle() {
    return this.#closed && !this.#parser?.hasOpenStreams();
  }

  // Submits requests queued behind the peer's SETTINGS_MAX_CONCURRENT_STREAMS limit while slots
  // are available, in the order they were made.
  #flushPendingRequests() {
    const queue = this.#pendingRequests;
    if (queue === null || queue.size === 0) return;
    for (const req of queue) {
      const queued = req[kQueuedRequest];
      // A GOAWAY or destroy() during this loop detaches the queue and destroys what's left in it.
      if (queued === undefined) continue;
      const parser = this.#parser;
      if (this.destroyed || !parser) {
        // The session is gone: queued requests never reached the wire, cancel them.
        req.rstCode = constants.NGHTTP2_CANCEL;
        req.destroy();
        continue;
      }
      const stream_id = reserveStreamId(parser);
      if (stream_id === 0) break;
      if (req[kQueuedRequest] === undefined) {
        // Another session's transport ran inside getNextStream() and submitted or destroyed the request.
        if (stream_id > 0) parser.setStreamContext(stream_id, undefined);
        continue;
      }
      queue.delete(req);
      req[kQueuedRequest] = undefined;
      // Like node, submit in the request() caller's async context, not the context of whatever freed the slot.
      runInFrame(req[bunHTTP2AsyncContextFrame], this.#submitQueuedRequest, this, parser, req, stream_id, queued);
    }
    // A closed session's last queued request can fail above without ever opening a stream.
    this.#maybeDestroy();
  }

  #submitQueuedRequest(
    parser: $Bindgen.H2FrameParser,
    req: ClientHttp2Stream,
    stream_id: number,
    { headers, wireHeaders, sensitiveNames, options }: NonNullable<ClientHttp2Stream[typeof kQueuedRequest]>,
  ) {
    if (stream_id < 0) {
      process.nextTick(failRequestNT, req);
      return;
    }
    req[kSetStreamId](stream_id);
    try {
      if (typeof options === "undefined") {
        parser.request(stream_id, req, wireHeaders, sensitiveNames);
      } else {
        parser.request(stream_id, req, wireHeaders, sensitiveNames, options);
      }
    } catch (err) {
      // Native rejected the headers and closed the stream, which the peer never heard of.
      if (!req.destroyed) req.destroy(err as Error);
      return;
    }
    startQueuedRequest(req, headers);
  }
  static connect(url: string | URL, options?: Http2ConnectOptions, listener?: ConnectListener) {
    return new ClientHttp2Session(url, options, listener);
  }

  get [bunHTTP2Native]() {
    return this.#parser;
  }
}

function connect(url: string | URL, options?: Http2ConnectOptions, listener?: ConnectListener) {
  return ClientHttp2Session.connect(url, options, listener);
}

function setupCompat(this: Http2Server | Http2SecureServer, ev: string | symbol) {
  if (ev === "request") {
    this.removeListener("newListener", setupCompat);
    const options = this[bunSocketServerOptions];
    const ServerRequest = options?.Http2ServerRequest || Http2ServerRequest;
    const ServerResponse = options?.Http2ServerResponse || Http2ServerResponse;
    this.on("stream", FunctionPrototypeBind.$call(onServerStream, this, ServerRequest, ServerResponse));
  }
}

function sessionOnError(this: ServerHttp2Session, error: Error) {
  this[kServer]?.emit("sessionError", error, this);
}
function sessionOnTimeout(this: ServerHttp2Session) {
  if (this.destroyed || this.closed) return;
  const server = this[kServer]!;
  if (!server.emit("timeout", this)) {
    destroySessionInternally(this);
  }
}
/**
 * This function closes all active sessions gracefully.
 * @param {*} server the underlying server whose sessions to be closed
 */
function closeAllSessions(server: Http2Server | Http2SecureServer) {
  const sessions = server[kSessions];
  if (sessions.size > 0) {
    for (const session of sessions) {
      session.close();
    }
  }
}

function connectionListener(this: Http2Server | Http2SecureServer, socket: SessionSocket) {
  const options = this[bunSocketServerOptions] || {};
  if (socket.alpnProtocol === false || socket.alpnProtocol === "http/1.1") {
    if (options.allowHTTP1 === true) {
      // Fallback to HTTP/1.1
      return require("node:_http_server")._connectionListener.$call(this, socket);
    }
    // Let event handler deal with the socket

    if (!this.emit("unknownProtocol", socket)) {
      // Install a timeout if the socket was not successfully closed, then
      // destroy the socket to ensure that the underlying resources are
      // released.
      const timer: NodeJS.Timeout = setTimeout(() => {
        if (!socket.destroyed) {
          socket.destroy();
        }
      }, options.unknownProtocolTimeout);
      // Un-reference the timer to avoid blocking of application shutdown and
      // clear the timeout if the socket was successfully closed.
      timer.unref();

      socket.once("close", () => clearTimeout(timer));

      // We don't know what to do, so let's just tell the other side what's
      // going on in a format that they *might* understand.
      socket.end(
        "HTTP/1.0 403 Forbidden\r\n" +
          "Content-Type: text/plain\r\n\r\n" +
          "Missing ALPN Protocol, expected `h2` to be available.\n" +
          "If this is a HTTP request: The server was not " +
          "configured with the `allowHTTP1` option or a " +
          "listener for the `unknownProtocol` event.\n",
      );
    }
    return;
  }
  // setup session
  const session = new ServerHttp2Session(socket, options, this);

  session.on("error", sessionOnError);
  const timeout = this.timeout;
  if (timeout) session.setTimeout(timeout, sessionOnTimeout);
  this.emit("session", session);
  if (options.origins && $isArray(options.origins)) {
    try {
      session.origin(...options.origins);
    } catch (e) {
      session.emit("frameError", HTTP2_HEADER_ORIGIN, e, 0);
    }
  }
}

function validateConnectionWindowSize({ connectionWindowSize }: { connectionWindowSize?: number }) {
  if (connectionWindowSize !== undefined) validateInt32(connectionWindowSize, "options.connectionWindowSize", 1);
}

function initializeOptions(options) {
  assertIsObject(options, "options");
  options = { ...options };
  assertIsObject(options.settings, "options.settings");
  options.settings = { ...options.settings };

  assertIsArray(options.remoteCustomSettings, "options.remoteCustomSettings");
  if (options.remoteCustomSettings) {
    options.remoteCustomSettings = [...options.remoteCustomSettings];
    if (options.remoteCustomSettings.length > MAX_ADDITIONAL_SETTINGS) throw $ERR_HTTP2_TOO_MANY_CUSTOM_SETTINGS();
  }

  if (options.strictSingleValueFields !== undefined) {
    validateBoolean(options.strictSingleValueFields, "options.strictSingleValueFields");
  }

  validateConnectionWindowSize(options);

  if (options.maxSessionInvalidFrames !== undefined)
    validateUint32(options.maxSessionInvalidFrames, "options.maxSessionInvalidFrames");

  if (options.maxSessionRejectedStreams !== undefined) {
    validateUint32(options.maxSessionRejectedStreams, "options.maxSessionRejectedStreams");
  }

  if (options.unknownProtocolTimeout !== undefined)
    validateUint32(options.unknownProtocolTimeout, "options.unknownProtocolTimeout");
  else options.unknownProtocolTimeout = 10000;

  // Initialize http1Options bag for HTTP/1 fallback when allowHTTP1 is true.
  options.http1Options = { ...options.http1Options };
  if (options.Http1IncomingMessage !== undefined) {
    options.http1Options.IncomingMessage ??= options.Http1IncomingMessage;
  }
  if (options.Http1ServerResponse !== undefined) {
    options.http1Options.ServerResponse ??= options.Http1ServerResponse;
  }

  options.Http2ServerRequest ||= Http2ServerRequest;
  options.Http2ServerResponse ||= Http2ServerResponse;
  return options;
}

// node's Http2Server and Http2SecureServer close() return undefined, unlike net.Server's.
type WithVoidClose<S> = Omit<S, "close" | "emit"> & {
  close(callback?: (err?: Error) => void): void;
  emit(event: string | symbol, ...args: any[]): boolean;
};
type Http2ServerBase = new (...args: ConstructorParameters<typeof net.Server>) => WithVoidClose<$Node.NetServer>;
type Http2SecureServerBase = new (...args: ConstructorParameters<typeof tls.Server>) => WithVoidClose<$Node.TLSServer>;

class Http2Server extends (net.Server as unknown as Http2ServerBase) {
  timeout = 0;
  [kSessions]: Set<ServerHttp2Session> = new SafeSet();
  constructor(options?, onRequestHandler?: RequestHandler) {
    if (typeof options === "function") {
      onRequestHandler = options;
      options = {};
    }
    options = initializeOptions(options);
    super(options);
    this[kSessions] = new SafeSet();
    this[kOptions] = { settings: options.settings || {} };

    this.setMaxListeners(0);

    // node registers connectionListener at construction time (before any user listener), so it
    // also runs for manually emitted 'connection' events and is not lost when captureRejections
    // installs an own `emit` on the instance (which would shadow a prototype emit override).
    this.on("connection", connectionListener);
    this.on("newListener", setupCompat);
    if (typeof onRequestHandler === "function") {
      this.on("request", onRequestHandler);
    }
  }

  setTimeout(ms: number, callback?: () => void) {
    if (callback !== undefined && typeof callback !== "function") {
      throw $ERR_INVALID_ARG_TYPE("callback", "function", callback);
    }
    this.timeout = ms;
    if (typeof callback === "function") {
      this.on("timeout", callback);
    }
    return this;
  }
  updateSettings(settings: Settings) {
    validateSettings(settings);
    const options = this[bunSocketServerOptions];
    if (options) {
      options.settings = { ...options.settings, ...settings };
    }
    this[kOptions].settings = { ...this[kOptions].settings, ...settings };
  }

  close(callback?: (err?: Error) => void) {
    super.close(callback);
    closeAllSessions(this);
  }
}

Http2Server.prototype[EventEmitter.captureRejectionSymbol] = function (err, event, ...args) {
  switch (event) {
    case "stream": {
      const { 0: stream } = args as [ServerHttp2Stream];
      if (stream.sentHeaders) {
        stream.destroy(err as Error);
      } else {
        stream.respond({ [HTTP2_HEADER_STATUS]: 500 });
        stream.end();
      }
      break;
    }
    case "request": {
      const { 1: res } = args as [Http2ServerRequest, Http2ServerResponse];
      if (!res.headersSent && !res.finished) {
        // Don't leak headers.
        for (const name of res.getHeaderNames()) {
          res.removeHeader(name);
        }
        res.statusCode = 500;
        res.end(STATUS_CODES[500]);
      } else {
        res.destroy();
      }
      break;
    }
    default:
      net.Server.prototype[EventEmitter.captureRejectionSymbol]!.$call(this, err, event, ...args);
  }
};

function onErrorSecureServerSession(this: Http2SecureServer, err: Error, socket: TLSSocket) {
  if (!this.emit("clientError", err, socket)) {
    // The handshake-failed socket has no 'error' listener yet; destroying it with the error
    // would crash the process with an uncaught exception. The failure has already been
    // surfaced through 'tlsClientError'/'clientError'.
    if (!socket.destroyed) socket.destroy();
  }
}

function emitFrameErrorEventNT(stream: Http2Stream, frameType: number, errorCode: number) {
  stream.emit("frameError", frameType, errorCode, stream.id);
}
function closeAfterFrameError(session: ServerHttp2Session | ClientHttp2Session, stream: Http2Stream, code: number) {
  stream.close(code);
  session.close();
}
const kNumericHTTP1Options = [
  "keepAliveTimeout",
  "keepAliveTimeoutBuffer",
  "headersTimeout",
  "requestTimeout",
  "connectionsCheckingInterval",
  "maxHeaderSize",
];
class Http2SecureServer extends (tls.Server as unknown as Http2SecureServerBase) {
  declare keepAliveTimeout: number | undefined;
  declare headersTimeout: number | undefined;
  declare requestTimeout: number | undefined;
  declare keepAliveTimeoutBuffer: number | undefined;
  declare connectionsCheckingInterval: number | undefined;
  declare maxHeadersCount: number | null;
  declare maxRequestsPerSocket: number | undefined;
  declare maxHeaderSize: number | undefined;
  declare insecureHTTPParser: boolean | undefined;
  declare httpValidation: "insecure" | "relaxed" | "strict" | undefined;
  declare joinDuplicateHeaders: boolean | undefined;
  declare requireHostHeader: boolean | undefined;
  timeout = 0;
  [kSessions]: Set<ServerHttp2Session> = new SafeSet();
  constructor(options?, onRequestHandler?: RequestHandler) {
    options = initializeOptions(options);
    if (!options.ALPNCallback) {
      options.ALPNProtocols = ["h2"];
      if (options.allowHTTP1 === true) (options.ALPNProtocols as string[]).push("http/1.1");
    }
    super(options, connectionListener);
    this[kSessions] = new SafeSet();
    this[kOptions] = { settings: options.settings };
    this.setMaxListeners(0);
    this.on("newListener", setupCompat);
    if (options.allowHTTP1 === true) {
      const { storeHTTPOptions, setupConnectionsTracking } = require("node:_http_server");
      const http1Options = { ...options, ...options.http1Options };
      // Bun 1.4 took a numeric string (an environment variable) for these, and any number for the flag.
      for (const name of kNumericHTTP1Options) {
        const value = http1Options[name];
        if (typeof value === "string" && value.trim() !== "" && Number.isFinite(+value)) http1Options[name] = +value;
      }
      const { insecureHTTPParser } = http1Options;
      if (typeof insecureHTTPParser === "number") http1Options.insecureHTTPParser = insecureHTTPParser !== 0;
      storeHTTPOptions.$call(this, http1Options);
      this.maxHeadersCount = http1Options.maxHeadersCount ?? null;
      this.maxRequestsPerSocket = http1Options.maxRequestsPerSocket ?? 0;
      this.on("listening", setupConnectionsTracking);
    }
    if (typeof onRequestHandler === "function") {
      this.on("request", onRequestHandler);
    }
    this.on("tlsClientError", onErrorSecureServerSession);
  }
  setTimeout(ms: number, callback?: () => void) {
    if (callback !== undefined && typeof callback !== "function") {
      throw $ERR_INVALID_ARG_TYPE("callback", "function", callback);
    }
    this.timeout = ms;
    if (typeof callback === "function") {
      this.on("timeout", callback);
    }
    return this;
  }
  updateSettings(settings: Settings) {
    validateSettings(settings);
    const options = this[bunSocketServerOptions];
    if (options) {
      options.settings = { ...options.settings, ...settings };
    }
    this[kOptions].settings = { ...this[kOptions].settings, ...settings };
  }
  // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/http2/core.js#L3475-L3487
  close(callback?: (err?: Error) => void) {
    super.close(callback);
    if (this[bunSocketServerOptions]?.allowHTTP1 === true) {
      require("node:_http_server").httpServerPreClose(this);
    }
    closeAllSessions(this);
  }
  closeIdleConnections() {
    if (this[bunSocketServerOptions]?.allowHTTP1 === true) {
      require("node:_http_server").Server.prototype.closeIdleConnections.$call(this);
    }
  }
}
function createServer(options?, onRequestHandler?: RequestHandler) {
  return new Http2Server(options, onRequestHandler);
}
function createSecureServer(options?, onRequestHandler?: RequestHandler) {
  return new Http2SecureServer(options, onRequestHandler);
}
// Establishes a server-side HTTP/2 session over an arbitrary already-connected Duplex
// (https://nodejs.org/api/http2.html#http2performserverhandshakesocket-options).
function performServerHandshake(socket: SessionSocket, options = {}) {
  options = initializeOptions(options);
  return new ServerHttp2Session(socket, options, undefined);
}
function getDefaultSettings() {
  return { __proto__: null, ...kDefaultSettings };
}

const http2Connect = connect;
Object.defineProperty(connect, promisify.custom, {
  __proto__: null,
  value: function connect(authority: string | URL, options?: Http2ConnectOptions) {
    const { promise, resolve, reject } = Promise.withResolvers();
    try {
      const server = http2Connect(authority, options, () => {
        server.removeListener("error", reject);
        return resolve(server);
      });
      server.once("error", reject);
    } catch (e) {
      // node calls connect() inside the Promise executor, so a throw rejects the promise.
      reject(e);
    }
    return promise;
  },
});

export default {
  constants,
  createServer,
  createSecureServer,
  getDefaultSettings,
  getPackedSettings,
  getUnpackedSettings,
  performServerHandshake,
  sensitiveHeaders,
  Http2ServerRequest,
  Http2ServerResponse,
  connect,
  ClientHttp2Session,
  // Internals consumed by the ported node test suite through the --expose-internals shim in
  // test common (require('internal/http2/core') etc.). Symbol.for-keyed so the public module
  // shape stays identical to node's.
  [Symbol.for("::bunhttp2internals::")]: {
    core: {
      Http2Session,
      ServerHttp2Session,
      ClientHttp2Session,
      Http2Stream,
      ServerHttp2Stream,
      ClientHttp2Stream,
    },
    util: {
      assertIsObject,
      assertIsArray,
      assertWithinRange,
      assertValidPseudoHeader,
      sessionName,
      NghttpError,
      getAuthority,
      toHeaderObject,
      updateOptionsBuffer,
    },
    binding: { optionsBuffer },
  },
};
