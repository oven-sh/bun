"use on demand";
"use among threads";
import { ParentKind, PatParentKind } from "../bind/index.ts";
import { prepareEnclosing, prepareFn, prepareParent } from "./context.ts";
import { rootDeclaration } from "./errors-names-and-exports.ts";
import type { Checker } from "./flow.ts";
import { QueryKind, checkerBound, isRejected } from "./index.ts";
import { type ExprId, type FnId, type PatId, exprIdIsNone, stmtIdIsSome } from "../hir.ts";
import type { FileId } from "../program.ts";

/** True if no query is in progress, so the current query is a top-level query. */
export function isTopLevelQuery(self: Checker): boolean {
  "use inline";
  return self.stack.length === 0 && self.contextual.isEmpty();
}

/** Returns true if anything may have been computed. */
export function prepareQueryForExpr(self: Checker, file: FileId, e: ExprId): boolean {
  // If the expression is rejected, so are the calls around it.
  if (!isTopLevelQuery(self) || exprIdIsNone(e) || isRejected(self, { kind: QueryKind.Expr, first: file, second: e })) return false;
  // Every computation starts with a query, and every query increments `work`.
  const requested = self.work;
  prepareEnclosing(self, file, e);
  return self.work !== requested;
}

export function prepareQueryForFn(self: Checker, file: FileId, func: FnId): boolean {
  "use inline";
  const isFromOutside = isTopLevelQuery(self);
  if (isFromOutside) prepareFnUnlessPreparedLast(self, file, func);
  return isFromOutside;
}

function prepareFnUnlessPreparedLast(self: Checker, file: FileId, func: FnId): void {
  "use inline";
  if (!(self.lastPrepared[0] === file && self.lastPrepared[1] === func)) prepareFn(self, file, func);
}

export function prepareQueryForPat(self: Checker, file: FileId, pat: PatId): boolean {
  if (!isTopLevelQuery(self)) return false;
  const bound = checkerBound(self, file);
  const root = rootDeclaration(bound, pat);
  if (root.kind === PatParentKind.Param) {
    const p = root.value;
    prepareFnUnlessPreparedLast(self, file, bound.paramFn[p]);
  } else if (root.kind === PatParentKind.Var) {
    const d = root.value;
    const stmt = bound.varStmt[d];
    if (stmtIdIsSome(stmt)) prepareParent(self, file, { kind: ParentKind.Stmt, value: stmt });
  }
  return true;
}
