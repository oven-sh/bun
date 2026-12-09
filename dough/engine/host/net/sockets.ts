"use dough";
import { Descriptor, errorOf, sys, withLatin1 } from "dough";
import type { Errno } from "dough";
import { Tls, TlsState } from "../../../bun/crypto/tls.ts";
import { isOfLookUp } from "../../../bun/dns/at-once.ts";
import { dial, NOT_FOUND } from "../../../bun/dns/dial.ts";
import { Address, literalAddress } from "../../../bun/net/address.ts";
import { imagination } from "../../../bun/net/imagined.ts";
import { soon, Task, Watched } from "../../../bun/net/poller.ts";
import { Err, Peer, Socket } from "../../../bun/net/socket.ts";
import * as E from "../../index.ts";
import { Args, JSObject, P, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { builtin } from "../builtins.ts";
import { checkpoint } from "../loop.ts";
import { errorOfSystem, invalidArgument } from "../system.ts";
import { BlobObject } from "./blob.ts";
import { Message } from "./body.ts";
import { PipeLine, StreamLine } from "./duplex.ts";
import { lookUpError } from "./fetch-call.ts";
import { ListenerObject } from "./listeners.ts";
import { NodeSocket } from "./node-socket.ts";
import { binaryValue, withPayload } from "./server-websocket.ts";
import { copyOf, integerIn, isBinary, isInteger, newError, option, outOfRange, refuse, systemError, todo, unwrapped, utf8 } from "./shared.ts";
import { Given, Handlers, On, SocketOptions, tlsFrom } from "./socket-handlers.ts";
import { SecureContext, Security, usualSecurity } from "./tls-options.ts";
import { Handshaking } from "./socket-handshake.ts";
import { Closing, Completion, Deaf, Outcome, Tap } from "./socket-state.ts";

const NOTHING = new Uint8Array(0);
const BAD_DESCRIPTOR = -9;

class Link extends Peer implements Alone {
  constructor(
    private readonly owner: SocketObject,
    private readonly socket: Socket,
  ) {
    super();
  }

  opened(): void {
    this.owner.opened();
  }

  secured(tls: Tls): void {
    this.owner.comeBackTo(this.socket);
    this.owner.secured(tls);
  }

  broken(tls: Tls): void {
    this.owner.comeBackTo(this.socket);
    this.owner.broken(tls);
  }

  asked(tls: Tls): boolean {
    return this.owner.asked(tls);
  }

  refused(): void {
    this.owner.drained();
  }

  sentSome(error: int): void {
    this.owner.sentSome(error);
  }

  renegotiated(tls: Tls): void {
    this.owner.renegotiated(tls);
  }

  noted(tls: Tls): void {
    this.owner.noted(tls);
  }

  received(bytes: Uint8Array): void {
    this.owner.comeBackTo(this.socket);
    this.owner.received(bytes);
  }

  overheard(bytes: Uint8Array): void {
    this.owner.more.twin?.received(bytes);
  }

  drained(): void {
    this.owner.drained();
  }

  ended(): void {
    if (this.socket.allowsHalfOpen) this.owner.ended();
  }

  closed(error: int): void {
    this.owner.closed(error, this.socket);
  }

  timedOut(): void {
    this.owner.timedOut();
  }
}

class NotFound extends Task {
  constructor(
    private readonly socket: SocketObject,
    private readonly handlers: Handlers,
  ) {
    super();
  }

  run(): void {
    if (this.socket.handlers === this.handlers) this.socket.failToConnect(NOT_FOUND);
  }
}

export function payloadOf(data: JS, encoding: JS): JS {
  if (isBinary(data)) return data;
  if (data instanceof E.StringObject) return payloadOf(E.toStr(data), encoding);
  if (typeof data === "string") {
    if (encoding === undefined || encoding === "utf8" || encoding === "utf-8") return data;
    const buffer = E.getV(builtin("buffer"), "Buffer"), name = unwrapped(encoding);
    return E.call1(E.getV(buffer, "isEncoding"), undefined, name) === true ? E.call2(E.getV(buffer, "from"), undefined, data, name) : data;
  }
  const blob = data instanceof Message ? data.takeInMemory() : data;
  if (!(blob instanceof BlobObject)) invalidArgument("data", "of type string, buffer, or blob", data);
  if (blob.file !== null) throw newError("File blob not supported yet in this function.");
  return blob;
}

/** -1 if it is not given */
function position(v: JS, name: string, label: string): number {
  if (v === undefined) return -1;
  if (!isInteger(v)) refuse('Expected ' + name + " to be a integer for '" + label + "'.");
  return E.toNumber(v) < 0 ? outOfRange(name, ">= 0 and <= 9007199254740991", v) : E.toNumber(v);
}

export function adopt(number: i32): Descriptor | Errno {
  const fd = Descriptor.isOwned(number) && !Watched.has(number) ? sys.duplicate(number, 1030, 3) : Descriptor.adopt(number);
  if (typeof fd !== "number") sys.setFlags(fd, 4, 0o4000);
  return fd;
}

export class SocketObject extends Handshaking {
  // ── the beginning ──

  private attach(socket: Socket): void {
    this.socket = socket;
    socket.peer = new Link(this, socket);
    socket.allowsHalfOpen = true;
  }

  comeBackTo(socket: Socket): void {
    if (this.handlers !== null) this.socket = socket;
  }

  private configure(options: SocketOptions): void {
    this.handlers = options.handlers;
    this.data = options.data;
    this.secureWith(options.security);
    this.hostname = options.hostname;
    this.pausesOnConnect = options.pausesOnConnect;
    this.endsWithPeer = !options.allowsHalfOpen;
  }

  accept(socket: Socket, listener: ListenerObject): void {
    this.configure(listener.options);
    this.data = listener.data;
    this.listener = listener;
    this.isTlsServer = true;
    this.attach(socket);
    this.holdLoop(true);
    if (listener.options.hasUsualTimeout) socket.setTimeout((this.timeout = 120));
    this.opened();
  }

  /** `http` has the connection and its events. */
  acceptFor(http: NodeSocket, socket: Socket, handlers: Handlers, data: JS, security: Security | null): void {
    this.http = http;
    this.socket = socket;
    this.handlers = handlers;
    this.data = data;
    this.secureWith(security);
    this.isTlsServer = this.isHeldByServer = this.hasNoDelay = true;
    this.opened();
  }

  /** It is closed, which `closed` is going to tell. */
  forgetConnection(): void {
    this.read = this.bytesRead;
    this.written = this.bytesWritten;
    this.socket = this.http = null;
  }

  closedWithServer(error: int, isSilent: boolean): void {
    this.isHeldByServer = false;
    if (isSilent) this.handlers = null;
    this.closed(error, null);
  }

  countWritten(count: number): void {
    this.written += count;
  }

  /** After `forgetConnection` */
  leaveHttp(socket: Socket): void {
    this.isHeldByServer = false;
    this.attach(socket);
    socket.setTimeout(0);
    this.holdLoop(this.holdsLoopOnceOpen);
    if (!this.isPaused) socket.resume();
    if (socket.out.length > 0) this.drained();
  }

  /** Null unless it has come from a server with these handlers, and is free for something else */
  forWebSocket(handlers: Handlers | null): Socket | null {
    const socket = this.socket;
    return this.handlers === handlers && !this.isHeldByServer && socket?.canSend === true && socket.out.length === 0 ? socket : null;
  }

  becameWebSocket(handshake: int): void {
    this.isHeldByServer = true;
    this.written += handshake;
    this.holdLoop(false);
    this.resume();
  }

  private static dial(options: SocketOptions, from: Address | null): Socket | Errno {
    if (options.unix !== "") return Socket.connectTo(options.unix);
    if (options.isWriteOnly) return PipeLine.open(options.fd);
    if (options.hostname === "") {
      const fd = adopt(options.fd);
      return typeof fd === "number" ? fd : Socket.of(fd, options.pausesOnConnect, false, fd.number === options.fd);
    }
    return dial(options.hostname, options.port, from);
  }

  /** False if somebody else has a say in it */
  private dropSilently(): boolean {
    if (this.isHeldByServer || this.socket?.line instanceof PipeLine || this.more.stream !== null || (this.socket === null && this.closing !== null)) return false;
    this.discardQueued();
    const old = this.letGo();
    this.isOpen = this.endsWhenFlushed = this.hasTail = this.isAuthorized = this.hasShakenHands = this.isRejected = this.hasNoDelay = false;
    this.more.trouble = this.closing = null;
    this.more.cached = null;
    if (old === null) return true;
    this.read = 0;
    this.more.twin?.letGo();
    old.peer = new Deaf();
    old.reset();
    return true;
  }

  connect(options: SocketOptions): JS {
    const from = options.localAddress === "" ? null : literalAddress(options.localAddress, options.localPort);
    options.security?.settle();
    const promise = E.newPromise();
    options.handlers.promise = promise;
    if (!this.dropSilently()) return undefined;
    this.configure(options);
    this.holdLoop(true);
    const socket = SocketObject.dial(options, from);
    if (socket === NOT_FOUND) {
      soon(new NotFound(this, options.handlers));
    } else if (typeof socket === "number") {
      this.failToConnect(socket === -36 && options.unix !== "" ? -22 : socket);
    } else {
      this.attach(socket);
      if (!socket.isConnecting) this.opened();
    }
    return promise;
  }

  private connectError(error: int): JSObject {
    if (isOfLookUp(error)) return lookUpError(realm.errorProto, this.hostname, error);
    const known = error || Err.Refused;
    return errorOfSystem(realm.errorProto, "Failed to connect", errorOf(known, "connect", "").code, "", "connect", "", known);
  }

  neverOpened(): void {
    const socket = this.socket;
    if (socket !== null) socket.peer = new Deaf();
    socket?.close();
    this.isOpen = false;
    this.failToConnect(Err.Refused);
  }

  failToConnect(error: int): void {
    this.tellOfFailure(error);
    const twin = this.more.twin;
    if (twin === null || this.socket !== null) return;
    this.more.twin = null;
    twin.closed(0, null);
  }

  private tellOfFailure(error: int): void {
    const handlers = this.handlers;
    this.discardQueued();
    this.socket = this.more.security = null;
    this.holdLoop(false);
    if (handlers === null) return;
    const handler = handlers.on(On.ConnectError);
    if (handler === null) return handlers.takePromise()?.reject(this.connectError(error));
    let hasThrown = false;
    const result = handler.call(this, this, this.connectError(error), undefined, 2, thrown => {
      hasThrown = true;
      return thrown;
    });
    const promise = handlers.takePromise();
    if (hasThrown || result instanceof E.ErrorObject) return promise === null ? this.report(handlers, result) : promise.reject(result);
    if (promise === null) return;
    promise.handled = true;
    promise.reject(this.connectError(error));
  }

  // ── events ──

  opened(early: Uint8Array = NOTHING): void {
    const { handlers, socket } = this, security = this.more.security;
    if (handlers === null || socket === null) return;
    this.isOpen = true;
    this.isPaused = false;
    if (!this.holdsLoopOnceOpen) this.holdLoop(false);
    this.holdsLoopOnceOpen = true;
    if (security === null) this.pauseOnce();
    else socket.hold();
    this.more.context = security?.someContext(this.isTlsServer) ?? null;
    handlers.takePromise()?.resolve(this);
    if (security === null || handlers.on(On.Handshake) !== null) this.announce(handlers);
    if (security === null) return this.socket === socket && this.queued > 0 ? socket.tryAgain() : undefined;
    checkpoint();
    this.startTls(socket, early);
  }

  private announce(handlers: Handlers): void {
    let hasThrown = false;
    const result = handlers.on(On.Open)?.call(this, this, undefined, undefined, 1, thrown => {
      hasThrown = true;
      return thrown;
    });
    if (!hasThrown && !(result instanceof E.ErrorObject)) return;
    this.report(handlers, result);
    this.retire();
  }

  private passOn(tap: Tap, socket: Socket, bytes: Uint8Array): void {
    using cork = socket.cork();
    this.isWithTap = true;
    tap.received(bytes);
    this.isWithTap = false;
    if (socket.out.length > 0 && socket.send(NOTHING) < 0) socket.close();
    this.more.stream?.goOn();
  }

  /** What is little waits until the tap is done with what has come in. */
  sendFromTap(bytes: Uint8Array): int {
    const socket = this.socket;
    if (socket === null || !this.takesWrites) return 0;
    const goesNow = !this.isWithTap || socket.blocked || bytes.length > socket.out.spare;
    const sent = goesNow ? socket.send(bytes) : (socket.out.add(bytes), bytes.length);
    if (sent > 0) this.written += sent;
    return this.isSecure ? Math.max(sent, 0) : sent;
  }

  received(bytes: Uint8Array): void {
    const { handlers, tap, socket } = this;
    this.read += bytes.length;
    if (this.isRejected && !this.hadSession) return;
    if (tap !== null && socket !== null) return this.passOn(tap, socket, bytes);
    if (handlers === null || handlers.on(On.Data) === null) return;
    const value = E.attempt<JS>(() => binaryValue(bytes, handlers.binaryType), thrown => void this.report(handlers, thrown));
    if (value !== undefined) this.tell(On.Data, value, undefined, 2);
    checkpoint();
  }

  drained(): void {
    const { handlers, socket } = this;
    if (handlers === null || socket === null) return;
    if (this.tap !== null) return this.tap.drained();
    if (socket.refusal !== 0) return this.hasPendingWrite ? this.failQueued(socket.refusal, true) : undefined;
    if (handlers.on(On.Drain) === null && this.outcome === Outcome.None && !this.endsWhenFlushed) return;
    if (!this.flush() || this.socket === null || this.hasUnsent) return;
    if (this.outcome !== Outcome.Owed) return this.tell(On.Drain, undefined, undefined, 1);
    if (this.holdsRecords) return;
    this.outcome = Outcome.None;
    this.complete(handlers, 0);
  }

  sentSome(error: int): void {
    if (error < 0 && this.socket !== null && !this.isSecure) this.failQueued(error, false);
    else this.timeTail();
  }

  ended(): void {
    const isEarly = this.more.security !== null && !this.hasShakenHands && this.http === null && this.more.stream === null;
    if (isEarly) return this.closeAndLetGo(Closing.Curtly);
    if (this.socket === null || this.handlers === null) return;
    if (this.handlers.on(On.End) !== null) {
      this.tell(On.End, undefined, undefined, 1);
      checkpoint();
      if (!this.endsWithPeer || this.socket === null || this.http !== null || this.more.stream !== null) return;
    } else if (!this.hasUnsent) {
      this.holdLoop(false);
      return this.retire();
    }
    this.endsWhenFlushed = true;
    this.closeIfFlushed();
  }

  timedOut(): void {
    if (this.socket === null) return;
    const wasWaiting = this.waitsToSendTail;
    this.tell(On.Timeout, undefined, undefined, 1);
    checkpoint();
    if (!wasWaiting || !this.waitsToSendTail) return;
    this.lose(Err.TimedOut, false);
    this.retire();
  }

  private errorOfClosing(failed: int, error: int, lostTail: boolean): JS {
    if (failed !== 0) return systemError(failed, "write", "");
    if (this.outcome === Outcome.Reset) return systemError(Err.Reset, "read", "");
    return error < 0 ? systemError(error, "read", "") : lostTail ? systemError(Err.Canceled, "write", "") : undefined;
  }

  closed(code: int, from: Socket | null): void {
    if (!this.isOpen && this.handlers !== null) return this.failToConnect(code);
    const refusal = from?.refusal ?? 0;
    const error = from?.tls?.state === TlsState.Failed || (this.isSecure && this.tap !== null && refusal !== 0) ? 0 : code;
    if (refusal !== 0 || (error === 0 && from?.sentEnd === false)) this.interrupted(from);
    const handlers = this.handlers, twin = this.more.twin;
    if (this.more.servesAlone) this.more.security?.leave();
    const hadUnsent = (this.more.above === null && from?.lostPlain === true) || (this.isSecure && this.hasTail && !this.isLost);
    this.closing = this.more.twin = this.more.context = this.more.security = null;
    this.letGo();
    if (handlers === null) return twin?.closed(code, from);
    if (error < 0 && refusal !== 0 && (hadUnsent || this.outcome === Outcome.Owed)) this.lose(refusal, true);
    const failed = this.outcome === Outcome.Failed ? this.more.failure : 0;
    const told = this.errorOfClosing(failed, error, this.endsWhenFlushed && hadUnsent && handlers.on(On.Written) === null);
    if (failed !== 0) this.outcome = Outcome.None;
    this.discardQueued();
    twin?.closed(code, from);
    this.holdLoop(false);
    if (failed !== 0) this.complete(handlers, failed);
    this.tell(On.Close, told, undefined, 2);
    this.listener?.forget(this);
    if (this.handlers !== handlers) return;
    this.isOpen = false;
    this.handlers = null;
  }

  // ── what scripts do ──

  private get isDetached(): boolean {
    return this.socket === null;
  }

  get bytesWritten(): number {
    return this.written + (this.http?.current?.written ?? 0);
  }

  get bytesRead(): number {
    return this.http?.bytesRead ?? this.read;
  }

  get queueSize(): number {
    return this.http !== null ? this.http.unsent : this.queued + (this.socket?.sealed ?? 0);
  }

  get readyState(): int {
    const socket = this.socket;
    return socket === null ? -1 : socket.isClosed ? 0 : socket.isConnecting ? 2 : 1;
  }

  /** False if it cannot send any more */
  flush(): boolean {
    const socket = this.socket;
    if (socket === null || this.isRejected) return true;
    const error = this.queued > 0 ? socket.flushOutOfTurn() : 0;
    if (error < 0) return this.failQueued(error, false), false;
    this.awaitsHandshake &&= !this.hasShakenHands || this.queued > 0;
    this.more.stream?.goOn();
    this.closeIfFlushed();
    return true;
  }

  /** How many bytes are on their way, -1 if it takes none, or an error. */
  private send(bytes: Uint8Array, ends: boolean, keeps: boolean): int {
    const { socket, http } = this;
    if (socket === null || !this.takesWrites) return -1;
    this.endsWhenFlushed ||= ends;
    this.answeredAfterEnd ||= socket.tls?.state === TlsState.Ended;
    if (bytes.length === 0) {
      this.awaitsHandshake = this.isSecure && (!this.hasShakenHands || this.queued > 0);
      return this.awaitsHandshake ? -1 : 0;
    }
    if (socket.sealed > 0) socket.flushOutOfTurn();
    const sent = http !== null ? http.write(bytes) : this.more.above !== null ? Math.max(socket.sendBelowTls(bytes), 0) : socket.send(bytes);
    if (sent < 0) socket.stopAskingForRoom();
    this.written += keeps ? bytes.length : Math.max(sent, 0);
    if (!keeps || sent < 0 || sent === bytes.length) return sent;
    socket.out.add(bytes.subarray(sent));
    if (!socket.out.hasGap) return sent;
    this.written -= bytes.length - sent;
    return Err.NoMemory;
  }

  private conclude(sent: int, total: int): JS {
    if (sent === Err.NoMemory) {
      this.lose(sent, false);
      this.closeAndLetGo(Closing.WithReset);
    } else if (sent < -1) {
      this.failQueued(sent, false);
    } else if (sent === total) {
      this.hasTail ||= total > 0 && this.holdsRecords;
      this.flush();
    } else if (this.waitsToSendTail) {
      this.hasTail = true;
      this.timeTail();
    }
    return sent < 0 ? -1 : this.more.above === null ? total : sent;
  }

  write(args: Args, ends: boolean): JS {
    if (this.socket === null) return -1;
    let total = 0;
    let sent = 0;
    if (args.at(0) === undefined) {
      this.endsWhenFlushed ||= ends;
    } else if (this.hasUnsent) {
      sent = -1;
    } else {
      const isThird = typeof unwrapped(args.at(2)) === "string";
      const isSecond = !isThird && typeof unwrapped(args.at(1)) === "string";
      const encoding = isThird ? args.at(2) : isSecond ? args.at(1) : args.at(3);
      const offset = isSecond ? undefined : args.at(1);
      const length = isThird ? undefined : args.at(2);
      if (encoding !== undefined && (offset !== undefined || length !== undefined)) {
        todo("Support encoding with offset and length altogether. Only either encoding or offset, length is supported, but not both combinations yet.");
      }
      const payload = payloadOf(args.at(0), encoding);
      const start = Math.max(position(offset, "byteOffset", ends ? "Socket.end" : "Socket.write"), 0);
      const count = position(length, "byteLength", ends ? "Socket.end" : "Socket.write");
      const size = withPayload(payload, bytes => bytes.length);
      if (start > size) outOfRange("byteOffset", ">= 0 and <= " + size, start);
      if (count > size - start) outOfRange("byteLength", ">= 0 and <= " + (size - start), count);
      total = (count < 0 ? size - start : count) >>> 0;
      sent = withPayload(payload, bytes => this.send(bytes.subarray(start >>> 0, (start >>> 0) + total), ends, ends && this.more.above === null));
    }
    this.more.stream?.goOn();
    return ends ? this.conclude(sent, total) : Math.max(sent, -1);
  }

  /** True: it is sent. False: it is kept, and `writeComplete` follows. An error: nothing follows. */
  writeAll(data: JS, encoding: JS): JS {
    const handlers = this.handlers;
    if (this.isDetached || handlers === null) return BAD_DESCRIPTOR;
    let total = 0;
    const send = (bytes: Uint8Array): int => this.send(bytes, false, ((total = bytes.length), true));
    const asItIs = typeof data === "string" && encoding === "latin1" ? withLatin1(data, send) : null;
    const sent = data === undefined ? 0 : (asItIs ?? withPayload(payloadOf(data, encoding), send));
    this.more.stream?.goOn();
    if (sent === Err.NoMemory || (sent < -1 && !this.isSecure)) return sent;
    if (sent < -1) return this.failQueued(sent, false), false;
    if (Math.max(sent, 0) === total && this.queued === 0 && !this.holdsRecords) return true;
    if (this.isDetached) soon(new Completion(this, handlers, Err.Canceled));
    else if (this.outcome === Outcome.None) this.outcome = Outcome.Owed;
    return false;
  }

  setTimeout(seconds: JS): void {
    if (this.isDetached) return;
    const n = E.toInt32(seconds);
    if (n < 0) throw newError("Timeout must be a positive integer");
    this.timeout = n;
    if (this.http === null) this.socket?.setTimeout(n);
  }

  setNoDelay(yes: boolean): boolean {
    if (yes && this.hasNoDelay && !this.isDetached) return true;
    const isSet = this.socket?.setOption(6, 1, yes ? 1 : 0) === 0;
    if (isSet) this.hasNoDelay = yes;
    return isSet;
  }

  setKeepAlive(yes: boolean, delay: JS): boolean {
    const ms = delay === undefined || delay !== delay ? 0 : integerIn(delay, "initialDelay", 0, Number.MAX_SAFE_INTEGER);
    const seconds = ms > 2147483647 ? outOfRange("initialDelay", ">= 0 and <= " + Number.MAX_SAFE_INTEGER, ms) : (ms / 1000) | 0;
    const socket = this.socket;
    if (socket === null || socket.setOption(1, 9, yes ? 1 : 0) < 0) return false;
    return !yes || seconds === 0 || (socket.setOption(6, 4, seconds) === 0 && socket.setOption(6, 5, 1) === 0 && socket.setOption(6, 6, 10) === 0);
  }

  reload(options: JS): void {
    if (this.socket === null) return;
    if (!(options instanceof JSObject)) throw newError("Expected options object");
    this.handlers?.reload(options, 'Expected "socket" option');
  }

  /** It has no socket yet. */
  private static upgraded(options: JS, usuallyServes: boolean, defersName: boolean): SocketObject {
    if (!(options instanceof JSObject)) throw newError("Expected options object");
    const role = option(options, "isServer");
    const isServer = role == null || role === "" ? usuallyServes : E.toBoolean(role);
    if (option(options, "socket") === undefined) throw newError('Expected "socket" option');
    const secure = new SocketObject(true);
    secure.handlers = new Handlers(new Given(option(options, "socket")));
    const shared = option(options, "secureContext");
    const tls = option(options, "tls");
    const given = tls === true && shared instanceof SecureContext ? null : tlsFrom(tls, isServer, false);
    const usual = !isServer && tls instanceof JSObject ? usualSecurity(false) : null;
    const security = shared instanceof SecureContext ? (given?.as(shared.security) ?? shared.security) : (given ?? usual);
    if (security === null) throw newError('Expected "tls" option');
    security.settle();
    secure.own.security = security;
    secure.own.servesAlone = isServer && security === given;
    secure.data = option(options, "data");
    secure.isTlsServer = isServer;
    secure.defersName = defersName;
    return secure;
  }

  private established(): Socket {
    const socket = this.socket;
    const isItsOwn = this.isOpen && !this.isHeldByServer && (socket?.line === null || imagination.isOn);
    return (isItsOwn ? socket : null) ?? refuse("upgradeTLS requires an established socket");
  }

  upgradeTLS(options: JS, defersName: boolean): JS {
    if (this.isSecure) return undefined;
    this.established();
    const early = options instanceof JSObject ? earlyIn(options) : NOTHING;
    const secure = SocketObject.upgraded(options, this.listener !== null, defersName);
    const socket = this.established();
    if (this.waitsToSendTail) refuse("upgradeTLS requires a socket that has not ended");
    if (!socket.canSend) throw newError("Failed to upgrade socket from TCP -> TLS. Is the TLS config correct?");
    const raw = new SocketObject(true);
    this.letGo();
    raw.handlers = this.handlers;
    raw.data = this.data;
    raw.socket = socket;
    raw.written = this.written;
    raw.read = this.read;
    raw.isOpen = raw.hasShakenHands = true;
    raw.own.above = secure;
    this.listener?.replace(this, secure);
    secure.listener = this.listener;
    secure.hostname = this.hostname;
    secure.endsWithPeer = this.endsWithPeer;
    secure.timeout = this.timeout;
    secure.own.twin = raw;
    secure.attach(socket);
    secure.holdLoop(this.holdsLoop);
    this.handlers = null;
    this.isOpen = false;
    this.holdLoop(false);
    socket.resume();
    secure.opened(early);
    socket.isTapped = true;
    return E.arrayOf([raw, secure]);
  }

  static overStream(stream: JS, options: JS, staysHalfOpen: boolean): JS {
    const secure = SocketObject.upgraded(options, false, true);
    const line = new StreamLine(secure, staysHalfOpen);
    secure.own.origin = stream;
    const socket = Socket.over(line);
    if (typeof socket === "number") throw systemError(socket, "eventfd", "");
    secure.own.stream = line;
    secure.isOpen = true;
    secure.attach(socket);
    socket.allowsHalfOpen = staysHalfOpen;
    socket.hold();
    return E.arrayOf([secure, line.begin(socket)]);
  }
}

function earlyIn(options: JS): Uint8Array {
  return withPayload(payloadOf((options instanceof JSObject ? option(options, "initialData") : undefined) ?? "", undefined), copyOf);
}
