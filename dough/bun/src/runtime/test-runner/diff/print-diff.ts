"use on demand";
import { Buf, stripSuffix } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { unreachable } from "../../../../rust/core.ts";
import { Formatter } from "../../../../rust/formatting.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { saturatingMulUsize } from "../../../../rust/rare.ts";
import { Vec, pinned, roomy } from "../../../../rust/vec.ts";
import { itoa } from "../../../bun-core/fmt.ts";
import {
  immutableCountChar,
  immutableIndexOfChar,
  immutableLastIndexOfChar,
  indexOfCharUsize,
  strUtf8,
} from "../../../bun-core/string/immutable.ts";
import { ANSI_DIM, ANSI_GREEN, ANSI_RESET, ANSI_YELLOW, BRIGHT_WHITE, RED } from "../../../bun-output-tags/index.ts";
import { CharDiff, type Hunk, diffLines, isUtf8Cont } from "../../../text-diff/index.ts";

export class DiffConfig implements Value {
  constructor(
    readonly minBytesBeforeChunking: usize,
    readonly chunkContextLines: usize,
    readonly enableAnsiColors: boolean,
    readonly truncateThreshold: usize,
    readonly truncateContext: usize,
  ) {}

  static default(isAgent: boolean, enableAnsiColors: boolean): DiffConfig {
    "use inline";
    // 2kb
    // 2kb
    return new DiffConfig(
      /* minBytesBeforeChunking */ isAgent ? 0 : 0x800,
      /* chunkContextLines */ isAgent ? 1 : 5,
      enableAnsiColors,
      /* truncateThreshold */ isAgent ? 0x400 : 0x800,
      /* truncateContext */ isAgent ? 50 : 100,
    );
  }
}

export function printDiffMain(
  not: boolean,
  receivedSlice: Bytes,
  expectedSlice: Bytes,
  writer: Formatter,
  config: DiffConfig,
): true | null {
  if (not) {
    if (config.enableAnsiColors) {
      writer.add(`Expected: not ${RED}${asUtf8(expectedSlice)}${ANSI_RESET}`);
    } else {
      writer.add(`Expected: not ${asUtf8(expectedSlice)}`);
    }
    return true;
  }
  const p = pinned(
    new Printer(
      /* out */ new Buf(Math.min((receivedSlice.length + expectedSlice.length) * 2 + 0x100, FLUSH_AT * 2)),
      writer,
      /* result */ true,
      config.enableAnsiColors,
      /* limit */ Math.max(config.truncateThreshold, config.truncateContext * 2),
      config,
      /* chars */ CharDiff.default(),
    ),
  );
  if (immutableIndexOfChar(receivedSlice, 10) === null && immutableIndexOfChar(expectedSlice, 10) === null) {
    p.modified(expectedSlice, receivedSlice, true);
  } else {
    const hunks = pinned(diffLines(expectedSlice, receivedSlice));
    p.diff(expectedSlice, receivedSlice, hunks.all());
  }
  p.flush();
  return p.result;
}

/**
 * Rendered output is handed to the writer in chunks of about this size, cut
 * at row boundaries.
 */
const FLUSH_AT: usize = 64 << 10;

class Style implements Value {
  constructor(
    readonly prefix: string,
    readonly prefixColor: string,
    readonly textColor: string,
  ) {}
}

const RED_INVERT: string = "\u001b[31m\u001b[7m";
const GREEN_INVERT: string = "\u001b[32m\u001b[7m";
const INSERTED: Style = new Style("+ ", RED, RED);
const REMOVED: Style = new Style("- ", ANSI_GREEN, ANSI_GREEN);
const INSERTED_WHITESPACE: Style = new Style("+ ", RED, RED_INVERT);
const REMOVED_WHITESPACE: Style = new Style("- ", ANSI_GREEN, GREEN_INVERT);
const EQUAL: Style = new Style("  ", "", ANSI_DIM);
const SINGLE_LINE_INSERTED: Style = new Style("Received: ", "", RED);
const SINGLE_LINE_REMOVED: Style = new Style("Expected: ", "", ANSI_GREEN);

class Printer implements Value {
  constructor(
    readonly out: Inline<Pinned<Buf>>,
    readonly writer: Formatter,
    public result: true | null,
    readonly colors: boolean,
    /** Lines longer than this have their middle elided. */
    readonly limit: usize,
    readonly config: DiffConfig,
    readonly chars: Inline<Pinned<CharDiff>>,
  ) {}

  s(this: Pinned<Printer>, s: string): void {
    this.out.addText(s);
  }

  b(this: Pinned<Printer>, b: Bytes): void {
    this.out.add(b);
  }

  color(this: Pinned<Printer>, c: string): void {
    "use inline";
    if (this.colors) this.s(c);
  }

  num(this: Pinned<Printer>, n: usize): void {
    writeUsize(this.out, n);
  }

  /**
   * Hands the buffer to the writer. Only called between rows, so a chunk
   * never ends inside a UTF-8 sequence that the input didn't already break.
   */
  flush(this: Pinned<Printer>): void {
    if (this.result !== null && this.out.length !== 0) {
      const s = strUtf8(this.out.bytes());
      let result: true | null;
      if (s !== null) {
        this.writer.add(s);
        result = true;
      } else {
        this.writer.add(asUtf8(this.out.bytes()));
        result = true;
      }
      this.result = result;
    }
    this.out.length = 0;
  }

  endRow(this: Pinned<Printer>): void {
    "use inline";
    this.s("\n");
    if (this.out.length >= FLUSH_AT) this.flush();
  }

  diff(this: Pinned<Printer>, expected: Bytes, received: Bytes, hunks: Lasting<Hunk[]>): void {
    // Every segment but the last ends in a newline that belongs to the row
    // structure rather than the content; `seg` strips it for display and
    // counts rows.
    const end = expected.length;
    let segments: Pinned<Vec<Segment>> = roomy<Segment>(hunks.length * 3 + 2);
    let prevA: usize = 0;
    for (let i = 0; i < hunks.length; i++) {
      const h = hunks[i];
      if (h.aLo > prevA) {
        const [text, lines] = diffSeg(expected.subarray(prevA, h.aLo), false);
        segments.push({ kind: SegmentKind.Equal, text, lines });
      }
      const last = i + 1 === hunks.length && h.aHi === end;
      const [removed, removedLines] = diffSeg(expected.subarray(h.aLo, h.aHi), last);
      const [inserted, insertedLines] = diffSeg(received.subarray(h.bLo, h.bHi), last);
      const x = h.deleted() > 0;
      const x2 = h.inserted() > 0;
      segments.push(
        x && x2
          ? { kind: SegmentKind.Modified, removed, inserted, removedLines, insertedLines }
          : x && !x2
            ? { kind: SegmentKind.Removed, text: removed, lines: removedLines }
            : { kind: SegmentKind.Inserted, text: inserted, lines: insertedLines },
      );
      prevA = h.aHi;
    }
    if (prevA < end) {
      const [text, lines] = diffSeg(expected.subarray(prevA), true);
      segments.push({ kind: SegmentKind.Equal, text, lines });
    }
    const chunked = expected.length > this.config.minBytesBeforeChunking || received.length > this.config.minBytesBeforeChunking;
    if (chunked) {
      // Keep `ctx` lines of each equal run next to a change; elide the rest.
      const ctx = this.config.chunkContextLines;
      const out = pinned(roomy<Segment>(segments.length + hunks.length + 2));
      const n = segments.length;
      const all = segments.all();
      for (let i = 0; i < all.length; i++) {
        const seg = all[i];
        if (seg.kind !== SegmentKind.Equal) {
          out.push(seg);
          continue;
        }
        const { text, lines } = seg;
        const keepHead = i > 0 ? ctx : 0;
        const keepTail = i + 1 < n ? ctx : 0;
        if (lines <= keepHead + keepTail) {
          out.push(seg);
          continue;
        }
        if (keepHead > 0) {
          const headEnd = afterNthNewline(text, keepHead)!;
          out.push({ kind: SegmentKind.Equal, text: text.subarray(0, headEnd - 1), lines: keepHead });
        }
        out.push({ kind: SegmentKind.Skipped, lines: lines - keepHead - keepTail });
        if (keepTail > 0) {
          const tailStart = startOfLastNLines(text, keepTail)!;
          out.push({ kind: SegmentKind.Equal, text: text.subarray(tailStart), lines: keepTail });
        }
      }
      segments = out;
    }
    this.segments(segments.all());
  }

  segments(this: Pinned<Printer>, segments: Lasting<Segment[]>): void {
    let removedLineNumber: usize = 1;
    let insertedLineNumber: usize = 1;
    let removedDiffLines: usize = 0;
    let insertedDiffLines: usize = 0;
    const hasSkipped = segments.some(x => x.kind === SegmentKind.Skipped);
    let wasSkipped = hasSkipped;
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      if (seg.kind === SegmentKind.Skipped) {
        const lines = seg.lines;
        wasSkipped = true;
        removedLineNumber += lines;
        insertedLineNumber += lines;
        continue;
      }
      if (wasSkipped) {
        wasSkipped = false;
        let original: usize = 0;
        let changed: usize = 0;
        outer2: for (let i2 = i; i2 < segments.length; i2++) {
          const seg = segments[i2];
          switch (seg.kind) {
            case SegmentKind.Skipped:
              break outer2;
            case SegmentKind.Equal: {
              const lines = seg.lines;
              original += lines;
              changed += lines;
              break;
            }
            case SegmentKind.Removed: {
              const lines = seg.lines;
              original += lines;
              break;
            }
            case SegmentKind.Inserted: {
              const lines = seg.lines;
              changed += lines;
              break;
            }
            case SegmentKind.Modified: {
              const { removedLines, insertedLines } = seg;
              original += removedLines;
              changed += insertedLines;
              break;
            }
          }
        }
        this.hunkHeader(removedLineNumber, original, insertedLineNumber, changed);
      }
      const segment = seg as Segment;
      switch (segment.kind) {
        case SegmentKind.Equal: {
          const { text, lines } = segment;
          this.rows(text, EQUAL);
          removedLineNumber += lines;
          insertedLineNumber += lines;
          break;
        }
        case SegmentKind.Removed: {
          const { text, lines } = segment;
          this.rows(text, REMOVED);
          removedLineNumber += lines;
          removedDiffLines += lines;
          break;
        }
        case SegmentKind.Inserted: {
          const { text, lines } = segment;
          this.rows(text, INSERTED);
          insertedLineNumber += lines;
          insertedDiffLines += lines;
          break;
        }
        case SegmentKind.Modified: {
          const { removed, inserted, removedLines, insertedLines } = segment;
          this.modified(removed, inserted, false);
          removedLineNumber += removedLines;
          insertedLineNumber += insertedLines;
          removedDiffLines += removedLines;
          insertedDiffLines += insertedLines;
          break;
        }
        case SegmentKind.Skipped:
          unreachable();
      }
    }
    this.endRow();
    // Footer.
    this.color(REMOVED.prefixColor);
    this.s("- Expected  - ");
    this.num(removedDiffLines);
    this.color(ANSI_RESET);
    this.s("\n");
    this.color(INSERTED.prefixColor);
    this.s("+ Received  + ");
    this.num(insertedDiffLines);
    this.color(ANSI_RESET);
  }

  hunkHeader(this: Pinned<Printer>, originalLine: usize, originalCount: usize, changedLine: usize, changedCount: usize): void {
    this.color(ANSI_YELLOW);
    this.s("@@ -");
    this.num(originalLine);
    this.s(",");
    this.num(originalCount);
    this.s(" +");
    this.num(changedLine);
    this.s(",");
    this.num(changedCount);
    this.s(" @@");
    this.color(ANSI_RESET);
    this.endRow();
  }

  prefix(this: Pinned<Printer>, style: Style): void {
    this.color(style.prefixColor);
    this.s(style.prefix);
    this.color(ANSI_RESET);
  }

  /** `text` as whole rows: prefix, content, newline for each line. */
  rows(this: Pinned<Printer>, text: Bytes, style: Style): void {
    "use inline";
    this.prefix(style);
    this.segment(text, style);
    this.endRow();
  }

  /**
   * `text` continuing the current row; embedded newlines start new rows
   * with `style`'s prefix.
   */
  segment(this: Pinned<Printer>, text: Bytes, style: Style): void {
    this.color(style.textColor);
    let start: usize = 0;
    for (;;) {
      const index = indexOfCharUsize(text.subarray(start), 10);
      const end = index !== null ? start + index : text.length;
      const line = text.subarray(start, end);
      if (line.length <= this.limit) this.b(line);
      else this.truncatedLine(line, style);
      if (end === text.length) break;
      this.color(ANSI_RESET);
      this.s("\n");
      this.prefix(style);
      this.color(style.textColor);
      start = end + 1;
    }
    this.color(ANSI_RESET);
  }

  /**
   * An over-long `line` with its middle elided. Assumes the style's text
   * colour is active and leaves it active.
   */
  truncatedLine(this: Pinned<Printer>, line: Bytes, style: Style): void {
    const tail = line.length - this.config.truncateContext;
    let head: usize = this.config.truncateContext;
    let tail2: usize = tail;
    while (head > 0 && isUtf8Cont(line, head)) head--;
    while (isUtf8Cont(line, tail2)) tail2++;
    this.b(line.subarray(0, head));
    this.color(ANSI_RESET);
    this.color(BRIGHT_WHITE);
    this.s("... (");
    this.num(tail2 - head);
    this.s(" bytes truncated) ...");
    this.color(ANSI_RESET);
    this.color(style.textColor);
    this.b(line.subarray(tail2));
  }

  modifiedWithoutHighlight(this: Pinned<Printer>, removed: Bytes, inserted: Bytes, rs: Style, is: Style, singleLine: boolean): void {
    this.prefix(rs);
    this.segment(removed, REMOVED);
    this.s("\n");
    this.prefix(is);
    this.segment(inserted, INSERTED);
    if (!singleLine) this.endRow();
  }

  modified(this: Pinned<Printer>, removed: Bytes, inserted: Bytes, singleLine: boolean): void {
    let rs: Style;
    let is: Style;
    if (singleLine) {
      rs = SINGLE_LINE_REMOVED;
      is = SINGLE_LINE_INSERTED;
    } else {
      rs = REMOVED;
      is = INSERTED;
    }
    // When `smaller * 3 < larger`, the larger side's highlighted length is
    // at least `larger - smaller > larger * 2/3`, which trips the bailout
    // below regardless, so skip the character diff.
    const larger = Math.max(removed.length, inserted.length);
    const smaller = Math.min(removed.length, inserted.length);
    if (larger > 30 && saturatingMulUsize(smaller, 3) < larger) {
      this.modifiedWithoutHighlight(removed, inserted, rs, is, singleLine);
      return;
    }
    // Without colours the character diff is only visible through its effect
    // on long-line truncation (pieces are truncated individually), so skip
    // it when no line is long enough to be truncated.
    if (!this.colors && maxLineLen(removed) <= this.limit && maxLineLen(inserted) <= this.limit) {
      this.modifiedWithoutHighlight(removed, inserted, rs, is, singleLine);
      return;
    }
    const chars = pinned(this.chars.moved());
    this.chars.become(CharDiff.default());
    const hunks = chars.diff(removed, inserted);
    let sum: usize = 0;
    for (const hunk of hunks) sum += hunk.deleted();
    let sum2: usize = 0;
    for (const hunk of hunks) sum2 += hunk.inserted();
    if (
      (sum > 10 && sum > Math.trunc(removed.length / 3) * 2) ||
      (sum2 > 10 && sum2 > Math.trunc(inserted.length / 3) * 2) ||
      (singleLinePair(removed, inserted) && hunks.length > 32 && hunks.length * 16 > Math.min(removed.length, inserted.length))
    ) {
      // More than 2/3 of one side modified, or one long line
      // shredded into an edit every few characters: highlighting
      // would just be noise (and would defeat truncation).
      this.modifiedWithoutHighlight(removed, inserted, rs, is, singleLine);
    } else {
      // Only possible if the inputs themselves are malformed UTF-8.
      const splitsUtf8 = (h: Hunk): boolean =>
        isUtf8Cont(removed, h.aLo) || isUtf8Cont(removed, h.aHi) || isUtf8Cont(inserted, h.bLo) || isUtf8Cont(inserted, h.bHi);
      if (hunks.some(x => splitsUtf8(x))) {
        this.modifiedWithoutHighlight(removed, inserted, rs, is, singleLine);
      } else {
        this.prefix(rs);
        let prev: usize = 0;
        for (const h of hunks) {
          this.nonemptySegment(removed.subarray(prev, h.aLo), REMOVED);
          this.highlighted(removed.subarray(h.aLo, h.aHi), REMOVED, REMOVED_WHITESPACE);
          prev = h.aHi;
        }
        this.nonemptySegment(removed.subarray(prev), REMOVED);
        this.s("\n");
        this.prefix(is);
        let prev2: usize = 0;
        for (const h of hunks) {
          this.nonemptySegment(inserted.subarray(prev2, h.bLo), INSERTED);
          this.highlighted(inserted.subarray(h.bLo, h.bHi), INSERTED, INSERTED_WHITESPACE);
          prev2 = h.bHi;
        }
        this.nonemptySegment(inserted.subarray(prev2), INSERTED);
        if (!singleLine) this.endRow();
      }
    }
    this.chars.become(chars);
  }

  nonemptySegment(this: Pinned<Printer>, text: Bytes, style: Style): void {
    "use inline";
    if (text.length !== 0) this.segment(text, style);
  }

  highlighted(this: Pinned<Printer>, text: Bytes, style: Style, whitespaceStyle: Style): void {
    "use inline";
    if (text.length === 0) return;
    // Whitespace/control-only changes are invisible in a foreground
    // colour, so those get a background instead.
    if (text.every(x => x <= 32 || x === 127)) {
      this.segment(text, whitespaceStyle);
      return;
    }
    this.segment(text, style);
  }
}

/**
 * One row-group of the rendered diff. `Equal` covers a whole run of
 * unchanged lines; context trimming happens at print time.
 */
const enum SegmentKind {
  Equal,
  Removed,
  Inserted,
  Modified,
  /** Unchanged lines elided from the output. */
  Skipped,
}
type Segment =
  | { readonly kind: SegmentKind.Equal; readonly text: Bytes; readonly lines: usize }
  | { readonly kind: SegmentKind.Removed; readonly text: Bytes; readonly lines: usize }
  | { readonly kind: SegmentKind.Inserted; readonly text: Bytes; readonly lines: usize }
  | {
      readonly kind: SegmentKind.Modified;
      readonly removed: Bytes;
      readonly inserted: Bytes;
      readonly removedLines: usize;
      readonly insertedLines: usize;
    }
  | { readonly kind: SegmentKind.Skipped; readonly lines: usize };

function writeUsize(out: Pinned<Buf>, n: usize): void {
  out.add(itoa<usize>(n));
}

function lineCount(text: Bytes): usize {
  return immutableCountChar(text, 10) + 1;
}

function singleLinePair(a: Bytes, b: Bytes): boolean {
  return immutableIndexOfChar(a, 10) === null && immutableIndexOfChar(b, 10) === null;
}

function maxLineLen(text: Bytes): usize {
  let max: usize = 0;
  let start: usize = 0;
  for (;;) {
    const index = indexOfCharUsize(text.subarray(start), 10);
    const end = index !== null ? start + index : text.length;
    max = Math.max(max, end - start);
    if (end === text.length) return max;
    start = end + 1;
  }
}

/** Byte offset just past the `n`th newline, or `null` if there are fewer. */
function afterNthNewline(text: Bytes, n: usize): usize | null {
  let at: usize = 0;
  for (let i = 0; i < n; i++) {
    const index = indexOfCharUsize(text.subarray(at), 10);
    if (index === null) return null;
    at += index + 1;
  }
  return at;
}

/**
 * Byte offset of the start of the `n`th-from-last line, or `null` if there
 * are no more than `n` lines.
 */
function startOfLastNLines(text: Bytes, n: usize): usize | null {
  let at: usize = text.length;
  for (let i = 0; i < n; i++) {
    const lastIndex = immutableLastIndexOfChar(text.subarray(0, at), 10);
    if (lastIndex === null) return null;
    at = lastIndex;
  }
  return at + 1;
}

function diffSeg(text: Bytes, last: boolean): [Bytes, usize] {
  "use inline";
  const shown = last ? text : (stripSuffix(text, "\n") ?? text);
  return [shown, lineCount(shown)];
}
