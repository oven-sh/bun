"use on demand";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../rust/bytes.ts";
import { Ref, caught, unreachable } from "../../rust/core.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { saturatingSubU64 } from "../../rust/integers.ts";
import { type One, boxed } from "../../rust/pointers.ts";
import { nanoseconds } from "../../rust/system.ts";
import { Vec, only, pinned } from "../../rust/vec.ts";
import { Wide } from "../../rust/wide.ts";
import { Relaxed, ch, lastingOf, letters, storeLatin1, u64 } from "dough";
import { LOC_EMPTY, type Log, type Source } from "../ast/index.ts";
import { encodeLenFromSize } from "../base64/index.ts";
import { IS_FETCH_PRECONNECT_SUPPORTED } from "../bun-core/feature-flags.ts";
import { ThrownParseIntError, parseInt } from "../bun-core/fmt.ts";
import { destroy } from "../bun-core/global.ts";
import { containsAny } from "../bun-core/string/immutable.ts";
import type { MutableString } from "../bun-core/string/mutable-string.ts";
import { type StringPointer, encode } from "../bun-core/util.ts";
import type { ArrayHashMap } from "../collections/array-hash-map.ts";
import { MultiArrayListHeaderEntry } from "../collections/index.ts";
import { u16TryFromTryFrom, u16TryFromWide } from "../common/answers.ts";
import { dropAsyncHTTP, dropSyncResultSlot } from "../common/members.ts";
import type { Loader } from "../dotenv/env-loader.ts";
import type { Headers } from "../http-types/etag.ts";
import { Method, type MethodRef, methodRefFrom } from "../http-types/method.ts";
import { FetchRedirect } from "../http-types/mime-type.ts";
import type { CompressOption } from "./compress-body.ts";
import { ErrorKind, ThrownHttpErrorError } from "./error.ts";
import { type HTTPRequestBody, HTTPRequestBodyKind } from "./httprequest-body.ts";
import { HttpThread, INBOX, InitOpts, isInitialized } from "./httpthread.ts";
import {
  ASYNC_HTTP_ID_MONOTONIC,
  CarrierKind,
  Flags,
  HTTPClient,
  type HTTPClientResult,
  type HTTPResponseMetadata,
  HTTPVerboseLevel,
  PoolBypass,
  PoolOptions,
  type ProxySettings,
  httpThread,
} from "./index.ts";
import { InternalState } from "./internal-state.ts";
import { Signals } from "./signals.ts";
import type { SSLConfig } from "./ssl-config.ts";
import { type Cow, cowDeref_U8s } from "../model/alloc/borrow.ts";
import { HTTPClientResultCallback } from "../model/http.ts";
import { noopCallback, wait } from "../model/http/async-http.ts";
import { init, wakeup } from "../model/http/http-thread.ts";
import { unboundedQueuePush_BoxAsyncHTTP } from "../model/threading/unbounded-queue.ts";
import { Condition } from "../threading/condition.ts";
import { GuardedBy2 } from "../threading/guarded.ts";
import { ThrownDecodeError, URL, percentEncodingDecodeAlloc } from "../url/index.ts";

export class AsyncHTTP {
  constructor(
    readonly requestHeaders: Inline<Pinned<MultiArrayListHeaderEntry>>,
    public requestBody: HTTPRequestBody,
    readonly method: MethodRef,
    readonly url: Inline<Pinned<URL>>,
    /** Set by the first attempt. */
    public original: Pinned<OriginalClientState> | null,
    readonly client: Inline<Pinned<HTTPClient>>,
    public elapsed: u64,
  ) {}

  static get TAG(): 1023 {
    return 1023;
  }

  static get TAG2(): 1023 {
    return 1023;
  }

  /** `method` is a verb, or a `MethodRef` whose token is in `headersBuf`. */
  static init(
    method: Method,
    url: Pinned<URL>,
    headers: Pinned<MultiArrayListHeaderEntry>,
    headersBuf: Bytes,
    requestBody: Bytes,
    callback: HTTPClientResultCallback,
    redirectType: FetchRedirect,
    options: Pinned<Options>,
  ): AsyncHTTP {
    "use inline";
    return AsyncHTTP.initWithMethod(methodRefFrom(method), url, headers, headersBuf, requestBody, callback, redirectType, options);
  }

  static initWithMethod(
    method: MethodRef,
    url: Pinned<URL>,
    headers: Pinned<MultiArrayListHeaderEntry>,
    headersBuf: Bytes,
    requestBody: Bytes,
    callback: HTTPClientResultCallback,
    redirectType: FetchRedirect,
    options: Pinned<Options>,
  ): AsyncHTTP {
    // Note: the same `headers` value goes in both `AsyncHTTP.requestHeaders`
    // and `client.headerEntries`; `MultiArrayList` owns its allocation, so clone here.
    const client = makeClient(
      method,
      url.clone(),
      new MultiArrayListHeaderEntry(headers.name.clone(), headers.value.clone(), headers.len),
      headersBuf,
      options.signals ?? Signals.default(),
      options.httpProxy,
      options.proxyHeaders,
      redirectType,
      callback,
    );
    const x: HTTPRequestBody = { kind: HTTPRequestBodyKind.Bytes, value: requestBody };
    const this_ = new AsyncHTTP(
      headers.moved(),
      /* requestBody */ x,
      method,
      url.moved(),
      /* original */ null,
      client.moved(),
      /* elapsed */ 0n,
    );
    let thisLives = true;
    try {
      const val = options.unixSocketPath;
      if (val !== null) this_.client.unixSocketPath = val;
      const optionsVal = options.disableTimeout;
      if (optionsVal !== null) this_.client.flags.disableTimeout = optionsVal;
      const val2 = options.idleTimeoutSeconds;
      if (val2 !== null) this_.client.idleTimeoutSeconds = val2 as u32 | null;
      const val3 = options.verbose;
      if (val3 !== null) this_.client.verbose = val3;
      const val4 = options.disableDecompression;
      if (val4 !== null) this_.client.flags.disableDecompression = val4;
      const val5 = options.maxRedirects;
      if (val5 !== null) this_.client.remainingRedirectCount = Math.min(val5, 126) + 1;
      const val6 = options.disableKeepalive;
      if (val6 !== null) this_.client.flags.disableKeepalive = val6;
      const val7 = options.rejectUnauthorized;
      if (val7 !== null) this_.client.flags.rejectUnauthorized = val7;
      const val8 = options.tlsProps;
      if (val8 !== null) this_.client.tlsProps = val8 as Pinned<SSLConfig> | null;
      this_.client.compress = options.compress;
      this_.client.proxySettings = options.proxySettings;
      this_.client.pool = options.pool;
      if (options.bypassPool) this_.client.flags.poolBypass = PoolBypass.NotThisHop as PoolBypass;
      thisLives = false;
      return this_;
    } finally {
      if (thisLives) dropAsyncHTTP(this_);
    }
  }

  /**
   * Construct an `AsyncHTTP` for a synchronous request driven via
   * `sendSync`.
   *
   * Borrowed inputs (`url`, `headersBuf`, `requestBody`, `httpProxy`)
   * are tied to lifetime `'a` and must outlive the returned value — in
   * practice they live on the calling stack frame and the request is driven
   * to completion via `sendSync` before that frame returns.
   */
  static initSync(
    method: Method,
    url: Pinned<URL>,
    headers: Pinned<MultiArrayListHeaderEntry>,
    headersBuf: Bytes,
    requestBody: Bytes,
    httpProxy: Pinned<URL> | null,
    proxySettings: Gc<Ref<ProxySettings>> | null,
    redirectType: FetchRedirect,
  ): AsyncHTTP {
    return AsyncHTTP.init(
      method,
      url,
      headers,
      headersBuf,
      requestBody,
      noopCallback(),
      redirectType,
      new Options(
        httpProxy,
        proxySettings,
        /* proxyHeaders */ null,
        /* signals */ null,
        /* unixSocketPath */ null,
        /* disableTimeout */ null,
        /* idleTimeoutSeconds */ null,
        /* verbose */ null,
        /* disableKeepalive */ null,
        /* disableDecompression */ null,
        /* maxRedirects */ null,
        /* rejectUnauthorized */ null,
        /* tlsProps */ null,
        /* compress */ null,
        PoolOptions.default(),
        /* bypassPool */ false,
      ),
    );
  }

  static sendSync(self: AsyncHTTP, responseBuffer: Pinned<MutableString>): HTTPResponseMetadata {
    const rest = AsyncHTTP.sendSyncForResult(self, responseBuffer);
    const result = rest[1];
    try {
      return result.intoMetadata();
    } finally {
      dropAsyncHTTP(rest[0]);
    }
  }

  /** Like `sendSync`, but returns what the caller needs to decide whether to retry, and to do so. */
  static sendSyncForResult(self: AsyncHTTP, responseBuffer: Pinned<MutableString>): [AsyncHTTP, Pinned<HTTPClientResult>] {
    let selfLives = true;
    try {
      // `InFlightRequest.connect` sends any other scheme over plain TCP (`fetch("host:port/path")` relies on it); no blocking caller means that.
      if (!self.url.hasHttpLikeProtocol()) throw new ThrownHttpErrorError({ kind: ErrorKind.UnsupportedProtocol });
      const slot = SyncResultSlot.new();
      let slotLives = true;
      try {
        selfLives = false;
        const all: Lasting<AsyncHTTP[]> = [self];
        const syncResultSlots: Lasting<Pinned<SyncResultSlot>[]> = [slot];
        init(InitOpts.default());
        let any_: boolean = false;
        for (let i = 0; i < 1; i++) {
          const f = ([slot, request]: [Pinned<SyncResultSlot>, AsyncHTTP]): AsyncHTTP => {
            let requestLives = true;
            try {
              request.client.resultCallback = HTTPClientResultCallback.new<Pinned<SyncResultSlot>>(slot, syncResultSlotOnResult);
              requestLives = false;
              return request;
            } finally {
              if (requestLives) dropAsyncHTTP(request);
            }
          };
          const http = f([syncResultSlots[i], all[i]]);
          unboundedQueuePush_BoxAsyncHTTP(INBOX.tasks, http);
          any_ = true;
        }
        if (any_) {
          if (!isInitialized()) unreachable();
          wakeup();
        }
        for (const item of [slot] as const) wait(item);
        slotLives = false;
        const [request, result]: [AsyncHTTP, Pinned<HTTPClientResult>] = slot.intoInner();
        let requestLives = true;
        try {
          result.bodyInto(responseBuffer.list);
          requestLives = false;
          return [request, result];
        } finally {
          if (requestLives) dropAsyncHTTP(request);
        }
      } finally {
        if (slotLives) dropSyncResultSlot(slot);
      }
    } finally {
      if (selfLives) dropAsyncHTTP(self);
    }
    unreachable();
  }

  onStart(): void {
    this.client.holdSlot(true);
    const original = this.original;
    if (original !== null) {
      this.resetForRetry(original);
    } else {
      const httpProxy = this.client.httpProxy;
      this.original = new OriginalClientState(
        this.client.flags.copy(),
        this.client.remainingRedirectCount,
        httpProxy !== null ? httpProxy.href : null,
        this.client.unixSocketPath,
      );
    }
    const proxy = this.client.httpProxy;
    if (proxy !== null) this.client.proxyAuthorization = basicAuthorization(proxy);
    this.elapsed = httpThreadTimerRead();
    const requestBody = this.requestBody;
    let body: HTTPRequestBody;
    if (requestBody.kind === HTTPRequestBodyKind.Bytes) {
      const bytes = requestBody.value;
      // Stays for the next attempt.
      body = { kind: HTTPRequestBodyKind.Bytes, value: bytes };
    } else {
      const old = this.requestBody;
      this.requestBody = { kind: HTTPRequestBodyKind.Bytes, value: NOTHING } as HTTPRequestBody;
      body = old;
    }
    this.client.beginAttempt(body);
  }

  /** Restores `client` to its state before the first attempt. */
  resetForRetry(original: Pinned<OriginalClientState>): void {
    const client = this.client;
    client.method = this.method;
    client.url.become(this.url.clone());
    client.connectedUrl.become(URL.default());
    client.redirect.become(new Buf());
    // Cloned from `requestHeaders` in `init`, and it only shrinks.
    if (client.headerEntries.name.capacity() < this.requestHeaders.len) unreachable();
    client.headerEntries.name.length = 0;
    client.headerEntries.value.length = 0;
    client.headerEntries.len = 0;
    client.headerEntries.name.add(this.requestHeaders.name.all());
    client.headerEntries.value.add(this.requestHeaders.value.all());
    client.headerEntries.len += this.requestHeaders.len;
    client.flags.become(original.flags);
    client.remainingRedirectCount = original.remainingRedirectCount;
    const httpProxy = original.httpProxy;
    client.httpProxy = httpProxy !== null ? URL.parseSingleReader(httpProxy) : null;
    client.proxyAuthorization = null;
    client.unixSocketPath = original.unixSocketPath;
    client.allowRetry = false;
    client.h2Retries = 0;
    client.compressedRequestBody.become(new Buf());
    client.compressedBodyLen = 0;
  }
}

/** What an attempt changes in `client`, besides what `AsyncHTTP` has a field for. */
class OriginalClientState implements Value {
  constructor(
    readonly flags: Inline<Pinned<Flags>>,
    readonly remainingRedirectCount: i8,
    readonly httpProxy: Bytes | null,
    readonly unixSocketPath: Bytes,
  ) {}
}

export const ACTIVE_REQUESTS_COUNT: Lasting<usize[]> = only<usize>(0);

export const MAX_SIMULTANEOUS_REQUESTS: Lasting<usize[]> = only<usize>(0x100);

/** Read the HTTP-thread monotonic timer in nanoseconds. */
export function httpThreadTimerRead(): u64 {
  "use inline";
  const self = httpThread().timer;
  return new Wide(saturatingSubU64(nanoseconds(true), self), 0n).low;
}

/** A CR, LF or NUL ends the header line that a configured value (token, OTP, user agent) is written into as is. */
export function breaksHeaderLine(value: Bytes): boolean {
  return containsAny(value, letters("\r\n\u0000"));
}

/**
 * The `Basic <b64(user:pass)>` credentials for a URL's userinfo, as sent in
 * `Authorization` / `Proxy-Authorization`. `null` when the URL has no
 * userinfo, or (logged) when it does not percent-decode.
 */
export function basicAuthorization(url: Pinned<URL>): Pinned<Buf> | null {
  if (url.username.length === 0 && url.password.length === 0) return null;
  const u = caught(() => percentEncodingDecodeAlloc(url.username), ThrownDecodeError);
  if (u instanceof ThrownDecodeError) return null;
  const password = caught(() => percentEncodingDecodeAlloc(url.password), ThrownDecodeError);
  if (password instanceof ThrownDecodeError) return null;
  const auth = pinned(new Buf(u.length + 1 + password.length));
  auth.add(u);
  auth.push(ch(":"));
  auth.add(password);
  const size = encodeLenFromSize(auth.length);
  const buf = pinned(Buf.filled(size + 6, 0));
  const encodedLen = encode(buf.room.subarray(6, buf.length), auth.bytes());
  storeLatin1(buf.room, 0, "Basic ");
  buf.truncate(6 + encodedLen);
  return buf;
}

/**
 * Construct an `HTTPClient` with all defaults except the supplied fields.
 * `HTTPClient` has no `Default` (it has a `Drop` impl with side-effects), so
 * this is the single place that enumerates the field set.
 */
function makeClient(
  method: MethodRef,
  url: Pinned<URL>,
  headerEntries: Pinned<MultiArrayListHeaderEntry>,
  headerBuf: Bytes,
  signals: Pinned<Signals>,
  httpProxy: Pinned<URL> | null,
  proxyHeaders: Pinned<Headers> | null,
  redirectType: FetchRedirect,
  resultCallback: HTTPClientResultCallback,
): Pinned<HTTPClient> {
  // Note: DEFAULT_REDIRECT_COUNT (= 127) is crate-private in lib.rs;
  // duplicated as a literal here.
  // The client dials and authenticates a proxy from this one parse, whoever made the URL.
  const old = Relaxed.add(ASYNC_HTTP_ID_MONOTONIC, 0, 1n);
  return new HTTPClient(
    resultCallback,
    /* asyncHttpId */ old,
    /* holdsSlot */ false,
    method,
    headerEntries.moved(),
    headerBuf,
    url.moved(),
    /* connectedUrl */ URL.default(),
    HTTPVerboseLevel.None,
    /* remainingRedirectCount */ 127,
    /* allowRetry */ false,
    /* h2Retries */ 0,
    redirectType,
    /* redirect */ new Buf(),
    /* progress */ null,
    Flags.default().moved(),
    /* idleTimeoutSeconds */ null,
    InternalState.default().moved(),
    /* tlsProps */ null,
    /* customSslCtx */ null,
    /* ifModifiedSince */ NOTHING,
    httpProxy !== null ? URL.parseSingleReader(httpProxy.href) : null,
    /* proxySettings */ null,
    proxyHeaders,
    /* proxyAuthorization */ null,
    /* proxyTunnel */ null,
    { kind: CarrierKind.None },
    /* pendingH2 */ null,
    signals,
    /* unixSocketPath */ NOTHING,
    /* compress */ null,
    /* compressedRequestBody */ new Buf(),
    /* compressedBodyLen */ 0,
    PoolOptions.default(),
    /* tracing */ null,
  );
}

export function loadEnv(logger: Log, env: Pinned<Loader>): void {
  const maxHttpRequests = env.get(letters("BUN_CONFIG_MAX_HTTP_REQUESTS"));
  if (maxHttpRequests !== null) {
    // Note: env vars are bytes — never round-trip through &str.
    const result = caught((): u16 => parseInt(maxHttpRequests, 10, u16TryFromTryFrom, u16TryFromWide), ThrownParseIntError);
    if (result instanceof ThrownParseIntError) {
      logger.addErrorFmt<Pinned<Source> | null>(
        null,
        LOC_EMPTY,
        `BUN_CONFIG_MAX_HTTP_REQUESTS value "${asUtf8(maxHttpRequests)}" is not a valid integer between 1 and 65535`,
      );
      return;
    }
    const max: u16 = result;
    if (max === 0) {
      logger.addWarningFmt(null, LOC_EMPTY, "BUN_CONFIG_MAX_HTTP_REQUESTS value must be a number between 1 and 65535");
      return;
    }
    MAX_SIMULTANEOUS_REQUESTS[0] = max;
  }
}

export class Options implements Value {
  constructor(
    public httpProxy: Pinned<URL> | null,
    readonly proxySettings: Gc<Ref<ProxySettings>> | null,
    readonly proxyHeaders: Pinned<Headers> | null,
    public signals: Pinned<Signals> | null,
    readonly unixSocketPath: Bytes | null,
    readonly disableTimeout: boolean | null,
    /**
     * Per-request idle timeout override in seconds; see
     * `HTTPClient.idleTimeoutSeconds`.
     */
    readonly idleTimeoutSeconds: u32 | null,
    readonly verbose: HTTPVerboseLevel | null,
    readonly disableKeepalive: boolean | null,
    readonly disableDecompression: boolean | null,
    readonly maxRedirects: u8 | null,
    readonly rejectUnauthorized: boolean | null,
    readonly tlsProps: Pinned<SSLConfig> | null,
    readonly compress: CompressOption | null,
    readonly pool: PoolOptions,
    readonly bypassPool: boolean,
  ) {}
}

function onPreconnectResult(href: One<Cow<Bytes, Pinned<Buf>>> | null, finished: AsyncHTTP | null, given: Pinned<HTTPClientResult>): void {
  "use inline";
  if (finished !== null) dropAsyncHTTP(finished);
  destroy<One<Cow<Bytes, Pinned<Buf>>>>(href);
}

/** `tlsProps` is what the request this is for will pass: a pooled socket is only taken by a request with the same one. */
export function preconnect(href: Cow<Bytes, Pinned<Buf>>, tlsProps: Pinned<SSLConfig> | null): void {
  if (!IS_FETCH_PRECONNECT_SUPPORTED) return;
  init(InitOpts.default());
  const url = pinned(URL.parse(cowDeref_U8s(boxed(href).value)));
  const asyncHttp = AsyncHTTP.init(
    Method.GET,
    url,
    new MultiArrayListHeaderEntry(new Vec<StringPointer>(), new Vec<StringPointer>(), 0),
    NOTHING,
    NOTHING,
    HTTPClientResultCallback.new<One<Cow<Bytes, Pinned<Buf>>>>(lastingOf(1, href), onPreconnectResult),
    FetchRedirect.Manual,
    new Options(
      /* httpProxy */ null,
      /* proxySettings */ null,
      /* proxyHeaders */ null,
      /* signals */ null,
      /* unixSocketPath */ null,
      /* disableTimeout */ null,
      /* idleTimeoutSeconds */ null,
      /* verbose */ null,
      /* disableKeepalive */ null,
      /* disableDecompression */ null,
      /* maxRedirects */ null,
      /* rejectUnauthorized */ null,
      tlsProps,
      /* compress */ null,
      PoolOptions.default(),
      /* bypassPool */ false,
    ),
  );
  asyncHttp.client.flags.isPreconnectOnly = true;
  HttpThread.schedule([asyncHttp]);
}

/** The request and the result of a blocking send. */
export class SyncResultSlot implements Value {
  constructor(
    readonly slot: Inline<Pinned<GuardedBy2<[AsyncHTTP, Pinned<HTTPClientResult>] | null>>>,
    readonly cv: Condition,
  ) {}

  static new(): Pinned<SyncResultSlot> {
    "use inline";
    return new SyncResultSlot(GuardedBy2.newMaybeAsyncHTTPAndHTTPClientResult(null).moved(), Condition.new());
  }

  intoInner(this: Pinned<SyncResultSlot>): [AsyncHTTP, Pinned<HTTPClientResult>] {
    "use inline";
    try {
      const old = this.slot.unsynchronizedValue;
      this.slot.unsynchronizedValue = null;
      return old!;
    } finally {
      dropSyncResultSlot(this);
    }
  }
}

export function syncResultSlotOnResult(
  this_: Pinned<SyncResultSlot> | null,
  finished: AsyncHTTP | null,
  result: Pinned<HTTPClientResult>,
): void {
  // `initSync` sets no streaming signal, so the last result is the only one.
  const request = finished!;
  let requestLives = true;
  try {
    const this2 = this_!;
    using slot = this2.slot.lock();
    requestLives = false;
    const next = result.withoutBorrowedBody();
    const old = slot.unsynchronizedValue;
    if (old !== null) dropAsyncHTTP(old[0]);
    slot.unsynchronizedValue = [request, next];
    this2.cv.notifyOne();
    return;
  } finally {
    if (requestLives) dropAsyncHTTP(request);
  }
}

export function releasePastPeak<V>(map: Pinned<ArrayHashMap<u64, V>>): void {
  "use inline";
  if (map.capacity() > 10000 && map.count() < 100) map.shrinkAndFree(map.count());
}

export function asyncHTTPTagUnionMember(): 1023 {
  return AsyncHTTP.TAG;
}

export function asyncHTTPTagUnionMember_2(): 1023 {
  return AsyncHTTP.TAG2;
}
