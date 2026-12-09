"use on demand";
"use among threads";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, bytesNear, cut, startsWithText } from "../../rust/bytes.ts";
import { holdsFor, wrappingSub } from "../../rust/core.ts";
import { isAscii } from "../../rust/highway.ts";
import { divCeil, nextPowerOfTwo } from "../../rust/integers.ts";
import { type Aim, ToPlace, aimed, defined } from "../../rust/pointers.ts";
import { saturatingMulUsize } from "../../rust/rare.ts";
import { Vec, type VecLike, partitionPoint, pinned, roomy, vecOf } from "../../rust/vec.ts";
import { bitOf, letters, subarray, u64, wrapU64 } from "dough";
import { hasBom, intern, lineBreaks, name, slice } from "../ahead.ts";
import {
  contains,
  containsChar,
  firstNonAscii,
  immutableCountChar,
  immutableLastIndexOfChar,
  indexOfAny,
  isValidUtf8,
} from "../bun-core/string/immutable.ts";
import { elementLengthUtf8IntoUtf16 } from "../bun-core/string/immutable/unicode.ts";
import { utf8DecodedLenUtf16 } from "../bun-core/string/immutable/wtf8-text.ts";
import { charAndSize } from "../bun-core/string/index.ts";
import type { OfU32 } from "../common/manuals.ts";
import type { Name } from "./ast/name.ts";
import type { File } from "./runner.ts";
import { Position, Span } from "./span.ts";
import { lineStarts } from "../model/highway.ts";
import { bitOfName } from "../model/lint/source.ts";
import { EntryKind, type HashMap } from "../model/std/collections/hash/map.ts";
import { computeEcmaLineStarts } from "../sema/check/spans.ts";
import { HOOK_MENTION_BIT } from "../sema/hir.ts";

/**
 * Caches what a rule computed for each name in a file. It's for rules that ask the same question about every
 * identifier, since a file has many times more identifiers than distinct names. A lookup is one load.
 */
export class ByName<T, U extends VecLike<T>> implements Value {
  constructor(
    /** Indexed by the name's atom number. When a file is linted on its own, its names have small numbers. */
    readonly small: Inline<Pinned<Vec<T | null>>>,
    readonly others: Inline<Pinned<HashMap<u32, T, typeof OfU32, U>>>,
  ) {}

  moved(): ByName<T, U> {
    return new ByName<T, U>(this.small.moved(), this.others.moved());
  }

  static default<T, ItsClass, U extends VecLike<T>>(classOfIts: ItsClass, default2: () => HashMap<u32, T, typeof OfU32, U>): ByName<T, U> {
    "use inline";
    return new ByName<T, U>(new Vec<T | null>(), default2());
  }

  /** Returns the cached value for `name`, calling `compute` on the first lookup. */
  getOrInsertWith(this: Pinned<ByName<boolean, Vec<boolean>>>, name: Name, compute: () => boolean): boolean {
    "use inline";
    const at = name.atom;
    const known = at < this.small.length ? this.small.room[at] : undefined;
    if (known !== undefined && known !== null) return known;
    return this.insert(name.atom, compute());
  }

  /** Returns the cached value for `name`, calling `compute` on the first lookup. */
  getOrInsertWithU8(this: Pinned<ByName<u8, Buf>>, name: Name, compute: () => u8): u8 {
    "use inline";
    const at = name.atom;
    const known = at < this.small.length ? this.small.room[at] : undefined;
    if (known !== undefined && known !== null) return known;
    return this.insert_2(name.atom, compute());
  }

  insert(this: Pinned<ByName<boolean, Vec<boolean>>>, number: u32, found: boolean): boolean {
    "use noinline";
    if (number >= SMALL) {
      return this.others.getOrInsert(number, found);
    }
    if (number >= this.small.length) this.small.resize(Math.max(nextPowerOfTwo(number + 1), 0x400), null);
    if (number < this.small.length) this.small.room[number] = found;
    return found;
  }

  insert_2(this: Pinned<ByName<u8, Buf>>, number: u32, found: u8): u8 {
    "use noinline";
    if (number >= SMALL) {
      const entry = this.others.entry(number);
      let x: Aim<u8>;
      if (entry.kind === EntryKind.Occupied) {
        const it = entry.value;
        const at = it.at;
        x = new ToPlace<u8>(
          () => it.rows.values.room[at],
          x2 => {
            it.rows.values.room[at] = x2;
          },
        );
      } else {
        const it = entry.value;
        const at = it.rows.add(it.hash, it.key, found);
        x = new ToPlace<u8>(
          () => it.rows.values.room[at],
          x2 => {
            it.rows.values.room[at] = x2;
          },
        );
      }
      return aimed<u8>(x);
    }
    if (number >= this.small.length) this.small.resize(Math.max(nextPowerOfTwo(number + 1), 0x400), null);
    if (number < this.small.length) this.small.room[number] = found;
    return found;
  }
}

const SMALL: usize = 1 << 14;

/** A file's line starts, plus what it takes to convert byte columns to UTF-16 columns. */
export class Lines implements Value {
  constructor(
    readonly starts: Inline<Pinned<LineStarts>>,
    /**
     * One bit per line, set if the line has a non-ASCII byte. Columns in the other lines need no conversion, since
     * there a byte is a UTF-16 code unit. Empty if every line is ASCII.
     */
    readonly nonAsciiLines: Inline<Pinned<Vec<u64>>>,
    /**
     * For columns far into a line: the number of UTF-16 code units in the characters that start before each multiple
     * of `BLOCK`, followed by the total. `null` if the text isn't valid UTF-8. Built the first time such a column is
     * requested.
     */
    public units: Pinned<Vec<u32>> | null | undefined,
  ) {}

  static new(text: Bytes, starts: Pinned<LineStarts>): Lines {
    const nonAsciiLines = pinned(new Vec<u64>());
    let at: usize = 0;
    for (;;) {
      const found = at <= text.length ? firstNonAscii(cut(text, at)) : null;
      if (found === null) break;
      const line = starts.lineAt(((at >>> 0) + found) >>> 0)[0];
      nonAsciiLines.resize(divCeil(starts.starts.length, 64), 0n);
      const at2 = Math.trunc((line - 1) / 64);
      if (at2 < nonAsciiLines.length) nonAsciiLines.room[at2] |= wrapU64(1n << u64((line - 1) % 64));
      if (line < starts.starts.length) at = starts.starts.room[line];
      else break;
    }
    return new Lines(starts.moved(), nonAsciiLines.moved(), undefined);
  }

  /** True if the whole text is ASCII. */
  isAscii(this: Pinned<Lines>): boolean {
    return this.nonAsciiLines.length === 0;
  }

  /** True if line `line` (1-based) is ASCII. */
  isLineAscii(this: Pinned<Lines>, line: u32): boolean {
    "use inline";
    const at = Math.trunc((line - 1) / 64);
    const bits = at < this.nonAsciiLines.length ? this.nonAsciiLines.room[at] : null;
    return bits === null || ((bits >> u64(((line - 1) >>> 0) % 64)) & 1n) === 0n;
  }
}

/** Which sequences count as a line break. It depends on the language. */
export const enum LineBreaks {
  /** `\n`, `\r\n`, `\r`, U+2028 and U+2029. */
  EcmaScript,
  /** `\n`, `\r\n` and `\r`. */
  Newlines,
}

/** Returns true if `\n` is the only line break in `text`. */
function lineBreaksIsPlain(self: LineBreaks, text: Bytes): boolean {
  return (
    !containsChar(text, 13) &&
    (self === LineBreaks.EcmaScript
      ? !containsChar(text, 226) || (!contains(text, letters("\xe2\x80\xa8")) && !contains(text, letters("\xe2\x80\xa9")))
      : true)
  );
}

/** Returns the start offset of each line in `text`. */
function lineBreaksStarts(self: LineBreaks, text: Bytes, isPlain2: boolean): Vec<u32> {
  // `\n` is the only line break, as in nearly every file.
  if (isPlain2) return lineStarts(text);
  if (self === LineBreaks.EcmaScript) return computeEcmaLineStarts(text);
  const ends = letters("\r\n");
  const starts = pinned(vecOf<u32>([0]));
  let at: usize = 0;
  while (at <= text.length) {
    const rest = cut(text, at);
    const index = indexOfAny(rest, ends);
    if (index === null) break;
    at += index + 1 + bitOf(startsWithText(cut(text, at + index), "\r\n"));
    starts.push(at >>> 0);
  }
  return starts.moved();
}

export function lineBreaksLineStarts(self: LineBreaks, text: Bytes): LineStarts {
  "use inline";
  return LineStarts.at(lineBreaksStarts(self, text, lineBreaksIsPlain(self, text)));
}

/**
 * Returns the line and column of `offset` in `text`. It scans the whole text, so it's only for things that are
 * reported once per file.
 */
export function lineBreaksPosition(self: LineBreaks, text: Bytes, offset: usize): Position {
  const offset2 = Math.min(offset, text.length);
  const [line, start]: [u32, u32] = lineBreaksLineStarts(self, text).lineAt(offset2 >>> 0);
  const before = cut(text, start, offset2);
  const column = utf8DecodedLenUtf16(before);
  return new Position(line, column);
}

/** A text's line starts. */
export class LineStarts implements Value {
  constructor(
    readonly starts: Inline<Pinned<Vec<u32>>>,
    /** The last line found (0-based). The next lookup is usually near it. */
    public last: u32,
  ) {}

  moved(): LineStarts {
    return new LineStarts(this.starts.moved(), this.last);
  }

  /** `starts` must be ascending and begin with 0. */
  static at(starts: Pinned<Vec<u32>>): LineStarts {
    "use inline";
    const last = 0;
    return new LineStarts(starts.moved(), last);
  }

  /** Returns the start of line `line` (1-based). */
  startOf(this: Pinned<LineStarts>, line: u32): u32 | null {
    "use inline";
    if (line < 1) return null;
    const at = line - 1;
    return at < this.starts.length ? this.starts.room[at] : null;
  }

  /** Returns the 1-based line that contains `offset`, and that line's start. */
  lineAt(this: Pinned<LineStarts>, offset: u32): [u32, u32] {
    "use inline";
    const found = this.lineFrom(this.last, offset);
    this.last = (found[0] - 1) >>> 0;
    return found;
  }

  /** Like `lineAt`, but starts the search at line `from` (0-based). */
  lineFrom(this: Pinned<LineStarts>, from: u32, offset: u32): [u32, u32] {
    const starts = this.starts.all();
    let at: usize = from;
    // Try that line and the next few one by one.
    const at2 = at;
    if (at2 < starts.length && starts[at2] <= offset) {
      let start: u32 = starts[at2];
      for (let i = 0; i < 4; i++) {
        const at2 = at + 1;
        if (at2 < starts.length) {
          const next = starts[at2];
          if (next <= offset) {
            at += 1;
            start = next;
            continue;
          }
        }
        return [((at >>> 0) + 1) >>> 0, start];
      }
    }
    return this.lineFarFrom(at, offset);
  }

  lineFarFrom(this: Pinned<LineStarts>, from: usize, offset: u32): [u32, u32] {
    "use noinline";
    const starts = this.starts.all();
    // The line is in `low..high`. Gallop away from `from`, doubling the step, then binary search.
    const high = starts.length;
    let low: usize = from;
    let high2: usize = high;
    let step: usize = 1;
    const at = low;
    if (at < starts.length && starts[at] <= offset) {
      for (;;) {
        const at = low + step;
        if (!(at < starts.length && starts[at] <= offset)) break;
        low += step;
        step *= 2;
      }
      high2 = Math.min(high2, low + step);
    } else {
      for (;;) {
        high2 = low;
        low = Math.max(low - step, 0);
        if (low === 0) break;
        if (low < starts.length && starts[low] <= offset) break;
        step *= 2;
      }
    }
    const from2 = low + 1;
    const between: Lasting<u32[]> = from2 <= high2 && high2 <= starts.length ? subarray(starts, from2, high2) : [];
    const at2 = low + partitionPoint(between, 0, between.length, given => given <= offset);
    return [((at2 >>> 0) + 1) >>> 0, at2 < starts.length ? starts[at2] : 0];
  }
}

/** Columns up to this many bytes into a line are counted from the line's start. */
const FAR: u32 = 0x200;

const BLOCK: usize = 0x400;

/**
 * Finds an offset's line in a file where only a few offsets are looked up. It counts the line breaks between lookups
 * instead of indexing every line start.
 */
export class NearbyLine implements Value {
  constructor(
    /** True if `\n` is the only line break. */
    public isPlain: boolean | null,
    /** An offset and the number of line breaks before it. */
    public known: [u32, u32],
    /** Bytes scanned so far. */
    public bytesScanned: usize,
    /** The file's line count. */
    public count: u32 | null,
  ) {}

  static default(): NearbyLine {
    return new NearbyLine(/* isPlain */ null, /* known */ [0, 0], /* bytesScanned */ 0, /* count */ null);
  }
}

/** True if `\n` is the only line break in the file. */
function isPlain(self: File): boolean {
  const nearby = self.lazy.byKind.nearbyLine;
  return (nearby.isPlain ??= lineBreaksIsPlain(lineBreaks(self), self.hir.text));
}

/**
 * Returns the 1-based line that contains `offset` and that line's start, or `null` once indexing every line is
 * cheaper.
 */
function nearbyLine(self: File, offset: u32): [u32, u32] | null {
  if (self.lazy.lines !== null || !isPlain(self)) return null;
  const text = self.hir.text;
  const nearby = self.lazy.byKind.nearbyLine;
  const [known, linesBefore]: [u32, u32] = nearby.known;
  const from = Math.min(known, offset);
  const to = Math.max(known, offset);
  if (!(from <= to && to <= text.length)) return null;
  const between = cut(text, from, to);
  // Counting line breaks is many times faster than recording every line start.
  const bytesScanned = nearby.bytesScanned + between.length + 0x100;
  if (bytesScanned > 4 * text.length) return null;
  nearby.bytesScanned = bytesScanned;
  const breaks = immutableCountChar(between, 10) >>> 0;
  const linesBefore2 = offset >= known ? (linesBefore + breaks) >>> 0 : (linesBefore - breaks) >>> 0;
  nearby.known = [offset, linesBefore2];
  const lastIndex = immutableLastIndexOfChar(cut(text, 0, offset), 10);
  const start = lastIndex !== null ? ((lastIndex >>> 0) + 1) >>> 0 : 0;
  // The line was scanned back to its start, and it's scanned again for the column. The 256 added above covers a
  // line of ordinary length.
  nearby.bytesScanned = bytesScanned + Math.max(2 * ((offset - start) >>> 0) - 0x100, 0);
  return [(linesBefore2 + 1) >>> 0, start];
}

function linesIndex(self: File): Pinned<Lines> {
  if (self.lazy.lines === null) {
    const starts = pinned(lineBreaksStarts(lineBreaks(self), self.hir.text, isPlain(self)));
    const starts2 = pinned(LineStarts.at(starts));
    self.lazy.lines = Lines.new(self.hir.text, starts2);
  }
  return self.lazy.lines;
}

/**
 * Returns the number of UTF-16 code units before `offset`, which must be a character boundary. `null` if the text
 * isn't valid UTF-8.
 */
function unitsBefore(self: File, offset: u32): u32 | null {
  const text = self.hir.text;
  const lines = linesIndex(self);
  if (lines.units === undefined) {
    let units: Pinned<Vec<u32>> | null;
    if (isValidUtf8(text)) {
      const units2 = pinned(roomy<u32>(Math.trunc(text.length / BLOCK) + 2));
      units2.push(0);
      const count = Math.trunc((text.length + BLOCK - 1) / BLOCK);
      for (let i = 0; i < count; i++) {
        const block = cut(text, i * BLOCK, Math.min(i * BLOCK + BLOCK, text.length));
        units2.push(((units2.length > 0 ? units2.room[units2.length - 1] : 0) + (elementLengthUtf8IntoUtf16(block) >>> 0)) >>> 0);
      }
      units = units2;
    } else {
      units = null;
    }
    lines.units = units;
  }
  const units = defined(lines.units);
  const block = Math.trunc(offset / BLOCK);
  if (units === null) return null;
  if (block >= units.length) return null;
  const from = block * BLOCK;
  if (!(from <= offset && offset <= text.length)) return null;
  return (units.room[block] + (elementLengthUtf8IntoUtf16(cut(text, from, offset)) >>> 0)) >>> 0;
}

/** Returns the JavaScript `length` of the text from `start` to `end`. Both must be character boundaries. */
function unitsBetween(self: File, start: u32, end: u32): u32 {
  // `nearbyLine` already budgets for this scan, so the index isn't built just for a column.
  if ((end - start) >>> 0 > FAR && self.lazy.lines !== null) {
    const beforeStart = unitsBefore(self, start);
    const beforeEnd = unitsBefore(self, end);
    if (beforeStart !== null && beforeEnd !== null) return (beforeEnd - beforeStart) >>> 0;
  }
  return utf8DecodedLenUtf16(slice(self, Span.new(start, end)));
}

/** Where ESLint's text starts. ESLint strips the byte order mark, so lines and columns don't count it. */
function startOfText(self: File): u32 {
  "use inline";
  if (hasBom(self)) return 3;
  return 0;
}

/** Returns the line starts if they've been computed, in the form `LineStarts.at` takes. */
export function knownLineStarts(self: File): Lasting<u32[]> | null {
  "use inline";
  const lines = self.lazy.lines;
  if (lines === null) return null;
  return lines.starts.starts.all();
}

/** ESLint's `sourceCode.lines.length`. */
export function lineCount(self: File): u32 {
  if (self.lazy.lines !== null || !isPlain(self)) return linesIndex(self).starts.starts.length;
  return (self.lazy.byKind.nearbyLine.count ??= ((immutableCountChar(self.hir.text, 10) >>> 0) + 1) >>> 0);
}

/** Returns the 1-based line that contains `offset`. */
export function lineOf(self: File, offset: u32): u32 {
  const line = nearbyLine(self, Math.min(offset, self.hir.text.length >>> 0));
  if (line !== null) {
    const line2 = line[0];
    return line2;
  }
  return linesIndex(self).starts.lineAt(offset)[0];
}

/**
 * Returns the span of line `line` (1-based), without its line break. The first line starts after a byte order
 * mark.
 */
export function lineSpan(self: File, line: u32): Span {
  // The last line can be found without indexing the others.
  const isCounted = self.lazy.lines === null && isPlain(self);
  if (line > 1 && isCounted && line === lineCount(self)) {
    const text = self.hir.text;
    const lastIndex = immutableLastIndexOfChar(text, 10);
    const start = lastIndex !== null ? lastIndex + 1 : 0;
    return Span.new(start >>> 0, text.length >>> 0);
  }
  const starts = linesIndex(self).starts.starts;
  const text = self.hir.text;
  const at = wrappingSub(line, 1);
  if (at >= starts.length) return Span.empty(text.length >>> 0);
  const start = starts.room[at];
  const start2 = Math.max(start, startOfText(self));
  let end: usize = line < starts.length ? starts.room[line] : text.length;
  if (line < starts.length) {
    const before = cut(text, start2, end);
    end -=
      before.length >= 2 && before[before.length - 2] === 13 && before[before.length - 1] === 10
        ? 2
        : before.length >= 3 &&
            before[before.length - 3] === 226 &&
            before[before.length - 2] === 128 &&
            (before[before.length - 1] === 168 || before[before.length - 1] === 169)
          ? 3
          : 1;
  }
  return Span.new(start2, end >>> 0);
}

/** ESLint's `sourceCode.lines[line - 1]`. */
export function lineText(self: File, line: u32): Bytes {
  "use inline";
  return slice(self, lineSpan(self, line));
}

/**
 * ESLint's `getLocFromIndex`. An offset inside a four-byte character maps to the position between its two UTF-16
 * code units.
 */
export function position(self: File, offset: u32): Position {
  const offset2 = Math.min(offset, self.hir.text.length >>> 0);
  const nearbyLine2 = nearbyLine(self, offset2);
  if (nearbyLine2 !== null) {
    const [line, start] = nearbyLine2;
    return positionInLine(self, line, start, offset2, false);
  }
  const lines = linesIndex(self);
  const [line, start]: [u32, u32] = lines.starts.lineAt(offset2);
  return positionInLine(self, line, start, offset2, lines.isLineAscii(line));
}

/**
 * Call this before looking up the positions of `count` spans. If that's a lot for a text of this length, it
 * indexes the line starts up front. Indexing costs about as much as finding a dozen spans' lines one by one in
 * 25,000 bytes.
 */
export function expectPositions(self: File, count: usize): void {
  "use inline";
  if (saturatingMulUsize(count, 0x800) >= self.hir.text.length) linesIndex(self);
}

/** `File.position` of `span`'s start and end. Fast if spans are looked up in order of their starts. */
export function positions(self: File, span: Span): [Position, Position] {
  const lines = self.lazy.lines;
  if (lines === null) return [position(self, span.start), position(self, span.end)];
  const len = self.hir.text.length >>> 0;
  const from = Math.min(span.start, len);
  const to = Math.min(span.end, len);
  const [line, start]: [u32, u32] = lines.starts.lineAt(from);
  const [endLine, endStart]: [u32, u32] = lines.starts.lineFrom((line - 1) >>> 0, to);
  const isAscii2 = lines.isLineAscii(line);
  const isEndAscii = lines.isLineAscii(endLine);
  if (isAscii2 && isEndAscii) {
    const column = (from - start) >>> 0;
    const endColumn = (to - endStart) >>> 0;
    const end = new Position(endLine, endColumn);
    return [new Position(line, column), end];
  }
  return [positionInLine(self, line, start, from, isAscii2), positionInLine(self, endLine, endStart, to, isEndAscii)];
}

/**
 * Returns the position of `offset`, which is in line `line`, which starts at `start`. Pass `isAscii` if the line
 * is known to be ASCII.
 */
function positionInLine(self: File, line: u32, start: u32, offset: u32, isAscii2: boolean): Position {
  const text = self.hir.text;
  const start2 = start === 0 ? startOfText(self) : start;
  const offset2 = Math.max(offset, start2);
  let isAscii3 = isAscii2;
  if (!isAscii3) {
    let holds: boolean = (offset2 - start2) >>> 0 <= FAR;
    if (holds) holds = isAscii(slice(self, Span.new(start2, offset2)));
    isAscii3 = holds && (offset2 >= text.length || (text[offset2] & 192) !== 128);
  }
  if (isAscii3) return new Position(line, (offset2 - start2) >>> 0);
  let character: u32 = offset2;
  while (character > start2) {
    if (!(character < text.length && (text[character] & 192) === 128)) break;
    character = (character - 1) >>> 0;
  }
  const isBetweenSurrogates = character < offset2 && holdsFor(character, at => at < text.length && text[at] >= 240);
  const column = (unitsBetween(self, start2, character) + bitOf(isBetweenSurrogates)) >>> 0;
  return new Position(line, column);
}

/** ESLint's `getIndexFromLoc`. The position between a character's two UTF-16 code units maps to its offset plus 2. */
export function offset(self: File, position: Position): u32 {
  const line = lineSpan(self, position.line);
  if (linesIndex(self).isAscii()) return (line.start + position.column) >>> 0;
  let at: u32 = line.start;
  let units: u32 = 0;
  const text = self.hir.text;
  // Far into a line, start counting at the last block that begins before the column.
  if (position.column > FAR) {
    const beforeLine = unitsBefore(self, line.start);
    if (beforeLine !== null) {
      const lines = linesIndex(self);
      const linesUnits = lines.units;
      const x: Lasting<u32[]> | null | undefined = linesUnits !== undefined ? (linesUnits !== null ? linesUnits.all() : null) : undefined;
      if (x !== undefined && x !== null && x.length >= 1) {
        const blocks = subarray(x, 0, x.length - 1);
        const block = Math.max(partitionPoint(blocks, 0, blocks.length, given => given <= (beforeLine + position.column) >>> 0) - 1, 0);
        let first: u32 = Math.imul(block | 0, BLOCK | 0) >>> 0;
        for (;;) {
          if (!(first < text.length && (text[first] & 192) === 128)) break;
          first = (first + 1) >>> 0;
        }
        if (first > line.start && block < blocks.length) {
          const before = blocks[block];
          at = first;
          units = (before - beforeLine) >>> 0;
        }
      }
    }
  }
  while (units < position.column && at < text.length) {
    const [c, size]: [i32, usize] = charAndSize(text, at);
    if (c > 0xffff && (units + 1) >>> 0 === position.column) return (at + 2) >>> 0;
    units = (units + (c > 0xffff ? 2 : 1)) >>> 0;
    at = (at + (size >>> 0)) >>> 0;
  }
  return at;
}

/** True if offsets `a` and `b` are on the same line. */
export function isOnSameLine(self: File, a: u32, b: u32): boolean {
  "use inline";
  return lineOf(self, a) === lineOf(self, b);
}

/**
 * `File.mentions` for a text whose `mentionBit` is already known. A rule that looks for hundreds of names
 * that aren't compile-time constants computes their bits once, in `Rule.new`.
 */
export function mentionsBit(self: File, bit: u32): boolean {
  "use inline";
  const at = Math.trunc(bit / 64);
  return at >= self.hir.mentioned.length || ((self.hir.mentioned[at] >> u64(bit % 64)) & 1n) !== 0n;
}

/**
 * True if the file may [mention](File::mentions) `use`, or a text that starts with `use` followed by an ASCII
 * capital or digit, which is what React treats as a hook name.
 */
export function mentionsHookName(self: File): boolean {
  return mentionsBit(self, HOOK_MENTION_BIT);
}

/**
 * Interns `text` as a name of this file, for comparing against many nodes' names. `name == wanted` compares two
 * numbers, while `name.is("text")` looks up the name's text and compares that. Call it in
 * `Rule.register` and store the result in the rule's state.
 */
export function fileNameOf(self: File, text: string): Name {
  return intern(self, bytesNear(text));
}

/**
 * `File.nameOf`, if the file [mentions](File::mentions) `text`. When the file is linted on its own the answer
 * is exact: `null` unless `text` is one of the texts `mentions` covers. For
 * `Rule.register`: `let name = file.find_name("text")?;`
 */
export function findName(self: File, text: string): Name | null {
  if (!mentionsBit(self, bitOfName(text))) return null;
  // The name table is shared by many files.
  if (self.hir.mentioned.length === 0) return fileNameOf(self, text);
  const atom = self.atoms.find(bytesNear(text));
  return atom !== null ? name(self, atom) : null;
}
