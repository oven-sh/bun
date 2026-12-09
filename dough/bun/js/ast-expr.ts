import { bytesOf, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { hasStack } from "./base/failure.ts";
import type { SymbolRef } from "./base/ref.ts";
import { OpCode } from "./ast-op.ts";
import { Class } from "./ast-g.ts";
import type { Loc } from "./ast.ts";
import {
  EArray,
  EArrow,
  EBigInt,
  EBinary,
  ECall,
  EDot,
  EFunction,
  EIndex,
  EJSXElement,
  ENameOfSymbol,
  ENew,
  EObject,
  ESpread,
  EUnary,
  NoTomlDateTimeKind,
  eIdentifierInit,
  eNumberToString,
} from "./ast-e.ts";
import type {
  EBoolean,
  ECommonJSExportIdentifier,
  EIdentifier,
  EImportIdentifier,
  EImportMetaMain,
  ENewTarget,
  ENumber,
  EPrivateIdentifier,
  ESpecial,
} from "./ast-e.ts";
import { EAwait, EIf, EImport, EInlinedEnum, ERegExp, ERequireString, EString, ETemplate, EYield } from "./ast-e-2.ts";
import type { ERequireResolveString } from "./ast-e-2.ts";
import { exprDataCanBeConstValue, exprDataCanBeMoved, exprDataDeepCloneNoDetach, exprDataKnownPrimitive } from "./ast-expr-2.ts";
import { exprDataExtractNumericValue, exprDataExtractStringValue } from "./ast-expr-3.ts";
import { MAX_SAFE_INTEGER, MIN_SAFE_INTEGER, NoOptionalChain } from "./ast-nodes.ts";

const BYTES_0 = bytesOf("0");
const BYTES_NULL = bytesOf("null");
const BYTES_UNDEFINED = bytesOf("undefined");
const BYTES_TRUE = bytesOf("true");
const BYTES_FALSE = bytesOf("false");
const BYTES_FUNCTION_SPACE_STRING_28_29_SPACE_7b_SPACE_5b_NATIVE_SPACE_CODE_5d_SPACE_7d = bytesOf("function String() { [native code] }");
const BYTES_FUNCTION_SPACE_REGEXP_28_29_SPACE_7b_SPACE_5b_NATIVE_SPACE_CODE_5d_SPACE_7d = bytesOf("function RegExp() { [native code] }");

export class Expr implements Value {
  constructor(
    readonly loc: Loc,
    readonly data: ExprData,
  ) {}

  static initial(): Expr {
    return EXPR_EMPTY;
  }

  isAnonymousNamed(): boolean {
    const data = this.data;
    switch (data.kind) {
      case ExprTag.EArrow:
        return true;
      case ExprTag.EFunction: {
        const func = data.value;
        return func.func.name === null;
      }
      case ExprTag.EClass: {
        const class_ = data.value;
        return class_.className === null;
      }
      default:
        return false;
    }
  }

  canBeInlinedFromPropertyAccess(): boolean {
    const data = this.data;
    switch (data.kind) {
      case ExprTag.ESpread:
        return false;
      case ExprTag.EMissing:
        return false;
      case ExprTag.EDot: {
        const e = data.value;
        return e.optionalChain === NoOptionalChain.None;
      }
      case ExprTag.EIndex: {
        const e = data.value;
        return e.optionalChain === NoOptionalChain.None;
      }
      case ExprTag.ECall: {
        const e = data.value;
        return e.optionalChain === NoOptionalChain.None;
      }
      default:
        return true;
    }
  }

  canBeConstValue(): boolean {
    return exprDataCanBeConstValue(this.data);
  }

  canBeMoved(): boolean {
    return exprDataCanBeMoved(this.data);
  }

  unwrapInlined(): Expr {
    const data = this.data;
    if (data.kind === ExprTag.EInlinedEnum) {
      const inlined = data.value;
      return inlined.value;
    }
    return this;
  }

  static initIdentifier(ref: SymbolRef, loc: Loc): Expr {
    "use inline";
    return new Expr(loc, { kind: ExprTag.EIdentifier, value: eIdentifierInit(ref) });
  }

  toEmpty(): Expr {
    return new Expr(this.loc, { kind: ExprTag.EMissing });
  }

  deepCloneNoDetach(): Expr {
    "use inline";
    return new Expr(this.loc, exprDataDeepCloneNoDetach(this.data));
  }

  isString(): boolean {
    "use inline";
    const data = this.data;
    if (data.kind === ExprTag.EString) return true;
    return false;
  }

  /** Calls `is_match` with every expression that is in tail position when `self` is the value of a `return`. */
  anyInTailPosition(isMatch: (a: Expr) => boolean): boolean {
    const data = this.data;
    if (data.kind === ExprTag.EIf) {
      const either = data.value;
      return either.yes.anyInTailPosition(isMatch) || either.no.anyInTailPosition(isMatch);
    }
    if (
      data.kind === ExprTag.EBinary &&
      (data.value.op === OpCode.BinComma ||
        data.value.op === OpCode.BinLogicalAnd ||
        data.value.op === OpCode.BinLogicalOr ||
        data.value.op === OpCode.BinNullishCoalescing)
    ) {
      const binary = data.value;
      return binary.right.anyInTailPosition(isMatch);
    }
    return isMatch(this);
  }

  /** Whether `return self` makes a tail call. */
  endsInCall(): boolean {
    return this.anyInTailPosition((last: Expr): boolean => {
      const data = last.data;
      if (data.kind === ExprTag.ECall || data.kind === ExprTag.ERequireString || data.kind === ExprTag.ERequireResolveString) return true;
      if (data.kind === ExprTag.ETemplate) {
        const template = data.value;
        return template.tag !== null;
      }
      return false;
    });
  }

  /** Look up `name` among the properties of an object-literal expression. */
  asProperty(name: Uint8Array): Query | null {
    const data = this.data;
    if (data.kind === ExprTag.EObject) {
      const obj = data.value;
      if (obj.properties.length === 0) return null;
      return obj.asProperty(name);
    }
    return null;
  }

  get(name: Uint8Array): Expr | null {
    const it = this.asProperty(name);
    return it !== null ? it.expr : null;
  }

  asStringLiteral(): Bytes | null {
    "use inline";
    const data = this.data;
    if (data.kind !== ExprTag.EString) return null;
    const s = data.value;
    const found = s.string();
    return found;
  }

  /**
   * The goal of this function is to "rotate" the AST if it's possible to use the
   * left-associative property of the operator to avoid unnecessary parentheses.
   *
   * When using this, make absolutely sure that the operator is actually
   * associative. For example, the "-" operator is not associative for
   * floating-point numbers.
   */
  static joinWithLeftAssociativeOp(op: OpCode, a: Expr, b: Expr): Expr {
    return Expr.joinWithLeftAssociativeOpWithCheck(op, a, b);
  }

  static joinWithLeftAssociativeOpWithCheck(op: OpCode, a: Expr, b: Expr): Expr {
    if (hasStack()) {
      // "(a, b) op c" => "a, b op c"
      const data = a.data;
      if (data.kind === ExprTag.EBinary) {
        let comma: EBinary = data.value;
        if (comma.op === OpCode.BinComma) {
          comma.right = Expr.joinWithLeftAssociativeOpWithCheck(op, comma.right, b);
          return a;
        }
      }
      // "a op (b op c)" => "(a op b) op c"
      // "a op (b op (c op d))" => "((a op b) op c) op d"
      const data2 = b.data;
      if (data2.kind === ExprTag.EBinary) {
        const binary = data2.value;
        if (binary.op === op)
          return Expr.joinWithLeftAssociativeOpWithCheck(op, Expr.joinWithLeftAssociativeOpWithCheck(op, a, binary.left), binary.right);
      }
    }
    // "a op b" => "a op b"
    // "(a op b) op c" => "(a op b) op c"
    return new Expr(a.loc, { kind: ExprTag.EBinary, value: new EBinary(a, b, op) });
  }

  joinWithComma(b: Expr): Expr {
    if (this.isMissing()) return b;
    if (b.isMissing()) return this;
    return new Expr(this.loc, { kind: ExprTag.EBinary, value: new EBinary(this, b, OpCode.BinComma) });
  }

  static joinAllWithComma(all: Expr[]): Expr {
    if (all.length === 1) return all[0];
    if (all.length === 2) return all[0].joinWithComma(all[1]);
    let expr: Expr = all[0];
    for (let i = 1; i < all.length; i++) {
      const it = all[i];
      expr = expr.joinWithComma(it);
    }
    return expr;
  }

  static extractNumericValuesInSafeRange(left: ExprData, right: ExprData): number[] | null {
    const lValue = exprDataExtractNumericValue(left);
    if (lValue === null) return null;
    const rValue = exprDataExtractNumericValue(right);
    if (rValue === null) return null;
    // Check for NaN and return null if either value is NaN
    if (Number.isNaN(lValue) || Number.isNaN(rValue)) return null;
    if (Math.abs(lValue) === Infinity || Math.abs(rValue) === Infinity) return [lValue, rValue];
    if (lValue > MAX_SAFE_INTEGER || rValue > MAX_SAFE_INTEGER) return null;
    if (lValue < MIN_SAFE_INTEGER || rValue < MIN_SAFE_INTEGER) return null;
    return [lValue, rValue];
  }

  static extractNumericValues(left: ExprData, right: ExprData): number[] | null {
    const found = exprDataExtractNumericValue(left);
    if (found === null) return null;
    const found2 = exprDataExtractNumericValue(right);
    if (found2 === null) return null;
    return [found, found2];
  }

  static extractStringValues(left: ExprData, right: ExprData): EString[] | null {
    const found = exprDataExtractStringValue(left);
    if (found === null) return null;
    let lString: EString = found;
    const found2 = exprDataExtractStringValue(right);
    if (found2 === null) return null;
    let rString: EString = found2;
    // `extract_string_value` returns the arena `StoreRef`; mutate via DerefMut.
    lString.resolveRopeIfNeeded();
    rString.resolveRopeIfNeeded();
    if (lString.isUtf8() !== rString.isUtf8()) return null;
    return [lString, rString];
  }

  isMissing(): boolean {
    "use inline";
    const data = this.data;
    if (data.kind === ExprTag.EMissing) return true;
    return false;
  }

  isEmpty(): boolean {
    "use inline";
    const data = this.data;
    if (data.kind === ExprTag.EMissing) return true;
    return false;
  }

  static assign(a: Expr, b: Expr): Expr {
    "use inline";
    return new Expr(a.loc, { kind: ExprTag.EBinary, value: new EBinary(a, b, OpCode.BinAssign) });
  }

  isPrimitiveLiteral(): boolean {
    "use inline";
    return exprTagIsPrimitiveLiteral(this.data.kind);
  }

  atEBoolean(t: EBoolean): Expr {
    "use inline";
    return new Expr(this.loc, { kind: ExprTag.EBoolean, value: t });
  }

  not(): Expr {
    const it = this.maybeSimplifyNot();
    return it !== null ? it : new Expr(this.loc, { kind: ExprTag.EUnary, value: new EUnary(OpCode.UnNot, this, 0) });
  }

  hasValueForThisInCall(): boolean {
    "use inline";
    const data = this.data;
    if (data.kind === ExprTag.EDot || data.kind === ExprTag.EIndex) return true;
    return false;
  }

  /**
   * The given "expr" argument should be the operand of a "!" prefix operator
   * (i.e. the "x" in "!x"). This returns a simplified expression for the
   * whole operator (i.e. the "!x") if it can be simplified, or false if not.
   * It's separate from "Not()" above to avoid allocation on failure in case
   * that is undesired.
   */
  maybeSimplifyNot(): Expr | null {
    const expr = this;
    const data = expr.data;
    switch (data.kind) {
      case ExprTag.ENull:
      case ExprTag.EUndefined:
        return expr.atEBoolean(true);
      case ExprTag.EBoolean:
      case ExprTag.EBranchBoolean: {
        const b = data.value;
        return expr.atEBoolean(!b);
      }
      case ExprTag.ENumber: {
        const n = data.value;
        return expr.atEBoolean(n === 0 || Number.isNaN(n));
      }
      case ExprTag.EBigInt: {
        const b = data.value;
        const equal = EBigInt.checkEquality(b.value, BYTES_0);
        if (equal !== null) return expr.atEBoolean(equal);
        break;
      }
      case ExprTag.EFunction:
      case ExprTag.EArrow:
      case ExprTag.ERegExp:
        return expr.atEBoolean(false);
      case ExprTag.EUnary: {
        const un = data.value;
        if (un.op === OpCode.UnNot && un.value.knownPrimitive() === PrimitiveType.Boolean) return un.value;
        break;
      }
      case ExprTag.EBinary: {
        let ex: EBinary = data.value;
        switch (ex.op) {
          case OpCode.BinLooseEq:
            // "!(a == b)" => "a != b"
            ex.op = OpCode.BinLooseNe;
            return expr;
          case OpCode.BinLooseNe:
            // "!(a != b)" => "a == b"
            ex.op = OpCode.BinLooseEq;
            return expr;
          case OpCode.BinStrictEq:
            // "!(a === b)" => "a !== b"
            ex.op = OpCode.BinStrictNe;
            return expr;
          case OpCode.BinStrictNe:
            // "!(a !== b)" => "a === b"
            ex.op = OpCode.BinStrictEq;
            return expr;
          case OpCode.BinComma:
            // "!(a, b)" => "a, !b"
            ex.right = ex.right.not();
            return expr;
        }
        break;
      }
      case ExprTag.EInlinedEnum: {
        const inlined = data.value;
        return inlined.value.maybeSimplifyNot();
      }
    }
    return null;
  }

  toStringExprWithoutSideEffects(): Expr | null {
    const expr = this;
    const unwrapped = expr.unwrapInlined();
    let slice: Bytes | null;
    const data = unwrapped.data;
    switch (data.kind) {
      case ExprTag.ENull:
        slice = BYTES_NULL;
        break;
      case ExprTag.EString:
        return expr;
      case ExprTag.EUndefined:
        slice = BYTES_UNDEFINED;
        break;
      case ExprTag.EBoolean:
      case ExprTag.EBranchBoolean: {
        const data2 = data.value;
        slice = data2 ? BYTES_TRUE : BYTES_FALSE;
        break;
      }
      case ExprTag.EBigInt: {
        const bigint = data.value;
        if (EBigInt.hasRadix(bigint.value)) {
          slice = null;
        } else {
          slice = bigint.value;
        }
        break;
      }
      case ExprTag.ENumber: {
        const num = data.value;
        slice = eNumberToString(num);
        break;
      }
      case ExprTag.ERegExp: {
        const regexp = data.value;
        slice = regexp.value;
        break;
      }
      case ExprTag.EDot: {
        const dot = data.value;
        brk: {
          // This is dumb but some JavaScript obfuscators use this to generate string literals
          if (isText(dot.name, "constructor")) {
            const data2 = dot.target.data;
            if (data2.kind === ExprTag.EString) {
              slice = BYTES_FUNCTION_SPACE_STRING_28_29_SPACE_7b_SPACE_5b_NATIVE_SPACE_CODE_5d_SPACE_7d;
            } else if (data2.kind === ExprTag.ERegExp) {
              slice = BYTES_FUNCTION_SPACE_REGEXP_28_29_SPACE_7b_SPACE_5b_NATIVE_SPACE_CODE_5d_SPACE_7d;
            } else {
              slice = null;
            }
            break brk;
          }
          slice = null;
        }
        break;
      }
      default:
        slice = null;
    }
    return slice !== null
      ? new Expr(expr.loc, { kind: ExprTag.EString, value: new EString(slice, null, null, 0, false, false, NoTomlDateTimeKind.None) })
      : null;
  }

  knownPrimitive(): PrimitiveType {
    "use inline";
    return exprDataKnownPrimitive(this.data);
  }

  withData(data: ExprData): Expr {
    return new Expr(this.loc, data);
  }
}

export class Query implements Value {
  constructor(
    readonly expr: Expr,
    readonly loc: Loc,
    readonly i: u32,
  ) {}
}

export const EXPR_EMPTY: Expr = new Expr(-1, { kind: ExprTag.EMissing });

export const enum EFlags {
  None,
  TsDecorator,
  /** Between the `?` and `:` of a conditional, where an arrow return type is ambiguous. */
  AfterQuestionAndBeforeColon,
}

export const enum ExprTag {
  EArray,
  EUnary,
  EBinary,
  EClass,
  ENew,
  EFunction,
  ECall,
  EDot,
  EIndex,
  EArrow,
  EJsxElement,
  EObject,
  EObjectJSON,
  EArrayJSON,
  ESpread,
  ETemplate,
  ERegExp,
  EAwait,
  EYield,
  EIf,
  EImport,
  EIdentifier,
  EImportIdentifier,
  EPrivateIdentifier,
  ECommonjsExportIdentifier,
  EBoolean,
  /**
   * Like e_boolean, but produced by `feature()` from `bun:bundle`.
   * This tag ensures feature() can only be used directly in conditional
   * contexts (if statements, ternaries). Invalid usage is caught during
   * the visit phase when this expression appears outside a branch condition.
   */
  EBranchBoolean,
  ENumber,
  EBigInt,
  EString,
  ERequireString,
  ERequireResolveString,
  ERequireCallTarget,
  ERequireResolveCallTarget,
  EMissing,
  EThis,
  ESuper,
  ENull,
  EUndefined,
  ENewTarget,
  EImportMeta,
  EImportMetaMain,
  ERequireMain,
  ESpecial,
  EInlinedEnum,
  ENameOfSymbol,
}

export function exprTagIsPrimitiveLiteral(exprTag: ExprTag): boolean {
  if (
    exprTag === ExprTag.ENull ||
    exprTag === ExprTag.EUndefined ||
    exprTag === ExprTag.EString ||
    exprTag === ExprTag.EBoolean ||
    exprTag === ExprTag.EBranchBoolean ||
    exprTag === ExprTag.ENumber ||
    exprTag === ExprTag.EBigInt
  )
    return true;
  return false;
}

export function exprTagTypeof(tag: ExprTag): Bytes | null {
  let it: string;
  switch (tag) {
    case ExprTag.ENull:
    case ExprTag.ERegExp:
      it = "object";
      break;
    case ExprTag.EUndefined:
      it = "undefined";
      break;
    case ExprTag.EBoolean:
    case ExprTag.EBranchBoolean:
      it = "boolean";
      break;
    case ExprTag.ENumber:
      it = "number";
      break;
    case ExprTag.EBigInt:
      it = "bigint";
      break;
    case ExprTag.EString:
      it = "string";
      break;
    case ExprTag.EFunction:
    case ExprTag.EArrow:
      it = "function";
      break;
    default:
      return null;
  }
  return bytesOf(it);
}

export const enum PrimitiveType {
  Unknown,
  Mixed,
  Null,
  Undefined,
  Boolean,
  Number,
  String,
  Bigint,
}

export function primitiveTypeMerge(leftKnown: PrimitiveType, rightKnown: PrimitiveType): PrimitiveType {
  if (rightKnown === PrimitiveType.Unknown || leftKnown === PrimitiveType.Unknown) return PrimitiveType.Unknown;
  if (leftKnown === rightKnown) return leftKnown;
  return PrimitiveType.Mixed;
}

/**
 * Tagged union of expression payloads. Pointer variants are arena-allocated
 * `StoreRef<E::*>` (thin `NonNull` into `expr::data::Store` / a bump arena);
 * inline variants are stored by value. `StoreRef` is `Copy` + `Deref`, so
 * `Data` is `Copy` and `let Data::EBinary(b) = data; b.op` works.
 */

export type ExprData =
  | { readonly kind: ExprTag.EArray; readonly value: EArray }
  | { readonly kind: ExprTag.EUnary; readonly value: EUnary }
  | { readonly kind: ExprTag.EBinary; readonly value: EBinary }
  | { readonly kind: ExprTag.EClass; readonly value: Class }
  | { readonly kind: ExprTag.ENew; readonly value: ENew }
  | { readonly kind: ExprTag.EFunction; readonly value: EFunction }
  | { readonly kind: ExprTag.ECall; readonly value: ECall }
  | { readonly kind: ExprTag.EDot; readonly value: EDot }
  | { readonly kind: ExprTag.EIndex; readonly value: EIndex }
  | { readonly kind: ExprTag.EArrow; readonly value: EArrow }
  | { readonly kind: ExprTag.EJsxElement; readonly value: EJSXElement }
  | { readonly kind: ExprTag.EObject; readonly value: EObject }
  | { readonly kind: ExprTag.ESpread; readonly value: ESpread }
  | { readonly kind: ExprTag.ETemplate; readonly value: ETemplate }
  | { readonly kind: ExprTag.ERegExp; readonly value: ERegExp }
  | { readonly kind: ExprTag.EAwait; readonly value: EAwait }
  | { readonly kind: ExprTag.EYield; readonly value: EYield }
  | { readonly kind: ExprTag.EIf; readonly value: EIf }
  | { readonly kind: ExprTag.EImport; readonly value: EImport }
  | { readonly kind: ExprTag.EIdentifier; readonly value: EIdentifier }
  | { readonly kind: ExprTag.EImportIdentifier; readonly value: EImportIdentifier }
  | { readonly kind: ExprTag.EPrivateIdentifier; readonly value: EPrivateIdentifier }
  | { readonly kind: ExprTag.ECommonjsExportIdentifier; readonly value: ECommonJSExportIdentifier }
  | { readonly kind: ExprTag.EBoolean; readonly value: EBoolean }
  | { readonly kind: ExprTag.EBranchBoolean; readonly value: EBoolean }
  | { readonly kind: ExprTag.ENumber; readonly value: ENumber }
  | { readonly kind: ExprTag.EBigInt; readonly value: EBigInt }
  | { readonly kind: ExprTag.EString; readonly value: EString }
  | { readonly kind: ExprTag.ERequireString; readonly value: ERequireString }
  | { readonly kind: ExprTag.ERequireResolveString; readonly value: ERequireResolveString }
  | { readonly kind: ExprTag.ERequireCallTarget }
  | { readonly kind: ExprTag.ERequireResolveCallTarget }
  | { readonly kind: ExprTag.EMissing }
  | { readonly kind: ExprTag.EThis }
  | { readonly kind: ExprTag.ESuper }
  | { readonly kind: ExprTag.ENull }
  | { readonly kind: ExprTag.EUndefined }
  | { readonly kind: ExprTag.ENewTarget; readonly value: ENewTarget }
  | { readonly kind: ExprTag.EImportMeta }
  | { readonly kind: ExprTag.EImportMetaMain; readonly value: EImportMetaMain }
  | { readonly kind: ExprTag.ERequireMain }
  | { readonly kind: ExprTag.ESpecial; readonly value: ESpecial }
  | { readonly kind: ExprTag.EInlinedEnum; readonly value: EInlinedEnum }
  | { readonly kind: ExprTag.ENameOfSymbol; readonly value: ENameOfSymbol };

export function exprDataEString(exprData: ExprData): EString | null {
  "use inline";
  if (exprData.kind === ExprTag.EString) {
    const s = exprData.value;
    return s;
  }
  return null;
}
