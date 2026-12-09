// Made by tools/from-rust/bun.sh.
import type { D } from "../highway/lanes.ts";
import { Buf } from "../rust/buf.ts";
import { pinned } from "../rust/vec.ts";
import { defined } from "../rust/pointers.ts";
import { reserveExactlyU8 } from "../rust/spare.ts";
import { DEFLATE_SCRATCH_LEN, DYNAMIC_UNMADE, MAX_INPUT } from "./constants.ts";
import { BlockBlock, DeflateErrorErrorKind, DeflateProgress, EffortKind } from "./records.ts";
import type { Effort } from "./records.ts";
import { LocalKeyCellOptionBoxScratch, Parser, ParserMethodKind } from "./records-2.ts";
import {
  Scratch,
  ThrownAccessError,
  ThrownAllocError,
  ThrownAllocError_2,
  ThrownDeflateErrorError,
  ThrownZlibErrorError,
  WindowWindow,
} from "./records-3.ts";
import { FIXED } from "./tables.ts";
import { newWindowWindow, windowWindowDefault } from "./deflate-encoder-window.ts";
import { blockBlockDefault, blockBlockTryReserve } from "./deflate-encoder-block.ts";
import { deflateBriefly } from "../highway/deflate/parse.ts";
import { parserDefault, parserTryReserve } from "./deflate-encoder-parser.ts";
import { tryReserve } from "./encoders-bun-deflate-encoder.ts";

let SCRATCH_SPARE_HERE: PerThread<Pinned<LocalKeyCellOptionBoxScratch> | null> = null;
export function SCRATCH_SPARE(cpu: D): Pinned<LocalKeyCellOptionBoxScratch> {
  return (SCRATCH_SPARE_HERE ??= pinned(
    new LocalKeyCellOptionBoxScratch(undefined, (): Pinned<Scratch> | null => DEFLATE_ENCODER_SCRATCH_SPARE___RUST_STD_INTERNAL_INIT(cpu)),
  ));
}

export function newScratch(cpu: D): Pinned<Scratch> {
  "use cold";
  const parsing = pinned(new Buf());
  reserveExactlyU8(parsing, DEFLATE_SCRATCH_LEN);
  if (true === null) {
    throw new ThrownDeflateErrorError({ kind: DeflateErrorErrorKind.Alloc });
  }
  let result: Pinned<Scratch> | ThrownAllocError_2;
  try {
    result = pinned(
      new Scratch(parsing.moved(), DYNAMIC_UNMADE, FIXED().copy(), [windowWindowDefault(cpu), parserDefault(cpu), blockBlockDefault(cpu)]),
    );
  } catch (e) {
    if (!(e instanceof ThrownAllocError_2)) throw e;
    result = e;
  }
  let x: Pinned<Scratch>;
  try {
    let result2: Pinned<Scratch>;
    try {
      if (result instanceof ThrownAllocError_2) throw result;
      result2 = result;
    } catch (e) {
      if (!(e instanceof ThrownAllocError_2)) throw e;
      throw new ThrownAllocError(true);
    }
    x = result2;
  } catch (e) {
    if (!(e instanceof ThrownAllocError)) throw e;
    throw new ThrownDeflateErrorError({ kind: DeflateErrorErrorKind.Alloc });
  }
  const x2 = x.forOneBatch;
  const window = x2[0];
  const parser = x2[1];
  const block = x2[2];
  const effort: Effort = { kind: EffortKind.High } as Effort;
  const minLen = 3 as u8;
  window.become(newWindowWindow(cpu, 15));
  tryReserve(cpu, window, MAX_INPUT);
  deflateBriefly(true);
  parserTryReserve(cpu, parser, { kind: ParserMethodKind.Matches, effort, minLen }, window);
  blockBlockTryReserve(cpu, block, 0, MAX_INPUT);
  return x;
}

export function scratchLend_ResultDeflateProgressZlibErrorErrorFn(
  cpu: D,
  borrow: (a: Pinned<Scratch>) => DeflateProgress,
): DeflateProgress | ThrownZlibErrorError {
  let result: Pinned<Scratch> | null | undefined;
  try {
    const self = SCRATCH_SPARE(cpu);
    if (self.value === undefined) self.value = self.init();
    const old = defined(self.value);
    self.value = null as Pinned<Scratch> | null | undefined;
    result = old;
  } catch (e) {
    if (!(e instanceof ThrownAccessError)) throw e;
    result = undefined;
  }
  const spare: Pinned<Scratch> | null = result !== undefined ? result : null;
  const scratch = spare !== null ? spare : newScratch(cpu);
  let result2: DeflateProgress | ThrownZlibErrorError;
  try {
    result2 = borrow(scratch);
  } catch (e) {
    if (!(e instanceof ThrownZlibErrorError)) throw e;
    result2 = e;
  }
  let result3: true | ThrownAccessError;
  try {
    const self = SCRATCH_SPARE(cpu);
    if (self.value === undefined) self.value = self.init();
    self.value = scratch;
    result3 = true;
  } catch (e) {
    if (!(e instanceof ThrownAccessError)) throw e;
    result3 = e;
  }
  return result2;
}

export function scratchLend_ResultUnitDeflateErrorErrorFn(cpu: D, borrow: (a: Pinned<Scratch>) => void): true | ThrownDeflateErrorError {
  let result: Pinned<Scratch> | null | undefined;
  try {
    const self = SCRATCH_SPARE(cpu);
    if (self.value === undefined) self.value = self.init();
    const old = defined(self.value);
    self.value = null as Pinned<Scratch> | null | undefined;
    result = old;
  } catch (e) {
    if (!(e instanceof ThrownAccessError)) throw e;
    result = undefined;
  }
  const spare: Pinned<Scratch> | null = result !== undefined ? result : null;
  const scratch = spare !== null ? spare : newScratch(cpu);
  let result2: true | ThrownDeflateErrorError;
  try {
    borrow(scratch);
    result2 = true;
  } catch (e) {
    if (!(e instanceof ThrownDeflateErrorError)) throw e;
    result2 = e;
  }
  let result3: true | ThrownAccessError;
  try {
    const self = SCRATCH_SPARE(cpu);
    if (self.value === undefined) self.value = self.init();
    self.value = scratch;
    result3 = true;
  } catch (e) {
    if (!(e instanceof ThrownAccessError)) throw e;
    result3 = e;
  }
  return result2;
}

export function DEFLATE_ENCODER_SCRATCH_SPARE___RUST_STD_INTERNAL_INIT(cpu: D): Pinned<Scratch> | null {
  return null;
}

/** All three are clear. */
export function scratchLendMemory(
  cpu: D,
  scratch: Pinned<Scratch>,
  window: Pinned<WindowWindow>,
  parser: Pinned<Parser>,
  block: Pinned<BlockBlock>,
): [Pinned<Parser>, Pinned<BlockBlock>] {
  const old = pinned(scratch.forOneBatch[0].bytes.moved());
  scratch.forOneBatch[0].bytes.become(window.bytes.moved());
  window.bytes.become(old);
  const old2 = scratch.forOneBatch[0].stamp;
  scratch.forOneBatch[0].stamp = window.stamp;
  window.stamp = old2;
  const had = scratch.forOneBatch;
  scratch.forOneBatch = [had[0], parser, block];
  return [had[1], had[2]];
}
