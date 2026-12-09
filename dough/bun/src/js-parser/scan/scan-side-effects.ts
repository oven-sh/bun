"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../rust/core.ts";
import { Vec, pinned, roomy } from "../../../rust/vec.ts";
import { letters, rawEquals, subarray } from "dough";
import { type BArray, BKind, type BObject } from "../../ast/b.ts";
import type { Binding } from "../../ast/binding.ts";
import {
  BigInt,
  Binary,
  type Call,
  CallUnwrap,
  type Dot,
  type EArray,
  type EObject,
  EString,
  type If as AstEIf,
  type InlinedEnum,
  Missing,
  type New,
  SpecialKind,
  UNARY_FLAGS_WAS_ORIGINALLY_TYPEOF_IDENTIFIER,
  type Unary,
  identifierCanBeRemovedIfUnused,
  identifierMustKeepDueToWithStmt,
  newNumber,
} from "../../ast/e.ts";
import {
  type Data,
  DataKind as AstExprDataKind,
  EXPR_EMPTY,
  Expr,
  PrimitiveType,
  dataIsSafeToString,
  dataKnownPrimitive,
  dataToFiniteNumber,
  dataToNumber,
  dataToTypeof,
  getValueOfData_11,
  getValueOfData_5,
  numberIntoDataStore,
} from "../../ast/expr.ts";
import { Decl, PropertyKind } from "../../ast/g.ts";
import { LOC_EMPTY, type Loc, Property as AstProperty, refInnerIndex } from "../../ast/index.ts";
import { storeRefAsPtr } from "../../ast/nodes.ts";
import { Code } from "../../ast/op.ts";
import {
  type Block,
  type DoWhile,
  type For,
  type ForIn,
  type ForOf,
  type If as AstSIf,
  Kind as AstSKind,
  type Label,
  type Local,
  type Try,
  type While,
} from "../../ast/s.ts";
import { DataKind as AstStmtDataKind, type Stmt } from "../../ast/stmt.ts";
import { Kind as AstSymbolKind } from "../../ast/symbol.ts";
import { vecAt, vecLenU32, vecMut, vecShrinkRetainingCapacity, vecSliceMut } from "../../collections/vec-ext.ts";
import { ownIntoDataStore } from "../../common/traits.ts";
import { newExpr, reportStackOverflow } from "../p.ts";
import type { P } from "../parse/index.ts";
import { vecFromIter2 } from "../../model/alloc/ast-alloc.ts";
import { isSafeToRecurse } from "../../model/core/util.ts";

export const enum SideEffects {
  CouldHaveSideEffects,
  NoSideEffects,
}

export class Known implements Value {
  constructor(
    readonly value: boolean,
    readonly sideEffects: SideEffects,
  ) {}
}

export function sideEffectsCanChangeStrictToLoose(lhs: Data, rhs: Data): boolean {
  "use inline";
  const left = dataKnownPrimitive(lhs);
  const right = dataKnownPrimitive(rhs);
  return left === right && left !== PrimitiveType.Unknown && (left as PrimitiveType) !== PrimitiveType.Mixed;
}

export function sideEffectsSimplifyBoolean_38<TS extends boolean>(p: P<TS, false>, expr: Expr): Expr {
  "use inline";
  if (!p.options.features.deadCodeElimination) return expr;
  let result = expr;
  const ref = new Ref<Expr>(result);
  sideEffectsSimplifyBoolean_50(p, ref);
  result = ref.value;
  return result;
}

function sideEffectsSimplifyBoolean_50<TS extends boolean>(p: P<TS, false>, expr: Ref<Expr>): void {
  for (;;) {
    const data = expr.value.data;
    if (data.kind === AstExprDataKind.EUnary) {
      if (storeRefAsPtr<Pinned<Unary>>(getValueOfData_11(expr.value.data))!.op === Code.UnNot) {
        // "!!a" => "a"
        const data = storeRefAsPtr<Pinned<Unary>>(getValueOfData_11(expr.value.data))!.value.data;
        if (data.kind === AstExprDataKind.EUnary) {
          const inner = data.value;
          if (storeRefAsPtr<Pinned<Unary>>(inner)!.op === Code.UnNot) {
            expr.value = storeRefAsPtr<Pinned<Unary>>(inner)!.value;
            continue;
          }
        }
        const unary = storeRefAsPtr<Pinned<Unary>>(getValueOfData_11(expr.value.data))!;
        const ref = new Ref<Expr>(unary.value);
        sideEffectsSimplifyBoolean_50(p, ref);
        unary.value = ref.value;
      }
    } else if (data.kind === AstExprDataKind.EBinary) {
      const op = storeRefAsPtr<Pinned<Binary>>(getValueOfData_5(expr.value.data))!.op;
      if (op === Code.BinLogicalAnd) {
        const effects = sideEffectsToBoolean(p, storeRefAsPtr<Pinned<Binary>>(getValueOfData_5(expr.value.data))!.right.data);
        if (effects !== null) {
          if (effects.value && effects.sideEffects === SideEffects.NoSideEffects) {
            // "if (anything && truthyNoSideEffects)" => "if (anything)"
            expr.value = storeRefAsPtr<Pinned<Binary>>(getValueOfData_5(expr.value.data))!.left;
            continue;
          }
        }
      } else if (op === Code.BinLogicalOr) {
        const effects = sideEffectsToBoolean(p, storeRefAsPtr<Pinned<Binary>>(getValueOfData_5(expr.value.data))!.right.data);
        if (effects !== null) {
          if (!effects.value && (effects.sideEffects as SideEffects) === SideEffects.NoSideEffects) {
            // "if (anything || falsyNoSideEffects)" => "if (anything)"
            expr.value = storeRefAsPtr<Pinned<Binary>>(getValueOfData_5(expr.value.data))!.left;
            continue;
          }
        }
      }
    }
    return;
  }
}

export function sideEffectsToNumber(data: Data): number | null {
  return dataToNumber(data);
}

export function sideEffectsTypeof(data: Data): Bytes | null {
  return dataToTypeof(data);
}

export function sideEffectsIsPrimitiveToReorder(data: Data): boolean {
  switch (data.kind) {
    case AstExprDataKind.ENull:
    case AstExprDataKind.EUndefined:
    case AstExprDataKind.EString:
    case AstExprDataKind.EBoolean:
    case AstExprDataKind.EBranchBoolean:
    case AstExprDataKind.ENumber:
    case AstExprDataKind.EBigInt:
    case AstExprDataKind.EInlinedEnum:
    case AstExprDataKind.ERequireMain:
      return true;
    default:
      return false;
  }
}

export function sideEffectsSimplifyUnusedExpr<TS extends boolean>(p: P<TS, false>, expr: Expr): Expr | null {
  if (!p.options.features.deadCodeElimination) {
    // The parser made every directive an `S.Directive`, so this string is not one. It
    // prints as a template literal: as a string at the head of a body it would be one.
    // The mark goes on a copy, because an inlined constant shares its node.
    const data = expr.data;
    if (data.kind === AstExprDataKind.EString) {
      const string_ = data.value;
      if (!storeRefAsPtr<Pinned<EString>>(string_)!.preferTemplate && !p.options.keepDirectives) {
        const copy_ = pinned(storeRefAsPtr<Pinned<EString>>(string_)!.shallowClone());
        copy_.preferTemplate = true;
        return newExpr(p, copy_, expr.loc, ownIntoDataStore);
      }
    }
    return expr;
  }
  if (!isSafeToRecurse(p.stackCheck) || p.reportedStackOverflow) {
    reportStackOverflow(p, expr.loc);
    return expr;
  }
  // `Expr`/`ExprData`/`StoreRef<_>` are all `Copy`. We match on
  // `expr.data` *by value* so `expr` itself is never borrowed across a
  // recursive `simplify_unused_expr(p, ..)` call. Mutations to boxed
  // payloads write through `StoreRef::DerefMut` into the arena, so they
  // persist even though the `StoreRef` binding is a local copy.
  const data = expr.data;
  switch (data.kind) {
    case AstExprDataKind.ENull:
    case AstExprDataKind.EUndefined:
    case AstExprDataKind.EMissing:
    case AstExprDataKind.EBoolean:
    case AstExprDataKind.EBranchBoolean:
    case AstExprDataKind.ENumber:
    case AstExprDataKind.EBigInt:
    case AstExprDataKind.EString:
    case AstExprDataKind.EThis:
    case AstExprDataKind.ERegExp:
    case AstExprDataKind.EFunction:
    case AstExprDataKind.EArrow:
    case AstExprDataKind.EImportMeta:
    case AstExprDataKind.EInlinedEnum:
      return null;
    case AstExprDataKind.EDot: {
      const dot = data.value;
      if (storeRefAsPtr<Pinned<Dot>>(dot)!.canBeRemovedIfUnused) return null;
      break;
    }
    case AstExprDataKind.EIdentifier: {
      const ident = data.value;
      if (identifierMustKeepDueToWithStmt(ident)) return expr;
      if (identifierCanBeRemovedIfUnused(ident) || p.symbols.room[refInnerIndex(ident)].kind !== AstSymbolKind.Unbound) return null;
      break;
    }
    case AstExprDataKind.EIf: {
      const ternary = data.value;
      const yes = storeRefAsPtr<Pinned<AstEIf>>(ternary)!.yes;
      const next = sideEffectsSimplifyUnusedExpr(p, yes) ?? yes.toEmpty();
      storeRefAsPtr<Pinned<AstEIf>>(ternary)!.yes = next;
      const no = storeRefAsPtr<Pinned<AstEIf>>(ternary)!.no;
      const nextEmpty = sideEffectsSimplifyUnusedExpr(p, no) ?? no.toEmpty();
      storeRefAsPtr<Pinned<AstEIf>>(ternary)!.no = nextEmpty;
      // "foo() ? 1 : 2" => "foo()"
      if (storeRefAsPtr<Pinned<AstEIf>>(ternary)!.yes.isEmpty() && storeRefAsPtr<Pinned<AstEIf>>(ternary)!.no.isEmpty())
        return sideEffectsSimplifyUnusedExpr(p, storeRefAsPtr<Pinned<AstEIf>>(ternary)!.test);
      // "foo() ? 1 : bar()" => "foo() || bar()"
      if (storeRefAsPtr<Pinned<AstEIf>>(ternary)!.yes.isEmpty())
        return Expr.joinWithLeftAssociativeOp(
          Code.BinLogicalOr,
          storeRefAsPtr<Pinned<AstEIf>>(ternary)!.test,
          storeRefAsPtr<Pinned<AstEIf>>(ternary)!.no,
        );
      // "foo() ? bar() : 2" => "foo() && bar()"
      if (storeRefAsPtr<Pinned<AstEIf>>(ternary)!.no.isEmpty())
        return Expr.joinWithLeftAssociativeOp(
          Code.BinLogicalAnd,
          storeRefAsPtr<Pinned<AstEIf>>(ternary)!.test,
          storeRefAsPtr<Pinned<AstEIf>>(ternary)!.yes,
        );
      break;
    }
    case AstExprDataKind.EUnary: {
      const un = data.value;
      // These operators must not have any type conversions that can execute code
      // such as "toString" or "valueOf". They must also never throw any exceptions.
      const op = storeRefAsPtr<Pinned<Unary>>(un)!.op;
      if (op === Code.UnVoid || op === Code.UnNot) return sideEffectsSimplifyUnusedExpr(p, storeRefAsPtr<Pinned<Unary>>(un)!.value);
      if (op === Code.UnTypeof) {
        // "typeof x" must not be transformed into if "x" since doing so could
        // cause an exception to be thrown. Instead we can just remove it since
        // "typeof x" is special-cased in the standard to never throw.
        const data = storeRefAsPtr<Pinned<Unary>>(un)!.value.data;
        if (
          data.kind === AstExprDataKind.EIdentifier &&
          (storeRefAsPtr<Pinned<Unary>>(un)!.flags & UNARY_FLAGS_WAS_ORIGINALLY_TYPEOF_IDENTIFIER) !== 0
        )
          return null;
        return sideEffectsSimplifyUnusedExpr(p, storeRefAsPtr<Pinned<Unary>>(un)!.value);
      }
      break;
    }
    case AstExprDataKind.ECall: {
      const call = data.value;
      // A call that has been marked "__PURE__" can be removed if all arguments
      // can be removed. The annotation causes us to ignore the target.
      if (storeRefAsPtr<Pinned<Call>>(call)!.canBeUnwrappedIfUnused !== CallUnwrap.Never) {
        if (vecLenU32(storeRefAsPtr<Pinned<Call>>(call)!.args) > 0) {
          const joined = sideEffectsJoinAllSimplified(p, storeRefAsPtr<Pinned<Call>>(call)!.args.all());
          if (joined !== null) {
            if (storeRefAsPtr<Pinned<Call>>(call)!.canBeUnwrappedIfUnused === CallUnwrap.IfUnusedAndToStringSafe) {
              // For now, only support this for 1 argument.
              if (dataIsSafeToString(joined.data)) return null;
            }
          }
          return joined;
        }
        return null;
      }
      break;
    }
    case AstExprDataKind.ENew: {
      const call = data.value;
      // A call that has been marked "__PURE__" can be removed if all arguments
      // can be removed. The annotation causes us to ignore the target.
      if (storeRefAsPtr<Pinned<New>>(call)!.canBeUnwrappedIfUnused !== CallUnwrap.Never) {
        if (vecLenU32(storeRefAsPtr<Pinned<New>>(call)!.args) > 0) {
          const joined = sideEffectsJoinAllSimplified(p, storeRefAsPtr<Pinned<New>>(call)!.args.all());
          if (joined !== null) {
            if (storeRefAsPtr<Pinned<New>>(call)!.canBeUnwrappedIfUnused === CallUnwrap.IfUnusedAndToStringSafe) {
              // For now, only support this for 1 argument.
              if (dataIsSafeToString(joined.data)) return null;
            }
          }
          return joined;
        }
        return null;
      }
      break;
    }
    case AstExprDataKind.EBinary: {
      const bin = data.value;
      switch (storeRefAsPtr<Pinned<Binary>>(bin)!.op) {
        case Code.BinStrictEq:
        case Code.BinStrictNe:
        case Code.BinComma:
          // These operators must not have any type conversions that can execute code
          // such as "toString" or "valueOf". They must also never throw any exceptions.
          return sideEffectsSimplifyUnusedBinaryCommaExpr(p, expr);
        case Code.BinLooseEq:
        case Code.BinLooseNe:
        case Code.BinLt:
        case Code.BinGt:
        case Code.BinLe:
        case Code.BinGe: {
          // We can simplify "==" and "!=" even though they can call "toString" and/or
          // "valueOf" if we can statically determine that the types of both sides are
          // primitives. In that case there won't be any chance for user-defined
          // "toString" and/or "valueOf" to be called.
          if (
            sideEffectsIsPrimitiveWithSideEffects(
              p,
              storeRefAsPtr<Pinned<Binary>>(bin)!.left.loc,
              storeRefAsPtr<Pinned<Binary>>(bin)!.left.data,
            ) &&
            sideEffectsIsPrimitiveWithSideEffects(
              p,
              storeRefAsPtr<Pinned<Binary>>(bin)!.right.loc,
              storeRefAsPtr<Pinned<Binary>>(bin)!.right.data,
            )
          ) {
            const left = storeRefAsPtr<Pinned<Binary>>(bin)!.left;
            const right = storeRefAsPtr<Pinned<Binary>>(bin)!.right;
            const leftSimplified = sideEffectsSimplifyUnusedExpr(p, left);
            const rightSimplified = sideEffectsSimplifyUnusedExpr(p, right);
            // If both sides would be removed entirely, we can return null to remove the whole expression
            if (leftSimplified === null && rightSimplified === null) return null;
            // Otherwise, preserve at least the structure
            return (leftSimplified ?? left.toEmpty()).joinWithComma(rightSimplified ?? right.toEmpty());
          }
          const op = storeRefAsPtr<Pinned<Binary>>(bin)!.op;
          if (op === Code.BinLooseEq || op === Code.BinLooseNe) {
            // If one side is a number and the other side is a known primitive with side effects,
            // the number can be printed as `0` since the result being unused doesn't matter,
            // we only care to invoke the coercion.
            // We only do this optimization if the other side is a known primitive with side effects
            // to avoid corrupting shared nodes when the other side is an undefined identifier
            if (storeRefAsPtr<Pinned<Binary>>(bin)!.left.data.kind === AstExprDataKind.ENumber) {
              const next: Data = { kind: AstExprDataKind.ENumber, value: newNumber(0) };
              const binary = storeRefAsPtr<Pinned<Binary>>(bin)!;
              binary.left = binary.left.withData(next);
            } else {
              if (storeRefAsPtr<Pinned<Binary>>(bin)!.right.data.kind === AstExprDataKind.ENumber) {
                const next: Data = { kind: AstExprDataKind.ENumber, value: newNumber(0) };
                const binary = storeRefAsPtr<Pinned<Binary>>(bin)!;
                binary.right = binary.right.withData(next);
              }
            }
          }
          break;
        }
        case Code.BinLogicalAnd:
        case Code.BinLogicalOr:
        case Code.BinNullishCoalescing: {
          const right = storeRefAsPtr<Pinned<Binary>>(bin)!.right;
          const next = sideEffectsSimplifyUnusedExpr(p, right) ?? right.toEmpty();
          storeRefAsPtr<Pinned<Binary>>(bin)!.right = next;
          // Preserve short-circuit behavior: the left expression is only unused if
          // the right expression can be completely removed. Otherwise, the left
          // expression is important for the branch.
          if (storeRefAsPtr<Pinned<Binary>>(bin)!.right.isEmpty())
            return sideEffectsSimplifyUnusedExpr(p, storeRefAsPtr<Pinned<Binary>>(bin)!.left);
          break;
        }
      }
      break;
    }
    case AstExprDataKind.EObject: {
      const eObject = data.value;
      // Objects with "..." spread expressions can't be unwrapped because the
      // "..." triggers code evaluation via getters. In that case, just trim
      // the other items instead and leave the object expression there.
      const len = vecLenU32(storeRefAsPtr<EObject>(eObject)!.properties);
      let hasSpread: boolean = false;
      for (let i = 0; i < len; i++) {
        if (vecAt(storeRefAsPtr<EObject>(eObject)!.properties, i).kind === PropertyKind.Spread) {
          hasSpread = true;
          break;
        }
      }
      if (hasSpread) {
        // Spread properties must always be evaluated
        let end: usize = 0;
        for (let j = 0; j < len; j++) {
          const kind = vecAt(storeRefAsPtr<EObject>(eObject)!.properties, j).kind;
          if (kind !== PropertyKind.Spread) {
            const prevValue = vecAt(storeRefAsPtr<EObject>(eObject)!.properties, j).value!;
            const property = vecAt(storeRefAsPtr<EObject>(eObject)!.properties, j);
            const isComputed = (property.flags & (1 << AstProperty.IsComputed)) !== 0;
            const value = sideEffectsSimplifyUnusedExpr(p, prevValue);
            if (value !== null) {
              vecMut(storeRefAsPtr<EObject>(eObject)!.properties, j).value = value as Expr | null;
            } else {
              if (!isComputed) continue;
              const zero = newExpr(p, newNumber(0), prevValue.loc, numberIntoDataStore);
              vecMut(storeRefAsPtr<EObject>(eObject)!.properties, j).value = zero;
            }
          }
          const all = storeRefAsPtr<EObject>(eObject)!.properties;
          all.writeAt(
            end,
            subarray(all.room, j, j + 1).map(x => pinned(x.copy())),
          );
          end++;
        }
        vecShrinkRetainingCapacity(storeRefAsPtr<EObject>(eObject)!.properties, end);
        return expr;
      }
      let result: Expr = new Expr(expr.loc, { kind: AstExprDataKind.EMissing, value: new Missing() });
      // Otherwise, the object can be completely removed. We only need to keep any
      // object properties with side effects. Apply this simplification recursively.
      for (let i = 0; i < len; i++) {
        const flags = vecAt(storeRefAsPtr<EObject>(eObject)!.properties, i).flags;
        const key = vecAt(storeRefAsPtr<EObject>(eObject)!.properties, i).key;
        const value = vecAt(storeRefAsPtr<EObject>(eObject)!.properties, i).value;
        if ((flags & (1 << AstProperty.IsComputed)) !== 0) {
          // Make sure "ToString" is still evaluated on the key
          const keyExpr = key!;
          const right = newExpr(p, pinned(EString.default2()), keyExpr.loc, ownIntoDataStore);
          const bin = newExpr(p, pinned(new Binary(keyExpr, right, Code.BinAdd)), keyExpr.loc, ownIntoDataStore);
          result = result.joinWithComma(bin);
        }
        const v = value!;
        result = result.joinWithComma(sideEffectsSimplifyUnusedExpr(p, v) ?? v.toEmpty());
      }
      if (result.isMissing()) return null;
      return result;
    }
    case AstExprDataKind.EArray: {
      const arr = data.value;
      const len = vecLenU32(storeRefAsPtr<EArray>(arr)!.items);
      // Arrays with "..." spread expressions can't be unwrapped because the
      // "..." triggers code evaluation via iterators. In that case, just trim
      // the missing items instead and leave the array expression there.
      let hasSpread: boolean = false;
      for (let i = 0; i < len; i++) {
        if (vecAt(storeRefAsPtr<EArray>(arr)!.items, i).data.kind === AstExprDataKind.ESpread) {
          hasSpread = true;
          break;
        }
      }
      if (hasSpread) {
        const items = vecSliceMut(storeRefAsPtr<EArray>(arr)!.items);
        let end: usize = 0;
        for (let j = 0; j < len; j++) {
          if (items[j].data.kind !== AstExprDataKind.EMissing) {
            items[end] = items[j];
            end++;
          }
        }
        vecShrinkRetainingCapacity(storeRefAsPtr<EArray>(arr)!.items, end);
        return expr;
      }
      // Otherwise, the array can be completely removed. We only need to keep any
      // array items with side effects. Apply this simplification recursively.
      return sideEffectsJoinAllSimplified(p, storeRefAsPtr<EArray>(arr)!.items.all());
    }
  }
  return expr;
}

/**
 * Inline equivalent of `Expr.join_all_with_comma_callback(slice, p, simplify_unused_expr, _)`.
 * Hand-rolled because that helper takes `fn(&C, _)` and we need `&mut P` for the
 * recursive `simplify_unused_expr` call.
 */
function sideEffectsJoinAllSimplified<TS extends boolean>(p: P<TS, false>, items: Lasting<Expr[]>): Expr | null {
  const len = items.length;
  if (len === 0) return null;
  let result: Expr = new Expr(items[0].loc, { kind: AstExprDataKind.EMissing, value: new Missing() });
  for (let i = 0; i < len; i++) {
    // Copy the Expr out of the arena slice before recursing so the borrow
    // of `items` is released across the `&mut P` call.
    const expr = items[i];
    const simplified =
      sideEffectsSimplifyUnusedExpr(p, expr) ?? new Expr(expr.loc, { kind: AstExprDataKind.EMissing, value: new Missing() });
    result = result.joinWithComma(simplified);
  }
  if (result.isMissing()) return null;
  return result;
}

function sideEffectsSimplifyUnusedBinaryCommaExpr<TS extends boolean>(p: P<TS, false>, expr: Expr): Expr | null {
  const data = expr.data;
  if (data.kind !== AstExprDataKind.EBinary) return expr;
  const rootBin = data.value;
  // This function recurses through `simplify_unused_expr`, so each frame
  // only touches elements above its watermark and truncates back on exit.
  const stackBottom = p.binaryExpressionSimplifyStack.length;
  p.binaryExpressionSimplifyStack.push(rootBin);
  // Build stack up of expressions
  let left = storeRefAsPtr<Pinned<Binary>>(rootBin)!.left;
  for (;;) {
    const data = left.data;
    if (data.kind !== AstExprDataKind.EBinary) break;
    const leftBin = data.value;
    const op = storeRefAsPtr<Pinned<Binary>>(leftBin)!.op;
    if (op === Code.BinStrictEq || op === Code.BinStrictNe || op === Code.BinComma) {
      p.binaryExpressionSimplifyStack.push(leftBin);
      left = storeRefAsPtr<Pinned<Binary>>(leftBin)!.left;
    } else {
      break;
    }
  }
  // Ride the stack downwards
  let i: usize = p.binaryExpressionSimplifyStack.length;
  let result: Expr = sideEffectsSimplifyUnusedExpr(p, left) ?? EXPR_EMPTY;
  while (i > stackBottom) {
    i--;
    const top = p.binaryExpressionSimplifyStack.room[i];
    const right = storeRefAsPtr<Pinned<Binary>>(top)!.right;
    const visitedRight = sideEffectsSimplifyUnusedExpr(p, right) ?? EXPR_EMPTY;
    result = result.joinWithComma(visitedRight);
  }
  p.binaryExpressionSimplifyStack.truncate(stackBottom);
  if (result.isMissing()) return null;
  return result;
}

function sideEffectsFindIdentifiers(binding: Binding, decls: Pinned<Vec<Pinned<Decl>>>): void {
  const data = binding.data;
  switch (data.kind) {
    case BKind.BIdentifier:
      decls.push(new Decl(binding, null));
      return;
    case BKind.BArray: {
      const array = data.value;
      for (const item of storeRefAsPtr<Pinned<BArray>>(array)!.items) sideEffectsFindIdentifiers(item.binding, decls);
      return;
    }
    case BKind.BObject: {
      const obj = data.value;
      for (const property of storeRefAsPtr<Pinned<BObject>>(obj)!.properties) sideEffectsFindIdentifiers(property.value, decls);
      return;
    }
    default:
      return;
  }
}

function sideEffectsShouldKeepStmtsInDeadControlFlow(stmts: Lasting<Stmt[]>): boolean {
  "use inline";
  for (const child of stmts) if (sideEffectsShouldKeepStmtInDeadControlFlow(child)) return true;
  return false;
}

/**
 * If this is in a dead branch, then we want to trim as much dead code as we
 * can. Everything can be trimmed except for hoisted declarations ("var" and
 * "function"), which affect the parent scope. For example:
 *
 *   function foo() {
 *     if (false) { var x; }
 *     x = 1;
 *   }
 *
 * We can't trim the entire branch as dead or calling foo() will incorrectly
 * assign to a global variable instead.
 *
 * Caller is expected to first check `p.options.deadCodeElimination` so we only check it once.
 */
export function sideEffectsShouldKeepStmtInDeadControlFlow(stmt: Stmt): boolean {
  const data = stmt.data;
  switch (data.kind) {
    case AstStmtDataKind.SEmpty:
    case AstStmtDataKind.SExpr:
    case AstStmtDataKind.SThrow:
    case AstStmtDataKind.SReturn:
    case AstStmtDataKind.SBreak:
    case AstStmtDataKind.SContinue:
    case AstStmtDataKind.SClass:
    case AstStmtDataKind.SDebugger:
      // Omit these statements entirely
      return false;
    case AstStmtDataKind.SLocal: {
      const local = data.value;
      if (storeRefAsPtr<Pinned<Local>>(local)!.kind !== AstSKind.KVar) return false;
      // Omit everything except the identifiers
      // common case: single var foo = blah, don't need to allocate
      const holds =
        vecLenU32(storeRefAsPtr<Pinned<Local>>(local)!.decls) === 1 &&
        vecAt(storeRefAsPtr<Pinned<Local>>(local)!.decls, 0).binding.data.kind === BKind.BIdentifier;
      if (holds) {
        const prevBinding = vecAt(storeRefAsPtr<Pinned<Local>>(local)!.decls, 0).binding;
        vecMut(storeRefAsPtr<Pinned<Local>>(local)!.decls, 0).become(new Decl(prevBinding, null));
        return true;
      }
      const decls = pinned(roomy<Pinned<Decl>>(vecLenU32(storeRefAsPtr<Pinned<Local>>(local)!.decls)));
      const end = vecLenU32(storeRefAsPtr<Pinned<Local>>(local)!.decls);
      for (let i = 0; i < end; i++) {
        const binding = vecAt(storeRefAsPtr<Pinned<Local>>(local)!.decls, i).binding;
        sideEffectsFindIdentifiers(binding, decls);
      }
      // Drop the statement entirely when the destructuring pattern binds no
      // identifiers — e.g. `if (0) var []`. An empty `var;` is invalid syntax,
      // and the printer asserts it never sees an empty decl list.
      if (decls.length === 0) return false;
      const next = pinned(vecFromIter2(decls));
      storeRefAsPtr<Pinned<Local>>(local)!.decls.become(next);
      return true;
    }
    case AstStmtDataKind.SBlock: {
      const block = data.value;
      return sideEffectsShouldKeepStmtsInDeadControlFlow(storeRefAsPtr<Pinned<Block>>(block)!.stmts);
    }
    case AstStmtDataKind.STry: {
      const tryStmt = data.value;
      if (sideEffectsShouldKeepStmtsInDeadControlFlow(storeRefAsPtr<Pinned<Try>>(tryStmt)!.body)) return true;
      const catchStmt = storeRefAsPtr<Pinned<Try>>(tryStmt)!.catch_;
      if (catchStmt !== null) {
        if (sideEffectsShouldKeepStmtsInDeadControlFlow(catchStmt.body)) return true;
      }
      const finallyStmt = storeRefAsPtr<Pinned<Try>>(tryStmt)!.finally_;
      if (finallyStmt !== null) {
        if (sideEffectsShouldKeepStmtsInDeadControlFlow(finallyStmt.stmts)) return true;
      }
      // Omit these statements entirely
      return false;
    }
    case AstStmtDataKind.SIf: {
      const if_ = data.value;
      if (sideEffectsShouldKeepStmtInDeadControlFlow(storeRefAsPtr<Pinned<AstSIf>>(if_)!.yes)) return true;
      const no = storeRefAsPtr<Pinned<AstSIf>>(if_)!.no;
      if (no !== null) return sideEffectsShouldKeepStmtInDeadControlFlow(no);
      return false;
    }
    case AstStmtDataKind.SWhile: {
      const while_ = data.value;
      return sideEffectsShouldKeepStmtInDeadControlFlow(storeRefAsPtr<Pinned<While>>(while_)!.body);
    }
    case AstStmtDataKind.SDoWhile: {
      const doWhile = data.value;
      return sideEffectsShouldKeepStmtInDeadControlFlow(storeRefAsPtr<Pinned<DoWhile>>(doWhile)!.body);
    }
    case AstStmtDataKind.SFor: {
      const for_ = data.value;
      const init_ = storeRefAsPtr<Pinned<For>>(for_)!.init;
      if (init_ !== null) {
        if (sideEffectsShouldKeepStmtInDeadControlFlow(init_)) return true;
      }
      return sideEffectsShouldKeepStmtInDeadControlFlow(storeRefAsPtr<Pinned<For>>(for_)!.body);
    }
    case AstStmtDataKind.SForIn: {
      const for_ = data.value;
      return (
        sideEffectsShouldKeepStmtInDeadControlFlow(storeRefAsPtr<Pinned<ForIn>>(for_)!.init) ||
        sideEffectsShouldKeepStmtInDeadControlFlow(storeRefAsPtr<Pinned<ForIn>>(for_)!.body)
      );
    }
    case AstStmtDataKind.SForOf: {
      const for_ = data.value;
      return (
        sideEffectsShouldKeepStmtInDeadControlFlow(storeRefAsPtr<Pinned<ForOf>>(for_)!.init) ||
        sideEffectsShouldKeepStmtInDeadControlFlow(storeRefAsPtr<Pinned<ForOf>>(for_)!.body)
      );
    }
    case AstStmtDataKind.SLabel: {
      const label = data.value;
      return sideEffectsShouldKeepStmtInDeadControlFlow(storeRefAsPtr<Pinned<Label>>(label)!.stmt);
    }
    default:
      return true;
  }
}

function sideEffectsIsPrimitiveWithSideEffects<TS extends boolean>(p: P<TS, false>, loc: Loc, data: Data): boolean {
  if (!isSafeToRecurse(p.stackCheck)) {
    reportStackOverflow(p, loc);
    return false;
  }
  switch (data.kind) {
    case AstExprDataKind.ENull:
    case AstExprDataKind.EUndefined:
    case AstExprDataKind.EBoolean:
    case AstExprDataKind.EBranchBoolean:
    case AstExprDataKind.ENumber:
    case AstExprDataKind.EBigInt:
    case AstExprDataKind.EString:
    case AstExprDataKind.EInlinedEnum:
      return true;
    case AstExprDataKind.EUnary:
      switch (storeRefAsPtr<Pinned<Unary>>(data.value)!.op) {
        case Code.UnPos:
        case Code.UnNeg:
        case Code.UnCpl:
        case Code.UnPreDec:
        case Code.UnPreInc:
        case Code.UnPostDec:
        case Code.UnPostInc:
        case Code.UnNot:
        case Code.UnDelete:
        case Code.UnVoid:
        case Code.UnTypeof:
          return true;
        default:
          return false;
      }
      break;
    case AstExprDataKind.EBinary: {
      const e = data.value;
      // number or bigint
      // boolean
      // undefined
      // string
      switch (storeRefAsPtr<Pinned<Binary>>(e)!.op) {
        case Code.BinStrictEq:
        case Code.BinStrictNe:
        case Code.BinLooseEq:
        case Code.BinLooseNe:
        case Code.BinLt:
        case Code.BinGt:
        case Code.BinLe:
        case Code.BinGe:
        case Code.BinInstanceof:
        case Code.BinIn:
        case Code.BinAdd:
        case Code.BinAddAssign:
        case Code.BinSub:
        case Code.BinMul:
        case Code.BinDiv:
        case Code.BinRem:
        case Code.BinPow:
        case Code.BinSubAssign:
        case Code.BinMulAssign:
        case Code.BinDivAssign:
        case Code.BinRemAssign:
        case Code.BinPowAssign:
        case Code.BinShl:
        case Code.BinShr:
        case Code.BinUShr:
        case Code.BinShlAssign:
        case Code.BinShrAssign:
        case Code.BinUShrAssign:
        case Code.BinBitwiseOr:
        case Code.BinBitwiseAnd:
        case Code.BinBitwiseXor:
        case Code.BinBitwiseOrAssign:
        case Code.BinBitwiseAndAssign:
        case Code.BinBitwiseXorAssign:
          // boolean
          // string, number, or bigint
          // number or bigint
          return true;
        case Code.BinLogicalAnd:
        case Code.BinLogicalOr:
        case Code.BinNullishCoalescing:
        case Code.BinLogicalAndAssign:
        case Code.BinLogicalOrAssign:
        case Code.BinNullishCoalescingAssign:
          // These always return one of the arguments unmodified
          return (
            sideEffectsIsPrimitiveWithSideEffects(
              p,
              storeRefAsPtr<Pinned<Binary>>(e)!.left.loc,
              storeRefAsPtr<Pinned<Binary>>(e)!.left.data,
            ) &&
            sideEffectsIsPrimitiveWithSideEffects(
              p,
              storeRefAsPtr<Pinned<Binary>>(e)!.right.loc,
              storeRefAsPtr<Pinned<Binary>>(e)!.right.data,
            )
          );
        case Code.BinComma:
          return sideEffectsIsPrimitiveWithSideEffects(
            p,
            storeRefAsPtr<Pinned<Binary>>(e)!.right.loc,
            storeRefAsPtr<Pinned<Binary>>(e)!.right.data,
          );
        default:
          return false;
      }
      break;
    }
    case AstExprDataKind.EIf: {
      const e = data.value;
      return (
        sideEffectsIsPrimitiveWithSideEffects(p, storeRefAsPtr<Pinned<AstEIf>>(e)!.yes.loc, storeRefAsPtr<Pinned<AstEIf>>(e)!.yes.data) &&
        sideEffectsIsPrimitiveWithSideEffects(p, storeRefAsPtr<Pinned<AstEIf>>(e)!.no.loc, storeRefAsPtr<Pinned<AstEIf>>(e)!.no.data)
      );
    }
    default:
      return false;
  }
}

export function sideEffectsToNullOrUndefined<TS extends boolean, SCAN extends boolean>(p: P<TS, SCAN>, exp: Data): Known | null {
  if (!p.options.features.deadCodeElimination) return null;
  switch (exp.kind) {
    case AstExprDataKind.EBoolean:
    case AstExprDataKind.EBranchBoolean:
    case AstExprDataKind.ENumber:
    case AstExprDataKind.EString:
    case AstExprDataKind.ERegExp:
    case AstExprDataKind.EFunction:
    case AstExprDataKind.EArrow:
    case AstExprDataKind.EBigInt:
      // Never null or undefined
      return new Known(false, SideEffects.NoSideEffects);
    case AstExprDataKind.EObject:
    case AstExprDataKind.EArray:
    case AstExprDataKind.EClass:
      return new Known(false, SideEffects.CouldHaveSideEffects);
    case AstExprDataKind.ENull:
    case AstExprDataKind.EUndefined:
      // Always null or undefined
      return new Known(true, SideEffects.NoSideEffects);
    case AstExprDataKind.EUnary:
      switch (storeRefAsPtr<Pinned<Unary>>(exp.value)!.op) {
        case Code.UnPos:
        case Code.UnNeg:
        case Code.UnCpl:
        case Code.UnPreDec:
        case Code.UnPreInc:
        case Code.UnPostDec:
        case Code.UnPostInc:
        case Code.UnNot:
        case Code.UnTypeof:
        case Code.UnDelete:
          // Always number or bigint
          // Always boolean
          return new Known(false, SideEffects.CouldHaveSideEffects);
        case Code.UnVoid:
          // Always undefined
          return new Known(true, SideEffects.CouldHaveSideEffects);
        default:
          return null;
      }
      break;
    case AstExprDataKind.EBinary: {
      const e = exp.value;
      switch (storeRefAsPtr<Pinned<Binary>>(e)!.op) {
        case Code.BinAdd:
        case Code.BinAddAssign:
        case Code.BinSub:
        case Code.BinMul:
        case Code.BinDiv:
        case Code.BinRem:
        case Code.BinPow:
        case Code.BinSubAssign:
        case Code.BinMulAssign:
        case Code.BinDivAssign:
        case Code.BinRemAssign:
        case Code.BinPowAssign:
        case Code.BinShl:
        case Code.BinShr:
        case Code.BinUShr:
        case Code.BinShlAssign:
        case Code.BinShrAssign:
        case Code.BinUShrAssign:
        case Code.BinBitwiseOr:
        case Code.BinBitwiseAnd:
        case Code.BinBitwiseXor:
        case Code.BinBitwiseOrAssign:
        case Code.BinBitwiseAndAssign:
        case Code.BinBitwiseXorAssign:
        case Code.BinStrictEq:
        case Code.BinStrictNe:
        case Code.BinLooseEq:
        case Code.BinLooseNe:
        case Code.BinLt:
        case Code.BinGt:
        case Code.BinLe:
        case Code.BinGe:
        case Code.BinInstanceof:
        case Code.BinIn:
          // always string or number or bigint
          // always number or bigint
          // always boolean
          return new Known(false, SideEffects.CouldHaveSideEffects);
        case Code.BinComma: {
          const nullOrUndefined = sideEffectsToNullOrUndefined(p, storeRefAsPtr<Pinned<Binary>>(e)!.right.data);
          return nullOrUndefined !== null ? new Known(nullOrUndefined.value, SideEffects.CouldHaveSideEffects) : null;
        }
        default:
          return null;
      }
      break;
    }
    case AstExprDataKind.EInlinedEnum:
      return sideEffectsToNullOrUndefined(p, storeRefAsPtr<Pinned<InlinedEnum>>(exp.value)!.value.data);
    default:
      return null;
  }
}

export function sideEffectsToBoolean<TS extends boolean>(p: P<TS, false>, exp: Data): Known | null {
  if (!p.options.features.deadCodeElimination) return null;
  if (!isSafeToRecurse(p.stackCheck)) {
    reportStackOverflow(p, LOC_EMPTY);
    return null;
  }
  switch (exp.kind) {
    case AstExprDataKind.ENull:
    case AstExprDataKind.EUndefined:
      return new Known(false, SideEffects.NoSideEffects);
    case AstExprDataKind.EBoolean:
      return new Known(exp.value, SideEffects.NoSideEffects);
    case AstExprDataKind.EBranchBoolean:
      return new Known(exp.value, SideEffects.NoSideEffects);
    case AstExprDataKind.ENumber: {
      const e = exp.value;
      return new Known(e !== 0 && rawEquals(e, e), SideEffects.NoSideEffects);
    }
    case AstExprDataKind.EBigInt: {
      const checkEquality = BigInt.checkEquality(storeRefAsPtr<Pinned<BigInt>>(exp.value)!.value, letters("0"));
      return checkEquality !== null ? new Known(!checkEquality, SideEffects.NoSideEffects) : null;
    }
    case AstExprDataKind.EString: {
      const e = exp.value;
      // Open-coded `isPresent` to dodge an ambiguous inherent `len()`
      // while E.rs's duplicate `impl EString` blocks are being merged.
      return new Known(
        storeRefAsPtr<Pinned<EString>>(e)!.ropeLen > 0 || storeRefAsPtr<Pinned<EString>>(e)!.data.length !== 0,
        SideEffects.NoSideEffects,
      );
    }
    case AstExprDataKind.EFunction:
    case AstExprDataKind.EArrow:
    case AstExprDataKind.ERegExp:
      return new Known(true, SideEffects.NoSideEffects);
    case AstExprDataKind.EObject:
    case AstExprDataKind.EArray:
    case AstExprDataKind.EClass:
      return new Known(true, SideEffects.CouldHaveSideEffects);
    case AstExprDataKind.EUnary: {
      const e = exp.value;
      switch (storeRefAsPtr<Pinned<Unary>>(e)!.op) {
        case Code.UnVoid:
          return new Known(false, SideEffects.CouldHaveSideEffects);
        case Code.UnTypeof:
          // Never an empty string
          return new Known(true, SideEffects.CouldHaveSideEffects);
        case Code.UnNot: {
          const res = sideEffectsToBoolean(p, storeRefAsPtr<Pinned<Unary>>(e)!.value.data);
          return res !== null ? new Known(!res.value, res.sideEffects) : null;
        }
        default:
          return null;
      }
      break;
    }
    case AstExprDataKind.EBinary: {
      const e = exp.value;
      switch (storeRefAsPtr<Pinned<Binary>>(e)!.op) {
        case Code.BinLogicalOr: {
          const res = sideEffectsToBoolean(p, storeRefAsPtr<Pinned<Binary>>(e)!.right.data);
          if (res !== null && res.value) return new Known(true, SideEffects.CouldHaveSideEffects);
          return null;
        }
        case Code.BinLogicalAnd: {
          const res = sideEffectsToBoolean(p, storeRefAsPtr<Pinned<Binary>>(e)!.right.data);
          if (res !== null && !res.value) return new Known(false, SideEffects.CouldHaveSideEffects);
          return null;
        }
        case Code.BinComma: {
          const known = sideEffectsToBoolean(p, storeRefAsPtr<Pinned<Binary>>(e)!.right.data);
          return known !== null ? new Known(known.value, SideEffects.CouldHaveSideEffects) : null;
        }
        case Code.BinGt: {
          const leftNum = dataToFiniteNumber(storeRefAsPtr<Pinned<Binary>>(e)!.left.data);
          if (leftNum !== null) {
            const rightNum = dataToFiniteNumber(storeRefAsPtr<Pinned<Binary>>(e)!.right.data);
            if (rightNum !== null) return new Known(leftNum > rightNum, SideEffects.NoSideEffects);
          }
          return null;
        }
        case Code.BinLt: {
          const leftNum = dataToFiniteNumber(storeRefAsPtr<Pinned<Binary>>(e)!.left.data);
          if (leftNum !== null) {
            const rightNum = dataToFiniteNumber(storeRefAsPtr<Pinned<Binary>>(e)!.right.data);
            if (rightNum !== null) return new Known(leftNum < rightNum, SideEffects.NoSideEffects);
          }
          return null;
        }
        case Code.BinLe: {
          const leftNum = dataToFiniteNumber(storeRefAsPtr<Pinned<Binary>>(e)!.left.data);
          if (leftNum !== null) {
            const rightNum = dataToFiniteNumber(storeRefAsPtr<Pinned<Binary>>(e)!.right.data);
            if (rightNum !== null) return new Known(leftNum <= rightNum, SideEffects.NoSideEffects);
          }
          return null;
        }
        case Code.BinGe: {
          const leftNum = dataToFiniteNumber(storeRefAsPtr<Pinned<Binary>>(e)!.left.data);
          if (leftNum !== null) {
            const rightNum = dataToFiniteNumber(storeRefAsPtr<Pinned<Binary>>(e)!.right.data);
            if (rightNum !== null) return new Known(leftNum >= rightNum, SideEffects.NoSideEffects);
          }
          return null;
        }
        default:
          return null;
      }
      break;
    }
    case AstExprDataKind.EInlinedEnum:
      return sideEffectsToBoolean(p, storeRefAsPtr<Pinned<InlinedEnum>>(exp.value)!.value.data);
    case AstExprDataKind.ESpecial: {
      const special = exp.value;
      switch (special.kind) {
        case SpecialKind.ModuleExports:
        case SpecialKind.ResolvedSpecifierString:
        case SpecialKind.HotData:
          return null;
        case SpecialKind.HotAccept:
        case SpecialKind.HotAcceptVisited:
        case SpecialKind.HotEnabled:
          return new Known(true, SideEffects.NoSideEffects);
        case SpecialKind.HotDisabled:
          return new Known(false, SideEffects.NoSideEffects);
      }
      unreachable();
    }
    default:
      return null;
  }
}
