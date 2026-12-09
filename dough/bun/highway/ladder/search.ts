"use dough";
"use on demand";
// What goes on in which order
import {
  and,
  bitOf,
  check,
  choose,
  eq,
  equalBits,
  int,
  isInside,
  join,
  load,
  load32,
  load64,
  popcount64,
  splat8,
  store,
  store32,
  u32x4,
} from "dough";
import { u64, soft, wrapU64, xor } from "dough";
import type { Vec } from "../../rust/vec.ts";
import { all, log2, lowest, words } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { differences, matchLen, matchLenBefore } from "./bytes.ts";
import { follow } from "./follow.ts";
import { climb, keyOf, Lookahead, spread } from "./graph.ts";
import { ATTACHED, ATTACHED_VALID, BACK, BEHIND, CHUNK, COUNTS, COVERED_MIN, FAR, FIRST, Job, LITERAL_LENS } from "./layout.ts";
import { LITERAL_PRICES, LITERALS, LONGEST, MATCH_LENS, NODES, NOTHING, OFFERS, OFFSETS, PAINTED, Parser, PLACE } from "./layout.ts";
import { ROUGH_OFFSET, SHORTEST, SLOTS, SPAN, VALID, WORK } from "./layout.ts";
import type { List, Place, Position } from "./layout.ts";
import { chooseWay, link, NONE } from "./links.ts";
import { parse, retrace, taken } from "./parse.ts";
import { derive, deriveRoughly, forget, LINK_BITS, rounded } from "./prices.ts";
import type { Rungs } from "./rungs.ts";
import { cover, FIRST_FACTOR, firstSlot, GOLDEN, grow, indexAbove, indexAll, isLarge, LAST_FACTOR, mark, RARE, reachOf } from "./tables.ts";
import { WEAK_BITS } from "./tables.ts";
import { recall, writeOne } from "./writer.ts";

type Bytes = Lasting<Uint8Array>;

/** The longer there has been no match, the fewer positions it looks at: those that the bytes pick, and some for what is periodic. */
function skip(d: D, r: Job, from: Position, unmatched: Position): Position {
  const WORTH_IT = 5,
    { prefix, ladder } = r,
    stage = Math.min(Math.trunc(unmatched / 4096), 3);
  const reach = reachOf(r, ladder, ladder.first),
    mask = splat8(d, ((32 << stage) - 1) & 255),
    end = Math.min(prefix.length, from + (2048 << stage));
  let added = 0,
    at = from;
  for (; at + 64 <= end; at += 32) {
    const some = equalBits(and(xor(load(d, prefix, at), load(d, prefix, at + 1)), mask), splat8(d, 0));
    for (
      let picked = (int(some & 0xffffffffn) | bitOf((at & 0xe0) === 0)) >>> 0;
      picked !== 0;
      picked = (picked & (picked - 1)) >>> 0, added++
    ) {
      const position = at + lowest(picked);
      const [slot, entry] = firstSlot(r, ladder, position);
      const distance = (entry - load32(ladder.entries, slot)) >>> 0;
      const isNear = (distance - 1) >>> 0 < reach && distance <= position + r.older.length;
      if (isNear && matchLen(d, r, position, distance, WORTH_IT) === WORTH_IT) return position;
      store32(ladder.entries, slot, entry);
    }
  }
  grow(d, ladder, ladder.first, added);
  return at;
}

function paintAnew(d: D, r: Job, classes: Int<1, 3>, old: Place, kept: Position, to: Position): void {
  const w = r.w,
    at = (r.floor - r.origin) & PLACE;
  for (let kind = 0; kind < classes; kind++) {
    const painted = PAINTED + 4 * (SPAN * kind + at);
    w.fill(0, painted - 4 * BACK, painted + 4 * (to + 16 - r.floor));
    for (let i = 0; i < kept; i++) {
      const len = w[OFFERS + 4 * (SPAN * kind + old + i) + 1];
      if (len !== 0) store32(w, painted + 4 * i, keyOf(r, len, -load32(w, NODES + 32 * (old + i) + 20 + 4 * kind) >>> 0));
    }
  }
}

/** The first that goes beyond `to` */
function takeHints(d: D, r: Job, classes: Int<1, 3>, first: u32, to: Position): u32 {
  const { w, hints } = r;
  let hint = first;
  for (; hint < hints.length && hints[hint] < to; hint += 3) {
    const start = Math.max(hints[hint], r.floor),
      distance = hints[hint + 2];
    if (distance !== 0 && distance <= Math.min(start + r.older.length, r.maxDistance)) {
      const painted = PAINTED + 4 * (SPAN * (classes - 1) + start - r.origin);
      store32(w, painted, Math.max(load32(w, painted), keyOf(r, matchLen(d, r, start, distance, LONGEST), distance)));
    }
    if (hints[hint + 1] > to) break;
  }
  return hint;
}

/** Nothing is learned about literals where short matches take their place. */
function areLiteralsOverpriced(d: D, r: Job, at: Position): boolean {
  let kinds = 0n,
    price = 0;
  for (let i = at - 128; i < at; i++) {
    kinds |= wrapU64(1n << u64(r.prefix[i] & 63));
    price += load32(r.w, LITERAL_PRICES + 4 * r.prefix[i]);
  }
  const count = popcount64(kinds);
  return count <= 8 && Math.trunc(price / 128) > rounded(log2((2 * count - 1) >>> 0) * 256 + 128);
}

function searchOptimal<C extends Exact<Int<1, 3>>, O extends Exact<boolean>>(d: D, r: Job, classes: C, hasOlder: O): void {
  const { w, ladder, attached, end } = r,
    olderLen = r.older.length;
  const top = log2((Math.min(end + olderLen, r.maxDistance) - 1) >>> 0);
  const startOf = (i: Int<1, 2>): i32 =>
    i < classes ? 1 << Math.max(0, top + 1 - Math.trunc((top + 2) / (classes + 1)) * (classes - i)) : 0x7fffffff;
  const ahead = new Lookahead(),
    hasShortest = ladder.count > 1 && ladder.all[ladder.count - 1].len === 3;
  r.secondClass = startOf(1);
  r.thirdClass = startOf(2);
  let at: Position = Math.max(r.start, olderLen !== 0 ? 1 : 2),
    known: Position = 0,
    priced: Position = 0,
    retry: Position = 0,
    hint: u32 = 0,
    isUsedUp = true;
  while (at < end) {
    if (isUsedUp) {
      const from = Math.max(known, at),
        old = (at - r.origin) & PLACE;
      let to = from < ahead.end ? ahead.end : Math.min(from + CHUNK, end);
      r.origin = from - BEHIND;
      r.floor = at;
      r.farCount = r.best = 0;
      paintAnew(d, r, classes, old, at <= known ? known + 1 - at : 0, to);
      to = climb(d, r, ladder, true, ahead, from, to, hasOlder);
      if (hasOlder && attached !== null) {
        attached.next = (attached.index + from) >>> 0;
        climb(d, r, attached, false, new Lookahead(), from, to, hasOlder);
      }
      hint = takeHints(d, r, classes, hint, to);
      // Where there have been no matches for a while, short ones are not going to pay off.
      if (at - r.anchor >= r.patience && at >= retry) {
        forget(d, r, (priced = at), 3);
        retry = at + Math.min(2 * (at - r.anchor), 32768);
      } else if (at - r.anchor >= r.patience && r.best < 5 << 24 && hint === r.hints.length) {
        at = to;
        known = 0;
        continue;
      }
      w.fill(0, SHORTEST + 4 * (at - BACK - r.origin), SHORTEST + 4 * ((hasShortest ? from : to + 8) - r.origin));
      spread(d, r, (at - BACK - r.origin) & PLACE, (to + 1 - r.origin) & PLACE, classes);
      known = to;
    }
    const step = at - r.start < 2048 ? 256 : 1024,
      before = at;
    if (at >= priced) {
      derive(d, r, at);
      priced = at + (step >> 1);
    }
    const planned = at + step + 128 >= known ? known : at + step,
      reach = Math.min(at - 1 + olderLen, r.maxDistance);
    const negated = (distance: u32): u32 => ((distance - 1) >>> 0 < reach ? -distance >>> 0 : 0xffffffff);
    const state = u32x4((at - r.anchor) >>> 0, negated(r.recent), negated(r.second), negated(r.third));
    parse(d, r, (at - r.origin) & PLACE, (planned - r.origin) & PLACE, state, classes, hasOlder);
    const { len, distance } = taken;
    const margin = len !== 0 || planned === end ? 0 : Math.min(14, planned - at - 1);
    ladder.sequences = 0;
    at = retrace(d, r, (at - r.origin) & PLACE, taken.at, taken.at - margin);
    if (at - before >= 128 && ladder.sequences * 10 > at - before && areLiteralsOverpriced(d, r, at)) forget(d, r, (priced = at), 3);
    if (len !== 0) {
      writeOne(d, r, at, len, distance);
      if (r.anchor >= ahead.end + COVERED_MIN) cover(d, r, ahead.end, r.anchor);
      recall(d, r);
      at = r.anchor;
    }
    isUsedUp = at >= known || (len === 0 && planned === known);
  }
  if (end - r.anchor >= 256) forget(d, r, end, 3);
}

function refill(d: D, ladder: Rungs, bytes: Uint8Array, index: int, from: int, to: int): void {
  const { len, log } = ladder.first,
    { entries, indexBits } = ladder;
  const factor = len > 4 ? LAST_FACTOR : 0,
    last = Math.max(len - 4, 0),
    shift = (32 - log) & 31,
    room = entries.length - 3;
  check(from >= 0 && to + last + 3 <= bytes.length);
  for (let at = from, own = (index + from) >>> 0; at < to; at++, own = (own + 1) >>> 0) {
    const hash = (Math.imul(load32(bytes, at), FIRST_FACTOR) + Math.imul(load32(bytes, at + last), factor)) >>> 0;
    const slot = 4 * (hash >>> shift);
    check(isInside(slot, room));
    store32(entries, slot, (((hash >>> WEAK_BITS) << indexBits) + own) >>> 0);
  }
}

/** The longer the first rung, the more of what spans the end of a match is new to it. About half is best. */
function review(d: D, r: Job, at: Position): void {
  const { w, ladder, older } = r,
    rung = ladder.first;
  const sum = (kind: Int<0, 1536>, from: u8, to: u16): int => {
    let total = 0;
    for (let i = from; i < to; i++) total += load32(w, COUNTS + kind + 4 * i);
    return total;
  };
  const horizon = Math.min(r.maxDistance, 1 << 19);
  const seen = Math.min(at + (r.attached !== null ? 0 : older.length), horizon),
    count = ladder.sequences + 1;
  const shortest = Math.trunc((100 * ladder.shortest) / count),
    missed = Math.trunc((100 * ((ladder.misses + ladder.literals) | 0)) / ((rung.len - 1) * count + ladder.literals));
  // Less is going to be new once more has been seen.
  const score = missed + (shortest >> 1) - 9 * Math.min(log2(Math.trunc(horizon / (seen + 1)) + 1), 3);
  const isWorthIt = count >= 64 && (seen * 5 < r.maxDistance || seen === horizon || score < 25);
  const wanted = rung.len + bitOf(isWorthIt && score < 38) + bitOf(isWorthIt && score < 18) - bitOf(score > 85 && shortest > 12),
    literals = sum(LITERALS, 0, 256);
  const isBinary = 16 * (sum(LITERALS, 1, 9) + sum(LITERALS, 14, 32)) > literals,
    isWide = 8 * sum(LITERALS, 0, 1) > literals;
  const len = Math.max(count === 1 ? 0 : Math.min(wanted, isBinary ? 5 : isWide ? 8 : 6), ladder.lenMin);
  // The table takes all its room only for short matches from afar.
  const isHalf = rung.log + 1 === rung.roomLog && isLarge(rung);
  if (isHalf && (len > ladder.lenMin || 4 * sum(OFFSETS, rung.log - 1, 32) < sum(OFFSETS, 0, 32))) rung.used = 0;
  ladder.term = Math.max(1024, seen >> 2);
  ladder.sequences = ladder.literals = ladder.shortest = 0;
  if (len === rung.len) return;
  rung.len = len;
  const again = Math.min(seen, 1 << 18);
  ladder.term = Math.max(ladder.term, again);
  if (again > at) refill(d, ladder, older, ladder.index - older.length, older.length - (again - at), older.length - 8);
  refill(d, ladder, r.prefix, ladder.index, at - Math.min(again, at), Math.min(at, r.end - 8));
}

/** Likewise, the first rung may be too long. */
function probe(d: D, r: Job, at: Position): void {
  const { w, ladder, prefix } = r;
  if (ladder.first.len <= ladder.lenMin || r.literal < 80) return;
  const unused = u64((64 - 8 * ladder.lenMin) & 63);
  let hits = 0;
  w.fill(0, SLOTS, SLOTS + 4096);
  for (let i = Math.max(at - 512, 0); i + 8 <= at; i++) {
    const hash = int(wrapU64((load64(prefix, i) << unused) * GOLDEN) >> 32n);
    const slot = SLOTS + 4 * (hash >>> 22);
    hits += bitOf(load32(w, slot) === hash);
    store32(w, slot, hash);
  }
  if (hits < 8) return;
  ladder.term = 0xffffffff;
  ladder.sequences = 0;
}

function indexFirst(d: D, r: Job, ladder: Rungs, stores: boolean, start: Position, to: Position, found: List, valid: List): Place {
  return indexAll(
    d,
    r,
    ladder,
    ladder.first,
    stores,
    Math.min(reachOf(r, ladder, ladder.first), to + r.older.length),
    start,
    to,
    found,
    valid,
  );
}

function lookIntoAttached(d: D, r: Job, attached: Rungs, start: Position, to: Position, found: List, valid: List): void {
  const w = r.w,
    bits = join(d, u32x4(1, 2, 4, 8), u32x4(16, 32, 64, 128));
  indexFirst(d, r, attached, false, start, to, ATTACHED, ATTACHED_VALID);
  for (let i = 0; start + i < to; i += 8) {
    const isMissing = eq(and(bits, all(d, w[valid + (i >> 3)])), all(d, 0));
    store(w, found + 4 * i, choose(isMissing, words(d, w, ATTACHED + 4 * i), words(d, w, found + 4 * i)));
    w[valid + (i >> 3)] |= w[ATTACHED_VALID + (i >> 3)];
  }
  indexAbove(d, r, attached, false, false, start, to, false);
}

/** What has made a long match may do so again. */
function tryFavorite(d: D, r: Job, favorite: u32, from: Position, to: Position): void {
  const { w, prefix } = r;
  for (let i = from; favorite <= i && i + 64 <= to; i += 32) {
    if (differences(d, prefix, i, prefix, i - favorite) !== 0 || differences(d, prefix, i + 32, prefix, i + 32 - favorite) !== 0) continue;
    if (differences(d, prefix, i, prefix, i + 1) === 0) continue;
    for (let at = 0; at < 56; at += 8) store(w, FIRST + 4 * (i - r.origin + at), all(d, favorite));
  }
}

function searchLinked<O extends Exact<boolean>>(d: D, r: Job, hasOlder: O): void {
  const KEPT = 128,
    CAUGHT_UP = 64,
    { w, ladder, attached, end } = r;
  check(w.length >= WORK);
  r.maxDistance = Math.min(r.maxDistance, FAR);
  let at: Position = Math.max(r.start, 1),
    known: Position = 0,
    len = 256,
    priced: Position = 0,
    parser = Parser.Brief,
    idle: Position = 0,
    favorite: u32 = 0,
    hasTime = false;
  // The tables lack most of what long matches cover.
  if (r.recent !== 0 && r.recent <= Math.min(at + r.older.length, r.maxDistance)) {
    const more = matchLen(d, r, r.start + 1, r.recent, end);
    if (more >= Math.min(32, end - r.start - 1)) {
      writeOne(d, r, r.start + 1, more, r.recent);
      cover(d, r, r.start, (at = r.anchor));
      ladder.saved = (ladder.saved + more) >>> 0;
    }
  }
  while (at < end) {
    const from = Math.max(known, at);
    if (at > known + 256) len = 256;
    const to = Math.min(from + len + (len >> 1) >= end ? end : from + len, from + CHUNK);
    len = Math.min(2 * len, CHUNK);
    w.fill(0, VALID, VALID + (BEHIND >> 3));
    if (at <= known) {
      const old = (known - KEPT - r.origin) & PLACE;
      w.copyWithin(FIRST + 4 * (BEHIND - KEPT), FIRST + 4 * old, FIRST + 4 * (old + KEPT));
      w.copyWithin(VALID + ((BEHIND - KEPT) >> 3), VALID + (old >> 3), VALID + (old >> 3) + (KEPT >> 3));
    }
    r.origin = from - BEHIND;
    r.floor = at;
    const caughtUp = Math.min(((ladder.index + from - ladder.next) >>> 0) + 7, from, CAUGHT_UP) & ~7;
    const start = from - caughtUp,
      found = FIRST + 4 * (BEHIND - caughtUp),
      valid = VALID + ((BEHIND - caughtUp) >> 3),
      last = (to - r.origin) & PLACE;
    if ((ladder.term | 0) < 0 && ladder.lenMin > 3) {
      review(d, r, start);
      ladder.misses = (at - r.anchor) >>> 0;
    }
    const hits = indexFirst(d, r, ladder, true, start, to, found, valid);
    ladder.term = (ladder.term - (to - from)) >>> 0;
    ladder.misses = (ladder.misses + ((to - start) & ~63) - hits) >>> 0;
    if ((ladder.count > 1 && ladder.all[1].spacing < RARE) || attached !== null) mark(d, r, start, to);
    if (hasOlder && attached !== null) lookIntoAttached(d, r, attached, start, to, found, valid);
    w.fill(255, valid, valid + (caughtUp >> 3));
    const longest = indexAbove(d, r, ladder, true, hits * 2 >= to - start, start, to, hasTime);
    if (ladder.saved !== 0 && favorite !== 0) tryFavorite(d, r, favorite, from, to);
    if (at > known) w.fill(0, VALID, VALID + (BEHIND >> 3));
    ladder.next = (ladder.index + (to < end ? to : Math.max(end + 1 - longest, 0))) >>> 0;
    known = to;
    if (at >= priced) {
      deriveRoughly(d, r, at);
      // Unless they are rare.
      const areRare = r.parser === Parser.LinkedWithRepeats && w[ROUGH_OFFSET] > 24 && !r.mostlyRepeats;
      parser = r.isExact ? Parser.LinkedExactly : areRare ? Parser.Linked : r.parser;
      priced = at + Math.min(Math.trunc(at / 4), r.parser === Parser.LinkedExactly ? 2048 : 16384);
    }
    const floor = (Math.max(r.anchor, from - (BEHIND - 64), 1) - r.origin) & PLACE,
      firm = last - (to === end ? 0 : 16);
    for (let i = BEHIND - KEPT; i < floor; i += 8) w[VALID + (i >> 3)] &= 0xff << Math.min(floor - i, 8);
    const links = link(d, r, floor, (at - r.origin) & PLACE, last, hasOlder),
      isPlain = parser === Parser.Linked;
    const cheapest = isPlain
      ? chooseWay(d, r, links, floor, last, false, false)
      : chooseWay(d, r, links, floor, last, parser === Parser.LinkedExactly, true);
    at = isPlain ? follow(d, r, cheapest & NONE, firm, false) : follow(d, r, cheapest & NONE, firm, true);
    if (at >= known + COVERED_MIN) cover(d, r, known, at);
    hasTime = links * (ladder.saved !== 0 && ladder.count > 2 ? 4 : 20) < hits && !r.mostlyRepeats;
    if (links * (ladder.saved !== 0 ? 4 : 12) < to - from + 256) {
      recall(d, r);
      at = Math.max(at, r.anchor);
    }
    // The time that long matches save is for what is between them.
    ladder.saved = Math.min(Math.max(ladder.saved + Math.max(at - known, 0) - (to - from), 0), 1 << 20);
    if (at >= known + 100 && r.recent > 32) favorite = r.recent;
    const isPoor = -(cheapest >> LINK_BITS) * 2 <= to - from;
    idle = isPoor ? idle + (to - from) : at - r.anchor;
    if (isPoor && at <= known) {
      forget(d, r, (priced = at), 1);
      probe(d, r, at);
    }
    if (idle >= r.patience && attached === null) {
      at = skip(d, r, Math.max(at, known + 1), idle);
      ladder.misses = (ladder.misses + at - known) >>> 0;
      idle += at - known;
    }
  }
}

/** For so little that getting ready would take most of the time */
function searchBriefly(d: D, r: Job): void {
  const { ladder, attached, start } = r;
  const from = start - Math.min((ladder.index + start - ladder.next) >>> 0, start, 64),
    end = r.end + 1 - Math.max(ladder.first.len, attached?.first.len ?? 0, 4);
  for (let at = from; at < end; at++) {
    const [slot, entry] = firstSlot(r, ladder, at);
    const own = (entry - load32(ladder.entries, slot)) >>> 0;
    store32(ladder.entries, slot, entry);
    if (at < r.anchor) continue;
    // The first one has to pay for the headers.
    let bestLen = r.anchor === start && r.end - at < 16 ? 7 : 3,
      bestDistance: u32 = 0;
    const consider = (distance: u32, reach: u32): void => {
      if ((distance - 1) >>> 0 >= Math.min(reach, at + r.older.length)) return;
      const len = matchLen(d, r, at, distance, r.end);
      if (len <= bestLen) return;
      bestLen = len;
      bestDistance = distance;
    };
    consider(own, reachOf(r, ladder, ladder.first));
    if (attached !== null) {
      const [other, wanted] = firstSlot(r, attached, at);
      consider((wanted - load32(attached.entries, other)) >>> 0, reachOf(r, attached, attached.first));
    }
    if (at - r.anchor < 2) consider(r.recent, r.maxDistance);
    if (bestDistance === 0) continue;
    const back = matchLenBefore(d, r, at, bestDistance, at - r.anchor);
    writeOne(d, r, at - back, bestLen + back, bestDistance);
  }
  grow(d, ladder, ladder.first, (end - from) >> 1);
  ladder.next = (ladder.index + end) >>> 0;
}

function searchWith<O extends Exact<boolean>>(d: D, r: Job, hasOlder: O): void {
  if (r.parser < Parser.OptimalOfOne) searchLinked(d, r, hasOlder);
  else if (r.parser === Parser.OptimalOfOne) searchOptimal(d, r, 1, hasOlder);
  else if (r.parser === Parser.OptimalOfTwo) searchOptimal(d, r, 2, hasOlder);
  else searchOptimal(d, r, 3, hasOlder);
}

/** For less, there is nothing to do. */
const LEN_MIN = 9;
const OLDER_LEN_MAX = 1 << 30;
const kept = soft<Job>(1);
/** Until the search is over */
let current: Job | null = null;
const PARSERS = [
  Parser.Brief,
  Parser.Linked,
  Parser.LinkedWithRepeats,
  Parser.LinkedExactly,
  Parser.OptimalOfOne,
  Parser.OptimalOfTwo,
  Parser.OptimalOfThree,
];

function job(): Job {
  return (current ??= kept[0] ??= new Job());
}

function letGo(r: Job): void {
  r.prefix = r.older = r.borrowed.entries = NOTHING;
  r.found = r.hints = [];
  r.ladder = r.borrowed;
  r.attached = null;
}

/** Notes the positions in a part of `bytes`, whose first one has that `index`. */
export function fillRungs(d: D, ladder: Rungs, bytes: Bytes, first: usize, to: usize, index: u32): void {
  if (ladder.size === 0 || first + LEN_MIN > bytes.length) return;
  const r = job();
  ladder.index = index;
  r.ladder = ladder;
  r.lookAt(bytes);
  r.maxDistance = 0x7fffffff;
  for (let from = first; from < to; from += CHUNK) {
    const end = Math.min(from + CHUNK, to);
    r.origin = from - BEHIND;
    for (let k = 0; k < ladder.count; k++) {
      const rung = ladder.all[k];
      if (k === 0 || rung.len === 3) indexAll(d, r, ladder, rung, true, reachOf(r, ladder, rung), from, end, FIRST, VALID);
    }
    mark(d, r, from, end);
    indexAbove(d, r, ladder, true, true, from, end, false);
  }
  letGo(r);
  current = null;
}

/** What is attached is the same if nothing is. */
export function aimRungs(
  ladder: Rungs,
  index: u32,
  attached: Rungs,
  attachedIndex: u32,
  hints: Lasting<u32[]>,
  repeats: [u32, u32, u32],
  limits: [u32, u32, u32, u32, u32],
): void {
  const r = job();
  ladder.index = index;
  r.ladder = ladder;
  if (attached !== ladder && attached.size !== 0) {
    r.attached = r.borrowed;
    r.borrowed.takeLayout(attached);
    r.borrowed.entries = attached.entries;
    r.borrowed.index = attachedIndex;
  }
  r.hints = hints;
  [r.recent, r.second, r.third] = repeats;
  r.maxDistance = Math.min(Math.max(limits[0], 8), 0x7fffffff);
  r.niceLen = Math.min(Math.max(limits[1], 19), 247);
  r.caution = Math.min(Math.max(limits[2], 3), 128);
  r.patience = limits[3];
  r.parser = PARSERS[limits[4]];
}

export function takeCounts(
  literals: Lasting<u32[]>,
  literalLens: Lasting<u32[]>,
  matchLens: Lasting<u32[]>,
  offsets: Lasting<u32[]>,
): void {
  const w = job().w;
  const take = (from: Lasting<u32[]>, kind: int): void => from.forEach((count, i) => store32(w, COUNTS + kind + 4 * i, count));
  take(literals, LITERALS);
  take(literalLens, LITERAL_LENS);
  take(matchLens, MATCH_LENS);
  take(offsets, OFFSETS);
}

export function giveCounts(
  literals: Lasting<u32[]>,
  literalLens: Lasting<u32[]>,
  matchLens: Lasting<u32[]>,
  offsets: Lasting<u32[]>,
): void {
  const w = job().w;
  const give = (to: Lasting<u32[]>, kind: int): void => {
    for (let i = 0; i < to.length; i++) to[i] = load32(w, COUNTS + kind + 4 * i);
  };
  give(literals, LITERALS);
  give(literalLens, LITERAL_LENS);
  give(matchLens, MATCH_LENS);
  give(offsets, OFFSETS);
}

/** The third is the last that is asked for. */
export function repeatAfterRungs(i: usize): u32 {
  const r = job();
  if (i === 2) current = null;
  return i === 0 ? r.recent : i === 1 ? r.second : r.third;
}

/** Adds sequences while there is room: number of literals, length of the match less 3, value of the offset. Where the last one ends */
export function searchRungs(d: D, prefix: Bytes, start: usize, older: Bytes, found: Pinned<Vec<u32>>): usize {
  const r = job();
  if (r.ladder.size === 0 || start + LEN_MIN > prefix.length || prefix.length - start > 1 << 17) return (letGo(r), start);
  r.lookAt(prefix);
  r.start = r.anchor = start;
  // 4 bytes are read at once.
  r.older = older.length < 8 ? NOTHING : older.subarray(Math.max(older.length - OLDER_LEN_MAX, 0));
  if (r.older.length === 0) r.attached = null;
  r.found = found.realized(() => 0);
  r.firstFound = r.foundEnd = found.length;
  r.origin = 0;
  if (r.parser === Parser.Brief) searchBriefly(d, r);
  else if (r.older.length !== 0) searchWith(d, r, true);
  else searchWith(d, r, false);
  found.length = r.foundEnd;
  letGo(r);
  return r.anchor;
}
