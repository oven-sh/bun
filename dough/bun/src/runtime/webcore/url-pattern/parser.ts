"use on demand";
import { Buf, repeated } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isSame } from "../../../../rust/bytes.ts";
import { holdsFor, isSomeAnd, unreachable } from "../../../../rust/core.ts";
import { allFrom } from "../../../../rust/lists.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { type CoreString, encodedSliceEqAscii, encodedSliceToUtf8, utf8BytesSlice } from "../../../bun-core/string/index.ts";
import { type EncodedSlice, cloneUtf8, maxLength } from "../../../model/core/string.ts";
import {
  type Encoding,
  TEXT_EMPTY,
  type Text,
  TextKind,
  allocated,
  canonicalizeConcat,
  encodingCanonicalize,
  textGet,
} from "./canonicalize.ts";
import { Policy, TokenType, type TokenizerToken, isValidNameCodePoint, tokenize } from "./tokenizer.ts";
import { PatternErrorKind, ThrownPatternError } from "../urlpattern.ts";

const FULL_WILDCARD_REGEXP: Bytes = bytesOf(".*");

export class Options implements Value {
  constructor(
    /** What the delimiter code point makes. */
    readonly segmentWildcardRegexp: Bytes,
    readonly prefix: u8 | null,
    readonly ignoreCase: boolean,
  ) {}

  withIgnoreCase(ignoreCase: boolean): Options {
    return new Options(this.segmentWildcardRegexp, this.prefix, ignoreCase);
  }
}

export const OPTIONS_DEFAULT: Options = new Options(letters("[^]+?"), null, false);
export const OPTIONS_HOSTNAME: Options = new Options(letters("[^\\.]+?"), null, false);
export const OPTIONS_PATHNAME: Options = new Options(letters("[^\\/]+?"), ch("/"), false);

export const enum PartType {
  FixedText,
  Regexp,
  SegmentWildcard,
  FullWildcard,
}

const enum Modifier {
  None,
  Optional,
  ZeroOrMore,
  OneOrMore,
}

function modifierAsBytes(self: Modifier): Bytes {
  "use inline";
  switch (self) {
    case Modifier.None:
      return NOTHING;
    case Modifier.Optional:
      return letters("?");
    case Modifier.ZeroOrMore:
      return letters("*");
    default:
      return letters("+");
  }
}

class Part implements Value {
  unused: u8 = 0;

  constructor(
    readonly kind: PartType,
    readonly modifier: Modifier,
    /** In the input. Empty for fixed text and for a group that is numbered. */
    readonly name: [usize, usize],
    /** In `Parts.text`, as are `prefix` and `suffix`. */
    readonly value: [usize, usize],
    readonly prefix: [usize, usize],
    readonly suffix: [usize, usize],
  ) {}
}

export class Parts implements Value {
  constructor(
    readonly input: EncodedSlice,
    readonly options: Options,
    readonly list: Inline<Pinned<Vec<Pinned<Part>>>>,
    /** ASCII. */
    readonly text: Inline<Pinned<Buf>>,
  ) {}

  static new(input: EncodedSlice, options: Options): Pinned<Parts> {
    "use inline";
    return new Parts(input, options, /* list */ new Vec<Pinned<Part>>(64), /* text */ new Buf());
  }

  /** <https://urlpattern.spec.whatwg.org/#parse-a-pattern-string> */
  parse(this: Pinned<Parts>, encoding: Encoding): void {
    "use inline";
    const parser = pinned(
      new Parser(/* tokens */ new Vec<TokenizerToken>(1024), /* index */ 0, encoding, /* pendingFixedValue */ [0, 0], /* parts */ this),
    );
    tokenize(parser.parts.input, Policy.Strict, parser.tokens);
    parser.parse();
  }

  inputAt(this: Pinned<Parts>, range: [usize, usize]): EncodedSlice {
    return this.input.substringWithLen(range[0], range[1]);
  }

  addText(this: Pinned<Parts>, ascii: EncodedSlice): [usize, usize] {
    const start = this.text.length;
    if (ascii.is16bit()) {
      for (const item of ascii.utf16Slice()) this.text.push(item & 255);
    } else {
      this.text.add(ascii.bytes);
    }
    return [start, this.text.length];
  }

  withText(this: Pinned<Parts>, range: [usize, usize]): Bytes {
    return this.text.room.subarray(range[0], range[1]);
  }

  hasRegexpGroups(this: Pinned<Parts>): boolean {
    "use inline";
    return this.list.all().some(x => x.kind === PartType.Regexp);
  }

  /** <https://urlpattern.spec.whatwg.org/#generate-a-regular-expression-and-name-list> */
  toRegexp(this: Pinned<Parts>): CoreString {
    const result = Builder.new();
    result.append([letters("^")]);
    for (const part of this.list.all()) {
      const modifier = modifierAsBytes(part.modifier);
      const kind = part.kind;
      let regexp: Bytes;
      switch (kind) {
        case PartType.FixedText:
          if (part.modifier === Modifier.None) {
            result.appendEscapedRegexp(this.withText(part.value));
            continue;
          }
          result.append([letters("(?:")]);
          result.appendEscapedRegexp(this.withText(part.value));
          result.append([letters(")"), modifier]);
          continue;
        case PartType.Regexp:
          regexp = this.withText(part.value);
          break;
        case PartType.SegmentWildcard:
          regexp = this.options.segmentWildcardRegexp;
          break;
        default:
          regexp = FULL_WILDCARD_REGEXP;
          break;
      }
      const prefix = this.withText(part.prefix);
      const suffix = this.withText(part.suffix);
      const partModifier = part.modifier;
      const repeats = partModifier === Modifier.ZeroOrMore || partModifier === Modifier.OneOrMore;
      if (prefix.length === 0 && suffix.length === 0) {
        if (repeats) result.append([letters("((?:"), regexp, letters(")"), modifier, letters(")")]);
        else result.append([letters("("), regexp, letters(")"), modifier]);
        continue;
      }
      result.append([letters("(?:")]);
      result.appendEscapedRegexp(prefix);
      if (!repeats) {
        result.append([letters("("), regexp, letters(")")]);
        result.appendEscapedRegexp(suffix);
        result.append([letters(")"), modifier]);
        continue;
      }
      result.append([letters("((?:"), regexp, letters(")(?:")]);
      result.appendEscapedRegexp(suffix);
      result.appendEscapedRegexp(prefix);
      result.append([letters("(?:"), regexp, letters("))*)")]);
      result.appendEscapedRegexp(suffix);
      result.append([letters(")")]);
      if (part.modifier === Modifier.ZeroOrMore) result.append([letters("?")]);
    }
    result.append([letters("$")]);
    return result.finish();
  }

  needsGrouping(this: Pinned<Parts>, part: Pinned<Part>, previous: Pinned<Part> | null, next: Pinned<Part> | null): boolean {
    const prefix = this.withText(part.prefix);
    if (
      part.suffix[0] < part.suffix[1] ||
      (prefix.length !== 0 && !isSame(prefix, this.options.prefix !== null ? repeated(this.options.prefix, 1) : NOTHING))
    )
      return true;
    if (
      part.name[0] < part.name[1] &&
      part.kind === PartType.SegmentWildcard &&
      part.modifier === Modifier.None &&
      next !== null &&
      next.prefix[0] >= next.prefix[1] &&
      next.suffix[0] >= next.suffix[1]
    ) {
      const continuesName =
        next.kind === PartType.FixedText
          ? holdsFor(this.withText(next.value), all =>
              isSomeAnd(all.length > 0 ? all[0] : null, first => isValidNameCodePoint(first, false)),
            )
          : next.name[0] >= next.name[1];
      if (continuesName) return true;
    }
    let holds: boolean = prefix.length === 0 && this.options.prefix !== null;
    if (holds) {
      if (previous !== null) {
        holds = previous.kind === PartType.FixedText;
        if (holds) {
          const all = this.withText(previous.value);
          holds = (all.length > 0 ? all[all.length - 1] : null) === this.options.prefix;
        }
      } else {
        holds = false;
      }
    }
    return holds;
  }

  /** <https://urlpattern.spec.whatwg.org/#generate-a-pattern-string> */
  toPatternString(this: Pinned<Parts>): CoreString {
    const result = Builder.new();
    let previous: Pinned<Part> | null = null;
    const all = this.list.all();
    for (let index = 0; index < all.length; index++) {
      const part = all[index];
      const previous2 = previous;
      previous = part;
      const modifier = modifierAsBytes(part.modifier);
      if (part.kind === PartType.FixedText) {
        if (part.modifier === Modifier.None) {
          result.appendEscapedPattern(this.withText(part.value));
        } else {
          result.append([letters("{")]);
          result.appendEscapedPattern(this.withText(part.value));
          result.append([letters("}"), modifier]);
        }
        continue;
      }
      const hasName = part.name[0] < part.name[1];
      const at = index + 1;
      const needsGrouping = this.needsGrouping(part, previous2, at < this.list.length ? this.list.room[at] : null);
      const suffix = this.withText(part.suffix);
      if (needsGrouping) result.append([letters("{")]);
      result.appendEscapedPattern(this.withText(part.prefix));
      if (hasName) {
        result.append([letters(":")]);
        result.appendName(this.inputAt(part.name));
      }
      switch (part.kind as PartType) {
        case PartType.FixedText:
          break;
        case PartType.Regexp:
          result.append([letters("("), this.withText(part.value), letters(")")]);
          break;
        case PartType.SegmentWildcard: {
          if (!hasName) {
            result.append([letters("("), this.options.segmentWildcardRegexp, letters(")")]);
            break;
          }
          // The spec asks whether the suffix can continue a name. WebKit asks whether it can start one.
          const first = suffix.length > 0 ? suffix[0] : null;
          if (first !== null && isValidNameCodePoint(first, true)) result.append([letters("\\")]);
          break;
        }
        default: {
          const isUnambiguous =
            !hasName &&
            (needsGrouping ||
              part.prefix[0] < part.prefix[1] ||
              previous2 === null ||
              previous2.kind === PartType.FixedText ||
              previous2.modifier !== Modifier.None);
          result.append([isUnambiguous ? letters("*") : letters("(.*)")]);
          break;
        }
      }
      result.appendEscapedPattern(suffix);
      if (needsGrouping) result.append([letters("}")]);
      result.append([modifier]);
    }
    return result.finish();
  }
}

/** A string being built. Once it is too long, or there is no memory for it, what is appended is dropped. */
class Builder implements Value {
  constructor(
    readonly utf8: Inline<Pinned<Buf>>,
    /** In code units of the string that it becomes. */
    public remainingLength: usize,
    public hasOverflowed: boolean,
  ) {}

  static new(): Pinned<Builder> {
    "use inline";
    return new Builder(new Buf(), maxLength(), false);
  }

  reserve(this: Pinned<Builder>, length: usize, utf8Length: usize): boolean {
    "use inline";
    let hasOverflowed: boolean = this.hasOverflowed || length > this.remainingLength;
    if (!hasOverflowed) {
      this.utf8.reserve(utf8Length);
      hasOverflowed = false;
    }
    this.hasOverflowed = hasOverflowed;
    this.remainingLength = Math.max(this.remainingLength - length, 0);
    return !this.hasOverflowed;
  }

  append(this: Pinned<Builder>, ascii: Lasting<Bytes[]>): void {
    "use noinline";
    for (const piece of ascii) if (this.reserve(piece.length, piece.length)) this.utf8.add(piece);
  }

  appendName(this: Pinned<Builder>, name: EncodedSlice): void {
    const utf82 = encodedSliceToUtf8(name);
    if (this.reserve(name.len, utf8BytesSlice(utf82).length)) this.utf8.add(utf8BytesSlice(utf82));
  }

  appendEscaped(this: Pinned<Builder>, ascii: Bytes, isSyntax: (a: u8) => boolean): void {
    const x = ascii.length;
    let count = 0;
    for (const item of ascii) {
      if (!isSyntax(item)) continue;
      count++;
    }
    const length = x + count;
    if (!this.reserve(length, length)) return;
    for (const byte of ascii) {
      if (isSyntax(byte)) this.utf8.push(ch("\\"));
      this.utf8.push(byte);
    }
  }

  /** <https://urlpattern.spec.whatwg.org/#escape-a-regexp-string> */
  appendEscapedRegexp(this: Pinned<Builder>, ascii: Bytes): void {
    this.appendEscaped(ascii, byte => {
      switch (byte) {
        case 46:
        case 43:
        case 42:
        case 63:
        case 94:
        case 36:
        case 123:
        case 125:
        case 40:
        case 41:
        case 91:
        case 93:
        case 124:
        case 47:
        case 92:
          return true;
        default:
          return false;
      }
    });
  }

  /** <https://urlpattern.spec.whatwg.org/#escape-a-pattern-string> */
  appendEscapedPattern(this: Pinned<Builder>, ascii: Bytes): void {
    this.appendEscaped(ascii, byte => {
      switch (byte) {
        case 43:
        case 42:
        case 63:
        case 58:
        case 40:
        case 41:
        case 92:
        case 123:
        case 125:
          return true;
        default:
          return false;
      }
    });
  }

  finish(this: Pinned<Builder>): CoreString {
    if (this.hasOverflowed) throw new ThrownPatternError({ kind: PatternErrorKind.OutOfMemory });
    return allocated(cloneUtf8(this.utf8.bytes()));
  }
}

export function escapePatternString(ascii: Bytes): CoreString {
  "use inline";
  const result = Builder.new();
  result.appendEscapedPattern(ascii);
  return result.finish();
}

class Parser implements Value {
  constructor(
    readonly tokens: Inline<Pinned<Vec<TokenizerToken>>>,
    public index: usize,
    readonly encoding: Encoding,
    public pendingFixedValue: [usize, usize],
    readonly parts: Pinned<Parts>,
  ) {}

  value(this: Pinned<Parser>, token: TokenizerToken): EncodedSlice {
    return this.parts.inputAt(token.getValue());
  }

  text(this: Pinned<Parser>, fixedText: [usize, usize]): Text {
    const tokens = subarray(this.tokens.room, fixedText[0], fixedText[1]);
    if (!(tokens.length > 0 && tokens.length > 0)) return TEXT_EMPTY();
    const first = tokens[0];
    const last = tokens[tokens.length - 1];
    if (allFrom(1, tokens.length, i => tokens[i].kind === TokenType.Char)) {
      const from = first.getValue()[0];
      const to = last.getValue()[1];
      return { kind: TextKind.Borrowed, value: this.parts.inputAt([from, to]) };
    }
    const all = pinned(new Vec<EncodedSlice>());
    for (const token of tokens) {
      const kind = token.kind;
      if (!(kind === TokenType.Char || kind === TokenType.EscapedChar)) continue;
      all.push(this.value(token));
    }
    return { kind: TextKind.Owned, value: canonicalizeConcat(all.all()) };
  }

  addCanonicalText(this: Pinned<Parser>, fixedText: [usize, usize]): [usize, usize] {
    "use inline";
    const canonical = encodingCanonicalize(this.encoding, textGet(this.text(fixedText)));
    return this.parts.addText(textGet(canonical));
  }

  addFixedText(this: Pinned<Parser>, fixedText: [usize, usize], modifier: Modifier): void {
    if (fixedText[0] >= fixedText[1]) return;
    const value = this.addCanonicalText(fixedText);
    this.parts.list.push(
      new Part(/* kind */ PartType.FixedText, modifier, /* name */ [0, 0], value, /* prefix */ [0, 0], /* suffix */ [0, 0]),
    );
  }

  /** Nothing but `{` and `}` is between what is pending and `fixedText`. */
  appendToPendingFixedValue(this: Pinned<Parser>, fixedText: [usize, usize]): void {
    "use inline";
    if (this.pendingFixedValue[0] >= this.pendingFixedValue[1]) {
      this.pendingFixedValue = fixedText;
      return;
    }
    if (fixedText[0] < fixedText[1]) this.pendingFixedValue = [this.pendingFixedValue[0], fixedText[1]];
  }

  addPendingFixedValue(this: Pinned<Parser>): void {
    "use inline";
    const pending = this.pendingFixedValue;
    this.pendingFixedValue = [0, 0];
    this.addFixedText(pending, Modifier.None);
  }

  tryConsume(this: Pinned<Parser>, kind: TokenType): TokenizerToken | null {
    "use inline";
    const at = this.index;
    if (at >= this.tokens.length) return null;
    const token = this.tokens.room[at];
    if (token.kind !== kind) return null;
    this.index++;
    return token;
  }

  tryConsumeRegexpOrWildcard(this: Pinned<Parser>, name: TokenizerToken | null): TokenizerToken | null {
    const regexp = this.tryConsume(TokenType.Regexp);
    if (regexp === null && name === null) return this.tryConsume(TokenType.Asterisk);
    return regexp;
  }

  consumeModifier(this: Pinned<Parser>): Modifier {
    const token = this.tryConsume(TokenType.OtherModifier);
    if (token !== null) {
      if (encodedSliceEqAscii(this.value(token), letters("?"))) return Modifier.Optional;
      return Modifier.OneOrMore;
    }
    if (this.tryConsume(TokenType.Asterisk) !== null) return Modifier.ZeroOrMore;
    return Modifier.None;
  }

  consumeText(this: Pinned<Parser>): [usize, usize] {
    const start = this.index;
    while (this.tryConsume(TokenType.Char) !== null || this.tryConsume(TokenType.EscapedChar) !== null) {}
    return [start, this.index];
  }

  consumeRequired(this: Pinned<Parser>, kind: TokenType): void {
    if (this.tryConsume(kind) !== null) return;
    throw new ThrownPatternError({ kind: PatternErrorKind.Type, value: "Null token was produced when consuming a required token." });
  }

  /** <https://urlpattern.spec.whatwg.org/#add-a-part> */
  addPart(
    this: Pinned<Parser>,
    prefix: [usize, usize],
    name: TokenizerToken | null,
    regexpOrWildcard: TokenizerToken | null,
    suffix: [usize, usize],
    modifier: Modifier,
  ): void {
    const isFixedText = name === null && regexpOrWildcard === null;
    if (isFixedText && modifier === Modifier.None) {
      this.appendToPendingFixedValue(prefix);
      return;
    }
    this.addPendingFixedValue();
    if (isFixedText) {
      this.addFixedText(prefix, modifier);
      return;
    }
    let kind: PartType;
    let value: [usize, usize];
    if (regexpOrWildcard === null) {
      kind = PartType.SegmentWildcard;
      value = [0, 0];
    } else if (regexpOrWildcard !== null && regexpOrWildcard.kind === TokenType.Asterisk) {
      kind = PartType.FullWildcard;
      value = [0, 0];
    } else {
      if (regexpOrWildcard === null) unreachable();
      const regexp = this.value(regexpOrWildcard);
      if (encodedSliceEqAscii(regexp, this.parts.options.segmentWildcardRegexp)) {
        kind = PartType.SegmentWildcard;
        value = [0, 0];
      } else if (encodedSliceEqAscii(regexp, FULL_WILDCARD_REGEXP)) {
        kind = PartType.FullWildcard;
        value = [0, 0];
      } else {
        kind = PartType.Regexp;
        value = this.parts.addText(regexp);
      }
    }
    // Numbers do not repeat, and a name does not start with a digit.
    const name2 = name !== null ? this.value(name).byteSlice() : null;
    if (name2 !== null) {
      const found = this.parts.list.all().some(item => {
        if (item.kind === PartType.FixedText) return false;
        return isSame(this.parts.inputAt(item.name).byteSlice(), name2);
      });
      if (found) {
        throw new ThrownPatternError({
          kind: PatternErrorKind.Type,
          value: "Duplicate name token produced when adding to parser part list.",
        });
      }
    }
    const prefix2 = this.addCanonicalText(prefix);
    const suffix2 = this.addCanonicalText(suffix);
    this.parts.list.push(new Part(kind, modifier, name !== null ? name.getValue() : [0, 0], value, prefix2, suffix2));
  }

  parse(this: Pinned<Parser>): void {
    while (this.index < this.tokens.length) {
      const start = this.index;
      const charToken = this.tryConsume(TokenType.Char);
      let prefix: [usize, usize] = [start, this.index];
      const name = this.tryConsume(TokenType.Name);
      const regexpOrWildcard = this.tryConsumeRegexpOrWildcard(name);
      if (name !== null || regexpOrWildcard !== null) {
        const prefix2 = this.parts.options.prefix;
        const prefixCodePoint = prefix2 !== null ? repeated(prefix2, 1) : NOTHING;
        if (charToken !== null && !encodedSliceEqAscii(this.value(charToken), prefixCodePoint)) {
          const old = prefix;
          prefix = [0, 0];
          this.appendToPendingFixedValue(old);
        }
        this.addPendingFixedValue();
        const modifier = this.consumeModifier();
        this.addPart(prefix, name, regexpOrWildcard, [0, 0], modifier);
        continue;
      }
      if (charToken !== null || this.tryConsume(TokenType.EscapedChar) !== null) {
        this.appendToPendingFixedValue([start, this.index]);
        continue;
      }
      if (this.tryConsume(TokenType.Open) !== null) {
        const prefix = this.consumeText();
        const name = this.tryConsume(TokenType.Name);
        const regexpOrWildcard = this.tryConsumeRegexpOrWildcard(name);
        const suffix = this.consumeText();
        this.consumeRequired(TokenType.Close);
        const modifier = this.consumeModifier();
        this.addPart(prefix, name, regexpOrWildcard, suffix, modifier);
        continue;
      }
      this.addPendingFixedValue();
      this.consumeRequired(TokenType.End);
    }
  }
}
