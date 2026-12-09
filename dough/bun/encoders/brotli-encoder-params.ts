// Made by tools/from-rust/bun.sh.
import { int, u64, wrapU64 } from "dough";
import type { D } from "../highway/lanes.ts";
import { pinned } from "../rust/vec.ts";
import {
  FAST_WINDOW_BITS,
  LARGE_MAX_WINDOW_BITS,
  MAX_BLOCK_BITS,
  MAX_QUALITY,
  MAX_WINDOW_BITS,
  MIN_BLOCK_BITS,
  MIN_QUALITY,
  MIN_WINDOW_BITS,
  MODE_FONT,
  WINDOW_GAP,
} from "./constants.ts";
import { BitWriterBits } from "./records.ts";
import { Params } from "./records-2.ts";
import { Requested } from "./records-3.ts";
import { BIT_WRITER_BITS_EMPTY } from "./tables.ts";
import { newDistanceParams } from "./brotli-format.ts";

export function requestedDefault(cpu: D): Pinned<Requested> {
  return pinned(new Requested(0, MAX_QUALITY, 22, 0, false, 0, false, 0, 0, 0));
}

export function requestedSet(cpu: D, requested: Pinned<Requested>, key: u32, value: u32): boolean {
  matched: {
    switch (key) {
      case 0: {
        requested.mode = value;
        break matched;
      }
      case 1: {
        requested.quality = value | 0;
        break matched;
      }
      case 2: {
        requested.windowBits = value | 0;
        break matched;
      }
      case 3: {
        requested.blockBits = value | 0;
        break matched;
      }
      case 4: {
        if (value <= 1) {
          requested.disableLiteralContextModeling = value !== 0;
          break matched;
        }
        break;
      }
      case 5: {
        requested.sizeHint = value;
        break matched;
      }
      case 6: {
        requested.largeWindow = value !== 0;
        break matched;
      }
      case 7: {
        requested.postfixBits = value;
        break matched;
      }
      case 8: {
        requested.directCodes = value;
        break matched;
      }
      case 9: {
        if (value <= 0x40000000) {
          requested.streamOffset = value;
          break matched;
        }
        break;
      }
    }
    return false;
  }
  return true;
}

export function newParams(cpu: D, requested: Pinned<Requested>): Pinned<Params> {
  const quality = Math.min(Math.max(requested.quality, MIN_QUALITY), MAX_QUALITY) >>> 0;
  const largeWindow = requested.largeWindow && quality > 2;
  const maxWindowBits = largeWindow ? LARGE_MAX_WINDOW_BITS : MAX_WINDOW_BITS;
  const windowBits = Math.min(Math.max(requested.windowBits, MIN_WINDOW_BITS), maxWindowBits) >>> 0;
  let blockBits: u32;
  if (quality < 2) {
    blockBits = Math.min(windowBits, 16);
  } else if (quality < 4) {
    blockBits = 16;
  } else if (quality >= 10 && (requested.blockBits as i32) === 0) {
    blockBits = Math.min(Math.max(windowBits, MIN_BLOCK_BITS), 18);
  } else if (quality >= 10) {
    const bits = requested.blockBits as i32;
    blockBits = Math.min(Math.max(bits, MIN_BLOCK_BITS), 18) >>> 0;
  } else if ((requested.blockBits as i32) === 0) {
    blockBits = 16;
  } else {
    const bits = requested.blockBits as i32;
    blockBits = Math.min(Math.max(bits, MIN_BLOCK_BITS), MAX_BLOCK_BITS) >>> 0;
  }
  const windowBits2 = quality < 2 && requested.streamOffset === 0 ? Math.max(windowBits, FAST_WINDOW_BITS) : windowBits;
  let postfixBits: u32;
  let directCodes: u32;
  if (quality < 4) {
    postfixBits = 0;
    directCodes = 0;
  } else if (requested.mode === MODE_FONT) {
    postfixBits = 1;
    directCodes = 12;
  } else {
    done3: {
      if (requested.postfixBits <= 3 && requested.directCodes <= 120) {
        const postfix = requested.postfixBits as u32;
        const direct = requested.directCodes as u32;
        if ((((direct >>> postfix) & 15) << postfix) >>> 0 === direct) {
          postfixBits = postfix;
          directCodes = direct;
          break done3;
        }
      }
      postfixBits = 0;
      directCodes = 0;
    }
  }
  return pinned(
    new Params(
      quality,
      windowBits2,
      blockBits,
      Math.min(requested.streamOffset, int(wrapU64(1n << u64(windowBits2))) - WINDOW_GAP),
      requested.sizeHint,
      requested.disableLiteralContextModeling,
      largeWindow,
      newDistanceParams(postfixBits, directCodes, largeWindow),
    ),
  );
}

export function paramsStreamHeader(cpu: D, params: Pinned<Params>): BitWriterBits {
  const windowBits: u64 = u64(params.windowBits);
  {
    if (params.streamOffset !== 0) return BIT_WRITER_BITS_EMPTY;
    if (params.largeWindow) return new BitWriterBits(14, wrapU64(windowBits << 8n) | 17n);
    switch (windowBits) {
      case 16n: {
        return new BitWriterBits(1, 0n);
      }
      case 17n: {
        return new BitWriterBits(7, 1n);
      }
    }
    if (windowBits >= 18n) return new BitWriterBits(4, wrapU64(wrapU64(windowBits - 17n) << 1n) | 1n);
    return new BitWriterBits(7, wrapU64(wrapU64(windowBits - 8n) << 4n) | 1n);
  }
}
