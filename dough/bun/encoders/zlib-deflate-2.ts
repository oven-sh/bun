// Made by tools/from-rust/bun.sh.
import { i64 } from "dough";
import { Ref } from "../rust/core.ts";
import type { Bytes } from "../rust/bytes.ts";
import { adler32, crc32 } from "../hash/checksums.ts";
import { copyForward } from "../highway/lanes.ts";
import type { D } from "../highway/lanes.ts";
import { pinned } from "../rust/vec.ts";
import { divCeil } from "../rust/integers.ts";
import { saturatingAddUsize } from "../rust/formatting.ts";
import { MAX_COPIED_BY_VECTORS, MAX_STORED_LEN } from "./constants.ts";
import { BorrowedBufU8, ChecksumKind, DeflateBits, DeflateContainer, DeflateProgress, Deflater } from "./records.ts";
import type { Checksum } from "./records.ts";
import { Flush, Io } from "./records-2.ts";
import type { ParserMethod } from "./records-2.ts";
import { Scratch, Strategy, ThrownZlibErrorError } from "./records-3.ts";
import {
  getCrcOfChecksum,
  getLenOfChecksum,
  getValueOfChecksum,
  withCrcOfChecksum,
  withLenOfChecksum,
  withValueOfChecksum,
} from "./members.ts";
import { windowWindowBlock, windowWindowExtend } from "./deflate-encoder-window.ts";
import { blockBlockCountExactly, blockBlockMargin, blockBlockPlan, blockBlockStartNext, blockBlockWrite } from "./deflate-encoder-block.ts";
import { parserClearAllButEntries, parserHasNoTimeForCodes } from "./deflate-encoder-parser.ts";
import {
  pendingPadToByteBoundary,
  pendingWriteEmptyBlock,
  pendingWriteStoredBlock,
  pendingWriteStoredHeader,
  pendingWrite_Fn,
} from "./zlib-deflate-pending.ts";
import { deflateMethod, ioTakeInput } from "./zlib-deflate.ts";
import { windowClear } from "./encoders-bun-deflate-encoder.ts";
import { borrowedCursorAppend_U8 } from "./encoders-core-io.ts";

export function deflaterWriteFlushMarker(cpu: D, deflater: Pinned<Deflater>, flush: Flush, io: Pinned<Io>): void {
  switch (flush) {
    case Flush.Partial: {
      pendingWriteEmptyBlock(cpu, deflater.pending, io.out);
      return;
    }
    case Flush.Sync: {
      pendingWriteStoredHeader(cpu, deflater.pending, 0, false, io.out);
      return;
    }
    case Flush.Full: {
      pendingWriteStoredHeader(cpu, deflater.pending, 0, false, io.out);
      windowClear(cpu, deflater.window);
      for (const item of deflater.parser.tables) {
        item.entries.length = 0;
      }
      parserClearAllButEntries(cpu, deflater.parser);
      return;
    }
    default: {
      return;
    }
  }
}

/** What needs no compressing. There is room for it. */
export function deflaterAddHistory(cpu: D, deflater: Pinned<Deflater>, bytes: Bytes): void {
  const room: Bytes = windowWindowExtend(cpu, deflater.window, bytes.length);
  const lent: Gc<Ref<Checksum>> = new Ref<Checksum>({ kind: ChecksumKind.None });
  const room2 = pinned(new BorrowedBufU8(room, 0));
  let out: Pinned<BorrowedBufU8> = room2;
  const x = lent.value;
  switch (x.kind) {
    case ChecksumKind.None: {
      if (bytes.length <= MAX_COPIED_BY_VECTORS) {
        borrowedCursorAppend_U8(cpu, out, bytes);
        break;
      }
      let out2: Pinned<BorrowedBufU8> = out;
      borrowedCursorAppend_U8(cpu, out2, bytes);
      break;
    }
    case ChecksumKind.Adler32: {
      let out2: Pinned<BorrowedBufU8> = out;
      borrowedCursorAppend_U8(cpu, out2, bytes);
      lent.value = withValueOfChecksum(cpu, lent.value, adler32(bytes, getValueOfChecksum(cpu, lent.value)));
      break;
    }
    case ChecksumKind.Crc32: {
      let out2: Pinned<BorrowedBufU8> = out;
      borrowedCursorAppend_U8(cpu, out2, bytes);
      lent.value = withCrcOfChecksum(cpu, lent.value, crc32(bytes, getCrcOfChecksum(cpu, lent.value)));
      lent.value = withLenOfChecksum(cpu, lent.value, (getLenOfChecksum(cpu, lent.value) + (bytes.length >>> 0)) >>> 0);
      break;
    }
  }
  deflater.window.position = deflater.window.end;
  deflater.window.blockStart = i64(deflater.window.position);
}

export function deflaterReadIntoWindow(cpu: D, source: Uint8Array, deflater: Pinned<Deflater>, io: Pinned<Io>, max: usize): void {
  const from = source.length - io.input.length;
  const input: Bytes = windowWindowExtend(cpu, deflater.window, ioTakeInput(cpu, io, max).length);
  copyForward(cpu, input, source.subarray(from, from + input.length));
  const x = deflater.checksum;
  switch (x.kind) {
    case ChecksumKind.None: {
      if (input.length <= MAX_COPIED_BY_VECTORS) {
        break;
      }
      break;
    }
    case ChecksumKind.Adler32: {
      deflater.checksum = withValueOfChecksum(cpu, deflater.checksum, adler32(input, getValueOfChecksum(cpu, deflater.checksum)));
      break;
    }
    case ChecksumKind.Crc32: {
      deflater.checksum = withCrcOfChecksum(cpu, deflater.checksum, crc32(input, getCrcOfChecksum(cpu, deflater.checksum)));
      deflater.checksum = withLenOfChecksum(
        cpu,
        deflater.checksum,
        (getLenOfChecksum(cpu, deflater.checksum) + (input.length >>> 0)) >>> 0,
      );
      break;
    }
  }
}

/** If the block ends there. */
export function deflaterHasFixedCodes(cpu: D, deflater: Pinned<Deflater>, end: u32): boolean {
  let holds: boolean = deflater.strategy === Strategy.Fixed;
  if (!holds) {
    const x: ParserMethod | null = deflateMethod(cpu, deflater.level, deflater.strategy);
    holds = x !== null && parserHasNoTimeForCodes(cpu, deflater.parser, x, deflater.window, end);
  }
  return holds;
}

/** In whichever way is shortest. It covers the window up to `end`. Returns whether there is room left. */
export function deflaterFlushBlock(
  cpu: D,
  deflater: Pinned<Deflater>,
  io: Pinned<Io>,
  end: u32,
  isLast: boolean,
  scratch: Pinned<Scratch>,
): boolean {
  let isOpen: boolean = true as boolean;
  for (;;) {
    const old = isOpen;
    isOpen = false as boolean;
    if (!old) break;
    const plan = blockBlockPlan(cpu, deflater.block, deflaterHasFixedCodes(cpu, deflater, end), scratch);
    const len = divCeil(plan.bits, 8);
    const source: Bytes | null = windowWindowBlock(cpu, deflater.window, end);
    if (source !== null && source.length + 4 < len && source.length <= MAX_STORED_LEN) {
      if ((0 + Math.trunc(source.length / 128)) * 127 + (0 + Math.trunc(blockBlockMargin(cpu, deflater.block) / 8)) >= len) {
        isOpen = blockBlockCountExactly(cpu, deflater.block);
      } else {
        pendingWriteStoredBlock(cpu, deflater.pending, source, isLast, io.out);
      }
    } else {
      pendingWrite_Fn(cpu, deflater.pending, len, io.out, (out: Pinned<BorrowedBufU8>, bits: Ref<DeflateBits>): boolean => {
        isOpen = !blockBlockWrite(cpu, deflater.block, plan, isLast, out, bits);
        return !isOpen || blockBlockCountExactly(cpu, deflater.block);
      });
    }
    let result: true | ThrownZlibErrorError;
    try {
      const result2 = deflater.pending.result;
      if (result2 instanceof ThrownZlibErrorError) throw result2;
      result = result2;
    } catch (e) {
      if (!(e instanceof ThrownZlibErrorError)) throw e;
      result = e;
    }
    isOpen &&= !(result instanceof ThrownZlibErrorError);
  }
  if (isLast) pendingPadToByteBoundary(cpu, deflater.pending, io.out);
  blockBlockStartNext(cpu, deflater.block);
  deflater.window.blockStart = i64(end);
  return !(io.out.buf.length - io.out.filled === 0);
}

/** When all of the input is in the block. */
export function deflaterFlushRest(
  cpu: D,
  deflater: Pinned<Deflater>,
  io: Pinned<Io>,
  flush: Flush,
  scratch: Pinned<Scratch>,
): DeflateProgress {
  if (flush === Flush.Finish) {
    if (deflaterFlushBlock(cpu, deflater, io, deflater.window.end, true, scratch)) return DeflateProgress.LastBlockDone;
    return DeflateProgress.LastBlockPending;
  }
  if (deflater.block.tokens.length === 0 || deflaterFlushBlock(cpu, deflater, io, deflater.window.end, false, scratch))
    return DeflateProgress.BlockDone;
  return DeflateProgress.NeedsMore;
}

/** Enough for nearly any input, with the largest window. */
export function expectedMaxLen(cpu: D, inputLen: usize, container: DeflateContainer): usize {
  const block = inputLen < 9 ? 5 : 3;
  let container2: usize;
  switch (container) {
    case DeflateContainer.Raw: {
      container2 = 0;
      break;
    }
    case DeflateContainer.Zlib: {
      container2 = 6;
      break;
    }
    default: {
      container2 = 18;
      break;
    }
  }
  return saturatingAddUsize(inputLen, divCeil(inputLen, 8) + block + container2);
}
