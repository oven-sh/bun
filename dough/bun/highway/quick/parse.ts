"use dough";
// From bytes to the commands of a meta-block
import { and, at128, bitOf, check, ctz64, eq, int, isInside, load, load32, load64, requires, splat8, store, store16, store32 } from "dough";
import { store64, topBits, u64, wrapU64 } from "dough";
import { all, all16, equal, matchEnd } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { absorb, chooseBest, cover, repeatedDistances } from "./choose.ts";
import { bitsOfBytes, firstCost, increment, literalCost, settle } from "./costs.ts";
import { emit, gatherCarefully, longCommand, twoItems, widen } from "./emit.ts";
import { join } from "./join.ts";
import { CHUNK, CODES, COUNTS_SIZE, DISTANCES, ENDS, FIRST_COMMAND, FIRST_NODE, ITEMS, LAST, LITERAL_ENDS, LITERALS } from "./layout.ts";
import { MAX_HELD, MAX_WEIGHT, NO_DISTANCE, PATH_A, PATH_B, PATH_DISTANCES, PATH_END, PATH_ENDS, PATH_START, SECTION } from "./layout.ts";
import { STARTS, WORD, WORK } from "./layout.ts";
import type { Length, Node, Path, Position, Step } from "./layout.ts";
import { baseOf, factorFor, filter, measure, pick, pickAny, swap, tryRuns } from "./pick.ts";
import { putMatch, repeat } from "./repeat.ts";
import { FIRST_TABLE } from "./state.ts";
import type { Quick } from "./state.ts";
import { bitsInUse, dropWhatLeftTheWindow, findStride, indexAll, isSparse, matchedBy, missedBy, oddBytes } from "./survey.ts";
import { splitAtDictionaryEnd, startTables } from "./survey.ts";
import { lookBack, walk, walkList } from "./walk.ts";
import { addWords } from "./words.ts";

export function indexRange(d: D, q: Quick, w: Uint8Array, bytes: Uint8Array, from: Position, end: Position): void {
  requires(w.length >= WORK);
  if (q.shortcuts === 2) return;
  q.adapt();
  for (let at = from; at < end; at += CHUNK) indexAll(d, q, w, bytes, at, Math.min(end - at, CHUNK), false);
}

function hold(q: Quick, start: u32, end: u32, distance: u32): void {
  q.heldStart = start;
  q.heldEnd = end;
  q.heldDistance = distance;
}

function holdFrom(q: Quick, w: Uint8Array, path: Path, i: Step): void {
  requires(w.length >= WORK);
  hold(q, load32(w, path + 4 * i), load32(w, path + PATH_ENDS + 4 * i), load32(w, path + PATH_DISTANCES + 4 * i));
}

/** How far the match that is held can be extended */
function limitOfHeld(q: Quick, end: Position): int {
  const middle = q.dictionaryEnd + q.heldDistance;
  return q.heldStart < middle ? Math.min(middle, end) : end;
}

function emitAll(d: D, q: Quick, w: Uint8Array, bytes: Uint8Array, path: Path, first: Step, to: Step): void {
  requires(w.length >= WORK);
  let from = first;
  // Together, these lengths would have too many extra bits for one write.
  const start = load32(w, path + 4 * from);
  if (from < to && start >= q.covered + 6210 && load32(w, path + PATH_ENDS + 4 * from) >= start + 2118) {
    putMatch(w, path, from - 1, start, start + 2000, load32(w, path + PATH_DISTANCES + 4 * from));
    from--;
  }
  for (let i = from, at: u32 = q.covered; q.dictionaryEnd !== 0 && i < to; i++) {
    const position = Math.max(load32(w, path + 4 * i), at) - q.dictionaryEnd,
      distance = load32(w, path + PATH_DISTANCES + 4 * i);
    if (distance < WORD && position >= 0 && distance > position) {
      store32(w, path + PATH_DISTANCES + 4 * i, (distance + Math.min(position + q.streamOffset, q.maxBackward) - position) >>> 0);
    }
    at = load32(w, path + PATH_ENDS + 4 * i);
  }
  if (q.commands === 0 && from < to) {
    const spanned = (load32(w, path + PATH_ENDS + 4 * (to - 1)) - q.covered) >>> 0;
    const hasFew = (): boolean => q.minInsert !== 0 && spanned < matchedBy(w, path, from, to) + q.minInsert * (to - from);
    q.hasItems = q.shortcuts !== 0 && (q.maxTrees === 1 || hasFew());
  }
  if (!q.hasItems) emit(d, q, w, bytes, path, from, to, false, false);
  else if (q.shortcuts === 2) emit(d, q, w, bytes, path, from, to, true, true);
  else emit(d, q, w, bytes, path, from, to, true, false);
}

/** A meta-block is ready after that. It goes up to `end`, or else there is another one to come. */
export function close(d: D, q: Quick, w: Uint8Array, bytes: Uint8Array, end: Position): void {
  requires(w.length >= WORK);
  q.favorite = q.trust = 0;
  if (q.heldDistance !== 0) {
    while (q.heldEnd < limitOfHeld(q, end) && bytes[q.heldEnd] === bytes[q.heldEnd - q.heldDistance]) q.heldEnd++;
    putMatch(w, PATH_A, PATH_START, q.heldStart, q.heldEnd, q.heldDistance);
    q.heldDistance = 0;
    emitAll(d, q, w, bytes, PATH_A, PATH_START, PATH_START + 1);
  }
  const { covered, commands, literals } = q;
  if (end > covered) {
    const insert = end - covered;
    // Without commands, it is stored as is.
    if (commands === 0 && insert >= 256 && bitsOfBytes(d, w, bytes, covered, insert, 1) * 100 >= insert * q.maxSize) {
      q.settledCovered = q.covered = end;
      q.settledBits = 0;
      q.literalCost = 30;
      q.isReady = true;
      return;
    }
    if (commands === 0) q.hasItems = q.shortcuts !== 0 && q.maxTrees === 1;
    if (q.hasItems) {
      const items: u16 = literals + 2 * commands + 2;
      store32(w, ITEMS + 2 * items - 4, twoItems(commands));
      let done = 0;
      for (; done + 32 <= insert; done += 32) {
        check(covered + done + 32 <= bytes.length);
        widen(d, w, bytes, covered + done, items + done);
      }
      for (; done < insert; done++) store16(w, ITEMS + 2 * (items + done), bytes[covered + done]);
    } else gatherCarefully(d, q, w, bytes, covered, end, literals);
    q.literals = literals + insert;
    store16(w, LITERAL_ENDS + 2 * commands, q.literals);
    if (commands === 0) w.fill(0, q.after, q.after + COUNTS_SIZE);
    const code = longCommand(w, insert, 4);
    store64(w, CODES + 8 * FIRST_COMMAND + 16 * commands, code);
    store64(w, CODES + 8 * FIRST_COMMAND + 16 * commands + 8, u64(NO_DISTANCE));
    increment(w, q.after + 4 * int(code & 0xffffn));
    q.commands = commands + 1;
    q.covered = end;
  }
  if (q.commands !== q.settledCommands) settle(d, q, w, true);
  q.isReady = true;
}

/** What may be one for `4 * most` bytes, or else zero */
function periodAt(d: D, bytes: Uint8Array, at: Position, most: u8): u8 {
  const e = at128(d);
  for (let i = 1; i <= most; i += 16) {
    const same = (offset: u16): u8x16 => eq(load(e, bytes, at + offset + i), splat8(e, bytes[at + offset]));
    const every = topBits(and(and(same(0), same(most - 3)), and(same(2 * most - 2), same(3 * most - 1))));
    if (every !== 0n) return i + ctz64(every);
  }
  return 0;
}

/** Goes from match to match, as long as there is little between them. How far it got, and `q.listed` where the path ends */
function stride(d: D, q: Quick, w: Uint8Array, bytes: Uint8Array, gram: u8, from: Position, end: Position, latest: u32, first: Step): int {
  "use noinline";
  requires(w.length >= WORK);
  const table = q.table(FIRST_TABLE);
  const factor = factorFor(gram),
    shift = u64((48 - q.tableBits[0]) & 63),
    base = baseOf(q, from) - from,
    lowest = q.origin + 32,
    maxBackward = q.maxBackward;
  const exchange = (at: int): u32 => {
    "use inline";
    const entry = wrapU64((wrapU64(load64(bytes, at) * factor) >> 16n) + u64((base + at) >>> 0));
    const slot = 4 * int((entry >> shift) & 0xffffffffn),
      low = int(entry & 0xffffffffn);
    check(isInside(slot, table.length - 3));
    const old = load32(table, slot);
    store32(table, slot, low);
    return (low - old) >>> 0;
  };
  let at = from,
    to = first;
  let last = isInside(latest - 1, Math.min(at - lowest, maxBackward)) ? latest : 1;
  for (let stop = Math.min(at + 64, end); at < stop;) {
    let distance = exchange(at);
    let differs = isInside(distance - 1, Math.min(at - lowest, maxBackward)) ? load64(bytes, at) ^ load64(bytes, at - distance) : 1n;
    let start: int = at;
    if ((differs & 0xffffffffn) === 0n) start = at - Math.clz32(~equal(d, bytes, at - 32, at - 32 - distance));
    else {
      start = ++at;
      differs = load64(bytes, at) ^ load64(bytes, at - last);
      if ((differs & 0xffffffffn) !== 0n) continue;
      distance = last;
    }
    if (at + 8 > end) {
      at = end;
      break;
    }
    at = differs !== 0n ? at + (ctz64(differs) >> 3) : matchEnd(d, bytes, at + 8, distance, end);
    putMatch(w, PATH_A, to, start, at, distance);
    to = (to + 1) & 4095;
    last = distance;
    exchange(at - 2);
    stop = Math.min(at + 64, end);
  }
  q.listed = to;
  return at;
}

function shorter(w: Uint8Array, path: Path, from: Step, to: Step, than: u32): int {
  requires(w.length >= WORK);
  let total = 0;
  for (let i = from; i < to; i++) total += bitOf((load32(w, path + PATH_ENDS + 4 * i) - load32(w, path + 4 * i)) >>> 0 < than);
  return total;
}

/** How many matches are hard to find with the largest radius */
function nearOnes(w: Uint8Array, from: Step, to: Step): int {
  requires(w.length >= WORK);
  let total = 0;
  for (let i = from; i < to; i++) total += bitOf(load32(w, PATH_A + PATH_DISTANCES + 4 * i) < 4);
  return total;
}

/** The literals up to `at` that have no command yet */
function pendingAt(q: Quick, at: Position): int {
  return q.heldDistance !== 0 ? ((q.heldStart - q.covered) >>> 0) + at - Math.min(at, q.heldEnd) : at - Math.min(at, q.covered);
}

/** With all shortcuts */
function parseHastily(d: D, q: Quick, w: Uint8Array, bytes: Uint8Array, start: Position, end: Position): Position {
  "use noinline";
  requires(w.length >= WORK);
  let at = start;
  while (at < end) {
    const pending = pendingAt(q, at);
    const isFull = q.literals + pending + 2 * q.commands >= MAX_WEIGHT;
    if (isFull && q.commands === 0) {
      close(d, q, w, bytes, at);
      break;
    }
    if (isFull || (pending >= 2 * SECTION && q.commands !== 0)) {
      settle(d, q, w, true);
      q.isReady = true;
      break;
    }
    if (q.usedBits === 0) {
      startTables(q);
      q.checksAfter = 0;
      const period = q.covered <= at && q.heldDistance === 0 && end - at >= 64 ? periodAt(d, bytes, at, end - at >= 512 ? 128 : 16) : 0;
      const stop = Math.min(at + period + 256, end);
      if (period !== 0 && matchEnd(d, bytes, at + period, period, stop) === stop) hold(q, at + period, stop, period);
    }
    if (q.heldDistance !== 0 && q.heldEnd >= at) {
      q.heldEnd = matchEnd(d, bytes, q.heldEnd, q.heldDistance, end);
      if (q.heldEnd === end) return end;
      at = Math.max(at, q.heldEnd - 32);
    }
    // In chunks
    const barrenFor = q.indexed,
      runsAfter = q.mostMatched,
      isEasy = q.isBarren !== 0;
    const isProbe = (barrenFor & 7) === 4;
    const thin = barrenFor < 2 || isProbe ? 0 : Math.min(barrenFor >>> 1, 4) + 3;
    const covered = q.heldDistance !== 0 ? q.heldEnd : q.covered,
      first = PATH_START + 1;
    let length = Math.min(end - at, isProbe ? 512 : CHUNK),
      from: Step = first,
      to: Step = first;
    if (thin === 0 && !q.isPlain) {
      if ((q.checksAfter & 3) === 0) q.isBinary = oddBytes(d, bytes, at, length) >= (q.isBinary ? 5 : 10);
      q.checksAfter = (q.checksAfter + 1) & 255;
    }
    // What is in the table gets lost.
    if (!q.isFine) q.hashesBinary = q.isBinary;
    const isNarrow = q.repeatsAfter !== 0 || q.isBinary;
    const limit = Math.min(end - at, length + 32),
      radius = isNarrow ? 1 : isEasy ? 3 : q.radius;
    const gram = q.gram(bitOf(q.hashesBinary));
    if ((q.isPlain || q.isDense) && at >= q.origin + 64) {
      const last = q.heldDistance !== 0 ? q.heldDistance : load32(w, LAST);
      length = stride(d, q, w, bytes, gram, Math.max(at, covered), at + limit, last, to) - at;
      to = q.listed;
    } else {
      const base = baseOf(q, at);
      let picked = thin !== 0 ? pickAny(w, base, length, thin) : pick(d, w, bytes, at, base, length, radius);
      // Where many steps are the same, few stand out.
      const areFew = runsAfter !== 0 ? !isEasy && picked * (4 * radius - 1) < length : picked * (12 * radius + 6) < length * 5;
      if (thin === 0 && !isNarrow && areFew) {
        picked = pick(d, w, bytes, at, base, length, 1);
        q.repeatsAfter = runsAfter !== 0 ? 3 : 1;
      }
      swap(d, w, bytes, at, base, q.table(FIRST_TABLE), q.tableBits[0], gram, picked);
      const tries = thin === 0 && runsAfter === 0 && (q.repeatsAfter !== 0 || q.isBinary) && picked * 7 < length * 2;
      if (tries) picked = tryRuns(d, w, bytes, at, base, picked);
      const count = measure(d, w, bytes, at, filter(d, q, w, at, length, base, gram, picked), limit);
      to = cover(d, w, at, at - q.origin, count, covered - at, limit, q.literalCost !== 0 ? q.literalCost : 20, PATH_A, to);
      if (runsAfter !== 0) q.mostMatched = runsAfter - 1;
      else if ((tries || q.repeatsAfter !== 0) && nearOnes(w, first, to) * 128 < length) q.mostMatched = isEasy ? 31 : 7;
      const firstEnd = load32(w, PATH_A + PATH_ENDS + 4 * first);
      if (thin !== 0 && to > first && (firstEnd - load32(w, PATH_A + 4 * first)) >>> 0 >= 8) {
        length = firstEnd < at ? length : Math.min(Math.max(firstEnd - at, 1), length);
        to = first + 1;
        q.indexed = 1;
      } else {
        const matched = matchedBy(w, PATH_A, first, to);
        const isPoor = q.isBinary ? matched < 4 * (to - first) + (length >> 5) : (to - first) * 256 < length + 256 && matched * 32 < length;
        q.indexed = isPoor ? (barrenFor + 1) >>> 0 : 0;
      }
    }
    q.isDense = q.isBinary && thin === 0 && shorter(w, PATH_A, first, to, 8) * (q.isDense ? 12 : 24) > length;
    at += length;
    const found = to - first,
      before = q.literals;
    if (q.heldDistance !== 0) {
      putMatch(w, PATH_A, --from, q.heldStart, q.heldEnd, q.heldDistance);
      q.heldDistance = 0;
    }
    if (to !== from && found * 32 < length && !(q.isPlain && q.isBinary && found * 128 < length)) {
      to = absorb(d, w, bytes, q.origin, PATH_A, from, to);
    }
    if (to !== from && load32(w, PATH_A + PATH_ENDS + 4 * to - 4) + MAX_HELD > at) holdFrom(q, w, PATH_A, --to);
    if (to !== from) emitAll(d, q, w, bytes, PATH_A, from, to);
    q.heldStart = Math.max(q.heldStart, q.covered);
    const open = q.literals - before + at - Math.min(at, q.heldDistance !== 0 ? q.heldEnd : q.covered);
    q.isPlain = ((q.isBinary ? 5 : 8) * found + open) * (q.isPlain ? 4 : 6) < length;
    q.isFine = open * 2 < length;
    q.isBarren = bitOf(open * 12 < length);
    q.repeatsAfter -= bitOf(q.mostMatched !== 0 && q.repeatsAfter !== 0);
  }
  return at;
}

/** Whether a meta-block is ready before `at` */
function endsBefore(d: D, q: Quick, w: Uint8Array, bytes: Uint8Array, at: Position, end: Position): boolean {
  requires(w.length >= WORK);
  const pending = pendingAt(q, at);
  const weight = q.literals + pending + 2 * q.commands;
  const isFull = weight >= MAX_WEIGHT;
  const bitsOf = (back: u8, count: u8): int => bitsOfBytes(d, w, bytes, at - back * CHUNK, count * CHUNK, 1);
  const mayDiffer = pending >> 12 === 2 && q.heldDistance === 0 && q.literalCost < 29;
  if (q.commands === 0 && (isFull || (mayDiffer && bitsOf(2, 1) + bitsOf(1, 1) + 2000 < bitsOf(2, 2)))) {
    close(d, q, w, bytes, at);
    return true;
  }
  const odd = weight >= 1500 && end - at >= CHUNK / 2 ? oddBytes(d, bytes, at, Math.min(end - at, CHUNK)) : 10;
  const changes = q.isBinary ? odd < 4 : odd > 20;
  q.isBarren &= bitOf(!changes);
  if (changes && q.isBinary && q.covered <= at) {
    // In one piece, because nothing can follow its last command
    q.settledBits = 0x3fffffff;
    close(d, q, w, bytes, Math.max(at, q.heldDistance !== 0 ? q.heldEnd : 0));
    return true;
  }
  const isEnd = isFull || (changes && q.commands !== 0) || (pending >= 2 * SECTION && q.commands !== 0);
  const unsettled = q.literals - q.settledLiterals + 2 * (q.commands - q.settledCommands);
  if (isEnd ? q.commands !== q.settledCommands : !q.hasItems && unsettled >= SECTION) settle(d, q, w, isEnd);
  q.isReady ||= isEnd;
  return q.isReady;
}

function classify(d: D, q: Quick, bytes: Uint8Array, at: Position, end: Position): void {
  const odd = oddBytes(d, bytes, at, Math.min(end - at, 8192));
  if (q.isBinary !== odd >= 10) q.literalCost = q.repeatsAfter = q.checksAfter = 0;
  q.isBinary = odd >= 10;
  q.isDense = odd > (q.isDense ? 3 : 20);
  q.adapt();
  q.kind = end - at < 8192 ? 2 : bitOf(q.isBinary);
  if (q.literalCost !== 0 && q.kind !== 2) return;
  q.literalCost = (q.isBinary ? 24 : 20 + q.kind * (q.indexed < 8192 ? 1 : 3)) + Math.trunc(2048 / (end - at + 128));
}

function findMatches(
  d: D,
  q: Quick,
  w: Uint8Array,
  bytes: Uint8Array,
  at: Position,
  first: int,
  length: Length,
  limit: u16,
  isApart: boolean,
  competes: boolean,
  lowest: int,
): Node {
  requires(w.length >= WORK);
  if (q.isBarren !== 0) walkList(d, q, w, bytes, at, first, limit);
  else {
    if (isApart) dropWhatLeftTheWindow(q, w, at, length);
    walk(d, q, w, bytes, at, Math.min(first, length), length, limit, Math.min(at + 1 - 32, q.reach));
  }
  store(w, ENDS, all16(d, 0x8000));
  store(w, DISTANCES, all(d, 0));
  store(w, DISTANCES + 32, all(d, 0));
  if (competes) {
    store16(w, STARTS + 2 * FIRST_NODE, (q.heldStart - at) & 0xffff);
    store16(w, ENDS + 2 * FIRST_NODE, (q.heldEnd - at) & 0xffff);
    store32(w, DISTANCES + 4 * FIRST_NODE, q.heldDistance);
  }
  return lookBack(d, w, bytes, at, FIRST_NODE + bitOf(competes), lowest);
}

/** Now and then, and when the matches dry up. Whether to go through the chunk again */
function reconsider(
  d: D,
  q: Quick,
  w: Uint8Array,
  bytes: Uint8Array,
  stop: Position,
  length: Length,
  matched: Length,
  bits: int,
  from: Step,
  to: Step,
): boolean {
  requires(w.length >= WORK);
  q.mostMatched = Math.max(q.mostMatched, matched >> 5);
  if (q.checksAfter !== 0 && matched + 1200 > q.mostMatched * 32) {
    q.checksAfter--;
    return false;
  }
  if (length < CHUNK / 2) return false;
  const isNoise = q.isBarren !== 0 && q.literalCost >= 29;
  q.checksAfter = (q.repeatGain !== 0 ? 3 : 7) + bitOf(isNoise) * 8;
  q.mostMatched = matched >> 5;
  if (matched < CHUNK / 4 && (q.literalCost < 18 || isNoise))
    q.literalCost = literalCost(bitsOfBytes(d, w, bytes, stop - 512, 512, 1), 512);
  const mayMiss = (q.isBarren !== 0 || q.grams[0] > 4) && q.literalCost >= 18 && bits > 4 && matched < (CHUNK * 3) / 4;
  if (mayMiss && missedBy(w, bytes, stop, PATH_A, from, to) > (q.literalCost < 24 ? 220 : 120)) {
    q.isFine = true;
    q.isBarren = 0;
    q.adapt();
    return true;
  }
  if (q.isFine) {
    q.isFine = shorter(w, PATH_A, from, to, q.givenGrams[0] + q.radius) * 3 > to - from;
    q.adapt();
  }
  return false;
}

const SOME = 512;

function priceLiterals(d: D, q: Quick, w: Uint8Array, before: u16, goesOn: boolean): void {
  requires(w.length >= WORK);
  if (before < SOME && q.literals >= SOME && goesOn) {
    q.literalCost = Math.min(
      q.literalCost,
      q.hasItems ? firstCost(d, q, w) : literalCost(bitsOfBytes(d, w, w, LITERALS + 2, SOME, 4), SOME),
    );
  } else if (q.literalCost < 16 && before >> 11 !== q.literals >> 11 && !q.hasItems) {
    const bits = bitsOfBytes(d, w, w, LITERALS + 4 * (q.literals - SOME) + 2, SOME, 4);
    q.literalCost = Math.max(q.literalCost, literalCost(bits, SOME) - 4);
  }
}

/** How far it got before a meta-block was ready */
export function parse(d: D, q: Quick, w: Uint8Array, bytes: Uint8Array, start: Position, end: Position): Position {
  requires(w.length >= WORK);
  if (q.shortcuts === 2) return parseHastily(d, q, w, bytes, start, end);
  q.adapt();
  let at = start;
  while (at < end && !endsBefore(d, q, w, bytes, at, end)) {
    if (q.commands === 0 && q.isBarren === 0) classify(d, q, bytes, at, end);
    // What a flush cut off may go on.
    const last = load32(w, LAST);
    if (q.commands === 0 && q.covered === at && q.dictionaryEnd === 0 && isInside(last - 1, Math.min(at - q.origin, q.maxBackward))) {
      if (end - at >= 32 && equal(d, bytes, at, at - last) === 0xffffffff) hold(q, at, at + 2, last);
    }
    // It may be all one match.
    const isFirst = q.indexed === 0 && q.covered <= at && q.heldDistance === 0 && end - at >= 64;
    const period = isFirst ? periodAt(d, bytes, at, end - at >= 512 ? 128 : 16) : 0;
    const stop = Math.min(at + period + 256, end);
    if (isInside(period - 1, q.radius !== 0 ? 128 : 16) && matchEnd(d, bytes, at + period, period, stop) === stop) {
      hold(q, at + period, stop, period);
    }
    let first = 0;
    if (q.heldDistance !== 0 && q.heldEnd >= at) {
      const heldEnd = matchEnd(d, bytes, q.heldEnd, q.heldDistance, limitOfHeld(q, end));
      q.heldEnd = heldEnd;
      // Its source is going to be forgotten first.
      for (let i = Math.max(at, (heldEnd - q.heldDistance) >>> 0); q.landmarkBits !== 0 && i + 256 < heldEnd; i += CHUNK) {
        indexAll(d, q, w, bytes, i, Math.min(heldEnd - 32 - i, CHUNK), true);
      }
      if (heldEnd === end && end - q.heldStart >= 48) return end;
      at = Math.max(at, heldEnd - 32);
      first = heldEnd - at;
    } else if (q.covered > at) first = q.covered - at;
    const length: Length = period > 16 && q.heldDistance === 0 ? period + 64 : Math.min(end - at, CHUNK);
    const limit: u16 = Math.min(end - at, length + 32);
    indexAll(d, q, w, bytes, at, length, q.isBarren !== 0);
    const looksAtFew = isSparse(q);
    if (q.isBarren !== 0 && q.listed >= 16 && !looksAtFew) {
      q.isBarren = q.checksAfter = 0;
      indexAll(d, q, w, bytes, at, length, false);
    }
    // Whether the distances into the dictionary are not what they are here
    const isApart = q.dictionaryEnd !== 0 && (q.streamOffset !== 0 || at + limit > q.dictionaryEnd + q.maxBackward);
    const bits = bitsInUse(d, bytes, at, length);
    const cost = Math.min(q.literalCost, bits !== 0 ? 4 * bits + 1 : 32);
    const competes = q.heldDistance !== 0 && q.heldStart + MAX_HELD > at && !looksAtFew;
    const lowest = Math.max((q.heldDistance !== 0 && !competes ? q.heldEnd : q.covered) - at, -1024);
    const count = looksAtFew
      ? measure(d, w, bytes, at, q.listed, limit)
      : findMatches(d, q, w, bytes, at, first, length, limit, isApart, competes, lowest);
    let path: Path = PATH_A,
      from: Step = PATH_START + 8,
      to: Step = PATH_END;
    if (looksAtFew || (q.shortcuts !== 0 && (count - FIRST_NODE) * 14 > length && repeatedDistances(d, w, count) * 6 < count)) {
      to = cover(d, w, at, at - q.origin, count, lowest, limit, cost, path, from);
    } else from = chooseBest(d, w, at, at - q.origin, count, lowest, limit, cost);
    if (q.heldDistance !== 0 && !competes) putMatch(w, path, --from, q.heldStart, q.heldEnd, q.heldDistance);
    if (looksAtFew && from < to && (to - from) * 24 < length) to = absorb(d, w, bytes, q.origin, path, from, to);
    const matched = Math.min(matchedBy(w, path, from, to), CHUNK);
    if (reconsider(d, q, w, bytes, at + length, length, matched, bits, from, to)) continue;
    q.heldDistance = 0;
    const moveTo = (last: Step): void => {
      to = last;
      from = PATH_START;
      path = PATH_A + PATH_B - path;
    };
    const mayJoin = q.seamBits !== 0 && from < to && (to - from) * (10 + q.joinToll) < matched && matched * 10 >= length * 8;
    if (mayJoin && length >= 1024 && q.dictionaryEnd === 0) {
      moveTo(join(d, q, w, bytes, at + limit, Math.min(end, at + 16 * CHUNK), cost, path, from, to, PATH_A + PATH_B - path));
    }
    let repeats = q.repeatGain !== 0 && q.repeatsAfter === 0;
    q.repeatsAfter -= bitOf(q.repeatsAfter !== 0);
    if (length === CHUNK && (q.isBinary || q.isBarren !== 0)) {
      const isRegular =
        32 * findStride(d, q, bytes, at, q.repeatGain !== 0 ? 3 : 4) > Math.min(matched + 1024, to - from > 400 ? 3000 : CHUNK);
      repeats ||= isRegular;
    }
    if (repeats && cost >= 12 && !isApart) moveTo(repeat(d, q, w, bytes, at, at + length, path, from, to, PATH_A + PATH_B - path));
    if (q.dictionaryEnd !== 0) moveTo(splitAtDictionaryEnd(q, w, path, from, to, PATH_A + PATH_B - path, q.covered));
    if (q.wordCredit !== 0 && q.isBarren === 0 && !isSparse(q)) {
      moveTo(addWords(d, q, w, bytes, at, at + length, path, from, to, PATH_A + PATH_B - path));
    }
    at += length;
    const few = q.isBarren !== 0 ? 8 : q.fewMatches;
    q.isBarren = bitOf(length === CHUNK && to - from < few && matchedBy(w, path, from, to) < 5 * few + 64);
    if (from === to) continue;
    if (load32(w, path + PATH_DISTANCES + 4 * to - 4) < WORD && load32(w, path + PATH_ENDS + 4 * to - 4) + MAX_HELD > at) {
      holdFrom(q, w, path, --to);
    }
    const before = q.literals;
    emitAll(d, q, w, bytes, path, from, to);
    q.isDense ||= looksAtFew && q.isPlain && (q.literals - before + 2 * (to - from)) * 8 > length;
    priceLiterals(d, q, w, before, at < end);
    q.heldStart = Math.max(q.heldStart, q.covered);
  }
  return at;
}
