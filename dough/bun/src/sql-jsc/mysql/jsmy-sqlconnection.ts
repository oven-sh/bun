"use on demand";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, kept } from "../../../rust/bytes.ts";
import { Ref, caught, failureOf, unreachable } from "../../../rust/core.ts";
import { cellOfMysql, mysqlRows, sizeIfKnown } from "../../../rust/databases.ts";
import { formatted } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { i32OfFloat } from "../../../rust/integers.ts";
import { type Aim, Ptr } from "../../../rust/pointers.ts";
import type { Any } from "../../../rust/script.ts";
import { Secrets } from "../../../rust/sockets.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { EMPTY, letters, u64, wrapU64 } from "dough";
import { type ServerIdentity, serverIdentity } from "../../boringssl/index.ts";
import { ConnTimeoutKind } from "../../bun-core/fmt.ts";
import { SetOnDrop, ThrownJsError } from "../../bun-core/global.ts";
import { immutableIndexOfChar } from "../../bun-core/string/immutable.ts";
import {
  jsMySQLConnectionCheckServerIdentityGetCached,
  jsMySQLConnectionCheckServerIdentitySetCached,
  jsMySQLConnectionColumnTransformGetCached,
  jsMySQLConnectionColumnTransformSetCached,
  jsMySQLConnectionOncloseSetCached,
  jsMySQLConnectionOncloseTakeCached,
  jsMySQLConnectionOnconnectSetCached,
  jsMySQLConnectionOnconnectTakeCached,
  jsMySQLConnectionOnretireSetCached,
  jsMySQLConnectionWrap,
  onretireTakeCached,
} from "../../codegen/generated-bindgen-bun-sql-jsc.ts";
import { OffsetByteList } from "../../collections/vec-ext.ts";
import { ThrownRefPtrJSMySQLConnection } from "../../common/records.ts";
import { type EventLoopTimer, type OwnedTimer, Tag } from "../../event-loop/event-loop-timer.ts";
import type { SSLConfig } from "../../http/ssl-config.ts";
import { Status, keepAliveRef, keepAliveUnref } from "../../io/keep-alive.ts";
import { type EventLoopEnterNoCheckpointGuard, eventLoopEnterScope } from "../../jsc/event-loop.ts";
import {
  globalRefFrom,
  jsGlobalObjectHasPendingTerminationException,
  jsGlobalObjectThrowInvalidArguments,
  jsGlobalObjectThrowValue,
  jsGlobalObjectTryTakeException,
} from "../../jsc/jsglobal-object.ts";
import { type JsRef, jsRefDowngrade, jsRefEmpty, jsRefIsNotEmpty, jsRefIsStrong, jsRefTryGet, jsRefUpgrade } from "../../jsc/jsref.ts";
import { jsValueIsEmptyOrUndefinedOrNull, jsValueToError } from "../../jsc/jsvalue.ts";
import { verifyErrorToJs } from "../../jsc/system-error.ts";
import type { VirtualMachine } from "../../jsc/virtual-machine.ts";
import type { SSL } from "../../model/boringssl-sys/boringssl.ts";
import { bunVm } from "../../model/jsc/js-global-object.ts";
import { JSVALUE_NULL, JSVALUE_UNDEFINED, JSVALUE_ZERO, JSValue, ThrownJSValue, jsValueAny } from "../../model/jsc/js-value.ts";
import { virtualMachineContextOfCaller, virtualMachineGet, virtualMachineUwsLoop } from "../../model/jsc/virtual-machine.ts";
import type { EventLoop } from "../../model/runtime/test-runner.ts";
import { pattern, toJsObject, valueIfAny } from "../../model/sql-jsc/shared/sql-data-cell.ts";
import { initializedGroupConnect } from "../../model/uws-sys/socket-group.ts";
import { checkServerIdentity } from "../../model/uws/ssl-wrapper.ts";
import {
  BackRef,
  type BackRef2,
  RefPtr,
  deref,
  destroy_JSMySQLConnection,
  jsCellDefault,
  jsCellDefault_StatementCacheStatementCacheMySQLStatement,
  jsCellWithMut,
  newJsCell,
} from "../../ptr/index.ts";
import type { StatementCache } from "../index.ts";
import {
  jsErrorToMysql,
  registerAutoFlusher,
  registerAutoFlusherRun_JSMySQLConnection2,
  runCallback,
  sslConfigRejectUnauthorized,
  sslConfigServerNameBytes,
} from "../jsc.ts";
import { JSMySQLQuery } from "./jsmy-sqlquery.ts";
import { MySQLRequestQueue } from "./my-sqlrequest-queue.ts";
import { MySQLStatement, STATEMENT_CACHE_MAX_STATEMENTS } from "./my-sqlstatement.ts";
import type { MySqlValueValue } from "./my-sqlvalue.ts";
import { mysqlErrorToJs } from "./protocol/any-mysql-error-jsc.ts";
import { errorPacketToJs } from "./protocol/error-packet-jsc.ts";
import { Row } from "./protocol/result-set.ts";
import { type CachedStructure, columnNameToJs, transformName } from "../shared/cached-structure.ts";
import { ConnectionCtorArgs } from "../shared/connection-ctor-args.ts";
import {
  ConnectionTimers,
  type Phase,
  PhaseKind,
  isBusy_JSMySQLConnection,
  resetConnectionTimeout,
  retireIfIdle,
  startMaxLifetimeTimer,
} from "../shared/connection-timers.ts";
import { callbackOf, serverIdentityCheck } from "../shared/server-identity.ts";
import type { SQLDataCell } from "../shared/sqldata-cell.ts";
import { StartTlsError, ThrownStartTlsError, startTls, verifiesCertificate } from "../shared/start-tls.ts";
import { Transport } from "../../sql/mysql/auth-method.ts";
import { closeStatement, prepareRequest, quit } from "../../sql/mysql/my-sqlrequest.ts";
import { AnyMysqlErrorError, ThrownAnyMysqlErrorError, errorFmt } from "../../sql/mysql/protocol/any-my-sqlerror.ts";
import type { ErrorPacket } from "../../sql/mysql/protocol/error-packet.ts";
import {
  Command,
  Event,
  FailureKind,
  Login,
  type Packet,
  ReplyEventKind,
  ReplyKind,
  Session,
  type State,
  StateKind,
  ThrownSessionFailure,
  failureFrom,
} from "../../sql/mysql/session.ts";
import { read, write } from "../../sql/postgres/socket-monitor.ts";
import { SQLQueryResultMode } from "../../sql/shared/sqlquery-result-mode.ts";
import { SSLMode } from "../../sql/shared/sslmode.ts";
import type { StackReader } from "../../sql/shared/stack-reader.ts";
import type { UsBunVerifyErrorT } from "../../uws-sys/index.ts";
import {
  type AnySocket,
  CLOSE_CODE_Normal,
  type InternalSocket,
  anySocketAsTls,
  anySocketCloseNow,
  anySocketDefault,
  anySocketWrite,
  newSocketHandlerClose,
  newSocketHandlerSetKeepAlive,
  newSocketHandlerSslMut,
} from "../../uws-sys/socket.ts";
import { type ConnectTarget, ConnectTargetKind } from "../../uws-sys/socket-group.ts";
import { SocketKind } from "../../uws-sys/socket-kind.ts";

class ToAutoFlushRegisteredOfJSMySQLConnection extends Ptr<boolean> {
  constructor(private readonly it: JSMySQLConnection) {
    super();
  }

  get(): boolean {
    return this.it.autoFlushRegistered;
  }

  set(x: boolean): void {
    this.it.autoFlushRegistered = x;
  }
}

class ToIsReadingOfJSMySQLConnection extends Ptr<boolean> {
  constructor(private readonly it: JSMySQLConnection) {
    super();
  }

  get(): boolean {
    return this.it.isReading;
  }

  set(x: boolean): void {
    this.it.isReading = x;
  }
}

class ToJsValueOfJSMySQLConnection extends Ptr<JsRef> {
  constructor(private readonly it: JSMySQLConnection) {
    super();
  }

  get(): JsRef {
    return this.it.jsValue;
  }

  set(x: JsRef): void {
    this.it.jsValue = x;
  }
}

class ToPollRefOfJSMySQLConnection extends Ptr<Status> {
  constructor(private readonly it: JSMySQLConnection) {
    super();
  }

  get(): Status {
    return this.it.pollRef;
  }

  set(x: Status): void {
    this.it.pollRef = x;
  }
}

class ToRefCountOfJSMySQLConnection extends Ptr<u32> {
  constructor(private readonly it: JSMySQLConnection) {
    super();
  }

  get(): u32 {
    return this.it.refCount;
  }

  set(x: u32): void {
    this.it.refCount = x;
  }
}

class ToSocketOfJSMySQLConnection extends Ptr<AnySocket> {
  constructor(private readonly it: JSMySQLConnection) {
    super();
  }

  get(): AnySocket {
    return this.it.socket;
  }

  set(x: AnySocket): void {
    this.it.socket = x;
  }
}

const MAX_PIPELINE_SIZE: usize = 0xffff;

/** `MySQLConnection`, declared in `JSMySQLConnection.bind.ts`. */
export class JSMySQLConnection {
  constructor(
    public refCount: u32,
    public jsValue: JsRef,
    readonly globalObject: BackRef2,
    readonly vm: BackRef<VirtualMachine, VirtualMachine>,
    public pollRef: Status,
    public socket: AnySocket,
    readonly secure: Secrets | null,
    readonly tlsConfig: Pinned<SSLConfig> | null,
    readonly session: Inline<Pinned<Session>>,
    readonly queue: Inline<Pinned<MySQLRequestQueue>>,
    readonly statements: Inline<Pinned<StatementCache<Pinned<MySQLStatement>>>>,
    readonly writeBuffer: Inline<Pinned<OffsetByteList>>,
    public hasBackpressure: boolean,
    readonly readBuffer: Inline<Pinned<OffsetByteList>>,
    public isReading: boolean,
    /** The handshake finished during this read; `onconnect` runs at the end of it. */
    public onConnectPending: boolean,
    public autoFlushRegistered: boolean,
    readonly timers: ConnectionTimers,
  ) {}

  autoFlushAutoFlushRegistered(): Aim<boolean> {
    return new ToAutoFlushRegisteredOfJSMySQLConnection(this);
  }

  jsRef(): Aim<JsRef> {
    return new ToJsValueOfJSMySQLConnection(this);
  }

  static get KIND(): SocketKind {
    return SocketKind.Mysql;
  }

  static get KIND2(): SocketKind {
    return SocketKind.MysqlTls;
  }

  static refCountRaw(self: JSMySQLConnection | null): Aim<u32> {
    return new ToRefCountOfJSMySQLConnection(self!);
  }

  socket2(): Aim<AnySocket> {
    return new ToSocketOfJSMySQLConnection(this);
  }

  socket3(): Aim<AnySocket> {
    return new ToSocketOfJSMySQLConnection(this);
  }

  timedConnectionTimers(): ConnectionTimers {
    "use inline";
    this.timers.owner = this;
    return this.timers;
  }

  static rcDeref(this_: JSMySQLConnection | null): void {
    "use inline";
    deref<JSMySQLConnection, typeof JSMySQLConnection>(this_, JSMySQLConnection, destroy_JSMySQLConnection);
  }

  static rcRef(this_: JSMySQLConnection | null): void {
    this_!.refCount = (this_!.refCount + 1) >>> 0;
  }

  /** verify-full's name check, asked inside the handshake. */
  serverIdentity(ssl: SSL): ServerIdentity {
    "use inline";
    return serverIdentity(ssl, this.nativeIdentityHostname());
  }

  /** The name verify-full matches, unless `tls.checkServerIdentity` does. Empty matches no certificate. */
  nativeIdentityHostname(): Bytes | null {
    return sslConfigRejectUnauthorized(this.tlsConfig) !== 0 &&
      this.session.login.sslMode === SSLMode.VerifyFull &&
      this.checkServerIdentityCallback() === null
      ? sslConfigServerNameBytes(this.tlsConfig)
      : null;
  }

  verifiesCertificate(): boolean {
    return verifiesCertificate(this.tlsConfig, this.session.login.sslMode);
  }

  eventLoop(): EventLoop {
    "use inline";
    return virtualMachineGet().eventLoop;
  }

  phase(): Phase {
    switch (this.session.state.kind) {
      case StateKind.Ready:
        return { kind: PhaseKind.Connected };
      case StateKind.Failed:
        return { kind: PhaseKind.Failed };
      case StateKind.Dial:
        return { kind: PhaseKind.Connecting, value: "" };
      case StateKind.Greeting:
      case StateKind.TlsHandshake:
      case StateKind.Verdict:
      case StateKind.PublicKey:
        return { kind: PhaseKind.Connecting, value: " (during authentication)" };
      case StateKind.SessionSetup:
        return { kind: PhaseKind.Connecting, value: " (during session setup)" };
    }
  }

  hasRequests(): boolean {
    return !this.isIdle();
  }

  isProcessingData(): boolean {
    return this.isReading;
  }

  failTimeout(kind: ConnTimeoutKind, message: string): void {
    let code: AnyMysqlErrorError;
    switch (kind) {
      case ConnTimeoutKind.Idle:
        code = AnyMysqlErrorError.IdleTimeout;
        break;
      case ConnTimeoutKind.Connection:
        code = AnyMysqlErrorError.ConnectionTimedOut;
        break;
      default:
        code = AnyMysqlErrorError.LifetimeTimeout;
        break;
    }
    this.failFmt(code, message);
  }

  notifyRetiring(): void {
    const jsValue = jsRefTryGet(this.jsValue);
    if (jsValue === null) return;
    const onRetire = onretireTakeCached(jsValue);
    if (onRetire !== null) runCallback(onRetire, []);
  }

  autoFlushVm(): VirtualMachine {
    return this.vm.get<VirtualMachine>();
  }

  canFlush(): boolean {
    return !this.hasBackpressure && this.isConnected() && (!this.writeBuffer.isEmpty() || this.queue.isWaitingToWrite());
  }

  static onAutoFlush(self: Pinned<RefPtr<JSMySQLConnection>>): boolean {
    "use inline";
    try {
      // With backpressure, onWritable drains.
      if (!self.value.hasBackpressure) self.value.drainInternal();
      const again = self.value.canFlush();
      self.value.autoFlushRegistered = again;
      return again;
    } finally {
      self.drop(JSMySQLConnection);
    }
  }

  isConnected(): boolean {
    "use inline";
    if (this.session.state.kind === StateKind.Ready) return true;
    return false;
  }

  /** Connecting or connected: not failed, and not closed. */
  isActive(): boolean {
    return this.session.state.kind !== StateKind.Failed;
  }

  awaitsTlsHandshake(): boolean {
    "use inline";
    if (this.session.state.kind === StateKind.TlsHandshake) return true;
    return false;
  }

  isIdle(): boolean {
    "use inline";
    return this.queue.isEmpty() && this.writeBuffer.isEmpty();
  }

  isAbleToWrite(): boolean {
    "use inline";
    return this.isConnected() && !this.hasBackpressure && this.writeBuffer.len() < MAX_PIPELINE_SIZE;
  }

  /** Appends to the write buffer. */
  write_2(write: (a: Pinned<Buf>) => Event): Event {
    "use inline";
    const buffer = this.writeBuffer;
    return write(buffer.byteList);
  }

  /** Appends to the write buffer. */
  write(write: (a: Pinned<Buf>) => void): void {
    "use inline";
    const buffer = this.writeBuffer;
    write(buffer.byteList);
  }

  /**
   * Recover `*mut Self` from a pointer to its intrusive
   * `timers.maxLifetimeTimer` `EventLoopTimer` slot.
   */
  static fromMaxLifetimeTimerPtr(t: Pinned<EventLoopTimer> | null): JSMySQLConnection | null {
    "use inline";
    return ((t!.owner as OwnedTimer).owner as ConnectionTimers).owner as JSMySQLConnection;
  }

  /**
   * Recover `*mut Self` from a pointer to its intrusive
   * `timers.timer` `EventLoopTimer` slot.
   */
  static fromTimerPtr(t: Pinned<EventLoopTimer> | null): JSMySQLConnection | null {
    "use inline";
    return ((t!.owner as OwnedTimer).owner as ConnectionTimers).owner as JSMySQLConnection;
  }

  flushData(): void {
    const chunk = this.writeBuffer.remaining();
    if (this.hasBackpressure || chunk.length === 0) return;
    const write2 = anySocketWrite(this.socket, chunk);
    const wrote = write2 >= 0 ? write2 : 0;
    this.hasBackpressure = wrote < chunk.length;
    if (wrote > 0) {
      write(chunk.subarray(0, wrote));
      this.writeBuffer.consume(wrote);
    }
  }

  flushQueue(): void {
    "use inline";
    this.flushData();
    if (this.awaitsTlsHandshake()) {
      if (!this.hasBackpressure) this.upgradeToTls();
      return;
    }
    // Under backpressure too: the next reply is for the request behind the one that just ended.
    this.queue.advance(this);
    this.flushData();
  }

  upgradeToTls(): void {
    let started: true | ThrownStartTlsError;
    try {
      startTls(this, b => {}, this.secure, this.tlsConfig, this.session.login.sslMode, JSMySQLConnection);
      started = true;
    } catch (e) {
      if (!(e instanceof ThrownStartTlsError)) throw e;
      started = e;
    }
    // `NotPlain`: the handshake is under way.
    if (started instanceof ThrownStartTlsError && started.error === StartTlsError.Failed) {
      this.onError(AnyMysqlErrorError.AuthenticationFailed);
    }
  }

  enqueueRequest(refPtr: Pinned<RefPtr<JSMySQLQuery>>): void {
    let item2Lives = true;
    try {
      using entered = this.enteredFromJs();
      item2Lives = false;
      this.queue.add(refPtr);
      this.queue.advance(this);
      this.onQueueChanged();
      return;
    } finally {
      if (item2Lives) refPtr.drop(JSMySQLQuery);
    }
  }

  /** Keeps a callback's exit from draining microtasks in the middle of the calling JS frame. */
  enteredFromJs(): Pinned<EventLoopEnterNoCheckpointGuard> {
    return this.autoFlushVm().enterEventLoopScopeWithoutCheckpoint();
  }

  onQueueChanged(): void {
    if (retireIfIdle(this)) return;
    if (this.isConnected()) resetConnectionTimeout(this, isBusy_JSMySQLConnection);
    this.updateReferenceType();
    registerAutoFlusher(this, registerAutoFlusherRun_JSMySQLConnection2);
  }

  /** The caller holds a ref. */
  drainInternal(): void {
    {
      using loopGuard = eventLoopEnterScope(this.eventLoop());
      this.ensureJsValueIsAlive();
      this.flushQueue();
      retireIfIdle(this);
    }
    this.onQueueChanged();
  }

  ensureJsValueIsAlive(): void {
    "use inline";
    const value = jsRefTryGet(this.jsValue);
    if (value !== null) return;
  }

  updateReferenceType(): void {
    if (this.isActive()) {
      if (jsRefIsNotEmpty(this.jsValue) && !jsRefIsStrong(this.jsValue)) {
        const ref2 = new Ref<JsRef>(this.jsValue);
        ref2.value = jsRefUpgrade(ref2.value);
        this.jsValue = ref2.value;
      }
      if (this.isConnected() && this.isIdle()) keepAliveUnref(new ToPollRefOfJSMySQLConnection(this));
      else keepAliveRef(new ToPollRefOfJSMySQLConnection(this));
      return;
    }
    if (jsRefIsNotEmpty(this.jsValue) && jsRefIsStrong(this.jsValue)) {
      const ref2 = new Ref<JsRef>(this.jsValue);
      ref2.value = jsRefDowngrade(ref2.value);
      this.jsValue = ref2.value;
    }
    keepAliveUnref(new ToPollRefOfJSMySQLConnection(this));
  }

  static createConnection(
    hostname: Bytes,
    port: number,
    username: Bytes,
    password: Bytes,
    database: Bytes,
    sslMode: u8,
    tls: JSValue,
    given: JSValue,
    path: Bytes,
    onConnected: JSValue,
    onDisconnected: JSValue,
    idleTimeout: number,
    connectionTimeout: number,
    maxLifetime: number,
    given2: JSValue,
    allowPublicKeyRetrieval: boolean,
    onRetire: JSValue | null,
    foundRows: boolean,
    given3: JSValue,
    columnTransform: JSValue | null,
  ): JSValue {
    const vm = bunVm();
    const port2 = i32OfFloat(port);
    // The connection is the calling script's.
    virtualMachineContextOfCaller(bunVm());
    const args = ConnectionCtorArgs.parse(hostname, sslMode, tls, idleTimeout, connectionTimeout, maxLifetime);
    if (args === null) return JSVALUE_ZERO;
    const { secure, tlsConfig } = args;
    const checkServerIdentity = callbackOf(tls);
    const username2 = kept(username);
    const password2 = kept(password);
    const database2 = kept(database);
    const path2 = kept(path);
    // Reject null bytes in connection parameters to prevent protocol injection
    // (null bytes act as field terminators in the MySQL wire protocol).
    const all: Lasting<[Bytes, string][]> = [
      [username2, "username must not contain null bytes"],
      [password2, "password must not contain null bytes"],
      [database2, "database must not contain null bytes"],
      [path2, "path must not contain null bytes"],
    ];
    for (const [slice, msg] of all) {
      if (slice.length !== 0 && immutableIndexOfChar(slice, 0) !== null) throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments(msg));
    }
    const this_ = RefPtr.newJSMySQLConnection(
      new JSMySQLConnection(
        /* refCount */ 1,
        /* jsValue */ newJsCell<JsRef>(jsRefEmpty()),
        /* globalObject */ globalRefFrom(),
        /* vm */ BackRef.new(virtualMachineGet()),
        /* pollRef */ Status.Inactive,
        anySocketDefault(),
        secure,
        tlsConfig,
        newJsCell<Pinned<Session>>(
          Session.new(
            new Login(username2, password2, database2, args.sslMode, allowPublicKeyRetrieval, foundRows),
            path2.length === 0 ? Transport.Tcp : Transport.UnixSocket,
          ),
        ).moved(),
        MySQLRequestQueue.init().moved(),
        /* statements */ jsCellDefault_StatementCacheStatementCacheMySQLStatement().moved(),
        /* writeBuffer */ jsCellDefault<Pinned<OffsetByteList>>(OffsetByteList.default).moved(),
        /* hasBackpressure */ false,
        /* readBuffer */ jsCellDefault<Pinned<OffsetByteList>>(OffsetByteList.default).moved(),
        /* isReading */ false,
        /* onConnectPending */ false,
        /* autoFlushRegistered */ false,
        ConnectionTimers.new(
          args.idleTimeoutMs,
          args.connectionTimeoutMs,
          args.maxLifetimeMs,
          Tag.MySQLConnectionTimeout,
          Tag.MySQLConnectionMaxLifetime,
        ),
      ),
    );
    let thisLives = true;
    try {
      const target: ConnectTarget =
        path2.length === 0
          ? { kind: ConnectTargetKind.Host, first: hostname, second: port2, third: null }
          : { kind: ConnectTargetKind.Unix, value: path2 };
      // Plain TCP first: STARTTLS adopts into the TLS group after the SSLRequest exchange.
      virtualMachineUwsLoop(vm);
      const made = failureOf(() => initializedGroupConnect(null, target, 0, this_.clone(JSMySQLConnection)), ThrownRefPtrJSMySQLConnection);
      let holds: boolean;
      try {
        holds = made instanceof ThrownRefPtrJSMySQLConnection;
      } finally {
        if (made instanceof ThrownRefPtrJSMySQLConnection) made.error.drop(JSMySQLConnection);
      }
      if (holds)
        throw new ThrownJsError(
          jsGlobalObjectThrowValue(mysqlErrorToJs(letters("Failed to connect"), AnyMysqlErrorError.ConnectionRefused)),
        );
      resetConnectionTimeout(this_.value, isBusy_JSMySQLConnection);
      keepAliveRef(new ToPollRefOfJSMySQLConnection(this_.value));
      thisLives = false;
      const this2 = jsMySQLConnectionWrap(this_);
      const jsValue = this2.wrapper;
      this2.setJsRefStrong();
      jsMySQLConnectionOnconnectSetCached(jsValue, onConnected);
      if (columnTransform !== null) jsMySQLConnectionColumnTransformSetCached(jsValue, columnTransform);
      jsMySQLConnectionOncloseSetCached(jsValue, onDisconnected);
      if (onRetire !== null) jsMySQLConnectionOnretireSetCached(jsValue, onRetire);
      // Next to `rejectUnauthorized: false` it is not asked, as in Node.
      if (checkServerIdentity !== null && this2.native.verifiesCertificate())
        jsMySQLConnectionCheckServerIdentitySetCached(jsValue, checkServerIdentity);
      return jsValue;
    } finally {
      if (thisLives) this_.drop(JSMySQLConnection);
    }
  }

  static flush(this_: JSMySQLConnection): void {
    registerAutoFlusher(this_, registerAutoFlusherRun_JSMySQLConnection2);
  }

  static close(this_: JSMySQLConnection): void {
    using entered = this_.enteredFromJs();
    this_.fail(letters("Connection closed"), AnyMysqlErrorError.ConnectionClosed);
  }

  static hold(this_: JSMySQLConnection): void {
    "use inline";
    this_.timers.owner = this_;
    this_.timers.setCheckedOut(true);
    resetConnectionTimeout(this_, isBusy_JSMySQLConnection);
  }

  static unhold(this_: JSMySQLConnection): void {
    using entered = this_.enteredFromJs();
    this_.timers.owner = this_;
    this_.timers.setCheckedOut(false);
    this_.onQueueChanged();
  }

  getInTransaction(): boolean {
    return this.session.isInTransaction();
  }

  checkServerIdentityCallback(): JSValue | null {
    const thisValue = jsRefTryGet(this.jsValue);
    return thisValue !== null ? jsMySQLConnectionCheckServerIdentityGetCached(thisValue) : null;
  }

  consumeOnConnectCallback(): JSValue | null {
    const value = jsRefTryGet(this.jsValue);
    if (value !== null) return jsMySQLConnectionOnconnectTakeCached(value);
    return null;
  }

  consumeOnCloseCallback(): JSValue | null {
    const value = jsRefTryGet(this.jsValue);
    if (value !== null) return jsMySQLConnectionOncloseTakeCached(value);
    return null;
  }

  cachedStatement(query: Bytes, params: Lasting<MySqlValueValue[]>): Pinned<RefPtr<Pinned<MySQLStatement>>> | null {
    return this.statements.get(query, params);
  }

  prepareStatement(query: Bytes, params: Lasting<MySqlValueValue[]>): Pinned<RefPtr<Pinned<MySQLStatement>>> {
    const cache = this.statements;
    const statement = cache.insert(query, params);
    let statementLives = true;
    let refPtr: [Pinned<RefPtr<Pinned<MySQLStatement>>>, Pinned<RefPtr<Pinned<MySQLStatement>>> | null];
    try {
      statementLives = false;
      refPtr = [statement, cache.evict(STATEMENT_CACHE_MAX_STATEMENTS, MySQLStatement)];
    } finally {
      if (statementLives) statement.drop(MySQLStatement);
    }
    const [refPtrStatement, evicted] = refPtr;
    let statement2Lives = true;
    try {
      this.write(out => {
        let evictedLives = true;
        try {
          if (evicted !== null) {
            evictedLives = false;
            try {
              closeStatement(evicted.value.wire.id, out);
            } finally {
              evicted.drop(MySQLStatement);
            }
          }
          prepareRequest(query, out);
          return;
        } finally {
          if (evictedLives && evicted !== null) evicted.drop(MySQLStatement);
        }
      });
      statement2Lives = false;
      return refPtrStatement;
    } finally {
      if (statement2Lives) refPtrStatement.drop(MySQLStatement);
    }
  }

  /** Without a COM_QUIT the server counts an aborted client. */
  quit(): void {
    if (this.isAbleToWrite() && this.writeBuffer.isEmpty() && !this.queue.isHeadInFlight()) {
      this.write(quit);
      this.flushData();
    }
  }

  failFmt(errorCode: AnyMysqlErrorError, args: string): void {
    "use inline";
    const message = pinned(new Buf());
    message.addText(args);
    const err = mysqlErrorToJs(message.bytes(), errorCode);
    this.failWithJsValue(err);
  }

  /** In this order: the socket closes, `onclose` tells the pool, the requests are rejected. */
  failWithJsValue(value: JSValue): void {
    if (!this.isActive()) return;
    this.timers.owner = this;
    this.timers.stop();
    this.quit();
    this.session.fail();
    // Raises the socket's close event, which comes back here.
    anySocketCloseNow(this.socket);
    const value2 = pinned(OffsetByteList.default2());
    this.writeBuffer.swapWith(value2);
    const onClose = this.consumeOnCloseCallback();
    if (onClose !== null) {
      this.ensureJsValueIsAlive();
      let jsError: JSValue = jsValueToError(value) ?? value;
      if (jsError.isEmpty()) jsError = mysqlErrorToJs(letters("Connection closed"), AnyMysqlErrorError.ConnectionClosed);
      runCallback(onClose, [jsError]);
    }
    this.queue.clean(value);
    this.updateReferenceType();
  }

  fail(message: Bytes, err: AnyMysqlErrorError): void {
    "use inline";
    const instance = mysqlErrorToJs(message, err);
    this.failWithJsValue(instance);
  }

  /** Outside the packet parser, and synchronous like `onclose` so that the two keep their order. */
  notifyConnected(): void {
    const old = this.onConnectPending;
    this.onConnectPending = false;
    if (!old || !this.isConnected()) return;
    startMaxLifetimeTimer(this);
    const onConnect = this.consumeOnConnectCallback();
    if (onConnect === null) return;
    const jsValue = jsRefTryGet(this.jsValue) ?? JSVALUE_UNDEFINED;
    runCallback(onConnect, [JSVALUE_NULL, jsValue]);
  }

  read(data: Bytes): void {
    read(data);
    this.isReading = true;
    using reading = pinned(new SetOnDrop(new ToIsReadingOfJSMySQLConnection(this), false));
    const buffer = pinned(OffsetByteList.default2());
    const slot = this.readBuffer;
    slot.swapWith(buffer);
    if (buffer.isEmpty()) {
      const rest = this.handlePackets(data);
      buffer.byteList.add(rest);
    } else {
      buffer.byteList.add(data);
      const rest = this.handlePackets(buffer.remaining());
      buffer.consume(buffer.len() - rest.length);
    }
    this.readBuffer.swapWith(buffer);
  }

  /** Returns what has to wait for more bytes. */
  /** Columns that are described as they were the last time. How long that is */
  skipKnownColumns(statement: Pinned<MySQLStatement>, all: Bytes, received: usize): usize {
    const session = this.session;
    if (session.mariadbCapabilities.MARIADBCLIENTEXTENDEDTYPEINFO) return 0;
    const columns = statement.wire.columns;
    let used: usize = 0;
    let number = session.sequenceId;
    while (received < columns.length) {
      const c = columns.room[received];
      const name = c.name;
      if (name === null) break;
      const size = sizeIfKnown(
        all.subarray(used),
        number,
        c.table.bytes(),
        name.bytes(),
        c.characterSet,
        c.columnLength,
        c.columnType,
        c.flags,
        c.decimals,
      );
      if (size === 0) break;
      used += size;
      received += 1;
      number = (number + 1) & 255;
    }
    if (used === 0) return 0;
    session.sequenceId = number;
    if (received < columns.length) {
      session.state = { kind: StateKind.Ready, value: { kind: ReplyKind.Columns, received } } as State;
    } else {
      const columnsEofDue = !session.capabilities.CLIENTDEPRECATEEOF;
      session.state = { kind: StateKind.Ready, value: { kind: ReplyKind.Rows, count: 0n, columnsEofDue } } as State;
    }
    return used;
  }

  /** How long they are */
  readPlainRows(request: JSMySQLQuery, statement: Pinned<MySQLStatement>, all: Bytes, before: u64): usize {
    const into = request.getPendingValue();
    if (into === null || request.isDiscardingResponse()) return 0;
    let like: Any = EMPTY;
    if (request.resultMode === SQLQueryResultMode.Objects) {
      const structure = statement.structure(jsRefTryGet(this.jsValue) ?? JSValue.default());
      const found = pattern(structure.jsValue(), statement.fieldsFlags);
      if (found === null) return 0;
      like = jsValueAny(found);
    }
    const columns = statement.wire.columns;
    const mode = request.resultMode;
    const row = new Row(columns.all(), /* binary */ !request.simple, mode === SQLQueryResultMode.Raw, request.bigint_);
    const kinds = pinned(new Buf(columns.length));
    const each = columns.all();
    for (const c of each) kinds.push(cellOfMysql(c.columnType, c.flags, c.characterSet, c.columnLength, row.binary, row.raw, row.bigint_));
    const first = this.session.sequenceId;
    const [used, count]: [usize, usize] = mysqlRows(all, first, row.binary, kinds.bytes(), like, jsValueAny(into), (column, bytes) =>
      row.binary ? EMPTY : valueIfAny(row.parseValue(columns.room[column], bytes)),
    );
    this.session.sequenceId = (first + (count & 255)) & 255;
    this.session.state = {
      kind: StateKind.Ready,
      value: { kind: ReplyKind.Rows, count: wrapU64(before + u64(count)), columnsEofDue: false },
    } as State;
    return used;
  }

  /** What is left after the packets that can be taken together */
  afterPlainPackets(rest: Bytes): Bytes {
    const request = this.queue.current();
    if (request === null) return rest;
    try {
      const writtenCommand = request.value.writtenCommand();
      if (writtenCommand === null) return rest;
      const statement = writtenCommand[1];
      try {
        const early = this.session.state;
        if (early.kind === StateKind.Ready && early.value.kind === ReplyKind.Columns) {
          rest = rest.subarray(this.skipKnownColumns(statement.value, rest, early.value.received));
        }
        const late = this.session.state;
        if (late.kind === StateKind.Ready && late.value.kind === ReplyKind.Rows && !late.value.columnsEofDue) {
          rest = rest.subarray(this.readPlainRows(request.value, statement.value, rest, late.value.count));
        }
        return rest;
      } finally {
        statement.drop(MySQLStatement);
      }
    } finally {
      request.drop(JSMySQLQuery);
    }
  }

  handlePackets(rest: Bytes): Bytes {
    for (;;) {
      const state = this.session.state;
      const mayBePlain = state.kind === StateKind.Ready && (state.value.kind === ReplyKind.Columns || state.value.kind === ReplyKind.Rows);
      if (mayBePlain && rest.length > 4 && rest[4] < 0xfe) rest = this.afterPlainPackets(rest);
      let packet2: Pinned<Packet> | null | ThrownAnyMysqlErrorError;
      try {
        const ref = new Ref<Bytes>(rest);
        try {
          packet2 = this.session.nextPacket(ref);
        } finally {
          rest = ref.value;
        }
      } catch (e) {
        if (!(e instanceof ThrownAnyMysqlErrorError)) throw e;
        packet2 = e;
      }
      if (!(!(packet2 instanceof ThrownAnyMysqlErrorError) && packet2 !== null)) {
        if (!(packet2 instanceof ThrownAnyMysqlErrorError) && packet2 === null) return rest;
        if (!(packet2 instanceof ThrownAnyMysqlErrorError)) unreachable();
        const err = packet2.error;
        this.onError(err);
        return NOTHING;
      }
      const packet = packet2;
      const result2 = failureOf(() => this.handlePacket(packet), ThrownSessionFailure);
      if (!(result2 instanceof ThrownSessionFailure)) continue;
      if (result2 instanceof ThrownSessionFailure && result2.error.kind === FailureKind.Protocol) {
        const err = result2.error.value;
        this.onError(err);
      } else if (result2 instanceof ThrownSessionFailure && result2.error.kind === FailureKind.Server) {
        const err = result2.error.value;
        this.failWithJsValue(this.serverError(err));
      } else {
        if (!(result2 instanceof ThrownSessionFailure && result2.error.kind === FailureKind.UnsupportedPlugin)) unreachable();
        const name = result2.error.value;
        this.failFmt(
          AnyMysqlErrorError.UnsupportedAuthPlugin,
          `${formatted(f => errorFmt(AnyMysqlErrorError.UnsupportedAuthPlugin, f))}: ${asUtf8(name)}`,
        );
      }
      return NOTHING;
    }
  }

  handlePacket(packet: Pinned<Packet>): void {
    // The refs are for script, which can end the request.
    const request = this.queue.current();
    if (request !== null) {
      let requestLives = true;
      try {
        const writtenCommand = request.value.writtenCommand();
        if (writtenCommand !== null) {
          const [command, statement] = writtenCommand;
          try {
            requestLives = false;
            this.handleReply(packet, request, command, statement.value);
            return;
          } finally {
            statement.drop(MySQLStatement);
          }
        }
      } finally {
        if (requestLives) request.drop(JSMySQLQuery);
      }
    }
    const event = this.write_2(out => {
      return this.session.onPacket(packet, out);
    });
    switch (event) {
      case Event.None:
        break;
      case Event.Flush:
        this.flushQueue();
        break;
      default:
        this.onConnectPending = true;
        this.queue.advance(this);
        break;
    }
  }

  handleReply(packet: Pinned<Packet>, request: Pinned<RefPtr<JSMySQLQuery>>, command: Command, statement: Pinned<MySQLStatement>): void {
    let requestLives = true;
    try {
      const wire = statement.wire;
      const event = jsCellWithMut(this.session, s => s.onReply(packet, command, wire));
      switch (event.kind) {
        case ReplyEventKind.None:
          break;
        case ReplyEventKind.Row: {
          const reader = event.value;
          try {
            requestLives = false;
            this.onResultRow(request, statement, reader);
          } catch (e) {
            if (!(e instanceof ThrownAnyMysqlErrorError)) throw e;
            throw new ThrownSessionFailure(failureFrom(e.error));
          }
          break;
        }
        case ReplyEventKind.ColumnsReplaced:
          statement.clearStructure();
          break;
        case ReplyEventKind.ColumnRedescribed:
          statement.clearDescription();
          break;
        case ReplyEventKind.ColumnRenamed: {
          const index = event.value;
          statement.clearStructure();
          try {
            requestLives = false;
            this.onColumnName(request, statement, index);
          } catch (e) {
            if (!(e instanceof ThrownAnyMysqlErrorError)) throw e;
            throw new ThrownSessionFailure(failureFrom(e.error));
          }
          break;
        }
        case ReplyEventKind.Result: {
          const result = event.value;
          requestLives = false;
          JSMySQLQuery.resolve(request, result);
          // Not only `advance()`: what it writes has to be sent, and the auto flusher may not be registered.
          this.flushQueue();
          break;
        }
        case ReplyEventKind.Prepared:
          // Also for a request that was cancelled meanwhile: the next execution with as many values would find it.
          if (!statement.parameterCountMatches()) {
            const cache = this.statements;
            const gone = cache.remove(statement, MySQLStatement);
            if (gone !== null) gone.drop(MySQLStatement);
            this.write(out => {
              closeStatement(statement.wire.id, out);
            });
          }
          request.value.prepared();
          this.queue.advance(this);
          break;
        case ReplyEventKind.Refused: {
          const err = event.value;
          // The cache holds handles the server has. The next use of the text prepares again.
          if (command === Command.Prepare) {
            const cache = this.statements;
            const gone = cache.remove(statement, MySQLStatement);
            if (gone !== null) gone.drop(MySQLStatement);
          }
          requestLives = false;
          JSMySQLQuery.rejectWithJsValue(request, this.serverError(err));
          if (err.endsSession()) throw new ThrownSessionFailure(failureFrom(AnyMysqlErrorError.ConnectionClosed));
          this.flushQueue();
          break;
        }
      }
      return;
    } finally {
      if (requestLives) request.drop(JSMySQLQuery);
    }
  }

  /** The packet is skipped whole, so the stream is in step: only a VM that is stopping fails the connection. */
  onUndecodableRow(request: Pinned<RefPtr<JSMySQLQuery>>, err: AnyMysqlErrorError): void {
    "use inline";
    let requestLives = true;
    try {
      if (jsGlobalObjectHasPendingTerminationException()) throw new ThrownAnyMysqlErrorError(AnyMysqlErrorError.JSError);
      requestLives = false;
      JSMySQLQuery.rejectUndecodableRow(request, err);
      return;
    } finally {
      if (requestLives) request.drop(JSMySQLQuery);
    }
  }

  /** Runs `transform.column.from`, which is user code. */
  onColumnName(request: Pinned<RefPtr<JSMySQLQuery>>, statement: Pinned<MySQLStatement>, index: usize): void {
    let requestLives = true;
    try {
      const thisValue = jsRefTryGet(this.jsValue);
      const transform = thisValue !== null ? jsMySQLConnectionColumnTransformGetCached(thisValue) : null;
      if (transform === null) return;
      const forgetName = (): void => {
        statement.withColumn(index, column => {
          column.forgetName();
        });
      };
      if (request.value.isDiscardingResponse()) {
        forgetName();
        return;
      }
      if (index >= statement.wire.columns.length) return;
      const column = statement.wire.columns.room[index];
      const renamed = caught(() => transformName(transform, columnNameToJs(column.nameOrIndex)), ThrownJsError);
      if (!(renamed instanceof ThrownJsError)) {
        statement.withColumn(index, column => {
          column.nameOrIndex = renamed;
        });
        return;
      }
      const err = renamed.error;
      forgetName();
      requestLives = false;
      this.onUndecodableRow(request, jsErrorToMysql(err));
      return;
    } finally {
      if (requestLives) request.drop(JSMySQLQuery);
    }
  }

  /** Inlined into `handleReply`, the row decoder loses its own inlining. */
  onResultRow(request: Pinned<RefPtr<JSMySQLQuery>>, statement: Pinned<MySQLStatement>, reader: StackReader): void {
    "use noinline";
    let requestLives = true;
    try {
      if (request.value.isDiscardingResponse()) return;
      const resultMode = request.value.resultMode;
      let cachedStructure: Pinned<CachedStructure> | null;
      if (resultMode === SQLQueryResultMode.Objects) {
        const owner = jsRefTryGet(this.jsValue) ?? JSValue.default();
        cachedStructure = statement.structure(owner);
      } else {
        cachedStructure = null;
      }
      const structure = cachedStructure !== null ? cachedStructure.jsValue() : null;
      const row = new Row(
        statement.wire.columns.all(),
        /* binary */ !request.value.simple,
        resultMode === SQLQueryResultMode.Raw,
        request.value.bigint_,
      );
      const cells = caught((): Pinned<Vec<Pinned<SQLDataCell>>> => row.decode(reader), ThrownAnyMysqlErrorError);
      if (cells instanceof ThrownAnyMysqlErrorError) {
        const err = cells.error;
        requestLives = false;
        this.onUndecodableRow(request, err);
        return;
      }
      const pendingValue = request.value.getPendingValue() ?? JSVALUE_UNDEFINED;
      let rowValue: JSValue | ThrownJsError;
      try {
        rowValue = toJsObject(
          pendingValue,
          structure ?? JSVALUE_UNDEFINED,
          cells.all(),
          statement.fieldsFlags,
          resultMode,
          cachedStructure,
        );
      } catch (e) {
        if (!(e instanceof ThrownJsError)) throw e;
        rowValue = e;
      }
      if (!!(rowValue instanceof ThrownJsError)) {
        requestLives = false;
        this.onUndecodableRow(request, AnyMysqlErrorError.JSError);
        return;
      }
      if (jsValueIsEmptyOrUndefinedOrNull(pendingValue)) request.value.setPendingValue(rowValue);
      return;
    } finally {
      if (requestLives) request.drop(JSMySQLQuery);
    }
  }

  onError(err: AnyMysqlErrorError): void {
    this.failWithJsValue(jsGlobalObjectTryTakeException() ?? mysqlErrorToJs(null, err));
  }

  serverError(err: Pinned<ErrorPacket>): JSValue {
    return jsGlobalObjectTryTakeException() ?? errorPacketToJs(err);
  }

  static onOpen(self: Pinned<RefPtr<JSMySQLConnection>>, s: InternalSocket): void {
    try {
      self.value.session.onOpen();
      // The bound on a query whose peer is gone: no timer runs while one is in flight.
      if (self.value.session.transport === Transport.Tcp) newSocketHandlerSetKeepAlive(s, true, 60);
      // Only set up the timers after all status changes are complete — the timers rely on the status to determine timeouts.
      resetConnectionTimeout(self.value, isBusy_JSMySQLConnection);
      self.value.updateReferenceType();
      return;
    } finally {
      self.drop(JSMySQLConnection);
    }
  }

  static onHandshake(self: Pinned<RefPtr<JSMySQLConnection>>, given: InternalSocket, success: i32, sslError: UsBunVerifyErrorT): void {
    let selfLives = true;
    try {
      // A server can renegotiate, which ends in another handshake event.
      if (success === 1 && !self.value.awaitsTlsHandshake()) return;
      const socket = self.value.socket;
      const newSocketHandler = anySocketAsTls(socket);
      const ssl = newSocketHandler !== null ? newSocketHandlerSslMut(newSocketHandler, true) : null;
      const nameMatches = (hostname: Bytes): boolean => {
        return hostname.length !== 0 && ssl !== null && checkServerIdentity(ssl, hostname);
      };
      let holds: boolean = success !== 1 || (sslError.errorNo !== 0 && self.value.verifiesCertificate());
      if (!holds) {
        const nativeIdentityHostname = self.value.nativeIdentityHostname();
        holds = !(nativeIdentityHostname === null || nameMatches(nativeIdentityHostname));
      }
      if (holds) {
        const v = verifyErrorToJs(sslError);
        self.value.failWithJsValue(v);
        return;
      }
      const callback = self.value.checkServerIdentityCallback();
      if (callback !== null) {
        const hostname = sslConfigServerNameBytes(self.value.tlsConfig);
        const result = failureOf(() => serverIdentityCheck(callback, socket, ssl, hostname), ThrownJSValue);
        if (result instanceof ThrownJSValue) {
          const reason = result.error;
          self.value.failWithJsValue(reason);
          return;
        }
      }
      let result: true | ThrownAnyMysqlErrorError;
      try {
        self.value.write(out => {
          self.value.session.onIdentityAccepted(out);
        });
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownAnyMysqlErrorError)) throw e;
        result = e;
      }
      if (!(result instanceof ThrownAnyMysqlErrorError)) {
        self.value.flushData();
        return;
      }
      const e = result.error;
      self.value.failFmt(e, "Failed to send handshake response");
      return;
    } finally {
      if (selfLives) self.drop(JSMySQLConnection);
    }
  }

  static onClose(self: Pinned<RefPtr<JSMySQLConnection>>, given: InternalSocket, given2: i32): void {
    try {
      switch (self.value.phase().kind) {
        case PhaseKind.Connecting:
          // The server, or a port proxy in front of one that is still starting, accepted and left.
          self.value.fail(letters("Connection closed before the connection was established"), AnyMysqlErrorError.ConnectionFailed);
          return;
        case PhaseKind.Connected:
          self.value.fail(letters("Connection closed"), AnyMysqlErrorError.ConnectionClosed);
          return;
        case PhaseKind.Failed:
          return;
      }
      unreachable();
    } finally {
      self.drop(JSMySQLConnection);
    }
    unreachable();
  }

  static onEnd(self: Pinned<RefPtr<JSMySQLConnection>>, socket: InternalSocket): void {
    "use inline";
    try {
      // no half closed sockets
      newSocketHandlerClose(socket, CLOSE_CODE_Normal);
      return;
    } finally {
      self.drop(JSMySQLConnection);
    }
  }

  static onConnectError(self: Pinned<RefPtr<JSMySQLConnection>>, given: InternalSocket, given2: i32): void {
    "use inline";
    try {
      self.value.fail(letters("Failed to connect"), AnyMysqlErrorError.ConnectionRefused);
      return;
    } finally {
      self.drop(JSMySQLConnection);
    }
  }

  static onData(self: Pinned<RefPtr<JSMySQLConnection>>, given: InternalSocket, data: Bytes): void {
    try {
      {
        using loopGuard = eventLoopEnterScope(self.value.eventLoop());
        self.value.ensureJsValueIsAlive();
        self.value.read(data);
        self.value.notifyConnected();
        retireIfIdle(self.value);
      }
      self.value.onQueueChanged();
      return;
    } finally {
      self.drop(JSMySQLConnection);
    }
  }

  static onWritable(self: Pinned<RefPtr<JSMySQLConnection>>, given: InternalSocket): void {
    "use inline";
    try {
      self.value.hasBackpressure = false;
      self.value.drainInternal();
      return;
    } finally {
      self.drop(JSMySQLConnection);
    }
  }
}
