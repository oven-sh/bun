"use on demand";
"use among threads";
import { orderOf } from "../../../rust/core.ts";
import { Vec, partitionPoint, pinned, sortPart } from "../../../rust/vec.ts";
import { u64 } from "dough";
import { type ControlFlow, ControlFlowKind } from "../../model/core/ops/control-flow.ts";
import { isFieldMovedByLegacyDecorators } from "../bind/decorator-metadata.ts";
import { scopeIdFrom } from "../bind/index.ts";
import { Decisions } from "../fold.ts";
import { type TreeNode, TreeNodeTag, pushChildren } from "../fold/children.ts";
import {
  type Expr,
  type ExprId,
  ExprKindTag,
  FLAGS_STATIC,
  FnBodyKind,
  type FnId,
  FnKind,
  type MemberId,
  ModifierKindTag,
  type StmtId,
  StmtKindTag,
  exprIdIsSome,
  fileInParamModifiers,
  modifierIdFrom,
  paramIdFrom,
  stmtIdFrom,
} from "../hir.ts";
import { fileInHasTypescriptSemantics } from "../hir/runtime-syntax.ts";
import type { FileInInArena } from "../node.ts";
import { newPositionSet, positionSetContains, positionSetInsert } from "../util.ts";

function visitThisOfFile(hir: Pinned<FileInInArena>, decisions: Pinned<Decisions>, visit: (a: ExprId) => ControlFlow<true, true>): void {
  const range = hir.body.range();
  const all = hir.ids;
  const [from, to] = range;
  const stack = pinned(new Vec<TreeNode>());
  stack.reserve(Math.max(to - from, 0));
  for (let i = from; i < to; i++) stack.push({ kind: TreeNodeTag.Stmt, value: scopeIdFrom(all[i]) });
  visitThisBelow(hir, decisions, stack, ParameterDecorators.PassedBy, false, visit);
}

function takesThis(expr: Expr, jsxTakesThis: boolean): boolean {
  "use inline";
  const kind = expr.kind;
  if (kind.kind === ExprKindTag.This) return true;
  if (kind.kind === ExprKindTag.Jsx) return jsxTakesThis;
  return false;
}

const enum ParameterDecorators {
  PassedBy,
  Visited,
}

function visitThisBelow(
  hir: Pinned<FileInInArena>,
  decisions: Pinned<Decisions>,
  stack: Pinned<Vec<TreeNode>>,
  parameterDecorators: ParameterDecorators,
  jsxTakesThis: boolean,
  visit: (a: ExprId) => ControlFlow<true, true>,
): void {
  if (!hir.exprs.some(x => takesThis(x, jsxTakesThis))) return;
  const skippedExprs = pinned(newPositionSet(hir.exprs.length));
  while (stack.length > 0) {
    const node = stack.pop();
    switch (node.kind) {
      case TreeNodeTag.Function: {
        const function_ = node.value;
        if (hir.fns[function_].kind !== FnKind.Arrow) {
          if (parameterDecorators === ParameterDecorators.Visited) pushParameterDecorators(hir, function_, stack);
          continue;
        }
        break;
      }
      case TreeNodeTag.Expr: {
        const expr = node.value;
        if (decisions.isDeadExpr(expr)) continue;
        const nodeExpr = node.value;
        if (positionSetContains(skippedExprs, nodeExpr)) continue;
        const expr2 = node.value;
        if (takesThis(hir.exprs[expr2], jsxTakesThis) && visit(expr2).kind === ControlFlowKind.Break) return;
        positionSetInsert(skippedExprs, expr2);
        break;
      }
      case TreeNodeTag.Stmt: {
        const stmt = node.value;
        if (decisions.isDeadStmt(stmt)) continue;
        const nodeStmt = node.value;
        if (isCompiledToFunction(hir, nodeStmt)) continue;
        break;
      }
      case TreeNodeTag.Class: {
        const class_ = node.value;
        const self = hir.classes[class_].members;
        const from = self.start;
        const end = (self.start + self.len) >>> 0;
        for (let i = from; i < end; i++) {
          const member = scopeIdFrom(i);
          if (!!(parameterDecorators === ParameterDecorators.Visited && isValueAssignedBehindClass(hir, member))) continue;
          const initializer = hir.members[member].init;
          if (!exprIdIsSome(initializer)) continue;
          positionSetInsert(skippedExprs, initializer);
        }
        break;
      }
      case TreeNodeTag.Pattern:
        break;
    }
    pushChildren(hir, node, stack);
  }
}

function isValueAssignedBehindClass(hir: Pinned<FileInInArena>, member: MemberId): boolean {
  return (
    fileInHasTypescriptSemantics(hir) &&
    hir.legacyDecorators &&
    (hir.members[member].flags & FLAGS_STATIC) !== 0 &&
    isFieldMovedByLegacyDecorators(hir, member)
  );
}

function pushParameterDecorators(hir: Pinned<FileInInArena>, function_: FnId, stack: Pinned<Vec<TreeNode>>): void {
  const self = hir.fns[function_].params;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  for (let i = from; i < end; i++) {
    const self2 = fileInParamModifiers(hir, paramIdFrom(i));
    const fromStart = self2.start;
    const end2 = (self2.start + self2.len) >>> 0;
    for (let i2 = fromStart; i2 < end2; i2++) {
      const modifier = modifierIdFrom(i2);
      const kind = hir.modifiers[modifier].kind;
      if (kind.kind === ModifierKindTag.Decorator) {
        const decorator = kind.value;
        stack.push({ kind: TreeNodeTag.Expr, value: decorator });
      }
    }
  }
}

export function hasLiveThisOfFile(hir: Pinned<FileInInArena>, decisions: Pinned<Decisions>): boolean {
  "use inline";
  let isFound: boolean = false;
  visitThisOfFile(hir, decisions, given => {
    isFound = true;
    return { kind: ControlFlowKind.Break, value: true };
  });
  return isFound;
}

export function evaluatesOwnThis(hir: Pinned<FileInInArena>, function_: FnId, jsxTakesThis: boolean): boolean {
  const stack = pinned(new Vec<TreeNode>());
  pushChildren(hir, { kind: TreeNodeTag.Function, value: function_ }, stack);
  let isFound: boolean = false;
  const decisions = Decisions.default();
  visitThisBelow(hir, decisions, stack, ParameterDecorators.Visited, jsxTakesThis, given => {
    isFound = true;
    return { kind: ControlFlowKind.Break, value: true };
  });
  return isFound;
}

export class ThisPositions implements Value {
  constructor(
    readonly positions: Lasting<u32[]>,
    readonly jsxTakesThis: boolean,
  ) {}

  static of(hir: Pinned<FileInInArena>, jsxTakesThis: boolean): ThisPositions {
    const all = hir.exprs;
    const positions = pinned(new Vec<u32>());
    for (const item of all) {
      if (!takesThis(item, jsxTakesThis)) continue;
      positions.push(item.pos);
    }
    sortPart(positions.room, 0, positions.length, (x, y) => orderOf(x, y));
    return new ThisPositions(positions.all(), jsxTakesThis);
  }

  evaluatesOwnThis(hir: Pinned<FileInInArena>, function_: FnId): boolean {
    const start = hir.fns[function_].start;
    const body = hir.fns[function_].body;
    let lastStatement: StmtId | null;
    if (body.kind === FnBodyKind.Block) {
      const statements = body.value;
      const range = statements.range();
      const all = hir.ids;
      const [from, to] = range;
      lastStatement = from < to ? stmtIdFrom(all[to - 1 - 0]) : null;
    } else {
      lastStatement = null;
    }
    const end = lastStatement !== null ? hir.stmts[lastStatement].loc.end : 0xffffffff;
    const positions = this.positions;
    const firstInside = partitionPoint(positions, 0, positions.length, given => given < start);
    const hasThisInItsText = firstInside < positions.length && positions[firstInside] < end;
    return hasThisInItsText && evaluatesOwnThis(hir, function_, this.jsxTakesThis);
  }
}

export function collectThisOfFile(hir: Pinned<FileInInArena>): Vec<u64> {
  const positionSet = pinned(newPositionSet(hir.exprs.length));
  visitThisOfFile(hir, Decisions.default(), this_ => {
    positionSetInsert(positionSet, this_);
    return { kind: ControlFlowKind.Continue, value: true };
  });
  return positionSet.moved();
}

export function listThisOfFile(hir: Pinned<FileInInArena>): Vec<ExprId> {
  const found = pinned(new Vec<u32>());
  visitThisOfFile(hir, Decisions.default(), this_ => {
    found.push(this_);
    return { kind: ControlFlowKind.Continue, value: true };
  });
  return found.moved();
}

function isCompiledToFunction(hir: Pinned<FileInInArena>, stmt: StmtId): boolean {
  "use inline";
  const kind = hir.stmts[stmt].kind;
  if (kind.kind === StmtKindTag.Module || kind.kind === StmtKindTag.Enum) return true;
  return false;
}
