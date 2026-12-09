"use on demand";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { caught } from "../../../rust/core.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { subarray } from "dough";
import { ThrownSysErrorError } from "../../ahead.ts";
import { BorrowedBuf } from "./io/borrowed-buf.ts";

export function appendBehind<R, U extends number>(
  v: Pinned<Vec<U>>,
  max: usize,
  fill: (a: Lasting<U[]>, b: Pinned<BorrowedBuf<U, Lasting<U[]>>>) => R,
): R {
  const len = v.length;
  v.lengthen(max, 0 as U);
  const items = subarray(v.room, 0, len);
  const spare = subarray(v.room, len, v.length);
  const buf = pinned(new BorrowedBuf<U, Lasting<U[]>>(spare, 0));
  const result = fill(items, buf);
  v.truncate(len + buf.filled);
  return result;
}

export function appendBehind_U32UnitFn(
  v: Pinned<Vec<u32>>,
  max: usize,
  fill: (a: Lasting<u32[]>, b: Pinned<BorrowedBuf<u32, Lasting<u32[]>>>) => void,
): void {
  const len = v.length;
  v.lengthen(max, 0);
  const items = subarray(v.room, 0, len);
  const spare = subarray(v.room, len, v.length);
  const buf = pinned(new BorrowedBuf<u32, Lasting<u32[]>>(spare, 0));
  fill(items, buf);
  v.truncate(len + buf.filled);
}

export function appendBehind2<R>(v: Pinned<Buf>, max: usize, fill: (a: Bytes, b: Pinned<BorrowedBuf<u8, Bytes>>) => R): R {
  const len = v.length;
  v.lengthen(max);
  const items = v.room.subarray(0, len);
  const spare = v.room.subarray(len, v.length);
  const buf = pinned(new BorrowedBuf<u8, Bytes>(spare, 0));
  const result = fill(items, buf);
  v.truncate(len + buf.filled);
  return result;
}

export function appendBehind_U8ResultUsizeSysErrorErrorFn(
  v: Pinned<Buf>,
  max: usize,
  fill: (a: Bytes, b: Pinned<BorrowedBuf<u8, Bytes>>) => usize,
): usize {
  const len = v.length;
  v.lengthen(max);
  const items = v.room.subarray(0, len);
  const spare = v.room.subarray(len, v.length);
  const buf = pinned(new BorrowedBuf<u8, Bytes>(spare, 0));
  const result = caught(() => fill(items, buf), ThrownSysErrorError);
  v.truncate(len + buf.filled);
  if (result instanceof ThrownSysErrorError) throw result;
  return result;
}

export function appendBehind_U8UnitFn(v: Pinned<Buf>, max: usize, fill: (a: Bytes, b: Pinned<BorrowedBuf<u8, Bytes>>) => void): void {
  const len = v.length;
  v.lengthen(max);
  const items = v.room.subarray(0, len);
  const spare = v.room.subarray(len, v.length);
  const buf = pinned(new BorrowedBuf<u8, Bytes>(spare, 0));
  fill(items, buf);
  v.truncate(len + buf.filled);
}
