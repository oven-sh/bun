// Made by tools/from-rust/bun.sh.
import { i64, wrapI64, wrapU64 } from "dough";
import { NOTHING } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { moveDown } from "../highway/lanes.ts";
import type { D } from "../highway/lanes.ts";
import { Buf } from "../rust/buf.ts";
import { pinned } from "../rust/vec.ts";
import { usizeOf } from "../rust/integers.ts";
import { BACK, MAX_BATCH, MAX_MATCH_LEN, MAX_OVERRUN, MIN_MATCH_LEN, WINDOW_WINDOW_START } from "./constants.ts";
import { WindowWindow } from "./records-3.ts";
import { windowClear } from "./encoders-bun-deflate-encoder.ts";

export function windowWindowDefault(cpu: D): Pinned<WindowWindow> {
  return pinned(new WindowWindow(new Buf(), 0, 0, 0, 0, 0n, 0, 0));
}

export function newWindowWindow(cpu: D, bits: u8): Pinned<WindowWindow> {
  const this_ = pinned(new WindowWindow(new Buf(), (1 << bits) >>> 0, MAX_MATCH_LEN + MIN_MATCH_LEN + 1, 0, 0, 0n, 0, 0));
  windowClear(cpu, this_);
  return this_;
}

/** The input ends no later. */
export function windowWindowLimit(cpu: D, windowWindow: Pinned<WindowWindow>): u32 {
  return (((((WINDOW_WINDOW_START + windowWindow.size) >>> 0) + Math.max(windowWindow.size, MAX_BATCH)) >>> 0) + 2 * MAX_OVERRUN) >>> 0;
}

/** To be filled with the next `len` bytes of input, for which there is room. */
export function windowWindowExtend(cpu: D, windowWindow: Pinned<WindowWindow>, len: usize): Bytes {
  const start = windowWindow.end;
  windowWindow.end = (windowWindow.end + (len >>> 0)) >>> 0;
  if (windowWindow.bytes.length < start + len + BACK) windowWindow.bytes.resize(start + len + BACK, 0);
  const to = start + len;
  return start <= to && to <= windowWindow.bytes.length ? windowWindow.bytes.room.subarray(start, to) : NOTHING;
}

/** Drops the first `len` bytes, which are in front of the position. */
export function windowWindowSlide(cpu: D, windowWindow: Pinned<WindowWindow>, len: u32): void {
  if (32896 <= windowWindow.end && windowWindow.end <= windowWindow.bytes.length) {
    const input: Bytes = windowWindow.bytes.room.subarray(32896, windowWindow.end);
    moveDown(cpu, input, len);
  }
  windowWindow.position = (windowWindow.position - len) >>> 0;
  windowWindow.end = (windowWindow.end - len) >>> 0;
  windowWindow.blockStart = wrapI64(windowWindow.blockStart - i64(len));
  windowWindow.hashed = Math.max(Math.max(windowWindow.hashed - len, 0), WINDOW_WINDOW_START);
  windowWindow.stamp = (windowWindow.stamp + len) >>> 0;
}

/** If not, it has for what the parser wants once it has dropped what is too far. */
export function windowWindowHasRoomForBatch(cpu: D, windowWindow: Pinned<WindowWindow>): boolean {
  return (windowWindow.position + (MAX_BATCH + MAX_OVERRUN)) >>> 0 <= windowWindowLimit(cpu, windowWindow);
}

/** What the block covers up to `end`, unless some of it is gone. */
export function windowWindowBlock(cpu: D, windowWindow: Pinned<WindowWindow>, end: u32): Bytes | null {
  if (!(windowWindow.blockStart >= 0n)) return null;
  const start = usizeOf(wrapU64(windowWindow.blockStart));
  let x: Bytes | null;
  if (start <= end && end <= windowWindow.bytes.length) {
    x = start >= 32896 ? windowWindow.bytes.room.subarray(start, end) : null;
  } else {
    x = null;
  }
  return x;
}
