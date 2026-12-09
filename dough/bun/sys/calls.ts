"use dough";
// The system calls for files, which a rehearsal answers itself
import { Descriptor, Filling, i64, load16, load64, Path, sys, wrapU64 } from "dough";
import type { Errno } from "dough";
import { hear, isEchoed, passOn } from "./echo.ts";
import * as P from "./pretence.ts";
import { pretence } from "./pretence.ts";
import type { Entry, Result } from "./pretence.ts";

type Here = -100;
type Opened = Descriptor | Errno;
const NO_FOLLOW = 0x100;

function about(place: string, use: (entry: Entry) => Result, ask: (path: Path) => Result): Result {
  const entry = P.entryAt(place);
  return entry === undefined ? ask(P.pathOf(place)) : entry === null ? -2 : use(entry);
}

function setMode(entry: Entry | null, mode: u32): Result {
  if (entry !== null) entry.mode = entry.kind | (mode & 0o7777);
  return 0;
}

export function open(at: Here, path: Path, flags: u32, mode: u32): Opened {
  return pretence.isOn ? P.open(P.placeOf(at, path, P.follows(flags)), flags, mode) : sys.open(at, path, flags, mode);
}

export function openAt(at: Descriptor, path: Path, flags: u32, mode: u32): Opened {
  return pretence.isOn ? P.open(P.placeOf(at.number, path, P.follows(flags)), flags, mode) : sys.openAt(at, path, flags, mode);
}

export function openHow(at: Here, path: Path, how: BigUint64Array, size: 24): Opened {
  return pretence.isOn ? -38 : sys.openHow(at, path, how, size);
}

export function openBelow(at: Descriptor, path: Path, how: BigUint64Array, size: 24): Opened {
  return pretence.isOn ? openAt(at, path, Number(how[0] & 0x7fffffffn) >>> 0, 0) : sys.openBelow(at, path, how, size);
}

export function duplicate(number: i32, command: 1030, least: i32): Opened {
  return pretence.isOn ? P.noted(sys.duplicate(number, command, least), P.handleOf(number)) : sys.duplicate(number, command, least);
}

export function read(fd: Descriptor, into: Uint8Array): Result {
  return P.pretended(fd.number)?.readInto(into, -1) ?? sys.read(fd, into);
}

export function readAt(fd: Descriptor, into: Uint8Array, position: int): Result {
  return P.pretended(fd.number)?.readInto(into, position) ?? sys.readAt(fd, into, position);
}

export function readNumber(fd: i32, into: Uint8Array): Result {
  return P.pretended(fd)?.readInto(into, -1) ?? sys.readNumber(fd, into);
}

/** The same for who waits for it */
export function readNow(fd: i32, into: Uint8Array): Result {
  return P.pretended(fd) !== null || !isEchoed(fd) ? readNumber(fd, into) : (hear(fd, into) ?? passOn(fd, into, readNumber(fd, into)));
}

export function readNumberAt(fd: i32, into: Uint8Array, position: int): Result {
  return P.pretended(fd)?.readInto(into, position) ?? sys.readNumberAt(fd, into, position);
}

export function readNumberWithoutWaiting(fd: i32, into: Uint8Array, position: int, high: 0, flags: 8): Result {
  return P.pretended(fd)?.readInto(into, position) ?? sys.readNumberWithoutWaiting(fd, into, position, high, flags);
}

/** As `Filling.read` */
export function fill(room: Filling, fd: Descriptor, at: int = -1, waits: boolean = true): int {
  const part = P.pretended(fd.number)?.read(room.room, at);
  if (part === undefined) return room.read(fd, at, waits);
  room.add(part);
  return part.length;
}

export function write(fd: Descriptor, bytes: Uint8Array): Result {
  return P.pretended(fd.number)?.write(bytes, -1) ?? sys.write(fd, bytes);
}

export function writeAt(fd: Descriptor, bytes: Uint8Array, position: int): Result {
  return P.pretended(fd.number)?.write(bytes, position) ?? sys.writeAt(fd, bytes, position);
}

export function writeWithoutWaiting(fd: Descriptor, bytes: Uint8Array, position: -1, high: 0, flags: 8): Result {
  return P.pretended(fd.number)?.write(bytes, -1) ?? sys.writeWithoutWaiting(fd, bytes, position, high, flags);
}

export function writeNumberWithoutWaiting(fd: i32, bytes: Uint8Array): Result {
  return P.pretended(fd)?.write(bytes, -1) ?? sys.writeNumberWithoutWaiting(fd, bytes, -1, 0, 8);
}

export function writeNumber(fd: i32, bytes: Uint8Array): Result {
  return P.pretended(fd)?.write(bytes, -1) ?? sys.writeNumber(fd, bytes);
}

export function isReal(fd: i32): boolean {
  return P.pretended(fd) === null;
}

export function writeNumberAt(fd: i32, bytes: Uint8Array, position: int): Result {
  return P.pretended(fd)?.write(bytes, position) ?? sys.writeNumberAt(fd, bytes, position);
}

export function seek(fd: i32, offset: int, whence: Int<0, 4>): i64 {
  const handle = P.pretended(fd);
  if (handle === null) return sys.seek(fd, offset, whence);
  handle.position = Math.max(offset + (whence === 0 ? 0 : whence === 1 ? handle.position : handle.entry!.size), 0);
  return i64(handle.position);
}

export function resize(fd: Descriptor, length: int): Result {
  return P.pretended(fd.number)?.entry!.resize(length) ?? sys.resize(fd, length);
}

export function reserve(fd: Descriptor, how: 0, position: int, length: int): Result {
  return pretence.isOn ? 0 : sys.reserve(fd, how, position, length);
}

export function expectInOrder(fd: Descriptor): void {
  if (!pretence.isOn) sys.expectInOrder(fd, 0, 0, 2);
}

export function flush(fd: Descriptor): Result {
  return pretence.isOn ? 0 : sys.flush(fd);
}

export function flushData(fd: i32): Result {
  return pretence.isOn ? 0 : sys.flushData(fd);
}

export function lock(fd: Descriptor, command: Int<36, 37>, range: BigInt64Array): Result {
  if (!pretence.isOn) return sys.lock(fd, command, range);
  if (command === 36) range[0] = 2n;
  return 0;
}

export function copyRest(from: Descriptor, position: 0, to: Descriptor, also: 0, count: usize, flags: 0): Result {
  return pretence.isOn ? -38 : sys.copyRest(from, position, to, also, count, flags);
}

export function sendRest(to: Descriptor, from: Descriptor, position: 0, count: usize): Result {
  return pretence.isOn ? -38 : sys.sendRest(to, from, position, count);
}

export function cloneFile(to: Descriptor, request: 0x40049409, from: Descriptor): Result {
  return pretence.isOn ? -95 : sys.cloneFile(to, request, from);
}

export function describe(fd: Descriptor, into: BigInt64Array): Result {
  return P.pretended(fd.number)?.entry!.describe(into) ?? sys.describe(fd, into);
}

export function describeSystem(fd: Descriptor, into: BigInt64Array): Result {
  return sys.describeSystem(fd, into);
}

export function describeNumber(fd: i32, nothing: Path, flags: 0x1000, wanted: 0xfff, into: BigInt64Array): Result {
  return P.pretended(fd)?.entry!.describeMore(into) ?? sys.describeNumber(fd, nothing, flags, wanted, into);
}

function describePlace(at: int, path: Path, into: BigInt64Array, flags: u32): Result {
  const ask = (whole: Path): Result => sys.describePath(-100, whole, into, flags);
  return about(P.placeOf(at, path, (flags & NO_FOLLOW) === 0), entry => entry.describe(into), ask);
}

export function describePath(at: Here, path: Path, into: BigInt64Array, flags: u32): Result {
  return pretence.isOn ? describePlace(at, path, into, flags) : sys.describePath(at, path, into, flags);
}

export function describeAt(at: Descriptor, path: Path, into: BigInt64Array, flags: u32): Result {
  return pretence.isOn ? describePlace(at.number, path, into, flags) : sys.describeAt(at, path, into, flags);
}

export function describeMore(at: Here, path: Path, flags: u32, wanted: 0xfff, into: BigInt64Array): Result {
  if (!pretence.isOn) return sys.describeMore(at, path, flags, wanted, into);
  const ask = (whole: Path): Result => sys.describeMore(at, whole, flags, wanted, into);
  return about(P.placeOf(at, path, (flags & NO_FOLLOW) === 0), entry => entry.describeMore(into), ask);
}

/** All that is there can be written. */
export function access(at: Here, path: Path, mode: u32): Result {
  return pretence.isOn
    ? about(
        P.placeOf(at, path),
        () => 0,
        whole => sys.access(at, whole, mode & ~2),
      )
    : sys.access(at, path, mode);
}

export function entries(fd: Descriptor, into: Uint8Array): Result {
  const end = P.handleOf(fd.number)?.list(into) ?? sys.entries(fd, into);
  if (end > into.length) return -5;
  // What only emulates the call can get it wrong.
  for (let at = 0, size = 0; at < end; at += size) {
    size = at + 19 < end ? load16(into, at + 16) : 0;
    if (size < 24 || at + size > end) return -5;
    const last = load64(into, at + size - 8) | (size < 27 ? 0xffffffn : 0n);
    if ((wrapU64(last - 0x0101010101010101n) & (last ^ 0x8080808080808080n) & 0x8080808080808080n) === 0n) return -5;
  }
  return end;
}

export function makeDirectory(at: Here, path: Path, mode: u32): Result {
  return pretence.isOn ? P.makeDirectory(P.placeOf(at, path, false), mode) : sys.makeDirectory(at, path, mode);
}

export function makeDirectoryAt(at: Descriptor, path: Path, mode: u32): Result {
  return pretence.isOn ? P.makeDirectory(P.placeOf(at.number, path, false), mode) : sys.makeDirectoryAt(at, path, mode);
}

export function unlink(at: Here, path: Path, flags: 0): Result {
  return pretence.isOn ? P.remove(P.placeOf(at, path, false), false) : sys.unlink(at, path, flags);
}

export function removeDirectory(at: Here, path: Path, flags: 0x200): Result {
  return pretence.isOn ? P.remove(P.placeOf(at, path, false), true) : sys.removeDirectory(at, path, flags);
}

export function unlinkAt(at: Descriptor, path: Path, flags: u32): Result {
  return pretence.isOn ? P.remove(P.placeOf(at.number, path, false), flags !== 0) : sys.unlinkAt(at, path, flags);
}

export function rename(at: Here, from: Path, also: Here, to: Path): Result {
  return pretence.isOn ? P.rename(P.placeOf(at, from, false), P.placeOf(also, to, false), true) : sys.rename(at, from, also, to);
}

export function renameAt(at: Descriptor, from: Path, also: Descriptor, to: Path, flags: u32): Result {
  if (!pretence.isOn) return sys.renameAt(at, from, also, to, flags);
  return P.rename(P.placeOf(at.number, from, false), P.placeOf(also.number, to, false), flags === 0);
}

export function symlinkAt(target: Path, at: Descriptor, path: Path): Result {
  return pretence.isOn ? P.symlink(target, P.placeOf(at.number, path, false)) : sys.symlinkAt(target, at, path);
}

export function readLink(at: Here, path: Path, into: Uint8Array): Result {
  return pretence.isOn ? P.readLink(P.placeOf(at, path, false), into) : sys.readLink(at, path, into);
}

export function readLinkAt(at: Descriptor, path: Path, into: Uint8Array): Result {
  return pretence.isOn ? P.readLink(P.placeOf(at.number, path, false), into) : sys.readLinkAt(at, path, into);
}

export function changeMode(fd: Descriptor, mode: u32): Result {
  return pretence.isOn ? setMode(P.pretended(fd.number)?.entry ?? null, mode) : sys.changeMode(fd, mode);
}

export function changeModeOf(fd: i32, mode: u32): Result {
  return pretence.isOn ? setMode(P.pretended(fd)?.entry ?? null, mode) : sys.changeModeOf(fd, mode);
}

export function changeOwnerOf(fd: i32, user: i32, group: i32): Result {
  return pretence.isOn ? 0 : sys.changeOwnerOf(fd, user, group);
}

export function changeTimesAt(at: Descriptor, path: Path, times: BigInt64Array): Result {
  return pretence.isOn ? P.change(P.placeOf(at.number, path), entry => void setTimes(entry, times)) : sys.changeTimesAt(at, path, times);
}

function setTimes(entry: Entry | null, times: BigInt64Array): Result {
  entry?.setTimes(Number(times[0]) * 1000 + Number(times[1]) / 1e6, Number(times[2]) * 1000 + Number(times[3]) / 1e6);
  return 0;
}

export function changeTimes(at: Here, path: Path, times: BigInt64Array, flags: u32): Result {
  if (!pretence.isOn) return sys.changeTimes(at, path, times, flags);
  return P.change(P.placeOf(at, path, flags === 0), entry => void setTimes(entry, times));
}

export function changeTimesOf(fd: i32, nowhere: 0, times: BigInt64Array, flags: 0): Result {
  return pretence.isOn ? setTimes(P.pretended(fd)?.entry ?? null, times) : sys.changeTimesOf(fd, nowhere, times, flags);
}

export function changeModeOfPath(at: Here, path: Path, mode: u32): Result {
  return pretence.isOn ? P.change(P.placeOf(at, path), entry => void setMode(entry, mode)) : sys.changeModeOfPath(at, path, mode);
}

export function changeOwner(at: Here, path: Path, user: u32, group: u32, flags: u32): Result {
  return pretence.isOn ? access(at, path, 0) : sys.changeOwner(at, path, user, group, flags);
}

export function flushNumber(fd: i32): Result {
  return pretence.isOn ? 0 : sys.flushNumber(fd);
}

export function resizeNumber(fd: i32, length: int): Result {
  return P.pretended(fd)?.entry!.resize(length) ?? sys.resizeNumber(fd, length);
}

export function resizeAt(path: Path, length: int): Result {
  return pretence.isOn ? P.change(P.placeOf(-100, path), entry => void entry.resize(length)) : sys.resizeAt(path, length);
}

export function link(at: Here, from: Path, also: Here, to: Path, flags: 0): Result {
  return pretence.isOn ? P.link(P.placeOf(at, from), P.placeOf(also, to, false)) : sys.link(at, from, also, to, flags);
}

export function symlink(target: Path, at: Here, path: Path): Result {
  return pretence.isOn ? P.symlink(target, P.placeOf(at, path, false)) : sys.symlink(target, at, path);
}
