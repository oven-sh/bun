// Made by tools/from-rust/bun.sh.
import { bitOf, ch, int, u64, wrapU64 } from "dough";
import { Ref, USIZE_MAX } from "../rust/core.ts";
import { NOTHING } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import type { D } from "../highway/lanes.ts";
import { QuickCompressor, looksBinary } from "../highway/quick/compressor.ts";
import { Buf, zeros } from "../rust/buf.ts";
import { filledFew, pinned } from "../rust/vec.ts";
import { bitWidthUsize, minU64, nextPowerOfTwo } from "../rust/integers.ts";
import {
  EAGER_HISTORY,
  MAX_HISTORY,
  MAX_META_BLOCK_SIZE,
  MAX_WORD_ADDRESS,
  MIN_BEFORE,
  MIN_STORED,
  PADDING_AFTER,
  PADDING_BEFORE,
  QUICK_MAX_ALWAYS_STORED,
  WINDOW_GAP,
} from "./constants.ts";
import { BitWriter, BitWriterBits, BrotliQuickInput, BrotliQuickReady, DistanceParams } from "./records.ts";
import { MetaBlockKind, Operation, Params } from "./records-2.ts";
import { Quick, QuickSpare, Settings, ThrownAllocError } from "./records-3.ts";
import { BORROWED_SIZES, INITIAL_DISTANCES, NEW_TABLE, UNKNOWN_DISTANCES } from "./tables.ts";
import { memoryEmpty_U8 } from "./encoders-bun-brotli-memory.ts";
import { tryReserveTotal_U8 } from "./brotli-memory.ts";
import { bitWriterRewind, bitWriterTryReserve, bitWriterWriteBits, bitWriterWriteWith_Fn } from "./brotli-encoder-bit-writer.ts";
import { writeHeader, writeUncompressed } from "./brotli-encoder-bit-stream.ts";
import { newDistanceParams } from "./brotli-format.ts";
import { compressorConfigure, compressorLook } from "./encoders-bun-highway-brotli-quick.ts";

/** `size` is that of the dictionary and of the stream, as far as it is known. */
export function quickSettings(cpu: D, params: Pinned<Params>, dictionarySize: usize, size: usize, next: Uint8Array): Pinned<Settings> {
  const quality = Math.max(params.quality, 2 * bitOf(params.windowBits < 14));
  const history = Math.min(size, int(wrapU64(1n << u64(params.windowBits))) - WINDOW_GAP + dictionarySize);
  const isSmall = history < 0x2000;
  const isBinary = size >= 600 && quality > 1 && looksBinary(cpu, next.subarray(0, Math.min(next.length, 0x100000)));
  let tableCount: u32;
  let maxBits: u32;
  matched: {
    if (isSmall) {
      tableCount = 1;
      maxBits = 13;
      break matched;
    }
    if (quality < 4) {
      tableCount = 1;
      maxBits = 15;
      break matched;
    }
    switch (quality) {
      case 4:
      case 5: {
        tableCount = 1;
        maxBits = 16;
        break matched;
      }
      case 6: {
        tableCount = 1;
        maxBits = 17;
        break matched;
      }
      case 7: {
        tableCount = history > 30000 ? 2 : 1;
        maxBits = 17;
        break matched;
      }
      case 8: {
        tableCount = 2;
        maxBits = 18;
        break matched;
      }
    }
    tableCount = history > 50000 ? 3 : 2;
    maxBits = 18;
  }
  const isShort = next.length < 0x2000;
  const tableCount2 = Math.min(3, (tableCount + bitOf(isShort && !isSmall && quality > 4)) >>> 0);
  const isSparse =
    quality < 5 &&
    !isShort &&
    !isBinary &&
    dictionarySize === 0 &&
    params.windowBits > 14 &&
    history > (quality === 4 && next[0] === ch("<") ? 50000 : 32000);
  const isLarge = history > 0x30d40 && tableCount2 === 1;
  const gram = 5 + bitOf(isLarge) - bitOf(isSmall) - bitOf(isBinary && (quality > 3 || isLarge));
  const gram2 = gram - bitOf(isShort && tableCount2 === 3 && !isBinary);
  const step = int(u64(0 + Math.trunc(next.length / 0x100)) | 1n);
  const isThin = (): boolean => {
    const x = Math.trunc((next.length + step - 1) / step) * 7;
    let count = 0;
    for (let i = 0; i < next.length; i += step) {
      const item = next[i];
      if (item !== 0) continue;
      count++;
    }
    return x < 10 * count;
  };
  const gram3 = isBinary && quality > 4 && tableCount2 === 1 && !isSmall && isThin() ? 7 : gram2;
  const maxBits2 = (maxBits + (0 + Math.trunc(bitWidthUsize(int(u64(history) >> 23n)) / 2))) >>> 0;
  const bits = Math.min(Math.max(bitWidthUsize(history - 1), 8), maxBits2);
  const given = params.distance;
  const distances: [DistanceParams, DistanceParams, DistanceParams] =
    (given.postfixBits + given.directCodes) >>> 0 !== 0 || quality < 2
      ? [given, given, given]
      : [
          newDistanceParams(bitOf(history > 0x186a0), 0, params.largeWindow),
          newDistanceParams(2, 0, params.largeWindow),
          newDistanceParams(0, 0, params.largeWindow),
        ];
  const mayGoOn = size > 2 * next.length;
  const reach = mayGoOn ? int(wrapU64(1n << u64(params.windowBits))) - WINDOW_GAP + dictionarySize : history;
  const hasContexts = !params.disableLiteralContextModeling && (quality > 3 || isSparse);
  const x2 = Math.min(bits, (17 + Math.max(maxBits2 - 18, 0)) >>> 0);
  const x3 = gram3 + 6 - tableCount2;
  const x4 = gram3 + 9;
  const bits2 = bitWidthUsize(reach);
  const x5 = int(u64(size) >> 16n) !== 0 ? Math.max(bits2, 12) - 8 : 0;
  const x6 = size < 0x1800 || quality < 3 + bitOf(isBinary) ? 0 : Math.min((bits - 4) >>> 0, 13);
  const x7 = bitOf(isSparse);
  const x8 = quality < 5 ? 64 : 8;
  const x9 = (quality === 3 || quality === 4) && size < 600 ? 32 : quality < 5 ? 0 : quality === 5 ? 10 : 32;
  const x10 = isShort ? 32 : quality < 7 ? 400 : 120;
  const x11 = quality < 4 ? 24 : quality === 4 ? 12 : 6;
  const x12 = Math.min(
    Math.max(
      bitWidthUsize(
        dictionarySize + int(wrapU64(u64(int(wrapU64(1n << u64(params.windowBits))) - WINDOW_GAP) << u64(bitOf(dictionarySize !== 0)))),
      ),
      22,
    ),
    30,
  );
  const x13 = (int(wrapU64(1n << u64(params.windowBits))) - WINDOW_GAP) >>> 0;
  const x14 = ((dictionarySize >>> 0) + 1) >>> 0;
  const x15 = distances[0].postfixBits;
  const x16 = distances[1].postfixBits;
  const x17 = distances[2].postfixBits;
  const x18 = params.distance.directCodes;
  const x19 = distances[0].alphabet.size;
  const x20 = distances[1].alphabet.size;
  const x21 = distances[2].alphabet.size;
  const x22 = distances[0].alphabet.symbolBits;
  const x23 = distances[1].alphabet.symbolBits;
  const x24 = distances[2].alphabet.symbolBits;
  const x25 = hasContexts ? 8 : 1;
  const x26 = quality > 4 || isSparse ? 4 * bitOf(quality === 2) : 12;
  let x: u32;
  switch (quality) {
    case 0: {
      x = 300;
      break;
    }
    case 1:
    case 2: {
      x = 200;
      break;
    }
    case 3:
    case 4: {
      x = 40;
      break;
    }
    default: {
      x = 20;
    }
  }
  const usual = pinned(
    new Settings(
      [x2, bits, bits],
      [gram3, x3, x4],
      tableCount2,
      x5,
      x6,
      x7,
      x8,
      x9,
      x10,
      x11,
      x12,
      x13,
      x14,
      [x15, x16, x17],
      x18,
      [x19, x20, x21],
      [x22, x23, x24],
      x25,
      x26,
      x,
      quality < 5 ? 785 : 790,
      bitOf(quality < 5) + bitOf(quality < 2),
    ),
  );
  if (quality > 1) return usual;
  const x27 = Math.min(Math.max((bitWidthUsize(history - 1) - 1) >>> 0, 8), (14 + quality) >>> 0);
  return pinned(
    new Settings(
      [x27, x27, x27],
      [4 + bitOf(history > 0x2000) + bitOf(history > 50000), 5, 8],
      usual.tableCount,
      0,
      0,
      (3 - quality) >>> 0,
      usual.fewMatches,
      usual.repeatGain,
      usual.wordToll,
      usual.joinToll,
      usual.positionBits,
      usual.maxBackward,
      usual.firstWord,
      usual.postfixBits,
      usual.directCodes,
      usual.distanceSymbols,
      usual.distanceSymbolBits,
      1,
      usual.minInsert,
      usual.haste,
      780,
      usual.shortcuts,
    ),
  );
}

export function quickSpareDefault(cpu: D): QuickSpare {
  return new QuickSpare(NOTHING, pinned(new Buf()));
}

export function newQuick(cpu: D, params: Pinned<Params>, dictionary: Bytes, firstInput: Uint8Array, spare: QuickSpare): Pinned<Quick> {
  const continues = params.streamOffset !== 0;
  const distances: [u32, u32, u32, u32] = continues ? UNKNOWN_DISTANCES : INITIAL_DISTANCES;
  const pastWindow = params.distance.maxDistance - (int(wrapU64(1n << u64(params.windowBits))) - WINDOW_GAP);
  const isMarkup = firstInput.length > 0 && firstInput[0] === ch("<");
  const firstInput2 = firstInput.length;
  const triesWords =
    (((params.quality + bitOf(firstInput2 < 0x800 || isMarkup || params.windowBits < 13)) >>> 0) + bitOf(firstInput2 < 600)) >>> 0 > 4 &&
    dictionary.length + MAX_WORD_ADDRESS + 0x200 <= pastWindow;
  const usable = Math.min(Math.min(dictionary.length, pastWindow - PADDING_BEFORE), MAX_HISTORY);
  const start = PADDING_BEFORE + usable;
  let window: Pinned<Buf> = spare.window;
  if (usable !== 0) {
    window = memoryEmpty_U8(cpu, start + Math.min(firstInput2, int(wrapU64(1n << u64(params.blockBits)))) + PADDING_AFTER);
    window.add(zeros(160));
    window.add(dictionary.subarray(dictionary.length - usable));
    window.add(zeros(80));
  }
  return pinned(
    new Quick(
      new QuickCompressor([distances[0], distances[1], distances[2], distances[3]], triesWords, spare.compressor),
      window.moved(),
      PADDING_BEFORE,
      usable === 0 ? 0 : start,
      wrapU64(0n - u64(start)),
      dictionary.length,
      params.streamOffset >>> 0,
      0,
      start,
      start,
      0,
      continues ? 2 : null,
    ),
  );
}

export function quickRoomInBlock(cpu: D, quick: Pinned<Quick>, params: Pinned<Params>): usize {
  const room =
    int(wrapU64(1n << u64(params.blockBits))) -
    (Math.max(quick.window.length, PADDING_BEFORE + PADDING_AFTER) - PADDING_AFTER - quick.processed);
  return Math.min(room, quick.bytesWithoutContext ?? room);
}

export function quickWaits(cpu: D, quick: Pinned<Quick>, params: Pinned<Params>): boolean {
  if (params.quality < 2) return Math.max(quick.window.length, PADDING_BEFORE + PADDING_AFTER) - PADDING_AFTER - quick.processed === 0;
  return quickRoomInBlock(cpu, quick, params) !== 0;
}

export function quickHistory(cpu: D, params: Pinned<Params>): usize {
  const most = params.quality < 2 ? Math.min(int(wrapU64(1n << u64(params.blockBits))), EAGER_HISTORY) : MAX_HISTORY;
  return Math.min(most, int(wrapU64(1n << u64(params.windowBits))));
}

/** How far the window is filled before it moves. */
export function quickMaxProcessed(cpu: D, quick: Pinned<Quick>, params: Pinned<Params>): usize {
  const history = quickHistory(cpu, params);
  if (params.quality < 2) return PADDING_BEFORE + 2 * history;
  return (
    Math.max(quick.origin, quick.dictionaryEnd) + history + Math.min(Math.max(Math.max(history, quick.dictionaryEnd), 0x20000), MAX_HISTORY)
  );
}

/** `input` fits in the block. */
export function quickAddInput(cpu: D, quick: Pinned<Quick>, params: Pinned<Params>, input: Uint8Array): void {
  const left = quick.bytesWithoutContext;
  if (left !== null) quick.bytesWithoutContext = quick.bytesWithoutContext! - input.length;
  const received = Math.max(quick.window.length, PADDING_BEFORE + PADDING_AFTER) - PADDING_AFTER;
  const needed = received + input.length + PADDING_AFTER;
  if (needed > quick.window.room.length) {
    const capacity =
      params.quality < 2
        ? needed + Math.min(received, Math.max(quickMaxProcessed(cpu, quick, params) - received, 0))
        : needed < Math.min(int(wrapU64(1n << u64(params.blockBits))), 0x10000)
          ? Math.max(needed, 2 * quick.window.room.length)
          : quickMaxProcessed(cpu, quick, params) + int(wrapU64(1n << u64(params.blockBits))) + PADDING_AFTER;
    tryReserveTotal_U8(cpu, quick.window, capacity);
  }
  quick.window.resize(received, 0);
  quick.window.add(input);
  quick.window.add(zeros(80));
}

/** How much of the input is for `compress_borrowed`. */
export function quickBorrowed(cpu: D, quick: Pinned<Quick>, params: Pinned<Params>, operation: Operation, size: usize): usize {
  const isLast = operation === Operation.Finish;
  const least = BORROWED_SIZES[0];
  if (
    quick.bytesWithoutContext !== null ||
    Math.max(quick.window.length, PADDING_BEFORE + PADDING_AFTER) - PADDING_AFTER - quick.processed !== 0
  )
    return 0;
  if (params.quality < 2) {
    const x = int(wrapU64(1n << u64(params.blockBits)));
    const isLong = x >= least && x < size;
    return bitOf(isLong) * Math.min(size, Math.max(least, int(wrapU64(1n << u64(params.windowBits)))));
  }
  if (isLast && quick.window.length === 0 && size >= BORROWED_SIZES[0] && size < BORROWED_SIZES[1]) return size;
  return 0;
}

/** On its own. */
export function quickCompressBorrowed(
  cpu: D,
  quick: Pinned<Quick>,
  params: Pinned<Params>,
  input: Uint8Array,
  isLast: boolean,
  writer: Pinned<BitWriter>,
): void {
  const end = input.length;
  quick.base = wrapU64(quick.base + u64(quick.processed));
  const x: Lasting<usize[]> = filledFew<usize>(4, 0);
  const lhs = x[0];
  const lhs2 = x[1];
  const lhs3 = x[2];
  const lhs4 = x[3];
  quick.origin = lhs;
  quick.processed = lhs2;
  quick.written = lhs3;
  quick.configuredFor = lhs4;
  bitWriterTryReserve(cpu, writer, end + 0x20000);
  quickPrepare(cpu, quick, params, input, end, end);
  quickParse(cpu, quick, input, end - PADDING_AFTER, writer);
  quickClose(cpu, quick, input, end, isLast, writer);
  quick.compressor.pause();
  if (!isLast) {
    quick.configuredFor = 0;
    quickStoreDeferred(cpu, quick, input, end, writer);
    quick.base = wrapU64(wrapU64(quick.base + u64(end)) - u64(PADDING_BEFORE));
    const lhs5 = PADDING_BEFORE as usize;
    const lhs6 = PADDING_BEFORE as usize;
    const lhs7 = PADDING_BEFORE as usize;
    quick.origin = lhs5;
    quick.processed = lhs6;
    quick.written = lhs7;
    quick.window.length = 0;
  }
}

/** Processes the input, and writes the meta-blocks that are ready. */
export function quickEndBlock(cpu: D, quick: Pinned<Quick>, params: Pinned<Params>, operation: Operation, writer: Pinned<BitWriter>): void {
  const isLast = operation === Operation.Finish;
  const x: usize | null = quick.bytesWithoutContext;
  let x2: usize | null;
  if (x !== null && x === 0) {
    const old = quick.bytesWithoutContext;
    quick.bytesWithoutContext = null as usize | null;
    x2 = old;
  } else {
    x2 = null;
  }
  const hasContextNow = x2 !== null;
  const end = Math.max(quick.window.length, PADDING_BEFORE + PADDING_AFTER) - PADDING_AFTER;
  const moves = end >= quickMaxProcessed(cpu, quick, params);
  const goesOn = (operation as Operation) === Operation.Process && !(params.quality < 2 || hasContextNow || moves);
  const old = pinned(quick.window.moved());
  quick.window.become(new Buf());
  if (quick.compressor.isPaused && end - quick.written <= QUICK_MAX_ALWAYS_STORED) {
    quickWrite(cpu, quick, old.bytes(), new BrotliQuickReady(end, false), isLast, writer);
  } else {
    const x3 = quick.processed - quick.origin;
    const most = !(params.quality < 2)
      ? 0x40000000
      : x3 === 0
        ? end - quick.origin
        : 0 + Math.trunc(nextPowerOfTwo(end - quick.processed + quickHistory(cpu, params)) / 2);
    const size = int(minU64(wrapU64(quick.base + u64(end)), u64(most)));
    if (size > quick.configuredFor && !quick.compressor.isPaused) {
      quickClose(cpu, quick, old.bytes(), quick.processed, false, writer);
      quick.compressor.pause();
    }
    if (quick.compressor.isPaused) {
      const x4 = operation as Operation;
      const expected =
        x4 === Operation.Finish
          ? size
          : size <= quick.configuredFor
            ? size
            : params.quality < 2 && quick.processed === quick.origin
              ? size
              : params.quality < 2
                ? Math.max(size, Math.min(4 * size, quickHistory(cpu, params)))
                : Math.max(params.sizeHint, 4 * size);
      const limit = goesOn ? USIZE_MAX : end;
      quickPrepare(cpu, quick, params, old.bytes(), expected, limit);
    }
    quickParse(cpu, quick, old.bytes(), end, writer);
    if (!goesOn) {
      quickClose(cpu, quick, old.bytes(), end, isLast, writer);
      quick.compressor.pause();
      if ((operation as Operation) === Operation.Flush) {
      }
    }
  }
  if (!goesOn) quickStoreDeferred(cpu, quick, old.bytes(), end, writer);
  quick.processed = end;
  if (moves) {
    const dropped = end - quickHistory(cpu, params) - PADDING_BEFORE;
    old.room.copyWithin(0, dropped, old.length);
    old.truncate(old.length - dropped);
    quick.origin = 0;
    quick.dictionaryEnd = 0;
    quick.base = wrapU64(quick.base + u64(dropped));
    quick.processed -= dropped;
    quick.written -= dropped;
  }
  quick.window.become(old);
}

export function quickInput(cpu: D, quick: Pinned<Quick>, bytes: Uint8Array): BrotliQuickInput {
  return new BrotliQuickInput(NOTHING, quick.origin, quick.dictionaryEnd, quick.base, quick.streamOffset);
}

export function quickPrepare(cpu: D, quick: Pinned<Quick>, params: Pinned<Params>, bytes: Uint8Array, size: usize, limit: usize): void {
  const grows = size > quick.configuredFor;
  if (grows) {
    const next = bytes.subarray(quick.processed, bytes.length - PADDING_AFTER);
    const known = size + quick.dictionaryEnd;
    const settings = quickSettings(cpu, params, quick.dictionarySize, known, next);
    const lent = new Ref<QuickCompressor>(quick.compressor);
    const result = compressorConfigure(cpu, lent, settings);
    quick.compressor = lent.value;
    if (result === null) throw new ThrownAllocError(true);
    quick.configuredFor = size > 0x30d40 ? USIZE_MAX : size;
  }
  if (!quick.compressor.resume(quick.written)) throw new ThrownAllocError(true);
  if (true === null) throw new ThrownAllocError(true);
  const first = Math.max(quick.origin, MIN_BEFORE);
  if (grows && first < quick.processed) {
    const input = quickInput(cpu, quick, bytes);
    const to = quick.processed;
    compressorLook(cpu, quick.compressor, input);
    quick.compressor.index(cpu, bytes, first, to);
  }
}

export function quickParse(cpu: D, quick: Pinned<Quick>, bytes: Uint8Array, end: usize, writer: Pinned<BitWriter>): void {
  for (;;) {
    const stop = Math.min(end, quick.written + MAX_META_BLOCK_SIZE - PADDING_AFTER);
    compressorLook(cpu, quick.compressor, quickInput(cpu, quick, bytes));
    const ready: BrotliQuickReady | null = quick.compressor.parse(cpu, bytes, stop)
      ? new BrotliQuickReady(quick.compressor.settledCovered, quick.compressor.isCompressible())
      : null;
    if (ready !== null) {
      quickWrite(cpu, quick, bytes, ready, false, writer);
    } else {
      if (stop === end) return;
      quickClose(cpu, quick, bytes, stop, false, writer);
    }
  }
}

export function quickClose(cpu: D, quick: Pinned<Quick>, bytes: Uint8Array, end: usize, isLast: boolean, writer: Pinned<BitWriter>): void {
  for (;;) {
    compressorLook(cpu, quick.compressor, quickInput(cpu, quick, bytes));
    quick.compressor.close(cpu, bytes, end);
    const ready: BrotliQuickReady = new BrotliQuickReady(quick.compressor.settledCovered, quick.compressor.isCompressible());
    quickWrite(cpu, quick, bytes, ready, isLast && ready.end === end, writer);
    if ((ready.end as usize) === end) return;
  }
}

export function quickWrite(
  cpu: D,
  quick: Pinned<Quick>,
  bytes: Uint8Array,
  ready: BrotliQuickReady,
  isLast: boolean,
  writer: Pinned<BitWriter>,
): void {
  const old = quick.written;
  quick.written = ready.end;
  const length = ready.end - old;
  if (ready.isCompressible) {
    const kind = isLast ? MetaBlockKind.LastCompressed : MetaBlockKind.Compressed;
    const position = writer.position;
    const deferred = quick.deferred;
    quickStoreDeferred(cpu, quick, bytes, old, writer);
    bitWriterTryReserve(cpu, writer, quick.compressor.maxWritten);
    writeHeader(cpu, writer, kind, length);
    const afterHeader = writer.position;
    bitWriterWriteWith_Fn(cpu, writer, (buffer: Pinned<Buf>, at: usize): usize => quick.compressor.write(cpu, length, buffer, at));
    if (writer.position !== afterHeader && writer.position - position <= 8 * (deferred + length)) {
      if (isLast) bitWriterWriteBits(cpu, writer, new BitWriterBits(((0 - writer.position) >>> 0) % 8, 0n));
      return;
    }
    bitWriterRewind(cpu, writer, position);
    quick.deferred = deferred;
    quick.compressor.forgetDistances();
  }
  quick.deferred += length;
  if (isLast || quick.deferred >= MIN_STORED) quickStoreDeferred(cpu, quick, bytes, ready.end, writer);
  if (isLast) {
    bitWriterWriteBits(cpu, writer, new BitWriterBits(2, 3n));
    bitWriterWriteBits(cpu, writer, new BitWriterBits(((0 - writer.position) >>> 0) % 8, 0n));
  }
}

export function quickStoreDeferred(cpu: D, quick: Pinned<Quick>, bytes: Uint8Array, end: usize, writer: Pinned<BitWriter>): void {
  const old = quick.deferred;
  quick.deferred = 0;
  if (old !== 0) {
    bitWriterTryReserve(cpu, writer, old);
    writeUncompressed(cpu, writer, bytes.subarray(end - old, end), NEW_TABLE());
  }
}
