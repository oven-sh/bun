"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { type Expr, unOpText } from "../../ast/expr.ts";
import { nodeEq } from "../../ast/node.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { staticPropertyNameOrRegex } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { BinOp, ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow the unary operators `++` and `--`. */
export class NoPlusplus implements Value {
  constructor(readonly allowForLoopAfterthoughts: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-plusplus", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withUnaries([UnOp.PreInc, UnOp.PostInc, UnOp.PreDec, UnOp.PostDec]);
  }

  static new(options: Lasting<Json[]>): NoPlusplus {
    "use inline";
    return new NoPlusplus(objectBoolOr(optionsObject(options, 0), "allowForLoopAfterthoughts", false));
  }

  start(given: File): Pinned<AncestorMemo<boolean>> | null {
    return AncestorMemo.default();
  }

  onUnary(e: Expr, cx: Pinned<Cx<NoPlusplus, Pinned<AncestorMemo<boolean>>>>): void {
    const op = e.unaryOp();
    const operand = e.operand();
    if (!(op !== null && operand !== null)) return;
    if (this.allowForLoopAfterthoughts && isForLoopAfterthought(e, cx.state)) return;
    let report = pinned(cx.report(e, UNEXPECTED_UNARY_OP).data("operator", unOpText(op)));
    let reportLives = true;
    try {
      if (cx.base.file.language.isOxlint) {
        reportLives = false;
        const next = pinned(report.data("sign", op === UnOp.PreInc || op === UnOp.PostInc ? "+" : "-"));
        if (reportLives) report.drop();
        report = next;
        reportLives = true;
      }
      // oxlint has a suggestion for an identifier and for a property with a static name.
      const hasName = operand.tag() === ExprTag.Ident || staticPropertyNameOrRegex(operand) !== null;
      if (cx.base.file.language.isOxlint && hasName) {
        const operator = op === UnOp.PreInc || op === UnOp.PostInc ? letters(" += 1") : letters(" -= 1");
        reportLives = false;
        report.fix((fixer: File): Pinned<Fix> => fixerReplace<Expr, Pinned<Buf>>(fixer, e, concat(operand.text(), operator))).drop();
        return;
      }
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }
}

const UNEXPECTED_UNARY_OP: Message = Message.new("unexpectedUnaryOp", "Unary operator '{{operator}}' used.");

/** ESLint's `isForLoopAfterthought`: `e` is a `for` loop's update, or an operand of a comma expression that is. */
function isForLoopAfterthought(e: Expr, known: Pinned<AncestorMemo<boolean>>): boolean {
  // oxlint also accepts the `init` or the test of a `for` that has an update.
  const isOxlint = e.file.language.isOxlint;
  const found = known.find({ kind: NodeKind.Expr, value: e }, (at: Node, parent: Node): boolean | null => {
    switch (parent.kind) {
      case NodeKind.Expr: {
        const parent2 = parent.value;
        if (parent2.binaryOp() === BinOp.Comma) return null;
        break;
      }
      case NodeKind.Stmt: {
        const parent2 = parent.value;
        if (isOxlint) {
          const for2 = parent2.asFor();
          return for2 !== null && for2[2] !== null;
        }
        const parent3 = parent.value;
        const for2 = parent3.asFor();
        if (for2 !== null && for2[2] !== null) {
          const update = for2[2];
          if (nodeEq({ kind: NodeKind.Expr, value: update }, at)) return true;
        }
        return false;
      }
    }
    return false;
  });
  return found === true;
}
