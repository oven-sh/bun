"use on demand";
"use among threads";
import {
  type Bytes,
  NOTHING,
  cut,
  endsWithText,
  isAsciiLetter,
  isSame,
  isText,
  kept,
  startsWith,
  startsWithText,
} from "../../../rust/bytes.ts";
import { Ref, orderOf } from "../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../rust/formatting.ts";
import { either } from "../../../rust/lists.ts";
import { type Aim, type One, oneOf } from "../../../rust/pointers.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { indexOfAny, indexOfCharUsize } from "../../bun-core/string/immutable.ts";
import {
  AST_NOTHING,
  type HandlebarsAstKind,
  HandlebarsAstKindKind,
  Range,
  TEXT_EMPTY,
  Text,
  type Tree,
  withChildrenOfKind,
  withInverseOfKind,
  withProgramOfKind,
} from "./ast.ts";
import { ErrorKind, type HandlebarsError, ThrownHandlebarsError } from "./index.ts";
import { type Statement, type StatementKind, StatementKindTag } from "./parser.ts";
import { Stack } from "../stack.ts";
import { Message, type SyntaxError, rejectionNote } from "../syntax-error.ts";
import { startsWithKeyword } from "../../model/format/handlebars/tokenizer.ts";

const enum State {
  BeforeData,
  Data,
  TagOpen,
  MarkupDeclarationOpen,
  Doctype,
  BeforeDoctypeName,
  DoctypeName,
  AfterDoctypeName,
  AfterDoctypePublicKeyword,
  /** The tokenizer transitions to this state and the next one, but implements neither. */
  BeforeDoctypePublicIdentifier,
  AfterDoctypeSystemKeyword,
  DoctypePublicIdentifierDoubleQuoted,
  DoctypePublicIdentifierSingleQuoted,
  AfterDoctypePublicIdentifier,
  BetweenDoctypePublicAndSystemIdentifiers,
  DoctypeSystemIdentifierDoubleQuoted,
  DoctypeSystemIdentifierSingleQuoted,
  AfterDoctypeSystemIdentifier,
  CommentStart,
  CommentStartDash,
  Comment,
  CommentEndDash,
  CommentEnd,
  TagName,
  EndTagName,
  BeforeAttributeName,
  AttributeName,
  AfterAttributeName,
  BeforeAttributeValue,
  AttributeValueDoubleQuoted,
  AttributeValueSingleQuoted,
  AttributeValueUnquoted,
  AfterAttributeValueQuoted,
  SelfClosingStartTag,
  EndTagOpen,
}

function stateIsInDoctype(self: State): boolean {
  switch (self) {
    case State.Doctype:
    case State.BeforeDoctypeName:
    case State.DoctypeName:
    case State.AfterDoctypeName:
    case State.AfterDoctypePublicKeyword:
    case State.BeforeDoctypePublicIdentifier:
    case State.AfterDoctypeSystemKeyword:
    case State.DoctypePublicIdentifierDoubleQuoted:
    case State.DoctypePublicIdentifierSingleQuoted:
    case State.AfterDoctypePublicIdentifier:
    case State.BetweenDoctypePublicAndSystemIdentifiers:
    case State.DoctypeSystemIdentifierDoubleQuoted:
    case State.DoctypeSystemIdentifierSingleQuoted:
    case State.AfterDoctypeSystemIdentifier:
      return true;
    default:
      return false;
  }
}

function isSpace(byte: u8): boolean {
  "use inline";
  if (byte === 9 || byte === 10 || byte === 12 || byte === 32) return true;
  return false;
}

/** True if a tag name can start with `byte`. */
function startsTagName(byte: u8): boolean {
  "use inline";
  return byte === 64 || byte === 58 || isAsciiLetter(byte);
}

export function isVoidTag(name: Bytes): boolean {
  if (
    isText(name, "area") ||
    isText(name, "base") ||
    isText(name, "br") ||
    isText(name, "col") ||
    isText(name, "command") ||
    isText(name, "embed") ||
    isText(name, "hr") ||
    isText(name, "img") ||
    isText(name, "input") ||
    isText(name, "keygen") ||
    isText(name, "link") ||
    isText(name, "meta") ||
    isText(name, "param") ||
    isText(name, "source") ||
    isText(name, "track") ||
    isText(name, "wbr")
  )
    return true;
  return false;
}

class Tag implements Value {
  constructor(
    public isEnd: boolean,
    public name: Text,
    public start: usize,
    public isSelfClosing: boolean,
    /** Something in it gets dropped. */
    public isVerbatim: boolean,
  ) {}

  become(this: Pinned<Tag>, other: Tag): void {
    this.isEnd = other.isEnd;
    this.name = other.name;
    this.start = other.start;
    this.isSelfClosing = other.isSelfClosing;
    this.isVerbatim = other.isVerbatim;
  }

  static default(): Tag {
    return new Tag(/* isEnd */ false, /* name */ Text.default(), /* start */ 0, /* isSelfClosing */ false, /* isVerbatim */ false);
  }
}

class Attribute implements Value {
  constructor(
    public name: Text,
    public start: usize,
    public valueStart: usize,
    public isQuoted: boolean,
    public isDynamic: boolean,
    /** Empty if there's none. */
    public currentPart: Text,
  ) {}

  become(this: Pinned<Attribute>, other: Attribute): void {
    this.name = other.name;
    this.start = other.start;
    this.valueStart = other.valueStart;
    this.isQuoted = other.isQuoted;
    this.isDynamic = other.isDynamic;
    this.currentPart = other.currentPart;
  }

  static default(): Attribute {
    "use inline";
    return new Attribute(
      /* name */ Text.default(),
      /* start */ 0,
      /* valueStart */ 0,
      /* isQuoted */ false,
      /* isDynamic */ false,
      /* currentPart */ Text.default(),
    );
  }
}

/** An open container: an element, or the body of a block or of the template. */
class Frame implements Value {
  constructor(
    /** `NOTHING` for a body. */
    readonly element: u32,
    /** The start of its children in `Builder.children`. */
    readonly base: usize,
  ) {}
}

class Builder implements Value {
  constructor(
    readonly source: Bytes,
    readonly rejection: Aim<SyntaxError>,
    readonly statements: Lasting<Statement[]>,
    readonly tree: Pinned<Tree>,
    public state: State,
    /** The tokenizer's position, and the end of the piece it was given. */
    public index: usize,
    public end: usize,
    /** The tokenizer has read one character past the end of its piece. */
    public hasReadTooFar: boolean,
    /** True if `tagNameBuffer` is empty. Otherwise it equals `tag.name`. */
    public isTagNameBufferEmpty: boolean,
    public tagOpen: usize,
    readonly tag: Inline<Pinned<Tag>>,
    /** The attributes, modifiers and comments of `tag`. */
    readonly tagParts: Inline<Lasting<Pinned<Vec<u32>>[]>, 3>,
    /** The same, in source order. */
    readonly sortedTagParts: Inline<Pinned<Vec<u32>>>,
    readonly tagParams: Inline<Pinned<Vec<Text>>>,
    readonly attribute: Inline<Pinned<Attribute>>,
    readonly attributeParts: Inline<Pinned<Vec<u32>>>,
    /** The start of the text or comment being read. */
    public start: usize,
    public comment: Text,
    /** Something in the comment gets dropped. */
    public isCommentVerbatim: boolean,
    /** The offsets of the dashes that may end the comment. */
    public dashes: [usize, usize],
    readonly stack: Inline<Pinned<Vec<Frame>>>,
    /** The children collected so far for every open container. */
    readonly children: Inline<Pinned<Vec<u32>>>,
    /** Limits how deeply blocks can nest. */
    readonly room: Inline<Pinned<Stack>>,
  ) {}

  peek(this: Pinned<Builder>): u8 | null {
    "use inline";
    if (this.index < this.end) {
      const at = this.index;
      return at < this.source.length ? this.source[at] : null;
    }
    return null;
  }

  rest(this: Pinned<Builder>): Bytes {
    "use inline";
    return this.index <= this.end && this.end <= this.source.length ? cut(this.source, this.index, this.end) : NOTHING;
  }

  text(this: Pinned<Builder>, text: Text): Bytes {
    return this.tree.text(this.source, text);
  }

  appendToComment(this: Pinned<Builder>, start: usize, end: usize): void {
    "use inline";
    if (start < end) {
      const ref = new Ref<Text>(this.comment);
      this.tree.appendSource(this.source, ref, start, end);
      this.comment = ref.value;
    }
  }

  finishComment(this: Pinned<Builder>): void {
    const comment = this.tree.add({ kind: HandlebarsAstKindKind.Comment, value: this.comment }, this.start, this.index);
    const old = this.isCommentVerbatim;
    this.isCommentVerbatim = false;
    if (old) this.tree.keepVerbatim(comment);
    this.children.push(comment);
  }

  beginData(this: Pinned<Builder>): void {
    this.start = this.index;
  }

  finishData(this: Pinned<Builder>): void {
    "use inline";
    const chars = Text.source(this.start, this.index);
    const text = this.tree.add({ kind: HandlebarsAstKindKind.Text, chars }, this.start, this.index);
    this.children.push(text);
  }

  beginTag(this: Pinned<Builder>, isEnd: boolean): void {
    this.tag.become(new Tag(isEnd, /* name */ TEXT_EMPTY, /* start */ this.tagOpen, /* isSelfClosing */ false, /* isVerbatim */ false));
    this.isTagNameBufferEmpty = false;
    for (const tagPart of this.tagParts) tagPart.length = 0;
    this.tagParams.length = 0;
  }

  /** Appends the character before `index`. */
  appendToTagName(this: Pinned<Builder>): void {
    "use inline";
    const ref = new Ref<Text>(this.tag.name);
    this.tree.appendSource(this.source, ref, this.index - 1, this.index);
    this.tag.name = ref.value;
  }

  /** Moves the children from `base` on into a list in the tree, and applies Prettier's `addBackslash`. */
  takeChildren(this: Pinned<Builder>, base: usize): Range {
    const end = Math.max(this.children.length - 1, 0);
    for (let index = base; index < end; index++) {
      if (this.tree.kind(this.children.room[index + 1]).kind === HandlebarsAstKindKind.Mustache) {
        const kind = this.tree.kind(this.children.room[index]);
        if (kind.kind === HandlebarsAstKindKind.Text) {
          let chars = kind.chars;
          if (endsWithText(this.text(chars), "\\")) {
            const ref = new Ref<Text>(chars);
            this.tree.append(this.source, ref, letters("\\"));
            chars = ref.value;
            const id = this.children.room[index];
            if (id < this.tree.nodes.length) {
              this.tree.nodes.room[id] = this.tree.nodes.room[id].withKind({ kind: HandlebarsAstKindKind.Text, chars });
            }
          }
        }
      }
    }
    const list = this.tree.addList(base <= this.children.length ? subarray(this.children.room, base, this.children.length) : []);
    this.children.truncate(base);
    return list;
  }

  /** Reports `message` at the tokenizer's position. */
  error(this: Pinned<Builder>, message: Message): HandlebarsError {
    "use cold";
    return this.errorAt(message, this.index);
  }

  errorAt(this: Pinned<Builder>, message: Message, at: usize): HandlebarsError {
    "use cold";
    rejectionNote(this.rejection, message, at >>> 0);
    return { kind: ErrorKind.Syntax, value: true };
  }

  finishTag(this: Pinned<Builder>): true | ThrownHandlebarsError {
    if (this.tag.isEnd) return this.finishEndTag(false);
    // Prettier sorts them by start offset. Each list is already sorted, so this merges them.
    this.sortedTagParts.length = 0;
    const x: [Pinned<Vec<u32>>, Pinned<Vec<u32>>, Pinned<Vec<u32>>] = [this.tagParts[0], this.tagParts[1], this.tagParts[2]];
    const rest: Lasting<Lasting<u32[]>[]> = [x[0].all(), x[1].all(), x[2].all()];
    for (;;) {
      let best: One<Lasting<u32[]>> | null = null;
      let top: u32 | null = null;
      for (let i = 0; i < 3; i++) {
        if (rest[i].length === 0) continue;
        const key = this.tree.node(rest[i][0]).start;
        if (top === null || orderOf(key, top) < 0) {
          best = oneOf(rest, i);
          top = key;
        }
      }
      if (best === null) break;
      this.sortedTagParts.push(best[0][0]);
      const all = best[0];
      best[0] = subarray(all, 1);
    }
    const kind: HandlebarsAstKind = {
      kind: HandlebarsAstKindKind.Element,
      tag: this.tag.name,
      attributes: this.tree.addList(this.sortedTagParts.all()),
      blockParams: this.tree.addNames(this.tagParams.all()),
      children: Range.default(),
      isSelfClosing: this.tag.isSelfClosing,
    };
    const element = this.tree.add(kind, this.tag.start, this.index);
    if (this.tag.isVerbatim) this.tree.keepVerbatim(element);
    this.stack.push(new Frame(element, this.children.length));
    const name = this.text(this.tag.name);
    if (isText(name, ":")) return new ThrownHandlebarsError(this.errorAt(Message.InvalidTagName, this.tag.start));
    if (isVoidTag(name) || this.tag.isSelfClosing) return this.finishEndTag(true);
    return true;
  }

  finishEndTag(this: Pinned<Builder>, isVoid: boolean): true | ThrownHandlebarsError {
    if (isVoidTag(this.text(this.tag.name)) && !isVoid)
      return new ThrownHandlebarsError(this.errorAt(Message.EndTagOfVoidElement, this.tag.start));
    if (this.stack.length === 0) return new ThrownHandlebarsError(this.errorAt(Message.EndTagWithoutStartTag, this.tag.start));
    const frame = this.stack.pop();
    const kind = this.tree.kind(frame.element);
    if (kind.kind !== HandlebarsAstKindKind.Element)
      return new ThrownHandlebarsError(this.errorAt(Message.EndTagWithoutStartTag, this.tag.start));
    if (!isSame(this.text(kind.tag), this.text(this.tag.name)))
      return new ThrownHandlebarsError(this.errorAt(Message.WrongEndTag, this.tag.start));
    const list = this.takeChildren(frame.base);
    const end = this.index >>> 0;
    const isVerbatim = this.tag.isVerbatim;
    const at = frame.element;
    if (at < this.tree.nodes.length) {
      this.tree.nodes.room[at] = this.tree.nodes.room[at].withEnd(end);
      this.tree.nodes.room[at] = this.tree.nodes.room[at].withIsVerbatim(either(this.tree.nodes.room[at].isVerbatim, isVerbatim));
      const kind = this.tree.nodes.room[at].kind;
      if (kind.kind === HandlebarsAstKindKind.Element) {
        let children = kind.children;
        children = list;
        this.tree.nodes.room[at] = this.tree.nodes.room[at].withKind(withChildrenOfKind(this.tree.nodes.room[at].kind, children));
      }
    }
    this.children.push(frame.element);
    return true;
  }

  beginAttribute(this: Pinned<Builder>): void {
    "use inline";
    const position = this.index;
    this.attribute.become(
      new Attribute(
        /* name */ Text.default(),
        /* start */ position,
        /* valueStart */ position,
        /* isQuoted */ false,
        /* isDynamic */ false,
        /* currentPart */ Text.default(),
      ),
    );
    this.attributeParts.length = 0;
  }

  /** Appends the character before `index`. */
  appendToAttributeName(this: Pinned<Builder>): true | ThrownHandlebarsError {
    const ref = new Ref<Text>(this.attribute.name);
    this.tree.appendSource(this.source, ref, this.index - 1, this.index);
    this.attribute.name = ref.value;
    if (isText(this.text(this.attribute.name), "as")) return this.parsePossibleBlockParams();
    return true;
  }

  beginAttributeValue(this: Pinned<Builder>, isQuoted: boolean): void {
    "use inline";
    this.attribute.isQuoted = isQuoted;
    this.attribute.currentPart = TEXT_EMPTY;
    this.attribute.valueStart = this.index;
  }

  appendToAttributeValue(this: Pinned<Builder>, start: usize, end: usize): void {
    "use inline";
    if (start < end) {
      const ref = new Ref<Text>(this.attribute.currentPart);
      this.tree.appendSource(this.source, ref, start, end);
      this.attribute.currentPart = ref.value;
    }
  }

  finalizeTextPart(this: Pinned<Builder>): void {
    const chars = this.attribute.currentPart;
    this.attribute.currentPart = Text.default();
    if (!chars.isEmpty()) {
      const part = this.tree.add({ kind: HandlebarsAstKindKind.Text, chars }, 0, 0);
      this.attributeParts.push(part);
    }
  }

  appendDynamicAttributeValuePart(this: Pinned<Builder>, part: u32): void {
    "use inline";
    this.finalizeTextPart();
    this.attribute.isDynamic = true;
    this.attributeParts.push(part);
  }

  finishAttributeValue(this: Pinned<Builder>): true | ThrownHandlebarsError {
    this.finalizeTextPart();
    const position = this.index;
    const { name, start, valueStart, isQuoted, isDynamic } = this.attribute;
    if (this.tag.isEnd) return new ThrownHandlebarsError(this.errorAt(Message.AttributeInEndTag, start));
    if (startsWithText(this.text(name), "|") && this.attributeParts.length === 0 && !isQuoted && !isDynamic)
      return new ThrownHandlebarsError(this.errorAt(Message.InvalidBlockParameters, start));
    // `assembleAttributeValue`
    let value: u32;
    if (isDynamic && isQuoted) {
      const parts = this.tree.addList(this.attributeParts.all());
      value = this.tree.add({ kind: HandlebarsAstKindKind.Concat, parts }, 0, 0);
    } else if (this.attributeParts.length === 1) {
      const head = this.attributeParts.room[0];
      value = head;
    } else if (this.attributeParts.length >= 2) {
      const head = this.attributeParts.room[0];
      const next = this.attributeParts.room[1];
      const kind = this.tree.kind(next);
      if (kind.kind === HandlebarsAstKindKind.Text && isText(this.text(kind.chars), "/")) value = head;
      else return new ThrownHandlebarsError(this.errorAt(Message.UnquotedValueWithMustache, valueStart));
    } else {
      value = this.tree.add({ kind: HandlebarsAstKindKind.Text, chars: TEXT_EMPTY }, 0, 0);
    }
    if (value < this.tree.nodes.length) {
      this.tree.nodes.room[value] = this.tree.nodes.room[value].withStart(valueStart >>> 0);
      this.tree.nodes.room[value] = this.tree.nodes.room[value].withEnd(position >>> 0);
    }
    const attribute = this.tree.add({ kind: HandlebarsAstKindKind.Attr, name, value }, start, position);
    this.tagParts[0].push(attribute);
    return true;
  }

  /**
   * Called after `as`. If the piece ends inside the parameters, `@glimmer/syntax` saves the error for the next
   * mustache or the end of the template. One of those always follows, so it's reported right away.
   */
  parsePossibleBlockParams(this: Pinned<Builder>): true | ThrownHandlebarsError {
    const next = this.peek();
    if (next !== null && isSpace(next)) {
      this.state = State.AfterAttributeName;
      this.index++;
    } else {
      if (next !== null && next === ch("|")) return new ThrownHandlebarsError(this.error(Message.InvalidBlockParameters));
      return true;
    }
    for (;;) {
      const next = this.peek();
      if (next !== null && isSpace(next)) {
        this.index++;
      } else {
        if (next !== null && next === ch("|")) break;
        return true;
      }
    }
    this.state = State.BeforeAttributeName;
    this.index++;
    if (this.tag.isEnd) return new ThrownHandlebarsError(this.error(Message.InvalidBlockParameters));
    outer: for (;;) {
      const next = this.peek();
      if (next === null) return new ThrownHandlebarsError(this.error(Message.InvalidBlockParameters));
      if (isSpace(next)) {
        this.index++;
      } else {
        switch (next) {
          case ch("|"):
            if (this.tagParams.length === 0) return new ThrownHandlebarsError(this.error(Message.InvalidBlockParameters));
            this.index++;
            break outer;
          case ch(">"):
          case ch("/"):
            return new ThrownHandlebarsError(this.error(Message.InvalidBlockParameters));
        }
        const start = this.index;
        let last: u8;
        for (;;) {
          this.index++;
          const next = this.peek();
          if (next === null) return new ThrownHandlebarsError(this.error(Message.InvalidBlockParameters));
          if (next === ch(">") || next === ch("/")) return new ThrownHandlebarsError(this.error(Message.InvalidBlockParameters));
          if (next === ch("|") || isSpace(next)) {
            last = next;
            break;
          }
        }
        const name = cut(this.source, start, this.index);
        if (isText(name, "this") || indexOfAny(name, letters("!\"#%&'()*+./;<=>@[\\]^`{|}~")) !== null)
          return new ThrownHandlebarsError(this.errorAt(Message.InvalidBlockParameters, start));
        this.tagParams.push(Text.source(start, this.index));
        this.index++;
        if (last === ch("|")) break;
      }
    }
    for (;;) {
      const next: u8 | null = this.peek();
      if (next === null) return new ThrownHandlebarsError(this.error(Message.InvalidBlockParameters));
      if (isSpace(next)) {
        this.index++;
      } else {
        if (next === ch(">") || next === ch("/")) return true;
        return new ThrownHandlebarsError(this.error(Message.InvalidBlockParameters));
      }
    }
  }

  isIgnoredEndTag(this: Pinned<Builder>): boolean {
    if (this.isTagNameBufferEmpty) return false;
    const text = this.text(this.tag.name);
    let endTag: Bytes;
    if (isText(text, "title")) {
      endTag = letters("</title>");
    } else if (isText(text, "style")) {
      endTag = letters("</style>");
    } else if (isText(text, "script")) {
      endTag = letters("</script>");
    } else {
      return false;
    }
    return !startsWith(this.rest(), endTag);
  }

  openTag(this: Pinned<Builder>): void {
    "use inline";
    this.state = State.TagOpen;
    this.tagOpen = this.index;
    this.index++;
  }

  /**
   * `consume()`, for the places where it matters that it takes one UTF-16 code unit. After half a surrogate pair,
   * none of those states can continue, so that's an error.
   */
  consumeUnit(this: Pinned<Builder>): true | ThrownHandlebarsError {
    const peek = this.peek();
    let x: usize;
    if (peek === null || (peek !== null && peek < 192)) {
      x = 1;
    } else if (peek !== null && peek >= 192 && peek < 224) {
      x = 2;
    } else if (peek !== null && peek >= 224 && peek < 240) {
      x = 3;
    } else {
      return new ThrownHandlebarsError(this.error(Message.UnexpectedCharacter));
    }
    this.index += x;
    return true;
  }

  finishAttributeAndTag(this: Pinned<Builder>): true | ThrownHandlebarsError {
    this.beginAttributeValue(false);
    const result = this.finishAttributeValue();
    if (result instanceof ThrownHandlebarsError) return result;
    this.index++;
    const finishTag = this.finishTag();
    if (finishTag instanceof ThrownHandlebarsError) return finishTag;
    this.state = State.BeforeData;
    return true;
  }

  finishAttributeBeforeSlash(this: Pinned<Builder>): true | ThrownHandlebarsError {
    this.beginAttributeValue(false);
    const result = this.finishAttributeValue();
    if (result instanceof ThrownHandlebarsError) return result;
    this.index++;
    this.state = State.SelfClosingStartTag;
    return true;
  }

  quotedAttributeValue(this: Pinned<Builder>, quote: u8): true | ThrownHandlebarsError {
    const start = this.index;
    const len = indexOfCharUsize(this.rest(), quote);
    if (len === null) {
      this.index = this.end;
      this.appendToAttributeValue(start, this.end);
    } else {
      this.appendToAttributeValue(start, start + len);
      this.index = start + len + 1;
      const result = this.finishAttributeValue();
      if (result instanceof ThrownHandlebarsError) return result;
      this.state = State.AfterAttributeValueQuoted;
    }
    return true;
  }

  /** A step inside a doctype: `>` ends it, and `next` returns the new state for any other character. */
  doctype(this: Pinned<Builder>, next: (a: u8) => State | null): void {
    const character = this.peek();
    if (character === null) return;
    this.index++;
    if (character === ch(">")) {
      this.state = State.BeforeData;
      return;
    }
    const state = next(character);
    if (state !== null) {
      this.state = state;
    }
  }

  /** Runs one step. `character` is the current character. */
  step(this: Pinned<Builder>, character: u8): true | ThrownHandlebarsError {
    switch (this.state) {
      case State.BeforeData:
        if (character === ch("<") && !this.isIgnoredEndTag()) {
          this.openTag();
        } else {
          this.state = State.Data;
          this.beginData();
        }
        break;
      case State.Data: {
        const len = indexOfCharUsize(this.rest(), ch("<"));
        if (len === null) {
          this.index = this.end;
        } else {
          this.index += len;
          if (this.isIgnoredEndTag()) {
            this.index++;
          } else {
            this.finishData();
            this.openTag();
          }
        }
        break;
      }
      case State.TagOpen:
        this.index++;
        if (character === ch("!")) {
          this.state = State.MarkupDeclarationOpen;
        } else if (character === ch("/")) {
          this.state = State.EndTagOpen;
        } else if (startsTagName(character)) {
          this.state = State.TagName;
          this.beginTag(false);
          this.appendToTagName();
        } else {
          this.tree.hasLostText = true;
        }
        break;
      case State.MarkupDeclarationOpen:
        this.index++;
        if (character === ch("-") && this.peek() === ch("-")) {
          this.index++;
          this.state = State.CommentStart;
          this.start = this.tagOpen;
          this.comment = TEXT_EMPTY;
        } else {
          const from = this.index - 1;
          if (7 <= this.end - from && eqIgnoreAsciiCase(cut(this.source, from, from + 7), letters("DOCTYPE"))) {
            this.index += 6;
            this.state = State.Doctype;
          } else {
            this.tree.hasLostText = true;
          }
        }
        break;
      case State.Doctype:
        this.index++;
        if (isSpace(character)) this.state = State.BeforeDoctypeName as State;
        break;
      case State.BeforeDoctypeName:
        this.index++;
        if (!isSpace(character)) this.state = State.DoctypeName as State;
        break;
      case State.DoctypeName:
        this.doctype(next => (isSpace(next) ? State.AfterDoctypeName : null));
        break;
      case State.AfterDoctypeName: {
        const isPublic = startsWithKeyword(this.rest(), kept(letters("PUBLIC")));
        const isSystem = startsWithKeyword(this.rest(), kept(letters("SYSTEM")));
        this.index++;
        if (character === ch(">")) {
          this.state = State.BeforeData;
        } else if (isPublic || isSystem) {
          // The tokenizer consumes one character more than the keyword has.
          this.index--;
          for (let i = 0; i < 7; i++) {
            const result = this.consumeUnit();
            if (result instanceof ThrownHandlebarsError) return result;
          }
          this.state = isPublic ? State.AfterDoctypePublicKeyword : State.AfterDoctypeSystemKeyword;
        }
        break;
      }
      case State.AfterDoctypePublicKeyword: {
        let state: State;
        matched2: {
          if (isSpace(character)) {
            state = State.BeforeDoctypePublicIdentifier;
            break matched2;
          }
          switch (character) {
            case ch('"'):
              state = State.DoctypePublicIdentifierDoubleQuoted;
              break matched2;
            case ch("'"):
              state = State.DoctypePublicIdentifierSingleQuoted;
              break matched2;
            case ch(">"):
              state = State.BeforeData;
              break matched2;
          }
          // The tokenizer would loop forever without advancing.
          return new ThrownHandlebarsError(this.error(Message.InvalidDoctype));
        }
        this.state = state as State;
        this.index++;
        break;
      }
      case State.BeforeDoctypePublicIdentifier:
      case State.AfterDoctypeSystemKeyword:
        return new ThrownHandlebarsError(this.error(Message.InvalidDoctype));
      case State.DoctypePublicIdentifierDoubleQuoted:
        this.doctype(next => (next === ch('"') ? State.AfterDoctypePublicIdentifier : null));
        break;
      case State.DoctypePublicIdentifierSingleQuoted:
        this.doctype(next => (next === ch("'") ? State.AfterDoctypePublicIdentifier : null));
        break;
      case State.AfterDoctypePublicIdentifier:
        this.doctype(next => {
          if (isSpace(next)) return State.BetweenDoctypePublicAndSystemIdentifiers;
          if (next === ch('"')) return State.DoctypeSystemIdentifierDoubleQuoted;
          if (next === ch("'")) return State.DoctypeSystemIdentifierSingleQuoted;
          return null;
        });
        break;
      case State.BetweenDoctypePublicAndSystemIdentifiers:
        this.doctype(next => {
          if (next === ch('"')) return State.DoctypeSystemIdentifierDoubleQuoted;
          if (next === ch("'")) return State.DoctypeSystemIdentifierSingleQuoted;
          return null;
        });
        break;
      case State.DoctypeSystemIdentifierDoubleQuoted:
        this.doctype(next => (next === ch('"') ? State.AfterDoctypeSystemIdentifier : null));
        break;
      case State.DoctypeSystemIdentifierSingleQuoted:
        this.doctype(next => (next === ch("'") ? State.AfterDoctypeSystemIdentifier : null));
        break;
      case State.AfterDoctypeSystemIdentifier:
        this.doctype(given => null);
        break;
      case State.CommentStart:
        this.index++;
        if (character === ch("-")) {
          this.dashes = [this.index - 1, this.dashes[1]];
          this.state = State.CommentStartDash;
        } else if (character === ch(">")) {
          this.finishComment();
          this.state = State.BeforeData;
        } else {
          this.appendToComment(this.index - 1, this.index);
          this.state = State.Comment;
        }
        break;
      case State.CommentStartDash:
        if (character === ch("-")) {
          this.dashes = [this.dashes[0], this.index];
          this.index++;
          this.state = State.CommentEnd;
        } else if (character === ch(">")) {
          this.index++;
          this.finishComment();
          this.state = State.BeforeData;
        } else {
          // The tokenizer drops this character, which is one UTF-16 code unit.
          this.isCommentVerbatim = true;
          this.appendToComment(this.dashes[0], this.dashes[0] + 1);
          if (character >= 240) {
            this.index = Math.min(this.index + 4, this.end);
            const ref = new Ref<Text>(this.comment);
            this.tree.append(this.source, ref, letters("\xef\xbf\xbd"));
            this.comment = ref.value;
          } else {
            const result = this.consumeUnit();
            if (result instanceof ThrownHandlebarsError) return result;
            this.index = Math.min(this.index, this.end);
          }
          this.state = State.Comment;
        }
        break;
      case State.Comment: {
        const start = this.index;
        const len = indexOfCharUsize(this.rest(), ch("-"));
        if (len === null) {
          this.index = this.end;
          this.appendToComment(start, this.end);
        } else {
          this.appendToComment(start, start + len);
          this.dashes = [start + len, this.dashes[1]];
          this.index = start + len + 1;
          this.state = State.CommentEndDash;
        }
        break;
      }
      case State.CommentEndDash:
        this.index++;
        if (character === ch("-")) {
          this.dashes = [this.dashes[0], this.index - 1];
          this.state = State.CommentEnd;
        } else {
          this.appendToComment(this.dashes[0], this.dashes[0] + 1);
          this.appendToComment(this.index - 1, this.index);
          this.state = State.Comment;
        }
        break;
      case State.CommentEnd:
        this.index++;
        if (character === ch(">")) {
          this.finishComment();
          this.state = State.BeforeData;
        } else {
          const all: Lasting<usize[]> = [this.dashes[0], this.dashes[1]];
          for (const dash of all) {
            this.appendToComment(dash, dash + 1);
          }
          this.appendToComment(this.index - 1, this.index);
          this.state = State.Comment;
        }
        break;
      case State.TagName:
      case State.EndTagName: {
        this.index++;
        const isEnd = (this.state as State) === State.EndTagName;
        if (isSpace(character)) {
          this.state = State.BeforeAttributeName;
        } else if (character === ch("/")) {
          this.state = State.SelfClosingStartTag;
        } else if (character === ch(">")) {
          const result = this.finishTag();
          if (result instanceof ThrownHandlebarsError) return result;
          this.state = State.BeforeData;
        } else {
          const start = this.index - 1;
          const all = this.rest();
          let count = 0;
          for (const item of all) {
            if (!(!isSpace(item) && !(item === 47 || item === 62))) break;
            count++;
          }
          this.index += count;
          const ref = new Ref<Text>(this.tag.name);
          this.tree.appendSource(this.source, ref, start, this.index);
          this.tag.name = ref.value;
          return true;
        }
        if (isEnd) this.isTagNameBufferEmpty = true;
        break;
      }
      case State.BeforeAttributeName:
        if (isSpace(character)) {
          const all = this.rest();
          let count = 0;
          for (const item of all) {
            if (!isSpace(item)) break;
            count++;
          }
          this.index += count;
        } else if (character === ch("/")) {
          this.state = State.SelfClosingStartTag;
          this.index++;
        } else if (character === ch(">")) {
          this.index++;
          const result = this.finishTag();
          if (result instanceof ThrownHandlebarsError) return result;
          this.state = State.BeforeData;
        } else {
          if (character === ch("=")) return new ThrownHandlebarsError(this.error(Message.UnexpectedCharacter));
          this.state = State.AttributeName;
          this.beginAttribute();
        }
        break;
      case State.AttributeName:
        if (isSpace(character)) {
          this.state = State.AfterAttributeName;
          this.index++;
        } else if (character === ch("/")) {
          const result = this.finishAttributeBeforeSlash();
          if (result instanceof ThrownHandlebarsError) {
            return result;
          }
        } else if (character === ch("=")) {
          this.state = State.BeforeAttributeValue;
          this.index++;
        } else if (character === ch(">")) {
          const result = this.finishAttributeAndTag();
          if (result instanceof ThrownHandlebarsError) {
            return result;
          }
        } else {
          if (character === 34 || character === 39 || character === 60)
            return new ThrownHandlebarsError(this.error(Message.UnexpectedCharacter));
          const text = this.text(this.attribute.name);
          if (text.length === 0 ? startsWithText(this.rest(), "as") : text.length === 1 && text[0] === ch("a") && character === ch("s")) {
            this.index++;
            const result = this.appendToAttributeName();
            if (result instanceof ThrownHandlebarsError) {
              return result;
            }
          } else {
            // The name can't become `as` along the way, so take the whole run.
            const start = this.index;
            const all = this.rest();
            let count = 0;
            for (const item of all) {
              if (!!isSpace(item)) break;
              let holds: boolean;
              switch (item) {
                case 47:
                case 61:
                case 62:
                case 34:
                case 39:
                case 60:
                  holds = true;
                  break;
                default:
                  holds = false;
              }
              if (!!holds) break;
              count++;
            }
            this.index += count;
            const ref = new Ref<Text>(this.attribute.name);
            this.tree.appendSource(this.source, ref, start, this.index);
            this.attribute.name = ref.value;
          }
        }
        break;
      case State.AfterAttributeName:
        if (isSpace(character)) {
          this.index++;
        } else if (character === ch("/")) {
          const result = this.finishAttributeBeforeSlash();
          if (result instanceof ThrownHandlebarsError) {
            return result;
          }
        } else if (character === ch("=")) {
          this.index++;
          this.state = State.BeforeAttributeValue;
        } else if (character === ch(">")) {
          const result = this.finishAttributeAndTag();
          if (result instanceof ThrownHandlebarsError) {
            return result;
          }
        } else {
          this.beginAttributeValue(false);
          const result = this.finishAttributeValue();
          if (result instanceof ThrownHandlebarsError) return result;
          this.state = State.AttributeName;
          this.beginAttribute();
          this.index++;
          const appendToAttributeName = this.appendToAttributeName();
          if (appendToAttributeName instanceof ThrownHandlebarsError) return appendToAttributeName;
        }
        break;
      case State.BeforeAttributeValue:
        if (isSpace(character)) {
          this.index++;
        } else if (character === ch('"') || character === ch("'")) {
          this.state = character === ch('"') ? State.AttributeValueDoubleQuoted : State.AttributeValueSingleQuoted;
          this.beginAttributeValue(true);
          this.index++;
        } else if (character === ch(">")) {
          const result = this.finishAttributeAndTag();
          if (result instanceof ThrownHandlebarsError) {
            return result;
          }
        } else {
          this.state = State.AttributeValueUnquoted;
          this.beginAttributeValue(false);
          this.index++;
          this.appendToAttributeValue(this.index - 1, this.index);
        }
        break;
      case State.AttributeValueDoubleQuoted: {
        const result = this.quotedAttributeValue(ch('"'));
        if (result instanceof ThrownHandlebarsError) return result;
        break;
      }
      case State.AttributeValueSingleQuoted: {
        const result = this.quotedAttributeValue(ch("'"));
        if (result instanceof ThrownHandlebarsError) return result;
        break;
      }
      case State.AttributeValueUnquoted:
        if (isSpace(character)) {
          const result = this.finishAttributeValue();
          if (result instanceof ThrownHandlebarsError) return result;
          this.index++;
          this.state = State.BeforeAttributeName;
        } else if (character === ch("/")) {
          const result = this.finishAttributeValue();
          if (result instanceof ThrownHandlebarsError) return result;
          this.index++;
          this.state = State.SelfClosingStartTag;
        } else if (character === ch(">")) {
          const result = this.finishAttributeValue();
          if (result instanceof ThrownHandlebarsError) return result;
          this.index++;
          const finishTag = this.finishTag();
          if (finishTag instanceof ThrownHandlebarsError) return finishTag;
          this.state = State.BeforeData;
        } else {
          this.index++;
          this.appendToAttributeValue(this.index - 1, this.index);
        }
        break;
      case State.AfterAttributeValueQuoted:
        if (isSpace(character)) {
          this.index++;
          this.state = State.BeforeAttributeName;
        } else if (character === ch("/")) {
          this.index++;
          this.state = State.SelfClosingStartTag;
        } else if (character === ch(">")) {
          this.index++;
          const result = this.finishTag();
          if (result instanceof ThrownHandlebarsError) return result;
          this.state = State.BeforeData;
        } else {
          this.state = State.BeforeAttributeName;
        }
        break;
      case State.SelfClosingStartTag:
        if (character === ch(">")) {
          this.index++;
          if (this.tag.isEnd) return new ThrownHandlebarsError(this.errorAt(Message.SelfClosingEndTag, this.tag.start));
          this.tag.isSelfClosing = true;
          const result = this.finishTag();
          if (result instanceof ThrownHandlebarsError) return result;
          this.state = State.BeforeData;
        } else {
          this.state = State.BeforeAttributeName;
        }
        break;
      default:
        this.index++;
        if (startsTagName(character)) {
          this.state = State.EndTagName;
          this.beginTag(true);
          this.appendToTagName();
        } else {
          this.tree.hasLostText = true;
        }
        break;
    }
    return true;
  }

  /** `ContentStatement`: `tokenizePart` and `flushData`. */
  content(this: Pinned<Builder>, start: usize, end: usize): true | ThrownHandlebarsError {
    this.index = start;
    this.end = end;
    // An escaped mustache is only printed with its backslash in a text or an attribute value.
    if (startsWithText(cut(this.source, start, end), "{{")) {
      const state = this.state;
      matched: {
        switch (state) {
          case State.BeforeData:
          case State.BeforeAttributeValue:
          case State.AttributeValueDoubleQuoted:
          case State.AttributeValueSingleQuoted:
          case State.AttributeValueUnquoted:
            break matched;
          case State.CommentStart:
          case State.CommentStartDash:
          case State.Comment:
          case State.CommentEndDash:
          case State.CommentEnd:
            this.isCommentVerbatim = true;
            break matched;
          case State.TagName:
          case State.EndTagName:
          case State.BeforeAttributeName:
          case State.AttributeName:
          case State.AfterAttributeName:
          case State.AfterAttributeValueQuoted:
          case State.SelfClosingStartTag:
            this.tag.isVerbatim = true;
            break matched;
        }
        if (stateIsInDoctype(state)) break matched;
        this.tree.hasLostText = true;
      }
    }
    // The tokenizer skips a character.
    const old = this.hasReadTooFar;
    this.hasReadTooFar = false;
    if (old) {
      const peek = this.peek();
      if (peek === null || (peek !== null && peek === 10)) return new ThrownHandlebarsError(this.error(Message.UnexpectedCharacter));
      const result = this.consumeUnit();
      if (result instanceof ThrownHandlebarsError) return result;
      this.tree.hasLostText = true;
    }
    for (let character: u8 | null = this.peek(); character !== null; character = this.peek()) {
      const wasInDoctype = stateIsInDoctype(this.state);
      const result = this.step(character);
      if (result instanceof ThrownHandlebarsError) return result;
      if (wasInDoctype && this.state === State.BeforeData) {
        const end = Math.min(this.index, this.end);
        const doctype = this.tree.add({ kind: HandlebarsAstKindKind.Doctype }, this.tagOpen, end);
        this.children.push(doctype);
      }
    }
    this.hasReadTooFar = this.index > this.end;
    this.index = this.end;
    if (this.state === State.Data) {
      this.finishData();
      this.state = State.BeforeData;
    }
    return true;
  }

  addElementModifier(this: Pinned<Builder>, mustache: u32): true | ThrownHandlebarsError {
    const kind = this.tree.kind(mustache);
    if (kind.kind !== HandlebarsAstKindKind.Mustache) return new ThrownHandlebarsError(this.error(Message.MisplacedMustache));
    const { call, isTrusting, strip } = kind;
    // An `ElementModifierStatement` stores neither the third brace nor the tilde.
    if (isTrusting || strip !== 0) this.tree.keepVerbatim(mustache);
    let isEnd = this.tag.isEnd;
    if (!isEnd) {
      const kind = this.tree.kind(call.path);
      isEnd = !(kind.kind === HandlebarsAstKindKind.Path || kind.kind === HandlebarsAstKindKind.SubExpression);
    }
    if (isEnd) return new ThrownHandlebarsError(this.error(Message.MisplacedMustache));
    if (mustache < this.tree.nodes.length) {
      this.tree.nodes.room[mustache] = this.tree.nodes.room[mustache].withKind({ kind: HandlebarsAstKindKind.ElementModifier, call });
    }
    this.tagParts[1].push(mustache);
    return true;
  }

  mustache(this: Pinned<Builder>, mustache: u32): true | ThrownHandlebarsError {
    switch (this.state) {
      case State.TagOpen:
      case State.TagName:
        return new ThrownHandlebarsError(this.error(Message.MisplacedMustache));
      case State.BeforeAttributeName: {
        const result = this.addElementModifier(mustache);
        if (result instanceof ThrownHandlebarsError) return result;
        break;
      }
      case State.AttributeName:
      case State.AfterAttributeName: {
        this.beginAttributeValue(false);
        const result = this.finishAttributeValue();
        if (result instanceof ThrownHandlebarsError) return result;
        const addElementModifier = this.addElementModifier(mustache);
        if (addElementModifier instanceof ThrownHandlebarsError) return addElementModifier;
        this.state = State.BeforeAttributeName;
        break;
      }
      case State.AfterAttributeValueQuoted: {
        const result = this.addElementModifier(mustache);
        if (result instanceof ThrownHandlebarsError) return result;
        this.state = State.BeforeAttributeName;
        break;
      }
      case State.BeforeAttributeValue:
        this.beginAttributeValue(false);
        this.appendDynamicAttributeValuePart(mustache);
        this.state = State.AttributeValueUnquoted;
        break;
      case State.AttributeValueDoubleQuoted:
      case State.AttributeValueSingleQuoted:
      case State.AttributeValueUnquoted:
        this.appendDynamicAttributeValuePart(mustache);
        break;
      case State.CommentStart:
      case State.CommentStartDash:
      case State.CommentEndDash:
      case State.CommentEnd:
        // At the start or the end of a comment, `@glimmer/syntax` would move the mustache before the comment.
        this.isCommentVerbatim = true;
        this.state = State.Comment;
        break;
      default: {
        const state = this.state as State;
        this.tree.hasLostText ||= !(state === State.BeforeData || state === State.Data);
        this.children.push(mustache);
      }
    }
    return true;
  }

  statement(this: Pinned<Builder>, index: usize, statement: Statement): true | ThrownHandlebarsError {
    if (statement.kind.kind === StatementKindTag.Content) {
      return this.content(statement.start, statement.end);
    }
    const { start, end } = statement;
    if ((statement.kind as StatementKind).kind === StatementKindTag.Unsupported)
      return new ThrownHandlebarsError(this.errorAt(Message.UnsupportedMustache, statement.start));
    // In an HTML comment, mustaches are text.
    if (this.state === State.Comment) {
      this.appendToComment(start, end);
      return true;
    }
    const kind = statement.kind as StatementKind;
    switch (kind.kind) {
      case StatementKindTag.Content:
      case StatementKindTag.Unsupported:
        break;
      case StatementKindTag.Comment: {
        const value = kind.value;
        const comment = this.tree.add({ kind: HandlebarsAstKindKind.MustacheComment, value }, start, end);
        const state = this.state as State;
        if ((state === State.BeforeAttributeName || state === State.AfterAttributeName) && !this.tag.isEnd) {
          this.tagParts[2].push(comment);
        } else if (state === State.BeforeData || state === State.Data) {
          this.children.push(comment);
        } else {
          return new ThrownHandlebarsError(this.errorAt(Message.MisplacedComment, statement.start));
        }
        break;
      }
      case StatementKindTag.Mustache: {
        const { node, isValid, isVerbatim } = kind;
        if (!isValid) return new ThrownHandlebarsError(this.errorAt(Message.UnsupportedMustache, statement.start));
        if (isVerbatim) this.tree.keepVerbatim(node);
        const result = this.mustache(node);
        if (result instanceof ThrownHandlebarsError) return result;
        break;
      }
      case StatementKindTag.Block: {
        const { node, firstEnd, hasSecond, isInverted, isValid, isVerbatim, blockParams } = kind;
        const state = this.state as State;
        if (!(state === State.Data || state === State.BeforeData) || !isValid)
          return new ThrownHandlebarsError(this.errorAt(Message.MisplacedBlock, statement.start));
        const first = index + 1;
        const second = statement.next;
        let defaultBlock: u32;
        let elseBlock: u32;
        if (isInverted) {
          const result = this.block([firstEnd, second], Range.default());
          if (result instanceof ThrownHandlebarsError) return result;
          const block = this.block([first, firstEnd], Range.default());
          if (block instanceof ThrownHandlebarsError) return block;
          defaultBlock = result;
          elseBlock = block;
        } else if (!isInverted && hasSecond) {
          const result = this.block([first, firstEnd], blockParams);
          if (result instanceof ThrownHandlebarsError) return result;
          const block = this.block([firstEnd, second], Range.default());
          if (block instanceof ThrownHandlebarsError) return block;
          defaultBlock = result;
          elseBlock = block;
        } else {
          const result = this.block([first, firstEnd], blockParams);
          if (result instanceof ThrownHandlebarsError) return result;
          defaultBlock = result;
          elseBlock = AST_NOTHING;
        }
        if (node < this.tree.nodes.length) {
          this.tree.nodes.room[node] = this.tree.nodes.room[node].withStart(start >>> 0);
          this.tree.nodes.room[node] = this.tree.nodes.room[node].withEnd(end >>> 0);
          this.tree.nodes.room[node] = this.tree.nodes.room[node].withIsVerbatim(isVerbatim);
          const kind = this.tree.nodes.room[node].kind;
          if (kind.kind === HandlebarsAstKindKind.BlockStatement) {
            let program: u32 = kind.program;
            let inverse: u32 = kind.inverse;
            program = defaultBlock;
            this.tree.nodes.room[node] = this.tree.nodes.room[node].withKind(withProgramOfKind(this.tree.nodes.room[node].kind, program));
            inverse = elseBlock;
            this.tree.nodes.room[node] = this.tree.nodes.room[node].withKind(withInverseOfKind(this.tree.nodes.room[node].kind, inverse));
          }
        }
        this.children.push(node);
        break;
      }
    }
    return true;
  }

  /** `parseProgram` */
  body(this: Pinned<Builder>, given: [usize, usize]): Range | ThrownHandlebarsError {
    const [first, last] = given;
    if (first >= last) return Range.default();
    if (!this.room.hasRoom()) {
      return new ThrownHandlebarsError({ kind: ErrorKind.NestedTooDeeply });
    }
    const depth = this.stack.length;
    this.stack.push(new Frame(AST_NOTHING, this.children.length));
    let index: usize = first;
    while (index < last) {
      if (index >= this.statements.length) break;
      const statement = this.statements[index];
      const result = this.statement(index, statement);
      if (result instanceof ThrownHandlebarsError) return result;
      index = statement.next;
    }
    // The rest of an unfinished tag or comment would continue after the block or get lost.
    this.tree.hasLostText ||= this.state !== State.BeforeData;
    // An element that's still open here is an error.
    const frame = this.stack.length > 0 ? this.stack.pop() : null;
    if (frame !== null && this.stack.length === depth) return this.takeChildren(frame.base);
    if (frame !== null && frame.element !== AST_NOTHING)
      return new ThrownHandlebarsError(this.errorAt(Message.UnclosedElement, this.tree.node(frame.element).start));
    return new ThrownHandlebarsError(this.error(Message.EndTagWithoutStartTag));
  }

  /** `Program` */
  block(this: Pinned<Builder>, statements: [usize, usize], blockParams: Range): u32 | ThrownHandlebarsError {
    "use inline";
    const body = this.body(statements);
    if (body instanceof ThrownHandlebarsError) return body;
    return this.tree.add({ kind: HandlebarsAstKindKind.Block, body, blockParams }, 0, 0);
  }
}

/** Builds the template from `statements` and adds it to `tree`. `front_matter` becomes its first child. */
export function build(
  source: Bytes,
  statements: Lasting<Statement[]>,
  frontMatter: u32 | null,
  tree: Pinned<Tree>,
  rejection: Aim<SyntaxError>,
): u32 | ThrownHandlebarsError {
  const pair: [Pinned<Vec<u32>>, Pinned<Vec<u32>>, Pinned<Vec<u32>>] = [
    pinned(new Vec<u32>()),
    pinned(new Vec<u32>()),
    pinned(new Vec<u32>()),
  ];
  const builder = pinned(
    new Builder(
      source,
      rejection,
      statements,
      tree,
      State.BeforeData,
      /* index */ 0,
      /* end */ 0,
      /* hasReadTooFar */ false,
      /* isTagNameBufferEmpty */ true,
      /* tagOpen */ 0,
      Tag.default(),
      /* tagParts */ [pair[0], pair[1], pair[2]],
      /* sortedTagParts */ new Vec<u32>(),
      /* tagParams */ new Vec<Text>(),
      Attribute.default(),
      /* attributeParts */ new Vec<u32>(),
      /* start */ 0,
      /* comment */ TEXT_EMPTY,
      /* isCommentVerbatim */ false,
      /* dashes */ [0, 0],
      /* stack */ new Vec<Frame>(),
      /* children */ new Vec<u32>(),
      /* room */ Stack.forTree(),
    ),
  );
  const result = builder.body([0, statements.length]);
  if (result instanceof ThrownHandlebarsError) return result;
  let body = result;
  if (frontMatter !== null) {
    const list = builder.tree.list(body);
    const nodes = pinned(new Vec<u32>());
    for (const item of [frontMatter] as const) {
      nodes.push(item);
    }
    nodes.add(list);
    body = builder.tree.addList(nodes.all());
  }
  return builder.tree.add({ kind: HandlebarsAstKindKind.Template, body }, 0, source.length);
}
