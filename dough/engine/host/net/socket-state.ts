"use dough";
import { Credentials, Session, Tls, TlsContext } from "../../../bun/crypto/tls.ts";
import { KeepAlive, soon, Task } from "../../../bun/net/poller.ts";
import { Err, Peer, Socket } from "../../../bun/net/socket.ts";
import * as E from "../../index.ts";
import { Loose } from "../../index.ts";
import type { JS } from "../../index.ts";
import { checkpoint } from "../loop.ts";
import { StreamLine } from "./duplex.ts";
import { ListenerObject } from "./listeners.ts";
import { report } from "./node-response.ts";
import { NodeSocket } from "./node-socket.ts";
import { reportValue } from "./shared.ts";
import { Handlers, On } from "./socket-handlers.ts";
import { Security } from "./tls-options.ts";
import { Trouble } from "./tls-trouble.ts";
import { SocketObject } from "./sockets.ts";
import { eachGlobal, former } from "../renewal.ts";

export const shapes = { tcp: E.NO_SHAPE, tls: E.NO_SHAPE };
eachGlobal<E.Shape>(it => former(shapes.tcp, (shapes.tcp = it)), () => E.NO_SHAPE);
eachGlobal<E.Shape>(it => former(shapes.tls, (shapes.tls = it)), () => E.NO_SHAPE);

export const enum Closing {
  /** TLS says goodbye, and waits for the other side to do so */
  Gracefully,
  WithReset,
  Curtly,
}

/** How what has been queued ends. It is told once. */
export const enum Outcome {
  None,
  Owed,
  Failed,
  /** TLS has met the reset that the loop was going to report. */
  Reset,
}

/** It gets what comes in, in place of the script. */
export abstract class Tap {
  abstract received(bytes: Uint8Array): void;
  abstract drained(): void;
  abstract closed(): void;
  /** Whether it says so itself, after what it has to send */
  abstract putsOffEnd(): boolean;
}

/** Without a status it closes a socket that does not read, and so would never hear why it cannot write. */
export class Completion extends Task {
  constructor(
    private readonly socket: SocketState,
    private readonly handlers: Handlers,
    private readonly status: int,
  ) {
    super();
  }

  run(): void {
    if (this.status !== 0) this.socket.complete(this.handlers, this.status);
    else this.socket.closeIfStuck();
  }
}

export class Deaf extends Peer {
  received(bytes: Uint8Array): void {}
  closed(error: int): void {}
}

/** What few have that do not speak TLS */
class More {
  trouble: Trouble | null = null;
  cached: Gc<Map<string, JS>> | null = null;
  security: Security | null = null;
  /** There is no listener that it belongs to. */
  servesAlone = false;
  offered: Session | null = null;
  mostPlain: Int<512, 16384> = 16384;
  /** From when it is open */
  context: TlsContext | null = null;
  /** What it was given while the protocol was chosen, ahead of the name */
  forProtocol: Credentials | null = null;
  failure: int = 0;
  stream: StreamLine | null = null;
  /** What that leads to */
  origin: JS = undefined;
  /** What stands for the connection below TLS */
  twin: SocketObject | null = null;
  /** The other way round */
  above: SocketObject | null = null;
}

const NO_MORE = new More();

/** What a socket of a script has written, and how it ends */
export abstract class SocketState extends Loose {
  /** Null once it has been let go of */
  socket: Socket | null = null;
  handlers: Handlers | null = null;
  data: JS = undefined;
  listener: ListenerObject | null = null;
  isAuthorized = false;
  /** It may be shared. Anything but null goes to `own`. */
  more: More = NO_MORE;
  isTlsServer = false;
  /** A script checks the name in the certificate of the server. */
  defersName = false;
  protected hasShakenHands = false;
  /** It has failed, or the other side is not who it should be. */
  protected isRejected = false;
  protected owesName = false;
  protected hostname = "";
  protected isOpen = false;
  protected holdsLoop = false;
  protected holdsLoopOnceOpen = true;
  protected endsWhenFlushed = false;
  protected endsWithPeer = false;
  /** The kernel has not taken at once what `end` was given. */
  protected hasTail = false;
  protected awaitsHandshake = false;
  protected pausesOnConnect = false;
  protected isPaused = false;
  protected hasNoDelay = false;
  protected timeout: u32 = 0;
  protected written: number = 0;
  protected read: number = 0;
  protected outcome: Outcome = Outcome.None;
  /** It has been let go of, and waits for the other side. */
  protected closing: Socket | null = null;
  /** What speaks through the socket while this only has a say in it */
  http: NodeSocket | null = null;
  isHeldByServer = false;
  sentEverything = false;
  answeredAfterEnd = false;
  protected readonly keep = new KeepAlive();
  tap: Tap | null = null;
  protected isWithTap = false;

  constructor(readonly isSecure: boolean) {
    super(isSecure ? shapes.tls : shapes.tcp);
  }

  get own(): More {
    return this.more === NO_MORE ? (this.more = new More()) : this.more;
  }

  protected secureWith(security: Security | null): void {
    (security === null ? this.more : this.own).security = security;
  }

  get tls(): Tls | null {
    return this.isSecure ? (this.socket?.tls ?? null) : null;
  }

  abstract interrupted(socket: Socket | null): void;

  protected holdLoop(yes: boolean): void {
    this.holdsLoop = yes;
    this.keep.set(yes);
  }

  report(handlers: Handlers, error: JS): void {
    const handler = handlers.on(On.Error);
    if (handler === null) reportValue(error);
    else handler.call(this, this, error, undefined, 2, thrown => E.host.report(thrown));
  }

  protected tell(what: On, a: JS, b: JS, count: u8): void {
    const handlers = this.handlers;
    handlers?.on(what)?.call(this, this, a, b, count, thrown => void this.report(handlers, thrown));
  }

  complete(handlers: Handlers, status: int): void {
    handlers.on(On.Written)?.call(this, this, status, undefined, 2, report);
    checkpoint();
  }

  pause(): void {
    const socket = this.socket;
    if (socket === null || this.more.above !== null || this.isPaused || socket.isConnecting) return;
    this.isPaused = true;
    if (this.http !== null) this.http.stopReading(true);
    else if (this.more.stream !== null) this.isPaused = this.more.stream.pause();
    else socket.pause();
    this.closeSoonIfStuck();
  }

  resume(): void {
    const socket = this.socket;
    if (socket === null || this.more.above !== null || !this.isPaused) return;
    this.isPaused = false;
    if (this.http !== null) this.http.stopReading(false);
    else if (this.more.stream !== null) this.isPaused = !this.more.stream.resume();
    else socket.resume();
  }

  reference(yes: boolean): void {
    const isItsOwn = this.socket?.isConnecting === false && this.http === null && this.more.stream === null;
    if (isItsOwn || this.closing !== null) this.holdLoop(yes);
    else this.holdsLoopOnceOpen = yes;
  }

  // ── what has been written ──

  protected get queued(): int {
    return this.http !== null || this.more.above !== null ? 0 : (this.socket?.out.length ?? 0);
  }

  protected get isLost(): boolean {
    return this.outcome === Outcome.Failed || this.outcome === Outcome.Reset;
  }

  protected get hasUnsent(): boolean {
    return this.queued > 0 || (this.isSecure && this.hasTail && !this.isLost);
  }

  protected get hasPendingWrite(): boolean {
    return this.outcome === Outcome.Owed || this.hasUnsent;
  }

  protected get waitsToSendTail(): boolean {
    return this.endsWhenFlushed && this.socket !== null && this.hasUnsent;
  }

  /** What counts as written is not all with the kernel. */
  protected get holdsRecords(): boolean {
    return this.http !== null ? this.http.unsent > 0 : this.more.above === null && (this.socket?.sealed ?? 0) > 0;
  }

  get takesWrites(): boolean {
    return this.socket?.canSend === true && this.closing === null && !this.isRejected;
  }

  protected lose(error: int, wasSealed: boolean): void {
    if (this.queued > 0) this.socket?.out.clear();
    if (this.isLost) return;
    this.outcome = wasSealed && error === Err.Reset ? Outcome.Reset : Outcome.Failed;
    this.own.failure = error;
  }

  /** The write ends when the socket is closed, which is after what the other side has sent. */
  protected failQueued(error: int, wasSealed: boolean): void {
    this.socket?.giveUpSending(error);
    this.lose(error, wasSealed);
    this.closeSoonIfStuck();
  }

  protected closeSoonIfStuck(): void {
    const handlers = this.handlers;
    if (this.isPaused && this.isLost && handlers !== null) soon(new Completion(this, handlers, 0));
  }

  closeIfStuck(): void {
    if (this.isPaused && this.isLost) this.closeWith(this.socket, Closing.WithReset);
  }

  protected discardQueued(): void {
    if (this.queued > 0) this.socket?.discard();
    const handlers = this.handlers;
    if (this.outcome === Outcome.None || handlers?.on(On.Written) == null) return;
    soon(new Completion(this, handlers, this.outcome === Outcome.Failed ? this.more.failure : Err.Canceled));
    this.outcome = Outcome.None;
  }

  protected timeTail(): void {
    if (this.timeout > 0 && this.waitsToSendTail) this.socket?.setTimeout(this.timeout);
  }

  protected closeIfFlushed(): void {
    if (this.queued === 0 && !this.holdsRecords && this.isSecure) this.hasTail = false;
    const canEnd = this.isOpen && this.endsWhenFlushed && !this.awaitsHandshake && !this.hasUnsent && this.more.above?.waitsToSendTail !== true;
    if (canEnd) this.retire();
    else this.timeTail();
  }

  // ── the end ──

  letGo(): Socket | null {
    const { socket, tap } = this;
    if (this.isWithTap) socket?.flush();
    this.socket = this.tap = null;
    tap?.closed();
    return socket;
  }

  /** The other side must not take for whole what is not. */
  protected settle(how: Closing): Closing {
    if (this.more.above?.waitsToSendTail === true) return Closing.WithReset;
    const isWhole = !this.hasUnsent && !this.isLost;
    if (isWhole || !this.endsWhenFlushed) this.discardQueued();
    else if (!this.isRejected) return Closing.WithReset;
    return isWhole || how !== Closing.Gracefully ? how : Closing.Curtly;
  }

  protected closeWith(socket: Socket | null, how: Closing): void {
    if (socket === null) return;
    if (this.http !== null) return this.http.closeForHandle(how === Closing.WithReset);
    if (this.more.stream !== null) return this.more.stream.abandon();
    (this.more.above ?? this).interrupted(socket);
    if (how === Closing.WithReset) socket.reset();
    else if (how === Closing.Curtly) socket.closeRudely();
    else if (this.hasTail) socket.linger();
    else socket.closeAfterSending();
  }

  protected keepIfClosing(socket: Socket | null): void {
    if (socket?.isClosed === false && !this.isHeldByServer && socket.line === null) this.closing = socket;
  }

  protected closeAndLetGo(how: Closing): void {
    const settled = this.settle(how);
    const socket = this.letGo();
    this.closeWith(socket, settled);
    if (this.socket === socket) this.socket = null;
    this.keepIfClosing(socket);
  }

  protected retire(): void {
    if (this.isOpen && this.socket !== null) this.closeAndLetGo(Closing.Gracefully);
  }

  close(): void {
    if (!this.isSecure && this.closing !== null) return this.reference(false);
    const socket = this.socket;
    if (this.isWithTap) socket?.flush();
    this.closeWith(socket, this.settle(Closing.Curtly));
    if (this.socket !== socket && this.socket !== null) return;
    this.socket = null;
    this.keepIfClosing(socket);
    this.holdLoop(false);
  }

  closeWithListener(): void {
    const socket = this.socket ?? this.closing;
    this.interrupted(socket);
    socket?.closeWithAll(this.waitsToSendTail);
  }

  terminate(): void {
    this.closeAndLetGo(Closing.WithReset);
    const closing = this.closing;
    this.closing = null;
    if (this.isSecure) closing?.reset();
    else closing?.close();
    this.keepIfClosing(closing);
  }

  shutDown(onlyReads: boolean): void {
    if (onlyReads) this.socket?.stopReceiving();
    else if (this.socket === null || this.tap?.putsOffEnd() === true || this.waitsToSendTail || this.more.above?.waitsToSendTail === true) return;
    else if (this.http !== null) this.http.shutDown();
    else this.socket?.shutDown();
    this.more.stream?.passOn();
  }
}
