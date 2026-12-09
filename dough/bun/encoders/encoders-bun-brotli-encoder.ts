// Made by tools/from-rust/bun.sh.
import { bitOf, bitsOf32, hasRoomFor, int, load32, store64, subarray, u64, wrapU64 } from "dough";
import { NOTHING } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { matchLength } from "../highway/lanes.ts";
import type { D } from "../highway/lanes.ts";
import {
  Paths,
  commit,
  findPath,
  forgetContexts,
  hasOptimalTables,
  lastDistance,
  lookAtBlock,
  resetPaths,
  setOptimalConstants,
  setReach,
  shortDistance,
  startAt,
  tryFarCopy,
  turnAround,
} from "../highway/optimal/parser.ts";
import { Buf } from "../rust/buf.ts";
import { Vec, pinned, vecOf } from "../rust/vec.ts";
import { nextPowerOfTwo, usizeOf, usizeOfInt } from "../rust/integers.ts";
import { startLending, stopLending } from "../rust/loans.ts";
import { giveBackU64, giveBackU8, reserveExactlyU64, reserveExactlyU8 } from "../rust/spare.ts";
import { sixAt, tagFour, widenBytes, widenHalves, widenSixteen } from "../highway/optimal/literals.ts";
import {
  BATCH_SIZE,
  CODE_LENGTH_BITS,
  COMMAND_SYMBOLS,
  DISTANCE_CONTEXTS,
  FIRST_COMMAND_WITH_DISTANCE,
  LEAF_SLACK,
  LITERALS_SLACK,
  SLACK,
  SLOTS,
} from "./constants.ts";
import { BitWriter, BitWriterBits, CommandCommand, Commands, ContextLut, ContextMode, CurrentCodes } from "./records.ts";
import { EncoderRingBufferRingBuffer, InputBlock, Literals, MetaBlockKind, MetaBlockSource, Optimal, Params } from "./records-2.ts";
import { ThrownAllocError, TreeBuilder, Windowed } from "./records-3.ts";
import {
  CELLS,
  INSERT_LENGTH_CODES,
  LUT_LSB6,
  LUT_MSB6,
  LUT_SIGNED,
  LUT_UTF8,
  NEW_TABLE,
  SHORT_CODE_BASES,
  SHORT_CODE_DELTAS,
} from "./tables.ts";
import { MEANINGS } from "./tables-2.ts";
import { GUESSES } from "./tables-3.ts";
import { BARRED } from "./tables-5.ts";
import { isMostlyUtf8 } from "./brotli-encoder-utf8.ts";
import {
  combineLengthCodes,
  commandCommandWithLengths,
  commandsTryReserve,
  copyLengthCode,
  insertLengthCode,
  newCommandCommand,
} from "./brotli-encoder-command.ts";
import { inputBlockDataFrom, inputBlockQueryAt } from "./brotli-encoder-input-block.ts";
import {
  bitWriterWriteBits,
  bitWriterWriteEach_U16Fn,
  bitWriterWriteEach_U32Fn,
  bitWriterWriteEach_U8Fn,
} from "./brotli-encoder-bit-writer.ts";
import { preparedDictionaryAtDistance, preparedDictionaryFindAll_Fn } from "./brotli-encoder-prepared-dictionary.ts";
import { currentCodesDistance, writeFullMetaBlock } from "./brotli-encoder-bit-stream.ts";
import {
  finderCatchUp,
  finderMakeRoom,
  finderReset,
  finderSearch,
  newFinder,
  optimalParts,
  prefersLiterals,
} from "./brotli-encoder-optimal.ts";
import { metaBlockBuild, metaBlockSmoothHistograms } from "./brotli-encoder-meta-block.ts";
import { windowParts } from "./brotli-encoder-ring-buffer.ts";
import { tryZeroed_U16 } from "./encoders-bun-core-vec.ts";

export function setTables(cpu: D): void {
  const small = pinned(new Buf());
  for (let i = 0; i < 160; i++) {
    small.push(insertLengthCode(cpu, i) & 255);
  }
  for (let i = 0; i < 160; i++) {
    small.push(copyLengthCode(cpu, i) & 255);
  }
  for (let i = 0; i < 32; i++) {
    small.push(INSERT_LENGTH_CODES()[i % 24].extraBits);
  }
  small.add(SHORT_CODE_BASES());
  for (const item of SHORT_CODE_DELTAS()) {
    small.push((((item + 3) << 24) >> 24) & 255);
  }
  small.add(CELLS().subarray(0, 352));
  for (let i = 0; i < 96; i++) {
    small.push((0 + Math.trunc(combineLengthCodes(cpu, (0 + Math.trunc(i / 3)) % 24, (i % 3) * 8, 0 + Math.trunc(i / 3) >= 24) / 8)) & 255);
  }
  const all = pinned(new Vec<u32>());
  all.reserve(512);
  for (let i = 0; i < 512; i++) {
    all.push(bitsOf32(GUESSES()[i]));
  }
  const both2 = pinned(vecOf<u32>(optimalParts(cpu, ContextMode.Utf8).slice()));
  both2.add(optimalParts(cpu, ContextMode.Signed));
  setOptimalConstants(BARRED(), small.bytes(), all.all(), both2.all());
}

export function metaBlockWiden(cpu: D, parts: [Bytes, Bytes], slots: Lasting<u16[]>): void {
  widenBytes(cpu, parts[0], slots, 0);
  widenBytes(cpu, parts[1], slots, parts[0].length);
}

export function tryDictionary(cpu: D, paths: Paths, block: Pinned<InputBlock>, position: usize, longest: usize): usize {
  const dictionary = block.dictionary;
  if (dictionary === null) return longest;
  const query = inputBlockQueryAt(cpu, block, position);
  let tried: usize = 1;
  for (let code = 0; code < 16; code++) {
    const distance = usizeOfInt(shortDistance(paths, code));
    const length = matchLength(cpu, preparedDictionaryAtDistance(cpu, dictionary, distance, query.endDistance) ?? NOTHING, query.data);
    if (length > tried) {
      tryFarCopy(cpu, paths, distance, code, length);
      tried = length;
    }
  }
  preparedDictionaryFindAll_Fn(cpu, dictionary, query, (distance: usize, length: usize): void => {
    if (length > longest) {
      tryFarCopy(cpu, paths, distance, 16, length);
      longest = length;
      return;
    }
  });
  return longest;
}

export function literalsGather(cpu: D, source: Pinned<MetaBlockSource>, commands: Lasting<CommandCommand[]>): Pinned<Literals> {
  const padded = tryZeroed_U16(cpu, source.literalCount + LITERALS_SLACK);
  let position: usize = source.start;
  let count: usize = 0 as usize;
  for (const command of commands) {
    const length = command.insertLength;
    if (length > LITERALS_SLACK || !widenSixteen(cpu, source.window.bytes, (position & source.window.mask) >>> 0, padded.all(), count))
      metaBlockWiden(cpu, windowParts(cpu, source.window, position, length), subarray(padded.room, count, padded.length));
    position = position + length + (command.copyLength & 0x1ffffff);
    count = count + length;
  }
  return pinned(new Literals(padded.moved()));
}

export function gatherWithContexts(
  cpu: D,
  source: Pinned<MetaBlockSource>,
  commands: Lasting<CommandCommand[]>,
  mode: ContextMode,
): Pinned<Literals> {
  let x: Pinned<ContextLut>;
  switch (mode) {
    case ContextMode.Lsb6: {
      x = LUT_LSB6();
      break;
    }
    case ContextMode.Msb6: {
      x = LUT_MSB6();
      break;
    }
    case ContextMode.Utf8: {
      x = LUT_UTF8();
      break;
    }
    default: {
      x = LUT_SIGNED();
      break;
    }
  }
  const window = source.window;
  const padded = tryZeroed_U16(cpu, source.literalCount + LITERALS_SLACK);
  let position: usize = source.start;
  let count: usize = 0 as usize;
  const x2 = source.before;
  const last = x2[0];
  const secondLast = x2[1];
  let six: u64 = u64(secondLast) | wrapU64(u64(last) << 8n) | wrapU64(u64(load32(window.bytes, (position & window.mask) >>> 0)) << 16n);
  for (const command of commands) {
    const end = count + command.insertLength;
    const nextPosition = position + command.insertLength + (command.copyLength & 0x1ffffff);
    for (;;) {
      tagFour(six, x.last, x.secondLast, padded.all(), count);
      position = position + 4;
      count = count + 4;
      if (count >= end) break;
      six = sixAt(window.bytes, ((position - 2) & window.mask) >>> 0);
    }
    position = nextPosition;
    count = end;
    six = sixAt(window.bytes, ((position - 2) & window.mask) >>> 0);
  }
  return pinned(new Literals(padded.moved()));
}

export function newOptimal(cpu: D): Pinned<Optimal> {
  if (!hasRoomFor(0x100000)) throw new ThrownAllocError(true);
  if (!hasOptimalTables()) setTables(cpu);
  return pinned(new Optimal(newFinder(cpu).moved(), new Paths(), true, 0, new Vec<CommandCommand>()));
}

export function optimalReset(cpu: D, optimal: Pinned<Optimal>): Pinned<Optimal> {
  resetPaths(optimal.paths);
  optimal.isText = true as boolean;
  optimal.lessons = 0;
  finderReset(cpu, optimal.finder);
  return optimal;
}

/** Room costs something, whether it is used or not. */
export function ringBufferWrite(cpu: D, it: Pinned<EncoderRingBufferRingBuffer>, input: Uint8Array): void {
  if (it.received < u64(it.size)) {
    const position = usizeOf(it.received);
    const at = Math.min(input.length, it.size - position);
    const fits = input.subarray(0, at);
    const rest = input.subarray(at);
    const fits2 = fits;
    const rest2 = rest;
    it.bytes.truncate(position);
    const room = nextPowerOfTwo(position + fits2.length + SLACK);
    const room2 = room >= it.size ? it.size + it.tailSize + SLACK : room;
    if (room2 > it.bytes.room.length && !hasRoomFor(room2)) throw new ThrownAllocError(true);
    reserveExactlyU8(it.bytes, room2 - position);
    it.bytes.add(fits2);
    if (it.bytes.length === it.size) it.bytes.addFromWithin(0, it.tailSize);
    it.bytes.resize(it.bytes.length + SLACK, 0);
    it.received = wrapU64(it.received + u64(fits2.length));
    input = rest2;
  }
  while (input.length !== 0) {
    const position = int(it.received & u64(it.size - 1));
    const at = Math.min(input.length, it.size - position);
    const fits = input.subarray(0, at);
    const rest = input.subarray(at);
    const fits2 = fits;
    const rest2 = rest;
    it.bytes.room.set(fits2, position);
    if (it.tailSize >= position) {
      const room = it.tailSize - position;
      it.bytes.room.copyWithin(it.size + position, position, position + Math.min(fits2.length, room));
    }
    it.received = wrapU64(it.received + u64(fits2.length));
    input = rest2;
  }
}

export function optimalAddCommands(
  cpu: D,
  optimal: Pinned<Optimal>,
  block: Pinned<InputBlock>,
  covered: usize,
  positionsWrapped: boolean,
  commands: Pinned<Commands>,
): void {
  if (commands.list.capacity() === 0) {
    commands.list.length = 0;
    const old = pinned(optimal.room.moved());
    optimal.room.become(commands.list.moved());
    commands.list.become(old);
  }
  const finder = optimal.finder;
  const paths = optimal.paths;
  const params = block.params;
  if (positionsWrapped) {
    for (const item of finder.rungs) {
      item.next = block.position >>> 0;
    }
  }
  const isText2 = isMostlyUtf8(cpu, [inputBlockDataFrom(cpu, block, block.position), NEW_TABLE()]);
  const old = optimal.isText;
  optimal.isText = isText2;
  if (old !== isText2) forgetContexts(paths);
  lookAtBlock(paths, block.window.mask, block.position, block.position + block.length, block.isLast, isText2);
  const hasDictionary = block.dictionary !== null;
  setReach(paths, block.maxBackwardDistance, params.streamOffset, block.dictionarySize, hasDictionary, params.distance.maxDistance);
  let position: usize = block.position + covered;
  finderMakeRoom(cpu, finder, block, position, isText2);
  finderCatchUp(cpu, finder, block, block.position, null, paths.starts);
  finderCatchUp(cpu, finder, block, position, commands.lastDistances[0], paths.starts);
  const contexts = params.disableLiteralContextModeling ? 0 : isText2 ? 1 : 2;
  startAt(paths, position, params.quality === 10, contexts, commands.lastDistances);
  const help = (what: u32, a: usize, b: usize): usize => {
    if (what === 0) return finderSearch(cpu, finder, block, a, b, paths.starts);
    if (what === 1) {
      finderCatchUp(cpu, finder, block, a, b | 0, paths.starts);
      return 0;
    }
    return tryDictionary(cpu, paths, block, a, b);
  };
  let isFirst: boolean = true as boolean;
  while (position < block.position + block.length) {
    const data: Bytes = inputBlockDataFrom(cpu, block, position);
    const ring = block.window.bytes;
    const length = findPath(cpu, paths, ring, data, position, isFirst, commands.pendingLiterals, help);
    isFirst = false as boolean;
    if (paths.longEnd !== 0 || !prefersLiterals(cpu, data.subarray(0, length), paths.cost)) {
      optimal.lessons = 0;
    } else if (optimal.lessons < 16) {
      optimal.lessons = (optimal.lessons + 1) >>> 0;
      paths.cost = 0;
    }
    commandsTryReserve(cpu, commands, turnAround(paths) + 1);
    const list = commands.list;
    const push = (inserted2: usize, copied: usize, coded: usize, code: usize): u32 => {
      const command = newCommandCommand(cpu, params.distance, inserted2, copied, coded, code);
      list.push(command);
      commands.literalCount += inserted2;
      return (command.symbol | ((MEANINGS()[command.symbol % 0x400].distanceContext % DISTANCE_CONTEXTS) << 16)) >>> 0;
    };
    commands.pendingLiterals = commit(cpu, paths, ring, commands.pendingLiterals, push);
    position += length;
  }
  commands.lastDistances = [lastDistance(paths, 0), lastDistance(paths, 1), lastDistance(paths, 2), lastDistance(paths, 3)];
  commandsTryReserve(cpu, commands, 1);
}

export function treeBuilderNew(cpu: D): Pinned<TreeBuilder> {
  const nodes = pinned(new Vec<u64>());
  reserveExactlyU64(nodes, 2 * (COMMAND_SYMBOLS + LEAF_SLACK));
  return pinned(new TreeBuilder(nodes.moved()));
}

export function writeCompressed(
  cpu: D,
  source: Pinned<MetaBlockSource>,
  commands: Lasting<CommandCommand[]>,
  params: Pinned<Params>,
  isLast: boolean,
  trees: Pinned<TreeBuilder>,
  writer: Pinned<BitWriter>,
): void {
  const kind = isLast ? MetaBlockKind.LastCompressed : MetaBlockKind.Compressed;
  const mode = isMostlyUtf8(cpu, windowParts(cpu, source.window, source.start, source.length)) ? ContextMode.Utf8 : ContextMode.Signed;
  startLending();
  let result: true | ThrownAllocError;
  try {
    const x = metaBlockBuild(cpu, source, commands, params, mode);
    metaBlockSmoothHistograms(cpu, x);
    writeFullMetaBlock(cpu, source.length, commands, x, mode, kind, trees, writer);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownAllocError)) throw e;
    result = e;
  }
  stopLending();
  if (result instanceof ThrownAllocError) throw result;
  if (isLast) bitWriterWriteBits(cpu, writer, new BitWriterBits(((0 - writer.position) >>> 0) % 8, 0n));
}

export function intoSpare(cpu: D, it: Pinned<Windowed>): Pinned<Optimal> | null {
  giveBackU8(it.ring.bytes);
  giveBackU64(it.trees.nodes);
  const x: Pinned<Optimal> | null = it.optimal;
  if (x === null) return null;
  it.commands.list.length = 0;
  const old = pinned(x.room.moved());
  x.room.become(it.commands.list.moved());
  it.commands.list.become(old);
  return optimalReset(cpu, x);
}

export function writeCodes_4U32Fn(cpu: D, it: Pinned<BitWriter>, items: Lasting<u32[]>, codeOf: (a: u32) => u64): void {
  "use inline";
  let at: usize = 0 as usize;
  let start: u32 = it.position;
  while (at + 4 <= items.length) {
    let joined: u64 = 0n as u64;
    let sum: u32 = 0 as u32;
    for (let i = 0; i < 4; i++) {
      const code: u64 = codeOf(items[at + i]);
      joined = (joined >> (code % 64n)) | code;
      sum = (sum + int(code & 0xffffffffn)) >>> 0;
    }
    const end = (start + (sum & 255)) >>> 0;
    const shift = (((start & 0xfffffff8) >>> 0) - end) >>> 0;
    const byte = 0 + Math.trunc(start / 8);
    if ((shift | 0) >= CODE_LENGTH_BITS - 64 && byte + 8 <= it.buffer.length) {
      const word: u64 = u64(it.buffer.room[byte]) | (joined >> u64(shift % 64));
      store64(it.buffer.bytes(), byte, word);
      start = end;
    } else {
      it.position = start;
      bitWriterWriteEach_U32Fn(cpu, it, subarray(items, at, at + 4), codeOf);
      start = it.position;
    }
    at += 4;
  }
  it.position = start;
  bitWriterWriteEach_U32Fn(cpu, it, subarray(items, at), codeOf);
}

export function writeCodes_5U16Fn(cpu: D, it: Pinned<BitWriter>, items: Lasting<u16[]>, codeOf: (a: u16) => u64): void {
  "use inline";
  let at: usize = 0 as usize;
  let start: u32 = it.position;
  while (at + 5 <= items.length) {
    let joined: u64 = 0n as u64;
    let sum: u32 = 0 as u32;
    for (let i = 0; i < 5; i++) {
      const code: u64 = codeOf(items[at + i]);
      joined = (joined >> (code % 64n)) | code;
      sum = (sum + int(code & 0xffffffffn)) >>> 0;
    }
    const end = (start + (sum & 255)) >>> 0;
    const shift = (((start & 0xfffffff8) >>> 0) - end) >>> 0;
    const byte = 0 + Math.trunc(start / 8);
    if ((shift | 0) >= CODE_LENGTH_BITS - 64 && byte + 8 <= it.buffer.length) {
      const word: u64 = u64(it.buffer.room[byte]) | (joined >> u64(shift % 64));
      store64(it.buffer.bytes(), byte, word);
      start = end;
    } else {
      it.position = start;
      bitWriterWriteEach_U16Fn(cpu, it, subarray(items, at, at + 5), codeOf);
      start = it.position;
    }
    at += 5;
  }
  it.position = start;
  bitWriterWriteEach_U16Fn(cpu, it, subarray(items, at), codeOf);
}

export function writeCodes_6U8Fn(cpu: D, it: Pinned<BitWriter>, items: Bytes, codeOf: (a: u8) => u64): void {
  "use inline";
  let at: usize = 0 as usize;
  let start: u32 = it.position;
  while (at + 6 <= items.length) {
    let joined: u64 = 0n as u64;
    let sum: u32 = 0 as u32;
    for (let i = 0; i < 6; i++) {
      const code: u64 = codeOf(items[at + i]);
      joined = (joined >> (code % 64n)) | code;
      sum = (sum + int(code & 0xffffffffn)) >>> 0;
    }
    const end = (start + (sum & 255)) >>> 0;
    const shift = (((start & 0xfffffff8) >>> 0) - end) >>> 0;
    const byte = 0 + Math.trunc(start / 8);
    if ((shift | 0) >= CODE_LENGTH_BITS - 64 && byte + 8 <= it.buffer.length) {
      const word: u64 = u64(it.buffer.room[byte]) | (joined >> u64(shift % 64));
      store64(it.buffer.bytes(), byte, word);
      start = end;
    } else {
      it.position = start;
      bitWriterWriteEach_U8Fn(cpu, it, items.subarray(at, at + 6), codeOf);
      start = it.position;
    }
    at += 6;
  }
  it.position = start;
  bitWriterWriteEach_U8Fn(cpu, it, items.subarray(at), codeOf);
}

export function indexBatch(
  cpu: D,
  it: Pinned<CurrentCodes>,
  commands: Lasting<CommandCommand[]>,
  literals: Lasting<u16[]>,
  table: Lasting<u64[]>,
  indices: Lasting<u32[]>,
): [usize, usize, usize] {
  "use noinline";
  const firstSlot = table.length - SLOTS;
  let used: usize = 0 as usize;
  let count: usize = 0 as usize;
  let slot: usize = firstSlot;
  const to = Math.min(commands.length, 0 + Math.trunc(SLOTS / 2));
  for (let i = 0; i < to; i++) {
    const command = commands[i];
    const inserted2 = command.insertLength;
    if (inserted2 > 16 || used + inserted2 + 16 > literals.length || count + 18 > BATCH_SIZE) break;
    const next: u64 = currentCodesDistance(cpu, it, command);
    table[slot] = commandCommandWithLengths(cpu, command, it.commands[command.symbol]);
    table[slot + 1] = next;
    indices[count] = slot >>> 0;
    widenHalves(cpu, literals, used, indices, count + 1);
    count += 1 + inserted2;
    indices[count] = ((slot >>> 0) + 1) >>> 0;
    count += bitOf(command.symbol >= FIRST_COMMAND_WITH_DISTANCE);
    used = used + inserted2;
    slot = slot + 2;
  }
  return [0 + Math.trunc((slot - firstSlot) / 2), used, count];
}
