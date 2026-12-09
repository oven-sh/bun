import { fixedOf } from "dough";
import { bytesOf, display } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { append, unreachable } from "../rust/core.ts";
import { refill, shortened } from "../rust/rows.ts";
import { NO_REF, innerIndex, isEmptyRef, isSliceRef, isSymbolRef, keyOfRef } from "./base/ref.ts";
import type { SymbolRef } from "./base/ref.ts";
import { isStrictModeReservedWord } from "./base/text.ts";
import { Stmt, StmtTag } from "./ast-stmt.ts";
import type { StmtData } from "./ast-stmt.ts";
import { SymbolKind } from "./ast-symbol.ts";
import { OpCode } from "./ast-op.ts";
import { sideEffectsSimplifyUnusedExpr } from "./scan-side-effects.ts";
import {
  LocalKind,
  LocalOrigin,
  SBreak,
  SClass,
  SContinue,
  SExportClause,
  SExportDefault,
  SExpr,
  SFunction,
  SLabel,
  SLocal,
  SThrow,
  localKindDefault,
} from "./ast-s.ts";
import { maybeRelocateVarsToTopLevel } from "./parser-fold.ts";
import { Binding, BindingTag } from "./ast-binding.ts";
import { Class, Decl } from "./ast-g.ts";
import { FnFlag } from "./ast.ts";
import { CommonJSExportValueKind } from "./ast-result.ts";
import type { CommonJSExportValue } from "./ast-result.ts";
import { CallUnwrap, EBinary, EDot, EFunction } from "./ast-e.ts";
import { Expr, ExprTag } from "./ast-expr.ts";
import { exprDataEClass } from "./ast-expr-2.ts";
import {
  ReplaceableExportKind,
  replaceableExportInjectsDefault,
  replaceableExportIsReplace,
  replaceableExportMapCount,
  replaceableExportMapGetPtr,
} from "./ast-runtime.ts";
import type { ReplaceableExport } from "./ast-runtime.ts";
import { curScope } from "./visit-stmt.ts";
import { BareStatementNamespaceKind, bareStatementNamespace } from "./visit-stmt-4.ts";
import { BIdentifier } from "./ast-b.ts";
import { rangeOfIdentifier503 } from "./parser-lexer-5.ts";
import { RelocateVarsMode } from "./parser-parser.ts";
import { StmtsKind, StrictModeFeature } from "./parser-parser-2.ts";
import { visitExpr } from "./visit-expr.ts";
import { recordDeclaredSymbol, visitDecls, visitFunc } from "./parser-visit.ts";
import { visitClass, visitSingleStmt } from "./parser-visit-2.ts";
import { P } from "./parser-p.ts";
import { loadNameFromRef, newExprEDot, noteTrackedNamespaceUse, requireNamespaceRef } from "./parser-p-3.ts";
import { recordUsage, shouldUnwrapCommonJsToEsm } from "./parser-p-4.ts";
import { pushScopeForVisitPass } from "./parser-p-6.ts";
import { createDefaultName, markFeatureUnderKeptDirective, newSymbol } from "./parser-p-7.ts";
import { maybeKeepExprSymbolName, popScope } from "./parser-p-8.ts";
import { injectReplacementExport, isExportToEliminate, selectLocalKind } from "./parser-p-9.ts";
import { lowerClass } from "./parser-p-10.ts";
import { findLabelSymbol, wrapIdentifierNamespace } from "./parser-p-11.ts";
import {
  CLAUSE_ITEM_DEFAULT_ALIAS,
  ClauseItem,
  DeclaredSymbol,
  LocRef,
  NoOptionalChain,
  StmtOrExprKind,
  emptyArenaStr,
} from "./ast-nodes.ts";
import { ScopeKind } from "./ast-scope.ts";
import { NO_STMTS } from "./tables.ts";

const BYTES_DEFAULT = bytesOf("default");
const BYTES_THEN = bytesOf("then");

export function sExportDefault(p: P, stmts: Stmt[], stmt: Stmt, data: SExportDefault): Stmt {
  let markForReplace: boolean = false;
  const { isControlFlowDead: origDead, inDeletedExport: origInDeleted } = p;
  if (replaceableExportMapCount(p.options.features.replaceExports) > 0) {
    const entry = replaceableExportMapGetPtr(p.options.features.replaceExports, BYTES_DEFAULT);
    if (entry !== null) {
      p.isControlFlowDead = p.options.features.deadCodeElimination && !replaceableExportIsReplace(entry);
      p.inDeletedExport = p.isControlFlowDead;
      markForReplace = true;
    }
  }
  const value = data.value;
  if (value.kind === StmtOrExprKind.Expr) {
    let expr: Expr = value.value;
    const wasAnonymousNamedExpr = expr.isAnonymousNamed();
    // Propagate `"default"` as the class name for anonymous decorated
    // class expressions so standard-decorator lowering sees it.
    const prevDecoratorClassName = p.decoratorClassName;
    if (wasAnonymousNamedExpr) {
      const data2 = expr.data;
      if (data2.kind === ExprTag.EClass && exprDataEClass(expr.data)!.shouldLowerStandardDecorators)
        p.decoratorClassName = CLAUSE_ITEM_DEFAULT_ALIAS;
    }
    // `--minify-syntax` drops an unused name. The value would then be named after the generated binding.
    const data3 = expr.data;
    const found = data3.kind === ExprTag.EFunction ? data3.value.func.name : data3.kind === ExprTag.EClass ? data3.value.className : null;
    const exprName = found !== null && !p.options.features.minifyIdentifiers ? found : null;
    expr = visitExpr(p, expr);
    data.value = { kind: StmtOrExprKind.Expr, value: expr };
    const data4 = expr.data;
    let func2: EFunction;
    let class_: Class;
    if (data4.kind === ExprTag.EFunction && ((func2 = data4.value), func2.func.name === null)) {
      func2.func.name = exprName;
    } else if (data4.kind === ExprTag.EClass && ((class_ = data4.value), class_.className === null)) {
      class_.className = exprName;
    }
    p.decoratorClassName = prevDecoratorClassName;
    if (p.isControlFlowDead) {
      p.isControlFlowDead = origDead;
      p.inDeletedExport = origInDeleted;
      if (markForReplace && !origDead) {
        const entry = replaceableExportMapGetPtr(p.options.features.replaceExports, BYTES_DEFAULT);
        if (entry !== null && !replaceableExportIsReplace(entry)) injectReplacementExport(p, stmts, NO_REF, -1, entry);
      }
      if (isSymbolRef(data.defaultName.ref)) recordDeclaredSymbol(p, data.defaultName.ref);
      return stmt;
    }
    // Optionally preserve the name
    expr = maybeKeepExprSymbolName(p, expr, CLAUSE_ITEM_DEFAULT_ALIAS, wasAnonymousNamedExpr);
    data.value = { kind: StmtOrExprKind.Expr, value: expr };
    // Discard type-only export default statements
    if (p.typescript) {
      const data5 = expr.data;
      if (data5.kind === ExprTag.EIdentifier) {
        const ident = data5.value;
        if (!isSliceRef(ident)) {
          const symbol = p.symbols[innerIndex(ident)];
          if (symbol.kind === SymbolKind.Unbound) {
            const originalName = symbol.originalName;
            const found3 = p.localTypeNames.get(originalName);
            if (found3 !== null && found3 === true) {
              // the name points to a type — don't try to declare
              // this symbol, drop the statement.
              data.defaultName = data.defaultName.withRef(NO_REF);
              p.isControlFlowDead = origDead;
              p.inDeletedExport = origInDeleted;
              if (markForReplace && !origDead) {
                const entry = replaceableExportMapGetPtr(p.options.features.replaceExports, BYTES_DEFAULT);
                if (entry !== null && !replaceableExportIsReplace(entry)) injectReplacementExport(p, stmts, NO_REF, -1, entry);
              }
              if (isSymbolRef(data.defaultName.ref)) recordDeclaredSymbol(p, data.defaultName.ref);
              return stmt;
            }
          }
        }
      }
    }
    if (!isSymbolRef(data.defaultName.ref)) data.defaultName = createDefaultName(p, expr.loc);
    // If there are lowered "using" declarations, change this into a "var"
    if (p.currentScope.parent === null && p.willWrapModuleInTryCatchForUsing) {
      let decls: Decl[] = [];
      decls.push(
        new Decl(new Binding(data.defaultName.loc, { kind: BindingTag.BIdentifier, value: new BIdentifier(data.defaultName.ref) }), expr),
      );
      stmts.push(
        new Stmt(stmt.loc, { kind: StmtTag.SLocal, value: new SLocal(localKindDefault(), fixedOf(decls), false, LocalOrigin.Normal) }),
      );
      const items = fixedOf<ClauseItem>([new ClauseItem(BYTES_DEFAULT, data.defaultName.loc, data.defaultName, emptyArenaStr())]);
      stmts.push(new Stmt(stmt.loc, { kind: StmtTag.SExportClause, value: new SExportClause(items, false) }));
    }
    if (markForReplace) {
      const entry: ReplaceableExport = replaceableExportMapGetPtr(p.options.features.replaceExports, BYTES_DEFAULT)!;
      if (entry.kind === ReplaceableExportKind.Replace) {
        const replaceExpr = entry.value;
        expr = replaceExpr;
        data.value = { kind: StmtOrExprKind.Expr, value: expr };
      } else {
        injectReplacementExport(p, stmts, NO_REF, -1, entry);
        p.isControlFlowDead = origDead;
        p.inDeletedExport = origInDeleted;
        if (isSymbolRef(data.defaultName.ref)) recordDeclaredSymbol(p, data.defaultName.ref);
        return stmt;
      }
    }
  } else {
    const s2 = value.value;
    const s2Loc = s2.loc;
    const s2Data: StmtData = s2.data;
    const s2Copy = s2;
    if (s2Data.kind === StmtTag.SFunction) {
      let funcRef: SFunction = s2Data.value;
      const func = funcRef;
      let name: Bytes;
      const funcLoc = func.func.name;
      if (funcLoc !== null) {
        name = loadNameFromRef(p, funcLoc.ref);
      } else {
        func.func.name = data.defaultName;
        name = CLAUSE_ITEM_DEFAULT_ALIAS;
      }
      const openParensLoc = func.func.openParensLoc;
      const old = func.func;
      func.func = visitFunc(p, old, openParensLoc, false);
      if (p.isControlFlowDead) {
        p.isControlFlowDead = origDead;
        p.inDeletedExport = origInDeleted;
        if (markForReplace && !origDead) {
          const entry = replaceableExportMapGetPtr(p.options.features.replaceExports, BYTES_DEFAULT);
          if (entry !== null && !replaceableExportIsReplace(entry)) injectReplacementExport(p, stmts, NO_REF, -1, entry);
        }
        if (isSymbolRef(data.defaultName.ref)) recordDeclaredSymbol(p, data.defaultName.ref);
        return stmt;
      }
      if (!isSymbolRef(data.defaultName.ref)) data.defaultName = createDefaultName(p, stmt.loc);
      // Capture the original function name before any `mem::take` below resets
      // `func.func` to its default; the name is needed for the
      // react_fast_refresh temp-var emission that follows.
      const funcName = func.func.name;
      if (markForReplace) {
        const entry: ReplaceableExport = replaceableExportMapGetPtr(p.options.features.replaceExports, BYTES_DEFAULT)!;
        if (entry.kind === ReplaceableExportKind.Replace) {
          const replaceExpr = entry.value;
          data.value = { kind: StmtOrExprKind.Expr, value: replaceExpr };
        } else {
          injectReplacementExport(p, stmts, NO_REF, -1, entry);
          p.isControlFlowDead = origDead;
          p.inDeletedExport = origInDeleted;
          if (isSymbolRef(data.defaultName.ref)) recordDeclaredSymbol(p, data.defaultName.ref);
          return stmt;
        }
      }
      stmts.push(stmt);
      p.isControlFlowDead = origDead;
      p.inDeletedExport = origInDeleted;
      if (isSymbolRef(data.defaultName.ref)) recordDeclaredSymbol(p, data.defaultName.ref);
      return stmt;
    }
    if (s2Data.kind === StmtTag.SClass) {
      let classRef: SClass = s2Data.value;
      const class_ = classRef;
      visitClass(p, s2Loc, class_.class_, data.defaultName.ref, false);
      if (p.isControlFlowDead) {
        p.isControlFlowDead = origDead;
        p.inDeletedExport = origInDeleted;
        if (markForReplace && !origDead) {
          const entry = replaceableExportMapGetPtr(p.options.features.replaceExports, BYTES_DEFAULT);
          if (entry !== null && !replaceableExportIsReplace(entry)) injectReplacementExport(p, stmts, NO_REF, -1, entry);
        }
        if (isSymbolRef(data.defaultName.ref)) recordDeclaredSymbol(p, data.defaultName.ref);
        return stmt;
      }
      if (markForReplace) {
        const entry: ReplaceableExport = replaceableExportMapGetPtr(p.options.features.replaceExports, BYTES_DEFAULT)!;
        if (entry.kind === ReplaceableExportKind.Replace) {
          const replaceExpr = entry.value;
          data.value = { kind: StmtOrExprKind.Expr, value: replaceExpr };
        } else {
          injectReplacementExport(p, stmts, NO_REF, -1, entry);
          p.isControlFlowDead = origDead;
          p.inDeletedExport = origInDeleted;
          if (isSymbolRef(data.defaultName.ref)) recordDeclaredSymbol(p, data.defaultName.ref);
          return stmt;
        }
      }
      if (!isSymbolRef(data.defaultName.ref)) data.defaultName = createDefaultName(p, stmt.loc);
      // We only inject a name into classes when decorator lowering
      // needs one: legacy TS decorators (`has_decorators`) or
      // standard decorator lowering, which also covers classes with
      // only auto-accessor fields and no decorators.
      if (class_.class_.hasDecorators || class_.class_.shouldLowerStandardDecorators)
        if (class_.class_.className === null || isEmptyRef(class_.class_.className!.ref)) class_.class_.className = data.defaultName;
      // Lower the class (handles both TS legacy and standard decorators).
      // Standard decorator lowering may produce prefix statements
      // (variable declarations) before the class statement.
      const classStmts = lowerClass(p, { kind: StmtOrExprKind.Stmt, value: s2Copy });
      // Find the s_class statement in the returned list
      let classStmtIdx: usize = 0;
      for (let idx = 0; idx < classStmts.length; idx++) {
        const cs = classStmts[idx];
        const data2 = cs.data;
        if (data2.kind === StmtTag.SClass) {
          classStmtIdx = idx;
          break;
        }
      }
      // Emit any prefix statements before the export default
      append(stmts, fixedOf(classStmts, 0, classStmtIdx));
      data.value = { kind: StmtOrExprKind.Stmt, value: classStmts[classStmtIdx] };
      stmts.push(stmt);
      // Emit any suffix statements after the export default
      if (classStmtIdx + 1 < classStmts.length) append(stmts, fixedOf(classStmts, classStmtIdx + 1));
      p.isControlFlowDead = origDead;
      p.inDeletedExport = origInDeleted;
      if (isSymbolRef(data.defaultName.ref)) recordDeclaredSymbol(p, data.defaultName.ref);
      return stmt;
    }
  }
  stmts.push(stmt);
  p.isControlFlowDead = origDead;
  p.inDeletedExport = origInDeleted;
  if (isSymbolRef(data.defaultName.ref)) recordDeclaredSymbol(p, data.defaultName.ref);
  return stmt;
}

export function sFunction(p: P, stmts: Stmt[], stmt: Stmt, data: SFunction): Stmt {
  // We mark it as dead, but the value may not actually be dead
  // We just want to be sure to not increment the usage counts for anything in the function
  const markAsDead =
    p.options.features.deadCodeElimination &&
    (data.func.flags & (1 << FnFlag.IsExport)) !== 0 &&
    replaceableExportMapCount(p.options.features.replaceExports) > 0 &&
    p.enclosingNamespaceArgRef === null &&
    isExportToEliminate(p, data.func.name!.ref);
  const { isControlFlowDead: originalIsDead, inDeletedExport: originalInDeleted } = p;
  if (markAsDead) {
    p.isControlFlowDead = true;
    p.inDeletedExport = true;
  }
  // Unconditionally point p.react_refresh.hook_ctx_storage at this stack-local
  // before visit_func and restore it afterwards. Field is `Option<NonNull<_>>`
  // (Copy), so save/set/restore are trivial; no `'a` constraint to fight.
  const openParensLoc = data.func.openParensLoc;
  const thisExprCountBefore = p.thisExprCount;
  const old = data.func;
  data.func = visitFunc(p, old, openParensLoc, false);
  p.inDeletedExport = originalInDeleted;
  const nameRef = data.func.name!.ref;
  if (p.thisExprCount === thisExprCountBefore) p.symbols[innerIndex(nameRef)].setCallIgnoresThis(true);
  const nameSymbol = p.symbols[innerIndex(nameRef)];
  const originalName = nameSymbol.originalName;
  const removeOverwritten = nameSymbol.removeOverwrittenFunctionDeclaration();
  // Handle exporting this function from a namespace
  if ((data.func.flags & (1 << FnFlag.IsExport)) !== 0 && p.enclosingNamespaceArgRef !== null) {
    data.func.flags &= ~(1 << FnFlag.IsExport);
    const enclosingNamespaceArgRef = p.enclosingNamespaceArgRef!;
    stmts.push(stmt);
    const funcName = data.func.name!;
    stmts.push(
      Stmt.assign(
        newExprEDot(
          p,
          new EDot(
            Expr.initIdentifier(enclosingNamespaceArgRef, stmt.loc),
            originalName,
            funcName.loc,
            NoOptionalChain.None,
            false,
            CallUnwrap.Never,
            false,
          ),
          stmt.loc,
        ),
        Expr.initIdentifier(funcName.ref, funcName.loc),
      ),
    );
  } else if (!markAsDead) {
    if (removeOverwritten) {
      // restore on early return.
      if (markAsDead) p.isControlFlowDead = originalIsDead;
      return stmt;
    }
    stmts.push(stmt);
  } else if (markAsDead) {
    const replacement = replaceableExportMapGetPtr(p.options.features.replaceExports, originalName);
    if (replacement !== null) injectReplacementExport(p, stmts, nameRef, data.func.name!.loc, replacement);
  }
  if (markAsDead) p.isControlFlowDead = originalIsDead;
  return stmt;
}

export function sClass(p: P, stmts: Stmt[], stmt: Stmt, data: SClass): Stmt {
  const markAsDead =
    p.options.features.deadCodeElimination &&
    data.isExport &&
    replaceableExportMapCount(p.options.features.replaceExports) > 0 &&
    p.enclosingNamespaceArgRef === null &&
    isExportToEliminate(p, data.class_.className!.ref);
  const { isControlFlowDead: originalIsDead, inDeletedExport: originalInDeleted } = p;
  if (markAsDead) {
    p.isControlFlowDead = true;
    p.inDeletedExport = true;
  }
  visitClass(p, stmt.loc, data.class_, NO_REF, false);
  p.inDeletedExport = originalInDeleted;
  // Remove the export flag inside a namespace
  const wasExportInsideNamespace = data.isExport && p.enclosingNamespaceArgRef !== null;
  if (wasExportInsideNamespace) data.isExport = false;
  // Lower class field syntax for browsers that don't support it
  const lowered = lowerClass(p, { kind: StmtOrExprKind.Stmt, value: stmt });
  if (!markAsDead || wasExportInsideNamespace) {
    // Lower class field syntax for browsers that don't support it
    append(stmts, lowered);
  } else {
    const ref = data.class_.className!.ref;
    const name = loadNameFromRef(p, ref);
    const replacement = replaceableExportMapGetPtr(p.options.features.replaceExports, name);
    if (replacement !== null)
      if (injectReplacementExport(p, stmts, ref, data.class_.className!.loc, replacement)) p.isControlFlowDead = originalIsDead;
  }
  // Handle exporting this class from a namespace
  if (wasExportInsideNamespace) {
    const className = data.class_.className!;
    const classNameRef = className.ref;
    const originalName = p.symbols[innerIndex(classNameRef)].originalName;
    stmts.push(
      Stmt.assign(
        newExprEDot(
          p,
          new EDot(
            Expr.initIdentifier(p.enclosingNamespaceArgRef!, stmt.loc),
            originalName,
            className.loc,
            NoOptionalChain.None,
            false,
            CallUnwrap.Never,
            false,
          ),
          stmt.loc,
        ),
        Expr.initIdentifier(classNameRef, className.loc),
      ),
    );
  }
  if (markAsDead) p.isControlFlowDead = originalIsDead;
  return stmt;
}

export function sLocal(p: P, stmts: Stmt[], stmt: Stmt, data: SLocal, wasAfterAfterConstLocalPrefix: boolean): Stmt {
  // Local statements do not end the const local prefix
  curScope(p).isAfterConstLocalPrefix = wasAfterAfterConstLocalPrefix;
  // visit_decls returns the surviving decl count; truncate `data.decls.len` to it.
  let newLen: usize;
  if (!data.isExport || p.options.features.replaceExports.size <= 0) {
    newLen = visitDecls(false, p, data.decls, data.kind, data.isExport);
  } else {
    if (p.enclosingNamespaceArgRef === null) {
      for (const decl of data.decls) {
        const data2 = decl.binding.data;
        if (data2.kind === BindingTag.BIdentifier) {
          const id = data2.value;
          const entry = replaceableExportMapGetPtr(p.options.features.replaceExports, loadNameFromRef(p, id.ref));
          if (entry !== null && replaceableExportInjectsDefault(entry)) {
            const entry2: ReplaceableExport = entry;
            injectReplacementExport(p, stmts, NO_REF, decl.binding.loc, entry2);
          }
        }
      }
    }
    newLen = visitDecls(true, p, data.decls, data.kind, data.isExport);
  }
  // Drop the whole statement when every decl was
  // eliminated; otherwise we'd emit an empty `var;`/`let;`/`const;`.
  if (data.decls.length > 0 && newLen === 0) return stmt;
  data.decls = shortened(data.decls, newLen);
  // Handle being exported inside a namespace
  if (data.isExport && p.enclosingNamespaceArgRef !== null) {
    for (const d of data.decls) {
      const val = d.value;
      if (val !== null) {
        recordUsage(p, p.enclosingNamespaceArgRef!);
        const lhs = Binding.toExprP(d.binding, p, wrapIdentifierNamespace);
        stmts.push(new Stmt(stmt.loc, { kind: StmtTag.SExpr, value: new SExpr(Expr.assign(lhs, val), false) }));
      }
    }
    return stmt;
  }
  // Optimization: Avoid unnecessary "using" machinery by changing ones
  // initialized to "null" or "undefined" into a normal variable. Note that
  // "await using" still needs the "await", so we can't do it for those.
  if (p.options.features.minifySyntax && data.kind === LocalKind.KUsing) {
    data.kind = LocalKind.KLet;
    for (const d of data.decls) {
      const val = d.value;
      if (val !== null) {
        const data2 = val.data;
        if (data2.kind !== ExprTag.ENull) {
          const data3 = val.data;
          if (data3.kind !== ExprTag.EUndefined) {
            data.kind = LocalKind.KUsing;
            break;
          }
        }
      }
    }
  }
  // We must relocate vars in order to safely handle removing if/else depending on NODE_ENV.
  // Edgecase:
  //  `export var` is skipped because it's unnecessary. That *should* be a noop, but it loses the `is_export` flag if we're in HMR.
  const kind: LocalKind = selectLocalKind(p, data.kind);
  if (kind === LocalKind.KVar && !data.isExport) {
    const relocated = maybeRelocateVarsToTopLevel(p, data.decls, RelocateVarsMode.Normal);
    if (relocated.ok) {
      const newStmt = relocated.stmt;
      if (newStmt !== null) stmts.push(newStmt);
      return stmt;
    }
  }
  data.kind = kind;
  stmts.push(stmt);
  return stmt;
}

export function sBreak(p: P, stmts: Stmt[], stmt: Stmt, data: SBreak): Stmt {
  const label = data.label;
  if (label !== null) {
    let label2: LocRef = label;
    const name = loadNameFromRef(p, label2.ref);
    const res = findLabelSymbol(p, label2.loc, name);
    if (res.found) {
      label2 = label2.withRef(res.ref);
      data.label = label2;
    } else {
      data.label = null;
    }
  } else if (!p.fnOrArrowDataVisit.isInsideLoop && !p.fnOrArrowDataVisit.isInsideSwitch) {
    const r = rangeOfIdentifier503(p.source, stmt.loc);
    p.log.error(p.source, r, 'Cannot use "break" here');
  }
  stmts.push(stmt);
  return stmt;
}

export function sContinue(p: P, stmts: Stmt[], stmt: Stmt, data: SContinue): Stmt {
  const label = data.label;
  if (label !== null) {
    let label2: LocRef = label;
    const name = loadNameFromRef(p, label2.ref);
    const res = findLabelSymbol(p, label2.loc, name);
    label2 = label2.withRef(res.ref);
    data.label = label2;
    if (res.found && !res.isLoop) {
      const r = rangeOfIdentifier503(p.source, stmt.loc);
      p.log.error(p.source, r, `Cannot "continue" to label ${display(name)}`);
    }
  } else if (!p.fnOrArrowDataVisit.isInsideLoop) {
    const r = rangeOfIdentifier503(p.source, stmt.loc);
    p.log.error(p.source, r, 'Cannot use "continue" here');
  }
  stmts.push(stmt);
  return stmt;
}

export function sLabel(p: P, stmts: Stmt[], stmt: Stmt, data: SLabel): Stmt {
  pushScopeForVisitPass(p, ScopeKind.Label, stmt.loc);
  const name = loadNameFromRef(p, data.name.ref);
  if (isStrictModeReservedWord(name))
    markFeatureUnderKeptDirective(p, StrictModeFeature.ReservedWord, rangeOfIdentifier503(p.source, data.name.loc), name);
  const ref = newSymbol(p, SymbolKind.Label, name);
  data.name = data.name.withRef(ref);
  curScope(p).labelRef = ref;
  const data2 = data.stmt.data;
  if (
    data2.kind === StmtTag.SFor ||
    data2.kind === StmtTag.SForIn ||
    data2.kind === StmtTag.SForOf ||
    data2.kind === StmtTag.SWhile ||
    data2.kind === StmtTag.SDoWhile
  )
    curScope(p).labelStmtIsLoop = true;
  data.stmt = visitSingleStmt(p, data.stmt, StmtsKind.None);
  popScope(p);
  stmts.push(stmt);
  return stmt;
}

export function sExpr(p: P, stmts: Stmt[], stmt: Stmt, data: SExpr): Stmt {
  const shouldTrimPrimitive = p.options.features.deadCodeElimination && p.options.features.minifySyntax && data.value.isPrimitiveLiteral();
  p.stmtExprValue = data.value.data;
  const isTopLevel = p.currentScope === p.moduleScope && !p.isInsideSingleStmtBody;
  if (shouldUnwrapCommonJsToEsm(p)) if (isTopLevel) p.commonjsNamedExportsNeedsConversion = 0xffffffff;
  const thisExprCountBefore = p.thisExprCount;
  data.value = visitExpr(p, data.value);
  // `import(x);` / `await import(x);` / `[await] import(x).catch(..);` /
  // `require(x);` / `await require(x);` as a statement: the namespace is
  // never looked at (an awaited `require()` result only has its `then`
  // read), so the importee is loaded for its side effects only.
  if (p.options.bundle) {
    const bareStatementNamespace2 = bareStatementNamespace(data.value.data);
    if (bareStatementNamespace2.kind === BareStatementNamespaceKind.Import) {
      const ns = bareStatementNamespace2.value;
      noteTrackedNamespaceUse(p, ns);
    } else if (bareStatementNamespace2.kind === BareStatementNamespaceKind.Require) {
      const { a: req, b: awaited } = bareStatementNamespace2;
      const ns2 = requireNamespaceRef(p, req);
      if (ns2 !== null && awaited) {
        const result = p.importItemsForNamespace.get(keyOfRef(ns2))!.set(BYTES_THEN, new LocRef(stmt.loc, NO_REF));
      }
    }
  }
  if (shouldTrimPrimitive && data.value.isPrimitiveLiteral()) {
    p.stmtExprValue = { kind: ExprTag.EMissing };
    return stmt;
  }
  // simplify unused
  const simplified = sideEffectsSimplifyUnusedExpr(p, data.value);
  if (simplified === null) {
    p.stmtExprValue = { kind: ExprTag.EMissing };
    return stmt;
  }
  data.value = simplified;
  if (shouldUnwrapCommonJsToEsm(p)) {
    if (isTopLevel) {
      const data2 = data.value.data;
      if (data2.kind === ExprTag.EBinary) {
        const toConvert = p.commonjsNamedExportsNeedsConversion;
        if (toConvert !== 0xffffffff) {
          p.commonjsNamedExportsNeedsConversion = 0xffffffff;
          convert: {
            const data3 = data.value.data;
            if (data3.kind !== ExprTag.EBinary) break convert;
            let binRef: EBinary = data3.value;
            const bin = binRef;
            if (bin.op === OpCode.BinAssign) {
              const data4 = bin.left.data;
              if (data4.kind === ExprTag.ECommonjsExportIdentifier) {
                // last entry's value — `keys()` borrows the map; wrap as
                // `StoreStr` so the borrow is detached before re-borrowing
                // `commonjs_named_exports` mutably below.
                const key = p.commonjsNamedExports.keys[toConvert];
                const data5 = bin.right.data;
                const declValue: CommonJSExportValue =
                  (data5.kind === ExprTag.EArrow || data5.kind === ExprTag.EFunction) && p.thisExprCount === thisExprCountBefore
                    ? { kind: CommonJSExportValueKind.FunctionIgnoringThis }
                    : data5.kind === ExprTag.EIdentifier
                      ? { kind: CommonJSExportValueKind.Identifier, value: data5.value }
                      : { kind: CommonJSExportValueKind.Other };
                const last = p.commonjsNamedExports.values[toConvert];
                if (!last.needsDecl) break convert;
                last.needsDecl = false;
                last.declValue = declValue;
                const lastLoc = last.locRef.loc;
                let decls: Decl[] = [];
                let ref: SymbolRef;
                const data6 = bin.left.data;
                if (data6.kind === ExprTag.ECommonjsExportIdentifier) {
                  const id = data6.value;
                  ref = id;
                } else {
                  unreachable();
                }
                decls.push(new Decl(new Binding(bin.left.loc, { kind: BindingTag.BIdentifier, value: new BIdentifier(ref) }), bin.right));
                // we have to ensure these are known to be top-level
                p.declaredSymbols.append(new DeclaredSymbol(ref, true));
                p.esmExportKeyword = p.esmExportKeyword.withLoc(stmt.loc);
                p.esmExportKeyword = p.esmExportKeyword.withLen(5);
                p.hadCommonjsNamedExportsThisVisit = true;
                const clauseItems = fixedOf<ClauseItem>([new ClauseItem(key, bin.left.loc, new LocRef(lastLoc, ref), emptyArenaStr())]);
                const local = new Stmt(stmt.loc, {
                  kind: StmtTag.SLocal,
                  value: new SLocal(LocalKind.KVar, fixedOf(decls), false, LocalOrigin.CommonJsExport),
                });
                const export_ = new Stmt(stmt.loc, { kind: StmtTag.SExportClause, value: new SExportClause(clauseItems, true) });
                append(stmts, [local, export_]);
                p.stmtExprValue = { kind: ExprTag.EMissing };
                return stmt;
              }
            }
          }
        } else if (p.commonjsReplacementStmts.length > 0) {
          // `commonjs_replacement_stmts` is `StmtNodeList = StoreSlice<Stmt>`
          // here, so copy then clear.
          const repl = p.commonjsReplacementStmts;
          if (stmts.length === 0) {
            const items: Stmt[] = [];
            for (const x of repl) items.push(x);
            refill(stmts, items);
          } else {
            append(stmts, repl);
          }
          p.commonjsReplacementStmts = NO_STMTS;
          p.stmtExprValue = { kind: ExprTag.EMissing };
          return stmt;
        }
      }
    }
  }
  stmts.push(stmt);
  p.stmtExprValue = { kind: ExprTag.EMissing };
  return stmt;
}

export function sThrow(p: P, stmts: Stmt[], stmt: Stmt, data: SThrow): Stmt {
  data.value = visitExpr(p, data.value);
  stmts.push(stmt);
  return stmt;
}
