"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { type Expr, ExprKindTag, binOpText } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerRemove, fixerReplace } from "../../fix.ts";
import { global } from "../../linter/globals/index.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { nodeScope } from "../../semantic/index.ts";
import { commentsIn } from "../../tokens/index.ts";
import { BinOp, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow comparing against `-0`. */
export class NoCompareNegZero implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-compare-neg-zero", Kind.Problem).getHasSuggestions().recommended().hints();
  }

  static get ON(): Pinned<On> {
    return On.new().withUnaries([UnOp.Minus]);
  }

  static new(given: Lasting<Json[]>): NoCompareNegZero {
    return new NoCompareNegZero();
  }

  /** Listens for `-`, because there are fewer of them than comparisons. */
  onUnary(operand: Expr, cx: Pinned<Cx<NoCompareNegZero>>): void {
    if (!isNegZero(operand)) return;
    const parent = operand.parent();
    if (parent.kind !== NodeKind.Expr) return;
    const e = parent.value;
    const op = e.binaryOp();
    const left = e.left();
    const right = e.right();
    if (!(op !== null && left !== null && right !== null)) return;
    switch (op) {
      case BinOp.Gt:
      case BinOp.Ge:
      case BinOp.Lt:
      case BinOp.Le:
      case BinOp.EqEq:
      case BinOp.EqEqEq:
      case BinOp.NotEq:
      case BinOp.NotEqEq:
        break;
      default:
        return;
    }
    const leftIsNegZero = isNegZero(left);
    const rightIsNegZero = isNegZero(right);
    // `-0 == -0` is reported once, for the left operand.
    if (leftIsNegZero && !operand.eq2(left)) return;
    const data = pinned(cx.report(e, UNEXPECTED).data("operator", binOpText(op)));
    const report = pinned(
      data.hint(
        op === BinOp.EqEq || op === BinOp.EqEqEq
          ? "-0 === 0 is true. Use Object.is(x, -0)."
          : op === BinOp.NotEq || op === BinOp.NotEqEq
            ? "-0 === 0 is true. Use !Object.is(x, -0)."
            : "-0 compares like 0. Write 0.",
      ),
    );
    let reportLives = true;
    try {
      // oxlint suggests `Object.is` for `===`. For every other operator, it removes the `-` from the first `-0`.
      if (cx.base.file.language.isOxlint) {
        let negZero: Expr;
        let other: Expr;
        if (leftIsNegZero) {
          negZero = left;
          other = right;
        } else {
          negZero = right;
          other = left;
        }
        const negZero2 = negZero;
        if (op === BinOp.EqEqEq) {
          reportLives = false;
          const gone = pinned(
            report.suggest(SUGGEST_OBJECT_IS, (fixer): Pinned<Fix> =>
              fixerReplace<Expr, Pinned<Buf>>(fixer, e, concat(letters("Object.is("), slice(fixer, other.outerSpan()), letters(", -0)"))),
            ),
          );
          gone.drop();
        } else {
          reportLives = false;
          const gone = pinned(
            report.fix((fixer): Pinned<Fix> | null => {
              const at = negZero2.operatorSpan();
              if (at === null) return null;
              return pinned(fixerRemove(fixer, at));
            }),
          );
          gone.drop();
        }
        return;
      }
      const objectIs = op === BinOp.EqEqEq ? SUGGEST_OBJECT_IS : SUGGEST_NOT_OBJECT_IS;
      reportLives = false;
      const gone = pinned(
        report
          .suggest(SUGGEST_REMOVE_MINUS, fixer => {
            const fixes = pinned(new Vec<Pinned<Fix>>());
            if (leftIsNegZero) fixes.push(pinned(fixerReplace(fixer, left, "0")));
            if (rightIsNegZero) fixes.push(pinned(fixerReplace(fixer, right, "0")));
            return fixes;
          })
          .suggest(objectIs, (fixer): Pinned<Fix> | null => {
            if (!(op === BinOp.EqEqEq || op === BinOp.NotEqEq) || commentsIn(fixer, e).next() !== null) return null;
            if (global(fixer, letters("Object")) === null || nodeScope({ kind: NodeKind.Expr, value: e }).resolve("Object") !== null)
              return null;
            const text = pinned(new Buf());
            if (op === BinOp.NotEqEq) text.push(ch("!"));
            text.addText("Object.is(");
            pushOperandText(text, left);
            text.addShort(0x202cn, 2);
            pushOperandText(text, right);
            text.push(ch(")"));
            return fixerReplace<Expr, Pinned<Buf>>(fixer, e, text);
          }),
      );
      gone.drop();
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const UNEXPECTED: Message = Message.new("unexpected", "Do not use the '{{operator}}' operator to compare against -0.");
const SUGGEST_REMOVE_MINUS: Message = Message.new("suggestRemoveMinus", "Replace '-0' with '0' (keeps the current comparison behavior).");

const SUGGEST_OBJECT_IS: Message = Message.new(
  "suggestObjectIs",
  "Replace with 'Object.is()' (changes the comparison to distinguish -0 from +0).",
);

const SUGGEST_NOT_OBJECT_IS: Message = Message.new(
  "suggestNotObjectIs",
  "Replace with '!Object.is()' (changes the comparison to distinguish -0 from +0).",
);

function isNegZero(e: Expr): boolean {
  const operand = e.operand();
  if (!(operand !== null && e.unaryOp() === UnOp.Minus)) return false;
  const kind = operand.kind();
  if (kind.kind === ExprKindTag.Number) return kind.value === 0;
  if (kind.kind === ExprKindTag.BigInt) {
    // For oxlint `-0n` counts too.
    return kind.value.is("0") && e.file.language.isOxlint;
  }
  return false;
}

/** Appends `operand`'s text, parenthesized where an argument needs that. */
function pushOperandText(text: Pinned<Buf>, operand: Expr): void {
  const isSequence = operand.binaryOp() === BinOp.Comma;
  if (isSequence) text.push(ch("("));
  text.add(operand.text());
  if (isSequence) text.push(ch(")"));
}
