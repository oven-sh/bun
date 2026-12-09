"use on demand";
import { trimAsciiEnd } from "../../rust/buf.ts";
import { type Bytes, bytesOf, cut, isAsciiAlphanumeric, isSame } from "../../rust/bytes.ts";
import { holdsFor, isSomeAnd } from "../../rust/core.ts";
import { fromU32 } from "../../rust/integers.ts";
import { isAlphanumericChar } from "../../rust/texts.ts";
import { pinned } from "../../rust/vec.ts";
import { ch, letters } from "dough";
import { eqlCaseInsensitiveAsciiCheckLength } from "../bun-core/index.ts";
import { indexOfAny } from "../bun-core/string/immutable.ts";
import { decodeUtf8, helpersIsDigit, isAlpha, isAlphaNum, isBlank, isNewline, lineIndentation } from "./helpers.ts";
import type { Parser } from "./inlines.ts";
import { MAX_LOOKAHEAD, parserCh } from "./parser.ts";
import { MAX_LINK_LABEL_LEN } from "./ref-defs.ts";
import { Align, Container, TABLE_MAXCOLCOUNT } from "./types.ts";

const BLOCK_TAGS_TABLE: Lasting<Bytes[]> = [
  letters("address"),
  letters("article"),
  letters("aside"),
  letters("base"),
  letters("basefont"),
  letters("blockquote"),
  letters("body"),
  letters("caption"),
  letters("center"),
  letters("col"),
  letters("colgroup"),
  letters("dd"),
  letters("details"),
  letters("dialog"),
  letters("dir"),
  letters("div"),
  letters("dl"),
  letters("dt"),
  letters("fieldset"),
  letters("figcaption"),
  letters("figure"),
  letters("footer"),
  letters("form"),
  letters("frame"),
  letters("frameset"),
  letters("h1"),
  letters("h2"),
  letters("h3"),
  letters("h4"),
  letters("h5"),
  letters("h6"),
  letters("head"),
  letters("header"),
  letters("hr"),
  letters("html"),
  letters("iframe"),
  letters("legend"),
  letters("li"),
  letters("link"),
  letters("main"),
  letters("menu"),
  letters("menuitem"),
  letters("nav"),
  letters("noframes"),
  letters("ol"),
  letters("optgroup"),
  letters("option"),
  letters("p"),
  letters("param"),
  letters("search"),
  letters("section"),
  letters("summary"),
  letters("table"),
  letters("tbody"),
  letters("td"),
  letters("tfoot"),
  letters("th"),
  letters("thead"),
  letters("title"),
  letters("tr"),
  letters("track"),
  letters("ul"),
];

const JSX_BLOCK_TYPE_TABLE: Lasting<Bytes[]> = [letters("pre"), letters("script"), letters("style")];

/**
 * `<![CDATA[` without the `<` the caller already matched. The longest
 * OFF-typed fixed lookahead the parser performs; `parser::MAX_LOOKAHEAD`
 * (and with it the accepted input length) is derived from its length.
 */
const CDATA_OPEN: Bytes = bytesOf("![CDATA[");

class SetextResult implements Value {
  constructor(
    readonly isSetext: boolean,
    readonly level: u32,
  ) {}
}

class AtxResult implements Value {
  constructor(
    readonly isAtx: boolean,
    readonly level: u32,
    readonly contentBeg: u32,
  ) {}
}

class FenceResult implements Value {
  constructor(
    readonly isFence: boolean,
    readonly fenceData: u32,
  ) {}
}

class TableUnderlineResult implements Value {
  constructor(
    readonly isUnderline: boolean,
    readonly colCount: u32,
  ) {}
}

class ContainerMarkResult implements Value {
  constructor(
    readonly isContainer: boolean,
    readonly container: Inline<Pinned<Container>>,
    readonly off: u32,
  ) {}
}

function lineAnalysisCh(text: Bytes, pos: u32): u8 {
  return text[pos];
}

export function parserIsSetextUnderline(self: Pinned<Parser>, off: u32): SetextResult {
  const c = lineAnalysisCh(self.text, off);
  if (c !== ch("=") && c !== ch("-")) return new SetextResult(false, 0);
  let pos: u32 = off;
  while (pos < self.size && lineAnalysisCh(self.text, pos) === c) pos = (pos + 1) >>> 0;
  // Skip trailing spaces
  while (pos < self.size && isBlank(lineAnalysisCh(self.text, pos))) pos = (pos + 1) >>> 0;
  if (pos >= self.size || isNewline(lineAnalysisCh(self.text, pos))) {
    const level = c === ch("=") ? 1 : 2;
    return new SetextResult(true, level);
  }
  return new SetextResult(false, 0);
}

export function parserIsHrLine(self: Pinned<Parser>, off: u32): boolean {
  const c = lineAnalysisCh(self.text, off);
  if (c !== ch("-") && c !== ch("_") && c !== ch("*")) return false;
  // `- - - a`: what has kept the first marker from being one keeps the
  // others too. Looking for it from each of them is quadratic.
  const notHr = self.notHr;
  if (notHr[0] <= off && off < notHr[1]) return false;
  let pos: u32 = off;
  let count: u32 = 0;
  while (pos < self.size && !isNewline(lineAnalysisCh(self.text, pos))) {
    if (lineAnalysisCh(self.text, pos) === c) {
      count = (count + 1) >>> 0;
    } else if (!isBlank(lineAnalysisCh(self.text, pos))) {
      self.notHr = [off, pos];
      return false;
    }
    pos = (pos + 1) >>> 0;
  }
  return count >= 3;
}

export function parserIsAtxHeaderLine(self: Pinned<Parser>, off: u32): AtxResult {
  let pos: u32 = off;
  let level: u32 = 0;
  while (pos < self.size && lineAnalysisCh(self.text, pos) === ch("#")) {
    level = (level + 1) >>> 0;
    pos = (pos + 1) >>> 0;
  }
  if (level === 0 || level > 6) return new AtxResult(false, 0, 0);
  // Must be followed by space or end of line
  if (pos < self.size && !isBlank(lineAnalysisCh(self.text, pos)) && !isNewline(lineAnalysisCh(self.text, pos))) {
    if (!self.flags.permissiveAtxHeaders) return new AtxResult(false, 0, 0);
  }
  // Skip spaces after #
  while (pos < self.size && isBlank(lineAnalysisCh(self.text, pos))) pos = (pos + 1) >>> 0;
  return new AtxResult(true, level, pos);
}

export function parserIsOpeningCodeFence(self: Pinned<Parser>, off: u32): FenceResult {
  if (off >= self.size) return new FenceResult(false, 0);
  const fenceChar = lineAnalysisCh(self.text, off);
  let pos: u32 = off;
  let count: u32 = 0;
  while (pos < self.size && lineAnalysisCh(self.text, pos) === fenceChar) {
    count = (count + 1) >>> 0;
    pos = (pos + 1) >>> 0;
  }
  if (count < (fenceChar === ch("$") ? 2 : 3)) return new FenceResult(false, 0);
  // Backtick fences can't have backticks in info string
  if (fenceChar !== ch("~")) {
    let check_: u32 = pos;
    while (check_ < self.size && !isNewline(lineAnalysisCh(self.text, check_))) {
      if (lineAnalysisCh(self.text, check_) === fenceChar) return new FenceResult(false, 0);
      check_ = (check_ + 1) >>> 0;
    }
  }
  // Encode: fence_char in low byte, count in next bytes
  const data = (fenceChar | (count << 8)) >>> 0;
  return new FenceResult(true, data);
}

export function parserIsClosingCodeFence(self: Pinned<Parser>, off: u32, fenceData: u32): boolean {
  // @truncate
  const fenceChar = fenceData & 255;
  const fenceCount = fenceData >>> 8;
  let pos: u32 = off;
  let count: u32 = 0;
  while (pos < self.size && lineAnalysisCh(self.text, pos) === fenceChar) {
    count = (count + 1) >>> 0;
    pos = (pos + 1) >>> 0;
  }
  if (count < fenceCount) return false;
  // Rest of line must be blank
  while (pos < self.size && isBlank(lineAnalysisCh(self.text, pos))) pos = (pos + 1) >>> 0;
  return pos >= self.size || isNewline(lineAnalysisCh(self.text, pos));
}

export function parserIsHtmlBlockStartCondition(self: Pinned<Parser>, off: u32): u8 {
  "use noinline";
  if ((off + 1) >>> 0 >= self.size) return 0;
  if (self.flags.mdx) {
    const blockType = parserJsxBlockType(self, off);
    if (blockType !== null) return blockType;
  }
  // Type 1: <script, <pre, <style, <textarea (case insensitive)
  // Only opening tags start type 1 blocks. Closing tags like </pre> are
  // only END conditions for type 1, not start conditions.
  const [name, nameEnd] = parserHtmlTagName(self, off);
  if (
    lineAnalysisCh(self.text, (off + 1) >>> 0) !== ch("/") &&
    parserCanEndHtmlTagName(self, nameEnd) &&
    (eqlCaseInsensitiveAsciiCheckLength(name, letters("script")) ||
      eqlCaseInsensitiveAsciiCheckLength(name, letters("pre")) ||
      eqlCaseInsensitiveAsciiCheckLength(name, letters("style")) ||
      eqlCaseInsensitiveAsciiCheckLength(name, letters("textarea")))
  )
    return 1;
  // Type 2: <!-- (comment)
  if (
    (off + 3) >>> 0 < self.size &&
    lineAnalysisCh(self.text, (off + 1) >>> 0) === ch("!") &&
    lineAnalysisCh(self.text, (off + 2) >>> 0) === ch("-") &&
    lineAnalysisCh(self.text, (off + 3) >>> 0) === ch("-")
  )
    return 2;
  // Type 3: <? (processing instruction)
  if (lineAnalysisCh(self.text, (off + 1) >>> 0) === ch("?")) return 3;
  // Type 4: <! followed by a letter (declaration)
  if (
    lineAnalysisCh(self.text, (off + 1) >>> 0) === ch("!") &&
    (off + 2) >>> 0 < self.size &&
    isAlpha(lineAnalysisCh(self.text, (off + 2) >>> 0))
  )
    return 4;
  // Type 5: <![CDATA[. This is the longest OFF-typed fixed lookahead
  // in the parser; `parser::MAX_LOOKAHEAD` (which bounds the accepted
  // input length) is derived from `CDATA_OPEN`, so extending it cannot
  // silently reintroduce `off + k` overflow.
  if (
    (off + MAX_LOOKAHEAD) >>> 0 <= self.size &&
    isSame(cut(self.text, (off + 1) >>> 0, ((off + 1) >>> 0) + CDATA_OPEN.length), CDATA_OPEN)
  )
    return 5;
  // Type 6: block-level tags
  if (
    (parserCanEndHtmlTagName(self, nameEnd) || (parserCh(self, nameEnd) === ch("/") && parserCh(self, (nameEnd + 1) >>> 0) === ch(">"))) &&
    parserIsBlockLevelHtmlTag(name)
  )
    return 6;
  // Type 7: any complete open or closing tag (not interrupting paragraph)
  if (parserIsCompleteHtmlTag(self, off)) return 7;
  return 0;
}

/** See `compat::every_tag_starts_html`. */
function parserJsxBlockType(self: Pinned<Parser>, off: u32): u8 | null {
  const isClosing = parserCh(self, (off + 1) >>> 0) === ch("/");
  const nameBeg = (off + (isClosing ? 2 : 1)) >>> 0;
  let pos: u32 = nameBeg;
  while (isAlpha(parserCh(self, pos))) {
    while (isAlphaNum(parserCh(self, pos))) pos = (pos + 1) >>> 0;
    if (parserCh(self, pos) === ch(".") && isAlpha(parserCh(self, (pos + 1) >>> 0))) pos = (pos + 1) >>> 0;
    else break;
  }
  const name = cut(self.text, nameBeg, pos);
  const isRaw = !isClosing && JSX_BLOCK_TYPE_TABLE.some(x => eqlCaseInsensitiveAsciiCheckLength(name, x));
  switch (parserCh(self, pos)) {
    case ch(" "):
    case 9:
    case ch(">"):
    case 10:
    case 13:
      return isRaw ? 1 : 6;
    case 0:
      if (pos >= self.size) return isRaw ? 1 : 6;
      break;
    case ch("/"):
      if (parserCh(self, (pos + 1) >>> 0) === ch(">")) return 6;
      break;
  }
  return null;
}

export function parserIsHtmlBlockEndCondition(self: Pinned<Parser>, off: u32, blockType: u8): boolean {
  // Types 6 and 7: end condition is a blank line
  if (blockType >= 6) return off >= self.size || isNewline(lineAnalysisCh(self.text, off));
  // Types 1-5: search from off to end of line for specific end patterns
  let pos: u32 = off;
  while (pos < self.size && !isNewline(lineAnalysisCh(self.text, pos))) {
    switch (blockType) {
      case 1:
        // Type 1: </script>, </pre>, </style>, </textarea> (case insensitive)
        if (
          lineAnalysisCh(self.text, pos) === ch("<") &&
          (pos + 1) >>> 0 < self.size &&
          lineAnalysisCh(self.text, (pos + 1) >>> 0) === ch("/")
        ) {
          const rest = cut(self.text, pos + 2);
          if (
            (rest.length > 6 && rest[6] === ch(">") && eqlCaseInsensitiveAsciiCheckLength(cut(rest, 0, 6), letters("script"))) ||
            (rest.length > 3 && rest[3] === ch(">") && eqlCaseInsensitiveAsciiCheckLength(cut(rest, 0, 3), letters("pre"))) ||
            (rest.length > 5 && rest[5] === ch(">") && eqlCaseInsensitiveAsciiCheckLength(cut(rest, 0, 5), letters("style"))) ||
            (rest.length > 8 && rest[8] === ch(">") && eqlCaseInsensitiveAsciiCheckLength(cut(rest, 0, 8), letters("textarea")))
          )
            return true;
        }
        break;
      case 2:
        // Type 2: -->
        if (
          lineAnalysisCh(self.text, pos) === ch("-") &&
          (pos + 2) >>> 0 < self.size &&
          lineAnalysisCh(self.text, (pos + 1) >>> 0) === ch("-") &&
          lineAnalysisCh(self.text, (pos + 2) >>> 0) === ch(">")
        )
          return true;
        break;
      case 3:
        // Type 3: ?>
        if (
          lineAnalysisCh(self.text, pos) === ch("?") &&
          (pos + 1) >>> 0 < self.size &&
          lineAnalysisCh(self.text, (pos + 1) >>> 0) === ch(">")
        )
          return true;
        break;
      case 4:
        // Type 4: >
        if (lineAnalysisCh(self.text, pos) === ch(">")) return true;
        break;
      case 5:
        // Type 5: ]]>
        if (
          lineAnalysisCh(self.text, pos) === ch("]") &&
          (pos + 2) >>> 0 < self.size &&
          lineAnalysisCh(self.text, (pos + 1) >>> 0) === ch("]") &&
          lineAnalysisCh(self.text, (pos + 2) >>> 0) === ch(">")
        )
          return true;
        break;
      default:
        return false;
    }
    pos = (pos + 1) >>> 0;
  }
  return false;
}

/** The letters and digits that the tag at `off` starts with, and where they end. The tag can be a closing tag. */
function parserHtmlTagName(self: Pinned<Parser>, off: u32): [Bytes, u32] {
  let start: u32 = (off + 1) >>> 0;
  if (parserCh(self, start) === ch("/")) start = (start + 1) >>> 0;
  let end: u32 = start;
  while (isAsciiAlphanumeric(parserCh(self, end))) end = (end + 1) >>> 0;
  return [cut(self.text, start, end), end];
}

/** Whether what is at `pos` can follow a tag name: the end of the text, `>`, or white space. */
function parserCanEndHtmlTagName(self: Pinned<Parser>, pos: u32): boolean {
  if (pos >= self.size) return true;
  const after = lineAnalysisCh(self.text, pos);
  return after === ch(">") || isBlank(after) || isNewline(after);
}

function parserIsBlockLevelHtmlTag(name: Bytes): boolean {
  return BLOCK_TAGS.some(x => eqlCaseInsensitiveAsciiCheckLength(name, x));
}

const BLOCK_TAGS: Lasting<Bytes[]> = BLOCK_TAGS_TABLE;

function parserIsCompleteHtmlTag(self: Pinned<Parser>, off: u32): boolean {
  if ((off + 1) >>> 0 >= self.size) return false;
  let pos: u32 = (off + 1) >>> 0;
  // Closing tag
  if (pos < self.size && lineAnalysisCh(self.text, pos) === ch("/")) {
    pos = (pos + 1) >>> 0;
    if (pos >= self.size || !isAlpha(lineAnalysisCh(self.text, pos))) return false;
    while (pos < self.size && (isAlphaNum(lineAnalysisCh(self.text, pos)) || lineAnalysisCh(self.text, pos) === ch("-"))) {
      pos = (pos + 1) >>> 0;
    }
    while (pos < self.size && isBlank(lineAnalysisCh(self.text, pos))) pos = (pos + 1) >>> 0;
    if (pos >= self.size || lineAnalysisCh(self.text, pos) !== ch(">")) return false;
    pos = (pos + 1) >>> 0;
    // Rest of line must be whitespace only
    while (pos < self.size && isBlank(lineAnalysisCh(self.text, pos))) pos = (pos + 1) >>> 0;
    return pos >= self.size || isNewline(lineAnalysisCh(self.text, pos));
  }
  // Opening tag: <tagname (attributes)* optional-/ >
  if (!isAlpha(lineAnalysisCh(self.text, pos))) return false;
  while (pos < self.size && (isAlphaNum(lineAnalysisCh(self.text, pos)) || lineAnalysisCh(self.text, pos) === ch("-"))) {
    pos = (pos + 1) >>> 0;
  }
  // Parse attributes
  for (;;) {
    const wsStart = pos;
    while (pos < self.size && isBlank(lineAnalysisCh(self.text, pos))) pos = (pos + 1) >>> 0;
    if (pos >= self.size || isNewline(lineAnalysisCh(self.text, pos))) return false;
    // Check for end of tag
    if (lineAnalysisCh(self.text, pos) === ch(">")) {
      pos = (pos + 1) >>> 0;
      break;
    }
    if (
      lineAnalysisCh(self.text, pos) === ch("/") &&
      (pos + 1) >>> 0 < self.size &&
      lineAnalysisCh(self.text, (pos + 1) >>> 0) === ch(">")
    ) {
      pos = (pos + 2) >>> 0;
      break;
    }
    // Attributes must be preceded by whitespace
    if (pos === wsStart) return false;
    // Attribute name: [a-zA-Z_:][a-zA-Z0-9_.:-]*
    if (
      !isAlpha(lineAnalysisCh(self.text, pos)) &&
      lineAnalysisCh(self.text, pos) !== ch("_") &&
      lineAnalysisCh(self.text, pos) !== ch(":")
    )
      return false;
    pos = (pos + 1) >>> 0;
    while (
      pos < self.size &&
      (isAlphaNum(lineAnalysisCh(self.text, pos)) ||
        lineAnalysisCh(self.text, pos) === ch("_") ||
        lineAnalysisCh(self.text, pos) === ch(".") ||
        lineAnalysisCh(self.text, pos) === ch(":") ||
        lineAnalysisCh(self.text, pos) === ch("-"))
    ) {
      pos = (pos + 1) >>> 0;
    }
    // Optional attribute value
    let wsPos: u32 = pos;
    while (wsPos < self.size && isBlank(lineAnalysisCh(self.text, wsPos))) wsPos = (wsPos + 1) >>> 0;
    if (wsPos < self.size && lineAnalysisCh(self.text, wsPos) === ch("=")) {
      pos = (wsPos + 1) >>> 0;
      while (pos < self.size && isBlank(lineAnalysisCh(self.text, pos))) pos = (pos + 1) >>> 0;
      if (pos >= self.size || isNewline(lineAnalysisCh(self.text, pos))) return false;
      if (lineAnalysisCh(self.text, pos) === ch('"')) {
        pos = (pos + 1) >>> 0;
        while (pos < self.size && lineAnalysisCh(self.text, pos) !== ch('"') && !isNewline(lineAnalysisCh(self.text, pos))) {
          pos = (pos + 1) >>> 0;
        }
        if (pos >= self.size || lineAnalysisCh(self.text, pos) !== ch('"')) return false;
        pos = (pos + 1) >>> 0;
      } else if (lineAnalysisCh(self.text, pos) === ch("'")) {
        pos = (pos + 1) >>> 0;
        while (pos < self.size && lineAnalysisCh(self.text, pos) !== ch("'") && !isNewline(lineAnalysisCh(self.text, pos))) {
          pos = (pos + 1) >>> 0;
        }
        if (pos >= self.size || lineAnalysisCh(self.text, pos) !== ch("'")) return false;
        pos = (pos + 1) >>> 0;
      } else {
        // Unquoted value
        const valueStart = pos;
        while (
          pos < self.size &&
          !isBlank(lineAnalysisCh(self.text, pos)) &&
          !isNewline(lineAnalysisCh(self.text, pos)) &&
          lineAnalysisCh(self.text, pos) !== ch('"') &&
          lineAnalysisCh(self.text, pos) !== ch("'") &&
          lineAnalysisCh(self.text, pos) !== ch("=") &&
          lineAnalysisCh(self.text, pos) !== ch("<") &&
          lineAnalysisCh(self.text, pos) !== ch(">") &&
          lineAnalysisCh(self.text, pos) !== ch("`")
        ) {
          pos = (pos + 1) >>> 0;
        }
        if (pos === valueStart) return false;
      }
    }
  }
  // Rest of line must be whitespace only
  while (pos < self.size && isBlank(lineAnalysisCh(self.text, pos))) {
    pos = (pos + 1) >>> 0;
  }
  return pos >= self.size || isNewline(lineAnalysisCh(self.text, pos));
}

export function parserIsTableUnderline(self: Pinned<Parser>, off: u32): TableUnderlineResult {
  let pos: u32 = off;
  let colCount: u32 = 0;
  let hadPipe: boolean = false;
  let hadColon: boolean = false;
  // Skip leading pipe
  if (pos < self.size && lineAnalysisCh(self.text, pos) === ch("|")) {
    hadPipe = true;
    pos = (pos + 1) >>> 0;
    // Skip whitespace
    while (pos < self.size && isBlank(lineAnalysisCh(self.text, pos))) {
      pos = (pos + 1) >>> 0;
    }
  }
  while (pos < self.size && !isNewline(lineAnalysisCh(self.text, pos))) {
    // Expect optional ':' then dashes then optional ':'
    const hasLeftColon = pos < self.size && lineAnalysisCh(self.text, pos) === ch(":");
    if (hasLeftColon) pos = (pos + 1) >>> 0;
    let dashCount: u32 = 0;
    while (pos < self.size && lineAnalysisCh(self.text, pos) === ch("-")) {
      dashCount = (dashCount + 1) >>> 0;
      pos = (pos + 1) >>> 0;
    }
    if (dashCount === 0) return new TableUnderlineResult(false, 0);
    const hasRightColon = pos < self.size && lineAnalysisCh(self.text, pos) === ch(":");
    if (hasRightColon) pos = (pos + 1) >>> 0;
    hadColon ||= hasLeftColon || hasRightColon;
    // Determine alignment
    if (colCount < TABLE_MAXCOLCOUNT)
      self.tableAlignments[colCount] =
        hasLeftColon && hasRightColon ? Align.Center : hasLeftColon ? Align.Left : hasRightColon ? Align.Right : Align.Default;
    colCount = (colCount + 1) >>> 0;
    if (colCount > TABLE_MAXCOLCOUNT) return new TableUnderlineResult(false, 0);
    while (pos < self.size && isBlank(lineAnalysisCh(self.text, pos))) {
      pos = (pos + 1) >>> 0;
    }
    // Pipe separator or end
    if (pos < self.size && lineAnalysisCh(self.text, pos) === ch("|")) {
      hadPipe = true;
      pos = (pos + 1) >>> 0;
      while (pos < self.size && isBlank(lineAnalysisCh(self.text, pos))) {
        pos = (pos + 1) >>> 0;
      }
      if (pos >= self.size || isNewline(lineAnalysisCh(self.text, pos))) {
        break;
      }
    } else {
      if (pos >= self.size || isNewline(lineAnalysisCh(self.text, pos))) break;
      return new TableUnderlineResult(false, 0);
    }
  }
  if (colCount === 0 || (!hadPipe && !hadColon && colCount < 2)) return new TableUnderlineResult(false, 0);
  return new TableUnderlineResult(true, colCount);
}

/**
 * Count the number of pipe-delimited columns in a table row.
 * Used to validate that header and delimiter row column counts match (GFM requirement).
 */
export function parserCountTableRowColumns(self: Pinned<Parser>, beg: u32, end: u32): u32 {
  const row = trimAsciiEnd(cut(self.text, beg, end));
  let colCount: u32 = 0;
  let pos: usize = 0;
  // Skip leading whitespace
  while (pos < row.length && isBlank(row[pos])) {
    pos++;
  }
  // Skip leading pipe
  if (pos < row.length && row[pos] === ch("|")) pos++;
  // Count cells between pipes
  let inCell: boolean = false;
  while (pos < row.length) {
    if (row[pos] === ch("|")) {
      colCount = (colCount + 1) >>> 0;
      inCell = false;
      pos++;
    } else if (row[pos] === ch("\\") && pos + 1 < row.length) {
      inCell = true;
      pos += 2;
    } else {
      if (isNewline(row[pos])) break;
      inCell = true;
      pos++;
    }
  }
  // If there's content after the last pipe (no trailing pipe), count it as a column
  if (inCell) colCount = (colCount + 1) >>> 0;
  return colCount;
}

/**
 * Where the `[^label]:` at `off` ends. The label has no white space and no
 * `[` in it.
 */
function parserFootnoteDefinitionMarkEnd(self: Pinned<Parser>, off: u32): u32 | null {
  if (parserCh(self, (off + 1) >>> 0) !== ch("^")) return null;
  const labelBeg = (off + 2) >>> 0;
  let pos: u32 = labelBeg;
  outer: for (;;) {
    const posCh = parserCh(self, pos);
    matched: {
      switch (posCh) {
        case ch("]"):
          break outer;
        case ch("["):
        case ch(" "):
        case 9:
        case 10:
        case 13:
          return null;
        case 0:
          if (pos >= self.size) return null;
          break;
        case ch("\\"): {
          const x = parserCh(self, (pos + 1) >>> 0);
          if (x === 91 || x === 92 || x === 93) {
            pos = (pos + 2) >>> 0;
            break matched;
          }
          break;
        }
      }
      pos = (pos + 1) >>> 0;
    }
    if ((pos - labelBeg) >>> 0 > MAX_LINK_LABEL_LEN) return null;
  }
  return pos > labelBeg && parserCh(self, (pos + 1) >>> 0) === ch(":") ? (pos + 2) >>> 0 : null;
}

/**
 * Whether the line that starts at `line_beg` would end a paragraph by
 * starting a container.
 */
export function parserStartsContainerInParagraph(self: Pinned<Parser>, lineBeg: u32): boolean {
  const indentation = lineIndentation(self.text, 0, lineBeg);
  const off = indentation.off;
  if (off >= self.size || parserIsHrLine(self, off)) return false;
  const mark = pinned(parserIsContainerMark(self, indentation.indent, off));
  if (!mark.isContainer) return false;
  if (mark.container.ch_ === 62 || mark.container.ch_ === 94) return true;
  const afterMark = lineIndentation(self.text, 0, mark.off).off;
  const isEmpty = afterMark >= self.size || isNewline(parserCh(self, afterMark));
  const isOrdered = mark.container.ch_ === 46 || mark.container.ch_ === 41;
  return !isEmpty && (!isOrdered || mark.container.start === 1);
}

/** Where the colons at `off` end. */
function parserDirectiveRunEnd(self: Pinned<Parser>, off: u32): u32 {
  "use inline";
  let end: u32 = off;
  while (end < self.size && lineAnalysisCh(self.text, end) === ch(":")) {
    end = (end + 1) >>> 0;
  }
  return end;
}

/** Whether the line is, from `off` on, `fence_len` colons or more and nothing else. */
export function parserEndsDirective(self: Pinned<Parser>, off: u32, fenceLen: u32): boolean {
  const runEnd = parserDirectiveRunEnd(self, off);
  const after = lineIndentation(self.text, 0, runEnd).off;
  return (runEnd - off) >>> 0 >= fenceLen && (after >= self.size || isNewline(lineAnalysisCh(self.text, after)));
}

export function parserIsContainerMark(self: Pinned<Parser>, indent: u32, off: u32): ContainerMarkResult {
  if (off >= self.size) return new ContainerMarkResult(false, Container.default(), off);
  // md4c: indent >= code_indent_offset means this is indented code, not a container
  if (indent >= self.codeIndentOffset) return new ContainerMarkResult(false, Container.default(), off);
  const c = lineAnalysisCh(self.text, off);
  // Blockquote
  // Note: off points just past '>' — the optional space and remaining
  // indent are handled by the caller via lineIndentation + the
  // whitespace adjustment logic, matching md4c's behavior.
  if (c === ch(">"))
    return new ContainerMarkResult(
      true,
      new Container(
        ch(">"),
        /* isLoose */ false,
        /* isTask */ false,
        /* taskMarkOff */ 0,
        /* start */ 0,
        indent,
        (indent + 1) >>> 0,
        /* openerIndex */ 0,
        /* markBeg */ 0,
        /* markEnd */ 0,
      ),
      (off + 1) >>> 0,
    );
  // The definition of a footnote: [^label]:
  if (c === ch("[") && self.flags.footnotes) {
    const markEnd = parserFootnoteDefinitionMarkEnd(self, off);
    if (markEnd !== null)
      return new ContainerMarkResult(
        true,
        new Container(
          ch("^"),
          /* isLoose */ false,
          /* isTask */ false,
          /* taskMarkOff */ 0,
          /* start */ 0,
          indent,
          (indent + ((markEnd - off) >>> 0)) >>> 0,
          /* openerIndex */ 0,
          /* markBeg */ 0,
          /* markEnd */ 0,
        ),
        markEnd,
      );
  }
  // `:::name`, `::: name title`, `::: {.class}`: the whole line is the mark
  if (c === ch(":") && self.flags.directives) {
    const name = parserDirectiveRunEnd(self, off);
    const fenceLen = (name - off) >>> 0;
    const name2 = lineIndentation(self.text, 0, name).off;
    const startsName =
      name2 < self.size &&
      holdsFor(
        lineAnalysisCh(self.text, name2),
        ch2 =>
          ch2 === 95 ||
          ch2 === 123 ||
          ch2 === 91 ||
          isSomeAnd(fromU32(decodeUtf8(self.text, name2).codepoint), fromU322 => isAlphanumericChar(fromU322)),
      );
    // Every line is asked about each of them, however short it is
    if (fenceLen >= 3 && startsName && self.directives.length < 32) {
      const rest = cut(self.text, name2);
      const len = indexOfAny(rest, letters("\r\n")) ?? rest.length;
      return new ContainerMarkResult(
        true,
        new Container(
          ch(":"),
          /* isLoose */ false,
          /* isTask */ false,
          /* taskMarkOff */ 0,
          /* start */ fenceLen,
          indent,
          indent,
          /* openerIndex */ 0,
          /* markBeg */ 0,
          /* markEnd */ 0,
        ),
        (name2 + (len >>> 0)) >>> 0,
      );
    }
  }
  // Unordered list: -, +, *
  // off points just past the marker (before the mandatory space).
  // The space is included in the lineIndentation computation by the caller.
  if (
    (c === ch("-") || c === ch("+") || c === ch("*")) &&
    (off + 1) >>> 0 < self.size &&
    isBlank(lineAnalysisCh(self.text, (off + 1) >>> 0))
  )
    return new ContainerMarkResult(
      true,
      new Container(
        /* ch_ */ c,
        /* isLoose */ false,
        /* isTask */ false,
        /* taskMarkOff */ 0,
        /* start */ 0,
        indent,
        (indent + 1) >>> 0,
        /* openerIndex */ 0,
        /* markBeg */ 0,
        /* markEnd */ 0,
      ),
      (off + 1) >>> 0,
    );
  // Empty unordered list item: marker followed by newline or EOF
  if (
    (c === ch("-") || c === ch("+") || c === ch("*")) &&
    ((off + 1) >>> 0 >= self.size || isNewline(lineAnalysisCh(self.text, (off + 1) >>> 0)))
  )
    return new ContainerMarkResult(
      true,
      new Container(
        /* ch_ */ c,
        /* isLoose */ false,
        /* isTask */ false,
        /* taskMarkOff */ 0,
        /* start */ 0,
        indent,
        (indent + 1) >>> 0,
        /* openerIndex */ 0,
        /* markBeg */ 0,
        /* markEnd */ 0,
      ),
      (off + 1) >>> 0,
    );
  // Ordered list: digits followed by . or )
  if (helpersIsDigit(c)) {
    let pos: u32 = off;
    let num: u32 = 0;
    while (pos < self.size && helpersIsDigit(lineAnalysisCh(self.text, pos)) && (pos - off) >>> 0 < 9) {
      num = ((Math.imul(num, 10) >>> 0) + ((lineAnalysisCh(self.text, pos) - ch("0")) & 255)) >>> 0;
      pos = (pos + 1) >>> 0;
    }
    if (pos < self.size && (lineAnalysisCh(self.text, pos) === ch(".") || lineAnalysisCh(self.text, pos) === ch(")"))) {
      const delim = lineAnalysisCh(self.text, pos);
      // Past delimiter
      pos = (pos + 1) >>> 0;
      if (pos < self.size && isBlank(lineAnalysisCh(self.text, pos))) {
        // contents_indent = indent + marker_width (digits + delimiter)
        const markWidth = (pos - off) >>> 0;
        return new ContainerMarkResult(
          true,
          new Container(
            /* ch_ */ delim,
            /* isLoose */ false,
            /* isTask */ false,
            /* taskMarkOff */ 0,
            /* start */ num,
            indent,
            (indent + markWidth) >>> 0,
            /* openerIndex */ 0,
            /* markBeg */ 0,
            /* markEnd */ 0,
          ),
          pos,
        );
      }
      // Empty list item
      if (pos >= self.size || isNewline(lineAnalysisCh(self.text, pos))) {
        const markWidth = (pos - off) >>> 0;
        return new ContainerMarkResult(
          true,
          new Container(
            /* ch_ */ delim,
            /* isLoose */ false,
            /* isTask */ false,
            /* taskMarkOff */ 0,
            /* start */ num,
            indent,
            (indent + markWidth) >>> 0,
            /* openerIndex */ 0,
            /* markBeg */ 0,
            /* markEnd */ 0,
          ),
          pos,
        );
      }
    }
  }
  return new ContainerMarkResult(false, Container.default(), off);
}
