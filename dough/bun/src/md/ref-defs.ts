"use on demand";
import { Buf, zeros } from "../../rust/buf.ts";
import { type Bytes, NOTHING, cut, kept, lower } from "../../rust/bytes.ts";
import { pinned } from "../../rust/vec.ts";
import { ch, subarray } from "dough";
import { decodeUtf8, encodeUtf8 } from "./helpers.ts";
import type { Parser } from "./inlines.ts";
import { type ParsedDest, scanLinkDestination } from "./links.ts";
import { parserCh } from "./parser.ts";
import { BLOCK_CONTAINER_CLOSER, BLOCK_CONTAINER_OPENER, BLOCK_REF_DEF_ONLY, BlockType, Definition } from "./types.ts";
import { caseFold } from "./unicode.ts";

/**
 * Maximum raw length of a link label (CommonMark: "a link label can have at
 * most 999 characters inside the square brackets").
 */
export const MAX_LINK_LABEL_LEN: usize = 999;

export class RefDef implements Value {
  constructor(
    readonly dest: Bytes,
    readonly title: Bytes,
  ) {}
}

export class ParsedRefDef implements Value {
  constructor(
    readonly endPos: usize,
    readonly label: Bytes,
    readonly dest: Bytes,
    readonly title: Bytes,
  ) {}
}

class ParsedTitle implements Value {
  constructor(
    readonly title: Bytes,
    readonly endPos: usize,
  ) {}
}

/**
 * Normalize a link label for comparison: collapse whitespace runs to single space,
 * strip leading/trailing whitespace, case-fold.
 */
export function parserNormalizeLabel(self: Pinned<Parser>, raw: Bytes): Buf {
  // Collapse whitespace and apply Unicode case folding (per CommonMark §6.7)
  const result = pinned(new Buf());
  // skip leading whitespace
  let inWs: boolean = true;
  let i: usize = 0;
  while (i < raw.length) {
    const c = raw[i];
    switch (c) {
      case ch(" "):
      case 9:
      case 10:
      case 13:
        if (!inWs && result.length !== 0) {
          result.push(ch(" "));
          inWs = true;
        }
        i++;
        continue;
    }
    if (c >= 128) {
      // Multi-byte UTF-8: decode, case fold, re-encode
      const decoded = decodeUtf8(raw, i);
      const fold = pinned(caseFold(decoded.codepoint));
      let j: u8 = 0;
      while (j < fold.nCodepoints) {
        const buf = zeros(4);
        const len = encodeUtf8(fold.codepoints[j], buf);
        if (len > 0) result.add(cut(buf, 0, len));
        j = (j + 1) & 255;
      }
      inWs = false;
      i += decoded.len;
      continue;
    }
    // ASCII: simple toLower
    result.push(lower(c));
    inWs = false;
    i++;
  }
  // Strip trailing space
  if (result.length !== 0 && result.room[result.length - 1] === ch(" ")) result.truncate(result.length - 1);
  return result.moved();
}

/** Look up a reference definition by label (case-insensitive, whitespace-normalized). */
export function parserLookupRefDef(self: Pinned<Parser>, rawLabel: Bytes): RefDef | null {
  if (rawLabel.length === 0 || self.refDefs.length === 0) return null;
  // Labels longer than the spec cap can never match a stored definition
  // (parse_ref_def enforces the same limit), so skip normalizing them.
  if (rawLabel.length > MAX_LINK_LABEL_LEN) return null;
  const normalized = pinned(parserNormalizeLabel(self, rawLabel));
  // whitespace-only labels are invalid
  if (normalized.length === 0) return null;
  const idx = self.refDefLabels.map.getIndex(normalized.bytes());
  if (idx === null) return null;
  return idx < self.refDefs.length ? self.refDefs.room[idx] : null;
}

/**
 * Try to parse a link reference definition from merged paragraph text at position `pos`.
 * Returns the end position and the parsed ref def, or None if not a valid ref def.
 */
export function parserParseRefDef(self: Pinned<Parser>, text: Bytes, pos: usize): ParsedRefDef | null {
  let p: usize = pos;
  // Must start with [
  if (p >= text.length || text[p] !== ch("[")) return null;
  p++;
  // Parse label: content up to ], no unescaped [ or ]
  const labelStart = p;
  let labelLen: usize = 0;
  while (p < text.length && text[p] !== ch("]")) {
    if (text[p] === ch("[")) return null;
    if (text[p] === ch("\\") && p + 1 < text.length) {
      p += 2;
      labelLen += 2;
    } else {
      p++;
      labelLen++;
    }
    if (labelLen > MAX_LINK_LABEL_LEN) return null;
  }
  if (p >= text.length) return null;
  const label = cut(text, labelStart, p);
  if (label.length === 0) return null;
  p++;
  // Must be followed by :
  if (p >= text.length || text[p] !== ch(":")) return null;
  p++;
  // Skip optional whitespace including up to one newline
  p = parserSkipRefDefWhitespace(self, text, p);
  // Parse destination
  const destResult = parserParseRefDefDest(self, text, p);
  if (destResult === null) return null;
  p = destResult.endPos;
  const dest = destResult.dest;
  // Save position before trying title (may need to backtrack)
  const posAfterDest = p;
  // Skip optional whitespace including up to one newline
  const pBeforeTitleWs = p;
  p = parserSkipRefDefWhitespace(self, text, p);
  let hadNewlineBeforeTitle: boolean;
  block: {
    let i: usize = pBeforeTitleWs;
    while (i < p) {
      if (text[i] === 10) {
        hadNewlineBeforeTitle = true;
        break block;
      }
      i++;
    }
    hadNewlineBeforeTitle = false;
    break block;
  }
  // Parse optional title
  let title: Bytes = NOTHING;
  if (p < text.length && (text[p] === ch('"') || text[p] === ch("'") || text[p] === ch("("))) {
    // Check that there was actual whitespace between dest and title
    const hadWhitespaceBeforeTitle = p > posAfterDest;
    if (hadWhitespaceBeforeTitle) {
      const titleResult = parserParseRefDefTitle(self, text, p);
      if (titleResult !== null) {
        // Title must be followed by optional whitespace then end of line or end of text
        let afterTitle: usize = titleResult.endPos;
        while (afterTitle < text.length && (text[afterTitle] === ch(" ") || text[afterTitle] === 9)) afterTitle++;
        if (afterTitle >= text.length || text[afterTitle] === 10) {
          title = titleResult.title;
          p = afterTitle;
          if (p < text.length && text[p] === 10) p++;
          return new ParsedRefDef(/* endPos */ p, label, dest, title);
        }
        // Title present but not followed by end of line — if title was on same line as dest, invalid
        // If title was on new line, treat as no title (title line is separate paragraph content)
        if (!hadNewlineBeforeTitle) {
          // no nested [
          // label too long
          // no closing ]
          // empty label
          // title on same line as dest but not at end of line
          return null;
        }
      } else if (!hadNewlineBeforeTitle) {
        // Invalid title syntax
        return null;
      }
    }
  }
  // No title: backtrack to right after destination and check for end-of-line
  p = posAfterDest;
  while (p < text.length && (text[p] === ch(" ") || text[p] === 9)) {
    // skip ]
    p++;
  }
  if (p < text.length && text[p] !== 10) return null;
  if (p < text.length && text[p] === 10) p++;
  return new ParsedRefDef(/* endPos */ p, label, dest, title);
}

function parserSkipRefDefWhitespace(self: Pinned<Parser>, text: Bytes, start: usize): usize {
  let p: usize = start;
  while (p < text.length && (text[p] === ch(" ") || text[p] === 9)) p++;
  if (p < text.length && text[p] === 10) {
    p++;
    while (p < text.length && (text[p] === ch(" ") || text[p] === 9)) p++;
  }
  return p;
}

function parserParseRefDefDest(self: Pinned<Parser>, text: Bytes, start: usize): ParsedDest | null {
  "use inline";
  const parsed = scanLinkDestination(text, start);
  if (parsed === null) return null;
  // A reference definition needs a destination: only `<>` may be empty.
  if (parsed.endPos === start) return null;
  return parsed;
}

function parserParseRefDefTitle(self: Pinned<Parser>, text: Bytes, start: usize): ParsedTitle | null {
  let p: usize = start;
  if (p >= text.length) return null;
  const openChar = text[p];
  let closeChar: u8;
  if (openChar === ch('"') || openChar === ch("'")) {
    closeChar = openChar;
  } else if (openChar === ch("(")) {
    closeChar = ch(")");
  } else {
    // no closing quote/paren
    return null;
  }
  p++;
  const titleStart = p;
  while (p < text.length && text[p] !== closeChar) {
    if (text[p] === ch("\\") && p + 1 < text.length) {
      p += 2;
    } else {
      // For () titles, nested ( is not allowed
      if (openChar === ch("(") && text[p] === ch("(") && !self.flags.micromarkToTheLetter) return null;
      p++;
    }
  }
  if (p >= text.length) return null;
  const title = cut(text, titleStart, p);
  // skip close
  p++;
  return new ParsedTitle(title, p);
}

export function parserBuildRefDefHashtable(self: Pinned<Parser>): void {
  const blocks = pinned(self.blocks.taken());
  const blockLines = pinned(self.blockLines.taken());
  let rest = blockLines.all();
  const all = blocks.all();
  for (let i = 0; i < all.length; i++) {
    const at = all[i].nLines;
    const lhs = subarray(rest, 0, at);
    const lhs2 = subarray(rest, at);
    rest = lhs2;
    // Only process paragraph blocks (not container openers/closers)
    if (all[i].blockType !== BlockType.P || (all[i].flags & BLOCK_CONTAINER_OPENER) !== 0 || (all[i].flags & BLOCK_CONTAINER_CLOSER) !== 0)
      continue;
    // A reference definition starts with `[`
    if (lhs.length === 0 || parserCh(self, lhs[0].beg) !== ch("[")) continue;
    // Merge lines into buffer to parse ref defs
    self.buffer.length = 0;
    for (const vline of lhs) {
      if (vline.beg > vline.end || vline.end > self.size) continue;
      if (self.buffer.length !== 0) self.buffer.push(10);
      self.buffer.add(cut(self.text, vline.beg, vline.end));
    }
    // Move the merged buffer out of self so parse_ref_def/normalize_label
    // can borrow &self/&mut self.
    const merged = pinned(self.buffer.taken());
    let pos: usize = 0;
    let linesConsumed: u32 = 0;
    // Try to parse consecutive ref defs from the start
    while (pos < merged.length) {
      const result = parserParseRefDef(self, merged.bytes(), pos);
      if (result === null) break;
      // Normalize and store the ref def (first definition wins)
      const normLabel = pinned(parserNormalizeLabel(self, result.label));
      // whitespace-only labels are invalid
      if (normLabel.length === 0) break;
      const label = normLabel.bytes();
      if (!self.refDefLabels.contains(label)) {
        self.refDefLabels.insert(label);
        // Dupe dest and title since they point into self.buffer which gets reused
        const destDupe = kept(result.dest);
        const titleDupe = kept(result.title);
        self.refDefs.push(new RefDef(destDupe, titleDupe));
      }
      // Count how many newlines were consumed to track lines
      let newlines: u32 = 0;
      const to = result.endPos;
      for (let i2 = pos; i2 < to; i2++) {
        const mc = merged.room[i2];
        if (mc === 10) newlines = (newlines + 1) >>> 0;
      }
      // If end_pos is at the end and last char wasn't \n, that's still a consumed line
      if (result.endPos >= merged.length && (result.endPos === pos || merged.room[result.endPos - 1] !== 10))
        newlines = (newlines + 1) >>> 0;
      if (self.track) {
        const first = linesConsumed < lhs.length ? lhs[linesConsumed] : null;
        const at2 = Math.max(((linesConsumed + newlines) >>> 0) - 1, 0);
        const last = at2 < lhs.length ? lhs[at2] : null;
        if (first !== null && last !== null)
          self.renderer.ptr.definition(
            new Definition(
              first.beg,
              last.end,
              result.label,
              result.dest,
              result.title,
              subarray(lhs, linesConsumed, (linesConsumed + newlines) >>> 0),
            ),
          );
      }
      linesConsumed = (linesConsumed + newlines) >>> 0;
      pos = result.endPos;
    }
    // Restore buffer for reuse on next iteration.
    self.buffer.become(merged);
    // Update the block: mark consumed lines
    if (linesConsumed >= lhs.length) {
      // Entire paragraph is ref defs — flag to skip during rendering
      all[i] = all[i].withFlags((all[i].flags | BLOCK_REF_DEF_ONLY) >>> 0);
    } else {
      // Mark consumed lines as invalid (beg > end triggers skip in processLeafBlock)
      for (let i2 = 0; i2 < linesConsumed; i2++) {
        lhs[i2] = lhs[i2].withBeg(1);
        lhs[i2] = lhs[i2].withEnd(0);
      }
    }
  }
  self.blocks.become(blocks);
  self.blockLines.become(blockLines);
}
