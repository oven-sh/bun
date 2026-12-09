"use dough";
import { Descriptor, EMPTY, Filling, hasRoomFor } from "dough";
import { Queue } from "../../../bun/net/queue.ts";
import { Room } from "../../../bun/net/socket.ts";
import * as E from "../../index.ts";
import { JSObject, JSPromise, Loose, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { endLocked, streamOf } from "../streams/bodies.ts";
import { ReadableObject, Supply } from "../streams/readable.ts";
import { whenCollected } from "../system.ts";
import { abortError, copyOf, newUint8Array, quietly, rejected } from "./shared.ts";

const HIGH_WATER = 262144;

/** Where a body comes from. */
export abstract class Producer {
  abstract pauseBody(): void;
  abstract resumeBody(): void;
  /** Nobody is going to read it. */
  abstract cancelBody(): void;
  /** Somebody is: for as long as there is `reader`, if that is not null. */
  wantedBody(reader: JSObject | null): void {}
  /** There is nobody to be told that it is not wanted. */
  needsNoMore(): boolean {
    return false;
  }
  /** Who reads it has all that there was. */
  drained(): void {}
  /** See `isRead` */
  changedHands(): void {}
}

/** Who takes a body as it comes. */
export abstract class Consumer {
  /** Whether it has room for more. If not, it calls `proceed` when it has. */
  abstract take(bytes: Uint8Array): boolean;
  abstract gotAll(): void;
  abstract gotError(reason: JS): void;
}

/** Who waits for all of a body. */
export abstract class Collector {
  abstract collected(bytes: Own<Uint8Array>): void;
  abstract notCollected(reason: JS): void;
}

/** A body that is on its way. */
export class Incoming extends Room implements Alone {
  private readonly queue = new Queue();
  /** In place of the queue, for a collector */
  private whole: Filling | null = null;
  private failure: JS | Empty = EMPTY;
  /** `failure` only holds the place of what is made when somebody asks. */
  private isCutOff = false;
  facts: u8 = 0;
  /** What a blob that is made of it has, if nothing else is said */
  type = "";
  /** The same as a script has written it */
  givenType = "";
  /** Nothing has shown yet that there is going to be a body. */
  mayFailAtOnce = false;
  /** With so much it has enough. */
  mark: int = HIGH_WATER;
  markIfWanted: int = 0;
  /** The stream that it fills has a reader. */
  private isLocked = false;
  /** What a response that has not announced its length has brought so far */
  brought: int = 0;
  private most: int = 262144;
  private hasGiven = false;
  private tied: Tether | null = null;
  private hasEnded = false;
  private isPaused = false;
  private isCancelled = false;
  private isWanted = false;
  private collector: Collector | null = null;
  private consumer: Consumer | null = null;
  private isConsumerFull = false;
  private pull: JSPromise | null = null;
  /** The stream that a consumer has locked. */
  private locked: ReadableObject | null = null;

  /** `announced`: how long it is said to be, or 0. `expected`: how much of that is believed at first. */
  constructor(
    private producer: Producer | null,
    readonly expected: int,
    private readonly announced: int = expected,
  ) {
    super();
  }

  /** For who has to act only while there is more to come, and must not keep what it has failed with */
  get tether(): Tether {
    return (this.tied ??= new Tether(this.hasEnded ? null : this));
  }

  get room(): usize {
    return this.whole?.room ?? 0;
  }

  fillFrom(fd: Descriptor): int {
    return this.whole?.read(fd) ?? 0;
  }

  offered(): Room | null {
    return this.room >= 32768 && !this.isCancelled ? this : null;
  }

  get isOver(): boolean {
    return this.hasEnded;
  }

  get isComplete(): boolean {
    return this.hasEnded && this.failure === EMPTY;
  }

  get reason(): JS | Empty {
    if (this.isCutOff) this.failure = abortError("The connection was closed.");
    this.isCutOff = false;
    return this.failure;
  }

  get isTaken(): boolean {
    return this.collector !== null || this.consumer !== null;
  }

  get isRead(): boolean {
    return this.isTaken || this.isLocked;
  }

  setLocked(yes: boolean): void {
    this.isLocked = yes;
    this.producer?.changedHands();
  }

  get hasRoom(): boolean {
    return this.collector !== null || (this.consumer !== null ? !this.isConsumerFull : this.queue.length < this.mark);
  }

  get wasCancelled(): boolean {
    return this.isCancelled;
  }

  get endsByItself(): boolean {
    return this.producer?.needsNoMore() === true;
  }

  get isAwaited(): boolean {
    return this.isTaken || this.pull !== null;
  }

  get isCollected(): boolean {
    return this.collector !== null;
  }

  get buffered(): usize {
    return this.queue.length;
  }

  takeAll(): Uint8Array {
    const whole = this.whole;
    this.whole = null;
    return whole === null ? this.queue.take() : whole.take();
  }

  private regulate(): void {
    const pauses = !this.hasRoom && !this.hasEnded;
    if (pauses === this.isPaused) return;
    this.isPaused = pauses;
    if (pauses) this.producer?.pauseBody();
    else this.producer?.resumeBody();
  }

  // ── for the producer ──

  add(bytes: Uint8Array): void {
    if (this.hasEnded || this.isCancelled || bytes.length === 0) return;
    const pull = this.pull;
    if (this.consumer !== null && !this.isConsumerFull) {
      this.isConsumerFull = !this.consumer.take(bytes);
      if (!this.isConsumerFull && (this.hasEnded || this.queue.length > 0)) return this.proceed();
    } else if (pull !== null) {
      const first = bytes.slice(0, this.portionOf(bytes.length));
      this.pull = null;
      this.queue.add(bytes.subarray(first.length));
      pull.fulfill(newUint8Array(first));
    } else {
      this.keep(bytes);
    }
    if (this.queue.hasGap) return this.fail(realm.newError(realm.rangeErrorProto, "Out of memory"));
    this.regulate();
  }

  /** The same, for what nobody else needs */
  adopt(bytes: Own<Uint8Array>): void {
    const isFirst = this.queue.length === 0 && (this.whole?.length ?? 0) === 0 && this.consumer === null && this.pull === null;
    if (!isFirst || this.hasEnded || this.isCancelled || bytes.length === 0) return this.add(bytes);
    this.whole = null;
    this.queue.adopt(bytes);
    this.regulate();
  }

  private keep(bytes: Uint8Array): void {
    if (this.whole !== null && this.whole.room < bytes.length) this.grow(this.whole.length + bytes.length);
    if (this.whole !== null && this.whole.room >= bytes.length) return this.whole.add(bytes);
    if (this.whole !== null) this.queue.add(this.takeAll());
    else if (this.queue.length === 0 && this.expected === bytes.length) this.queue.expect(bytes.length);
    this.queue.add(bytes);
  }

  private grow(needed: int): void {
    const size = Math.min(this.announced, needed * 16);
    if (size < needed || !hasRoomFor(size)) return;
    const larger = new Filling(size);
    larger.add(this.whole!.filled());
    this.whole = larger;
  }

  end(): void {
    if (this.hasEnded) return;
    this.hasEnded = true;
    this.regulate();
    this.producer = null;
    if (this.tied !== null) this.tied.to = null;
    if (!this.isAwaited) this.queue.fit();
    this.conclude();
  }

  cutOff(): void {
    const wasComplete = this.isComplete || (this.hasEnded && this.isWanted);
    if (this.isTaken || this.pull !== null || this.locked !== null) return this.fail(abortError("The connection was closed."));
    this.fail(undefined);
    this.isCutOff ||= !wasComplete;
  }

  fail(reason: JS): void {
    const replaces = this.hasEnded && this.failure !== EMPTY && !this.isWanted;
    if (replaces) this.failure = reason;
    this.isCutOff &&= !replaces;
    if (this.hasEnded) return;
    this.failure = reason;
    if (this.isWanted || this.queue.hasGap) this.queue.clear();
    this.whole = null;
    this.end();
  }

  private conclude(): void {
    const { collector, consumer, pull } = this;
    const failure = this.isTaken || pull !== null ? this.reason : this.failure;
    if (consumer !== null && failure === EMPTY && this.isConsumerFull) return;
    this.collector = this.consumer = this.pull = null;
    if (failure === EMPTY) {
      collector?.collected(this.takeAll());
      pull?.fulfill(null);
    } else {
      collector?.notCollected(failure);
      pull?.reject(failure);
    }
    this.unlock();
    if (failure === EMPTY) consumer?.gotAll();
    else consumer?.gotError(failure);
  }

  private unlock(): void {
    const locked = this.locked;
    this.locked = null;
    if (locked !== null) quietly(() => endLocked(locked, this.reason));
  }

  // ── for whoever reads it ──

  want(reader: JSObject | null = null): void {
    this.isWanted = true;
    this.producer?.wantedBody(reader);
    if (this.markIfWanted <= this.mark) return;
    this.mark = this.markIfWanted;
    this.regulate();
  }

  cancelUnlessTaken(): void {
    if (!this.isTaken) this.cancel();
  }

  /** The message is gone. */
  abandon(): void {
    if (!this.isWanted) this.cancel();
  }

  collect(collector: Collector): void {
    this.want();
    this.collector = collector;
    if (this.hasEnded) return this.conclude();
    this.producer?.changedHands();
    const size = Math.min(this.announced, Math.max(this.expected, this.queue.length * 16));
    if (size > this.queue.length && size <= 1 << 28 && !this.queue.hasGap && hasRoomFor(size)) {
      const whole = new Filling(size);
      whole.add(this.queue.waiting());
      this.queue.clear();
      this.whole = whole;
    }
    this.regulate();
    this.producer?.drained();
  }

  /** Who has waited for all of it hears no more, and what still comes is dropped. */
  discard(): void {
    this.isCancelled = true;
    this.collector = this.whole = null;
    this.queue.clear();
  }

  /** For tests */
  cancelOnDrain(): void {
    this.producer = new Impatient(this);
  }

  /** `stream` is what scripts know it by, if anything. */
  pipe(consumer: Consumer, stream: ReadableObject | null): void {
    this.want();
    this.consumer = consumer;
    this.locked = stream;
    this.producer?.changedHands();
    this.proceed();
  }

  proceed(): void {
    const consumer = this.consumer;
    if (consumer === null) return;
    let hasRoom = true;
    while (hasRoom && this.queue.length > 0 && this.consumer === consumer) hasRoom = consumer.take(this.queue.take());
    this.isConsumerFull = !hasRoom;
    if (this.hasEnded) return this.conclude();
    this.regulate();
    if (hasRoom) this.producer?.drained();
  }

  /** How much of so many bytes a reader gets at once */
  private portionOf(length: int): int {
    const { most } = this;
    if (length < most) this.most = Math.max(1 << (32 - Math.clz32(length - 1)), 65536);
    else if (!this.hasGiven) this.most = most * 2;
    this.hasGiven = true;
    return Math.min(length, most);
  }

  /** A chunk, null at the end, or a promise for one of them. */
  next(): JS {
    if (this.queue.length > 0) {
      const chunk = copyOf(this.queue.waiting().subarray(0, this.portionOf(this.queue.length)));
      this.queue.drop(chunk.length);
      this.regulate();
      if (this.queue.length === 0) this.producer?.drained();
      return newUint8Array(chunk);
    }
    const failure = this.reason;
    if (failure !== EMPTY) return rejected(failure);
    if (this.hasEnded || this.isCancelled) return null;
    const pull = (this.pull ??= E.newPromise());
    this.producer?.drained();
    return pull;
  }

  cancel(): void {
    const producer = this.producer;
    this.isCancelled = true;
    this.producer = this.consumer = null;
    this.queue.clear();
    this.whole = null;
    this.pull?.fulfill(null);
    this.pull = null;
    this.unlock();
    producer?.cancelBody();
  }
}

class Impatient extends Producer {
  constructor(private readonly body: Incoming) {
    super();
  }

  pauseBody(): void {}
  resumeBody(): void {}
  cancelBody(): void {}

  drained(): void {
    this.body.cancel();
  }
}

class Tether {
  constructor(public to: Incoming | null) {}
}

/** What a stream is known to be made of */
export class Feed extends Loose {
  stream: ReadableObject | null = null;

  constructor(readonly incoming: Incoming) {
    super(realm.objectShape);
    incoming.want(this);
    const { tether } = incoming;
    whenCollected(this, () => tether.to?.cancelUnlessTaken());
  }
}

export class Feeding extends Supply {
  constructor(private readonly feed: Feed) {
    super(feed);
  }

  next(): JS {
    return this.feed.incoming.next();
  }

  cancel(): void {
    this.feed.incoming.cancel();
  }

  setLocked(yes: boolean): void {
    this.feed.incoming.setLocked(yes);
  }

  isOver(): boolean {
    return this.feed.incoming.isComplete && this.feed.incoming.buffered === 0;
  }
}

export function streamFrom(incoming: Incoming): ReadableObject {
  const feed = new Feed(incoming);
  return (feed.stream = streamOf(new Feeding(feed)));
}
