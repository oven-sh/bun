"use dough";
// The connection of a `Bun.RedisClient`, from runtime/valkey_jsc/{js_valkey,valkey,hold}.rs
import { errorOf, storeLatin1, utf8Length } from "dough";
import { Tls, TlsState } from "../../../bun/crypto/tls.ts";
import type { TlsContext } from "../../../bun/crypto/tls.ts";
import { codeOfLookUp } from "./fetch-call.ts";
import { isOfLookUp } from "../../../bun/dns/at-once.ts";
import { dial } from "../../../bun/dns/dial.ts";
import { currentOwner, KeepAlive, openFor, rightAfter, Task } from "../../../bun/net/poller.ts";
import type { Owner } from "../../../bun/net/poller.ts";
import { Bytes } from "../../../bun/net/queue.ts";
import { Err, Peer, Socket } from "../../../bun/net/socket.ts";
import { Awaited, Client, Close, Event, Expect, Lost, Reply, Request } from "../../../bun/valkey/client.ts";
import type { Config, Wire } from "../../../bun/valkey/client.ts";
import { Flaw, Kind, Reader, Scanner } from "../../../bun/valkey/reader.ts";
import * as E from "../../index.ts";
import { JSObject, JSPromise, Loose, P, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { currentGraph, enterContext, onBehalfOf } from "../graphs.ts";
import { afterJobs, Alarm, checkpoint, enter, leave } from "../loop.ts";
import { specificType } from "../system.ts";
import { decode, encode, encodeInto, Encoding } from "../text.ts";
import { certificates, newNodeBuffer, quietly, rejected, resolved, typeErrorWith } from "./shared.ts";
import { usualSecurity } from "./tls-options.ts";
import type { Security } from "./tls-options.ts";
import { Trouble, WRONG_NAME } from "./tls-trouble.ts";
import { coded, isRefused, redisError, refusalOf, resultsOf, valueOf } from "./valkey-replies.ts";

export type Argument = string | Bytes;

const NOTHING: Lasting<Uint8Array> = new Uint8Array(0);
const CODES = ["", "INVALID_RESPONSE", "INVALID_RESPONSE", "INVALID_BULK_STRING", "INVALID_INTEGER", "INVALID_RESPONSE_TYPE"];

/** Where a client connects to */
export class Place {
  constructor(
    /** Or the path of a socket, which has no port */
    readonly host: string,
    readonly port: u16,
    /** Behind the address in an error */
    readonly note: string,
    readonly isSecure: boolean,
    /** Null for the usual */
    readonly security: Security | null,
  ) {}

  private get bareHost(): string {
    return this.host.startsWith("[") ? this.host.slice(1, -1) : this.host;
  }

  /** What the certificate has to be for */
  get name(): string {
    const given = this.security?.serverName ?? "";
    return given.startsWith("[") && given.endsWith("]") ? given.slice(1, -1) : given || (this.port === 0 ? "" : this.bareHost);
  }

  /** Empty for a dial that has been called off */
  complaint(error: int): string {
    if (isOfLookUp(error)) return "getaddrinfo " + codeOfLookUp(error) + " " + this.host;
    if (error === 0 || error === Err.Canceled) return "";
    const where = this.port === 0 ? this.host : this.bareHost + ":" + this.port + this.note;
    return "connect " + errorOf(error, "connect", "").code + " " + where;
  }
}

/** A function that goes on in the graph whose script has handed it over */
export class Listener {
  private readonly frame: JS = currentGraph()?.frame;

  constructor(readonly f: JS) {}

  /** `otherwise` is for if nobody is there to be called. */
  call(self: JS, values: JS[], otherwise: () => JS): JS {
    if (this.frame === undefined) return E.isHeard() ? E.callWith(this.f, self, values) : otherwise();
    return E.inContext<JS>(undefined, () => (enterContext(this.frame) ? E.callWith(this.f, self, values) : otherwise()));
  }
}

class Pending extends Request {
  readonly promise: JSPromise = E.newPromise();
}

class Greeting extends E.Reaction {
  constructor(
    private readonly listener: Listener,
    private readonly client: RedisClient,
  ) {
    super();
  }

  settled(hello: JS, rejected: boolean): void {
    quietly(() => void this.listener.call(undefined, [this.client, hello], () => undefined));
  }
}

/** From a dial until it is closed */
class Line extends Peer {
  socket: Socket | null = null;
  private isOpen = false;
  private isSecured = false;
  hasFailed = false;
  failure: JS = undefined;

  constructor(
    private readonly client: RedisClient,
    private readonly context: TlsContext | null,
  ) {
    super();
  }

  fail(error: JS): void {
    this.hasFailed = true;
    this.failure = error;
  }

  opened(): void {
    this.isOpen = true;
    if (this.context === null) this.client.start();
    else this.socket?.secure(Tls.client(this.context, this.client.place.name), NOTHING);
  }

  secured(tls: Tls): void {
    this.isSecured = true;
    this.client.asEvent(() => this.client.secured(this, tls));
  }

  received(bytes: Uint8Array): void {
    this.client.received(this, bytes);
  }

  drained(): void {
    this.client.sendNext();
    this.client.stayIfAwaited();
  }

  closed(error: int): void {
    const { client } = this, tls = this.socket?.tls ?? null;
    this.socket = null;
    client.asEvent(() => {
      const complaint = this.isOpen ? "" : client.place.complaint(error);
      if (complaint !== "") this.fail(redisError("CONNECTION_CLOSED", complaint));
      else if (tls !== null && !this.isSecured) client.interrupted();
      else if (tls?.state === TlsState.Failed) client.secured(this, tls);
      client.lost(this);
    });
  }
}

/** For a dial that gave no socket. A turn later: `onclose` may dial, and fail the same way. */
class NoSocket extends Task {
  constructor(
    private readonly client: RedisClient,
    private readonly line: Line,
  ) {
    super();
  }

  run(): void {
    this.client.asEvent(() => this.client.lost(this.line));
  }

  dropped(): void {
    E.muted(() => this.run());
  }
}

class Flush extends Task {
  isDue = false;

  constructor(private readonly client: RedisClient) {
    super();
  }

  run(): void {
    if (this.isDue) this.client.flushBatch();
    this.isDue = false;
  }
}

class Bell extends Alarm {
  constructor(private readonly todo: () => void) {
    super();
  }

  ring(): void {
    this.todo();
  }
}

function digitsIn(n: usize): u8 {
  let count = 1;
  for (let left = n; left >= 10; left = Math.trunc(left / 10)) count++;
  return count & 15;
}

function storeHead(to: Uint8Array, at: usize, kind: u8, n: usize): usize {
  const end = at + 1 + digitsIn(n);
  to[at] = kind;
  for (let i = end - 1, left = n; i > at; i--, left = Math.trunc(left / 10)) to[i] = 48 + (left % 10);
  to[end] = 13;
  to[end + 1] = 10;
  return end + 2;
}

function lengthOf(a: Argument): usize {
  return typeof a === "string" ? utf8Length(a) : a.bytes.length;
}

function sizeOf(a: Argument): usize {
  const length = lengthOf(a);
  return 5 + digitsIn(length) + length;
}

function store(to: Uint8Array, at: usize, a: Argument): usize {
  const length = lengthOf(a), start = storeHead(to, at, 36, length), end = start + length;
  if (typeof a !== "string") to.set(a.bytes, start);
  else if (length === a.length) storeLatin1(to, start, a);
  else encodeInto(a, Encoding.Utf8, to.subarray(start, end));
  to[end] = 13;
  to[end + 1] = 10;
  return end + 2;
}

let spareReader: Reader | null = null;

export class RedisClient extends Loose {
  readonly client: Client;
  private readonly owner: Owner | null = currentOwner();
  private readonly keep = new KeepAlive();
  private readonly flush = new Flush(this);
  private readonly timeout = new Bell(() => this.timedOut());
  private readonly retry = new Bell(() => this.reconnect());
  private line: Line | null = null;
  private readonly scanner = new Scanner();
  /** What has come of a reply that is not complete */
  private input: Lasting<Uint8Array> = NOTHING;
  private inputStart: usize = 0;
  private inputEnd: usize = 0;
  onConnect: Listener | null = null;
  onClose: Listener | null = null;
  private connecting: JSPromise | null = null;
  /** And not with the reply to HELLO */
  resolvesWithClient = false;
  private hello: JS = undefined;
  /** By channel, an array of functions */
  listeners: E.JSMap | null = null;

  constructor(
    shape: E.Shape,
    config: Config,
    readonly place: Place,
    readonly checkIdentity: Listener | null,
  ) {
    super(shape);
    this.client = new Client(config);
  }

  get buffered(): int {
    return this.client.output.length + this.inputEnd - this.inputStart;
  }

  private get subscriptions(): int {
    return this.listeners?.size ?? 0;
  }

  /** What is due is run afterwards, and there is nobody to throw to. */
  asEvent(body: () => void): void {
    enter();
    quietly(body);
    leave();
    checkpoint();
    this.stayIfAwaited();
  }

  stayIfAwaited(): void {
    const awaited = this.client.awaited, hasWork = this.client.hasCommands || this.subscriptions > 0;
    if (awaited === Awaited.ByWorkOrBytes) this.keep.set(hasWork || this.buffered > 0);
    else if (awaited === Awaited.Yes || awaited === Awaited.No) this.keep.set(awaited === Awaited.Yes);
    else this.keep.set(hasWork || E.isCallable(this.onConnect?.f) || E.isCallable(this.onClose?.f));
  }

  // ── connecting ──

  connect(): JS {
    if (this.client.isConnected) return (this.client.isClaimed = true), resolved(this.hello);
    if (this.connecting !== null) return this.connecting;
    const promise = (this.connecting = E.newPromise());
    this.client.connect();
    this.ensureDialing();
    this.reconnect();
    this.stayIfAwaited();
    return promise;
  }

  close(): void {
    this.line?.socket?.dropHeldFlight();
    const how = this.client.close();
    if (how === Close.Socket) this.hangUp();
    if (how !== Close.Retry) return;
    this.retry.silence();
    enter();
    try {
      this.lost(null);
    } finally {
      leave();
      this.stayIfAwaited();
    }
  }

  /** What TLS has sealed goes first. A peer that does not take it must not take the rest for whole. */
  private hangUp(): void {
    const socket = this.line?.socket ?? null;
    if (socket === null) return;
    if (socket.sealed > 0) socket.flushOutOfTurn();
    if (socket.sealed > 0) socket.reset();
    else socket.close();
  }

  private arm(bell: Bell, delay: u32): void {
    bell.silence();
    if (delay > 0) openFor(this.owner, () => bell.set(delay));
  }

  private timedOut(): void {
    const ms = this.client.timeout, isIdle = this.client.isConnected;
    if (ms === 0) return;
    const message = (isIdle ? "Idle" : "Connection") + " timeout reached after " + ms + "ms";
    this.failForNow(redisError(isIdle ? "IDLE_TIMEOUT" : "CONNECTION_TIMEOUT", message));
  }

  private reconnect(): void {
    this.retry.silence();
    if (this.client.redial()) this.dial();
  }

  /** Every command does, so none meets a client that never has. */
  ensureDialing(isAsked: boolean = true): void {
    if (this.client.leaveIdle(isAsked)) this.dial();
  }

  private newContext(): TlsContext | null {
    const security = this.place.security?.current() ?? usualSecurity(false);
    security.options.ignoresHost = this.checkIdentity !== null || this.place.name === "" || !security.options.rejectUnauthorized;
    return security.someContext(false) ?? (this.place.security?.readAgain() === true ? this.newContext() : null);
  }

  private dial(): void {
    const { place } = this, isGone = this.owner?.isStopped === true, context = place.isSecure && !isGone ? this.newContext() : null;
    const line = new Line(this, context);
    this.stayIfAwaited();
    if (place.isSecure && context === null && !isGone) {
      line.fail(redisError("CONNECTION_CLOSED", "Failed to create TLS context"));
      this.fail(line.failure);
    } else if (!isGone) {
      const socket = openFor(this.owner, () => (place.port === 0 ? Socket.connectTo(place.host) : dial(place.host, place.port, null)));
      if (typeof socket === "number") line.fail(redisError("CONNECTION_CLOSED", place.complaint(socket)));
      else {
        socket.peer = this.line = line;
        line.socket = socket;
        if (context !== null) socket.hold();
        return this.arm(this.timeout, this.client.timeout);
      }
    }
    this.client.dialFailed();
    rightAfter(new NoSocket(this, line), this.owner);
  }

  start(): void {
    this.client.start();
    this.write();
  }

  /** What the script has against the server is thrown. */
  private askAboutIdentity(check: Listener, tls: Tls): void {
    const noVerdict = (): JS => coded(WRONG_NAME, "tls.checkServerIdentity could not be asked about the server's certificate");
    if (tls.peerCertificates.length === 0) throw noVerdict();
    const certificate = certificates.call("legacyOf", newNodeBuffer(tls.peerCertificates[0].slice()));
    const verdict = check.call(undefined, [this.place.name || "localhost", certificate], noVerdict);
    if (verdict instanceof JSObject && !(verdict instanceof JSPromise)) throw verdict;
    const expected = 'Expected undefined or an Error to be returned from the "tls.checkServerIdentity" function but got ';
    if (E.toBoolean(verdict)) throw typeErrorWith("ERR_INVALID_RETURN_VALUE", expected + specificType(verdict) + ".");
  }

  secured(line: Line, tls: Tls): void {
    const check = this.checkIdentity;
    if (this.client.isEnding) return;
    if (tls.state !== TlsState.Failed) {
      if (check === null || !tls.context.options.rejectUnauthorized) return this.start();
      return E.attempt(
        () => {
          this.askAboutIdentity(check, tls);
          if (this.line === line) this.start();
        },
        reason => void (this.line === line && this.fail(reason)),
      );
    }
    const trouble = Trouble.of(tls), mismatch = "Hostname/IP does not match certificate's altnames: Host: " + this.place.name;
    const error = trouble === null || trouble.code === WRONG_NAME ? coded(WRONG_NAME, mismatch) : trouble.toError();
    if (!this.client.outlivesSession) return this.fail(error);
    line.fail(error);
    this.rejectAll(this.client.takeInFlight(), error);
  }

  /** How a full server looks over TLS */
  interrupted(): void {
    const message = "Client network socket disconnected before secure TLS connection was established";
    if (!this.client.isEnding) this.failForNow(new Trouble("ECONNRESET", message).toError());
  }

  // ── failing ──

  private rejectAll(requests: Request[], error: JS): void {
    for (const request of requests) (request as Pending).promise.reject(error);
  }

  private fail(error: JS): void {
    if (!this.client.fail()) return;
    this.line?.fail(error);
    this.rejectAll(this.client.takePending(), error);
    this.line?.socket?.reset();
  }

  private failForNow(error: JS): void {
    if (!this.client.abandonHandshake()) return this.fail(error);
    this.line?.fail(error);
    this.line?.socket?.reset();
  }

  private takeConnecting(): JSPromise | null {
    const promise = this.connecting;
    this.connecting = null;
    return promise;
  }

  lost(line: Line | null): void {
    const closed = (): JS => redisError("CONNECTION_CLOSED", "Connection closed");
    if (this.line === line) this.line = null;
    this.flush.isDue = false;
    this.dropInput();
    const how = this.client.lost(this.owner?.isStopped === true);
    this.timeout.silence();
    if (how === Lost.ForNow) {
      const inFlight = this.client.takeInFlight();
      if (inFlight.length > 0) this.rejectAll(inFlight, closed());
      return this.arm(this.retry, this.client.retryDelay);
    }
    let error = how !== Lost.OnRequest && line?.hasFailed === true ? line.failure : closed();
    if (how === Lost.RetriesUsedUp) {
      const outer = redisError("CONNECTION_CLOSED", "Max reconnection attempts reached");
      outer.append("cause", error, P.Hidden);
      error = outer;
    }
    this.rejectAll(this.client.takePending(), error);
    this.takeConnecting()?.reject(error);
    if (E.isCallable(this.onClose?.f)) this.onClose?.call(this, [error], () => undefined);
  }

  // ── sending ──

  private write(): void {
    const output = this.client.output;
    if (output.length === 0) return;
    const sent = this.line?.socket?.send(output.waiting()) ?? 0;
    if (sent > 0) output.drop(sent);
  }

  private flushSoon(): void {
    if (this.flush.isDue) return;
    this.flush.isDue = true;
    afterJobs(this.flush);
  }

  flushBatch(): void {
    this.client.batch();
    if (this.client.output.hasGap) this.asEvent(() => this.fail(realm.newError(realm.rangeErrorProto, "Out of memory")));
    else this.write();
  }

  sendNext(): void {
    if (this.client.advance()) this.flushSoon();
    this.write();
  }

  /** What a command is rejected with outright, if it can neither be sent nor wait */
  rejection(): JSPromise | null {
    const why = this.client.rejection;
    return why === "" ? null : rejected(redisError("CONNECTION_CLOSED", why));
  }

  send(wire: Wire, values: Argument[], reply: Reply): JS {
    const client = this.client;
    this.ensureDialing();
    const refusal = this.rejection();
    if (refusal !== null) return this.stayIfAwaited(), refusal;
    const request = new Pending(reply), goesNow = client.goesNow(wire), to = goesNow ? client.output : client.waiting;
    let size = 3 + digitsIn(values.length + 1) + sizeOf(wire.name);
    for (const value of values) size += sizeOf(value);
    E.byteCount(2 * (to.length + size));
    const room = to.room(size);
    if (room.length < size) E.throwRange("Out of memory");
    let at = store(room, storeHead(room, 0, 42, values.length + 1), wire.name);
    for (const value of values) at = store(room, at, value);
    to.wrote(at);
    request.length = at;
    request.canPipeline = wire.canPipeline;
    if (!wire.isPlain) {
      const only = values.at(0) ?? "";
      client.classify(request, wire, values.length, typeof only === "string" ? only : decode(only.bytes.subarray(0, 16), Encoding.Latin1));
    }
    client.add(request, goesNow);
    if (goesNow) this.write();
    else if (client.batches(wire) && client.isConnected) this.flushSoon();
    this.stayIfAwaited();
    return request.promise;
  }

  // ── receiving ──

  private dropInput(): void {
    this.input = NOTHING;
    this.inputStart = this.inputEnd = 0;
    this.scanner.reset();
  }

  private keepInput(bytes: Uint8Array): void {
    const length = this.inputEnd - this.inputStart;
    if (this.inputEnd + bytes.length > this.input.length) {
      const larger: Lasting<Uint8Array> = new Uint8Array(E.byteCount(Math.max(length + bytes.length, 2 * length, 4096)));
      larger.set(this.input.subarray(this.inputStart, this.inputEnd));
      [this.input, this.inputStart, this.inputEnd] = [larger, 0, length];
    }
    this.input.set(bytes, this.inputEnd);
    this.inputEnd += bytes.length;
  }

  private settle(promise: JSPromise, make: () => JS): void {
    "use inline";
    E.attempt(
      () => promise.resolve(make()),
      thrown => promise.reject(thrown),
    );
  }

  private connected(r: Reader): void {
    const bytes = this.client.hello;
    this.arm(this.timeout, this.client.timeout);
    r.read(bytes, 0);
    E.attempt(
      () => {
        this.hello = valueOf(r, bytes, 0);
        if (this.onConnect !== null && E.isCallable(this.onConnect.f)) E.enqueue(new Greeting(this.onConnect, this), this.hello, false);
        this.takeConnecting()?.resolve(this.resolvesWithClient ? this : this.hello);
      },
      error => {
        this.takeConnecting()?.reject(error);
        this.fail(error);
      },
    );
    this.resolvesWithClient = false;
  }

  private message(r: Reader, bytes: Uint8Array): void {
    if (r.numbers[0] < 3) return;
    const channel = valueOf(r, bytes, 2), message = valueOf(r, bytes, r.after(2)), all = this.listeners?.lookUp(channel);
    for (let i = 0; all instanceof E.JSArray && i < all.elems.length; i++) {
      const f = E.getIndex(all, i);
      onBehalfOf(this.owner, () => quietly(() => void E.call2(f, undefined, message, channel)));
    }
    this.sendNext();
  }

  private acknowledged(r: Reader, bytes: Uint8Array, forChannel: JS): void {
    const { request, isRaw } = this.client;
    this.sendNext();
    if (request !== null) this.settle((request as Pending).promise, () => (isRaw ? valueOf(r, bytes, 0) : forChannel));
  }

  private answered(event: Event, r: Reader, bytes: Uint8Array, { promise, expect, reply }: Pending): void {
    if (event === Event.Executed) this.settle(promise, () => resultsOf(r, bytes, this.client.replies.slice()));
    else if (event === Event.Rejected) promise.reject(valueOf(r, bytes, 0));
    else if (reply === Reply.Bool && expect === Expect.Reply && r.kinds[0] === Kind.Integer) promise.fulfill(r.numbers[0] > 0);
    else if (!isRefused(r, bytes, 0, reply)) this.settle(promise, () => valueOf(r, bytes, 0, reply));
    else promise.reject(E.attempt<JS>(() => refusalOf(r, bytes, 0, reply), thrown => thrown));
  }

  private dispatch(event: Event, r: Reader, bytes: Uint8Array): void {
    const client = this.client;
    if (event >= Event.Broken) {
      const error = redisError(
        event === Event.Busy ? "CONNECTION_CLOSED" : client.code,
        decode(encode(client.message, Encoding.Latin1), Encoding.Utf8),
      );
      return event === Event.Busy ? this.failForNow(error) : this.fail(error);
    }
    if (event === Event.Connected) return this.connected(r);
    if (event <= Event.Rejected) return this.answered(event, r, bytes, client.request as Pending);
    if (event === Event.Message) return this.message(r, bytes);
    if (event === Event.Subscribed) return this.acknowledged(r, bytes, this.subscriptions);
    if (event !== Event.Unsubscribed) return;
    if (this.subscriptions === 0) client.isSubscriber = false;
    this.acknowledged(r, bytes, undefined);
  }

  /** Whether to go on: the script may have closed the socket, and dialed the next. */
  private handle(line: Line, event: Event, r: Reader, bytes: Uint8Array): boolean {
    if (event !== Event.Ignored) {
      enter();
      quietly(() => this.dispatch(event, r, bytes));
      leave();
      this.client.request = null;
      checkpoint();
    }
    if (this.line !== line) return false;
    this.sendNext();
    return true;
  }

  private readFresh(line: Line, r: Reader, bytes: Uint8Array): void {
    for (let at: usize = 0; at < bytes.length; ) {
      const start = at, isWhole = r.read(bytes, at);
      if (!isWhole && r.flaw === Flaw.Incomplete) return this.keepInput(bytes.subarray(at));
      at = isWhole ? r.at : bytes.length;
      const event = isWhole ? this.client.route(r, bytes, start) : this.client.broken("Failed to read data (stack path)", CODES[r.flaw]);
      if (!this.handle(line, event, r, bytes)) return;
    }
  }

  private readKept(line: Line, r: Reader): void {
    while (this.inputEnd > this.inputStart) {
      const bytes = this.input.subarray(this.inputStart, this.inputEnd), hasEnd = this.scanner.scan(bytes);
      if (!hasEnd && this.scanner.flaw === Flaw.Incomplete) return;
      if (!hasEnd || !r.read(bytes, 0)) {
        const event = this.client.broken("Failed to read data (buffer path)", CODES[hasEnd ? r.flaw : this.scanner.flaw]);
        return void this.handle(line, event, r, bytes);
      }
      this.inputStart += r.at;
      if (this.inputStart === this.inputEnd) this.dropInput();
      this.scanner.reset();
      if (!this.handle(line, this.client.route(r, bytes, 0), r, bytes)) return;
    }
  }

  received(line: Line, bytes: Uint8Array): void {
    const r = spareReader ?? new Reader();
    spareReader = null;
    E.attempt(
      () => {
        if (this.inputEnd === this.inputStart) return this.readFresh(line, r, bytes);
        this.keepInput(bytes);
        this.readKept(line, r);
      },
      noRoom => this.asEvent(() => this.fail(noRoom)),
    );
    if (r.isSmall) spareReader = r;
    if (this.client.isConnected && this.client.timeout > 0) this.arm(this.timeout, this.client.timeout);
    this.stayIfAwaited();
  }
}
