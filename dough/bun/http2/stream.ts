"use dough";
import { Task } from "../net/poller.ts";
import { Queue } from "../net/queue.ts";

export const enum State {
  Idle = 1,
  Open,
  ReservedLocal,
  ReservedRemote,
  HalfClosedLocal,
  HalfClosedRemote,
  Closed,
}

export const enum ResetBy {
  Nobody,
  Us,
  Peer,
}

export const enum Padding {
  None,
  Aligned,
  Most,
}

export const USUAL_WINDOW = 65535;
export const LARGEST_WINDOW = 2147483647;

/** How much the other side may send */
export class Intake implements Value {
  used: number = 0;

  constructor(public size: number) {}

  get isHalfUsed(): boolean {
    return this.used > 0 && this.used >= Math.trunc(this.size / 2);
  }

  /** What to give back, if that is worth it */
  take(): number {
    if (!this.isHalfUsed) return 0;
    const more = Math.min(this.used, LARGEST_WINDOW);
    this.used -= more;
    return more;
  }
}

export class Stream {
  state: State = State.Idle;
  isLocal = false;
  resetBy: ResetBy = ResetBy.Nobody;
  /** Whoever has been told of it is done with it. */
  isReleased = false;
  wasToldClosed = false;
  /** The number of the read, or 0 */
  closedInRead: u32 = 0;
  requestBytes: int = 0;
  readonly intake = new Intake(USUAL_WINDOW);
  /** How much may be sent */
  room: number = 0;
  padding: Padding = Padding.None;
  hasFinalHeaders = false;
  hasHost = false;
  /** -1 if it is not said */
  expected: number = -1;
  received: number = 0;
  cameAfterGoAway = false;
  isPaused = false;
  wasFed = false;
  waitsForTrailers = false;
  /** Of the request that has been sent or promised */
  method = "";
  sentFinalHeaders = false;
  endsWithHeaders = false;
  /** There is a frame to be sent, be it empty. */
  isWaiting = false;
  isListed = false;
  readonly waiting = new Queue();
  whenSent: Task | null = null;
  endsWhenSent = false;

  constructor(readonly id: u32) {}

  get isClosed(): boolean {
    return this.state === State.Closed;
  }

  /** What counts for what comes in */
  get inbound(): State {
    return this.isClosed && this.resetBy === ResetBy.Nobody ? State.HalfClosedRemote : this.state;
  }

  get takesData(): boolean {
    return (this.state === State.Open || this.state === State.HalfClosedRemote) && !this.isReleased && !this.endsWithHeaders;
  }

  paddingFor(length: int, most: int): u8 {
    if (this.padding === Padding.None || (this.padding === Padding.Aligned && (length + 9) % 8 === 0)) return 0;
    const padded = this.padding === Padding.Most ? most : Math.min(length + 8 - ((length + 9) % 8), most);
    return Math.min(Math.max(padded - length, 0), 255);
  }
}

export class Settings {
  tableSize: u32 = 4096;
  allowsPush: u32 = 1;
  mostStreams: u32 = 4294967295;
  window: u32 = USUAL_WINDOW;
  longestFrame: u32 = 16384;
  longestSection: u32 = 65535;
  allowsProtocol: u32 = 0;
  /** A bit for each number of a setting that is to be said */
  said: u32 = 0;

  copy(): Settings {
    const c = new Settings();
    for (const id of [1, 2, 3, 4, 5, 6, 8]) c.set(id, this.get(id));
    c.said = this.said;
    return c;
  }

  /** `other`, but for what is to be said */
  over(other: Settings): Settings {
    const both = other.copy();
    for (const id of [1, 2, 3, 4, 5, 6, 8]) if (((this.said >> id) & 1) !== 0) both.set(id, this.get(id));
    both.said = this.said;
    return both;
  }

  get(id: int): u32 {
    return [
      0,
      this.tableSize,
      this.allowsPush,
      this.mostStreams,
      this.window,
      this.longestFrame,
      this.longestSection,
      0,
      this.allowsProtocol,
    ][id];
  }

  set(id: int, value: u32): void {
    if (id === 1) this.tableSize = value;
    else if (id === 2) this.allowsPush = value;
    else if (id === 3) this.mostStreams = value;
    else if (id === 4) this.window = value;
    else if (id === 5) this.longestFrame = value;
    else if (id === 6) this.longestSection = value;
    else if (id === 8) this.allowsProtocol = value;
  }
}

/** So many at once, and so many more each second */
export class Allowance {
  private left: number;
  private since: number = performance.now();

  constructor(
    private readonly burst: number,
    private readonly rate: number,
  ) {
    this.left = burst;
  }

  spend(): boolean {
    const seconds = Math.floor((performance.now() - this.since) / 1000);
    this.left = Math.min(this.left + seconds * this.rate, this.burst);
    this.since += seconds * 1000;
    if (this.left === 0) return false;
    this.left--;
    return true;
  }
}
