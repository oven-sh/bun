"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { letters } from "dough";
import { eqlCaseInsensitiveAsciiCheckLength } from "../../bun-core/index.ts";
import { ThrownPrintErr } from "../../common/records.ts";
import { CssTokenKind, type Parser, vendorPrefixToCss } from "../css-parser.ts";
import { thrownParseErrorParserError } from "../error.ts";
import { VENDOR_PREFIX_NONE, VENDOR_PREFIX_WEBKIT, type VendorPrefix } from "../index.ts";
import type { Printer } from "../printer.ts";

export function equalsPosition(position: Position, position2: Position): boolean {
  switch (position.kind) {
    case PositionKind.Static:
      return position2.kind === PositionKind.Static;
    case PositionKind.Relative:
      return position2.kind === PositionKind.Relative;
    case PositionKind.Absolute:
      return position2.kind === PositionKind.Absolute;
    case PositionKind.Sticky:
      return position2.kind === PositionKind.Sticky && position.value === position2.value;
    case PositionKind.Fixed:
      return position2.kind === PositionKind.Fixed;
  }
}

/** A value for the [position](https://www.w3.org/TR/css-position-3/#position-property) property. */
export const enum PositionKind {
  /** The box is laid in the document flow. */
  Static,
  /** The box is laid out in the document flow and offset from the resulting position. */
  Relative,
  /** The box is taken out of document flow and positioned in reference to its relative ancestor. */
  Absolute,
  /** Similar to relative but adjusted according to the ancestor scrollable element. */
  Sticky,
  /** The box is taken out of the document flow and positioned in reference to the page viewport. */
  Fixed,
}
export type Position =
  | { readonly kind: PositionKind.Static }
  | { readonly kind: PositionKind.Relative }
  | { readonly kind: PositionKind.Absolute }
  | { readonly kind: PositionKind.Sticky; readonly value: VendorPrefix }
  | { readonly kind: PositionKind.Fixed };

const enum PositionKeyword {
  Static,
  Relative,
  Absolute,
  Fixed,
  Sticky,
  WebkitSticky,
}

function lookupKeyword(ident: Bytes): PositionKeyword | null {
  // ≤8 entries → plain match.
  if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("static"))) return PositionKeyword.Static;
  if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("relative"))) return PositionKeyword.Relative;
  if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("absolute"))) return PositionKeyword.Absolute;
  if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("fixed"))) return PositionKeyword.Fixed;
  if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("sticky"))) return PositionKeyword.Sticky;
  if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("-webkit-sticky"))) return PositionKeyword.WebkitSticky;
  return null;
}

export function positionParse(input: Pinned<Parser>): Position {
  const location = input.currentSourceLocation();
  const ident = input.expectIdent();
  const keyword = lookupKeyword(ident);
  if (keyword === null) throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: ident }));
  switch (keyword) {
    case PositionKeyword.Static:
      return { kind: PositionKind.Static };
    case PositionKeyword.Relative:
      return { kind: PositionKind.Relative };
    case PositionKeyword.Absolute:
      return { kind: PositionKind.Absolute };
    case PositionKeyword.Fixed:
      return { kind: PositionKind.Fixed };
    case PositionKeyword.Sticky:
      return { kind: PositionKind.Sticky, value: VENDOR_PREFIX_NONE };
    default:
      return { kind: PositionKind.Sticky, value: VENDOR_PREFIX_WEBKIT };
  }
}

export function positionToCss(self: Position, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self.kind) {
    case PositionKind.Static:
      return dest.writeStrString("static");
    case PositionKind.Relative:
      return dest.writeStrString("relative");
    case PositionKind.Absolute:
      return dest.writeStrString("absolute");
    case PositionKind.Fixed:
      return dest.writeStrString("fixed");
    case PositionKind.Sticky: {
      const prefix = self.value;
      const result = vendorPrefixToCss(prefix, dest);
      if (result instanceof ThrownPrintErr) return result;
      return dest.writeStrString("sticky");
    }
  }
}
