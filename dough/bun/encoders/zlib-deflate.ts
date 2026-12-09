// Made by tools/from-rust/bun.sh.
import { bitOf, i64, load16, u64, wrapI64 } from "dough";
import { Ref, USIZE_MAX } from "../rust/core.ts";
import { NOTHING } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { adler32 } from "../hash/checksums.ts";
import type { D } from "../highway/lanes.ts";
import { Buf, listed } from "../rust/buf.ts";
import { pinned } from "../rust/vec.ts";
import { log32 } from "../rust/integers.ts";
import { orderOfOptions, reversed } from "../rust/formatting.ts";
import { swapped16 } from "../rust/rare.ts";
import {
  DEFLATE_LEVEL_DEFAULT,
  FORMAT_MIN_WINDOW_BITS,
  MAX_INPUT,
  SYSTEM,
  WINDOW_WINDOW_START,
  ZLIB_HEADER_DIVISOR,
  ZLIB_PRESET_DICTIONARY,
} from "./constants.ts";
import {
  BorrowedBufU8,
  ChecksumKind,
  DeflateContainer,
  DeflateErrorErrorKind,
  DeflatePhaseKind,
  DeflateProgress,
  DeflateStatus,
  Deflater,
  EffortKind,
} from "./records.ts";
import type { DeflateErrorError, DeflatePhase, Effort } from "./records.ts";
import { Flush, Io, Options, ParserMethodKind } from "./records-2.ts";
import type { ParserMethod } from "./records-2.ts";
import {
  Pending,
  Scratch,
  Strategy,
  ThrownAllocError_2,
  ThrownDeflateErrorError,
  ThrownZlibErrorError,
  ZlibErrorErrorKind,
} from "./records-3.ts";
import { CHECKSUM_GZIP, CHECKSUM_ZLIB, DEFLATE_METHOD } from "./tables.ts";
import { scratchLendMemory, scratchLend_ResultDeflateProgressZlibErrorErrorFn } from "./deflate-encoder-scratch.ts";
import { newWindowWindow, windowWindowHasRoomForBatch, windowWindowSlide } from "./deflate-encoder-window.ts";
import { deflaterStore } from "./zlib-deflate-stored.ts";
import { blockBlockDefault, blockBlockHasRoom, blockBlockStartEmpty, blockBlockTryReserve } from "./deflate-encoder-block.ts";
import { effortCmp, parserClearAllButEntries, parserDefault, parserTryReserve, parserWanted } from "./deflate-encoder-parser.ts";
import { parserParse } from "./deflate-encoder-parser-2.ts";
import { pendingAppend, pendingClear, pendingHandOut, pendingPadToByteBoundary, pendingPut } from "./zlib-deflate-pending.ts";
import { deflateBitsDefault } from "./highway-deflate.ts";
import {
  deflaterAddHistory,
  deflaterFlushBlock,
  deflaterFlushRest,
  deflaterReadIntoWindow,
  deflaterWriteFlushMarker,
} from "./zlib-deflate-2.ts";
import { takeMemory, tryReserve, windowClear } from "./encoders-bun-deflate-encoder.ts";

/** -1 is the default, as in zlib. */
export function deflateLevelTryFrom(cpu: D, level: i32): u8 {
  switch (level) {
    case -1: {
      return DEFLATE_LEVEL_DEFAULT;
    }
    case 0:
    case 1:
    case 2:
    case 3:
    case 4:
    case 5:
    case 6:
    case 7:
    case 8:
    case 9: {
      return level & 255;
    }
    default: {
      throw new ThrownZlibErrorError({ kind: ZlibErrorErrorKind.InvalidParameter });
    }
  }
}

/** zlib's numbers. */
export function strategyTryFrom(cpu: D, strategy: i32): Strategy {
  let x: Strategy;
  switch (strategy) {
    case 0: {
      x = Strategy.Default;
      break;
    }
    case 1: {
      x = Strategy.Filtered;
      break;
    }
    case 2: {
      x = Strategy.HuffmanOnly;
      break;
    }
    case 3: {
      x = Strategy.Rle;
      break;
    }
    case 4: {
      x = Strategy.Fixed;
      break;
    }
    default: {
      throw new ThrownZlibErrorError({ kind: ZlibErrorErrorKind.InvalidParameter });
    }
  }
  return x;
}

/** `None` stores. */
export function deflateMethod(cpu: D, level: u8, strategy: Strategy): ParserMethod | null {
  let effort: Effort;
  let minLen: u8;
  matched: {
    switch (level) {
      case 0: {
        return null;
      }
      case 1: {
        if (strategy !== Strategy.Fixed) {
          effort = { kind: EffortKind.Lowest };
          minLen = 4;
          break matched;
        }
        break;
      }
      case 3:
      case 4: {
        if ((strategy as Strategy) === Strategy.Fixed) {
          effort = { kind: EffortKind.Medium };
          minLen = 4;
          break matched;
        }
        break;
      }
    }
    switch (level) {
      case 1:
      case 2: {
        effort = { kind: EffortKind.Lower };
        minLen = 4;
        break matched;
      }
      case 3:
      case 4: {
        effort = { kind: EffortKind.Low };
        minLen = 4;
        break matched;
      }
      case 5:
      case 6: {
        effort = { kind: EffortKind.Medium };
        minLen = 4;
        break matched;
      }
      case 7:
      case 8: {
        effort = { kind: EffortKind.High };
        minLen = 4;
        break matched;
      }
    }
    effort = { kind: EffortKind.Highest };
    minLen = 3;
  }
  const x2 = strategy as Strategy;
  let x: ParserMethod;
  matched2: {
    switch (x2) {
      case Strategy.HuffmanOnly: {
        x = { kind: ParserMethodKind.Literals };
        break matched2;
      }
      case Strategy.Rle: {
        x = { kind: ParserMethodKind.Runs };
        break matched2;
      }
      case Strategy.Filtered: {
        if (level >= 7) {
          x = { kind: ParserMethodKind.Matches, effort, minLen: 6 };
          break matched2;
        }
        break;
      }
    }
    x = { kind: ParserMethodKind.Matches, effort, minLen };
  }
  return x;
}

export function ioTakeInput(cpu: D, io: Pinned<Io>, max: usize): Bytes {
  let taken: Bytes;
  const at = Math.min(max, io.input.length);
  const lhs = io.input.subarray(0, at);
  const lhs2 = io.input.subarray(at);
  const lhs3 = lhs;
  const lhs4 = lhs2;
  taken = lhs3;
  io.input = lhs4;
  return taken;
}

export function zlibDeflateNewDeflater(cpu: D, container: DeflateContainer, options: Options): Pinned<Deflater> {
  let windowBits: u8;
  if ((options.windowBits as u8) === FORMAT_MIN_WINDOW_BITS && container === DeflateContainer.Zlib) {
    windowBits = FORMAT_MIN_WINDOW_BITS + 1;
  } else if (options.windowBits >= 9 && options.windowBits <= 15) {
    const bits = options.windowBits as u8;
    windowBits = bits;
  } else {
    throw new ThrownZlibErrorError({ kind: ZlibErrorErrorKind.InvalidParameter });
  }
  if (!(options.memoryLevel >= 1 && options.memoryLevel <= 9)) {
    throw new ThrownZlibErrorError({ kind: ZlibErrorErrorKind.InvalidParameter });
  }
  let result: Pinned<Deflater>;
  try {
    result = pinned(
      new Deflater(
        container,
        options.level,
        options.strategy,
        { kind: DeflatePhaseKind.Header, dictionaryId: null },
        false,
        null,
        { kind: ChecksumKind.None },
        newWindowWindow(cpu, windowBits).moved(),
        parserDefault(cpu),
        blockBlockDefault(cpu),
        new Pending(new Buf(), 0, deflateBitsDefault(cpu), (0x100 << options.memoryLevel) >>> 0, true),
      ),
    );
  } catch (e) {
    if (!(e instanceof ThrownAllocError_2)) throw e;
    throw new ThrownZlibErrorError({ kind: ZlibErrorErrorKind.Alloc });
  }
  return result;
}

/** Not before it is needed. */
export function deflaterAllocate(cpu: D, deflater: Pinned<Deflater>): void {
  if (deflater.window.bytes.room.length === 0) {
    try {
      blockBlockTryReserve(cpu, deflater.block, 0 + Math.trunc((deflater.pending.size * 3) / 16), USIZE_MAX);
    } catch (e) {
      if (!(e instanceof ThrownDeflateErrorError)) throw e;
      const x2: DeflateErrorError = e.error;
      throw new ThrownZlibErrorError(
        x2.kind === DeflateErrorErrorKind.Alloc ? { kind: ZlibErrorErrorKind.Alloc } : { kind: ZlibErrorErrorKind.Internal },
      );
    }
    const window = newWindowWindow(cpu, log32(deflater.window.size));
    try {
      tryReserve(cpu, window, USIZE_MAX);
    } catch (e) {
      if (!(e instanceof ThrownDeflateErrorError)) throw e;
      const x2: DeflateErrorError = e.error;
      throw new ThrownZlibErrorError(
        x2.kind === DeflateErrorErrorKind.Alloc ? { kind: ZlibErrorErrorKind.Alloc } : { kind: ZlibErrorErrorKind.Internal },
      );
    }
    const method: ParserMethod | null = deflateMethod(cpu, deflater.level, deflater.strategy);
    if (method !== null) {
      try {
        parserTryReserve(cpu, deflater.parser, method, window);
      } catch (e) {
        if (!(e instanceof ThrownDeflateErrorError)) throw e;
        const x2: DeflateErrorError = e.error;
        throw new ThrownZlibErrorError(
          x2.kind === DeflateErrorErrorKind.Alloc ? { kind: ZlibErrorErrorKind.Alloc } : { kind: ZlibErrorErrorKind.Internal },
        );
      }
    }
    deflater.window.become(window);
  }
}

/** For another stream, for which it is like a new one with the last parameters. */
export function deflaterReset(cpu: D, deflater: Pinned<Deflater>): void {
  deflater.phase = { kind: DeflatePhaseKind.Header, dictionaryId: null } as DeflatePhase;
  deflater.hasStarted = false as boolean;
  deflater.lastFlush = null as Flush | null;
  const hasMemory = deflater.window.bytes.room.length !== 0;
  windowClear(cpu, deflater.window);
  for (const item of deflater.parser.tables) {
    item.entries.length = 0;
  }
  if (hasMemory) parserClearAllButEntries(cpu, deflater.parser);
  deflater.block.wasFixed = false as boolean;
  blockBlockStartEmpty(cpu, deflater.block);
  pendingClear(cpu, deflater.pending);
}

/** Before anything else. gzip has no dictionaries. */
export function deflaterSetDictionary(cpu: D, deflater: Pinned<Deflater>, dictionary: Bytes): void {
  if (deflater.hasStarted || deflater.window.end !== WINDOW_WINDOW_START || deflater.container === DeflateContainer.Gzip) {
    throw new ThrownZlibErrorError({ kind: ZlibErrorErrorKind.InvalidState });
  }
  if (dictionary.length === 0) return;
  deflaterAllocate(cpu, deflater);
  deflater.phase = {
    kind: DeflatePhaseKind.Header,
    dictionaryId: (deflater.container as DeflateContainer) === DeflateContainer.Zlib ? adler32(dictionary, 1) : null,
  } as DeflatePhase;
  const start = Math.max(dictionary.length - deflater.window.size, 0);
  const used: Bytes = start <= dictionary.length ? dictionary.subarray(start) : NOTHING;
  deflaterAddHistory(cpu, deflater, used);
}

export function deflaterChangesMethod(cpu: D, deflater: Pinned<Deflater>, level: u8, strategy: Strategy): boolean {
  let holds: boolean = strategy !== deflater.strategy;
  if (!holds) {
    const x2 = level >= 3 && level <= 6 ? 3 : Math.min(level, 7);
    let x: u8;
    if (deflater.level >= 3 && deflater.level <= 6) {
      x = 3;
    } else {
      const level2 = deflater.level as u8;
      x = Math.min(level2, 7);
    }
    holds = x2 !== x;
  }
  return holds;
}

/** `false`, and nothing changes, if a block would have to be flushed first. */
export function deflaterSetParams(cpu: D, deflater: Pinned<Deflater>, level: u8, strategy: Strategy): boolean {
  if (deflaterChangesMethod(cpu, deflater, level, strategy) && deflater.hasStarted) {
    const x2 = deflater.phase;
    if (x2.kind === DeflatePhaseKind.Trailer || x2.kind === DeflatePhaseKind.Done) {
      throw new ThrownZlibErrorError({ kind: ZlibErrorErrorKind.InvalidState });
    }
    if (deflater.window.blockStart !== i64(deflater.window.end)) return false;
  }
  const method: ParserMethod | null = deflateMethod(cpu, level, strategy);
  const x = deflater.window.bytes.room.length !== 0;
  if (method !== null && x) {
    try {
      parserTryReserve(cpu, deflater.parser, method, deflater.window);
    } catch (e) {
      if (!(e instanceof ThrownDeflateErrorError)) throw e;
      const x3: DeflateErrorError = e.error;
      throw new ThrownZlibErrorError(
        x3.kind === DeflateErrorErrorKind.Alloc ? { kind: ZlibErrorErrorKind.Alloc } : { kind: ZlibErrorErrorKind.Internal },
      );
    }
  }
  if (level === 0 && deflater.level !== 0)
    windowWindowSlide(cpu, deflater.window, Math.max(((deflater.window.position - WINDOW_WINDOW_START) >>> 0) - deflater.window.size, 0));
  deflater.level = level;
  deflater.strategy = strategy;
  return true;
}

export function deflaterStep(
  cpu: D,
  source: Uint8Array,
  deflater: Pinned<Deflater>,
  input: Ref<Bytes>,
  out: Pinned<BorrowedBufU8>,
  flush: Flush,
): DeflateStatus {
  const x2 = deflater.phase;
  if ((x2.kind === DeflatePhaseKind.Trailer || x2.kind === DeflatePhaseKind.Done) && flush !== Flush.Finish) {
    throw new ThrownZlibErrorError({ kind: ZlibErrorErrorKind.InvalidState });
  }
  if (out.buf.length - out.filled === 0) return DeflateStatus.NeedsOutput;
  const io = pinned(new Io(input.value, out));
  let result: boolean | ThrownZlibErrorError;
  try {
    result = deflaterRun(cpu, source, deflater, io, flush);
  } catch (e) {
    if (!(e instanceof ThrownZlibErrorError)) throw e;
    result = e;
  }
  input.value = io.input;
  const result2 = deflater.pending.result;
  if (result2 instanceof ThrownZlibErrorError) throw result2;
  if (result instanceof ThrownZlibErrorError) throw result;
  if (result) return DeflateStatus.StreamEnd;
  if (io.out.buf.length - io.out.filled === 0) {
    deflater.lastFlush = null as Flush | null;
    return DeflateStatus.NeedsOutput;
  }
  if ((flush as Flush) === Flush.Finish) {
    throw new ThrownZlibErrorError({ kind: ZlibErrorErrorKind.Internal });
  }
  return DeflateStatus.NeedsInput;
}

/** Whether the stream has ended. */
export function deflaterRun(cpu: D, source: Uint8Array, deflater: Pinned<Deflater>, io: Pinned<Io>, flush: Flush): boolean {
  const x2 = deflater.phase;
  const isFinishing2 = x2.kind === DeflatePhaseKind.Trailer || x2.kind === DeflatePhaseKind.Done;
  deflater.hasStarted = true as boolean;
  const old = deflater.lastFlush;
  deflater.lastFlush = flush;
  if (deflater.pending.start !== deflater.pending.bytes.length) {
    pendingHandOut(cpu, deflater.pending, io.out);
    if (io.out.buf.length - io.out.filled === 0) {
      return false;
    }
  } else if (io.input.length === 0 && orderOfOptions(flush, old, (x, y) => (x < y ? -1 : bitOf(x > y))) <= 0 && flush !== Flush.Finish) {
    return false;
  }
  if (isFinishing2 && io.input.length !== 0) {
    throw new ThrownZlibErrorError({ kind: ZlibErrorErrorKind.InputAfterFinish });
  }
  const x = deflater.phase as DeflatePhase;
  if (x.kind === DeflatePhaseKind.Header) {
    const dictionaryId = x.dictionaryId;
    deflater.phase = { kind: DeflatePhaseKind.Blocks } as DeflatePhase;
    deflaterWriteHeader(cpu, deflater, dictionaryId, io);
    if (!((deflater.pending.start as usize) === deflater.pending.bytes.length)) return false;
  }
  if (
    !isFinishing2 &&
    (io.input.length !== 0 || (deflater.window.end - deflater.window.position) >>> 0 !== 0 || !((flush as Flush) === Flush.None))
  ) {
    deflater.lastFlush = old;
    const isAll = (flush as Flush) === Flush.Finish && deflater.window.bytes.room.length === 0;
    const method: ParserMethod | null = deflateMethod(cpu, deflater.level, deflater.strategy);
    let progress: DeflateProgress;
    done2: {
      if (method !== null) {
        let holds: boolean = isAll;
        if (holds) {
          const x5 = io.input.length;
          const x4 = method as ParserMethod;
          let x3: usize;
          done3: {
            if (x4.kind === ParserMethodKind.Matches) {
              const effort = x4.effort;
              if (effortCmp(cpu, effort, { kind: EffortKind.Highest }) > 0) {
                x3 = 0;
                break done3;
              }
            }
            x3 = MAX_INPUT;
          }
          holds = x5 <= x3;
        }
        if (holds) {
          let x3: DeflateProgress | ThrownZlibErrorError;
          try {
            x3 = scratchLend_ResultDeflateProgressZlibErrorErrorFn(cpu, (it: Pinned<Scratch>): DeflateProgress =>
              deflaterCompressShort(cpu, source, deflater, io, method, it),
            );
          } catch (e) {
            if (!(e instanceof ThrownDeflateErrorError)) throw e;
            const x5: DeflateErrorError = e.error;
            throw new ThrownZlibErrorError(
              x5.kind === DeflateErrorErrorKind.Alloc ? { kind: ZlibErrorErrorKind.Alloc } : { kind: ZlibErrorErrorKind.Internal },
            );
          }
          if (x3 instanceof ThrownZlibErrorError) throw x3;
          progress = x3;
          break done2;
        }
      }
      if (method !== null) {
        deflaterAllocate(cpu, deflater);
        let x3: DeflateProgress | ThrownZlibErrorError;
        try {
          x3 = scratchLend_ResultDeflateProgressZlibErrorErrorFn(cpu, (it: Pinned<Scratch>): DeflateProgress =>
            deflaterCompress(cpu, source, deflater, io, flush, method, it),
          );
        } catch (e) {
          if (!(e instanceof ThrownDeflateErrorError)) throw e;
          const x5: DeflateErrorError = e.error;
          throw new ThrownZlibErrorError(
            x5.kind === DeflateErrorErrorKind.Alloc ? { kind: ZlibErrorErrorKind.Alloc } : { kind: ZlibErrorErrorKind.Internal },
          );
        }
        if (x3 instanceof ThrownZlibErrorError) throw x3;
        progress = x3;
      } else {
        const x3 = deflaterAllocate(cpu, deflater);
        progress = deflaterStore(cpu, source, deflater, io, flush);
      }
    }
    deflater.lastFlush = flush as Flush | null;
    const x3 = progress as DeflateProgress;
    switch (x3) {
      case DeflateProgress.NeedsMore: {
        return false;
      }
      case DeflateProgress.LastBlockPending: {
        deflater.phase = { kind: DeflatePhaseKind.Trailer } as DeflatePhase;
        return false;
      }
      case DeflateProgress.LastBlockDone: {
        deflater.phase = { kind: DeflatePhaseKind.Trailer } as DeflatePhase;
        break;
      }
      default: {
        deflaterWriteFlushMarker(cpu, deflater, flush, io);
        break;
      }
    }
  }
  if (!((flush as Flush) === Flush.Finish)) return false;
  if ((deflater.phase as DeflatePhase).kind === DeflatePhaseKind.Trailer) {
    deflater.phase = { kind: DeflatePhaseKind.Done } as DeflatePhase;
    const x3 = deflater.checksum;
    switch (x3.kind) {
      case ChecksumKind.None: {
        break;
      }
      case ChecksumKind.Adler32: {
        const adler = x3.value;
        pendingPadToByteBoundary(cpu, deflater.pending, io.out);
        pendingAppend(
          cpu,
          deflater.pending,
          reversed(listed([(adler >>> 0) & 255, (adler >>> 8) & 255, (adler >>> 16) & 255, (adler >>> 24) & 255])),
          io.out,
        );
        break;
      }
      case ChecksumKind.Crc32: {
        const crc = x3.crc;
        const len = x3.len;
        pendingPadToByteBoundary(cpu, deflater.pending, io.out);
        pendingPut(cpu, deflater.pending, u64(crc), 32, io.out);
        pendingPut(cpu, deflater.pending, u64(len), 32, io.out);
        break;
      }
    }
  }
  return (deflater.pending.start as usize) === deflater.pending.bytes.length;
}

export function deflaterWriteHeader(cpu: D, deflater: Pinned<Deflater>, dictionaryId: u32 | null, io: Pinned<Io>): void {
  let holds: boolean = deflater.level < 2;
  if (!holds) {
    const x2 = deflater.strategy;
    holds = x2 === Strategy.HuffmanOnly || x2 === Strategy.Rle || x2 === Strategy.Fixed;
  }
  const isFastest = holds;
  const x = deflater.container;
  switch (x) {
    case DeflateContainer.Raw: {
      return;
    }
    case DeflateContainer.Zlib: {
      const windowBits = log32(deflater.window.size);
      const methodAndWindow = ((((windowBits - FORMAT_MIN_WINDOW_BITS) & 255) << 4) & 255) | DEFLATE_METHOD();
      let x2: u8;
      matched2: {
        if (isFastest) {
          x2 = 0;
          break matched2;
        }
        switch (deflater.level as u8) {
          case 0:
          case 1:
          case 2:
          case 3:
          case 4:
          case 5: {
            x2 = 1;
            break matched2;
          }
          case 6: {
            x2 = 2;
            break matched2;
          }
        }
        x2 = 3;
      }
      let flags: u8 = x2 << 6;
      if (dictionaryId !== null) flags |= ZLIB_PRESET_DICTIONARY;
      const header = swapped16(load16(listed([methodAndWindow, flags]), 0));
      const header2 = (((header + ZLIB_HEADER_DIVISOR) & 0xffff) - (header % ZLIB_HEADER_DIVISOR)) & 0xffff;
      pendingPadToByteBoundary(cpu, deflater.pending, io.out);
      pendingAppend(cpu, deflater.pending, reversed(listed([(header2 >>> 0) & 255, (header2 >>> 8) & 255])), io.out);
      if (dictionaryId !== null) {
        pendingPadToByteBoundary(cpu, deflater.pending, io.out);
        pendingAppend(
          cpu,
          deflater.pending,
          reversed(
            listed([(dictionaryId >>> 0) & 255, (dictionaryId >>> 8) & 255, (dictionaryId >>> 16) & 255, (dictionaryId >>> 24) & 255]),
          ),
          io.out,
        );
      }
      deflater.checksum = CHECKSUM_ZLIB;
      return;
    }
    default: {
      const effort = (deflater.level as u8) === 9 ? 2 : isFastest ? 4 : 0;
      pendingPadToByteBoundary(cpu, deflater.pending, io.out);
      pendingPut(cpu, deflater.pending, 0x088b1fn, 32, io.out);
      pendingPut(cpu, deflater.pending, 0n, 32, io.out);
      pendingPut(cpu, deflater.pending, u64(effort | (SYSTEM << 8)), 16, io.out);
      deflater.checksum = CHECKSUM_GZIP;
      return;
    }
  }
}

export function deflaterCompress(
  cpu: D,
  source: Uint8Array,
  deflater: Pinned<Deflater>,
  io: Pinned<Io>,
  flush: Flush,
  method: ParserMethod,
  scratch: Pinned<Scratch>,
): DeflateProgress {
  for (;;) {
    if (io.input.length !== 0 && !windowWindowHasRoomForBatch(cpu, deflater.window)) {
      const end = deflater.window.position;
      const len: i64 = wrapI64(i64(end) - deflater.window.blockStart);
      if (
        len > i64(deflater.window.size) &&
        len < 3n * i64(deflater.block.tokens.length) &&
        !deflaterFlushBlock(cpu, deflater, io, end, false, scratch)
      )
        return DeflateProgress.NeedsMore;
      windowWindowSlide(cpu, deflater.window, Math.max(((deflater.window.position - WINDOW_WINDOW_START) >>> 0) - deflater.window.size, 0));
    }
    const wanted = parserWanted(cpu, deflater.window);
    const hasEnough = wanted <= io.input.length;
    if (io.input.length !== 0) deflaterReadIntoWindow(cpu, source, deflater, io, wanted);
    if (!hasEnough && flush === Flush.None) return DeflateProgress.NeedsMore;
    const start = deflater.window.position;
    if (start === deflater.window.end) return deflaterFlushRest(cpu, deflater, io, flush, scratch);
    if (blockBlockHasRoom(cpu, deflater.block, (deflater.window.end - deflater.window.position) >>> 0)) {
      const isFixed = deflater.strategy === Strategy.Fixed;
      const window = deflater.window;
      const block = deflater.block;
      const x: true | null = parserParse(cpu, deflater.parser, method, window, !hasEnough, isFixed, scratch, block);
      if (x === null) {
        throw new ThrownZlibErrorError({ kind: ZlibErrorErrorKind.Internal });
      }
      if (deflater.block.len === deflater.block.tokens.length) continue;
    }
    if (!deflaterFlushBlock(cpu, deflater, io, start, false, scratch)) return DeflateProgress.NeedsMore;
  }
}

/** A whole stream that makes one block, so that nothing has to be kept. */
export function deflaterCompressShort(
  cpu: D,
  source: Uint8Array,
  deflater: Pinned<Deflater>,
  io: Pinned<Io>,
  method: ParserMethod,
  scratch: Pinned<Scratch>,
): DeflateProgress {
  [deflater.parser, deflater.block] = scratchLendMemory(cpu, scratch, deflater.window, deflater.parser, deflater.block);
  let result: DeflateProgress | ThrownZlibErrorError;
  try {
    result = deflaterCompress(cpu, source, deflater, io, Flush.Finish, method, scratch);
  } catch (e) {
    if (!(e instanceof ThrownZlibErrorError)) throw e;
    result = e;
  }
  [deflater.parser, deflater.block] = takeMemory(cpu, scratch, deflater.window, deflater.parser, deflater.block);
  const result2 = result as DeflateProgress | ThrownZlibErrorError;
  if (result2 instanceof ThrownZlibErrorError) throw result2;
  return result2;
}
