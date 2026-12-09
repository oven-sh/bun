import { fixedOf } from "dough";
import type { Bytes } from "../rust/bytes.ts";
import { Failure, ThrownFailure, hasStack } from "./base/failure.ts";
import { OpCode } from "./ast-op.ts";
import { Arg, Class, FnBody, Property, deepCloneDecorators } from "./ast-g.ts";
import { EArray, EArrow, EBigInt, EBinary, ECall, EDot, EFunction, EIndex, EJSXElement, ENew, EObject, ESpread, EUnary } from "./ast-e.ts";
import type { EIdentifier, ENumber, ESpecial } from "./ast-e.ts";
import {
  EAwait,
  EIf,
  EImport,
  EInlinedEnum,
  ERegExp,
  EString,
  ETemplate,
  EYield,
  TemplateTag,
  templateContentsShallowClone,
} from "./ast-e-2.ts";
import { ExprTag, PrimitiveType, exprDataEString, exprTagTypeof, primitiveTypeMerge } from "./ast-expr.ts";
import type { ExprData } from "./ast-expr.ts";

export function exprDataEObject(exprData: ExprData): EObject | null {
  "use inline";
  if (exprData.kind === ExprTag.EObject) {
    const o = exprData.value;
    return o;
  }
  return null;
}

export function exprDataEArray(exprData: ExprData): EArray | null {
  "use inline";
  if (exprData.kind === ExprTag.EArray) {
    const a = exprData.value;
    return a;
  }
  return null;
}

export function exprDataAsEString(exprData: ExprData): EString | null {
  "use inline";
  return exprDataEString(exprData);
}

/**
 * Mirrors `e_array()`; provided under the `as_*` name for downstream
 * crates.
 */
export function exprDataAsEArray(exprData: ExprData): EArray | null {
  "use inline";
  return exprDataEArray(exprData);
}

/**
 * `E::Number` is an inline (non-Store) payload, so this returns it by
 * value.
 */
export function exprDataAsENumber(exprData: ExprData): ENumber | null {
  "use inline";
  if (exprData.kind === ExprTag.ENumber) {
    const n = exprData.value;
    return n;
  }
  return null;
}

export function exprDataEUnary(exprData: ExprData): EUnary | null {
  "use inline";
  if (exprData.kind === ExprTag.EUnary) {
    const v = exprData.value;
    return v;
  }
  return null;
}

export function exprDataEBinary(exprData: ExprData): EBinary | null {
  "use inline";
  if (exprData.kind === ExprTag.EBinary) {
    const v = exprData.value;
    return v;
  }
  return null;
}

export function exprDataEClass(exprData: ExprData): Class | null {
  "use inline";
  if (exprData.kind === ExprTag.EClass) {
    const v = exprData.value;
    return v;
  }
  return null;
}

export function exprDataENew(exprData: ExprData): ENew | null {
  "use inline";
  if (exprData.kind === ExprTag.ENew) {
    const v = exprData.value;
    return v;
  }
  return null;
}

export function exprDataEFunction(exprData: ExprData): EFunction | null {
  "use inline";
  if (exprData.kind === ExprTag.EFunction) {
    const v = exprData.value;
    return v;
  }
  return null;
}

export function exprDataECall(exprData: ExprData): ECall | null {
  "use inline";
  if (exprData.kind === ExprTag.ECall) {
    const v = exprData.value;
    return v;
  }
  return null;
}

export function exprDataEDot(exprData: ExprData): EDot | null {
  "use inline";
  if (exprData.kind === ExprTag.EDot) {
    const v = exprData.value;
    return v;
  }
  return null;
}

export function exprDataEIndex(exprData: ExprData): EIndex | null {
  "use inline";
  if (exprData.kind === ExprTag.EIndex) {
    const v = exprData.value;
    return v;
  }
  return null;
}

export function exprDataEArrow(exprData: ExprData): EArrow | null {
  "use inline";
  if (exprData.kind === ExprTag.EArrow) {
    const v = exprData.value;
    return v;
  }
  return null;
}

export function exprDataEJsxElement(exprData: ExprData): EJSXElement | null {
  "use inline";
  if (exprData.kind === ExprTag.EJsxElement) {
    const v = exprData.value;
    return v;
  }
  return null;
}

export function exprDataESpread(exprData: ExprData): ESpread | null {
  "use inline";
  if (exprData.kind === ExprTag.ESpread) {
    const v = exprData.value;
    return v;
  }
  return null;
}

export function exprDataETemplate(exprData: ExprData): ETemplate | null {
  "use inline";
  if (exprData.kind === ExprTag.ETemplate) {
    const v = exprData.value;
    return v;
  }
  return null;
}

export function exprDataEIf(exprData: ExprData): EIf | null {
  "use inline";
  if (exprData.kind === ExprTag.EIf) {
    const v = exprData.value;
    return v;
  }
  return null;
}

export function exprDataEImport(exprData: ExprData): EImport | null {
  "use inline";
  if (exprData.kind === ExprTag.EImport) {
    const v = exprData.value;
    return v;
  }
  return null;
}

export function exprDataEIdentifier(exprData: ExprData): EIdentifier | null {
  "use inline";
  if (exprData.kind === ExprTag.EIdentifier) {
    const v = exprData.value;
    return v;
  }
  return null;
}

export function exprDataESpecial(exprData: ExprData): ESpecial | null {
  "use inline";
  if (exprData.kind === ExprTag.ESpecial) {
    const v = exprData.value;
    return v;
  }
  return null;
}

export function exprDataAsEIdentifier(exprData: ExprData): EIdentifier | null {
  if (exprData.kind === ExprTag.EIdentifier) {
    const i = exprData.value;
    return i;
  }
  return null;
}

export function exprDataDeepCloneNoDetach(exprData: ExprData): ExprData {
  if (!hasStack()) throw new ThrownFailure(Failure.StackOverflow);
  const this_: ExprData = exprData;
  switch (this_.kind) {
    case ExprTag.EArray: {
      const el = this_.value;
      const items = fixedOf(el.items.map(e => e.deepCloneNoDetach()));
      const item = new EArray(items, el.commaAfterSpread, el.isSingleLine, el.isParenthesized, el.wasOriginallyMacro, el.closeBracketLoc);
      return { kind: ExprTag.EArray, value: item };
    }
    case ExprTag.EUnary: {
      const el = this_.value;
      const item = new EUnary(el.op, el.value.deepCloneNoDetach(), el.flags);
      return { kind: ExprTag.EUnary, value: item };
    }
    case ExprTag.EBinary: {
      const el = this_.value;
      const item = new EBinary(el.left.deepCloneNoDetach(), el.right.deepCloneNoDetach(), el.op);
      return { kind: ExprTag.EBinary, value: item };
    }
    case ExprTag.EClass: {
      const el = this_.value;
      // `properties` is an arena-owned `StoreSlice<Property>`.
      const srcProps = el.properties;
      const properties: Property[] = [];
      for (const prop of srcProps) properties.push(prop.deepClone());
      const properties2 = fixedOf(properties);
      const e = el.extends_;
      const item = new Class(
        el.classKeyword,
        deepCloneDecorators(el.tsDecorators),
        el.className,
        e !== null ? e.deepCloneNoDetach() : null,
        el.bodyLoc,
        el.closeBraceLoc,
        properties2,
        el.hasDecorators,
        el.shouldLowerStandardDecorators,
        el.assignsFieldsInConstructor,
        el.innerClassRef,
      );
      return { kind: ExprTag.EClass, value: item };
    }
    case ExprTag.ENew: {
      const el = this_.value;
      const deepCloneNoDetach = el.target.deepCloneNoDetach();
      const result = fixedOf(el.args.map(e => e.deepCloneNoDetach()));
      if (result instanceof ThrownFailure) throw new ThrownFailure(result.error);
      const item = new ENew(deepCloneNoDetach, fixedOf(result), el.canBeUnwrappedIfUnused, el.closeParensLoc, el.isInTailPosition);
      return { kind: ExprTag.ENew, value: item };
    }
    case ExprTag.EFunction: {
      const el = this_.value;
      const item = new EFunction(el.func.deepClone());
      return { kind: ExprTag.EFunction, value: item };
    }
    case ExprTag.ECall: {
      const el = this_.value;
      const deepCloneNoDetach = el.target.deepCloneNoDetach();
      const result = fixedOf(el.args.map(e => e.deepCloneNoDetach()));
      if (result instanceof ThrownFailure) throw new ThrownFailure(result.error);
      const item = new ECall(
        deepCloneNoDetach,
        fixedOf(result),
        el.optionalChain,
        el.kind,
        el.closeParenLoc,
        el.canBeUnwrappedIfUnused,
        el.wasJsxElement,
      );
      return { kind: ExprTag.ECall, value: item };
    }
    case ExprTag.EDot: {
      const el = this_.value;
      const item = new EDot(
        el.target.deepCloneNoDetach(),
        el.name,
        el.nameLoc,
        el.optionalChain,
        el.canBeRemovedIfUnused,
        el.callCanBeUnwrappedIfUnused,
        el.isImportPropertyUse,
      );
      return { kind: ExprTag.EDot, value: item };
    }
    case ExprTag.EIndex: {
      const el = this_.value;
      const item = new EIndex(el.index.deepCloneNoDetach(), el.target.deepCloneNoDetach(), el.optionalChain, el.isImportPropertyUse);
      return { kind: ExprTag.EIndex, value: item };
    }
    case ExprTag.EArrow: {
      const el = this_.value;
      const args: Arg[] = [];
      for (let i = 0; i < el.args.length; i++) args.push(el.args[i].deepClone());
      const item = new EArrow(
        fixedOf(args),
        new FnBody(el.body.loc, el.body.stmts),
        el.isAsync,
        el.hasRestArg,
        el.preferExpr,
        el.hasReactHooksSuppression,
      );
      return { kind: ExprTag.EArrow, value: item };
    }
    case ExprTag.EJsxElement: {
      const el = this_.value;
      const tag = el.tag;
      const it = tag !== null ? tag.deepCloneNoDetach() : null;
      const result = fixedOf(el.properties.map(p => p.deepClone()));
      if (result instanceof ThrownFailure) throw new ThrownFailure(result.error);
      const tryDeepCloneWith = fixedOf(result);
      const result2 = fixedOf(el.children.map(e => e.deepCloneNoDetach()));
      if (result2 instanceof ThrownFailure) throw new ThrownFailure(result2.error);
      const item = new EJSXElement(it, tryDeepCloneWith, fixedOf(result2), el.keyPropIndex, el.flags, el.closeTagLoc);
      return { kind: ExprTag.EJsxElement, value: item };
    }
    case ExprTag.EObject: {
      const el = this_.value;
      const result = fixedOf(el.properties.map(p => p.deepClone()));
      if (result instanceof ThrownFailure) throw new ThrownFailure(result.error);
      const item = new EObject(
        fixedOf(result),
        el.commaAfterSpread,
        el.isSingleLine,
        el.isParenthesized,
        el.wasOriginallyMacro,
        el.closeBraceLoc,
      );
      return { kind: ExprTag.EObject, value: item };
    }
    case ExprTag.ESpread: {
      const el = this_.value;
      const item = new ESpread(el.value.deepCloneNoDetach());
      return { kind: ExprTag.ESpread, value: item };
    }
    case ExprTag.ETemplate: {
      const el = this_.value;
      const tag = el.tag;
      const item = new ETemplate(
        tag !== null ? new TemplateTag(tag.expr.deepCloneNoDetach(), tag.kind) : null,
        el.parts,
        templateContentsShallowClone(el.head),
      );
      return { kind: ExprTag.ETemplate, value: item };
    }
    case ExprTag.ERegExp: {
      const el = this_.value;
      const item = new ERegExp(el.value, el.flagsOffset);
      return { kind: ExprTag.ERegExp, value: item };
    }
    case ExprTag.EAwait: {
      const el = this_.value;
      const item = new EAwait(el.value.deepCloneNoDetach());
      return { kind: ExprTag.EAwait, value: item };
    }
    case ExprTag.EYield: {
      const el = this_.value;
      const value = el.value;
      const item = new EYield(value !== null ? value.deepCloneNoDetach() : null, el.isStar);
      return { kind: ExprTag.EYield, value: item };
    }
    case ExprTag.EIf: {
      const el = this_.value;
      const item = new EIf(el.test.deepCloneNoDetach(), el.yes.deepCloneNoDetach(), el.no.deepCloneNoDetach());
      return { kind: ExprTag.EIf, value: item };
    }
    case ExprTag.EImport: {
      const el = this_.value;
      const item = new EImport(el.expr.deepCloneNoDetach(), el.options.deepCloneNoDetach(), el.importRecordIndex, el.namespaceRef);
      return { kind: ExprTag.EImport, value: item };
    }
    case ExprTag.EBigInt: {
      const el = this_.value;
      const item = new EBigInt(el.value);
      return { kind: ExprTag.EBigInt, value: item };
    }
    case ExprTag.EString: {
      const el = this_.value;
      const item = el.copy();
      return { kind: ExprTag.EString, value: item };
    }
    case ExprTag.EInlinedEnum: {
      const el = this_.value;
      const item = new EInlinedEnum(el.value, el.comment);
      return { kind: ExprTag.EInlinedEnum, value: item };
    }
    default:
      return this_;
  }
}

/**
 * "const values" here refers to expressions that can participate in constant
 * inlining, as they have no side effects on instantiation, and there would be
 * no observable difference if duplicated. This is a subset of canBeMoved()
 */
export function exprDataCanBeConstValue(exprData: ExprData): boolean {
  switch (exprData.kind) {
    case ExprTag.ENumber:
    case ExprTag.EBoolean:
    case ExprTag.EBranchBoolean:
    case ExprTag.ENull:
    case ExprTag.EUndefined:
    case ExprTag.EInlinedEnum:
      return true;
    case ExprTag.EString: {
      const str = exprData.value;
      return str.next === null;
    }
    case ExprTag.EArray: {
      const array = exprData.value;
      return array.wasOriginallyMacro;
    }
    case ExprTag.EObject: {
      const object = exprData.value;
      return object.wasOriginallyMacro;
    }
    default:
      return false;
  }
}

/**
 * Expressions that can be moved are those that do not have side
 * effects on their own. This is used to determine what can be moved
 * outside of a module wrapper (__esm/__commonJS).
 */
export function exprDataCanBeMoved(exprData: ExprData): boolean {
  switch (exprData.kind) {
    case ExprTag.EClass: {
      const class_ = exprData.value;
      return class_.canBeMoved();
    }
    case ExprTag.EArrow:
    case ExprTag.EFunction:
    case ExprTag.ENumber:
    case ExprTag.EBoolean:
    case ExprTag.EBranchBoolean:
    case ExprTag.ENull:
    case ExprTag.EUndefined:
    case ExprTag.EBigInt:
    case ExprTag.EString:
    case ExprTag.EInlinedEnum:
    case ExprTag.EImportMeta:
      return true;
    case ExprTag.ETemplate: {
      const template = exprData.value;
      return template.tag === null && template.getParts().length === 0;
    }
    case ExprTag.EArray: {
      const array = exprData.value;
      return array.wasOriginallyMacro;
    }
    case ExprTag.EObject: {
      const object = exprData.value;
      return object.wasOriginallyMacro;
    }
    default:
      return false;
  }
}

export function exprDataIsSafeToString(exprData: ExprData): boolean {
  if (exprData.kind === ExprTag.EString) {
    const str = exprData.value;
    return str.next === null;
  }
  if (
    exprData.kind === ExprTag.ENumber ||
    exprData.kind === ExprTag.EBoolean ||
    exprData.kind === ExprTag.EBranchBoolean ||
    exprData.kind === ExprTag.EUndefined ||
    exprData.kind === ExprTag.ENull
  )
    return true;
  return false;
}

export function exprDataKnownPrimitive(exprData: ExprData): PrimitiveType {
  return exprDataKnownPrimitiveWithCheck(exprData);
}

function exprDataKnownPrimitiveWithCheck(exprData: ExprData): PrimitiveType {
  if (!hasStack()) return PrimitiveType.Unknown;
  switch (exprData.kind) {
    case ExprTag.EBigInt:
      return PrimitiveType.Bigint;
    case ExprTag.EBoolean:
    case ExprTag.EBranchBoolean:
      return PrimitiveType.Boolean;
    case ExprTag.ENull:
      return PrimitiveType.Null;
    case ExprTag.ENumber:
      return PrimitiveType.Number;
    case ExprTag.EString:
      return PrimitiveType.String;
    case ExprTag.EUndefined:
      return PrimitiveType.Undefined;
    case ExprTag.ETemplate: {
      const t = exprData.value;
      if (t.tag === null) return PrimitiveType.String;
      return PrimitiveType.Unknown;
    }
    case ExprTag.EIf: {
      const eIf = exprData.value;
      return exprDataMergeKnownPrimitiveWithCheck(eIf.yes.data, eIf.no.data);
    }
    case ExprTag.EBinary: {
      const binary = exprData.value;
      {
        switch (binary.op) {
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
            return PrimitiveType.Boolean;
          case OpCode.BinLogicalOr:
          case OpCode.BinLogicalAnd:
            return exprDataMergeKnownPrimitiveWithCheck(binary.left.data, binary.right.data);
          case OpCode.BinNullishCoalescing: {
            const left: PrimitiveType = exprDataKnownPrimitiveWithCheck(binary.left.data);
            const right: PrimitiveType = exprDataKnownPrimitiveWithCheck(binary.right.data);
            if (left === PrimitiveType.Null || left === PrimitiveType.Undefined) return right;
            if (left !== PrimitiveType.Unknown) {
              if (left !== PrimitiveType.Mixed) return left;
              if (right !== PrimitiveType.Unknown) return PrimitiveType.Mixed;
            }
            break;
          }
          case OpCode.BinAdd: {
            const left: PrimitiveType = exprDataKnownPrimitiveWithCheck(binary.left.data);
            const right: PrimitiveType = exprDataKnownPrimitiveWithCheck(binary.right.data);
            if (left === PrimitiveType.String || right === PrimitiveType.String) return PrimitiveType.String;
            if (left === PrimitiveType.Bigint || right === PrimitiveType.Bigint) return PrimitiveType.Bigint;
            const leftOk = left !== PrimitiveType.Unknown && left !== PrimitiveType.Mixed;
            const rightOk = right !== PrimitiveType.Unknown && right !== PrimitiveType.Mixed;
            if (leftOk && rightOk) return PrimitiveType.Number;
            return PrimitiveType.Mixed;
          }
          case OpCode.BinSub:
          case OpCode.BinSubAssign:
          case OpCode.BinMul:
          case OpCode.BinMulAssign:
          case OpCode.BinDiv:
          case OpCode.BinDivAssign:
          case OpCode.BinRem:
          case OpCode.BinRemAssign:
          case OpCode.BinPow:
          case OpCode.BinPowAssign:
          case OpCode.BinBitwiseAnd:
          case OpCode.BinBitwiseAndAssign:
          case OpCode.BinBitwiseOr:
          case OpCode.BinBitwiseOrAssign:
          case OpCode.BinBitwiseXor:
          case OpCode.BinBitwiseXorAssign:
          case OpCode.BinShl:
          case OpCode.BinShlAssign:
          case OpCode.BinShr:
          case OpCode.BinShrAssign:
          case OpCode.BinUShr:
          case OpCode.BinUShrAssign:
            return PrimitiveType.Mixed;
          case OpCode.BinAssign:
          case OpCode.BinComma:
            return exprDataKnownPrimitiveWithCheck(binary.right.data);
        }
        return PrimitiveType.Unknown;
      }
      break;
    }
    case ExprTag.EUnary: {
      const unary = exprData.value;
      switch (unary.op) {
        case OpCode.UnVoid:
          return PrimitiveType.Undefined;
        case OpCode.UnTypeof:
          return PrimitiveType.String;
        case OpCode.UnNot:
        case OpCode.UnDelete:
          return PrimitiveType.Boolean;
        case OpCode.UnPos:
          return PrimitiveType.Number;
        case OpCode.UnNeg:
        case OpCode.UnCpl: {
          const knownPrimitiveWithCheck = exprDataKnownPrimitiveWithCheck(unary.value.data);
          if (knownPrimitiveWithCheck === PrimitiveType.Bigint) return PrimitiveType.Bigint;
          if (knownPrimitiveWithCheck === PrimitiveType.Unknown || knownPrimitiveWithCheck === PrimitiveType.Mixed)
            return PrimitiveType.Mixed;
          return PrimitiveType.Number;
        }
        case OpCode.UnPreDec:
        case OpCode.UnPreInc:
        case OpCode.UnPostDec:
        case OpCode.UnPostInc:
          return PrimitiveType.Mixed;
        default:
          return PrimitiveType.Unknown;
      }
    }
    case ExprTag.EInlinedEnum: {
      const inlined = exprData.value;
      return exprDataKnownPrimitiveWithCheck(inlined.value.data);
    }
    default:
      return PrimitiveType.Unknown;
  }
}

function exprDataMergeKnownPrimitiveWithCheck(exprData: ExprData, rhs: ExprData): PrimitiveType {
  return primitiveTypeMerge(exprDataKnownPrimitiveWithCheck(exprData), exprDataKnownPrimitiveWithCheck(rhs));
}

/**
 * Returns true if the result of the "typeof" operator on this expression is
 * statically determined and this expression has no side effects (i.e. can be
 * removed without consequence).
 */
export function exprDataToTypeof(exprData: ExprData): Bytes | null {
  "use inline";
  return exprTagTypeof(exprData.kind);
}
