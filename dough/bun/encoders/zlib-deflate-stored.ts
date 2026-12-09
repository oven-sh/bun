// Made by tools/from-rust/bun.sh.
import { i64, wrapI64 } from "dough";
import { NOTHING } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { adler32, crc32 } from "../hash/checksums.ts";
import type { D } from "../highway/lanes.ts";
import { divCeil } from "../rust/integers.ts";
import { MAX_COPIED_BY_VECTORS, MAX_STORED_LEN, WINDOW_WINDOW_START } from "./constants.ts";
import { BorrowedBufU8, ChecksumKind, DeflateProgress, Deflater } from "./records.ts";
import { Flush, Io } from "./records-2.ts";
import {
  getCrcOfChecksum,
  getLenOfChecksum,
  getValueOfChecksum,
  withCrcOfChecksum,
  withLenOfChecksum,
  withValueOfChecksum,
} from "./members.ts";
import { windowWindowBlock, windowWindowSlide } from "./deflate-encoder-window.ts";
import { parserClearAllButEntries } from "./deflate-encoder-parser.ts";
import { pendingWriteStoredBlock, pendingWriteStoredHeader } from "./zlib-deflate-pending.ts";
import { ioTakeInput } from "./zlib-deflate.ts";
import { deflaterAddHistory, deflaterReadIntoWindow } from "./zlib-deflate-2.ts";
import { windowClear } from "./encoders-bun-deflate-encoder.ts";
import { borrowedCursorAppend_U8 } from "./encoders-core-io.ts";

/** Blocks go straight to the output if they can be large enough there, and through `pending` if not. */
export function deflaterStore(cpu: D, source: Uint8Array, deflater: Pinned<Deflater>, io: Pinned<Io>, flush: Flush): DeflateProgress {
  const size = deflater.window.size;
  const minBlock = Math.min(deflater.pending.size - 5, size);
  const input = io.input;
  let isLast: boolean = false as boolean;
  while (!isLast) {
    const headerLen = divCeil(deflater.pending.bits.count + 3, 8) + 4;
    const x = io.out.buf.length - io.out.filled;
    if (!(x >= headerLen)) break;
    const room = x - headerLen;
    const inWindow: Bytes = windowWindowBlock(cpu, deflater.window, deflater.window.position) ?? NOTHING;
    const available = inWindow.length + io.input.length;
    const len = Math.min(Math.min(MAX_STORED_LEN, available), room);
    if (len < minBlock && ((len === 0 && flush !== Flush.Finish) || (flush as Flush) === Flush.None || len !== available)) break;
    isLast = (flush as Flush) === Flush.Finish && len === available;
    pendingWriteStoredHeader(cpu, deflater.pending, len, isLast, io.out);
    const fromWindow: Bytes = len <= inWindow.length ? inWindow.subarray(0, len) : inWindow;
    borrowedCursorAppend_U8(cpu, io.out, fromWindow);
    const fromInput: Bytes = ioTakeInput(cpu, io, len - fromWindow.length);
    deflater.window.blockStart = wrapI64(deflater.window.blockStart + i64(fromWindow.length));
    let out: Pinned<BorrowedBufU8> = io.out;
    const x2 = deflater.checksum;
    switch (x2.kind) {
      case ChecksumKind.None: {
        if (fromInput.length <= MAX_COPIED_BY_VECTORS) {
          borrowedCursorAppend_U8(cpu, out, fromInput);
          break;
        }
        let out2: Pinned<BorrowedBufU8> = out;
        borrowedCursorAppend_U8(cpu, out2, fromInput);
        break;
      }
      case ChecksumKind.Adler32: {
        let out2: Pinned<BorrowedBufU8> = out;
        borrowedCursorAppend_U8(cpu, out2, fromInput);
        deflater.checksum = withValueOfChecksum(cpu, deflater.checksum, adler32(fromInput, getValueOfChecksum(cpu, deflater.checksum)));
        break;
      }
      case ChecksumKind.Crc32: {
        let out2: Pinned<BorrowedBufU8> = out;
        borrowedCursorAppend_U8(cpu, out2, fromInput);
        deflater.checksum = withCrcOfChecksum(cpu, deflater.checksum, crc32(fromInput, getCrcOfChecksum(cpu, deflater.checksum)));
        deflater.checksum = withLenOfChecksum(
          cpu,
          deflater.checksum,
          (getLenOfChecksum(cpu, deflater.checksum) + (fromInput.length >>> 0)) >>> 0,
        );
        break;
      }
    }
  }
  const at = input.length - io.input.length;
  const copied: Bytes = input.subarray(0, at);
  if (copied.length >= size) {
    const start = copied.length - size;
    windowClear(cpu, deflater.window);
    for (const item of deflater.parser.tables) {
      item.entries.length = 0;
    }
    parserClearAllButEntries(cpu, deflater.parser);
    deflaterAddHistory(cpu, deflater, copied.subarray(start));
  } else if (copied.length !== 0) {
    if (deflaterRoom(cpu, deflater) <= copied.length) windowWindowSlide(cpu, deflater.window, deflater.window.size);
    deflaterAddHistory(cpu, deflater, copied);
  }
  if (isLast) return DeflateProgress.LastBlockDone;
  const isFlush = !((flush as Flush) === Flush.None);
  if (
    isFlush &&
    !((flush as Flush) === Flush.Finish) &&
    io.input.length === 0 &&
    deflater.window.blockStart === i64(deflater.window.position)
  )
    return DeflateProgress.BlockDone;
  if (
    io.input.length > deflaterRoom(cpu, deflater) &&
    deflater.window.blockStart >= i64((WINDOW_WINDOW_START + deflater.window.size) >>> 0)
  )
    windowWindowSlide(cpu, deflater.window, deflater.window.size);
  deflaterReadIntoWindow(cpu, source, deflater, io, deflaterRoom(cpu, deflater));
  deflater.window.position = deflater.window.end;
  const room = Math.min(deflater.pending.size - (divCeil(deflater.pending.bits.count + 3, 8) + 4), MAX_STORED_LEN);
  const left: Bytes = windowWindowBlock(cpu, deflater.window, deflater.window.position) ?? NOTHING;
  if (isFlush || left.length >= Math.min(room, size)) {
    const block: Bytes = room <= left.length ? left.subarray(0, room) : left;
    isLast = (flush as Flush) === Flush.Finish && io.input.length === 0 && block.length === left.length;
    pendingWriteStoredBlock(cpu, deflater.pending, block, isLast, io.out);
    deflater.window.blockStart = wrapI64(deflater.window.blockStart + i64(block.length));
  }
  if (isLast) return DeflateProgress.LastBlockPending;
  return DeflateProgress.NeedsMore;
}

export function deflaterRoom(cpu: D, deflater: Pinned<Deflater>): usize {
  return (((WINDOW_WINDOW_START + (Math.imul(2, deflater.window.size) >>> 0)) >>> 0) - deflater.window.end) >>> 0;
}
