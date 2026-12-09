"use on demand";
import { Buf, listed, trimAsciiEnd, trimAsciiStart, zeros } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isAsciiDigit, isSame, isText, isTextInAnyCase, kept, lower } from "../../rust/bytes.ts";
import { Ref, USIZE_MAX, caught, failureOf, holdsFor, isSomeAnd, unreachable, wrappingAdd } from "../../rust/core.ts";
import { displayed, eqIgnoreAsciiCase, formatted } from "../../rust/formatting.ts";
import { asUtf8, isSameInAnyCase } from "../../rust/highway.ts";
import { maxU64, saturatingAddU32, saturatingMulU32, saturatingSubI8, saturatingSubU64, usizeOf } from "../../rust/integers.ts";
import { anyFrom } from "../../rust/lists.ts";
import { type Aim, aim, aimed, boxed } from "../../rust/pointers.ts";
import { absent } from "../../rust/system.ts";
import { Vec, only, pinned } from "../../rust/vec.ts";
import { Ordered, Relaxed, catchUp, ch, int, letters, u64, wrapU64 } from "dough";
import { TLS1_3_VERSION } from "../boringssl-sys/boringssl.ts";
import { type ServerIdentity, serverIdentity } from "../boringssl/index.ts";
import { copyLowercase, trimLeft } from "../bun-alloc/index.ts";
import { boundedArrayAlignedDefault } from "../bun-core/bounded-array.ts";
import { cStrRefToCstr } from "../bun-core/c-str-list.ts";
import { BUN_FEATURE_FLAG_EXPERIMENTAL_HTTP2_CLIENT, BUN_FEATURE_FLAG_EXPERIMENTAL_HTTP3_CLIENT } from "../bun-core/env-var.ts";
import { DISABLE_COMPRESSION_IN_HTTP_CLIENT, ENABLE_KEEPALIVE, IS_FETCH_PRECONNECT_SUPPORTED } from "../bun-core/feature-flags.ts";
import { ThrownParseIntError, escapeControlCharsFmt_BStr, itoa, parseUnsigned, redactedNpmUrl } from "../bun-core/fmt.ts";
import { handleOom2, rawSliceIsEmpty, user_agent } from "../bun-core/global.ts";
import { isIpHost, stripIpv6Brackets } from "../bun-core/ip-address.ts";
import { Destination, enableColorFor, printTintedTo, printTo } from "../bun-core/output.ts";
import type { Progress as ProgressProgress } from "../bun-core/progress.ts";
import { indexOfCharUsize, splitOnceChar } from "../bun-core/string/immutable.ts";
import { stringViewBorrowUtf8 } from "../bun-core/string/index.ts";
import { MutableString } from "../bun-core/string/mutable-string.ts";
import { StringPointer, newRacyCell_U8s8192, racyCellGet, zBoxAsZstr, zBoxFromBytes, zStrNulTerminate } from "../bun-core/util.ts";
import { autoContextEql_U64, autoContextHash_U64 } from "../collections/array-hash-map.ts";
import type { MultiArrayListHeaderEntry } from "../collections/index.ts";
import { usizeTryFromWide } from "../common/answers.ts";
import { dropAsyncHTTP, dropHTTPRequestBody, dropInternalState } from "../common/members.ts";
import { OF_TEXT_TABLE } from "../common/tables.ts";
import { ownDrop_3 } from "../common/traits.ts";
import type { Loader } from "../dotenv/env-loader.ts";
import { matches } from "../dotenv/no-proxy.ts";
import type { SystemErrno } from "../errno/linux-errno.ts";
import { Encoding, encodingFromToken, encodingIsCompressed } from "../http-types/encoding.ts";
import { Header, Headers, multiArrayListItemsName, multiArrayListItemsValue } from "../http-types/etag.ts";
import {
  Method,
  type MethodRef,
  MethodRefKind,
  methodAsStr,
  methodHasRequestBody,
  methodRefEq,
  methodRefFrom,
  methodRefHasBody,
  methodRefHasRequestBody,
  methodRefIsIdempotent,
  methodRefKnown,
} from "../http-types/method.ts";
import { FetchRedirect, parseContentLengthStrict } from "../http-types/mime-type.ts";
import {
  ACTIVE_REQUESTS_COUNT,
  type AsyncHTTP,
  MAX_SIMULTANEOUS_REQUESTS,
  basicAuthorization,
  httpThreadTimerRead,
  releasePastPeak,
} from "./async-http.ts";
import { CertificateInfo } from "./certificate-info.ts";
import type { CompressOption } from "./compress-body.ts";
import { UnfinishedStream } from "./decompressor.ts";
import { CertError, ErrorKind, type HttpErrorError, ThrownHttpErrorError, errorFromHttp1ErrorError } from "./error.ts";
import {
  ClientSession,
  OfH2ClientClientSessionClientSession,
  h2ClientClientSessionClientSessionTagUnionMember_2,
} from "./h2-client/client-session.ts";
import { PendingConnect } from "./h2-client/pending-connect.ts";
import type { Stream as HttpH2ClientStreamStream } from "./h2-client/stream.ts";
import type { Stream as HttpH3ClientStreamStream } from "./h3-client/stream.ts";
import { HeaderValueIterator, connectionHeaderKeepAlive, foldTransferEncoding } from "./header-value-iterator.ts";
import {
  type HTTPContext,
  PeerVerification,
  httpContextCloseSocket,
  httpContextEnterClient,
  httpContextEnterClient_FalseFn,
  httpContextTagAsH2,
  httpContextTerminateSocket,
  peerVerificationCmp,
} from "./httpcontext.ts";
import {
  type HTTPRequestBody,
  HTTPRequestBodyKind,
  StreamFraming,
  httpRequestBodyIsStream,
  httpRequestBodyLen,
} from "./httprequest-body.ts";
import { HttpThread, WriteMessageType } from "./httpthread.ts";
import {
  EXACT_SIZE_INFLATE_MAX,
  HTTPStage,
  InternalState,
  ToChunkedDecoderOfInternalState,
  TransportEnd,
  WHOLE_INFLATE_BUDGET,
} from "./internal-state.ts";
import { ProxyTunnel } from "./proxy-tunnel.ts";
import { ThrownTunnelClosed } from "./records.ts";
import { type Endpoints, type Event, EventKind, Hop, type Tracing, endpointsOf, textOfHead } from "./request-trace.ts";
import { BODY_HIGH_WATER_MARK, Field, type Signals } from "./signals.ts";
import type { SSLConfig } from "./ssl-config.ts";
import { CurlFormatter, headerFormatterFmt, responseFormatterFmt, traceLinePrefix } from "./verbose.ts";
import { type ChunkedDecoder, chunkedDecoderDecode } from "../http1/chunked.ts";
import { Http1ErrorError, ThrownHttp1ErrorError } from "../http1/error.ts";
import { HeadOptions, Response } from "../http1/response.ts";
import type { StreamBuffer } from "../io/pipe-writer.ts";
import { type SSL, SSL_get_peer_cert_chain, SSL_set_tlsext_host_name, skX509Value } from "../model/boringssl-sys/boringssl.ts";
import type { BoundedArrayAligned } from "../model/core/bounded-array.ts";
import { type ControlFlow, ControlFlowKind } from "../model/core/ops/control-flow.ts";
import { flush } from "../model/core/output.ts";
import {
  type HTTPClientResultCallback,
  handleResponseBodyFromMultiplePackets,
  handleResponseBodyFromSinglePacket,
  processReceivedBody,
  sendPartialResult,
} from "../model/http.ts";
import { requestBodySendBufferCapacity, wakeup } from "../model/http/http-thread.ts";
import { isRemoved } from "../model/removable-features/state.ts";
import { checkServerIdentity } from "../model/uws/ssl-wrapper.ts";
import { AliasableBox, type RefPtr, detachLifetime } from "../ptr/index.ts";
import { lastErrno } from "../sys/index.ts";
import { Feature } from "../trim/removable-features/index.ts";
import { URL, joinWithoutFragment } from "../url/index.ts";
import { US_BUN_VERIFY_ERROR_T_PEER_DISCONNECTED } from "../uws-sys/index.ts";
import {
  type InternalSocket,
  newSocketHandlerGetNativeHandle,
  newSocketHandlerIsClosed,
  newSocketHandlerIsClosedOrHasError,
  newSocketHandlerIsShutdown,
  newSocketHandlerPauseStream,
  newSocketHandlerRejectSend,
  newSocketHandlerResumeStream,
  newSocketHandlerSetInlineReject,
  newSocketHandlerSetKeepAlive,
  newSocketHandlerSetTimeout,
  newSocketHandlerShutdown,
  newSocketHandlerSslMut,
  newSocketHandlerWriteCheckError,
} from "../uws-sys/socket.ts";
import { socketGroupErrno } from "../uws-sys/socket-group.ts";
import type { SSLWrapper } from "../uws/index.ts";
import { Wyhash } from "../wyhash/index.ts";

const ALPN_H1_TABLE: Bytes = listed([8, ch("h"), ch("t"), ch("t"), ch("p"), ch("/"), ch("1"), ch("."), ch("1")]);

const ALPN_H2_H1_TABLE: Bytes = listed([2, ch("h"), ch("2"), 8, ch("h"), ch("t"), ch("t"), ch("p"), ch("/"), ch("1"), ch("."), ch("1")]);

const ALPN_H2_TABLE: Bytes = listed([2, ch("h"), ch("2")]);

export const enum HTTPVerboseLevel {
  None,
  Headers,
  Curl,
}

/**
 * A request whose `checkServerIdentity` is its own closure neither takes nor
 * returns a pooled socket on its `https:` hops: a closure has no identity a
 * pool key could compare. An `http:` hop, where the closure cannot run, pools
 * as usual. Decided per hop in `beginAttempt()`, because `url` already names the
 * next hop by the time a redirect releases this hop's socket.
 */
export const enum PoolBypass {
  Off,
  /** Asked for, and the hop in progress is `http:`. */
  NotThisHop,
  /** Asked for, and the hop in progress is `https:`. */
  ThisHop,
}

export const enum Protocol {
  Http1_1,
  Http2,
  Http3,
}

const CROSSORIGINSTRIPPEDREQUESTHEADERS_MAX_LEN: usize = 19;

const CROSSORIGINSTRIPPEDREQUESTHEADERS_MIN_LEN: usize = 4;

const REQUESTBODYHEADERS_MAX_LEN: usize = 16;

const REQUESTBODYHEADERS_MIN_LEN: usize = 12;

const VALUES_CROSS_ORIGIN_STRIPPED_REQUEST_HEADERS: [true, true, true, true] = [true, true, true, true];

/** The headers that the client itself acts on. */
const enum KnownHeader {
  Accept,
  AcceptEncoding,
  AltSvc,
  Connection,
  ContentEncoding,
  ContentLength,
  Host,
  IfModifiedSince,
  KeepAlive,
  LastModified,
  Location,
  TransferEncoding,
  UserAgent,
}

const VALUES_REQUEST_BODY_HEADERS: [true, true, true, true] = [true, true, true, true];

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function crossoriginstrippedrequestheadersGetAsciiCaseInsensitive(key: Bytes): true | null {
  if (key.length < CROSSORIGINSTRIPPEDREQUESTHEADERS_MIN_LEN || key.length > CROSSORIGINSTRIPPEDREQUESTHEADERS_MAX_LEN) return null;
  const buf = zeros(19);
  const buf2 = buf.subarray(0, key.length);
  const count = Math.min(buf2.length, key.length);
  for (let i = 0; i < count; i++) {
    const src = key[i];
    buf2[i] = lower(src);
  }
  const all: Lasting<true[]> = [
    VALUES_CROSS_ORIGIN_STRIPPED_REQUEST_HEADERS[0],
    VALUES_CROSS_ORIGIN_STRIPPED_REQUEST_HEADERS[1],
    VALUES_CROSS_ORIGIN_STRIPPED_REQUEST_HEADERS[2],
    VALUES_CROSS_ORIGIN_STRIPPED_REQUEST_HEADERS[3],
  ];
  const at = crossoriginstrippedrequestheadersKeyIndex(buf2);
  return at < 4 ? all[at] : null;
}

/** Declaration-order index of `key`, or `u32::MAX` for a miss. */
function crossoriginstrippedrequestheadersKeyIndex(key: Bytes): u32 {
  "use inline";
  switch (key.length) {
    case 4:
      if (isText(key, "host")) return 3;
      return 0xffffffff;
    case 6:
      if (isText(key, "cookie")) return 2;
      return 0xffffffff;
    case 13:
      if (isText(key, "authorization")) return 0;
      return 0xffffffff;
    case 19:
      if (isText(key, "proxy-authorization")) return 1;
      return 0xffffffff;
    default:
      return 0xffffffff;
  }
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function knownheadersGetAsciiCaseInsensitive(key: Bytes): KnownHeader | null {
  switch (key.length) {
    case 4:
      if (isTextInAnyCase(key, "host")) return KnownHeader.Host;
      break;
    case 6:
      if (isTextInAnyCase(key, "accept")) return KnownHeader.Accept;
      break;
    case 7:
      if (isTextInAnyCase(key, "alt-svc")) return KnownHeader.AltSvc;
      break;
    case 8:
      if (isTextInAnyCase(key, "location")) return KnownHeader.Location;
      break;
    case 10:
      if (isTextInAnyCase(key, "connection")) return KnownHeader.Connection;
      if (isTextInAnyCase(key, "keep-alive")) return KnownHeader.KeepAlive;
      if (isTextInAnyCase(key, "user-agent")) return KnownHeader.UserAgent;
      break;
    case 13:
      if (isTextInAnyCase(key, "last-modified")) return KnownHeader.LastModified;
      break;
    case 14:
      if (isTextInAnyCase(key, "content-length")) return KnownHeader.ContentLength;
      break;
    case 15:
      if (isTextInAnyCase(key, "accept-encoding")) return KnownHeader.AcceptEncoding;
      break;
    case 16:
      if (isTextInAnyCase(key, "content-encoding")) return KnownHeader.ContentEncoding;
      break;
    case 17:
      if (isTextInAnyCase(key, "if-modified-since")) return KnownHeader.IfModifiedSince;
      if (isTextInAnyCase(key, "transfer-encoding")) return KnownHeader.TransferEncoding;
      break;
  }
  return null;
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function requestbodyheadersGetAsciiCaseInsensitive(key: Bytes): true | null {
  if (key.length < REQUESTBODYHEADERS_MIN_LEN || key.length > REQUESTBODYHEADERS_MAX_LEN) return null;
  const buf = zeros(16);
  const buf2 = buf.subarray(0, key.length);
  const count = Math.min(buf2.length, key.length);
  for (let i = 0; i < count; i++) {
    const src = key[i];
    buf2[i] = lower(src);
  }
  const all: Lasting<true[]> = [
    VALUES_REQUEST_BODY_HEADERS[0],
    VALUES_REQUEST_BODY_HEADERS[1],
    VALUES_REQUEST_BODY_HEADERS[2],
    VALUES_REQUEST_BODY_HEADERS[3],
  ];
  const at = requestbodyheadersKeyIndex(buf2);
  return at < 4 ? all[at] : null;
}

/** Declaration-order index of `key`, or `u32::MAX` for a miss. */
function requestbodyheadersKeyIndex(key: Bytes): u32 {
  "use inline";
  const x = key.length;
  if (x === 12) {
    if (isText(key, "content-type")) return 3;
    return 0xffffffff;
  }
  if (x === 16) {
    if (isText(key, "content-encoding")) return 0;
    if (isText(key, "content-language")) return 1;
    if (isText(key, "content-location")) return 2;
    return 0xffffffff;
  }
  return 0xffffffff;
}

/** Which redirects the request's credential headers survive. */
export const enum RedirectCredentialsPolicy {
  /** fetch(): https://fetch.spec.whatwg.org/#concept-http-redirect-fetch */
  SameOrigin,
  /** `bun install`: also http -> https on the same hostname, from port 80 to port 443 or on one port. */
  HttpsUpgrade,
}

/** Ownership transfers to the user once the headers phase completes. */
export class HTTPResponseMetadata implements Value {
  constructor(
    readonly response: Pinned<Response>,
    /** In `response.headers.buf`. */
    readonly url: StringPointer,
  ) {}

  statusText(): Bytes {
    "use inline";
    return this.response.getStatusText();
  }

  getUrl(): Bytes {
    "use inline";
    return this.response.headers.asStr(this.url);
  }

  header(name: Bytes): Bytes | null {
    return this.response.headers.get(name);
  }

  headerIfOtherIsAbsent(name: Bytes, other: Bytes): Bytes | null {
    "use inline";
    const header = this.header(name);
    return header !== null && this.header(other) === null ? header : null;
  }
}

const enum HTTPUpgradeState {
  None,
  Pending,
  Upgraded,
}

export class Flags implements Value {
  constructor(
    public disableTimeout: boolean,
    /**
     * No HTTP/1.1 keep-alive for the rest of the request. Only ever raised:
     * `connect` and `onConnect` read it before `buildRequest` parses the
     * headers.
     */
    public disableKeepalive: boolean,
    /** Whether this request stays out of the keep-alive pool. See `PoolBypass`. */
    public poolBypass: PoolBypass,
    public disableDecompression: boolean,
    public unfinishedStream: UnfinishedStream,
    public didHaveHandshakingError: boolean,
    /**
     * `PooledSocket.verification` of the socket this request took from the
     * pool, so a weaker request re-pooling it doesn't downgrade the record.
     */
    public reusedSocketVerification: PeerVerification,
    public forceLastModified: boolean,
    public proxyTunneling: boolean,
    public rejectUnauthorized: boolean,
    public isPreconnectOnly: boolean,
    public isStreamingRequestBody: boolean,
    public upgradeState: HTTPUpgradeState,
    public protocol: Protocol,
    public forcedProtocol: Protocol | null,
    /** The request left its Alt-Svc alternative before it was written, so this hop stays on TCP. */
    public h3AltSvcFailed: boolean,
    public redirectCredentials: RedirectCredentialsPolicy,
    /** While all connections are taken, this request lets the ones without the flag go first. */
    public yieldsToOtherRequests: boolean,
  ) {}

  copy(): Flags {
    return new Flags(
      this.disableTimeout,
      this.disableKeepalive,
      this.poolBypass,
      this.disableDecompression,
      this.unfinishedStream,
      this.didHaveHandshakingError,
      this.reusedSocketVerification,
      this.forceLastModified,
      this.proxyTunneling,
      this.rejectUnauthorized,
      this.isPreconnectOnly,
      this.isStreamingRequestBody,
      this.upgradeState,
      this.protocol,
      this.forcedProtocol,
      this.h3AltSvcFailed,
      this.redirectCredentials,
      this.yieldsToOtherRequests,
    );
  }

  become(this: Pinned<Flags>, other: Flags): void {
    this.disableTimeout = other.disableTimeout;
    this.disableKeepalive = other.disableKeepalive;
    this.poolBypass = other.poolBypass;
    this.disableDecompression = other.disableDecompression;
    this.unfinishedStream = other.unfinishedStream;
    this.didHaveHandshakingError = other.didHaveHandshakingError;
    this.reusedSocketVerification = other.reusedSocketVerification;
    this.forceLastModified = other.forceLastModified;
    this.proxyTunneling = other.proxyTunneling;
    this.rejectUnauthorized = other.rejectUnauthorized;
    this.isPreconnectOnly = other.isPreconnectOnly;
    this.isStreamingRequestBody = other.isStreamingRequestBody;
    this.upgradeState = other.upgradeState;
    this.protocol = other.protocol;
    this.forcedProtocol = other.forcedProtocol;
    this.h3AltSvcFailed = other.h3AltSvcFailed;
    this.redirectCredentials = other.redirectCredentials;
    this.yieldsToOtherRequests = other.yieldsToOtherRequests;
  }

  moved(): Flags {
    return new Flags(
      this.disableTimeout,
      this.disableKeepalive,
      this.poolBypass,
      this.disableDecompression,
      this.unfinishedStream,
      this.didHaveHandshakingError,
      this.reusedSocketVerification,
      this.forceLastModified,
      this.proxyTunneling,
      this.rejectUnauthorized,
      this.isPreconnectOnly,
      this.isStreamingRequestBody,
      this.upgradeState,
      this.protocol,
      this.forcedProtocol,
      this.h3AltSvcFailed,
      this.redirectCredentials,
      this.yieldsToOtherRequests,
    );
  }

  static default(): Pinned<Flags> {
    "use inline";
    return new Flags(
      /* disableTimeout */ false,
      /* disableKeepalive */ false,
      PoolBypass.Off,
      /* disableDecompression */ false,
      UnfinishedStream.Reject,
      /* didHaveHandshakingError */ false,
      /* reusedSocketVerification */ PeerVerification.None,
      /* forceLastModified */ false,
      /* proxyTunneling */ false,
      /* rejectUnauthorized */ true,
      /* isPreconnectOnly */ false,
      /* isStreamingRequestBody */ false,
      HTTPUpgradeState.None,
      Protocol.Http1_1,
      /* forcedProtocol */ null,
      /* h3AltSvcFailed */ false,
      RedirectCredentialsPolicy.SameOrigin,
      /* yieldsToOtherRequests */ false,
    );
  }
}

export const ASYNC_HTTP_ID_MONOTONIC: Lasting<u64[]> = only<u64>(0n);

/**
 * Set once at startup from `--experimental-http2-fetch` (before the HTTP
 * thread spawns) and then only read on that thread.
 */
export const EXPERIMENTAL_HTTP2_CLIENT_FROM_CLI: Lasting<boolean[]> = only<boolean>(false);

/**
 * Set once at startup from `--experimental-http3-fetch`. Same threading
 * rules as the http2 flag.
 */
export const EXPERIMENTAL_HTTP3_CLIENT_FROM_CLI: Lasting<boolean[]> = only<boolean>(false);

/**
 * The static is exported to
 * C++ via `BUN_DEFAULT_MAX_HTTP_HEADER_SIZE`; `AtomicUsize` has the same
 * size/alignment as `usize` so the symbol layout is unchanged.
 */
const MAX_HTTP_HEADER_SIZE: Lasting<usize[]> = only<usize>(0x4000);

/** Safe setter for `MAX_HTTP_HEADER_SIZE` (see `max_http_header_size`). */
export function setMaxHttpHeaderSize(v: usize): void {
  MAX_HTTP_HEADER_SIZE[0] = v;
}

/**
 * `--insecure-http-parser`: the process-wide default for node:http's
 * `insecureHTTPParser` option. Set once during single-threaded CLI parsing;
 * read from JS when node:http builds its parser leniency flags.
 */
const INSECURE_HTTP_PARSER: Lasting<boolean[]> = only<boolean>(false);

/** Safe setter for `INSECURE_HTTP_PARSER` (see `insecure_http_parser`). */
export function setInsecureHttpParser(v: boolean): void {
  INSECURE_HTTP_PARSER[0] = v;
}

/** Set once during single-threaded CLI parsing; read from the HTTP thread. */
export const OVERRIDDEN_DEFAULT_USER_AGENT: Lasting<(Bytes | null)[]> = only<Bytes | null>(null);

/**
 * Idle timeout for HTTP client sockets, in seconds. The timer is armed in
 * `onOpen` (so it covers the TLS handshake) and re-armed on writes and on
 * body-phase reads; response-header reads do not re-arm it, so it is an
 * absolute deadline for the header block to complete (undici `headersTimeout`
 * semantics). 0 disables the timer (matching `disable_timeout = true`).
 * Overridable via `BUN_CONFIG_HTTP_IDLE_TIMEOUT`. Default is 5 minutes.
 */
export const IDLE_TIMEOUT_SECONDS: Lasting<u32[]> = only<u32>(300);

/** Safe accessor for `IDLE_TIMEOUT_SECONDS`. */
export function idleTimeoutSeconds(): u32 {
  return IDLE_TIMEOUT_SECONDS[0];
}

export const END_OF_CHUNKED_HTTP1_1_ENCODING_RESPONSE_BODY: Bytes = bytesOf("0\r\n\r\n");

/** Stop reusing a connection this long before the origin's `Keep-Alive: timeout=N` runs out (undici's `keepAliveTimeoutThreshold`). */
const KEEPALIVE_TIMEOUT_MARGIN_MS: u64 = 2000n;

/** Returns `N` from a `Keep-Alive: timeout=N, max=M` header value (RFC 9112 appendix C.2.2). */
function parseKeepaliveTimeout(value: Bytes): u32 | null {
  const iterator = HeaderValueIterator.init(value);
  for (let param = iterator.next(); param !== null; param = iterator.next()) {
    const parts = splitOnceChar(param, ch("="));
    if (parts === null) continue;
    const [name, rest] = parts;
    if (!isSameInAnyCase(trimAsciiEnd(name), letters("timeout"), true)) continue;
    const rest2 = trimAsciiStart(rest);
    let count = 0;
    for (const item of rest2) {
      if (!isAsciiDigit(item)) break;
      count++;
    }
    const digits = rest2.subarray(0, count);
    if (digits.length === 0) return null;
    let sum: u32 = 0;
    for (const digit of digits) sum = saturatingAddU32(saturatingMulU32(sum, 10), (digit - ch("0")) & 255);
    return sum;
  }
  return null;
}

/** HTTP-thread-only scratch buffer for building NUL-terminated hostnames. */
const TEMP_HOSTNAME: Bytes = newRacyCell_U8s8192(zeros(8192));

const MAX_TLS_RECORD_SIZE: usize = 16 * 0x400;

/**
 * REFUSED_STREAM or graceful GOAWAY past our id: the server promises it
 * did not process the request, so re-dispatch from the top. Only reached
 * for `.bytes` bodies (replayable).
 */
export const MAX_H2_RETRIES: u8 = 5;

const PREALLOCATE_MAX: usize = 0x400 * 0x400 * 0x100;

/**
 * Per-chunk scratch buffers (`InternalState.decodedBody` on the HTTP thread
 * and `FetchTasklet::scheduled_response_buffer` on the JS thread) whose
 * capacity has grown past this are dropped after the chunk is consumed rather
 * than `clear()`ed-and-reused, so the per-connection high-water mark stays
 * bounded for long-lived streaming responses.
 */
export const DECODED_BODY_RETAIN_CAP: usize = 0x200 * 0x400;

/**
 * Whether the experimental Alt-Svc-driven HTTP/3 upgrade is enabled at all
 * (CLI flag or env var). Used on its own to gate `H3.AltSvc.record` — a
 * response that arrived over a request shape h3 can't serve (proxy, sendfile,
 * pinned to h1) still carries an authoritative Alt-Svc for the origin.
 */
function h3AltSvcEnabled(): boolean {
  "use inline";
  const cli = EXPERIMENTAL_HTTP3_CLIENT_FROM_CLI[0];
  return cli || (BUN_FEATURE_FLAG_EXPERIMENTAL_HTTP3_CLIENT.get() ?? false);
}

/** What `handleResponseMetadata` read from a response head. */
const enum HeaderResult {
  HasBody,
  /** HEAD, 204, 304, `Content-Length: 0`: the head is the whole response. */
  Finished,
  /** `url`, `method` and the headers are the next hop's already. The caller lets go of the request and follows. */
  Redirect,
}

/** What a session does with a stream after `HTTPClient.receiveFromStream`. */
export const enum StreamProgress {
  /** The response goes on. */
  Open,
  /** The last byte has arrived. Detach the stream, then call `deliver`. */
  Complete,
  /** Detach the stream, then call `followRedirect`. */
  Redirect,
}

function bodySizeDefault(): BodySize {
  return { kind: BodySizeKind.Unknown };
}

export const enum BodySizeKind {
  TotalReceived,
  ContentLength,
  Unknown,
}
export type BodySize =
  | { readonly kind: BodySizeKind.TotalReceived }
  | { readonly kind: BodySizeKind.ContentLength; readonly value: usize }
  | { readonly kind: BodySizeKind.Unknown };

export class HTTPClientResult implements Value {
  constructor(
    public body: Bytes,
    /**
     * Populated only on the terminal (`!hasMore`) progress callback:
     * `InFlightRequest.finish` moves the whole `decodedBody.list` here so
     * one-shot consumers (`sendSync`, `NetworkTask` manifest, S3 simple,
     * `send_all_sync`) can `mem::take` it instead of
     * `extendFromSlice`ing the borrowed `body`. Streaming consumers read
     * `body` on non-terminal callbacks and treat this as just the final
     * chunk's bytes.
     */
    readonly bodyOwned: Inline<Pinned<Buf>>,
    public hasMore: boolean,
    public fail: HttpErrorError | null,
    /** Owns the response metadata aka headers, url and status code */
    public metadata: HTTPResponseMetadata | null,
    /**
     * For Http Client requests
     * when Content-Length is provided this represents the whole size of the response body
     * If chunked encoded this will represent the total received size (ignoring the chunk headers)
     * If is not chunked encoded and Content-Length is not provided this will be unknown
     */
    public bodySize: BodySize,
    /** `errno` of the failed `connect(2)` when `fail` is `ConnectionRefused`. */
    public connectErrno: SystemErrno | null,
    /**
     * The proxy's reply to CONNECT when `fail` is `ProxyConnectFailed`. Kept
     * apart from `metadata`, which is only ever the origin's response head.
     * Boxed: it is large and rare, and every result is moved and dropped
     * several times per request.
     */
    public proxyConnectResponse: Gc<Ref<HTTPResponseMetadata>> | null,
  ) {}

  become(this: Pinned<HTTPClientResult>, other: HTTPClientResult): void {
    this.body = other.body;
    this.bodyOwned.become(other.bodyOwned);
    this.hasMore = other.hasMore;
    this.fail = other.fail;
    this.metadata = other.metadata;
    this.bodySize = other.bodySize;
    this.connectErrno = other.connectErrno;
    this.proxyConnectResponse = other.proxyConnectResponse;
  }

  static default(): Pinned<HTTPClientResult> {
    "use inline";
    return new HTTPClientResult(
      /* body */ NOTHING,
      /* bodyOwned */ new Buf(),
      /* hasMore */ false,
      /* fail */ null,
      /* metadata */ null,
      bodySizeDefault(),
      /* connectErrno */ null,
      /* proxyConnectResponse */ null,
    );
  }

  isSuccess(this: Pinned<HTTPClientResult>): boolean {
    return this.fail === null;
  }

  /** Returns the response's status and headers, or the error that made the request fail. */
  intoMetadata(this: Pinned<HTTPClientResult>): HTTPResponseMetadata {
    "use inline";
    const err = this.fail;
    if (err !== null) throw new ThrownHttpErrorError(err);
    // Having neither an error nor a response is reported as a closed connection, not a panic.
    const metadata = this.metadata;
    if (metadata === null) throw new ThrownHttpErrorError({ kind: ErrorKind.ConnectionClosed });
    return metadata;
  }

  /**
   * Returns this callback's body bytes as a slice regardless of which
   * field carries them (`body` on non-terminal, `bodyOwned` on terminal).
   */
  bodyBytes(this: Pinned<HTTPClientResult>): Bytes {
    "use inline";
    if (this.body.length === 0) return this.bodyOwned.bytes();
    return this.body;
  }

  /**
   * Moves this callback's body bytes into `dest`. On a terminal callback
   * with `dest` empty this is a `Vec` move; otherwise it appends.
   */
  bodyInto(this: Pinned<HTTPClientResult>, dest: Pinned<Buf>): void {
    "use inline";
    this.tryBodyInto(dest);
    handleOom2(true);
  }

  tryBodyInto(this: Pinned<HTTPClientResult>, dest: Pinned<Buf>): void {
    "use inline";
    let bytes: Bytes;
    if (this.body.length !== 0) {
      bytes = this.body;
    } else {
      if (dest.length === 0 && this.bodyOwned.length !== 0) {
        const old = pinned(dest.moved());
        dest.become(this.bodyOwned.moved());
        this.bodyOwned.become(old);
        return;
      }
      bytes = this.bodyOwned.bytes();
    }
    dest.reserve(bytes.length);
    dest.add(bytes);
  }

  /**
   * Drops the borrowed `body` so the result can be stored past the callback.
   *
   * `body` is the only lifetime-carrying field; it borrows the HTTP
   * thread's `decodedBody` scratch buffer, which is cleared immediately
   * after the callback returns, so the stored form carries `body: &[]`.
   */
  withoutBorrowedBody(this: Pinned<HTTPClientResult>): Pinned<HTTPClientResult> {
    "use inline";
    return new HTTPClientResult(
      /* body */ OF_TEXT_TABLE,
      this.bodyOwned.moved(),
      this.hasMore,
      this.fail,
      this.metadata,
      this.bodySize,
      this.connectErrno,
      this.proxyConnectResponse,
    );
  }
}

/**
 * Keep-alive pool partition of the fetch session a request belongs to.
 * Sockets are only shared between requests with the same `id`; 0 is the
 * default session. Zero limits mean "use the default".
 */
export class PoolOptions implements Value {
  constructor(
    readonly id: u64,
    readonly idleTimeoutMs: u32,
    readonly maxIdleSockets: u16,
  ) {}

  static default(): PoolOptions {
    return new PoolOptions(0n, 0, 0);
  }

  idleTimeoutMsOrDefault(): u32 {
    "use inline";
    if (this.idleTimeoutMs === 0) return 0x493e0;
    const ms = this.idleTimeoutMs;
    return ms;
  }
}

/** Owns a request until its last result. What `HTTPClient.carrier` names holds it between events. */
export class InFlightRequest implements Value {
  constructor(readonly http: Inline<Pinned<AliasableBox<AsyncHTTP>>>) {}

  startNextHop(this: Pinned<InFlightRequest>): void {
    const tracing = this.http.value.client.tracing;
    if (tracing === null) {
      this.connect();
      return;
    }
    if (this.http.value.client.signals.get(Field.Aborted)) {
      this.connect();
      return;
    }
    this.http.value.client.flags.disableKeepalive = tracing.ownDisableKeepalive;
    this.http.value.client.carrier = { kind: CarrierKind.None } as Carrier;
    this.http.value.client.state.flags.isWaitingForHeaders = true;
    this.http.value.client.trace(this_ => {
      this_.hop(this_.state.originalRequestBody);
      return { kind: EventKind.Redirect };
    });
    this.hold();
  }

  resumeRedirect(this: Pinned<InFlightRequest>): void {
    this.http.value.client.state.flags.isWaitingForHeaders = false;
    const tracing = this.http.value.client.tracing;
    let headers: Pinned<Headers> | null;
    if (tracing !== null) {
      using made = tracing.trace.value.state.lock();
      const old = made.unsynchronizedValue.headersOfNextHop;
      made.unsynchronizedValue.headersOfNextHop = null;
      headers = old;
    } else {
      headers = null;
    }
    this.http.value.client.setHeadersOfHop(headers);
    this.connect();
  }

  static start(http: AsyncHTTP): void {
    const this_ = InFlightRequest.new(AliasableBox.fromAsyncHTTP(http));
    const httpthread = httpThread();
    httpthread.inFlight.put(this_.http.value.client.asyncHttpId, this_.http.value, autoContextHash_U64, autoContextEql_U64);
    handleOom2(true);
    this_.http.value.onStart();
    this_.connect();
  }

  /** `finish` panics unless `http` is in `HttpThread.inFlight`. */
  static new(http: Pinned<AliasableBox<AsyncHTTP>>): Pinned<InFlightRequest> {
    "use inline";
    return new InFlightRequest(http.moved());
  }

  intoInner(this: Pinned<InFlightRequest>): Pinned<AliasableBox<AsyncHTTP>> {
    return this.http;
  }

  intoNonNull(this: Pinned<InFlightRequest>): AsyncHTTP {
    "use inline";
    return this.intoInner().intoNonNull(ownDrop_3);
  }

  /** See `HTTPClientResult.leftTransport`. */
  releaseRequestBody(this: Pinned<InFlightRequest>): void {
    const next: HTTPRequestBody = { kind: HTTPRequestBodyKind.Bytes, value: NOTHING };
    dropHTTPRequestBody(this.http.value.requestBody);
    this.http.value.requestBody = next;
    this.http.value.client.state.requestBody = OF_TEXT_TABLE;
    const next2: HTTPRequestBody = { kind: HTTPRequestBodyKind.Bytes, value: NOTHING };
    dropHTTPRequestBody(this.http.value.client.state.originalRequestBody);
    this.http.value.client.state.originalRequestBody = next2;
    this.http.value.client.compressedRequestBody.become(new Buf());
  }

  /** Until the next resume. */
  hold(this: Pinned<InFlightRequest>): void {
    "use inline";
    httpThread().held.put(this.http.value.client.asyncHttpId, this, autoContextHash_U64, autoContextEql_U64);
    handleOom2(true);
  }

  static takeHeld(asyncHttpId: u64): Pinned<InFlightRequest> {
    const httpthread = httpThread();
    const held = httpthread.held;
    const this_ = held.fetchSwapRemove(asyncHttpId, autoContextHash_U64, autoContextEql_U64);
    releasePastPeak(held);
    return this_![1];
  }

  fail(this: Pinned<InFlightRequest>, err: HttpErrorError): void {
    "use inline";
    this.http.value.client.recordFailure(err);
    this.finish();
  }

  /** Moves the request to its callback with the last result. */
  finish(this: Pinned<InFlightRequest>): void {
    this.http.value.client.traceRequestStage();
    if (this.http.value.client.state.flags.hasBodyAheadOfFailure) sendPartialResult(this.http.value.client);
    this.http.value.client.holdSlot(false);
    const httpthread = httpThread();
    const inFlight = httpthread.inFlight;
    const removed = inFlight.swapRemove(this.http.value.client.asyncHttpId, autoContextHash_U64, autoContextEql_U64);
    if (!removed) unreachable();
    releasePastPeak(inFlight);
    const this_ = this.intoInner().intoBox();
    let thisLives = true;
    try {
      this_.elapsed = saturatingSubU64(httpThreadTimerRead(), this_.elapsed);
      const result = this_.client.toResult();
      if (result.isSuccess()) {
        const x = pinned(this_.client.state.decodedBody.list.taken());
        result.bodyOwned.become(x);
      }
      // Release HTTP-thread resources before another thread gets the request.
      this_.client.carrier = { kind: CarrierKind.None } as Carrier;
      this_.client.proxyTunnel = null;
      this_.client.customSslCtx = null;
      const next = InternalState.default();
      dropInternalState(this_.client.state);
      this_.client.state.become(next);
      const callback = this_.client.resultCallback;
      thisLives = false;
      callback.run(this_, result);
      return;
    } finally {
      if (thisLives) dropAsyncHTTP(this_);
    }
  }

  connect(this: Pinned<InFlightRequest>): void {
    if (this.http.value.client.isHttps()) {
      this.start2(true);
      return;
    }
    this.start2(false);
  }

  start2<IS_SSL extends Exact<boolean>>(this: Pinned<InFlightRequest>, isSsl: IS_SSL): void {
    this.http.value.client.traceNoSocket();
    // Aborted before connecting
    if (this.http.value.client.signals.get(Field.Aborted)) {
      this.fail({ kind: ErrorKind.AbortedBeforeConnecting });
      return;
    }
    // No byte of the URL can end the request line, a field, or the C string the hostname is dialed as.
    if (this.http.value.client.url.href.some(x => x <= 32 || x === 127)) {
      this.fail({ kind: ErrorKind.InvalidURL });
      return;
    }
    // protocol: "http2" is documented as HTTPS-only (h2c is out of scope).
    // Every h2 consumer is gated on the SSL const-generic, so without this
    // an http:// request would silently fall through to HTTP/1.1.
    if (!isSsl) {
      if (this.http.value.client.flags.forcedProtocol === Protocol.Http2) {
        this.fail({ kind: ErrorKind.HTTP2Unsupported });
        return;
      }
    }
    if (isSsl) {
      // Opportunistic Alt-Svc upgrade: a previous response from this origin
      // advertised `h3`, and the experimental flag is on. Don't touch
      // `flags.forcedProtocol` — that's the user's explicit `protocol:"http3"`
      // choice and persists across redirects, whereas an Alt-Svc upgrade is
      // per-origin and a cross-origin redirect must re-evaluate from h1.
      // `beginRedirect` resets `flags.protocol`, so the redirected
      // request lands back here with `forcedProtocol` still `null` and
      // consults the cache for the new origin.
      // engine init or the connect failed: fall through to TCP
      // `canOfferH2` refuses to advertise h2 when a JS `checkServerIdentity`
      // callback is set, so `protocol: "http2"` + callback would handshake and
      // then fail in `firstCall` anyway. Fail up front instead.
      if (this.http.value.client.flags.forcedProtocol !== Protocol.Http3 && this.http.value.client.canTryH3AltSvc()) {
      }
    }
    if (this.http.value.client.flags.forcedProtocol === Protocol.Http2 && this.http.value.client.signals.get(Field.CertErrors)) {
      this.fail({ kind: ErrorKind.HTTP2Unsupported });
      return;
    }
    if (this.http.value.client.flags.forcedProtocol === Protocol.Http3) {
      // h3 never routes through `checkServerIdentity`; refuse the
      // combination instead of silently skipping the JS callback.
      if (this.http.value.client.signals.get(Field.CertErrors)) {
        this.fail({ kind: ErrorKind.HTTP3Unsupported });
        return;
      }
      if (!isSsl) {
        this.fail({ kind: ErrorKind.HTTP3Unsupported });
        return;
      }
      if (this.http.value.client.httpProxy !== null || this.http.value.client.unixSocketPath.length !== 0) {
        this.fail({ kind: ErrorKind.HTTP3Unsupported });
        return;
      }
      if (this.http.value.client.hasTlsOptionsUnsupportedByH3()) {
        this.fail({ kind: ErrorKind.HTTP3Unsupported });
        return;
      }
      this.fail({ kind: ErrorKind.HTTP3Unsupported });
      return;
    }
    httpThread().connect(this, isSsl);
  }

  followRedirect(this: Pinned<InFlightRequest>): void {
    const result = failureOf(() => this.http.value.client.beginRedirect(), ThrownHttpErrorError);
    if (!(result instanceof ThrownHttpErrorError)) {
      this.startNextHop();
      return;
    }
    const err = result.error;
    this.fail(err);
  }

  retryFromH2(this: Pinned<InFlightRequest>): void {
    "use inline";
    this.http.value.client.h2Retries = (this.http.value.client.h2Retries + 1) & 255;
    this.restart();
  }

  /** The server refused the stream with HTTP_1_1_REQUIRED. The request's redirects use HTTP/1.1 too. */
  retryOverHttp1(this: Pinned<InFlightRequest>): void {
    "use inline";
    this.http.value.client.flags.forcedProtocol = Protocol.Http1_1;
    this.restart();
  }

  /** Starts the request over. Nothing of its body was consumed. */
  restart(this: Pinned<InFlightRequest>): void {
    this.http.value.client.flags.protocol = Protocol.Http1_1;
    const body = this.http.value.client.state.originalRequestBody;
    this.http.value.client.state.originalRequestBody = { kind: HTTPRequestBodyKind.Bytes, value: NOTHING } as HTTPRequestBody;
    this.http.value.client.beginAttempt(body);
    this.connect();
  }

  /** All of the response has arrived, and its connection or stream has let go of the request. */
  deliver(this: Pinned<InFlightRequest>): void {
    this.http.value.client.carrier = { kind: CarrierKind.None } as Carrier;
    this.http.value.client.traceRequestStage();
    this.http.value.client.trace(given => ({ kind: EventKind.ResponseEnd }));
    if (!this.http.value.client.hasMore()) {
      this.finish();
      return;
    }
    this.releaseRequestBody();
    this.http.value.client.customSslCtx = null;
    if (this.http.value.client.streamsResponseBody()) sendPartialResult(this.http.value.client);
    if (this.http.value.client.signals.isReceivePaused()) this.http.value.client.state.decodedBody.become(MutableString.default());
    this.hold();
  }

  resumeHeld(this: Pinned<InFlightRequest>): void {
    if (this.http.value.client.state.flags.isWaitingForHeaders) {
      this.resumeRedirect();
      return;
    }
    const result = caught(() => this.http.value.client.sendHeldBody(), ThrownHttpErrorError);
    if (!(result instanceof ThrownHttpErrorError) && result === Progress.Ended) {
      this.finish();
      return;
    }
    if (!(result instanceof ThrownHttpErrorError) && result === Progress.Waiting) {
      this.hold();
      return;
    }
    if (!(result instanceof ThrownHttpErrorError)) unreachable();
    const err = result.error;
    this.fail(err);
  }
}

/**
 * Owned copies of the proxy environment captured at request creation so the
 * HTTP thread can re-resolve `HTTPClient.httpProxy` per redirect hop.
 * curl / Node's undici `EnvHttpProxyAgent` both re-run the no_proxy match
 * and the http/https proxy choice against each redirected URL.
 */
export class ProxySettings implements Value {
  constructor(
    readonly httpProxy: Bytes,
    readonly httpsProxy: Bytes,
    readonly noProxy: Bytes,
  ) {}

  /** Returns `null` when neither proxy is set: no re-evaluation is needed. */
  static new(httpProxy: Bytes | null, httpsProxy: Bytes | null, noProxy: Bytes): Gc<Ref<ProxySettings>> | null {
    "use inline";
    const httpProxy2 = httpProxy ?? NOTHING;
    const httpsProxy2 = httpsProxy ?? NOTHING;
    if (httpProxy2.length === 0 && httpsProxy2.length === 0) return null;
    return boxed<ProxySettings>(new ProxySettings(kept(httpProxy2), kept(httpsProxy2), kept(noProxy)));
  }

  /** Capture `httpProxy` / `httpsProxy` / `allProxy` / `noProxy` from the process env. */
  static fromEnv(env: Pinned<Loader>): Gc<Ref<ProxySettings>> | null {
    const [http, https] = env.proxyEnvForBothSchemes();
    if (http === null && https === null) return null;
    return ProxySettings.new(http, https, env.noProxyList());
  }

  /** Proxy href to use for `url`, or `null` for a direct connection. */
  resolve(url: Pinned<URL>): Bytes | null {
    const href = url.isHttp() ? this.httpProxy : this.httpsProxy;
    if (href.length === 0) return null;
    if (matches(this.noProxy, url.hostname, url.getPortAuto())) return null;
    return href;
  }
}

/** What owns a started request between two events. `HTTPThread` routes other threads' messages by it. */
export const enum CarrierKind {
  /** In `HttpThread.held`: the response has arrived, and its body waits for the consumer or the next decode pass. Or a redirect waits for the headers of its hop. */
  None,
  /** HTTP/1.1, from the dial on. Also the first request of an HTTP/2 connection until ALPN answers. */
  Tcp,
  Tls,
  /** In the `waiters` of a `PendingConnect` of this context, until another request's handshake tells whether the origin speaks HTTP/2. */
  H2Connect,
  /** In the session's `pendingAttach`. */
  H2Parked,
  H2,
  H3,
}
export type Carrier =
  | { readonly kind: CarrierKind.None }
  | { readonly kind: CarrierKind.Tcp; readonly value: InternalSocket }
  | { readonly kind: CarrierKind.Tls; readonly value: InternalSocket }
  | { readonly kind: CarrierKind.H2Connect; readonly value: Pinned<HTTPContext<true>> | null }
  | { readonly kind: CarrierKind.H2Parked; readonly value: ClientSession }
  | { readonly kind: CarrierKind.H2; readonly value: Pinned<HttpH2ClientStreamStream> }
  | { readonly kind: CarrierKind.H3; readonly value: Pinned<HttpH3ClientStreamStream> };

export class HTTPClient implements Value {
  constructor(
    public resultCallback: HTTPClientResultCallback,
    readonly asyncHttpId: u64,
    /** Counted in `ACTIVE_REQUESTS_COUNT`. */
    public holdsSlot: boolean,
    public method: MethodRef,
    readonly headerEntries: Inline<Pinned<MultiArrayListHeaderEntry>>,
    public headerBuf: Bytes,
    readonly url: Inline<Pinned<URL>>,
    readonly connectedUrl: Inline<Pinned<URL>>,
    public verbose: HTTPVerboseLevel,
    public remainingRedirectCount: i8,
    public allowRetry: boolean,
    /**
     * Transparent re-dispatch count for REFUSED_STREAM / graceful-GOAWAY,
     * where the server promises the request was not processed. Capped by
     * `MAX_H2_RETRIES`.
     */
    public h2Retries: u8,
    readonly redirectType: FetchRedirect,
    readonly redirect: Inline<Pinned<Buf>>,
    /** Exclusive: the HTTP thread updates it. */
    public progress: Pinned<ProgressProgress> | null,
    readonly flags: Inline<Pinned<Flags>>,
    /**
     * Per-request override of the global `IDLE_TIMEOUT_SECONDS`, set from
     * `fetch(url, { timeout: <ms> })`. `null` = use the global default.
     */
    public idleTimeoutSeconds: u32 | null,
    readonly state: Inline<Pinned<InternalState>>,
    public tlsProps: Pinned<SSLConfig> | null,
    /**
     * The custom SSL context used for this request (None = default context).
     * Set by HTTPThread.connect() when using custom TLS configs.
     */
    public customSslCtx: Pinned<RefPtr<Pinned<HTTPContext<true>>>> | null,
    /**
     * Some HTTP servers (such as npm) report Last-Modified times but ignore If-Modified-Since.
     * This is a workaround for that.
     */
    public ifModifiedSince: Bytes,
    public httpProxy: Pinned<URL> | null,
    /**
     * Captured proxy env (http_proxy / https_proxy / no_proxy) so redirects
     * can re-resolve `httpProxy` against each hop's URL on the HTTP thread.
     * `null` means the initial `httpProxy` is used for every hop.
     */
    public proxySettings: Gc<Ref<ProxySettings>> | null,
    readonly proxyHeaders: Pinned<Headers> | null,
    public proxyAuthorization: Pinned<Buf> | null,
    /**
     * Set while this request is tunneling through an HTTP proxy (CONNECT);
     * moved to the keep-alive pool with the socket.
     */
    public proxyTunnel: Pinned<ProxyTunnel> | null,
    public carrier: Carrier,
    /**
     * Set while this request is the leader of a fresh TLS connect that other
     * h2-capable requests have coalesced onto. Resolved (and freed) once ALPN
     * is known or the connect fails. Backref into the owning
     * `HTTPContext.pendingH2Connects` Vec — not an owned Box.
     */
    public pendingH2: Gc<Ref<PendingConnect>> | null,
    readonly signals: Pinned<Signals>,
    public unixSocketPath: Bytes,
    /**
     * `fetch({ compress })` — when set, the body is compressed lazily at
     * write time (h1: `sendInitialRequestPayload`; h2/h3: at attach) so
     * the output can borrow `CompressorState.shared_buffer`. Persists across
     * redirects/retries so each hop re-compresses from the original
     * `state.originalRequestBody`.
     */
    public compress: CompressOption | null,
    /**
     * Backing storage for the compressed body when it must outlive a single
     * synchronous write (output > shared buffer, partial h1 write, or h2/h3
     * frame encoding). Empty in the common one-write h1 case.
     */
    readonly compressedRequestBody: Inline<Pinned<Buf>>,
    /**
     * Compressed length for `Content-Length`; 0 when `compress` is None or
     * the body hasn't been compressed yet.
     */
    public compressedBodyLen: usize,
    public pool: PoolOptions,
    public tracing: Pinned<Tracing> | null,
  ) {}

  moved(): HTTPClient {
    return new HTTPClient(
      this.resultCallback,
      this.asyncHttpId,
      this.holdsSlot,
      this.method,
      this.headerEntries.moved(),
      this.headerBuf,
      this.url.moved(),
      this.connectedUrl.moved(),
      this.verbose,
      this.remainingRedirectCount,
      this.allowRetry,
      this.h2Retries,
      this.redirectType,
      this.redirect.moved(),
      this.progress,
      this.flags.copy(),
      this.idleTimeoutSeconds,
      this.state.moved(),
      this.tlsProps,
      this.customSslCtx,
      this.ifModifiedSince,
      this.httpProxy,
      this.proxySettings,
      this.proxyHeaders,
      this.proxyAuthorization,
      this.proxyTunnel,
      this.carrier,
      this.pendingH2,
      this.signals,
      this.unixSocketPath,
      this.compress,
      this.compressedRequestBody.moved(),
      this.compressedBodyLen,
      this.pool,
      this.tracing,
    );
  }

  trace(this: Pinned<HTTPClient>, event: (a: Pinned<HTTPClient>) => Event): void {
    "use inline";
    const tracing = this.tracing;
    if (tracing !== null) tracing.emit(event(this));
  }

  traceNoSocket(this: Pinned<HTTPClient>): void {
    "use inline";
    const tracing = this.tracing;
    if (tracing !== null) tracing.endpoints = null;
  }

  /** `kept` is what the connection of `socket` keeps. */
  traceSocket(this: Pinned<HTTPClient>, socket: InternalSocket, kept: Ref<Pinned<Endpoints> | null>): void {
    "use inline";
    const tracing = this.tracing;
    if (tracing !== null) {
      if (kept.value === null) kept.value = endpointsOf(socket);
      tracing.endpoints = kept.value!;
    }
  }

  tracedEndpoints(this: Pinned<HTTPClient>): Pinned<Endpoints> | null {
    "use inline";
    const tracing = this.tracing;
    if (tracing === null) return null;
    return tracing.endpoints;
  }

  traceHead(this: Pinned<HTTPClient>, request: Request): void {
    "use inline";
    const tracing = this.tracing;
    if (tracing !== null) tracing.head.become(textOfHead(request, this.flags.protocol));
  }

  /** Reports what `requestStage` has passed since the last call. */
  traceRequestStage(this: Pinned<HTTPClient>): void {
    "use inline";
    if (this.tracing !== null) this.emitRequestStage();
  }

  traceResponseHead(this: Pinned<HTTPClient>, response: Pinned<Response>): void {
    "use inline";
    this.traceRequestStage();
    this.trace(given => ({ kind: EventKind.ResponseHead }));
  }

  static traceReceivedChunk(tracing: Pinned<Tracing> | null, chunk: Bytes): void {
    "use inline";
    if (tracing !== null && tracing.trace.value.wantsReceivedChunks && chunk.length !== 0) {
      tracing.emit({ kind: EventKind.BodyChunkReceived });
    }
  }

  /** The next hop starts from the caller's headers: what was added for one origin is not for another. */
  restoreOwnHeaders(this: Pinned<HTTPClient>): void {
    "use inline";
    const tracing = this.tracing;
    if (tracing !== null) {
      const own = tracing.ownEntries;
      tracing.ownEntries = null;
      if (own !== null) this.headerEntries.become(own);
    }
  }

  emitRequestStage(this: Pinned<HTTPClient>): void {
    "use cold";
    const tracing = this.tracing;
    if (tracing === null) return;
    const { requestStage: stage, flags } = this.state;
    const isDone = stage === HTTPStage.Done;
    if (isDone || holdsFor(stage as HTTPStage, httpStage => httpStage === HTTPStage.Body || httpStage === HTTPStage.ProxyBody)) {
      const old = flags.tracedHead;
      flags.tracedHead = true;
      if (!old) {
        pinned(tracing.head.taken());
        tracing.emit({ kind: EventKind.HeadSent });
        const originalRequestBody = this.state.originalRequestBody;
        if (originalRequestBody.kind === HTTPRequestBodyKind.Bytes && originalRequestBody.value.length >= 1) {
          if (tracing.trace.value.wantsSentChunks) tracing.emit({ kind: EventKind.BodyChunkSent });
        }
      }
    }
    if (isDone) {
      const old = flags.tracedBody;
      flags.tracedBody = true;
      if (!old) tracing.emit({ kind: EventKind.BodySent });
    }
  }

  setHeadersOfHop(this: Pinned<HTTPClient>, headers: Pinned<Headers> | null): void {
    const tracing = this.tracing;
    if (!(tracing !== null && headers !== null)) return;
    const hop = Headers.default();
    const more = Math.max(headers.entries.len - hop.entries.len, 0);
    hop.entries.name.reserve(more);
    hop.entries.value.reserve(more);
    handleOom2(true);
    hop.buf.reserveExactly(tracing.ownLen + headers.buf.length);
    hop.buf.add(this.headerBuf.subarray(0, tracing.ownLen));
    const all = multiArrayListItemsName(headers.entries);
    const stringPointers = multiArrayListItemsValue(headers.entries);
    const count = Math.min(all.length, stringPointers.length);
    for (let i = 0; i < count; i++) {
      const header = Header.new(headers.asStr(all[i]), headers.asStr(stringPointers[i]));
      hop.append(header.name, header.value);
    }
    const old = pinned(this.headerEntries.moved());
    this.headerEntries.become(hop.entries);
    tracing.ownEntries = old;
    tracing.buf.become(hop.buf);
    this.headerBuf = detachLifetime(tracing.buf.bytes());
  }

  hop(this: Pinned<HTTPClient>, body: HTTPRequestBody): Pinned<Hop> {
    const all = multiArrayListItemsName(this.headerEntries);
    const stringPointers = multiArrayListItemsValue(this.headerEntries);
    const count = Math.min(all.length, stringPointers.length);
    const acceptEncoding = !this.flags.disableDecompression ? acceptEncodingHeader() : null;
    const all2: Lasting<Header[]> = [getUserAgentHeader(), ACCEPT_HEADER];
    const all3: Lasting<Header[]> = acceptEncoding !== null ? [acceptEncoding] : [];
    let sum: [usize, usize] = [0, 0];
    for (let i = 0; i < count; i++) {
      const x = sum;
      const header = Header.new(this.headerStr(all[i]), this.headerStr(stringPointers[i]));
      sum = [x[0] + 1, x[1] + header.name.length + header.value.length];
    }
    for (const item of all2) {
      if (
        !!anyFrom(0, count, i =>
          isSameInAnyCase(Header.new(this.headerStr(all[i]), this.headerStr(stringPointers[i])).name, item.name, true),
        )
      )
        continue;
      const x = sum;
      sum = [x[0] + 1, x[1] + item.name.length + item.value.length];
    }
    for (const item of all3) {
      if (
        !!anyFrom(0, count, i =>
          isSameInAnyCase(Header.new(this.headerStr(all[i]), this.headerStr(stringPointers[i])).name, item.name, true),
        )
      )
        continue;
      const x = sum;
      sum = [x[0] + 1, x[1] + item.name.length + item.value.length];
    }
    const [sumCount, len] = sum;
    const headers = Headers.default();
    const more = Math.max(sumCount - headers.entries.len, 0);
    headers.entries.name.reserve(more);
    headers.entries.value.reserve(more);
    handleOom2(true);
    headers.buf.reserveExactly(len);
    for (let i = 0; i < count; i++) {
      const header = Header.new(this.headerStr(all[i]), this.headerStr(stringPointers[i]));
      headers.append(header.name, header.value);
    }
    for (const header of all2) {
      if (
        !!anyFrom(0, count, i =>
          isSameInAnyCase(Header.new(this.headerStr(all[i]), this.headerStr(stringPointers[i])).name, header.name, true),
        )
      )
        continue;
      headers.append(header.name, header.value);
    }
    for (const header of all3) {
      if (
        !!anyFrom(0, count, i =>
          isSameInAnyCase(Header.new(this.headerStr(all[i]), this.headerStr(stringPointers[i])).name, header.name, true),
        )
      )
        continue;
      headers.append(header.name, header.value);
    }
    let hasBody: boolean;
    let contentLength: u64 | null;
    if (body.kind === HTTPRequestBodyKind.Stream) {
      const stream = body.value;
      hasBody = true;
      contentLength = stream.framing.contentLength;
    } else if (body.kind === HTTPRequestBodyKind.Bytes && body.value.length === 0) {
      const method = methodRefKnown(this.method);
      const declaresZero = method !== null && methodHasRequestBody(method);
      hasBody = false;
      contentLength = declaresZero ? 0n : null;
    } else {
      hasBody = true;
      contentLength = this.compress === null ? u64(httpRequestBodyLen(body)) : null;
    }
    return new Hop();
  }

  /** `ProxyTunnel.write` for data that does not borrow `self`. */
  writeToProxyTunnel<IS_SSL extends boolean>(
    this: Pinned<HTTPClient>,
    socket: InternalSocket,
    lentWrapper: SSLWrapper | null,
    buf: Bytes,
  ): ControlFlow<NextStep, usize | null> {
    const tunnel = this.proxyTunnel;
    if (tunnel === null) return { kind: ControlFlowKind.Continue, value: null };
    const result = caught(() => tunnel.write(socket, lentWrapper, buf), ThrownTunnelClosed);
    if (!(result instanceof ThrownTunnelClosed)) {
      const written: usize | null = result;
      return { kind: ControlFlowKind.Continue, value: written };
    }
    const onProxyTunnelClose = this.onProxyTunnelClose<IS_SSL>(TransportEnd.Failed, socket);
    const controlFlow: ControlFlow<NextStep, usize | null> =
      onProxyTunnelClose.kind === ControlFlowKind.Break
        ? { kind: ControlFlowKind.Break, value: onProxyTunnelClose.value }
        : { kind: ControlFlowKind.Continue, value: null };
    return controlFlow;
  }

  onProxyTunnelClose<IS_SSL extends boolean>(
    this: Pinned<HTTPClient>,
    end: TransportEnd,
    socket: InternalSocket,
  ): ControlFlow<NextStep, true> {
    // Mirror `HTTPClient.onClose`:
    // treat connection close as end-of-body for identity transfer when no content-length.
    if (this.retriesOnClose()) {
      httpContextTerminateSocket<IS_SSL>(socket);
      return this.onClose(end);
    }
    if (!this.state.isBodyCompleteOnClose()) return this.closeAndFail<IS_SSL>({ kind: ErrorKind.ConnectionClosed }, socket);
    const result = failureOf(() => this.endBodyOnClose(end), ThrownHttpErrorError);
    if (!(result instanceof ThrownHttpErrorError)) return this.progressUpdate(socket);
    const err = result.error;
    return this.closeAndFail<IS_SSL>(err, socket);
  }

  /** Takes what an HTTP/2 or HTTP/3 stream received since the last call: the final response head (once), DATA, and the end of the stream. */
  receiveFromStream(this: Pinned<HTTPClient>, head: Pinned<Response> | null, body: Bytes, ended: boolean): StreamProgress {
    let report: boolean = false;
    if (head !== null) {
      const result = this.handleResponseMetadata(head);
      if (result === HeaderResult.Redirect) return StreamProgress.Redirect;
      // The stream's frames delimit the body, so HTTP/1's chunked coding and persistence rules don't apply.
      this.state.transferEncoding = Encoding.Identity;
      this.state.responseStage = HTTPStage.Body;
      this.state.flags.allowKeepalive = true;
      this.storeMetadata(head);
      // HEAD, 204, 304: no body is expected, whatever Content-Length says.
      if ((result as HeaderResult) === HeaderResult.Finished) this.state.contentLength = 0;
      report = this.signals.get(Field.HeaderProgress);
    }
    // RFC 9113 §8.1.1, RFC 9114 §4.1.2: DATA that doesn't add up to Content-Length is malformed.
    const contentLength = this.state.contentLength;
    if (contentLength !== null) {
      const left = Math.max(contentLength - this.state.totalBodyReceived, 0);
      if (body.length > left || (ended && body.length < left)) {
        throw new ThrownHttpErrorError(
          this.flags.protocol === Protocol.Http3
            ? { kind: ErrorKind.HTTP3ContentLengthMismatch }
            : { kind: ErrorKind.HTTP2ContentLengthMismatch },
        );
      }
    }
    if (body.length !== 0) {
      this.state.flags.receivedLastChunk = ended;
      const more = this.handleResponseBody(body, false);
      report ||= more;
    } else if (ended) {
      this.endBody(TransportEnd.Clean);
    }
    if (this.state.isDone()) return StreamProgress.Complete;
    if (report) sendPartialResult(this);
    return StreamProgress.Open;
  }

  /** Taking a slot back never waits: the request is already under way. */
  holdSlot(this: Pinned<HTTPClient>, hold: boolean): void {
    const old = this.holdsSlot;
    this.holdsSlot = hold;
    if (old === hold) return;
    if (hold) {
      let was: usize = ACTIVE_REQUESTS_COUNT[0];
      let isDone = false;
      while (!isDone) {
        const old = Relaxed.compareExchange(ACTIVE_REQUESTS_COUNT, 0, was, was + 1);
        isDone = old === was;
        was = old;
      }
      return;
    }
    let activeRequests: usize = ACTIVE_REQUESTS_COUNT[0];
    let isDone = false;
    while (!isDone) {
      const old = Relaxed.compareExchange(ACTIVE_REQUESTS_COUNT, 0, activeRequests, activeRequests - 1);
      isDone = old === activeRequests;
      activeRequests = old;
    }
    if (httpThread().hasUnstartedTasks() && activeRequests <= MAX_SIMULTANEOUS_REQUESTS[0]) wakeup();
  }

  /**
   * Whether closing this socket gracefully would queue our FIN behind
   * request-body bytes that have not yet been handed to the kernel - the
   * case where the peer (which may have stopped reading the body) would
   * never observe the connection closing.
   */
  hasUnsentRequestBody(this: Pinned<HTTPClient>): boolean {
    "use inline";
    if (this.state.requestStage === HTTPStage.Done) return false;
    // More body chunks may still be produced by JS.
    if (this.flags.isStreamingRequestBody) return true;
    return this.requestBody().length !== 0;
  }

  /** Pooling a socket whose request is still going out would land the next request inside this one's body. */
  isRequestFullySent(this: Pinned<HTTPClient>): boolean {
    return this.state.requestStage === HTTPStage.Done;
  }

  requestBody(this: Pinned<HTTPClient>): Bytes {
    "use inline";
    // `requestBody` is a `RawSlice` into `originalRequestBody` (sibling
    // field of `self`); the RawSlice invariant centralises the unsafe.
    return this.state.requestBody;
  }

  reportProgress(this: Pinned<HTTPClient>, completed: usize): void {
    "use inline";
    const progress = this.progress;
    if (progress !== null) {
      progress.root().completedItems = completed;
      progress.maybeRefresh();
    }
  }

  /** How this request authenticates the target's TLS peer on a fresh handshake. */
  targetVerification(this: Pinned<HTTPClient>): PeerVerification {
    "use inline";
    if (!this.flags.rejectUnauthorized) return PeerVerification.None;
    if (this.signals.get(Field.CertErrors)) return PeerVerification.Callback;
    return PeerVerification.Native;
  }

  /**
   * How this request authenticates the peer of its outer socket on a fresh
   * handshake (an HTTPS proxy's own certificate always takes the native path).
   */
  socketVerification(this: Pinned<HTTPClient>): PeerVerification {
    if (this.httpProxy !== null) {
      if (this.flags.rejectUnauthorized) return PeerVerification.Native;
      return PeerVerification.None;
    }
    return this.targetVerification();
  }

  /** Whether the outer socket's peer carries the name `checkServerIdentity` matches after the handshake. */
  serverIdentity(this: Pinned<HTTPClient>, ssl: SSL): ServerIdentity {
    const native = this.socketVerification() === PeerVerification.Native;
    return serverIdentity(ssl, native ? getTlsHostname(this, this.httpProxy !== null) : null);
  }

  /** `PooledSocket.verification` to record when releasing the outer socket. */
  pooledSocketVerification(this: Pinned<HTTPClient>): PeerVerification {
    "use inline";
    const other = this.flags.reusedSocketVerification;
    const peerVerification = this.socketVerification();
    return peerVerificationCmp(peerVerification, other) < 0 ? other : peerVerification;
  }

  /**
   * `PooledSocket.targetHostname` for a TLS unix entry. Read from
   * `connectedUrl`: a redirect releases after `url` has moved on.
   */
  unixTlsHostname<IS_SSL extends Exact<boolean>>(this: Pinned<HTTPClient>, isSsl: IS_SSL): Bytes {
    "use inline";
    if (isSsl && this.unixSocketPath.length !== 0) return this.connectedUrl.hostname;
    return NOTHING;
  }

  /**
   * Whether a completed handshake still has an identity check to run. With
   * `rejectUnauthorized: false` only a JS `checkServerIdentity` callback
   * does, and like Node only when the chain itself verified; its verdict
   * is then not enforced.
   */
  wantsServerIdentityCheck(this: Pinned<HTTPClient>): boolean {
    "use inline";
    return this.flags.rejectUnauthorized || (this.signals.get(Field.CertErrors) && !this.flags.didHaveHandshakingError);
  }

  checkServerIdentity<IS_SSL extends boolean>(
    this: Pinned<HTTPClient>,
    socket: InternalSocket,
    ssl: SSL,
    allowProxyUrl: boolean,
  ): ControlFlow<NextStep, true> {
    if (this.wantsServerIdentityCheck()) {
      const enforce = this.flags.rejectUnauthorized;
      const certChain = SSL_get_peer_cert_chain(ssl);
      if (certChain !== null) {
        const x509 = skX509Value(certChain, 0);
        if (x509 !== null) {
          const hostname = getTlsHostname(this, allowProxyUrl);
          // check if we need to report the error (probably to `checkServerIdentity` was informed from JS side)
          // this is the slow path
          //
          // The JS callback only applies to the *target's* certificate
          // (Node semantics). For the HTTPS proxy's own handshake, use
          // the native SAN check — a pinning callback written for the
          // target would reject the proxy's certificate.
          const isProxyCertificate = allowProxyUrl && this.httpProxy !== null;
          // clone the relevant data
          if (!isProxyCertificate && this.signals.get(Field.CertErrors)) {
            this.state.certificateInfo = new CertificateInfo();
            // Park the connection until the JS-side
            // `checkServerIdentity` callback approves this
            // certificate (gates `onWritable`/`onData`; see the
            // flag's doc comment). The JS thread resumes via
            // `HTTPThread::schedule_cert_check_resume` on success,
            // or schedules a shutdown on failure.
            this.state.flags.isWaitingForCertCheck = true;
            // we inform the user that the cert is invalid
            // continue until we are aborted or not
            return this.progressUpdate(socket);
          }
          if (!enforce) return { kind: ControlFlowKind.Continue, value: true };
          // we check with native code if the cert is valid
          // fast path
          if (checkServerIdentity(ssl, hostname)) return { kind: ControlFlowKind.Continue, value: true };
        }
      }
      if (!enforce) return { kind: ControlFlowKind.Continue, value: true };
      // SSL error so we fail the connection
      return this.closeAndFail<IS_SSL>({ kind: ErrorKind.ERR_TLS_CERT_ALTNAME_INVALID }, socket);
    }
    // we allow the connection to continue anyway
    return { kind: ControlFlowKind.Continue, value: true };
  }

  setSocket<IS_SSL extends Exact<boolean>>(this: Pinned<HTTPClient>, socket: InternalSocket, isSsl: IS_SSL): void {
    "use inline";
    this.carrier = isSsl ? { kind: CarrierKind.Tls, value: socket } : { kind: CarrierKind.Tcp, value: socket };
  }

  /**
   * Runs once per request: for a new connection via `onConnect`,
   * and for a socket reused from the pool via `HTTPContext.connect`.
   */
  onOpen<IS_SSL extends Exact<boolean>>(this: Pinned<HTTPClient>, socket: InternalSocket, isSsl: IS_SSL): ControlFlow<NextStep, true> {
    this.setSocket(socket, isSsl);
    // Arm the idle timer immediately so a stalled TLS handshake (server
    // accepts TCP but never answers ClientHello, or a NAT/middlebox silently
    // drops the flow under load) eventually fails with error.Timeout instead
    // of leaving the request — and for `bun install`, the whole process —
    // blocked in epoll_wait forever. Previously the first `setTimeout` call
    // was inside `onWritable`, which only runs *after* the handshake
    // completes. See https://github.com/oven-sh/bun/issues/30325.
    this.setTimeout(socket);
    if (this.signals.get(Field.Aborted)) return this.closeAndAbort<IS_SSL>(socket);
    if (this.state.requestStage === HTTPStage.Pending) this.state.requestStage = HTTPStage.Opened as HTTPStage;
    if (!isSsl) return this.firstCall(socket, isSsl);
    return { kind: ControlFlowKind.Continue, value: true };
  }

  /** Runs for a socket from the pool, which is past its handshake. */
  onReuse<IS_SSL extends Exact<boolean>>(this: Pinned<HTTPClient>, socket: InternalSocket, isSsl: IS_SSL): ControlFlow<NextStep, true> {
    "use inline";
    const flow = this.onOpen(socket, isSsl);
    if (flow.kind === ControlFlowKind.Break) return { kind: ControlFlowKind.Break, value: flow.value };
    if (isSsl) return this.firstCall(socket, isSsl);
    return { kind: ControlFlowKind.Continue, value: true };
  }

  /** Valid only before the handshake starts, so `onConnect` is the only caller. */
  configureTls<IS_SSL extends Exact<boolean>>(this: Pinned<HTTPClient>, socket: InternalSocket, isSsl: IS_SSL): void {
    if (isSsl) {
      const ssl = newSocketHandlerGetNativeHandle(socket);
      if (ssl !== null) {
        const ssl2 = (ssl as SSL | null)!;
        const rawHostname = getTlsHostname(this, this.httpProxy !== null);
        let owned: Bytes;
        // Build a NUL-terminated SNI string only when the hostname is not an
        // IP literal (RFC 6066 forbids IP SNI). ALPN/SCT/OCSP must still be
        // configured regardless, so the helper is called unconditionally
        // below with no SNI in the IP case.
        let hostZ: Bytes | null;
        if (!isIpHost(rawHostname)) {
          const temp = tempHostname();
          if (rawHostname.length < 0x2000) {
            temp.set(rawHostname);
            hostZ = zStrNulTerminate(temp, rawHostname.length);
          } else {
            owned = zBoxFromBytes(rawHostname);
            hostZ = zBoxAsZstr(owned);
          }
        } else {
          hostZ = null;
        }
        configureHttpClientWithAlpn(ssl2, hostZ, this.alpnOffer());
        if (this.flags.rejectUnauthorized) newSocketHandlerSetInlineReject(socket, isSsl);
      }
    }
  }

  /**
   * Runs once per connection, from the uSockets open callback. A socket
   * reused from the pool skips this and goes straight to `onOpen`,
   * so socket options belong here, not there.
   */
  onConnect<IS_SSL extends Exact<boolean>>(this: Pinned<HTTPClient>, socket: InternalSocket, isSsl: IS_SSL): ControlFlow<NextStep, true> {
    // Enable TCP keepalive so a half-open connection (peer closed but the
    // FIN/RST never reached us — NAT timeout, wifi/cellular handoff,
    // middlebox state eviction, VPN disconnect) is detected in ~70s instead
    // of hanging until an application-level timeout. Without this, a
    // streaming `reader.read()` on a half-open socket blocks indefinitely.
    // Matches Node/undici, which calls `socket.setKeepAlive(true, 60e3)` in
    // buildConnector:
    // https://github.com/nodejs/undici/blob/f33a6cb615e1/lib/core/connect.js#L121-L124
    // TCP_KEEPIDLE=60, KEEPINTVL=1, KEEPCNT=10 — the latter two are hardcoded
    // in bsd_socket_keepalive. The kernel default TCP_KEEPIDLE is 7200s, so
    // bare SO_KEEPALIVE without the delay would be ineffective; 60 here sets
    // TCP_KEEPIDLE=60s.
    //
    // `disableKeepalive` skips it, as the `options.keepAlive` guard does at
    // that link: fetch's `keepalive: false` also turns TCP keepalive off.
    //
    // TCP options do not apply to a unix socket.
    if (!this.flags.disableKeepalive && this.unixSocketPath.length === 0) newSocketHandlerSetKeepAlive(socket, true, 60);
    this.traceSocket(socket, new Ref<Pinned<Endpoints> | null>(null));
    const flow = this.onOpen(socket, isSsl);
    if (flow.kind === ControlFlowKind.Break) return { kind: ControlFlowKind.Break, value: flow.value };
    if (isSsl) this.configureTls(socket, isSsl);
    return { kind: ControlFlowKind.Continue, value: true };
  }

  /**
   * Whether to advertise "h2" in the TLS ALPN list. Restricted to request
   * shapes the HTTP/2 path currently handles end-to-end (no proxy/Upgrade,
   * no sendfile). Enabled by `--experimental-http2-fetch`, the
   * `BUN_FEATURE_FLAG_EXPERIMENTAL_HTTP2_CLIENT` env var, or
   * `protocol: "http2"` on the fetch options.
   */
  canOfferH2(this: Pinned<HTTPClient>): boolean {
    // The h2 session transmits from `attach()` without consulting the
    // `isWaitingForCertCheck` park gate, so requests with a JS
    // `checkServerIdentity` callback stay on HTTP/1.1.
    if (this.signals.get(Field.CertErrors)) return false;
    if (this.flags.forcedProtocol === Protocol.Http1_1) return false;
    if (this.httpProxy !== null) return false;
    if (this.flags.isPreconnectOnly) return false;
    if (this.unixSocketPath.length !== 0) return false;
    if (this.state.originalRequestBody.kind === HTTPRequestBodyKind.Sendfile) return false;
    return (
      this.flags.forcedProtocol === Protocol.Http2 ||
      EXPERIMENTAL_HTTP2_CLIENT_FROM_CLI[0] ||
      (BUN_FEATURE_FLAG_EXPERIMENTAL_HTTP2_CLIENT.get() ?? false)
    );
  }

  alpnOffer(this: Pinned<HTTPClient>): AlpnOffer {
    "use inline";
    if (!this.canOfferH2()) return AlpnOffer.H1;
    if (this.flags.forcedProtocol === Protocol.Http2) return AlpnOffer.H2Only;
    return AlpnOffer.H1OrH2;
  }

  /**
   * Whether this request shape is eligible to *use* a cached Alt-Svc h3
   * alternative (HTTPS, no proxy/unix-socket, no sendfile, not pinned to a
   * specific protocol). When true, `start_()` consults `H3.AltSvc.lookup`
   * before opening TCP.
   */
  canTryH3AltSvc(this: Pinned<HTTPClient>): boolean {
    // The h3 client never routes through `checkServerIdentity`, so a JS
    // `checkServerIdentity` callback could never run; stay on TCP.
    if (this.signals.get(Field.CertErrors)) return false;
    const forcedProtocol = this.flags.forcedProtocol;
    if (forcedProtocol !== null && (forcedProtocol === Protocol.Http1_1 || forcedProtocol === Protocol.Http2)) return false;
    if (this.httpProxy !== null) return false;
    if (this.flags.isPreconnectOnly) return false;
    if (this.unixSocketPath.length !== 0) return false;
    if (this.state.originalRequestBody.kind === HTTPRequestBodyKind.Sendfile) return false;
    // An unreachable alternative costs a whole QUIC handshake timeout before the fallback to TCP.
    const tlsProps = this.tlsProps;
    if (tlsProps !== null && tlsProps.get().requiresCustomRequestCtx) return false;
    return h3AltSvcEnabled() && !this.flags.h3AltSvcFailed;
  }

  /** QUIC only runs over TLS 1.3, where a `ciphers` list doesn't apply. */
  hasTlsOptionsUnsupportedByH3(this: Pinned<HTTPClient>): boolean {
    const tls = this.tlsProps;
    if (tls === null) return false;
    const max = tls.get().sslMaxVersion;
    return tls.get().sslCiphers !== null || (max !== 0 && max < TLS1_3_VERSION);
  }

  firstCall<IS_SSL extends Exact<boolean>>(this: Pinned<HTTPClient>, socket: InternalSocket, isSsl: IS_SSL): ControlFlow<NextStep, true> {
    if (IS_FETCH_PRECONNECT_SUPPORTED) {
      if (this.flags.isPreconnectOnly) return this.onPreconnect(socket, isSsl);
    }
    if (isSsl) {
      const ssl = newSocketHandlerSslMut(socket, isSsl);
      if (ssl !== null && isText(ssl.alpnSelected(), "h2")) {
        // This arm needs HttpSocket<true>, but the const-generic isn't
        // unified here, so rebuild from the InternalSocket.
        const ctx = this.getSslCtx(true);
        const cell = socket;
        const session = ClientSession.create(ctx, cell, this);
        ctx!.registerH2(session.clone(OfH2ClientClientSessionClientSession));
        httpContextTagAsH2(socket, session.asPtr(), h2ClientClientSessionClientSessionTagUnionMember_2);
        this.resolvePendingH2({ kind: PendingH2ResolutionKind.H2, value: session });
        return { kind: ControlFlowKind.Break, value: NextStep.AttachH2 };
      }
      this.flags.protocol = Protocol.Http1_1;
      this.resolvePendingH2({ kind: PendingH2ResolutionKind.H1 });
      if (this.flags.forcedProtocol === Protocol.Http2) return this.closeAndFail<IS_SSL>({ kind: ErrorKind.HTTP2Unsupported }, socket);
    }
    const requestStage = this.state.requestStage;
    if (requestStage === HTTPStage.Opened || requestStage === HTTPStage.Pending) return this.onWritable(socket, null, isSsl, true);
    return { kind: ControlFlowKind.Continue, value: true };
  }

  /** Returns true if the request has no explicit `protocol` and its body can be sent twice. */
  canRetryOverHttp1(this: Pinned<HTTPClient>): boolean {
    "use inline";
    return this.flags.forcedProtocol === null && this.state.originalRequestBody.kind === HTTPRequestBodyKind.Bytes;
  }

  /** False while only the program can move the request on: nothing reads the body, or all of it has arrived and a reader pulls it. */
  needsSlot(this: Pinned<HTTPClient>): boolean {
    const isPulled = this.leftTransport() && this.state.flags.isConsumerKnown && !this.signals.wantsWholeBody();
    return !isPulled && !this.signals.get(Field.BodyUnread);
  }

  leftTransport(this: Pinned<HTTPClient>): boolean {
    return this.carrier.kind === CarrierKind.None && this.state.isDone();
  }

  /**
   * Whether `onClose` sends the request again: it went out on a reused
   * keep-alive connection, and that one ended before the response body.
   */
  retriesOnClose(this: Pinned<HTTPClient>): boolean {
    return (
      this.allowRetry &&
      methodRefIsIdempotent(this.method) &&
      !httpRequestBodyIsStream(this.state.originalRequestBody) &&
      this.state.responseStage !== HTTPStage.Body &&
      (this.state.responseStage as HTTPStage) !== HTTPStage.BodyChunk
    );
  }

  onClose(this: Pinned<HTTPClient>, end: TransportEnd): ControlFlow<NextStep, true> {
    if (this.signals.get(Field.Aborted)) return this.fail({ kind: ErrorKind.Aborted });
    const tunnel = this.proxyTunnel;
    this.proxyTunnel = null;
    const end2 = tunnel !== null && tunnel.closesOverUnsentRequest() ? TransportEnd.Failed : end;
    if (this.state.isBodyCompleteOnClose()) {
      const result = failureOf(() => this.endBodyOnClose(end2), ThrownHttpErrorError);
      if (result instanceof ThrownHttpErrorError) {
        const err = result.error;
        return this.fail(err);
      }
      return { kind: ControlFlowKind.Break, value: NextStep.Deliver };
    }
    if (this.retriesOnClose()) {
      const body = this.takeRequestBodyFromStart();
      if (body !== null) {
        this.allowRetry = false;
        this.beginAttempt(body);
        return { kind: ControlFlowKind.Break, value: NextStep.Connect };
      }
    }
    return this.fail({ kind: ErrorKind.ConnectionClosed });
  }

  onTimeout<IS_SSL extends boolean>(this: Pinned<HTTPClient>, socket: InternalSocket): ControlFlow<NextStep, true> {
    if (this.flags.disableTimeout) return { kind: ControlFlowKind.Continue, value: true };
    // The JS thread can pause a body after the timer was armed.
    this.maybePauseReceive(socket);
    if (this.state.flags.receivePaused) return { kind: ControlFlowKind.Continue, value: true };
    httpContextTerminateSocket<IS_SSL>(socket);
    return this.fail({ kind: ErrorKind.Timeout });
  }

  /**
   * `socket(2)` / `connect(2)` / the poll registration failed synchronously:
   * keep what it failed with for `FailedToOpenSocket`. Winsock reports
   * through its own last-error, so there the generic code stays.
   */
  recordSocketOpenErrno(this: Pinned<HTTPClient>): void {
    this.state.connectErrno = socketGroupErrno(lastErrno());
  }

  /**
   * `dnsError` is the raw `getaddrinfo(3)` return code when the name
   * lookup itself failed; 0 for a connect failure past name resolution.
   */
  onConnectError(this: Pinned<HTTPClient>, dnsError: i32, connectErrno: i32): ControlFlow<NextStep, true> {
    if (dnsError !== 0) {
      // `connectedUrl.hostname` is the exact name the connect resolved
      // (the proxy's when one is set, else the post-redirect `url`), set
      // by `HttpThread.dial` and valid for the connect attempt.
      // Copy it: the JS side outlives this client's borrowed URL buffers.
      this.state.dnsHostname = kept(this.connectedUrl.hostname);
      return this.fail({ kind: ErrorKind.DNSResolveFailed });
    }
    this.state.connectErrno = socketGroupErrno(connectErrno);
    return this.fail({ kind: ErrorKind.ConnectionRefused });
  }

  /**
   * Get the buffer we use to write data to the network.
   *
   * For large files, we want to avoid extra network send overhead
   * So we do two things:
   * 1. Use a 32 KB buffer for small files, 2. a 512 KB buffer for large files.
   * This only has an impact on http://
   *
   * On https://, we are limited to a 16 KB TLS record size.
   */
  getRequestBodySendBuffer(this: Pinned<HTTPClient>): Buf {
    "use inline";
    const actualEstimatedSize = this.requestBody().length + this.estimatedRequestHeaderByteLength();
    const estimatedSize = this.isHttps() ? Math.min(actualEstimatedSize, MAX_TLS_RECORD_SIZE) : actualEstimatedSize * 2;
    return new Buf(requestBodySendBufferCapacity(estimatedSize));
  }

  isKeepAlivePossible(this: Pinned<HTTPClient>): boolean {
    "use inline";
    if (ENABLE_KEEPALIVE) {
      // check state
      if (this.state.flags.allowKeepalive && !this.flags.disableKeepalive && !this.bypassesPool()) return true;
    }
    return false;
  }

  bypassesPool(this: Pinned<HTTPClient>): boolean {
    return this.flags.poolBypass === PoolBypass.ThisHop;
  }

  /** `this.pool` with its idle timeout lowered to what the response's `Keep-Alive: timeout=N` allows. */
  poolForRelease(this: Pinned<HTTPClient>): PoolOptions {
    const reuseMs = this.state.keepaliveReuseMs;
    if (reuseMs === null) return this.pool;
    return new PoolOptions(this.pool.id, Math.min(this.pool.idleTimeoutMsOrDefault(), reuseMs), this.pool.maxIdleSockets);
  }

  /**
   * Hash of the per-request tunnel discriminators beyond the (proxy, target
   * url.hostname/port, ssl_config) tuple already covered by separate pool-key
   * fields. Covers everything writeProxyConnect sends: all proxy_headers
   * entries and the auto-generated Proxy-Authorization (if not overridden by
   * a user header). Returns 0 if none apply.
   *
   * Per-header hashes are combined with wrapping add so insertion order
   * doesn't matter and duplicate headers don't cancel to zero.
   */
  proxyAuthHash(this: Pinned<HTTPClient>): u64 {
    let combined: u64 = 0n;
    let any_: boolean = false;
    const nameLowerBuf = zeros(256);
    let userProvidedAuth: boolean = false;
    const hdrs = this.proxyHeaders;
    if (hdrs !== null) {
      const names = multiArrayListItemsName(hdrs.entries);
      const values = multiArrayListItemsValue(hdrs.entries);
      for (let idx = 0; idx < names.length; idx++) {
        const namePtr = names[idx];
        const name = hdrs.asStr(namePtr);
        const value = hdrs.asStr(values[idx]);
        // HTTP header names are case-insensitive (RFC 7230 §3.2) —
        // lowercase so "X-Foo" and "x-foo" hash identically.
        const nameLower = name.length <= 0x100 ? copyLowercase(name, nameLowerBuf.subarray(0, name.length)) : name;
        const h = Wyhash.init(0n);
        h.update(nameLower);
        h.update(letters(":"));
        h.update(value);
        // Wrapping add, not XOR — duplicate identical headers (via
        // Headers.append) would cancel under XOR (H(x)^H(x)=0) and
        // collide with the no-headers sentinel. Add is commutative
        // (order-independent) without the cancellation.
        combined = wrapU64(combined + h.final());
        any_ = true;
        if (isSameInAnyCase(name, letters("proxy-authorization"), true)) userProvidedAuth = true;
      }
    }
    // writeProxyConnect only sends proxy_authorization if the user didn't
    // already provide one in proxy_headers — match that precedence.
    if (!userProvidedAuth) {
      const auth = this.proxyAuthorization;
      if (auth !== null) {
        const h = Wyhash.init(0n);
        h.update(letters("proxy-authorization:"));
        h.update(auth.bytes());
        combined = wrapU64(combined + h.final());
        any_ = true;
      }
    }
    if (any_) return combined;
    return 0n;
  }

  /**
   * Returns the SSL context for this client - either the custom context
   * (for mTLS/custom TLS) or the default global context.
   */
  getSslCtx<IS_SSL extends Exact<boolean>>(this: Pinned<HTTPClient>, isSsl: IS_SSL): Pinned<HTTPContext<IS_SSL>> | null {
    // Returns a raw ptr because the global/Arc lifetimes differ.
    if (isSsl) {
      const ctx = this.customSslCtx;
      if (ctx !== null) return ctx.asPtr() as Pinned<HTTPContext<IS_SSL>> | null;
      const httpthread = httpThread();
      return httpthread.httpsContext as Pinned<HTTPContext<IS_SSL>> | null;
    }
    const httpthread = httpThread();
    return httpthread.httpContext as Pinned<HTTPContext<IS_SSL>> | null;
  }

  setCustomSslCtx(this: Pinned<HTTPClient>, ctx: Pinned<RefPtr<Pinned<HTTPContext<true>>>>): void {
    this.customSslCtx = ctx;
  }

  headerStr(this: Pinned<HTTPClient>, ptr: StringPointer): Bytes {
    "use inline";
    // Reborrow at `'a` so the returned slice doesn't tie up `&self`.
    const buf = this.headerBuf;
    const end = wrappingAdd(ptr.offset, ptr.length);
    // Match `Headers.asStr`: return empty on a desynced `headerEntries`
    // / `headerBuf` rather than slice-panicking on the HTTP thread.
    if (end > buf.length || ptr.offset > end) return NOTHING;
    return buf.subarray(ptr.offset, end);
  }

  buildRequest(this: Pinned<HTTPClient>, buffer: Pinned<RequestBuffer>): Request {
    const headerEntries = this.headerEntries;
    const headerNames = multiArrayListItemsName(headerEntries);
    const headerValues = multiArrayListItemsValue(headerEntries);
    // Connection, User-Agent, Accept, Host, Accept-Encoding, Content-Length/Transfer-Encoding.
    const fitsInline = headerNames.length + MAX_DEFAULT_HEADERS <= INLINE_REQUEST_HEADERS;
    const { inline, overflow } = buffer;
    const append = (header: Header): void => {
      if (fitsInline) {
        inline.appendAssumeCapacity(header);
        return;
      }
      overflow.push(header);
    };
    let overrideAcceptEncoding: boolean = false;
    let overrideAcceptHeader: boolean = false;
    let overrideHostHeader: boolean = false;
    let overrideConnectionHeader: boolean = false;
    let overrideUserAgent: boolean = false;
    let originalContentLength: Bytes | null = null;
    for (let i = 0; i < headerNames.length; i++) {
      const head = headerNames[i];
      const name = this.headerStr(head);
      // Skip host and connection header
      // we manage those
      const asciiCaseInsensitive = knownheadersGetAsciiCaseInsensitive(name);
      if (asciiCaseInsensitive !== null && asciiCaseInsensitive === KnownHeader.ContentLength) {
        originalContentLength = this.headerStr(headerValues[i]);
        continue;
      }
      if (asciiCaseInsensitive !== null && asciiCaseInsensitive === KnownHeader.Connection) {
        overrideConnectionHeader = true;
        const headerKeepAlive = connectionHeaderKeepAlive(this.headerStr(headerValues[i]));
        if (headerKeepAlive !== null && !headerKeepAlive) this.flags.disableKeepalive = true;
      } else if (asciiCaseInsensitive !== null && asciiCaseInsensitive === KnownHeader.IfModifiedSince) {
        if (this.flags.forceLastModified && this.ifModifiedSince.length === 0) this.ifModifiedSince = this.headerStr(headerValues[i]);
      } else if (asciiCaseInsensitive !== null && asciiCaseInsensitive === KnownHeader.Host) {
        overrideHostHeader = true;
      } else if (asciiCaseInsensitive !== null && asciiCaseInsensitive === KnownHeader.Accept) {
        overrideAcceptHeader = true;
      } else if (asciiCaseInsensitive !== null && asciiCaseInsensitive === KnownHeader.UserAgent) {
        overrideUserAgent = true;
      } else if (asciiCaseInsensitive !== null && asciiCaseInsensitive === KnownHeader.AcceptEncoding) {
        overrideAcceptEncoding = true;
      } else if (asciiCaseInsensitive !== null && asciiCaseInsensitive === KnownHeader.TransferEncoding) {
        // Framing is ours: a computed Content-Length, or what the `Stream` carries.
        continue;
      }
      append(Header.new(name, this.headerStr(headerValues[i])));
    }
    if (!overrideConnectionHeader && !this.flags.disableKeepalive && !this.bypassesPool()) append(CONNECTION_HEADER);
    if (!overrideUserAgent) append(getUserAgentHeader());
    if (!overrideAcceptHeader) append(ACCEPT_HEADER);
    if (!overrideHostHeader) append(Header.new(HOST_HEADER_NAME, this.url.host));
    if (!overrideAcceptEncoding && !this.flags.disableDecompression) append(acceptEncodingHeader());
    const bodyLen = this.bodyLenForSend();
    // Only a verb from the table declares `Content-Length: 0` when it has no body.
    if (bodyLen > 0 || isSomeAnd(methodRefKnown(this.method), known2 => methodHasRequestBody(known2))) {
      if (this.flags.isStreamingRequestBody) {
        // `StreamFraming`, decided by the producer. An upgrade tunnels the bytes unframed.
        const originalRequestBody = this.state.originalRequestBody;
        const framing =
          originalRequestBody.kind === HTTPRequestBodyKind.Stream ? originalRequestBody.value.framing : StreamFraming.default();
        const contentLength = framing.contentLength;
        if (contentLength !== null) {
          append(Header.new(CONTENT_LENGTH_HEADER_NAME, itoa(contentLength)));
        } else if (this.flags.upgradeState === HTTPUpgradeState.None) {
          const value = framing.transferEncoding;
          append(value !== null ? Header.new(CHUNKED_ENCODED_HEADER.name, this.headerStr(value)) : CHUNKED_ENCODED_HEADER);
        }
      } else {
        append(Header.new(CONTENT_LENGTH_HEADER_NAME, itoa<usize>(bodyLen)));
      }
    } else {
      const contentLength = originalContentLength;
      if (contentLength !== null) {
        const result = caught((): usize => parseUnsigned(contentLength, 10, usizeTryFromWide), ThrownParseIntError);
        if (!(result instanceof ThrownParseIntError) && result === 0) append(Header.new(CONTENT_LENGTH_HEADER_NAME, contentLength));
      }
    }
    const request = new Request(this.methodName(), this.url.pathname, fitsInline ? inline.constSlice() : overflow.all());
    this.traceHead(request);
    return request;
  }

  methodName(this: Pinned<HTTPClient>): Bytes {
    const method = this.method;
    if (method.kind === MethodRefKind.Known) {
      const method2 = method.value;
      return bytesOf(methodAsStr(method2));
    }
    const token = method.value;
    return this.headerStr(token);
  }

  /** Readies the request for the redirect's target. Its connection or stream has let go of it. */
  beginRedirect(this: Pinned<HTTPClient>): void {
    // handleResponseMetadata already rejected every non-303 status with a
    // stream body (RequestBodyNotReusable). Reaching here means the
    // redirect downgraded to GET with a null body; drop the streaming
    // flag so the follow-up request goes out without Transfer-Encoding,
    // and let begin_attempt() release the ThreadSafeStreamBuffer ref.
    if (this.state.originalRequestBody.kind === HTTPRequestBodyKind.Stream) this.flags.isStreamingRequestBody = false;
    const requestBody = this.takeRequestBodyForRedirect();
    let requestBodyLives = true;
    try {
      this.remainingRedirectCount = saturatingSubI8(this.remainingRedirectCount, 1);
      // With `unix` the URL's authority is a placeholder, so a same-origin hop stays on the socket.
      if (!isSameOriginUrl(this.connectedUrl, this.url)) this.unixSocketPath = NOTHING;
      this.connectedUrl.become(URL.default());
      // connected_url was the last borrower of the previous hop's URL buffer
      // (handleResponseMetadata already repointed this.url at the new one).
      // TODO: should this check be before decrementing the redirect count?
      // the current logic will allow one less redirect than requested
      if (this.remainingRedirectCount === 0) throw new ThrownHttpErrorError({ kind: ErrorKind.TooManyRedirects });
      // also reset proxy to redirect
      this.flags.proxyTunneling = false;
      this.flags.protocol = Protocol.Http1_1;
      this.flags.h3AltSvcFailed = false;
      this.reevaluateProxyForRedirect();
      requestBodyLives = false;
      this.beginAttempt(requestBody);
      return;
    } finally {
      if (requestBodyLives) dropHTTPRequestBody(requestBody);
    }
  }

  /** The request body as it was before any of it was written, or `null` for a `Stream`, which is consumed as it's written. */
  takeRequestBodyFromStart(this: Pinned<HTTPClient>): HTTPRequestBody | null {
    switch (this.state.originalRequestBody.kind) {
      case HTTPRequestBodyKind.Bytes:
        break;
      case HTTPRequestBodyKind.Sendfile:
        absent("bun_http::send_file::rewind");
      case HTTPRequestBodyKind.Stream:
        return null;
    }
    const old = this.state.originalRequestBody;
    this.state.originalRequestBody = { kind: HTTPRequestBodyKind.Bytes, value: NOTHING } as HTTPRequestBody;
    return old;
  }

  /** A `Stream` body only gets here on a 303, which is already a bodiless GET. */
  takeRequestBodyForRedirect(this: Pinned<HTTPClient>): HTTPRequestBody {
    "use inline";
    const x = this.state.flags.resendRequestBodyOnRedirect ? this.takeRequestBodyFromStart() : undefined;
    const x2 = x !== undefined ? x : null;
    return x2 ?? { kind: HTTPRequestBodyKind.Bytes, value: NOTHING };
  }

  /**
   * Re-resolve `httpProxy` against the post-redirect `this.url`. The
   * decision was made once on the JS thread at request creation; without
   * this, a redirect into a `noProxy`-exempt host would still be sent via
   * the proxy, and a redirect out of one would bypass it.
   */
  reevaluateProxyForRedirect(this: Pinned<HTTPClient>): void {
    const proxySettings = this.proxySettings;
    if (proxySettings === null) return;
    const settings = proxySettings.value;
    const newHref = settings.resolve(this.url);
    const httpProxy = this.httpProxy;
    const current = httpProxy !== null ? httpProxy.href : NOTHING;
    if (isSame(newHref ?? NOTHING, current)) return;
    if (newHref === null) {
      this.httpProxy = null as Pinned<URL> | null;
      this.proxyAuthorization = null as Pinned<Buf> | null;
      return;
    }
    const proxy = pinned(URL.parseSingleReader(newHref).eraseLifetime());
    this.proxyAuthorization = basicAuthorization(proxy);
    this.httpProxy = proxy;
  }

  /** **Not thread safe while request is in-flight** */
  isHttps(this: Pinned<HTTPClient>): boolean {
    "use inline";
    const proxy = this.httpProxy;
    if (proxy !== null) return proxy.isHttps();
    return this.url.isHttps();
  }

  /** `InFlightRequest.connect` sends it. */
  beginAttempt(this: Pinned<HTTPClient>, body: HTTPRequestBody): void {
    const next = InternalState.init(body);
    dropInternalState(this.state);
    this.state.become(next);
    if (this.flags.poolBypass !== PoolBypass.Off) this.flags.poolBypass = this.url.isHttps() ? PoolBypass.ThisHop : PoolBypass.NotThisHop;
  }

  /**
   * Body length for `Content-Length` — the compressed length once
   * `compressBodyForSend` has run, otherwise the original.
   */
  bodyLenForSend(this: Pinned<HTTPClient>): usize {
    "use inline";
    if (this.state.flags.bodyCompressed) return this.compressedBodyLen;
    return httpRequestBodyLen(this.state.originalRequestBody);
  }

  /**
   * Lazy one-shot request-body compression at write time. Re-seats
   * `state.requestBody` (the send cursor) to the compressed bytes;
   * `state.originalRequestBody` stays as the original uncompressed slice
   * so redirects/retries can re-compress from it. When `intoShared` and
   * the bound fits, the cursor borrows `CompressorState.shared_buffer` —
   * callers must `spillCompressedBody` before returning to the event
   * loop with bytes left to send. Idempotent per attempt via
   * `state.flags.bodyCompressed`.
   *
   * [`spillCompressedBody`]: Self::spill_compressed_body
   */
  compressBodyForSend(this: Pinned<HTTPClient>, intoShared: boolean): void {
    const opt = this.compress;
    if (opt === null) return;
    if (this.state.flags.bodyCompressed) return;
    const originalRequestBody = this.state.originalRequestBody;
    if (originalRequestBody.kind !== HTTPRequestBodyKind.Bytes) return;
    const input = originalRequestBody.value;
    if (input.length === 0) return;
    httpThread().deflater();
    // The `Vec` is next rewritten only once `init()` has re-seated this cursor.
    absent("bun_http::compress_body::compress_into");
  }

  /**
   * Copy any unsent compressed bytes still borrowing `shared_buffer` into
   * `compressedRequestBody` and re-seat the cursor. No-op when the cursor
   * already points at the Vec (or is empty).
   */
  spillCompressedBody(this: Pinned<HTTPClient>): void {
    "use inline";
    if (!this.state.flags.bodyCompressed || this.compressedRequestBody.length !== 0 || rawSliceIsEmpty(this.state.requestBody)) return;
    this.compressedRequestBody.add(this.state.requestBody);
    this.state.requestBody = this.compressedRequestBody.bytes();
  }

  estimatedRequestHeaderByteLength(this: Pinned<HTTPClient>): usize {
    let count: usize = 0;
    for (const head of multiArrayListItemsName(this.headerEntries)) count += head.length;
    for (const value of multiArrayListItemsValue(this.headerEntries)) count += value.length;
    return count;
  }

  /** Call after each write that advances `requestSentLen` through `head`. */
  holdPartialRequestHead(this: Pinned<HTTPClient>, head: Bytes): void {
    "use inline";
    const held = this.state.partialRequestHead;
    if (this.state.requestSentLen >= head.length) {
      held.become(new Buf());
      return;
    }
    if (held.length === 0) held.add(head);
  }

  sendInitialRequestPayload<IS_FIRST_CALL extends Exact<boolean>, IS_SSL extends Exact<boolean>>(
    this: Pinned<HTTPClient>,
    socket: InternalSocket,
    isSsl: IS_SSL,
    isFirstCall: IS_FIRST_CALL,
  ): InitialRequestPayloadResult {
    "use noinline";
    this.compressBodyForSend(true);
    const temporarySendBuffer = pinned(this.getRequestBodySendBuffer());
    // Vec<u8> impls bun_io::Write
    if (this.state.partialRequestHead.length !== 0) {
      temporarySendBuffer.add(this.state.partialRequestHead.bytes());
    } else {
      const buffer = RequestBuffer.default();
      const request = this.buildRequest(buffer);
      if (this.httpProxy !== null) {
        if (this.url.isHttps()) {
          // DO the tunneling!
          this.flags.proxyTunneling = true;
          writeProxyConnect(temporarySendBuffer, this);
        } else {
          // HTTP do not need tunneling with CONNECT just a slightly different version of the request
          writeProxyRequest(temporarySendBuffer, request, this);
        }
      } else {
        writeRequest(temporarySendBuffer, request);
      }
    }
    const headersLen = temporarySendBuffer.length;
    if (this.requestBody().length !== 0 && temporarySendBuffer.room.length - temporarySendBuffer.length > 0 && !this.flags.proxyTunneling) {
      const spare = temporarySendBuffer.room.length - temporarySendBuffer.length;
      const wrote = Math.min(spare, this.requestBody().length);
      temporarySendBuffer.add(this.requestBody().subarray(0, wrote));
    }
    const toSend = temporarySendBuffer.room.subarray(this.state.requestSentLen, temporarySendBuffer.length);
    // The socket can be dead here: on_handshake → on_writable runs while
    // draining buffered TLS bytes, and a write on the outer connection in
    // proxy.on_writable (or a close fired from the SSL wrapper's flush)
    // can mark the socket closed/shut down before we reach this point.
    // Writing to it would return 0 and the request would hang at
    // Headers forever. Surface ConnectionClosed so the caller's
    // close_and_fail runs.
    if (newSocketHandlerIsClosed(socket) || newSocketHandlerIsShutdown(socket)) {
      throw new ThrownHttpErrorError({ kind: ErrorKind.ConnectionClosed });
    }
    const amount = writeToSocket(socket, toSend, isSsl);
    this.state.requestSentLen += amount;
    this.holdPartialRequestHead(temporarySendBuffer.room.subarray(0, headersLen));
    if (isFirstCall) {
      if (amount === 0) {
        // don't worry about it
        this.spillCompressedBody();
        return new InitialRequestPayloadResult(this.state.requestSentLen >= headersLen, false, false);
      }
    }
    const hasSentHeaders = this.state.requestSentLen >= headersLen;
    if (hasSentHeaders && this.verbose !== HTTPVerboseLevel.None) {
      const buffer = RequestBuffer.default();
      const request = this.buildRequest(buffer);
      printRequest(
        Protocol.Http1_1,
        request,
        this.url.href,
        !this.flags.rejectUnauthorized,
        this.requestBody(),
        (this.verbose as HTTPVerboseLevel) === HTTPVerboseLevel.Curl,
      );
    }
    if (hasSentHeaders && this.requestBody().length !== 0)
      this.state.requestBody = this.state.requestBody.subarray(this.state.requestSentLen - headersLen);
    const hasSentBody = this.state.originalRequestBody.kind === HTTPRequestBodyKind.Bytes && this.requestBody().length === 0;
    this.spillCompressedBody();
    return new InitialRequestPayloadResult(hasSentHeaders, hasSentBody, amount === toSend.length && (!hasSentBody || !hasSentHeaders));
  }

  /** Keeps the `RequestBuffer` out of `onWritable`'s frame. */
  writeTunneledRequest(this: Pinned<HTTPClient>, writer: Pinned<Buf>): void {
    "use noinline";
    writeRequest(writer, this.buildRequest(RequestBuffer.default()));
  }

  /** From the producer of this request's stream body; a no-op once that body was dropped. */
  onRequestStreamMessage<IS_SSL extends Exact<boolean>>(
    this: Pinned<HTTPClient>,
    message: WriteMessageType,
    socket: InternalSocket,
    isSsl: IS_SSL,
  ): ControlFlow<NextStep, true> {
    if (newSocketHandlerIsClosed(socket) || newSocketHandlerIsShutdown(socket)) return { kind: ControlFlowKind.Continue, value: true };
    const originalRequestBody = this.state.originalRequestBody;
    if (originalRequestBody.kind !== HTTPRequestBodyKind.Stream) return { kind: ControlFlowKind.Continue, value: true };
    const stream = originalRequestBody.value;
    if (message === WriteMessageType.LengthMismatch) {
      return this.closeAndFail<IS_SSL>({ kind: ErrorKind.RequestBodyLengthMismatch }, socket);
    }
    stream.ended = (message as WriteMessageType) === WriteMessageType.End;
    return this.flushStream(socket, null, isSsl);
  }

  /** `writeToStreamUsingBuffer` through a tunnel. */
  static writeToTunnel(
    proxy: Pinned<ProxyTunnel>,
    lentWrapper: SSLWrapper | null,
    requestSentLen: Ref<usize>,
    socket: InternalSocket,
    buffer: Pinned<StreamBuffer>,
  ): boolean {
    if (proxy.holdsRefusedCiphertext(lentWrapper)) return true;
    const pending = buffer.slice().length;
    if (pending > 0) {
      const n = proxy.write(socket, lentWrapper, buffer.slice());
      if (n === null) return true;
      requestSentLen.value += n;
      buffer.cursor += n;
      if (n < pending) return true;
      buffer.reset();
    }
    return false;
  }

  /** Write buffered data to the socket returning true if there is backpressure */
  static writeToStreamUsingBuffer<IS_SSL extends Exact<boolean>>(
    requestSentLen: Ref<usize>,
    socket: InternalSocket,
    buffer: Pinned<StreamBuffer>,
    isSsl: IS_SSL,
  ): boolean {
    const toSendLen = buffer.slice().length;
    if (toSendLen > 0) {
      const amount = writeToSocket(socket, buffer.slice(), isSsl);
      requestSentLen.value += amount;
      buffer.cursor += amount;
      // failed to send everything so we have backpressure
      if (amount < toSendLen) return true;
      if (buffer.isEmpty()) buffer.reset();
    }
    // no data to send so we are done
    return false;
  }

  flushStream<IS_SSL extends Exact<boolean>>(
    this: Pinned<HTTPClient>,
    socket: InternalSocket,
    lentWrapper: SSLWrapper | null,
    isSsl: IS_SSL,
  ): ControlFlow<NextStep, true> {
    // Never write body bytes before the request headers: drain_queued_writes can
    // reach this via the not-yet-opened socket connect() records as the carrier,
    // and request_sent_len still indexes headers. on_writable's Body arm re-flushes.
    const requestStage = this.state.requestStage;
    if (!(requestStage === HTTPStage.Body || requestStage === HTTPStage.ProxyBody)) return { kind: ControlFlowKind.Continue, value: true };
    const upgradeState = this.flags.upgradeState;
    const originalRequestBody = this.state.originalRequestBody;
    if (originalRequestBody.kind !== HTTPRequestBodyKind.Stream) return { kind: ControlFlowKind.Continue, value: true };
    const stream = originalRequestBody.value;
    if (upgradeState === HTTPUpgradeState.Pending) {
      // cannot drain yet, upgrade is waiting for upgrade
      return { kind: ControlFlowKind.Continue, value: true };
    }
    const { ended, buffer: streamBuffer } = stream;
    if (streamBuffer === null) return { kind: ControlFlowKind.Continue, value: true };
    const locked = streamBuffer.value.lock();
    let lockedLives = true;
    try {
      const wasEmpty = locked.unsynchronizedValue.buffer.isEmpty();
      if (wasEmpty && ended) {
        // nothing is buffered and the stream is done so we just release and detach
        //
        // An earlier flush already drained the terminating 0\r\n\r\n, so
        // the request message is complete. Mark the stage Done for the
        // keep-alive / redirect pooling gates, matching the
        // `ended && !hasBackpressure` exit below.
        this.state.requestStage = HTTPStage.Done;
        lockedLives = false;
        locked.drop();
        this.requestStreamDetach();
        if ((upgradeState as HTTPUpgradeState) === HTTPUpgradeState.Upgraded) newSocketHandlerShutdown(socket);
        return { kind: ControlFlowKind.Continue, value: true };
      }
      // to simplify things here the buffer contains the raw data we just need to flush to the socket it
      const buffer = locked.unsynchronizedValue.buffer;
      const proxy = this.proxyTunnel;
      let b: boolean | ThrownHttpErrorError;
      if (proxy === null) {
        try {
          const ref = new Ref<usize>(this.state.requestSentLen);
          try {
            b = HTTPClient.writeToStreamUsingBuffer(ref, socket, buffer, isSsl);
          } finally {
            this.state.requestSentLen = ref.value;
          }
        } catch (e) {
          if (!(e instanceof ThrownHttpErrorError)) throw e;
          b = e;
        }
      } else if (proxy !== null && (newSocketHandlerIsClosed(socket) || newSocketHandlerIsShutdown(socket))) {
        b = new ThrownHttpErrorError({ kind: ErrorKind.ConnectionClosed });
      } else {
        if (proxy === null) unreachable();
        let hasBackpressure: boolean | ThrownTunnelClosed;
        try {
          const ref = new Ref<usize>(this.state.requestSentLen);
          try {
            hasBackpressure = HTTPClient.writeToTunnel(proxy, lentWrapper, ref, socket, buffer);
          } finally {
            this.state.requestSentLen = ref.value;
          }
        } catch (e) {
          if (!(e instanceof ThrownTunnelClosed)) throw e;
          hasBackpressure = e;
        }
        if (!(hasBackpressure instanceof ThrownTunnelClosed)) {
          b = hasBackpressure;
        } else {
          lockedLives = false;
          locked.drop();
          return this.onProxyTunnelClose<IS_SSL>(TransportEnd.Failed, socket);
        }
      }
      if (b instanceof ThrownHttpErrorError) {
        const err = b.error;
        // we got some critical error so we need to fail and close the connection
        lockedLives = false;
        locked.drop();
        this.requestStreamDetach();
        return this.closeAndFail<IS_SSL>(err, socket);
      }
      if (b) {
        // we have backpressure so just release the buffer and wait for onWritable
        lockedLives = false;
        locked.drop();
      } else if (ended) {
        // done sending everything so we can release the buffer and detach the stream
        this.state.requestStage = HTTPStage.Done;
        lockedLives = false;
        locked.drop();
        this.requestStreamDetach();
        if ((upgradeState as HTTPUpgradeState) === HTTPUpgradeState.Upgraded) {
          // for upgraded connections we need to shutdown the socket to signal the end of the connection
          // otherwise the client will wait forever for the connection to be closed
          // for upgraded connections we need to shutdown the socket to signal the end of the connection
          // otherwise the client will wait forever for the connection to be closed
          newSocketHandlerShutdown(socket);
        }
      } else {
        // only report drain if we send everything and previous we had something to send
        if (!wasEmpty) locked.unsynchronizedValue.reportDrain();
        // release the buffer so main thread can use it to send more data
        lockedLives = false;
        locked.drop();
      }
      return { kind: ControlFlowKind.Continue, value: true };
    } finally {
      if (lockedLives) locked.drop();
    }
  }

  /**
   * Re-borrow `state.originalRequestBody` and detach the stream variant.
   * Factored out so `flushStream` can drop its body borrow before
   * calling `&mut self` methods, then re-acquire only for the detach.
   */
  requestStreamDetach(this: Pinned<HTTPClient>): void {
    "use inline";
    const originalRequestBody = this.state.originalRequestBody;
    if (originalRequestBody.kind === HTTPRequestBodyKind.Stream) {
      const stream = originalRequestBody.value;
      stream.buffer = null;
    }
  }

  onWritable<IS_FIRST_CALL extends Exact<boolean>, IS_SSL extends Exact<boolean>>(
    this: Pinned<HTTPClient>,
    socket: InternalSocket,
    lentWrapper: SSLWrapper | null,
    isSsl: IS_SSL,
    isFirstCall: IS_FIRST_CALL,
  ): ControlFlow<NextStep, true> {
    if (this.signals.get(Field.Aborted)) return this.closeAndAbort<IS_SSL>(socket);
    if (IS_FETCH_PRECONNECT_SUPPORTED) {
      if (this.flags.isPreconnectOnly) return this.onPreconnect(socket, isSsl);
    }
    const proxy = this.proxyTunnel;
    if (proxy !== null) {
      const result = failureOf(() => proxy.onWritable(socket, lentWrapper), ThrownTunnelClosed);
      if (result instanceof ThrownTunnelClosed) return this.onProxyTunnelClose<IS_SSL>(TransportEnd.Failed, socket);
    }
    // Parked until the JS `checkServerIdentity` callback approves the peer
    // certificate: write no HTTP data. Kept below the tunnel flush so the
    // handshake's final flight still reaches the wire while parked.
    if (this.state.flags.isWaitingForCertCheck) return { kind: ControlFlowKind.Continue, value: true };
    switch (this.state.requestStage) {
      case HTTPStage.Pending:
      case HTTPStage.Headers:
      case HTTPStage.Opened: {
        this.setTimeout(socket);
        const r = caught(() => this.sendInitialRequestPayload(socket, isSsl, isFirstCall), ThrownHttpErrorError);
        if (r instanceof ThrownHttpErrorError) {
          const err = r.error;
          return this.closeAndFail<IS_SSL>(err, socket);
        }
        const { hasSentHeaders, hasSentBody, trySendingMoreData } = r;
        if (hasSentHeaders && hasSentBody) {
          // has_sent_body is only ever true for a Bytes body, so the whole request is out.
          this.state.requestStage = this.flags.proxyTunneling ? HTTPStage.ProxyHandshake : HTTPStage.Done;
          return { kind: ControlFlowKind.Continue, value: true };
        }
        if (hasSentHeaders) {
          if (this.flags.proxyTunneling) {
            this.state.requestStage = HTTPStage.ProxyHandshake;
          } else {
            this.state.requestStage = HTTPStage.Body;
            if (this.flags.isStreamingRequestBody) {
              // lets signal to start streaming the body
              const flow = this.progressUpdate(socket);
              if (flow.kind === ControlFlowKind.Break) return { kind: ControlFlowKind.Break, value: flow.value };
            }
          }
          // we should have leftover data OR we use sendfile/stream
          // we sent everything, but there's some body left over
          if (trySendingMoreData) return this.onWritable(socket, lentWrapper, isSsl, false);
        } else {
          this.state.requestStage = HTTPStage.Headers;
        }
        break;
      }
      case HTTPStage.Body:
        if (!this.state.flags.receivePaused) this.setTimeout(socket);
        switch (this.state.originalRequestBody.kind) {
          case HTTPRequestBodyKind.Bytes: {
            const toSend = this.requestBody();
            if (toSend.length !== 0) {
              const result = caught(() => writeToSocket(socket, toSend, isSsl), ThrownHttpErrorError);
              if (result instanceof ThrownHttpErrorError) {
                const err: HttpErrorError = result.error;
                return this.closeAndFail<IS_SSL>(err, socket);
              }
              const s = result;
              const sent: usize = s;
              this.state.requestSentLen += sent;
              this.state.requestBody = this.state.requestBody.subarray(sent);
            }
            if (this.requestBody().length === 0) {
              this.state.requestStage = HTTPStage.Done;
              return { kind: ControlFlowKind.Continue, value: true };
            }
            break;
          }
          case HTTPRequestBodyKind.Stream:
            // flush without adding any new data
            return this.flushStream(socket, lentWrapper, isSsl);
          case HTTPRequestBodyKind.Sendfile: {
            // A short `socket.write()` already polls for writable.
            // sendfile(2) can't write through TLS, and XNU's can sleep uninterruptibly when mbufs run out.
            if (isSsl) absent("bun_http::send_file::write_copy");
            // sendfile.write() takes the raw fd, not the socket handle.
            absent("bun_http::send_file::write");
          }
        }
        break;
      case HTTPStage.ProxyBody: {
        const proxy = this.proxyTunnel;
        if (proxy !== null) {
          if (!httpRequestBodyIsStream(this.state.originalRequestBody) && !this.state.flags.receivePaused) this.setTimeout(socket);
          switch ((this.state.originalRequestBody as HTTPRequestBody).kind) {
            case HTTPRequestBodyKind.Bytes: {
              const toSend = this.state.requestBody;
              // just wait and retry when onWritable!
              const flow = this.writeToProxyTunnel<IS_SSL>(socket, lentWrapper, toSend);
              if (flow.kind === ControlFlowKind.Break) return { kind: ControlFlowKind.Break, value: flow.value };
              const sent = flow.value;
              if (sent === null) return { kind: ControlFlowKind.Continue, value: true };
              this.state.requestSentLen += sent;
              this.state.requestBody = this.state.requestBody.subarray(sent);
              if (this.requestBody().length === 0) {
                this.state.requestStage = HTTPStage.Done;
                return { kind: ControlFlowKind.Continue, value: true };
              }
              break;
            }
            case HTTPRequestBodyKind.Stream:
              return this.flushStream(socket, lentWrapper, isSsl);
            case HTTPRequestBodyKind.Sendfile:
              absent("bun_http::send_file::write_copy");
          }
        }
        break;
      }
      case HTTPStage.ProxyHeaders:
        if (this.proxyTunnel !== null) {
          this.setTimeout(socket);
          // Proxy-tunnel writes can be partial across event-loop ticks
          // — compress straight into the Vec.
          const result = failureOf(() => this.compressBodyForSend(false), ThrownHttpErrorError);
          if (result instanceof ThrownHttpErrorError) {
            const e = result.error;
            return this.closeAndFail<IS_SSL>(e, socket);
          }
          const temporarySendBuffer = pinned(new Buf(0x4000));
          if (this.state.partialRequestHead.length !== 0) temporarySendBuffer.add(this.state.partialRequestHead.bytes());
          else this.writeTunneledRequest(temporarySendBuffer);
          const headersLen = temporarySendBuffer.length;
          if (this.requestBody().length !== 0 && temporarySendBuffer.room.length - temporarySendBuffer.length > 0) {
            const spare = temporarySendBuffer.room.length - temporarySendBuffer.length;
            const wrote = Math.min(spare, this.requestBody().length);
            temporarySendBuffer.add(this.requestBody().subarray(0, wrote));
          }
          const toSend = temporarySendBuffer.room.subarray(this.state.requestSentLen, temporarySendBuffer.length);
          // Same reasoning as send_initial_request_payload: the
          // inner TLS handshake can complete from buffered bytes
          // after the outer proxy socket is already gone (or
          // proxy.on_writable above marked it dead). Writing into
          // the tunnel would succeed at the SSL layer and buffer
          // forever on a dead outer socket.
          if (newSocketHandlerIsClosed(socket) || newSocketHandlerIsShutdown(socket)) {
            return this.closeAndFail<IS_SSL>({ kind: ErrorKind.ConnectionClosed }, socket);
          }
          // just wait and retry when onWritable!
          const flow = this.writeToProxyTunnel<IS_SSL>(socket, lentWrapper, toSend);
          if (flow.kind === ControlFlowKind.Break) return { kind: ControlFlowKind.Break, value: flow.value };
          const amount = flow.value;
          if (amount === null) return { kind: ControlFlowKind.Continue, value: true };
          if (isFirstCall) {
            if (amount === 0) {
              // don't worry about it
              return { kind: ControlFlowKind.Continue, value: true };
            }
          }
          this.state.requestSentLen += amount;
          const hasSentHeaders = this.state.requestSentLen >= headersLen;
          this.holdPartialRequestHead(temporarySendBuffer.room.subarray(0, headersLen));
          if (hasSentHeaders && this.requestBody().length !== 0)
            this.state.requestBody = this.state.requestBody.subarray(this.state.requestSentLen - headersLen);
          // Match send_initial_request_payload: a Stream/Sendfile
          // body has an empty `requestBody()` buffer at this
          // point, which does not mean the body is sent.
          const hasSentBody = this.state.originalRequestBody.kind === HTTPRequestBodyKind.Bytes && this.requestBody().length === 0;
          if (hasSentHeaders && hasSentBody) {
            this.state.requestStage = HTTPStage.Done;
            return { kind: ControlFlowKind.Continue, value: true };
          }
          if (hasSentHeaders) {
            this.state.requestStage = HTTPStage.ProxyBody;
            if (this.flags.isStreamingRequestBody) {
              // lets signal to start streaming the body
              const flow = this.progressUpdate(socket);
              if (flow.kind === ControlFlowKind.Break) return { kind: ControlFlowKind.Break, value: flow.value };
            }
            // leftover bytes OR stream/sendfile (whose body
            // buffer is empty here; the body flows via
            // flush_stream in the ProxyBody arm)
            // we sent everything, but there's some body leftover
            if (amount === toSend.length) return this.onWritable(socket, lentWrapper, isSsl, false);
          } else {
            this.state.requestStage = HTTPStage.ProxyHeaders;
          }
        }
        break;
    }
    return { kind: ControlFlowKind.Continue, value: true };
  }

  /**
   * The JS-side `checkServerIdentity` callback approved the peer
   * certificate: clear the park flag and write the request that
   * `onWritable` has been holding back since the handshake completed.
   */
  resumeAfterCertCheck<IS_SSL extends Exact<boolean>>(
    this: Pinned<HTTPClient>,
    socket: InternalSocket,
    isSsl: IS_SSL,
  ): ControlFlow<NextStep, true> {
    "use inline";
    if (!this.state.flags.isWaitingForCertCheck || newSocketHandlerIsClosed(socket) || newSocketHandlerIsShutdown(socket)) {
      // Never parked, or already resumed/reset by a redirect.
      return { kind: ControlFlowKind.Continue, value: true };
    }
    this.state.flags.isWaitingForCertCheck = false;
    return this.onWritable(socket, null, isSsl, true);
  }

  closeAndFail<IS_SSL extends boolean>(this: Pinned<HTTPClient>, err: HttpErrorError, socket: InternalSocket): ControlFlow<NextStep, true> {
    httpContextTerminateSocket<IS_SSL>(socket);
    return this.fail(err);
  }

  startProxyHandshake<IS_SSL extends Exact<boolean>>(
    this: Pinned<HTTPClient>,
    socket: InternalSocket,
    startPayload: Bytes,
    isSsl: IS_SSL,
  ): ControlFlow<NextStep, true> {
    return ProxyTunnel.start(this, socket, startPayload, isSsl);
  }

  /** `null` until the head is complete. */
  parseResponseHead(this: Pinned<HTTPClient>, incomingData: Bytes): [Pinned<Response>, Bytes] | null {
    // Not `MAX_HTTP_HEADER_SIZE`: 16 KB rejects responses with a large `Location` or `Set-Cookie`.
    // Same as node:http's client.
    // For `storeMetadata`.
    const options = new HeadOptions(
      /* maxLen */ 0x100000,
      /* maxHeaders */ 1000,
      /* maxInterimLen */ USIZE_MAX,
      /* spareCapacity */ this.url.href.length,
    );
    // The end of the previous response can arrive after this request went out: a repeated last chunk, an empty line.
    if (this.allowRetry && this.state.responseParser.receivedLen() === 0) incomingData = trimLeft(incomingData, letters("0\r\n"));
    // Too short for a reply: the end of the previous one, from a peer that may close next.
    let fed: [Pinned<Response>, Bytes] | null | ThrownHttp1ErrorError;
    try {
      fed = this.state.responseParser.feed(incomingData, options);
    } catch (e) {
      if (!(e instanceof ThrownHttp1ErrorError)) throw e;
      fed = e;
    }
    if (
      fed instanceof ThrownHttp1ErrorError &&
      fed.error === Http1ErrorError.MalformedHead &&
      this.state.responseParser.receivedLen() < 16 &&
      this.retriesOnClose()
    )
      return null;
    if (fed instanceof ThrownHttp1ErrorError) throw fed;
    return fed;
  }

  handleOnDataHeaders<IS_SSL extends Exact<boolean>>(
    this: Pinned<HTTPClient>,
    incomingData: Bytes,
    socket: InternalSocket,
    lentWrapper: SSLWrapper | null,
    isSsl: IS_SSL,
  ): ControlFlow<NextStep, true> {
    const parsed = caught(() => this.parseResponseHead(incomingData), ThrownHttp1ErrorError);
    if (!(!(parsed instanceof ThrownHttp1ErrorError) && parsed !== null)) {
      if (!(parsed instanceof ThrownHttp1ErrorError) && parsed === null) {
        // Does not re-arm the idle timer; see `IDLE_TIMEOUT_SECONDS`.
        return { kind: ControlFlowKind.Continue, value: true };
      }
      if (!(parsed instanceof ThrownHttp1ErrorError)) unreachable();
      const e = parsed.error;
      return this.closeAndFail<IS_SSL>(errorFromHttp1ErrorError(e), socket);
    }
    const [response, toRead] = parsed;
    // A proxy that answers CONNECT with 101 refused the tunnel.
    if (response.statusCode === 101 && !this.isReadingConnectReply()) {
      if (this.flags.upgradeState === HTTPUpgradeState.None) {
        return this.closeAndFail<IS_SSL>({ kind: ErrorKind.UnrequestedUpgrade }, socket);
      }
      this.flags.upgradeState = HTTPUpgradeState.Upgraded;
      const flow = this.flushStream(socket, lentWrapper, isSsl);
      if (flow.kind === ControlFlowKind.Break) return { kind: ControlFlowKind.Break, value: flow.value };
    }
    const s = caught(() => this.handleResponseMetadata(response), ThrownHttpErrorError);
    if (s instanceof ThrownHttpErrorError) {
      const err = s.error;
      return this.closeAndFail<IS_SSL>(err, socket);
    }
    // Headers complete: start the body-idle window fresh (see `IDLE_TIMEOUT_SECONDS`).
    this.setTimeout(socket);
    if (s !== HeaderResult.HasBody) {
      if (toRead.length !== 0) this.state.flags.allowKeepalive = false;
      if (s === HeaderResult.Redirect) {
        this.releaseSocket(socket, true, isSsl);
        return { kind: ControlFlowKind.Break, value: NextStep.FollowRedirect };
      }
      // this means that the request ended
      this.storeMetadata(response);
      // if is chuncked but no body is expected we mark the last chunk
      this.state.flags.receivedLastChunk = true;
      // if is not we ignore the content_length
      this.state.contentLength = 0;
      return this.progressUpdate(socket);
    }
    if (this.isReadingConnectReply()) return this.startProxyHandshake(socket, toRead, isSsl);
    this.storeMetadata(response);
    if (toRead.length === 0) {
      // no body data yet, but we can report the headers
      // if not reported we report partially now
      if (this.signals.get(Field.HeaderProgress)) return this.progressUpdate(socket);
      return { kind: ControlFlowKind.Continue, value: true };
    }
    if (this.state.responseStage === HTTPStage.Body) {
      const b = caught(() => this.handleResponseBody(toRead, true), ThrownHttpErrorError);
      if (!(b instanceof ThrownHttpErrorError)) {
        if (b) return this.progressUpdate(socket);
      } else {
        const err = b.error;
        return this.closeAndFail<IS_SSL>(err, socket);
      }
    } else if ((this.state.responseStage as HTTPStage) === HTTPStage.BodyChunk) {
      const b = caught(() => this.handleResponseBodyChunkedEncoding(toRead), ThrownHttpErrorError);
      if (!(b instanceof ThrownHttpErrorError)) {
        if (b) return this.progressUpdate(socket);
      } else {
        const err = b.error;
        return this.closeAndFail<IS_SSL>(err, socket);
      }
    }
    if (this.signals.get(Field.HeaderProgress)) return this.progressUpdate(socket);
    return { kind: ControlFlowKind.Continue, value: true };
  }

  onData<IS_SSL extends Exact<boolean>>(
    this: Pinned<HTTPClient>,
    incomingData: Bytes,
    socket: InternalSocket,
    isSsl: IS_SSL,
  ): ControlFlow<NextStep, true> {
    if (this.signals.get(Field.Aborted)) return this.closeAndAbort<IS_SSL>(socket);
    if (this.proxyTunnel !== null) {
      // Body phase only, mirroring the non-proxy dispatch below (header
      // phase is an absolute deadline; see `IDLE_TIMEOUT_SECONDS`).
      const responseStage = this.state.responseStage;
      if ((responseStage === HTTPStage.Body || responseStage === HTTPStage.BodyChunk) && !this.state.flags.receivePaused)
        this.setTimeout(socket);
      return ProxyTunnel.receive(this, socket, incomingData, isSsl);
    }
    // While parked waiting for the JS `checkServerIdentity` verdict, no
    // request has been written, so any data is unexpected. Must stay below
    // the proxy_tunnel dispatch above: a tunneled target's raw inner-TLS
    // records must keep reaching the SSLWrapper while parked.
    if (this.state.flags.isWaitingForCertCheck) return this.closeAndFail<IS_SSL>({ kind: ErrorKind.UnexpectedData }, socket);
    switch (this.state.responseStage) {
      case HTTPStage.Pending:
      case HTTPStage.Headers:
        return this.handleOnDataHeaders(incomingData, socket, null, isSsl);
      case HTTPStage.Body: {
        if (!this.state.flags.receivePaused) this.setTimeout(socket);
        const b = caught(() => this.handleResponseBody(incomingData, false), ThrownHttpErrorError);
        if (!(b instanceof ThrownHttpErrorError)) {
          if (b) return this.progressUpdate(socket);
        } else {
          const err = b.error;
          return this.closeAndFail<IS_SSL>(err, socket);
        }
        this.maybePauseReceive(socket);
        break;
      }
      case HTTPStage.BodyChunk: {
        if (!this.state.flags.receivePaused) this.setTimeout(socket);
        const b = caught(() => this.handleResponseBodyChunkedEncoding(incomingData), ThrownHttpErrorError);
        if (!(b instanceof ThrownHttpErrorError)) {
          if (b) return this.progressUpdate(socket);
        } else {
          const err = b.error;
          return this.closeAndFail<IS_SSL>(err, socket);
        }
        this.maybePauseReceive(socket);
        break;
      }
      default:
        return this.closeAndFail<IS_SSL>({ kind: ErrorKind.UnexpectedData }, socket);
    }
    return { kind: ControlFlowKind.Continue, value: true };
  }

  closeAndAbort<IS_SSL extends boolean>(this: Pinned<HTTPClient>, socket: InternalSocket): ControlFlow<NextStep, true> {
    return this.closeAndFail<IS_SSL>({ kind: ErrorKind.Aborted }, socket);
  }

  /**
   * The leader of a coalesced cold connect has learned the ALPN outcome (or
   * failed). Dispatch every waiter accordingly.
   */
  resolvePendingH2(this: Pinned<HTTPClient>, resolution: PendingH2Resolution): void {
    const pcPtr = this.pendingH2;
    this.pendingH2 = null;
    if (pcPtr === null) return;
    // `pcPtr` is a backref into the context's `pendingH2Connects` Vec,
    // set in `HTTPContext.connect`; unregister_from swaps the owning Box
    // out so we can iterate and drop it here.
    const pc = PendingConnect.unregisterFrom(pcPtr, this.getSslCtx(true)!);
    if (pc === null) return;
    for (const waiter of pc.value.waiters.all()) {
      if (waiter.http.value.client.signals.get(Field.Aborted)) {
        waiter.fail({ kind: ErrorKind.Aborted });
        continue;
      }
      switch (resolution.kind) {
        case PendingH2ResolutionKind.H2: {
          const session = resolution.value;
          ClientSession.enqueue(session.clone(OfH2ClientClientSessionClientSession), waiter);
          break;
        }
        case PendingH2ResolutionKind.H1:
          // ALPN selected http/1.1 on the leader's handshake; an
          // h2-pinned waiter would just open a fresh TLS connection
          // and fail the same way, so fail it here instead of burning
          // another handshake.
          if (waiter.http.value.client.flags.forcedProtocol === Protocol.Http2) {
            waiter.fail({ kind: ErrorKind.HTTP2Unsupported });
            continue;
          }
          // Pin to h1 so this `connect` doesn't register a fresh
          // PendingConnect that the rest of this loop would re-coalesce
          // onto (which would serialise N cold fetches into N
          // sequential handshakes). The origin already chose h1 once.
          waiter.http.value.client.flags.forcedProtocol = Protocol.Http1_1;
          // The first waiter becomes the new leader; the rest re-coalesce
          // onto it via the normal PendingConnect path.
          waiter.connect();
          break;
        case PendingH2ResolutionKind.LeaderFailed:
          waiter.connect();
          break;
      }
    }
  }

  fail(this: Pinned<HTTPClient>, err: HttpErrorError): ControlFlow<NextStep, true> {
    "use inline";
    this.recordFailure(err);
    return { kind: ControlFlowKind.Break, value: NextStep.Finish };
  }

  recordFailure(this: Pinned<HTTPClient>, err: HttpErrorError): void {
    "use inline";
    this.resolvePendingH2({ kind: PendingH2ResolutionKind.LeaderFailed });
    this.proxyTunnel = null;
    if (this.state.fail === null) this.state.fail = err;
  }

  storeMetadata(this: Pinned<HTTPClient>, response: Pinned<Response>): void {
    const buf = response.headers.buf;
    const url = new StringPointer(buf.length >>> 0, this.url.href.length >>> 0);
    buf.reserveExactly(this.url.href.length);
    buf.add(this.url.href);
    this.state.metadata = new HTTPResponseMetadata(response, url);
  }

  /**
   * The idle timeout to arm for this request, in seconds (0 = disabled):
   * the per-request `fetch({ timeout })` override when present, otherwise
   * the global `BUN_CONFIG_HTTP_IDLE_TIMEOUT` default.
   */
  effectiveIdleTimeoutSeconds(this: Pinned<HTTPClient>): u32 {
    "use inline";
    if (this.flags.disableTimeout) return 0;
    return this.idleTimeoutSeconds ?? idleTimeoutSeconds();
  }

  setTimeout(this: Pinned<HTTPClient>, socket: InternalSocket): void {
    "use inline";
    // See `HTTPContext.take_request`.
    newSocketHandlerSetTimeout(socket, this.effectiveIdleTimeoutSeconds());
  }

  /** Otherwise the consumer takes `decodedBody` itself, with the last result. */
  streamsResponseBody(this: Pinned<HTTPClient>): boolean {
    "use inline";
    return this.signals.get(Field.ResponseBodyStreaming) || this.signals.bodyReceiveMode !== null;
  }

  /** `fetch()` and S3. The CLI's requests, which nothing aborts, decode what arrives in one go. */
  decodesInPasses(this: Pinned<HTTPClient>): boolean {
    "use inline";
    return encodingIsCompressed(this.state.encoding) && this.signals.aborted !== null;
  }

  /** Returns whether nobody will read the body. What is held of it goes, and the framing has already counted what arrived. */
  dropAbandonedBody(this: Pinned<HTTPClient>): boolean {
    const abandoned = this.signals.isBodyAbandoned();
    if (abandoned) this.state.dropBody();
    return abandoned;
  }

  /** Decodes a turn's worth of what has arrived. Returns whether to report bytes. */
  processReceivedBody(this: Pinned<HTTPClient>, isFinalChunk: boolean): boolean {
    if (this.dropAbandonedBody()) return false;
    const unfinished = this.flags.unfinishedStream;
    if (!this.decodesInPasses()) return this.state.processBodyBuffer(isFinalChunk, USIZE_MAX, unfinished);
    // The resume that is due takes these bytes too.
    if (this.holdsOffReceiving()) {
      this.state.flags.decompressOutputPending = true;
      return false;
    }
    let budget: usize = BODY_HIGH_WATER_MARK;
    if (isFinalChunk) {
      const len = this.state.exactInflatedLen();
      if (len !== null) {
        if (len < WHOLE_INFLATE_BUDGET) {
          budget = Math.max(budget, len + 1);
        } else {
          if (this.signals.holdForConsumer()) {
            this.state.flags.decompressOutputPending = true;
            return false;
          }
          if (this.signals.wantsWholeBody()) budget = EXACT_SIZE_INFLATE_MAX;
        }
      }
    }
    for (let i = 0; i < WHOLE_BODY_PASSES_PER_TURN; i++) {
      const maxOutput = this.state.decodedBody.list.length + budget;
      const hasBytes = this.state.processBodyBuffer(isFinalChunk, maxOutput, unfinished);
      if (!this.state.flags.decompressOutputPending || !this.signals.wantsWholeBody()) return hasBytes;
      budget = BODY_HIGH_WATER_MARK;
      this.state.flags.decompressOutputPending = false;
      if (this.streamsResponseBody()) sendPartialResult(this);
    }
    this.state.flags.decompressOutputPending = true;
    this.scheduleNextPass();
    return false;
  }

  /** Only a paused consumer asks for the rest of a held body. */
  scheduleNextPass(this: Pinned<HTTPClient>): void {
    if (this.state.flags.decompressOutputPending && !this.signals.isReceivePaused()) HttpThread.scheduleReceiveResume(this.asyncHttpId);
  }

  /** The consumer or the decoder is behind, so the transport should stop taking body bytes. */
  holdsOffReceiving(this: Pinned<HTTPClient>): boolean {
    "use inline";
    return this.state.flags.decompressOutputPending || this.signals.isReceivePaused();
  }

  maybePauseReceive(this: Pinned<HTTPClient>, socket: InternalSocket): void {
    // Not `get_error()`: reading SO_ERROR clears it, and the reset would then look like a FIN.
    if (
      this.state.flags.receivePaused ||
      this.flags.upgradeState === HTTPUpgradeState.Upgraded ||
      !this.holdsOffReceiving() ||
      newSocketHandlerIsClosed(socket) ||
      newSocketHandlerIsShutdown(socket)
    )
      return;
    this.state.flags.receivePaused = true;
    newSocketHandlerSetTimeout(socket, 0);
    newSocketHandlerPauseStream(socket);
  }

  /** `sendHeldBody` for a response that's still arriving on `socket`. */
  resumeReceive<IS_SSL extends boolean>(this: Pinned<HTTPClient>, socket: InternalSocket): ControlFlow<NextStep, true> {
    const result = caught(() => this.sendHeldBody(), ThrownHttpErrorError);
    if (!!(result instanceof ThrownHttpErrorError)) {
      const err = result.error;
      // `progressUpdate` releases the socket when the last byte arrives.
      return this.closeAndFail<IS_SSL>(err, socket);
    }
    if (this.holdsOffReceiving()) {
      this.maybePauseReceive(socket);
    } else {
      const old = this.state.flags.receivePaused;
      this.state.flags.receivePaused = false;
      if (old) {
        // Even with an error or a shutdown latched: a FIN or RST that landed while the poll was paused only shows through the poll.
        if (!newSocketHandlerIsClosed(socket)) {
          newSocketHandlerResumeStream(socket);
          this.setTimeout(socket);
        }
      }
    }
    return { kind: ControlFlowKind.Continue, value: true };
  }

  /** The carrier ended the body with no bytes to go with it: a FIN, a tunnel's close, END_STREAM. */
  endBody(this: Pinned<HTTPClient>, end: TransportEnd): void {
    this.state.endBody(end);
    processReceivedBody(this, true);
  }

  /** For an HTTP/1 connection that closes. */
  endBodyOnClose(this: Pinned<HTTPClient>, end: TransportEnd): void {
    "use inline";
    // A reset that `send()` reported first reads as a FIN.
    if (!this.isRequestFullySent()) {
      this.endBody(TransportEnd.Failed);
      return;
    }
    this.endBody(end);
  }

  /** Decodes the next piece of a held body. Returns whether there is an update to send. */
  decodeHeldBody(this: Pinned<HTTPClient>): boolean {
    // A consumer that paused again gets another resume when it unpauses.
    const pumped = this.state.flags.decompressOutputPending && !this.signals.isReceivePaused() && !this.signals.get(Field.Aborted);
    if (pumped) {
      this.state.flags.decompressOutputPending = false;
      processReceivedBody(this, this.state.isDone());
    }
    // A pump that ends the body has to say so even with no bytes (a stream trailer alone).
    const ended = pumped && !this.hasMore();
    return ended || (this.streamsResponseBody() && this.state.decodedBody.list.length !== 0);
  }

  /** The consumer takes bytes again, the next pass is due, or `bodyUnread` changed. */
  sendHeldBody(this: Pinned<HTTPClient>): Progress {
    this.state.flags.isConsumerKnown = true;
    this.holdSlot(this.needsSlot());
    if (!this.decodeHeldBody()) return Progress.Waiting;
    if (!this.hasMore()) return Progress.Ended;
    sendPartialResult(this);
    return Progress.Waiting;
  }

  /** Reports what has arrived so far, as a result that is not the last one. */
  sendPartialResult(this: Pinned<HTTPClient>): void {
    this.traceRequestStage();
    this.holdSlot(this.needsSlot());
    const result = this.toResult();
    const decodedBody = pinned(this.state.decodedBody.moved());
    this.state.decodedBody.become(MutableString.default());
    result.body = decodedBody.list.bytes();
    result.fail = null;
    result.hasMore = true;
    this.resultCallback.run(null, result);
    if (decodedBody.list.room.length <= DECODED_BODY_RETAIN_CAP) {
      decodedBody.list.length = 0;
      this.state.decodedBody.become(decodedBody);
    }
    this.scheduleNextPass();
  }

  /** Reports progress of a request on an HTTP/1.1 connection. */
  progressUpdate(this: Pinned<HTTPClient>, socket: InternalSocket): ControlFlow<NextStep, true> {
    // The connection is free for the next request, however long the consumer takes.
    if (this.state.isDone()) return { kind: ControlFlowKind.Break, value: NextStep.ReleaseSocket };
    sendPartialResult(this);
    this.maybePauseReceive(socket);
    return { kind: ControlFlowKind.Continue, value: true };
  }

  /** Lets go of the connection: into the keep-alive pool if another request can use it, else it's closed. */
  releaseSocket<IS_SSL extends Exact<boolean>>(
    this: Pinned<HTTPClient>,
    socket: InternalSocket,
    redirecting: boolean,
    isSsl: IS_SSL,
  ): void {
    const t = this.proxyTunnel;
    let tunnelPoolable: boolean;
    if (t === null) {
      tunnelPoolable = true;
    } else if (t !== null && redirecting) {
      // A redirect has already pointed `url` at its target, the wrong name to pool the tunnel under.
      tunnelPoolable = false;
    } else {
      if (t === null) unreachable();
      // An early answer (413) leaves request bytes unwritten, and a close-delimited body ends with the inner TLS session shut down.
      tunnelPoolable = t.canPool();
    }
    // The hop reuses this socket before a FIN behind the 3xx is read, and `onClose` only retries an idempotent method.
    const hopCanRetry = !redirecting || methodRefIsIdempotent(this.method);
    // The pool never gets a paused socket.
    const old = this.state.flags.receivePaused;
    this.state.flags.receivePaused = false;
    if (old && !newSocketHandlerIsClosedOrHasError(socket)) newSocketHandlerResumeStream(socket);
    if (
      this.isRequestFullySent() &&
      this.isKeepAlivePossible() &&
      !newSocketHandlerIsClosedOrHasError(socket) &&
      tunnelPoolable &&
      hopCanRetry
    ) {
      const tunnel = this.proxyTunnel;
      this.proxyTunnel = null as Pinned<ProxyTunnel> | null;
      if (tunnel !== null) tunnel.recordVerification(this);
      const hadTunnel = tunnel !== null;
      this.getSslCtx(isSsl)!.releaseSocket(
        socket,
        this.flags.didHaveHandshakingError && !this.flags.rejectUnauthorized,
        this.pooledSocketVerification(),
        this.connectedUrl.hostname,
        this.connectedUrl.getPortAuto(),
        this.tlsProps,
        tunnel,
        hadTunnel ? this.url.hostname : this.unixTlsHostname(isSsl),
        hadTunnel ? this.url.getPortAuto() : 0,
        hadTunnel ? this.proxyAuthHash() : 0n,
        null,
        this.unixSocketPath,
        this.poolForRelease(),
        this.tracedEndpoints(),
      );
      return;
    }
    this.proxyTunnel = null;
    httpContextCloseSocket<IS_SSL>(socket);
  }

  onPreconnect<IS_SSL extends Exact<boolean>>(
    this: Pinned<HTTPClient>,
    socket: InternalSocket,
    isSsl: IS_SSL,
  ): ControlFlow<NextStep, true> {
    const ctx = this.getSslCtx(isSsl);
    ctx!.releaseSocket(
      socket,
      this.flags.didHaveHandshakingError && !this.flags.rejectUnauthorized,
      this.pooledSocketVerification(),
      this.url.hostname,
      this.url.getPortAuto(),
      this.tlsProps,
      null,
      NOTHING,
      0,
      0n,
      null,
      NOTHING,
      this.pool,
      null,
    );
    return { kind: ControlFlowKind.Break, value: NextStep.Finish };
  }

  /** The bytes arriving are the proxy's answer to CONNECT, not the origin's response. */
  isReadingConnectReply(this: Pinned<HTTPClient>): boolean {
    return this.flags.proxyTunneling && this.proxyTunnel === null;
  }

  /** Whether the result to report now is not the last one. */
  hasMore(this: Pinned<HTTPClient>): boolean {
    return this.state.certificateInfo !== null || !this.state.isDone() || this.state.flags.decompressOutputPending;
  }

  /**
   * Build the result payload for the progress/completion callback.
   *
   * The body, from `state.decodedBody`, and `hasMore` are left to the caller.
   */
  toResult(this: Pinned<HTTPClient>): Pinned<HTTPClientResult> {
    let bodySize: BodySize;
    if (this.state.isChunkedEncoding()) {
      bodySize = { kind: BodySizeKind.TotalReceived };
    } else {
      const contentLength = this.state.contentLength;
      if (contentLength !== null) bodySize = { kind: BodySizeKind.ContentLength, value: contentLength };
      else bodySize = { kind: BodySizeKind.Unknown };
    }
    let proxyConnectResponse: Gc<Ref<HTTPResponseMetadata>> | null;
    if (this.state.fail !== null && this.state.fail.kind === ErrorKind.ProxyConnectFailed) {
      const old = this.state.metadata;
      this.state.metadata = null as HTTPResponseMetadata | null;
      proxyConnectResponse = old !== null ? boxed(old) : null;
    } else {
      proxyConnectResponse = null;
    }
    // we can stream the request_body at this stage
    const holds =
      this.state.fail === null &&
      this.flags.isStreamingRequestBody &&
      (this.state.requestStage === HTTPStage.Body || this.state.requestStage === HTTPStage.ProxyBody);
    const certificateInfo = this.state.certificateInfo;
    this.state.certificateInfo = null;
    if (certificateInfo === null) {
      const metadata = this.state.metadata;
      this.state.metadata = null;
      if (metadata !== null) {
        // transfer ownership of the metadata here
        const fail = this.state.fail;
        this.state.dnsHostname = null as Bytes | null;
        return new HTTPClientResult(
          /* body */ OF_TEXT_TABLE,
          /* bodyOwned */ new Buf(),
          /* hasMore */ false,
          fail,
          metadata,
          bodySize,
          this.state.connectErrno,
          /* proxyConnectResponse */ null,
        );
      }
    }
    const fail = this.state.fail;
    this.state.dnsHostname = null;
    const connectErrno = this.state.connectErrno;
    this.state.likelyLenOfRest();
    return new HTTPClientResult(
      /* body */ OF_TEXT_TABLE,
      /* bodyOwned */ new Buf(),
      /* hasMore */ false,
      fail,
      /* metadata */ null,
      bodySize,
      connectErrno,
      proxyConnectResponse,
    );
  }

  handleResponseBody(this: Pinned<HTTPClient>, incomingData: Bytes, isOnlyBuffer: boolean): boolean {
    const contentLength = this.state.contentLength;
    if (contentLength !== null && incomingData.length > Math.max(contentLength - this.state.totalBodyReceived, 0))
      this.state.flags.allowKeepalive = false;
    // is it exactly as much as we need?
    if (isOnlyBuffer && contentLength !== null && incomingData.length >= contentLength && !this.decodesInPasses()) {
      // The single-packet path decodes the whole body with no output budget.
      handleResponseBodyFromSinglePacket(this, incomingData.subarray(0, contentLength));
      return true;
    }
    return handleResponseBodyFromMultiplePackets(this, incomingData);
  }

  handleResponseBodyFromSinglePacket(this: Pinned<HTTPClient>, incomingData: Bytes): void {
    this.state.totalBodyReceived += incomingData.length;
    HTTPClient.traceReceivedChunk(this.tracing, incomingData);
    if (!this.dropAbandonedBody()) {
      if (encodingIsCompressed(this.state.encoding)) this.state.decompressBytes(incomingData, true, USIZE_MAX, this.flags.unfinishedStream);
      else this.state.getBodyBuffer().appendSliceExact(incomingData);
    }
    this.reportProgress(incomingData.length);
  }

  handleResponseBodyFromMultiplePackets(this: Pinned<HTTPClient>, incomingData: Bytes): boolean {
    const contentLength = this.state.contentLength;
    let remainder: Bytes;
    if (contentLength !== null) {
      const remainingContentLength = Math.max(contentLength - this.state.totalBodyReceived, 0);
      remainder = incomingData.subarray(0, Math.min(incomingData.length, remainingContentLength));
    } else {
      remainder = incomingData;
    }
    HTTPClient.traceReceivedChunk(this.tracing, remainder);
    const buffer = this.state.getBodyBuffer();
    if (buffer.list.length === 0 && incomingData.length < PREALLOCATE_MAX) buffer.list.reserveExactly(incomingData.length);
    buffer.growIfNeeded(remainder.length);
    buffer.write(remainder);
    this.state.totalBodyReceived += remainder.length;
    const totalReceived = this.state.totalBodyReceived;
    this.reportProgress(totalReceived);
    // done or streaming
    const isDone = contentLength !== null && this.state.totalBodyReceived >= contentLength;
    const isStreaming = this.streamsResponseBody();
    if (isDone || isStreaming || contentLength === null) {
      const processed = processReceivedBody(this, isDone);
      const totalReceived = this.state.totalBodyReceived;
      this.reportProgress(totalReceived);
      // Close-delimited bodies still need per-packet decompression, but
      // a non-streaming consumer must not see per-packet progress: the
      // terminal callback (on close) is the first to carry metadata.
      return isDone || (processed && isStreaming);
    }
    return false;
  }

  handleResponseBodyChunkedEncoding(this: Pinned<HTTPClient>, incomingData: Bytes): boolean {
    // Moving more than this costs more time than the room is worth.
    const isCompressed = encodingIsCompressed(this.state.encoding);
    const chunkedDecoder: [Aim<ChunkedDecoder>, Pinned<MutableString>] = encodingIsCompressed(this.state.encoding)
      ? [new ToChunkedDecoderOfInternalState(this.state), this.state.compressedBody]
      : [new ToChunkedDecoderOfInternalState(this.state), this.state.decodedBody];
    const decoder: Aim<ChunkedDecoder> = chunkedDecoder[0];
    const bodyBuf = chunkedDecoder[1];
    const isSmall = !isCompressed && bodyBuf.list.room.length === 0 && incomingData.length <= MAX_SMALL_LEN;
    bodyBuf.growIfNeeded(incomingData.length);
    const body = bodyBuf.list;
    const lenBefore = body.length;
    let decoded: Bytes | null | ThrownHttp1ErrorError;
    try {
      const ref = new Ref<ChunkedDecoder>(aimed(decoder));
      try {
        decoded = chunkedDecoderDecode(ref, incomingData, body);
      } finally {
        aim<ChunkedDecoder>(decoder, ref.value);
      }
    } catch (e) {
      if (!(e instanceof ThrownHttp1ErrorError)) throw e;
      decoded = e;
    }
    HTTPClient.traceReceivedChunk(this.tracing, body.room.subarray(lenBefore, body.length));
    // The consumer may keep the allocation, which has room for the framing too.
    const bufferLen = body.length;
    this.state.totalBodyReceived += bufferLen - lenBefore;
    let rest: Bytes | null;
    try {
      if (decoded instanceof ThrownHttp1ErrorError) throw decoded;
      rest = decoded;
    } catch (e) {
      if (!(e instanceof ThrownHttp1ErrorError)) throw e;
      throw new ThrownHttpErrorError(this.onMalformedChunk());
    }
    if (rest === null) {
      this.reportProgress(bufferLen);
      // streaming chunks
      if (this.streamsResponseBody()) return processReceivedBody(this, false);
      return false;
    }
    // https://github.com/oven-sh/bun/issues/36940
    if (rest.length !== 0 && !isSame(rest, END_OF_CHUNKED_HTTP1_1_ENCODING_RESPONSE_BODY)) this.state.flags.allowKeepalive = false;
    this.state.flags.receivedLastChunk = true;
    processReceivedBody(this, true);
    this.reportProgress(bufferLen);
    return true;
  }

  /** Fails the body at a malformed chunk. A `fetch()` reader still gets the chunks decoded ahead of it, like in Node. */
  onMalformedChunk(this: Pinned<HTTPClient>): HttpErrorError {
    // If the head wasn't reported yet, the Response is built from the failure and has no readable body.
    this.state.flags.hasBodyAheadOfFailure =
      this.signals.bodyReceiveMode !== null &&
      !encodingIsCompressed(this.state.encoding) &&
      this.state.metadata === null &&
      this.state.decodedBody.list.length !== 0;
    return { kind: ErrorKind.InvalidHTTPResponse };
  }

  handleResponseMetadata(this: Pinned<HTTPClient>, response: Pinned<Response>): HeaderResult {
    const isConnectReply = this.isReadingConnectReply();
    // RFC 9110 §9.3.6: a 2xx reply to CONNECT is the tunnel. Its header
    // fields frame nothing (Content-Length and Transfer-Encoding MUST be
    // ignored) and say nothing about the tunneled origin, whose response
    // this same state goes on to parse.
    if (isConnectReply && isSuccessfulConnectStatus(response.statusCode)) {
      if (this.verbose !== HTTPVerboseLevel.None) printResponse(response);
      return HeaderResult.HasBody;
    }
    let location = NOTHING;
    let pretend304: boolean = false;
    let contentCodings: u32 = 0;
    let hasKeepAliveToken: boolean = false;
    let hasTransferEncoding: boolean = false;
    const all = multiArrayListItemsName(response.headers.entries);
    const stringPointers = multiArrayListItemsValue(response.headers.entries);
    const count = Math.min(all.length, stringPointers.length);
    for (let i = 0; i < count; i++) {
      const header = Header.new(response.headers.asStr(all[i]), response.headers.asStr(stringPointers[i]));
      const asciiCaseInsensitive = knownheadersGetAsciiCaseInsensitive(header.name);
      if (asciiCaseInsensitive !== null && asciiCaseInsensitive === KnownHeader.ContentLength) {
        // byte-level parse — header.value() is network bytes, not &str
        //
        // RFC 9112 section 6.3: an invalid or conflicting
        // Content-Length is an unrecoverable framing error —
        // falling back to 0 would release a desynchronized socket
        // into the keep-alive pool.
        const contentLengthStrict = parseContentLengthStrict(header.value);
        const contentLength = contentLengthStrict !== null ? usizeOf(contentLengthStrict) : null;
        if (contentLength === null) throw new ThrownHttpErrorError({ kind: ErrorKind.InvalidContentLength });
        if (methodRefHasBody(this.method)) {
          const contentLength2 = this.state.contentLength;
          if (contentLength2 !== null && contentLength2 !== contentLength) {
            throw new ThrownHttpErrorError({ kind: ErrorKind.InvalidContentLength });
          }
          this.state.contentLength = contentLength as usize | null;
        } else {
          // ignore body size for HEAD requests
          this.state.contentLength = 0;
        }
      } else if (asciiCaseInsensitive !== null && asciiCaseInsensitive === KnownHeader.ContentEncoding) {
        if (!this.flags.disableDecompression) {
          const iterator = HeaderValueIterator.init(header.value);
          for (let token = iterator.next(); token !== null; token = iterator.next()) {
            const coding = encodingFromToken(token);
            if (!(coding !== null && coding === Encoding.Identity)) {
              if (coding !== null && encodingIsCompressed(coding) && contentCodings === 0) {
                this.state.encoding = coding as Encoding;
                contentCodings = 1;
              } else {
                // Stacked or unknown codings: we can only strip one layer, so pass through raw.
                this.state.encoding = Encoding.Identity;
                contentCodings = 0xffffffff;
              }
            }
          }
        }
      } else if (asciiCaseInsensitive !== null && asciiCaseInsensitive === KnownHeader.TransferEncoding) {
        const ref = new Ref<Encoding>(this.state.transferEncoding);
        try {
          foldTransferEncoding(header.value, ref);
        } finally {
          this.state.transferEncoding = ref.value;
        }
        hasTransferEncoding = true;
      } else if (asciiCaseInsensitive !== null && asciiCaseInsensitive === KnownHeader.Location) {
        location = header.value;
      } else if (asciiCaseInsensitive !== null && asciiCaseInsensitive === KnownHeader.Connection) {
        // `close` on any field line, any status, is sticky (RFC 9110 §5.3, RFC 9112 §9.6).
        const headerKeepAlive = connectionHeaderKeepAlive(header.value);
        if (headerKeepAlive !== null && !headerKeepAlive) this.state.flags.allowKeepalive = false as boolean;
        else if (headerKeepAlive !== null && headerKeepAlive) hasKeepAliveToken = true;
      } else if (asciiCaseInsensitive !== null && asciiCaseInsensitive === KnownHeader.KeepAlive) {
        const timeout = parseKeepaliveTimeout(header.value);
        if (timeout !== null) {
          const timeoutMs: u64 = u64(timeout) * 1000n;
          // The margin is at most half the timeout, so back-to-back requests share a connection for any N above 0.
          const reuseMs = maxU64(saturatingSubU64(timeoutMs, KEEPALIVE_TIMEOUT_MARGIN_MS), timeoutMs / 2n);
          const ms = reuseMs <= 0xffffffffn ? int(reuseMs) : 0xffffffff;
          if (ms === 0) {
            this.state.flags.allowKeepalive = false as boolean;
          } else {
            const keepaliveReuseMs = this.state.keepaliveReuseMs;
            this.state.keepaliveReuseMs = keepaliveReuseMs !== null ? Math.min(keepaliveReuseMs, ms) : ms;
          }
        }
      } else if (asciiCaseInsensitive !== null && asciiCaseInsensitive === KnownHeader.LastModified) {
        pretend304 =
          this.flags.forceLastModified &&
          response.statusCode > 199 &&
          response.statusCode < 300 &&
          this.ifModifiedSince.length !== 0 &&
          isSame(this.ifModifiedSince, header.value);
      } else if (asciiCaseInsensitive !== null && asciiCaseInsensitive === KnownHeader.AltSvc) {
        // Record regardless of *this* request's shape — a future
        // request to the same origin may be h3-eligible even if this
        // one was pinned/proxied/sendfile.
        if (this.isHttps() && this.unixSocketPath.length === 0 && !isConnectReply && h3AltSvcEnabled()) {
        }
      }
    }
    if (this.verbose !== HTTPVerboseLevel.None) printResponse(response);
    // A chunked body is read to its end all the same.
    const skipsBody = pretend304 && this.state.transferEncoding !== Encoding.Chunked;
    const hasNoBody =
      skipsBody || (response.statusCode >= 100 && response.statusCode <= 199) || response.statusCode === 204 || response.statusCode === 304;
    if (pretend304) response.statusCode = 304;
    // RFC 9112 §9.3
    const contentLength = this.state.contentLength;
    const holds =
      skipsBody ||
      (response.statusCode === 204 && contentLength !== null && contentLength > 0) ||
      (hasTransferEncoding && methodRefHasBody(this.method) && (hasNoBody || contentLength !== null || response.minorVersion === 0)) ||
      isSomeAnd(methodRefKnown(this.method), known2 => known2 === Method.CONNECT || known2 === Method.TRACE);
    if (holds) this.state.flags.allowKeepalive = false as boolean;
    // According to RFC 7230 section 3.3.3:
    //   1. Any response to a HEAD request and any response with a 1xx (Informational),
    //      204 (No Content), or 304 (Not Modified) status code
    //      [...] cannot contain a message body or trailer section.
    // Therefore in these cases set content-length to 0, so the response body is always ignored
    // and is not waited for (which could cause a timeout).
    // This applies regardless of whether we're using a proxy tunnel or not,
    // since these status codes NEVER have a body per the HTTP spec.
    if (hasNoBody) {
      this.state.contentLength = 0;
      this.state.transferEncoding = Encoding.Identity as Encoding;
    }
    // Don't do this for proxies because those connections will be open for awhile.
    if (!this.flags.proxyTunneling) {
      //
      // according to RFC 7230 section 6.3:
      //   In order to remain persistent, all messages on a connection need to
      //   have a self-defined message length (i.e., one not defined by closure
      //   of the connection)
      // therefore, if response has no content-length header and is not chunked, implicitly disable
      // the keep-alive behavior (keep-alive being the default behavior for HTTP/1.1 and not for HTTP/1.0)
      //
      // but, we must only do this IF the status code allows it to contain a body.
      // A response to HEAD has none (RFC 9112 §6.3 rule 1), but a server that ends its bodies with a close may still send one, or close.
      if (
        this.state.contentLength === null &&
        this.state.transferEncoding !== Encoding.Chunked &&
        (methodRefHasBody(this.method) || !hasKeepAliveToken)
      )
        this.state.flags.allowKeepalive = false;
    }
    // Only a 2xx response to CONNECT establishes the tunnel (above).
    // Anything else came from the proxy, not the https origin, so it
    // fails the request; the proxy's head rides along on the error.
    if (isConnectReply) {
      this.flags.proxyTunneling = false;
      // If the request is being proxied and passes through the 407 status code, then let's also not do HTTP Keep-Alive.
      this.flags.disableKeepalive = true;
      const old = pinned(response.moved());
      response.become(Response.default());
      this.storeMetadata(old);
      throw new ThrownHttpErrorError({ kind: ErrorKind.ProxyConnectFailed });
    }
    // RFC 9112 §9.3: an HTTP/1.0 response is non-persistent unless it says
    // `Connection: keep-alive`. Deliberately below the CONNECT return above:
    // proxies commonly answer CONNECT with `HTTP/1.0 200`, which says nothing
    // about the tunneled origin, whose own response is what gets judged here.
    if (response.minorVersion === 0 && !hasKeepAliveToken) this.state.flags.allowKeepalive = false;
    const statusCode = response.statusCode;
    if (statusCode === 407) this.flags.disableKeepalive = true;
    let isRedirect: boolean;
    switch (statusCode) {
      case 301:
      case 302:
      case 303:
      case 307:
      case 308:
        isRedirect = true;
        break;
      default:
        isRedirect = false;
    }
    // if is no redirect or if is redirect == "manual" just proceed
    // https://fetch.spec.whatwg.org/#redirect-status
    this.traceResponseHead(response);
    let followsRedirect: boolean = false;
    if (isRedirect) {
      if (this.redirectType === FetchRedirect.Follow && location.length !== 0 && this.remainingRedirectCount > 0) {
        this.trace(given => ({ kind: EventKind.ResponseEnd }));
        this.restoreOwnHeaders();
        // https://fetch.spec.whatwg.org/#http-redirect-fetch step 11:
        // "If internalResponse's status is not 303, request's body
        // is non-null, and request's body's source is null, then
        // return a network error." A ReadableStream body has no
        // source to replay from, so only 303 (which drops the body
        // and switches to GET) may be followed.
        if (statusCode !== 303 && this.state.originalRequestBody.kind === HTTPRequestBodyKind.Stream) {
          throw new ThrownHttpErrorError({ kind: ErrorKind.RequestBodyNotReusable });
        }
        // https://fetch.spec.whatwg.org/#concept-response-location-url: the URL parser decides, with the current URL as its base.
        const originalUrl = pinned(this.url.clone());
        const newUrl = joinWithoutFragment(stringViewBorrowUtf8(originalUrl.href), stringViewBorrowUtf8(location));
        if (newUrl.isEmpty()) throw new ThrownHttpErrorError({ kind: ErrorKind.RedirectURLInvalid });
        const newUrl2 = pinned(newUrl.toOwnedSlice());
        const parsedUrl = pinned(URL.parse(newUrl2.bytes()));
        if (!parsedUrl.hasHttpLikeProtocol()) throw new ThrownHttpErrorError({ kind: ErrorKind.UnsupportedRedirectProtocol });
        this.url.become(parsedUrl.eraseLifetime());
        const hop = RedirectHop.between(originalUrl, this.url);
        // `connectedUrl` borrows the previous hop's buffer until the socket is released.
        const old = pinned(this.redirect.moved());
        this.redirect.become(newUrl2);
        // If one of the following is true
        // - internalResponse's status is 301 or 302 and request's method is `POST`
        // - internalResponse's status is 303 and request's method is not `GET` or `HEAD`
        // then:
        if (
          ((statusCode === 301 || statusCode === 302) && methodRefEq(this.method, Method.POST)) ||
          (statusCode === 303 && !methodRefEq(this.method, Method.GET) && !methodRefEq(this.method, Method.HEAD))
        ) {
          // - Set request's method to `GET` and request's body to null.
          this.method = methodRefFrom(Method.GET);
          // https://github.com/oven-sh/bun/issues/6053
          if (this.headerEntries.len > 0) {
            // - For each headerName of request-body-header name, delete headerName from request's header list.
            let i: usize = 0;
            while (i < this.headerEntries.len) {
              const names = multiArrayListItemsName(this.headerEntries);
              const name = this.headerStr(names[i]);
              if (requestbodyheadersGetAsciiCaseInsensitive(name) !== null) {
                this.headerEntries.name.remove(i);
                this.headerEntries.value.remove(i);
                this.headerEntries.len--;
              } else {
                i++;
              }
            }
          }
        }
        // https://fetch.spec.whatwg.org/#concept-http-redirect-fetch
        // If request's current URL's origin is not same origin with
        // locationURL's origin, then for each headerName of CORS
        // non-wildcard request-header name, delete headerName from
        // request's header list.
        // The credential headers (all but `host`) follow `Flags.redirectCredentials`.
        if (!hop.sameOrigin && this.headerEntries.len > 0) {
          const stripCredentials = !hop.httpsUpgrade || this.flags.redirectCredentials === RedirectCredentialsPolicy.SameOrigin;
          let i: usize = 0;
          while (i < this.headerEntries.len) {
            const name = this.headerStr(multiArrayListItemsName(this.headerEntries)[i]);
            if (
              crossoriginstrippedrequestheadersGetAsciiCaseInsensitive(name) !== null &&
              (stripCredentials || eqIgnoreAsciiCase(name, letters("host")))
            ) {
              this.headerEntries.name.remove(i);
              this.headerEntries.value.remove(i);
              this.headerEntries.len--;
            } else {
              i++;
            }
          }
        }
        followsRedirect = true;
        if (methodRefHasRequestBody(this.method)) this.state.flags.resendRequestBodyOnRedirect = true;
      } else if (this.redirectType === FetchRedirect.Error) {
        this.trace(given => ({ kind: EventKind.ResponseEnd }));
        // error out if redirect is not allowed
        throw new ThrownHttpErrorError({ kind: ErrorKind.UnexpectedRedirect });
      }
    }
    this.state.responseStage = this.state.transferEncoding === Encoding.Chunked ? HTTPStage.BodyChunk : HTTPStage.Body;
    const contentLength2 = this.state.contentLength;
    if (this.flags.upgradeState === HTTPUpgradeState.Upgraded) {
      this.trace(given => ({ kind: EventKind.ResponseEnd }));
      this.state.contentLength = null;
      this.state.flags.allowKeepalive = false;
      return HeaderResult.HasBody;
    }
    // RFC 9112 §6.3: framing comes from Transfer-Encoding and Content-Length
    // alone. `Connection: close` only means the socket won't be reused, so a
    // `Content-Length: 0` response is still complete.
    if (
      methodRefHasBody(this.method) &&
      (contentLength2 === null || contentLength2 > 0 || this.state.transferEncoding === Encoding.Chunked)
    ) {
      if (followsRedirect) {
        // WHATWG HTTP-redirect fetch runs on the response head; the 3xx
        // body is discarded, not awaited. The socket still carries
        // undrained body bytes so it must be closed, not pooled.
        this.state.flags.allowKeepalive = false;
        return HeaderResult.Redirect;
      }
      return HeaderResult.HasBody;
    }
    if (followsRedirect) return HeaderResult.Redirect;
    return HeaderResult.Finished;
  }
}

/** What the owner does with a request that has left its socket. */
export const enum NextStep {
  Finish,
  /** All of the response has arrived, and the socket is closed. */
  Deliver,
  /** All of the response has arrived: pool or close the socket, then deliver. */
  ReleaseSocket,
  /** For a retry. */
  Connect,
  FollowRedirect,
  /** The socket now belongs to an HTTP/2 session. */
  AttachH2,
}

export const HTTP_THREAD: Gc<Ref<Pinned<HttpThread> | null>> = new Ref<Pinned<HttpThread> | null>(null);

export const HTTP_THREAD_INIT: Lasting<boolean[]> = only<boolean>(false);

export function httpThread(): Pinned<HttpThread> {
  "use inline";
  if (!Ordered.load(HTTP_THREAD_INIT, 0)) unreachable();
  return HTTP_THREAD.value!;
}

/** Scheme, host and effective port; `URL.origin` would also compare userinfo. */
function isSameOriginUrl(a: Pinned<URL>, b: Pinned<URL>): boolean {
  "use inline";
  return (
    isSameInAnyCase(a.displayProtocol(), b.displayProtocol(), true) &&
    isSameInAnyCase(a.hostname, b.hostname, true) &&
    a.getPortAuto() === b.getPortAuto()
  );
}

/** RFC 9110 §9.3.6: any 2xx response to CONNECT switches to tunnel mode. */
function isSuccessfulConnectStatus(statusCode: u32): boolean {
  "use inline";
  return statusCode >= 200 && statusCode < 300;
}

const HOST_HEADER_NAME: Bytes = bytesOf("Host");

const CONTENT_LENGTH_HEADER_NAME: Bytes = bytesOf("Content-Length");

const CHUNKED_ENCODED_HEADER: Header = Header.new(letters("Transfer-Encoding"), letters("chunked"));

const CONNECTION_HEADER: Header = Header.new(letters("Connection"), letters("keep-alive"));

const ACCEPT_HEADER: Header = Header.new(letters("Accept"), letters("*/*"));

const ACCEPT_ENCODING_NO_COMPRESSION: Bytes = bytesOf("identity");

const ACCEPT_ENCODING_COMPRESSION: Bytes = bytesOf("gzip, deflate, br, zstd");

const ACCEPT_ENCODING_HEADER_COMPRESSION: Header = Header.new(letters("Accept-Encoding"), ACCEPT_ENCODING_COMPRESSION);

const ACCEPT_ENCODING_HEADER_NO_COMPRESSION: Header = Header.new(letters("Accept-Encoding"), ACCEPT_ENCODING_NO_COMPRESSION);

const ACCEPT_ENCODING_HEADER_WITHOUT_BROTLI: Header = Header.new(letters("Accept-Encoding"), letters("gzip, deflate, zstd"));

function acceptEncodingHeader(): Header {
  "use inline";
  if (DISABLE_COMPRESSION_IN_HTTP_CLIENT) return ACCEPT_ENCODING_HEADER_NO_COMPRESSION;
  if (isRemoved(Feature.BrotliDecoder)) return ACCEPT_ENCODING_HEADER_WITHOUT_BROTLI;
  return ACCEPT_ENCODING_HEADER_COMPRESSION;
}

function getUserAgentHeader(): Header {
  "use inline";
  const isSet = OVERRIDDEN_DEFAULT_USER_AGENT[0] !== null;
  catchUp();
  const ua = isSet ? OVERRIDDEN_DEFAULT_USER_AGENT[0]! : NOTHING;
  return Header.new(letters("User-Agent"), ua.length !== 0 ? ua : bytesOf(user_agent));
}

class RedirectHop implements Value {
  constructor(
    readonly sameOrigin: boolean,
    /** http -> https on one hostname, from port 80 to port 443 or on one port. */
    readonly httpsUpgrade: boolean,
  ) {}

  static between(from: Pinned<URL>, to: Pinned<URL>): RedirectHop {
    const fromPort = from.getPortAuto();
    const toPort = to.getPortAuto();
    return new RedirectHop(
      isSameOriginUrl(from, to),
      from.isHttp() &&
        to.isHttps() &&
        isSameInAnyCase(from.hostname, to.hostname, true) &&
        (fromPort === toPort || (fromPort === 80 && toPort === 443)),
    );
  }
}

export class Request implements Value {
  constructor(
    readonly method: Bytes,
    readonly path: Bytes,
    readonly headers: Lasting<Header[]>,
  ) {}
}

const INLINE_REQUEST_HEADERS: usize = 0x100;

/** What a `Request` borrows besides the client's own strings. */
export class RequestBuffer implements Value {
  constructor(
    /** Without drop glue, `inline` can borrow `contentLength`. */
    readonly inline: Inline<Pinned<BoundedArrayAligned<Header, 256>>>,
    /** Holds the headers when `inline` is too small for them. */
    readonly overflow: Inline<Pinned<Vec<Header>>>,
  ) {}

  static default(): Pinned<RequestBuffer> {
    "use inline";
    return new RequestBuffer(boundedArrayAlignedDefault<Header, 256>(256).moved(), new Vec<Header>());
  }
}

export function tempHostname(): Bytes {
  return racyCellGet<Bytes>(TEMP_HOSTNAME)!;
}

export const enum AlpnOffer {
  H1,
  H2Only,
  H1OrH2,
}

/**
 * Sets SNI (when `hostname` is non-empty), the legacy-server-connect option,
 * the ALPN protocol list for `offer`, and enables SCT/OCSP stapling. Called
 * before a TLS socket's first handshake. It must run even when the hostname is an
 * IP literal (with empty SNI) so ALPN is still advertised.
 */
export function configureHttpClientWithAlpn(ssl: SSL, hostname: Bytes | null, offer: AlpnOffer): void {
  if (hostname !== null && cStrRefToCstr(hostname).length !== 0) SSL_set_tlsext_host_name(ssl, hostname);
  let alpns: Bytes;
  switch (offer) {
    case AlpnOffer.H1:
      alpns = ALPN_H1;
      break;
    case AlpnOffer.H1OrH2:
      alpns = ALPN_H2_H1;
      break;
    default:
      alpns = ALPN_H2;
      break;
  }
  ssl.setAlpnProtos(alpns);
}

const ALPN_H1: Bytes = ALPN_H1_TABLE;

const ALPN_H2: Bytes = ALPN_H2_TABLE;

const ALPN_H2_H1: Bytes = ALPN_H2_H1_TABLE;

/**
 * Returns the hostname to use for TLS SNI and certificate verification.
 * Priority: tls_props.server_name > client.url.hostname. The Host request
 * header is an HTTP field only and never selects the TLS peer identity.
 */
export function getTlsHostname(client: Pinned<HTTPClient>, allowProxyUrl: boolean): Bytes {
  if (allowProxyUrl) {
    const proxy = client.httpProxy;
    if (proxy !== null) return stripIpv6Brackets(proxy.hostname);
  }
  const props = client.tlsProps;
  if (props !== null) {
    const serverName = props.get().serverNameBytes();
    if (serverName !== null && serverName.length !== 0) return stripIpv6Brackets(serverName);
  }
  return stripIpv6Brackets(client.url.hostname);
}

const enum PendingH2ResolutionKind {
  /** ALPN selected h2; waiters attach onto this session. */
  H2,
  /**
   * Handshake completed and ALPN selected http/1.1. Waiters can be pinned
   * to h1 (and h2-pinned waiters failed) since the server has spoken.
   */
  H1,
  /**
   * Leader's connect/handshake failed or was aborted before ALPN. Nothing
   * has been learned about the server's protocol support, so waiters must
   * retry without protocol pinning.
   */
  LeaderFailed,
}
type PendingH2Resolution =
  | { readonly kind: PendingH2ResolutionKind.H2; readonly value: Pinned<RefPtr<ClientSession>> }
  | { readonly kind: PendingH2ResolutionKind.H1 }
  | { readonly kind: PendingH2ResolutionKind.LeaderFailed };

class InitialRequestPayloadResult implements Value {
  constructor(
    readonly hasSentHeaders: boolean,
    readonly hasSentBody: boolean,
    readonly trySendingMoreData: boolean,
  ) {}
}

/**
 * Emit `Proxy-Authorization` (auto-generated from URL credentials, unless the
 * user supplied one via `proxyHeaders`) followed by all custom
 * `proxyHeaders`. Shared by `writeConnectRequest` and `writeProxyRequest` —
 * the precedence rule (user-provided header wins over URL-derived credentials)
 * is identical for both CONNECT tunnels and absolute-form forward requests.
 */
function writeProxyAuthAndHeaders(writer: Pinned<Buf>, proxyAuthorization: Bytes | null, proxyHeaders: Pinned<Headers> | null): void {
  // Only write auto-generated proxy_authorization if user didn't provide one
  if (proxyAuthorization !== null) {
    if (!(proxyHeaders !== null && proxyHeaders.get(letters("proxy-authorization")) !== null)) {
      writer.addText("Proxy-Authorization: ");
      writer.add(proxyAuthorization);
      writer.addShort(0xa0dn, 2);
    }
  }
  // Write custom proxy headers
  if (proxyHeaders !== null) {
    const names = multiArrayListItemsName(proxyHeaders.entries);
    const values = multiArrayListItemsValue(proxyHeaders.entries);
    for (let idx = 0; idx < names.length; idx++) {
      const namePtr = names[idx];
      writer.add(proxyHeaders.asStr(namePtr));
      writer.addShort(0x203an, 2);
      writer.add(proxyHeaders.asStr(values[idx]));
      writer.addShort(0xa0dn, 2);
    }
  }
}

function writeProxyConnect(writer: Pinned<Buf>, client: Pinned<HTTPClient>): void {
  const port = client.url.getPort() !== null ? client.url.port : client.url.isHttps() ? letters("443") : letters("80");
  const proxyAuthorization = client.proxyAuthorization;
  writeConnectRequest(
    writer,
    client.url.hostname,
    port,
    proxyAuthorization !== null ? proxyAuthorization.bytes() : null,
    client.proxyHeaders,
  );
}

/**
 * Writes the proxy CONNECT request. Shared by `fetch` and the WebSocket client.
 * A `Host` or `Proxy-Connection` in `proxyHeaders` overrides the default.
 */
function writeConnectRequest(
  writer: Pinned<Buf>,
  hostname: Bytes,
  port: Bytes,
  proxyAuthorization: Bytes | null,
  proxyHeaders: Pinned<Headers> | null,
): void {
  const userProvided = (name: Bytes): boolean => proxyHeaders !== null && proxyHeaders.get(name) !== null;
  writer.addShort(0x205443454e4e4f43n, 8);
  writer.add(hostname);
  writer.push(ch(":"));
  writer.add(port);
  writer.addText(" HTTP/1.1\r\n");
  if (!userProvided(letters("host"))) {
    writer.addShort(0x203a74736f48n, 6);
    writer.add(hostname);
    writer.push(ch(":"));
    writer.add(port);
    writer.addShort(0xa0dn, 2);
  }
  if (!userProvided(letters("proxy-connection"))) writer.addText("Proxy-Connection: Keep-Alive\r\n");
  writeProxyAuthAndHeaders(writer, proxyAuthorization, proxyHeaders);
  writer.addShort(0xa0dn, 2);
}

function writeProxyRequest(writer: Pinned<Buf>, request: Request, client: Pinned<HTTPClient>): void {
  writer.add(request.method);
  // will always be http:// here, https:// needs CONNECT tunnel
  writer.addShort(0x2f2f3a7074746820n, 8);
  writer.add(client.url.hostname);
  // Only include the port in the absolute-form request URI when the
  // original URL had an explicit port. RFC 7230 §5.3.2 treats the default
  // port as redundant, and writing `:80`/`:443` here breaks proxies that
  // do strict Host/authority matching (e.g. Charles, mitmproxy). Matches
  // curl and Node.js `http.request` behavior.
  if (client.url.getPort() !== null) {
    writer.push(ch(":"));
    writer.add(client.url.port);
  }
  writer.add(request.path);
  writer.addText(" HTTP/1.1\r\nProxy-Connection: Keep-Alive\r\n");
  const proxyAuthorization = client.proxyAuthorization;
  writeProxyAuthAndHeaders(writer, proxyAuthorization !== null ? proxyAuthorization.bytes() : null, client.proxyHeaders);
  for (const header of request.headers) {
    writer.add(header.name);
    writer.addShort(0x203an, 2);
    writer.add(header.value);
    writer.addShort(0xa0dn, 2);
  }
  writer.addShort(0xa0dn, 2);
}

function writeRequest(writer: Pinned<Buf>, request: Request): void {
  writer.add(request.method);
  writer.push(ch(" "));
  writer.add(request.path);
  writer.addText(" HTTP/1.1\r\n");
  for (const header of request.headers) {
    writer.add(header.name);
    writer.addShort(0x203an, 2);
    writer.add(header.value);
    writer.addShort(0xa0dn, 2);
  }
  writer.addShort(0xa0dn, 2);
}

export function printRequest(protocol: Protocol, request: Request, url: Bytes, ignoreInsecure: boolean, body: Bytes, curl: boolean): void {
  "use cold";
  if (curl) {
    const command = pinned(new CurlFormatter(request, url, ignoreInsecure, body));
    printTo(Destination.Stderr, `${displayed(command)}\n`);
  }
  let ver: string;
  switch (protocol) {
    case Protocol.Http1_1:
      ver = "HTTP/1.1";
      break;
    case Protocol.Http2:
      ver = "HTTP/2";
      break;
    default:
      ver = "HTTP/3";
      break;
  }
  // `\\>` is a literal `>`. The pretty formatter drops a bare one as the end of a tag.
  const prefix = traceLinePrefix();
  const p = redactedNpmUrl(url);
  const requestP = request.method;
  printTo(Destination.Stderr, `${prefix}> ${ver} ${asUtf8(requestP)} ${formatted(f => p.fmt2(f))}\n`);
  for (const header of request.headers) {
    const name = header.name;
    if (isSameInAnyCase(name, letters("authorization"), true) || isSameInAnyCase(name, letters("proxy-authorization"), true)) {
      const slice = header.value;
      const index = indexOfCharUsize(slice, ch(" "));
      const schemeLen = index !== null ? index + 1 : 0;
      const p = name;
      const p22 = slice.subarray(0, schemeLen);
      printTintedTo(
        Destination.Stderr,
        c =>
          `${prefix}> ${c.r}${c.cyan}${formatted(f => escapeControlCharsFmt_BStr(p, f))}${c.r}${c.d}: ${c.r}${formatted(f => escapeControlCharsFmt_BStr(p22, f))}${c.d}[redacted]${c.r}\n`,
      );
    } else if (enableColorFor(Destination.Stderr)) {
      printTo(Destination.Stderr, `${prefix}> ${formatted(f => headerFormatterFmt(header, f))}\n`);
    } else {
      printTo(Destination.Stderr, `${prefix}> ${formatted(f => headerFormatterFmt(header, f))}\n`);
    }
  }
  flush();
}

function printResponse(response: Pinned<Response>): void {
  "use cold";
  printTo(Destination.Stderr, `${formatted(f => responseFormatterFmt(response, f))}\n`);
  flush();
}

/** After a send over a plain socket failed for good. What the peer answers is still delivered. */
function stopSending(socket: InternalSocket, sendError: i32): void {
  "use inline";
  if (sendError === 32 + 0) {
    // The peer may only have shut its read side down. If it is gone, the reads say so.
    newSocketHandlerShutdown(socket);
    return;
  }
  // The loop closes a paused socket over what it hasn't read.
  newSocketHandlerResumeStream(socket);
  newSocketHandlerRejectSend(socket, sendError);
}

/** Write data to the socket (Just a error wrapper to easly handle amount written and error handling) */
function writeToSocket<IS_SSL extends Exact<boolean>>(socket: InternalSocket, data: Bytes, isSsl: IS_SSL): usize {
  let remaining = data;
  let totalWritten: usize = 0;
  while (remaining.length !== 0) {
    const [amount, sendError]: [i32, i32] = newSocketHandlerWriteCheckError(socket, remaining, isSsl);
    // The TLS layer has done this itself.
    if (sendError !== 0 && !isSsl) stopSending(socket, sendError);
    if (amount < 0) throw new ThrownHttpErrorError({ kind: ErrorKind.WriteFailed });
    totalWritten += amount;
    remaining = remaining.subarray(amount);
    if (amount === 0) break;
  }
  return totalWritten;
}

/**
 * The `error` uSockets reports for a handshake that failed for a reason other
 * than the certificate (`packages/bun-usockets/src/crypto/openssl.cpp`) when the
 * peer went away. The other one, -71, is a fatal protocol error such as a peer
 * that does not speak TLS. Certificate problems are the positive `X509_V_ERR_*`.
 */
const US_HANDSHAKE_ECONNRESET: i32 = US_BUN_VERIFY_ERROR_T_PEER_DISCONNECTED;

/** Why a TLS handshake that reported failure failed. */
export function handshakeFailure(errorNo: i32): HttpErrorError {
  "use inline";
  if (errorNo > 0) return getCertErrorFromNo(errorNo);
  if (errorNo === US_HANDSHAKE_ECONNRESET) return { kind: ErrorKind.ConnectionClosed };
  // -71, and a failure that named no cause at all.
  return { kind: ErrorKind.TLSHandshakeFailed };
}

/**
 * Maps an X509 verify code
 * onto a `Error` whose name is the upper-snake error tag
 * (e.g. `CERT_HAS_EXPIRED`). JS-side `error.code` matches on this exact
 * string, so do NOT substitute `X509_verify_cert_error_string` output here.
 */
export function getCertErrorFromNo(errorNo: i32): HttpErrorError {
  let certError: CertError;
  switch (errorNo) {
    case 0:
      // X509_V_OK
      certError = CertError.OK;
      break;
    case 2:
      certError = CertError.UNABLE_TO_GET_ISSUER_CERT;
      break;
    case 3:
      certError = CertError.UNABLE_TO_GET_CRL;
      break;
    case 4:
      certError = CertError.UNABLE_TO_DECRYPT_CERT_SIGNATURE;
      break;
    case 5:
      certError = CertError.UNABLE_TO_DECRYPT_CRL_SIGNATURE;
      break;
    case 6:
      certError = CertError.UNABLE_TO_DECODE_ISSUER_PUBLIC_KEY;
      break;
    case 7:
      certError = CertError.CERT_SIGNATURE_FAILURE;
      break;
    case 8:
      certError = CertError.CRL_SIGNATURE_FAILURE;
      break;
    case 9:
      certError = CertError.CERT_NOT_YET_VALID;
      break;
    case 10:
      certError = CertError.CERT_HAS_EXPIRED;
      break;
    case 11:
      certError = CertError.CRL_NOT_YET_VALID;
      break;
    case 12:
      certError = CertError.CRL_HAS_EXPIRED;
      break;
    case 13:
      certError = CertError.ERROR_IN_CERT_NOT_BEFORE_FIELD;
      break;
    case 14:
      certError = CertError.ERROR_IN_CERT_NOT_AFTER_FIELD;
      break;
    case 15:
      certError = CertError.ERROR_IN_CRL_LAST_UPDATE_FIELD;
      break;
    case 16:
      certError = CertError.ERROR_IN_CRL_NEXT_UPDATE_FIELD;
      break;
    case 17:
      certError = CertError.OUT_OF_MEM;
      break;
    case 18:
      certError = CertError.DEPTH_ZERO_SELF_SIGNED_CERT;
      break;
    case 19:
      certError = CertError.SELF_SIGNED_CERT_IN_CHAIN;
      break;
    case 20:
      certError = CertError.UNABLE_TO_GET_ISSUER_CERT_LOCALLY;
      break;
    case 21:
      certError = CertError.UNABLE_TO_VERIFY_LEAF_SIGNATURE;
      break;
    case 22:
      certError = CertError.CERT_CHAIN_TOO_LONG;
      break;
    case 23:
      certError = CertError.CERT_REVOKED;
      break;
    case 24:
      certError = CertError.INVALID_CA;
      break;
    case 25:
      certError = CertError.PATH_LENGTH_EXCEEDED;
      break;
    case 26:
      certError = CertError.INVALID_PURPOSE;
      break;
    case 27:
      certError = CertError.CERT_UNTRUSTED;
      break;
    case 28:
      certError = CertError.CERT_REJECTED;
      break;
    case 29:
      certError = CertError.SUBJECT_ISSUER_MISMATCH;
      break;
    case 30:
      certError = CertError.AKID_SKID_MISMATCH;
      break;
    case 31:
      certError = CertError.AKID_ISSUER_SERIAL_MISMATCH;
      break;
    case 32:
      certError = CertError.KEYUSAGE_NO_CERTSIGN;
      break;
    case 33:
      certError = CertError.UNABLE_TO_GET_CRL_ISSUER;
      break;
    case 34:
      certError = CertError.UNHANDLED_CRITICAL_EXTENSION;
      break;
    case 35:
      certError = CertError.KEYUSAGE_NO_CRL_SIGN;
      break;
    case 36:
      certError = CertError.UNHANDLED_CRITICAL_CRL_EXTENSION;
      break;
    case 37:
      certError = CertError.INVALID_NON_CA;
      break;
    case 38:
      certError = CertError.PROXY_PATH_LENGTH_EXCEEDED;
      break;
    case 39:
      certError = CertError.KEYUSAGE_NO_DIGITAL_SIGNATURE;
      break;
    case 40:
      certError = CertError.PROXY_CERTIFICATES_NOT_ALLOWED;
      break;
    case 41:
      certError = CertError.INVALID_EXTENSION;
      break;
    case 42:
      certError = CertError.INVALID_POLICY_EXTENSION;
      break;
    case 43:
      certError = CertError.NO_EXPLICIT_POLICY;
      break;
    case 44:
      certError = CertError.DIFFERENT_CRL_SCOPE;
      break;
    case 45:
      certError = CertError.UNSUPPORTED_EXTENSION_FEATURE;
      break;
    case 46:
      certError = CertError.UNNESTED_RESOURCE;
      break;
    case 47:
      certError = CertError.PERMITTED_VIOLATION;
      break;
    case 48:
      certError = CertError.EXCLUDED_VIOLATION;
      break;
    case 49:
      certError = CertError.SUBTREE_MINMAX;
      break;
    case 50:
      certError = CertError.APPLICATION_VERIFICATION;
      break;
    case 51:
      certError = CertError.UNSUPPORTED_CONSTRAINT_TYPE;
      break;
    case 52:
      certError = CertError.UNSUPPORTED_CONSTRAINT_SYNTAX;
      break;
    case 53:
      certError = CertError.UNSUPPORTED_NAME_SYNTAX;
      break;
    case 54:
      certError = CertError.CRL_PATH_VALIDATION_ERROR;
      break;
    case 56:
      certError = CertError.SUITE_B_INVALID_VERSION;
      break;
    case 57:
      certError = CertError.SUITE_B_INVALID_ALGORITHM;
      break;
    case 58:
      certError = CertError.SUITE_B_INVALID_CURVE;
      break;
    case 59:
      certError = CertError.SUITE_B_INVALID_SIGNATURE_ALGORITHM;
      break;
    case 60:
      certError = CertError.SUITE_B_LOS_NOT_ALLOWED;
      break;
    case 61:
      certError = CertError.SUITE_B_CANNOT_SIGN_P_384_WITH_P_256;
      break;
    case 62:
      // The verdict of the in-handshake server identity check.
      return { kind: ErrorKind.ERR_TLS_CERT_ALTNAME_INVALID };
    case 63:
      certError = CertError.EMAIL_MISMATCH;
      break;
    case 64:
      certError = CertError.IP_ADDRESS_MISMATCH;
      break;
    case 65:
      certError = CertError.INVALID_CALL;
      break;
    case 66:
      certError = CertError.STORE_LOOKUP;
      break;
    case 67:
      certError = CertError.NAME_CONSTRAINTS_WITHOUT_SANS;
      break;
    default:
      certError = CertError.UNKNOWN_CERTIFICATE_VERIFICATION_ERROR;
  }
  return { kind: ErrorKind.Cert, value: certError };
}

export function carrierAbort(self: Carrier, asyncHttpId: u64): void {
  switch (self.kind) {
    case CarrierKind.Tcp: {
      const socket: Gc<Ref<InternalSocket>> = new Ref<InternalSocket>(self.value);
      const socket2 = socket.value;
      const other = httpContextEnterClient_FalseFn(socket2, client => client.closeAndAbort<false>(socket2));
      return;
    }
    case CarrierKind.Tls: {
      const socket: Gc<Ref<InternalSocket>> = new Ref<InternalSocket>(self.value);
      const socket2 = socket.value;
      const other = httpContextEnterClient(socket2, client => client.closeAndAbort<true>(socket2));
      return;
    }
    case CarrierKind.H2Connect: {
      const ctx = self.value;
      ctx!.takePendingH2Waiter(asyncHttpId).fail({ kind: ErrorKind.Aborted });
      return;
    }
    case CarrierKind.H2Parked: {
      const session = self.value;
      ClientSession.abortParked(session, asyncHttpId);
      return;
    }
    case CarrierKind.H2: {
      const stream = self.value;
      ClientSession.abortStream(stream);
      return;
    }
    case CarrierKind.H3:
      absent("bun_http::h3_client::client_session::abort_stream");
    case CarrierKind.None:
      InFlightRequest.takeHeld(asyncHttpId).fail({ kind: ErrorKind.Aborted });
      return;
  }
}

/** The producer of the request's stream body has more bytes, or ended it. */
export function carrierRequestStreamMessage(self: Carrier, message: WriteMessageType): void {
  switch (self.kind) {
    case CarrierKind.Tcp: {
      const socket: Gc<Ref<InternalSocket>> = new Ref<InternalSocket>(self.value);
      const socket2 = socket.value;
      const other = httpContextEnterClient_FalseFn(socket2, client => client.onRequestStreamMessage(message, socket2, false));
      return;
    }
    case CarrierKind.Tls: {
      const socket: Gc<Ref<InternalSocket>> = new Ref<InternalSocket>(self.value);
      const socket2 = socket.value;
      const other = httpContextEnterClient(socket2, client => client.onRequestStreamMessage(message, socket2, true));
      return;
    }
    case CarrierKind.H2: {
      const stream = self.value;
      ClientSession.streamRequestBody(stream, message);
      return;
    }
    case CarrierKind.H3:
      absent("bun_http::h3_client::client_session::stream_request_body");
    case CarrierKind.None:
    case CarrierKind.H2Connect:
    case CarrierKind.H2Parked:
      return;
  }
}

/** See `HTTPClient.sendHeldBody`. */
export function carrierReceiveResumed(self: Carrier, asyncHttpId: u64): void {
  switch (self.kind) {
    case CarrierKind.Tcp: {
      const socket: Gc<Ref<InternalSocket>> = new Ref<InternalSocket>(self.value);
      const socket2 = socket.value;
      const other = httpContextEnterClient_FalseFn(socket2, client => client.resumeReceive<false>(socket2));
      return;
    }
    case CarrierKind.Tls: {
      const socket: Gc<Ref<InternalSocket>> = new Ref<InternalSocket>(self.value);
      const socket2 = socket.value;
      const other = httpContextEnterClient(socket2, client => client.resumeReceive<true>(socket2));
      return;
    }
    case CarrierKind.H2: {
      const stream = self.value;
      ClientSession.resumeReceive(stream);
      return;
    }
    case CarrierKind.H3:
      absent("bun_http::h3_client::client_session::resume_receive");
    case CarrierKind.None:
      InFlightRequest.takeHeld(asyncHttpId).resumeHeld();
      return;
    case CarrierKind.H2Connect:
    case CarrierKind.H2Parked:
      return;
  }
}

/** The JS `checkServerIdentity` callback approved the certificate. */
export function carrierCertCheckPassed(self: Carrier): void {
  if (self.kind === CarrierKind.Tcp) {
    const socket: Gc<Ref<InternalSocket>> = new Ref<InternalSocket>(self.value);
    const socket2 = socket.value;
    const other = httpContextEnterClient_FalseFn(socket2, client => client.resumeAfterCertCheck(socket2, false));
    return;
  }
  if (self.kind === CarrierKind.Tls) {
    const socket: Gc<Ref<InternalSocket>> = new Ref<InternalSocket>(self.value);
    const socket2 = socket.value;
    const other = httpContextEnterClient(socket2, client => client.resumeAfterCertCheck(socket2, true));
  }
}

const MAX_DEFAULT_HEADERS: usize = 6;

/** Where a response stands once there is nothing more to report for now. */
export const enum Progress {
  /** For the peer, the consumer or the next decode pass. */
  Waiting,
  /** Only the last result is left. */
  Ended,
}

/** 4 MiB: a full read of ordinary text, so such bodies do not evict each other from the cache. */
const WHOLE_BODY_PASSES_PER_TURN: usize = 16;

const MAX_SMALL_LEN: usize = 16 * 0x400;

export class ThrownInFlightRequest {
  constructor(readonly error: Pinned<InFlightRequest>) {}
}
