"use on demand";
"use among threads";
import { listed } from "../../../rust/buf.ts";
import { type Bytes, cut, isSame, isText } from "../../../rust/bytes.ts";
import { Ref, caught, unreachable } from "../../../rust/core.ts";
import { Vec, mappedList, pinned } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { trim, trimLeft } from "../../bun-alloc/index.ts";
import { eqlCaseInsensitiveAsciiCheckLength, utf8ByteSequenceLength } from "../../bun-core/index.ts";
import { immutableIndexOfChar, startsWithChar } from "../../bun-core/string/immutable.ts";
import { ThrownPrintErr } from "../../common/records.ts";
import { CssTokenKind, type Parser, ParserOptions } from "../css-parser.ts";
import { ParserErrorTag, ThrownParseErrorParserError, spareParseErrorParserError, thrownParseErrorParserError } from "../error.ts";
import type { Printer } from "../printer.ts";
import { TokenList } from "../properties/custom.ts";
import { type Transform, TransformList, transformDeepClone, transformParse, transformToCss } from "../properties/transform.ts";
import { type Angle, angleParse, angleToCss } from "./angle.ts";
import { type CssColor, cssColorDeepClone, cssColorParse, cssColorToCss } from "./color.ts";
import { cssStringFnsToCss } from "./css-string.ts";
import { customIdentParse, customIdentToCss } from "./ident.ts";
import { type Image, imageDeepClone, imageParse, imageToCss } from "./image.ts";
import { type Length, type LengthValue, lengthDeepClone, lengthParse, lengthToCss, lengthValueToCssToCss } from "./length.ts";
import { cssIntegerFnsParse, cssIntegerFnsToCss, cssNumberFnsParse, cssNumberFnsToCss } from "./number.ts";
import {
  type DimensionPercentage,
  OfDimensionPercentageLengthValue,
  type Percentage,
  dimensionPercentageDeepClone,
  dimensionPercentageParse,
  dimensionPercentageToCss,
  percentageParse,
  percentageToCss,
} from "./percentage.ts";
import { type Resolution, resolutionParse, resolutionToCss } from "./resolution.ts";
import { type Time, timeParse, timeToCss } from "./time.ts";
import { type CssUrl, urlParse } from "./url.ts";

const SPACE_CHARACTERS_TABLE: Bytes = listed([32, 9]);

function cloneSyntaxString(syntaxString: SyntaxString): SyntaxString {
  switch (syntaxString.kind) {
    case SyntaxStringKind.Components:
      return { kind: SyntaxStringKind.Components, value: pinned(syntaxString.value.clone()) };
    case SyntaxStringKind.Universal:
      return { kind: SyntaxStringKind.Universal };
  }
}

const SPACE_CHARACTERS: Bytes = SPACE_CHARACTERS_TABLE;

/**
 * A CSS [syntax string](https://drafts.css-houdini.org/css-properties-values-api/#syntax-strings)
 * used to define the grammar for a registered custom property.
 */
export const enum SyntaxStringKind {
  /** A list of syntax components. */
  Components,
  /** The universal syntax definition. */
  Universal,
}
export type SyntaxString =
  | { readonly kind: SyntaxStringKind.Components; readonly value: Pinned<Vec<SyntaxComponent>> }
  | { readonly kind: SyntaxStringKind.Universal };

export function syntaxStringDeepClone(self: SyntaxString): SyntaxString {
  return cloneSyntaxString(self);
}

export function syntaxStringToCss(self: SyntaxString, dest: Pinned<Printer>): true | ThrownPrintErr {
  const result = dest.writeChar(ch('"'));
  if (result instanceof ThrownPrintErr) return result;
  if (self.kind === SyntaxStringKind.Universal) {
    const writeChar = dest.writeChar(ch("*"));
    if (writeChar instanceof ThrownPrintErr) return writeChar;
  } else {
    const components = self.value;
    const all = components.all();
    const result = dest.writeSeparated(
      all,
      d => {
        const delim = d.delim(ch("|"), true);
        if (delim instanceof ThrownPrintErr) return delim;
        return true;
      },
      (d: Pinned<Printer>, c: SyntaxComponent): true | ThrownPrintErr => {
        return c.toCss(d);
      },
    );
    if (result instanceof ThrownPrintErr) return result;
  }
  return dest.writeChar(ch('"'));
}

export function syntaxStringParse(input: Pinned<Parser>): SyntaxString {
  "use inline";
  const string_ = input.expectString();
  const result = syntaxStringParseString(string_);
  if (result !== null) return result;
  throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
}

/** Parses a syntax string. */
function syntaxStringParseString(input: Bytes): SyntaxString | null {
  // https://drafts.css-houdini.org/css-properties-values-api/#parsing-syntax
  let trimmedInput = trim(input, SPACE_CHARACTERS);
  if (trimmedInput.length === 0) return null;
  if (isText(trimmedInput, "*")) return { kind: SyntaxStringKind.Universal };
  const components = pinned(new Vec<SyntaxComponent>());
  // PERF(alloc): count first?
  for (;;) {
    const ref = new Ref<Bytes>(trimmedInput);
    const component = SyntaxComponent.parseString(ref);
    trimmedInput = ref.value;
    if (component === null) return null;
    components.push(component);
    trimmedInput = trimLeft(trimmedInput, SPACE_CHARACTERS);
    if (trimmedInput.length === 0) break;
    if (startsWithChar(trimmedInput, ch("|"))) {
      trimmedInput = cut(trimmedInput, 1);
      continue;
    }
    return null;
  }
  return { kind: SyntaxStringKind.Components, value: components };
}

/** Parses a value as the first component that matches all of it, else as tokens. */
export function syntaxStringParseValue(self: SyntaxString, input: Pinned<Parser>): ParsedComponent {
  // A value of only white space is empty. `TokenList.parse` would keep it as one token.
  input.skipWhitespace();
  if (self.kind !== SyntaxStringKind.Universal) {
    const components = self.value;
    for (const component of components.all()) {
      const state = input.state();
      // PERF: deinit this on error
      const parsed = pinned(new Vec<ParsedComponent>());
      outer2: for (;;) {
        let valueResult: ParsedComponent | ThrownParseErrorParserError;
        try {
          valueResult = input.tryParse<ParsedComponent>(i => {
            const kind = component.kind;
            let value: ParsedComponent;
            switch (kind.kind) {
              case SyntaxComponentKindTag.Length:
                value = { kind: ParsedComponentKind.Length, value: lengthParse(i) };
                break;
              case SyntaxComponentKindTag.Number:
                value = { kind: ParsedComponentKind.Number, value: cssNumberFnsParse(i) };
                break;
              case SyntaxComponentKindTag.Percentage:
                value = { kind: ParsedComponentKind.Percentage, value: percentageParse(i) };
                break;
              case SyntaxComponentKindTag.LengthPercentage:
                value = { kind: ParsedComponentKind.LengthPercentage, value: dimensionPercentageParse(i) };
                break;
              case SyntaxComponentKindTag.Color:
                value = { kind: ParsedComponentKind.Color, value: cssColorParse(i) };
                break;
              case SyntaxComponentKindTag.Image:
                value = { kind: ParsedComponentKind.Image, value: imageParse(i) };
                break;
              case SyntaxComponentKindTag.Url:
                value = { kind: ParsedComponentKind.Url, value: urlParse(i) };
                break;
              case SyntaxComponentKindTag.Integer:
                value = { kind: ParsedComponentKind.Integer, value: cssIntegerFnsParse(i) };
                break;
              case SyntaxComponentKindTag.Angle:
                value = { kind: ParsedComponentKind.Angle, value: angleParse(i) };
                break;
              case SyntaxComponentKindTag.Time:
                value = { kind: ParsedComponentKind.Time, value: timeParse(i) };
                break;
              case SyntaxComponentKindTag.Resolution:
                value = { kind: ParsedComponentKind.Resolution, value: resolutionParse(i) };
                break;
              case SyntaxComponentKindTag.TransformFunction:
                value = { kind: ParsedComponentKind.TransformFunction, value: transformParse(i) };
                break;
              case SyntaxComponentKindTag.TransformList:
                value = { kind: ParsedComponentKind.TransformList, value: TransformList.parse(i) };
                break;
              case SyntaxComponentKindTag.CustomIdent:
                value = { kind: ParsedComponentKind.CustomIdent, value: customIdentParse(i) };
                break;
              case SyntaxComponentKindTag.String:
                value = { kind: ParsedComponentKind.String, value: i.expectString() };
                break;
              case SyntaxComponentKindTag.Literal: {
                const value2 = kind.value;
                const location = i.currentSourceLocation();
                const ident = i.expectIdent();
                if (!isSame(ident, value2)) {
                  throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: ident }));
                }
                value = { kind: ParsedComponentKind.Literal, value: ident };
                break;
              }
            }
            const value2: ParsedComponent = value;
            return value2;
          });
        } catch (e) {
          if (!(e instanceof ThrownParseErrorParserError)) throw e;
          spareParseErrorParserError(e);
          valueResult = e;
        }
        if (!(valueResult instanceof ThrownParseErrorParserError)) {
          switch (component.multiplier) {
            case Multiplier.None:
              if (input.isExhausted()) return valueResult;
              break outer2;
            case Multiplier.Space:
              parsed.push(valueResult);
              if (input.isExhausted()) return { kind: ParsedComponentKind.Repeated, value: new Repeated(parsed, component.multiplier) };
              break;
            default: {
              parsed.push(valueResult);
              const result = caught(() => input.next(), ThrownParseErrorParserError, spareParseErrorParserError);
              if (!(result instanceof ThrownParseErrorParserError)) {
                const token = result;
                if (token.kind === CssTokenKind.Comma) continue;
                break outer2;
              }
              return { kind: ParsedComponentKind.Repeated, value: new Repeated(parsed, component.multiplier) };
            }
          }
        } else {
          break;
        }
      }
      input.reset(state);
    }
    // An empty value is a missing one, which is an error for a typed syntax.
    if (input.isExhausted()) throw thrownParseErrorParserError(input.newErrorForNextToken());
  }
  return { kind: ParsedComponentKind.TokenList, value: pinned(TokenList.parse(input, ParserOptions.default(null), 0)) };
}

/**
 * A [syntax component](https://drafts.css-houdini.org/css-properties-values-api/#syntax-component)
 * within a [SyntaxString](SyntaxString).
 *
 * A syntax component consists of a component kind an a multiplier, which indicates how the component
 * may repeat during parsing.
 */
class SyntaxComponent implements Value {
  constructor(
    readonly kind: SyntaxComponentKind,
    readonly multiplier: Multiplier,
  ) {}

  static parseString(input: Ref<Bytes>): SyntaxComponent | null {
    const kind = syntaxComponentKindParseString(input);
    if (kind === null) return null;
    // Pre-multiplied types cannot have multipliers.
    if (kind.kind === SyntaxComponentKindTag.TransformList) return new SyntaxComponent(kind, Multiplier.None);
    let multiplier = Multiplier.None;
    if (startsWithChar(input.value, ch("+"))) {
      input.value = cut(input.value, 1);
      multiplier = Multiplier.Space;
    } else if (startsWithChar(input.value, ch("#"))) {
      input.value = cut(input.value, 1);
      multiplier = Multiplier.Comma;
    }
    return new SyntaxComponent(kind, multiplier);
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    const result = syntaxComponentKindToCss(this.kind, dest);
    if (result instanceof ThrownPrintErr) return result;
    switch (this.multiplier) {
      case Multiplier.None:
        return true;
      case Multiplier.Comma:
        return dest.writeChar(ch("#"));
      default:
        return dest.writeChar(ch("+"));
    }
  }
}

/** A [syntax component component name](https://drafts.css-houdini.org/css-properties-values-api/#supported-names). */
const enum SyntaxComponentKindTag {
  /** A `<length>` component. */
  Length,
  /** A `<number>` component. */
  Number,
  /** A `<percentage>` component. */
  Percentage,
  /** A `<length-percentage>` component. */
  LengthPercentage,
  /** A `<color>` component. */
  Color,
  /** An `<image>` component. */
  Image,
  /** A `<url>` component. */
  Url,
  /** An `<integer>` component. */
  Integer,
  /** An `<angle>` component. */
  Angle,
  /** A `<time>` component. */
  Time,
  /** A `<resolution>` component. */
  Resolution,
  /** A `<transform-function>` component. */
  TransformFunction,
  /** A `<transform-list>` component. */
  TransformList,
  /** A `<custom-ident>` component. */
  CustomIdent,
  /** A `<string>` component. */
  String,
  /** A literal component. */
  Literal,
}
type SyntaxComponentKind =
  | { readonly kind: SyntaxComponentKindTag.Length }
  | { readonly kind: SyntaxComponentKindTag.Number }
  | { readonly kind: SyntaxComponentKindTag.Percentage }
  | { readonly kind: SyntaxComponentKindTag.LengthPercentage }
  | { readonly kind: SyntaxComponentKindTag.Color }
  | { readonly kind: SyntaxComponentKindTag.Image }
  | { readonly kind: SyntaxComponentKindTag.Url }
  | { readonly kind: SyntaxComponentKindTag.Integer }
  | { readonly kind: SyntaxComponentKindTag.Angle }
  | { readonly kind: SyntaxComponentKindTag.Time }
  | { readonly kind: SyntaxComponentKindTag.Resolution }
  | { readonly kind: SyntaxComponentKindTag.TransformFunction }
  | { readonly kind: SyntaxComponentKindTag.TransformList }
  | { readonly kind: SyntaxComponentKindTag.CustomIdent }
  | { readonly kind: SyntaxComponentKindTag.String }
  | { readonly kind: SyntaxComponentKindTag.Literal; readonly value: Bytes };

function syntaxComponentKindParseString(input: Ref<Bytes>): SyntaxComponentKind | null {
  // https://drafts.css-houdini.org/css-properties-values-api/#consume-syntax-component
  input.value = trimLeft(input.value, SPACE_CHARACTERS);
  if (startsWithChar(input.value, ch("<"))) {
    // https://drafts.css-houdini.org/css-properties-values-api/#consume-data-type-name
    const i = immutableIndexOfChar(input.value, ch(">"));
    if (i === null) return null;
    const endIdx: usize = i;
    const name: Bytes = cut(input.value, 1, endIdx);
    let component: SyntaxComponentKind;
    if (eqlCaseInsensitiveAsciiCheckLength(name, letters("length"))) {
      component = { kind: SyntaxComponentKindTag.Length };
    } else if (eqlCaseInsensitiveAsciiCheckLength(name, letters("number"))) {
      component = { kind: SyntaxComponentKindTag.Number };
    } else if (eqlCaseInsensitiveAsciiCheckLength(name, letters("percentage"))) {
      component = { kind: SyntaxComponentKindTag.Percentage };
    } else if (eqlCaseInsensitiveAsciiCheckLength(name, letters("length-percentage"))) {
      component = { kind: SyntaxComponentKindTag.LengthPercentage };
    } else if (eqlCaseInsensitiveAsciiCheckLength(name, letters("color"))) {
      component = { kind: SyntaxComponentKindTag.Color };
    } else if (eqlCaseInsensitiveAsciiCheckLength(name, letters("image"))) {
      component = { kind: SyntaxComponentKindTag.Image };
    } else if (eqlCaseInsensitiveAsciiCheckLength(name, letters("url"))) {
      component = { kind: SyntaxComponentKindTag.Url };
    } else if (eqlCaseInsensitiveAsciiCheckLength(name, letters("integer"))) {
      component = { kind: SyntaxComponentKindTag.Integer };
    } else if (eqlCaseInsensitiveAsciiCheckLength(name, letters("angle"))) {
      component = { kind: SyntaxComponentKindTag.Angle };
    } else if (eqlCaseInsensitiveAsciiCheckLength(name, letters("time"))) {
      component = { kind: SyntaxComponentKindTag.Time };
    } else if (eqlCaseInsensitiveAsciiCheckLength(name, letters("resolution"))) {
      component = { kind: SyntaxComponentKindTag.Resolution };
    } else if (eqlCaseInsensitiveAsciiCheckLength(name, letters("transform-function"))) {
      component = { kind: SyntaxComponentKindTag.TransformFunction };
    } else if (eqlCaseInsensitiveAsciiCheckLength(name, letters("transform-list"))) {
      component = { kind: SyntaxComponentKindTag.TransformList };
    } else if (eqlCaseInsensitiveAsciiCheckLength(name, letters("custom-ident"))) {
      component = { kind: SyntaxComponentKindTag.CustomIdent };
    } else if (eqlCaseInsensitiveAsciiCheckLength(name, letters("string"))) {
      component = { kind: SyntaxComponentKindTag.String };
    } else {
      return null;
    }
    input.value = cut(input.value, endIdx + 1);
    return component;
  }
  if (input.value.length !== 0 && isIdentStart(input.value[0])) {
    // A literal.
    let endIdx: usize = 0;
    while (endIdx < input.value.length && isNameCodePoint(input.value[endIdx])) {
      // Spec uses utf8ByteSequenceLengthUnsafe (unreachable for invalid lead bytes);
      // clamp to >=1 so a stray 0x80..=0xBF / 0xF8..=0xFF byte advances instead of
      // returning 0 and spinning forever.
      endIdx = Math.min(endIdx + Math.max(utf8ByteSequenceLength(input.value[endIdx]), 1), input.value.length);
    }
    const literal = cut(input.value, 0, endIdx);
    input.value = cut(input.value, endIdx);
    return { kind: SyntaxComponentKindTag.Literal, value: literal };
  }
  return null;
}

function syntaxComponentKindToCss(self: SyntaxComponentKind, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self.kind) {
    case SyntaxComponentKindTag.Length:
      return dest.writeStrString("<length>");
    case SyntaxComponentKindTag.Number:
      return dest.writeStrString("<number>");
    case SyntaxComponentKindTag.Percentage:
      return dest.writeStrString("<percentage>");
    case SyntaxComponentKindTag.LengthPercentage:
      return dest.writeStrString("<length-percentage>");
    case SyntaxComponentKindTag.Color:
      return dest.writeStrString("<color>");
    case SyntaxComponentKindTag.Image:
      return dest.writeStrString("<image>");
    case SyntaxComponentKindTag.Url:
      return dest.writeStrString("<url>");
    case SyntaxComponentKindTag.Integer:
      return dest.writeStrString("<integer>");
    case SyntaxComponentKindTag.Angle:
      return dest.writeStrString("<angle>");
    case SyntaxComponentKindTag.Time:
      return dest.writeStrString("<time>");
    case SyntaxComponentKindTag.Resolution:
      return dest.writeStrString("<resolution>");
    case SyntaxComponentKindTag.TransformFunction:
      return dest.writeStrString("<transform-function>");
    case SyntaxComponentKindTag.TransformList:
      return dest.writeStrString("<transform-list>");
    case SyntaxComponentKindTag.CustomIdent:
      return dest.writeStrString("<custom-ident>");
    case SyntaxComponentKindTag.String:
      return dest.writeStrString("<string>");
    case SyntaxComponentKindTag.Literal:
      return dest.writeStr(self.value);
  }
}

function isIdentStart(c: u8): boolean {
  "use inline";
  // https://drafts.csswg.org/css-syntax-3/#ident-start-code-point
  return (c >= ch("A") && c <= ch("Z")) || (c >= ch("a") && c <= ch("z")) || c >= 128 || c === ch("_");
}

function isNameCodePoint(c: u8): boolean {
  "use inline";
  // https://drafts.csswg.org/css-syntax-3/#ident-code-point
  return isIdentStart(c) || (c >= ch("0") && c <= ch("9")) || c === ch("-");
}

export const enum ParsedComponentKind {
  /** A `<length>` value. */
  Length,
  /** A `<number>` value. */
  Number,
  /** A `<percentage>` value. */
  Percentage,
  /** A `<length-percentage>` value. */
  LengthPercentage,
  /** A `<color>` value. */
  Color,
  /** An `<image>` value. */
  Image,
  /** A `<url>` value. */
  Url,
  /** An `<integer>` value. */
  Integer,
  /** An `<angle>` value. */
  Angle,
  /** A `<time>` value. */
  Time,
  /** A `<resolution>` value. */
  Resolution,
  /** A `<transform-function>` value. */
  TransformFunction,
  /** A `<transform-list>` value. */
  TransformList,
  /** A `<custom-ident>` value. */
  CustomIdent,
  /** A `<string>` value. */
  String,
  /** A literal value. */
  Literal,
  /** A repeated component value. */
  Repeated,
  /** A raw token stream. */
  TokenList,
}
export type ParsedComponent =
  | { readonly kind: ParsedComponentKind.Length; readonly value: Length }
  | { readonly kind: ParsedComponentKind.Number; readonly value: f32 }
  | { readonly kind: ParsedComponentKind.Percentage; readonly value: Percentage }
  | { readonly kind: ParsedComponentKind.LengthPercentage; readonly value: DimensionPercentage<LengthValue> }
  | { readonly kind: ParsedComponentKind.Color; readonly value: CssColor }
  | { readonly kind: ParsedComponentKind.Image; readonly value: Image }
  | { readonly kind: ParsedComponentKind.Url; readonly value: CssUrl }
  | { readonly kind: ParsedComponentKind.Integer; readonly value: i32 }
  | { readonly kind: ParsedComponentKind.Angle; readonly value: Angle }
  | { readonly kind: ParsedComponentKind.Time; readonly value: Time }
  | { readonly kind: ParsedComponentKind.Resolution; readonly value: Resolution }
  | { readonly kind: ParsedComponentKind.TransformFunction; readonly value: Transform }
  | { readonly kind: ParsedComponentKind.TransformList; readonly value: TransformList }
  | { readonly kind: ParsedComponentKind.CustomIdent; readonly value: Bytes }
  | { readonly kind: ParsedComponentKind.String; readonly value: Bytes }
  | { readonly kind: ParsedComponentKind.Literal; readonly value: Bytes }
  | { readonly kind: ParsedComponentKind.Repeated; readonly value: Repeated }
  | { readonly kind: ParsedComponentKind.TokenList; readonly value: Pinned<TokenList> };

/** A repeated component value. */
class Repeated implements Value {
  constructor(
    /** The components to repeat. */
    readonly components: Pinned<Vec<ParsedComponent>>,
    /** A multiplier describing how the components repeat. */
    readonly multiplier: Multiplier,
  ) {}

  deepClone(): Repeated {
    // Hand-expanded `css.implementDeepClone` (field-wise reflection):
    // ArrayList → Vec deep-cloned per element; `Multiplier` is `Copy`.
    return new Repeated(
      mappedList<ParsedComponent, ParsedComponent>(this.components.all(), item => parsedComponentDeepClone(item)),
      this.multiplier,
    );
  }
}

export function parsedComponentToCss(self: ParsedComponent, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self.kind) {
    case ParsedComponentKind.Length:
      return lengthToCss(self.value, dest);
    case ParsedComponentKind.Number:
      return cssNumberFnsToCss(self.value, dest);
    case ParsedComponentKind.Percentage:
      return percentageToCss(self.value, dest);
    case ParsedComponentKind.LengthPercentage:
      return dimensionPercentageToCss(self.value, dest, OfDimensionPercentageLengthValue, lengthValueToCssToCss);
    case ParsedComponentKind.Color:
      return cssColorToCss(self.value, dest);
    case ParsedComponentKind.Image:
      return imageToCss(self.value, dest);
    case ParsedComponentKind.Url:
      return self.value.toCss(dest);
    case ParsedComponentKind.Integer:
      return cssIntegerFnsToCss(self.value, dest);
    case ParsedComponentKind.Angle:
      return angleToCss(self.value, dest);
    case ParsedComponentKind.Time:
      return timeToCss(self.value, dest);
    case ParsedComponentKind.Resolution:
      return resolutionToCss(self.value, dest);
    case ParsedComponentKind.TransformFunction:
      return transformToCss(self.value, dest);
    case ParsedComponentKind.TransformList:
      return self.value.toCss(dest);
    case ParsedComponentKind.CustomIdent:
      return customIdentToCss(self.value, dest);
    case ParsedComponentKind.String:
      return cssStringFnsToCss(self.value, dest);
    case ParsedComponentKind.Literal:
      return dest.serializeIdentifier(self.value);
    case ParsedComponentKind.Repeated: {
      const r = self.value;
      const all = r.components.all();
      return dest.writeSeparated(
        all,
        d => {
          switch (r.multiplier) {
            case Multiplier.Comma: {
              const result = d.delim(ch(","), false);
              if (result instanceof ThrownPrintErr) return result;
              return true;
            }
            case Multiplier.Space: {
              const result = d.writeChar(ch(" "));
              if (result instanceof ThrownPrintErr) return result;
              return true;
            }
            default:
              unreachable();
          }
        },
        (d: Pinned<Printer>, c: ParsedComponent): true | ThrownPrintErr => {
          const result = parsedComponentToCss(c, d);
          if (result instanceof ThrownPrintErr) return result;
          return true;
        },
      );
    }
    case ParsedComponentKind.TokenList:
      return self.value.toCss(dest);
  }
}

export function parsedComponentDeepClone(self: ParsedComponent): ParsedComponent {
  // Payload signatures aren't yet uniform across the crate (some `deepClone()`
  // take no arena, some take `&Arena`, some are `Copy`), so the `#[derive(DeepClone)]`
  // macro can't cover this enum until the signatures are unified.
  switch (self.kind) {
    case ParsedComponentKind.Length:
      return { kind: ParsedComponentKind.Length, value: lengthDeepClone(self.value) };
    case ParsedComponentKind.Number:
      return { kind: ParsedComponentKind.Number, value: self.value };
    case ParsedComponentKind.Percentage:
      return { kind: ParsedComponentKind.Percentage, value: self.value };
    case ParsedComponentKind.LengthPercentage:
      return { kind: ParsedComponentKind.LengthPercentage, value: dimensionPercentageDeepClone(self.value) };
    case ParsedComponentKind.Color:
      return { kind: ParsedComponentKind.Color, value: cssColorDeepClone(self.value) };
    case ParsedComponentKind.Image:
      return { kind: ParsedComponentKind.Image, value: imageDeepClone(self.value) };
    case ParsedComponentKind.Url:
      return { kind: ParsedComponentKind.Url, value: self.value.deepClone() };
    case ParsedComponentKind.Integer:
      return { kind: ParsedComponentKind.Integer, value: self.value };
    case ParsedComponentKind.Angle:
      return { kind: ParsedComponentKind.Angle, value: self.value };
    case ParsedComponentKind.Time:
      return { kind: ParsedComponentKind.Time, value: self.value };
    case ParsedComponentKind.Resolution:
      return { kind: ParsedComponentKind.Resolution, value: self.value };
    case ParsedComponentKind.TransformFunction:
      return { kind: ParsedComponentKind.TransformFunction, value: transformDeepClone(self.value) };
    case ParsedComponentKind.TransformList:
      return { kind: ParsedComponentKind.TransformList, value: self.value.deepClone() };
    case ParsedComponentKind.CustomIdent:
      return { kind: ParsedComponentKind.CustomIdent, value: self.value };
    case ParsedComponentKind.String:
      return { kind: ParsedComponentKind.String, value: self.value };
    case ParsedComponentKind.Literal:
      return { kind: ParsedComponentKind.Literal, value: self.value };
    case ParsedComponentKind.Repeated:
      return { kind: ParsedComponentKind.Repeated, value: self.value.deepClone() };
    case ParsedComponentKind.TokenList:
      return { kind: ParsedComponentKind.TokenList, value: pinned(self.value.deepClone()) };
  }
}

/**
 * A [multiplier](https://drafts.css-houdini.org/css-properties-values-api/#multipliers) for a
 * [SyntaxComponent](SyntaxComponent). Indicates whether and how the component may be repeated.
 */
const enum Multiplier {
  /** The component may not be repeated. */
  None,
  /** The component may repeat one or more times, separated by spaces. */
  Space,
  /** The component may repeat one or more times, separated by commas. */
  Comma,
}
