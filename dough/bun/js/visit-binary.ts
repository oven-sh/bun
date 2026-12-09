import { bytesOf, display, isText } from "../rust/bytes.ts";
import { innerIndex } from "./base/ref.ts";
import { FoldStringAdditionKind, foldStringAddition } from "./ast-fold-string-addition.ts";
import { Sym, SymbolKind } from "./ast-symbol.ts";
import { findSymbol } from "./scan-symbols.ts";
import { OpCode, opCodeBinaryAssignTarget } from "./ast-op.ts";
import { SideEffects, sideEffectsIsPrimitiveToReorder, sideEffectsSimplifyUnusedExpr } from "./scan-side-effects.ts";
import { sideEffectsToBoolean, sideEffectsToNullOrUndefined } from "./scan-side-effects-2.ts";
import { SourceRange } from "./ast.ts";
import type { Loc } from "./ast.ts";
import { EBinary } from "./ast-e.ts";
import type { EPrivateIdentifier } from "./ast-e.ts";
import { EString } from "./ast-e-2.ts";
import { Expr, ExprTag } from "./ast-expr.ts";
import type { ExprData } from "./ast-expr.ts";
import { exprDataEBinary, exprDataEDot, exprDataEObject } from "./ast-expr-2.ts";
import { Equality, exprDataEqlPLooseEql, exprDataEqlPStrictEql } from "./ast-expr-3.ts";
import { UsedAs } from "./parser-parser.ts";
import { usedAsFrom } from "./parser-parser-2.ts";
import { floatToInt32 } from "./parser-parser-3.ts";
import { visitExpr } from "./visit-expr.ts";
import { P } from "./parser-p.ts";
import {
  ignoreNamespaceLocalTestUse,
  loadNameFromRef,
  newExprEBinary,
  newExprEBoolean,
  newExprENull,
  newExprENumber,
  newExprEString,
} from "./parser-p-3.ts";
import { maybeKeepExprSymbolName } from "./parser-p-8.ts";
import { ignoreUsage, ignoreUsageOfRuntimeRequire, valueForImportMetaMain } from "./parser-p-9.ts";
import { pow } from "./ast-nodes.ts";

const BYTES_UNDEFINED = bytesOf("undefined");
const BYTES_U = bytesOf("u");

/**
 * Try to optimize "typeof x === 'undefined'" to "typeof x > 'u'" or similar
 * Returns the optimized expression if successful, None otherwise
 */
function tryOptimizeTypeofUndefined(e: EBinary, p: P, replacementOp: OpCode): Expr | null {
  if (p.options.features.isLibrary) return null;
  // Check if this is a typeof comparison with "undefined"
  let it: [Expr, Expr, boolean];
  exprs: {
    // Try left side as typeof, right side as string
    const data = e.left.data;
    if (data.kind === ExprTag.EUnary) {
      const unary = data.value;
      if (unary.op === OpCode.UnTypeof) {
        const data2 = e.right.data;
        if (data2.kind === ExprTag.EString) {
          const s = data2.value;
          if (s.eqlComptime(BYTES_UNDEFINED)) {
            it = [e.left, e.right, false];
            break exprs;
          }
        }
        return null;
      }
    }
    // Try right side as typeof, left side as string
    const data2 = e.right.data;
    if (data2.kind === ExprTag.EUnary) {
      const unary2 = data2.value;
      if (unary2.op === OpCode.UnTypeof) {
        const data3 = e.left.data;
        if (data3.kind === ExprTag.EString) {
          const s = data3.value;
          if (s.eqlComptime(BYTES_UNDEFINED)) {
            it = [e.right, e.left, true];
            break exprs;
          }
        }
        return null;
      }
    }
    return null;
  }
  const [typeofExpr, stringExpr, flipComparison] = it;
  // Create new string with "u"
  const uString = newExprEString(p, EString.fromStatic(BYTES_U), stringExpr.loc);
  // Create the optimized comparison
  const left = flipComparison ? uString : typeofExpr;
  const right = flipComparison ? typeofExpr : uString;
  return newExprEBinary(p, new EBinary(left, right, replacementOp), e.left.loc);
}

function dataEql<STRICT extends Exact<boolean>>(strict: STRICT, left: ExprData, right: ExprData, p: P): Equality {
  "use inline";
  if (strict) return exprDataEqlPStrictEql(left, right, p);
  return exprDataEqlPLooseEql(left, right, p);
}

export class BinaryExpressionVisitor implements Value {
  constructor(
    /**
     * Arena handle to the in-place `E::Binary` node.
     * `StoreRef` is the safe arena back-reference: `Copy` + `Deref`/`DerefMut`
     * encapsulate the AST-store invariant, so call sites need no raw-pointer
     * round-trip to forge an `'arena` borrow.
     */
    public e: EBinary,
    readonly loc: Loc,
    public leftUsedAs: UsedAs,
  ) {}

  static visitRightAndFinish(v: BinaryExpressionVisitor, p: P): Expr {
    // `v.e: StoreRef<E::Binary>` is the safe arena back-reference (Copy).
    // Snapshot the handle for the identity check / tail re-wrap, then take
    // the working `&mut` via `StoreRef::DerefMut` — the arena-backref
    // invariant is encapsulated there. The borrow is on the `v.e` field
    // only, so `v.loc` reads below split-borrow cleanly.
    const eHandle = v.e;
    const ePtr = eHandle;
    const e = v.e;
    const it = p.calledBinary;
    const isCallTarget = it !== null && it === ePtr;
    const wasAnonymousNamedExpr = e.right.isAnonymousNamed();
    const prevDecoratorClassName = p.decoratorClassName;
    // Propagate name for anonymous decorated class expressions in assignments
    if (e.op === OpCode.BinAssign && wasAnonymousNamedExpr) {
      const data = e.right.data;
      if (data.kind === ExprTag.EClass) {
        const class_ = data.value;
        if (class_.shouldLowerStandardDecorators) {
          const data2 = e.left.data;
          if (data2.kind === ExprTag.EIdentifier) {
            const ident = data2.value;
            p.decoratorClassName = loadNameFromRef(p, ident);
          }
        }
      }
    }
    // Mark the control flow as dead if the branch is never taken
    switch (e.op) {
      case OpCode.BinLogicalOr: {
        const it2 = sideEffectsToBoolean(p, e.left.data);
        if (it2 !== null && it2.value) {
          // "true || dead"
          const old = p.isControlFlowDead;
          p.isControlFlowDead = true;
          e.right = visitExpr(p, e.right);
          p.isControlFlowDead = old;
        } else {
          e.right = visitExpr(p, e.right);
        }
        break;
      }
      case OpCode.BinLogicalAnd: {
        const it2 = sideEffectsToBoolean(p, e.left.data);
        if (it2 !== null && !it2.value) {
          // "false && dead"
          const old = p.isControlFlowDead;
          p.isControlFlowDead = true;
          e.right = visitExpr(p, e.right);
          p.isControlFlowDead = old;
        } else {
          e.right = visitExpr(p, e.right);
        }
        break;
      }
      case OpCode.BinNullishCoalescing: {
        const it2 = sideEffectsToNullOrUndefined(p, e.left.data);
        if (it2 !== null && !it2.value) {
          // "notNullOrUndefined ?? dead"
          const old = p.isControlFlowDead;
          p.isControlFlowDead = true;
          e.right = visitExpr(p, e.right);
          p.isControlFlowDead = old;
        } else {
          e.right = visitExpr(p, e.right);
        }
        break;
      }
      default:
        e.right = visitExpr(p, e.right);
    }
    p.decoratorClassName = prevDecoratorClassName;
    // `ns && …` never yields the namespace (it is truthy); `ns == null` /
    // `ns !== undefined` only test it.
    if (e.op === OpCode.BinLogicalAnd) {
      ignoreNamespaceLocalTestUse(p, e.left);
    } else if (e.op === OpCode.BinLooseEq || e.op === OpCode.BinLooseNe || e.op === OpCode.BinStrictEq || e.op === OpCode.BinStrictNe) {
      const data = e.right.data;
      if (data.kind === ExprTag.ENull || data.kind === ExprTag.EUndefined) {
        ignoreNamespaceLocalTestUse(p, e.left);
      } else {
        const data2 = e.left.data;
        if (data2.kind === ExprTag.ENull || data2.kind === ExprTag.EUndefined) ignoreNamespaceLocalTestUse(p, e.right);
      }
    }
    // Always put constants on the right for equality comparisons to help
    // reduce the number of cases we have to check during pattern matching. We
    // can only reorder expressions that do not have any side effects.
    if (e.op === OpCode.BinLooseEq || e.op === OpCode.BinLooseNe || e.op === OpCode.BinStrictEq || e.op === OpCode.BinStrictNe) {
      if (sideEffectsIsPrimitiveToReorder(e.left.data) && !sideEffectsIsPrimitiveToReorder(e.right.data)) {
        const { left, right } = e;
        e.left = right;
        e.right = left;
      }
    }
    switch (e.op) {
      case OpCode.BinComma:
        if (p.options.features.minifySyntax) {
          // If e_.left is itself a comma, its .left was already simplified
          // by the previous unwind step; only simplify its .right to avoid
          // re-walking/reallocating the whole chain (O(n^2) arena blowup).
          let inner: EBinary;
          let simplifiedLeft: Expr | null;
          const data = e.left.data;
          if (data.kind === ExprTag.EBinary && ((inner = data.value), inner.op === OpCode.BinComma)) {
            const simplifiedRight = sideEffectsSimplifyUnusedExpr(p, inner.right);
            if (simplifiedRight !== null) {
              inner.right = simplifiedRight;
              simplifiedLeft = e.left;
            } else {
              simplifiedLeft = inner.left;
            }
          } else {
            simplifiedLeft = sideEffectsSimplifyUnusedExpr(p, e.left);
          }
          if (simplifiedLeft !== null) {
            if (simplifiedLeft.isEmpty()) return e.right;
            e.left = simplifiedLeft;
          } else if (isCallTarget && e.right.hasValueForThisInCall()) {
            // Keep the comma expression to strip "this" binding
            e.left = new Expr(e.left.loc, { kind: ExprTag.ENumber, value: 0 });
          } else {
            return e.right;
          }
        }
        break;
      case OpCode.BinLooseEq: {
        const dataEql2 = dataEql(false, e.left.data, e.right.data, p);
        switch (dataEql2) {
          case Equality.RequireMainAndModule:
            ignoreUsageOfRuntimeRequire(p);
            ignoreUsage(p, p.moduleRef);
            return valueForImportMetaMain(p, false, v.loc);
          case Equality.Equal:
            return newExprEBoolean(p, true, v.loc);
          case Equality.NotEqual:
            return newExprEBoolean(p, false, v.loc);
          case Equality.Unknown:
            break;
        }
        if (p.options.features.minifySyntax) {
          // "typeof x == 'undefined'" => "typeof x > 'u'"
          const optimized = tryOptimizeTypeofUndefined(e, p, OpCode.BinGt);
          if (optimized !== null) return optimized;
          // "x == void 0" => "x == null"
          const data = e.left.data;
          if (data.kind === ExprTag.EUndefined) {
            e.left = e.left.withData({ kind: ExprTag.ENull });
          } else {
            const data2 = e.right.data;
            if (data2.kind === ExprTag.EUndefined) e.right = e.right.withData({ kind: ExprTag.ENull });
          }
        }
        break;
      }
      case OpCode.BinStrictEq: {
        const dataEql2 = dataEql(true, e.left.data, e.right.data, p);
        switch (dataEql2) {
          case Equality.RequireMainAndModule:
            ignoreUsage(p, p.moduleRef);
            ignoreUsageOfRuntimeRequire(p);
            return valueForImportMetaMain(p, false, v.loc);
          case Equality.Equal:
            return newExprEBoolean(p, true, v.loc);
          case Equality.NotEqual:
            return newExprEBoolean(p, false, v.loc);
          case Equality.Unknown:
            break;
        }
        if (p.options.features.minifySyntax) {
          const optimized = tryOptimizeTypeofUndefined(e, p, OpCode.BinGt);
          if (optimized !== null) return optimized;
        }
        break;
      }
      case OpCode.BinLooseNe: {
        const dataEql2 = dataEql(false, e.left.data, e.right.data, p);
        switch (dataEql2) {
          case Equality.RequireMainAndModule:
            ignoreUsage(p, p.moduleRef);
            ignoreUsageOfRuntimeRequire(p);
            return valueForImportMetaMain(p, true, v.loc);
          case Equality.Equal:
            return newExprEBoolean(p, false, v.loc);
          case Equality.NotEqual:
            return newExprEBoolean(p, true, v.loc);
          case Equality.Unknown:
            break;
        }
        if (p.options.features.minifySyntax) {
          const optimized = tryOptimizeTypeofUndefined(e, p, OpCode.BinLt);
          if (optimized !== null) return optimized;
        }
        // "x != void 0" => "x != null"
        const data = e.right.data;
        if (data.kind === ExprTag.EUndefined) e.right = newExprENull(p, e.right.loc);
        break;
      }
      case OpCode.BinStrictNe: {
        const dataEql2 = dataEql(true, e.left.data, e.right.data, p);
        switch (dataEql2) {
          case Equality.RequireMainAndModule:
            ignoreUsage(p, p.moduleRef);
            ignoreUsageOfRuntimeRequire(p);
            return valueForImportMetaMain(p, true, v.loc);
          case Equality.Equal:
            return newExprEBoolean(p, false, v.loc);
          case Equality.NotEqual:
            return newExprEBoolean(p, true, v.loc);
          case Equality.Unknown:
            break;
        }
        if (p.options.features.minifySyntax) {
          const optimized = tryOptimizeTypeofUndefined(e, p, OpCode.BinLt);
          if (optimized !== null) return optimized;
        }
        break;
      }
      case OpCode.BinNullishCoalescing: {
        const nullOrUndefined = sideEffectsToNullOrUndefined(p, e.left.data);
        if (nullOrUndefined !== null) {
          if (!nullOrUndefined.value) return e.left;
          if (nullOrUndefined.sideEffects === SideEffects.NoSideEffects) {
            // "(null ?? fn)()" => "fn()"
            // "(null ?? this.fn)" => "this.fn"
            // "(null ?? this.fn)()" => "(0, this.fn)()"
            if (isCallTarget && e.right.hasValueForThisInCall())
              return new Expr(e.left.loc, { kind: ExprTag.ENumber, value: 0 }).joinWithComma(e.right);
            return e.right;
          }
        }
        break;
      }
      case OpCode.BinLogicalOr: {
        const sideEffects = sideEffectsToBoolean(p, e.left.data);
        if (sideEffects !== null) {
          if (sideEffects.value) return e.left;
          if (sideEffects.sideEffects === SideEffects.NoSideEffects) {
            // "(0 || fn)()" => "fn()"
            // "(0 || this.fn)" => "this.fn"
            // "(0 || this.fn)()" => "(0, this.fn)()"
            if (isCallTarget && e.right.hasValueForThisInCall())
              return new Expr(e.left.loc, { kind: ExprTag.ENumber, value: 0 }).joinWithComma(e.right);
            return e.right;
          }
        }
        break;
      }
      case OpCode.BinLogicalAnd: {
        const sideEffects = sideEffectsToBoolean(p, e.left.data);
        if (sideEffects !== null) {
          if (!sideEffects.value) return e.left;
          if (sideEffects.sideEffects === SideEffects.NoSideEffects) {
            // "(1 && fn)()" => "fn()"
            // "(1 && this.fn)" => "this.fn"
            // "(1 && this.fn)()" => "(0, this.fn)()"
            if (isCallTarget && e.right.hasValueForThisInCall())
              return new Expr(e.left.loc, { kind: ExprTag.ENumber, value: 0 }).joinWithComma(e.right);
            return e.right;
          }
        }
        break;
      }
      case OpCode.BinAdd:
        if (p.shouldFoldTypescriptConstantExpressions) {
          const vals = Expr.extractNumericValues(e.left.data, e.right.data);
          if (vals !== null) return newExprENumber(p, vals[0] + vals[1], v.loc);
          // "'abc' + 'xyz'" => "'abcxyz'"
          const res = foldStringAddition(e.left, e.right, FoldStringAdditionKind.Normal);
          if (res !== null) return res;
          // "(x + 'abc') + 'xyz'" => "'abcxyz'"
          const left = exprDataEBinary(e.left.data);
          if (left !== null) {
            if (left.op === OpCode.BinAdd) {
              const result = foldStringAddition(left.right, e.right, FoldStringAdditionKind.NestedLeft);
              if (result !== null) return newExprEBinary(p, new EBinary(left.left, result, OpCode.BinAdd), e.left.loc);
            }
          }
        }
        break;
      case OpCode.BinSub:
        if (p.shouldFoldTypescriptConstantExpressions) {
          const vals = Expr.extractNumericValues(e.left.data, e.right.data);
          if (vals !== null) return newExprENumber(p, vals[0] - vals[1], v.loc);
        }
        break;
      case OpCode.BinMul:
        if (p.shouldFoldTypescriptConstantExpressions) {
          const vals = Expr.extractNumericValues(e.left.data, e.right.data);
          if (vals !== null) return newExprENumber(p, vals[0] * vals[1], v.loc);
        }
        break;
      case OpCode.BinDiv:
        if (p.shouldFoldTypescriptConstantExpressions) {
          const vals = Expr.extractNumericValues(e.left.data, e.right.data);
          if (vals !== null) return newExprENumber(p, vals[0] / vals[1], v.loc);
        }
        break;
      case OpCode.BinRem:
        if (p.shouldFoldTypescriptConstantExpressions) {
          const vals = Expr.extractNumericValues(e.left.data, e.right.data);
          if (vals !== null) return newExprENumber(p, vals[0] % vals[1], v.loc);
        }
        break;
      case OpCode.BinPow:
        if (p.shouldFoldTypescriptConstantExpressions) {
          const vals = Expr.extractNumericValues(e.left.data, e.right.data);
          if (vals !== null) return newExprENumber(p, pow(vals[0], vals[1]), v.loc);
        }
        break;
      case OpCode.BinShl:
        if (p.shouldFoldTypescriptConstantExpressions) {
          const vals = Expr.extractNumericValues(e.left.data, e.right.data);
          if (vals !== null) {
            const left = floatToInt32(vals[0]);
            const right = (floatToInt32(vals[1]) >>> 0) % 32;
            const result = left << right;
            return newExprENumber(p, result, v.loc);
          }
        }
        break;
      case OpCode.BinShr:
        if (p.shouldFoldTypescriptConstantExpressions) {
          const vals = Expr.extractNumericValues(e.left.data, e.right.data);
          if (vals !== null) {
            const left = floatToInt32(vals[0]);
            const right = (floatToInt32(vals[1]) >>> 0) % 32;
            // wrapping_shr on i32 is an arithmetic shift right
            const result = left >> right;
            return newExprENumber(p, result, v.loc);
          }
        }
        break;
      case OpCode.BinUShr:
        if (p.shouldFoldTypescriptConstantExpressions) {
          const vals = Expr.extractNumericValues(e.left.data, e.right.data);
          if (vals !== null) {
            const left = floatToInt32(vals[0]) >>> 0;
            const right = (floatToInt32(vals[1]) >>> 0) % 32;
            const result = left >>> right;
            return newExprENumber(p, result, v.loc);
          }
        }
        break;
      case OpCode.BinBitwiseAnd:
        if (p.shouldFoldTypescriptConstantExpressions) {
          const vals = Expr.extractNumericValues(e.left.data, e.right.data);
          if (vals !== null) return newExprENumber(p, floatToInt32(vals[0]) & floatToInt32(vals[1]), v.loc);
        }
        break;
      case OpCode.BinBitwiseOr:
        if (p.shouldFoldTypescriptConstantExpressions) {
          const vals = Expr.extractNumericValues(e.left.data, e.right.data);
          if (vals !== null) return newExprENumber(p, floatToInt32(vals[0]) | floatToInt32(vals[1]), v.loc);
        }
        break;
      case OpCode.BinBitwiseXor:
        if (p.shouldFoldTypescriptConstantExpressions) {
          const vals = Expr.extractNumericValues(e.left.data, e.right.data);
          if (vals !== null) return newExprENumber(p, floatToInt32(vals[0]) ^ floatToInt32(vals[1]), v.loc);
        }
        break;
      case OpCode.BinLt:
        if (p.shouldFoldTypescriptConstantExpressions) {
          const vals = Expr.extractNumericValuesInSafeRange(e.left.data, e.right.data);
          if (vals !== null) return newExprEBoolean(p, vals[0] < vals[1], v.loc);
          const vals2 = Expr.extractStringValues(e.left.data, e.right.data);
          if (vals2 !== null) {
            const ord = vals2[0].order(vals2[1]);
            return newExprEBoolean(p, ord === -1, v.loc);
          }
        }
        break;
      case OpCode.BinGt:
        if (p.shouldFoldTypescriptConstantExpressions) {
          const vals = Expr.extractNumericValuesInSafeRange(e.left.data, e.right.data);
          if (vals !== null) return newExprEBoolean(p, vals[0] > vals[1], v.loc);
          const vals2 = Expr.extractStringValues(e.left.data, e.right.data);
          if (vals2 !== null) {
            const ord = vals2[0].order(vals2[1]);
            return newExprEBoolean(p, ord === 1, v.loc);
          }
        }
        break;
      case OpCode.BinLe:
        if (p.shouldFoldTypescriptConstantExpressions) {
          const vals = Expr.extractNumericValuesInSafeRange(e.left.data, e.right.data);
          if (vals !== null) return newExprEBoolean(p, vals[0] <= vals[1], v.loc);
          const vals2 = Expr.extractStringValues(e.left.data, e.right.data);
          if (vals2 !== null) {
            const ord = vals2[0].order(vals2[1]);
            return newExprEBoolean(p, ord === 0 || ord === -1, v.loc);
          }
        }
        break;
      case OpCode.BinGe:
        if (p.shouldFoldTypescriptConstantExpressions) {
          const vals = Expr.extractNumericValuesInSafeRange(e.left.data, e.right.data);
          if (vals !== null) return newExprEBoolean(p, vals[0] >= vals[1], v.loc);
          const vals2 = Expr.extractStringValues(e.left.data, e.right.data);
          if (vals2 !== null) {
            const ord = vals2[0].order(vals2[1]);
            return newExprEBoolean(p, ord === 0 || ord === 1, v.loc);
          }
        }
        break;
      case OpCode.BinAssign: {
        const data = e.left.data;
        if (data.kind === ExprTag.EIdentifier) {
          const ident = data.value;
          const name = p.symbols[innerIndex(ident)].originalName;
          e.right = maybeKeepExprSymbolName(p, e.right, name, wasAnonymousNamedExpr);
        }
        break;
      }
      case OpCode.BinNullishCoalescingAssign:
      case OpCode.BinLogicalOrAssign: {
        const dot = exprDataEDot(e.left.data);
        if (dot !== null) {
          const obj = exprDataEObject(dot.target.data);
          if (obj !== null) if (obj.properties.length === 0) if (!isText(dot.name, "__proto__")) return e.right;
        }
        break;
      }
    }
    return new Expr(v.loc, { kind: ExprTag.EBinary, value: eHandle });
  }

  static checkAndPrepare(v: BinaryExpressionVisitor, p: P): Expr | null {
    // Snapshot the `Copy` arena handle before taking the working `&mut`
    // via `StoreRef::DerefMut`, so the early-return re-wrap below does not
    // overlap `e_`'s borrow of `v.e`.
    const { e: eHandle, e } = v;
    const data = e.left.data;
    if (data.kind === ExprTag.EPrivateIdentifier) {
      let private_: EPrivateIdentifier = data.value;
      if (e.op === OpCode.BinIn) {
        const name = loadNameFromRef(p, private_);
        const result = findSymbol(p, e.left.loc, name);
        private_ = result.ref;
        // Unlike regular identifiers, there are no unbound private identifiers
        const kind: SymbolKind = p.symbols[innerIndex(result.ref)].kind;
        if (!Sym.isKindPrivate(kind)) {
          const r = new SourceRange(e.left.loc, name.length);
          p.log.error(p.source, r, `Private name "${display(name)}" must be declared in an enclosing class`);
        }
        e.right = visitExpr(p, e.right);
        e.left = new Expr(e.left.loc, { kind: ExprTag.EPrivateIdentifier, value: private_ });
        // privateSymbolNeedsToBeLowered
        return new Expr(v.loc, { kind: ExprTag.EBinary, value: eHandle });
      }
    }
    v.leftUsedAs = usedAsFrom(opCodeBinaryAssignTarget(e.op));
    return null;
  }
}
