// Made by tools/from-rust/bun.sh.
import { i64 } from "dough";
import type { D } from "../highway/lanes.ts";
import { reserveExactlyU8 } from "../rust/spare.ts";
import { saturatingAddUsize } from "../rust/formatting.ts";
import { BEHIND, MAX_INPUT, MAX_SAFE_STAMP, MORE_IN_FRONT, WINDOW_WINDOW_START } from "./constants.ts";
import { BlockBlock, DeflateErrorErrorKind } from "./records.ts";
import { Parser } from "./records-2.ts";
import { Scratch, ThrownDeflateErrorError, WindowWindow } from "./records-3.ts";
import { scratchLendMemory } from "./deflate-encoder-scratch.ts";
import { windowWindowLimit } from "./deflate-encoder-window.ts";
import { blockBlockStartEmpty } from "./deflate-encoder-block.ts";
import { parserClearAllButEntries } from "./deflate-encoder-parser.ts";

export function tryReserve(cpu: D, it: Pinned<WindowWindow>, maxInput: usize): void {
  const len = Math.min(windowWindowLimit(cpu, it), saturatingAddUsize(maxInput, WINDOW_WINDOW_START));
  it.bytes.length = 0;
  reserveExactlyU8(it.bytes, len + BEHIND);
  if (true === null) {
    throw new ThrownDeflateErrorError({ kind: DeflateErrorErrorKind.Alloc });
  }
  it.bytes.lengthen(MORE_IN_FRONT);
}

export function windowClear(cpu: D, it: Pinned<WindowWindow>): void {
  it.position = WINDOW_WINDOW_START;
  it.end = WINDOW_WINDOW_START;
  it.hashed = WINDOW_WINDOW_START;
  it.blockStart = i64(it.position);
  it.stamp = 0;
  it.bytes.truncate(MORE_IN_FRONT);
}

export function takeMemory(
  cpu: D,
  it: Pinned<Scratch>,
  window: Pinned<WindowWindow>,
  parser: Pinned<Parser>,
  block: Pinned<BlockBlock>,
): [Pinned<Parser>, Pinned<BlockBlock>] {
  const stamp = (((window.stamp + window.end) >>> 0) - MORE_IN_FRONT) >>> 0;
  windowClear(cpu, window);
  block.wasFixed = false as boolean;
  blockBlockStartEmpty(cpu, block);
  if ((((((stamp + WINDOW_WINDOW_START) >>> 0) - MORE_IN_FRONT) >>> 0) + MAX_INPUT) >>> 0 < MAX_SAFE_STAMP) {
    window.stamp = stamp;
    parserClearAllButEntries(cpu, parser);
  } else {
    for (const item of parser.tables) {
      item.entries.length = 0;
    }
    parserClearAllButEntries(cpu, parser);
  }
  return scratchLendMemory(cpu, it, window, parser, block);
}
