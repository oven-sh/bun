"use on demand";
import { Buf, bytesOf32, listed, repeated, zeros } from "../../rust/buf.ts";
import { type Bytes, bytesOf, kept } from "../../rust/bytes.ts";
import { Ref, caught } from "../../rust/core.ts";
import { divCeil, usizeOfInt } from "../../rust/integers.ts";
import { givenUp } from "../../rust/pointers.ts";
import { pinned } from "../../rust/vec.ts";
import { bitOf, ch, int, letters } from "dough";
import { appendWith_U8UnitFn, commitSpare, spareBytesMut } from "../bun-core/index.ts";
import { indexOfCharUsize } from "../bun-core/string/immutable.ts";
import { standardEncoderCalcSize } from "../bun-core/util.ts";
import { filled256Boolean } from "../common/members.ts";
import { allocSliceFillDefault_U8 } from "../model/alloc/mimalloc-arena.ts";
import { BorrowedBuf } from "../model/core/io/borrowed-buf.ts";
import { decode, decodeLenient as simdutfBase64DecodeLenient } from "../model/simdutf-sys/simdutf/base64.ts";
import { update } from "../model/wyhash.ts";
import {
  SIMDUTFResult,
  STATUS_INVALID_BASE64_CHARACTER,
  STATUS_SUCCESS,
  encode,
  encodeLen as simdutfEncodeLen,
} from "../simdutf-sys/simdutf.ts";
import { Wyhash11 } from "../wyhash/index.ts";

const STANDARD_ALPHABET_CHARS: Bytes = bytesOf("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/");
const BASE64: Bytes = STANDARD_ALPHABET_CHARS;
const BASE64_AT_HAND: Inline<Bytes, 64> = BASE64.slice();

const F_F_F: Bytes = letters(
  "\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f>\x7f\x7f\x7f?456789:;<=\x7f\x7f\x7f\x7f\x7f\x7f\x7f\u0000\u0001\u0002\u0003\u0004\u0005\u0006\u0007\b\t\n\u000b\f\r\u000e\u000f\u0010\u0011\u0012\u0013\u0014\u0015\u0016\u0017\u0018\u0019\x7f\x7f\x7f\x7f\x7f\x7f\u001a\u001b\u001c\u001d\u001e\u001f !\"#$%&'()*+,-./0123\x7f\x7f\x7f\x7f\x7f",
);

const BASE64_LUT: Bytes = kept(F_F_F);
const BASE64_LUT_AT_HAND: Inline<Bytes, 128> = BASE64_LUT.slice();
const VT: u8 = 11;
const FF: u8 = 12;
const MIXED_DECODER_TABLE: Bytes = listed([255, ch(" "), 9, 13, 10, VT, FF]);
const URL_SAFE_ALPHABET_CHARS: Bytes = bytesOf("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_");
const URL_SAFE_ALPHABET_CHARS_AT_HAND: Inline<Bytes, 64> = URL_SAFE_ALPHABET_CHARS.slice();

/**
 * Encoding min and max ints are "//////D" and "+/////D", respectively.
 * These are 7 bytes long. This makes the `VLQ` struct 8 bytes.
 */
export class VLQ implements Value {
  constructor(
    readonly bytes: Inline<Bytes, 7>,
    readonly len: u8,
  ) {}

  slice(this: Pinned<VLQ>): Bytes {
    return this.bytes.subarray(0, this.len);
  }

  static encode(value: i32): Pinned<VLQ> {
    "use inline";
    if (value >= 0 && value <= 255) return VLQ_LOOKUP_TABLE_AT_HAND[usizeOfInt(value)];
    return encodeSlowPath(value);
  }
}

const VLQ_LOOKUP_TABLE: Lasting<Pinned<VLQ>[]> = [
  pinned(new VLQ(letters("A\u0000\u0000\u0000\u0000\u0000\u0000").slice(), 1)),
  pinned(new VLQ(letters("C\u0000\u0000\u0000\u0000\u0000\u0000").slice(), 1)),
  pinned(new VLQ(letters("E\u0000\u0000\u0000\u0000\u0000\u0000").slice(), 1)),
  pinned(new VLQ(letters("G\u0000\u0000\u0000\u0000\u0000\u0000").slice(), 1)),
  pinned(new VLQ(letters("I\u0000\u0000\u0000\u0000\u0000\u0000").slice(), 1)),
  pinned(new VLQ(letters("K\u0000\u0000\u0000\u0000\u0000\u0000").slice(), 1)),
  pinned(new VLQ(letters("M\u0000\u0000\u0000\u0000\u0000\u0000").slice(), 1)),
  pinned(new VLQ(letters("O\u0000\u0000\u0000\u0000\u0000\u0000").slice(), 1)),
  pinned(new VLQ(letters("Q\u0000\u0000\u0000\u0000\u0000\u0000").slice(), 1)),
  pinned(new VLQ(letters("S\u0000\u0000\u0000\u0000\u0000\u0000").slice(), 1)),
  pinned(new VLQ(letters("U\u0000\u0000\u0000\u0000\u0000\u0000").slice(), 1)),
  pinned(new VLQ(letters("W\u0000\u0000\u0000\u0000\u0000\u0000").slice(), 1)),
  pinned(new VLQ(letters("Y\u0000\u0000\u0000\u0000\u0000\u0000").slice(), 1)),
  pinned(new VLQ(letters("a\u0000\u0000\u0000\u0000\u0000\u0000").slice(), 1)),
  pinned(new VLQ(letters("c\u0000\u0000\u0000\u0000\u0000\u0000").slice(), 1)),
  pinned(new VLQ(letters("e\u0000\u0000\u0000\u0000\u0000\u0000").slice(), 1)),
  pinned(new VLQ(letters("gB\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("iB\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("kB\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("mB\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("oB\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("qB\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("sB\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("uB\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("wB\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("yB\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("0B\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("2B\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("4B\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("6B\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("8B\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("+B\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("gC\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("iC\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("kC\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("mC\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("oC\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("qC\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("sC\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("uC\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("wC\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("yC\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("0C\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("2C\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("4C\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("6C\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("8C\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("+C\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("gD\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("iD\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("kD\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("mD\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("oD\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("qD\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("sD\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("uD\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("wD\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("yD\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("0D\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("2D\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("4D\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("6D\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("8D\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("+D\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("gE\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("iE\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("kE\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("mE\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("oE\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("qE\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("sE\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("uE\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("wE\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("yE\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("0E\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("2E\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("4E\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("6E\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("8E\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("+E\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("gF\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("iF\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("kF\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("mF\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("oF\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("qF\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("sF\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("uF\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("wF\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("yF\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("0F\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("2F\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("4F\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("6F\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("8F\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("+F\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("gG\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("iG\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("kG\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("mG\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("oG\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("qG\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("sG\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("uG\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("wG\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("yG\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("0G\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("2G\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("4G\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("6G\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("8G\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("+G\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("gH\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("iH\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("kH\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("mH\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("oH\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("qH\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("sH\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("uH\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("wH\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("yH\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("0H\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("2H\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("4H\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("6H\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("8H\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("+H\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("gI\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("iI\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("kI\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("mI\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("oI\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("qI\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("sI\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("uI\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("wI\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("yI\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("0I\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("2I\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("4I\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("6I\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("8I\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("+I\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("gJ\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("iJ\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("kJ\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("mJ\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("oJ\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("qJ\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("sJ\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("uJ\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("wJ\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("yJ\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("0J\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("2J\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("4J\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("6J\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("8J\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("+J\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("gK\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("iK\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("kK\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("mK\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("oK\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("qK\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("sK\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("uK\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("wK\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("yK\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("0K\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("2K\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("4K\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("6K\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("8K\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("+K\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("gL\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("iL\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("kL\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("mL\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("oL\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("qL\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("sL\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("uL\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("wL\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("yL\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("0L\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("2L\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("4L\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("6L\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("8L\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("+L\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("gM\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("iM\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("kM\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("mM\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("oM\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("qM\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("sM\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("uM\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("wM\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("yM\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("0M\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("2M\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("4M\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("6M\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("8M\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("+M\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("gN\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("iN\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("kN\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("mN\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("oN\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("qN\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("sN\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("uN\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("wN\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("yN\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("0N\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("2N\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("4N\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("6N\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("8N\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("+N\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("gO\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("iO\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("kO\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("mO\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("oO\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("qO\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("sO\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("uO\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("wO\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("yO\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("0O\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("2O\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("4O\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("6O\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("8O\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("+O\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("gP\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("iP\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("kP\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("mP\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("oP\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("qP\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("sP\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("uP\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("wP\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("yP\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("0P\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("2P\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("4P\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("6P\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("8P\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
  pinned(new VLQ(letters("+P\u0000\u0000\u0000\u0000\u0000").slice(), 2)),
];

const VLQ_LOOKUP_TABLE_AT_HAND: Inline<Lasting<Pinned<VLQ>[]>, 256> = VLQ_LOOKUP_TABLE.slice();

class Base64DecoderWithIgnore implements Value {
  constructor(
    readonly decoder: Inline<Pinned<Base64Decoder>>,
    readonly charIsIgnored: Inline<Lasting<boolean[]>, 256>,
  ) {}

  static init(alphabetChars: Bytes, padChar: u8 | null, ignoreChars: Bytes): Pinned<Base64DecoderWithIgnore> {
    const result = pinned(
      new Base64DecoderWithIgnore(Base64Decoder.init(alphabetChars, padChar).moved(), new Array<boolean>(256).fill(false)),
    );
    let i: usize = 0;
    while (i < ignoreChars.length) {
      const c = ignoreChars[i];
      result.charIsIgnored[c] = true;
      i++;
    }
    return result;
  }

  /**
   * Invalid characters that are not ignored result in Error::InvalidCharacter.
   * Invalid padding results in Error::InvalidPadding.
   * Decoding more data than can fit in dest results in Error::NoSpaceLeft. See also ::calc_size_upper_bound.
   * Returns the number of bytes written to dest.
   */
  decode(this: Pinned<Base64DecoderWithIgnore>, dest: Bytes, source: Bytes, wrote: Ref<usize>): void {
    const decoder = this.decoder;
    let acc: u16 = 0;
    let accLen: u8 = 0;
    // `*wrote` is mutated directly (rather than once before return)
    // so it is always current on every return path.
    wrote.value = 0;
    let leftoverIdx: usize | null = null;
    for (let srcIdx = 0; srcIdx < source.length; srcIdx++) {
      const c = source[srcIdx];
      if (this.charIsIgnored[c]) continue;
      const d = decoder.charToIndex[c];
      if (d === BASE64_DECODER_INVALID_CHAR) {
        const padChar = decoder.padChar;
        if (padChar !== null) {
          if (c === padChar) {
            leftoverIdx = srcIdx as usize | null;
            break;
          }
        }
        if (this.charIsIgnored[BASE64_DECODER_INVALID_CHAR]) continue;
        throw new ThrownZigBase64Error(ZigBase64Error.InvalidCharacter);
      }
      acc = (((acc << 6) & 0xffff) + d) & 0xffff;
      accLen = (accLen + 6) & 255;
      if (accLen >= 8) {
        if (wrote.value === dest.length) throw new ThrownZigBase64Error(ZigBase64Error.NoSpaceLeft);
        accLen = (accLen - 8) & 255;
        dest[wrote.value] = (acc >> accLen) & 255;
        wrote.value++;
      }
    }
    if (accLen > 4 || (acc & ((((1 << accLen) & 0xffff) - 1) & 0xffff)) !== 0)
      throw new ThrownZigBase64Error(ZigBase64Error.InvalidPadding);
    const padChar = decoder.padChar;
    if (padChar !== null) {
      const paddingLen = Math.trunc(accLen / 2);
      if (leftoverIdx !== null) {
        const leftover = source.subarray(leftoverIdx);
        let paddingChars: usize = 0;
        for (const c of leftover) {
          if (this.charIsIgnored[c]) continue;
          if (c !== padChar) {
            if (c === BASE64_DECODER_INVALID_CHAR) throw new ThrownZigBase64Error(ZigBase64Error.InvalidCharacter);
            throw new ThrownZigBase64Error(ZigBase64Error.InvalidPadding);
          }
          paddingChars++;
        }
        if (paddingChars !== paddingLen) throw new ThrownZigBase64Error(ZigBase64Error.InvalidPadding);
      } else if (paddingLen > 0) {
        throw new ThrownZigBase64Error(ZigBase64Error.InvalidPadding);
      }
    }
  }
}

export class Base64Decoder implements Value {
  constructor(
    /**
     * e.g. 'A' => 0.
     * `INVALID_CHAR` for any value not in the 64 alphabet chars.
     */
    readonly charToIndex: Inline<Bytes, 256>,
    readonly padChar: u8 | null,
  ) {}

  moved(): Base64Decoder {
    return new Base64Decoder(this.charToIndex.slice(), this.padChar);
  }

  static init(alphabetChars: Bytes, padChar: u8 | null): Pinned<Base64Decoder> {
    const result = pinned(new Base64Decoder(repeated(BASE64_DECODER_INVALID_CHAR, 256).slice(), padChar));
    const charInAlphabet = filled256Boolean(false);
    let i: usize = 0;
    while (i < 64) {
      const c = alphabetChars[i];
      result.charToIndex[c] = i & 255;
      charInAlphabet[c] = true;
      i++;
    }
    return result;
  }

  /**
   * Return the maximum possible decoded size for a given input length - The actual length may be less if the input includes padding.
   * `InvalidPadding` is returned if the input length is not valid.
   */
  calcSizeUpperBound(this: Pinned<Base64Decoder>, sourceLen: usize): usize {
    let result: usize = Math.trunc(sourceLen / 4) * 3;
    const leftover = sourceLen % 4;
    if (this.padChar !== null) {
      if (!(leftover % 4 === 0)) throw new ThrownZigBase64Error(ZigBase64Error.InvalidPadding);
    } else {
      if (leftover % 4 === 1) throw new ThrownZigBase64Error(ZigBase64Error.InvalidPadding);
      result += Math.trunc((leftover * 3) / 4);
    }
    return result;
  }

  /**
   * Return the exact decoded size for a slice.
   * `InvalidPadding` is returned if the input length is not valid.
   */
  calcSizeForSlice(this: Pinned<Base64Decoder>, source: Bytes): usize {
    const sourceLen = source.length;
    let result: usize = this.calcSizeUpperBound(sourceLen);
    const padChar = this.padChar;
    if (padChar !== null) {
      if (sourceLen >= 1 && source[sourceLen - 1] === padChar) result--;
      if (sourceLen >= 2 && source[sourceLen - 2] === padChar) result--;
    }
    return result;
  }

  /**
   * dest.len must be what you get from ::calc_size.
   * invalid characters result in Error::InvalidCharacter.
   * invalid padding results in Error::InvalidPadding.
   */
  decode(this: Pinned<Base64Decoder>, dest: Bytes, source: Bytes): void {
    if (this.padChar !== null && !(source.length % 4 === 0)) throw new ThrownZigBase64Error(ZigBase64Error.InvalidPadding);
    let acc: u16 = 0;
    let accLen: u8 = 0;
    let destIdx: usize = 0;
    let leftoverIdx: usize | null = null;
    for (let srcIdx = 0; srcIdx < source.length; srcIdx++) {
      const c = source[srcIdx];
      const d = this.charToIndex[c];
      if (d === BASE64_DECODER_INVALID_CHAR) {
        if (this.padChar === null || c !== this.padChar) throw new ThrownZigBase64Error(ZigBase64Error.InvalidCharacter);
        leftoverIdx = srcIdx as usize | null;
        break;
      }
      acc = (((acc << 6) & 0xffff) + d) & 0xffff;
      accLen = (accLen + 6) & 255;
      if (accLen >= 8) {
        accLen = (accLen - 8) & 255;
        dest[destIdx] = (acc >> accLen) & 255;
        destIdx++;
      }
    }
    if (accLen > 4 || (acc & ((((1 << accLen) & 0xffff) - 1) & 0xffff)) !== 0)
      throw new ThrownZigBase64Error(ZigBase64Error.InvalidPadding);
    if (leftoverIdx === null) return;
    const leftover = source.subarray(leftoverIdx);
    const padChar = this.padChar;
    if (padChar !== null) {
      const paddingLen = Math.trunc(accLen / 2);
      let paddingChars: usize = 0;
      for (const c of leftover) {
        if (c !== padChar) {
          if (c === BASE64_DECODER_INVALID_CHAR) throw new ThrownZigBase64Error(ZigBase64Error.InvalidCharacter);
          throw new ThrownZigBase64Error(ZigBase64Error.InvalidPadding);
        }
        paddingChars++;
      }
      if (paddingChars !== paddingLen) throw new ThrownZigBase64Error(ZigBase64Error.InvalidPadding);
    }
  }
}

const BASE64_DECODER_INVALID_CHAR: u8 = 255;

const MIXED_DECODER: Pinned<Base64DecoderWithIgnore> = ((): Pinned<Base64DecoderWithIgnore> => {
  const decoder = standardBase64DecoderWithIgnore(MIXED_DECODER_TABLE);
  let i: usize = 62;
  while (i < 64) {
    const c = URL_SAFE_ALPHABET_CHARS_AT_HAND[i];
    decoder.decoder.charToIndex[c] = i & 255;
    i++;
  }
  return decoder;
})();

export function bunBase64Decode(destination: Bytes, source: Bytes): SIMDUTFResult {
  const result = decode(source, destination, false);
  if (!result.isSuccessful()) {
    // The input does not follow the WHATWG forgiving-base64 specification
    // https://infra.spec.whatwg.org/#forgiving-base64-decode
    // https://github.com/nodejs/node/blob/2eff28fb7a93d3f672f80b582f664a7c701569fb/src/string_bytes.cc#L359
    let wrote: usize = 0;
    let result2: true | ThrownZigBase64Error;
    try {
      const ref = new Ref<usize>(wrote);
      try {
        MIXED_DECODER.decode(destination, source, ref);
      } finally {
        wrote = ref.value;
      }
      result2 = true;
    } catch (e) {
      if (!(e instanceof ThrownZigBase64Error)) throw e;
      result2 = e;
    }
    if (result2 instanceof ThrownZigBase64Error) return new SIMDUTFResult(STATUS_INVALID_BASE64_CHARACTER, wrote);
    return new SIMDUTFResult(STATUS_SUCCESS, wrote);
  }
  return result;
}

/**
 * Destination size that lets `decodeLenient` decode an input of
 * `sourceLen` base64 characters in a single simdutf pass (the worst-case
 * decoded length).
 */
export function decodeLenientLen(sourceLen: usize): usize {
  return divCeil(sourceLen, 4) * 3;
}

/**
 * Decode base64 the way Node.js `Buffer.from(str, "base64" | "base64url")`
 * and `buf.write(str, "base64" | "base64url")` do: both the standard and the
 * URL-safe alphabets are accepted, whitespace and any other non-alphabet
 * bytes are skipped, and decoding stops at the first `'='`. Invalid input
 * never fails — as much data as possible is decoded.
 *
 * Like Node.js, strictly valid input for the requested alphabet
 * (`isUrlsafe`) is decoded with simdutf's fastest kernel; everything else is
 * decoded with simdutf's `base64_default_or_url_accept_garbage` mode.
 *
 * Returns the number of bytes written to `destination`.
 */
export function decodeLenient(destination: Bytes, source: Bytes, isUrlsafe: boolean): usize {
  // Fast path: the common case is strictly valid base64 for the requested
  // alphabet (possibly with whitespace and padding), which simdutf decodes
  // with its fastest kernel. This is the same first attempt Node.js makes.
  const strict = decode(source, destination, isUrlsafe);
  if (strict.isSuccessful()) return strict.count;
  // simdutf only honors the accept-garbage stop-at-'=' rule when the
  // destination can hold the worst-case decode; with a smaller destination
  // (e.g. `buf.write` into a short buffer) it switches to a chunked strategy
  // that keeps decoding past the '='. Apply the rule up front in that case
  // so both strategies agree.
  let source2: Bytes;
  if (destination.length < decodeLenientLen(source.length)) {
    const index = indexOfCharUsize(source, ch("="));
    if (index !== null) source2 = source.subarray(0, index);
    else source2 = source;
  } else {
    source2 = source;
  }
  const result = simdutfBase64DecodeLenient(source2, destination);
  if (result.isSuccessful()) return result.count;
  // The decoded data does not fit in `destination`: fall back to the scalar
  // decoder, which fills `destination` and stops.
  let wrote: usize = 0;
  let result2: true | ThrownZigBase64Error;
  try {
    const ref = new Ref<usize>(wrote);
    try {
      MIXED_DECODER.decode(destination, source2, ref);
    } finally {
      wrote = ref.value;
    }
    result2 = true;
  } catch (e) {
    if (!(e instanceof ThrownZigBase64Error)) throw e;
    result2 = e;
  }
  return wrote;
}

export function decodeAlloc(input: Bytes): Buf {
  const len = decodeLen(input);
  const dest = pinned(new Buf(len));
  const destination = spareBytesMut(dest);
  const result = bunBase64Decode(destination.subarray(0, len), input);
  if (!result.isSuccessful()) givenUp();
  commitSpare(dest, result.count);
  return dest.moved();
}

/** `encode` appended to `out` (reserving the room itself); returns the number of bytes appended. */
export function encodeAppend(out: Pinned<Buf>, source: Bytes): usize {
  const len = simdutfEncodeLen(source.length, false);
  out.reserve(len);
  appendWith_U8UnitFn(out, len, spare => {
    encode(source, spare, false);
  });
  return len;
}

export function encodeAlloc(source: Bytes): Buf {
  "use inline";
  const destination = pinned(new Buf());
  encodeAppend(destination, source);
  return destination.moved();
}

function simdutfEncodeLenUrlSafe(sourceLen: usize): usize {
  return simdutfEncodeLen(sourceLen, true);
}

/**
 * Encode with the following differences from regular `encode` function:
 *
 * * No padding is added (the extra `=` characters at the end)
 * * `-` and `_` are used instead of `+` and `/`
 *
 * See the documentation for simdutf's `binary_to_base64` function for more details (simdutf_impl.h).
 */
export function encodeUrlSafe(dest: Bytes, source: Bytes): usize {
  "use inline";
  const dest2 = pinned(new BorrowedBuf<u8, Bytes>(dest, 0));
  encode(source, dest2, true);
  return dest2.filled;
}

export function decodeLen(source: Bytes): usize {
  const result = caught(() => STANDARD.decoder.calcSizeForSlice(source), ThrownZigBase64Error);
  if (!(result instanceof ThrownZigBase64Error)) return result;
  // fallback; add 2 to allow for potentially missing padding
  return Math.trunc(source.length / 4) * 3 + 2;
}

export function encodeLen(source: Bytes): usize {
  return encodeLenFromSize(source.length);
}

export function encodeLenFromSize(source: usize): usize {
  return standardEncoderCalcSize(source);
}

const VLQ_MAX_IN_BYTES: usize = 7;
export const VLQ_ZERO: Pinned<VLQ> = VLQ_LOOKUP_TABLE[0];

function encodeSlowPath(value: i32): Pinned<VLQ> {
  let len: u8 = 0;
  const bytes = zeros(7);
  // Sign-magnitude: i32::MIN has no representation (its magnitude
  // overflows the u32 VLQ), so it wraps to "-0" instead of panicking.
  // The crash handler encodes bitcast u32 address halves through here
  // and must not panic while already reporting a crash.
  let vlq: u32 = value >= 0 ? (value << 1) >>> 0 : ((Math.abs(value) << 1) | 1) >>> 0;
  // source mappings are limited to i32
  let iter: usize = 0;
  while (iter < VLQ_MAX_IN_BYTES) {
    let digit: u32 = vlq & 31;
    vlq >>>= 5;
    // If there are still more digits in this value, we must make sure the
    // continuation bit is marked
    if (vlq !== 0) digit = (digit | 32) >>> 0;
    bytes[len] = BASE64_AT_HAND[digit];
    len = (len + 1) & 255;
    if (vlq === 0) return new VLQ(bytes.slice(), len);
    iter++;
  }
  return new VLQ(bytes.slice(), 0);
}

class VLQResult implements Value {
  constructor(
    readonly value: i32,
    readonly start: usize,
  ) {}
}

function decodeImpl<ASSERT_VALID extends Exact<boolean>>(encoded: Bytes, start: usize, assertValid: ASSERT_VALID): VLQResult {
  "use inline";
  let shift: u8 = 0;
  let vlq: u32 = 0;
  // hint to the compiler what the maximum value is
  const encoded_ = encoded.subarray(start, start + Math.min(encoded.length - start, VLQ_MAX_IN_BYTES + 1));
  // inlining helps for the 1 or 2 byte case, hurts a little for larger
  const end = encoded_.length;
  for (let i = 0; i < end; i++) {
    // invalid base64 character
    // mask to 7 bits
    const index = BASE64_LUT_AT_HAND[encoded_[i] & 127];
    // invalid base64 character
    // decode a byte
    vlq = (vlq | ((index & 31) << (shift & 31))) >>> 0;
    shift = (shift + 5) & 255;
    // Stop if there's no continuation bit
    if ((index & 32) === 0) return new VLQResult((vlq & 1) === 0 ? vlq >>> 1 : 0 - (vlq >>> 1), start + i + 1);
  }
  // Reached when the input is empty or ends mid-VLQ (the last byte's
  // continuation bit is set with no following byte, or all 8 bytes have
  // it set — both malformed). No value was decoded; return `start`
  // unchanged so callers' no-progress checks treat the truncated
  // mapping as a parse failure instead of silently accepting `value: 0`.
  return new VLQResult(0, start);
}

export function vlqDecode(encoded: Bytes, start: usize): VLQResult {
  return decodeImpl(encoded, start, false);
}

export function decodeAssumeValid(encoded: Bytes, start: usize): VLQResult {
  return decodeImpl(encoded, start, true);
}

const enum ZigBase64Error {
  InvalidCharacter,
  InvalidPadding,
  NoSpaceLeft,
}

/** Base64 codecs */
class Codecs implements Value {
  constructor(
    readonly encoder: Pinned<Base64Encoder>,
    readonly decoder: Pinned<Base64Decoder>,
  ) {}
}

function standardBase64DecoderWithIgnore(ignore: Bytes): Pinned<Base64DecoderWithIgnore> {
  return Base64DecoderWithIgnore.init(STANDARD_ALPHABET_CHARS, ch("="), ignore);
}

class Base64Encoder implements Value {
  constructor(
    readonly alphabetChars: Inline<Bytes, 64>,
    readonly padChar: u8 | null,
  ) {}

  /** A bunch of assertions, then simply pass the data right through. */
  static init(alphabetChars: Bytes, padChar: u8 | null): Pinned<Base64Encoder> {
    const charInAlphabet = filled256Boolean(false);
    let i: usize = 0;
    while (i < 64) {
      const c = alphabetChars[i];
      charInAlphabet[c] = true;
      i++;
    }
    return new Base64Encoder(alphabetChars.slice(), padChar);
  }

  /** Compute the encoded length */
  calcSize(this: Pinned<Base64Encoder>, sourceLen: usize): usize {
    "use inline";
    if (this.padChar !== null) return divCeil(sourceLen, 3) * 4;
    const leftover = sourceLen % 3;
    return Math.trunc(sourceLen / 3) * 4 + divCeil(leftover * 4, 3);
  }

  /** dest.len must at least be what you get from ::calc_size. */
  encode(this: Pinned<Base64Encoder>, dest: Bytes, source: Bytes): Bytes {
    const outLen = this.calcSize(source.length);
    const outIdx = this.encodeWithoutSizeCheck(dest, source);
    const padChar = this.padChar;
    if (padChar !== null) {
      for (let i = outIdx; i < outLen; i++) dest[i] = padChar;
    }
    return dest.subarray(0, outLen);
  }

  encodeWithoutSizeCheck(this: Pinned<Base64Encoder>, dest: Bytes, source: Bytes): usize {
    let acc: u16 = 0;
    let accLen: u8 = 0;
    let outIdx: usize = 0;
    for (const v of source) {
      acc = (((acc << 8) & 0xffff) + v) & 0xffff;
      accLen = (accLen + 8) & 255;
      while (accLen >= 6) {
        accLen = (accLen - 6) & 255;
        dest[outIdx] = this.alphabetChars[(acc >> accLen) & 63];
        outIdx++;
      }
    }
    if (accLen > 0) {
      dest[outIdx] = this.alphabetChars[(acc << ((6 - accLen) & 255)) & 0xffff & 63];
      outIdx++;
    }
    return outIdx;
  }
}

/** Standard Base64 codecs, with padding */
const STANDARD: Codecs = new Codecs(
  Base64Encoder.init(STANDARD_ALPHABET_CHARS, ch("=")),
  Base64Decoder.init(STANDARD_ALPHABET_CHARS, ch("=")),
);

/** Standard Base64 codecs, without padding */
export const STANDARD_NO_PAD: Codecs = new Codecs(
  Base64Encoder.init(STANDARD_ALPHABET_CHARS, null),
  Base64Decoder.init(STANDARD_ALPHABET_CHARS, null),
);

export function wyhashUrlSafe(args: string, atStart: boolean): Bytes {
  const hasher = Wyhash11.init(0n);
  // Write into a scratch Vec then hash; freed immediately.
  const fmtStr = pinned(new Buf(128));
  fmtStr.addText(args);
  update(hasher, fmtStr.bytes());
  // @truncate
  const h = int(hasher.final() & 0xffffffffn);
  const hBytes = bytesOf32(h);
  const encodeLen = simdutfEncodeLenUrlSafe(4);
  // Always alloc a fresh slice from the arena.
  // PERF: no buffer reuse for large encode_len — profile if hot.
  const sliceToWrite = allocSliceFillDefault_U8(encodeLen + bitOf(atStart));
  const base64EncodedHashLen = encodeUrlSafe(sliceToWrite, hBytes);
  const base64EncodedHash = sliceToWrite.subarray(0, base64EncodedHashLen);
  if (atStart && base64EncodedHash.length !== 0 && base64EncodedHash[0] >= ch("0") && base64EncodedHash[0] <= ch("9")) {
    // Overlapping copy, dest > src → copy_within.
    sliceToWrite.copyWithin(1, 0, base64EncodedHashLen);
    sliceToWrite[0] = ch("_");
    return sliceToWrite.subarray(0, base64EncodedHashLen + 1);
  }
  return sliceToWrite.subarray(0, base64EncodedHashLen);
}

export class ThrownZigBase64Error {
  constructor(readonly error: ZigBase64Error) {}
}
