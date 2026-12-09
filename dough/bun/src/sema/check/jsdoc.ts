"use on demand";
"use among threads";
import { Buf, trimAsciiEnd } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWithText, isSame, isText, kept, startsWithText } from "../../../rust/bytes.ts";
import { Ref, holdsFor, orderOf } from "../../../rust/core.ts";
import { saturatingAddI32, saturatingAddU32, saturatingSubI32 } from "../../../rust/integers.ts";
import { ThrownUsize, allFrom, anyFrom } from "../../../rust/lists.ts";
import { saturatingAddU8 } from "../../../rust/rare.ts";
import { Records } from "../../../rust/records.ts";
import { isWhitespaceChar } from "../../../rust/texts.ts";
import { Vec, pinned, searchBy, vecOf } from "../../../rust/vec.ts";
import { bitOf, ch, letters, subarray } from "dough";
import { isReservedWord } from "../../ahead.ts";
import { containsChar, immutableIndexOfChar, immutableLastIndexOfChar } from "../../bun-core/string/immutable.ts";
import {
  charAndSize,
  endOfRun,
  isIdentifierPart,
  isIdentifierStart,
  isWhiteSpaceSingleLine,
  lastChar,
  peekUnicodeEscape,
  scanIdentifierParts,
  startsWithLineBreak,
} from "../../bun-core/string/index.ts";
import { vecExprFlagsDefault } from "../../common/answers.ts";
import { type Cow, CowKind, cowDefault_739, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { trimStartWith } from "../../model/bstr/ext-slice.ts";
import { decode } from "../../model/bstr/utf8.ts";
import { endOfBrackets, identifierEnd, lineBreakLen, skipTrivia, tokenEnd, unescapedIdentifier } from "./spans.ts";
import {
  type Comment as SemaHirComment,
  FLAGS_OVERRIDE,
  FLAGS_PRIVATE,
  FLAGS_PROTECTED,
  FLAGS_PUBLIC,
  FLAGS_READONLY,
  type Flags,
} from "../hir.ts";

export abstract class Syntax {
  abstract nextToken(a: usize): JSDocScannerState;
  abstract parseJsdocType(a: JSDocScannerState): [TypeExpr, JSDocScannerState];
  abstract parseTypeArguments(a: JSDocScannerState): [JSDocScannerState | null, JSDocScannerState];
  abstract parseExpression(a: JSDocScannerState): JSDocScannerState;
  abstract parseModifiers(a: JSDocScannerState, b: Pinned<Vec<[u32, u32]>>): JSDocScannerState;
  abstract parseImportTag(a: JSDocScannerState): [Import, JSDocScannerState];
  abstract parseErrorAt(a: u32, b: usize, c: usize, d: Lasting<Bytes[]>): void;
  abstract mark(): usize;
  abstract rewind(a: usize): void;
}

/** The facts recorded about a type's node. The node itself isn't stored. */
export type TypeShape = u8;

/** The tool whose rules a comment is read by. */
export const enum Flavor {
  /** TypeScript 7's jsdoc.go. */
  TypeScript,
  /** The oxc_jsdoc crate, which oxlint and oxfmt use to read comments. */
  Oxc,
}

/** A byte range of the text. Nothing in a comment is at 0, so `0..0` means there's no range. */
export class Range implements Value {
  constructor(
    readonly start: u32,
    readonly end: u32,
  ) {}

  static new(start: u32, end: u32): Range {
    return new Range(start, end);
  }

  isNone(): boolean {
    return this.end === 0;
  }

  isSome(): boolean {
    return !this.isNone();
  }
}

const RANGE_NONE: Range = new Range(0, 0);

export class JsdocTag implements Value {
  constructor(
    /** The `@`. */
    readonly at: u32,
    /** The name is `at + 1..name_end`. It can be empty. */
    readonly nameEnd: u32,
    /** `{type}`, with the braces. */
    readonly ty: Range,
    /** `name`, `a.b`, `[name]`, `[name = default]`, with the brackets. `A.B` of a `@typedef`. */
    readonly name: Range,
    /**
     * Start of the description, which ends at `end`. 0 for a `@type` in a `@typedef`, which has no
     * description.
     */
    readonly text: u32,
    /** Start of the next tag that isn't nested in this one, or the end of the comment's content. */
    readonly end: u32,
    /**
     * How many tags it's nested in: 1 for a `@property` of a `@typedef`. Always 0 with
     * `Flavor.Oxc`.
     */
    readonly depth: u8,
  ) {}

  withNameEnd(value: u32): JsdocTag {
    "use inline";
    return new JsdocTag(this.at, /* nameEnd */ value, this.ty, this.name, this.text, this.end, this.depth);
  }

  withTy(value: Range): JsdocTag {
    "use inline";
    return new JsdocTag(this.at, this.nameEnd, /* ty */ value, this.name, this.text, this.end, this.depth);
  }

  withName(value: Range): JsdocTag {
    "use inline";
    return new JsdocTag(this.at, this.nameEnd, this.ty, /* name */ value, this.text, this.end, this.depth);
  }

  withText(value: u32): JsdocTag {
    "use inline";
    return new JsdocTag(this.at, this.nameEnd, this.ty, this.name, /* text */ value, this.end, this.depth);
  }

  withEnd(value: u32): JsdocTag {
    "use inline";
    return new JsdocTag(this.at, this.nameEnd, this.ty, this.name, this.text, /* end */ value, this.depth);
  }
}

/** A comment that starts with `/**`, isn't `/** /`, and is closed. */
class Comment implements Value {
  constructor(
    /** Start of the `/**`. */
    readonly start: u32,
    /** End of the `* /`. */
    readonly end: u32,
    /** Its tags are `Outline::tags[first_tag..][..tag_count]`. */
    readonly firstTag: u32,
    readonly tagCount: u32,
  ) {}
}

/** A text's JSDoc comments and their tags, both in source order. */
export class Outline implements Value {
  constructor(
    readonly comments: Inline<Pinned<Vec<Comment>>>,
    readonly tags: Inline<Pinned<Vec<JsdocTag>>>,
  ) {}

  moved(): Outline {
    return new Outline(this.comments.moved(), this.tags.moved());
  }

  static default(): Outline {
    "use inline";
    return new Outline(new Vec<Comment>(), new Vec<JsdocTag>());
  }

  /**
   * Reads the JSDoc comments among `comments`, which is `text`'s `hir::FileIn::comments`.
   * `isStackLow` is called before a tag is read inside another tag. `Flavor.Oxc` never calls
   * it.
   */
  static read(text: Bytes, comments: Lasting<SemaHirComment[]>, flavor: Flavor, isStackLow: () => boolean): Outline {
    "use inline";
    const outline = pinned(Outline.default());
    for (const comment of comments) outline.push(text, [comment.pos, comment.end], flavor, isStackLow);
    return outline.moved();
  }

  /** Adds one comment if it's a JSDoc comment. It must come after the ones already added. */
  push(this: Pinned<Outline>, text: Bytes, given: [u32, u32], flavor: Flavor, isStackLow: () => boolean): void {
    const [start, end] = given;
    const commentSource = start <= end && end <= text.length ? cut(text, start, end) : NOTHING;
    if (!isJsdocLike(commentSource)) return;
    const firstTag = this.tags.length;
    if (containsChar(commentSource, ch("@"))) {
      const reader = pinned(Reader.new(text, start, end, flavor, false, isStackLow));
      pinned(reader.parseJsdocCommentWorker(start));
      this.tags.add(reader.tags.all());
    }
    this.comments.push(new Comment(start, end, firstTag, /* tagCount */ (this.tags.length - firstTag) >>> 0));
  }

  /** Returns the index of the comment whose `/**` is at `start`. */
  indexAt(this: Pinned<Outline>, start: u32): usize | null {
    "use inline";
    const result = searchBy(this.comments.all(), x => orderOf(x.start, start));
    return !(result instanceof ThrownUsize) ? result : null;
  }

  /** Returns an empty slice if there's no such comment. */
  tagsOf(this: Pinned<Outline>, comment: usize): Lasting<JsdocTag[]> {
    if (comment >= this.comments.length) return [];
    const comment2 = this.comments.room[comment];
    const first = comment2.firstTag;
    const to = first + comment2.tagCount;
    return first <= to && to <= this.tags.length ? subarray(this.tags.room, first, to) : [];
  }
}

/**
 * `isJSDocLikeText` for a closed comment: it starts with `/**`, isn't `/** /`, and has its `* /`
 * after the `/**`.
 */
function isJsdocLike(comment: Bytes): boolean {
  "use inline";
  return comment.length >= 5 && startsWithText(comment, "/**") && comment[3] !== ch("/") && endsWithText(comment, "*/");
}

/** A `JSDocLink`, `JSDocLinkCode` or `JSDocLinkPlain` that has a name. */
class Link implements Value {
  constructor(
    /** `a.b`. A missing name is empty. */
    readonly name: Pinned<Vec<Cow<Bytes, Pinned<Buf>>>>,
    /**
     * The position of the tag whose comment contains it, if that tag is nested in another tag and
     * so isn't in `jsdoc.Tags`.
     */
    readonly nestedTag: usize | null,
  ) {}
}

/**
 * `parseJSDocComment` for the comment at `start..end` in `source`. Returns each `{@link a.b}`,
 * `{@linkcode a.b}` and `{@linkplain a.b}` that has a name.
 */
export function links(source: Bytes, start: usize, end: usize, isStackLow: () => boolean): Vec<Link> {
  "use inline";
  const reader = pinned(Reader.new(source, start, end, Flavor.TypeScript, true, isStackLow));
  pinned(reader.parseJsdocCommentWorker(start));
  return reader.links.moved();
}

/** Returns the tags of the comment at `start..end` in `source`, by TypeScript's rules. */
export function tags(source: Bytes, start: usize, end: usize, isStackLow: () => boolean): Vec<JsdocTag> {
  "use inline";
  const reader = pinned(Reader.new(source, start, end, Flavor.TypeScript, false, isStackLow));
  pinned(reader.parseJsdocCommentWorker(start));
  return reader.tags.moved();
}

/**
 * Returns the position of the closing bracket that matches the brackets around `from`, or the end
 * of `text`. Brackets in strings and comments count too.
 */
export function closingBracketAfter(text: Bytes, from: usize): u32 {
  let depth: u32 = 0;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    switch (c) {
      case ch("("):
      case ch("["):
      case ch("{"):
        depth = (depth + 1) >>> 0;
        break;
      case ch(")"):
      case ch("]"):
      case ch("}"):
        if (depth === 0) return i >>> 0;
        depth = (depth - 1) >>> 0;
        break;
    }
  }
  return text.length >>> 0;
}

/**
 * From `parseTag`. True if the parser for the tag `name` consumes a `{` that follows the name, as
 * `tryParseTypeExpression`, `parseJSDocTypeExpression`,
 * `parseExpressionWithTypeArgumentsForAugments` and `tryParseImportClause` do.
 */
function jsdocTagTakesBrace(name: Bytes): boolean {
  if (
    isText(name, "implements") ||
    isText(name, "augments") ||
    isText(name, "extends") ||
    isText(name, "this") ||
    isText(name, "return") ||
    isText(name, "returns") ||
    isText(name, "template") ||
    isText(name, "type") ||
    isText(name, "satisfies") ||
    isText(name, "exception") ||
    isText(name, "throws") ||
    isText(name, "import")
  )
    return true;
  return false;
}

/** The tokens the JSDoc parser distinguishes. */
export const enum JSDocToken {
  EndOfFile,
  WhitespaceTrivia,
  NewLineTrivia,
  /** `KindJSDocCommentTextToken` */
  CommentText,
  At,
  Asterisk,
  OpenBrace,
  CloseBrace,
  OpenBracket,
  CloseBracket,
  LessThan,
  Equals,
  Comma,
  Dot,
  /** Only `Scan` returns it. */
  DotDotDot,
  /** Only `ScanJSDocToken` returns it. */
  Backtick,
  /** Only `ScanJSDocToken` returns it. */
  Hash,
  /** An identifier or a keyword. */
  Identifier,
  /** Only `Scan` returns it. `tokenIsIdentifierOrKeyword` is true for it. */
  PrivateIdentifier,
  /** `KindUnknown`: a character that `ScanJSDocToken` has no token for. */
  Unknown,
  /** `(`, `)`, `>` from `ScanJSDocToken`. Any other token from `Scan`. */
  Other,
}

/** `TokenToString`, for the tokens that `parseExpected` is called with. */
function tokenToString(token: JSDocToken): Bytes {
  "use inline";
  switch (token) {
    case JSDocToken.OpenBrace:
      return letters("{");
    case JSDocToken.CloseBrace:
      return letters("}");
    case JSDocToken.CloseBracket:
      return letters("]");
    case JSDocToken.Equals:
      return letters("=");
    case JSDocToken.Backtick:
      return letters("`");
    default:
      return NOTHING;
  }
}

/** `jsdocState` */
const enum JSDocState {
  BeginningOfLine,
  SawAsterisk,
  SavingComments,
  SavingBackticks,
}

function jsDocStateSaving(inBackticks: boolean): JSDocState {
  "use inline";
  if (inBackticks) return JSDocState.SavingBackticks;
  return JSDocState.SavingComments;
}

function jsDocStateIsSaving(self: JSDocState): boolean {
  "use inline";
  if (self === JSDocState.SavingComments || self === JSDocState.SavingBackticks) return true;
  return false;
}

/** The state after a backtick. */
function jsDocStateToggleBackticks(self: JSDocState): JSDocState {
  return jsDocStateSaving(self !== JSDocState.SavingBackticks);
}

/** The parts of `ScannerState` that jsdoc.go reads. */
export class JSDocScannerState implements Value {
  constructor(
    readonly token: JSDocToken,
    /** `TokenFullStart` */
    readonly fullStart: usize,
    /** Where the token starts, or `pos` at the end of the text. */
    readonly start: usize,
    /**
     * `TokenStart` as scanner.go leaves it. It equals `start`, except at the end of the text,
     * where `ScanJSDocToken` and `ScanJSDocCommentTextToken` keep the previous token's.
     * `parseErrorAtCurrentToken` starts here.
     */
    readonly staleStart: usize,
    /** `TokenEnd` */
    readonly pos: usize,
    /** `HasPrecedingLineBreak` */
    readonly hasPrecedingLineBreak: boolean,
    /** The token came from `Scan`, not `ScanJSDocToken`. */
    readonly isFromScan: boolean,
  ) {}

  withPos(value: usize): JSDocScannerState {
    "use inline";
    return new JSDocScannerState(
      this.token,
      this.fullStart,
      this.start,
      this.staleStart,
      /* pos */ value,
      this.hasPrecedingLineBreak,
      this.isFromScan,
    );
  }

  withFullStart(value: usize): JSDocScannerState {
    "use inline";
    return new JSDocScannerState(
      this.token,
      /* fullStart */ value,
      this.start,
      this.staleStart,
      this.pos,
      this.hasPrecedingLineBreak,
      this.isFromScan,
    );
  }

  withStart(value: usize): JSDocScannerState {
    "use inline";
    return new JSDocScannerState(
      this.token,
      this.fullStart,
      /* start */ value,
      this.staleStart,
      this.pos,
      this.hasPrecedingLineBreak,
      this.isFromScan,
    );
  }

  withStaleStart(value: usize): JSDocScannerState {
    "use inline";
    return new JSDocScannerState(
      this.token,
      this.fullStart,
      this.start,
      /* staleStart */ value,
      this.pos,
      this.hasPrecedingLineBreak,
      this.isFromScan,
    );
  }

  withIsFromScan(value: boolean): JSDocScannerState {
    "use inline";
    return new JSDocScannerState(
      this.token,
      this.fullStart,
      this.start,
      this.staleStart,
      this.pos,
      this.hasPrecedingLineBreak,
      /* isFromScan */ value,
    );
  }
}

/** `propertyLikeParse` */
const PROPERTY: u8 = 1;

const PARAMETER: u8 = 2;

const CALLBACK_PARAMETER: u8 = 4;

/**
 * `isObjectOrObjectArrayTypeReference` for the type that `text` starts with: a type expression
 * without its `{`.
 */
function isObjectOrObjectArrayTypeReference(text: Bytes): boolean {
  const at = 0 as usize;
  let start: usize = skipTrivia(text, at);
  const at2 = start;
  if (at2 < text.length && text[at2] === ch("*")) {
    const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([at, start]);
    const from = ref.value[0];
    const end = ref.value[1];
    if (anyFrom(from, end, i => lineBreakLen(text, i) !== 0)) start = skipTrivia(text, start + 1);
  }
  const start2 = start;
  const end = tokenEnd(text, start, false);
  let end2: usize = end;
  const x = cut(text, start2, end2);
  if (!(isText(x, "Object") || isText(x, "object"))) return false;
  // `parsePostfixTypeOrHigher`
  for (;;) {
    let start: usize = skipTrivia(text, end2);
    if (start < text.length && text[start] === ch("*")) {
      const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([end2, start]);
      const from = ref.value[0];
      const end = ref.value[1];
      if (anyFrom(from, end, i => lineBreakLen(text, i) !== 0)) start = skipTrivia(text, start + 1);
    }
    const afterOpen = tokenEnd(text, start, false);
    // `Scan` with `skipJSDocLeadingAsterisks`: the start and the end of the token after `at`.
    let close: usize = skipTrivia(text, afterOpen);
    if (close < text.length && text[close] === ch("*")) {
      const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([afterOpen, close]);
      const from = ref.value[0];
      const end = ref.value[1];
      if (anyFrom(from, end, i => lineBreakLen(text, i) !== 0)) close = skipTrivia(text, close + 1);
    }
    const afterClose = tokenEnd(text, close, false);
    if (start >= text.length || (start < text.length && text[start] === ch("}"))) return true;
    if (start < text.length && text[start] === ch("[") && close < text.length && text[close] === ch("]")) {
      end2 = afterClose;
    } else {
      return false;
    }
  }
}

/**
 * oxc_jsdoc's state at a position in a comment: `parse_jsdoc`, without the split. Its parenthesis
 * and square bracket counters aren't ported. They're reset at each `\n`, and only whitespace and
 * `*` can come between a `\n` and a tag.
 */
class LineStartRule implements Value {
  constructor(
    /** How far it has read. */
    public seen: usize,
    public curlyBraceDepth: u32,
    /** How many backticks opened the code span this position is in. */
    public backtickCount: usize,
    /** `"`, `'` or 0. */
    public quote: u8,
    public atLineStart: boolean,
    public lineSeenStar: boolean,
    public spacesAfterStar: u32,
  ) {}

  /** `at` is the position after the `/**`. */
  static new(at: usize): LineStartRule {
    "use inline";
    return new LineStartRule(
      /* seen */ at,
      /* curlyBraceDepth */ 0,
      /* backtickCount */ 0,
      /* quote */ 0,
      /* atLineStart */ true,
      /* lineSeenStar */ false,
      /* spacesAfterStar */ 0,
    );
  }

  advance(this: Pinned<LineStartRule>, text: Bytes, upto: usize): void {
    while (this.seen < upto) {
      const at = this.seen;
      if (at >= text.length) return;
      const byte = text[at];
      const isPlain2 = this.backtickCount === 0 && this.quote === 0;
      let len: usize = 1;
      matched: {
        switch (byte) {
          case ch("`"):
            if (this.quote === 0) {
              const from = this.seen;
              let count = 0;
              for (let i = from; i < text.length; i++) {
                if (text[i] !== ch("`")) break;
                count++;
              }
              len = count;
              if (this.backtickCount === 0) {
                this.backtickCount = len;
              } else if (this.backtickCount === len) {
                this.backtickCount = 0;
              }
              break matched;
            }
            break;
          case ch('"'):
          case ch("'"):
            if (isPlain2) {
              this.quote = byte;
              break matched;
            }
            if (this.quote === byte) {
              this.quote = 0;
              break matched;
            }
            break;
          case 10:
            this.quote = 0;
            break matched;
          case ch("{"):
            if (isPlain2) {
              this.curlyBraceDepth = saturatingAddU32(this.curlyBraceDepth, 1);
              break matched;
            }
            break;
          case ch("}"):
            if (isPlain2) {
              this.curlyBraceDepth = Math.max(this.curlyBraceDepth - 1, 0);
              break matched;
            }
            break;
        }
      }
      if (byte === 10) {
        this.atLineStart = true;
        this.lineSeenStar = false;
        this.spacesAfterStar = 0;
      } else if (this.atLineStart) {
        if (byte === ch("*")) {
          this.lineSeenStar = true;
          this.spacesAfterStar = 0;
        } else if (byte === ch(" ") || byte === 9 || byte === 13) {
          const blanks = bitOf(this.lineSeenStar);
          this.spacesAfterStar = saturatingAddU32(this.spacesAfterStar, blanks);
        } else {
          this.atLineStart = false;
        }
      }
      this.seen += len;
    }
  }

  allowsTag(this: Pinned<LineStartRule>): boolean {
    "use inline";
    return this.atLineStart && this.curlyBraceDepth === 0 && this.backtickCount === 0 && !(this.lineSeenStar && this.spacesAfterStar >= 5);
  }
}

/**
 * oxc_jsdoc's `find_token_range`. Returns the range of the first word in `text`. A `{` also ends
 * it: `@kind{type}`.
 */
function findTokenRange(text: Bytes): [usize, usize] | null {
  let start: usize | null = null;
  let index: usize = 0;
  while (index < text.length) {
    const [c, len] = decode(cut(text, index));
    if (c !== null && (isWhitespaceChar(c) || c === ch("{"))) {
      if (start !== null) {
        return [start, index];
      }
    } else if (start === null) {
      start = index;
    }
    index += len;
  }
  return start !== null ? [start, text.length] : null;
}

/** `find_type_range`. Returns the range of the `{...}` that `text` starts with, after whitespace. */
function findTypeRange(text: Bytes): [usize, usize] | null {
  const trimmed = trimStartWith(text, a => {
    return isWhitespaceChar(a);
  });
  if (!startsWithText(trimmed, "{")) return null;
  const offset = text.length - trimmed.length;
  let braceCount: usize = 0;
  for (let index = 0; index < trimmed.length; index++) {
    const byte = trimmed[index];
    switch (byte) {
      case ch("{"):
        braceCount++;
        break;
      case ch("}"):
        if (braceCount === 1) return [offset, offset + index + 1];
        braceCount--;
        break;
    }
  }
  return null;
}

/** `find_type_name_range`. Like `find_token_range`, but `[name = default]` may contain whitespace. */
function findTypeNameRange(text: Bytes): [usize, usize] | null {
  if (
    !startsWithText(
      trimStartWith(text, a => {
        return isWhitespaceChar(a);
      }),
      "[",
    )
  ) {
    return findTokenRange(text);
  }
  let bracket: i32 = 0;
  let start: usize | null = null;
  let index: usize = 0;
  while (index < text.length) {
    const [c, len] = decode(cut(text, index));
    if (c !== null && isWhitespaceChar(c)) {
      if (bracket === 0) {
        if (start !== null) return [start, index];
      }
    } else {
      if (c !== null && c === 91) {
        bracket = saturatingAddI32(bracket, 1);
      } else if (c !== null && c === 93) {
        bracket = saturatingSubI32(bracket, 1);
      }
      if (start === null) start = index;
    }
    index += len;
  }
  return start !== null && bracket === 0 ? [start, text.length] : null;
}

/** `KindArrayType` */
export const TYPE_SHAPE_ARRAY: TypeShape = 1 << 3;

/** A reference to `Array` or `ReadonlyArray`, not qualified, with or without type arguments. */
export const TYPE_SHAPE_ARRAY_REFERENCE: TypeShape = 1 << 5;

/** `isConstTypeReference`: `const` without type arguments, and not in parentheses. */
export const TYPE_SHAPE_CONST: TypeShape = 1 << 4;

/**
 * `isObjectOrObjectArrayTypeReference`. Like all the flags below, never combined with
 * `VARIADIC` or `OPTIONAL`.
 */
export const TYPE_SHAPE_OBJECT_OR_OBJECT_ARRAY: TypeShape = 1 << 2;

/** `T=` (`JSDocOptionalType`) */
export const TYPE_SHAPE_OPTIONAL: TypeShape = 1 << 1;

/** `...T` (`JSDocVariadicType`) */
export const TYPE_SHAPE_VARIADIC: TypeShape = 1 << 0;

/** `mark` */
class Mark implements Value {
  constructor(
    readonly scanner: JSDocScannerState,
    public links: usize,
    readonly tags: usize,
    /** `Syntax::mark` */
    readonly syntax: usize,
  ) {}
}

/** `textsEqual(parent, child.AsQualifiedName().Left)` */
function isPropertyOf(child: Lasting<Name[]>, parent: Lasting<Name[]>): boolean {
  if (child.length === 0) return false;
  const to = child.length - 1;
  const left = subarray(child, 0, to);
  return (
    left.length === parent.length &&
    holdsFor(Math.min(left.length, parent.length), count =>
      allFrom(0, count, i => isSame(cowDeref_U8s(left[i].text), cowDeref_U8s(parent[i].text))),
    )
  );
}

/** `isObjectOrObjectArrayTypeReference(node.Type())` */
function isObjectOrObjectArray(typeExpression: TypeExpr): boolean {
  return (typeExpression.shape & TYPE_SHAPE_OBJECT_OR_OBJECT_ARRAY) !== 0;
}

/** `typeExpression != nil && typeExpression.Type().Kind == ast.KindArrayType` */
function isArrayType(typeExpression: TypeExpr | null): boolean {
  "use inline";
  return typeExpression !== null && (typeExpression.shape & TYPE_SHAPE_ARRAY) !== 0;
}

/**
 * jsdoc.go from TypeScript's parser. Without `syntax`, the tags its functions return have no
 * lists, and no types except `Object`.
 */
class Reader implements Value {
  constructor(
    readonly flavor: Flavor,
    /**
     * If set, `links` is filled and `tags` isn't. Otherwise, without `syntax`, it's the other way
     * around.
     */
    readonly collectsLinks: boolean,
    /** `Checker::is_stack_low` */
    readonly isStackLow: () => boolean,
    /**
     * With `None`, types and default values are skipped by matching their brackets, and nothing is
     * reported.
     */
    public syntax: Syntax | null,
    /** See `is_too_deep`. */
    public isOutOfStack: boolean,
    /** The source, up to the `* /` of the comment. */
    readonly text: Bytes,
    public scanner: JSDocScannerState,
    readonly links: Inline<Pinned<Vec<Link>>>,
    /** `Link::nested_tag` for the links in the comment of the tag being parsed. */
    public nestedTag: usize | null,
    /** A tag comes before the tags nested in it. */
    readonly tags: Inline<Pinned<Vec<JsdocTag>>>,
    /** The index in `tags` of the tag being parsed. */
    public row: usize,
    /** `Tag::depth` of the next tag. */
    public depth: u8,
    /**
     * Where a `parse_child_parameter_or_property_tag` search started, and the `@` or end position
     * it found. A `@type` in a `@typedef` leaves its text to that search, which skips tags that
     * aren't first on their line. Without this cache, in a line of repeated
     * `@typedef T @type {X} text`, each search would scan to the end of the line.
     */
    public childSearch: [usize, usize] | null,
    /** If set, `parse_tag_comments` collects the text in `comment_text`. */
    public savesCommentText: boolean,
    readonly commentText: Inline<Pinned<Buf>>,
    /** For `Flavor::Oxc`. */
    readonly rule: Inline<Pinned<LineStartRule>>,
  ) {}

  /** Creates a reader for the comment at `start..end` in `source`, without `syntax`. */
  static new(source: Bytes, start: usize, end: usize, flavor: Flavor, collectsLinks: boolean, isStackLow: () => boolean): Reader {
    const to = Math.max(end - 2, 0);
    return new Reader(
      flavor,
      collectsLinks,
      isStackLow,
      /* syntax */ null,
      /* isOutOfStack */ false,
      /* text */ to <= source.length ? cut(source, 0, to) : NOTHING,
      new JSDocScannerState(
        JSDocToken.Other,
        start + 3,
        start + 3,
        start + 3,
        /* pos */ start + 3,
        /* hasPrecedingLineBreak */ false,
        /* isFromScan */ false,
      ),
      /* links */ new Vec<Link>(),
      /* nestedTag */ null,
      /* tags */ new Vec<JsdocTag>(352),
      /* row */ 0,
      /* depth */ 0,
      /* childSearch */ null,
      /* savesCommentText */ false,
      /* commentText */ new Buf(),
      LineStartRule.new(start + 3),
    );
  }

  /** `parseErrorAt` */
  error(this: Pinned<Reader>, code: u32, start: usize, end: usize, args: Lasting<Bytes[]>): void {
    "use inline";
    const syntax = this.syntax;
    if (syntax !== null) {
      syntax.parseErrorAt(code, start, end, args);
    }
  }

  /** `parseErrorAtCurrentToken` */
  errorAtToken(this: Pinned<Reader>, code: u32, args: Lasting<Bytes[]>): void {
    "use inline";
    this.error(code, this.scanner.staleStart, this.scanner.pos, args);
  }

  /** Reports `'{0}' tag already specified.` from the tag name `tag_name` up to the current token. */
  reportTagAlreadySpecified(this: Pinned<Reader>, tagName: Name): void {
    const start = tagName.start;
    const end = this.scanner.staleStart;
    this.error(1223, start, end, [cowDeref_U8s(tagName.text)]);
  }

  /**
   * Reports that a `@template` tag, whose name is at `name_pos`, can't follow a `@typedef`,
   * `@callback` or `@overload` tag.
   */
  reportMisplacedTemplateTag(this: Pinned<Reader>, namePos: u32): void {
    "use inline";
    this.error(8039, namePos, namePos + 8, []);
  }

  /**
   * True if no more tags should be parsed inside another tag. All recursion in this parser goes
   * through `try_parse_child_tag`, one level for each tag in `@param {Object} a`,
   * `@param {Object} a.b`, `@param {Object} a.b.c`. Once the stack has run low, each later tag
   * in the comment would get just as deep again, so the flag sticks.
   */
  isTooDeep(this: Pinned<Reader>): boolean {
    "use inline";
    const more = this.isStackLow();
    this.isOutOfStack ||= more;
    return this.isOutOfStack;
  }

  /** `nextTokenJSDoc`, `ScanJSDocToken` */
  nextTokenJsdoc(this: Pinned<Reader>): JSDocToken {
    const text = this.text;
    const start = this.scanner.pos;
    let pos: usize = start + 1;
    let token: JSDocToken;
    if (start >= text.length) {
      pos = start;
      token = JSDocToken.EndOfFile;
    } else if (start < text.length && (text[start] === 9 || text[start] === 11 || text[start] === 12 || text[start] === ch(" "))) {
      pos = endOfRun(text, pos, isWhiteSpaceSingleLine);
      token = JSDocToken.WhitespaceTrivia;
    } else if (start < text.length && text[start] === ch("@")) {
      token = JSDocToken.At;
    } else {
      done4: {
        if (start < text.length && text[start] === 13) {
          if (pos < text.length && text[pos] === 10) {
            pos++;
            token = JSDocToken.NewLineTrivia;
            break done4;
          }
        }
        if (start < text.length && (text[start] === 13 || text[start] === 10)) {
          token = JSDocToken.NewLineTrivia;
        } else if (start < text.length && text[start] === ch("*")) {
          token = JSDocToken.Asterisk;
        } else if (start < text.length && text[start] === ch("{")) {
          token = JSDocToken.OpenBrace;
        } else if (start < text.length && text[start] === ch("}")) {
          token = JSDocToken.CloseBrace;
        } else if (start < text.length && text[start] === ch("[")) {
          token = JSDocToken.OpenBracket;
        } else if (start < text.length && text[start] === ch("]")) {
          token = JSDocToken.CloseBracket;
        } else if (start < text.length && text[start] === ch("<")) {
          token = JSDocToken.LessThan;
        } else if (start < text.length && text[start] === ch("=")) {
          token = JSDocToken.Equals;
        } else if (start < text.length && text[start] === ch(",")) {
          token = JSDocToken.Comma;
        } else if (start < text.length && text[start] === ch(".")) {
          token = JSDocToken.Dot;
        } else if (start < text.length && text[start] === ch("`")) {
          token = JSDocToken.Backtick;
        } else if (start < text.length && text[start] === ch("#")) {
          token = JSDocToken.Hash;
        } else if (start < text.length && (text[start] === ch("(") || text[start] === ch(")") || text[start] === ch(">"))) {
          token = JSDocToken.Other;
        } else if (start < text.length && text[start] === ch("\\")) {
          const unicodeEscape: [i32, usize] | null = peekUnicodeEscape(text, start);
          done19: {
            if (unicodeEscape !== null) {
              const [escaped, len] = unicodeEscape;
              if (isIdentifierStart(escaped >>> 0)) {
                pos = scanIdentifierParts(text, start + len);
                token = JSDocToken.Identifier;
                break done19;
              }
            }
            token = JSDocToken.Unknown;
          }
        } else {
          const [ch_, size]: [i32, usize] = charAndSize(text, start);
          pos = start + size;
          if (isIdentifierStart(ch_ >>> 0)) {
            const isPart = (ch2: i32): boolean => isIdentifierPart(ch2 >>> 0) || ch2 === 45;
            pos = endOfRun(text, pos, isPart);
            if (pos < text.length && text[pos] === ch("\\")) pos = scanIdentifierParts(text, pos);
            token = JSDocToken.Identifier;
          } else {
            token = JSDocToken.Unknown;
          }
        }
      }
    }
    const jsDocToken = token as JSDocToken;
    this.scanner = new JSDocScannerState(
      token,
      start,
      start,
      jsDocToken === JSDocToken.EndOfFile ? this.scanner.staleStart : start,
      pos,
      /* hasPrecedingLineBreak */ (token as JSDocToken) === JSDocToken.NewLineTrivia,
      /* isFromScan */ false,
    );
    return token;
  }

  /** `nextJSDocCommentTextToken`, `ScanJSDocCommentTextToken` */
  nextJsdocCommentTextToken(this: Pinned<Reader>, inBackticks: boolean): JSDocToken {
    const text = this.text;
    const start = this.scanner.pos;
    const isOxc = this.flavor === Flavor.Oxc;
    let pos: usize = start;
    for (;;) {
      if (pos >= text.length) break;
      const ch_ = text[pos];
      // 0xE2 starts U+2028 and U+2029, which are line breaks.
      switch (ch_) {
        case 96:
        case 10:
        case 13:
        case 226:
        case 64:
        case 123:
          break;
        default:
          pos++;
          continue;
      }
      if (ch_ === ch("`") || startsWithLineBreak(cut(text, pos))) break;
      // `starts_tag` decides for each `@`.
      if (ch_ === ch("@") && isOxc) break;
      if (!inBackticks) {
        if (ch_ === ch("{")) break;
        // "@ doesn't start a new tag inside ``, and elsewhere, only after whitespace and
        // before identifier"
        if (
          ch_ === ch("@") &&
          isWhiteSpaceSingleLine(lastChar(cut(text, 0, pos))[0]) &&
          isIdentifierStart(charAndSize(text, pos + 1)[0] >>> 0)
        )
          break;
      }
      pos++;
    }
    if (pos === start) return this.nextTokenJsdoc();
    this.scanner = new JSDocScannerState(
      JSDocToken.CommentText,
      start,
      start,
      start,
      pos,
      /* hasPrecedingLineBreak */ false,
      /* isFromScan */ false,
    );
    return JSDocToken.CommentText;
  }

  /** `CanFollowJSDocAt` */
  canFollowJsdocAt(this: Pinned<Reader>): boolean {
    const [ch_, size]: [i32, usize] = charAndSize(this.text, this.scanner.pos);
    const rest = this.scanner.pos <= this.text.length ? cut(this.text, this.scanner.pos) : NOTHING;
    return size === 0 || isIdentifierStart(ch_ >>> 0) || isWhiteSpaceSingleLine(ch_) || startsWithLineBreak(rest);
  }

  /** True if the current token, an `@`, starts a tag. */
  startsTag(this: Pinned<Reader>, inFencedCodeBlock: boolean): boolean {
    if (this.flavor === Flavor.TypeScript) return !inFencedCodeBlock && this.canFollowJsdocAt();
    this.rule.advance(this.text, this.scanner.start);
    return this.rule.allowsTag();
  }

  /** `nextToken`, `Scan` */
  nextToken(this: Pinned<Reader>): JSDocToken {
    const syntax = this.syntax;
    if (syntax !== null) {
      this.scanner = syntax.nextToken(this.scanner.pos);
      return this.scanner.token;
    }
    const text = this.text;
    const fullStart = this.scanner.pos;
    const start = skipTrivia(text, fullStart);
    const pos = tokenEnd(text, start, false);
    let token: JSDocToken;
    if (start >= text.length) {
      token = JSDocToken.EndOfFile;
    } else if (start < text.length && text[start] === ch("@")) {
      token = JSDocToken.At;
    } else if (start < text.length && text[start] === ch("{")) {
      token = JSDocToken.OpenBrace;
    } else if (start < text.length && text[start] === ch("}")) {
      token = JSDocToken.CloseBrace;
    } else if (start < text.length && text[start] === ch("[")) {
      token = JSDocToken.OpenBracket;
    } else if (start < text.length && text[start] === ch("]")) {
      token = JSDocToken.CloseBracket;
    } else if (start < text.length && text[start] === ch("*") && pos === start + 1) {
      token = JSDocToken.Asterisk;
    } else if (start < text.length && text[start] === ch("=") && pos === start + 1) {
      token = JSDocToken.Equals;
    } else if (start < text.length && text[start] === ch(".") && pos === start + 1) {
      token = JSDocToken.Dot;
    } else {
      done10: {
        if (start < text.length && text[start] === ch("#")) {
          const at = start + 1;
          if (!(at < text.length && text[at] === ch("!"))) {
            token = JSDocToken.PrivateIdentifier;
            break done10;
          }
        }
        if (start < text.length && text[start] >= ch("0") && text[start] <= ch("9")) {
          token = JSDocToken.Other;
        } else if (start < text.length && identifierEnd(text, start) > start) {
          token = JSDocToken.Identifier;
        } else {
          token = JSDocToken.Other;
        }
      }
    }
    const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([fullStart, start]);
    const from = ref.value[0];
    const end = ref.value[1];
    this.scanner = new JSDocScannerState(
      token,
      fullStart,
      start,
      start,
      pos,
      /* hasPrecedingLineBreak */ anyFrom(from, end, i => lineBreakLen(text, i) !== 0),
      /* isFromScan */ true,
    );
    return token;
  }

  /** `ResetPos` */
  resetPos(this: Pinned<Reader>, pos: usize): void {
    "use inline";
    this.scanner = this.scanner.withFullStart(pos);
    this.scanner = this.scanner.withStart(pos);
    this.scanner = this.scanner.withStaleStart(pos);
    this.scanner = this.scanner.withPos(pos);
    this.scanner = this.scanner.withIsFromScan(false);
  }

  /** `TokenText` */
  tokenText(this: Pinned<Reader>): Bytes {
    "use inline";
    const { start: from, pos: to } = this.scanner;
    return from <= to && to <= this.text.length ? cut(this.text, from, to) : NOTHING;
  }

  /** `TokenValue` of an identifier. */
  tokenValue(this: Pinned<Reader>): Cow<Bytes, Pinned<Buf>> {
    "use inline";
    return unescapedIdentifier(this.tokenText());
  }

  /** `mark` */
  mark(this: Pinned<Reader>): Pinned<Mark> {
    "use inline";
    const syntax = this.syntax;
    return new Mark(this.scanner, this.links.length, this.tags.length, syntax !== null ? syntax.mark() : 0);
  }

  /** `rewind` */
  rewind(this: Pinned<Reader>, state: Pinned<Mark>): void {
    "use inline";
    this.scanner = state.scanner;
    this.links.truncate(state.links);
    this.tags.truncate(state.tags);
    const syntax = this.syntax;
    if (syntax !== null) {
      syntax.rewind(state.syntax);
    }
  }

  /** Starts the tag whose `@` is at `at`. Returns the enclosing tag's `row`, for `close_row`. */
  openRow(this: Pinned<Reader>, at: usize): usize {
    const outer = this.row;
    this.row = this.tags.length;
    if (!this.collectsLinks && this.syntax === null)
      this.tags.push(
        new JsdocTag(
          at >>> 0,
          /* nameEnd */ ((at >>> 0) + 1) >>> 0,
          /* ty */ RANGE_NONE,
          /* name */ RANGE_NONE,
          /* text */ 0,
          /* end */ 0,
          this.depth,
        ),
      );
    return outer;
  }

  /** Ends the tag before the current token. */
  closeRow(this: Pinned<Reader>, outer: usize): void {
    "use inline";
    const at = this.row;
    if (at < this.tags.length) this.tags.room[at] = this.tags.room[at].withEnd(this.scanner.fullStart >>> 0);
    this.row = outer;
  }

  /** `parseOptional` */
  parseOptional(this: Pinned<Reader>, token: JSDocToken): boolean {
    "use inline";
    const isNext = this.scanner.token === token;
    if (isNext) this.nextToken();
    return isNext;
  }

  /** `parseExpected` */
  parseExpected(this: Pinned<Reader>, token: JSDocToken): boolean {
    const isNext = this.parseOptional(token);
    if (!isNext) this.errorAtToken(1005, [tokenToString(token)]);
    return isNext;
  }

  /** `parseOptionalJsdoc` */
  parseOptionalJsdoc(this: Pinned<Reader>, token: JSDocToken): boolean {
    "use inline";
    const isNext = this.scanner.token === token;
    if (isNext) this.nextTokenJsdoc();
    return isNext;
  }

  /**
   * `parseJSDocCommentWorker` for the comment that starts at `start`. Returns its tags if
   * there's a `syntax`.
   */
  parseJsdocCommentWorker(this: Pinned<Reader>, start: usize): Records<SyntaxTag> {
    // "initial indent is start+4 to account for leading `/** `". oxc_jsdoc has no margins.
    const flavor = this.flavor;
    let x: usize;
    if (flavor === Flavor.TypeScript) {
      const before = start <= this.text.length ? cut(this.text, 0, start) : NOTHING;
      const x2 = start + 4;
      const lastIndex = immutableLastIndexOfChar(before, 10);
      x = x2 - (lastIndex !== null ? lastIndex + 1 : 0);
    } else {
      x = 0;
    }
    let indent: usize = x;
    const tags = pinned(new Records<SyntaxTag>());
    let state = JSDocState.SawAsterisk;
    let backtickCount: i32 = 0;
    let inFencedCodeBlock: boolean = false;
    this.nextTokenJsdoc();
    while (this.parseOptionalJsdoc(JSDocToken.WhitespaceTrivia)) {}
    if (this.parseOptionalJsdoc(JSDocToken.NewLineTrivia)) {
      state = JSDocState.BeginningOfLine;
      indent = 0;
    }
    outer: for (;;) {
      // "Three or more consecutive backticks toggle the fenced code block state."
      if (this.scanner.token !== JSDocToken.Backtick && backtickCount > 0) {
        inFencedCodeBlock = inFencedCodeBlock !== backtickCount >= 3;
        backtickCount = 0;
      }
      const tokenLen = this.scanner.pos - this.scanner.start;
      const token = this.scanner.token;
      matched: {
        switch (token) {
          case JSDocToken.At:
            if (this.startsTag(inFencedCodeBlock)) {
              const tag = pinned(this.parseTag(tags.all(), indent));
              if (this.syntax !== null) tags.push(tag);
              state = JSDocState.BeginningOfLine;
              break matched;
            }
            break;
          case JSDocToken.NewLineTrivia:
            state = JSDocState.BeginningOfLine;
            indent = 0;
            break matched;
          case JSDocToken.Asterisk:
            if (state !== JSDocState.SawAsterisk) {
              // "Ignore the first asterisk on a line"
              state = JSDocState.SawAsterisk;
              indent += tokenLen;
              break matched;
            }
            state = JSDocState.SavingComments;
            indent += tokenLen;
            break matched;
          case JSDocToken.WhitespaceTrivia:
            indent += tokenLen;
            break matched;
          case JSDocToken.EndOfFile:
            break outer;
          case JSDocToken.Backtick:
            backtickCount = (backtickCount + 1) | 0;
            state = jsDocStateToggleBackticks(state);
            indent += tokenLen;
            break matched;
          case JSDocToken.OpenBrace:
            if (this.canStartLink(inFencedCodeBlock)) {
              state = JSDocState.SavingComments;
              if (!this.parseJsdocLink()) indent += tokenLen;
              break matched;
            }
            break;
          default:
            if (state !== JSDocState.SavingBackticks) state = jsDocStateSaving(inFencedCodeBlock);
            indent += tokenLen;
            break matched;
        }
        state = jsDocStateSaving(inFencedCodeBlock);
        indent += tokenLen;
      }
      if (jsDocStateIsSaving(state)) {
        this.nextJsdocCommentTextToken(state === JSDocState.SavingBackticks);
      } else {
        this.nextTokenJsdoc();
      }
    }
    return tags.moved();
  }

  /**
   * `isNextNonwhitespaceTokenEndOfFile`. True if only whitespace follows, which `skipWhitespace`
   * and `skipWhitespaceOrAsterisk` don't skip.
   */
  isAtTrailingWhitespace(this: Pinned<Reader>): boolean {
    "use inline";
    const state = this.scanner;
    let token = state.token;
    while (token === JSDocToken.WhitespaceTrivia || token === JSDocToken.NewLineTrivia) {
      token = this.nextTokenJsdoc();
    }
    this.scanner = state;
    return (token as JSDocToken) === JSDocToken.EndOfFile;
  }

  /** `skipWhitespace` */
  skipWhitespace(this: Pinned<Reader>): void {
    if (this.isAtTrailingWhitespace()) return;
    for (;;) {
      const token = this.scanner.token;
      if (!(token === JSDocToken.WhitespaceTrivia || token === JSDocToken.NewLineTrivia)) break;
      this.nextTokenJsdoc();
    }
  }

  /** `skipWhitespaceOrAsterisk`. Returns the length of the indentation after the last line break. */
  skipWhitespaceOrAsterisk(this: Pinned<Reader>): usize {
    if (this.isAtTrailingWhitespace()) return 0;
    let precedingLineBreak = this.scanner.hasPrecedingLineBreak;
    let seenLineBreak: boolean = false;
    let indent: usize = 0;
    for (;;) {
      const token = this.scanner.token;
      matched: {
        switch (token) {
          case JSDocToken.Asterisk:
            if (precedingLineBreak) {
              precedingLineBreak = false;
              indent++;
              break matched;
            }
            break;
          case JSDocToken.WhitespaceTrivia:
            indent += this.scanner.pos - this.scanner.start;
            break matched;
          case JSDocToken.NewLineTrivia:
            precedingLineBreak = true;
            seenLineBreak = true;
            indent = 0;
            break matched;
        }
        break;
      }
      this.nextTokenJsdoc();
    }
    if (seenLineBreak) return indent;
    return 0;
  }

  /** `parseTag`. `previous` has the comment's earlier tags. */
  parseTag(this: Pinned<Reader>, previous: Lasting<SyntaxTag[]>, margin: usize): SyntaxTag {
    const start = this.scanner.start;
    const outer = this.openRow(start);
    if (this.flavor === Flavor.Oxc) {
      this.parseOxcTag(start);
      this.closeRow(outer);
      return this.finishTag({ kind: TagKindTag.Other }, start, Name.missing(((start >>> 0) + 1) >>> 0));
    }
    this.nextTokenJsdoc();
    const tagName = this.parseTagName();
    const indentText = this.skipWhitespaceOrAsterisk();
    const name = cowDeref_U8s(tagName.text);
    const kind =
      isText(name, "arg") || isText(name, "argument") || isText(name, "param")
        ? this.parseParameterOrPropertyTag(start, PARAMETER, margin, null)
        : isText(name, "typedef")
          ? this.parseTypedefTag(start, margin, indentText)
          : isText(name, "callback")
            ? this.parseCallbackTag(start, margin, indentText)
            : isText(name, "overload")
              ? this.parseOverloadTag(start, margin, indentText)
              : this.syntax === null
                ? this.parseTagWithoutChildren(start, name, margin, indentText)
                : isText(name, "implements")
                  ? this.parseImplementsTag(start, margin, indentText)
                  : isText(name, "augments") || isText(name, "extends")
                    ? this.parseAugmentsTag(start, tagName, margin, indentText)
                    : isText(name, "public")
                      ? this.parseSimpleTag(start, FLAGS_PUBLIC, margin, indentText)
                      : isText(name, "private")
                        ? this.parseSimpleTag(start, FLAGS_PRIVATE, margin, indentText)
                        : isText(name, "protected")
                          ? this.parseSimpleTag(start, FLAGS_PROTECTED, margin, indentText)
                          : isText(name, "readonly")
                            ? this.parseSimpleTag(start, FLAGS_READONLY, margin, indentText)
                            : isText(name, "override")
                              ? this.parseSimpleTag(start, FLAGS_OVERRIDE, margin, indentText)
                              : isText(name, "this")
                                ? this.parseThisTag(start, margin, indentText)
                                : isText(name, "return") || isText(name, "returns")
                                  ? this.parseReturnTag(previous, start, tagName, margin, indentText)
                                  : isText(name, "template")
                                    ? this.parseTemplateTag(start, margin, indentText)
                                    : isText(name, "type")
                                      ? this.parseTypeTag(previous, start, tagName, margin, indentText)
                                      : isText(name, "satisfies")
                                        ? this.parseSatisfiesTag(start, margin, indentText)
                                        : isText(name, "exception") || isText(name, "throws")
                                          ? this.parseThrowsTag(start, margin, indentText)
                                          : isText(name, "import")
                                            ? this.parseImportTag(start, margin, indentText)
                                            : this.parseUnknownTag(start, margin, indentText);
    const tag = pinned(this.finishTag(kind, start, tagName));
    this.closeRow(outer);
    return tag.moved();
  }

  /** `finishNode` for the tag whose `@` is at `start`. The tag ends before the current token. */
  finishTag(this: Pinned<Reader>, kind: TagKind, start: usize, tagName: Name): SyntaxTag {
    "use inline";
    return new SyntaxTag(kind, /* pos */ start >>> 0, /* namePos */ tagName.start, /* end */ this.scanner.fullStart >>> 0);
  }

  /**
   * oxc_jsdoc's `parse_jsdoc_tag` for the tag whose `@` is at `at`, plus what its
   * `type_name_comment` finds in the tag.
   */
  parseOxcTag(this: Pinned<Reader>, at: usize): void {
    const text = this.text;
    const x = findTokenRange(at <= text.length && text.length <= text.length ? cut(text, at) : NOTHING);
    const nameEnd = at + (x !== null ? x[1] : 1);
    this.resetPos(nameEnd);
    this.nextTokenJsdoc();
    this.parseTagComments(0, null);
    const end = this.scanner.fullStart;
    const found = findTypeRange(nameEnd <= end && end <= text.length ? cut(text, nameEnd, end) : NOTHING);
    const ty = found !== null ? Range.new((nameEnd + found[0]) >>> 0, (nameEnd + found[1]) >>> 0) : RANGE_NONE;
    const afterType = ty.isSome() ? ty.end : nameEnd;
    const found2 = findTypeNameRange(afterType <= end && end <= text.length ? cut(text, afterType, end) : NOTHING);
    const name = found2 !== null ? Range.new((afterType + found2[0]) >>> 0, (afterType + found2[1]) >>> 0) : RANGE_NONE;
    const nameText = name.start <= name.end && name.end <= text.length ? cut(text, name.start, name.end) : NOTHING;
    immutableIndexOfChar(nameText, ch("="));
    const at2 = this.row;
    if (at2 < this.tags.length) {
      this.tags.room[at2] = this.tags.room[at2].withNameEnd(nameEnd >>> 0);
      this.tags.room[at2] = this.tags.room[at2].withTy(ty);
      this.tags.room[at2] = this.tags.room[at2].withName(name);
      this.tags.room[at2] = this.tags.room[at2].withText(name.isSome() ? name.end : afterType >>> 0);
    }
  }

  /** Parses a tag's name, after its `@`. */
  parseTagName(this: Pinned<Reader>): Name {
    if (this.scanner.token === JSDocToken.Identifier) {
      const at = this.row;
      if (at < this.tags.length) this.tags.room[at] = this.tags.room[at].withNameEnd(this.scanner.pos >>> 0);
    }
    return this.parseJsdocIdentifierName(1003);
  }

  /**
   * Without `syntax`, this replaces the parsers of the tags that can't have nested tags. Of
   * their syntax, only a type in braces right after the name is skipped. The rest is read as the
   * comment.
   */
  parseTagWithoutChildren(this: Pinned<Reader>, start: usize, tagName: Bytes, margin: usize, indentText: usize): TagKind {
    if (this.scanner.token === JSDocToken.OpenBrace && jsdocTagTakesBrace(tagName)) this.parseJsdocTypeExpression(false);
    return this.parseUnknownTag(start, margin, indentText);
  }

  /** `parseUnknownTag` */
  parseUnknownTag(this: Pinned<Reader>, start: usize, indent: usize, indentText: usize): TagKind {
    "use inline";
    this.parseTrailingTagComments(start, this.scanner.fullStart, indent, indentText);
    return { kind: TagKindTag.Other };
  }

  /** `parseSimpleTag` for a tag that represents `modifier`. */
  parseSimpleTag(this: Pinned<Reader>, start: usize, modifier: Flags, margin: usize, indentText: usize): TagKind {
    "use inline";
    this.parseTrailingTagComments(start, this.scanner.fullStart, margin, indentText);
    return { kind: TagKindTag.Modifier, value: modifier };
  }

  /**
   * `parseJSDocIdentifierName`. A missing name is empty, and `code` is the error reported for
   * it.
   */
  parseJsdocIdentifierName(this: Pinned<Reader>, code: u32 | null): Name {
    // `tokenIsIdentifierOrKeyword` is true for it. In the rows it isn't a name.
    const token = this.scanner.token;
    const isName = token === JSDocToken.Identifier || (token === JSDocToken.PrivateIdentifier && this.syntax !== null);
    if (!isName) {
      if (code !== null) this.errorAtToken(code, []);
      return Name.missing(this.scanner.fullStart >>> 0);
    }
    const name = new Name(this.scanner.start >>> 0, this.scanner.pos >>> 0, this.tokenValue());
    this.nextTokenJsdoc();
    return name;
  }

  /** `parseJSDocEntityName`. `code` applies to the first name, see `parse_jsdoc_identifier_name`. */
  parseJsdocEntityName(this: Pinned<Reader>, code: u32 | null): Vec<Name> {
    const entity = pinned(new Vec<Name>());
    for (;;) {
      entity.push(this.parseJsdocIdentifierName(code));
      // "Note that y[] is accepted as an entity name"
      if (this.parseOptional(JSDocToken.OpenBracket)) this.parseExpected(JSDocToken.CloseBracket);
      if (!this.parseOptional(JSDocToken.Dot)) return entity.moved();
      code = 1003;
    }
  }

  /** `parseJSDocType`. Without `syntax` it returns no type and skips nothing. */
  parseJsdocType(this: Pinned<Reader>): TypeExpr {
    const entry = this.scanner;
    const syntax = this.syntax;
    if (syntax !== null) {
      const [ty, scanner]: [TypeExpr, JSDocScannerState] = syntax.parseJsdocType(entry);
      this.scanner = scanner;
      return ty;
    }
    return new TypeExpr(entry, entry.start >>> 0, 0);
  }

  /** `parseJSDocTypeExpression`. Without `syntax` it's only called at a `{`. */
  parseJsdocTypeExpression(this: Pinned<Reader>, mayOmitBraces: boolean): TypeExpr {
    if (this.syntax === null) return this.skipJsdocTypeExpression();
    const hasBrace = mayOmitBraces ? this.parseOptional(JSDocToken.OpenBrace) : this.parseExpected(JSDocToken.OpenBrace);
    const ty = this.parseJsdocType();
    // `parseExpectedJSDoc`
    if (hasBrace && !this.parseOptionalJsdoc(JSDocToken.CloseBrace)) this.errorAtToken(1005, [letters("}")]);
    return ty;
  }

  /**
   * `parseJSDocTypeExpression` at a `{`. The type is skipped, not parsed, so its shape is
   * `OBJECT_OR_OBJECT_ARRAY` or empty.
   */
  skipJsdocTypeExpression(this: Pinned<Reader>): TypeExpr {
    const entry = this.scanner;
    const { start: open, pos: inside } = entry;
    // No type starts with `@`, and `parseTagComments` ends at it because it starts a tag.
    const end =
      inside < this.text.length && this.text[inside] === ch("@")
        ? inside
        : Math.min(closingBracketAfter(this.text, inside) + 1, this.text.length);
    this.resetPos(end);
    this.nextTokenJsdoc();
    if (end > inside) {
      const at = this.row;
      if (at < this.tags.length && this.tags.room[at].ty.isNone())
        this.tags.room[at] = this.tags.room[at].withTy(Range.new(open >>> 0, end >>> 0));
    }
    const typeText = cut(this.text, inside, end);
    return new TypeExpr(entry, inside >>> 0, isObjectOrObjectArrayTypeReference(typeText) ? TYPE_SHAPE_OBJECT_OR_OBJECT_ARRAY : 0);
  }

  /** `tryParseTypeExpression` */
  tryParseTypeExpression(this: Pinned<Reader>): TypeExpr | null {
    "use inline";
    this.skipWhitespaceOrAsterisk();
    return this.scanner.token === JSDocToken.OpenBrace ? this.parseJsdocTypeExpression(false) : null;
  }

  /** `parseBracketNameInPropertyAndParamTag` */
  parseBracketNameInPropertyAndParamTag(this: Pinned<Reader>, target: u8): [Pinned<Vec<Name>>, boolean] {
    const open = this.scanner.start;
    const isBracketed = this.parseOptionalJsdoc(JSDocToken.OpenBracket);
    if (isBracketed) this.skipWhitespace();
    const isBackquoted = this.parseOptionalJsdoc(JSDocToken.Backtick);
    const name = pinned(this.parseJsdocEntityName(target === PARAMETER ? null : 1003));
    if (isBackquoted) this.parseExpected(JSDocToken.Backtick);
    if (isBracketed) {
      this.skipWhitespace();
      // "May have an optional default, e.g. '[foo = 42]'"
      if (this.scanner.token === JSDocToken.Equals) this.parseDefaultValue(open);
      this.parseExpected(JSDocToken.CloseBracket);
    }
    this.setNameFrom(open);
    return [name, isBracketed];
  }

  /**
   * `parseExpression` after the current token, the `=` in the brackets that start at `open`.
   * Without `syntax` the expression is skipped.
   */
  parseDefaultValue(this: Pinned<Reader>, open: usize): void {
    if (this.syntax !== null) this.nextToken();
    const syntax = this.syntax;
    if (syntax !== null) {
      this.scanner = syntax.parseExpression(this.scanner);
      return;
    }
    const after = endOfBrackets(this.text, open);
    const close = after !== null ? after - 1 : this.text.length;
    this.resetPos(close);
    this.nextToken();
  }

  /** Sets `Tag::name` to the range from `start` to the current token. */
  setNameFrom(this: Pinned<Reader>, start: usize): void {
    if (this.scanner.fullStart > start) {
      const at = this.row;
      if (at < this.tags.length) {
        this.tags.room[at] = this.tags.room[at].withName(Range.new(start >>> 0, this.scanner.fullStart >>> 0));
      }
    }
  }

  /** `parseParameterOrPropertyTag`. For `parent`, see `parse_child_parameter_or_property_tag`. */
  parseParameterOrPropertyTag(this: Pinned<Reader>, start: usize, target: u8, indent: usize, parent: Lasting<Name[]> | null): TagKind {
    let typeExpression = this.tryParseTypeExpression();
    let isNameFirst = typeExpression === null;
    this.skipWhitespaceOrAsterisk();
    const [name, isBracketed]: [Pinned<Vec<Name>>, boolean] = this.parseBracketNameInPropertyAndParamTag(target);
    let ty: TagType = { kind: TagTypeKind.None };
    let comment = NOTHING;
    // Otherwise the caller rewinds. jsdoc.go keeps reading, and tries each following tag as a
    // child of this one.
    if (parent === null || isPropertyOf(name.all(), parent)) {
      const indentText = this.skipWhitespaceOrAsterisk();
      if (isNameFirst) {
        const state = this.scanner;
        const isAtLink = this.parseJsdocLinkPrefix();
        this.scanner = state;
        if (!isAtLink) typeExpression = this.tryParseTypeExpression();
      }
      this.parseTrailingTagComments(start, this.scanner.fullStart, indent, indentText);
      comment = this.commentOfNestedTag();
      const literal = this.parseNestedTypeLiteral(typeExpression, name.all(), target, indent);
      let tagType: TagType;
      if (literal !== null) {
        isNameFirst = true;
        tagType = literal;
      } else {
        tagType = typeExpression !== null ? { kind: TagTypeKind.Expr, value: typeExpression } : { kind: TagTypeKind.None };
      }
      ty = tagType;
    }
    const property = pinned(new Property(name.moved(), isBracketed, isNameFirst, ty, comment));
    if (target === PROPERTY) {
      return { kind: TagKindTag.Property, value: property };
    }
    return { kind: TagKindTag.Param, value: property };
  }

  /**
   * Returns what `parse_tag_comments` collected, after `removeLeadingNewlines` and
   * `removeTrailingWhitespace`.
   */
  commentOfNestedTag(this: Pinned<Reader>): Bytes {
    if (!this.savesCommentText) return NOTHING;
    const text = trimAsciiEnd(this.commentText.bytes());
    let count = 0;
    for (const item of text) {
      if (!(item === 13 || item === 10)) break;
      count++;
    }
    return kept(count <= text.length ? cut(text, count) : NOTHING);
  }

  /** `parseNestedTypeLiteral` */
  parseNestedTypeLiteral(
    this: Pinned<Reader>,
    typeExpression: TypeExpr | null,
    name: Lasting<Name[]>,
    target: u8,
    indent: usize,
  ): TagType | null {
    if (!(typeExpression !== null && isObjectOrObjectArray(typeExpression))) return null;
    const pos = this.scanner.fullStart >>> 0;
    const properties = pinned(new Records<SyntaxTag>());
    for (;;) {
      const child = this.parseChildParameterOrPropertyTag(target, indent, name);
      if (child === null) break;
      const kind = child.kind;
      if ((kind.kind === TagKindTag.Param || kind.kind === TagKindTag.Property) && this.syntax !== null) {
        properties.push(child);
      } else if (kind.kind === TagKindTag.Template) {
        this.reportMisplacedTemplateTag(child.namePos);
      }
    }
    if (properties.length === 0) return null;
    return { kind: TagTypeKind.Literal, properties, isArray: isArrayType(typeExpression), pos };
  }

  /** `parseReturnTag` */
  parseReturnTag(
    this: Pinned<Reader>,
    previous: Lasting<SyntaxTag[]>,
    start: usize,
    tagName: Name,
    indent: usize,
    indentText: usize,
  ): TagKind {
    if (
      previous.some(x => {
        return x.kind.kind === TagKindTag.Return;
      })
    ) {
      this.reportTagAlreadySpecified(tagName);
    }
    const typeExpression = this.tryParseTypeExpression();
    this.parseTrailingTagComments(start, this.scanner.fullStart, indent, indentText);
    return { kind: TagKindTag.Return, value: typeExpression };
  }

  /**
   * `parseTypeTag`. Without an `indent` the tag is in a `@typedef`, and the comment after it
   * isn't read.
   */
  parseTypeTag(
    this: Pinned<Reader>,
    previous: Lasting<SyntaxTag[]>,
    start: usize,
    tagName: Name,
    indent: usize | null,
    indentText: usize,
  ): TagKind {
    if (
      previous.some(x => {
        return x.kind.kind === TagKindTag.Type;
      })
    ) {
      this.reportTagAlreadySpecified(tagName);
    }
    const typeExpression = this.parseJsdocTypeExpression(true);
    if (indent !== null) this.parseTrailingTagComments(start, this.scanner.fullStart, indent, indentText);
    return { kind: TagKindTag.Type, value: typeExpression };
  }

  /** `parseImplementsTag` */
  parseImplementsTag(this: Pinned<Reader>, start: usize, margin: usize, indentText: usize): TagKind {
    const className = pinned(this.parseExpressionWithTypeArgumentsForAugments());
    this.parseTrailingTagComments(start, this.scanner.fullStart, margin, indentText);
    return { kind: TagKindTag.Implements, value: className };
  }

  /** `parseAugmentsTag` */
  parseAugmentsTag(this: Pinned<Reader>, start: usize, tagName: Name, margin: usize, indentText: usize): TagKind {
    const className = pinned(this.parseExpressionWithTypeArgumentsForAugments());
    this.parseTrailingTagComments(start, this.scanner.fullStart, margin, indentText);
    const text = tagName.text;
    const cow: Cow<Bytes, Pinned<Buf>> = text.kind === CowKind.Borrowed
      ? { kind: CowKind.Borrowed, value: text.value }
      : { kind: CowKind.Owned, value: pinned(Buf.of(text.value.bytes())) };
    return { kind: TagKindTag.Augments, first: className, second: cow };
  }

  /** `parseSatisfiesTag` */
  parseSatisfiesTag(this: Pinned<Reader>, start: usize, margin: usize, indentText: usize): TagKind {
    const typeExpression = this.parseJsdocTypeExpression(false);
    this.parseTrailingTagComments(start, this.scanner.fullStart, margin, indentText);
    return { kind: TagKindTag.Satisfies, value: typeExpression };
  }

  /** `parseThrowsTag` */
  parseThrowsTag(this: Pinned<Reader>, start: usize, margin: usize, indentText: usize): TagKind {
    this.tryParseTypeExpression();
    return this.parseUnknownTag(start, margin, indentText);
  }

  /** `parseImportTag` */
  parseImportTag(this: Pinned<Reader>, start: usize, margin: usize, indentText: usize): TagKind {
    const at = this.scanner;
    let kind: TagKind = { kind: TagKindTag.Other };
    const syntax = this.syntax;
    if (syntax !== null) {
      const [import_, scanner]: [Import, JSDocScannerState] = syntax.parseImportTag(at);
      this.scanner = scanner;
      kind = { kind: TagKindTag.Import, value: import_ } as TagKind;
    }
    this.parseTrailingTagComments(start, this.scanner.fullStart, margin, indentText);
    return kind;
  }

  /** `parseExpressionWithTypeArgumentsForAugments` */
  parseExpressionWithTypeArgumentsForAugments(this: Pinned<Reader>): ClassName {
    const usedBrace = this.parseOptional(JSDocToken.OpenBrace);
    const name = pinned(vecOf([this.parseJsdocIdentifierName(1003)]));
    // `parsePropertyAccessEntityNameExpression`
    while (this.parseOptional(JSDocToken.Dot)) {
      name.push(this.parseJsdocIdentifierName(1003));
    }
    const typeArgs = this.parseTypeArguments();
    const end = this.scanner.start >>> 0;
    if (usedBrace) {
      this.skipWhitespace();
      this.parseExpected(JSDocToken.CloseBrace);
    }
    return new ClassName(name.moved(), typeArgs, end);
  }

  /** `parseTypeArguments`, with `SetSkipJSDocLeadingAsterisks`. */
  parseTypeArguments(this: Pinned<Reader>): JSDocScannerState | null {
    const at = this.scanner;
    const syntax = this.syntax;
    if (syntax === null) return null;
    const [typeArguments2, scanner] = syntax.parseTypeArguments(at);
    this.scanner = scanner;
    return typeArguments2;
  }

  /** `parseThisTag` */
  parseThisTag(this: Pinned<Reader>, start: usize, margin: usize, indentText: usize): TagKind {
    const typeExpression = this.parseJsdocTypeExpression(true);
    this.skipWhitespace();
    this.parseTrailingTagComments(start, this.scanner.fullStart, margin, indentText);
    return { kind: TagKindTag.This, value: typeExpression };
  }

  /** `parseJSDocTypeNameWithNamespace`, or a missing name. */
  parseJsdocTypeNameWithNamespace(this: Pinned<Reader>): DeclaredName {
    const start = this.scanner.start;
    const namespaces = pinned(new Vec<Name>());
    let name = this.parseJsdocIdentifierName(1003);
    while (!name.isMissing() && this.parseOptionalJsdoc(JSDocToken.Dot)) {
      // `getInnermostNameOfJSDocNamespace`: after a trailing dot, the name is the namespace's
      // name again.
      namespaces.push(name.clone());
      if (this.scanner.token !== JSDocToken.Identifier) break;
      name = this.parseJsdocIdentifierName(null);
    }
    this.setNameFrom(start);
    return new DeclaredName(namespaces, name);
  }

  /** `parseTypedefTag` */
  parseTypedefTag(this: Pinned<Reader>, start: usize, indent: usize, indentText: usize): TagKind {
    const typeExpression = this.tryParseTypeExpression();
    this.skipWhitespaceOrAsterisk();
    const name = this.parseJsdocTypeNameWithNamespace();
    // `fullName.End()`
    let end: usize = this.scanner.fullStart;
    this.skipWhitespace();
    const hasComment = this.parseTagComments(indent, null);
    let ty: TagType = typeExpression !== null ? { kind: TagTypeKind.Expr, value: typeExpression } : { kind: TagTypeKind.None };
    if (typeExpression === null || isObjectOrObjectArray(typeExpression)) {
      let hasChildren: boolean = false;
      // Its type, and `typeExpression.End()`.
      let childTypeTag: [TypeExpr, usize] | null = null;
      const properties = pinned(new Records<SyntaxTag>());
      for (;;) {
        const child = this.parseChildParameterOrPropertyTag(PROPERTY, indent, null);
        if (child === null) break;
        hasChildren = true;
        const kind = child.kind;
        switch (kind.kind) {
          case TagKindTag.Template:
            this.reportMisplacedTemplateTag(child.namePos);
            continue;
          case TagKindTag.Type: {
            const typeExpr = kind.value;
            if (childTypeTag === null) {
              childTypeTag = [typeExpr, child.end];
              continue;
            }
            this.errorAtToken(8033, []);
            continue;
          }
        }
        if (this.syntax !== null) {
          properties.push(child);
          continue;
        }
      }
      if (hasChildren) {
        let lhs: TagType;
        let lhs2: usize;
        done3: {
          if (childTypeTag !== null) {
            const [typeExpr2, end] = childTypeTag;
            if (!isObjectOrObjectArray(typeExpr2)) {
              lhs = { kind: TagTypeKind.Expr, value: typeExpr2 };
              lhs2 = end;
              break done3;
            }
          }
          const pos = properties.length > 0 ? properties.room[0].pos : start >>> 0;
          const isArray = isArrayType(typeExpression);
          const literal: TagType = { kind: TagTypeKind.Literal, properties, isArray, pos };
          lhs = literal;
          lhs2 = this.scanner.fullStart;
        }
        ty = lhs;
        end = lhs2;
      }
    }
    if (!hasComment) this.parseTrailingTagComments(start, end, indent, indentText);
    return { kind: TagKindTag.Typedef, value: new Typedef(name, ty) };
  }

  /** `parseJSDocSignature`, `parseCallbackTagParameters` */
  parseJsdocSignature(this: Pinned<Reader>, start: usize, indent: usize): Signature {
    const params = pinned(new Records<SyntaxTag>());
    for (;;) {
      const child = this.parseChildParameterOrPropertyTag(CALLBACK_PARAMETER, indent, null);
      if (child === null) break;
      if (child.kind.kind === TagKindTag.Template) {
        this.reportMisplacedTemplateTag(child.namePos);
      } else if (this.syntax !== null) {
        params.push(child);
      }
    }
    const state = this.mark();
    const outer = this.nestedTag;
    this.nestedTag = this.scanner.start;
    const depth = this.depth;
    this.depth = saturatingAddU8(depth, 1);
    let ret: TypeExpr | null = null;
    if (this.parseOptionalJsdoc(JSDocToken.At) && this.scanner.token === JSDocToken.At && this.isAtReturnTag()) {
      const kind = pinned(this.parseTag([], indent)).kind;
      if (kind.kind === TagKindTag.Return) {
        ret = kind.value;
      }
    } else {
      this.rewind(state);
    }
    this.depth = depth;
    this.nestedTag = outer;
    return new Signature(params.moved(), ret, start >>> 0);
  }

  /**
   * True if the current token, an `@`, starts a `JSDocReturnTag`. jsdoc.go reads the tag,
   * whatever it is, and rewinds if it's a different one, so in a run of `@overload` tags each
   * one reads all the tags after it.
   */
  isAtReturnTag(this: Pinned<Reader>): boolean {
    const state = this.scanner;
    const isReturn =
      this.nextTokenJsdoc() === JSDocToken.Identifier &&
      holdsFor(cowDeref_U8s(this.tokenValue()), it => isText(it, "return") || isText(it, "returns"));
    this.scanner = state;
    return isReturn;
  }

  /** `parseCallbackTag` */
  parseCallbackTag(this: Pinned<Reader>, start: usize, indent: usize, indentText: usize): TagKind {
    const name = this.parseJsdocTypeNameWithNamespace();
    this.skipWhitespace();
    const hasComment = this.parseTagComments(indent, null);
    const signature = pinned(this.parseJsdocSignature(this.scanner.fullStart, indent));
    if (!hasComment) this.parseTrailingTagComments(start, this.scanner.fullStart, indent, indentText);
    return { kind: TagKindTag.Callback, value: new Callback(name, signature) };
  }

  /** `parseOverloadTag` */
  parseOverloadTag(this: Pinned<Reader>, start: usize, indent: usize, indentText: usize): TagKind {
    this.skipWhitespace();
    const hasComment = this.parseTagComments(indent, null);
    const signature = pinned(this.parseJsdocSignature(start, indent));
    if (!hasComment) this.parseTrailingTagComments(start, this.scanner.fullStart, indent, indentText);
    return { kind: TagKindTag.Overload, value: signature };
  }

  /**
   * `parseChildParameterOrPropertyTag`, plus its callers' `rewind` if there's no child tag.
   * `name` is the name of the tag that a `@param` or `@property` has to name a property of.
   */
  parseChildParameterOrPropertyTag(
    this: Pinned<Reader>,
    target: u8,
    indent: usize,
    name: Lasting<Name[]> | null,
  ): Pinned<SyntaxTag> | null {
    const state = this.mark();
    const from = this.scanner.pos;
    let canParseTag: boolean = true;
    let seenAsterisk: boolean = false;
    let child: Pinned<SyntaxTag> | null;
    outer: for (;;) {
      const token = this.nextTokenJsdoc();
      switch (token) {
        case JSDocToken.At:
          if (canParseTag && this.canFollowJsdocAt()) {
            this.noteChildSearch(from);
            child = this.tryParseChildTag(target, indent, name);
            break outer;
          }
          seenAsterisk = false;
          break;
        case JSDocToken.NewLineTrivia:
          canParseTag = true;
          seenAsterisk = false;
          break;
        case JSDocToken.Asterisk:
          canParseTag &&= !seenAsterisk;
          seenAsterisk = true;
          break;
        case JSDocToken.Identifier:
          canParseTag = false;
          break;
        case JSDocToken.EndOfFile:
          this.noteChildSearch(from);
          child = null;
          break outer;
      }
      // Nothing matters before the next line, and from there on this search is the same as
      // the cached one.
      if ((token as JSDocToken) === JSDocToken.NewLineTrivia || !canParseTag) {
        const childSearch = this.childSearch;
        if (childSearch !== null) {
          const [searchedFrom, found] = childSearch;
          if (searchedFrom <= from && this.scanner.pos <= found) {
            this.resetPos(found);
            canParseTag = true;
            seenAsterisk = false;
          }
        }
      }
    }
    let child2: Pinned<SyntaxTag> | null;
    if (child !== null) {
      const kind = child.kind;
      child2 =
        !((kind.kind === TagKindTag.Param || kind.kind === TagKindTag.Property) && name !== null) ||
        isPropertyOf(kind.value.name.all(), name)
          ? child
          : null;
    } else {
      child2 = null;
    }
    if (child2 === null) this.rewind(state);
    return child2;
  }

  /**
   * Records that the search from `from` ends at the current token. The search that got further
   * is the one cached.
   */
  noteChildSearch(this: Pinned<Reader>, from: usize): void {
    "use inline";
    const found = this.scanner.start;
    const childSearch = this.childSearch;
    if (childSearch === null || childSearch[1] < found) {
      this.childSearch = [from, found];
    }
  }

  /** `tryParseChildTag`. For `name`, see `parse_child_parameter_or_property_tag`. */
  tryParseChildTag(this: Pinned<Reader>, target: u8, indent: usize, name: Lasting<Name[]> | null): Pinned<SyntaxTag> | null {
    if (this.isTooDeep()) return null;
    const start = this.scanner.fullStart;
    const depth = this.depth;
    this.depth = saturatingAddU8(depth, 1);
    const outerRow = this.openRow(start);
    this.nextTokenJsdoc();
    const tagName = this.parseTagName();
    const indentText = this.skipWhitespaceOrAsterisk();
    const x = cowDeref_U8s(tagName.text);
    const tagTarget =
      isText(x, "prop") || isText(x, "property")
        ? PROPERTY
        : isText(x, "arg") || isText(x, "argument") || isText(x, "param")
          ? PARAMETER | CALLBACK_PARAMETER
          : 0;
    const outer = this.nestedTag;
    this.nestedTag = start;
    const hasSyntax = this.syntax !== null;
    const word = cowDeref_U8s(tagName.text);
    let kind: TagKind | null;
    if (isText(word, "type") && target === PROPERTY && hasSyntax) {
      // `parseTypeTag` without an indent leaves the comment to the `@typedef`.
      kind = this.parseTypeTag([], start, tagName, null, 0);
    } else if (isText(word, "type") && target === PROPERTY) {
      // Its type counts if it's in braces.
      const typeExpression = this.tryParseTypeExpression();
      kind = typeExpression !== null ? { kind: TagKindTag.Type, value: typeExpression } : { kind: TagKindTag.Other };
    } else if (isText(word, "template") && hasSyntax) {
      kind = this.parseTemplateTag(start, indent, indentText);
    } else if (isText(word, "this") && hasSyntax) {
      kind = this.parseThisTag(start, indent, indentText);
    } else if (isText(word, "template") || isText(word, "this")) {
      kind = this.parseTagWithoutChildren(start, word, indent, indentText);
    } else if ((target & tagTarget) !== 0) {
      const saved = this.savesCommentText;
      this.savesCommentText = hasSyntax;
      const kind2 = this.parseParameterOrPropertyTag(start, target, indent, name);
      this.savesCommentText = saved;
      kind = kind2;
    } else {
      kind = null;
    }
    this.nestedTag = outer;
    const child: Pinned<SyntaxTag> | null = kind !== null ? this.finishTag(kind, start, tagName) : null;
    this.closeRow(outerRow);
    this.depth = depth;
    return child;
  }

  /** `parseTemplateTagTypeParameter` */
  parseTemplateTagTypeParameter(this: Pinned<Reader>): Pinned<TypeParameter> | null {
    const pos = this.scanner.start >>> 0;
    const isBracketed = this.parseOptionalJsdoc(JSDocToken.OpenBracket);
    if (isBracketed) this.skipWhitespace();
    const modifiers = pinned(new Vec<[u32, u32]>());
    if (this.scanner.token === JSDocToken.Identifier) {
      const syntax = this.syntax;
      if (syntax !== null) this.scanner = syntax.parseModifiers(this.scanner, modifiers);
    }
    const name = this.parseJsdocIdentifierName(1069);
    let default_: TypeExpr | null = null;
    if (isBracketed) {
      this.skipWhitespace();
      this.parseExpected(JSDocToken.Equals);
      default_ = this.parseJsdocType();
      this.parseExpected(JSDocToken.CloseBracket);
    }
    return !name.isMissing() ? new TypeParameter(pos, name, modifiers.moved(), default_, /* end */ this.scanner.fullStart >>> 0) : null;
  }

  /** `parseTemplateTagTypeParameters` */
  parseTemplateTagTypeParameters(this: Pinned<Reader>): Records<TypeParameter> {
    const typeParameters = pinned(new Records<TypeParameter>());
    for (;;) {
      this.skipWhitespace();
      const templateTagTypeParameter = this.parseTemplateTagTypeParameter();
      if (templateTagTypeParameter !== null) typeParameters.push(templateTagTypeParameter);
      this.skipWhitespaceOrAsterisk();
      if (!this.parseOptionalJsdoc(JSDocToken.Comma)) return typeParameters.moved();
    }
  }

  /** `parseTemplateTag` */
  parseTemplateTag(this: Pinned<Reader>, start: usize, indent: usize, indentText: usize): TagKind {
    const constraint = this.scanner.token === JSDocToken.OpenBrace ? this.parseJsdocTypeExpression(false) : null;
    const params = pinned(this.parseTemplateTagTypeParameters());
    this.parseTrailingTagComments(start, this.scanner.fullStart, indent, indentText);
    return { kind: TagKindTag.Template, value: new Template(constraint, params.moved()) };
  }

  /**
   * `parseTrailingTagComments` for the tag that starts at `start`. `indent_text` is that text's
   * length.
   */
  parseTrailingTagComments(this: Pinned<Reader>, start: usize, end: usize, margin: usize, indentText: usize): void {
    "use inline";
    if (indentText === 0) margin += Math.max(end - start, 0);
    this.parseTagComments(margin, Math.max(indentText - margin, 0));
  }

  /**
   * `parseTagComments`. `initial_margin` is that text's length. Returns whether there's a
   * comment.
   */
  parseTagComments(this: Pinned<Reader>, indent: usize, initialMargin: usize | null): boolean {
    let state: JSDocState = initialMargin !== null ? JSDocState.SawAsterisk : JSDocState.BeginningOfLine;
    let backtickCount: i32 = 0;
    let inFencedCodeBlock: boolean = false;
    let margin: usize | null = null;
    let hasComment: boolean = false;
    this.commentText.length = 0;
    const at = this.row;
    if (at < this.tags.length) this.tags.room[at] = this.tags.room[at].withText(this.scanner.fullStart >>> 0);
    if (initialMargin !== null && initialMargin >= 1) {
      margin = indent;
      indent += initialMargin;
      const before = this.scanner.fullStart;
      this.saveCommentText(Math.max(before - initialMargin, 0), before);
    }
    outer: for (;;) {
      if (this.scanner.token !== JSDocToken.Backtick && backtickCount > 0) {
        inFencedCodeBlock = inFencedCodeBlock !== backtickCount >= 3;
        backtickCount = 0;
      }
      const tokenLen = this.scanner.pos - this.scanner.start;
      // `pushComment`
      let isPushed: boolean = true;
      const token = this.scanner.token;
      matched: {
        switch (token) {
          case JSDocToken.NewLineTrivia:
            state = JSDocState.BeginningOfLine;
            indent = 0;
            isPushed = false;
            this.saveCommentText(this.scanner.start, this.scanner.pos);
            break matched;
          case JSDocToken.At:
            if (this.startsTag(inFencedCodeBlock)) {
              this.resetPos(this.scanner.pos - 1);
              break outer;
            }
            state = jsDocStateSaving(inFencedCodeBlock);
            break matched;
          case JSDocToken.EndOfFile:
            break outer;
          case JSDocToken.WhitespaceTrivia: {
            // "if the whitespace crosses the margin, take only the whitespace that passes
            // the margin"
            if (margin !== null && indent + tokenLen > margin) {
              state = jsDocStateSaving(inFencedCodeBlock);
              const pastMargin = this.scanner.start + Math.max(margin - indent, 0);
              this.saveCommentText(pastMargin, this.scanner.pos);
            }
            indent += tokenLen;
            isPushed = false;
            break matched;
          }
          case JSDocToken.OpenBrace:
            if (this.canStartLink(inFencedCodeBlock)) {
              state = JSDocState.SavingComments;
              const open = this.scanner.start;
              isPushed = !this.parseJsdocLink();
              hasComment ||= !isPushed;
              if (!isPushed) this.saveCommentText(open, this.scanner.pos);
              break matched;
            }
            state = jsDocStateSaving(inFencedCodeBlock);
            break matched;
          case JSDocToken.Backtick:
            backtickCount = (backtickCount + 1) | 0;
            state = jsDocStateToggleBackticks(state);
            break matched;
          case JSDocToken.Asterisk:
            if (state === JSDocState.BeginningOfLine) {
              // "leading asterisks start recording on the *next* (non-whitespace) token"
              state = JSDocState.SawAsterisk;
              indent++;
              isPushed = false;
              break matched;
            }
            break;
        }
        if (state !== JSDocState.SavingBackticks) state = jsDocStateSaving(inFencedCodeBlock);
      }
      if (isPushed) {
        if (margin === null) margin = indent;
        indent += tokenLen;
        // `removeTrailingWhitespace`
        const more = endOfRun(this.text, this.scanner.start, isWhiteSpaceSingleLine) < this.scanner.pos;
        hasComment ||= more;
        this.saveCommentText(this.scanner.start, this.scanner.pos);
      }
      if (jsDocStateIsSaving(state)) {
        this.nextJsdocCommentTextToken(state === JSDocState.SavingBackticks);
      } else {
        this.nextTokenJsdoc();
      }
    }
    return hasComment;
  }

  /**
   * Appends the source text from `start` to `end` to the comment's text, if that's being
   * collected.
   */
  saveCommentText(this: Pinned<Reader>, start: usize, end: usize): void {
    "use inline";
    if (this.savesCommentText) {
      const copiedText = start <= end && end <= this.text.length ? cut(this.text, start, end) : NOTHING;
      this.commentText.add(copiedText);
    }
  }

  /** True if `parse_jsdoc_link` is tried at a `{`. For oxc_jsdoc a link is plain text. */
  canStartLink(this: Pinned<Reader>, inFencedCodeBlock: boolean): boolean {
    return !inFencedCodeBlock && this.flavor === Flavor.TypeScript;
  }

  /** `parseJSDocLink`. Returns whether there's a link at the current token, a `{`. */
  parseJsdocLink(this: Pinned<Reader>): boolean {
    const state = this.scanner;
    if (!this.parseJsdocLinkPrefix()) {
      this.scanner = state;
      return false;
    }
    this.nextTokenJsdoc();
    this.skipWhitespace();
    const name = pinned(this.parseJsdocLinkName());
    if (this.collectsLinks && name.length !== 0) {
      const nestedTag = this.nestedTag;
      this.links.push(new Link(name, nestedTag));
    }
    for (;;) {
      const token = this.scanner.token;
      if (!!(token === JSDocToken.CloseBrace || token === JSDocToken.NewLineTrivia || token === JSDocToken.EndOfFile)) break;
      this.nextTokenJsdoc();
    }
    return true;
  }

  /** `parseJSDocLinkName`. Returns an empty list if there's no name. */
  parseJsdocLinkName(this: Pinned<Reader>): Vec<Cow<Bytes, Pinned<Buf>>> {
    const name = pinned(new Vec<Cow<Bytes, Pinned<Buf>>>());
    if (this.scanner.token !== JSDocToken.Identifier) return name.moved();
    name.push(this.parseIdentifierName());
    while ((this.scanner.token as JSDocToken) === JSDocToken.Dot) {
      name.push(
        this.nextToken() === JSDocToken.PrivateIdentifier
          ? cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault)
          : this.parseIdentifierName(),
      );
    }
    while (this.scanner.token === JSDocToken.PrivateIdentifier) {
      // `ReScanHashToken`
      this.scanner = this.scanner.withPos(this.scanner.start + 1);
      this.nextTokenJsdoc();
      name.push(this.parseIdentifier());
    }
    return name.moved();
  }

  /**
   * `parseIdentifier`, outside a `yield` or `await` context. A reserved word isn't consumed, and
   * the name is missing.
   */
  parseIdentifier(this: Pinned<Reader>): Cow<Bytes, Pinned<Buf>> {
    if (this.scanner.token === JSDocToken.Identifier && isReservedWord(cowDeref_U8s(this.tokenValue()))) {
      this.errorAtToken(1359, [this.tokenText()]);
      return cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault);
    }
    return this.parseIdentifierName();
  }

  /** `parseIdentifierName` */
  parseIdentifierName(this: Pinned<Reader>): Cow<Bytes, Pinned<Buf>> {
    if (this.scanner.token !== JSDocToken.Identifier) {
      // `createIdentifierWithDiagnostic`: `reportAtCurrentPosition`
      if ((this.scanner.token as JSDocToken) === JSDocToken.EndOfFile) {
        this.error(1003, this.scanner.fullStart, this.scanner.fullStart, []);
      } else {
        this.errorAtToken(1003, []);
      }
      return cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault);
    }
    const text = this.tokenValue();
    this.nextToken();
    return text;
  }

  /** `parseJSDocLinkPrefix` */
  parseJsdocLinkPrefix(this: Pinned<Reader>): boolean {
    this.skipWhitespaceOrAsterisk();
    if (!(
      this.scanner.token === JSDocToken.OpenBrace &&
      this.nextTokenJsdoc() === JSDocToken.At &&
      this.nextTokenJsdoc() === JSDocToken.Identifier
    ))
      return false;
    const x = cowDeref_U8s(this.tokenValue());
    return isText(x, "link") || isText(x, "linkcode") || isText(x, "linkplain");
  }
}

/**
 * `parseJSDocComment` for the closed comment at `start..end` in `source`. `syntax` parses
 * whatever isn't JSDoc's own syntax.
 */
export function read(source: Bytes, start: usize, end: usize, syntax: Syntax, isStackLow: () => boolean): JsDoc {
  "use inline";
  const reader = pinned(Reader.new(source, start, end, Flavor.TypeScript, false, isStackLow));
  reader.syntax = syntax;
  return new JsDoc(reader.parseJsdocCommentWorker(start));
}

/** An identifier in a tag. A missing identifier is empty. */
export class Name implements Value {
  constructor(
    readonly start: u32,
    readonly end: u32,
    /** `TokenValue`: the text of the token, with its unicode escapes decoded. */
    readonly text: Cow<Bytes, Pinned<Buf>>,
  ) {}

  clone(): Name {
    const text = this.text;
    const cow: Cow<Bytes, Pinned<Buf>> = text.kind === CowKind.Borrowed
      ? { kind: CowKind.Borrowed, value: text.value }
      : { kind: CowKind.Owned, value: pinned(Buf.of(text.value.bytes())) };
    return new Name(this.start, this.end, cow);
  }

  static missing(at: u32): Name {
    "use inline";
    return new Name(at, at, { kind: CowKind.Borrowed, value: NOTHING });
  }

  isMissing(): boolean {
    return this.start === this.end;
  }
}

/**
 * `JSDocTypeExpression`: what `parseJSDocType` reads. Its nodes are created when it's parsed
 * again.
 */
export class TypeExpr implements Value {
  constructor(
    /** The scanner's state before `parseJSDocType`, which is where it's parsed again from. */
    readonly entry: JSDocScannerState,
    /** Where its first token starts: the `...`, if there is one. */
    readonly pos: u32,
    readonly shape: TypeShape,
  ) {}
}

/** The type of a `@param`, `@property` or `@typedef` tag. */
export const enum TagTypeKind {
  None,
  Expr,
  /** `JSDocTypeLiteral`: built from the `@property` or `@param` tags that follow. */
  Literal,
}
export type TagType =
  | { readonly kind: TagTypeKind.None }
  | { readonly kind: TagTypeKind.Expr; readonly value: TypeExpr }
  | { readonly kind: TagTypeKind.Literal; readonly properties: Pinned<Records<SyntaxTag>>; readonly isArray: boolean; readonly pos: u32 };

/** `JSDocParameterOrPropertyTag` */
export class Property implements Value {
  constructor(
    /** `a.b.c` */
    readonly name: Inline<Pinned<Vec<Name>>>,
    /** `[name]`, `[name=default]` */
    readonly isBracketed: boolean,
    readonly isNameFirst: boolean,
    readonly ty: TagType,
    /** `GetTextOfJSDocComment(tag.CommentList())` for a tag nested in another tag. Empty for any other tag. */
    readonly comment: Bytes,
  ) {}
}

/** `JSDocSignature` */
export class Signature implements Value {
  constructor(
    /** `@param` and `@this` tags. */
    readonly params: Inline<Pinned<Records<SyntaxTag>>>,
    /** The type of the `@returns` tag. */
    readonly ret: TypeExpr | null,
    readonly pos: u32,
  ) {}
}

export class TypeParameter implements Value {
  constructor(
    /** Where its first token starts: the `[`, a modifier, or the name. */
    public pos: u32,
    public name: Name,
    /** `node.Modifiers()`, each with its position. */
    readonly modifiers: Inline<Pinned<Vec<[Flags, u32]>>>,
    /** `[T=Default]` */
    public default_: TypeExpr | null,
    /** `node.End()` */
    public end: u32,
  ) {}

  moved(): TypeParameter {
    return new TypeParameter(this.pos, this.name, this.modifiers.moved(), this.default_, this.end);
  }

  become(this: Pinned<TypeParameter>, other: TypeParameter): void {
    this.pos = other.pos;
    this.name = other.name;
    this.modifiers.become(other.modifiers);
    this.default_ = other.default_;
    this.end = other.end;
  }
}

/** `JSDocTemplateTag` */
class Template implements Value {
  constructor(
    /** `@template {Constraint} T`: applies to the first type parameter. */
    readonly constraint: TypeExpr | null,
    readonly params: Inline<Pinned<Records<TypeParameter>>>,
  ) {}
}

/** The name of a `@typedef` or a `@callback`: `A.B.C` is `C` in the namespaces `A` and `B`. */
export class DeclaredName implements Value {
  constructor(
    readonly namespaces: Pinned<Vec<Name>>,
    readonly name: Name,
  ) {}
}

class Typedef implements Value {
  unused: u8 = 0;

  constructor(
    readonly name: DeclaredName,
    readonly ty: TagType,
  ) {}
}

class Callback implements Value {
  constructor(
    readonly name: DeclaredName,
    readonly signature: Pinned<Signature>,
  ) {}
}

/** The `ExpressionWithTypeArguments` of `@implements`, `@augments` and `@extends`. */
export class ClassName implements Value {
  constructor(
    /** `a.b.c` */
    readonly name: Inline<Pinned<Vec<Name>>>,
    readonly typeArgs: JSDocScannerState | null,
    /** Where the token after the type arguments starts. */
    readonly end: u32,
  ) {}
}

/** `JSDocImportTag` */
export class Import implements Value {
  constructor(
    /** `importClause != nil` */
    readonly hasClause: boolean,
    /** The scanner's state after the tag's name. */
    readonly entry: JSDocScannerState,
  ) {}
}

export const enum TagKindTag {
  Type,
  Satisfies,
  This,
  Return,
  /** `@param`, `@arg`, `@argument` */
  Param,
  /** `@property`, `@prop`. Only under a `@typedef`. */
  Property,
  Template,
  Typedef,
  Callback,
  Overload,
  Import,
  Implements,
  /** `@augments`, `@extends`, with the tag's name as written. */
  Augments,
  /** `@public`, `@private`, `@protected`, `@readonly`, `@override` */
  Modifier,
  /** Any other tag. */
  Other,
}
export type TagKind =
  | { readonly kind: TagKindTag.Type; readonly value: TypeExpr }
  | { readonly kind: TagKindTag.Satisfies; readonly value: TypeExpr }
  | { readonly kind: TagKindTag.This; readonly value: TypeExpr }
  | { readonly kind: TagKindTag.Return; readonly value: TypeExpr | null }
  | { readonly kind: TagKindTag.Param; readonly value: Pinned<Property> }
  | { readonly kind: TagKindTag.Property; readonly value: Pinned<Property> }
  | { readonly kind: TagKindTag.Template; readonly value: Pinned<Template> }
  | { readonly kind: TagKindTag.Typedef; readonly value: Pinned<Typedef> }
  | { readonly kind: TagKindTag.Callback; readonly value: Callback }
  | { readonly kind: TagKindTag.Overload; readonly value: Pinned<Signature> }
  | { readonly kind: TagKindTag.Import; readonly value: Import }
  | { readonly kind: TagKindTag.Implements; readonly value: Pinned<ClassName> }
  | { readonly kind: TagKindTag.Augments; readonly first: Pinned<ClassName>; readonly second: Cow<Bytes, Pinned<Buf>> }
  | { readonly kind: TagKindTag.Modifier; readonly value: Flags }
  | { readonly kind: TagKindTag.Other };

export class SyntaxTag implements Value {
  constructor(
    public kind: TagKind,
    /** The `@`. */
    public pos: u32,
    /** The name after the `@`. */
    public namePos: u32,
    /** Where the next tag starts, or the end of the comment's content. */
    public end: u32,
  ) {}

  moved(): SyntaxTag {
    return new SyntaxTag(this.kind, this.pos, this.namePos, this.end);
  }

  become(this: Pinned<SyntaxTag>, other: SyntaxTag): void {
    this.kind = other.kind;
    this.pos = other.pos;
    this.namePos = other.namePos;
    this.end = other.end;
  }
}

export class JsDoc implements Value {
  constructor(readonly tags: Pinned<Records<SyntaxTag>>) {}
}

// From src/sema/check/jsdoc.rs:
// There's one reader. It's the part of jsdoc.go, from TypeScript 7's parser, that decides where
// these are. It skips types and default values by matching their brackets. With [`Flavor::Oxc`] it
// behaves like the oxc_jsdoc crate in the five places that check the flavor: `starts_tag`,
// `next_jsdoc_comment_text_token`, the `{` in the two loops, and `parse_tag`. `LineStartRule` and
// the three `find_*` functions follow `oxc_jsdoc`'s parser, which is MIT licensed.
