"use on demand";
"use among threads";
import { Buf, stripPrefix } from "../../../../rust/buf.ts";
import {
  type Bytes,
  cut,
  isAsciiAlphanumeric,
  isAsciiLower,
  isAsciiUpper,
  isSame,
  startsWith,
  startsWithText,
} from "../../../../rust/bytes.ts";
import { Ref, holdsFor, isSomeAnd, orNull } from "../../../../rust/core.ts";
import { isAsciiCode } from "../../../../rust/formatting.ts";
import { fromU32 } from "../../../../rust/integers.ts";
import { lenUtf8Char } from "../../../../rust/rare.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { containsChar, split } from "../../../bun-core/string/immutable.ts";
import { isJsWhitespace, trimJsWhitespaceStart } from "../../../bun-core/string/immutable/whitespace.ts";
import { type Wtf8Codepoints, wtf8Codepoints, wtf8CodepointsNext } from "../../../bun-core/string/immutable/wtf8-text.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { objectBoolOr, objectHas, objectObject, objectStr, optionsObject, optionsStr } from "../../options.ts";
import { Regex } from "../../regex/index.ts";
import { ThrownValidatorSyntaxError } from "../../regex/validator.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { TokenKind, type TokensToken, comments, tokensAfter, tokensBefore } from "../../tokens/index.ts";
import { isTokenOnSameLine, matchesCommentsIgnorePattern } from "../../utils/ast-utils.ts";
import { isLetter } from "../../utils/string-utils.ts";
import { toLowerCase, toUpperCase } from "../../utils/text.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce or disallow capitalization of the first letter of a comment. */
export class CapitalizedComments implements Value {
  constructor(
    public isAlways: boolean,
    readonly line: CommentOptions,
    readonly block: CommentOptions,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("capitalized-comments", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  /** Fast path: true if `comment` obviously starts with a non-letter, or with an ASCII letter in the expected case. */
  isObviouslyValid(this: Pinned<CapitalizedComments>, comment: TokensToken): boolean {
    const text = comment.text();
    if (!(text.length >= 2 && text[0] === ch("/") && (text[1] === ch("/") || text[1] === ch("*")))) return false;
    const rest = cut(text, 2);
    let first: u8 | null = null;
    for (const item of rest) {
      let holds: boolean;
      switch (item) {
        case 9:
        case 10:
        case 11:
        case 12:
        case 13:
        case 32:
        case 42:
          holds = true;
          break;
        default:
          holds = false;
      }
      if (!holds) {
        first = item;
        break;
      }
    }
    if (first !== null && this.isAlways) return isAsciiCode(first) && !isAsciiLower(first);
    if (first !== null) return isAsciiCode(first) && !isAsciiUpper(first);
    return true;
  }

  processComment(this: Pinned<CapitalizedComments>, comment: TokensToken, cx: Pinned<Cx<Pinned<CapitalizedComments>>>): void {
    if (this.isObviouslyValid(comment)) return;
    const kind = comment.raw.kind;
    let options: CommentOptions;
    if (kind === TokenKind.Line) options = this.line;
    else if (kind === TokenKind.Block) options = this.block;
    else return;
    const text = comment.commentValue();
    let left = wtf8Codepoints(text);
    let found: [usize, u32] | null = null;
    for (;;) {
      const ref = new Ref<Wtf8Codepoints>(left);
      const result = wtf8CodepointsNext(ref);
      left = ref.value;
      if (result === null) break;
      const c = result[1];
      if (!(c !== 42 && !isJsWhitespace(c))) continue;
      found = result;
      break;
    }
    if (found === null) return;
    const [at, first] = found;
    if (!isLetter(first)) return;
    const fromU322 = fromU32(first);
    const to = at + (fromU322 !== null ? lenUtf8Char(fromU322) : 1);
    if (!(at <= to && to <= text.length)) return;
    const letter = cut(text, at, to);
    if (letter.length === 1 && this.isAlways) {
      const letter2 = letter[0];
      if (!isAsciiLower(letter2)) return;
    } else if (letter.length === 1 && !this.isAlways) {
      const letter2 = letter[0];
      if (!isAsciiUpper(letter2)) return;
    } else if (isSame(cowDeref_U8s(this.isAlways ? toUpperCase(letter) : toLowerCase(letter)), letter)) return;
    // Without a config, both tools' directive comments count.
    const isDirective = cx.base.file.language.isOxlint
      ? oxlintIsDirective(comment, text)
      : (!(cx.base.file.language.isOxlint as boolean) && cx.base.file.language.hasNoForeignConfig && oxlintIsDirective(comment, text)) ||
        matchesCommentsIgnorePattern(text) ||
        isMaybeUrl(text);
    const holds =
      isDirective || isSomeAnd(options.ignorePattern, ignorePattern => ignorePattern.test(cowDeref_U8s(withoutAsterisks(text))));
    if (
      holds ||
      (options.ignoreInlineComments && isInlineComment(cx.base.file, comment)) ||
      (options.ignoreConsecutiveComments && isConsecutiveComment(cx.base.file, comment))
    )
      return;
    const message = (this.isAlways as boolean) ? UNEXPECTED_LOWERCASE_COMMENT : UNEXPECTED_UPPERCASE_COMMENT;
    // The 2 skips the `//` or `/*`. ESLint also uses 2 for a `<!--`.
    const start = (cx.base.file.language.isOxlint as boolean)
      ? (comment.commentValueSpan().start + (at >>> 0)) >>> 0
      : (((comment.raw.start + 2) >>> 0) + (at >>> 0)) >>> 0;
    const gone = pinned(
      cx
        .report(comment, message)
        .fix((fixer: File): Pinned<Fix> =>
          fixerReplace(
            fixer,
            Span.new(start, (start + (letter.length >>> 0)) >>> 0),
            (this.isAlways as boolean) ? toUpperCase(letter) : toLowerCase(letter),
          ),
        ),
    );
    gone.drop();
  }

  static new(options: Lasting<Json[]>): CapitalizedComments {
    "use inline";
    const raw = optionsObject(options, 1);
    return new CapitalizedComments(optionsStr(options, 0) !== "never", CommentOptions.new(raw, "line"), CommentOptions.new(raw, "block"));
  }

  finish(this: Pinned<CapitalizedComments>, cx: Pinned<Cx<Pinned<CapitalizedComments>>>): void {
    const iterator = pinned(comments(cx.base.file));
    for (let comment = iterator.next(); comment !== null; comment = iterator.next()) this.processComment(comment, cx);
  }

  start(this: Pinned<CapitalizedComments>, given: File): true | null {
    return true;
  }
}

class CommentOptions implements Value {
  constructor(
    readonly ignorePattern: Pinned<Regex> | null,
    readonly ignoreInlineComments: boolean,
    readonly ignoreConsecutiveComments: boolean,
  ) {}

  /** `which` is `"line"` or `"block"`. Its options, if present, replace the shared ones. */
  static new(raw: Lasting<[Pinned<Buf>, Json][]>, which: string): CommentOptions {
    const options = objectHas(raw, which) ? objectObject(raw, which) : raw;
    const optionsStr = objectStr(options, "ignorePattern");
    const ignorePattern: Pinned<Regex> | null =
      optionsStr !== null && optionsStr !== "" ? orNull(() => Regex.new(`^\\s*(?:${optionsStr})`, "u"), ThrownValidatorSyntaxError) : null;
    return new CommentOptions(
      ignorePattern,
      objectBoolOr(options, "ignoreInlineComments", false),
      objectBoolOr(options, "ignoreConsecutiveComments", false),
    );
  }
}

const UNEXPECTED_LOWERCASE_COMMENT: Message = Message.new(
  "unexpectedLowercaseComment",
  "Comments should not begin with a lowercase character.",
);

const UNEXPECTED_UPPERCASE_COMMENT: Message = Message.new(
  "unexpectedUppercaseComment",
  "Comments should not begin with an uppercase character.",
);

function withoutAsterisks(value: Bytes): Cow<Bytes, Pinned<Buf>> {
  if (containsChar(value, ch("*"))) {
    const all = pinned(new Buf());
    for (const item of value) {
      if (item === ch("*")) continue;
      all.push(item);
    }
    return { kind: CowKind.Owned, value: all };
  }
  return { kind: CowKind.Borrowed, value };
}

/** `/^\s*[^:/?#\s]+:\/\/[^?#]/u`, for the value of a comment without its asterisks. */
function isMaybeUrl(value: Bytes): boolean {
  let iterator = wtf8Codepoints(value);
  const all = pinned(new Vec<u32>());
  let skips = true;
  for (;;) {
    const ref = new Ref<Wtf8Codepoints>(iterator);
    const result = wtf8CodepointsNext(ref);
    iterator = ref.value;
    if (result === null) break;
    const cp = result[1];
    if (cp === 42) continue;
    if (skips && isJsWhitespace(cp)) continue;
    skips = false;
    all.push(cp);
  }
  let rest = all.all();
  let schemeLen: i32 = 0;
  let afterScheme: u32;
  for (;;) {
    const left = rest;
    if (left.length > 0) rest = subarray(left, 1);
    if (left.length > 0) {
      const c = left[0];
      if ((c <= 255 && (c === 58 || c === 47 || c === 63 || c === 35)) || isJsWhitespace(c)) {
        afterScheme = c;
        break;
      }
    }
    if (left.length > 0) schemeLen = (schemeLen + 1) | 0;
    else return false;
  }
  if (!(schemeLen > 0 && afterScheme === 58)) return false;
  const left = rest;
  if (left.length > 0) rest = subarray(left, 1);
  if (!(left.length > 0 && left[0] === 47)) return false;
  const left2 = rest;
  if (left2.length > 0) rest = subarray(left2, 1);
  if (!(left2.length > 0 && left2[0] === 47)) return false;
  const left3 = rest;
  if (left3.length > 0) rest = subarray(left3, 1);
  return left3.length > 0 && holdsFor(left3[0], c => !(c <= 255 && (c === 63 || c === 35)));
}

/** oxlint's `isUrl`: `text` starts with a scheme and `://`. */
function oxlintIsUrl(text: Bytes): boolean {
  "use inline";
  let count = 0;
  for (const item of text) {
    if (!(isAsciiAlphanumeric(item) || item === 43 || item === 45 || item === 46)) break;
    count++;
  }
  return count > 0 && count <= text.length && startsWithText(cut(text, count), "://");
}

/** oxlint's `isDirectiveComment`: the comments it skips. In a block comment the URL can come after a line's `*`. */
function oxlintIsDirective(comment: TokensToken, value: Bytes): boolean {
  const rest = trimJsWhitespaceStart(value);
  const mayBeDirective =
    rest.length > 0 && (rest[0] === 101 || rest[0] === 111 || rest[0] === 106 || rest[0] === 105 || rest[0] === 103 || rest[0] === 112);
  if ((mayBeDirective && DIRECTIVES.some(x => startsWith(rest, x))) || oxlintIsUrl(rest)) return true;
  const left = split(value, letters("\n"));
  if (comment.raw.kind !== TokenKind.Block) return false;
  let text: Bytes | null = null;
  for (let next = left.iteratorNext(); next !== null; next = left.iteratorNext()) {
    const line = trimJsWhitespaceStart(next);
    const rest = trimJsWhitespaceStart(stripPrefix(line, "*") ?? line);
    if (rest.length !== 0) {
      text = rest;
      break;
    }
  }
  return text !== null && oxlintIsUrl(text);
}

const DIRECTIVES: Lasting<Bytes[]> = [
  letters("eslint-"),
  letters("eslint "),
  letters("oxlint-"),
  letters("jshint"),
  letters("jscs"),
  letters("istanbul"),
  letters("global "),
  letters("globals "),
  letters("exported"),
  letters("prettier-ignore"),
  letters("oxfmt-ignore"),
];

/** True if `comment` has a token or comment before it on its first line and one after it on its last line. */
function isInlineComment(file: File, comment: TokensToken): boolean {
  const previous = tokensBefore(file, comment).withComments().next();
  const next = tokensAfter(file, comment).withComments().next();
  return previous !== null && isTokenOnSameLine(file, previous, comment) && next !== null && isTokenOnSameLine(file, comment, next);
}

function isConsecutiveComment(file: File, comment: TokensToken): boolean {
  const previous = tokensBefore(file, comment).withComments().next();
  if (previous === null) return false;
  const kind = previous.raw.kind;
  return kind === TokenKind.Block || kind === TokenKind.Line;
}
