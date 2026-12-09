// Made by tools/from-rust/bun.sh.
import { i64, u64, wrapI64, wrapU64 } from "dough";
import { USIZE_MAX } from "../rust/core.ts";
import type { Bytes } from "../rust/bytes.ts";
import { adler32, crc32 } from "../hash/checksums.ts";
import { copyForward } from "../highway/lanes.ts";
import type { D } from "../highway/lanes.ts";
import { bytesOf64, listed } from "../rust/buf.ts";
import { pinned } from "../rust/vec.ts";
import { divCeil, usizeOf } from "../rust/integers.ts";
import { reversed, saturatingAddUsize } from "../rust/formatting.ts";
import {
  BIT_WRITER_SLACK,
  HEADER_LEN,
  MAX_INPUT,
  MAX_STORED_LEN,
  MIN_BLOCK_LEN,
  UNKNOWN_SYSTEM,
  WINDOW_WINDOW_START,
  ZLIB_HEADER_LEN,
} from "./constants.ts";
import { BitWriterBitWriter, BlockStream, DeflateContainer, DeflateErrorErrorKind, EffortKind } from "./records.ts";
import type { Effort } from "./records.ts";
import { OneShotCompressor, OneShotOutputOutputKind, ParserMethodKind } from "./records-2.ts";
import type { OneShotOutputOutput, ParserMethod } from "./records-2.ts";
import { Scratch, Sink, ThrownDeflateErrorError, Written } from "./records-3.ts";
import { NEW_TABLE } from "./tables.ts";
import { scratchLendMemory, scratchLend_ResultUnitDeflateErrorErrorFn } from "./deflate-encoder-scratch.ts";
import { zlibHeader } from "./zlib-one-shot-wrapping.ts";
import { windowWindowDefault, windowWindowExtend, windowWindowHasRoomForBatch, windowWindowSlide } from "./deflate-encoder-window.ts";
import { blockBlockDefault, blockBlockHasRoom, blockBlockStartEmpty, blockBlockTryReserve } from "./deflate-encoder-block.ts";
import { effortCmp, parserClearAllButEntries, parserDefault, parserTryReserve, parserWanted } from "./deflate-encoder-parser.ts";
import { parserParse } from "./deflate-encoder-parser-2.ts";
import { plainHeader } from "./deflate-gzip.ts";
import { bitWriterBitWriterEndAfter } from "./zlib-one-shot-bit-writer.ts";
import { blockStreamWriteStored, blockStreamWriteTokens } from "./zlib-one-shot-block.ts";
import { sinkBytes, sinkFinish, sinkWrite } from "./zlib-one-shot-output.ts";
import { takeMemory, tryReserve, windowClear } from "./encoders-bun-deflate-encoder.ts";

/** An output length with which [`Compressor::compress`] succeeds. */
export function compressBound(cpu: D, inputLen: usize, container: DeflateContainer): usize {
  let headerLen: usize;
  switch (container) {
    case DeflateContainer.Raw: {
      headerLen = 0;
      break;
    }
    case DeflateContainer.Zlib: {
      headerLen = ZLIB_HEADER_LEN;
      break;
    }
    default: {
      headerLen = HEADER_LEN;
      break;
    }
  }
  const blocks = Math.max(divCeil(inputLen, MIN_BLOCK_LEN), 1);
  return saturatingAddUsize(inputLen, headerLen + 5 * blocks + BIT_WRITER_SLACK);
}

/** The same for a raw stream at [`Level::STORE`], or a part of one, which ends with an empty block. */
export function storedBound(cpu: D, inputLen: usize): usize {
  return saturatingAddUsize(inputLen, 5 * (0 + Math.trunc(inputLen / MAX_STORED_LEN) + 2) + BIT_WRITER_SLACK);
}

export function oneShotCompressorDefault(cpu: D): Pinned<OneShotCompressor> {
  return pinned(new OneShotCompressor(windowWindowDefault(cpu).moved(), parserDefault(cpu).moved(), blockBlockDefault(cpu).moved()));
}

export function oneShotCompressorWrite(
  cpu: D,
  oneShotCompressor: Pinned<OneShotCompressor>,
  input: Uint8Array,
  container: DeflateContainer,
  given: u8,
  output: OneShotOutputOutput,
  extent: Written,
): usize {
  "use noinline";
  let start: usize;
  if (output.kind === OneShotOutputOutputKind.Slice) {
    start = 0;
  } else {
    const vec = output.vec;
    start = vec.length;
  }
  const sink = pinned(new Sink(output, start));
  const wrap = (header: Bytes, trailer: Bytes): usize => {
    sinkWrite(cpu, sink, 0, header);
    const isWhole = extent === Written.Whole;
    const stream = pinned(new BlockStream(sink, new BitWriterBitWriter(0n, 0, header.length), isWhole));
    oneShotCompressorDeflate(cpu, oneShotCompressor, given, input, stream);
    if (!isWhole) blockStreamWriteStored(cpu, stream, NEW_TABLE(), false);
    const end = bitWriterBitWriterEndAfter(cpu, stream.writer, 0);
    sinkWrite(cpu, sink, end, trailer);
    return end + trailer.length;
  };
  let written: usize | ThrownDeflateErrorError;
  switch (container) {
    case DeflateContainer.Raw: {
      let result: usize | ThrownDeflateErrorError;
      try {
        result = wrap(NEW_TABLE(), NEW_TABLE());
      } catch (e) {
        if (!(e instanceof ThrownDeflateErrorError)) throw e;
        result = e;
      }
      written = result;
      break;
    }
    case DeflateContainer.Zlib: {
      let result: usize | ThrownDeflateErrorError;
      try {
        const x = adler32(input, 1);
        result = wrap(zlibHeader(cpu, given), reversed(listed([(x >>> 0) & 255, (x >>> 8) & 255, (x >>> 16) & 255, (x >>> 24) & 255])));
      } catch (e) {
        if (!(e instanceof ThrownDeflateErrorError)) throw e;
        result = e;
      }
      written = result;
      break;
    }
    default: {
      let result: usize | ThrownDeflateErrorError;
      try {
        let effort: u8;
        matched2: {
          if (given < 2) {
            effort = 4;
            break matched2;
          }
          switch (given) {
            case 2:
            case 3:
            case 4:
            case 5:
            case 6:
            case 7: {
              effort = 0;
              break matched2;
            }
          }
          effort = 2;
        }
        result = wrap(plainHeader(cpu, effort, UNKNOWN_SYSTEM), bytesOf64(u64(crc32(input, 0)) | wrapU64(u64(input.length >>> 0) << 32n)));
      } catch (e) {
        if (!(e instanceof ThrownDeflateErrorError)) throw e;
        result = e;
      }
      written = result;
      break;
    }
  }
  let result: usize | null;
  try {
    if (written instanceof ThrownDeflateErrorError) throw written;
    result = written;
  } catch (e) {
    if (!(e instanceof ThrownDeflateErrorError)) throw e;
    result = null;
  }
  let x: Bytes | null;
  if (result !== null) {
    const len = result as usize;
    const all = sinkBytes(cpu, sink);
    x = len <= all.length ? all.subarray(0, len) : null;
  } else {
    x = null;
  }
  if (x !== null) {
    const stream: Bytes = x as Bytes;
  }
  let result2: usize;
  try {
    if (written instanceof ThrownDeflateErrorError) throw written;
    result2 = written;
  } catch (e) {
    if (!(e instanceof ThrownDeflateErrorError)) throw e;
    result2 = 0;
  }
  sinkFinish(cpu, sink, result2);
  if (written instanceof ThrownDeflateErrorError) throw written;
  return written;
}

export function oneShotCompressorDeflate(
  cpu: D,
  oneShotCompressor: Pinned<OneShotCompressor>,
  level: u8,
  input: Uint8Array,
  stream: Pinned<BlockStream>,
): void {
  if (level === 0 || input.length <= ((55 - ((4 * level) & 255)) & 255)) {
    blockStreamWriteStored(cpu, stream, input, true);
    return;
  }
  let effort: Effort;
  switch (level) {
    case 1: {
      effort = { kind: EffortKind.LowerInText };
      break;
    }
    case 2:
    case 3:
    case 4: {
      effort = { kind: EffortKind.Low };
      break;
    }
    case 5:
    case 6: {
      effort = { kind: EffortKind.Medium };
      break;
    }
    case 7: {
      effort = { kind: EffortKind.High };
      break;
    }
    case 8:
    case 9: {
      effort = { kind: EffortKind.Highest };
      break;
    }
    default: {
      effort = { kind: EffortKind.Thorough, value: (level - 9) & 255 };
    }
  }
  const effort2: Effort = effort;
  const minLen = level === 1 ? 4 : 3;
  const method: ParserMethod = { kind: ParserMethodKind.Matches, effort: effort2, minLen } as ParserMethod;
  const window = oneShotCompressor.window;
  const block = oneShotCompressor.block;
  window.size = 0x8000;
  windowClear(cpu, window);
  block.wasFixed = false as boolean;
  blockBlockStartEmpty(cpu, block);
  for (const item of oneShotCompressor.parser.tables) {
    item.entries.length = 0;
  }
  parserClearAllButEntries(cpu, oneShotCompressor.parser);
  const parser = oneShotCompressor.parser;
  const result = scratchLend_ResultUnitDeflateErrorErrorFn(cpu, (scratch: Pinned<Scratch>): void => {
    let unread = input;
    let unwritten = input;
    const x3 = input.length;
    let x: usize;
    done2: {
      if (method.kind === ParserMethodKind.Matches) {
        const effort3 = method.effort;
        if (effortCmp(cpu, effort3, { kind: EffortKind.Highest }) > 0) {
          x = 0;
          break done2;
        }
      }
      x = MAX_INPUT;
    }
    const x2: usize = x;
    if (x3 <= x2) {
      const lent = scratchLendMemory(cpu, scratch, window, parser, block);
      copyForward(cpu, windowWindowExtend(cpu, window, input.length), input);
      const x4: true | null = parserParse(cpu, lent[0], method, window, true, false, scratch, lent[1]);
      let result: true | ThrownDeflateErrorError;
      if (x4 !== null) {
        let result2: true | ThrownDeflateErrorError;
        try {
          blockStreamWriteTokens(cpu, stream, input, lent[1], scratch, true);
          result2 = true;
        } catch (e) {
          if (!(e instanceof ThrownDeflateErrorError)) throw e;
          result2 = e;
        }
        const result22: true | ThrownDeflateErrorError = result2;
        result = result22;
      } else {
        result = new ThrownDeflateErrorError({ kind: DeflateErrorErrorKind.InsufficientSpace });
      }
      const result2: true | ThrownDeflateErrorError = result;
      takeMemory(cpu, scratch, window, lent[0], lent[1]);
      if (result2 instanceof ThrownDeflateErrorError) throw result2;
      return;
    }
    tryReserve(cpu, window, input.length);
    blockBlockTryReserve(cpu, block, USIZE_MAX, input.length);
    parserTryReserve(cpu, parser, method, window);
    for (;;) {
      let wanted: usize;
      let read: Uint8Array;
      if (!windowWindowHasRoomForBatch(cpu, window))
        windowWindowSlide(cpu, window, Math.max(((window.position - WINDOW_WINDOW_START) >>> 0) - window.size, 0));
      wanted = parserWanted(cpu, window);
      const at = Math.min(wanted, unread.length);
      const lhs = unread.subarray(0, at);
      const lhs2 = unread.subarray(at);
      const lhs3 = lhs;
      const lhs4 = lhs2;
      read = lhs3;
      unread = lhs4;
      copyForward(cpu, windowWindowExtend(cpu, window, read.length), read);
      const start = window.position;
      if (start === window.end) {
        blockStreamWriteTokens(cpu, stream, unwritten, block, scratch, true);
        return;
      }
      if (blockBlockHasRoom(cpu, block, (window.end - window.position) >>> 0)) {
        const x4: true | null = parserParse(cpu, parser, method, window, unread.length === 0, false, scratch, block);
        if (x4 === null) {
          throw new ThrownDeflateErrorError({ kind: DeflateErrorErrorKind.InsufficientSpace });
        }
        if (block.len === block.tokens.length) continue;
      }
      let data: Uint8Array;
      const len = usizeOf(wrapU64(wrapI64(i64(start) - window.blockStart)));
      const at6 = Math.min(len, unwritten.length);
      const lhs5 = unwritten.subarray(0, at6);
      const lhs6 = unwritten.subarray(at6);
      const lhs7 = lhs5;
      const lhs8 = lhs6;
      data = lhs7;
      unwritten = lhs8;
      window.blockStart = i64(start);
      blockStreamWriteTokens(cpu, stream, data, block, scratch, false);
    }
  });
  if (result instanceof ThrownDeflateErrorError) throw result;
}
