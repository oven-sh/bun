"use on demand";
"use among threads";
import { Buf, stripSuffix } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWithText, isAsciiBlank, startsWithText } from "../../../../rust/bytes.ts";
import { orderOf } from "../../../../rust/core.ts";
import { positionFrom } from "../../../../rust/lists.ts";
import { Vec, filled, mappedList, pinned, roomy, vecOf } from "../../../../rust/vec.ts";
import { bitOf, ch, letters, subarray } from "dough";
import { containsChar, immutableCountChar, split } from "../../../bun-core/string/immutable.ts";
import { elementLengthUtf8IntoUtf16 } from "../../../bun-core/string/immutable/unicode.ts";
import { trimUnicodeWhitespace } from "../../../bun-core/string/immutable/whitespace.ts";
import { LineBuffer } from "./line-buffer.ts";
import { isBlockMarkerToken } from "./markers.ts";
import { pushSpaces, trimEndMatches, trimStartMatches } from "./text.ts";

function withoutOuterPipes(line: Bytes): Bytes {
  return trimEndMatches(
    trimStartMatches(trimUnicodeWhitespace(line), c => c === ch("|")),
    c => c === ch("|"),
  );
}

/** `| --- | :-: |` */
function isTableSeparator(line: Bytes): boolean {
  const inner = withoutOuterPipes(line);
  if (inner.length === 0) return false;
  const iterator = split(inner, letters("|"));
  let found: boolean = true;
  for (let cell = iterator.iteratorNext(); cell !== null; cell = iterator.iteratorNext()) {
    const cell2 = trimUnicodeWhitespace(cell);
    if (!(cell2.length !== 0 && cell2.every(x => x === 45 || x === 58 || x === 32) && containsChar(cell2, ch("-")))) {
      found = false;
      break;
    }
  }
  return found;
}

function parseTableCells(line: Bytes): Vec<Bytes> {
  const iterator = split(withoutOuterPipes(line), letters("|"));
  const all = pinned(new Vec<Bytes>());
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) all.push(trimUnicodeWhitespace(next));
  return all.moved();
}

/** Returns the lines of a table, with its columns aligned if it has a separator row. */
export function formatTableBlock(tableLines: Lasting<Bytes[]>): Vec<Pinned<Buf>> {
  const separatorIndex = positionFrom(0, tableLines.length, i => isTableSeparator(tableLines[i]));
  if (separatorIndex === null) return mappedList<Bytes, Pinned<Buf>>(tableLines, item => Buf.of(item)).moved();
  const allCells = pinned(new Vec<Pinned<Vec<Bytes>>>());
  for (let item = 0; item < tableLines.length; item++) {
    const line = tableLines[item];
    if (item === separatorIndex) continue;
    allCells.push(parseTableCells(line));
  }
  const bytess = allCells.all();
  let best: usize | null = null;
  let top: usize | null = null;
  for (const item of bytess) {
    const item2 = item.length;
    if (top === null || orderOf(item2, top) >= 0) {
      best = item2;
      top = item2;
    }
  }
  const columnCount = best ?? 0;
  if (columnCount === 0) return mappedList<Bytes, Pinned<Buf>>(tableLines, item => Buf.of(item)).moved();
  const widths = pinned(vecOf(filled<usize>(columnCount, 3)));
  for (const row of allCells.all()) {
    const all = widths.all();
    const bytess = row.all();
    const count = Math.min(all.length, bytess.length);
    for (let i = 0; i < count; i++) {
      const cell = bytess[i];
      const next = Math.max(all[i], elementLengthUtf8IntoUtf16(cell));
      all[i] = next;
    }
  }
  const separatorCells = pinned(parseTableCells(tableLines[separatorIndex]));
  let rows = allCells.all();
  const result = pinned(roomy<Pinned<Buf>>(tableLines.length));
  const end = tableLines.length;
  for (let index = 0; index < end; index++) {
    const row = pinned(new Buf());
    let cells: Pinned<Vec<Bytes>> | null;
    if (index === separatorIndex) {
      cells = null;
    } else {
      const left = rows;
      if (left.length > 0) rows = subarray(left, 1);
      cells = left.length > 0 ? left[0] : null;
    }
    const all = widths.all();
    for (let column = 0; column < all.length; column++) {
      const width = all[column];
      row.add(column === 0 ? letters("| ") : letters(" | "));
      if (cells === null) {
        const cell = column < separatorCells.length ? separatorCells.room[column] : letters("---");
        const left = startsWithText(cell, ":");
        const right = endsWithText(cell, ":");
        if (left) row.push(ch(":"));
        row.resize(row.length + width - bitOf(left) - bitOf(right), ch("-"));
        if (right) row.push(ch(":"));
      } else {
        const cell = column < cells.length ? cells.room[column] : NOTHING;
        row.add(cell);
        pushSpaces(row, Math.max(width - elementLengthUtf8IntoUtf16(cell), 0));
      }
    }
    row.addShort(0x7c20n, 2);
    result.push(row);
  }
  return result.moved();
}

/**
 * Returns where the inline tag that starts with `{@` at `start` ends. That's after its closing brace and after
 * anything that follows the brace without whitespace.
 */
function inlineTagEnd(bytes: Bytes, start: usize): usize {
  const len = bytes.length;
  let depth: i32 = 1;
  let i: usize = start + 2;
  while (i < len && depth > 0) {
    const c = bytes[i];
    if (c === ch("{")) depth = (depth + 1) | 0;
    else if (c === ch("}")) depth = (depth - 1) | 0;
    i++;
  }
  while (i < len && !isAsciiBlank(bytes[i])) i++;
  return i;
}

/** Returns the last space in `text` that isn't inside a `{@link ...}`. */
function findLastBreakableSpace(text: Bytes): usize | null {
  let lastSpace: usize | null = null;
  let i: usize = 0;
  while (i < text.length) {
    if (startsWithText(cut(text, i), "{@")) {
      i = inlineTagEnd(text, i);
      continue;
    }
    if (text[i] === ch(" ")) lastSpace = i;
    i++;
  }
  return lastSpace;
}

/** Splits `text` into words. A `{@link ...}` is one word. */
function tokenizeWords(text: Bytes): Vec<Bytes> {
  const tokens = pinned(new Vec<Bytes>());
  const len = text.length;
  let i: usize = 0;
  for (;;) {
    while (i < len && isAsciiBlank(text[i])) i++;
    if (i >= len) return tokens.moved();
    const start = i;
    if (startsWithText(cut(text, i), "{@")) {
      i = inlineTagEnd(text, i);
    } else {
      while (i < len && !isAsciiBlank(text[i])) i++;
    }
    tokens.push(cut(text, start, i));
  }
}

/** True if `token` looks like `{@link Foo}`, possibly with something after it. */
function isInlineTag(token: Bytes): boolean {
  return token.length >= 3 && startsWithText(token, "{@") && containsChar(cut(token, 2), ch(" ")) && containsChar(token, ch("}"));
}

/**
 * Wraps a paragraph into lines of at most `maxWidth` columns. The first line gets `firstLineOffset` fewer columns,
 * and the others are indented by `continuationIndent`.
 */
export function wrapParagraph(
  text: Bytes,
  maxWidth: usize,
  firstLineOffset: usize,
  continuationIndent: usize,
  lines: Pinned<LineBuffer>,
): void {
  const words = pinned(tokenizeWords(text));
  const firstLineMax = Math.max(maxWidth - firstLineOffset, 0);
  const effectiveMax = Math.max(maxWidth - continuationIndent, 0);
  const currentLine = pinned(new Buf(maxWidth));
  let currentWidth: usize = 0;
  let isFirstLine: boolean = true;
  // A line can be one column too long for each inline tag on it.
  let currentLineTagCount: usize = 0;
  for (const word of words.all()) {
    const wordWidth = elementLengthUtf8IntoUtf16(word);
    const tagCount = bitOf(isInlineTag(word));
    const capacity = isFirstLine ? firstLineMax : effectiveMax;
    if (currentLine.length === 0) {
      currentLine.add(word);
      currentWidth = wordWidth;
      currentLineTagCount = tagCount;
    } else if (currentWidth + 1 + wordWidth <= capacity + currentLineTagCount + tagCount || isBlockMarkerToken(word)) {
      currentLine.push(ch(" "));
      currentLine.add(word);
      currentWidth += 1 + wordWidth;
      currentLineTagCount += tagCount;
    } else {
      const line = currentLine.bytes();
      const out = lines.beginLine();
      if (!isFirstLine) pushSpaces(out, continuationIndent);
      out.add(line);
      isFirstLine = false;
      currentLine.length = 0;
      currentLine.add(word);
      currentWidth = wordWidth;
      currentLineTagCount = tagCount;
    }
  }
  if (currentLine.length === 0) return;
  // prettier-plugin-jsdoc breaks the last line once more if it's exactly as long as a line can be.
  if (!isFirstLine && currentWidth === effectiveMax) {
    const lastSpace = findLastBreakableSpace(currentLine.bytes());
    if (lastSpace !== null && !isBlockMarkerToken(cut(currentLine.room, lastSpace + 1, currentLine.length))) {
      const line = cut(currentLine.room, 0, lastSpace);
      const out = lines.beginLine();
      pushSpaces(out, continuationIndent);
      out.add(line);
      const line2 = cut(currentLine.room, lastSpace + 1, currentLine.length);
      const linesOut = lines.beginLine();
      pushSpaces(linesOut, continuationIndent);
      linesOut.add(line2);
      return;
    }
  }
  const line = currentLine.bytes();
  const out = lines.beginLine();
  if (!isFirstLine) pushSpaces(out, continuationIndent);
  out.add(line);
}

/**
 * For text that's only paragraphs separated by empty lines. With `isBalanced`, a paragraph whose lines all fit keeps
 * its line breaks.
 */
export function wrapPlainParagraphs(text: Bytes, maxWidth: usize, isBalanced: boolean): Buf {
  const out = pinned(LineBuffer.new());
  const paragraph = pinned(new Vec<Bytes>());
  const hasLastLineBreak = endsWithText(text, "\n");
  const count = text.length === 0 ? 0 : immutableCountChar(text, 10) + bitOf(!hasLastLineBreak);
  const iterator = split(text, letters("\n"));
  let count2 = 0;
  let count3 = 0;
  while (count3 < count) {
    const iteratorLine = iterator.iteratorNext();
    if (iteratorLine === null) break;
    count3++;
    const i = count2++;
    const line = i + 1 < count || hasLastLineBreak ? (stripSuffix(iteratorLine, "\r") ?? iteratorLine) : iteratorLine;
    const trimmed = trimUnicodeWhitespace(line);
    if (trimmed.length !== 0) {
      paragraph.push(trimmed);
      continue;
    }
    flush(paragraph, maxWidth, isBalanced, out);
    if (!out.lastIsEmpty()) out.pushEmpty();
  }
  flush(paragraph, maxWidth, isBalanced, out);
  return out.buf.moved();
}

function flush(paragraph: Pinned<Vec<Bytes>>, maxWidth: usize, isBalanced: boolean, out: Pinned<LineBuffer>): void {
  if (paragraph.length === 0) return;
  if (isBalanced && paragraph.length > 1 && paragraph.all().every(x => elementLengthUtf8IntoUtf16(x) <= maxWidth)) {
    for (const line of paragraph.all()) out.push(line);
  } else {
    const all = pinned(new Buf());
    let isFirst = true;
    for (const item of paragraph.all()) {
      if (!isFirst) all.push(ch(" "));
      isFirst = false;
      all.add(item);
    }
    wrapParagraph(trimUnicodeWhitespace(all.bytes()), maxWidth, 0, 0, out);
  }
  paragraph.length = 0;
}
