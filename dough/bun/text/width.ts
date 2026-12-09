// Bun.stringWidth, from stringWidth.cpp and highway_strings.cpp
import {
  and,
  andNot,
  as8,
  ch,
  clz64,
  ctz64,
  eq,
  equalBits,
  gt,
  isZero,
  load,
  loadPart,
  max8,
  or,
  popcount64,
  splat16,
  splat8,
  sub,
  topBits,
  u64,
  wideFor,
  withUnits,
  wrapU64,
} from "dough";
import type { Cpu } from "dough";
import { consumeAnsi, ESC, isEscape } from "./ansi.ts";
import { Cluster, tables, widthAlone, widthOf } from "./graphemes.ts";
import type { Units } from "./units.ts";

const isVisible = (c: u8): boolean => c >= 0x20 && (c < 0x7f || c > 0x9f) && c !== 0xad;
const below = (n: Int<0, 64>): u64 => (n === 64 ? 0xffffffffffffffffn : wrapU64(1n << u64(n)) - 1n);

function outside<W extends Width>(d: Cpu<W>, v: U8<W>, least: u8, most: u8): U8<W> {
  "use inline";
  return gt(sub(v, splat8(d, least)), splat8(d, most - least));
}

function visibleBits<W extends Width>(d: Cpu<W>, v: U8<W>): u64 {
  "use inline";
  return topBits(andNot(and(gt(v, splat8(d, 0x1f)), outside(d, v, 0x7f, 0x9f)), eq(v, splat8(d, 0xad))));
}

function latin1Width(s: Uint8Array): usize {
  let count = 0;
  let i = wideFor(s.length, d => {
    let at = 0;
    for (; at + d.bytes <= s.length; at += d.bytes) count += popcount64(visibleBits(d, load(d, s, at)));
    return at;
  });
  for (; i < s.length; i++) if (isVisible(s[i])) count++;
  return count;
}

/** A vector is classified once. The sequences that begin with `ESC [` and end in it are taken out of the masks. */
function latin1WidthWithoutAnsi(s: Uint8Array): usize {
  let count = 0;
  let i = wideFor(s.length, d => {
    let at = 0;
    const n = d.bytes;
    const shifted = (i: usize) => sub(load(d, s, i), splat8(d, 0x20));
    next: while (at + n <= s.length) {
      const v = load(d, s, at);
      if (isZero(outside(d, v, 0x20, 0x7e))) {
        const start = at;
        for (at += n; at + 4 * n <= s.length; at += 4 * n) {
          if (!isZero(gt(max8(max8(shifted(at), shifted(at + n)), max8(shifted(at + 2 * n), shifted(at + 3 * n))), splat8(d, 0x5e)))) break;
        }
        count += at - start;
        continue;
      }
      const is = (c: u8): u64 => equalBits(v, splat8(d, c));
      let visible = visibleBits(d, v);
      let starts = is(ESC) | (topBits(outside(d, v, 0x90, 0x9f)) ^ below(d.bytes));
      if (starts !== 0n) {
        const finals = topBits(outside(d, v, 0x40, 0x7e)) ^ below(d.bytes);
        const ends = finals | is(0x18) | is(0x1a) | is(0x9c) | is(ESC);
        const brackets = (is(ch("[")) >> 1n) & is(ESC);
        // A carry runs from each beginning to its end.
        const reached = wrapU64(wrapU64(starts << 2n) + (ends ^ below(d.bytes))) & ends;
        const last = (63 - clz64(starts)) & 63, whole = reached >> u64(last) === 0n ? last : d.bytes, begun = starts & below(whole);
        if (whole > 0 && (begun & brackets) === begun && (reached & finals) === reached) {
          count += popcount64(visible & wrapU64(~wrapU64(wrapU64(reached << 1n) - begun)) & below(whole));
          at += whole;
          continue;
        }
        do {
          const start = ctz64(starts);
          const after = start < 62 ? ends & wrapU64(~below(start + 2)) : 0n;
          if (((brackets >> u64(start & 63)) & 1n) === 0n || after === 0n) {
            count += popcount64(visible & below(start));
            at = Math.max(consumeAnsi(s, at + start), at + start + 1);
            continue next;
          }
          const end = ctz64(after) & 63;
          visible &= wrapU64(~below(end + 1)) | below(start);
          starts &= wrapU64(~below(end)) & (is(ESC) | wrapU64(~below(end + 1)));
        } while (starts !== 0n);
      }
      count += popcount64(visible);
      at += d.bytes;
    }
    const rest = s.length - at;
    if (rest < 0 || rest > n || (topBits(outside(d, loadPart(d, s, at, rest), 0x20, 0x7e)) & below(rest)) !== 0n) return at;
    count += rest;
    return s.length;
  });
  while (i < s.length) {
    if (isEscape(s[i])) i = consumeAnsi(s, i);
    else if (isVisible(s[i++])) count++;
  }
  return count;
}

function sumOfWidths<A extends Units>(s: A, skipsAnsi: boolean, width: (c: u32) => int): usize {
  let sum = 0;
  for (let i = 0; i < s.length;) {
    if (skipsAnsi && isEscape(s[i])) {
      i = consumeAnsi(s, i);
      continue;
    }
    let c: u32 = s[i++];
    if (c >> 10 === 0x36 && i < s.length && s[i] >> 10 === 0x37) c = 0x10000 + ((c & 0x3ff) << 10) + (s[i++] & 0x3ff);
    sum += width(c);
  }
  return sum;
}

/** For what is always a cluster of its own, else 0. */
function plainWidth(u: u16): Int<0, 2> {
  if (u < 0x530)
    return (u >= 0x20 && u <= 0x7e) ||
      (u >= 0xa0 && u <= 0x2ff && u !== 0xa9 && u !== 0xad && u !== 0xae) ||
      (u >= 0x370 && (u <= 0x482 || u >= 0x48a))
      ? 1
      : 0;
  if (u < 0x3400) return u >= 0x3041 && u <= 0x30ff && (u <= 0x3096 || u >= 0x309b) ? 2 : 0;
  return u <= 0x4dbf || (u >= 0x4e00 && u <= 0x9fff) || (u >= 0xac00 && u <= 0xd7a3) || (u >= 0xff01 && u <= 0xff60) ? 2 : 0;
}

class Utf16Width implements Value {
  private sum: int = 0;
  private readonly cluster = new Cluster();
  private readonly tables = tables();
  private previous: u8 = 0;
  private state: u8 = 0;
  private hasPrevious = false;

  constructor(private readonly isAmbiguousWide: boolean) {}

  private add(c: u32): void {
    const packed = this.tables.classify(c);
    const decision = this.hasPrevious ? this.tables.decision(this.previous, packed, this.state) : 1;
    this.state = decision >> 1;
    if ((decision & 1) !== 0) {
      this.sum += this.cluster.width;
      this.cluster.reset(c, packed, this.isAmbiguousWide);
    } else {
      this.cluster.add(c, packed, this.isAmbiguousWide);
    }
    this.hasPrevious = true;
    this.previous = packed;
  }

  /** After a run that has been counted, but for its last unit. */
  private restartWith(last: u16): void {
    this.hasPrevious = false;
    this.add(last);
  }

  private addPlainRun(s: Uint16Array, from: usize): usize {
    let width = 0;
    let i = wideFor(s.length, d => {
      let at = from;
      for (; at + (d.bytes >> 1) <= s.length; at += d.bytes >> 1) {
        const v = load(d, s, at);
        const not = (least: u16, most: u16) => gt(sub(v, splat16(d, least)), splat16(d, most - least));
        const is = (u: u16) => eq(v, splat16(d, u));
        const ascii = Math.min(ctz64(topBits(as8(not(0x20, 0x7e)))), d.bytes) >> 1;
        if (2 * ascii === d.bytes || s[at + ascii] < 0xa0) {
          width += ascii;
          if (2 * ascii < d.bytes) return at + ascii;
          continue;
        }
        const isNotLatin = or(not(0xa0, 0x2ff), or(is(0xa9), or(is(0xad), is(0xae))));
        const isNotNarrow = and(and(not(0x20, 0x7e), isNotLatin), and(not(0x370, 0x482), not(0x48a, 0x52f)));
        const isNotKana = and(not(0x3041, 0x3096), not(0x309b, 0x30ff));
        const isNotHan = and(not(0x3400, 0x4dbf), not(0x4e00, 0x9fff));
        const isNotWide = and(and(isNotKana, isNotHan), and(not(0xac00, 0xd7a3), not(0xff01, 0xff60)));
        const plain = Math.min(ctz64(topBits(as8(and(isNotNarrow, isNotWide)))), d.bytes);
        width += plain - (popcount64(topBits(as8(isNotWide)) & below(plain)) >> 1);
        if (plain < d.bytes) return at + (plain >> 1);
      }
      return at;
    });
    for (let w = 0; i < s.length && (w = plainWidth(s[i])) !== 0; i++) width += w;
    if (i > from) {
      this.sum += width - plainWidth(s[i - 1]);
      this.restartWith(s[i - 1]);
    }
    return i;
  }

  addAll(s: Uint16Array, skipsAnsi: boolean): usize {
    for (let i = 0; i < s.length;) {
      const u = s[i];
      if (!this.isAmbiguousWide && plainWidth(u) !== 0) {
        i = this.addPlainRun(s, i);
      } else if (skipsAnsi && isEscape(u)) {
        i = consumeAnsi(s, i);
      } else if (u < 0x80) {
        for (; i + 1 < s.length && s[i + 1] < 0x80 && !(skipsAnsi && s[i + 1] === ESC); i++) if (s[i] >= 0x20 && s[i] < 0x7f) this.sum++;
        this.restartWith(s[i++]);
      } else if (u >> 10 === 0x36 && i + 1 < s.length && s[i + 1] >> 10 === 0x37) {
        this.add(0x10000 + ((u & 0x3ff) << 10) + (s[i + 1] & 0x3ff));
        i += 2;
      } else {
        if (u >> 11 !== 0x1b) this.add(u);
        i++;
      }
    }
    return this.sum + this.cluster.width;
  }
}

export function stringWidth(text: string, countsAnsi: boolean, isAmbiguousWide: boolean): usize {
  return withUnits(
    text,
    s =>
      isAmbiguousWide
        ? sumOfWidths(s, !countsAnsi, c => widthOf(tables().classify(c), true))
        : countsAnsi
          ? latin1Width(s)
          : latin1WidthWithoutAnsi(s),
    s => new Utf16Width(isAmbiguousWide).addAll(s, !countsAnsi),
  );
}

/** Without escape sequences. */
export function visibleWidth<A extends Units>(s: A, isAmbiguousWide: boolean): usize {
  if (s instanceof Uint16Array) return new Utf16Width(isAmbiguousWide).addAll(s, true);
  return isAmbiguousWide ? sumOfWidths(s, true, c => widthOf(tables().classify(c), true)) : latin1WidthWithoutAnsi(s);
}

/** Without regard to clusters. */
export function widthByCodePoint(text: string, countsAnsi: boolean, isAmbiguousWide: boolean): usize {
  let last: u32 = 0x20, itsWidth: int = 1;
  const width = (c: u32): int => {
    if (c >= 0x20 && c < 0x7f) return 1;
    if (c !== last) itsWidth = widthAlone((last = c), isAmbiguousWide);
    return itsWidth;
  };
  return withUnits(
    text,
    s => sumOfWidths(s, !countsAnsi, width),
    s => sumOfWidths(s, !countsAnsi, width),
  );
}
