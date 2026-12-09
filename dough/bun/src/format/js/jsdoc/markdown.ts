"use on demand";
"use among threads";
import { Buf, concat, stripPrefix, stripSuffix, trimAsciiEnd } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, cut, endsWithText, isAsciiBlank, isAsciiDigit, startsWithText } from "../../../../rust/bytes.ts";
import { isSomeAnd, orderOf } from "../../../../rust/core.ts";
import { positionFrom } from "../../../../rust/lists.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { bitOf, ch, letters, subarray } from "dough";
import { type SplitIterator, contains, immutableCountChar, indexOf, indexOfCharUsize, split } from "../../../bun-core/string/immutable.ts";
import { elementLengthUtf8IntoUtf16 } from "../../../bun-core/string/immutable/unicode.ts";
import {
  isAllUnicodeWhitespace,
  trimUnicodeWhitespace,
  trimUnicodeWhitespaceStart,
} from "../../../bun-core/string/immutable/whitespace.ts";
import { formatEmbeddedJs, formatEmbeddedLanguage, isJsTsLang } from "./embedded.ts";
import { LineBuffer } from "./line-buffer.ts";
import { ListMarkerKind, listMarker } from "./markers.ts";
import { appendTrailingDot, capitalizeFirst } from "./normalize.ts";
import { parseIndex, pushNumber, pushSpaces, trimStartMatches } from "./text.ts";
import { formatTableBlock, wrapParagraph, wrapPlainParagraphs } from "./wrap.ts";
import { Kind, type Node, ReferenceType, type Str, Tree } from "../../markdown/ast.ts";
import { parsePlain } from "../../markdown/index.ts";
import { type FormatOptions, LineWrappingStyle } from "../../options.ts";
import type { Stack } from "../../stack.ts";
import { firstChar } from "../../text.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";

/** True if `text` contains anything other than paragraphs of plain text. */
function needsMarkdownParsing(text: Bytes): boolean {
  // A hard line break.
  if (contains(text, letters("  \n"))) return true;
  const len = text.length;
  for (let i = 0; i < text.length; i++) {
    const byte = text[i];
    const isLineStart = i === 0 || text[i - 1] === 10;
    matched: {
      switch (byte) {
        case ch("~"):
        case ch("\\"):
        case ch("<"):
          return true;
        case ch("*"):
        case ch("_"): {
          const at = i + 1;
          const next = at < text.length ? text[at] : ch(" ");
          const prev = i > 0 ? text[i - 1] : ch(" ");
          // With spaces on both sides it's a multiplication sign, unless it starts a line, where it can start a
          // list item.
          if (
            !isAsciiBlank(next) ||
            !isAsciiBlank(prev) ||
            (byte === ch("*") &&
              isLineStart &&
              isSomeAnd(listMarker(cut(text, i)), listMarker2 => listMarker2.kind === ListMarkerKind.Unordered))
          )
            return true;
          break matched;
        }
        case ch("["): {
          const at = i + 1;
          if (at < text.length && text[at] === ch("^")) return true;
          // `[text](url)` or `[text][ref]` on one line.
          let hasContent: boolean = false;
          const from = i + 1;
          for (let i2 = from; i2 < text.length; i2++) {
            const byte = text[i2];
            if (byte === 10) break;
            if (byte === ch("]")) {
              if (hasContent) {
                const at = i2 + 1;
                if (at < text.length && (text[at] === 40 || text[at] === 91)) return true;
              }
              break;
            }
            hasContent ||= !isAsciiBlank(byte);
          }
          break matched;
        }
        case ch(" "):
        case ch("#"):
        case ch(">"):
        case ch("-"):
        case ch("0"):
        case ch("1"):
        case ch("2"):
        case ch("3"):
        case ch("4"):
        case ch("5"):
        case ch("6"):
        case ch("7"):
        case ch("8"):
        case ch("9"):
        case ch("|"):
        case ch("+"):
          if (isLineStart) {
            // True after an empty line or at the start of the text. Only there can an indented code block start, or
            // a list that starts at a number other than 1.
            const isBlockStart = i === 0 || (i >= 2 && text[i - 2] === 10) || (i >= 3 && text[i - 2] === ch(" ") && text[i - 3] === 10);
            let count = 0;
            for (let i2 = i; i2 < text.length; i2++) {
              const byte = text[i2];
              if (byte !== ch(" ")) break;
              count++;
            }
            if (count >= 4 && isBlockStart) return true;
            const start = i + count;
            if (start < text.length && (text[start] === ch("#") || text[start] === ch(">"))) return true;
            if (start < text.length && text[start] >= ch("0") && text[start] <= ch("9")) {
              const marker = listMarker(cut(text, start));
              if (marker !== null && marker.kind === ListMarkerKind.LegacyOrdered) return true;
              if (marker !== null && marker.kind === ListMarkerKind.Ordered) {
                const startsAtOne = marker.startsAtOne;
                if (isBlockStart || startsAtOne) return true;
              }
            } else if (start < text.length && text[start] === ch("|")) {
              // A table row starts and ends with a pipe.
              const index = indexOfCharUsize(cut(text, start), 10);
              const lineEnd = index !== null ? start + index : len;
              const line = trimAsciiEnd(cut(text, start + 1, lineEnd));
              if (endsWithText(line, "|")) return true;
            } else if (start < text.length && (text[start] === ch("-") || text[start] === ch("+") || text[start] === ch("*"))) {
              const marker = listMarker(cut(text, start));
              if (marker !== null && marker.kind === ListMarkerKind.Unordered) return true;
            }
            break matched;
          }
          break;
        case ch("`"):
          if (startsWithText(cut(text, i), "```")) return true;
          break;
      }
    }
  }
  return false;
}

/** Prefix of the placeholder that replaces a `{@link ...}` while the text is parsed. It looks like a word. */
const PLACEHOLDER_PREFIX: Bytes = bytesOf("\u0002JDLNK");

/**
 * Rewrites `text` line by line. `change` appends a line's replacement and returns true, or returns false to keep the
 * line.
 */
function mapLines(text: Bytes, change: (a: usize, b: Bytes, c: Pinned<Buf>) => boolean): Cow<Bytes, Pinned<Buf>> {
  const result = pinned(new Buf(text.length));
  let hasChanged: boolean = false;
  const hasLastLineBreak = endsWithText(text, "\n");
  const count = text.length === 0 ? 0 : immutableCountChar(text, 10) + bitOf(!hasLastLineBreak);
  const iterator = split(text, letters("\n"));
  let count2 = 0;
  let count3 = 0;
  let count4 = 0;
  while (count4 < count) {
    const iteratorLine = iterator.next();
    if (iteratorLine === null) break;
    count4++;
    const i = count3++;
    const x = i + 1 < count || hasLastLineBreak;
    const i2 = count2++;
    const line = x ? (stripSuffix(iteratorLine, "\r") ?? iteratorLine) : iteratorLine;
    if (i2 > 0) result.push(10);
    if (change(i2, line, result)) hasChanged = true;
    else result.add(line);
  }
  if (hasChanged) return { kind: CowKind.Owned, value: result };
  return { kind: CowKind.Borrowed, value: text };
}

/** `1- foo` becomes `1. foo`. */
function normalizeLegacyOrderedListMarkers(text: Bytes): Cow<Bytes, Pinned<Buf>> {
  return mapLines(text, (given, line, out) => {
    const trimmed = trimUnicodeWhitespaceStart(line);
    let count = 0;
    for (const item of trimmed) {
      if (!isAsciiDigit(item)) break;
      count++;
    }
    if (count === 0 || count >= 5 || !(count < trimmed.length && trimmed[count] === ch("-"))) return false;
    const at = count + 1;
    if (!(at < trimmed.length && (trimmed[at] === 32 || trimmed[at] === 9 || trimmed[at] === 124))) return false;
    const rest = trimUnicodeWhitespaceStart(cut(trimmed, count + 1));
    if (rest.length === 0) return false;
    out.add(cut(line, 0, line.length - trimmed.length + count));
    out.addShort(0x202en, 2);
    out.add(rest);
    return true;
  });
}

/** `* ` at the start of a line becomes `- `, which can't be emphasis. */
function convertStarListMarkers(text: Bytes): Cow<Bytes, Pinned<Buf>> {
  if (!contains(text, letters("* "))) return { kind: CowKind.Borrowed, value: text };
  return mapLines(text, (given, line, out) => {
    const trimmed = trimUnicodeWhitespaceStart(line);
    const afterStar = stripPrefix(trimmed, "* ");
    if (afterStar === null) return false;
    out.add(cut(line, 0, line.length - trimmed.length));
    out.addShort(0x202dn, 2);
    out.add(afterStar);
    return true;
  });
}

/** Replaces each `{@link ...}` with a placeholder of the same length. Also returns the links that were replaced. */
function protectJsdocLinks(text: Bytes): [Cow<Bytes, Pinned<Buf>>, Pinned<Vec<Bytes>>] {
  if (!contains(text, letters("{@"))) return [{ kind: CowKind.Borrowed, value: text }, new Vec<Bytes>()];
  const out = pinned(new Buf(text.length));
  const placeholders = pinned(new Vec<Bytes>());
  const len = text.length;
  let i: usize = 0;
  while (i < len) {
    if (!startsWithText(cut(text, i), "{@")) {
      out.push(text[i]);
      i++;
      continue;
    }
    const start = i;
    let depth: i32 = 1;
    i += 2;
    while (i < len && depth > 0) {
      const c = text[i];
      if (c === ch("{")) depth = (depth + 1) | 0;
      else if (c === ch("}")) depth = (depth - 1) | 0;
      i++;
    }
    for (;;) {
      let holds: boolean = i < len;
      if (holds) {
        switch (text[i]) {
          case 46:
          case 44:
          case 59:
          case 58:
          case 33:
          case 63:
            holds = true;
            break;
          default:
            holds = false;
        }
      }
      if (!holds) break;
      i++;
    }
    const placeholderStart = out.length;
    out.add(PLACEHOLDER_PREFIX);
    pushNumber(out, placeholders.length);
    out.resize(Math.max(out.length, placeholderStart + i - start), 1);
    placeholders.push(cut(text, start, i));
  }
  return [{ kind: CowKind.Owned, value: out }, placeholders];
}

function restorePlaceholders(text: Pinned<Buf>, placeholders: Lasting<Bytes[]>): Buf {
  if (placeholders.length === 0 || !contains(text.bytes(), PLACEHOLDER_PREFIX)) return text.moved();
  const result = pinned(new Buf(text.length));
  let rest = text.bytes();
  for (;;) {
    const at = indexOf(rest, PLACEHOLDER_PREFIX);
    if (at === null) break;
    const after = cut(rest, at + PLACEHOLDER_PREFIX.length);
    let count = 0;
    for (const item of after) {
      if (!isAsciiDigit(item)) break;
      count++;
    }
    const index = parseIndex(cut(after, 0, count));
    const original = index !== null && count > 0 ? (index < placeholders.length ? placeholders[index] : null) : null;
    if (original !== null) {
      result.add(cut(rest, 0, at));
      result.add(original);
      let count2 = 0;
      for (let i = count; i < after.length; i++) {
        if (after[i] !== 1) break;
        count2++;
      }
      rest = cut(after, count + count2);
    } else {
      result.add(cut(rest, 0, at + 1));
      rest = cut(rest, at + 1);
    }
  }
  result.add(rest);
  return result.moved();
}

/** Prettier's `getMinNotPresentContinuousCount`, for backticks. */
function minNotPresentBacktickRun(text: Bytes): usize {
  const present = pinned(new Vec<boolean>());
  let current: usize = 0;
  const all = " ";
  {
    for (const byte of text) {
      if (byte === ch("`")) {
        current++;
      } else if (current > 0) {
        if (present.length <= current) present.resize(current + 1, false);
        present.room[current] = true;
        current = 0;
      }
    }
    for (let i = 0; i < 1; i++) {
      const byte = all.charCodeAt(i);
      if (byte === ch("`")) {
        current++;
      } else if (current > 0) {
        if (present.length <= current) present.resize(current + 1, false);
        present.room[current] = true;
        current = 0;
      }
    }
  }
  const presentAll = present.all();
  const position = positionFrom(1, presentAll.length, i => !presentAll[i]);
  return position !== null ? position + 1 : Math.max(present.length, 1);
}

class Serializer implements Value {
  constructor(
    public tree: Pinned<Tree>,
    /** The text that was parsed. */
    readonly source: Bytes,
    readonly maxWidth: usize,
    readonly capitalize: boolean,
    readonly descriptionWithDot: boolean,
    readonly preferCodeFences: boolean,
    readonly isBalanced: boolean,
    readonly formatOptions: Pinned<FormatOptions>,
    readonly stack: Pinned<Stack>,
  ) {}

  node(this: Pinned<Serializer>, id: u32): Pinned<Node> | null {
    return this.tree.get(id);
  }

  str(this: Pinned<Serializer>, string_: Str): Bytes {
    return this.tree.str(this.source, string_);
  }

  collectChildren(this: Pinned<Serializer>, id: u32, out: Pinned<Buf>, insideLink: boolean): void {
    if (!this.stack.hasRoom()) return;
    const iterator = pinned(this.tree.children(id));
    for (let child: u32 | null = iterator.iteratorNext(); child !== null; child = iterator.iteratorNext()) {
      this.collectInline(child, out, insideLink);
    }
  }

  inlineTextOfChildren(this: Pinned<Serializer>, id: u32): Buf {
    "use inline";
    const out = pinned(new Buf());
    this.collectChildren(id, out, false);
    return out.moved();
  }

  /** `](url "title")` */
  pushDestination(this: Pinned<Serializer>, node: Pinned<Node>, out: Pinned<Buf>): void {
    out.addShort(0x285dn, 2);
    out.add(this.str(node.value));
    if (!node.second.isNull()) {
      out.addShort(0x2220n, 2);
      out.add(this.str(node.second));
      out.push(ch('"'));
    }
    out.push(ch(")"));
  }

  /** `][label]` */
  pushReference(this: Pinned<Serializer>, node: Pinned<Node>, out: Pinned<Buf>): void {
    out.push(ch("]"));
    if (node.referenceType === ReferenceType.Collapsed) {
      out.addShort(0x5d5bn, 2);
      return;
    }
    out.push(ch("["));
    out.add(this.str(node.value.isNull() ? node.identifier : node.value));
    out.push(ch("]"));
  }

  /** Appends inline content in its printed form. */
  collectInline(this: Pinned<Serializer>, id: u32, out: Pinned<Buf>, insideLink: boolean): void {
    const node = this.node(id);
    if (node === null) return;
    switch (node.kind) {
      case Kind.Text:
      case Kind.Html:
        out.add(this.str(node.value));
        return;
      case Kind.Emphasis:
        out.push(ch("_"));
        this.collectChildren(id, out, insideLink);
        out.push(ch("_"));
        return;
      case Kind.Strong:
        out.addShort(0x2a2an, 2);
        this.collectChildren(id, out, insideLink);
        out.addShort(0x2a2an, 2);
        return;
      case Kind.Delete:
        out.addShort(0x7e7en, 2);
        this.collectChildren(id, out, insideLink);
        out.addShort(0x7e7en, 2);
        return;
      case Kind.InlineCode: {
        const text = this.str(node.value);
        const delimiterLen = minNotPresentBacktickRun(text);
        let needsPadding: boolean = startsWithText(text, "`") || endsWithText(text, "`");
        if (!needsPadding) {
          const byte = text.length > 0 ? text[0] : null;
          const it =
            byte !== null &&
            (byte === 32 || byte === 10) &&
            isSomeAnd(text.length > 0 ? text[text.length - 1] : null, byte => byte === 32 || byte === 10);
          needsPadding = it && text.some(x => !(x === 32 || x === 10));
        }
        out.resize(out.length + delimiterLen, ch("`"));
        if (needsPadding) out.push(ch(" "));
        out.add(text);
        if (needsPadding) out.push(ch(" "));
        out.resize(out.length + delimiterLen, ch("`"));
        return;
      }
      case Kind.Link:
        if (insideLink) {
          // A link in the text of a link.
          this.collectChildren(id, out, true);
          return;
        }
        out.push(ch("["));
        this.collectChildren(id, out, true);
        this.pushDestination(node, out);
        return;
      case Kind.LinkReference:
        out.push(ch("["));
        this.collectChildren(id, out, insideLink);
        this.pushReference(node, out);
        return;
      case Kind.Image:
        out.addShort(0x5b21n, 2);
        out.add(this.str(node.third));
        this.pushDestination(node, out);
        return;
      case Kind.ImageReference:
        out.addShort(0x5b21n, 2);
        out.add(this.str(node.third));
        this.pushReference(node, out);
        return;
      case Kind.Break:
        out.push(ch(" "));
        return;
      case Kind.FootnoteReference:
        out.addShort(0x5e5bn, 2);
        out.add(this.str(node.identifier));
        out.push(ch("]"));
        return;
      default:
        // For anything else, just the text inside it.
        this.collectChildren(id, out, insideLink);
        return;
    }
  }

  /** Pushes the lines of an already wrapped paragraph. */
  pushParagraphLines(this: Pinned<Serializer>, paragraph: Bytes, indent: usize, lines: Pinned<LineBuffer>): void {
    const count = immutableCountChar(paragraph, 10) + 1;
    const iterator = split(paragraph, letters("\n"));
    let count2 = 0;
    for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
      const i = count2++;
      let line2: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Borrowed, value: line } as Cow<Bytes, Pinned<Buf>>;
      if (indent === 0 && this.capitalize && i === 0) {
        const cow = capitalizeFirst(cowDeref_U8s(line2));
        const buf: Pinned<Buf> = cow.kind === CowKind.Borrowed ? Buf.of(cow.value) : cow.value;
        line2 = { kind: CowKind.Owned, value: buf } as Cow<Bytes, Pinned<Buf>>;
      }
      if (this.descriptionWithDot && i + 1 === count && !(indent > 0 && cowDeref_U8s(line2).length === 0)) {
        const trailingDot = appendTrailingDot(cowDeref_U8s(line2));
        const buf: Pinned<Buf> = trailingDot.kind === CowKind.Borrowed ? Buf.of(trailingDot.value) : trailingDot.value;
        line2 = { kind: CowKind.Owned, value: buf } as Cow<Bytes, Pinned<Buf>>;
      }
      const out = lines.beginLine();
      if (cowDeref_U8s(line2).length !== 0) pushSpaces(out, indent);
      out.add(cowDeref_U8s(line2));
    }
  }

  wrapAndPush(this: Pinned<Serializer>, text: Bytes, indent: usize, firstLineOffset: usize, lines: Pinned<LineBuffer>): void {
    "use inline";
    const paragraph = pinned(LineBuffer.new());
    wrapParagraph(text, Math.max(this.maxWidth - indent, 0), firstLineOffset, 0, paragraph);
    this.pushParagraphLines(paragraph.buf.bytes(), indent, lines);
  }

  /** Writes the children of `id`, with empty lines between blocks. */
  serializeChildren(this: Pinned<Serializer>, id: u32, indent: usize, firstParagraphOffset: usize, lines: Pinned<LineBuffer>): void {
    const iterator = pinned(this.tree.children(id));
    const children = pinned(new Vec<u32>());
    for (let next: u32 | null = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) children.push(next);
    let i: usize = 0;
    while (i < children.length) {
      // The parser treats a `<div>` in a sentence as the start of an HTML block. A run of paragraphs and such
      // HTML is really one paragraph.
      const index = i;
      const kind = index < children.length ? this.tree.kind(children.room[index]) : null;
      if (kind !== null && (kind === Kind.Paragraph || kind === Kind.Html)) {
        let hasHtml: boolean = (i < children.length ? this.tree.kind(children.room[i]) : null) === Kind.Html;
        let runEnd: usize = i + 1;
        for (;;) {
          const kind = runEnd < children.length ? this.tree.kind(children.room[runEnd]) : null;
          if (!(kind !== null && kind === Kind.Paragraph)) {
            done3: {
              if (kind !== null && kind === Kind.Html) {
                const node = this.node(children.room[runEnd]);
                if (node !== null && isInlineHtml(this.str(node.value))) {
                  hasHtml = true;
                  break done3;
                }
              }
              break;
            }
          }
          runEnd++;
        }
        if (hasHtml && runEnd - i > 1) {
          if (i > 0 && !lines.lastIsEmpty()) lines.pushEmpty();
          const merged = pinned(new Buf());
          for (let i2 = i; i2 < runEnd; i2++) {
            const child = children.room[i2];
            if (merged.length !== 0 && !endsWithText(merged.bytes(), " ")) merged.push(ch(" "));
            const html = this.node(child);
            if (html !== null && html.kind === Kind.Html) merged.add(trimUnicodeWhitespace(this.str(html.value)));
            else merged.add(trimUnicodeWhitespace(this.inlineTextOfChildren(child).bytes()));
          }
          this.wrapAndPush(merged.bytes(), indent, i === 0 ? firstParagraphOffset : 0, lines);
          i = runEnd;
          continue;
        }
      }
      if (i > 0) {
        const kind = i < children.length ? this.tree.kind(children.room[i]) : null;
        if (kind !== null && isBlockKind(kind) && !lines.lastIsEmpty()) lines.pushEmpty();
      }
      this.serializeNode(children.room[i], indent, i === 0 ? firstParagraphOffset : 0, lines);
      i++;
    }
  }

  serializeNode(this: Pinned<Serializer>, id: u32, indent: usize, firstParagraphOffset: usize, lines: Pinned<LineBuffer>): void {
    if (!this.stack.hasRoom()) return;
    const node = this.node(id);
    if (node === null) return;
    switch (node.kind) {
      case Kind.Root:
        this.serializeChildren(id, indent, 0, lines);
        return;
      case Kind.Paragraph:
        this.serializeParagraph(id, node, indent, firstParagraphOffset, lines);
        return;
      case Kind.Heading: {
        if (!lines.isEmpty() && !lines.lastIsEmpty()) lines.pushEmpty();
        const text = pinned(this.inlineTextOfChildren(id));
        const out = lines.beginLine();
        out.resize(out.length + node.number, ch("#"));
        out.push(ch(" "));
        out.add(text.bytes());
        return;
      }
      case Kind.List:
        this.serializeList(id, node, indent, lines);
        // Items are written with their list. A thematic break is dropped.
        return;
      case Kind.ListItem:
      case Kind.ThematicBreak:
        return;
      case Kind.Code:
        this.serializeCode(node, lines);
        return;
      case Kind.Blockquote: {
        const iterator = pinned(this.tree.children(id));
        let count = 0;
        for (let child: u32 | null = iterator.iteratorNext(); child !== null; child = iterator.iteratorNext()) {
          const i = count++;
          if (i > 0) lines.pushEmpty();
          const inner = pinned(LineBuffer.new());
          this.serializeNode(child, 0, 0, inner);
          const iterator2 = split(inner.buf.bytes(), letters("\n"));
          for (let line = iterator2.iteratorNext(); line !== null; line = iterator2.iteratorNext()) {
            const out = lines.beginLine();
            out.add(line.length === 0 ? letters(">") : letters("> "));
            out.add(line);
          }
        }
        return;
      }
      case Kind.Definition: {
        const out = lines.beginLine();
        out.push(ch("["));
        out.add(this.str(node.third.isNull() ? node.identifier : node.third));
        out.addShort(0x203a5dn, 3);
        out.add(this.str(node.value));
        return;
      }
      case Kind.Html: {
        const self_ = this.str(node.value);
        const hasLastLineBreak = endsWithText(self_, "\n");
        const count = self_.length === 0 ? 0 : immutableCountChar(self_, 10) + bitOf(!hasLastLineBreak);
        const iterator = split(self_, letters("\n"));
        let count2 = 0;
        let count3 = 0;
        while (count3 < count) {
          const iteratorLine = iterator.iteratorNext();
          if (iteratorLine === null) break;
          count3++;
          const i = count2++;
          const line = i + 1 < count || hasLastLineBreak ? (stripSuffix(iteratorLine, "\r") ?? iteratorLine) : iteratorLine;
          lines.push(line);
        }
        return;
      }
      default: {
        const text = pinned(new Buf());
        this.collectInline(id, text, false);
        if (text.length !== 0) {
          lines.pushBuf(text);
          return;
        }
        return;
      }
    }
  }

  serializeParagraph(
    this: Pinned<Serializer>,
    id: u32,
    node: Pinned<Node>,
    indent: usize,
    firstLineOffset: usize,
    lines: Pinned<LineBuffer>,
  ): void {
    const raw = node.start <= node.end && node.end <= this.source.length ? cut(this.source, node.start, node.end) : NOTHING;
    if (this.serializePipePrefixedParagraph(raw, indent, lines)) return;
    // Each part that ends with a hard line break gets its own line.
    const iterator = pinned(this.tree.children(id));
    let found: boolean = false;
    for (let next: u32 | null = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (this.tree.kind(next) === Kind.Break) {
        found = true;
        break;
      }
    }
    if (found) {
      const segment = pinned(new Buf());
      const iterator = pinned(this.tree.children(id));
      for (let child: u32 | null = iterator.iteratorNext(); child !== null; child = iterator.iteratorNext()) {
        if (this.tree.kind(child) !== Kind.Break) {
          this.collectInline(child, segment, false);
          continue;
        }
        const x = indent === 0 && this.capitalize && lines.isEmpty();
        let text: Pinned<Buf>;
        if (x) {
          const cow = capitalizeFirst(trimUnicodeWhitespace(segment.bytes()));
          const buf: Pinned<Buf> = cow.kind === CowKind.Borrowed ? Buf.of(cow.value) : cow.value;
          text = buf;
        } else {
          text = Buf.of(trimUnicodeWhitespace(segment.bytes()));
        }
        const out = lines.beginLine();
        pushSpaces(out, indent);
        out.add(text.bytes());
        out.push(ch("\\"));
        segment.length = 0;
      }
      if (!isAllUnicodeWhitespace(segment.bytes())) {
        const out = lines.beginLine();
        pushSpaces(out, indent);
        out.add(trimUnicodeWhitespace(segment.bytes()));
      }
      return;
    }
    if (this.isBalanced) {
      const effectiveWidth = Math.max(this.maxWidth - indent, 0);
      const hasLastLineBreak = endsWithText(raw, "\n");
      const count = raw.length === 0 ? 0 : immutableCountChar(raw, 10) + bitOf(!hasLastLineBreak);
      const iterator = split(raw, letters("\n"));
      const originalLines = pinned(new Vec<Bytes>());
      let count2 = 0;
      let count3 = 0;
      while (count3 < count) {
        const line = iterator.iteratorNext();
        if (line === null) break;
        count3++;
        const i = count2++;
        const bytes = trimUnicodeWhitespace(i + 1 < count || hasLastLineBreak ? (stripSuffix(line, "\r") ?? line) : line);
        if (bytes.length === 0) continue;
        originalLines.push(bytes);
      }
      if (originalLines.length > 1 && originalLines.all().every(x => elementLengthUtf8IntoUtf16(x) <= effectiveWidth)) {
        const bytess = originalLines.all();
        for (let index = 0; index < bytess.length; index++) {
          const line = bytess[index];
          let line2: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Borrowed, value: line } as Cow<Bytes, Pinned<Buf>>;
          if (index === 0 && this.capitalize) {
            const cow = capitalizeFirst(cowDeref_U8s(line2));
            const buf: Pinned<Buf> = cow.kind === CowKind.Borrowed ? Buf.of(cow.value) : cow.value;
            line2 = { kind: CowKind.Owned, value: buf } as Cow<Bytes, Pinned<Buf>>;
          }
          if (index + 1 === originalLines.length && this.descriptionWithDot) {
            const trailingDot = appendTrailingDot(cowDeref_U8s(line2));
            const buf: Pinned<Buf> = trailingDot.kind === CowKind.Borrowed ? Buf.of(trailingDot.value) : trailingDot.value;
            line2 = { kind: CowKind.Owned, value: buf } as Cow<Bytes, Pinned<Buf>>;
          }
          const out = lines.beginLine();
          pushSpaces(out, indent);
          out.add(cowDeref_U8s(line2));
        }
        return;
      }
    }
    this.wrapAndPush(this.inlineTextOfChildren(id).bytes(), indent, firstLineOffset, lines);
  }

  /**
   * Writes a paragraph that contains table rows but wasn't parsed as a table. Returns false without writing anything
   * if `raw` isn't such a paragraph.
   */
  serializePipePrefixedParagraph(this: Pinned<Serializer>, raw: Bytes, indent: usize, lines: Pinned<LineBuffer>): boolean {
    const hasLastLineBreak = endsWithText(raw, "\n");
    const count = raw.length === 0 ? 0 : immutableCountChar(raw, 10) + bitOf(!hasLastLineBreak);
    const iterator = split(raw, letters("\n"));
    const rawLines = pinned(new Vec<Bytes>());
    let count2 = 0;
    let count3 = 0;
    while (count3 < count) {
      const line = iterator.iteratorNext();
      if (line === null) break;
      count3++;
      const i = count2++;
      rawLines.push(i + 1 < count || hasLastLineBreak ? (stripSuffix(line, "\r") ?? line) : line);
    }
    if (
      !rawLines.all().some(x => {
        const trimmed = trimUnicodeWhitespaceStart(x);
        return startsWithText(trimmed, "|") && endsWithText(trimmed, "|") && trimmed.length > 2;
      })
    ) {
      return false;
    }
    let index: usize = 0;
    let emittedSegment: boolean = false;
    for (;;) {
      for (;;) {
        if (!(index < rawLines.length && isAllUnicodeWhitespace(rawLines.room[index]))) break;
        index++;
      }
      if (index >= rawLines.length) return true;
      const first = rawLines.room[index];
      if (emittedSegment && !lines.lastIsEmpty()) lines.pushEmpty();
      const trimmed = trimUnicodeWhitespaceStart(first);
      const isTable = startsWithText(trimmed, "|") && endsWithText(trimmed, "|") && trimmed.length > 2;
      const start = index;
      for (;;) {
        if (index >= rawLines.length) break;
        const trimmed = trimUnicodeWhitespaceStart(rawLines.room[index]);
        if ((startsWithText(trimmed, "|") && endsWithText(trimmed, "|") && trimmed.length > 2) !== isTable) break;
        index++;
      }
      const segment = subarray(rawLines.room, start, index);
      if (isTable) {
        for (const line of formatTableBlock(segment).all()) {
          const out = lines.beginLine();
          if (line.length !== 0) pushSpaces(out, indent);
          out.add(line.bytes());
        }
      } else {
        const parts = pinned(new Vec<Bytes>());
        for (const item of segment) {
          const rest = trimUnicodeWhitespace(item);
          if (rest.length === 0) continue;
          parts.push(rest);
        }
        if (parts.length === 0) continue;
        const paragraph = pinned(LineBuffer.new());
        const buf = pinned(new Buf());
        let isFirst = true;
        for (const part of parts.all()) {
          if (!isFirst) buf.push(ch(" "));
          isFirst = false;
          buf.add(part);
        }
        wrapParagraph(buf.bytes(), Math.max(this.maxWidth - indent, 0), 0, 0, paragraph);
        const iterator = split(paragraph.buf.bytes(), letters("\n"));
        let count = 0;
        for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
          const i = count++;
          const out = lines.beginLine();
          pushSpaces(out, indent);
          if (indent === 0 && this.capitalize && i === 0) out.add(cowDeref_U8s(capitalizeFirst(line)));
          else out.add(line);
        }
      }
      emittedSegment = true;
    }
  }

  serializeList(this: Pinned<Serializer>, id: u32, list: Pinned<Node>, indent: usize, lines: Pinned<LineBuffer>): void {
    let counter: usize = list.ordered ? list.number : 1;
    const iterator = pinned(this.tree.children(id));
    for (let item: u32 | null = iterator.iteratorNext(); item !== null; item = iterator.iteratorNext()) {
      if (this.tree.kind(item) !== Kind.ListItem) continue;
      const marker = pinned(Buf.ofText("- "));
      if (list.ordered) {
        marker.length = 0;
        pushNumber(marker, counter);
        marker.addShort(0x202en, 2);
        counter++;
      }
      const markerWidth = marker.length;
      const children = pinned(this.tree.children(item));
      let count = 0;
      for (let child: u32 | null = children.iteratorNext(); child !== null; child = children.iteratorNext()) {
        const i = count++;
        const kind = this.tree.kind(child);
        if (i === 0) {
          const iterator = split(this.serializeNodeForListItem(child, markerWidth, true).bytes(), letters("\n"));
          let count = 0;
          for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
            const i2 = count++;
            const out = lines.beginLine();
            if (i2 === 0) {
              pushSpaces(out, indent);
              out.add(marker.bytes());
              if (this.capitalize) out.add(cowDeref_U8s(capitalizeFirst(line)));
              else out.add(line);
            } else if (line.length !== 0) {
              pushSpaces(out, indent);
              out.add(line);
            }
          }
          continue;
        }
        if (kind !== null && isBlockKind(kind) && !lines.lastIsEmpty()) lines.pushEmpty();
        if (kind !== null && kind === Kind.Definition) {
          this.serializeNode(child, 0, 0, lines);
        } else if (kind !== null && kind === Kind.List) {
          // A nested list lines up under the item's content.
          const nestedIndent = indent + markerWidth + (indent === 0 ? 0 : markerWidth);
          this.serializeNode(child, nestedIndent, 0, lines);
        } else {
          const iterator = split(this.serializeNodeForListItem(child, markerWidth, false).bytes(), letters("\n"));
          for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
            const out = lines.beginLine();
            if (line.length !== 0) {
              pushSpaces(out, indent + markerWidth);
              out.add(line);
            }
          }
        }
      }
    }
  }

  /**
   * Formats a child of a list item. In the first paragraph, every line but the first is indented by the marker's
   * width.
   */
  serializeNodeForListItem(this: Pinned<Serializer>, id: u32, markerWidth: usize, isFirstChild: boolean): Buf {
    const buffer = pinned(LineBuffer.new());
    const kind = this.tree.kind(id);
    if (kind !== null && kind === Kind.Paragraph) {
      const continuationIndent = isFirstChild ? markerWidth : 0;
      wrapParagraph(this.inlineTextOfChildren(id).bytes(), this.maxWidth, 0, continuationIndent, buffer);
    } else {
      this.serializeNode(id, 0, 0, buffer);
    }
    return buffer.buf.moved();
  }

  serializeCode(this: Pinned<Serializer>, code: Pinned<Node>, lines: Pinned<LineBuffer>): void {
    if (!lines.isEmpty() && !lines.lastIsEmpty()) lines.pushEmpty();
    const value = this.str(code.value);
    const lang = !code.second.isNull() ? this.str(code.second) : null;
    const width = Math.max(this.maxWidth - 4, 0);
    const buf =
      lang !== null && !isJsTsLang(lang)
        ? formatEmbeddedLanguage(lang, value, width, this.formatOptions)
        : formatEmbeddedJs(value, width, this.formatOptions);
    const formatted: Cow<Bytes, Pinned<Buf>> = buf !== null ? { kind: CowKind.Owned, value: buf } : { kind: CowKind.Borrowed, value };
    if ((lang !== null && lang.length !== 0) || this.preferCodeFences) {
      lines.pushBuf(concat(letters("```"), lang ?? NOTHING));
      const self_: Bytes = cowDeref_U8s(formatted);
      const hasLastLineBreak = endsWithText(self_, "\n");
      const count = self_.length === 0 ? 0 : immutableCountChar(self_, 10) + bitOf(!hasLastLineBreak);
      const iterator: Pinned<SplitIterator> = split(self_, letters("\n"));
      let count2 = 0;
      let count3 = 0;
      while (count3 < count) {
        const iteratorLine: Bytes | null = iterator.iteratorNext();
        if (iteratorLine === null) break;
        count3++;
        const i = count2++;
        const line: Bytes = i + 1 < count || hasLastLineBreak ? (stripSuffix(iteratorLine, "\r") ?? iteratorLine) : iteratorLine;
        lines.push(line);
      }
      lines.push(letters("```"));
      return;
    }
    // Without a language it's indented by exactly four spaces.
    const self_ = cowDeref_U8s(formatted);
    const hasLastLineBreak = endsWithText(self_, "\n");
    const count = self_.length === 0 ? 0 : immutableCountChar(self_, 10) + bitOf(!hasLastLineBreak);
    const iterator = split(self_, letters("\n"));
    let best: usize | null = null;
    let top: usize | null = null;
    let count2 = 0;
    let count3 = 0;
    while (count3 < count) {
      const line = iterator.iteratorNext();
      if (line === null) break;
      count3++;
      const i = count2++;
      const line2 = i + 1 < count || hasLastLineBreak ? (stripSuffix(line, "\r") ?? line) : line;
      if (isAllUnicodeWhitespace(line2)) continue;
      const item = line2.length - trimUnicodeWhitespaceStart(line2).length;
      if (top === null || orderOf(item, top) < 0) {
        best = item;
        top = item;
      }
    }
    const minIndent = best ?? 0;
    const bytes = cowDeref_U8s(formatted);
    const hasLastLineBreak2 = endsWithText(bytes, "\n");
    const count4 = bytes.length === 0 ? 0 : immutableCountChar(bytes, 10) + bitOf(!hasLastLineBreak2);
    const iterator2 = split(bytes, letters("\n"));
    let count5 = 0;
    let count6 = 0;
    while (count6 < count4) {
      const line2 = iterator2.iteratorNext();
      if (line2 === null) break;
      count6++;
      const i = count5++;
      const line = i + 1 < count4 || hasLastLineBreak2 ? (stripSuffix(line2, "\r") ?? line2) : line2;
      const out = lines.beginLine();
      if (line.length !== 0) {
        out.addShort(0x20202020n, 4);
        out.add(minIndent <= line.length ? cut(line, minIndent) : line);
      }
    }
  }
}

/** True if `html` starts with a tag that has a name. */
function isInlineHtml(html: Bytes): boolean {
  const rest = stripPrefix(trimUnicodeWhitespace(html), "<");
  if (rest === null) return false;
  const tagEnd = indexOfCharUsize(rest, ch(">"));
  if (tagEnd === null) return false;
  const name = trimStartMatches(cut(rest, 0, tagEnd), c => c === ch("/"));
  const char = firstChar(name);
  return char !== null && !isAsciiBlank(char[0]) && char[0] !== ch("/");
}

function isBlockKind(kind: Kind): boolean {
  switch (kind) {
    case Kind.Paragraph:
    case Kind.Heading:
    case Kind.List:
    case Kind.Code:
    case Kind.Blockquote:
    case Kind.ThematicBreak:
    case Kind.Definition:
    case Kind.Html:
      return true;
    default:
      return false;
  }
}

/** Wraps `text` into lines of at most `maxWidth` columns. The first line gets `tagStringLength` fewer. */
export function formatDescription(
  text: Bytes,
  maxWidth: usize,
  tagStringLength: usize,
  capitalize: boolean,
  formatOptions: Pinned<FormatOptions>,
  stack: Pinned<Stack>,
): Buf {
  if (isAllUnicodeWhitespace(text)) return new Buf();
  const jsdocOptions = formatOptions.jsdoc;
  const descriptionWithDot = jsdocOptions !== null && jsdocOptions.descriptionWithDot;
  const isBalanced = jsdocOptions !== null && jsdocOptions.lineWrappingStyle === LineWrappingStyle.Balance;
  if (tagStringLength === 0 && !needsMarkdownParsing(text)) {
    const result = pinned(wrapPlainParagraphs(text, maxWidth, isBalanced));
    if (!capitalize && !descriptionWithDot) return result.moved();
    // Capitalize the first word of each paragraph and add the dot to its last line.
    const out = pinned(new Buf(result.length + 1));
    const iterator = split(result.bytes(), letters("\n"));
    const all = pinned(new Vec<Bytes>());
    for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) all.push(line);
    let iter = all.all();
    let atParagraphStart: boolean = true;
    let isFirst: boolean = true;
    for (;;) {
      const left = iter;
      if (left.length > 0) iter = subarray(left, 1);
      if (left.length === 0) break;
      const line = left[0];
      const old = isFirst;
      isFirst = false;
      if (!old) out.push(10);
      const isLastInParagraph = iter.length === 0 || iter[0].length === 0;
      let line2: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Borrowed, value: line } as Cow<Bytes, Pinned<Buf>>;
      if (capitalize && atParagraphStart) {
        const cow = capitalizeFirst(cowDeref_U8s(line2));
        const buf: Pinned<Buf> = cow.kind === CowKind.Borrowed ? Buf.of(cow.value) : cow.value;
        line2 = { kind: CowKind.Owned, value: buf } as Cow<Bytes, Pinned<Buf>>;
      }
      atParagraphStart = cowDeref_U8s(line2).length === 0;
      if (descriptionWithDot && isLastInParagraph) {
        const trailingDot = appendTrailingDot(cowDeref_U8s(line2));
        const buf: Pinned<Buf> = trailingDot.kind === CowKind.Borrowed ? Buf.of(trailingDot.value) : trailingDot.value;
        line2 = { kind: CowKind.Owned, value: buf } as Cow<Bytes, Pinned<Buf>>;
      }
      out.add(cowDeref_U8s(line2));
    }
    return out.moved();
  }
  const text2 = normalizeLegacyOrderedListMarkers(text);
  const text3 = convertStarListMarkers(cowDeref_U8s(text2));
  const [protected_, placeholders] = protectJsdocLinks(cowDeref_U8s(text3));
  const tree = pinned(Tree.default());
  const root = parsePlain(cowDeref_U8s(protected_), tree);
  if (root === null) {
    const self_ = cowDeref_U8s(text3);
    const hasLastLineBreak = endsWithText(self_, "\n");
    const count = self_.length === 0 ? 0 : immutableCountChar(self_, 10) + bitOf(!hasLastLineBreak);
    const iterator = split(self_, letters("\n"));
    const buf = pinned(new Buf());
    let count2 = 0;
    let count3 = 0;
    let count4 = 0;
    while (count4 < count) {
      const line = iterator.iteratorNext();
      if (line === null) break;
      count4++;
      const i = count3++;
      const x = i + 1 < count || hasLastLineBreak;
      const i2 = count2++;
      const part = trimUnicodeWhitespace(x ? (stripSuffix(line, "\r") ?? line) : line);
      if (i2 > 0) buf.push(ch("\n"));
      buf.add(part);
    }
    return buf.moved();
  }
  const serializer = pinned(
    new Serializer(
      tree,
      /* source */ cowDeref_U8s(protected_),
      maxWidth,
      capitalize,
      descriptionWithDot,
      jsdocOptions !== null && jsdocOptions.preferCodeFences,
      isBalanced,
      formatOptions,
      stack,
    ),
  );
  const lines = pinned(LineBuffer.new());
  serializer.serializeChildren(root, 0, tagStringLength, lines);
  return restorePlaceholders(lines.buf, placeholders.all());
}
