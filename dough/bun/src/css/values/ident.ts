"use on demand";
"use among threads";
import { bytesOf64 } from "../../../rust/buf.ts";
import { type Bytes, isSame, startsWithText } from "../../../rust/bytes.ts";
import { caught } from "../../../rust/core.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { type AstRef, refEql, refInnerIndex } from "../../ast/index.ts";
import type { AstSymbol } from "../../ast/symbol.ts";
import { eqlAnyCaseInsensitiveAscii, eqlCaseInsensitiveAsciiCheckLength } from "../../bun-core/index.ts";
import { smallListAppend, smallListDefault, smallListLen, smallListSlice } from "../../collections/index.ts";
import { ThrownPrintErr } from "../../common/records.ts";
import { CssTokenKind, type Parser, type ParserOptions } from "../css-parser.ts";
import { ParserErrorTag, ThrownParseErrorParserError, spareParseErrorParserError, thrownParseErrorParserError } from "../error.ts";
import {
  customIdentDeepClone as genericsCustomIdentDeepClone,
  genericsEqlCssEql_U8s,
  optionEql,
  smallListDeepClone,
  smallListEql,
  u8sEql,
} from "../generics.ts";
import type { Printer } from "../printer.ts";
import { type Specifier, SpecifierTag, specifierCssEqlEql, specifierHash, specifierParse } from "../properties/css-modules.ts";
import type { Wyhash } from "../../wyhash/index.ts";

const IS_RESERVED_CUSTOM_IDENT_TABLE: Lasting<Bytes[]> = [
  letters("initial"),
  letters("inherit"),
  letters("unset"),
  letters("default"),
  letters("revert"),
  letters("revert-layer"),
  letters("revert-rule"),
];

export function customIdentEql(self: Bytes, other: Bytes): boolean {
  return genericsEqlCssEql_U8s(self, other);
}

export function dashedIdentEql(self: Bytes, other: Bytes): boolean {
  return genericsEqlCssEql_U8s(self, other);
}

export function identEql(self: Bytes, other: Bytes): boolean {
  return genericsEqlCssEql_U8s(self, other);
}

export function customIdentDeepClone(self: Bytes): Bytes {
  return self;
}

export function customIdentHash(self: Bytes, hasher: Pinned<Wyhash>): void {
  "use inline";
  // Hash the arena slice bytes.
  hasher.update(self);
}

export function dashedIdentHash(self: Bytes, hasher: Pinned<Wyhash>): void {
  "use inline";
  // Hash the arena slice bytes.
  hasher.update(self);
}

export function identHash(self: Bytes, hasher: Pinned<Wyhash>): void {
  "use inline";
  // Hash the arena slice bytes.
  hasher.update(self);
}

/**
 * A CSS [`<dashed-ident>`](https://www.w3.org/TR/css-values-4/#dashed-idents) reference.
 *
 * Dashed idents are used in cases where an identifier can be either author defined _or_ CSS-defined.
 * Author defined idents must start with two dash characters ("--") or parsing will fail.
 *
 * In CSS modules, when the `dashedIdents` option is enabled, the identifier may be followed by the
 * `from` keyword and an argument indicating where the referenced identifier is declared (e.g. a filename).
 */
export class DashedIdentReference implements Value {
  constructor(
    /** The referenced identifier. */
    readonly ident: Bytes,
    /**
     * CSS modules extension: the filename where the variable is defined.
     * Only enabled when the CSS modules `dashedIdents` option is turned on.
     */
    readonly from: Specifier | null,
  ) {}

  eql(rhs: DashedIdentReference): boolean {
    // Field-wise over `ident` and `from`.
    return dashedIdentEql(this.ident, rhs.ident) && optionEql(this.from, rhs.from, specifierCssEqlEql);
  }

  hash(hasher: Pinned<Wyhash>): void {
    dashedIdentHash(this.ident, hasher);
    const from = this.from;
    if (from !== null) specifierHash(from, hasher);
  }

  deepClone(): DashedIdentReference {
    return this;
  }

  static parseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): DashedIdentReference {
    const ident = dashedIdentParse(input);
    const cssModules = options.cssModules;
    let from: Specifier | null;
    if (cssModules !== null && cssModules.dashedIdents) {
      let result: true | ThrownParseErrorParserError;
      try {
        input.tryParseAParserVoid(i => {
          i.expectIdentMatching(letters("from"));
        });
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownParseErrorParserError)) throw e;
        spareParseErrorParserError(e);
        result = e;
      }
      if (!(result instanceof ThrownParseErrorParserError)) from = specifierParse(input);
      else from = null;
    } else {
      from = null;
    }
    return new DashedIdentReference(ident, from);
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    const m = dest.cssModule;
    const dashedIdents = m !== null && m.config.dashedIdents;
    if (dashedIdents) {
      const sourceIndex = dest.loc.sourceIndex;
      // Borrowck forbids handing
      // `dest` to a method on `dest.cssModule`, so resolve the path
      // here and pass the slice down. The `?` propagates the
      // `importRecord` error path.
      const x = this.from;
      let specifierPath: Bytes | null;
      if (x !== null && x.kind === SpecifierTag.ImportRecordIndex) {
        const idx = x.value;
        const result = dest.importRecord(idx);
        if (result instanceof ThrownPrintErr) return result;
        specifierPath = result.path.text;
      } else {
        specifierPath = null;
      }
      const name = dest.cssModule!.referenceDashed(this.ident, this.from, specifierPath, sourceIndex);
      if (name !== null) {
        const result = dest.writeStr(letters("--"));
        if (result instanceof ThrownPrintErr) return result;
        return dest.serializeName(name);
      }
    }
    return dest.writeDashedIdent(this.ident);
  }

  eqlDashedIdentReference(other: DashedIdentReference): boolean {
    return this.eql(other);
  }

  hashWyhash(hasher: Pinned<Wyhash>): void {
    this.hash(hasher);
  }

  deepCloneDeepClone(): DashedIdentReference {
    return this.deepClone();
  }
}

export function newDashedIdent(v: Bytes): Bytes | null {
  return startsWithText(v, "--") ? v : null;
}

export function dashedIdentParse(input: Pinned<Parser>): Bytes {
  const location = input.currentSourceLocation();
  const ident = input.expectIdent();
  const bytes = newDashedIdent(ident);
  if (bytes === null) throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: ident }));
  return bytes;
}

export function dashedIdentToCss(self: Bytes, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return dest.writeDashedIdent(self);
}

export function identParse(input: Pinned<Parser>): Bytes {
  "use inline";
  const ident = input.expectIdent();
  return ident;
}

export function identToCss(self: Bytes, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return dest.serializeIdentifier(self);
}

/** An `Ident`, or the bundler's `Ref` to a local name of a CSS module. */
export const enum IdentOrRefKind {
  Ident,
  Ref,
}
export type IdentOrRef =
  { readonly kind: IdentOrRefKind.Ident; readonly value: Bytes } | { readonly kind: IdentOrRefKind.Ref; readonly value: AstRef };

export function identOrRefAsRef(self: IdentOrRef): AstRef | null {
  "use inline";
  if (self.kind === IdentOrRefKind.Ident) return null;
  return self.value;
}

export function identOrRefAsOriginalString(self: IdentOrRef, symbols: Lasting<Pinned<AstSymbol>[]>): Bytes {
  "use inline";
  if (self.kind === IdentOrRefKind.Ident) return self.value;
  return symbols[refInnerIndex(self.value)].originalName;
}

export function identOrRefHash(self: IdentOrRef, hasher: Pinned<Wyhash>): void {
  "use inline";
  if (self.kind === IdentOrRefKind.Ident) {
    const ident = self.value;
    hasher.update(ident);
    return;
  }
  hasher.update(bytesOf64(self.value));
}

export function identOrRefEql(self: IdentOrRef, other: IdentOrRef): boolean {
  if (self.kind === IdentOrRefKind.Ident && other.kind === IdentOrRefKind.Ident) return isSame(self.value, other.value);
  if (self.kind === IdentOrRefKind.Ref && other.kind === IdentOrRefKind.Ref) return refEql(self.value, other.value);
  return false;
}

/**
 * ASCII-case-insensitive check for the words reserved from the
 * [`<custom-ident>`](https://www.w3.org/TR/css-values-4/#custom-idents)
 * production: the CSS-wide keywords + `default`.
 *
 * `default` is *not* a CSS-wide keyword (cf. `CSSWideKeyword`); it is
 * reserved separately by css-values-4. `none` is *not* in this set —
 * `<keyframes-name>` / `<single-animation-name>` callers check it themselves.
 */
export function isReservedCustomIdent(s: Bytes): boolean {
  return eqlAnyCaseInsensitiveAscii(s, IS_RESERVED_CUSTOM_IDENT_TABLE);
}

export function newCustomIdent(v: Bytes): Bytes | null {
  return !isReservedCustomIdent(v) ? v : null;
}

export function customIdentParse(input: Pinned<Parser>): Bytes {
  const location = input.currentSourceLocation();
  const ident = input.expectIdent();
  const bytes = newCustomIdent(ident);
  if (bytes === null) throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: ident }));
  return bytes;
}

export function customIdentToCss(self: Bytes, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return customIdentToCssWithOptions(self, dest, true);
}

/** Write the custom ident to CSS. */
export function customIdentToCssWithOptions(self: Bytes, dest: Pinned<Printer>, enabledCssModules: boolean): true | ThrownPrintErr {
  const cssModuleCustomIdentsEnabled = enabledCssModules && dest.cssModule !== null && dest.cssModule.config.customIdents;
  return dest.writeIdent(self, cssModuleCustomIdentsEnabled);
}

export function noneOrCustomIdentListDeepClone(self: NoneOrCustomIdentList): NoneOrCustomIdentList {
  "use inline";
  if (self.kind === NoneOrCustomIdentListKind.None) return { kind: NoneOrCustomIdentListKind.None };
  return { kind: NoneOrCustomIdentListKind.Idents, value: pinned(smallListDeepClone(self.value, genericsCustomIdentDeepClone)) };
}

export function noneOrCustomIdentListEql(self: NoneOrCustomIdentList, other: NoneOrCustomIdentList): boolean {
  "use inline";
  if (self.kind === NoneOrCustomIdentListKind.None && other.kind === NoneOrCustomIdentListKind.None) return true;
  if (self.kind === NoneOrCustomIdentListKind.Idents && other.kind === NoneOrCustomIdentListKind.Idents) {
    return smallListEql<Vec<Bytes>, Bytes, Bytes>(self.value, other.value, u8sEql);
  }
  return false;
}

/**
 * `none | <custom-ident>+`: the `none` keyword, or a space-separated list of
 * [`<custom-ident>`](https://www.w3.org/TR/css-values-4/#custom-idents) values.
 */
export const enum NoneOrCustomIdentListKind {
  /** The `none` keyword. */
  None,
  /** A list of idents. */
  Idents,
}
export type NoneOrCustomIdentList =
  | { readonly kind: NoneOrCustomIdentListKind.None }
  | { readonly kind: NoneOrCustomIdentListKind.Idents; readonly value: Pinned<Vec<Bytes>> };

export function noneOrCustomIdentListParse(input: Pinned<Parser>): NoneOrCustomIdentList {
  const idents = pinned(smallListDefault<Bytes>());
  for (;;) {
    const ident = caught(() => input.tryParse<Bytes>(customIdentParse), ThrownParseErrorParserError, spareParseErrorParserError);
    if (!!(ident instanceof ThrownParseErrorParserError)) break;
    if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("none"))) {
      if (smallListLen(idents) === 0) return { kind: NoneOrCustomIdentListKind.None };
      throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
    }
    smallListAppend(idents, ident);
  }
  if (smallListLen(idents) === 0) throw thrownParseErrorParserError(input.newErrorForNextToken());
  return { kind: NoneOrCustomIdentListKind.Idents, value: idents };
}

export function noneOrCustomIdentListToCss(self: NoneOrCustomIdentList, dest: Pinned<Printer>): true | ThrownPrintErr {
  if (self.kind === NoneOrCustomIdentListKind.None) return dest.writeStr(letters("none"));
  const idents = self.value;
  return dest.writeSeparated(
    smallListSlice<Vec<Bytes>, Bytes>(idents),
    d => {
      const writeChar = d.writeChar(ch(" "));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      return true;
    },
    (d: Pinned<Printer>, ident: Bytes): true | ThrownPrintErr => {
      const result = customIdentToCss(ident, d);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    },
  );
}
