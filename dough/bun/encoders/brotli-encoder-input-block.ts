// Made by tools/from-rust/bun.sh.
import { int, load64, u64, wrapU64 } from "dough";
import type { Bytes } from "../rust/bytes.ts";
import type { D } from "../highway/lanes.ts";
import { pinned } from "../rust/vec.ts";
import { WINDOW_GAP } from "./constants.ts";
import { InputBlock, Params } from "./records-2.ts";
import { PreparedDictionary, Query, Window } from "./records-3.ts";
import { bytesAt_8 } from "./brotli-encoder-matching.ts";

export function newInputBlock(
  cpu: D,
  window: Window,
  position: usize,
  length: usize,
  isLast: boolean,
  params: Pinned<Params>,
  dictionary: PreparedDictionary | null,
): Pinned<InputBlock> {
  return pinned(
    new InputBlock(
      window,
      position,
      length,
      isLast,
      params,
      dictionary,
      int(wrapU64(1n << u64(params.windowBits))) - WINDOW_GAP,
      dictionary !== null ? dictionary.bytes.length : 0,
    ),
  );
}

export function inputBlockDataFrom(cpu: D, inputBlock: Pinned<InputBlock>, position: usize): Bytes {
  "use inline";
  return inputBlock.window.bytes.subarray(
    (position & inputBlock.window.mask) >>> 0,
    ((position & inputBlock.window.mask) >>> 0) + (inputBlock.position + inputBlock.length - position),
  );
}

export function inputBlockQueryAt(cpu: D, inputBlock: Pinned<InputBlock>, position: usize): Query {
  return new Query(
    inputBlockDataFrom(cpu, inputBlock, position),
    load64(bytesAt_8(cpu, inputBlock.window.bytes, (position & inputBlock.window.mask) >>> 0), 0),
    (~position & inputBlock.window.mask) >>> 0,
    Math.min(position + inputBlock.params.streamOffset, inputBlock.maxBackwardDistance),
    inputBlock.params.distance.maxDistance,
  );
}
