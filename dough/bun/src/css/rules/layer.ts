"use on demand";
"use among threads";
import { type Bytes, isSame } from "../../../rust/bytes.ts";
import { caught } from "../../../rust/core.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch } from "dough";
import { smallListAppend, smallListClone, smallListDefault, smallListLen, smallListSlice } from "../../collections/index.ts";
import { ThrownPrintErr } from "../../common/records.ts";
import { ownToCssPrinter } from "../../common/traits.ts";
import { CssTokenKind, type Parser, fromList } from "../css-parser.ts";
import { ThrownParseErrorParserError, spareParseErrorParserError, thrownParseErrorParserError } from "../error.ts";
import type { Printer } from "../printer.ts";
import type { CssRuleList, StyleContext } from "./index.ts";

/**
 * A CSS cascade layer name. Stored as a list of segments because dot
 * notation (`a.b.c`) creates sublayers.
 */
export class LayerName implements Value {
  constructor(readonly v: Inline<Pinned<Vec<Bytes>>>) {}

  moved(): LayerName {
    return new LayerName(this.v.moved());
  }

  become(this: Pinned<LayerName>, other: LayerName): void {
    this.v.become(other.v);
  }

  static default(): LayerName {
    return new LayerName(smallListDefault<Bytes>());
  }

  eql(this: Pinned<LayerName>, rhs: Pinned<LayerName>): boolean {
    if (smallListLen(this.v) !== smallListLen(rhs.v)) return false;
    const all = smallListSlice<Vec<Bytes>, Bytes>(this.v);
    const bytess = smallListSlice<Vec<Bytes>, Bytes>(rhs.v);
    const count = Math.min(all.length, bytess.length);
    for (let i = 0; i < count; i++) {
      const l = all[i];
      const r = bytess[i];
      if (!isSame(l, r)) return false;
    }
    return true;
  }

  static parse(input: Pinned<Parser>): LayerName {
    const parts = pinned(smallListDefault<Bytes>());
    const ident = input.expectIdent();
    smallListAppend(parts, ident);
    for (;;) {
      const tryParseFn = (i: Pinned<Parser>): Bytes => {
        const startLocation = i.currentSourceLocation();
        const tok = i.nextIncludingWhitespace();
        if (!(tok.kind === CssTokenKind.Delim && tok.value === 46))
          throw thrownParseErrorParserError(startLocation.newUnexpectedTokenError(tok));
        const startLocation2 = i.currentSourceLocation();
        const tok2 = i.nextIncludingWhitespace();
        if (tok2.kind === CssTokenKind.Ident) return tok2.value;
        throw thrownParseErrorParserError(startLocation2.newUnexpectedTokenError(tok2));
      };
      const name = caught(() => input.tryParse<Bytes>(tryParseFn), ThrownParseErrorParserError, spareParseErrorParserError);
      if (!(name instanceof ThrownParseErrorParserError)) smallListAppend(parts, name);
      else return new LayerName(parts.moved());
    }
  }

  toCss(this: Pinned<LayerName>, dest: Pinned<Printer>): true | ThrownPrintErr {
    return dest.writeSeparated(
      smallListSlice<Vec<Bytes>, Bytes>(this.v),
      d => {
        const writeChar = d.writeChar(ch("."));
        if (writeChar instanceof ThrownPrintErr) return writeChar;
        return true;
      },
      (d: Pinned<Printer>, name: Bytes): true | ThrownPrintErr => {
        const result = d.serializeIdentifier(name);
        if (result instanceof ThrownPrintErr) return result;
        return true;
      },
    );
  }

  deepClone(this: Pinned<LayerName>): LayerName {
    "use inline";
    // Segments are arena-owned (identity copy).
    return new LayerName(smallListClone(this.v));
  }

  toCssPrinter(this: Pinned<LayerName>, dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

/** A [@layer block](https://drafts.csswg.org/css-cascade-5/#layer-block) rule. */
export class LayerBlockRule implements Value {
  constructor(
    /**
     * PERF: null pointer optimizaiton, nullable
     * The name of the layer to declare, or `null` to declare an anonymous layer.
     */
    readonly name: Pinned<LayerName> | null,
    /** The rules within the `@layer` rule. */
    readonly rules: Inline<Pinned<CssRuleList>>,
  ) {}

  deepClone(this: Pinned<LayerBlockRule>): LayerBlockRule {
    "use inline";
    // `css.implementDeepClone` field-walk.
    const name = this.name;
    return new LayerBlockRule(name !== null ? name.deepClone() : null, this.rules.deepClone());
  }

  toCss(this: Pinned<LayerBlockRule>, dest: Pinned<Printer>, ctx: Pinned<StyleContext> | null): true | ThrownPrintErr {
    // #[cfg(feature = "sourcemap")]
    // dest.add_mapping(self.loc);
    return blockToCss(this.name, dest, d => {
      const css = this.rules.toCss(d, ctx);
      if (css instanceof ThrownPrintErr) return css;
      return true;
    });
  }
}

export function blockToCss(
  name: Pinned<LayerName> | null,
  dest: Pinned<Printer>,
  body: (a: Pinned<Printer>) => true | ThrownPrintErr,
): true | ThrownPrintErr {
  const result = dest.writeStrString("@layer");
  if (result instanceof ThrownPrintErr) return result;
  if (name !== null) {
    const writeChar = dest.writeChar(ch(" "));
    if (writeChar instanceof ThrownPrintErr) return writeChar;
    const css = name.toCss(dest);
    if (css instanceof ThrownPrintErr) return css;
  }
  return dest.block(d => {
    const newline = d.newline();
    if (newline instanceof ThrownPrintErr) return newline;
    const body2 = body(d);
    if (body2 instanceof ThrownPrintErr) return body2;
    return true;
  });
}

/**
 * A [@layer statement](https://drafts.csswg.org/css-cascade-5/#layer-empty) rule.
 *
 * See also [LayerBlockRule](LayerBlockRule).
 */
export class LayerStatementRule implements Value {
  constructor(
    /** The layer names to declare. */
    readonly names: Inline<Pinned<Records<LayerName>>>,
  ) {}

  deepClone(this: Pinned<LayerStatementRule>): LayerStatementRule {
    // `css.implementDeepClone` field-walk.
    const names = pinned(new Records<LayerName>(64));
    for (const name of smallListSlice<Records<LayerName>, LayerName>(this.names)) smallListAppend(names, pinned(name.deepClone()));
    return new LayerStatementRule(names.moved());
  }

  toCss(this: Pinned<LayerStatementRule>, dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    // #[cfg(feature = "sourcemap")]
    // dest.add_mapping(self.loc);
    return statementToCss(smallListSlice<Records<LayerName>, LayerName>(this.names), dest);
  }
}

export function statementToCss(names: Lasting<LayerName[]>, dest: Pinned<Printer>): true | ThrownPrintErr {
  if (names.length !== 0) {
    const result = dest.writeStrString("@layer ");
    if (result instanceof ThrownPrintErr) return result;
    const list = fromList<LayerName, Pinned<LayerName>>(names, dest, ownToCssPrinter);
    if (list instanceof ThrownPrintErr) return list;
    return dest.writeChar(ch(";"));
  }
  return dest.writeStrString("@layer;");
}
