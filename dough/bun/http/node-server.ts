"use dough";
// A connection to a server of node:http: requests can be ahead of the responses, and a script says when it ends.
import { TlsState } from "../crypto/tls.ts";
import { Queue } from "../net/queue.ts";
import { Socket } from "../net/socket.ts";
import { spells } from "./bytes.ts";
import { Chunks } from "./chunks.ts";
import { Bad, CONTENT_LENGTH, Framing, NodeHead, Rules, Says, scanTrailers, strayInTrailers, TRANSFER_ENCODING } from "./node-head.ts";
import { NodeReplies, Reply } from "./node-replies.ts";
import { heads, MOST_FIELDS } from "./request-head.ts";
import { Connections } from "./server.ts";

const NOTHING = new Uint8Array(0);
/** The method, the version, colons and ends of lines, which the limit does not count */
const FRAMING = (MOST_FIELDS + 2) * 4 + 64;
const IN_THIS_READ = -1;
const MOST_TRAILERS = 199;
const SECONDS_AFTER_ERROR = 10;

/** Why it does not read */
export const enum Pause {
  Body = 1,
  /** The responses do not get out as fast as the requests come in. */
  Flood = 2,
  Socket = 4,
}

const enum Reading {
  Head,
  Length,
  Chunks,
  Trailers,
  UntilEof,
  Tunnel,
  Failed,
}

export abstract class NodeApp extends Connections {
  readonly rules = new Rules();
  allowsHalfOpen = false;
  /** Those that neither read nor have anything to send keep nobody waiting. */
  parked: int = 0;
  private readonly connections = new Set<NodeConnection>();

  connectionCount(): int {
    return this.connections.size - this.parked;
  }

  protected add(connection: NodeConnection): void {
    const socket = connection.socket;
    socket.peer = connection;
    socket.allowsHalfOpen = socket.hangUpClosesUnsent = true;
    this.connections.add(connection);
  }

  abstract unparked(): void;

  forget(connection: NodeConnection): void {
    if (this.connections.delete(connection)) this.left();
  }

  closeIdle(alsoLater: boolean): int {
    let count = 0;
    for (const c of [...this.connections].reverse()) if (c.closeIfIdle()) count++;
    return count;
  }

  closeAll(): void {
    for (const c of [...this.connections].reverse()) c.socket.close();
  }
}

export abstract class NodeConnection extends NodeReplies implements Alone {
  wantsBody = false;
  bytesRead: number = 0;
  /** What comes in is also passed on as it is. */
  readsRaw = false;
  leavesAfterBody = false;
  private isDueToLeave = false;
  /** Not only for the moment, and it can do without */
  private isDetached = false;
  /** What follows the head is not HTTP. */
  private isTunnel = false;
  private isRestTaken = false;
  private isParked = false;
  private hasStoppedParsing = false;
  private pauses: u8 = 0;
  private tellsWhenParsed = false;
  private sawFin = false;
  private peerEnded = false;
  private isHalfClosed = false;
  private shutsDownWhenDrained = false;
  private closesWhenIdle = false;
  private closesAfterMessage = false;
  private closesWhenDrained = false;
  private sawLastRequest = false;
  /** What it says to everything that comes in after it has failed */
  private failure: int = Bad.Nothing;
  /** In milliseconds. 0: it is between messages. */
  private messageStart: number = performance.now();
  private hasHead = false;
  private hasTimedOut = false;
  private reading: Reading = Reading.Head;
  private remaining: int = 0;
  /** Where the read has got to, and what is wrong with it */
  private at: usize = 0;
  private bad: int = Bad.Nothing;
  private readonly partial = new Queue();
  private readonly chunks = new Chunks(true);

  constructor(
    private readonly app: NodeApp,
    socket: Socket,
  ) {
    super(socket);
  }

  /** `bytes` are those of the head, and `after` is the rest of the read. */
  protected abstract gotRequest(head: NodeHead, bytes: Uint8Array, after: Uint8Array, isQueued: boolean): void;
  protected abstract gotBody(bytes: Uint8Array, isLast: boolean): void;
  /** Before the end of the body */
  protected abstract gotTrailers(section: Uint8Array): void;
  protected abstract gotRaw(bytes: Uint8Array): void;
  /** No script hears of what has come in. */
  protected abstract gotUnheard(): void;
  /** Whether a script is going to call `finishParsing` */
  protected abstract gotEnd(): boolean;
  protected abstract gotBodyBeforeUpgrade(head: Uint8Array): void;
  protected abstract gotError(bad: int, bytes: Uint8Array): void;
  protected abstract hasParsed(): void;
  protected abstract gotRoom(): void;
  protected abstract gotRoomForRaw(): void;
  protected abstract isOver(error: int, peerEnded: boolean): void;

  /** Closed, or somebody else's */
  get isGone(): boolean {
    return this.socket.peer !== this;
  }

  /** What the kernel has not taken */
  get backlog(): int {
    return this.socket.blocked ? this.socket.buffered : 0;
  }

  /** Without what TLS is done with */
  get unsealed(): int {
    return this.socket.blocked ? this.socket.out.length : 0;
  }

  get isWaitingForReader(): boolean {
    return (this.pauses & (Pause.Body | Pause.Socket)) !== 0;
  }

  get closesSoon(): boolean {
    return this.closesAfterMessage;
  }

  established(): void {
    this.isIdle = true;
  }

  // ── requests ──

  private get isInBody(): boolean {
    return this.reading !== Reading.Head && this.reading !== Reading.UntilEof;
  }

  private get readsBodyAfterOwnEnd(): boolean {
    return this.isHalfClosed && !this.leavesAfterBody && this.wantsBody;
  }

  /** And not because it could not send */
  private get hasSaidTheEnd(): boolean {
    const tls = this.socket.tls;
    return this.socket.sentEnd && (tls === null || this.socket.refusal === 0 || tls.saidGoodbye);
  }

  private get mostHeadBytes(): int {
    const most = this.app.rules.mostBytes;
    return most === 0 ? heads.most : most + FRAMING;
  }

  private fail(bad: int): boolean {
    this.bad = bad;
    return false;
  }

  private get owesReply(): boolean {
    return (this.reply & Reply.IsPending) !== 0 || this.queued.length > 0;
  }

  private turnAway(): boolean {
    "use cold";
    if (!this.isDrainingBeforeClose) {
      this.hasStoppedParsing = true;
      this.messageStart = 0;
      this.isIdle = !this.owesReply;
    }
    this.flush();
    this.closeIfDone();
    return false;
  }

  private begin(head: NodeHead, bytes: Uint8Array, after: Uint8Array): boolean {
    if (this.isDrainingBeforeClose || (this.isHalfClosed && !this.socket.sentEnd)) return this.turnAway();
    if (this.hasStoppedParsing) return false;
    if (this.messageStart === 0) this.messageStart = IN_THIS_READ;
    this.hasHead = true;
    this.isIdle = false;
    const isQueued = this.owesReply || this.wantsRoom;
    const reply = Reply.IsPending | (head.isAncient ? Reply.IsAncient | Reply.Closes : this.sawLastRequest ? Reply.Closes : 0);
    if (this.wantsRoom || this.backlog > 0) this.pauseReads(Pause.Flood);
    if (isQueued) {
      this.queued.push(reply);
    } else {
      this.reply = reply;
      this.trailers = "";
    }
    this.hasMoreToParse = after.length > head.contentLength && !head.isEncoded;
    this.gotRequest(head, bytes, after, isQueued);
    return !this.isGone && (!this.hasSaidTheEnd || this.readsBodyAfterOwnEnd);
  }

  private endMessage(): void {
    this.messageStart = 0;
    this.hasHead = this.hasTimedOut = false;
  }

  private deliver(bytes: Uint8Array, isLast: boolean): boolean {
    const leaves = isLast && this.leavesAfterBody;
    if (isLast) {
      this.endMessage();
      this.leavesAfterBody = false;
      if (!leaves && !this.owesReply) this.isIdle = true;
    }
    if (this.wantsBody) {
      this.gotBody(bytes, isLast);
      if (this.isGone) return false;
      if (isLast) this.wantsBody = false;
      if (this.hasSaidTheEnd && !leaves && (isLast || !this.readsBodyAfterOwnEnd)) return false;
    }
    if (isLast && this.closesAfterMessage) this.closeNow();
    else this.isDueToLeave = leaves;
    return !leaves && !this.isGone;
  }

  private readHead(bytes: Uint8Array): boolean {
    const known = this.partial.length;
    if (known === 0) while (this.at < bytes.length && (bytes[this.at] === 13 || bytes[this.at] === 10)) this.at++;
    const at = this.at;
    if (at >= bytes.length) return true;
    if (this.sawLastRequest) return this.fail(Bad.Closed);
    const head = new NodeHead();
    const rules = this.app.rules;
    const most = this.mostHeadBytes;
    if (known > 0) this.partial.add(bytes.subarray(at, at + Math.min(most - known, bytes.length)));
    const bad = head.parse(known > 0 ? this.partial.waiting() : bytes.subarray(at), rules);
    if (bad === Bad.Short) {
      if (known + bytes.length - at >= most) return this.fail(Bad.HeadTooLarge);
      if (known === 0) this.partial.add(bytes.subarray(at));
      this.at = bytes.length;
      return !this.partial.hasGap || this.fail(Bad.HeadTooLarge);
    }
    if (bad !== Bad.Nothing || head.length > most) return this.fail(bad || Bad.HeadTooLarge);
    this.sawLastRequest = head.isAncient || (head.says & Says.Close) !== 0;
    const wrong = head.decideFraming(known > 0 ? this.partial.waiting() : bytes.subarray(at), rules);
    if (wrong === Bad.Length || wrong === Bad.HugeLength) this.reading = Reading.Failed;
    if (wrong !== Bad.Nothing) return this.fail(wrong);
    if (head.isLast) head.says |= Says.Close;
    const end = Math.min(at + Math.max(head.length - known, 0), bytes.length);
    this.remaining = head.contentLength;
    if (this.remaining > 0) this.reading = Reading.Length;
    this.isTunnel ||= head.isTunnel;
    this.at = this.remaining > 0 || head.isEncoded ? bytes.length : end;
    if (
      !(known > 0
        ? this.begin(head, this.partial.take().subarray(0, head.length), bytes.subarray(end))
        : this.begin(head, bytes.subarray(at, end), bytes.subarray(end)))
    )
      return false;
    this.sawLastRequest ||= head.isLast;
    if (head.framing === Framing.Invalid) return this.fail(Bad.Encoding);
    this.at = this.isTunnel ? bytes.length : end;
    if (this.isTunnel) return (this.reading = Reading.Tunnel), true;
    if (head.framing === Framing.Length) return this.readLength(bytes);
    this.reading = head.framing === Framing.Chunks ? Reading.Chunks : Reading.UntilEof;
    this.chunks.reset();
    return true;
  }

  private readLength(bytes: Uint8Array): boolean {
    const part = bytes.subarray(this.at, this.at + Math.min(this.remaining, bytes.length));
    this.at += part.length;
    this.remaining -= part.length;
    if (this.remaining === 0) this.reading = Reading.Head;
    return (part.length === 0 && this.remaining > 0) || this.deliver(part, this.remaining === 0);
  }

  private readChunks(bytes: Uint8Array): boolean {
    const chunks = this.chunks;
    const next = chunks.next(bytes, this.at);
    if (chunks.hasFailed)
      return this.fail(chunks.isTooLong ? Bad.ExtensionTooLarge : chunks.isUnterminated ? Bad.Unterminated : Bad.Chunks);
    if (chunks.isWhole) this.reading = Reading.Trailers;
    this.at = bytes.length;
    if (chunks.dataEnd > 0 && !this.deliver(bytes.subarray(chunks.dataStart, chunks.dataEnd), false)) return false;
    this.at = next;
    return true;
  }

  private checkTrailers(section: Uint8Array): int {
    const rules = this.app.rules;
    let bad: int = Bad.Nothing;
    const count = scanTrailers(section, rules.hasLenientValues, (name, colon) => {
      if (bad === Bad.Nothing)
        bad = spells(section, name, colon, CONTENT_LENGTH)
          ? Bad.LengthInTrailers
          : spells(section, name, colon, TRANSFER_ENCODING)
            ? Bad.Encoding
            : Bad.Nothing;
    });
    if (count === 0) return Bad.Field;
    if (rules.mostFields !== 0 && Math.min(count, MOST_TRAILERS) > rules.mostFields) return Bad.TrailersTooLarge;
    return rules.hasLenientEncoding ? Bad.Nothing : bad;
  }

  /** They are kept where the beginning of a head is at other times. */
  private readTrailers(bytes: Uint8Array): boolean {
    const lf = bytes.indexOf(10, this.at);
    const end = lf < 0 ? bytes.length : lf + 1;
    const known = this.partial.length;
    this.partial.add(bytes.subarray(this.at, end));
    this.at = end;
    const length = this.partial.length;
    const all = this.partial.waiting();
    const cr = all.indexOf(13, Math.max(known - 1, 0));
    const isStray = cr >= 0 && cr + 1 < all.length && cr + 2 <= this.mostHeadBytes && all[cr + 1] !== 10 && (cr >= known || all[known - 1] === 13);
    if (isStray) return this.fail(strayInTrailers(all.subarray(0, cr), this.app.rules.hasLenientValues));
    if (length > this.mostHeadBytes || this.partial.hasGap) return this.fail(Bad.TrailersTooLarge);
    if (lf < 0) return true;
    if (length < 2 || all[length - 2] !== 13) return this.fail(Bad.Chunks);
    if (length > 2 && all[length - 3] !== 10) return true;
    this.reading = Reading.Head;
    const section = this.partial.take();
    const bad = length === 2 ? Bad.Nothing : this.checkTrailers(section);
    if (bad !== Bad.Nothing) return this.fail(bad);
    if (length > 2) this.gotTrailers(section);
    return this.deliver(NOTHING, true);
  }

  /** False if it has been stopped */
  private read(bytes: Uint8Array): boolean {
    this.at = 0;
    this.bad = Bad.Nothing;
    let goesOn = true;
    while (goesOn && this.at < bytes.length) {
      if (this.reading === Reading.UntilEof || (this.isTunnel && this.reading !== Reading.Head)) {
        const rest = bytes.subarray(this.at);
        this.at = bytes.length;
        goesOn = this.deliver(rest, false);
      } else if (this.reading === Reading.Head) goesOn = this.readHead(bytes);
      else if (this.reading === Reading.Length) goesOn = this.readLength(bytes);
      else if (this.reading === Reading.Chunks) goesOn = this.readChunks(bytes);
      else goesOn = this.readTrailers(bytes);
    }
    return goesOn;
  }

  private complain(bytes: Uint8Array): void {
    "use cold";
    this.hasStoppedParsing = true;
    this.failure = this.bad;
    this.gotError(this.bad, bytes);
    if (this.isGone) return void this.socket.flush();
    if (this.closesAfterMessage) return this.closeNow();
    if (!this.owesReply) this.socket.setTimeout(SECONDS_AFTER_ERROR);
    this.flush();
    if (!this.socket.sentEnd) this.closeIfDone();
  }

  /** Whether it is for the parser */
  private sift(bytes: Uint8Array): boolean {
    "use cold";
    if (this.shutsDownWhenDrained && this.isHalfClosed) this.gotUnheard();
    if (this.isGone || (this.socket.sentEnd && !this.isDetached && !this.readsBodyAfterOwnEnd)) return false;
    if (this.readsRaw) this.gotRaw(bytes);
    if (this.isGone) return false;
    if (!this.hasStoppedParsing) return !this.isDrainingBeforeClose;
    if (this.failure !== Bad.Nothing && !this.isDetached) this.gotError(this.failure, bytes);
    return false;
  }

  received(bytes: Uint8Array): void {
    const socket = this.socket;
    this.bytesRead += bytes.length;
    const isUsual = !socket.sentEnd && !this.readsRaw && !this.hasStoppedParsing && !this.isDrainingBeforeClose;
    if (!isUsual && !this.sift(bytes)) return;
    const wasIdle = this.isIdle;
    this.isIdle = false;
    this.isParsing = true;
    const goesOn = this.read(bytes);
    this.isParsing = this.hasMoreToParse = false;
    if (this.messageStart === IN_THIS_READ) this.messageStart = performance.now();
    if (this.isDueToLeave) {
      this.isDueToLeave = false;
      this.flush();
      return this.gotBodyBeforeUpgrade(bytes.subarray(this.at));
    }
    if (this.bad !== Bad.Nothing) return this.complain(bytes);
    if (this.closesAfterMessage && !this.isGone) return this.closeNow();
    if (!goesOn || this.isGone) {
      this.flush();
      if (this.isGone && !goesOn && !this.isRestTaken && this.at < bytes.length && socket.canSend) socket.peer.received(bytes.subarray(this.at));
      return;
    }
    if (this.tellsWhenParsed) {
      this.tellsWhenParsed = false;
      this.hasParsed();
    }
    const isInHead = this.reading === Reading.Head && this.partial.length > 0;
    if (isInHead && !this.isGone) {
      if (this.messageStart === 0) this.messageStart = performance.now();
      this.gotUnheard();
    }
    if (this.isGone || !this.isDrainingBeforeClose) this.flush();
    if (this.isGone) return;
    if (wasIdle && !this.owesReply && !this.isInBody && !isInHead) this.isIdle = true;
    this.closeIfDone();
  }

  sentSome(error: int): void {
    if (error < 0 && this.sawFin) this.socket.close();
  }

  drained(): void {
    this.gotRoomForRaw();
    if (this.wantsRoom && !this.isGone) this.gotRoom();
    if (this.isGone) return;
    this.flush();
    this.endFlood();
    if (!this.isToBeClosed || this.socket.buffered > 0) return;
    if (this.shutsDownWhenDrained && !this.wantsRoom && !this.socket.sentEnd) {
      this.isHalfClosed = true;
      this.halfClose();
      if (this.peerEnded && !this.isGone) this.close();
    } else if ((this.reply & Reply.IsPending) === 0 || this.closesWhenDrained || (this.sawFin && !this.app.allowsHalfOpen && !this.wantsRoom)) {
      this.shutAndClose();
    }
  }

  private endBody(): void {
    if (this.wantsBody) this.gotBody(NOTHING, true);
    this.wantsBody = false;
  }

  /** Whether the input has ended in the middle of a message */
  finishParsing(): boolean {
    if (this.hasStoppedParsing) return false;
    if (this.reading === Reading.UntilEof) {
      this.reading = Reading.Head;
      this.endMessage();
      this.endBody();
    }
    return !this.isGone && (this.hasStoppedParsing = this.partial.length > 0 || this.isInBody);
  }

  ended(): void {
    const leaves = this.leavesAfterBody;
    if (this.isDetached || leaves) {
      this.peerEnded = true;
      this.gotEnd();
      if (!leaves || this.isGone) return;
      this.leavesAfterBody = false;
      this.endBody();
      return this.isGone ? undefined : this.gotBodyBeforeUpgrade(NOTHING);
    }
    this.peerEnded ||= !this.socket.sentEnd;
    const isHandled = !this.socket.sentEnd && this.gotEnd();
    if (!this.isGone && !isHandled && this.finishParsing()) this.gotError(Bad.Eof, NOTHING);
    if (this.isGone) return;
    if (this.backlog > 0 || this.wantsRoom || (this.app.allowsHalfOpen && this.owesReply)) this.sawFin = true;
    else this.socket.close();
  }

  timedOut(): void {
    this.flush();
    if ((this.reply & Reply.IsPending) === 0 && this.socket.buffered === 0) return this.socket.close();
    this.socket.closeRudely();
    this.socket.closeRudely();
  }

  private leave(): void {
    if (this.isParked) this.app.parked--;
    this.isParked = false;
    this.partial.clear();
    this.app.forget(this);
  }

  closed(error: int): void {
    if (this.leavesAfterBody) this.endBody();
    this.leave();
    this.isOver(this.socket.tls?.state === TlsState.Failed ? 0 : error, this.peerEnded);
  }

  /** The socket is about to get another peer. */
  giveUp(isRestTaken: boolean): void {
    this.isRestTaken = isRestTaken;
    this.reply = Reply.HasEnded;
    this.wantsBody = this.wantsRoom = false;
    this.leave();
  }

  // ── the flow ──

  pauseReads(why: Pause): void {
    if (why !== Pause.Socket && this.isDetached) return;
    this.pauses |= why;
    this.socket.pause();
  }

  resumeReads(why: u8): void {
    if ((this.pauses & why) === 0) return;
    this.pauses &= ~why & 255;
    if (this.pauses !== 0) return;
    this.socket.resume();
    this.park(false);
  }

  private endFlood(): void {
    if (this.backlog === 0) this.resumeReads(Pause.Flood);
  }

  park(yes: boolean): void {
    if (yes === this.isParked) return;
    this.isParked = yes;
    this.app.parked += yes ? 1 : -1;
    if (yes) this.app.left();
    else this.app.unparked();
  }

  tellWhenParsed(): boolean {
    this.tellsWhenParsed ||= this.isParsing;
    return this.isParsing;
  }

  stopParsing(): void {
    this.hasStoppedParsing = true;
  }

  detachParser(isRestTaken: boolean): void {
    this.hasStoppedParsing = this.readsRaw = this.isDetached = true;
    this.isTunnel ||= isRestTaken;
    this.resumeReads(Pause.Body | Pause.Flood);
  }

  /** It says so once. */
  isOverdue(forHead: number, forRequest: number): boolean {
    if (this.isDetached || this.hasTimedOut || this.messageStart <= 0) return false;
    const elapsed = performance.now() - this.messageStart;
    return (this.hasTimedOut = (forHead > 0 && !this.hasHead && elapsed > forHead) || (forRequest > 0 && elapsed > forRequest));
  }

  startQueued(): void {
    this.reply = this.queued.shift() ?? Reply.IsPending;
    this.isIdle = false;
    this.trailers = "";
  }

  // ── the end ──

  private get isToBeClosed(): boolean {
    return (
      (this.reply & Reply.Closes) !== 0 ||
      this.closesWhenDrained ||
      (this.sawFin && this.queued.length === 0) ||
      (this.closesWhenIdle && this.isIdle)
    );
  }

  private shutAndClose(): void {
    this.socket.shutDown();
    this.socket.closeAfterSending();
  }

  closeIfDone(): void {
    if (!this.isToBeClosed || (this.reply & Reply.IsPending) !== 0) return;
    this.flushBeforeEnd();
    if (this.socket.buffered === 0) this.shutAndClose();
  }

  private closeNow(): void {
    this.closesAfterMessage = false;
    this.hasStoppedParsing = true;
    this.socket.closeRudely();
  }

  /** Whether it is in the middle of a message */
  closeAfterMessage(dropsUnsent: boolean): boolean {
    if (!this.isParsing || this.isTunnel) return false;
    if (dropsUnsent && !this.socket.blocked) this.socket.out.clear();
    return (this.closesAfterMessage = true);
  }

  close(): void {
    if ((this.reply & (Reply.HasBegun | Reply.HasEnded)) === Reply.HasBegun) this.flush();
    if (!this.closeAfterMessage(false)) this.socket.closeRudely();
  }

  /** What `end` has taken for sent is still to be. */
  closeAfterEnd(): void {
    if (!this.shutsDownWhenDrained || this.socket.buffered > 0) return this.close();
    if (this.isHalfClosed) return this.socket.waitsToClose ? undefined : this.close();
    this.shutsDownWhenDrained = false;
    this.closesWhenDrained = true;
  }

  closeIfIdle(): boolean {
    const isInMessage = this.messageStart !== 0;
    const hasTurnedAway = !isInMessage && this.hasStoppedParsing && this.failure === Bad.Nothing;
    if (!this.isIdle || (!hasTurnedAway && ((isInMessage && this.wantsBody) || this.isInBody || this.partial.length > 0))) return false;
    this.closesWhenIdle ||= isInMessage && this.backlog > 0;
    if (isInMessage && this.backlog > 0) return false;
    this.flush();
    if (this.socket.tls === null) this.socket.closeAfterSending();
    else if (this.socket.out.length === 0) this.shutAndClose();
    else this.socket.closeRudely();
    return true;
  }

  private halfClose(): void {
    this.socket.shutDown();
    if (!this.isGone) this.endFlood();
  }

  /** Nothing more is sent. */
  end(): void {
    this.flushBeforeEnd();
    if (this.socket.canSend && this.socket.out.length > 0) {
      this.reply |= Reply.Closes;
      this.shutsDownWhenDrained = true;
    } else {
      this.isHalfClosed ||= !this.socket.sentEnd;
      this.halfClose();
    }
  }
}
