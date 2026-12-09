"use on demand";
"use among threads";
import { anyFrom, positionFrom } from "../../../rust/lists.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { subarray, u64 } from "dough";
import { ParentKind } from "../bind/index.ts";
import { type TreeNode, TreeNodeTag, pushChildren } from "./children.ts";
import { ValueKind } from "./evaluate.ts";
import { MarkedNodes, condition, folderFolded } from "./folder.ts";
import type { Folder } from "./known-to-bun-run.ts";
import { pushStatementsRemovedByBunRun } from "./removed-by-bun-run.ts";
import {
  BinOp,
  type CaseId,
  type ExprId,
  FnBodyKind,
  type IdList,
  type Span,
  type StmtId,
  StmtKindTag,
  caseIdFrom,
  exprIdIsSome,
  exprIdSome,
  fileInIsInJsdoc,
  stmtIdFrom,
  stmtIdIsNone,
  stmtIdSome,
} from "../hir.ts";
import type { FileInInArena } from "../node.ts";
import { newPositionSet, positionSetContains, positionSetInsert } from "../util.ts";

export class DeadRoots implements Value {
  constructor(
    readonly all: Inline<Pinned<Vec<TreeNode>>>,
    readonly inBunRun: Inline<Pinned<Vec<TreeNode>>>,
  ) {}

  moved(): DeadRoots {
    return new DeadRoots(this.all.moved(), this.inBunRun.moved());
  }

  static default(): DeadRoots {
    "use inline";
    return new DeadRoots(new Vec<TreeNode>(), new Vec<TreeNode>());
  }
}

export function findDeadRoots(self: Pinned<Folder>): DeadRoots {
  const roots = pinned(DeadRoots.default());
  for (const excluded of self.excludedOperands.all()) {
    const exprId = exprIdSome(excluded.operand);
    const operand: TreeNode | null = exprId !== null ? { kind: TreeNodeTag.Expr, value: exprId } : null;
    if (operand !== null) roots.all.push(operand);
    const isExcludedByBunRun = self.assumesMinifySyntax ? excluded.isExcludedUnderMinifySyntax : excluded.isExcludedByBunRun;
    if (operand !== null && isExcludedByBunRun) roots.inBunRun.push(operand);
  }
  const end = self.hir.stmts.length;
  for (let i = 0; i < end; i++) {
    const stmt = i >>> 0;
    if (self.bound.parentOfStmt(stmt).kind === ParentKind.None) continue;
    const kind = self.hir.stmts[stmt].kind;
    if (kind.kind === StmtKindTag.If) {
      const { test, yes, no } = kind;
      const testCondition = condition(self, test);
      const excluded =
        testCondition !== null && testCondition ? stmtIdSome(no) : testCondition !== null && !testCondition ? stmtIdSome(yes) : null;
      if (excluded !== null) {
        roots.all.push({ kind: TreeNodeTag.Stmt, value: excluded });
        if (self.isTestTruthyInBunRun(test) !== null) roots.inBunRun.push({ kind: TreeNodeTag.Stmt, value: excluded });
      }
    } else {
      pushExcludedParts(self, stmt, roots.all);
    }
  }
  pushStatementsNeverReached(self, roots.all);
  pushDefaultExportsOfTypes(self, roots);
  for (const entry of self.decided.all()) {
    const first = roots.all.length;
    pushChildren(self.hir, { kind: TreeNodeTag.Expr, value: entry[0] }, roots.all);
    roots.inBunRun.add(subarray(roots.all.room, first, roots.all.length));
  }
  pushStatementsRemovedByBunRun(self, roots);
  pushExpressionsInComments(self, roots);
  return roots.moved();
}

function pushExpressionsInComments(self: Pinned<Folder>, roots: Pinned<DeadRoots>): void {
  const list = self.hir.jsdocComments;
  if ((list !== null ? list.all() : []).length === 0) return;
  const first = roots.all.length;
  const all = self.hir.exprs;
  const count = all.length;
  for (let item = 0; item < count; item++) {
    const it = all[item];
    if (!fileInIsInJsdoc(self.hir, it.pos)) continue;
    roots.all.push({ kind: TreeNodeTag.Expr, value: item });
  }
  roots.inBunRun.add(subarray(roots.all.room, first, roots.all.length));
}

function pushDefaultExportsOfTypes(self: Pinned<Folder>, roots: Pinned<DeadRoots>): void {
  const range = self.hir.body.range();
  const all = self.hir.ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const statement = stmtIdFrom(all[i]);
    if (self.hir.stmts[statement].kind.kind === StmtKindTag.ExportDefault && !self.bound.exportsValue(statement)) {
      roots.all.push({ kind: TreeNodeTag.Stmt, value: statement });
      roots.inBunRun.push({ kind: TreeNodeTag.Stmt, value: statement });
    }
  }
}

function pushExcludedParts(self: Pinned<Folder>, stmt: StmtId, roots: Pinned<Vec<TreeNode>>): void {
  const kind = self.hir.stmts[stmt].kind;
  switch (kind.kind) {
    case StmtKindTag.While: {
      const { test, body } = kind;
      if (condition(self, test) === false) {
        roots.push({ kind: TreeNodeTag.Stmt, value: body });
        return;
      }
      break;
    }
    case StmtKindTag.For: {
      const { test, update, body } = kind;
      if (exprIdIsSome(test) && condition(self, test) === false) {
        roots.push({ kind: TreeNodeTag.Stmt, value: body });
        const exprId = exprIdSome(update);
        if (exprId !== null) roots.push({ kind: TreeNodeTag.Expr, value: exprId });
        return;
      }
      break;
    }
    case StmtKindTag.Switch:
      pushClausesNeverEntered(self, kind.expr, kind.cases, roots);
      return;
  }
}

function isCaseSelected(self: Pinned<Folder>, discriminant: ExprId, case_: CaseId): boolean | null {
  const test2 = exprIdSome(self.hir.cases[case_].test);
  if (test2 === null) return null;
  const discriminant2 = folderFolded(self, discriminant).value;
  const test = folderFolded(self, test2).value;
  const binary = self.evaluator.binary(BinOp.EqEqEq, discriminant2, test);
  if (binary.kind === ValueKind.Known) {
    const isEqual = binary.value;
    return self.evaluator.toBoolean(isEqual);
  }
  return null;
}

function pushClausesNeverEntered(self: Pinned<Folder>, discriminant: ExprId, cases: Span<CaseId>, roots: Pinned<Vec<TreeNode>>): void {
  const hir = self.hir;
  const from = cases.start;
  const end = (cases.start + cases.len) >>> 0;
  const selections = pinned(new Vec<boolean | null>());
  selections.reserve(Math.max(end - from, 0));
  for (let i = from; i < end; i++) selections.push(isCaseSelected(self, discriminant, caseIdFrom(i)));
  const all = selections.all();
  const alwaysSelected = positionFrom(0, all.length, i => all[i] === true);
  let fallsThrough: boolean = false;
  const fromStart = cases.start;
  const end2 = (cases.start + cases.len) >>> 0;
  const selectionsAll = selections.all();
  const count = Math.min(end2 - fromStart, selectionsAll.length);
  for (let index = 0; index < count; index++) {
    const case_ = caseIdFrom(fromStart + index);
    const selection = selectionsAll[index];
    const canBeSelected =
      alwaysSelected !== null ? exprIdIsSome(hir.cases[case_].test) && index <= alwaysSelected && selection !== false : selection !== false;
    const range = hir.cases[case_].body.range();
    const ids = hir.ids;
    const [rangeFrom, to] = range;
    let body = subarray(ids, rangeFrom, to);
    if (canBeSelected || fallsThrough) {
      let found: boolean = false;
      for (;;) {
        const left = body;
        if (left.length === 0) break;
        body = subarray(left, 1);
        if (alwaysLeavesList(self, left[0])) {
          found = true;
          break;
        }
      }
      fallsThrough = !found;
    } else {
      for (const item of body) {
        if (countsUnreached(self, item)) continue;
        roots.push({ kind: TreeNodeTag.Stmt, value: item });
      }
    }
  }
}

function pushStatementsNeverReached(self: Pinned<Folder>, roots: Pinned<Vec<TreeNode>>): void {
  const hir = self.hir;
  for (const function_ of hir.fns) {
    const body = function_.body;
    if (body.kind === FnBodyKind.Block) pushStatementsAfterExit(self, body.value, roots);
  }
  const end = hir.stmts.length;
  for (let i = 0; i < end; i++) {
    const stmt = i >>> 0;
    if (self.bound.parentOfStmt(stmt).kind === ParentKind.None) continue;
    const kind = hir.stmts[stmt].kind;
    if (kind.kind === StmtKindTag.Block) {
      pushStatementsAfterExit(self, kind.value, roots);
    } else if (kind.kind === StmtKindTag.Switch) {
      const cases = kind.cases;
      const from = cases.start;
      const end = (cases.start + cases.len) >>> 0;
      for (let i2 = from; i2 < end; i2++) {
        const case_ = caseIdFrom(i2);
        pushStatementsAfterExit(self, hir.cases[case_].body, roots);
      }
    }
  }
}

function pushStatementsAfterExit(self: Pinned<Folder>, list: IdList<StmtId>, roots: Pinned<Vec<TreeNode>>): void {
  const range = list.range();
  const all = self.hir.ids;
  const [from, to] = range;
  let statements = subarray(all, from, to);
  let found: boolean = false;
  for (;;) {
    const left = statements;
    if (left.length === 0) break;
    statements = subarray(left, 1);
    if (alwaysLeavesList(self, left[0])) {
      found = true;
      break;
    }
  }
  if (found) {
    for (const statement of statements) {
      if (countsUnreached(self, statement)) continue;
      roots.push({ kind: TreeNodeTag.Stmt, value: statement });
    }
  }
}

function alwaysLeavesList(self: Pinned<Folder>, statement: StmtId): boolean {
  "use inline";
  switch (self.hir.stmts[statement].kind.kind) {
    case StmtKindTag.Return:
    case StmtKindTag.Throw:
    case StmtKindTag.Break:
    case StmtKindTag.Continue:
      return true;
    case StmtKindTag.If:
    case StmtKindTag.Block:
      return alwaysLeavesListSlow(self, statement);
    default:
      return false;
  }
}

function alwaysLeavesListSlow(self: Pinned<Folder>, statement: StmtId): boolean {
  let current: StmtId = statement;
  for (;;) {
    const kind = self.hir.stmts[current].kind;
    if (kind.kind !== StmtKindTag.If) break;
    const { test, yes, no } = kind;
    const testCondition = condition(self, test);
    if (testCondition !== null && testCondition) current = yes;
    else if (testCondition !== null && !testCondition) current = no;
    else if (testCondition === null && alwaysLeavesList(self, yes)) current = no;
    else return false;
    if (stmtIdIsNone(current)) return false;
  }
  const kind = self.hir.stmts[current].kind;
  switch (kind.kind) {
    case StmtKindTag.Return:
    case StmtKindTag.Throw:
    case StmtKindTag.Break:
    case StmtKindTag.Continue:
      return true;
    case StmtKindTag.Block: {
      const range = kind.value.range();
      const all = self.hir.ids;
      const [from, to] = range;
      return anyFrom(from, to, i => alwaysLeavesList(self, stmtIdFrom(all[i])));
    }
    default:
      return false;
  }
}

function countsUnreached(self: Pinned<Folder>, statement: StmtId): boolean {
  let current: StmtId = statement;
  for (;;) {
    const kind = self.hir.stmts[current].kind;
    if (kind.kind !== StmtKindTag.Labeled) break;
    current = kind.body;
  }
  switch (self.hir.stmts[current].kind.kind) {
    case StmtKindTag.Fn:
    case StmtKindTag.Interface:
    case StmtKindTag.TypeAlias:
    case StmtKindTag.Enum:
    case StmtKindTag.Module:
      return true;
    default:
      return false;
  }
}

export function markNodesBelow(hir: Pinned<FileInInArena>, roots: Pinned<Vec<TreeNode>>): MarkedNodes {
  const marked = new MarkedNodes(newPositionSet(hir.exprs.length), newPositionSet(hir.stmts.length), newPositionSet(hir.fns.length));
  while (roots.length > 0) {
    const node = roots.pop();
    let isNew: boolean;
    switch (node.kind) {
      case TreeNodeTag.Expr: {
        const e = node.value;
        isNew = tryInsert(marked.exprs, e);
        break;
      }
      case TreeNodeTag.Stmt: {
        const stmt = node.value;
        isNew = tryInsert(marked.stmts, stmt);
        break;
      }
      case TreeNodeTag.Function: {
        const function_ = node.value;
        isNew = tryInsert(marked.functions, function_);
        break;
      }
      case TreeNodeTag.Class:
      case TreeNodeTag.Pattern:
        isNew = true;
        break;
    }
    if (isNew) pushChildren(hir, node, roots);
  }
  return marked;
}

function tryInsert(set: Pinned<Vec<u64>>, position: usize): boolean {
  if (positionSetContains(set, position)) return false;
  positionSetInsert(set, position);
  return true;
}
