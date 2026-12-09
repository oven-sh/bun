// Made by tools/from-rust/bun.sh.
import { bitOf, int, u64, wrapU64 } from "dough";
import { wrappingSub } from "../rust/core.ts";
import { kept } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { matchLength } from "../highway/lanes.ts";
import type { D } from "../highway/lanes.ts";
import { zeros } from "../rust/buf.ts";
import { log32, minU64, usizeOfInt } from "../rust/integers.ts";
import { BIT_WRITER_BITS_MAX_COUNT, CODE_EMPTY, DISTANCE_CODE_OFFSET, DISTANCE_SHORT_CODES, MAX_CODE_LENGTH } from "./constants.ts";
import { BitWriterBits, CommandCommand, Commands, DistanceParams, DistancePrefix } from "./records.ts";
import { InputBlock, LengthCode, Meaning } from "./records-2.ts";
import { PreparedDictionary } from "./records-3.ts";
import { COPY_LENGTH_CODE_SHORT, INSERT_LENGTH_CODE_SHORT } from "./tables.ts";
import { COMBINE_LENGTH_CODES_SYMBOLS, MEANINGS } from "./tables-2.ts";
import { MULTIPLIERS } from "./tables-3.ts";
import { memoryTryReserve_CommandCommand } from "./brotli-memory.ts";
import { inputBlockDataFrom } from "./brotli-encoder-input-block.ts";
import { bitWriterBitsThen } from "./brotli-encoder-bit-writer.ts";
import { preparedDictionaryAtDistance } from "./brotli-encoder-prepared-dictionary.ts";
import { distanceContext } from "./brotli-context.ts";

/** The code for each length below `N`. */
export function codesOfShortLengths_130(codes: Lasting<LengthCode[]>): Bytes {
  const table: Bytes = zeros(130);
  let length: usize = 0 as usize;
  let code: usize = 0 as usize;
  while (length < 130) {
    if (codes[code + 1].base === length) code++;
    table[length] = code & 255;
    length++;
  }
  return kept(table);
}

/** The code for each length below `N`. */
export function codesOfShortLengths_134(codes: Lasting<LengthCode[]>): Bytes {
  const table: Bytes = zeros(134);
  let length: usize = 0 as usize;
  let code: usize = 0 as usize;
  while (length < 134) {
    if (codes[code + 1].base === length) code++;
    table[length] = code & 255;
    length++;
  }
  return kept(table);
}

export function insertLengthCode(cpu: D, length: usize): usize {
  "use inline";
  if (length < 130) {
    const code = INSERT_LENGTH_CODE_SHORT()[length];
    return code;
  }
  if (length < 2114) return log32(((length - 66) | 1) >>> 0) + 10;
  if (length < 6210) return 21;
  if (length < 22594) return 22;
  return 23;
}

export function copyLengthCode(cpu: D, length: usize): usize {
  "use inline";
  if (length < 134) {
    const code = COPY_LENGTH_CODE_SHORT()[length];
    return code;
  }
  if (length < 2118) return log32(((length - 70) | 1) >>> 0) + 12;
  return 23;
}

export function combineLengthCodes(cpu: D, insert: usize, copy_: usize, useLastDistance: boolean): u16 {
  "use inline";
  return COMBINE_LENGTH_CODES_SYMBOLS()[(bitOf(useLastDistance) * 32 + (insert % 32)) * 32 + (copy_ % 32)];
}

export function mEANINGSMeaning(insert: LengthCode, copy_: LengthCode): Meaning {
  return new Meaning(insert.base, copy_.base, insert.extraBits, copy_.extraBits, distanceContext(copy_));
}

/** What to prepend the code to, for [`Command::with_distance`]. */
export function roomForDistance(cpu: D, params: DistanceParams, symbol: u32): u64 {
  const y = (DISTANCE_SHORT_CODES + params.directCodes) >>> 0;
  if (symbol >= y) {
    const past = symbol - y;
    return 0n | u64((1 + (past >>> ((params.postfixBits + 1) >>> 0))) >>> 0);
  }
  return CODE_EMPTY;
}

/** `code` is a short code, or the distance plus [`DISTANCE_CODE_OFFSET`]. */
export function newDistancePrefix(cpu: D, code: usize, params: DistanceParams): DistancePrefix {
  "use inline";
  const first = (DISTANCE_SHORT_CODES + params.directCodes) >>> 0;
  if (code < first) return new DistancePrefix(code & 0xffff, 0);
  if ((params.postfixBits as u32) === 0) return distancePrefixPastDirectCodes(cpu, code, first, 0);
  const postfixBits = params.postfixBits as u32;
  return distancePrefixPastDirectCodes(cpu, code, first, postfixBits);
}

export function distancePrefixPastDirectCodes(cpu: D, code: usize, first: usize, postfixBits: u32): DistancePrefix {
  "use inline";
  const distance = int(wrapU64(1n << u64((postfixBits + 2) >>> 0))) + (code - first);
  const postfix = int(u64(distance) & u64(int(wrapU64(1n << u64(postfixBits))) - 1));
  const bits = (((log32((distance | 1) >>> 0) - 1) >>> 0) - postfixBits) >>> 0;
  const aligned: u64 = wrapU64(u64(int(u64(distance) >> u64(postfixBits))) << u64(32 - bits));
  const group = 2 * bits + int(aligned >> 32n) - 4;
  return new DistancePrefix(
    int(u64(bits * 0x400) | u64(first + int(wrapU64(u64(group) << u64(postfixBits))) + postfix)) & 0xffff,
    int(aligned & 0xffffffffn),
  );
}

/** The inverse of [`new`](Self::new). */
export function distancePrefixCode(cpu: D, distancePrefix: DistancePrefix, params: DistanceParams): usize {
  const first = (DISTANCE_SHORT_CODES + params.directCodes) >>> 0;
  const x = distancePrefix.packed & 0x3ff;
  if (!(x >= first)) return distancePrefix.packed & 0x3ff;
  const symbol = x - first;
  const high = int(u64(symbol) >> u64(params.postfixBits));
  const low = int(u64(symbol) & u64(int(wrapU64(1n << u64(params.postfixBits))) - 1));
  const offset = int(wrapU64(u64(2 + (high & 1)) << u64(distancePrefix.packed >> 10))) - 4;
  const extra = distancePrefix.extra >>> ((32 - (distancePrefix.packed >> 10)) >>> 0);
  return int(wrapU64(u64(offset + extra) << u64(params.postfixBits))) + low + first;
}

/** `coded_copy_length` differs from `copy_length` for a transformed word of the static dictionary. */
export function newCommandCommand(
  cpu: D,
  params: DistanceParams,
  insertLength: usize,
  copyLength: usize,
  codedCopyLength: usize,
  distanceCode: usize,
): CommandCommand {
  "use inline";
  const distance = newDistancePrefix(cpu, distanceCode, params);
  const delta = wrappingSub(codedCopyLength, copyLength) >>> 0;
  return new CommandCommand(
    insertLength >>> 0,
    (copyLength | (delta << 25)) >>> 0,
    distance.extra,
    combineLengthCodes(cpu, insertLengthCode(cpu, insertLength), copyLengthCode(cpu, codedCopyLength), distanceCode === 0),
    distance.packed,
  );
}

export function commandCommandInsertOnly(cpu: D, insertLength: usize): CommandCommand {
  return new CommandCommand(
    insertLength >>> 0,
    0x8000000,
    0,
    combineLengthCodes(cpu, insertLengthCode(cpu, insertLength), copyLengthCode(cpu, 4), false),
    DISTANCE_SHORT_CODES,
  );
}

/** What [`with_lengths`](Self::with_lengths) leaves out. */
export function commandCommandSeparateLengthExtra(cpu: D, commandCommand: CommandCommand): BitWriterBits | null {
  const meaning = MEANINGS()[commandCommand.symbol % 0x400];
  if ((MAX_CODE_LENGTH + ((meaning.insertExtraBits + meaning.copyExtraBits) & 255)) >>> 0 <= BIT_WRITER_BITS_MAX_COUNT) return null;
  const insert = new BitWriterBits(meaning.insertExtraBits, u64((commandCommand.insertLength - meaning.insertBase) >>> 0));
  return bitWriterBitsThen(
    cpu,
    insert,
    new BitWriterBits(
      meaning.copyExtraBits,
      u64((commandCommand.copyLength & 0x1ffffff) + ((commandCommand.copyLength | 0) >> 25) - meaning.copyBase),
    ),
  );
}

export function commandCommandWithLengths(cpu: D, commandCommand: CommandCommand, code: u64): u64 {
  "use inline";
  const x = [MULTIPLIERS()[(commandCommand.symbol % 0x400) * 2], MULTIPLIERS()[(commandCommand.symbol % 0x400) * 2 + 1]];
  const insert = x[0];
  const copy_ = x[1];
  const coded = (commandCommand.copyLength + ((commandCommand.copyLength | 0) >> 25)) >>> 0;
  return wrapU64(wrapU64(code + wrapU64(insert * u64(commandCommand.insertLength))) + wrapU64(copy_ * u64(coded)));
}

/** With some more, which tends to be enough for the next blocks. */
export function commandsTryReserve(cpu: D, commands: Pinned<Commands>, count: usize): void {
  if (commands.list.capacity() - commands.list.length < count)
    memoryTryReserve_CommandCommand(cpu, commands.list, count + (0 + Math.trunc(count / 2)));
}

export function commandsEndWithPendingLiterals(cpu: D, commands: Pinned<Commands>): void {
  if (commands.pendingLiterals > 0) {
    commands.list.push(commandCommandInsertOnly(cpu, commands.pendingLiterals));
    const old = commands.pendingLiterals;
    commands.pendingLiterals = 0;
    commands.literalCount += old;
    return;
  }
}

/** Returns how far the last copy goes on into `block`, which comes after `processed` bytes. */
export function commandsExtendLast(cpu: D, commands: Pinned<Commands>, block: Pinned<InputBlock>, processed: u64): usize {
  const last = commands.list.length - 1;
  if (!(commands.list.length > 0 && commands.pendingLiterals === 0)) return 0;
  const distance = usizeOfInt(commands.lastDistances[0]);
  const code = distancePrefixCode(
    cpu,
    new DistancePrefix(commands.list.room[last].distancePrefix, commands.list.room[last].distanceExtra),
    block.params.distance,
  );
  if (code > DISTANCE_CODE_OFFSET && code - DISTANCE_CODE_OFFSET !== distance) return 0;
  const copied = commands.list.room[last].copyLength & 0x1ffffff;
  const start = int(minU64(wrapU64(processed - u64(copied)), 0xffffffffn));
  let source: Bytes | null;
  if (distance <= Math.min(start, block.maxBackwardDistance)) {
    source = block.window.bytes.subarray(((block.position - distance) & block.window.mask) >>> 0);
  } else {
    const x: PreparedDictionary | null = block.dictionary;
    const x2: Bytes | null =
      x !== null
        ? preparedDictionaryAtDistance(cpu, x, distance, Math.min(start + block.params.streamOffset, block.maxBackwardDistance))
        : null;
    source = x2 !== null ? (copied <= x2.length ? x2.subarray(copied) : null) : null;
  }
  const data: Bytes = inputBlockDataFrom(cpu, block, block.position);
  const extension = source !== null ? matchLength(cpu, source, data) : 0;
  commands.list.room[last] = commands.list.room[last].withCopyLength((commands.list.room[last].copyLength + (extension >>> 0)) >>> 0);
  commands.list.room[last] = commands.list.room[last].withSymbol(
    combineLengthCodes(
      cpu,
      insertLengthCode(cpu, commands.list.room[last].insertLength),
      copyLengthCode(cpu, (commands.list.room[last].copyLength & 0x1ffffff) + ((commands.list.room[last].copyLength | 0) >> 25)),
      (new DistancePrefix(commands.list.room[last].distancePrefix, commands.list.room[last].distanceExtra).packed & 0x3ff) === 0,
    ),
  );
  return extension;
}
