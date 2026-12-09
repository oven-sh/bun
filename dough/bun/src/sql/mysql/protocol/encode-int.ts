"use on demand";
import { Buf, zeros } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { unreachable } from "../../../../rust/core.ts";
import { swapBytesU8 } from "../../../../rust/integers.ts";
import { int, u64, wrapU64 } from "dough";
import { ThrownOverflowError } from "../../../common/records.ts";
import { BoundedArrayAligned } from "../../../model/core/bounded-array.ts";

export class DecodedLengthInt implements Value {
  constructor(
    readonly value: u64,
    readonly bytesRead: usize,
  ) {}
}

export function encodeLengthInt(value: u64): Pinned<BoundedArrayAligned<u8, 9, Buf>> {
  // BoundedArray's storage is private; build into a stack buffer then copy in.
  const buf = zeros(9);
  let len: usize;
  if (value < 251n) {
    buf[0] = int(value);
    len = 1;
  } else if (value < 0xffffn) {
    buf[0] = 252;
    const x = value & 255n;
    buf[1] = int(x);
    const x2 = (value >> 8n) & 255n;
    buf[2] = int(x2);
    len = 3;
  } else if (value < 0xffffffn) {
    buf[0] = 253;
    const x = value & 255n;
    buf[1] = int(x);
    const x2 = (value >> 8n) & 255n;
    buf[2] = int(x2);
    const x3 = (value >> 16n) & 255n;
    buf[3] = int(x3);
    len = 4;
  } else {
    buf[0] = 254;
    const x = value & 255n;
    buf[1] = int(x);
    const x2 = (value >> 8n) & 255n;
    buf[2] = int(x2);
    const x3 = (value >> 16n) & 255n;
    buf[3] = int(x3);
    const x4 = (value >> 24n) & 255n;
    buf[4] = int(x4);
    const x5 = (value >> 32n) & 255n;
    buf[5] = int(x5);
    const x6 = (value >> 40n) & 255n;
    buf[6] = int(x6);
    const x7 = (value >> 48n) & 255n;
    buf[7] = int(x7);
    const x8 = (value >> 56n) & 255n;
    buf[8] = int(x8);
    len = 9;
  }
  try {
    return BoundedArrayAligned.fromSlice(buf.subarray(0, len));
  } catch (e) {
    if (!(e instanceof ThrownOverflowError)) throw e;
    unreachable();
  }
}

export function decodeLengthInt(bytes: Bytes): DecodedLengthInt | null {
  if (bytes.length === 0) return null;
  const firstByte = bytes[0];
  switch (firstByte) {
    case 252:
      if (bytes.length < 3) return null;
      return new DecodedLengthInt(u64(bytes[1]) | wrapU64(u64(bytes[2]) << 8n), 3);
    case 253:
      if (bytes.length < 4) return null;
      return new DecodedLengthInt(u64(bytes[1]) | wrapU64(u64(bytes[2]) << 8n) | wrapU64(u64(bytes[3]) << 16n), 4);
    case 254:
      if (bytes.length < 9) return null;
      return new DecodedLengthInt(
        u64(bytes[1]) |
          wrapU64(u64(bytes[2]) << 8n) |
          wrapU64(u64(bytes[3]) << 16n) |
          wrapU64(u64(bytes[4]) << 24n) |
          wrapU64(u64(bytes[5]) << 32n) |
          wrapU64(u64(bytes[6]) << 40n) |
          wrapU64(u64(bytes[7]) << 48n) |
          wrapU64(u64(bytes[8]) << 56n),
        9,
      );
    default:
      return new DecodedLengthInt(u64(swapBytesU8(firstByte)), 1);
  }
}
