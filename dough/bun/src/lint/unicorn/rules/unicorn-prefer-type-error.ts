"use on demand";
"use among threads";
import { startsWithText } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { fixerReplace } from "../../fix.ts";
import { getInnerExpression, plain, staticPropertyName } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { findName } from "../../source.ts";
import { BinOp, ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce throwing a `TypeError` instead of a generic `Error` after a type-checking if statement. */
export class PreferTypeError implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-type-error", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Throw]);
  }

  static new(given: Lasting<Json[]>): PreferTypeError {
    return new PreferTypeError();
  }

  start(file: File): true | null {
    return findName(file, "Error") !== null || null;
  }

  onStmt(throwStmt: Stmt, cx: Pinned<Cx<PreferTypeError>>): void {
    const kind = throwStmt.kind();
    if (kind.kind === StmtKindTag.Throw) {
      const argument = kind.value;
      const newExpr = argument.asNew();
      if (newExpr !== null && getInnerExpression(newExpr.callee()).isIdent("Error")) {
        const parent = throwStmt.parent();
        if (parent.kind === NodeKind.Stmt) {
          const blockStmt = parent.value;
          const kind = blockStmt.kind();
          if (kind.kind === StmtKindTag.Block && kind.value.getLen(Stmt) === 1) {
            const parent = blockStmt.parent();
            if (parent.kind === NodeKind.Stmt) {
              const ifStmt = parent.value;
              const kind = ifStmt.kind();
              if (kind.kind === StmtKindTag.If && isTypeCheckingExpr(kind.test)) {
                const callee = newExpr.callee().outerSpan();
                cx.report(callee, PREFER_TYPE_ERROR)
                  .fix(fixer => pinned(fixerReplace(fixer, callee, "TypeError")))
                  .drop();
              }
            }
          }
        }
      }
    }
  }
}

const PREFER_TYPE_ERROR: Message = Message.new(
  "",
  "Prefer throwing a `TypeError` over a generic `Error` after a type checking if-statement",
);

/** A right operand that still has to be checked if the left one doesn't decide the result. */
const enum RestKind {
  /** `left + right`: one of them is enough. */
  Or,
  /** `left && right`, `left || right`: both are required. */
  And,
}
type Rest = { readonly kind: RestKind.Or; readonly value: Expr } | { readonly kind: RestKind.And; readonly value: Expr };

function isTypeCheckingExpr(expr: Expr): boolean {
  const rest = pinned(new Vec<Rest>(128));
  let expr2 = expr;
  for (;;) {
    const expr = plain(expr2);
    const exprKind = expr !== null ? expr.kind() : null;
    let isTypeChecking: boolean;
    if (exprKind !== null && (exprKind.kind === ExprKindTag.Dot || exprKind.kind === ExprKindTag.Index)) {
      isTypeChecking = isTypeCheckingMemberExpr(expr2);
    } else if (exprKind !== null && exprKind.kind === ExprKindTag.Call) {
      const callExpr = exprKind.value;
      isTypeChecking = isTypecheckingCallExpr(callExpr);
    } else if (
      exprKind !== null &&
      ((exprKind.kind === ExprKindTag.Unary && exprKind.op === UnOp.Typeof) ||
        (exprKind.kind === ExprKindTag.Binary && exprKind.op === BinOp.Instanceof))
    ) {
      isTypeChecking = true;
    } else {
      if (exprKind !== null && exprKind.kind === ExprKindTag.Unary && exprKind.op === UnOp.Not) {
        expr2 = exprKind.operand;
        continue;
      }
      if (exprKind !== null && exprKind.kind === ExprKindTag.Binary) {
        const op = exprKind.op;
        const { left, right } = exprKind;
        if (op !== BinOp.Comma && left.tag() !== ExprTag.PrivateIdentifier) {
          const binOp = op as BinOp;
          const isLogical = binOp === BinOp.And || binOp === BinOp.Or || binOp === BinOp.Nullish;
          rest.push(isLogical ? { kind: RestKind.And, value: right } : { kind: RestKind.Or, value: right });
          expr2 = left;
          continue;
        }
      }
      isTypeChecking = false;
    }
    let expr3: Expr;
    for (;;) {
      if (rest.length === 0) return isTypeChecking;
      const rest2 = rest.pop();
      if (rest2 !== null && rest2.kind === RestKind.Or) {
        const right = rest2.value;
        if (!isTypeChecking) {
          expr3 = right;
          break;
        }
      }
      if (rest2 !== null && rest2.kind === RestKind.And) {
        const right = rest2.value;
        if (isTypeChecking) {
          expr3 = right;
          break;
        }
      }
    }
    expr2 = expr3;
  }
}

function isTypecheckingCallExpr(callExpr: Call): boolean {
  const callee = callExpr.callee();
  if (callExpr.args().isEmpty(Expr)) return false;
  const expr = plain(callee);
  const exprKind = expr !== null ? expr.kind() : null;
  const holds =
    exprKind !== null && exprKind.kind === ExprKindTag.Ident
      ? exprKind.value.isAny(["isFinite", "isNaN"])
      : exprKind !== null
        ? isTypeCheckingMemberExpr(callee)
        : false;
  return holds;
}

function isTypeCheckingMemberExpr(memberExpr: Expr): boolean {
  const ident = staticPropertyName(memberExpr);
  return (
    ident !== null &&
    startsWithText(ident.bytes(), "is") &&
    ident.isAny([
      "isArray",
      "isArrayBuffer",
      "isArrayLike",
      "isArrayLikeObject",
      "isBigInt",
      "isBoolean",
      "isBuffer",
      "isDate",
      "isElement",
      "isError",
      "isFinite",
      "isFunction",
      "isInteger",
      "isLength",
      "isMap",
      "isNaN",
      "isNative",
      "isNil",
      "isNull",
      "isNumber",
      "isObject",
      "isObjectLike",
      "isPlainObject",
      "isPrototypeOf",
      "isRegExp",
      "isSafeInteger",
      "isSet",
      "isString",
      "isSymbol",
      "isTypedArray",
      "isUndefined",
      "isView",
      "isWeakMap",
      "isWeakSet",
      "isWindow",
      "isXMLDoc",
    ])
  );
}
