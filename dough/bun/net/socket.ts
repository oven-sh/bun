"use dough";
import { call, imagination } from "./imagined.ts";
import { Descriptor, load32, sys } from "dough";
import type { Errno } from "dough";
import { isMainThread } from "node:worker_threads";
import { Tls, TlsState } from "../crypto/tls.ts";
import { Address, atPath, Family } from "./address.ts";
import { Line } from "./line.ts";
import { back, beforeWaiting, leaving, loop, oweTurn, Ready, soon, Task, Watched } from "./poller.ts";
import { Judge, Race } from "./race.ts";
import { Queue } from "./queue.ts";

export const enum Err {
  Interrupted = -4,
  Again = -11,
  NoMemory = -12,
  BrokenPipe = -32,
  Protocol = -71,
  NoBuffers = -105,
  Reset = -104,
  TimedOut = -110,
  Refused = -111,
  InProgress = -115,
  Canceled = -125,
}

const STREAM = 0o4001;
const MORE = 0x8000;
const RECORD = 16384;
const PEEK = 0x42;
const SECONDS_TO_LINGER = 10;
const MOST_IGNORED = 8388608;
const LONGEST_ALERT = 96;
/** What a send fails with if the peer or the way to it is gone. What else it fails with may pass. */
const HOPELESS = [-32, -104, -103, -107, -110, -100, -101, -113];
const MOST_FAILURES = 32;

/** Where what comes in can go without a detour */
export abstract class Room {
  abstract get room(): usize;
  abstract fillFrom(fd: Descriptor): int;
}

/** What speaks through a socket. Any of these can close the socket, or hand it to another peer. */
export abstract class Peer {
  /** The connection has been made. */
  opened(): void {}
  /** There is time to listen when that has been sent. */
  get speaksFirst(): boolean {
    return false;
  }
  /** With their heads, they are a little larger than records. */
  get hasFrames(): boolean {
    return false;
  }
  /** The handshake is over, for better or worse. */
  secured(tls: Tls): void {}
  renegotiated(tls: Tls): void {}
  /** It has failed after that, and is about to be closed. */
  broken(tls: Tls): void {}
  /** What TLS had sealed is lost. It stays open for what there is to read. */
  refused(): void {}
  /** There are `newSessions`, or lines in the `keyLog`. */
  noted(tls: Tls): void {}
  abstract received(bytes: Uint8Array): void;
  /** For what comes next, in which case it is `filled` and not `received` */
  roomOffered(): Room | null {
    return null;
  }
  filled(count: int): void {}
  /** What comes in below TLS, if the socket is tapped */
  overheard(bytes: Uint8Array): void {}
  /** `tls` has a question. Whether it has been answered: if not, `proceed` is called later. */
  asked(tls: Tls): boolean {
    return true;
  }
  /** Nothing waits to be sent any more. */
  drained(): void {}
  /** There has been room, but not enough. `error` is why there will never be, or 0. */
  sentSome(error: int): void {}
  /** The other side sends no more. */
  ended(): void {}
  /** 0, or a negative error number */
  abstract closed(error: int): void;
  timedOut(): void {}
  /** Whether what has come in is kept for it, even if nothing can be sent any more */
  outwaitsPause(): boolean {
    return false;
  }
  /** Whether the other side would take for whole what is not, if it ended now */
  isMidway(): boolean {
    return false;
  }
}

/** While a question waits for its answer */
const MOST_HELD = 6 + 16384;

class Nobody extends Peer {
  received(bytes: Uint8Array): void {}
  closed(error: int): void {}
}
const NOBODY = new Nobody();

/** Whoever reads into it has it for itself until the last callback has returned. */
let spareBuffer: Uint8Array | null = null;
const corked: Socket[] = [];
/** They send when what has been read is dealt with. */
const late: Socket[] = [];
let reads = 0;
let newcomer: Socket | null = null;
const NOTHING = new Uint8Array(0);
const option = new Uint8Array(4);
const linger = new Int32Array([1, 0]);
const noLinger = new Int32Array([0, 0]);
const info = new Uint8Array(160);

function flushCorked(): void {
  "use gate";
  for (let i = 0; i < corked.length; i++) corked[i].flush();
}

function flushLate(): void {
  for (const socket of late.splice(0)) socket.flush();
}

class Uncork extends Task {
  run(): void {
    if (late.length > 0) flushLate();
    if (corked.length > 0) flushCorked();
    Socket.introduceNewcomer();
  }
}
beforeWaiting(new Uncork());

/** The kernel does not know of what has been taken from it already. */
class ReadOn extends Task {
  constructor(private readonly socket: Socket) {
    super();
  }

  run(): void {
    if (!this.socket.isConnecting) this.socket.ready(Ready.ToRead);
  }
}

class AfterRefusal extends Task {
  constructor(private readonly socket: Socket) {
    super();
  }

  run(): void {
    this.socket.closeIfRead();
  }
}

/** The right to add to what a socket sends. It is sent when the last one is disposed of. */
export class Cork implements Resource {
  private sends = true;

  constructor(private readonly socket: Socket) {}

  [Symbol.dispose](this: Own<Cork>): void {
    this.socket.uncork(this.sends);
  }

  /** The caller sees to it that the socket is flushed. */
  postpone(): void {
    this.sends = false;
  }

  room(count: usize): View<Uint8Array> {
    return this.socket.makeRoom(count);
  }

  wrote(count: usize): void {
    this.socket.out.wrote(count);
  }

  add(bytes: Uint8Array): void {
    if (bytes.length <= this.socket.out.spare) return this.socket.out.add(bytes);
    this.pass(bytes, NOTHING);
  }

  addBoth(bytes: Uint8Array, end: Uint8Array): void {
    if (bytes.length > this.socket.out.spare) return this.add(end.subarray(this.pass(bytes, end)));
    this.socket.out.add(bytes);
    this.add(end);
  }

  /** How much of `end` has gone */
  private pass(bytes: Uint8Array, end: Uint8Array): int {
    const from = Math.max(this.socket.send(bytes, end), 0);
    if (from < bytes.length && this.socket.canSend && !this.socket.borrows(bytes.length, from)) this.socket.out.add(bytes.subarray(from));
    return Math.max(from - bytes.length, 0);
  }
}

/** Bytes that stay where they are until they have been sent */
export abstract class Loan {
  abstract get size(): usize;
  abstract begin(): void;
  /** None if they have gone */
  abstract last(count: usize): View<Uint8Array>;
  abstract end(): void;
}

export abstract class Guide {
  /** One of several */
  abstract reached(address: Address): void;
  abstract wasWrong(): void;
  abstract wasRight(): void;
}

class Referee extends Judge {
  constructor(private readonly socket: Socket) {
    super();
  }

  won(fd: Own<Descriptor>, address: Address): void {
    this.socket.raceIsWon(fd, address);
  }

  allFailed(error: int): void {
    this.socket.raceIsLost(error);
  }
}

export const tunnels = { live: 0 };

/** While it connects */
class Dialing {
  race: Race | null = null;
  /** Who has said where to connect to */
  guide: Guide | null = null;
  hasArrivedAtOnce = false;

  constructor(public left: Address[]) {}
}

export class Socket extends Watched {
  peer: Peer = NOBODY;
  readonly out = new Queue();
  allowsHalfOpen = false;
  /** The other end is in this loop too. */
  isInternal = false;
  isTapped = false;
  /** Its peer may have paused it until something has been sent. */
  hangUpClosesUnsent = false;
  /** Why nothing can be sent any more, or 0 */
  refusal: i32 = 0;
  private failures: u8 = 0;
  /** The end of the handshake waits for what the peer has to say to it. */
  private holdsFlight = false;
  /** It comes after what the kernel has now. */
  private endIsNear = false;
  /** It has been dropped, so the other side cannot read anything that is sealed. */
  private isMute = false;
  private closesWhenSent = false;
  private ignored: i32 = 0;
  tls: Tls | null = null;
  /** What `tls` is spoken through, to a proxy */
  outer: Tls | null = null;
  /** Nothing is sent before there is `tls`. */
  private isHeld = false;
  bytesRead = 0;
  bytesWritten = 0;
  /** How much was still to be sent when it was closed */
  lost = 0;
  /** Some of that was in `out`. */
  lostPlain = false;
  private handedBack: Box<Uint8Array> | null = null;
  private corks: i32 = 0;
  private isPaused = false;
  private isBlocked = false;
  private isArmed = false;
  private hasEnded = false;
  private isShutDown = false;
  private shutsDownWhenDrained = false;
  private isSecured = false;
  private isRenegotiating = false;
  /** It has been parked, and it is its turn. */
  private hasWaited = false;
  /** The first message of TLS goes out even if the end has been asked for. */
  greetsBeforeEnd = false;
  private hasAsked = false;
  /** Something could not be sent because the handshake was not over. */
  private hasPutOffData = false;
  /** What would close it waits until the peer has returned. */
  isAsking = false;
  /** The peer is about to hear why, and then it is closed. */
  private isBreaking = false;
  private owesClose = false;
  private owesReset = false;
  /** It only waits for the other side to end too. */
  isLingering = false;
  private stopsReading = false;
  /** What is left is read whether it is paused or not. */
  private isDraining = false;
  private isReading = false;
  /** There is more to read, and the peer is not done with what came before. */
  private isPutOff = false;
  private dialing: Dialing | null = null;
  isTunnel = false;
  /** In place of the kernel */
  line: Line | null = null;

  protected get isKnownToScripts(): boolean {
    return true;
  }

  /** The descriptor that it has is only there to be closed. */
  static over(line: Line): Socket | Errno {
    const fd = sys.newEvent(0, 0o4000);
    if (typeof fd === "number") return fd;
    const socket = new Socket(fd);
    socket.line = line;
    socket.enlist();
    return socket;
  }

  /** `fd` is connected and does not block. */
  /** `isReadAtOnce`: and then `introduceNewcomer` is called. `isOnOffer`: it stays open if it cannot be used. */
  static of(fd: Own<Descriptor>, isPaused: boolean, isReadAtOnce: boolean = false, isOnOffer: boolean = false): Socket | Errno {
    const socket = new Socket(fd);
    socket.isPaused = isPaused;
    if (isReadAtOnce) (newcomer = socket).keepQuiet();
    const result = socket.update();
    if (result === 0) return socket;
    if (isOnOffer) socket.release()?.release();
    socket.dispose();
    return Math.max(Math.min(result, -1), -4095);
  }

  static introduceNewcomer(): void {
    const socket = newcomer;
    newcomer = null;
    if (socket !== null && socket.introduce() < 0) socket.reset();
  }

  /** To the first that answers. `peer` is told with `opened` or `closed`, but not before this returns. */
  static connect(addresses: Own<Address[]>, from: Address | null): Socket | Errno {
    if (addresses.length > 1 && from === null && !imagination.isOn) return Socket.racing(addresses);
    const socket = new Socket(null);
    socket.dialing = new Dialing(addresses);
    const result = socket.tryNext(from);
    return result === 0 ? socket : Math.max(Math.min(result, -1), -4095);
  }

  private static racing(addresses: Own<Address[]>): Socket | Errno {
    const socket = Socket.expecting();
    if (typeof socket === "number") return socket;
    const result = socket.startRace(addresses);
    if (result !== 0) socket.dispose();
    return result === 0 ? socket : Math.max(Math.min(result, -1), -4095);
  }

  private startRace(addresses: Own<Address[]>): int {
    return (this.dialing!.race = new Race(addresses, new Referee(this), this.ownedBy)).start();
  }

  raceIsWon(fd: Own<Descriptor>, address: Address): void {
    this.renew(fd);
    this.dialing?.guide?.reached(address);
    this.connected(Ready.ToWrite);
  }

  raceIsLost(error: int): void {
    this.finish(error);
  }

  /** It connects once it is told where to. */
  static expecting(): Socket | Errno {
    const fd = imagination.isOn ? sys.newEvent(0, 0o4000) : sys.socket(2, STREAM);
    if (typeof fd === "number") return fd;
    const socket = new Socket(fd);
    socket.dialing = new Dialing([]);
    socket.enlist();
    socket.list();
    return socket;
  }

  follow(guide: Guide): void {
    if (this.dialing !== null) this.dialing.guide = guide;
  }

  /** `error` is for if there are none. */
  found(addresses: Address[], from: Address | null, error: int): void {
    if (this.isClosed || this.dialing === null) return;
    const isNone = addresses.length === 0, races = addresses.length > 1 && from === null && !imagination.isOn;
    this.dialing.left = races ? [] : addresses.slice();
    const result = isNone ? error : races ? this.startRace(addresses.slice()) : this.tryNext(from);
    if (result !== 0) this.finish(result);
  }

  static connectTo(path: string): Socket | Errno {
    const socket = new Socket(null);
    const result = atPath(path, address => ((socket.dialing = new Dialing([address])), socket.tryNext(null)));
    return result === 0 ? socket : Math.max(Math.min(result, -1), -4095);
  }

  private tryNext(from: Address | null): int {
    const dialing = this.dialing!;
    let result: int = Err.Refused;
    for (let address = dialing.left.shift(); address !== undefined; address = dialing.left.shift()) {
      const family = address.family === Family.V6 ? 10 : address.family === Family.V4 ? 2 : 1;
      const fd = imagination.isOn ? sys.newEvent(0, 0o4000) : sys.socket(family, STREAM);
      if (typeof fd === "number") {
        result = fd;
        continue;
      }
      if (imagination.isOn) {
        this.renew(fd);
        this.line = call(this, address);
        this.line?.want(Ready.ToWrite);
        if (this.line !== null) return this.want(0);
        continue;
      }
      if (family === 1 || address.isLoopback) loop.guests--;
      if (from !== null) sys.setOption(fd, 1, 2, 1);
      result = from === null || this.isForsaken ? 0 : sys.bind(fd, from.bytes);
      if (result === 0 && !this.isForsaken) result = back(leaving(), sys.connect(fd, address.bytes));
      dialing.hasArrivedAtOnce = result === 0 && !this.isForsaken;
      this.renew(fd);
      if (result === 0 || result === Err.InProgress || result === Err.Interrupted) result = this.want(Ready.ToWrite);
      if (result === 0) return 0;
    }
    this.dispose();
    return result;
  }

  private pendingError(): int {
    if (this.line !== null) return this.line.error;
    const fd = this.descriptor();
    return fd === null || sys.getOption(fd, 1, 4, option) < 0 ? Err.Reset : 0 - load32(option, 0);
  }

  private connected(events: u32): void {
    const error = (events & (Ready.Failed | Ready.HungUp)) === 0 ? 0 : this.pendingError() || (this.dialing?.hasArrivedAtOnce === true ? 0 : Err.Reset);
    if (error !== 0) {
      if (this.dialing?.left.length === 0 || this.tryNext(null) !== 0) this.finish(error);
      return;
    }
    this.dialing?.guide?.wasRight();
    this.dialing = null;
    this.setOption(6, 1, 1);
    const listensLater = this.peer.speaksFirst;
    if (!listensLater) this.update();
    this.peer.opened();
    if (this.tls !== null || this.out.length > 0) this.flush();
    if (listensLater && !this.isClosed) this.update();
  }

  get isConnecting(): boolean {
    return this.dialing !== null;
  }

  get canSend(): boolean {
    return !this.isClosed && !this.isShutDown && !this.shutsDownWhenDrained && !this.isMute && this.tls?.state !== TlsState.Failed;
  }

  /** TLS has failed, and what came before is still being read. What is written waits, and is lost. */
  get isBroken(): boolean {
    return !this.isClosed && this.tls?.state === TlsState.Failed;
  }

  get sentEnd(): boolean {
    return this.isShutDown;
  }

  /** The goodbye of TLS may still wait for the kernel. */
  get saidAll(): boolean {
    return this.isShutDown || (this.tls?.saidGoodbye === true && this.sealed <= LONGEST_ALERT);
  }

  /** What TLS is done with and the kernel does not have yet */
  get sealed(): int {
    return this.holdsFlight ? 0 : (this.tls?.outgoing().length ?? 0) + (this.outer?.outgoing().length ?? 0);
  }

  /** The kernel has not taken all that it was given. */
  get blocked(): boolean {
    return this.isBlocked;
  }

  get paused(): boolean {
    return this.isPaused;
  }

  get sawEnd(): boolean {
    return this.hasEnded;
  }

  /** What has been written and is not with the kernel yet. */
  get buffered(): int {
    return this.out.length + this.sealed;
  }

  /** The same for a script, which knows nothing of corks */
  unsent(): int {
    if (this.corks > 0) this.flush();
    return this.isClosed ? this.lost : this.buffered;
  }

  setOption(level: u8, name: u8, value: i32): int {
    const fd = this.descriptor();
    return fd === null ? -9 : this.line !== null ? 0 : sys.setOption(fd, level, name, value);
  }

  setTypeOfService(value: i32): int {
    const family = this.line === null ? this.localAddress()?.family : undefined;
    return family === Family.V6 ? this.setOption(41, 67, value) : family === Family.V4 ? this.setOption(0, 1, value) : family === Family.Unix ? -22 : -9;
  }

  /** Whether something has come in that has not been read, be it the end. */
  hasPendingRead(): boolean {
    const fd = this.descriptor();
    return fd !== null && !this.isConnecting && (this.line?.hasNews ?? sys.receive(fd, option, PEEK) !== Err.Again);
  }

  hasUnread(): boolean {
    const fd = this.descriptor();
    return fd !== null && (this.line?.hasNews ?? sys.receive(fd, option, PEEK) > 0);
  }

  /** How much the other side has acknowledged, or -1 */
  delivered(): number {
    const fd = this.descriptor();
    return fd === null || this.line !== null || sys.getTcpInfo(fd, 6, 11, info) < 0 ? -1 : load32(info, 120) + load32(info, 124) * 4294967296;
  }

  /** More than a stray line is an upload, which is what it lingers for. */
  isDispensable(): boolean {
    const fd = this.descriptor();
    if (fd === null || !this.isLingering || this.ignored > 1024 || this.buffered > 0 || this.hasUnread()) return false;
    return sys.getTcpInfo(fd, 6, 11, info) < 0 || load32(info, 144) === 0;
  }

  typeOfService(): int {
    const fd = this.descriptor();
    if (fd === null || this.line !== null) return -9;
    const family = this.localAddress()?.family;
    if (family === Family.Unix) return -22;
    const result = family === Family.V6 ? sys.getClass(fd, 41, 67, option) : sys.getService(fd, 0, 1, option);
    return result < 0 ? result : load32(option, 0);
  }

  localAddress(): Address | null {
    const fd = this.descriptor();
    return fd === null ? null : this.line !== null ? this.line.local : Address.local(fd);
  }

  remoteAddress(): Address | null {
    const fd = this.descriptor();
    return fd === null ? null : this.line !== null ? this.line.remote : Address.remote(fd);
  }

  private update(): int {
    if (this.dialing !== null) return 0;
    const events = (this.isPaused || this.hasEnded || this.isPutOff || this.isParked ? 0 : Ready.ToRead) | (this.isBlocked ? Ready.ToWrite : 0);
    this.line?.want(events);
    return this.want(this.line === null ? events : 0);
  }

  /** It has been accepted without the kernel. */
  begin(isPaused: boolean): void {
    this.isPaused = isPaused;
    this.update();
  }

  pause(): void {
    if (this.isPaused || this.isLingering) return;
    this.isPaused = true;
    this.update();
  }

  resume(): void {
    if (!this.isPaused) return;
    this.isPaused = false;
    if (this.isSecured || this.handedBack !== null || this.tls?.hasWholeRecord === true) soon(new ReadOn(this));
    this.update();
  }

  /** The peer, which has paused it, is given them again before anything else. */
  handBack(bytes: Uint8Array): void {
    this.handedBack = bytes.slice();
  }

  /** `drained` is called when there is room, even if nothing waits. */
  askForRoom(): void {
    if (this.isBlocked) return;
    this.isBlocked = true;
    if (this.fellShort) this.resetIfCutOff(true);
    this.update();
  }

  /** After an error that will not go away */
  stopAskingForRoom(): void {
    if (this.buffered > 0) return;
    this.isBlocked = false;
    this.update();
  }

  /** If the thread is ended from outside, nobody gets to call `leftBehind`. */
  resetIfCutOff(yes: boolean): void {
    const fd = yes === this.isArmed || isMainThread || this.line !== null ? null : this.descriptor();
    if (fd === null) return;
    this.isArmed = yes;
    sys.setLinger(fd, 1, 13, yes ? linger : noLinger, 8);
  }

  // ── sending ──

  cork(): Cork {
    if (this.corks++ === 0) corked.push(this);
    return new Cork(this);
  }

  /** For `Cork` */
  uncork(sends: boolean): void {
    if (--this.corks > 0) return;
    if (corked.at(-1) === this) corked.pop();
    else corked.splice(corked.indexOf(this), 1);
    if (sends && this.out.length > 0) this.flush();
  }

  /** For `Cork` */
  makeRoom(count: usize): View<Uint8Array> {
    if (count > this.out.spare) this.flush();
    return this.out.room(count);
  }

  /** For what is being added */
  offer: Loan | null = null;
  private loan: Loan | null = null;

  /** For `Cork`, which has got rid of `sent` bytes of `size` */
  borrows(size: usize, sent: usize): boolean {
    const offer = this.offer;
    if (offer === null || offer.size !== size || this.out.length > 0) return false;
    this.offer = null;
    this.loan = offer;
    this.out.ahead = size - sent;
    offer.begin();
    return true;
  }

  private repay(count: usize): void {
    this.out.ahead -= Math.min(count, this.out.ahead);
    if (this.out.ahead > 0) return;
    this.loan?.end();
    this.loan = null;
  }

  /** Copies what is left of the loan. */
  buyOut(): void {
    const loan = this.loan, count = this.out.ahead;
    if (loan === null || loan.last(count).length < count) return;
    const after = this.out.take();
    this.out.expect(count + after.length);
    this.out.add(loan.last(count));
    this.out.add(after);
    this.repay(count);
  }

  private dropOutput(): void {
    this.repay(this.out.ahead);
    this.out.clear();
  }

  private sendLent(loan: Loan): int {
    const bytes = loan.last(this.out.ahead);
    const sent = this.isBlocked ? 0 : bytes.length === 0 ? Err.Reset : this.transmit(bytes, bytes.subarray(0, 0), 0);
    if (sent <= 0) return sent;
    this.bytesWritten += sent;
    this.repay(sent);
    return this.loan === null ? this.flushOrFail() : this.refusal;
  }

  private sealLent(tls: Tls, loan: Loan): void {
    const part = loan.last(this.out.ahead).subarray(0, 4 * RECORD);
    const count = part.length;
    tls.send(part);
    if (count === 0) return this.giveUp(), this.dropOutput();
    this.bytesWritten += count;
    this.repay(count);
  }

  /** How many bytes of `first`, `second` and `end` the kernel took, or an error that will not go away. */
  private transmit(first: Uint8Array, second: Uint8Array, flags: u32, end: Uint8Array = NOTHING): int {
    const fd = this.descriptor();
    if (fd === null || this.dialing !== null || this.isHeld) return 0;
    if (this.isInternal) oweTurn();
    const since = leaving();
    const sent =
      this.line?.send(first, second) ??
      (end.length > 0 ? sys.writeThree(fd, first, second, end) : second.length === 0 ? sys.send(fd, first, flags) : first.length === 0 ? sys.send(fd, second, flags) : sys.writeBoth(fd, first, second));
    if (back(since, sent) < first.length + second.length) this.askForRoom();
    if (sent >= 0) this.failures = 0;
    return sent >= 0 ? sent : this.mayPass(sent) ? 0 : sent;
  }

  private mayPass(error: int): boolean {
    "use cold";
    if (error === Err.Again || error === Err.Interrupted || error === Err.NoBuffers || error === Err.NoMemory) return true;
    if (HOPELESS.includes(error) || this.failures >= MOST_FAILURES) return false;
    this.failures++;
    return true;
  }

  private sendOutermost(tls: Tls): int {
    const sealed = tls.outgoing();
    const sent = sealed.length === 0 ? 0 : this.isShutDown && this.line?.mayStayOpen !== true ? sealed.length : this.transmit(sealed, sealed.subarray(0, 0), 0);
    if (sent > 0) tls.sent(sent);
    if (sent >= 0) return sent;
    this.lost += tls.outgoing().length;
    tls.sent(tls.outgoing().length);
    this.giveUpSending(sent);
    return sent;
  }

  /** What the other side has sent is still read. After that it is closed. */
  giveUpSending(error: int): void {
    if (this.refusal !== 0 || this.isClosed || this.dialing !== null) return;
    this.refusal = error < -2 ? error | 0 : Err.Reset;
    this.sendEnd();
    soon(new AfterRefusal(this));
  }

  /** The other side may only have stopped reading. If it is gone, the reads say so. */
  stopSending(): void {
    this.dropOutput();
    this.sendEnd();
  }

  /** For `AfterRefusal` */
  closeIfRead(): void {
    if (this.isClosed) return;
    const tls = this.tls;
    if (tls === null && this.isPaused && this.peer.outwaitsPause() && this.hasUnread()) return this.ignore();
    if (this.closesWhenSent || !(this.hasUnread() || (tls?.plain().length ?? 0) > 0) || (tls === null && this.isPaused))
      this.finish(tls?.state === TlsState.Ended && tls.saidGoodbye ? 0 : Err.Reset);
    else if (tls !== null && this.isSecured) this.peer.refused();
    else this.resume();
  }

  dropHeldFlight(): void {
    const tls = this.tls;
    if (tls === null || !this.holdsFlight || tls.outgoing().length === 0) return;
    tls.sent(tls.outgoing().length);
    this.isMute = true;
  }

  private sendSealed(tls: Tls): int {
    this.holdsFlight = false;
    const outer = this.outer;
    if (outer === null) return this.sendOutermost(tls);
    let sent = this.sendOutermost(outer);
    while (sent >= 0 && outer.outgoing().length === 0 && tls.outgoing().length > 0) {
      const part = tls.outgoing().slice(0, 4 * RECORD);
      tls.sent(part.length);
      outer.send(part);
      sent = this.sendOutermost(outer);
    }
    return sent;
  }

  /** The loop is going to report that it has been hung up. */
  private giveUp(): void {
    const fd = this.descriptor();
    if (fd !== null && !this.isShutDown) sys.shutdown(fd, 2);
    this.line?.stopSending();
    this.line?.stopReceiving();
    this.isShutDown = true;
  }

  /** Hands the kernel as much as it takes of what waits. */
  flush(more: boolean = false): void {
    this.flushOrFail(more);
  }

  private hasToldEnd = false;

  /** Nothing follows, so that the end goes in the same packet. */
  flushLast(): void {
    const joins = this.tls === null && this.line === null && this.loan === null && this.out.length > 0 && !this.isBlocked && this.canSend;
    this.flush(joins);
    const fd = this.descriptor();
    if (joins && fd !== null && this.buffered === 0) this.hasToldEnd = back(leaving(), sys.shutdown(fd, 1)) === 0;
  }

  flushSoon(): void {
    if (reads === 0) this.flush();
    else if (late.at(-1) !== this) late.push(this);
  }

  /** Though the kernel has not said that it has room. It still says so afterwards. */
  flushOutOfTurn(): int {
    const wasBlocked = this.isBlocked;
    this.isBlocked = false;
    const error = this.flushOrFail();
    this.isBlocked ||= wasBlocked;
    return error;
  }

  /** 0, or an error that will not go away */
  flushOrFail(more: boolean = false): int {
    const tls = this.tls;
    if (this.out.hasGap) this.giveUp();
    if (this.isClosed || this.isShutDown) {
      this.dropOutput();
      if (tls !== null && !this.isClosed && this.line?.mayStayOpen === true) this.sendSealed(tls);
    } else if (tls !== null) {
      const hasToWait = this.isBlocked && this.sealed > 0;
      if (tls.isShakingHands || (!hasToWait && (!this.holdsFlight || this.out.length === 0))) this.sendSealed(tls);
      while (this.out.length > 0 && !tls.isShakingHands && this.sealed === 0 && !this.isMute && tls.state !== TlsState.Failed) {
        if (this.loan !== null) {
          this.sealLent(tls, this.loan);
        } else {
          const part = this.out.waiting().subarray(0, this.out.length < 5 * RECORD && this.peer.hasFrames ? this.out.length : 4 * RECORD);
          tls.send(part);
          this.bytesWritten += part.length;
          this.out.drop(part.length);
        }
        this.sendSealed(tls);
      }
    } else if (this.loan !== null) {
      return this.sendLent(this.loan);
    } else if (this.out.length > 0 && !this.isBlocked) {
      const waiting = this.out.waiting();
      const sent = this.transmit(waiting, waiting.subarray(0, 0), more ? MORE : 0);
      if (sent <= 0) return sent;
      this.bytesWritten += sent;
      this.out.drop(sent);
    }
    return this.refusal;
  }

  /** Sends what waits, and then as much of `bytes` and `end` as goes without waiting. It keeps none of them. How many, or an error. */
  send(bytes: Uint8Array, end: Uint8Array = NOTHING): int {
    if (this.out.hasGap) this.giveUp();
    if (!this.canSend) return 0;
    if (this.loan !== null) {
      const error = this.flushOrFail();
      if (error < 0 || this.loan !== null || !this.canSend) return error;
    }
    const tls = this.tls;
    if (tls !== null) return this.seal(tls, bytes, end);
    this.hasPutOffData ||= this.isHeld;
    const waiting = this.out.waiting();
    const before = waiting.length;
    if (this.isBlocked && before > 0) return 0;
    const sent = this.transmit(waiting, bytes, 0, end);
    if (sent <= 0) return sent;
    this.bytesWritten += sent;
    if (before > 0) this.out.drop(sent);
    return Math.max(sent - before, 0);
  }

  sendBelowTls(bytes: Uint8Array): int {
    return this.canSend ? this.transmit(bytes, bytes.subarray(0, 0), 0) : 0;
  }

  private seal(tls: Tls, bytes: Uint8Array, end: Uint8Array): int {
    const ahead = this.out.length;
    let joins = ahead > 0 && ahead <= RECORD && bytes.length > 0 && this.sealed === 0 && tls.state === TlsState.Open && !tls.isShakingHands && !this.isMute;
    if (joins) {
      tls.send(this.out.waiting());
      this.bytesWritten += ahead;
      this.out.drop(ahead);
    } else if (!this.holdsFlight || ahead > 0) this.flush();
    let done = 0;
    if (this.refusal !== 0) return this.refusal;
    this.hasPutOffData ||= !this.isSecured;
    for (; done < bytes.length && (joins || this.buffered === 0) && !tls.isShakingHands && tls.state !== TlsState.Failed; joins = false) {
      const part = bytes.subarray(done, done + (this.line === null ? 4 : 256) * RECORD);
      tls.send(part);
      done += part.length;
      if (done === bytes.length && end.length > 0) tls.send(end), (done += end.length);
      const sent = this.sendSealed(tls);
      if (sent < 0) return sent;
    }
    this.bytesWritten += done;
    return done;
  }

  /** From `position` on. How many bytes, or an error. */
  sendFile(file: Descriptor, position: BigInt64Array, count: usize): int {
    this.flush(true);
    const fd = this.descriptor();
    if (fd === null || this.out.length > 0) return 0;
    const sent = back(leaving(), sys.sendFile(fd, file, position, count));
    if (sent > 0) this.bytesWritten += sent;
    if (sent !== 0 && sent < count) this.askForRoom();
    return sent;
  }

  /** Says that nothing more is sent, after what waits. */
  shutDown(): void {
    if (!this.canSend) return;
    if (this.isHeld && this.line === null && !this.greetsBeforeEnd) return this.sendEnd();
    this.shutsDownWhenDrained = true;
    this.flush();
    this.shutDownIfDrained();
  }

  /** The loop is going to report the end. */
  stopReceiving(): void {
    const fd = this.descriptor();
    if (fd !== null) sys.shutdown(fd, 0);
    this.endIsNear = this.line === null;
    this.line?.stopReceiving();
  }

  private shutDownIfDrained(): void {
    const tls = this.tls;
    if (this.dialing !== null || this.isHeld || this.out.length > 0) return;
    if (this.isInternal) oweTurn();
    if (tls !== null) {
      this.resetIfCutOff(false);
      tls.end(this.line?.mayStayOpen !== true);
      this.sendSealed(tls);
      if (this.buffered > 0) return;
    }
    this.sendEnd();
    if (this.hasEnded) this.askForRoom();
  }

  private sendEnd(): void {
    const fd = this.descriptor();
    if (fd !== null && !this.isShutDown && !this.hasToldEnd) back(leaving(), sys.shutdown(fd, 1));
    this.line?.stopSending();
    this.isShutDown = true;
    this.shutsDownWhenDrained = false;
  }

  /** There may be room by now, which the loop has had no turn to report. */
  flushAnyway(): void {
    this.isBlocked = false;
    this.resetIfCutOff(false);
    this.flush();
  }

  tryAgain(): void {
    if (!this.isClosed) this.writable();
  }

  private writable(): void {
    this.isBlocked = false;
    this.resetIfCutOff(this.isArmed && this.peer.isMidway());
    if (this.refusal !== 0) return void this.update();
    if (this.isMute) return this.finish(0);
    const error = this.flushOrFail();
    if (this.closesWhenSent && !this.shutsDownWhenDrained) return this.sealed === 0 ? this.finish(0) : void this.update();
    if (this.shutsDownWhenDrained) this.shutDownIfDrained();
    else if (this.buffered > 0 || error < 0) this.peer.sentSome(error);
    else if (!this.isShutDown && (this.tls === null || this.isSecured)) this.peer.drained();
    if (this.refusal !== 0) return void this.update();
    if (this.isShutDown && (this.hasEnded || this.closesWhenSent)) return this.close();
    this.update();
  }

  // ── receiving ──

  private giveAgain(): boolean {
    const again = this.handedBack;
    this.handedBack = null;
    if (again === null) return false;
    this.peer.received(again);
    return true;
  }

  private sawTheEnd(isHungUp: boolean): void {
    if (this.handedBack !== null) return;
    if (this.refusal !== 0) return isHungUp && this.hangUpClosesUnsent ? this.finish(Err.Reset) : this.closeIfRead();
    if (this.isShutDown) return this.close();
    const wasKnown = this.hasEnded;
    this.hasEnded = true;
    if (this.isLingering && !isHungUp) return void this.update();
    if (!wasKnown) this.peer.ended();
    if (!this.allowsHalfOpen || isHungUp) return this.close();
    this.isBlocked ||= !wasKnown && !this.isShutDown;
    this.update();
  }

  private failAfterTheEnd(): void {
    const error = this.pendingError() || Err.Reset;
    if (this.isShutDown) return this.close();
    if (!this.hasEnded && this.handedBack === null) this.sawTheEnd(false);
    this.close(error);
  }

  /** Whether the handshake goes on */
  private ask(tls: Tls): boolean {
    if (!this.hasAsked) {
      this.hasAsked = true;
      this.isAsking = this.line === null;
      const isAnswered = this.peer.asked(tls);
      this.isAsking = false;
      if (this.owesReset) this.reset();
      else if (this.owesClose) this.finish(0);
      if (this.isClosed) return false;
      if (isAnswered) tls.proceed();
    }
    if (tls.question !== null && tls.unread > MOST_HELD) this.finish(0);
    return tls.question === null;
  }

  proceed(): void {
    if (this.isClosed) return;
    this.tls?.proceed();
    this.ready(Ready.ToRead);
  }

  private unseal(tls: Tls, buffer: Uint8Array): void {
    if (tls.question !== null && !this.ask(tls)) return;
    if (tls.state === TlsState.Failed && !tls.isServer && !this.isSecured && tls.authorizationError === tls.error?.code) tls.sent(tls.outgoing().length);
    const isNews = !this.isSecured && tls.state !== TlsState.Handshake;
    const breaks = tls.state === TlsState.Failed && (!isNews || tls.wasOpen);
    const bringsMore = isNews && tls.plain().length > 0, peer = this.peer;
    if (isNews && tls.wasOpen) this.holdsFlight = true;
    else this.sendSealed(tls);
    if (isNews && !tls.wasOpen) this.line?.passOn();
    if (this.isClosed) return;
    if (isNews) {
      if ((tls.keyLog?.length ?? 0) > 0) this.peer.noted(tls);
      if (this.isClosed) return;
      this.isSecured = true;
      this.peer.secured(tls);
      if (this.isClosed) return;
      if (this.isMute) return this.finish(0);
      if (this.out.length > 0) this.flush();
      if (!bringsMore && !this.hasPutOffData) this.flush();
      if (!bringsMore) this.tellIfDrained(tls);
      if (this.isClosed) return;
      this.flush();
      if (this.shutsDownWhenDrained) this.shutDownIfDrained();
      this.line?.passOn();
    }
    if (tls.newSessions.length + (tls.keyLog?.length ?? 0) > 0) this.peer.noted(tls);
    if (this.isClosed) return;
    const hasRenegotiated = this.isRenegotiating && !tls.isShakingHands;
    if (hasRenegotiated) this.peer.renegotiated(tls);
    if (this.isClosed) return;
    this.isRenegotiating = this.isSecured && tls.isShakingHands;
    this.isDraining ||= tls.state === TlsState.Failed;
    this.isBreaking = breaks;
    while (!this.isClosed && (this.isDraining || !this.isPaused) && this.tls === tls) {
      if (this.giveAgain()) continue;
      const plain = tls.plain().subarray(0, buffer.length);
      const count = plain.length;
      if (count === 0) break;
      buffer.set(plain);
      tls.consumed(count);
      this.bytesRead += count;
      this.peer.received(buffer.subarray(0, count));
    }
    this.isBreaking = false;
    if (hasRenegotiated) this.tryAgain();
    if (bringsMore && this.peer === peer) this.tellIfDrained(tls);
    if (breaks) this.line?.passOn();
    if (breaks && !this.isClosed) this.peer.broken(tls);
    if (tls.state === TlsState.Failed) this.close(Err.Protocol);
    else if (tls.state === TlsState.Ended && tls.plain().length === 0 && !this.hasEnded && !this.isClosed && this.outer !== tls) this.heardGoodbye();
  }

  private tellIfDrained(tls: Tls): void {
    if (this.buffered === 0 && this.refusal === 0 && !tls.saidGoodbye && tls.state !== TlsState.Failed) this.peer.drained();
  }

  private heardGoodbye(): void {
    if (this.refusal === 0 && (!this.isShutDown || !this.allowsHalfOpen)) return this.sawTheEnd(false);
    this.hasEnded = true;
    this.peer.ended();
    if (this.refusal === 0) this.close();
    else this.closeIfRead();
  }

  private ignoreInput(count: int): void {
    this.ignored = Math.min(this.ignored + count, MOST_IGNORED) | 0;
    if (this.ignored < MOST_IGNORED || !this.stopsReading) return;
    this.isPaused = true;
    this.update();
  }

  /** Passes on what has come from the proxy. */
  private unsealTwice(outer: Tls, tls: Tls, buffer: Uint8Array): void {
    this.isDraining ||= outer.state === TlsState.Failed;
    for (let count = 1; count > 0 && !this.isClosed; ) {
      const plain = outer.plain().slice();
      count = tls.receive(plain);
      outer.consumed(count);
      this.unseal(tls, buffer);
    }
    if (outer.state === TlsState.Failed) this.close(Err.Protocol);
    else if (outer.state === TlsState.Ended && outer.plain().length === 0 && tls.plain().length === 0 && !this.hasEnded && !this.isClosed) this.sawTheEnd(false);
  }

  private feed(tls: Tls, count: int, buffer: Uint8Array): void {
    if (!this.isTapped) return tls.received(count);
    const sealed = tls.room().subarray(0, Math.min(count, buffer.length));
    const kept = sealed.length;
    buffer.set(sealed);
    tls.received(count);
    this.peer.overheard(buffer.subarray(0, kept));
  }

  private receive(fd: Descriptor, room: Uint8Array): int {
    return this.line?.receive(room) ?? back(leaving(), sys.receive(fd, room, 0));
  }

  private read(buffer: Uint8Array, events: u32): void {
    const hasFailed = (events & Ready.Failed) !== 0;
    const isHungUp = (events & Ready.HungUp) !== 0;
    this.isDraining = hasFailed || (isHungUp && this.isInternal && this.tls === null);
    for (let rounds = 0; this.isDraining || !this.isPaused; rounds++) {
      if (this.giveAgain()) continue;
      const fd = this.descriptor();
      if (fd === null) return;
      const tls = this.outer ?? this.tls;
      const offered = tls === null && this.line === null && !this.isLingering ? this.peer.roomOffered() : null;
      const room = offered?.room ?? (tls === null ? buffer.length : tls.room().length);
      const count = room === 0 ? Err.Again : (offered?.fillFrom(fd) ?? this.receive(fd, tls === null ? buffer : tls.room()));
      if (count === 0) return hasFailed ? this.failAfterTheEnd() : this.sawTheEnd(isHungUp);
      if (count < 0 && count !== Err.Again && count !== Err.Interrupted) return this.close(count);
      if (this.isLingering && count > 0) this.ignoreInput(count);
      if (tls !== null) {
        if (count > 0) this.feed(tls, count, buffer);
        if (this.tls === tls) this.unseal(tls, buffer);
        const inner = this.tls;
        if (inner !== tls && inner !== null && this.outer === tls && !this.isClosed) this.unsealTwice(tls, inner, buffer);
      } else if (count > 0 && !this.isLingering) {
        this.bytesRead += count;
        if (offered !== null) this.peer.filled(count);
        else this.peer.received(buffer.subarray(0, count));
      }
      if (count < 0 || (!hasFailed && !isHungUp && ((count < room && !this.endIsNear) || rounds >= 10))) break;
    }
    if (hasFailed) this.close(this.pendingError() || Err.Reset);
    else if (this.refusal !== 0 && this.tls === null) this.closeIfRead();
    else if (!isHungUp || !this.isPaused) return;
    else if (this.peer.outwaitsPause() && this.hasUnread()) this.ignore();
    else if (this.hangUpClosesUnsent && (this.isBlocked || this.refusal !== 0)) this.sawTheEnd(true);
    else this.ignore();
  }

  ready(events: u32): void {
    if (this.dialing !== null) return this.connected(events);
    if ((events & (Ready.ToWrite | Ready.Failed)) === Ready.ToWrite) this.writable();
    if (events === Ready.ToWrite && this.tls === null) return;
    if (this.isReading) return this.putOff(events);
    if (!this.isSecured && this.tls !== null && (events & ~Ready.ToWrite) === Ready.ToRead && this.hasToWait()) return;
    let buffer = spareBuffer;
    spareBuffer = null;
    if (buffer === null) buffer = new Uint8Array(524288);
    this.isReading = true;
    reads++;
    this.read(buffer, events);
    reads--;
    if (late.length > 0) flushLate();
    (this.outer ?? this.tls)?.rest();
    this.isReading = false;
    spareBuffer = buffer;
    if (!this.isPutOff) return;
    this.isPutOff = false;
    if (this.tls !== null) soon(new ReadOn(this));
    this.update();
  }

  /** Handshakes are costly, and must not hold up the connections that are open. */
  private hasToWait(): boolean {
    if (this.isParked) return true;
    if (this.line !== null || this.isPaused || this.tls?.hasWholeRecord === true) return false;
    if (this.hasWaited) return (this.hasWaited = false);
    if (loop.budget > 0) return loop.budget-- === 0;
    if (!this.hasUnread()) return false;
    this.park();
    this.update();
    return true;
  }

  protected unparked(): void {
    this.hasWaited = !this.isPaused;
    this.update();
  }

  /** In a turn of the loop that the peer has begun */
  private putOff(events: u32): void {
    this.isPutOff = true;
    if ((events & (Ready.Failed | Ready.HungUp)) !== 0) this.ignore();
    else this.update();
  }

  /** From now on everything goes through `tls`. `early` has been read already, and belongs to it. */
  secure(tls: Tls, early: Uint8Array): void {
    this.outer ??= this.tls;
    this.tls = tls;
    this.isSecured = this.isHeld = false;
    tls.receive(early);
    this.askForRoom();
  }

  /** Until `secure` is called */
  hold(): void {
    this.isHeld = true;
  }

  timedOut(): void {
    if (this.closesWhenSent) this.finish(0);
    else if (this.isLingering) this.finish(this.tls === null && this.hasUnread() ? Err.TimedOut : 0);
    else this.peer.timedOut();
  }

  private finish(error: int): void {
    this.resetIfCutOff(false);
    if (this.isInternal) oweTurn();
    this.line?.close(false);
    this.dispose();
    this.dialing?.race?.callOff();
    if (error !== Err.Canceled) this.dialing?.guide?.wasWrong();
    if (this.isTunnel) tunnels.live--;
    this.dialing = this.handedBack = null;
    this.lostPlain = this.out.length > 0;
    this.lost += this.tls?.saidGoodbye === true ? this.out.length : this.buffered;
    this.dropOutput();
    for (const tls of [this.tls, this.outer]) {
      tls?.destroy();
      tls?.sent(tls.outgoing().length);
      tls?.rest();
    }
    const peer = this.peer;
    this.peer = NOBODY;
    peer.closed(error);
  }

  abandon(): void {
    if (this.fellShort) this.reset();
    else this.close();
  }

  cutShort(): void {
    this.close(-12);
  }

  close(error: int = 0): void {
    if (this.isClosed) return;
    if (this.isAsking) return void (this.owesClose = true);
    if (error === 0) this.sayGoodbye();
    if (!this.isClosed) this.finish(this.dialing === null ? error : Err.Canceled);
  }

  private sayGoodbye(): void {
    const tls = this.tls;
    if (tls === null || !this.isSecured || this.isShutDown || this.isMute || this.buffered > 0) return;
    tls.end();
    this.sendSealed(tls);
    this.line?.passOn();
  }

  /** With all the others of its owner, which has more for it if it `holdsTail`. The other side must not take for whole what is not. */
  closeWithAll(holdsTail: boolean): void {
    const tls = this.tls, isUnanswered = tls !== null && this.isSecured && tls.state === TlsState.Open && !tls.saidGoodbye;
    if (isUnanswered && !this.fellShort && !this.isAsking) this.sayGoodbye();
    if (tls !== null ? isUnanswered || this.fellShort : holdsTail && !this.isLingering) this.reset();
    else this.close();
  }

  private get fellShort(): boolean {
    return this.isSecured && this.isBlocked && this.tls?.saidGoodbye === false;
  }

  leftBehind(): void {
    const fd = this.descriptor();
    if (fd !== null && this.line === null && (this.fellShort || this.peer.isMidway())) sys.setLinger(fd, 1, 13, linger, 8);
  }

  discard(): void {
    this.lost += this.out.length;
    this.dropOutput();
  }

  /** It does not wait for anything. */
  closeCurtly(): void {
    this.closeRudely();
    this.closeRudely();
  }

  /** TLS does not say goodbye. What it has sealed counts as written, so the first time it waits for that. */
  closeRudely(): void {
    if (this.isClosed) return;
    if (this.isAsking) return void (this.owesClose = true);
    const tls = this.tls;
    if (tls !== null && this.dialing === null && !this.closesWhenSent && !this.isMute && tls.state !== TlsState.Failed) {
      this.discard();
      this.sendSealed(tls);
      if (this.sealed > 0 && !this.isHeld) {
        this.setTimeout(SECONDS_TO_LINGER);
        this.closesWhenSent = this.keepsDeadline = true;
        return;
      }
    }
    this.finish(this.dialing === null ? 0 : Err.Canceled);
  }

  get waitsToClose(): boolean {
    return this.closesWhenSent;
  }

  /** The kernel may still have much to send, and what comes in after a close would make it drop that. */
  linger(): void {
    this.stopsReading = true;
    if (this.tls !== null || this.hasEnded || this.isClosed || this.dialing !== null) return this.closeAfterSending();
    this.lingerOn();
  }

  private lingerOn(): void {
    this.resume();
    this.setTimeout(SECONDS_TO_LINGER);
    this.isLingering = this.keepsDeadline = true;
    this.shutDown();
  }

  /** With TLS there can be something left of what was taken, and to close over what has not been read would make the kernel drop it. */
  closeAfterSending(): void {
    if (this.isLingering || this.closesWhenSent || this.isBreaking) return;
    if (this.isAsking) return void (this.owesClose = true);
    const isStuck = this.isMute || this.isShutDown;
    const isOver = this.tls?.state !== TlsState.Open && (this.tls?.plain().length ?? 0) === 0;
    if (isStuck || (isOver && this.buffered === 0)) return this.close();
    this.lingerOn();
  }

  /** The other side gets a reset, and what has not been sent is lost. */
  reset(): void {
    const fd = this.descriptor();
    if (fd === null) return;
    if (this.isAsking) return void (this.owesReset = true);
    this.isArmed = false;
    sys.setLinger(fd, 1, 13, linger, 8);
    this.line?.close(true);
    this.finish(this.dialing === null ? 0 : Err.Canceled);
  }
}
