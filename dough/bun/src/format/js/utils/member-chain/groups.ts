"use on demand";
"use among threads";
import { ch, subarray } from "dough";
import { hardLineBreak } from "../../../ir/builders.ts";
import { type IrFormatterFormatter, formatterFmt_AstStmtStmt } from "../../../ir/formatter.ts";
import { isNextLineEmpty } from "../../print/program.ts";
import { sourceTextByteAt } from "../../source-text.ts";
import { CallExpressionPosition, type ChainMember, ChainMemberKind } from "./chain-member.ts";
import { flavorIsOxfmt } from "../../../options.ts";
import type { Expr } from "../../../../lint/ast/expr.ts";
import { skipTrivia } from "../../../../lint/tokens/index.ts";

/** Prettier's `shouldInsertEmptyLineAfter`: true if the line after `e`, or after the `)` following it, is empty. */
export function shouldInsertEmptyLineAfter(e: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  const sourceText = f.sourceText();
  const end = e.span().end;
  const next = skipTrivia(sourceText, end);
  const byte = sourceTextByteAt(sourceText, next);
  if (byte !== null && byte === ch(")")) return isNextLineEmpty(sourceText, (next + 1) >>> 0);
  return isNextLineEmpty(sourceText, end);
}

/** A group's links. */
export class FormatMemberChainGroup implements Value {
  constructor(readonly value: Lasting<ChainMember[]>) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    let members = this.value;
    for (;;) {
      const left = members;
      if (left.length > 0) members = subarray(left, 1);
      if (left.length === 0) break;
      const member = left[0];
      formatterFmt_AstStmtStmt(member, f);
      // Prettier prints a line break after a call that's followed by an empty line, which makes an empty line at
      // the end of a group. It does that in the middle of a group too. oxfmt doesn't.
      if (member.kind === ChainMemberKind.CallExpression && member.position === CallExpressionPosition.Middle) {
        const expression = member.expression;
        if (members.length > 0 && !flavorIsOxfmt(f.options().flavor) && shouldInsertEmptyLineAfter(expression, f)) hardLineBreak().fmt(f);
      }
    }
  }
}
