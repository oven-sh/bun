"use on demand";
"use among threads";
import { bytesOf32, oneByte } from "../../../rust/buf.ts";
import { type Bytes, isSame } from "../../../rust/bytes.ts";
import { caught, failureOf, unreachable } from "../../../rust/core.ts";
import { fromU32 } from "../../../rust/integers.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { bitOf, bitsOf32, ch, letters } from "dough";
import { eqlAnyCaseInsensitiveAscii, eqlCaseInsensitiveAsciiCheckLength } from "../../bun-core/index.ts";
import { ThrownPrintErr } from "../../common/records.ts";
import { ownEql3 } from "../../common/traits.ts";
import { Feature as CssCompatFeature } from "../compat.ts";
import {
  CssTokenKind,
  DELIMITERS_BANG,
  DELIMITERS_COMMA,
  DELIMITERS_SEMICOLON,
  type Parser,
  ParserOptions,
  type ParserState,
  type Token,
  enumPropertyParse_UAEnvironmentVariable2,
  integer,
  parseHashColor,
  parserOptsRawUrlTokens,
  serializeDimension,
  toCss2,
  tokenIsParseError,
  tokenKind,
  tokenToCss,
} from "../css-parser.ts";
import {
  BasicParseErrorKindTag,
  Err,
  ParseError,
  ParserErrorKindTag,
  ParserErrorTag,
  PrinterErrorKind,
  ThrownParseErrorParserError,
  spareParseErrorParserError,
  thrownParseErrorParserError,
} from "../error.ts";
import {
  cssColorDeepClone,
  cssColorHash,
  customIdentHash,
  dashedIdentHash,
  f32DeepClone,
  f32Eql,
  f32Hash,
  genericsEqlCssEql_U8s,
  genericsHash_U8s,
  i32DeepClone,
  i32Eql,
  identHash,
  optionDeepClone_TokenList,
  optionEql,
  optionHash,
  uaEnvironmentVariableEql as genericsUaEnvironmentVariableEql,
  vecDeepClone,
  vecEql,
  vecHash,
} from "../generics.ts";
import { vendorPrefixOrNone } from "../index.ts";
import type { Feature as CssPrefixesFeature } from "../prefixes.ts";
import type { Printer } from "../printer.ts";
import { type AnimationName, animationNameDeepClone, animationNameEql, animationNameHash, animationNameToCss } from "./animation.ts";
import { type PropertyId, PropertyIdKind, propertyIdEq, propertyIdPrefix, propertyIdWithPrefix } from "./property-table.ts";
import type { Targets } from "../targets.ts";
import { type Angle, angleDeepClone, angleEql, angleHash, angleToCss, angleTryFromToken } from "../values/angle.ts";
import {
  COLOR_FALLBACK_KIND_LAB,
  COLOR_FALLBACK_KIND_P3,
  type ColorFallbackKind,
  ComponentParser,
  type CssColor,
  CssColorKind,
  HSL,
  OfHSL,
  clampUnitF32,
  cloneCssColor,
  colorFallbackKindLowest,
  cssColorEql,
  cssColorGetFallback,
  cssColorGetPossibleFallbacks,
  cssColorParse,
  cssColorToCss,
  parseHslHwbComponents,
  parseRgbComponents,
} from "../values/color.ts";
import {
  DashedIdentReference,
  customIdentEql,
  customIdentParse,
  dashedIdentEql,
  identEql,
  identToCss,
  newDashedIdent,
} from "../values/ident.ts";
import {
  type LengthValue,
  lengthValueDeepClone,
  lengthValueEql,
  lengthValueHash,
  lengthValueToUnitValue,
  lengthValueTryFromToken,
} from "../values/length.ts";
import { cssIntegerFnsParse, cssNumberFnsToCss } from "../values/number.ts";
import { percentageToCss } from "../values/percentage.ts";
import {
  type Resolution,
  resolutionDeepClone,
  resolutionEql,
  resolutionHash,
  resolutionToCss,
  resolutionTryFromToken,
} from "../values/resolution.ts";
import { type Time, timeDeepClone, timeEql, timeHash, timeToCss, timeTryFromToken } from "../values/time.ts";
import { type CssUrl, urlParse } from "../values/url.ts";
import type { Wyhash } from "../../wyhash/index.ts";

const IS_ALWAYS_VALID_TABLE: Lasting<Bytes[]> = [letters("initial"), letters("inherit"), letters("unset")];

const IS_RELATIVE_COLOR_TABLE: Lasting<Bytes[]> = [
  letters("rgb"),
  letters("rgba"),
  letters("hsl"),
  letters("hsla"),
  letters("hwb"),
  letters("lab"),
  letters("lch"),
  letters("oklab"),
  letters("oklch"),
  letters("color"),
];

const TRY_PARSE_COLOR_TOKEN_TABLE: Lasting<Bytes[]> = [
  letters("rgb"),
  letters("rgba"),
  letters("hsl"),
  letters("hsla"),
  letters("hwb"),
  letters("lab"),
  letters("lch"),
  letters("oklab"),
  letters("oklch"),
  letters("color"),
  letters("color-mix"),
  letters("light-dark"),
];

/**
 * Forwarder to `DashedIdentReference.parseWithOptions`. Honors
 * `options.cssModules.dashedIdents` and parses the
 * `from <specifier>` suffix when enabled.
 */
function dashedIdentRefParse(input: Pinned<Parser>, options: Pinned<ParserOptions>): DashedIdentReference {
  return DashedIdentReference.parseWithOptions(input, options);
}

/** Forwarder to `DashedIdentReference.toCss`. */
function dashedIdentRefToCss(this_: DashedIdentReference, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return this_.toCss(dest);
}

/** Inline of `CustomIdent.toCss`. */
function customIdentToCss(this_: Bytes, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  const m = dest.cssModule;
  const cssModuleCustomIdentsEnabled = m !== null && m.config.customIdents;
  return dest.writeIdent(this_, cssModuleCustomIdentsEnabled);
}

function tokenEql(self: Token, other: Token): boolean {
  let a: Bytes;
  let b: Bytes;
  arm: {
    switch (self.kind) {
      case CssTokenKind.Ident:
        if (other.kind === CssTokenKind.Ident) {
          const a2 = self.value;
          const otherB = other.value;
          a = a2;
          b = otherB;
          break arm;
        }
        break;
      case CssTokenKind.Function:
        if (other.kind === CssTokenKind.Function) {
          const a2 = self.value;
          const otherB = other.value;
          a = a2;
          b = otherB;
          break arm;
        }
        break;
      case CssTokenKind.AtKeyword:
        if (other.kind === CssTokenKind.AtKeyword) {
          const a2 = self.value;
          const otherB = other.value;
          a = a2;
          b = otherB;
          break arm;
        }
        break;
      case CssTokenKind.UnrestrictedHash:
        if (other.kind === CssTokenKind.UnrestrictedHash) {
          const a2 = self.value;
          const otherB = other.value;
          a = a2;
          b = otherB;
          break arm;
        }
        break;
      case CssTokenKind.IdHash:
        if (other.kind === CssTokenKind.IdHash) {
          const a2 = self.value;
          const otherB = other.value;
          a = a2;
          b = otherB;
          break arm;
        }
        break;
      case CssTokenKind.QuotedString:
        if (other.kind === CssTokenKind.QuotedString) {
          const a2 = self.value;
          const otherB = other.value;
          a = a2;
          b = otherB;
          break arm;
        }
        break;
      case CssTokenKind.BadString:
        if (other.kind === CssTokenKind.BadString) {
          const a2 = self.value;
          const otherB = other.value;
          a = a2;
          b = otherB;
          break arm;
        }
        break;
      case CssTokenKind.UnquotedUrl:
        if (other.kind === CssTokenKind.UnquotedUrl) {
          const a2 = self.value;
          const otherB = other.value;
          a = a2;
          b = otherB;
          break arm;
        }
        break;
      case CssTokenKind.BadUrl:
        if (other.kind === CssTokenKind.BadUrl) {
          const a2 = self.value;
          const otherB = other.value;
          a = a2;
          b = otherB;
          break arm;
        }
        break;
      case CssTokenKind.Whitespace:
        if (other.kind === CssTokenKind.Whitespace) {
          const a2 = self.value;
          const otherB = other.value;
          a = a2;
          b = otherB;
          break arm;
        }
        break;
      case CssTokenKind.Comment:
        if (other.kind === CssTokenKind.Comment) {
          const a2 = self.value;
          const otherB = other.value;
          a = a2;
          b = otherB;
          break arm;
        }
        break;
      case CssTokenKind.Delim:
        if (other.kind === CssTokenKind.Delim) return self.value === other.value;
        break;
      case CssTokenKind.Number:
        if (other.kind === CssTokenKind.Number) return self.value.eql(other.value);
        break;
      case CssTokenKind.Dimension:
        if (other.kind === CssTokenKind.Dimension) return self.value.eql(other.value);
        break;
      case CssTokenKind.Percentage:
        if (other.kind === CssTokenKind.Percentage) {
          const { hasSign: a, unitValue: a2, intValue: a3 } = self;
          const { hasSign: b, unitValue: b2, intValue: b3 } = other;
          return a === b && a2 === b2 && a3 === b3;
        }
        break;
      case CssTokenKind.Cdo:
        if (other.kind === CssTokenKind.Cdo) return true;
        break;
      case CssTokenKind.Cdc:
        if (other.kind === CssTokenKind.Cdc) return true;
        break;
      case CssTokenKind.IncludeMatch:
        if (other.kind === CssTokenKind.IncludeMatch) return true;
        break;
      case CssTokenKind.DashMatch:
        if (other.kind === CssTokenKind.DashMatch) return true;
        break;
      case CssTokenKind.PrefixMatch:
        if (other.kind === CssTokenKind.PrefixMatch) return true;
        break;
      case CssTokenKind.SuffixMatch:
        if (other.kind === CssTokenKind.SuffixMatch) return true;
        break;
      case CssTokenKind.SubstringMatch:
        if (other.kind === CssTokenKind.SubstringMatch) return true;
        break;
      case CssTokenKind.Colon:
        if (other.kind === CssTokenKind.Colon) return true;
        break;
      case CssTokenKind.Semicolon:
        if (other.kind === CssTokenKind.Semicolon) return true;
        break;
      case CssTokenKind.Comma:
        if (other.kind === CssTokenKind.Comma) return true;
        break;
      case CssTokenKind.OpenSquare:
        if (other.kind === CssTokenKind.OpenSquare) return true;
        break;
      case CssTokenKind.CloseSquare:
        if (other.kind === CssTokenKind.CloseSquare) return true;
        break;
      case CssTokenKind.OpenParen:
        if (other.kind === CssTokenKind.OpenParen) return true;
        break;
      case CssTokenKind.CloseParen:
        if (other.kind === CssTokenKind.CloseParen) return true;
        break;
      case CssTokenKind.OpenCurly:
        if (other.kind === CssTokenKind.OpenCurly) return true;
        break;
      case CssTokenKind.CloseCurly:
        if (other.kind === CssTokenKind.CloseCurly) return true;
        break;
    }
    return false;
  }
  return isSame(a, b);
}

function tokenHash(self: Token, hasher: Pinned<Wyhash>): void {
  // `Token.kind() as u32` gives a stable per-variant discriminant.
  hasher.update(bytesOf32(tokenKind(self)));
  let v: Bytes;
  switch (self.kind) {
    case CssTokenKind.Ident:
      v = self.value;
      break;
    case CssTokenKind.Function:
      v = self.value;
      break;
    case CssTokenKind.AtKeyword:
      v = self.value;
      break;
    case CssTokenKind.UnrestrictedHash:
      v = self.value;
      break;
    case CssTokenKind.IdHash:
      v = self.value;
      break;
    case CssTokenKind.QuotedString:
      v = self.value;
      break;
    case CssTokenKind.BadString:
      v = self.value;
      break;
    case CssTokenKind.UnquotedUrl:
      v = self.value;
      break;
    case CssTokenKind.BadUrl:
      v = self.value;
      break;
    case CssTokenKind.Whitespace:
      v = self.value;
      break;
    case CssTokenKind.Comment:
      v = self.value;
      break;
    case CssTokenKind.Delim:
      hasher.update(bytesOf32(self.value));
      return;
    case CssTokenKind.Number:
      self.value.hash(hasher);
      return;
    case CssTokenKind.Dimension:
      self.value.hash(hasher);
      return;
    case CssTokenKind.Percentage: {
      const { hasSign, unitValue, intValue } = self;
      hasher.update(oneByte(bitOf(hasSign)));
      hasher.update(bytesOf32(bitsOf32(unitValue)));
      if (intValue !== null) {
        hasher.update(bytesOf32(intValue >>> 0));
        return;
      }
      return;
    }
    default:
      return;
  }
  hasher.update(v);
}

/** PERF: nullable optimization */
export class TokenList implements Value {
  constructor(readonly v: Inline<Pinned<Vec<TokenOrValue>>>) {}

  moved(): TokenList {
    return new TokenList(this.v.moved());
  }

  become(this: Pinned<TokenList>, other: TokenList): void {
    this.v.become(other.v);
  }

  deepClone(this: Pinned<TokenList>): TokenList {
    "use inline";
    return new TokenList(vecDeepClone(this.v, tokenOrValueDeepClone));
  }

  static default(): TokenList {
    return new TokenList(new Vec<TokenOrValue>());
  }

  eql(this: Pinned<TokenList>, other: Pinned<TokenList>): boolean {
    return vecEql(this.v, other.v, tokenOrValueEql);
  }

  hash(this: Pinned<TokenList>, hasher: Pinned<Wyhash>): void {
    "use inline";
    vecHash(this.v, hasher);
  }

  toCss(this: Pinned<TokenList>, dest: Pinned<Printer>): true | ThrownPrintErr {
    if (!dest.minify && this.v.length === 1 && tokenOrValueIsWhitespace(this.v.room[0])) return true;
    // A blank can mean something (`.a .b`, `type(<number>)`): only the stored ones print.
    const all = this.v.all();
    for (let i = 0; i < all.length; i++) {
      const tokenOrValue = all[i];
      switch (tokenOrValue.kind) {
        case TokenOrValueKind.Color: {
          const color = tokenOrValue.value;
          const result = cssColorToCss(color, dest);
          if (result instanceof ThrownPrintErr) return result;
          break;
        }
        case TokenOrValueKind.UnresolvedColor: {
          const color = tokenOrValue.value;
          const result = unresolvedColorToCss(color, dest);
          if (result instanceof ThrownPrintErr) return result;
          break;
        }
        case TokenOrValueKind.Url: {
          const url = tokenOrValue.value;
          const result = url.toCss(dest);
          if (result instanceof ThrownPrintErr) return result;
          break;
        }
        case TokenOrValueKind.Var: {
          const var_ = tokenOrValue.value;
          const result = var_.toCss(dest);
          if (result instanceof ThrownPrintErr) return result;
          break;
        }
        case TokenOrValueKind.Env: {
          const env = tokenOrValue.value;
          const result = env.toCss(dest);
          if (result instanceof ThrownPrintErr) return result;
          break;
        }
        case TokenOrValueKind.Function: {
          const result = tokenOrValue.value.toCss(dest);
          if (result instanceof ThrownPrintErr) return result;
          break;
        }
        case TokenOrValueKind.Length: {
          // Do not serialize unitless zero lengths in custom properties as it may break calc().
          const [value, unit] = lengthValueToUnitValue(tokenOrValue.value);
          const result = serializeDimension(value, unit, dest);
          if (result instanceof ThrownPrintErr) return result;
          break;
        }
        case TokenOrValueKind.Angle: {
          const result = angleToCss(tokenOrValue.value, dest);
          if (result instanceof ThrownPrintErr) return result;
          break;
        }
        case TokenOrValueKind.Time: {
          const result = timeToCss(tokenOrValue.value, dest);
          if (result instanceof ThrownPrintErr) return result;
          break;
        }
        case TokenOrValueKind.Resolution: {
          const result = resolutionToCss(tokenOrValue.value, dest);
          if (result instanceof ThrownPrintErr) return result;
          break;
        }
        case TokenOrValueKind.DashedIdent: {
          const result = dest.writeDashedIdent(tokenOrValue.value);
          if (result instanceof ThrownPrintErr) return result;
          break;
        }
        case TokenOrValueKind.AnimationName: {
          const result = animationNameToCss(tokenOrValue.value, dest);
          if (result instanceof ThrownPrintErr) return result;
          break;
        }
        case TokenOrValueKind.RawNumber: {
          const number = tokenOrValue.value;
          const result = rawNumberToCss(number, dest);
          if (result instanceof ThrownPrintErr) return result;
          break;
        }
        case TokenOrValueKind.Token: {
          const token = tokenOrValue.value;
          matched2: {
            switch (token.kind) {
              case CssTokenKind.Whitespace:
                if (dest.minify && this.canOmitWhitespace(i)) break matched2;
                break;
              case CssTokenKind.Comma: {
                const result = dest.delim(ch(","), false);
                if (result instanceof ThrownPrintErr) return result;
                break matched2;
              }
              case CssTokenKind.Dimension: {
                const dim = token.value;
                const result = serializeDimension(dim.num.value, dim.unit, dest);
                if (result instanceof ThrownPrintErr) return result;
                break matched2;
              }
              case CssTokenKind.Number: {
                const result = cssNumberFnsToCss(token.value.value, dest);
                if (result instanceof ThrownPrintErr) return result;
                break matched2;
              }
            }
            const result = tokenToCss(token, dest);
            if (result instanceof ThrownPrintErr) return result;
          }
          break;
        }
      }
    }
    return true;
  }

  /** Whether the items around the blank at `i` read the same without it. */
  canOmitWhitespace(this: Pinned<TokenList>, i: usize): boolean {
    const at = i + 1;
    if (!(i > 0 && at < this.v.length)) return false;
    const prev = this.v.room[i - 1];
    const next = this.v.room[at];
    // calc() needs the blanks around `+` and `-`.
    // `/*` and `*/` delimit a comment, `*=` is one token.
    const x = prev.kind === TokenOrValueKind.Token && prev.value.kind === CssTokenKind.Delim ? fromU32(prev.value.value) : null;
    const nextX = next.kind === TokenOrValueKind.Token && next.value.kind === CssTokenKind.Delim ? fromU32(next.value.value) : null;
    if ((x !== null && (x === ch("+") || x === ch("-"))) || (nextX !== null && (nextX === ch("+") || nextX === ch("-")))) return false;
    if (
      (x !== null && x === ch("/") && nextX !== null && nextX === ch("*")) ||
      (x !== null && x === ch("*") && nextX !== null && (nextX === ch("/") || nextX === ch("=")))
    )
      return false;
    if (x !== null && x === ch("/") && next.kind === TokenOrValueKind.Token && next.value.kind === CssTokenKind.SubstringMatch)
      return false;
    if ((x !== null && (x === ch("*") || x === ch("/"))) || (nextX !== null && (nextX === ch("*") || nextX === ch("/")))) return true;
    if (
      prev.kind === TokenOrValueKind.Token &&
      (prev.value.kind === CssTokenKind.CloseParen ||
        prev.value.kind === CssTokenKind.CloseSquare ||
        prev.value.kind === CssTokenKind.CloseCurly)
    )
      return true;
    if (
      next.kind === TokenOrValueKind.Token &&
      (next.value.kind === CssTokenKind.CloseParen ||
        next.value.kind === CssTokenKind.CloseSquare ||
        next.value.kind === CssTokenKind.CloseCurly)
    )
      return true;
    return (
      prev.kind === TokenOrValueKind.Var ||
      prev.kind === TokenOrValueKind.Env ||
      prev.kind === TokenOrValueKind.Function ||
      (prev.kind === TokenOrValueKind.Token &&
        (prev.value.kind === CssTokenKind.OpenParen ||
          prev.value.kind === CssTokenKind.OpenSquare ||
          prev.value.kind === CssTokenKind.OpenCurly))
    );
  }

  toCssRaw(this: Pinned<TokenList>, dest: Pinned<Printer>): true | ThrownPrintErr {
    for (const tokenOrValue of this.v.all()) {
      if (tokenOrValue.kind === TokenOrValueKind.Token) {
        const token = tokenOrValue.value;
        const result = tokenToCss(token, dest);
        if (result instanceof ThrownPrintErr) return result;
      } else if (tokenOrValue.kind === TokenOrValueKind.RawNumber) {
        const number = tokenOrValue.value;
        const result = rawNumberToCss(number, dest);
        if (result instanceof ThrownPrintErr) return result;
      } else {
        dest.errorKind = new Err<PrinterErrorKind>(PrinterErrorKind.fmt_error, null);
        return new ThrownPrintErr(true);
      }
    }
    return true;
  }

  static parse(input: Pinned<Parser>, options: Pinned<ParserOptions>, depth: usize): TokenList {
    const tokens = pinned(new Vec<TokenOrValue>());
    TokenList.parseInto(input, tokens, options, depth);
    // Slice off leading and trailing whitespace if there are at least two tokens.
    // If there is only one token, we must preserve it. e.g. `--foo: ;` is valid.
    if (tokens.length >= 2) {
      if (tokenOrValueIsWhitespace(tokens.room[tokens.length - 1])) tokens.length > 0 ? tokens.pop() : null;
      if (tokenOrValueIsWhitespace(tokens.room[0])) tokens.remove(0);
    }
    return new TokenList(tokens.moved());
  }

  static parseRaw(input: Pinned<Parser>, tokens: Pinned<Vec<TokenOrValue>>, options: Pinned<ParserOptions>, depth: usize): void {
    if (depth > 500) throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.maximum_nesting_depth }));
    for (;;) {
      const state = input.state();
      const result = caught(() => input.nextIncludingWhitespace(), ThrownParseErrorParserError, spareParseErrorParserError);
      if (!!(result instanceof ThrownParseErrorParserError)) break;
      const token = result;
      if (token.kind === CssTokenKind.OpenParen || token.kind === CssTokenKind.OpenSquare || token.kind === CssTokenKind.OpenCurly) {
        let closingDelimiter: Token;
        switch (token.kind) {
          case CssTokenKind.OpenParen:
            closingDelimiter = { kind: CssTokenKind.CloseParen };
            break;
          case CssTokenKind.OpenSquare:
            closingDelimiter = { kind: CssTokenKind.CloseSquare };
            break;
          case CssTokenKind.OpenCurly:
            closingDelimiter = { kind: CssTokenKind.CloseCurly };
            break;
          default:
            unreachable();
        }
        tokens.push({ kind: TokenOrValueKind.Token, value: token });
        input.parseNestedBlockAParserVoid(input2 => {
          TokenList.parseRaw(input2, tokens, options, depth + 1);
        });
        tokens.push({ kind: TokenOrValueKind.Token, value: closingDelimiter });
      } else if (token.kind === CssTokenKind.Function) {
        tokens.push({ kind: TokenOrValueKind.Token, value: token });
        input.parseNestedBlockAParserVoid(input2 => {
          TokenList.parseRaw(input2, tokens, options, depth + 1);
        });
        tokens.push({ kind: TokenOrValueKind.Token, value: { kind: CssTokenKind.CloseParen } });
      } else {
        if (tokenIsParseError(token)) {
          throw thrownParseErrorParserError(
            new ParseError(
              { kind: ParserErrorKindTag.basic, value: { kind: BasicParseErrorKindTag.unexpected_token, value: token } },
              state.sourceLocation(),
            ),
          );
        }
        const text = input.rawNumberText();
        tokens.push(text !== null ? { kind: TokenOrValueKind.RawNumber, value: text } : { kind: TokenOrValueKind.Token, value: token });
      }
    }
  }

  static parseInto(input: Pinned<Parser>, tokens: Pinned<Vec<TokenOrValue>>, options: Pinned<ParserOptions>, depth: usize): void {
    const result = failureOf(() => TokenList.parseIntoImpl(input, tokens, options, depth), ThrownParseErrorParserError);
    // See `ParserInput.tokenListParseFailures`.
    if (result instanceof ThrownParseErrorParserError) input.noteTokenListParseFailure();
    if (result instanceof ThrownParseErrorParserError) throw result;
  }

  static parseIntoImpl(input: Pinned<Parser>, tokens: Pinned<Vec<TokenOrValue>>, options: Pinned<ParserOptions>, depth: usize): void {
    if (depth > 500) throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.maximum_nesting_depth }));
    for (;;) {
      const state = input.state();
      const result = caught(() => input.nextIncludingWhitespaceAndComments(), ThrownParseErrorParserError, spareParseErrorParserError);
      if (!!(result instanceof ThrownParseErrorParserError)) break;
      const tok = result;
      // Clone the token so we can call &mut methods on `input` below.
      matched: {
        let h: Bytes;
        switch (tok.kind) {
          case CssTokenKind.Whitespace:
          case CssTokenKind.Comment: {
            // A run of whitespace and comments is one space, or nothing next to a comma.
            const tokenOrValue = tokens.length > 0 ? tokens.room[tokens.length - 1] : null;
            if (!(
              tokenOrValue !== null &&
              tokenOrValue.kind === TokenOrValueKind.Token &&
              (tokenOrValue.value.kind === CssTokenKind.Whitespace || tokenOrValue.value.kind === CssTokenKind.Comma)
            )) {
              tokens.push({ kind: TokenOrValueKind.Token, value: { kind: CssTokenKind.Whitespace, value: letters(" ") } });
            }
            continue;
          }
          case CssTokenKind.Comma:
            if (tokens.length > 0 && tokenOrValueIsWhitespace(tokens.room[tokens.length - 1])) tokens.length > 0 ? tokens.pop() : null;
            break matched;
          case CssTokenKind.Function: {
            const f = tok.value;
            // Attempt to parse embedded color values into hex tokens.
            const color = tryParseColorToken(f, state, input);
            if (color !== null) {
              tokens.push({ kind: TokenOrValueKind.Color, value: color });
              continue;
            }
            const failuresBefore = input.input.tokenListParseFailures;
            const result = caught(
              () => input.tryParse<UnresolvedColor>(i => unresolvedColorParse(i, f, options, depth)),
              ThrownParseErrorParserError,
            );
            if (!(result instanceof ThrownParseErrorParserError)) {
              const color = result;
              tokens.push({ kind: TokenOrValueKind.UnresolvedColor, value: color });
              continue;
            }
            const err = result.error;
            // The attempt failed inside one of its token-list
            // arguments (an rgb()/hsl() alpha or a light-dark()
            // half). Those tokens fail the same way under every
            // alternative below, so propagate instead of
            // falling through: re-parsing the arguments once
            // per alternative is exponential in the nesting
            // depth when such functions are nested.
            if (input.input.tokenListParseFailures !== failuresBefore) throw new ThrownParseErrorParserError(err);
            if (eqlCaseInsensitiveAsciiCheckLength(f, letters("url")) && !parserOptsRawUrlTokens(input.flags)) {
              input.reset(state);
              tokens.push({ kind: TokenOrValueKind.Url, value: urlParse(input) });
            } else if (eqlCaseInsensitiveAsciiCheckLength(f, letters("var"))) {
              const var_ = input.parseNestedBlock((input2): TokenOrValue => {
                const thevar = Variable.parse(input2, options, depth + 1);
                return { kind: TokenOrValueKind.Var, value: thevar };
              });
              tokens.push(var_);
            } else if (eqlCaseInsensitiveAsciiCheckLength(f, letters("env"))) {
              const env = input.parseNestedBlock((input2: Pinned<Parser>): TokenOrValue => {
                const env2 = pinned(EnvironmentVariable.parseNested(input2, options, depth + 1));
                return { kind: TokenOrValueKind.Env, value: env2 };
              });
              tokens.push(env);
            } else {
              const arguments_ = pinned(
                input.parseNestedBlock_2((input: Pinned<Parser>): Pinned<TokenList> => TokenList.parse(input, options, depth + 1)),
              );
              tokens.push({ kind: TokenOrValueKind.Function, value: new CustomFunction(f, arguments_.moved()) });
            }
            continue;
          }
          case CssTokenKind.UnrestrictedHash:
            h = tok.value;
            break;
          case CssTokenKind.IdHash:
            h = tok.value;
            break;
          case CssTokenKind.UnquotedUrl:
            if (!parserOptsRawUrlTokens(input.flags)) {
              input.reset(state);
              tokens.push({ kind: TokenOrValueKind.Url, value: urlParse(input) });
              continue;
            }
            break matched;
          case CssTokenKind.Ident: {
            const name = tok.value;
            const ident = newDashedIdent(name);
            if (ident !== null) {
              tokens.push({ kind: TokenOrValueKind.DashedIdent, value: ident });
              continue;
            }
            if (eqlCaseInsensitiveAsciiCheckLength(name, letters("revert-rule"))) input.noteMayRevertRule();
            break matched;
          }
          case CssTokenKind.OpenParen:
          case CssTokenKind.OpenSquare:
          case CssTokenKind.OpenCurly: {
            let closingDelimiter: Token;
            switch (tok.kind) {
              case CssTokenKind.OpenParen:
                closingDelimiter = { kind: CssTokenKind.CloseParen };
                break;
              case CssTokenKind.OpenSquare:
                closingDelimiter = { kind: CssTokenKind.CloseSquare };
                break;
              case CssTokenKind.OpenCurly:
                closingDelimiter = { kind: CssTokenKind.CloseCurly };
                break;
              default:
                unreachable();
            }
            tokens.push({ kind: TokenOrValueKind.Token, value: tok });
            input.parseNestedBlockAParserVoid((input2: Pinned<Parser>): void => {
              TokenList.parseInto(input2, tokens, options, depth + 1);
            });
            tokens.push({ kind: TokenOrValueKind.Token, value: closingDelimiter });
            continue;
          }
          case CssTokenKind.Number:
          case CssTokenKind.Percentage: {
            const text = input.rawNumberText();
            if (text !== null) {
              tokens.push({ kind: TokenOrValueKind.RawNumber, value: text });
              continue;
            }
            break matched;
          }
          case CssTokenKind.Dimension: {
            const text = input.rawNumberText();
            let value: TokenOrValue;
            if (text !== null) {
              value = { kind: TokenOrValueKind.RawNumber, value: text };
            } else {
              const length = lengthValueTryFromToken(tok);
              if (length !== null) {
                value = { kind: TokenOrValueKind.Length, value: length };
              } else {
                const angle = angleTryFromToken(tok);
                if (angle !== null) {
                  value = { kind: TokenOrValueKind.Angle, value: angle };
                } else {
                  const time = timeTryFromToken(tok);
                  if (time !== null) {
                    value = { kind: TokenOrValueKind.Time, value: time };
                  } else {
                    const resolution = resolutionTryFromToken(tok);
                    if (resolution !== null) value = { kind: TokenOrValueKind.Resolution, value: resolution };
                    else value = { kind: TokenOrValueKind.Token, value: tok };
                  }
                }
              }
            }
            tokens.push(value);
            continue;
          }
          default:
            break matched;
        }
        const rgba = parseHashColor(h);
        if (rgba === null) tokens.push({ kind: TokenOrValueKind.Token, value: { kind: CssTokenKind.UnrestrictedHash, value: h } });
        else tokens.push({ kind: TokenOrValueKind.Color, value: { kind: CssColorKind.Rgba, value: rgba } });
        continue;
      }
      if (tokenIsParseError(tok)) {
        throw thrownParseErrorParserError(
          new ParseError(
            { kind: ParserErrorKindTag.basic, value: { kind: BasicParseErrorKindTag.unexpected_token, value: tok } },
            state.sourceLocation(),
          ),
        );
      }
      tokens.push({ kind: TokenOrValueKind.Token, value: tok });
    }
  }

  getFallback(this: Pinned<TokenList>, kind: ColorFallbackKind): TokenList {
    const tokens = pinned(TokenList.default());
    tokens.v.reserve(this.v.length);
    for (const old of this.v.all()) {
      let new_: TokenOrValue;
      switch (old.kind) {
        case TokenOrValueKind.Color: {
          const color = old.value;
          new_ = { kind: TokenOrValueKind.Color, value: cssColorGetFallback(color, kind) };
          break;
        }
        case TokenOrValueKind.Function:
          new_ = { kind: TokenOrValueKind.Function, value: old.value.getFallback(kind) };
          break;
        case TokenOrValueKind.Var:
          new_ = { kind: TokenOrValueKind.Var, value: old.value.getFallback(kind) };
          break;
        case TokenOrValueKind.Env:
          new_ = { kind: TokenOrValueKind.Env, value: old.value.getFallback(kind) };
          break;
        default:
          new_ = tokenOrValueDeepClone(old);
      }
      tokens.v.push(new_);
    }
    return tokens.moved();
  }

  getFallbacks(this: Pinned<TokenList>, targets: Pinned<Targets>): [Pinned<TokenList> | null, Pinned<TokenList> | null] {
    // Get the full list of possible fallbacks, and remove the lowest one, which will replace
    // the original declaration. The remaining fallbacks need to be added as @supports rules.
    let fallbacks: ColorFallbackKind = this.getNecessaryFallbacks(targets);
    const lowestFallback = colorFallbackKindLowest(fallbacks);
    fallbacks &= ~lowestFallback & 255;
    const kind = COLOR_FALLBACK_KIND_P3 as u8;
    const tokenList: Pinned<TokenList> | null = (fallbacks & kind) === kind ? this.getFallback(kind) : null;
    const kind2 = COLOR_FALLBACK_KIND_LAB as u8;
    const tokenList2: Pinned<TokenList> | null = (fallbacks & kind2) === kind2 ? this.getFallback(kind2) : null;
    if (lowestFallback !== 0) {
      const all = this.v.all();
      for (let i = 0; i < all.length; i++) {
        const item = all[i];
        switch (item.kind) {
          case TokenOrValueKind.Color: {
            let color = item.value;
            color = cssColorGetFallback(color, lowestFallback);
            all[i] = { kind: TokenOrValueKind.Color, value: color } as TokenOrValue;
            break;
          }
          case TokenOrValueKind.Function: {
            const f = item.value;
            f.become(f.getFallback(lowestFallback));
            break;
          }
          case TokenOrValueKind.Var: {
            const v = item.value;
            const fallback = v.fallback;
            if (fallback !== null) fallback.become(fallback.getFallback(lowestFallback));
            break;
          }
          case TokenOrValueKind.Env: {
            const fallback = item.value.fallback;
            if (fallback !== null) fallback.become(fallback.getFallback(lowestFallback));
            break;
          }
        }
      }
    }
    return [tokenList, tokenList2];
  }

  getNecessaryFallbacks(this: Pinned<TokenList>, targets: Pinned<Targets>): ColorFallbackKind {
    let fallbacks: ColorFallbackKind = 0;
    for (const tokenOrValue of this.v.all()) {
      switch (tokenOrValue.kind) {
        case TokenOrValueKind.Color: {
          const color = tokenOrValue.value;
          const other = cssColorGetPossibleFallbacks(color, targets);
          fallbacks |= other;
          continue;
        }
        case TokenOrValueKind.Function: {
          const f = tokenOrValue.value;
          if (!f.isRelativeColor()) {
            const other = f.arguments_.getNecessaryFallbacks(targets);
            fallbacks |= other;
            continue;
          }
          break;
        }
        case TokenOrValueKind.Var: {
          const fallback = tokenOrValue.value.fallback;
          if (fallback !== null) {
            const other = fallback.getNecessaryFallbacks(targets);
            fallbacks |= other;
          }
          continue;
        }
        case TokenOrValueKind.Env: {
          const fallback = tokenOrValue.value.fallback;
          if (fallback !== null) {
            const other = fallback.getNecessaryFallbacks(targets);
            fallbacks |= other;
          }
          continue;
        }
      }
    }
    return fallbacks;
  }

  isAnyKeyword(this: Pinned<TokenList>, keywords: Lasting<Bytes[]>): boolean {
    const item = this.v.length === 1 ? this.v.room[0] : null;
    if (this.v.length === 1 && item !== null && item.kind === TokenOrValueKind.Token && item.value.kind === CssTokenKind.Ident) {
      const ident = item.value.value;
      if (eqlAnyCaseInsensitiveAscii(ident, keywords)) return true;
    }
    return false;
  }

  hasVarOrEnv(this: Pinned<TokenList>): boolean {
    const all: Lasting<TokenOrValue[]> = this.v.all();
    let found: boolean = false;
    for (const item of all) {
      let holds: boolean;
      matched: {
        switch (item.kind) {
          case TokenOrValueKind.Var:
          case TokenOrValueKind.Env:
            holds = true;
            break matched;
          case TokenOrValueKind.Function:
            holds = item.value.arguments_.hasVarOrEnv();
            break matched;
          case TokenOrValueKind.UnresolvedColor:
            if (item.value.kind === UnresolvedColorKind.RGB || item.value.kind === UnresolvedColorKind.HSL) {
              holds = item.value.alpha.hasVarOrEnv();
              break matched;
            }
            if (item.value.kind === UnresolvedColorKind.LightDark) {
              const { light, dark } = item.value;
              holds = light.hasVarOrEnv() || dark.hasVarOrEnv();
              break matched;
            }
            break;
        }
        holds = false;
      }
      if (holds) {
        found = true;
        break;
      }
    }
    return found;
  }

  clone(this: Pinned<TokenList>): TokenList {
    "use inline";
    return new TokenList(vecOf(this.v.all().map(x => tokenOrValueClone(x))));
  }
}

function unresolvedColorDeepClone(self: UnresolvedColor): UnresolvedColor {
  switch (self.kind) {
    case UnresolvedColorKind.RGB: {
      const { r, g, b, alpha } = self;
      return {
        kind: UnresolvedColorKind.RGB,
        r: f32DeepClone(r),
        g: f32DeepClone(g),
        b: f32DeepClone(b),
        alpha: pinned(alpha.deepClone()),
      };
    }
    case UnresolvedColorKind.HSL: {
      const { h, s, l, alpha } = self;
      return {
        kind: UnresolvedColorKind.HSL,
        h: f32DeepClone(h),
        s: f32DeepClone(s),
        l: f32DeepClone(l),
        alpha: pinned(alpha.deepClone()),
      };
    }
    case UnresolvedColorKind.LightDark: {
      const { light, dark } = self;
      return { kind: UnresolvedColorKind.LightDark, light: pinned(light.deepClone()), dark: pinned(dark.deepClone()) };
    }
  }
}

function unresolvedColorEql(self: UnresolvedColor, other: UnresolvedColor): boolean {
  if (self.kind === UnresolvedColorKind.RGB && other.kind === UnresolvedColorKind.RGB) {
    const { r: lR, g: lG, b: lB, alpha: lAlpha } = self;
    const { r: rR, g: rG, b: rB, alpha: rAlpha } = other;
    return f32Eql(lR, rR) && f32Eql(lG, rG) && f32Eql(lB, rB) && lAlpha.eql(rAlpha);
  }
  if (self.kind === UnresolvedColorKind.HSL && other.kind === UnresolvedColorKind.HSL) {
    const { h: lH, s: lS, l: lL, alpha: lAlpha } = self;
    const { h: rH, s: rS, l: rL, alpha: rAlpha } = other;
    return f32Eql(lH, rH) && f32Eql(lS, rS) && f32Eql(lL, rL) && lAlpha.eql(rAlpha);
  }
  if (self.kind === UnresolvedColorKind.LightDark && other.kind === UnresolvedColorKind.LightDark) {
    const { light: lLight, dark: lDark } = self;
    const { light: rLight, dark: rDark } = other;
    return lLight.eql(rLight) && lDark.eql(rDark);
  }
  return false;
}

function unresolvedColorHash(self: UnresolvedColor, hasher: Pinned<Wyhash>): void {
  switch (self.kind) {
    case UnresolvedColorKind.RGB: {
      const { r, g, b, alpha } = self;
      hasher.update(bytesOf32(0));
      f32Hash(r, hasher);
      f32Hash(g, hasher);
      f32Hash(b, hasher);
      alpha.hash(hasher);
      return;
    }
    case UnresolvedColorKind.HSL: {
      const { h, s, l, alpha } = self;
      hasher.update(bytesOf32(1));
      f32Hash(h, hasher);
      f32Hash(s, hasher);
      f32Hash(l, hasher);
      alpha.hash(hasher);
      return;
    }
    case UnresolvedColorKind.LightDark: {
      const { light, dark } = self;
      hasher.update(bytesOf32(2));
      light.hash(hasher);
      dark.hash(hasher);
      return;
    }
  }
}

/**
 * A color value with an unresolved alpha value (e.g. a variable).
 * These can be converted from the modern slash syntax to older comma syntax.
 * This can only be done when the only unresolved component is the alpha
 * since variables can resolve to multiple tokens.
 */
const enum UnresolvedColorKind {
  /** An rgb() color. */
  RGB,
  /** An hsl() color. */
  HSL,
  /** The light-dark() function. */
  LightDark,
}
type UnresolvedColor =
  | { readonly kind: UnresolvedColorKind.RGB; readonly r: f32; readonly g: f32; readonly b: f32; readonly alpha: Pinned<TokenList> }
  | { readonly kind: UnresolvedColorKind.HSL; readonly h: f32; readonly s: f32; readonly l: f32; readonly alpha: Pinned<TokenList> }
  | { readonly kind: UnresolvedColorKind.LightDark; readonly light: Pinned<TokenList>; readonly dark: Pinned<TokenList> };

function unresolvedColorToCss(self: UnresolvedColor, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self.kind) {
    case UnresolvedColorKind.RGB: {
      const { r, g, b, alpha } = self;
      if (dest.targets.shouldCompileSame(CssCompatFeature.SpaceSeparatedColorNotation)) {
        const result = dest.writeStrString("rgba(");
        if (result instanceof ThrownPrintErr) return result;
        const integer2 = integer(conv(r), dest);
        if (integer2 instanceof ThrownPrintErr) return integer2;
        const delim = dest.delim(ch(","), false);
        if (delim instanceof ThrownPrintErr) return delim;
        const integer3 = integer(conv(g), dest);
        if (integer3 instanceof ThrownPrintErr) return integer3;
        const destDelim = dest.delim(ch(","), false);
        if (destDelim instanceof ThrownPrintErr) return destDelim;
        const integer4 = integer(conv(b), dest);
        if (integer4 instanceof ThrownPrintErr) return integer4;
        const delim2 = dest.delim(ch(","), false);
        if (delim2 instanceof ThrownPrintErr) return delim2;
        const css = alpha.toCss(dest);
        if (css instanceof ThrownPrintErr) return css;
        return dest.writeChar(ch(")"));
      }
      const result = dest.writeStrString("rgb(");
      if (result instanceof ThrownPrintErr) return result;
      const integer2 = integer(conv(r), dest);
      if (integer2 instanceof ThrownPrintErr) return integer2;
      const writeChar = dest.writeChar(ch(" "));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      const integer3 = integer(conv(g), dest);
      if (integer3 instanceof ThrownPrintErr) return integer3;
      const destWriteChar = dest.writeChar(ch(" "));
      if (destWriteChar instanceof ThrownPrintErr) return destWriteChar;
      const integer4 = integer(conv(b), dest);
      if (integer4 instanceof ThrownPrintErr) return integer4;
      const delim = dest.delim(ch("/"), true);
      if (delim instanceof ThrownPrintErr) return delim;
      const css = alpha.toCss(dest);
      if (css instanceof ThrownPrintErr) return css;
      return dest.writeChar(ch(")"));
    }
    case UnresolvedColorKind.HSL: {
      const { h, s, l, alpha } = self;
      if (dest.targets.shouldCompileSame(CssCompatFeature.SpaceSeparatedColorNotation)) {
        const result = dest.writeStrString("hsla(");
        if (result instanceof ThrownPrintErr) return result;
        const css = cssNumberFnsToCss(h, dest);
        if (css instanceof ThrownPrintErr) return css;
        const delim = dest.delim(ch(","), false);
        if (delim instanceof ThrownPrintErr) return delim;
        const css2 = percentageToCss(s, dest);
        if (css2 instanceof ThrownPrintErr) return css2;
        const destDelim = dest.delim(ch(","), false);
        if (destDelim instanceof ThrownPrintErr) return destDelim;
        const css3 = percentageToCss(l, dest);
        if (css3 instanceof ThrownPrintErr) return css3;
        const delim2 = dest.delim(ch(","), false);
        if (delim2 instanceof ThrownPrintErr) return delim2;
        const alphaCss = alpha.toCss(dest);
        if (alphaCss instanceof ThrownPrintErr) return alphaCss;
        return dest.writeChar(ch(")"));
      }
      const result = dest.writeStrString("hsl(");
      if (result instanceof ThrownPrintErr) return result;
      const css = cssNumberFnsToCss(h, dest);
      if (css instanceof ThrownPrintErr) return css;
      const writeChar = dest.writeChar(ch(" "));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      const css2 = percentageToCss(s, dest);
      if (css2 instanceof ThrownPrintErr) return css2;
      const destWriteChar = dest.writeChar(ch(" "));
      if (destWriteChar instanceof ThrownPrintErr) return destWriteChar;
      const css3 = percentageToCss(l, dest);
      if (css3 instanceof ThrownPrintErr) return css3;
      const delim = dest.delim(ch("/"), true);
      if (delim instanceof ThrownPrintErr) return delim;
      const alphaCss = alpha.toCss(dest);
      if (alphaCss instanceof ThrownPrintErr) return alphaCss;
      return dest.writeChar(ch(")"));
    }
    case UnresolvedColorKind.LightDark: {
      const { light, dark } = self;
      if (dest.targets.shouldCompileSame(CssCompatFeature.LightDark)) {
        const result = dest.writeStrString("var(--buncss-light");
        if (result instanceof ThrownPrintErr) return result;
        const delim = dest.delim(ch(","), false);
        if (delim instanceof ThrownPrintErr) return delim;
        const css = light.toCss(dest);
        if (css instanceof ThrownPrintErr) return css;
        const writeChar = dest.writeChar(ch(")"));
        if (writeChar instanceof ThrownPrintErr) return writeChar;
        const whitespace = dest.whitespace();
        if (whitespace instanceof ThrownPrintErr) return whitespace;
        const writeStrString = dest.writeStrString("var(--buncss-dark");
        if (writeStrString instanceof ThrownPrintErr) return writeStrString;
        const destDelim = dest.delim(ch(","), false);
        if (destDelim instanceof ThrownPrintErr) return destDelim;
        const darkCss = dark.toCss(dest);
        if (darkCss instanceof ThrownPrintErr) return darkCss;
        return dest.writeChar(ch(")"));
      }
      const result = dest.writeStrString("light-dark(");
      if (result instanceof ThrownPrintErr) return result;
      const css = light.toCss(dest);
      if (css instanceof ThrownPrintErr) return css;
      const delim = dest.delim(ch(","), false);
      if (delim instanceof ThrownPrintErr) return delim;
      const darkCss = dark.toCss(dest);
      if (darkCss instanceof ThrownPrintErr) return darkCss;
      return dest.writeChar(ch(")"));
    }
  }
}

function conv(c: f32): i32 {
  return clampUnitF32(c);
}

function unresolvedColorParse(input: Pinned<Parser>, f: Bytes, options: Pinned<ParserOptions>, depth: usize): UnresolvedColor {
  const parser = pinned(ComponentParser.new(false));
  if (eqlCaseInsensitiveAsciiCheckLength(f, letters("rgb"))) {
    return input.parseNestedBlock((input2: Pinned<Parser>): UnresolvedColor =>
      parser.parseRelativeSRGB(
        input2,
        (i: Pinned<Parser>, p: Pinned<ComponentParser>): UnresolvedColor => {
          const rgbComponents = parseRgbComponents(i, p);
          const r = rgbComponents.r;
          const g = rgbComponents.g;
          const b = rgbComponents.b;
          if (rgbComponents.isLegacy) throw thrownParseErrorParserError(i.newCustomError({ kind: ParserErrorTag.invalid_value }));
          i.expectDelim(ch("/"));
          const alpha = pinned(TokenList.parse(i, options, depth + 1));
          return { kind: UnresolvedColorKind.RGB, r, g, b, alpha };
        },
        unresolvedColorLightDarkOwnedLightDarkOwned,
      ),
    );
  }
  if (eqlCaseInsensitiveAsciiCheckLength(f, letters("hsl"))) {
    return input.parseNestedBlock((input2: Pinned<Parser>): UnresolvedColor =>
      parser.parseRelative_2<HSL, UnresolvedColor, typeof HSL, typeof OfHSL>(
        input2,
        (i: Pinned<Parser>, p: Pinned<ComponentParser>): UnresolvedColor => {
          const [h, s, l, isLegacy] = parseHslHwbComponents(i, p, false);
          if (isLegacy) throw thrownParseErrorParserError(i.newCustomError({ kind: ParserErrorTag.invalid_value }));
          i.expectDelim(ch("/"));
          const alpha = pinned(TokenList.parse(i, options, depth + 1));
          return { kind: UnresolvedColorKind.HSL, h, s, l, alpha };
        },
        HSL,
        OfHSL,
        unresolvedColorLightDarkOwnedLightDarkOwned,
      ),
    );
  }
  if (eqlCaseInsensitiveAsciiCheckLength(f, letters("light-dark"))) {
    return input.parseNestedBlock((input2: Pinned<Parser>): UnresolvedColor => {
      // light-dark() requires a top-level comma between its halves.
      // Check with a raw scan before parsing: buffering the first
      // half as a token list only to fail on the missing comma makes
      // the caller re-parse the arguments as a plain function, which
      // compounds exponentially when light-dark() calls are nested.
      const scanStart = input2.state();
      let foundComma: boolean = false;
      for (;;) {
        const token = caught((): Token => input2.next(), ThrownParseErrorParserError, spareParseErrorParserError);
        if (!!(token instanceof ThrownParseErrorParserError)) break;
        const tok = token;
        if (tok.kind === CssTokenKind.Comma) {
          foundComma = true;
          break;
        }
      }
      input2.reset(scanStart);
      if (!foundComma) throw thrownParseErrorParserError(input2.newError({ kind: BasicParseErrorKindTag.end_of_input }));
      // `?` drops `light` automatically on the error path.
      const light = pinned(
        input2.parseUntilBefore_2(DELIMITERS_COMMA, (i: Pinned<Parser>): Pinned<TokenList> => TokenList.parse(i, options, depth + 1)),
      );
      input2.expectComma();
      const dark = pinned(TokenList.parse(input2, options, depth + 1));
      return { kind: UnresolvedColorKind.LightDark, light, dark };
    });
  }
  throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
}

function unresolvedColorLightDarkOwned(light: UnresolvedColor, dark: UnresolvedColor): UnresolvedColor {
  "use inline";
  return {
    kind: UnresolvedColorKind.LightDark,
    light: new TokenList(vecOf([{ kind: TokenOrValueKind.UnresolvedColor, value: light }])),
    dark: pinned(new TokenList(vecOf([{ kind: TokenOrValueKind.UnresolvedColor, value: dark }]))),
  };
}

function unresolvedColorLightDarkOwnedLightDarkOwned(light: UnresolvedColor, dark: UnresolvedColor): UnresolvedColor {
  return unresolvedColorLightDarkOwned(light, dark);
}

/** A CSS variable reference. */
class Variable implements Value {
  constructor(
    /** The variable name. */
    readonly name: DashedIdentReference,
    /** A fallback value in case the variable is not defined. */
    readonly fallback: Pinned<TokenList> | null,
  ) {}

  deepClone(): Variable {
    "use inline";
    return new Variable(this.name.deepCloneDeepClone(), optionDeepClone_TokenList(this.fallback));
  }

  eql(other: Variable): boolean {
    "use inline";
    return this.name.eqlDashedIdentReference(other.name) && optionEql(this.fallback, other.fallback, ownEql3);
  }

  hash(hasher: Pinned<Wyhash>): void {
    "use inline";
    this.name.hashWyhash(hasher);
    optionHash(this.fallback, hasher);
  }

  static parse(input: Pinned<Parser>, options: Pinned<ParserOptions>, depth: usize): Variable {
    const name = dashedIdentRefParse(input, options);
    let result: true | ThrownParseErrorParserError;
    try {
      input.tryParseAParserVoid(i => {
        i.expectComma();
      });
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      spareParseErrorParserError(e);
      result = e;
    }
    const fallback: Pinned<TokenList> | null = !(result instanceof ThrownParseErrorParserError)
      ? TokenList.parse(input, options, depth)
      : null;
    return new Variable(name, fallback);
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    const result = dest.writeStrString("var(");
    if (result instanceof ThrownPrintErr) return result;
    const dashedIdentRef = dashedIdentRefToCss(this.name, dest);
    if (dashedIdentRef instanceof ThrownPrintErr) return dashedIdentRef;
    const fallback = this.fallback;
    if (fallback !== null) {
      const delim = dest.delim(ch(","), false);
      if (delim instanceof ThrownPrintErr) return delim;
      const css = fallback.toCss(dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    return dest.writeChar(ch(")"));
  }

  getFallback(kind: ColorFallbackKind): Variable {
    "use inline";
    const fallback = this.fallback;
    return new Variable(this.name, fallback !== null ? fallback.getFallback(kind) : null);
  }

  clone(): Variable {
    "use inline";
    const fallback = this.fallback;
    return new Variable(this.name, fallback !== null ? fallback.clone() : null);
  }
}

/** A CSS environment variable reference. */
export class EnvironmentVariable implements Value {
  constructor(
    /** The environment variable name. */
    readonly name: EnvironmentVariableName,
    /**
     * Optional indices into the dimensions of the environment variable.
     * TODO(zack): this could totally be a smallvec, why isn't it?
     */
    readonly indices: Inline<Pinned<Vec<i32>>>,
    /** A fallback value in case the variable is not defined. */
    public fallback: Pinned<TokenList> | null,
  ) {}

  moved(): EnvironmentVariable {
    return new EnvironmentVariable(this.name, this.indices.moved(), this.fallback);
  }

  deepClone(this: Pinned<EnvironmentVariable>): EnvironmentVariable {
    "use inline";
    return new EnvironmentVariable(
      environmentVariableNameDeepClone(this.name),
      vecDeepClone(this.indices, i32DeepClone),
      optionDeepClone_TokenList(this.fallback),
    );
  }

  eql(this: Pinned<EnvironmentVariable>, other: Pinned<EnvironmentVariable>): boolean {
    "use inline";
    return (
      environmentVariableNameEql(this.name, other.name) &&
      vecEql(this.indices, other.indices, i32Eql) &&
      optionEql(this.fallback, other.fallback, ownEql3)
    );
  }

  hash(this: Pinned<EnvironmentVariable>, hasher: Pinned<Wyhash>): void {
    environmentVariableNameHash(this.name, hasher);
    vecHash(this.indices, hasher);
    optionHash(this.fallback, hasher);
  }

  static parse(input: Pinned<Parser>, options: Pinned<ParserOptions>, depth: usize): EnvironmentVariable {
    "use inline";
    input.expectFunctionMatching(letters("env"));
    return input.parseNestedBlock_2((i: Pinned<Parser>): Pinned<EnvironmentVariable> => EnvironmentVariable.parseNested(i, options, depth));
  }

  static parseNested(input: Pinned<Parser>, options: Pinned<ParserOptions>, depth: usize): EnvironmentVariable {
    const name = environmentVariableNameParse(input);
    const indices = pinned(new Vec<i32>());
    for (;;) {
      const idx = caught(() => input.tryParse<i32>(cssIntegerFnsParse), ThrownParseErrorParserError, spareParseErrorParserError);
      if (!!(idx instanceof ThrownParseErrorParserError)) break;
      indices.push(idx);
    }
    let result: true | ThrownParseErrorParserError;
    try {
      input.tryParseAParserVoid(i => {
        i.expectComma();
      });
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      spareParseErrorParserError(e);
      result = e;
    }
    const fallback: Pinned<TokenList> | null = !(result instanceof ThrownParseErrorParserError)
      ? TokenList.parse(input, options, depth + 1)
      : null;
    return new EnvironmentVariable(name, indices.moved(), fallback);
  }

  toCss(this: Pinned<EnvironmentVariable>, dest: Pinned<Printer>): true | ThrownPrintErr {
    const result = dest.writeStrString("env(");
    if (result instanceof ThrownPrintErr) return result;
    const css = environmentVariableNameToCss(this.name, dest);
    if (css instanceof ThrownPrintErr) return css;
    for (const index of this.indices.all()) {
      const writeChar = dest.writeChar(ch(" "));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      const indexInteger = integer(index, dest);
      if (indexInteger instanceof ThrownPrintErr) return indexInteger;
    }
    const fallback = this.fallback;
    if (fallback !== null) {
      const delim = dest.delim(ch(","), false);
      if (delim instanceof ThrownPrintErr) return delim;
      const css = fallback.toCss(dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    return dest.writeChar(ch(")"));
  }

  getFallback(this: Pinned<EnvironmentVariable>, kind: ColorFallbackKind): EnvironmentVariable {
    "use inline";
    const fallback = this.fallback;
    return new EnvironmentVariable(this.name, this.indices.clone(), fallback !== null ? fallback.getFallback(kind) : null);
  }

  clone(this: Pinned<EnvironmentVariable>): EnvironmentVariable {
    "use inline";
    const fallback = this.fallback;
    return new EnvironmentVariable(this.name, this.indices.clone(), fallback !== null ? fallback.clone() : null);
  }
}

function environmentVariableNameDeepClone(self: EnvironmentVariableName): EnvironmentVariableName {
  "use inline";
  switch (self.kind) {
    case EnvironmentVariableNameKind.Ua:
      return { kind: EnvironmentVariableNameKind.Ua, value: self.value };
    case EnvironmentVariableNameKind.Custom:
      return { kind: EnvironmentVariableNameKind.Custom, value: self.value.deepCloneDeepClone() };
    case EnvironmentVariableNameKind.Unknown:
      return { kind: EnvironmentVariableNameKind.Unknown, value: self.value };
  }
}

function environmentVariableNameEql(self: EnvironmentVariableName, other: EnvironmentVariableName): boolean {
  if (self.kind === EnvironmentVariableNameKind.Ua && other.kind === EnvironmentVariableNameKind.Ua) {
    return genericsUaEnvironmentVariableEql(self.value, other.value);
  }
  if (self.kind === EnvironmentVariableNameKind.Custom && other.kind === EnvironmentVariableNameKind.Custom) {
    return self.value.eqlDashedIdentReference(other.value);
  }
  if (self.kind === EnvironmentVariableNameKind.Unknown && other.kind === EnvironmentVariableNameKind.Unknown) {
    return customIdentEql(self.value, other.value);
  }
  return false;
}

function environmentVariableNameHash(self: EnvironmentVariableName, hasher: Pinned<Wyhash>): void {
  "use inline";
  switch (self.kind) {
    case EnvironmentVariableNameKind.Ua: {
      const f0 = self.value;
      hasher.update(bytesOf32(0));
      uaEnvironmentVariableHash(f0, hasher);
      return;
    }
    case EnvironmentVariableNameKind.Custom: {
      const f0 = self.value;
      hasher.update(bytesOf32(1));
      f0.hashWyhash(hasher);
      return;
    }
    case EnvironmentVariableNameKind.Unknown: {
      const f0 = self.value;
      hasher.update(bytesOf32(2));
      customIdentHash(f0, hasher);
      return;
    }
  }
}

/** A CSS environment variable name. */
const enum EnvironmentVariableNameKind {
  /** A UA-defined environment variable. */
  Ua,
  /** A custom author-defined environment variable. */
  Custom,
  /** An unknown environment variable. */
  Unknown,
}
type EnvironmentVariableName =
  | { readonly kind: EnvironmentVariableNameKind.Ua; readonly value: UAEnvironmentVariable }
  | { readonly kind: EnvironmentVariableNameKind.Custom; readonly value: DashedIdentReference }
  | { readonly kind: EnvironmentVariableNameKind.Unknown; readonly value: Bytes };

function environmentVariableNameParse(input: Pinned<Parser>): EnvironmentVariableName {
  const ua = caught(
    () => input.tryParse<UAEnvironmentVariable>(enumPropertyParse_UAEnvironmentVariable2),
    ThrownParseErrorParserError,
    spareParseErrorParserError,
  );
  if (!(ua instanceof ThrownParseErrorParserError)) return { kind: EnvironmentVariableNameKind.Ua, value: ua };
  const dashed = caught(
    () => input.tryParse<DashedIdentReference>(i => dashedIdentRefParse(i, ParserOptions.default(null))),
    ThrownParseErrorParserError,
    spareParseErrorParserError,
  );
  if (!(dashed instanceof ThrownParseErrorParserError)) return { kind: EnvironmentVariableNameKind.Custom, value: dashed };
  const ident = customIdentParse(input);
  return { kind: EnvironmentVariableNameKind.Unknown, value: ident };
}

function environmentVariableNameToCss(self: EnvironmentVariableName, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self.kind) {
    case EnvironmentVariableNameKind.Ua:
      return toCss2(self.value, dest, FromFrom);
    case EnvironmentVariableNameKind.Custom: {
      const custom = self.value;
      return dashedIdentRefToCss(custom, dest);
    }
    case EnvironmentVariableNameKind.Unknown: {
      const unknown_ = self.value;
      return customIdentToCss(unknown_, dest);
    }
  }
}

function FromFrom(x: UAEnvironmentVariable): string {
  switch (x) {
    case UAEnvironmentVariable.SafeAreaInsetTop:
      return "safe-area-inset-top";
    case UAEnvironmentVariable.SafeAreaInsetRight:
      return "safe-area-inset-right";
    case UAEnvironmentVariable.SafeAreaInsetBottom:
      return "safe-area-inset-bottom";
    case UAEnvironmentVariable.SafeAreaInsetLeft:
      return "safe-area-inset-left";
    case UAEnvironmentVariable.ViewportSegmentWidth:
      return "viewport-segment-width";
    case UAEnvironmentVariable.ViewportSegmentHeight:
      return "viewport-segment-height";
    case UAEnvironmentVariable.ViewportSegmentTop:
      return "viewport-segment-top";
    case UAEnvironmentVariable.ViewportSegmentLeft:
      return "viewport-segment-left";
    case UAEnvironmentVariable.ViewportSegmentBottom:
      return "viewport-segment-bottom";
    default:
      return "viewport-segment-right";
  }
}

function uaEnvironmentVariableHash(self: UAEnvironmentVariable, hasher: Pinned<Wyhash>): void {
  switch (self) {
    case UAEnvironmentVariable.SafeAreaInsetTop:
      hasher.update(bytesOf32(0));
      return;
    case UAEnvironmentVariable.SafeAreaInsetRight:
      hasher.update(bytesOf32(1));
      return;
    case UAEnvironmentVariable.SafeAreaInsetBottom:
      hasher.update(bytesOf32(2));
      return;
    case UAEnvironmentVariable.SafeAreaInsetLeft:
      hasher.update(bytesOf32(3));
      return;
    case UAEnvironmentVariable.ViewportSegmentWidth:
      hasher.update(bytesOf32(4));
      return;
    case UAEnvironmentVariable.ViewportSegmentHeight:
      hasher.update(bytesOf32(5));
      return;
    case UAEnvironmentVariable.ViewportSegmentTop:
      hasher.update(bytesOf32(6));
      return;
    case UAEnvironmentVariable.ViewportSegmentLeft:
      hasher.update(bytesOf32(7));
      return;
    case UAEnvironmentVariable.ViewportSegmentBottom:
      hasher.update(bytesOf32(8));
      return;
    default:
      hasher.update(bytesOf32(9));
      return;
  }
}

/** A UA-defined environment variable name. */
export const enum UAEnvironmentVariable {
  /** The safe area inset from the top of the viewport. */
  SafeAreaInsetTop,
  /** The safe area inset from the right of the viewport. */
  SafeAreaInsetRight,
  /** The safe area inset from the bottom of the viewport. */
  SafeAreaInsetBottom,
  /** The safe area inset from the left of the viewport. */
  SafeAreaInsetLeft,
  /** The viewport segment width. */
  ViewportSegmentWidth,
  /** The viewport segment height. */
  ViewportSegmentHeight,
  /** The viewport segment top position. */
  ViewportSegmentTop,
  /** The viewport segment left position. */
  ViewportSegmentLeft,
  /** The viewport segment bottom position. */
  ViewportSegmentBottom,
  /** The viewport segment right position. */
  ViewportSegmentRight,
}

export function uaEnvironmentVariableEql(self: UAEnvironmentVariable, other: UAEnvironmentVariable): boolean {
  return self === other;
}

export function uaEnvironmentVariableFromAsciiCaseInsensitive(ident: Bytes): UAEnvironmentVariable | null {
  "use inline";
  // TODO(perf): css.todo_stuff.match_ignore_ascii_case — replace the
  // linear scan with a length-gated match.
  for (const [k, v] of TABLE) if (eqlCaseInsensitiveAsciiCheckLength(ident, k)) return v;
  return null;
}

const TABLE: Lasting<[Bytes, UAEnvironmentVariable][]> = [
  [letters("safe-area-inset-top"), UAEnvironmentVariable.SafeAreaInsetTop],
  [letters("safe-area-inset-right"), UAEnvironmentVariable.SafeAreaInsetRight],
  [letters("safe-area-inset-bottom"), UAEnvironmentVariable.SafeAreaInsetBottom],
  [letters("safe-area-inset-left"), UAEnvironmentVariable.SafeAreaInsetLeft],
  [letters("viewport-segment-width"), UAEnvironmentVariable.ViewportSegmentWidth],
  [letters("viewport-segment-height"), UAEnvironmentVariable.ViewportSegmentHeight],
  [letters("viewport-segment-top"), UAEnvironmentVariable.ViewportSegmentTop],
  [letters("viewport-segment-left"), UAEnvironmentVariable.ViewportSegmentLeft],
  [letters("viewport-segment-bottom"), UAEnvironmentVariable.ViewportSegmentBottom],
  [letters("viewport-segment-right"), UAEnvironmentVariable.ViewportSegmentRight],
];

/** A custom CSS function. */
class CustomFunction implements Value {
  constructor(
    /** The function name. */
    public name: Bytes,
    /** The function arguments. */
    readonly arguments_: Inline<Pinned<TokenList>>,
  ) {}

  become(this: Pinned<CustomFunction>, other: CustomFunction): void {
    this.name = other.name;
    this.arguments_.become(other.arguments_);
  }

  deepClone(this: Pinned<CustomFunction>): CustomFunction {
    "use inline";
    return new CustomFunction(this.name, this.arguments_.deepClone());
  }

  eql(this: Pinned<CustomFunction>, other: Pinned<CustomFunction>): boolean {
    "use inline";
    return identEql(this.name, other.name) && this.arguments_.eql(other.arguments_);
  }

  hash(this: Pinned<CustomFunction>, hasher: Pinned<Wyhash>): void {
    "use inline";
    identHash(this.name, hasher);
    this.arguments_.hash(hasher);
  }

  toCss(this: Pinned<CustomFunction>, dest: Pinned<Printer>): true | ThrownPrintErr {
    const result = identToCss(this.name, dest);
    if (result instanceof ThrownPrintErr) return result;
    const writeChar = dest.writeChar(ch("("));
    if (writeChar instanceof ThrownPrintErr) return writeChar;
    const css = this.arguments_.toCss(dest);
    if (css instanceof ThrownPrintErr) return css;
    return dest.writeChar(ch(")"));
  }

  /**
   * Whether this is a relative color, as `rgb(from ...)`. A browser that reads one reads every
   * color space, so its origin needs no fallback.
   */
  isRelativeColor(this: Pinned<CustomFunction>): boolean {
    const tokenOrValue = this.arguments_.v.length > 0 ? this.arguments_.v.room[0] : null;
    const holds =
      tokenOrValue !== null &&
      tokenOrValue.kind === TokenOrValueKind.Token &&
      tokenOrValue.value.kind === CssTokenKind.Ident &&
      eqlCaseInsensitiveAsciiCheckLength(tokenOrValue.value.value, letters("from"));
    return holds && eqlAnyCaseInsensitiveAscii(this.name, IS_RELATIVE_COLOR_TABLE);
  }

  getFallback(this: Pinned<CustomFunction>, kind: ColorFallbackKind): CustomFunction {
    return new CustomFunction(this.name, this.arguments_.getFallback(kind));
  }

  clone(this: Pinned<CustomFunction>): CustomFunction {
    return new CustomFunction(this.name, this.arguments_.clone());
  }
}

function rawNumberEql(self: Bytes, other: Bytes): boolean {
  return genericsEqlCssEql_U8s(self, other);
}

function rawNumberHash(self: Bytes, hasher: Pinned<Wyhash>): void {
  genericsHash_U8s(self, hasher);
}

function rawNumberToCss(self: Bytes, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return dest.writeBytes(self);
}

function tokenOrValueDeepClone(self: TokenOrValue): TokenOrValue {
  switch (self.kind) {
    case TokenOrValueKind.Token:
      return { kind: TokenOrValueKind.Token, value: self.value };
    case TokenOrValueKind.Color:
      return { kind: TokenOrValueKind.Color, value: cssColorDeepClone(self.value) };
    case TokenOrValueKind.UnresolvedColor:
      return { kind: TokenOrValueKind.UnresolvedColor, value: unresolvedColorDeepClone(self.value) };
    case TokenOrValueKind.Url:
      return { kind: TokenOrValueKind.Url, value: self.value.deepCloneDeepClone() };
    case TokenOrValueKind.Var:
      return { kind: TokenOrValueKind.Var, value: self.value.deepClone() };
    case TokenOrValueKind.Env:
      return { kind: TokenOrValueKind.Env, value: pinned(self.value.deepClone()) };
    case TokenOrValueKind.Function:
      return { kind: TokenOrValueKind.Function, value: pinned(self.value.deepClone()) };
    case TokenOrValueKind.Length:
      return { kind: TokenOrValueKind.Length, value: lengthValueDeepClone(self.value) };
    case TokenOrValueKind.Angle:
      return { kind: TokenOrValueKind.Angle, value: angleDeepClone(self.value) };
    case TokenOrValueKind.Time:
      return { kind: TokenOrValueKind.Time, value: timeDeepClone(self.value) };
    case TokenOrValueKind.Resolution:
      return { kind: TokenOrValueKind.Resolution, value: resolutionDeepClone(self.value) };
    case TokenOrValueKind.DashedIdent:
      return { kind: TokenOrValueKind.DashedIdent, value: self.value };
    case TokenOrValueKind.AnimationName:
      return { kind: TokenOrValueKind.AnimationName, value: animationNameDeepClone(self.value) };
    case TokenOrValueKind.RawNumber:
      return { kind: TokenOrValueKind.RawNumber, value: self.value };
  }
}

function tokenOrValueEql(self: TokenOrValue, other: TokenOrValue): boolean {
  switch (self.kind) {
    case TokenOrValueKind.Token:
      return other.kind === TokenOrValueKind.Token && tokenEql(self.value, other.value);
    case TokenOrValueKind.Color:
      return other.kind === TokenOrValueKind.Color && cssColorEql(self.value, other.value);
    case TokenOrValueKind.UnresolvedColor:
      return other.kind === TokenOrValueKind.UnresolvedColor && unresolvedColorEql(self.value, other.value);
    case TokenOrValueKind.Url:
      return other.kind === TokenOrValueKind.Url && self.value.eqlUrlUrl(other.value);
    case TokenOrValueKind.Var:
      return other.kind === TokenOrValueKind.Var && self.value.eql(other.value);
    case TokenOrValueKind.Env:
      return other.kind === TokenOrValueKind.Env && self.value.eql(other.value);
    case TokenOrValueKind.Function:
      return other.kind === TokenOrValueKind.Function && self.value.eql(other.value);
    case TokenOrValueKind.Length:
      return other.kind === TokenOrValueKind.Length && lengthValueEql(self.value, other.value);
    case TokenOrValueKind.Angle:
      return other.kind === TokenOrValueKind.Angle && angleEql(self.value, other.value);
    case TokenOrValueKind.Time:
      return other.kind === TokenOrValueKind.Time && timeEql(self.value, other.value);
    case TokenOrValueKind.Resolution:
      return other.kind === TokenOrValueKind.Resolution && resolutionEql(self.value, other.value);
    case TokenOrValueKind.DashedIdent:
      return other.kind === TokenOrValueKind.DashedIdent && dashedIdentEql(self.value, other.value);
    case TokenOrValueKind.AnimationName:
      return other.kind === TokenOrValueKind.AnimationName && animationNameEql(self.value, other.value);
    case TokenOrValueKind.RawNumber:
      return other.kind === TokenOrValueKind.RawNumber && rawNumberEql(self.value, other.value);
  }
  return false;
}

export function tokenOrValueHash(self: TokenOrValue, hasher: Pinned<Wyhash>): void {
  switch (self.kind) {
    case TokenOrValueKind.Token: {
      const f0 = self.value;
      hasher.update(bytesOf32(0));
      tokenHash(f0, hasher);
      return;
    }
    case TokenOrValueKind.Color: {
      const f0 = self.value;
      hasher.update(bytesOf32(1));
      cssColorHash(f0, hasher);
      return;
    }
    case TokenOrValueKind.UnresolvedColor: {
      const f0 = self.value;
      hasher.update(bytesOf32(2));
      unresolvedColorHash(f0, hasher);
      return;
    }
    case TokenOrValueKind.Url: {
      const f0 = self.value;
      hasher.update(bytesOf32(3));
      f0.hashWyhash(hasher);
      return;
    }
    case TokenOrValueKind.Var: {
      const f0 = self.value;
      hasher.update(bytesOf32(4));
      f0.hash(hasher);
      return;
    }
    case TokenOrValueKind.Env: {
      const f0 = self.value;
      hasher.update(bytesOf32(5));
      f0.hash(hasher);
      return;
    }
    case TokenOrValueKind.Function: {
      const f0 = self.value;
      hasher.update(bytesOf32(6));
      f0.hash(hasher);
      return;
    }
    case TokenOrValueKind.Length: {
      const f0 = self.value;
      hasher.update(bytesOf32(7));
      lengthValueHash(f0, hasher);
      return;
    }
    case TokenOrValueKind.Angle: {
      const f0 = self.value;
      hasher.update(bytesOf32(8));
      angleHash(f0, hasher);
      return;
    }
    case TokenOrValueKind.Time: {
      const f0 = self.value;
      hasher.update(bytesOf32(9));
      timeHash(f0, hasher);
      return;
    }
    case TokenOrValueKind.Resolution: {
      const f0 = self.value;
      hasher.update(bytesOf32(10));
      resolutionHash(f0, hasher);
      return;
    }
    case TokenOrValueKind.DashedIdent: {
      const f0 = self.value;
      hasher.update(bytesOf32(11));
      dashedIdentHash(f0, hasher);
      return;
    }
    case TokenOrValueKind.AnimationName: {
      const f0 = self.value;
      hasher.update(bytesOf32(12));
      animationNameHash(f0, hasher);
      return;
    }
    case TokenOrValueKind.RawNumber: {
      const f0 = self.value;
      hasher.update(bytesOf32(13));
      rawNumberHash(f0, hasher);
      return;
    }
  }
}

/** A raw CSS token, or a parsed value. */
export const enum TokenOrValueKind {
  /** A token. */
  Token,
  /** A parsed CSS color. */
  Color,
  /** A color with unresolved components. */
  UnresolvedColor,
  /** A parsed CSS url. */
  Url,
  /** A CSS variable reference. */
  Var,
  /** A CSS environment variable reference. */
  Env,
  /** A custom CSS function. */
  Function,
  /** A length. */
  Length,
  /** An angle. */
  Angle,
  /** A time. */
  Time,
  /** A resolution. */
  Resolution,
  /** A dashed ident. */
  DashedIdent,
  /** An animation name. */
  AnimationName,
  /** A numeric token that prints as written. See `Parser.rawNumberText`. */
  RawNumber,
}
export type TokenOrValue =
  | { readonly kind: TokenOrValueKind.Token; readonly value: Token }
  | { readonly kind: TokenOrValueKind.Color; readonly value: CssColor }
  | { readonly kind: TokenOrValueKind.UnresolvedColor; readonly value: UnresolvedColor }
  | { readonly kind: TokenOrValueKind.Url; readonly value: CssUrl }
  | { readonly kind: TokenOrValueKind.Var; readonly value: Variable }
  | { readonly kind: TokenOrValueKind.Env; readonly value: Pinned<EnvironmentVariable> }
  | { readonly kind: TokenOrValueKind.Function; readonly value: Pinned<CustomFunction> }
  | { readonly kind: TokenOrValueKind.Length; readonly value: LengthValue }
  | { readonly kind: TokenOrValueKind.Angle; readonly value: Angle }
  | { readonly kind: TokenOrValueKind.Time; readonly value: Time }
  | { readonly kind: TokenOrValueKind.Resolution; readonly value: Resolution }
  | { readonly kind: TokenOrValueKind.DashedIdent; readonly value: Bytes }
  | { readonly kind: TokenOrValueKind.AnimationName; readonly value: AnimationName }
  | { readonly kind: TokenOrValueKind.RawNumber; readonly value: Bytes };

function tokenOrValueIsWhitespace(self: TokenOrValue): boolean {
  "use inline";
  if (self.kind === TokenOrValueKind.Token && self.value.kind === CssTokenKind.Whitespace) return true;
  return false;
}

function tokenOrValueClone(self: TokenOrValue): TokenOrValue {
  switch (self.kind) {
    case TokenOrValueKind.Token:
      return { kind: TokenOrValueKind.Token, value: self.value };
    case TokenOrValueKind.Color:
      return { kind: TokenOrValueKind.Color, value: cloneCssColor(self.value) };
    case TokenOrValueKind.UnresolvedColor:
      return { kind: TokenOrValueKind.UnresolvedColor, value: unresolvedColorClone(self.value) };
    case TokenOrValueKind.Url:
      return { kind: TokenOrValueKind.Url, value: self.value };
    case TokenOrValueKind.Var:
      return { kind: TokenOrValueKind.Var, value: self.value.clone() };
    case TokenOrValueKind.Env:
      return { kind: TokenOrValueKind.Env, value: pinned(self.value.clone()) };
    case TokenOrValueKind.Function:
      return { kind: TokenOrValueKind.Function, value: pinned(self.value.clone()) };
    case TokenOrValueKind.Length:
      return { kind: TokenOrValueKind.Length, value: self.value };
    case TokenOrValueKind.Angle:
      return { kind: TokenOrValueKind.Angle, value: self.value };
    case TokenOrValueKind.Time:
      return { kind: TokenOrValueKind.Time, value: self.value };
    case TokenOrValueKind.Resolution:
      return { kind: TokenOrValueKind.Resolution, value: self.value };
    case TokenOrValueKind.DashedIdent:
      return { kind: TokenOrValueKind.DashedIdent, value: self.value };
    case TokenOrValueKind.AnimationName:
      return { kind: TokenOrValueKind.AnimationName, value: self.value };
    case TokenOrValueKind.RawNumber:
      return { kind: TokenOrValueKind.RawNumber, value: self.value };
  }
}

function unresolvedColorClone(self: UnresolvedColor): UnresolvedColor {
  switch (self.kind) {
    case UnresolvedColorKind.RGB:
      return { kind: UnresolvedColorKind.RGB, r: self.r, g: self.g, b: self.b, alpha: pinned(self.alpha.clone()) };
    case UnresolvedColorKind.HSL:
      return { kind: UnresolvedColorKind.HSL, h: self.h, s: self.s, l: self.l, alpha: pinned(self.alpha.clone()) };
    case UnresolvedColorKind.LightDark: {
      const { light, dark } = self;
      return { kind: UnresolvedColorKind.LightDark, light: pinned(light.clone()), dark: pinned(dark.clone()) };
    }
  }
}

/**
 * A known property with an unparsed value.
 *
 * This type is used when the value of a known property could not
 * be parsed, e.g. in the case css `var()` references are encountered.
 * In this case, the raw tokens are stored instead.
 */
export class UnparsedProperty implements Value {
  constructor(
    /** The id of the property. */
    public propertyId: PropertyId,
    /** The property value, stored as a raw token list. */
    readonly value: Inline<Pinned<TokenList>>,
  ) {}

  moved(): UnparsedProperty {
    return new UnparsedProperty(this.propertyId, this.value.moved());
  }

  /** A browser drops a value that it cannot parse, and uses the declaration before it. */
  isAlwaysValid(this: Pinned<UnparsedProperty>): boolean {
    const holds =
      this.value.hasVarOrEnv() ||
      this.value.isAnyKeyword(IS_ALWAYS_VALID_TABLE) ||
      ((this.propertyId.kind === PropertyIdKind.TextShadow || this.propertyId.kind === PropertyIdKind.BoxShadow) &&
        this.value.isAnyKeyword([letters("none")]));
    return holds;
  }

  static parse(propertyId: PropertyId, input: Pinned<Parser>, options: Pinned<ParserOptions>): UnparsedProperty {
    const value = pinned(
      input.parseUntilBefore_2(DELIMITERS_BANG | DELIMITERS_SEMICOLON, (i: Pinned<Parser>): Pinned<TokenList> =>
        TokenList.parse(i, options, 0),
      ),
    );
    return new UnparsedProperty(propertyId, value.moved());
  }

  getPrefixed(this: Pinned<UnparsedProperty>, targets: Pinned<Targets>, feature: CssPrefixesFeature): UnparsedProperty {
    const clone = pinned(this.deepClone());
    const prefix = propertyIdPrefix(this.propertyId);
    clone.propertyId = propertyIdWithPrefix(clone.propertyId, targets.prefixes(vendorPrefixOrNone(prefix), feature));
    return clone.moved();
  }

  /** Returns a new UnparsedProperty with the same value and the given property id. */
  withPropertyId(this: Pinned<UnparsedProperty>, propertyId: PropertyId): UnparsedProperty {
    "use inline";
    return new UnparsedProperty(propertyId, this.value.deepClone());
  }

  deepClone(this: Pinned<UnparsedProperty>): UnparsedProperty {
    "use inline";
    return new UnparsedProperty(this.propertyId, this.value.deepClone());
  }

  eql(this: Pinned<UnparsedProperty>, rhs: Pinned<UnparsedProperty>): boolean {
    return propertyIdEq(this.propertyId, rhs.propertyId) && this.value.eql(rhs.value);
  }
}

/** A CSS custom property, representing any unknown property. */
export class CustomProperty implements Value {
  constructor(
    /** The name of the property. */
    readonly name: CustomPropertyName,
    /** The property value, stored as a raw token list. */
    readonly value: Pinned<TokenList>,
  ) {}

  static parse(name: CustomPropertyName, input: Pinned<Parser>, options: Pinned<ParserOptions>): CustomProperty {
    const value = pinned(
      input.parseUntilBefore_2(DELIMITERS_BANG | DELIMITERS_SEMICOLON, (input: Pinned<Parser>): Pinned<TokenList> =>
        TokenList.parse(input, options, 0),
      ),
    );
    return new CustomProperty(name, value);
  }

  deepClone(): CustomProperty {
    return new CustomProperty(customPropertyNameDeepClone(this.name), this.value.deepClone());
  }

  eql(rhs: CustomProperty): boolean {
    "use inline";
    return customPropertyNameEql(this.name, rhs.name) && this.value.eql(rhs.value);
  }
}

function customPropertyNameDeepClone(self: CustomPropertyName): CustomPropertyName {
  "use inline";
  if (self.kind === CustomPropertyNameKind.Custom) return { kind: CustomPropertyNameKind.Custom, value: self.value };
  return { kind: CustomPropertyNameKind.Unknown, value: self.value };
}

export function customPropertyNameEql(self: CustomPropertyName, other: CustomPropertyName): boolean {
  if (self.kind === CustomPropertyNameKind.Custom && other.kind === CustomPropertyNameKind.Custom) {
    return dashedIdentEql(self.value, other.value);
  }
  if (self.kind === CustomPropertyNameKind.Unknown && other.kind === CustomPropertyNameKind.Unknown) {
    return identEql(self.value, other.value);
  }
  return false;
}

/** A CSS custom property name. */
export const enum CustomPropertyNameKind {
  /** An author-defined CSS custom property. */
  Custom,
  /** An unknown CSS property. */
  Unknown,
}
export type CustomPropertyName =
  | { readonly kind: CustomPropertyNameKind.Custom; readonly value: Bytes }
  | { readonly kind: CustomPropertyNameKind.Unknown; readonly value: Bytes };

export function customPropertyNameToCss(self: CustomPropertyName, dest: Pinned<Printer>): true | ThrownPrintErr {
  if (self.kind === CustomPropertyNameKind.Custom) {
    const custom = self.value;
    // DashedIdent.toCss → dest.writeDashedIdent(ident),
    // which applies CSS-Modules dashed-ident renaming.
    return dest.writeDashedIdent(custom);
  }
  const unknown_ = self.value;
  return dest.serializeIdentifier(unknown_);
}

export function customPropertyNameFromStr(name: Bytes): CustomPropertyName {
  "use inline";
  const custom = newDashedIdent(name);
  if (custom !== null) return { kind: CustomPropertyNameKind.Custom, value: custom };
  return { kind: CustomPropertyNameKind.Unknown, value: name };
}

export function customPropertyNameAsStr(self: CustomPropertyName): Bytes {
  "use inline";
  if (self.kind === CustomPropertyNameKind.Custom) return self.value;
  return self.value;
}

function tryParseColorToken(f: Bytes, state: ParserState, input: Pinned<Parser>): CssColor | null {
  if (eqlAnyCaseInsensitiveAscii(f, TRY_PARSE_COLOR_TOKEN_TABLE)) {
    const s = input.state();
    input.reset(state);
    const color = caught(() => cssColorParse(input), ThrownParseErrorParserError, spareParseErrorParserError);
    if (!(color instanceof ThrownParseErrorParserError)) return color;
    input.reset(s);
  }
  return null;
}
