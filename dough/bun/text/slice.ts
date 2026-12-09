// Bun.sliceAnsi, from sliceAnsi.cpp
import { ctz64, gt, simd128, splat8, sub, TextBuilder, topBits, withUnits } from "dough";
import { indexOfEscape, isEscape } from "./ansi.ts";
import { Cluster, tables, widthOf } from "./graphemes.ts";
import { Kind, Sequence, sequenceAt, Styles } from "./styles.ts";
import { codePointAt, narrowed } from "./units.ts";
import type { Units } from "./units.ts";
import { stringWidth } from "./width.ts";

const NO_END = 0x1fffffffffff;
const CR = 0x0d;
const LF = 0x0a;
const ST = 0x9c;

function endOfPrintable<A extends Units>(s: A, from: usize, to: usize): usize {
  const d = simd128();
  let i = from;
  for (; i + d.bytes <= to && to <= s.length; i += d.bytes) {
    const found = topBits(gt(sub(narrowed(d, s, i), splat8(d, 0x20)), splat8(d, 0x5e)));
    if (found !== 0n) return i + ctz64(found);
  }
  while (i < to && s[i] >= 0x20 && s[i] <= 0x7e) i++;
  return i;
}

function sequenceIfAny<A extends Units>(s: A, at: usize): Sequence | null {
  return isEscape(s[at]) || s[at] === ST ? sequenceAt(s, at) : null;
}

class Clusters implements Value {
  private readonly cluster = new Cluster();
  private readonly tables = tables();
  private previous: u32 = 0;
  private state: u8 = 0;
  hasBegun = false;

  constructor(private readonly isAmbiguousWide: boolean) {}

  /** Of the one that has been begun */
  get width(): int {
    return this.hasBegun ? this.cluster.width & 255 : 0;
  }

  breaksBefore(c: u32): boolean {
    if (!this.hasBegun) return true;
    if (this.previous === CR && c === LF) return false;
    const endsLine = this.previous === CR || this.previous === LF || c === CR || c === LF;
    const decision = endsLine ? 1 : this.tables.decision(this.tables.classify(this.previous), this.tables.classify(c), this.state);
    this.state = decision >> 1;
    return (decision & 1) !== 0;
  }

  isVisible(c: u32): boolean {
    return widthOf(this.tables.classify(c), this.isAmbiguousWide) > 0;
  }

  add(c: u32, begins: boolean): void {
    if (begins) this.cluster.reset(c, this.tables.classify(c), this.isAmbiguousWide);
    else this.cluster.add(c, this.tables.classify(c), this.isAmbiguousWide);
    this.previous = c;
    this.hasBegun = true;
  }
}

function totalWidth<A extends Units>(s: A, printable: usize, isAmbiguousWide: boolean): int {
  const clusters = new Clusters(isAmbiguousWide);
  let total = Math.max(printable - 1, 0);
  for (let i = total; i < s.length;) {
    const sequence = sequenceIfAny(s, i);
    if (sequence !== null) {
      i = sequence.end;
      continue;
    }
    const c = codePointAt(s, i);
    const begins = clusters.breaksBefore(c);
    if (begins) total += clusters.width;
    clusters.add(c, begins);
    i += c > 0xffff ? 2 : 1;
  }
  return total + clusters.width;
}

class Ellipsis implements Value {
  constructor(
    readonly text: string,
    readonly width: int,
  ) {}
}

/** What is known where the columns begin that an ellipsis may take the place of */
class Before implements Value {
  constructor(
    readonly text: string,
    readonly styles: Styles,
    readonly link: Sequence | null,
  ) {}
}

/** One walk over the text. The column only moves where a cluster begins. */
class Walk<A extends Units> implements Value {
  private readonly out = new TextBuilder();
  private styles = new Styles();
  private link: Sequence | null = null;
  private readonly clusters: Clusters;
  /** Since what was last visible. What comes next tells whether they are in a cluster or behind the end. */
  private readonly pending: Sequence[] = [];
  private before: Before | null = null;
  private at: usize = 0;
  private column: int = 0;
  private isInside = false;
  private isCut = false;
  private isBehind = false;

  constructor(
    private readonly text: string,
    private readonly ellipsis: Ellipsis,
    private readonly start: int,
    /** From here to `end` may be left out. */
    private readonly doubtful: int,
    private readonly end: int,
    private readonly beginsWithEllipsis: boolean,
    isAmbiguousWide: boolean,
  ) {
    this.clusters = new Clusters(isAmbiguousWide);
  }

  private apply(s: A, sequence: Sequence): void {
    if (sequence.kind === Kind.Style) this.styles.apply(this.text, s, sequence);
    else if (sequence.kind !== Kind.Control) this.link = sequence.kind === Kind.OpensLink ? sequence : null;
  }

  private closes(s: A, sequence: Sequence): boolean {
    return sequence.kind === Kind.Style
      ? this.styles.areOnlyClosedBy(s, sequence)
      : sequence.kind === Kind.ClosesLink && this.link !== null;
  }

  private flush(s: A, onlyWhatCloses: boolean): void {
    for (let i = 0; i < this.pending.length; i++) {
      const sequence = this.pending[i];
      if (onlyWhatCloses && !this.closes(s, sequence)) continue;
      this.apply(s, sequence);
      this.out.addPart(this.text, sequence.start, sequence.end);
    }
    this.pending.length = 0;
  }

  private enter(): void {
    this.isInside = true;
    this.styles.openIn(this.out);
    if (this.beginsWithEllipsis) this.out.add(this.ellipsis.text);
    const link = this.link;
    if (link !== null) this.out.addPart(this.text, link.start, link.end);
  }

  private doubt(): void {
    if (this.before === null) this.before = new Before(this.out.finish(), this.styles.copy(), this.link);
  }

  private cut(s: A): void {
    this.isCut = true;
    this.flush(s, true);
  }

  private takeCodePoint(s: A): void {
    const c = codePointAt(s, this.at);
    const begins = this.clusters.breaksBefore(c);
    if (begins) {
      this.column += this.clusters.width;
      if (this.column >= this.end) {
        if (this.ellipsis.width === 0 || this.column > this.end || this.clusters.isVisible(c)) return this.cut(s);
        this.isBehind = true;
      } else if (!this.isInside && this.column >= this.start) {
        this.enter();
      }
    }
    const after = this.at + (c > 0xffff ? 2 : 1);
    if (this.isInside && !this.isBehind) {
      this.flush(s, false);
      if (begins && this.column >= this.doubtful) this.doubt();
      this.out.addPart(this.text, this.at, after);
    }
    this.clusters.add(c, begins);
    this.at = after;
  }

  /** Each is a cluster, and so is one more behind them. */
  private takePrintable(s: A, count: int): void {
    if (this.clusters.hasBegun) {
      this.column += this.clusters.width;
      this.clusters.hasBegun = false;
      if (this.column >= this.end) return this.cut(s);
    }
    const skipped = this.isInside ? 0 : Math.min(Math.max(this.start - this.column, 0), count);
    this.at += skipped;
    this.column += skipped;
    if (skipped === count) return;
    if (!this.isInside) this.enter();
    this.flush(s, false);
    const taken = Math.min(Math.max(this.end - this.column, 0), count - skipped);
    const certain = Math.min(Math.max(this.doubtful - this.column, 0), taken);
    this.out.addPart(this.text, this.at, this.at + certain);
    if (taken > certain) this.doubt();
    this.out.addPart(this.text, this.at + certain, this.at + taken);
    this.at += taken;
    this.column += taken;
    this.isCut = this.column >= this.end;
  }

  /** False if too many sequences have to wait. */
  private walk(s: A, most: int): boolean {
    while (this.at < s.length && !this.isCut) {
      const horizon = Math.min(s.length, this.at + Math.max(this.end - this.column, 0) + 4);
      const escape = indexOfEscape(s.subarray(0, horizon), this.at);
      const printable = endOfPrintable(s, this.at, escape) - this.at;
      if (printable > 1) this.takePrintable(s, printable - 1);
      while (this.at < escape && !this.isCut) this.takeCodePoint(s);
      if (this.at >= s.length || this.isCut) return true;
      const sequence = sequenceIfAny(s, this.at);
      if (sequence === null) {
        this.takeCodePoint(s);
        continue;
      }
      if (this.isInside && (this.pending.length + 1) * 24 > most) return false;
      if (this.isInside) this.pending.push(sequence);
      else this.apply(s, sequence);
      this.at = sequence.end;
    }
    return true;
  }

  /** `wanted` is where it would start without an ellipsis. */
  run(s: A, printable: usize, wanted: int, mayEndWithEllipsis: boolean, most: int): string | null {
    this.at = this.column = Math.min(this.start, Math.max(printable - 1, 0));
    if (!this.walk(s, most)) return null;
    const isAtEnd = !this.isCut;
    const last = this.column;
    if (isAtEnd) this.column += this.clusters.width;
    this.isCut ||= this.column > this.end;
    const hasNoRoom = this.ellipsis.width > 0 && (!this.isInside || (!this.beginsWithEllipsis && !mayEndWithEllipsis));
    const hasGotThere = this.column > wanted || (this.clusters.hasBegun && last >= wanted);
    if (hasNoRoom && (this.isCut || (wanted > 0 && hasGotThere))) return this.ellipsis.text;
    if (!this.isInside) return "";
    const before = this.before;
    this.before = null;
    const kept = before?.text ?? "";
    if (before !== null && this.isCut) {
      this.out.finish();
      this.link = before.link;
      this.styles = before.styles;
    } else if (isAtEnd) {
      this.flush(s, this.column >= this.end);
    }
    const link = this.link;
    if (link !== null) {
      this.out.add(s[link.start] === 0x9d ? "\x9d8;;" : "\x1b]8;;");
      this.out.addPart(this.text, link.end - (s[link.end - 1] === 0x5c ? 2 : 1), link.end);
    }
    if (mayEndWithEllipsis && (this.isCut || this.doubtful > this.end)) this.out.add(this.ellipsis.text);
    this.styles.closeIn(this.out);
    return kept.length + this.out.length > most ? null : kept + this.out.finish();
  }
}

/** As `String.prototype.slice` has them. */
function resolved(from: number, to: number, total: int): [int, int] {
  const start = Math.max(from < 0 ? total + from : from, 0);
  const end = Math.min(to < 0 ? total + to : to, total);
  return end > start ? [start as int, end as int] : [0, 0];
}

function printablePart(text: string, start: int, end: int, isCut: boolean, ellipsis: Ellipsis, most: int): string | null {
  const width = ellipsis.width;
  if (width === 0 || (start === 0 && !isCut)) return text.slice(start, end);
  const begins = start > 0 && width < end - start;
  const from = begins ? start + width : start;
  const ends = isCut && width < end - from;
  if (!begins && !ends) return ellipsis.text;
  if ((ends ? end - width : end) - from + (Number(begins) + Number(ends)) * ellipsis.text.length > most) return null;
  return (begins ? ellipsis.text : "") + text.slice(from, ends ? end - width : end) + (ends ? ellipsis.text : "");
}

function sliced<A extends Units>(
  text: string,
  s: A,
  from: number,
  to: number,
  ellipsis: Ellipsis,
  isWide: boolean,
  most: int,
): string | null {
  const isForward = from >= 0 && to >= 0;
  const printable = endOfPrintable(s, 0, isForward && to + 2 < s.length ? ((to + 2) as int) : s.length);
  if (printable === s.length || (isForward && to < printable)) {
    const [start, end] = resolved(from, to, printable);
    return end === 0 ? "" : printablePart(text, start, end, end < s.length, ellipsis, most);
  }
  if (from > s.length * 2) return "";
  const total = isForward ? NO_END : totalWidth(s, printable, isWide);
  const [wanted, given] = resolved(from, to > s.length * 2 ? Infinity : to, total);
  if (given === 0) return "";
  const isCut = given < total;
  const end = isCut ? given : NO_END;
  const width = ellipsis.width;
  const begins = width > 0 && wanted > 0 && width < end - wanted;
  const start = begins ? wanted + width : wanted;
  const ends = width > 0 && isCut && width < end - start;
  if (width > 0 && isCut && !isForward && !begins && !ends) return ellipsis.text;
  const walk =
    ends && isForward
      ? new Walk<A>(text, ellipsis, start, end - width, end, begins, isWide)
      : new Walk<A>(text, ellipsis, start, NO_END + 1, ends ? end - width : end, begins, isWide);
  return walk.run(s, printable, wanted, ends, most);
}

/** `from` and `to` are whole or infinite. Null if that would be longer than `most`. */
export function sliceAnsi(text: string, from: number, to: number, dots: string, isAmbiguousWide: boolean, most: int): string | null {
  const ellipsis = new Ellipsis(dots, stringWidth(dots, false, isAmbiguousWide));
  if (text.length === 0 || (from === 0 && to === Infinity && ellipsis.width === 0)) return text;
  return withUnits(
    text,
    s => sliced<Uint8Array>(text, s, from, to, ellipsis, isAmbiguousWide, most),
    s => sliced<Uint16Array>(text, s, from, to, ellipsis, isAmbiguousWide, most),
  );
}
