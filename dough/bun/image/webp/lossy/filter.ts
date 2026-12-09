"use dough";
// The loop filter, from jsc/bindings/highway_webp_decoder.cpp
import * as V from "dough";
import { requires, store32 } from "dough";
import type { Cpu } from "dough";
import { apart } from "../../lanes.ts";

/** A macroblock has rows of 32 bytes: 16 of luma, and in the first eight 8 of U and 8 of V. The last of the one above come first. */
export const enum Tile {
  Row = 32,
  Chroma = 16,
  /** Rows of luma that are kept, and half as many of chroma */
  Kept = 8,
  Start = 256,
  Size = 768,
  /** Where a macroblock starts behind its left neighbor */
  Second = 1024,
}

/** Of a tile that luma alone is filtered in, or with chroma if vectors are wide, or chroma alone */
type Part = 0 | 16;

const enum Kind {
  Simple,
  Inner,
  Outer,
}

/** Eight vectors across an edge, with a lane for each position along it: p3 p2 p1 p0 q0 q1 q2 q3. Only in `lanes` */
function filterEdge<W extends Width>(
  d: Cpu<W>,
  kind: Kind,
  strength: u32,
  lanes: U8<W>,
  load: (i: Int<0, 7>) => U8<W>,
  store: (i: Int<0, 7>, v: U8<W>) => void,
): void {
  "use inline";
  const zero = V.splat8(d, 0), sign = V.splat8(d, 128), p1 = load(2), p0 = load(3), q0 = load(4), q1 = load(5);
  const shifted = (v: U8<W>, n: Int<1, 3>): U8<W> => V.and(V.as8(V.shr(V.as16(v), n)), V.splat8(d, 255 >> n));
  const signed = (i: Int<0, 7>): U8<W> => V.xor(load(i), sign), put = (i: Int<0, 7>, v: U8<W>): void => store(i, V.xor(v, sign));
  const inner = apart(p0, q0), step = V.addSaturated(V.addSaturated(inner, inner), shifted(apart(p1, q1), 1));
  let excess = V.subSaturated(step, V.splat8(d, strength & 255)), isSmooth = zero;
  if (kind !== Kind.Simple) {
    const variance = V.max8(apart(p1, p0), apart(q0, q1)), p2 = load(1), q2 = load(6);
    const steps = V.max8(V.max8(apart(load(0), p2), apart(p2, p1)), V.max8(apart(q1, q2), apart(q2, load(7))));
    excess = V.or(excess, V.subSaturated(V.max8(variance, steps), V.splat8(d, (strength >>> 8) & 255)));
    isSmooth = V.eq(V.subSaturated(variance, V.splat8(d, (strength >>> 16) & 255)), zero);
  }
  const isFiltered = V.and(V.eq(excess, zero), lanes);
  if (V.isZero(isFiltered)) return;
  const plus = V.addSaturatedSigned, minus = V.subSaturatedSigned, before = signed(2), p = signed(3), q = signed(4), after = signed(5);
  const across = minus(before, after), rise = minus(q, p), outer = kind === Kind.Inner ? V.andNot(across, isSmooth) : across;
  // In this order the saturation on the way makes no difference.
  const delta = V.and(plus(rise, plus(rise, plus(rise, outer))), isFiltered);
  const rough = V.xor(kind === Kind.Outer ? V.andNot(delta, isSmooth) : delta, sign), sixteen = V.splat8(d, 16);
  const fromQ = shifted(V.addSaturated(rough, V.splat8(d, 4)), 3), toP = shifted(V.addSaturated(rough, V.splat8(d, 3)), 3);
  const newP = plus(p, V.sub(toP, sixteen)), newQ = minus(q, V.sub(fromQ, sixteen));
  if (kind !== Kind.Outer) {
    put(3, newP);
    put(4, newQ);
  }
  if (kind === Kind.Inner) {
    const half = V.and(V.sub(V.average8(fromQ, zero), V.splat8(d, 8)), isSmooth);
    put(2, plus(before, half));
    put(5, minus(after, half));
  }
  if (kind !== Kind.Outer) return;
  // (9, 18 and 27 times delta + 63) >> 7 is the opposite of (as many times its opposite + 64) >> 7.
  const smooth = V.and(delta, isSmooth), low = V.as16(V.zipLow(zero, smooth)), high = V.as16(V.zipHigh(zero, smooth));
  for (const i of [1, 2, 3] as const) {
    const factor = V.splat16(d, 65536 - 9 * i), by = V.packSigned16(V.mulRounded16(low, factor), V.mulRounded16(high, factor));
    put(i, minus(i === 3 ? newP : i === 2 ? before : signed(1), by));
    put(7 - i, plus(i === 3 ? newQ : i === 2 ? after : signed(6), by));
  }
}

/** The lanes of luma */
function lumaLanes<W extends Width>(d: Cpu<W>): U8<W> {
  "use inline";
  return V.evenBlocks(V.splat8(d, 255), V.splat8(d, 0));
}

/** Luma of the first and chroma of the second, if there is room for it */
function mixed<W extends Width>(d: Cpu<W>, a: U64<W>, b: U64<W>): U64<W> {
  "use inline";
  const wide = V.withAvx2(d);
  return wide === null ? a : V.as64(V.blend32(wide, V.as32(a), V.as32(b), 0xf0));
}

/** From rows to columns, or back. A column of chroma is that of U and that of V. */
function turn<W extends Width>(d: Cpu<W>, part: Part, from: Uint8Array, to: Uint8Array): void {
  "use noinline";
  requires(from.length >= 528 && to.length >= 528);
  const rounds = (at: Int<0, 256>, use: (get: (i: Int<0, 7>) => U64<W>) => void): void => {
    "use inline";
    const row = (i: Int<0, 7>): U8<W> => V.load(d, from, at + Tile.Row * i);
    let a = row(0), b = row(1), c = row(2), e = row(3), f = row(4), g = row(5), h = row(6), j = row(7);
    for (const _ of [0, 1, 2] as const)
      [a, b, c, e, f, g, h, j] = [
        V.zipLow(a, f), V.zipHigh(a, f), V.zipLow(b, g), V.zipHigh(b, g), V.zipLow(c, h), V.zipHigh(c, h), V.zipLow(e, j), V.zipHigh(e, j),
      ];
    use(i => V.as64(i < 4 ? (i < 2 ? (i < 1 ? a : b) : i < 3 ? c : e) : i < 6 ? (i < 5 ? f : g) : i < 7 ? h : j));
  };
  const put = (i: Int<0, 7>, first: U64<W>, second: U64<W>): void => {
    V.store(to, part + Tile.Row * 2 * i, V.as8(V.zipLow(first, second)));
    V.store(to, part + Tile.Row * (2 * i + 1), V.as8(V.zipHigh(first, second)));
  };
  if (part !== 0) return rounds(Tile.Chroma, get => {
    for (const i of [0, 1, 2, 3] as const) put(i, get(i), get(i + 4));
  });
  rounds(0, first => rounds(8 * Tile.Row, second => {
    for (const i of [0, 1, 2, 3] as const) {
      put(i, first(i), mixed(d, second(i), first(i + 4)));
      put(i + 4, first(i + 4), second(i + 4));
    }
  }));
}

/** The first four columns or the last four */
function turnFour<W extends Width>(d: Cpu<W>, part: Part, isLast: boolean, rows: Uint8Array, columns: Uint8Array): void {
  "use inline";
  requires(rows.length >= 528 && columns.length >= 144);
  const order = V.repeat(d, V.u8x16(0, 8, 4, 12, 1, 9, 5, 13, 2, 10, 6, 14, 3, 11, 7, 15));
  const halves = (i: Int<0, 7>): U32<W> => {
    const row = V.as64(V.load(d, rows, part + Tile.Row * i));
    if (part !== 0) return V.as32(row);
    const below = V.as64(V.load(d, rows, Tile.Row * (i + 8)));
    return V.as32(mixed(d, isLast ? V.zipHigh(row, below) : V.zipLow(row, below), row));
  };
  const two = (i: Int<0, 6>): U16<W> =>
    V.as16(V.shuffle(V.as8(isLast ? V.odds32(halves(i), halves(i + 1)) : V.evens32(halves(i), halves(i + 1))), order));
  const a = two(0), b = two(2), c = two(4), e = two(6);
  const low = V.as32(V.zipLow(a, b)), high = V.as32(V.zipHigh(a, b));
  const lowBelow = V.as32(V.zipLow(c, e)), highBelow = V.as32(V.zipHigh(c, e));
  V.store(columns, part, V.as8(V.zipLow(low, lowBelow)));
  V.store(columns, part + Tile.Row, V.as8(V.zipHigh(low, lowBelow)));
  V.store(columns, part + 2 * Tile.Row, V.as8(V.zipLow(high, highBelow)));
  V.store(columns, part + 3 * Tile.Row, V.as8(V.zipHigh(high, highBelow)));
}

function turnFourBack<W extends Width>(d: Cpu<W>, part: Part, isLast: boolean, columns: Uint8Array, rows: Uint8Array): void {
  "use inline";
  requires(rows.length >= 528 && columns.length >= 144);
  const column = (i: Int<0, 3>): U8<W> => V.load(d, columns, part + Tile.Row * i);
  const put = (group: Int<0, 3>, v: U16<W>): void => {
    const first = V.as32(V.block(v, 0)), second = V.as32(V.block(v, 1));
    for (const i of [0, 1, 2, 3] as const) {
      const chroma = Tile.Row * (4 * (group & 1) + i) + Tile.Chroma + 8 * (group >> 1) + (isLast ? 4 : 0);
      if (part === 0) store32(rows, Tile.Row * (4 * group + i) + (isLast ? 12 : 0), V.lane(first, i));
      if (part !== 0 || d.bytes > 16) store32(rows, chroma, V.lane(second, i));
    }
  };
  const low = V.as16(V.zipLow(column(0), column(1))), lowAfter = V.as16(V.zipLow(column(2), column(3)));
  const high = V.as16(V.zipHigh(column(0), column(1))), highAfter = V.as16(V.zipHigh(column(2), column(3)));
  put(0, V.zipLow(low, lowAfter));
  put(1, V.zipHigh(low, lowAfter));
  put(2, V.zipLow(high, highAfter));
  put(3, V.zipHigh(high, highAfter));
}

export class Filter {
  /** Four of the macroblock on the left come first. */
  private readonly columns: Inline<Uint8Array, 656> = new Uint8Array(656);

  /** `lines` starts four in front of the macroblock. */
  private edges<W extends Width>(d: Cpu<W>, isSimple: boolean, strength: u32, part: Part, lines: Uint8Array, hasOuter: boolean): void {
    "use noinline";
    requires(lines.length >= 656);
    const edge = (kind: Kind, limits: u32, lanes: U8<W>, at: Int<0, 400>): void => {
      "use inline";
      filterEdge(d, kind, limits, lanes, i => V.load(d, lines, at + Tile.Row * i), (i, v) => V.store(lines, at + Tile.Row * i, v));
    };
    let lanes = V.splat8(d, 255);
    if (hasOuter && isSimple) edge(Kind.Simple, (strength + 4) >>> 0, lanes, part);
    else if (hasOuter) edge(Kind.Outer, (strength + 4) >>> 0, lanes, part);
    if (strength >>> 24 === 0) return;
    for (let i = 1; i < (part === 0 ? 4 : 2); i++) {
      if (isSimple) edge(Kind.Simple, strength, lanes, part + 4 * Tile.Row * i);
      else edge(Kind.Inner, strength, lanes, part + 4 * Tile.Row * i);
      lanes = lumaLanes(d);
    }
  }

  /** `tiles` starts with that on the left. */
  private macroblock<W extends Width>(
    d: Cpu<W>,
    isSimple: boolean,
    strength: u32,
    part: Part,
    tiles: Uint8Array,
    hasLeft: boolean,
    hasAbove: boolean,
  ): void {
    requires(tiles.length >= 3 * Tile.Size);
    const columns = this.columns, own = columns.subarray(4 * Tile.Row), hasInner = strength >>> 24 !== 0;
    const left = tiles.subarray(Tile.Start), rows = tiles.subarray(Tile.Second);
    if (hasLeft) turnFour(d, part, true, left, columns);
    if (hasInner) turn(d, part, rows, own);
    else if (hasLeft) turnFour(d, part, false, rows, own);
    this.edges(d, isSimple, strength, part, columns, hasLeft);
    if (hasLeft) turnFourBack(d, part, true, columns, left);
    if (hasInner) turn(d, part, own, rows);
    else if (hasLeft) turnFourBack(d, part, false, own, rows);
    this.edges(d, isSimple, strength, part, tiles.subarray(Tile.Second - 4 * Tile.Row), hasAbove);
  }

  /** There is a tile in front of the first. */
  row<W extends Width>(d: Cpu<W>, isSimple: boolean, strengths: Uint32Array, tiles: Uint8Array, hasAbove: boolean): void {
    for (let i = 0; i < strengths.length; i++) {
      const strength = strengths[i], two = tiles.subarray(Tile.Size * i);
      if ((strength & 255) === 0) continue;
      if (isSimple) this.macroblock(V.simd128(), true, strength, 0, two, i > 0, hasAbove);
      else this.macroblock(d, false, strength, 0, two, i > 0, hasAbove);
      if (!isSimple && d.bytes === 16) this.macroblock(d, false, strength, Tile.Chroma, two, i > 0, hasAbove);
    }
  }
}
