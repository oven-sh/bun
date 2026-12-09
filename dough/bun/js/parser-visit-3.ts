import { fixedOf } from "dough";
import { isText } from "../rust/bytes.ts";
import { append, truncate } from "../rust/core.ts";
import { IntMap } from "../rust/maps.ts";
import { insertAll, refill, retain, shortened } from "../rust/rows.ts";
import { ThrownFailure, attemptFailure } from "./base/failure.ts";
import { innerIndex, isSameRef, keyOfRef } from "./base/ref.ts";
import { OpenDecls } from "./by-hand.ts";
import { Stmt, StmtTag } from "./ast-stmt.ts";
import { SymbolKind } from "./ast-symbol.ts";
import { OpCode } from "./ast-op.ts";
import { sideEffectsShouldKeepStmtInDeadControlFlow } from "./scan-side-effects.ts";
import {
  LocalKind,
  LocalOrigin,
  SExpr,
  SFunction,
  SIf,
  SLocal,
  SReturn,
  SSwitch,
  SThrow,
  localKindIsUsing,
  localOriginIsCommonjsExport,
} from "./ast-s.ts";
import { maybeRelocateVarsToTopLevel } from "./parser-fold.ts";
import { Binding, BindingTag } from "./ast-binding.ts";
import { Decl } from "./ast-g.ts";
import type { Loc } from "./ast.ts";
import { EFunction } from "./ast-e.ts";
import { ExprTag } from "./ast-expr.ts";
import { visitAndAppendStmt } from "./visit-stmt.ts";
import { BIdentifier } from "./ast-b.ts";
import { RelocateVarsMode } from "./parser-parser.ts";
import { ScopeOrder, StmtsKind } from "./parser-parser-2.ts";
import { P } from "./parser-p.ts";
import { newExprEFunction, newExprEIdentifier } from "./parser-p-3.ts";
import { recordUsage } from "./parser-p-4.ts";
import { substituteSingleUseSymbolInStmt } from "./parser-p-5.ts";
import { ignoreUsage, shouldRemoveDeadStatements } from "./parser-p-9.ts";
import { shouldLowerUsingDeclarations } from "./parser-p-11.ts";
import { LowerUsingDeclarationsContext } from "./parser-p-12.ts";

export function visitStmts(p: P, stmts: Stmt[], kind: StmtsKind): void {
  const p2 = p;
  // Consume before recursing so a nested function body's `visit_stmts`
  // doesn't compile the wrong target.
  // What came before is from an expression that this list is in: it belongs to the list around.
  // Save the current control-flow liveness. This represents if we are
  // currently inside an "if (false) { ... }" block.
  const oldIsControlFlowDead = p2.isControlFlowDead;
  let before: Stmt[] = [];
  const after: Stmt[] = [];
  // Preprocess TypeScript enums to improve code generation. Otherwise
  // uses of an enum before that enum has been declared won't be inlined:
  //
  //   console.log(Foo.FOO) // We want "FOO" to be inlined here
  //   const enum Foo { FOO = 0 }
  //
  // The TypeScript compiler itself contains code with this pattern, so
  // it's important to implement this optimization.
  const preprocessedEnums: Fixed<Stmt>[] = [];
  if (p2.scopesInOrderForEnum.size > 0) {
    for (let i = 0; i < stmts.length; i++) {
      const data = stmts[i].data;
      if (data.kind === StmtTag.SEnum) {
        // `scope_order_to_visit: &'a [ScopeOrder<'a>]` is `Copy`;
        // plain save/restore.
        const oldScopesInOrder = p2.scopeOrderToVisit;
        const oldScopeOrderAt = p2.scopeOrderAt;
        p2.scopeOrderAt = 0;
        p2.scopeOrderToVisit = scopesForEnumAt(p2.scopesInOrderForEnum, stmts[i].loc);
        const temp: Stmt[] = [];
        const res = attemptFailure(() => {
          stmts[i] = visitAndAppendStmt(p2, temp, stmts[i]);
        });
        p2.scopeOrderToVisit = oldScopesInOrder;
        p2.scopeOrderAt = oldScopeOrderAt;
        if (res instanceof ThrownFailure) throw new ThrownFailure(res.error);
        preprocessedEnums.push(fixedOf(temp));
      }
    }
  }
  // visit all statements first
  const visited: Stmt[] = [];
  const prevNearestStmtList = p2.hasNearestStmtList;
  const fetched = p2.forNearestStmtList.length;
  // BACKREF — `before` outlives this block; raw NonNull avoids
  // the `&'a mut` borrow conflict. Derive via `addr_of_mut!` (no intermediate
  // `&mut`) so the pointer shares the local's base tag and survives the
  // direct `&mut before` reborrows in the loop below (Stacked Borrows).
  p2.hasNearestStmtList = true;
  let preprocessedEnumI: usize = 0;
  for (let i = 0; i < stmts.length; i++) {
    let list: View<Stmt[]>;
    listGetter: {
      const data = stmts[i].data;
      switch (data.kind) {
        case StmtTag.SExportEquals:
          // TypeScript "export = value;" becomes "module.exports = value;". This
          // must happen at the end after everything is parsed because TypeScript
          // moves this statement to the end when list generates code.
          list = after;
          break listGetter;
        case StmtTag.SFunction: {
          const data2 = data.value;
          if (!p2.currentScope.kindStopsHoisting() && p2.symbols[innerIndex(data2.func.name!.ref)].kind === SymbolKind.HoistedFunction) {
            list = before;
            break listGetter;
          }
          break;
        }
        case StmtTag.SEnum: {
          const enumStmts = preprocessedEnums[preprocessedEnumI];
          preprocessedEnumI++;
          append(visited, enumStmts);
          const enumScopeCount = scopesForEnumAt(p2.scopesInOrderForEnum, stmts[i].loc).length;
          p2.scopeOrderAt += enumScopeCount;
          continue;
        }
      }
      list = visited;
      break listGetter;
    }
    const at = before.length;
    stmts[i] = visitAndAppendStmt(p2, list, stmts[i]);
    if (p2.forNearestStmtList.length > fetched) insertAll(before, at, p2.forNearestStmtList.splice(fetched));
    // Outlined functions can use variables from this scope, so they can't go at the end of the module.
  }
  // Transform block-level function declarations into variable declarations
  if (before.length > 0) {
    const letDecls: Decl[] = [];
    const varDecls: Decl[] = [];
    const nonFnStmts: Stmt[] = [];
    const fnStmts = new IntMap<u32>();
    for (const stmt of before) {
      const data = stmt.data;
      if (data.kind === StmtTag.SFunction) {
        let data2: SFunction = data.value;
        // This transformation of function declarations in nested scopes is
        // intended to preserve the hoisting semantics of the original code. In
        // JavaScript, function hoisting works differently in strict mode vs.
        // sloppy mode code. We want the code we generate to use the semantics of
        // the original environment, not the generated environment. However, if
        // direct "eval" is present then it's not possible to preserve the
        // semantics because we need two identifiers to do that and direct "eval"
        // means neither identifier can be renamed to something else. So in that
        // case we give up and do not preserve the semantics of the original code.
        const name = data2.func.name!;
        const nameRef = name.ref;
        if (p2.currentScope.containsDirectEval) {
          const hoistedRef = p2.hoistedRefForSloppyModeBlockFn.get(keyOfRef(nameRef));
          if (hoistedRef !== null) {
            // Merge the two identifiers back into a single one
            p2.symbols[innerIndex(hoistedRef)].link = nameRef;
          }
          nonFnStmts.push(stmt);
          continue;
        }
        const entry = fnStmts.entry(keyOfRef(nameRef), 0);
        let index: u32 = fnStmts.values[entry.index];
        if (!entry.found) {
          index = letDecls.length;
          fnStmts.values[entry.index] = index;
          letDecls.push(new Decl(new Binding(name.loc, { kind: BindingTag.BIdentifier, value: new BIdentifier(nameRef) }), null));
          // Also write the function to the hoisted sibling symbol if applicable
          const hoistedRef = p2.hoistedRefForSloppyModeBlockFn.get(keyOfRef(nameRef));
          if (hoistedRef !== null) {
            recordUsage(p2, nameRef);
            const value = newExprEIdentifier(p2, nameRef, name.loc);
            varDecls.push(new Decl(new Binding(name.loc, { kind: BindingTag.BIdentifier, value: new BIdentifier(hoistedRef) }), value));
          }
        }
        // The last function statement for a given symbol wins
        data2.func.name = null;
        letDecls[index].value = newExprEFunction(p2, new EFunction(data2.func), stmt.loc);
      } else {
        nonFnStmts.push(stmt);
      }
    }
    before.length = 0;
    if (letDecls.length > 0) {
      const decls = fixedOf(letDecls);
      const loc = decls[0].value!.loc;
      before.push(new Stmt(loc, { kind: StmtTag.SLocal, value: new SLocal(LocalKind.KLet, decls, false, LocalOrigin.Normal) }));
    }
    if (varDecls.length > 0) {
      const relocated = maybeRelocateVarsToTopLevel(p2, fixedOf(varDecls), RelocateVarsMode.Normal);
      if (relocated.ok) {
        const new_ = relocated.stmt;
        if (new_ !== null) before.push(new_);
      } else {
        const decls = fixedOf(varDecls);
        const loc = decls[0].value!.loc;
        before.push(new Stmt(loc, { kind: StmtTag.SLocal, value: new SLocal(LocalKind.KVar, decls, false, LocalOrigin.Normal) }));
      }
    }
    append(before, nonFnStmts);
    // A directive only counts while it comes first, so the prologue of
    // `visited` moves ahead of these statements.
    const prologueLen = leadingDirectiveCount(fixedOf(visited));
    if (prologueLen > 0) {
      const withPrologue: Stmt[] = [];
      append(withPrologue, visited.slice(0, prologueLen));
      append(withPrologue, before);
      before = withPrologue;
      visited.copyWithin(0, prologueLen);
      const rest = visited.length - prologueLen;
      truncate(visited, rest);
    }
  }
  let visitedCount: usize = visited.length;
  if (p2.isControlFlowDead && p2.options.features.deadCodeElimination) {
    let end: usize = 0;
    for (let idx = 0; idx < visited.length; idx++) {
      const item = visited[idx];
      if (!sideEffectsShouldKeepStmtInDeadControlFlow(item)) continue;
      visited[end] = item;
      end++;
    }
    visitedCount = end;
  }
  // `Stmt: Copy`, so clear+extend avoids a `Stmt::default()`
  // filler value.
  stmts.length = 0;
  append(stmts, before);
  for (let i = 0; i < visitedCount; i++) stmts.push(visited[i]);
  append(stmts, after);
  // manual restore for the block-level `defer`s
  p2.hasNearestStmtList = prevNearestStmtList;
  p2.isControlFlowDead = oldIsControlFlowDead;
  // Lower using declarations
  if (kind !== StmtsKind.SwitchStmt && shouldLowerUsingDeclarations(p2, stmts)) {
    const ctx = LowerUsingDeclarationsContext.init(p2);
    ctx.scanStmts(p2, fixedOf(stmts));
    // `finalize` stores a sub-slice of the old buffer as the lowered
    // S.Try `body`, so the buffer must outlive the assignment. Leak
    // the old buffer into the 'a arena via `into_bump_slice_mut`
    // (reclaimed on arena reset) before installing the new list —
    // dropping the old `Vec<_, &MimallocArena>` would `mi_free` it
    // and leave the S.Try body dangling.
    const raw = fixedOf(stmts);
    const parentIsNone = p2.currentScope.parent === null;
    refill(stmts, ctx.finalize(p2, raw, parentIsNone));
  }
  if (!shouldRemoveDeadStatements(p2) || !p2.options.features.deadCodeElimination) return;
  if (!p2.options.features.minifySyntax) {
    let isControlFlowDead: boolean = false;
    retain(stmts, stmt => {
      if (isControlFlowDead && !sideEffectsShouldKeepStmtInDeadControlFlow(stmt)) return false;
      const data = stmt.data;
      if (data.kind === StmtTag.SEmpty) return false;
      if (data.kind === StmtTag.SBlock && data.value.stmts.length === 0) return false;
      if (data.kind === StmtTag.SReturn || data.kind === StmtTag.SBreak || data.kind === StmtTag.SContinue || data.kind === StmtTag.SThrow)
        isControlFlowDead = true;
      return true;
    });
    return;
  }
  if (p2.currentScope.parent !== null && !p2.currentScope.containsDirectEval) {
    if (p2.constValues.size > 0) {
      const items = stmts;
      for (let i = 0; i < items.length; i++) {
        const data = items[i].data;
        if (
          data.kind === StmtTag.SEmpty ||
          data.kind === StmtTag.SComment ||
          data.kind === StmtTag.SDirective ||
          data.kind === StmtTag.SDebugger ||
          data.kind === StmtTag.STypeScript
        )
          continue;
        if (data.kind === StmtTag.SLocal) {
          let local: SLocal = data.value;
          // "using" / "await using" declarations have disposal
          // side-effects on scope exit. Their refs can end up in
          // `const_values` via the macro path in `visitDecl`
          // (`could_be_macro`), so skip them here to avoid
          // silently dropping the declaration.
          if (localKindIsUsing(local.kind)) continue;
          if (!local.isExport && !localOriginIsCommonjsExport(local.origin)) {
            let anyDeclInConstValues: boolean = local.kind === LocalKind.KConst;
            const decls = local.decls;
            let end: usize = 0;
            for (let idx = 0; idx < decls.length; idx++) {
              const data2 = decls[idx].binding.data;
              if (data2.kind === BindingTag.BIdentifier) {
                const idPtr = data2.value;
                const idRef = idPtr.ref;
                if (p2.constValues.has(keyOfRef(idRef))) {
                  anyDeclInConstValues = true;
                  const symbol = p2.symbols[innerIndex(idRef)];
                  if (symbol.useCountEstimate === 0) {
                    // Skip declarations that are constants with zero usage
                    continue;
                  }
                }
              }
              if (end < idx) decls[end] = decls[idx];
              end++;
            }
            local.decls = shortened(local.decls, end);
            if (anyDeclInConstValues) {
              if (end === 0) items[i] = items[i].toEmpty();
              continue;
            }
          }
        }
        // Break after processing relevant statements
        break;
      }
    }
  }
  let isControlFlowDead: boolean = false;
  const output: Stmt[] = [];
  const open = new OpenDecls();
  const deadCodeElimination = p2.options.features.deadCodeElimination;
  for (const stmt of stmts) {
    if (isControlFlowDead && deadCodeElimination && !sideEffectsShouldKeepStmtInDeadControlFlow(stmt)) {
      // Strip unnecessary statements if the control flow is dead here
      continue;
    }
    if (p2.currentScope !== p2.moduleScope && !p2.currentScope.containsDirectEval && !p2.options.features.isLibrary) {
      while (output.length > 0) {
        // Ignore "var" declarations since those have function-level scope and
        // we may not have visited all of their uses yet by this point. We
        // should have visited all the uses of "let" and "const" declarations
        // by now since they are scoped to this block which we just finished
        // visiting.
        const prevIdx = output.length - 1;
        const data = output[prevIdx].data;
        if (data.kind !== StmtTag.SLocal) break;
        let local: SLocal = data.value;
        // "using" / "await using" declarations have disposal
        // side-effects on scope exit, so they must not be
        // removed by inlining their initializer into the use.
        if (open.count(local) === 0 || local.kind === LocalKind.KVar || localKindIsUsing(local.kind) || local.isExport) break;
        // The variable must be initialized, since we will be substituting
        // the value into the usage.
        const last = open.last(local);
        const replacement = last.value;
        if (replacement === null) break;
        // The binding must be an identifier that is only used once.
        // Ignore destructuring bindings since that's not the simple case.
        // Destructuring bindings could potentially execute side-effecting
        // code which would invalidate reordering.
        const data2 = last.binding.data;
        if (data2.kind !== BindingTag.BIdentifier) break;
        const identPtr = data2.value;
        const id = identPtr.ref;
        const symbol = p2.symbols[innerIndex(id)];
        // Try to substitute the identifier with the initializer. This will
        // fail if something with side effects is in between the declaration
        // and the usage.
        if (symbol.useCountEstimate === 1 && substituteSingleUseSymbolInStmt(p2, stmt, id, replacement)) {
          // `const ns = await import(x); return ns` — the single use just
          // moved into `replacement`; unless it was an accounted-for read
          // (`f(ns.a)`), the namespace escapes there.
          if (p2.dynamicImportNamespaceLocals.has(keyOfRef(id)) && (p2.namespaceTrackedUses.get(keyOfRef(id)) ?? 0) === 0) {
            // Read as "more uses than accounted for" when finalizing.
            p2.namespaceTrackedUses.set(keyOfRef(id), 0xffffffff);
          }
          open.pop(local);
          if (open.count(local) === 0) output.pop();
          continue;
        }
        break;
      }
    }
    // don't merge super calls to ensure they are called before "this" is accessed
    if (stmt.isSuperCall()) {
      output.push(stmt);
      continue;
    }
    const data = stmt.data;
    if (data.kind !== StmtTag.SLocal && data.kind !== StmtTag.SEmpty) open.close();
    switch (data.kind) {
      case StmtTag.SEmpty:
        continue;
      case StmtTag.SLocal: {
        const local = data.value;
        if (output.length > 0) {
          const prevIdx = output.length - 1;
          const data2 = output[prevIdx].data;
          if (data2.kind === StmtTag.SLocal) {
            let prevLocal: SLocal = data2.value;
            if (local.canMergeWith(prevLocal)) {
              open.add(prevLocal, local.decls);
              continue;
            }
          }
        }
        break;
      }
      case StmtTag.SExpr: {
        const sExpr = data.value;
        if (output.length > 0) {
          const prevIdx = output.length - 1;
          const data2 = output[prevIdx].data;
          if (data2.kind === StmtTag.SExpr) {
            let prevExpr: SExpr = data2.value;
            if (!output[prevIdx].isSuperCall() && p2.options.runtimeMergeAdjacentExpressionStatements()) {
              prevExpr.doesNotAffectTreeShaking = prevExpr.doesNotAffectTreeShaking && sExpr.doesNotAffectTreeShaking;
              prevExpr.value = prevExpr.value.joinWithComma(sExpr.value);
              continue;
            }
          } else {
            const data3 = output[prevIdx].data;
            if (data3.kind === StmtTag.SLocal) {
              const prevLocal = data3.value;
              const data4 = sExpr.value.data;
              if (data4.kind === ExprTag.EBinary) {
                const binAssign = data4.value;
                if (prevLocal.decls.length === 1 && binAssign.op === OpCode.BinAssign && prevLocal.kind === LocalKind.KVar) {
                  const data5 = binAssign.left.data;
                  if (data5.kind === ExprTag.EIdentifier) {
                    const leftId = data5.value;
                    // `prev_local` is a `StoreRef` (Copy) so
                    // re-slicing here writes through to the arena slot.
                    let prevLocal2: SLocal = prevLocal;
                    const decl = prevLocal2.decls[0];
                    const data6 = decl.binding.data;
                    if (data6.kind === BindingTag.BIdentifier) {
                      const bidPtr = data6.value;
                      const bidRef = bidPtr.ref;
                      if (isSameRef(bidRef, leftId) && decl.value === null) {
                        decl.value = binAssign.right;
                        ignoreUsage(p2, leftId);
                        continue;
                      }
                    }
                  }
                }
              }
            }
          }
        }
        break;
      }
      case StmtTag.SSwitch: {
        let sSwitch: SSwitch = data.value;
        if (output.length > 0 && p2.options.runtimeMergeAdjacentExpressionStatements()) {
          const prevIdx = output.length - 1;
          const prevStmt = output[prevIdx];
          const data2 = prevStmt.data;
          if (data2.kind === StmtTag.SExpr) {
            const prevExpr = data2.value;
            if (!prevStmt.isSuperCall()) {
              sSwitch.test = prevExpr.value.joinWithComma(sSwitch.test);
              truncate(output, prevIdx);
            }
          }
        }
        break;
      }
      case StmtTag.SIf: {
        let sIf: SIf = data.value;
        if (output.length > 0 && p2.options.runtimeMergeAdjacentExpressionStatements()) {
          const prevIdx = output.length - 1;
          const prevStmt = output[prevIdx];
          const data2 = prevStmt.data;
          if (data2.kind === StmtTag.SExpr) {
            const prevExpr = data2.value;
            if (!prevStmt.isSuperCall()) {
              sIf.test = prevExpr.value.joinWithComma(sIf.test);
              truncate(output, prevIdx);
            }
          }
        }
        break;
      }
      case StmtTag.SReturn: {
        let ret: SReturn = data.value;
        // Merge return statements with the previous expression statement
        if (output.length > 0 && ret.value !== null && p2.options.runtimeMergeAdjacentExpressionStatements()) {
          const prevIdx = output.length - 1;
          const prevStmt = output[prevIdx];
          const data2 = prevStmt.data;
          if (data2.kind === StmtTag.SExpr) {
            const prevExpr = data2.value;
            if (!prevStmt.isSuperCall()) {
              ret.value = prevExpr.value.joinWithComma(ret.value!);
              output[prevIdx] = stmt;
              continue;
            }
          }
        }
        isControlFlowDead = true;
        break;
      }
      case StmtTag.SBreak:
      case StmtTag.SContinue:
        isControlFlowDead = true;
        break;
      case StmtTag.SThrow: {
        const sThrow = data.value;
        // Merge throw statements with the previous expression statement
        if (output.length > 0 && p2.options.runtimeMergeAdjacentExpressionStatements()) {
          const prevIdx = output.length - 1;
          const prevStmt = output[prevIdx];
          const data2 = prevStmt.data;
          if (data2.kind === StmtTag.SExpr) {
            const prevExpr = data2.value;
            if (!prevStmt.isSuperCall()) {
              output[prevIdx] = new Stmt(stmt.loc, { kind: StmtTag.SThrow, value: new SThrow(prevExpr.value.joinWithComma(sThrow.value)) });
              continue;
            }
          }
        }
        isControlFlowDead = true;
        break;
      }
    }
    output.push(stmt);
  }
  // stmts.deinit(); — Drop handles freeing the old buffer (BumpVec is arena-backed).
  open.close();
  refill(stmts, output);
}

function scopesForEnumAt(map: IntMap<Fixed<ScopeOrder>>, loc: Loc): Fixed<ScopeOrder> {
  return map.get(loc)!;
}

/**
 * The length of the directive prologue at the head of a body: its directives and the legal
 * comments between them. A statement that a transform adds to the body goes after it.
 */
export function leadingDirectiveCount(stmts: Fixed<Stmt>): usize {
  let count: usize = 0;
  for (let i = 0; i < stmts.length; i++) {
    const stmt = stmts[i];
    const data = stmt.data;
    if (data.kind === StmtTag.SDirective) {
      count = i + 1;
    } else if (data.kind !== StmtTag.SComment) {
      break;
    }
  }
  return count;
}

export function fnBodyContainsUseStrict(body: Fixed<Stmt>): Loc | null {
  for (const stmt of body) {
    const data = stmt.data;
    switch (data.kind) {
      case StmtTag.SComment:
        continue;
      case StmtTag.SDirective: {
        const dir = data.value;
        if (isText(dir.value, "use strict")) return stmt.loc;
        break;
      }
      case StmtTag.SEmpty:
        break;
      default:
        return null;
    }
  }
  return null;
}
