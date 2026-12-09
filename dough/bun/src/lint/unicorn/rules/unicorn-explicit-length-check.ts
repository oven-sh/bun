"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { latin1, letters } from "dough";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { objectStr, optionsObject } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import {
  expressionUsesOptionalChain,
  getBooleanAncestor,
  isBooleanNode,
  isNumberValue,
  isUnaryExpression,
  padFixWithTokenBoundary,
} from "../unicorn.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import { BinOp, Chain, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const LENGTH_OR_SIZE_BITS: Lasting<u32[]> = bitsOfNames(["length", "size"]);

/** Enforce explicitly comparing the `length` or `size` property of a value. */
export class ExplicitLengthCheck implements Value {
  constructor(
    /** `!== 0`, not `> 0`. */
    readonly isNonZeroNotEqual: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "explicit-length-check", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return EXPLICIT_LENGTH_CHECK_ON;
  }

  /** `node` is replaced with a comparison of `member`. */
  report(
    node: Expr,
    isZero: boolean,
    member: Expr,
    autoFix: boolean,
    cx: Pinned<Cx<ExplicitLengthCheck, Pinned<AncestorMemo<boolean>>>>,
  ): void {
    let operator: BinOp;
    let checkCode: string;
    if (isZero) {
      operator = BinOp.EqEqEq;
      checkCode = "=== 0";
    } else if (!isZero && !this.isNonZeroNotEqual) {
      operator = BinOp.Gt;
      checkCode = "> 0";
    } else {
      operator = BinOp.NotEqEq;
      checkCode = "!== 0";
    }
    const checkCode22 = checkCode;
    const kind = node.kind();
    if (kind.kind === ExprKindTag.Binary && kind.op === operator && isNumberValue(kind.right, 0)) return;
    const property = member.memberName();
    if (property === null) return;
    // oxlint's rule is called with the `.length`.
    const gone = pinned(
      cx
        .report(node, isZero ? ZERO : NON_ZERO)
        .calledWith(member)
        .data("prop_name", property)
        .data("op_and_rhs", checkCode22)
        .helpWith(() => {
          const bytes = property.bytes();
          if (!autoFix && isUtf8(bytes)) {
            const property = latin1(bytes);
            return `Replace \`.${property}\` with \`.${property} ${checkCode22}\`.`;
          }
          // With a fix, oxlint prints its generic help instead.
          return "";
        })
        .fix((fixer): Pinned<Fix> | null => {
          if (!autoFix) return null;
          let needParen: boolean = isUnaryExpression(node) && !node.isParenthesized();
          if (needParen) {
            const parent = node.parent();
            needParen = parent.kind === NodeKind.Expr && (isUnaryExpression(parent.value) || parent.value.tag() === ExprTag.Await);
          }
          let open: Bytes;
          let close: Bytes;
          if (needParen) {
            open = letters("(");
            close = letters(")");
          } else {
            open = NOTHING;
            close = NOTHING;
          }
          const fixed = pinned(concat(open, member.text(), letters(" "), bytesNear(checkCode22), close));
          padFixWithTokenBoundary(fixer.hir.text, node.span(), fixed);
          return fixerReplace<Expr, Pinned<Buf>>(fixer, node, fixed);
        }),
    );
    gone.drop();
  }

  static new(options: Lasting<Json[]>): ExplicitLengthCheck {
    "use inline";
    return new ExplicitLengthCheck(objectStr(optionsObject(options, 0), "non-zero") === "not-equal");
  }

  narrow(file: File): On {
    if (LENGTH_OR_SIZE_BITS.some(x => mentionsBit(file, x))) return EXPLICIT_LENGTH_CHECK_ON.copy();
    return On.new();
  }

  start(given: File): Pinned<AncestorMemo<boolean>> | null {
    return AncestorMemo.default();
  }

  onExpr(member: Expr, cx: Pinned<Cx<ExplicitLengthCheck, Pinned<AncestorMemo<boolean>>>>): void {
    const dot = member.asDot();
    if (!(dot !== null && dot[2] === Chain.No)) return;
    const [obj, name] = dot;
    if (
      !name.name.isAny(["length", "size"]) ||
      (obj.tag() === ExprTag.This && !obj.isParenthesized()) ||
      expressionUsesOptionalChain(obj) ||
      member.isJsxTagName() ||
      member.isInTypeQuery()
    )
      return;
    // `member`'s direct parent, unless `member` is parenthesized.
    const expr2 = nodeAsExpr(member.parent());
    const parent = expr2 !== null && !member.isParenthesized() ? expr2 : null;
    if (parent !== null) {
      const isZero = isZeroLengthCheck(parent);
      if (isZero !== null) {
        const [ancestor, isNegative]: [Expr, boolean] = getBooleanAncestor(parent);
        this.report(ancestor, isZero !== isNegative, member, true, cx);
        return;
      }
    }
    const [ancestor, isNegative]: [Expr, boolean] = getBooleanAncestor(member);
    if (isBooleanNode(ancestor, cx.state)) {
      this.report(ancestor, isNegative, member, true, cx);
      return;
    }
    // `a.length && b`, `a.length || b`, not `a.length || 1`
    const exprKind = parent !== null ? parent.kind() : null;
    if (exprKind !== null && exprKind.kind === ExprKindTag.Binary) {
      const { op, right } = exprKind;
      if (op === BinOp.And || ((op as BinOp) === BinOp.Or && (right.tag() !== ExprTag.Number || right.isParenthesized()))) {
        this.report(ancestor, isNegative, member, false, cx);
      }
    }
  }
}

const NON_ZERO: Message = Message.new("", "Use `.{{prop_name}} {{op_and_rhs}}` when checking {{prop_name}} is not zero.");
const ZERO: Message = Message.new("", "Use `.{{prop_name}} {{op_and_rhs}}` when checking {{prop_name}} is zero.");

/**
 * Returns `true` if `comparison` checks that a length is zero and `false` if it checks that it isn't: `a.length == 0`,
 * `1 <= a.length`.
 */
function isZeroLengthCheck(comparison: Expr): boolean | null {
  const kind = comparison.kind();
  if (kind.kind !== ExprKindTag.Binary) return null;
  const { op, left, right } = kind;
  const zeroRight = isNumberValue(right, 0);
  const oneRight = isNumberValue(right, 1);
  const zeroLeft = isNumberValue(left, 0);
  const oneLeft = isNumberValue(left, 1);
  switch (op) {
    case BinOp.EqEqEq:
    case BinOp.EqEq:
      if (zeroRight || zeroLeft) return true;
      break;
    case BinOp.NotEqEq:
    case BinOp.NotEq:
      if (zeroRight || zeroLeft) return false;
      break;
    case BinOp.Lt:
      if (oneRight) return true;
      if (zeroLeft) return false;
      break;
    case BinOp.Gt:
      if (oneLeft) return true;
      if (zeroRight) return false;
      break;
    case BinOp.Ge:
      if (oneRight) return false;
      break;
    case BinOp.Le:
      if (oneLeft) return false;
      break;
  }
  return null;
}

const EXPLICIT_LENGTH_CHECK_ON: Pinned<On> = On.new().membersNamed(["length", "size"]);
