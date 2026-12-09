"use on demand";
import { type Bytes, NOTHING, cut, kept } from "../../rust/bytes.ts";
import { orderOf } from "../../rust/core.ts";
import { isAsciiControl } from "../../rust/formatting.ts";
import { ThrownUsize } from "../../rust/lists.ts";
import { Vec, pinned, searchBy } from "../../rust/vec.ts";
import { ch, letters } from "dough";
import { containsChar } from "../bun-core/string/immutable.ts";
import { helpersIsAsciiPunctuation, isAlpha, isAlphaNum, isBlank, isWhitespace } from "./helpers.ts";
import { type Parser, Walk } from "./inlines.ts";
import { MARK_CLOSER, MARK_HIDES, MARK_OPENER, ThrownParserParserError, parserChargeRefDefOutput } from "./parser.ts";
import { MAX_LINK_LABEL_LEN, parserLookupRefDef, parserNormalizeLabel } from "./ref-defs.ts";
import { Reference, SpanDetail, SpanType, TextType } from "./types.ts";

/**
 * Maximum parenthesis nesting depth inside a bare link destination.
 * CommonMark allows implementations to impose such a limit ("at least three
 * levels of nesting should be supported"); cmark and md4c both use
 * 32. Without a cap, an unclosed destination is rescanned for every candidate
 * link, which is quadratic on inputs like `"[a](b"` repeated.
 */
const MAX_LINK_DEST_PAREN_DEPTH: u32 = 32;

/**
 * Maximum ``/`` nesting depth inside a wiki link. Bounds the forward scan
 * for the closing `]]`, which is otherwise rescanned to the end of the line
 * for every `[[` candidate (quadratic on inputs like `"[".repeat(n)` when
 * wiki links are enabled, e.g. via `Bun.markdown.ansi`).
 */
const MAX_WIKI_BRACKET_DEPTH: u32 = 32;

/**
 * A successfully parsed link/image/wikilink whose opening span has been
 * emitted. The caller renders `content[label_start..label_end]` as inline
 * content, performs `leave`, and resumes at `linkEnd`. Returning this
 * instead of recursing keeps label nesting iterative (arbitrary depth, no
 * native stack growth).
 */
export class LabelParse implements Value {
  constructor(
    readonly labelStart: usize,
    readonly labelEnd: usize,
    readonly linkEnd: usize,
    readonly leave: LabelLeave,
  ) {}
}

/**
 * Close action matching the span opened by `enter_label_span` /
 * `process_wiki_link`.
 */
export const enum LabelLeave {
  /** Inside image alt text: no span was opened. */
  AltText,
  Image,
  Link,
  Wikilink,
}

/** Result of `match_wiki_link`; the construct ends at `inner_end + 2`. */
export class WikiLinkMatch implements Value {
  constructor(
    readonly innerStart: usize,
    readonly pipePos: usize | null,
    /** Position of the first closing `]`. */
    readonly innerEnd: usize,
  ) {}
}

/** Result of `find_autolink`. */
export class Autolink implements Value {
  constructor(
    readonly endPos: usize,
    readonly isEmail: boolean,
  ) {}
}

/** Result of `scanLinkDestination`. */
export class ParsedDest implements Value {
  constructor(
    /** Raw destination, without the `<` `>` of the angle-bracket form. */
    readonly dest: Bytes,
    /** Position just past the destination (past the `>` of the angle-bracket form). */
    readonly endPos: usize,
  ) {}
}

/** CommonMark §6.3 link destination, shared by inline links, the link lookahead and reference definitions. */
export function scanLinkDestination(text: Bytes, start: usize): ParsedDest | null {
  let p: usize = start;
  if (p < text.length && text[p] === ch("<")) {
    p++;
    const destStart = p;
    while (p < text.length) {
      const c = text[p];
      switch (c) {
        case ch(">"):
          return new ParsedDest(cut(text, destStart, p), p + 1);
        case ch("<"):
        case 10:
        case 13:
          return null;
        case ch("\\"): {
          const p2 = p;
          if (p2 + 1 < text.length && helpersIsAsciiPunctuation(text[p2 + 1])) {
            p += 2;
            continue;
          }
          break;
        }
      }
      p++;
    }
    return null;
  }
  let parenDepth: u32 = 0;
  outer: while (p < text.length && !isWhitespace(text[p])) {
    const c = text[p];
    matched: {
      switch (c) {
        case ch("\\"):
          if (p + 1 < text.length && helpersIsAsciiPunctuation(text[p + 1])) {
            p += 2;
            continue;
          }
          break;
        case ch("("):
          parenDepth = (parenDepth + 1) >>> 0;
          if (parenDepth > MAX_LINK_DEST_PAREN_DEPTH) return null;
          break matched;
        case ch(")"):
          if (parenDepth === 0) break outer;
          parenDepth = (parenDepth - 1) >>> 0;
          break matched;
      }
      if (isAsciiControl(c)) return null;
    }
    p++;
  }
  if (parenDepth !== 0) return null;
  return new ParsedDest(cut(text, start, p), p);
}

/**
 * A `[` of inline content, outside of code spans, HTML tags/autolinks and
 * backslash escapes.
 */
export class Bracket implements Value {
  constructor(
    readonly open: u32,
    /** Where the `]` is that closes it. `UNMATCHED`: there is none. */
    readonly close: u32,
    /** Where the link or the image ends that it starts. 0: it starts none. */
    readonly linkEnd: u32,
    /** It is the `[` of `![`. */
    readonly isImage: boolean,
  ) {}

  withClose(value: u32): Bracket {
    "use inline";
    return new Bracket(this.open, /* close */ value, this.linkEnd, this.isImage);
  }

  withLinkEnd(value: u32): Bracket {
    "use inline";
    return new Bracket(this.open, this.close, /* linkEnd */ value, this.isImage);
  }
}

/**
 * The brackets of one inline content slice, and which of them are links,
 * found in a single pass: as in cmark, what a `[` starts is decided when its
 * `]` is reached. The backing vec is recycled through `Parser.bracketPairs`,
 * so steady-state rendering does not allocate here.
 */
export class BracketMatches implements Value {
  constructor(
    /** Ordered by `open`. */
    readonly pairs: Pinned<Vec<Bracket>>,
  ) {}

  /**
   * Of the link, or the image, that the `[` at `open` starts: where its
   * label ends, and where it ends.
   */
  link(open: usize, isImage: boolean): [usize, usize] | null {
    const key = open >>> 0;
    const index = searchBy(this.pairs.all(), x => orderOf(x.open, key));
    if (!!(index instanceof ThrownUsize)) return null;
    const it = this.pairs.room[index];
    return it.linkEnd !== 0 && it.isImage === isImage ? [it.close, it.linkEnd] : null;
  }

  /** Nothing closes the brackets that are open, of which `top` is the last. */
  static leaveOpen(pairs: Lasting<Bracket[]>, top: u32): void {
    "use inline";
    while (top !== BRACKET_MATCHES_UNMATCHED) {
      const index = top;
      top = pairs[index].close;
      pairs[index] = pairs[index].withClose(BRACKET_MATCHES_UNMATCHED);
    }
  }
}

const BRACKET_MATCHES_UNMATCHED: u32 = 0xffffffff;

/**
 * Pair the brackets of `content`, whose marks have been found, and tell
 * which of them are links, in a single pass (code spans, HTML tags,
 * autolinks and backslash escapes hide brackets). Fill `hidden` with what
 * hides them. `storage` is the recycled backing vec from
 * `Parser.bracketPairs`.
 */
export function parserComputeBracketMatches(self: Pinned<Parser>, content: Bytes, storage: Pinned<Vec<Bracket>>): BracketMatches {
  storage.length = 0;
  self.hidden.length = 0;
  // Without a '[' and a ']' there is no link.
  const hasPairs = (self.marksSeen & MARK_OPENER) !== 0 && (self.marksSeen & MARK_CLOSER) !== 0;
  if ((self.marksSeen & MARK_HIDES) === 0 && !hasPairs) return new BracketMatches(storage);
  // While an opener is still unmatched, its `close` slot holds the index
  // of the previous unmatched opener — a stack threaded through the vec
  // itself, so no separate stack allocation is needed.
  let top: u32 = BRACKET_MATCHES_UNMATCHED;
  // The openers before this index that are still unmatched have a link in
  // them: links cannot contain other links (CommonMark §6.7)
  let inactiveBelow: usize = 0;
  // Where the last backslash escape ends.
  let escapeEnd: usize = 0;
  // Of the wiki links whose label `pos` is in: where what is around the
  // label ends, and the opener that was the last before it.
  const aroundWikiLabels = pinned(new Vec<[usize, u32]>());
  // A label is content of its own.
  let end: usize = content.length;
  const walk = pinned(Walk.default());
  let pos: usize = 0;
  // Up to where `content` is taken by what comes before brackets.
  let taken: usize = 0;
  for (;;) {
    pos = self.nextMark(walk, pos);
    if (pos >= end) {
      if (aroundWikiLabels.length === 0) break;
      const [outerEnd, outerTop] = aroundWikiLabels.pop();
      BracketMatches.leaveOpen(storage.all(), top);
      pos = end + 2;
      taken = pos;
      end = outerEnd;
      top = outerTop;
      continue;
    }
    const content2 = cut(content, 0, end);
    if (content2[pos] === ch("\\")) {
      pos++;
      if (pos < content2.length && helpersIsAsciiPunctuation(content2[pos])) {
        pos++;
        escapeEnd = pos;
        taken = pos;
      }
      continue;
    }
    // Code spans, HTML tags and autolinks take precedence over brackets
    // (CommonMark §6.3)
    const hidden = self.hiddenAt(content2, pos, taken, top !== BRACKET_MATCHES_UNMATCHED);
    if (hidden !== null) {
      self.hidden.push(hidden);
      pos = hidden.end;
      taken = pos;
      continue;
    }
    const item = content2[pos];
    if (item === ch("[")) {
      const isImage = pos > 0 && content2[pos - 1] === ch("!") && escapeEnd !== pos;
      if (self.flags.wikiLinks) {
        const at = pos + 1;
        if (at < content2.length && content2[at] === ch("[")) {
          const wikiLink = parserMatchWikiLink(self, content2, pos);
          if (wikiLink !== null && !(isImage && parserIsImageAroundBrackets(self, content2, pos, wikiLink))) {
            aroundWikiLabels.push([end, top]);
            end = wikiLink.innerEnd;
            top = BRACKET_MATCHES_UNMATCHED;
            const pipe = wikiLink.pipePos;
            pos = pipe !== null ? pipe + 1 : wikiLink.innerStart;
            taken = pos;
            continue;
          }
        }
      }
      const index = storage.length;
      storage.push(new Bracket(/* open */ pos >>> 0, /* close */ top, /* linkEnd */ 0, isImage));
      top = index;
    } else if (item === ch("]") && top !== BRACKET_MATCHES_UNMATCHED) {
      const index = top;
      const storageItem = storage.room[index];
      const { open, isImage } = storageItem;
      top = storage.room[index].close;
      storage.room[index] = storage.room[index].withClose(pos >>> 0);
      if (isImage || index >= inactiveBelow) {
        const linkEnd = parserLinkEndBehind(self, content2, open, pos);
        if (linkEnd !== null) {
          storage.room[index] = storage.room[index].withLinkEnd(linkEnd >>> 0);
          if (!isImage) inactiveBelow = index;
          pos = linkEnd;
          taken = pos;
          continue;
        }
      }
    }
    pos++;
  }
  BracketMatches.leaveOpen(storage.all(), top);
  return new BracketMatches(storage);
}

/**
 * Emit the opening span for a link/image whose label is about to be
 * rendered, and return the matching close action for the caller to run
 * once the label content has been emitted.
 */
function parserEnterLabelSpan(
  self: Pinned<Parser>,
  dest: Bytes,
  title: Bytes,
  isImage: boolean,
  reference: Reference,
  bracket: usize,
): LabelLeave | ThrownParserParserError {
  // Inside image alt text: emit only text, no HTML tags
  if (self.imageNestingLevel > 0) return LabelLeave.AltText;
  if (isImage) {
    self.at(bracket - 1, bracket + 1);
    const result = self.renderer.enterSpan(
      SpanType.Img,
      new SpanDetail(
        /* href */ dest,
        title,
        /* autolink */ false,
        /* autolinkEmail */ false,
        /* permissiveAutolink */ false,
        /* autolinkWww */ false,
        reference,
      ),
    );
    if (result instanceof ThrownParserParserError) return result;
    self.imageNestingLevel = (self.imageNestingLevel + 1) >>> 0;
    return LabelLeave.Image;
  }
  self.at(bracket, bracket + 1);
  const result = self.renderer.enterSpan(
    SpanType.A,
    new SpanDetail(
      /* href */ dest,
      title,
      /* autolink */ false,
      /* autolinkEmail */ false,
      /* permissiveAutolink */ false,
      /* autolinkWww */ false,
      reference,
    ),
  );
  if (result instanceof ThrownParserParserError) return result;
  self.linkNestingLevel = (self.linkNestingLevel + 1) >>> 0;
  return LabelLeave.Link;
}

export function parserProcessLink(
  self: Pinned<Parser>,
  content: Bytes,
  start: usize,
  isImage: boolean,
  brackets: BracketMatches,
  base: usize,
): LabelParse | null | ThrownParserParserError {
  // start points at '['
  const x = brackets.link(base + start, isImage);
  const labelEnd: usize | null = x !== null ? (x[0] >= base ? x[0] - base : null) : null;
  if (labelEnd === null) return null;
  const labelEnd2: usize | null = start < labelEnd && labelEnd < content.length ? labelEnd : null;
  if (labelEnd2 === null) return null;
  const label = cut(content, start + 1, labelEnd2);
  // skip ']'
  let pos: usize = labelEnd2 + 1;
  // Inline link: [text](url "title")
  if (pos < content.length && content[pos] === ch("(")) {
    pos++;
    // Skip whitespace (including newlines from merged paragraph lines)
    while (pos < content.length && (isBlank(content[pos]) || content[pos] === 10 || content[pos] === 13)) pos++;
    const parsed = scanLinkDestination(content, pos);
    let dest: Bytes;
    if (parsed !== null) {
      pos = parsed.endPos;
      dest = parsed.dest;
    } else {
      // Not an inline link: skip the title and ')' checks, keep the reference/shortcut fallback.
      pos = content.length;
      dest = NOTHING;
    }
    // Skip whitespace (including newlines)
    const destEnd = pos;
    while (pos < content.length && (isBlank(content[pos]) || content[pos] === 10 || content[pos] === 13)) pos++;
    // Optional title, with whitespace before it
    let title = NOTHING;
    if (pos < content.length && pos > destEnd && (content[pos] === ch('"') || content[pos] === ch("'") || content[pos] === ch("("))) {
      const closeChar = content[pos] === ch("(") ? ch(")") : content[pos];
      const titleOpen = pos;
      pos++;
      const titleStart = pos;
      let titleValid: boolean = true;
      while (pos < content.length && content[pos] !== closeChar) {
        if (content[pos] === ch("\\") && pos + 1 < content.length) {
          pos += 2;
          continue;
        }
        // A ()-delimited title may not contain an unescaped '('
        if (closeChar === ch(")") && content[pos] === ch("(") && !self.flags.micromarkToTheLetter) {
          titleValid = false;
          // nested [ not allowed in ref
          break;
        }
        pos++;
      }
      if (titleValid) {
        title = cut(content, titleStart, pos);
        if (pos < content.length) {
          // skip closing quote
          pos++;
        }
      } else {
        pos = titleOpen;
      }
    }
    // Skip whitespace (including newlines)
    while (pos < content.length && (isBlank(content[pos]) || content[pos] === 10 || content[pos] === 13)) pos++;
    // Must end with ')'
    if (pos < content.length && content[pos] === ch(")")) {
      pos++;
      const leave = parserEnterLabelSpan(self, dest, title, isImage, Reference.None, base + start);
      if (leave instanceof ThrownParserParserError) return leave;
      return new LabelParse(start + 1, labelEnd2, /* linkEnd */ pos, leave);
    }
  }
  // Reference link: [text][ref] or [text][] or shortcut [text].
  // A reference label must start immediately after the closing ']'; a
  // failed inline-link parse above may have advanced `pos` onto a later
  // '[' (e.g. "[foo](bar [ref])"), which must not be read as the
  // reference (link_end_behind checks the byte after ']' too).
  pos = labelEnd2 + 1;
  if (pos < content.length && content[pos] === ch("[")) {
    pos++;
    const refStart = pos;
    while (pos < content.length && content[pos] !== ch("]")) {
      if (content[pos] === ch("[")) break;
      if (content[pos] === ch("\\") && pos + 1 < content.length) pos += 2;
      else pos++;
    }
    if (pos < content.length && content[pos] === ch("]")) {
      let refLabel: Bytes;
      let reference: Reference;
      if (pos > refStart) {
        refLabel = cut(content, refStart, pos);
        reference = Reference.Full;
      } else {
        refLabel = label;
        reference = Reference.Collapsed;
      }
      pos++;
      const refDef = parserLookupRefDef(self, refLabel);
      if (refDef !== null) {
        // Clone the owned dest/title so the &self borrow from
        // lookup_ref_def is dropped before &mut self calls.
        const dest = kept(refDef.dest);
        const title = kept(refDef.title);
        if (!parserChargeRefDefOutput(self, dest.length, title.length)) return null;
        const leave = parserEnterLabelSpan(self, dest, title, isImage, reference, base + start);
        if (leave instanceof ThrownParserParserError) return leave;
        return new LabelParse(start + 1, labelEnd2, /* linkEnd */ pos, leave);
      }
    }
  }
  // Shortcut reference link: [text] (no following [)
  // Per CommonMark spec, shortcut refs must NOT be followed by [
  // Note: if followed by ( and inline link parsing failed above, still try shortcut
  const charAfterLabel = labelEnd2 + 1 < content.length ? content[labelEnd2 + 1] : 0;
  if (charAfterLabel !== ch("[")) {
    const refDef = parserLookupRefDef(self, label);
    if (refDef !== null) {
      // Clone the owned dest/title so the &self borrow from
      // lookup_ref_def is dropped before &mut self calls.
      const dest = kept(refDef.dest);
      const title = kept(refDef.title);
      if (!parserChargeRefDefOutput(self, dest.length, title.length)) return null;
      const leave = parserEnterLabelSpan(self, dest, title, isImage, Reference.Shortcut, base + start);
      if (leave instanceof ThrownParserParserError) return leave;
      return new LabelParse(start + 1, labelEnd2, /* linkEnd */ labelEnd2 + 1, leave);
    }
  }
  return null;
}

/**
 * Where the link or the image ends whose label is between the `[` at
 * `start` and the `]` at `labelEnd`, if what is behind the label makes it
 * one.
 */
function parserLinkEndBehind(self: Pinned<Parser>, content: Bytes, start: usize, labelEnd: usize): usize | null {
  // skip ]
  const pos = labelEnd + 1;
  if (pos >= content.length) {
    // Shortcut reference check
    const innerLabel = cut(content, start + 1, labelEnd);
    return parserLookupRefDef(self, innerLabel) !== null ? labelEnd + 1 : null;
  }
  // Inline link: ](...)
  if (content[pos] === ch("(")) {
    let p: usize = pos + 1;
    // Skip whitespace
    while (p < content.length && (isBlank(content[p]) || content[p] === 10 || content[p] === 13)) p++;
    // Must agree with process_link, or emphasis collection desyncs from rendering.
    const parsed = scanLinkDestination(content, p);
    p = parsed !== null ? parsed.endPos : content.length;
    // Skip whitespace
    const destEnd = p;
    while (p < content.length && (isBlank(content[p]) || content[p] === 10 || content[p] === 13)) p++;
    // Optional title, with whitespace before it
    if (p < content.length && p > destEnd && (content[p] === ch('"') || content[p] === ch("'") || content[p] === ch("("))) {
      const closeCh = content[p] === ch("(") ? ch(")") : content[p];
      const titleOpen = p;
      p++;
      let titleValid: boolean = true;
      while (p < content.length && content[p] !== closeCh) {
        if (content[p] === ch("\\") && p + 1 < content.length) {
          p += 2;
          continue;
        }
        // A ()-delimited title may not contain an unescaped '('
        if (closeCh === ch(")") && content[p] === ch("(") && !self.flags.micromarkToTheLetter) {
          titleValid = false;
          break;
        }
        p++;
      }
      if (titleValid) {
        if (p < content.length) p++;
      } else {
        p = titleOpen;
      }
    }
    // Skip whitespace
    while (p < content.length && (isBlank(content[p]) || content[p] === 10 || content[p] === 13)) p++;
    if (p < content.length && content[p] === ch(")")) return p + 1;
  }
  // Reference link: ][...]
  if (content[pos] === ch("[")) {
    let p: usize = pos + 1;
    while (p < content.length && content[p] !== ch("]")) {
      if (content[p] === ch("[")) break;
      if (content[p] === ch("\\") && p + 1 < content.length) p += 2;
      else p++;
    }
    if (p < content.length && content[p] === ch("]")) {
      const refLabel = p > pos + 1 ? cut(content, pos + 1, p) : cut(content, start + 1, labelEnd);
      if (parserLookupRefDef(self, refLabel) !== null) return p + 1;
    }
  }
  // Shortcut reference: like process_link, a shortcut must not be
  // followed by '[' (the lookahead and the parser must agree on what
  // is a link)
  const at = labelEnd + 1;
  if (!(at < content.length && content[at] === ch("["))) {
    const innerLabel = cut(content, start + 1, labelEnd);
    if (parserLookupRefDef(self, innerLabel) !== null) return labelEnd + 1;
  }
  return null;
}

/** `![[a]](b)` is an image. Whether the `[` at `open` is closed as one by the second `]` of `wikiLink`, which starts there. */
function parserIsImageAroundBrackets(self: Pinned<Parser>, content: Bytes, open: usize, wikiLink: WikiLinkMatch): boolean {
  let pos: usize = wikiLink.innerStart;
  let depth: u32 = 0;
  let taken: usize = pos;
  while (pos < wikiLink.innerEnd) {
    if (content[pos] === ch("\\")) {
      pos++;
      if (pos < content.length && helpersIsAsciiPunctuation(content[pos])) {
        pos++;
        taken = pos;
      }
      continue;
    }
    const hidden = self.hiddenAt(content, pos, taken, true);
    if (hidden !== null) {
      pos = hidden.end;
      taken = pos;
      continue;
    }
    switch (content[pos]) {
      case ch("["):
        depth = (depth + 1) >>> 0;
        break;
      case ch("]"):
        if (depth === 0) return false;
        depth = (depth - 1) >>> 0;
        break;
    }
    pos++;
  }
  return pos === wikiLink.innerEnd && depth === 0 && parserLinkEndBehind(self, content, open, wikiLink.innerEnd + 1) !== null;
}

/**
 * Lookahead-only match of `[[destination]]` / `[[destination|label]]`,
 * shared by rendering and emphasis collection so they agree.
 */
export function parserMatchWikiLink(self: Pinned<Parser>, content: Bytes, start: usize): WikiLinkMatch | null {
  // start points at first '[', next char is also '['
  let pos: usize = start + 2;
  // Find closing ']]', checking for constraints
  const innerStart = pos;
  let pipePos: usize | null = null;
  let bracketDepth: u32 = 0;
  while (pos < content.length) {
    if (content[pos] === 10 || content[pos] === 13) return null;
    if (content[pos] === ch("[")) {
      bracketDepth = (bracketDepth + 1) >>> 0;
      if (bracketDepth > MAX_WIKI_BRACKET_DEPTH) return null;
    } else if (content[pos] === ch("]")) {
      if (bracketDepth > 0) {
        bracketDepth = (bracketDepth - 1) >>> 0;
      } else {
        if (pos + 1 < content.length && content[pos + 1] === ch("]")) break;
        // Single ] without matching [, not a valid close
        return null;
      }
    } else if (content[pos] === ch("|") && pipePos === null && bracketDepth === 0) {
      pipePos = pos;
    }
    pos++;
  }
  // Must end with ]]
  if (pos >= content.length || content[pos] !== ch("]")) return null;
  // Target must not exceed 100 characters
  const targetEnd = pipePos ?? pos;
  if (targetEnd - innerStart > 100) return null;
  return new WikiLinkMatch(innerStart, pipePos, pos);
}

/** Process wiki link: [[destination]] or [[destination|label]] */
export function parserProcessWikiLink(
  self: Pinned<Parser>,
  content: Bytes,
  start: usize,
  base: usize,
): LabelParse | null | ThrownParserParserError {
  const m = parserMatchWikiLink(self, content, start);
  if (m === null) return null;
  const target = cut(content, m.innerStart, m.pipePos ?? m.innerEnd);
  // Render the wikilink
  self.at(base + start, base + start + 2);
  const result = self.renderer.enterSpan(
    SpanType.Wikilink,
    new SpanDetail(
      /* href */ target,
      /* title */ NOTHING,
      /* autolink */ false,
      /* autolinkEmail */ false,
      /* permissiveAutolink */ false,
      /* autolinkWww */ false,
      Reference.None,
    ),
  );
  if (result instanceof ThrownParserParserError) return result;
  const pp = m.pipePos;
  const labelStart = pp !== null ? pp + 1 : m.innerStart;
  // skip both ']'
  return new LabelParse(labelStart, /* labelEnd */ m.innerEnd, /* linkEnd */ m.innerEnd + 2, LabelLeave.Wikilink);
}

export function parserFindAutolink(self: Pinned<Parser>, content: Bytes, start: usize): Autolink | null {
  if (start + 1 >= content.length) return null;
  const pos = start + 1;
  // Check for URI autolink: scheme://...
  if (isAlpha(content[pos])) {
    let schemeEnd: usize = pos;
    while (
      schemeEnd < content.length &&
      (isAlphaNum(content[schemeEnd]) || content[schemeEnd] === ch("+") || content[schemeEnd] === ch("-") || content[schemeEnd] === ch("."))
    ) {
      schemeEnd++;
    }
    const schemeLen = schemeEnd - pos;
    if (schemeLen >= 2 && schemeLen <= 32 && schemeEnd < content.length && content[schemeEnd] === ch(":")) {
      // URI autolink
      let uriEnd: usize = schemeEnd + 1;
      while (
        uriEnd < content.length &&
        content[uriEnd] !== ch(">") &&
        content[uriEnd] !== ch("<") &&
        ((content[uriEnd] > ch(" ") && content[uriEnd] !== 127) || content[uriEnd] === 0)
      ) {
        // A space or an ASCII control character ends the URI. NUL doesn't, because it stands for U+FFFD.
        uriEnd++;
      }
      if (uriEnd < content.length && content[uriEnd] === ch(">")) return new Autolink(uriEnd + 1, false);
    }
  }
  // Check for email autolink
  let emailPos: usize = pos;
  // username part
  while (emailPos < content.length && (isAlphaNum(content[emailPos]) || containsChar(letters(".!#$%&'*+/=?^_`{|}~-"), content[emailPos]))) {
    emailPos++;
  }
  if (emailPos < content.length && content[emailPos] === ch("@") && emailPos > pos) {
    emailPos++;
    // domain part: labels separated by '.', each 1-63 chars, alphanumeric or
    // hyphen, which is neither the first nor the last of them
    let labelLen: u32 = 0;
    let validDomain: boolean = true;
    while (emailPos < content.length && (isAlphaNum(content[emailPos]) || content[emailPos] === ch(".") || content[emailPos] === ch("-"))) {
      if (content[emailPos] === ch(".")) {
        if (labelLen === 0 || content[emailPos - 1] === ch("-")) {
          validDomain = false;
          break;
        }
        labelLen = 0;
      } else {
        if (labelLen === 0 && content[emailPos] === ch("-")) {
          validDomain = false;
          break;
        }
        labelLen = (labelLen + 1) >>> 0;
        if (labelLen > 63) {
          validDomain = false;
          break;
        }
      }
      emailPos++;
    }
    if (validDomain && emailPos < content.length && content[emailPos] === ch(">") && labelLen > 0 && isAlphaNum(content[emailPos - 1]))
      return new Autolink(emailPos + 1, true);
  }
  return null;
}

export function parserRenderAutolink(self: Pinned<Parser>, url: Bytes, isEmail: boolean, beg: usize): true | ThrownParserParserError {
  self.at(beg, beg + 1);
  const result = self.renderer.enterSpan(
    SpanType.A,
    new SpanDetail(
      /* href */ url,
      /* title */ NOTHING,
      /* autolink */ true,
      /* autolinkEmail */ isEmail,
      /* permissiveAutolink */ false,
      /* autolinkWww */ false,
      Reference.None,
    ),
  );
  if (result instanceof ThrownParserParserError) return result;
  self.at(beg + 1, beg + 1 + url.length);
  const emitText = self.emitText(TextType.Normal, url);
  if (emitText instanceof ThrownParserParserError) return emitText;
  self.at(beg + 1 + url.length, beg + 2 + url.length);
  return self.renderer.leaveSpan(SpanType.A);
}

/** Where the `[^label]` at `pos` ends, if a footnote of that name is defined. */
export function parserFootnoteReferenceEnd(self: Pinned<Parser>, content: Bytes, pos: usize): usize | null {
  const at = pos + 1;
  if (!(at < content.length && content[at] === ch("^"))) return null;
  const labelBeg = pos + 2;
  let end: usize = labelBeg;
  outer: for (;;) {
    const at = end;
    if (at >= content.length) return null;
    const item = content[at];
    matched: {
      switch (item) {
        case ch("]"):
          break outer;
        case ch("["):
        case ch(" "):
        case 9:
        case 10:
        case 13:
          return null;
        case ch("\\"): {
          const at = end + 1;
          if (at < content.length && (content[at] === 91 || content[at] === 92 || content[at] === 93)) {
            end += 2;
            break matched;
          }
          break;
        }
      }
      end++;
    }
    if (end - labelBeg > MAX_LINK_LABEL_LEN) return null;
  }
  const label = pinned(parserNormalizeLabel(self, cut(content, labelBeg, end)));
  return label.length !== 0 && self.footnoteLabels.contains(label.bytes()) ? end + 1 : null;
}

export function parserRenderFootnoteReference(self: Pinned<Parser>, label: Bytes, beg: usize): true | ThrownParserParserError {
  if (self.imageNestingLevel > 0) return true;
  self.at(beg, beg + 2);
  const result = self.renderer.enterSpan(
    SpanType.A,
    new SpanDetail(
      /* href */ label,
      /* title */ NOTHING,
      /* autolink */ false,
      /* autolinkEmail */ false,
      /* permissiveAutolink */ false,
      /* autolinkWww */ false,
      Reference.Footnote,
    ),
  );
  if (result instanceof ThrownParserParserError) return result;
  self.at(beg + 2 + label.length, beg + 3 + label.length);
  return self.renderer.leaveSpan(SpanType.A);
}
