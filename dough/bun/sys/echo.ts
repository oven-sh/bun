"use dough";
// What a program reads from others is passed on to its shadow, which is behind it
import { Descriptor, load32, Path, sleep, store32, sys } from "dough";

const MOST = 2 ** 28;
/** In ms */
const PATIENCE = 2000;
const OUT_OF_THE_WAY = 56;
const status = new BigInt64Array(18);

class End {
  constructor(public fd: Descriptor | null) {}

  close(): void {
    const fd = this.fd;
    this.fd = null;
    fd?.[Symbol.dispose]();
  }
}

let written = new End(null);
let read = new End(null);
let at = 0;

/** The shadow has gone another way than the program. */
export const LOST = -4095;
type Result = Int<-4095, 2147483647>;

function open(path: string, flags: u32): Descriptor | null {
  const opened = sys.open(-100, Path.of(path)!, flags, 0o600);
  if (typeof opened === "number") return null;
  using file = opened;
  const fd = sys.duplicate(file.number, 1030, OUT_OF_THE_WAY);
  return typeof fd === "number" ? null : fd;
}

/** By way of a new file, whose name is not needed afterwards, unless it is on. The number is for the shadow to keep. */
export function prepareEcho(path: string): i32 {
  if (written.fd !== null && read.fd !== null) return read.fd!.number;
  written = new End(open(path, 0o2000301));
  read = new End(open(path, 0o2000000));
  at = 0;
  return read.fd?.number ?? -1;
}

/** In the shadow */
export function beginToHear(): void {
  written.close();
}

export function endEcho(): void {
  written.close();
  read.close();
}

let reads = 0;
let hasHeard = false;

/** As far as a look now and then can tell */
export function hasHeardOthers(): boolean {
  return hasHeard;
}

export function isEchoed(fd: i32): boolean {
  const isOn = written.fd !== null || read.fd !== null;
  if (!isOn && (hasHeard || (reads = (reads + 1) & 63) !== 1)) return false;
  const isFromOthers = sys.describeNumberBriefly(fd, status) === 0 && (status[3] & 0o170000n) !== 0o100000n;
  hasHeard ||= isFromOthers && (status[3] & 0o170000n) !== 0o20000n;
  return isOn && isFromOthers;
}

function isFilled(part: Uint8Array): boolean {
  for (let waited = 0; part.length > 0 && sys.readAt(read.fd!, part, at) < part.length; waited++) {
    if (waited === PATIENCE) return false;
    sleep(1);
  }
  at += part.length;
  return true;
}

/** Null in the program */
export function hear(fd: i32, into: Uint8Array): Result | null {
  if (written.fd !== null) return null;
  const head = new Uint8Array(8);
  if (!isFilled(head) || load32(head, 0) !== fd) return LOST;
  const result = load32(head, 4) | 0;
  return result > LOST && result <= into.length && isFilled(into.subarray(0, Math.max(result, 0))) ? result : LOST;
}

export function passOn(fd: i32, bytes: Uint8Array, result: Result): Result {
  const all = new Uint8Array(8 + Math.max(result, 0));
  store32(all, 0, fd >>> 0);
  store32(all, 4, result >>> 0);
  all.set(bytes.subarray(0, all.length - 8), 8);
  if ((at += all.length) > MOST || sys.write(written.fd!, all) !== all.length) endEcho();
  return result;
}
