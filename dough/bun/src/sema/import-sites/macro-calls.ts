"use on demand";
"use among threads";
import { ThrownUsize } from "../../../rust/lists.ts";
import { Vec, pinned, searchBy } from "../../../rust/vec.ts";
import { u64 } from "dough";
import { u32Cmp } from "../../common/answers.ts";
import { type SemaAtom, atomIsSome } from "../atom.ts";
import {
  type BoundInInArena,
  type Decl,
  DeclKind,
  ParentKind,
  type SymbolId,
  symbolIdCmp,
  symbolIdIsSome,
  symbolIdSome,
} from "../bind/index.ts";
import { BindingTag } from "../bind/runtime.ts";
import type { Decisions } from "../fold.ts";
import { type TreeNode, TreeNodeTag } from "../fold/children.ts";
import { markNodesBelow } from "../fold/dead-code.ts";
import {
  BinOp,
  type ExprId,
  ExprKindTag,
  type PropId,
  type StmtId,
  StmtKindTag,
  type VarDeclId,
  exprIdCmp,
  exprIdSome,
  fileInBranches,
  importSpecIdFrom,
  patIdSome,
  stmtIdSome,
} from "../hir.ts";
import type { HostValue } from "../hir-from-data.ts";
import { MemberKeyKind, fileInMemberKey, fileInSkipTypeAssertions, getValueOfMemberKey } from "../hir/expr-flags.ts";
import { exprKind as callSitesExprKind } from "./call-sites.ts";
import { isMacroImport } from "./statements.ts";
import type { FileInInArena } from "../node.ts";
import { newPositionSet, positionSetContains, positionSetInsert, sharedSortUnstable } from "../util.ts";

function macroImportSymbols(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>): Vec<SymbolId> {
  const symbols = pinned(new Vec<u32>());
  const end = hir.imports.length;
  for (let index = 0; index < end; index++) {
    if (isMacroImport(hir, index) && !hir.imports[index].typeOnly) {
      const self = hir.imports[index].named;
      const from = self.start;
      const end = (self.start + self.len) >>> 0;
      const default_: Decl | null = atomIsSome(hir.imports[index].default_) ? { kind: DeclKind.ImportDefault, value: index } : null;
      const namespace: Decl | null = atomIsSome(hir.imports[index].namespace) ? { kind: DeclKind.ImportNamespace, value: index } : null;
      const all: Lasting<Decl[]> = default_ !== null ? [default_] : [];
      const decls: Lasting<Decl[]> = namespace !== null ? [namespace] : [];
      const vec = pinned(new Vec<Decl>());
      vec.add(all);
      vec.add(decls);
      for (let i = from; i < end; i++) vec.push({ kind: DeclKind.ImportSpec, value: importSpecIdFrom(i) });
      for (const item of vec.all()) {
        if (item.kind === DeclKind.ImportSpec && hir.importSpecs[item.value].typeOnly) continue;
        const symbolId = bound.declaredSymbol(item);
        if (!symbolIdIsSome(symbolId)) continue;
        symbols.push(symbolId);
      }
    }
  }
  sharedSortUnstable<SymbolId>(symbols.all(), u32Cmp);
  return symbols.moved();
}

function macroCallee(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  macroSymbols: Lasting<SymbolId[]>,
  call: ExprId,
): [SymbolId, SemaAtom | null] | null {
  if (macroSymbols.length === 0) return null;
  const kind = callSitesExprKind(hir, call);
  if (kind === null) return null;
  if (!(kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.TaggedTemplate)) return null;
  const called = kind.value;
  const callee = fileInSkipTypeAssertions(hir, hir.calls[called].callee);
  const symbol = findMacroSymbol(hir, bound, macroSymbols, callee);
  if (symbol !== null) return !isNamespaceImport(bound, symbol) ? [symbol, null] : null;
  const key = fileInMemberKey(hir, callee);
  if (key === null) return null;
  if (key[1].kind === MemberKeyKind.Name) {
    const object = key[0];
    const member = getValueOfMemberKey(key[1]);
    const object2 = fileInSkipTypeAssertions(hir, object);
    const symbolId = findMacroSymbol(hir, bound, macroSymbols, object2);
    if (symbolId === null) return null;
    return isNamespaceImport(bound, symbolId) ? [symbolId, member] : null;
  }
  return null;
}

function isMacroCall(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, macroSymbols: Lasting<SymbolId[]>, call: ExprId): boolean {
  return macroCallee(hir, bound, macroSymbols, call) !== null;
}

export function findPendingMacroCalls(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  decisions: Pinned<Decisions>,
  hostValues: Lasting<[ExprId, HostValue][]>,
): Vec<ExprId> {
  const macroSymbols = pinned(macroImportSymbols(hir, bound));
  if (macroSymbols.length === 0) return new Vec<u32>();
  const flow = pinned(PendingResultFlow.new(hir, bound));
  const pending = pinned(new Vec<u32>());
  const end = hir.exprs.length;
  for (let index = 0; index < end; index++) {
    if (bound.parentOfExpr(index).kind === ParentKind.None || decisions.isDeadExpr(index)) continue;
    if (isMacroCall(hir, bound, macroSymbols.all(), index)) {
      const hostValue = searchBy(hostValues, x => exprIdCmp(x[0], index));
      if (hostValue instanceof ThrownUsize) {
        pending.push(index);
        flow.addDependentExpr(index);
      }
    } else if (flow.readsDependentVariable(index)) {
      flow.addDependentExpr(index);
    }
  }
  const guarded = markNodesBelow(hir, flow.guardedNodes).exprs;
  const all = pending.all();
  let count = 0;
  for (let i = 1; i < all.length; i++) {
    if (positionSetContains(guarded, all[i])) break;
    count++;
  }
  pending.truncate(1 + count);
  return pending.moved();
}

function findMacroSymbol(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  macroSymbols: Lasting<SymbolId[]>,
  e: ExprId,
): SymbolId | null {
  const kind = callSitesExprKind(hir, e);
  if (!(kind !== null && kind.kind === ExprKindTag.Ident)) return null;
  const binding = bound.binding(e);
  if (binding.kind === BindingTag.Symbol) {
    const symbol = binding.value;
    return !(searchBy(macroSymbols, x => symbolIdCmp(x, symbol)) instanceof ThrownUsize) ? symbol : null;
  }
  return null;
}

function isNamespaceImport(bound: Pinned<BoundInInArena>, symbol: SymbolId): boolean {
  return bound.symbol(symbol).decls.some(x => x.kind === DeclKind.ImportNamespace);
}

class PendingResultFlow implements Value {
  constructor(
    readonly hir: Pinned<FileInInArena>,
    readonly bound: Pinned<BoundInInArena>,
    readonly dependentExprs: Inline<Pinned<Vec<u64>>>,
    readonly dependentVariables: Inline<Pinned<Vec<u64>>>,
    readonly guardedNodes: Inline<Pinned<Vec<TreeNode>>>,
  ) {}

  static new(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>): PendingResultFlow {
    "use inline";
    return new PendingResultFlow(
      hir,
      bound,
      newPositionSet(hir.exprs.length),
      /* dependentVariables */ newPositionSet(bound.symbols.len()),
      /* guardedNodes */ new Vec<TreeNode>(),
    );
  }

  readsDependentVariable(this: Pinned<PendingResultFlow>, e: ExprId): boolean {
    if (!this.bound.isEvaluatedIdent(e)) return false;
    const binding = this.bound.binding(e);
    return binding.kind === BindingTag.Symbol && positionSetContains(this.dependentVariables, binding.value);
  }

  addDependentExpr(this: Pinned<PendingResultFlow>, e: ExprId): void {
    while (!positionSetContains(this.dependentExprs, e)) {
      positionSetInsert(this.dependentExprs, e);
      const parentOfExpr = this.bound.parentOfExpr(e);
      let enclosing: ExprId;
      matched: {
        let prop: PropId;
        switch (parentOfExpr.kind) {
          case ParentKind.Expr:
            enclosing = parentOfExpr.value;
            break matched;
          case ParentKind.Prop:
            prop = parentOfExpr.value;
            break;
          case ParentKind.PropKey:
            prop = parentOfExpr.value;
            break;
          case ParentKind.MethodKey:
            prop = parentOfExpr.value;
            break;
          case ParentKind.Stmt: {
            const stmt = parentOfExpr.value;
            this.addGuardedStatements(stmt, e);
            return;
          }
          case ParentKind.VarInit: {
            const declaration = parentOfExpr.value;
            this.addDependentVariable(declaration);
            return;
          }
          default:
            return;
        }
        enclosing = this.bound.propOwner[prop];
      }
      const enclosing2 = exprIdSome(enclosing);
      if (enclosing2 === null) return;
      this.addGuardedOperands(enclosing2, e);
      e = enclosing2;
    }
  }

  addGuardedOperands(this: Pinned<PendingResultFlow>, parent: ExprId, condition: ExprId): void {
    const kind = this.hir.exprs[parent].kind;
    if (kind.kind === ExprKindTag.Cond) {
      const { test, branches } = kind;
      if (test === condition) {
        const branches2 = fileInBranches(this.hir, branches);
        const { yes, no } = branches2;
        this.guardedNodes.push({ kind: TreeNodeTag.Expr, value: yes });
        this.guardedNodes.push({ kind: TreeNodeTag.Expr, value: no });
      }
    }
    if (kind.kind === ExprKindTag.Binary) {
      const { op, left, right } = kind;
      if (left === condition && (op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish)) {
        this.guardedNodes.push({ kind: TreeNodeTag.Expr, value: right });
      }
    }
  }

  addGuardedStatements(this: Pinned<PendingResultFlow>, parent: StmtId, condition: ExprId): void {
    const kind = this.hir.stmts[parent].kind;
    if (kind.kind === StmtKindTag.If) {
      const { test, yes, no } = kind;
      if (test === condition) {
        for (const item of [yes, no] as const) {
          const stmtId = stmtIdSome(item);
          if (stmtId === null) continue;
          this.guardedNodes.push({ kind: TreeNodeTag.Stmt, value: stmtId });
        }
      }
    }
  }

  addDependentVariable(this: Pinned<PendingResultFlow>, declaration: VarDeclId): void {
    const name = patIdSome(this.hir.varDecls[declaration].pat);
    if (name !== null) {
      const symbol = symbolIdSome(this.bound.declaredSymbol({ kind: DeclKind.Var, value: name }));
      if (symbol !== null) positionSetInsert(this.dependentVariables, symbol);
    }
  }
}
