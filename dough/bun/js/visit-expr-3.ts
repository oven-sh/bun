import { bytesOf, display, isText } from "../rust/bytes.ts";
import { unreachable } from "../rust/core.ts";
import { ThrownFailure, attemptFailure } from "./base/failure.ts";
import { innerIndex, isSameRef, isValidRef, keyOfRef } from "./base/ref.ts";
import type { SymbolRef } from "./base/ref.ts";
import { callMacro } from "./by-hand.ts";
import { saturatedUSIZE } from "./base/text.ts";
import { knownGlobalMinifyGlobalConstructor } from "./ast-known-global.ts";
import { OpCode } from "./ast-op.ts";
import { visitImportInMockPath } from "./lower-hoist-test-mocks.ts";
import { maybeCommaSpreadError } from "./parser-fold.ts";
import { BindingTag } from "./ast-binding.ts";
import { PropertyKind } from "./ast-g.ts";
import { PropertyFlag } from "./ast.ts";
import type { Loc } from "./ast.ts";
import { CallKind, CallUnwrap, ECall, ENew, EObject, ESpecialKind, eIdentifierCallCanBeUnwrappedIfUnused } from "./ast-e.ts";
import { EImport } from "./ast-e-2.ts";
import { EXPR_EMPTY, Expr, ExprTag, exprDataEString } from "./ast-expr.ts";
import {
  exprDataEBinary,
  exprDataECall,
  exprDataEClass,
  exprDataEDot,
  exprDataEIdentifier,
  exprDataEImport,
  exprDataENew,
  exprDataEObject,
  exprDataESpecial,
} from "./ast-expr-2.ts";
import { exprDataIsStringValue } from "./ast-expr-3.ts";
import { rangeOfIdentifier503 } from "./parser-lexer-5.ts";
import { TransposeState, UsedAs, usedAsIsAssigned } from "./parser-parser.ts";
import { ThenCatchChain, usedAsIsInitializer, usedAsOfItem } from "./parser-parser-2.ts";
import { macroDeniedReason, visitExpr, visitExprAs } from "./visit-expr.ts";
import { visitCallee } from "./visit-expr-2.ts";
import { P } from "./parser-p.ts";
import {
  checkDynamicSpecifier,
  loadNameFromRef,
  maybeTransposeIfImport,
  maybeTransposeIfRequire,
  maybeTransposeIfRequireResolve,
  newExprEBoolean,
  newExprENull,
  newExprENumber,
  newExprEUndefined,
  noteDestructuredLocals,
  noteTrackedNamespaceUse,
  promiseAllImportItems,
  registerDynamicImportNamespaceLocal,
  trackPromiseAllDestructure,
  transposeRequireResolveKnownString,
  tryTrackDynamicImportDestructure,
} from "./parser-p-3.ts";
import { recordUsage, transposeRequire } from "./parser-p-4.ts";
import { maybeKeepExprSymbolName } from "./parser-p-8.ts";
import { exprCanBeRemovedIfUnused, ignoreUsage, recordUsageOfRuntimeRequire } from "./parser-p-9.ts";
import { handleImportMetaHotAcceptCall } from "./parser-p-11.ts";
import { NoOptionalChain } from "./ast-nodes.ts";
import { Scope } from "./ast-scope.ts";

const BYTES___PROTO__ = bytesOf("__proto__");

export function eObject(p: P, e: Expr, usedAs: UsedAs): Expr {
  let e2: EObject = exprDataEObject(e.data)!;
  if (usedAsIsAssigned(usedAs)) maybeCommaSpreadError(p, e2.commaAfterSpread);
  let hasSpread: boolean = false;
  let hasProto: boolean = false;
  for (let i = 0; i < e2.properties.length; i++) {
    const property = e2.properties[i];
    if (property.kind !== PropertyKind.Spread) {
      let it2: Expr | null = property.key;
      if (it2 === null) unreachable();
      it2 = visitExpr(p, it2);
      property.key = it2;
      const key = property.key!;
      // Forbid duplicate "__proto__" properties according to the specification
      if (
        (property.flags & (1 << PropertyFlag.IsComputed)) === 0 &&
        (property.flags & (1 << PropertyFlag.WasShorthand)) === 0 &&
        (property.flags & (1 << PropertyFlag.IsMethod)) === 0 &&
        !usedAsIsAssigned(usedAs) &&
        exprDataIsStringValue(key.data) &&
        exprDataEString(key.data)!.eqlComptime(BYTES___PROTO__)
      ) {
        if (hasProto) {
          const r = rangeOfIdentifier503(p.source, key.loc);
          p.log.error(p.source, r, 'Cannot specify the "__proto__" property more than once per object');
        }
        hasProto = true;
      }
    } else {
      hasSpread = true;
    }
    // Extract the initializer for expressions like "({ a: b = c } = d)"
    if (usedAsIsAssigned(usedAs) && property.initializer === null && property.value !== null) {
      const data = property.value!.data;
      if (data.kind === ExprTag.EBinary) {
        const bin = data.value;
        if (bin.op === OpCode.BinAssign) {
          property.initializer = bin.right;
          property.value = bin.left;
        }
      }
    }
    const value = property.value;
    if (value !== null) {
      let value2: Expr = value;
      // Propagate name from property key for decorated anonymous class expressions
      // e.g., { Foo: @dec class {} } should give the class .name = "Foo"
      if (!usedAsIsAssigned(usedAs)) {
        const data = value2.data;
        if (
          data.kind === ExprTag.EClass &&
          exprDataEClass(value2.data)!.shouldLowerStandardDecorators &&
          exprDataEClass(value2.data)!.className === null
        ) {
          const key = property.key;
          if (key !== null) {
            const data2 = key.data;
            if (data2.kind === ExprTag.EString) {
              const keyStr = exprDataEString(key.data)!;
              // While E.rs has duplicate impls (E0034), reach the bytes directly
              // — class-name keys are parser-produced (UTF-8, no rope).
              if (!keyStr.isUtf16) {
                p.decoratorClassName = keyStr.data;
              } else {
                p.decoratorClassName = null;
              }
            }
          }
        }
      }
      value2 = visitExprAs(p, value2, usedAsOfItem(usedAs));
      property.value = value2;
      p.decoratorClassName = null;
    }
    if (property.initializer !== null) {
      const wasAnonymousNamedExpr = property.initializer!.isAnonymousNamed();
      if (wasAnonymousNamedExpr) {
        const data = property.initializer!.data;
        if (data.kind === ExprTag.EClass && exprDataEClass(property.initializer!.data)!.shouldLowerStandardDecorators) {
          const val = property.value;
          if (val !== null)
            if (val.data.kind === ExprTag.EIdentifier) p.decoratorClassName = loadNameFromRef(p, exprDataEIdentifier(val.data)!);
        }
      }
      property.initializer = visitExpr(p, property.initializer!);
      p.decoratorClassName = null;
      const val = property.value;
      if (val !== null) {
        if (val.data.kind === ExprTag.EIdentifier) {
          const name = p.symbols[innerIndex(exprDataEIdentifier(val.data)!)].originalName;
          property.initializer = maybeKeepExprSymbolName(p, property.initializer!, name, wasAnonymousNamedExpr);
        }
      }
    }
  }
  return e;
}

export function eImport(p: P, e: Expr): Expr {
  let e2: EImport = exprDataEImport(e.data)!;
  // We want to forcefully fold constants inside of imports
  // even when minification is disabled, so that if we have an
  // import based on a string template, it does not cause a
  // bundle error. This is especially relevant for bundling NAPI
  // modules with 'bun build --compile':
  //
  // const binding = await import(`./${process.platform}-${process.arch}.node`);
  //
  // Restored manually before each return.
  const prevShouldFoldTypescriptConstantExpressions = true;
  p.shouldFoldTypescriptConstantExpressions = true;
  e2.expr = visitExpr(p, e2.expr);
  e2.options = visitExpr(p, e2.options);
  // Already transposed (this is a re-visit, e.g. after the minifier
  // substituted the expression into a later use): the import record and
  // its namespace tracking stand; transposing again would mint a second
  // record for the same call.
  if (e2.importRecordIndex !== 0xffffffff) {
    p.shouldFoldTypescriptConstantExpressions = prevShouldFoldTypescriptConstantExpressions;
    return e;
  }
  if (exprCanBeRemovedIfUnused(p, e2.options)) {
    const awaitTarget = p.awaitTarget;
    const it2 = awaitTarget !== null && awaitTarget.kind === ExprTag.EImport && e2 === awaitTarget.value;
    let holds = false;
    if (p.thenCatchChain.hasCatch) {
      const nextTarget = p.thenCatchChain.nextTarget;
      if (nextTarget.kind === ExprTag.EImport && e2 === nextTarget.value) holds = true;
    }
    const state = new TransposeState(it2, holds, false, e.loc, e2.importRecordLoader(), e2.options);
    p.shouldFoldTypescriptConstantExpressions = prevShouldFoldTypescriptConstantExpressions;
    const transposed = maybeTransposeIfImport(p, e2.expr, state);
    if (transposed !== null) e = transposed;
    return e;
  }
  p.shouldFoldTypescriptConstantExpressions = prevShouldFoldTypescriptConstantExpressions;
  return e;
}

export function eCall(p: P, e: Expr, usedAs: UsedAs): Expr {
  const expr = e;
  let e2: ECall = exprDataECall(expr.data)!;
  p.calledBinary = exprDataEBinary(e2.target.data);
  const nextTarget = p.thenCatchChain.nextTarget;
  p.thenCatchChain = new ThenCatchChain(
    e2.target.data,
    e2.args.length >= 2,
    nextTarget.kind === ExprTag.ECall && e2 === nextTarget.value && p.thenCatchChain.hasCatch,
  );
  const data = e2.target.data;
  const targetWasIdentifierBeforeVisit = data.kind === ExprTag.EIdentifier;
  e2.target = visitCallee(p, e2.target, UsedAs.CallTarget);
  // Copy the call side effect flag over if this is a known target
  // copy the small inline payloads out first so the `match &e_.target.data`
  // borrow doesn't overlap the `e_.can_be_unwrapped_if_unused = …` write below.
  const data2 = e2.target.data;
  if (data2.kind === ExprTag.EIdentifier) {
    const ident = data2.value;
    if (eIdentifierCallCanBeUnwrappedIfUnused(ident) && e2.canBeUnwrappedIfUnused === CallUnwrap.Never)
      e2.canBeUnwrappedIfUnused = CallUnwrap.IfUnused;
    // Detect if this is a direct eval. Note that "(1 ? eval : 0)(x)" will
    // become "eval(x)" after we visit the target due to dead code elimination,
    // but that doesn't mean it should become a direct eval.
    //
    // Note that "eval?.(x)" is considered an indirect eval. There was debate
    // about this after everyone implemented it as a direct eval, but the
    // language committee said it was indirect and everyone had to change it:
    // https://github.com/tc39/ecma262/issues/2062.
    if (
      e2.optionalChain === NoOptionalChain.None &&
      targetWasIdentifierBeforeVisit &&
      isText(p.symbols[innerIndex(ident)].originalName, "eval")
    ) {
      e2.kind = CallKind.DirectEval;
      // Pessimistically assume that if this looks like a CommonJS module
      // (e.g. no "export" keywords), a direct call to "eval" means that
      // code could potentially access "module" or "exports".
      if (p.options.bundle && !p.isFileConsideredToHaveEsmExports) {
        recordUsage(p, p.moduleRef);
        recordUsage(p, p.exportsRef);
      }
      // Walk `Scope.parent` (`Option<StoreRef<Scope>>`) via the safe
      // arena back-pointer.
      let scopeIter: Scope | null = p.currentScope;
      while (scopeIter !== null) {
        let scope: Scope = scopeIter;
        scope.containsDirectEval = true;
        scopeIter = scope.parent;
      }
    }
  } else if (data2.kind === ExprTag.EDot) {
    const dot = data2.value;
    if (dot.callCanBeUnwrappedIfUnused !== CallUnwrap.Never && e2.canBeUnwrappedIfUnused === CallUnwrap.Never)
      e2.canBeUnwrappedIfUnused = dot.callCanBeUnwrappedIfUnused;
  }
  // `Promise.all([import("a"), …]).then(([{x}, ns]) => …)`
  promiseAllThen: {
    if (!p.options.bundle) break promiseAllThen;
    const data3 = e2.target.data;
    if (data3.kind !== ExprTag.EDot) break promiseAllThen;
    const dot = data3.value;
    if (!isText(dot.name, "then") || dot.optionalChain !== NoOptionalChain.None) break promiseAllThen;
    const data4 = dot.target.data;
    if (data4.kind !== ExprTag.ECall) break promiseAllThen;
    const inner = data4.value;
    const items = promiseAllImportItems(p, inner);
    if (items === null) break promiseAllThen;
    const args = e2.args;
    if (args.length === 0 || args.length > 2) break promiseAllThen;
    const data5 = args[0].data;
    if (data5.kind !== ExprTag.EArrow) break promiseAllThen;
    const arrow = data5.value;
    if (arrow.hasRestArg) break promiseAllThen;
    const fnArgs = arrow.args;
    if (fnArgs.length > 0) {
      const first = fnArgs[0];
      if (first.default_ !== null) break promiseAllThen;
      const data6 = first.binding.data;
      if (data6.kind !== BindingTag.BArray) break promiseAllThen;
      const pattern = data6.value;
      trackPromiseAllDestructure(p, items, pattern);
    } else {
      for (const item of items.items) {
        const data6 = item.data;
        if (data6.kind === ExprTag.EImport) {
          const im = data6.value;
          if (isValidRef(im.namespaceRef)) noteTrackedNamespaceUse(p, im.namespaceRef);
        }
      }
    }
  }
  // `import("str").then(<fn>)` — record which exports the callback
  // observes so the linker can drop the rest. The call is left as written.
  dynImportThen: {
    if (!p.options.bundle) break dynImportThen;
    const data3 = e2.target.data;
    if (data3.kind !== ExprTag.EDot) break dynImportThen;
    const dot = data3.value;
    if (!isText(dot.name, "then")) break dynImportThen;
    const data4 = dot.target.data;
    if (data4.kind !== ExprTag.EImport) break dynImportThen;
    const im = data4.value;
    if (!isValidRef(im.namespaceRef)) break dynImportThen;
    const args = e2.args;
    if (args.length === 0 || args.length > 2) break dynImportThen;
    // Only arrows are safe: a `function(m){…}` body can reach the
    // namespace via `arguments[0]` without ever referencing `m`.
    const data5 = args[0].data;
    if (data5.kind !== ExprTag.EArrow) break dynImportThen;
    const arrow = data5.value;
    // `(...ns) => …` binds `ns` to `[namespace]`, not the namespace.
    if (arrow.hasRestArg) break dynImportThen;
    if (arrow.args.length > 0) {
      const firstParam = arrow.args[0];
      if (firstParam.default_ !== null) break dynImportThen;
      const data6 = firstParam.binding.data;
      if (data6.kind === BindingTag.BObject) {
        const obj = data6.value;
        if (tryTrackDynamicImportDestructure(p, im.namespaceRef, [im.importRecordIndex], obj.getProperties(), false) !== null) {
          noteTrackedNamespaceUse(p, im.namespaceRef);
          noteDestructuredLocals(p, obj.getProperties());
        }
      } else if (data6.kind === BindingTag.BIdentifier) {
        const id = data6.value;
        // The body is visited *after* this block so the
        // registration is observed there.
        registerDynamicImportNamespaceLocal(p, id.ref, firstParam.binding.loc, im.importRecordIndex);
        noteTrackedNamespaceUse(p, im.namespaceRef);
      }
    } else {
      noteTrackedNamespaceUse(p, im.namespaceRef);
    }
  }
  const data3 = e2.target.data;
  const possibleMacroRef =
    data3.kind === ExprTag.EImportIdentifier
      ? data3.value
      : data3.kind === ExprTag.EDot
        ? data3.value.target.data.kind === ExprTag.EIdentifier
          ? data3.value.target.data.value
          : null
        : null;
  const isMacroRef = possibleMacroRef !== null && p.macro.refs.has(keyOfRef(possibleMacroRef!));
  const oldCe = p.options.ignoreDceAnnotations;
  // Restored manually below.
  const { shouldFoldTypescriptConstantExpressions: oldShouldFoldTypescriptConstantExpressions, isControlFlowDead: oldIsControlFlowDead } =
    p;
  // We want to forcefully fold constants inside of
  // certain calls even when minification is disabled, so
  // that if we have an import based on a string template,
  // it does not cause a bundle error. This is relevant for
  // macros, as they require constant known values, but also
  // for `require` and `require.resolve`, as they go through
  // the module resolver.
  let holds2 = isMacroRef;
  if (!holds2) {
    let holds = false;
    const data4 = e2.target.data;
    if (data4.kind === ExprTag.ERequireCallTarget) holds = true;
    holds2 = holds;
  }
  let holds4 = holds2;
  if (!holds4) {
    let holds3 = false;
    const data5 = e2.target.data;
    if (data5.kind === ExprTag.ERequireResolveCallTarget) holds3 = true;
    holds4 = holds3;
  }
  if (holds4) {
    p.options.ignoreDceAnnotations = true;
    p.shouldFoldTypescriptConstantExpressions = true;
  }
  // When a value is targeted by `--drop`, it will be removed.
  // The HMR APIs in `import.meta.hot` are implicitly dropped when HMR is disabled.
  let methodCallShouldBeReplacedWithUndefined: boolean = p.methodCallMustBeReplacedWithUndefined;
  if (methodCallShouldBeReplacedWithUndefined) {
    p.methodCallMustBeReplacedWithUndefined = false;
    const data6 = e2.target.data;
    if (data6.kind === ExprTag.EIndex || data6.kind === ExprTag.EDot || data6.kind === ExprTag.EIdentifier) {
      p.isControlFlowDead = true;
    } else if (data6.kind === ExprTag.EUndefined) {
      p.isControlFlowDead = true;
    } else {
      methodCallShouldBeReplacedWithUndefined = false;
    }
  }
  const visitedArgs = p.options.features.injectJestGlobals && visitImportInMockPath(p, e2) ? 1 : 0;
  let argUsedAs: UsedAs = UsedAs.Value;
  // Upstream only checks a function's immediate parent call, so the `fn` in `memo(forwardRef(fn))` counts too.
  for (let i = visitedArgs; i < e2.args.length; i++) {
    e2.args[i] = visitExprAs(p, e2.args[i], argUsedAs);
    argUsedAs = UsedAs.Value;
  }
  // Restore saved state.
  p.options.ignoreDceAnnotations = oldCe;
  p.shouldFoldTypescriptConstantExpressions = oldShouldFoldTypescriptConstantExpressions;
  if (methodCallShouldBeReplacedWithUndefined) {
    p.isControlFlowDead = oldIsControlFlowDead;
    e = new Expr(expr.loc, { kind: ExprTag.EUndefined });
    return e;
  }
  // Handle `feature("FLAG_NAME")` calls from `import { feature } from "bun:bundle"`
  // Check if the bundler_feature_flag_ref is set before calling the function
  // to avoid stack memory usage from copying values back and forth.
  if (isValidRef(p.bundlerFeatureFlagRef)) {
    const result = maybeReplaceBundlerFeatureCall(p, e2, expr.loc);
    if (result !== null) {
      e = result;
      return e;
    }
  }
  const data6 = e2.target.data;
  if (data6.kind === ExprTag.ERequireCallTarget) {
    e2.canBeUnwrappedIfUnused = CallUnwrap.Never;
    // Heuristic: omit warnings inside try/catch blocks because presumably
    // the try/catch statement is there to handle the potential run-time
    // error from the unbundled require() call failing.
    if (e2.args.length === 1) {
      const first = e2.args[0];
      let holds5 = false;
      if (usedAsIsInitializer(usedAs)) {
        const data7 = first.data;
        if (data7.kind === ExprTag.EString) holds5 = true;
      }
      const state = new TransposeState(false, false, holds5, expr.loc, null, EXPR_EMPTY);
      const data8 = first.data;
      if (data8.kind === ExprTag.EString) {
        // require(FOO) => require(FOO)
        e = transposeRequire(p, first, state);
        return e;
      }
      if (data8.kind === ExprTag.EIf) {
        // require(FOO  ? '123' : '456') => FOO ? require('123') : require('456')
        // This makes static analysis later easier
        const transposed = maybeTransposeIfRequire(p, first, state);
        if (transposed !== null) e = transposed;
        return e;
      }
    }
    // Ignore calls to require() if the control flow is provably
    // dead here. We don't want to spend time scanning the required files
    // if they will never be used.
    if (p.isControlFlowDead) {
      e = newExprENull(p, expr.loc);
      return e;
    }
    if (p.options.warnAboutUnbundledModules) {
      const r = rangeOfIdentifier503(p.source, e2.target.loc);
      p.log.debug(p.source, r, 'This call to "require" will not be bundled because it has multiple arguments');
    }
    if (e2.args.length >= 1) checkDynamicSpecifier(p, e2.args[0], e2.target.loc, "require()");
    if (p.options.features.allowRuntime) recordUsageOfRuntimeRequire(p);
    return e;
  }
  const data7 = e2.target.data;
  if (data7.kind === ExprTag.ERequireResolveCallTarget) {
    // Ignore calls to require.resolve() if the control flow is provably
    // dead here. We don't want to spend time scanning the required files
    // if they will never be used.
    if (p.isControlFlowDead) {
      e = newExprENull(p, expr.loc);
      return e;
    }
    if (e2.args.length === 1) {
      const first = e2.args[0];
      const data8 = first.data;
      if (data8.kind === ExprTag.EString) {
        // require.resolve(FOO) => require.resolve(FOO)
        // (this will register dependencies)
        e = transposeRequireResolveKnownString(p, first, expr.loc);
        return e;
      }
      if (data8.kind === ExprTag.EIf) {
        // require.resolve(FOO  ? '123' : '456')
        //  =>
        // FOO ? require.resolve('123') : require.resolve('456')
        // This makes static analysis later easier
        const transposed = maybeTransposeIfRequireResolve(p, first, e2.target);
        if (transposed !== null) e = transposed;
        return e;
      }
    }
    if (e2.args.length >= 1) checkDynamicSpecifier(p, e2.args[0], e2.target.loc, "require.resolve()");
    return e;
  }
  const special = exprDataESpecial(e2.target.data);
  if (special !== null) {
    if (special.kind === ESpecialKind.HotAccept) {
      handleImportMetaHotAcceptCall(p, e2);
      // After validating that the import.meta.hot
      // code is correct, discard the entire
      // expression in production.
      e = new Expr(expr.loc, { kind: ExprTag.EUndefined });
      return e;
    }
  }
  if (isMacroRef && !p.options.features.isMacroRuntime && !p.reportedStackOverflow) {
    let ref: SymbolRef;
    const data8 = e2.target.data;
    if (data8.kind === ExprTag.EImportIdentifier) {
      const ident3 = data8.value;
      ref = ident3;
    } else if (data8.kind === ExprTag.EDot) {
      const dot = data8.value;
      ref = exprDataEIdentifier(dot.target.data)!;
    } else {
      unreachable();
    }
    const macroRefData = p.macro.refs.get(keyOfRef(ref))!;
    ignoreUsage(p, ref);
    if (p.isControlFlowDead) {
      e = newExprEUndefined(p, e2.target.loc);
      return e;
    }
    if (p.options.features.noMacros) {
      p.log.errorAt(p.source, expr.loc, "Macros are disabled");
      e = newExprEUndefined(p, expr.loc);
      return e;
    }
    const reason = macroDeniedReason(p);
    if (reason !== null) {
      p.log.errorAt(p.source, expr.loc, display(reason));
      e = newExprEUndefined(p, expr.loc);
      return e;
    }
    const name = macroRefData.name !== null ? macroRefData.name : exprDataEDot(e2.target.data)!.name;
    const startErrorCount = p.log.msgs.length;
    p.macroCallCount++;
    const it3 = attemptFailure(() => callMacro(p, macroRefData.importRecordId, expr, name));
    if (it3 instanceof ThrownFailure) {
      if (p.log.msgs.length === startErrorCount) p.log.errorAt(p.source, expr.loc, "This macro threw an exception");
      return e;
    }
    const data9 = it3.data;
    if (data9.kind !== ExprTag.ECall) {
      e = it3;
      e = visitExpr(p, e);
      return e;
    }
  }
  // In fast refresh, any function call that looks like a hook (/^use[A-Z]/) is a
  // hook, even if it is not the value of `SExpr` or `SLocal`. It can be anywhere
  // in the function call. This makes sense for some weird situations with `useCallback`,
  // where it is not assigned to a variable.
  //
  // When we see a hook call, we need to hash it, and then mark a flag so that if
  // it is assigned to a variable, that variable also get's hashed.
  // Implement constant folding for 'string'.charCodeAt(n)
  if (e2.args.length === 1) {
    const dot = exprDataEDot(e2.target.data);
    if (dot !== null) {
      const targetStr = exprDataEString(dot.target.data);
      if (targetStr === null) return e;
      if (!targetStr.isUtf16 && isText(dot.name, "charCodeAt")) {
        const str = targetStr.data;
        const arg1 = e2.args[0].unwrapInlined();
        const data8 = arg1.data;
        if (data8.kind === ExprTag.ENumber) {
          const n = data8.value;
          const float = n;
          if (float % 1 === 0 && float < str.length && float >= 0) {
            const char = str[saturatedUSIZE(float)];
            if (char < 0x80) {
              e = newExprENumber(p, char, expr.loc);
              return e;
            }
            return e;
          }
          return e;
        }
        return e;
      }
      return e;
    }
    return e;
  }
  return e;
}

export function eNew(p: P, e: Expr): Expr {
  const expr = e;
  let e2: ENew = exprDataENew(expr.data)!;
  e2.target = visitExpr(p, e2.target);
  for (let i = 0; i < e2.args.length; i++) e2.args[i] = visitExpr(p, e2.args[i]);
  if (p.options.features.minifySyntax) {
    const minified = knownGlobalMinifyGlobalConstructor(e2, p.symbols, expr.loc, p.options.features.minifyWhitespace);
    if (minified !== null) {
      e = minified;
      return e;
    }
    return e;
  }
  return e;
}

/** Note: Caller must check `p.bundler_feature_flag_ref.is_valid()` before calling. */
function maybeReplaceBundlerFeatureCall(p: P, e: ECall, loc: Loc): Expr | null {
  // Check if the target is the `feature` function from "bun:bundle"
  // It could be e_identifier (for unbound) or e_import_identifier (for imports)
  const data = e.target.data;
  const targetRef = data.kind === ExprTag.EIdentifier ? data.value : data.kind === ExprTag.EImportIdentifier ? data.value : null;
  if (targetRef === null || !isSameRef(targetRef!, p.bundlerFeatureFlagRef)) return null;
  // If control flow is dead, just return false without validation errors
  if (p.isControlFlowDead) return newExprEBoolean(p, false, loc);
  // Validate: exactly one argument required
  if (e.args.length !== 1) {
    p.log.errorAt(p.source, loc, "feature() requires exactly one string argument");
    return newExprEBoolean(p, false, loc);
  }
  const arg = e.args[0];
  // Validate: argument must be a string literal
  const data2 = arg.data;
  if (data2.kind !== ExprTag.EString) {
    p.log.errorAt(p.source, arg.loc, "feature() argument must be a string literal");
    return newExprEBoolean(p, false, loc);
  }
  // Check if the feature flag is enabled
  // Use the underlying string data directly without allocation.
  // Feature flag names should be ASCII identifiers, so UTF-16 is unexpected.
  const flagString = exprDataEString(arg.data)!;
  if (flagString.isUtf16) {
    p.log.errorAt(p.source, arg.loc, "feature() flag name must be an ASCII string");
    return newExprEBoolean(p, false, loc);
  }
  // feature() can only be used directly in an if statement or ternary condition
  if (!p.inBranchCondition) {
    p.log.errorAt(p.source, loc, 'feature() from "bun:bundle" can only be used directly in an if statement or ternary condition');
    return newExprEBoolean(p, false, loc);
  }
  const it2 = p.options.features.bundlerFeatureFlags;
  const isEnabled = it2 !== null && it2.has(flagString.data);
  return new Expr(loc, { kind: ExprTag.EBranchBoolean, value: isEnabled });
}
