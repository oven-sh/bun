import { fixedOf } from "dough";
import { shortened, swapIn } from "../rust/rows.ts";
import { NO_REF, innerIndex, isEmptyRef } from "./base/ref.ts";
import { Stmt, StmtTag } from "./ast-stmt.ts";
import { lowerStandardDecoratorsExpr } from "./lower-decorators-2.ts";
import { Class, PropertyKind } from "./ast-g.ts";
import { FnFlag } from "./ast.ts";
import { EArrow, EFunction } from "./ast-e.ts";
import { Expr } from "./ast-expr.ts";
import { exprDataEArrow, exprDataEClass, exprDataEFunction } from "./ast-expr-2.ts";
import { VisitArgsOpts } from "./parser-parser.ts";
import { FnOrArrowDataVisit, PrependTempRefsOpts, StmtsKind } from "./parser-parser-2.ts";
import { visitArgs, visitFunc, visitStmtsAndPrependTempRefs } from "./parser-visit.ts";
import { visitClass } from "./parser-visit-2.ts";
import { P } from "./parser-p.ts";
import { pushScopeForVisitPass } from "./parser-p-6.ts";
import { popScope } from "./parser-p-8.ts";
import { keepExprSymbolName } from "./parser-p-9.ts";
import { ScopeKind } from "./ast-scope.ts";

export function eArrow(p: P, e: Expr): Expr {
  const expr = e;
  let e2: EArrow = exprDataEArrow(expr.data)!;
  if (p.isRevisitForSubstitution) return e;
  // The struct is `Copy`, so save/restore is a plain copy.
  const oldFnOrArrowData = p.fnOrArrowDataVisit.copy();
  p.fnOrArrowDataVisit = new FnOrArrowDataVisit(false, false, false, 0);
  pushScopeForVisitPass(p, ScopeKind.FunctionArgs, expr.loc);
  const dupe = e2.body.stmts;
  const argsMut = e2.args;
  visitArgs(p, argsMut, new VisitArgsOpts(dupe, e2.hasRestArg, true));
  pushScopeForVisitPass(p, ScopeKind.FunctionBody, e2.body.loc);
  // hook_ctx_storage is a raw NonNull so a stack local is fine; we manually
  // restore `prev` on every exit path below.
  const stmtsList: Stmt[] = [];
  for (const x of dupe) stmtsList.push(x);
  const tempOpts = new PrependTempRefsOpts(StmtsKind.FnBody);
  visitStmtsAndPrependTempRefs(p, stmtsList, tempOpts);
  popScope(p);
  popScope(p);
  p.fnOrArrowDataVisit = oldFnOrArrowData;
  // Restore before any further `p.*` call so the stack-local pointer
  // never escapes this frame.
  // Collapse a single-`return` body to a shorthand expression body when
  // minifying syntax while bundling: `(a) => { return a; }` becomes
  // `(a) => a`. The printer (see js_printer EArrow) emits the shorthand
  // when `prefer_expr` is set and the lone statement is a `return` with a
  // value. A bare `return;` (no value) keeps the block body.
  //
  // Gated on `bundle` like the `e_function` name-drop below: the runtime
  // transpiler forces `minify_syntax` on for `target.is_bun()`
  // (see bundler/options.rs), so without this guard the collapse would
  // also run for `bun run`/`bun test` and change an arrow's
  // `Function.prototype.toString()` output.
  if (p.options.features.minifySyntax && p.options.bundle && stmtsList.length === 1) {
    const data = stmtsList[0].data;
    if (data.kind === StmtTag.SReturn && data.value.value !== null) e2.preferExpr = true;
  }
  e2.body = e2.body.withStmts(fixedOf(stmtsList));
  return e;
}

export function eFunction(p: P, e: Expr): Expr {
  const expr = e;
  let e2: EFunction = exprDataEFunction(expr.data)!;
  if (p.isRevisitForSubstitution) return e;
  // A method cannot be wrapped in a call. Like react-refresh/babel, ignore its hook calls.
  const isMethod = (e2.func.flags & (1 << FnFlag.IsUniqueFormalParameters)) !== 0;
  // For function *expressions* the .function_args scope is pushed at the
  // `function` keyword loc, not at open_parens_loc. (s_function correctly
  // uses open_parens_loc.)
  const old = e2.func;
  e2.func = visitFunc(p, old, expr.loc, true);
  // Restore now so the stack-local pointer never escapes this frame.
  // Remove unused function names when minifying (only when bundling is enabled)
  // unless --keep-names is specified
  if (
    p.options.features.minifySyntax &&
    p.options.bundle &&
    !p.options.features.minifyKeepNames &&
    !p.currentScope.containsDirectEval &&
    e2.func.name !== null &&
    !isEmptyRef(e2.func.name!.ref) &&
    p.symbols[innerIndex(e2.func.name!.ref)].useCountEstimate === 0
  )
    e2.func.name = null;
  let finalExpr: Expr = expr;
  let replaced: boolean = false;
  const name = e2.func.name;
  if (name !== null) {
    finalExpr = keepExprSymbolName(p, finalExpr, p.symbols[innerIndex(name.ref)].originalName);
    replaced = true;
  }
  // Only write back through &mut when one of the wrapping branches fired; on the
  // common fall-through `final_expr` is the entry snapshot and the 24B store is dead.
  if (replaced) {
    e = finalExpr;
    return e;
  }
  return e;
}

export function eClass(p: P, e: Expr): Expr {
  const expr = e;
  let e2: Class = exprDataEClass(expr.data)!;
  if (p.isRevisitForSubstitution) return e;
  // Save name from assignment context before visiting (nested visits may overwrite it)
  const decoratorNameFromContext = p.decoratorClassName;
  p.decoratorClassName = null;
  visitClass(p, expr.loc, e2, NO_REF, true);
  // Lower standard decorators for class expressions
  if (e2.shouldLowerStandardDecorators) {
    e = lowerStandardDecoratorsExpr(p, expr, e2, decoratorNameFromContext);
    return e;
  }
  // Only `lower_class` removes decorated `declare` and `abstract` fields, and it only runs for
  // class statements. Remove them here because the printer can't print them.
  if (p.typescript && e2.hasDecorators) {
    const properties = e2.properties;
    let end: usize = 0;
    for (let i = 0; i < properties.length; i++) {
      if (properties[i].kind === PropertyKind.Declare || properties[i].kind === PropertyKind.Abstract) continue;
      swapIn(properties, end, i);
      end++;
    }
    e2.properties = shortened(e2.properties, end);
  }
  // Remove unused class names when minifying (only when bundling is enabled)
  // unless --keep-names is specified
  if (
    p.options.features.minifySyntax &&
    p.options.bundle &&
    !p.options.features.minifyKeepNames &&
    !p.currentScope.containsDirectEval &&
    e2.className !== null &&
    !isEmptyRef(e2.className!.ref) &&
    p.symbols[innerIndex(e2.className!.ref)].useCountEstimate === 0
  ) {
    e2.className = null;
    return e;
  }
  return e;
}
