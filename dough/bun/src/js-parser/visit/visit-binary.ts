"use on demand";
import { Ref, unfailing } from "../../../rust/core.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { wrappingShlI32, wrappingShrI32, wrappingShrU32 } from "../../../rust/rare.ts";
import { pinned } from "../../../rust/vec.ts";
import { letters } from "dough";
import { Binary, type Dot, type ENumber, type EObject, EString, Null, type Unary, newNumber } from "../../ast/e.ts";
import {
  type Data,
  DataKind,
  Equality,
  Expr,
  LooseEql,
  StrictEql,
  booleanIntoDataStore,
  dataEBinary,
  dataEDot,
  dataEObject,
  dataEql as exprDataEql,
  numberIntoDataStore,
} from "../../ast/expr.ts";
import { FoldStringAdditionKind, foldStringAddition } from "../../ast/fold-string-addition.ts";
import type { Class } from "../../ast/g.ts";
import { type Loc, Range, refInnerIndex } from "../../ast/index.ts";
import { mathPow, storeRefAsPtr, storeRefGet } from "../../ast/nodes.ts";
import { Code, codeBinaryAssignTarget } from "../../ast/op.ts";
import { AstSymbol } from "../../ast/symbol.ts";
import { vecLenU32 } from "../../collections/vec-ext.ts";
import { boxU8sEqPartialEq } from "../../common/answers.ts";
import { ownIntoDataStore } from "../../common/traits.ts";
import { ThrownJsParserErrorError } from "../error.ts";
import { findSymbol } from "../index.ts";
import {
  ignoreNamespaceLocalTestUse,
  ignoreUsage,
  ignoreUsageOfRuntimeRequire,
  loadNameFromRef,
  maybeKeepExprSymbolName,
  newExpr,
  pLog,
  valueForImportMetaMain,
} from "../p.ts";
import type { P } from "../parse/index.ts";
import { DATA_ZERO, type UsedAs, floatToInt32, usedAsFrom } from "../parser.ts";
import {
  SideEffects,
  sideEffectsIsPrimitiveToReorder,
  sideEffectsSimplifyUnusedExpr,
  sideEffectsToBoolean,
  sideEffectsToNullOrUndefined,
} from "../scan/scan-side-effects.ts";
import { visitExpr } from "./index.ts";

/**
 * Try to optimize "typeof x === 'undefined'" to "typeof x > 'u'" or similar
 * Returns the optimized expression if successful, None otherwise
 */
function tryOptimizeTypeofUndefined<TYPESCRIPT extends boolean>(
  e_: Pinned<Binary>,
  p: P<TYPESCRIPT, false>,
  replacementOp: Code,
): Expr | null {
  if (p.options.features.isLibrary) return null;
  // Check if this is a typeof comparison with "undefined"
  let expr: [Expr, Expr, boolean];
  block: {
    // Try left side as typeof, right side as string
    const data = e_.left.data;
    if (data.kind === DataKind.EUnary) {
      const unary = data.value;
      if (storeRefAsPtr<Pinned<Unary>>(unary)!.op === Code.UnTypeof) {
        const data = e_.right.data;
        if (data.kind === DataKind.EString) {
          if (storeRefAsPtr<Pinned<EString>>(data.value)!.eqlComptime(letters("undefined"))) {
            expr = [e_.left, e_.right, false];
            break block;
          }
        }
        return null;
      }
    }
    // Try right side as typeof, left side as string
    const data2 = e_.right.data;
    if (data2.kind === DataKind.EUnary) {
      const unary = data2.value;
      if (storeRefAsPtr<Pinned<Unary>>(unary)!.op === Code.UnTypeof) {
        const data = e_.left.data;
        if (data.kind === DataKind.EString) {
          if (storeRefAsPtr<Pinned<EString>>(data.value)!.eqlComptime(letters("undefined"))) {
            expr = [e_.right, e_.left, true];
            break block;
          }
        }
        return null;
      }
    }
    return null;
  }
  const [typeofExpr, stringExpr, flipComparison] = expr;
  // Create new string with "u"
  const uString = newExpr(p, pinned(EString.fromStatic(letters("u"))), stringExpr.loc, ownIntoDataStore);
  // Create the optimized comparison
  const left = flipComparison ? uString : typeofExpr;
  const right = flipComparison ? typeofExpr : uString;
  return newExpr(p, pinned(new Binary(left, right, replacementOp)), e_.left.loc, ownIntoDataStore);
}

function dataEql<STRICT extends Exact<boolean>, TYPESCRIPT extends boolean>(
  left: Data,
  right: Data,
  p: P<TYPESCRIPT, false>,
  strict: STRICT,
): Equality {
  "use inline";
  if (strict) return exprDataEql(left, right, p, StrictEql);
  return exprDataEql(left, right, p, LooseEql);
}

export class BinaryExpressionVisitor implements Value {
  constructor(
    /**
     * Arena handle to the in-place `E.Binary` node.
     * `StoreRef` is the safe arena back-reference: `Copy` + `Deref`/`DerefMut`
     * encapsulate the AST-store invariant, so call sites need no raw-pointer
     * round-trip to forge an `'arena` borrow.
     */
    public e: Pinned<Binary>,
    public loc: Loc,
    public leftUsedAs: UsedAs,
  ) {}

  moved(): BinaryExpressionVisitor {
    return this.copy();
  }

  copy(): BinaryExpressionVisitor {
    return new BinaryExpressionVisitor(this.e, this.loc, this.leftUsedAs);
  }

  become(this: Pinned<BinaryExpressionVisitor>, other: BinaryExpressionVisitor): void {
    this.e = other.e;
    this.loc = other.loc;
    this.leftUsedAs = other.leftUsedAs;
  }

  static visitRightAndFinish<TYPESCRIPT extends boolean>(v: Pinned<BinaryExpressionVisitor>, p: P<TYPESCRIPT, false>): Expr {
    // `v.e: StoreRef<E.Binary>` is the safe arena back-reference (Copy).
    // Snapshot the handle for the identity check / tail re-wrap, then take
    // the working `&mut` via `StoreRef::DerefMut` — the arena-backref
    // invariant is encapsulated there. The borrow is on the `v.e` field
    // only, so `v.loc` reads below split-borrow cleanly.
    const eHandle = v.e;
    const ePtr = storeRefAsPtr<Pinned<Binary>>(eHandle);
    const e_ = storeRefAsPtr<Pinned<Binary>>(v.e)!;
    const calledBinary = p.calledBinary;
    const isCallTarget = calledBinary !== null && storeRefAsPtr<Pinned<Binary>>(calledBinary) === ePtr;
    const wasAnonymousNamedExpr = e_.right.isAnonymousNamed();
    const prevDecoratorClassName = p.decoratorClassName;
    // Propagate name for anonymous decorated class expressions in assignments
    if (e_.op === Code.BinAssign && wasAnonymousNamedExpr) {
      const data = e_.right.data;
      if (data.kind === DataKind.EClass) {
        const class_ = data.value;
        if (storeRefAsPtr<Pinned<Class>>(class_)!.shouldLowerStandardDecorators) {
          const data = e_.left.data;
          if (data.kind === DataKind.EIdentifier) {
            const ident = data.value;
            p.decoratorClassName = loadNameFromRef(p, ident);
          }
        }
      }
    }
    // Mark the control flow as dead if the branch is never taken
    switch (e_.op) {
      case Code.BinLogicalOr: {
        const known = sideEffectsToBoolean(p, e_.left.data);
        if (known !== null && known.value) {
          // "true || dead"
          const old = p.isControlFlowDead;
          p.isControlFlowDead = true;
          const ref = new Ref<Expr>(e_.right);
          visitExpr(p, ref);
          e_.right = ref.value;
          p.isControlFlowDead = old;
        } else {
          const ref = new Ref<Expr>(e_.right);
          visitExpr(p, ref);
          e_.right = ref.value;
        }
        break;
      }
      case Code.BinLogicalAnd: {
        const known = sideEffectsToBoolean(p, e_.left.data);
        if (known !== null && !known.value) {
          // "false && dead"
          const old = p.isControlFlowDead;
          p.isControlFlowDead = true;
          const ref = new Ref<Expr>(e_.right);
          visitExpr(p, ref);
          e_.right = ref.value;
          p.isControlFlowDead = old;
        } else {
          const ref = new Ref<Expr>(e_.right);
          visitExpr(p, ref);
          e_.right = ref.value;
        }
        break;
      }
      case Code.BinNullishCoalescing: {
        const nullOrUndefined = sideEffectsToNullOrUndefined(p, e_.left.data);
        if (nullOrUndefined !== null && !nullOrUndefined.value) {
          // "notNullOrUndefined ?? dead"
          const old = p.isControlFlowDead;
          p.isControlFlowDead = true;
          const ref = new Ref<Expr>(e_.right);
          visitExpr(p, ref);
          e_.right = ref.value;
          p.isControlFlowDead = old;
        } else {
          const ref = new Ref<Expr>(e_.right);
          visitExpr(p, ref);
          e_.right = ref.value;
        }
        break;
      }
      default: {
        const ref = new Ref<Expr>(e_.right);
        visitExpr(p, ref);
        e_.right = ref.value;
      }
    }
    p.decoratorClassName = prevDecoratorClassName;
    // `ns && …` never yields the namespace (it is truthy); `ns == null` /
    // `ns !== undefined` only test it.
    switch (e_.op) {
      case Code.BinLogicalAnd:
        ignoreNamespaceLocalTestUse(p, e_.left);
        break;
      case Code.BinLooseEq:
      case Code.BinLooseNe:
      case Code.BinStrictEq:
      case Code.BinStrictNe: {
        const data = e_.right.data;
        if (data.kind === DataKind.ENull || data.kind === DataKind.EUndefined) {
          ignoreNamespaceLocalTestUse(p, e_.left);
        } else {
          const data = e_.left.data;
          if (data.kind === DataKind.ENull || data.kind === DataKind.EUndefined) ignoreNamespaceLocalTestUse(p, e_.right);
        }
        break;
      }
    }
    // Always put constants on the right for equality comparisons to help
    // reduce the number of cases we have to check during pattern matching. We
    // can only reorder expressions that do not have any side effects.
    const op = e_.op;
    if (op === Code.BinLooseEq || op === Code.BinLooseNe || op === Code.BinStrictEq || op === Code.BinStrictNe) {
      if (sideEffectsIsPrimitiveToReorder(e_.left.data) && !sideEffectsIsPrimitiveToReorder(e_.right.data)) {
        const left = e_.left;
        e_.left = e_.right;
        e_.right = left;
      }
    }
    switch (e_.op) {
      case Code.BinComma:
        // "(1, 2)" => "2"
        // "(sideEffects(), 2)" => "(sideEffects(), 2)"
        // "(0, this.fn)" => "this.fn"
        // "(0, this.fn)()" => "(0, this.fn)()"
        if (p.options.features.minifySyntax) {
          // If e_.left is itself a comma, its .left was already simplified
          // by the previous unwind step; only simplify its .right to avoid
          // re-walking/reallocating the whole chain (O(n^2) arena blowup).
          const data = e_.left.data;
          let simplifiedLeft: Expr | null;
          done2: {
            if (data.kind === DataKind.EBinary) {
              const inner = data.value;
              if (storeRefAsPtr<Pinned<Binary>>(inner)!.op === Code.BinComma) {
                const simplifiedRight = sideEffectsSimplifyUnusedExpr(p, storeRefAsPtr<Pinned<Binary>>(inner)!.right);
                if (simplifiedRight === null) {
                  simplifiedLeft = storeRefAsPtr<Pinned<Binary>>(inner)!.left;
                } else {
                  storeRefAsPtr<Pinned<Binary>>(inner)!.right = simplifiedRight;
                  simplifiedLeft = e_.left;
                }
                break done2;
              }
            }
            simplifiedLeft = sideEffectsSimplifyUnusedExpr(p, e_.left);
          }
          if (simplifiedLeft !== null) {
            if (simplifiedLeft.isEmpty()) return e_.right;
            e_.left = simplifiedLeft;
          } else if (isCallTarget && e_.right.hasValueForThisInCall()) {
            // The left operand has no side effects, but we need to preserve
            // the comma operator semantics when used as a call target
            // Keep the comma expression to strip "this" binding
            e_.left = new Expr(e_.left.loc, DATA_ZERO);
          } else {
            return e_.right;
          }
        }
        break;
      case Code.BinLooseEq:
        // const after_op_loc = locAfterOp(e_.);
        // TODO: warn about equality check
        // TODO: warn about typeof string
        switch (dataEql(e_.left.data, e_.right.data, p, false)) {
          case Equality.RequireMainAndModule:
            ignoreUsageOfRuntimeRequire(p);
            ignoreUsage(p, p.moduleRef);
            return valueForImportMetaMain(p, false, v.loc);
          case Equality.Equal:
            return newExpr<TYPESCRIPT, false, boolean>(p, true, v.loc, booleanIntoDataStore);
          case Equality.NotEqual:
            return newExpr<TYPESCRIPT, false, boolean>(p, false, v.loc, booleanIntoDataStore);
          default:
            break;
        }
        if (p.options.features.minifySyntax) {
          // "typeof x == 'undefined'" => "typeof x > 'u'"
          const optimized = tryOptimizeTypeofUndefined(e_, p, Code.BinGt);
          if (optimized !== null) return optimized;
          // "x == void 0" => "x == null"
          if (e_.left.data.kind === DataKind.EUndefined) {
            e_.left = e_.left.withData({ kind: DataKind.ENull, value: new Null() });
          } else {
            if (e_.right.data.kind === DataKind.EUndefined) e_.right = e_.right.withData({ kind: DataKind.ENull, value: new Null() });
          }
        }
        break;
      case Code.BinStrictEq:
        // const after_op_loc = locAfterOp(e_.);
        // TODO: warn about equality check
        // TODO: warn about typeof string
        switch (dataEql(e_.left.data, e_.right.data, p, true)) {
          case Equality.RequireMainAndModule:
            ignoreUsage(p, p.moduleRef);
            ignoreUsageOfRuntimeRequire(p);
            return valueForImportMetaMain(p, false, v.loc);
          case Equality.Equal:
            return newExpr<TYPESCRIPT, false, boolean>(p, true, v.loc, booleanIntoDataStore);
          case Equality.NotEqual:
            return newExpr<TYPESCRIPT, false, boolean>(p, false, v.loc, booleanIntoDataStore);
          default:
            break;
        }
        if (p.options.features.minifySyntax) {
          // "typeof x === 'undefined'" => "typeof x > 'u'"
          const optimized = tryOptimizeTypeofUndefined(e_, p, Code.BinGt);
          if (optimized !== null) return optimized;
        }
        break;
      case Code.BinLooseNe:
        switch (dataEql(e_.left.data, e_.right.data, p, false)) {
          case Equality.RequireMainAndModule:
            ignoreUsage(p, p.moduleRef);
            ignoreUsageOfRuntimeRequire(p);
            return valueForImportMetaMain(p, true, v.loc);
          case Equality.Equal:
            return newExpr<TYPESCRIPT, false, boolean>(p, false, v.loc, booleanIntoDataStore);
          case Equality.NotEqual:
            return newExpr<TYPESCRIPT, false, boolean>(p, true, v.loc, booleanIntoDataStore);
          default:
            break;
        }
        if (p.options.features.minifySyntax) {
          // "typeof x != 'undefined'" => "typeof x < 'u'"
          const optimized = tryOptimizeTypeofUndefined(e_, p, Code.BinLt);
          if (optimized !== null) return optimized;
        }
        // const after_op_loc = locAfterOp(e_.);
        // TODO: warn about equality check
        // TODO: warn about typeof string
        // "x != void 0" => "x != null"
        if (e_.right.data.kind === DataKind.EUndefined) e_.right = newExpr(p, new Null(), e_.right.loc, ownIntoDataStore);
        break;
      case Code.BinStrictNe:
        switch (dataEql(e_.left.data, e_.right.data, p, true)) {
          case Equality.RequireMainAndModule:
            ignoreUsage(p, p.moduleRef);
            ignoreUsageOfRuntimeRequire(p);
            return valueForImportMetaMain(p, true, v.loc);
          case Equality.Equal:
            return newExpr<TYPESCRIPT, false, boolean>(p, false, v.loc, booleanIntoDataStore);
          case Equality.NotEqual:
            return newExpr<TYPESCRIPT, false, boolean>(p, true, v.loc, booleanIntoDataStore);
          default:
            break;
        }
        if (p.options.features.minifySyntax) {
          // "typeof x !== 'undefined'" => "typeof x < 'u'"
          const optimized = tryOptimizeTypeofUndefined(e_, p, Code.BinLt);
          if (optimized !== null) return optimized;
        }
        break;
      case Code.BinNullishCoalescing: {
        const nullOrUndefined = sideEffectsToNullOrUndefined(p, e_.left.data);
        if (nullOrUndefined !== null) {
          if (!nullOrUndefined.value) return e_.left;
          if (nullOrUndefined.sideEffects === SideEffects.NoSideEffects) {
            // "(null ?? fn)()" => "fn()"
            // "(null ?? this.fn)" => "this.fn"
            // "(null ?? this.fn)()" => "(0, this.fn)()"
            if (isCallTarget && e_.right.hasValueForThisInCall()) {
              return new Expr(e_.left.loc, { kind: DataKind.ENumber, value: newNumber(0) }).joinWithComma(e_.right);
            }
            return e_.right;
          }
        }
        break;
      }
      case Code.BinLogicalOr: {
        const sideEffects = sideEffectsToBoolean(p, e_.left.data);
        if (sideEffects !== null) {
          if (sideEffects.value) return e_.left;
          if (sideEffects.sideEffects === SideEffects.NoSideEffects) {
            // "(0 || fn)()" => "fn()"
            // "(0 || this.fn)" => "this.fn"
            // "(0 || this.fn)()" => "(0, this.fn)()"
            if (isCallTarget && e_.right.hasValueForThisInCall()) return new Expr(e_.left.loc, DATA_ZERO).joinWithComma(e_.right);
            return e_.right;
          }
        }
        break;
      }
      case Code.BinLogicalAnd: {
        const sideEffects = sideEffectsToBoolean(p, e_.left.data);
        if (sideEffects !== null) {
          if (!sideEffects.value) return e_.left;
          if (sideEffects.sideEffects === SideEffects.NoSideEffects) {
            // "(1 && fn)()" => "fn()"
            // "(1 && this.fn)" => "this.fn"
            // "(1 && this.fn)()" => "(0, this.fn)()"
            if (isCallTarget && e_.right.hasValueForThisInCall()) return new Expr(e_.left.loc, DATA_ZERO).joinWithComma(e_.right);
            return e_.right;
          }
        }
        break;
      }
      case Code.BinAdd:
        if (p.shouldFoldTypescriptConstantExpressions) {
          const vals = Expr.extractNumericValues(e_.left.data, e_.right.data);
          if (vals !== null) return newExpr<TYPESCRIPT, false, ENumber>(p, newNumber(vals[0] + vals[1]), v.loc, numberIntoDataStore);
          // "'abc' + 'xyz'" => "'abcxyz'"
          const res = foldStringAddition(e_.left, e_.right, FoldStringAdditionKind.Normal);
          if (res !== null) return res;
          // "(x + 'abc') + 'xyz'" => "'abcxyz'"
          const left = dataEBinary(e_.left.data);
          if (left !== null) {
            if (storeRefAsPtr<Pinned<Binary>>(left)!.op === Code.BinAdd) {
              const result = foldStringAddition(storeRefAsPtr<Pinned<Binary>>(left)!.right, e_.right, FoldStringAdditionKind.NestedLeft);
              if (result !== null)
                return newExpr(
                  p,
                  pinned(new Binary(storeRefAsPtr<Pinned<Binary>>(left)!.left, result, Code.BinAdd)),
                  e_.left.loc,
                  ownIntoDataStore,
                );
            }
          }
        }
        break;
      case Code.BinSub:
        if (p.shouldFoldTypescriptConstantExpressions) {
          const vals = Expr.extractNumericValues(e_.left.data, e_.right.data);
          if (vals !== null) return newExpr<TYPESCRIPT, false, ENumber>(p, newNumber(vals[0] - vals[1]), v.loc, numberIntoDataStore);
        }
        break;
      case Code.BinMul:
        if (p.shouldFoldTypescriptConstantExpressions) {
          const vals = Expr.extractNumericValues(e_.left.data, e_.right.data);
          if (vals !== null) return newExpr<TYPESCRIPT, false, ENumber>(p, newNumber(vals[0] * vals[1]), v.loc, numberIntoDataStore);
        }
        break;
      case Code.BinDiv:
        if (p.shouldFoldTypescriptConstantExpressions) {
          const vals = Expr.extractNumericValues(e_.left.data, e_.right.data);
          if (vals !== null) return newExpr<TYPESCRIPT, false, ENumber>(p, newNumber(vals[0] / vals[1]), v.loc, numberIntoDataStore);
        }
        break;
      case Code.BinRem:
        if (p.shouldFoldTypescriptConstantExpressions) {
          const vals = Expr.extractNumericValues(e_.left.data, e_.right.data);
          if (vals !== null) return newExpr<TYPESCRIPT, false, ENumber>(p, newNumber(vals[0] % vals[1]), v.loc, numberIntoDataStore);
        }
        break;
      case Code.BinPow:
        if (p.shouldFoldTypescriptConstantExpressions) {
          const vals = Expr.extractNumericValues(e_.left.data, e_.right.data);
          if (vals !== null)
            return newExpr<TYPESCRIPT, false, ENumber>(p, newNumber(mathPow(vals[0], vals[1])), v.loc, numberIntoDataStore);
        }
        break;
      case Code.BinShl:
        if (p.shouldFoldTypescriptConstantExpressions) {
          const vals = Expr.extractNumericValues(e_.left.data, e_.right.data);
          if (vals !== null) {
            const left = floatToInt32(vals[0]);
            const right = (floatToInt32(vals[1]) >>> 0) % 32;
            // Rust `%` on f64 has libc fmod semantics (LLVM frem),
            // which matches what JavaScriptCore does:
            // https://github.com/oven-sh/WebKit/blob/7a0b13626e5db69aa5a32d037431d381df5dfb61/Source/JavaScriptCore/runtime/MathCommon.cpp#L574-L597
            return newExpr<TYPESCRIPT, false, ENumber>(p, newNumber(wrappingShlI32(left, right)), v.loc, numberIntoDataStore);
          }
        }
        break;
      case Code.BinShr:
        if (p.shouldFoldTypescriptConstantExpressions) {
          const vals = Expr.extractNumericValues(e_.left.data, e_.right.data);
          if (vals !== null) {
            const left = floatToInt32(vals[0]);
            const right = (floatToInt32(vals[1]) >>> 0) % 32;
            // wrapping_shr on i32 is an arithmetic shift right
            return newExpr<TYPESCRIPT, false, ENumber>(p, newNumber(wrappingShrI32(left, right)), v.loc, numberIntoDataStore);
          }
        }
        break;
      case Code.BinUShr:
        if (p.shouldFoldTypescriptConstantExpressions) {
          const vals = Expr.extractNumericValues(e_.left.data, e_.right.data);
          if (vals !== null) {
            const left = floatToInt32(vals[0]) >>> 0;
            const right = (floatToInt32(vals[1]) >>> 0) % 32;
            return newExpr<TYPESCRIPT, false, ENumber>(p, newNumber(wrappingShrU32(left, right)), v.loc, numberIntoDataStore);
          }
        }
        break;
      case Code.BinBitwiseAnd:
        if (p.shouldFoldTypescriptConstantExpressions) {
          const vals = Expr.extractNumericValues(e_.left.data, e_.right.data);
          if (vals !== null)
            return newExpr<TYPESCRIPT, false, ENumber>(
              p,
              newNumber(floatToInt32(vals[0]) & floatToInt32(vals[1])),
              v.loc,
              numberIntoDataStore,
            );
        }
        break;
      case Code.BinBitwiseOr:
        if (p.shouldFoldTypescriptConstantExpressions) {
          const vals = Expr.extractNumericValues(e_.left.data, e_.right.data);
          if (vals !== null)
            return newExpr<TYPESCRIPT, false, ENumber>(
              p,
              newNumber(floatToInt32(vals[0]) | floatToInt32(vals[1])),
              v.loc,
              numberIntoDataStore,
            );
        }
        break;
      case Code.BinBitwiseXor:
        if (p.shouldFoldTypescriptConstantExpressions) {
          const vals = Expr.extractNumericValues(e_.left.data, e_.right.data);
          if (vals !== null)
            return newExpr<TYPESCRIPT, false, ENumber>(
              p,
              newNumber(floatToInt32(vals[0]) ^ floatToInt32(vals[1])),
              v.loc,
              numberIntoDataStore,
            );
        }
        break;
      case Code.BinLt:
        if (p.shouldFoldTypescriptConstantExpressions) {
          const vals = Expr.extractNumericValuesInSafeRange(e_.left.data, e_.right.data);
          if (vals !== null) return newExpr<TYPESCRIPT, false, boolean>(p, vals[0] < vals[1], v.loc, booleanIntoDataStore);
          const vals2 = Expr.extractStringValues(e_.left.data, e_.right.data);
          if (vals2 !== null) {
            const ord = storeRefAsPtr<Pinned<EString>>(vals2[0])!.order(storeRefGet(vals2[1]));
            return newExpr<TYPESCRIPT, false, boolean>(p, ord === -1, v.loc, booleanIntoDataStore);
          }
        }
        break;
      case Code.BinGt:
        if (p.shouldFoldTypescriptConstantExpressions) {
          const vals = Expr.extractNumericValuesInSafeRange(e_.left.data, e_.right.data);
          if (vals !== null) return newExpr<TYPESCRIPT, false, boolean>(p, vals[0] > vals[1], v.loc, booleanIntoDataStore);
          const vals2 = Expr.extractStringValues(e_.left.data, e_.right.data);
          if (vals2 !== null) {
            const ord = storeRefAsPtr<Pinned<EString>>(vals2[0])!.order(storeRefGet(vals2[1]));
            return newExpr<TYPESCRIPT, false, boolean>(p, ord === 1, v.loc, booleanIntoDataStore);
          }
        }
        break;
      case Code.BinLe:
        if (p.shouldFoldTypescriptConstantExpressions) {
          const vals = Expr.extractNumericValuesInSafeRange(e_.left.data, e_.right.data);
          if (vals !== null) return newExpr<TYPESCRIPT, false, boolean>(p, vals[0] <= vals[1], v.loc, booleanIntoDataStore);
          const vals2 = Expr.extractStringValues(e_.left.data, e_.right.data);
          if (vals2 !== null) {
            const ord = storeRefAsPtr<Pinned<EString>>(vals2[0])!.order(storeRefGet(vals2[1]));
            return newExpr<TYPESCRIPT, false, boolean>(p, ord === 0 || ord < 0, v.loc, booleanIntoDataStore);
          }
        }
        break;
      case Code.BinGe:
        if (p.shouldFoldTypescriptConstantExpressions) {
          const vals = Expr.extractNumericValuesInSafeRange(e_.left.data, e_.right.data);
          if (vals !== null) return newExpr<TYPESCRIPT, false, boolean>(p, vals[0] >= vals[1], v.loc, booleanIntoDataStore);
          const vals2 = Expr.extractStringValues(e_.left.data, e_.right.data);
          if (vals2 !== null) {
            const ord = storeRefAsPtr<Pinned<EString>>(vals2[0])!.order(storeRefGet(vals2[1]));
            return newExpr<TYPESCRIPT, false, boolean>(p, ord === 0 || ord > 0, v.loc, booleanIntoDataStore);
          }
        }
        break;
      case Code.BinAssign: {
        // ---------------------------------------------------------------------------------------------------
        // Optionally preserve the name
        const data = e_.left.data;
        if (data.kind === DataKind.EIdentifier) {
          const ident = data.value;
          const name = p.symbols.room[refInnerIndex(ident)].originalName;
          e_.right = maybeKeepExprSymbolName(p, e_.right, name, wasAnonymousNamedExpr);
        }
        break;
      }
      case Code.BinNullishCoalescingAssign:
      case Code.BinLogicalOrAssign: {
        // Special case `{}.field ??= value` to minify to `value`
        // This optimization is specifically to target this pattern in HMR:
        //    `import.meta.hot.data.etc ??= init()`
        const dot = dataEDot(e_.left.data);
        if (dot !== null) {
          const obj = dataEObject(storeRefAsPtr<Pinned<Dot>>(dot)!.target.data);
          if (obj !== null) {
            if (vecLenU32(storeRefAsPtr<EObject>(obj)!.properties) === 0) {
              if (!boxU8sEqPartialEq(storeRefAsPtr<Pinned<Dot>>(dot)!.name, letters("__proto__"))) return e_.right;
            }
          }
        }
        break;
      }
    }
    // Same arena slot — re-wrap the handle.
    return new Expr(v.loc, { kind: DataKind.EBinary, value: eHandle });
  }

  static checkAndPrepare<TYPESCRIPT extends boolean>(v: Pinned<BinaryExpressionVisitor>, p: P<TYPESCRIPT, false>): Expr | null {
    // Snapshot the `Copy` arena handle before taking the working `&mut`
    // via `StoreRef::DerefMut`, so the early-return re-wrap below does not
    // overlap `e_`'s borrow of `v.e`.
    const eHandle = v.e;
    const e_ = storeRefAsPtr<Pinned<Binary>>(v.e)!;
    const data = e_.left.data;
    if (data.kind === DataKind.EPrivateIdentifier) {
      let private_ = data.value;
      // Special-case private identifiers
      if (e_.op === Code.BinIn) {
        const name = loadNameFromRef(p, private_);
        const result = unfailing(() => findSymbol(p, e_.left.loc, name), ThrownJsParserErrorError);
        private_ = result.ref;
        // Unlike regular identifiers, there are no unbound private identifiers
        const kind = p.symbols.room[refInnerIndex(result.ref)].kind;
        if (!AstSymbol.isKindPrivate(kind)) {
          const r = new Range(e_.left.loc, name.length);
          pLog(p).addRangeErrorFmt(p.source, r, `Private name "${asUtf8(name)}" must be declared in an enclosing class`);
        }
        const ref = new Ref<Expr>(e_.right);
        visitExpr(p, ref);
        e_.right = ref.value;
        e_.left = new Expr(e_.left.loc, { kind: DataKind.EPrivateIdentifier, value: private_ });
        // privateSymbolNeedsToBeLowered
        return new Expr(v.loc, { kind: DataKind.EBinary, value: eHandle });
      }
    }
    v.leftUsedAs = usedAsFrom(codeBinaryAssignTarget(e_.op));
    return null;
  }
}
