"use dough";
// RFC 9002, and RFC 9438 for the window
import { Incoming, Outgoing } from "./buffers.ts";
import type { Keys } from "./keys.ts";
import type { Stream } from "./stream.ts";
import { Ranges } from "./wire.ts";

export const enum Frame {
  Padding,
  Ping,
  Ack,
  AckEcn,
  Reset,
  Stop,
  Crypto,
  Token,
  Stream,
  MaxData = 16,
  MaxStreamData,
  MaxBidi,
  MaxUni,
  Blocked,
  StreamBlocked,
  BidiBlocked,
  UniBlocked,
  NewId,
  RetireId,
  Challenge,
  Response,
  Close,
  CloseApplication,
  Done,
  Datagram = 48,
  SizedDatagram,
}

/** What has to be done about a frame when its packet has arrived or is lost */
export class Note implements Value {
  constructor(
    readonly frame: Frame,
    readonly stream: Stream | null,
    readonly from: int,
    readonly to: int,
    readonly isLast: boolean,
  ) {}
}

export class Sent {
  readonly notes: Note[] = [];
  size: int = 0;
  asksForAck = false;
  isEarly = false;
  /** It tries whether packets can be that large. */
  isTrial = false;
  isSettled = false;
  constructor(
    readonly number: int,
    readonly time: number,
  ) {}
}

export class Space {
  reading: Keys | null = null;
  writing: Keys | null = null;
  readonly crypto = new Outgoing();
  readonly cryptoIn = new Incoming();
  readonly received = new Ranges();
  largest: int = -1;
  largestAt: number = 0;
  /** Packets that ask for it, since the last ACK */
  unanswered: int = 0;
  answerBy: number = Infinity;
  next: int = 0;
  largestAcked: int = -1;
  /** In order */
  sent: Sent[] = [];
  asking: int = 0;
  lastAskedAt: number = 0;
  lossAt: number = Infinity;
  probes: int = 0;
}

export abstract class Settler {
  abstract arrived(space: Space, packet: Sent): void;
  abstract lost(space: Space, packet: Sent): void;
}

const GRAIN = 1;
const FIRST_WINDOW = 32;

export class Recovery {
  latest: number = 0;
  smoothed: number = 333;
  variation: number = 166;
  least: number = 0;
  hasSample = false;
  timeouts: int = 0;
  inFlight: int = 0;
  packetSize: int = 1200;
  window: number = FIRST_WINDOW * 1200;
  lostPackets: int = 0;
  private threshold: number = Infinity;
  private recoveringSince: number = -1;
  private largestWindow: number = 0;
  private friendly: number = 0;
  private epoch: number = -1;
  private plateau: number = 0;

  constructor(private readonly settler: Settler) {}

  get room(): number {
    return this.window - this.inFlight;
  }

  /** Without the delay that the peer allows itself */
  get patience(): number {
    return this.smoothed + Math.max(4 * this.variation, GRAIN);
  }

  startOver(): void {
    this.window = FIRST_WINDOW * this.packetSize;
    this.threshold = Infinity;
    this.epoch = this.recoveringSince = -1;
  }

  sent(space: Space, packet: Sent): void {
    if (!packet.asksForAck) return;
    space.sent.push(packet);
    space.asking++;
    space.lastAskedAt = packet.time;
    this.inFlight += packet.size;
  }

  private settle(space: Space, packet: Sent): void {
    packet.isSettled = true;
    space.asking--;
    this.inFlight -= packet.size;
  }

  private measure(latest: number, delay: number): void {
    this.latest = latest;
    this.least = this.hasSample ? Math.min(this.least, latest) : latest;
    if (!this.hasSample) {
      this.hasSample = true;
      this.smoothed = latest;
      this.variation = latest / 2;
      return;
    }
    const adjusted = latest >= this.least + delay ? latest - delay : latest;
    this.variation = 0.75 * this.variation + 0.25 * Math.abs(this.smoothed - adjusted);
    this.smoothed = 0.875 * this.smoothed + 0.125 * adjusted;
  }

  private grow(packet: Sent, now: number): void {
    if (packet.time <= this.recoveringSince) return;
    if (this.window < this.threshold) return void (this.window += packet.size);
    const size = this.packetSize;
    if (this.epoch < 0) {
      this.epoch = now;
      this.friendly = this.window;
      this.plateau = Math.cbrt(Math.max(this.largestWindow - this.window, 0) / size / 0.4);
      this.largestWindow = Math.max(this.largestWindow, this.window);
    }
    const since = (now - this.epoch + this.smoothed) / 1000 - this.plateau;
    const target = Math.min(Math.max(0.4 * since * since * since * size + this.largestWindow, this.window), 1.5 * this.window);
    this.friendly += (0.53 * size * packet.size) / this.window;
    this.window = Math.max(this.window + ((target - this.window) * packet.size) / this.window, this.friendly);
  }

  private shrink(sentAt: number, now: number): void {
    if (sentAt <= this.recoveringSince) return;
    this.recoveringSince = now;
    this.largestWindow = this.window < this.largestWindow ? 0.85 * this.window : this.window;
    this.threshold = this.window = Math.max(0.7 * this.window, 2 * this.packetSize);
    this.epoch = -1;
  }

  /** `ranges` are in descending order: the last of a run, and then the first. What has come with them may take back a gap, so losses are looked for later. */
  acknowledged(space: Space, ranges: int[], delay: number, now: number): void {
    const isLimited = 2 * this.inFlight >= this.window;
    let hasNews = false;
    space.largestAcked = Math.max(space.largestAcked, ranges[0]);
    for (let i = space.sent.length - 1, r = 0; i >= 0 && r + 1 < ranges.length; ) {
      const packet = space.sent[i];
      if (packet.number < ranges[r + 1]) {
        r += 2;
        continue;
      }
      i--;
      if (packet.number > ranges[r] || packet.isSettled) continue;
      if (packet.number === ranges[0]) this.measure(now - packet.time, delay);
      hasNews = true;
      this.settle(space, packet);
      if (isLimited) this.grow(packet, now);
      this.settler.arrived(space, packet);
    }
    if (!hasNews) return;
    this.timeouts = 0;
    space.lossAt = 0;
  }

  findLosses(space: Space, now: number): void {
    const delay = Math.max(1.125 * Math.max(this.latest, this.smoothed), GRAIN);
    space.lossAt = Infinity;
    let settled = 0;
    for (let i = 0; i < space.sent.length && space.sent[i].number <= space.largestAcked; i++) {
      const packet = space.sent[i];
      if (!packet.isSettled && packet.time + delay > now && packet.number + 3 > space.largestAcked) {
        space.lossAt = Math.min(space.lossAt, packet.time + delay);
      } else if (!packet.isSettled) {
        if (!packet.isTrial) this.shrink(packet.time, now), this.lostPackets++;
        this.settle(space, packet);
        this.settler.lost(space, packet);
      }
      if (packet.isSettled && settled === i) settled++;
    }
    if (settled > 0) space.sent.splice(0, settled);
  }

  /** It says nothing about the network. */
  loseAll(space: Space): void {
    for (const packet of space.sent.splice(0)) {
      if (packet.isSettled) continue;
      this.settle(space, packet);
      this.settler.lost(space, packet);
    }
    space.lossAt = Infinity;
  }

  discard(space: Space): void {
    for (const packet of space.sent.splice(0)) if (!packet.isSettled) this.settle(space, packet);
    space.reading = space.writing = null;
    space.lossAt = space.answerBy = Infinity;
    space.unanswered = space.probes = this.timeouts = 0;
    space.crypto.drop();
    space.cryptoIn.drop();
  }
}
