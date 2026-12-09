"use on demand";
"use among threads";
import { Buf, listed } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiDigit, isAsciiHexDigit, isSame, isText } from "../../../rust/bytes.ts";
import { Ref, orderOf } from "../../../rust/core.ts";
import { indexOfInterestingCharacterInStringLiteral } from "../../../rust/highway.ts";
import { saturatingAddU32, saturatingMulU32, toDigit } from "../../../rust/integers.ts";
import { anyFrom, either } from "../../../rust/lists.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { bitOf, ch, int, letters } from "dough";
import { jsStringToNumber } from "../../bun-core/fmt.ts";
import { containsChar, immutableCountChar, indexOf, indexOfAny, indexOfCharUsize } from "../../bun-core/string/immutable.ts";
import { isJsWhitespace } from "../../bun-core/string/immutable/whitespace.ts";
import { wtf8CodepointAt } from "../../bun-core/string/immutable/wtf8-text.ts";
import { isIdentifierStart, isTypeScriptIdentifierPart } from "../../bun-core/string/index.ts";
import { OF_TEXT_TABLE } from "../../common/tables.ts";
import { FormatErrorKind, ThrownFormatError } from "../index.ts";
import { stringWidth } from "../ir/width.ts";
import { isLineAfterElementEmpty } from "../js/utils/array.ts";
import { formatTrimmedNumber } from "../js/utils/number.ts";
import { isCanonicalSimpleNumber, isEs5IdentifierName, isSimpleNumber } from "../js/utils/string.ts";
import { type Config, Parser } from "./index.ts";
import { QuoteProperties, type QuoteStyle, flavorIsOxfmt, quoteStyleAsByte, quoteStyleOther } from "../options.ts";
import { Message, SyntaxError } from "../syntax-error.ts";
import { isNextLineEmpty, makeString } from "../text.ts";
import { numberToString } from "../../lint/utils/text.ts";
import { CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";

const COMMENT_TABLE: Bytes = listed([226, 128]);

export const enum Kind {
  Object,
  Array,
  String,
  Number,
  /** `null`, `true`, `false`, `NaN`, `Infinity`, `undefined`. As a name, any identifier. */
  Identifier,
  /** A template without substitutions. */
  Template,
  /** `+` or `-`. The next node is the operand. */
  Unary,
  /** The empty slot between two commas in an array. */
  Hole,
}

/** The width of a node that can't be on one line. */
export const MUST_BREAK: u32 = 0xffffffff;

/** An empty line follows the property or element, and another property or element follows that. */
export const BLANK_AFTER: u8 = 1 << 0;

/** The output differs from the source text. */
export const REWRITTEN: u8 = 1 << 1;

/** An array of numbers: each line gets as many as fit. */
export const CONCISE: u8 = 1 << 2;

/** With `quoteProps: "consistent"`: one of the object's names needs its quotes, so all get them. */
const QUOTED_NAMES: u8 = 1 << 3;

/** A name that's a string and is printed without its quotes. */
export const UNQUOTED: u8 = 1 << 4;

/** A name that isn't a string and is printed in quotes. */
export const QUOTED: u8 = 1 << 5;

/** There's a line break between the `{` and the first name. */
export const BREAK_AFTER_OPEN: u8 = 1 << 6;

/** An array of more than one object or of more than one array, each with more than one entry. */
export const MATRIX: u8 = 1 << 7;

export class Node implements Value {
  constructor(
    readonly start: u32,
    readonly end: u32,
    /** The index of the node after this one and everything in it. */
    readonly next: u32,
    /** The number of properties or elements. */
    readonly count: u32,
    /** Its width in columns on one line, or `MUST_BREAK`. */
    readonly width: u32,
    readonly kind: Kind,
    readonly flags: u8,
  ) {}

  withNext(value: u32): Node {
    "use inline";
    return new Node(this.start, this.end, /* next */ value, this.count, this.width, this.kind, this.flags);
  }

  withCount(value: u32): Node {
    "use inline";
    return new Node(this.start, this.end, this.next, /* count */ value, this.width, this.kind, this.flags);
  }

  withEnd(value: u32): Node {
    "use inline";
    return new Node(this.start, /* end */ value, this.next, this.count, this.width, this.kind, this.flags);
  }

  withWidth(value: u32): Node {
    "use inline";
    return new Node(this.start, this.end, this.next, this.count, /* width */ value, this.kind, this.flags);
  }

  withFlags(value: u8): Node {
    "use inline";
    return new Node(this.start, this.end, this.next, this.count, this.width, this.kind, /* flags */ value);
  }

  has(flag: u8): boolean {
    return (this.flags & flag) !== 0;
  }

  isContainer(): boolean {
    "use inline";
    const kind = this.kind;
    if (kind === Kind.Object || kind === Kind.Array) return true;
    return false;
  }
}

export function ownerCmp(self: Owner, other: Owner): int {
  return orderOf(self, other);
}

/**
 * A comment's possible owner: a node, or a property, which isn't a node here. ESTree's `ObjectProperty` is identified
 * by its name.
 */
export type Owner = u32;

/** Prettier's `undefined`, and the document as a whole. */
export const OWNER_NONE: Owner = 0xffffffff;

export function ownerNode(index: u32): Owner {
  return (index << 1) >>> 0;
}

/** `name` is the name's index. */
export function ownerProperty(name: u32): Owner {
  "use inline";
  return ((name << 1) | 1) >>> 0;
}

export function ownerIsProperty(self: Owner): boolean {
  "use inline";
  return self !== OWNER_NONE && (self & 1) === 1;
}

/** The index of the node, or of the property's name. */
export function ownerIndex(self: Owner): usize {
  return self >>> 1;
}

export class Comment implements Value {
  constructor(
    readonly start: u32,
    readonly end: u32,
    readonly isBlock: boolean,
    /** The innermost node that contains it. */
    readonly enclosing: Owner,
    /** That node's children before and after it. */
    readonly preceding: Owner,
    readonly following: Owner,
  ) {}

  withFollowing(value: Owner): Comment {
    "use inline";
    return new Comment(this.start, this.end, this.isBlock, this.enclosing, this.preceding, /* following */ value);
  }
}

/** The kinds of an array's elements read so far. */
const enum ElementKinds {
  /** No elements yet. */
  Unknown,
  /** Numbers, with or without a sign. */
  Numbers,
  /** All are objects or all are arrays, and each has more than one entry. */
  Containers,
  Mixed,
}

/** A container whose end hasn't been seen yet. */
class Open implements Value {
  constructor(
    readonly node: u32,
    readonly count: u32,
    /** The sum of its contents' widths. */
    readonly width: u32,
    /** The last value, if it isn't a hole. */
    readonly lastValue: u32 | null,
    /** The last property or element that isn't a hole. */
    readonly lastChild: Owner,
    /** The name of the property being read. */
    readonly name: u32,
    readonly isLastHole: boolean,
    /** Only for an array. */
    readonly elements: ElementKinds,
    readonly hasBlank: boolean,
    /** Only for an object: one of the names is a string that needs its quotes. */
    readonly requiresQuotes: boolean,
  ) {}

  withCount(value: u32): Open {
    "use inline";
    return new Open(
      this.node,
      /* count */ value,
      this.width,
      this.lastValue,
      this.lastChild,
      this.name,
      this.isLastHole,
      this.elements,
      this.hasBlank,
      this.requiresQuotes,
    );
  }

  withLastValue(value: u32 | null): Open {
    "use inline";
    return new Open(
      this.node,
      this.count,
      this.width,
      value,
      this.lastChild,
      this.name,
      this.isLastHole,
      this.elements,
      this.hasBlank,
      this.requiresQuotes,
    );
  }

  withIsLastHole(value: boolean): Open {
    "use inline";
    return new Open(
      this.node,
      this.count,
      this.width,
      this.lastValue,
      this.lastChild,
      this.name,
      /* isLastHole */ value,
      this.elements,
      this.hasBlank,
      this.requiresQuotes,
    );
  }

  withElements(value: ElementKinds): Open {
    "use inline";
    return new Open(
      this.node,
      this.count,
      this.width,
      this.lastValue,
      this.lastChild,
      this.name,
      this.isLastHole,
      /* elements */ value,
      this.hasBlank,
      this.requiresQuotes,
    );
  }

  withWidth(value: u32): Open {
    "use inline";
    return new Open(
      this.node,
      this.count,
      /* width */ value,
      this.lastValue,
      this.lastChild,
      this.name,
      this.isLastHole,
      this.elements,
      this.hasBlank,
      this.requiresQuotes,
    );
  }

  withLastChild(value: Owner): Open {
    "use inline";
    return new Open(
      this.node,
      this.count,
      this.width,
      this.lastValue,
      /* lastChild */ value,
      this.name,
      this.isLastHole,
      this.elements,
      this.hasBlank,
      this.requiresQuotes,
    );
  }

  withHasBlank(value: boolean): Open {
    "use inline";
    return new Open(
      this.node,
      this.count,
      this.width,
      this.lastValue,
      this.lastChild,
      this.name,
      this.isLastHole,
      this.elements,
      /* hasBlank */ value,
      this.requiresQuotes,
    );
  }

  withName(value: u32): Open {
    "use inline";
    return new Open(
      this.node,
      this.count,
      this.width,
      this.lastValue,
      this.lastChild,
      /* name */ value,
      this.isLastHole,
      this.elements,
      this.hasBlank,
      this.requiresQuotes,
    );
  }

  withRequiresQuotes(value: boolean): Open {
    "use inline";
    return new Open(
      this.node,
      this.count,
      this.width,
      this.lastValue,
      this.lastChild,
      this.name,
      this.isLastHole,
      this.elements,
      this.hasBlank,
      /* requiresQuotes */ value,
    );
  }
}

export class Tree implements Value {
  constructor(
    readonly nodes: Inline<Pinned<Vec<Node>>>,
    readonly comments: Inline<Pinned<Vec<Comment>>>,
    readonly open: Inline<Pinned<Vec<Open>>>,
    /** For text that has to be built to measure its width. */
    readonly scratch: Inline<Pinned<Buf>>,
  ) {}

  static default(): Tree {
    "use inline";
    return new Tree(/* nodes */ new Vec<Node>(), /* comments */ new Vec<Comment>(), new Vec<Open>(), /* scratch */ new Buf());
  }
}

class Reader implements Value {
  constructor(
    public text: Bytes,
    public at: usize,
    readonly config: Pinned<Config>,
    readonly tree: Pinned<Tree>,
    /** The number of line breaks that `Reader.skipTrivia` has skipped since the last reset. */
    public lineBreaks: u32,
    /** The same for U+2028 and U+2029, which end a line for the check that the next line is empty. */
    public lineSeparators: u32,
    /** The comments from this index on don't know what follows them yet. */
    public unresolved: usize,
    /** Set when the reader stops at a token that may be valid on its own, because a different token must come first. */
    public expected: Message | null,
  ) {}

  /** The error at the position where the reader stopped, right before the token it rejects. */
  reason(this: Pinned<Reader>): SyntaxError {
    "use cold";
    const rest = this.at <= this.text.length ? cut(this.text, this.at) : NOTHING;
    const expected = this.expected;
    const x = rest.length === 0;
    if (expected !== null && !x) return new SyntaxError(expected, this.at >>> 0);
    // A sign's width, which includes its operand, is only set once the operand has been read.
    const all = this.tree.nodes.all();
    const count = Math.min(all.length, 2);
    const isAfterSign = anyFrom(0, count, i => {
      const it = all[all.length - 1 - i];
      return it.kind === Kind.Unary && it.width === 0;
    });
    let message: Message;
    if (rest.length === 0) {
      message = Message.UnexpectedEnd;
    } else if (isAfterSign) {
      message = Message.UnexpectedToken;
    } else if (rest.length >= 1 && (rest[0] === ch('"') || rest[0] === ch("'"))) {
      const quote = rest[0];
      const string_ = cut(rest, 1);
      let at: usize = 0;
      for (;;) {
        if (at >= string_.length) break;
        const it = string_[at];
        if (!(it !== 10 && it !== quote)) break;
        at += 1 + bitOf(string_[at] === ch("\\"));
      }
      if (at < string_.length && string_[at] === quote) message = Message.InvalidEscapeSequence;
      else message = Message.UnclosedString;
    } else if (rest.length >= 2 && rest[0] === ch("/") && rest[1] === ch("*")) {
      message = Message.UnclosedComment;
    } else if (this.tree.open.length === 0 && this.tree.nodes.length !== 0) {
      message = Message.ExpectedEndOfFile;
    } else {
      message = Message.UnexpectedToken;
    }
    return new SyntaxError(message, this.at >>> 0);
  }

  expects(this: Pinned<Reader>, message: Message): void {
    "use cold";
    this.expected = message;
  }

  peek(this: Pinned<Reader>): u8 | null {
    "use inline";
    const at = this.at;
    return at < this.text.length ? this.text[at] : null;
  }

  run(this: Pinned<Reader>): void {
    this.skipTrivia(OWNER_NONE, OWNER_NONE);
    if (this.at === this.text.length) return;
    let state: State = { kind: StateKind.Value };
    for (;;) {
      let state3: State;
      switch (state.kind) {
        case StateKind.Value:
          state3 = this.value();
          break;
        case StateKind.NameOrEnd:
          state3 = this.nameOrEnd();
          break;
        case StateKind.ElementOrEnd:
          state3 = this.elementOrEnd();
          break;
        case StateKind.AfterValue: {
          const index = state.value;
          if (this.tree.open.length === 0) {
            this.skipTrivia(OWNER_NONE, ownerNode(index));
            if (this.at === this.text.length) return;
            this.expects(Message.ExpectedEndOfFile);
            throw new ThrownParserSyntaxError(true);
          }
          state3 = this.afterValue(index);
          break;
        }
      }
      state = state3 as State;
    }
  }

  /** Whitespace and comments. For `enclosing` and `preceding`, see `Comment`. */
  skipTrivia(this: Pinned<Reader>, enclosing: Owner, preceding: Owner): void {
    "use inline";
    let at: usize = this.at;
    for (;;) {
      const at2 = at;
      if (at2 < this.text.length && (this.text[at2] === ch(" ") || this.text[at2] === 9)) {
        at++;
      } else if (at2 < this.text.length && this.text[at2] === 10) {
        at++;
        this.lineBreaks = (this.lineBreaks + 1) >>> 0;
      } else if (
        at2 < this.text.length &&
        (this.text[at2] === 11 || this.text[at2] === 12 || this.text[at2] === ch("/") || this.text[at2] >= 128)
      ) {
        this.at = at;
        if (!this.rareTrivia(enclosing, preceding)) return;
        at = this.at;
      } else {
        this.at = at;
        return;
      }
    }
  }

  /** A comment, or whitespace other than a space, a tab or a line break. Returns true if there is one. */
  rareTrivia(this: Pinned<Reader>, enclosing: Owner, preceding: Owner): boolean {
    "use cold";
    const peek = this.peek();
    if (peek !== null && peek === ch("/")) {
      this.comment(enclosing, preceding);
    } else if (peek !== null && peek >= 128) {
      const [c, len]: [u32, usize] = wtf8CodepointAt(this.text, this.at);
      if (!isJsWhitespace(c)) return false;
      this.lineSeparators = (this.lineSeparators + bitOf(c === 8232 || c === 8233)) >>> 0;
      this.at += len;
    } else {
      this.at++;
    }
    return true;
  }

  comment(this: Pinned<Reader>, enclosing: Owner, preceding: Owner): void {
    "use cold";
    const start = this.at;
    const from = start + 2;
    const rest = from <= this.text.length ? cut(this.text, from) : NOTHING;
    const at = start + 1;
    let len: usize;
    let isBlock: boolean;
    if (at < this.text.length && this.text[at] === ch("/")) {
      let len2: usize = indexOfCharUsize(rest, 10) ?? rest.length;
      // U+2028 and U+2029 also end a line.
      const at2 = indexOf(cut(rest, 0, len2), COMMENT_TABLE);
      if (at2 !== null) {
        const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([at2, len2]);
        const refFrom = ref.value[0];
        const end = ref.value[1];
        let separator: usize | null = null;
        for (let item = refFrom; item < end; item++) {
          const to = item + 3;
          if (
            item <= to &&
            to <= rest.length &&
            to - item === 3 &&
            rest[item] === 226 &&
            rest[item + 1] === 128 &&
            (rest[item + 2] === 168 || rest[item + 2] === 169)
          ) {
            separator = item;
            break;
          }
        }
        if (separator !== null) len2 = separator;
      }
      len = len2;
      isBlock = false;
    } else if (at < this.text.length && this.text[at] === ch("*")) {
      const index = indexOf(rest, letters("*/"));
      if (index === null) throw new ThrownParserSyntaxError(true);
      const len2 = index + 2;
      const more = immutableCountChar(cut(rest, 0, len2), 10) >>> 0;
      this.lineBreaks = (this.lineBreaks + more) >>> 0;
      len = len2;
      isBlock = true;
    } else {
      throw new ThrownParserSyntaxError(true);
    }
    this.at = start + 2 + len;
    this.tree.comments.push(new Comment(start >>> 0, /* end */ this.at >>> 0, isBlock, enclosing, preceding, /* following */ OWNER_NONE));
  }

  /** `owner` is about to be read. */
  resolveFollowing(this: Pinned<Reader>, owner: Owner): void {
    "use inline";
    if (this.unresolved !== this.tree.comments.length) {
      const all = this.tree.comments.all();
      for (let i = this.unresolved; i < all.length; i++) all[i] = all[i].withFollowing(owner);
      this.unresolved = this.tree.comments.length;
    }
  }

  push(this: Pinned<Reader>, kind: Kind, start: usize, width: u32, flags: u8): u32 {
    const index = this.tree.nodes.length;
    this.tree.nodes.push(new Node(start >>> 0, /* end */ this.at >>> 0, /* next */ index + 1, /* count */ 0, width, kind, flags));
    return index;
  }

  open(this: Pinned<Reader>, kind: Kind): Owner {
    const start = this.at;
    this.at++;
    const node = this.push(kind, start, 0, 0);
    this.tree.open.push(
      new Open(
        node,
        /* count */ 0,
        /* width */ 0,
        /* lastValue */ null,
        /* lastChild */ OWNER_NONE,
        /* name */ 0,
        /* isLastHole */ false,
        /* elements */ ElementKinds.Unknown,
        /* hasBlank */ false,
        /* requiresQuotes */ false,
      ),
    );
    return ownerNode(node);
  }

  value(this: Pinned<Reader>): State {
    this.resolveFollowing(ownerNode(this.tree.nodes.length));
    const quote = this.peek();
    if (quote === null) throw new ThrownParserSyntaxError(true);
    switch (quote) {
      case ch("{"): {
        const object = this.open(Kind.Object);
        this.lineBreaks = 0;
        this.lineSeparators = 0;
        this.skipTrivia(object, OWNER_NONE);
        return { kind: StateKind.NameOrEnd };
      }
      case ch("["): {
        const array = this.open(Kind.Array);
        this.skipTrivia(array, OWNER_NONE);
        return { kind: StateKind.ElementOrEnd };
      }
      case ch('"'):
      case ch("'"):
        return { kind: StateKind.AfterValue, value: this.string(quote) };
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
      case ch("."):
        return { kind: StateKind.AfterValue, value: this.number() };
      case ch("`"):
        return { kind: StateKind.AfterValue, value: this.template() };
      case ch("+"):
      case ch("-"): {
        const start = this.at;
        this.at++;
        const unary = this.push(Kind.Unary, start, 0, 0);
        this.skipTrivia(ownerNode(unary), OWNER_NONE);
        this.resolveFollowing(ownerNode((unary + 1) >>> 0));
        const peek: u8 | null = this.peek();
        let operand: u32;
        if (peek !== null && ((peek >= ch("0") && peek <= ch("9")) || peek === ch("."))) {
          operand = this.number();
        } else {
          const operand2 = this.identifier();
          const sourceOf: Bytes = this.sourceOf(operand2);
          if (!(isText(sourceOf, "Infinity") || isText(sourceOf, "NaN"))) {
            this.at = this.tree.nodes.room[operand2].start;
            throw new ThrownParserSyntaxError(true);
          }
          operand = operand2;
        }
        const operand2 = this.tree.nodes.room[operand];
        // `JSON.stringify` never prints a `+`.
        const sign = bitOf(!(this.config.isStringify() && this.text[start] === ch("+")));
        this.tree.nodes.room[unary] = this.tree.nodes.room[unary].withEnd(operand2.end);
        this.tree.nodes.room[unary] = this.tree.nodes.room[unary].withNext(operand2.next);
        this.tree.nodes.room[unary] = this.tree.nodes.room[unary].withWidth(saturatingAddU32(operand2.width, sign));
        return { kind: StateKind.AfterValue, value: unary };
      }
      default: {
        const identifier = this.identifier();
        const sourceOf: Bytes = this.sourceOf(identifier);
        if (
          isText(sourceOf, "null") ||
          isText(sourceOf, "true") ||
          isText(sourceOf, "false") ||
          isText(sourceOf, "Infinity") ||
          isText(sourceOf, "NaN") ||
          isText(sourceOf, "undefined")
        ) {
          return { kind: StateKind.AfterValue, value: identifier };
        }
        this.at = this.tree.nodes.room[identifier].start;
        this.tree.nodes.truncate(identifier);
        throw new ThrownParserSyntaxError(true);
      }
    }
  }

  sourceOf(this: Pinned<Reader>, node: u32): Bytes {
    "use inline";
    const node2 = this.tree.nodes.room[node];
    return cut(this.text, node2.start, node2.end);
  }

  nameOrEnd(this: Pinned<Reader>): State {
    if (this.peek() === ch("}")) return this.close();
    const isFirst = this.tree.open.length > 0 && this.tree.open.room[this.tree.open.length - 1].count === 0;
    if (isFirst && (this.lineBreaks > 0 || (this.lineSeparators > 0 && lineSeparatorAfterTheBraceCounts(this.config)))) {
      if (this.tree.open.length === 0) throw new ThrownParserSyntaxError(true);
      const open = this.tree.open.room[this.tree.open.length - 1].node;
      this.tree.nodes.room[open] = this.tree.nodes.room[open].withFlags(this.tree.nodes.room[open].flags | BREAK_AFTER_OPEN);
    }
    this.resolveFollowing(ownerProperty(this.tree.nodes.length));
    const quote = this.peek();
    if (quote === null) throw new ThrownParserSyntaxError(true);
    let name: u32;
    switch (quote) {
      case ch('"'):
      case ch("'"):
        name = this.string(quote);
        break;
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
      case ch("."):
        name = this.number();
        break;
      default:
        name = this.identifier();
    }
    this.withName(name);
    this.skipTrivia(ownerProperty(name), ownerNode(name));
    if (this.peek() !== ch(":")) {
      this.expects(Message.ExpectedColon);
      throw new ThrownParserSyntaxError(true);
    }
    this.at++;
    this.skipTrivia(ownerProperty(name), ownerNode(name));
    return { kind: StateKind.Value };
  }

  /** `index` is the name of a property. */
  withName(this: Pinned<Reader>, index: u32): void {
    const node = this.tree.nodes.room[index];
    let width: u32;
    let requiresQuotes: boolean;
    if (node.kind === Kind.String && this.config.parser !== Parser.Json5) {
      width = node.width;
      requiresQuotes = false;
    } else {
      const printName = this.printName(index);
      width = printName[0];
      requiresQuotes = printName[1];
    }
    const last = this.tree.open.length - 1;
    if (this.tree.open.length > 0) {
      this.tree.open.room[last] = this.tree.open.room[last].withName(index);
      this.tree.open.room[last] = this.tree.open.room[last].withWidth(saturatingAddU32(this.tree.open.room[last].width, width));
      this.tree.open.room[last] = this.tree.open.room[last].withRequiresQuotes(
        either(this.tree.open.room[last].requiresQuotes, requiresQuotes),
      );
    }
  }

  /**
   * Prettier's `printKey`, except for the part that depends on the other names: see [`Reader::close`]. A string is
   * only examined in `json5`. Elsewhere it's left as is. Returns the name's width, and true if it's a string that
   * needs its quotes.
   */
  printName(this: Pinned<Reader>, index: u32): [u32, boolean] {
    const config = this.config;
    const node = this.tree.nodes.room[index];
    const source = cut(this.text, node.start, node.end);
    let width: u32 = node.width;
    let flags: u8 = node.flags;
    let requiresQuotes: boolean = false;
    const alwaysQuotes = config.parser !== Parser.Json5;
    const kind = node.kind;
    switch (kind) {
      case Kind.String: {
        const content = cut(source, 1, source.length - 1);
        if (!isEs5IdentifierName(content)) {
          requiresQuotes = true;
        } else if (config.quoteProperties === QuoteProperties.AsNeeded) {
          flags = (flags | UNQUOTED) & (~REWRITTEN & 255);
          width = stringWidth(content);
        }
        break;
      }
      case Kind.Number:
        if (config.isStringify()) {
          // `String(Number(raw)) === raw`
          const buffer = pinned(numberToString(jsStringToNumber(source)));
          if (isSame(buffer.bytes(), source)) {
            flags |= QUOTED;
            width = (width + 2) >>> 0;
          }
          break;
        }
        if (alwaysQuotes) {
          const printed = formatTrimmedNumber(source);
          if (isSimpleNumber(cowDeref_U8s(printed)) && isCanonicalSimpleNumber(cowDeref_U8s(printed))) {
            flags |= QUOTED;
            width = (width + 2) >>> 0;
          }
          break;
        }
        break;
      case Kind.Identifier:
        if (alwaysQuotes) {
          flags |= QUOTED;
          width = (width + 2) >>> 0;
          break;
        }
        break;
    }
    this.tree.nodes.room[index] = this.tree.nodes.room[index].withWidth(width);
    this.tree.nodes.room[index] = this.tree.nodes.room[index].withFlags(flags);
    return [width, requiresQuotes];
  }

  elementOrEnd(this: Pinned<Reader>): State {
    const peek = this.peek();
    if (peek !== null && peek === ch("]")) return this.close();
    if (peek !== null && peek === ch(",")) {
      // `JSON.stringify` prints `null`.
      this.push(Kind.Hole, this.at, 0, 0);
      this.at++;
      const last = this.tree.open.length - 1;
      if (this.tree.open.length === 0) throw new ThrownParserSyntaxError(true);
      this.tree.open.room[last] = this.tree.open.room[last].withCount((this.tree.open.room[last].count + 1) >>> 0);
      this.tree.open.room[last] = this.tree.open.room[last].withLastValue(null);
      this.tree.open.room[last] = this.tree.open.room[last].withIsLastHole(true);
      this.tree.open.room[last] = this.tree.open.room[last].withElements(ElementKinds.Mixed);
      const array = ownerNode(this.tree.open.room[last].node);
      const preceding = this.tree.open.room[last].lastChild;
      this.skipTrivia(array, preceding);
      return { kind: StateKind.ElementOrEnd };
    }
    return { kind: StateKind.Value };
  }

  /** `value` is complete. It's in a container. */
  afterValue(this: Pinned<Reader>, value: u32): State {
    const node = this.tree.nodes.room[value];
    const last = this.tree.open.length - 1;
    if (this.tree.open.length === 0) throw new ThrownParserSyntaxError(true);
    const container = this.tree.nodes.room[this.tree.open.room[last].node].kind;
    if (container === Kind.Array) {
      const lastValue = this.tree.open.room[last].lastValue;
      const previous = lastValue !== null ? this.tree.nodes.room[lastValue].kind : null;
      const isLikePrevious = node.isContainer() && node.count > 1 && (previous === null || previous === node.kind);
      const kind = node.kind;
      let isNumber: boolean;
      if (kind === Kind.Number) {
        isNumber = true;
      } else if (kind === Kind.Unary) {
        const at = value + 1;
        isNumber = at < this.tree.nodes.length && this.tree.nodes.room[at].kind === Kind.Number;
      } else {
        isNumber = false;
      }
      const elements = this.tree.open.room[last].elements;
      this.tree.open.room[last] = this.tree.open.room[last].withElements(
        (elements === ElementKinds.Unknown || elements === ElementKinds.Numbers) && isNumber
          ? ElementKinds.Numbers
          : (elements === ElementKinds.Unknown || elements === ElementKinds.Containers) && isLikePrevious
            ? ElementKinds.Containers
            : ElementKinds.Mixed,
      );
    }
    this.tree.open.room[last] = this.tree.open.room[last].withCount((this.tree.open.room[last].count + 1) >>> 0);
    this.tree.open.room[last] = this.tree.open.room[last].withWidth(saturatingAddU32(this.tree.open.room[last].width, node.width));
    this.tree.open.room[last] = this.tree.open.room[last].withLastValue(value);
    this.tree.open.room[last] = this.tree.open.room[last].withLastChild(
      container === Kind.Object ? ownerProperty(this.tree.open.room[last].name) : ownerNode(value),
    );
    this.tree.open.room[last] = this.tree.open.room[last].withIsLastHole(false);
    const enclosing = ownerNode(this.tree.open.room[last].node);
    const preceding = this.tree.open.room[last].lastChild;
    this.lineBreaks = 0;
    this.lineSeparators = 0;
    this.skipTrivia(enclosing, preceding);
    const end = container === Kind.Object ? ch("}") : ch("]");
    const byte = this.peek();
    if (byte !== null && byte === ch(",")) {
      this.at++;
      if (emptyLineIsAfterTheComma(this.config)) {
        this.lineBreaks = 0;
        this.lineSeparators = 0;
      }
      this.skipTrivia(enclosing, preceding);
      if (this.peek() === end) return this.close();
      // With a comment in between, oxfmt agrees with Prettier in every known case.
      const hasComment = this.unresolved !== this.tree.comments.length;
      const isAfterTheComma = emptyLineIsAfterTheComma(this.config);
      // The check below skips any number of commas, including those of holes.
      if (
        ((this.lineBreaks + this.lineSeparators) >>> 0 > 1 || this.peek() === ch(",") || (isAfterTheComma && hasComment)) &&
        !this.config.isStringify()
      ) {
        const isBlank =
          isAfterTheComma && !hasComment
            ? (this.lineBreaks + this.lineSeparators) >>> 0 > 1
            : container === Kind.Object
              ? isNextLineEmpty(this.text, node.end)
              : isLineAfterElementEmpty(this.text, node.end);
        if (isBlank) {
          this.tree.nodes.room[value] = this.tree.nodes.room[value].withFlags(this.tree.nodes.room[value].flags | BLANK_AFTER);
          const last = this.tree.open.length - 1;
          if (this.tree.open.length > 0) this.tree.open.room[last] = this.tree.open.room[last].withHasBlank(true);
        }
      }
      return container === Kind.Object ? { kind: StateKind.NameOrEnd } : { kind: StateKind.ElementOrEnd };
    }
    if (byte !== null && byte === end) return this.close();
    if (byte !== null && (byte === ch(":") || byte === ch("}") || byte === ch("]")) && container === Kind.Object) {
      this.expects(Message.ExpectedClosingBrace);
      throw new ThrownParserSyntaxError(true);
    }
    if (byte !== null && (byte === ch(":") || byte === ch("}") || byte === ch("]"))) {
      this.expects(Message.ExpectedClosingBracket);
      throw new ThrownParserSyntaxError(true);
    }
    this.expects(Message.ExpectedComma);
    throw new ThrownParserSyntaxError(true);
  }

  /** At the `}` or the `]` of the innermost container. */
  close(this: Pinned<Reader>): State {
    this.at++;
    this.unresolved = this.tree.comments.length;
    const open = this.tree.open.length > 0 ? this.tree.open.pop() : null;
    if (open === null) {
      return { kind: StateKind.AfterValue, value: 0 };
    }
    const config = this.config;
    const next = this.tree.nodes.length;
    let sum: u32 = open.width;
    const lastComment = this.tree.comments.length > 0 ? this.tree.comments.room[this.tree.comments.length - 1].start : 0;
    const at = open.node;
    this.tree.nodes.room[at] = this.tree.nodes.room[at].withEnd(this.at >>> 0);
    this.tree.nodes.room[at] = this.tree.nodes.room[at].withNext(next);
    this.tree.nodes.room[at] = this.tree.nodes.room[at].withCount(open.count);
    const separators = saturatingMulU32(Math.max(open.count - 1, 0), 2);
    if (open.count === 0) {
      this.tree.nodes.room[at] = this.tree.nodes.room[at].withWidth(2);
      return { kind: StateKind.AfterValue, value: open.node };
    }
    const kind = this.tree.nodes.room[at].kind;
    let mustBreak: boolean;
    if (config.isStringify()) {
      mustBreak = true;
    } else if (kind === Kind.Object) {
      mustBreak = open.hasBlank || (config.preservesWrap && this.tree.nodes.room[at].has(BREAK_AFTER_OPEN));
    } else {
      const isConcise =
        open.elements === ElementKinds.Numbers && !(commentEndsFilling(config) && lastComment > this.tree.nodes.room[at].start);
      if (isConcise) this.tree.nodes.room[at] = this.tree.nodes.room[at].withFlags(this.tree.nodes.room[at].flags | CONCISE);
      if (open.elements === ElementKinds.Containers && open.count > 1)
        this.tree.nodes.room[at] = this.tree.nodes.room[at].withFlags(this.tree.nodes.room[at].flags | MATRIX);
      mustBreak = this.tree.nodes.room[at].has(MATRIX) || ((isConcise || emptyLineBreaksEveryArray(config)) && open.hasBlank);
    }
    const isObject = this.tree.nodes.room[at].kind === Kind.Object;
    if (isObject && config.parser === Parser.Json5 && config.quoteProperties === QuoteProperties.Consistent)
      sum = this.makeNamesConsistent(open.node, open.requiresQuotes, sum);
    const openAt = open.node;
    // `: ` after each name, and the spaces inside the braces
    this.tree.nodes.room[openAt] = this.tree.nodes.room[openAt].withWidth(
      mustBreak
        ? MUST_BREAK
        : !mustBreak && isObject
          ? saturatingAddU32(
              saturatingAddU32(saturatingAddU32(sum, separators), saturatingMulU32(open.count, 2)),
              2 + 2 * bitOf(config.bracketSpacing),
            )
          : saturatingAddU32(saturatingAddU32(sum, separators), 2 + bitOf(open.isLastHole)),
    );
    return { kind: StateKind.AfterValue, value: open.node };
  }

  /**
   * `quoteProps: "consistent"`: either all names are quoted or none are. `sum` is the sum of the widths of the
   * object's contents. Returns the updated sum.
   */
  makeNamesConsistent(this: Pinned<Reader>, object: u32, requiresQuotes: boolean, sum: u32): u32 {
    "use cold";
    const end = this.tree.nodes.room[object].next;
    if (requiresQuotes)
      this.tree.nodes.room[object] = this.tree.nodes.room[object].withFlags(this.tree.nodes.room[object].flags | QUOTED_NAMES);
    let name: u32 = (object + 1) >>> 0;
    while (name < end) {
      const node = this.tree.nodes.room[name];
      const source = cut(this.text, node.start, node.end);
      const kind = node.kind;
      let width: u32;
      let flags: u8;
      matched: {
        switch (kind) {
          case Kind.String:
            if (!requiresQuotes) {
              width = stringWidth(cut(source, 1, source.length - 1));
              flags = (node.flags | UNQUOTED) & (~REWRITTEN & 255);
              break matched;
            }
            break;
          case Kind.Identifier:
            if (requiresQuotes) {
              width = (node.width + 2) >>> 0;
              flags = node.flags | QUOTED;
              break matched;
            }
            break;
          case Kind.Number:
            if (requiresQuotes) {
              const printed = formatTrimmedNumber(source);
              if (isSimpleNumber(cowDeref_U8s(printed)) && isCanonicalSimpleNumber(cowDeref_U8s(printed))) {
                width = (node.width + 2) >>> 0;
                flags = node.flags | QUOTED;
              } else {
                width = node.width;
                flags = node.flags;
              }
              break matched;
            }
            break;
        }
        width = node.width;
        flags = node.flags;
      }
      if (sum !== MUST_BREAK) sum = saturatingAddU32(Math.max(sum - node.width, 0), width);
      this.tree.nodes.room[name] = this.tree.nodes.room[name].withWidth(width);
      this.tree.nodes.room[name] = this.tree.nodes.room[name].withFlags(flags);
      // Past the value.
      const at2 = name + 1;
      name = at2 < this.tree.nodes.length ? this.tree.nodes.room[at2].next : end;
    }
    return sum;
  }

  string(this: Pinned<Reader>, quote: u8): u32 {
    "use inline";
    const start = this.at;
    const from = start + 1;
    const rest = from <= this.text.length ? cut(this.text, from) : NOTHING;
    const len = indexOfInterestingCharacterInStringLiteral(rest, quote);
    if (len === null) throw new ThrownParserSyntaxError(true);
    // Only printable ASCII, already in the quotes it's printed with: as many columns as bytes.
    if (
      len < rest.length &&
      rest[len] === quote &&
      this.config.stringQuote !== null &&
      quoteStyleAsByte(this.config.stringQuote) === quote
    ) {
      this.at = start + len + 2;
      return this.push(Kind.String, start, ((len >>> 0) + 2) >>> 0, 0);
    }
    return this.stringFrom(start + 1 + len, quote);
  }

  /** The string that starts at the cursor and is only printable ASCII up to `at`. */
  stringFrom(this: Pinned<Reader>, at: usize, quote: u8): u32 {
    "use noinline";
    const start = this.at;
    // Only printable ASCII: as many columns as bytes.
    let isPlain2: boolean = true;
    let hasLineBreak: boolean = false;
    for (;;) {
      const at2 = at;
      if (at2 >= this.text.length) throw new ThrownParserSyntaxError(true);
      const byte = this.text[at2];
      if (byte === quote) break;
      if (byte === ch("\\")) {
        const more = this.escapeLen(at);
        at += more;
        const at2 = at - 1;
        if (at2 < this.text.length && this.text[at2] === 10) {
          hasLineBreak = true;
        } else if (at2 < this.text.length && this.text[at2] >= 128) {
          isPlain2 = false;
        }
        continue;
      }
      if (byte === 10) throw new ThrownParserSyntaxError(true);
      if (byte >= ch(" ") && byte <= ch("~")) {
        const from = at + 1;
        const x = indexOfInterestingCharacterInStringLiteral(from <= this.text.length ? cut(this.text, from) : NOTHING, quote);
        if (x === null) throw new ThrownParserSyntaxError(true);
        at += x;
      } else {
        isPlain2 = false;
      }
      at++;
    }
    this.at = at + 1;
    const source = cut(this.text, start, this.at);
    const content = cut(source, 1, source.length - 1);
    const quote2 = this.config.stringQuote;
    let wanted: QuoteStyle;
    if (quote2 !== null) {
      wanted = quote2;
    } else {
      // Prettier's `getPreferredQuote`
      const preferred = this.config.preferredQuote;
      if (
        immutableCountChar(content, quoteStyleAsByte(preferred)) > immutableCountChar(content, quoteStyleAsByte(quoteStyleOther(preferred)))
      ) {
        wanted = quoteStyleOther(preferred);
      } else {
        wanted = preferred;
      }
    }
    let width: u32;
    let flags: u8;
    if (quoteStyleAsByte(wanted) === quote) {
      width = isPlain2 ? source.length >>> 0 : stringWidth(source);
      flags = 0;
    } else {
      const scratch = pinned(this.tree.scratch.taken());
      scratch.length = 0;
      makeString(content, quoteStyleAsByte(wanted), scratch);
      const width2 = stringWidth(scratch.bytes());
      this.tree.scratch.become(scratch);
      width = width2;
      flags = REWRITTEN;
    }
    return this.push(Kind.String, start, hasLineBreak ? MUST_BREAK : width, flags);
  }

  /** The length of the escape sequence at `at`, where there's a backslash. */
  escapeLen(this: Pinned<Reader>, at: usize): usize {
    const at2 = at + 1;
    if (at2 >= this.text.length) throw new ThrownParserSyntaxError(true);
    const c = this.text[at2];
    switch (c) {
      case ch("x"): {
        const from = at + 2;
        const to = at + 4;
        if (from <= to && to <= this.text.length) {
          const digits = cut(this.text, from, to);
          if (digits.every(x => isAsciiHexDigit(x))) return 4;
        }
        throw new ThrownParserSyntaxError(true);
      }
      case ch("u"): {
        const at2 = at + 2;
        if (at2 < this.text.length && this.text[at2] === ch("{")) {
          const all = this.text;
          const from = at + 3;
          let count = 0;
          for (let i = from; i < all.length; i++) {
            if (!isAsciiHexDigit(all[i])) break;
            count++;
          }
          const text = this.text;
          const from2 = at + 3;
          const to = from2 + count;
          let sum: u32 = 0;
          for (let i = from2; i < to; i++) {
            sum = saturatingAddU32(saturatingMulU32(sum, 16), toDigit(text[i], 16) ?? 0);
          }
          if (count > 0 && sum <= 0x10ffff) {
            const at2 = at + 3 + count;
            if (at2 < this.text.length && this.text[at2] === ch("}")) return count + 4;
          }
          throw new ThrownParserSyntaxError(true);
        }
        const from = at + 2;
        const to = at + 6;
        if (from <= to && to <= this.text.length) {
          const digits = cut(this.text, from, to);
          if (digits.every(x => isAsciiHexDigit(x))) return 6;
        }
        throw new ThrownParserSyntaxError(true);
      }
    }
    if (c >= 128) return 1 + wtf8CodepointAt(this.text, at + 1)[1];
    return 2;
  }

  number(this: Pinned<Reader>): u32 {
    const { at: start, text } = this;
    const digits = (at: usize, isDigit: (a: u8) => boolean): usize => {
      // How many digits are at `at`, including the `_`s between them. A `_` has to be between two digits.
      let len: usize = 0;
      let previous: u8 = ch("_");
      for (let i = at; i < text.length; i++) {
        const byte = text[i];
        if (!isDigit(byte) && (byte !== ch("_") || previous === ch("_"))) break;
        previous = byte;
        len++;
      }
      if (len > 0 && previous === ch("_")) throw new ThrownParserSyntaxError(true);
      return len;
    };
    const decimal = (b: u8): boolean => isAsciiDigit(b);
    let at: usize = start;
    const at2 = at + 1;
    const c = text[at];
    const radix: ((a: u8) => boolean) | null =
      c === ch("0") && at2 < text.length && (text[at2] === ch("x") || text[at2] === ch("X"))
        ? (b: u8): boolean => isAsciiHexDigit(b)
        : c === ch("0") && at2 < text.length && (text[at2] === ch("o") || text[at2] === ch("O"))
          ? (b2: u8): boolean => {
              switch (b2) {
                case 48:
                case 49:
                case 50:
                case 51:
                case 52:
                case 53:
                case 54:
                case 55:
                  return true;
                default:
                  return false;
              }
            }
          : c === ch("0") && at2 < text.length && (text[at2] === ch("b") || text[at2] === ch("B"))
            ? (b: u8): boolean => {
                if (b === 48 || b === 49) return true;
                return false;
              }
            : null;
    let isInteger: boolean = false;
    if (radix !== null) {
      const len = digits(at + 2, radix);
      if (len === 0) throw new ThrownParserSyntaxError(true);
      at += 2 + len;
    } else {
      const integer = digits(at, decimal);
      // There's no `_` after a leading zero. If there's also no 8 or 9, the number is octal and ends there.
      const afterZero = text[at] === ch("0") ? cut(text, at + 1, at + integer) : OF_TEXT_TABLE;
      if (containsChar(afterZero, ch("_"))) throw new ThrownParserSyntaxError(true);
      const isOctal = afterZero.length !== 0 && indexOfAny(afterZero, letters("89")) === null;
      at += integer;
      isInteger = true;
      let fraction: usize = 0;
      const at2 = at;
      if (at2 < text.length && text[at2] === ch(".") && !isOctal) {
        isInteger = false;
        fraction = digits(at + 1, decimal);
        at += 1 + fraction;
      }
      if (integer + fraction === 0) throw new ThrownParserSyntaxError(true);
      if (at < text.length && (text[at] === 101 || text[at] === 69) && !isOctal) {
        isInteger = false;
        const at2 = at + 1;
        const sign = bitOf(at2 < text.length && (text[at2] === 43 || text[at2] === 45));
        const exponent = digits(at + 1 + sign, decimal);
        if (exponent === 0) throw new ThrownParserSyntaxError(true);
        at += 1 + sign + exponent;
      }
    }
    // A name, which includes a `bigint`'s `n`, can't come right after a number.
    if (
      at < text.length &&
      ((text[at] >= ch("a") && text[at] <= ch("z")) ||
        (text[at] >= ch("A") && text[at] <= ch("Z")) ||
        text[at] === ch("$") ||
        text[at] === ch("_") ||
        text[at] === ch("\\"))
    )
      throw new ThrownParserSyntaxError(true);
    if (at < text.length && text[at] >= 128 && isIdentifierStart(wtf8CodepointAt(text, at)[0])) throw new ThrownParserSyntaxError(true);
    this.at = at;
    const source = cut(text, start, at);
    if (isInteger || this.config.isStringify()) return this.push(Kind.Number, start, source.length >>> 0, 0);
    const trimmedNumber = formatTrimmedNumber(source);
    let width: usize;
    let flags: u8;
    if (trimmedNumber.kind === CowKind.Borrowed) {
      width = source.length;
      flags = 0;
    } else {
      width = trimmedNumber.value.length;
      flags = REWRITTEN;
    }
    // `printNumber` leaves digits, with or without `_`, as they are.
    return this.push(Kind.Number, start, width >>> 0, flags);
  }

  identifier(this: Pinned<Reader>): u32 {
    const start = this.at;
    let at: usize = start;
    let isAscii2: boolean = true;
    for (;;) {
      const at2 = at;
      if (
        at2 < this.text.length &&
        ((this.text[at2] >= ch("a") && this.text[at2] <= ch("z")) ||
          (this.text[at2] >= ch("A") && this.text[at2] <= ch("Z")) ||
          this.text[at2] === ch("$") ||
          this.text[at2] === ch("_"))
      ) {
        at++;
      } else if (at2 < this.text.length && this.text[at2] >= ch("0") && this.text[at2] <= ch("9") && at > start) {
        at++;
      } else if (at2 < this.text.length && this.text[at2] >= 128) {
        const [c, len]: [u32, usize] = wtf8CodepointAt(this.text, at);
        const isPart = at === start ? isIdentifierStart(c) : isTypeScriptIdentifierPart(c | 0);
        if (!isPart) break;
        isAscii2 = false;
        at += len;
      } else {
        break;
      }
    }
    if (at === start) throw new ThrownParserSyntaxError(true);
    this.at = at;
    const width = isAscii2 ? (at - start) >>> 0 : stringWidth(cut(this.text, start, at));
    return this.push(Kind.Identifier, start, width, 0);
  }

  template(this: Pinned<Reader>): u32 {
    const start = this.at;
    let at: usize = start + 1;
    outer: for (;;) {
      const at2 = at;
      if (at2 >= this.text.length) throw new ThrownParserSyntaxError(true);
      const c = this.text[at2];
      matched: {
        switch (c) {
          case ch("`"):
            break outer;
          case ch("\\"):
            at += 2;
            break matched;
          case ch("$"): {
            const at2 = at + 1;
            if (at2 < this.text.length && this.text[at2] === ch("{")) throw new ThrownParserSyntaxError(true);
            break;
          }
        }
        at++;
      }
    }
    this.at = at + 1;
    const source: Bytes = cut(this.text, start, this.at);
    const width = containsChar(source, 10) && !this.config.isStringify() ? MUST_BREAK : stringWidth(source);
    return this.push(Kind.Template, start, width, 0);
  }
}

/** oxfmt's `blank_line_after_comma`: line breaks between a value and its comma don't make an empty line. */
function emptyLineIsAfterTheComma(config: Pinned<Config>): boolean {
  return flavorIsOxfmt(config.flavor);
}

/** In oxfmt an empty line is a forced line break, between the elements of an array too. */
function emptyLineBreaksEveryArray(config: Pinned<Config>): boolean {
  return flavorIsOxfmt(config.flavor);
}

/** In oxfmt the numbers of an array with a comment in it each get their own line. */
function commentEndsFilling(config: Pinned<Config>): boolean {
  return flavorIsOxfmt(config.flavor);
}

/** oxfmt's `has_line_terminator_after_skipping_comments`. */
function lineSeparatorAfterTheBraceCounts(config: Pinned<Config>): boolean {
  return flavorIsOxfmt(config.flavor);
}

const enum StateKind {
  Value,
  AfterValue,
  NameOrEnd,
  ElementOrEnd,
}
type State =
  | { readonly kind: StateKind.Value }
  | { readonly kind: StateKind.AfterValue; readonly value: u32 }
  | { readonly kind: StateKind.NameOrEnd }
  | { readonly kind: StateKind.ElementOrEnd };

/** Fills `tree`. It has no nodes if there's only whitespace and comments. */
export function parse(text: Bytes, config: Pinned<Config>, tree: Pinned<Tree>): void {
  tree.nodes.length = 0;
  tree.comments.length = 0;
  tree.open.length = 0;
  if (text.length > 0xffffffff) {
    throw new ThrownFormatError({ kind: FormatErrorKind.SyntaxErrorAt, value: new SyntaxError(Message.TooLarge, 0) });
  }
  // Minified JSON has about one node per six bytes.
  tree.nodes.reserve(Math.trunc(text.length / 6));
  const reader = pinned(
    new Reader(text, /* at */ 0, config, tree, /* lineBreaks */ 0, /* lineSeparators */ 0, /* unresolved */ 0, /* expected */ null),
  );
  try {
    reader.run();
  } catch (e) {
    if (!(e instanceof ThrownParserSyntaxError)) throw e;
    throw new ThrownFormatError({ kind: FormatErrorKind.SyntaxErrorAt, value: reader.reason() });
  }
}

class ThrownParserSyntaxError {
  constructor(readonly error: true) {}
}
