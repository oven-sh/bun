"use on demand";
"use among threads";
import { trimmedText } from "../../../../rust/texts.ts";
import { pinned } from "../../../../rust/vec.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { fixerReplace } from "../../fix.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { BinOp, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow `null` comparisons without type-checking operators. */
export class NoEqNull implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-eq-null", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withBinaries([BinOp.EqEq, BinOp.NotEq]);
  }

  static new(given: Lasting<Json[]>): NoEqNull {
    return new NoEqNull();
  }

  onBinary(e: Expr, cx: Pinned<Cx<NoEqNull>>): void {
    const op = e.binaryOp();
    const left = e.left();
    const right = e.right();
    if (op !== null && (op === BinOp.EqEq || op === BinOp.NotEq) && left !== null && right !== null) {
      const all: Lasting<Expr[]> = [left, right];
      if (all.some(x => x.tag() === ExprTag.Null && !(cx.base.file.language.isOxlint && x.isParenthesized()))) {
        // For oxc `(null)` isn't a `null`.
        const report = pinned(cx.report(e, UNEXPECTED));
        let reportLives = true;
        try {
          // oxlint's fix replaces everything between the operands.
          if (cx.base.file.language.isOxlint) {
            const operator = (op as BinOp) === BinOp.EqEq ? " === " : " !== ";
            reportLives = false;
            const gone = pinned(
              report
                .data("suggested_operator", trimmedText(operator))
                .fixDangerously(fixer => pinned(fixerReplace(fixer, left.outerSpan().between(right.outerSpan()), operator))),
            );
            gone.drop();
            return;
          }
          return;
        } finally {
          if (reportLives) report.drop();
        }
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const UNEXPECTED: Message = Message.new("unexpected", "Use '===' to compare with null.");
