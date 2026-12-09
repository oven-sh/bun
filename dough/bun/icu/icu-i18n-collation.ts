// Made by tools/from-rust/bun.sh.
import { int, u64, wrapU64 } from "dough";
import { COMMON_SECONDARY_CE, COMMON_SEC_AND_TER_CE, LONG_PRIMARY_TAG } from "./constants.ts";
import { SPECIAL_CE32_LOW_BYTE } from "./constants-2.ts";
import { UNASSIGNED_IMPLICIT_BYTE } from "./constants-3.ts";

/** Returns the first CE of a Latin expansion: pp tt ss C4 -> pp000000 0500 tt00. */
export function latinCe0FromCe32(ce32: u32): u64 {
  "use inline";
  return wrapU64(u64((ce32 & 0xff000000) >>> 0) << 32n) | u64(COMMON_SECONDARY_CE | ((ce32 & 0xff0000) >> 8));
}

/** Converts pppp ss tt to pppp0000 ss00 tt00. */
export function ceFromSimpleCe32(ce32: u32): u64 {
  "use inline";
  return wrapU64(u64((ce32 & 0xffff0000) >>> 0) << 32n) | u64((((ce32 & 65280) << 16) | ((ce32 & 255) << 8)) >>> 0);
}

/** Converts a simple, long-primary or long-secondary CE32. */
export function ceFromCe32(ce32: u32): u64 {
  const lowByte = ce32 & 255;
  if (lowByte < SPECIAL_CE32_LOW_BYTE) return ceFromSimpleCe32(ce32);
  if ((lowByte & 15) === LONG_PRIMARY_TAG) return wrapU64(u64((ce32 & 0xffffff00) >>> 0) << 32n) | u64(COMMON_SEC_AND_TER_CE);
  return u64((ce32 & 0xffffff00) >>> 0);
}

export function incTwoBytePrimaryByOffset(basePrimary: u32, isCompressible: boolean, offset: i32): u32 {
  const sum = (offset + ((basePrimary >>> 16) & 255)) | 0;
  let byte2: i32;
  let carry: i32;
  if (isCompressible) {
    byte2 = (0 + (((sum - 4) | 0) % 251) + 4) | 0;
    carry = 0 + Math.trunc(((sum - 4) | 0) / 251);
  } else {
    byte2 = (0 + (((sum - 2) | 0) % 254) + 2) | 0;
    carry = 0 + Math.trunc(((sum - 2) | 0) / 254);
  }
  return ((byte2 << 16) | (((basePrimary & 0xff000000) >>> 0) + ((carry << 24) >>> 0))) >>> 0;
}

export function incThreeBytePrimaryByOffset(basePrimary: u32, isCompressible: boolean, offset: i32): u32 {
  "use inline";
  const offset2 = (offset + (((basePrimary >>> 8) & 255) - 2)) | 0;
  return (
    ((((0 + (offset2 % 254) + 2) | 0) << 8) | incTwoBytePrimaryByOffset(basePrimary, isCompressible, 0 + Math.trunc(offset2 / 254))) >>> 0
  );
}

/** `data_ce` holds the base primary, the base code point, the compressible flag and the step of the range. */
export function threeBytePrimaryForOffsetData(c: u32, dataCe: u64): u32 {
  const lower32 = int(dataCe & 0xffffffffn) | 0;
  const offset = Math.imul(((c | 0) - (lower32 >> 8)) | 0, lower32 & 127) | 0;
  return incThreeBytePrimaryByOffset(int(dataCe >> 32n), (lower32 & 128) !== 0, offset);
}

/** `c` is `u32::MAX` for no code point. */
export function unassignedCeFromCodePoint(c: u32): u64 {
  const c2 = (c + 1) >>> 0;
  const fourth = 2 + (c2 % 18) * 14;
  const third = 2 + ((0 + Math.trunc(c2 / 18)) % 254);
  const second = 4 + ((0 + Math.trunc(c2 / 4572)) % 251);
  return (
    wrapU64(u64(((UNASSIGNED_IMPLICIT_BYTE << 24) | (second << 16) | (third << 8) | fourth) >>> 0) << 32n) | u64(COMMON_SEC_AND_TER_CE)
  );
}
