"use on demand";
import { ErrorKind, ThrownZlibErrorError } from "../error.ts";

/** What is put around the compressed data. */
export const enum Container {
  Raw,
  Zlib,
  Gzip,
}

/** From 0, which does not compress, to 9. */
export type Level = u8;

const LEVEL_DEFAULT: Level = 6;
export const LEVEL_BEST: Level = 9;

/** -1 is the default, as in zlib. */
export function levelTryFrom(level: i32): Level {
  switch (level) {
    case -1:
      return LEVEL_DEFAULT;
    case 0:
    case 1:
    case 2:
    case 3:
    case 4:
    case 5:
    case 6:
    case 7:
    case 8:
    case 9:
      return level & 255;
    default:
      throw new ThrownZlibErrorError({ kind: ErrorKind.InvalidParameter });
  }
}

export const enum Strategy {
  Default,
  /** No short matches, from level 7 on. */
  Filtered,
  HuffmanOnly,
  /** Only matches at a distance of 1. */
  Rle,
  /** No dynamic blocks. */
  Fixed,
}

/** From the weakest to the strongest. */
export const enum Flush {
  None,
  /** Ends the block. Up to 7 bits of it are held back. */
  Block,
  /** Adds an empty fixed block, which is enough for all of the input to be inflated. */
  Partial,
  /** Adds an empty stored block, which ends at a byte boundary with `00 00 ff ff`. */
  Sync,
  /** The same, and what follows does not refer to anything in front of it. */
  Full,
  Finish,
}

/** Why a call returned. */
export const enum Status {
  /** All of the input has been consumed, and the flush is complete. */
  NeedsInput,
  /** The output is full. To be called again with the same flush. */
  NeedsOutput,
  StreamEnd,
}

export class Options implements Value {
  constructor(
    readonly level: Level,
    readonly strategy: Strategy,
    /** 9 to 15, or 8 in a zlib container, which is taken for 9. */
    readonly windowBits: u8,
    /** 1 to 9. Below 8, fewer batches of 8 KiB make a block, and stored blocks are shorter. */
    readonly memoryLevel: u8,
  ) {}
}
