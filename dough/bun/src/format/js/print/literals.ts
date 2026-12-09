"use on demand";
"use among threads";
import { chars, zeros } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiUpper, lower, storeWtf8 } from "../../../../rust/bytes.ts";
import { orderOf } from "../../../../rust/core.ts";
import { isAscii } from "../../../../rust/highway.ts";
import { allFrom } from "../../../../rust/lists.ts";
import { encodeUtf16Char, mappedBytes } from "../../../../rust/rare.ts";
import { orderOfAll, pinned, vecOf } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { latin1 } from "dough";
import { mergeSortSliceBy, sortSlice_U8 } from "../../../collections/index-sort.ts";
import { buildersText, sourceText, textWithoutWhitespace } from "../../ir/builders.ts";
import type { IrFormatterFormatter } from "../../ir/formatter.ts";
import { AstNodesKind, exprAstParent } from "../ast-nodes.ts";
import { sourceTextTextFor_ExprExpr } from "../source-text.ts";
import { formatNumberToken } from "../utils/number.ts";
import { FormatLiteralStringToken, StringLiteralParentKind } from "../utils/string.ts";
import { contextOfString, sortedStringLiteral } from "../utils/tailwindcss.ts";
import type { Expr } from "../../../lint/ast/expr.ts";
import { NodeKind } from "../../../lint/ast/walk.ts";

export function writeNumericLiteral(e: Expr, f: Pinned<IrFormatterFormatter>): void {
  formatNumberToken(sourceTextTextFor_ExprExpr(f.sourceText(), e)).fmt(f);
}

export function writeStringLiteral(e: Expr, f: Pinned<IrFormatterFormatter>): void {
  const parent = e.parent();
  const isJsx = parent.kind === NodeKind.Prop && parent.value.isJsxAttribute() && exprAstParent(e).kind === AstNodesKind.JSXAttribute;
  const source = sourceTextTextFor_ExprExpr(f.sourceText(), e);
  const context = contextOfString(source, f);
  if (context !== null) {
    const printed = sortedStringLiteral(source, isJsx, [e.span(), exprAstParent(e)], context, f);
    if (printed !== null) {
      buildersText(printed.bytes()).fmt(f);
      return;
    }
  }
  FormatLiteralStringToken.new(source, isJsx, StringLiteralParentKind.Expression).fmt(f);
}

export function writeBigIntLiteral(e: Expr, f: Pinned<IrFormatterFormatter>): void {
  const raw = e.text();
  if (raw.some(x => isAsciiUpper(x))) {
    textWithoutWhitespace(mappedBytes(raw, lower).bytes()).fmt(f);
    return;
  }
  sourceText(e.span()).fmt(f);
}

/** Invalid flags, as in `/a/é`. They're sorted the way JavaScript sorts strings, by UTF-16 code units. */
function writeRegExpLiteralWithUnknownFlags(raw: Bytes, flags: Bytes, f: Pinned<IrFormatterFormatter>): void {
  "use cold";
  if (!isUtf8(flags)) {
    buildersText(raw).fmt(f);
    return;
  }
  const characters = latin1(flags);
  const characters2 = pinned(vecOf(chars(characters)));
  mergeSortSliceBy<u32>(characters2.all(), (a, b) => {
    return orderOfAll<u16>(encodeUtf16Char(a, [0, 0]), encodeUtf16Char(b, [0, 0]), (x, y) => orderOf(x, y));
  });
  f.writeBuiltText(out => {
    const to = raw.length - flags.length;
    out.add(to <= raw.length ? cut(raw, 0, to) : NOTHING);
    for (const character of characters2.all()) {
      const room = zeros(4);
      const length = storeWtf8(room, character);
      out.addText(latin1(room.subarray(0, length)));
    }
  });
}

/** Prints the regex with its flags sorted. */
export function writeRegExpLiteral(e: Expr, regex: Expr, f: Pinned<IrFormatterFormatter>): void {
  const raw = sourceTextTextFor_ExprExpr(f.sourceText(), e);
  const flags = regex.flags();
  if (allFrom(1, flags.length, i => flags[i - 1] <= flags[i])) {
    buildersText(raw).fmt(f);
    return;
  }
  if (!isAscii(flags)) {
    writeRegExpLiteralWithUnknownFlags(raw, flags, f);
    return;
  }
  f.writeBuiltText(out => {
    const start = out.length + raw.length - flags.length;
    out.add(raw);
    if (start <= out.length) {
      const flags = cut(out.room, start, out.length);
      sortSlice_U8(flags);
      return;
    }
  });
}
