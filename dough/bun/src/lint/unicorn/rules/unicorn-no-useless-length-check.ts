"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { unreachable } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { getInnerExpression, getInnerExpressionUnlessChain, getMemberExpr, staticPropertyName } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { LENGTH_BIT } from "../../tables.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import { BinOp, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const EVERY_OR_SOME_BITS: Lasting<u32[]> = bitsOfNames(["every", "some"]);

function getFirstOfOperand(operand: Operand): Name {
  switch (operand.kind) {
    case OperandKind.LengthCheck:
      return operand.first;
    default:
      unreachable();
  }
}

function getSecondOfOperand(operand: Operand): Span {
  switch (operand.kind) {
    case OperandKind.LengthCheck:
      return operand.second;
    default:
      unreachable();
  }
}

function getValueOfOperand(operand: Operand): Name {
  switch (operand.kind) {
    case OperandKind.Call:
      return operand.value;
    default:
      unreachable();
  }
}

/** Disallow useless array length check. */
export class NoUselessLengthCheck implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-useless-length-check", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withBinaries([BinOp.And, BinOp.Or]);
  }

  static new(given: Lasting<Json[]>): NoUselessLengthCheck {
    return new NoUselessLengthCheck();
  }

  start(file: File): true | null {
    return (mentionsBit(file, LENGTH_BIT) && EVERY_OR_SOME_BITS.some(x => mentionsBit(file, x))) || null;
  }

  onBinary(root: Expr, cx: Pinned<Cx<NoUselessLengthCheck>>): void {
    const operator = root.binaryOp();
    if (operator === null) return;
    const parent = root.parent();
    if (parent.kind === NodeKind.Expr && parent.value.binaryOp() === operator) return;
    // oxlint checks the operands of `a && b && c` once for each `&&` above them, so two neighbors are reported once
    // for every `&&` that contains both.
    const pending = pinned(new Vec<[Expr, u32]>(128));
    let at = root;
    let depth: u32 = 0;
    let enclosingBoth: u32 = 0;
    let previous: Operand | null = null;
    // The `&&` expressions around the current operand, outermost first. oxlint's rule is called with each.
    const enclosing = pinned(new Vec<Expr>(96));
    for (;;) {
      for (;;) {
        const kind = at.kind();
        if (kind.kind !== ExprKindTag.Binary) break;
        const { op, left, right } = kind;
        if (op !== operator) break;
        enclosing.truncate(depth);
        enclosing.push(at);
        depth = (depth + 1) >>> 0;
        pending.push([right, depth]);
        at = left;
      }
      const current = operand(at, operator);
      if (
        (previous !== null && previous.kind === OperandKind.LengthCheck && current !== null && current.kind === OperandKind.Call) ||
        (previous !== null && previous.kind === OperandKind.Call && current !== null && current.kind === OperandKind.LengthCheck)
      ) {
        const array =
          previous !== null && previous.kind === OperandKind.LengthCheck && current !== null && current.kind === OperandKind.Call
            ? getFirstOfOperand(previous)
            : previous !== null && previous.kind === OperandKind.Call && current !== null && current.kind === OperandKind.LengthCheck
              ? getFirstOfOperand(current)
              : unreachable();
        const span =
          previous !== null && previous.kind === OperandKind.LengthCheck && current !== null && current.kind === OperandKind.Call
            ? getSecondOfOperand(previous)
            : previous !== null && previous.kind === OperandKind.Call && current !== null && current.kind === OperandKind.LengthCheck
              ? getSecondOfOperand(current)
              : unreachable();
        const called =
          previous !== null && previous.kind === OperandKind.LengthCheck && current !== null && current.kind === OperandKind.Call
            ? getValueOfOperand(current)
            : previous !== null && previous.kind === OperandKind.Call && current !== null && current.kind === OperandKind.LengthCheck
              ? getValueOfOperand(previous)
              : unreachable();
        if (array.eq2(called)) {
          const all = enclosing.all();
          const count = Math.min(all.length, enclosingBoth);
          for (let i = 0; i < count; i++) {
            const calledWith = all[i];
            const report = pinned(cx.report(span, USELESS_LENGTH_CHECK).calledWith(calledWith));
            const gone = pinned(
              report.helpString(
                operator === BinOp.And
                  ? "The non-empty check is useless as `Array#some()` returns `false` for an empty array."
                  : "The empty check is useless as `Array#every()` returns `true` for an empty array.",
              ),
            );
            gone.drop();
          }
        }
      }
      previous = current;
      if (pending.length === 0) return;
      const [lhs, nextLhs] = pending.pop();
      at = lhs;
      depth = nextLhs;
      enclosingBoth = depth;
    }
  }
}

const USELESS_LENGTH_CHECK: Message = Message.new("", "Found a useless array length check");

const enum OperandKind {
  /** `array.length === 0` next to `||`, `array.length !== 0` or `array.length > 0` next to `&&`. */
  LengthCheck,
  /** `array.every(..)` next to `||`, `array.some(..)` next to `&&`. */
  Call,
}
type Operand =
  | { readonly kind: OperandKind.LengthCheck; readonly first: Name; readonly second: Span }
  | { readonly kind: OperandKind.Call; readonly value: Name };

/** The `array` in `array.length`. */
function arrayOf(member: Expr): Name | null {
  const memberObject = member.object();
  if (memberObject === null) return null;
  return getInnerExpression(memberObject).asIdent();
}

function operand(e: Expr, operator: BinOp): Operand | null {
  const kind = e.kind();
  if (kind.kind === ExprKindTag.Binary) {
    const { op, left, right } = kind;
    let isCheck: boolean;
    if (operator === BinOp.Or) {
      isCheck = op === BinOp.EqEqEq;
    } else {
      if (op === BinOp.NotEqEq || op === BinOp.Gt) isCheck = true;
      else isCheck = false;
    }
    if (!isCheck || right.tag() !== ExprTag.Number || right.isParenthesized() || !isText(right.text(), "0")) return null;
    const member = getInnerExpressionUnlessChain(left);
    if (member === null) return null;
    const propertyName = staticPropertyName(member);
    if (propertyName === null) return null;
    const is = propertyName.is("length");
    const array = arrayOf(member);
    if (array === null) return null;
    const operand2: Operand = { kind: OperandKind.LengthCheck, first: array, second: e.span() };
    return is ? operand2 : null;
  }
  if (kind.kind === ExprKindTag.Call) {
    const call = kind.value;
    if (!e.isChainRoot()) {
      const member = getMemberExpr(call.callee());
      if (member === null) return null;
      const method = (operator as BinOp) === BinOp.Or ? "every" : "some";
      const propertyName = staticPropertyName(member);
      if (propertyName === null) return null;
      const is = propertyName.is(method);
      const array = arrayOf(member);
      if (array === null) return null;
      return is ? { kind: OperandKind.Call, value: array } : null;
    }
  }
  return null;
}
