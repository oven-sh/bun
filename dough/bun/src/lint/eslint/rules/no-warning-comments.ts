"use on demand";
"use among threads";
import { Buf, indexOfChar, listed, oneByte } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, bytesOf, cut, isAsciiAlphanumeric, lower, upper } from "../../../../rust/bytes.ts";
import { Ref, USIZE_MAX, orNull } from "../../../../rust/core.ts";
import { isAsciiCode } from "../../../../rust/formatting.ts";
import { isAscii } from "../../../../rust/highway.ts";
import { mappedBytes } from "../../../../rust/rare.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { bitOf, ch, letters } from "dough";
import { escapeRegExp } from "../../../bun-core/string/escape-reg-exp.ts";
import { indexOf, indexOfAny } from "../../../bun-core/string/immutable.ts";
import { isJsWhitespace, jsWhitespaceLen, trimJsWhitespace, trimJsWhitespaceStart } from "../../../bun-core/string/immutable/whitespace.ts";
import { type Wtf8Codepoints, wtf8Codepoints, wtf8CodepointsNext, wtf8LenUtf16 } from "../../../bun-core/string/immutable/wtf8-text.ts";
import type { Cx } from "../../context.ts";
import { objectHas, objectStr, objectStrings, optionsObject } from "../../options.ts";
import { Regex } from "../../regex/index.ts";
import { ThrownValidatorSyntaxError } from "../../regex/validator.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { TokenKind, comments } from "../../tokens/index.ts";
import { isDirectiveComment } from "../../utils/ast-utils.ts";
import { endsWithWordIgnoringCase, firstByteOfOtherCase, startsWithWordIgnoringCase, stripPrefixIgnoringCase } from "../../utils/text.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow specified warning terms in comments. */
export class NoWarningComments implements Value {
  constructor(
    readonly terms: Pinned<Vec<Term>>,
    /** True if the terms only match at the start of a comment, not anywhere in it. */
    readonly isAtStart: boolean,
    /** The characters, lowercased, that may precede a term at the start, in addition to whitespace. */
    readonly decoration: Pinned<Buf>,
    /**
     * Each term's first byte, lowercased. `null` unless the terms match at the start and none needs a regular
     * expression.
     */
    readonly firstBytes: Pinned<Buf> | null,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-warning-comments", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  /** Strips one leading `/[\s<decoration>]/iu` from `rest`. */
  afterSpaceOrDecoration(rest: Bytes): Bytes | null {
    const len = jsWhitespaceLen(rest);
    if (len === 0) {
      let found: Bytes | null = null;
      for (const item of this.decoration.bytes()) {
        const prefixIgnoringCase = stripPrefixIgnoringCase(rest, oneByte(item));
        if (prefixIgnoringCase !== null) {
          found = prefixIgnoringCase;
          break;
        }
      }
      return found;
    }
    return len <= rest.length ? cut(rest, len) : null;
  }

  /** `/^[\s<decoration>]*term\b/iu` */
  startsWith(term: Bytes, value: Bytes): boolean {
    "use inline";
    let rest = value;
    while (!startsWithTerm(term, rest)) {
      const rest2 = this.afterSpaceOrDecoration(rest);
      if (rest2 !== null) rest = rest2;
      else return false;
    }
    return true;
  }

  /** Fast check: true if, judging by the first byte, a term may follow `/^[\s<decoration>]* /iu` in `value`. */
  mayStartWithATerm(firstBytes: Bytes, value: Bytes): boolean {
    let rest = value;
    while (rest.length > 0) {
      const first = rest[0];
      if (!isAsciiCode(first) || indexOfChar(firstBytes, lower(first)) !== null) return true;
      const rest2 = this.afterSpaceOrDecoration(rest);
      if (rest2 !== null) rest = rest2;
      else return false;
    }
    return false;
  }

  has(term: Term, value: Bytes): boolean {
    const matcher = term.matcher;
    switch (matcher.kind) {
      case MatcherKind.Ascii: {
        const term = matcher.value;
        if (this.isAtStart) return this.startsWith(term.bytes(), value);
        const matcherTerm = matcher.value;
        return containsTerm(matcherTerm.bytes(), value);
      }
      case MatcherKind.Pattern:
        return matcher.value.test(value);
    }
  }

  static new(options: Lasting<Json[]>): NoWarningComments {
    const object = optionsObject(options, 0);
    const isAtStart = objectStr(object, "location") !== "anywhere";
    const decoration = pinned(Buf.ofText(objectStrings(object, "decoration").all().join("")));
    const terms = objectHas(object, "terms") ? pinned(objectStrings(object, "terms")) : pinned(vecOf<string>(["todo", "fixme", "xxx"]));
    const all = terms.all();
    const terms2 = pinned(new Vec<Term>());
    for (const item of all) {
      const f = (term: Bytes): Term | null => {
        const text = pinned(Buf.of(term));
        const f2 = (term: Bytes): Matcher | null => {
          if (isAscii(term) && (!isAtStart || isAscii(decoration.bytes()))) {
            return { kind: MatcherKind.Ascii, value: mappedBytes(term, lower) };
          }
          const pattern = pinned(new Buf());
          if (isAtStart) {
            pattern.addShort(0x735c5b5en, 4);
            escapeRegExp(decoration.bytes(), pattern);
            pattern.addShort(0x2a5dn, 2);
          } else if (isWordCharacter(term.length > 0 ? term[0] : null)) {
            pattern.addShort(0x625cn, 2);
          }
          escapeRegExp(term, pattern);
          if (isWordCharacter(term.length > 0 ? term[term.length - 1] : null)) pattern.addShort(0x625cn, 2);
          const regex: Pinned<Regex> | null = orNull(() => Regex.fromBytes(pattern.bytes(), letters("iu")), ThrownValidatorSyntaxError);
          if (regex === null) return null;
          return { kind: MatcherKind.Pattern, value: regex };
        };
        const matcher = f2(term);
        if (matcher === null) return null;
        return new Term(text, matcher);
      };
      const term = f(bytesNear(item));
      if (term === null) continue;
      terms2.push(term);
    }
    const terms3 = terms2.all();
    const buf = pinned(new Buf());
    const found = terms3.every(item => {
      const matcher = item.matcher;
      const x = matcher.kind === MatcherKind.Ascii && isAtStart ? (matcher.value.length > 0 ? matcher.value.room[0] : null) : null;
      if (x !== null) buf.push(x);
      return x !== null;
    });
    return new NoWarningComments(terms2, isAtStart, mappedBytes(decoration.bytes(), lower), /* firstBytes */ found ? buf : null);
  }

  finish(cx: Pinned<Cx<NoWarningComments>>): void {
    const iterator = pinned(comments(cx.base.file));
    for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
      if (comment.raw.kind === TokenKind.Shebang) continue;
      // `rest` includes a block comment's `*/`, which can only cause a false positive here.
      const firstBytes = this.firstBytes;
      const text = comment.text();
      if (firstBytes !== null && text.length >= 2 && text[0] === ch("/") && (text[1] === ch("/") || text[1] === ch("*"))) {
        const rest = cut(text, 2);
        if (!this.mayStartWithATerm(firstBytes.bytes(), rest)) continue;
      }
      const value = comment.commentValue();
      const all = this.terms.all();
      const vec = pinned(new Vec<Term>());
      for (const item of all) {
        if (!this.has(item, value)) continue;
        vec.push(item);
      }
      const matches = vec.all();
      if (matches.length === 0 || (isDirectiveComment(comment) && isSelfConfig(value))) continue;
      const display = pinned(commentToDisplay(value));
      // oxlint reports a comment only once.
      const count = cx.base.file.language.isOxlint ? 1 : USIZE_MAX;
      const count2 = Math.min(matches.length, count);
      for (let i = 0; i < count2; i++) {
        const term = matches[i];
        cx.report(comment, UNEXPECTED_COMMENT)
          .data<Pinned<Buf>>("matchedTerm", term.text.clone())
          .data<Pinned<Buf>>("comment", display.clone())
          .drop();
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

class Term implements Value {
  constructor(
    readonly text: Pinned<Buf>,
    readonly matcher: Matcher,
  ) {}
}

/** Tests whether a comment has a term in the configured location. */
const enum MatcherKind {
  /** The lowercased term. It and the decoration are ASCII, so no regular expression is needed. */
  Ascii,
  Pattern,
}
type Matcher =
  { readonly kind: MatcherKind.Ascii; readonly value: Pinned<Buf> } | { readonly kind: MatcherKind.Pattern; readonly value: Pinned<Regex> };

const UNEXPECTED_COMMENT: Message = Message.new("unexpectedComment", "Unexpected '{{matchedTerm}}' comment: '{{comment}}'.");
const CHAR_LIMIT: u32 = 40;

function isWordCharacter(byte: u8 | null): boolean {
  "use inline";
  return byte !== null && (isAsciiAlphanumeric(byte) || byte === ch("_"));
}

/** `/\bno-warning-comments\b/u` */
function isSelfConfig(value: Bytes): boolean {
  let at: usize = 0;
  for (;;) {
    const found = indexOf(at <= value.length ? cut(value, at) : NOTHING, NAME);
    if (found === null) break;
    at += found;
    let before: u8 | null;
    if (at >= 1) {
      const at2 = at - 1;
      before = at2 < value.length ? value[at2] : null;
    } else {
      before = null;
    }
    if (!isWordCharacter(before)) {
      const at2 = at + NAME.length;
      if (!isWordCharacter(at2 < value.length ? value[at2] : null)) return true;
    }
    at++;
  }
  return false;
}

const NAME: Bytes = bytesOf("no-warning-comments");

/** Returns the words of `comment` joined by single spaces, as many as fit in `CHAR_LIMIT`. */
function commentToDisplay(comment: Bytes): Buf {
  const display = pinned(new Buf());
  let displayLen: u32 = 0;
  let rest = trimJsWhitespace(comment);
  while (rest.length !== 0) {
    let characters = wtf8Codepoints(rest);
    let found: [usize, u32] | null = null;
    for (;;) {
      const ref = new Ref<Wtf8Codepoints>(characters);
      const result = wtf8CodepointsNext(ref);
      characters = ref.value;
      if (result === null) break;
      if (isJsWhitespace(result[1])) {
        found = result;
        break;
      }
    }
    const end = found !== null ? found[0] : rest.length;
    const word = cut(rest, 0, end);
    const after = cut(rest, end);
    const len = (((displayLen + bitOf(display.length !== 0)) >>> 0) + wtf8LenUtf16(word)) >>> 0;
    if (len > CHAR_LIMIT) {
      display.addShort(0x2e2e2en, 3);
      break;
    }
    if (display.length !== 0) display.push(ch(" "));
    display.add(word);
    displayLen = len;
    rest = trimJsWhitespaceStart(after);
  }
  return display.moved();
}

/** `/^term\b/iu`, with the `\b` if `term` ends with a `\w`. */
function startsWithTerm(term: Bytes, rest: Bytes): boolean {
  const text = stripPrefixIgnoringCase(rest, term);
  return text !== null && !(isWordCharacter(term.length > 0 ? term[term.length - 1] : null) && startsWithWordIgnoringCase(text));
}

/** `/\bterm\b/iu`, each `\b` if there is a `\w` on that side of `term`. */
function containsTerm(term: Bytes, value: Bytes): boolean {
  if (term.length === 0) return true;
  const first = term[0];
  // The first bytes of the characters that equal `first` ignoring case.
  const starts = listed([first, upper(first), firstByteOfOtherCase(first)]);
  let at: usize = 0;
  for (;;) {
    const found = indexOfAny(at <= value.length ? cut(value, at) : NOTHING, starts);
    if (found === null) break;
    at += found;
    if (at > value.length) return false;
    const before = cut(value, 0, at);
    const rest = cut(value, at);
    if (!(isWordCharacter(first) && endsWithWordIgnoringCase(before)) && startsWithTerm(term, rest)) return true;
    at++;
  }
  return false;
}
