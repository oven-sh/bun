"use on demand";
import { Buf, concat } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import {
  systemChangeMode,
  systemDirectoryInto,
  systemLink,
  systemLock,
  systemReadLinkAt,
  systemRename,
  systemSymlink,
  systemUnlink,
} from "../../../rust/calls.ts";
import { usizeOfInt } from "../../../rust/integers.ts";
import { untilNul } from "../../../rust/pointers.ts";
import { systemAccess, systemChangeDirectory, systemMakeDirectory, systemReadLink, systemRealPath } from "../../../rust/system.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { i64, int, letters } from "dough";
import { indexOfCharUsize } from "../../ahead.ts";
import { ERRNO } from "../core/ffi.ts";
import { LocalKey2 } from "../std/thread/local.ts";

let HANDED_ON_HERE: PerThread<Pinned<LocalKey2<Pinned<Vec<Pinned<Buf>>>>> | null> = null;
export function HANDED_ON(): Pinned<LocalKey2<Pinned<Vec<Pinned<Buf>>>>> {
  return (HANDED_ON_HERE ??= pinned(new LocalKey2<Pinned<Vec<Pinned<Buf>>>>(atFirst())));
}

export function chmod(path: Bytes, mode: u32): i32 {
  "use inline";
  return checked(systemChangeMode(HERE, path, mode, false)) | 0;
}

export function fchmodat(dir: i32, path: Bytes, mode: u32, flags: i32): i32 {
  "use inline";
  return checked(systemChangeMode(dir, path, mode, flags !== 0)) | 0;
}

export function flock(fd: i32, how: i32): i32 {
  "use inline";
  return checked(systemLock(fd, how)) | 0;
}

export function linkat(dir: i32, from: Bytes, toDir: i32, to: Bytes, flags: i32): i32 {
  "use inline";
  return checked(systemLink(dir, from, toDir, to, flags)) | 0;
}

export function mkdir(path: Bytes, mode: u32): i32 {
  "use inline";
  return checked(systemMakeDirectory(HERE, path, mode)) | 0;
}

export function readlinkat(dir: i32, path: Bytes, buf: Bytes, len: usize): int {
  "use inline";
  return checked(systemReadLinkAt(dir, path, buf.subarray(0, len)));
}

export function rename(from: Bytes, to: Bytes): i32 {
  "use inline";
  return checked(systemRename(HERE, from, HERE, to, 0)) | 0;
}

export function renameat(dir: i32, from: Bytes, toDir: i32, to: Bytes): i32 {
  "use inline";
  return checked(systemRename(dir, from, toDir, to, 0)) | 0;
}

export function symlink(target: Bytes, path: Bytes): i32 {
  "use inline";
  return checked(systemSymlink(target, HERE, path)) | 0;
}

export function symlinkat(target: Bytes, dir: i32, path: Bytes): i32 {
  "use inline";
  return checked(systemSymlink(target, dir, path)) | 0;
}

export function unlink(path: Bytes): i32 {
  "use inline";
  return checked(systemUnlink(HERE, path, 0)) | 0;
}

export function unlinkat(dir: i32, path: Bytes, flags: i32): i32 {
  "use inline";
  return checked(systemUnlink(dir, path, flags)) | 0;
}

const HERE: i32 = -100;

export class Pollfd implements Value {
  constructor(
    readonly fd: i32,
    readonly events: i16,
    readonly revents: i16,
  ) {}

  withRevents(value: i16): Pollfd {
    "use inline";
    return new Pollfd(this.fd, this.events, value);
  }

  static default(): Pollfd {
    return new Pollfd(0, 0, 0);
  }
}

export type Rusage = i64;

/** For when the program starts again */
export function setenv(name: Bytes | null, value: Bytes | null, given: i32): i32 {
  "use inline";
  const all = untilNul(name!);
  const nul = untilNul(value!);
  const localkey = HANDED_ON();
  localkey.value.push(concat(all, letters("="), nul));
  return 0;
}

export function checked(result: int): int {
  "use inline";
  if (result < 0) {
    const mine = ERRNO();
    mine.value = (0 - result) | 0;
  }
  return Math.max(result, -1);
}

export function strlen(s: Bytes): usize {
  return indexOfCharUsize(s, 0) ?? s.length;
}

export function access(path: Bytes, mode: i32): i32 {
  "use inline";
  return checked(systemAccess(-100, path, mode)) | 0;
}

export function readlink(path: Bytes, buf: Bytes, len: usize): int {
  "use inline";
  return checked(systemReadLink(path, buf.subarray(0, len)));
}

export function mkdirat(dir: i32, path: Bytes, mode: u32): i32 {
  "use inline";
  return checked(systemMakeDirectory(dir, path, mode)) | 0;
}

export function chdir(path: Bytes): i32 {
  return checked(systemChangeDirectory(path.subarray(0, strlen(path)))) | 0;
}

export function realpath(path: Bytes, resolved: Bytes): Bytes | null {
  const len = checked(systemRealPath(path, resolved));
  if (len < 0) return null;
  resolved[usizeOfInt(len)] = 0;
  return resolved;
}

function atFirst(): Vec<Pinned<Buf>> {
  return new Vec<Pinned<Buf>>();
}

export function getcwd(buf: Bytes, len: usize): Bytes | null {
  "use inline";
  if (checked(systemDirectoryInto(buf.subarray(0, len))) < 0) return null;
  return buf;
}
