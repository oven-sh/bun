"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import { saturatingAddUsize } from "../../../rust/formatting.ts";
import { Written } from "../../bun-core/round-trip.ts";
import { compressorWrite } from "../../model/zlib/one-shot.ts";
import { Container } from "../deflate/index.ts";
import { MAX_STORED_LEN } from "../format.ts";
import { SLACK } from "./bit-writer.ts";
import type { Output } from "./output.ts";

/** From 0, which only stores, to `Level.MAX`. */
export type Level = u8;

export const LEVEL_STORE: Level = 0;
export const LEVEL_DEFAULT: Level = 6;
export const LEVEL_MAX: u8 = 12;

export function newLevel(level: i32): Level | null {
  "use inline";
  if (!(level >= 0 && level <= 255)) return null;
  return level <= LEVEL_MAX ? level : null;
}

/** The same for a raw stream at `Level.STORE`, or a part of one, which ends with an empty block. */
export function storedBound(inputLen: usize): usize {
  "use inline";
  return saturatingAddUsize(inputLen, 5 * (Math.trunc(inputLen / MAX_STORED_LEN) + 2) + SLACK);
}

/** Returns how many bytes it wrote. It may take up to 8 bytes more room than that. */
export function compressorCompress(input: Bytes, container: Container, level: Level, output: Output): usize {
  return compressorWrite(input, container, level, output, Written.Whole);
}

/** The same for a raw stream that has not ended: more blocks can follow its last, empty one, whose 5 bytes `compressBound` does not count. */
export function compressorCompressPart(input: Bytes, level: Level, output: Output): usize {
  return compressorWrite(input, Container.Raw, level, output, Written.Flushed);
}
