"use on demand";
import { type Bytes, cut } from "../../rust/bytes.ts";
import { Ref, USIZE_MAX, orderOf } from "../../rust/core.ts";
import { carryingAddU64, countZerosU64, divCeil } from "../../rust/integers.ts";
import { at4, with4 } from "../../rust/lists.ts";
import { type SliceOf, Vec, filled } from "../../rust/vec.ts";
import { Wide } from "../../rust/wide.ts";
import { int, popcount64, subarray, u64, wrapU64 } from "dough";
import { behaviorEq } from "../common/answers.ts";
import { ElemCommonPrefix, u16Id, u32Id, u8CommonPrefix, u8Id } from "./index.ts";

export const WORDS: usize = 4;
export const STRIP: usize = 64 * WORDS;
const ONES: [u64, u64, u64, u64] = [0xffffffffffffffffn, 0xffffffffffffffffn, 0xffffffffffffffffn, 0xffffffffffffffffn];
const ZEROS: [u64, u64, u64, u64] = [0n, 0n, 0n, 0n];

/**
 * `STRIP + 1` slots (slot 0 is for elements not in the strip), rounded up to a power of two: `% MASKS` then spares
 * bounds checks.
 */
const MASKS: usize = 2 * STRIP;

/** `reach` charges for loading a strip as for this many blocks. */
const SETUP_BLOCKS: usize = 2;

/** Blocks per strip in `guess`: four for the diagonal through the strip, one above it and three below. */
const BAND: usize = WORDS + 4;

class Strip implements Value {
  constructor(
    /** The blocks of 64 rows that were visited: `first..end`. */
    readonly first: u32,
    readonly end: u32,
    /** Where they start in `carries` and in `saved`. */
    readonly start: u32,
    /** The LCS of the columns left of the strip and the rows above block `first`, as far as the visited blocks show it. */
    readonly lcsTop: u32,
  ) {}
}

export const enum PassKind {
  /** The edit distance. */
  Within,
  /** More than the bound, which was certain after this many columns. */
  Beyond,
}
export type Pass = { readonly kind: PassKind.Within; readonly value: usize } | { readonly kind: PassKind.Beyond; readonly value: usize };

function masksDefault(): Lasting<[u64, u64, u64, u64][]> {
  return filled<[u64, u64, u64, u64]>(512, ZEROS);
}

export class TextDiffBits implements Value {
  constructor(
    /** The strip of this pass that `slot`, `masks` and `elements` describe. `None`: they are left from an earlier pass. */
    public loaded: usize | null,
    /** Element to index in `masks`; 0 for all but `elements`. */
    readonly slot: Inline<Pinned<Vec<u16>>>,
    /** By slot: the strip's columns with the element. Slot 0 stays empty. */
    readonly masks: Lasting<[u64, u64, u64, u64][]>,
    /** The strip's elements, each once. */
    readonly elements: Inline<Pinned<Vec<u32>>>,
    readonly strips: Inline<Pinned<Vec<Strip>>>,
    /** Per block, whether the LCS grows with each row at the strip's last column; first row in the top bit. */
    readonly carries: Inline<Pinned<Vec<u64>>>,
    /** The bits of the row above each block. */
    readonly saved: Inline<Pinned<Vec<[u64, u64, u64, u64]>>>,
    /** The rows of one block, the one above it first, each with a second row: 1 where the LCS grows from the row above. */
    readonly rows: Inline<Pinned<Vec<[[u64, u64, u64, u64], [u64, u64, u64, u64]]>>>,
  ) {}

  static default(): TextDiffBits {
    "use inline";
    return new TextDiffBits(
      /* loaded */ null,
      /* slot */ new Vec<u16>(),
      masksDefault(),
      /* elements */ new Vec<u32>(),
      new Vec<Strip>(),
      /* carries */ new Vec<u64>(),
      /* saved */ new Vec<[u64, u64, u64, u64]>(),
      /* rows */ new Vec<[[u64, u64, u64, u64], [u64, u64, u64, u64]]>(),
    );
  }

  reserveIds(this: Pinned<TextDiffBits>, ids: usize): void {
    "use inline";
    if (this.slot.length < ids) this.slot.resize(ids, 0);
  }

  clear(this: Pinned<TextDiffBits>): void {
    "use inline";
    this.loaded = null;
    this.strips.length = 0;
    this.carries.length = 0;
    this.saved.length = 0;
  }

  loadMasks<T extends number, U extends SliceOf<T>>(this: Pinned<TextDiffBits>, s: usize, columns: U, idT_: (self: T) => usize): void {
    const old = this.loaded;
    this.loaded = s;
    if (old === s) return;
    for (const id of this.elements.drainFrom(0)) this.slot.room[id] = 0;
    const masks = this.masks;
    for (let i = 0; i < columns.length; i++) {
      const e = columns[i];
      const at = idT_(e);
      if (this.slot.room[at] === 0) {
        this.elements.push(idT_(e) >>> 0);
        this.slot.room[at] = this.elements.length & 0xffff;
        masks[this.slot.room[at] % MASKS] = ZEROS;
      }
      const at2 = this.slot.room[at] % MASKS;
      const at3 = Math.trunc(i / 64) % WORDS;
      masks[at2] = with4(masks[at2], at3, at4(masks[at2], at3) | wrapU64(1n << u64(i % 64)));
    }
  }

  /** The carries into block `at` of strip `s`. */
  carriesInto(this: Pinned<TextDiffBits>, s: usize, at: u32): u64 {
    "use inline";
    if (s >= 1) {
      const left = this.strips.room[s - 1];
      if (at < left.end) return this.carries.room[(((left.start + at) >>> 0) - left.first) >>> 0];
    }
    return 0n;
  }

  /**
   * The edits of one path through the box, so never below the edit distance and often equal to it; `limit` if that is
   * less.
   */
  guess(this: Pinned<TextDiffBits>, a: Lasting<u16[]>, b: Lasting<u16[]>, limit: usize): usize {
    const blocks = divCeil(b.length, 64);
    this.clear();
    let first: usize = 0;
    let lcsTop: usize = 0;
    let lcsEnd: usize = 0;
    const count = Math.trunc((a.length + STRIP - 1) / STRIP);
    for (let s = 0; s < count; s++) {
      const from = s * STRIP;
      const to = Math.min(s * STRIP + STRIP, a.length);
      const columns = subarray(a, from, to);
      const x = s * STRIP + columns.length;
      const carries = this.carries.length;
      const end = Math.min(blocks, first + BAND);
      let cheapest: [usize, usize] = [USIZE_MAX, 0];
      this.sweep(columns, b, [first, end], lcsTop, (y, lcs, given) => {
        const x2 = cheapest;
        const y2 = x + y - 2 * lcs;
        const [x3, x4] = x2;
        cheapest = (orderOf(y2, x3) || orderOf(y, x4)) < 0 ? [y2, y] : x2;
        lcsEnd = lcs;
        return false;
      });
      if (cheapest[0] > limit) return limit;
      // The next strip starts a block above the row that took the fewest edits.
      const next = Math.max(Math.trunc(cheapest[1] / 64) - 1, 0);
      const to2 = carries + (next - first);
      for (let i = carries; i < to2; i++) {
        const word = this.carries.room[i];
        lcsTop += popcount64(word);
      }
      first = next;
    }
    return Math.min(limit, a.length + b.length - 2 * lcsEnd);
  }

  /**
   * The edits of one path through the box, so never below the edit distance and often equal to it; `limit` if that is
   * less.
   */
  guessU32(this: Pinned<TextDiffBits>, a: Lasting<u32[]>, b: Lasting<u32[]>, limit: usize): usize {
    const blocks = divCeil(b.length, 64);
    this.clear();
    let first: usize = 0;
    let lcsTop: usize = 0;
    let lcsEnd: usize = 0;
    const count = Math.trunc((a.length + STRIP - 1) / STRIP);
    for (let s = 0; s < count; s++) {
      const from = s * STRIP;
      const to = Math.min(s * STRIP + STRIP, a.length);
      const columns = subarray(a, from, to);
      const x = s * STRIP + columns.length;
      const carries = this.carries.length;
      const end = Math.min(blocks, first + BAND);
      let cheapest: [usize, usize] = [USIZE_MAX, 0];
      this.sweepU32(columns, b, [first, end], lcsTop, (y, lcs, given) => {
        const x2 = cheapest;
        const y2 = x + y - 2 * lcs;
        const [x3, x4] = x2;
        cheapest = (orderOf(y2, x3) || orderOf(y, x4)) < 0 ? [y2, y] : x2;
        lcsEnd = lcs;
        return false;
      });
      if (cheapest[0] > limit) return limit;
      // The next strip starts a block above the row that took the fewest edits.
      const next = Math.max(Math.trunc(cheapest[1] / 64) - 1, 0);
      const to2 = carries + (next - first);
      for (let i = carries; i < to2; i++) {
        const word = this.carries.room[i];
        lcsTop += popcount64(word);
      }
      first = next;
    }
    return Math.min(limit, a.length + b.length - 2 * lcsEnd);
  }

  /**
   * The edits of one path through the box, so never below the edit distance and often equal to it; `limit` if that is
   * less.
   */
  guessU8(this: Pinned<TextDiffBits>, a: Bytes, b: Bytes, limit: usize): usize {
    const blocks = divCeil(b.length, 64);
    this.clear();
    let first: usize = 0;
    let lcsTop: usize = 0;
    let lcsEnd: usize = 0;
    const count = Math.trunc((a.length + STRIP - 1) / STRIP);
    for (let s = 0; s < count; s++) {
      const columns = cut(a, s * STRIP, Math.min(s * STRIP + STRIP, a.length));
      const x = s * STRIP + columns.length;
      const carries = this.carries.length;
      const end = Math.min(blocks, first + BAND);
      let cheapest: [usize, usize] = [USIZE_MAX, 0];
      this.sweepU8(columns, b, [first, end], lcsTop, (y, lcs, given) => {
        const x2 = cheapest;
        const y2 = x + y - 2 * lcs;
        const [x3, x4] = x2;
        cheapest = (orderOf(y2, x3) || orderOf(y, x4)) < 0 ? [y2, y] : x2;
        lcsEnd = lcs;
        return false;
      });
      if (cheapest[0] > limit) return limit;
      // The next strip starts a block above the row that took the fewest edits.
      const next = Math.max(Math.trunc(cheapest[1] / 64) - 1, 0);
      const to = carries + (next - first);
      for (let i = carries; i < to; i++) {
        const word = this.carries.room[i];
        lcsTop += popcount64(word);
      }
      first = next;
    }
    return Math.min(limit, a.length + b.length - 2 * lcsEnd);
  }

  /** The edit distance of `a` and `b` (`a.len() >= b.len()`) if it is at most `bound` (`>= a.len() - b.len()`). */
  forward(this: Pinned<TextDiffBits>, a: Lasting<u16[]>, b: Lasting<u16[]>, bound: usize): Pass {
    const n = a.length;
    const m = b.length;
    const delta = n - m;
    const blocks = divCeil(m, 64);
    this.clear();
    // The LCS of the columns so far and the rows above block `first`.
    let first: usize = 0;
    let lcsTop: usize = 0;
    let edits: usize = delta;
    const count = Math.trunc((a.length + STRIP - 1) / STRIP);
    for (let s = 0; s < count; s++) {
      const from = s * STRIP;
      const to = Math.min(s * STRIP + STRIP, a.length);
      const columns = subarray(a, from, to);
      const x = s * STRIP + columns.length;
      const carries = this.carries.length;
      const end = Math.min(blocks, Math.trunc((x + Math.trunc((bound - delta) / 2)) / 64) + 1);
      // Below the diagonal of the end, the least edits of a path through a point never fall to the left or down.
      this.sweep(columns, b, [first, end], lcsTop, (y, lcs, given) => y + delta >= x && 2 * (y - lcs) + delta > bound);
      // Above it, they never fall upwards or to the right.
      let c: usize = carries;
      let next: usize = first;
      let lcs: usize = lcsTop;
      while ((next + 1) * 64 + delta <= x) {
        lcs += popcount64(this.carries.room[c]);
        c++;
        next++;
        if (2 * (x - lcs) > bound + delta) {
          first = next;
          lcsTop = lcs;
        }
      }
      if (x >= delta) {
        const rest = x - delta - next * 64;
        if (rest > 0) lcs += popcount64(this.carries.room[c] >> u64(64 - rest));
        edits = 2 * (x - lcs) - delta;
        if (edits > bound) return { kind: PassKind.Beyond, value: x };
      }
    }
    return { kind: PassKind.Within, value: edits };
  }

  /** The edit distance of `a` and `b` (`a.len() >= b.len()`) if it is at most `bound` (`>= a.len() - b.len()`). */
  forwardU32(this: Pinned<TextDiffBits>, a: Lasting<u32[]>, b: Lasting<u32[]>, bound: usize): Pass {
    const n = a.length;
    const m = b.length;
    const delta = n - m;
    const blocks = divCeil(m, 64);
    this.clear();
    // The LCS of the columns so far and the rows above block `first`.
    let first: usize = 0;
    let lcsTop: usize = 0;
    let edits: usize = delta;
    const count = Math.trunc((a.length + STRIP - 1) / STRIP);
    for (let s = 0; s < count; s++) {
      const from = s * STRIP;
      const to = Math.min(s * STRIP + STRIP, a.length);
      const columns = subarray(a, from, to);
      const x = s * STRIP + columns.length;
      const carries = this.carries.length;
      const end = Math.min(blocks, Math.trunc((x + Math.trunc((bound - delta) / 2)) / 64) + 1);
      // Below the diagonal of the end, the least edits of a path through a point never fall to the left or down.
      this.sweepU32(columns, b, [first, end], lcsTop, (y, lcs, given) => y + delta >= x && 2 * (y - lcs) + delta > bound);
      // Above it, they never fall upwards or to the right.
      let c: usize = carries;
      let next: usize = first;
      let lcs: usize = lcsTop;
      while ((next + 1) * 64 + delta <= x) {
        lcs += popcount64(this.carries.room[c]);
        c++;
        next++;
        if (2 * (x - lcs) > bound + delta) {
          first = next;
          lcsTop = lcs;
        }
      }
      if (x >= delta) {
        const rest = x - delta - next * 64;
        if (rest > 0) lcs += popcount64(this.carries.room[c] >> u64(64 - rest));
        edits = 2 * (x - lcs) - delta;
        if (edits > bound) return { kind: PassKind.Beyond, value: x };
      }
    }
    return { kind: PassKind.Within, value: edits };
  }

  /** The edit distance of `a` and `b` (`a.len() >= b.len()`) if it is at most `bound` (`>= a.len() - b.len()`). */
  forwardU8(this: Pinned<TextDiffBits>, a: Bytes, b: Bytes, bound: usize): Pass {
    const n = a.length;
    const m = b.length;
    const delta = n - m;
    const blocks = divCeil(m, 64);
    this.clear();
    // The LCS of the columns so far and the rows above block `first`.
    let first: usize = 0;
    let lcsTop: usize = 0;
    let edits: usize = delta;
    const count = Math.trunc((a.length + STRIP - 1) / STRIP);
    for (let s = 0; s < count; s++) {
      const columns = cut(a, s * STRIP, Math.min(s * STRIP + STRIP, a.length));
      const x = s * STRIP + columns.length;
      const carries = this.carries.length;
      const end = Math.min(blocks, Math.trunc((x + Math.trunc((bound - delta) / 2)) / 64) + 1);
      // Below the diagonal of the end, the least edits of a path through a point never fall to the left or down.
      this.sweepU8(columns, b, [first, end], lcsTop, (y, lcs, given) => y + delta >= x && 2 * (y - lcs) + delta > bound);
      // Above it, they never fall upwards or to the right.
      let c: usize = carries;
      let next: usize = first;
      let lcs: usize = lcsTop;
      while ((next + 1) * 64 + delta <= x) {
        lcs += popcount64(this.carries.room[c]);
        c++;
        next++;
        if (2 * (x - lcs) > bound + delta) {
          first = next;
          lcsTop = lcs;
        }
      }
      if (x >= delta) {
        const rest = x - delta - next * 64;
        if (rest > 0) lcs += popcount64(this.carries.room[c] >> u64(64 - rest));
        edits = 2 * (x - lcs) - delta;
        if (edits > bound) return { kind: PassKind.Beyond, value: x };
      }
    }
    return { kind: PassKind.Within, value: edits };
  }

  /**
   * Of the points at most `edits` edits from the start, the one with the largest x + y; of several, the one with the
   * smallest x. The edit distance has to be above `edits`. Each strip takes its words from `budget`; `None` once that
   * runs out.
   */
  reach(this: Pinned<TextDiffBits>, a: Lasting<u16[]>, b: Lasting<u16[]>, edits: usize, budget: Ref<usize>): [usize, usize] | null {
    const blocks = divCeil(b.length, 64);
    this.clear();
    let first: usize = 0;
    let lcsTop: usize = 0;
    // Below this row no point of the column left of the strip is within `edits`.
    let lastRow: usize = edits;
    // The largest x + y is at least this.
    let reached: usize = edits;
    const count = Math.trunc((a.length + STRIP - 1) / STRIP);
    for (let s = 0; s < count; s++) {
      const from = s * STRIP;
      const to = Math.min(s * STRIP + STRIP, a.length);
      const columns = subarray(a, from, to);
      const carries = this.carries.length;
      this.sweep(columns, b, [first, blocks], lcsTop, (y, lcs, v) => {
        // A point past the end of `a` stands for the one as many rows down in the last column:
        // same x + y, no more edits.
        let x: usize = (s + 1) * STRIP;
        let enough: boolean = y >= lastRow;
        const all: Lasting<u64[]> = [v[0], v[1], v[2], v[3]];
        for (let i = 4 - 1; i >= 0; i--) {
          const word = all[i];
          // Going left, the edits fall by 1 at each 1 bit.
          enough &&= x + y > edits + 2 * lcs + popcount64(word);
          x -= 64;
          lcs -= countZerosU64(word);
          if (x + y <= edits + 2 * lcs) reached = Math.max(reached, x + y);
        }
        return enough;
      });
      const visited = subarray(this.carries.room, carries, this.carries.length);
      const y = (visited.length + SETUP_BLOCKS) * 64 * WORDS;
      if (budget.value < y) return null;
      budget.value -= y;
      const x = s * STRIP + columns.length;
      let y2: usize = first * 64;
      let lcs: usize = lcsTop;
      let next: [usize, usize] | null = null;
      for (const word of visited) {
        const grows = popcount64(word);
        // Going down, the edits fall by 1 in each row where the LCS grows.
        if (x + y2 <= edits + 2 * lcs + grows) {
          next = next ?? [Math.trunc(y2 / 64), lcs];
          lastRow = y2 + 64;
        }
        y2 += 64;
        lcs += grows;
      }
      if (next === null) break;
      const [lhs, lhs2] = next;
      first = lhs;
      lcsTop = lhs2;
    }
    return this.bestPoint(a, b, edits, reached, u16Id);
  }

  /**
   * Of the points at most `edits` edits from the start, the one with the largest x + y; of several, the one with the
   * smallest x. The edit distance has to be above `edits`. Each strip takes its words from `budget`; `None` once that
   * runs out.
   */
  reachU32(this: Pinned<TextDiffBits>, a: Lasting<u32[]>, b: Lasting<u32[]>, edits: usize, budget: Ref<usize>): [usize, usize] | null {
    const blocks = divCeil(b.length, 64);
    this.clear();
    let first: usize = 0;
    let lcsTop: usize = 0;
    // Below this row no point of the column left of the strip is within `edits`.
    let lastRow: usize = edits;
    // The largest x + y is at least this.
    let reached: usize = edits;
    const count = Math.trunc((a.length + STRIP - 1) / STRIP);
    for (let s = 0; s < count; s++) {
      const from = s * STRIP;
      const to = Math.min(s * STRIP + STRIP, a.length);
      const columns = subarray(a, from, to);
      const carries = this.carries.length;
      this.sweepU32(columns, b, [first, blocks], lcsTop, (y, lcs, v) => {
        // A point past the end of `a` stands for the one as many rows down in the last column:
        // same x + y, no more edits.
        let x: usize = (s + 1) * STRIP;
        let enough: boolean = y >= lastRow;
        const all: Lasting<u64[]> = [v[0], v[1], v[2], v[3]];
        for (let i = 4 - 1; i >= 0; i--) {
          const word = all[i];
          // Going left, the edits fall by 1 at each 1 bit.
          enough &&= x + y > edits + 2 * lcs + popcount64(word);
          x -= 64;
          lcs -= countZerosU64(word);
          if (x + y <= edits + 2 * lcs) reached = Math.max(reached, x + y);
        }
        return enough;
      });
      const visited = subarray(this.carries.room, carries, this.carries.length);
      const y = (visited.length + SETUP_BLOCKS) * 64 * WORDS;
      if (budget.value < y) return null;
      budget.value -= y;
      const x = s * STRIP + columns.length;
      let y2: usize = first * 64;
      let lcs: usize = lcsTop;
      let next: [usize, usize] | null = null;
      for (const word of visited) {
        const grows = popcount64(word);
        // Going down, the edits fall by 1 in each row where the LCS grows.
        if (x + y2 <= edits + 2 * lcs + grows) {
          next = next ?? [Math.trunc(y2 / 64), lcs];
          lastRow = y2 + 64;
        }
        y2 += 64;
        lcs += grows;
      }
      if (next === null) break;
      const [lhs, lhs2] = next;
      first = lhs;
      lcsTop = lhs2;
    }
    return this.bestPoint(a, b, edits, reached, u32Id);
  }

  /**
   * Of the points at most `edits` edits from the start, the one with the largest x + y; of several, the one with the
   * smallest x. The edit distance has to be above `edits`. Each strip takes its words from `budget`; `None` once that
   * runs out.
   */
  reachU8(this: Pinned<TextDiffBits>, a: Bytes, b: Bytes, edits: usize, budget: Ref<usize>): [usize, usize] | null {
    const blocks = divCeil(b.length, 64);
    this.clear();
    let first: usize = 0;
    let lcsTop: usize = 0;
    // Below this row no point of the column left of the strip is within `edits`.
    let lastRow: usize = edits;
    // The largest x + y is at least this.
    let reached: usize = edits;
    const count = Math.trunc((a.length + STRIP - 1) / STRIP);
    for (let s = 0; s < count; s++) {
      const columns = cut(a, s * STRIP, Math.min(s * STRIP + STRIP, a.length));
      const carries = this.carries.length;
      this.sweepU8(columns, b, [first, blocks], lcsTop, (y, lcs, v) => {
        // A point past the end of `a` stands for the one as many rows down in the last column:
        // same x + y, no more edits.
        let x: usize = (s + 1) * STRIP;
        let enough: boolean = y >= lastRow;
        const all: Lasting<u64[]> = [v[0], v[1], v[2], v[3]];
        for (let i = 4 - 1; i >= 0; i--) {
          const word = all[i];
          // Going left, the edits fall by 1 at each 1 bit.
          enough &&= x + y > edits + 2 * lcs + popcount64(word);
          x -= 64;
          lcs -= countZerosU64(word);
          if (x + y <= edits + 2 * lcs) reached = Math.max(reached, x + y);
        }
        return enough;
      });
      const visited = subarray(this.carries.room, carries, this.carries.length);
      const y = (visited.length + SETUP_BLOCKS) * 64 * WORDS;
      if (budget.value < y) return null;
      budget.value -= y;
      const x = s * STRIP + columns.length;
      let y2: usize = first * 64;
      let lcs: usize = lcsTop;
      let next: [usize, usize] | null = null;
      for (const word of visited) {
        const grows = popcount64(word);
        // Going down, the edits fall by 1 in each row where the LCS grows.
        if (x + y2 <= edits + 2 * lcs + grows) {
          next = next ?? [Math.trunc(y2 / 64), lcs];
          lastRow = y2 + 64;
        }
        y2 += 64;
        lcs += grows;
      }
      if (next === null) break;
      const [lhs, lhs2] = next;
      first = lhs;
      lcsTop = lhs2;
    }
    return this.bestPointU8(a, b, edits, reached);
  }

  /** The point for `reach`, in the blocks that it visited. Its x + y is at least `reached` and has the parity of `edits`. */
  bestPoint<T extends number>(
    this: Pinned<TextDiffBits>,
    a: Lasting<T[]>,
    b: Lasting<T[]>,
    edits: usize,
    reached: usize,
    id: (self: T) => usize,
  ): [usize, usize] {
    // Starts at least 2 below the answer, so that the loop sets `best_x`; else at `edits`, which needs no match.
    let sum: usize = edits + Math.max(int(u64(reached - edits) & wrapU64(~u64(1)) & 0x7fffffffffffn) - 2, 0);
    let bestX: usize = Math.max(edits - b.length, 0);
    const end = this.strips.length;
    for (let s = 0; s < end; s++) {
      const x = s * STRIP;
      const columns = subarray(a, x, Math.min(a.length, x + STRIP));
      const x2 = x + columns.length;
      const strip = this.strips.room[s];
      let lcsBelow: usize = strip.lcsTop;
      const { first: from, end: end2 } = strip;
      for (let at = from; at < end2; at++) {
        const top = at * 64;
        const last = Math.min(b.length, top + 64);
        const v = this.rowAbove(s, at);
        const carries = this.carriesInto(s, at);
        let v2 = v;
        let carries2 = carries as u64;
        let lcs: usize = lcsBelow;
        lcsBelow += popcount64(carries2);
        if (!(sum >= x + top && sum <= x2 + last)) continue;
        // Along one sum the edits fall by at most 2 from one row to the next.
        const x3 = Math.min(Math.max(Math.max(sum - top, 0), x), x2);
        let skip: usize = Math.trunc(Math.max(x3 + top - (edits + 2 * (lcs + zerosBefore(v2, x3 - x))), 0) / 2);
        if (skip > last - top) continue;
        this.loadMasks(s, columns, id);
        const masks = this.masks;
        const from2 = top + 1;
        const count = last - top;
        for (let i = 0; i < count; i++) {
          const y = from2 + i;
          const e = b[top + i];
          lcs += int(carries2 >> 63n);
          const mask = masks[this.slot.room[id(e)] % MASKS];
          const ref: Gc<Ref<u64>> = new Ref<u64>(0n);
          const ref2 = new Ref<[u64, u64, u64, u64]>(v2);
          const ref3 = new Ref<u64>(carries2);
          step(ref2, mask, ref3, ref);
          v2 = ref2.value;
          carries2 = ref3.value;
          skip = Math.max(skip - 1, 0);
          if (skip > 0) continue;
          // If a point is within `edits`, so is the one before it on its diagonal, which is looked at
          // earlier: the sum grows by 2 at a time.
          const sum2 = sum + 2;
          let holds: boolean = sum2 >= x + y + 1 && sum2 <= x2 + y;
          if (holds) {
            const x3 = Math.min(Math.max(Math.max(sum2 - y, 0), x), x2);
            holds = Math.max(x3 + y - (edits + 2 * (lcs + zerosBefore(v2, x3 - x))), 0) === 0;
          }
          if (holds) {
            sum += 2;
            bestX = sum - y;
          } else {
            let holds: boolean = sum < bestX + y;
            if (holds) {
              holds = sum >= x + y + 1 && sum <= x2 + y;
              if (holds) {
                const x3 = Math.min(Math.max(Math.max(sum - y, 0), x), x2);
                holds = Math.max(x3 + y - (edits + 2 * (lcs + zerosBefore(v2, x3 - x))), 0) === 0;
              }
            }
            if (holds) {
              bestX = sum - y;
            } else {
              const x3 = Math.min(Math.max(Math.max(sum - y, 0), x), x2);
              skip = Math.trunc(Math.max(x3 + y - (edits + 2 * (lcs + zerosBefore(v2, x3 - x))), 0) / 2);
            }
          }
        }
      }
    }
    return [bestX, sum - bestX];
  }

  /** The point for `reach`, in the blocks that it visited. Its x + y is at least `reached` and has the parity of `edits`. */
  bestPointU8(this: Pinned<TextDiffBits>, a: Bytes, b: Bytes, edits: usize, reached: usize): [usize, usize] {
    // Starts at least 2 below the answer, so that the loop sets `best_x`; else at `edits`, which needs no match.
    let sum: usize = edits + Math.max(int(u64(reached - edits) & wrapU64(~u64(1)) & 0x7fffffffffffn) - 2, 0);
    let bestX: usize = Math.max(edits - b.length, 0);
    const end = this.strips.length;
    for (let s = 0; s < end; s++) {
      const x = s * STRIP;
      const columns = cut(a, x, Math.min(a.length, x + STRIP));
      const x2 = x + columns.length;
      const strip = this.strips.room[s];
      let lcsBelow: usize = strip.lcsTop;
      const { first: from, end: end2 } = strip;
      for (let at = from; at < end2; at++) {
        const top = at * 64;
        const last = Math.min(b.length, top + 64);
        const v = this.rowAbove(s, at);
        const carries = this.carriesInto(s, at);
        let v2 = v;
        let carries2 = carries;
        let lcs: usize = lcsBelow;
        lcsBelow += popcount64(carries2);
        if (!(sum >= x + top && sum <= x2 + last)) continue;
        // Along one sum the edits fall by at most 2 from one row to the next.
        const x3 = Math.min(Math.max(Math.max(sum - top, 0), x), x2);
        let skip: usize = Math.trunc(Math.max(x3 + top - (edits + 2 * (lcs + zerosBefore(v2, x3 - x))), 0) / 2);
        if (skip > last - top) continue;
        this.loadMasks(s, columns, u8Id);
        const masks = this.masks;
        const from2 = top + 1;
        const count = last - top;
        for (let i = 0; i < count; i++) {
          const y = from2 + i;
          const e = b[top + i];
          lcs += int(carries2 >> 63n);
          const mask = masks[this.slot.room[u8Id(e)] % MASKS];
          const ref: Gc<Ref<u64>> = new Ref<u64>(0n);
          const ref2 = new Ref<[u64, u64, u64, u64]>(v2);
          const ref3 = new Ref<u64>(carries2);
          step(ref2, mask, ref3, ref);
          v2 = ref2.value;
          carries2 = ref3.value;
          skip = Math.max(skip - 1, 0);
          if (skip > 0) continue;
          // If a point is within `edits`, so is the one before it on its diagonal, which is looked at
          // earlier: the sum grows by 2 at a time.
          const sum2 = sum + 2;
          let holds: boolean = sum2 >= x + y + 1 && sum2 <= x2 + y;
          if (holds) {
            const x3 = Math.min(Math.max(Math.max(sum2 - y, 0), x), x2);
            holds = Math.max(x3 + y - (edits + 2 * (lcs + zerosBefore(v2, x3 - x))), 0) === 0;
          }
          if (holds) {
            sum += 2;
            bestX = sum - y;
          } else {
            let holds: boolean = sum < bestX + y;
            if (holds) {
              holds = sum >= x + y + 1 && sum <= x2 + y;
              if (holds) {
                const x3 = Math.min(Math.max(Math.max(sum - y, 0), x), x2);
                holds = Math.max(x3 + y - (edits + 2 * (lcs + zerosBefore(v2, x3 - x))), 0) === 0;
              }
            }
            if (holds) {
              bestX = sum - y;
            } else {
              const x3 = Math.min(Math.max(Math.max(sum - y, 0), x), x2);
              skip = Math.trunc(Math.max(x3 + y - (edits + 2 * (lcs + zerosBefore(v2, x3 - x))), 0) / 2);
            }
          }
        }
      }
    }
    return [bestX, sum - bestX];
  }

  /** Computes `blocks` of the next strip; stops after the block for which `enough(rows, lcs, bits of the last row)` holds. */
  sweep(
    this: Pinned<TextDiffBits>,
    columns: Lasting<u16[]>,
    b: Lasting<u16[]>,
    blocks: [usize, usize],
    lcsTop: usize,
    enough: (a: usize, b: usize, c: [u64, u64, u64, u64]) => boolean,
  ): void {
    "use inline";
    const s = this.strips.length;
    const first = blocks[0] >>> 0;
    const end = blocks[1] >>> 0;
    this.loadMasks(s, columns, u16Id);
    const start = this.carries.length;
    let v = ONES;
    let lcs: usize = lcsTop;
    let at: u32 = first;
    while (at < end) {
      this.saved.push(v);
      const y = at * 64;
      const rows = subarray(b, y, Math.min(b.length, y + 64));
      const carriesIn = this.carriesInto(s, at);
      const masks = this.masks;
      const ref = new Ref<[u64, u64, u64, u64]>(v);
      const out = block(ref, rows, this.slot.all(), masks, carriesIn, u16Id);
      v = ref.value;
      this.carries.push(out);
      lcs += popcount64(out);
      at = (at + 1) >>> 0;
      if (enough(y + rows.length, lcs, v)) break;
    }
    this.strips.push(new Strip(first, /* end */ at, start, lcsTop >>> 0));
  }

  /** Computes `blocks` of the next strip; stops after the block for which `enough(rows, lcs, bits of the last row)` holds. */
  sweepU32(
    this: Pinned<TextDiffBits>,
    columns: Lasting<u32[]>,
    b: Lasting<u32[]>,
    blocks: [usize, usize],
    lcsTop: usize,
    enough: (a: usize, b: usize, c: [u64, u64, u64, u64]) => boolean,
  ): void {
    "use inline";
    const s = this.strips.length;
    const first: u32 = blocks[0] >>> 0;
    const end: u32 = blocks[1] >>> 0;
    this.loadMasks(s, columns, u32Id);
    const start = this.carries.length;
    let v = ONES;
    let lcs: usize = lcsTop;
    let at: u32 = first;
    while (at < end) {
      this.saved.push(v);
      const y = at * 64;
      const rows = subarray(b, y, Math.min(b.length, y + 64));
      const carriesIn = this.carriesInto(s, at);
      const masks = this.masks;
      const ref = new Ref<[u64, u64, u64, u64]>(v);
      const out = block(ref, rows, this.slot.all(), masks, carriesIn, u32Id);
      v = ref.value;
      this.carries.push(out);
      lcs += popcount64(out);
      at = (at + 1) >>> 0;
      if (enough(y + rows.length, lcs, v)) break;
    }
    this.strips.push(new Strip(first, /* end */ at, start, lcsTop >>> 0));
  }

  /** Computes `blocks` of the next strip; stops after the block for which `enough(rows, lcs, bits of the last row)` holds. */
  sweepU8(
    this: Pinned<TextDiffBits>,
    columns: Bytes,
    b: Bytes,
    blocks: [usize, usize],
    lcsTop: usize,
    enough: (a: usize, b: usize, c: [u64, u64, u64, u64]) => boolean,
  ): void {
    "use inline";
    const s = this.strips.length;
    const first = blocks[0] >>> 0;
    const end = blocks[1] >>> 0;
    this.loadMasks(s, columns, u8Id);
    const start = this.carries.length;
    let v = ONES;
    let lcs: usize = lcsTop;
    let at: u32 = first;
    while (at < end) {
      this.saved.push(v);
      const y = at * 64;
      const rows = cut(b, y, Math.min(b.length, y + 64));
      const carriesIn = this.carriesInto(s, at);
      const masks = this.masks;
      const ref = new Ref<[u64, u64, u64, u64]>(v);
      const out = block(ref, rows, this.slot.all(), masks, carriesIn, u8Id);
      v = ref.value;
      this.carries.push(out);
      lcs += popcount64(out);
      at = (at + 1) >>> 0;
      if (enough(y + rows.length, lcs, v)) break;
    }
    this.strips.push(new Strip(first, /* end */ at, start, lcsTop >>> 0));
  }

  rowAbove(this: Pinned<TextDiffBits>, s: usize, at: u32): [u64, u64, u64, u64] {
    "use inline";
    const strip = this.strips.room[s];
    return this.saved.room[(((strip.start + at) >>> 0) - strip.first) >>> 0];
  }

  /** Puts row `top` into `rows`. Returns it, and the carries into the rows below. */
  startRows(this: Pinned<TextDiffBits>, s: usize, top: usize, last: usize): [[u64, u64, u64, u64], u64] {
    const at = Math.trunc(top / 64) >>> 0;
    const v = this.rowAbove(s, at);
    this.rows.length = 0;
    this.rows.push([v, ZEROS]);
    return [v, this.carriesInto(s, at)];
  }

  /** Recomputes rows `top..=last` of strip `s`, all of one block. The strip's masks have to be loaded. */
  fillRows<T extends number, U extends SliceOf<T>>(
    this: Pinned<TextDiffBits>,
    b: U,
    s: usize,
    top: usize,
    last: usize,
    id: (self: T) => usize,
  ): void {
    const startRows = this.startRows(s, top, last);
    let v = startRows[0];
    let carriesIn = startRows[1];
    const masks = this.masks;
    for (let i = top; i < last; i++) {
      const e = b[i];
      const mask = masks[this.slot.room[id(e)] % MASKS];
      const old = v;
      const ref: Gc<Ref<u64>> = new Ref<u64>(0n);
      const ref2 = new Ref<[u64, u64, u64, u64]>(v);
      const ref3 = new Ref<u64>(carriesIn);
      const sum = step(ref2, mask, ref3, ref);
      v = ref2.value;
      carriesIn = ref3.value;
      let out = ZEROS;
      for (let w = 0; w < WORDS; w++) out = with4(out, w, at4(old, w) & (at4(mask, w) | wrapU64(~at4(sum, w))));
      this.rows.push([v, out]);
    }
  }

  /**
   * After `forward` gave `Within(distance)`: fills `corridor[0..=distance]` with where minimal paths are after so many
   * edits, and returns the furthest point after `half` edits on the highest (`high`) or lowest of their diagonals.
   */
  trace<T extends number>(
    this: Pinned<TextDiffBits>,
    a: Lasting<T[]>,
    b: Lasting<T[]>,
    half: usize,
    high: boolean,
    corridor: Lasting<Level[]>,
    id: (self: T) => usize,
    eq: (self: T, other: T) => boolean,
  ): [usize, usize] {
    const distance = corridor.length - 1;
    corridor.fill(new Level(/* lo */ 0, /* hi */ 0, /* from */ 0, /* to */ a.length));
    const end = new At(a.length, b.length, distance);
    let lo = end;
    let hi = end;
    let loHalf = end;
    let hiHalf = end;
    const end2 = this.strips.length;
    for (let s = end2 - 1; s >= 0; s--) {
      const x = s * STRIP;
      const columns = subarray(a, x, Math.min(a.length, x + STRIP));
      const stripTop = this.strips.room[s].first * 64;
      this.loadMasks(s, columns, id);
      for (;;) {
        const last = Math.max(lo.x > x ? lo.y : 0, hi.x > x ? hi.y : 0);
        if (last <= stripTop) break;
        const top = topOfBlock(last);
        this.fillRows(b, s, top, last, id);
        const rows = this.rows.all();
        while (lo.x > x && lo.y > top) {
          const i = lo.x - x - 1;
          if (((at4(rows[lo.y - top][0], Math.trunc(i / 64) % WORDS) >> u64(i % 64)) & 1n) !== 0n) {
            const at = lo.edits;
            corridor[at] = corridor[at].withLo(((lo.x | 0) - (lo.y | 0)) | 0);
            corridor[at] = corridor[at].withFrom(Math.max(corridor[at].from, lo.x | 0));
            lo = lo.withEdits(lo.edits - 1);
            lo = lo.withX(lo.x - 1);
            const loAt = lo.edits;
            corridor[loAt] = corridor[loAt].withTo(Math.min(corridor[loAt].to, lo.x | 0));
            if (lo.edits === half) loHalf = lo;
          } else if (eq(a[lo.x - 1], b[lo.y - 1])) {
            lo = lo.withX(lo.x - 1);
            lo = lo.withY(lo.y - 1);
          } else {
            const at = lo.edits;
            corridor[at] = corridor[at].withLo(((lo.x | 0) - (lo.y | 0)) | 0);
            corridor[at] = corridor[at].withFrom(Math.max(corridor[at].from, lo.x | 0));
            lo = lo.withEdits(lo.edits - 1);
            lo = lo.withY(lo.y - 1);
            const loAt = lo.edits;
            corridor[loAt] = corridor[loAt].withTo(Math.min(corridor[loAt].to, lo.x | 0));
            if (lo.edits === half) loHalf = lo;
          }
        }
        while (hi.x > x && hi.y > top) {
          const i = hi.x - x - 1;
          if (((at4(rows[hi.y - top][1], Math.trunc(i / 64) % WORDS) >> u64(i % 64)) & 1n) === 0n) {
            const at = hi.edits;
            corridor[at] = corridor[at].withHi(((hi.x | 0) - (hi.y | 0)) | 0);
            corridor[at] = corridor[at].withFrom(Math.max(corridor[at].from, hi.x | 0));
            hi = hi.withEdits(hi.edits - 1);
            hi = hi.withY(hi.y - 1);
            const hiAt = hi.edits;
            corridor[hiAt] = corridor[hiAt].withTo(Math.min(corridor[hiAt].to, hi.x | 0));
            if (hi.edits === half) hiHalf = hi;
          } else if (eq(a[hi.x - 1], b[hi.y - 1])) {
            hi = hi.withX(hi.x - 1);
            hi = hi.withY(hi.y - 1);
          } else {
            const at = hi.edits;
            corridor[at] = corridor[at].withHi(((hi.x | 0) - (hi.y | 0)) | 0);
            corridor[at] = corridor[at].withFrom(Math.max(corridor[at].from, hi.x | 0));
            hi = hi.withEdits(hi.edits - 1);
            hi = hi.withX(hi.x - 1);
            const hiAt = hi.edits;
            corridor[hiAt] = corridor[hiAt].withTo(Math.min(corridor[hiAt].to, hi.x | 0));
            if (hi.edits === half) hiHalf = hi;
          }
        }
      }
      while (lo.x > x) {
        const at = lo.edits;
        corridor[at] = corridor[at].withLo(((lo.x | 0) - (lo.y | 0)) | 0);
        corridor[at] = corridor[at].withFrom(Math.max(corridor[at].from, lo.x | 0));
        lo = lo.withEdits(lo.edits - 1);
        lo = lo.withX(lo.x - 1);
        const loAt = lo.edits;
        corridor[loAt] = corridor[loAt].withTo(Math.min(corridor[loAt].to, lo.x | 0));
        if (lo.edits === half) loHalf = lo;
      }
      while (hi.x > x) {
        const at = hi.edits;
        corridor[at] = corridor[at].withHi(((hi.x | 0) - (hi.y | 0)) | 0);
        corridor[at] = corridor[at].withFrom(Math.max(corridor[at].from, hi.x | 0));
        hi = hi.withEdits(hi.edits - 1);
        hi = hi.withX(hi.x - 1);
        const hiAt = hi.edits;
        corridor[hiAt] = corridor[hiAt].withTo(Math.min(corridor[hiAt].to, hi.x | 0));
        if ((hi.edits as usize) === half) hiHalf = hi;
      }
    }
    while (lo.y > 0) {
      const at = lo.edits;
      corridor[at] = corridor[at].withLo(((lo.x | 0) - (lo.y | 0)) | 0);
      corridor[at] = corridor[at].withFrom(Math.max(corridor[at].from, lo.x | 0));
      lo = lo.withEdits(lo.edits - 1);
      lo = lo.withY(lo.y - 1);
      const loAt = lo.edits;
      corridor[loAt] = corridor[loAt].withTo(Math.min(corridor[loAt].to, lo.x | 0));
      if (lo.edits === half) loHalf = lo;
    }
    while (hi.y > 0) {
      const at = hi.edits;
      corridor[at] = corridor[at].withHi(((hi.x | 0) - (hi.y | 0)) | 0);
      corridor[at] = corridor[at].withFrom(Math.max(corridor[at].from, hi.x | 0));
      hi = hi.withEdits(hi.edits - 1);
      hi = hi.withY(hi.y - 1);
      const hiAt = hi.edits;
      corridor[hiAt] = corridor[hiAt].withTo(Math.min(corridor[hiAt].to, hi.x | 0));
      if (hi.edits === half) hiHalf = hi;
    }
    const from = high ? hiHalf : loHalf;
    return this.furthest(a, b, from.x, from.y, eq, id);
  }

  /**
   * After `forward` gave `Within(distance)`: fills `corridor[0..=distance]` with where minimal paths are after so many
   * edits, and returns the furthest point after `half` edits on the highest (`high`) or lowest of their diagonals.
   */
  traceU8(this: Pinned<TextDiffBits>, a: Bytes, b: Bytes, half: usize, high: boolean, corridor: Lasting<Level[]>): [usize, usize] {
    const distance = corridor.length - 1;
    corridor.fill(new Level(/* lo */ 0, /* hi */ 0, /* from */ 0, /* to */ a.length | 0));
    const end = new At(a.length, b.length, distance);
    let lo = end;
    let hi = end;
    let loHalf = end;
    let hiHalf = end;
    const end2 = this.strips.length;
    for (let s = end2 - 1; s >= 0; s--) {
      const x = s * STRIP;
      const columns = cut(a, x, Math.min(a.length, x + STRIP));
      const stripTop = this.strips.room[s].first * 64;
      this.loadMasks(s, columns, u8Id);
      for (;;) {
        const last = Math.max(lo.x > x ? lo.y : 0, hi.x > x ? hi.y : 0);
        if (last <= stripTop) break;
        const top = topOfBlock(last);
        this.fillRows(b, s, top, last, u8Id);
        const rows = this.rows.all();
        while (lo.x > x && lo.y > top) {
          const i = lo.x - x - 1;
          if (((at4(rows[lo.y - top][0], Math.trunc(i / 64) % WORDS) >> u64(i % 64)) & 1n) !== 0n) {
            const at = lo.edits;
            corridor[at] = corridor[at].withLo(((lo.x | 0) - (lo.y | 0)) | 0);
            corridor[at] = corridor[at].withFrom(Math.max(corridor[at].from, lo.x | 0));
            lo = lo.withEdits(lo.edits - 1);
            lo = lo.withX(lo.x - 1);
            const loAt = lo.edits;
            corridor[loAt] = corridor[loAt].withTo(Math.min(corridor[loAt].to, lo.x | 0));
            if (lo.edits === half) loHalf = lo;
          } else if (behaviorEq(a[lo.x - 1], b[lo.y - 1])) {
            lo = lo.withX(lo.x - 1);
            lo = lo.withY(lo.y - 1);
          } else {
            const at = lo.edits;
            corridor[at] = corridor[at].withLo(((lo.x | 0) - (lo.y | 0)) | 0);
            corridor[at] = corridor[at].withFrom(Math.max(corridor[at].from, lo.x | 0));
            lo = lo.withEdits(lo.edits - 1);
            lo = lo.withY(lo.y - 1);
            const loAt = lo.edits;
            corridor[loAt] = corridor[loAt].withTo(Math.min(corridor[loAt].to, lo.x | 0));
            if (lo.edits === half) loHalf = lo;
          }
        }
        while (hi.x > x && hi.y > top) {
          const i = hi.x - x - 1;
          if (((at4(rows[hi.y - top][1], Math.trunc(i / 64) % WORDS) >> u64(i % 64)) & 1n) === 0n) {
            const at = hi.edits;
            corridor[at] = corridor[at].withHi(((hi.x | 0) - (hi.y | 0)) | 0);
            corridor[at] = corridor[at].withFrom(Math.max(corridor[at].from, hi.x | 0));
            hi = hi.withEdits(hi.edits - 1);
            hi = hi.withY(hi.y - 1);
            const hiAt = hi.edits;
            corridor[hiAt] = corridor[hiAt].withTo(Math.min(corridor[hiAt].to, hi.x | 0));
            if (hi.edits === half) hiHalf = hi;
          } else if (behaviorEq(a[hi.x - 1], b[hi.y - 1])) {
            hi = hi.withX(hi.x - 1);
            hi = hi.withY(hi.y - 1);
          } else {
            const at = hi.edits;
            corridor[at] = corridor[at].withHi(((hi.x | 0) - (hi.y | 0)) | 0);
            corridor[at] = corridor[at].withFrom(Math.max(corridor[at].from, hi.x | 0));
            hi = hi.withEdits(hi.edits - 1);
            hi = hi.withX(hi.x - 1);
            const hiAt = hi.edits;
            corridor[hiAt] = corridor[hiAt].withTo(Math.min(corridor[hiAt].to, hi.x | 0));
            if (hi.edits === half) hiHalf = hi;
          }
        }
      }
      while (lo.x > x) {
        const at = lo.edits;
        corridor[at] = corridor[at].withLo(((lo.x | 0) - (lo.y | 0)) | 0);
        corridor[at] = corridor[at].withFrom(Math.max(corridor[at].from, lo.x | 0));
        lo = lo.withEdits(lo.edits - 1);
        lo = lo.withX(lo.x - 1);
        const loAt = lo.edits;
        corridor[loAt] = corridor[loAt].withTo(Math.min(corridor[loAt].to, lo.x | 0));
        if (lo.edits === half) loHalf = lo;
      }
      while (hi.x > x) {
        const at = hi.edits;
        corridor[at] = corridor[at].withHi(((hi.x | 0) - (hi.y | 0)) | 0);
        corridor[at] = corridor[at].withFrom(Math.max(corridor[at].from, hi.x | 0));
        hi = hi.withEdits(hi.edits - 1);
        hi = hi.withX(hi.x - 1);
        const hiAt = hi.edits;
        corridor[hiAt] = corridor[hiAt].withTo(Math.min(corridor[hiAt].to, hi.x | 0));
        if (hi.edits === half) hiHalf = hi;
      }
    }
    while (lo.y > 0) {
      const at = lo.edits;
      corridor[at] = corridor[at].withLo(((lo.x | 0) - (lo.y | 0)) | 0);
      corridor[at] = corridor[at].withFrom(Math.max(corridor[at].from, lo.x | 0));
      lo = lo.withEdits(lo.edits - 1);
      lo = lo.withY(lo.y - 1);
      const loAt = lo.edits;
      corridor[loAt] = corridor[loAt].withTo(Math.min(corridor[loAt].to, lo.x | 0));
      if (lo.edits === half) loHalf = lo;
    }
    while (hi.y > 0) {
      const at = hi.edits;
      corridor[at] = corridor[at].withHi(((hi.x | 0) - (hi.y | 0)) | 0);
      corridor[at] = corridor[at].withFrom(Math.max(corridor[at].from, hi.x | 0));
      hi = hi.withEdits(hi.edits - 1);
      hi = hi.withY(hi.y - 1);
      const hiAt = hi.edits;
      corridor[hiAt] = corridor[hiAt].withTo(Math.min(corridor[hiAt].to, hi.x | 0));
      if (hi.edits === half) hiHalf = hi;
    }
    const from = high ? hiHalf : loHalf;
    return this.furthestU8(a, b, from.x, from.y);
  }

  /** The last point on the diagonal of (x, y) that takes no more edits. (x, y) has to be on a minimal path. */
  furthest<T extends number>(
    this: Pinned<TextDiffBits>,
    a: Lasting<T[]>,
    b: Lasting<T[]>,
    x: usize,
    y: usize,
    eq: (self: T, other: T) => boolean,
    id: (self: T) => usize,
  ): [usize, usize] {
    for (;;) {
      const same = ElemCommonPrefix<T>(subarray(a, x), subarray(b, y), eq);
      x += same;
      y += same;
      if (x === a.length || y === b.length) return [x, y];
      const s = Math.trunc(x / STRIP);
      const strip = this.strips.room[s];
      const stripEnd = Math.min(b.length, strip.end * 64);
      if (y < strip.first * 64 || y >= stripEnd) return [x, y];
      const x2 = s * STRIP;
      const columns = subarray(a, x2, Math.min(a.length, x2 + STRIP));
      const top = topOfBlock(y + 1);
      const last = Math.min(stripEnd, top + 64);
      this.loadMasks(s, columns, id);
      this.fillRows(b, s, top, last, id);
      while (x < x2 + columns.length && y < last) {
        const i = x - x2;
        const w = Math.trunc(i / 64) % WORDS;
        const bit = i % 64;
        const across: u64 = (wrapU64(~at4(this.rows.room[y - top][0], w)) >> u64(bit)) & 1n;
        const down: u64 = (at4(this.rows.room[y + 1 - top][1], w) >> u64(bit)) & 1n;
        if (across + down === 0n) return [x, y];
        x++;
        y++;
      }
    }
  }

  /** The last point on the diagonal of (x, y) that takes no more edits. (x, y) has to be on a minimal path. */
  furthestU8(this: Pinned<TextDiffBits>, a: Bytes, b: Bytes, x: usize, y: usize): [usize, usize] {
    for (;;) {
      const same = u8CommonPrefix(cut(a, x), cut(b, y));
      x += same;
      y += same;
      if (x === a.length || y === b.length) return [x, y];
      const s = Math.trunc(x / STRIP);
      const strip = this.strips.room[s];
      const stripEnd = Math.min(b.length, strip.end * 64);
      if (y < strip.first * 64 || y >= stripEnd) return [x, y];
      const x2 = s * STRIP;
      const columns = cut(a, x2, Math.min(a.length, x2 + STRIP));
      const top = topOfBlock(y + 1);
      const last = Math.min(stripEnd, top + 64);
      this.loadMasks(s, columns, u8Id);
      this.fillRows(b, s, top, last, u8Id);
      while (x < x2 + columns.length && y < last) {
        const i = x - x2;
        const w = Math.trunc(i / 64) % WORDS;
        const bit = i % 64;
        const across: u64 = (wrapU64(~at4(this.rows.room[y - top][0], w)) >> u64(bit)) & 1n;
        const down: u64 = (at4(this.rows.room[y + 1 - top][1], w) >> u64(bit)) & 1n;
        if (across + down === 0n) return [x, y];
        x++;
        y++;
      }
    }
  }
}

/** One row. Takes the top bit out of `carries_in` and shifts the carry into `carries_out`. Returns the sums. */
function step(v: Ref<[u64, u64, u64, u64]>, mask: [u64, u64, u64, u64], carriesIn: Ref<u64>, carriesOut: Ref<u64>): [u64, u64, u64, u64] {
  "use inline";
  const w = 0 as usize;
  const at42: u64 = at4(v.value, w) & at4(mask, w);
  const w2 = 1 as usize;
  const at43: u64 = at4(v.value, w2) & at4(mask, w2);
  const w3 = 2 as usize;
  const at44: u64 = at4(v.value, w3) & at4(mask, w3);
  const w4 = 3 as usize;
  const at45: u64 = at4(v.value, w4) & at4(mask, w4);
  let sum = ZEROS;
  // Added to itself as the low half of a wider sum, `carries_in` is shifted and its top bit is carried over.
  const or: [Wide, boolean] = new Wide(at42, 0n)
    .shl(64)
    .or(new Wide(carriesIn.value, 0n))
    .overflowingAdd(new Wide(v.value[0], 0n).shl(64).or(new Wide(carriesIn.value, 0n)));
  const first = or[0];
  let carry = or[1];
  carriesIn.value = first.low;
  sum = [first.high, sum[1], sum[2], sum[3]];
  for (let w = 1; w < WORDS; w++) {
    const [lhs, lhs2] = carryingAddU64([at42, at43, at44, at45][w], at4(v.value, w), carry);
    sum = with4(sum, w, lhs);
    carry = lhs2;
  }
  carriesOut.value = carryingAddU64(carriesOut.value, carriesOut.value, carry)[0];
  for (let w = 0; w < WORDS; w++) v.value = with4(v.value, w, (at4(v.value, w) ^ [at42, at43, at44, at45][w]) | at4(sum, w));
  return sum;
}

/** Up to 64 rows. Returns the carries out. */
function block<T extends number, U extends SliceOf<T>>(
  v: Ref<[u64, u64, u64, u64]>,
  rows: U,
  slot: Lasting<u16[]>,
  masks: Lasting<[u64, u64, u64, u64][]>,
  carriesIn: u64,
  id: (self: T) => usize,
): u64 {
  "use noinline";
  // Looked up first: the second loop has no registers to spare on x64.
  const ofRow = filled(64, masks[0]);
  const count = Math.min(64, rows.length);
  for (let i = 0; i < count; i++) {
    const e = rows[i];
    ofRow[i] = masks[slot[id(e)] % MASKS];
  }
  let row = v.value;
  let out: u64 = 0n;
  const to = rows.length;
  for (let i = 0; i < to; i++) {
    const mask = ofRow[i];
    const ref = new Ref<[u64, u64, u64, u64]>(row);
    const ref2 = new Ref<u64>(carriesIn);
    const ref3 = new Ref<u64>(out);
    step(ref, mask, ref2, ref3);
    row = ref.value;
    carriesIn = ref2.value;
    out = ref3.value;
  }
  v.value = row;
  return wrapU64(out << u64(64 - rows.length));
}

function zerosBefore(v: [u64, u64, u64, u64], column: usize): usize {
  const whole = Math.trunc(column / 64);
  const rest = column % 64;
  const all: Lasting<u64[]> = [v[0], v[1], v[2], v[3]];
  const part: u64 = whole < 4 ? wrapU64(~all[whole]) & wrapU64(~wrapU64(0xffffffffffffffffn << u64(rest))) : 0n;
  const all2: Lasting<u64[]> = [v[0], v[1], v[2], v[3]];
  let sum: u32 = 0;
  for (let i = 0; i < whole; i++) sum += countZerosU64(all2[i]);
  return (sum + popcount64(part)) >>> 0;
}

/** A length whose end `Bits::reach` cannot get to within `budget`: a row takes `WORDS` words, and a strip at least one block. */
export function outOfReach(budget: usize): usize {
  "use inline";
  return Math.trunc(budget / Math.min(WORDS, 1 + SETUP_BLOCKS)) + 1;
}

/** How many rows are above the block that has row `b[y - 1]`. */
function topOfBlock(y: usize): usize {
  "use inline";
  return Math.trunc((y - 1) / 64) * 64;
}

/** Where minimal paths are after some number of edits. */
export class Level implements Value {
  constructor(
    /** The lowest and the highest diagonal x - y. */
    readonly lo: i32,
    readonly hi: i32,
    /** If `lo == hi`, all of them go through every x of `from..=to`, which may be empty. */
    readonly from: i32,
    readonly to: i32,
  ) {}

  withLo(value: i32): Level {
    "use inline";
    return new Level(/* lo */ value, this.hi, this.from, this.to);
  }

  withFrom(value: i32): Level {
    "use inline";
    return new Level(this.lo, this.hi, /* from */ value, this.to);
  }

  withTo(value: i32): Level {
    "use inline";
    return new Level(this.lo, this.hi, this.from, /* to */ value);
  }

  withHi(value: i32): Level {
    "use inline";
    return new Level(this.lo, /* hi */ value, this.from, this.to);
  }

  static default(): Level {
    return new Level(/* lo */ 0, /* hi */ 0, /* from */ 0, /* to */ 0);
  }

  isShared(): boolean {
    "use inline";
    return this.lo === this.hi && this.from <= this.to;
  }
}

/** A place on a minimal path and the edits up to it. */
class At implements Value {
  constructor(
    readonly x: usize,
    readonly y: usize,
    readonly edits: usize,
  ) {}

  withEdits(value: usize): At {
    "use inline";
    return new At(this.x, this.y, value);
  }

  withX(value: usize): At {
    "use inline";
    return new At(value, this.y, this.edits);
  }

  withY(value: usize): At {
    "use inline";
    return new At(this.x, value, this.edits);
  }
}
