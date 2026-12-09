// Made by tools/from-rust/bun.sh.
import { wrappingShlU32 } from "../rust/integers.ts";
import { FIRST_LENGTH_SYMBOL, MIN_MATCH_LEN } from "./constants.ts";
import { Codeword } from "./records.ts";
import { LENGTH_SLOTS } from "./tables.ts";
import { lengthSlot, staticLitlenCodeword } from "./deflate-format.ts";

export function codesPacked(code: Codeword, extra: u32, extraBits2: u32): u32 {
  const len = (code.len + extraBits2) >>> 0;
  return (wrappingShlU32((code.bits | (extra << code.len)) >>> 0, (32 - len) >>> 0) | len) >>> 0;
}

export function packedLength(len: usize): u32 {
  const code = staticLitlenCodeword(FIRST_LENGTH_SYMBOL + LENGTH_SLOTS()[(len - MIN_MATCH_LEN) % 0x100]);
  const slot = lengthSlot(LENGTH_SLOTS()[(len - MIN_MATCH_LEN) % 0x100]);
  return codesPacked(code, ((len >>> 0) - slot.base) >>> 0, slot.extraBits);
}
