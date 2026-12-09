import { fixedOf } from "dough";
import { append } from "../rust/core.ts";
import { BytesMap } from "../rust/maps.ts";
import { shortened, swapIn } from "../rust/rows.ts";
import { innerIndex, isValidRef, keyOfRef, noneIfMost, refOrNull } from "./base/ref.ts";
import type { SymbolRef } from "./base/ref.ts";
import { Stmt, StmtTag } from "./ast-stmt.ts";
import { LocalKind, SExpr, SLocal } from "./ast-s.ts";
import { Binding, BindingTag } from "./ast-binding.ts";
import { Arg, Decl, Fn, FnBody } from "./ast-g.ts";
import { FnFlag, PropertyFlag } from "./ast.ts";
import type { Loc } from "./ast.ts";
import { EArray, EObject } from "./ast-e.ts";
import { Expr, ExprTag } from "./ast-expr.ts";
import { replaceableExportIsReplace, replaceableExportMapGetPtr } from "./ast-runtime.ts";
import type { ReplaceableExport } from "./ast-runtime.ts";
import { rangeOfIdentifier503 } from "./parser-lexer-5.ts";
import { UsedAs, VisitArgsOpts, VisitDeclOpts } from "./parser-parser.ts";
import {
  FnOnlyDataVisit,
  FnOrArrowDataVisit,
  PrependTempRefsOpts,
  StmtsKind,
  StrictModeFeature,
  isEvalOrArguments,
} from "./parser-parser-2.ts";
import type { StringVoidMap } from "./parser-parser-2.ts";
import { visitExpr, visitExprAs } from "./visit-expr.ts";
import { visitBinding } from "./parser-visit-2.ts";
import { fnBodyContainsUseStrict, visitStmts } from "./parser-visit-3.ts";
import { P } from "./parser-p.ts";
import {
  conditionalNamespaceRecords,
  loadNameFromRef,
  newExprEMissing,
  noteDestructuredLocals,
  noteTrackedNamespaceUse,
  promiseAllImportItems,
  registerDynamicImportNamespaceLocal,
  registerDynamicImportNamespaceLocalMulti,
  requireNamespaceRef,
  trackPromiseAllDestructure,
  tryTrackDynamicImportDestructure,
} from "./parser-p-3.ts";
import { recordAssignment, shouldUnwrapCommonJsToEsm } from "./parser-p-4.ts";
import { pushScopeForVisitPass } from "./parser-p-6.ts";
import { isStrictMode, markStrictModeFeature } from "./parser-p-7.ts";
import { maybeKeepExprSymbolName, panic, popScope } from "./parser-p-8.ts";
import { isSimpleParameterList, selectLocalKind } from "./parser-p-9.ts";
import { replaceDeclAndPossiblyRemove } from "./parser-p-10.ts";
import { DeclaredSymbol, LocRef } from "./ast-nodes.ts";
import { Scope, ScopeKind } from "./ast-scope.ts";

export function visScope(p: P): Scope {
  "use inline";
  return p.currentScope;
}

export function visitStmtsAndPrependTempRefs(p: P, stmts: Stmt[], opts: PrependTempRefsOpts): void {
  p.tempRefsToDeclare = [];
  visitStmts(p, stmts, opts.kind);
}

export function recordDeclaredSymbol(p: P, ref: SymbolRef): void {
  recordDeclaredSymbolIn(p, ref, false);
}

/**
 * `own_scope`: the name of a function or class expression, bound in the
 * expression's own scope rather than the one being visited.
 */
export function recordDeclaredSymbolIn(p: P, ref: SymbolRef, ownScope: boolean): void {
  p.declaredSymbols.append(new DeclaredSymbol(ref, !ownScope && p.currentScope === p.moduleScope));
}

export function visitFunc(p: P, func: Fn, openParensLoc: Loc, isExpr: boolean): Fn {
  const func2 = func;
  const oldFnOrArrowData = p.fnOrArrowDataVisit.copy();
  const oldFnOnlyDataFresh = FnOnlyDataVisit.initial();
  const oldFnOnlyData = p.fnOnlyDataVisit;
  p.fnOnlyDataVisit = oldFnOnlyDataFresh;
  p.fnOrArrowDataVisit = new FnOrArrowDataVisit(false, false, false, 0);
  p.fnOnlyDataVisit = new FnOnlyDataVisit(true);
  const name = func2.name;
  if (name !== null) {
    const nameRef = refOrNull(name.ref);
    if (nameRef !== null) {
      recordDeclaredSymbolIn(p, nameRef, isExpr);
      const symbolName = loadNameFromRef(p, nameRef);
      if (isEvalOrArguments(symbolName))
        markStrictModeFeature(p, StrictModeFeature.EvalOrArguments, rangeOfIdentifier503(p.source, name.loc), symbolName);
    }
  }
  const { loc: bodyLoc, stmts: bodyStmts } = func2.body;
  pushScopeForVisitPass(p, ScopeKind.FunctionArgs, openParensLoc);
  const args = func2.args;
  visitArgs(p, args, new VisitArgsOpts(bodyStmts, (func2.flags & (1 << FnFlag.HasRestArg)) !== 0, true));
  pushScopeForVisitPass(p, ScopeKind.FunctionBody, bodyLoc);
  const stmts: Stmt[] = [];
  append(stmts, bodyStmts);
  const tempOpts = new PrependTempRefsOpts(StmtsKind.FnBody);
  visitStmtsAndPrependTempRefs(p, stmts, tempOpts);
  func2.body = new FnBody(bodyLoc, fixedOf(stmts));
  if (
    !isStrictMode(p) &&
    isValidRef(func2.argumentsRef) &&
    p.symbols[innerIndex(func2.argumentsRef)].useCountEstimate > 0 &&
    isSimpleParameterList(func2.args, (func2.flags & (1 << FnFlag.HasRestArg)) !== 0)
  ) {
    for (const arg of func2.args) {
      const data = arg.binding.data;
      if (data.kind === BindingTag.BIdentifier) {
        const id = data.value;
        recordAssignment(p, id.ref);
      }
    }
  }
  popScope(p);
  popScope(p);
  p.fnOrArrowDataVisit = oldFnOrArrowData;
  p.fnOnlyDataVisit = oldFnOnlyData;
  return func2;
}

export function visitArgs(p: P, args: Fixed<Arg>, opts: VisitArgsOpts): void {
  const strictLoc = fnBodyContainsUseStrict(opts.body);
  const hasSimpleArgs = isSimpleParameterList(args, opts.hasRestArg);
  // StringVoidMap::get returns a pool guard; Drop releases.
  let duplicateArgsCheck: StringVoidMap | null = null;
  // Section 15.2.1 Static Semantics: Early Errors: "It is a Syntax Error if
  // FunctionBodyContainsUseStrict of FunctionBody is true and
  // IsSimpleParameterList of FormalParameters is false."
  if (strictLoc !== null && !hasSimpleArgs)
    p.log.error(
      p.source,
      p.source.rangeOfString(strictLoc),
      'Cannot use a "use strict" directive in a function with a non-simple parameter list',
    );
  // Section 15.1.1 Static Semantics: Early Errors: "Multiple occurrences of
  // the same BindingIdentifier in a FormalParameterList is only allowed for
  // functions which have simple parameter lists and which are not defined in
  // strict mode code."
  if (opts.isUniqueFormalParameters || strictLoc !== null || !hasSimpleArgs || isStrictMode(p))
    duplicateArgsCheck = args.length < 2 && hasSimpleArgs ? null : new BytesMap<boolean>();
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    visitTsDecorators(p, arg.tsDecorators);
    // reborrow per-iter.
    const dup = duplicateArgsCheck;
    visitBinding(p, arg.binding, dup);
    let default_: Expr | null = arg.default_;
    if (default_ !== null) {
      default_ = visitExpr(p, default_);
      arg.default_ = default_;
    }
  }
}

export function visitTsDecorators(p: P, decs: Fixed<Expr>): void {
  for (let i = 0; i < decs.length; i++) decs[i] = visitExpr(p, decs[i]);
}

export function visitDecls<IS_POSSIBLY_DECL_TO_REMOVE extends Exact<boolean>>(
  isPossiblyDeclToRemove: IS_POSSIBLY_DECL_TO_REMOVE,
  p: P,
  decls: Fixed<Decl>,
  kind: LocalKind,
  isExport: boolean,
): usize {
  const wasConst = kind === LocalKind.KConst;
  // A namespace member isn't a module export.
  const canReplaceExports = isPossiblyDeclToRemove && p.enclosingNamespaceArgRef === null;
  let j: usize = 0;
  // Iterate by index so kept entries can be written back through `decls[j]`
  // while scanning ahead.
  for (let i = 0; i < decls.length; i++) {
    const decl = decls[i];
    visitBinding(p, decl.binding, null);
    const val = decl.value;
    if (val !== null) {
      let val2: Expr = val;
      const wasAnonymousNamedExpr = val2.isAnonymousNamed();
      const prevRequireToConvertCount = p.importsToConvertFromRequire.length;
      const { macroCallCount: prevMacroCallCount, isControlFlowDead: origDead, inDeletedExport: origInDeleted } = p;
      // `replacement` is a `BackRef` so the
      // borrow of `self.options` does not survive across `visit_expr_as(&mut self)`.
      // `BackRef` invariant: `self.options.features.replace_exports` is never mutated
      // during the visit pass, so the entry strictly outlives this loop body.
      let replacement: ReplaceableExport | null = null;
      if (canReplaceExports) {
        const data = decl.binding.data;
        if (data.kind === BindingTag.BIdentifier) {
          const id = data.value;
          const idRef = id.ref;
          const name = loadNameFromRef(p, idRef);
          const it = replaceableExportMapGetPtr(p.options.features.replaceExports, name);
          const found2: [ReplaceableExport, boolean] | null = it !== null ? [it, replaceableExportIsReplace(it)] : null;
          if (found2 !== null) {
            const [ptr, isReplace] = found2;
            replacement = ptr;
            if (p.options.features.deadCodeElimination && !isReplace) {
              p.isControlFlowDead = true;
              p.inDeletedExport = true;
            }
          }
        }
      }
      // Propagate name from binding to anonymous decorated class expressions
      const prevDecoratorClassName = p.decoratorClassName;
      if (wasAnonymousNamedExpr) {
        const data = val2.data;
        if (data.kind === ExprTag.EClass) {
          const eClass = data.value;
          if (eClass.shouldLowerStandardDecorators) {
            const data2 = decl.binding.data;
            if (data2.kind === BindingTag.BIdentifier) {
              const id = data2.value;
              const id2 = id;
              p.decoratorClassName = loadNameFromRef(p, id2.ref);
            }
          }
        }
      }
      const data = decl.binding.data;
      val2 = visitExprAs(p, val2, data.kind === BindingTag.BObject ? UsedAs.DestructuredInitializer : UsedAs.Initializer);
      decl.value = val2;
      p.decoratorClassName = prevDecoratorClassName;
      if (shouldUnwrapCommonJsToEsm(p)) {
        if (prevRequireToConvertCount < p.importsToConvertFromRequire.length) {
          const data2 = decl.binding.data;
          if (data2.kind === BindingTag.BIdentifier) {
            const id = data2.value;
            const ref = id.ref;
            const value = decl.value;
            if (value !== null) {
              const data3 = value.data;
              if (data3.kind === ExprTag.ERequireString) {
                const req = data3.value;
                const unwrappedId = noneIfMost(req.unwrappedId);
                if (unwrappedId !== null) {
                  const deferred = p.importsToConvertFromRequire[unwrappedId];
                  deferred.namespace = deferred.namespace.withRef(ref);
                  p.importItemsForNamespace.set(keyOfRef(ref), new BytesMap<LocRef>());
                  continue;
                }
              }
            }
          }
        }
      }
      // `const|let|var <binding> = await import("str")` — record which
      // exports of the importee are observed so the linker can drop
      // the rest from its namespace. The statement is left as written.
      dynImportAwait: {
        if (!p.options.bundle) break dynImportAwait;
        // `await import(x)`, or a local already holding a tracked
        // namespace (`const ns = await import(x); const { a } = ns`).
        let it: [SymbolRef, u32[]];
        const data2 = val2.data;
        if (data2.kind === ExprTag.EAwait) {
          const aw = data2.value;
          const data3 = aw.value.data;
          if (data3.kind === ExprTag.EImport && isValidRef(data3.value.namespaceRef)) {
            const im = data3.value;
            it = [im.namespaceRef, [im.importRecordIndex]];
          } else {
            break dynImportAwait;
          }
        } else if (data2.kind === ExprTag.EIdentifier) {
          const id = data2.value;
          const records = p.dynamicImportNamespaceLocals.get(keyOfRef(id));
          found2: {
            if (records !== null) {
              const data3 = decl.binding.data;
              if (data3.kind === BindingTag.BObject) {
                it = [id, records.slice()];
                break found2;
              }
            }
            break dynImportAwait;
          }
        } else {
          break dynImportAwait;
        }
        const [namespaceRef, records] = it;
        const data3 = decl.binding.data;
        if (data3.kind === BindingTag.BObject) {
          const obj = data3.value;
          if (tryTrackDynamicImportDestructure(p, namespaceRef, records, obj.getProperties(), isExport) !== null) {
            noteTrackedNamespaceUse(p, namespaceRef);
            // Another `var` declaration is the same variable.
            if (kind !== LocalKind.KVar && !isExport) noteDestructuredLocals(p, obj.getProperties());
          }
        } else if (data3.kind === BindingTag.BIdentifier && kind !== LocalKind.KVar && !isExport) {
          const id = data3.value;
          const local = id.ref;
          if (p.importItemsForNamespace.has(keyOfRef(local))) break dynImportAwait;
          registerDynamicImportNamespaceLocalMulti(p, local, decl.binding.loc, records);
          noteTrackedNamespaceUse(p, namespaceRef);
        }
      }
      // `const ns = cond ? require("./a") : null` — a local bound to one
      // of several namespaces (or nothing).
      conditional: {
        if (!p.options.bundle || isExport || kind === LocalKind.KVar) break conditional;
        const data2 = val2.data;
        const data3 = decl.binding.data;
        if (data2.kind !== ExprTag.EIf || data3.kind !== BindingTag.BIdentifier) break conditional;
        const id = data3.value;
        const records: u32[] = [];
        if (conditionalNamespaceRecords(p, val2, records) === null) {
          // `await import()` branches already consumed above must escape.
          for (const r of records) p.dynamicImportEscapedRecords.set(r, true);
          break conditional;
        }
        // `ns.a` can't become `a`: `ns` may be null.
        for (const r of records) p.dynamicImportNeedsObject.set(r, true);
        if (records.length !== 0 && !p.importItemsForNamespace.has(keyOfRef(id.ref)))
          registerDynamicImportNamespaceLocalMulti(p, id.ref, decl.binding.loc, records);
      }
      // `const [{a}, ns] = await Promise.all([import("a"), import("b")])`
      promiseAll: {
        if (!p.options.bundle || isExport || kind === LocalKind.KVar) break promiseAll;
        const data2 = val2.data;
        if (data2.kind !== ExprTag.EAwait) break promiseAll;
        const aw = data2.value;
        const data3 = aw.value.data;
        if (data3.kind !== ExprTag.ECall) break promiseAll;
        const call = data3.value;
        const data4 = decl.binding.data;
        if (data4.kind !== BindingTag.BArray) break promiseAll;
        const pattern = data4.value;
        const items = promiseAllImportItems(p, call);
        if (items === null) break promiseAll;
        trackPromiseAllDestructure(p, items, pattern);
      }
      // `const {x} = require("str")` / `const ns = require("str")`
      splitRequire: {
        const data2 = val2.data;
        if (data2.kind !== ExprTag.ERequireString) break splitRequire;
        const req = data2.value;
        const data3 = decl.binding.data;
        if (data3.kind === BindingTag.BObject) {
          const obj = data3.value;
          const ns = requireNamespaceRef(p, req);
          if (ns === null) break splitRequire;
          if (tryTrackDynamicImportDestructure(p, ns, [req.importRecordIndex], obj.getProperties(), isExport) === null) {
            p.dynamicImportEscapedRecords.set(req.importRecordIndex, true);
          } else if (kind !== LocalKind.KVar && !isExport) {
            noteDestructuredLocals(p, obj.getProperties());
          }
        } else if (data3.kind === BindingTag.BIdentifier && kind !== LocalKind.KVar && !isExport) {
          const id = data3.value;
          const local = id.ref;
          if (p.importItemsForNamespace.has(keyOfRef(local)) || !p.options.bundle || noneIfMost(req.unwrappedId) !== null)
            break splitRequire;
          registerDynamicImportNamespaceLocal(p, local, decl.binding.loc, req.importRecordIndex);
        }
      }
      if (canReplaceExports) {
        p.isControlFlowDead = origDead;
        p.inDeletedExport = origInDeleted;
        const data2 = decl.binding.data;
        if (data2.kind === BindingTag.BIdentifier) {
          if (replacement !== null) {
            const ptr = replacement;
            // `BackRef::get` — entry lives in `self.options.features.replace_exports`,
            // which is not mutated during the visit pass.
            const replacer = ptr;
            if (!replaceDeclAndPossiblyRemove(p, decl, replacer)) continue;
          }
        }
      }
      const isAfter = visScope(p).isAfterConstLocalPrefix;
      visitDecl(p, decl, new VisitDeclOpts(wasAnonymousNamedExpr, wasConst && !isAfter, prevMacroCallCount !== p.macroCallCount));
    } else if (canReplaceExports) {
      const data = decl.binding.data;
      if (data.kind === BindingTag.BIdentifier) {
        const id = data.value;
        const idRef = id.ref;
        const name = loadNameFromRef(p, idRef);
        const it = replaceableExportMapGetPtr(p.options.features.replaceExports, name);
        if (it !== null) {
          // `BackRef::get` — entry lives in `self.options.features.replace_exports`,
          // which is not mutated during the visit pass.
          const replacer = it;
          if (!replaceDeclAndPossiblyRemove(p, decl, replacer)) continue;
          const isAfter = visScope(p).isAfterConstLocalPrefix;
          visitDecl(p, decl, new VisitDeclOpts(false, wasConst && !isAfter, false));
        }
      }
    }
    if (j < i) decls[j] = decls[i];
    j++;
  }
  return j;
}

function visitBindingAndExprForMacro(p: P, binding: Binding, expr: Expr): void {
  const data = binding.data;
  switch (data.kind) {
    case BindingTag.BObject: {
      const boundObject = data.value;
      const boundObject2 = boundObject;
      const data2 = expr.data;
      if (data2.kind === ExprTag.EObject) {
        let object: EObject = data2.value;
        if (object.wasOriginallyMacro) {
          const items = boundObject2.getProperties();
          for (const property of items) if ((property.flags & (1 << PropertyFlag.IsSpread)) !== 0) return;
          let end: u32 = 0;
          const items2 = boundObject2.getProperties();
          for (const property of items2) {
            const name = property.key.asStringLiteral();
            if (name !== null) {
              const query = object.asProperty(name);
              if (query !== null) {
                const data3 = query.expr.data;
                if (data3.kind === ExprTag.EObject || data3.kind === ExprTag.EArray) {
                  visitBindingAndExprForMacro(p, property.value, query.expr);
                } else if (p.options.features.inlining) {
                  const data4 = property.value.data;
                  if (data4.kind === BindingTag.BIdentifier) {
                    const id = data4.value;
                    const result = p.constValues.set(keyOfRef(id.ref), query.expr);
                  }
                }
                const i = query.i;
                if (i >= end) {
                  swapIn(object.properties, i, end);
                  end++;
                }
              }
            }
          }
          object.properties = shortened(object.properties, end);
          return;
        }
        return;
      }
      return;
    }
    case BindingTag.BArray: {
      const boundArray = data.value;
      const boundArray2 = boundArray;
      const data2 = expr.data;
      if (data2.kind === ExprTag.EArray) {
        let array: EArray = data2.value;
        if (array.wasOriginallyMacro && !boundArray2.hasSpread) {
          const boundItems = boundArray2.getItems();
          const truncN = Math.min(array.items.length, boundItems.length);
          array.items = shortened(array.items, truncN);
          const n = array.items.length;
          const end = Math.min(n, array.items.length);
          for (let i = 0; i < end; i++) {
            const item = boundItems[i];
            const data3 = item.binding.data;
            if (data3.kind === BindingTag.BMissing) {
              array.items[i] = newExprEMissing(p, expr.loc);
              continue;
            }
            visitBindingAndExprForMacro(p, item.binding, array.items[i]);
          }
          return;
        }
        return;
      }
      return;
    }
    case BindingTag.BIdentifier: {
      const id = data.value;
      if (p.options.features.inlining) {
        const result = p.constValues.set(keyOfRef(id.ref), expr);
        return;
      }
      return;
    }
    case BindingTag.BMissing:
      return;
  }
}

function visitDecl(p: P, decl: Decl, opts: VisitDeclOpts): void {
  const { wasAnonymousNamedExpr, couldBeConstValue, couldBeMacro } = opts;
  // Optionally preserve the name
  const data = decl.binding.data;
  if (data.kind === BindingTag.BIdentifier) {
    const id = data.value;
    const idRef = id.ref;
    if (couldBeConstValue || couldBeMacro) {
      const val = decl.value;
      if (val !== null) {
        if (val.canBeConstValue()) {
          const result = p.constValues.set(keyOfRef(idRef), val);
        }
      }
    } else {
      visScope(p).isAfterConstLocalPrefix = true;
    }
    const originalName = p.symbols[innerIndex(idRef)].originalName;
    decl.value = maybeKeepExprSymbolName(p, decl.value!, originalName, wasAnonymousNamedExpr);
    return;
  }
  if (data.kind === BindingTag.BObject || data.kind === BindingTag.BArray) {
    if (couldBeMacro) {
      const value = decl.value;
      if (value !== null) {
        visitBindingAndExprForMacro(p, decl.binding, value);
        return;
      }
    }
    return;
  }
}

export function visitForLoopInit(p: P, stmt: Stmt, isInOrOf: boolean): Stmt {
  const data = stmt.data;
  if (data.kind === StmtTag.SExpr) {
    let st: SExpr = data.value;
    const usedAs: UsedAs = isInOrOf ? UsedAs.AssignTarget : UsedAs.Value;
    p.stmtExprValue = st.value.data;
    st.value = visitExprAs(p, st.value, usedAs);
  } else if (data.kind === StmtTag.SLocal) {
    let st2: SLocal = data.value;
    for (let i = 0; i < st2.decls.length; i++) {
      const dec = st2.decls[i];
      visitBinding(p, dec.binding, null);
      let val: Expr | null = dec.value;
      if (val !== null) {
        val = visitExpr(p, val);
        dec.value = val;
      }
    }
    st2.kind = selectLocalKind(p, st2.kind);
  } else {
    panic(p, "Unexpected stmt in visitForLoopInit", "");
  }
  return stmt;
}
