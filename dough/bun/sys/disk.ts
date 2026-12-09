"use dough";
// What node:fs does in one go. A negative number is an error.
import { Descriptor, Filling, findStopByte, hasRoomFor, int, latin1, Latin1, load16, Path, readIntoText, readUtf8, requires, sys, validUtf8, wrapI64 } from "dough";
import * as calls from "./calls.ts";
import { closed, pretence } from "./pretence.ts";
import type { Errno } from "dough";

const HERE = -100;
const EINTR = -4;
export const AGAIN = -11;
const ENOENT = -2;
const EEXIST = -17;
const EXDEV = -18;
const ENOTDIR = -20;
const EISDIR = -21;
const EINVAL = -22;
const ENOMEM = -12;
const APPEND = 0o2000;
const TRUNCATE = 0o1000;
const DIRECTORY = 0o200000;
const NO_TERMINAL = 0o400;
const FORMAT = 0o170000;
const REGULAR = 0o100000;
const MOST_AT_ONCE = 0x7ffff000;
const WORTH_RESERVING = 6 << 20;
export const NOWHERE = Path.of("")!;
const status = new BigInt64Array(18);
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
const SCRATCH = 262144;
let scratch: Uint8Array | null = null;
/** Paths and names have a unit for each byte. */
export const spelling = { isInBytes: false };

export function open(path: string, flags: u32, mode: u32): Descriptor | Errno {
  const made = Path.of(path, spelling.isInBytes);
  return made === null ? EINVAL : calls.open(HERE, made, flags | NO_TERMINAL, mode);
}

export function atPath(path: string, use: (path: Path) => int): int {
  const made = Path.of(path, spelling.isInBytes);
  return made === null ? EINVAL : use(made);
}

function modeOf(fd: Descriptor): int {
  const result = calls.describe(fd, status);
  return result < 0 ? result : Number(status[3] & 0xffffn) | 0;
}

let hasStatx = true;

function halves(low: i64, high: i64): i64 {
  return wrapI64((high & 0xffffffffn) << 32n) | (low & 0xffffffffn);
}

function splitDevice(device: i64): i64 {
  return halves(((device >> 8n) & 0xfffn) | ((device >> 32n) & 0xfffff000n), (device & 0xffn) | ((device >> 12n) & 0xffffff00n));
}

/** What `stat` has found, as `statx` tells it */
function asStatx(result: int, into: BigInt64Array): int {
  requires(into.length >= 32);
  if (result < 0) return result;
  into[0] = halves(0n, status[7]);
  into[2] = halves(status[2], status[3] >> 32n);
  into[3] = halves(status[4], status[3] & 0xffffn);
  into[4] = status[1];
  into[5] = status[6];
  into[6] = status[8];
  into.set(status.subarray(9, 11), 8);
  into.set(status.subarray(13, 15), 10);
  into.set(status.subarray(13, 15), 12);
  into.set(status.subarray(11, 13), 14);
  into[16] = splitDevice(status[5]);
  into[17] = splitDevice(status[0]);
  return 0;
}

function isAnswer(result: int): boolean {
  return (hasStatx = result <= 0 && result !== -1 && result !== -38 && result !== EINVAL && result !== -95);
}

export function describePath(path: string, flags: u32, into: BigInt64Array): int {
  requires(into.length >= 32);
  const made = Path.of(path, spelling.isInBytes);
  if (made === null) return EINVAL;
  into[10] = into[11] = 0n;
  const result = hasStatx ? calls.describeMore(HERE, made, flags, 0xfff, into) : 1;
  return isAnswer(result) ? result : asStatx(calls.describePath(HERE, made, status, flags), into);
}

export function describeNumber(fd: i32, into: BigInt64Array): int {
  requires(into.length >= 32);
  into[10] = into[11] = 0n;
  const result = hasStatx ? calls.describeNumber(fd, NOWHERE, 0x1000, 0xfff, into) : 1;
  return isAnswer(result) ? result : asStatx(sys.describeNumberBriefly(fd, status), into);
}

export function close(number: i32): int {
  if (Descriptor.isOwned(number)) return -9;
  closed(number);
  return Descriptor.closeUnowned(number);
}

/** From where it is to the end */
export function readRest(fd: i32, most: int): Uint8Array | Errno {
  const size = sys.describeNumberBriefly(fd, status) < 0 ? 0 : Math.min(Math.max(Number(status[6]), 0), 2 ** 47);
  if (size >= most || !hasRoomFor(size as int)) return ENOMEM;
  let all = new Uint8Array(Math.max((size as int) + 1, 16384));
  for (let used = 0; ; ) {
    const n = calls.readNumber(fd, all.subarray(used));
    if (n === 0) return all.slice(0, used);
    if (n < 0 && n !== EINTR) return Math.max(n, -4095);
    if (n > 0) used += n;
    if (used < all.length) continue;
    if (used >= most || !hasRoomFor(used * 2)) return ENOMEM;
    const larger = new Uint8Array(Math.min(used * 2, most));
    larger.set(all);
    all = larger;
  }
}

export function writeAllTo(fd: i32, bytes: Uint8Array): int {
  let n = 0;
  while (n < bytes.length) {
    const count = calls.writeNumber(fd, bytes.subarray(n));
    if (count === 0) break;
    if (count > 0) n += count;
    else if (count !== EINTR) return count;
  }
  return n;
}

/** How much of `into` has been filled. Less than all only at the end. */
function fill(fd: Descriptor, into: Uint8Array): int {
  let n = 0;
  while (n < into.length) {
    const count = calls.read(fd, into.subarray(n));
    if (count === 0) break;
    if (count > 0) n += count;
    else if (count !== EINTR) return count;
  }
  return n;
}

/** 0 if it does not tell */
export function isRegular(fd: Descriptor): boolean {
  return calls.describe(fd, status) >= 0 && (status[3] & 0o170000n) === 0o100000n;
}

export function sizeOf(fd: Descriptor): int {
  return calls.describe(fd, status) < 0 ? 0 : (Math.min(Math.max(Number(status[6]), 0), 2 ** 47) as int);
}

/** To the end of the file */
export function fillUp(fd: Descriptor, room: Own<Filling>, most: int): Uint8Array | Errno {
  const more = new Uint8Array(4096);
  let all = room;
  for (;;) {
    const isFull = all.room === 0;
    const n = isFull ? calls.read(fd, more) : calls.fill(all, fd);
    if (n === 0) return all.take();
    if (n < 0 && n !== EINTR) return Math.max(n, -4095);
    if (n < 0 || !isFull) continue;
    const size = Math.min((all.length + n) * 2, most);
    if (all.length + n > most || !hasRoomFor(size)) return ENOMEM;
    const larger = new Filling(size);
    larger.add(all.filled());
    larger.add(more.subarray(0, n));
    all = larger;
  }
}

/** As far as there is room */
export function fillFrom(fd: Descriptor, room: Own<Filling>, at: int, waits: boolean = true): Uint8Array | Errno {
  while (room.room > 0) {
    const n = calls.fill(room, fd, at + room.length, waits);
    if (n === 0) break;
    if (n < 0 && n !== EINTR) return Math.max(n, -4095);
  }
  return room.take();
}

function rest(fd: Descriptor, first: Uint8Array, most: int): Uint8Array | Errno {
  const size = sizeOf(fd);
  if (size > most || !hasRoomFor(size)) return ENOMEM;
  const all = new Filling(Math.max(size, first.length));
  all.add(first);
  return fillUp(fd, all, most);
}

const cached = new BigUint64Array([0o2004400n, 0n, 0x20n]);
const onlyFound = new BigUint64Array([0o12000000n, 0n, 0x20n]);
let canAskCache = true;

/** `AGAIN` if it takes the disk to find it */
export function openCached(path: string, toRead: boolean, follows: boolean = true): Descriptor | Errno {
  const made = Path.of(path);
  if (made === null || !canAskCache) return made === null ? EINVAL : AGAIN;
  onlyFound[0] = follows ? 0o12000000n : 0o12400000n;
  const opened = calls.openHow(HERE, made, toRead ? cached : onlyFound, 24);
  if (typeof opened !== "number" || (opened !== -38 && opened !== EINVAL && opened !== -1)) return opened;
  canAskCache = false;
  return AGAIN;
}

const system = new BigInt64Array(15);

const enum Place {
  Far,
  Near,
  Memory,
  Layers,
}
const NEAR: i64[] = [0xef53n, 0x58465342n, 0x9123683en, 0x2fc12fc1n, 0xf2f52010n];
const devices: i64[] = [];
const places: Place[] = [];
let asked: u32 = 0;

/** Of the file that has been described. The number of a device is given out again. */
function placeOf(fd: i32): Place {
  asked = (asked + 1) & 1023;
  if (asked === 0) devices.length = places.length = 0;
  const known = devices.indexOf(status[0]);
  if (known >= 0) return places[known];
  const kind: i64 = sys.describeSystemOf(fd, system) < 0 ? 0n : system[0];
  const place = kind === 0x01021994n ? Place.Memory : kind === 0x794c7630n ? Place.Layers : NEAR.includes(kind) ? Place.Near : Place.Far;
  if (devices.length < 32) devices.push(status[0]), places.push(place);
  return place;
}

/** A file of a container. These cannot be asked not to wait, but what has just been read is still there. */
class Lately {
  /** From its beginning */
  read: int = 0;
  time: number = -Infinity;
  readonly device: i64 = status[0];
  readonly number: i64 = status[1];
  readonly changed: i64 = status[13];
  readonly exactly: i64 = status[14];
  readonly size: int = regularSize(0);

  constructor(readonly ticket: int) {}

  get isDescribed(): boolean {
    return this.number === status[1] && this.device === status[0] && this.changed === status[13] && this.exactly === status[14];
  }
}

const PLACES = 128;
const STAYS = 2000;
const TOO_LONG = 2;
const lately: (Lately | null)[] = new Array<Lately | null>(PLACES).fill(null);
let tickets = 0;
let ticket = 0;
let since: number = 0;

/** The file that has been described */
function isStillThere(): boolean {
  const it = lately[int(status[1] & 127n)];
  since = it === null ? 0 : performance.now();
  return it !== null && it.isDescribed && it.read >= it.size && since - it.time <= STAYS;
}

function expectReading(): void {
  const place = int(status[1] & 127n), it = lately[place];
  if (it !== null && it.isDescribed && (it.read >= 0 || performance.now() - it.time < 5 * STAYS)) return void (ticket = it.ticket);
  ticket = ++tickets * PLACES + place;
  lately[place] = new Lately(ticket);
}

/** For `wasRead`, after `AGAIN`. 0 if there is nothing to tell. */
export function takeTicket(): int {
  const it = ticket;
  ticket = 0;
  return it;
}

export function wasRead(ticket: int, from: int, count: int): void {
  const it = lately[ticket % PLACES];
  if (it === null || it.ticket !== ticket || from > it.read) return;
  const time = performance.now(), isOld = time - it.time > STAYS;
  if (isOld && from > 0) return;
  it.read = isOld ? count : Math.max(it.read, from + count);
  it.time = time;
}

const enum Way {
  Ask,
  Read,
  Leave,
}

/** To get at what is in the file that has been described. `hasRead` has to follow. */
function wayTo(fd: i32): Way {
  const place = placeOf(fd);
  since = 0;
  if (place !== Place.Layers) return place === Place.Memory ? Way.Read : Way.Ask;
  if (isStillThere()) return Way.Read;
  expectReading();
  return Way.Leave;
}

const used = new BigInt64Array(18);

/** Since the last time. The processor may just have been busy with others. */
function hasWaitedForDisk(): boolean {
  const blocks = used[11];
  return sys.usage(1, used) < 0 || used[11] !== blocks;
}

/** If it has taken long all the same, the file is let be for a while. */
function hasRead(count: int): void {
  const it = since === 0 ? null : lately[int(status[1] & 127n)];
  if (it === null) return;
  it.time = performance.now();
  const late = it.time - since - count / 1e6;
  if (late > 25 * TOO_LONG || (late > TOO_LONG && hasWaitedForDisk())) it.read = -1;
}

let hasBeenRefused = false;

/** From where it stands if `at` is negative */
export function readWithoutWaiting(fd: i32, into: Uint8Array, at: int): int {
  const asks = !hasBeenRefused || pretence.isOn, first = asks ? calls.readNumberWithoutWaiting(fd, into, at, 0, 8) : -95;
  if (first !== -95 && first !== -38) return first;
  const way = regularSize(sys.describeNumberBriefly(fd, status)) < 0 ? Way.Ask : wayTo(fd);
  hasBeenRefused ||= way !== Way.Ask;
  if (way === Way.Leave || (way === Way.Ask && asks)) return AGAIN;
  const n = way === Way.Ask ? calls.readNumberWithoutWaiting(fd, into, at, 0, 8) : at < 0 ? calls.readNumber(fd, into) : calls.readNumberAt(fd, into, at);
  if (way === Way.Read) hasRead(into.length);
  return n === -95 || n === -38 ? AGAIN : n;
}

/** To be read. `AGAIN` if that could take long */
export function openNearby(path: string): Descriptor | Errno {
  const found = openCached(path, false);
  if (typeof found === "number") return found;
  using probe = found;
  if (regularSize(calls.describe(probe, status)) < 0 || placeOf(probe.number) === Place.Far) return AGAIN;
  const opened = openCached(path, true);
  if (typeof opened !== "number") sys.setFlags(opened, 4, 0);
  return opened;
}

/** Nothing has to be written or taken away then. */
export function closesAtOnce(fd: i32): boolean {
  if (pretence.isOn || regularSize(sys.describeNumberBriefly(fd, status)) < 0 || status[2] === 0n) return false;
  return placeOf(fd) !== Place.Far && (sys.flagsOf(fd, 3) & 3) === 0;
}

const SYNC_OR_DIRECT = 0o4050000;

/** It only goes to memory for now. */
export function writesBriefly(fd: i32): boolean {
  if (regularSize(sys.describeNumberBriefly(fd, status)) < 0) return false;
  return placeOf(fd) !== Place.Far && (sys.flagsOf(fd, 3) & SYNC_OR_DIRECT) === 0;
}

function regularSize(result: int): int {
  if (result < 0) return result;
  return (status[3] & 0o170000n) === 0o100000n ? (Math.min(Math.max(Number(status[6]), 0), 2 ** 47) as int) : AGAIN;
}

/** `AGAIN` if it is no regular file, or if it would have to wait to find out and must not */
export function regularSizeAt(path: string, mayWait: boolean): int {
  if (mayWait) return regularSize(atPath(path, p => calls.describePath(HERE, p, status, 0)));
  const found = openCached(path, false);
  if (typeof found === "number") return found;
  using fd = found;
  return regularSize(calls.describe(fd, status));
}

/** Of the file that `regularSizeAt` has just looked at */
export function readRegular(path: string, at: int, count: int, mayWait: boolean): Uint8Array | Errno {
  const opened = mayWait ? open(path, 0o4000, 0) : openCached(path, true);
  if (typeof opened === "number") return opened;
  using fd = opened;
  if (mayWait) return fillFrom(fd, new Filling(count), at);
  const way = wayTo(fd.number);
  if (way === Way.Leave) return AGAIN;
  const all = fillFrom(fd, new Filling(count), at, way === Way.Read);
  hasRead(count);
  if (typeof all !== "number") return all;
  return all === -95 || all === -38 ? AGAIN : all;
}

export function readRegularText(path: string, at: int, count: int): string | int {
  const opened = open(path, 0o4000, 0);
  if (typeof opened === "number") return opened;
  using fd = opened;
  if (count > SCRATCH) return readUtf8(fd, at, count);
  const room = (scratch ??= new Uint8Array(SCRATCH));
  let n = 0;
  while (n < count) {
    const more = calls.readAt(fd, room.subarray(n, count), at + n);
    if (more === 0) break;
    if (more > 0) n += more;
    else if (more !== EINTR) return more;
  }
  return decoder.decode(room.subarray(0, n));
}

export const MOST_TEXT = 1 << 28;

/** Null if it has to be read in another way. It may be known how it begins. */
export function readText(fd: Descriptor, most: int, first: Uint8Array | null = null): string | null {
  const size = !pretence.isOn && isRegular(fd) ? sizeOf(fd) : 0;
  const text = size > 0 && size <= Math.min(most, MOST_TEXT) && hasRoomFor(size * 3) ? readUtf8(fd, 0, size, first) : 0;
  return typeof text === "string" && sizeOf(fd) === size ? text : null;
}

/** The bytes of a file and `zeros` more, as `mend` leaves them, which is not called if the file has changed meanwhile. Null if it has to be read in another way. */
export function readLatin1(path: string, zeros: u8, mend: (bytes: Uint8Array, size: int) => void): Latin1 | null {
  const opened = pretence.isOn ? EINVAL : open(path, 0, 0);
  if (typeof opened === "number") return null;
  using fd = opened;
  const size = isRegular(fd) ? (Math.min(Math.max(Number(status[6]), 0), MOST_TEXT) as int) : 0;
  if (size === 0 || size === MOST_TEXT || !hasRoomFor(size * 3)) return null;
  return Latin1.of(size + zeros, bytes => {
    if (readIntoText(fd, bytes.subarray(0, size + 1), 0) !== size) return;
    bytes[size] = 0;
    mend(bytes, size);
  });
}

/** What is short is only lent to `few`. `most` is less than 2 ** 31. If it is long, `instead` has the first try. */
export function readAll<R>(
  fd: Descriptor,
  most: int,
  few: (bytes: Uint8Array) => R,
  many: (bytes: Own<Uint8Array>) => R,
  instead: (first: Uint8Array) => R | null = () => null,
): R | Errno {
  let room = scratch;
  scratch = null;
  if (room === null) room = new Uint8Array(SCRATCH);
  const n = fill(fd, room);
  let result: R | Errno = Math.max(Math.min(n, -1), -4095);
  if (n >= 0 && n < room.length) {
    result = few(room.subarray(0, n));
  } else if (n >= 0) {
    const done = instead(room);
    if (done !== null) result = done;
    else {
      const all = rest(fd, room, most);
      result = typeof all === "number" ? all : many(all);
    }
  }
  scratch = room;
  return result;
}

export function writeAll(fd: Descriptor, bytes: Uint8Array): int {
  let n = 0;
  while (n < bytes.length) {
    const count = calls.write(fd, bytes.subarray(n));
    if (count === 0) break;
    if (count > 0) n += count;
    else if (count !== EINTR) return count;
  }
  return n;
}

/** To write over what is there is cheaper than to free it first. The name of the call that has failed depends on `fd`. */
export function openToReplace(path: string, flags: u32, mode: u32): Descriptor | Errno {
  return open(path, (flags & APPEND) === 0 ? flags & ~TRUNCATE : flags, mode);
}

export function replaceWith(fd: Descriptor, bytes: Uint8Array, flags: u32): int {
  if ((flags & APPEND) !== 0) return writeAll(fd, bytes);
  if (bytes.length >= WORTH_RESERVING) calls.reserve(fd, 0, 0, bytes.length);
  const n = writeAll(fd, bytes);
  if ((flags & TRUNCATE) !== 0) calls.resize(fd, n < 0 ? Math.max(int(calls.seek(fd.number, 0, 1)), 0) : n);
  return n;
}

function copyByHand(from: Descriptor, to: Descriptor): int {
  const room = new Uint8Array(65536);
  for (let total = 0; ; ) {
    const n = fill(from, room);
    const written = n > 0 ? writeAll(to, room.subarray(0, n)) : n;
    if (written <= 0) return written < 0 ? written : total;
    total += written;
  }
}

function copyWith(most: int, step: (count: usize) => int): int {
  let total = 0;
  while (total < most) {
    const n = step(Math.min(most - total, MOST_AT_ONCE));
    if (n === 0) break;
    if (n > 0) total += n;
    else if (n !== EINTR) return n;
  }
  return total;
}

let canClone = true;

/** From where each of them is. How many bytes. */
export function copyContents(from: Descriptor, to: Descriptor, most: int = 2 ** 47): int {
  const inKernel = copyWith(most, count => calls.copyRest(from, 0, to, 0, count, 0));
  if (inKernel > 0 || (inKernel < 0 && ![EXDEV, EINVAL, -38, -95, -9].includes(inKernel))) return inKernel;
  const sent = inKernel === 0 ? EINVAL : copyWith(most, count => calls.sendRest(to, from, 0, count));
  return sent === EINVAL || sent === -38 ? copyByHand(from, to) : sent;
}

export function copyFile(source: string, target: string, isExclusive: boolean, mustClone: boolean): int {
  const opened = open(source, 0, 0);
  if (typeof opened === "number") return opened;
  using from = opened;
  return copyFrom(from, target, isExclusive, mustClone);
}

export function copyFrom(from: Descriptor, target: string, isExclusive: boolean, mustClone: boolean): int {
  const mode = modeOf(from);
  if (mode < 0 || (mode & FORMAT) !== REGULAR) return mode < 0 ? mode : -95;
  const size = Math.min(Math.max(Number(status[6]), 0), 2 ** 47) as int;
  const made = open(target, isExclusive ? 0o301 : 0o101, mode & 0o7777);
  if (typeof made === "number") return made;
  using to = made;
  const cloned = canClone || mustClone ? calls.cloneFile(to, 0x40049409, from) : -1;
  if (mustClone && cloned < 0) atPath(target, p => calls.unlink(HERE, p, 0));
  if (mustClone || cloned === 0) return cloned < 0 ? cloned : calls.changeMode(to, mode & 0o7777);
  canClone = false;
  const n = size === 0 ? copyByHand(from, to) : copyContents(from, to, size);
  if (n >= 0) calls.resize(to, n);
  if (n >= 0) calls.changeMode(to, mode & 0o7777);
  return n;
}

export const enum Kind {
  Unknown = 0,
  Directory = 4,
  Link = 10,
}

let listing: Uint8Array | null = null;

function kindAt(directory: Descriptor, name: Uint8Array): u8 {
  const path = Path.ofBytes(name);
  return path === null || calls.describeAt(directory, path, status, 0x100) < 0 ? Kind.Unknown : (Number(status[3] & 0xffffn) >> 12) & 15;
}

/** Without `.` and `..`. The kind is `d_type`. */
export function eachEntry(directory: Descriptor, use: (name: Uint8Array, kind: u8) => void): int {
  let room = listing;
  listing = null;
  if (room === null) room = new Uint8Array(32768);
  let n = calls.entries(directory, room);
  for (; n > 0; n = calls.entries(directory, room)) {
    for (let at = 0; at + 19 < n; at += load16(room, at + 16)) {
      const name = room.subarray(at + 19, findStopByte(room, at + 19, 0, 0, 1));
      if (name.length > 2 || name[0] !== 46 || name[name.length - 1] !== 46) use(name, room[at + 18] || kindAt(directory, name));
    }
  }
  listing = room;
  return n;
}

export function textOf(name: Uint8Array): string {
  return spelling.isInBytes ? latin1(name) : (validUtf8(name) ?? decoder.decode(name));
}

export type Listing = {
  names: string[];
  kinds: u8[];
  /** For each name, which of `below` it is in */
  places: u32[];
  /** The directories that have been found. The first one has no name. */
  below: string[];
  /** How many of them have been looked at */
  listed: u32;
  error: int;
  failedAt: string;
};

function add(to: Listing, directory: Descriptor, place: u32, goesDown: boolean): int {
  const prefix = to.below[place] === "" ? "" : to.below[place] + "/";
  return eachEntry(directory, (bytes, kind) => {
    const name = textOf(bytes);
    to.names.push(name);
    to.kinds.push(kind);
    to.places.push(place);
    const fits = prefix.length + 2 * name.length < 4096;
    if (goesDown && fits && (kind === Kind.Directory || kind === Kind.Link)) to.below.push(prefix + name);
  });
}

const unlessSkipped = (result: int): int => (result === ENOENT || result === ENOTDIR || result === -1 ? 0 : result);

function addBelow(to: Listing, root: Descriptor, place: u32): int {
  const path = Path.of(to.below[place], spelling.isInBytes);
  if (path === null) return EINVAL;
  const opened = calls.openAt(root, path, DIRECTORY, 0);
  if (typeof opened === "number") return unlessSkipped(opened);
  using directory = opened;
  return unlessSkipped(add(to, directory, place, true));
}

function addAll(to: Listing, root: Descriptor, goesDown: boolean, most: int): void {
  for (; to.listed < to.below.length && to.listed < most; to.listed++) {
    const name = to.below[to.listed];
    to.error = name === "" ? add(to, root, to.listed, goesDown) : addBelow(to, root, to.listed);
    if (to.error === 0) continue;
    if (name !== "") to.failedAt += "/" + name;
    return;
  }
}

export function toList(path: string, below: Own<string[]>): Listing {
  return { names: [], kinds: [], places: [], below, listed: 0, error: 0, failedAt: path };
}

/** No more than `most` directories */
export function list(found: Listing, goesDown: boolean, most: int): void {
  const opened = open(found.failedAt, DIRECTORY, 0);
  if (typeof opened === "number") return void (found.error = opened);
  using root = opened;
  addAll(found, root, goesDown, most);
}

export function modeAt(path: string, follows: boolean): int {
  const result = atPath(path, p => calls.describePath(HERE, p, status, follows ? 0 : 0x100));
  return result < 0 ? result : Number(status[3] & 0xffffn) | 0;
}

export function isDirectory(mode: int): boolean {
  return mode >= 0 && (mode & FORMAT) === 0o40000;
}

/** How much of `path` names the first directory that it has made, or 0. */
export function makeAll(path: string, mode: u32): int {
  const make = (end: int): int => atPath(path.slice(0, end), p => calls.makeDirectory(HERE, p, mode));
  let result = make(path.length);
  if (result === EEXIST || result === EISDIR) return isDirectory(modeAt(path, true)) ? 0 : result;
  if (result !== ENOENT || path === "") return result < 0 ? result : path.length;
  let end: int = path.length;
  while (result === ENOENT && end > 0) {
    end = Math.max(path.lastIndexOf("/", end - 1), 0);
    if (end > 0) result = make(end);
  }
  if (result < 0 && result !== EEXIST && end > 0) return result;
  const first = end;
  while (end < path.length) {
    const next = path.indexOf("/", end + 1);
    end = next < 0 ? path.length : next;
    result = make(end);
    if (result < 0 && result !== EEXIST) return result;
  }
  return first;
}

function empty(directory: Descriptor, depth: int): int {
  const inner: Uint8Array[] = [];
  let result = 0;
  const listed = eachEntry(directory, (name, kind) => {
    if (kind === Kind.Directory) return void inner.push(name.slice());
    const path = Path.ofBytes(name);
    const removed = path === null ? EINVAL : calls.unlinkAt(directory, path, 0);
    if (removed < 0 && removed !== ENOENT) result = removed;
  });
  for (let i = 0; i < inner.length && result === 0; i++) {
    const path = Path.ofBytes(inner[i]);
    const removed = path === null ? EINVAL : removeAt(directory, path, depth + 1);
    if (removed !== ENOENT) result = removed;
  }
  return listed < 0 ? listed : result;
}

function removeAt(parent: Descriptor, path: Path, depth: int): int {
  if (depth > 2048) return -36;
  const opened = calls.openAt(parent, path, DIRECTORY | 0o400000, 0);
  if (typeof opened === "number") return opened;
  using directory = opened;
  const result = empty(directory, depth);
  return result < 0 ? result : calls.unlinkAt(parent, path, 0x200);
}

export function removeAll(path: string): int {
  return atPath(path, p => {
    const result = calls.unlink(HERE, p, 0);
    if (result !== EISDIR && result !== -1) return result;
    const opened = calls.open(HERE, p, DIRECTORY | 0o400000, 0);
    if (typeof opened === "number") return result;
    using directory = opened;
    const emptied = empty(directory, 0);
    return emptied < 0 ? emptied : calls.removeDirectory(HERE, p, 0x200);
  });
}

const resolved = new Uint8Array(4096);

export function realPath(path: string): string | Errno {
  const opened = open(path, 0o10000000, 0);
  if (typeof opened === "number") return opened;
  using fd = opened;
  const n = atPath("/proc/self/fd/" + fd.number, p => calls.readLink(HERE, p, resolved));
  if (n < 0 || n >= resolved.length) return n < 0 ? Math.max(n, -4095) : -36;
  const found = textOf(resolved.subarray(0, n));
  return found.endsWith(" (deleted)") && calls.describe(fd, status) === 0 && status[2] === 0n ? ENOENT : found;
}

export function readLink(path: string): string | Errno {
  const n = atPath(path, p => calls.readLink(HERE, p, resolved));
  return n < 0 ? Math.max(n, -4095) : n >= resolved.length ? -36 : textOf(resolved.subarray(0, n));
}
