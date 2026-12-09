"use on demand";
import { Buf, fourBytes, zeros } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isSame, kept } from "../../../rust/bytes.ts";
import { Ref, caught, failsWith, failureOf, orNull, unreachable } from "../../../rust/core.ts";
import { cellOfPostgres, postgresRows } from "../../../rust/databases.ts";
import { Formatter } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { i32OfFloat, usizeOfInt } from "../../../rust/integers.ts";
import { at3 } from "../../../rust/lists.ts";
import { type Aim, Ptr, ToRef, boxed } from "../../../rust/pointers.ts";
import { swapped32 } from "../../../rust/rare.ts";
import type { Any } from "../../../rust/script.ts";
import { Secrets } from "../../../rust/sockets.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { EMPTY, Relaxed, ch, letters, load32, u64 } from "dough";
import { postgres_connections } from "../../analytics/index.ts";
import { type ServerIdentity, serverIdentity } from "../../boringssl/index.ts";
import { BUN_FEATURE_FLAG_DISABLE_SQL_AUTO_PIPELINING } from "../../bun-core/env-var.ts";
import { ConnTimeoutKind } from "../../bun-core/fmt.ts";
import { JsError, ThrownJsError, handleOom2 } from "../../bun-core/global.ts";
import { containsChar } from "../../bun-core/string/immutable.ts";
import { utf8BytesSlice } from "../../bun-core/string/index.ts";
import {
  copyGetCached,
  jsPostgresSQLConnectionCheckServerIdentityGetCached,
  jsPostgresSQLConnectionCheckServerIdentitySetCached,
  jsPostgresSQLConnectionColumnTransformGetCached,
  jsPostgresSQLConnectionColumnTransformSetCached,
  jsPostgresSQLConnectionOncloseSetCached,
  jsPostgresSQLConnectionOncloseTakeCached,
  jsPostgresSQLConnectionOnconnectSetCached,
  jsPostgresSQLConnectionOnconnectTakeCached,
  jsPostgresSQLConnectionOnretireGetCached,
  jsPostgresSQLConnectionOnretireSetCached,
  jsPostgresSQLConnectionWrap,
  jsPostgresSQLQueryBindingGetCached,
  jsPostgresSQLQueryPendingValueGetCached,
  jsPostgresSQLQueryPendingValueSetCached,
  onnotificationGetCached,
} from "../../codegen/generated-bindgen-bun-sql-jsc.ts";
import { OffsetByteList } from "../../collections/vec-ext.ts";
import { dropPipelineEntryRefPtrPostgresSQLQueryPostgresSqlStat25ve98, dropPostgresSqlConnectionSeat } from "../../common/members.ts";
import { CONTEXT_ID_NONE } from "../../event-loop/concurrent-task.ts";
import { type EventLoopTimer, type OwnedTimer, Tag } from "../../event-loop/event-loop-timer.ts";
import type { SSLConfig } from "../../http/ssl-config.ts";
import { Status, keepAliveRef, keepAliveUnref } from "../../io/keep-alive.ts";
import { createUtf8ForJs } from "../../jsc/bun-string-jsc.ts";
import { eventLoopEnterScope, eventLoopRunCallbackWithResult } from "../../jsc/event-loop.ts";
import {
  jsGlobalObjectHasPendingTerminationException,
  jsGlobalObjectTakeError,
  jsGlobalObjectTakeException,
  jsGlobalObjectThrowInvalidArguments,
  jsGlobalObjectThrowValue,
} from "../../jsc/jsglobal-object.ts";
import { type JsRef, jsRefDowngrade, jsRefEmpty, jsRefGet, jsRefTryGet } from "../../jsc/jsref.ts";
import { jsValueToError } from "../../jsc/jsvalue.ts";
import { Strong } from "../../jsc/strong.ts";
import { verifyErrorToJs } from "../../jsc/system-error.ts";
import type { VirtualMachine } from "../../jsc/virtual-machine.ts";
import { cowDeref2 } from "../../model/alloc/borrow.ts";
import { Rc } from "../../model/alloc/rcs/rc.ts";
import type { SSL } from "../../model/boringssl-sys/boringssl.ts";
import { type IpAddr, IpAddrKind, ipv4AddrFmt, ipv6AddrFmt } from "../../model/core/net/ip-addr.ts";
import { bunVm } from "../../model/jsc/js-global-object.ts";
import { fromBytes } from "../../model/jsc/js-uint8-array.ts";
import {
  JSVALUE_FALSE,
  JSVALUE_NULL,
  JSVALUE_UNDEFINED,
  JSVALUE_ZERO,
  JSValue,
  ThrownJSValue,
  jsValueAny,
} from "../../model/jsc/js-value.ts";
import { pattern, valueIfAny } from "../../model/sql-jsc/shared/sql-data-cell.ts";
import { virtualMachineContextOfCaller, virtualMachineGet, virtualMachineUwsLoop } from "../../model/jsc/virtual-machine.ts";
import type { EventLoop } from "../../model/runtime/test-runner.ts";
import { initializedGroupConnect_PostgresSQLConnectionFalse } from "../../model/uws-sys/socket-group.ts";
import { checkServerIdentity } from "../../model/uws/ssl-wrapper.ts";
import {
  BackRef,
  BackRef2,
  RefPtr,
  ThrownRefPtrPostgresSQLConnection,
  deref,
  destroy_PostgresSQLConnection,
  jsCellDefault,
  newJsCell,
  newJsCell2,
  newJsCell_PostgresSqlStatementStatementCache,
  parentRefFrom,
  parentRefGet,
} from "../../ptr/index.ts";
import {
  jsErrorToPostgres,
  registerAutoFlusher,
  registerAutoFlusherRun_PostgresSQLConnection2,
  runCallback,
  sslConfigRejectUnauthorized,
  sslConfigServerNameBytes,
  unregisterAutoFlusher,
  via_jsErrorToPostgres_ThrownJsError,
} from "../jsc.ts";
import { MAX_COPY_DATA_LENGTH } from "./copy-stream.ts";
import { Putter, fromBinary, fromText } from "./data-cell.ts";
import { createPostgresError, postgresErrorToJs, postgresErrorToJsWithHint } from "./error-jsc.ts";
import { bindAndExecute, stageParameters } from "./postgres-request.ts";
import { CopyStream, PostgresSQLQuery } from "./postgres-sqlquery.ts";
import { Columns, ErrorKind, type PostgresSqlStatementError, StatementCache, declared, errorToJs } from "./postgres-sqlstatement.ts";
import { toJs } from "./protocol/error-response-jsc.ts";
import { CachedStructure, columnNameToJs, transformName } from "../shared/cached-structure.ts";
import { ConnectionCtorArgs } from "../shared/connection-ctor-args.ts";
import {
  ConnectionTimers,
  type Phase as SharedConnectionTimersPhase,
  PhaseKind as SharedConnectionTimersPhaseKind,
  isBusy,
  resetConnectionTimeout,
  retireIfIdle_PostgresSQLConnection,
  startMaxLifetimeTimer,
} from "../shared/connection-timers.ts";
import { callbackOf, serverIdentityCheck } from "../shared/server-identity.ts";
import { type SQLDataCell, internalBitFlagsDefault } from "../shared/sqldata-cell.ts";
import { ThrownStartTlsError, startTls, verifiesCertificate } from "../shared/start-tls.ts";
import {
  CONNECTION_FLAGS_COPY_OUT_PAUSED,
  CONNECTION_FLAGS_HAS_BACKPRESSURE,
  CONNECTION_FLAGS_IS_PROCESSING_DATA,
  CONNECTION_FLAGS_KEEP_ALIVE_REQUESTED,
  CONNECTION_FLAGS_USE_UNNAMED_PREPARED_STATEMENTS,
  type ConnectionFlags,
} from "../../sql/index.ts";
import { AnyPostgresError, PostgresErrorOptions, ThrownAnyPostgresError } from "../../sql/postgres/any-postgres-error.ts";
import {
  SYNC,
  TERMINATE,
  closeStatement,
  copyData,
  copyFail,
  describeStatement,
  message,
  parse as postgresFrontendParse,
  query as postgresFrontendQuery,
} from "../../sql/postgres/frontend.ts";
import {
  CHANNEL_BINDING_ALL,
  type ChannelBinding,
  ConnectionStrings,
  Handshake,
  type Phase as PostgresHandshakePhase,
  PhaseKind as PostgresHandshakePhaseKind,
  type Refusal,
  ThrownRefusal,
} from "../../sql/postgres/handshake.ts";
import {
  Cached,
  type Entry,
  MAX_PIPELINE_SIZE,
  OnCancelKind,
  type OnError,
  OnErrorKind,
  Pipeline,
  type Protocol,
  ProtocolKind,
  Statement,
  type Step,
  StepKind,
  type Turn,
} from "../../sql/postgres/pipeline.ts";
import { BIND_COMPLETE, CLOSE_COMPLETE, EMPTY_QUERY_RESPONSE, NO_DATA, PARSE_COMPLETE } from "../../sql/postgres/postgres-protocol.ts";
import { BackendKeyData } from "../../sql/postgres/protocol/backend-key-data.ts";
import { CommandComplete } from "../../sql/postgres/protocol/command-complete.ts";
import { decode } from "../../sql/postgres/protocol/data-row.ts";
import { ErrorResponse } from "../../sql/postgres/protocol/error-response.ts";
import { NewReader, u8FromBeSlice, u8SIZE } from "../../sql/postgres/protocol/new-reader.ts";
import { NotificationResponse } from "../../sql/postgres/protocol/notification-response.ts";
import { ParameterDescription } from "../../sql/postgres/protocol/parameter-description.ts";
import { ParameterStatus } from "../../sql/postgres/protocol/parameter-status.ts";
import { ReadyForQuery } from "../../sql/postgres/protocol/ready-for-query.ts";
import { RowDescription } from "../../sql/postgres/protocol/row-description.ts";
import { read, write } from "../../sql/postgres/socket-monitor.ts";
import { ResultFormats, tagArrayElement, tagFromOid, tagIsBinaryIn } from "../../sql/postgres/types/tag.ts";
import { SQLQueryResultMode } from "../../sql/shared/sqlquery-result-mode.ts";
import { SSLMode } from "../../sql/shared/sslmode.ts";
import { StackReader } from "../../sql/shared/stack-reader.ts";
import type { UsBunVerifyErrorT } from "../../uws-sys/index.ts";
import {
  type AnySocket,
  AnySocketKind,
  type InternalSocket,
  InternalSocketKind,
  anySocketAsTls,
  anySocketCloseNow,
  anySocketDefault,
  anySocketFrom,
  anySocketIsClosed,
  anySocketSocket,
  anySocketWrite,
  newSocketHandlerPauseStream,
  newSocketHandlerRemoteAddress,
  newSocketHandlerRemotePort,
  newSocketHandlerResumeStream,
  newSocketHandlerSetKeepAlive,
  newSocketHandlerSslMut,
} from "../../uws-sys/socket.ts";
import { type ConnectTarget, ConnectTargetKind } from "../../uws-sys/socket-group.ts";
import { SocketKind } from "../../uws-sys/socket-kind.ts";

const COPY_FROM_STDIN: Bytes = letters("COPY ... FROM STDIN needs query.writable() and COPY ... TO STDOUT needs query.readable()");

const THE_QUERY_MAY: Bytes = letters(
  "The query may have run on the server. The client could not decode a value in its result. Cast that column to text, or use .raw().",
);

class ToAutoFlushRegisteredOfPostgresSQLConnection extends Ptr<boolean> {
  constructor(private readonly it: PostgresSQLConnection) {
    super();
  }

  get(): boolean {
    return this.it.autoFlushRegistered;
  }

  set(x: boolean): void {
    this.it.autoFlushRegistered = x;
  }
}

class ToJsValueOfPostgresSQLConnection extends Ptr<JsRef> {
  constructor(private readonly it: PostgresSQLConnection) {
    super();
  }

  get(): JsRef {
    return this.it.jsValue;
  }

  set(x: JsRef): void {
    this.it.jsValue = x;
  }
}

export class ToPollRefOfPostgresSQLConnection extends Ptr<Status> {
  constructor(private readonly it: PostgresSQLConnection) {
    super();
  }

  get(): Status {
    return this.it.pollRef;
  }

  set(x: Status): void {
    this.it.pollRef = x;
  }
}

class ToRefCountOfPostgresSQLConnection extends Ptr<u32> {
  constructor(private readonly it: PostgresSQLConnection) {
    super();
  }

  get(): u32 {
    return this.it.refCount;
  }

  set(x: u32): void {
    this.it.refCount = x;
  }
}

class ToSocketOfPostgresSQLConnection extends Ptr<AnySocket> {
  constructor(private readonly it: PostgresSQLConnection) {
    super();
  }

  get(): AnySocket {
    return this.it.socket;
  }

  set(x: AnySocket): void {
    this.it.socket = x;
  }
}

const CANCEL_REQUEST_TIMEOUT_MS: u32 = 5000;

const CANCELLED_ON_THE_WIRE: Bytes = bytesOf("The server has received the query and may still run it. Its result is discarded.");

export class PostgresSQLConnection {
  constructor(
    public socket: AnySocket,
    public refCount: u32,
    readonly handshake: Inline<Pinned<Handshake>>,
    readonly pipeline: Inline<Pinned<Pipeline>>,
    readonly writeBuffer: Inline<Pinned<OffsetByteList>>,
    readonly readBuffer: Inline<Pinned<OffsetByteList>>,
    public writer: Writer,
    public pollRef: Status,
    readonly globalObject: BackRef2,
    readonly vm: BackRef<VirtualMachine, VirtualMachine>,
    readonly statements: Inline<Pinned<StatementCache>>,
    /** The wrapper. Strong until the connection has failed and let go of its socket and its requests. */
    public jsValue: JsRef,
    public backendKeyData: BackendKeyData | null,
    /** Of a connection that only carries a CancelRequest, until it ends. */
    public cancelTarget: Seat | null,
    /**
     * `us_ssl_ctx_t` built from `tlsConfig` at construct time. Applied via
     * `us_socket_adopt_tls` when the server replies `S` to the SSLRequest.
     */
    readonly secure: Secrets | null,
    /** Shared with the connection that carries a CancelRequest for this one. */
    readonly tlsConfig: Pinned<Rc<Pinned<SSLConfig> | null, Gc<Ref<Pinned<SSLConfig> | null>>>>,
    public flags: u16,
    readonly timers: ConnectionTimers,
    public autoFlushRegistered: boolean,
    /** Interned notification channel names; see `channelNameJs`. */
    readonly channelNames: Inline<Pinned<Vec<InternedChannel>>>,
    /** The CopyData payloads of the read that is being parsed; see `flushCopyOut`. */
    readonly copyOut: Inline<Pinned<Buf>>,
  ) {}

  autoFlushAutoFlushRegistered(): Aim<boolean> {
    return new ToAutoFlushRegisteredOfPostgresSQLConnection(this);
  }

  jsRef(): Aim<JsRef> {
    return new ToJsValueOfPostgresSQLConnection(this);
  }

  static get KIND(): SocketKind {
    return SocketKind.Postgres;
  }

  static get KIND2(): SocketKind {
    return SocketKind.PostgresTls;
  }

  static refCountRaw(self: PostgresSQLConnection | null): Aim<u32> {
    return new ToRefCountOfPostgresSQLConnection(self!);
  }

  socket2(): Aim<AnySocket> {
    return new ToSocketOfPostgresSQLConnection(this);
  }

  socket3(): Aim<AnySocket> {
    return new ToSocketOfPostgresSQLConnection(this);
  }

  timedConnectionTimers(): ConnectionTimers {
    "use inline";
    this.timers.owner = this;
    return this.timers;
  }

  static rcDeref(this_: PostgresSQLConnection | null): void {
    "use inline";
    deref<PostgresSQLConnection, typeof OfPostgresSQLConnection>(this_, OfPostgresSQLConnection, destroy_PostgresSQLConnection);
  }

  static rcRef(this_: PostgresSQLConnection | null): void {
    this_!.refCount = (this_!.refCount + 1) >>> 0;
  }

  copying(state: CopyStream): PostgresSQLQuery | null {
    const head: Pinned<Entry> | null = orNull(() => this.pipeline.head(), ThrownAnyPostgresError);
    if (head === null) return null;
    return head.request.value.copy_ === state && !head.isRejected() ? parentRefFrom<PostgresSQLQuery>(head.request.value) : null;
  }

  callCopy(request: PostgresSQLQuery, chunk: JSValue): JSValue {
    const thisValue = jsRefTryGet(request.thisValue);
    const callback = thisValue !== null ? copyGetCached(thisValue) : null;
    if (callback === null) return JSVALUE_ZERO;
    return eventLoopRunCallbackWithResult(this.eventLoop(), CONTEXT_ID_NONE, callback, JSVALUE_UNDEFINED, [chunk]);
  }

  /** `false`: the head has no stream for that direction. */
  openCopy(simple: boolean, waiting: CopyStream, open: CopyStream): boolean {
    "use inline";
    const request = this.copying(waiting);
    if (!(request !== null && simple)) return false;
    const postgressqlquery = parentRefGet(request);
    postgressqlquery.copy_ = open;
    this.callCopy(parentRefGet(request), JSVALUE_UNDEFINED);
    return true;
  }

  onCopyResponse(writable: boolean): void {
    const head = this.pipeline.head();
    const simple = head.isSimple();
    const turn = head.turn;
    if (writable) {
      if (this.openCopy(simple, CopyStream.Writable, CopyStream.WritableOpen)) return;
      this.write_2(out => {
        copyFail(out, letters("no source stream"));
        // In copy-in mode the server ignored the Sync of the batch.
        if (!simple) out.add(SYNC);
      });
      this.flushData();
    } else if (this.openCopy(simple, CopyStream.Readable, CopyStream.ReadableOpen)) {
      return;
    }
    this.rejectInFlight(turn, postgresErrorToJs(COPY_FROM_STDIN, AnyPostgresError.CopyNotSupported));
  }

  /** `upcoming`: how many bytes the read still holds, `data` included. */
  onCopyData(data: Bytes, upcoming: usize): void {
    "use inline";
    if (this.copying(CopyStream.ReadableOpen) === null) return;
    const out = this.copyOut;
    if (out.length === 0) out.reserve(upcoming);
    out.add(data);
  }

  /** Read-modify-write the packed `Cell<ConnectionFlags>` through `&self`. */
  updateFlags(f: (a: Ref<ConnectionFlags>) => void): void {
    "use inline";
    let v: ConnectionFlags = this.flags;
    const ref = new Ref<u16>(v);
    f(ref);
    v = ref.value;
    this.flags = v;
  }

  /** `false`: the stream has enough for now. */
  deliverCopyOut(): boolean {
    if (this.copyOut.length === 0) return true;
    const value = pinned(new Buf());
    const slot = this.copyOut;
    const bytes = pinned(slot.moved());
    slot.become(value);
    const request = this.copying(CopyStream.ReadableOpen);
    if (request === null) return true;
    const chunk = caught(() => fromBytes(bytes.bytes()), ThrownJsError);
    if (!(chunk instanceof ThrownJsError)) return !this.callCopy(parentRefGet(request), chunk).eq2(JSVALUE_FALSE);
    const err = chunk.error;
    this.fail(letters("Failed to read data"), jsErrorToPostgres(err));
    return true;
  }

  eventLoop(): EventLoop {
    "use inline";
    return virtualMachineGet().eventLoop;
  }

  state(): PostgresHandshakePhase {
    return this.handshake.phase;
  }

  /** What follows is the end of the reply: it is read however much the stream holds. */
  onCopyDone(): void {
    "use inline";
    this.deliverCopyOut();
    const request = this.copying(CopyStream.ReadableOpen);
    if (request !== null) {
      const postgressqlquery = parentRefGet(request);
      postgressqlquery.copy_ = CopyStream.Readable;
    }
  }

  isReady(): boolean {
    "use inline";
    if (this.state().kind === PostgresHandshakePhaseKind.Ready) return true;
    return false;
  }

  isClosed(): boolean {
    "use inline";
    if (this.state().kind === PostgresHandshakePhaseKind.Closed) return true;
    return false;
  }

  flushCopyOut(): void {
    "use inline";
    if (!this.deliverCopyOut()) this.setReading(false);
  }

  namesStatements(): boolean {
    return (this.flags & CONNECTION_FLAGS_USE_UNNAMED_PREPARED_STATEMENTS) !== CONNECTION_FLAGS_USE_UNNAMED_PREPARED_STATEMENTS;
  }

  setReading(reading: boolean): void {
    if (((this.flags & CONNECTION_FLAGS_COPY_OUT_PAUSED) === CONNECTION_FLAGS_COPY_OUT_PAUSED) !== reading) return;
    this.updateFlags(f => {
      f.value ^= CONNECTION_FLAGS_COPY_OUT_PAUSED;
    });
    const socket = this.socket;
    let holds: boolean;
    switch (socket.kind) {
      case AnySocketKind.SocketTcp: {
        const socket2 = socket.value;
        if (reading) {
          holds = newSocketHandlerResumeStream(socket2);
          break;
        }
        const socket3 = socket.value;
        holds = newSocketHandlerPauseStream(socket3);
        break;
      }
      case AnySocketKind.SocketTls: {
        const socket2 = socket.value;
        if (reading) {
          holds = newSocketHandlerResumeStream(socket2);
          break;
        }
        const socket3 = socket.value;
        holds = newSocketHandlerPauseStream(socket3);
        break;
      }
    }
    this.updatePollRef();
  }

  /** `f` runs no JS. */
  write<U>(f: (a: Pinned<Buf>) => U): U {
    "use inline";
    const buffer = this.writeBuffer;
    return f(buffer.byteList);
  }

  /** `f` runs no JS. */
  write_2(f: (a: Pinned<Buf>) => void): void {
    "use inline";
    const buffer = this.writeBuffer;
    f(buffer.byteList);
  }

  /** Adds to the request that `writeNext` began. `ConnectionClosed`: it is not in the buffer any more. */
  encodeMore<T_>(f: (a: Pinned<Buf>) => T_): T_ {
    "use inline";
    if (this.writer.kind === WriterKind.Encoding) return this.write(f);
    throw new ThrownAnyPostgresError(AnyPostgresError.ConnectionClosed);
  }

  /** Adds to the request that `writeNext` began. `ConnectionClosed`: it is not in the buffer any more. */
  encodeMoreABufVoid(f: (a: Pinned<Buf>) => void): void {
    "use inline";
    if (this.writer.kind === WriterKind.Encoding) {
      this.write_2(f);
      return;
    }
    throw new ThrownAnyPostgresError(AnyPostgresError.ConnectionClosed);
  }

  onCopyDrain(): void {
    "use inline";
    if ((this.flags & CONNECTION_FLAGS_HAS_BACKPRESSURE) === CONNECTION_FLAGS_HAS_BACKPRESSURE) return;
    const request = this.copying(CopyStream.WritableOpen);
    if (request !== null) this.callCopy(parentRefGet(request), JSVALUE_UNDEFINED);
  }

  /** User code inside a Bind closes the connection, or reaches the auto flusher (`process.exit()`). */
  abandonIncompleteRequest(): void {
    const writer = this.writer;
    if (writer.kind === WriterKind.Encoding) {
      const start = writer.start;
      this.writer = { kind: WriterKind.Terminated } as Writer;
      this.write_2(out => {
        out.truncate(start);
        out.add(TERMINATE);
      });
    }
  }

  /** `false`: the socket is full, and the callback says when it has drained. */
  writeCopyChunk(bytes: Bytes): boolean {
    const count = Math.trunc((bytes.length + MAX_COPY_DATA_LENGTH - 1) / MAX_COPY_DATA_LENGTH);
    for (let i = 0; i < count; i++) {
      const data = bytes.subarray(i * MAX_COPY_DATA_LENGTH, Math.min(i * MAX_COPY_DATA_LENGTH + MAX_COPY_DATA_LENGTH, bytes.length));
      let result: true | ThrownAnyPostgresError;
      try {
        this.write_2(out => {
          copyData(out, data);
        });
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownAnyPostgresError)) throw e;
        result = e;
      }
      if (result instanceof ThrownAnyPostgresError) {
        const err = result.error;
        return this.failWrite(err);
      }
    }
    if (this.writeBuffer.len() < MAX_PIPELINE_SIZE) registerAutoFlusher(this, registerAutoFlusherRun_PostgresSQLConnection2);
    else this.flushData();
    return (this.flags & CONNECTION_FLAGS_HAS_BACKPRESSURE) !== CONNECTION_FLAGS_HAS_BACKPRESSURE;
  }

  /**
   * Recover `*mut Self` from a pointer to its intrusive
   * `timers.maxLifetimeTimer` `EventLoopTimer` slot.
   */
  static fromMaxLifetimeTimerPtr(t: Pinned<EventLoopTimer> | null): PostgresSQLConnection | null {
    "use inline";
    return ((t!.owner as OwnedTimer).owner as ConnectionTimers).owner as PostgresSQLConnection;
  }

  /**
   * Recover `*mut Self` from a pointer to its intrusive
   * `timers.timer` `EventLoopTimer` slot.
   */
  static fromTimerPtr(t: Pinned<EventLoopTimer> | null): PostgresSQLConnection | null {
    "use inline";
    return ((t!.owner as OwnedTimer).owner as ConnectionTimers).owner as PostgresSQLConnection;
  }

  phase(): SharedConnectionTimersPhase {
    switch (this.state().kind) {
      case PostgresHandshakePhaseKind.Dialing:
      case PostgresHandshakePhaseKind.SslRequest:
      case PostgresHandshakePhaseKind.TlsHandshake:
        return { kind: SharedConnectionTimersPhaseKind.Connecting, value: "" };
      case PostgresHandshakePhaseKind.Startup:
      case PostgresHandshakePhaseKind.CancelSent:
        return { kind: SharedConnectionTimersPhaseKind.Connecting, value: " (sent startup message, but never received response)" };
      case PostgresHandshakePhaseKind.Ready:
        return { kind: SharedConnectionTimersPhaseKind.Connected };
      case PostgresHandshakePhaseKind.Closed:
        return { kind: SharedConnectionTimersPhaseKind.Failed };
    }
  }

  writeCopyEnd(failure: Bytes | null): void {
    let result: true | ThrownAnyPostgresError;
    try {
      this.write_2(out => {
        if (failure !== null) {
          copyFail(out, failure);
          return;
        }
        message(out, ch("c"), []);
      });
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownAnyPostgresError)) throw e;
      result = e;
    }
    if (result instanceof ThrownAnyPostgresError) {
      const err = result.error;
      this.failWrite(err);
      return;
    }
    this.flushData();
  }

  hasRequests(): boolean {
    return this.pipeline.isBusy();
  }

  isProcessingData(): boolean {
    return (this.flags & CONNECTION_FLAGS_IS_PROCESSING_DATA) !== 0;
  }

  failTimeout(kind: ConnTimeoutKind, message: string): void {
    let code: Bytes;
    switch (kind) {
      case ConnTimeoutKind.Idle:
        code = letters("ERR_POSTGRES_IDLE_TIMEOUT");
        break;
      case ConnTimeoutKind.Connection:
        code = letters("ERR_POSTGRES_CONNECTION_TIMEOUT");
        break;
      default:
        code = letters("ERR_POSTGRES_LIFETIME_TIMEOUT");
        break;
    }
    const options = pinned(
      new PostgresErrorOptions(
        code,
        /* errno */ null,
        /* detail */ null,
        /* hint */ null,
        /* severity */ null,
        /* position */ null,
        /* internalPosition */ null,
        /* internalQuery */ null,
        /* where */ null,
        /* schema */ null,
        /* table */ null,
        /* column */ null,
        /* dataType */ null,
        /* constraint */ null,
        /* file */ null,
        /* line */ null,
        /* routine */ null,
      ),
    );
    let result: JSValue;
    try {
      result = createPostgresError(bytesOf(message), options);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = jsGlobalObjectTakeError(e.error);
    }
    this.failWithJsValue(result);
  }

  notifyRetiring(): void {
    const jsValue = jsRefTryGet(this.jsValue);
    if (jsValue === null) return;
    const onRetire = jsPostgresSQLConnectionOnretireGetCached(jsValue);
    if (onRetire !== null) runCallback(onRetire, []);
  }

  autoFlushVm(): VirtualMachine {
    return this.vm.get<VirtualMachine>();
  }

  canFlush(): boolean {
    return (
      this.isReady() && (this.flags & CONNECTION_FLAGS_HAS_BACKPRESSURE) !== CONNECTION_FLAGS_HAS_BACKPRESSURE && this.writeBuffer.len() > 0
    );
  }

  static onAutoFlush(self: Pinned<RefPtr<PostgresSQLConnection>>): boolean {
    "use inline";
    try {
      // With backpressure, onWritable drains.
      if ((self.value.flags & CONNECTION_FLAGS_HAS_BACKPRESSURE) !== CONNECTION_FLAGS_HAS_BACKPRESSURE) self.value.drainInternal();
      const again = self.value.canFlush();
      self.value.autoFlushRegistered = again;
      return again;
    } finally {
      self.drop(OfPostgresSQLConnection);
    }
  }

  /** `onHandshake` sends the StartupMessage. */
  setupTls(): void {
    let started: true | ThrownStartTlsError;
    try {
      startTls(this, b => {}, this.secure, this.tlsConfig.it.value.value, this.handshake.sslMode, OfPostgresSQLConnection);
      started = true;
    } catch (e) {
      if (!(e instanceof ThrownStartTlsError)) throw e;
      started = e;
    }
    if (started instanceof ThrownStartTlsError) this.fail(letters("Failed to upgrade to TLS"), AnyPostgresError.TLSUpgradeFailed);
  }

  start(): void {
    startMaxLifetimeTimer(this);
    const target = this.cancelTarget;
    if (target === null) {
      resetConnectionTimeout(this, isBusy);
      let sent: true | ThrownAnyPostgresError;
      try {
        this.write_2(out => {
          this.handshake.sendStartup(out);
        });
        sent = true;
      } catch (e) {
        if (!(e instanceof ThrownAnyPostgresError)) throw e;
        sent = e;
      }
      if (sent instanceof ThrownAnyPostgresError) {
        const err = sent.error;
        this.fail(letters("Failed to write startup message"), err);
      }
    } else {
      // One time budget, from dial to hang-up.
      const packet = target.cancelRequest();
      if (packet !== null) {
        this.write_2(out => {
          this.handshake.sendCancel(packet, out);
        });
      } else {
        this.fail(letters("Connection closed"), AnyPostgresError.ConnectionClosed);
      }
    }
    this.drainInternal();
  }

  /** Runs at the end of the read, so that a failure later in that read reports `onclose` alone. */
  notifyConnected(): void {
    if (!this.handshake.announce()) return;
    const jsValue = jsRefGet(this.jsValue);
    const onConnect = jsPostgresSQLConnectionOnconnectTakeCached(jsValue);
    if (onConnect !== null) runCallback(onConnect, [JSVALUE_NULL, jsValue]);
  }

  /** Keep the process alive only while a connected connection has something in flight. */
  updatePollRef(): void {
    if (!this.isReady()) return;
    const flags = this.flags;
    // What a paused COPY TO STDOUT waits for is its consumer, which is in this process.
    const idle =
      (flags & CONNECTION_FLAGS_KEEP_ALIVE_REQUESTED) !== CONNECTION_FLAGS_KEEP_ALIVE_REQUESTED &&
      ((flags & CONNECTION_FLAGS_COPY_OUT_PAUSED) === CONNECTION_FLAGS_COPY_OUT_PAUSED ||
        (!this.hasRequests() && this.writeBuffer.isEmpty()));
    if (idle) {
      keepAliveUnref(new ToPollRefOfPostgresSQLConnection(this));
      return;
    }
    keepAliveRef(new ToPollRefOfPostgresSQLConnection(this));
  }

  flushDataAndResetTimeout(): void {
    "use inline";
    resetConnectionTimeout(this, isBusy);
    // defer flushing, so if many queries are running in parallel in the same connection, we don't flush more than once
    registerAutoFlusher(this, registerAutoFlusherRun_PostgresSQLConnection2);
  }

  flushData(): void {
    this.abandonIncompleteRequest();
    // we know we still have backpressure so just return we will flush later
    if ((this.flags & CONNECTION_FLAGS_HAS_BACKPRESSURE) === CONNECTION_FLAGS_HAS_BACKPRESSURE) return;
    const chunk = this.writeBuffer.remaining();
    if (chunk.length === 0) return;
    const wrote = anySocketWrite(this.socket, chunk);
    this.updateFlags(f => {
      if (wrote < 0 || usizeOfInt(wrote) < chunk.length) f.value |= CONNECTION_FLAGS_HAS_BACKPRESSURE;
      else f.value &= ~CONNECTION_FLAGS_HAS_BACKPRESSURE & 0xffff;
    });
    if (wrote > 0) {
      write(chunk.subarray(0, wrote));
      this.writeBuffer.consume(wrote);
    }
  }

  releaseWrapper(): void {
    if (this.isClosed() && this.pipeline.isEmpty() && anySocketIsClosed(this.socket)) this.jsValue = jsRefDowngrade(this.jsValue);
  }

  failWithJsValue(value: JSValue): void {
    this.timers.owner = this;
    this.timers.stop();
    if (this.isClosed()) {
      this.releaseWrapper();
      return;
    }
    const asked = this.state().kind === PostgresHandshakePhaseKind.CancelSent && this.writeBuffer.isEmpty();
    this.handshake.close();
    // Read first: without a socket nothing native keeps the wrapper of a failed connection.
    const onCloseOpt = jsPostgresSQLConnectionOncloseTakeCached(jsRefGet(this.jsValue));
    // The socket closes before `onclose`, which may dial again. Requests are rejected after it.
    this.closeSocket();
    if (onCloseOpt !== null) {
      let jsError: JSValue = jsValueToError(value) ?? value;
      if (jsError.isEmpty()) jsError = postgresErrorToJs(letters("Connection closed"), AnyPostgresError.ConnectionClosed);
      // Reported here rather than returned: the pending queries are still
      // rejected below whatever `onclose` did.
      runCallback(onCloseOpt, [jsError]);
    }
    for (let entry = this.pipeline.pop(); entry !== null; entry = this.pipeline.pop()) this.endRejected(entry, value);
    this.releaseWrapper();
    const target = this.cancelTarget;
    this.cancelTarget = null;
    if (target !== null) {
      try {
        PostgresSQLConnection.onCancelConnectionClosed(target.session, target.turn, asked);
        return;
      } finally {
        dropPostgresSqlConnectionSeat(target);
      }
    }
  }

  fail(message: Bytes, err: AnyPostgresError): void {
    this.failWithJsValue(postgresErrorToJs(message, err));
  }

  refuse(refusal: Refusal): void {
    this.fail(bytesOf(cowDeref2(refusal.message)), refusal.error);
  }

  onClose(): void {
    this.handleSocketFailure(this_ => {
      const state = this_.state();
      if (state.kind === PostgresHandshakePhaseKind.Ready || state.kind === PostgresHandshakePhaseKind.Closed) {
        // The pool dials again: the database may still be starting, behind a proxy that is up.
        this_.fail(letters("Connection closed"), AnyPostgresError.ConnectionClosed);
        return;
      }
      this_.fail(letters("Connection closed before the connection was established"), AnyPostgresError.ConnectionFailed);
    });
  }

  onConnectError(): void {
    "use inline";
    this.handleSocketFailure(this_ => {
      this_.fail(letters("Failed to connect"), AnyPostgresError.ConnectionRefused);
    });
  }

  handleSocketFailure(fail: (a: PostgresSQLConnection) => void): void {
    unregisterAutoFlusher(this);
    using entered = eventLoopEnterScope(this.eventLoop());
    keepAliveUnref(new ToPollRefOfPostgresSQLConnection(this));
    fail(this);
  }

  requestTls(): void {
    this.handshake.requestTls(bytes => Math.max(anySocketWrite(this.socket, bytes), 0));
  }

  onOpen(socket: AnySocket): void {
    // What ends a query whose peer is gone without a FIN. Not a unix socket's option.
    if (this.handshake.strings.path().length === 0) {
      const x =
        socket.kind === AnySocketKind.SocketTcp
          ? newSocketHandlerSetKeepAlive(socket.value, true, 60)
          : newSocketHandlerSetKeepAlive(socket.value, true, 60);
    }
    keepAliveRef(new ToPollRefOfPostgresSQLConnection(this));
    if (this.handshake.sslMode === SSLMode.Disable) {
      this.start();
      return;
    }
    this.requestTls();
  }

  /** verify-full's name check, asked inside the handshake. */
  serverIdentity(ssl: SSL): ServerIdentity {
    "use inline";
    return serverIdentity(ssl, this.nativeIdentityHostname());
  }

  /**
   * The name verify-full matches, in and after the handshake. Empty (none configured) matches no certificate.
   * `tls.checkServerIdentity` replaces the match, as in Node.
   */
  nativeIdentityHostname(): Bytes | null {
    return sslConfigRejectUnauthorized(this.tlsConfig.it.value.value) !== 0 &&
      this.handshake.sslMode === SSLMode.VerifyFull &&
      this.checkServerIdentityCallback() === null
      ? sslConfigServerNameBytes(this.tlsConfig.it.value.value)
      : null;
  }

  checkServerIdentityCallback(): JSValue | null {
    const thisValue = jsRefTryGet(this.jsValue);
    return thisValue !== null ? jsPostgresSQLConnectionCheckServerIdentityGetCached(thisValue) : null;
  }

  onHandshake(success: i32, sslError: UsBunVerifyErrorT): void {
    // The server rejected us, whatever `rejectUnauthorized` says, or its chain does not verify.
    const sslMode = this.handshake.sslMode;
    if (success !== 1 || (sslError.errorNo !== 0 && verifiesCertificate(this.tlsConfig.it.value.value, sslMode))) {
      const v = verifyErrorToJs(sslError);
      this.failWithJsValue(v);
      return;
    }
    // A TLS 1.2 server can renegotiate. BoringSSL refuses another certificate then.
    if (this.state().kind !== PostgresHandshakePhaseKind.TlsHandshake) return;
    const socket = this.socket;
    const newSocketHandler = anySocketAsTls(socket);
    const ssl = newSocketHandler !== null ? newSocketHandlerSslMut(newSocketHandler, true) : null;
    const callback = this.checkServerIdentityCallback();
    if (callback !== null) {
      const hostname = sslConfigServerNameBytes(this.tlsConfig.it.value.value);
      const result = failureOf(() => serverIdentityCheck(callback, socket, ssl, hostname), ThrownJSValue);
      if (result instanceof ThrownJSValue) {
        const reason = result.error;
        this.failWithJsValue(reason);
        return;
      }
      if (this.state().kind !== PostgresHandshakePhaseKind.TlsHandshake) return;
    } else {
      const hostname = this.nativeIdentityHostname();
      if (hostname !== null && (hostname.length === 0 || !(ssl !== null && checkServerIdentity(ssl, hostname)))) {
        const v = verifyErrorToJs(sslError);
        this.failWithJsValue(v);
        return;
      }
    }
    this.start();
  }

  onDrain(): void {
    this.updateFlags(f => {
      f.value &= ~CONNECTION_FLAGS_HAS_BACKPRESSURE & 0xffff;
    });
    if (this.state().kind === PostgresHandshakePhaseKind.SslRequest) {
      this.requestTls();
      return;
    }
    this.drainInternal();
    this.onCopyDrain();
  }

  drainInternal(): void {
    using entered = eventLoopEnterScope(this.eventLoop());
    const hadRequests = this.hasRequests();
    this.flushData();
    if ((this.flags & CONNECTION_FLAGS_HAS_BACKPRESSURE) !== CONNECTION_FLAGS_HAS_BACKPRESSURE) {
      // no backpressure yet so pipeline more if possible and flush again
      this.advance();
      this.flushData();
    }
    // No reply is coming that would see to these.
    if (!this.hasRequests()) {
      if (hadRequests) resetConnectionTimeout(this, isBusy);
      this.updatePollRef();
    }
  }

  static onData(self: Pinned<RefPtr<PostgresSQLConnection>>, data: Bytes): void {
    // A server answers a CancelRequest by hanging up. This one is not to be talked to.
    if (self.value.state().kind === PostgresHandshakePhaseKind.CancelSent) {
      self.value.fail(letters("Connection closed"), AnyPostgresError.ConnectionClosed);
      return;
    }
    read(data);
    self.value.updateFlags(f => {
      f.value |= CONNECTION_FLAGS_IS_PROCESSING_DATA;
    });
    const entered = eventLoopEnterScope(self.value.eventLoop());
    let enteredLives = true;
    try {
      const result = failureOf(() => self.value.parse(data), ThrownAnyPostgresError);
      if (result instanceof ThrownAnyPostgresError) {
        const err = result.error;
        if (err !== AnyPostgresError.ShortRead) self.value.fail(letters("Failed to read data"), err);
      }
      PostgresSQLConnection.stopCancelledHead(self);
      self.value.flushCopyOut();
      self.value.notifyConnected();
      enteredLives = false;
      entered.drop();
      self.value.updatePollRef();
      self.value.updateFlags(f => {
        f.value &= ~CONNECTION_FLAGS_IS_PROCESSING_DATA & 0xffff;
      });
      if (self.value.isReady()) {
        resetConnectionTimeout(self.value, isBusy);
        return;
      }
      return;
    } finally {
      if (enteredLives) entered.drop();
    }
  }

  /** Handles what is buffered, then `data`. The rest is in `readBuffer`. */
  parse(data: Bytes): void {
    const buffer = pinned(OffsetByteList.default2());
    const slot = this.readBuffer;
    slot.swapWith(buffer);
    const cursor: Gc<Ref<usize>> = new Ref<usize>(0);
    const messageStart: Gc<Ref<usize>> = new Ref<usize>(0);
    let result: true | ThrownAnyPostgresError;
    if (buffer.remaining().length === 0) {
      const reader = new NewReader(new StackReader(data, new ToRef<usize>(cursor), new ToRef<usize>(messageStart)));
      const result2 = failureOf(() => this.readMessages(reader), ThrownAnyPostgresError);
      result = result2;
      if (result instanceof ThrownAnyPostgresError && result.error === AnyPostgresError.ShortRead) {
        buffer.write(data.subarray(messageStart.value));
        handleOom2(true);
      }
    } else {
      buffer.write(data);
      handleOom2(true);
      const reader = new NewReader(new StackReader(buffer.remaining(), new ToRef<usize>(cursor), new ToRef<usize>(messageStart)));
      const result2 = failureOf(() => this.readMessages(reader), ThrownAnyPostgresError);
      result = result2;
      buffer.consume(messageStart.value);
    }
    this.readBuffer.swapWith(buffer);
    if (result instanceof ThrownAnyPostgresError) throw result;
  }

  static socketOwnerOnOpen<SSL_ extends Exact<boolean>>(
    self: Pinned<RefPtr<PostgresSQLConnection>>,
    socket: InternalSocket,
    ssl: SSL_,
  ): void {
    try {
      self.value.onOpen(anySocketFrom(socket, ssl));
      return;
    } finally {
      self.drop(OfPostgresSQLConnection);
    }
  }

  static socketOwnerOnHandshake(
    self: Pinned<RefPtr<PostgresSQLConnection>>,
    given: InternalSocket,
    success: i32,
    sslError: UsBunVerifyErrorT,
  ): void {
    "use inline";
    try {
      self.value.onHandshake(success, sslError);
      return;
    } finally {
      self.drop(OfPostgresSQLConnection);
    }
  }

  static socketOwnerOnClose(self: Pinned<RefPtr<PostgresSQLConnection>>, given: InternalSocket, given2: i32): void {
    "use inline";
    try {
      self.value.onClose();
      return;
    } finally {
      self.drop(OfPostgresSQLConnection);
    }
  }

  static onEnd(self: Pinned<RefPtr<PostgresSQLConnection>>, given: InternalSocket): void {
    "use inline";
    try {
      self.value.onClose();
      return;
    } finally {
      self.drop(OfPostgresSQLConnection);
    }
  }

  static socketOwnerOnConnectError(self: Pinned<RefPtr<PostgresSQLConnection>>, given: InternalSocket, given2: i32): void {
    "use inline";
    try {
      self.value.onConnectError();
      return;
    } finally {
      self.drop(OfPostgresSQLConnection);
    }
  }

  static socketOwnerOnData(self: Pinned<RefPtr<PostgresSQLConnection>>, given: InternalSocket, data: Bytes): void {
    "use inline";
    try {
      PostgresSQLConnection.onData(self, data);
      return;
    } finally {
      self.drop(OfPostgresSQLConnection);
    }
  }

  static onWritable(self: Pinned<RefPtr<PostgresSQLConnection>>, given: InternalSocket): void {
    "use inline";
    try {
      self.value.onDrain();
      return;
    } finally {
      self.drop(OfPostgresSQLConnection);
    }
  }

  ref(): void {
    this.updateFlags(f => {
      f.value |= CONNECTION_FLAGS_KEEP_ALIVE_REQUESTED;
    });
    keepAliveRef(new ToPollRefOfPostgresSQLConnection(this));
    this.releaseWrapper();
  }

  flush(): void {
    registerAutoFlusher(this, registerAutoFlusherRun_PostgresSQLConnection2);
  }

  hold(): void {
    this.timers.owner = this;
    this.timers.setCheckedOut(true);
    if (this.isReady()) resetConnectionTimeout(this, isBusy);
  }

  unhold(): void {
    this.timers.owner = this;
    this.timers.setCheckedOut(false);
    if (this.isReady()) resetConnectionTimeout(this, isBusy);
    retireIfIdle_PostgresSQLConnection(this);
  }

  getInTransaction(): boolean {
    return this.pipeline.inTransaction();
  }

  getSasl(): boolean {
    return this.handshake.inSasl();
  }

  doClose(): void {
    const state = this.state();
    if (state.kind === PostgresHandshakePhaseKind.Ready) {
      // `onClose` fails it before this returns.
      this.closeSocket();
    } else if (state.kind !== PostgresHandshakePhaseKind.Closed) {
      this.fail(letters("Connection closed"), AnyPostgresError.ConnectionClosed);
    }
    unregisterAutoFlusher(this);
    this.abandonIncompleteRequest();
    this.writeBuffer.clearAndFree();
  }

  closeSocket(): void {
    const socket = this.socket;
    if (!anySocketIsClosed(socket)) {
      // event loop need to be alive to close the socket
      keepAliveRef(new ToPollRefOfPostgresSQLConnection(this));
      // will unref on socket close
      anySocketCloseNow(socket);
    }
  }

  cancelledError(hint: Bytes | null): JSValue {
    try {
      return createPostgresError(
        letters("Query cancelled"),
        new PostgresErrorOptions(
          /* code */ letters("ERR_POSTGRES_QUERY_CANCELLED"),
          /* errno */ null,
          /* detail */ null,
          hint,
          /* severity */ null,
          /* position */ null,
          /* internalPosition */ null,
          /* internalQuery */ null,
          /* where */ null,
          /* schema */ null,
          /* table */ null,
          /* column */ null,
          /* dataType */ null,
          /* constraint */ null,
          /* file */ null,
          /* line */ null,
          /* routine */ null,
        ),
      );
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      return jsGlobalObjectTakeError(e.error);
    }
  }

  static cancel(self: Pinned<RefPtr<PostgresSQLConnection>>, turn: Turn): void {
    const live = self.value.pipeline.live(turn);
    const request = live !== null ? live.clone(PostgresSQLQuery) : null;
    if (request === null) return;
    try {
      request.value.cancelCopy();
      const cancel2 = self.value.pipeline.cancel(turn);
      if (cancel2 === null) return;
      if (cancel2 !== null && cancel2.kind === OnCancelKind.Unqueued) {
        const entry = cancel2.value;
        self.value.endRejected(entry, self.value.cancelledError(null));
        // What waited behind it may not have to wait any more.
        self.value.advance();
        self.value.flushDataAndResetTimeout();
        self.value.updatePollRef();
        retireIfIdle_PostgresSQLConnection(self.value);
        return;
      }
      if (!(cancel2 !== null && cancel2.kind === OnCancelKind.InFlight)) unreachable();
      const mayRun = cancel2.mayRun;
      PostgresSQLConnection.stopCancelledHead(self);
      const running = self.value.pipeline.running(turn);
      // The backend answers the request that it is asked to stop with an error.
      if (mayRun && running !== null && running.isCancelling()) return;
      const hint = mayRun ? CANCELLED_ON_THE_WIRE : null;
      self.value.rejectInFlight(turn, self.value.cancelledError(hint));
      return;
    } finally {
      request.drop(PostgresSQLQuery);
    }
  }

  static stopCancelledHead(self: Pinned<RefPtr<PostgresSQLConnection>>): void {
    "use inline";
    const head = self.value.pipeline.toStop();
    if (head !== null && PostgresSQLConnection.sendCancelRequest(self, head)) self.value.pipeline.onCancelDialed();
  }

  /** A CancelRequest travels on a connection of its own. `false`: there is no way to ask now. */
  static sendCancelRequest(self: Pinned<RefPtr<PostgresSQLConnection>>, turn: Turn): boolean {
    if (self.value.backendKeyData === null) return false;
    const handshake = self.value.handshake;
    const socket = self.value.socket;
    if (anySocketSocket(socket).kind !== InternalSocketKind.Connected) return false;
    // The address of the peer: its name can resolve to another server by now.
    const hostname = zeros(46);
    let hostnameLen: usize = 0;
    let port: i32 = 0;
    if (handshake.strings.path().length === 0) {
      const address = zeros(16);
      let peer: Bytes | null;
      let peerPort: u16 | null;
      if (socket.kind === AnySocketKind.SocketTcp) {
        const tcp = socket.value;
        peer = newSocketHandlerRemoteAddress(tcp, address);
        peerPort = newSocketHandlerRemotePort(tcp);
      } else {
        const tls = socket.value;
        peer = newSocketHandlerRemoteAddress(tls, address);
        peerPort = newSocketHandlerRemotePort(tls);
      }
      if (!(peer !== null && peerPort !== null)) return false;
      let ip: IpAddr;
      if (peer.length === 4) {
        const a = peer[0];
        const b = peer[1];
        const c = peer[2];
        const d = peer[3];
        ip = { kind: IpAddrKind.V4, value: swapped32(load32(fourBytes(a, b, c, d), 0)) };
      } else if (peer.length === 16) {
        const v = kept(peer);
        let sum: Wide = new Wide(0n, 0n);
        for (const item of v) sum = sum.shl(8).or(new Wide(u64(item), 0n));
        ip = { kind: IpAddrKind.V6, value: sum };
      } else {
        return false;
      }
      let unwritten = hostname;
      const formatter = new Formatter();
      const x = ip.kind === IpAddrKind.V4 ? ipv4AddrFmt(ip.value, formatter) : ipv6AddrFmt(ip.value, formatter);
      const bytes = bytesOf(formatter.text);
      const fits = Math.min(bytes.length, unwritten.length);
      unwritten.set(bytes.subarray(0, fits));
      unwritten = unwritten.subarray(fits);
      if (fits !== bytes.length) return false;
      const unwritten2 = unwritten.length;
      hostnameLen = 46 - unwritten2;
      port = peerPort;
    }
    virtualMachineUwsLoop(self.value.autoFlushVm());
    const path = ConnectionStrings.new(NOTHING, NOTHING, NOTHING, NOTHING, NOTHING, handshake.strings.path());
    const secure = self.value.secure;
    const tlsConfig = Rc.another(self.value.tlsConfig.it);
    const mode = handshake.sslMode;
    let sslMode: SSLMode;
    if (socket.kind === AnySocketKind.SocketTcp) {
      // Encrypted exactly when this session is, whatever `prefer` would allow.
      sslMode = SSLMode.Disable;
    } else if (socket.kind === AnySocketKind.SocketTls && mode === SSLMode.Prefer) {
      sslMode = SSLMode.Require;
    } else {
      if (socket.kind !== AnySocketKind.SocketTls) unreachable();
      sslMode = mode;
    }
    const channelBinding = handshake.channelBinding;
    let connectionTimeoutMs: u32;
    if (self.value.timers.connectionTimeoutMs === 0) {
      connectionTimeoutMs = CANCEL_REQUEST_TIMEOUT_MS;
    } else {
      const session = self.value.timers.connectionTimeoutMs;
      connectionTimeoutMs = Math.min(session, CANCEL_REQUEST_TIMEOUT_MS);
    }
    return (
      open(
        new ConnectParams(
          hostname.subarray(0, hostnameLen),
          /* port */ port,
          /* strings */ path.moved(),
          secure,
          tlsConfig,
          sslMode,
          channelBinding,
          /* idleTimeoutMs */ 0,
          connectionTimeoutMs,
          /* maxLifetimeMs */ 0,
          /* useUnnamedPreparedStatements */ false,
          /* onConnect */ JSVALUE_ZERO,
          /* onClose */ JSVALUE_ZERO,
          /* onRetire */ null,
          /* columnTransform */ null,
          self.value.checkServerIdentityCallback(),
          /* cancel */ new Seat(self.clone(OfPostgresSQLConnection), turn),
        ),
      ) !== null
    );
  }

  /** `asked`: the CancelRequest for `turn` went out, and the server has dealt with it. */
  static onCancelConnectionClosed(self: Pinned<RefPtr<PostgresSQLConnection>>, turn: Turn, asked: boolean): void {
    self.value.pipeline.onCancelEnded();
    if (!self.value.isReady()) return;
    if (!asked && self.value.pipeline.running(turn) !== null)
      self.value.rejectInFlight(turn, self.value.cancelledError(CANCELLED_ON_THE_WIRE));
    PostgresSQLConnection.stopCancelledHead(self);
    self.value.drainInternal();
    resetConnectionTimeout(self.value, isBusy);
    self.value.updatePollRef();
    retireIfIdle_PostgresSQLConnection(self.value);
  }

  /** What a request rejects with for a row the client cannot decode. `Err`: the VM is stopping. */
  undecodableRowError(err: AnyPostgresError): JSValue {
    "use inline";
    if (jsGlobalObjectHasPendingTerminationException()) throw new ThrownAnyPostgresError(err);
    return postgresErrorToJsWithHint(letters("Failed to read data"), THE_QUERY_MAY, err);
  }

  static enqueue(
    self: Pinned<RefPtr<PostgresSQLConnection>>,
    request: Pinned<RefPtr<PostgresSQLQuery>>,
    types: Lasting<(u32 | null)[]>,
    protocol: Protocol,
  ): Seat {
    let statement: Pinned<RefPtr<Pinned<Statement>>>;
    if (protocol.kind === ProtocolKind.Extended && self.value.namesStatements()) {
      const cache = self.value.statements;
      statement = cache.getOrAdd(utf8BytesSlice(request.value.query.toUtf8()), types);
    } else {
      statement = Statement.new(null, declared(types), jsCellDefault(Columns.default2));
    }
    let statementLives = true;
    try {
      const request2 = request.clone(PostgresSQLQuery);
      let request2Lives = true;
      try {
        const session = self.clone(OfPostgresSQLConnection);
        const it = self.value.pipeline;
        request2Lives = false;
        statementLives = false;
        return new Seat(session, it.push(request2, statement, protocol));
      } finally {
        if (request2Lives) request2.drop(PostgresSQLQuery);
      }
    } finally {
      if (statementLives) statement.drop(Statement);
    }
  }

  rejectInFlight(turn: Turn, error: JSValue): void {
    const reject = this.pipeline.reject(turn);
    const request = reject !== null ? reject.clone(PostgresSQLQuery) : null;
    if (request !== null) PostgresSQLQuery.reject(request, error);
  }

  /** The error that the server ended it with comes before `error`. */
  endRejected(entry: Pinned<Entry>, error: JSValue | null): void {
    let entryPartLives = true;
    let entryLives = true;
    try {
      const kept = entry.keepsError() ? entry.request.value.keptError() : undefined;
      entryLives = false;
      const request = entry.intoRequest();
      let requestLives = true;
      try {
        request.value.leaveQueue();
        const x = kept !== undefined ? kept : null;
        const error2 = x ?? error;
        if (error2 !== null) {
          requestLives = false;
          PostgresSQLQuery.reject(request, error2);
          return;
        }
        return;
      } finally {
        if (requestLives) request.drop(PostgresSQLQuery);
      }
    } finally {
      if (entryLives) {
        if (entryPartLives) entry.request.drop(PostgresSQLQuery);
        entry.statement.drop(Statement);
      }
    }
  }

  rejectUnwritten(turn: Turn, error: JSValue | null): void {
    const entry = this.pipeline.unqueue(turn);
    if (entry !== null) this.endRejected(entry, error);
  }

  /** A message that was not written to its end is in the buffer: the stream cannot go on. */
  failWrite(err: AnyPostgresError): boolean {
    "use inline";
    this.fail(letters("Failed to write query"), err);
    return false;
  }

  /** `false`: user code ran, or threw and the request is rejected. What was read before is stale. */
  stage(request: PostgresSQLQuery, turn: Turn, values: JSValue, statement: Pinned<Statement>): boolean {
    const old = request.staged;
    request.staged = true;
    if (old) return true;
    // `process.exit()` in that code still sends what is in the write buffer.
    registerAutoFlusher(this, registerAutoFlusherRun_PostgresSQLConnection2);
    const replaced = caught(() => stageParameters(values, statement), ThrownJsError);
    if (!(replaced instanceof ThrownJsError)) return !replaced;
    const err = replaced.error;
    const error = jsGlobalObjectTakeException(err);
    this.rejectUnwritten(turn, error);
    return false;
  }

  /** The only place that writes a request. */
  advance(): void {
    if (this.writer.kind !== WriterKind.Idle) return;
    this.writer = { kind: WriterKind.Advancing } as Writer;
    while (this.isReady() && (this.flags & CONNECTION_FLAGS_HAS_BACKPRESSURE) !== CONNECTION_FLAGS_HAS_BACKPRESSURE && this.writeNext()) {}
    if (this.writer.kind === WriterKind.Advancing) this.writer = { kind: WriterKind.Idle } as Writer;
  }

  /** `false`: the first unwritten request has to wait. */
  writeNext(): boolean {
    const buffered = this.writeBuffer.len();
    const entry = this.pipeline.next(buffered);
    if (entry === null) return false;
    const [next, step] = entry;
    // User code can end the request while its parameters are converted.
    const request = next.request.clone(PostgresSQLQuery);
    const statement = next.statement.clone(Statement);
    try {
      try {
        const turn = next.turn;
        const thisValue = jsRefTryGet(request.value.thisValue);
        if (!(step !== null && thisValue !== null)) {
          const postgresSqlStatementError = statement.value.failure();
          const failure = postgresSqlStatementError !== null ? errorToJs(postgresSqlStatementError) : null;
          this.rejectUnwritten(turn, failure);
          return true;
        }
        const values = jsPostgresSQLQueryBindingGetCached(thisValue) ?? JSValue.default();
        const step2 = step;
        if (
          (step2.kind === StepKind.Bind || (step2.kind === StepKind.Parse && step2.bind)) &&
          !this.stage(request.value, turn, values, statement.value)
        )
          return true;
        if (step.kind === StepKind.Parse) {
          // The Sync that follows the Parse covers the Close.
          for (;;) {
            const evicted = this.statements.evict();
            if (evicted === null) break;
            let evictedLives = true;
            try {
              let result: true | ThrownAnyPostgresError;
              try {
                this.write_2(out => {
                  closeStatement(out, evicted.value.name);
                });
                result = true;
              } catch (e) {
                if (!(e instanceof ThrownAnyPostgresError)) throw e;
                result = e;
              }
            } finally {
              if (evictedLives) evicted.drop(Statement);
            }
          }
        }
        const start = this.write<usize>(out => out.length);
        this.writer = { kind: WriterKind.Encoding, start } as Writer;
        const result = failureOf(() => this.encode(request.value, statement.value, values, step), ThrownAnyPostgresError);
        if (!(result instanceof ThrownAnyPostgresError)) {
          this.writer = { kind: WriterKind.Advancing } as Writer;
          if (!this.pipeline.wrote(turn, step)) {
            this.write_2(out => {
              out.truncate(start);
            });
          }
          return true;
        }
        if (result instanceof ThrownAnyPostgresError && result.error === AnyPostgresError.ConnectionClosed) {
          const err = result.error;
          if (!this.pipeline.hasWritten()) this.fail(letters("Connection closed"), err);
          return false;
        }
        if (!(result instanceof ThrownAnyPostgresError)) unreachable();
        const err = result.error;
        return this.failWrite(err);
      } finally {
        statement.drop(Statement);
      }
    } finally {
      request.drop(PostgresSQLQuery);
    }
  }

  encode(request: PostgresSQLQuery, statement: Pinned<Statement>, values: JSValue, step: Step): void {
    const parse = (out: Pinned<Buf>): void => {
      const query = request.query.toUtf8();
      postgresFrontendParse(out, statement.name, utf8BytesSlice(query), statement.declared);
    };
    let formats: ResultFormats;
    switch (step.kind) {
      case StepKind.Query:
        // Alone: a Sync elicits a second ReadyForQuery, a Flush stops the server's idle timers.
        this.write_2(out => {
          postgresFrontendQuery(out, utf8BytesSlice(request.query.toUtf8()));
        });
        return;
      case StepKind.Parse: {
        const { close, bind } = step;
        this.write_2(out => {
          if (close) closeStatement(out, statement.name);
          parse(out);
          describeStatement(out, statement.name);
        });
        if (!bind) {
          this.write_2(out => {
            out.add(SYNC);
          });
          return;
        }
        formats = ResultFormats.Text;
        break;
      }
      case StepKind.Bind:
        if (!statement.isNamed()) {
          // PgBouncer in transaction mode may give this batch to another backend.
          this.write_2(parse);
          // A statement without parameters is prepared before its RowDescription arrives.
          formats = ResultFormats.Text;
          break;
        }
        if (statement.columns.fields.length === 0) {
          formats = ResultFormats.Text;
          break;
        }
        if (request.resultMode === SQLQueryResultMode.Raw) formats = ResultFormats.Raw;
        else formats = ResultFormats.Decodable;
        break;
    }
    request.formats = formats;
    bindAndExecute(this, statement, values, formats);
  }

  /** How long they are */
  readPlainRows(all: Bytes): usize {
    const executed = caught(() => this.executed(), ThrownAnyPostgresError);
    if (executed instanceof ThrownAnyPostgresError || executed === null) return 0;
    const request = parentRefGet(executed[0]);
    const columns = parentRefGet(executed[1]).columns;
    const thisValue = jsRefTryGet(request.thisValue);
    const into = thisValue !== null ? jsPostgresSQLQueryPendingValueGetCached(thisValue) : null;
    if (into === null) return 0;
    const mode = request.resultMode;
    const formats = request.formats;
    const hasBigInts = request.bigint_;
    let like: Any = EMPTY;
    if (mode === SQLQueryResultMode.Objects) {
      columns.buildStructure(jsRefTryGet(this.jsValue) ?? JSValue.default());
      const found = pattern(columns.structure.jsValue(), columns.flags);
      if (found === null) return 0;
      like = jsValueAny(found);
    }
    const fields = columns.fields;
    const kinds = pinned(new Buf(fields.length));
    const each = fields.all();
    for (const field of each) {
      const tag = tagFromOid(field.typeOid);
      const isBinary = field.binary || tagIsBinaryIn(tag, formats);
      kinds.push(cellOfPostgres(tag, isBinary, request.resultMode === SQLQueryResultMode.Raw, tagArrayElement(tag) !== null, hasBigInts));
    }
    return postgresRows(all, kinds.bytes(), like, jsValueAny(into), (column, bytes) => {
      const field = fields.room[column];
      const tag = tagFromOid(field.typeOid);
      const cell = caught(
        () => (field.binary || tagIsBinaryIn(tag, formats) ? fromBinary(tag, bytes) : fromText(hasBigInts, tag, bytes)),
        ThrownAnyPostgresError,
      );
      return cell instanceof ThrownAnyPostgresError ? EMPTY : valueIfAny(cell);
    });
  }

  readMessages(reader: NewReader): void {
    if (this.state().kind === PostgresHandshakePhaseKind.SslRequest) {
      // The one byte without a frame. What follows it is not a reply to anything, and is dropped.
      const reply = reader.int<u8, 1>(u8SIZE, u8FromBeSlice);
      const result = caught(() => this.handshake.onSslReply(reply), ThrownRefusal);
      if (!(result instanceof ThrownRefusal) && result) {
        this.setupTls();
      } else if (!(result instanceof ThrownRefusal) && !result) {
        this.start();
      } else {
        if (!(result instanceof ThrownRefusal)) unreachable();
        const refusal = result.error;
        this.refuse(refusal);
      }
      return;
    }
    // A handler can `fail()` and user code can close: the rest of the read is dropped.
    while (!this.isClosed()) {
      if (reader.peek().length > 0 && reader.peek()[0] === ch("D")) reader.skip(this.readPlainRows(reader.peek()));
      reader.markMessageStart();
      const c = reader.int<u8, 1>(u8SIZE, u8FromBeSlice);
      const [before, length]: [usize, usize] = reader.peekLength();
      const after = before - length;
      if (c !== ch("A")) {
        this.onMessage(c, reader);
      } else {
        const notification = NotificationResponse.decodeInternal(reader);
        if (reader.peek().length === after) this.onNotification(notification);
      }
      // libpq: "message contents do not agree with length in message".
      if (reader.peek().length !== after && !this.isClosed()) throw new ThrownAnyPostgresError(AnyPostgresError.InvalidMessage);
    }
  }

  onMessage(c: u8, reader: NewReader): void {
    switch (c) {
      case ch("D"):
        this.onDataRow(reader);
        break;
      case ch("d"): {
        const upcoming = reader.peek().length;
        this.onCopyData(reader.body(), upcoming);
        break;
      }
      case ch("S"):
        ParameterStatus.decodeInternal(reader);
        break;
      case ch("Z"):
        this.onReadyForQuery(reader);
        break;
      case ch("C"): {
        const executed = this.executed();
        if (executed === null) {
          reader.skipMessage();
          return;
        }
        const [, statement, turn] = executed;
        const cmd = CommandComplete.decodeInternal(reader);
        this.onResult(parentRefGet(statement), turn, cmd.commandTag);
        break;
      }
      case ch("I"): {
        reader.eatMessage(EMPTY_QUERY_RESPONSE);
        const executed = this.executed();
        if (executed !== null) {
          const [, statement, turn] = executed;
          this.onResult(parentRefGet(statement), turn, NOTHING);
        }
        break;
      }
      case ch("1"):
        reader.eatMessage(PARSE_COMPLETE);
        this.pipeline.onParseComplete();
        break;
      case ch("2"):
        reader.eatMessage(BIND_COMPLETE);
        this.pipeline.onBindComplete();
        break;
      case ch("n"):
        reader.eatMessage(NO_DATA);
        this.pipeline.onBindComplete();
        break;
      case ch("3"):
        reader.eatMessage(CLOSE_COMPLETE);
        break;
      case ch("t"): {
        const types = ParameterDescription.decodeInternal(reader).parameters;
        this.pipeline.onParameterDescription(types);
        break;
      }
      case ch("T"):
        this.onRowDescription(reader);
        break;
      case ch("R"): {
        const body = reader.body();
        const socket = this.socket;
        const tls = anySocketAsTls(socket);
        const tls2 = tls !== null ? newSocketHandlerSslMut(tls, true) : null;
        let replied: boolean | ThrownRefusal;
        try {
          replied = this.write<boolean>(out => {
            return this.handshake.authenticate(body, tls2, out);
          });
        } catch (e) {
          if (!(e instanceof ThrownRefusal)) throw e;
          replied = e;
        }
        if (!(replied instanceof ThrownRefusal) && replied) {
          this.flushData();
        } else if (!(!(replied instanceof ThrownRefusal) && !replied)) {
          if (!(replied instanceof ThrownRefusal)) unreachable();
          const refusal = replied.error;
          this.refuse(refusal);
        }
        break;
      }
      case ch("K"):
        this.backendKeyData = BackendKeyData.decodeInternal(reader);
        break;
      case ch("E"):
        this.onErrorResponse(ErrorResponse.decodeInternal(reader));
        break;
      case ch("N"):
        ErrorResponse.decodeInternal(reader);
        break;
      case ch("G"):
      case ch("H"):
        reader.skipMessage();
        this.onCopyResponse(c === ch("G"));
        break;
      case ch("c"):
        reader.skipMessage();
        this.onCopyDone();
        break;
      case ch("W"):
        this.fail(letters("Streaming replication is not supported"), AnyPostgresError.CopyNotSupported);
        break;
      default:
        reader.skipMessage();
    }
  }

  /** Without a lifetime, so that the queue can change while the caller holds them. */
  executed(): [PostgresSQLQuery, Pinned<Statement>, Turn] | null {
    "use inline";
    const head = this.pipeline.executed();
    return head !== null ? [parentRefFrom(head.request.value), parentRefFrom(head.statement.value), head.turn] : null;
  }

  onDataRow(reader: NewReader): void {
    const executed = this.executed();
    if (executed === null) {
      reader.skipMessage();
      return;
    }
    const [request, statement, turn] = executed;
    const postgressqlquery = parentRefGet(request);
    const resultMode = postgressqlquery.resultMode;
    const objects = resultMode === SQLQueryResultMode.Objects;
    if (objects) {
      const owner = jsRefTryGet(this.jsValue) ?? JSValue.default();
      const columns = parentRefGet(statement).columns;
      columns.buildStructure(owner);
    }
    const columns = parentRefGet(statement).columns;
    const structure = objects ? columns.structure : null;
    const postgressqlquery2 = parentRefGet(request);
    const putter = pinned(
      new Putter(
        /* list */ new Vec<Pinned<SQLDataCell>>(560),
        columns.fields.all(),
        postgressqlquery2.formats,
        parentRefGet(request).bigint_,
      ),
    );
    putter.list.reserve(columns.fields.length);
    // Tells a cell the client cannot decode from a framing error of `decode` itself.
    let cellFailed: boolean = false;
    let decodeResult: true | ThrownAnyPostgresError;
    if (resultMode === SQLQueryResultMode.Raw) {
      decodeResult = failureOf(() => decode(true, reader, (given, i, b) => putter.putRaw(i, b)), ThrownAnyPostgresError);
    } else {
      try {
        decode(true, reader, (given, i, b) => {
          try {
            return putter.put(i, b);
          } catch (e) {
            if (!(e instanceof ThrownAnyPostgresError)) throw e;
            cellFailed = true;
            throw new ThrownAnyPostgresError(e.error);
          }
        });
        decodeResult = true;
      } catch (e) {
        if (!(e instanceof ThrownAnyPostgresError)) throw e;
        decodeResult = e;
      }
    }
    if (decodeResult instanceof ThrownAnyPostgresError) {
      const err = decodeResult.error;
      if (!cellFailed) throw new ThrownAnyPostgresError(err);
      this.rejectInFlight(turn, this.undecodableRowError(err));
      return;
    }
    const postgressqlquery3 = parentRefGet(request);
    const thisValue = jsRefTryGet(postgressqlquery3.thisValue);
    if (thisValue === null) throw new ThrownAnyPostgresError(AnyPostgresError.ExpectedRequest);
    const pendingValue = jsPostgresSQLQueryPendingValueGetCached(thisValue) ?? JSValue.default();
    let jsValue: JSValue | ThrownAnyPostgresError;
    try {
      const x = structure !== null ? structure.jsValue() : null;
      jsValue = putter.toJs(pendingValue, x ?? JSVALUE_UNDEFINED, columns.flags, resultMode, structure);
    } catch (e) {
      if (!(e instanceof ThrownAnyPostgresError)) throw e;
      jsValue = e;
    }
    if (!(jsValue instanceof ThrownAnyPostgresError) && pendingValue.isEmpty()) {
      jsPostgresSQLQueryPendingValueSetCached(thisValue, jsValue);
    } else if (!!(jsValue instanceof ThrownAnyPostgresError)) {
      if (!(jsValue instanceof ThrownAnyPostgresError)) unreachable();
      const err = jsValue.error;
      this.rejectInFlight(turn, this.undecodableRowError(err));
    }
  }

  onResult(statement: Pinned<Statement>, turn: Turn, tag: Bytes): void {
    const request = this.pipeline.onResult().clone(PostgresSQLQuery);
    try {
      const result = failureOf(() => PostgresSQLQuery.onResult(request, tag, statement), ThrownJsError);
      if (result instanceof ThrownJsError) {
        const err = result.error;
        this.rejectInFlight(turn, jsGlobalObjectTakeException(err));
      }
      return;
    } finally {
      request.drop(PostgresSQLQuery);
    }
  }

  onReadyForQuery(reader: NewReader): void {
    const status = ReadyForQuery.decodeInternal(reader).transactionStatus;
    if (this.handshake.onReadyForQuery()) keepAliveUnref(new ToPollRefOfPostgresSQLConnection(this));
    const entry = this.pipeline.onReadyForQuery(status);
    if (entry !== null && entry.isRejected()) {
      this.endRejected(entry, null);
    } else if (entry !== null) {
      let entryLives = true;
      try {
        const request = entry.request;
        request.value.leaveQueue();
        const result = failureOf(() => PostgresSQLQuery.onResult(request, NOTHING, null), ThrownJsError);
        if (result instanceof ThrownJsError) {
          const err = result.error;
          const err2 = jsGlobalObjectTakeException(err);
          entryLives = false;
          PostgresSQLQuery.reject(entry.intoRequest(), err2);
        }
      } finally {
        if (entryLives) dropPipelineEntryRefPtrPostgresSQLQueryPostgresSqlStat25ve98(entry);
      }
    }
    this.advance();
    retireIfIdle_PostgresSQLConnection(this);
    registerAutoFlusher(this, registerAutoFlusherRun_PostgresSQLConnection2);
  }

  onRowDescription(reader: NewReader): void {
    const fields = RowDescription.decodeInternal(reader).fields;
    this.pipeline.onRowDescription();
    const head = this.pipeline.head();
    // The transform threw at an earlier result of this simple query.
    if (head.statement.value.failure() !== null) return;
    const statement = head.statement.clone(Statement);
    let statementLives = true;
    try {
      const thisValue = jsRefTryGet(this.jsValue);
      const transform = thisValue !== null ? jsPostgresSQLConnectionColumnTransformGetCached(thisValue) : null;
      if (transform !== null) {
        // User code: it can close the connection or start a query.
        const turn = head.turn;
        for (const field of fields) {
          const renamed = caught(() => transformName(transform, columnNameToJs(field.nameOrIndex)), ThrownJsError);
          if (!(renamed instanceof ThrownJsError)) {
            field.nameOrIndex = renamed;
          } else {
            if (renamed instanceof ThrownJsError && renamed.error === JsError.Thrown) {
              const err = jsGlobalObjectTakeException(renamed.error);
              statement.value.fail({ kind: ErrorKind.Thrown, value: Strong.create(err) });
              this.statements.discard(statement.value);
              this.rejectInFlight(turn, err);
              return;
            }
            if (!(renamed instanceof ThrownJsError)) unreachable();
            throw new ThrownAnyPostgresError(jsErrorToPostgres(renamed.error));
          }
          if (!this.isReady()) return;
        }
      }
      const value = pinned(new Columns(vecOf(fields), CachedStructure.default2().moved(), internalBitFlagsDefault()));
      statement.value.columns.swapWith(value);
      return;
    } finally {
      if (statementLives) statement.drop(Statement);
    }
  }

  onErrorResponse(err: ErrorResponse): void {
    const jsErr = toJs(err);
    if (!this.isReady() || err.isFatal()) {
      this.failWithJsValue(jsErr);
      return;
    }
    const kind = err.kind();
    const err2: PostgresSqlStatementError = { kind: ErrorKind.Protocol, value: err };
    const replace = (head: Pinned<Entry>): Pinned<RefPtr<Pinned<Statement>>> => {
      const query = head.request.value.query.toUtf8();
      const cache = this.statements;
      return cache.replace(utf8BytesSlice(query), head.statement.value);
    };
    const f = (it: Pinned<Pipeline>): [Pinned<RefPtr<PostgresSQLQuery>>, Pinned<RefPtr<Pinned<Statement>>>, Turn, OnError] | null => {
      const onError = it.onError(kind, err2, replace);
      if (onError === null) return null;
      const [head, outcome] = onError;
      return [head.request.clone(PostgresSQLQuery), head.statement.clone(Statement), head.turn, outcome];
    };
    const refPtr = f(this.pipeline);
    if (refPtr === null) {
      this.failWithJsValue(jsErr);
      return;
    }
    const [request, statement, turn, outcome] = refPtr;
    try {
      let statementLives = true;
      try {
        switch (outcome.kind) {
          case OnErrorKind.Retry:
            if (!outcome.cancelled) return;
            if (outcome.cancelled as boolean) {
              this.rejectInFlight(turn, this.cancelledError(null));
              return;
            }
            unreachable();
          case OnErrorKind.Fail: {
            const { keepError, cached } = outcome;
            const cache = this.statements;
            switch (cached) {
              case Cached.Keep:
                break;
              case Cached.Forget:
                cache.remove(statement.value);
                break;
              default:
                cache.discard(statement.value);
                break;
            }
            if (keepError) {
              request.value.keepError(jsErr);
              return;
            }
            return;
          }
        }
        unreachable();
      } finally {
        if (statementLives) statement.drop(Statement);
      }
      unreachable();
    } finally {
      request.drop(PostgresSQLQuery);
    }
    unreachable();
  }

  channelNameJs(channel: Bytes): JSValue {
    const entry = this.channelNames.all().find(item => isSame(item.bytes, channel)) ?? null;
    if (entry !== null) return entry.js.get();
    const js = via_jsErrorToPostgres_ThrownJsError(() => createUtf8ForJs(channel));
    if (this.channelNames.length < POSTGRES_SQLCONNECTION_MAX_INTERNED_CHANNELS) {
      const names = this.channelNames;
      names.push(new InternedChannel(kept(channel), Strong.create(js)));
    }
    return js;
  }

  /**
   * A conversion the VM cut short (OOM, a worker's termination) is this connection's
   * failure like any other in [`onData`]: `JSError` takes the pending exception.
   */
  onNotification(notification: NotificationResponse): void {
    const thisValue = jsRefTryGet(this.jsValue);
    if (thisValue === null) return;
    const callback = onnotificationGetCached(thisValue);
    if (callback === null) return;
    const channelJs = this.channelNameJs(notification.channel);
    const payloadJs = via_jsErrorToPostgres_ThrownJsError(() => createUtf8ForJs(notification.payload));
    runCallback(callback, [channelJs, payloadJs]);
  }
}

class InternedChannel implements Value {
  constructor(
    readonly bytes: Bytes,
    readonly js: Pinned<Strong>,
  ) {}
}

const enum WriterKind {
  Idle,
  /** A query that user code starts now is written by the `advance()` that is running. */
  Advancing,
  /** The request at the end of the write buffer is not complete. */
  Encoding,
  /** That request was dropped. The server answers those ahead of it and hangs up. */
  Terminated,
}
type Writer =
  | { readonly kind: WriterKind.Idle }
  | { readonly kind: WriterKind.Advancing }
  | { readonly kind: WriterKind.Encoding; readonly start: usize }
  | { readonly kind: WriterKind.Terminated };

export function createConnection(
  hostname: Bytes,
  port: number,
  username: Bytes,
  password: Bytes,
  database: Bytes,
  sslMode: u8,
  tls: JSValue,
  query: Bytes,
  path: Bytes,
  onConnected: JSValue,
  onDisconnected: JSValue,
  idleTimeout: number,
  connectionTimeout: number,
  maxLifetime: number,
  useUnnamedPreparedStatements: boolean,
  given: JSValue,
  onRetire: JSValue | null,
  given2: JSValue,
  channelBinding: u8,
  columnTransform: JSValue | null,
  scramPassword: Bytes,
): JSValue {
  const vm = bunVm();
  const port2 = i32OfFloat(port);
  // The connection is the calling script's.
  virtualMachineContextOfCaller(bunVm());
  const args = ConnectionCtorArgs.parse(hostname, sslMode, tls, idleTimeout, connectionTimeout, maxLifetime);
  if (args === null) return JSVALUE_ZERO;
  const { secure, tlsConfig } = args;
  // Next to `rejectUnauthorized: false` it is not asked, as in Node.
  const callback = callbackOf(tls);
  const checkServerIdentity = callback !== null && verifiesCertificate(tlsConfig, args.sslMode) ? callback : null;
  // Reject null bytes in connection parameters to prevent Postgres startup
  // message parameter injection (null bytes act as field terminators in the
  // wire protocol's key\0value\0 format).
  const all: Lasting<[Bytes, Bytes][]> = [
    [username, letters("username")],
    [password, letters("password")],
    [database, letters("database")],
    [path, letters("path")],
  ];
  for (const [entry, name] of all) {
    if (entry.length !== 0 && containsChar(entry, 0)) {
      throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments(`${asUtf8(name)} must not contain null bytes`));
    }
  }
  virtualMachineUwsLoop(vm);
  const open2 = open(
    new ConnectParams(
      hostname,
      port2,
      ConnectionStrings.new(username, password, scramPassword, database, query, path).moved(),
      secure,
      Rc.of<Pinned<SSLConfig> | null, Gc<Ref<Pinned<SSLConfig> | null>>>(boxed(tlsConfig)),
      args.sslMode,
      at3(CHANNEL_BINDING_ALL, channelBinding),
      args.idleTimeoutMs,
      args.connectionTimeoutMs,
      args.maxLifetimeMs,
      useUnnamedPreparedStatements,
      onConnected,
      /* onClose */ onDisconnected,
      onRetire,
      columnTransform,
      checkServerIdentity,
      /* cancel */ null,
    ),
  );
  if (open2 === null)
    throw new ThrownJsError(jsGlobalObjectThrowValue(postgresErrorToJs(letters("Failed to connect"), AnyPostgresError.ConnectionRefused)));
  return open2;
}

class ConnectParams implements Value {
  constructor(
    /** Dialed when the path of `strings` is empty. */
    readonly hostname: Bytes,
    readonly port: i32,
    readonly strings: Inline<Pinned<ConnectionStrings>>,
    readonly secure: Secrets | null,
    readonly tlsConfig: Pinned<Rc<Pinned<SSLConfig> | null, Gc<Ref<Pinned<SSLConfig> | null>>>>,
    readonly sslMode: SSLMode,
    readonly channelBinding: ChannelBinding,
    readonly idleTimeoutMs: u32,
    readonly connectionTimeoutMs: u32,
    readonly maxLifetimeMs: u32,
    readonly useUnnamedPreparedStatements: boolean,
    readonly onConnect: JSValue,
    readonly onClose: JSValue,
    readonly onRetire: JSValue | null,
    readonly columnTransform: JSValue | null,
    readonly checkServerIdentity: JSValue | null,
    readonly cancel: Seat | null,
  ) {}
}

/** A request in the queue of `session`. */
export class Seat implements Value {
  constructor(
    readonly session: Pinned<RefPtr<PostgresSQLConnection>>,
    readonly turn: Turn,
  ) {}

  clone(): Seat {
    return new Seat(this.session.clone(OfPostgresSQLConnection), this.turn);
  }

  cancel(): void {
    PostgresSQLConnection.cancel(this.session, this.turn);
  }

  /** `null`: the backend has gone on to another request. */
  cancelRequest(): Bytes | null {
    const session = this.session.value;
    if (session.isReady() && session.pipeline.running(this.turn) === null) return null;
    const backendKeyData = session.backendKeyData;
    if (backendKeyData === null) return null;
    return backendKeyData.cancelRequest();
  }
}

function open(params: Pinned<ConnectParams>): JSValue | null {
  let paramsPartLives = true;
  try {
    const carriesCancelRequest = params.cancel !== null;
    const socket = anySocketDefault();
    const x = newJsCell<Pinned<Handshake>>(Handshake.new(params.strings, params.sslMode, params.channelBinding));
    const x2 = Pipeline.new(!params.useUnnamedPreparedStatements && BUN_FEATURE_FLAG_DISABLE_SQL_AUTO_PIPELINING.get() !== true);
    const x3 = newJsCell<Pinned<OffsetByteList>>(OffsetByteList.default2());
    const x4 = newJsCell<Pinned<OffsetByteList>>(OffsetByteList.default2());
    const writer: Writer = { kind: WriterKind.Idle };
    const globalObject = BackRef2.new();
    const vm = BackRef.new(virtualMachineGet());
    const x5 = newJsCell_PostgresSqlStatementStatementCache(StatementCache.default());
    const jsValue = newJsCell<JsRef>(jsRefEmpty());
    paramsPartLives = false;
    const this_ = RefPtr.newPostgresSQLConnection(
      new PostgresSQLConnection(
        socket,
        /* refCount */ 1,
        /* handshake */ x.moved(),
        /* pipeline */ x2.moved(),
        /* writeBuffer */ x3.moved(),
        /* readBuffer */ x4.moved(),
        writer,
        /* pollRef */ Status.Inactive,
        globalObject,
        vm,
        /* statements */ x5.moved(),
        jsValue,
        /* backendKeyData */ null,
        params.cancel,
        params.secure,
        params.tlsConfig,
        params.useUnnamedPreparedStatements ? CONNECTION_FLAGS_USE_UNNAMED_PREPARED_STATEMENTS : 0,
        ConnectionTimers.new(
          params.idleTimeoutMs,
          params.connectionTimeoutMs,
          params.maxLifetimeMs,
          Tag.PostgresSQLConnectionTimeout,
          Tag.PostgresSQLConnectionMaxLifetime,
        ),
        /* autoFlushRegistered */ false,
        /* channelNames */ newJsCell2<Pinned<Vec<InternedChannel>>>(new Vec<InternedChannel>()),
        /* copyOut */ newJsCell2<Pinned<Buf>>(new Buf()),
      ),
    );
    let thisLives = true;
    try {
      const path = this_.value.handshake.strings.path();
      const target: ConnectTarget =
        path.length === 0
          ? { kind: ConnectTargetKind.Host, first: params.hostname, second: params.port, third: null }
          : { kind: ConnectTargetKind.Unix, value: path };
      // Plain TCP first: `setupTls` adopts into `postgres_tls_group` after the server's `S`.
      if (
        failsWith(
          () => initializedGroupConnect_PostgresSQLConnectionFalse(null, target, 0, this_.clone(OfPostgresSQLConnection)),
          ThrownRefPtrPostgresSQLConnection,
        )
      )
        return null;
      // only call toJS if connectUnixAnon does not fail immediately
      resetConnectionTimeout(this_.value, isBusy);
      keepAliveRef(new ToPollRefOfPostgresSQLConnection(this_.value));
      thisLives = false;
      const this2 = jsPostgresSQLConnectionWrap(this_);
      const jsValue = this2.wrapper;
      this2.setJsRefStrong();
      jsPostgresSQLConnectionOnconnectSetCached(jsValue, params.onConnect);
      const columnTransform = params.columnTransform;
      if (columnTransform !== null) jsPostgresSQLConnectionColumnTransformSetCached(jsValue, columnTransform);
      jsPostgresSQLConnectionOncloseSetCached(jsValue, params.onClose);
      const onRetire = params.onRetire;
      if (onRetire !== null) jsPostgresSQLConnectionOnretireSetCached(jsValue, onRetire);
      const callback = params.checkServerIdentity;
      if (callback !== null) jsPostgresSQLConnectionCheckServerIdentitySetCached(jsValue, callback);
      if (!carriesCancelRequest) {
        let was: usize = postgres_connections[0];
        let isDone = false;
        while (!isDone) {
          const old = Relaxed.compareExchange(postgres_connections, 0, was, was + 1);
          isDone = old === was;
          was = old;
        }
      }
      return jsValue;
    } finally {
      if (thisLives) this_.drop(OfPostgresSQLConnection);
    }
  } finally {
    if (paramsPartLives && params.cancel !== null) dropPostgresSqlConnectionSeat(params.cancel);
  }
}

const POSTGRES_SQLCONNECTION_MAX_INTERNED_CHANNELS: usize = 0x100;

export class OfPostgresSQLConnection {
  static get KIND2(): SocketKind {
    "use inline";
    return PostgresSQLConnection.KIND2;
  }

  static onAutoFlush(self: Pinned<RefPtr<PostgresSQLConnection>>): boolean {
    "use inline";
    return PostgresSQLConnection.onAutoFlush(self);
  }

  static refCountRaw(self: PostgresSQLConnection | null): Aim<u32> {
    "use inline";
    return PostgresSQLConnection.refCountRaw(self);
  }

  static rcDeref(this_: PostgresSQLConnection | null): void {
    "use inline";
    return PostgresSQLConnection.rcDeref(this_);
  }

  static rcRef(this_: PostgresSQLConnection | null): void {
    "use inline";
    return PostgresSQLConnection.rcRef(this_);
  }
}

export function postgresSQLConnectionSocketOwnerOnOpen_False(self: Pinned<RefPtr<PostgresSQLConnection>>, socket: InternalSocket): void {
  return PostgresSQLConnection.socketOwnerOnOpen(self, socket, false);
}

export function postgresSQLConnectionSocketOwnerOnOpen_True(self: Pinned<RefPtr<PostgresSQLConnection>>, socket: InternalSocket): void {
  return PostgresSQLConnection.socketOwnerOnOpen(self, socket, true);
}
