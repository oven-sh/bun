import * as C from "./calls.ts";
import { At, get, me, raise } from "./common.ts";
import * as P from "./primitives.ts";

export type Errno = Int<-4095, -1>;

export function $needs<A>(a: A, length: int): void {
  "use inline";
  requires(a.length >= length);
}

const NUMBERED = 0x4000;

const CLOSING = 0x8000;
const ANY = -1;

function slotOf(number: Int<0, 16777215>): Lasting<Uint8Array> {
  P.$hold();
  raise(At.MostDescriptors, number);
  const slot = P.$common().subarray(At.Descriptors + number * 2, At.Descriptors + number * 2 + 2);
  P.$letBe();
  return slot;
}

/** The isolate that owns it. */
function ownerOf(number: i32): u16 {
  "use noinline";
  if (number < 0 || number >= 1 << 24) return 0;
  P.$hold();
  const owner = P.$atomicLoad(P.$common(), At.Descriptors + number * 2, 1);
  P.$letBe();
  return int(owner & 0xffffn);
}

function setOwner(number: Int<0, 2147483647>, owner: u16): void {
  "use noinline";
  check(number < 1 << 24);
  P.$changeOwner(slotOf(number), ANY, owner, owner);
}

function changesOwner(number: Int<0, 2147483647>, from: u16, to: u16): boolean {
  "use noinline";
  return number < 1 << 24 && P.$changeOwner(slotOf(number), from, to, to) === from;
}

/** As soon as it is closed, another thread can get the number. */
function closeOwn(number: Int<0, 2147483647>, from: Int<-1, 65535>): boolean {
  "use noinline";
  if (number >= 1 << 24) return false;
  const slot = slotOf(number), by = P.$taskNumber() === 0 ? me() : NUMBERED | P.$taskNumber();
  P.$hold();
  if (P.$changeOwner(slot, from, CLOSING | by, CLOSING) !== from && from !== ANY) return P.$letBe(), false;
  const wasClosed = P.$replays();
  const mark = P.$atomicLoad(slot, 0, 1);
  const result = C.$close(number);
  if (!wasClosed) P.$compareExchange(slot, 0, 1, mark, 0n);
  P.$letBe();
  return result !== -9;
}

/** The system has just given it out. Who has closed it may not have said so yet. */
export function $isFresh(number: i32): i32 {
  const was = ownerOf(number);
  if (number >= 0 && (was & CLOSING) !== 0) changesOwner(number, was, 0);
  return number;
}

export function $leaveOpen(fd: Own<Descriptor>): Int<0, 2147483647> {
  const number = fd.release();
  setOwner(number, 0xffff);
  return number;
}

export function $closeLeftOpen(number: Int<0, 2147483647>): void {
  closeOwn(number, 0xffff);
}

export function $closeAll(): void {
  for (let number = get(At.MostDescriptors); number >= 0; number--) {
    if ((ownerOf(number) & ~NUMBERED) !== me()) continue;
    if (number > 2) closeOwn(number, ANY);
    else setOwner(number, 0);
  }
}

/** For a copy of the process that has closed all: the numbers that have an owner are not to be given out again. */
export function $coverOwned(by: i32): void {
  for (let number = get(At.MostDescriptors); number > by; number--) if (ownerOf(number) !== 0) C.$duplicateTo(by, number);
}

export class Descriptor implements Resource {
  private constructor(readonly number: Int<0, 2147483647>) {}

  static isOwned(number: i32): boolean {
    return P.$again(u64(number >>> 0) + 256n, u64(ownerOf(number))) !== 0n;
  }

  static adopt(number: i32): Descriptor | Errno {
    if (Descriptor.isOwned(number)) return -17;
    if (number < 0 || C.$control(number, 1, 0) < 0) return -9;
    return changesOwner(number, 0, me()) ? Descriptor.$own(number) : -17;
  }

  static $own(number: Int<0, 2147483647>): Descriptor {
    setOwner(number, me());
    return new Descriptor(number);
  }

  release(this: Own<Descriptor>): Int<0, 2147483647> {
    setOwner(this.number, 0);
    return this.number;
  }

  /** It stays with this isolate, and goes by its number. */
  toNumber(this: Own<Descriptor>): Int<0, 2147483647> {
    setOwner(this.number, NUMBERED | me());
    return this.number;
  }

  static fromNumber(number: i32): Descriptor | Errno {
    "use alone";
    "use first";
    return number >= 0 && changesOwner(number, NUMBERED | me(), me()) ? new Descriptor(number) : -9;
  }

  static isNumbered(number: i32): boolean {
    return P.$again(u64(number >>> 0) + 256n, u64(ownerOf(number))) === u64(NUMBERED | me());
  }

  static lend(number: i32, use: (fd: Descriptor) => int): int {
    if (number < 0 || !Descriptor.isNumbered(number)) return -9;
    const lent = new Descriptor(number);
    try {
      return use(lent);
    } finally {
      lent.forget();
    }
  }

  static close(number: i32): int {
    return number >= 0 && closeOwn(number, NUMBERED | me()) ? 0 : -9;
  }

  static closeUnowned(number: i32): int {
    return number >= 0 && !Descriptor.isOwned(number) && closeOwn(number, 0) ? 0 : -9;
  }

  private forget(this: Own<Descriptor>): void {}

  [Symbol.dispose](this: Own<Descriptor>): void {
    closeOwn(this.number, ANY);
  }
}

export function $opened(result: i32): Descriptor | Errno {
  return result >= 0 ? Descriptor.$own(result) : Math.max(result, -4095);
}

export function $hasOwner(): void {
  P.$letBe();
}

function pair(make: (two: Int32Array) => int): [Descriptor, Descriptor] | Errno {
  const two = new Int32Array(2);
  P.$hold();
  const result = make(two);
  const it: [Descriptor, Descriptor] | Errno = result < 0 ? Math.max(result, -4095) : [Descriptor.$own(two[0] & 0x7fffffff), Descriptor.$own(two[1] & 0x7fffffff)];
  P.$letBe();
  return it;
}

export function pipe(flags: u32): [Descriptor, Descriptor] | Errno {
  return pair(two => C.$pipe(two, flags));
}

export function socketPair(type: u32): [Descriptor, Descriptor] | Errno {
  return pair(two => C.$socketPair(1, type, 0, two));
}

/** Whoever has had the cell has left its last byte alone. */
class Terminated {
  private readonly all: Tail<Fixed<u8>>;
  constructor(size: Int<1, 2147483647>) {
    this.all = fixed(size, 0);
  }

  bytes(): View<Uint8Array> {
    return P.$bytesOf(this.all);
  }
}

function terminated(text: string, isLatin1: boolean): Terminated {
  const made = new Terminated((isLatin1 ? text.length : utf8Length(text)) + 1), bytes = made.bytes();
  if (isLatin1) storeLatin1(bytes, 0, text);
  else new TextEncoder().encodeInto(text, bytes.subarray(0, bytes.length - 1));
  return made;
}

export function $terminated(text: string): View<Uint8Array> {
  return terminated(text, false).bytes();
}

export function $ofPath(path: Path): View<Uint8Array> {
  return path.$bytes();
}

export function $ofStrings(all: Strings): View<Uint8Array> {
  return all.$table();
}

/** The system refuses a path of so many bytes, whatever follows them. */
const TOO_LONG = 4096;

export class Path implements Value {
  private constructor(private readonly name: Terminated) {}

  $bytes(): View<Uint8Array> {
    return this.name.bytes();
  }

  static of(text: string, isLatin1: boolean = false): Path | null {
    return text.includes("\0") ? null : new Path(terminated(text.length > TOO_LONG ? text.slice(0, TOO_LONG) : text, isLatin1));
  }

  static ofBytes(bytes: Uint8Array): Path | null {
    if (bytes.includes(0)) return null;
    const size = Math.min(bytes.length, TOO_LONG), name = new Terminated(size + 1);
    name.bytes().set(bytes.subarray(0, size));
    return new Path(name);
  }

  /** For `put` */
  static withRoom(size: u16): Path {
    return new Path(new Terminated(size + 1));
  }

  /** Ends with `part` from now on, or at a 0 before that, unless there is no room. */
  put(at: usize, part: Uint8Array): boolean {
    const bytes = this.$bytes();
    if (at + part.length >= bytes.length) return false;
    bytes.set(part, at);
    bytes[at + part.length] = 0;
    return true;
  }

  /** A code unit for each byte */
  text(): string {
    const bytes = this.$bytes();
    return latin1(bytes.subarray(0, bytes.length - 1));
  }
}

/** Fills with zeros, and gives the whole pages among them back to the system. */
export function discard(bytes: Uint8Array): void {
  const before = Math.min(int(wrapU64(-P.$addressOf(bytes)) & 4095n), bytes.length);
  const after = bytes.length - ((bytes.length - before) % 4096);
  if (after === before || $mayBeOfImage(bytes) || C.$discard(bytes.subarray(before, after), 4) < 0) return void bytes.fill(0);
  bytes.fill(0, 0, before).fill(0, after);
}

/** Nobody sees what has not been written. */
export function staleBytes(size: usize): Uint8Array {
  return P.$typedStale<u8, Uint8Array>(size);
}

export function setToSend(to: Uint8Array, from: Readonly<Uint8Array>): void {
  "use alone";
  check(from.length <= to.length);
  P.$copyPast(from, to);
}

export function shortened(bytes: Own<Uint8Array>, length: usize): Uint8Array {
  check(length <= bytes.length);
  return P.$shorter(bytes, length);
}

export class Filling implements Value {
  private readonly bytes: Uint8Array;
  constructor(size: usize) {
    this.bytes = P.$typedStale<u8, Uint8Array>(size);
  }

  private used: usize = 0;

  get length(): usize {
    return this.used;
  }

  get room(): usize {
    return this.bytes.length - this.used;
  }

  add(part: Uint8Array): void {
    this.bytes.set(part, this.used);
    this.used += part.length;
  }

  /** As much as fits */
  addText(s: string): void {
    this.used += new TextEncoder().encodeInto(s, this.bytes.subarray(this.used)).written;
  }

  /** From where the file is if `at` is -1 */
  read(fd: Descriptor, at: int = -1, waits: boolean = true): int {
    const room = this.bytes.subarray(this.used);
    const n = !waits ? C.readWithoutWaiting(fd, room, at, 0, 8) : at < 0 ? C.read(fd, room) : C.readAt(fd, room, at);
    if (n > 0) this.used += n;
    return n;
  }

  filled(): View<Uint8Array> {
    return this.bytes.subarray(0, this.used);
  }

  take(this: Own<Filling>): Uint8Array {
    if (this.room > 0) return this.bytes.slice(0, this.used);
    return this.bytes;
  }
}

class Addresses {
  private readonly all: Tail<Fixed<u8>>;
  constructor(
    readonly into: Terminated,
    size: Int<8, 2147483647>,
  ) {
    this.all = fixed(size, 0);
  }

  bytes(): View<Uint8Array> {
    return P.$bytesOf(this.all);
  }
}

export class Strings implements Value {
  private readonly table: Addresses;

  constructor(all: string[], isLatin1: boolean = false) {
    this.table = new Addresses(terminated(all.join("\0"), isLatin1), 8 * all.length + 8);
    const text = this.table.into.bytes(), table = this.table.bytes();
    for (let i = 0, at = 0; i < all.length; at += (isLatin1 ? all[i++].length : utf8Length(all[i++])) + 1)
      store64(table.subarray(0, table.length - 8), 8 * i, P.$addressOf(text.subarray(at)));
  }

  $table(): View<Uint8Array> {
    return this.table.bytes();
  }
}

/** Several datagrams at once, each with an address. The system is told of nothing but the memory in here. */
const A_DESCRIPTOR = 0x100000001n;
const TO_BE_CUT = 0x6700000011n;
const JOINED = 0x6800000011n;

export class Datagrams implements Value {
  private readonly bytes = new Uint8Array(8 << 16);
  private readonly names = new Uint8Array(64 * 32);
  private readonly parts: Inline<Uint8Array, 1024> = new Uint8Array(1024);
  private readonly heads: Inline<BigUint64Array, 512> = new BigUint64Array(512);
  private readonly controls = new Uint8Array(64 * 24);
  /** How many datagrams each message stands for */
  private readonly pieces = new Uint8Array(64);
  private count: Int<0, 64> = 0;
  private used: usize = 0;
  /** Where the last message starts, and the size of its pieces, or 0 if it takes no more */
  private start: usize = 0;
  private piece: usize = 0;

  private describe(i: Int<0, 63>, part: Uint8Array, nameLength: Int<0, 32>): void {
    store64(this.parts, 16 * i, P.$addressOf(part));
    store64(this.parts, 16 * i + 8, u64(part.length));
    this.heads[8 * i] = nameLength === 0 ? 0n : P.$addressOf(this.names.subarray(32 * i));
    this.heads[8 * i + 1] = u64(nameLength);
    this.heads[8 * i + 2] = P.$addressOf(this.parts.subarray(16 * i));
    this.heads[8 * i + 3] = 1n;
    this.heads[8 * i + 4] = P.$addressOf(this.controls.subarray(24 * i));
    this.heads[8 * i + 5] = 0n;
  }

  /** How many have come. `mayBeJoined` if the socket has UDP_GRO. */
  receive(fd: Descriptor, most: Int<1, 8>, mayBeJoined: boolean): int {
    "use noinline";
    this.bytes[0] = this.names[0] = this.controls[0] = this.count = this.used = this.piece = 0;
    for (let i = 0; i < most; i++) {
      this.describe(i, this.bytes.subarray(i << 16, (i + 1) << 16), 32);
      if (mayBeJoined) this.heads[8 * i + 5] = 20n;
    }
    P.$hold();
    const count = C.$receiveMany(fd, this.heads.subarray(0, 8 * most), 0x40, 0);
    for (let i = 0; mayBeJoined && i < count && i < most; i++) {
      if (this.isAbout(i, A_DESCRIPTOR)) Descriptor.$own(int(load32(this.controls, 24 * i + 16) & 0x7fffffff))[Symbol.dispose]();
    }
    P.$letBe();
    return count;
  }

  private isAbout(i: Int<0, 7>, what: u64): boolean {
    return this.heads[8 * i + 5] >= 20n && load64(this.controls, 24 * i + 8) === what;
  }

  /** The payload consists of datagrams of this size, but for the last. 0 if it is one. */
  pieceSize(i: Int<0, 7>): Int<0, 65535> {
    return this.isAbout(i, JOINED) ? load32(this.controls, 24 * i + 16) & 0xffff : 0;
  }

  payload(i: Int<0, 7>): View<Uint8Array> {
    return this.bytes.subarray(i << 16, (i << 16) + int(this.heads[8 * i + 7] & 0xffffn));
  }

  sender(i: Int<0, 7>): View<Uint8Array> {
    return this.names.subarray(32 * i, 32 * i + 28);
  }

  private isFor(i: Int<0, 63>, address: Uint8Array): boolean {
    if (this.heads[8 * i + 1] !== u64(address.length)) return false;
    for (let k = 0; k < address.length; k++) if (this.names[32 * i + k] !== address[k]) return false;
    return true;
  }

  /** The system cuts it up again. */
  private join(last: Int<0, 63>, payload: Uint8Array): void {
    const all = this.bytes.subarray(this.start, this.used + payload.length);
    this.bytes.set(payload, this.used);
    store64(this.parts, 16 * last + 8, u64(all.length));
    store64(this.controls, 24 * last, 18n);
    store64(this.controls, 24 * last + 8, TO_BE_CUT);
    store64(this.controls, 24 * last + 16, u64(this.piece));
    this.heads[8 * last + 5] = 24n;
    this.pieces[last] = (this.pieces[last] + 1) & 255;
    this.used += payload.length;
    if (payload.length < this.piece || this.pieces[last] === 64) this.piece = 0;
  }

  /** False if there is no room. `mayJoin` if the socket knows of UDP_SEGMENT. */
  add(payload: Uint8Array, address: Uint8Array, mayJoin: boolean): boolean {
    const { count, used } = this;
    if (payload.length > this.bytes.length - used || address.length > 32) return false;
    const fits = payload.length > 0 && payload.length <= this.piece && used + payload.length - this.start <= 65507;
    if (mayJoin && count > 0 && fits && this.isFor(count - 1, address)) return this.join(count - 1, payload), true;
    if (count === 64) return false;
    this.bytes.set(payload, used);
    this.names.set(address, 32 * count);
    this.describe(count, this.bytes.subarray(used, used + payload.length), address.length);
    this.pieces[count] = 1;
    this.count = count + 1;
    this.start = used;
    this.piece = payload.length;
    this.used = used + payload.length;
    return true;
  }

  clear(): void {
    this.count = this.used = this.piece = 0;
  }

  /** How many have gone. The others are forgotten. */
  send(fd: Descriptor): int {
    const count = this.count;
    this.clear();
    for (let i = 0; i < count; i++) this.heads[8 * i + 2] = P.$addressOf(this.parts.subarray(16 * i));
    const messages = C.$sendMany(fd, this.heads.subarray(0, 8 * count), 0x4040);
    let gone = Math.min(messages, 0);
    for (let i = 0; i < messages && i < count; i++) gone += this.pieces[i];
    return gone;
  }
}

/** Bytes that may bring a descriptor along. The system is told of nothing but the memory in here. */
export class Parcel implements Value {
  private readonly bytes = new Uint8Array(65536);
  private readonly part: Inline<Uint8Array, 16> = new Uint8Array(16);
  private readonly control = new Uint8Array(24);
  private readonly head: Inline<BigUint64Array, 8> = new BigUint64Array(8);

  /** With room for one descriptor */
  private describe(length: usize): void {
    store64(this.part, 0, P.$addressOf(this.bytes));
    store64(this.part, 8, u64(length));
    this.head[2] = P.$addressOf(this.part);
    this.head[3] = 1n;
    this.head[4] = P.$addressOf(this.control);
    this.head[5] = 20n;
  }

  private outcome(result: int): int {
    if (result <= 0) this.head[5] = 0n;
    return result <= 0 ? result : int(this.head[7] & 0x1ffffn);
  }

  /** How much has gone */
  send(to: Descriptor, payload: Uint8Array, along: Descriptor): int {
    "use noinline";
    const part = payload.subarray(0, this.bytes.length);
    this.bytes.set(part);
    store64(this.control, 0, 20n);
    store64(this.control, 8, A_DESCRIPTOR);
    store64(this.control, 16, u64(along.number));
    this.describe(part.length);
    const sent = this.outcome(C.$sendMany(to, this.head, 0x4040));
    this.head[5] = 0n;
    return sent;
  }

  /** How much has come */
  receive(from: Descriptor): int {
    "use noinline";
    this.bytes[0] = this.control[0] = 0;
    this.describe(this.bytes.length);
    P.$hold();
    const result = this.outcome(C.$receiveWithDescriptor(from, this.head, 0x40000040, 0));
    if (this.hasOne()) setOwner(int(load64(this.control, 16) & 0x7fffffffn), me());
    P.$letBe();
    return result;
  }

  private hasOne(): boolean {
    return this.head[5] >= 20n && load64(this.control, 8) === A_DESCRIPTOR;
  }

  payload(length: usize): View<Uint8Array> {
    return this.bytes.subarray(0, length);
  }

  /** What has come along with the last bytes */
  take(): Descriptor | null {
    const hasOne = this.hasOne();
    this.head[5] = 0n;
    return hasOne ? Descriptor.$own(int(load64(this.control, 16) & 0x7fffffffn)) : null;
  }
}

const MYSELF = new Uint8Array([48]);
/** What is taken from the error if that is what has failed */
const NOT_JOINED = 4096;
const NO_SIGNALS = new BigUint64Array(1);
const DEFAULT_ACTION: Inline<BigUint64Array, 4> = new BigUint64Array(4);

/** Runs in the new process, which has our memory until it is replaced. */
function become(
  sources: Int32Array,
  path: Path,
  args: Strings,
  environment: Strings,
  directory: Path | null,
  who: Identity,
  ties: Ties,
): int {
  "use no alloc";
  const joined = ties.members < 0 ? 0 : C.$write(ties.members, MYSELF);
  if (joined < 0) return joined - NOT_JOINED;
  for (let i = 0; i < sources.length; i++) {
    if (sources[i] < 0 || sources[i] >= sources.length || sources[i] === i) continue;
    const moved = C.$control(sources[i], 0, sources.length);
    if (moved < 0) return moved;
    sources[i] = moved;
  }
  C.$closeOnExecute(3, 4294967295, 4);
  let result: int = 0;
  for (let i = 0; i < sources.length && result >= 0; i++) {
    if (sources[i] >= 0) result = sources[i] === i ? C.$control(i, 2, 0) : C.$duplicateTo(sources[i], i);
  }
  if (result >= 0 && directory !== null) result = C.$changeDirectory(directory);
  if (result >= 0 && (who.isDetached || ties.takesTerminal)) result = C.$newSession();
  else if (result >= 0 && ties.leadsGroup) result = C.$newGroupOfProcesses();
  if (result >= 0 && ties.takesTerminal) C.$takeTerminal(0, 0x540e, 0);
  if (result >= 0 && (who.user >= 0 || who.group >= 0)) C.$leaveGroups();
  if (result >= 0 && who.group >= 0) result = C.$setGroup(who.group);
  if (result >= 0 && who.user >= 0) result = C.$setUser(who.user);
  if (result >= 0 && ties.lastSignal > 0) C.$signalWhenParentEnds(1, ties.lastSignal);
  for (let signal = 1; signal < 32; signal++) C.$resetSignal(signal, DEFAULT_ACTION, 0, 8);
  if (result >= 0) result = C.maskSignals(2, NO_SIGNALS, 0, 8);
  return result < 0 ? result : C.$execute(path, args, environment);
}

function start(
  sources: Int32Array,
  path: Path,
  args: Strings,
  environment: Strings,
  directory: Path | null,
  who: Identity,
  ties: Ties,
): i32 {
  "use noinline";
  const two = new Int32Array(2), pid = P.$borrowedChild(two);
  if (pid === 0) {
    two[0] = become(sources, path, args, environment, directory, who, ties);
    C.$exit(127);
  }
  const failure = two[0];
  if (pid > 0 && failure < 0) C.$wait(pid, two);
  return pid < 0 ? -11 : failure < 0 ? failure : pid;
}

/** It only returns if it fails. */
/** `kept` stay open. */
export function replaceProcess(path: string, args: string[], environment: string[], kept: Int<0, 2147483647>[] = [], areBytes: boolean = false, closesInherited: boolean = true): int {
  const file = Path.of(path);
  if (file === null || args.some(a => a.includes("\0")) || environment.some(e => e.includes("\0"))) return -22;
  $endShadows();
  if (closesInherited) C.$closeOnExecute(3, 4294967295, 4);
  for (const fd of [0, 1, 2, ...kept]) C.$control(fd, 2, 0);
  return C.$execute(file, new Strings(args), new Strings(environment, areBytes));
}

/** The same for a program that is to find the process as this one has. */
export function handOver(path: string, args: string[], environment: string[], areBytes: boolean = false): int {
  const file = Path.of(path);
  if (file === null || args.some(a => a.includes("\0")) || environment.some(e => e.includes("\0"))) return -22;
  const [words, variables] = [new Strings(args), new Strings(environment, areBytes)];
  const heldByAll = new BigUint64Array([(1n << 12n) | (1n << 24n)]);
  $endShadows();
  C.maskSignals(1, heldByAll, 0, 8);
  const failure = C.$execute(file, words, variables);
  C.maskSignals(0, heldByAll, 0, 8);
  return failure;
}

/** `target` is as for `kill`, and includes this process. */
export function dieOf(signal: Int<1, 64>, target: i32): never {
  C.$resetSignal(signal, DEFAULT_ACTION, 0, 8);
  C.maskSignals(1, new BigUint64Array([1n << u64(signal - 1)]), 0, 8);
  C.kill(target, signal);
  // What dumps core may be given to another thread. The others have ended the process by now, if they end it.
  if ([3, 4, 5, 6, 7, 8, 11, 24, 25, 31].includes(signal)) C.$sleep(new BigInt64Array([1n, 0n]));
  C.$exit(128 + signal);
}

export type Identity = { readonly isDetached: boolean; readonly user: i32; readonly group: i32 };

type Ties = View<Launch>;

let usualLastSignal: u8 = 0;

export class Launch implements Resource {
  leadsGroup = false;
  /** Its input becomes the terminal of its session. */
  takesTerminal = false;
  /** What it gets when the thread that has started it ends, or 0 */
  lastSignal: u8 = usualLastSignal;
  /** The list of a control group, in which it enters itself */
  members: i32 = -1;
  couldNotJoin = false;
  private readonly sources: i32[] = [];
  private readonly given: Int<0, 2147483647>[] = [];

  /** For all that this thread starts from now on */
  static useLastSignal(signal: u8): void {
    usualLastSignal = signal;
  }

  give(fd: Own<Descriptor>): void {
    const number = fd.release();
    setOwner(number, me());
    this.given.push(number);
    this.sources.push(number);
  }

  join(members: Own<Descriptor>): void {
    const number = members.release();
    setOwner(number, me());
    this.given.push(number);
    this.members = number;
  }

  share(number: i32): void {
    this.sources.push(number);
  }

  start(path: string, args: string[], environment: string[], directory: string, who: Identity, isLatin1: boolean = false): i32 {
    const file = Path.of(path, isLatin1);
    const place = Path.of(directory, isLatin1);
    if (file === null || place === null || args.some(a => a.includes("\0")) || environment.some(e => e.includes("\0"))) return -22;
    const sources = new Int32Array(this.sources);
    const pid = start(
      sources,
      file,
      new Strings(args, isLatin1),
      new Strings(environment, isLatin1),
      directory === "" ? null : place,
      who,
      this,
    );
    this.couldNotJoin = pid < -NOT_JOINED;
    return this.couldNotJoin ? pid + NOT_JOINED : pid;
  }

  [Symbol.dispose](this: Own<Launch>): void {
    for (const number of this.given) closeOwn(number, ANY);
  }
}
