"use on demand";
import { zeros } from "../../rust/buf.ts";
import { type Bytes, NOTHING, isSame, kept } from "../../rust/bytes.ts";
import { Ref, caught, orNull, orderOf, unreachable } from "../../rust/core.ts";
import { divCeil, saturatingAddU64 } from "../../rust/integers.ts";
import { positionFrom } from "../../rust/lists.ts";
import { type Aim, Ptr, aim, aimed, defined } from "../../rust/pointers.ts";
import { Secrets } from "../../rust/sockets.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { bitOf, int, u64, wrapU64 } from "dough";
import { ServerIdentity } from "../boringssl/index.ts";
import { zStrIsEmpty } from "../bun-core/util.ts";
import { type AsyncHTTP, asyncHTTPTagUnionMember, asyncHTTPTagUnionMember_2 } from "./async-http.ts";
import { ErrorKind } from "./error.ts";
import {
  ClientSession,
  OfH2ClientClientSessionClientSession,
  h2ClientClientSessionClientSessionTagUnionMember,
  h2ClientClientSessionClientSessionTagUnionMember_2,
} from "./h2-client/client-session.ts";
import { PendingConnect } from "./h2-client/pending-connect.ts";
import { HTTPCertError } from "./httpcert-error.ts";
import type { InitOpts } from "./httpthread.ts";
import {
  AlpnOffer,
  type Carrier,
  CarrierKind,
  END_OF_CHUNKED_HTTP1_1_ENCODING_RESPONSE_BODY,
  type HTTPClient,
  InFlightRequest,
  NextStep,
  type PoolOptions,
  ThrownInFlightRequest,
  getCertErrorFromNo,
  handshakeFailure,
} from "./index.ts";
import { type InitError, ThrownInitError } from "./init-error.ts";
import { HTTPStage, TransportEnd } from "./internal-state.ts";
import { ProxyTunnel } from "./proxy-tunnel.ts";
import { type Endpoints, EventKind } from "./request-trace.ts";
import { SSLConfig } from "./ssl-config.ts";
import type { SSL } from "../model/boringssl-sys/boringssl.ts";
import { HiveArray } from "../model/collections/hive-array.ts";
import { type ControlFlow, ControlFlowKind } from "../model/core/ops/control-flow.ts";
import { nowCoarse } from "../model/core/util.ts";
import {
  type Tagged,
  taggedPtrUnionAsUnchecked,
  taggedPtrUnionFrom,
  taggedPtrUnionInit,
  taggedPtrUnionInit2,
  taggedPtrUnionIs,
  taggedPtrUnionPtr,
} from "../model/ptr/tagged-pointer.ts";
import { cStrArrayFrom, createSslContext } from "../model/uws-sys/socket-context.ts";
import { socketGroupConnectWithExt } from "../model/uws-sys/socket-group.ts";
import type { UsSocketT } from "../model/uws-sys/us-socket.ts";
import { AliasableBox, RefPtr, aliasableBoxFrom, parentRefGet, taggedPtrUnionGet } from "../ptr/index.ts";
import { CreateBunSocketErrorT, type UsBunVerifyErrorT } from "../uws-sys/index.ts";
import {
  CLOSE_CODE_Failure,
  CLOSE_CODE_FastShutdown,
  CLOSE_CODE_Normal,
  type InternalSocket,
  internalSocketGet,
  newSocketHandlerClose,
  newSocketHandlerDnsError,
  newSocketHandlerExt,
  newSocketHandlerFlush,
  newSocketHandlerFrom,
  newSocketHandlerFromConnecting,
  newSocketHandlerGetError,
  newSocketHandlerGetNativeHandle,
  newSocketHandlerIsClosed,
  newSocketHandlerIsEstablished,
  newSocketHandlerIsShutdown,
  newSocketHandlerQueuedInput,
  newSocketHandlerSetTimeout,
} from "../uws-sys/socket.ts";
import { BunSocketContextOptions } from "../uws-sys/socket-context.ts";
import { type ConnectTarget, ConnectTargetKind } from "../uws-sys/socket-group.ts";
import { SocketKind } from "../uws-sys/socket-kind.ts";
import { QueuedInput } from "../uws-sys/us-socket-t.ts";

const INIT_WITH_OPTS_TABLE: Inline<Lasting<InitError[]>, 7> = [0, 1, 2, 3, 0, 4, 0];

class ToValueOfActiveSocketSlot extends Ptr<unknown> {
  constructor(private readonly it: ActiveSocketSlot) {
    super();
  }

  get(): unknown {
    return this.it.value;
  }

  set(x: unknown): void {
    this.it.value = x;
  }
}

const MAX_KEEPALIVE_HOSTNAME: usize = 128;

/**
 * The const-generic `SSL` is load-bearing for monomorphization (gates hot
 * inner-loop branches); do not demote to a runtime bool.
 */
export class HTTPContext<SSL_ extends Exact<boolean>> implements Value {
  constructor(
    /**
     * Heap-allocated custom-SSL contexts only. The cache entry in
     * custom_ssl_context_map holds 1; each in-flight HTTPClient that set
     * `client.custom_ssl_ctx = this` holds 1. Eviction drops the cache
     * ref but the context survives until the last client releases it,
     * so deinit() never runs while a request is mid-flight. The last deref
     * does not run it in place either, see `destroy_between_ticks`. The global
     * http_context/https_context start at 1 and are never deref'd.
     */
    public refCount: u32,
    public pendingSockets: Pinned<HiveArray<PooledSocket<SSL_>, 64>> | null,
    public pendingUnixSockets: Pinned<HiveArray<PooledSocket<SSL_>, 128>> | null,
    /** Incremented per park; the lowest value in a full pool is evicted. */
    public parkSeq: u64,
    /**
     * Built from this context's SSLConfig (or the default `request_cert=1`
     * opts). Only meaningful when `SSL`.
     */
    public secure: Secrets | null,
    /**
     * HTTP/2 sessions with at least one active stream or an unanswered
     * liveness PING, available for concurrent attachment if `hasHeadroom()`.
     * Each entry holds a ref.
     */
    readonly activeH2Sessions: Inline<Pinned<Vec<Pinned<RefPtr<ClientSession>>>>>,
    /**
     * HTTPClients whose fresh TLS connect is in flight and whose request
     * is h2-capable. Subsequent h2-capable requests to the same origin
     * coalesce onto the first one's session once ALPN resolves rather
     * than each opening its own socket.
     */
    readonly pendingH2Connects: Inline<Pinned<Vec<Gc<Ref<PendingConnect>>>>>,
    readonly ssl: SSL_,
  ) {}

  static rcRef(this_: Pinned<HTTPContext<true>> | null): void {
    this_!.refCount = (this_!.refCount + 1) >>> 0;
  }

  registerH2(this: Pinned<HTTPContext<SSL_>>, session: Pinned<RefPtr<ClientSession>>): void {
    "use inline";
    session.value.setRegistryIndex(this.activeH2Sessions.length);
    this.activeH2Sessions.push(session);
  }

  /** Takes a request off the in-flight TLS connect it was coalesced onto. */
  takePendingH2Waiter(this: Pinned<HTTPContext<SSL_>>, asyncHttpId: u64): Pinned<InFlightRequest> {
    const all = this.pendingH2Connects.all();
    let found: Pinned<InFlightRequest> | null = null;
    for (const item of all) {
      const f = (pc: Gc<Ref<PendingConnect>>): Pinned<InFlightRequest> | null => {
        const inFlightRequests = pc.value.waiters.all();
        const i = positionFrom(0, inFlightRequests.length, i => inFlightRequests[i].http.value.client.asyncHttpId === asyncHttpId);
        if (i === null) return null;
        return pc.value.waiters.remove(i);
      };
      const inFlightRequest = f(item);
      if (inFlightRequest !== null) {
        found = inFlightRequest;
        break;
      }
    }
    return found!;
  }

  /**
   * Take `session` out of `activeH2Sessions`, returning the registry's
   * ref. Takes the context as a raw pointer because it is reached on
   * re-entrant call paths (`connect` → `adopt` → `maybeRelease` /
   * `failAll` → `failStreams`) where an ancestor stack frame already
   * holds `&mut HTTPContext<SSL>`. Upgrading the session's `ctx` backref to
   * a second `&mut Self` there would alias; this entry point instead
   * projects `activeH2Sessions` through a raw place expression so no
   * intermediate `&mut Self` is formed.
   */
  static unregisterH2Raw(ctx: Pinned<HTTPContext<true>> | null, session: ClientSession | null): Pinned<RefPtr<ClientSession>> | null {
    const s = httpContextH2SessionRef(session);
    const idx = parentRefGet(s).getRegistryIndex();
    if (idx === 0xffffffff) return null;
    parentRefGet(s).setRegistryIndex(0xffffffff);
    const list = ctx!.activeH2Sessions;
    const removed = list.swapRemove(idx);
    if (idx < list.length) {
      const swappedIn = list.room[idx];
      swappedIn.value.setRegistryIndex(idx);
    }
    return removed;
  }

  initWithConfig(this: Pinned<HTTPContext<SSL_>>, config: Pinned<SSLConfig>): void {
    this.initWithOpts(config.asUsocketsForClientVerification());
  }

  initWithOpts(this: Pinned<HTTPContext<SSL_>>, opts: Pinned<BunSocketContextOptions>): void {
    let err = CreateBunSocketErrorT.none;
    const ref = new Ref<CreateBunSocketErrorT>(err);
    const ctx = createSslContext(opts, ref);
    err = ref.value;
    if (ctx === null) throw new ThrownInitError(INIT_WITH_OPTS_TABLE[err]);
    this.secure = ctx;
  }

  initWithThreadOpts(this: Pinned<HTTPContext<SSL_>>, initOpts: Pinned<InitOpts>): void {
    const opts = pinned(
      new BunSocketContextOptions(
        /* keyFileName */ null,
        /* certFileName */ null,
        !zStrIsEmpty(initOpts.absCaFileName) ? initOpts.absCaFileName : null,
        /* sslCiphers */ null,
        /* allowPartialTrustChain */ 0,
        /* key */ [],
        /* cert */ [],
        cStrArrayFrom(initOpts.ca.length !== 0 ? initOpts.ca : null),
        /* sslMinVersion */ 0,
        /* sslMaxVersion */ 0,
        /* clientRenegotiationLimit */ 3,
        /* clientRenegotiationWindow */ 600,
        /* crl */ [],
        /* sigalgs */ null,
        /* ecdhCurve */ null,
      ),
    );
    this.initWithOpts(opts);
  }

  /**
   * Attempt to keep the socket alive by reusing it for another request.
   * If no space is available, close the socket.
   *
   * If `didHaveHandshakingErrorWhileRejectUnauthorizedIsFalse`
   * is set, then we can only reuse the socket for HTTP Keep Alive if
   * `rejectUnauthorized` is set to `false`.
   *
   * If `tunnel` is non-null, the socket carries an established CONNECT
   * tunnel.
   */
  releaseSocket(
    this: Pinned<HTTPContext<SSL_>>,
    socket: InternalSocket,
    didHaveHandshakingErrorWhileRejectUnauthorizedIsFalse: boolean,
    verification: PeerVerification,
    hostname: Bytes,
    port: u16,
    sslConfig: Pinned<SSLConfig> | null,
    tunnel: Pinned<ProxyTunnel> | null,
    targetHostname: Bytes,
    targetPort: u16,
    proxyAuthHash: u64,
    h2Session: Pinned<RefPtr<ClientSession>> | null,
    unixPath: Bytes,
    pool: PoolOptions,
    endpoints: Pinned<Endpoints> | null,
  ): void {
    // log("releaseSocket(0x{f})", .{bun.fmt.hexIntUpper(@intFromPtr(socket.socket))});
    let transport: Transport;
    let hostname2: Bytes;
    let port2: u16;
    if (unixPath.length === 0) {
      transport = Transport.Tcp;
      hostname2 = hostname;
      port2 = port;
    } else {
      transport = Transport.Unix;
      hostname2 = unixPath;
      port2 = 0;
    }
    if (
      hostname2.length <= MAX_KEEPALIVE_HOSTNAME &&
      !(newSocketHandlerIsClosed(socket) || newSocketHandlerIsShutdown(socket) || newSocketHandlerGetError(socket) !== 0) &&
      newSocketHandlerIsEstablished(socket)
    ) {
      const owner: Pinned<HTTPContext<SSL_>> | null = this;
      this.parkSeq = wrapU64(this.parkSeq + 1n);
      const hadTunnel = tunnel !== null;
      const hostnameBuf = zeros(128);
      hostnameBuf.set(hostname2);
      // @truncate
      const bytes = kept(hostnameBuf);
      const x = hostname2.length & 255;
      const parkSeq = this.parkSeq;
      const configHash = sslConfigHash(sslConfig);
      const bytes2: Bytes = (hadTunnel || transport === Transport.Unix) && targetHostname.length !== 0 ? kept(targetHostname) : NOTHING;
      const id = pool.id;
      const ceil = divCeil(pool.idleTimeoutMsOrDefault(), 1000);
      let x2: u64;
      if (pool.idleTimeoutMs === 0) {
        x2 = 0xffffffffffffffffn;
      } else {
        const ms = pool.idleTimeoutMs;
        x2 = saturatingAddU64(nowCoarse().ns(), u64(ms) * 0xf4240n);
      }
      const pooled = new PooledSocket<SSL_>(
        /* httpSocket */ socket,
        /* hostnameBuf */ bytes.slice(),
        /* hostnameLen */ x,
        port2,
        transport,
        parkSeq,
        didHaveHandshakingErrorWhileRejectUnauthorizedIsFalse,
        verification,
        configHash,
        owner,
        tunnel,
        /* targetHostname */ bytes2,
        targetPort,
        proxyAuthHash,
        h2Session,
        /* poolId */ id,
        /* idleTimeoutSeconds */ ceil,
        /* reuseDeadlineNs */ x2,
        endpoints,
      );
      if (transport === Transport.Tcp) {
        const ref = new Ref<Pinned<HiveArray<PooledSocket<SSL_>, 64>> | null>(this.pendingSockets);
        const result = lazyPoolGetOrInit(ref, 64);
        this.pendingSockets = ref.value;
        if (httpContextPark(result, pooled, pool)) return;
      } else {
        const ref = new Ref<Pinned<HiveArray<PooledSocket<SSL_>, 128>> | null>(this.pendingUnixSockets);
        const result = lazyPoolGetOrInit(ref, 128);
        this.pendingUnixSockets = ref.value;
        if (httpContextPark(result, pooled, pool)) return;
      }
    }
    httpContextCloseSocket<SSL_>(socket);
  }

  existingSocket(
    this: Pinned<HTTPContext<SSL_>>,
    requiredForSocket: PeerVerification,
    requiredForTarget: PeerVerification,
    hostname: Bytes,
    port: u16,
    sslConfig: Pinned<SSLConfig> | null,
    wantTunnel: boolean,
    targetHostname: Bytes,
    targetPort: u16,
    proxyAuthHash: u64,
    wantH: AlpnOffer,
    transport: Transport,
    poolId: u64,
  ): Pinned<ExistingSocket<SSL_>> | null {
    if (hostname.length > MAX_KEEPALIVE_HOSTNAME) return null;
    const key = pinned(
      new PoolKey(
        requiredForSocket,
        requiredForTarget,
        hostname,
        port,
        sslConfigHash(sslConfig),
        wantTunnel,
        targetHostname,
        targetPort,
        proxyAuthHash,
        wantH,
        transport,
        poolId,
      ),
    );
    if (transport === Transport.Tcp) {
      const pool = lazyPoolGet(this.pendingSockets);
      if (pool === null) return null;
      return httpContextFindIn(pool, key, this.ssl);
    }
    const pool = lazyPoolGet(this.pendingUnixSockets);
    if (pool === null) return null;
    return httpContextFindIn(pool, key, this.ssl);
  }

  connectSocket(this: Pinned<HTTPContext<SSL_>>, client: Pinned<InFlightRequest>, tag: () => 1023, tag2: () => 1021): void {
    const socketPath = client.http.value.client.unixSocketPath;
    client.http.value.client.flags.reusedSocketVerification = PeerVerification.None;
    if (client.http.value.client.isKeepAlivePossible()) {
      const socketVerification = client.http.value.client.socketVerification();
      const targetVerification = client.http.value.client.targetVerification();
      const tlsProps = client.http.value.client.tlsProps;
      const found = this.existingSocket(
        socketVerification,
        targetVerification,
        socketPath,
        0,
        tlsProps,
        false,
        client.http.value.client.unixTlsHostname(this.ssl),
        0,
        0n,
        AlpnOffer.H1,
        Transport.Unix,
        client.http.value.client.pool.id,
      );
      if (found !== null) {
        const sock = found.socket;
        client.http.value.client.flags.reusedSocketVerification = found.verification;
        client.http.value.client.allowRetry = true;
        const activeSocketSlot = newSocketHandlerExt(sock);
        if (activeSocketSlot === undefined) unreachable();
        httpContextRunOnSocket(
          client,
          sock,
          new ToValueOfActiveSocketSlot(activeSocketSlot!),
          c => c.onReuse(sock, this.ssl),
          this.ssl,
          tag,
          tag2,
        );
        return;
      }
    }
    const target: ConnectTarget = { kind: ConnectTargetKind.Unix, value: socketPath };
    const connected = httpContextOpen(this.secure, target, this.ssl);
    httpContextOnConnecting(client, connected, this.ssl, tag);
  }

  /** Connects to `client.connectedUrl.hostname`. */
  connect(this: Pinned<HTTPContext<SSL_>>, client: Pinned<InFlightRequest>, port: u16, tag: () => 1021, tag2: () => 1023): void {
    const hostname = client.http.value.client.connectedUrl.hostname;
    if (this.ssl) {
      if (client.http.value.client.canOfferH2()) {
        const cfg = SSLConfig.rawPtr(client.http.value.client.tlsProps);
        // Listed sessions are kept alive by the registry's ref. The
        // scan only reads; `adopt` runs after the iteration is over
        // because it may end by unregistering the session it was
        // given (swap-removing it from this Vec) and releasing it.
        // Same guard as the pool path (`existingSocket`).
        const all = this.activeH2Sessions.all();
        let found: Pinned<RefPtr<ClientSession>> | null = null;
        for (const item of all) {
          if (
            item.value.hasHeadroom() &&
            item.value.matches(hostname, port, cfg, client.http.value.client.pool.id) &&
            peerVerificationAdmits(client.http.value.client.socketVerification(), item.value.verification)
          ) {
            found = item;
            break;
          }
        }
        const result = found;
        const reusable = result !== null ? result.clone(OfH2ClientClientSessionClientSession) : null;
        if (reusable !== null) {
          let result: true | ThrownInFlightRequest;
          try {
            ClientSession.adopt(reusable, client);
            result = true;
          } catch (e) {
            if (!(e instanceof ThrownInFlightRequest)) throw e;
            result = e;
          }
          if (!(result instanceof ThrownInFlightRequest)) return;
          const refused = result.error;
          client = refused;
        }
        const cfgNn = cfg !== undefined ? cfg : null;
        for (const pc of this.pendingH2Connects.all()) {
          // Same guard as the active-session loop above, applied to
          // an in-flight connect before its session exists.
          if (
            pc.value.matches(hostname, port, cfgNn, client.http.value.client.pool.id) &&
            peerVerificationAdmits(client.http.value.client.socketVerification(), pc.value.verification)
          ) {
            client.http.value.client.carrier = { kind: CarrierKind.H2Connect, value: client.http.value.client.getSslCtx(true) } as Carrier;
            pc.value.waiters.push(client);
            return;
          }
        }
      }
    }
    client.http.value.client.flags.reusedSocketVerification = PeerVerification.None;
    if (client.http.value.client.isKeepAlivePossible()) {
      const wantTunnel = client.http.value.client.httpProxy !== null && client.http.value.client.url.isHttps();
      // CONNECT TCP target (writeProxyConnect line 346).
      const targetHostname = wantTunnel ? client.http.value.client.url.hostname : NOTHING;
      const targetPort = wantTunnel ? client.http.value.client.url.getPortAuto() : 0;
      const proxyAuthHash = wantTunnel ? client.http.value.client.proxyAuthHash() : 0n;
      for (;;) {
        const socketVerification = client.http.value.client.socketVerification();
        const targetVerification = client.http.value.client.targetVerification();
        const tlsProps = client.http.value.client.tlsProps;
        const found = this.existingSocket(
          socketVerification,
          targetVerification,
          hostname,
          port,
          tlsProps,
          wantTunnel,
          targetHostname,
          targetPort,
          proxyAuthHash,
          this.ssl ? client.http.value.client.alpnOffer() : AlpnOffer.H1,
          Transport.Tcp,
          client.http.value.client.pool.id,
        );
        if (found === null) break;
        const sock = found.socket;
        client.http.value.client.flags.reusedSocketVerification = found.verification;
        client.http.value.client.allowRetry = true;
        const session = found.h2Session;
        found.h2Session = null;
        if (session !== null) {
          this.registerH2(session.clone(OfH2ClientClientSessionClientSession));
          httpContextTagAsH2(sock, session.asPtr(), tag);
          let result: true | ThrownInFlightRequest;
          try {
            ClientSession.adopt(session, client);
            result = true;
          } catch (e) {
            if (!(e instanceof ThrownInFlightRequest)) throw e;
            result = e;
          }
          if (!(result instanceof ThrownInFlightRequest)) return;
          const refused = result.error;
          client = refused;
          client.http.value.client.flags.reusedSocketVerification = PeerVerification.None;
          continue;
        }
        const ref = new Ref<Pinned<Endpoints> | null>(found.endpoints);
        client.http.value.client.traceSocket(sock, ref);
        found.endpoints = ref.value;
        const activeSocketSlot = newSocketHandlerExt(sock);
        if (activeSocketSlot === undefined) unreachable();
        const tunnel = found.tunnel;
        if (tunnel !== null) {
          // Reattach the pooled tunnel BEFORE onOpen so the
          // request/response stage is already .proxy_headers.
          // onOpen only promotes .pending -> .opened, and
          // firstCall only acts on .opened/.pending, so both
          // become no-ops for the CONNECT/handshake phases.
          ProxyTunnel.adopt(tunnel, client.http.value.client);
          httpContextRunOnSocket(
            client,
            sock,
            new ToValueOfActiveSocketSlot(activeSocketSlot!),
            c => {
              const flow = c.onOpen(sock, this.ssl);
              if (flow.kind === ControlFlowKind.Break) return { kind: ControlFlowKind.Break, value: flow.value };
              return c.onWritable(sock, null, this.ssl, true);
            },
            this.ssl,
            tag2,
            tag,
          );
          return;
        }
        httpContextRunOnSocket(
          client,
          sock,
          new ToValueOfActiveSocketSlot(activeSocketSlot!),
          c => c.onReuse(sock, this.ssl),
          this.ssl,
          tag2,
          tag,
        );
        return;
      }
    }
    const target: ConnectTarget = { kind: ConnectTargetKind.Host, first: hostname, second: port, third: null };
    const connected = httpContextOpen(this.secure, target, this.ssl);
    if (this.ssl) {
      if (connected !== null && client.http.value.client.canOfferH2()) {
        const rawPtr = SSLConfig.rawPtr(client.http.value.client.tlsProps);
        const cfg = rawPtr !== undefined ? rawPtr : null;
        const hostname2 = kept(hostname);
        const verification = client.http.value.client.socketVerification();
        const poolId = client.http.value.client.pool.id;
        const pc = PendingConnect.new(
          new PendingConnect(hostname2, port, /* sslConfig */ cfg, verification, poolId, /* waiters */ new Vec<Pinned<InFlightRequest>>()),
        );
        // `client.pending_h2 = pc` stores a *borrowed* backref into the
        // Vec-owned allocation so `resolvePendingH2` can dispatch
        // coalesced waiters once ALPN resolves. Ownership stays with
        // `pendingH2Connects`; the Box address is stable across the
        // Vec push.
        client.http.value.client.pendingH2 = pc;
        this.pendingH2Connects.push(pc);
      }
    }
    httpContextOnConnecting(client, connected, this.ssl, tag2);
  }

  /** Retire every idle socket that belongs to fetch session `poolId`. */
  closeIdleSockets(this: Pinned<HTTPContext<SSL_>>, poolId: u64): void {
    const pool = lazyPoolGet(this.pendingSockets);
    if (pool !== null) closeIn(pool, poolId);
    const pool2 = lazyPoolGet(this.pendingUnixSockets);
    if (pool2 !== null) closeIn(pool2, poolId);
    // Collected first: closing a session takes it off the list.
    const all = this.activeH2Sessions.all();
    const idle = pinned(new Vec<Pinned<RefPtr<ClientSession>>>());
    for (const item of all) {
      if (!item.value.isIdleInPool(poolId)) continue;
      idle.push(item.clone(OfH2ClientClientSessionClientSession));
    }
    for (const session of idle.all()) ClientSession.closeIdle(session);
  }
}

export function newLazyPool<SSL_ extends boolean, N extends number>(): Pinned<HiveArray<PooledSocket<SSL_>, N>> | null {
  return null;
}

function lazyPoolGet<SSL_ extends boolean, N extends number>(
  self: Pinned<HiveArray<PooledSocket<SSL_>, N>> | null,
): Pinned<HiveArray<PooledSocket<SSL_>, N>> | null {
  return self;
}

function lazyPoolGetOrInit<SSL_ extends boolean, N extends Exact<number>>(
  self: Ref<Pinned<HiveArray<PooledSocket<SSL_>, N>> | null>,
  n: N,
): Pinned<HiveArray<PooledSocket<SSL_>, N>> {
  if (self.value === null) self.value = HiveArray.newBoxed(n);
  return self.value;
}

function taggedPtrUnionSession(self: Tagged | null, tag: () => 1021): Pinned<RefPtr<ClientSession>> | null {
  "use inline";
  const x = taggedPtrUnionGet<ClientSession, 1021>(self, tag);
  const session2 = x !== undefined ? x : null;
  if (session2 === null) return null;
  return RefPtr.initRef(session2, OfH2ClientClientSessionClientSession);
}

function taggedPtrUnionPooledMut<SSL_ extends boolean>(self: Tagged | null): PooledSocket<SSL_> | null {
  "use inline";
  const p = taggedPtrUnionGet<PooledSocket<SSL_>, 1022>(self, (): 1022 => PooledSocket.TAG);
  return p !== undefined ? p! : null;
}

export function peerVerificationCmp(self: PeerVerification, other: PeerVerification): int {
  return orderOf(self, other);
}

/**
 * How the peer on a pooled connection was authenticated. Connections are
 * only shared between requests that authenticate the same way (a
 * `rejectUnauthorized: false` request may take any), so a verdict from a JS
 * `checkServerIdentity` callback is never inherited by a request relying on
 * the native check, or vice versa.
 */
export const enum PeerVerification {
  /**
   * Established with `rejectUnauthorized: false`; neither the chain nor
   * the hostname was enforced.
   */
  None,
  /**
   * Chain verified against the CA store; identity approved by a JS
   * `checkServerIdentity` callback at handshake time (like Node's
   * `https.Agent`, the callback is per connection, not per request).
   */
  Callback,
  /** Chain verified and hostname matched by the native check. */
  Native,
}

/**
 * Whether a request that verifies at `self` may take a pooled connection
 * verified at `pooled`.
 */
function peerVerificationAdmits(self: PeerVerification, pooled: PeerVerification): boolean {
  "use inline";
  return self === PeerVerification.None || self === pooled;
}

/** What `PooledSocket.hostnameBuf` names. */
export const enum Transport {
  /** A hostname, paired with `port`. */
  Tcp,
  /** An AF_UNIX socket path. `port` is 0. */
  Unix,
}

export class PooledSocket<SSL_ extends boolean> {
  constructor(
    public httpSocket: InternalSocket,
    readonly hostnameBuf: Inline<Bytes, 128>,
    public hostnameLen: u8,
    public port: u16,
    public transport: Transport,
    public parkSeq: u64,
    /** If you set `rejectUnauthorized` to `false`, the connection fails to verify, */
    public didHaveHandshakingErrorWhileRejectUnauthorizedIsFalse: boolean,
    /**
     * A CA-valid but wrong-hostname cert leaves `didHaveHandshakingError`
     * false, so this is what keeps a strict caller off a connection whose
     * hostname was never checked natively.
     */
    public verification: PeerVerification,
    /** `SSLConfig.contentHash` of the config this socket was created with; 0 = default context. */
    public sslConfigHash: u64,
    /** The context that owns this pooled socket's memory (for returning to correct pool). */
    public owner: Pinned<HTTPContext<SSL_>> | null,
    /**
     * If this socket carries an established CONNECT tunnel (HTTPS through
     * an HTTP proxy), the tunnel is preserved here.
     * None for direct connections.
     */
    public proxyTunnel: Pinned<ProxyTunnel> | null,
    /**
     * Tunnel: the origin hostname (`hostnameBuf` is the proxy). Unix TLS:
     * the hostname the handshake verified (`hostnameBuf` is the path).
     */
    public targetHostname: Bytes,
    public targetPort: u16,
    /**
     * Hash of the effective Proxy-Authorization value so that tunnels
     * established with different credentials are not cross-shared.
     * 0 = no proxy auth.
     */
    public proxyAuthHash: u64,
    /**
     * HTTP/2 connection state (HPACK tables, server SETTINGS) when
     * this socket negotiated "h2". Owned by the pool while parked.
     */
    public h2Session: Pinned<RefPtr<ClientSession>> | null,
    /** `PoolOptions.id` of the fetch session that opened it. */
    public poolId: u64,
    /** Seconds it can be idle before the timer closes it. */
    public idleTimeoutSeconds: u32,
    /** `findIn` closes the socket instead of reusing it once `Timespec.nowCoarse()` passes this many nanoseconds. `u64::MAX` is the default timeout, which only the timer enforces. */
    public reuseDeadlineNs: u64,
    /** If the request that parked it was traced. */
    public endpoints: Pinned<Endpoints> | null,
  ) {}

  become(other: PooledSocket<SSL_>): void {
    this.httpSocket = other.httpSocket;
    this.hostnameBuf.set(other.hostnameBuf);
    this.hostnameLen = other.hostnameLen;
    this.port = other.port;
    this.transport = other.transport;
    this.parkSeq = other.parkSeq;
    this.didHaveHandshakingErrorWhileRejectUnauthorizedIsFalse = other.didHaveHandshakingErrorWhileRejectUnauthorizedIsFalse;
    this.verification = other.verification;
    this.sslConfigHash = other.sslConfigHash;
    this.owner = other.owner;
    this.proxyTunnel = other.proxyTunnel;
    this.targetHostname = other.targetHostname;
    this.targetPort = other.targetPort;
    this.proxyAuthHash = other.proxyAuthHash;
    this.h2Session = other.h2Session;
    this.poolId = other.poolId;
    this.idleTimeoutSeconds = other.idleTimeoutSeconds;
    this.reuseDeadlineNs = other.reuseDeadlineNs;
    this.endpoints = other.endpoints;
  }

  static get TAG(): 1022 {
    return 1022;
  }
}

/**
 * `&mut` access to a pooled / found-slot HTTP/2 session, for the field
 * writes and idle-frame handling that cannot release the session. Anything
 * that can (`adopt`, the socket events) goes through a `RefPtr`
 * instead.
 *
 * INVARIANT: the holder owns one ref on the session, a distinct heap
 * allocation; HTTP-thread-only, so no concurrent `&mut`. Each call re-derives
 * a fresh `&mut`, so callers may interleave raw `asPtr()` reads.
 */
function h2SessionMut(s: Pinned<RefPtr<ClientSession>>): ClientSession {
  return s.asPtr()!;
}

class PoolKey implements Value {
  constructor(
    readonly requiredForSocket: PeerVerification,
    readonly requiredForTarget: PeerVerification,
    public hostname: Bytes,
    readonly port: u16,
    readonly sslConfigHash: u64,
    readonly wantTunnel: boolean,
    readonly targetHostname: Bytes,
    readonly targetPort: u16,
    readonly proxyAuthHash: u64,
    readonly wantH2: AlpnOffer,
    readonly transport: Transport,
    readonly poolId: u64,
  ) {}
}

function sslConfigHash(cfg: Pinned<SSLConfig> | null): u64 {
  return cfg !== null ? cfg.contentHash() : 0n;
}

class ExistingSocket<SSL_ extends boolean> implements Value {
  constructor(
    public socket: InternalSocket,
    /** Present if the socket carries an established CONNECT tunnel. */
    public tunnel: Pinned<ProxyTunnel> | null,
    /** Present if the socket negotiated "h2"; ownership transferred. */
    public h2Session: Pinned<RefPtr<ClientSession>> | null,
    readonly verification: PeerVerification,
    public endpoints: Pinned<Endpoints> | null,
  ) {}
}

function httpContextMarkTaggedSocketAsDead<SSL_ extends boolean>(socket: InternalSocket, tagged: Tagged | null): void {
  if (taggedPtrUnionIs(tagged, (): 1022 => PooledSocket.TAG))
    handlerAddMemoryBackToPool(taggedPtrUnionAsUnchecked<PooledSocket<SSL_>>(tagged));
  httpContextSetSocketExt(socket, deadSocket());
}

export function httpContextMarkSocketAsDead<SSL_ extends boolean>(socket: InternalSocket): void {
  httpContextMarkTaggedSocketAsDead<SSL_>(socket, httpContextGetTaggedFromSocket(socket));
}

export function httpContextTerminateSocket<SSL_ extends boolean>(socket: InternalSocket): void {
  "use inline";
  httpContextMarkSocketAsDead<SSL_>(socket);
  newSocketHandlerClose(socket, CLOSE_CODE_Failure);
}

export function httpContextCloseSocket<SSL_ extends boolean>(socket: InternalSocket): void {
  "use inline";
  httpContextMarkSocketAsDead<SSL_>(socket);
  newSocketHandlerClose(socket, CLOSE_CODE_Normal);
}

function httpContextGetTagged(ptr: unknown): Tagged | null {
  return taggedPtrUnionFrom(ptr);
}

function httpContextGetTaggedFromSocket(socket: InternalSocket): Tagged | null {
  const activeSocketSlot = newSocketHandlerExt(socket);
  if (activeSocketSlot !== undefined) return httpContextGetTagged(activeSocketSlot!.value);
  return deadSocket();
}

function httpContextSetSocketExt(socket: InternalSocket, tagged: Tagged | null): void {
  "use inline";
  const activeSocketSlot = newSocketHandlerExt(socket);
  if (activeSocketSlot !== undefined) {
    const next = taggedPtrUnionPtr(tagged);
    activeSocketSlot!.value = next;
  }
}

function httpContextPutRequest(slot: Aim<unknown>, request: Pinned<InFlightRequest>, tag: () => 1023): void {
  const http = request.intoNonNull();
  aim<unknown>(slot, taggedPtrUnionPtr(taggedPtrUnionInit(http, tag)));
}

/** Leaves the socket marked as dead. `Err` is what `slot` holds instead of a request. */
function httpContextTakeRequest(slot: Aim<unknown>): Pinned<InFlightRequest> {
  const tagged = httpContextGetTagged(aimed(slot));
  const asyncHTTP = taggedPtrUnionGet<AsyncHTTP, 1023>(tagged, asyncHTTPTagUnionMember);
  const http = asyncHTTP !== undefined ? asyncHTTP : null;
  if (http === null) throw new ThrownTaggedPtrUnionActiveSocketTypesFalse(tagged);
  aim<unknown>(slot, taggedPtrUnionPtr(deadSocket()));
  const http2 = AliasableBox.fromNonNull(http);
  return InFlightRequest.new(http2);
}

/** Leaves the socket marked as dead. `Err` is what `slot` holds instead of a request. */
function httpContextTakeRequest_True(slot: Aim<unknown>): Pinned<InFlightRequest> {
  const tagged = httpContextGetTagged(aimed(slot));
  const asyncHTTP = taggedPtrUnionGet<AsyncHTTP, 1023>(tagged, asyncHTTPTagUnionMember_2);
  const http = asyncHTTP !== undefined ? asyncHTTP : null;
  if (http === null) throw new ThrownTaggedPtrUnionActiveSocketTypesTrue(tagged);
  aim<unknown>(slot, taggedPtrUnionPtr(deadSocket()));
  const http2 = AliasableBox.fromNonNull(http);
  return InFlightRequest.new(http2);
}

/** Runs `body` on the request of `socket`. If it has none, returns what it has instead. */
export function httpContextEnterClient_FalseFn(
  socket: InternalSocket,
  body: (a: Pinned<HTTPClient>) => ControlFlow<NextStep, true>,
): Tagged | null | undefined {
  const activeSocketSlot = newSocketHandlerExt(socket);
  if (activeSocketSlot === undefined) return deadSocket();
  const request = caught(
    () => httpContextTakeRequest(new ToValueOfActiveSocketSlot(activeSocketSlot!)),
    ThrownTaggedPtrUnionActiveSocketTypesFalse,
  );
  if (!(request instanceof ThrownTaggedPtrUnionActiveSocketTypesFalse)) {
    httpContextRunOnSocket(
      request,
      socket,
      new ToValueOfActiveSocketSlot(activeSocketSlot!),
      body,
      false,
      asyncHTTPTagUnionMember,
      h2ClientClientSessionClientSessionTagUnionMember,
    );
    return undefined;
  }
  const tagged = request.error;
  return tagged;
}

/** Runs `body` on the request of `socket`. If it has none, returns what it has instead. */
export function httpContextEnterClient(
  socket: InternalSocket,
  body: (a: Pinned<HTTPClient>) => ControlFlow<NextStep, true>,
): Tagged | null | undefined {
  const activeSocketSlot = newSocketHandlerExt(socket);
  if (activeSocketSlot === undefined) return deadSocket();
  const request = caught(
    () => httpContextTakeRequest_True(new ToValueOfActiveSocketSlot(activeSocketSlot!)),
    ThrownTaggedPtrUnionActiveSocketTypesTrue,
  );
  if (!(request instanceof ThrownTaggedPtrUnionActiveSocketTypesTrue)) {
    httpContextRunOnSocket(
      request,
      socket,
      new ToValueOfActiveSocketSlot(activeSocketSlot!),
      body,
      true,
      asyncHTTPTagUnionMember_2,
      h2ClientClientSessionClientSessionTagUnionMember_2,
    );
    return undefined;
  }
  const tagged = request.error;
  return tagged;
}

/** `slot` is that of `socket`. It is marked as dead, and gets `request` unless `body` breaks. */
function httpContextRunOnSocket<SSL_ extends Exact<boolean>>(
  request: Pinned<InFlightRequest>,
  socket: InternalSocket,
  slot: Aim<unknown>,
  body: (a: Pinned<HTTPClient>) => ControlFlow<NextStep, true>,
  ssl: SSL_,
  tag: () => 1023,
  tag2: () => 1021,
): void {
  const controlFlow = body(request.http.value.client);
  if (controlFlow.kind === ControlFlowKind.Continue) {
    request.http.value.client.traceRequestStage();
    httpContextPutRequest(slot, request, tag);
    return;
  }
  const step = controlFlow.value;
  httpContextRunNextStep(request, socket, slot, step, ssl, tag2);
}

function httpContextRunNextStep<SSL_ extends Exact<boolean>>(
  request: Pinned<InFlightRequest>,
  socket: InternalSocket,
  slot: Aim<unknown>,
  step: NextStep,
  ssl: SSL_,
  tag: () => 1021,
): void {
  switch (step) {
    case NextStep.ReleaseSocket:
      request.http.value.client.releaseSocket(socket, false, ssl);
      request.deliver();
      return;
    case NextStep.Finish:
      request.finish();
      return;
    case NextStep.Deliver:
      request.deliver();
      return;
    case NextStep.Connect:
      request.connect();
      return;
    case NextStep.FollowRedirect:
      request.followRedirect();
      return;
    default: {
      const session = taggedPtrUnionSession(httpContextGetTagged(aimed(slot)), tag);
      ClientSession.attachLeader(session!, request);
      return;
    }
  }
}

/**
 * Shared-borrow a live `*const ClientSession` to read/set its
 * `Cell<u32>` registry index. Module-private — callers guarantee the
 * session is live (registry holds a strong ref while indexed).
 * `registryIndex`/`setRegistryIndex` only touch `Cell` fields,
 * so a shared borrow is sound regardless of other raw aliases on this
 * single thread.
 *
 * Returns a `ParentRef` (the registry's strong ref ⇒ the
 * session outlives the handle) so the shared deref goes through the safe
 * `Deref` impl instead of an open-coded raw-ptr reborrow.
 */
function httpContextH2SessionRef(session: ClientSession | null): ClientSession {
  return aliasableBoxFrom<ClientSession>(session!);
}

export function httpContextTagAsH2(socket: InternalSocket, session: ClientSession | null, tag: () => 1021): void {
  "use inline";
  httpContextSetSocketExt(socket, taggedPtrUnionInit(session, tag));
}

/** Park `pooled`, evicting the longest-idle entry when the pool is full. False on failure. */
function httpContextPark<SSL_ extends boolean, N extends number>(
  pool: Pinned<HiveArray<PooledSocket<SSL_>, N>>,
  pooled: PooledSocket<SSL_>,
  options: PoolOptions,
): boolean {
  // Oldest parked socket, of `options.id` only when `sameSession`.
  const oldest = (sameSession: boolean): [PooledSocket<SSL_> | null | undefined, usize] => {
    let pooledSocket: PooledSocket<SSL_> | null | undefined = undefined;
    let count: usize = 0;
    const iter = pinned(pool.used.iterator());
    for (let idx: usize | null = iter.next(); idx !== null; idx = iter.next()) {
      const ptr = pool.at(idx);
      if (sameSession && ptr!.poolId !== options.id) continue;
      count++;
      if (pooledSocket === undefined || ptr!.parkSeq < pooledSocket!.parkSeq) pooledSocket = ptr;
    }
    return [pooledSocket, count];
  };
  if (options.maxIdleSockets > 0) {
    const pooledSocket = oldest(true);
    if (pooledSocket[0] !== undefined) {
      const evict = defined(pooledSocket[0]);
      const count = pooledSocket[1];
      if (count >= options.maxIdleSockets) httpContextCloseSocket<SSL_>(evict!.httpSocket);
    }
  }
  if (pool.used.findFirstUnset() === null) {
    const pooledSocket = oldest(false);
    if (pooledSocket[0] === undefined) return false;
    const oldest2 = defined(pooledSocket[0]);
    // The evicted connection is healthy: retire it with a FIN
    // (`closeSocket`), not the RST `terminate_socket` sends.
    httpContextCloseSocket<SSL_>(oldest2!.httpSocket);
  }
  const slot = pool.claim();
  if (slot === null) return false;
  const socket = pooled.httpSocket;
  httpContextSetSocketExt(
    socket,
    taggedPtrUnionInit(slot.slot, (): 1022 => PooledSocket.TAG),
  );
  newSocketHandlerFlush(socket);
  // The sweep runs every 4 seconds, so this only closes the socket. `reuseDeadlineNs` is the exact bound on reuse.
  newSocketHandlerSetTimeout(socket, pooled.idleTimeoutSeconds);
  slot.write(pooled);
  return true;
}

function httpContextFindIn<SSL_ extends Exact<boolean>, N extends number>(
  pool: Pinned<HiveArray<PooledSocket<SSL_>, N>>,
  key: Pinned<PoolKey>,
  ssl: SSL_,
): Pinned<ExistingSocket<SSL_>> | null {
  const {
    requiredForSocket,
    requiredForTarget,
    hostname,
    port,
    sslConfigHash,
    wantTunnel,
    targetHostname,
    targetPort,
    proxyAuthHash,
    wantH2: wantH,
    transport,
    poolId,
  } = key;
  const iter = pinned(pool.used.iterator());
  for (let pendingSocketIndex: usize | null = iter.next(); pendingSocketIndex !== null; pendingSocketIndex = iter.next()) {
    const socketPtr = pool.at(pendingSocketIndex);
    const socket = socketPtr!;
    if (socket.port !== port) continue;
    if (socket.poolId !== poolId) continue;
    if (socket.sslConfigHash !== sslConfigHash) continue;
    if (socket.didHaveHandshakingErrorWhileRejectUnauthorizedIsFalse && peerVerificationCmp(requiredForTarget, PeerVerification.None) > 0)
      continue;
    // ALPN on the pooled socket has already decided which protocol
    // it speaks; only match callers compatible with that choice.
    if (socket.h2Session !== null) {
      if (wantH === AlpnOffer.H1) continue;
    } else if (wantH === AlpnOffer.H2Only) {
      continue;
    }
    // Tunnel presence must match: a direct-connection socket cannot
    // serve a tunneled request and vice versa.
    if (wantTunnel !== (socket.proxyTunnel !== null)) continue;
    if (socket.proxyAuthHash !== proxyAuthHash) continue;
    if (wantTunnel) {
      if (socket.targetPort !== targetPort) continue;
      if (!isSame(socket.targetHostname, targetHostname)) continue;
      // proxy_tunnel.is_some() guaranteed by want_tunnel match above.
      if (!peerVerificationAdmits(requiredForTarget, socket.proxyTunnel!.verification)) continue;
    } else if (transport === Transport.Unix && !isSame(socket.targetHostname, targetHostname)) {
      continue;
    }
    if (ssl && !peerVerificationAdmits(requiredForSocket, socket.verification)) continue;
    if (isSame(socket.hostnameBuf.subarray(0, socket.hostnameLen), hostname)) {
      const httpSocket = socket.httpSocket;
      if (newSocketHandlerIsClosed(httpSocket)) {
        httpContextMarkSocketAsDead<SSL_>(httpSocket);
        continue;
      }
      if (newSocketHandlerIsShutdown(httpSocket) || newSocketHandlerGetError(httpSocket) !== 0) {
        httpContextTerminateSocket<SSL_>(httpSocket);
        continue;
      }
      // The origin is about to close it, and a non-idempotent request that loses that race isn't retried.
      if (socket.reuseDeadlineNs !== 0xffffffffffffffffn && nowCoarse().ns() >= socket.reuseDeadlineNs) {
        httpContextCloseSocket<SSL_>(httpSocket);
        continue;
      }
      // `HTTPThread::drainEvents` hands a socket out before the loop
      // polls it, so input the origin already wrote is unread in the
      // kernel and invisible to the checks above; reuse answers this
      // request with it. Same verdicts the idle handlers reach after
      // a poll: `Handler.onData` terminates, `Handler.onEnd`
      // closes. HTTP/2 idle frames are healthy, so `onIdleData`
      // keeps deciding for those.
      if (socket.h2Session === null) {
        switch (newSocketHandlerQueuedInput(httpSocket)) {
          case QueuedInput.None:
            break;
          case QueuedInput.Eof:
            httpContextCloseSocket<SSL_>(httpSocket);
            continue;
          default:
            httpContextTerminateSocket<SSL_>(httpSocket);
            continue;
        }
      }
      const tunnel = socket.proxyTunnel;
      socket.proxyTunnel = null;
      const h2Session = socket.h2Session;
      socket.h2Session = null;
      const { verification, endpoints } = socket;
      socket.endpoints = null;
      const httpSocket2 = socket.httpSocket;
      pool.put(socketPtr);
      const httpSocket3: Gc<Ref<InternalSocket>> = new Ref<InternalSocket>(httpSocket2);
      httpContextSetSocketExt(httpSocket3.value, deadSocket());
      return new ExistingSocket<SSL_>(httpSocket3.value, tunnel, h2Session, verification, endpoints);
    }
  }
  return null;
}

function httpContextOpen<SSL_ extends Exact<boolean>>(secure: Secrets | null, target: ConnectTarget, ssl: SSL_): InternalSocket | null {
  const ext = new ActiveSocketSlot(taggedPtrUnionPtr(deadSocket()));
  return orNull(
    () => socketGroupConnectWithExt(ssl ? SocketKind.HttpClientTls : SocketKind.HttpClient, secure, target, 0, ext, ssl),
    ThrownActiveSocketSlot,
  );
}

function httpContextOnConnecting<SSL_ extends Exact<boolean>>(
  client: Pinned<InFlightRequest>,
  connected: InternalSocket | null,
  ssl: SSL_,
  tag: () => 1023,
): void {
  client.http.value.client.trace(given => ({ kind: EventKind.Connecting }));
  if (connected === null) {
    client.http.value.client.recordSocketOpenErrno();
    client.fail({ kind: ErrorKind.FailedToOpenSocket });
    return;
  }
  client.http.value.client.allowRetry = false;
  // An abort can come before `onOpen`: test/js/bun/io/fetch/fetch-abort-slow-connect.test.ts
  client.http.value.client.setSocket(connected, ssl);
  const activeSocketSlot = newSocketHandlerExt(connected);
  if (activeSocketSlot === undefined) unreachable();
  httpContextPutRequest(new ToValueOfActiveSocketSlot(activeSocketSlot!), client, tag);
}

function closeIn<SSL_ extends boolean, N extends number>(pool: Pinned<HiveArray<PooledSocket<SSL_>, N>>, poolId: u64): void {
  const iter = pinned(pool.used.iterator());
  for (let idx: usize | null = iter.next(); idx !== null; idx = iter.next()) {
    const pooled = pool.at(idx)!;
    // The close callback finds the slot through the socket's
    // ext and returns it to the pool.
    if (pooled.poolId === poolId) httpContextCloseSocket<SSL_>(pooled.httpSocket);
  }
}

/** The `ActiveSocket` tagged-pointer word. */
export class ActiveSocketSlot {
  constructor(public value: unknown) {}
}

export class Handler<SSL_ extends boolean> implements Value {
  static get HAS_ON_END(): true {
    return true;
  }

  static get HAS_ON_HANDSHAKE(): true {
    return true;
  }

  static get HAS_ON_TIMEOUT(): true {
    return true;
  }

  static onOpen(s: Pinned<UsSocketT>): void {
    handlerOnOpen(newSocketHandlerFrom(s));
  }

  static onOpen_2(s: Pinned<UsSocketT>): void {
    handlerOnOpen_True(newSocketHandlerFrom(s));
  }

  static onData(s: Pinned<UsSocketT>, data: Bytes): void {
    handlerOnData(newSocketHandlerFrom(s), data);
  }

  static onData_2(s: Pinned<UsSocketT>, data: Bytes): void {
    handlerOnData_True(newSocketHandlerFrom(s), data);
  }

  static onWritable(s: Pinned<UsSocketT>): void {
    handlerOnWritable(newSocketHandlerFrom(s));
  }

  static onWritable_2(s: Pinned<UsSocketT>): void {
    handlerOnWritable_True(newSocketHandlerFrom(s));
  }

  static onClose(s: Pinned<UsSocketT>, code: i32): void {
    handlerOnClose(newSocketHandlerFrom(s), code);
  }

  static onClose_2(s: Pinned<UsSocketT>, code: i32): void {
    handlerOnClose_True(newSocketHandlerFrom(s), code);
  }

  static onTimeout(s: Pinned<UsSocketT>): void {
    handlerOnTimeout(newSocketHandlerFrom(s));
  }

  static onTimeout_2(s: Pinned<UsSocketT>): void {
    handlerOnTimeout_True(newSocketHandlerFrom(s));
  }

  static onEnd(s: Pinned<UsSocketT>): void {
    handlerOnEnd(newSocketHandlerFrom(s));
  }

  static onEnd_2(s: Pinned<UsSocketT>): void {
    handlerOnEnd_True(newSocketHandlerFrom(s));
  }

  static onConnectingError(cs: Pinned<UsSocketT>, code: i32): void {
    handlerOnConnectError(newSocketHandlerFromConnecting(cs), code);
  }

  static onConnectingError_2(cs: Pinned<UsSocketT>, code: i32): void {
    handlerOnConnectError_True(newSocketHandlerFromConnecting(cs), code);
  }

  static onHandshake(s: Pinned<UsSocketT>, ok: boolean, err: UsBunVerifyErrorT): void {
    "use inline";
    handlerOnHandshake(newSocketHandlerFrom(s), bitOf(ok), err);
  }

  static onHandshake_2(s: Pinned<UsSocketT>, ok: boolean, err: UsBunVerifyErrorT): void {
    "use inline";
    handlerOnHandshake_True(newSocketHandlerFrom(s), bitOf(ok), err);
  }
}

/**
 * `us_dispatch_server_identity`: BoringSSL verifies only in the first handshake, when the socket has a request.
 *
 * SAFETY: the events of `socket` go to this handler.
 */
export function handlerServerIdentity(socket: InternalSocket, ssl: SSL): ServerIdentity {
  "use inline";
  let verdict = ServerIdentity.Rejected;
  httpContextEnterClient(socket, client => {
    verdict = client.serverIdentity(ssl);
    return { kind: ControlFlowKind.Continue, value: true };
  });
  return verdict;
}

function handlerOnOpen(socket: InternalSocket): void {
  "use inline";
  if (httpContextEnterClient_FalseFn(socket, c => c.onConnect(socket, false)) === undefined) return;
  httpContextTerminateSocket<false>(socket);
}

function handlerOnOpen_True(socket: InternalSocket): void {
  "use inline";
  if (httpContextEnterClient(socket, c => c.onConnect(socket, true)) === undefined) return;
  httpContextTerminateSocket<true>(socket);
}

function handlerOnHandshake(socket: InternalSocket, success: i32, sslError: UsBunVerifyErrorT): void {
  const handshakeSuccess = success === 1;
  const handshakeError = HTTPCertError.fromVerifyError(sslError);
  const active = httpContextEnterClient_FalseFn(socket, client => {
    // A reused connection is past its handshake: uSockets reports a fatal error on an
    // established session as a failed one, then closes the socket, and `onClose` resends.
    if (!handshakeSuccess && client.retriesOnClose()) return { kind: ControlFlowKind.Continue, value: true };
    // handshake completed but we may have ssl errors
    client.flags.didHaveHandshakingError = handshakeError.errorNo !== 0;
    if (handshakeSuccess) {
      // only reject the connection if reject_unauthorized == true
      if (client.flags.rejectUnauthorized && client.flags.didHaveHandshakingError)
        return client.closeAndFail<false>(getCertErrorFromNo(handshakeError.errorNo), socket);
      // A renegotiation that finished: the request is already on its way.
      const requestStage = client.state.requestStage;
      if (!(requestStage === HTTPStage.Pending || requestStage === HTTPStage.Opened)) {
        return { kind: ControlFlowKind.Continue, value: true };
      }
      if (client.wantsServerIdentityCheck()) {
        const ssl = (newSocketHandlerGetNativeHandle(socket)! as SSL | null)!;
        const flow = client.checkServerIdentity<false>(socket, ssl, true);
        if (flow.kind === ControlFlowKind.Break) return { kind: ControlFlowKind.Break, value: flow.value };
        if (client.flags.rejectUnauthorized) {
          // Peer chain + hostname verified: let the session sink
          // flush its pending TLS 1.2 ticket (parked before this
          // dispatch) and cache later TLS 1.3 tickets directly.
          const raw = internalSocketGet(socket);
        }
      }
      return client.firstCall(socket, false);
    }
    // if we are here is because server rejected us, and the error_no is the cause of this
    // if we set reject_unauthorized == false this means the server requires custom CA aka NODE_EXTRA_CA_CERTS
    return client.closeAndFail<false>(handshakeFailure(handshakeError.errorNo), socket);
  });
  if (active === undefined) return;
  // uSockets reports a fatal alert on an established session as a failed handshake. A
  // success is a finished renegotiation, which RFC 9113 §9.2.1 makes a connection error.
  const session = taggedPtrUnionSession(active, h2ClientClientSessionClientSessionTagUnionMember);
  if (session !== null) {
    httpContextMarkSocketAsDead<false>(socket);
    ClientSession.onClose(session, handshakeSuccess ? { kind: ErrorKind.HTTP2ProtocolError } : handshakeFailure(handshakeError.errorNo));
  }
  if (newSocketHandlerIsClosed(socket)) {
    httpContextMarkSocketAsDead<false>(socket);
    return;
  }
  if (handshakeSuccess) {
    const pooled = taggedPtrUnionPooledMut<false>(active);
    if (pooled !== null) {
      // Allow pooled sockets to be reused if the handshake was successful.
      newSocketHandlerSetTimeout(socket, pooled.idleTimeoutSeconds);
      return;
    }
  }
  httpContextTerminateSocket<false>(socket);
}

function handlerOnHandshake_True(socket: InternalSocket, success: i32, sslError: UsBunVerifyErrorT): void {
  const handshakeSuccess = success === 1;
  const handshakeError = HTTPCertError.fromVerifyError(sslError);
  const active = httpContextEnterClient(socket, client => {
    // A reused connection is past its handshake: uSockets reports a fatal error on an
    // established session as a failed one, then closes the socket, and `onClose` resends.
    if (!handshakeSuccess && client.retriesOnClose()) return { kind: ControlFlowKind.Continue, value: true };
    // handshake completed but we may have ssl errors
    client.flags.didHaveHandshakingError = handshakeError.errorNo !== 0;
    if (handshakeSuccess) {
      // only reject the connection if reject_unauthorized == true
      if (client.flags.rejectUnauthorized && client.flags.didHaveHandshakingError)
        return client.closeAndFail<true>(getCertErrorFromNo(handshakeError.errorNo), socket);
      // A renegotiation that finished: the request is already on its way.
      const requestStage = client.state.requestStage;
      if (!(requestStage === HTTPStage.Pending || requestStage === HTTPStage.Opened)) {
        return { kind: ControlFlowKind.Continue, value: true };
      }
      if (client.wantsServerIdentityCheck()) {
        const ssl = (newSocketHandlerGetNativeHandle(socket)! as SSL | null)!;
        const flow = client.checkServerIdentity<true>(socket, ssl, true);
        if (flow.kind === ControlFlowKind.Break) return { kind: ControlFlowKind.Break, value: flow.value };
        if (client.flags.rejectUnauthorized) {
          // Peer chain + hostname verified: let the session sink
          // flush its pending TLS 1.2 ticket (parked before this
          // dispatch) and cache later TLS 1.3 tickets directly.
          const raw = internalSocketGet(socket);
        }
      }
      return client.firstCall(socket, true);
    }
    // if we are here is because server rejected us, and the error_no is the cause of this
    // if we set reject_unauthorized == false this means the server requires custom CA aka NODE_EXTRA_CA_CERTS
    return client.closeAndFail<true>(handshakeFailure(handshakeError.errorNo), socket);
  });
  if (active === undefined) return;
  // uSockets reports a fatal alert on an established session as a failed handshake. A
  // success is a finished renegotiation, which RFC 9113 §9.2.1 makes a connection error.
  const session = taggedPtrUnionSession(active, h2ClientClientSessionClientSessionTagUnionMember_2);
  if (session !== null) {
    httpContextMarkSocketAsDead<true>(socket);
    ClientSession.onClose(session, handshakeSuccess ? { kind: ErrorKind.HTTP2ProtocolError } : handshakeFailure(handshakeError.errorNo));
  }
  if (newSocketHandlerIsClosed(socket)) {
    httpContextMarkSocketAsDead<true>(socket);
    return;
  }
  if (handshakeSuccess) {
    const pooled = taggedPtrUnionPooledMut<true>(active);
    if (pooled !== null) {
      // Allow pooled sockets to be reused if the handshake was successful.
      newSocketHandlerSetTimeout(socket, pooled.idleTimeoutSeconds);
      return;
    }
  }
  httpContextTerminateSocket<true>(socket);
}

function handlerOnClose(socket: InternalSocket, code: i32): void {
  // Past the `CloseCode`s, it is the error that the socket reported.
  const end = code > CLOSE_CODE_FastShutdown ? TransportEnd.Failed : TransportEnd.Clean;
  const tagged = httpContextEnterClient_FalseFn(socket, c => c.onClose(end));
  if (tagged === undefined) return;
  httpContextMarkSocketAsDead<false>(socket);
  const session = taggedPtrUnionSession(tagged, h2ClientClientSessionClientSessionTagUnionMember);
  if (session !== null) ClientSession.onClose(session, { kind: ErrorKind.ConnectionClosed });
}

function handlerOnClose_True(socket: InternalSocket, code: i32): void {
  // Past the `CloseCode`s, it is the error that the socket reported.
  const end = code > CLOSE_CODE_FastShutdown ? TransportEnd.Failed : TransportEnd.Clean;
  const tagged = httpContextEnterClient(socket, c => c.onClose(end));
  if (tagged === undefined) return;
  httpContextMarkSocketAsDead<true>(socket);
  const session = taggedPtrUnionSession(tagged, h2ClientClientSessionClientSessionTagUnionMember_2);
  if (session !== null) ClientSession.onClose(session, { kind: ErrorKind.ConnectionClosed });
}

function handlerAddMemoryBackToPool<SSL_ extends boolean>(pooledPtr: PooledSocket<SSL_> | null): void {
  const owner = pooledPtr!.owner;
  const transport = pooledPtr!.transport;
  const ok =
    transport === Transport.Tcp
      ? lazyPoolGet(owner!.pendingSockets)?.put(pooledPtr) === true
      : lazyPoolGet<SSL_, 128>(owner!.pendingUnixSockets)?.put(pooledPtr) === true;
}

function handlerOnData(socket: InternalSocket, buf: Bytes): void {
  const tagged = httpContextEnterClient_FalseFn(socket, client => client.onData(buf, socket, false));
  if (tagged === undefined) return;
  const session = taggedPtrUnionSession(tagged, h2ClientClientSessionClientSessionTagUnionMember);
  if (session !== null) {
    ClientSession.onData(session, buf);
    return;
  }
  const pooled = taggedPtrUnionPooledMut<false>(tagged);
  if (pooled !== null) {
    // If this pooled socket carries a CONNECT tunnel, any
    // idle data is inner-TLS traffic (close_notify, alert,
    // pipelined bytes) that we can't process without the
    // SSLWrapper. We'd hand back a tunnel whose inner state
    // diverged from ours. Evict it.
    if (pooled.proxyTunnel !== null) {
      httpContextTerminateSocket<false>(socket);
      return;
    }
    const h2Session = pooled.h2Session;
    const session2 = h2Session !== null ? h2SessionMut(h2Session) : null;
    if (session2 !== null) {
      session2.onIdleData(buf);
      if (!session2.canPool()) httpContextTerminateSocket<false>(socket);
      return;
    }
    // trailing zero is fine to ignore
    if (isSame(buf, END_OF_CHUNKED_HTTP1_1_ENCODING_RESPONSE_BODY)) return;
    httpContextTerminateSocket<false>(socket);
    return;
  }
  httpContextTerminateSocket<false>(socket);
}

function handlerOnData_True(socket: InternalSocket, buf: Bytes): void {
  const tagged = httpContextEnterClient(socket, client => client.onData(buf, socket, true));
  if (tagged === undefined) return;
  const session = taggedPtrUnionSession(tagged, h2ClientClientSessionClientSessionTagUnionMember_2);
  if (session !== null) {
    ClientSession.onData(session, buf);
    return;
  }
  const pooled = taggedPtrUnionPooledMut<true>(tagged);
  if (pooled !== null) {
    // If this pooled socket carries a CONNECT tunnel, any
    // idle data is inner-TLS traffic (close_notify, alert,
    // pipelined bytes) that we can't process without the
    // SSLWrapper. We'd hand back a tunnel whose inner state
    // diverged from ours. Evict it.
    if (pooled.proxyTunnel !== null) {
      httpContextTerminateSocket<true>(socket);
      return;
    }
    const h2Session = pooled.h2Session;
    const session2 = h2Session !== null ? h2SessionMut(h2Session) : null;
    if (session2 !== null) {
      session2.onIdleData(buf);
      if (!session2.canPool()) httpContextTerminateSocket<true>(socket);
      return;
    }
    // trailing zero is fine to ignore
    if (isSame(buf, END_OF_CHUNKED_HTTP1_1_ENCODING_RESPONSE_BODY)) return;
    httpContextTerminateSocket<true>(socket);
    return;
  }
  httpContextTerminateSocket<true>(socket);
}

function handlerOnWritable(socket: InternalSocket): void {
  const tagged = httpContextEnterClient_FalseFn(socket, client => client.onWritable(socket, null, false, false));
  if (tagged === undefined) return;
  const session = taggedPtrUnionSession(tagged, h2ClientClientSessionClientSessionTagUnionMember);
  if (session !== null) {
    ClientSession.onWritable(session);
    return;
  }
  if (taggedPtrUnionIs(tagged, pooledSocketFalseTagUnionMember)) return;
  // it's a keep-alive socket
  // don't know what this is, let's close it
  httpContextTerminateSocket<false>(socket);
}

function handlerOnWritable_True(socket: InternalSocket): void {
  const tagged = httpContextEnterClient(socket, client => client.onWritable(socket, null, true, false));
  if (tagged === undefined) return;
  const session = taggedPtrUnionSession(tagged, h2ClientClientSessionClientSessionTagUnionMember_2);
  if (session !== null) {
    ClientSession.onWritable(session);
    return;
  }
  if (taggedPtrUnionIs(tagged, pooledSocketTrueTagUnionMember)) return;
  // it's a keep-alive socket
  // don't know what this is, let's close it
  httpContextTerminateSocket<true>(socket);
}

function handlerOnTimeout(socket: InternalSocket): void {
  const tagged = httpContextEnterClient_FalseFn(socket, client => client.onTimeout<false>(socket));
  if (tagged === undefined) return;
  const session = taggedPtrUnionSession(tagged, h2ClientClientSessionClientSessionTagUnionMember);
  if (session !== null) {
    if (session.value.outlivesTimeout()) return;
    httpContextMarkSocketAsDead<false>(socket);
    ClientSession.onTimeout(session);
  }
  // An idle keep-alive socket is healthy, so close it with a FIN, not a reset.
  if (taggedPtrUnionIs(tagged, pooledSocketFalseTagUnionMember)) {
    httpContextCloseSocket<false>(socket);
    return;
  }
  httpContextTerminateSocket<false>(socket);
}

function handlerOnTimeout_True(socket: InternalSocket): void {
  const tagged = httpContextEnterClient(socket, client => client.onTimeout<true>(socket));
  if (tagged === undefined) return;
  const session = taggedPtrUnionSession(tagged, h2ClientClientSessionClientSessionTagUnionMember_2);
  if (session !== null) {
    if (session.value.outlivesTimeout()) return;
    httpContextMarkSocketAsDead<true>(socket);
    ClientSession.onTimeout(session);
  }
  // An idle keep-alive socket is healthy, so close it with a FIN, not a reset.
  if (taggedPtrUnionIs(tagged, pooledSocketTrueTagUnionMember)) {
    httpContextCloseSocket<true>(socket);
    return;
  }
  httpContextTerminateSocket<true>(socket);
}

function handlerOnConnectError(socket: InternalSocket, errno: i32): void {
  "use inline";
  // Read before the socket is marked dead: uSockets keeps the
  // connecting socket alive for the whole dispatch.
  const dnsError = newSocketHandlerDnsError(socket);
  // us_connecting_socket_close is always called internally by uSockets
  httpContextEnterClient_FalseFn(socket, c => c.onConnectError(dnsError, errno));
}

function handlerOnConnectError_True(socket: InternalSocket, errno: i32): void {
  "use inline";
  // Read before the socket is marked dead: uSockets keeps the
  // connecting socket alive for the whole dispatch.
  const dnsError = newSocketHandlerDnsError(socket);
  // us_connecting_socket_close is always called internally by uSockets
  httpContextEnterClient(socket, c => c.onConnectError(dnsError, errno));
}

function handlerOnEnd(socket: InternalSocket): void {
  // Four possible states:
  // 1. HTTP Keep-Alive socket: it must be removed from the pool
  // 2. HTTP Client socket: it might need to be retried
  // 3. HTTP/2 session: fail every stream on it
  // 4. Dead socket: it is already marked as dead
  //
  // An idle (pooled keep-alive) socket's FIN is answered with a graceful
  // close so well-behaved servers don't observe ECONNRESET for
  // connections we were simply done with, and so is a FIN that
  // terminates an EOF-delimited response (the request was fully sent;
  // this FIN *is* the end of the response). A FIN that cuts the request
  // short while its body is still being sent is answered with a reset
  // instead: a graceful close would queue our FIN behind the
  // not-yet-delivered body bytes (a server that rejects an upload early
  // stops reading them), so the peer would never observe the connection
  // closing and it would leak.
  const tagged = httpContextEnterClient_FalseFn(socket, client => {
    if (client.hasUnsentRequestBody()) newSocketHandlerClose(socket, CLOSE_CODE_Failure);
    else newSocketHandlerClose(socket, CLOSE_CODE_Normal);
    return client.onClose(TransportEnd.Clean);
  });
  if (tagged === undefined) return;
  httpContextMarkTaggedSocketAsDead<false>(socket, tagged);
  const session = taggedPtrUnionSession(tagged, h2ClientClientSessionClientSessionTagUnionMember);
  if (session !== null) {
    // An HTTP/2 session's streams may still be uploading; the same
    // undeliverable-bytes reasoning applies, and this matches the
    // pre-existing behaviour for this branch.
    newSocketHandlerClose(socket, CLOSE_CODE_Failure);
    ClientSession.onClose(session, { kind: ErrorKind.ConnectionClosed });
    return;
  }
  newSocketHandlerClose(socket, CLOSE_CODE_Normal);
}

function handlerOnEnd_True(socket: InternalSocket): void {
  // Four possible states:
  // 1. HTTP Keep-Alive socket: it must be removed from the pool
  // 2. HTTP Client socket: it might need to be retried
  // 3. HTTP/2 session: fail every stream on it
  // 4. Dead socket: it is already marked as dead
  //
  // An idle (pooled keep-alive) socket's FIN is answered with a graceful
  // close so well-behaved servers don't observe ECONNRESET for
  // connections we were simply done with, and so is a FIN that
  // terminates an EOF-delimited response (the request was fully sent;
  // this FIN *is* the end of the response). A FIN that cuts the request
  // short while its body is still being sent is answered with a reset
  // instead: a graceful close would queue our FIN behind the
  // not-yet-delivered body bytes (a server that rejects an upload early
  // stops reading them), so the peer would never observe the connection
  // closing and it would leak.
  const tagged = httpContextEnterClient(socket, client => {
    if (client.hasUnsentRequestBody()) newSocketHandlerClose(socket, CLOSE_CODE_Failure);
    else newSocketHandlerClose(socket, CLOSE_CODE_Normal);
    return client.onClose(TransportEnd.Clean);
  });
  if (tagged === undefined) return;
  httpContextMarkTaggedSocketAsDead<true>(socket, tagged);
  const session = taggedPtrUnionSession(tagged, h2ClientClientSessionClientSessionTagUnionMember_2);
  if (session !== null) {
    // An HTTP/2 session's streams may still be uploading; the same
    // undeliverable-bytes reasoning applies, and this matches the
    // pre-existing behaviour for this branch.
    newSocketHandlerClose(socket, CLOSE_CODE_Failure);
    ClientSession.onClose(session, { kind: ErrorKind.ConnectionClosed });
    return;
  }
  newSocketHandlerClose(socket, CLOSE_CODE_Normal);
}

function deadSocket(): Tagged | null {
  return taggedPtrUnionInit2(null);
}

export class ThrownActiveSocketSlot {
  constructor(readonly error: ActiveSocketSlot) {}
}

class ThrownTaggedPtrUnionActiveSocketTypesFalse {
  constructor(readonly error: Tagged | null) {}
}

class ThrownTaggedPtrUnionActiveSocketTypesTrue {
  constructor(readonly error: Tagged | null) {}
}

export class OfHttpContextHandlerTrue {
  static onOpen2(s: Pinned<UsSocketT>): void {
    "use inline";
    return Handler.onOpen_2(s);
  }

  static onData2(s: Pinned<UsSocketT>, data: Bytes): void {
    "use inline";
    return Handler.onData_2(s, data);
  }

  static onWritable2(s: Pinned<UsSocketT>): void {
    "use inline";
    return Handler.onWritable_2(s);
  }

  static get HAS_ON_END(): true {
    "use inline";
    return Handler.HAS_ON_END;
  }

  static onEnd2(s: Pinned<UsSocketT>): void {
    "use inline";
    return Handler.onEnd_2(s);
  }

  static onClose2(s: Pinned<UsSocketT>, code: i32): void {
    "use inline";
    return Handler.onClose_2(s, code);
  }

  static get HAS_ON_TIMEOUT(): true {
    "use inline";
    return Handler.HAS_ON_TIMEOUT;
  }

  static onTimeout2(s: Pinned<UsSocketT>): void {
    "use inline";
    return Handler.onTimeout_2(s);
  }

  static onConnectingError2(cs: Pinned<UsSocketT>, code: i32): void {
    "use inline";
    return Handler.onConnectingError_2(cs, code);
  }

  static HAS_ON_HANDSHAKE(): true {
    "use inline";
    return Handler.HAS_ON_HANDSHAKE;
  }

  static onHandshake2(s: Pinned<UsSocketT>, ok: boolean, err: UsBunVerifyErrorT): void {
    "use inline";
    return Handler.onHandshake_2(s, ok, err);
  }
}

export class OfHttpContextHandlerFalse {
  static onOpen2(s: Pinned<UsSocketT>): void {
    "use inline";
    return Handler.onOpen(s);
  }

  static onData2(s: Pinned<UsSocketT>, data: Bytes): void {
    "use inline";
    return Handler.onData(s, data);
  }

  static onWritable2(s: Pinned<UsSocketT>): void {
    "use inline";
    return Handler.onWritable(s);
  }

  static onEnd2(s: Pinned<UsSocketT>): void {
    "use inline";
    return Handler.onEnd(s);
  }

  static onClose2(s: Pinned<UsSocketT>, code: i32): void {
    "use inline";
    return Handler.onClose(s, code);
  }

  static onTimeout2(s: Pinned<UsSocketT>): void {
    "use inline";
    return Handler.onTimeout(s);
  }

  static onConnectingError2(cs: Pinned<UsSocketT>, code: i32): void {
    "use inline";
    return Handler.onConnectingError(cs, code);
  }

  static HAS_ON_HANDSHAKE(): true {
    "use inline";
    return Handler.HAS_ON_HANDSHAKE;
  }

  static onHandshake2(s: Pinned<UsSocketT>, ok: boolean, err: UsBunVerifyErrorT): void {
    "use inline";
    return Handler.onHandshake(s, ok, err);
  }
}

function pooledSocketFalseTagUnionMember(): 1022 {
  return PooledSocket.TAG;
}

function pooledSocketTrueTagUnionMember(): 1022 {
  return PooledSocket.TAG;
}
