"use on demand";
"use among threads";
import { type Bytes, isTextInAnyCase } from "../../../rust/bytes.ts";
import { caught } from "../../../rust/core.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, mappedList, pinned } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { eqlCaseInsensitiveAsciiCheckLength } from "../../bun-core/index.ts";
import { ThrownPrintErr } from "../../common/records.ts";
import { CssTokenKind, EnumPropertyToCss, type Parser, ParserOptions, type ParserState } from "../css-parser.ts";
import { DeclarationBlock } from "../declaration.ts";
import { BasicParseErrorKindTag, ThrownParseErrorParserError, spareParseErrorParserError, thrownParseErrorParserError } from "../error.ts";
import type { VendorPrefix } from "../index.ts";
import type { Printer } from "../printer.ts";
import { declBlock as rulesDeclBlock, declBlockToCss, vendorPrefixToCss } from "./index.ts";
import { FIELDS_TABLE } from "../tables.ts";
import { isReservedCustomIdent, newCustomIdent } from "../values/ident.ts";
import { type Percentage, percentageParse, percentageToCss } from "../values/percentage.ts";

/** A [named timeline range](https://drafts.csswg.org/scroll-animations-1/#view-timelines-ranges). */
const enum TimelineRangeName {
  Cover,
  Contain,
  Entry,
  Exit,
  EntryCrossing,
  ExitCrossing,
  Scroll,
}

/** `<keyframes-name> = <custom-ident> | <string>` */
export const enum KeyframesNameKind {
  /** `<custom-ident>` of a `@keyframes` name. */
  Ident,
  /** `<string>` of a `@keyframes` name. */
  Custom,
}
export type KeyframesName =
  { readonly kind: KeyframesNameKind.Ident; readonly value: Bytes } | { readonly kind: KeyframesNameKind.Custom; readonly value: Bytes };

function keyframesNameToCss(self: KeyframesName, dest: Pinned<Printer>): true | ThrownPrintErr {
  const cssModule = dest.cssModule;
  const cssModuleAnimationEnabled = cssModule !== null && cssModule.config.animation;
  if (self.kind === KeyframesNameKind.Ident) {
    const ident = self.value;
    const result = dest.writeIdent(ident, cssModuleAnimationEnabled);
    if (result instanceof ThrownPrintErr) return result;
  } else {
    const s = self.value;
    // CSS-wide keywords and `none` cannot remove quotes.
    if (eqlCaseInsensitiveAsciiCheckLength(s, letters("none")) || isReservedCustomIdent(s)) {
      const result = dest.serializeString(s);
      if (result instanceof ThrownPrintErr) return result;
    } else {
      const result = dest.writeIdent(s, cssModuleAnimationEnabled);
      if (result instanceof ThrownPrintErr) return result;
    }
  }
  return true;
}

function keyframesNameDeepClone(self: KeyframesName): KeyframesName {
  "use inline";
  if (self.kind === KeyframesNameKind.Ident) return { kind: KeyframesNameKind.Ident, value: self.value };
  return { kind: KeyframesNameKind.Custom, value: self.value };
}

export function keyframesNameParse(input: Pinned<Parser>): KeyframesName {
  const tok = input.next();
  if (tok.kind === CssTokenKind.Ident) {
    const s = tok.value;
    // CSS-wide keywords without quotes throws an error.
    if (!eqlCaseInsensitiveAsciiCheckLength(s, letters("none"))) {
      const ident = newCustomIdent(s);
      if (ident !== null) return { kind: KeyframesNameKind.Ident, value: ident };
    }
    throw thrownParseErrorParserError(input.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: s }));
  }
  if (tok.kind === CssTokenKind.QuotedString) return { kind: KeyframesNameKind.Custom, value: tok.value };
  throw thrownParseErrorParserError(input.newUnexpectedTokenError(tok));
}

function FromFrom(v: TimelineRangeName): string {
  "use inline";
  switch (v) {
    case TimelineRangeName.Cover:
      return "cover";
    case TimelineRangeName.Contain:
      return "contain";
    case TimelineRangeName.Entry:
      return "entry";
    case TimelineRangeName.Exit:
      return "exit";
    case TimelineRangeName.EntryCrossing:
      return "entry-crossing";
    case TimelineRangeName.ExitCrossing:
      return "exit-crossing";
    default:
      return "scroll";
  }
}

function timelineRangeNameFromAsciiCaseInsensitive(ident: Bytes): TimelineRangeName | null {
  return keywordsGetAsciiCaseInsensitive(ident);
}

function timelineRangeNameToCss(self: TimelineRangeName, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return EnumPropertyToCss<TimelineRangeName>(self, dest, FromFrom);
}

export const enum KeyframeSelectorKind {
  /** An explicit percentage. */
  Percentage,
  /** The `from` keyword. Equivalent to 0%. */
  From,
  /** The `to` keyword. Equivalent to 100%. */
  To,
  /** A [named timeline range selector](https://drafts.csswg.org/scroll-animations-1/#named-range-keyframes). */
  TimelineRangePercentage,
}
export type KeyframeSelector =
  | { readonly kind: KeyframeSelectorKind.Percentage; readonly value: Percentage }
  | { readonly kind: KeyframeSelectorKind.From }
  | { readonly kind: KeyframeSelectorKind.To }
  | { readonly kind: KeyframeSelectorKind.TimelineRangePercentage; readonly first: TimelineRangeName; readonly second: Percentage };

function keyframeSelectorToCss(self: KeyframeSelector, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self.kind) {
    case KeyframeSelectorKind.Percentage: {
      const p = self.value;
      if (dest.minify && p === Math.fround(1)) {
        const result = dest.writeStrString("to");
        if (result instanceof ThrownPrintErr) return result;
      } else {
        const result = percentageToCss(p, dest);
        if (result instanceof ThrownPrintErr) return result;
      }
      break;
    }
    case KeyframeSelectorKind.From:
      if (dest.minify) {
        const result = dest.writeStrString("0%");
        if (result instanceof ThrownPrintErr) return result;
      } else {
        const result = dest.writeStrString("from");
        if (result instanceof ThrownPrintErr) return result;
      }
      break;
    case KeyframeSelectorKind.To: {
      const result = dest.writeStrString("to");
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case KeyframeSelectorKind.TimelineRangePercentage: {
      const { first: name, second: percentage } = self;
      const result = timelineRangeNameToCss(name, dest);
      if (result instanceof ThrownPrintErr) return result;
      const writeChar = dest.writeChar(ch(" "));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      const css = percentageToCss(percentage, dest);
      if (css instanceof ThrownPrintErr) return css;
      break;
    }
  }
  return true;
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywordsGetAsciiCaseInsensitive(key: Bytes): TimelineRangeName | null {
  switch (key.length) {
    case 4:
      if (isTextInAnyCase(key, "exit")) return TimelineRangeName.Exit;
      break;
    case 5:
      if (isTextInAnyCase(key, "cover")) return TimelineRangeName.Cover;
      if (isTextInAnyCase(key, "entry")) return TimelineRangeName.Entry;
      break;
    case 6:
      if (isTextInAnyCase(key, "scroll")) return TimelineRangeName.Scroll;
      break;
    case 7:
      if (isTextInAnyCase(key, "contain")) return TimelineRangeName.Contain;
      break;
    case 13:
      if (isTextInAnyCase(key, "exit-crossing")) return TimelineRangeName.ExitCrossing;
      break;
    case 14:
      if (isTextInAnyCase(key, "entry-crossing")) return TimelineRangeName.EntryCrossing;
      break;
  }
  return null;
}

function keyframeSelectorDeepClone(self: KeyframeSelector): KeyframeSelector {
  switch (self.kind) {
    case KeyframeSelectorKind.Percentage:
      return { kind: KeyframeSelectorKind.Percentage, value: self.value };
    case KeyframeSelectorKind.From:
      return { kind: KeyframeSelectorKind.From };
    case KeyframeSelectorKind.To:
      return { kind: KeyframeSelectorKind.To };
    case KeyframeSelectorKind.TimelineRangePercentage: {
      const name = self.first;
      return { kind: KeyframeSelectorKind.TimelineRangePercentage, first: name, second: self.second };
    }
  }
}

function keyframeSelectorParse(input: Pinned<Parser>): KeyframeSelector {
  const result = caught(() => input.tryParse<f32>(percentageParse), ThrownParseErrorParserError, spareParseErrorParserError);
  if (!(result instanceof ThrownParseErrorParserError)) return { kind: KeyframeSelectorKind.Percentage, value: result };
  const location = input.currentSourceLocation();
  const ident = input.expectIdent();
  if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("from"))) return { kind: KeyframeSelectorKind.From };
  if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("to"))) return { kind: KeyframeSelectorKind.To };
  const name = timelineRangeNameFromAsciiCaseInsensitive(ident);
  if (name !== null) return { kind: KeyframeSelectorKind.TimelineRangePercentage, first: name, second: percentageParse(input) };
  throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: ident }));
}

/**
 * An individual keyframe within an `@keyframes` rule.
 *
 * See [KeyframesRule](KeyframesRule).
 */
export class Keyframe implements Value {
  constructor(
    /** A list of keyframe selectors to associate with the declarations in this keyframe. */
    readonly selectors: Inline<Pinned<Vec<KeyframeSelector>>>,
    /** The declarations for this keyframe. */
    readonly declarations: Inline<Pinned<DeclarationBlock>>,
  ) {}

  moved(): Keyframe {
    return new Keyframe(this.selectors.moved(), this.declarations.moved());
  }

  become(this: Pinned<Keyframe>, other: Keyframe): void {
    this.selectors.become(other.selectors);
    this.declarations.become(other.declarations);
  }

  toCss(this: Pinned<Keyframe>, dest: Pinned<Printer>): true | ThrownPrintErr {
    const all = this.selectors.all();
    const result = dest.writeSeparated(
      all,
      d => {
        const delim = d.delim(ch(","), false);
        if (delim instanceof ThrownPrintErr) return delim;
        return true;
      },
      (d: Pinned<Printer>, sel: KeyframeSelector): true | ThrownPrintErr => {
        return keyframeSelectorToCss(sel, d);
      },
    );
    if (result instanceof ThrownPrintErr) return result;
    return declBlockToCss(this.declarations, dest);
  }

  deepClone(this: Pinned<Keyframe>): Keyframe {
    return new Keyframe(
      mappedList<KeyframeSelector, KeyframeSelector>(this.selectors.all(), item => keyframeSelectorDeepClone(item)).moved(),
      rulesDeclBlock(this.declarations),
    );
  }
}

export class KeyframesRule implements Value {
  constructor(
    /**
     * The animation name.
     * <keyframes-name> = <custom-ident> | <string>
     */
    readonly name: KeyframesName,
    /** A list of keyframes in the animation. */
    readonly keyframes: Inline<Pinned<Records<Keyframe>>>,
    /** A vendor prefix for the rule, e.g. `@-webkit-keyframes`. */
    readonly vendorPrefix: VendorPrefix,
  ) {}

  toCss(this: Pinned<KeyframesRule>, dest: Pinned<Printer>): true | ThrownPrintErr {
    // #[cfg(feature = "sourcemap")]
    // dest.add_mapping(self.loc);
    let firstRule: boolean = true;
    // VendorPrefix is `bitflags!`, so iterate the flag constants directly
    // and use `.contains()`.
    for (const prefix of PREFIXES) {
      if ((this.vendorPrefix & prefix) === prefix) {
        if (firstRule) {
          firstRule = false;
        } else {
          if (!dest.minify) {
            // no indent
            const result = dest.writeChar(10);
            if (result instanceof ThrownPrintErr) return result;
          }
          const result = dest.newline();
          if (result instanceof ThrownPrintErr) return result;
        }
        const result = dest.writeChar(ch("@"));
        if (result instanceof ThrownPrintErr) return result;
        const vendorPrefix = vendorPrefixToCss(prefix, dest);
        if (vendorPrefix instanceof ThrownPrintErr) return vendorPrefix;
        const writeStrString = dest.writeStrString("keyframes ");
        if (writeStrString instanceof ThrownPrintErr) return writeStrString;
        const css = keyframesNameToCss(this.name, dest);
        if (css instanceof ThrownPrintErr) return css;
        const whitespace = dest.whitespace();
        if (whitespace instanceof ThrownPrintErr) return whitespace;
        const writeChar = dest.writeChar(ch("{"));
        if (writeChar instanceof ThrownPrintErr) return writeChar;
        dest.indent();
        // no indent
        const all = this.keyframes.all();
        const destResult = dest.writeSeparated(
          all,
          d => {
            if (d.minify) return true;
            const writeChar = d.writeChar(10);
            if (writeChar instanceof ThrownPrintErr) return writeChar;
            return true;
          },
          (d: Pinned<Printer>, kf: Pinned<Keyframe>): true | ThrownPrintErr => {
            const newline = d.newline();
            if (newline instanceof ThrownPrintErr) return newline;
            return kf.toCss(d);
          },
        );
        if (destResult instanceof ThrownPrintErr) return destResult;
        dest.dedent();
        const newline = dest.newline();
        if (newline instanceof ThrownPrintErr) return newline;
        const destWriteChar = dest.writeChar(ch("}"));
        if (destWriteChar instanceof ThrownPrintErr) return destWriteChar;
      }
    }
    return true;
  }

  deepClone(this: Pinned<KeyframesRule>): KeyframesRule {
    const name = keyframesNameDeepClone(this.name);
    const all = this.keyframes.all();
    const records = pinned(new Records<Keyframe>());
    records.reserve(all.length);
    for (const item of all) records.push(item.deepClone());
    return new KeyframesRule(name, records.moved(), this.vendorPrefix);
  }
}

const PREFIXES: Bytes = FIELDS_TABLE;

export class KeyframesListParser implements Value {
  unused: u8 = 0;

  static parseValue(this_: Pinned<KeyframesListParser>, name: Bytes, input: Pinned<Parser>): Keyframe {
    throw thrownParseErrorParserError(
      input.newError({ kind: BasicParseErrorKindTag.unexpected_token, value: { kind: CssTokenKind.Ident, value: name } }),
    );
  }

  static parseQualified(this_: Pinned<KeyframesListParser>): boolean {
    return true;
  }

  static parseDeclarations(this_: Pinned<KeyframesListParser>): boolean {
    return false;
  }

  static parsePrelude(this_: Pinned<KeyframesListParser>, input: Pinned<Parser>): Vec<KeyframeSelector> {
    return input.parseCommaSeparated(keyframeSelectorParse);
  }

  static parseBlock(
    this_: Pinned<KeyframesListParser>,
    prelude: Pinned<Vec<KeyframeSelector>>,
    start: ParserState,
    input: Pinned<Parser>,
  ): Keyframe {
    const options = pinned(ParserOptions.default(null));
    // Unlike lightningcss: a browser drops an invalid item and keeps the keyframe.
    options.errorRecovery = true;
    const declarations = pinned(DeclarationBlock.parse(input, options));
    return new Keyframe(prelude.moved(), declarations.moved());
  }
}
