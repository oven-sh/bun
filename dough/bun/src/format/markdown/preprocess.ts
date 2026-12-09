"use on demand";
"use among threads";
import { Buf, stripPrefix, trimAsciiEnd, trimAsciiStart, twoBytes } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiDigit, startsWithText } from "../../../rust/bytes.ts";
import { holdsFor } from "../../../rust/core.ts";
import { eqIgnoreAsciiCase, isAsciiCode } from "../../../rust/formatting.ts";
import { isAscii } from "../../../rust/highway.ts";
import { isAsciiPunctuation } from "../../../rust/rare.ts";
import { Vec, pinned, reversePart, vecOf } from "../../../rust/vec.ts";
import { addressOfBytes, bitOf, ch, letters, u64, wrapU64 } from "dough";
import { contains, containsChar, indexOfAny, indexOfCharUsize, split } from "../../bun-core/string/immutable.ts";
import { trimJsWhitespaceStart } from "../../bun-core/string/immutable/whitespace.ts";
import type { StackCheck } from "../../bun-core/util.ts";
import { Kind, NONE, STR_EMPTY, Str, type Tree } from "./ast.ts";
import { Printer } from "./printer.ts";
import { hasHtmlComment } from "./spans.ts";
import { isIn } from "./strings.ts";
import { CJK, HANGUL, PUNCTUATION, VARIATION_SELECTORS } from "./unicode-tables.ts";
import { firstChar, lastChar } from "../text.ts";
import { isSafeToRecurse } from "../../model/core/util.ts";

export const enum TokenKind {
  /** `""`, between two words with nothing between them in the text. */
  NoSpace,
  Space,
  Newline,
  NonCjk,
  CjLetter,
  KLetter,
  CjkPunctuation,
}

/** A word, or the whitespace between two words. */
export class Token implements Value {
  constructor(
    readonly kind: TokenKind,
    readonly value: Str,
    readonly hasLeadingPunctuation: boolean,
    readonly hasTrailingPunctuation: boolean,
  ) {}

  static whitespace(kind: TokenKind): Token {
    return new Token(kind, /* value */ STR_EMPTY, /* hasLeadingPunctuation */ false, /* hasTrailingPunctuation */ false);
  }

  isWord(): boolean {
    "use inline";
    return !this.isWhitespace();
  }

  isWhitespace(): boolean {
    "use inline";
    const kind = this.kind;
    if (kind === TokenKind.NoSpace || kind === TokenKind.Space || kind === TokenKind.Newline) return true;
    return false;
  }

  isCj(): boolean {
    "use inline";
    const kind = this.kind;
    if (kind === TokenKind.CjLetter || kind === TokenKind.CjkPunctuation) return true;
    return false;
  }
}

/** Prettier's `PUNCTUATION_REGEXP` */
export function isPunctuation(c: u32): boolean {
  "use inline";
  if (isAsciiCode(c)) return isAsciiPunctuation(c);
  return isIn(PUNCTUATION, c);
}

/** The same for one UTF-16 code unit: half of a surrogate pair isn't punctuation. */
export function isPunctuationUnit(c: u32 | null): boolean {
  "use inline";
  return c !== null && c <= 0xffff && isPunctuation(c);
}

class Splitter implements Value {
  constructor(
    public text: Bytes,
    /** Builds the string for a part of `text`. */
    readonly at: (a: usize, b: usize) => Str,
    readonly tokens: Pinned<Vec<Token>>,
    /** The last token, if it's a word: its kind, and true if it has a full-width space. */
    public lastWord: [TokenKind, boolean] | null,
  ) {}

  /** Prettier's `appendNode` */
  word(this: Pinned<Splitter>, kind: TokenKind, start: usize, end: usize, hasPunctuation: [boolean, boolean]): void {
    const hasWideSpace = contains(cut(this.text, start, end), letters("\xe3\x80\x80"));
    // Two adjacent words get an empty separator between them, except for Chinese or Japanese punctuation next to
    // other text, and next to a full-width space.
    const lastWord = this.lastWord;
    if (lastWord !== null) {
      const [lastKind, lastHasWideSpace] = lastWord;
      const isBetween =
        (lastKind === TokenKind.NonCjk && kind === TokenKind.CjkPunctuation) ||
        (lastKind === TokenKind.CjkPunctuation && kind === TokenKind.NonCjk);
      if (!isBetween && !hasWideSpace && !lastHasWideSpace) this.tokens.push(Token.whitespace(TokenKind.NoSpace));
    }
    this.tokens.push(
      new Token(
        kind,
        /* value */ this.at(start, end),
        /* hasLeadingPunctuation */ hasPunctuation[0],
        /* hasTrailingPunctuation */ hasPunctuation[1],
      ),
    );
    this.lastWord = [kind, hasWideSpace];
  }

  otherWord(this: Pinned<Splitter>, start: usize, end: usize): void {
    if (start < end) {
      const word = cut(this.text, start, end);
      const char = firstChar(word);
      const x = isPunctuationUnit(char !== null ? char[0] : null);
      const wordLastChar = lastChar(word);
      const hasPunctuation = isPunctuationUnit(wordLastChar !== null ? wordLastChar[0] : null);
      this.word(TokenKind.NonCjk, start, end, [x, hasPunctuation]);
    }
  }
}

/** Prettier's `splitText`. `at` builds the string for a part of `text`, given its offsets. */
export function splitText(text: Bytes, at: (a: usize, b: usize) => Str, tokens: Pinned<Vec<Token>>): void {
  const splitter = pinned(new Splitter(text, at, tokens, /* lastWord */ null));
  let from: usize = 0;
  while (from < text.length) {
    const byte = text[from];
    if (byte === 9 || byte === 10 || byte === 32) {
      let count = 0;
      for (let i = from; i < text.length; i++) {
        const byte = text[i];
        if (!(byte === 9 || byte === 10 || byte === 32)) break;
        count++;
      }
      const hasNewline = containsChar(cut(text, from, from + count), 10);
      splitter.tokens.push(Token.whitespace(hasNewline ? TokenKind.Newline : TokenKind.Space));
      splitter.lastWord = null;
      from += count;
      continue;
    }
    const x = from;
    let count = 0;
    for (let i = from; i < text.length; i++) {
      const byte = text[i];
      if (!!(byte === 9 || byte === 10 || byte === 32)) break;
      count++;
    }
    const wordEnd = x + count;
    if (isAscii(cut(text, from, wordEnd))) {
      splitter.otherWord(from, wordEnd);
      from = wordEnd;
      continue;
    }
    // Every Chinese, Japanese or Korean character is its own word.
    let runStart: usize = from;
    while (from < wordEnd) {
      const char = firstChar(cut(text, from, wordEnd));
      if (char === null) break;
      const [c, len] = char;
      if (!isIn(CJK, c)) {
        from += len;
        continue;
      }
      splitter.otherWord(runStart, from);
      const x = firstChar(cut(text, from + len, wordEnd));
      const selector = x !== null && isIn(VARIATION_SELECTORS, x[0]) ? x : null;
      const end = from + len + (selector !== null ? selector[1] : 0);
      const kind = isPunctuation(c) ? TokenKind.CjkPunctuation : isIn(HANGUL, c) ? TokenKind.KLetter : TokenKind.CjLetter;
      const isPunctuation2 = (kind as TokenKind) === TokenKind.CjkPunctuation;
      splitter.word(kind, from, end, [isPunctuation2, isPunctuation2]);
      from = end;
      runStart = end;
    }
    splitter.otherWord(runStart, wordEnd);
    from = wordEnd;
  }
}

/** The length of a `>` at the start of `line`, however it's written, with the spaces and tabs around it. */
function blockquoteMarkerLen(line: Bytes): usize | null {
  let count = 0;
  for (const item of line) {
    if (!(item === 32 || item === 9)) break;
    count++;
  }
  const rest = cut(line, count);
  let len: usize;
  if (startsWithText(rest, ">")) {
    len = 1;
  } else if (startsWithText(rest, "\\>")) {
    len = 2;
  } else if (startsWithText(rest, "&gt;") || startsWithText(rest, "&GT;")) {
    len = 4;
  } else {
    const f = (rest: Bytes): usize | null => {
      const number2 = stripPrefix(rest, "&#");
      if (number2 === null) return null;
      if (number2.length === 0) return null;
      const x = number2[0];
      let digits: Bytes;
      let wanted: Bytes;
      let prefix: usize;
      if (x === ch("x") || x === ch("X")) {
        digits = cut(number2, 1);
        wanted = letters("3e");
        prefix = 3;
      } else {
        digits = number2;
        wanted = letters("62");
        prefix = 2;
      }
      const digits2 = digits;
      let count = 0;
      for (const item of digits2) {
        if (item !== ch("0")) break;
        count++;
      }
      const to = count + 2;
      if (!(count <= to && to <= digits2.length)) return null;
      return eqIgnoreAsciiCase(cut(digits2, count, to), wanted) && holdsFor(count + 2, at => at < digits2.length && digits2[at] === ch(";"))
        ? prefix + count + 3
        : null;
    };
    const restF = f(rest);
    if (restF === null) return null;
    len = restF;
  }
  const x = count + len;
  let count2 = 0;
  for (let i = len; i < rest.length; i++) {
    const byte = rest[i];
    if (!(byte === 32 || byte === 9)) break;
    count2++;
  }
  return x + count2;
}

/** How many unescaped references to a line break are in `line`: `&NewLine;`, `&#10;`, `&#xA;`. */
function countNewlineReferences(line: Bytes): usize {
  let count: usize = 0;
  let index: usize = 0;
  for (;;) {
    const at = indexOfCharUsize(cut(line, index), ch("&"));
    if (at === null) break;
    const start = index + at;
    index = start + 1;
    let count2 = 0;
    for (let i = start - 1; i >= 0; i--) {
      if (line[i] !== ch("\\")) break;
      count2++;
    }
    if (count2 % 2 === 1) continue;
    const rest = cut(line, start + 1);
    let isNewline2 = startsWithText(rest, "NewLine;");
    if (!isNewline2) {
      const number2 = stripPrefix(rest, "#");
      if (number2 !== null) {
        let digits: Bytes;
        let wanted: Bytes;
        if (number2.length > 0 && (number2[0] === ch("x") || number2[0] === ch("X"))) {
          digits = cut(number2, 1);
          wanted = letters("a;");
        } else {
          digits = number2;
          wanted = letters("10;");
        }
        let count = 0;
        for (const digit of digits) {
          if (digit !== ch("0")) break;
          count++;
        }
        const to = count + wanted.length;
        isNewline2 = count <= to && to <= digits.length && eqIgnoreAsciiCase(cut(digits, count, to), wanted);
      } else {
        isNewline2 = false;
      }
    }
    count += bitOf(isNewline2);
  }
  return count;
}

/**
 * Prettier's `getBlockquoteRawText`: `raw` without the block quote markers at the start of its lines. `value` is the
 * decoded text, which shows how many `>` belong to the text itself.
 */
function blockquoteRawText(raw: Bytes, value: Bytes, out: Pinned<Buf>): void {
  const valueLines = split(value, letters("\n"));
  const iterator = split(raw, letters("\n"));
  let count = 0;
  for (let rawLine = iterator.iteratorNext(); rawLine !== null; rawLine = iterator.iteratorNext()) {
    const i = count++;
    const valueLine = valueLines.next() ?? NOTHING;
    const end = countNewlineReferences(rawLine);
    for (let i2 = 0; i2 < end; i2++) valueLines.next();
    if (i === 0) {
      out.add(rawLine);
      continue;
    }
    out.push(10);
    let toKeep: usize = 0;
    for (const byte of valueLine) {
      if (byte === ch(">")) toKeep++;
      else if (!(byte === ch(" ") || byte === 9)) break;
    }
    // The start of each marker, and the end of the last one.
    const starts = pinned(new Vec<usize>(64));
    let position: usize = 0;
    for (;;) {
      const len = blockquoteMarkerLen(cut(rawLine, position));
      if (len === null) break;
      starts.push(position);
      position += len;
    }
    let from: usize;
    if (toKeep === 0) {
      from = position;
    } else {
      let x: usize | null;
      if (starts.length >= toKeep) {
        const at = starts.length - toKeep;
        x = at < starts.length ? starts.room[at] : null;
      } else {
        x = null;
      }
      from = x ?? 0;
    }
    out.add(cut(rawLine, from));
  }
}

/**
 * `{ numberText, leadingSpaces }` of Prettier's `getOrderedListItemInfo`: an ordered list item's number, and how much
 * whitespace follows its marker.
 */
export function orderedItemInfo(text: Bytes, tree: Pinned<Tree>, item: u32): [u64, usize] {
  const node = tree.get(item);
  if (node === null) return [0n, 0];
  const treeNode = tree.get(node.firstChild);
  const end = treeNode !== null ? treeNode.start : node.end;
  const head = node.start <= end && end <= text.length ? cut(text, node.start, end) : NOTHING;
  const head2 = trimJsWhitespaceStart(head);
  let count = 0;
  for (const item of head2) {
    if (!isAsciiDigit(item)) break;
    count++;
  }
  let sum: u64 = 0n;
  for (let i = 0; i < count; i++) sum = wrapU64(wrapU64(sum * 10n) + u64((head2[i] - ch("0")) & 255));
  const from = count + 1;
  const after = from <= head2.length ? cut(head2, from) : NOTHING;
  return [sum, after.length - trimJsWhitespaceStart(after).length];
}

/** True if `code` looks like indented code. */
export function isIndentedCode(text: Bytes, tree: Pinned<Tree>, code: u32): boolean {
  const node = tree.get(code);
  if (!(node !== null && node.kind === Kind.Code)) return false;
  // For oxfmt the parser has recorded it.
  if (node.number === 1) return true;
  const source = node.start <= node.end && node.end <= text.length ? cut(text, node.start, node.end) : NOTHING;
  const source2 = stripPrefix(source, "\n") ?? source;
  return startsWithText(source2, "    ") || startsWithText(source2, "\t");
}

/**
 * `Node.number` of a sentence that hasn't been split into words. Its text is its `value`. `isAligned` means it's in
 * emphasis.
 */
export const PLAIN: u32 = 0xffffffff;

export class Preprocessor implements Value {
  constructor(
    public text: Bytes,
    /** See `Printer.original`. */
    readonly original: Bytes,
    /** Lines are wrapped: `proseWrap: "always"`. */
    readonly wrapsLines: boolean,
    readonly isMdx: boolean,
    readonly isForOxfmt: boolean,
    readonly tree: Pinned<Tree>,
    readonly tabWidth: usize,
    readonly stackCheck: StackCheck,
    public isNestedTooDeeply: boolean,
  ) {}

  run(this: Pinned<Preprocessor>, root: u32): void {
    if (!this.isMdx) this.markRiskyParagraphs(root);
    const ancestry = new Ancestry(/* isInAlignedLists */ true, /* paragraph */ null, /* isInBlockquote */ false, /* isInEmphasis */ false);
    this.visit(root, ancestry);
  }

  /**
   * A paragraph where wrapping could turn `[` and `]` into a wiki link keeps its texts as is. Such a paragraph has
   * `spread` set.
   */
  markRiskyParagraphs(this: Pinned<Preprocessor>, root: u32): void {
    if (!contains(this.text, letters("[["))) return;
    // In source order. The paragraphs around the current node are on `open`, each with a flag for whether `[[` has
    // been seen in it.
    const open = pinned(new Vec<[u32, boolean]>());
    const stack = pinned(vecOf<[u32, boolean]>([[root, false]]));
    while (stack.length > 0) {
      const [id, isExit] = stack.pop();
      const node = this.tree.get(id);
      if (node === null) continue;
      const node2 = pinned(node.copy());
      if (isExit) {
        if (open.length > 0) open.pop();
        continue;
      }
      switch (node2.kind) {
        case Kind.WikiLink: {
          const tree = this.tree;
          const open2 = open.all();
          for (const [paragraph, canOpen] of open2) {
            if (canOpen) {
              const treeParagraph = tree.getMut(paragraph);
              if (treeParagraph !== null) treeParagraph.spread = true;
            }
          }
          break;
        }
        case Kind.Text: {
          const raw = cut(this.original, node2.start, node2.end);
          if (contains(raw, letters("[["))) {
            const all = open.all();
            for (let i = 0; i < all.length; i++) all[i] = [all[i][0], true];
          }
          if (contains(raw, letters("]]"))) {
            const tree = this.tree;
            const open2 = open.all();
            for (const [paragraph, canOpen] of open2) {
              if (canOpen) {
                const treeParagraph = tree.getMut(paragraph);
                if (treeParagraph !== null) treeParagraph.spread = true;
              }
            }
          }
          break;
        }
        case Kind.Paragraph:
          open.push([id, false]);
          stack.push([id, true]);
          break;
      }
      const first = stack.length;
      const iterator = pinned(this.tree.children(id));
      for (let next: u32 | null = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) stack.push([next, false]);
      reversePart(stack.room, first, stack.length);
    }
  }

  visit(this: Pinned<Preprocessor>, id: u32, ancestry: Ancestry): void {
    if (!isSafeToRecurse(this.stackCheck)) {
      this.isNestedTooDeeply = true;
      return;
    }
    const node = this.tree.get(id);
    if (node === null) return;
    const node2 = pinned(node.copy());
    const kind = node2.kind;
    switch (kind) {
      case Kind.Text:
        this.splitIntoSentence(id, ancestry);
        return;
      case Kind.List:
        if (node2.firstChild !== NONE) {
          const isAligned =
            ancestry.isInAlignedLists && (this.isMdx || !isIndentedCode(this.original, this.tree, node2.next)) && this.isAligned(id);
          ancestry = ancestry.withIsInAlignedLists(isAligned);
          // Prettier's `getNthListSiblingIndex`
          const previous = this.tree.get(node2.previous);
          const nth =
            previous !== null && previous.kind === Kind.List && previous.ordered === node2.ordered ? (previous.firstAlign + 1) >>> 0 : 0;
          const node = this.tree.getMut(id);
          if (node !== null) {
            node.isAligned = isAligned;
            node.firstAlign = nth;
          }
          break;
        }
        break;
      case Kind.Paragraph:
      case Kind.Heading:
        if (ancestry.paragraph === null) {
          ancestry = ancestry.withParagraph([id, ancestry.isInBlockquote]);
          break;
        }
        break;
      case Kind.Blockquote:
        ancestry = ancestry.withIsInBlockquote(true);
        break;
      case Kind.Emphasis:
      case Kind.Strong:
        ancestry = ancestry.withIsInEmphasis(true);
        break;
      case Kind.Html:
        if (this.isMdx) {
          const kind = this.tree.kind(node2.parent);
          if (!(kind !== null && Printer.isInlineWrapper(kind)) && !hasHtmlComment(this.tree.str(this.text, node2.value))) {
            // Prettier's `htmlToJsx`
            const node = this.tree.getMut(id);
            if (node !== null) node.kind = Kind.Jsx as Kind;
            break;
          }
        }
        break;
      case Kind.Code:
        if (this.isMdx && isIndentedCode(this.original, this.tree, id)) {
          // Prettier's `transformIndentedCodeblockAndMarkItsParentList`: `hasIndentedCodeblock` is `checked` here.
          let parent: u32 = node2.parent;
          for (;;) {
            const ancestor = this.tree.getMut(parent);
            if (ancestor === null) break;
            if (ancestor.kind === Kind.List) {
              if (ancestor.checked !== 0) break;
              ancestor.checked = 1;
            }
            parent = ancestor.parent;
          }
          break;
        }
        break;
    }
    let child: u32 = node2.firstChild;
    for (;;) {
      const node = this.tree.get(child);
      if (node === null) break;
      const next = node.next;
      this.visit(child, ancestry);
      child = next;
    }
  }

  /** Prettier's `isAligned` */
  isAligned(this: Pinned<Preprocessor>, list: u32): boolean {
    const node = this.tree.get(list);
    if (node === null) return false;
    if (!node.ordered) return true;
    const first = node.firstChild;
    const node2 = this.tree.get(first);
    const second = node2 !== null ? node2.next : NONE;
    // oxfmt: extra spaces after the marker of an item that starts with indented code would become part of the code.
    if (this.isForOxfmt) {
      let item: u32 = first;
      for (;;) {
        const node = this.tree.get(item);
        if (node === null) break;
        if (isIndentedCode(this.original, this.tree, node.firstChild)) return false;
        item = node.next;
      }
    }
    if (orderedItemInfo(this.original, this.tree, first)[1] > 1) return true;
    const itemStart = (item: u32): usize | null => {
      // The column where an item's content starts.
      const item2 = this.tree.get(item);
      if (item2 === null) return null;
      const child = this.tree.get(item2.firstChild);
      if (child === null) return null;
      // mdast-util-gfm-task-list-item skips the character after `[x]` by adding one to the column, even if it's a
      // line break.
      if (child.start >= 1) {
        const before = child.start - 1;
        if (item2.checked !== 0 && !this.isForOxfmt && before < this.original.length && this.original[before] === 10)
          return ((before - this.tree.lineStart(before)) >>> 0) + 1;
      }
      const start = child.start;
      return (start - this.tree.lineStart(start)) >>> 0;
    };
    const firstStart = itemStart(first);
    if (firstStart === null) return false;
    const tabWidth = Math.max(this.tabWidth, 1);
    if (this.tree.get(second) === null) return firstStart % tabWidth === 0;
    if (itemStart(second) !== firstStart) return false;
    return firstStart % tabWidth === 0 || orderedItemInfo(this.original, this.tree, second)[1] > 1;
  }

  /** Prettier's `splitTextIntoSentences`, for one text. */
  splitIntoSentence(this: Pinned<Preprocessor>, id: u32, ancestry: Ancestry): void {
    const node = this.tree.get(id);
    if (node === null) return;
    const node2 = pinned(node.copy());
    const raw = cut(this.original, node2.start, node2.end);
    const withoutMarkers = pinned(new Buf());
    let text = raw;
    const paragraph = ancestry.paragraph;
    if (paragraph !== null && paragraph[1] && containsChar(raw, 10)) {
      blockquoteRawText(raw, this.tree.str(this.text, node2.value), withoutMarkers);
      text = withoutMarkers.bytes();
    }
    if (ancestry.paragraph !== null && this.tree.kind(node2.parent) === Kind.Paragraph) {
      if (node2.previous === NONE) text = trimAsciiStart(text);
      if (node2.next === NONE) text = trimAsciiEnd(text);
    }
    // remark-parse 8 returns the decoded characters, and Prettier's `restoreUnescapedCharacter` restores their
    // source form, except for `*` and `_`, which are escaped again when they're printed.
    const unescaped = pinned(new Buf());
    if (this.isMdx && (contains(text, letters("\\*")) || contains(text, letters("\\_")))) {
      let index: usize = 0;
      for (;;) {
        if (index >= text.length) break;
        const byte = text[index];
        const at2 = index + 1;
        if (byte === ch("\\") && at2 < text.length && (text[at2] === ch("*") || text[at2] === ch("_"))) {
          unescaped.push(text[at2]);
          index += 2;
        } else {
          if (byte === ch("\\") && at2 < text.length) {
            const next = text[at2];
            if (isAsciiPunctuation(next)) {
              unescaped.add(twoBytes(byte, next));
              index += 2;
              continue;
            }
          }
          unescaped.push(byte);
          index++;
        }
      }
      text = unescaped.bytes();
    }
    // The strings are slices of the file, or of a copy if something was removed.
    const isCopy = withoutMarkers.length !== 0 || unescaped.length !== 0;
    let base: Str;
    if (isCopy) {
      base = this.tree.owned(out => {
        out.add(text);
      });
    } else {
      const start = (node2.start + ((addressOfBytes(text) - addressOfBytes(raw)) >>> 0)) >>> 0;
      base = Str.source(start, (start + (text.length >>> 0)) >>> 0);
    }
    const base2 = base;
    const ancestryParagraph = ancestry.paragraph;
    if (ancestryParagraph !== null) {
      const paragraph = ancestryParagraph[0];
      const it = this.tree.get(paragraph);
      if (it !== null && it.kind === Kind.Paragraph && it.spread) {
        const node = this.tree.getMut(id);
        if (node !== null) node.value = base2;
        return;
      }
    }
    // Without wrapping, words only matter if they aren't plain ASCII, or if they may need escapes.
    if (!this.wrapsLines && isAscii(text) && !((ancestry.isInEmphasis || this.isMdx) && indexOfAny(text, letters("*_")) !== null)) {
      const node = this.tree.getMut(id);
      if (node !== null) {
        node.kind = Kind.Sentence;
        node.value = base2;
        node.number = PLAIN;
        node.isAligned = ancestry.isInEmphasis;
      }
      return;
    }
    const firstToken = this.tree.tokens.length;
    const tokens = pinned(this.tree.tokens.taken());
    splitText(text, (start, end) => base2.slice(start, end), tokens);
    this.tree.tokens.become(tokens);
    const count = this.tree.tokens.length - firstToken;
    const node3 = this.tree.getMut(id);
    if (node3 !== null) {
      node3.kind = Kind.Sentence;
      node3.firstAlign = firstToken;
      node3.number = count;
    }
  }
}

/** Facts about a node derived from its ancestors. */
class Ancestry implements Value {
  constructor(
    /** All the lists around it are aligned. */
    readonly isInAlignedLists: boolean,
    /** The paragraph or heading that contains it, and true if that's in a block quote. */
    readonly paragraph: [u32, boolean] | null,
    readonly isInBlockquote: boolean,
    readonly isInEmphasis: boolean,
  ) {}

  withIsInAlignedLists(value: boolean): Ancestry {
    "use inline";
    return new Ancestry(/* isInAlignedLists */ value, this.paragraph, this.isInBlockquote, this.isInEmphasis);
  }

  withParagraph(value: [u32, boolean] | null): Ancestry {
    "use inline";
    return new Ancestry(this.isInAlignedLists, /* paragraph */ value, this.isInBlockquote, this.isInEmphasis);
  }

  withIsInBlockquote(value: boolean): Ancestry {
    "use inline";
    return new Ancestry(this.isInAlignedLists, this.paragraph, /* isInBlockquote */ value, this.isInEmphasis);
  }

  withIsInEmphasis(value: boolean): Ancestry {
    "use inline";
    return new Ancestry(this.isInAlignedLists, this.paragraph, this.isInBlockquote, /* isInEmphasis */ value);
  }
}
