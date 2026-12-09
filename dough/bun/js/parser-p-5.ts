import { fixedOf } from "dough";
import { Vec8, bytesOf, display } from "../rust/bytes.ts";
import { Ref, unreachable } from "../rust/core.ts";
import { hasStack } from "./base/failure.ts";
import { innerIndex, isEmptyRef, isSameRef } from "./base/ref.ts";
import type { SymbolRef } from "./base/ref.ts";
import { membersIfDifferent } from "./by-hand.ts";
import { Stmt, StmtTag } from "./ast-stmt.ts";
import { SymbolKind } from "./ast-symbol.ts";
import { OpCode, opCodeBinaryAssignTarget } from "./ast-op.ts";
import { ModuleType } from "./options-types-bundle-enums.ts";
import { SExpr, SIf, SLocal, SReturn, SSwitch, SThrow } from "./ast-s.ts";
import { BindingTag } from "./ast-binding.ts";
import { PropertyFlag } from "./ast.ts";
import { EArray, EBinary, ECall, EDot, EIndex, ENew, EObject, ESpread, EUnary } from "./ast-e.ts";
import { EAwait, EIf, EImport, ETemplate, EYield, TemplateTag } from "./ast-e-2.ts";
import { Expr, ExprTag, exprTagIsPrimitiveLiteral } from "./ast-expr.ts";
import { LOC_MODULE_SCOPE, SubstitutionKind } from "./parser-parser.ts";
import type { Substitution } from "./parser-parser.ts";
import { ScopeOrder } from "./parser-parser-2.ts";
import { visitExpr } from "./visit-expr.ts";
import { P, isJsxEnabled, reportStackOverflow } from "./parser-p.ts";
import { hoistSymbols, pushScopeForVisitPass } from "./parser-p-6.ts";
import { declareCommonJsSymbol } from "./parser-p-7.ts";
import { declareGeneratedSymbol } from "./parser-p-8.ts";
import { exprCanBeRemovedIfUnused, ignoreUsage } from "./parser-p-9.ts";
import { AssignTarget, NoOptionalChain, StrictModeKind } from "./ast-nodes.ts";
import { ScopeKind } from "./ast-scope.ts";
import { lookUpRuntimeMap } from "./tables.ts";

const BYTES_EXPORTS = bytesOf("exports");
const BYTES_MODULE = bytesOf("module");
const BYTES_REQUIRE = bytesOf("require");
const BYTES___DIRNAME = bytesOf("__dirname");
const BYTES___FILENAME = bytesOf("__filename");
const BYTES___REQUIRE = bytesOf("__require");

export function substituteSingleUseSymbolInStmt(p: P, stmt: Stmt, ref: SymbolRef, replacement: Expr): boolean {
  // `StmtData` stores `StoreRef<S::*>` (Copy NonNull); matching by value yields
  // an owned `StoreRef` whose `DerefMut` reaches the underlying arena slot,
  // so writing to `*expr` below mutates the AST in place.
  let expr: Expr;
  brk: {
    const data = stmt.data;
    switch (data.kind) {
      case StmtTag.SExpr: {
        let exp: SExpr = data.value;
        expr = exp.value;
        break brk;
      }
      case StmtTag.SThrow: {
        let throw_: SThrow = data.value;
        expr = throw_.value;
        break brk;
      }
      case StmtTag.SReturn: {
        let ret: SReturn = data.value;
        let value: Expr | null = ret.value;
        if (value !== null) {
          // `const value = call(); return value` is not a tail call. `return call()` is one, and it drops the frame of the function.
          if (
            replacement.endsInCall() &&
            value.anyInTailPosition((last: Expr): boolean => {
              const data2 = last.data;
              if (data2.kind === ExprTag.EIdentifier && isUseOf(p, data2.value, ref)) return true;
              return false;
            })
          )
            return false;
          expr = value;
          break brk;
        }
        break;
      }
      case StmtTag.SIf: {
        let ifStmt: SIf = data.value;
        expr = ifStmt.test;
        break brk;
      }
      case StmtTag.SSwitch: {
        let switchStmt: SSwitch = data.value;
        expr = switchStmt.test;
        break brk;
      }
      case StmtTag.SLocal: {
        let local: SLocal = data.value;
        if (local.decls.length > 0) {
          const first = local.decls[0];
          const data2 = first.binding.data;
          if (data2.kind === BindingTag.BIdentifier) {
            let value: Expr | null = first.value;
            if (value !== null) {
              expr = value;
              break brk;
            }
          }
        }
        break;
      }
    }
    return false;
  }
  // `StoreRef<Expr>: DerefMut` — arena-owned slot, parser holds exclusive
  // access during the single-threaded visit pass.
  // Only continue trying to insert this replacement into sub-expressions
  // after the first one if the replacement has no side effects:
  //
  //   // Substitution is ok
  //   let replacement = 123;
  //   return x + replacement;
  //
  //   // Substitution is not ok because "fn()" may change "x"
  //   let replacement = fn();
  //   return x + replacement;
  //
  //   // Substitution is not ok because "x == x" may change "x" due to "valueOf()" evaluation
  //   let replacement = [x];
  //   return (x == x) + replacement;
  //
  const replacementCanBeRemoved = exprCanBeRemovedIfUnused(p, replacement);
  const substituteSingleUseSymbolInExpr2 = substituteSingleUseSymbolInExpr(p, expr, ref, replacement, replacementCanBeRemoved);
  if (substituteSingleUseSymbolInExpr2.kind === SubstitutionKind.Success) {
    const result = substituteSingleUseSymbolInExpr2.value;
    const data = result.data;
    if (data.kind === ExprTag.EBinary || data.kind === ExprTag.EUnary || data.kind === ExprTag.EIf) {
      const prevSubstituting = p.isRevisitForSubstitution;
      p.isRevisitForSubstitution = true;
      // O(n^2) and we will need to think more carefully about
      // this once we implement syntax compression
      expr = result;
      expr = visitExpr(p, expr);
      p.isRevisitForSubstitution = prevSubstituting;
    } else {
      expr = result;
    }
    const of = stmt.data;
    if (of.kind === StmtTag.SExpr) of.value.value = expr;
    else if (of.kind === StmtTag.SThrow) of.value.value = expr;
    else if (of.kind === StmtTag.SReturn) of.value.value = expr;
    else if (of.kind === StmtTag.SIf) of.value.test = expr;
    else if (of.kind === StmtTag.SSwitch) of.value.test = expr;
    else if (of.kind === StmtTag.SLocal) of.value.decls[0].value = expr;
    return true;
  }
  return false;
}

function isUseOf(p: P, used: SymbolRef, ref: SymbolRef): boolean {
  return isSameRef(used, ref) || isSameRef(p.symbols[innerIndex(used)].link, ref);
}

function substituteSingleUseSymbolInExpr(
  p: P,
  expr: Expr,
  ref: SymbolRef,
  replacement: Expr,
  replacementCanBeRemoved: boolean,
): Substitution {
  if (!hasStack() || p.reportedStackOverflow) {
    reportStackOverflow(p, expr.loc);
    return { kind: SubstitutionKind.Failure, value: expr };
  }
  // `ExprData` is `Copy`; matching by value yields owned
  // `StoreRef<E::*>` copies whose `DerefMut` writes to the same arena slot,
  // so `e.target = result` mutates the AST in place.
  outer: {
    const data = expr.data;
    switch (data.kind) {
      case ExprTag.EIdentifier: {
        const ident = data.value;
        if (isUseOf(p, ident, ref)) {
          ignoreUsage(p, ref);
          return { kind: SubstitutionKind.Success, value: replacement };
        }
        break;
      }
      case ExprTag.ENew: {
        let new_: ENew = data.value;
        const target = new Ref<Expr>(new_.target);
        const substituteSingleUseSymbolInChild2 = substituteSingleUseSymbolInChild(
          p,
          target,
          expr,
          ref,
          replacement,
          replacementCanBeRemoved,
        );
        new_.target = target.value;
        if (substituteSingleUseSymbolInChild2 !== null) return substituteSingleUseSymbolInChild2;
        if (replacementCanBeRemoved) {
          for (let i = 0; i < new_.args.length; i++) {
            const it = new Ref<Expr>(new_.args[i]);
            const substituteSingleUseSymbolInChild3 = substituteSingleUseSymbolInChild(
              p,
              it,
              expr,
              ref,
              replacement,
              replacementCanBeRemoved,
            );
            new_.args[i] = it.value;
            if (substituteSingleUseSymbolInChild3 !== null) return substituteSingleUseSymbolInChild3;
          }
        }
        break;
      }
      case ExprTag.ESpread: {
        let spread: ESpread = data.value;
        const value = new Ref<Expr>(spread.value);
        const substituteSingleUseSymbolInChild2 = substituteSingleUseSymbolInChild(
          p,
          value,
          expr,
          ref,
          replacement,
          replacementCanBeRemoved,
        );
        spread.value = value.value;
        if (substituteSingleUseSymbolInChild2 !== null) return substituteSingleUseSymbolInChild2;
        break;
      }
      case ExprTag.EAwait: {
        let awaitExpr: EAwait = data.value;
        const value = new Ref<Expr>(awaitExpr.value);
        const substituteSingleUseSymbolInChild2 = substituteSingleUseSymbolInChild(
          p,
          value,
          expr,
          ref,
          replacement,
          replacementCanBeRemoved,
        );
        awaitExpr.value = value.value;
        if (substituteSingleUseSymbolInChild2 !== null) return substituteSingleUseSymbolInChild2;
        break;
      }
      case ExprTag.EYield: {
        let yield_: EYield = data.value;
        const value = new Ref<Expr>(yield_.value ?? new Expr(expr.loc, { kind: ExprTag.EMissing }));
        const done = substituteSingleUseSymbolInChild(p, value, expr, ref, replacement, replacementCanBeRemoved);
        if (done !== null) {
          yield_.value = value.value;
          return done;
        }
        break;
      }
      case ExprTag.EImport: {
        let import_: EImport = data.value;
        const expr2 = new Ref<Expr>(import_.expr);
        const substituteSingleUseSymbolInChild2 = substituteSingleUseSymbolInChild(
          p,
          expr2,
          expr,
          ref,
          replacement,
          replacementCanBeRemoved,
        );
        import_.expr = expr2.value;
        if (substituteSingleUseSymbolInChild2 !== null) return substituteSingleUseSymbolInChild2;
        if (replacementCanBeRemoved && exprCanBeRemovedIfUnused(p, import_.expr)) return { kind: SubstitutionKind.Continue };
        break;
      }
      case ExprTag.EUnary: {
        let e: EUnary = data.value;
        if (
          e.op !== OpCode.UnPreInc &&
          e.op !== OpCode.UnPostInc &&
          e.op !== OpCode.UnPreDec &&
          e.op !== OpCode.UnPostDec &&
          e.op !== OpCode.UnDelete
        ) {
          const value = new Ref<Expr>(e.value);
          const substituteSingleUseSymbolInChild2 = substituteSingleUseSymbolInChild(
            p,
            value,
            expr,
            ref,
            replacement,
            replacementCanBeRemoved,
          );
          e.value = value.value;
          if (substituteSingleUseSymbolInChild2 !== null) return substituteSingleUseSymbolInChild2;
        }
        break;
      }
      case ExprTag.EDot: {
        let e: EDot = data.value;
        const target = new Ref<Expr>(e.target);
        const substituteSingleUseSymbolInChild2 = substituteSingleUseSymbolInChild(
          p,
          target,
          expr,
          ref,
          replacement,
          replacementCanBeRemoved,
        );
        e.target = target.value;
        if (substituteSingleUseSymbolInChild2 !== null) return substituteSingleUseSymbolInChild2;
        break;
      }
      case ExprTag.EBinary: {
        let e: EBinary = data.value;
        // Do not substitute into an assignment position
        if (opCodeBinaryAssignTarget(e.op) === AssignTarget.None) {
          const left = new Ref<Expr>(e.left);
          const substituteSingleUseSymbolInChild2 = substituteSingleUseSymbolInChild(
            p,
            left,
            expr,
            ref,
            replacement,
            replacementCanBeRemoved,
          );
          e.left = left.value;
          if (substituteSingleUseSymbolInChild2 !== null) return substituteSingleUseSymbolInChild2;
        } else {
          if (!exprCanBeRemovedIfUnused(p, e.left)) {
            // Do not reorder past a side effect in an assignment target, as that may
            // change the replacement value. For example, "fn()" may change "a" here:
            //
            //   let a = 1;
            //   foo[fn()] = a;
            //
            return { kind: SubstitutionKind.Failure, value: expr };
          }
          if (opCodeBinaryAssignTarget(e.op) === AssignTarget.Update && !replacementCanBeRemoved) {
            // If this is a read-modify-write assignment and the replacement has side
            // effects, don't reorder it past the assignment target. The assignment
            // target is being read so it may be changed by the side effect. For
            // example, "fn()" may change "foo" here:
            //
            //   let a = fn();
            //   foo += a;
            //
            return { kind: SubstitutionKind.Failure, value: expr };
          }
        }
        // If we get here then it should be safe to attempt to substitute the
        // replacement past the left operand into the right operand.
        const right = new Ref<Expr>(e.right);
        const substituteSingleUseSymbolInChild2 = substituteSingleUseSymbolInChild(
          p,
          right,
          expr,
          ref,
          replacement,
          replacementCanBeRemoved,
        );
        e.right = right.value;
        if (substituteSingleUseSymbolInChild2 !== null) return substituteSingleUseSymbolInChild2;
        break;
      }
      case ExprTag.EIf: {
        let e: EIf = data.value;
        const test = new Ref<Expr>(e.test);
        const substituteSingleUseSymbolInChild2 = substituteSingleUseSymbolInChild(
          p,
          test,
          expr,
          ref,
          replacement,
          replacementCanBeRemoved,
        );
        e.test = test.value;
        if (substituteSingleUseSymbolInChild2 !== null) return substituteSingleUseSymbolInChild2;
        // Do not substitute our unconditionally-executed value into a branch
        // unless the value itself has no side effects
        if (replacementCanBeRemoved) {
          const yes: Substitution = substituteSingleUseSymbolInExpr(p, e.yes, ref, replacement, replacementCanBeRemoved);
          if (yes.kind === SubstitutionKind.Success) {
            const r = yes.value;
            e.yes = r;
            return { kind: SubstitutionKind.Success, value: expr };
          }
          const no: Substitution = substituteSingleUseSymbolInExpr(p, e.no, ref, replacement, replacementCanBeRemoved);
          if (no.kind === SubstitutionKind.Success) {
            const r2 = no.value;
            e.no = r2;
            return { kind: SubstitutionKind.Success, value: expr };
          }
          // Side effects in either branch should stop us from continuing to try to
          // substitute the replacement after the control flow branches merge again.
          if (yes.kind !== SubstitutionKind.Continue || no.kind !== SubstitutionKind.Continue)
            return { kind: SubstitutionKind.Failure, value: expr };
        }
        break;
      }
      case ExprTag.EIndex: {
        let index: EIndex = data.value;
        const target = new Ref<Expr>(index.target);
        const substituteSingleUseSymbolInChild2 = substituteSingleUseSymbolInChild(
          p,
          target,
          expr,
          ref,
          replacement,
          replacementCanBeRemoved,
        );
        index.target = target.value;
        if (substituteSingleUseSymbolInChild2 !== null) return substituteSingleUseSymbolInChild2;
        // Do not substitute our unconditionally-executed value into a branch
        // unless the value itself has no side effects
        if (replacementCanBeRemoved || index.optionalChain === NoOptionalChain.None) {
          const index2 = new Ref<Expr>(index.index);
          const substituteSingleUseSymbolInChild3 = substituteSingleUseSymbolInChild(
            p,
            index2,
            expr,
            ref,
            replacement,
            replacementCanBeRemoved,
          );
          index.index = index2.value;
          if (substituteSingleUseSymbolInChild3 !== null) return substituteSingleUseSymbolInChild3;
        }
        break;
      }
      case ExprTag.ECall: {
        let e: ECall = data.value;
        // Don't substitute something into a call target that could change "this"
        const data2 = replacement.data;
        if (data2.kind === ExprTag.EDot || data2.kind === ExprTag.EIndex) {
          const data3 = e.target.data;
          if (data3.kind === ExprTag.EIdentifier && isSameRef(data3.value, ref)) break outer;
        }
        const target = new Ref<Expr>(e.target);
        const substituteSingleUseSymbolInChild2 = substituteSingleUseSymbolInChild(
          p,
          target,
          expr,
          ref,
          replacement,
          replacementCanBeRemoved,
        );
        e.target = target.value;
        if (substituteSingleUseSymbolInChild2 !== null) return substituteSingleUseSymbolInChild2;
        // Do not substitute our unconditionally-executed value into a branch
        // unless the value itself has no side effects
        if (replacementCanBeRemoved || e.optionalChain === NoOptionalChain.None) {
          for (let i = 0; i < e.args.length; i++) {
            const it = new Ref<Expr>(e.args[i]);
            const substituteSingleUseSymbolInChild3 = substituteSingleUseSymbolInChild(
              p,
              it,
              expr,
              ref,
              replacement,
              replacementCanBeRemoved,
            );
            e.args[i] = it.value;
            if (substituteSingleUseSymbolInChild3 !== null) return substituteSingleUseSymbolInChild3;
          }
        }
        break;
      }
      case ExprTag.EArray: {
        let e: EArray = data.value;
        for (let i = 0; i < e.items.length; i++) {
          const it = new Ref<Expr>(e.items[i]);
          const substituteSingleUseSymbolInChild2 = substituteSingleUseSymbolInChild(
            p,
            it,
            expr,
            ref,
            replacement,
            replacementCanBeRemoved,
          );
          e.items[i] = it.value;
          if (substituteSingleUseSymbolInChild2 !== null) return substituteSingleUseSymbolInChild2;
        }
        break;
      }
      case ExprTag.EObject: {
        let e: EObject = data.value;
        for (let i = 0; i < e.properties.length; i++) {
          const property = e.properties[i];
          // Check the key
          if ((property.flags & (1 << PropertyFlag.IsComputed)) !== 0) {
            let it: Expr | null = property.key;
            if (it === null) unreachable();
            const it2 = new Ref<Expr>(it);
            const substituteSingleUseSymbolInChild2 = substituteSingleUseSymbolInChild(
              p,
              it2,
              expr,
              ref,
              replacement,
              replacementCanBeRemoved,
            );
            it = it2.value;
            property.key = it;
            if (substituteSingleUseSymbolInChild2 !== null) return substituteSingleUseSymbolInChild2;
            // Stop now because both computed keys and property spread have side effects
            return { kind: SubstitutionKind.Failure, value: expr };
          }
          // Check the value
          let value: Expr | null = property.value;
          if (value !== null) {
            const it = new Ref<Expr>(value);
            const substituteSingleUseSymbolInChild2 = substituteSingleUseSymbolInChild(
              p,
              it,
              expr,
              ref,
              replacement,
              replacementCanBeRemoved,
            );
            value = it.value;
            property.value = value;
            if (substituteSingleUseSymbolInChild2 !== null) {
              const data2 = value.data;
              if (data2.kind === ExprTag.EMissing) property.value = null;
              return substituteSingleUseSymbolInChild2;
            }
          }
        }
        break;
      }
      case ExprTag.ETemplate: {
        let e: ETemplate = data.value;
        let tag: TemplateTag | null = e.tag;
        if (tag !== null) {
          const expr2 = new Ref<Expr>(tag.expr);
          const substituteSingleUseSymbolInChild2 = substituteSingleUseSymbolInChild(
            p,
            expr2,
            expr,
            ref,
            replacement,
            replacementCanBeRemoved,
          );
          tag = tag.withExpr(expr2.value);
          e.tag = tag;
          if (substituteSingleUseSymbolInChild2 !== null) return substituteSingleUseSymbolInChild2;
        }
        const items = e.partsMut();
        for (let i = 0; i < items.length; i++) {
          const part = items[i];
          const value = new Ref<Expr>(part.value);
          const substituteSingleUseSymbolInChild2 = substituteSingleUseSymbolInChild(
            p,
            value,
            expr,
            ref,
            replacement,
            replacementCanBeRemoved,
          );
          part.value = value.value;
          if (substituteSingleUseSymbolInChild2 !== null) {
            // todo: mangle template parts
            return substituteSingleUseSymbolInChild2;
          }
        }
        break;
      }
    }
  }
  // If both the replacement and this expression have no observable side
  // effects, then we can reorder the replacement past this expression
  if (replacementCanBeRemoved && exprCanBeRemovedIfUnused(p, expr)) return { kind: SubstitutionKind.Continue };
  // We can always reorder past primitive values
  if (exprTagIsPrimitiveLiteral(expr.data.kind)) return { kind: SubstitutionKind.Continue };
  // Otherwise we should stop trying to substitute past this point
  return { kind: SubstitutionKind.Failure, value: expr };
}

/** `None` is `Continue`; otherwise `slot` was rewritten and this is `parent`'s outcome. */
function substituteSingleUseSymbolInChild(
  p: P,
  slot: Ref<Expr>,
  parent: Expr,
  ref: SymbolRef,
  replacement: Expr,
  replacementCanBeRemoved: boolean,
): Substitution | null {
  const substituteSingleUseSymbolInExpr2 = substituteSingleUseSymbolInExpr(p, slot.value, ref, replacement, replacementCanBeRemoved);
  if (substituteSingleUseSymbolInExpr2.kind === SubstitutionKind.Continue) return null;
  if (substituteSingleUseSymbolInExpr2.kind === SubstitutionKind.Success) {
    const child = substituteSingleUseSymbolInExpr2.value;
    slot.value = child;
    return { kind: SubstitutionKind.Success, value: parent };
  }
  const child2 = substituteSingleUseSymbolInExpr2.value;
  slot.value = child2;
  return { kind: SubstitutionKind.Failure, value: parent };
}

export function prepareForVisitPass(p: P): void {
  // Compact `scopes_in_order` (parse pass leaves None holes from
  // popAndDiscardScope) into a dense bump-slice for the visit pass.
  const buf: ScopeOrder[] = [];
  for (const item of p.scopesInOrder) if (item !== null) buf.push(item);
  // `into_bump_slice()` leaks the BumpVec into the arena and returns
  // a `&'a [T]` for that allocation.
  p.scopeOrderToVisit = fixedOf(buf);
  p.isFileConsideredToHaveEsmExports =
    !p.topLevelAwaitKeyword.isEmpty() || !p.esmExportKeyword.isEmpty() || p.options.moduleType === ModuleType.Esm;
  pushScopeForVisitPass(p, ScopeKind.Entry, LOC_MODULE_SCOPE);
  p.fnOrArrowDataVisit.isOutsideFnOrArrow = true;
  p.moduleScope = p.currentScope;
  p.hasEsModuleSyntax = p.hasEsModuleSyntax || p.esmImportKeyword.len > 0 || p.esmExportKeyword.len > 0 || p.topLevelAwaitKeyword.len > 0;
  const factory = p.lexer.jsxPragma.getJsx();
  if (factory !== null) {
    // `Span.text` is a `StoreStr` into lexer-owned source; valid for 'a.
    const text = factory.text;
    const members = membersIfDifferent(p.options.jsx.factory, text);
    if (members !== null) {
      p.options.jsx.factory = members;
    } else {
      p.log.warning(p.source, factory.range, `Invalid JSX factory: "${display(text)}"`);
    }
  }
  const fragment = p.lexer.jsxPragma.getJsxFrag();
  if (fragment !== null) {
    const text = fragment.text;
    const members = membersIfDifferent(p.options.jsx.fragment, text);
    if (members !== null) {
      p.options.jsx.fragment = members;
    } else {
      p.log.warning(p.source, fragment.range, `Invalid JSX fragment: "${display(text)}"`);
    }
  }
  const importSource = p.lexer.jsxPragma.getJsxImportSource();
  if (importSource !== null) {
    const text = importSource.text;
    p.options.jsx.classicImportSource = Vec8.of(text).finish();
    p.options.jsx.packageName = p.options.jsx.classicImportSource;
    p.options.jsx.setImportSource();
  }
  const runtime = p.lexer.jsxPragma.getJsxRuntime();
  if (runtime !== null) {
    const text = runtime.text;
    const jsxRuntime = lookUpRuntimeMap(text);
    if (jsxRuntime !== null) {
      p.options.jsx.runtime = jsxRuntime.runtime;
      const dev = jsxRuntime.development;
      if (dev !== null) p.options.jsx.development = dev;
    } else {
      // make this a warning instead of an error because we don't support "preserve" right now
      p.log.warning(p.source, runtime.range, `Unsupported JSX runtime: "${display(text)}"`);
    }
  }
  // ECMAScript modules are always interpreted as strict mode. This has to be
  // done before "hoistSymbols" because strict mode can alter hoisting (!).
  if (p.esmImportKeyword.len > 0) {
    p.moduleScope.recursiveSetStrictMode(StrictModeKind.ImplicitStrictModeImport);
  } else if (p.esmExportKeyword.len > 0) {
    p.moduleScope.recursiveSetStrictMode(StrictModeKind.ImplicitStrictModeExport);
  } else if (p.topLevelAwaitKeyword.len > 0) {
    p.moduleScope.recursiveSetStrictMode(StrictModeKind.ImplicitStrictModeTopLevelAwait);
  }
  hoistSymbols(p, p.moduleScope);
  let generatedSymbolsCount: u32 = 3;
  if (isJsxEnabled(p)) {
    generatedSymbolsCount += 7;
    if (p.options.jsx.development) generatedSymbolsCount++;
  }
  p.exportsRef = declareCommonJsSymbol(p, SymbolKind.Hoisted, BYTES_EXPORTS);
  p.moduleRef = declareCommonJsSymbol(p, SymbolKind.Hoisted, BYTES_MODULE);
  p.requireRef = declareCommonJsSymbol(p, SymbolKind.Unbound, BYTES_REQUIRE);
  p.dirnameRef = declareCommonJsSymbol(p, SymbolKind.Unbound, BYTES___DIRNAME);
  p.filenameRef = declareCommonJsSymbol(p, SymbolKind.Unbound, BYTES___FILENAME);
}

export function ensureRequireSymbol(p: P): void {
  if (!isEmptyRef(p.runtimeImports.require)) return;
  const ref = declareGeneratedSymbol(p, SymbolKind.Other, BYTES___REQUIRE);
  p.runtimeImports.require = ref;
  p.runtimeImports.put("__require", ref);
}

export function willUseRenamer(p: P): boolean {
  return p.options.bundle || p.options.features.minifyIdentifiers;
}
