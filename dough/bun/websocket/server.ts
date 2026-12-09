"use dough";
import { beforeWaiting, Task } from "../net/poller.ts";
import { Socket } from "../net/socket.ts";
import { Plugged } from "./endpoint.ts";
import { Failure, Opcode } from "./frames.ts";
import { Agreement } from "./handshake.ts";

export const enum Sent {
  Yes,
  /** It waits. */
  Later,
  No,
}

export class Behavior {
  mostBytes: u32 = 16777216;
  idleTimeout: u16 = 120;
  mostBuffered: u32 = 16777216;
  closesWhenFull = false;
  sendsPings = true;
  negotiates = false;
  compresses = false;
  /** 0: each message stands for itself. */
  serverBits: u8 = 0;
  clientBits: u8 = 0;

  /** How long the other side has for a pong, or to close */
  get answerTimeout(): u16 {
    return this.idleTimeout < 16 ? 4 : this.idleTimeout < 32 ? 8 : 16;
  }

  get quietTimeout(): u16 {
    return this.idleTimeout !== 0 && this.sendsPings ? Math.max(this.idleTimeout - this.answerTimeout, 0) : this.idleTimeout;
  }
}

const REASONS = (
  "|Received an incorrectly masked frame|Received unexpected RSV1 bit|Received unexpected RSV2 or RSV3 bit|Received invalid opcode|" +
  "Received continuation frame outside a fragmented message|Received new message inside a fragmented message|Received fragmented control frame|" +
  "Received too big control frame|Received invalid close payload|Received invalid close code|Received invalid UTF-8|Received invalid compressed data|" +
  "Received too big message|Received too big message|Received message that does not fit in memory"
).split("|");
const PING = new Uint8Array([0x89, 0]);

export function closeCodeOf(failure: Failure): u16 {
  return failure < Failure.Text ? 1002 : failure < Failure.MessageTooBig ? 1007 : failure <= Failure.Length ? 1009 : 1011;
}

/** Those that have been published to in this turn of the loop */
const unflushed = new Set<Socket>();

function flushAll(): void {
  "use gate";
  for (const socket of unflushed) socket.flush();
  unflushed.clear();
}

class Flush extends Task {
  run(): void {
    if (unflushed.size > 0) flushAll();
  }
}
beforeWaiting(new Flush());

export class Topics {
  private readonly subscribers = new Map<string, Gc<Set<Accepted>>>();

  count(topic: string): int {
    return this.subscribers.get(topic)?.size ?? 0;
  }

  add(topic: string, who: Accepted): void {
    const known = this.subscribers.get(topic);
    if (known === undefined) this.subscribers.set(topic, new Set([who]));
    else known.add(who);
  }

  remove(topic: string, who: Accepted): void {
    const known = this.subscribers.get(topic);
    if (known !== undefined && known.delete(who) && known.size === 0) this.subscribers.delete(topic);
  }

  /** The worst of what has become of it. */
  publish(topic: string, sender: Accepted | null, payload: Uint8Array, opcode: Opcode, compresses: boolean): Sent {
    "use no js";
    const all = this.subscribers.get(topic);
    let worst = -1;
    if (all !== undefined) for (const to of all) if (to !== sender) worst = Math.max(worst, to.post(payload, opcode, compresses));
    return worst === Sent.Yes ? Sent.Yes : worst === Sent.Later ? Sent.Later : Sent.No;
  }
}

/** The end of the server */
export abstract class Accepted extends Plugged {
  readonly subscriptions = new Set<string>();
  private hasPinged = false;
  private hasTimedOut = false;

  outwaitsPause(): boolean {
    return true;
  }

  constructor(
    socket: Socket,
    agreement: Agreement | null,
    private readonly topics: Topics,
  ) {
    super(socket, true, agreement);
  }

  /** It can change. */
  protected abstract behavior(): Behavior;
  protected abstract gotRoom(): void;
  /** Once */
  protected abstract concluded(code: int, reason: string): void;

  restartTimeout(): void {
    this.socket.setTimeout(this.behavior().quietTimeout);
    this.hasPinged = false;
  }

  received(bytes: Uint8Array): void {
    if (!this.isReading) return;
    this.mostBytes = this.behavior().mostBytes;
    if (!this.socket.paused) this.restartTimeout();
    super.received(bytes);
  }

  private drops(): boolean {
    const most = this.behavior().mostBuffered;
    if (most === 0 || !this.socket.blocked || this.socket.buffered <= most) return false;
    if (this.behavior().closesWhenFull) this.socket.stopReceiving();
    return true;
  }

  send(payload: Uint8Array, opcode: Opcode, compresses: boolean): Sent {
    "use no js";
    if (this.drops()) return Sent.No;
    this.write(payload, opcode, compresses && this.behavior().compresses);
    if (this.socket.blocked) return Sent.Later;
    if (!this.socket.paused) this.restartTimeout();
    return Sent.Yes;
  }

  /** What is short is sent together with whatever else is published in this turn. */
  post(payload: Uint8Array, opcode: Opcode, compresses: boolean): Sent {
    using cork = this.socket.cork();
    const sent = this.send(payload, opcode, compresses);
    cork.postpone();
    unflushed.add(this.socket);
    return sent;
  }

  subscribe(topic: string): true {
    this.subscriptions.add(topic);
    this.topics.add(topic, this);
    return true;
  }

  unsubscribe(topic: string): boolean {
    this.topics.remove(topic, this);
    return this.subscriptions.delete(topic);
  }

  private leaveTopics(): void {
    for (const topic of this.subscriptions) this.topics.remove(topic, this);
    this.subscriptions.clear();
  }

  pause(): void {
    if (!this.isReading) return;
    this.socket.pause();
    this.socket.setTimeout(0);
  }

  resume(): void {
    if (!this.socket.paused) return;
    this.socket.resume();
    this.restartTimeout();
  }

  /** Whether it was open. */
  private shutDown(code: int, reason: string): boolean {
    if (!this.isReading) return false;
    this.stopReading();
    this.leaveTopics();
    this.sendClose(code & 0xffff, new TextEncoder().encode(reason));
    this.socket.shutDown();
    this.socket.resume();
    this.socket.setTimeout(this.behavior().answerTimeout);
    return true;
  }

  end(code: int, reason: string): void {
    if (this.shutDown(code, reason)) this.concluded(code, reason);
  }

  terminate(): void {
    if (!this.isReading) return;
    this.socket.flush();
    this.socket.close();
  }

  protected gotClose(code: u16, reason: string, payload: Uint8Array): void {
    this.end(code, reason);
  }

  protected failed(failure: Failure): void {
    if (this.shutDown(closeCodeOf(failure), REASONS[failure])) this.concluded(1006, REASONS[failure]);
  }

  drained(): void {
    if (!this.socket.paused) this.restartTimeout();
    this.gotRoom();
  }

  ended(): void {
    this.socket.close();
  }

  timedOut(): void {
    if (this.behavior().sendsPings && this.isReading && !this.hasPinged) {
      this.hasPinged = true;
      this.socket.setTimeout(this.behavior().answerTimeout);
      using cork = this.socket.cork();
      return cork.add(PING);
    }
    this.hasTimedOut = true;
    this.socket.close();
  }

  closed(error: int): void {
    if (!this.isReading) return;
    this.stopReading();
    this.leaveTopics();
    this.concluded(1006, this.hasTimedOut ? "WebSocket timed out from inactivity" : "");
  }
}
