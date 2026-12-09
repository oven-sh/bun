"use on demand";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, kept } from "../../../rust/bytes.ts";
import { caught } from "../../../rust/core.ts";
import { divCeil } from "../../../rust/integers.ts";
import { swapped16 } from "../../../rust/rare.ts";
import { bitOf, load16, load32 } from "dough";
import { Damage, ThrownDamage } from "../error.ts";
import { DEFLATE_METHOD, MIN_WINDOW_BITS, ZLIB_HEADER_DIVISOR } from "../format.ts";
import { SLACK } from "./window.ts";

/** `inflateToVec()` is faster if the `Vec` has so much more capacity than the output needs. */
export const SPARE_CAPACITY: usize = SLACK;

/** Lanes do not pay off for less at a time. */
const SHORT_INPUT: usize = 600;

/** What may be around the compressed data. */
export const enum Container {
  Raw,
  Zlib,
  Gzip,
  ZlibOrGzip,
}

/** Why a call returned. */
export const enum Status {
  /** All of the input has been consumed. */
  NeedsInput,
  /** The output is full, and there is more to come. */
  NeedsOutput,
  NeedsDictionary,
  /** Only from `Inflater.inflate_block`. */
  BlockEnd,
  /** What is left of the input does not belong to the stream. */
  StreamEnd,
}

/** Up to 23. */
function zlibWindowBits(header: Bytes): u8 {
  "use inline";
  if (!(swapped16(load16(header, 0)) % ZLIB_HEADER_DIVISOR === 0)) throw new ThrownDamage(Damage.HeaderCheck);
  if (header[0] % 16 !== DEFLATE_METHOD) throw new ThrownDamage(Damage.UnknownMethod);
  return Math.trunc(header[0] / 16) + MIN_WINDOW_BITS;
}

export function hasZlibHeader(bytes: Bytes): boolean {
  const windowBits: u8 | ThrownDamage | null =
    bytes.length >= 2 ? caught((): u8 => zlibWindowBits(kept(bytes.subarray(0, 2))), ThrownDamage) : null;
  if (windowBits !== null && !(windowBits instanceof ThrownDamage) && windowBits <= 15) return true;
  return false;
}

/** Makes room for what all of `input` is likely to stand for, as far as that is no more than `max` bytes, unless the decoder does it better. */
export function reserveFor(input: Bytes, isGzip: boolean, out: Pinned<Buf>, max: usize): void {
  // The end of the gzip trailer (RFC 1952 2.3.1).
  const claimed = input.length >= 4 ? (isGzip && input.length > 64 ? input.subarray(input.length - 4) : null) : null;
  if (claimed !== null && load32(claimed, 0) >= 1 && load32(claimed, 0) < 0x10000000) {
    const len = load32(claimed, 0);
    if (divCeil(len, MAX_RATIO) <= input.length) {
      const spare = bitOf(len > input.length) * SPARE_CAPACITY;
      out.reserveExactly(Math.max(Math.min(len, max) + spare, 64));
      return;
    }
  }
  // The codes of a longer one tell more.
  if (input.length < SHORT_INPUT) out.reserveExactly(Math.min(4 * input.length, max) + SPARE_CAPACITY);
}

/** 258 bytes for two bits. */
const MAX_RATIO: usize = 0x408;
