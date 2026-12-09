import { fixedOf } from "dough";
import type { Bytes } from "../rust/bytes.ts";
import { append, unreachable } from "../rust/core.ts";
import { IntMap } from "../rust/maps.ts";
import { hasStack } from "./base/failure.ts";
import { isSymbolRef } from "./base/ref.ts";
import { Stmt, StmtTag } from "./ast-stmt.ts";
import { SClass, SReturn } from "./ast-s.ts";
import { Binding, BindingTag } from "./ast-binding.ts";
import {
  PrivateLoweredInfo,
  assignTo,
  drainCaptureTempDecls,
  rewritePrivateAccessesInBinding,
  rewritePrivateAccessesInClass,
  rewritePrivateAccessesInExpr,
  rewritePrivateAccessesInFn,
  useRef,
} from "./lower-decorators.ts";
import { exprStmt, lowerClassBody } from "./lower-decorators-3.ts";
import { Arg, Class, FnBody } from "./ast-g.ts";
import type { Loc } from "./ast.ts";
import { CallKind, CallUnwrap, EArrow, ECall } from "./ast-e.ts";
import { Expr } from "./ast-expr.ts";
import { BIdentifier } from "./ast-b.ts";
import { MetadataKind } from "./ast-ts.ts";
import { leadingDirectiveCount } from "./parser-visit-3.ts";
import { P, nearestStmtListMut, reportStackOverflow } from "./parser-p.ts";
import { newExprEArrow, newExprECall } from "./parser-p-3.ts";
import { NoOptionalChain } from "./ast-nodes.ts";
import { Scope, ScopeKind } from "./ast-scope.ts";
import { NO_EXPRS } from "./tables.ts";

/**
 * Declare receiver-capture temporaries created past `temps_before` at the
 * top of the function body they were created in (after its directive
 * prologue), so each invocation gets a fresh binding. A binding hoisted outside the function would be shared
 * across invocations, and `__privateGet(_obj = recv, _s, getter)` runs the
 * user getter between the write and the `.call(_obj)` read; re-entering
 * the same call site through that getter would clobber the shared temp.
 */
export function declareCaptureTempsInFnBody(p: P, stmts: Fixed<Stmt>, tempsBefore: usize, bodyLoc: Loc): Fixed<Stmt> {
  const declStmt = drainCaptureTempDecls(p, tempsBefore, bodyLoc);
  if (declStmt === null) return stmts;
  const oldStmts = stmts;
  const prologueLen = leadingDirectiveCount(oldStmts);
  const newStmts: Stmt[] = [];
  append(newStmts, fixedOf(oldStmts, 0, prologueLen));
  newStmts.push(declStmt);
  append(newStmts, fixedOf(oldStmts, prologueLen));
  return fixedOf(newStmts);
}

/**
 * The declaration in the head of `for (const { a = this.#x } of ...)`. An
 * assignment target there is not a read and stays as written.
 */
function rewritePrivateAccessesInLoopHead(p: P, init: Stmt, map: IntMap<PrivateLoweredInfo>): Stmt {
  const data = init.data;
  if (data.kind === StmtTag.SLocal) {
    const one = fixedOf<Stmt>([init]);
    rewritePrivateAccessesInStmts(p, one, map);
    init = one[0];
    return init;
  }
  return init;
}

export function rewritePrivateAccessesInStmts(p: P, stmts: Fixed<Stmt>, map: IntMap<PrivateLoweredInfo>): void {
  if (!hasStack() || p.reportedStackOverflow) {
    reportStackOverflow(p, stmts.length > 0 ? stmts[0].loc : -1);
    return;
  }
  for (let i = 0; i < stmts.length; i++) {
    const data = stmts[i].data;
    switch (data.kind) {
      case StmtTag.SExpr: {
        const data2 = data.value;
        data2.value = rewritePrivateAccessesInExpr(p, data2.value, map);
        break;
      }
      case StmtTag.SReturn: {
        const data2 = data.value;
        const value = data2.value;
        if (value !== null) {
          let v: Expr = value;
          v = rewritePrivateAccessesInExpr(p, v, map);
          data2.value = v;
        }
        break;
      }
      case StmtTag.SThrow: {
        const data2 = data.value;
        data2.value = rewritePrivateAccessesInExpr(p, data2.value, map);
        break;
      }
      case StmtTag.SLocal: {
        const data2 = data.value;
        for (let i2 = 0; i2 < data2.decls.length; i2++) {
          const decl = data2.decls[i2];
          rewritePrivateAccessesInBinding(p, decl.binding, map);
          const value = decl.value;
          if (value !== null) {
            let v: Expr = value;
            v = rewritePrivateAccessesInExpr(p, v, map);
            decl.value = v;
          }
        }
        break;
      }
      case StmtTag.SFunction: {
        const data2 = data.value;
        const args = data2.func.args;
        data2.func.body = rewritePrivateAccessesInFn(p, args, data2.func.body, map);
        break;
      }
      case StmtTag.SClass: {
        const data2 = data.value;
        rewritePrivateAccessesInClass(p, data2.class_, map);
        break;
      }
      case StmtTag.SIf: {
        const data2 = data.value;
        let t: Expr = data2.test;
        t = rewritePrivateAccessesInExpr(p, t, map);
        data2.test = t;
        let yes: Stmt = data2.yes;
        const one = fixedOf<Stmt>([yes]);
        rewritePrivateAccessesInStmts(p, one, map);
        yes = one[0];
        data2.yes = yes;
        const no = data2.no;
        if (no !== null) {
          let no2: Stmt = no;
          const one2 = fixedOf<Stmt>([no2]);
          rewritePrivateAccessesInStmts(p, one2, map);
          no2 = one2[0];
          data2.no = no2;
        }
        break;
      }
      case StmtTag.SBlock: {
        const data2 = data.value;
        const stmts2 = data2.stmts;
        rewritePrivateAccessesInStmts(p, stmts2, map);
        break;
      }
      case StmtTag.SFor: {
        const data2 = data.value;
        const init = data2.init;
        if (init !== null) {
          let fi: Stmt = init;
          const one = fixedOf<Stmt>([fi]);
          rewritePrivateAccessesInStmts(p, one, map);
          fi = one[0];
          data2.init = fi;
        }
        const test = data2.test;
        if (test !== null) {
          let t: Expr = test;
          t = rewritePrivateAccessesInExpr(p, t, map);
          data2.test = t;
        }
        const update = data2.update;
        if (update !== null) {
          let u: Expr = update;
          u = rewritePrivateAccessesInExpr(p, u, map);
          data2.update = u;
        }
        let body: Stmt = data2.body;
        const one = fixedOf<Stmt>([body]);
        rewritePrivateAccessesInStmts(p, one, map);
        body = one[0];
        data2.body = body;
        break;
      }
      case StmtTag.SForIn: {
        const data2 = data.value;
        let init: Stmt = data2.init;
        init = rewritePrivateAccessesInLoopHead(p, init, map);
        data2.init = init;
        let v: Expr = data2.value;
        v = rewritePrivateAccessesInExpr(p, v, map);
        data2.value = v;
        let body: Stmt = data2.body;
        const one = fixedOf<Stmt>([body]);
        rewritePrivateAccessesInStmts(p, one, map);
        body = one[0];
        data2.body = body;
        break;
      }
      case StmtTag.SForOf: {
        const data2 = data.value;
        let init: Stmt = data2.init;
        init = rewritePrivateAccessesInLoopHead(p, init, map);
        data2.init = init;
        let v: Expr = data2.value;
        v = rewritePrivateAccessesInExpr(p, v, map);
        data2.value = v;
        let body: Stmt = data2.body;
        const one = fixedOf<Stmt>([body]);
        rewritePrivateAccessesInStmts(p, one, map);
        body = one[0];
        data2.body = body;
        break;
      }
      case StmtTag.SWhile: {
        const data2 = data.value;
        let t: Expr = data2.test;
        t = rewritePrivateAccessesInExpr(p, t, map);
        data2.test = t;
        let body: Stmt = data2.body;
        const one = fixedOf<Stmt>([body]);
        rewritePrivateAccessesInStmts(p, one, map);
        body = one[0];
        data2.body = body;
        break;
      }
      case StmtTag.SDoWhile: {
        const data2 = data.value;
        let t: Expr = data2.test;
        t = rewritePrivateAccessesInExpr(p, t, map);
        data2.test = t;
        let body: Stmt = data2.body;
        const one = fixedOf<Stmt>([body]);
        rewritePrivateAccessesInStmts(p, one, map);
        body = one[0];
        data2.body = body;
        break;
      }
      case StmtTag.SSwitch: {
        const data2 = data.value;
        let t: Expr = data2.test;
        t = rewritePrivateAccessesInExpr(p, t, map);
        data2.test = t;
        const cases = data2.cases;
        for (let i2 = 0; i2 < cases.length; i2++) {
          const case_ = cases[i2];
          const value = case_.value;
          if (value !== null) {
            let v: Expr = value;
            v = rewritePrivateAccessesInExpr(p, v, map);
            case_.value = v;
          }
          const body = case_.body;
          rewritePrivateAccessesInStmts(p, body, map);
        }
        break;
      }
      case StmtTag.STry: {
        const data2 = data.value;
        const body = data2.body;
        rewritePrivateAccessesInStmts(p, body, map);
        const c = data2.catch_;
        if (c !== null) {
          const binding = c.binding;
          if (binding !== null) rewritePrivateAccessesInBinding(p, binding, map);
          const cb = c.body;
          rewritePrivateAccessesInStmts(p, cb, map);
        }
        const f = data2.finally_;
        if (f !== null) {
          const fb = f.stmts;
          rewritePrivateAccessesInStmts(p, fb, map);
        }
        break;
      }
      case StmtTag.SLabel: {
        const data2 = data.value;
        let s: Stmt = data2.stmt;
        const one = fixedOf<Stmt>([s]);
        rewritePrivateAccessesInStmts(p, one, map);
        s = one[0];
        data2.stmt = s;
        break;
      }
      case StmtTag.SWith: {
        const data2 = data.value;
        let v: Expr = data2.value;
        v = rewritePrivateAccessesInExpr(p, v, map);
        data2.value = v;
        let body: Stmt = data2.body;
        const one = fixedOf<Stmt>([body]);
        rewritePrivateAccessesInStmts(p, one, map);
        body = one[0];
        data2.body = body;
        break;
      }
    }
  }
}

export function lowerStandardDecoratorsStmt(p: P, stmt: Stmt, out: Stmt[]): void {
  let sClass: SClass;
  const data = stmt.data;
  if (data.kind === StmtTag.SClass) {
    const c = data.value;
    sClass = c;
  } else {
    unreachable();
  }
  const lowered = lowerClassBody(p, sClass.class_, stmt.loc, null);
  if (lowered.temps !== null) out.push(lowered.temps);
  if (lowered.innerBinding !== null) out.push(lowered.innerBinding);
  const decorators = lowered.classDecorators;
  if (decorators === null) {
    out.push(stmt);
    return;
  }
  const name = sClass.class_.className!;
  const decorated = useRef(p, decorators.decorated, name.loc);
  const rebind = assignTo(p, name.ref, decorated, name.loc);
  out.push(exprStmt(p, decorators.evaluate, stmt.loc));
  out.push(stmt);
  out.push(exprStmt(p, rebind, stmt.loc));
  out.push(exprStmt(p, decorators.runExtraInitializers, stmt.loc));
}

export function lowerStandardDecoratorsExpr(p: P, expr: Expr, class_: Class, nameFromContext: Bytes | null): Expr {
  const lowered = lowerClassBody(p, class_, expr.loc, nameFromContext);
  const hasOwnStmtList = !isParamDefaultOrFieldInitializer(p);
  const stmtList = nearestStmtListMut(p);
  if (stmtList !== null) {
    if (lowered.temps !== null) stmtList.push(lowered.temps);
    if (hasOwnStmtList) if (lowered.innerBinding !== null) stmtList.push(lowered.innerBinding);
  }
  const decorators = lowered.classDecorators;
  if (decorators === null) return expr;
  const decorated = useRef(p, decorators.decorated, expr.loc);
  const value = Expr.joinAllWithComma([decorators.evaluate, expr, decorators.runExtraInitializers, decorated]);
  if (hasOwnStmtList || !isSymbolRef(class_.innerClassRef)) return value;
  // `((_C) => value)()` gives each evaluation its own binding. Neither
  // position allows `await` or `yield`, which an arrow would break.
  const binding = new Binding(expr.loc, { kind: BindingTag.BIdentifier, value: new BIdentifier(class_.innerClassRef) });
  const args = fixedOf([new Arg(NO_EXPRS, binding, null, false, { kind: MetadataKind.MNone })]);
  const body = new Stmt(expr.loc, { kind: StmtTag.SReturn, value: new SReturn(value) });
  const target = newExprEArrow(p, new EArrow(args, new FnBody(expr.loc, fixedOf<Stmt>([body])), false, false, true, false), expr.loc);
  return newExprECall(p, new ECall(target, NO_EXPRS, NoOptionalChain.None, CallKind.AsPrinted, -1, CallUnwrap.Never, false), expr.loc);
}

/**
 * Both run once per call or instance, and the nearest statement list is
 * outside the function or class they belong to.
 */
function isParamDefaultOrFieldInitializer(p: P): boolean {
  let scope: Scope = p.currentScope;
  for (;;) {
    if (scope.kind === ScopeKind.FunctionArgs) return true;
    if (scope.kind === ScopeKind.ClassBody) return scope.forbidArguments;
    if (scope.kindStopsHoisting()) return false;
    scope = scope.parent!;
  }
}
