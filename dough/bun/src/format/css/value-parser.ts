"use on demand";
"use among threads";
import { Buf, concat, stripPrefix, stripSuffix, trimAsciiStart } from "../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  cut,
  endsWithText,
  isAsciiAlphanumeric,
  isAsciiBlank,
  isAsciiDigit,
  isAsciiHexDigit,
  isText,
  startsWithText,
} from "../../../rust/bytes.ts";
import { isSomeAnd, orderOf } from "../../../rust/core.ts";
import { ThrownUsize, allFrom } from "../../../rust/lists.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned, searchBy } from "../../../rust/vec.ts";
import { bitOf, ch, i64, int, letters, subarray, u64, wrapI64 } from "dough";
import { contains, immutableCountChar, immutableLastIndexOfChar, indexOf, indexOfCharPos } from "../../bun-core/string/immutable.ts";
import { trimJsWhitespace, trimJsWhitespaceStart } from "../../bun-core/string/immutable/whitespace.ts";
import { Parser } from "./index.ts";
import { ThrownValueParserParseError } from "./records.ts";
import type { Selectors } from "./selector-parser.ts";
import type { Stack } from "../stack.ts";
import { byteSetFind, indexOfFrom, newByteSet } from "../text.ts";

const enum TokenKind {
  Space,
  Colon,
  Comma,
  OpenBrace,
  CloseBrace,
  OpenParen,
  CloseParen,
  String,
  AtWord,
  Word,
  Operator,
  Comment,
  Hash,
  UnicodeRange,
}

class Token implements Value {
  constructor(
    readonly kind: TokenKind,
    /** `token[6]`, and the end of the token's text. */
    readonly pos: u32,
    readonly end: u32,
    /** `token[2]` to `token[5]` */
    readonly line: u32,
    readonly column: u32,
    readonly endLine: u32,
    readonly endColumn: u32,
  ) {}
}

/**
 * Returns the index of the first character at or after `from` that ends a word. A `/` only ends it if `slash`, called
 * with the character after it, returns true.
 */
function wordEnd(css: Bytes, from: usize, set: Lasting<u64[]>, slash: (a: u8 | null) => boolean): usize | null {
  let at: usize = from;
  for (;;) {
    const x = byteSetFind(set, css, at);
    if (x === null) return null;
    at = x;
    if (css[at] !== ch("/")) return at;
    const at2 = at + 1;
    if (slash(at2 < css.length ? css[at2] : null)) return at;
    at++;
  }
}

const WORD_END: Lasting<u64[]> = newByteSet(letters(" \n\t\r(){}*:;@!&'\"+|~>,[]\\/"));

const WORD_END_NUM: Lasting<u64[]> = newByteSet(letters(" \n\t\r(){}*:;@!&'\"-+|~>,[]\\/"));

const AT_END: Lasting<u64[]> = newByteSet(letters(" \n\t\r{()'\"\\;,/"));

/** `unclosed` receives the token indexes of every `(` that has no `)`. */
function tokenize(css: Bytes, tokens: Pinned<Vec<Token>>, unclosed: Pinned<Vec<u32>>): void {
  tokens.length = 0;
  unclosed.length = 0;
  const length = css.length;
  // The offset of the last line break. It starts at -1, which makes all columns 1-based.
  let offset: i64 = -1n;
  let line: u32 = 1;
  let pos: usize = 0;
  let parenCount: i32 = 0;
  let isUrlArg: boolean = false;
  while (pos < length) {
    const code = css[pos];
    if (code === 10) {
      offset = i64(pos);
      line = (line + 1) >>> 0;
    }
    const startColumn = int(wrapI64(i64(pos) - offset) & 0xffffffffn);
    const startLine = line;
    let kind: TokenKind;
    let end: usize;
    let next: usize;
    // The end of the token's text, and the value of `next` that its end column is computed from.
    matched: {
      switch (code) {
        case 10:
        case ch(" "):
        case 9:
        case 13:
        case 12: {
          let at: usize = pos + 1;
          for (;;) {
            if (!(at < css.length && isAsciiBlank(css[at]))) break;
            if (css[at] === 10) {
              offset = i64(at);
              line = (line + 1) >>> 0;
            }
            at++;
          }
          kind = TokenKind.Space;
          end = at;
          next = at;
          break matched;
        }
        case ch(":"):
          kind = TokenKind.Colon;
          end = pos + 1;
          next = pos + 1;
          break matched;
        case ch(","):
          kind = TokenKind.Comma;
          end = pos + 1;
          next = pos + 1;
          break matched;
        case ch("{"):
          kind = TokenKind.OpenBrace;
          end = pos + 1;
          next = pos + 1;
          break matched;
        case ch("}"):
          kind = TokenKind.CloseBrace;
          end = pos + 1;
          next = pos + 1;
          break matched;
        case ch("("): {
          parenCount = (parenCount + 1) | 0;
          unclosed.push(tokens.length);
          let holds: boolean = !isUrlArg && parenCount === 1;
          if (holds) {
            if (tokens.length > 0) {
              const last = tokens.room[tokens.length - 1];
              holds = last.kind === TokenKind.Word && isText(cut(css, last.pos, last.end), "url");
            } else {
              holds = false;
            }
          }
          isUrlArg = holds;
          kind = TokenKind.OpenParen;
          end = pos + 1;
          next = pos + 1;
          break matched;
        }
        case ch(")"):
          parenCount = (parenCount - 1) | 0;
          if (unclosed.length > 0) unclosed.pop();
          isUrlArg = isUrlArg && parenCount > 0;
          kind = TokenKind.CloseParen;
          end = pos + 1;
          next = pos + 1;
          break matched;
        case ch("'"):
        case ch('"'): {
          let close: usize = pos;
          for (;;) {
            const x = indexOfCharPos(css, code, close + 1);
            if (x === null) throw new ThrownValueParserParseError(true);
            close = x;
            let count = 0;
            for (let i = close - 1; i >= 0; i--) {
              if (css[i] !== ch("\\")) break;
              count++;
            }
            if (count % 2 === 0) break;
          }
          kind = TokenKind.String;
          end = close + 1;
          next = close;
          break matched;
        }
        case ch("@"): {
          const at = byteSetFind(AT_END, css, pos + 1) ?? length;
          kind = TokenKind.AtWord;
          end = at;
          next = at - 1;
          break matched;
        }
        case ch("\\"):
          kind = TokenKind.Word;
          end = pos + 1;
          next = pos;
          break matched;
        case ch("+"):
        case ch("-"):
        case ch("*"): {
          let ch2 = code === ch("-");
          if (ch2) {
            const at = pos + 1;
            ch2 = at < css.length && css[at] === ch("-");
          }
          if (ch2) {
            kind = TokenKind.Word;
            end = pos + 2;
            next = pos + 2;
          } else {
            kind = TokenKind.Operator;
            end = pos + 1;
            next = pos + 1;
          }
          break matched;
        }
        case ch("/"): {
          const at = pos + 1;
          let holds: boolean = at < css.length && css[at] === ch("*");
          if (!holds) {
            holds = !isUrlArg;
            if (holds) {
              const at = pos + 1;
              holds = at < css.length && css[at] === ch("/");
            }
          }
          if (holds) {
            let last: usize;
            if (css[pos + 1] === ch("*")) {
              const x = indexOfFrom(css, letters("*/"), pos + 2);
              if (x === null) throw new ThrownValueParserParseError(true);
              last = x + 1;
            } else {
              const x = indexOfCharPos(css, 10, pos + 2);
              last = x !== null ? x - 1 : length;
            }
            const content = cut(css, pos, Math.min(last + 1, length));
            const lines = immutableCountChar(content, 10) >>> 0;
            if (lines > 0) {
              const lastLineLen = content.length - 1 - (immutableLastIndexOfChar(content, 10) ?? 0);
              line = (line + lines) >>> 0;
              offset = i64(last) - i64(lastLineLen);
            }
            const next2 = Math.min(last + 1, length);
            kind = TokenKind.Comment;
            end = next2;
            next = last;
            break matched;
          }
          kind = TokenKind.Operator;
          end = pos + 1;
          next = pos + 1;
          break matched;
        }
        case ch("#"): {
          const at = pos + 1;
          if (!(at < css.length && isAsciiAlphanumeric(css[at]))) {
            kind = TokenKind.Hash;
            end = pos + 1;
            next = pos + 1;
            break matched;
          }
          break;
        }
        case ch("u"):
        case ch("U"): {
          const at = pos + 1;
          if (at < css.length && css[at] === ch("+")) {
            let at2: usize = pos + 3;
            while (at2 < length) {
              if (!isAsciiHexDigit(css[at2])) {
                const item = css[at2];
                if (!(item === 63 || item === 45)) break;
              }
              at2++;
            }
            const at3 = Math.min(at2, Math.max(length, pos + 3));
            const next2 = Math.min(at3, length);
            kind = TokenKind.UnicodeRange;
            end = next2;
            next = at3;
            break matched;
          }
          break;
        }
      }
      const isNumber = isAsciiDigit(code);
      const from = pos + 1;
      const x = isNumber ? wordEnd(css, from, WORD_END_NUM, given => true) : wordEnd(css, from, WORD_END, after => after === ch("*"));
      let last: usize = x !== null ? x - 1 : length - 1;
      // `1e-10`, `1e+10`
      if (isNumber || code === ch(".")) {
        const at = last;
        if (at < css.length && (css[at] === 101 || css[at] === 69)) {
          const at2 = last + 1;
          if (at2 < css.length && (css[at2] === 45 || css[at2] === 43)) {
            const at = last + 2;
            if (at < css.length && isAsciiDigit(css[at])) {
              const from2 = last + 2;
              const end = wordEnd(css, from2, WORD_END_NUM, given => true);
              last = end !== null ? end - 1 : length - 1;
            }
          }
        }
      }
      kind = TokenKind.Word;
      end = last + 1;
      next = last;
    }
    tokens.push(
      new Token(
        kind,
        pos >>> 0,
        end >>> 0,
        kind === TokenKind.Space ? line : startLine,
        startColumn,
        line,
        /* endColumn */ int(wrapI64(i64(next) - offset) & 0xffffffffn),
      ),
    );
    pos = end;
  }
}

/** `source` and `sourceIndex`, plus the offsets that Prettier's `calculateLoc` derives from them. */
class Loc implements Value {
  constructor(
    /** `NONE` if it's missing. The same goes for the other fields. */
    public sourceIndex: u32,
    public startLine: u32,
    public startOffset: u32,
    public endOffset: u32,
  ) {}

  copy(): Loc {
    return new Loc(this.sourceIndex, this.startLine, this.startOffset, this.endOffset);
  }

  become(this: Pinned<Loc>, other: Loc): void {
    this.sourceIndex = other.sourceIndex;
    this.startLine = other.startLine;
    this.startOffset = other.startOffset;
    this.endOffset = other.endOffset;
  }

  static default(): Loc {
    return new Loc(/* sourceIndex */ NONE, /* startLine */ NONE, /* startOffset */ NONE, /* endOffset */ NONE);
  }

  getSourceIndex(this: Pinned<Loc>): u32 | null {
    return this.sourceIndex !== NONE ? this.sourceIndex : null;
  }

  /** `source.start.line` */
  getStartLine(this: Pinned<Loc>): u32 | null {
    return this.startLine !== NONE ? this.startLine : null;
  }

  getStartOffset(this: Pinned<Loc>): u32 | null {
    return this.startOffset !== NONE ? this.startOffset : null;
  }

  getEndOffset(this: Pinned<Loc>): u32 | null {
    return this.endOffset !== NONE ? this.endOffset : null;
  }
}

const NONE: u32 = 0xffffffff;

/** A node's position as reported by the parser. */
class Source implements Value {
  constructor(
    readonly index: u32,
    readonly startLine: u32,
    /** Line and column. */
    readonly end: [u32, u32],
  ) {}
}

export const enum ValueKind {
  /** Has a `group`. */
  Root,
  /** Has a `group`. */
  Value,
  Word,
  Number,
  String,
  Operator,
  Colon,
  Comma,
  Comment,
  /** Has a `group`. */
  Func,
  Paren,
  AtWord,
  UnicodeRange,
  ParenGroup,
  CommaGroup,
  /** A string in the `groups` of `url()`'s parentheses. */
  Text,
  /** The contents of the parentheses of `selector()`. */
  Selector,
  /** `value-unknown` */
  Unknown,
}

/** `raws.before` */
export const enum Before {
  /** A group has no `raws`. */
  None,
  Empty,
  Spaces,
}

class ValueNode implements Value {
  constructor(
    public kind: ValueKind,
    /** The first byte of `value`, or 0. */
    public firstByte: u8,
    /** `value`, if it's a string. */
    public value: [u32, u32],
    /** Number only. */
    public unit: [u32, u32],
    /** Word only. */
    public isHex: boolean,
    public isColor: boolean,
    /** Comment only. */
    public inline: boolean,
    public before: Before,
    public group: u32,
    /** `value-paren_group` only. */
    public open: u32,
    public close: u32,
    /** `groups`: a range of `Values.lists`. */
    public groups: [u32, u32],
    public selector: u32,
    readonly loc: Inline<Pinned<Loc>>,
    /** True if it has a `source.end`. */
    public hasEnd: boolean,
    /** Parser state: a container's children, the next sibling in its own container, and `unbalanced`. */
    public firstChild: u32,
    public lastChild: u32,
    public nextSibling: u32,
    /** `NO_BALANCE` if the node has no such property. */
    public unbalanced: i32,
  ) {}

  moved(): ValueNode {
    return new ValueNode(
      this.kind,
      this.firstByte,
      this.value,
      this.unit,
      this.isHex,
      this.isColor,
      this.inline,
      this.before,
      this.group,
      this.open,
      this.close,
      this.groups,
      this.selector,
      this.loc.copy(),
      this.hasEnd,
      this.firstChild,
      this.lastChild,
      this.nextSibling,
      this.unbalanced,
    );
  }

  become(this: Pinned<ValueNode>, other: ValueNode): void {
    this.kind = other.kind;
    this.firstByte = other.firstByte;
    this.value = other.value;
    this.unit = other.unit;
    this.isHex = other.isHex;
    this.isColor = other.isColor;
    this.inline = other.inline;
    this.before = other.before;
    this.group = other.group;
    this.open = other.open;
    this.close = other.close;
    this.groups = other.groups;
    this.selector = other.selector;
    this.loc.become(other.loc);
    this.hasEnd = other.hasEnd;
    this.firstChild = other.firstChild;
    this.lastChild = other.lastChild;
    this.nextSibling = other.nextSibling;
    this.unbalanced = other.unbalanced;
  }

  copy(): ValueNode {
    return new ValueNode(
      this.kind,
      this.firstByte,
      this.value,
      this.unit,
      this.isHex,
      this.isColor,
      this.inline,
      this.before,
      this.group,
      this.open,
      this.close,
      this.groups,
      this.selector,
      this.loc.copy(),
      this.hasEnd,
      this.firstChild,
      this.lastChild,
      this.nextSibling,
      this.unbalanced,
    );
  }

  static new(kind: ValueKind): ValueNode {
    "use inline";
    return new ValueNode(
      kind,
      /* firstByte */ 0,
      /* value */ [0, 0],
      /* unit */ [0, 0],
      /* isHex */ false,
      /* isColor */ false,
      /* inline */ false,
      Before.None,
      /* group */ 0,
      /* open */ 0,
      /* close */ 0,
      /* groups */ [0, 0],
      /* selector */ 0,
      Loc.default(),
      /* hasEnd */ false,
      /* firstChild */ 0,
      /* lastChild */ 0,
      /* nextSibling */ 0,
      /* unbalanced */ NO_BALANCE,
    );
  }

  /** True if it has a `source` after `calculateLoc`. */
  hasSource(this: Pinned<ValueNode>): boolean {
    return this.loc.startOffset !== NONE || this.hasEnd;
  }

  /** True for an empty group without a position. */
  isEmptyGroup(this: Pinned<ValueNode>): boolean {
    "use inline";
    const kind = this.kind;
    return (kind === ValueKind.ParenGroup || kind === ValueKind.CommaGroup) && this.groups[0] === this.groups[1] && !this.hasSource();
  }

  /** `fillEmptyLocFromParent` */
  fillEmptyLoc(this: Pinned<ValueNode>, parent: Pinned<Loc>): void {
    if (this.isEmptyGroup() && parent.endOffset !== NONE) {
      this.loc.startOffset = parent.startOffset;
      this.loc.endOffset = parent.startOffset;
      this.loc.startLine = parent.startLine;
    }
  }
}

const NO_BALANCE: i32 = -0x80000000;

/** A node in `values`. */
export class ValueRef implements Value {
  constructor(
    readonly values: Pinned<Values>,
    readonly id: u32,
  ) {}

  node(): Pinned<ValueNode> {
    return this.values.node(this.id);
  }

  kind(): ValueKind {
    return this.node().kind;
  }

  /** `node.value`, if it's a string. */
  value(): Bytes | null {
    return this.values.value(this.id);
  }

  /** Returns a number with its unit as written in the source, or `null` if either was changed after parsing. */
  numberSourceText(): Bytes | null {
    const number = this.node().value;
    const unit = this.node().unit;
    return number[1] === unit[0] ? this.values.withText([number[0], unit[1]]) : null;
  }

  /**
   * True if the `@` of `atWord` immediately follows this number in the source. A signed number's `loc` can't be
   * used to check this.
   */
  isNumberRightBefore(atWord: ValueRef): boolean {
    return this.kind() === ValueKind.Number && (this.node().unit[1] + 1) >>> 0 === atWord.node().value[0];
  }

  /** Returns the number of whitespace bytes after its `value` in the source, or after its unit if it's a number. */
  whitespaceAfter(): usize {
    const end = this.kind() === ValueKind.Number ? this.node().unit[1] : this.node().value[1];
    const rest = end <= this.values.text.length ? cut(this.values.text.room, end, this.values.text.length) : null;
    const all = rest ?? NOTHING;
    let count = 0;
    for (const item of all) {
      if (!isAsciiBlank(item)) break;
      count++;
    }
    return count;
  }

  /** True if anything other than whitespace follows its `value` in the text. */
  hasMoreAfter(): boolean {
    const from = this.node().value[1];
    const rest = from <= this.values.text.length ? cut(this.values.text.room, from, this.values.text.length) : null;
    return trimAsciiStart(rest ?? NOTHING).length !== 0;
  }

  /** Returns a reference to another node in the same `Values`. */
  at(id: u32): ValueRef {
    return new ValueRef(this.values, id);
  }

  /** `node.groups[index]` */
  group(index: usize): ValueRef | null {
    "use inline";
    const all = this.values.withGroups(this.id);
    return index < all.length ? this.at(all[index]) : null;
  }
}

/** A parenthesis that's open while a container's nodes are being grouped. */
class OpenParen implements Value {
  constructor(
    readonly open: u32,
    /** The start of its groups in `Values.groups`, and the start of its last group's nodes in `Values.group`. */
    readonly groupsStart: usize,
    readonly groupStart: usize,
  ) {}
}

/** The parsed values, plus buffers that are reused to parse the next one. */
export class Values implements Value {
  constructor(
    /** The texts of the values, plus strings that aren't substrings of them. */
    readonly text: Inline<Pinned<Buf>>,
    readonly nodes: Inline<Pinned<Records<ValueNode>>>,
    readonly lists: Inline<Pinned<Vec<u32>>>,
    readonly tokens: Inline<Pinned<Vec<Token>>>,
    /** See `tokenize`. */
    readonly unclosedParens: Inline<Pinned<Vec<u32>>>,
    /** The parser's `cache`. */
    readonly cache: Inline<Pinned<Vec<u32>>>,
    readonly openParens: Inline<Pinned<Vec<OpenParen>>>,
    readonly groups: Inline<Pinned<Vec<u32>>>,
    readonly group: Inline<Pinned<Vec<u32>>>,
  ) {}

  static default(): Values {
    "use inline";
    return new Values(
      /* text */ new Buf(),
      /* nodes */ new Records<ValueNode>(),
      /* lists */ new Vec<u32>(),
      /* tokens */ new Vec<Token>(),
      /* unclosedParens */ new Vec<u32>(),
      /* cache */ new Vec<u32>(),
      new Vec<OpenParen>(),
      /* groups */ new Vec<u32>(),
      /* group */ new Vec<u32>(),
    );
  }

  clear(this: Pinned<Values>): void {
    "use inline";
    this.text.length = 0;
    this.nodes.length = 0;
    this.lists.length = 0;
  }

  node(this: Pinned<Values>, id: u32): Pinned<ValueNode> {
    return this.nodes.room[id];
  }

  withText(this: Pinned<Values>, given: [u32, u32]): Bytes {
    "use inline";
    const [start, end] = given;
    return start <= end && end <= this.text.length ? cut(this.text.room, start, end) : NOTHING;
  }

  /** `node.value`, if it's a string. */
  value(this: Pinned<Values>, id: u32): Bytes | null {
    const node = this.node(id);
    switch (node.kind) {
      case ValueKind.Root:
      case ValueKind.Value:
      case ValueKind.ParenGroup:
      case ValueKind.CommaGroup:
      case ValueKind.Text:
      case ValueKind.Selector:
        return null;
      default:
        return this.withText(node.value);
    }
  }

  /** Returns a string including its quotes. */
  rawString(this: Pinned<Values>, id: u32): Bytes {
    const [start, end] = this.node(id).value;
    return this.withText([Math.max(start - 1, 0), (end + 1) >>> 0]);
  }

  /** Returns the text of a `ValueKind.Text`. */
  textOf(this: Pinned<Values>, id: u32): Bytes {
    return this.withText(this.node(id).value);
  }

  /** `node.groups`, or nothing if the node has none. */
  withGroups(this: Pinned<Values>, id: u32): Lasting<u32[]> {
    const [start, end] = this.node(id).groups;
    return start <= end && end <= this.lists.length ? subarray(this.lists.room, start, end) : [];
  }

  addText(this: Pinned<Values>, text: Bytes): [u32, u32] {
    "use inline";
    const start = this.text.length >>> 0;
    this.text.add(text);
    return [start, this.text.length >>> 0];
  }

  addList(this: Pinned<Values>, ids: Lasting<u32[]>): [u32, u32] {
    "use inline";
    const start = this.lists.length;
    this.lists.add(ids);
    return [start, this.lists.length];
  }

  addListFromGroup(this: Pinned<Values>, from: usize): [u32, u32] {
    "use inline";
    const start = this.lists.length;
    const all = this.group.drainFrom(from);
    this.lists.add(all);
    return [start, this.lists.length];
  }

  addListFromGroups(this: Pinned<Values>, from: usize): [u32, u32] {
    "use inline";
    const start = this.lists.length;
    const all = this.groups.drainFrom(from);
    this.lists.add(all);
    return [start, this.lists.length];
  }

  /** `value-unknown` */
  unknown(this: Pinned<Values>, value: Bytes, rootOffset: u32): u32 {
    if (this.nodes.length === 0) this.nodes.push(ValueNode.new(ValueKind.Unknown));
    const base = pinned(ValueNode.new(ValueKind.Unknown));
    const node = pinned(
      new ValueNode(
        base.kind,
        base.firstByte,
        this.addText(value),
        base.unit,
        base.isHex,
        base.isColor,
        base.inline,
        base.before,
        base.group,
        base.open,
        base.close,
        base.groups,
        base.selector,
        base.loc.copy(),
        base.hasEnd,
        base.firstChild,
        base.lastChild,
        base.nextSibling,
        base.unbalanced,
      ),
    );
    node.loc.startOffset = rootOffset;
    node.loc.endOffset = (rootOffset + (value.length >>> 0)) >>> 0;
    this.nodes.push(node.copy());
    return this.nodes.length - 1;
  }

  /**
   * Prettier's `parseValue`, plus `calculateLoc` on its result. `rootOffset` is where Prettier thinks `value`
   * starts in the style sheet.
   *
   * Only fails with the error that Prettier doesn't catch: a `)` without a `(`.
   */
  parse(this: Pinned<Values>, value: Bytes, syntax: Parser, rootOffset: u32, selectors: Pinned<Selectors>, stack: Pinned<Stack>): u32 {
    // Inline JavaScript in Less.
    if (syntax === Parser.Less && startsWithText(value, "~`")) return this.unknown(value, rootOffset);
    if (this.nodes.length === 0) this.nodes.push(ValueNode.new(ValueKind.Unknown));
    const base = this.text.length;
    const firstNode = this.nodes.length;
    this.text.add(value);
    this.cache.length = 0;
    // The `Value`, which is the root's only node.
    const container = firstNode >>> 0;
    const base2 = pinned(ValueNode.new(ValueKind.Value));
    this.nodes.push(
      new ValueNode(
        base2.kind,
        base2.firstByte,
        base2.value,
        base2.unit,
        base2.isHex,
        base2.isColor,
        base2.inline,
        base2.before,
        base2.group,
        base2.open,
        base2.close,
        base2.groups,
        base2.selector,
        base2.loc.copy(),
        base2.hasEnd,
        base2.firstChild,
        base2.lastChild,
        base2.nextSibling,
        /* unbalanced */ 0,
      ),
    );
    let parsed: true | ThrownValueParserParseError;
    try {
      tokenize(value, this.tokens, this.unclosedParens);
      new ValuesParser(
        /* values */ this,
        base,
        value.length,
        rootOffset,
        /* position */ 0,
        /* current */ container,
        /* spaces */ false,
        /* line */ [1, 0],
      ).parse();
      parsed = true;
    } catch (e) {
      if (!(e instanceof ThrownValueParserParseError)) throw e;
      parsed = e;
    }
    if (parsed instanceof ThrownValueParserParseError) {
      this.text.truncate(base);
      this.nodes.truncate(firstNode);
      return this.unknown(value, rootOffset);
    }
    const grouper = pinned(new Grouper(/* values */ this, selectors, base, syntax, /* isUnbalanced */ false, stack));
    const group = grouper.groupNodesOf(container);
    const isUnbalanced = grouper.isUnbalanced;
    // `fillLocFromChildren`
    const loc = pinned(this.nodes.room[group].loc.copy());
    const base3 = loc.startOffset !== NONE && loc.endOffset !== NONE ? pinned(loc.copy()) : pinned(Loc.default());
    const loc2 = pinned(new Loc(/* sourceIndex */ NONE, base3.startLine, base3.startOffset, base3.endOffset));
    this.nodes.room[container].group = group;
    this.nodes.room[container].loc.become(loc2);
    const base4 = pinned(ValueNode.new(ValueKind.Root));
    const root = pinned(
      new ValueNode(
        base4.kind,
        base4.firstByte,
        base4.value,
        base4.unit,
        base4.isHex,
        base4.isColor,
        base4.inline,
        base4.before,
        /* group */ container,
        base4.open,
        base4.close,
        base4.groups,
        base4.selector,
        base4.loc.copy(),
        base4.hasEnd,
        base4.firstChild,
        base4.lastChild,
        base4.nextSibling,
        base4.unbalanced,
      ),
    );
    root.loc.startLine = loc2.startLine;
    root.loc.startOffset = rootOffset;
    root.loc.endOffset = (rootOffset + (value.length >>> 0)) >>> 0;
    this.nodes.push(root.copy());
    const root2 = this.nodes.length - 1;
    if (isUnbalanced) throw new ThrownValueParserParseError(true);
    return root2;
  }
}

/** Returns the length of the `/^[+-]?((\d+(\.\d*)?)|(\.\d+))([eE][+-]?\d+)?/` match. */
function numberPrefixLen(text: Bytes): usize | null {
  let from: usize = bitOf(text.length > 0 && (text[0] === 43 || text[0] === 45));
  const from2 = Math.min(from, text.length);
  let count = 0;
  for (let i = from2; i < text.length; i++) {
    if (!isAsciiDigit(text[i])) break;
    count++;
  }
  if (count > 0) {
    from += count;
    if (from < text.length && text[from] === ch(".")) {
      const from2 = from + 1;
      const from3 = Math.min(from2, text.length);
      let count = 0;
      for (let i = from3; i < text.length; i++) {
        if (!isAsciiDigit(text[i])) break;
        count++;
      }
      from += 1 + count;
    }
  } else {
    let holds: boolean = from < text.length && text[from] === ch(".");
    if (holds) {
      const from2 = from + 1;
      const from3 = Math.min(from2, text.length);
      let count = 0;
      for (let i = from3; i < text.length; i++) {
        if (!isAsciiDigit(text[i])) break;
        count++;
      }
      holds = count > 0;
    }
    if (holds) {
      const from2 = from + 1;
      const from3 = Math.min(from2, text.length);
      let count = 0;
      for (let i = from3; i < text.length; i++) {
        if (!isAsciiDigit(text[i])) break;
        count++;
      }
      from += 1 + count;
    } else {
      return null;
    }
  }
  if (from < text.length && (text[from] === 101 || text[from] === 69)) {
    const at3 = from + 1;
    const sign = bitOf(at3 < text.length && (text[at3] === 43 || text[at3] === 45));
    const from2 = from + 1 + sign;
    const from3 = Math.min(from2, text.length);
    let count = 0;
    for (let i = from3; i < text.length; i++) {
      if (!isAsciiDigit(text[i])) break;
      count++;
    }
    if (count > 0) from += 1 + sign + count;
  }
  return from;
}

class ValuesParser implements Value {
  constructor(
    public values: Pinned<Values>,
    /** The offset of the value's text in `Values::text`. All positions are relative to it. */
    readonly base: usize,
    readonly len: usize,
    /** The offset in the style sheet where Prettier thinks the value starts. */
    readonly rootOffset: u32,
    public position: usize,
    public current: u32,
    public spaces: boolean,
    /** The last line passed to `line_column_to_index`, and its start offset. */
    public line: [u32, usize],
  ) {}

  text(this: Pinned<ValuesParser>): Bytes {
    "use inline";
    return cut(this.values.text.room, this.base, this.base + this.len);
  }

  span(this: Pinned<ValuesParser>, start: usize, end: usize): [u32, u32] {
    "use inline";
    return [(this.base + start) >>> 0, (this.base + end) >>> 0];
  }

  token(this: Pinned<ValuesParser>, position: usize): Token | null {
    "use inline";
    return position < this.values.tokens.length ? this.values.tokens.room[position] : null;
  }

  textOf(this: Pinned<ValuesParser>, token: Token): Bytes {
    "use inline";
    return cut(this.values.text.room, this.base + token.pos, this.base + token.end);
  }

  node(this: Pinned<ValuesParser>, id: u32): Pinned<ValueNode> {
    return this.values.nodes.room[id];
  }

  lastOfCurrent(this: Pinned<ValuesParser>): u32 | null {
    "use inline";
    return this.values.nodes.room[this.current].lastChild !== 0 ? this.values.nodes.room[this.current].lastChild : null;
  }

  newNode(this: Pinned<ValuesParser>, kind: ValueKind, value: [u32, u32], source: Source): u32 {
    // `calculateNodeLoc`
    const sourceEnd = source.end;
    const end = sourceEnd[0] === 1 ? sourceEnd[1] : this.lineColumnToIndex(sourceEnd);
    let start: u32;
    let end2: u32;
    if (kind === ValueKind.Word) {
      const withText = this.values.withText(value);
      start = fixValueWordLoc(withText, source.index);
      end2 = fixValueWordLoc(withText, end);
    } else if (kind === ValueKind.Paren) {
      start = source.index;
      end2 = (source.index + bitOf(isText(this.values.withText(value), ")"))) >>> 0;
    } else {
      start = source.index;
      end2 = end;
    }
    const maxEnd = (this.rootOffset + (this.len >>> 0)) >>> 0;
    const loc = pinned(
      new Loc(
        source.index,
        source.startLine,
        Math.min((start + this.rootOffset) >>> 0, maxEnd),
        Math.min((end2 + this.rootOffset) >>> 0, maxEnd),
      ),
    );
    const id = this.values.nodes.length;
    const all = this.values.withText(value);
    const firstByte = all.length > 0 ? all[0] : 0;
    const old = this.spaces;
    this.spaces = false;
    const base = pinned(ValueNode.new(kind));
    this.values.nodes.push(
      new ValueNode(
        base.kind,
        firstByte,
        value,
        base.unit,
        base.isHex,
        base.isColor,
        base.inline,
        old ? Before.Spaces : Before.Empty,
        base.group,
        base.open,
        base.close,
        base.groups,
        base.selector,
        loc.copy(),
        /* hasEnd */ true,
        base.firstChild,
        base.lastChild,
        base.nextSibling,
        /* unbalanced */ kind === ValueKind.Func ? -1 : NO_BALANCE,
      ),
    );
    const current = this.current;
    const valuenode = this.node(current);
    const previous = valuenode.lastChild;
    valuenode.lastChild = id;
    if (previous === 0) {
      this.node(current).firstChild = id;
    } else {
      this.node(previous).nextSibling = id;
    }
    return id;
  }

  /** The `source` and `sourceIndex` that most nodes get from their token. */
  static locOf(token: Token): Source {
    "use inline";
    return new Source(token.pos, token.line, [token.endLine, token.endColumn]);
  }

  parse(this: Pinned<ValuesParser>): void {
    for (;;) {
      const token = this.token(this.position);
      if (token === null) break;
      const { pos: start, end } = token;
      switch (token.kind) {
        case TokenKind.Space:
          this.space();
          break;
        case TokenKind.Colon:
          this.simple(ValueKind.Colon, token);
          break;
        case TokenKind.Comma:
          this.simple(ValueKind.Comma, token);
          break;
        case TokenKind.Comment: {
          // `.replace(/\/\*|\*\//g, "")`
          const text = this.textOf(token);
          const rest = stripPrefix(text, "/*");
          const inner = rest !== null ? stripSuffix(rest, "*/") : null;
          let x: [u32, u32];
          if (inner !== null && !(contains(inner, letters("/*")) || contains(inner, letters("*/")))) {
            x = this.span(start + 2, end - 2);
          } else if (!(contains(text, letters("/*")) || contains(text, letters("*/")))) {
            x = this.span(start, end);
          } else {
            const value = pinned(new Buf(text.length));
            let rest = text;
            while (rest.length > 0) {
              const byte = rest[0];
              if (startsWithText(rest, "/*") || startsWithText(rest, "*/")) {
                rest = cut(rest, 2);
              } else {
                value.push(byte);
                rest = cut(rest, 1);
              }
            }
            x = this.values.addText(value.bytes());
          }
          let value = x;
          const inline = startsWithText(this.values.withText(value), "//");
          if (inline) value = [(value[0] + 2) >>> 0, value[1]];
          const id = this.newNode(ValueKind.Comment, value, ValuesParser.locOf(token));
          this.node(id).inline = inline;
          this.position++;
          break;
        }
        case TokenKind.OpenParen:
          this.parenOpen(token);
          break;
        case TokenKind.CloseParen:
          this.parenClose(token);
          break;
        case TokenKind.Operator:
          this.operator(token);
          break;
        case TokenKind.String:
          // The quotes are `raws.quote`.
          this.newNode(ValueKind.String, this.span(start + 1, end - 1), ValuesParser.locOf(token));
          this.position++;
          break;
        case TokenKind.UnicodeRange:
          this.simple(ValueKind.UnicodeRange, token);
          break;
        default:
          this.splitWord();
      }
    }
  }

  /** Adds a node whose value is the text of `token`. */
  simple(this: Pinned<ValuesParser>, kind: ValueKind, token: Token): void {
    this.newNode(kind, this.span(token.pos, token.end), ValuesParser.locOf(token));
    this.position++;
  }

  space(this: Pinned<ValuesParser>): void {
    const next = this.token(this.position + 1);
    if (next === null || next.kind === TokenKind.CloseParen) {
      // It's appended to the last node's `raws.after`, so that node has to exist.
      if (this.lastOfCurrent() === null) {
        throw new ThrownValueParserParseError(true);
      }
    } else {
      this.spaces = true;
    }
    this.position++;
  }

  operator(this: Pinned<ValuesParser>, token: Token): void {
    const textOf = this.textOf(token);
    if ((textOf.length === 1 && textOf[0] === ch("+")) || (textOf.length === 1 && textOf[0] === ch("-"))) {
      const last = this.lastOfCurrent();
      const isSign = last === null || this.values.nodes.room[last].kind === ValueKind.Operator;
      if (isSign) {
        const token = this.token(this.position + 1);
        if (token === null) throw new ThrownValueParserParseError(true);
        if (token.kind === TokenKind.Word) {
          this.splitWord();
          return;
        }
      }
    }
    const value = this.span(token.pos, token.end);
    // `this.currToken[4]`, which is a line.
    const loc = new Source(token.endLine, token.line, [token.line, token.column]);
    this.newNode(ValueKind.Operator, value, loc);
    this.position++;
  }

  parenOpen(this: Pinned<ValuesParser>, token: Token): void {
    const position = this.position >>> 0;
    if (!(searchBy(this.values.unclosedParens.all(), x => orderOf(x, position)) instanceof ThrownUsize))
      throw new ThrownValueParserParseError(true);
    const last = this.lastOfCurrent();
    if (last !== null && this.node(last).kind === ValueKind.Func && this.node(last).unbalanced < 0) {
      this.node(last).unbalanced = 0;
      this.current = last;
    }
    const current = this.node(this.current);
    if (current.unbalanced !== NO_BALANCE) current.unbalanced = (current.unbalanced + 1) | 0;
    this.simple(ValueKind.Paren, token);
  }

  parenClose(this: Pinned<ValuesParser>, token: Token): void {
    this.simple(ValueKind.Paren, token);
    const current = this.current;
    if (this.position + 1 >= this.values.tokens.length) {
      const unbalanced = this.node(current).unbalanced;
      if (unbalanced === NO_BALANCE || unbalanced === 0) return;
    }
    const current2 = this.node(current);
    if (current2.unbalanced !== NO_BALANCE) {
      current2.unbalanced = (current2.unbalanced - 1) | 0;
      if (current2.unbalanced < 0) throw new ThrownValueParserParseError(true);
    }
    const unbalanced = current2.unbalanced;
    if (unbalanced === NO_BALANCE || unbalanced === 0) {
      const outer = this.values.cache.length > 0 ? this.values.cache.pop() : null;
      if (outer !== null) this.current = outer;
    }
  }

  splitWord(this: Pinned<ValuesParser>): void {
    const first = this.token(this.position);
    if (first === null) return;
    const wordStart = first.pos;
    // `/^(?!#([a-z0-9]+))[#{}]/i`
    const textOf = this.textOf(first);
    let noFollow: boolean;
    if (textOf.length >= 1 && (textOf[0] === ch("{") || textOf[0] === ch("}"))) {
      noFollow = true;
    } else if (textOf.length >= 1 && textOf[0] === ch("#")) {
      const rest = cut(textOf, 1);
      noFollow = !(rest.length > 0 && isAsciiAlphanumeric(rest[0]));
    } else {
      noFollow = false;
    }
    if (!noFollow) {
      for (;;) {
        const token = this.token(this.position + 1);
        if (!(token !== null && token.kind === TokenKind.Word)) break;
        this.position++;
      }
    }
    // The positions come from the last token, as if the word started there.
    const current = this.token(this.position);
    if (current === null) return;
    const token = this.token(this.position + 1);
    const nextIsParen = token !== null && token.kind === TokenKind.OpenParen;
    const wordLen = current.end - wordStart;
    const isNumber = numberPrefixLen(this.textOf(current)) !== null;
    // Split before every `@`, except one at the start.
    let ind: usize = 0;
    for (;;) {
      const word = cut(this.text(), wordStart, wordStart + wordLen);
      const index = indexOfFrom(word, letters("@"), ind + 1) ?? wordLen;
      const text = cut(word, ind, index);
      const start = wordStart + ind;
      const end = wordStart + index;
      const loc: Source = new Source((current.pos + (ind >>> 0)) >>> 0, current.line, [
        current.endLine,
        Math.max(((current.column + (index >>> 0)) >>> 0) - 1, 0),
      ]);
      if (startsWithText(text, "@")) {
        this.newNode(ValueKind.AtWord, this.span(start + 1, end), loc);
      } else if (isNumber) {
        const unitStart = numberPrefixLen(text) ?? 0;
        const unit = cut(text, unitStart);
        const mayOccurEarlier =
          unit.length > 0 &&
          (unit[0] === 43 || unit[0] === 45 || unit[0] === 46 || unit[0] === 101 || unit[0] === 69 || (unit[0] >= 48 && unit[0] <= 57));
        // `value.replace(unit, "")` removes the first occurrence, wherever it is. The unit can only occur
        // earlier if it starts with a character that can be part of a number.
        const at = mayOccurEarlier ? indexOf(text, unit) : null;
        let number: [u32, u32];
        if (at !== null && unit.length !== 0 && at !== unitStart) {
          const number2 = pinned(concat(cut(text, 0, at), cut(text, at + unit.length)));
          number = this.values.addText(number2.bytes());
        } else {
          number = this.span(start, start + unitStart);
        }
        const id = this.newNode(ValueKind.Number, number, loc);
        const next = this.span(start + unitStart, end);
        this.node(id).unit = next;
      } else if (nextIsParen) {
        const value = this.span(start, end);
        this.values.cache.push(this.current);
        this.newNode(ValueKind.Func, value, loc);
      } else {
        const isHex = text.length > 1 && text[0] === ch("#");
        const isColor =
          isHex &&
          (text.length === 4 || text.length === 5 || text.length === 7 || text.length === 9) &&
          allFrom(1, text.length, i => isAsciiHexDigit(text[i]));
        const id = this.newNode(ValueKind.Word, this.span(start, end), loc);
        this.node(id).isHex = isHex;
        this.node(id).isColor = isColor;
      }
      if (index === wordLen) break;
      ind = index;
    }
    this.position++;
  }

  /**
   * Resumes from the line of the previous call unless that line is later. Otherwise a value with n lines, and so
   * about n nodes, would take quadratic time.
   */
  lineColumnToIndex(this: Pinned<ValuesParser>, given: [u32, u32]): u32 {
    const [line, column] = given;
    const x = this.line[0] <= line ? this.line : [1, 0];
    const from = x[0];
    let index: usize = x[1];
    for (let i = from; i < line; i++) {
      const indexOfCharPos2 = indexOfCharPos(this.text(), 10, index);
      index = indexOfCharPos2 !== null ? indexOfCharPos2 + 1 : 0;
    }
    this.line = [Math.max(line, 1), index];
    return ((index >>> 0) + column) >>> 0;
  }
}

/** The fields of a node that grouping looks at. */
class NodeToGroup implements Value {
  constructor(
    readonly kind: ValueKind,
    readonly firstByte: u8,
    readonly value: [u32, u32],
    readonly unit: [u32, u32],
    readonly group: u32,
  ) {}
}

class Grouper implements Value {
  constructor(
    public values: Pinned<Values>,
    readonly selectors: Pinned<Selectors>,
    /** The offset of the value's text in `Values::text`. */
    readonly base: usize,
    readonly syntax: Parser,
    public isUnbalanced: boolean,
    readonly stack: Pinned<Stack>,
  ) {}

  node(this: Pinned<Grouper>, id: u32): Pinned<ValueNode> {
    return this.values.nodes.room[id];
  }

  add(this: Pinned<Grouper>, node: Pinned<ValueNode>): u32 {
    "use inline";
    this.values.nodes.push(node.copy());
    return this.values.nodes.length - 1;
  }

  /** Adds a group and derives its position from its children: `fillLocFromChildren`, `fillEmptyChildLocs`. */
  addGroup(this: Pinned<Grouper>, node: Pinned<ValueNode>): u32 {
    const node2 = pinned(node.copy());
    const { nodes, lists } = this.values;
    let hasEmptyGroup: boolean = false;
    const from = node2.groups[0];
    const to = node2.groups[1];
    const groups: Lasting<u32[]> = from <= to && to <= lists.length ? subarray(lists.room, from, to) : [];
    const all: Lasting<u32[]> = [node2.open, node2.close];
    for (const child of all) {
      if (child === 0) continue;
      const nodesChild = nodes.room[child];
      hasEmptyGroup ||= nodesChild.isEmptyGroup();
      const { startOffset: start, endOffset: end } = nodesChild.loc;
      if (start !== NONE && end !== NONE) {
        // `NONE` is `u32::MAX`, so the first child always wins.
        if (start < node2.loc.startOffset) {
          node2.loc.startLine = nodesChild.loc.startLine;
          node2.loc.startOffset = start;
        }
        if (node2.loc.endOffset === NONE || end > node2.loc.endOffset) node2.loc.endOffset = end;
      }
    }
    for (const child of groups) {
      const nodesChild = nodes.room[child];
      hasEmptyGroup ||= nodesChild.isEmptyGroup();
      const { startOffset: start, endOffset: end } = nodesChild.loc;
      if (start !== NONE && end !== NONE) {
        if (start < node2.loc.startOffset) {
          node2.loc.startLine = nodesChild.loc.startLine;
          node2.loc.startOffset = start;
        }
        if (node2.loc.endOffset === NONE || end > node2.loc.endOffset) node2.loc.endOffset = end;
      }
    }
    if (hasEmptyGroup && node2.loc.startOffset !== NONE) {
      const from2 = node2.groups[0];
      const to = node2.groups[1];
      const groups: Lasting<u32[]> = from2 <= to && to <= lists.length ? subarray(lists.room, from2, to) : [];
      const all: Lasting<u32[]> = [node2.open, node2.close];
      for (const child of all) {
        if (child === 0) continue;
        nodes.room[child].fillEmptyLoc(node2.loc);
      }
      for (const child of groups) {
        nodes.room[child].fillEmptyLoc(node2.loc);
      }
    }
    return this.add(node2);
  }

  /**
   * Returns the range between the parentheses of the function whose `group` is `group`, relative to the start of the
   * value.
   */
  argumentsRange(this: Pinned<Grouper>, group: u32): [usize, usize] | null {
    const group2 = this.node(group);
    if (group2.kind !== ValueKind.ParenGroup || group2.open === 0 || group2.close === 0) return null;
    const sourceIndex = this.node(group2.open).loc.getSourceIndex();
    if (sourceIndex === null) return null;
    const x = sourceIndex + 1;
    const sourceIndex2 = this.node(group2.close).loc.getSourceIndex();
    if (sourceIndex2 === null) return null;
    return [x, sourceIndex2];
  }

  /**
   * Makes a `value-comma_group` from `self.values.group[start..]` and applies `flattenGroups`: a group of one node
   * is replaced by that node.
   */
  takeCommaGroup(this: Pinned<Grouper>, start: usize): u32 {
    if (this.values.group.length - start === 1) {
      const only = this.values.group.room[start];
      this.values.group.truncate(start);
      return only;
    }
    const groups = this.values.addListFromGroup(start);
    const base = pinned(ValueNode.new(ValueKind.CommaGroup));
    return this.addGroup(
      new ValueNode(
        base.kind,
        base.firstByte,
        base.value,
        base.unit,
        base.isHex,
        base.isColor,
        base.inline,
        base.before,
        base.group,
        base.open,
        base.close,
        groups,
        base.selector,
        base.loc.copy(),
        base.hasEnd,
        base.firstChild,
        base.lastChild,
        base.nextSibling,
        base.unbalanced,
      ),
    );
  }

  /** `parseNestedValue` and `parseValueNode` for the container `id`, then `flattenGroups` on the result. */
  groupNodesOf(this: Pinned<Grouper>, id: u32): u32 {
    if (!this.stack.hasRoom()) return 0;
    // A group of one node is replaced by that node.
    const only = this.node(this.node(id).firstChild);
    if (only.nextSibling === 0) {
      const kind = only.kind;
      if (kind === ValueKind.Word || kind === ValueKind.String || kind === ValueKind.AtWord || kind === ValueKind.Operator)
        return this.node(id).firstChild;
    }
    // Group the nested functions first.
    let child: u32 = this.node(id).firstChild;
    while (child !== 0) {
      if (this.node(child).kind === ValueKind.Func) {
        const group = this.groupNodesOf(child);
        this.values.nodes.room[child].group = group;
        const loc = pinned(this.node(child).loc.copy());
        this.values.nodes.room[group].fillEmptyLoc(loc);
      }
      child = this.node(child).nextSibling;
    }
    // The number of children, and the last two.
    let len: usize = 0;
    let last: u32 = 0;
    let beforeLast: u32 = 0;
    let child2: u32 = this.node(id).firstChild;
    while (child2 !== 0) {
      len++;
      beforeLast = last;
      last = child2;
      child2 = this.node(child2).nextSibling;
    }
    // True if the list ends with a comma, a comment and the closing `)`.
    const endsWithCommentAndParen =
      len >= 3 &&
      this.node(beforeLast).kind === ValueKind.Comment &&
      this.node(last).kind === ValueKind.Paren &&
      this.node(last).firstByte === ch(")");
    const parensStart = this.values.openParens.length;
    const groupsStart = this.values.groups.length;
    const groupStart = this.values.group.length;
    this.values.openParens.push(new OpenParen(0, groupsStart, groupStart));
    let next: u32 = this.node(id).firstChild;
    const end = len;
    for (let i = 0; i < end; i++) {
      const id = next;
      const node = this.node(id);
      next = node.nextSibling;
      const node2: NodeToGroup = new NodeToGroup(node.kind, node.firstByte, node.value, node.unit, node.group);
      if (
        this.syntax === Parser.Scss &&
        node2.kind === ValueKind.Number &&
        isText(this.values.withText(node2.unit), "..") &&
        endsWithText(this.values.withText(node2.value), ".")
      ) {
        const unit = this.values.addText(letters("..."));
        const node = this.values.nodes.room[id];
        node.value = [node.value[0], (node.value[1] - 1) >>> 0];
        node.unit = unit;
      }
      if (node2.kind === ValueKind.Func) {
        const isSelector = isText(this.values.withText(node2.value), "selector");
        const isUrl = isText(this.values.withText(node2.value), "url");
        if (isSelector) {
          const argumentsRange = this.argumentsRange(node2.group);
          if (argumentsRange !== null) {
            const [start, end] = argumentsRange;
            const from = this.base + start;
            const to = this.base + end;
            const text = from <= to && to <= this.values.text.length ? cut(this.values.text.room, from, to) : NOTHING;
            const selector = this.selectors.parse(text, this.stack);
            const base = pinned(ValueNode.new(ValueKind.Selector));
            const selector2 = pinned(
              new ValueNode(
                base.kind,
                base.firstByte,
                base.value,
                base.unit,
                base.isHex,
                base.isColor,
                base.inline,
                base.before,
                base.group,
                base.open,
                base.close,
                base.groups,
                selector,
                base.loc.copy(),
                base.hasEnd,
                base.firstChild,
                base.lastChild,
                base.nextSibling,
                base.unbalanced,
              ),
            );
            selector2.loc.sourceIndex = start >>> 0;
            const selector3 = this.add(selector2);
            const next = this.values.addList([selector3]);
            this.values.nodes.room[node2.group].groups = next;
          }
        }
        if (isUrl && this.node(node2.group).kind === ValueKind.ParenGroup) {
          const range = this.argumentsRange(node2.group);
          // Scan the contents of the parentheses, including the members of comma groups.
          let hasInterpolation: boolean = false;
          let hasStringOrFunction: boolean = false;
          let first: u32 | null = null;
          let previous: u32 | null = null;
          for (const group of this.values.withGroups(node2.group)) {
            if (this.node(group).kind === ValueKind.CommaGroup) {
              for (const item of this.values.withGroups(group)) {
                const values = this.values;
                const node = values.node(item);
                const isWord = node.kind === ValueKind.Word;
                const holds =
                  isWord &&
                  isText(values.withText(node.value), "{") &&
                  isSomeAnd(
                    previous,
                    it => values.node(it).kind === ValueKind.Word && endsWithText(values.withText(values.node(it).value), "#"),
                  );
                hasInterpolation ||= holds;
                const kind = node.kind;
                hasStringOrFunction ||=
                  kind === ValueKind.String || (kind === ValueKind.Func && !endsWithText(values.withText(node.value), "\\"));
                first = first ?? item;
                previous = item;
              }
            } else {
              const values = this.values;
              const node = values.node(group);
              const isWord = node.kind === ValueKind.Word;
              const holds =
                isWord &&
                isText(values.withText(node.value), "{") &&
                isSomeAnd(
                  previous,
                  it => values.node(it).kind === ValueKind.Word && endsWithText(values.withText(values.node(it).value), "#"),
                );
              hasInterpolation ||= holds;
              const kind = node.kind;
              hasStringOrFunction ||=
                kind === ValueKind.String || (kind === ValueKind.Func && !endsWithText(values.withText(node.value), "\\"));
              first = first ?? group;
              previous = group;
            }
          }
          const isScssVariable =
            this.syntax === Parser.Scss &&
            isSomeAnd(first, it => this.node(it).kind === ValueKind.Word && startsWithText(this.values.withText(this.node(it).value), "$"));
          if ((hasInterpolation || (!hasStringOrFunction && !isScssVariable)) && range !== null) {
            const [start, end] = range;
            const from = this.base + start;
            const to = this.base + end;
            const inner = from <= to && to <= this.values.text.length ? cut(this.values.text.room, from, to) : NOTHING;
            const skipped = inner.length - trimJsWhitespaceStart(inner).length;
            const start2 = this.base + start + skipped;
            const base = pinned(ValueNode.new(ValueKind.Text));
            const text = this.add(
              new ValueNode(
                base.kind,
                base.firstByte,
                /* value */ [start2 >>> 0, (start2 + trimJsWhitespace(inner).length) >>> 0],
                base.unit,
                base.isHex,
                base.isColor,
                base.inline,
                base.before,
                base.group,
                base.open,
                base.close,
                base.groups,
                base.selector,
                base.loc.copy(),
                base.hasEnd,
                base.firstChild,
                base.lastChild,
                base.nextSibling,
                base.unbalanced,
              ),
            );
            const next = this.values.addList([text]);
            this.values.nodes.room[node2.group].groups = next;
          }
        }
      }
      switch (node2.kind) {
        case ValueKind.Paren: {
          if (node2.firstByte === ch("(")) {
            this.values.openParens.push(new OpenParen(id, this.values.groups.length, this.values.group.length));
            break;
          }
          if (this.values.openParens.length < parensStart + 2) {
            this.isUnbalanced = true;
            continue;
          }
          if (this.values.openParens.length === 0) continue;
          const paren = this.values.openParens.pop();
          if (this.values.group.length > paren.groupStart) {
            const last = this.takeCommaGroup(paren.groupStart);
            this.values.groups.push(last);
          }
          const groups = this.values.addListFromGroups(paren.groupsStart);
          const base = pinned(ValueNode.new(ValueKind.ParenGroup));
          const group = this.addGroup(
            new ValueNode(
              base.kind,
              base.firstByte,
              base.value,
              base.unit,
              base.isHex,
              base.isColor,
              base.inline,
              base.before,
              base.group,
              paren.open,
              /* close */ id,
              groups,
              base.selector,
              base.loc.copy(),
              base.hasEnd,
              base.firstChild,
              base.lastChild,
              base.nextSibling,
              base.unbalanced,
            ),
          );
          this.values.group.push(group);
          break;
        }
        case ValueKind.Comma:
          if (i + 3 === len && endsWithCommentAndParen) continue;
          if (this.values.openParens.length > 0) {
            const paren = this.values.openParens.room[this.values.openParens.length - 1];
            const group = this.takeCommaGroup(paren.groupStart);
            this.values.groups.push(group);
          }
          break;
        default:
          this.values.group.push(id);
      }
    }
    // An unclosed parenthesis can't get here. Its groups would be lost, as in Prettier.
    if (this.values.openParens.length > 0) {
      const paren = this.values.openParens.room[this.values.openParens.length - 1];
      if (this.values.group.length > paren.groupStart) {
        const last = this.takeCommaGroup(paren.groupStart);
        this.values.groups.push(last);
      }
    }
    this.values.openParens.truncate(parensStart);
    this.values.group.truncate(groupStart);
    if (this.values.groups.length - groupsStart === 1) {
      const only = this.values.groups.room[groupsStart];
      this.values.groups.truncate(groupsStart);
      return only;
    }
    const groups = this.values.addListFromGroups(groupsStart);
    const base = pinned(ValueNode.new(ValueKind.ParenGroup));
    return this.addGroup(
      new ValueNode(
        base.kind,
        base.firstByte,
        base.value,
        base.unit,
        base.isHex,
        base.isColor,
        base.inline,
        base.before,
        base.group,
        base.open,
        base.close,
        groups,
        base.selector,
        base.loc.copy(),
        base.hasEnd,
        base.firstChild,
        base.lastChild,
        base.nextSibling,
        base.unbalanced,
      ),
    );
  }
}

function fixValueWordLoc(value: Bytes, index: u32): u32 {
  if ((value.length === 1 && value[0] === ch("-")) || isText(value, "--")) return index;
  if (value.length >= 2 && value[0] === ch("-") && value[1] === ch("-")) return Math.max(index - 2, 0);
  if (value.length >= 1 && value[0] === ch("-")) return Math.max(index - 1, 0);
  return index;
}
