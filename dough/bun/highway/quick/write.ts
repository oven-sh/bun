"use dough";
// What follows the header of a meta-block
import { bitOf, check, int, isInside, load16, load64, opaque, partOf, requires, store, store16, store32, store64 } from "dough";
import { u64, wrapU64 } from "dough";
import { all16, fill32, narrowed, words } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { writeCode, writeFixedCode, Writer } from "./codes.ts";
import { cluster, countBeyondAscii, countByContext, countByUtf8, countPlainly, countSomeByContext, regroup } from "./contexts.ts";
import { writeContextMap } from "./contexts.ts";
import { bitsFor, bitsOfBytes, countItems, distanceSlots, literalCost } from "./costs.ts";
import { twoItems } from "./emit.ts";
import { CODES, COMMAND_BITS, COMMAND_CODES, COMMAND_SYMBOLS, CONTEXTS, DISTANCE_CODES, FIRST_COMMAND, FIXED_COMMANDS } from "./layout.ts";
import { FIXED_DISTANCES, FORMAT, ITEMS, LITERAL_ENDS, LITERALS, LOCAL, NO_DISTANCE, NONE, OF_DISTANCES, TREE_COUNTS } from "./layout.ts";
import { WORK } from "./layout.ts";
import type { Quick } from "./state.ts";

const COMMANDS = CODES + 8 * FIRST_COMMAND;

function seldom(): void {
  "use cold";
}
const DISTANCE_BITS = LOCAL + 16384;

/** Makes items of the literals and the commands. */
function spread(d: D, w: Uint8Array, count: Int<0, 32767>): void {
  "use noinline";
  requires(w.length >= WORK);
  let indices = twoItems(0);
  let from: u16 = 0;
  for (let i = 0; i < count; i++) {
    store32(w, ITEMS + 2 * ((2 * i + from) & 0xffff), indices);
    indices = (indices + 0x20002) >>> 0;
    const to = load16(w, LITERAL_ENDS + 2 * i);
    let at: Int<0, 65551> = from;
    do {
      store(w, ITEMS + 4 + 2 * ((2 * i + at) & 0xffff), narrowed(words(d, w, LITERALS + 4 * at), words(d, w, LITERALS + 4 * at + 32)));
      at += 16;
    } while (at < to);
    from = to;
  }
}

/** Up to `most` bytes */
function writeItems(d: D, w: Uint8Array, count: u16, most: u32, writer: Writer, out: Uint8Array): void {
  "use noinline";
  requires(w.length >= WORK);
  const code = (item: Int<0, 65560>): u64 => load64(w, CODES + 8 * load16(w, ITEMS + 2 * item));
  // From one to eight bits are left over, and counted down from zero.
  let at: int = writer.at - bitOf(writer.count === 0n);
  let bits = writer.bits,
    left = wrapU64(0n - writer.count) | 0xfffffffffffffff8n;
  check(out.length >= 8);
  const room = out.length - 7;
  const add = (some: u64, length: u64, after: u64): void => {
    "use inline";
    bits = (bits >> (length & 63n)) | some;
    check(isInside(at, room));
    store64(out, at, bits >> (after & 63n));
    at += int((after >> 3n) & 7n) ^ 7;
    left = after | 0xfffffffffffffff8n;
  };
  // They are loaded ahead, so that they are there after a wrong guess.
  let [a, b, c, e] = [code(0), code(1), code(2), code(3)];
  for (let item = 0; item < count; item += 4) {
    let all = (a >> (b & 63n)) | b,
      total = wrapU64(a + b);
    a = code(item + 4);
    b = code(item + 5);
    all = opaque((all >> (c & 63n)) | c);
    total = opaque(wrapU64(total + c));
    c = code(item + 6);
    all = opaque((all >> (e & 63n)) | e);
    total = opaque(wrapU64(total + e));
    e = code(item + 7);
    const after = wrapU64(left - total);
    if ((after & 255n) >= 198n) {
      add(all, total, after);
      continue;
    }
    seldom();
    for (let i = item; i < Math.min(item + 4, count) && at - writer.at + 2 * (count - item) + 64 < most; i++) {
      const one = code(i);
      add(one, one, wrapU64(left - one));
    }
  }
  writer.at = at;
  writer.bits = bits;
  writer.count = wrapU64(0n - left);
  writer.flush(out);
}

/** Replaces the symbols by their codes. The sum of the sizes */
function translate(w: Uint8Array, count: Int<0, 32767>, commandCodes: Int<0, 524288>): u32 {
  "use noinline";
  requires(w.length >= WORK);
  const codes = partOf(w, commandCodes, 524288);
  let bits: u32 = 0;
  for (let i = COMMANDS; i < COMMANDS + 16 * count; i += 16) {
    const command = wrapU64(load64(w, i) + load64(codes, 8 * load16(w, i))),
      distance = wrapU64(load64(w, i + 8) + load64(w, DISTANCE_CODES + 8 * load16(w, i + 8)));
    store64(w, i, command);
    store64(w, i + 8, distance);
    bits = (bits + int(wrapU64(command + distance) & 255n)) >>> 0;
  }
  return bits;
}

function finishItems(d: D, w: Uint8Array, count: Int<1, 65535>, commands: u16): void {
  requires(w.length >= WORK);
  store16(w, ITEMS + 2 * count - 2, twoItems(commands) & 0xffff);
  store(w, ITEMS + 2 * count, all16(d, FIRST_COMMAND - 1));
}

/** The number of trees */
function countLiterals(d: D, q: Quick, w: Uint8Array): Int<0, 15> {
  requires(w.length >= WORK);
  const format = q.format,
    count = q.settledLiterals;
  check(format.length >= FORMAT);
  const lut = CONTEXTS + 512 * bitOf(q.isBinary);
  const mayHaveContexts = q.maxTrees > 1 && count >= q.minInsert * q.settledCommands;
  let hasContexts = mayHaveContexts && count >= (q.isBinary ? 4000 : 1100);
  if (hasContexts && count >= 12000 && q.hadContexts === 0) {
    countSomeByContext(w, format, lut, count, 7);
    hasContexts = cluster(d, w, 2, 7) > 1;
  }
  if (hasContexts) {
    if (q.isBinary) countByContext(d, w, format, lut, count, true);
    else countByContext(d, w, format, lut, count, false);
    const trees = cluster(d, w, q.maxTrees, 1);
    regroup(d, w, count);
    return trees;
  }
  if (mayHaveContexts && count < 1100 && !q.isBinary && countBeyondAscii(d, w, count) >= 100) return countByUtf8(w, format, lut, count);
  countPlainly(d, w, count);
  return 1;
}

function writeDistanceCode(d: D, q: Quick, w: Uint8Array, isHasty: boolean, writer: Writer, out: Uint8Array): void {
  requires(w.length >= WORK);
  const counts = q.before + OF_DISTANCES,
    symbols = q.distanceSymbols[q.kind];
  const fixed =
    symbols === 64 ? writeFixedCode(d, w, FIXED_DISTANCES, 64, COMMANDS + 8, q.settledCommands, counts, q.haste, writer, out) : 0;
  if (fixed !== 0) w.copyWithin(DISTANCE_CODES, fixed, fixed + 512);
  else {
    const slots = distanceSlots(q);
    w.fill(0, DISTANCE_BITS, DISTANCE_BITS + 136);
    for (let i = 16 + q.directCodes, bits = 1; i < slots; i += 2 << q.postfixBits[q.kind], bits++) {
      w.fill(bits & 63, DISTANCE_BITS + i, DISTANCE_BITS + i + 16);
    }
    writeCode(d, w, counts, slots, symbols & ~31, q.distanceSymbolBits[q.kind], DISTANCE_BITS, isHasty, DISTANCE_CODES, writer, out);
  }
  store64(w, DISTANCE_CODES + 8 * NO_DISTANCE, wrapU64(0n - u64(NO_DISTANCE)));
}

function writeBlock(d: D, q: Quick, w: Uint8Array, most: usize, out: Uint8Array, position: usize): usize {
  requires(w.length >= WORK);
  const count = q.settledLiterals,
    commands: Int<0, 32767> = q.settledCommands,
    postfix = q.postfixBits[q.kind];
  const following = words(d, w, LITERALS + 4 * count),
    further = words(d, w, LITERALS + 4 * count + 32);
  const writer = new Writer(out, position);
  writer.write(out, 11, u64((postfix << 3) | ((q.directCodes >> postfix) << 5) | ((2 + bitOf(q.isBinary)) << 9)));
  const items: Int<1, 65535> = count + 2 * commands + 1;
  let trees: Int<0, 15> = 1;
  if (!q.hasItems) trees = countLiterals(d, q, w);
  else {
    finishItems(d, w, items, commands);
    if (countItems(d, w, items, count * 100, most) === 0) return position;
  }
  // Eight bits for each take next to nothing to describe.
  if (q.isBinary && isInside(count - 16, 400) && bitsFor(d, w, TREE_COUNTS, NONE, 256, 4) >= 8 * count) fill32(w, TREE_COUNTS, 256, 1);
  const isHasty = q.shortcuts === 2 && items < 1200;
  q.hadContexts = bitOf(trees > 1);
  if (trees > 1) writeContextMap(d, w, trees, writer, out);
  writer.write(out, 1 + bitOf(trees === 1), 0n);
  for (let tree = 0; tree < trees; tree++) {
    writeCode(d, w, TREE_COUNTS + 1024 * tree, 256, 256, 8, 0, isHasty, CODES + 2048 * tree, writer, out);
  }
  let commandCodes = writeFixedCode(d, w, FIXED_COMMANDS, COMMAND_SYMBOLS, COMMANDS, commands, q.before, q.haste, writer, out);
  if (commandCodes === 0) {
    writeCode(d, w, q.before, COMMAND_SYMBOLS, 0, 10, COMMAND_BITS, isHasty, COMMAND_CODES, writer, out);
    commandCodes = COMMAND_CODES;
  }
  writeDistanceCode(d, q, w, isHasty, writer, out);
  if (!q.hasItems) {
    spread(d, w, commands);
    finishItems(d, w, items, commands);
  }
  const others = translate(w, commands, commandCodes);
  store64(w, COMMANDS - 8, 0n);
  const startedAt = writer.at,
    startedWith = int(writer.count & 7n);
  writeItems(d, w, items, 14 * commands + 2 * count + 120, writer, out);
  const literalBits = (writer.at - startedAt) * 8 - others + (count > 12 * commands ? 8 : int(writer.count & 7n) - startedWith);
  if (count > 256) q.literalCost = literalCost(literalBits, count);
  store(w, LITERALS + 4 * count, following);
  store(w, LITERALS + 4 * count + 32, further);
  return writer.finish(out);
}

/** For the meta-block that is ready, which has `length` bytes. Nothing if they hardly shrink. */
export function write(d: D, q: Quick, w: Uint8Array, length: usize, out: Uint8Array, position: usize): usize {
  requires(w.length >= WORK);
  const count = q.settledLiterals,
    settled = q.settledCommands,
    most = length * q.maxSize;
  const mayShrink = count < 4096 || count * 800 < most || q.hasItems || bitsOfBytes(d, w, w, LITERALS + 2, count, 4) * 100 < most;
  const end = mayShrink ? writeBlock(d, q, w, most, out, position) : position;
  w.copyWithin(LITERALS, LITERALS + 4 * count, LITERALS + 4 * q.literals);
  w.copyWithin(COMMANDS, COMMANDS + 16 * settled, COMMANDS + 16 * q.commands);
  q.commands -= settled;
  q.literals -= count;
  for (let i = 0; i < q.commands; i++) store16(w, LITERAL_ENDS + 2 * i, (load16(w, LITERAL_ENDS + 2 * (i + settled)) - count) & 0xffff);
  q.settledCommands = q.settledLiterals = q.settledBits = 0;
  return end;
}
