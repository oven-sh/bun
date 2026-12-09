"use on demand";
"use among threads";
import { Buf, concat, oneByte, stripPrefix, stripPrefixBytes, trimAscii, trimAsciiEnd } from "../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  cut,
  endsWithText,
  isAsciiAlphanumeric,
  isAsciiLetter,
  isAsciiLower,
  isSame,
  isText,
  startsWith,
  startsWithText,
} from "../../../rust/bytes.ts";
import { Ref, holdsFor, orderOf, unreachable } from "../../../rust/core.ts";
import { eqIgnoreAsciiCase, isAsciiCode } from "../../../rust/formatting.ts";
import { fromU32 } from "../../../rust/integers.ts";
import { ThrownUsize, positionFrom } from "../../../rust/lists.ts";
import { type Aim, aim, aimed } from "../../../rust/pointers.ts";
import { lenUtf8Char } from "../../../rust/rare.ts";
import { isUppercaseChar } from "../../../rust/texts.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { bitOf, ch, letters, subarray } from "dough";
import {
  contains,
  containsChar,
  immutableLastIndexOfChar,
  indexOf,
  indexOfAny,
  indexOfCharUsize,
  isRegexpWordByte,
  lastIndexOf,
  split,
  splitOnceChar,
} from "../../bun-core/string/immutable.ts";
import { jsWhitespaceLen, trimJsWhitespaceEnd, trimJsWhitespaceStart } from "../../bun-core/string/immutable/whitespace.ts";
import { type Wtf8Codepoints, wtf8Codepoints, wtf8CodepointsNext } from "../../bun-core/string/immutable/wtf8-text.ts";
import { isIdentifierStart, isTypeScriptIdentifierPart } from "../../bun-core/string/index.ts";
import { OfU8AndBytes, OfUsize } from "../../common/manuals.ts";
import {
  type AstValue,
  Comment,
  type DirectiveKind,
  DirectiveKindTag,
  Element,
  ElementKind,
  Expression,
  ExpressionKind,
  Pattern,
  Span,
  type SvelteAstKind,
  SvelteAstKindKind,
  ToInstanceOfTree,
  ToModuleOfTree,
  Tree,
  ValueKind,
  valueParts,
  withAlternateOfKind,
  withCatch_OfKind,
  withErrorOfKind,
  withFallbackOfKind,
  withThenOfKind,
  withValueOfKind,
} from "./ast.ts";
import { Message, SyntaxError, ThrownSyntaxErrorSyntaxError } from "../syntax-error.ts";
import { CLOSING_TAG_OMITTED_TABLE, CLOSING_TAG_OMITTED_OPTION_ETC, CLOSING_TAG_OMITTED_TBODY_ETC } from "../tables.ts";
import { type Cow, CowKind } from "../../model/alloc/borrow.ts";
import "../../model/rustc-hash.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";

export abstract class Js {
  abstract start(a: boolean): void;
  abstract expressionAt(a: Bytes, b: usize): ParsedExpression | ThrownUsize;
  abstract endsOfExpressions(a: Bytes, b: usize, c: usize): Pinned<Vec<usize>>;
  abstract statementAt(a: Bytes, b: usize): Statement | ThrownUsize;
  abstract typeAt(a: Bytes, b: usize): [Span, boolean] | ThrownUsize;
  abstract checkPattern(a: Bytes, b: Span): boolean | ThrownUsize;
  abstract checkParameters(a: Bytes, b: Span): true | ThrownUsize;
}

const CLOSING_TAG_OMITTED_ADDRESS_ETC: Lasting<Bytes[]> = [
  letters("address"),
  letters("article"),
  letters("aside"),
  letters("blockquote"),
  letters("div"),
  letters("dl"),
  letters("fieldset"),
  letters("footer"),
  letters("form"),
  letters("h1"),
  letters("h2"),
  letters("h3"),
  letters("h4"),
  letters("h5"),
  letters("h6"),
  letters("header"),
  letters("hgroup"),
  letters("hr"),
  letters("main"),
  letters("menu"),
  letters("nav"),
  letters("ol"),
  letters("p"),
  letters("pre"),
  letters("section"),
  letters("table"),
  letters("ul"),
];

const CLOSING_TAG_OMITTED_RT_ETC: Lasting<Bytes[]> = [letters("rt"), letters("rp")];

const CLOSING_TAG_OMITTED_TR_ETC: Lasting<Bytes[]> = [letters("tr"), letters("tbody")];

const CLOSING_TAG_OMITTED_TD_ETC: Lasting<Bytes[]> = [letters("td"), letters("th"), letters("tr")];

const READ_DECLARATION_TABLE: Lasting<Bytes[]> = [letters("var"), letters("interface"), letters("enum")];

const READ_DECLARATION_LET_ETC: Lasting<Bytes[]> = [letters("let"), letters("const"), letters("type")];

function fail<U>(message: Message, at: usize): U {
  "use cold";
  return new ThrownSyntaxErrorSyntaxError(new SyntaxError(message, at >>> 0)) as U;
}

/** The result of acorn's `parseExpressionAt`. */
export class ParsedExpression implements Value {
  constructor(
    /** Without its surrounding parentheses. */
    readonly expression: Expression,
    /** `node.end`, which is after the parentheses. */
    readonly end: u32,
    /** For a sequence, its first expression without parentheses. */
    readonly first: Expression | null,
    /**
     * The outermost `a as T` that ends where the expression (or a sequence's first expression) ends, given as the
     * end of `a` and the start of `T`.
     */
    readonly assertion: [u32, u32] | null,
  ) {}

  withExpression(value: Expression): ParsedExpression {
    "use inline";
    return new ParsedExpression(/* expression */ value, this.end, this.first, this.assertion);
  }
}

/** The result of acorn's `parseStatement`. */
export const enum StatementKind {
  /** `let` or `const`, with the declaration's end offset. */
  Declaration,
  /** `var`, `using`. */
  OtherDeclaration,
  Expression,
  Other,
}
export type Statement =
  | { readonly kind: StatementKind.Declaration; readonly value: u32 }
  | { readonly kind: StatementKind.OtherDeclaration }
  | { readonly kind: StatementKind.Expression }
  | { readonly kind: StatementKind.Other };

const VOID_ELEMENT_NAMES: Lasting<Bytes[]> = [
  letters("area"),
  letters("base"),
  letters("br"),
  letters("col"),
  letters("command"),
  letters("embed"),
  letters("hr"),
  letters("img"),
  letters("input"),
  letters("keygen"),
  letters("link"),
  letters("meta"),
  letters("param"),
  letters("source"),
  letters("track"),
  letters("wbr"),
];

/** `isVoid` */
function isVoid(name: Bytes): boolean {
  "use inline";
  return VOID_ELEMENT_NAMES.some(other => isSame(other, name)) || eqIgnoreAsciiCase(name, letters("!doctype"));
}

export const RESERVED_WORDS: Lasting<Bytes[]> = [
  letters("arguments"),
  letters("await"),
  letters("break"),
  letters("case"),
  letters("catch"),
  letters("class"),
  letters("const"),
  letters("continue"),
  letters("debugger"),
  letters("default"),
  letters("delete"),
  letters("do"),
  letters("else"),
  letters("enum"),
  letters("eval"),
  letters("export"),
  letters("extends"),
  letters("false"),
  letters("finally"),
  letters("for"),
  letters("function"),
  letters("if"),
  letters("implements"),
  letters("import"),
  letters("in"),
  letters("instanceof"),
  letters("interface"),
  letters("let"),
  letters("new"),
  letters("null"),
  letters("package"),
  letters("private"),
  letters("protected"),
  letters("public"),
  letters("return"),
  letters("static"),
  letters("super"),
  letters("switch"),
  letters("this"),
  letters("throw"),
  letters("true"),
  letters("try"),
  letters("typeof"),
  letters("var"),
  letters("void"),
  letters("while"),
  letters("with"),
  letters("yield"),
];

/** `closingTagOmitted(current, next)` */
export function closingTagOmitted(current: Bytes, next: Bytes): boolean {
  const closing: Lasting<Bytes[]> = isText(current, "li")
    ? [letters("li")]
    : isText(current, "dt") || isText(current, "dd")
      ? CLOSING_TAG_OMITTED_TABLE
      : current.length === 1 && current[0] === ch("p")
        ? CLOSING_TAG_OMITTED_ADDRESS_ETC
        : isText(current, "rt") || isText(current, "rp")
          ? CLOSING_TAG_OMITTED_RT_ETC
          : isText(current, "optgroup")
            ? [letters("optgroup")]
            : isText(current, "option")
              ? CLOSING_TAG_OMITTED_OPTION_ETC
              : isText(current, "thead") || isText(current, "tbody")
                ? CLOSING_TAG_OMITTED_TBODY_ETC
                : isText(current, "tfoot")
                  ? [letters("tbody")]
                  : isText(current, "tr")
                    ? CLOSING_TAG_OMITTED_TR_ETC
                    : isText(current, "td") || isText(current, "th")
                      ? CLOSING_TAG_OMITTED_TD_ETC
                      : [];
  return closing.some(other => isSame(other, next));
}

/** `PCENChar`, minus the ASCII characters. */
function isCustomElementCharacter(c: u32): boolean {
  if (
    c === 183 ||
    (c >= 192 && c <= 214) ||
    (c >= 216 && c <= 246) ||
    (c >= 248 && c <= 893) ||
    (c >= 895 && c <= 0x1fff) ||
    (c >= 8204 && c <= 8205) ||
    (c >= 8255 && c <= 0x2040) ||
    (c >= 8304 && c <= 8591) ||
    (c >= 11264 && c <= 12271) ||
    (c >= 12289 && c <= 55295) ||
    (c >= 63744 && c <= 64975) ||
    (c >= 65008 && c <= 65533) ||
    (c >= 0x10000 && c <= 0xeffff)
  )
    return true;
  return false;
}

const RESERVED_TAG_NAMES: Lasting<Bytes[]> = [
  letters("annotation-xml"),
  letters("color-profile"),
  letters("font-face"),
  letters("font-face-src"),
  letters("font-face-uri"),
  letters("font-face-format"),
  letters("font-face-name"),
  letters("missing-glyph"),
];

/** `regex_valid_tag_name` in `read/options.js`: `^[a-z]${tag_name_char}*-${tag_name_char}*$` */
function isValidCustomElementName(name: Bytes): boolean {
  if (!(name.length > 0 && isAsciiLower(name[0]) && containsChar(name, ch("-")))) return false;
  let iterator = wtf8Codepoints(name);
  let found: boolean = true;
  for (;;) {
    const ref = new Ref<Wtf8Codepoints>(iterator);
    const result = wtf8CodepointsNext(ref);
    iterator = ref.value;
    if (result === null) break;
    const c = result[1];
    let holds: boolean;
    switch (c) {
      case 97:
      case 98:
      case 99:
      case 100:
      case 101:
      case 102:
      case 103:
      case 104:
      case 105:
      case 106:
      case 107:
      case 108:
      case 109:
      case 110:
      case 111:
      case 112:
      case 113:
      case 114:
      case 115:
      case 116:
      case 117:
      case 118:
      case 119:
      case 120:
      case 121:
      case 122:
      case 48:
      case 49:
      case 50:
      case 51:
      case 52:
      case 53:
      case 54:
      case 55:
      case 56:
      case 57:
      case 95:
      case 46:
      case 45:
        holds = true;
        break;
      default:
        holds = false;
    }
    if (!(holds || isCustomElementCharacter(c))) {
      found = false;
      break;
    }
  }
  return found;
}

/** `isValidElementName` */
function isValidElementName(name: Bytes): boolean {
  // `/^![a-zA-Z]+$/`
  if (name.length >= 1 && name[0] === ch("!")) {
    const rest = cut(name, 1);
    if (rest.length !== 0 && rest.every(x => isAsciiLetter(x))) return true;
  }
  // `/^[a-zA-Z][a-zA-Z0-9]*:[a-zA-Z][a-zA-Z0-9-]*[a-zA-Z0-9]$/`
  const parts = splitOnceChar(name, ch(":"));
  if (parts !== null) {
    const [before, following] = parts;
    if (before.length > 0 && isAsciiLetter(before[0]) && before.every(x => isAsciiAlphanumeric(x)) && following.length >= 2) {
      const first = following[0];
      const last = following[following.length - 1];
      const middle = cut(following, 1, following.length - 1);
      if (isAsciiLetter(first) && isAsciiAlphanumeric(last) && middle.every(x => isAsciiAlphanumeric(x) || x === ch("-"))) return true;
    }
  }
  // `REGEX_VALID_TAG_NAME`
  let count = 0;
  for (const item of name) {
    if (!isAsciiAlphanumeric(item)) break;
    count++;
  }
  if (!(name.length > 0 && isAsciiLetter(name[0]))) return false;
  const x = cut(name, count);
  if (x.length === 0) return true;
  if (x.length >= 1 && x[0] === ch("-")) {
    const rest = cut(x, 1);
    let iterator = wtf8Codepoints(rest);
    let found: boolean = true;
    for (;;) {
      const ref = new Ref<Wtf8Codepoints>(iterator);
      const result = wtf8CodepointsNext(ref);
      iterator = ref.value;
      if (result === null) break;
      const c = result[1];
      let holds: boolean;
      switch (c) {
        case 48:
        case 49:
        case 50:
        case 51:
        case 52:
        case 53:
        case 54:
        case 55:
        case 56:
        case 57:
        case 65:
        case 66:
        case 67:
        case 68:
        case 69:
        case 70:
        case 71:
        case 72:
        case 73:
        case 74:
        case 75:
        case 76:
        case 77:
        case 78:
        case 79:
        case 80:
        case 81:
        case 82:
        case 83:
        case 84:
        case 85:
        case 86:
        case 87:
        case 88:
        case 89:
        case 90:
        case 97:
        case 98:
        case 99:
        case 100:
        case 101:
        case 102:
        case 103:
        case 104:
        case 105:
        case 106:
        case 107:
        case 108:
        case 109:
        case 110:
        case 111:
        case 112:
        case 113:
        case 114:
        case 115:
        case 116:
        case 117:
        case 118:
        case 119:
        case 120:
        case 121:
        case 122:
        case 46:
        case 45:
        case 95:
          holds = true;
          break;
        default:
          holds = false;
      }
      if (!(holds || isCustomElementCharacter(c))) {
        found = false;
        break;
      }
    }
    return found;
  }
  return false;
}

/** `regex_valid_component_name` */
function isValidComponentName(name: Bytes): boolean {
  // `[$\u200c\u200d\p{ID_Continue}]`
  const iterator = wtf8Codepoints(name);
  let iterator2 = wtf8Codepoints(name);
  let first: u32 | null = null;
  for (;;) {
    const ref = new Ref<Wtf8Codepoints>(iterator2);
    const result = wtf8CodepointsNext(ref);
    iterator2 = ref.value;
    if (result === null) break;
    first = result[1];
    break;
  }
  if (first === null) return false;
  // `\p{Lu}[$\u200c\u200d\p{ID_Continue}.]*`
  const fromU322 = fromU32(first);
  if (fromU322 !== null && isUppercaseChar(fromU322)) {
    let iterator = wtf8Codepoints(name);
    let holds: boolean = true;
    let count = 0;
    for (;;) {
      const ref = new Ref<Wtf8Codepoints>(iterator);
      const result = wtf8CodepointsNext(ref);
      iterator = ref.value;
      if (result === null) break;
      const c = result[1];
      if (!(count++ >= 1)) continue;
      if (!(isTypeScriptIdentifierPart(c | 0) || c === 46)) {
        holds = false;
        break;
      }
    }
    if (holds) return true;
  }
  // `\p{ID_Start}[..]*(?:\.[..]+)+`
  const parts = split(name, letters("."));
  const head = parts.next() ?? NOTHING;
  let iterator3 = wtf8Codepoints(head);
  const all = pinned(new Vec<u32>());
  for (;;) {
    const ref = new Ref<Wtf8Codepoints>(iterator3);
    const result = wtf8CodepointsNext(ref);
    iterator3 = ref.value;
    if (result === null) break;
    all.push(result[1]);
  }
  let allHead = all.all();
  const left = allHead;
  if (left.length > 0) allHead = subarray(left, 1);
  const startsWell = left.length > 0 && holdsFor(left[0], c => isIdentifierStart(c) && c !== 36 && c !== 95);
  let count: i32 = 0;
  let holds = startsWell;
  if (holds) {
    let holds2: boolean = true;
    for (;;) {
      const left = allHead;
      if (left.length === 0) break;
      allHead = subarray(left, 1);
      if (!isTypeScriptIdentifierPart(left[0] | 0)) {
        holds2 = false;
        break;
      }
    }
    holds = holds2;
  }
  let holds2 = holds;
  if (holds2) {
    let holds: boolean = true;
    for (let part = parts.iteratorNext(); part !== null; part = parts.iteratorNext()) {
      count = (count + 1) | 0;
      let partHolds = part.length !== 0;
      if (partHolds) {
        let iterator = wtf8Codepoints(part);
        let holds: boolean = true;
        for (;;) {
          const ref = new Ref<Wtf8Codepoints>(iterator);
          const result = wtf8CodepointsNext(ref);
          iterator = ref.value;
          if (result === null) break;
          if (!isTypeScriptIdentifierPart(result[1] | 0)) {
            holds = false;
            break;
          }
        }
        partHolds = holds;
      }
      if (!partHolds) {
        holds = false;
        break;
      }
    }
    holds2 = holds;
  }
  return holds2 && count > 0;
}

function metaTag(name: Bytes): ElementKind | null {
  if (isText(name, "svelte:head")) return ElementKind.SvelteHead;
  if (isText(name, "svelte:options")) return ElementKind.SvelteOptions;
  if (isText(name, "svelte:window")) return ElementKind.SvelteWindow;
  if (isText(name, "svelte:document")) return ElementKind.SvelteDocument;
  if (isText(name, "svelte:body")) return ElementKind.SvelteBody;
  if (isText(name, "svelte:element")) return ElementKind.SvelteElement;
  if (isText(name, "svelte:component")) return ElementKind.SvelteComponent;
  if (isText(name, "svelte:self")) return ElementKind.SvelteSelf;
  if (isText(name, "svelte:fragment")) return ElementKind.SvelteFragment;
  if (isText(name, "svelte:boundary")) return ElementKind.SvelteBoundary;
  return null;
}

function isRootOnly(kind: ElementKind): boolean {
  "use inline";
  switch (kind) {
    case ElementKind.SvelteHead:
    case ElementKind.SvelteOptions:
    case ElementKind.SvelteWindow:
    case ElementKind.SvelteDocument:
    case ElementKind.SvelteBody:
      return true;
    default:
      return false;
  }
}

/** `get_directive_type`. `Err(())` means `style`. */
function directiveKind(name: Bytes): DirectiveKind | null | undefined {
  if (isText(name, "use")) return { kind: DirectiveKindTag.Use };
  if (isText(name, "animate")) return { kind: DirectiveKindTag.Animate };
  if (isText(name, "bind")) return { kind: DirectiveKindTag.Bind };
  if (isText(name, "class")) return { kind: DirectiveKindTag.Class };
  if (isText(name, "style")) return null;
  if (isText(name, "on")) return { kind: DirectiveKindTag.On };
  if (isText(name, "let")) return { kind: DirectiveKindTag.Let };
  if (isText(name, "in")) return { kind: DirectiveKindTag.Transition, first: true, second: false };
  if (isText(name, "out")) return { kind: DirectiveKindTag.Transition, first: false, second: true };
  if (isText(name, "transition")) return { kind: DirectiveKindTag.Transition, first: true, second: true };
  return undefined;
}

/** Where a sequence of text and expression tags ends. */
const enum SequenceEndKind {
  /** At this quote. */
  Quote,
  /** `regex_invalid_unquoted_attribute_value` */
  Unquoted,
  /** `regex_closing_textarea_tag` */
  Textarea,
}
type SequenceEnd =
  | { readonly kind: SequenceEndKind.Quote; readonly value: u8 }
  | { readonly kind: SequenceEndKind.Unquoted }
  | { readonly kind: SequenceEndKind.Textarea };

class Parser implements Value {
  constructor(
    /** `template` */
    readonly text: Bytes,
    /** `template.length`, which `{#each}` temporarily shortens. */
    public len: usize,
    public index: usize,
    readonly tree: Inline<Pinned<Tree>>,
    /** `stack`, without the root. */
    readonly stack: Inline<Pinned<Vec<u32>>>,
    /** For each entry of `stack`, the `parentIsHead` and `parentIsShadowrootTemplate` that its children see. */
    readonly ancestorFlags: Inline<Pinned<Vec<[boolean, boolean]>>>,
    /**
     * A cache: where the last search for a `>` started, and where it found one. The text's length means there's
     * none.
     */
    public nextEndOfTag: [usize, usize],
    readonly fragments: Inline<Pinned<Vec<u32>>>,
    /** `meta_tags` */
    readonly seenMetaTags: Inline<Pinned<Vec<ElementKind>>>,
    /** `tag` and `depth`. */
    public lastAutoClosedTag: [Bytes, usize] | null,
    /** `ts` */
    readonly isTypescript: boolean,
    readonly js: Js,
  ) {}

  template(this: Pinned<Parser>): Bytes {
    return cut(this.text, 0, this.len);
  }

  rest(this: Pinned<Parser>): Bytes {
    "use inline";
    return this.index <= this.len && this.len <= this.text.length ? cut(this.text, this.index, this.len) : NOTHING;
  }

  matches(this: Pinned<Parser>, text: Bytes): boolean {
    return startsWith(this.rest(), text);
  }

  eat(this: Pinned<Parser>, text: Bytes): boolean {
    const isNext = this.matches(text);
    if (isNext) this.index += text.length;
    return isNext;
  }

  /** `eat(text, true)` */
  expect(this: Pinned<Parser>, text: Bytes): true | ThrownSyntaxErrorSyntaxError {
    if (this.eat(text)) return true;
    const message =
      text.length === 1 && text[0] === ch("}")
        ? Message.ExpectedClosingBrace
        : text.length === 1 && text[0] === ch(">")
          ? Message.ExpectedEndOfTag
          : text.length === 1 && text[0] === ch("(")
            ? Message.ExpectedOpeningParenthesis
            : text.length === 1 && text[0] === ch(")")
              ? Message.ExpectedClosingParenthesis
              : text.length === 1 && text[0] === ch("=")
                ? Message.ExpectedEquals
                : Message.UnexpectedToken;
    return fail<true | ThrownSyntaxErrorSyntaxError>(message, this.index);
  }

  /** Like `expect`, for the terminator of something that starts at `start`. The error points at `start`. */
  expectEnd(this: Pinned<Parser>, text: Bytes, message: Message, start: usize): true | ThrownSyntaxErrorSyntaxError {
    "use inline";
    if (this.eat(text)) return true;
    return fail<true | ThrownSyntaxErrorSyntaxError>(message, start);
  }

  allowWhitespace(this: Pinned<Parser>): void {
    "use inline";
    for (;;) {
      const len = jsWhitespaceLen(this.rest());
      if (len < 1) break;
      this.index += len;
    }
  }

  requireWhitespace(this: Pinned<Parser>): true | ThrownSyntaxErrorSyntaxError {
    if (jsWhitespaceLen(this.rest()) === 0) return fail<true | ThrownSyntaxErrorSyntaxError>(Message.ExpectedWhiteSpace, this.index);
    this.allowWhitespace();
    return true;
  }

  /** `readUntil(delimiter)` */
  readUntil(this: Pinned<Parser>, delimiter: Bytes): Bytes | ThrownSyntaxErrorSyntaxError {
    if (this.index >= this.len) {
      const result = fail<Bytes | ThrownSyntaxErrorSyntaxError>(Message.UnexpectedEnd, this.len);
      if (result instanceof ThrownSyntaxErrorSyntaxError) return result;
      return result;
    }
    const rest = this.rest();
    const read = cut(rest, 0, indexOf(rest, delimiter) ?? rest.length);
    this.index += read.length;
    return read;
  }

  /** `readIdentifier`. Returns an empty span if there's no identifier. */
  readIdentifier(this: Pinned<Parser>): Span | ThrownSyntaxErrorSyntaxError {
    const start = this.index;
    const rest = this.rest();
    let len: usize = 0;
    let iterator = wtf8Codepoints(rest);
    for (;;) {
      const ref = new Ref<Wtf8Codepoints>(iterator);
      const result = wtf8CodepointsNext(ref);
      iterator = ref.value;
      if (result === null) break;
      const [at, c] = result;
      const isInName = at === 0 ? isIdentifierStart(c) : isTypeScriptIdentifierPart(c | 0);
      if (!isInName) break;
      const fromU322 = fromU32(c);
      len = at + (fromU322 !== null ? lenUtf8Char(fromU322) : 1);
    }
    this.index += len;
    const to = len;
    if (RESERVED_WORDS.some(other => isSame(other, cut(rest, 0, to)))) {
      const fail2 = fail<Span | ThrownSyntaxErrorSyntaxError>(Message.ReservedWord, start);
      if (fail2 instanceof ThrownSyntaxErrorSyntaxError) return fail2;
      return fail2;
    }
    return Span.new(start, this.index);
  }

  current(this: Pinned<Parser>): u32 | null {
    "use inline";
    return this.stack.length > 0 ? this.stack.room[this.stack.length - 1] : null;
  }

  append(this: Pinned<Parser>, id: u32): void {
    if (this.fragments.length > 0) {
      const it = this.fragments.room[this.fragments.length - 1];
      const fragment = it < this.tree.fragments.length ? this.tree.fragments.room[it] : null;
      if (fragment !== null) fragment.push(id);
    }
  }

  push(this: Pinned<Parser>, id: u32, fragment: u32): void {
    const [isInHead, isInTemplate]: [boolean, boolean] =
      this.ancestorFlags.length > 0 ? this.ancestorFlags.room[this.ancestorFlags.length - 1] : [false, false];
    const element = this.element(id);
    const x =
      (element !== null && element.kind === ElementKind.SvelteHead) ||
      (!(element !== null && (element.kind === ElementKind.RegularElement || element.kind === ElementKind.Component)) && isInHead);
    let holds = isInTemplate;
    if (!holds) {
      if (element !== null) {
        let holds2 = element.kind === ElementKind.RegularElement;
        if (holds2) {
          holds2 = element.attributes.all().some(x => {
            const kind = this.tree.nodes.room[x].kind;
            return kind.kind === SvelteAstKindKind.Attribute && isText(kind.name, "shadowrootmode");
          });
        }
        holds = holds2;
      } else {
        holds = false;
      }
    }
    this.ancestorFlags.push([x, holds]);
    this.stack.push(id);
    this.fragments.push(fragment);
  }

  pop(this: Pinned<Parser>): void {
    "use inline";
    if (this.fragments.length > 0) this.fragments.pop();
    if (this.stack.length > 0) this.stack.pop();
    if (this.ancestorFlags.length > 0) this.ancestorFlags.pop();
  }

  element(this: Pinned<Parser>, id: u32): Pinned<Element> | null {
    "use inline";
    const kind = this.tree.nodes.room[id].kind;
    if (kind.kind === SvelteAstKindKind.Element) return kind.value;
    return null;
  }

  /** Skips the comments that follow. The JavaScript parser already skipped them when it read the next token. */
  skipComments(this: Pinned<Parser>): void {
    let at: usize = this.index;
    for (;;) {
      if (!(at <= this.len && this.len <= this.text.length)) return;
      const rest = cut(this.text, at, this.len);
      const rest2 = trimJsWhitespaceStart(rest);
      const start = this.len - rest2.length;
      let end: usize;
      if (rest2.length >= 2 && rest2[0] === ch("/") && rest2[1] === ch("/")) {
        end = start + (indexOfAny(rest2, letters("\n\r")) ?? rest2.length);
      } else if (rest2.length >= 2 && rest2[0] === ch("/") && rest2[1] === ch("*")) {
        const inner = cut(rest2, 2);
        const len = indexOf(inner, letters("*/"));
        if (len !== null) end = start + 2 + len + 2;
        else return;
      } else {
        return;
      }
      at = end;
      this.index = end;
    }
  }

  /** `readExpression` */
  readWholeExpression(this: Pinned<Parser>): ParsedExpression | ThrownSyntaxErrorSyntaxError {
    const template = this.template();
    const index = this.index;
    const result = this.js.expressionAt(template, index);
    if (!(result instanceof ThrownUsize)) {
      let parsed = result;
      this.index = parsed.end;
      this.skipComments();
      parsed = parsed.withExpression(parsed.expression.withOuter(Span.new(index, this.index)));
      return parsed;
    }
    const fail2 = fail<ParsedExpression | ThrownSyntaxErrorSyntaxError>(Message.UnexpectedToken, result.error);
    if (fail2 instanceof ThrownSyntaxErrorSyntaxError) return fail2;
    return fail2;
  }

  /** Used between the names in `{@debug a, b}`. */
  allowWhitespaceAndComments(this: Pinned<Parser>): void {
    for (;;) {
      this.allowWhitespace();
      const rest = this.rest();
      let len: usize | null;
      if (rest.length >= 2 && rest[0] === ch("/") && rest[1] === ch("*")) {
        const index = indexOf(rest, letters("*/"));
        len = index !== null ? index + 2 : null;
      } else if (rest.length >= 2 && rest[0] === ch("/") && rest[1] === ch("/")) {
        len = indexOfCharUsize(rest, 10);
      } else {
        len = null;
      }
      if (len !== null) this.index += len;
      else return;
    }
  }

  readExpression(this: Pinned<Parser>): Expression | ThrownSyntaxErrorSyntaxError {
    "use inline";
    const result = this.readWholeExpression();
    if (result instanceof ThrownSyntaxErrorSyntaxError) return result;
    return result.expression;
  }

  /**
   * `matchBracket`. `isAngle` means the brackets are `<` and `>`. Returns the end of the pair that opens at
   * `start`.
   */
  matchBracket(this: Pinned<Parser>, start: usize, isAngle: boolean): usize | ThrownSyntaxErrorSyntaxError {
    // The brackets that are currently open.
    const open = pinned(new Buf());
    const text = this.template();
    let i: usize = start;
    const floors = pinned(vecOf<usize>([0]));
    // `open.len()` at the `${` of each enclosing template literal.
    while (i < text.length) {
      const char = text[i];
      i++;
      if (char === 39 || char === 34 || char === 96) {
        // `${`
        const ref = new Ref<usize>(i);
        const result = this.matchQuote(ref, char);
        i = ref.value;
        if (result instanceof ThrownSyntaxErrorSyntaxError) return result;
        if (result) floors.push(open.length);
        continue;
      }
      let isOpen: boolean;
      let isClose: boolean;
      if (floors.length > 1 || !isAngle) {
        isOpen = char === 123 || char === 40 || char === 91;
        isClose = char === 125 || char === 41 || char === 93;
      } else {
        isOpen = char === ch("<");
        isClose = char === ch(">");
      }
      if (isOpen) {
        open.push(char);
      } else if (isClose) {
        const floor = floors.length > 0 ? floors.room[floors.length - 1] : 0;
        const x = open.length > floor ? (open.length > 0 ? open.pop() : null) : undefined;
        const popped = x !== undefined ? x : null;
        const expected =
          popped !== null && popped === ch("{")
            ? ch("}")
            : popped !== null && popped === ch("(")
              ? ch(")")
              : popped !== null && popped === ch("[")
                ? ch("]")
                : popped !== null && popped === ch("<")
                  ? ch(">")
                  : 0;
        if (char !== expected) {
          const result = fail<usize | ThrownSyntaxErrorSyntaxError>(Message.UnexpectedToken, i - 1);
          if (result instanceof ThrownSyntaxErrorSyntaxError) return result;
          return result;
        }
        if (open.length === floor) {
          if (floors.length === 1) return i;
          // A template's `${..}` ends here, so continue with the template.
          if (floors.length > 0) floors.pop();
          const ref = new Ref<usize>(i);
          const result = this.matchQuote(ref, ch("`"));
          i = ref.value;
          if (result instanceof ThrownSyntaxErrorSyntaxError) return result;
          if (result) floors.push(open.length);
        }
      }
    }
    const result = fail<usize | ThrownSyntaxErrorSyntaxError>(Message.UnexpectedEnd, text.length);
    if (result instanceof ThrownSyntaxErrorSyntaxError) return result;
    return result;
  }

  /**
   * `match_quote`. Scans from just after the opening quote to the end of the string, or to a `${`. For a `${` it
   * stops before the `{` and returns `true`.
   */
  matchQuote(this: Pinned<Parser>, i: Ref<usize>, quote: u8): boolean | ThrownSyntaxErrorSyntaxError {
    const text = this.template();
    const start = i.value;
    let isEscaped: boolean = false;
    while (i.value < text.length) {
      const char = text[i.value];
      i.value++;
      if (isEscaped) {
        isEscaped = false;
        continue;
      }
      if (char === quote) return false;
      if (char === ch("\\")) isEscaped = true;
      if (quote === ch("`") && char === ch("$") && i.value < text.length && text[i.value] === ch("{")) return true;
    }
    const result = fail<boolean | ThrownSyntaxErrorSyntaxError>(Message.UnclosedString, start);
    if (result instanceof ThrownSyntaxErrorSyntaxError) return result;
    return result;
  }

  /** `readTypeAnnotation`. Returns its span, and true if it contains a comment. */
  readTypeAnnotation(this: Pinned<Parser>): [Span, boolean] | null | ThrownSyntaxErrorSyntaxError {
    const start = this.index;
    this.allowWhitespace();
    if (!this.eat(letters(":"))) {
      this.index = start;
      return null;
    }
    if (!this.isTypescript) {
      const result = fail<[Span, boolean] | null | ThrownSyntaxErrorSyntaxError>(Message.TypeScriptInJavaScript, this.index - 1);
      if (result instanceof ThrownSyntaxErrorSyntaxError) return result;
      return result;
    }
    const template = this.template();
    const index = this.index;
    const result = this.js.typeAt(template, index);
    if (!(result instanceof ThrownUsize)) {
      const [span, hasComments] = result;
      this.index = span.end;
      // The plugin drops the comment in `a: /* b */ C`.
      const before = index <= span.start && span.start <= template.length ? cut(template, index, span.start) : NOTHING;
      const comments = trimJsWhitespaceStart(before).length;
      const span2 = Span.new(span.start - comments, this.index);
      return [span2, hasComments];
    }
    const at = result.error;
    const fail2 = fail<[Span, boolean] | null | ThrownSyntaxErrorSyntaxError>(Message.UnexpectedToken, at);
    if (fail2 instanceof ThrownSyntaxErrorSyntaxError) return fail2;
    return fail2;
  }

  /** `readPattern` */
  readPattern(this: Pinned<Parser>): Pattern | ThrownSyntaxErrorSyntaxError {
    const start = this.index;
    const name = this.readIdentifier();
    if (name instanceof ThrownSyntaxErrorSyntaxError) return name;
    if (name.end > name.start) {
      const annotation = this.readTypeAnnotation();
      if (annotation instanceof ThrownSyntaxErrorSyntaxError) return annotation;
      return new Pattern(name, annotation !== null ? annotation[0] : null, annotation !== null && annotation[1]);
    }
    if (!(start < this.text.length && (this.text[start] === 123 || this.text[start] === 91)) || start >= this.len) {
      const fail2 = fail<Pattern | ThrownSyntaxErrorSyntaxError>(Message.ExpectedPattern, start);
      if (fail2 instanceof ThrownSyntaxErrorSyntaxError) return fail2;
      return fail2;
    }
    const index = this.matchBracket(start, false);
    if (index instanceof ThrownSyntaxErrorSyntaxError) return index;
    this.index = index;
    const span = Span.new(start, this.index);
    const template = this.template();
    const hasComments = this.js.checkPattern(template, span);
    if (hasComments instanceof ThrownUsize) {
      const fail2 = fail<Pattern | ThrownSyntaxErrorSyntaxError>(Message.UnexpectedToken, hasComments.error);
      if (fail2 instanceof ThrownSyntaxErrorSyntaxError) return fail2;
      return fail2;
    }
    const annotation = this.readTypeAnnotation();
    if (annotation instanceof ThrownSyntaxErrorSyntaxError) return annotation;
    return new Pattern(
      Span.new(start, this.index),
      annotation !== null ? annotation[0] : null,
      hasComments || (annotation !== null && annotation[1]),
    );
  }

  /** `readTagName` */
  readTagName(this: Pinned<Parser>, isAttribute: boolean): Bytes | ThrownSyntaxErrorSyntaxError {
    if (this.index >= this.len) {
      const result = fail<Bytes | ThrownSyntaxErrorSyntaxError>(Message.UnexpectedEnd, this.len);
      if (result instanceof ThrownSyntaxErrorSyntaxError) return result;
      return result;
    }
    const rest = this.rest();
    let len: usize = 0;
    while (len < rest.length) {
      const byte = rest[len];
      if (byte === 47 || byte === 62 || (isAttribute && (byte === 34 || byte === 39 || byte === 61)) || jsWhitespaceLen(cut(rest, len)) > 0)
        break;
      len++;
    }
    this.index += len;
    return cut(rest, 0, len);
  }

  /** `parentIsHead` */
  parentIsHead(this: Pinned<Parser>): boolean {
    "use inline";
    return this.ancestorFlags.length > 0 && this.ancestorFlags.room[this.ancestorFlags.length - 1][0];
  }

  /** `parentIsShadowrootTemplate` */
  parentIsShadowrootTemplate(this: Pinned<Parser>): boolean {
    "use inline";
    return this.ancestorFlags.length > 0 && this.ancestorFlags.room[this.ancestorFlags.length - 1][1];
  }

  /** Reads `</name>`, starting just after the `/`. `start` is the offset of the `<`. */
  closeElement(this: Pinned<Parser>, start: usize): true | ThrownSyntaxErrorSyntaxError {
    const name = this.readTagName(false);
    if (name instanceof ThrownSyntaxErrorSyntaxError) return name;
    this.allowWhitespace();
    const expect = this.expect(letters(">"));
    if (expect instanceof ThrownSyntaxErrorSyntaxError) return expect;
    if (isVoid(name)) return fail<true | ThrownSyntaxErrorSyntaxError>(Message.EndTagOfVoidElement, start);
    // Implicitly close the elements that have no end tag: `<div><p></div>`.
    for (;;) {
      const parent = this.current();
      const element = parent !== null ? this.element(parent) : null;
      if (element !== null && isSame(element.name, name)) break;
      if (element === null || element.kind !== ElementKind.RegularElement) {
        const lastAutoClosedTag = this.lastAutoClosedTag;
        if (lastAutoClosedTag !== null) {
          const tag = lastAutoClosedTag[0];
          if (isSame(tag, name)) return fail<true | ThrownSyntaxErrorSyntaxError>(Message.EndTagOfClosedElement, start);
        }
        return fail<true | ThrownSyntaxErrorSyntaxError>(Message.EndTagWithoutStartTag, start);
      }
      if (parent !== null) this.tree.nodes.room[parent].end = start >>> 0;
      this.pop();
    }
    const parent = this.current();
    if (parent !== null) this.tree.nodes.room[parent].end = this.index >>> 0;
    this.pop();
    // Svelte's stack also counts the root.
    const lastAutoClosedTag = this.lastAutoClosedTag;
    if (lastAutoClosedTag !== null && this.stack.length + 1 < lastAutoClosedTag[1]) this.lastAutoClosedTag = null as [Bytes, usize] | null;
    return true;
  }

  /** `element` */
  readElement(this: Pinned<Parser>): true | ThrownSyntaxErrorSyntaxError {
    const start = this.index;
    this.index++;
    if (this.eat(letters("!--"))) {
      const data = this.readUntil(letters("-->"));
      if (data instanceof ThrownSyntaxErrorSyntaxError) return data;
      const expectEnd = this.expectEnd(letters("-->"), Message.UnclosedComment, start);
      if (expectEnd instanceof ThrownSyntaxErrorSyntaxError) return expectEnd;
      const comment = this.tree.add({ kind: SvelteAstKindKind.Comment, data }, start, this.index);
      this.append(comment);
      return true;
    }
    if (this.eat(letters("/"))) return this.closeElement(start);
    const name = this.readTagName(false);
    if (name instanceof ThrownSyntaxErrorSyntaxError) return name;
    const meta = metaTag(name);
    if (startsWithText(name, "svelte:") && meta === null) {
      return fail<true | ThrownSyntaxErrorSyntaxError>(Message.UnknownSvelteElement, start + 1);
    }
    const isComponent = isValidComponentName(name);
    if (!isValidElementName(name) && !isComponent) return fail<true | ThrownSyntaxErrorSyntaxError>(Message.InvalidTagName, start + 1);
    if (meta !== null && isRootOnly(meta)) {
      if (this.seenMetaTags.all().includes(meta)) return fail<true | ThrownSyntaxErrorSyntaxError>(Message.RepeatedElement, start);
      if (this.stack.length !== 0) return fail<true | ThrownSyntaxErrorSyntaxError>(Message.NotAtTopLevel, start);
      this.seenMetaTags.push(meta);
    }
    const kind =
      meta ??
      (meta === null && isComponent
        ? ElementKind.Component
        : meta === null && isText(name, "title") && this.parentIsHead()
          ? ElementKind.TitleElement
          : meta === null && isText(name, "slot") && !this.parentIsShadowrootTemplate()
            ? ElementKind.SlotElement
            : ElementKind.RegularElement);
    this.allowWhitespace();
    const parent = this.current();
    if (parent !== null) {
      const element = this.element(parent);
      if (element !== null && element.kind === ElementKind.RegularElement && closingTagOmitted(element.name, name)) {
        const parentName = element.name;
        this.tree.nodes.room[parent].end = start >>> 0;
        this.pop();
        this.lastAutoClosedTag = [parentName, this.stack.length + 1];
      }
    }
    const isTopLevelScriptOrStyle = (isText(name, "script") || isText(name, "style")) && this.stack.length === 0;
    // The kind and name of each attribute that may appear only once.
    const uniqueNames = pinned(HashSet.default2<[u8, Bytes], typeof OfU8AndBytes>(OfU8AndBytes));
    const attributes = pinned(new Vec<u32>());
    for (;;) {
      let attribute: u32 | null;
      if (isTopLevelScriptOrStyle) {
        const staticAttribute = this.readStaticAttribute();
        if (staticAttribute instanceof ThrownSyntaxErrorSyntaxError) return staticAttribute;
        attribute = staticAttribute;
      } else {
        const attribute2 = this.readAttribute();
        if (attribute2 instanceof ThrownSyntaxErrorSyntaxError) return attribute2;
        attribute = attribute2;
      }
      if (attribute === null) break;
      const kind = this.tree.nodes.room[attribute].kind;
      let unique: [u8, Bytes] | null;
      switch (kind.kind) {
        case SvelteAstKindKind.Attribute:
          unique = [0, kind.name];
          break;
        case SvelteAstKindKind.Directive:
          if (kind.what.kind === DirectiveKindTag.Bind) {
            unique = [0, kind.name];
            break;
          }
          if (kind.what.kind === DirectiveKindTag.Class) {
            unique = [2, kind.name];
            break;
          }
          unique = null;
          break;
        case SvelteAstKindKind.StyleDirective:
          unique = [1, kind.name];
          break;
        default:
          unique = null;
      }
      if (unique !== null) {
        const unique2 = unique;
        if (uniqueNames.has(unique2)) {
          return fail<true | ThrownSyntaxErrorSyntaxError>(Message.RepeatedAttribute, this.tree.nodes.room[attribute].start);
        }
        // `<svelte:element bind:this this=..>` is allowed.
        if (!isText(unique2[1], "this")) uniqueNames.insert(unique2);
      }
      attributes.push(attribute);
      this.allowWhitespace();
    }
    let this_: Expression | null = null;
    let multipartThisAttribute: Span | null = null;
    const elementKind = kind;
    if (elementKind === ElementKind.SvelteComponent || elementKind === ElementKind.SvelteElement) {
      const isComponent = kind === ElementKind.SvelteComponent;
      const all = attributes.all();
      const index = positionFrom(0, all.length, i => {
        const it = all[i];
        const kind = this.tree.nodes.room[it].kind;
        return kind.kind === SvelteAstKindKind.Attribute && isText(kind.name, "this");
      });
      if (index === null) return fail<true | ThrownSyntaxErrorSyntaxError>(Message.MissingThis, start);
      const definition = attributes.remove(index);
      const at = this.tree.nodes.room[definition].start;
      const kind2 = this.tree.nodes.room[definition].kind;
      if (kind2.kind !== SvelteAstKindKind.Attribute) return fail<true | ThrownSyntaxErrorSyntaxError>(Message.MissingThis, at);
      const value = kind2.value;
      // `is_expression_attribute`, `get_attribute_expression`
      let first: [u32, boolean];
      switch (value.kind) {
        case ValueKind.True:
          if (isComponent) return fail<true | ThrownSyntaxErrorSyntaxError>(Message.InvalidThis, at);
          return fail<true | ThrownSyntaxErrorSyntaxError>(Message.MissingThis, at);
        case ValueKind.Tag: {
          const tag = value.value;
          first = [tag, true];
          break;
        }
        case ValueKind.Parts: {
          const parts = value.value;
          if (parts.length === 1) {
            const only = parts.room[0];
            first = [only, true];
          } else if (parts.length >= 1) {
            const partsFirst = parts.room[0];
            first = [partsFirst, false];
          } else {
            return fail<true | ThrownSyntaxErrorSyntaxError>(Message.MissingThis, at);
          }
          break;
        }
      }
      if (!first[1]) multipartThisAttribute = new Span(this.tree.nodes.room[definition].start, this.tree.nodes.room[definition].end);
      const kind3 = this.tree.nodes.room[first[0]].kind;
      const x = first[1];
      let expression: Expression;
      if (kind3.kind === SvelteAstKindKind.ExpressionTag && x) {
        expression = kind3.value;
      } else {
        if (isComponent) return fail<true | ThrownSyntaxErrorSyntaxError>(Message.InvalidThis, at);
        if (kind3.kind === SvelteAstKindKind.ExpressionTag && !x) {
          expression = kind3.value;
        } else {
          // Svelte makes a `Literal` that spans the text.
          expression = Expression.new(
            new Span(this.tree.nodes.room[first[0]].start, this.tree.nodes.room[first[0]].end),
            ExpressionKind.Text,
          );
        }
      }
      this_ = expression as Expression | null;
    }
    if (isText(name, "script") || isText(name, "style")) {
      // `/\slang=["']?ts["']?/`
      const all = attributes.all();
      let found: boolean = false;
      for (const item of all) {
        const kind = this.tree.nodes.room[item].kind;
        if (kind.kind === SvelteAstKindKind.Attribute && isText(kind.name, "lang")) {
          const attributeText = this.attributeText(kind.value);
          if (attributeText !== null && startsWithText(attributeText, "ts")) {
            found = true;
            break;
          }
        }
      }
      this.tree.usesTypescript ||= found;
    }
    if (isTopLevelScriptOrStyle) {
      const expect = this.expect(letters(">"));
      if (expect instanceof ThrownSyntaxErrorSyntaxError) return expect;
      if (isText(name, "script")) return this.readScript(start, attributes);
      return this.readStyle(start, attributes);
    }
    const fragment = this.tree.addFragment();
    const element = pinned(
      new Element(kind, name, attributes.moved(), fragment, this_, multipartThisAttribute, /* startTagEnd */ this.index >>> 0),
    );
    const id = this.tree.add({ kind: SvelteAstKindKind.Element, value: element }, start, start);
    this.append(id);
    const isSelfClosing = this.eat(letters("/")) || isVoid(name);
    const expect = this.expect(letters(">"));
    if (expect instanceof ThrownSyntaxErrorSyntaxError) return expect;
    if (!isSelfClosing) {
      if (isText(name, "textarea")) {
        // It's never pushed onto the stack.
        const nodes = this.readSequence({ kind: SequenceEndKind.Textarea });
        if (nodes instanceof ThrownSyntaxErrorSyntaxError) return nodes;
        this.tree.fragments.room[fragment].become(nodes);
        const more = this.closingTextareaTagLen() ?? 0;
        this.index += more;
      } else if (isText(name, "script") || isText(name, "style")) {
        const closeTag = pinned(concat(letters("</"), name, letters(">")));
        const textStart = this.index;
        const rest = this.rest();
        const raw = cut(rest, 0, indexOf(rest, closeTag.bytes()) ?? rest.length);
        this.index += raw.length;
        const text = this.addText(textStart, this.index);
        this.tree.fragments.room[fragment].push(text);
        const expectEnd = this.expectEnd(closeTag.bytes(), Message.UnclosedElement, start);
        if (expectEnd instanceof ThrownSyntaxErrorSyntaxError) return expectEnd;
      } else {
        this.push(id, fragment);
        return true;
      }
    }
    this.tree.nodes.room[id].end = this.index >>> 0;
    return true;
  }

  /** Length of the match of `regex_closing_textarea_tag`, `/<\/textarea(\s[^>]*)?>/iy`. */
  closingTextareaTagLen(this: Pinned<Parser>): usize | null {
    const rest = this.rest();
    if (10 > rest.length) return null;
    const name = cut(rest, 0, 10);
    if (!eqIgnoreAsciiCase(name, letters("</textarea"))) return null;
    const following = cut(rest, 10);
    if (following.length >= 1 && following[0] === ch(">")) return 11;
    if (jsWhitespaceLen(following) > 0) {
      const from = this.index + 10;
      const nextEndOfTag = this.nextEndOfTag;
      const searchedFrom = nextEndOfTag[0];
      let end: usize = nextEndOfTag[1];
      if (!(from >= searchedFrom && from <= end)) {
        const index = indexOfCharUsize(following, ch(">"));
        end = index !== null ? from + index : this.len;
        this.nextEndOfTag = [from, end];
      }
      return end < this.len ? end + 1 - this.index : null;
    }
    return null;
  }

  addText(this: Pinned<Parser>, start: usize, end: usize): u32 {
    const raw: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Borrowed, value: cut(this.text, start, end) };
    return this.tree.add({ kind: SvelteAstKindKind.Text, raw }, start, end);
  }

  /** The source text of node `id`. */
  sourceText(this: Pinned<Parser>, id: u32): Bytes {
    "use inline";
    return cut(this.text, this.tree.nodes.room[id].start, this.tree.nodes.room[id].end);
  }

  /** `readStaticAttribute` */
  readStaticAttribute(this: Pinned<Parser>): u32 | null | ThrownSyntaxErrorSyntaxError {
    const start = this.index;
    const name = this.readTagName(true);
    if (name instanceof ThrownSyntaxErrorSyntaxError) return name;
    if (name.length === 0) return null;
    let value: AstValue = { kind: ValueKind.True };
    if (this.eat(letters("="))) {
      this.allowWhitespace();
      // `/(?:"([^"]*)"|'([^'])*'|([^>\s]+))/y`
      const rest = this.rest();
      let quoted: usize | null;
      if (rest.length >= 1 && (rest[0] === ch('"') || rest[0] === ch("'"))) {
        const quote = rest[0];
        const inner = cut(rest, 1);
        quoted = indexOfCharUsize(inner, quote);
      } else {
        quoted = null;
      }
      let text: [usize, usize];
      if (quoted !== null) {
        this.index += quoted + 2;
        text = [this.index - quoted - 1, this.index - 1];
      } else {
        if (quoted === null && rest.length >= 1 && (rest[0] === ch('"') || rest[0] === ch("'"))) {
          // Svelte reads this as an unquoted value but still strips its first and last characters: `lang="ts>`
          // is `t`. Where it ends depends on whether a quote follows anywhere in the component, so the element
          // can't be moved.
          const fail2 = fail<u32 | null | ThrownSyntaxErrorSyntaxError>(Message.UnclosedString, this.index);
          if (fail2 instanceof ThrownSyntaxErrorSyntaxError) return fail2;
          return fail2;
        }
        let len: usize = 0;
        while (len < rest.length && rest[len] !== ch(">") && jsWhitespaceLen(cut(rest, len)) === 0) len++;
        if (len === 0) {
          const fail2 = fail<u32 | null | ThrownSyntaxErrorSyntaxError>(Message.ExpectedValue, this.index);
          if (fail2 instanceof ThrownSyntaxErrorSyntaxError) return fail2;
          return fail2;
        }
        this.index += len;
        text = [this.index - len, this.index];
      }
      value = { kind: ValueKind.Parts, value: pinned(vecOf([this.addText(text[0], text[1])])) } as AstValue;
    }
    const rest = this.rest();
    if (rest.length >= 1 && (rest[0] === ch('"') || rest[0] === ch("'"))) {
      const fail2 = fail<u32 | null | ThrownSyntaxErrorSyntaxError>(Message.ExpectedEquals, this.index);
      if (fail2 instanceof ThrownSyntaxErrorSyntaxError) return fail2;
      return fail2;
    }
    const kind: SvelteAstKind = { kind: SvelteAstKindKind.Attribute, name, value };
    return this.tree.add(kind, start, this.index);
  }

  /** `readComment` */
  readComment(this: Pinned<Parser>): boolean | ThrownSyntaxErrorSyntaxError {
    const start = this.index;
    let isBlock: boolean;
    if (this.eat(letters("//"))) {
      const result = this.readUntil(letters("\n"));
      if (result instanceof ThrownSyntaxErrorSyntaxError) return result;
      isBlock = false;
    } else if (this.eat(letters("/*"))) {
      const result = this.readUntil(letters("*/"));
      if (result instanceof ThrownSyntaxErrorSyntaxError) return result;
      this.eat(letters("*/"));
      isBlock = true;
    } else {
      return false;
    }
    this.tree.comments.push(new Comment(Span.new(start, this.index), isBlock));
    return true;
  }

  /** `readAttribute` */
  readAttribute(this: Pinned<Parser>): u32 | null | ThrownSyntaxErrorSyntaxError {
    for (;;) {
      const result = this.readComment();
      if (result instanceof ThrownSyntaxErrorSyntaxError) return result;
      if (!result) break;
      this.allowWhitespace();
    }
    const start = this.index;
    if (this.eat(letters("{"))) {
      this.allowWhitespace();
      if (this.eat(letters("@attach"))) {
        const result = this.requireWhitespace();
        if (result instanceof ThrownSyntaxErrorSyntaxError) return result;
        const expression = this.readExpression();
        if (expression instanceof ThrownSyntaxErrorSyntaxError) return expression;
        this.allowWhitespace();
        const expect = this.expect(letters("}"));
        if (expect instanceof ThrownSyntaxErrorSyntaxError) return expect;
        const kind: SvelteAstKind = { kind: SvelteAstKindKind.AttachTag, value: expression };
        return this.tree.add(kind, start, this.index);
      }
      if (this.eat(letters("..."))) {
        const expression = this.readExpression();
        if (expression instanceof ThrownSyntaxErrorSyntaxError) return expression;
        this.allowWhitespace();
        const expect = this.expect(letters("}"));
        if (expect instanceof ThrownSyntaxErrorSyntaxError) return expect;
        const kind: SvelteAstKind = { kind: SvelteAstKindKind.SpreadAttribute, value: expression };
        return this.tree.add(kind, start, this.index);
      }
      const id = this.readIdentifier();
      if (id instanceof ThrownSyntaxErrorSyntaxError) return id;
      if (id.end === id.start) {
        const fail2 = fail<u32 | null | ThrownSyntaxErrorSyntaxError>(Message.ExpectedName, start);
        if (fail2 instanceof ThrownSyntaxErrorSyntaxError) return fail2;
        return fail2;
      }
      this.allowWhitespace();
      const expect = this.expect(letters("}"));
      if (expect instanceof ThrownSyntaxErrorSyntaxError) return expect;
      const expression = Expression.new(id, ExpressionKind.Identifier);
      const tagStart = id.start;
      const tagEnd = id.end;
      const tag = this.tree.add({ kind: SvelteAstKindKind.ExpressionTag, value: expression }, tagStart, tagEnd);
      const kind: SvelteAstKind = {
        kind: SvelteAstKindKind.Attribute,
        name: id.of(this.text),
        value: { kind: ValueKind.Tag, value: tag },
      };
      return this.tree.add(kind, start, this.index);
    }
    const name = this.readTagName(true);
    if (name instanceof ThrownSyntaxErrorSyntaxError) return name;
    if (name.length === 0) return null;
    let end: usize = this.index;
    this.allowWhitespace();
    const colon = indexOfCharUsize(name, ch(":"));
    const directive = colon !== null ? directiveKind(cut(name, 0, colon)) : undefined;
    let value: AstValue = { kind: ValueKind.True } as AstValue;
    if (this.eat(letters("="))) {
      this.allowWhitespace();
      if (this.matches(letters("/>"))) {
        this.index++;
        value = { kind: ValueKind.Parts, value: pinned(vecOf([this.addText(this.index - 1, this.index)])) } as AstValue;
      } else {
        const attributeValue = this.readAttributeValue();
        if (attributeValue instanceof ThrownSyntaxErrorSyntaxError) return attributeValue;
        value = attributeValue;
      }
      end = this.index;
    } else {
      const rest = this.rest();
      if (rest.length >= 1 && (rest[0] === ch('"') || rest[0] === ch("'"))) {
        const fail2 = fail<u32 | null | ThrownSyntaxErrorSyntaxError>(Message.ExpectedEquals, this.index);
        if (fail2 instanceof ThrownSyntaxErrorSyntaxError) return fail2;
        return fail2;
      }
    }
    if (!(directive !== undefined && colon !== null)) return this.tree.add({ kind: SvelteAstKindKind.Attribute, name, value }, start, end);
    const parts = split(cut(name, colon + 1), letters("|"));
    const directiveName = parts.next() ?? NOTHING;
    const iterator = parts;
    const modifiers = pinned(new Vec<Bytes>());
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) modifiers.push(next);
    if (directiveName.length === 0) {
      const fail2 = fail<u32 | null | ThrownSyntaxErrorSyntaxError>(Message.DirectiveWithoutName, start);
      if (fail2 instanceof ThrownSyntaxErrorSyntaxError) return fail2;
      return fail2;
    }
    if (directive === null) {
      const kind: SvelteAstKind = { kind: SvelteAstKindKind.StyleDirective, name: directiveName, modifiers, value };
      return this.tree.add(kind, start, end);
    }
    const value2 = value as AstValue;
    let first: [u32, usize] | null;
    switch (value2.kind) {
      case ValueKind.True:
        first = null;
        break;
      case ValueKind.Tag: {
        const tag = value2.value;
        first = [tag, 1];
        break;
      }
      case ValueKind.Parts: {
        const parts = value2.value;
        first = parts.length > 0 ? [parts.room[0], parts.length] : null;
        break;
      }
    }
    let expression: Expression | null = null;
    if (first !== null) {
      const [first2, count] = first;
      const kind = this.tree.nodes.room[first2].kind;
      if (kind.kind === SvelteAstKindKind.ExpressionTag && count === 1) {
        expression = kind.value;
      } else {
        const fail2 = fail<u32 | null | ThrownSyntaxErrorSyntaxError>(Message.InvalidDirectiveValue, this.tree.nodes.room[first2].start);
        if (fail2 instanceof ThrownSyntaxErrorSyntaxError) return fail2;
        return fail2;
      }
    }
    // The name doubles as the expression: `<p class:isRed />`.
    const directiveKind2 = directive as DirectiveKind;
    if ((directiveKind2.kind === DirectiveKindTag.Bind || directiveKind2.kind === DirectiveKindTag.Class) && expression === null) {
      const nameStart = start + colon + 1;
      const name = Span.new(nameStart, nameStart + directiveName.length);
      expression = Expression.new(name, ExpressionKind.Identifier);
    }
    const kind: SvelteAstKind = {
      kind: SvelteAstKindKind.Directive,
      what: directive,
      name: directiveName,
      modifiers,
      expression,
    };
    return this.tree.add(kind, start, end);
  }

  /** `readAttributeValue` */
  readAttributeValue(this: Pinned<Parser>): AstValue | ThrownSyntaxErrorSyntaxError {
    const rest = this.rest();
    let quote: u8 | null;
    if (rest.length >= 1 && (rest[0] === ch("'") || rest[0] === ch('"'))) {
      const restQuote = rest[0];
      quote = restQuote;
    } else {
      quote = null;
    }
    if (quote !== null) {
      this.index++;
      if (this.eat(oneByte(quote))) return { kind: ValueKind.Parts, value: pinned(vecOf([this.addText(this.index - 1, this.index - 1)])) };
    }
    const value = this.readSequence(quote !== null ? { kind: SequenceEndKind.Quote, value: quote } : { kind: SequenceEndKind.Unquoted });
    if (value instanceof ThrownSyntaxErrorSyntaxError) return value;
    if (value.length === 0 && quote === null) {
      const fail2 = fail<AstValue | ThrownSyntaxErrorSyntaxError>(Message.ExpectedValue, this.index);
      if (fail2 instanceof ThrownSyntaxErrorSyntaxError) return fail2;
      return fail2;
    }
    if (quote !== null) this.index++;
    let only: u32 | null = null;
    if (value.length === 1) {
      const only2 = value.room[0];
      if (quote === null && this.tree.nodes.room[only2].kind.kind === SvelteAstKindKind.ExpressionTag) only = only2;
    }
    return only !== null ? { kind: ValueKind.Tag, value: only } : { kind: ValueKind.Parts, value };
  }

  isDone(this: Pinned<Parser>, done: SequenceEnd): boolean {
    switch (done.kind) {
      case SequenceEndKind.Quote: {
        const quote = done.value;
        const all = this.rest();
        return all.length > 0 && all[0] === quote;
      }
      case SequenceEndKind.Unquoted: {
        // `/(\/>|[\s"'=<>`])/y`
        const rest = this.rest();
        return (
          startsWithText(rest, "/>") ||
          (rest.length >= 1 &&
            (rest[0] === ch('"') ||
              rest[0] === ch("'") ||
              rest[0] === ch("=") ||
              rest[0] === ch("<") ||
              rest[0] === ch(">") ||
              rest[0] === ch("`"))) ||
          jsWhitespaceLen(rest) > 0
        );
      }
      case SequenceEndKind.Textarea:
        return this.closingTextareaTagLen() !== null;
    }
  }

  /** `read_sequence` */
  readSequence(this: Pinned<Parser>, done: SequenceEnd): Pinned<Vec<u32>> | ThrownSyntaxErrorSyntaxError {
    const chunks = pinned(new Vec<u32>());
    let chunkStart: usize = this.index;
    while (this.index < this.len) {
      const index = this.index;
      if (this.isDone(done)) {
        if (index > chunkStart) chunks.push(this.addText(chunkStart, index));
        return chunks;
      }
      if (!this.eat(letters("{"))) {
        this.index++;
        continue;
      }
      if (this.matches(letters("#"))) {
        const result = fail<Pinned<Vec<u32>> | ThrownSyntaxErrorSyntaxError>(Message.MisplacedBlock, index);
        if (result instanceof ThrownSyntaxErrorSyntaxError) return result;
        return result;
      }
      if (this.matches(letters("@"))) {
        const result = fail<Pinned<Vec<u32>> | ThrownSyntaxErrorSyntaxError>(Message.MisplacedTag, index);
        if (result instanceof ThrownSyntaxErrorSyntaxError) return result;
        return result;
      }
      if (index > chunkStart) chunks.push(this.addText(chunkStart, index));
      this.allowWhitespace();
      const expression = this.readExpression();
      if (expression instanceof ThrownSyntaxErrorSyntaxError) return expression;
      this.allowWhitespace();
      const expect = this.expect(letters("}"));
      if (expect instanceof ThrownSyntaxErrorSyntaxError) return expect;
      chunks.push(this.tree.add({ kind: SvelteAstKindKind.ExpressionTag, value: expression }, index, this.index));
      chunkStart = this.index;
    }
    const result = fail<Pinned<Vec<u32>> | ThrownSyntaxErrorSyntaxError>(Message.UnexpectedEnd, this.len);
    if (result instanceof ThrownSyntaxErrorSyntaxError) return result;
    return result;
  }

  /** The attribute value's text, if the value is a single `Text` node. */
  attributeText(this: Pinned<Parser>, value: AstValue): Bytes | null {
    if (value.kind === ValueKind.Parts) {
      const parts = value.value;
      if (parts.length === 1) {
        const only = parts.room[0];
        if (this.tree.nodes.room[only].kind.kind === SvelteAstKindKind.Text) return this.sourceText(only);
        return null;
      }
      return null;
    }
    return null;
  }

  /**
   * Moves past the first `/<\/script\s*>/` at or after `search`, or the same for `</style`. Returns the span of
   * the content before it. `start` is the element's start.
   */
  readRawContent(this: Pinned<Parser>, endTag: Bytes, start: usize, search: usize): Span | ThrownSyntaxErrorSyntaxError {
    const from = this.index;
    for (;;) {
      const found = indexOf(cut(this.text, search, this.len), endTag);
      if (found === null) {
        const result = fail<Span | ThrownSyntaxErrorSyntaxError>(Message.UnclosedElement, start);
        if (result instanceof ThrownSyntaxErrorSyntaxError) return result;
        return result;
      }
      const contentEnd = search + found;
      search = contentEnd + endTag.length;
      const following = trimJsWhitespaceStart(cut(this.text, search, this.len));
      if (following.length > 0 && following[0] === ch(">")) {
        this.index = this.len - following.length + 1;
        return Span.new(from, contentEnd);
      }
    }
  }

  /** `read_script`. The content isn't parsed. */
  readScript(this: Pinned<Parser>, start: usize, attributes: Pinned<Vec<u32>>): true | ThrownSyntaxErrorSyntaxError {
    const content = this.readRawContent(letters("</script"), start, this.index);
    if (content instanceof ThrownSyntaxErrorSyntaxError) return content;
    let isModule: boolean = false;
    for (const attribute of attributes.all()) {
      const at = this.tree.nodes.room[attribute].start;
      const kind = this.tree.nodes.room[attribute].kind;
      if (kind.kind !== SvelteAstKindKind.Attribute) continue;
      const { name, value } = kind;
      if (isText(name, "server") || isText(name, "client") || isText(name, "worker") || isText(name, "test") || isText(name, "default")) {
        return fail<true | ThrownSyntaxErrorSyntaxError>(Message.ReservedScriptAttribute, at);
      }
      if (isText(name, "module")) {
        if (value.kind !== ValueKind.True) {
          return fail<true | ThrownSyntaxErrorSyntaxError>(Message.ValueOfModuleAttribute, at);
        }
        isModule = true;
      } else if (isText(name, "context")) {
        const attributeText = this.attributeText(value);
        if (!(attributeText !== null && isText(attributeText, "module"))) {
          return fail<true | ThrownSyntaxErrorSyntaxError>(Message.InvalidScriptContext, at);
        }
        isModule = true;
      }
    }
    const kind: SvelteAstKind = { kind: SvelteAstKindKind.Script, isModule, attributes, content };
    const script = this.tree.add(kind, start, this.index);
    const slot: Aim<u32 | null> = isModule ? new ToModuleOfTree(this.tree) : new ToInstanceOfTree(this.tree);
    const old = aimed<u32 | null>(slot);
    aim<u32 | null>(slot, script);
    if (old !== null) {
      return fail<true | ThrownSyntaxErrorSyntaxError>(Message.RepeatedElement, start);
    }
    return true;
  }

  /**
   * `read_value`. Returns the offset of the `;`, `{` or `}` that ends the value starting at `start`. `is_prelude`
   * means it's an at-rule's prelude. Otherwise, a value that ends at a `{` is read by `read_selector_list`, which
   * throws at a `<` and at the end of `--a:`.
   *
   * Also returns `None` where Svelte reads on but the CSS formatter would either change a `</style` or stop
   * reading:
   * - a `</style` outside a string, a comment or `url(..)`
   * - a string or `url(..)` that continues on the next line
   * - `url(a"b")`, which the formatter rewrites
   * - an unclosed parenthesis or bracket, which Svelte ignores
   */
  endOfCssValue(this: Pinned<Parser>, start: usize, isPrelude: boolean): usize | null {
    const text = cut(this.text, 0, this.len);
    let at: usize = start;
    let isInUrl: boolean = false;
    let quote: u8 | null = null;
    let hasAngle: boolean = false;
    // The number of open parentheses and brackets, and the end of the last `url(`.
    let open: usize = 0;
    let url: usize = start;
    for (;;) {
      if (at > text.length) return null;
      const index = indexOfAny(cut(text, at), letters("\\\"'()[]/;{}<\n"));
      if (index === null) return null;
      at += index;
      const byte = text[at];
      matched: {
        switch (byte) {
          case 10:
            if (quote !== null || isInUrl) return null;
            break;
          case ch("<"):
            if (quote === null && !isInUrl) {
              if (startsWithText(cut(text, at), "</style")) return null;
              hasAngle = true;
              break matched;
            }
            break;
          case ch("\\"):
            at++;
            break matched;
        }
        if (quote === byte) {
          quote = null;
          break matched;
        }
        switch (byte) {
          case ch(")"):
          case ch("]"):
            if (quote === null && !isInUrl) {
              if (open < 1) return null;
              open -= 1;
            }
            isInUrl &&= byte !== ch(")");
            break matched;
          case ch('"'):
          case ch("'"):
            if (quote === null) {
              if (isInUrl && trimAscii(cut(text, url, at)).length !== 0) return null;
              quote = byte as u8 | null;
              break matched;
            }
            break;
          case ch("("):
          case ch("["): {
            // Svelte also counts `aurl(` as a `url(`, and a `url(` inside a string.
            let isUrl: boolean = byte === ch("(") && quote === null;
            if (isUrl) {
              const x = cut(text, start, at);
              done: {
                if (x.length >= 3 && x[x.length - 3] === ch("u") && x[x.length - 2] === ch("r") && x[x.length - 1] === ch("l")) {
                  const before = cut(x, 0, x.length - 3);
                  if (!(before.length > 0 && holdsFor(before[before.length - 1], it => !isAsciiCode(it) || isInCssName(it)))) {
                    isUrl = true;
                    break done;
                  }
                }
                isUrl = false;
              }
            }
            open += bitOf(!isUrl && quote === null && !isInUrl);
            isInUrl ||= isUrl;
            if (isUrl) url = at + 1;
            break matched;
          }
          case ch(";"):
          case ch("}"):
            if (!isInUrl && quote === null && open > 0) return null;
            if (!isInUrl && quote === null) return at;
            break;
          case ch("{"):
            if (!isInUrl && quote === null && open > 0) return null;
            if (!isInUrl && quote === null && !isPrelude && (hasAngle || endsWithText(trimAsciiEnd(cut(text, start, at)), ":")))
              return null;
            if (!isInUrl && quote === null) return at;
            break;
          case ch("/"):
            if (!isInUrl && quote === null) {
              const at2 = at + 1;
              if (at2 < text.length && text[at2] === ch("*")) {
                const commentLen = cssCommentLen(cut(text, at));
                if (commentLen === null) return null;
                at += commentLen - 1;
                break matched;
              }
            }
            break;
        }
      }
      at++;
    }
  }

  /**
   * Returns the offset where `read_style` finds the `</style` that ends the style sheet starting here. It only
   * looks for one between rules, so not in `a { b: "</style>" }`. Returns `None` if `read_style` throws, and in
   * the cases listed at [`Parser::end_of_css_value`].
   */
  endOfCss(this: Pinned<Parser>): usize | null {
    const text = cut(this.text, 0, this.len);
    let at: usize = this.index;
    let depth: usize = 0;
    for (;;) {
      // `allow_comment_or_whitespace`, except for `<!-- -->`, which the CSS formatter doesn't treat as a
      // comment.
      if (at > text.length) return null;
      const rest = trimJsWhitespaceStart(cut(text, at));
      at = text.length - rest.length;
      if (startsWithText(rest, "/*")) {
        const commentLen = cssCommentLen(rest);
        if (commentLen === null) return null;
        at += commentLen;
        continue;
      }
      if (rest.length === 0) return null;
      const x = rest[0];
      matched: {
        switch (x) {
          case ch("<"):
            if (depth === 0 && startsWithText(rest, "</style")) return at;
            break;
          case ch("}"):
            if (depth < 1) return null;
            depth -= 1;
            break matched;
          case ch("{"):
          case ch(";"):
            // Neither a selector nor a declaration.
            return null;
          case ch("@"): {
            // `read_at_rule`. The name isn't part of the prelude.
            const x = at + 1;
            let count = 0;
            for (let i = 1; i < rest.length; i++) {
              const it = rest[i];
              if (!(!isAsciiCode(it) || isInCssName(it))) break;
              count++;
            }
            const x2 = this.endOfCssValue(x + count, true);
            if (x2 === null) return null;
            at = x2;
            const c = text[at];
            if (c === ch("{")) {
              depth++;
            } else if (c !== ch(";")) {
              return null;
            }
            break matched;
          }
        }
        const endOfCssValue = this.endOfCssValue(at, false);
        if (endOfCssValue === null) return null;
        at = endOfCssValue;
        const c = text[at];
        if (c === ch("{")) {
          depth++;
        } else if (c !== ch(";")) {
          continue;
        }
      }
      at++;
    }
  }

  /**
   * `read_style`. The content isn't parsed. With a `lang`, a preprocessor sees it first, and for a preprocessor it
   * ends at the first end tag. The same goes for content that Svelte can't read.
   */
  readStyle(this: Pinned<Parser>, start: usize, attributes: Pinned<Vec<u32>>): true | ThrownSyntaxErrorSyntaxError {
    const all = attributes.all();
    let found: boolean = true;
    for (const item of all) {
      const kind = this.tree.nodes.room[item].kind;
      if (kind.kind === SvelteAstKindKind.Attribute && (isText(kind.name, "lang") || isText(kind.name, "type"))) {
        const attributeText = this.attributeText(kind.value);
        if (!(attributeText !== null && (isText(attributeText, "css") || isText(attributeText, "text/css")))) {
          found = false;
          break;
        }
      }
    }
    const x = found ? this.endOfCss() : undefined;
    const x2 = x !== undefined ? x : null;
    const search = x2 ?? this.index;
    const content = this.readRawContent(letters("</style"), start, search);
    if (content instanceof ThrownSyntaxErrorSyntaxError) return content;
    const kind: SvelteAstKind = { kind: SvelteAstKindKind.StyleSheet, attributes, content };
    const style = this.tree.add(kind, start, this.index);
    const old = this.tree.css;
    this.tree.css = style;
    if (old !== null) {
      return fail<true | ThrownSyntaxErrorSyntaxError>(Message.RepeatedElement, start);
    }
    return true;
  }

  /** `/\s*}/y` */
  isBeforeClosingBrace(this: Pinned<Parser>): boolean {
    const all = trimJsWhitespaceStart(this.rest());
    return all.length > 0 && all[0] === ch("}");
  }

  /** True if `word` is next and isn't followed by a word character: `/word\b/y`. */
  matchesWord(this: Pinned<Parser>, word: Bytes): boolean {
    const following = stripPrefixBytes(this.rest(), word);
    return following !== null && (following.length === 0 || !isRegexpWordByte(following[0]));
  }

  /** `tag` */
  readTag(this: Pinned<Parser>): true | ThrownSyntaxErrorSyntaxError {
    const start = this.index;
    this.index++;
    this.allowWhitespace();
    if (this.eat(letters("#"))) {
      return this.open(start);
    }
    if (this.eat(letters(":"))) {
      return this.next(start);
    }
    if (this.eat(letters("@"))) {
      return this.special(start);
    }
    if (this.matches(letters("/")) && !this.matches(letters("/*")) && !this.matches(letters("//"))) {
      this.index++;
      return this.close();
    }
    const declaration = this.readDeclaration();
    if (declaration instanceof ThrownSyntaxErrorSyntaxError) return declaration;
    if (declaration !== null) {
      const tag = this.tree.add({ kind: SvelteAstKindKind.DeclarationTag, value: declaration }, start, this.index);
      this.append(tag);
      return true;
    }
    const expression = this.readExpression();
    if (expression instanceof ThrownSyntaxErrorSyntaxError) return expression;
    this.allowWhitespace();
    const expect = this.expect(letters("}"));
    if (expect instanceof ThrownSyntaxErrorSyntaxError) return expect;
    const tag = this.tree.add({ kind: SvelteAstKindKind.ExpressionTag, value: expression }, start, this.index);
    this.append(tag);
    return true;
  }

  /** `read_declaration` */
  readDeclaration(this: Pinned<Parser>): Span | null | ThrownSyntaxErrorSyntaxError {
    const start = this.index;
    if (READ_DECLARATION_TABLE.some(x => this.matchesWord(x))) {
      const result = fail<Span | null | ThrownSyntaxErrorSyntaxError>(Message.InvalidDeclarationTag, start);
      if (result instanceof ThrownSyntaxErrorSyntaxError) return result;
      return result;
    }
    if (!READ_DECLARATION_LET_ETC.some(x => this.matchesWord(x))) return null;
    const template = this.template();
    const result = this.js.statementAt(template, start);
    if (!(!(result instanceof ThrownUsize) && result.kind === StatementKind.Declaration)) {
      if (!(result instanceof ThrownUsize) && result.kind === StatementKind.Expression) return null;
      if (!(result instanceof ThrownUsize) && (result.kind === StatementKind.OtherDeclaration || result.kind === StatementKind.Other)) {
        const fail2 = fail<Span | null | ThrownSyntaxErrorSyntaxError>(Message.InvalidDeclarationTag, start);
        if (fail2 instanceof ThrownSyntaxErrorSyntaxError) return fail2;
        return fail2;
      }
      if (result instanceof ThrownUsize) {
        const at = result.error;
        if (at === this.len) {
          const fail2 = fail<Span | null | ThrownSyntaxErrorSyntaxError>(Message.UnexpectedEnd, at);
          if (fail2 instanceof ThrownSyntaxErrorSyntaxError) return fail2;
          return fail2;
        }
      }
      if (!(result instanceof ThrownUsize)) unreachable();
      const fail2 = fail<Span | null | ThrownSyntaxErrorSyntaxError>(Message.UnexpectedToken, result.error);
      if (fail2 instanceof ThrownSyntaxErrorSyntaxError) return fail2;
      return fail2;
    }
    const end: usize = result.value;
    // The declaration includes its `;`.
    const semicolon = skipTrivia(template, end);
    const end2 = semicolon < template.length && template[semicolon] === ch(";") ? semicolon + 1 : end;
    this.index = end2;
    this.allowWhitespace();
    const expect = this.expect(letters("}"));
    if (expect instanceof ThrownSyntaxErrorSyntaxError) return expect;
    return Span.new(start, end2);
  }

  addBlock(this: Pinned<Parser>, kind: SvelteAstKind, start: usize, fragment: u32): true | ThrownSyntaxErrorSyntaxError {
    const block = this.tree.add(kind, start, start);
    this.append(block);
    this.push(block, fragment);
    return true;
  }

  /** Reads the expression of `{#each`. */
  readEachExpression(this: Pinned<Parser>): ParsedExpression | ThrownSyntaxErrorSyntaxError {
    const index = this.index;
    const parsed = this.readWholeExpression();
    if (!(parsed instanceof ThrownSyntaxErrorSyntaxError)) {
      return parsed;
    }
    const error = parsed.error;
    // The `x as { y = z }` in `{#each x as { y = z }}` isn't an expression. Svelte cuts the text off at the last
    // `as` before the error and retries until what's left parses. It parses exactly where an unnested
    // subexpression ends, so the retries stop at the last such end that's followed by an `as`.
    const template = this.template();
    const until = error.second;
    const ends = this.js.endsOfExpressions(template, index, until);
    const all = ends.all();
    let best: usize | null = null;
    let top: usize | null = null;
    for (const item of all) {
      const word = skipTrivia(cut(template, 0, until), item);
      if (!startsWithText(cut(template, word, until), "as")) continue;
      if (top === null || orderOf(word, top) >= 0) {
        best = word;
        top = word;
      }
    }
    if (best === null) return new ThrownSyntaxErrorSyntaxError(error);
    const len = this.len;
    this.len = best;
    this.index = index;
    const parsed2 = this.readWholeExpression();
    this.len = len;
    if (parsed2 instanceof ThrownSyntaxErrorSyntaxError) {
      return new ThrownSyntaxErrorSyntaxError(error);
    }
    return parsed2;
  }

  /** `open` */
  open(this: Pinned<Parser>, start: usize): true | ThrownSyntaxErrorSyntaxError {
    if (this.eat(letters("if"))) {
      const result = this.requireWhitespace();
      if (result instanceof ThrownSyntaxErrorSyntaxError) return result;
      const expression = this.readExpression();
      if (expression instanceof ThrownSyntaxErrorSyntaxError) return expression;
      this.allowWhitespace();
      const expect = this.expect(letters("}"));
      if (expect instanceof ThrownSyntaxErrorSyntaxError) return expect;
      const consequent = this.tree.addFragment();
      const kind: SvelteAstKind = {
        kind: SvelteAstKindKind.IfBlock,
        isElseIf: false,
        test: expression,
        consequent,
        alternate: null,
      };
      return this.addBlock(kind, start, consequent);
    }
    if (this.eat(letters("each"))) {
      const result = this.requireWhitespace();
      if (result instanceof ThrownSyntaxErrorSyntaxError) return result;
      const parsed = this.readEachExpression();
      if (parsed instanceof ThrownSyntaxErrorSyntaxError) return parsed;
      let expression = parsed.expression;
      this.allowWhitespace();
      // A context should follow: `{#each list as item}`.
      if (!this.matches(letters("as"))) {
        // The `as` may have been parsed as a TypeScript assertion.
        const first = parsed.first;
        if (first !== null) {
          // `outer` keeps the comments before it and has nothing after it.
          const start = expression.outer.start;
          const end = first.span.end;
          expression = new Expression(first.span, first.kind, first.from, /* outer */ new Span(start, end));
        }
        const assertion = parsed.assertion;
        if (assertion !== null) {
          const [end, annotation] = assertion;
          expression = expression.withSpan(expression.span.withEnd(end));
          expression = expression.withOuter(expression.outer.withEnd(end));
          expression = expression.withKind(ExpressionKind.Other);
          let at: usize = Math.max(annotation - 2, 0);
          while (at > start && !startsWithText(cut(this.text, at), "as")) {
            at--;
          }
          this.index = at;
          // `outer` includes the comments before the `as`.
          const following: Bytes = end <= at && at <= this.text.length ? cut(this.text, end, at) : NOTHING;
          expression = expression.withOuter(expression.outer.withEnd((end + (trimAsciiEnd(following).length >>> 0)) >>> 0));
        }
      }
      let context: Pattern | null = null;
      if (this.eat(letters("as"))) {
        const requireWhitespace = this.requireWhitespace();
        if (requireWhitespace instanceof ThrownSyntaxErrorSyntaxError) return requireWhitespace;
        const pattern = this.readPattern();
        if (pattern instanceof ThrownSyntaxErrorSyntaxError) return pattern;
        context = pattern;
      } else {
        // `{#each Array.from({ length: 10 }), i}` was parsed as a sequence.
        this.index = expression.span.end;
      }
      this.allowWhitespace();
      let index: Bytes | null = null;
      if (this.eat(letters(","))) {
        this.allowWhitespace();
        const name = this.readIdentifier();
        if (name instanceof ThrownSyntaxErrorSyntaxError) return name;
        if (name.end === name.start) {
          return fail<true | ThrownSyntaxErrorSyntaxError>(Message.ExpectedName, this.index);
        }
        index = name.of(this.text);
        this.allowWhitespace();
      }
      let key: Expression | null = null;
      if (this.eat(letters("("))) {
        this.allowWhitespace();
        const expression = this.readExpression();
        if (expression instanceof ThrownSyntaxErrorSyntaxError) return expression;
        key = expression;
        this.allowWhitespace();
        const expect = this.expect(letters(")"));
        if (expect instanceof ThrownSyntaxErrorSyntaxError) return expect;
        this.allowWhitespace();
      }
      const expect = this.expect(letters("}"));
      if (expect instanceof ThrownSyntaxErrorSyntaxError) return expect;
      const body = this.tree.addFragment();
      const kind: SvelteAstKind = {
        kind: SvelteAstKindKind.EachBlock,
        expression,
        context,
        index,
        key,
        body,
        fallback: null,
      };
      return this.addBlock(kind, start, body);
    }
    if (this.eat(letters("await"))) {
      const result = this.requireWhitespace();
      if (result instanceof ThrownSyntaxErrorSyntaxError) return result;
      const expression = this.readExpression();
      if (expression instanceof ThrownSyntaxErrorSyntaxError) return expression;
      this.allowWhitespace();
      const value: Gc<Ref<Pattern | null>> = new Ref<Pattern | null>(null);
      const error: Gc<Ref<Pattern | null>> = new Ref<Pattern | null>(null);
      let pending: u32 | null = null;
      let then: u32 | null = null;
      let catch_: u32 | null = null;
      const fragment = this.tree.addFragment();
      let clause: Gc<Ref<Pattern | null>> | null;
      if (this.eat(letters("then"))) {
        then = fragment;
        clause = value;
      } else if (this.eat(letters("catch"))) {
        catch_ = fragment;
        clause = error;
      } else {
        pending = fragment;
        clause = null;
      }
      if (clause !== null) {
        const pattern = clause as Gc<Ref<Pattern | null>>;
        if (this.isBeforeClosingBrace()) {
          this.allowWhitespace();
        } else {
          const requireWhitespace = this.requireWhitespace();
          if (requireWhitespace instanceof ThrownSyntaxErrorSyntaxError) return requireWhitespace;
          const pattern2 = this.readPattern();
          if (pattern2 instanceof ThrownSyntaxErrorSyntaxError) return pattern2;
          pattern.value = pattern2;
          this.allowWhitespace();
        }
      }
      const expect = this.expect(letters("}"));
      if (expect instanceof ThrownSyntaxErrorSyntaxError) return expect;
      const kind: SvelteAstKind = {
        kind: SvelteAstKindKind.AwaitBlock,
        expression,
        value: value.value,
        error: error.value,
        pending,
        then,
        catch_,
      };
      return this.addBlock(kind, start, fragment);
    }
    if (this.eat(letters("key"))) {
      const result = this.requireWhitespace();
      if (result instanceof ThrownSyntaxErrorSyntaxError) return result;
      const expression = this.readExpression();
      if (expression instanceof ThrownSyntaxErrorSyntaxError) return expression;
      this.allowWhitespace();
      const expect = this.expect(letters("}"));
      if (expect instanceof ThrownSyntaxErrorSyntaxError) return expect;
      const fragment = this.tree.addFragment();
      const kind: SvelteAstKind = { kind: SvelteAstKindKind.KeyBlock, expression, fragment };
      return this.addBlock(kind, start, fragment);
    }
    if (this.eat(letters("snippet"))) {
      const result = this.requireWhitespace();
      if (result instanceof ThrownSyntaxErrorSyntaxError) return result;
      const name = this.readIdentifier();
      if (name instanceof ThrownSyntaxErrorSyntaxError) return name;
      if (name.end === name.start) {
        return fail<true | ThrownSyntaxErrorSyntaxError>(Message.ExpectedName, this.index);
      }
      this.allowWhitespace();
      const parametersStart = this.index;
      // `{#snippet foo<T>(..)}`
      if (this.isTypescript && this.matches(letters("<"))) {
        const index = this.matchBracket(this.index, true);
        if (index instanceof ThrownSyntaxErrorSyntaxError) return index;
        this.index = index;
      }
      this.allowWhitespace();
      const expect = this.expect(letters("("));
      if (expect instanceof ThrownSyntaxErrorSyntaxError) return expect;
      let parentheses: i32 = 1;
      while (this.index < this.len && (!this.matches(letters(")")) || parentheses !== 1)) {
        if (this.matches(letters("("))) parentheses = (parentheses + 1) | 0;
        if (this.matches(letters(")"))) parentheses = (parentheses - 1) | 0;
        this.index++;
      }
      const expect2 = this.expect(letters(")"));
      if (expect2 instanceof ThrownSyntaxErrorSyntaxError) return expect2;
      const template = this.template();
      const parameters = Span.new(parametersStart, this.index);
      const checkParameters = this.js.checkParameters(template, parameters);
      if (checkParameters instanceof ThrownUsize) {
        return fail<true | ThrownSyntaxErrorSyntaxError>(Message.UnexpectedToken, checkParameters.error);
      }
      this.allowWhitespace();
      const expect3 = this.expect(letters("}"));
      if (expect3 instanceof ThrownSyntaxErrorSyntaxError) return expect3;
      const body = this.tree.addFragment();
      const kind: SvelteAstKind = {
        kind: SvelteAstKindKind.SnippetBlock,
        expression: name,
        endOfParameters: parameters.end,
        body,
      };
      return this.addBlock(kind, start, body);
    }
    return fail<true | ThrownSyntaxErrorSyntaxError>(Message.UnknownBlock, this.index);
  }

  /** Replaces the fragment that's being filled with a new one. */
  nextFragment(this: Pinned<Parser>): u32 {
    "use inline";
    const fragment = this.tree.addFragment();
    if (this.fragments.length > 0) this.fragments.pop();
    this.fragments.push(fragment);
    return fragment;
  }

  /** `next`. `brace` is the offset of the `{`. */
  next(this: Pinned<Parser>, brace: usize): true | ThrownSyntaxErrorSyntaxError {
    const start = this.index - 1;
    const block = this.current();
    if (block === null) {
      return fail<true | ThrownSyntaxErrorSyntaxError>(Message.MisplacedClause, start);
    }
    const kind = this.tree.nodes.room[block].kind;
    switch (kind.kind) {
      case SvelteAstKindKind.IfBlock: {
        const alternate = kind.alternate;
        if (!this.eat(letters("else"))) {
          return fail<true | ThrownSyntaxErrorSyntaxError>(Message.MisplacedClause, start);
        }
        if (this.eat(letters("if"))) {
          return fail<true | ThrownSyntaxErrorSyntaxError>(Message.ElseIfInOneWord, start);
        }
        if (alternate !== null) {
          return fail<true | ThrownSyntaxErrorSyntaxError>(Message.RepeatedClause, start);
        }
        this.allowWhitespace();
        const fragment = this.nextFragment();
        const kind3 = this.tree.nodes.room[block].kind;
        if (kind3.kind === SvelteAstKindKind.IfBlock) {
          let alternate: u32 | null = kind3.alternate;
          alternate = fragment;
          this.tree.nodes.room[block].kind = withAlternateOfKind(this.tree.nodes.room[block].kind, alternate);
        }
        if (!this.eat(letters("if"))) {
          this.allowWhitespace();
          return this.expect(letters("}"));
        }
        const result = this.requireWhitespace();
        if (result instanceof ThrownSyntaxErrorSyntaxError) return result;
        const test = this.readExpression();
        if (test instanceof ThrownSyntaxErrorSyntaxError) return test;
        this.allowWhitespace();
        const expect = this.expect(letters("}"));
        if (expect instanceof ThrownSyntaxErrorSyntaxError) return expect;
        const consequent = this.tree.addFragment();
        const kind2: SvelteAstKind = {
          kind: SvelteAstKindKind.IfBlock,
          isElseIf: true,
          test,
          consequent,
          alternate: null,
        };
        const child = this.tree.add(kind2, brace, brace);
        this.append(child);
        if (this.fragments.length > 0) this.fragments.pop();
        this.push(child, consequent);
        return true;
      }
      case SvelteAstKindKind.EachBlock: {
        const fallback = kind.fallback;
        if (!this.eat(letters("else"))) {
          return fail<true | ThrownSyntaxErrorSyntaxError>(Message.MisplacedClause, start);
        }
        if (fallback !== null) {
          return fail<true | ThrownSyntaxErrorSyntaxError>(Message.RepeatedClause, start);
        }
        this.allowWhitespace();
        const result = this.expect(letters("}"));
        if (result instanceof ThrownSyntaxErrorSyntaxError) return result;
        const fragment = this.nextFragment();
        const kind2 = this.tree.nodes.room[block].kind;
        if (kind2.kind === SvelteAstKindKind.EachBlock) {
          let fallback: u32 | null = kind2.fallback;
          fallback = fragment;
          this.tree.nodes.room[block].kind = withFallbackOfKind(this.tree.nodes.room[block].kind, fallback);
        }
        return true;
      }
      case SvelteAstKindKind.AwaitBlock: {
        const { then, catch_ } = kind;
        const isThen = this.eat(letters("then"));
        if (!isThen && !this.eat(letters("catch"))) {
          return fail<true | ThrownSyntaxErrorSyntaxError>(Message.MisplacedClause, start);
        }
        if ((isThen ? then : catch_) !== null) {
          return fail<true | ThrownSyntaxErrorSyntaxError>(Message.RepeatedClause, start);
        }
        let pattern: Pattern | null = null;
        if (!this.eat(letters("}"))) {
          const result = this.requireWhitespace();
          if (result instanceof ThrownSyntaxErrorSyntaxError) return result;
          const pattern2 = this.readPattern();
          if (pattern2 instanceof ThrownSyntaxErrorSyntaxError) return pattern2;
          pattern = pattern2;
          this.allowWhitespace();
          const expect = this.expect(letters("}"));
          if (expect instanceof ThrownSyntaxErrorSyntaxError) return expect;
        }
        const fragment = this.nextFragment();
        const kind2 = this.tree.nodes.room[block].kind;
        if (kind2.kind === SvelteAstKindKind.AwaitBlock) {
          let value = kind2.value;
          let error = kind2.error;
          let then: u32 | null = kind2.then;
          let catch2: u32 | null = kind2.catch_;
          if (isThen) {
            then = fragment;
            this.tree.nodes.room[block].kind = withThenOfKind(this.tree.nodes.room[block].kind, then);
            value = pattern ?? value;
            this.tree.nodes.room[block].kind = withValueOfKind(this.tree.nodes.room[block].kind, value);
          } else {
            catch2 = fragment;
            this.tree.nodes.room[block].kind = withCatch_OfKind(this.tree.nodes.room[block].kind, catch2);
            error = pattern ?? error;
            this.tree.nodes.room[block].kind = withErrorOfKind(this.tree.nodes.room[block].kind, error);
          }
        }
        return true;
      }
      default: {
        return fail<true | ThrownSyntaxErrorSyntaxError>(Message.MisplacedClause, start);
      }
    }
  }

  /** `close` */
  close(this: Pinned<Parser>): true | ThrownSyntaxErrorSyntaxError {
    const start = this.index - 1;
    const block = this.current();
    if (block === null) {
      return fail<true | ThrownSyntaxErrorSyntaxError>(Message.UnexpectedEndOfBlock, start);
    }
    let block2: u32 = block;
    const kind = this.tree.nodes.room[block2].kind;
    let name: Bytes;
    switch (kind.kind) {
      case SvelteAstKindKind.IfBlock:
        name = letters("if");
        break;
      case SvelteAstKindKind.EachBlock:
        name = letters("each");
        break;
      case SvelteAstKindKind.KeyBlock:
        name = letters("key");
        break;
      case SvelteAstKindKind.AwaitBlock:
        name = letters("await");
        break;
      case SvelteAstKindKind.SnippetBlock:
        name = letters("snippet");
        break;
      default: {
        return fail<true | ThrownSyntaxErrorSyntaxError>(Message.UnexpectedEndOfBlock, start);
      }
    }
    const result = this.expectEnd(name, Message.WrongNameAtEndOfBlock, this.index);
    if (result instanceof ThrownSyntaxErrorSyntaxError) return result;
    this.allowWhitespace();
    const expect = this.expect(letters("}"));
    if (expect instanceof ThrownSyntaxErrorSyntaxError) return expect;
    for (;;) {
      const kind = this.tree.nodes.room[block2].kind;
      if (!(kind.kind === SvelteAstKindKind.IfBlock && kind.isElseIf)) break;
      this.tree.nodes.room[block2].end = this.index >>> 0;
      // An `{:else if}` replaced a fragment when it was pushed, so there's no fragment to pop.
      if (this.stack.length > 0) this.stack.pop();
      if (this.ancestorFlags.length > 0) this.ancestorFlags.pop();
      const outer = this.current();
      if (outer !== null) {
        block2 = outer;
      } else {
        break;
      }
    }
    this.tree.nodes.room[block2].end = this.index >>> 0;
    this.pop();
    return true;
  }

  /** `special` */
  special(this: Pinned<Parser>, start: usize): true | ThrownSyntaxErrorSyntaxError {
    let kind: SvelteAstKind;
    if (this.eat(letters("html"))) {
      const result = this.requireWhitespace();
      if (result instanceof ThrownSyntaxErrorSyntaxError) return result;
      const expression = this.readExpression();
      if (expression instanceof ThrownSyntaxErrorSyntaxError) return expression;
      this.allowWhitespace();
      const expect = this.expect(letters("}"));
      if (expect instanceof ThrownSyntaxErrorSyntaxError) return expect;
      kind = { kind: SvelteAstKindKind.HtmlTag, value: expression };
    } else if (this.eat(letters("debug"))) {
      const identifiers = pinned(new Vec<Span>());
      if (this.isBeforeClosingBrace()) {
        this.allowWhitespace();
        this.index++;
      } else {
        // Only comma-separated identifiers are allowed, plus comments.
        const result = this.readWholeExpression();
        if (result instanceof ThrownSyntaxErrorSyntaxError) return result;
        const span = result.expression.span;
        const end = span.end;
        const after = this.index;
        this.index = span.start;
        for (;;) {
          this.allowWhitespaceAndComments();
          const name = this.readIdentifier();
          if (name instanceof ThrownSyntaxErrorSyntaxError) return name;
          if (name.end === name.start) {
            return fail<true | ThrownSyntaxErrorSyntaxError>(Message.InvalidDebugTag, this.index);
          }
          identifiers.push(name);
          this.allowWhitespaceAndComments();
          if (this.index >= end || !this.eat(letters(","))) break;
        }
        if (this.index < end) {
          return fail<true | ThrownSyntaxErrorSyntaxError>(Message.InvalidDebugTag, this.index);
        }
        this.index = after;
        this.allowWhitespace();
        const expect = this.expect(letters("}"));
        if (expect instanceof ThrownSyntaxErrorSyntaxError) return expect;
      }
      kind = { kind: SvelteAstKindKind.DebugTag, value: identifiers };
    } else if (this.eat(letters("const"))) {
      const result = this.requireWhitespace();
      if (result instanceof ThrownSyntaxErrorSyntaxError) return result;
      const id = this.readPattern();
      if (id instanceof ThrownSyntaxErrorSyntaxError) return id;
      this.allowWhitespace();
      const expect = this.expect(letters("="));
      if (expect instanceof ThrownSyntaxErrorSyntaxError) return expect;
      this.allowWhitespace();
      const expressionStart = this.index;
      const init = this.readExpression();
      if (init instanceof ThrownSyntaxErrorSyntaxError) return init;
      const declaratorEnd = this.index;
      const before = cut(this.text, expressionStart, Math.max(init.span.start, expressionStart));
      if (init.kind === ExpressionKind.Sequence && !containsChar(before, ch("("))) {
        return fail<true | ThrownSyntaxErrorSyntaxError>(Message.SequenceInConstTag, init.span.start);
      }
      this.allowWhitespace();
      const expect2 = this.expect(letters("}"));
      if (expect2 instanceof ThrownSyntaxErrorSyntaxError) return expect2;
      kind = { kind: SvelteAstKindKind.ConstTag, first: Span.new(id.span.start, declaratorEnd), second: init };
    } else if (this.eat(letters("render"))) {
      const result = this.requireWhitespace();
      if (result instanceof ThrownSyntaxErrorSyntaxError) return result;
      const expression = this.readExpression();
      if (expression instanceof ThrownSyntaxErrorSyntaxError) return expression;
      if (expression.kind !== ExpressionKind.Call) {
        return fail<true | ThrownSyntaxErrorSyntaxError>(Message.InvalidRenderTag, expression.span.start);
      }
      this.allowWhitespace();
      const expect = this.expect(letters("}"));
      if (expect instanceof ThrownSyntaxErrorSyntaxError) return expect;
      kind = { kind: SvelteAstKindKind.RenderTag, value: expression };
    } else {
      return fail<true | ThrownSyntaxErrorSyntaxError>(Message.UnknownTag, this.index);
    }
    const tag = this.tree.add(kind, start, this.index);
    this.append(tag);
    return true;
  }

  readText(this: Pinned<Parser>): void {
    const start = this.index;
    const rest = this.rest();
    const more = indexOfAny(rest, letters("<{")) ?? rest.length;
    this.index += more;
    const text = this.addText(start, this.index);
    this.append(text);
  }

  run(this: Pinned<Parser>): true | ThrownSyntaxErrorSyntaxError {
    while (this.index < this.len) {
      const c = this.text[this.index];
      if (c === ch("<")) {
        const result = this.readElement();
        if (result instanceof ThrownSyntaxErrorSyntaxError) {
          return result;
        }
      } else if (c === ch("{")) {
        const result = this.readTag();
        if (result instanceof ThrownSyntaxErrorSyntaxError) {
          return result;
        }
      } else {
        this.readText();
      }
    }
    const current = this.current();
    if (current !== null) {
      const element = this.element(current);
      const isElement = element !== null && element.kind === ElementKind.RegularElement;
      return fail<true | ThrownSyntaxErrorSyntaxError>(
        isElement ? Message.UnclosedElement : Message.UnclosedBlock,
        this.tree.nodes.room[current].start,
      );
    }
    const root = this.tree.fragment;
    const all = this.tree.fragments.room[root].all();
    let options: usize | null = null;
    let count = 0;
    for (const item of all) {
      const kind = this.tree.nodes.room[item].kind;
      if (kind.kind === SvelteAstKindKind.Element && kind.value.kind === ElementKind.SvelteOptions) {
        options = count;
        break;
      }
      count++;
    }
    if (options !== null) {
      const options2 = this.tree.fragments.room[root].remove(options);
      this.tree.options = options2;
      const checkOptions = this.checkOptions(options2);
      if (checkOptions instanceof ThrownSyntaxErrorSyntaxError) return checkOptions;
    }
    return true;
  }

  /**
   * `get_static_value`. Returns the text, or the raw content of a string literal. `Ok(None)` means `true` and
   * `Err` means `null`.
   */
  staticValue(this: Pinned<Parser>, value: AstValue): Bytes | null | undefined {
    let chunk: u32;
    let count: usize;
    switch (value.kind) {
      case ValueKind.True:
        return null;
      case ValueKind.Tag:
        chunk = value.value;
        count = 1;
        break;
      case ValueKind.Parts: {
        const parts = value.value;
        if (parts.length > 0) {
          const first = parts.room[0];
          chunk = first;
          count = parts.length;
        } else {
          return null;
        }
        break;
      }
    }
    const kind = this.tree.nodes.room[chunk].kind;
    if (count > 1) return undefined;
    if (kind.kind === SvelteAstKindKind.Text) return this.sourceText(chunk);
    if (kind.kind === SvelteAstKindKind.ExpressionTag && kind.value.kind === ExpressionKind.StringLiteral) {
      const bytes = kind.value.span.of(this.text);
      if (bytes.length >= 2) {
        const inner = cut(bytes, 1, bytes.length - 1);
        return inner;
      }
      return NOTHING;
    }
    return undefined;
  }

  /** The first part of `value`, if it's text. */
  firstPartText(this: Pinned<Parser>, value: AstValue): Bytes | null {
    if (value.kind === ValueKind.Parts) {
      const parts = value.value;
      const x = parts.length > 0 ? (this.tree.nodes.room[parts.room[0]].kind.kind === SvelteAstKindKind.Text ? parts.room[0] : null) : null;
      return x !== null ? this.sourceText(x) : null;
    }
    return null;
  }

  /** True if `get_boolean_value` finds a boolean. */
  hasBooleanValue(this: Pinned<Parser>, value: AstValue): boolean {
    switch (value.kind) {
      case ValueKind.True:
        return true;
      case ValueKind.Tag: {
        const tag = value.value;
        const kind = this.tree.nodes.room[tag].kind;
        if (kind.kind === SvelteAstKindKind.ExpressionTag) {
          const bytes = kind.value.span.of(this.text);
          if (isText(bytes, "true") || isText(bytes, "false")) return true;
        }
        return false;
      }
      case ValueKind.Parts: {
        const parts = value.value;
        if (parts.length === 0) return true;
        if (parts.length === 1) {
          const only = parts.room[0];
          const kind = this.tree.nodes.room[only].kind;
          if (kind.kind === SvelteAstKindKind.ExpressionTag) {
            const bytes = kind.value.span.of(this.text);
            if (isText(bytes, "true") || isText(bytes, "false")) return true;
          }
          return false;
        }
        return false;
      }
    }
  }

  /** `read_options`, `disallow_children`. The contents of `customElement`'s object aren't checked. */
  checkOptions(this: Pinned<Parser>, options: u32): true | ThrownSyntaxErrorSyntaxError {
    const element = this.element(options);
    if (element === null) return true;
    for (const attribute of element.attributes.all()) {
      const at = this.tree.nodes.room[attribute].start;
      const kind = this.tree.nodes.room[attribute].kind;
      if (kind.kind !== SvelteAstKindKind.Attribute) {
        return fail<true | ThrownSyntaxErrorSyntaxError>(Message.NotStaticOption, at);
      }
      const { name, value } = kind;
      if (isText(name, "runes") || isText(name, "immutable") || isText(name, "preserveWhitespace") || isText(name, "accessors")) {
        if (!this.hasBooleanValue(value)) {
          return fail<true | ThrownSyntaxErrorSyntaxError>(Message.InvalidOptionValue, at);
        }
      } else {
        if (isText(name, "tag")) {
          return fail<true | ThrownSyntaxErrorSyntaxError>(Message.DeprecatedTagOption, at);
        }
        if (isText(name, "customElement")) {
          // A text, an object, or `null`.
          const parts2 = valueParts(value);
          let isFine: boolean;
          if (parts2.length > 0) {
            const first = parts2[0];
            const kind = this.tree.nodes.room[first].kind;
            isFine =
              kind.kind !== SvelteAstKindKind.ExpressionTag ||
              kind.value.kind === ExpressionKind.Object ||
              isText(kind.value.span.of(this.text), "null");
          } else {
            isFine = false;
          }
          if (!isFine) {
            return fail<true | ThrownSyntaxErrorSyntaxError>(Message.InvalidCustomElementOption, at);
          }
          // `validate_tag`
          const tag = this.firstPartText(value);
          if (tag !== null && tag.length !== 0) {
            if (!isValidCustomElementName(tag)) {
              return fail<true | ThrownSyntaxErrorSyntaxError>(Message.InvalidCustomElementName, at);
            }
            if (
              isSame(tag, RESERVED_TAG_NAMES[0]) ||
              isSame(tag, RESERVED_TAG_NAMES[1]) ||
              isSame(tag, RESERVED_TAG_NAMES[2]) ||
              isSame(tag, RESERVED_TAG_NAMES[3]) ||
              isSame(tag, RESERVED_TAG_NAMES[4]) ||
              isSame(tag, RESERVED_TAG_NAMES[5]) ||
              isSame(tag, RESERVED_TAG_NAMES[6]) ||
              isSame(tag, RESERVED_TAG_NAMES[7])
            ) {
              return fail<true | ThrownSyntaxErrorSyntaxError>(Message.ReservedCustomElementName, at);
            }
          }
        } else if (isText(name, "namespace")) {
          const staticValue = this.staticValue(value);
          const isKnown =
            staticValue !== undefined &&
            staticValue !== null &&
            (isText(staticValue, "html") ||
              isText(staticValue, "mathml") ||
              isText(staticValue, "svg") ||
              isText(staticValue, "http://www.w3.org/2000/svg") ||
              isText(staticValue, "http://www.w3.org/1998/Math/MathML"));
          if (!isKnown) {
            return fail<true | ThrownSyntaxErrorSyntaxError>(Message.InvalidOptionValue, at);
          }
        } else if (isText(name, "css")) {
          const staticValue = this.staticValue(value);
          if (!(staticValue !== undefined && staticValue !== null && isText(staticValue, "injected"))) {
            return fail<true | ThrownSyntaxErrorSyntaxError>(Message.InvalidOptionValue, at);
          }
        } else {
          return fail<true | ThrownSyntaxErrorSyntaxError>(Message.UnknownOption, at);
        }
      }
    }
    const withFragment = this.tree.withFragment(element.fragment);
    if (withFragment.length > 0) {
      const first = withFragment[0];
      return fail<true | ThrownSyntaxErrorSyntaxError>(Message.ChildrenNotAllowed, this.tree.nodes.room[first].start);
    }
    return true;
  }
}

/**
 * Matches `lang=(["'])?([^"' >]+)\1[^>]*>` at `at` and returns the second group. `last_end` is the offset of the
 * last `>` in `text`.
 */
function langAt(text: Bytes, at: usize, lastEnd: usize): Bytes | null {
  if (!(at <= lastEnd && lastEnd <= text.length)) return null;
  const value = stripPrefix(cut(text, at, lastEnd), "lang=");
  if (value === null) return null;
  let quote: u8 | null;
  let value2: Bytes;
  if (value.length >= 1 && (value[0] === ch('"') || value[0] === ch("'"))) {
    const quote2 = value[0];
    const rest = cut(value, 1);
    quote = quote2;
    value2 = rest;
  } else {
    quote = null;
    value2 = value;
  }
  let count = 0;
  for (const item of value2) {
    if (!!(item === 34 || item === 39 || item === 32 || item === 62)) break;
    count++;
  }
  return count > 0 && (quote === null || (count < value2.length && value2[count] === quote)) ? cut(value2, 0, count) : null;
}

/** `\s+`: the end of the whitespace at `at`, or `None` if there isn't any. */
function endOfWhitespace(text: Bytes, at: usize): usize | null {
  "use inline";
  const start = at;
  for (;;) {
    if (at > text.length) return null;
    const len = jsWhitespaceLen(cut(text, at));
    if (len < 1) break;
    at += len;
  }
  return at > start ? at : null;
}

/**
 * Finds the first of `bytes` at or after an offset. The last result is cached and reused for any offset between
 * where that search started and what it found.
 */
class CachedSearch implements Value {
  constructor(
    public text: Bytes,
    readonly bytes: Bytes,
    public searchedFrom: usize,
    /** The text's length if nothing was found. */
    public found: usize,
  ) {}

  static new(text: Bytes, bytes: Bytes): CachedSearch {
    "use inline";
    return new CachedSearch(text, bytes, /* searchedFrom */ 0, /* found */ indexOfAny(text, bytes) ?? text.length);
  }

  from(this: Pinned<CachedSearch>, at: usize): usize {
    if (!(at >= this.searchedFrom && at <= this.found)) {
      const found = indexOfAny(cut(this.text, at), this.bytes);
      this.searchedFrom = at;
      this.found = found !== null ? at + found : this.text.length;
    }
    return this.found;
  }
}

/**
 * Matches `(?:[^=>'"/]+=(?:"[^"]*"|'[^']*'|[^>\s]+)\s+)*lang=..` at `start`. Returns the value of a `lang` that
 * comes after attributes with values, which can contain a `>`. `failed` collects the offsets, across the whole text,
 * where no match starts. `end_of_name` finds the end of `[^=>'"/]+`.
 */
function langAfterAttributes(
  text: Bytes,
  given: [usize, usize],
  given2: [Pinned<HashSet<usize, typeof OfUsize>>, Pinned<CachedSearch>],
): Bytes | null {
  const [start, lastEnd] = given;
  const [failed, endOfName] = given2;
  const stack = pinned(vecOf<[usize, u8]>([[start, 0]]));
  // A backtracking stack. Each entry is an offset where an attribute may start and what to try there next: 0 is a
  // quoted value, 1 an unquoted value, 2 no more attributes.
  while (stack.length > 0) {
    const x = stack.pop();
    const [at, way] = x;
    if (way === 2) {
      const lang = langAt(text, at, lastEnd);
      if (lang !== null) return lang;
      failed.insert(at);
      continue;
    }
    if (failed.has(at)) continue;
    stack.push([at, (way + 1) & 255]);
    const equals = endOfName.from(at);
    if (equals === at || !(equals < text.length && text[equals] === ch("="))) continue;
    const value = equals + 1;
    let end: usize | null;
    if (way === 0 && value < text.length && (text[value] === ch('"') || text[value] === ch("'"))) {
      const quote = text[value];
      const x = indexOfCharUsize(cut(text, value + 1), quote);
      end = x !== null ? value + x + 2 : null;
    } else if (way === 0) {
      end = null;
    } else {
      let end2: usize = value;
      while (end2 < text.length && text[end2] !== ch(">") && jsWhitespaceLen(cut(text, end2)) === 0) {
        end2++;
      }
      end = end2 > value ? end2 : null;
    }
    const next = end !== null ? endOfWhitespace(text, end) : null;
    if (next !== null) stack.push([next, 0]);
  }
  return null;
}

/**
 * `regex_lang_attribute`. True if the first `<script>` with a `lang` has `ts`, whether it's the module or the
 * instance script.
 */
function parserIsTypescript(text: Bytes): boolean {
  let at: usize = 0;
  let hasCommentEnd: boolean = true;
  // A `<script` before this offset is inside an earlier one's attributes, which were already searched for a `lang=`
  // without a match.
  let checkedUntil: usize = 0;
  const failed = pinned(HashSet.default2<usize, typeof OfUsize>(OfUsize));
  const endOfTag = pinned(CachedSearch.new(text, letters(">")));
  const endOfName = pinned(CachedSearch.new(text, letters("=>'\"/")));
  const lastEnd = immutableLastIndexOfChar(text, ch(">"));
  if (lastEnd === null) return false;
  for (;;) {
    const found = indexOfCharUsize(cut(text, at), ch("<"));
    if (found === null) break;
    at += found + 1;
    const rest = cut(text, at);
    const comment = stripPrefix(rest, "!--");
    if (comment !== null) {
      const x = hasCommentEnd ? indexOf(comment, letters("-->")) : undefined;
      const len = x !== undefined ? x : null;
      if (len !== null) {
        at += 3 + len + 3;
      } else {
        hasCommentEnd = false;
      }
      continue;
    }
    const attributes = startsWithText(rest, "script") ? endOfWhitespace(text, at + 6) : null;
    if (attributes === null) continue;
    // There's no `>` after this point.
    const x = endOfTag.from(attributes);
    if (!(x >= attributes && attributes + (x - attributes) < text.length)) return false;
    const end = x - attributes;
    // `[^>]*lang=..` matches the last `lang=` before the first `>` that has a value, no matter what it's part of.
    let until: usize = attributes >= checkedUntil ? attributes + end : attributes;
    for (;;) {
      const lang = lastIndexOf(cut(text, attributes, until), letters("lang="));
      if (lang === null) break;
      until = attributes + lang;
      const lang2 = langAt(text, until, lastEnd);
      if (lang2 !== null) return isText(lang2, "ts");
    }
    checkedUntil = Math.max(checkedUntil, attributes + end);
    const lang = langAfterAttributes(text, [attributes, lastEnd], [failed, endOfName]);
    if (lang !== null) return isText(lang, "ts");
  }
  return false;
}

/** `/[a-zA-Z0-9_-]/`, plus the `@` and `\\` that a name can start with or contain. */
function isInCssName(byte: u8): boolean {
  "use inline";
  return isAsciiAlphanumeric(byte) || byte === 95 || byte === 45 || byte === 64 || byte === 92;
}

/**
 * Length of the comment at the start of `text`. Also returns `None` for a comment that contains a `</style` and then
 * a `<style`. That comment is really unclosed, and the `* /` belongs to the second style sheet. Svelte reads on
 * there.
 */
function cssCommentLen(text: Bytes): usize | null {
  if (2 > text.length) return null;
  const index = indexOf(cut(text, 2), letters("*/"));
  if (index === null) return null;
  const len = 2 + index + 2;
  const endTag = indexOf(cut(text, 0, len), letters("</style"));
  if (endTag !== null && contains(cut(text, endTag, len), letters("<style"))) return null;
  return len;
}

/** Skips the whitespace and comments at `at` and returns the offset after them. */
function skipTrivia(text: Bytes, at: usize): usize {
  for (;;) {
    const rest = trimJsWhitespaceStart(cut(text, at));
    at = text.length - rest.length;
    let x: usize;
    if (rest.length >= 2 && rest[0] === ch("/") && rest[1] === ch("/")) {
      x = indexOfAny(rest, letters("\n\r")) ?? rest.length;
    } else if (rest.length >= 2 && rest[0] === ch("/") && rest[1] === ch("*")) {
      const inner = cut(rest, 2);
      const len = indexOf(inner, letters("*/"));
      if (len !== null) {
        x = len + 4;
      } else {
        return at;
      }
    } else {
      return at;
    }
    at += x;
  }
}

/** `parse(text, { modern: true })` */
export function parse(text: Bytes, js: Js): Pinned<Tree> | ThrownSyntaxErrorSyntaxError {
  const text2 = trimJsWhitespaceEnd(text);
  js.start(parserIsTypescript(text2));
  const tree = pinned(Tree.default());
  // It gets id 0, which is `tree.fragment`'s default.
  const fragment = tree.addFragment();
  const len = text2.length;
  const isTypescript = parserIsTypescript(text2);
  const fragments = pinned(vecOf<u32>([fragment]));
  const parser = pinned(
    new Parser(
      text2,
      len,
      /* index */ 0,
      tree.moved(),
      /* stack */ new Vec<u32>(),
      /* ancestorFlags */ new Vec<[boolean, boolean]>(),
      /* nextEndOfTag */ [0, 0],
      fragments.moved(),
      /* seenMetaTags */ new Vec<ElementKind>(),
      /* lastAutoClosedTag */ null,
      isTypescript,
      js,
    ),
  );
  const result = parser.run();
  if (result instanceof ThrownSyntaxErrorSyntaxError) return result;
  // Code that was parsed as TypeScript is printed as TypeScript. Svelte also accepts `data-lang="ts"`, but the
  // plugin doesn't, and it turns `f<T>(a)` into `f < T > a`.
  parser.tree.usesTypescript ||= parser.isTypescript;
  return parser.tree.moved();
}
