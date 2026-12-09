"use on demand";
import { type Bytes, NOTHING } from "../../rust/bytes.ts";
import { Ref, unreachable } from "../../rust/core.ts";
import { type Aim, Ptr, aim, untilNul } from "../../rust/pointers.ts";
import { bitOf } from "dough";
import {
  OfPostgresSQLConnection,
  PostgresSQLConnection,
  postgresSQLConnectionSocketOwnerOnOpen_False,
  postgresSQLConnectionSocketOwnerOnOpen_True,
} from "../ahead.ts";
import type { ServerIdentity } from "../boringssl/index.ts";
import { ownSocket2, ownSocket3 } from "../common/traits.ts";
import { connectingSocketExtPtr } from "../model/uws-sys/connecting-socket.ts";
import type { UsSocketT } from "../model/uws-sys/us-socket.ts";
import { type RefPtr, cellCloned } from "../ptr/index.ts";
import type { Channel } from "../runtime/cli/test/parallel/channel.ts";
import { JSMySQLConnection } from "../sql-jsc/mysql/jsmy-sqlconnection.ts";
import {
  type AnySocket,
  type InternalSocket,
  anySocketDefault,
  anySocketFrom,
  newSocketHandlerFrom,
  newSocketHandlerFromConnecting,
} from "./socket.ts";

class ToValueOfSocketOwnerRef<U extends { socket2(): Aim<AnySocket> }, V extends boolean> extends Ptr<Pinned<RefPtr<U>> | null> {
  constructor(private readonly it: SocketOwnerRef<U, V>) {
    super();
  }

  get(): Pinned<RefPtr<U>> | null {
    return this.it.value;
  }

  set(x: Pinned<RefPtr<U>> | null): void {
    this.it.value = x;
  }
}

/**
 * SAFETY: the socket is replaced or detached, or the cell drops, before the socket is freed. A
 * connecting one is replaced or detached by the event that settles it, before the cell is
 * read. The cell does not become a `SocketOwner::socket`.
 */
export function newHandleCell2<SSL extends Exact<boolean>>(socket: InternalSocket, ssl: SSL): AnySocket {
  "use inline";
  return anySocketFrom(socket, ssl);
}

export function socketWithExtExt_ExtSlotChannelChannel(self: Pinned<UsSocketT>): Channel {
  return (self.ext as Gc<Ref<Channel>> | null)!.value;
}

function socketWithExtExt_31<E>(self: Pinned<UsSocketT>): E {
  return self.extPtr<E>()!;
}

function socketWithExtExt_38<E>(self: Pinned<UsSocketT>): E {
  return connectingSocketExtPtr<E>(self)!;
}

/**
 * `struct us_bun_verify_error_t` — TLS handshake verification result.
 *
 * Field is named `errorNo` so the Node-compat
 * `verifyError`/`authorizationError` paths read naturally; the C struct's
 * first member is `int error` and the layout is identical.
 */
export class UsBunVerifyErrorT implements Value {
  constructor(
    readonly errorNo: i32,
    readonly code: Bytes | null,
    readonly reason: Bytes | null,
  ) {}

  static default(): UsBunVerifyErrorT {
    return new UsBunVerifyErrorT(0, null, null);
  }

  /**
   * Borrow the BoringSSL verify-error `code` as a `CStr`, or `null` if null.
   *
   * uSockets populates `code` from BoringSSL's static error-string
   * table (`X509_verify_cert_error_string` and friends), so the pointee is
   * `'static` in practice; the borrow is conservatively tied to `&self` so
   * the accessor is sound even if a future caller heap-allocates the struct.
   */
  getCode(): Bytes | null {
    "use inline";
    if (this.code === null) return null;
    return untilNul(this.code);
  }

  /**
   * Borrow the BoringSSL verify-error `reason` as a `CStr`, or `null` if null.
   * An `EPROTO` reason is a stack buffer of the reporter: copy it before the handshake callback returns.
   */
  getReason(): Bytes | null {
    "use inline";
    if (this.reason === null) return null;
    return untilNul(this.reason);
  }

  /**
   * `code` as a byte slice (no NUL), or `b""` if null. Convenience for the
   * dominant `BunString::cloneUtf8(..)` / `EncodedSlice.utf8(..)` shape.
   */
  codeBytes(): Bytes {
    return this.getCode() ?? NOTHING;
  }

  /** `reason` as a byte slice (no NUL), or `b""` if null. */
  reasonBytes(): Bytes {
    return this.getReason() ?? NOTHING;
  }
}

export class Request implements Value {
  unused: u8 = 0;
}

/** `X509_V_ERR_HOSTNAME_MISMATCH`, from the in-handshake server identity check (`ERR_TLS_CERT_ALTNAME_INVALID`). */
export const US_BUN_VERIFY_ERROR_T_HOSTNAME_MISMATCH: i32 = 62;

/** `error` of openssl.cpp's `usSslPeerDisconnectedError`. Not an X509 code. */
export const US_BUN_VERIFY_ERROR_T_PEER_DISCONNECTED: i32 = -46;

export function onHandshake(s: Pinned<UsSocketT>, ok: boolean, err: UsBunVerifyErrorT): void {
  unreachable();
}

/** No socket: it can be one of the candidates of a connecting socket. */
function onTimeout<Self, TClass extends { rcDeref(this_: Self | null): void }>(self: Pinned<RefPtr<Self>>, classOfT: TClass): void {
  "use inline";
  try {
    return;
  } finally {
    self.drop(classOfT);
  }
}

function dispatchOpen<Self extends { socket2(): Aim<AnySocket> }, SSL extends boolean, TClass extends { rcRef(this_: Self | null): void }>(
  self: Pinned<RefPtr<Self>>,
  s: SocketWithOwner<Self, SSL>,
  classOfT: TClass,
  onOpen: (self: Pinned<RefPtr<Self>>, s: InternalSocket) => void,
  socketSelf: (self: Self) => Aim<AnySocket>,
): void {
  "use inline";
  s.attach(s.ssl, socketSelf);
  onOpen(self.clone(classOfT), s.socket);
}

function dispatchData<
  Self extends { socket2(): Aim<AnySocket> },
  SSL extends boolean,
  TClass extends { rcDeref(this_: Self | null): void; rcRef(this_: Self | null): void },
>(
  s: SocketWithOwner<Self, SSL>,
  data: Bytes,
  classOfT: TClass,
  onData: (self: Pinned<RefPtr<Self>>, given: InternalSocket, data: Bytes) => void,
): void {
  const this2 = s.owner.cloned(classOfT);
  if (this2 === null) return;
  onData(this2, s.socket, data);
}

function dispatchWritable<
  Self extends { socket2(): Aim<AnySocket> },
  SSL extends boolean,
  TClass extends { rcDeref(this_: Self | null): void; rcRef(this_: Self | null): void },
>(s: SocketWithOwner<Self, SSL>, classOfT: TClass, onWritable: (self: Pinned<RefPtr<Self>>, given: InternalSocket) => void): void {
  const this2 = s.owner.cloned(classOfT);
  if (this2 === null) return;
  onWritable(this2, s.socket);
}

function dispatchHandshake<
  Self extends { socket2(): Aim<AnySocket> },
  SSL extends boolean,
  TClass extends { rcDeref(this_: Self | null): void; rcRef(this_: Self | null): void },
>(
  s: SocketWithOwner<Self, SSL>,
  ok: i32,
  err: UsBunVerifyErrorT,
  classOfT: TClass,
  onHandshake: (self: Pinned<RefPtr<Self>>, given: InternalSocket, success: i32, sslError: UsBunVerifyErrorT) => void,
): void {
  const this2 = s.owner.cloned(classOfT);
  if (this2 === null) return;
  onHandshake(this2, s.socket, ok, err);
}

/** `enum create_bun_socket_error_t` — out-param from `us_ssl_ctx_from_options`. */
export const enum CreateBunSocketErrorT {
  none,
  load_ca_file,
  invalid_ca_file,
  invalid_ca,
  invalid_ciphers,
  invalid_crl,
  invalid_ecdh_curve,
}

/** The ref that a socket holds on its owner, which is detached from the socket when it is given up. */
export class SocketOwnerRef<O extends { socket2(): Aim<AnySocket> }, SSL extends boolean> {
  constructor(public value: Pinned<RefPtr<O>> | null) {}

  static new<O extends { socket2(): Aim<AnySocket> }, SSL extends boolean, TClass extends { rcDeref(this_: O | null): void }>(
    owner: Pinned<RefPtr<O>> | null,
    classOfT: TClass,
  ): SocketOwnerRef<O, SSL> {
    "use inline";
    return new SocketOwnerRef<O, SSL>(owner);
  }

  cloned<TClass extends { rcDeref(this_: O | null): void; rcRef(this_: O | null): void }>(classOfT: TClass): Pinned<RefPtr<O>> | null {
    "use inline";
    return cellCloned<O, TClass>(new ToValueOfSocketOwnerRef<O, SSL>(this), classOfT);
  }

  take<TClass extends { rcDeref(this_: O | null): void }, O extends { socket2(): Aim<AnySocket> }>(
    this: SocketOwnerRef<O, SSL>,
    classOfT: TClass,
    socket: (self: O) => Aim<AnySocket>,
  ): Pinned<RefPtr<O>> | null {
    const owner = this.value;
    this.value = null;
    if (owner === null) return null;
    let oldLives = true;
    try {
      const to = socket(owner.value);
      aim<AnySocket>(to, anySocketDefault());
      oldLives = false;
      return owner;
    } finally {
      if (oldLives) owner.drop(classOfT);
    }
  }

  /**
   * Lends the ref without counting.
   *
   * SAFETY: `f` cannot close the socket or take the ref before its last use of what it is lent.
   */
  withOwner(f: (a: Pinned<RefPtr<O>>) => void): true | null {
    "use inline";
    const copy_ = this.value;
    if (copy_ !== null) {
      f(copy_);
      return true;
    }
    return null;
  }

  /**
   * Lends the ref without counting.
   *
   * SAFETY: `f` cannot close the socket or take the ref before its last use of what it is lent.
   */
  withOwnerServerIdentity(f: (a: Pinned<RefPtr<O>>) => ServerIdentity): ServerIdentity | null {
    "use inline";
    const copy_ = this.value;
    return copy_ !== null ? f(copy_) : null;
  }

  dropSelf(): void {
    "use inline";
    const owner = this.value;
    if (owner !== null) {
      const to = owner.value.socket2();
      aim<AnySocket>(to, anySocketDefault());
    }
  }
}

/** From best to worst. */
export const enum SendStatus {
  Success,
  Backpressure,
  Dropped,
}

class SocketWithOwner<O extends { socket2(): Aim<AnySocket> }, SSL extends Exact<boolean>> implements Value {
  constructor(
    readonly owner: SocketOwnerRef<O, SSL>,
    readonly socket: InternalSocket,
    readonly ssl: SSL,
  ) {}

  static fromEvent<O extends { socket2(): Aim<AnySocket> }, SSL extends Exact<boolean>>(
    s: Pinned<UsSocketT>,
    ssl: SSL,
  ): SocketWithOwner<O, SSL> {
    "use inline";
    const owner = socketWithExtExt_31<SocketOwnerRef<O, SSL>>(s);
    const socket = newSocketHandlerFrom(s);
    return new SocketWithOwner<O, SSL>(owner, socket, ssl);
  }

  /** Stores the socket in its owner. */
  attach<U extends Exact<boolean>>(ssl: U, socketO: (self: O) => Aim<AnySocket>): void {
    this.owner.withOwner(owner => {
      const to = socketO(owner.value);
      aim<AnySocket>(to, newHandleCell2(this.socket, ssl));
    });
  }
}

export class RefPtrHandler<O, SSL extends boolean> implements Value {
  static get HAS_ON_END(): true {
    return true;
  }

  static HAS_ON_HANDSHAKE<SSL extends Exact<boolean>>(ssl: SSL): boolean {
    return ssl;
  }

  static get HAS_ON_TIMEOUT(): false {
    return false;
  }

  static onOpen<O extends { socket2(): Aim<AnySocket> }, SSL extends Exact<boolean>, TClass extends { rcRef(this_: O | null): void }>(
    s: Pinned<UsSocketT>,
    classOfT: TClass,
    ssl: SSL,
    onOpen: (self: Pinned<RefPtr<O>>, s: InternalSocket) => void,
    socket: (self: O) => Aim<AnySocket>,
  ): void {
    const s2 = SocketWithOwner.fromEvent<O, SSL>(s, ssl);
    s2.owner.withOwner(this_ => {
      dispatchOpen(this_, s2, classOfT, onOpen, socket);
    });
  }

  static onData<
    O extends { socket2(): Aim<AnySocket> },
    SSL extends Exact<boolean>,
    TClass extends { rcDeref(this_: O | null): void; rcRef(this_: O | null): void },
  >(
    s: Pinned<UsSocketT>,
    data: Bytes,
    classOfT: TClass,
    ssl: SSL,
    onData: (self: Pinned<RefPtr<O>>, given: InternalSocket, data: Bytes) => void,
  ): void {
    "use inline";
    dispatchData(SocketWithOwner.fromEvent<O, SSL>(s, ssl), data, classOfT, onData);
  }

  static onWritable<
    O extends { socket2(): Aim<AnySocket> },
    SSL extends Exact<boolean>,
    TClass extends { rcDeref(this_: O | null): void; rcRef(this_: O | null): void },
  >(s: Pinned<UsSocketT>, classOfT: TClass, ssl: SSL, onWritable: (self: Pinned<RefPtr<O>>, given: InternalSocket) => void): void {
    "use inline";
    dispatchWritable(SocketWithOwner.fromEvent<O, SSL>(s, ssl), classOfT, onWritable);
  }

  static onHandshake<
    O extends { socket2(): Aim<AnySocket> },
    SSL extends Exact<boolean>,
    TClass extends { rcDeref(this_: O | null): void; rcRef(this_: O | null): void },
  >(
    s: Pinned<UsSocketT>,
    ok: boolean,
    err: UsBunVerifyErrorT,
    classOfT: TClass,
    ssl: SSL,
    onHandshake: (self: Pinned<RefPtr<O>>, given: InternalSocket, success: i32, sslError: UsBunVerifyErrorT) => void,
  ): void {
    dispatchHandshake(SocketWithOwner.fromEvent<O, SSL>(s, ssl), bitOf(ok), err, classOfT, onHandshake);
  }

  static onTimeout<
    O extends { socket2(): Aim<AnySocket> },
    SSL extends boolean,
    TClass extends { rcDeref(this_: O | null): void; rcRef(this_: O | null): void },
  >(s: Pinned<UsSocketT>, classOfT: TClass): void {
    const this_: Pinned<RefPtr<O>> | null = socketWithExtExt_31<SocketOwnerRef<O, SSL>>(s).cloned(classOfT);
    if (this_ === null) return;
    const this2: Pinned<RefPtr<O>> = this_;
    onTimeout(this_, classOfT);
  }

  static onEnd<
    O extends { socket2(): Aim<AnySocket> },
    SSL extends boolean,
    TClass extends { rcDeref(this_: O | null): void; rcRef(this_: O | null): void },
  >(s: Pinned<UsSocketT>, classOfT: TClass, onEnd: (self: Pinned<RefPtr<O>>, socket: InternalSocket) => void): void {
    const this2 = socketWithExtExt_31<SocketOwnerRef<O, SSL>>(s).cloned(classOfT);
    if (this2 === null) return;
    onEnd(this2, newSocketHandlerFrom(s));
  }

  static onClose<SSL extends boolean, TClass extends { rcDeref(this_: U | null): void }, U extends { socket2(): Aim<AnySocket> }>(
    s: Pinned<UsSocketT>,
    code: i32,
    classOfT: TClass,
    socket: (self: U) => Aim<AnySocket>,
    onClose: (self: Pinned<RefPtr<U>>, given: InternalSocket, given2: i32) => void,
  ): void {
    const this2 = socketWithExtExt_31<SocketOwnerRef<U, SSL>>(s).take(classOfT, socket);
    if (this2 === null) return;
    onClose(this2, newSocketHandlerFrom(s), code);
  }

  static onConnectingError<SSL extends boolean, TClass extends { rcDeref(this_: U | null): void }, U extends { socket2(): Aim<AnySocket> }>(
    c: Pinned<UsSocketT>,
    code: i32,
    classOfT: TClass,
    socket: (self: U) => Aim<AnySocket>,
    onConnectError: (self: Pinned<RefPtr<U>>, given: InternalSocket, given2: i32) => void,
  ): void {
    const this2 = socketWithExtExt_38<SocketOwnerRef<U, SSL>>(c).take(classOfT, socket);
    if (this2 === null) return;
    onConnectError(this2, newSocketHandlerFromConnecting(c), code);
  }
}

export class OfRefPtrHandlerJSMySQLConnectionFalse {
  static onOpen2(s: Pinned<UsSocketT>): void {
    "use inline";
    return RefPtrHandler.onOpen(s, JSMySQLConnection, false, JSMySQLConnection.onOpen, ownSocket2);
  }

  static onData2(s: Pinned<UsSocketT>, data: Bytes): void {
    "use inline";
    return RefPtrHandler.onData(s, data, JSMySQLConnection, false, JSMySQLConnection.onData);
  }

  static onWritable2(s: Pinned<UsSocketT>): void {
    "use inline";
    return RefPtrHandler.onWritable(s, JSMySQLConnection, false, JSMySQLConnection.onWritable);
  }

  static onEnd2(s: Pinned<UsSocketT>): void {
    "use inline";
    return RefPtrHandler.onEnd<JSMySQLConnection, false, typeof JSMySQLConnection>(s, JSMySQLConnection, JSMySQLConnection.onEnd);
  }

  static onClose2(s: Pinned<UsSocketT>, code: i32): void {
    "use inline";
    return RefPtrHandler.onClose<false, typeof JSMySQLConnection, JSMySQLConnection>(
      s,
      code,
      JSMySQLConnection,
      ownSocket2,
      JSMySQLConnection.onClose,
    );
  }

  static onTimeout2(s: Pinned<UsSocketT>): void {
    "use inline";
    return RefPtrHandler.onTimeout<JSMySQLConnection, false, typeof JSMySQLConnection>(s, JSMySQLConnection);
  }

  static onConnectingError2(c: Pinned<UsSocketT>, code: i32): void {
    "use inline";
    return RefPtrHandler.onConnectingError<false, typeof JSMySQLConnection, JSMySQLConnection>(
      c,
      code,
      JSMySQLConnection,
      ownSocket2,
      JSMySQLConnection.onConnectError,
    );
  }

  static HAS_ON_HANDSHAKE(): boolean {
    "use inline";
    return RefPtrHandler.HAS_ON_HANDSHAKE<false>(false);
  }

  static onHandshake2(s: Pinned<UsSocketT>, ok: boolean, err: UsBunVerifyErrorT): void {
    "use inline";
    return RefPtrHandler.onHandshake(s, ok, err, JSMySQLConnection, false, JSMySQLConnection.onHandshake);
  }
}

export class OfRefPtrHandlerJSMySQLConnectionTrue {
  static onOpen2(s: Pinned<UsSocketT>): void {
    "use inline";
    return RefPtrHandler.onOpen(s, JSMySQLConnection, true, JSMySQLConnection.onOpen, ownSocket3);
  }

  static onData2(s: Pinned<UsSocketT>, data: Bytes): void {
    "use inline";
    return RefPtrHandler.onData(s, data, JSMySQLConnection, true, JSMySQLConnection.onData);
  }

  static onWritable2(s: Pinned<UsSocketT>): void {
    "use inline";
    return RefPtrHandler.onWritable(s, JSMySQLConnection, true, JSMySQLConnection.onWritable);
  }

  static onEnd2(s: Pinned<UsSocketT>): void {
    "use inline";
    return RefPtrHandler.onEnd<JSMySQLConnection, true, typeof JSMySQLConnection>(s, JSMySQLConnection, JSMySQLConnection.onEnd);
  }

  static onClose2(s: Pinned<UsSocketT>, code: i32): void {
    "use inline";
    return RefPtrHandler.onClose<true, typeof JSMySQLConnection, JSMySQLConnection>(
      s,
      code,
      JSMySQLConnection,
      ownSocket3,
      JSMySQLConnection.onClose,
    );
  }

  static onTimeout2(s: Pinned<UsSocketT>): void {
    "use inline";
    return RefPtrHandler.onTimeout<JSMySQLConnection, true, typeof JSMySQLConnection>(s, JSMySQLConnection);
  }

  static onConnectingError2(c: Pinned<UsSocketT>, code: i32): void {
    "use inline";
    return RefPtrHandler.onConnectingError<true, typeof JSMySQLConnection, JSMySQLConnection>(
      c,
      code,
      JSMySQLConnection,
      ownSocket3,
      JSMySQLConnection.onConnectError,
    );
  }

  static HAS_ON_HANDSHAKE(): boolean {
    "use inline";
    return RefPtrHandler.HAS_ON_HANDSHAKE<true>(true);
  }

  static onHandshake2(s: Pinned<UsSocketT>, ok: boolean, err: UsBunVerifyErrorT): void {
    "use inline";
    return RefPtrHandler.onHandshake<JSMySQLConnection, true, typeof JSMySQLConnection>(
      s,
      ok,
      err,
      JSMySQLConnection,
      true,
      JSMySQLConnection.onHandshake,
    );
  }
}

export class OfRefPtrHandlerPostgresSQLConnectionFalse {
  static onOpen2(s: Pinned<UsSocketT>): void {
    "use inline";
    return RefPtrHandler.onOpen(s, OfPostgresSQLConnection, false, postgresSQLConnectionSocketOwnerOnOpen_False, ownSocket2);
  }

  static onData2(s: Pinned<UsSocketT>, data: Bytes): void {
    "use inline";
    return RefPtrHandler.onData(s, data, OfPostgresSQLConnection, false, PostgresSQLConnection.socketOwnerOnData);
  }

  static onWritable2(s: Pinned<UsSocketT>): void {
    "use inline";
    return RefPtrHandler.onWritable(s, OfPostgresSQLConnection, false, PostgresSQLConnection.onWritable);
  }

  static onEnd2(s: Pinned<UsSocketT>): void {
    "use inline";
    return RefPtrHandler.onEnd<PostgresSQLConnection, false, typeof OfPostgresSQLConnection>(
      s,
      OfPostgresSQLConnection,
      PostgresSQLConnection.onEnd,
    );
  }

  static onClose2(s: Pinned<UsSocketT>, code: i32): void {
    "use inline";
    return RefPtrHandler.onClose<false, typeof OfPostgresSQLConnection, PostgresSQLConnection>(
      s,
      code,
      OfPostgresSQLConnection,
      ownSocket2,
      PostgresSQLConnection.socketOwnerOnClose,
    );
  }

  static onTimeout2(s: Pinned<UsSocketT>): void {
    "use inline";
    return RefPtrHandler.onTimeout<PostgresSQLConnection, false, typeof OfPostgresSQLConnection>(s, OfPostgresSQLConnection);
  }

  static onConnectingError2(c: Pinned<UsSocketT>, code: i32): void {
    "use inline";
    return RefPtrHandler.onConnectingError<false, typeof OfPostgresSQLConnection, PostgresSQLConnection>(
      c,
      code,
      OfPostgresSQLConnection,
      ownSocket2,
      PostgresSQLConnection.socketOwnerOnConnectError,
    );
  }

  static HAS_ON_HANDSHAKE(): boolean {
    "use inline";
    return RefPtrHandler.HAS_ON_HANDSHAKE<false>(false);
  }

  static onHandshake2(s: Pinned<UsSocketT>, ok: boolean, err: UsBunVerifyErrorT): void {
    "use inline";
    return RefPtrHandler.onHandshake(s, ok, err, OfPostgresSQLConnection, false, PostgresSQLConnection.socketOwnerOnHandshake);
  }
}

export class OfRefPtrHandlerPostgresSQLConnectionTrue {
  static onOpen2(s: Pinned<UsSocketT>): void {
    "use inline";
    return RefPtrHandler.onOpen(s, OfPostgresSQLConnection, true, postgresSQLConnectionSocketOwnerOnOpen_True, ownSocket3);
  }

  static onData2(s: Pinned<UsSocketT>, data: Bytes): void {
    "use inline";
    return RefPtrHandler.onData(s, data, OfPostgresSQLConnection, true, PostgresSQLConnection.socketOwnerOnData);
  }

  static onWritable2(s: Pinned<UsSocketT>): void {
    "use inline";
    return RefPtrHandler.onWritable(s, OfPostgresSQLConnection, true, PostgresSQLConnection.onWritable);
  }

  static onEnd2(s: Pinned<UsSocketT>): void {
    "use inline";
    return RefPtrHandler.onEnd<PostgresSQLConnection, true, typeof OfPostgresSQLConnection>(
      s,
      OfPostgresSQLConnection,
      PostgresSQLConnection.onEnd,
    );
  }

  static onClose2(s: Pinned<UsSocketT>, code: i32): void {
    "use inline";
    return RefPtrHandler.onClose<true, typeof OfPostgresSQLConnection, PostgresSQLConnection>(
      s,
      code,
      OfPostgresSQLConnection,
      ownSocket3,
      PostgresSQLConnection.socketOwnerOnClose,
    );
  }

  static onTimeout2(s: Pinned<UsSocketT>): void {
    "use inline";
    return RefPtrHandler.onTimeout<PostgresSQLConnection, true, typeof OfPostgresSQLConnection>(s, OfPostgresSQLConnection);
  }

  static onConnectingError2(c: Pinned<UsSocketT>, code: i32): void {
    "use inline";
    return RefPtrHandler.onConnectingError<true, typeof OfPostgresSQLConnection, PostgresSQLConnection>(
      c,
      code,
      OfPostgresSQLConnection,
      ownSocket3,
      PostgresSQLConnection.socketOwnerOnConnectError,
    );
  }

  static HAS_ON_HANDSHAKE(): boolean {
    "use inline";
    return RefPtrHandler.HAS_ON_HANDSHAKE<true>(true);
  }

  static onHandshake2(s: Pinned<UsSocketT>, ok: boolean, err: UsBunVerifyErrorT): void {
    "use inline";
    return RefPtrHandler.onHandshake<PostgresSQLConnection, true, typeof OfPostgresSQLConnection>(
      s,
      ok,
      err,
      OfPostgresSQLConnection,
      true,
      PostgresSQLConnection.socketOwnerOnHandshake,
    );
  }
}
