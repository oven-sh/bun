"use on demand";
"use among threads";
import { holdsFor } from "../../../rust/core.ts";
import { Vec, isSameList, pinned } from "../../../rust/vec.ts";
import { createRequire, main, module, node_module, resolve } from "../../sema/atom.ts";
import { type BoundInInArena, ParentKind } from "../../sema/bind/index.ts";
import { type Binding, BindingInitializerKind, BindingKind, BindingTag, CommonJsVariable, equalsBinding } from "../../sema/bind/runtime.ts";
import {
  Chain,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  type StmtId,
  StmtKindTag,
  fileInIdAt,
  getNameOfExprKind,
  getObjOfExprKind,
  getTargetOfExprKind,
  getValueOfExprKind,
} from "../../sema/hir.ts";
import { fileInSkipTypeAssertions } from "../../sema/hir/expr-flags.ts";
import { mayBeModified } from "../../sema/import-sites/made-requires.ts";
import type { FileInInArena } from "../../sema/node.ts";
import { type TransformRequest, TreeChange } from "../../sema/resolve/code-host.ts";

const OWN_REQUIRE: Binding = { kind: BindingTag.CommonJs, value: CommonJsVariable.Require };

function findOnlyArgument(hir: Pinned<FileInInArena>, e: ExprId): [ExprId, ExprId] | null {
  const kind = hir.exprs[fileInSkipTypeAssertions(hir, e)].kind;
  if (kind.kind !== ExprKindTag.Call) return null;
  const call = kind.value;
  const call2 = hir.calls[call];
  if (call2.chain === Chain.No && call2.args.len === 1) {
    const argument = fileInSkipTypeAssertions(hir, fileInIdAt(hir, call2.args, 0));
    return [fileInSkipTypeAssertions(hir, call2.callee), argument];
  }
  return null;
}

function requiresNodeModule(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, e: ExprId): boolean {
  const onlyArgument = findOnlyArgument(hir, e);
  if (onlyArgument === null) return false;
  const [callee, name] = onlyArgument;
  const kind = hir.exprs[callee].kind;
  const holds =
    kind.kind === ExprKindTag.Ident &&
    equalsBinding(bound.binding(callee), OWN_REQUIRE) &&
    holdsFor(hir.exprs[name].kind, kind => kind.kind === ExprKindTag.String && (kind.value === node_module || kind.value === module));
  return holds;
}

function isCreateRequire(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, callee: ExprId): boolean {
  const kind = hir.exprs[callee].kind;
  if (kind.kind === ExprKindTag.Dot && kind.chain === Chain.No) {
    const obj = kind.obj;
    return kind.name === createRequire && requiresNodeModule(hir, bound, obj);
  }
  if (kind.kind === ExprKindTag.Ident) {
    const binding = bound.binding(callee);
    if (binding.kind !== BindingTag.Symbol) return false;
    const symbol = binding.value;
    if (bound.bindingKind(symbol) !== BindingKind.Const) return false;
    const bindingInitializer = bound.bindingInitializer(hir, symbol);
    let holds: boolean = false;
    if (bindingInitializer.kind === BindingInitializerKind.PatternProperty) {
      const source = bindingInitializer.source;
      if (isSameList(bindingInitializer.path.all(), [createRequire], (x, y) => x === y) && requiresNodeModule(hir, bound, source)) {
        holds = true;
      }
    }
    return holds;
  }
  return false;
}

function makesRequireOfOwnFile(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, e: ExprId): boolean {
  const onlyArgument = findOnlyArgument(hir, e);
  if (onlyArgument === null) return false;
  const [callee, path] = onlyArgument;
  const kind = hir.exprs[path].kind;
  return (
    kind.kind === ExprKindTag.Ident &&
    equalsBinding(bound.binding(path), { kind: BindingTag.CommonJs, value: CommonJsVariable.Filename }) &&
    isCreateRequire(hir, bound, callee)
  );
}

function findStore(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, target: ExprId): [StmtId, ExprId] | null {
  const parentOfExpr = bound.parentOfExpr(target);
  if (parentOfExpr.kind !== ParentKind.Expr) return null;
  const assignment = parentOfExpr.value;
  const kind = hir.exprs[assignment].kind;
  if (!(kind.kind === ExprKindTag.Assign && kind.op === 255)) return null;
  const { target: storedInto, value } = kind;
  const boundParentOfExpr = bound.parentOfExpr(assignment);
  if (boundParentOfExpr.kind !== ParentKind.Stmt) return null;
  const statement = boundParentOfExpr.value;
  const kind2 = hir.stmts[statement].kind;
  const isWholeStatement = kind2.kind === StmtKindTag.Expr && kind2.value === assignment;
  return storedInto === target && isWholeStatement && makesRequireOfOwnFile(hir, bound, value) ? [statement, value] : null;
}

function isAskedWhatBothAnswer(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, function_: ExprId): boolean {
  const userOf = (e: ExprId): [ExprId, ExprKind] | null => {
    const parentOfExpr = bound.parentOfExpr(e);
    if (parentOfExpr.kind === ParentKind.Expr) {
      const user = parentOfExpr.value;
      return [user, hir.exprs[user].kind];
    }
    return null;
  };
  const isCalled = (e: ExprId): boolean => {
    const user = userOf(e);
    if (user !== null && user[1].kind === ExprKindTag.Call) {
      const call = getValueOfExprKind(user[1]);
      if (hir.calls[call].callee === e) return true;
    }
    return false;
  };
  const user = userOf(function_);
  if (user !== null && user[1].kind === ExprKindTag.Call) return isCalled(function_);
  if (user !== null && user[1].kind === ExprKindTag.Assign) {
    const target = getTargetOfExprKind(user[1]);
    return target === function_;
  }
  if (user !== null && user[1].kind === ExprKindTag.Dot) {
    const member = user[0];
    const obj = getObjOfExprKind(user[1]);
    const name = getNameOfExprKind(user[1]);
    if (obj === function_) {
      let isRead2 = bound.getAssignmentTarget(hir, member) === null;
      if (isRead2) {
        const user = userOf(member);
        isRead2 = !(user !== null && user[1].kind === ExprKindTag.Unary);
      }
      return (name === resolve && isCalled(member)) || (name === main && isRead2);
    }
  }
  return false;
}

export function keepOwnRequire(request: Pinned<TransformRequest>): TreeChange {
  const { hir, bound } = request;
  const all = bound.runtime.unboundNameStores();
  const vec: Pinned<Vec<ExprId>> = new Vec<u32>();
  for (const [item] of all) {
    if (!equalsBinding(bound.binding(item), OWN_REQUIRE)) continue;
    vec.push(item);
  }
  const stores = vec.all();
  if (stores.length === 0 || mayBeModified(hir, bound, CommonJsVariable.Filename)) return TreeChange.Unchanged;
  const found2 = pinned(new Vec<[u32, u32]>());
  const found = stores.every(item => {
    const store = findStore(hir, bound, item);
    if (store !== null) found2.push(store);
    return store !== null;
  });
  if (!found) return TreeChange.Unchanged;
  const identBindings = bound.identBindings();
  if (bound.fileUsesArguments() || identBindings.some(x => equalsBinding(x[1], OWN_REQUIRE) && !isAskedWhatBothAnswer(hir, bound, x[0])))
    return TreeChange.Unchanged;
  const all2 = found2.all();
  for (const [statement, call] of all2) {
    request.hir.stmts[statement] = request.hir.stmts[statement].withKind({ kind: StmtKindTag.Expr, value: call });
  }
  return TreeChange.Changed;
}
