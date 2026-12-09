"use on demand";
import { Buf, bytesOf32, zeros } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, isSame, kept } from "../../../rust/bytes.ts";
import { Ref, USIZE_MAX, caught, failureOf, orderOf, unreachable } from "../../../rust/core.ts";
import { reversed } from "../../../rust/formatting.ts";
import { saturatingAddU32, saturatingMulU64, saturatingSubU64, usizeOfInt } from "../../../rust/integers.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { nanoseconds } from "../../../rust/system.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { Relaxed, u64 } from "dough";
import { rawSliceIsEmpty, rawSliceLen } from "../../bun-core/global.ts";
import { ArrayHashMap, AutoContext, autoContextEql_U32, autoContextHash_U32 } from "../../collections/array-hash-map.ts";
import { vecDrainFront } from "../../collections/vec-ext.ts";
import { Decoder } from "../../hpack/decoder.ts";
import { Encoder } from "../../hpack/encoder.ts";
import { Headers } from "../../http-types/etag.ts";
import { DEFAULT_WINDOW_SIZE, RecvWindow, type SendWindow, newSendWindow, recvWindowTakeUpdate } from "../../http-types/h2/flow-control.ts";
import { ERROR_CODE_CANCEL, type ErrorCode, FrameHeader, FrameType, MAX_STREAM_ID } from "../../http-types/h2/frame.ts";
import { HeaderBlockAssembler } from "../../http-types/h2/header-block.ts";
import { DEFAULT_MAX_FRAME_SIZE } from "../../http-types/h2/settings.ts";
import { State } from "../../http-types/h2/stream.ts";
import { ErrorKind, type HttpErrorError, ThrownHttpErrorError } from "../error.ts";
import { LOCAL_INITIAL_WINDOW_SIZE as HTTP_H2_CLIENT_LOCAL_INITIAL_WINDOW_SIZE, live_sessions, live_streams } from "../h2-client.ts";
import { errorCodeFor, parseFrames } from "./dispatch.ts";
import { drainSendBodies, drainSendBody, writePreface, writeRequest } from "./encode.ts";
import { Stream } from "./stream.ts";
import { HTTPContext, type PeerVerification, httpContextCloseSocket, httpContextMarkSocketAsDead } from "../httpcontext.ts";
import { HTTPRequestBodyKind } from "../httprequest-body.ts";
import { WriteMessageType } from "../httpthread.ts";
import {
  type Carrier,
  CarrierKind,
  type HTTPClient,
  HTTPVerboseLevel,
  type InFlightRequest,
  MAX_H2_RETRIES,
  type PoolOptions,
  Protocol,
  RequestBuffer,
  StreamProgress,
  ThrownInFlightRequest,
  idleTimeoutSeconds,
  printRequest,
} from "../index.ts";
import { HTTPStage } from "../internal-state.ts";
import type { Endpoints } from "../request-trace.ts";
import { Field } from "../signals.ts";
import type { SSLConfig } from "../ssl-config.ts";
import { Response } from "../../http1/response.ts";
import { StreamBuffer } from "../../io/pipe-writer.ts";
import type { Duration } from "../../model/core/time.ts";
import { sendPartialResult } from "../../model/http.ts";
import type { Instant } from "../../model/std/time.ts";
import {
  RefPtr,
  aliasableBoxAsPtr_H2ClientStreamStream,
  aliasableBoxFrom_H2ClientClientSessionClientSession2,
  newAliasableBox,
  parentRefFrom,
  parentRefGet,
} from "../../ptr/index.ts";
import {
  CLOSE_CODE_Failure,
  type InternalSocket,
  newSocketHandlerClose,
  newSocketHandlerIsClosedOrHasError,
  newSocketHandlerSetTimeout,
  newSocketHandlerWrite,
} from "../../uws-sys/socket.ts";

const LOCAL_INITIAL_WINDOW_SIZE: u32 = HTTP_H2_CLIENT_LOCAL_INITIAL_WINDOW_SIZE;

/** An abort sends a liveness PING only if its request waited this long with no bytes read. */
const LIVENESS_GRACE: Duration = saturatingMulU64(1n, 0x3b9aca00n);

/**
 * Cap on the idle timer while a liveness PING is unanswered, unless
 * `BUN_CONFIG_HTTP_IDLE_TIMEOUT` is shorter. Go's default `PingTimeout`.
 */
const PING_ACK_TIMEOUT_SECONDS: u32 = 15;

export class ClientSession {
  constructor(
    /** One ref moves between `activeH2Sessions`, while the socket ext points here, and the keep-alive pool. */
    public refCount: u32,
    readonly encoder: Inline<Pinned<Encoder>>,
    readonly decoder: Inline<Pinned<Decoder>>,
    /** HTTP/2 only ever runs over TLS in this client (ALPN "h2"). */
    public socket: InternalSocket,
    readonly ctx: Pinned<HTTPContext<true>> | null,
    /** Pool key. Owned copy so the session can outlive the originating client. */
    readonly hostname: Bytes,
    readonly port: u16,
    readonly sslConfig: Pinned<SSLConfig> | null,
    readonly didHaveHandshakingError: boolean,
    /**
     * How the TLS peer was authenticated; carried into the keepalive pool and
     * checked by the coalescing path so a caller only multiplexes onto a
     * session verified the way it would verify a fresh one.
     */
    readonly verification: PeerVerification,
    /** The fetch session whose requests may multiplex onto this connection. */
    readonly pool: PoolOptions,
    /** Once it has carried a traced request. */
    public endpoints: Pinned<Endpoints> | null,
    /**
     * Queued bytes for the socket; whole frames are written here and
     * `flush()` drains as much as the socket accepts.
     */
    readonly writeBuffer: Inline<Pinned<StreamBuffer>>,
    /**
     * Inbound bytes until a full 9-byte header + declared payload is
     * available, so frame handlers always see complete frames.
     */
    readonly readBuffer: Inline<Pinned<Buf>>,
    readonly streams: Inline<Pinned<ArrayHashMap<u32, Pinned<Stream>>>>,
    public nextStreamId: u32,
    /** The inbound HEADERS + CONTINUATION sequence in progress. */
    readonly headerBlock: Inline<Pinned<HeaderBlockAssembler>>,
    /**
     * Cold-start coalesced requests parked until the server's first SETTINGS
     * frame arrives so the real MAX_CONCURRENT_STREAMS cap can be honoured.
     */
    readonly pendingAttach: Inline<Pinned<Vec<Pinned<InFlightRequest>>>>,
    public prefaceSent: boolean,
    public settingsReceived: boolean,
    public goawayReceived: boolean,
    /**
     * True while onData's deliver loop is running. retryFromH2/doRedirect
     * re-dispatch may try to adopt back onto this same session; blocking
     * that during delivery prevents `streams` mutation under iteration and
     * the failAll → onClose → double-free path.
     */
    public delivering: boolean,
    /**
     * Set by `dispatchFrame` when the inbound batch carried a frame that
     * advanced an active stream (HEADERS/DATA/WINDOW_UPDATE on a tracked id).
     * `onData` only re-arms the idle timer when this is true so a server
     * can't keep a stalled upload alive forever with bare PINGs.
     */
    public streamProgressed: boolean,
    /** When the socket last delivered bytes. */
    public lastRead: Instant,
    /**
     * A liveness PING is unanswered: the session takes no new stream and is
     * not pooled, and `rearmTimeout` bounds the wait for the ACK.
     */
    public awaitingPingAck: boolean,
    /** The idle timer is armed for that wait, not for a request's own shorter timeout. */
    public pingCapArmed: boolean,
    /**
     * A liveness PING went out since the last HEADERS or DATA. gRPC servers
     * close a connection that sends several PINGs with neither in between:
     * https://github.com/golang/go/issues/70575
     */
    public livenessPingSpent: boolean,
    public fatalError: HttpErrorError | null,
    /** Reused by `writeRequest`: a request's fields, and their HPACK encoding. */
    readonly encodeScratch: Inline<Pinned<Buf>>,
    public remoteMaxFrameSize: u32,
    public remoteMaxConcurrentStreams: u32,
    public remoteInitialWindowSize: u32,
    /**
     * Connection-level send window. Starts at the spec default regardless of
     * SETTINGS; only WINDOW_UPDATE on stream 0 grows it.
     */
    public connSendWindow: SendWindow,
    public connRecvWindow: RecvWindow,
    /**
     * Index in the context's active-session list while reachable for
     * concurrent attachment; maxInt when not listed.
     */
    public registryIndex: u32,
  ) {}

  static get TAG(): 1021 {
    return 1021;
  }

  static get TAG2(): 1021 {
    return 1021;
  }

  static rcRef(this_: ClientSession | null): void {
    this_!.refCount = (this_!.refCount + 1) >>> 0;
  }

  /** INVARIANT: a registry or pool entry holds a ref on `session`. HTTP-thread-only. */
  static refTo(session: ClientSession): Pinned<RefPtr<ClientSession>> {
    return RefPtr.initRef(session, OfH2ClientClientSessionClientSession);
  }

  /** Run a `&mut self` body under a ref, so that no release inside the body is the last one. */
  static enter(self: Pinned<RefPtr<ClientSession>>, body: (a: ClientSession) => void): void {
    body(self.asPtr()!);
  }

  /** Socket onData entry point; see `handleData`. */
  static onData(self: Pinned<RefPtr<ClientSession>>, incoming: Bytes): void {
    "use inline";
    ClientSession.enter(self, s => {
      s.handleData(incoming);
    });
  }

  /** Socket onWritable entry point; see `handleWritable`. */
  static onWritable(self: Pinned<RefPtr<ClientSession>>): void {
    "use inline";
    ClientSession.enter(self, s => {
      s.handleWritable();
    });
  }

  /**
   * Socket onClose entry point. The socket is already gone, so
   * every stream fails and the registry's ref is released.
   */
  static onClose(self: Pinned<RefPtr<ClientSession>>, err: HttpErrorError): void {
    "use inline";
    ClientSession.enter(self, s => {
      s.failStreams(err);
    });
  }

  /** The JS thread can pause a body after the timer was armed. `resumeReceive` arms it again. */
  outlivesTimeout(): boolean {
    "use inline";
    return !this.awaitingPingAck && !this.streams.isEmpty() && !this.waitsForOrigin();
  }

  /**
   * Socket onTimeout entry point; see `onClose`. When the wait for
   * the ACK of a liveness PING ran out, the connection is lost.
   */
  static onTimeout(self: Pinned<RefPtr<ClientSession>>): void {
    "use inline";
    const err: HttpErrorError = self.value.pingCapArmed ? { kind: ErrorKind.ConnectionClosed } : { kind: ErrorKind.Timeout };
    ClientSession.onClose(self, err);
  }

  /**
   * Multiplex `client` onto an established (registered or pool-resumed)
   * session; see `adoptClient`.
   */
  static adopt(self: Pinned<RefPtr<ClientSession>>, client: Pinned<InFlightRequest>): void {
    "use inline";
    ClientSession.enter(self, s => {
      s.adoptClient(client);
    });
  }

  /**
   * Open the first stream on a session `create` just returned, for the
   * client whose connect negotiated h2. Unlike `adopt` this does not
   * wait for the server's SETTINGS: the leader's stream carries the preface.
   */
  static attachLeader(self: Pinned<RefPtr<ClientSession>>, client: Pinned<InFlightRequest>): void {
    "use inline";
    ClientSession.enter(self, s => {
      s.attach(client);
    });
  }

  /** The session of a stream that a request's `Carrier.H2` names. */
  static ofStream(stream: Pinned<Stream>): Pinned<RefPtr<ClientSession>> {
    "use inline";
    return ClientSession.refTo(parentRefGet(streamRef(stream)).session);
  }

  /** The request on `stream` was aborted. */
  static abortStream(stream: Pinned<Stream>): void {
    ClientSession.enter(ClientSession.ofStream(stream), s => {
      const openedAt = parentRefGet(streamRef(stream)).openedAt;
      s.detachWithFailure(stream, { kind: ErrorKind.Aborted });
      const lastRead = s.lastRead;
      s.afterAbort(orderOf(openedAt, lastRead) < 0 ? lastRead : openedAt);
    });
  }

  /** A request in `pendingAttach` was aborted. */
  static abortParked(session: ClientSession, asyncHttpId: u64): void {
    ClientSession.enter(ClientSession.refTo(session), s => {
      const all = s.pendingAttach.all();
      const i = positionFrom(0, all.length, i => all[i].http.value.client.asyncHttpId === asyncHttpId);
      s.pendingAttach.remove(i!).fail({ kind: ErrorKind.Aborted });
      s.afterAbort(s.lastRead);
    });
  }

  /** HTTP-thread wake-up from `scheduleRequestWrite`; see `onRequestBody`. */
  static streamRequestBody(stream: Pinned<Stream>, message: WriteMessageType): void {
    ClientSession.enter(ClientSession.ofStream(stream), s => {
      s.onRequestBody(stream, message);
    });
  }

  /** See `HTTPClient.sendHeldBody`. */
  static resumeReceive(stream: Pinned<Stream>): void {
    ClientSession.enter(ClientSession.ofStream(stream), s => {
      const client = stream.client;
      if (client === null) return;
      const progress = caught(() => client.http.value.client.sendHeldBody(), ThrownHttpErrorError);
      if (progress instanceof ThrownHttpErrorError) {
        const err = progress.error;
        s.detachWithFailure(stream, err);
        s.rearmTimeout();
        s.maybeRelease();
        return;
      }
      const waitsForOrigin = !client.http.value.client.holdsOffReceiving();
      s.replenishWindow();
      if (waitsForOrigin) s.rearmTimeout();
      const result = caught(() => s.flush(), ThrownHttpErrorError);
      if (result instanceof ThrownHttpErrorError) {
        const err = result.error;
        s.failAll(err);
        return;
      }
    });
  }

  getRegistryIndex(): u32 {
    return this.registryIndex;
  }

  setRegistryIndex(i: u32): void {
    this.registryIndex = i;
  }

  /**
   * Send RST_STREAM for `stream` and mark it closed. Equivalent to
   * `Stream.rst` but routed through `self` directly so the stream's
   * `session` backref is not dereferenced while `&mut self` is already
   * live on the stack — re-entering via the raw backref would form a
   * second aliased `&mut ClientSession` (Stacked-Borrows UB).
   */
  rstStream(stream: Pinned<Stream>, code: ErrorCode): void {
    if (stream.rstDone || stream.state === State.Closed) return;
    stream.rstDone = true;
    stream.state = State.Closed;
    const value = reversed(bytesOf32(code));
    this.writeFrame(FrameType.RstStream, 0, stream.id, value);
  }

  /** For a socket whose ALPN just selected h2: `registerH2`, `tag_as_h2` and `attachLeader` follow. */
  static create(ctx: Pinned<HTTPContext<true>> | null, socket: InternalSocket, client: Pinned<HTTPClient>): Pinned<RefPtr<ClientSession>> {
    const this_ = RefPtr.new<ClientSession, typeof RefPtr, ClientSession>(
      new ClientSession(
        /* refCount */ 1,
        Encoder.new().moved(),
        Decoder.new().moved(),
        socket,
        ctx,
        kept(client.connectedUrl.hostname),
        client.connectedUrl.getPortAuto(),
        /* sslConfig */ client.tlsProps,
        client.flags.didHaveHandshakingError,
        client.socketVerification(),
        client.pool,
        client.tracedEndpoints(),
        /* writeBuffer */ StreamBuffer.default().moved(),
        new Buf(),
        ArrayHashMap.default2<u32, Pinned<Stream>, AutoContext, typeof AutoContext>(AutoContext),
        /* nextStreamId */ 1,
        HeaderBlockAssembler.default().moved(),
        /* pendingAttach */ new Vec<Pinned<InFlightRequest>>(),
        /* prefaceSent */ false,
        /* settingsReceived */ false,
        /* goawayReceived */ false,
        /* delivering */ false,
        /* streamProgressed */ false,
        /* lastRead */ nanoseconds(true),
        /* awaitingPingAck */ false,
        /* pingCapArmed */ false,
        /* livenessPingSpent */ false,
        /* fatalError */ null,
        /* encodeScratch */ new Buf(),
        /* remoteMaxFrameSize */ DEFAULT_MAX_FRAME_SIZE,
        /* remoteMaxConcurrentStreams */ 100,
        /* remoteInitialWindowSize */ DEFAULT_WINDOW_SIZE,
        /* connSendWindow */ newSendWindow(DEFAULT_WINDOW_SIZE),
        RecvWindow.new(LOCAL_INITIAL_WINDOW_SIZE),
        /* registryIndex */ 0xffffffff,
      ),
      RefPtr,
      aliasableBoxFrom_H2ClientClientSessionClientSession2,
      RefPtr.from2_2,
    );
    const old = Relaxed.add(live_sessions, 0, 1);
    return this_;
  }

  hasHeadroom(): boolean {
    "use inline";
    return (
      !this.goawayReceived &&
      !this.awaitingPingAck &&
      this.fatalError === null &&
      this.streams.count() < this.remoteMaxConcurrentStreams &&
      this.nextStreamId < MAX_STREAM_ID
    );
  }

  matches(hostname: Bytes, port: u16, sslConfig: Pinned<SSLConfig> | null | undefined, poolId: u64): boolean {
    const sslConfig2 = this.sslConfig;
    const mine: Pinned<SSLConfig> | null | undefined = sslConfig2 !== null ? sslConfig2.get() : undefined;
    return (
      this.port === port &&
      this.pool.id === poolId &&
      (mine === undefined || sslConfig === undefined ? mine === undefined && sslConfig === undefined : mine === sslConfig) &&
      isSame(this.hostname, hostname)
    );
  }

  /** Gives `client` back if the session has no room for it. `connect()` then places it elsewhere. */
  adoptClient(client: Pinned<InFlightRequest>): void {
    // Park instead of attaching when (a) we're inside onData's deliver
    // loop — attach() mustn't mutate `streams` under iteration — or (b)
    // the server's first SETTINGS hasn't arrived yet, so the real
    // MAX_CONCURRENT_STREAMS isn't known and a non-replayable body
    // shouldn't risk a REFUSED_STREAM. The leader bypasses adopt() and
    // attaches directly so the preface still goes out.
    if (this.delivering || !this.settingsReceived) {
      this.park(client);
      return;
    }
    // Belt-and-suspenders: callers gate on hasHeadroom(), but a session
    // pulled from the keep-alive pool (HTTPContext.existingSocket) may have
    // remote_max_concurrent_streams == 0 if a mid-connection SETTINGS
    // dropped it.
    if (!this.hasHeadroom()) {
      this.maybeRelease();
      throw new ThrownInFlightRequest(client);
    }
    this.attach(client);
    if (this.streams.count() === 0) {
      // The request couldn't be encoded. `connect()` is on the stack and borrows the pool, so close instead of parking.
      this.goawayReceived = true;
      this.maybeRelease();
    }
  }

  /**
   * Park a request that was coalesced onto this session's connect until the
   * server's SETTINGS arrive; see `park`.
   */
  static enqueue(self: Pinned<RefPtr<ClientSession>>, client: Pinned<InFlightRequest>): void {
    "use inline";
    ClientSession.enter(self, s => {
      s.park(client);
    });
  }

  /** Park a coalesced request until the server's SETTINGS arrive. */
  park(client: Pinned<InFlightRequest>): void {
    "use inline";
    client.http.value.client.carrier = { kind: CarrierKind.H2Parked, value: this } as Carrier;
    this.pendingAttach.push(client);
    this.rearmTimeout();
  }

  drainPending(): void {
    if (!this.settingsReceived || this.pendingAttach.length === 0) return;
    const waiters = pinned(this.pendingAttach.taken());
    for (const client of waiters.all()) {
      const err = this.fatalError;
      if (err !== null) client.fail(err);
      else if (client.http.value.client.signals.get(Field.Aborted)) client.fail({ kind: ErrorKind.Aborted });
      else if (this.hasHeadroom()) this.attach(client);
      else client.connect();
    }
  }

  /**
   * True when the connection can be parked in the keep-alive pool: no
   * active streams, no GOAWAY/error, and no leftover bytes that would
   * confuse the next request.
   */
  canPool(): boolean {
    return (
      this.streams.count() === 0 &&
      !this.goawayReceived &&
      this.fatalError === null &&
      !this.headerBlock.isOpen() &&
      this.readBuffer.length === 0 &&
      this.writeBuffer.isEmpty() &&
      this.remoteMaxConcurrentStreams > 0 &&
      this.nextStreamId < MAX_STREAM_ID
    );
  }

  /** No request is left: the connection only waits for the ACK of its liveness PING. */
  isIdleInPool(poolId: u64): boolean {
    "use inline";
    return this.pool.id === poolId && this.streams.count() === 0 && this.pendingAttach.length === 0;
  }

  /** Close such a connection, which the ACK would otherwise park. */
  static closeIdle(self: Pinned<RefPtr<ClientSession>>): void {
    "use inline";
    ClientSession.enter(self, s => {
      s.goawayReceived = true;
      s.maybeRelease();
    });
  }

  queue(bytes: Bytes): void {
    "use inline";
    this.writeBuffer.write(bytes);
  }

  writeFrame(frameType: FrameType, flags: u8, streamId: u32, payload: Bytes): void {
    this.queue(FrameHeader.new(frameType, flags, streamId, payload.length).toBytes());
    this.queue(payload);
  }

  /**
   * Allocate a stream for `client`, serialise its request as HEADERS +
   * DATA, and flush.
   */
  attach(client: Pinned<InFlightRequest>): void {
    const owned = newAliasableBox(Stream.new(this.nextStreamId, this, newSendWindow(this.remoteInitialWindowSize)));
    const stream = aliasableBoxAsPtr_H2ClientStreamStream(owned);
    const old = Relaxed.add(live_streams, 0, 1);
    this.nextStreamId = saturatingAddU32(this.nextStreamId, 2);
    const streamRef = stream!;
    this.streams.putU32(streamRef.id, owned, autoContextHash_U32, autoContextEql_U32);
    client.http.value.client.carrier = { kind: CarrierKind.H2, value: streamRef } as Carrier;
    client.http.value.client.flags.protocol = Protocol.Http2;
    client.http.value.client.allowRetry = false;
    if (!this.prefaceSent) writePreface(this);
    // DATA-frame encoding may yield mid-body — compress into the Vec so the
    // cursor stays valid across event-loop ticks.
    const result = failureOf(() => client.http.value.client.compressBodyForSend(false), ThrownHttpErrorError);
    if (result instanceof ThrownHttpErrorError) {
      const e = result.error;
      this.removeStream(stream);
      client.fail(e);
      return;
    }
    const buffer = RequestBuffer.default();
    const request = client.http.value.client.buildRequest(buffer);
    const result2 = failureOf(() => writeRequest(this, client.http.value.client, streamRef, request), ThrownHttpErrorError);
    if (result2 instanceof ThrownHttpErrorError) {
      const err = result2.error;
      // No RST: the server never saw this stream id, and RST_STREAM on an idle stream is a connection error (RFC 9113 §5.1).
      this.removeStream(stream);
      client.fail(err);
      caught(() => this.flush(), ThrownHttpErrorError);
      return;
    }
    if (client.http.value.client.verbose !== HTTPVerboseLevel.None)
      printRequest(
        Protocol.Http2,
        request,
        client.http.value.client.url.href,
        !client.http.value.client.flags.rejectUnauthorized,
        client.http.value.client.state.requestBody,
        (client.http.value.client.verbose as HTTPVerboseLevel) === HTTPVerboseLevel.Curl,
      );
    client.http.value.client.state.requestStage = streamRef.localClosed() ? HTTPStage.Done : HTTPStage.Body;
    client.http.value.client.state.responseStage = HTTPStage.Headers;
    const ref = new Ref<Pinned<Endpoints> | null>(this.endpoints);
    client.http.value.client.traceSocket(this.socket, ref);
    this.endpoints = ref.value;
    client.http.value.client.traceRequestStage();
    streamRef.client = client;
    this.rearmTimeout();
    const result3 = failureOf(() => this.pumpSendBodies(), ThrownHttpErrorError);
    if (result3 instanceof ThrownHttpErrorError) {
      const err = result3.error;
      this.failAll(err);
      return;
    }
    const client2 = stream!.client;
    if (client2 !== null && client2.http.value.client.flags.isStreamingRequestBody) sendPartialResult(client2.http.value.client);
  }

  /** Unlink `stream` from the session map and free it. */
  removeStream(stream: Pinned<Stream> | null): void {
    "use inline";
    const s = stream!;
    const id = s.id;
    this.streams.swapRemoveU32(id);
  }

  /**
   * Remove `stream` from the session, RST it, and fail its client. The
   * session and socket stay up for siblings.
   */
  detachWithFailure(stream: Pinned<Stream> | null, err: HttpErrorError): void {
    const s = stream!;
    this.rstStream(s, ERROR_CODE_CANCEL);
    caught(() => this.flush(), ThrownHttpErrorError);
    const client = s.client;
    s.client = null;
    this.removeStream(stream);
    if (client !== null) client.fail(err);
  }

  /**
   * Re-arm the shared socket's idle timer based on the aggregate of every
   * attached client. With multiplexed streams the per-request
   * `disableTimeout` flag can't drive the socket directly (last writer
   * would win and a `{timeout:false}` long-poll could be killed by a
   * sibling re-arming, or strip the safety net from one that wants it),
   * so the session disarms only when *every* attached client opted out.
   */
  rearmTimeout(): void {
    // The socket is shared by every stream on the session, so arm the
    // longest effective idle timeout among them (0 = every client's
    // effective deadline is "none", or no clients are attached).
    let want: u32 = 0;
    let anyUnbounded: boolean = false;
    const fold = (eff: u32): void => {
      anyUnbounded ||= eff === 0;
      want = Math.max(want, eff);
    };
    for (const s of this.streams.getValues<Pinned<Stream>, Vec<Pinned<Stream>>, Pinned<Stream>>()) {
      const c = s.client;
      if (c !== null) fold(c.http.value.client.effectiveIdleTimeoutSeconds());
    }
    for (const c of this.pendingAttach.all()) fold(c.http.value.client.effectiveIdleTimeoutSeconds());
    // A client whose effective deadline is 0 ("no timeout": explicit
    // `{timeout:false}`, or no override under global=0) contributes 0 to
    // the max, so a sibling's short explicit override would arm the
    // shared socket and kill both. Restore the pre-per-request-override
    // lower bound: floor at the global default, or disarm entirely when
    // the global is 0. When every client is unbounded `want` is already 0
    // and the timer stays disarmed.
    if (anyUnbounded && want !== 0) {
      const global = idleTimeoutSeconds();
      want = global === 0 ? 0 : Math.max(want, global);
    }
    if (!this.waitsForOrigin()) want = 0;
    this.pingCapArmed = false;
    if (this.awaitingPingAck) {
      let cap: u32 = PING_ACK_TIMEOUT_SECONDS;
      const global = idleTimeoutSeconds();
      if (global !== 0) cap = Math.min(cap, global);
      if (want === 0 || cap < want) {
        want = cap;
        this.pingCapArmed = true;
      }
    }
    newSocketHandlerSetTimeout(this.socket, want);
  }

  /** False while every response waits for its reader or its decoder. */
  waitsForOrigin(): boolean {
    let holds = this.pendingAttach.length !== 0;
    if (!holds) {
      holds = this.streams.getValues<Pinned<Stream>, Vec<Pinned<Stream>>, Pinned<Stream>>().some(x => {
        const client = x.client;
        return client !== null && !client.http.value.client.holdsOffReceiving();
      });
    }
    return holds;
  }

  /**
   * New request body bytes (or end-of-body) are available in the request's
   * ThreadSafeStreamBuffer.
   */
  onRequestBody(stream: Pinned<Stream> | null, message: WriteMessageType): void {
    const client = stream!.client;
    if (client === null) return;
    const originalRequestBody = client.http.value.client.state.originalRequestBody;
    if (originalRequestBody.kind !== HTTPRequestBodyKind.Stream) return;
    originalRequestBody.value.ended = message === WriteMessageType.End;
    if (message === WriteMessageType.LengthMismatch) {
      this.detachWithFailure(stream, { kind: ErrorKind.RequestBodyLengthMismatch });
      this.rearmTimeout();
      this.maybeRelease();
      return;
    }
    this.rearmTimeout();
    drainSendBody(this, stream!, USIZE_MAX);
    const result = failureOf(() => this.pumpSendBodies(), ThrownHttpErrorError);
    if (result instanceof ThrownHttpErrorError) {
      const err = result.error;
      this.failAll(err);
    }
  }

  writeWindowUpdate(streamId: u32, increment: u32): void {
    "use inline";
    const bytes = reversed(bytesOf32(increment));
    this.writeFrame(FrameType.WindowUpdate, 0, streamId, bytes);
  }

  replenishWindow(): void {
    if (this.connRecvWindow.needsUpdate()) {
      const ref = new Ref<RecvWindow>(this.connRecvWindow);
      const increment = recvWindowTakeUpdate(ref);
      this.connRecvWindow = ref.value;
      this.writeWindowUpdate(0, increment);
    }
    // Collect (id, increment) pairs before mutating self.
    const updates = pinned(new Vec<[u32, u32]>());
    for (const item of this.streams.getValues<Pinned<Stream>, Vec<Pinned<Stream>>, Pinned<Stream>>()) {
      const s = aliasableBoxAsPtr_H2ClientStreamStream(item);
      const s2 = s!;
      if (!s2.recvWindow.needsUpdate() || s2.remoteClosed()) continue;
      const client = s2.client;
      if (client !== null && client.http.value.client.holdsOffReceiving()) continue;
      const id = s2.id;
      const ref = new Ref<RecvWindow>(s2.recvWindow);
      const increment = recvWindowTakeUpdate(ref);
      s2.recvWindow = ref.value;
      updates.push([id, increment]);
    }
    const all = updates.all();
    for (const [id, increment] of all) {
      // PERF: could iterate and write in one pass; profile if extra Vec matters.
      this.writeWindowUpdate(id, increment);
    }
  }

  flush(): boolean {
    // Captured as `RawSlice` (encapsulated outlives-holder
    // invariant) so the loop can borrow `this.socket` while still
    // subslicing `writeBuffer`. The buffer is not reallocated until
    // `wrote()` after the loop.
    const pending = this.writeBuffer.slice();
    if (rawSliceIsEmpty(pending)) return false;
    const len = rawSliceLen(pending);
    let total: usize = 0;
    while (total < len) {
      const wrote = newSocketHandlerWrite(this.socket, pending.subarray(total), true);
      if (wrote < 0) throw new ThrownHttpErrorError({ kind: ErrorKind.WriteFailed });
      const n = usizeOfInt(wrote);
      total += n;
      if (n === 0) break;
    }
    this.writeBuffer.wrote(total);
    if (this.writeBuffer.isEmpty()) {
      this.writeBuffer.reset();
      return false;
    }
    return true;
  }

  /**
   * Parse frames into per-stream state, deliver each ready stream to its
   * client, then pool or close if no streams remain. Structured "parse all
   * → deliver all" because delivering may finish the request.
   */
  handleData(incoming: Bytes): void {
    this.lastRead = nanoseconds(true);
    const wasAwaitingPingAck = this.awaitingPingAck;
    this.streamProgressed = false;
    if (this.readBuffer.length === 0) {
      const consumed = parseFrames(this, incoming);
      if (consumed < incoming.length && this.fatalError === null) this.readBuffer.add(incoming.subarray(consumed));
    } else {
      this.readBuffer.add(incoming);
      // `parseFrames` takes `&mut self` plus a view into
      // `this.readBuffer`, so capture the view as `RawSlice`:
      // read_buffer is not reallocated during parse_frames (only
      // consumed), so the outlives-holder invariant holds for the call.
      const buf = this.readBuffer.bytes();
      const consumed = parseFrames(this, buf);
      vecDrainFront(this.readBuffer, consumed);
    }
    if (caught(() => this.flush(), ThrownHttpErrorError) instanceof ThrownHttpErrorError) {
      this.fatalError = { kind: ErrorKind.WriteFailed } as HttpErrorError | null;
    }
    const err = this.fatalError;
    if (err !== null) {
      this.failAll(err);
      return;
    }
    this.drainPending();
    // attach()'s flush() can failAll() from inside the loop above; if so the
    // session has already torn down — bail before maybeRelease() double-derefs.
    if (this.fatalError !== null) return;
    const result = failureOf(() => this.pumpSendBodies(), ThrownHttpErrorError);
    if (result instanceof ThrownHttpErrorError) {
      const err = result.error;
      this.failAll(err);
      return;
    }
    // Deliver per-stream. Iterate by index because delivery may remove
    // entries (swapRemove keeps earlier indices stable; revisiting the
    // current index after a removal is intentional). `delivering` makes
    // adopt() park retryFromH2/doRedirect re-dispatches in pending_attach
    // so `streams` isn't mutated under this iteration.
    this.delivering = true;
    let i: usize = 0;
    let rstAny: boolean = false;
    while (i < this.streams.count()) {
      const stream = aliasableBoxAsPtr_H2ClientStreamStream(
        this.streams.getValues<Pinned<Stream>, Vec<Pinned<Stream>>, Pinned<Stream>>()[i],
      );
      this.deliverStream(stream);
      const s = stream!;
      if (s.client === null) {
        // Any detach that leaves the stream open from the server's
        // perspective (we never sent END_STREAM, *or* the server
        // never did and hasn't RST'd) must signal abandonment so the
        // server can release its concurrency slot. rst() is idempotent.
        if (s.state !== State.Closed) {
          this.rstStream(s, ERROR_CODE_CANCEL);
          rstAny = true;
        }
        this.removeStream(stream);
      } else {
        i++;
      }
    }
    this.delivering = false;
    this.replenishWindow();
    if (rstAny || this.writeBuffer.isNotEmpty()) caught(() => this.flush(), ThrownHttpErrorError);
    // PING/SETTINGS-ACK alone don't reset the idle timer; only frames that
    // moved a stream (HEADERS/DATA/WINDOW_UPDATE on an active id) do. The
    // ACK of a liveness PING lifts that PING's cap.
    if (this.streamProgressed || wasAwaitingPingAck !== this.awaitingPingAck) this.rearmTimeout();
    // Retries/redirects that re-dispatched onto this session during the
    // loop are parked in pending_attach; attach them now that iteration
    // is finished.
    if (this.pendingAttach.length !== 0) {
      this.drainPending();
      if (this.fatalError !== null) return;
      const result = caught(() => this.flush(), ThrownHttpErrorError);
      if (result instanceof ThrownHttpErrorError) {
        const err = result.error;
        this.failAll(err);
        return;
      }
    }
    this.maybeRelease();
  }

  /** Drain and flush until backpressure or nothing is left: a full flush raises no onWritable. */
  pumpSendBodies(): void {
    "use inline";
    for (;;) {
      const more = drainSendBodies(this);
      const backpressured = this.flush();
      if (!more || backpressured) return;
    }
  }

  handleWritable(): void {
    const result = failureOf(() => this.pumpSendBodies(), ThrownHttpErrorError);
    if (result instanceof ThrownHttpErrorError) {
      const err = result.error;
      this.failAll(err);
      return;
    }
    this.reapAborted();
    this.rearmTimeout();
    this.maybeRelease();
  }

  /**
   * Called while the socket is parked in the pool with no clients; answers
   * PING/SETTINGS, records GOAWAY, discards anything stream-addressed.
   */
  onIdleData(incoming: Bytes): void {
    this.readBuffer.add(incoming);
    // See on_data note — `RawSlice` carries the outlives-holder invariant
    // (read_buffer is not reallocated during parse_frames).
    const buf = this.readBuffer.bytes();
    const consumed = parseFrames(this, buf);
    const tail = this.readBuffer.length - consumed;
    if (tail > 0 && consumed > 0) this.readBuffer.room.copyWithin(0, consumed, this.readBuffer.length);
    this.readBuffer.truncate(tail);
    if (caught(() => this.flush(), ThrownHttpErrorError) instanceof ThrownHttpErrorError) {
      this.fatalError = { kind: ErrorKind.WriteFailed } as HttpErrorError | null;
    }
  }

  /**
   * Tear the session down once its socket is gone (or, via `failAll`,
   * about to be closed): leave the registry, fail every parked and attached
   * request. Runs exactly once per session: the socket is dead afterwards,
   * so no further socket event reaches it, and every `failAll` caller
   * returns straight away.
   */
  failStreams(err: HttpErrorError): void {
    const registryRef = HTTPContext.unregisterH2Raw(this.ctx, this);
    for (const client of this.pendingAttach.taken().all()) client.fail(err);
    for (const stream of this.streams.getValues<Pinned<Stream>, Vec<Pinned<Stream>>, Pinned<Stream>>()) {
      const stream2 = aliasableBoxAsPtr_H2ClientStreamStream(stream)!;
      const c = stream2.client;
      stream2.client = null;
      if (c !== null) c.fail(err);
    }
    // `handleData`'s deliver loop holds a stream across the callback that re-entered here.
    if (!this.delivering) this.streams.clearRetainingCapacity();
  }

  failAll(err: HttpErrorError): void {
    this.fatalError = this.fatalError ?? err;
    // RFC 9113 §5.4.1: an endpoint that encounters a connection error
    // SHOULD first send GOAWAY. Best-effort only; the socket may already
    // be dead.
    if (!newSocketHandlerIsClosedOrHasError(this.socket)) {
      const goaway = zeros(8);
      goaway.set(reversed(bytesOf32(0)));
      goaway.set(reversed(bytesOf32(errorCodeFor(err))), 4);
      this.writeFrame(FrameType.GoAway, 0, 0, goaway);
      caught(() => this.flush(), ThrownHttpErrorError);
    }
    httpContextMarkSocketAsDead<true>(this.socket);
    this.failStreams(err);
    newSocketHandlerClose(this.socket, CLOSE_CODE_Failure);
  }

  /** One request was aborted; its siblings continue. See `probeLiveness`. */
  afterAbort(silentSince: Instant): void {
    "use inline";
    this.probeLiveness(silentSince);
    this.rearmTimeout();
    this.maybeRelease();
  }

  /**
   * Send a PING after an abort on a silent connection: the caller may have
   * given up on one that died with no FIN or RST to say so, which later
   * requests would otherwise keep joining.
   */
  probeLiveness(silentSince: Instant): void {
    if (this.awaitingPingAck || saturatingSubU64(nanoseconds(true), silentSince) < LIVENESS_GRACE) return;
    if (this.livenessPingSpent) {
      // Another PING could trip that limit: take no new stream, as after a GOAWAY.
      this.goawayReceived = true;
      return;
    }
    this.livenessPingSpent = true;
    this.writeFrame(FrameType.Ping, 0, 0, zeros(8));
    this.awaitingPingAck = !(caught(() => this.flush(), ThrownHttpErrorError) instanceof ThrownHttpErrorError);
  }

  reapAborted(): void {
    let i: usize = 0;
    while (i < this.streams.count()) {
      const stream = aliasableBoxAsPtr_H2ClientStreamStream(
        this.streams.getValues<Pinned<Stream>, Vec<Pinned<Stream>>, Pinned<Stream>>()[i],
      );
      const c = parentRefGet(streamRef(stream)).client;
      if (c === null) {
        i++;
        continue;
      }
      const aborted = c.http.value.client.signals.get(Field.Aborted);
      if (aborted) this.detachWithFailure(stream, { kind: ErrorKind.Aborted });
      else i++;
    }
  }

  /**
   * Once the last request is gone, leave the registry and either park the
   * connection in the keep-alive pool (which takes over the registry's ref)
   * or close it and give that ref up. A connection that could be parked
   * first waits for the ACK of its liveness PING.
   */
  maybeRelease(): void {
    if (this.streams.count() > 0 || this.pendingAttach.length !== 0) return;
    if (this.awaitingPingAck && this.canPool()) return;
    // Idempotent: a session is released exactly once. The registry index is
    // the sentinel — `registerH2` re-arms it on keep-alive resume, and any
    // path that has already unregistered (abort, a
    // `failAll` earlier in the same entry point) leaves it at maxInt so a
    // second caller can't close the socket or give up the ref twice.
    const registryRef = HTTPContext.unregisterH2Raw(this.ctx, this);
    if (registryRef === null) return;
    if (this.canPool() && !newSocketHandlerIsClosedOrHasError(this.socket)) {
      // Pool stores the live *ClientSession so a later fetch can resume
      // the multiplexed connection; the registry's ref moves to it.
      // ctx back-ref is valid for the session's lifetime. Unlike
      // `unregisterH2Raw` above, this branch is *not* reachable on the
      // re-entrant `connect()` → `adopt()` path: every adopt-side entry
      // into `maybeRelease` has `goawayReceived`, `!hasHeadroom()`
      // (goaway/fatal/stream-id-exhausted/unanswered PING), or `streams.count() > 0` —
      // all of which short-circuit before reaching `canPool()`. So no
      // ancestor frame holds `&mut NewHTTPContext` here and forming one
      // from the backref is sound — route through the centralised
      // `HTTPClient.ssl_ctx_mut` accessor (same set-once invariant).
      this.ctx!.releaseSocket(
        this.socket,
        this.didHaveHandshakingError,
        this.verification,
        this.hostname,
        this.port,
        this.sslConfig,
        null,
        NOTHING,
        0,
        0n,
        registryRef,
        NOTHING,
        this.pool,
        null,
      );
      return;
    }
    httpContextCloseSocket<true>(this.socket);
  }

  /**
   * Deliver any ready headers/body/error on `stream` to its client.
   * Leaves `stream.client` empty when the stream is finished and should be removed.
   */
  deliverStream(streamPtr: Pinned<Stream> | null): void {
    const stream = streamPtr!;
    const client = stream.client;
    stream.client = null as Pinned<InFlightRequest> | null;
    if (client === null) return;
    if (client.http.value.client.signals.get(Field.Aborted)) {
      this.rstStream(stream, ERROR_CODE_CANCEL);
      caught(() => this.flush(), ThrownHttpErrorError);
      client.fail({ kind: ErrorKind.Aborted });
      return;
    }
    const err = stream.fatalError;
    if (err !== null) {
      if (stream.http1Required && stream.statusCode === 0 && client.http.value.client.canRetryOverHttp1()) {
        client.retryOverHttp1();
        return;
      }
      // Only transparently retry when the server refused the stream
      // before producing any of it (REFUSED_STREAM after HEADERS would
      // be a server bug, but retrying then re-streams a body prefix
      // into a Response that JS already holds — silent corruption).
      const holds =
        err.kind === ErrorKind.HTTP2RefusedStream &&
        stream.statusCode === 0 &&
        client.http.value.client.h2Retries < MAX_H2_RETRIES &&
        client.http.value.client.state.originalRequestBody.kind === HTTPRequestBodyKind.Bytes;
      if (holds) {
        client.retryFromH2();
        return;
      }
      client.fail(err);
      return;
    }
    if (stream.statusCode === 0) {
      stream.client = client as Pinned<InFlightRequest> | null;
      return;
    }
    const old = stream.headersReady;
    stream.headersReady = false;
    let head: Pinned<Response> | null;
    if (old) {
      const statusCode = stream.statusCode;
      const streamOld = pinned(stream.decodedHeaders.moved());
      stream.decodedHeaders.become(Headers.default());
      head = Response.fromFields(statusCode, streamOld);
    } else {
      head = null;
    }
    let progress: StreamProgress | ThrownHttpErrorError;
    try {
      progress = client.http.value.client.receiveFromStream(head, stream.bodyBuffer.bytes(), stream.remoteClosed());
    } catch (e) {
      if (!(e instanceof ThrownHttpErrorError)) throw e;
      progress = e;
    }
    stream.bodyBuffer.length = 0;
    // `handleData` resets a stream that the server still has open.
    if (!(progress instanceof ThrownHttpErrorError) && progress === StreamProgress.Open) {
      stream.client = client as Pinned<InFlightRequest> | null;
      return;
    }
    if (!(progress instanceof ThrownHttpErrorError) && progress === StreamProgress.Complete) {
      client.deliver();
      return;
    }
    if (!(progress instanceof ThrownHttpErrorError) && progress === StreamProgress.Redirect) {
      client.followRedirect();
      return;
    }
    if (!(progress instanceof ThrownHttpErrorError)) unreachable();
    const progressErr = progress.error;
    client.fail(progressErr);
  }
}

/**
 * Shared variant of `stream_mut`. Returns a `ParentRef` so the
 * shared deref goes through the safe `Deref` impl instead of an open-coded
 * raw-ptr reborrow; same INVARIANT as `stream_mut` (heap-boxed, owned by
 * `streams`, HTTP-thread-only) ⇒ the stream outlives the handle. Mirrors
 * `httpContext::HTTPContext.h2_session_ref`.
 */
function streamRef(ptr: Pinned<Stream> | null): Pinned<Stream> {
  return parentRefFrom<Pinned<Stream>>(ptr!);
}

export class OfH2ClientClientSessionClientSession {
  static rcRef(this_: ClientSession | null): void {
    "use inline";
    return ClientSession.rcRef(this_);
  }
}

export function h2ClientClientSessionClientSessionTagUnionMember(): 1021 {
  return ClientSession.TAG;
}

export function h2ClientClientSessionClientSessionTagUnionMember_2(): 1021 {
  return ClientSession.TAG2;
}
