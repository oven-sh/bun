"use on demand";
import { type Bytes, cut } from "../../rust/bytes.ts";
import { Ref } from "../../rust/core.ts";
import { absIsize, usizeOfInt } from "../../rust/integers.ts";
import { type One, oneOf } from "../../rust/pointers.ts";
import { saturatingMulUsize } from "../../rust/rare.ts";
import { Vec, pinned, reversePart, roomy } from "../../rust/vec.ts";
import { bitOf, int, subarray } from "dough";
import { type CodeUnits, CodeUnitsKind, u16FromU8, u16Units, u8FromU8, u8Units } from "../bun-core/index.ts";
import { Hunk } from "./index.ts";
import {
  LONG_LINE,
  Split,
  forEachLineEnd,
  forEachLineEnd_U8Fn,
  isSame_U16U8,
  isSame_U8U16,
  isSame_U8U8,
  splitCommonHead,
  splitCommonHead_U16U8,
  splitCommonHead_U8U16,
  splitCommonHead_U8U8,
  splitCount,
  splitEnd,
  splitEnd_U8,
  tokensIsSame,
} from "./tokens.ts";

const UNKNOWN: u32 = 0xffffffff;

export class Lines implements Value {
  constructor(
    readonly text: CodeUnits,
    /** The units and the lines between the common head and the common tail. */
    readonly units: usize,
    readonly count: usize,
    /** By line after the common head. The last is `UNKNOWN`. Lines past the end of the text are empty. */
    readonly starts: Inline<Pinned<Vec<u32>>>,
  ) {}

  static new(text: Lasting<u16[]>, changed: [usize, usize]): Lines {
    // Finding long lines is as fast as counting them.
    const starts = pinned(roomy<u32>(16));
    let at: usize = changed[0];
    starts.push(at >>> 0);
    while (at < changed[1] && at - changed[0] >= LONG_LINE * (starts.length - 1)) {
      at = splitEnd(Split.Lines, text, at);
      starts.push(at >>> 0);
    }
    const count2 = starts.length - 1 + splitCount<u16, Lasting<u16[]>>(Split.Lines, subarray(text, at, changed[1]), u16FromU8, u16Units);
    // With room for the first lines of the tail.
    starts.resize(count2 + 4, UNKNOWN);
    return new Lines(u16Units(text), /* units */ Math.max(changed[1] - changed[0], 0), count2, starts.moved());
  }

  static newU8(text: Bytes, changed: [usize, usize]): Lines {
    // Finding long lines is as fast as counting them.
    const starts = pinned(roomy<u32>(16));
    let at: usize = changed[0];
    starts.push(at >>> 0);
    while (at < changed[1] && at - changed[0] >= LONG_LINE * (starts.length - 1)) {
      at = splitEnd_U8(Split.Lines, text, at);
      starts.push(at >>> 0);
    }
    const count2 = starts.length - 1 + splitCount<u8, Bytes>(Split.Lines, cut(text, at, changed[1]), u8FromU8, u8Units);
    // With room for the first lines of the tail.
    starts.resize(count2 + 4, UNKNOWN);
    return new Lines(u8Units(text), /* units */ Math.max(changed[1] - changed[0], 0), count2, starts.moved());
  }

  setStart(this: Pinned<Lines>, line: usize, start: usize): void {
    "use inline";
    if (this.starts.length < line + 2) this.starts.resize(2 * line + 2, UNKNOWN);
    this.starts.room[line] = start >>> 0;
  }

  /** The start of `line` is known. After this, so is its end. */
  get(this: Pinned<Lines>, line: usize): [usize, usize] {
    const start = this.starts.room[line];
    const text = this.text;
    if (this.starts.room[line + 1] === UNKNOWN) {
      const x = line + 1;
      const textX = text.kind === CodeUnitsKind.U8 ? splitEnd_U8(Split.Lines, text.value, start) : splitEnd(Split.Lines, text.value, start);
      this.setStart(x, textX);
    }
    return [start, this.starts.room[line + 1]];
  }

  /** Finds the starts of all lines before the common tail. */
  findAll(this: Pinned<Lines>): void {
    const to = this.count + 1;
    let count = 0;
    for (let i = 0; i < to; i++) {
      if (this.starts.room[i] === UNKNOWN) break;
      count++;
    }
    const from = this.starts.room[count - 1];
    const to2 = this.starts.room[0] + this.units;
    const text = this.text;
    let rest = subarray(this.starts.room, count, this.starts.length);
    const found = (end: usize): void => {
      const left = rest;
      if (left.length > 0) rest = subarray(left, 1);
      if (left.length > 0) {
        left[0] = (from + end) >>> 0;
        return;
      }
    };
    if (text.kind === CodeUnitsKind.U8) {
      const text2 = text.value;
      forEachLineEnd_U8Fn(cut(text2, from, to2), found);
    } else {
      const text2 = text.value;
      forEachLineEnd(subarray(text2, from, to2), found);
    }
    this.starts.room[this.count] = to2 >>> 0;
  }

  /** The start of the first line, and the end of each line before the common tail. */
  offsets(this: Pinned<Lines>): Vec<u32> {
    "use inline";
    this.findAll();
    this.starts.truncate(this.count + 1);
    return this.starts.moved();
  }
}

const ROUND_COST: usize = 20;
const COMPARE_COST: usize = 4;
const RUN_COST: usize = 16;
const ID_COST: usize = 8;
const TABLE_COST: usize = 64;
const UNITS_PER_STEP: usize = 64;

/** How many lines are equal from `x` and `y` on. After this, the ends of the first lines that differ are known. */
function equalLines(a: Pinned<Lines>, b: Pinned<Lines>, x: usize, y: usize, work: Ref<usize>): usize {
  "use noinline";
  const inA = a.get(x);
  const inB = b.get(y);
  if (Math.max(inA[1] - inA[0], 0) !== Math.max(inB[1] - inB[0], 0)) return 0;
  work.value += COMPARE_COST + Math.trunc(Math.max(inA[1] - inA[0], 0) / UNITS_PER_STEP);
  const textA = a.text;
  const textB = b.text;
  const fromA = inA[1];
  const fromB = inB[1];
  let same: usize;
  let run: usize;
  if (textA.kind === CodeUnitsKind.U8) {
    const textA2 = textA.value;
    if (textB.kind === CodeUnitsKind.U8) {
      const textB2 = textB.value;
      if (!isSame_U8U8(cut(textA2, inA[0], inA[1]), cut(textB2, inB[0], inB[1]))) return 0;
      const same2 = splitCommonHead_U8U8(Split.Lines, cut(textA2, fromA), cut(textB2, fromB));
      same = same2;
      run = 1 + splitCount<u8, Bytes>(Split.Lines, cut(textA2, fromA, fromA + same2), u8FromU8, u8Units);
    } else {
      const textB2 = textB.value;
      if (!isSame_U8U16(cut(textA2, inA[0], inA[1]), subarray(textB2, inB[0], inB[1]))) return 0;
      const same2 = splitCommonHead_U8U16(Split.Lines, cut(textA2, fromA), subarray(textB2, fromB));
      same = same2;
      run = 1 + splitCount<u8, Bytes>(Split.Lines, cut(textA2, fromA, fromA + same2), u8FromU8, u8Units);
    }
  } else {
    const textA2 = textA.value;
    const codeUnits = textB;
    if (codeUnits.kind === CodeUnitsKind.U8) {
      const textB = codeUnits.value;
      if (!isSame_U16U8(subarray(textA2, inA[0], inA[1]), cut(textB, inB[0], inB[1]))) return 0;
      const same2 = splitCommonHead_U16U8(Split.Lines, subarray(textA2, fromA), cut(textB, fromB));
      same = same2;
      run = 1 + splitCount<u16, Lasting<u16[]>>(Split.Lines, subarray(textA2, fromA, fromA + same2), u16FromU8, u16Units);
    } else {
      const textB = codeUnits.value;
      if (!tokensIsSame(subarray(textA2, inA[0], inA[1]), subarray(textB, inB[0], inB[1]))) return 0;
      const same2 = splitCommonHead(Split.Lines, subarray(textA2, fromA), subarray(textB, fromB));
      same = same2;
      run = 1 + splitCount<u16, Lasting<u16[]>>(Split.Lines, subarray(textA2, fromA, fromA + same2), u16FromU8, u16Units);
    }
  }
  a.setStart(x + run, fromA + same);
  b.setStart(y + run, fromB + same);
  const range = a.get(x + run);
  const x2 = Math.max(range[1] - range[0], 0);
  const range2 = b.get(y + run);
  const compared = same + Math.min(x2, Math.max(range2[1] - range2[0], 0));
  work.value += RUN_COST + Math.trunc(compared / UNITS_PER_STEP);
  return run;
}

/**
 * One round on one side of the goal, from the outside in. A point is a line of `along`, and adding `shift` gives the
 * line of `across`. Returns how far one more edit gets on the goal, or 0 if this side has no diagonal yet.
 */
function side(
  along: Pinned<Lines>,
  across: Pinned<Lines>,
  before: Lasting<u32[]>,
  now: Lasting<u32[]>,
  shift: int,
  work: Ref<usize>,
): usize {
  "use inline";
  let towards: u32 = 0;
  const count = Math.min(before.length, now.length);
  for (let i = 0; i < count; i++) {
    const away = before[i];
    let at: u32 = Math.max(towards, away);
    const y = usizeOfInt(at + shift);
    const to = at + 2;
    const to2 = y + 2;
    const a = subarray(along.starts.room, at, to);
    const b = subarray(across.starts.room, y, to2);
    // Lines of different lengths differ.
    if ((a[1] - a[0]) >>> 0 === (b[1] - b[0]) >>> 0 || Math.max(a[1], b[1]) === UNKNOWN) {
      const more = equalLines(along, across, at, y, work) >>> 0;
      at = (at + more) >>> 0;
    }
    now[i] = at;
    towards = (at + 1) >>> 0;
    shift--;
  }
  return towards;
}

export const enum FollowedKind {
  /** The starts of the lines at the ends of each hunk are known. */
  Found,
  TooFar,
  /** Numbering the lines looks faster. */
  GaveUp,
}
export type Followed =
  | { readonly kind: FollowedKind.Found; readonly value: Pinned<Vec<Hunk>> }
  | { readonly kind: FollowedKind.TooFar }
  | { readonly kind: FollowedKind.GaveUp };

/** The hunks count lines from the end of the common head. */
export function follow(a: Pinned<Lines>, b: Pinned<Lines>, maxEdits: usize): Followed {
  const n = a.count;
  const m = b.count;
  // If most of these differ, finding that out takes longer than numbering them.
  const x = n + m;
  if (x >= 9 && x <= 32) return { kind: FollowedKind.GaveUp };
  // How many more lines `a` has, and `b`.
  const up = Math.max(n - m, 0);
  const down = Math.max(m - n, 0);
  const surplus = up + down;
  const byIds = ID_COST * (n + m) + Math.trunc((a.units + b.units) / UNITS_PER_STEP) + TABLE_COST;
  const trial = Math.trunc(byIds / 32);
  // A point is kept for each step, so this also bounds the memory.
  const budget = Math.min(byIds, 2 * (n + m) + 0x200000);
  // The first round reads `surplus` lines. If that is many, one pass finds them faster.
  if (surplus > trial && surplus <= maxEdits) {
    a.findAll();
    b.findAll();
  }
  // `surplus` zeros, then two lists for each round: x on one side of the goal, y on the other. Both end with the
  // goal. All are kept, so that `backtrack` compares nothing.
  const points = pinned(roomy<u32>(surplus * 2 + 64));
  let round: usize = 0;
  let work: usize = 0;
  for (;;) {
    const width = surplus + 2 * round;
    if (width > maxEdits) return { kind: FollowedKind.TooFar };
    const start = Math.max(points.length, surplus);
    points.resize(start + width + 2, 0);
    const from = start - width;
    const to = from + width;
    const from2 = from + width;
    const before = subarray(points.room, from, to);
    const now = subarray(points.room, from2, points.length);
    const at = up + round;
    const left = subarray(before, 0, at);
    const right = subarray(before, at);
    const at2 = up + round + 1;
    const below = subarray(now, 0, at2);
    const above = subarray(now, at2);
    const ref = new Ref<usize>(work);
    const deleted = side(a, b, left, below, round + down, ref);
    work = ref.value;
    const ref2 = new Ref<usize>(work);
    const inserted = side(b, a, right, above, round + up, ref2);
    work = ref2.value;
    let x: usize = Math.max(deleted, Math.max(inserted + up - down, 0));
    if (x < n) {
      const ref = new Ref<usize>(work);
      const result = equalLines(a, b, x, x + down - up, ref);
      work = ref.value;
      x += result;
    }
    if (x >= n) return { kind: FollowedKind.Found, value: backtrack(points.all(), up, down, round) };
    below[up + round] = x >>> 0;
    above[down + round] = (x + down - up) >>> 0;
    round++;
    work += width + ROUND_COST;
    // After `trial` steps, the progress tells how many rounds to expect.
    if (work > trial) {
      // Later only the last half of the rounds counts: a long run at the start says little about the rest.
      let since: usize;
      const half = Math.trunc(round / 2);
      let from2: usize;
      if (half > 0 && work > 0 + Math.trunc(budget / 8)) {
        const goal = (half + 1) * (surplus + half) + up + half;
        since = half;
        from2 = points.room[goal];
      } else {
        since = 0;
        from2 = up;
      }
      const rounds = since + Math.trunc(((round - since) * (n - from2)) / (x - from2 + 1));
      const rounds2 = Math.min(rounds, Math.trunc((maxEdits - surplus) / 2));
      const expected =
        0 +
        Math.trunc(
          saturatingMulUsize(saturatingMulUsize(rounds2, rounds2 + surplus + ROUND_COST), work) /
            saturatingMulUsize(round, round + surplus + ROUND_COST),
        );
      if (Math.max(expected, work) > budget) return { kind: FollowedKind.GaveUp };
    }
  }
}

/** The hunks of the path that ends on the goal in `round`. */
export function backtrack(points: Lasting<u32[]>, up: int, down: int, round: int): Vec<Hunk> {
  const delta = up - down;
  const hunks = pinned(roomy<Hunk>(usizeOfInt(round) + 1));
  let off: int = 0;
  while (round > 0 || off !== 0 - delta) {
    const round2 = round - bitOf(off > 0);
    const off2 = off - 1;
    const right = round - bitOf(off < 0);
    const right2 = off + 1;
    let fromLeft: int;
    // The x of the point on the diagonal that is `off` from the goal, or -1.
    let first: int;
    let width: int;
    let shift: int;
    if (off2 <= 0) {
      first = 0;
      width = up + round2;
      shift = 0;
    } else {
      first = up + round2 + 1;
      width = down + round2;
      shift = delta + off2;
    }
    if (round2 < 0 || absIsize(off2) > width) {
      fromLeft = -1;
    } else {
      const start = 0 + (round2 + 1) * (up + down + round2);
      fromLeft = points[usizeOfInt(start + first + width - absIsize(off2))] + shift;
    }
    let fromRight: int;
    let first2: int;
    let width2: int;
    let shift2: int;
    if (right2 <= 0) {
      first2 = 0;
      width2 = up + right;
      shift2 = 0;
    } else {
      first2 = up + right + 1;
      width2 = down + right;
      shift2 = delta + right2;
    }
    if (right < 0 || absIsize(right2) > width2) {
      fromRight = -1;
    } else {
      const start = 0 + (right + 1) * (up + down + right);
      fromRight = points[usizeOfInt(start + first2 + width2 - absIsize(right2))] + shift2;
    }
    const x = Math.max(fromRight, fromLeft + 1);
    const aLo = usizeOfInt(x);
    const y = usizeOfInt(x - delta - off);
    const last = hunks.length - 1;
    let hunk: One<Hunk>;
    if (hunks.length > 0 && hunks.room[last].aLo === aLo) {
      hunk = oneOf(hunks.room, last);
    } else {
      hunks.push(new Hunk(aLo, /* aHi */ aLo, /* bLo */ y, /* bHi */ y));
      hunk = oneOf(hunks.room, hunks.length - 1);
    }
    if (fromLeft < fromRight) {
      hunk[0] = hunk[0].withBLo(hunk[0].bLo - 1);
      round = right;
      off = right2;
    } else {
      hunk[0] = hunk[0].withALo(hunk[0].aLo - 1);
      round = round2;
      off = off2;
    }
  }
  reversePart(hunks.room, 0, hunks.length);
  return hunks.moved();
}
