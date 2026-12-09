import { bytesOf } from "../rust/bytes.ts";
import { hasStack } from "./base/failure.ts";
import { OpCode } from "./ast-op.ts";
import { Known, SideEffects } from "./scan-side-effects.ts";
import type { Loc } from "./ast.ts";
import { EBigInt, ESpecialKind } from "./ast-e.ts";
import { ExprTag } from "./ast-expr.ts";
import type { ExprData } from "./ast-expr.ts";
import { exprDataToFiniteNumber } from "./ast-expr-3.ts";
import { P, reportStackOverflow } from "./parser-p.ts";

const BYTES_0 = bytesOf("0");

export function sideEffectsIsPrimitiveWithSideEffects(p: P, loc: Loc, data: ExprData): boolean {
  if (!hasStack()) {
    reportStackOverflow(p, loc);
    return false;
  }
  switch (data.kind) {
    case ExprTag.ENull:
    case ExprTag.EUndefined:
    case ExprTag.EBoolean:
    case ExprTag.EBranchBoolean:
    case ExprTag.ENumber:
    case ExprTag.EBigInt:
    case ExprTag.EString:
    case ExprTag.EInlinedEnum:
      return true;
    case ExprTag.EUnary: {
      const e = data.value;
      if (
        e.op === OpCode.UnPos ||
        e.op === OpCode.UnNeg ||
        e.op === OpCode.UnCpl ||
        e.op === OpCode.UnPreDec ||
        e.op === OpCode.UnPreInc ||
        e.op === OpCode.UnPostDec ||
        e.op === OpCode.UnPostInc ||
        e.op === OpCode.UnNot ||
        e.op === OpCode.UnDelete ||
        e.op === OpCode.UnVoid ||
        e.op === OpCode.UnTypeof
      )
        return true;
      return false;
    }
    case ExprTag.EBinary: {
      const e = data.value;
      switch (e.op) {
        case OpCode.BinStrictEq:
        case OpCode.BinStrictNe:
        case OpCode.BinLooseEq:
        case OpCode.BinLooseNe:
        case OpCode.BinLt:
        case OpCode.BinGt:
        case OpCode.BinLe:
        case OpCode.BinGe:
        case OpCode.BinInstanceof:
        case OpCode.BinIn:
        case OpCode.BinAdd:
        case OpCode.BinAddAssign:
        case OpCode.BinSub:
        case OpCode.BinMul:
        case OpCode.BinDiv:
        case OpCode.BinRem:
        case OpCode.BinPow:
        case OpCode.BinSubAssign:
        case OpCode.BinMulAssign:
        case OpCode.BinDivAssign:
        case OpCode.BinRemAssign:
        case OpCode.BinPowAssign:
        case OpCode.BinShl:
        case OpCode.BinShr:
        case OpCode.BinUShr:
        case OpCode.BinShlAssign:
        case OpCode.BinShrAssign:
        case OpCode.BinUShrAssign:
        case OpCode.BinBitwiseOr:
        case OpCode.BinBitwiseAnd:
        case OpCode.BinBitwiseXor:
        case OpCode.BinBitwiseOrAssign:
        case OpCode.BinBitwiseAndAssign:
        case OpCode.BinBitwiseXorAssign:
          return true;
        case OpCode.BinLogicalAnd:
        case OpCode.BinLogicalOr:
        case OpCode.BinNullishCoalescing:
        case OpCode.BinLogicalAndAssign:
        case OpCode.BinLogicalOrAssign:
        case OpCode.BinNullishCoalescingAssign:
          return (
            sideEffectsIsPrimitiveWithSideEffects(p, e.left.loc, e.left.data) &&
            sideEffectsIsPrimitiveWithSideEffects(p, e.right.loc, e.right.data)
          );
        case OpCode.BinComma:
          return sideEffectsIsPrimitiveWithSideEffects(p, e.right.loc, e.right.data);
        default:
          return false;
      }
    }
    case ExprTag.EIf: {
      const e = data.value;
      return (
        sideEffectsIsPrimitiveWithSideEffects(p, e.yes.loc, e.yes.data) && sideEffectsIsPrimitiveWithSideEffects(p, e.no.loc, e.no.data)
      );
    }
    default:
      return false;
  }
}

export function sideEffectsToNullOrUndefined(p: P, exp: ExprData): Known | null {
  if (!p.options.features.deadCodeElimination) return null;
  switch (exp.kind) {
    case ExprTag.EBoolean:
    case ExprTag.EBranchBoolean:
    case ExprTag.ENumber:
    case ExprTag.EString:
    case ExprTag.ERegExp:
    case ExprTag.EFunction:
    case ExprTag.EArrow:
    case ExprTag.EBigInt:
      return new Known(false, SideEffects.NoSideEffects);
    case ExprTag.EObject:
    case ExprTag.EArray:
    case ExprTag.EClass:
      return new Known(false, SideEffects.CouldHaveSideEffects);
    case ExprTag.ENull:
    case ExprTag.EUndefined:
      return new Known(true, SideEffects.NoSideEffects);
    case ExprTag.EUnary: {
      const e = exp.value;
      if (
        e.op === OpCode.UnPos ||
        e.op === OpCode.UnNeg ||
        e.op === OpCode.UnCpl ||
        e.op === OpCode.UnPreDec ||
        e.op === OpCode.UnPreInc ||
        e.op === OpCode.UnPostDec ||
        e.op === OpCode.UnPostInc ||
        e.op === OpCode.UnNot ||
        e.op === OpCode.UnTypeof ||
        e.op === OpCode.UnDelete
      )
        return new Known(false, SideEffects.CouldHaveSideEffects);
      if (e.op === OpCode.UnVoid) return new Known(true, SideEffects.CouldHaveSideEffects);
      return null;
    }
    case ExprTag.EBinary: {
      const e = exp.value;
      if (
        e.op === OpCode.BinAdd ||
        e.op === OpCode.BinAddAssign ||
        e.op === OpCode.BinSub ||
        e.op === OpCode.BinMul ||
        e.op === OpCode.BinDiv ||
        e.op === OpCode.BinRem ||
        e.op === OpCode.BinPow ||
        e.op === OpCode.BinSubAssign ||
        e.op === OpCode.BinMulAssign ||
        e.op === OpCode.BinDivAssign ||
        e.op === OpCode.BinRemAssign ||
        e.op === OpCode.BinPowAssign ||
        e.op === OpCode.BinShl ||
        e.op === OpCode.BinShr ||
        e.op === OpCode.BinUShr ||
        e.op === OpCode.BinShlAssign ||
        e.op === OpCode.BinShrAssign ||
        e.op === OpCode.BinUShrAssign ||
        e.op === OpCode.BinBitwiseOr ||
        e.op === OpCode.BinBitwiseAnd ||
        e.op === OpCode.BinBitwiseXor ||
        e.op === OpCode.BinBitwiseOrAssign ||
        e.op === OpCode.BinBitwiseAndAssign ||
        e.op === OpCode.BinBitwiseXorAssign ||
        e.op === OpCode.BinStrictEq ||
        e.op === OpCode.BinStrictNe ||
        e.op === OpCode.BinLooseEq ||
        e.op === OpCode.BinLooseNe ||
        e.op === OpCode.BinLt ||
        e.op === OpCode.BinGt ||
        e.op === OpCode.BinLe ||
        e.op === OpCode.BinGe ||
        e.op === OpCode.BinInstanceof ||
        e.op === OpCode.BinIn
      )
        return new Known(false, SideEffects.CouldHaveSideEffects);
      if (e.op === OpCode.BinComma) {
        const it = sideEffectsToNullOrUndefined(p, e.right.data);
        return it !== null ? new Known(it.value, SideEffects.CouldHaveSideEffects) : null;
      }
      return null;
    }
    case ExprTag.EInlinedEnum: {
      const e = exp.value;
      return sideEffectsToNullOrUndefined(p, e.value.data);
    }
    default:
      return null;
  }
}

export function sideEffectsToBoolean(p: P, exp: ExprData): Known | null {
  if (!p.options.features.deadCodeElimination) return null;
  if (!hasStack()) {
    reportStackOverflow(p, -1);
    return null;
  }
  switch (exp.kind) {
    case ExprTag.ENull:
    case ExprTag.EUndefined:
      return new Known(false, SideEffects.NoSideEffects);
    case ExprTag.EBoolean:
    case ExprTag.EBranchBoolean: {
      const e = exp.value;
      return new Known(e, SideEffects.NoSideEffects);
    }
    case ExprTag.ENumber: {
      const e = exp.value;
      return new Known(e !== 0 && !Number.isNaN(e), SideEffects.NoSideEffects);
    }
    case ExprTag.EBigInt: {
      const e = exp.value;
      const it = EBigInt.checkEquality(e.value, BYTES_0);
      return it !== null ? new Known(!it, SideEffects.NoSideEffects) : null;
    }
    case ExprTag.EString: {
      const e = exp.value;
      return new Known(e.ropeLen > 0 || e.data.length !== 0, SideEffects.NoSideEffects);
    }
    case ExprTag.EFunction:
    case ExprTag.EArrow:
    case ExprTag.ERegExp:
      return new Known(true, SideEffects.NoSideEffects);
    case ExprTag.EObject:
    case ExprTag.EArray:
    case ExprTag.EClass:
      return new Known(true, SideEffects.CouldHaveSideEffects);
    case ExprTag.EUnary: {
      const e = exp.value;
      switch (e.op) {
        case OpCode.UnVoid:
          return new Known(false, SideEffects.CouldHaveSideEffects);
        case OpCode.UnTypeof:
          return new Known(true, SideEffects.CouldHaveSideEffects);
        case OpCode.UnNot: {
          const it = sideEffectsToBoolean(p, e.value.data);
          return it !== null ? new Known(!it.value, it.sideEffects) : null;
        }
        default:
          return null;
      }
    }
    case ExprTag.EBinary: {
      const e = exp.value;
      switch (e.op) {
        case OpCode.BinLogicalOr: {
          const res = sideEffectsToBoolean(p, e.right.data);
          if (res !== null && res.value) return new Known(true, SideEffects.CouldHaveSideEffects);
          return null;
        }
        case OpCode.BinLogicalAnd: {
          const res = sideEffectsToBoolean(p, e.right.data);
          if (res !== null && !res.value) return new Known(false, SideEffects.CouldHaveSideEffects);
          return null;
        }
        case OpCode.BinComma: {
          const it = sideEffectsToBoolean(p, e.right.data);
          return it !== null ? new Known(it.value, SideEffects.CouldHaveSideEffects) : null;
        }
        case OpCode.BinGt: {
          const leftNum = exprDataToFiniteNumber(e.left.data);
          if (leftNum !== null) {
            const rightNum = exprDataToFiniteNumber(e.right.data);
            if (rightNum !== null) return new Known(leftNum > rightNum, SideEffects.NoSideEffects);
          }
          return null;
        }
        case OpCode.BinLt: {
          const leftNum = exprDataToFiniteNumber(e.left.data);
          if (leftNum !== null) {
            const rightNum = exprDataToFiniteNumber(e.right.data);
            if (rightNum !== null) return new Known(leftNum < rightNum, SideEffects.NoSideEffects);
          }
          return null;
        }
        case OpCode.BinLe: {
          const leftNum = exprDataToFiniteNumber(e.left.data);
          if (leftNum !== null) {
            const rightNum = exprDataToFiniteNumber(e.right.data);
            if (rightNum !== null) return new Known(leftNum <= rightNum, SideEffects.NoSideEffects);
          }
          return null;
        }
        case OpCode.BinGe: {
          const leftNum = exprDataToFiniteNumber(e.left.data);
          if (leftNum !== null) {
            const rightNum = exprDataToFiniteNumber(e.right.data);
            if (rightNum !== null) return new Known(leftNum >= rightNum, SideEffects.NoSideEffects);
          }
          return null;
        }
        default:
          return null;
      }
    }
    case ExprTag.EInlinedEnum: {
      const e = exp.value;
      return sideEffectsToBoolean(p, e.value.data);
    }
    case ExprTag.ESpecial: {
      const special = exp.value;
      if (
        special.kind === ESpecialKind.ModuleExports ||
        special.kind === ESpecialKind.ResolvedSpecifierString ||
        special.kind === ESpecialKind.HotData
      )
        return null;
      if (
        special.kind === ESpecialKind.HotAccept ||
        special.kind === ESpecialKind.HotAcceptVisited ||
        special.kind === ESpecialKind.HotEnabled
      )
        return new Known(true, SideEffects.NoSideEffects);
      return new Known(false, SideEffects.NoSideEffects);
    }
    default:
      return null;
  }
}
