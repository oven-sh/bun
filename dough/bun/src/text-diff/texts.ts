// What `tokens.rs`, `lines.rs` and `patch::hunks` do, for the texts of a script. These lend their units, so places are kept and no slices.
import * as V from "dough";
import { copyOver, ctz64, hasRoomFor, int, latin1, popcount64, staleU32, subarray, u64, wrapU64 } from "dough";
import type { Cpu } from "dough";
import { pushLowerLatin1 } from "../../rust/alike.ts";
import { Buf } from "../../rust/buf.ts";
import { USIZE_MAX } from "../../rust/core.ts";
import * as L from "../../rust/lent.ts";
import type { Units } from "../../rust/lent.ts";
import { textOfUnits, wideUnits } from "../../rust/units.ts";
import { pinned, roomy, Vec } from "../../rust/vec.ts";
import { isJsWhitespace } from "../bun-core/string/immutable/whitespace.ts";
import { Hunk } from "./index.ts";
import { backtrack } from "./lines.ts";
import { classAndNext, diffIds, Edit, Ignore, ROW_WORK, Split, u16PushLowercase } from "./tokens.ts";

const UNKNOWN = 0xffffffff, NEWLINE = 10, ALL = 0xffffffffffffffffn;

function expectRoom(numbers: usize): u32 {
  "use inline";
  if (numbers > 65536 && (numbers > 0x7fffffff || !hasRoomFor(4 * numbers))) throw new RangeError("Out of memory");
  return numbers;
}

class Numbers {
  all: Lasting<u32[]>;
  length: usize = 0;

  constructor(room: usize) {
    this.all = staleU32(expectRoom(room));
  }

  makeRoom(more: usize): void {
    "use inline";
    if (this.length + more > this.all.length) this.grow(more);
  }

  private grow(more: usize): void {
    "use noinline";
    const larger = staleU32(expectRoom(Math.max(this.length + more, 2 * this.length)));
    copyOver(larger, 0, this.used());
    this.all = larger;
  }

  push(number: u32): void {
    "use inline";
    this.makeRoom(1);
    this.all[this.length++] = number;
  }

  /** What is added is `value`. */
  extend(length: usize, value: u32): void {
    this.makeRoom(length - this.length);
    this.all.fill(value, this.length, length);
    this.length = length;
  }

  used(): Lasting<u32[]> {
    return subarray(this.all, 0, this.length);
  }
}

// ── tokens ──

const CLASSES: Inline<Uint8Array, 256> = new Uint8Array(256);

function learnClasses(): void {
  for (let unit = 255; unit >= 0 && CLASSES[0] === 0; unit--) CLASSES[unit] = classAndNext(unit);
}

/** And above four bits for it, that of the unit with which a word goes on */
function classOf(unit: u16): u8 {
  "use inline";
  return unit < 256 ? CLASSES[unit] : classAndNext(unit);
}

/** A bit for each of up to 64 units with which a word starts. They are not the first. */
function wordStarts<W extends Width, T extends Units>(d: Cpu<W>, text: T, at: usize, to: usize): u64 {
  "use inline";
  const wide = V.withAvx512(d) === null ? null : V.simd512();
  if (wide !== null && at + 64 <= text.length && L.areBytes(wide, text, at - 1) && text[at + 63] < 256) {
    const classes = (from: usize): U8<512> => {
      "use inline";
      const units = L.asBytes(wide, text, from);
      const half = (i: u8): U8<512> => V.permute8x2(wide, V.load(wide, CLASSES, i), V.load(wide, CLASSES, i + 64), units);
      return V.chooseBits(wide, V.topBits(units), half(128), half(0));
    };
    const four = V.splat8(wide, 15), expected = V.and(V.as8(V.shr(V.as16(classes(at - 1)), 4)), four);
    return (V.equalBits(V.and(classes(at), four), expected) ^ ALL) & (ALL >> u64(Math.max(at + 64 - to, 0) & 63));
  }
  let bits = 0n, expected = classOf(text[at - 1]) >> 4;
  for (let i = 0; i < 64 && at + i < to; i++) {
    const it = classOf(text[at + i]);
    bits |= wrapU64(u64((it & 15) !== expected ? 1 : 0) << u64(i));
    expected = it >> 4;
  }
  return bits;
}

/** A word starts at `from`. */
function eachWordBlock<T extends Units>(text: T, from: usize, to: usize, found: (at: usize, starts: u64) => void): void {
  "use inline";
  if (from === 0 && to > 0) found(0, 1n);
  V.widest<void>(d => {
    for (let at = Math.max(from, 1); at < to; at += 64) found(at, wordStarts(d, text, at, to) | (at === from ? 1n : 0n));
  });
}

/** Of the token that `text[at]` is in */
function endOf<T extends Units>(split: Split, text: T, at: usize): usize {
  if (split === Split.Lines) return L.lineEnd(text, at);
  if (split === Split.Chars) return at + (L.isHigh(text[at]) && at + 1 < text.length && L.isLow(text[at + 1]) ? 2 : 1);
  let end = at + 1;
  for (let it = classOf(text[at]); end < text.length; end++) {
    const expected = it >> 4;
    it = classOf(text[end]);
    if ((it & 15) !== expected) break;
  }
  return end;
}

function count<T extends Units>(split: Split, text: T, from: usize, to: usize): usize {
  if (split === Split.Lines) return L.countNewlines(text, from, to) + (from < to && text[to - 1] !== NEWLINE ? 1 : 0);
  if (split === Split.Chars) return to - from - L.countPairs(text, from, to);
  let words: usize = 0;
  eachWordBlock(text, from, to, (at, starts) => {
    "use inline";
    words += popcount64(starts);
  });
  return words;
}

/** After `diffTexts` */
export function countFrom(split: Split, text: string, from: usize): usize {
  return L.withEither<usize>(text, it => count(split, it, from, it.length));
}

/** In a text that starts at `start` */
function isBoundary<T extends Units>(split: Split, text: T, start: usize, at: usize): boolean {
  if (at === start || at === text.length) return true;
  if (split === Split.Lines) return text[at - 1] === NEWLINE;
  return split === Split.Chars ? !(L.isHigh(text[at - 1]) && L.isLow(text[at])) : classOf(text[at - 1]) >> 4 !== (classOf(text[at]) & 15);
}

/** The length of the lines that both have from `i` and `j` on, where lines start */
function sameLines<A extends Units, B extends Units>(a: A, i: usize, b: B, j: usize): usize {
  const head = L.alike(a, i, b, j, Math.min(a.length - i, b.length - j));
  return i + head === a.length && j + head === b.length ? head : Math.max(L.lineStart(a, i + head), i) - i;
}

/** What is between the common head and the common tail */
function changedIn<A extends Units, B extends Units>(split: Split, a: A, b: B): Hunk {
  let head = split === Split.Lines ? sameLines(a, 0, b, 0) : L.alike(a, 0, b, 0, Math.min(a.length, b.length));
  while (!(isBoundary(split, a, 0, head) && isBoundary(split, b, 0, head))) head--;
  let tail = L.alikeAtEnd(a, b, Math.min(a.length, b.length) - head);
  if (!(isBoundary(split, a, head, a.length - tail) && isBoundary(split, b, head, b.length - tail)))
    tail = a.length - endOf(split, a, a.length - tail);
  return new Hunk(head, a.length - tail, head, b.length - tail);
}

/** `from`, and where each token up to `to` ends */
function offsetsIn<T extends Units>(split: Split, text: T, from: usize, to: usize): Numbers {
  if (split === Split.Lines) return new Lines(text.length, from, to).measured(text).offsets(text);
  const offsets = new Numbers(Math.min(to - from, 256) + 80);
  if (split === Split.Chars) for (let at = from; at < to; at = endOf(split, text, at)) offsets.push(at);
  else {
    eachWordBlock(text, from, to, (at, starts) => {
      "use inline";
      offsets.makeRoom(64);
      const all = offsets.all;
      let length = offsets.length;
      for (let left = starts; left !== 0n; left &= wrapU64(left - 1n)) all[length++] = at + ctz64(left);
      offsets.length = length;
    });
  }
  offsets.push(to);
  return offsets;
}

// ── numbers for tokens ──

const OF_B = 0x80000000;

/** Numbers tokens in the order in which they first come. They are in `a` or in `b`, which are the same for all calls. */
class Ids {
  /** By the low bits of a token that is one code point: the first such point, and one more than its number. None for lines */
  private readonly points: Lasting<Uint32Array>;
  /** The upper half of a hash, and one more than a number */
  private slots: Lasting<Uint32Array>;
  /** By number: where it starts, where it ends, and the lower half of its hash */
  private readonly places: Numbers;
  distinct: u32 = 0;

  constructor(split: Split, tokens: usize, units: usize) {
    const hashed = Math.min(tokens, split === Split.Lines ? units >>> 2 : 256), above = (x: usize): usize => 2 << (31 - Math.clz32(x | 1));
    this.points = new Uint32Array(split === Split.Lines ? 0 : 2 * Math.min(Math.max(above(tokens >>> 2), 128), 65536));
    this.slots = new Uint32Array(expectRoom(2 * above(hashed)));
    this.places = new Numbers(3 * hashed + 3);
    L.drawKeys();
  }

  private grow(): void {
    "use noinline";
    const old = this.slots, slots: Lasting<Uint32Array> = new Uint32Array(expectRoom(2 * old.length));
    for (let i = 0; i < old.length; i += 2) {
      if (old[i + 1] === 0) continue;
      let at = (2 * this.places.all[3 * old[i + 1] - 1]) & (slots.length - 2);
      while (slots[at + 1] !== 0) at = (at + 2) & (slots.length - 2);
      [slots[at], slots[at + 1]] = [old[i], old[i + 1]];
    }
    this.slots = slots;
  }

  private add(side: u32, from: usize, to: usize, hash: u32): u32 {
    "use inline";
    const places = this.places;
    places.makeRoom(3);
    places.all[places.length] = (from | side) >>> 0;
    places.all[places.length + 1] = to;
    places.all[places.length + 2] = hash;
    places.length += 3;
    return this.distinct++;
  }

  /** `side` tells which of the two `text` is, if what is new is to get a number, and not `UNKNOWN`. */
  of<A extends Units, B extends Units, T extends Units, K extends Exact<boolean>>(
    a: A, b: B, text: T, from: usize, to: usize, side: u32, adds: K,
  ): u32 {
    "use inline";
    const { points } = this, length = to - from;
    if (length < 3 && length > 0 && points.length > 0 && (length === 1 || L.isHigh(text[from]))) {
      const point = length === 1 ? text[from] : (text[from] << 10) + text[from + 1], at = (2 * point) & (points.length - 2);
      if (points[at] === point && points[at + 1] !== 0) return points[at + 1] - 1;
      if (points[at + 1] === 0) {
        if (!adds) return UNKNOWN;
        [points[at], points[at + 1]] = [point, this.distinct + 1];
        return this.add(side, from, to, 0);
      }
    }
    const hash =
      a instanceof Uint8Array && b instanceof Uint8Array ? L.hashOf(text, from, to, false) : L.hashOf(text, from, to, true);
    const tag = int(hash >> 32n), low = int(hash & 0x3fffffffn), { slots } = this, places = this.places.all;
    let at = (2 * low) & (slots.length - 2);
    for (; slots[at + 1] !== 0; at = (at + 2) & (slots.length - 2)) {
      if (slots[at] !== tag) continue;
      const id = slots[at + 1] - 1, start = places[3 * id] & 0x7fffffff;
      if (places[3 * id + 1] - start !== length) continue;
      if ((places[3 * id] < OF_B ? L.alike(a, start, text, from, length) : L.alike(b, start, text, from, length)) === length) return id;
    }
    if (!adds) return UNKNOWN;
    [slots[at], slots[at + 1]] = [tag, this.distinct + 1];
    const id = this.add(side, from, to, low);
    if (4 * this.distinct > slots.length) this.grow();
    return id;
  }

  find<A extends Units, B extends Units, T extends Units>(a: A, b: B, text: T, from: usize, to: usize): u32 {
    return this.of(a, b, text, from, to, 0, false);
  }

  /** Of the tokens between `offsets`, or of each unit from `from` to `to`, with room for the few of the tail that most diffs add */
  ofAll<A extends Units, B extends Units, T extends Units>(
    a: A, b: B, text: T, side: u32, from: usize, to: usize, offsets: Numbers | null,
  ): Numbers {
    const many = offsets === null ? to - from : offsets.length - 1, ids = new Numbers(many + 8), all = ids.all;
    if (offsets === null) for (let i = 0; i < many; i++) all[i] = this.of(a, b, text, from + i, from + i + 1, side, true);
    else for (let i = 0, ends = offsets.all; i < many; i++) all[i] = this.of(a, b, text, ends[i], ends[i + 1], side, true);
    ids.length = many;
    return ids;
  }
}

/**
 * An edit can move into the tail (`x a` to `a a` is `-x a +a`), but not past a token that nothing before it equals, and not past one that
 * the shortest script keeps when the texts are cut off after it. So this many tokens of the tail are tried first, if that is within
 * `ROW_WORK` and so is sure to give the shortest.
 */
function partOfTail(a: Numbers, b: Numbers, tokens: usize): usize {
  const part = tokens + 1024;
  return (a.length + part) * Math.trunc((b.length + part + 63) / 64) > ROW_WORK ? USIZE_MAX : part;
}

/** Adds the tokens of the common tail that it reads to the offsets. */
function diffTokens<A extends Units, B extends Units>(
  split: Split, a: A, b: B, changed: Hunk, ofA: Numbers | null, ofB: Numbers | null, maxEdits: usize,
): Pinned<Vec<Hunk>> | null {
  const { aLo: head, aHi: endA, bHi: endB } = changed, units = changed.deleted() + changed.inserted();
  const tokens = ofA !== null && ofB !== null ? ofA.length + ofB.length : units, ids = new Ids(split, tokens, units);
  const idsA = ids.ofAll(a, b, a, 0, head, endA, ofA), idsB = ids.ofAll(a, b, b, OF_B, head, endB, ofB);
  for (let at = endA, part = partOfTail(idsA, idsB, tokens); ; part = USIZE_MAX) {
    for (; at < a.length && part > 0; part--) {
      const end = endOf(split, a, at), id = ids.find(a, b, a, at, end);
      if (id === UNKNOWN) break;
      idsA.push(id);
      idsB.push(id);
      ofA?.push(end);
      ofB?.push(end - endA + endB);
      at = end;
    }
    const hunks = diffIds(idsA.used(), idsB.used(), ids.distinct, maxEdits);
    if (hunks === null || part > 0 || at === a.length || hunks.length === 0 || hunks.room[hunks.length - 1].aHi < idsA.length) return hunks;
  }
}

/** The hunks and the offsets count from the token at the unit `head`, which has `before` tokens before it. */
function editsOf(hunks: Pinned<Vec<Hunk>>, head: usize, before: usize, ofA: Numbers | null, ofB: Numbers | null): Pinned<Vec<Edit>> {
  const edits = pinned(roomy<Edit>(hunks.length));
  const unit = (of: Numbers | null, token: usize): usize => (of !== null ? of.all[token] : head + token);
  for (const { aLo, aHi, bLo, bHi } of hunks.all()) {
    const units = new Hunk(unit(ofA, aLo), unit(ofA, aHi), unit(ofB, bLo), unit(ofB, bHi));
    edits.push(new Edit(units, new Hunk(before + aLo, before + aHi, before + bLo, before + bHi)));
  }
  return edits;
}

// ── texts with few changed lines, without a number for each line ──

const LONG_LINE = 256;
// In steps of the search
const ROUND_COST = 20, COMPARE_COST = 4, RUN_COST = 16, ID_COST = 8, TABLE_COST = 64, UNITS_PER_STEP = 64;

/** Those between the common head and the common tail. The text is the same for all calls. */
class Lines {
  count: usize = 0;
  /** By line after the common head. The last is `UNKNOWN`. Lines past the end of the text are empty. */
  readonly starts: Numbers;

  constructor(
    length: usize,
    private readonly from: usize,
    private readonly to: usize,
  ) {
    this.starts = new Numbers(Math.min(length, 12) + 4);
  }

  get units(): usize {
    return this.to - this.from;
  }

  measured<T extends Units>(text: T): Lines {
    const { starts, from, to } = this;
    let at = from;
    starts.push(at);
    // Finding long lines is as fast as counting them.
    while (at < to && at - from >= LONG_LINE * (starts.length - 1)) starts.push((at = L.lineEnd(text, at)));
    this.count = starts.length - 1 + count(Split.Lines, text, at, to);
    starts.extend(this.count + 4, UNKNOWN);
    return this;
  }

  setStart(line: usize, start: usize): void {
    "use inline";
    if (this.starts.length < line + 2) this.starts.extend(2 * line + 2, UNKNOWN);
    this.starts.all[line] = start;
  }

  /** The start of `line` is known. After this, so is its end. */
  lengthOf<T extends Units>(text: T, line: usize): usize {
    "use inline";
    const start = this.starts.all[line];
    if (this.starts.all[line + 1] === UNKNOWN) this.setStart(line + 1, L.lineEnd(text, start));
    return this.starts.all[line + 1] - start;
  }

  findAll<T extends Units>(text: T): void {
    const all = this.starts.all;
    let known = 1;
    while (known <= this.count && all[known] !== UNKNOWN) known++;
    L.eachLineEnd(text, all[known - 1], this.to, end => {
      "use inline";
      all[known++] = end;
    });
    all[this.count] = this.to;
  }

  /** The start of the first line, and the end of each */
  offsets<T extends Units>(text: T): Numbers {
    this.findAll(text);
    this.starts.length = this.count + 1;
    return this.starts;
  }
}

class Following {
  private work: usize = 0;
  gaveUp = false;

  /** How many lines are equal from `x` and `y` on. After this, the ends of the first lines that differ are known. */
  private equalLines<A extends Units, B extends Units>(a: A, ofA: Lines, x: usize, b: B, ofB: Lines, y: usize): usize {
    "use noinline";
    const length = ofA.lengthOf(a, x);
    if (length !== ofB.lengthOf(b, y)) return 0;
    this.work += COMPARE_COST + Math.trunc(length / UNITS_PER_STEP);
    const startA = ofA.starts.all[x], startB = ofB.starts.all[y], fromA = startA + length, fromB = startB + length;
    if (L.alike(a, startA, b, startB, length) !== length) return 0;
    const same = sameLines(a, fromA, b, fromB), run = 1 + count(Split.Lines, a, fromA, fromA + same);
    ofA.setStart(x + run, fromA + same);
    ofB.setStart(y + run, fromB + same);
    this.work += RUN_COST + Math.trunc((same + Math.min(ofA.lengthOf(a, x + run), ofB.lengthOf(b, y + run))) / UNITS_PER_STEP);
    return run;
  }

  /**
   * One round on one side of the goal, from the outside in. A point is a line of `a`, and adding `shift` gives that of `b`. How far one
   * more edit gets on the goal, or 0 if this side has no diagonal yet
   */
  private side<A extends Units, B extends Units>(
    a: A, ofA: Lines, b: B, ofB: Lines, points: Lasting<u32[]>, before: usize, width: usize, now: usize, shift: int,
  ): usize {
    let towards: usize = 0;
    for (let i = 0; i < width; i++) {
      let at = Math.max(towards, points[before + i]);
      const y = at + shift - i, endA = ofA.starts.all[at + 1], endB = ofB.starts.all[y + 1];
      // Lines of different lengths differ.
      if (endA === UNKNOWN || endB === UNKNOWN || endA - ofA.starts.all[at] === endB - ofB.starts.all[y])
        at += this.equalLines(a, ofA, at, b, ofB, y);
      points[now + i] = at;
      towards = at + 1;
    }
    return towards;
  }

  /** The hunks count lines from the end of the common head. Null if it is too far, or numbering the lines looks faster */
  run<A extends Units, B extends Units>(a: A, ofA: Lines, b: B, ofB: Lines, maxEdits: usize): Pinned<Vec<Hunk>> | null {
    const n = ofA.count, m = ofB.count;
    // If most of these differ, finding that out takes longer than numbering them.
    if ((this.gaveUp = n + m >= 9 && n + m <= 32)) return null;
    const up = Math.max(n - m, 0), down = Math.max(m - n, 0), surplus = up + down;
    const byIds = ID_COST * (n + m) + Math.trunc((ofA.units + ofB.units) / UNITS_PER_STEP) + TABLE_COST, trial = Math.trunc(byIds / 32);
    // A point is kept for each step, so this also bounds the memory.
    const budget = Math.min(byIds, 2 * (n + m) + (1 << 21));
    // The first round reads `surplus` lines. If that is many, one pass finds them faster.
    if (surplus > trial && surplus <= maxEdits) ofA.findAll(a), ofB.findAll(b);
    const steps = (rounds: usize): number => rounds * (rounds + surplus + ROUND_COST + 0.0);
    // `surplus` zeros, then two lists for each round: x on one side of the goal, y on the other. Both end with the goal.
    const points = new Numbers(Math.min(surplus, maxEdits) * 2 + 64);
    for (let round: usize = 0; ; ) {
      const width = surplus + 2 * round;
      if (width > maxEdits) return null;
      const start = Math.max(points.length, surplus), left = start - width, above = start + up + round + 1;
      points.extend(start + width + 2, 0);
      const deleted = this.side(a, ofA, b, ofB, points.all, left, up + round, start, round + down);
      const inserted = this.side(b, ofB, a, ofA, points.all, left + up + round, down + round, above, round + up);
      let x = Math.max(deleted, Math.max(inserted + up - down, 0));
      if (x < n) x += this.equalLines(a, ofA, x, b, ofB, x + down - up);
      if (x >= n) return pinned(backtrack(points.used(), up, down, round));
      points.all[start + up + round] = x;
      points.all[above + down + round] = x + down - up;
      round++;
      this.work += width + ROUND_COST;
      // After `trial` steps, the progress tells how many rounds to expect. Later only the last half of the rounds counts.
      if (this.work <= trial) continue;
      const half = round >>> 1, since = half > 0 && this.work > Math.trunc(budget / 8) ? half : 0;
      const from = since > 0 ? points.all[(half + 1) * (surplus + half) + up + half] : up;
      const rounds = Math.min(since + Math.trunc(((round - since) * (n - from)) / (x - from + 1)), Math.trunc((maxEdits - surplus) / 2));
      if ((this.gaveUp = this.work > budget || steps(rounds) * this.work >= (budget + 1) * steps(round))) return null;
    }
  }
}

function diffUnits<A extends Units, B extends Units>(split: Split, a: A, b: B, maxEdits: usize): Pinned<Vec<Edit>> | null {
  const changed = changedIn(split, a, b), { aLo: head, aHi: endA, bHi: endB } = changed;
  if (endA === head && endB === head) return new Vec<Edit>();
  // Null if each token is one unit. A surrogate pair then has no number, so reading the tail stops at the first.
  let ofA: Numbers | null = null, ofB: Numbers | null = null, hunks: Pinned<Vec<Hunk>> | null = null;
  if (split === Split.Lines) {
    const linesA = new Lines(a.length, head, endA).measured(a), linesB = new Lines(b.length, head, endB).measured(b);
    const following = new Following();
    hunks = following.run(a, linesA, b, linesB, maxEdits);
    if (hunks === null && !following.gaveUp) return null;
    ofA = hunks !== null ? linesA.starts : linesA.offsets(a);
    ofB = hunks !== null ? linesB.starts : linesB.offsets(b);
  } else if (split === Split.Words || L.countPairs(a, head, endA) + L.countPairs(b, head, endB) > 0) {
    ofA = offsetsIn(split, a, head, endA);
    ofB = offsetsIn(split, b, head, endB);
  }
  hunks ??= diffTokens(split, a, b, changed, ofA, ofB, maxEdits);
  return hunks === null ? null : editsOf(hunks, head, count(split, a, 0, head), ofA, ofB);
}

// ── tokens that match although they differ ──

/** Each token between `offsets` on its own, and where they end then */
function lowercase(text: string, offsets: Lasting<u32[]>): [string, Numbers] {
  const from = offsets[0], part = text.slice(from, offsets[offsets.length - 1]), ends = new Numbers(offsets.length);
  ends.push(0);
  const lower = V.withKeptUnits<string>(
    part,
    bytes => {
      const out = pinned(new Buf(bytes.length + 64));
      pushLowerLatin1(bytes, out);
      for (let i = 1; i < offsets.length; i++) ends.push(offsets[i] - from);
      return latin1(out.bytes());
    },
    () => {
      const units = wideUnits(part).all(), out = pinned(roomy<u16>(part.length));
      for (let i = 1; i < offsets.length; i++) {
        u16PushLowercase(subarray(units, offsets[i - 1] - from, offsets[i] - from), out);
        ends.push(out.length);
      }
      return textOfUnits(out.all());
    },
  );
  return [lower, ends];
}

function trimmed<T extends Units>(text: T, from: usize, to: usize, trims: boolean): [usize, usize] {
  "use inline";
  let start = from, end = to;
  while (trims && start < end && isJsWhitespace(text[start])) start++;
  while (trims && start < end && isJsWhitespace(text[end - 1])) end--;
  return [start, end];
}

/** Where each starts and ends */
function keysIn<T extends Units>(text: T, offsets: Numbers, trims: boolean): Lasting<u32[]> {
  const keys = staleU32(expectRoom(2 * (offsets.length - 1)));
  for (let i = 0; i + 1 < offsets.length; i++) [keys[2 * i], keys[2 * i + 1]] = trimmed(text, offsets.all[i], offsets.all[i + 1], trims);
  return keys;
}

class Keyed implements Value {
  constructor(
    readonly hunks: Pinned<Vec<Hunk>> | null,
    /** How many tokens come before those that the hunks count */
    readonly sameHead: usize,
  ) {}
}

/** The keys are in `a` and `b`. The tail of `text` starts at `changed.aHi`, and `ends` gets those of its tokens that were read. */
function diffKeyed<A extends Units, B extends Units>(
  split: Split, a: A, ofA: Numbers, b: B, ofB: Numbers, text: string, changed: Hunk, ends: Numbers, ignore: Ignore, maxEdits: usize,
): Keyed {
  const keysA = keysIn(a, ofA, ignore.whitespace), keysB = keysIn(b, ofB, ignore.whitespace), n = ofA.length - 1, m = ofB.length - 1;
  const isSame = (i: usize, j: usize): boolean => {
    "use inline";
    const length = keysA[2 * i + 1] - keysA[2 * i];
    return length === keysB[2 * j + 1] - keysB[2 * j] && L.alike(a, keysA[2 * i], b, keysB[2 * j], length) === length;
  };
  // Of what is spelled differently, these many match at the start and at the end.
  let head: usize = 0, tail: usize = 0;
  while (head < n && head < m && isSame(head, head)) head++;
  while (head + tail < n && head + tail < m && isSame(n - 1 - tail, m - 1 - tail)) tail++;
  const tokens = n + m - 2 * (head + tail) + 2, ids = new Ids(split, tokens, changed.deleted() + changed.inserted());
  const idsA = new Numbers(n - head - tail + 8), idsB = new Numbers(m - head - tail + 8);
  for (let i = head; i < n - tail; i++) idsA.push(ids.of(a, b, a, keysA[2 * i], keysA[2 * i + 1], 0, true));
  for (let i = head; i < m - tail; i++) idsB.push(ids.of(a, b, b, keysB[2 * i], keysB[2 * i + 1], OF_B, true));
  const findIn = (where: string, from: usize, to: usize): u32 =>
    L.withEither<u32>(where, it => {
      const [start, end] = trimmed(it, from, to, ignore.whitespace);
      return ids.find(a, b, it, start, end);
    });
  for (let same = n - tail, at = changed.aHi, part = partOfTail(idsA, idsB, tokens); ; part = USIZE_MAX) {
    for (; part > 0 && (same < n || at < text.length); part--) {
      let id: u32;
      if (same < n) id = ids.find(a, b, a, keysA[2 * same], keysA[2 * same++ + 1]);
      else {
        const from = at, to = L.withEither<usize>(text, it => endOf(split, it, from));
        const lower = ignore.case_ ? lowercase(text, [from, to])[0] : text;
        ends.push((at = to));
        id = findIn(lower, ignore.case_ ? 0 : from, ignore.case_ ? lower.length : to);
      }
      if (id === UNKNOWN) break;
      idsA.push(id);
      idsB.push(id);
    }
    const hunks = diffIds(idsA.used(), idsB.used(), ids.distinct, maxEdits);
    if (hunks === null || part > 0 || hunks.length === 0 || hunks.room[hunks.length - 1].aHi < idsA.length) return new Keyed(hunks, head);
  }
}

function diffKeys(split: Split, a: string, b: string, ignore: Ignore, maxEdits: usize): Pinned<Vec<Edit>> | null {
  "use noinline";
  const areNarrow = L.withBoth<boolean>(a, b, (x, y) => x instanceof Uint8Array && y instanceof Uint8Array);
  // In Latin-1 every token stays where it is.
  if (areNarrow && !ignore.whitespace) return diffAlike(split, lowercase(a, [0, a.length])[0], lowercase(b, [0, b.length])[0], maxEdits);
  const changed = L.withBoth<Hunk>(a, b, (x, y) => changedIn(split, x, y)), { aLo: head, aHi: endA, bHi: endB } = changed;
  const ofA = L.withEither<Numbers>(a, it => offsetsIn(split, it, head, endA));
  const ofB = L.withEither<Numbers>(b, it => offsetsIn(split, it, head, endB)), ends = new Numbers(8);
  const [keysA, inA]: [string, Numbers] = ignore.case_ ? lowercase(a, ofA.used()) : [a, ofA];
  const [keysB, inB]: [string, Numbers] = ignore.case_ ? lowercase(b, ofB.used()) : [b, ofB];
  const { hunks, sameHead } =
    L.withBoth<Keyed>(keysA, keysB, (x, y) => diffKeyed(split, x, inA, y, inB, a, changed, ends, ignore, maxEdits));
  if (hunks === null) return null;
  for (const end of ends.used()) ofA.push(end), ofB.push(end - endA + endB);
  for (const of of [ofA, ofB]) [of.all, of.length] = [subarray(of.all, sameHead), of.length - sameHead];
  return editsOf(hunks, head, L.withEither<usize>(a, it => count(split, it, 0, head)) + sameHead, ofA, ofB);
}

function diffAlike(split: Split, a: string, b: string, maxEdits: usize): Pinned<Vec<Edit>> | null {
  return L.withBoth<Pinned<Vec<Edit>> | null>(a, b, (x, y) => diffUnits(split, x, y, maxEdits));
}

/** Null: it takes more than `maxEdits` insertions and deletions. */
export function diffTexts(split: Split, a: string, b: string, ignore: Ignore, maxEdits: usize): Pinned<Vec<Edit>> | null {
  learnClasses();
  return ignore.case_ || ignore.whitespace ? diffKeys(split, a, b, ignore, maxEdits) : diffAlike(split, a, b, maxEdits);
}

// ── hunks ──

/** The end of each line from `from` to `to`, of `most` at most */
function lineEnds(text: string, from: usize, to: usize, most: usize, ends: Numbers): void {
  ends.length = 0;
  L.withEither<void>(text, it => {
    for (let at = from; at < to && ends.length < most; ) ends.push((at = L.lineEnd(it, at)));
  });
}

/**
 * The edits are by lines, and those that are kept are those of `b`. `line` gets ` `, `-` or `+`, and the place without the newline. If
 * there is none, it is told so.
 */
export function eachHunk(
  a: string, b: string, edits: Lasting<Edit[]>, context: usize,
  begin: (oldStart: usize, oldLines: usize, newStart: usize, newLines: usize) => void,
  line: (operation: string, text: string, from: usize, to: usize, hasNewline: boolean) => void,
): void {
  "use inline";
  const ends = new Numbers(64);
  const lines = (operation: string, text: string, from: usize, to: usize, most: usize): void => {
    "use inline";
    lineEnds(text, from, to, most, ends);
    for (let i = 0, at = from; i < ends.length; at = ends.all[i++]) {
      const end = ends.all[i], hasNewline = end < text.length || text.charCodeAt(end - 1) === NEWLINE;
      line(operation, text, at, hasNewline ? end - 1 : end, hasNewline);
    }
  };
  for (let i = 0, next = 1; i < edits.length; i = next++) {
    while (next < edits.length && edits[next].tokens.aLo - edits[next - 1].tokens.aHi - context <= context) next++;
    const first = edits[i], last = edits[next - 1], before = Math.min(context, first.tokens.aLo);
    let at = L.withEither<usize>(b, it => {
      let start = first.units.bLo;
      for (let left = before; left > 0; left--) start = L.lineStart(it, start - 1);
      return start;
    });
    lineEnds(b, last.units.bHi, b.length, context, ends);
    const startA = first.tokens.aLo - before, startB = first.tokens.bLo - before, after = ends.length;
    begin(startA + 1, last.tokens.aHi - startA + after, startB + 1, last.tokens.bHi - startB + after);
    for (let k = 3 * i; k <= 3 * next; k++) {
      const { aLo, aHi, bLo, bHi } = edits[Math.min(Math.trunc(k / 3), next - 1)].units, isLast = k === 3 * next, kind = k % 3;
      const from = kind === 0 ? at : kind === 1 ? aLo : bLo, to = isLast ? b.length : kind === 0 ? bLo : kind === 1 ? aHi : bHi;
      lines(kind === 0 ? " " : kind === 1 ? "-" : "+", kind === 1 ? a : b, from, to, isLast ? context : USIZE_MAX);
      if (kind === 2) at = bHi;
    }
  }
}
