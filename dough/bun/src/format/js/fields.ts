"use on demand";
"use among threads";
import type { Func } from "../../lint/ast/decl.ts";
import { type Expr, ExprKindTag } from "../../lint/ast/expr.ts";
import { type Stmt, StmtKindTag } from "../../lint/ast/stmt.ts";
import type { TypeNode } from "../../lint/ast/ty.ts";
import { ExprTag } from "../../sema/hir.ts";

export function exprTagExpression(self: Expr): Expr | null {
  if (self.tag() === ExprTag.TaggedTemplate) {
    const callLike = self.asCallLike();
    return callLike !== null ? callLike.callee() : null;
  }
  return null;
}

export function exprTest(self: Expr): Expr | null {
  "use inline";
  if (self.tag() === ExprTag.Cond) {
    const kind = self.kind();
    if (kind.kind === ExprKindTag.Cond) return kind.test;
    return null;
  }
  return null;
}

export function exprAlternate(self: Expr): Expr | null {
  "use inline";
  if (self.tag() === ExprTag.Cond) {
    const kind = self.kind();
    if (kind.kind === ExprKindTag.Cond) return kind.no;
    return null;
  }
  return null;
}

export function exprArgument(self: Expr): Expr | null {
  "use inline";
  const tag = self.tag();
  if (tag === ExprTag.Unary || tag === ExprTag.Await || tag === ExprTag.Spread) return self.operand();
  if (tag === ExprTag.Yield) {
    const kind = self.kind();
    if (kind.kind === ExprKindTag.Yield) return kind.value;
    return null;
  }
  return null;
}

export function exprExpression(self: Expr): Expr | null {
  "use inline";
  switch (self.tag()) {
    case ExprTag.As:
    case ExprTag.Satisfies:
    case ExprTag.AsConst:
    case ExprTag.NonNull:
    case ExprTag.Instantiation:
      return self.operand();
    case ExprTag.Index:
      return self.index();
    default:
      return null;
  }
}

export function exprTypeAnnotation(self: Expr): TypeNode | null {
  "use inline";
  const tag = self.tag();
  if (tag === ExprTag.As || tag === ExprTag.Satisfies) {
    const kind = self.kind();
    if (kind.kind === ExprKindTag.As || kind.kind === ExprKindTag.Satisfies) return kind.ty;
    return null;
  }
  return null;
}

export function exprArrowFunction(self: Expr): Func | null {
  const fn = self.asFn();
  return fn !== null && fn.isArrow() ? fn : null;
}

export function stmtForLeft(self: Stmt): Stmt | null {
  "use inline";
  const kind = self.kind();
  if (kind.kind === StmtKindTag.ForIn || kind.kind === StmtKindTag.ForOf) return kind.left;
  return null;
}

export function stmtForInit(self: Stmt): Stmt | null {
  "use inline";
  const kind = self.kind();
  if (kind.kind === StmtKindTag.For) {
    const init = kind.init;
    return init;
  }
  return null;
}

export function stmtFinalizer(self: Stmt): Stmt | null {
  "use inline";
  const kind = self.kind();
  if (kind.kind === StmtKindTag.Try) {
    const finalizer = kind.finalizer;
    return finalizer;
  }
  return null;
}

export function stmtIsForAwait(self: Stmt): boolean {
  "use inline";
  const kind = self.kind();
  if (kind.kind === StmtKindTag.ForOf && kind.isAwait) return true;
  return false;
}
