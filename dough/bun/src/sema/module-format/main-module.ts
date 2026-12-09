"use on demand";
"use among threads";
import { main } from "../atom.ts";
import { type BoundInInArena, ParentKind } from "../bind/index.ts";
import { CommonJsVariable } from "../bind/runtime.ts";
import { BinOp, type ExprId, ExprKindTag, exprIdSome } from "../hir.ts";
import {
  MemberKeyKind,
  fileInMemberKey,
  fileInSkipTypeAssertions,
  fileInTypeAssertionOperand,
  getValueOfMemberKey,
} from "../hir/expr-flags.ts";
import { isFreeCommonJs } from "../import-sites/call-sites.ts";
import { mayBeModified } from "../import-sites/made-requires.ts";
import type { FileInInArena } from "../node.ts";

export function findMainModuleComparison(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, module: ExprId): ExprId | null {
  let operand: ExprId = module;
  for (;;) {
    const parentOfExpr = bound.parentOfExpr(operand);
    if (parentOfExpr.kind !== ParentKind.Expr) return null;
    const parent = parentOfExpr.value;
    const parent2 = exprIdSome(parent);
    if (parent2 === null) return null;
    if (fileInTypeAssertionOperand(hir, parent2) === null) {
      const isOperand = mainModuleOperand(hir, bound, parent2) === module;
      return isOperand ? parent2 : null;
    }
    operand = parent2;
  }
}

export function settledMainModuleOperand(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, comparison: ExprId): ExprId | null {
  "use inline";
  const module = mainModuleOperand(hir, bound, comparison);
  if (module === null) return null;
  const isSettled = !mayBeModified(hir, bound, CommonJsVariable.Module) && !mayBeModified(hir, bound, CommonJsVariable.Require);
  return isSettled ? module : null;
}

export function mainModuleOperand(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, comparison: ExprId): ExprId | null {
  const kind = hir.exprs[comparison].kind;
  if (kind.kind !== ExprKindTag.Binary) return null;
  const { op, left, right } = kind;
  if (!(op === BinOp.EqEq || op === BinOp.EqEqEq || op === BinOp.NotEq || op === BinOp.NotEqEq)) return null;
  const left2 = fileInSkipTypeAssertions(hir, left);
  const right2 = fileInSkipTypeAssertions(hir, right);
  const all: Lasting<[u32, u32][]> = [
    [left2, right2],
    [right2, left2],
  ];
  let found: u32 | null = null;
  for (const item of all) {
    const module = item[0];
    const isMatch = isFreeCommonJs(hir, bound, module, CommonJsVariable.Module) && isRequireMain(hir, bound, item[1]);
    if (isMatch) {
      found = module;
      break;
    }
  }
  return found;
}

function isRequireMain(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, e: ExprId): boolean {
  const key = fileInMemberKey(hir, e);
  if (key !== null && key[1].kind === MemberKeyKind.Name) {
    const object = key[0];
    const name = getValueOfMemberKey(key[1]);
    const object2 = fileInSkipTypeAssertions(hir, object);
    return name === main && isFreeCommonJs(hir, bound, object2, CommonJsVariable.Require);
  }
  return false;
}
