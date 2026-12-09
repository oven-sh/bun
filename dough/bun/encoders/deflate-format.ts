// Made by tools/from-rust/bun.sh.
import { int, u64 } from "dough";
import { wrappingSub } from "../rust/core.ts";
import type { D } from "../highway/lanes.ts";
import { reverseBitsU32 } from "../rust/integers.ts";
import { MAX_MATCH_LEN, MIN_MATCH_LEN } from "./constants.ts";
import { Codeword } from "./records.ts";
import { Slot } from "./records-3.ts";
import { NEAR_OFFSET_SLOTS } from "./tables-3.ts";

/** For symbol `FIRST_LENGTH_SYMBOL + index`. */
export function lengthSlot(index: usize): Slot {
  const index2 = index >>> 0;
  if (index2 < 28) return geometricSlot(index2, 2, MIN_MATCH_LEN);
  return new Slot(MAX_MATCH_LEN, 0);
}

/** Every `1 << group_bits` slots, from the third group on, slots are twice as wide. */
export function geometricSlot(index: u32, groupBits: u32, first: u32): Slot {
  const groupLen = (1 << groupBits) >>> 0;
  const extraBits2 = Math.max(0 + Math.trunc(index / groupLen) - 1, 0);
  const x = 0 + Math.trunc(index / groupLen);
  const base = x === 0 ? index : ((groupLen + (index % groupLen)) << extraBits2) >>> 0;
  return new Slot((first + base) >>> 0, extraBits2);
}

export function staticLitlenCodeword(symbol: usize): Codeword {
  let firstSymbol2: usize;
  let firstCode: u32;
  let len: u32;
  matched: {
    if (symbol < 144) {
      firstSymbol2 = 0;
      firstCode = 48;
      len = 8;
      break matched;
    }
    if (symbol >= 144 && symbol < 0x100) {
      firstSymbol2 = 144;
      firstCode = 400;
      len = 9;
      break matched;
    }
    switch (symbol) {
      case 0x100:
      case 0x101:
      case 0x102:
      case 259:
      case 0x104:
      case 261:
      case 262:
      case 263:
      case 0x108:
      case 265:
      case 266:
      case 267:
      case 268:
      case 269:
      case 270:
      case 271:
      case 0x110:
      case 273:
      case 274:
      case 275:
      case 276:
      case 277:
      case 278:
      case 279: {
        firstSymbol2 = 0x100;
        firstCode = 0;
        len = 7;
        break matched;
      }
    }
    firstSymbol2 = 280;
    firstCode = 192;
    len = 8;
  }
  const code = (firstCode + ((symbol - firstSymbol2) >>> 0)) >>> 0;
  return new Codeword(reverseBitsU32(code) >>> ((32 - len) >>> 0), len);
}

export function offsetSlotOf(cpu: D, offset: usize): usize {
  "use inline";
  const shift = (0x100 - (offset >>> 0)) >>> 29;
  const near = int(u64(wrappingSub(offset, 1)) >> u64(shift));
  return NEAR_OFFSET_SLOTS()[near % 0x100] + 2 * shift;
}
