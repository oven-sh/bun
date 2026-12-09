"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerInsertBefore } from "../../fix.ts";
import { isGlobalReference } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { isSpecificMemberAccess } from "../../utils/ast-utils.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { BinOp, ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const REPEAT_BIT: u32 = bitOfName("repeat");

/** Disallow a `String.prototype.repeat()` count that comes from a subtraction and has no lower bound. */
export class NoNegativeRepeatCount implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Bun, "no-negative-repeat-count", Kind.Problem).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Call]);
  }

  static new(given: Lasting<Json[]>): NoNegativeRepeatCount {
    return new NoNegativeRepeatCount();
  }

  start(file: File): true | null {
    return mentionsBit(file, REPEAT_BIT) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoNegativeRepeatCount>>): void {
    const call = e.asCall();
    if (call !== null && call.args().getLen(Expr) === 1 && isSpecificMemberAccess(call.callee(), null, "repeat")) {
      const count = call.args().first(Expr);
      if (count !== null && canBeNegative(count)) {
        const span = count.outerSpan();
        const gone = pinned(
          cx
            .report(count, UNBOUNDED_COUNT)
            .suggest(CLAMP, (fixer: File): [Pinned<Fix>, Pinned<Fix>] => [
              pinned(fixerInsertBefore(fixer, span, "Math.max(0, ")),
              pinned(fixerInsertAfter(fixer, span, ")")),
            ]),
        );
        gone.drop();
      }
    }
  }
}

const UNBOUNDED_COUNT: Message = Message.new(
  "unboundedCount",
  "`repeat()` throws a `RangeError` if this count is negative. Give it a lower bound.",
);

const CLAMP: Message = Message.new("clamp", "Add a lower bound of zero.");

/** The name of the global `Math` function that `call` calls. */
function mathFunction(call: Call): Name | null {
  const kind = call.callee().kind();
  if (kind.kind === ExprKindTag.Dot) {
    const { obj, name } = kind;
    if (obj.isIdent("Math") && isGlobalReference(obj)) return name.name;
  }
  return null;
}

function isZero(e: Expr): boolean {
  "use inline";
  const kind = e.kind();
  if (kind.kind === ExprKindTag.Number && kind.value === 0) return true;
  return false;
}

function isNotNegative(e: Expr): boolean {
  "use inline";
  const kind = e.kind();
  if (kind.kind === ExprKindTag.Number && kind.value >= 0) return true;
  return false;
}

/** True if `count` comes from a subtraction and nothing keeps the result from being negative. */
function canBeNegative(count: Expr): boolean {
  const pending = pinned(new Vec<Expr>(96));
  pending.push(count);
  while (pending.length > 0) {
    const e = pending.pop();
    const kind = e.skipTypeWrappers().kind();
    switch (kind.kind) {
      case ExprKindTag.Binary:
        switch (kind.op) {
          case BinOp.Sub: {
            const { left, right } = kind;
            const leftKind = left.kind();
            const rightKind = right.kind();
            done: {
              if (leftKind.kind === ExprKindTag.Number && rightKind.kind === ExprKindTag.Number) {
                const left = leftKind.value;
                const right = rightKind.value;
                if (left >= right) break done;
              }
              return true;
            }
            continue;
          }
          case BinOp.Comma: {
            const right = kind.right;
            pending.push(right);
            continue;
          }
          case BinOp.Add:
          case BinOp.Mul:
          case BinOp.Div:
          case BinOp.Rem:
          case BinOp.And:
          case BinOp.Or:
          case BinOp.Nullish: {
            const { left, right } = kind;
            pending.pushAll(left, right);
            continue;
          }
        }
        break;
      case ExprKindTag.Unary:
        if (kind.op === UnOp.Minus && !isZero(kind.operand)) return true;
        if (kind.op === UnOp.Plus) {
          const operand = kind.operand;
          pending.push(operand);
          continue;
        }
        break;
      case ExprKindTag.Assign:
        if (kind.op !== 255 && (kind.op as BinOp) === BinOp.Sub) return true;
        if (kind.op === 255) {
          const right = kind.value;
          pending.push(right);
          continue;
        }
        break;
      case ExprKindTag.Cond: {
        const { yes: left, no: right } = kind;
        pending.pushAll(left, right);
        continue;
      }
      case ExprKindTag.Call: {
        const call = kind.value;
        const name = mathFunction(call);
        const bytes = name !== null ? name.bytes() : null;
        if (bytes === null || !isText(bytes, "max") || !call.args().some(Expr, arg => isNotNegative(arg))) {
          if (
            bytes !== null &&
            (isText(bytes, "max") ||
              isText(bytes, "min") ||
              isText(bytes, "floor") ||
              isText(bytes, "ceil") ||
              isText(bytes, "round") ||
              isText(bytes, "trunc"))
          ) {
            for (const arg of call.args().each(Expr)) pending.push(arg);
          }
        }
        continue;
      }
    }
  }
  return false;
}
