"use on demand";
"use among threads";
import { Vec, pinned } from "../../../rust/vec.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { Decisions } from "../fold.ts";
import { type TreeNode, TreeNodeTag, pushChildren } from "../fold/children.ts";
import {
  type ExprId,
  ExprKindTag,
  type IdList,
  OfExprId,
  type StmtId,
  StmtKindTag,
  VarKind,
  fileInHasTopLevelAwait,
  stmtIdFrom,
  varDeclIdFrom,
} from "../hir.ts";
import type { FileInInArena } from "../node.ts";

export function hasLiveTopLevelAwait(hir: Pinned<FileInInArena>, decisions: Pinned<Decisions>): boolean {
  const range = hir.body.range();
  const all = hir.ids;
  const [from, to] = range;
  const roots = pinned(new Vec<TreeNode>());
  roots.reserve(Math.max(to - from, 0));
  for (let i = from; i < to; i++) roots.push({ kind: TreeNodeTag.Stmt, value: stmtIdFrom(all[i]) });
  return fileInHasTopLevelAwait(hir) && hasAwaitBelow(hir, decisions, roots, Sought.Live);
}

export function hasWrittenTopLevelAwait(hir: Pinned<FileInInArena>): boolean {
  const range = hir.body.range();
  const all = hir.ids;
  const [from, to] = range;
  const roots = pinned(new Vec<TreeNode>());
  roots.reserve(Math.max(to - from, 0));
  for (let i = from; i < to; i++) roots.push({ kind: TreeNodeTag.Stmt, value: stmtIdFrom(all[i]) });
  return fileInHasTopLevelAwait(hir) && hasAwaitBelow(hir, Decisions.default(), roots, Sought.Written);
}

const enum Sought {
  Live,
  Written,
}

function pushStatementsUntilExit(hir: Pinned<FileInInArena>, list: IdList<StmtId>, stack: Pinned<Vec<TreeNode>>): void {
  const range = list.range();
  const all = hir.ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const statement = stmtIdFrom(all[i]);
    stack.push({ kind: TreeNodeTag.Stmt, value: statement });
    const kind = hir.stmts[statement].kind;
    if (
      kind.kind === StmtKindTag.Return ||
      kind.kind === StmtKindTag.Throw ||
      kind.kind === StmtKindTag.Break ||
      kind.kind === StmtKindTag.Continue
    )
      break;
  }
}

function hasAwaitBelow(hir: Pinned<FileInInArena>, decisions: Pinned<Decisions>, roots: Pinned<Vec<TreeNode>>, sought: Sought): boolean {
  const visitedExprs = pinned(HashSet.default2<ExprId, typeof OfExprId>(OfExprId));
  while (roots.length > 0) {
    const node = roots.pop();
    let isAwait: boolean;
    switch (node.kind) {
      case TreeNodeTag.Function:
        continue;
      case TreeNodeTag.Expr: {
        const expr = node.value;
        if (decisions.isDeadExpr(expr)) continue;
        const nodeExpr = node.value;
        if (!visitedExprs.insert(nodeExpr)) continue;
        const expr2 = node.value;
        if (hir.exprs[expr2].kind.kind === ExprKindTag.Await) isAwait = true;
        else isAwait = false;
        break;
      }
      case TreeNodeTag.Stmt: {
        const stmt = node.value;
        if (decisions.isDeadStmt(stmt)) continue;
        const nodeStmt = node.value;
        isAwait = isAwaitStatement(hir, nodeStmt);
        break;
      }
      case TreeNodeTag.Class:
      case TreeNodeTag.Pattern:
        isAwait = false;
        break;
    }
    if (isAwait) return true;
    if (node.kind === TreeNodeTag.Stmt) {
      const stmt = node.value;
      if (sought === Sought.Live) {
        const kind = hir.stmts[stmt].kind;
        if (kind.kind === StmtKindTag.Block) {
          const statements = kind.value;
          pushStatementsUntilExit(hir, statements, roots);
          continue;
        }
      }
    }
    pushChildren(hir, node, roots);
  }
  return false;
}

function isAwaitStatement(hir: Pinned<FileInInArena>, stmt: StmtId): boolean {
  const kind = hir.stmts[stmt].kind;
  if (kind.kind === StmtKindTag.ForOf) return kind.isAwait;
  if (kind.kind === StmtKindTag.Var) {
    const declarations = kind.value;
    const fromStart = declarations.start;
    const end = (declarations.start + declarations.len) >>> 0;
    const first = fromStart < end ? varDeclIdFrom(fromStart) : null;
    return first !== null && hir.varDecls[first].kind === VarKind.AwaitUsing;
  }
  return false;
}
