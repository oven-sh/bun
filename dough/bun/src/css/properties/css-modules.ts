"use on demand";
"use among threads";
import { bytesOf32 } from "../../../rust/buf.ts";
import { type Bytes, isSame } from "../../../rust/bytes.ts";
import { caught } from "../../../rust/core.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { ImportKind, type Loc } from "../../ast/index.ts";
import { eqlCaseInsensitiveAsciiCheckLength } from "../../bun-core/index.ts";
import { smallListAppend, smallListDefault, smallListLen, smallListSlice } from "../../collections/index.ts";
import { ThrownPrintErr } from "../../common/records.ts";
import type { Parser, ParserOptions } from "../css-parser.ts";
import { ParserErrorTag, ThrownParseErrorParserError, spareParseErrorParserError, thrownParseErrorParserError } from "../error.ts";
import type { Printer } from "../printer.ts";
import { customIdentParse, customIdentToCss } from "../values/ident.ts";
import type { Wyhash } from "../../wyhash/index.ts";

/** A value for the [composes](https://github.com/css-modules/css-modules/#dependencies) property from CSS modules. */
export class Composes implements Value {
  constructor(
    /** A list of class names to compose. */
    readonly names: Inline<Pinned<Vec<Bytes>>>,
    /** Where the class names are composed from. */
    public from: Specifier | null,
    /** The source location of the `composes` property. */
    public loc: Loc,
  ) {}

  moved(): Composes {
    return new Composes(this.names.moved(), this.from, this.loc);
  }

  become(this: Pinned<Composes>, other: Composes): void {
    this.names.become(other.names);
    this.from = other.from;
    this.loc = other.loc;
  }

  static parse(input: Pinned<Parser>): Composes {
    const loc = input.input.tokenizer.position;
    const names = pinned(smallListDefault<Bytes>());
    for (;;) {
      const name = caught(() => input.tryParse<Bytes>(composesParseOneIdent), ThrownParseErrorParserError, spareParseErrorParserError);
      if (!!(name instanceof ThrownParseErrorParserError)) break;
      smallListAppend(names, name);
    }
    if (smallListLen(names) === 0) throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_declaration }));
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
    const from = !(result instanceof ThrownParseErrorParserError) ? specifierParse(input) : null;
    return new Composes(names.moved(), from, loc);
  }

  toCss(this: Pinned<Composes>, dest: Pinned<Printer>): true | ThrownPrintErr {
    const result = dest.writeSeparated(
      smallListSlice<Vec<Bytes>, Bytes>(this.names),
      d => {
        const writeChar = d.writeChar(ch(" "));
        if (writeChar instanceof ThrownPrintErr) return writeChar;
        return true;
      },
      (d: Pinned<Printer>, name: Bytes): true | ThrownPrintErr => {
        return customIdentToCss(name, d);
      },
    );
    if (result instanceof ThrownPrintErr) return result;
    const from = this.from;
    if (from !== null) {
      const writeStr = dest.writeStr(letters(" from "));
      if (writeStr instanceof ThrownPrintErr) return writeStr;
      const css = specifierToCss(from, dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    return true;
  }

  deepClone(this: Pinned<Composes>): Composes {
    // `CustomIdent` is `Copy`, so an element-wise copy
    // into a fresh `SmallList` is the deep clone.
    const names = pinned(smallListDefault<Bytes>());
    for (const name of smallListSlice<Vec<Bytes>, Bytes>(this.names)) smallListAppend(names, name);
    const specifier = this.from;
    return new Composes(names.moved(), specifier !== null ? specifier : null, this.loc);
  }

  static eql(lhs: Pinned<Composes>, rhs: Pinned<Composes>): boolean {
    if (smallListLen(lhs.names) !== smallListLen(rhs.names)) return false;
    const all = smallListSlice<Vec<Bytes>, Bytes>(lhs.names);
    const bytess = smallListSlice<Vec<Bytes>, Bytes>(rhs.names);
    const count = Math.min(all.length, bytess.length);
    for (let i = 0; i < count; i++) {
      const a = all[i];
      const b = bytess[i];
      if (!isSame(a, b)) return false;
    }
    const a = lhs.from;
    const b = rhs.from;
    if (!(a === null && b === null) && !(a !== null && b !== null && specifierEql(a, b))) return false;
    return lhs.loc === rhs.loc;
  }

  eqlComposes(this: Pinned<Composes>, other: Pinned<Composes>): boolean {
    return Composes.eql(this, other);
  }

  deepCloneDeepClone(this: Pinned<Composes>): Composes {
    return this.deepClone();
  }

  static parseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): Composes {
    return Composes.parse(input);
  }

  toCssPrinter(this: Pinned<Composes>, dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

function composesParseOneIdent(input: Pinned<Parser>): Bytes {
  "use inline";
  const name = customIdentParse(input);
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("from"))) throw thrownParseErrorParserError(input.newErrorForNextToken());
  return name;
}

/**
 * Defines where the class names referenced in the `composes` property are located.
 *
 * See [Composes](Composes).
 */
export const enum SpecifierTag {
  /** The referenced name is global. */
  Global,
  /**
   * The referenced name comes from the specified file.
   *
   * Is an import record index
   */
  ImportRecordIndex,
}
export type Specifier = { readonly kind: SpecifierTag.Global } | { readonly kind: SpecifierTag.ImportRecordIndex; readonly value: u32 };

export function specifierCssEqlEql(self: Specifier, other: Specifier): boolean {
  return specifierEql(self, other);
}

function specifierEql(lhs: Specifier, rhs: Specifier): boolean {
  if (lhs.kind === SpecifierTag.Global && rhs.kind === SpecifierTag.Global) return true;
  if (lhs.kind === SpecifierTag.ImportRecordIndex && rhs.kind === SpecifierTag.ImportRecordIndex) return lhs.value === rhs.value;
  return false;
}

export function specifierParse(input: Pinned<Parser>): Specifier {
  input.skipWhitespace();
  const startPosition = input.input.tokenizer.position;
  const file = caught(() => input.tryParse<Bytes>(i => i.expectUrlOrString()), ThrownParseErrorParserError, spareParseErrorParserError);
  if (!(file instanceof ThrownParseErrorParserError)) {
    const endPosition = input.input.tokenizer.position;
    const importRecordIndex = input.addImportRecord(file, startPosition, endPosition, ImportKind.Composes);
    return { kind: SpecifierTag.ImportRecordIndex, value: importRecordIndex };
  }
  input.expectIdentMatching(letters("global"));
  return { kind: SpecifierTag.Global };
}

function specifierToCss(self: Specifier, dest: Pinned<Printer>): true | ThrownPrintErr {
  if (self.kind === SpecifierTag.Global) return dest.writeStr(letters("global"));
  const importRecordIndex = self.value;
  // .source_index => {},
  const result = dest.getImportRecordUrl(importRecordIndex);
  if (result instanceof ThrownPrintErr) return result;
  const url = result[0];
  return dest.serializeString(url);
}

export function specifierHash(self: Specifier, hasher: Pinned<Wyhash>): void {
  "use inline";
  if (self.kind === SpecifierTag.Global) {
    hasher.update(bytesOf32(0));
    return;
  }
  const i = self.value;
  hasher.update(bytesOf32(1));
  hasher.update(bytesOf32(i));
}
