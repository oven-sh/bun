"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import { Ref, caught, failureOf, orderOf, unreachable } from "../../rust/core.ts";
import { saturatingSubU64 } from "../../rust/integers.ts";
import { Secrets } from "../../rust/sockets.ts";
import { nanoseconds } from "../../rust/system.ts";
import { Vec, partitionPoint, pinned, sortPart } from "../../rust/vec.ts";
import { Wide } from "../../rust/wide.ts";
import { Ordered, u64 } from "dough";
import { crash, destroy } from "../bun-core/global.ts";
import { Destination, errGeneric, printTintedTo } from "../bun-core/output.ts";
import { ZSTR_EMPTY, newRacyCell } from "../bun-core/util.ts";
import {
  ArrayHashMap,
  AutoContext,
  autoContextEql_PtrSSLConfig,
  autoContextEql_U64,
  autoContextHash_PtrSSLConfig,
  autoContextHash_U64,
} from "../collections/array-hash-map.ts";
import { dropAsyncHTTP } from "../common/members.ts";
import {
  ACTIVE_REQUESTS_COUNT,
  type AsyncHTTP,
  MAX_SIMULTANEOUS_REQUESTS,
  asyncHTTPTagUnionMember,
  asyncHTTPTagUnionMember_2,
} from "./async-http.ts";
import { ErrorKind, ThrownHttpErrorError } from "./error.ts";
import {
  type ClientSession,
  h2ClientClientSessionClientSessionTagUnionMember,
  h2ClientClientSessionClientSessionTagUnionMember_2,
} from "./h2-client/client-session.ts";
import type { PendingConnect } from "./h2-client/pending-connect.ts";
import { HTTPContext, newLazyPool } from "./httpcontext.ts";
import {
  type Carrier,
  HTTP_THREAD_INIT,
  InFlightRequest,
  carrierAbort,
  carrierCertCheckPassed,
  carrierReceiveResumed,
  carrierRequestStreamMessage,
} from "./index.ts";
import { InitError, ThrownInitError } from "./init-error.ts";
import { Field } from "./signals.ts";
import { type SSLConfig, ptrSSLConfigEq, ptrSSLConfigHash } from "./ssl-config.ts";
import { wakeup } from "../model/http/http-thread.ts";
import type { Instant } from "../model/std/time.ts";
import {
  newUnboundedQueue,
  unboundedQueueIsEmpty,
  unboundedQueuePop,
  unboundedQueuePush_BoxAsyncHTTP,
} from "../model/threading/unbounded-queue.ts";
import { RefPtr, aliasableBoxFrom_HTTPContextTrue2 } from "../ptr/index.ts";
import { existsZ } from "../sys/index.ts";
import { GuardedBy } from "../threading/guarded.ts";
import type { URL } from "../url/index.ts";
import { asUtf8 } from "../../rust/highway.ts";

/**
 * SSL context cache keyed by interned SSLConfig pointer.
 * Since configs are interned via `sslConfig::globalRegistry`, pointer
 * equality is sufficient for lookup. Each entry holds a ref on its SSLConfig.
 */
class SslContextCacheEntry implements Value {
  constructor(
    /** The sockets, keep-alive pool and `SSL_CTX` of the config's TCP connections. */
    public tcp: Pinned<RefPtr<Pinned<HTTPContext<true>>>> | null,
    public lastUsedNs: u64,
  ) {}
}

function httpsContextMut(ctx: Pinned<RefPtr<Pinned<HTTPContext<true>>>>): Pinned<HTTPContext<true>> {
  return ctx.asPtr()!;
}

const SSL_CONTEXT_CACHE_MAX_SIZE: usize = 60;

const SSL_CONTEXT_CACHE_TTL_NS: u64 = 0x1a3185c5000n; // 30n * 60n * 0x3b9aca00n

const CUSTOM_SSL_CONTEXT_MAP: Gc<Ref<Pinned<ArrayHashMap<Pinned<SSLConfig> | null, Pinned<SslContextCacheEntry>>> | null>> = new Ref<Pinned<
  ArrayHashMap<Pinned<SSLConfig> | null, Pinned<SslContextCacheEntry>>
> | null>(newRacyCell<Pinned<ArrayHashMap<Pinned<SSLConfig> | null, Pinned<SslContextCacheEntry>>> | null>(null));

/**
 * Borrow the (lazily-initialized) SSL-context cache. PORTING.md §Global
 * mutable state: only ever accessed from the single HTTP client thread after
 * `onStart`, so the `&'static mut` is the unique live borrow at every call
 * site (callers must not hold the result across a call that re-enters this
 * accessor; the prior `*mut` API enforced the same per-statement reborrow
 * shape).
 */
function customSslContextMap(): Pinned<ArrayHashMap<Pinned<SSLConfig> | null, Pinned<SslContextCacheEntry>>> {
  if (CUSTOM_SSL_CONTEXT_MAP.value === null)
    CUSTOM_SSL_CONTEXT_MAP.value = ArrayHashMap.new<
      Pinned<SSLConfig> | null,
      Pinned<SslContextCacheEntry>,
      AutoContext,
      typeof AutoContext
    >(AutoContext);
  return CUSTOM_SSL_CONTEXT_MAP.value;
}

/** The HTTP thread's state that other threads touch. */
class Inbox implements Value {
  readonly hasPoolClosesAt: Inline<Lasting<boolean[]>, 1>;

  get hasPoolCloses(): boolean {
    return this.hasPoolClosesAt[0];
  }

  set hasPoolCloses(x: boolean) {
    this.hasPoolClosesAt[0] = x;
  }

  constructor(
    readonly tasks: Inline<Pinned<Vec<AsyncHTTP>>>,
    readonly shutdowns: Inline<Pinned<GuardedBy<Pinned<Vec<ShutdownMessage>>, Vec<ShutdownMessage>>>>,
    readonly writes: Inline<Pinned<GuardedBy<Pinned<Vec<WriteMessage>>, Vec<WriteMessage>>>>,
    readonly receiveResumes: Inline<Pinned<GuardedBy<Pinned<Vec<u64>>, Vec<u64>>>>,
    readonly certCheckResumes: Inline<Pinned<GuardedBy<Pinned<Vec<CertCheckResumeMessage>>, Vec<CertCheckResumeMessage>>>>,
    /** `PoolOptions.id`s whose idle connections to close. */
    readonly poolCloses: Inline<Pinned<GuardedBy<Pinned<Vec<u64>>, Vec<u64>>>>,
    /** Lets a tick skip the lock. */
    hasPoolCloses: boolean,
  ) {
    this.hasPoolClosesAt = [hasPoolCloses];
  }
}

export const INBOX: Pinned<Inbox> = new Inbox(
  /* tasks */ newUnboundedQueue<AsyncHTTP>(),
  /* shutdowns */ GuardedBy.new<Pinned<Vec<ShutdownMessage>>, Vec<ShutdownMessage>>(pinned(new Vec<ShutdownMessage>())).moved(),
  /* writes */ GuardedBy.new<Pinned<Vec<WriteMessage>>, Vec<WriteMessage>>(pinned(new Vec<WriteMessage>())).moved(),
  /* receiveResumes */ GuardedBy.new<Pinned<Vec<u64>>, Vec<u64>>(pinned(new Vec<u64>())).moved(),
  /* certCheckResumes */ GuardedBy.new<Pinned<Vec<CertCheckResumeMessage>>, Vec<CertCheckResumeMessage>>(
    pinned(new Vec<CertCheckResumeMessage>()),
  ).moved(),
  /* poolCloses */ GuardedBy.new<Pinned<Vec<u64>>, Vec<u64>>(pinned(new Vec<u64>())).moved(),
  /* hasPoolCloses */ false,
);

export class HttpThread implements Value {
  constructor(
    readonly httpContext: Inline<Pinned<HTTPContext<false>>>,
    readonly httpsContext: Inline<Pinned<HTTPContext<true>>>,
    /**
     * Stashed `InitOpts` for the default HTTPS context. When the user passed
     * no explicit CA config, `onStart` defers
     * `httpsContext.initWithThreadOpts` (which calls
     * `us_ssl_ctx_from_options` → `us_get_default_ca_store`) until the first
     * use, in `HttpThread.ensureHttpsContextInit`. A
     * fully-cached `bun install` never makes one, so the cost is skipped
     * entirely. If `--cafile` / `--ca` *was* passed, `onStart` still runs
     * init eagerly so a bad CA file crashes at thread start (the long-standing
     * test contract) and this stays `null`. HTTP-thread-only after `onStart`;
     * `Option.take` is the once-guard (no atomics needed — `connect` is never
     * reentrant).
     */
    public lazyHttpsInit: Pinned<InitOpts> | null,
    /**
     * Tasks popped from `INBOX.tasks` that couldn't start because
     * `active_requests_count >= max_simultaneous_requests`. Kept in FIFO order
     * and processed before `INBOX.tasks` on the next `drainEvents`. Owned by
     * the HTTP thread; never accessed concurrently.
     */
    readonly deferredTasks: Inline<Pinned<Vec<AsyncHTTP>>>,
    /**
     * Set by `drainQueuedShutdowns` when a shutdown's `asyncHttpId` wasn't in
     * `inFlight` — the request is either not yet started
     * (still in `INBOX.tasks`/`deferredTasks`) or already done. `drainEvents`
     * uses this to decide whether it must scan the queued/deferred lists for
     * aborted tasks when `active >= max`; without it the common at-capacity
     * path stays O(1). Owned by the HTTP thread.
     */
    public hasPendingQueuedAbort: boolean,
    /**
     * Custom TLS contexts with no ref left, see
     * `HTTPContext.destroy_between_ticks`.
     */
    readonly deadSslContexts: Inline<Pinned<Vec<Pinned<HTTPContext<true>>>>>,
    readonly timer: Instant,
    public lazyCompressor: Pinned<CompressorState> | null,
    /** What each `InFlightRequest` owns, by the `asyncHttpId` that other threads' messages name. */
    readonly inFlight: Inline<Pinned<ArrayHashMap<u64, AsyncHTTP>>>,
    /** See `Carrier.None`. */
    readonly held: Inline<Pinned<ArrayHashMap<u64, Pinned<InFlightRequest>>>>,
  ) {}

  static new(): Pinned<HttpThread> {
    return new HttpThread(
      new HTTPContext<false>(
        /* refCount */ 1,
        /* pendingSockets */ newLazyPool<false, 64>(),
        /* pendingUnixSockets */ newLazyPool<false, 128>(),
        /* parkSeq */ 0n,
        /* secure */ null,
        /* activeH2Sessions */ new Vec<Pinned<RefPtr<ClientSession>>>(),
        /* pendingH2Connects */ new Vec<Gc<Ref<PendingConnect>>>(),
        /* ssl */ false,
      ),
      /* httpsContext */ new HTTPContext<true>(
        /* refCount */ 1,
        /* pendingSockets */ newLazyPool<true, 64>(),
        /* pendingUnixSockets */ newLazyPool<true, 128>(),
        /* parkSeq */ 0n,
        /* secure */ null,
        /* activeH2Sessions */ new Vec<Pinned<RefPtr<ClientSession>>>(),
        /* pendingH2Connects */ new Vec<Gc<Ref<PendingConnect>>>(),
        /* ssl */ true,
      ),
      /* lazyHttpsInit */ null,
      /* deferredTasks */ new Vec<AsyncHTTP>(),
      /* hasPendingQueuedAbort */ false,
      /* deadSslContexts */ new Vec<Pinned<HTTPContext<true>>>(),
      /* timer */ nanoseconds(true),
      /* lazyCompressor */ null,
      /* inFlight */ ArrayHashMap.new<u64, AsyncHTTP, AutoContext, typeof AutoContext>(AutoContext),
      /* held */ ArrayHashMap.new<u64, Pinned<InFlightRequest>, AutoContext, typeof AutoContext>(AutoContext),
    );
  }

  /**
   * `Instant.elapsed().as_nanos()` is u128; checked narrow to u64 —
   * overflows only after ~584 years of process uptime.
   */
  timerRead(this: Pinned<HttpThread>): u64 {
    "use inline";
    return new Wide(saturatingSubU64(nanoseconds(true), this.timer), 0n).low;
  }

  deflater(this: Pinned<HttpThread>): Pinned<CompressorState> {
    "use inline";
    if (this.lazyCompressor === null) this.lazyCompressor = new CompressorState();
    return this.lazyCompressor;
  }

  /**
   * One-shot lazy init of the default HTTPS context. See
   * `HttpThread.lazyHttpsInit` for rationale. Called on the HTTP
   * thread by `connect::<true>` and `defaultSslCtx`; the `Option.take`
   * is the once-guard. On failure, `onInitError` diverges.
   */
  ensureHttpsContextInit(this: Pinned<HttpThread>): void {
    "use inline";
    const opts = this.lazyHttpsInit;
    this.lazyHttpsInit = null;
    if (opts !== null) this.initHttpsContextCold(opts);
  }

  initHttpsContextCold(this: Pinned<HttpThread>, opts: Pinned<InitOpts>): void {
    "use cold";
    const result = failureOf(() => this.httpsContext.initWithThreadOpts(opts), ThrownInitError);
    if (result instanceof ThrownInitError) {
      const err = result.error;
      opts.onInitError(err, opts);
    }
  }

  /** A new reference to the default HTTPS context's `SSL_CTX`, which holds the CA options of `InitOpts`. */
  defaultSslCtx(this: Pinned<HttpThread>): Secrets {
    "use inline";
    this.ensureHttpsContextInit();
    return this.httpsContext.secure!;
  }

  /** The `SSL_CTX` of a TLS connection over TCP with these options: the default one, unless they need their own. */
  sslCtxFor(this: Pinned<HttpThread>, tls: Pinned<SSLConfig> | null): Secrets {
    if (!(tls !== null && tls.get().requiresCustomRequestCtx)) return this.defaultSslCtx();
    const refptr = this.customHttpsContext(tls);
    return refptr.value.secure!;
  }

  /** The context of this config's TCP connections. */
  customHttpsContext(this: Pinned<HttpThread>, tls: Pinned<SSLConfig>): Pinned<RefPtr<Pinned<HTTPContext<true>>>> {
    const entry = this.sslContextCacheEntry(tls);
    const ctx = entry.tcp;
    if (ctx !== null) return ctx.clone(HTTPContext);
    const ctx2 = RefPtr.new<Pinned<HTTPContext<true>>, typeof RefPtr, Pinned<HTTPContext<true>>>(
      new HTTPContext<true>(
        /* refCount */ 1,
        /* pendingSockets */ newLazyPool<true, 64>(),
        /* pendingUnixSockets */ newLazyPool<true, 128>(),
        /* parkSeq */ 0n,
        /* secure */ null,
        /* activeH2Sessions */ new Vec<Pinned<RefPtr<ClientSession>>>(),
        /* pendingH2Connects */ new Vec<Gc<Ref<PendingConnect>>>(),
        /* ssl */ true,
      ),
      RefPtr,
      aliasableBoxFrom_HTTPContextTrue2,
      RefPtr.from2_2,
    );
    // `initWithConfig` fails before `group.init()` runs, which `impl Drop for HTTPContext` tolerates.
    try {
      httpsContextMut(ctx2).initWithConfig(tls.get());
    } catch (e) {
      if (!(e instanceof ThrownInitError)) throw e;
      const err = e.error;
      throw new ThrownHttpErrorError(
        err === InitError.InvalidCRL ? { kind: ErrorKind.InvalidCRL } : { kind: ErrorKind.FailedToOpenSocket },
      );
    }
    entry.tcp = ctx2.clone(HTTPContext);
    return ctx2;
  }

  /** The cache entry of an interned config, empty on first use. */
  sslContextCacheEntry(this: Pinned<HttpThread>, tls: Pinned<SSLConfig>): Pinned<SslContextCacheEntry> {
    this.evictStaleSslContexts();
    const now = this.timerRead();
    const config: Pinned<SSLConfig> | null = tls.get();
    if (!customSslContextMap().contains(config, ptrSSLConfigHash, ptrSSLConfigEq)) {
      customSslContextMap().put(
        config,
        pinned(new SslContextCacheEntry(null, now)),
        autoContextHash_PtrSSLConfig,
        autoContextEql_PtrSSLConfig,
      );
      if (customSslContextMap().count() > SSL_CONTEXT_CACHE_MAX_SIZE) evictOldestSslContext();
    }
    const entry = customSslContextMap().getMut(config)!;
    entry.lastUsedNs = now;
    return entry;
  }

  connect<IS_SSL extends Exact<boolean>>(this: Pinned<HttpThread>, client: Pinned<InFlightRequest>, isSsl: IS_SSL): void {
    if (isSsl) {
      // First SSL connect: materialize the default HTTPS `SSL_CTX` +
      // socket group now (deferred from `onStart`). Runs once; every
      // SSL socket — including unix-socket and proxy paths below —
      // funnels through here before touching `https_context.{group,secure}`.
      this.ensureHttpsContextInit();
      const tls = client.http.value.client.tlsProps;
      if (tls !== null) {
        if (tls.get().requiresCustomRequestCtx) {
          const ctx = caught(() => this.customHttpsContext(tls), ThrownHttpErrorError);
          if (ctx instanceof ThrownHttpErrorError) {
            const err = ctx.error;
            client.fail(err);
            return;
          }
          client.http.value.client.setCustomSslCtx(ctx.clone(HTTPContext));
          HttpThread.dial(httpsContextMut(ctx), client, asyncHTTPTagUnionMember_2, h2ClientClientSessionClientSessionTagUnionMember_2);
          return;
        }
      }
      HttpThread.dial(this.httpsContext, client, asyncHTTPTagUnionMember_2, h2ClientClientSessionClientSessionTagUnionMember_2);
      return;
    }
    HttpThread.dial(this.httpContext, client, asyncHTTPTagUnionMember, h2ClientClientSessionClientSessionTagUnionMember);
  }

  /** Open the connection for `client` on `ctx`: unix path, HTTP proxy, or direct. */
  static dial<IS_SSL extends boolean>(
    ctx: Pinned<HTTPContext<IS_SSL>>,
    client: Pinned<InFlightRequest>,
    tag: () => 1023,
    tag2: () => 1021,
  ): void {
    const httpProxy = client.http.value.client.httpProxy;
    const url2: Pinned<URL> | null = httpProxy !== null ? httpProxy.clone() : null;
    client.http.value.client.connectedUrl.become(url2 ?? pinned(client.http.value.client.url.clone()));
    if (client.http.value.client.unixSocketPath.length !== 0) {
      ctx.connectSocket(client, tag, tag2);
      return;
    }
    const url = client.http.value.client.httpProxy;
    if (url !== null) {
      if (url.href.length !== 0) {
        // https://github.com/oven-sh/bun/issues/11343
        if (url.protocol.length === 0 || url.hasHttpLikeProtocol()) {
          const port = url.getPortAuto();
          ctx.connect(client, port, tag2, tag);
          return;
        }
        client.fail({ kind: ErrorKind.UnsupportedProxyProtocol });
        return;
      }
    }
    client.http.value.client.connectedUrl.hostname = client.http.value.client.url.hostname;
    const port = client.http.value.client.url.getPortAuto();
    ctx.connect(client, port, tag2, tag);
  }

  /** Evict SSL context cache entries that haven't been used for ssl_context_cache_ttl_ns. */
  evictStaleSslContexts(this: Pinned<HttpThread>): void {
    const now = this.timerRead();
    const map = customSslContextMap();
    let i: usize = 0;
    while (i < map.count()) {
      const entryLastUsed = map.getValues<Pinned<SslContextCacheEntry>, Vec<Pinned<SslContextCacheEntry>>, Pinned<SslContextCacheEntry>>()[
        i
      ].lastUsedNs;
      if (saturatingSubU64(now, entryLastUsed) > SSL_CONTEXT_CACHE_TTL_NS) map.swapRemoveAt_2(i);
      else i++;
    }
  }

  /** `null` unless the request has started and its last result hasn't gone out. */
  carrierOf(this: Pinned<HttpThread>, asyncHttpId: u64): Carrier | null {
    "use inline";
    const http = this.inFlight.get_2(asyncHttpId, autoContextHash_U64, autoContextEql_U64);
    if (http === null) return null;
    return http.client.carrier;
  }

  drainQueuedShutdowns(this: Pinned<HttpThread>): void {
    for (;;) {
      // socket.close() can potentially be slow
      // Let's not block other threads while this runs.
      const made = INBOX.shutdowns.lock();
      let queuedShutdowns: Pinned<Vec<ShutdownMessage>>;
      try {
        queuedShutdowns = pinned(made.unsynchronizedValue.taken());
      } finally {
        made.drop();
      }
      for (const http of queuedShutdowns.all()) {
        const carrier = this.carrierOf(http.asyncHttpId);
        if (carrier !== null) {
          carrierAbort(carrier, http.asyncHttpId);
        } else {
          // Still in `INBOX.tasks` / `deferredTasks`, or already done. `drainEvents` scans those even when `active >= max`.
          this.hasPendingQueuedAbort = true;
        }
      }
      const len = queuedShutdowns.length;
      if (len === 0) return;
    }
  }

  drainQueuedWrites(this: Pinned<HttpThread>): void {
    for (;;) {
      const made = INBOX.writes.lock();
      let queuedWrites: Pinned<Vec<WriteMessage>>;
      try {
        queuedWrites = pinned(made.unsynchronizedValue.taken());
      } finally {
        made.drop();
      }
      for (const write of queuedWrites.all()) {
        const carrier = this.carrierOf(write.asyncHttpId);
        if (carrier !== null) carrierRequestStreamMessage(carrier, write.kind);
      }
      const len = queuedWrites.length;
      if (len === 0) return;
    }
  }

  drainQueuedCertCheckResumes(this: Pinned<HttpThread>): void {
    for (;;) {
      const made = INBOX.certCheckResumes.lock();
      let queuedCertCheckResumes: Pinned<Vec<CertCheckResumeMessage>>;
      try {
        queuedCertCheckResumes = pinned(made.unsynchronizedValue.taken());
      } finally {
        made.drop();
      }
      for (const resume of queuedCertCheckResumes.all()) {
        const carrier = this.carrierOf(resume.asyncHttpId);
        if (carrier !== null) carrierCertCheckPassed(carrier);
      }
      const len = queuedCertCheckResumes.length;
      if (len === 0) return;
    }
  }

  drainQueuedPoolCloses(this: Pinned<HttpThread>): void {
    // Read before writing so an idle tick leaves the cache line shared. The
    // flag is a hint: the queue is published by its lock, and the producer
    // wakes the loop after raising the flag.
    while (INBOX.hasPoolClosesAt[0] && Ordered.exchange(INBOX.hasPoolClosesAt, 0, false)) {
      const made = INBOX.poolCloses.lock();
      let queued: Pinned<Vec<u64>>;
      try {
        queued = pinned(made.unsynchronizedValue.taken());
      } finally {
        made.drop();
      }
      for (const poolId of queued.all()) {
        this.httpContext.closeIdleSockets(poolId);
        this.httpsContext.closeIdleSockets(poolId);
        for (const ctx of customSslContextMap().getValues<
          Pinned<SslContextCacheEntry>,
          Vec<Pinned<SslContextCacheEntry>>,
          Pinned<SslContextCacheEntry>
        >()) {
          const ctx2 = ctx.tcp;
          if (ctx2 === null) continue;
          httpsContextMut(ctx2).closeIdleSockets(poolId);
        }
      }
    }
  }

  /** One resume per request. A resume can queue the next one, which waits for the next turn. */
  drainQueuedReceiveResumes(this: Pinned<HttpThread>): void {
    const made = INBOX.receiveResumes.lock();
    let queued: Pinned<Vec<u64>>;
    try {
      queued = pinned(made.unsynchronizedValue.taken());
    } finally {
      made.drop();
    }
    sortPart(queued.room, 0, queued.length, (x, y) => orderOf(x, y));
    queued.dedup((x, y) => x === y);
    for (const id of queued.all()) {
      const carrier = this.carrierOf(id);
      if (carrier !== null) carrierReceiveResumed(carrier, id);
    }
  }

  /**
   * Parks a request that found every connection taken. Parked requests start in the order they
   * came, except that the ones with `yieldsToOtherRequests` start after all the others.
   */
  defer(this: Pinned<HttpThread>, http: AsyncHTTP): void {
    let httpLives = true;
    try {
      const yields = (http: AsyncHTTP): boolean => http.client.flags.yieldsToOtherRequests;
      // The list keeps the requests that yield at its end, so the last one tells if there are any.
      if (yields(http) || !(this.deferredTasks.length > 0 && yields(this.deferredTasks.room[this.deferredTasks.length - 1]))) {
        httpLives = false;
        this.deferredTasks.push(http);
        return;
      }
      const firstThatYields = partitionPoint(this.deferredTasks.room, 0, this.deferredTasks.length, parked => !yields(parked));
      httpLives = false;
      this.deferredTasks.insert(firstThatYields, http);
      return;
    } finally {
      if (httpLives) dropAsyncHTTP(http);
    }
  }

  drainEvents(this: Pinned<HttpThread>): void {
    // Process any pending writes **before** aborting.
    this.drainQueuedReceiveResumes();
    this.drainQueuedWrites();
    this.drainQueuedShutdowns();
    // After shutdowns: an abort or cert-rejection scheduled in the same JS
    // turn ends the request first, so the resume becomes a
    // no-op and the request is never transmitted after a same-tick abort.
    this.drainQueuedCertCheckResumes();
    this.drainQueuedPoolCloses();
    let active: usize = ACTIVE_REQUESTS_COUNT[0];
    const max = MAX_SIMULTANEOUS_REQUESTS[0];
    // Fast path: at capacity and no queued/deferred task could possibly be
    // aborted. A queued task can only become aborted via `scheduleShutdown`,
    // which we just drained — `drainQueuedShutdowns` sets
    // `hasPendingQueuedAbort` for any id it couldn't find in the `inFlight`
    // tracker. If that's clear, there's nothing to fail-fast and nothing can
    // start, so don't walk the lists.
    if (active >= max && !this.hasPendingQueuedAbort) return;
    // Deferred tasks are ones we previously popped from the MPSC queue but
    // couldn't start because we were at max. They stay in FIFO order ahead of
    // anything still in `INBOX.tasks`.
    //
    // Already-aborted tasks are started regardless of `max`: `start_()` will
    // observe the `aborted` signal and fail immediately with
    // `error.AbortedBeforeConnecting`, and `InFlightRequest.finish` decrements
    // `active_requests_count` in the same turn — so they never hold a slot.
    // Without this, an aborted fetch that was queued behind `max` would sit
    // there until some unrelated request completed; if every active request
    // is itself hung, the aborted one never settles and its promise hangs
    // forever even though the user called `controller.abort()`.
    //
    // `InFlightRequest.start` can reach `finish` synchronously (for
    // aborted tasks, or when connect() fails immediately), which reads both
    // `active_requests_count` and `deferredTasks.items.len` to decide whether
    // to wake the loop. To keep those reads accurate we swap the deferred list
    // out before iterating so the field reflects only tasks still waiting, and
    // reload `active` from the atomic after every start rather than tracking
    // it locally.
    this.hasPendingQueuedAbort = false;
    const pending = pinned(this.deferredTasks.taken());
    for (const http of pending.all()) {
      let httpLives = true;
      try {
        const aborted = http.client.signals.get(Field.Aborted);
        if (aborted || active < max) {
          httpLives = false;
          InFlightRequest.start(http);
          active = ACTIVE_REQUESTS_COUNT[0];
        } else {
          httpLives = false;
          this.deferredTasks.push(http);
        }
      } finally {
        if (httpLives) dropAsyncHTTP(http);
      }
    }
    for (let http = this.popQueuedTask(); http !== null; http = this.popQueuedTask()) {
      const http2 = http;
      let httpLives = true;
      try {
        const aborted = http.client.signals.get(Field.Aborted);
        if (!aborted && active >= max) {
          // Can't start this one yet. Defer it (preserves FIFO relative to
          // later pops) and keep draining — there may be aborted tasks
          // behind it that we can fail-fast right now.
          httpLives = false;
          this.defer(http);
          continue;
        }
        httpLives = false;
        InFlightRequest.start(http);
        active = ACTIVE_REQUESTS_COUNT[0];
      } finally {
        if (httpLives) dropAsyncHTTP(http2);
      }
    }
  }

  hasUnstartedTasks(this: Pinned<HttpThread>): boolean {
    "use inline";
    return !unboundedQueueIsEmpty(INBOX.tasks) || this.deferredTasks.length !== 0;
  }

  static scheduleReceiveResume(asyncHttpId: u64): void {
    {
      using queued = INBOX.receiveResumes.lock();
      if (queued.unsynchronizedValue.length > 0 && queued.unsynchronizedValue.room[queued.unsynchronizedValue.length - 1] === asyncHttpId)
        return;
      queued.unsynchronizedValue.push(asyncHttpId);
    }
    wakeup();
  }

  /**
   * Everything this thread runs is inside `drainEvents` or `tick`, and
   * this runs between the two, so no socket callback is on the stack.
   */
  freeDeadSslContexts(this: Pinned<HttpThread>): void {
    "use inline";
    // One at a time: a context's `Drop` closes its sockets, and a close
    // handler is free to drop the last ref of another context.
    while (this.deadSslContexts.length > 0) {
      const ctx = this.deadSslContexts.pop();
      destroy<Pinned<HTTPContext<true>>>(ctx);
    }
  }

  /** Any thread. A request comes back through its last result callback. */
  static schedule(requests: [AsyncHTTP]): void {
    let any_: boolean = false;
    const all: Lasting<AsyncHTTP[]> = [requests[0]];
    for (const http of all) {
      unboundedQueuePush_BoxAsyncHTTP(INBOX.tasks, http);
      any_ = true;
    }
    if (any_) {
      if (!isInitialized()) unreachable();
      wakeup();
    }
  }

  popQueuedTask(this: Pinned<HttpThread>): AsyncHTTP | null {
    return unboundedQueuePop(INBOX.tasks);
  }
}

class WriteMessage implements Value {
  constructor(
    readonly asyncHttpId: u64,
    readonly kind: WriteMessageType,
  ) {}
}

export const enum WriteMessageType {
  Data,
  End,
  /** The stream body broke its declared Content-Length; a no-op once that body was dropped. */
  LengthMismatch,
}

class ShutdownMessage implements Value {
  constructor(readonly asyncHttpId: u64) {}
}

/**
 * The JS thread's `checkServerIdentity` callback approved the peer
 * certificate; un-park the connection so the request is written.
 */
class CertCheckResumeMessage implements Value {
  constructor(readonly asyncHttpId: u64) {}
}

class CompressorState implements Value {
  unused: u8 = 0;
}

export class InitOpts implements Value {
  constructor(
    public ca: Lasting<Bytes[]>,
    readonly absCaFileName: Bytes,
    readonly onInitError: (a: InitError, b: Pinned<InitOpts>) => never,
  ) {}

  clone(this: Pinned<InitOpts>): InitOpts {
    return new InitOpts(this.ca, this.absCaFileName, this.onInitError);
  }

  static default(): Pinned<InitOpts> {
    return new InitOpts([], ZSTR_EMPTY, onInitErrorNoop);
  }
}

function onInitErrorNoop(err: InitError, opts: Pinned<InitOpts>): never {
  switch (err) {
    case InitError.LoadCAFile:
      if (!existsZ(opts.absCaFileName)) errGeneric("could not find the CA file '{}'", [asUtf8(opts.absCaFileName)]);
      else
        errGeneric("could not load the CA file '{}': it can't be read, or it holds no valid PEM certificate", [asUtf8(opts.absCaFileName)]);
      break;
    case InitError.InvalidCAFile:
      errGeneric("the CA file '{}' holds no valid certificate", [asUtf8(opts.absCaFileName)]);
      break;
    case InitError.InvalidCA:
      errGeneric("the CA certificate is invalid");
      break;
    case InitError.InvalidCRL:
      errGeneric("the certificate revocation list (CRL) is invalid");
      break;
    default:
      printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} could not start the HTTP client thread\n`);
      break;
  }
  crash();
}

/** Evict the least-recently-used SSL context cache entry. */
function evictOldestSslContext(): void {
  const map = customSslContextMap();
  if (map.count() === 0) return;
  let oldestIdx: usize = 0;
  let oldestTime: u64 = 0xffffffffffffffffn;
  const all = map.getValues<Pinned<SslContextCacheEntry>, Vec<Pinned<SslContextCacheEntry>>, Pinned<SslContextCacheEntry>>();
  for (let i = 0; i < all.length; i++) {
    const entry = all[i];
    if (entry.lastUsedNs < oldestTime) {
      oldestTime = entry.lastUsedNs;
      oldestIdx = i;
    }
  }
  map.swapRemoveAt_2(oldestIdx);
}

/** Whether `init` has run; `httpThread` panics before that. */
export function isInitialized(): boolean {
  return Ordered.load(HTTP_THREAD_INIT, 0);
}
