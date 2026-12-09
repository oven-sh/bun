"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { holdsFor } from "../../../rust/core.ts";
import { Formatter } from "../../../rust/formatting.ts";
import { maxU64, minU64, saturatingSubU64, usizeOf } from "../../../rust/integers.ts";
import { bitOf, ch, int, u64, wrapU64 } from "dough";
import { u64DigitCount } from "../../bun-core/fmt.ts";
import { utf8DecodedLenUtf16 } from "../../bun-core/string/immutable/wtf8-text.ts";
import { charAndSize } from "../../bun-core/string/index.ts";
import type { File } from "../runner.ts";
import { lineCount, lineText } from "../source.ts";

/** `{ line, column }`: a line counted from 1, and a column in UTF-16 code units. */
export class LineColumn implements Value {
  constructor(
    readonly line: u32,
    readonly column: u32 | null,
  ) {}
}

/** The arguments of `codeFrameColumns` except the text. */
export class Frame implements Value {
  constructor(
    readonly start: LineColumn,
    /** If it's `null` or has no column, `start`'s is used. */
    readonly end: LineColumn | null,
    /** Empty means no message. */
    public message: Bytes,
    /** `codeFrameColumns` defaults to 2. */
    readonly linesAbove: u32,
    /** `codeFrameColumns` defaults to 3. */
    readonly linesBelow: u32,
  ) {}
}

function fileCount(self: File): u32 {
  return lineCount(self);
}

function fileLine(self: File, number: u32): Bytes {
  return lineText(self, number);
}

/** V8's maximum string length. `"^".repeat(..)` throws above it. */
const LONGEST_STRING: u64 = 0x1fffffe8n;

/**
 * Appends the frame, which doesn't end with a line break. Returns `false` and appends nothing where `codeFrameColumns`
 * throws: the range ends before it starts on the same line, it spans several lines but starts past the end of its line
 * or on a line that doesn't exist, or it has middle lines that the text doesn't have.
 */
export function write(out: Pinned<Buf>, lines: File, frame: Pinned<Frame>): boolean {
  return writeRowsOf(out, lines, frame, [0, 0xffffffff]);
}

/**
 * `write`, but it only prints the rows of the lines in `visibleLines`. That lets a caller show the start and the
 * end of a long range in time that doesn't depend on the range's length.
 */
export function writeRowsOf(out: Pinned<Buf>, lines: File, frame: Pinned<Frame>, visibleLines: [u32, u32]): boolean {
  const count = u64(fileCount(lines));
  const end = frame.end ?? frame.start;
  const first = u64(frame.start.line);
  const last = u64(end.line);
  const endColumn = end.column ?? frame.start.column;
  const startColumn = frame.start.column;
  const from = u64(startColumn ?? 0);
  const to = endColumn !== null ? u64(endColumn) : from;
  const hasColumn = from !== 0n || (first === last && to !== 0n);
  const before = saturatingSubU64(from, 1n);
  // The number of `^` on the first line, and on each line between the first and the last if that's the same for all
  // of them.
  let onFirst: u64 = 0n;
  let between: u64 | null = null;
  if (hasColumn && first === last) {
    if (first >= 1n && first <= count && (to < from || wrapU64(to - from) > LONGEST_STRING)) return false;
    onFirst = saturatingSubU64(to, from);
  } else if (hasColumn && first < last) {
    const hasMiddle = wrapU64(last - first) >= 2n;
    if (!(first >= 1n && first <= count) || (hasMiddle && holdsFor(wrapU64(first + 1n), it => !(it >= 1n && it <= count)))) return false;
    const utf8DecodedLenUtf162 = u64(utf8DecodedLenUtf16(fileLine(lines, int(first & 0xffffffffn))));
    if (!(utf8DecodedLenUtf162 >= before)) return false;
    const rest: u64 = utf8DecodedLenUtf162 - before;
    if (last >= 1n && last <= count && to > LONGEST_STRING) return false;
    onFirst = rest;
    between = hasMiddle ? u64(utf8DecodedLenUtf16(fileLine(lines, int(wrapU64(first + 1n) & 0xffffffffn)))) : null;
  }
  const top = wrapU64(saturatingSubU64(first, u64(frame.linesAbove) + 1n) + 1n);
  const bottom = minU64(count, wrapU64(last + u64(frame.linesBelow)));
  const width = u64DigitCount(bottom);
  if (frame.message.length !== 0 && startColumn === null && u64(visibleLines[0]) <= top) {
    out.resize(out.length + width + 1, ch(" "));
    out.add(frame.message);
    out.push(10);
  }
  const top2 = maxU64(top, u64(visibleLines[0]));
  const end2 = minU64(bottom + 1n, u64(visibleLines[1]));
  for (let number = top2; number < end2; number++) {
    if (number > top2) out.push(10);
    const text = fileLine(lines, int(number));
    const isInRange = number >= first && number <= last;
    const digits = u64DigitCount(number);
    const gutter = digits + bitOf(digits < width);
    out.push(isInRange ? ch(">") : ch(" "));
    const how = Formatter.with(671088672, gutter, null);
    out.push(32);
    out.addText(how.number(String(number)));
    out.addShort(0x7c20n, 2);
    if (text.length !== 0) {
      out.push(ch(" "));
      out.add(text);
    }
    if (!isInRange || !hasColumn) continue;
    let padding: u64;
    let carets: u64;
    if (number === first) {
      padding = before;
      carets = onFirst;
    } else if (number === last) {
      padding = 0n;
      carets = to;
    } else {
      padding = 0n;
      carets = between ?? u64(utf8DecodedLenUtf16(text));
    }
    out.push(10);
    out.resize(out.length + 2 + gutter, ch(" "));
    out.addShort(0x207c20n, 3);
    writePadding(out, text, padding);
    out.resize(out.length + usizeOf(maxU64(carets, 1n)), ch("^"));
    if (number === last && frame.message.length !== 0) {
      out.push(ch(" "));
      out.add(frame.message);
    }
  }
  return true;
}

/** `line.slice(0, units).replace(/[^\t]/g, " ")` */
function writePadding(out: Pinned<Buf>, line: Bytes, units: u64): void {
  let at: usize = 0;
  let unitsWritten: u64 = 0n;
  while (unitsWritten < units) {
    const [c, size]: [i32, usize] = charAndSize(line, at);
    if (size === 0) break;
    out.push(c === 9 ? 9 : ch(" "));
    if (c > 0xffff && wrapU64(unitsWritten + 1n) < units) out.push(ch(" "));
    unitsWritten = wrapU64(unitsWritten + (c > 0xffff ? 2n : 1n));
    at += size;
  }
}
