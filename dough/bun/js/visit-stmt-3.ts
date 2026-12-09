import { fixedOf } from "dough";
import { NOTHING } from "../rust/bytes.ts";
import { Ref, append, unreachable } from "../rust/core.ts";
import { BytesMap } from "../rust/maps.ts";
import { innerIndex, isValidRef, keyOfRef } from "./base/ref.ts";
import { isIdentifier } from "./base/text.ts";
import { Stmt, StmtTag } from "./ast-stmt.ts";
import {
  SideEffects,
  sideEffectsShouldKeepStmtInDeadControlFlow,
  sideEffectsSimplifyBoolean,
  sideEffectsSimplifyUnusedExpr,
} from "./scan-side-effects.ts";
import { sideEffectsToBoolean } from "./scan-side-effects-2.ts";
import { keepFrameForReturnedCall } from "./lower-hoist-test-mocks.ts";
import {
  LocalKind,
  LocalOrigin,
  SBlock,
  SDoWhile,
  SEnum,
  SExpr,
  SFor,
  SForIn,
  SForOf,
  SIf,
  SLocal,
  SNamespace,
  SReturn,
  SSwitch,
  STry,
  SWhile,
  SWith,
  localKindIsUsing,
} from "./ast-s.ts";
import { maybeRelocateVarsToTopLevel } from "./parser-fold.ts";
import { Binding, BindingTag } from "./ast-binding.ts";
import { Decl } from "./ast-g.ts";
import { SOURCE_RANGE_NONE, SourceRange } from "./ast.ts";
import { CallUnwrap, EDot, EIndex, ENew } from "./ast-e.ts";
import { EString } from "./ast-e-2.ts";
import { Expr, ExprTag, PrimitiveType } from "./ast-expr.ts";
import { curScope, listToStmts, stmtsToList } from "./visit-stmt.ts";
import { BIdentifier } from "./ast-b.ts";
import { RelocateVarsMode, statementCaresAboutScope } from "./parser-parser.ts";
import { PrependTempRefsOpts, StmtsKind, StrictModeFeature } from "./parser-parser-2.ts";
import { visitExpr } from "./visit-expr.ts";
import { TSMemberDataKind, TSNamespaceMember } from "./ast-ts.ts";
import { recordDeclaredSymbol, visitForLoopInit, visitStmtsAndPrependTempRefs } from "./parser-visit.ts";
import { visitBinding, visitLoopBody, visitSingleStmt } from "./parser-visit-2.ts";
import { visitStmts } from "./parser-visit-3.ts";
import { P } from "./parser-p.ts";
import {
  ignoreNamespaceLocalTestUse,
  newExprEBoolean,
  newExprEDot,
  newExprEIndex,
  newExprENumber,
  newExprEString,
  newExprEUndefined,
} from "./parser-p-3.ts";
import { recordUsage } from "./parser-p-4.ts";
import { pushScopeForVisitPass } from "./parser-p-6.ts";
import { markFeatureUnderKeptDirective } from "./parser-p-7.ts";
import { popScope } from "./parser-p-8.ts";
import { exprCanBeRemovedIfUnused, shouldRemoveDeadStatements } from "./parser-p-9.ts";
import {
  appendIfBodyPreservingScope,
  generateClosureForTypeScriptNamespaceOrEnum,
  markExportedDeclsInsideNamespace,
} from "./parser-p-10.ts";
import { generateTempRef, shouldLowerUsingDeclarations } from "./parser-p-11.ts";
import { LowerUsingDeclarationsContext } from "./parser-p-12.ts";
import { NoOptionalChain } from "./ast-nodes.ts";
import { ScopeKind } from "./ast-scope.ts";

export function sReturn(p: P, stmts: Stmt[], stmt: Stmt, data: SReturn): Stmt {
  // Forbid top-level return inside modules with ECMAScript-style exports
  if (p.fnOrArrowDataVisit.isOutsideFnOrArrow) {
    const where =
      p.esmExportKeyword.len > 0 ? p.esmExportKeyword : p.topLevelAwaitKeyword.len > 0 ? p.topLevelAwaitKeyword : SOURCE_RANGE_NONE;
    if (where.len > 0) p.log.error(p.source, where, "Top-level return cannot be used inside an ECMAScript module");
  }
  let val: Expr | null = data.value;
  if (val !== null) {
    val.anyInTailPosition((last: Expr): boolean => {
      const data2 = last.data;
      if (data2.kind === ExprTag.ENew) {
        let new_: ENew = data2.value;
        new_.isInTailPosition = true;
      }
      return false;
    });
    val = visitExpr(p, val);
    data.value = val;
    // "return undefined;" can safely just always be "return;"
    const v = data.value;
    if (v !== null) {
      const data2 = v.data;
      if (data2.kind === ExprTag.EUndefined) {
        // Returning undefined is implicit
        data.value = null;
      }
    }
  }
  let returned: Expr | null = data.value;
  if (returned !== null) {
    const it = new Ref<Expr>(returned);
    const keepFrameForReturnedCall2 = keepFrameForReturnedCall(p, it);
    returned = it.value;
    data.value = returned;
    if (keepFrameForReturnedCall2 !== null) stmts.push(keepFrameForReturnedCall2);
  }
  stmts.push(stmt);
  return stmt;
}

export function sBlock(p: P, stmts: Stmt[], stmt: Stmt, data: SBlock): Stmt {
  pushScopeForVisitPass(p, ScopeKind.Block, stmt.loc);
  // Pass the "is loop body" status on to the direct children of a block used
  // as a loop body. This is used to enable optimizations specific to the
  // topmost scope in a loop body block.
  let kind: StmtsKind;
  found: {
    if (p.loopBody.kind === stmt.data.kind) {
      const loopBody = p.loopBody;
      const data2 = stmt.data;
      if (loopBody.kind === StmtTag.SBlock && data2.kind === StmtTag.SBlock && loopBody.value === data2.value) {
        kind = StmtsKind.LoopBody;
        break found;
      }
    }
    kind = StmtsKind.None;
  }
  const stmts2 = stmtsToList(data.stmts);
  visitStmts(p, stmts2, kind);
  data.stmts = listToStmts(stmts2);
  popScope(p);
  if (p.options.features.minifySyntax) {
    // // trim empty statements
    const blockStmts = data.stmts;
    if (blockStmts.length === 0) {
      stmts.push(new Stmt(stmt.loc, Stmt.empty().data));
      return stmt;
    }
    if (blockStmts.length === 1 && !statementCaresAboutScope(blockStmts[0])) {
      // Unwrap blocks containing a single statement
      stmts.push(blockStmts[0]);
      return stmt;
    }
  }
  stmts.push(stmt);
  return stmt;
}

export function sWith(p: P, stmts: Stmt[], stmt: Stmt, data: SWith): Stmt {
  markFeatureUnderKeptDirective(p, StrictModeFeature.WithStatement, new SourceRange(stmt.loc, 4), NOTHING);
  data.value = visitExpr(p, data.value);
  pushScopeForVisitPass(p, ScopeKind.With, data.bodyLoc);
  // This can be many different kinds of statements.
  // example code:
  //
  //      with(this.document.defaultView || Object.create(null))
  //         with(this.document)
  //           with(this.form)
  //             with(this.element)
  //
  data.body = visitSingleStmt(p, data.body, StmtsKind.None);
  popScope(p);
  stmts.push(stmt);
  return stmt;
}

export function sWhile(p: P, stmts: Stmt[], stmt: Stmt, data: SWhile): Stmt {
  data.test = visitExpr(p, data.test);
  data.body = visitLoopBody(p, data.body);
  data.test = sideEffectsSimplifyBoolean(p, data.test);
  const result = sideEffectsToBoolean(p, data.test.data);
  if (result !== null) {
    if (result.sideEffects === SideEffects.NoSideEffects) {
      data.test = newExprEBoolean(p, result.value, data.test.loc);
      // TypeScript does not treat `while (!0)` as an infinite loop.
      const features = p.options.features;
      if (result.value && features.minifySyntax && features.isLibrary) {
        const infiniteLoop = new SFor(null, null, null, data.body);
        stmts.push(new Stmt(stmt.loc, { kind: StmtTag.SFor, value: infiniteLoop }));
        return stmt;
      }
    }
  }
  stmts.push(stmt);
  return stmt;
}

export function sDoWhile(p: P, stmts: Stmt[], stmt: Stmt, data: SDoWhile): Stmt {
  data.body = visitLoopBody(p, data.body);
  data.test = visitExpr(p, data.test);
  data.test = sideEffectsSimplifyBoolean(p, data.test);
  stmts.push(stmt);
  return stmt;
}

export function sIf(p: P, stmts: Stmt[], stmt: Stmt, data: SIf): Stmt {
  const prevInBranch = p.inBranchCondition;
  p.inBranchCondition = true;
  data.test = visitExpr(p, data.test);
  p.inBranchCondition = prevInBranch;
  ignoreNamespaceLocalTestUse(p, data.test);
  if (p.options.features.minifySyntax) data.test = sideEffectsSimplifyBoolean(p, data.test);
  const effects = sideEffectsToBoolean(p, data.test.data);
  if (effects !== null && !effects.value) {
    const old = p.isControlFlowDead;
    p.isControlFlowDead = true;
    data.yes = visitSingleStmt(p, data.yes, StmtsKind.None);
    p.isControlFlowDead = old;
  } else {
    data.yes = visitSingleStmt(p, data.yes, StmtsKind.None);
  }
  // The "else" clause is optional
  const no = data.no;
  if (no !== null) {
    if (effects !== null && effects.value) {
      const old = p.isControlFlowDead;
      p.isControlFlowDead = true;
      data.no = visitSingleStmt(p, no, StmtsKind.None);
      p.isControlFlowDead = old;
    } else {
      data.no = visitSingleStmt(p, no, StmtsKind.None);
    }
    // Trim an "else" clause whose body was emptied by dead-code
    // elimination. This avoids emitting `else {}` for e.g.
    // `if (true) { A } else { B }` where B was pruned. Gated on
    // the union of DCE and minify_syntax so the pre-existing
    // `deadCodeElimination: false, minify: { syntax: true }`
    // configuration (which already dropped the `else {}`)
    // doesn't regress to `else ;`.
    if (p.options.features.deadCodeElimination || p.options.features.minifySyntax) {
      const no2 = data.no;
      if (no2 !== null) {
        const data2 = no2.data;
        const noIsEmpty = data2.kind === StmtTag.SEmpty || (data2.kind === StmtTag.SBlock && data2.value.stmts.length === 0);
        if (noIsEmpty) data.no = null;
      }
    }
  }
  if (shouldRemoveDeadStatements(p)) {
    if (effects !== null) {
      if (effects.value) {
        if (data.no === null || !sideEffectsShouldKeepStmtInDeadControlFlow(data.no!)) {
          if (effects.sideEffects === SideEffects.CouldHaveSideEffects) {
            const test = sideEffectsSimplifyUnusedExpr(p, data.test);
            if (test !== null) stmts.push(new Stmt(test.loc, { kind: StmtTag.SExpr, value: new SExpr(test, false) }));
          }
          appendIfBodyPreservingScope(p, stmts, data.yes);
          return stmt;
        }
      } else if (!sideEffectsShouldKeepStmtInDeadControlFlow(data.yes)) {
        if (effects.sideEffects === SideEffects.CouldHaveSideEffects) {
          const test = sideEffectsSimplifyUnusedExpr(p, data.test);
          if (test !== null) stmts.push(new Stmt(test.loc, { kind: StmtTag.SExpr, value: new SExpr(test, false) }));
        }
        if (data.no === null) return stmt;
        appendIfBodyPreservingScope(p, stmts, data.no!);
        return stmt;
      }
    }
    const canRemoveTest = exprCanBeRemovedIfUnused(p, data.test);
    const data2 = data.yes.data;
    if (data2.kind === StmtTag.SExpr) {
      const yesExpr = data2.value;
      if (yesExpr.value.isMissing()) {
        const no2 = data.no;
        if (no2 !== null) {
          if (no2.isMissingExpr() && canRemoveTest) return stmt;
        } else if (canRemoveTest) {
          return stmt;
        }
      }
    } else if (data2.kind === StmtTag.SEmpty) {
      const no2 = data.no;
      if (no2 !== null) {
        if (no2.isMissingExpr() && canRemoveTest) return stmt;
      } else if (canRemoveTest) {
        return stmt;
      }
    } else if (data2.kind === StmtTag.SBlock && data2.value.stmts.length === 0) {
      if (data.no === null && canRemoveTest) return stmt;
    }
  }
  // `if (a);` is TS1313.
  if (p.options.features.isLibrary) {
    const data2 = data.yes.data;
    if (data2.kind === StmtTag.SEmpty) data.yes = new Stmt(data.yes.loc, { kind: StmtTag.SBlock, value: SBlock.initial() });
  }
  stmts.push(stmt);
  return stmt;
}

export function sFor(p: P, stmts: Stmt[], stmt: Stmt, data: SFor): Stmt {
  pushScopeForVisitPass(p, ScopeKind.Block, stmt.loc);
  const initst = data.init;
  if (initst !== null) data.init = visitForLoopInit(p, initst, false);
  const test = data.test;
  if (test !== null) {
    let test2: Expr = test;
    test2 = visitExpr(p, test2);
    data.test = sideEffectsSimplifyBoolean(p, test2);
    const result = sideEffectsToBoolean(p, data.test!.data);
    if (result !== null) if (result.value && result.sideEffects === SideEffects.NoSideEffects) data.test = null;
  }
  let update: Expr | null = data.update;
  if (update !== null) {
    update = visitExpr(p, update);
    data.update = update;
  }
  data.body = visitLoopBody(p, data.body);
  const forInit = data.init;
  if (forInit !== null) {
    const data2 = forInit.data;
    if (data2.kind === StmtTag.SLocal) {
      const local = data2.value;
      if (local.kind === LocalKind.KVar) {
        const relocate = maybeRelocateVarsToTopLevel(p, local.decls, RelocateVarsMode.Normal);
        const relocated = relocate.stmt;
        if (relocated !== null) data.init = relocated;
      }
    }
  }
  popScope(p);
  stmts.push(stmt);
  return stmt;
}

export function sForIn(p: P, stmts: Stmt[], stmt: Stmt, data: SForIn): Stmt {
  pushScopeForVisitPass(p, ScopeKind.Block, stmt.loc);
  visitForLoopInit(p, data.init, true);
  data.value = visitExpr(p, data.value);
  data.body = visitLoopBody(p, data.body);
  // Check for a variable initializer
  const data2 = data.init.data;
  if (data2.kind === StmtTag.SLocal) {
    let localRef: SLocal = data2.value;
    const local = localRef;
    if (local.kind === LocalKind.KVar) {
      // Lower for-in variable initializers in case the output is used in strict mode
      if (local.decls.length === 1) {
        const decl = local.decls[0];
        const data3 = decl.binding.data;
        if (data3.kind === BindingTag.BIdentifier) {
          const bId = data3.value;
          const val = decl.value;
          if (val !== null) {
            const idRef = bId.ref;
            stmts.push(Stmt.assign(Expr.initIdentifier(idRef, decl.binding.loc), val));
            decl.value = null;
          }
        }
      }
      const relocate = maybeRelocateVarsToTopLevel(p, local.decls, RelocateVarsMode.ForInOrForOf);
      const relocatedStmt = relocate.stmt;
      if (relocatedStmt !== null) data.init = relocatedStmt;
    }
  }
  popScope(p);
  stmts.push(stmt);
  return stmt;
}

export function sForOf(p: P, stmts: Stmt[], stmt: Stmt, data: SForOf): Stmt {
  pushScopeForVisitPass(p, ScopeKind.Block, stmt.loc);
  visitForLoopInit(p, data.init, true);
  data.value = visitExpr(p, data.value);
  data.body = visitLoopBody(p, data.body);
  const data2 = data.init.data;
  if (data2.kind === StmtTag.SLocal) {
    const data3 = data.init.data;
    if (data3.kind === StmtTag.SLocal) {
      const local = data3.value;
      if (local.kind === LocalKind.KVar) {
        const relocate = maybeRelocateVarsToTopLevel(p, local.decls, RelocateVarsMode.ForInOrForOf);
        const relocatedStmt = relocate.stmt;
        if (relocatedStmt !== null) data.init = relocatedStmt;
      }
    }
    // Handle "for (using x of y)" and "for (await using x of y)"
    const data4 = data.init.data;
    if (data4.kind === StmtTag.SLocal) {
      let init2Ref: SLocal = data4.value;
      const init2 = init2Ref;
      if (localKindIsUsing(init2.kind) && p.options.features.lowerUsing) {
        // fn lowerUsingDeclarationInForOf()
        const loc = data.init.loc;
        const binding = init2.decls[0].binding;
        // `StoreRef<B::Identifier>` is `Copy` + `Deref`/`DerefMut` over the
        // arena node, so hoisting it to a local lets every read/write below
        // go through the safe accessor instead of a raw `as_ptr()` deref.
        let id: BIdentifier;
        const data5 = binding.data;
        if (data5.kind === BindingTag.BIdentifier) {
          const b = data5.value;
          id = b;
        } else {
          unreachable();
        }
        const idOriginalName = p.symbols[innerIndex(id.ref)].originalName;
        const tempRef = generateTempRef(p, idOriginalName);
        let firstDecls: Decl[] = [];
        firstDecls.push(
          new Decl(new Binding(loc, { kind: BindingTag.BIdentifier, value: new BIdentifier(id.ref) }), Expr.initIdentifier(tempRef, loc)),
        );
        const first = new Stmt(loc, {
          kind: StmtTag.SLocal,
          value: new SLocal(init2.kind, fixedOf(firstDecls), false, LocalOrigin.Normal),
        });
        const data6 = data.body.data;
        const length = data6.kind === StmtTag.SBlock ? data6.value.stmts.length : 1;
        const statements: Stmt[] = [];
        statements.push(first);
        const data7 = data.body.data;
        if (data7.kind === StmtTag.SBlock) {
          const b3 = data7.value;
          append(statements, b3.stmts);
        } else {
          statements.push(data.body);
        }
        const ctx = LowerUsingDeclarationsContext.init(p);
        const stmtsSlice = fixedOf(statements);
        ctx.scanStmts(p, stmtsSlice);
        const visitedStmts = ctx.finalize(p, stmtsSlice, p.willWrapModuleInTryCatchForUsing && p.currentScope.parent === null);
        const data8 = data.body.data;
        if (data8.kind === StmtTag.SBlock) {
          let b4: SBlock = data8.value;
          b4.stmts = listToStmts(visitedStmts);
        } else {
          data.body = new Stmt(loc, { kind: StmtTag.SBlock, value: new SBlock(listToStmts(visitedStmts), -1) });
        }
        id.ref = tempRef;
        init2.kind = LocalKind.KConst;
      }
    }
  }
  popScope(p);
  stmts.push(stmt);
  return stmt;
}

export function sTry(p: P, stmts: Stmt[], stmt: Stmt, data: STry): Stmt {
  pushScopeForVisitPass(p, ScopeKind.Block, stmt.loc);
  const stmts2 = stmtsToList(data.body);
  p.fnOrArrowDataVisit.tryBodyCount++;
  visitStmts(p, stmts2, StmtsKind.None);
  p.fnOrArrowDataVisit.tryBodyCount--;
  data.body = listToStmts(stmts2);
  popScope(p);
  const catch_ = data.catch_;
  if (catch_ !== null) {
    pushScopeForVisitPass(p, ScopeKind.CatchBinding, catch_.loc);
    const catchBinding = catch_.binding;
    if (catchBinding !== null) visitBinding(p, catchBinding, null);
    const stmts3 = stmtsToList(catch_.body);
    pushScopeForVisitPass(p, ScopeKind.Block, catch_.bodyLoc);
    p.fnOrArrowDataVisit.tryBodyCount++;
    visitStmts(p, stmts3, StmtsKind.None);
    p.fnOrArrowDataVisit.tryBodyCount--;
    popScope(p);
    catch_.body = listToStmts(stmts3);
    popScope(p);
  }
  const finally_ = data.finally_;
  if (finally_ !== null) {
    pushScopeForVisitPass(p, ScopeKind.Block, finally_.loc);
    const stmts3 = stmtsToList(finally_.stmts);
    visitStmts(p, stmts3, StmtsKind.None);
    finally_.stmts = listToStmts(stmts3);
    popScope(p);
  }
  stmts.push(stmt);
  return stmt;
}

export function sSwitch(p: P, stmts: Stmt[], stmt: Stmt, data: SSwitch): Stmt {
  data.test = visitExpr(p, data.test);
  let loweredUsing: boolean = false;
  pushScopeForVisitPass(p, ScopeKind.Block, data.bodyLoc);
  const oldIsInsideSwitch = p.fnOrArrowDataVisit.isInsideSwitch;
  p.fnOrArrowDataVisit.isInsideSwitch = true;
  const cases = data.cases;
  for (let i = 0; i < cases.length; i++) {
    let val: Expr | null = cases[i].value;
    if (val !== null) {
      val = visitExpr(p, val);
      cases[i].value = val;
    }
    const stmts2 = stmtsToList(cases[i].body);
    visitStmts(p, stmts2, StmtsKind.SwitchStmt);
    cases[i].body = listToStmts(stmts2);
  }
  p.fnOrArrowDataVisit.isInsideSwitch = oldIsInsideSwitch;
  for (let i = 0; i < cases.length; i++) {
    if (shouldLowerUsingDeclarations(p, cases[i].body)) {
      loweredUsing = true;
      break;
    }
  }
  if (loweredUsing) {
    const ctx = LowerUsingDeclarationsContext.init(p);
    for (let i = 0; i < cases.length; i++) ctx.scanStmts(p, cases[i].body);
    const switchStmt = fixedOf<Stmt>([stmt]);
    append(stmts, ctx.finalize(p, switchStmt, false));
  }
  popScope(p);
  if (!loweredUsing) stmts.push(stmt);
  return stmt;
}

export function sEnum(p: P, stmts: Stmt[], stmt: Stmt, data: SEnum, wasAfterAfterConstLocalPrefix: boolean): Stmt {
  // Do not end the const local prefix after TypeScript enums. We process
  // them first within their scope so that they are inlined into all code in
  // that scope. We don't want that to cause the const local prefix to end.
  curScope(p).isAfterConstLocalPrefix = wasAfterAfterConstLocalPrefix;
  // Track cross-module enum constants during bundling. This
  // part of the code is different from esbuilt in that we are
  // only storing a list of enum indexes. At the time of
  // referencing, `esbuild` builds a separate hash map of hash
  // maps. We are avoiding that to reduce memory usage, since
  // enum inlining already uses alot of hash maps.
  if (p.currentScope === p.moduleScope && p.options.bundle) p.topLevelEnums.push(data.name.ref);
  recordDeclaredSymbol(p, data.name.ref);
  pushScopeForVisitPass(p, ScopeKind.Entry, stmt.loc);
  recordDeclaredSymbol(p, data.arg);
  // Scan ahead for any variables inside this namespace. This must be done
  // ahead of time before visiting any statements inside the namespace
  // because we may end up visiting the uses before the declarations.
  // We need to convert the uses into property accesses on the namespace.
  const values = data.values;
  for (const value of values) if (isValidRef(value.ref)) p.isExportedInsideNamespace.set(keyOfRef(value.ref), data.arg);
  // Values without initializers are initialized to one more than the
  // previous value if the previous value is numeric. Otherwise values
  // without initializers are initialized to undefined.
  let nextNumericValue: number | null = 0;
  const valueExprs: Expr[] = [];
  let allValuesArePure: boolean = true;
  // ts_namespace is set for the enum scope (push_scope_for_visit_pass populated it
  // during the parse pass); exported_members is an arena-backed `StoreRef`.
  let exportedMembers: BytesMap<TSNamespaceMember> = curScope(p).tsNamespace!.exportedMembers;
  // We normally don't fold numeric constants because they might increase code
  // size, but it's important to fold numeric constants inside enums since
  // that's what the TypeScript compiler does.
  const oldShouldFoldTypescriptConstantExpressions = p.shouldFoldTypescriptConstantExpressions;
  p.shouldFoldTypescriptConstantExpressions = true;
  // Create an assignment for each enum value
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    const name = value.name;
    let hasStringValue: boolean = false;
    const enumValue = value.value;
    if (enumValue !== null) {
      nextNumericValue = null;
      let visited: Expr = enumValue;
      visited = visitExpr(p, visited);
      // "See through" any wrapped comments
      const data2 = visited.data;
      const underlyingValue = data2.kind === ExprTag.EInlinedEnum ? data2.value.value : visited;
      value.value = underlyingValue;
      const data3 = underlyingValue.data;
      if (data3.kind === ExprTag.ENumber) {
        const num = data3.value;
        const at = exportedMembers.indexOf(name);
        if (at < 0) unreachable();
        exportedMembers.values[at] = exportedMembers.values[at].withData({ kind: TSMemberDataKind.EnumNumber, value: num });
        p.refToTsNamespaceMember.set(keyOfRef(value.ref), { kind: TSMemberDataKind.EnumNumber, value: num });
        nextNumericValue = num + 1;
      } else if (data3.kind === ExprTag.EString) {
        let str: EString = data3.value;
        hasStringValue = true;
        // Inlined uses share this node's rope and folds append to ropes in place: store it flat.
        str.resolveRopeIfNeeded();
        const at = exportedMembers.indexOf(name);
        if (at < 0) unreachable();
        exportedMembers.values[at] = exportedMembers.values[at].withData({ kind: TSMemberDataKind.EnumString, value: str });
        p.refToTsNamespaceMember.set(keyOfRef(value.ref), { kind: TSMemberDataKind.EnumString, value: str });
      } else {
        if (visited.knownPrimitive() === PrimitiveType.String) hasStringValue = true;
        if (!exprCanBeRemovedIfUnused(p, visited)) allValuesArePure = false;
      }
    } else if (nextNumericValue !== null) {
      const num: number = nextNumericValue;
      value.value = newExprENumber(p, num, value.loc);
      nextNumericValue = num + 1;
      const at = exportedMembers.indexOf(name);
      if (at < 0) unreachable();
      exportedMembers.values[at] = exportedMembers.values[at].withData({ kind: TSMemberDataKind.EnumNumber, value: num });
      p.refToTsNamespaceMember.set(keyOfRef(value.ref), { kind: TSMemberDataKind.EnumNumber, value: num });
    } else {
      value.value = newExprEUndefined(p, value.loc);
    }
    const isAssignTarget = p.options.features.minifySyntax && isIdentifier(name);
    const nameAsEString = !isAssignTarget || !hasStringValue ? newExprEString(p, value.nameAsEString(), value.loc) : null;
    const assignTarget = isAssignTarget
      ? Expr.assign(
          newExprEDot(
            p,
            new EDot(Expr.initIdentifier(data.arg, value.loc), name, value.loc, NoOptionalChain.None, false, CallUnwrap.Never, false),
            value.loc,
          ),
          value.value!,
        )
      : Expr.assign(
          newExprEIndex(p, new EIndex(nameAsEString!, Expr.initIdentifier(data.arg, value.loc), NoOptionalChain.None, false), value.loc),
          value.value!,
        );
    recordUsage(p, data.arg);
    // String-valued enums do not form a two-way map
    if (hasStringValue) {
      valueExprs.push(assignTarget);
    } else {
      // "Enum[assignTarget] = 'Name'"
      valueExprs.push(
        Expr.assign(
          newExprEIndex(p, new EIndex(assignTarget, Expr.initIdentifier(data.arg, value.loc), NoOptionalChain.None, false), value.loc),
          nameAsEString!,
        ),
      );
      recordUsage(p, data.arg);
    }
  }
  popScope(p);
  p.shouldFoldTypescriptConstantExpressions = oldShouldFoldTypescriptConstantExpressions;
  const valueStmts: Stmt[] = [];
  // Generate statements from expressions
  for (const expr of valueExprs) valueStmts.push(new Stmt(expr.loc, { kind: StmtTag.SExpr, value: new SExpr(expr, false) }));
  generateClosureForTypeScriptNamespaceOrEnum(
    p,
    stmts,
    stmt.loc,
    data.isExport,
    data.name.loc,
    data.name.ref,
    data.arg,
    fixedOf(valueStmts),
    allValuesArePure,
  );
  return stmt;
}

export function sNamespace(p: P, stmts: Stmt[], stmt: Stmt, data: SNamespace): Stmt {
  recordDeclaredSymbol(p, data.name.ref);
  // Scan ahead for any variables inside this namespace. This must be done
  // ahead of time before visiting any statements inside the namespace
  // because we may end up visiting the uses before the declarations.
  // We need to convert the uses into property accesses on the namespace.
  const childStmts = data.stmts;
  for (const childStmt of childStmts) {
    const data2 = childStmt.data;
    if (data2.kind === StmtTag.SLocal) {
      const local = data2.value;
      if (local.isExport) markExportedDeclsInsideNamespace(p, data.arg, local.decls);
    }
  }
  const prependTempRefs = new PrependTempRefsOpts(StmtsKind.FnBody);
  const prependList = stmtsToList(data.stmts);
  const oldEnclosingNamespaceArgRef = p.enclosingNamespaceArgRef;
  p.enclosingNamespaceArgRef = data.arg;
  pushScopeForVisitPass(p, ScopeKind.Entry, stmt.loc);
  recordDeclaredSymbol(p, data.arg);
  visitStmtsAndPrependTempRefs(p, prependList, prependTempRefs);
  popScope(p);
  p.enclosingNamespaceArgRef = oldEnclosingNamespaceArgRef;
  generateClosureForTypeScriptNamespaceOrEnum(
    p,
    stmts,
    stmt.loc,
    data.isExport,
    data.name.loc,
    data.name.ref,
    data.arg,
    fixedOf(prependList),
    false,
  );
  return stmt;
}
