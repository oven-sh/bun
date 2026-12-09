"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { bytesNear } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { binOpText } from "../../../ahead.ts";
import type { Expr } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { BinOp, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow negating the left operand of relational operators. */
export class NoUnsafeNegation implements Value {
  constructor(readonly enforceForOrderingRelations: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-unsafe-negation", Kind.Problem).getHasSuggestions().recommended().hints();
  }

  static get ON(): Pinned<On> {
    return On.new().withBinaries([BinOp.In, BinOp.Instanceof, BinOp.Lt, BinOp.Gt, BinOp.Ge, BinOp.Le]);
  }

  check(e: Expr, cx: Pinned<Cx<NoUnsafeNegation>>): void {
    const binary = e.asBinary();
    if (binary === null) return;
    const [op, left, right] = binary;
    if (left.unaryOp() !== UnOp.Not || left.isParenthesized()) return;
    const operator = binOpText(op);
    const report = pinned(
      cx
        .report(left, UNEXPECTED)
        .data("operator", operator)
        .hintWith((): string | null => `!a ${operator} b means (!a) ${operator} b. Did you mean !(a ${operator} b)?`),
    );
    let reportLives = true;
    try {
      // oxlint has a fix, which reprints the whole comparison.
      if (cx.base.file.language.isOxlint) {
        reportLives = false;
        const gone = pinned(
          report.fix((fixer: File): Pinned<Fix> | null => {
            const operand = left.operand();
            if (operand === null) return null;
            const negated = slice(fixer, operand.outerSpan());
            const compared = slice(fixer, right.outerSpan());
            return fixerReplace<Expr, Pinned<Buf>>(
              fixer,
              e,
              concat(letters("!("), negated, letters(" "), bytesNear(operator), letters(" "), compared, letters(")")),
            );
          }),
        );
        gone.drop();
        return;
      }
      reportLives = false;
      const gone = pinned(
        report
          .suggestWith(SUGGEST_NEGATED_EXPRESSION, [["operator", bytesNear(operator)]], (fixer: File): Pinned<Fix> => {
            const afterNegation = Span.new((left.span().start + 1) >>> 0, e.span().end);
            const text = pinned(concat(letters("("), slice(fixer, afterNegation), letters(")")));
            return fixerReplace<Span, Pinned<Buf>>(fixer, afterNegation, text);
          })
          .suggest(SUGGEST_PARENTHESISED_NEGATION, (fixer: File): Pinned<Fix> =>
            fixerReplace<Expr, Pinned<Buf>>(fixer, left, concat(letters("("), left.text(), letters(")"))),
          ),
      );
      gone.drop();
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }

  static new(options: Lasting<Json[]>): NoUnsafeNegation {
    "use inline";
    return new NoUnsafeNegation(objectBoolOr(optionsObject(options, 0), "enforceForOrderingRelations", false));
  }

  narrow(given: File): On {
    const on = pinned(On.new().withBinaries([BinOp.In, BinOp.Instanceof]));
    if (this.enforceForOrderingRelations) return on.withBinaries([BinOp.Lt, BinOp.Gt, BinOp.Ge, BinOp.Le]);
    return on.copy();
  }

  onBinary(e: Expr, cx: Pinned<Cx<NoUnsafeNegation>>): void {
    this.check(e, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const UNEXPECTED: Message = Message.new("unexpected", "Unexpected negating the left operand of '{{operator}}' operator.");

const SUGGEST_NEGATED_EXPRESSION: Message = Message.new(
  "suggestNegatedExpression",
  "Negate '{{operator}}' expression instead of its left operand. This changes the current behavior.",
);

const SUGGEST_PARENTHESISED_NEGATION: Message = Message.new(
  "suggestParenthesisedNegation",
  "Wrap negation in '()' to make the intention explicit. This preserves the current behavior.",
);
