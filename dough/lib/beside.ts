import { $allowed, $backTo, $unshow } from "./heap.ts";
import * as C from "./calls.ts";
import { me } from "./common.ts";
import { $bellOf, $ring } from "./isolate.ts";
import * as P from "./primitives.ts";

// Other threads work ahead while this one goes on. See nucleus/README.md, "Threads".

const ROOM = 1024;
const STOP = 0x80000000;
const enum Is {
  Open,
  Awaited,
  Done,
  GivenUp,
  Taken,
}
const enum At {
  /** The number of the item that is next, and how many they are through with, since they have been called. */
  Next = 0,
  Finished = 64,
  Waits = 128,
  /** For how many nanoseconds they have been at it. */
  Busy = 136,
}
const enum Waits {
  Not,
  Asleep,
  ForTheBell,
}

let count: u32 = 0;

function attempt<T, R>(made: R[], task: (item: T) => R, item: T): void {
  "use attempt";
  try {
    const result = task(item);
    P.$endRecord();
    P.$hold();
    made.push(result);
    P.$letBe();
  } catch {}
}

export class Crew<T extends Copy, R> {
  private readonly number: u32 = ++count;
  private readonly isolate = me();
  private waiting: T[] = [];
  private head = 0;
  /** Of those that wait, how many have been taken before their turn. */
  private holes = 0;
  /** What the others use, by the number of an item. */
  private readonly items: T[] = [];
  private readonly results: R[] = [];
  private readonly records: Uint8Array[] = [];
  private readonly states = new Uint8Array(ROOM * 4);
  private readonly counts = new Uint8Array(192);
  private readonly shownAs: Fixed<Int<0, 281474976710655>> = fixed<Int<0, 281474976710655>>(ROOM, 0);
  private isCalled = false;
  private hasCome = false;
  /** The numbers of the item at `head`, of the one that was there when they were called, and of the next one for them. */
  private oldest = 0;
  private first = 0;
  private given = 0;
  private collected = 0;
  /** How many items this thread takes on before it calls again, and how many the next time that nothing comes of it. */
  private alone = 0;
  private patience = 1;
  /** What it has taken to call them, in nanoseconds. */
  private spent: u64 = 0n;

  constructor(
    private readonly task: Own<(item: T) => R>,
    private readonly isEager: boolean,
  ) {
    "use alone";
    P.$vecReserve(this.items, ROOM);
    P.$vecClaim(this.items, ROOM);
    P.$vecReserve(this.results, ROOM);
    P.$vecClaim(this.results, ROOM);
    P.$vecReserve(this.records, ROOM);
    P.$vecClaim(this.records, ROOM);
  }

  get size(): int {
    "use alone";
    return this.waiting.length - this.head - this.holes;
  }

  private workAhead(): void {
    "use beside";
    const made: R[] = [];
    P.$vecReserve(made, 1);
    for (let busy: u64 = 0n; ; ) {
      const news = P.$news();
      if (news >= STOP) return void P.$atomicAdd(this.counts, At.Busy, 3, busy);
      const next = P.$atomicLoad(this.counts, At.Next, 2), at = (this.first + int(next)) % ROOM;
      if (next >= u64(news)) P.$awaitNews(news);
      if (next >= u64(news) || P.$compareExchange(this.counts, At.Next, 2, next, next + 1n) !== next) continue;
      const allowed = $allowed(), since = P.$ticks(false);
      P.$afresh();
      if (this.isEager) P.$useRecord<u8>(this.records, at);
      attempt<T, R>(made, this.task, P.$moveHere<T>(this.items, at));
      P.$dropRecord();
      const isDone = made.length > 0;
      if (isDone) P.$vecPut<R>(this.results, at, P.$vecPop(made));
      else $backTo(allowed);
      if (isDone) busy = wrapU64(busy + wrapU64(P.$ticks(false) - since));
      if (P.$exchange(this.states, at * 4, 2, u64(isDone ? Is.Done : Is.GivenUp)) === u64(Is.Awaited)) C.$wake(this.states.subarray(at * 4, at * 4 + 4), 129, 1);
      P.$atomicAdd(this.counts, At.Finished, 2, 1n);
      const waits = P.$atomicLoad(this.counts, At.Waits, 2) === 0n ? 0n : P.$exchange(this.counts, At.Waits, 2, 0n);
      if (waits === u64(Waits.Asleep)) C.$wake(this.counts.subarray(At.Finished, At.Finished + 4), 129, 1);
      if (waits === u64(Waits.ForTheBell)) $ring(this.isolate);
    }
  }

  private stateOf(n: int): int {
    return int(P.$atomicLoad(this.states, (n % ROOM) * 4, 2) & 7n);
  }

  private setState(n: int, state: Is): void {
    P.$exchange(this.states, (n % ROOM) * 4, 2, u64(state));
  }

  private countAt(at: At): int {
    return int(P.$atomicLoad(this.counts, at, 2) & 0xffffffffn);
  }

  private closeHoles(): void {
    for (let n = this.given - 1, to = n; n >= this.oldest; n--) {
      if (this.stateOf(n) === Is.Taken) {
        this.setState(n, Is.Open);
        continue;
      }
      this.waiting[this.head + to - this.oldest] = this.waiting[this.head + n - this.oldest];
      P.$vecPut<Uint8Array>(this.records, to-- % ROOM, P.$moveHere<Uint8Array>(this.records, n % ROOM));
    }
    this.head += this.holes;
    this.oldest += this.holes;
    this.holes = 0;
  }

  private sendAway(hasFailed: boolean): void {
    const since = P.$ticks(false);
    P.$recall();
    $afterTasks();
    if (!this.isCalled) return;
    for (let n = this.oldest; n < this.given; n++) {
      P.$moveHere<T>(this.items, n % ROOM);
      if (this.stateOf(n) === Is.Done) P.$moveHere<R>(this.results, n % ROOM);
    }
    if (this.holes > 0) this.closeHoles();
    const cost = wrapU64(this.spent + wrapU64(P.$ticks(false) - since)) + u64(this.given - this.first) * 2000n;
    const isInVain = (this.given > this.first || !this.hasCome) && P.$atomicLoad(this.counts, At.Busy, 3) < cost;
    this.patience = isInVain || (hasFailed && this.oldest - this.first <= this.patience * 4) ? Math.min(this.patience * 2, 1 << 20) : 1;
    this.alone = isInVain || hasFailed ? this.patience : 0;
    this.isCalled = false;
  }

  private passOn(): void {
    while (this.given - this.oldest < Math.min(this.waiting.length - this.head, ROOM) && P.$news() < STOP) {
      const item = this.waiting[this.head + this.given - this.oldest], at = this.given % ROOM;
      const number = P.$show<(item: T) => R, T>(item, false);
      if (number < 0) return;
      this.shownAs[at] = number;
      P.$vecPut<T>(this.items, at, item);
      this.setState(this.given++, Is.Open);
      P.$tell();
    }
  }

  private call(): void {
    const since = P.$ticks(false);
    $beforeTasks();
    $beforeFork();
    this.counts.fill(0);
    this.given = this.first = this.oldest;
    this.collected = 0;
    this.isCalled = true;
    P.$sleepsMuch(this.isEager);
    this.workAhead();
    this.spent = wrapU64(P.$ticks(false) - since);
    this.hasCome = P.$isOut() && P.$show<(item: T) => R, (item: T) => R>(this.task, true) >= 0;
    if (this.hasCome) this.passOn();
  }

  private isAtWork(): boolean {
    return P.$current() === this.number && this.isCalled && P.$isOut();
  }

  /** They have been told to stop, and all that they have begun has been taken. */
  private isOver(): boolean {
    return P.$news() >= STOP && this.first + this.countAt(At.Next) <= this.oldest;
  }

  give(item: T): void {
    "use alone";
    this.waiting.push(item);
    if (this.isAtWork()) this.passOn();
  }

  private claims(n: int): boolean {
    return P.$compareExchange(this.counts, At.Next, 2, u64(n - this.first), u64(n - this.first + 1)) === u64(n - this.first);
  }

  private awaitOne(n: int): void {
    "use noinline";
    const at = (n % ROOM) * 4;
    for (let i = 0; i < 4000 && this.stateOf(n) === Is.Open; i++) P.$pause();
    P.$compareExchange(this.states, at, 2, u64(Is.Open), u64(Is.Awaited));
    while (this.stateOf(n) === Is.Awaited) C.$waitWhile(this.states.subarray(at, at + 4), 128, Is.Awaited);
  }

  private awaitAny(): void {
    "use noinline";
    for (let i = 0; i < 4000 && this.countAt(At.Finished) <= this.collected; i++) P.$pause();
    for (let known = this.countAt(At.Finished); known <= this.collected; known = this.countAt(At.Finished)) {
      P.$exchange(this.counts, At.Waits, 2, u64(Waits.Asleep));
      C.$waitWhile(this.counts.subarray(At.Finished, At.Finished + 4), 128, known);
    }
  }

  private takeOut(n: int): T {
    const item = this.waiting[this.head + n - this.oldest];
    this.setState(n, Is.Taken);
    for (this.holes++; this.holes > 0 && this.stateOf(this.oldest) === Is.Taken; this.holes--) {
      this.setState(this.oldest++, Is.Open);
      this.head++;
    }
    if (this.head === this.waiting.length) {
      P.$vecTruncate(this.waiting, (this.head = 0));
    } else if (this.head > 64 && this.head * 2 > this.waiting.length) {
      this.waiting.splice(0, this.head);
      this.head = 0;
    }
    return item;
  }

  private runHere(n: int): R {
    const record = P.$moveHere<Uint8Array>(this.records, n % ROOM), item = this.takeOut(n);
    if (this.isAtWork()) this.passOn();
    const only = [record], outer = P.$current(), isRecorded = only[0].length > 0;
    if (isRecorded) P.$useRecord<u8>(only, 0);
    try {
      return this.task(item);
    } finally {
      if (isRecorded) P.$endRecord();
      only.pop();
      P.$setCurrent(outer);
    }
  }

  /** They are through with it. */
  private collect(n: int): R {
    $unshow(this.shownAs[n % ROOM]);
    this.collected++;
    if (this.stateOf(n) === Is.GivenUp) return this.runHere(n);
    const result = P.$moveHere<R>(this.results, n % ROOM);
    P.$moveHere<Uint8Array>(this.records, n % ROOM);
    this.takeOut(n);
    this.passOn();
    return result;
  }

  private runInstead(n: int): R {
    $unshow(this.shownAs[n % ROOM]);
    P.$moveHere<T>(this.items, n % ROOM);
    return this.runHere(n);
  }

  take(): R {
    "use alone";
    check(this.head < this.waiting.length);
    if (P.$current() !== this.number) return this.runHere(this.oldest);
    if (this.isCalled && !P.$isOut()) this.sendAway(this.given > this.oldest);
    else if (this.isCalled && this.isOver()) this.sendAway(false);
    if (!this.isCalled && this.alone-- <= 0) this.call();
    if (this.isAtWork() && this.oldest === this.given) this.sendAway(false);
    if (!this.isAtWork()) return this.runHere(this.oldest);
    if (this.claims(this.oldest)) return this.runInstead(this.oldest);
    this.awaitOne(this.oldest);
    return this.collect(this.oldest);
  }

  /** Whether `takeAny()` would not have to wait for another thread. */
  get isReady(): boolean {
    "use alone";
    return this.size > 0 && (!this.isAtWork() || this.countAt(At.Finished) > this.collected || this.isOver());
  }

  /** The bell rings when it is ready. */
  expect(): void {
    "use alone";
    P.$exchange(this.counts, At.Waits, 2, u64(Waits.ForTheBell));
    P.$ringAtTheEnd($bellOf(this.isolate));
    if (this.isReady) $ring(this.isolate);
  }

  takeAny(): R {
    "use alone";
    check(this.head < this.waiting.length);
    if (!this.isAtWork() || this.isOver()) return this.take();
    const next = this.first + this.countAt(At.Next);
    if (this.countAt(At.Finished) <= this.collected && next < this.given && this.claims(next)) return this.runInstead(next);
    this.awaitAny();
    let n = this.oldest;
    while (this.stateOf(n) !== Is.Done && this.stateOf(n) !== Is.GivenUp) n++;
    return this.collect(n);
  }

  during<V>(run: () => V): V {
    "use alone";
    "use meanwhile";
    const outer = P.$current();
    this.sendAway(false);
    P.$setCurrent(P.$crewSize() > 1 ? this.number : 0);
    try {
      if (P.$current() !== 0 && this.alone-- <= 0) this.call();
      return run();
    } finally {
      this.sendAway(false);
      P.$setCurrent(outer);
    }
  }
}

export function beside<T extends Copy, R>(task: Own<(item: T) => R>): Crew<T, R> {
  return new Crew<T, R>(task, false);
}

export function eager<T extends Copy, R>(task: Own<(item: T) => R>): Crew<T, R> {
  return new Crew<T, R>(task, true);
}

export function standstill<V>(run: () => V): V {
  "use alone";
  "use meanwhile";
  const outer = P.$current();
  P.$recall();
  P.$setCurrent(0);
  try {
    return run();
  } finally {
    P.$setCurrent(outer);
  }
}

const enum How {
  Load = -2,
  Add = -3,
  Exchange = -4,
  CompareExchange = -5,
}

export class Atomic {
  private readonly word: Inline<BigUint64Array, 1> = new BigUint64Array(1);
  /** What a task has made for itself is nobody's concern. */
  private readonly madeIn: u64 = P.$recordsUsed();

  constructor(first: u64) {
    this.word[0] = first;
  }

  load(): u64 {
    "use shared";
    return P.$atomically(How.Load, this.word, 0n, 0n, this.madeIn);
  }

  add(more: u64): u64 {
    "use shared";
    return P.$atomically(How.Add, this.word, more, 0n, this.madeIn);
  }

  exchange(value: u64): u64 {
    "use shared";
    return P.$atomically(How.Exchange, this.word, value, 0n, this.madeIn);
  }

  compareExchange(old: u64, value: u64): u64 {
    "use shared";
    return P.$atomically(How.CompareExchange, this.word, old, value, this.madeIn);
  }
}
