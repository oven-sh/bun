"use on demand";
"use among threads";
import { orderOf } from "../../../rust/core.ts";
import { Pulled, Vec, pinned } from "../../../rust/vec.ts";
import {
  type BoundInInArena,
  type Decl,
  DeclKind,
  ParentKind,
  PatParentKind,
  ScopeKindTag,
  type SymbolId,
  equalsDecl,
} from "../bind/index.ts";
import { BindingTag, CommonJsVariable, equalsBinding } from "../bind/runtime.ts";
import { type TreeNode, TreeNodeTag, pushChildren } from "../fold/children.ts";
import { type ExprId, type ExprKind, ExprKindTag, type IdList, type StmtId, StmtKindTag, exprIdIsNone, stmtIdFrom } from "../hir.ts";
import { exprKind } from "./call-sites.ts";
import { EsmSyntax } from "../module-format.ts";
import { fileEsmSyntax } from "../module-format/esm-syntax.ts";
import type { FileInInArena } from "../node.ts";

export function namesRedeclaredRequire(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, e: ExprId): boolean {
  const redeclared = bound.runtime.redeclaredCommonjsVariables();
  if (redeclared.length === 0) return false;
  const kind = exprKind(hir, e);
  if (!(kind !== null && kind.kind === ExprKindTag.Ident)) return false;
  const ownRequire = bound.redeclaredOwnRequire(() => {
    const result = redeclared.find(item => item[1] === CommonJsVariable.Require) ?? null;
    if (result === null) return null;
    const symbol = result[0];
    const isFilledByWrapper = fileEsmSyntax(hir) === EsmSyntax.None && readsWhatWrapperHandsIn(hir, bound, symbol);
    return isFilledByWrapper ? symbol : null;
  });
  return ownRequire !== null && equalsBinding(bound.binding(e), { kind: BindingTag.Symbol, value: ownRequire });
}

export function readsWhatWrapperHandsIn(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, variable: SymbolId): boolean {
  const all = bound.scopes;
  if (
    bound.fileUsesArguments() ||
    bound.runtime.evalScopes().length !== 0 ||
    all.some(x => {
      return x.kind.kind === ScopeKindTag.With;
    })
  ) {
    return true;
  }
  const declarators = bound.symbol(variable).decls;
  let best: u32 | null = null;
  let top: u32 | null = null;
  for (const declarator of declarators) {
    const patId = declarator.kind === DeclKind.Var ? declarator.value : null;
    if (patId === null) continue;
    const key = hir.pats[patId].pos;
    if (top === null || orderOf(key, top) < 0) {
      best = patId;
      top = key;
    }
  }
  if (best === null) return true;
  const item = bound.patParent[best];
  if (item.kind !== PatParentKind.Var) return true;
  const declaration = item.value;
  if (exprIdIsNone(hir.varDecls[declaration].init)) return true;
  const statement = bound.varStmt[declaration];
  const parentOfStmt = bound.parentOfStmt(statement);
  let list: IdList<StmtId>;
  if (parentOfStmt.kind === ParentKind.File) {
    list = hir.body;
  } else if (parentOfStmt.kind === ParentKind.Stmt) {
    const block = parentOfStmt.value;
    const kind = hir.stmts[block].kind;
    if (kind.kind === StmtKindTag.Block) list = kind.value;
    else return true;
  } else {
    return true;
  }
  const range = list.range();
  const ids = hir.ids;
  const [from, to] = range;
  const statements: Pulled<StmtId> = new Pulled<u32>(
    [],
    (function* (): Generator<u32> {
      let count = 0;
      let skips = true;
      for (let i = from; i < to; i++) {
        const item = stmtIdFrom(ids[i]);
        if (skips && item !== statement) continue;
        skips = false;
        if (!(count++ >= 1)) continue;
        yield item;
      }
    })(),
  );
  const stack = pinned(new Vec<TreeNode>());
  while (!!statements.has()) stack.push({ kind: TreeNodeTag.Stmt, value: statements.take() });
  let mentions: usize = 0;
  let declared: usize = 0;
  while (stack.length > 0) {
    const node = stack.pop();
    switch (node.kind) {
      case TreeNodeTag.Stmt: {
        const it = node.value;
        if (hir.stmts[it].kind.kind === StmtKindTag.Fn) continue;
        break;
      }
      case TreeNodeTag.Expr: {
        const e = node.value;
        if (hir.exprs[e].kind.kind === ExprKindTag.Ident && equalsBinding(bound.binding(e), { kind: BindingTag.Symbol, value: variable })) {
          mentions++;
          break;
        }
        break;
      }
      case TreeNodeTag.Pattern: {
        const name = node.value;
        const decl: Decl = { kind: DeclKind.Var, value: name };
        if (declarators.some(other => equalsDecl(other, decl))) {
          declared++;
          break;
        }
        break;
      }
    }
    pushChildren(hir, node, stack);
  }
  const end = hir.exprs.length;
  const statements2: Pulled<StmtId> = new Pulled<u32>(
    [],
    (function* (): Generator<u32> {
      for (const item of [statement] as const) yield item;
    })(),
  );
  const stack2 = pinned(new Vec<TreeNode>());
  while (!!statements2.has()) stack2.push({ kind: TreeNodeTag.Stmt, value: statements2.take() });
  let mentions2: usize = 0;
  let declared2: usize = 0 as usize;
  while (stack2.length > 0) {
    const node = stack2.pop();
    switch (node.kind) {
      case TreeNodeTag.Stmt: {
        const it = node.value;
        if (hir.stmts[it].kind.kind === StmtKindTag.Fn) continue;
        break;
      }
      case TreeNodeTag.Expr: {
        const e = node.value;
        if (hir.exprs[e].kind.kind === ExprKindTag.Ident && equalsBinding(bound.binding(e), { kind: BindingTag.Symbol, value: variable })) {
          mentions2++;
          break;
        }
        break;
      }
      case TreeNodeTag.Pattern: {
        const name = node.value;
        const decl: Decl = { kind: DeclKind.Var, value: name };
        if (declarators.some(other => equalsDecl(other, decl))) {
          declared2++;
          break;
        }
        break;
      }
    }
    pushChildren(hir, node, stack2);
  }
  let holds = !(mentions2 === 0 && declared2 === 1);
  if (!holds) {
    let count = 0;
    for (let item = 0; item < end; item++) {
      const e = item >>> 0;
      if (!(
        (hir.exprs[e].kind as ExprKind).kind === ExprKindTag.Ident &&
        equalsBinding(bound.binding(e), { kind: BindingTag.Symbol, value: variable })
      ))
        continue;
      count++;
    }
    holds = count !== mentions;
  }
  return holds || declarators.length !== declared + 1;
}

export function redeclaresWhatWrapperHandsIn(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>): boolean {
  "use inline";
  return bound.runtime.redeclaredCommonjsVariables().some(x => readsWhatWrapperHandsIn(hir, bound, x[0]));
}
