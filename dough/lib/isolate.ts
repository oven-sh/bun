import * as C from "./calls.ts";
import { At, get, get64, isNearlyFull, lock, me, raise, returnRow, set, set64, takeRow, unlock, waitWhile, wake } from "./common.ts";
import * as P from "./primitives.ts";

const enum Isolate {
  Self = 0,
  Parent = 8,
  Children = 16,
  /** One more than the number of the descriptor. */
  Bell = 20,
  /** How many other isolates are ringing it */
  Ringers = 24,
  Tally = 28,
  Size = 32,
}

function isolateAt(who: u64): int {
  return At.Isolates + int(who & 0xffffn) * Isolate.Size;
}

/** It becomes readable when there is news for a port or a `Waiting` of this isolate. */
export function bell(): Descriptor | Errno {
  "use alone";
  const at = isolateAt(P.$self()) + Isolate.Bell;
  if (get(at) === 0) {
    const made = C.newEvent(0, 0o4000);
    if (typeof made === "number") return made;
    set(At.One, 1);
    set(at, $leaveOpen(made) + 1);
  }
  return C.duplicate(get(at) - 1, 1030, 3);
}

export function $bellOf(isolate: u32): i32 {
  return (get(isolateAt(u64(isolate)) + Isolate.Bell) - 1) | 0;
}

export function $ring(isolate: u32): void {
  "use shared";
  const number = $bellOf(isolate);
  if (number >= 0) C.$write(number, P.$common().subarray(At.One, At.One + 8));
}

/** It may be about to end. */
export function $ringOther(isolate: u32): void {
  const ringers = isolateAt(u64(isolate)) + Isolate.Ringers;
  P.$hold();
  P.$atomicAdd(P.$common(), ringers, 2, 1n);
  $ring(isolate);
  P.$atomicAdd(P.$common(), ringers, 2, 0xffffffffn);
  P.$letBe();
}

function closeBell(mine: int): void {
  const number = (get(mine + Isolate.Bell) - 1) | 0;
  set(mine + Isolate.Bell, 0);
  while (get(mine + Isolate.Ringers) !== 0) P.$pause();
  if (number >= 0) $closeLeftOpen(number);
}

// ── ports ──

/** A channel has two of them. */
const enum End {
  /** Of the channel, in the first one. */
  Lock = 4,
  First = 8,
  Last = 12,
  News = 16,
  Flags = 20,
  Holder = 24,
  NextLost = 28,
  Child = 32,
  /** Of a listener. */
  Row = 40,
  /** When the other one was closed */
  Left = 44,
  Mark = 48,
  Size = 64,
}

const enum Is {
  Closed = 1,
  Asleep = 2,
  Listening = 4,
}

function endAt(end: u32): int {
  return At.ChannelTable + end * End.Size;
}

function lockOf(end: u32): int {
  return endAt(end & ~1) + End.Lock;
}

function newChannel(): u32 {
  const end = takeRow(At.Channels, At.ChannelTable, End.Size * 2, 1 << 20) * 2;
  for (let at = endAt(end) + End.First; at < endAt(end + 2); at += 8) set64(at, 0n);
  return end;
}

/** With the lock, which it gives up. */
function tell(end: u32): void {
  const at = endAt(end);
  const flags = get(at + End.Flags);
  const holder = get(at + End.Holder);
  set(at + End.News, (get(at + End.News) + 1) >>> 0);
  set(at + End.Flags, flags & Is.Closed);
  unlock(lockOf(end));
  if ((flags & Is.Asleep) !== 0) wake(at + End.News);
  if ((flags & Is.Listening) !== 0) $ringOther(holder);
}

const MOST_LETTERS = 1 << 23;

/** The next one, and when it was sent */
function letterAt(letter: u32): int {
  return At.LetterTable + letter * 8;
}

function returnLetter(letter: u32): void {
  returnRow(At.Letters, At.LetterTable, 8, letter);
}

function nextStamp(): u32 {
  return int(P.$atomicAdd(P.$common(), At.Letters + 16, 2, 1n) & 0xffffffffn);
}

/** The clock that messages and the ends of ports go by. It is the same for all isolates, never shows the same twice running, and goes round. */
export function stamp(): u32 {
  "use alone";
  return nextStamp();
}

function since(end: u32): u32 {
  const first = get(endAt(end) + End.First);
  return get(first === 0 ? endAt(end) + End.Left : letterAt(first) + 4);
}

/** A `mark` tells a listener from what has taken its place. */
function deliver(letter: u32, end: u32, mark: u64): boolean {
  const at = endAt(end);
  set64(letterAt(letter), u64(nextStamp()) << 32n);
  lock(lockOf(end));
  if ((get(at + End.Flags) & Is.Closed) !== 0 || (mark !== 0n && get64(at + End.Mark) !== mark)) {
    unlock(lockOf(end));
    P.$discard(letter);
    returnLetter(letter);
    closeLost();
    return false;
  }
  set(get(at + End.First) === 0 ? at + End.First : letterAt(get(at + End.Last)), letter);
  set(at + End.Last, letter);
  tell(end);
  return true;
}

function expect(end: u32): void {
  if ((get(endAt(end) + End.Flags) & Is.Listening) !== 0) return;
  lock(lockOf(end));
  set(endAt(end) + End.Flags, get(endAt(end) + End.Flags) | Is.Listening);
  unlock(lockOf(end));
}

function collect(end: u32, sleeps: boolean): u32 {
  const at = endAt(end);
  lock(lockOf(end));
  const letter = get(at + End.First);
  if (letter !== 0) set(at + End.First, get(letterAt(letter)));
  else if (sleeps) set(at + End.Flags, get(at + End.Flags) | Is.Asleep);
  unlock(lockOf(end));
  return letter;
}

function post<T>(message: Own<T>, end: u32, mark: u64): boolean {
  P.$recall();
  P.$hold();
  const letter = takeRow(At.Letters, At.LetterTable, 8, MOST_LETTERS);
  P.$seal<T>(letter, message);
  const isDelivered = deliver(letter, end, mark);
  P.$letBe();
  return isDelivered;
}

function fetch<T>(end: u32, sleeps: boolean): T | null {
  P.$hold();
  const letter = collect(end, sleeps);
  if (letter === 0) {
    P.$letBe();
    return null;
  }
  const message = P.$open<T>(letter);
  returnLetter(letter);
  P.$letBe();
  return message;
}

/** The first of the ends whose tickets were in letters that nobody will read. It cannot be a variable: the compiler does not see that `$discard` calls `$lost`. */
function lostAt(): int {
  return At.Lost + me() * 4;
}

export function $lost(end: u32): void {
  set(endAt(end) + End.NextLost, get(lostAt()));
  set(lostAt(), end);
}

function closeLost(): void {
  for (let end = get(lostAt()); end !== 0; end = get(lostAt())) {
    set(lostAt(), get(endAt(end) + End.NextLost));
    closeOne(end);
  }
}

function closeEnd(end: u32): void {
  P.$hold();
  closeOne(end);
  closeLost();
  P.$letBe();
}

function closeOne(end: u32): void {
  const at = endAt(end);
  if (get(at + End.Row) !== 0) stopListening(get(at + End.Row));
  lock(lockOf(end));
  let letter = get(at + End.First);
  set(at + End.First, 0);
  set(at + End.Holder, 0);
  set(endAt(end ^ 1) + End.Left, nextStamp());
  set(at + End.Flags, Is.Closed);
  const isLast = (get(endAt(end ^ 1) + End.Flags) & Is.Closed) !== 0;
  tell(end ^ 1);
  while (letter !== 0) {
    const next = get(letterAt(letter));
    P.$discard(letter);
    returnLetter(letter);
    letter = next;
  }
  if (isLast) returnRow(At.Channels, At.ChannelTable, End.Size * 2, end >>> 1);
}

export class Port<Out, In> implements Resource {
  private constructor(private readonly end: u32) {
    set(endAt(end) + End.Holder, me());
  }

  /** False if the other end is closed. */
  send(message: Own<Out>): boolean {
    "use alone";
    return post<Out>(message, this.end ^ 1, 0n);
  }

  /** Does not wait. */
  poll(): In | null {
    "use alone";
    return fetch<In>(this.end, false);
  }

  /** The bell rings the next time that a message arrives or the other end is closed. */
  expect(): void {
    "use alone";
    expect(this.end);
  }

  /** There is a message, or the other end is closed. */
  get hasNews(): boolean {
    "use alone";
    return get(endAt(this.end) + End.First) !== 0 || this.isOver;
  }

  /** The `stamp` of the oldest, if it `hasNews` */
  get since(): u32 {
    "use alone";
    return since(this.end);
  }

  /** If it `isLeft` */
  get leftAt(): u32 {
    "use alone";
    return get(endAt(this.end) + End.Left);
  }

  /** Until it `hasNews` */
  wait(): void {
    "use alone";
    const at = endAt(this.end);
    for (;;) {
      const news = get(at + End.News);
      P.$hold();
      lock(lockOf(this.end));
      if (get(at + End.First) === 0) set(at + End.Flags, get(at + End.Flags) | Is.Asleep);
      unlock(lockOf(this.end));
      P.$letBe();
      if (this.hasNews) return;
      waitWhile(at + End.News, news);
    }
  }

  /** For so many seconds and nanoseconds, unless it `hasNews`. A message does not end that, `rouse` does. */
  doze(time: BigInt64Array): void {
    "use alone";
    const at = endAt(this.end) + End.News, news = get(at);
    if (!this.hasNews) C.$waitAtMost(P.$common().subarray(at, at + 4), 128, news, time);
  }

  /** The other end */
  rouse(): void {
    "use alone";
    wake(endAt(this.end ^ 1) + End.News);
  }

  /** Waits. Null if nothing will come any more. */
  receive(): In | null {
    "use alone";
    const at = endAt(this.end);
    for (;;) {
      for (let i = 0; i < 200 && get(at + End.First) === 0; i++) P.$pause();
      const news = get(at + End.News);
      const isOver = this.isOver;
      const message = fetch<In>(this.end, true);
      if (message !== null || isOver) return message;
      waitWhile(at + End.News, news);
    }
  }

  /** The other end is closed. */
  get isLeft(): boolean {
    "use alone";
    return (get(endAt(this.end ^ 1) + End.Flags) & Is.Closed) !== 0;
  }

  /** Nothing will come any more. */
  get isOver(): boolean {
    "use alone";
    return this.isLeft && get(endAt(this.end) + End.First) === 0;
  }

  /** Ends the isolate that this has come with, wherever it is. */
  terminate(): void {
    "use alone";
    const child = get64(endAt(this.end) + End.Child);
    if (child !== 0n) P.$terminate(child);
  }

  /** What can be put in a message. */
  ticket(this: Own<Port<Out, In>>): Ticket<Out, In> {
    "use alone";
    set(endAt(this.end) + End.Holder, 0);
    return new Ticket<Out, In>(this.end);
  }

  close(this: Own<Port<Out, In>>): void {
    "use alone";
    closeEnd(this.end);
  }

  [Symbol.dispose](this: Own<Port<Out, In>>): void {
    this.close();
  }
}

export class Ticket<Out, In> implements Value {
  private constructor(private end: u32) {}

  port(this: Own<Ticket<Out, In>>): Port<Out, In> {
    "use alone";
    return new Port<Out, In>(this.end);
  }
}

export declare function channel<A, B>(): [Port<A, B>, Port<B, A>];

export function $channel<A, B>(): [Port<A, B>, Port<B, A>] {
  "use alone";
  const end = newChannel();
  return [new Port<A, B>(end), new Port<B, A>(end + 1)];
}

// ── to all who listen to a name ──

const enum Listener {
  End = 4,
  /** Two hashes of it. 0 in a row that is free. */
  Name = 8,
  Size = 16,
}

function listenerAt(row: u32): int {
  return At.ListenerTable + row * Listener.Size;
}

function stopListening(row: u32): void {
  lock(At.Lock);
  set64(listenerAt(row) + Listener.Name, 0n);
  unlock(At.Lock);
  returnRow(At.Listeners, At.ListenerTable, Listener.Size, row);
}

function longHash(name: string): u64 {
  let h = 0xcbf29ce484222325n;
  for (let i = 0; i < name.length; i++) h = wrapU64((h ^ u64(name.charCodeAt(i))) * 0x100000001b3n);
  return (h ^ (u64($hashOfText(name)) << 32n)) | 1n;
}

export class Broadcast<T> implements Resource {
  private readonly end: u32;
  private readonly name: u64;

  constructor(name: string) {
    "use alone";
    P.$hold();
    this.name = longHash(name);
    this.end = newChannel();
    const row = takeRow(At.Listeners, At.ListenerTable, Listener.Size, 1 << 16);
    set(endAt(this.end ^ 1) + End.Flags, Is.Closed);
    set(endAt(this.end) + End.Holder, me());
    set(endAt(this.end) + End.Row, row);
    set64(endAt(this.end) + End.Mark, P.$atomicAdd(P.$common(), At.Listeners + 16, 3, 1n) + 1n);
    lock(At.Lock);
    set(listenerAt(row) + Listener.End, this.end);
    set64(listenerAt(row) + Listener.Name, this.name);
    unlock(At.Lock);
    P.$letBe();
  }

  /** `make` has to give the same each time. */
  send(make: () => T): void {
    "use alone";
    const rows = get(At.Listeners + 8);
    const ends = new Uint32Array(rows);
    const marks = new BigUint64Array(rows);
    let count = 0;
    lock(At.Lock);
    for (let row = 1; row <= rows; row++) {
      const end = get(listenerAt(row) + Listener.End);
      if (get64(listenerAt(row) + Listener.Name) !== this.name || end === this.end) continue;
      ends[count] = end;
      marks[count++] = get64(endAt(end) + End.Mark);
    }
    unlock(At.Lock);
    for (let i = 0; i < count && !isNearlyFull(At.Letters, MOST_LETTERS); i++) post<T>(make(), ends[i], marks[i]);
  }

  poll(): T | null {
    "use alone";
    return fetch<T>(this.end, false);
  }

  expect(): void {
    "use alone";
    expect(this.end);
  }

  get hasNews(): boolean {
    "use alone";
    return get(endAt(this.end) + End.First) !== 0;
  }

  get since(): u32 {
    "use alone";
    return since(this.end);
  }

  /** For who cannot listen yet: what is sent from now on arrives at the port. Nobody is at its other end. */
  ticket(this: Own<Broadcast<T>>): Ticket<T, T> {
    "use alone";
    set(endAt(this.end) + End.Holder, 0);
    return new Ticket<T, T>(this.end);
  }

  close(this: Own<Broadcast<T>>): void {
    "use alone";
    closeEnd(this.end);
  }

  [Symbol.dispose](this: Own<Broadcast<T>>): void {
    this.close();
  }
}

/** There are nearly as many channels, listeners, messages or waiters as there can be. More would trap. */
export function isCrowded(): boolean {
  "use alone";
  return isNearlyFull(At.Channels, 1 << 20) || isNearlyFull(At.Listeners, 1 << 16) || isNearlyFull(At.Letters, MOST_LETTERS - (1 << 20)) || isNearlyFull(At.Waiters, 1 << 19);
}

// ── isolates ──

export declare function isolate<Out, In>(entry: (parent: Own<Port<In, Out>>) => void): Port<Out, In>;

export function $isolate<Out, In>(entry: u32): Port<Out, In> {
  "use alone";
  P.$hold();
  const end = newChannel();
  const child = P.$recruit();
  if (child === 0n) {
    closeEnd(end + 1);
    P.$letBe();
    return new Port<Out, In>(end);
  }
  const mine = isolateAt(P.$self());
  lock(At.Lock);
  set64(isolateAt(child) + Isolate.Self, child);
  set64(isolateAt(child) + Isolate.Parent, P.$self());
  set64(mine + Isolate.Self, P.$self());
  set(mine + Isolate.Children, get(mine + Isolate.Children) + 1);
  raise(At.MostIsolates, int(child & 0xffffn));
  unlock(At.Lock);
  set64(endAt(end) + End.Child, child);
  set(endAt(end + 1) + End.Holder, int(child & 0xffffn));
  P.$launch(child, entry, end + 1);
  P.$letBe();
  return new Port<Out, In>(end);
}

export function $enter<Out, In>(entry: (parent: Own<Port<Out, In>>) => void, end: u32): void {
  "use noinline";
  entry(new Port<Out, In>(end));
}

/** `terminate` waits until it is done. */
export function atOnce<T>(run: () => T): T {
  "use alone";
  "use first";
  P.$hold();
  try {
    return run();
  } finally {
    P.$letBe();
  }
}

/** `terminate` has left it to this isolate to end. */
export function isToEnd(): boolean {
  return P.$lingering() === 2;
}

/** Whether no isolate has asked about `what` before */
export function isFirstTo(what: Int<0, 15>): boolean {
  "use alone";
  return P.$exchange(P.$common(), At.Firsts + what * 4, 2, 1n) === 0n;
}

/** All isolates see these words. */
export function wordOfAll(i: Int<0, 131071>): u32 {
  "use alone";
  "use first";
  return get(At.Words + i * 4);
}

export function swapWordOfAll(i: Int<0, 131071>, expected: u32, value: u32): boolean {
  "use alone";
  "use first";
  return P.$compareExchange(P.$common(), At.Words + i * 4, 2, u64(expected), u64(value)) === u64(expected);
}

/** The sum of what the isolates that are running have last said here, of which this one says `mine` */
export function tally(mine: u32): int {
  "use alone";
  set(isolateAt(P.$self()) + Isolate.Tally, mine);
  let all = 0;
  for (let i = Math.max(get(At.MostIsolates) & 0xffff, int(P.$self() & 0xffffn)); i >= 0; i--) all += get(isolateAt(u64(i)) + Isolate.Tally) & 0xffffff;
  return all;
}

/** Those that this one has started and that are still running */
export function countIsolates(): int {
  "use alone";
  return get(isolateAt(P.$self()) + Isolate.Children);
}

export function $awaitIsolates(): void {
  const at = isolateAt(P.$self()) + Isolate.Children;
  for (let count = get(at); count !== 0; count = get(at)) waitWhile(at, count);
}

/** The heap is in any state. Nobody hears of it before those that it has started are gone. */
export function $ended(): void {
  "use no alloc";
  const self = P.$self();
  const mine = isolateAt(self);
  set(mine + Isolate.Tally, 0);
  $stopWaiting();
  $closeAll();
  closeBell(mine);
  for (let i = get(At.MostIsolates); i > 0; i--) if (get64(isolateAt(u64(i)) + Isolate.Parent) === self) P.$terminate(get64(isolateAt(u64(i))));
  $awaitIsolates();
  set(mine + Isolate.Tally, 0);
  let toParent: u32 = 0;
  for (let end = get(At.Channels + 8) * 2 + 1; end >= 2; end--) {
    if (get(endAt(end) + End.Holder) !== me()) continue;
    if (toParent === 0 && get64(endAt(end ^ 1) + End.Child) === self) toParent = end;
    else closeEnd(end);
  }
  if (toParent !== 0) closeEnd(toParent);
  lock(At.Lock);
  const parent = get64(mine + Isolate.Parent);
  const count = isolateAt(parent) + Isolate.Children;
  if (get64(isolateAt(parent)) === parent) set(count, get(count) - 1);
  set64(mine + Isolate.Self, 0n);
  set64(mine + Isolate.Parent, 0n);
  set(mine + Isolate.Children, 0);
  unlock(At.Lock);
  wake(count);
}
