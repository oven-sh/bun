"use dough";
import { Descriptor, i64 } from "dough";
import * as sys from "../sys/calls.ts";

export const enum Lock {
  Read,
  Write,
  None,
}

const EINTR = -4;
const range = new BigInt64Array(4);

/** These belong to the descriptor, so they keep connections of one process apart too. */
function control(fd: Descriptor, command: 36 | 37, how: Lock, start: int, length: int): int {
  for (;;) {
    range[0] = i64(how);
    range[1] = i64(start);
    range[2] = i64(length);
    range[3] = 0n;
    const result = sys.lock(fd, command, range);
    if (result !== EINTR) return result;
  }
}

export function setLock(fd: Descriptor, how: Lock, start: int, length: int): int {
  return control(fd, 37, how, start, length);
}

/** What somebody else has there, or an error. */
export function lockOfOthers(fd: Descriptor, start: int, length: int): int {
  const result = control(fd, 36, Lock.Write, start, length);
  return result < 0 ? result : Number(range[0] & 3n) | 0;
}

export function isTaken(result: int): boolean {
  return result === -11 || result === -13 || result === -16 || result === -37 || result === -110;
}

/** The number of bytes, or an error. */
export function readAll(fd: Descriptor, into: Uint8Array, at: int): int {
  let done: usize = 0;
  while (done < into.length) {
    const count = sys.readAt(fd, into.subarray(done), at + done);
    if (count === 0) break;
    if (count > 0) done += count;
    else if (count !== EINTR) return count;
  }
  return done;
}

export function writeAll(fd: Descriptor, from: Uint8Array, at: int): int {
  let done: usize = 0;
  while (done < from.length) {
    const count = sys.writeAt(fd, from.subarray(done), at + done);
    if (count === 0) break;
    if (count > 0) done += count;
    else if (count !== EINTR) return count;
  }
  return done;
}
