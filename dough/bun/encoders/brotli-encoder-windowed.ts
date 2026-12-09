// Made by tools/from-rust/bun.sh.
import { int, u64, wrapU64 } from "dough";
import type { Bytes } from "../rust/bytes.ts";
import type { D } from "../highway/lanes.ts";
import { Buf, listed, zeros } from "../rust/buf.ts";
import { Vec, filledFew, pinned } from "../rust/vec.ts";
import { castSignedU32, usizeOf } from "../rust/integers.ts";
import { countBytes } from "../highway/optimal/literals.ts";
import { CLUSTER_BIT, GIB, MAX_BLOCK_BITS, MAX_SYMBOLS, SAMPLE_RATE, WINDOWED_MAX_ALWAYS_STORED } from "./constants.ts";
import { BitWriter, BitWriterBits, CommandCommand, Commands } from "./records.ts";
import { EncoderRingBufferRingBuffer, MetaBlockSource, Operation, Optimal, Params } from "./records-2.ts";
import { PreparedDictionary, Window, Windowed } from "./records-3.ts";
import { INITIAL_DISTANCES } from "./tables.ts";
import { ONE_CODE_EACH } from "./tables-5.ts";
import { newOptimal, optimalAddCommands, ringBufferWrite, treeBuilderNew, writeCompressed } from "./encoders-bun-brotli-encoder.ts";
import { commandsEndWithPendingLiterals, commandsExtendLast } from "./brotli-encoder-command.ts";
import { newInputBlock } from "./brotli-encoder-input-block.ts";
import { bitWriterRewind, bitWriterTryReserve, bitWriterWriteBits } from "./brotli-encoder-bit-writer.ts";
import { newPreparedDictionary } from "./brotli-encoder-prepared-dictionary.ts";
import { costOf } from "./brotli-encoder-cluster.ts";
import { writeUncompressed } from "./brotli-encoder-bit-stream.ts";
import { windowParts } from "./brotli-encoder-ring-buffer.ts";

/** Fits a position in 32 bits. The first 3 GiB are continuous. Then it goes back to 1 GiB every 2 GiB. */
export function windowedWrap(cpu: D, position: u64): usize {
  if (position < 3n * GIB) return usizeOf(position);
  return int(GIB + (wrapU64(position - GIB) % (2n * GIB)));
}

export function newWindowed(cpu: D, params: Pinned<Params>, dictionary: Bytes, optimal: Pinned<Optimal> | null): Pinned<Windowed> {
  const continues = params.streamOffset !== 0;
  const distances: [i32, i32, i32, i32] = continues
    ? [-16, -16, -16, -16]
    : [
        castSignedU32(INITIAL_DISTANCES[0]),
        castSignedU32(INITIAL_DISTANCES[1]),
        castSignedU32(INITIAL_DISTANCES[2]),
        castSignedU32(INITIAL_DISTANCES[3]),
      ];
  const trees = treeBuilderNew(cpu);
  const ring = pinned(
    new EncoderRingBufferRingBuffer(
      new Buf(),
      int(wrapU64(1n << u64((1 + Math.max(params.windowBits, params.blockBits)) >>> 0))),
      int(wrapU64(1n << u64(params.blockBits))),
      0n,
    ),
  );
  const dictionary2: PreparedDictionary | null = dictionary.length === 0 ? null : newPreparedDictionary(cpu, dictionary);
  const commands = pinned(new Commands(new Vec<CommandCommand>(), 0, 0, distances));
  const lastWrittenBytes: Bytes = zeros(2);
  const bytesWithoutContext: usize | null = continues ? 2 : null;
  return pinned(
    new Windowed(
      ring.moved(),
      dictionary2,
      optimal,
      commands.moved(),
      trees.moved(),
      distances,
      0n,
      0n,
      lastWrittenBytes.slice(),
      false,
      bytesWithoutContext,
    ),
  );
}

export function windowedRoomInBlock(cpu: D, windowed: Pinned<Windowed>, params: Pinned<Params>): usize {
  const room = int(wrapU64(1n << u64(params.blockBits))) - usizeOf(wrapU64(windowed.ring.received - windowed.processed));
  return Math.min(room, windowed.bytesWithoutContext ?? room);
}

/** `input` fits in the block. */
export function windowedAddInput(cpu: D, windowed: Pinned<Windowed>, input: Uint8Array): void {
  const left = windowed.bytesWithoutContext;
  if (left !== null) windowed.bytesWithoutContext = windowed.bytesWithoutContext! - input.length;
  ringBufferWrite(cpu, windowed.ring, input);
}

/** Processes the input, and writes a meta-block if it is time. */
export function windowedEndBlock(
  cpu: D,
  windowed: Pinned<Windowed>,
  params: Pinned<Params>,
  operation: Operation,
  writer: Pinned<BitWriter>,
): void {
  const isLast = operation === Operation.Finish;
  const x: usize | null = windowed.bytesWithoutContext;
  let x2: usize | null;
  if (x !== null && x === 0) {
    const old = windowed.bytesWithoutContext;
    windowed.bytesWithoutContext = null as usize | null;
    x2 = old;
  } else {
    x2 = null;
  }
  const hasContextNow = x2 !== null;
  if (isLast && wrapU64(windowed.ring.received - windowed.written) <= u64(WINDOWED_MAX_ALWAYS_STORED)) {
    windowed.processed = windowed.ring.received;
  } else if (usizeOf(wrapU64(windowed.ring.received - windowed.processed)) !== 0) {
    windowedAddCommands(cpu, windowed, params, isLast);
  }
  if ((operation as Operation) === Operation.Process && !hasContextNow && windowedCanWait(cpu, windowed, params)) return;
  if (windowed.ring.received !== windowed.written) {
    commandsEndWithPendingLiterals(cpu, windowed.commands);
    windowedWriteMetaBlock(cpu, windowed, params, isLast, writer);
    return;
  }
  if (isLast) {
    bitWriterWriteBits(cpu, writer, new BitWriterBits(2, 3n));
    bitWriterWriteBits(cpu, writer, new BitWriterBits(((0 - writer.position) >>> 0) % 8, 0n));
  }
}

export function windowedAddCommands(cpu: D, windowed: Pinned<Windowed>, params: Pinned<Params>, isLast: boolean): void {
  const position = windowedWrap(cpu, windowed.processed);
  const length = usizeOf(wrapU64(windowed.ring.received - windowed.processed));
  const window = new Window(windowed.ring.bytes.bytes(), (windowed.ring.size - 1) >>> 0);
  const dictionary = windowed.dictionary;
  const block = newInputBlock(cpu, window, position, length, isLast, params, dictionary);
  const optimal2 = windowed.optimal;
  let optimal: Pinned<Optimal>;
  if (optimal2 !== null) {
    optimal = optimal2;
  } else {
    windowed.optimal = newOptimal(cpu);
    optimal = windowed.optimal!;
  }
  const covered = commandsExtendLast(cpu, windowed.commands, block, windowed.processed);
  optimalAddCommands(cpu, optimal, block, covered, windowed.positionsWrapped, windowed.commands);
  windowed.processed = windowed.ring.received;
  windowed.positionsWrapped = windowedWrap(cpu, windowed.processed) < block.position;
}

export function windowedCanWait(cpu: D, windowed: Pinned<Windowed>, params: Pinned<Params>): boolean {
  const maxSize = 1 << Math.min((1 + Math.max(params.windowBits, params.blockBits)) >>> 0, MAX_BLOCK_BITS);
  const literals = windowed.commands.literalCount + windowed.commands.pendingLiterals;
  return (
    usizeOf(wrapU64(windowed.processed - windowed.written)) + int(wrapU64(1n << u64(params.blockBits))) <= maxSize &&
    Math.max(literals, windowed.commands.list.length) <
      Math.min(0 + Math.trunc(maxSize / 8), MAX_SYMBOLS - int(wrapU64(1n << u64(params.blockBits))))
  );
}

export function windowedWriteMetaBlock(
  cpu: D,
  windowed: Pinned<Windowed>,
  params: Pinned<Params>,
  isLast: boolean,
  writer: Pinned<BitWriter>,
): void {
  const source = pinned(
    new MetaBlockSource(
      new Window(windowed.ring.bytes.bytes(), (windowed.ring.size - 1) >>> 0),
      windowedWrap(cpu, windowed.written),
      usizeOf(wrapU64(windowed.processed - windowed.written)),
      windowed.commands.literalCount,
      windowed.lastWrittenBytes.slice(),
    ),
  );
  bitWriterTryReserve(cpu, writer, 2 * source.length + ONE_CODE_EACH);
  const start = writer.position;
  let compressed: boolean = isWorthCompressing(cpu, source, windowed.commands);
  if (compressed) {
    const commands = windowed.commands.list;
    writeCompressed(cpu, source, commands.all(), params, isLast, windowed.trees, writer);
    compressed = 0 + Math.trunc(writer.position / 8) <= source.length + 4;
  }
  if (!compressed) {
    bitWriterRewind(cpu, writer, start);
    windowed.commands.lastDistances = windowed.writtenDistances;
    const [first, second] = windowParts(cpu, source.window, source.start, source.length);
    writeUncompressed(cpu, writer, first, second);
    if (isLast) {
      bitWriterWriteBits(cpu, writer, new BitWriterBits(2, 3n));
      bitWriterWriteBits(cpu, writer, new BitWriterBits(((0 - writer.position) >>> 0) % 8, 0n));
    }
  }
  const end = source.start + source.length;
  windowed.lastWrittenBytes.set(
    source.length === 1
      ? listed([source.window.bytes[((end - 1) & source.window.mask) >>> 0], source.before[0]])
      : listed([source.window.bytes[((end - 1) & source.window.mask) >>> 0], source.window.bytes[((end - 2) & source.window.mask) >>> 0]]),
  );
  windowed.written = windowed.processed;
  windowed.writtenDistances = windowed.commands.lastDistances;
  windowed.commands.list.length = 0;
  windowed.commands.literalCount = 0;
}

export function isWorthCompressing(cpu: D, source: Pinned<MetaBlockSource>, commands: Pinned<Commands>): boolean {
  if (source.length <= WINDOWED_MAX_ALWAYS_STORED) return false;
  if (commands.list.length >= int(u64(source.length) >> 8n) + 2 || commands.literalCount * 100 <= source.length * 99) return true;
  const histogram: Lasting<u32[]> = filledFew<u32>(256, 0);
  const end = source.length;
  for (let offset = 0; offset < end; offset += SAMPLE_RATE) {
    const at = source.window.bytes[((source.start + offset) & source.window.mask) >>> 0];
    histogram[at] = (histogram[at] + 1) >>> 0;
  }
  let holds: boolean =
    costOf(cpu, histogram, 0) <= (Math.imul((0 + Math.trunc((source.length * 792) / (100 * SAMPLE_RATE))) | 0, CLUSTER_BIT) | 0);
  if (!holds) {
    const parts: [Bytes, Bytes] = windowParts(cpu, source.window, source.start, source.length);
    const all: Lasting<Bytes[]> = [parts[0], parts[1]];
    let found: boolean = false;
    outer: for (const part of all) {
      const length2 = part.length;
      const count2 = Math.trunc(length2 / 512);
      for (let i = 0; i < count2; i += SAMPLE_RATE) {
        if (costOf(cpu, countBytes(cpu, part.subarray(i * 512, i * 512 + 512)), 100) < 3584 * CLUSTER_BIT) {
          found = true;
          break outer;
        }
      }
    }
    holds = found;
  }
  return holds;
}
