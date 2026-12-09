"use dough";
// From blob/copy_file.rs
import { sys } from "dough";
import type { Descriptor, Errno } from "dough";
import * as calls from "./calls.ts";
import * as Disk from "./disk.ts";
import type { Errand } from "./errands.ts";

export const IS_DIRECTORY = -5001;
export const IS_IRREGULAR = -5002;
export const UNLIMITED = 4503599627370495;
const WORTH_RESERVING = 2048 * 1024;
const MOST_AT_ONCE = 0x7ffff000;

/** What `facts` holds. A number that is negative leaves it to the path. */
export const enum Fact {
  From,
  To,
  SetsMode,
  IsToPipe,
  IsToFile,
  IsByHand,
}

const enum Format {
  Pipe = 0o010000,
  Character = 0o020000,
  Directory = 0o040000,
  Regular = 0o100000,
  Socket = 0o140000,
}

function waitFor(fd: Descriptor, events: u8): void {
  sys.pollNumbers(new Int32Array([fd.number, events]), -1);
}

function byHand(e: Errand, from: Descriptor, to: Descriptor, most: int): int {
  const room = new Uint8Array(65536);
  let total = 0;
  calls.expectInOrder(from);
  while (total < most) {
    const n = calls.read(from, room.subarray(0, Math.min(most - total, room.length)));
    if (n === Disk.AGAIN) waitFor(from, 1);
    if (n === Disk.AGAIN || n === -4) continue;
    if (n <= 0) return (e.call = "read"), n < 0 ? n : total;
    for (let done = 0; done < n; ) {
      const written = calls.write(to, room.subarray(done, n));
      if (written === Disk.AGAIN) waitFor(to, 4);
      if (written === Disk.AGAIN || written === -4) continue;
      if (written <= 0) return (e.call = "write"), written < 0 ? written : total + done;
      done += written;
    }
    total += n;
  }
  return total;
}

function inKernel(e: Errand, from: Descriptor, to: Descriptor, most: int, isBetweenFiles: boolean): int {
  let copied = 0;
  e.call = isBetweenFiles ? "copy_file_range" : "sendfile";
  while (e.facts[Fact.IsByHand] === 0n) {
    const count = most === UNLIMITED ? 65536 : Math.min(most - copied, MOST_AT_ONCE);
    const n = isBetweenFiles ? calls.copyRest(from, 0, to, 0, count, 0) : calls.sendRest(to, from, 0, count);
    if (n > 0) copied += n;
    if (n === 0 || copied >= most) return copied;
    if (n === -38 || n === -18 || n === -95 || n === Disk.AGAIN || (n === -22 && copied === 0)) break;
    if (n < 0 && n !== -4) return n;
  }
  const rest = byHand(e, from, to, most - copied);
  if (rest >= 0 && e.facts[Fact.To] < 0n) calls.resize(to, copied + rest);
  return rest < 0 ? rest : copied + rest;
}

function between(e: Errand, from: Descriptor, to: Descriptor): int {
  const status = new BigInt64Array(18);
  const described = calls.describe(from, status);
  e.call = "fstat";
  if (described < 0) return described;
  const format = Number(status[3] & 0o170000n);
  const size = Math.min(Number(status[6]), UNLIMITED) as int;
  if (format === Format.Directory) return IS_DIRECTORY;
  let most = e.count;
  if (size > 0 && format === Format.Regular) {
    most = Math.max(Math.min(size, most) - e.at, 0);
    if (most === 0) return 0;
    if (e.facts[Fact.To] < 0n && most > WORTH_RESERVING) calls.reserve(to, 0, 0, most);
  }
  if (format === Format.Pipe && e.facts[Fact.IsToPipe] !== 0n) return byHand(e, from, to, most || UNLIMITED);
  if (format !== Format.Regular && format !== Format.Character && format !== Format.Socket) return IS_IRREGULAR;
  return inKernel(e, from, to, most || UNLIMITED, format === Format.Regular && e.facts[Fact.IsToFile] !== 0n);
}

function opened(number: i64, path: string, flags: u32, mode: u32): Descriptor | Errno {
  return number < 0n ? Disk.open(path, flags, mode) : calls.duplicate(Number(number & 0x7fffffffn) | 0, 1030, 3);
}

/** From `path` to `other`. `at` and `count` are the offset and the size of the target. */
export function copyBlob(e: Errand): int {
  const source = opened(e.facts[Fact.From], e.path, 0, 0);
  if (typeof source === "number") return (e.call = e.facts[Fact.From] < 0n ? "open" : "fstat"), source;
  using from = source;
  const target = opened(e.facts[Fact.To], e.other, 0o1101, e.mode);
  if (typeof target === "number") {
    e.call = e.facts[Fact.To] < 0n ? "open" : "copy_file_range";
    e.how = 1;
    return target;
  }
  using to = target;
  const copied = between(e, from, to);
  const changed = copied >= 0 && e.facts[Fact.SetsMode] !== 0n ? calls.changeMode(to, e.mode) : 0;
  if (changed < 0) e.call = "fchmod";
  return changed < 0 ? changed : copied;
}
