"use on demand";
"use among threads";
import { Ref } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { bitOf, int } from "dough";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { fileScope } from "../../semantic/index.ts";
import { Span } from "../../span.ts";
import { skipTrivia } from "../../tokens/index.ts";
import { getStaticValue } from "../../utils/eslint-utils/get-static-value.ts";
import { StaticValueKind } from "../../utils/eslint-utils/static-value.ts";
import { init, isSafeToRecurse } from "../../../model/core/util.ts";
import { BinOp, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce `for` loop update clause moving the counter in the right direction. */
export class ForDirection implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("for-direction", Kind.Problem).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.For]);
  }

  static new(given: Lasting<Json[]>): ForDirection {
    return new ForDirection();
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<ForDirection>>): void {
    const kind = stmt.kind();
    if (!(kind.kind === StmtKindTag.For && kind.test !== null && kind.update !== null)) return;
    const test = kind.test;
    const update = kind.update;
    if (cx.base.file.language.isOxlint) {
      checkAsOxlint(test, update, cx);
      return;
    }
    const binary = test.asBinary();
    if (binary === null) return;
    const [op, left, right] = binary;
    // The direction that's wrong for a counter on the left.
    let wrong: i32;
    if (op === BinOp.Lt || op === BinOp.Le) wrong = -1;
    else if (op === BinOp.Gt || op === BinOp.Ge) wrong = 1;
    else return;
    const all: Lasting<[Expr, i32][]> = [
      [left, wrong],
      [right, 0 - wrong],
    ];
    for (const [side, wrong] of all) {
      const counter = side.asIdent();
      if (counter === null) continue;
      let count: u32 = 0;
      let last: Expr | null = null;
      const ref = new Ref<u32>(count);
      const ref2 = new Ref<Expr | null>(last);
      modifyingExpressions(update, counter, ref, ref2);
      count = ref.value;
      last = ref2.value;
      if (count === 1 && last !== null && directionOf(last) === wrong) {
        const closeParen = skipTrivia(cx.base.file.hir.text, update.outerSpan().end);
        cx.report(Span.new(stmt.span().start, (closeParen + 1) >>> 0), INCORRECT_DIRECTION).drop();
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const INCORRECT_DIRECTION: Message = Message.new(
  "incorrectDirection",
  "The update clause in this loop moves the variable in the wrong direction.",
);

/**
 * Counts the expressions in the update clause `e` that modify `counter`, and finds the last one. It visits them from
 * last to first.
 */
function modifyingExpressions(e: Expr, counter: Name, count: Ref<u32>, last: Ref<Expr | null>): void {
  if (!isSafeToRecurse(init())) {
    // Count it as several, so nothing is reported.
    count.value = (count.value + 2) >>> 0;
    return;
  }
  for (;;) {
    const kind = e.kind();
    if (!(kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma)) break;
    const left = kind.left;
    modifyingExpressions(kind.right, counter, count, last);
    e = left;
  }
  const kind = e.kind();
  let modified: Expr;
  if (
    kind.kind === ExprKindTag.Unary &&
    (kind.op === UnOp.PreInc || kind.op === UnOp.PreDec || kind.op === UnOp.PostInc || kind.op === UnOp.PostDec)
  ) {
    modified = kind.operand;
  } else if (kind.kind === ExprKindTag.Assign) {
    modified = kind.target;
  } else {
    return;
  }
  if (modified.asIdent()?.eq2(counter) === true) {
    count.value = (count.value + 1) >>> 0;
    if (last.value === null) last.value = e;
  }
}

/** Returns the sign of the value added to the counter, or 0 if it's unknown. */
function signOf(value: Expr): i32 {
  const staticValue = getStaticValue(value, fileScope(value.file));
  if (staticValue !== null && staticValue.kind === StaticValueKind.Number) {
    const n = staticValue.value;
    return n > 0 ? 1 : n < 0 ? -1 : 0;
  }
  if (staticValue !== null && staticValue.kind === StaticValueKind.BigInt) return int(staticValue.value.signum().low & 0xffffffffn) | 0;
  if (staticValue !== null && staticValue.kind === StaticValueKind.Bool) return bitOf(staticValue.value);
  return 0;
}

/** Returns 1 if `update`, which modifies the counter, increments it, -1 if it decrements it, and 0 if that's unknown. */
function directionOf(update: Expr): i32 {
  const kind = update.kind();
  switch (kind.kind) {
    case ExprKindTag.Unary:
      if (kind.op === UnOp.PreInc || kind.op === UnOp.PostInc) return 1;
      return -1;
    case ExprKindTag.Assign:
      if (kind.op !== 255 && (kind.op as BinOp) === BinOp.Add) return signOf(kind.value);
      if (kind.op !== 255 && (kind.op as BinOp) === BinOp.Sub) return 0 - signOf(kind.value);
      break;
  }
  return 0;
}

/**
 * oxlint's rule, which reports at the test. It handles one counter, the left one if both sides are names, and an
 * update clause that's a single expression. It judges the added value by its syntax: a number, or an operator in front
 * of something. It doesn't look inside parentheses.
 */
function checkAsOxlint(test: Expr, update: Expr, cx: Pinned<Cx<ForDirection>>): void {
  const binary = test.asBinary();
  if (binary === null) return;
  const [op, left, right] = binary;
  let isLess: boolean;
  if (op === BinOp.Lt || op === BinOp.Le) isLess = true;
  else if (op === BinOp.Gt || op === BinOp.Ge) isLess = false;
  else return;
  const ident = left.asIdent();
  const counter2 = ident !== null && !left.isParenthesized() ? ident : null;
  const rightIdent = right.asIdent();
  const counter3 = rightIdent !== null && !right.isParenthesized() ? rightIdent : null;
  let counter: Name;
  let isLeft: boolean;
  if (counter2 !== null) {
    counter = counter2;
    isLeft = true;
  } else if (counter2 === null && counter3 !== null) {
    counter = counter3;
    isLeft = false;
  } else {
    return;
  }
  if (test.isParenthesized() || update.isParenthesized()) return;
  const kind = update.kind();
  let isForward: boolean;
  if (kind.kind === ExprKindTag.Unary && kind.operand.asIdent()?.eq2(counter) === true) {
    const op = kind.op;
    if (op === UnOp.PreInc || op === UnOp.PostInc) isForward = true;
    else if (op === UnOp.PreDec || op === UnOp.PostDec) isForward = false;
    else return;
  } else {
    done2: {
      if (kind.kind === ExprKindTag.Assign && kind.op !== 255 && ((kind.op as BinOp) === BinOp.Add || (kind.op as BinOp) === BinOp.Sub)) {
        const assigned = kind.op as BinOp;
        const { target, value } = kind;
        if (target.asIdent()?.eq2(counter) === true && !value.isParenthesized()) {
          const kind = value.kind();
          let isPositive: boolean;
          switch (kind.kind) {
            case ExprKindTag.Number: {
              const n = kind.value;
              if (n !== 0) {
                isPositive = true;
                break;
              }
              return;
            }
            case ExprKindTag.Unary:
              if (kind.op === UnOp.PreInc || kind.op === UnOp.PreDec || kind.op === UnOp.PostInc || kind.op === UnOp.PostDec) return;
              isPositive = (kind.op as UnOp) !== UnOp.Minus;
              break;
            default:
              return;
          }
          isForward = isPositive === (assigned === BinOp.Add);
          break done2;
        }
      }
      return;
    }
  }
  const isForward2 = isForward;
  if (isForward2 !== (isLess === isLeft)) {
    // The fix replaces everything between the operands with the opposite operator.
    const report = pinned(cx.report(test, INCORRECT_DIRECTION));
    const report2 = pinned(report.firstLabel_2("This test moves in the wrong direction").label(update, "with this update"));
    const gone = pinned(
      report2.fixDangerously((fixer: File): Pinned<Fix> | null => {
        const kind = update.kind();
        if (kind.kind === ExprKindTag.Unary) {
          const operand = kind.operand;
          const whole = update.span();
          const argument = operand.span();
          const operator = whole.start === argument.start ? Span.new(argument.end, whole.end) : Span.new(whole.start, argument.start);
          return pinned(fixerReplace(fixer, operator, isForward2 ? "--" : "++"));
        }
        if (kind.kind === ExprKindTag.Assign) {
          const op = kind.op !== 255 ? (kind.op as BinOp) : null;
          const { target, value } = kind;
          const other = op === BinOp.Add ? "-=" : "+=";
          return pinned(fixerReplace(fixer, target.span().between(value.span()), other));
        }
        return null;
      }),
    );
    gone.drop();
  }
}
