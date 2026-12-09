"use on demand";
import type { Bytes } from "../../../../rust/bytes.ts";
import { usizeOf } from "../../../../rust/integers.ts";
import { u64 } from "dough";
import { i16FromNeSlice, i16SIZE } from "../../../bun-core/util.ts";
import { AnyMysqlErrorError, ThrownAnyMysqlErrorError } from "./any-my-sqlerror.ts";
import { decodeLengthInt } from "./encode-int.ts";
import type { StackReader } from "../../shared/stack-reader.ts";

export const ERROR_SHORT_READ: AnyMysqlErrorError = AnyMysqlErrorError.MalformedPacket;

export function packetReaderPeek(self: StackReader): Bytes {
  return self.peek();
}

export function packetReaderRead(self: StackReader, count: usize): Bytes {
  return self.read(count);
}

export function packetReaderSkip<U extends number>(self: StackReader, count: U): void {
  self.skip(count);
}

export function packetReaderReadZ(self: StackReader): Bytes {
  return self.readZ();
}

export function packetReaderByte(self: StackReader): u8 {
  "use inline";
  const data = packetReaderRead(self, 1);
  return data[0];
}

export function packetReaderInt_I16(self: StackReader): i16 {
  const data = packetReaderRead(self, i16SIZE());
  return i16FromNeSlice(data);
}

export function packetReaderInt<I, U extends number>(self: StackReader, size: () => U, fromNeSlice: (b: Bytes) => I): I {
  "use inline";
  const data = packetReaderRead(self, size());
  return fromNeSlice(data);
}

/**
 * MySQL's binary result-row protocol transmits `MYSQL_TYPE_INT24` as a
 * fixed 4-byte field; consume all 4 bytes and decode the low 3.
 * Consuming only 3 leaves the cursor 1 byte behind and corrupts every
 * subsequent column.
 */
export function packetReaderIntU24(self: StackReader): u32 {
  "use inline";
  const s = packetReaderRead(self, 4);
  return (s[0] | (s[1] << 8) | (s[2] << 16) | (0 << 24)) >>> 0;
}

/**
 * Consume 4 bytes (see `int_u24`), decode the low 3
 * little-endian bytes and sign-extend to i32.
 */
export function packetReaderIntI24(self: StackReader): i32 {
  "use inline";
  const s = packetReaderRead(self, 4);
  const u = (s[0] | (s[1] << 8) | (s[2] << 16) | (0 << 24)) >>> 0;
  // sign-extend 24 -> 32
  return ((u | 0) << 8) >> 8;
}

export function packetReaderEncodeLenString(self: StackReader): Bytes {
  const result = decodeLengthInt(packetReaderPeek(self));
  if (result !== null) {
    packetReaderSkip<usize>(self, result.bytesRead);
    return packetReaderRead(self, usizeOf(result.value));
  }
  throw new ThrownAnyMysqlErrorError(AnyMysqlErrorError.InvalidEncodedLength);
}

export function packetReaderEncodedLenInt(self: StackReader): u64 {
  const result = decodeLengthInt(packetReaderPeek(self));
  if (result !== null) {
    packetReaderSkip<usize>(self, result.bytesRead);
    return result.value;
  }
  throw new ThrownAnyMysqlErrorError(AnyMysqlErrorError.InvalidEncodedInteger);
}
