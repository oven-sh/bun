import { fixedOf } from "dough";
import { NOTHING, bytesOf, display, isText } from "../rust/bytes.ts";
import { Ref, USIZE_MAX } from "../rust/core.ts";
import { NO_REF, innerIndex, keyOfRef } from "./base/ref.ts";
import { saturatedUSIZE } from "./base/text.ts";
import { Sym, SymbolKind } from "./ast-symbol.ts";
import { findSymbol } from "./scan-symbols.ts";
import { OpCode, opCodeUnaryAssignTarget } from "./ast-op.ts";
import {
  SideEffects,
  sideEffectsSimplifyBoolean,
  sideEffectsSimplifyUnusedExpr,
  sideEffectsToNumber,
  sideEffectsTypeof,
} from "./scan-side-effects.ts";
import { sideEffectsToBoolean } from "./scan-side-effects-2.ts";
import { dropNamespaceOfLoweredCallee } from "./lower-hoist-test-mocks.ts";
import { maybeCommaSpreadError, maybeRewritePropertyAccess } from "./parser-fold.ts";
import { BinaryExpressionVisitor } from "./visit-binary.ts";
import { SourceRange } from "./ast.ts";
import { CallUnwrap, EArray, EDot, EIndex, EUnary, NoTomlDateTimeKind } from "./ast-e.ts";
import type { EImportMetaMain, EPrivateIdentifier } from "./ast-e.ts";
import { EIf, EString } from "./ast-e-2.ts";
import { Expr, ExprTag, exprDataEString } from "./ast-expr.ts";
import {
  exprDataAsEArray,
  exprDataAsENumber,
  exprDataAsEString,
  exprDataEArray,
  exprDataEBinary,
  exprDataEClass,
  exprDataEDot,
  exprDataEIdentifier,
  exprDataEIf,
  exprDataEIndex,
  exprDataEObject,
  exprDataEUnary,
} from "./ast-expr-2.ts";
import { rangeOfIdentifier503 } from "./parser-lexer-5.ts";
import { UsedAs, usedAsIsAssigned, usedAsIsAssignedOrDeleted } from "./parser-parser.ts";
import { StrictModeFeature, ThenCatchChain, usedAsFrom, usedAsLeadsToCall, usedAsOfItem } from "./parser-parser-2.ts";
import { floatToInt32 } from "./parser-parser-3.ts";
import { visitExpr, visitExprAs } from "./visit-expr.ts";
import { P } from "./parser-p.ts";
import {
  ignoreNamespaceLocalTestUse,
  loadNameFromRef,
  newExprEBoolean,
  newExprEDot,
  newExprEMissing,
  newExprENumber,
  newExprEString,
  newExprEUnary,
  newExprEUndefined,
  noteTrackedNamespaceUse,
} from "./parser-p-3.ts";
import { markFeatureUnderKeptDirective } from "./parser-p-7.ts";
import { maybeKeepExprSymbolName } from "./parser-p-8.ts";
import { exprCanBeRemovedIfUnused, ignoreUsageOfRuntimeRequire, recordImportPropertyUse } from "./parser-p-9.ts";
import { isDotDefineMatch, valueForDefine } from "./parser-p-10.ts";
import { LocRef, NoOptionalChain, OptionalChain } from "./ast-nodes.ts";

const BYTES_FUNCTION = bytesOf("function");

/** Visits the target of a call, or the tag of a template. */
export function visitCallee(p: P, callee: Expr, usedAs: UsedAs): Expr {
  callee = visitExprAs(p, callee, usedAs);
  if (p.options.features.injectJestGlobals) {
    const it = new Ref<Expr>(callee);
    const dropNamespaceOfLoweredCallee2 = dropNamespaceOfLoweredCallee(p.symbols, it);
    callee = it.value;
    if (dropNamespaceOfLoweredCallee2) {
      p.didApplyTestFeature = true;
      return callee;
    }
  }
  return callee;
}

export function eBinary(p: P, e: Expr): Expr {
  const expr = e;
  const e2 = exprDataEBinary(expr.data)!;
  // The handling of binary expressions is convoluted because we're using
  // iteration on the heap instead of recursion on the call stack to avoid
  // stack overflow for deeply-nested ASTs.
  //
  // `BinaryExpressionVisitor.e` is the `StoreRef<E::Binary>` arena
  // handle — `Copy` + safe `Deref`/`DerefMut`, so no raw-pointer detach
  // is needed here.
  let v: BinaryExpressionVisitor = new BinaryExpressionVisitor(e2, expr.loc, UsedAs.Value);
  // Everything uses a single stack to reduce allocation overhead. This stack
  // should almost always be very small, and almost all visits should reuse
  // existing memory without allocating anything.
  const stackBottom = p.binaryExpressionStack.length;
  // Assigned on every `break` arm of the loop below; the initial input
  // `expr` is never read directly.
  let current: Expr;
  // Iterate down into the AST along the left node of the binary operation.
  // Continue iterating until we encounter something that's not a binary node.
  for (;;) {
    const out = BinaryExpressionVisitor.checkAndPrepare(v, p);
    if (out !== null) {
      current = out;
      break;
    }
    // Grab the arguments to our nested "visit_expr_as" call for the left
    // node. We only care about deeply-nested left nodes because most binary
    // operators in JavaScript are left-associative and the problematic edge
    // cases we're trying to avoid crashing on have lots of left-associative
    // binary operators chained together without parentheses (e.g. "1+2+...").
    const left = v.e.left;
    const leftUsedAs: UsedAs = v.leftUsedAs;
    const leftBinary = exprDataEBinary(left.data);
    // Stop iterating if iteration doesn't apply to the left node. This checks
    // the assignment target because "visit_expr_as" has additional behavior
    // in that case that we don't want to miss (before the top-level "switch"
    // statement).
    if (leftBinary === null || usedAsIsAssigned(leftUsedAs)) {
      v.e.left = visitExprAs(p, v.e.left, leftUsedAs);
      current = BinaryExpressionVisitor.visitRightAndFinish(v, p);
      break;
    }
    // Note that we only append to the stack (and therefore allocate memory
    // on the heap) when there are nested binary expressions. A single binary
    // expression doesn't add anything to the stack.
    p.binaryExpressionStack.push(v);
    v = new BinaryExpressionVisitor(leftBinary!, left.loc, UsedAs.Value);
  }
  // Process all binary operations from the deepest-visited node back toward
  // our original top-level binary operation.
  while (p.binaryExpressionStack.length > stackBottom) {
    v = p.binaryExpressionStack.pop()!;
    v.e.left = current;
    current = BinaryExpressionVisitor.visitRightAndFinish(v, p);
  }
  return current;
}

export function eIndex(p: P, e: Expr, usedAs: UsedAs): Expr {
  const expr = e;
  let e2: EIndex = exprDataEIndex(expr.data)!;
  // "a['b']" => "a.b"
  if (p.options.features.minifySyntax && !p.options.features.isLibrary) {
    const s = exprDataEString(e2.index.data);
    if (s !== null) {
      let s2: EString = s;
      if (!s2.isUtf16 && s2.isIdentifier()) {
        const dot = newExprEDot(p, new EDot(e2.target, s2.data, e2.index.loc, e2.optionalChain, false, CallUnwrap.Never, false), expr.loc);
        e = dot;
        e = visitExprAs(p, e, usedAs);
        return e;
      }
    }
  }
  e2.target = visitExprAs(p, e2.target, usedAs === UsedAs.DeleteTarget ? UsedAs.Value : UsedAs.Object);
  const data = e2.index.data;
  if (data.kind === ExprTag.EPrivateIdentifier) {
    let private_: EPrivateIdentifier = data.value;
    const name = loadNameFromRef(p, private_);
    const result = findSymbol(p, e2.index.loc, name);
    private_ = result.ref;
    // Unlike regular identifiers, there are no unbound private identifiers
    const kind: SymbolKind = p.symbols[innerIndex(result.ref)].kind;
    if (!Sym.isKindPrivate(kind)) {
      const r = new SourceRange(e2.index.loc, name.length);
      p.log.error(p.source, r, `Private name "${display(name)}" must be declared in an enclosing class`);
    } else if (usedAsIsAssigned(usedAs) && (kind === SymbolKind.PrivateMethod || kind === SymbolKind.PrivateStaticMethod)) {
      const r = new SourceRange(e2.index.loc, name.length);
      p.log.warning(p.source, r, `Writing to read-only method "${display(name)}" will throw`);
    } else if (usedAsIsAssigned(usedAs) && (kind === SymbolKind.PrivateGet || kind === SymbolKind.PrivateStaticGet)) {
      const r = new SourceRange(e2.index.loc, name.length);
      p.log.warning(p.source, r, `Writing to getter-only property "${display(name)}" will throw`);
    } else if (usedAs !== UsedAs.AssignTarget && (kind === SymbolKind.PrivateSet || kind === SymbolKind.PrivateStaticSet)) {
      const r = new SourceRange(e2.index.loc, name.length);
      p.log.warning(p.source, r, `Reading from setter-only property "${display(name)}" will throw`);
    }
    e2.index = new Expr(e2.index.loc, { kind: ExprTag.EPrivateIdentifier, value: private_ });
  } else {
    e2.index = visitExpr(p, e2.index);
    const unwrapped = e2.index.unwrapInlined();
    const s = exprDataEString(unwrapped.data);
    if (s !== null) {
      let s2: EString = s;
      if (!s2.isUtf16) {
        // A folded `"a" + "b"` is a rope whose `data` is only "a".
        s2.resolveRopeIfNeeded();
        // "a['b' + '']" => "a.b"
        // "enum A { B = 'b' }; a[A.B]" => "a.b"
        if (p.options.features.minifySyntax && !p.options.features.isLibrary && s2.isIdentifier()) {
          const dot = newExprEDot(
            p,
            new EDot(e2.target, s2.data, unwrapped.loc, e2.optionalChain, false, CallUnwrap.Never, false),
            expr.loc,
          );
          // don't call visit_expr on `dot` because we've already visited `target` above!
          e = dot;
          return e;
        }
        // Handle property rewrites to ensure things
        // like .e_import_identifier tracking works
        // Reminder that this can only be done after
        // `target` is visited.
        if (e2.optionalChain === NoOptionalChain.None) {
          const rewrite = maybeRewritePropertyAccess(p, expr.loc, e2.target, s2.data, unwrapped.loc, usedAs);
          if (rewrite !== null) {
            e = rewrite;
            return e;
          }
          e2.isImportPropertyUse = recordImportPropertyUse(p, e2.target, s2.data, usedAs);
        }
      }
    }
  }
  const target = e2.target.unwrapInlined();
  const index = e2.index.unwrapInlined();
  // `[x][0] = v` writes into the temporary, not `x`.
  if (p.options.features.minifySyntax && !usedAsIsAssigned(usedAs)) {
    const number = exprDataAsENumber(index.data);
    if (number !== null) {
      if (number >= 0 && number < USIZE_MAX && number % 1 === 0) {
        const str = exprDataAsEString(target.data);
        if (str !== null) {
          if (!str.isUtf16) {
            const literal = str.data;
            const num = saturatedUSIZE(number);
            if (num < literal.length) {
              e = newExprEString(
                p,
                new EString(literal.subarray(num, num + 1), null, null, 0, false, false, NoTomlDateTimeKind.None),
                expr.loc,
              );
              return e;
            }
          }
        } else {
          const array = exprDataAsEArray(target.data);
          if (array !== null) {
            const int_ = saturatedUSIZE(number);
            // [x][0] -> x
            // ['a', 'b', 'c'][1] -> 'b'
            const inlined =
              array.items.length === 1 && int_ === 0
                ? array.items[0]
                : int_ < array.items.length && exprCanBeRemovedIfUnused(p, target)
                  ? array.items[int_]
                  : null;
            if (inlined !== null) {
              // ['a', , 'c'][1] -> undefined
              const data2 = inlined.data;
              if (data2.kind === ExprTag.EMissing) {
                e = newExprEUndefined(p, inlined.loc);
                return e;
              }
              if (inlined.canBeInlinedFromPropertyAccess()) {
                // "[obj.m][0]()" => "(0, obj.m)()"
                if (usedAs === UsedAs.CallTarget && inlined.hasValueForThisInCall()) {
                  e = newExprENumber(p, 0, expr.loc).joinWithComma(inlined);
                } else {
                  e = inlined;
                }
                return e;
              }
            }
          }
        }
      }
    }
  }
  // Create an error for assigning to an import namespace when bundling. Even
  // though this is a run-time error, we make it a compile-time error when
  // bundling because scope hoisting means these will no longer be run-time
  // errors.
  if (
    p.options.bundle &&
    usedAsIsAssignedOrDeleted(usedAs) &&
    e2.target.data.kind === ExprTag.EIdentifier &&
    p.symbols[innerIndex(exprDataEIdentifier(e2.target.data)!)].kind === SymbolKind.Import
  ) {
    const r = rangeOfIdentifier503(p.source, e2.target.loc);
    p.log.error(
      p.source,
      r,
      `Cannot assign to property on import "${display(p.symbols[innerIndex(exprDataEIdentifier(e2.target.data)!)].originalName)}"`,
    );
    return e;
  }
  return e;
}

export function eUnary(p: P, e: Expr): Expr {
  const expr = e;
  let e2: EUnary = exprDataEUnary(expr.data)!;
  if (e2.op === OpCode.UnTypeof) {
    const data = e2.value.data;
    const idBefore = data.kind === ExprTag.EIdentifier;
    e2.value = visitExpr(p, e2.value);
    const data2 = e2.value.data;
    const idAfter = data2.kind === ExprTag.EIdentifier;
    ignoreNamespaceLocalTestUse(p, e2.value);
    // The expression "typeof (0, x)" must not become "typeof x" if "x"
    // is unbound because that could suppress a ReferenceError from "x"
    if (!idBefore && idAfter && p.symbols[innerIndex(exprDataEIdentifier(e2.value.data)!)].kind === SymbolKind.Unbound)
      e2.value = new Expr(e2.value.loc, { kind: ExprTag.ENumber, value: 0 }).joinWithComma(e2.value);
    const data3 = e2.value.data;
    if (data3.kind === ExprTag.ERequireCallTarget) {
      ignoreUsageOfRuntimeRequire(p);
      e = newExprEString(p, new EString(BYTES_FUNCTION, null, null, 0, false, false, NoTomlDateTimeKind.None), expr.loc);
      return e;
    }
    const typeof_ = sideEffectsTypeof(e2.value.data);
    if (typeof_ !== null) {
      e = newExprEString(p, new EString(typeof_, null, null, 0, false, false, NoTomlDateTimeKind.None), expr.loc);
      return e;
    }
    return e;
  }
  if (e2.op === OpCode.UnDelete) {
    const data = e2.value.data;
    if (data.kind === ExprTag.EIdentifier)
      markFeatureUnderKeptDirective(p, StrictModeFeature.DeleteBareName, rangeOfIdentifier503(p.source, e2.value.loc), NOTHING);
    e2.value = visitExprAs(p, e2.value, UsedAs.DeleteTarget);
    return e;
  }
  const valueUsedAs: UsedAs = usedAsFrom(opCodeUnaryAssignTarget(e2.op));
  e2.value = visitExprAs(p, e2.value, valueUsedAs);
  // Post-process the unary expression
  switch (e2.op) {
    case OpCode.UnNot: {
      ignoreNamespaceLocalTestUse(p, e2.value);
      if (p.options.features.minifySyntax) e2.value = sideEffectsSimplifyBoolean(p, e2.value);
      const sideEffects = sideEffectsToBoolean(p, e2.value.data);
      if (sideEffects !== null) {
        if (sideEffects.sideEffects === SideEffects.NoSideEffects || exprCanBeRemovedIfUnused(p, e2.value)) {
          e = newExprEBoolean(p, !sideEffects.value, expr.loc);
          return e;
        }
      }
      if (p.options.features.minifySyntax) {
        const exp = e2.value.maybeSimplifyNot();
        if (exp !== null) {
          e = exp;
          return e;
        }
        const data = e2.value.data;
        if (data.kind === ExprTag.EImportMetaMain) {
          let m: EImportMetaMain = data.value;
          m = !m;
          e2.value = e2.value.withData({ kind: ExprTag.EImportMetaMain, value: m });
          e = e2.value;
          return e;
        }
      }
      break;
    }
    case OpCode.UnCpl:
      if (p.shouldFoldTypescriptConstantExpressions) {
        const value = sideEffectsToNumber(e2.value.data);
        if (value !== null) {
          e = newExprENumber(p, ~floatToInt32(value) | 0, expr.loc);
          return e;
        }
      }
      break;
    case OpCode.UnVoid:
      if (exprCanBeRemovedIfUnused(p, e2.value)) {
        e = newExprEUndefined(p, e2.value.loc);
        return e;
      }
      break;
    case OpCode.UnPos: {
      const num = sideEffectsToNumber(e2.value.data);
      if (num !== null) {
        e = newExprENumber(p, num, expr.loc);
        return e;
      }
      break;
    }
    case OpCode.UnNeg: {
      const num = sideEffectsToNumber(e2.value.data);
      if (num !== null) {
        e = newExprENumber(p, -num, expr.loc);
        return e;
      }
      break;
    }
    case OpCode.UnPreDec:
      break;
    case OpCode.UnPreInc:
      break;
    case OpCode.UnPostDec:
      break;
    case OpCode.UnPostInc:
      break;
  }
  if (!p.options.features.minifySyntax) return e;
  {
    const data = e2.value.data;
    if (data.kind === ExprTag.EBinary) {
      const comma = data.value;
      if (comma.op === OpCode.BinComma) {
        e = comma.left.joinWithComma(newExprEUnary(p, new EUnary(e2.op, comma.right, e2.flags), comma.right.loc));
        return e;
      }
      return e;
    }
    return e;
  }
  return e;
}

export function eDot(p: P, e: Expr, usedAs: UsedAs): Expr {
  const expr = e;
  let e2: EDot = exprDataEDot(expr.data)!;
  // `p.define: &'a Define` is `Copy`; hoist so the `dots.get` borrow is
  // tied to `'a`, not `&*p`, and `&mut self` helpers below can be called
  // while iterating without laundering.
  const defines = p.define;
  const parts = defines.dotsFor(e2.name);
  if (parts !== null) {
    for (const define of parts) {
      if (isDotDefineMatch(p, expr, define.parts)) {
        if (!usedAsIsAssigned(usedAs)) {
          // Substitute user-specified defines
          if (!define.data.valueless()) {
            e = valueForDefine(p, expr.loc, usedAs, define.data);
            return e;
          }
          if (define.data.methodCallMustBeReplacedWithUndefined() && usedAsLeadsToCall(usedAs))
            p.methodCallMustBeReplacedWithUndefined = true;
        }
        // Copy the side effect flags over in case this expression is unused
        if (define.data.canBeRemovedIfUnused()) e2.canBeRemovedIfUnused = true;
        if (define.data.callCanBeUnwrappedIfUnused() !== CallUnwrap.Never && !p.options.ignoreDceAnnotations)
          e2.callCanBeUnwrappedIfUnused = define.data.callCanBeUnwrappedIfUnused();
        break;
      }
    }
  }
  // Track ".then().catch()" chains
  if (usedAs === UsedAs.CallTarget) {
    const nextTarget = p.thenCatchChain.nextTarget;
    if (nextTarget.kind === ExprTag.EDot && e2 === nextTarget.value) {
      if (isText(e2.name, "catch")) {
        p.thenCatchChain = new ThenCatchChain(e2.target.data, false, true);
      } else if (isText(e2.name, "then")) {
        p.thenCatchChain = new ThenCatchChain(e2.target.data, false, p.thenCatchChain.hasCatch || p.thenCatchChain.hasMultipleArgs);
      } else if (isText(e2.name, "finally")) {
        p.thenCatchChain = new ThenCatchChain(e2.target.data, false, p.thenCatchChain.hasCatch);
      }
    }
  }
  e2.target = visitExprAs(
    p,
    e2.target,
    usedAs === UsedAs.DeleteTarget ? UsedAs.Value : usedAsLeadsToCall(usedAs) ? UsedAs.ObjectOfCallTarget : UsedAs.Object,
  );
  // 'require.resolve' -> .e_require_resolve_call_target
  const data = e2.target.data;
  if (data.kind === ExprTag.ERequireCallTarget && isText(e2.name, "resolve")) {
    // we do not need to call p.recordUsageOfRuntimeRequire(); because `require`
    // was not a call target. even if the call target is `require.resolve`, it should be set.
    e = new Expr(expr.loc, { kind: ExprTag.ERequireResolveCallTarget });
    return e;
  }
  // `ns?.foo` on an import()/require() namespace local reads `foo`.
  const found = e2.optionalChain;
  if (found !== NoOptionalChain.None && found === OptionalChain.Start) {
    const data2 = e2.target.data;
    if (
      data2.kind === ExprTag.EIdentifier &&
      p.dynamicImportNamespaceLocals.has(keyOfRef(data2.value)) &&
      !usedAsIsAssignedOrDeleted(usedAs)
    ) {
      const id = data2.value;
      const map = p.importItemsForNamespace.get(keyOfRef(id));
      if (map !== null) {
        const result = map.set(e2.name, new LocRef(e2.nameLoc, NO_REF));
        noteTrackedNamespaceUse(p, id);
      }
    }
  }
  if (e2.optionalChain === NoOptionalChain.None) {
    const expr2 = maybeRewritePropertyAccess(p, expr.loc, e2.target, e2.name, e2.nameLoc, usedAs);
    if (expr2 !== null) {
      e = expr2;
      return e;
    }
    e2.isImportPropertyUse = recordImportPropertyUse(p, e2.target, e2.name, usedAs);
    if (p.options.features.isMacroRuntime) return e;
    if (p.macroCallCount > 0) {
      const data3 = e2.target.data;
      if (data3.kind === ExprTag.EObject && exprDataEObject(e2.target.data)!.wasOriginallyMacro) {
        const obj = e2.target.get(e2.name);
        if (obj !== null) {
          e = obj;
          return e;
        }
        return e;
      }
    }
    return e;
  }
  return e;
}

export function eIf(p: P, e: Expr, usedAs: UsedAs): Expr {
  let e2: EIf = exprDataEIf(e.data)!;
  const prevInBranch = p.inBranchCondition;
  p.inBranchCondition = true;
  e2.test = visitExpr(p, e2.test);
  p.inBranchCondition = prevInBranch;
  ignoreNamespaceLocalTestUse(p, e2.test);
  e2.test = sideEffectsSimplifyBoolean(p, e2.test);
  const sideEffects = sideEffectsToBoolean(p, e2.test.data);
  if (sideEffects === null) {
    e2.yes = visitExpr(p, e2.yes);
    e2.no = visitExpr(p, e2.no);
    return e;
  }
  // Mark the control flow as dead if the branch is never taken
  if (sideEffects.value) {
    // "true ? live : dead"
    e2.yes = visitExpr(p, e2.yes);
    const old = p.isControlFlowDead;
    p.isControlFlowDead = true;
    e2.no = visitExpr(p, e2.no);
    p.isControlFlowDead = old;
    if (sideEffects.sideEffects === SideEffects.CouldHaveSideEffects) {
      const it2 = sideEffectsSimplifyUnusedExpr(p, e2.test);
      e = (it2 !== null ? it2 : newExprEMissing(p, e2.test.loc)).joinWithComma(e2.yes);
      return e;
    }
    // "(1 ? fn : 2)()" => "fn()"
    // "(1 ? this.fn : 2)" => "this.fn"
    // "(1 ? this.fn : 2)()" => "(0, this.fn)()"
    if (usedAs === UsedAs.CallTarget && e2.yes.hasValueForThisInCall()) {
      e = newExprENumber(p, 0, e2.test.loc).joinWithComma(e2.yes);
      return e;
    }
    e = e2.yes;
    return e;
  }
  // "false ? dead : live"
  const old = p.isControlFlowDead;
  p.isControlFlowDead = true;
  e2.yes = visitExpr(p, e2.yes);
  p.isControlFlowDead = old;
  e2.no = visitExpr(p, e2.no);
  // "(a, false) ? b : c" => "a, c"
  if (sideEffects.sideEffects === SideEffects.CouldHaveSideEffects) {
    const it2 = sideEffectsSimplifyUnusedExpr(p, e2.test);
    e = (it2 !== null ? it2 : newExprEMissing(p, e2.test.loc)).joinWithComma(e2.no);
    return e;
  }
  // "(1 ? fn : 2)()" => "fn()"
  // "(1 ? this.fn : 2)" => "this.fn"
  // "(1 ? this.fn : 2)()" => "(0, this.fn)()"
  if (usedAs === UsedAs.CallTarget && e2.no.hasValueForThisInCall()) {
    e = newExprENumber(p, 0, e2.test.loc).joinWithComma(e2.no);
    return e;
  }
  return e2.no;
}

export function eArray(p: P, e: Expr, usedAs: UsedAs): Expr {
  let e2: EArray = exprDataEArray(e.data)!;
  if (usedAsIsAssigned(usedAs)) maybeCommaSpreadError(p, e2.commaAfterSpread);
  const items = e2.items;
  let spreadItemCount: usize = 0;
  for (let i = 0; i < items.length; i++) {
    const data = items[i].data;
    switch (data.kind) {
      case ExprTag.EMissing:
        break;
      case ExprTag.ESpread: {
        const spread = data.value;
        spread.value = visitExprAs(p, spread.value, usedAsOfItem(usedAs));
        const data2 = spread.value.data;
        spreadItemCount += data2.kind === ExprTag.EArray ? data2.value.items.length : 0;
        break;
      }
      case ExprTag.EBinary: {
        const e22 = data.value;
        if (usedAsIsAssigned(usedAs) && e22.op === OpCode.BinAssign) {
          const wasAnonymousNamedExpr = e22.right.isAnonymousNamed();
          // Propagate name for anonymous decorated class expressions
          if (wasAnonymousNamedExpr) {
            const data2 = e22.right.data;
            if (
              data2.kind === ExprTag.EClass &&
              exprDataEClass(e22.right.data)!.shouldLowerStandardDecorators &&
              e22.left.data.kind === ExprTag.EIdentifier
            )
              p.decoratorClassName = loadNameFromRef(p, exprDataEIdentifier(e22.left.data)!);
          }
          e22.left = visitExprAs(p, e22.left, UsedAs.AssignTarget);
          e22.right = visitExpr(p, e22.right);
          p.decoratorClassName = null;
          if (e22.left.data.kind === ExprTag.EIdentifier) {
            const name = p.symbols[innerIndex(exprDataEIdentifier(e22.left.data)!)].originalName;
            e22.right = maybeKeepExprSymbolName(p, e22.right, name, wasAnonymousNamedExpr);
          }
        } else {
          items[i] = visitExprAs(p, items[i], usedAsOfItem(usedAs));
        }
        break;
      }
      default:
        items[i] = visitExprAs(p, items[i], usedAsOfItem(usedAs));
    }
  }
  // "[1, ...[2, 3], 4]" => "[1, 2, 3, 4]"
  if (p.options.features.minifySyntax && spreadItemCount > 0 && !usedAsIsAssigned(usedAs)) {
    const inlineSpreadOfArrayLiterals = e2.inlineSpreadOfArrayLiterals(spreadItemCount);
    e2.items = fixedOf(inlineSpreadOfArrayLiterals);
    return e;
  }
  return e;
}
