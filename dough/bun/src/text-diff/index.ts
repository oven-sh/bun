"use on demand";
import { sameHead, sameTail } from "../../rust/alike.ts";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, cut, endsWithText, isAsciiAlphanumeric, isAsciiBlank, isSame, startsWith, startsWithText } from "../../rust/bytes.ts";
import { Ref, orderOf, wrappingSub } from "../../rust/core.ts";
import { isAsciiControl, numberMin, usizeOfFloat } from "../../rust/formatting.ts";
import { absDiff, absI32, divCeil, isqrtUsize, nextPowerOfTwo, usizeOfInt } from "../../rust/integers.ts";
import { allFrom, at2, at4, either, positionFrom, with4 } from "../../rust/lists.ts";
import { type Aim, Ptr, aim, aimed } from "../../rust/pointers.ts";
import { saturatingMulUsize } from "../../rust/rare.ts";
import { type SliceOf, Vec, type VecLike, filled, isSameList, partitionPoint, pinned, roomy, vecOf } from "../../rust/vec.ts";
import { bitOf, int, subarray, u64 } from "dough";
import { immutableCountChar, immutableLastIndexOfChar, indexOf, indexOfCharUsize } from "../bun-core/string/immutable.ts";
import { architectureEq, atomEq, behaviorEq, boxU8sEqPartialEq, u64AndEitherWidthCmpOrd2, u64AndU8sCmpOrd2 } from "../common/answers.ts";
import { OfU162, OfU8 } from "../common/manuals.ts";
import { ThrownUsizeAndUsize } from "../common/records.ts";
import { type Cow, CowKind, cowDeref } from "../model/alloc/borrow.ts";
import { BTreeMap, Entry, EntryU64AndEitherWidthU32, placeOf } from "../model/alloc/collections/btree/map.ts";
import { OfU32 } from "../sema/atom.ts";
import { Level, type Pass, PassKind, STRIP, TextDiffBits, WORDS, outOfReach } from "./bits.ts";
import type { EitherWidth } from "./tokens.ts";
import { hash as wyhashHash } from "../wyhash/index.ts";

class ToBitsOfMyersScratch extends Ptr<Pinned<TextDiffBits> | null> {
  constructor(private readonly it: Pinned<MyersScratch>) {
    super();
  }

  get(): Pinned<TextDiffBits> | null {
    return this.it.bits;
  }

  set(x: Pinned<TextDiffBits> | null): void {
    this.it.bits = x;
  }
}

function u16ANCHORED(): false {
  return false;
}

export function u16Id(self: u16): usize {
  return self;
}

export function u16IDS(): usize | null {
  return U16_IDS;
}

function u32ANCHORED(): boolean {
  return ANCHORED;
}

export function u32Id(self: u32): usize {
  return self;
}

export function u32IDS(): usize | null {
  return IDS_U32;
}

function u8ANCHORED(): false {
  return false;
}

export function u8Id(self: u8): usize {
  return self;
}

function u8IDS(): usize | null {
  return U8_IDS;
}

function keyHash<T extends Key>(self: T): u64 {
  "use inline";
  if (self instanceof Uint8Array) return hash(self);
  return self.hash();
}

export type Key = Bytes | EitherWidth;

/**
 * `a[a_lo..a_hi]` was replaced by `b[b_lo..b_hi]`. Either range may be empty
 * (pure insertion / pure deletion) but not both. A list of hunks is sorted,
 * non-overlapping, and everything between consecutive hunks is equal.
 */
export class Hunk implements Value {
  constructor(
    readonly aLo: usize,
    readonly aHi: usize,
    readonly bLo: usize,
    readonly bHi: usize,
  ) {}

  withAHi(value: usize): Hunk {
    "use inline";
    return new Hunk(this.aLo, /* aHi */ value, this.bLo, this.bHi);
  }

  withBHi(value: usize): Hunk {
    "use inline";
    return new Hunk(this.aLo, this.aHi, this.bLo, /* bHi */ value);
  }

  withALo(value: usize): Hunk {
    "use inline";
    return new Hunk(/* aLo */ value, this.aHi, this.bLo, this.bHi);
  }

  withBLo(value: usize): Hunk {
    "use inline";
    return new Hunk(this.aLo, this.aHi, /* bLo */ value, this.bHi);
  }

  deleted(): usize {
    return this.aHi - this.aLo;
  }

  inserted(): usize {
    return this.bHi - this.bLo;
  }

  isSingleEdit(): boolean {
    "use inline";
    return this.deleted() === 0 || this.inserted() === 0;
  }

  touches(next: Hunk): boolean {
    "use inline";
    return this.aHi === next.aLo && this.bHi === next.bLo;
  }
}

/** How many ids there are, if the type says so. */
const IDS_U32: usize | null = null;

function ElemIsNewline(self: u16): boolean {
  return false;
}

/**
 * The first place of `needle` in `hay`. What the search costs is taken from `budget`; with none left it finds
 * nothing.
 */
function ElemFind<Self>(
  hay: Lasting<Self[]>,
  needle: Lasting<Self[]>,
  budget: Ref<int>,
  eq: (self: Self, other: Self) => boolean,
): usize | null {
  if (needle.length === 0) return null;
  const first = needle[0];
  const rest = subarray(needle, 1);
  if (hay.length < needle.length) return null;
  const last = hay.length - needle.length;
  let at: usize = 0;
  while (at <= last && budget.value > 0) {
    budget.value--;
    if (eq(hay[at], first)) {
      const same = ElemCommonPrefix<Self>(subarray(hay, at + 1), rest, eq);
      budget.value -= same + 1;
      if (same === rest.length) return at;
    }
    at++;
  }
  return null;
}

export function ElemCommonPrefix<Self>(a: Lasting<Self[]>, b: Lasting<Self[]>, eq: (self: Self, other: Self) => boolean): usize {
  "use inline";
  const n = Math.min(a.length, b.length);
  let i: usize = 0;
  while (i < n && eq(a[i], b[i])) i++;
  return i;
}

export function ElemCommonSuffix<Self>(a: Lasting<Self[]>, b: Lasting<Self[]>, eq: (self: Self, other: Self) => boolean): usize {
  const n = Math.min(a.length, b.length);
  let i: usize = 0;
  while (i < n && eq(a[a.length - 1 - i], b[b.length - 1 - i])) i++;
  return i;
}

/** How much of a needle is looked for first. `MemMemPickAnchors` (highway_strings.cpp) reads a longer one three times. */
const NEEDLE_START: usize = 16;

function indexOfByStart(hay: Bytes, needle: Bytes): usize | null {
  // In a far longer `hay`, the rare bytes that `index_of` picks from the whole needle save more than they cost.
  // 4, because `half_match_around` looks for a quarter of the longer side.
  if (needle.length <= NEEDLE_START || 0 + Math.trunc(hay.length / 4) > needle.length) return indexOf(hay, needle);
  const start = cut(needle, 0, NEEDLE_START);
  const rest = cut(needle, NEEDLE_START);
  if (hay.length < rest.length) return null;
  const starts = cut(hay, 0, hay.length - rest.length);
  let from: usize = 0;
  // Each try can read all of `rest`: without a limit this is quadratic if `start` is everywhere.
  for (let i = 0; i < 8; i++) {
    const index = indexOf(cut(starts, from), start);
    if (index === null) return null;
    const at = from + index;
    if (startsWith(cut(hay, at + start.length), rest)) return at;
    from = at + 1;
  }
  const index = indexOf(cut(hay, from), needle);
  if (index === null) return null;
  return from + index;
}

const ANCHORED: boolean = true;
const U16_IDS: usize | null = 0x10000;

function u16ContinuesCharacter(self: u16): boolean {
  return (self & 64512) === 56320;
}

const U8_IDS: usize | null = 0x100;

function u8IsNewline(self: u8): boolean {
  return self === 10;
}

function u8ContinuesCharacter(self: u8): boolean {
  return (self & 192) === 128;
}

function u8Find(hay: Bytes, needle: Bytes, budget: Ref<int>): usize | null {
  "use inline";
  if (budget.value <= 0) return null;
  const found = indexOfByStart(hay, needle);
  budget.value -= found !== null ? found + needle.length : hay.length;
  return found;
}

export function u8CommonPrefix(a: Bytes, b: Bytes): usize {
  return sameHead(a, b);
}

export function u8CommonSuffix(a: Bytes, b: Bytes): usize {
  return sameTail(a, b);
}

const NONE: i32 = -0x40000000;

class Sides<T_, U> implements Value {
  constructor(
    readonly long: U,
    readonly short: U,
  ) {}
}

const enum SplitKind {
  /** A point on an optimal path, and the edit distance. */
  Exact,
  /**
   * Out of depth: best forward point and best reverse point (either may
   * coincide with a corner, in which case it is useless).
   */
  Greedy,
}
type Split =
  | { readonly kind: SplitKind.Exact; readonly first: [usize, usize]; readonly second: usize }
  | { readonly kind: SplitKind.Greedy; readonly first: [usize, usize]; readonly second: [usize, usize] };

/**
 * How hard each box is searched. All limits count Myers "steps" (one
 * diagonal advanced by one edit), so behaviour is deterministic.
 */
class Policy implements Value {
  constructor(
    /**
     * Depth of the first, cheap exact attempt in every box. Edit distances up
     * to about twice this are always solved exactly.
     */
    readonly probe: usize,
    /**
     * The second, exhaustive attempt may spend about `exhaustive_per_elem`
     * steps per element of the box, but no more than `exhaustive_quota`
     * steps' worth of depth·size in total and never deeper than
     * `exhaustive_max` — i.e. depth = min(max, √(per_elem·n), quota / n).
     * The last term is what a fixed time limit on an O(ND) search amounts to.
     */
    readonly exhaustiveMax: usize,
    readonly exhaustivePerElem: usize,
    readonly exhaustiveQuota: usize,
    /**
     * Total steps for the whole diff, as `middle` would take them; once spent, unsolved boxes
     * are emitted as wholesale replacements. Also the start of `Myers::drop_left`.
     */
    readonly work: usize,
    /**
     * Not 0: before a box is searched it is cut as fast-diff cuts it (see
     * `CharDiff::diff_as_fast_diff`), which may spend this many steps per
     * element of the whole input, and `HALF_MATCH_FLOOR` more.
     */
    readonly halfMatch: usize,
  ) {}

  exhaustiveDepth(n: usize): usize {
    "use inline";
    return Math.min(
      Math.min(this.exhaustiveMax, isqrtUsize(saturatingMulUsize(n, this.exhaustivePerElem))),
      0 + Math.trunc(this.exhaustiveQuota / Math.max(n, 1)),
    );
  }
}

class Myers<T_ extends number, OfT, U extends SliceOf<T_>, V extends VecLike<T_>> implements Value {
  constructor(
    readonly a: U,
    readonly b: U,
    readonly vf: Pinned<Vec<i32>>,
    readonly vb: Pinned<Vec<i32>>,
    public stack: Pinned<Vec<Job>>,
    readonly bits: Aim<Pinned<TextDiffBits> | null>,
    /**
     * Where minimal paths of the boxes that `bits` solved are; see `Job::levels`.
     * In coordinates of the whole of `a` and `b`.
     */
    readonly corridor: Pinned<Vec<Level>>,
    /** Whether `bits` has room for every id of `a` and `b`. */
    public bitsFit: boolean,
    /** Scratch for the ends of a box's two sides, back to front. */
    readonly reversed: Inline<Lasting<Pinned<V>[]>, 2>,
    /**
     * Elements of `a` per edit between the corners and the points where `middle` last gave up. Only chooses between
     * `reach` and `middle`.
     */
    public pace: usize | null,
    readonly policy: Policy,
    /** Steps left out of `policy.work`. */
    public workLeft: int,
    /** Steps left for `policy.half_match`. */
    public halfLeft: int,
    /**
     * Elements of reverse progress that cuts at the forward point may still throw away. The next box compares them
     * again, and `work_left` does not count that.
     */
    public dropLeft: int,
    /**
     * Scratch for the unique-token anchor split; sized by the largest id
     * and only allocated if some box ever needs it.
     */
    public anchors: Pinned<Anchors> | null,
    readonly ofT: OfT,
  ) {}

  static new<T_ extends number, OfT>(
    a: Lasting<T_[]>,
    b: Lasting<T_[]>,
    sc: Pinned<MyersScratch>,
    policy: Policy,
    ofT: OfT,
  ): Myers<T_, OfT, Lasting<T_[]>, Vec<T_>> {
    const { vf, vb, stack, corridor } = sc;
    const vec = pinned(new Vec<T_>());
    const vec2 = pinned(new Vec<T_>());
    const work = policy.work;
    let x: int;
    if (policy.halfMatch === 0) {
      x = 0;
    } else {
      const perElement = policy.halfMatch;
      x = perElement * (a.length + b.length) + HALF_MATCH_FLOOR;
    }
    return new Myers<T_, OfT, Lasting<T_[]>, Vec<T_>>(
      a,
      b,
      vf,
      vb,
      stack,
      new ToBitsOfMyersScratch(sc),
      corridor,
      /* bitsFit */ false,
      /* reversed */ [vec, vec2],
      /* pace */ null,
      policy,
      work,
      /* halfLeft */ x,
      /* dropLeft */ policy.work,
      /* anchors */ null,
      ofT,
    );
  }

  static newU8(a: Bytes, b: Bytes, sc: Pinned<MyersScratch>, policy: Policy): Myers<u8, typeof OfU8, Bytes, Buf> {
    const { vf, vb, stack, corridor } = sc;
    const buf = pinned(new Buf());
    const buf2 = pinned(new Buf());
    const work = policy.work;
    let x: int;
    if (policy.halfMatch === 0) {
      x = 0;
    } else {
      const perElement = policy.halfMatch;
      x = perElement * (a.length + b.length) + HALF_MATCH_FLOOR;
    }
    return new Myers<u8, typeof OfU8, Bytes, Buf>(
      a,
      b,
      vf,
      vb,
      stack,
      new ToBitsOfMyersScratch(sc),
      corridor,
      /* bitsFit */ false,
      /* reversed */ [buf, buf2],
      /* pace */ null,
      policy,
      work,
      /* halfLeft */ x,
      /* dropLeft */ policy.work,
      /* anchors */ null,
      /* ofT */ OfU8,
    );
  }

  /**
   * Marks every element of `a[a_rng]` / `b[b_rng]` that is not part of a
   * longest common subsequence as changed.
   *
   * Each box gets a cheap exact attempt first. If that runs out of depth
   * the exact search is retried with as much depth as the box size
   * justifies; failing that (or if the box is too big to justify any), a
   * box with a strong skeleton of unique, in-order common lines is cut at
   * those; and only then is it cut greedily at the point of furthest
   * progress. `search` charges these attempts and finds what they would
   * find, but need not make them.
   */
  run(
    this: Pinned<Myers<u16, typeof OfU162, Lasting<u16[]>, Vec<u16>>>,
    aRng: [usize, usize],
    bRng: [usize, usize],
    changedA: Lasting<boolean[]>,
    changedB: Lasting<boolean[]>,
  ): void {
    const stack = pinned(this.stack.taken());
    stack.length = 0;
    stack.push(Job.new([aRng[0], bRng[0]], [aRng[1], bRng[1]], this.policy.probe, true, 0));
    while (stack.length > 0) {
      const job = stack.pop();
      const { alo, ahi, blo, bhi } = job;
      let bx: usize = alo;
      let ahi2: usize = ahi;
      let blo2: usize = blo;
      let bhi2: usize = bhi;
      const { probe, least, keep } = job;
      const jobLevels = job.levels;
      const levels: [usize, usize] | null = jobLevels !== null ? [jobLevels[0], jobLevels[1]] : null;
      const exhaustive = job.exhaustive;
      this.corridor.truncate(keep);
      const p = ElemCommonPrefix<u16>(subarray(this.a, bx, ahi2), subarray(this.b, blo2, bhi2), architectureEq);
      bx += p;
      blo2 += p;
      const s = ElemCommonSuffix<u16>(subarray(this.a, bx, ahi2), subarray(this.b, blo2, bhi2), architectureEq);
      ahi2 -= s;
      bhi2 -= s;
      if (bx === ahi2) {
        changedB.fill(true, blo2, bhi2);
        continue;
      }
      if (blo2 === bhi2) {
        changedA.fill(true, bx, ahi2);
        continue;
      }
      if (ahi2 - bx === 1) {
        const item = this.a[bx];
        changedB.fill(true, blo2, bhi2);
        const all = this.b;
        const j = positionFrom(blo2, bhi2, i => architectureEq(all[i], item));
        if (j !== null) changedB[blo2 + j] = false;
        else changedA[bx] = true;
        continue;
      }
      if (bhi2 - blo2 === 1) {
        const item = this.b[blo2];
        changedA.fill(true, bx, ahi2);
        const all = this.a;
        const i = positionFrom(bx, ahi2, i => architectureEq(all[i], item));
        if (i !== null) changedA[bx + i] = false;
        else changedB[blo2] = true;
        continue;
      }
      if (this.policy.halfMatch > 0) {
        const to = ahi2;
        const a = subarray(this.a, bx, to);
        const b = subarray(this.b, blo2, bhi2);
        if (a.length > b.length) {
          const ref = new Ref<int>(this.halfLeft);
          const at = ElemFind<u16>(a, b, ref, architectureEq);
          this.halfLeft = ref.value;
          if (at !== null) {
            const to = bx + at;
            changedA.fill(true, bx, to);
            const from3 = bx + at + b.length;
            changedA.fill(true, from3, ahi2);
            continue;
          }
        } else {
          const ref = new Ref<int>(this.halfLeft);
          const at = ElemFind<u16>(b, a, ref, architectureEq);
          this.halfLeft = ref.value;
          if (at !== null) {
            const to = blo2 + at;
            changedB.fill(true, blo2, to);
            const from3 = blo2 + at + a.length;
            changedB.fill(true, from3, bhi2);
            continue;
          }
        }
        const ref = new Ref<int>(this.halfLeft);
        const result = halfMatch<u16>(a, b, ref, architectureEq);
        this.halfLeft = ref.value;
        if (result !== null) {
          const [inA, inB] = result;
          const before = bx + inA[0];
          const before2 = blo2 + inB[0];
          const after = bx + inA[1];
          const after2 = blo2 + inB[1];
          stack.push(Job.new([bx, blo2], [before, before2], probe, exhaustive, keep));
          stack.push(Job.new([after, after2], [ahi2, bhi2], probe, exhaustive, keep));
          continue;
        }
      }
      if (this.workLeft <= 0) {
        changedA.fill(true, bx, ahi2);
        changedB.fill(true, blo2, bhi2);
        continue;
      }
      const search = this.search([bx, ahi2, blo2, bhi2], levels, least, probe, exhaustive);
      let depth: usize;
      let fronts: [[usize, usize], [usize, usize]] | null;
      switch (search.kind) {
        case FoundKind.Split: {
          const at = search.first;
          const levels = search.second;
          if (!(at[0] === bx && at[1] === blo2) && !(at[0] === ahi2 && at[1] === bhi2)) {
            const keep = this.corridor.length;
            let halves: [Job, Job] = [Job.new([bx, blo2], at, probe, exhaustive, keep), Job.new(at, [ahi2, bhi2], probe, exhaustive, keep)];
            if (levels !== null) {
              const [first, last] = levels;
              const half = first + divCeil(last - first, 2);
              halves = [halves[0].withLevels([first >>> 0, half >>> 0]), halves[1]];
              halves = [halves[0], halves[1].withLevels([half >>> 0, last >>> 0])];
            }
            stack.add([halves[0], halves[1]]);
            continue;
          }
          const searchAt = search.first;
          depth = 0;
          fronts = [searchAt, searchAt];
          break;
        }
        case FoundKind.TooFar: {
          const searchDepth = search.first;
          const searchFronts = search.second;
          depth = searchDepth;
          fronts = searchFronts;
          break;
        }
      }
      // Not below a greedy cut: the region is already approximate, and
      // re-scanning every sub-box would be quadratic.
      if (u16ANCHORED() && exhaustive && this.splitAtAnchors(bx, ahi2, blo2, bhi2, stack)) continue;
      const fronts2: [[usize, usize], [usize, usize]] = fronts ?? this.fronts([bx, ahi2, blo2, bhi2], depth);
      const [f, r] = fronts2;
      this.pace = bunTextDiffPace([bx, ahi2, blo2, bhi2], depth, [f, r]);
      // Cut at whichever of the two points lie strictly inside the box
      // (both, if the forward one precedes the reverse one). If they cross:
      // the forward one until `drop_left` is spent, then the one that got further.
      let cuts: [[usize, usize], [usize, usize], [usize, usize], [usize, usize]] = [
        [bx, blo2],
        [bx, blo2],
        [bx, blo2],
        [bx, blo2],
      ];
      let end: usize = 1;
      const inOrder = f[0] <= r[0] && f[1] <= r[1] && !(f[0] === r[0] && f[1] === r[1]);
      const forward = f[0] - bx + (f[1] - blo2);
      const reverse = ahi2 - r[0] + (bhi2 - r[1]);
      if (!(f[0] === bx && f[1] === blo2) && !(f[0] === ahi2 && f[1] === bhi2) && (inOrder || this.dropLeft > 0 || forward >= reverse)) {
        cuts = with4(cuts, end, f);
        end++;
        if (!inOrder) this.dropLeft -= reverse;
      }
      if (!(r[0] === bx && r[1] === blo2) && !(r[0] === ahi2 && r[1] === bhi2) && (end === 1 || inOrder)) {
        cuts = with4(cuts, end, r);
        end++;
      }
      if (end === 1) {
        changedA.fill(true, bx, ahi2);
        changedB.fill(true, blo2, bhi2);
        continue;
      }
      cuts = with4(cuts, end, [ahi2, bhi2]);
      const probe2 = Math.max(Math.trunc(probe / 2), MIN_DISTANCE);
      for (let c = 0; c < end; c++) {
        let job = Job.new(at4(cuts, c), at4(cuts, c + 1), probe2, false, keep);
        // An outer part has at least `depth` edits: a greedy point is exactly that far from its corner, or
        // the search would have got further, and further from the other, as the box has over 2 * depth.
        if (c === 0 || c + 1 === end) job = job.withLeast(depth >>> 0);
        stack.push(job);
      }
    }
    this.stack.become(stack);
  }

  /**
   * Marks every element of `a[a_rng]` / `b[b_rng]` that is not part of a
   * longest common subsequence as changed.
   *
   * Each box gets a cheap exact attempt first. If that runs out of depth
   * the exact search is retried with as much depth as the box size
   * justifies; failing that (or if the box is too big to justify any), a
   * box with a strong skeleton of unique, in-order common lines is cut at
   * those; and only then is it cut greedily at the point of furthest
   * progress. `search` charges these attempts and finds what they would
   * find, but need not make them.
   */
  runU32(
    this: Pinned<Myers<u32, typeof OfU32, Lasting<u32[]>, Vec<u32>>>,
    aRng: [usize, usize],
    bRng: [usize, usize],
    changedA: Lasting<boolean[]>,
    changedB: Lasting<boolean[]>,
  ): void {
    const stack = pinned(this.stack.taken());
    stack.length = 0;
    stack.push(Job.new([aRng[0], bRng[0]], [aRng[1], bRng[1]], this.policy.probe, true, 0));
    while (stack.length > 0) {
      const job = stack.pop();
      const { alo, ahi, blo, bhi } = job;
      let bx: usize = alo;
      let ahi2: usize = ahi;
      let blo2: usize = blo;
      let bhi2: usize = bhi;
      const { probe, least, keep } = job;
      const jobLevels = job.levels;
      const levels: [usize, usize] | null = jobLevels !== null ? [jobLevels[0], jobLevels[1]] : null;
      const exhaustive = job.exhaustive;
      this.corridor.truncate(keep);
      const p = ElemCommonPrefix<u32>(subarray(this.a, bx, ahi2), subarray(this.b, blo2, bhi2), atomEq);
      bx += p;
      blo2 += p;
      const s = ElemCommonSuffix<u32>(subarray(this.a, bx, ahi2), subarray(this.b, blo2, bhi2), atomEq);
      ahi2 -= s;
      bhi2 -= s;
      if (bx === ahi2) {
        changedB.fill(true, blo2, bhi2);
        continue;
      }
      if (blo2 === bhi2) {
        changedA.fill(true, bx, ahi2);
        continue;
      }
      if (ahi2 - bx === 1) {
        const item = this.a[bx];
        changedB.fill(true, blo2, bhi2);
        const all = this.b;
        const j = positionFrom(blo2, bhi2, i => atomEq(all[i], item));
        if (j !== null) changedB[blo2 + j] = false;
        else changedA[bx] = true;
        continue;
      }
      if (bhi2 - blo2 === 1) {
        const item = this.b[blo2];
        changedA.fill(true, bx, ahi2);
        const all = this.a;
        const i = positionFrom(bx, ahi2, i => atomEq(all[i], item));
        if (i !== null) changedA[bx + i] = false;
        else changedB[blo2] = true;
        continue;
      }
      if (this.policy.halfMatch > 0) {
        const to = ahi2;
        const a = subarray(this.a, bx, to);
        const b = subarray(this.b, blo2, bhi2);
        if (a.length > b.length) {
          const ref = new Ref<int>(this.halfLeft);
          const at = ElemFind<u32>(a, b, ref, atomEq);
          this.halfLeft = ref.value;
          if (at !== null) {
            const to = bx + at;
            changedA.fill(true, bx, to);
            const from3 = bx + at + b.length;
            changedA.fill(true, from3, ahi2);
            continue;
          }
        } else {
          const ref = new Ref<int>(this.halfLeft);
          const at = ElemFind<u32>(b, a, ref, atomEq);
          this.halfLeft = ref.value;
          if (at !== null) {
            const to = blo2 + at;
            changedB.fill(true, blo2, to);
            const from3 = blo2 + at + a.length;
            changedB.fill(true, from3, bhi2);
            continue;
          }
        }
        const ref = new Ref<int>(this.halfLeft);
        const result = halfMatch<u32>(a, b, ref, atomEq);
        this.halfLeft = ref.value;
        if (result !== null) {
          const [inA, inB] = result;
          const before = bx + inA[0];
          const before2 = blo2 + inB[0];
          const after = bx + inA[1];
          const after2 = blo2 + inB[1];
          stack.push(Job.new([bx, blo2], [before, before2], probe, exhaustive, keep));
          stack.push(Job.new([after, after2], [ahi2, bhi2], probe, exhaustive, keep));
          continue;
        }
      }
      if (this.workLeft <= 0) {
        changedA.fill(true, bx, ahi2);
        changedB.fill(true, blo2, bhi2);
        continue;
      }
      const searchU32 = this.searchU32([bx, ahi2, blo2, bhi2], levels, least, probe, exhaustive);
      let depth: usize;
      let fronts: [[usize, usize], [usize, usize]] | null;
      switch (searchU32.kind) {
        case FoundKind.Split: {
          const at = searchU32.first;
          const levels = searchU32.second;
          if (!(at[0] === bx && at[1] === blo2) && !(at[0] === ahi2 && at[1] === bhi2)) {
            const keep = this.corridor.length;
            let halves: [Job, Job] = [Job.new([bx, blo2], at, probe, exhaustive, keep), Job.new(at, [ahi2, bhi2], probe, exhaustive, keep)];
            if (levels !== null) {
              const [first, last] = levels;
              const half = first + divCeil(last - first, 2);
              halves = [halves[0].withLevels([first >>> 0, half >>> 0]), halves[1]];
              halves = [halves[0], halves[1].withLevels([half >>> 0, last >>> 0])];
            }
            stack.add([halves[0], halves[1]]);
            continue;
          }
          const at2 = searchU32.first;
          depth = 0;
          fronts = [at2, at2];
          break;
        }
        case FoundKind.TooFar: {
          const depth2 = searchU32.first;
          const fronts2 = searchU32.second;
          depth = depth2;
          fronts = fronts2;
          break;
        }
      }
      // Not below a greedy cut: the region is already approximate, and
      // re-scanning every sub-box would be quadratic.
      if (u32ANCHORED() && exhaustive && this.splitAtAnchors(bx, ahi2, blo2, bhi2, stack)) continue;
      const frontsU32: [[usize, usize], [usize, usize]] = fronts ?? this.frontsU32([bx, ahi2, blo2, bhi2], depth);
      const [f, r] = frontsU32;
      this.pace = bunTextDiffPace([bx, ahi2, blo2, bhi2], depth, [f, r]);
      // Cut at whichever of the two points lie strictly inside the box
      // (both, if the forward one precedes the reverse one). If they cross:
      // the forward one until `drop_left` is spent, then the one that got further.
      let cuts: [[usize, usize], [usize, usize], [usize, usize], [usize, usize]] = [
        [bx, blo2],
        [bx, blo2],
        [bx, blo2],
        [bx, blo2],
      ];
      let end: usize = 1;
      const inOrder = f[0] <= r[0] && f[1] <= r[1] && !(f[0] === r[0] && f[1] === r[1]);
      const forward = f[0] - bx + (f[1] - blo2);
      const reverse = ahi2 - r[0] + (bhi2 - r[1]);
      if (!(f[0] === bx && f[1] === blo2) && !(f[0] === ahi2 && f[1] === bhi2) && (inOrder || this.dropLeft > 0 || forward >= reverse)) {
        cuts = with4(cuts, end, f);
        end++;
        if (!inOrder) this.dropLeft -= reverse;
      }
      if (!(r[0] === bx && r[1] === blo2) && !(r[0] === ahi2 && r[1] === bhi2) && (end === 1 || inOrder)) {
        cuts = with4(cuts, end, r);
        end++;
      }
      if (end === 1) {
        changedA.fill(true, bx, ahi2);
        changedB.fill(true, blo2, bhi2);
        continue;
      }
      cuts = with4(cuts, end, [ahi2, bhi2]);
      const probe2 = Math.max(Math.trunc(probe / 2), MIN_DISTANCE);
      for (let c = 0; c < end; c++) {
        let job = Job.new(at4(cuts, c), at4(cuts, c + 1), probe2, false, keep);
        // An outer part has at least `depth` edits: a greedy point is exactly that far from its corner, or
        // the search would have got further, and further from the other, as the box has over 2 * depth.
        if (c === 0 || c + 1 === end) job = job.withLeast(depth >>> 0);
        stack.push(job);
      }
    }
    this.stack.become(stack);
  }

  /**
   * Marks every element of `a[a_rng]` / `b[b_rng]` that is not part of a
   * longest common subsequence as changed.
   *
   * Each box gets a cheap exact attempt first. If that runs out of depth
   * the exact search is retried with as much depth as the box size
   * justifies; failing that (or if the box is too big to justify any), a
   * box with a strong skeleton of unique, in-order common lines is cut at
   * those; and only then is it cut greedily at the point of furthest
   * progress. `search` charges these attempts and finds what they would
   * find, but need not make them.
   */
  runU8(
    this: Pinned<Myers<u8, OfT, Bytes, Buf>>,
    aRng: [usize, usize],
    bRng: [usize, usize],
    changedA: Lasting<boolean[]>,
    changedB: Lasting<boolean[]>,
  ): void {
    const stack = pinned(this.stack.taken());
    stack.length = 0;
    stack.push(Job.new([aRng[0], bRng[0]], [aRng[1], bRng[1]], this.policy.probe, true, 0));
    while (stack.length > 0) {
      const job = stack.pop();
      const { alo, ahi, blo, bhi } = job;
      let bx: usize = alo;
      let ahi2: usize = ahi;
      let blo2: usize = blo;
      let bhi2: usize = bhi;
      const { probe, least, keep } = job;
      const jobLevels = job.levels;
      const levels: [usize, usize] | null = jobLevels !== null ? [jobLevels[0], jobLevels[1]] : null;
      const exhaustive = job.exhaustive;
      this.corridor.truncate(keep);
      const p = u8CommonPrefix(cut(this.a, bx, ahi2), cut(this.b, blo2, bhi2));
      bx += p;
      blo2 += p;
      const s = u8CommonSuffix(cut(this.a, bx, ahi2), cut(this.b, blo2, bhi2));
      ahi2 -= s;
      bhi2 -= s;
      if (bx === ahi2) {
        changedB.fill(true, blo2, bhi2);
        continue;
      }
      if (blo2 === bhi2) {
        changedA.fill(true, bx, ahi2);
        continue;
      }
      if (ahi2 - bx === 1) {
        const item = this.a[bx];
        changedB.fill(true, blo2, bhi2);
        const all = this.b;
        const j = positionFrom(blo2, bhi2, i => behaviorEq(all[i], item));
        if (j !== null) changedB[blo2 + j] = false;
        else changedA[bx] = true;
        continue;
      }
      if (bhi2 - blo2 === 1) {
        const item = this.b[blo2];
        changedA.fill(true, bx, ahi2);
        const all = this.a;
        const i = positionFrom(bx, ahi2, i => behaviorEq(all[i], item));
        if (i !== null) changedA[bx + i] = false;
        else changedB[blo2] = true;
        continue;
      }
      if (this.policy.halfMatch > 0) {
        const a = cut(this.a, bx, ahi2);
        const b = cut(this.b, blo2, bhi2);
        if (a.length > b.length) {
          const ref = new Ref<int>(this.halfLeft);
          const at = u8Find(a, b, ref);
          this.halfLeft = ref.value;
          if (at !== null) {
            const to = bx + at;
            changedA.fill(true, bx, to);
            const from2 = bx + at + b.length;
            changedA.fill(true, from2, ahi2);
            continue;
          }
        } else {
          const ref = new Ref<int>(this.halfLeft);
          const at = u8Find(b, a, ref);
          this.halfLeft = ref.value;
          if (at !== null) {
            const to = blo2 + at;
            changedB.fill(true, blo2, to);
            const from2 = blo2 + at + a.length;
            changedB.fill(true, from2, bhi2);
            continue;
          }
        }
        const ref = new Ref<int>(this.halfLeft);
        const result = halfMatch_U8(a, b, ref);
        this.halfLeft = ref.value;
        if (result !== null) {
          const [inA, inB] = result;
          const before = bx + inA[0];
          const before2 = blo2 + inB[0];
          const after = bx + inA[1];
          const after2 = blo2 + inB[1];
          stack.push(Job.new([bx, blo2], [before, before2], probe, exhaustive, keep));
          stack.push(Job.new([after, after2], [ahi2, bhi2], probe, exhaustive, keep));
          continue;
        }
      }
      if (this.workLeft <= 0) {
        changedA.fill(true, bx, ahi2);
        changedB.fill(true, blo2, bhi2);
        continue;
      }
      const searchU8 = this.searchU8([bx, ahi2, blo2, bhi2], levels, least, probe, exhaustive);
      let depth: usize;
      let fronts: [[usize, usize], [usize, usize]] | null;
      switch (searchU8.kind) {
        case FoundKind.Split: {
          const at = searchU8.first;
          const levels = searchU8.second;
          if (!(at[0] === bx && at[1] === blo2) && !(at[0] === ahi2 && at[1] === bhi2)) {
            const keep = this.corridor.length;
            let halves: [Job, Job] = [Job.new([bx, blo2], at, probe, exhaustive, keep), Job.new(at, [ahi2, bhi2], probe, exhaustive, keep)];
            if (levels !== null) {
              const [first, last] = levels;
              const half = first + divCeil(last - first, 2);
              halves = [halves[0].withLevels([first >>> 0, half >>> 0]), halves[1]];
              halves = [halves[0], halves[1].withLevels([half >>> 0, last >>> 0])];
            }
            stack.add([halves[0], halves[1]]);
            continue;
          }
          const at2 = searchU8.first;
          depth = 0;
          fronts = [at2, at2];
          break;
        }
        case FoundKind.TooFar: {
          const depth2 = searchU8.first;
          const fronts2 = searchU8.second;
          depth = depth2;
          fronts = fronts2;
          break;
        }
      }
      // Not below a greedy cut: the region is already approximate, and
      // re-scanning every sub-box would be quadratic.
      if (u8ANCHORED() && exhaustive && this.splitAtAnchorsU8(bx, ahi2, blo2, bhi2, stack)) continue;
      const frontsU8: [[usize, usize], [usize, usize]] = fronts ?? this.frontsU8([bx, ahi2, blo2, bhi2], depth);
      const [f, r] = frontsU8;
      this.pace = bunTextDiffPace([bx, ahi2, blo2, bhi2], depth, [f, r]);
      // Cut at whichever of the two points lie strictly inside the box
      // (both, if the forward one precedes the reverse one). If they cross:
      // the forward one until `drop_left` is spent, then the one that got further.
      let cuts: [[usize, usize], [usize, usize], [usize, usize], [usize, usize]] = [
        [bx, blo2],
        [bx, blo2],
        [bx, blo2],
        [bx, blo2],
      ];
      let end: usize = 1;
      const inOrder = f[0] <= r[0] && f[1] <= r[1] && !(f[0] === r[0] && f[1] === r[1]);
      const forward = f[0] - bx + (f[1] - blo2);
      const reverse = ahi2 - r[0] + (bhi2 - r[1]);
      if (!(f[0] === bx && f[1] === blo2) && !(f[0] === ahi2 && f[1] === bhi2) && (inOrder || this.dropLeft > 0 || forward >= reverse)) {
        cuts = with4(cuts, end, f);
        end++;
        if (!inOrder) this.dropLeft -= reverse;
      }
      if (!(r[0] === bx && r[1] === blo2) && !(r[0] === ahi2 && r[1] === bhi2) && (end === 1 || inOrder)) {
        cuts = with4(cuts, end, r);
        end++;
      }
      if (end === 1) {
        changedA.fill(true, bx, ahi2);
        changedB.fill(true, blo2, bhi2);
        continue;
      }
      cuts = with4(cuts, end, [ahi2, bhi2]);
      const probe2 = Math.max(Math.trunc(probe / 2), MIN_DISTANCE);
      for (let c = 0; c < end; c++) {
        let job = Job.new(at4(cuts, c), at4(cuts, c + 1), probe2, false, keep);
        // An outer part has at least `depth` edits: a greedy point is exactly that far from its corner, or
        // the search would have got further, and further from the other, as the box has over 2 * depth.
        if (c === 0 || c + 1 === end) job = job.withLeast(depth >>> 0);
        stack.push(job);
      }
    }
    this.stack.become(stack);
  }

  /**
   * Looks for the point at which `middle` would cut the box, as deep as the policy allows. However it is found,
   * `work_left` falls by what `middle` would have taken.
   */
  search(
    this: Pinned<Myers<u16, typeof OfU162, Lasting<u16[]>, Vec<u16>>>,
    bx: [usize, usize, usize, usize],
    levels: [usize, usize] | null,
    least: usize,
    probe: usize,
    exhaustive: boolean,
  ): Found {
    let distance: usize;
    let at: [usize, usize] | null;
    if (levels !== null) {
      const [first, last] = levels;
      distance = last - first;
      at = null;
    } else {
      const solve = this.solve(bx, least, probe, exhaustive);
      if (solve.kind === SolvedKind.Distance) {
        const solveDistance = solve.first;
        const solveAt = solve.second;
        distance = solveDistance;
        at = solveAt;
      } else {
        const fronts = solve.value;
        return this.tooFar(bx, probe, exhaustive, fronts);
      }
    }
    const half = divCeil(distance, 2);
    if (half > probe) {
      if (half > this.secondDepth(bx, probe, exhaustive)) return this.tooFar(bx, probe, exhaustive, null);
      this.workLeft -= inVain(probe);
    }
    this.workLeft -= (half + 1) * (half + 2 - (distance % 2));
    if (at !== null) return { kind: FoundKind.Split, first: at, second: null };
    if (at === null && levels !== null) {
      const at2 = this.splitInCorridor(bx, levels);
      if (at2 !== null) return { kind: FoundKind.Split, first: at2, second: levels };
      const middle = this.middle(bx, half);
      if (middle.kind === SplitKind.Exact) return { kind: FoundKind.Split, first: middle.first, second: null };
      const f = middle.first;
      const r = middle.second;
      return { kind: FoundKind.TooFar, first: half, second: [f, r] };
    }
    const first = this.corridor.length;
    const levels2 = first + distance;
    this.corridor.resize(levels2 + 1, Level.default());
    return { kind: FoundKind.Split, first: this.trace(bx, [first, levels2], first + half, distance % 2 === 0), second: [first, levels2] };
  }

  /**
   * Looks for the point at which `middle` would cut the box, as deep as the policy allows. However it is found,
   * `work_left` falls by what `middle` would have taken.
   */
  searchU32(
    this: Pinned<Myers<u32, typeof OfU32, Lasting<u32[]>, Vec<u32>>>,
    bx: [usize, usize, usize, usize],
    levels: [usize, usize] | null,
    least: usize,
    probe: usize,
    exhaustive: boolean,
  ): Found {
    let distance: usize;
    let at: [usize, usize] | null;
    if (levels !== null) {
      const [first, last] = levels;
      distance = last - first;
      at = null;
    } else {
      const solveU32 = this.solveU32(bx, least, probe, exhaustive);
      if (solveU32.kind === SolvedKind.Distance) {
        const distance2 = solveU32.first;
        const at2 = solveU32.second;
        distance = distance2;
        at = at2;
      } else {
        const fronts = solveU32.value;
        return this.tooFar(bx, probe, exhaustive, fronts);
      }
    }
    const half = divCeil(distance, 2);
    if (half > probe) {
      if (half > this.secondDepth(bx, probe, exhaustive)) return this.tooFar(bx, probe, exhaustive, null);
      this.workLeft -= inVain(probe);
    }
    this.workLeft -= (half + 1) * (half + 2 - (distance % 2));
    if (at !== null) return { kind: FoundKind.Split, first: at, second: null };
    if (at === null && levels !== null) {
      const at2 = this.splitInCorridorU32(bx, levels);
      if (at2 !== null) return { kind: FoundKind.Split, first: at2, second: levels };
      const middle = this.middle(bx, half);
      if (middle.kind === SplitKind.Exact) return { kind: FoundKind.Split, first: middle.first, second: null };
      const f = middle.first;
      const r = middle.second;
      return { kind: FoundKind.TooFar, first: half, second: [f, r] };
    }
    const first = this.corridor.length;
    const levels2 = first + distance;
    this.corridor.resize(levels2 + 1, Level.default());
    return { kind: FoundKind.Split, first: this.trace(bx, [first, levels2], first + half, distance % 2 === 0), second: [first, levels2] };
  }

  /**
   * Looks for the point at which `middle` would cut the box, as deep as the policy allows. However it is found,
   * `work_left` falls by what `middle` would have taken.
   */
  searchU8(
    this: Pinned<Myers<u8, OfT, Bytes, Buf>>,
    bx: [usize, usize, usize, usize],
    levels: [usize, usize] | null,
    least: usize,
    probe: usize,
    exhaustive: boolean,
  ): Found {
    let distance: usize;
    let at: [usize, usize] | null;
    if (levels !== null) {
      const [first, last] = levels;
      distance = last - first;
      at = null;
    } else {
      const solveU8 = this.solveU8(bx, least, probe, exhaustive);
      if (solveU8.kind === SolvedKind.Distance) {
        const distance2 = solveU8.first;
        const at2 = solveU8.second;
        distance = distance2;
        at = at2;
      } else {
        const fronts = solveU8.value;
        return this.tooFar(bx, probe, exhaustive, fronts);
      }
    }
    const half = divCeil(distance, 2);
    if (half > probe) {
      if (half > this.secondDepth(bx, probe, exhaustive)) return this.tooFar(bx, probe, exhaustive, null);
      this.workLeft -= inVain(probe);
    }
    this.workLeft -= (half + 1) * (half + 2 - (distance % 2));
    if (at !== null) return { kind: FoundKind.Split, first: at, second: null };
    if (at === null && levels !== null) {
      const at2 = this.splitInCorridorU8(bx, levels);
      if (at2 !== null) return { kind: FoundKind.Split, first: at2, second: levels };
      const middleU8 = this.middleU8(bx, half);
      if (middleU8.kind === SplitKind.Exact) return { kind: FoundKind.Split, first: middleU8.first, second: null };
      const f = middleU8.first;
      const r = middleU8.second;
      return { kind: FoundKind.TooFar, first: half, second: [f, r] };
    }
    const first = this.corridor.length;
    const levels2 = first + distance;
    this.corridor.resize(levels2 + 1, Level.default());
    return { kind: FoundKind.Split, first: this.traceU8(bx, [first, levels2], first + half, distance % 2 === 0), second: [first, levels2] };
  }

  /** Charges the attempts that `middle` would have made in vain. */
  tooFar(
    this: Pinned<Myers<T_, OfT, U, V>>,
    bx: [usize, usize, usize, usize],
    probe: usize,
    exhaustive: boolean,
    fronts: [[usize, usize], [usize, usize]] | null,
  ): Found {
    const deep = this.secondDepth(bx, probe, exhaustive);
    this.workLeft -= inVain(probe);
    if (deep > probe) this.workLeft -= inVain(deep);
    return { kind: FoundKind.TooFar, first: Math.max(probe, deep), second: fronts };
  }

  /** The depth of the second, exhaustive attempt in a box. There is none if that is not above `probe`. */
  secondDepth(this: Pinned<Myers<T_, OfT, U, V>>, given: [usize, usize, usize, usize], probe: usize, exhaustive: boolean): usize {
    const [alo, ahi, blo, bhi] = given;
    if (!exhaustive) return 0;
    const left = this.workLeft - inVain(probe);
    return Math.min(this.policy.exhaustiveDepth(ahi - alo + (bhi - blo)), isqrtUsize(Math.trunc(usizeOfInt(Math.max(left, 0)) / 2)));
  }

  /** `middle` looks for the box's edit distance first, for about as long as `bits` would take. */
  solve(
    this: Pinned<Myers<u16, typeof OfU162, Lasting<u16[]>, Vec<u16>>>,
    bx: [usize, usize, usize, usize],
    least: usize,
    probe: usize,
    exhaustive: boolean,
  ): Solved {
    const n = bx[1] - bx[0];
    const m = bx[3] - bx[2];
    const long = Math.max(n, m);
    const short = Math.min(n, m);
    const crossover = bunTextDiffCrossover(long, short);
    const least2 = Math.max(least, long - short);
    // Close to the policy's depth, `bits` saves little if the search succeeds and is lost if it fails.
    const isClose = 2 * crossover > probe && 2 * crossover > Math.max(probe, this.secondDepth(bx, probe, exhaustive));
    let depth: usize = isClose ? Math.max(probe, this.secondDepth(bx, probe, exhaustive)) : crossover;
    const patience2 = Math.trunc((crossover * 5) / 2);
    const patience = patience2 <= probe ? patience2 : Math.min(patience2, Math.max(probe, this.secondDepth(bx, probe, exhaustive)));
    let beyond: usize = Math.max(least2 - 1, 0);
    let expected: usize = least2 + Math.trunc(least2 / 8);
    if (least2 <= 2 * depth) {
      const ref = new Ref<usize>(depth);
      const result = this.middleWithPatience(bx, ref, patience);
      depth = ref.value;
      switch (result.kind) {
        case SplitKind.Exact: {
          const at = result.first;
          const distance = result.second;
          return { kind: SolvedKind.Distance, first: distance, second: at };
        }
        case SplitKind.Greedy: {
          const f = result.first;
          const r = result.second;
          if (depth === Math.max(probe, this.secondDepth(bx, probe, exhaustive))) return { kind: SolvedKind.TooFar, value: [f, r] };
          const f2 = result.first;
          const r2 = result.second;
          const progress = f2[0] - bx[0] + (f2[1] - bx[2]) + (bx[1] - r2[0]) + (bx[3] - r2[1]);
          expected = Math.max(expected, Math.trunc((2 * depth * (n + m)) / Math.max(progress, 1)));
          beyond = Math.max(beyond, 2 * depth);
          break;
        }
      }
    }
    let limit: usize = 2 * Math.max(probe, this.secondDepth(bx, probe, exhaustive));
    if (beyond < limit && expected >= GUESS_FROM) {
      const guess = this.guess(bx, limit);
      if (guess < limit) {
        limit = guess;
        expected = guess;
      }
    }
    const distance = this.measure(bx, beyond, expected, limit);
    if (distance !== null) return { kind: SolvedKind.Distance, first: distance, second: null };
    return { kind: SolvedKind.TooFar, value: null };
  }

  /** `middle` looks for the box's edit distance first, for about as long as `bits` would take. */
  solveU32(
    this: Pinned<Myers<u32, typeof OfU32, Lasting<u32[]>, Vec<u32>>>,
    bx: [usize, usize, usize, usize],
    least: usize,
    probe: usize,
    exhaustive: boolean,
  ): Solved {
    const n = bx[1] - bx[0];
    const m = bx[3] - bx[2];
    const long = Math.max(n, m);
    const short = Math.min(n, m);
    const crossover = bunTextDiffCrossover(long, short);
    const least2 = Math.max(least, long - short);
    // Close to the policy's depth, `bits` saves little if the search succeeds and is lost if it fails.
    const isClose = 2 * crossover > probe && 2 * crossover > Math.max(probe, this.secondDepth(bx, probe, exhaustive));
    let depth: usize = isClose ? Math.max(probe, this.secondDepth(bx, probe, exhaustive)) : crossover;
    const patience2 = Math.trunc((crossover * 5) / 2);
    const patience = patience2 <= probe ? patience2 : Math.min(patience2, Math.max(probe, this.secondDepth(bx, probe, exhaustive)));
    let beyond: usize = Math.max(least2 - 1, 0);
    let expected: usize = least2 + Math.trunc(least2 / 8);
    if (least2 <= 2 * depth) {
      const ref = new Ref<usize>(depth);
      const result = this.middleWithPatience(bx, ref, patience);
      depth = ref.value;
      switch (result.kind) {
        case SplitKind.Exact: {
          const at = result.first;
          const distance = result.second;
          return { kind: SolvedKind.Distance, first: distance, second: at };
        }
        case SplitKind.Greedy: {
          const f = result.first;
          const r = result.second;
          if (depth === Math.max(probe, this.secondDepth(bx, probe, exhaustive))) return { kind: SolvedKind.TooFar, value: [f, r] };
          const f2 = result.first;
          const r2 = result.second;
          const progress = f2[0] - bx[0] + (f2[1] - bx[2]) + (bx[1] - r2[0]) + (bx[3] - r2[1]);
          expected = Math.max(expected, Math.trunc((2 * depth * (n + m)) / Math.max(progress, 1)));
          beyond = Math.max(beyond, 2 * depth);
          break;
        }
      }
    }
    let limit: usize = 2 * Math.max(probe, this.secondDepth(bx, probe, exhaustive));
    if (beyond < limit && expected >= GUESS_FROM) {
      const guess = this.guessU32(bx, limit);
      if (guess < limit) {
        limit = guess;
        expected = guess;
      }
    }
    const distance = this.measureU32(bx, beyond, expected, limit);
    if (distance !== null) return { kind: SolvedKind.Distance, first: distance, second: null };
    return { kind: SolvedKind.TooFar, value: null };
  }

  /** `middle` looks for the box's edit distance first, for about as long as `bits` would take. */
  solveU8(
    this: Pinned<Myers<u8, OfT, Bytes, Buf>>,
    bx: [usize, usize, usize, usize],
    least: usize,
    probe: usize,
    exhaustive: boolean,
  ): Solved {
    const n = bx[1] - bx[0];
    const m = bx[3] - bx[2];
    const long = Math.max(n, m);
    const short = Math.min(n, m);
    const crossover = bunTextDiffCrossover(long, short);
    const least2 = Math.max(least, long - short);
    // Close to the policy's depth, `bits` saves little if the search succeeds and is lost if it fails.
    const isClose = 2 * crossover > probe && 2 * crossover > Math.max(probe, this.secondDepth(bx, probe, exhaustive));
    let depth: usize = isClose ? Math.max(probe, this.secondDepth(bx, probe, exhaustive)) : crossover;
    const patience2 = Math.trunc((crossover * 5) / 2);
    const patience = patience2 <= probe ? patience2 : Math.min(patience2, Math.max(probe, this.secondDepth(bx, probe, exhaustive)));
    let beyond: usize = Math.max(least2 - 1, 0);
    let expected: usize = least2 + Math.trunc(least2 / 8);
    if (least2 <= 2 * depth) {
      const ref = new Ref<usize>(depth);
      const result = this.middleWithPatienceU8(bx, ref, patience);
      depth = ref.value;
      switch (result.kind) {
        case SplitKind.Exact: {
          const at = result.first;
          const distance = result.second;
          return { kind: SolvedKind.Distance, first: distance, second: at };
        }
        case SplitKind.Greedy: {
          const f = result.first;
          const r = result.second;
          if (depth === Math.max(probe, this.secondDepth(bx, probe, exhaustive))) return { kind: SolvedKind.TooFar, value: [f, r] };
          const f2 = result.first;
          const r2 = result.second;
          const progress = f2[0] - bx[0] + (f2[1] - bx[2]) + (bx[1] - r2[0]) + (bx[3] - r2[1]);
          expected = Math.max(expected, Math.trunc((2 * depth * (n + m)) / Math.max(progress, 1)));
          beyond = Math.max(beyond, 2 * depth);
          break;
        }
      }
    }
    let limit: usize = 2 * Math.max(probe, this.secondDepth(bx, probe, exhaustive));
    if (beyond < limit && expected >= GUESS_FROM) {
      const guess = this.guessU8(bx, limit);
      if (guess < limit) {
        limit = guess;
        expected = guess;
      }
    }
    const distance = this.measureU8(bx, beyond, expected, limit);
    if (distance !== null) return { kind: SolvedKind.Distance, first: distance, second: null };
    return { kind: SolvedKind.TooFar, value: null };
  }

  /** The box's edit distance, which is above `beyond` and perhaps about `expected`, if it is at most `limit`. */
  measure(
    this: Pinned<Myers<u16, typeof OfU162, Lasting<u16[]>, Vec<u16>>>,
    bx: [usize, usize, usize, usize],
    beyond: usize,
    expected: usize,
    limit: usize,
  ): usize | null {
    "use noinline";
    const n = bx[1] - bx[0];
    const m = bx[3] - bx[2];
    const long = Math.max(n, m);
    const delta = absDiff(n, m);
    while (beyond < limit) {
      // Too low a bound usually shows early; too high a one makes every column cost more.
      const least = beyond + Math.trunc(Math.max(beyond - delta, 0) / 4) + Math.min(Math.trunc(long / 64), 0x400) + 64;
      const bound = Math.min(Math.min(Math.max(expected + Math.trunc(expected / 12) + 32, least), 4 * beyond + least), limit);
      const forward = this.forward(bx, bound);
      if (forward.kind === PassKind.Within) return forward.value;
      const x = forward.value;
      beyond = bound;
      expected = delta + Math.trunc(((bound - delta) * long) / x);
    }
    return null;
  }

  /** The box's edit distance, which is above `beyond` and perhaps about `expected`, if it is at most `limit`. */
  measureU32(
    this: Pinned<Myers<u32, typeof OfU32, Lasting<u32[]>, Vec<u32>>>,
    bx: [usize, usize, usize, usize],
    beyond: usize,
    expected: usize,
    limit: usize,
  ): usize | null {
    "use noinline";
    const n = bx[1] - bx[0];
    const m = bx[3] - bx[2];
    const long = Math.max(n, m);
    const delta = absDiff(n, m);
    while (beyond < limit) {
      // Too low a bound usually shows early; too high a one makes every column cost more.
      const least = beyond + Math.trunc(Math.max(beyond - delta, 0) / 4) + Math.min(Math.trunc(long / 64), 0x400) + 64;
      const bound = Math.min(Math.min(Math.max(expected + Math.trunc(expected / 12) + 32, least), 4 * beyond + least), limit);
      const forwardU32 = this.forwardU32(bx, bound);
      if (forwardU32.kind === PassKind.Within) return forwardU32.value;
      const x = forwardU32.value;
      beyond = bound;
      expected = delta + Math.trunc(((bound - delta) * long) / x);
    }
    return null;
  }

  /** The box's edit distance, which is above `beyond` and perhaps about `expected`, if it is at most `limit`. */
  measureU8(
    this: Pinned<Myers<u8, OfT, Bytes, Buf>>,
    bx: [usize, usize, usize, usize],
    beyond: usize,
    expected: usize,
    limit: usize,
  ): usize | null {
    "use noinline";
    const n = bx[1] - bx[0];
    const m = bx[3] - bx[2];
    const long = Math.max(n, m);
    const delta = absDiff(n, m);
    while (beyond < limit) {
      // Too low a bound usually shows early; too high a one makes every column cost more.
      const least = beyond + Math.trunc(Math.max(beyond - delta, 0) / 4) + Math.min(Math.trunc(long / 64), 0x400) + 64;
      const bound = Math.min(Math.min(Math.max(expected + Math.trunc(expected / 12) + 32, least), 4 * beyond + least), limit);
      const forwardU8 = this.forwardU8(bx, bound);
      if (forwardU8.kind === PassKind.Within) return forwardU8.value;
      const x = forwardU8.value;
      beyond = bound;
      expected = delta + Math.trunc(((bound - delta) * long) / x);
    }
    return null;
  }

  /** The points that `middle` gives at this depth in a box of more than twice as many edits. */
  fronts(
    this: Pinned<Myers<u16, typeof OfU162, Lasting<u16[]>, Vec<u16>>>,
    bx: [usize, usize, usize, usize],
    depth: usize,
  ): [[usize, usize], [usize, usize]] {
    const pace = (): usize => {
      const depth2 = Math.min(depth, MIN_DISTANCE);
      const pace2 = this.pace;
      if (pace2 !== null) return pace2;
      const middle = this.middle(bx, depth2);
      const x = middle.kind === SplitKind.Greedy ? bunTextDiffPace(bx, depth2, [middle.first, middle.second]) : 0;
      return x;
    };
    const budget = reachBudget(bx[1] - bx[0], depth, pace);
    if (budget !== null) {
      const fronts = this.reach(bx, depth, budget);
      if (fronts !== null) return fronts;
    }
    const middle = this.middle(bx, depth);
    if (middle.kind === SplitKind.Greedy) {
      const f = middle.first;
      const r = middle.second;
      return [f, r];
    }
    const at = middle.first;
    return [at, at];
  }

  /** The points that `middle` gives at this depth in a box of more than twice as many edits. */
  frontsU32(
    this: Pinned<Myers<u32, typeof OfU32, Lasting<u32[]>, Vec<u32>>>,
    bx: [usize, usize, usize, usize],
    depth: usize,
  ): [[usize, usize], [usize, usize]] {
    const pace = (): usize => {
      const depth2 = Math.min(depth, MIN_DISTANCE);
      const pace2 = this.pace;
      if (pace2 !== null) return pace2;
      const middle = this.middle(bx, depth2);
      const x = middle.kind === SplitKind.Greedy ? bunTextDiffPace(bx, depth2, [middle.first, middle.second]) : 0;
      return x;
    };
    const budget = reachBudget(bx[1] - bx[0], depth, pace);
    if (budget !== null) {
      const fronts = this.reachU32(bx, depth, budget);
      if (fronts !== null) return fronts;
    }
    const middle = this.middle(bx, depth);
    if (middle.kind === SplitKind.Greedy) {
      const f = middle.first;
      const r = middle.second;
      return [f, r];
    }
    const at = middle.first;
    return [at, at];
  }

  /** The points that `middle` gives at this depth in a box of more than twice as many edits. */
  frontsU8(this: Pinned<Myers<u8, OfT, Bytes, Buf>>, bx: [usize, usize, usize, usize], depth: usize): [[usize, usize], [usize, usize]] {
    const pace = (): usize => {
      const depth2 = Math.min(depth, MIN_DISTANCE);
      const pace2 = this.pace;
      if (pace2 !== null) return pace2;
      const middleU8 = this.middleU8(bx, depth2);
      const x = middleU8.kind === SplitKind.Greedy ? bunTextDiffPace(bx, depth2, [middleU8.first, middleU8.second]) : 0;
      return x;
    };
    const budget = reachBudget(bx[1] - bx[0], depth, pace);
    if (budget !== null) {
      const fronts = this.reachU8(bx, depth, budget);
      if (fronts !== null) return fronts;
    }
    const middleU8 = this.middleU8(bx, depth);
    if (middleU8.kind === SplitKind.Greedy) {
      const f = middleU8.first;
      const r = middleU8.second;
      return [f, r];
    }
    const at = middleU8.first;
    return [at, at];
  }

  /** What `fronts` returns, found by `bits`. `None` if `budget` words are not enough. */
  reach(
    this: Pinned<Myers<u16, typeof OfU162, Lasting<u16[]>, Vec<u16>>>,
    given: [usize, usize, usize, usize],
    depth: usize,
    budget: usize,
  ): [[usize, usize], [usize, usize]] | null {
    const [alo, ahi, blo, bhi] = given;
    const a = subarray(this.a, alo, ahi);
    const b = subarray(this.b, blo, bhi);
    const ref = new Ref<usize>(budget);
    const f2 = this.getBits().reach(a, b, depth, ref);
    budget = ref.value;
    if (f2 === null) return null;
    const f = alo + f2[0];
    const f22 = blo + f2[1];
    const all = this.reversed;
    const all2: Lasting<Lasting<u16[]>[]> = [a, b];
    for (let i = 0; i < 2; i++) {
      const copy_ = all[i];
      const side = all2[i];
      copy_.length = 0;
      const count = Math.min(side.length, outOfReach(budget));
      for (let i2 = 0; i2 < count; i2++) copy_.push(side[side.length - 1 - i2]);
    }
    const a2 = this.reversed[0];
    const b2 = this.reversed[1];
    const to = this.bits;
    if (aimed<Pinned<TextDiffBits> | null>(to) === null) aim<Pinned<TextDiffBits> | null>(to, TextDiffBits.default());
    const bits = aimed<Pinned<TextDiffBits> | null>(to)!;
    const ref2 = new Ref<usize>(budget);
    const bitsReach = bits.reach(a2.all(), b2.all(), depth, ref2);
    budget = ref2.value;
    if (bitsReach === null) return null;
    return [
      [f, f22],
      [ahi - bitsReach[0], bhi - bitsReach[1]],
    ];
  }

  /** What `fronts` returns, found by `bits`. `None` if `budget` words are not enough. */
  reachU32(
    this: Pinned<Myers<u32, typeof OfU32, Lasting<u32[]>, Vec<u32>>>,
    given: [usize, usize, usize, usize],
    depth: usize,
    budget: usize,
  ): [[usize, usize], [usize, usize]] | null {
    const [alo, ahi, blo, bhi] = given;
    const a = subarray(this.a, alo, ahi);
    const b = subarray(this.b, blo, bhi);
    const ref = new Ref<usize>(budget);
    const f2 = this.getBits().reachU32(a, b, depth, ref);
    budget = ref.value;
    if (f2 === null) return null;
    const f = alo + f2[0];
    const f22 = blo + f2[1];
    const all = this.reversed;
    const all2: Lasting<Lasting<u32[]>[]> = [a, b];
    for (let i = 0; i < 2; i++) {
      const copy_ = all[i];
      const side = all2[i];
      copy_.length = 0;
      const count = Math.min(side.length, outOfReach(budget));
      for (let i2 = 0; i2 < count; i2++) copy_.push(side[side.length - 1 - i2]);
    }
    const a2 = this.reversed[0];
    const b2 = this.reversed[1];
    const to = this.bits;
    if (aimed<Pinned<TextDiffBits> | null>(to) === null) aim<Pinned<TextDiffBits> | null>(to, TextDiffBits.default());
    const bits = aimed<Pinned<TextDiffBits> | null>(to)!;
    const ref2 = new Ref<usize>(budget);
    const reachU32 = bits.reachU32(a2.all(), b2.all(), depth, ref2);
    budget = ref2.value;
    if (reachU32 === null) return null;
    return [
      [f, f22],
      [ahi - reachU32[0], bhi - reachU32[1]],
    ];
  }

  /** What `fronts` returns, found by `bits`. `None` if `budget` words are not enough. */
  reachU8(
    this: Pinned<Myers<u8, OfT, Bytes, Buf>>,
    given: [usize, usize, usize, usize],
    depth: usize,
    budget: usize,
  ): [[usize, usize], [usize, usize]] | null {
    const [alo, ahi, blo, bhi] = given;
    const a = cut(this.a, alo, ahi);
    const b = cut(this.b, blo, bhi);
    const ref = new Ref<usize>(budget);
    const f2 = this.getBitsU8().reachU8(a, b, depth, ref);
    budget = ref.value;
    if (f2 === null) return null;
    const f = alo + f2[0];
    const f22 = blo + f2[1];
    const all = this.reversed;
    const bytess: Lasting<Bytes[]> = [a, b];
    for (let i = 0; i < 2; i++) {
      const copy_ = all[i];
      const side = bytess[i];
      copy_.length = 0;
      const count = Math.min(side.length, outOfReach(budget));
      for (let i2 = 0; i2 < count; i2++) copy_.push(side[side.length - 1 - i2]);
    }
    const a2 = this.reversed[0];
    const b2 = this.reversed[1];
    const to = this.bits;
    if (aimed<Pinned<TextDiffBits> | null>(to) === null) aim<Pinned<TextDiffBits> | null>(to, TextDiffBits.default());
    const bits = aimed<Pinned<TextDiffBits> | null>(to)!;
    const ref2 = new Ref<usize>(budget);
    const reachU8 = bits.reachU8(a2.bytes(), b2.bytes(), depth, ref2);
    budget = ref2.value;
    if (reachU8 === null) return null;
    return [
      [f, f22],
      [ahi - reachU8[0], bhi - reachU8[1]],
    ];
  }

  getBits<OfT extends { IDS(): usize | null; id(self: T_): usize }>(this: Pinned<Myers<T_, OfT, U, V>>): Pinned<TextDiffBits> {
    const to = this.bits;
    if (aimed<Pinned<TextDiffBits> | null>(to) === null) aim<Pinned<TextDiffBits> | null>(to, TextDiffBits.default());
    const bits = aimed<Pinned<TextDiffBits> | null>(to)!;
    if (!this.bitsFit) {
      this.bitsFit = true;
      const elements = this.a.length + this.b.length;
      const ids = this.ofT.IDS();
      let x: usize;
      if (ids !== null && ids <= elements) {
        x = ids;
      } else {
        const all = this.a;
        const b = this.b;
        let best: usize | null = null;
        let top: usize | null = null;
        for (const item of all) {
          const id = this.ofT.id(item);
          if (top === null || orderOf(id, top) >= 0) {
            best = id;
            top = id;
          }
        }
        for (const item of b) {
          const id = this.ofT.id(item);
          if (top === null || orderOf(id, top) >= 0) {
            best = id;
            top = id;
          }
        }
        x = (best ?? 0) + 1;
      }
      bits.reserveIds(x);
    }
    return bits;
  }

  getBitsU8(this: Pinned<Myers<T_, OfT, U, V>>): Pinned<TextDiffBits> {
    const to = this.bits;
    if (aimed<Pinned<TextDiffBits> | null>(to) === null) aim<Pinned<TextDiffBits> | null>(to, TextDiffBits.default());
    const bits = aimed<Pinned<TextDiffBits> | null>(to)!;
    if (!this.bitsFit) {
      this.bitsFit = true;
      const elements = this.a.length + this.b.length;
      const ids = u8IDS();
      let x: usize;
      if (ids !== null && ids <= elements) {
        x = ids;
      } else {
        const { a: all, b: all2 } = this;
        let best: usize | null = null;
        let top: usize | null = null;
        for (const item of all) {
          const id2 = u8Id(item);
          if (top === null || orderOf(id2, top) >= 0) {
            best = id2;
            top = id2;
          }
        }
        for (const item of all2) {
          const id2 = u8Id(item);
          if (top === null || orderOf(id2, top) >= 0) {
            best = id2;
            top = id2;
          }
        }
        x = (best ?? 0) + 1;
      }
      bits.reserveIds(x);
    }
    return bits;
  }

  sides(this: Pinned<Myers<T_, OfT, Lasting<T_[]>, V>>, given: [usize, usize, usize, usize]): Sides<T_, Lasting<T_[]>> {
    const [alo, ahi, blo, bhi] = given;
    const a = subarray(this.a, alo, ahi);
    const b = subarray(this.b, blo, bhi);
    let long: Lasting<T_[]>;
    let short: Lasting<T_[]>;
    if (a.length >= b.length) {
      long = a;
      short = b;
    } else {
      long = b;
      short = a;
    }
    return new Sides<T_, Lasting<T_[]>>(long, short);
  }

  sidesU8(this: Pinned<Myers<u8, OfT, Bytes, Buf>>, given: [usize, usize, usize, usize]): Sides<u8, Bytes> {
    const [alo, ahi, blo, bhi] = given;
    const a = cut(this.a, alo, ahi);
    const b = cut(this.b, blo, bhi);
    let long: Bytes;
    let short: Bytes;
    if (a.length >= b.length) {
      long = a;
      short = b;
    } else {
      long = b;
      short = a;
    }
    return new Sides<u8, Bytes>(long, short);
  }

  guess(this: Pinned<Myers<u16, typeof OfU162, Lasting<u16[]>, Vec<u16>>>, bx: [usize, usize, usize, usize], limit: usize): usize {
    "use inline";
    const sides = this.sides(bx);
    const long = sides.long;
    const short = sides.short;
    return this.getBits().guess(long, short, limit);
  }

  guessU32(this: Pinned<Myers<u32, typeof OfU32, Lasting<u32[]>, Vec<u32>>>, bx: [usize, usize, usize, usize], limit: usize): usize {
    "use inline";
    const sides = this.sides(bx);
    const long = sides.long;
    const short = sides.short;
    return this.getBits().guessU32(long, short, limit);
  }

  guessU8(this: Pinned<Myers<u8, OfT, Bytes, Buf>>, bx: [usize, usize, usize, usize], limit: usize): usize {
    "use inline";
    const sidesU8 = this.sidesU8(bx);
    const long = sidesU8.long;
    const short = sidesU8.short;
    return this.getBitsU8().guessU8(long, short, limit);
  }

  forward(this: Pinned<Myers<u16, typeof OfU162, Lasting<u16[]>, Vec<u16>>>, bx: [usize, usize, usize, usize], bound: usize): Pass {
    "use inline";
    const sides = this.sides(bx);
    const long = sides.long;
    const short = sides.short;
    return this.getBits().forward(long, short, bound);
  }

  forwardU32(this: Pinned<Myers<u32, typeof OfU32, Lasting<u32[]>, Vec<u32>>>, bx: [usize, usize, usize, usize], bound: usize): Pass {
    "use inline";
    const sides = this.sides(bx);
    const long = sides.long;
    const short = sides.short;
    return this.getBits().forwardU32(long, short, bound);
  }

  forwardU8(this: Pinned<Myers<u8, OfT, Bytes, Buf>>, bx: [usize, usize, usize, usize], bound: usize): Pass {
    "use inline";
    const sidesU8 = this.sidesU8(bx);
    const long = sidesU8.long;
    const short = sidesU8.short;
    return this.getBitsU8().forwardU8(long, short, bound);
  }

  /**
   * After `forward` found the distance: fills in the box's levels of `corridor`, and returns the furthest point of
   * level `half` on its highest (`even`) or lowest diagonal.
   */
  trace<T_ extends number, OfT extends { id(self: T_): usize; eq(self: T_, other: T_): boolean }>(
    this: Pinned<Myers<T_, OfT, Lasting<T_[]>, Vec<T_>>>,
    given: [usize, usize, usize, usize],
    given2: [usize, usize],
    half: usize,
    even: boolean,
  ): [usize, usize] {
    const [alo, ahi, blo, bhi] = given;
    const [first, last] = given2;
    const a = subarray(this.a, alo, ahi);
    const b = subarray(this.b, blo, bhi);
    const corridor = subarray(this.corridor.room, first, last + 1);
    const to = this.bits;
    if (aimed<Pinned<TextDiffBits> | null>(to) === null) aim<Pinned<TextDiffBits> | null>(to, TextDiffBits.default());
    const bits = aimed<Pinned<TextDiffBits> | null>(to)!;
    const swapped = a.length < b.length;
    const at = swapped
      ? bits.trace<T_>(b, a, half - first, !even, corridor, this.ofT.id, this.ofT.eq)
      : bits.trace<T_>(a, b, half - first, even, corridor, this.ofT.id, this.ofT.eq);
    return toWhole(corridor, at, [alo, blo], swapped);
  }

  /**
   * After `forward` found the distance: fills in the box's levels of `corridor`, and returns the furthest point of
   * level `half` on its highest (`even`) or lowest diagonal.
   */
  traceU8(
    this: Pinned<Myers<u8, OfT, Bytes, Buf>>,
    given: [usize, usize, usize, usize],
    given2: [usize, usize],
    half: usize,
    even: boolean,
  ): [usize, usize] {
    const [alo, ahi, blo, bhi] = given;
    const [first, last] = given2;
    const a = cut(this.a, alo, ahi);
    const b = cut(this.b, blo, bhi);
    const corridor = subarray(this.corridor.room, first, last + 1);
    const to = this.bits;
    if (aimed<Pinned<TextDiffBits> | null>(to) === null) aim<Pinned<TextDiffBits> | null>(to, TextDiffBits.default());
    const bits = aimed<Pinned<TextDiffBits> | null>(to)!;
    const swapped = a.length < b.length;
    const at = swapped ? bits.traceU8(b, a, half - first, !even, corridor) : bits.traceU8(a, b, half - first, even, corridor);
    return toWhole(corridor, at, [alo, blo], swapped);
  }

  /** The point at which `middle` would cut a box whose corners are on a minimal path of a box that `bits` solved. */
  splitInCorridor(
    this: Pinned<Myers<u16, typeof OfU162, Lasting<u16[]>, Vec<u16>>>,
    bx: [usize, usize, usize, usize],
    levels: [usize, usize],
  ): [usize, usize] | null {
    let alo: usize = bx[0];
    let ahi: usize = bx[1];
    let blo: usize = bx[2];
    let bhi: usize = bx[3];
    const half = levels[0] + divCeil(levels[1] - levels[0], 2);
    const even = (levels[1] - levels[0]) % 2 === 0;
    // Only what lies between the points nearest `half` that all minimal paths share has to be searched.
    const from = levels[0] + 1;
    const end = half + 1;
    let found: usize | null = null;
    for (let item = end - 1; item >= from; item--) {
      if (this.corridor.room[item].isShared()) {
        found = item;
        break;
      }
    }
    const first = found ?? levels[0];
    if (first > levels[0]) {
      const c = this.corridor.room[first];
      const next = usizeOfInt((c.to - c.lo) | 0);
      alo = usizeOfInt(c.to);
      blo = next;
    }
    if (first === half) {
      const same = ElemCommonPrefix<u16>(subarray(this.a, alo, ahi), subarray(this.b, blo, bhi), architectureEq);
      return [alo + same, blo + same];
    }
    const lent: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([half + 1, levels[1]]);
    const lentFrom = lent.value[0];
    const lentEnd = lent.value[1];
    let found2: usize | null = null;
    for (let item = lentFrom; item < lentEnd; item++) {
      if (this.corridor.room[item].isShared()) {
        found2 = item;
        break;
      }
    }
    const last = found2 ?? levels[1];
    if (last < levels[1]) {
      const c = this.corridor.room[last];
      const next = usizeOfInt((c.from - c.lo) | 0);
      ahi = usizeOfInt(c.from);
      bhi = next;
    }
    const n = ahi - alo;
    const m = bhi - blo;
    const distance = last - first;
    if (distance >= MIN_DISTANCE && Math.min(n, m) > 0) {
      const to = last + 1;
      const count = to - first;
      let sum: usize = 0;
      for (let i = 0; i < count; i++) {
        const c = this.corridor.room[first + i];
        sum += Math.min(Math.min(Math.trunc(usizeOfInt((c.hi - c.lo) | 0) / 2), i), distance - i);
      }
      if (sum * WORDS_PER_STEP > words(Math.max(n, m), Math.min(n, m), distance)) {
        const forward = this.forward([alo, ahi, blo, bhi], distance);
        if (forward.kind === PassKind.Within && forward.value === distance)
          return this.trace([alo, ahi, blo, bhi], [first, last], half, even);
      }
    }
    return this.middleInCorridor([alo, ahi, blo, bhi], [first, last], half, even);
  }

  /** The point at which `middle` would cut a box whose corners are on a minimal path of a box that `bits` solved. */
  splitInCorridorU32(
    this: Pinned<Myers<u32, typeof OfU32, Lasting<u32[]>, Vec<u32>>>,
    bx: [usize, usize, usize, usize],
    levels: [usize, usize],
  ): [usize, usize] | null {
    let alo: usize = bx[0];
    let ahi: usize = bx[1];
    let blo: usize = bx[2];
    let bhi: usize = bx[3];
    const half = levels[0] + divCeil(levels[1] - levels[0], 2);
    const even = (levels[1] - levels[0]) % 2 === 0;
    // Only what lies between the points nearest `half` that all minimal paths share has to be searched.
    const from = levels[0] + 1;
    const end = half + 1;
    let found: usize | null = null;
    for (let item = end - 1; item >= from; item--) {
      if (this.corridor.room[item].isShared()) {
        found = item;
        break;
      }
    }
    const first = found ?? levels[0];
    if (first > levels[0]) {
      const c = this.corridor.room[first];
      const next = usizeOfInt((c.to - c.lo) | 0);
      alo = usizeOfInt(c.to);
      blo = next;
    }
    if (first === half) {
      const same = ElemCommonPrefix<u32>(subarray(this.a, alo, ahi), subarray(this.b, blo, bhi), atomEq);
      return [alo + same, blo + same];
    }
    const lent: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([half + 1, levels[1]]);
    const lentFrom = lent.value[0];
    const lentEnd = lent.value[1];
    let found2: usize | null = null;
    for (let item = lentFrom; item < lentEnd; item++) {
      if (this.corridor.room[item].isShared()) {
        found2 = item;
        break;
      }
    }
    const last = found2 ?? levels[1];
    if (last < levels[1]) {
      const c = this.corridor.room[last];
      const next = usizeOfInt((c.from - c.lo) | 0);
      ahi = usizeOfInt(c.from);
      bhi = next;
    }
    const n = ahi - alo;
    const m = bhi - blo;
    const distance = last - first;
    if (distance >= MIN_DISTANCE && Math.min(n, m) > 0) {
      const to = last + 1;
      const count = to - first;
      let sum: usize = 0;
      for (let i = 0; i < count; i++) {
        const c = this.corridor.room[first + i];
        sum += Math.min(Math.min(Math.trunc(usizeOfInt((c.hi - c.lo) | 0) / 2), i), distance - i);
      }
      if (sum * WORDS_PER_STEP > words(Math.max(n, m), Math.min(n, m), distance)) {
        const forwardU32 = this.forwardU32([alo, ahi, blo, bhi], distance);
        if (forwardU32.kind === PassKind.Within && forwardU32.value === distance)
          return this.trace([alo, ahi, blo, bhi], [first, last], half, even);
      }
    }
    return this.middleInCorridor([alo, ahi, blo, bhi], [first, last], half, even);
  }

  /** The point at which `middle` would cut a box whose corners are on a minimal path of a box that `bits` solved. */
  splitInCorridorU8(
    this: Pinned<Myers<u8, OfT, Bytes, Buf>>,
    bx: [usize, usize, usize, usize],
    levels: [usize, usize],
  ): [usize, usize] | null {
    let alo: usize = bx[0];
    let ahi: usize = bx[1];
    let blo: usize = bx[2];
    let bhi: usize = bx[3];
    const half = levels[0] + divCeil(levels[1] - levels[0], 2);
    const even = (levels[1] - levels[0]) % 2 === 0;
    // Only what lies between the points nearest `half` that all minimal paths share has to be searched.
    const from = levels[0] + 1;
    const end = half + 1;
    let found: usize | null = null;
    for (let item = end - 1; item >= from; item--) {
      if (this.corridor.room[item].isShared()) {
        found = item;
        break;
      }
    }
    const first = found ?? levels[0];
    if (first > levels[0]) {
      const c = this.corridor.room[first];
      const next = usizeOfInt((c.to - c.lo) | 0);
      alo = usizeOfInt(c.to);
      blo = next;
    }
    if (first === half) {
      const same = u8CommonPrefix(cut(this.a, alo, ahi), cut(this.b, blo, bhi));
      return [alo + same, blo + same];
    }
    const lent: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([half + 1, levels[1]]);
    const lentFrom = lent.value[0];
    const lentEnd = lent.value[1];
    let found2: usize | null = null;
    for (let item = lentFrom; item < lentEnd; item++) {
      if (this.corridor.room[item].isShared()) {
        found2 = item;
        break;
      }
    }
    const last = found2 ?? levels[1];
    if (last < levels[1]) {
      const c = this.corridor.room[last];
      const next = usizeOfInt((c.from - c.lo) | 0);
      ahi = usizeOfInt(c.from);
      bhi = next;
    }
    const n = ahi - alo;
    const m = bhi - blo;
    const distance = last - first;
    if (distance >= MIN_DISTANCE && Math.min(n, m) > 0) {
      const to = last + 1;
      const count = to - first;
      let sum: usize = 0;
      for (let i = 0; i < count; i++) {
        const c = this.corridor.room[first + i];
        sum += Math.min(Math.min(Math.trunc(usizeOfInt((c.hi - c.lo) | 0) / 2), i), distance - i);
      }
      if (sum * WORDS_PER_STEP > words(Math.max(n, m), Math.min(n, m), distance)) {
        const forwardU8 = this.forwardU8([alo, ahi, blo, bhi], distance);
        if (forwardU8.kind === PassKind.Within && forwardU8.value === distance)
          return this.traceU8([alo, ahi, blo, bhi], [first, last], half, even);
      }
    }
    return this.middleInCorridorU8([alo, ahi, blo, bhi], [first, last], half, even);
  }

  /** `middle` on the diagonals of the corridor alone, meeting at level `half`. */
  middleInCorridor<
    T_ extends number,
    OfT extends {
      commonPrefix(a: Lasting<T_[]>, b: Lasting<T_[]>): usize;
      eq(self: T_, other: T_): boolean;
      commonSuffix(a: Lasting<T_[]>, b: Lasting<T_[]>): usize;
    },
  >(
    this: Pinned<Myers<T_, OfT, Lasting<T_[]>, Vec<T_>>>,
    given: [usize, usize, usize, usize],
    given2: [usize, usize],
    half: usize,
    even: boolean,
  ): [usize, usize] | null {
    const [alo, ahi, blo, bhi] = given;
    const [first, last] = given2;
    const a = subarray(this.a, alo, ahi);
    const b = subarray(this.b, blo, bhi);
    const corridor = subarray(this.corridor.room, first, last + 1);
    const n = a.length;
    const m = b.length;
    const delta = (n - m) | 0;
    const distance = (last - first) | 0;
    const origin = ((alo | 0) - (blo | 0)) | 0;
    const forward = (half - first) | 0;
    const reverse = (last - half) | 0;
    const off = (Math.max(forward, reverse) + 1) | 0;
    const size = usizeOfInt(((Math.imul(2, off) | 0) + 1) | 0);
    this.vf.length = 0;
    this.vf.resize(size, NONE);
    const v = subarray(this.vf.room, 0, size);
    v[usizeOfInt(off)] = this.ofT.commonPrefix(a, b) | 0;
    let range: [i32, i32] = [0, 0];
    const end = forward + 1;
    for (let d = 1; d < end; d++) {
      const c = corridor[usizeOfInt(d)];
      const lo = (c.lo - origin) | 0;
      const hi = (c.hi - origin) | 0;
      const left = (distance - d) | 0;
      range = [Math.max(Math.max(lo, 0 - d), (delta - left) | 0), Math.min(Math.min(hi, d), (delta + left) | 0)];
      let k: i32 = range[0];
      while (k <= range[1]) {
        const i = usizeOfInt((k + off) | 0);
        let x: i32 = Math.max((v[i - 1] + 1) | 0, v[i + 1]);
        if (x >= 0 && x <= n && ((x - k) | 0) <= m) {
          const y = (x - k) | 0;
          if (x < n && y < m && this.ofT.eq(at<T_, Lasting<T_[]>>(a, usizeOfInt(x)), at<T_, Lasting<T_[]>>(b, usizeOfInt(y))))
            x = (x + ((1 + (this.ofT.commonPrefix(ViewFrom<T_>(a, usizeOfInt(x) + 1), ViewFrom<T_>(b, usizeOfInt(y) + 1)) | 0)) | 0)) | 0;
          v[i] = x;
        }
        k = (k + 2) | 0;
      }
    }
    const [lo, hi]: [i32, i32] = range;
    this.vb.length = 0;
    this.vb.resize(size, NONE);
    const v2 = subarray(this.vb.room, 0, size);
    v2[usizeOfInt(off)] = this.ofT.commonSuffix(a, b) | 0;
    let range2: [i32, i32] = [0, 0];
    const end2 = reverse + 1;
    for (let d = 1; d < end2; d++) {
      const c = corridor[usizeOfInt((distance - d) | 0)];
      const lo = (((delta + origin) | 0) - c.hi) | 0;
      const hi2 = (((delta + origin) | 0) - c.lo) | 0;
      const left = (distance - d) | 0;
      range2 = [Math.max(Math.max(lo, 0 - d), (delta - left) | 0), Math.min(Math.min(hi2, d), (delta + left) | 0)];
      let k: i32 = range2[0];
      while (k <= range2[1]) {
        const i = usizeOfInt((k + off) | 0);
        let x: i32 = Math.max((v2[i - 1] + 1) | 0, v2[i + 1]);
        // If the further move leaves the grid, no minimal path is on this diagonal after this many edits.
        if (x >= 0 && x <= n && ((x - k) | 0) <= m) {
          const y = (x - k) | 0;
          if (x < n && y < m && this.ofT.eq(revAt(a, usizeOfInt(x)), revAt(b, usizeOfInt(y))))
            x = (x + ((1 + (this.ofT.commonSuffix(revFrom(a, usizeOfInt(x) + 1), revFrom(b, usizeOfInt(y) + 1)) | 0)) | 0)) | 0;
          v2[i] = x;
        }
        k = (k + 2) | 0;
      }
    }
    const end3 = Math.trunc(((hi - lo) | 0) / 2) + 1;
    const all = pinned(new Vec<i32>());
    all.reserve(end3);
    for (let i = 0; i < end3; i++) all.push((lo + (Math.imul(2, i) | 0)) | 0);
    let diagonals: Lasting<i32[]> = all.all();
    let k: i32 | null;
    if (!even) {
      let found: i32 | null = null;
      for (;;) {
        const left = diagonals;
        if (left.length === 0) break;
        diagonals = subarray(left, 1);
        const k = left[0];
        if (
          absI32((delta - k) | 0) <= reverse &&
          ((this.vf.room[usizeOfInt((k + off) | 0)] + this.vb.room[usizeOfInt((((delta - k) | 0) + off) | 0)]) | 0) >= n
        ) {
          found = k;
          break;
        }
      }
      k = found;
    } else {
      let found: i32 | null = null;
      for (;;) {
        const left = diagonals;
        if (left.length === 0) break;
        diagonals = subarray(left, 0, left.length - 1);
        const k = left[left.length - 1];
        if (
          absI32((delta - k) | 0) <= reverse &&
          ((this.vf.room[usizeOfInt((k + off) | 0)] + this.vb.room[usizeOfInt((((delta - k) | 0) + off) | 0)]) | 0) >= n
        ) {
          found = k;
          break;
        }
      }
      k = found;
    }
    if (k === null) return null;
    const item = this.vf.room[usizeOfInt((k + off) | 0)];
    return [alo + usizeOfInt(item), blo + usizeOfInt((item - k) | 0)];
  }

  /** `middle` on the diagonals of the corridor alone, meeting at level `half`. */
  middleInCorridorU8(
    this: Pinned<Myers<u8, OfT, Bytes, Buf>>,
    given: [usize, usize, usize, usize],
    given2: [usize, usize],
    half: usize,
    even: boolean,
  ): [usize, usize] | null {
    const [alo, ahi, blo, bhi] = given;
    const [first, last] = given2;
    const a = cut(this.a, alo, ahi);
    const b = cut(this.b, blo, bhi);
    const corridor = subarray(this.corridor.room, first, last + 1);
    const n = a.length | 0;
    const m = b.length | 0;
    const delta = (n - m) | 0;
    const distance = (last - first) | 0;
    const origin = ((alo | 0) - (blo | 0)) | 0;
    const forward = (half - first) | 0;
    const reverse = (last - half) | 0;
    const off = (Math.max(forward, reverse) + 1) | 0;
    const size = usizeOfInt(((Math.imul(2, off) | 0) + 1) | 0);
    this.vf.length = 0;
    this.vf.resize(size, NONE);
    const v = subarray(this.vf.room, 0, size);
    v[usizeOfInt(off)] = u8CommonPrefix(a, b) | 0;
    let range: [i32, i32] = [0, 0];
    const end = forward + 1;
    for (let d = 1; d < end; d++) {
      const c = corridor[usizeOfInt(d)];
      const lo = (c.lo - origin) | 0;
      const hi = (c.hi - origin) | 0;
      const left = (distance - d) | 0;
      range = [Math.max(Math.max(lo, 0 - d), (delta - left) | 0), Math.min(Math.min(hi, d), (delta + left) | 0)];
      let k: i32 = range[0];
      while (k <= range[1]) {
        const i = usizeOfInt((k + off) | 0);
        let x: i32 = Math.max((v[i - 1] + 1) | 0, v[i + 1]);
        if (x >= 0 && x <= n && ((x - k) | 0) <= m) {
          const y = (x - k) | 0;
          if (x < n && y < m && behaviorEq(at<u8, Bytes>(a, usizeOfInt(x)), at<u8, Bytes>(b, usizeOfInt(y))))
            x = (x + ((1 + (u8CommonPrefix(from_U8(a, usizeOfInt(x) + 1), from_U8(b, usizeOfInt(y) + 1)) | 0)) | 0)) | 0;
          v[i] = x;
        }
        k = (k + 2) | 0;
      }
    }
    const [lo, hi]: [i32, i32] = range;
    this.vb.length = 0;
    this.vb.resize(size, NONE);
    const v2 = subarray(this.vb.room, 0, size);
    v2[usizeOfInt(off)] = u8CommonSuffix(a, b) | 0;
    let range2: [i32, i32] = [0, 0];
    const end2 = reverse + 1;
    for (let d = 1; d < end2; d++) {
      const c = corridor[usizeOfInt((distance - d) | 0)];
      const lo = (((delta + origin) | 0) - c.hi) | 0;
      const hi2 = (((delta + origin) | 0) - c.lo) | 0;
      const left = (distance - d) | 0;
      range2 = [Math.max(Math.max(lo, 0 - d), (delta - left) | 0), Math.min(Math.min(hi2, d), (delta + left) | 0)];
      let k: i32 = range2[0];
      while (k <= range2[1]) {
        const i = usizeOfInt((k + off) | 0);
        let x: i32 = Math.max((v2[i - 1] + 1) | 0, v2[i + 1]);
        // If the further move leaves the grid, no minimal path is on this diagonal after this many edits.
        if (x >= 0 && x <= n && ((x - k) | 0) <= m) {
          const y = (x - k) | 0;
          if (x < n && y < m && behaviorEq(revAt(a, usizeOfInt(x)), revAt(b, usizeOfInt(y))))
            x = (x + ((1 + (u8CommonSuffix(revFrom_U8(a, usizeOfInt(x) + 1), revFrom_U8(b, usizeOfInt(y) + 1)) | 0)) | 0)) | 0;
          v2[i] = x;
        }
        k = (k + 2) | 0;
      }
    }
    const end3 = Math.trunc(((hi - lo) | 0) / 2) + 1;
    const all = pinned(new Vec<i32>());
    all.reserve(end3);
    for (let i = 0; i < end3; i++) all.push((lo + (Math.imul(2, i) | 0)) | 0);
    let diagonals = all.all();
    let k: i32 | null;
    if (!even) {
      let found: i32 | null = null;
      for (;;) {
        const left = diagonals;
        if (left.length === 0) break;
        diagonals = subarray(left, 1);
        const k = left[0];
        if (
          absI32((delta - k) | 0) <= reverse &&
          ((this.vf.room[usizeOfInt((k + off) | 0)] + this.vb.room[usizeOfInt((((delta - k) | 0) + off) | 0)]) | 0) >= n
        ) {
          found = k;
          break;
        }
      }
      k = found;
    } else {
      let found: i32 | null = null;
      for (;;) {
        const left = diagonals;
        if (left.length === 0) break;
        diagonals = subarray(left, 0, left.length - 1);
        const k = left[left.length - 1];
        if (
          absI32((delta - k) | 0) <= reverse &&
          ((this.vf.room[usizeOfInt((k + off) | 0)] + this.vb.room[usizeOfInt((((delta - k) | 0) + off) | 0)]) | 0) >= n
        ) {
          found = k;
          break;
        }
      }
      k = found;
    }
    if (k === null) return null;
    const item = this.vf.room[usizeOfInt((k + off) | 0)];
    return [alo + usizeOfInt(item), blo + usizeOfInt((item - k) | 0)];
  }

  /**
   * Patience-style split: tokens that occur exactly once on each side of
   * the box, taken in their longest jointly-increasing run, are fixed as
   * matches and the box is cut at each — but only if that run covers a
   * good part of the box, since a sparse set of "unique" matches in mostly
   * unrelated text is noise, not structure. Returns false if not applied.
   */
  splitAtAnchors<OfT extends { id(self: T_): usize }>(
    this: Pinned<Myers<T_, OfT, U, V>>,
    alo: usize,
    ahi: usize,
    blo: usize,
    bhi: usize,
    stack: Pinned<Vec<Job>>,
  ): boolean {
    const keep = this.corridor.length;
    const probe = this.policy.probe;
    this.workLeft -= ahi - alo + (bhi - blo);
    const a = this.a;
    const b = this.b;
    if (this.anchors === null) {
      let best: usize | null = null;
      let top: usize | null = null;
      for (const item of a) {
        const id = this.ofT.id(item);
        if (top === null || orderOf(id, top) >= 0) {
          best = id;
          top = id;
        }
      }
      for (const item of b) {
        const id = this.ofT.id(item);
        if (top === null || orderOf(id, top) >= 0) {
          best = id;
          top = id;
        }
      }
      this.anchors = Anchors.new(1 + (best ?? 0));
    }
    const an = this.anchors;
    const all = this.a;
    for (let i = alo; i < ahi; i++) {
      const t = all[i];
      const at = this.ofT.id(t);
      an.countA.room[at] = (an.countA.room[at] + 1) >>> 0;
    }
    const b2 = this.b;
    const count = bhi - blo;
    for (let j = 0; j < count; j++) {
      const t = b2[blo + j];
      const id = this.ofT.id(t);
      an.countB.room[id] = (an.countB.room[id] + 1) >>> 0;
      an.posB.room[id] = (blo + j) >>> 0;
    }
    an.pairs.length = 0;
    const a2 = this.a;
    const count2 = ahi - alo;
    for (let i = 0; i < count2; i++) {
      const t = a2[alo + i];
      const id = this.ofT.id(t);
      if (an.countA.room[id] === 1 && an.countB.room[id] === 1) an.pairs.push([(alo + i) >>> 0, an.posB.room[id]]);
    }
    const a3 = this.a;
    for (let i = alo; i < ahi; i++) {
      const t = a3[i];
      an.countA.room[this.ofT.id(t)] = 0;
    }
    const b3 = this.b;
    for (let i = blo; i < bhi; i++) {
      const t = b3[i];
      an.countB.room[this.ofT.id(t)] = 0;
    }
    return an.split([alo, ahi, blo, bhi], probe, keep, stack);
  }

  /**
   * Patience-style split: tokens that occur exactly once on each side of
   * the box, taken in their longest jointly-increasing run, are fixed as
   * matches and the box is cut at each — but only if that run covers a
   * good part of the box, since a sparse set of "unique" matches in mostly
   * unrelated text is noise, not structure. Returns false if not applied.
   */
  splitAtAnchorsU8(this: Pinned<Myers<T_, OfT, U, V>>, alo: usize, ahi: usize, blo: usize, bhi: usize, stack: Pinned<Vec<Job>>): boolean {
    const keep = this.corridor.length;
    const probe = this.policy.probe;
    this.workLeft -= ahi - alo + (bhi - blo);
    const { a, b } = this;
    if (this.anchors === null) {
      let best: usize | null = null;
      let top: usize | null = null;
      {
        for (const item of a) {
          const id2 = u8Id(item);
          if (top === null || orderOf(id2, top) >= 0) {
            best = id2;
            top = id2;
          }
        }
        for (const item of b) {
          const id2 = u8Id(item);
          if (top === null || orderOf(id2, top) >= 0) {
            best = id2;
            top = id2;
          }
        }
      }
      this.anchors = Anchors.new(1 + (best ?? 0));
    }
    const an = this.anchors!;
    const all = this.a;
    for (let i = alo; i < ahi; i++) {
      const t = all[i];
      const at = u8Id(t);
      an.countA.room[at] = (an.countA.room[at] + 1) >>> 0;
    }
    const b2 = this.b;
    const count = bhi - blo;
    for (let j = 0; j < count; j++) {
      const t = b2[blo + j];
      const id = u8Id(t);
      an.countB.room[id] = (an.countB.room[id] + 1) >>> 0;
      an.posB.room[id] = (blo + j) >>> 0;
    }
    an.pairs.length = 0;
    const a2 = this.a;
    const count2 = ahi - alo;
    for (let i = 0; i < count2; i++) {
      const t = a2[alo + i];
      const id = u8Id(t);
      if (an.countA.room[id] === 1 && an.countB.room[id] === 1) an.pairs.push([(alo + i) >>> 0, an.posB.room[id]]);
    }
    const a3 = this.a;
    for (let i = alo; i < ahi; i++) {
      const t = a3[i];
      an.countA.room[u8Id(t)] = 0;
    }
    const b3 = this.b;
    for (let i = blo; i < bhi; i++) {
      const t = b3[i];
      an.countB.room[u8Id(t)] = 0;
    }
    return an.split([alo, ahi, blo, bhi], probe, keep, stack);
  }

  /**
   * Bidirectional search for a point on an optimal edit path through the box
   * `a[alo..ahi] × b[blo..bhi]`, giving up after `depth` steps from each
   * end. The box must have no common prefix or suffix and both sides must
   * be non-empty.
   *
   * `bits` has to find the same points. With D edits in all and d = D / 2 rounded up, it is
   * `Exact` if d ≤ `depth`: of the diagonals with a point d edits from the start and D - d
   * from the end, the lowest if D is odd, the highest if even, and there the last point at
   * most d edits from the start.
   *
   * Else each `Greedy` point is, of the points at most `depth` edits from its corner, the one
   * past the most elements of `a` and `b` together; of several, the one past the fewest of
   * `a`. (A diagonal can fall short of its furthest point only if a move leaves the grid,
   * and then a point on that edge is further.)
   */
  middle<
    T_ extends number,
    OfT extends {
      eq(self: T_, other: T_): boolean;
      commonPrefix(a: Lasting<T_[]>, b: Lasting<T_[]>): usize;
      commonSuffix(a: Lasting<T_[]>, b: Lasting<T_[]>): usize;
    },
  >(this: Pinned<Myers<T_, OfT, Lasting<T_[]>, Vec<T_>>>, bx: [usize, usize, usize, usize], depth: usize): Split {
    "use inline";
    const ref = new Ref<usize>(depth);
    const result = this.middleWithPatience(bx, ref, depth);
    depth = ref.value;
    return result;
  }

  /**
   * Bidirectional search for a point on an optimal edit path through the box
   * `a[alo..ahi] × b[blo..bhi]`, giving up after `depth` steps from each
   * end. The box must have no common prefix or suffix and both sides must
   * be non-empty.
   *
   * `bits` has to find the same points. With D edits in all and d = D / 2 rounded up, it is
   * `Exact` if d ≤ `depth`: of the diagonals with a point d edits from the start and D - d
   * from the end, the lowest if D is odd, the highest if even, and there the last point at
   * most d edits from the start.
   *
   * Else each `Greedy` point is, of the points at most `depth` edits from its corner, the one
   * past the most elements of `a` and `b` together; of several, the one past the fewest of
   * `a`. (A diagonal can fall short of its furthest point only if a move leaves the grid,
   * and then a point on that edge is further.)
   */
  middleU8(this: Pinned<Myers<u8, OfT, Bytes, Buf>>, bx: [usize, usize, usize, usize], depth: usize): Split {
    "use inline";
    const ref = new Ref<usize>(depth);
    const result = this.middleWithPatienceU8(bx, ref, depth);
    depth = ref.value;
    return result;
  }

  /**
   * `middle`, which raises `depth` to `patience` if it has found few matches by then, as next to a block that was
   * moved. Such steps take far less than `WORDS_PER_STEP`.
   */
  middleWithPatience<
    T_ extends number,
    OfT extends {
      eq(self: T_, other: T_): boolean;
      commonPrefix(a: Lasting<T_[]>, b: Lasting<T_[]>): usize;
      commonSuffix(a: Lasting<T_[]>, b: Lasting<T_[]>): usize;
    },
  >(this: Pinned<Myers<T_, OfT, Lasting<T_[]>, Vec<T_>>>, given: [usize, usize, usize, usize], depth: Ref<usize>, patience: usize): Split {
    const [alo, ahi, blo, bhi] = given;
    const ra = subarray(this.a, alo, ahi);
    const rb = subarray(this.b, blo, bhi);
    const n = ra.length;
    const m = rb.length;
    const delta = n - m;
    const dmax = Math.trunc(((((n + m) | 0) + 1) | 0) / 2);
    const bmax = Math.min(dmax, patience | 0);
    // Diagonals k ∈ [-bmax-1, bmax+1] are addressable.
    const off = (bmax + 1) | 0;
    const size = usizeOfInt(((Math.imul(2, bmax) | 0) + 3) | 0);
    this.vf.length = 0;
    this.vf.resize(size, NONE);
    this.vb.length = 0;
    this.vb.resize(size, NONE);
    const vf = subarray(this.vf.room, 0, size);
    const vb = subarray(this.vb.room, 0, size);
    vf[usizeOfInt((off + 1) | 0)] = 0;
    vb[usizeOfInt((off + 1) | 0)] = 0;
    // If the total length is odd the fronts can only meet during the
    // forward phase, otherwise only during the reverse phase.
    const front = (delta & 1) !== 0;
    let d: i32 = 0;
    let x: [[i32, i32], [i32, i32]];
    for (;;) {
      const last = Math.min(bmax, depth.value | 0);
      if (front) {
        while (d <= last) {
          const range = diagRange(d, n, m);
          let k: i32 = range[0];
          const kmax = range[1];
          const clo = (delta - ((d - 1) | 0)) | 0;
          const chi = (delta + ((d - 1) | 0)) | 0;
          let lim: i32 = n < ((m + k) | 0) ? n : (m + k) | 0;
          let i: usize = usizeOfInt((k + off) | 0);
          let lo: i32 = vf[i - 1];
          while (k <= kmax) {
            const hi = vf[i + 1];
            let x: i32 = ((lo + 1) | 0) > hi ? (lo + 1) | 0 : hi;
            if (x > lim) x = lim;
            if (x >= 0) {
              const y = (x - k) | 0;
              if (x < n && y < m && this.ofT.eq(at<T_, Lasting<T_[]>>(ra, usizeOfInt(x)), at<T_, Lasting<T_[]>>(rb, usizeOfInt(y))))
                x =
                  (x + ((1 + (this.ofT.commonPrefix(ViewFrom<T_>(ra, usizeOfInt(x) + 1), ViewFrom<T_>(rb, usizeOfInt(y) + 1)) | 0)) | 0)) |
                  0;
              vf[i] = x;
              if (k >= clo && k <= chi) {
                const item = vb[usizeOfInt((((delta - k) | 0) + off) | 0)];
                if (item >= 0 && ((x + item) | 0) >= n) {
                  return {
                    kind: SplitKind.Exact,
                    first: [alo + usizeOfInt(x), blo + usizeOfInt((x - k) | 0)],
                    second: 2 * usizeOfInt(d) - 1,
                  };
                }
              }
            }
            lo = hi;
            k = (k + 2) | 0;
            i += 2;
            lim = ((lim + 2) | 0) < n ? (lim + 2) | 0 : n;
          }
          // Both phases are the same walk; the reverse one runs on the mirrored
          // sequences (x = elements consumed from the end of `a`), so forward
          // diagonal k corresponds to reverse diagonal delta - k. `$check` is
          // whether paths of this phase can meet the other phase's paths, which
          // live on its diagonals |delta - k| ≤ $cd.
          const diagRange2 = diagRange(d, n, m);
          let k2: i32 = diagRange2[0];
          const kmax2 = diagRange2[1];
          const clo2 = (delta - d) | 0;
          const chi2 = (delta + d) | 0;
          // x ≤ lim keeps (x, y) on the grid; lim = min(n, m + k).
          let lim2: i32 = n < ((m + k2) | 0) ? n : (m + k2) | 0;
          let i2: usize = usizeOfInt((k2 + off) | 0);
          let vbLo: i32 = vb[i2 - 1];
          while (k2 <= kmax2) {
            const hi = vb[i2 + 1];
            // Furthest of: step right from diagonal k-1, step down from
            // k+1. NONE stays negative through the +1.
            // Next to a diagonal that has come to the edge of the grid, the
            // edge takes one step more. No shortest path goes there.
            let x: i32 = ((vbLo + 1) | 0) > hi ? (vbLo + 1) | 0 : hi;
            if (x > lim2) x = lim2;
            if (x >= 0) {
              const y = (x - k2) | 0;
              if (x < n && y < m && this.ofT.eq(revAt(ra, usizeOfInt(x)), revAt(rb, usizeOfInt(y))))
                x = (x + ((1 + (this.ofT.commonSuffix(revFrom(ra, usizeOfInt(x) + 1), revFrom(rb, usizeOfInt(y) + 1)) | 0)) | 0)) | 0;
              vb[i2] = x;
            }
            vbLo = hi;
            k2 = (k2 + 2) | 0;
            i2 += 2;
            lim2 = ((lim2 + 2) | 0) < n ? (lim2 + 2) | 0 : n;
          }
          d = (d + 1) | 0;
        }
      } else {
        while (d <= last) {
          const range = diagRange(d, n, m);
          let k: i32 = range[0];
          const kmax = range[1];
          const clo = (delta - ((d - 1) | 0)) | 0;
          const chi = (delta + ((d - 1) | 0)) | 0;
          let lim: i32 = n < ((m + k) | 0) ? n : (m + k) | 0;
          let i: usize = usizeOfInt((k + off) | 0);
          let lo: i32 = vf[i - 1];
          while (k <= kmax) {
            const hi = vf[i + 1];
            let x: i32 = ((lo + 1) | 0) > hi ? (lo + 1) | 0 : hi;
            if (x > lim) x = lim;
            if (x >= 0) {
              const y = (x - k) | 0;
              if (x < n && y < m && this.ofT.eq(at<T_, Lasting<T_[]>>(ra, usizeOfInt(x)), at<T_, Lasting<T_[]>>(rb, usizeOfInt(y))))
                x =
                  (x + ((1 + (this.ofT.commonPrefix(ViewFrom<T_>(ra, usizeOfInt(x) + 1), ViewFrom<T_>(rb, usizeOfInt(y) + 1)) | 0)) | 0)) |
                  0;
              vf[i] = x;
            }
            lo = hi;
            k = (k + 2) | 0;
            i += 2;
            lim = ((lim + 2) | 0) < n ? (lim + 2) | 0 : n;
          }
          const diagRange2 = diagRange(d, n, m);
          let k2: i32 = diagRange2[0];
          const kmax2 = diagRange2[1];
          const clo2 = (delta - d) | 0;
          const chi2 = (delta + d) | 0;
          let lim2: i32 = n < ((m + k2) | 0) ? n : (m + k2) | 0;
          let i2: usize = usizeOfInt((k2 + off) | 0);
          let vbLo: i32 = vb[i2 - 1];
          while (k2 <= kmax2) {
            const hi = vb[i2 + 1];
            let x: i32 = ((vbLo + 1) | 0) > hi ? (vbLo + 1) | 0 : hi;
            if (x > lim2) x = lim2;
            if (x >= 0) {
              const y = (x - k2) | 0;
              if (x < n && y < m && this.ofT.eq(revAt(ra, usizeOfInt(x)), revAt(rb, usizeOfInt(y))))
                x = (x + ((1 + (this.ofT.commonSuffix(revFrom(ra, usizeOfInt(x) + 1), revFrom(rb, usizeOfInt(y) + 1)) | 0)) | 0)) | 0;
              vb[i2] = x;
              if (k2 >= clo2 && k2 <= chi2) {
                const item = vf[usizeOfInt((((delta - k2) | 0) + off) | 0)];
                if (item >= 0 && ((x + item) | 0) >= n) {
                  const k = (delta - k2) | 0;
                  const vfItem = vf[usizeOfInt((k + off) | 0)];
                  return {
                    kind: SplitKind.Exact,
                    first: [alo + usizeOfInt(vfItem), blo + usizeOfInt((vfItem - k) | 0)],
                    second: 2 * usizeOfInt(d),
                  };
                }
              }
            }
            vbLo = hi;
            k2 = (k2 + 2) | 0;
            i2 += 2;
            lim2 = ((lim2 + 2) | 0) < n ? (lim2 + 2) | 0 : n;
          }
          d = (d + 1) | 0;
        }
      }
      // With an unrestricted search the fronts always meet.
      let best: [i32, i32, i32] = [-1, 0, 0];
      const from = 0 - bmax;
      const end = bmax + 1;
      for (let k = from; k < end; k++) {
        const item = vf[usizeOfInt((k + off) | 0)];
        if (item >= 0 && ((item - k) | 0) <= m && (((Math.imul(2, item) | 0) - k) | 0) > best[0])
          best = [((Math.imul(2, item) | 0) - k) | 0, item, (item - k) | 0];
      }
      const [, bestX, x2] = best;
      // Each diagonal holds its furthest point; pick the one with the
      // most progress (x + y = 2x - k) in each direction.
      let best2: [i32, i32, i32] = [-1, 0, 0];
      const from2 = 0 - bmax;
      const end2 = bmax + 1;
      for (let k = from2; k < end2; k++) {
        const item = vb[usizeOfInt((k + off) | 0)];
        if (item >= 0 && ((item - k) | 0) <= m && (((Math.imul(2, item) | 0) - k) | 0) > best2[0])
          best2 = [((Math.imul(2, item) | 0) - k) | 0, item, (item - k) | 0];
      }
      const [, r, r2] = best2;
      if (last === bmax || ((((((bestX + x2) | 0) + r) | 0) + r2) | 0) > (Math.imul(4, last) | 0)) {
        x = [
          [bestX, x2],
          [r, r2],
        ];
        break;
      }
      depth.value = patience;
    }
    const fx = x[0][0];
    const fy = x[0][1];
    const bx = x[1][0];
    const by = x[1][1];
    return {
      kind: SplitKind.Greedy,
      first: [alo + usizeOfInt(fx), blo + usizeOfInt(fy)],
      second: [alo + usizeOfInt((n - bx) | 0), blo + usizeOfInt((m - by) | 0)],
    };
  }

  /**
   * `middle`, which raises `depth` to `patience` if it has found few matches by then, as next to a block that was
   * moved. Such steps take far less than `WORDS_PER_STEP`.
   */
  middleWithPatienceU8(
    this: Pinned<Myers<u8, OfT, Bytes, Buf>>,
    given: [usize, usize, usize, usize],
    depth: Ref<usize>,
    patience: usize,
  ): Split {
    const [alo, ahi, blo, bhi] = given;
    const a = cut(this.a, alo, ahi);
    const b = cut(this.b, blo, bhi);
    const n = a.length | 0;
    const m = b.length | 0;
    const delta = (n - m) | 0;
    const dmax = Math.trunc(((((n + m) | 0) + 1) | 0) / 2);
    const bmax = Math.min(dmax, patience | 0);
    // Diagonals k ∈ [-bmax-1, bmax+1] are addressable.
    const off = (bmax + 1) | 0;
    const size = usizeOfInt(((Math.imul(2, bmax) | 0) + 3) | 0);
    this.vf.length = 0;
    this.vf.resize(size, NONE);
    this.vb.length = 0;
    this.vb.resize(size, NONE);
    const vf = subarray(this.vf.room, 0, size);
    const vb = subarray(this.vb.room, 0, size);
    vf[usizeOfInt((off + 1) | 0)] = 0;
    vb[usizeOfInt((off + 1) | 0)] = 0;
    // If the total length is odd the fronts can only meet during the
    // forward phase, otherwise only during the reverse phase.
    const front = (delta & 1) !== 0;
    let d: i32 = 0;
    let x: [[i32, i32], [i32, i32]];
    for (;;) {
      const last = Math.min(bmax, depth.value | 0);
      if (front) {
        while (d <= last) {
          const range = diagRange(d, n, m);
          let k: i32 = range[0];
          const kmax = range[1];
          const clo = (delta - ((d - 1) | 0)) | 0;
          const chi = (delta + ((d - 1) | 0)) | 0;
          let lim: i32 = n < ((m + k) | 0) ? n : (m + k) | 0;
          let i: usize = usizeOfInt((k + off) | 0);
          let lo: i32 = vf[i - 1];
          while (k <= kmax) {
            const hi = vf[i + 1];
            let x: i32 = ((lo + 1) | 0) > hi ? (lo + 1) | 0 : hi;
            if (x > lim) x = lim;
            if (x >= 0) {
              const y = (x - k) | 0;
              if (x < n && y < m && behaviorEq(at<u8, Bytes>(a, usizeOfInt(x)), at<u8, Bytes>(b, usizeOfInt(y))))
                x = (x + ((1 + (u8CommonPrefix(from_U8(a, usizeOfInt(x) + 1), from_U8(b, usizeOfInt(y) + 1)) | 0)) | 0)) | 0;
              vf[i] = x;
              if (k >= clo && k <= chi) {
                const item = vb[usizeOfInt((((delta - k) | 0) + off) | 0)];
                if (item >= 0 && ((x + item) | 0) >= n) {
                  return {
                    kind: SplitKind.Exact,
                    first: [alo + usizeOfInt(x), blo + usizeOfInt((x - k) | 0)],
                    second: 2 * usizeOfInt(d) - 1,
                  };
                }
              }
            }
            lo = hi;
            k = (k + 2) | 0;
            i += 2;
            lim = ((lim + 2) | 0) < n ? (lim + 2) | 0 : n;
          }
          // Both phases are the same walk; the reverse one runs on the mirrored
          // sequences (x = elements consumed from the end of `a`), so forward
          // diagonal k corresponds to reverse diagonal delta - k. `$check` is
          // whether paths of this phase can meet the other phase's paths, which
          // live on its diagonals |delta - k| ≤ $cd.
          const diagRange2 = diagRange(d, n, m);
          let k2: i32 = diagRange2[0];
          const kmax2 = diagRange2[1];
          const clo2 = (delta - d) | 0;
          const chi2 = (delta + d) | 0;
          // x ≤ lim keeps (x, y) on the grid; lim = min(n, m + k).
          let lim2: i32 = n < ((m + k2) | 0) ? n : (m + k2) | 0;
          let i2: usize = usizeOfInt((k2 + off) | 0);
          let vbLo: i32 = vb[i2 - 1];
          while (k2 <= kmax2) {
            const hi = vb[i2 + 1];
            // Furthest of: step right from diagonal k-1, step down from
            // k+1. NONE stays negative through the +1.
            // Next to a diagonal that has come to the edge of the grid, the
            // edge takes one step more. No shortest path goes there.
            let x: i32 = ((vbLo + 1) | 0) > hi ? (vbLo + 1) | 0 : hi;
            if (x > lim2) x = lim2;
            if (x >= 0) {
              const y = (x - k2) | 0;
              if (x < n && y < m && behaviorEq(revAt(a, usizeOfInt(x)), revAt(b, usizeOfInt(y))))
                x = (x + ((1 + (u8CommonSuffix(revFrom_U8(a, usizeOfInt(x) + 1), revFrom_U8(b, usizeOfInt(y) + 1)) | 0)) | 0)) | 0;
              vb[i2] = x;
            }
            vbLo = hi;
            k2 = (k2 + 2) | 0;
            i2 += 2;
            lim2 = ((lim2 + 2) | 0) < n ? (lim2 + 2) | 0 : n;
          }
          d = (d + 1) | 0;
        }
      } else {
        while (d <= last) {
          const range = diagRange(d, n, m);
          let k: i32 = range[0];
          const kmax = range[1];
          const clo = (delta - ((d - 1) | 0)) | 0;
          const chi = (delta + ((d - 1) | 0)) | 0;
          let lim: i32 = n < ((m + k) | 0) ? n : (m + k) | 0;
          let i: usize = usizeOfInt((k + off) | 0);
          let lo: i32 = vf[i - 1];
          while (k <= kmax) {
            const hi = vf[i + 1];
            let x: i32 = ((lo + 1) | 0) > hi ? (lo + 1) | 0 : hi;
            if (x > lim) x = lim;
            if (x >= 0) {
              const y = (x - k) | 0;
              if (x < n && y < m && behaviorEq(at<u8, Bytes>(a, usizeOfInt(x)), at<u8, Bytes>(b, usizeOfInt(y))))
                x = (x + ((1 + (u8CommonPrefix(from_U8(a, usizeOfInt(x) + 1), from_U8(b, usizeOfInt(y) + 1)) | 0)) | 0)) | 0;
              vf[i] = x;
            }
            lo = hi;
            k = (k + 2) | 0;
            i += 2;
            lim = ((lim + 2) | 0) < n ? (lim + 2) | 0 : n;
          }
          const diagRange2 = diagRange(d, n, m);
          let k2: i32 = diagRange2[0];
          const kmax2 = diagRange2[1];
          const clo2 = (delta - d) | 0;
          const chi2 = (delta + d) | 0;
          let lim2: i32 = n < ((m + k2) | 0) ? n : (m + k2) | 0;
          let i2: usize = usizeOfInt((k2 + off) | 0);
          let vbLo: i32 = vb[i2 - 1];
          while (k2 <= kmax2) {
            const hi = vb[i2 + 1];
            let x: i32 = ((vbLo + 1) | 0) > hi ? (vbLo + 1) | 0 : hi;
            if (x > lim2) x = lim2;
            if (x >= 0) {
              const y = (x - k2) | 0;
              if (x < n && y < m && behaviorEq(revAt(a, usizeOfInt(x)), revAt(b, usizeOfInt(y))))
                x = (x + ((1 + (u8CommonSuffix(revFrom_U8(a, usizeOfInt(x) + 1), revFrom_U8(b, usizeOfInt(y) + 1)) | 0)) | 0)) | 0;
              vb[i2] = x;
              if (k2 >= clo2 && k2 <= chi2) {
                const item = vf[usizeOfInt((((delta - k2) | 0) + off) | 0)];
                if (item >= 0 && ((x + item) | 0) >= n) {
                  const k = (delta - k2) | 0;
                  const vfItem = vf[usizeOfInt((k + off) | 0)];
                  return {
                    kind: SplitKind.Exact,
                    first: [alo + usizeOfInt(vfItem), blo + usizeOfInt((vfItem - k) | 0)],
                    second: 2 * usizeOfInt(d),
                  };
                }
              }
            }
            vbLo = hi;
            k2 = (k2 + 2) | 0;
            i2 += 2;
            lim2 = ((lim2 + 2) | 0) < n ? (lim2 + 2) | 0 : n;
          }
          d = (d + 1) | 0;
        }
      }
      // With an unrestricted search the fronts always meet.
      let best: [i32, i32, i32] = [-1, 0, 0];
      const from = 0 - bmax;
      const end = bmax + 1;
      for (let k = from; k < end; k++) {
        const item = vf[usizeOfInt((k + off) | 0)];
        if (item >= 0 && ((item - k) | 0) <= m && (((Math.imul(2, item) | 0) - k) | 0) > best[0])
          best = [((Math.imul(2, item) | 0) - k) | 0, item, (item - k) | 0];
      }
      const [, bestX, x2] = best;
      // Each diagonal holds its furthest point; pick the one with the
      // most progress (x + y = 2x - k) in each direction.
      let best2: [i32, i32, i32] = [-1, 0, 0];
      const from2 = 0 - bmax;
      const end2 = bmax + 1;
      for (let k = from2; k < end2; k++) {
        const item = vb[usizeOfInt((k + off) | 0)];
        if (item >= 0 && ((item - k) | 0) <= m && (((Math.imul(2, item) | 0) - k) | 0) > best2[0])
          best2 = [((Math.imul(2, item) | 0) - k) | 0, item, (item - k) | 0];
      }
      const [, r, r2] = best2;
      if (last === bmax || ((((((bestX + x2) | 0) + r) | 0) + r2) | 0) > (Math.imul(4, last) | 0)) {
        x = [
          [bestX, x2],
          [r, r2],
        ];
        break;
      }
      depth.value = patience;
    }
    const fx = x[0][0];
    const fy = x[0][1];
    const bx = x[1][0];
    const by = x[1][1];
    return {
      kind: SplitKind.Greedy,
      first: [alo + usizeOfInt(fx), blo + usizeOfInt(fy)],
      second: [alo + usizeOfInt((n - bx) | 0), blo + usizeOfInt((m - by) | 0)],
    };
  }
}

class MyersScratch implements Value {
  constructor(
    readonly vf: Inline<Pinned<Vec<i32>>>,
    readonly vb: Inline<Pinned<Vec<i32>>>,
    readonly stack: Inline<Pinned<Vec<Job>>>,
    public bits: Pinned<TextDiffBits> | null,
    readonly corridor: Inline<Pinned<Vec<Level>>>,
  ) {}

  moved(): MyersScratch {
    return new MyersScratch(this.vf.moved(), this.vb.moved(), this.stack.moved(), this.bits, this.corridor.moved());
  }

  become(this: Pinned<MyersScratch>, other: MyersScratch): void {
    this.vf.become(other.vf);
    this.vb.become(other.vb);
    this.stack.become(other.stack);
    this.bits = other.bits;
    this.corridor.become(other.corridor);
  }

  static default(): MyersScratch {
    "use inline";
    return new MyersScratch(
      /* vf */ new Vec<i32>(),
      /* vb */ new Vec<i32>(),
      /* stack */ new Vec<Job>(),
      /* bits */ null,
      /* corridor */ new Vec<Level>(),
    );
  }
}

/** Scratch for the unique-token anchor split (line mode only). */
class Anchors implements Value {
  constructor(
    readonly countA: Inline<Pinned<Vec<u32>>>,
    readonly countB: Inline<Pinned<Vec<u32>>>,
    readonly posB: Inline<Pinned<Vec<u32>>>,
    readonly pairs: Inline<Pinned<Vec<[u32, u32]>>>,
    readonly tails: Inline<Pinned<Vec<u32>>>,
    readonly prev: Inline<Pinned<Vec<u32>>>,
  ) {}

  static new(ids: usize): Anchors {
    "use inline";
    return new Anchors(
      /* countA */ vecOf<u32>(filled<u32>(ids, 0)),
      /* countB */ vecOf<u32>(filled<u32>(ids, 0)),
      /* posB */ vecOf<u32>(filled<u32>(ids, 0)),
      /* pairs */ new Vec<[u32, u32]>(),
      /* tails */ new Vec<u32>(),
      /* prev */ new Vec<u32>(),
    );
  }

  /** Queues the boxes between the longest run of `pairs` that is in order on both sides, if that is long enough. */
  split(this: Pinned<Anchors>, given: [usize, usize, usize, usize], probe: usize, keep: usize, stack: Pinned<Vec<Job>>): boolean {
    const [alo, ahi, blo, bhi] = given;
    const needed = Math.max(Math.trunc(Math.min(ahi - alo, bhi - blo) / ANCHOR_COVERAGE), 1);
    if (this.pairs.length < needed) return false;
    // Longest increasing subsequence of `pairs` by b-position (a is
    // already increasing). tails[k] = index of the pair ending the best
    // run of length k+1; prev[] threads the chosen run back.
    this.tails.length = 0;
    this.prev.length = 0;
    this.prev.resize(this.pairs.length, 0xffffffff);
    const all = this.pairs.all();
    for (let idx = 0; idx < all.length; idx++) {
      const j = all[idx][1];
      const pos = partitionPoint(this.tails.room, 0, this.tails.length, given => this.pairs.room[given][1] < j);
      if (pos > 0) this.prev.room[idx] = this.tails.room[pos - 1];
      if (pos === this.tails.length) this.tails.push(idx >>> 0);
      else this.tails.room[pos] = idx >>> 0;
    }
    if (!(this.tails.length > 0 && this.tails.length >= needed)) return false;
    let cur: u32 = this.tails.room[this.tails.length - 1];
    // Reuse `tails` to hold the run itself, last to first.
    this.tails.length = 0;
    while (cur !== 0xffffffff) {
      this.tails.push(cur);
      cur = this.prev.room[cur];
    }
    let ea: usize = ahi;
    let eb: usize = bhi;
    for (const pi of this.tails.all()) {
      const [i, j] = this.pairs.room[pi];
      const alo = i + 1;
      const blo = j + 1;
      if (alo < ea || blo < eb) stack.push(Job.new([alo, blo], [ea, eb], probe, true, keep));
      ea = i;
      eb = j;
    }
    if (alo < ea || blo < eb) stack.push(Job.new([alo, blo], [ea, eb], probe, true, keep));
    return true;
  }
}

/** A sub-box `a[alo..ahi] × b[blo..bhi]` still to be solved. There can be one for each anchor. */
class Job implements Value {
  constructor(
    readonly alo: u32,
    readonly ahi: u32,
    readonly blo: u32,
    readonly bhi: u32,
    readonly probe: u32,
    /**
     * Whether an exhaustive attempt is still allowed in this box; false
     * below a greedy cut, where the result is approximate anyway.
     */
    readonly exhaustive: boolean,
    /**
     * For a box whose corners are on a minimal path of a box that `bits`
     * solved: its first and last entry of `corridor`, which are as far apart
     * as it has edits.
     */
    readonly levels: [u32, u32] | null,
    /** The box has at least this many edits. */
    readonly least: u32,
    /** How much of `corridor` this box and those below it on the stack need. */
    readonly keep: u32,
  ) {}

  withLevels(value: [u32, u32] | null): Job {
    "use inline";
    return new Job(this.alo, this.ahi, this.blo, this.bhi, this.probe, this.exhaustive, /* levels */ value, this.least, this.keep);
  }

  withLeast(value: u32): Job {
    "use inline";
    return new Job(this.alo, this.ahi, this.blo, this.bhi, this.probe, this.exhaustive, this.levels, /* least */ value, this.keep);
  }

  static new(given: [usize, usize], given2: [usize, usize], probe: usize, exhaustive: boolean, keep: usize): Job {
    const [alo, blo] = given;
    const [ahi, bhi] = given2;
    return new Job(alo >>> 0, ahi >>> 0, blo >>> 0, bhi >>> 0, probe >>> 0, exhaustive, /* levels */ null, /* least */ 0, keep >>> 0);
  }
}

/** Moves what `Bits::trace` gave for a box to the box's place. `swapped`: it took `b` for `a`. */
function toWhole(corridor: Lasting<Level[]>, at: [usize, usize], given: [usize, usize], swapped: boolean): [usize, usize] {
  const [alo, blo] = given;
  const origin = ((alo | 0) - (blo | 0)) | 0;
  for (let i = 0; i < corridor.length; i++) {
    if (swapped)
      corridor[i] = new Level(
        /* lo */ 0 - corridor[i].hi,
        /* hi */ 0 - corridor[i].lo,
        (corridor[i].from - corridor[i].lo) | 0,
        (corridor[i].to - corridor[i].lo) | 0,
      );
    corridor[i] = corridor[i].withLo((corridor[i].lo + origin) | 0);
    corridor[i] = corridor[i].withHi((corridor[i].hi + origin) | 0);
    corridor[i] = corridor[i].withFrom((corridor[i].from + (alo | 0)) | 0);
    corridor[i] = corridor[i].withTo((corridor[i].to + (alo | 0)) | 0);
  }
  let x: usize;
  let y: usize;
  if (swapped) {
    x = at[1];
    y = at[0];
  } else {
    x = at[0];
    y = at[1];
  }
  return [alo + x, blo + y];
}

const enum FoundKind {
  /** Where to cut the box, and its `levels`. */
  Split,
  /**
   * The box has more than twice this many edits; the points `middle` gave at this
   * depth, if it ran.
   */
  TooFar,
}
type Found =
  | { readonly kind: FoundKind.Split; readonly first: [usize, usize]; readonly second: [usize, usize] | null }
  | { readonly kind: FoundKind.TooFar; readonly first: usize; readonly second: [[usize, usize], [usize, usize]] | null };

/** What `solve` found out about a box. */
const enum SolvedKind {
  /** The edit distance, and the cut if `middle` found it. */
  Distance,
  /** Past the policy's depth, with the points that `middle` gave if it went that deep. */
  TooFar,
}
type Solved =
  | { readonly kind: SolvedKind.Distance; readonly first: usize; readonly second: [usize, usize] | null }
  | { readonly kind: SolvedKind.TooFar; readonly value: [[usize, usize], [usize, usize]] | null };

function bunTextDiffPace(given: [usize, usize, usize, usize], depth: usize, given2: [[usize, usize], [usize, usize]]): usize {
  "use inline";
  const [alo, ahi] = given;
  const [f, r] = given2;
  return Math.trunc((f[0] - alo + (ahi - r[0])) / (2 * depth + 1));
}

/** The steps of `middle` if it finds nothing within `depth`. */
function inVain(depth: usize): int {
  "use inline";
  return (depth + 1) * (depth + 2);
}

/** Words that `bits` goes through in the time of one step of `middle`. */
const WORDS_PER_STEP: usize = 7;

/** About how many words `Bits::forward` and `Bits::trace` take if the bound is the edit distance. */
function words(long: usize, short: usize, distance: usize): usize {
  "use inline";
  const rows = Math.min(short, Math.trunc(distance / 2) + EXTRA_ROWS);
  return divCeil(long, STRIP) * rows * WORDS + fixedWords(long, short);
}

/**
 * The part of `words` that does not grow with the rows: for the masks of each strip, for the walks back along the
 * elements, and for each call.
 */
function fixedWords(long: usize, short: usize): usize {
  "use inline";
  return divCeil(long, STRIP) * 2 * STRIP + (long + short) * 16 + 0x800;
}

/** `bits` is not worth its start for fewer edits. */
const MIN_DISTANCE: usize = 64;

/** Rows of a strip that are computed besides those that a path can touch. */
const EXTRA_ROWS: usize = 0x180;

/** With fewer edits expected, `Bits::guess` costs about as much as the passes it saves. */
const GUESS_FROM: usize = 500;

/** Words that `Myers::reach` gets besides depth * depth. At `MIN_DISTANCE` the sum pays for about two strips from each corner. */
const REACH_EXTRA: usize = 0x1000;

/** `middle` ends by this depth in every box of at most twice as many elements. */
const SMALL_BOX_DEPTH: usize = 24;

/**
 * The words that `reach` may spend in a box of so many columns, unless `middle` looks cheaper. That takes about
 * depth * depth steps of several words each, so a failed try adds little.
 */
function reachBudget(columns: usize, depth: usize, pace: () => usize): usize | null {
  const budget = depth * depth + REACH_EXTRA;
  // All of so few columns take less than `middle`, so to stop half way would cost more.
  const whole = (Math.trunc(columns / STRIP) + 1) * (2 * depth + EXTRA_ROWS) * WORDS;
  if (whole <= 2 * depth * depth) return Math.max(budget, 3 * whole);
  const strips = 2 * (Math.trunc((depth * pace()) / STRIP) + 1);
  return strips * (depth + EXTRA_ROWS) * WORDS <= budget ? budget : null;
}

/** The depth at which `middle` has taken as long as `bits` takes for `2 * depth` edits (`words`). */
function bunTextDiffCrossover(long: usize, short: usize): usize {
  if (long + short <= 2 * SMALL_BOX_DEPTH) return SMALL_BOX_DEPTH;
  const perRow = Math.fround(divCeil(long, STRIP) * WORDS);
  const fixed = Math.fround(fixedWords(long, short));
  const whole = Math.fround(+Math.fround(+fixed + +Math.fround(+perRow * +Math.fround(short))) / +SCALE);
  const half = Math.fround(+Math.fround(+perRow * +Math.fround(0.5)) / +SCALE);
  const band = Math.fround(
    +half +
      +Math.fround(
        Math.sqrt(
          +Math.fround(
            +Math.fround(+half * +half) + +Math.fround(+Math.fround(+fixed + +Math.fround(+perRow * +Math.fround(EXTRA_ROWS))) / +SCALE),
          ),
        ),
      ),
  );
  return usizeOfFloat(+Math.fround(numberMin(+Math.fround(Math.sqrt(+whole)), +band)));
}

const SCALE: f32 = Math.fround(WORDS_PER_STEP);

function at<T_ extends number, U extends SliceOf<T_>>(self: U, i: usize): T_ {
  return self[i];
}

function ViewFrom<T_>(self: Lasting<T_[]>, i: usize): Lasting<T_[]> {
  return subarray(self, i);
}

function from_U8(self: Bytes, i: usize): Bytes {
  return cut(self, i);
}

function revAt<T_ extends number, U extends SliceOf<T_>>(self: U, i: usize): T_ {
  return self[self.length - 1 - i];
}

function revFrom<T_>(self: Lasting<T_[]>, i: usize): Lasting<T_[]> {
  return subarray(self, 0, self.length - i);
}

function revFrom_U8(self: Bytes, i: usize): Bytes {
  return cut(self, 0, self.length - i);
}

/** Positions are held as `i32` inside the search. */
export const MAX_LEN: usize = 0x1fffffff;

/**
 * Anchors are used only if the in-order unique matches number at least
 * 1/ANCHOR_COVERAGE of the shorter side.
 */
const ANCHOR_COVERAGE: usize = 4;

/**
 * Diagonals worth visiting at step `d`: `[-d, d]` clipped to the grid
 * (`-m ≤ k ≤ n`), keeping k ≡ d (mod 2).
 */
function diagRange(d: i32, n: i32, m: i32): [i32, i32] {
  "use inline";
  let lo: i32 = 0 - d;
  if (lo < 0 - m) lo = (0 - m + (((d - m) | 0) & 1)) | 0;
  let hi: i32 = d;
  if (hi > n) hi = (n - (((d - n) | 0) & 1)) | 0;
  return [lo, hi];
}

/**
 * fast-diff's `diff_halfMatch_`: a run that `a` and `b` share and that is at least
 * half as long as the longer of them, as its place in each. It is looked for
 * around two quarters of the longer one, so it is not always found, and what is
 * left on its two sides is not always a minimal diff.
 */
function halfMatch<T_>(
  a: Lasting<T_[]>,
  b: Lasting<T_[]>,
  budget: Ref<int>,
  eq: (self: T_, other: T_) => boolean,
): [[usize, usize], [usize, usize]] | null {
  const aIsLonger = a.length > b.length;
  let long: Lasting<T_[]>;
  let short: Lasting<T_[]>;
  if (aIsLonger) {
    long = a;
    short = b;
  } else {
    long = b;
    short = a;
  }
  if (long.length < 4 || short.length * 2 < long.length) return null;
  const secondQuarter = halfMatchAround(long, short, divCeil(long.length, 4), budget, eq);
  const thirdQuarter = halfMatchAround(long, short, divCeil(long.length, 2), budget, eq);
  let inLong: [usize, usize];
  let inShort: [usize, usize];
  done: {
    if (secondQuarter !== null && thirdQuarter !== null) {
      const range = secondQuarter[0];
      const thirdQuarterRange = thirdQuarter[0];
      if (Math.max(range[1] - range[0], 0) <= Math.max(thirdQuarterRange[1] - thirdQuarterRange[0], 0)) {
        inLong = thirdQuarter[0];
        inShort = thirdQuarter[1];
        break done;
      }
    }
    const x = secondQuarter ?? thirdQuarter;
    if (x === null) return null;
    inLong = x[0];
    inShort = x[1];
  }
  return aIsLonger ? [inLong, inShort] : [inShort, inLong];
}

/**
 * fast-diff's `diff_halfMatch_`: a run that `a` and `b` share and that is at least
 * half as long as the longer of them, as its place in each. It is looked for
 * around two quarters of the longer one, so it is not always found, and what is
 * left on its two sides is not always a minimal diff.
 */
function halfMatch_U8(a: Bytes, b: Bytes, budget: Ref<int>): [[usize, usize], [usize, usize]] | null {
  const aIsLonger = a.length > b.length;
  let long: Bytes;
  let short: Bytes;
  if (aIsLonger) {
    long = a;
    short = b;
  } else {
    long = b;
    short = a;
  }
  if (long.length < 4 || short.length * 2 < long.length) return null;
  const secondQuarter = halfMatchAround_U8(long, short, divCeil(long.length, 4), budget);
  const thirdQuarter = halfMatchAround_U8(long, short, divCeil(long.length, 2), budget);
  let inLong: [usize, usize];
  let inShort: [usize, usize];
  done: {
    if (secondQuarter !== null && thirdQuarter !== null) {
      const range = secondQuarter[0];
      const thirdQuarterRange = thirdQuarter[0];
      if (Math.max(range[1] - range[0], 0) <= Math.max(thirdQuarterRange[1] - thirdQuarterRange[0], 0)) {
        inLong = thirdQuarter[0];
        inShort = thirdQuarter[1];
        break done;
      }
    }
    const x = secondQuarter ?? thirdQuarter;
    if (x === null) return null;
    inLong = x[0];
    inShort = x[1];
  }
  return aIsLonger ? [inLong, inShort] : [inShort, inLong];
}

/**
 * The longest run that `long` and `short` share and that has the quarter of
 * `long` from `at` on in it, if it is at least half of `long`: its place in each.
 */
function halfMatchAround<T_>(
  long: Lasting<T_[]>,
  short: Lasting<T_[]>,
  at: usize,
  budget: Ref<int>,
  eq: (self: T_, other: T_) => boolean,
): [[usize, usize], [usize, usize]] | null {
  const seed = subarray(long, at, at + Math.trunc(long.length / 4));
  let best: [[usize, usize], [usize, usize]] = [
    [0, 0],
    [0, 0],
  ];
  let from: usize = 0;
  for (;;) {
    const found = ElemFind<T_>(subarray(short, from), seed, budget, eq);
    if (found === null) break;
    const found2 = from + found;
    const after = ElemCommonPrefix<T_>(subarray(long, at), subarray(short, found2), eq);
    const before = ElemCommonSuffix<T_>(subarray(long, 0, at), subarray(short, 0, found2), eq);
    budget.value -= before + after;
    const range = best[0];
    if (Math.max(range[1] - range[0], 0) < before + after)
      best = [
        [at - before, at + after],
        [found2 - before, found2 + after],
      ];
    from = found2 + 1;
  }
  const range = best[0];
  return Math.max(range[1] - range[0], 0) * 2 >= long.length ? best : null;
}

/**
 * The longest run that `long` and `short` share and that has the quarter of
 * `long` from `at` on in it, if it is at least half of `long`: its place in each.
 */
function halfMatchAround_U8(long: Bytes, short: Bytes, at: usize, budget: Ref<int>): [[usize, usize], [usize, usize]] | null {
  const seed = cut(long, at, at + Math.trunc(long.length / 4));
  let best: [[usize, usize], [usize, usize]] = [
    [0, 0],
    [0, 0],
  ];
  let from: usize = 0;
  for (;;) {
    const found = u8Find(cut(short, from), seed, budget);
    if (found === null) break;
    const found2 = from + found;
    const after = u8CommonPrefix(cut(long, at), cut(short, found2));
    const before = u8CommonSuffix(cut(long, 0, at), cut(short, 0, found2));
    budget.value -= before + after;
    const range = best[0];
    if (Math.max(range[1] - range[0], 0) < before + after)
      best = [
        [at - before, at + after],
        [found2 - before, found2 + after],
      ];
    from = found2 + 1;
  }
  const range = best[0];
  return Math.max(range[1] - range[0], 0) * 2 >= long.length ? best : null;
}

/**
 * Collects maximal runs of changed elements into hunks. `changed_a` and
 * `changed_b` must have the same number of unchanged elements.
 */
function hunksFromChanged<T_>(
  a: Lasting<T_[]>,
  b: Lasting<T_[]>,
  changedA: Lasting<boolean[]>,
  changedB: Lasting<boolean[]>,
  out: Pinned<Vec<Hunk>>,
  eq: (self: T_, other: T_) => boolean,
): void {
  const n = changedA.length;
  const m = changedB.length;
  let i: usize = 0;
  let j: usize = 0;
  while (i < n || j < m) {
    if (i < n && j < m && !changedA[i] && !changedB[j]) {
      i++;
      j++;
      continue;
    }
    const aLo = i;
    const bLo = j;
    while (i < n && changedA[i]) i++;
    while (j < m && changedB[j]) j++;
    pushTrimmed(a, b, new Hunk(aLo, /* aHi */ i, bLo, /* bHi */ j), out, eq);
  }
}

/**
 * Collects maximal runs of changed elements into hunks. `changed_a` and
 * `changed_b` must have the same number of unchanged elements.
 */
function hunksFromChanged_U8(a: Bytes, b: Bytes, changedA: Lasting<boolean[]>, changedB: Lasting<boolean[]>, out: Pinned<Vec<Hunk>>): void {
  const n = changedA.length;
  const m = changedB.length;
  let i: usize = 0;
  let j: usize = 0;
  while (i < n || j < m) {
    if (i < n && j < m && !changedA[i] && !changedB[j]) {
      i++;
      j++;
      continue;
    }
    const aLo = i;
    const bLo = j;
    while (i < n && changedA[i]) i++;
    while (j < m && changedB[j]) j++;
    pushTrimmed_U8(a, b, new Hunk(aLo, /* aHi */ i, bLo, /* bHi */ j), out);
  }
}

function pushTrimmed<T_>(a: Lasting<T_[]>, b: Lasting<T_[]>, h: Hunk, out: Pinned<Vec<Hunk>>, eq: (self: T_, other: T_) => boolean): void {
  const p = ElemCommonPrefix<T_>(subarray(a, h.aLo, h.aHi), subarray(b, h.bLo, h.bHi), eq);
  h = h.withALo(h.aLo + p);
  h = h.withBLo(h.bLo + p);
  const s = ElemCommonSuffix<T_>(subarray(a, h.aLo, h.aHi), subarray(b, h.bLo, h.bHi), eq);
  h = h.withAHi(h.aHi - s);
  h = h.withBHi(h.bHi - s);
  if (h.aLo < h.aHi || h.bLo < h.bHi) out.push(h);
}

function pushTrimmed_U8(a: Bytes, b: Bytes, h: Hunk, out: Pinned<Vec<Hunk>>): void {
  const p = u8CommonPrefix(cut(a, h.aLo, h.aHi), cut(b, h.bLo, h.bHi));
  h = h.withALo(h.aLo + p);
  h = h.withBLo(h.bLo + p);
  const s = u8CommonSuffix(cut(a, h.aLo, h.aHi), cut(b, h.bLo, h.bHi));
  h = h.withAHi(h.aHi - s);
  h = h.withBHi(h.bHi - s);
  if (h.aLo < h.aHi || h.bLo < h.bHi) out.push(h);
}

/**
 * Open-addressing table from line content to dense id. A slot is the top 32 bits
 * of the hash plus the id, and candidates are confirmed by comparing the lines.
 */
export class Interner<K extends Key> implements Value {
  constructor(
    readonly slots: Inline<Pinned<Vec<[u32, u32]>>>,
    public mask: usize,
    readonly lines: Inline<Pinned<Vec<K>>>,
    /**
     * The lines, with their hashes, whose first `PROBES` slots were taken by others. Slots are never freed, so a
     * later search for such a line ends up here too.
     */
    readonly overflow: Inline<Pinned<BTreeMap<[u64, K], u32>>>,
  ) {}

  become(this: Pinned<Interner<K>>, other: Interner<K>): void {
    this.slots.become(other.slots);
    this.mask = other.mask;
    this.lines.become(other.lines);
    this.overflow.become(other.overflow);
  }

  static withCapacity<K extends Key>(lines: usize): Interner<K> {
    const cap = nextPowerOfTwo(Math.max(lines * 2, 16));
    return new Interner<K>(
      /* slots */ vecOf<[u32, u32]>(filled<[u32, u32]>(cap, [0, TEXT_DIFF_EMPTY])),
      /* mask */ cap - 1,
      roomy<K>(lines),
      /* overflow */ new BTreeMap<[u64, K], u32>(new Vec<Pinned<Vec<[u64, K]>>>(), new Vec<Pinned<Vec<u32>>>(), 0),
    );
  }

  intern(this: Pinned<Interner<EitherWidth>>, line: EitherWidth): u32 {
    const h = line.hash();
    const tag = int(h >> 32n);
    let i: usize = int(h & u64(this.mask) & 0x7fffffffffffn);
    for (let i2 = 0; i2 < PROBES; i2++) {
      if (this.slots.room[i][1] === TEXT_DIFF_EMPTY) {
        const id = this.lines.length;
        this.slots.room[i] = [tag, id];
        this.lines.push(line);
        if (this.lines.length * 2 > this.slots.length) this.grow();
        return id;
      }
      if (this.slots.room[i][0] === tag && this.lines.room[this.slots.room[i][1]].eq(line)) return this.slots.room[i][1];
      i = int(u64(i + 1) & u64(this.mask) & 0x7fffffffffffn);
    }
    return this.internInOverflow(h, line);
  }

  internBytes(this: Pinned<Interner<Bytes>>, line: Bytes): u32 {
    const h = hash(line);
    const tag = int(h >> 32n);
    let i: usize = int(h & u64(this.mask) & 0x7fffffffffffn);
    for (let i2 = 0; i2 < PROBES; i2++) {
      if (this.slots.room[i][1] === TEXT_DIFF_EMPTY) {
        const id = this.lines.length;
        this.slots.room[i] = [tag, id];
        this.lines.push(line);
        if (this.lines.length * 2 > this.slots.length) this.growBytes();
        return id;
      }
      if (this.slots.room[i][0] === tag && boxU8sEqPartialEq(this.lines.room[this.slots.room[i][1]], line)) return this.slots.room[i][1];
      i = int(u64(i + 1) & u64(this.mask) & 0x7fffffffffffn);
    }
    return this.internInOverflowBytes(h, line);
  }

  internInOverflow(this: Pinned<Interner<EitherWidth>>, hash: u64, line: EitherWidth): u32 {
    "use cold";
    const result = placeOf<[u64, EitherWidth]>(this.overflow.keys.all(), [hash, line], u64AndEitherWidthCmpOrd2);
    const self = pinned(new EntryU64AndEitherWidthU32(this.overflow, result, [hash, line]));
    const place = self.place;
    let part: usize;
    let at: usize;
    if (!(place instanceof ThrownUsizeAndUsize)) {
      part = place[0];
      at = place[1];
    } else {
      const place2 = place.error;
      const key = self.key;
      this.lines.push(line);
      const pair = self.map.add(place2, key, (this.lines.length - 1) >>> 0);
      part = pair[0];
      at = pair[1];
    }
    return self.map.values.room[part].room[at];
  }

  internInOverflowBytes(this: Pinned<Interner<Bytes>>, hash: u64, line: Bytes): u32 {
    "use cold";
    const result = placeOf<[u64, Bytes]>(this.overflow.keys.all(), [hash, line], u64AndU8sCmpOrd2);
    const self = new Entry<[u64, Bytes], u32>(this.overflow, result, [hash, line]);
    const place = self.place;
    let part: usize;
    let at: usize;
    if (!(place instanceof ThrownUsizeAndUsize)) {
      part = place[0];
      at = place[1];
    } else {
      const place2 = place.error;
      const key = self.key;
      this.lines.push(line);
      const pair = self.map.add(place2, key, (this.lines.length - 1) >>> 0);
      part = pair[0];
      at = pair[1];
    }
    return self.map.values.room[part].room[at];
  }

  /** The next id, for a line that is new and that the caller finds again by itself. */
  pushNew(this: Pinned<Interner<K>>, line: K): u32 {
    "use inline";
    this.lines.push(line);
    return (this.lines.length - 1) >>> 0;
  }

  grow(this: Pinned<Interner<EitherWidth>>): void {
    "use cold";
    const grown = pinned(Interner.withCapacity<EitherWidth>(this.lines.length * 2));
    for (const line of this.lines.all()) grown.intern(line);
    this.become(grown);
  }

  growBytes(this: Pinned<Interner<Bytes>>): void {
    "use cold";
    const grown = pinned(Interner.withCapacity<Bytes>(this.lines.length * 2));
    for (const line of this.lines.all()) grown.internBytes(line);
    this.become(grown);
  }

  find(
    this: Pinned<Interner<K>>,
    line: K,
    eq: (eitherWidth: K, other: K) => boolean,
    cmp: (self: [u64, K], other: [u64, K]) => int,
  ): u32 | null {
    const h = keyHash(line);
    const tag = int(h >> 32n);
    let i: usize = int(h & u64(this.mask) & 0x7fffffffffffn);
    for (let i2 = 0; i2 < PROBES; i2++) {
      const slot = this.slots.room[i];
      if (slot[1] === TEXT_DIFF_EMPTY) return null;
      if (slot[0] === tag && eq(this.lines.room[slot[1]], line)) return slot[1];
      i = int(u64(i + 1) & u64(this.mask) & 0x7fffffffffffn);
    }
    const place = placeOf<[u64, K]>(this.overflow.keys.all(), [h, line], cmp);
    const result = place instanceof ThrownUsizeAndUsize ? null : place;
    return result !== null ? this.overflow.values.room[result[0]].room[result[1]] : null;
  }
}

export function hash(self: Bytes): u64 {
  return wyhashHash(self);
}

export const TEXT_DIFF_EMPTY: u32 = 0xffffffff;
const PROBES: usize = 64;

/**
 * Splits `text` into lines (each keeping its `\n`; the last line may lack
 * one), interning each. Returns token ids and `lines + 1` byte offsets.
 */
function tokenize(text: Bytes, base: usize, interner: Pinned<Interner<Bytes>>, ids: Pinned<Vec<u32>>, offs: Pinned<Vec<u32>>): void {
  // Pass 1: line boundaries, a word at a time.
  const first = offs.length;
  offs.push(base >>> 0);
  lineEnds(text, base, offs);
  if (!(offs.length > 0 && offs.room[offs.length - 1] === (base + text.length) >>> 0)) offs.push((base + text.length) >>> 0);
  // Pass 2: hash and intern. Kept separate so the table probes of
  // consecutive lines can overlap instead of waiting on the newline scan.
  ids.reserve(offs.length - first - 1);
  let start: usize = 0;
  const from = first + 1;
  for (let i = from; i < offs.length; i++) {
    const end = offs.room[i];
    const end2 = end - base;
    ids.push(interner.internBytes(cut(text, start, end2)));
    start = end2;
  }
}

/** Appends `base + i + 1` for every `\n` at `text[i]`. */
function lineEnds(text: Bytes, base: usize, out: Pinned<Vec<u32>>): void {
  "use inline";
  let at: usize = 0;
  for (;;) {
    const i = indexOfCharUsize(cut(text, at), 10);
    if (i === null) break;
    at += i + 1;
    out.push((base + at) >>> 0);
  }
}

/**
 * Line-level diff. Returned hunks are byte offsets into `a` and `b`, always
 * falling on line boundaries.
 */
export function diffLines(a: Bytes, b: Bytes): Vec<Hunk> {
  // Byte-wise common prefix/suffix, snapped back to line boundaries, so the
  // (typically large) unchanged head and tail are never tokenized.
  const p = u8CommonPrefix(a, b);
  if (p === a.length && p === b.length) return new Vec<Hunk>();
  if (Math.max(a.length, b.length) >= MAX_LEN)
    return vecOf<Hunk>([new Hunk(/* aLo */ 0, /* aHi */ a.length, /* bLo */ 0, /* bHi */ b.length)]);
  let head: usize;
  if (p > 0 && a[p - 1] === 10) {
    head = p;
  } else {
    const lastIndex = immutableLastIndexOfChar(cut(a, 0, p), 10);
    head = lastIndex !== null ? lastIndex + 1 : 0;
  }
  const s = u8CommonSuffix(cut(a, head), cut(b, head));
  const aEnd = a.length - s;
  const bEnd = b.length - s;
  let aEnd2: usize = aEnd;
  let bEnd2: usize = bEnd;
  const aAtLineStart = aEnd2 === head || a[aEnd2 - 1] === 10;
  const bAtLineStart = bEnd2 === head || b[bEnd2 - 1] === 10;
  if (!(aAtLineStart && bAtLineStart)) {
    const i = indexOfCharUsize(cut(a, aEnd2), 10);
    if (i !== null) {
      aEnd2 += i + 1;
      bEnd2 += i + 1;
    } else {
      aEnd2 = a.length;
      bEnd2 = b.length;
    }
  }
  // One side's middle empty, or a single line: no search needed. This is
  // the common case (one line changed/added/removed) and skips all the
  // allocation below.
  const ma = cut(a, head, aEnd2);
  const mb = cut(b, head, bEnd2);
  if (ma.length === 0 || mb.length === 0) {
    const hunks = pinned(vecOf<Hunk>([new Hunk(/* aLo */ head, /* aHi */ aEnd2, /* bLo */ head, /* bHi */ bEnd2)]));
    slideEdits(hunks, a, b, Unit.Line);
    return hunks.moved();
  }
  const i = indexOfCharUsize(ma, 10);
  let holds: boolean = i === null || i + 1 === ma.length;
  if (!holds) {
    const i2 = indexOfCharUsize(mb, 10);
    holds = i2 === null || i2 + 1 === mb.length;
  }
  if (holds) {
    const i2 = indexOfCharUsize(ma, 10);
    const hunks = i2 === null || i2 + 1 === ma.length ? pinned(oneVsLines(ma, mb, head, false)) : pinned(oneVsLines(mb, ma, head, true));
    slideEdits(hunks, a, b, Unit.Line);
    return hunks.moved();
  }
  const estA = immutableCountChar(ma, 10) + 1;
  const estB = immutableCountChar(mb, 10) + 1;
  const interner = pinned(Interner.withCapacity<Bytes>(estA + estB));
  const ta = pinned(roomy<u32>(estA));
  const tb = pinned(roomy<u32>(estB));
  const offsA = pinned(roomy<u32>(estA + 1));
  const offsB = pinned(roomy<u32>(estB + 1));
  tokenize(ma, head, interner, ta, offsA);
  tokenize(mb, head, interner, tb, offsB);
  const uniq = interner.lines.length;
  const hunks = pinned(diffSharedTokens(ta.all(), tb.all(), uniq, searchBounded));
  const all = hunks.all();
  for (let i2 = 0; i2 < all.length; i2++) {
    all[i2] = new Hunk(offsA.room[all[i2].aLo], offsA.room[all[i2].aHi], offsB.room[all[i2].bLo], offsB.room[all[i2].bHi]);
  }
  slideEdits(hunks, a, b, Unit.Line);
  return hunks.moved();
}

/**
 * A token that never occurs on the other side cannot be part of any common
 * subsequence, so it is marked changed up front and left out of the sequences
 * handed to `search`. This preserves minimality while shrinking both N and D —
 * often to nothing. Every token is below `uniq`; hunks are token indices.
 */
export function diffSharedTokens(
  ta: Lasting<u32[]>,
  tb: Lasting<u32[]>,
  uniq: usize,
  search: (a: Lasting<u32[]>, b: Lasting<u32[]>, c: Lasting<boolean[]>, d: Lasting<boolean[]>) => void,
): Vec<Hunk> {
  const na = ta.length;
  const nb = tb.length;
  const occurs = pinned(vecOf<[boolean, boolean]>(filled<[boolean, boolean]>(uniq, [false, false])));
  for (const t of ta) occurs.room[t] = [true, occurs.room[t][1]];
  for (const t of tb) occurs.room[t] = [occurs.room[t][0], true];
  const changed = pinned(vecOf<boolean>(filled<boolean>(na + nb, false)));
  const changedA = subarray(changed.room, 0, na);
  const changedB = subarray(changed.room, na, changed.length);
  const ra = withoutUnshared(ta, changedA, occurs.all(), 1);
  const rb = withoutUnshared(tb, changedB, occurs.all(), 0);
  // A token that survives does so on both sides.
  if (cowDeref<u32>(ra).length !== 0) {
    const rchanged = pinned(vecOf<boolean>(filled<boolean>(cowDeref<u32>(ra).length + cowDeref<u32>(rb).length, false)));
    const at = cowDeref<u32>(ra).length;
    const rchangedA = subarray(rchanged.room, 0, at);
    const rchangedB = subarray(rchanged.room, at, rchanged.length);
    search(cowDeref<u32>(ra), cowDeref<u32>(rb), rchangedA, rchangedB);
    // The tokens that are not marked yet are the ones that were searched, in order.
    const all: Lasting<[Lasting<boolean[]>, Lasting<boolean[]>][]> = [
      [changedA, rchangedA],
      [changedB, rchangedB],
    ];
    for (const [changed, rchanged] of all) {
      let at: usize = 0;
      for (let i = 0; i < changed.length; i++) {
        const survived = !changed[i];
        changed[i] ||= at < rchanged.length && rchanged[at] === true;
        at += bitOf(survived);
      }
    }
  }
  const hunks = pinned(roomy<Hunk>(16));
  hunksFromChanged<u32>(ta, tb, changedA, changedB, hunks, atomEq);
  return hunks.moved();
}

/** `tokens` without those that do not occur on side `other`, which are marked in `changed`. */
function withoutUnshared(
  tokens: Lasting<u32[]>,
  changed: Lasting<boolean[]>,
  occurs: Lasting<[boolean, boolean][]>,
  other: usize,
): Cow<Lasting<u32[]>, Pinned<Vec<u32>>> {
  let kept: usize = 0;
  const count = Math.min(tokens.length, changed.length);
  for (let i = 0; i < count; i++) {
    const t = tokens[i];
    changed[i] = !at2(occurs[t], other);
    kept += bitOf(!changed[i]);
  }
  if (kept === tokens.length) return { kind: CowKind.Borrowed, value: tokens };
  const rest = pinned(vecOf<u32>(filled<u32>(kept, 0)));
  let len: usize = 0;
  const count2 = Math.min(tokens.length, changed.length);
  for (let i = 0; i < count2; i++) {
    const t = tokens[i];
    const changed2 = changed[i];
    if (len >= rest.length) break;
    rest.room[len] = t;
    len += bitOf(!changed2);
  }
  return { kind: CowKind.Owned, value: rest };
}

export function searchBounded(a: Lasting<u32[]>, b: Lasting<u32[]>, changedA: Lasting<boolean[]>, changedB: Lasting<boolean[]>): void {
  const policy = new Policy(
    /* probe */ 0x200,
    /* exhaustiveMax */ 0x1000,
    /* exhaustivePerElem */ 0x800,
    /* exhaustiveQuota */ 0x3938700,
    LINES.work + (a.length + b.length) * LINE_WORK_PER_TOKEN,
    /* halfMatch */ 0,
  );
  Myers.new<u32, typeof OfU32>(a, b, pinned(MyersScratch.default()), policy, OfU32).runU32(
    [0, a.length],
    [0, b.length],
    changedA,
    changedB,
  );
}

/**
 * Hunks for a one-line middle `one` against a multi-line middle `many`, both
 * starting at byte `base` of their texts. `swapped` means `one` is from b.
 */
function oneVsLines(one: Bytes, many: Bytes, base: usize, swapped: boolean): Vec<Hunk> {
  let start: usize = 0;
  while (start < many.length) {
    const index = indexOfCharUsize(cut(many, start), 10);
    const end = index !== null ? start + index + 1 : many.length;
    if (isSame(cut(many, start, end), one)) {
      const hunks = pinned(roomy<Hunk>(2));
      if (start > 0) {
        const oLo = 0 as usize;
        const oHi = 0 as usize;
        const mLo = 0 as usize;
        hunks.push(
          swapped
            ? new Hunk(/* aLo */ base + mLo, /* aHi */ base + start, /* bLo */ base + oLo, /* bHi */ base + oHi)
            : new Hunk(/* aLo */ base + oLo, /* aHi */ base + oHi, /* bLo */ base + mLo, /* bHi */ base + start),
        );
      }
      if (end < many.length) {
        const { length: oLo, length: oHi } = one;
        const mHi = many.length;
        hunks.push(
          swapped
            ? new Hunk(/* aLo */ base + end, /* aHi */ base + mHi, /* bLo */ base + oLo, /* bHi */ base + oHi)
            : new Hunk(/* aLo */ base + oLo, /* aHi */ base + oHi, /* bLo */ base + end, /* bHi */ base + mHi),
        );
      }
      return hunks.moved();
    }
    start = end;
  }
  const oLo = 0 as usize;
  const oHi = one.length;
  const mLo = 0 as usize;
  const mHi = many.length;
  return vecOf<Hunk>([
    swapped
      ? new Hunk(/* aLo */ base + mLo, /* aHi */ base + mHi, /* bLo */ base + oLo, /* bHi */ base + oHi)
      : new Hunk(/* aLo */ base + oLo, /* aHi */ base + oHi, /* bLo */ base + mLo, /* bHi */ base + mHi),
  ]);
}

const LINES: Policy = new Policy(
  /* probe */ 0x200,
  /* exhaustiveMax */ 0x1000,
  /* exhaustivePerElem */ 0x800,
  /* exhaustiveQuota */ 0x3938700,
  /* work */ 0x16e3600,
  /* halfMatch */ 0,
);

const LINE_WORK_PER_TOKEN: usize = 32;

const CHARS: Policy = new Policy(
  /* probe */ 0x100,
  /* exhaustiveMax */ 0x800,
  /* exhaustivePerElem */ 0x400,
  /* exhaustiveQuota */ 0x2625a00,
  /* work */ 0x3d0900,
  /* halfMatch */ 0,
);

const CHAR_WORK_PER_BYTE: usize = 2;

/**
 * Of 7,566 pairs of a source file and the same file formatted, half spend 3 steps
 * per element on fast-diff's shortcuts, one in a thousand 30. Long runs of one
 * character would spend as many as they have elements.
 *
 * A file that is indented anew is far from its formatted text. With the bounds of
 * `CHARS` 35 of 8,042 such pairs are cut greedily, with 4 times as much 15, with 16
 * times none: the dearest, of 93 KB, takes 52 million steps.
 */
const AS_FAST_DIFF: Policy = new Policy(
  CHARS.probe,
  16 * CHARS.exhaustiveMax,
  16 * CHARS.exhaustivePerElem,
  16 * CHARS.exhaustiveQuota,
  16 * CHARS.work,
  /* halfMatch */ 64,
);

const HALF_MATCH_FLOOR: usize = 64 << 10;

/** Character-level differ with reusable scratch space. */
export class CharDiff implements Value {
  constructor(
    readonly hunks: Inline<Pinned<Vec<Hunk>>>,
    readonly scratch: Inline<Pinned<Vec<Hunk>>>,
    readonly myers: Inline<Pinned<MyersScratch>>,
    readonly changedA: Inline<Pinned<Vec<boolean>>>,
    readonly changedB: Inline<Pinned<Vec<boolean>>>,
    readonly kmp: Inline<Pinned<Vec<u32>>>,
  ) {}

  moved(): CharDiff {
    return new CharDiff(
      this.hunks.moved(),
      this.scratch.moved(),
      this.myers.moved(),
      this.changedA.moved(),
      this.changedB.moved(),
      this.kmp.moved(),
    );
  }

  become(this: Pinned<CharDiff>, other: CharDiff): void {
    this.hunks.become(other.hunks);
    this.scratch.become(other.scratch);
    this.myers.become(other.myers);
    this.changedA.become(other.changedA);
    this.changedB.become(other.changedB);
    this.kmp.become(other.kmp);
  }

  static default(): CharDiff {
    "use inline";
    return new CharDiff(
      /* hunks */ new Vec<Hunk>(),
      /* scratch */ new Vec<Hunk>(),
      MyersScratch.default(),
      /* changedA */ new Vec<boolean>(),
      /* changedB */ new Vec<boolean>(),
      /* kmp */ new Vec<u32>(),
    );
  }

  /**
   * Character-level diff with diff-match-patch's semantic cleanup applied,
   * for highlighting within a modified line/block. Hunks are byte offsets
   * and fall on UTF-8 sequence boundaries if the inputs are valid UTF-8.
   */
  diff(this: Pinned<CharDiff>, a: Bytes, b: Bytes): Lasting<Hunk[]> {
    "use inline";
    this.hunks.length = 0;
    this.whole(a, b);
    this.finish(a, b);
    return this.hunks.all();
  }

  /**
   * The diff that `diff(a, b)` of the package fast-diff 1.3.0 gives, for output
   * that has to be cut where that cuts it: of several equal elements it takes
   * the same one. The search is the same as in [`Self::diff`] and chooses alike;
   * fast-diff first looks in every box whether the shorter side is in the longer
   * one, and for a run that is half of the longer one. No semantic cleanup.
   *
   * fast-diff compares code units of UTF-16: for the same result `a` and `b` are
   * such, or bytes of ASCII. Two hunks can touch.
   *
   * It differs from fast-diff where the work is bounded here (texts that are far
   * apart, on which fast-diff is quadratic), and in 2 of 10,902 pairs of a file
   * and the same file formatted, because fast-diff merges after every box.
   */
  diffAsFastDiff(this: Pinned<CharDiff>, a: Lasting<u16[]>, b: Lasting<u16[]>): Lasting<Hunk[]> {
    const hunks = this.hunks;
    hunks.length = 0;
    const p = ElemCommonPrefix<u16>(a, b, architectureEq);
    const s = ElemCommonSuffix<u16>(subarray(a, p), subarray(b, p), architectureEq);
    const to = a.length - s;
    const to2 = b.length - s;
    const ma = subarray(a, p, to);
    const mb = subarray(b, p, to2);
    if (Math.max(a.length, b.length) >= MAX_LEN) {
      pushNonempty(hunks, new Hunk(/* aLo */ 0, /* aHi */ ma.length, /* bLo */ 0, /* bHi */ mb.length));
    } else {
      const { changedA, changedB } = this;
      changedA.length = 0;
      changedA.resize(ma.length, false);
      changedB.length = 0;
      changedB.resize(mb.length, false);
      const policy = new Policy(
        CHARS.probe,
        16 * CHARS.exhaustiveMax,
        16 * CHARS.exhaustivePerElem,
        16 * CHARS.exhaustiveQuota,
        AS_FAST_DIFF.work + (ma.length + mb.length) * CHAR_WORK_PER_BYTE,
        /* halfMatch */ 64,
      );
      Myers.new<u16, typeof OfU162>(ma, mb, this.myers, policy, OfU162).run([0, ma.length], [0, mb.length], changedA.all(), changedB.all());
      hunksFromChanged<u16>(ma, mb, changedA.all(), changedB.all(), hunks, architectureEq);
    }
    const all = hunks.all();
    for (let i = 0; i < all.length; i++) all[i] = new Hunk(all[i].aLo + p, all[i].aHi + p, all[i].bLo + p, all[i].bHi + p);
    cleanupMerge_U16(hunks, a, b);
    alignToCharacters(hunks, a);
    return hunks.all();
  }

  /**
   * The diff that `diff(a, b)` of the package fast-diff 1.3.0 gives, for output
   * that has to be cut where that cuts it: of several equal elements it takes
   * the same one. The search is the same as in [`Self::diff`] and chooses alike;
   * fast-diff first looks in every box whether the shorter side is in the longer
   * one, and for a run that is half of the longer one. No semantic cleanup.
   *
   * fast-diff compares code units of UTF-16: for the same result `a` and `b` are
   * such, or bytes of ASCII. Two hunks can touch.
   *
   * It differs from fast-diff where the work is bounded here (texts that are far
   * apart, on which fast-diff is quadratic), and in 2 of 10,902 pairs of a file
   * and the same file formatted, because fast-diff merges after every box.
   */
  diffAsFastDiffU8(this: Pinned<CharDiff>, a: Bytes, b: Bytes): Lasting<Hunk[]> {
    const hunks = this.hunks;
    hunks.length = 0;
    const p = u8CommonPrefix(a, b);
    const s = u8CommonSuffix(cut(a, p), cut(b, p));
    const ma = cut(a, p, a.length - s);
    const mb = cut(b, p, b.length - s);
    if (Math.max(a.length, b.length) >= MAX_LEN) {
      pushNonempty(hunks, new Hunk(/* aLo */ 0, /* aHi */ ma.length, /* bLo */ 0, /* bHi */ mb.length));
    } else {
      const { changedA, changedB } = this;
      changedA.length = 0;
      changedA.resize(ma.length, false);
      changedB.length = 0;
      changedB.resize(mb.length, false);
      const policy = new Policy(
        CHARS.probe,
        16 * CHARS.exhaustiveMax,
        16 * CHARS.exhaustivePerElem,
        16 * CHARS.exhaustiveQuota,
        AS_FAST_DIFF.work + (ma.length + mb.length) * CHAR_WORK_PER_BYTE,
        /* halfMatch */ 64,
      );
      Myers.newU8(ma, mb, this.myers, policy).runU8([0, ma.length], [0, mb.length], changedA.all(), changedB.all());
      hunksFromChanged_U8(ma, mb, changedA.all(), changedB.all(), hunks);
    }
    const all = hunks.all();
    for (let i = 0; i < all.length; i++) all[i] = new Hunk(all[i].aLo + p, all[i].aHi + p, all[i].bLo + p, all[i].bHi + p);
    cleanupMerge(hunks, a, b);
    alignToCharacters_U8(hunks, a);
    return hunks.all();
  }

  finish(this: Pinned<CharDiff>, a: Bytes, b: Bytes): void {
    cleanupMerge(this.hunks, a, b);
    // Semantic cleanup reasons about edit *lengths*, so it should see
    // whole characters; it can itself split a sequence again (common
    // prefix of `é`/`è` is a lead byte), hence the second pass.
    alignToCharacters_U8(this.hunks, a);
    cleanupSemantic(this.hunks, this.scratch, a, b, this.kmp);
    alignToCharacters_U8(this.hunks, a);
  }

  /**
   * Raw hunks for `a` vs `b`, before cleanup. If the work cap is hit the
   * unsolved remainder comes back as wholesale replacements.
   */
  whole(this: Pinned<CharDiff>, a: Bytes, b: Bytes): void {
    const hunks = this.hunks;
    const p = u8CommonPrefix(a, b);
    if (p === a.length && p === b.length) return;
    const s = u8CommonSuffix(cut(a, p), cut(b, p));
    const ma = cut(a, p, a.length - s);
    const mb = cut(b, p, b.length - s);
    const whole = new Hunk(/* aLo */ 0, /* aHi */ ma.length, /* bLo */ 0, /* bHi */ mb.length);
    if (ma.length === 0 || mb.length === 0) {
      hunks.push(whole);
    } else {
      const maContains = contains(ma, mb);
      if (maContains !== null) {
        const [longIsA, at] = maContains;
        // The shorter side appears verbatim inside the longer one.
        let ga: usize;
        let gb: usize;
        if (longIsA) {
          ga = at;
          gb = 0;
        } else {
          ga = 0;
          gb = at;
        }
        const common = Math.min(ma.length, mb.length);
        pushNonempty(hunks, new Hunk(/* aLo */ 0, /* aHi */ ga, /* bLo */ 0, /* bHi */ gb));
        pushNonempty(hunks, new Hunk(/* aLo */ ga + common, /* aHi */ ma.length, /* bLo */ gb + common, /* bHi */ mb.length));
      } else if (ma.length === 1 || mb.length === 1 || Math.max(a.length, b.length) >= MAX_LEN) {
        hunks.push(whole);
      } else {
        const { changedA, changedB } = this;
        changedA.length = 0;
        changedA.resize(ma.length, false);
        changedB.length = 0;
        changedB.resize(mb.length, false);
        const policy = new Policy(
          /* probe */ 0x100,
          /* exhaustiveMax */ 0x800,
          /* exhaustivePerElem */ 0x400,
          /* exhaustiveQuota */ 0x2625a00,
          CHARS.work + (ma.length + mb.length) * CHAR_WORK_PER_BYTE,
          /* halfMatch */ 0,
        );
        Myers.newU8(ma, mb, this.myers, policy).runU8([0, ma.length], [0, mb.length], changedA.all(), changedB.all());
        hunksFromChanged_U8(ma, mb, changedA.all(), changedB.all(), hunks);
      }
    }
    const all = hunks.all();
    for (let i = 0; i < all.length; i++) all[i] = new Hunk(all[i].aLo + p, all[i].aHi + p, all[i].bLo + p, all[i].bHi + p);
  }
}

function pushNonempty(hunks: Pinned<Vec<Hunk>>, h: Hunk): void {
  "use inline";
  if (h.aLo < h.aHi || h.bLo < h.bHi) hunks.push(h);
}

/** If the shorter of `a`/`b` occurs inside the longer: (longer is a, offset). */
function contains(a: Bytes, b: Bytes): [boolean, usize] | null {
  if (a.length >= b.length) {
    const index = indexOfByStart(a, b);
    return index !== null ? [true, index] : null;
  }
  const index = indexOfByStart(b, a);
  return index !== null ? [false, index] : null;
}

/** What a hunk's edges may not fall inside of. */
const enum Unit {
  Element,
  Line,
}

/**
 * diff-match-patch `diff_cleanupMerge`: the common prefix and suffix inside a hunk are factored out, hunks that
 * touch are joined, and single edits are slid (`slide_edits`).
 */
function cleanupMerge_U16(hunks: Pinned<Vec<Hunk>>, a: Lasting<u16[]>, b: Lasting<u16[]>): void {
  "use inline";
  trimAndJoin(hunks, a, b, Unit.Element);
  slideEdits_U16(hunks, a, b, Unit.Element);
}

/**
 * diff-match-patch `diff_cleanupMerge`: the common prefix and suffix inside a hunk are factored out, hunks that
 * touch are joined, and single edits are slid (`slide_edits`).
 */
function cleanupMerge(hunks: Pinned<Vec<Hunk>>, a: Bytes, b: Bytes): void {
  "use inline";
  trimAndJoin_U8(hunks, a, b, Unit.Element);
  slideEdits(hunks, a, b, Unit.Element);
}

/**
 * Slides single edits over a neighbouring equality they repeat (`slide_single_edit`), then trims and joins, in
 * passes until nothing moves.
 */
function slideEdits_U16(hunks: Pinned<Vec<Hunk>>, a: Lasting<u16[]>, b: Lasting<u16[]>, unit: Unit): void {
  // Most diffs end within two passes, which allocate nothing.
  const hunks2 = hunks.all();
  const end = hunks2.length;
  let sum: boolean = false;
  for (let at = 0; at < end; at++) sum = either(slideSingleEdit(hunks2, at, [wrappingSub(at, 1), at + 1], a, b, unit), sum);
  if (sum) {
    trimAndJoin(hunks, a, b, unit);
    const hunks2 = hunks.all();
    const end = hunks2.length;
    let moved: boolean = false;
    for (let at = 0; at < end; at++) moved = either(slideSingleEdit(hunks2, at, [wrappingSub(at, 1), at + 1], a, b, unit), moved);
    if (moved) joinSlidEdits(hunks, a, b, unit);
  }
}

/**
 * Slides single edits over a neighbouring equality they repeat (`slide_single_edit`), then trims and joins, in
 * passes until nothing moves.
 */
function slideEdits(hunks: Pinned<Vec<Hunk>>, a: Bytes, b: Bytes, unit: Unit): void {
  // Most diffs end within two passes, which allocate nothing.
  const hunks2 = hunks.all();
  const end = hunks2.length;
  let sum: boolean = false;
  for (let at = 0; at < end; at++) sum = either(slideSingleEdit_U8(hunks2, at, [wrappingSub(at, 1), at + 1], a, b, unit), sum);
  if (sum) {
    trimAndJoin_U8(hunks, a, b, unit);
    const hunks2 = hunks.all();
    const end = hunks2.length;
    let moved: boolean = false;
    for (let at = 0; at < end; at++) moved = either(slideSingleEdit_U8(hunks2, at, [wrappingSub(at, 1), at + 1], a, b, unit), moved);
    if (moved) joinSlidEdits_U8(hunks, a, b, unit);
  }
}

function trimAndJoin(hunks: Pinned<Vec<Hunk>>, a: Lasting<u16[]>, b: Lasting<u16[]>, unit: Unit): void {
  let w: usize = 0;
  const end = hunks.length;
  for (let r = 0; r < end; r++) {
    const h = trimmed(hunks.room[r], a, b, unit);
    if (h.deleted() === 0 && h.inserted() === 0) continue;
    if (w > 0 && hunks.room[w - 1].touches(h)) {
      hunks.room[w - 1] = hunks.room[w - 1].withAHi(h.aHi);
      hunks.room[w - 1] = hunks.room[w - 1].withBHi(h.bHi);
    } else {
      hunks.room[w] = h;
      w++;
    }
  }
  hunks.truncate(w);
}

function trimAndJoin_U8(hunks: Pinned<Vec<Hunk>>, a: Bytes, b: Bytes, unit: Unit): void {
  let w: usize = 0;
  const end = hunks.length;
  for (let r = 0; r < end; r++) {
    const h = trimmed_U8(hunks.room[r], a, b, unit);
    if (h.deleted() === 0 && h.inserted() === 0) continue;
    if (w > 0 && hunks.room[w - 1].touches(h)) {
      hunks.room[w - 1] = hunks.room[w - 1].withAHi(h.aHi);
      hunks.room[w - 1] = hunks.room[w - 1].withBHi(h.bHi);
    } else {
      hunks.room[w] = h;
      w++;
    }
  }
  hunks.truncate(w);
}

/**
 * The later passes. The equalities around a hunk only grow until it is joined, so an edit that did not slide once
 * does not slide later. After the first of these, a pass visits only the hunks that the pass before it changed.
 */
function joinSlidEdits(hunks: Pinned<Vec<Hunk>>, a: Lasting<u16[]>, b: Lasting<u16[]>, unit: Unit): void {
  "use cold";
  const list = pinned(HunkList.new(hunks.all()));
  const end = list.hunks.length;
  const visit = pinned(new Vec<usize>());
  visit.reserve(end);
  for (let item = 0; item < end; item++) visit.push(item);
  for (;;) {
    let kept: usize = 0;
    const end = visit.length;
    for (let k = 0; k < end; k++) {
      let at: usize = visit.room[k];
      const h = trimmed(list.hunks[at], a, b, unit);
      list.hunks[at] = h;
      if (h.deleted() === 0 && h.inserted() === 0) {
        list.remove(at);
        continue;
      }
      const [prev, next] = list.links.room[at];
      if (prev < list.hunks.length && list.hunks[prev].touches(h)) {
        list.join(prev, at);
        at = prev;
      }
      // If `next` is visited too, it is trimmed first.
      const at2 = k + 1;
      if (!(at2 < visit.length && visit.room[at2] === next) && next < list.hunks.length && h.touches(list.hunks[next])) list.join(at, next);
      if (h.isSingleEdit()) {
        if (!(kept > 0 && visit.room[kept - 1] === at)) {
          visit.room[kept] = at;
          kept++;
        }
      }
    }
    visit.truncate(kept);
    let moved: boolean = false;
    visit.retain(given => {
      const slid = slideSingleEdit(list.hunks, given, list.links.room[given], a, b, unit);
      moved ||= slid;
      return slid || !list.hunks[given].isSingleEdit();
    });
    if (!moved) break;
  }
  hunks.retain(h => h.deleted() > 0 || h.inserted() > 0);
}

/**
 * The later passes. The equalities around a hunk only grow until it is joined, so an edit that did not slide once
 * does not slide later. After the first of these, a pass visits only the hunks that the pass before it changed.
 */
function joinSlidEdits_U8(hunks: Pinned<Vec<Hunk>>, a: Bytes, b: Bytes, unit: Unit): void {
  "use cold";
  const list = pinned(HunkList.new(hunks.all()));
  const end = list.hunks.length;
  const visit = pinned(new Vec<usize>());
  visit.reserve(end);
  for (let item = 0; item < end; item++) visit.push(item);
  for (;;) {
    let kept: usize = 0;
    const end = visit.length;
    for (let k = 0; k < end; k++) {
      let at: usize = visit.room[k];
      const h = trimmed_U8(list.hunks[at], a, b, unit);
      list.hunks[at] = h;
      if (h.deleted() === 0 && h.inserted() === 0) {
        list.remove(at);
        continue;
      }
      const [prev, next] = list.links.room[at];
      if (prev < list.hunks.length && list.hunks[prev].touches(h)) {
        list.join(prev, at);
        at = prev;
      }
      // If `next` is visited too, it is trimmed first.
      const at2 = k + 1;
      if (!(at2 < visit.length && visit.room[at2] === next) && next < list.hunks.length && h.touches(list.hunks[next])) list.join(at, next);
      if (h.isSingleEdit()) {
        if (!(kept > 0 && visit.room[kept - 1] === at)) {
          visit.room[kept] = at;
          kept++;
        }
      }
    }
    visit.truncate(kept);
    let moved: boolean = false;
    visit.retain(given => {
      const slid = slideSingleEdit_U8(list.hunks, given, list.links.room[given], a, b, unit);
      moved ||= slid;
      return slid || !list.hunks[given].isSingleEdit();
    });
    if (!moved) break;
  }
  hunks.retain(h => h.deleted() > 0 || h.inserted() > 0);
}

/** Lines are not trimmed: their common start or end can be part of a line. */
function trimmed(h: Hunk, a: Lasting<u16[]>, b: Lasting<u16[]>, unit: Unit): Hunk {
  if (unit === Unit.Element && !h.isSingleEdit()) {
    const p = ElemCommonPrefix<u16>(subarray(a, h.aLo, h.aHi), subarray(b, h.bLo, h.bHi), architectureEq);
    h = h.withALo(h.aLo + p);
    h = h.withBLo(h.bLo + p);
    const s = ElemCommonSuffix<u16>(subarray(a, h.aLo, h.aHi), subarray(b, h.bLo, h.bHi), architectureEq);
    h = h.withAHi(h.aHi - s);
    h = h.withBHi(h.bHi - s);
  }
  return h;
}

/** Lines are not trimmed: their common start or end can be part of a line. */
function trimmed_U8(h: Hunk, a: Bytes, b: Bytes, unit: Unit): Hunk {
  if (unit === Unit.Element && !h.isSingleEdit()) {
    const p = u8CommonPrefix(cut(a, h.aLo, h.aHi), cut(b, h.bLo, h.bHi));
    h = h.withALo(h.aLo + p);
    h = h.withBLo(h.bLo + p);
    const s = u8CommonSuffix(cut(a, h.aLo, h.aHi), cut(b, h.bLo, h.bHi));
    h = h.withAHi(h.aHi - s);
    h = h.withBHi(h.bHi - s);
  }
  return h;
}

/** Hunks that can be removed without moving the others. A removed one is left empty. */
class HunkList implements Value {
  constructor(
    readonly hunks: Lasting<Hunk[]>,
    /** The indices of the hunks before and after each, out of bounds if there is none. */
    readonly links: Inline<Pinned<Vec<[usize, usize]>>>,
  ) {}

  static new(hunks: Lasting<Hunk[]>): HunkList {
    const end = hunks.length;
    const all = pinned(new Vec<[usize, usize]>());
    all.reserve(end);
    for (let i = 0; i < end; i++) all.push([wrappingSub(i, 1), i + 1]);
    return new HunkList(hunks, all.moved());
  }

  remove(this: Pinned<HunkList>, at: usize): void {
    const next = this.hunks[at].bLo;
    this.hunks[at] = this.hunks[at].withAHi(this.hunks[at].aLo);
    this.hunks[at] = this.hunks[at].withBHi(next);
    const [prev, next2] = this.links.room[at];
    if (prev < this.links.length) this.links.room[prev] = [this.links.room[prev][0], next2];
    if (next2 < this.links.length) this.links.room[next2] = [prev, this.links.room[next2][1]];
  }

  join(this: Pinned<HunkList>, first: usize, second: usize): void {
    const hunk = this.hunks[second];
    const { aHi, bHi } = hunk;
    this.hunks[first] = this.hunks[first].withAHi(aHi);
    this.hunks[first] = this.hunks[first].withBHi(bHi);
    this.remove(second);
  }
}

/**
 * A pure insertion or deletion that ends with the entire equality before it (or starts with the entire equality
 * after it) is slid over that equality so it touches the neighbouring hunk or the edge, e.g. `A<ins>BA</ins>C` →
 * `<ins>AB</ins>AC`. `prev` and `next` are as in `HunkList::links`. Returns whether it moved.
 */
function slideSingleEdit(
  hunks: Lasting<Hunk[]>,
  at: usize,
  given: [usize, usize],
  a: Lasting<u16[]>,
  b: Lasting<u16[]>,
  unit: Unit,
): boolean {
  const [prev, next] = given;
  const h = hunks[at];
  if (!h.isSingleEdit()) return false;
  const before = h.aLo - (prev < hunks.length ? hunks[prev].aHi : 0);
  const after = (next < hunks.length ? hunks[next].aLo : a.length) - h.aHi;
  if (before === 0 || after === 0) return false;
  let seq: Lasting<u16[]>;
  let lo: usize;
  let hi: usize;
  if (h.deleted() > 0) {
    seq = a;
    lo = h.aLo;
    hi = h.aHi;
  } else {
    seq = b;
    lo = h.bLo;
    hi = h.bHi;
  }
  const edit = subarray(seq, lo, hi);
  let holds = edit.length >= before;
  if (holds) {
    // From the end: when an edit moves right pass after pass, the start of the equality can match each time.
    const from = edit.length - before;
    const count = Math.trunc((edit.length - from + BLOCK - 1) / BLOCK);
    const from2 = lo - before;
    const count2 = Math.trunc((lo - from2 + BLOCK - 1) / BLOCK);
    holds =
      count === count2 &&
      allFrom(0, count, i =>
        isSameList(
          subarray(edit, Math.max(edit.length - (i + 1) * BLOCK, from), edit.length - i * BLOCK),
          subarray(seq, Math.max(lo - (i + 1) * BLOCK, from2), lo - i * BLOCK),
          (x, y) => x === y,
        ),
      );
  }
  let holds2 = holds;
  if (holds2) {
    const at = hi - before;
    holds2 = unit === Unit.Element || at === lo || at === hi || ElemIsNewline(seq[at - 1]);
  }
  let by: int;
  if (holds2) {
    by = 0 - before;
  } else {
    let holds = edit.length >= after;
    if (holds) {
      const to = hi + after;
      holds = edit.length >= to - hi && isSameList(subarray(edit, 0, to - hi), subarray(seq, hi, to), (x, y) => x === y);
    }
    let holds2 = holds;
    if (holds2) {
      const at = lo + after;
      holds2 = unit === Unit.Element || at === lo || at === hi || ElemIsNewline(seq[at - 1]);
    }
    if (holds2) by = after;
    else return false;
  }
  hunks[at] = new Hunk(usizeOfInt(h.aLo + by), usizeOfInt(h.aHi + by), usizeOfInt(h.bLo + by), usizeOfInt(h.bHi + by));
  return true;
}

/**
 * A pure insertion or deletion that ends with the entire equality before it (or starts with the entire equality
 * after it) is slid over that equality so it touches the neighbouring hunk or the edge, e.g. `A<ins>BA</ins>C` →
 * `<ins>AB</ins>AC`. `prev` and `next` are as in `HunkList::links`. Returns whether it moved.
 */
function slideSingleEdit_U8(hunks: Lasting<Hunk[]>, at: usize, given: [usize, usize], a: Bytes, b: Bytes, unit: Unit): boolean {
  const [prev, next] = given;
  const h = hunks[at];
  if (!h.isSingleEdit()) return false;
  const before = h.aLo - (prev < hunks.length ? hunks[prev].aHi : 0);
  const after = (next < hunks.length ? hunks[next].aLo : a.length) - h.aHi;
  if (before === 0 || after === 0) return false;
  let seq: Bytes;
  let lo: usize;
  let hi: usize;
  if (h.deleted() > 0) {
    seq = a;
    lo = h.aLo;
    hi = h.aHi;
  } else {
    seq = b;
    lo = h.bLo;
    hi = h.bHi;
  }
  const edit = cut(seq, lo, hi);
  let holds = edit.length >= before;
  if (holds) {
    // From the end: when an edit moves right pass after pass, the start of the equality can match each time.
    const from = edit.length - before;
    const count = Math.trunc((edit.length - from + BLOCK - 1) / BLOCK);
    const from2 = lo - before;
    const count2 = Math.trunc((lo - from2 + BLOCK - 1) / BLOCK);
    holds =
      count === count2 &&
      allFrom(0, count, i =>
        isSame(
          cut(edit, Math.max(edit.length - (i + 1) * BLOCK, from), edit.length - i * BLOCK),
          cut(seq, Math.max(lo - (i + 1) * BLOCK, from2), lo - i * BLOCK),
        ),
      );
  }
  let holds2 = holds;
  if (holds2) {
    const at = hi - before;
    holds2 = unit === Unit.Element || at === lo || at === hi || u8IsNewline(seq[at - 1]);
  }
  let by: int;
  if (holds2) {
    by = 0 - before;
  } else {
    let holds: boolean = edit.length >= after && startsWith(edit, cut(seq, hi, hi + after));
    if (holds) {
      const at = lo + after;
      holds = unit === Unit.Element || at === lo || at === hi || u8IsNewline(seq[at - 1]);
    }
    if (holds) by = after;
    else return false;
  }
  hunks[at] = new Hunk(usizeOfInt(h.aLo + by), usizeOfInt(h.aHi + by), usizeOfInt(h.bLo + by), usizeOfInt(h.bHi + by));
  return true;
}

const BLOCK: usize = 0x200;

/**
 * diff-match-patch `diff_cleanupSemantic`, `diff_cleanupSemanticLossless`
 * and the overlap-extraction pass, over byte ranges.
 */
function cleanupSemantic(hunks: Pinned<Vec<Hunk>>, scratch: Pinned<Vec<Hunk>>, a: Bytes, b: Bytes, kmp: Pinned<Vec<u32>>): void {
  // 1. An equality no longer than the edits on either side of it is noise:
  //    fold it into one larger edit.
  let changed: boolean = false;
  let w: usize = 0;
  const end = hunks.length;
  for (let r = 0; r < end; r++) {
    let cur = hunks.room[r];
    while (w > 0) {
      const l = hunks.room[w - 1];
      const gap = cur.aLo - l.aHi;
      if (gap <= Math.max(l.deleted(), l.inserted()) && gap <= Math.max(cur.deleted(), cur.inserted())) {
        cur = new Hunk(l.aLo, cur.aHi, l.bLo, cur.bHi);
        w--;
        changed = true;
      } else {
        break;
      }
    }
    hunks.room[w] = cur;
    w++;
  }
  hunks.truncate(w);
  if (changed) cleanupMerge(hunks, a, b);
  // 2. Slide single edits sideways to the most semantically pleasing spot.
  //    e.g. `The c<ins>at c</ins>ame.` → `The <ins>cat </ins>came.`
  cleanupSemanticLossless(hunks, a, b);
  // 3. `<del>abcxxx</del><ins>xxxdef</ins>` → `<del>abc</del>xxx<ins>def</ins>`
  //    (and the mirror case) when the overlap is at least half of either edit.
  scratch.length = 0;
  for (const h of hunks.all()) {
    const del = cut(a, h.aLo, h.aHi);
    const ins = cut(b, h.bLo, h.bHi);
    if (del.length === 0 || ins.length === 0) {
      scratch.push(h);
      continue;
    }
    const fwd = commonOverlap(del, ins, kmp);
    const rev = commonOverlap(ins, del, kmp);
    if (fwd >= rev) {
      if (fwd > 0 && (fwd * 2 >= del.length || fwd * 2 >= ins.length)) {
        pushNonempty(scratch, new Hunk(h.aLo, h.aHi - fwd, h.bLo, /* bHi */ h.bLo));
        pushNonempty(scratch, new Hunk(/* aLo */ h.aHi, h.aHi, h.bLo + fwd, h.bHi));
        continue;
      }
    } else if (rev * 2 >= del.length || rev * 2 >= ins.length) {
      pushNonempty(scratch, new Hunk(h.aLo, /* aHi */ h.aLo, h.bLo, h.bHi - rev));
      pushNonempty(scratch, new Hunk(h.aLo + rev, h.aHi, /* bLo */ h.bHi, h.bHi));
      continue;
    }
    scratch.push(h);
  }
  const old = pinned(hunks.moved());
  hunks.become(scratch.moved());
  scratch.become(old);
}

function cleanupSemanticLossless(hunks: Pinned<Vec<Hunk>>, a: Bytes, b: Bytes): void {
  // In-place compaction: `hunks[..w]` is output, `hunks[r..]` input.
  let w: usize = 0;
  const end = hunks.length;
  for (let r = 0; r < end; r++) {
    const h = hunks.room[r];
    let prevA: usize;
    let prevB: usize;
    if (w === 0) {
      prevA = 0;
      prevB = 0;
    } else {
      prevA = hunks.room[w - 1].aHi;
      prevB = hunks.room[w - 1].bHi;
    }
    const nextA = r + 1 === hunks.length ? a.length : hunks.room[r + 1].aLo;
    const before = h.aLo - prevA;
    const after = nextA - h.aHi;
    if (before === 0 || after === 0 || (h.deleted() > 0 && h.inserted() > 0)) {
      hunks.room[w] = h;
      w++;
      continue;
    }
    // Work in the coordinates of whichever side holds the edit text; the
    // other side's (empty) range moves in lockstep.
    let seq: Bytes;
    let lo: usize;
    let hi: usize;
    if (h.deleted() > 0) {
      seq = a;
      lo = h.aLo;
      hi = h.aHi;
    } else {
      seq = b;
      lo = h.bLo;
      hi = h.bHi;
    }
    let lo2: usize = lo;
    let hi2: usize = hi;
    const origLo = lo2;
    const eq1Start = lo2 - before;
    const eq2End = hi2 + after;
    // First, shift the edit as far left as possible (staying on a
    // character boundary; `hi` moves with `lo` through identical bytes so
    // checking one side is enough).
    let shift: usize = u8CommonSuffix(cut(seq, eq1Start, lo2), cut(seq, lo2, hi2));
    while (shift > 0 && isUtf8Cont(seq, lo2 - shift)) shift--;
    lo2 -= shift;
    hi2 -= shift;
    // Second, step character by character right, looking for the best fit.
    let best: [usize, u32] = [
      lo2,
      (semanticScore(cut(seq, eq1Start, lo2), cut(seq, lo2, hi2)) + semanticScore(cut(seq, lo2, hi2), cut(seq, hi2, eq2End))) >>> 0,
    ];
    while (hi2 < eq2End && seq[lo2] === seq[hi2]) {
      lo2++;
      hi2++;
      if (isUtf8Cont(seq, lo2)) continue;
      const score =
        (semanticScore(cut(seq, eq1Start, lo2), cut(seq, lo2, hi2)) + semanticScore(cut(seq, lo2, hi2), cut(seq, hi2, eq2End))) >>> 0;
      // The >= encourages trailing rather than leading whitespace on edits.
      if (score >= best[1]) best = [lo2, score];
    }
    const delta = best[0] - origLo;
    const h2: Hunk = new Hunk(usizeOfInt(h.aLo + delta), usizeOfInt(h.aHi + delta), usizeOfInt(h.bLo + delta), usizeOfInt(h.bHi + delta));
    if (r + 1 < hunks.length && h2.aHi === hunks.room[r + 1].aLo && h2.bHi === hunks.room[r + 1].bLo) {
      // Joined the next hunk: fold into it and let it be processed in turn.
      const at = r + 1;
      hunks.room[at] = hunks.room[at].withALo(h2.aLo);
      const at2 = r + 1;
      hunks.room[at2] = hunks.room[at2].withBLo(h2.bLo);
    } else if (w > 0 && hunks.room[w - 1].aHi === h2.aLo && hunks.room[w - 1].bHi === h2.bLo) {
      const at = w - 1;
      hunks.room[at] = hunks.room[at].withAHi(h2.aHi);
      const at2 = w - 1;
      hunks.room[at2] = hunks.room[at2].withBHi(h2.bHi);
    } else {
      hunks.room[w] = h2;
      w++;
    }
  }
  hunks.truncate(w);
}

/** Scores how good a boundary between `one` and `two` is; 6 (best) to 0. */
function semanticScore(one: Bytes, two: Bytes): u32 {
  // Edges are the best.
  if (one.length === 0 || two.length === 0) return 6;
  const char = one[one.length - 1];
  const twoChar = two[0];
  const nonAlphanumeric = !isAsciiAlphanumeric(char);
  const nonAlphanumeric2 = !isAsciiAlphanumeric(twoChar);
  const whitespace = nonAlphanumeric && isAsciiBlank(char);
  const whitespace2 = nonAlphanumeric2 && isAsciiBlank(twoChar);
  const lineBreak = whitespace && isAsciiControl(char);
  const lineBreak2 = whitespace2 && isAsciiControl(twoChar);
  const blankLine = lineBreak && (endsWithText(one, "\n\n") || endsWithText(one, "\n\r\n"));
  const blankLine2 =
    lineBreak2 &&
    (startsWithText(two, "\n\n") || startsWithText(two, "\r\n\n") || startsWithText(two, "\n\r\n") || startsWithText(two, "\r\n\r\n"));
  // End of sentence.
  if (blankLine || blankLine2) return 5;
  if (lineBreak || lineBreak2) return 4;
  if (nonAlphanumeric && !whitespace && whitespace2) return 3;
  if (whitespace || whitespace2) return 2;
  if (nonAlphanumeric || nonAlphanumeric2) return 1;
  return 0;
}

/** Length of the longest suffix of `x` that is a prefix of `y`, in O(|x|+|y|). */
function commonOverlap(bytess: Bytes, bytess2: Bytes, fail: Pinned<Vec<u32>>): usize {
  // Overlap extraction is cosmetic; don't build megabyte automata for it.
  const n = Math.min(Math.min(bytess.length, bytess2.length), OVERLAP_MAX);
  if (n === 0) return 0;
  const bytes = cut(bytess, bytess.length - n);
  const bytes2 = cut(bytess2, 0, n);
  if (isSame(bytes, bytes2)) return n;
  if (n <= 16) {
    // Not worth building an automaton for.
    let found: usize | null = null;
    for (let item = n - 1; item >= 1; item--) {
      if (isSame(cut(bytes, n - item), cut(bytes2, 0, item))) {
        found = item;
        break;
      }
    }
    return found ?? 0;
  }
  // KMP failure function of `y`, then run `x` through the automaton.
  fail.length = 0;
  fail.resize(n, 0);
  let k: usize = 0;
  for (let i = 1; i < n; i++) {
    while (k > 0 && bytes2[i] !== bytes2[k]) k = fail.room[k - 1];
    if (bytes2[i] === bytes2[k]) k++;
    fail.room[i] = k >>> 0;
  }
  k = 0;
  for (const c of bytes) {
    while (k > 0 && c !== bytes2[k]) k = fail.room[k - 1];
    if (c === bytes2[k]) k++;
    if (k === n) k = fail.room[k - 1];
  }
  return k;
}

const OVERLAP_MAX: usize = 64 << 10;

/** Whether `s[i]` exists and is a UTF-8 continuation byte. */
export function isUtf8Cont(s: Bytes, i: usize): boolean {
  "use inline";
  return i < s.length && (s[i] & 192) === 128;
}

/**
 * Widens each hunk so that no edge falls inside a UTF-8 sequence or a surrogate
 * pair. Edges only
 * ever move outward through the neighbouring equality (whose bytes are the
 * same on both sides), so the diff stays valid; a hunk just gains a shared
 * lead byte or two, and hunks whose separating equality is consumed merge.
 */
function alignToCharacters(hunks: Pinned<Vec<Hunk>>, a: Lasting<u16[]>): void {
  let w: usize = 0;
  let r: usize = 0;
  while (r < hunks.length) {
    let h = hunks.room[r];
    r++;
    const floor = w === 0 ? 0 : hunks.room[w - 1].aHi;
    while (h.aLo > floor) {
      const i = h.aLo;
      if (!(i < a.length && u16ContinuesCharacter(a[i]))) break;
      h = h.withALo(h.aLo - 1);
      h = h.withBLo(h.bLo - 1);
    }
    for (;;) {
      const ceil = r < hunks.length ? hunks.room[r].aLo : a.length;
      while (h.aHi < ceil) {
        const i = h.aHi;
        if (!(i < a.length && u16ContinuesCharacter(a[i]))) break;
        h = h.withAHi(h.aHi + 1);
        h = h.withBHi(h.bHi + 1);
      }
      if (r < hunks.length && h.aHi === hunks.room[r].aLo) {
        h = h.withAHi(hunks.room[r].aHi);
        h = h.withBHi(hunks.room[r].bHi);
        r++;
        continue;
      }
      break;
    }
    hunks.room[w] = h;
    w++;
  }
  hunks.truncate(w);
}

/**
 * Widens each hunk so that no edge falls inside a UTF-8 sequence or a surrogate
 * pair. Edges only
 * ever move outward through the neighbouring equality (whose bytes are the
 * same on both sides), so the diff stays valid; a hunk just gains a shared
 * lead byte or two, and hunks whose separating equality is consumed merge.
 */
function alignToCharacters_U8(hunks: Pinned<Vec<Hunk>>, a: Bytes): void {
  let w: usize = 0;
  let r: usize = 0;
  while (r < hunks.length) {
    let h = hunks.room[r];
    r++;
    const floor = w === 0 ? 0 : hunks.room[w - 1].aHi;
    while (h.aLo > floor) {
      const i = h.aLo;
      if (!(i < a.length && u8ContinuesCharacter(a[i]))) break;
      h = h.withALo(h.aLo - 1);
      h = h.withBLo(h.bLo - 1);
    }
    for (;;) {
      const ceil = r < hunks.length ? hunks.room[r].aLo : a.length;
      while (h.aHi < ceil) {
        const i = h.aHi;
        if (!(i < a.length && u8ContinuesCharacter(a[i]))) break;
        h = h.withAHi(h.aHi + 1);
        h = h.withBHi(h.bHi + 1);
      }
      if (r < hunks.length && h.aHi === hunks.room[r].aLo) {
        h = h.withAHi(hunks.room[r].aHi);
        h = h.withBHi(hunks.room[r].bHi);
        r++;
        continue;
      }
      break;
    }
    hunks.room[w] = h;
    w++;
  }
  hunks.truncate(w);
}

// From src/text_diff/lib.rs:
// The semantic post-processing (`cleanup_semantic`) is a port of the
// corresponding passes from diff-match-patch, operating on index ranges
// instead of owned strings.
//
// diff-match-patch is Copyright 2018 The diff-match-patch Authors,
// licensed under the Apache License, Version 2.0.
