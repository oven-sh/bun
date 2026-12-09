// Made by tools/from-rust/bun.sh.
import { bitOf, copyOver, int, subarray, u64, wrapU64 } from "dough";
import { Ref } from "../rust/core.ts";
import type { Bytes } from "../rust/bytes.ts";
import type { D } from "../highway/lanes.ts";
import { rotateBytes, zeros } from "../rust/buf.ts";
import { Pulled, Vec, chunkByList, filledFew, partitionPoint, pinned } from "../rust/vec.ts";
import { bitWidthU32, log32 } from "../rust/integers.ts";
import {
  BATCH_SIZE,
  CODE_EMPTY,
  COMMAND_SYMBOLS,
  DISTANCE_CONTEXTS,
  FIRST_COMMAND_WITH_DISTANCE,
  LITERALS_SLACK,
  LITERAL_SYMBOLS,
  MAX_RUN_LENGTH_CODE,
  SLOTS,
} from "./constants.ts";
import {
  Alphabet,
  BitStreamCodes,
  BitWriter,
  BitWriterBits,
  Block,
  BlockCursor,
  BlockSplit,
  BlockSwitcher,
  CommandCommand,
  ContextMode,
  CurrentCodes,
  DistancePrefix,
} from "./records.ts";
import { LengthCode, Literals, MetaBlock, MetaBlockKind } from "./records-2.ts";
import { TreeBuilder } from "./records-3.ts";
import { ALPHABET_LITERALS } from "./tables.ts";
import { ALPHABET_BLOCK_LENGTHS, ALPHABET_COMMANDS, MEANINGS } from "./tables-2.ts";
import { ROOM_FOR_LENGTHS } from "./tables-4.ts";
import { BLOCK_LENGTH_CODES } from "./tables-5.ts";
import { memoryEmpty_Code, memoryEmpty_U32, memoryEmpty_U32AndU32 } from "./encoders-bun-brotli-memory.ts";
import { memoryFilled_Code } from "./brotli-memory.ts";
import { indexBatch, writeCodes_4U32Fn, writeCodes_5U16Fn } from "./encoders-bun-brotli-encoder.ts";
import { commandCommandSeparateLengthExtra, commandCommandWithLengths, roomForDistance } from "./brotli-encoder-command.ts";
import { treeBuilderBuildAndWrite } from "./brotli-encoder-huffman.ts";
import { bitWriterBitsThen, bitWriterTryReserve, bitWriterWriteBits, bitWriterWriteBytes, codeBits } from "./brotli-encoder-bit-writer.ts";

/** `length` is in `1..=1 << 24`. */
export function writeHeader(cpu: D, writer: Pinned<BitWriter>, kind: MetaBlockKind, length: usize): void {
  const nibbles = length <= 0x10000 ? 4 : length >= 0x10001 && length <= 0x100000 ? 5 : 6;
  if (kind === MetaBlockKind.LastCompressed) {
    bitWriterWriteBits(cpu, writer, new BitWriterBits(2, 1n));
  } else {
    bitWriterWriteBits(cpu, writer, new BitWriterBits(1, 0n));
  }
  bitWriterWriteBits(cpu, writer, new BitWriterBits(2, u64(nibbles - 4)));
  bitWriterWriteBits(cpu, writer, new BitWriterBits(nibbles * 4, wrapU64(u64(length) - 1n)));
  if (!((kind as MetaBlockKind) === MetaBlockKind.LastCompressed)) {
    bitWriterWriteBits(cpu, writer, new BitWriterBits(1, u64(bitOf((kind as MetaBlockKind) === MetaBlockKind.Uncompressed))));
    return;
  }
}

export function writeUncompressed(cpu: D, writer: Pinned<BitWriter>, first: Uint8Array, second: Uint8Array): void {
  writeHeader(cpu, writer, MetaBlockKind.Uncompressed, first.length + second.length);
  bitWriterWriteBits(cpu, writer, new BitWriterBits(((0 - writer.position) >>> 0) % 8, 0n));
  bitWriterWriteBytes(cpu, writer, first);
  bitWriterWriteBytes(cpu, writer, second);
}

/** `length` is at most `1 << 24`. */
export function writeMetadataHeader(cpu: D, writer: Pinned<BitWriter>, length: usize): void {
  bitWriterWriteBits(cpu, writer, new BitWriterBits(4, 6n));
  if (!(length >= 1)) {
    bitWriterWriteBits(cpu, writer, new BitWriterBits(2, 0n));
  } else {
    const stored = length - 1;
    const bytes = 0 + Math.trunc(log32((stored | 1) >>> 0) / 8) + 1;
    bitWriterWriteBits(cpu, writer, new BitWriterBits(2, u64(bytes)));
    bitWriterWriteBits(cpu, writer, new BitWriterBits(Math.imul(8, bytes) >>> 0, u64(stored)));
  }
  bitWriterWriteBits(cpu, writer, new BitWriterBits(((0 - writer.position) >>> 0) % 8, 0n));
}

/** `count` is in `1..=256`. */
export function writeCount(cpu: D, writer: Pinned<BitWriter>, count: usize): void {
  if (count === 1) {
    bitWriterWriteBits(cpu, writer, new BitWriterBits(1, 0n));
    return;
  }
  const bits = log32(((count - 1) | 1) >>> 0);
  bitWriterWriteBits(cpu, writer, new BitWriterBits(4, u64((bits << 1) >>> 0) | 1n));
  bitWriterWriteBits(cpu, writer, new BitWriterBits(bits, u64(count - 1 - int(wrapU64(1n << u64(bits))))));
}

export function BLOCK_CURSOR_ENDLESS(cpu: D): Pinned<BlockCursor> {
  return pinned(new BlockCursor([], 0xffffffff));
}

export function newBlockCursor(cpu: D, split: BlockSplit): Pinned<BlockCursor> {
  return pinned(new BlockCursor(subarray(split.blocks.room, 1, split.blocks.length), split.blocks.room[0].length));
}

export function blockCursorNextBlock(cpu: D, blockCursor: Pinned<BlockCursor>): Block {
  const block = blockCursor.rest[0];
  blockCursor.rest = subarray(blockCursor.rest, 1);
  blockCursor.left = block.length;
  return block;
}

export function blockSwitcherBuildAndWrite(
  cpu: D,
  split: BlockSplit,
  trees: Pinned<TreeBuilder>,
  writer: Pinned<BitWriter>,
): Pinned<BlockSwitcher> {
  const switcher = pinned(
    new BlockSwitcher(BLOCK_CURSOR_ENDLESS(cpu).moved(), [1, 0], new Vec<u64>(), new Array<u64>(26).fill(CODE_EMPTY)),
  );
  writeCount(cpu, writer, split.typeCount);
  if (split.typeCount === 1) return switcher;
  switcher.cursor.become(newBlockCursor(cpu, split));
  switcher.typeCodes.become(memoryFilled_Code(cpu, CODE_EMPTY, split.typeCount + 2));
  const types: Lasting<u32[]> = filledFew<u32>(258, 0);
  const lengths: Lasting<u32[]> = filledFew<u32>(26, 0);
  let lastTypes: [usize, usize] = [1, 0];
  const all: Lasting<Block[]> = split.blocks.all();
  for (let i = 0; i < all.length; i++) {
    const block = all[i];
    const kind2 = block.kind;
    const x2: [usize, usize] = lastTypes;
    const last2 = x2[0];
    const secondLast2 = x2[1];
    lastTypes = [kind2, last2];
    const at = kind2 === last2 + 1 ? 1 : kind2 === secondLast2 ? 0 : kind2 + 2;
    types[at] = (types[at] + bitOf(i !== 0)) >>> 0;
    const at6 = partitionPoint(BLOCK_LENGTH_CODES(), 0, 26, (code: LengthCode): boolean => code.base <= block.length) - 1;
    lengths[at6] = (lengths[at6] + 1) >>> 0;
  }
  const size = ((split.typeCount >>> 0) + 2) >>> 0;
  const alphabet = new Alphabet(size, bitWidthU32((size - 1) >>> 0));
  bitWriterTryReserve(cpu, writer, alphabet.size + 10);
  treeBuilderBuildAndWrite(cpu, trees, types, alphabet, switcher.typeCodes.all(), writer);
  const alphabet2 = ALPHABET_BLOCK_LENGTHS;
  bitWriterTryReserve(cpu, writer, alphabet2.size + 10);
  treeBuilderBuildAndWrite(cpu, trees, lengths, alphabet2, switcher.lengthCodes, writer);
  const first = split.blocks.room[0];
  const kind = first.kind;
  const x = switcher.lastTypes;
  const last = x[0];
  switcher.lastTypes = [kind, last];
  bitWriterWriteBits(cpu, writer, blockSwitcherLengthBits(cpu, switcher, first.length));
  return switcher;
}

export function blockSwitcherLengthBits(cpu: D, blockSwitcher: Pinned<BlockSwitcher>, length: u32): BitWriterBits {
  const symbol = partitionPoint(BLOCK_LENGTH_CODES(), 0, 26, (code: LengthCode): boolean => code.base <= length) - 1;
  const range = BLOCK_LENGTH_CODES()[symbol];
  return bitWriterBitsThen(
    cpu,
    codeBits(cpu, blockSwitcher.lengthCodes[symbol]),
    new BitWriterBits(range.extraBits, u64((length - range.base) >>> 0)),
  );
}

/** Returns the type of the next block. */
export function blockSwitcherSwitch(cpu: D, blockSwitcher: Pinned<BlockSwitcher>, writer: Pinned<BitWriter>): usize {
  const block = blockCursorNextBlock(cpu, blockSwitcher.cursor);
  const kind = block.kind;
  const x = blockSwitcher.lastTypes;
  const last = x[0];
  const secondLast = x[1];
  blockSwitcher.lastTypes = [kind, last];
  const typeCode = blockSwitcher.typeCodes.room[kind === last + 1 ? 1 : kind === secondLast ? 0 : kind + 2];
  bitWriterWriteBits(
    cpu,
    writer,
    bitWriterBitsThen(cpu, codeBits(cpu, typeCode), blockSwitcherLengthBits(cpu, blockSwitcher, block.length)),
  );
  return block.kind;
}

export function writeContextMap(
  cpu: D,
  map: Lasting<u32[]>,
  treeCount: usize,
  trees: Pinned<TreeBuilder>,
  writer: Pinned<BitWriter>,
): void {
  "use noinline";
  writeCount(cpu, writer, treeCount);
  if (treeCount === 1) return;
  const values = memoryEmpty_U32(cpu, map.length);
  const all: Bytes = zeros(256);
  for (let i = 0; i < 256; i++) {
    all[i] = i & 255;
  }
  for (const item of map) {
    let count = 0;
    for (const item2 of all) {
      if (item2 === item) break;
      count++;
    }
    const to = count + 1;
    rotateBytes(all, 0, to, to - 1);
    values.push(count >>> 0);
  }
  const runs = (): Pulled<Lasting<u32[]>> => {
    const all2: Lasting<Lasting<u32[]>[]> = chunkByList(values.all(), (given: u32, given2: u32): boolean => given === 0 && given2 === 0);
    return new Pulled<Lasting<u32[]>>(all2);
  };
  const cursor = runs();
  let best: usize | null = null;
  let top: usize | null = null;
  while (cursor.has()) {
    const item = cursor.take();
    const item2 = item.length;
    if (top === null || (item2 < top ? -1 : bitOf(item2 > top)) >= 0) {
      best = item2;
      top = item2;
    }
  }
  const found: usize | null = best;
  const maxCode = Math.min(found !== null ? log32((found | 1) >>> 0) : 0, MAX_RUN_LENGTH_CODE);
  const symbols = memoryEmpty_U32AndU32(cpu, map.length);
  const cursor2 = runs();
  while (cursor2.has()) {
    const run = cursor2.take();
    if (run[0] !== 0) {
      symbols.push([(run[0] + maxCode) >>> 0, 0]);
      continue;
    }
    let left: u32 = run.length;
    while (left >= 2 << maxCode) {
      symbols.push([maxCode, ((1 << maxCode) - 1) >>> 0]);
      left = (left - (((2 << maxCode) - 1) >>> 0)) >>> 0;
    }
    const code = log32(left);
    symbols.push([code, (left - ((1 << code) >>> 0)) >>> 0]);
  }
  const histogram: Lasting<u32[]> = filledFew<u32>(262, 0);
  const all2: Lasting<[u32, u32][]> = symbols.all();
  for (const item of all2) {
    const symbol = item[0];
    histogram[symbol] = (histogram[symbol] + 1) >>> 0;
  }
  if (maxCode === 0) {
    bitWriterWriteBits(cpu, writer, new BitWriterBits(1, 0n));
  } else {
    bitWriterWriteBits(cpu, writer, new BitWriterBits(5, u64(((maxCode - 1) << 1) >>> 0) | 1n));
  }
  const size = ((treeCount >>> 0) + maxCode) >>> 0;
  const alphabet = new Alphabet(size, bitWidthU32((size - 1) >>> 0));
  bitWriterTryReserve(cpu, writer, alphabet.size + 10 + 3 * symbols.length);
  const codes: Lasting<u64[]> = filledFew<u64>(262, CODE_EMPTY);
  treeBuilderBuildAndWrite(cpu, trees, histogram, alphabet, codes, writer);
  const all3: Lasting<[u32, u32][]> = symbols.all();
  for (const item of all3) {
    const symbol = item[0];
    const extra = item[1];
    const extraBits2 = symbol <= maxCode ? symbol : 0;
    const extra2: BitWriterBits = new BitWriterBits(extraBits2, u64(extra));
    bitWriterWriteBits(cpu, writer, bitWriterBitsThen(cpu, codeBits(cpu, codes[symbol]), extra2));
  }
  bitWriterWriteBits(cpu, writer, new BitWriterBits(1, 1n));
}

export function writeFullMetaBlock(
  cpu: D,
  length: usize,
  commands: Lasting<CommandCommand[]>,
  block: Pinned<MetaBlock>,
  contextMode: ContextMode,
  kind: MetaBlockKind,
  trees: Pinned<TreeBuilder>,
  writer: Pinned<BitWriter>,
): void {
  "use noinline";
  writeHeader(cpu, writer, kind, length);
  let switchers: [Pinned<BlockSwitcher>, Pinned<BlockSwitcher>, Pinned<BlockSwitcher>] = [
    blockSwitcherBuildAndWrite(cpu, block.literalSplit, trees, writer),
    blockSwitcherBuildAndWrite(cpu, block.commandSplit, trees, writer),
    blockSwitcherBuildAndWrite(cpu, block.distanceSplit, trees, writer),
  ];
  const distance = block.distanceParams;
  bitWriterWriteBits(cpu, writer, new BitWriterBits(2, u64(distance.postfixBits)));
  bitWriterWriteBits(cpu, writer, new BitWriterBits(4, u64(distance.directCodes >>> distance.postfixBits)));
  bitWriterTryReserve(cpu, writer, 0 + Math.trunc(block.literalSplit.typeCount / 4));
  const end = block.literalSplit.typeCount;
  for (let i = 0; i < end; i++) {
    bitWriterWriteBits(cpu, writer, new BitWriterBits(2, u64(contextMode)));
  }
  const distanceMap = block.distanceContextMap;
  writeContextMap(cpu, block.literalContextMap.all(), Math.trunc(block.literalHistograms.length / 256), trees, writer);
  writeContextMap(cpu, distanceMap.all(), Math.trunc(block.distanceHistograms.length / 544), trees, writer);
  const end2 = distance.alphabet.size;
  const vec = memoryEmpty_Code(cpu, end2);
  for (let i = 0; i < end2; i++) {
    vec.push(roomForDistance(cpu, distance, i));
  }
  const tableSize = Math.trunc(block.literalHistograms.length / 256) * LITERAL_SYMBOLS + SLOTS;
  const commandCodes = Math.trunc(block.commandHistograms.length / 704) * COMMAND_SYMBOLS;
  const distanceCodes = Math.trunc(block.distanceHistograms.length / 544) * vec.length;
  const all = memoryEmpty_Code(cpu, tableSize + commandCodes + distanceCodes);
  const append = (all2: Pinned<Vec<u64>>, counts: Lasting<u32[]>, alphabet: Alphabet, room: Lasting<u64[]>): void => {
    const first = all2.length;
    all2.add(room);
    bitWriterTryReserve(cpu, writer, alphabet.size + 10);
    treeBuilderBuildAndWrite(cpu, trees, counts, alphabet, subarray(all2.room, first, all2.length), writer);
  };
  const to = Math.trunc(block.literalHistograms.length / 256);
  for (let i = 0; i < to; i++) {
    const counts: Lasting<u32[]> = subarray(block.literalHistograms.room, i * 256, i * 256 + 256);
    const room: Lasting<u64[]> = filledFew<u64>(256, CODE_EMPTY);
    append(all, counts, ALPHABET_LITERALS, room);
  }
  all.resize(tableSize, CODE_EMPTY);
  const to2 = Math.trunc(block.commandHistograms.length / 704);
  for (let i = 0; i < to2; i++) {
    const counts: Lasting<u32[]> = subarray(block.commandHistograms.room, i * 704, i * 704 + 704);
    append(all, counts, ALPHABET_COMMANDS, ROOM_FOR_LENGTHS());
  }
  const to3 = Math.trunc(block.distanceHistograms.length / 544);
  for (let i = 0; i < to3; i++) {
    const counts: Lasting<u32[]> = subarray(block.distanceHistograms.room, i * 544, i * 544 + 544);
    append(all, counts, distance.alphabet, vec.all());
  }
  const table: Lasting<u64[]> = subarray(all.room, 0, tableSize);
  const rest: Lasting<u64[]> = subarray(all.room, tableSize, all.length);
  const symbols: Lasting<u64[]> = subarray(rest, 0, commandCodes);
  const distances: Lasting<u64[]> = subarray(rest, commandCodes);
  const length2 = symbols.length;
  const count = Math.trunc(length2 / 704);
  const codes = new BitStreamCodes(subarray(symbols, 0, count * 704), distances, vec.length, distanceMap.all());
  const lent = new Ref<[Pinned<BlockSwitcher>, Pinned<BlockSwitcher>, Pinned<BlockSwitcher>]>(switchers);
  try {
    writeCommands(cpu, commands, block.literals, table, codes, lent, writer);
  } finally {
    switchers = lent.value;
  }
}

export function currentCodesDistance(cpu: D, currentCodes: Pinned<CurrentCodes>, command: CommandCommand): u64 {
  "use inline";
  return wrapU64(
    currentCodes.distances[MEANINGS()[command.symbol % 0x400].distanceContext % DISTANCE_CONTEXTS][
      new DistancePrefix(command.distancePrefix, command.distanceExtra).packed & 0x3ff
    ] + wrapU64(u64(command.distanceExtra) << 32n),
  );
}

/** `table` has the codes of the literals, and [`SLOTS`] more. */
export function writeCommands(
  cpu: D,
  commands: Lasting<CommandCommand[]>,
  literals: Pinned<Literals>,
  table: Lasting<u64[]>,
  codes: BitStreamCodes,
  given: Ref<[Pinned<BlockSwitcher>, Pinned<BlockSwitcher>, Pinned<BlockSwitcher>]>,
  writer: Pinned<BitWriter>,
): void {
  const literalBlocks = given.value[0];
  const commandBlocks = given.value[1];
  const distanceBlocks = given.value[2];
  let literals2: Lasting<u16[]> = literals.padded.all();
  const tree = codes.distanceMap[0 * DISTANCE_CONTEXTS + 0];
  const from = tree * codes.distanceSymbols;
  const to = from + codes.distanceSymbols;
  const tree2 = codes.distanceMap[0 * DISTANCE_CONTEXTS + 1];
  const from2 = tree2 * codes.distanceSymbols;
  const to2 = from2 + codes.distanceSymbols;
  const tree3 = codes.distanceMap[0 * DISTANCE_CONTEXTS + 2];
  const from3 = tree3 * codes.distanceSymbols;
  const to3 = from3 + codes.distanceSymbols;
  const tree4 = codes.distanceMap[0 * DISTANCE_CONTEXTS + 3];
  const from4 = tree4 * codes.distanceSymbols;
  const to4 = from4 + codes.distanceSymbols;
  const current = pinned(
    new CurrentCodes(subarray(codes.commands, 0, 704), [
      subarray(codes.distances, from, to),
      subarray(codes.distances, from2, to2),
      subarray(codes.distances, from3, to3),
      subarray(codes.distances, from4, to4),
    ]),
  );
  const indices: Lasting<u32[]> = filledFew<u32>(384, 0);
  for (;;) {
    const count = Math.min(
      Math.min(Math.min(Math.max(commands.length - 1, 0), 0 + Math.trunc(SLOTS / 2)), commandBlocks.cursor.left),
      distanceBlocks.cursor.left,
    );
    const maxLiterals = Math.min(literalBlocks.cursor.left, BATCH_SIZE);
    const padded: Lasting<u16[]> = subarray(literals2, 0, Math.min(literals2.length, maxLiterals + LITERALS_SLACK));
    bitWriterTryReserve(cpu, writer, 14 * count + 2 * padded.length);
    const x: [usize, usize, usize] = indexBatch(cpu, current, subarray(commands, 0, count), padded, table, indices);
    const commandCount = x[0];
    const literalCount = x[1];
    const indexCount = x[2];
    writeIndexed(cpu, subarray(indices, 0, indexCount), table, writer);
    commandBlocks.cursor.left = (commandBlocks.cursor.left - (commandCount >>> 0)) >>> 0;
    literalBlocks.cursor.left = (literalBlocks.cursor.left - (literalCount >>> 0)) >>> 0;
    distanceBlocks.cursor.left = (distanceBlocks.cursor.left - ((indexCount - commandCount - literalCount) >>> 0)) >>> 0;
    literals2 = subarray(literals2, literalCount);
    if (!(commands.length - commandCount >= 1)) return;
    const command = commands[commandCount];
    const rest: Lasting<CommandCommand[]> = subarray(commands, commandCount + 1);
    commands = rest;
    if (commandBlocks.cursor.left === 0) {
      const at = blockSwitcherSwitch(cpu, commandBlocks, writer);
      current.commands = subarray(codes.commands, at * 704, at * 704 + 704);
    }
    commandBlocks.cursor.left = (commandBlocks.cursor.left - (1 >>> 0)) >>> 0;
    bitWriterWriteBits(cpu, writer, codeBits(cpu, commandCommandWithLengths(cpu, command, current.commands[command.symbol])));
    const extra: BitWriterBits | null = commandCommandSeparateLengthExtra(cpu, command);
    if (extra !== null) bitWriterWriteBits(cpu, writer, extra);
    let left: usize = command.insertLength;
    while (left !== 0) {
      if (literalBlocks.cursor.left === 0) blockSwitcherSwitch(cpu, literalBlocks, writer);
      const count2 = Math.min(Math.min(left, literalBlocks.cursor.left), 0x1000);
      bitWriterTryReserve(cpu, writer, 2 * count2);
      writeLiterals(cpu, subarray(literals2, 0, count2), table, writer);
      literalBlocks.cursor.left = (literalBlocks.cursor.left - (count2 >>> 0)) >>> 0;
      literals2 = subarray(literals2, count2);
      left = left - count2;
    }
    if ((command.copyLength & 0x1ffffff) !== 0 && command.symbol >= FIRST_COMMAND_WITH_DISTANCE) {
      if (distanceBlocks.cursor.left === 0) {
        const kind = blockSwitcherSwitch(cpu, distanceBlocks, writer);
        const tree5 = codes.distanceMap[kind * DISTANCE_CONTEXTS + 0];
        const from5 = tree5 * codes.distanceSymbols;
        const to5 = from5 + codes.distanceSymbols;
        const tree6 = codes.distanceMap[kind * DISTANCE_CONTEXTS + 1];
        const from6 = tree6 * codes.distanceSymbols;
        const to6 = from6 + codes.distanceSymbols;
        const tree7 = codes.distanceMap[kind * DISTANCE_CONTEXTS + 2];
        const from7 = tree7 * codes.distanceSymbols;
        const to7 = from7 + codes.distanceSymbols;
        const tree8 = codes.distanceMap[kind * DISTANCE_CONTEXTS + 3];
        const from8 = tree8 * codes.distanceSymbols;
        const to8 = from8 + codes.distanceSymbols;
        copyOver(current.distances, 0, [
          subarray(codes.distances, from5, to5),
          subarray(codes.distances, from6, to6),
          subarray(codes.distances, from7, to7),
          subarray(codes.distances, from8, to8),
        ]);
      }
      distanceBlocks.cursor.left = (distanceBlocks.cursor.left - (1 >>> 0)) >>> 0;
      bitWriterWriteBits(cpu, writer, codeBits(cpu, currentCodesDistance(cpu, current, command)));
    }
  }
}

export function writeIndexed(cpu: D, indices: Lasting<u32[]>, table: Lasting<u64[]>, writer: Pinned<BitWriter>): void {
  "use inline";
  writeIndexedBmi2(cpu, indices, table, writer);
}

export function writeLiterals(cpu: D, literals: Lasting<u16[]>, table: Lasting<u64[]>, writer: Pinned<BitWriter>): void {
  "use inline";
  writeLiteralsBmi2(cpu, literals, table, writer);
}

export function writeIndexedBmi2(cpu: D, indices: Lasting<u32[]>, table: Lasting<u64[]>, writer: Pinned<BitWriter>): void {
  "use noinline";
  writeCodes_4U32Fn(cpu, writer, indices, (index: u32): u64 => table[index]);
}

export function writeLiteralsBmi2(cpu: D, literals: Lasting<u16[]>, table: Lasting<u64[]>, writer: Pinned<BitWriter>): void {
  "use noinline";
  writeCodes_5U16Fn(cpu, writer, literals, (literal: u16): u64 => table[literal]);
}
