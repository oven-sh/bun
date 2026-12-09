// System calls on numbers. Only what goes by its number can be closed. A negative result is an error number.
import { brief, check, Descriptor, getenv, i64, int, isWithThreads, latin1, load64, Path, pathOfProgram, sys, u64, withUtf8, wrapU64 } from "dough";
import type { Errno } from "dough";
import { readlinkSync } from "node:fs";
import { isatty } from "node:tty";
import { raiseDoubts } from "../sys/doubts.ts";
import { fillBySystem } from "../sys/entropy.ts";
import { exactDirectory, exactly, exactVariables, isInexact } from "../sys/exact.ts";
import { bytesOf, display, kept } from "./bytes.ts";
import type { Bytes } from "./bytes.ts";
import { unreachable } from "./core.ts";
import { changing, describeStore, forgetWhatWasSeen, Seen, wasSeen } from "./foreseen.ts";
import { untilNul } from "./pointers.ts";
import { vecOf } from "./vec.ts";
import type { Vec } from "./vec.ts";
import { meanwhile, noteBytes } from "./threads.ts";

const HERE = -100;
const ENOENT = 2;
const EBADF = 9;
const EINVAL = 22;
const ENAMETOOLONG = 36;
const ELOOP = 40;
const O_CREAT = 64;
const O_DIRECTORY = 0o200000;
const O_CLOEXEC = 0o2000000;
const O_PATH = 0o10000000;
const PATH_MAX = 4096;
const MOST_LINKS = 40;

let described: PerThread<Lasting<BigInt64Array> | null> = null;
const status = (): Lasting<BigInt64Array> => (described ??= new BigInt64Array(18));
const isStandard = (fd: i32): boolean => fd >= 0 && fd <= 2;
export const utf8 = (text: string): Bytes => kept(withUtf8(text, bytes => bytes.slice()));

export const pathOf = (bytes: Bytes): Path | null => Path.ofBytes(untilNul(bytes));

/** The system does not look at the directory of an absolute path. */
export const isHere = (dir: i32, name: Bytes): boolean => dir === HERE || (dir < 0 && name.length > 0 && name[0] === 47);

function lendCopy(number: i32, use: (fd: Descriptor) => int): int {
  "use alone";
  "use among threads";
  const made = number < 0 ? -EBADF : sys.duplicate(number, 1030, 3);
  if (typeof made === "number") return made;
  using copy = made;
  return use(copy);
}

export function lend(number: i32, use: (fd: Descriptor) => int): int {
  const result = Descriptor.lend(number, use);
  return result !== -EBADF || Descriptor.isNumbered(number) ? result : lendCopy(number, use);
}

export function systemOpen(dir: i32, name: Bytes, flags: i32, mode: u32): i32 {
  const path = pathOf(name);
  if (path === null) return -EINVAL;
  if ((flags & O_CREAT) !== 0) forgetWhatWasSeen();
  return isHere(dir, name) ? numbered(sys.open(HERE, path, flags >>> 0, mode)) : lend(dir, at => numbered(sys.openAt(at, path, flags >>> 0, mode))) | 0;
}

/** From now on it goes by its number. */
export function numbered(made: Own<Descriptor | Errno>): i32 {
  return made instanceof Descriptor ? made.toNumber() : made;
}

/** It does not go by its number any longer. */
export const released = (number: i32): Descriptor | Errno => (Descriptor.isNumbered(number) ? Descriptor.fromNumber(number) : Descriptor.adopt(number));

const isHandedOver = (number: i32): boolean => !Descriptor.isOwned(number) && process.argv.includes("--aot-checked=" + number);

export const systemClose = (number: i32): i32 => (isHandedOver(number) ? Descriptor.closeUnowned(number) : Descriptor.close(number)) | 0;

let toRead: PerThread<Bytes | null> = null;

/** For the beginning of a file, which is copied at once */
export const roomToRead = (): Bytes => (toRead ??= new Uint8Array(16384));

export function systemRead(number: i32, into: Bytes, position: int): int {
  const count = readFrom(number, into, position);
  noteBytes(count);
  return count;
}

function readFrom(number: i32, into: Bytes, position: int): int {
  return isStandard(number) && position < 0 ? sys.readNumber(number, into) : lend(number, fd => (position < 0 ? sys.read(fd, into) : sys.readAt(fd, into, position)));
}

export function systemWrite(number: i32, bytes: Bytes, position: int): int {
  return isStandard(number) && position < 0 ? sys.writeNumber(number, bytes) : lend(number, fd => (position < 0 ? sys.write(fd, bytes) : sys.writeAt(fd, bytes, position)));
}

export function systemDescribe(dir: i32, name: Bytes | null, flags: i32): i32 {
  if (name === null) return lend(dir, at => sys.describe(at, status())) | 0;
  if (flags === 0 && dir === HERE && wasSeen(Seen.Store, name) !== null) return describeStore(status()), 0;
  const path = pathOf(name);
  if (path === null) return -EINVAL;
  return isHere(dir, name) ? sys.describePath(HERE, path, status(), flags >>> 0) : lend(dir, at => sys.describeAt(at, path, status(), flags >>> 0)) | 0;
}

export const systemDescribed = (word: usize): i64 => status()[word];

export function systemAccess(dir: i32, name: Bytes, mode: i32): i32 {
  if (mode === 0 && dir === HERE && wasSeen(Seen.File, name) !== null) return 0;
  const path = pathOf(name);
  if (path === null) return -EINVAL;
  return isHere(dir, name) ? sys.access(HERE, path, mode >>> 0) : lend(dir, at => sys.accessAt(at, path, mode >>> 0)) | 0;
}

export const systemEntries = (number: i32, into: Bytes): int => lend(number, fd => sys.entries(fd, into));

export function systemReadLink(name: Bytes, into: Bytes): int {
  const seen = wasSeen(Seen.Link, name);
  if (seen !== null && seen.length <= into.length) return into.set(seen), seen.length;
  const path = pathOf(name);
  return path === null ? -EINVAL : sys.readLink(HERE, path, into);
}

export function systemMakeDirectory(dir: i32, name: Bytes, mode: u32): i32 {
  const path = pathOf(name);
  if (path === null) return -EINVAL;
  return changing(isHere(dir, name) ? sys.makeDirectory(HERE, path, mode) : lend(dir, at => sys.makeDirectoryAt(at, path, mode))) | 0;
}

export const systemSeek = (fd: i32, offset: i64, whence: i32): i64 =>
  !Descriptor.isNumbered(fd) || whence < 0 || whence > 4 ? i64(-EBADF) : sys.seek(fd, int(offset), whence);

/** Empty if it is gone */
export function systemDirectory(): Bytes {
  const found = process.cwd();
  if (isInexact(found)) return exactDirectory();
  try {
    return utf8(found === "/" && readlinkSync("/proc/self/cwd") !== "/" ? "" : found);
  } catch {
    return utf8(found);
  }
}

export const systemArguments = (): Pinned<Vec<Bytes>> => vecOf<Bytes>(exactly(process.argv.slice(1), "/proc/self/cmdline").map(bytesOf));

/** The rows in the upper half */
export function systemTerminalSize(fd: i32): int {
  const stream = fd === 1 ? process.stdout : process.stderr;
  return fd !== 1 && fd !== 2 ? -EINVAL : (stream.rows ?? -1) * 65536 + (stream.columns ?? 0);
}

export const systemIsTerminal = (fd: i32): boolean => isatty(fd);
export const systemProgram = (): Bytes => utf8(pathOfProgram());

function changeTo(path: string): i32 {
  try {
    process.chdir(path);
    return 0;
  } catch (e) {
    return (e as SystemError).errno | 0;
  }
}

export function systemChangeDirectory(name: Bytes): i32 {
  forgetWhatWasSeen();
  if (!isInexact(display(name))) return changeTo(display(name));
  const fd = systemOpen(HERE, name, O_PATH | O_DIRECTORY | O_CLOEXEC, 0);
  if (fd < 0) return fd;
  const result = changeTo(brief(() => "/proc/self/fd/" + fd));
  systemClose(fd);
  return result;
}

export function systemRealPath(name: Bytes, into: Bytes): int {
  const given = latin1(untilNul(name)), link = new Uint8Array(PATH_MAX);
  if (given.length === 0 || given.length >= PATH_MAX) return given.length === 0 ? -ENOENT : -ENAMETOOLONG;
  const todo = given.split("/").reverse();
  let done = given.startsWith("/") ? "" : latin1(systemDirectory()), isDirectory = true, links = 0;
  if (done === "" && !given.startsWith("/")) return -ENOENT;
  if (done === "/") done = "";
  while (todo.length > 0) {
    const part = todo.pop()!, isName = part !== "" && part !== "." && part !== "..", before = done;
    if (!isName && isDirectory) {
      if (part === "..") done = done.slice(0, Math.max(done.lastIndexOf("/"), 0));
      continue;
    }
    const next = brief(() => before + "/" + (isName ? part : "")), length = sys.readLink(HERE, Path.of(next, true)!, link);
    if (length < 0 && length !== -EINVAL) return length;
    isDirectory = !isName || length >= 0;
    if (!isName) todo.push(part);
    else if (length < 0) done = next;
    else if (++links > MOST_LINKS) return -ELOOP;
    else {
      if (link[0] === 47) done = "";
      for (const it of latin1(link.subarray(0, length)).split("/").reverse()) todo.push(it);
    }
  }
  const found = bytesOf(done === "" ? "/" : done);
  if (found.length >= into.length) return -ENAMETOOLONG;
  into.set(found);
  return found.length;
}

export const systemEnvironment = (): Pinned<Vec<Bytes>> => vecOf<Bytes>(exactVariables().map(entry => bytesOf(brief(() => entry + "\0"))));

export function systemVariable(name: Bytes): Bytes | null {
  const value = getenv(display(name));
  if (value === undefined || !isInexact(value)) return value === undefined ? null : utf8(value);
  const start = brief(() => latin1(name) + "="), exact = exactVariables().find(entry => entry.startsWith(start));
  return exact === undefined ? utf8(value) : bytesOf(exact.slice(start.length));
}

export const systemExit = (code: u32): never => process.exit(code);
export const nanoseconds = (isMonotonic: boolean): u64 =>
  u64(Math.trunc(isMonotonic ? performance.now() * 1000 : Date.now() * 1000)) * 1000n;

function askForRandom(): u64 {
  const bytes = new Uint8Array(8);
  return fillBySystem(bytes) ? load64(bytes, 0) : nanoseconds(false) ^ (u64(sys.processNumber() >>> 0) << 32n) ^ (nanoseconds(true) << 20n);
}

let drawn: PerThread<u64> = 0n;

/** No image is made among threads. The clock tells copies of the process apart. */
export function random64(): u64 {
  if (!isWithThreads()) return askForRandom();
  drawn = wrapU64((drawn === 0n ? askForRandom() : drawn) + 0x9e3779b97f4a7c15n + nanoseconds(true));
  const once = wrapU64((drawn ^ (drawn >> 30n)) * 0xbf58476d1ce4e5b9n), twice = wrapU64((once ^ (once >> 27n)) * 0x94d049bb133111ebn);
  return twice ^ (twice >> 31n);
}

export class Absent {}

export function absent(what: string): never {
  throw new Error("This build does not have " + what);
}

export const events = {
  runUntil: (isDone: () => boolean): void => check(isDone()),
  runOnce: (): void => {},
  runSoon: (task: Own<() => void>): void => {},
};
export const runOnce = (): void => meanwhile(() => events.runOnce());
export const runUntil = (isDone: () => boolean): void => meanwhile(() => events.runUntil(isDone));
export const runSoon = (task: Own<() => void>): void => events.runSoon(task);

export const doubtResolutions = (): void => raiseDoubts();
