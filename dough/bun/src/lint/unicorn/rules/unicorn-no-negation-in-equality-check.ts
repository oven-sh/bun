"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { isIdentifierStart } from "../../../bun-core/string/index.ts";
import { type Expr, binOpText } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { couldBeAsiHazard } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { lastCodePoint } from "../../utils/text.ts";
import { BinOp, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const BINARY_TABLE: Inline<Lasting<BinOp[]>, 26> = [
  18, 18, 18, 18, 18, 18, 18, 18, 18, 18, 18, 18, 18, 18, 18, 18, 17, 16, 19, 18, 18, 18, 18, 18, 18, 18,
];

/** Disallow negated expressions on the left of (in)equality checks. */
export class NoNegationInEqualityCheck implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-negation-in-equality-check", Kind.Suggestion).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().withBinaries([BinOp.EqEq, BinOp.NotEq, BinOp.EqEqEq, BinOp.NotEqEq]);
  }

  static new(given: Lasting<Json[]>): NoNegationInEqualityCheck {
    return new NoNegationInEqualityCheck();
  }

  onBinary(e: Expr, cx: Pinned<Cx<NoNegationInEqualityCheck>>): void {
    const binary2 = e.asBinary();
    if (binary2 === null) return;
    const [op, left, right] = binary2;
    const unary = left.asUnary();
    if (!(unary !== null && unary[0] === UnOp.Not)) return;
    const argument = unary[1];
    if (left.isParenthesized() || (argument.unaryOp() === UnOp.Not && !argument.isParenthesized())) return;
    const suggestedOperator = binOpText(BINARY_TABLE[op]);
    const data: [[string, Bytes], [string, Bytes]] = [
      ["suggested_operator", bytesNear(suggestedOperator)],
      ["current_operator", bytesNear(binOpText(op))],
    ];
    const report = pinned(
      cx.report(left, NO_NEGATION_IN_EQUALITY_CHECK).data("suggested_operator", suggestedOperator).data("current_operator", binOpText(op)),
    );
    const gone = pinned(
      report.suggestWith(REMOVE_NEGATION, [data[0], data[1]], (fixer: File): Pinned<Fix> => {
        const argumentText = slice(fixer, argument.outerSpan());
        const to = left.span().start;
        const before = to <= fixer.hir.text.length ? cut(fixer.hir.text, 0, to) : NOTHING;
        let prefix: string;
        if (argumentText.length > 0 && (argumentText[0] === 40 || argumentText[0] === 91) && couldBeAsiHazard(e)) {
          prefix = ";";
        } else {
          const codePoint = lastCodePoint(before);
          if (codePoint !== null && isIdentifierStart(codePoint)) {
            // `return!foo` becomes `return foo`.
            prefix = " ";
          } else {
            prefix = "";
          }
        }
        const operator: string = [" ", suggestedOperator, " "].join("");
        return fixerReplace<Expr, Pinned<Buf>>(
          fixer,
          e,
          concat(bytesNear(prefix), argumentText, bytesNear(operator), slice(fixer, right.outerSpan())),
        );
      }),
    );
    gone.drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_NEGATION_IN_EQUALITY_CHECK: Message = Message.new("", "Negated expression is not allowed in equality check.");

const REMOVE_NEGATION: Message = Message.new(
  "",
  "Remove the negation operator and use '{{suggested_operator}}' instead of '{{current_operator}}'.",
);
