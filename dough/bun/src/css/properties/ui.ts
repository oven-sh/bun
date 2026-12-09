"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { Vec, vecOf } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { ThrownPrintErr } from "../../common/records.ts";
import { Feature } from "../compat.ts";
import type { PropertyHandlerContext } from "../context.ts";
import { CssTokenKind, type Parser, type Token } from "../css-parser.ts";
import { ParserErrorTag, ThrownParseErrorParserError, spareParseErrorParserError, thrownParseErrorParserError } from "../error.ts";
import type { Printer } from "../printer.ts";
import { CustomProperty, TokenList, TokenOrValueKind, customPropertyNameFromStr } from "./custom.ts";
import { type PropertyTableProperty, PropertyTablePropertyKind } from "./property-table.ts";

/** A value for the [color-scheme](https://drafts.csswg.org/css-color-adjust/#color-scheme-prop) property. */
export type ColorScheme = u8;

export function colorSchemeParse(input: Pinned<Parser>): ColorScheme {
  let res: ColorScheme = 0;
  let result: true | ThrownParseErrorParserError;
  try {
    input.tryParseAParserVoid((i: Pinned<Parser>): void => {
      i.expectIdentMatching(letters("normal"));
    });
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    result = e;
  }
  if (!(result instanceof ThrownParseErrorParserError)) return res;
  let result2: true | ThrownParseErrorParserError;
  try {
    input.tryParseAParserVoid((i: Pinned<Parser>): void => {
      i.expectIdentMatching(letters("only"));
    });
    result2 = true;
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    result2 = e;
  }
  if (!(result2 instanceof ThrownParseErrorParserError)) res = res | COLOR_SCHEME_ONLY;
  for (;;) {
    let result: true | ThrownParseErrorParserError;
    try {
      input.tryParseAParserVoid((i: Pinned<Parser>): void => {
        i.expectIdentMatching(letters("light"));
      });
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      spareParseErrorParserError(e);
      result = e;
    }
    if (!(result instanceof ThrownParseErrorParserError)) {
      if ((res & COLOR_SCHEME_DARK) === COLOR_SCHEME_DARK && (res & COLOR_SCHEME_LIGHT) !== COLOR_SCHEME_LIGHT)
        res = res | COLOR_SCHEME_DARK_FIRST;
      res = res | COLOR_SCHEME_LIGHT;
    } else {
      let result: true | ThrownParseErrorParserError;
      try {
        input.tryParseAParserVoid((i: Pinned<Parser>): void => {
          i.expectIdentMatching(letters("dark"));
        });
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownParseErrorParserError)) throw e;
        spareParseErrorParserError(e);
        result = e;
      }
      if (!(result instanceof ThrownParseErrorParserError)) {
        res = res | COLOR_SCHEME_DARK;
      } else {
        // Any other ident stays in the input, so the value is kept as written.
        break;
      }
    }
  }
  // Only is allowed at the start or the end.
  if ((res & COLOR_SCHEME_ONLY) !== COLOR_SCHEME_ONLY) {
    let result: true | ThrownParseErrorParserError;
    try {
      input.tryParseAParserVoid((i: Pinned<Parser>): void => {
        i.expectIdentMatching(letters("only"));
      });
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      spareParseErrorParserError(e);
      result = e;
    }
    if (!(result instanceof ThrownParseErrorParserError)) res = res | COLOR_SCHEME_ONLY;
  }
  if ((res & (COLOR_SCHEME_LIGHT | COLOR_SCHEME_DARK)) === 0) {
    throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
  }
  return res;
}

export function colorSchemeToCss(self: ColorScheme, dest: Pinned<Printer>): true | ThrownPrintErr {
  if (self === 0) return dest.writeStrString("normal");
  const darkFirst = (self & COLOR_SCHEME_DARK_FIRST) !== 0;
  if (darkFirst) {
    const result = dest.writeStrString("dark ");
    if (result instanceof ThrownPrintErr) return result;
  }
  if ((self & COLOR_SCHEME_LIGHT) === COLOR_SCHEME_LIGHT) {
    const result = dest.writeStrString("light");
    if (result instanceof ThrownPrintErr) return result;
    if ((self & COLOR_SCHEME_DARK) === COLOR_SCHEME_DARK && !darkFirst) {
      const writeChar = dest.writeChar(ch(" "));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
    }
  }
  if ((self & COLOR_SCHEME_DARK) === COLOR_SCHEME_DARK && !darkFirst) {
    const result = dest.writeStrString("dark");
    if (result instanceof ThrownPrintErr) return result;
  }
  if ((self & COLOR_SCHEME_ONLY) === COLOR_SCHEME_ONLY) {
    const result = dest.writeStrString(" only");
    if (result instanceof ThrownPrintErr) return result;
  }
  return true;
}

export function colorSchemeHandlerHandleProperty(
  property: PropertyTableProperty,
  dest: Pinned<Vec<PropertyTableProperty>>,
  context: Pinned<PropertyHandlerContext>,
): boolean {
  if (property.kind === PropertyTablePropertyKind.ColorScheme) {
    const colorScheme_ = property.value;
    if (context.targets.shouldCompileSame(Feature.LightDark)) {
      if ((colorScheme_ & COLOR_SCHEME_LIGHT) === COLOR_SCHEME_LIGHT) {
        dest.push(defineVar(letters("--buncss-light"), { kind: CssTokenKind.Ident, value: letters("initial") }));
        dest.push(defineVar(letters("--buncss-dark"), { kind: CssTokenKind.Whitespace, value: letters(" ") }));
        if ((colorScheme_ & COLOR_SCHEME_DARK) === COLOR_SCHEME_DARK) {
          context.addDarkRule(defineVar(letters("--buncss-light"), { kind: CssTokenKind.Whitespace, value: letters(" ") }));
          context.addDarkRule(defineVar(letters("--buncss-dark"), { kind: CssTokenKind.Ident, value: letters("initial") }));
        }
      } else if ((colorScheme_ & COLOR_SCHEME_DARK) === COLOR_SCHEME_DARK) {
        dest.push(defineVar(letters("--buncss-light"), { kind: CssTokenKind.Whitespace, value: letters(" ") }));
        dest.push(defineVar(letters("--buncss-dark"), { kind: CssTokenKind.Ident, value: letters("initial") }));
      }
    }
    // ColorScheme is `Copy` (bitflags u8), so reconstruct the variant directly.
    dest.push({ kind: PropertyTablePropertyKind.ColorScheme, value: colorScheme_ });
    return true;
  }
  return false;
}

function defineVar(name: Bytes, value: Token): PropertyTableProperty {
  // `TokenList.v` is `Vec<TokenOrValue>` (std Vec — see custom.rs:320), so no arena
  // threading is needed here.
  return {
    kind: PropertyTablePropertyKind.Custom,
    value: new CustomProperty(customPropertyNameFromStr(name), new TokenList(vecOf([{ kind: TokenOrValueKind.Token, value }]))),
  };
}

/** Indicates that the element supports a dark color scheme. */
const COLOR_SCHEME_DARK: ColorScheme = 1 << 1;

/** `dark light`: the order is the author's preference. */
const COLOR_SCHEME_DARK_FIRST: ColorScheme = 1 << 3;

/** Indicates that the element supports a light color scheme. */
const COLOR_SCHEME_LIGHT: ColorScheme = 1 << 0;

/** Forbids the user agent from overriding the color scheme for the element. */
const COLOR_SCHEME_ONLY: ColorScheme = 1 << 2;
