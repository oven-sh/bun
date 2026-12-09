"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { fixerReplace } from "../../fix.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { outermostWrapper } from "../unicorn.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { BinOp, ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const DATE_BIT: u32 = bitOfName("Date");

/** Prefers use of `Date.now()` over `new Date().getTime()` or `new Date().valueOf()`. */
export class PreferDateNow implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-date-now", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.New]);
  }

  static new(given: Lasting<Json[]>): PreferDateNow {
    return new PreferDateNow();
  }

  start(file: File): true | null {
    return mentionsBit(file, DATE_BIT) || null;
  }

  onExpr(newDate: Expr, cx: Pinned<Cx<PreferDateNow>>): void {
    const kind = newDate.kind();
    if (kind.kind !== ExprKindTag.New) return;
    const new_ = kind.value;
    if (!new_.args().isEmpty(Expr) || !new_.callee().isIdent("Date") || new_.callee().isParenthesized()) return;
    const operand = outermostWrapper(newDate);
    if (operand === null) return;
    const operandParent = operand.parent();
    if (operandParent.kind !== NodeKind.Expr) return;
    const parent = operandParent.value;
    const parentKind = parent.kind();
    switch (parentKind.kind) {
      case ExprKindTag.Dot: {
        const name = parentKind.name;
        if (name.name.isAny(["getTime", "valueOf"])) {
          const callee = outermostWrapper(parent);
          if (callee !== null) {
            const parent = callee.parent();
            if (parent.kind === NodeKind.Expr) {
              const call = parent.value;
              const it = call.asCall();
              if (it !== null && it.callee().eq2(callee) && it.args().isEmpty(Expr)) {
                cx.report(call, PREFER_DATE_NOW_OVER_METHODS)
                  .data("bad_method", name)
                  .fix(fixer => pinned(fixerReplace(fixer, call, "Date.now()")))
                  .drop();
                return;
              }
            }
          }
          return;
        }
        break;
      }
      case ExprKindTag.Call: {
        const call = parentKind.value;
        if (call.args().getLen(Expr) === 1 && !call.callee().eq2(operand)) {
          const kind = call.callee().asIdent();
          if (kind !== null && kind.isAny(["Number", "BigInt"]) && !call.callee().isParenthesized()) {
            const replaced = kind.is("Number") ? parent : newDate;
            const gone = pinned(
              cx
                .report(parent, PREFER_DATE_NOW_OVER_NUMBER_DATE_OBJECT)
                .data("kind", kind)
                .fix(fixer => pinned(fixerReplace(fixer, replaced, "Date.now()"))),
            );
            gone.drop();
            return;
          }
          return;
        }
        break;
      }
      case ExprKindTag.Unary:
        if (parentKind.op === UnOp.Plus || parentKind.op === UnOp.Minus) {
          cx.report(operand.outerSpan(), PREFER_DATE_NOW)
            .fix(fixer => pinned(fixerReplace(fixer, parent, "Date.now()")))
            .drop();
          return;
        }
        break;
      case ExprKindTag.Assign:
        if (parentKind.op !== 255) {
          const op = parentKind.op as BinOp;
          const value = parentKind.value;
          if (isArithmetic(op) && value.eq2(operand)) {
            cx.report(operand.outerSpan(), PREFER_DATE_NOW).drop();
            return;
          }
        }
        break;
      case ExprKindTag.Binary:
        if (isArithmetic(parentKind.op)) {
          cx.report(operand.outerSpan(), PREFER_DATE_NOW).drop();
          return;
        }
        break;
    }
  }
}

const PREFER_DATE_NOW: Message = Message.new("", "Prefer `Date.now()` over `new Date()`");
const PREFER_DATE_NOW_OVER_METHODS: Message = Message.new("", "Prefer `Date.now()` over `new Date().{{bad_method}}()`");
const PREFER_DATE_NOW_OVER_NUMBER_DATE_OBJECT: Message = Message.new("", "Prefer `Date.now()` over `{{kind}}(new Date())`");

function isArithmetic(op: BinOp): boolean {
  "use inline";
  switch (op) {
    case BinOp.Sub:
    case BinOp.Mul:
    case BinOp.Div:
    case BinOp.Rem:
    case BinOp.Pow:
      return true;
    default:
      return false;
  }
}
