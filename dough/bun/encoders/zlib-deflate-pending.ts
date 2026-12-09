// Made by tools/from-rust/bun.sh.
import { bitOf, int, store64, u64, wrapU64 } from "dough";
import { Ref, USIZE_MAX, wrappingSub } from "../rust/core.ts";
import { NOTHING } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import type { D } from "../highway/lanes.ts";
import { bytesOf64 } from "../rust/buf.ts";
import { divCeil } from "../rust/integers.ts";
import { END_OF_BLOCK, PENDING_START, STATIC, STORED } from "./constants.ts";
import { BorrowedBufU8, DeflateBits } from "./records.ts";
import { Pending, ThrownZlibErrorError, ZlibErrorErrorKind } from "./records-3.ts";
import { deflateBitsDefault } from "./highway-deflate.ts";
import { staticLitlenCodeword } from "./deflate-format.ts";
import { borrowedCursorAppend_U8 } from "./encoders-core-io.ts";
import { appendWith_U8BoolFn } from "./encoders-bun-core-vec.ts";

export function pendingClear(cpu: D, pending: Pinned<Pending>): void {
  pending.bytes.length = 0;
  const next = deflateBitsDefault(cpu);
  pending.start = 0;
  pending.bits = next;
  pending.result = true as true | ThrownZlibErrorError;
}

/** As far as there is room. */
export function pendingHandOut(cpu: D, pending: Pinned<Pending>, out: Pinned<BorrowedBufU8>): void {
  const bytes: Bytes = pending.start <= pending.bytes.length ? pending.bytes.room.subarray(pending.start, pending.bytes.length) : NOTHING;
  const to = out.buf.length - out.filled;
  const bytes2: Bytes = to <= bytes.length ? bytes.subarray(0, to) : bytes;
  borrowedCursorAppend_U8(cpu, out, bytes2);
  pending.start += bytes2.length;
}

export function pendingTryReserve(cpu: D, pending: Pinned<Pending>, len: usize): boolean {
  const isEmpty = pending.start === pending.bytes.length;
  if (isEmpty) {
    pending.bytes.length = 0;
    pending.start = 0;
  }
  pending.bytes.reserve(PENDING_START + len);
  if (isEmpty) {
    pending.bytes.resize(PENDING_START, 0);
    pending.start = PENDING_START;
  }
  return !(pending.result instanceof ThrownZlibErrorError);
}

/** `write` puts `len` bytes, straight into `out` if it can. */
export function pendingWrite_Fn(
  cpu: D,
  pending: Pinned<Pending>,
  len: usize,
  out: Pinned<BorrowedBufU8>,
  write: (a: Pinned<BorrowedBufU8>, b: Ref<DeflateBits>) => boolean,
): void {
  let isWritten: boolean;
  if (len + 16 <= out.buf.length - out.filled) {
    const lent = new Ref<DeflateBits>(pending.bits);
    const result = write(out, lent);
    pending.bits = lent.value;
    isWritten = result;
  } else if (pendingTryReserve(cpu, pending, len + 16)) {
    isWritten = appendWith_U8BoolFn(cpu, pending.bytes, USIZE_MAX, (room: Pinned<BorrowedBufU8>): boolean => {
      const lent = new Ref<DeflateBits>(pending.bits);
      const result = write(room, lent);
      pending.bits = lent.value;
      return result;
    });
  } else {
    return;
  }
  pendingHandOut(cpu, pending, out);
  if (!isWritten) {
    pending.result = new ThrownZlibErrorError({ kind: ZlibErrorErrorKind.Internal });
    return;
  }
}

export function pendingAppend(cpu: D, pending: Pinned<Pending>, bytes: Bytes, out: Pinned<BorrowedBufU8>): void {
  const at = Math.min(bytes.length, out.buf.length - out.filled);
  const now = bytes.subarray(0, at);
  const later = bytes.subarray(at);
  const now2 = now;
  const later2 = later;
  borrowedCursorAppend_U8(cpu, out, now2);
  if (later2.length !== 0 && pendingTryReserve(cpu, pending, later2.length)) {
    pending.bytes.add(later2);
    return;
  }
}

export function pendingPut(cpu: D, pending: Pinned<Pending>, value: u64, count: usize, out: Pinned<BorrowedBufU8>): void {
  const all: u64 = pending.bits.value | wrapU64(value << u64(pending.bits.count));
  const count2 = pending.bits.count + count;
  if (count2 < 64 && out.filled + 8 <= out.buf.length) {
    store64(out.buf, out.filled, all);
    out.filled += count2 >> 3;
    pending.bits = new DeflateBits(all >> u64(count2 & 56), count2 & 7);
    return;
  }
  const bytes: Bytes = bytesOf64(all);
  const bytes2: Bytes = bytes.subarray(0, 5);
  if (count2 === 40 && out.buf.length - out.filled >= 5) {
    borrowedCursorAppend_U8(cpu, out, bytes2);
  } else {
    const to = 0 + Math.trunc(count2 / 8);
    pendingAppend(cpu, pending, to <= 8 ? bytes.subarray(0, to) : NOTHING, out);
  }
  pending.bits = new DeflateBits(all >> u64(int(u64(count2) & wrapU64(~u64(7)))), count2 % 8);
}

export function pendingPadToByteBoundary(cpu: D, pending: Pinned<Pending>, out: Pinned<BorrowedBufU8>): void {
  pendingPut(cpu, pending, 0n, wrappingSub(0, pending.bits.count) % 8, out);
}

export function pendingWriteEmptyBlock(cpu: D, pending: Pinned<Pending>, out: Pinned<BorrowedBufU8>): void {
  const end = staticLitlenCodeword(END_OF_BLOCK);
  pendingPut(cpu, pending, u64(((end.bits << 3) | (STATIC << 1)) >>> 0), 3 + end.len, out);
}

export function pendingWriteStoredHeader(cpu: D, pending: Pinned<Pending>, len: u16, isLast: boolean, out: Pinned<BorrowedBufU8>): void {
  const count = 8 * (divCeil(pending.bits.count + 3, 8) + 4) - pending.bits.count;
  const lens: u64 = u64(len) | wrapU64(u64(~len & 0xffff) << 16n);
  const kind = (STORED << 1) | bitOf(isLast);
  pendingPut(cpu, pending, wrapU64(lens << u64(count - 32)) | u64(kind), count, out);
}

export function pendingWriteStoredBlock(cpu: D, pending: Pinned<Pending>, bytes: Bytes, isLast: boolean, out: Pinned<BorrowedBufU8>): void {
  pendingWriteStoredHeader(cpu, pending, bytes.length & 0xffff, isLast, out);
  pendingAppend(cpu, pending, bytes, out);
}
