"use on demand";
"use among threads";
import { type Bytes, bytesNear } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ExprKindTag } from "../../../ahead.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { BinOp, ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** This rule applies when bitwise operators are used where logical operators are expected. */
export class BadBitwiseOperator implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Oxc, "bad-bitwise-operator", Kind.Suggestion).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().withBinaries([BinOp.BitAnd, BinOp.BitOr]).withExprs([ExprTag.Assign]);
  }

  static new(given: Lasting<Json[]>): BadBitwiseOperator {
    return new BadBitwiseOperator();
  }

  onBinary(e: Expr, cx: Pinned<Cx<BadBitwiseOperator>>): void {
    const binary2 = e.asBinary();
    if (binary2 === null) return;
    const [op, left, right] = binary2;
    const leftIdent = left.asIdent();
    if (!(leftIdent !== null && !left.isParenthesized())) return;
    if (op === BinOp.BitAnd && isMemberOf(right, leftIdent)) {
      report(e, "&", "&&", cx);
      return;
    }
    if (op === BinOp.BitOr && !isNumericExpr(right)) report(e, "|", "||", cx);
  }

  onExpr(e: Expr, cx: Pinned<Cx<BadBitwiseOperator>>): void {
    "use inline";
    const assign = e.asAssign();
    if (assign !== null && assign[0] !== null && assign[0] === BinOp.BitOr && !isNumericExpr(assign[2])) report(e, "|=", "||=", cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const BAD_BITWISE_OPERATOR: Message = Message.new("", "Bad bitwise operator");

const USE_LOGICAL_OPERATOR: Message = Message.new(
  "",
  "Bitwise operator '{{bad_operator}}' seems unintended. Did you mean logical operator '{{suggestion}}'?",
);

function report(e: Expr, badOperator: string, suggestion: string, cx: Pinned<Cx<BadBitwiseOperator>>): void {
  const data: [[string, Bytes], [string, Bytes]] = [
    ["bad_operator", bytesNear(badOperator)],
    ["suggestion", bytesNear(suggestion)],
  ];
  const gone = pinned(
    cx
      .report(e, BAD_BITWISE_OPERATOR)
      .data("bad_operator", badOperator)
      .data("suggestion", suggestion)
      .suggestWith(USE_LOGICAL_OPERATOR, [data[0], data[1]], (fixer): Pinned<Fix> | null => {
        const at = e.operatorSpan();
        if (at === null) return null;
        return pinned(fixerReplace(fixer, at, suggestion));
      }),
  );
  gone.drop();
}

/** `name.a`, `name[a]` */
function isMemberOf(e: Expr, name: Name): boolean {
  if (!(!e.isParenthesized() && !e.isChainRoot())) return false;
  const object2 = e.object();
  return object2 !== null && object2.asIdent()?.eq2(name) === true && !object2.isParenthesized();
}

function isNumericExpr(e: Expr): boolean {
  const isOuterMost = !e.isParenthesized();
  const kind = e.kind();
  switch (kind.kind) {
    case ExprKindTag.Number:
    case ExprKindTag.Null:
    case ExprKindTag.Ident:
      return true;
    case ExprKindTag.Unary:
      switch (kind.op) {
        case UnOp.Plus:
        case UnOp.Minus:
        case UnOp.BitNot:
        case UnOp.Void:
        case UnOp.Delete:
          return true;
        case UnOp.Typeof:
          return false;
        case UnOp.Not:
          return !isOuterMost;
      }
      break;
    case ExprKindTag.Binary: {
      const op = kind.op;
      const left = kind.left;
      if (!(op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish || op === BinOp.Comma) && left.tag() !== ExprTag.PrivateIdentifier)
        return !isStringConcat(e);
      break;
    }
    case ExprKindTag.String:
    case ExprKindTag.Template:
      return false;
  }
  return !isOuterMost;
}

/** True if one of the operands of `a + (b + c) + ..` is a string or a `typeof`. */
function isStringConcat(binaryExpr: Expr): boolean {
  const pending = pinned(new Vec<Expr>(96));
  pending.push(binaryExpr);
  while (pending.length > 0) {
    const e = pending.pop();
    const kind = e.kind();
    if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Add) {
      const { left, right } = kind;
      pending.pushAll(left, right);
    } else if (kind.kind === ExprKindTag.String || (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Typeof)) {
      return true;
    }
  }
  return false;
}
