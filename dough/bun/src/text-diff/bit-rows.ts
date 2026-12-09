"use on demand";
import { advanceBits } from "../../rust/bit-rows.ts";
import { Ref, orderOf } from "../../rust/core.ts";
import { absDiff, carryingAddU64, divCeil, isqrtUsize, trailingOnesU64, usizeOf } from "../../rust/integers.ts";
import { at2, at4, with2, with4 } from "../../rust/lists.ts";
import { saturatingMulUsize } from "../../rust/rare.ts";
import { Vec, filled, madeTimes, pinned, reversePart, roomy, vecOf } from "../../rust/vec.ts";
import { bitOf, copyOver, ctz64, int, popcount64, subarray, u64, wrapU64 } from "dough";
import { Successors } from "../model/core/iter/sources/successors.ts";
import { Hunk } from "./index.ts";

const NOT_FREQUENT: u16 = 0xffff;

/** What a match of a rare token costs, in words of a row: it is somewhere else in memory each time. */
const MATCH_COST: usize = 4;

const MIN_LOG: usize = 1 << 16;

/** With fewer words of masks for each token of `a`, [`Matches::guess`] costs about as much as it saves. */
const GUESS_FROM: usize = 96;

/** How many words [`Matches::guess`] keeps before the place that it follows, and adds after it. */
const MARGIN: usize = 4;

/** Where each token is in `b`. */
export class Matches implements Value {
  constructor(
    readonly words: usize,
    /** `places[starts[token]..starts[token + 1]]`, in order. */
    readonly starts: Inline<Pinned<Vec<u32>>>,
    readonly places: Inline<Pinned<Vec<u32>>>,
    /** By token: which row of `masks` has a 1 where it is. At most 64 × `MATCH_COST` tokens are frequent. */
    readonly frequent: Inline<Pinned<Vec<u16>>>,
    /** Empty until [`Self::mark`]. */
    readonly masks: Inline<Pinned<Vec<u64>>>,
  ) {}

  static new(b: Lasting<u32[]>, distinct: usize): Matches {
    const words = divCeil(b.length, 64);
    const starts = pinned(vecOf<u32>(filled<u32>(distinct + 1, 0)));
    for (const token of b) starts.room[token] = (starts.room[token] + 1) >>> 0;
    const frequent = pinned(vecOf<u16>(filled<u16>(distinct, NOT_FREQUENT)));
    let rows: u16 = 0;
    let end: u32 = 0;
    const all = starts.all();
    const frequentAll = frequent.all();
    const count = Math.min(all.length, frequentAll.length);
    for (let i = 0; i < count; i++) {
      if (all[i] * MATCH_COST > words) {
        frequentAll[i] = rows;
        rows = (rows + 1) & 0xffff;
      }
      end = (end + all[i]) >>> 0;
      all[i] = end;
    }
    starts.room[distinct] = end;
    const places = pinned(vecOf<u32>(filled<u32>(b.length, 0)));
    for (let i = b.length - 1; i >= 0; i--) {
      const token = b[i];
      starts.room[token] = (starts.room[token] - 1) >>> 0;
      places.room[starts.room[token]] = i >>> 0;
    }
    return new Matches(words, starts.moved(), places.moved(), frequent.moved(), /* masks */ new Vec<u64>());
  }

  withPlaces(this: Pinned<Matches>, token: u32): Lasting<u32[]> {
    "use inline";
    return subarray(this.places.room, this.starts.room[token], this.starts.room[token + 1]);
  }

  /** At least the words that [`Self::advance`] logs. */
  rowCost(this: Pinned<Matches>, token: u32): usize {
    "use inline";
    if (this.frequent.room[token] === NOT_FREQUENT) return this.withPlaces(token).length * MATCH_COST;
    return this.words;
  }

  /** In words of a row. */
  cost(this: Pinned<Matches>, a: Lasting<u32[]>): usize {
    let sum: usize = 0;
    for (const item of a) sum += this.rowCost(item);
    return sum;
  }

  /** Every script has an edit for each time that a token occurs more often than on the other side. */
  leastEdits(this: Pinned<Matches>, a: Lasting<u32[]>): usize {
    const counts = pinned(vecOf<u32>(filled<u32>(this.frequent.length, 0)));
    for (const token of a) counts.room[token] = (counts.room[token] + 1) >>> 0;
    const all = counts.all();
    const count = Math.max(this.starts.length + 1 - 2, 0);
    const count2 = Math.min(all.length, count);
    let sum: usize = 0;
    for (let i = 0; i < count2; i++) sum += absDiff(all[i], (this.starts.room[i + 1] - this.starts.room[i]) >>> 0);
    return sum;
  }

  /** The row after `token`. With `LOG`, what [`Self::go_back`] needs is pushed to `log`. True if it has one more 1. */
  advance<LOG extends Exact<boolean>>(this: Pinned<Matches>, row: Pinned<RowsRow>, token: u32, log: Pinned<Vec<u64>>, log2: LOG): boolean {
    const frequent = this.frequent.room[token];
    if (frequent !== NOT_FREQUENT) {
      if (log2) log.add(subarray(row.bits.room, row.from, row.bits.length));
      return row.advance(subarray(this.masks.room, frequent * this.words, this.masks.length));
    }
    const old = row.areSummariesStale;
    row.areSummariesStale = false;
    if (old) {
      for (const summary of row.summaries.all()) summary.room.fill(0xffffffffffffffffn, 0, summary.length);
    }
    // The first match in a run of 0s takes the 1 that ends the run.
    let from: usize = row.from * 64;
    for (const at of this.withPlaces(token)) {
      if (at >= row.bits.length * 64) break;
      if (at < from || row.goesUp(at)) continue;
      const one = nextOne(row.bits.all(), row.summaries.all(), at);
      row.set(at);
      if (log2) {
        log.push(u64(at));
        if (one !== null) log.push(u64(one));
      }
      if (one === null) return true;
      row.flip(one);
      from = one + 1;
    }
    return false;
  }

  /** The row after all `tokens`, first made at least `words` long, or as long as `b`. Returns how many more 1s it has. */
  advanceWithin(this: Pinned<Matches>, row: Pinned<RowsRow>, words: usize, tokens: Lasting<u32[]>): usize {
    const words2 = Math.max(Math.min(words, this.words), row.bits.length);
    row.bits.resize(words2, 0n);
    let sum: usize = 0;
    const room = pinned(new Vec<u64>());
    for (const token of tokens) {
      sum += bitOf(this.advance(row, token, room, false));
    }
    return sum;
  }

  /** The edits of some script, so no fewer than those of the shortest. It keeps to an eighth of a row and two margins. */
  guess(this: Pinned<Matches>, a: Lasting<u32[]>, cost: usize): usize {
    const tokens = a.length + this.places.length;
    let count = 0;
    for (const item of a) {
      if (this.frequent.room[item] === NOT_FREQUENT) continue;
      count++;
    }
    const frequentCost = count * this.words;
    // Narrow rows save little on rare tokens.
    if (frequentCost < Math.max(GUESS_FROM * a.length, Math.trunc(cost / 4) * 3)) return tokens;
    const row = pinned(RowsRow.empty(this.words));
    let ones: usize = 0;
    let place: usize = 0;
    let ahead: usize = 0;
    const count2 = Math.trunc((a.length + 64 - 1) / 64);
    for (let i = 0; i < count2; i++) {
      const x = i * 64;
      const from = i * 64;
      const to = Math.min(i * 64 + 64, a.length);
      const part = subarray(a, from, to);
      // So few matches in a quarter of `a` mostly mean that the place is wrong or that little can be left out.
      if (4 * x >= a.length && 2 * ones * a.length < x * Math.min(a.length, this.places.length)) return tokens;
      // The place is where words stop having 5/8 (40/64) of the 1s that a word of the rest gets at the rate so far.
      const expected = Math.trunc(((ones + 64) * (a.length - x)) / (x + 64)) * 40;
      const rest = 64 * (this.words - row.from);
      let best: [int, usize] = [0, row.from];
      let missing: int = 0;
      const all = row.bits.all();
      for (let i2 = row.from; i2 < all.length; i2++) {
        const word = all[i2];
        missing += expected - rest * popcount64(word);
        const x = best;
        const y = missing;
        const y2 = i2 + 1;
        const [x2, x3] = x;
        best = (orderOf(y, x2) || orderOf(y2, x3)) < 0 ? [y, y2] : x;
      }
      // Staying can mean that `b` has much inserted here.
      ahead = best[1] > place ? Math.trunc(ahead / 2) : ahead + 16;
      place = best[1];
      row.from = Math.max(row.from, Math.max(place - MARGIN, 0));
      const words = place + MARGIN + Math.min(ahead, Math.trunc(this.words / 8));
      const more = this.advanceWithin(row, words, part);
      ones += more;
    }
    return tokens - 2 * ones;
  }

  goBack(this: Pinned<Matches>, row: Pinned<RowsRow>, token: u32, logged: Lasting<u64[]>): void {
    if (this.frequent.room[token] === NOT_FREQUENT) {
      for (const item of logged) row.flip(usizeOf(item));
      return;
    }
    row.bits.writeAt(row.from, logged);
  }

  fillMasks(this: Pinned<Matches>): void {
    const masks = pinned(new Vec<u64>());
    const all = this.frequent.all();
    for (let token = 0; token < all.length; token++) {
      const row = all[token];
      if (row !== NOT_FREQUENT) {
        const start = masks.length;
        masks.resize(start + this.words, 0n);
        for (const at of this.withPlaces(token >>> 0)) masks.room[start + Math.trunc(at / 64)] |= wrapU64(1n << u64(at % 64));
      }
    }
    this.masks.become(masks);
  }

  /** `cost` is [`Self::cost`]. */
  mark(
    this: Pinned<Matches>,
    a: Lasting<u32[]>,
    cost: usize,
    maxEdits: usize,
    changedA: Lasting<boolean[]>,
    changedB: Lasting<boolean[]>,
  ): void {
    this.fillMasks();
    // The script is read from the last row to the first. They don't all fit in memory, so one is kept for each
    // part of `a`, and those of a part are made again when it is reached.
    const maxLog = Math.max(isqrtUsize(saturatingMulUsize(cost, this.words)), MIN_LOG);
    const parts = pinned(new Vec<[usize, usize]>());
    let start: usize = 0;
    let logged: usize = 0;
    for (let x = 0; x < a.length; x++) {
      const token = a[x];
      logged += this.rowCost(token);
      if (logged >= maxLog || x + 1 === a.length) {
        parts.push([start, x + 1]);
        start = x + 1;
        logged = 0;
      }
    }
    const row = pinned(RowsRow.empty(this.words));
    const firstRows = pinned(vecOf<Pinned<Vec<u64>>>([new Vec<u64>()]));
    // At row `x` and bit `y` a shortest script has deleted `x` and inserted `y` tokens, less the 1s before `y`.
    // Matches where that is too many are ignored, which changes no value along such a script and raises none.
    // If the shortest has more than `max_edits`, any script can be marked.
    const guess = parts.length > 2 ? this.guess(a, cost) : null;
    const maxEdits2 = Math.min(maxEdits, guess ?? a.length + changedB.length);
    const maxDeleted = Math.trunc((maxEdits2 + a.length - changedB.length) / 2);
    const maxInserted = maxEdits2 - maxDeleted;
    let ones: usize = 0;
    let onesBefore: usize = 0;
    const all = parts.all();
    const count = Math.min(all.length, Math.max(parts.length - 1, 0));
    for (let i = 0; i < count; i++) {
      const part = all[i];
      const [from, end] = part;
      const [partFrom, to] = part;
      const count2 = Math.trunc((to - partFrom + 64 - 1) / 64);
      const count3 = Math.min(Math.trunc((Math.max(end - from, 0) + 64 - 1) / 64), count2);
      for (let i2 = 0; i2 < count3; i2++) {
        const x = from + i2 * 64;
        const from2 = partFrom + i2 * 64;
        const to2 = Math.min(partFrom + i2 * 64 + 64, to);
        const tokens = subarray(a, from2, to2);
        // Every script has more than `max_edits`.
        if (ones + maxDeleted < x) {
          changedA.fill(true);
          changedB.fill(true);
          return;
        }
        for (;;) {
          const at = row.from;
          if (at >= row.bits.length) break;
          const word = row.bits.room[at];
          if (!(onesBefore + popcount64(word) + maxDeleted < x)) break;
          onesBefore += popcount64(word);
          row.from++;
        }
        const words = divCeil(ones + tokens.length + maxInserted, 64);
        const more = this.advanceWithin(row, words, tokens);
        ones += more;
      }
      firstRows.push(row.bits.clone());
    }
    let to: usize = changedB.length;
    const log = pinned(new Vec<u64>());
    const logStarts = pinned(new Vec<usize>());
    const partsAll = parts.all();
    const firstRowsAll = firstRows.all();
    const count2 = Math.min(partsAll.length, firstRowsAll.length);
    for (let i = count2 - 1; i >= 0; i--) {
      const part = partsAll[i];
      const bits = firstRowsAll[i];
      // No bit depends on a later one, and those that were not reached are 0.
      bits.resize(divCeil(to, 64), 0n);
      // A script has at most one match for each token of the part, so a shortest one enters the part at most that
      // many 1s before `y`. Ignoring earlier matches changes no value along the script and raises none.
      const from = Math.trunc(to / 64);
      let from2: usize = from;
      let ones: usize = 0;
      while (from2 > 0 && ones <= Math.max(part[1] - part[0], 0)) {
        from2--;
        ones += popcount64(bits.room[from2]);
      }
      const row = pinned(RowsRow.new(bits, from2));
      logStarts.length = 0;
      const [partFrom, partTo] = part;
      for (let i2 = partFrom; i2 < partTo; i2++) {
        const token = a[i2];
        logStarts.push(log.length);
        this.advance(row, token, log, true);
      }
      const [from3, end] = part;
      const all = logStarts.all();
      const count = Math.min(Math.max(end - from3, 0), all.length);
      for (let i2 = count - 1; i2 >= 0; i2--) {
        const x = from3 + i2;
        const logStart = all[i2];
        while (to > 0 && !row.goesUp(to - 1)) {
          to--;
          changedB[to] = true;
        }
        if (to === 0) {
          const to2 = x + 1;
          changedA.fill(true, 0, to2);
          return;
        }
        this.goBack(row, a[x], subarray(log.room, logStart, log.length));
        log.truncate(logStart);
        if (row.goesUp(to - 1)) changedA[x] = true;
        else to--;
      }
    }
    changedB.fill(true, 0, to);
  }
}

class RowsRow implements Value {
  constructor(
    readonly bits: Inline<Pinned<Vec<u64>>>,
    /** Matches in the words before this one are not looked at. */
    public from: usize,
    /** Each has a 1 for each word of the one before it, or of `bits`, that may not be 0. The last is at most one word. */
    readonly summaries: Inline<Pinned<Vec<Pinned<Vec<u64>>>>>,
    /** `bits` changed without them: they are filled with 1s before they are read. */
    public areSummariesStale: boolean,
  ) {}

  moved(): RowsRow {
    return new RowsRow(this.bits.moved(), this.from, this.summaries.moved(), this.areSummariesStale);
  }

  static new(bits: Pinned<Vec<u64>>, from: usize): RowsRow {
    const lengths = pinned(new Successors<usize>(bits.length, given => (given > 1 ? divCeil(given, 64) : null)));
    const summaries = pinned(new Vec<Pinned<Vec<u64>>>());
    let count = 0;
    for (let next: usize | null = lengths.iteratorNext(); next !== null; next = lengths.iteratorNext()) {
      if (!(count++ >= 1)) continue;
      summaries.push(vecOf(filled(next, 0xffffffffffffffffn)));
    }
    return new RowsRow(bits.moved(), from, summaries.moved(), /* areSummariesStale */ false);
  }

  /** No words yet, and room for `words`. Matches after the last word are not looked at. */
  static empty(words: usize): RowsRow {
    "use inline";
    const row = pinned(RowsRow.new(vecOf(filled(words, 0n)), 0));
    row.bits.length = 0;
    return row.moved();
  }

  goesUp(this: Pinned<RowsRow>, at: usize): boolean {
    "use inline";
    return ((this.bits.room[Math.trunc(at / 64)] >> u64(at % 64)) & 1n) === 1n;
  }

  flip(this: Pinned<RowsRow>, at: usize): void {
    "use inline";
    this.bits.room[Math.trunc(at / 64)] ^= wrapU64(1n << u64(at % 64));
  }

  set(this: Pinned<RowsRow>, at: usize): void {
    for (let level = 0; level <= this.summaries.length; level++) {
      const words: Lasting<u64[]> = level === 0 ? this.bits.room : this.summaries.room[level - 1].room;
      const before = words[0 + Math.trunc(at / 64)];
      words[0 + Math.trunc(at / 64)] |= wrapU64(1n << u64(at % 64));
      // The levels above already say so.
      if (before !== 0n) return;
      at = Math.trunc(at / 64);
    }
  }

  /** `mask` has a 1 for each match. True if the row has one more 1 than before. */
  advance(this: Pinned<RowsRow>, mask: Lasting<u64[]>): boolean {
    "use inline";
    this.areSummariesStale = true as boolean;
    return advanceBits(subarray(this.bits.room, this.from, this.bits.length), subarray(mask, this.from, this.bits.length));
  }
}

function nextWord(bits: u64, mask: u64, carry: Ref<boolean>): u64 {
  "use inline";
  const either: u64 = bits | mask;
  const [lhs, lhs2] = carryingAddU64(either ^ bits, wrapU64(~bits), carry.value);
  carry.value = lhs2;
  return wrapU64(~lhs) & either;
}

/** Keeps all rows. `b` has at most 64 × `WORDS` tokens, so `% WORDS` only spares the bounds checks. */
export function diffShort(a: Lasting<u32[]>, b: Lasting<u32[]>, distinct: usize): Vec<Hunk> {
  const each = filled(1, 0n);
  const table = pinned(vecOf(madeTimes(distinct + 1 + a.length, (): Lasting<u64[]> => each.slice())));
  const masks = subarray(table.room, 0, distinct);
  const rows = subarray(table.room, distinct, table.length);
  for (let at = 0; at < b.length; at++) {
    const token = b[at];
    masks[token][Math.trunc(at / 64) % 1] |= wrapU64(1n << u64(at % 64));
  }
  let row: Lasting<u64[]> = rows[0].slice();
  const count = Math.min(rows.length - 1, a.length);
  for (let i = 0; i < count; i++) {
    const next = rows[1 + i];
    const token = a[i];
    const mask: Lasting<u64[]> = masks[token].slice();
    let carry: boolean = false;
    const word = 0 as usize;
    const ref = new Ref<boolean>(carry);
    const result = nextWord(row[word], mask[word], ref);
    carry = ref.value;
    row = [result];
    copyOver(next, 0, row);
  }
  const hunks = pinned(roomy<Hunk>(16));
  const x = a.length;
  const y = b.length;
  let aLo: usize = x;
  let bLo: usize = y;
  for (;;) {
    const aHi = aLo;
    const bHi = bLo;
    while (bLo > 0) {
      const at = bLo - 1;
      if (((rows[aLo][Math.trunc(at / 64) % 1] >> u64(at % 64)) & 1n) === 1n) break;
      bLo--;
    }
    while (aLo > 0) {
      if (bLo !== 0) {
        const at = bLo - 1;
        if (((rows[aLo - 1][Math.trunc(at / 64) % 1] >> u64(at % 64)) & 1n) !== 1n) break;
      }
      aLo--;
    }
    if (!(aLo === aHi && bLo === bHi)) hunks.push(new Hunk(aLo, aHi, bLo, bHi));
    if (bLo === 0) {
      reversePart(hunks.room, 0, hunks.length);
      return hunks.moved();
    }
    aLo -= 1;
    bLo -= 1;
  }
}

/** Keeps all rows. `b` has at most 64 × `WORDS` tokens, so `% WORDS` only spares the bounds checks. */
export function diffShort_2(a: Lasting<u32[]>, b: Lasting<u32[]>, distinct: usize): Vec<Hunk> {
  const table = pinned(vecOf(filled<[u64, u64]>(distinct + 1 + a.length, [0n, 0n])));
  const masks = subarray(table.room, 0, distinct);
  const rows = subarray(table.room, distinct, table.length);
  for (let at = 0; at < b.length; at++) {
    const token = b[at];
    const at3 = Math.trunc(at / 64) % 2;
    masks[token] = with2(masks[token], at3, at2(masks[token], at3) | wrapU64(1n << u64(at % 64)));
  }
  let row = rows[0];
  const count = Math.min(rows.length - 1, a.length);
  for (let i = 0; i < count; i++) {
    const token = a[i];
    const mask = masks[token];
    let carry: boolean = false;
    const word = 0 as usize;
    const ref = new Ref<boolean>(carry);
    const result = nextWord(at2(row, word), at2(mask, word), ref);
    carry = ref.value;
    const word2 = 1 as usize;
    const ref2 = new Ref<boolean>(carry);
    const nextWord2 = nextWord(at2(row, word2), at2(mask, word2), ref2);
    carry = ref2.value;
    row = [result, nextWord2];
    rows[1 + i] = row;
  }
  const hunks = pinned(roomy<Hunk>(16));
  const x = a.length;
  const y = b.length;
  let aLo: usize = x;
  let bLo: usize = y;
  for (;;) {
    const aHi = aLo;
    const bHi = bLo;
    while (bLo > 0) {
      const at = bLo - 1;
      if (((at2(rows[aLo], Math.trunc(at / 64) % 2) >> u64(at % 64)) & 1n) === 1n) break;
      bLo--;
    }
    while (aLo > 0) {
      if (bLo !== 0) {
        const at = bLo - 1;
        if (((at2(rows[aLo - 1], Math.trunc(at / 64) % 2) >> u64(at % 64)) & 1n) !== 1n) break;
      }
      aLo--;
    }
    if (!(aLo === aHi && bLo === bHi)) hunks.push(new Hunk(aLo, aHi, bLo, bHi));
    if (bLo === 0) {
      reversePart(hunks.room, 0, hunks.length);
      return hunks.moved();
    }
    aLo -= 1;
    bLo -= 1;
  }
}

/** Keeps all rows. `b` has at most 64 × `WORDS` tokens, so `% WORDS` only spares the bounds checks. */
export function diffShort_4(a: Lasting<u32[]>, b: Lasting<u32[]>, distinct: usize): Vec<Hunk> {
  const table = pinned(vecOf(filled<[u64, u64, u64, u64]>(distinct + 1 + a.length, [0n, 0n, 0n, 0n])));
  const masks = subarray(table.room, 0, distinct);
  const rows = subarray(table.room, distinct, table.length);
  for (let at = 0; at < b.length; at++) {
    const token = b[at];
    const at2 = Math.trunc(at / 64) % 4;
    masks[token] = with4(masks[token], at2, at4(masks[token], at2) | wrapU64(1n << u64(at % 64)));
  }
  let row = rows[0];
  const count = Math.min(rows.length - 1, a.length);
  for (let i = 0; i < count; i++) {
    const token = a[i];
    const mask = masks[token];
    let carry: boolean = false;
    const word = 0 as usize;
    const ref = new Ref<boolean>(carry);
    const result = nextWord(at4(row, word), at4(mask, word), ref);
    carry = ref.value;
    const word2 = 1 as usize;
    const ref2 = new Ref<boolean>(carry);
    const nextWord2 = nextWord(at4(row, word2), at4(mask, word2), ref2);
    carry = ref2.value;
    const word3 = 2 as usize;
    const ref3 = new Ref<boolean>(carry);
    const nextWord3 = nextWord(at4(row, word3), at4(mask, word3), ref3);
    carry = ref3.value;
    const word4 = 3 as usize;
    const ref4 = new Ref<boolean>(carry);
    const nextWord4 = nextWord(at4(row, word4), at4(mask, word4), ref4);
    carry = ref4.value;
    row = [result, nextWord2, nextWord3, nextWord4];
    rows[1 + i] = row;
  }
  const hunks = pinned(roomy<Hunk>(16));
  const x = a.length;
  const y = b.length;
  let aLo: usize = x;
  let bLo: usize = y;
  for (;;) {
    const aHi = aLo;
    const bHi = bLo;
    while (bLo > 0) {
      const at = bLo - 1;
      if (((at4(rows[aLo], Math.trunc(at / 64) % 4) >> u64(at % 64)) & 1n) === 1n) break;
      bLo--;
    }
    while (aLo > 0) {
      if (bLo !== 0) {
        const at = bLo - 1;
        if (((at4(rows[aLo - 1], Math.trunc(at / 64) % 4) >> u64(at % 64)) & 1n) !== 1n) break;
      }
      aLo--;
    }
    if (!(aLo === aHi && bLo === bHi)) hunks.push(new Hunk(aLo, aHi, bLo, bHi));
    if (bLo === 0) {
      reversePart(hunks.room, 0, hunks.length);
      return hunks.moved();
    }
    aLo -= 1;
    bLo -= 1;
  }
}

/** The first 1 of `bits` from `from` on. */
function nextOne(bits: Lasting<u64[]>, summaries: Lasting<Pinned<Vec<u64>>[]>, from: usize): usize | null {
  let word: usize = Math.trunc(from / 64);
  const at = word;
  if (at >= bits.length) return null;
  let ones: u64 = bits[at] & wrapU64(0xffffffffffffffffn << u64(from % 64));
  while (ones === 0n) {
    if (summaries.length === 0) return null;
    const summary = summaries[0];
    const above = subarray(summaries, 1);
    const x = nextOne(summary.all(), above, word + 1);
    if (x === null) return null;
    word = x;
    const at = word;
    if (at >= bits.length) return null;
    ones = bits[at];
    if (ones === 0n) {
      // After a frequent token the summaries are all 1s, and many consecutive words can be 0.
      const at = Math.trunc(word / 64);
      const shift = word % 64;
      const count = Math.min(bits.length - word, trailingOnesU64(summary.room[at] >> u64(shift)));
      let count2 = 0;
      for (let i = 0; i < count; i++) {
        if (bits[word + i] !== 0n) break;
        count2++;
      }
      summary.room[at] &= wrapU64(~wrapU64((0xffffffffffffffffn >> u64(64 - count2)) << u64(shift)));
      word += count2 - 1;
    }
  }
  return word * 64 + ctz64(ones);
}
