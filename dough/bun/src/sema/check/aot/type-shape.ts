"use on demand";
"use among threads";
import { Formatter } from "../../../../rust/formatting.ts";
import type { SemaAtom } from "../../atom.ts";
import type { ClassRef, FunctionRef } from "./answers.ts";
import { type BuiltinTypeClass, Denotation } from "./builtin-types.ts";
import { Trust } from "./trust.ts";
import type { SigId, TypeId } from "../../types.ts";

export function anythingReasonFmt(self: AnythingReason, f: Formatter): true | null {
  "use inline";
  let x: string;
  switch (self) {
    case AnythingReason.Any:
      x = "Any";
      break;
    case AnythingReason.Unknown:
      x = "Unknown";
      break;
    case AnythingReason.Void:
      x = "Void";
      break;
    default:
      x = "EmptyObjectType";
      break;
  }
  f.add(x);
  return true;
}

export const enum AnythingReason {
  Any,
  Unknown,
  Void,
  EmptyObjectType,
}

export type PrimitiveKinds = u8;

export function tupleElementKindFmt(self: TupleElementKind, f: Formatter): true | null {
  "use inline";
  let x: string;
  switch (self) {
    case TupleElementKind.Required:
      x = "Required";
      break;
    case TupleElementKind.Optional:
      x = "Optional";
      break;
    case TupleElementKind.Rest:
      x = "Rest";
      break;
    default:
      x = "Variadic";
      break;
  }
  f.add(x);
  return true;
}

export const enum TupleElementKind {
  Required,
  Optional,
  Rest,
  Variadic,
}

export class TupleElement implements Value {
  constructor(
    readonly ty: TypeId,
    readonly kind: TupleElementKind,
  ) {}
}

/**
 * The signatures of a type before they are instantiated. Most questions about a function type are about the declarations of
 * its signatures, which instantiating them doesn't change, and it creates types.
 */
export class FunctionSignatures implements Value {
  constructor(readonly declared: Lasting<SigId[]>) {}
}

export const FUNCTION_SIGNATURES_NONE: FunctionSignatures = new FunctionSignatures([]);

export const enum ShapeKindTag {
  Anything,
  TypeVariable,
  Never,
  Undefined,
  Null,
  Boolean,
  BooleanLiteral,
  Number,
  NumberLiteral,
  NumericEnumMember,
  BigInt,
  BigIntLiteral,
  String,
  StringLiteral,
  TemplateLiteral,
  Symbol,
  AnyObject,
  Function,
  ClassConstructor,
  Array,
  Tuple,
  Builtin,
  Class,
  ConstructorFunctionInstance,
  Object,
  Union,
  Int32,
}
export type ShapeKind =
  | { readonly kind: ShapeKindTag.Anything; readonly value: AnythingReason }
  | { readonly kind: ShapeKindTag.TypeVariable; readonly constraint: TypeId | null }
  | { readonly kind: ShapeKindTag.Never }
  | { readonly kind: ShapeKindTag.Undefined }
  | { readonly kind: ShapeKindTag.Null }
  | { readonly kind: ShapeKindTag.Boolean }
  | { readonly kind: ShapeKindTag.BooleanLiteral; readonly value: boolean }
  | { readonly kind: ShapeKindTag.Number }
  | { readonly kind: ShapeKindTag.NumberLiteral; readonly value: number }
  | { readonly kind: ShapeKindTag.NumericEnumMember; readonly value: number }
  | { readonly kind: ShapeKindTag.BigInt }
  | { readonly kind: ShapeKindTag.BigIntLiteral; readonly digits: SemaAtom; readonly isNegative: boolean }
  | { readonly kind: ShapeKindTag.String }
  | { readonly kind: ShapeKindTag.StringLiteral; readonly value: SemaAtom }
  | { readonly kind: ShapeKindTag.TemplateLiteral; readonly texts: Lasting<SemaAtom[]>; readonly types: Lasting<TypeId[]> }
  | { readonly kind: ShapeKindTag.Symbol }
  | { readonly kind: ShapeKindTag.AnyObject }
  | { readonly kind: ShapeKindTag.Function; readonly value: FunctionSignatures }
  | { readonly kind: ShapeKindTag.ClassConstructor; readonly value: ClassRef }
  | { readonly kind: ShapeKindTag.Array; readonly element: TypeId; readonly isReadonly: boolean }
  | { readonly kind: ShapeKindTag.Tuple; readonly elements: Lasting<TupleElement[]>; readonly isReadonly: boolean }
  | { readonly kind: ShapeKindTag.Builtin; readonly class_: BuiltinTypeClass; readonly arguments_: Lasting<TypeId[]> }
  | { readonly kind: ShapeKindTag.Class; readonly value: ClassRef }
  | { readonly kind: ShapeKindTag.ConstructorFunctionInstance; readonly value: FunctionRef }
  | { readonly kind: ShapeKindTag.Object }
  | { readonly kind: ShapeKindTag.Union; readonly value: Lasting<TypeId[]> }
  | { readonly kind: ShapeKindTag.Int32; readonly base: TypeId };

export const enum BuiltinShapeKind {
  Array,
  Class,
}
export type BuiltinShape =
  { readonly kind: BuiltinShapeKind.Array } | { readonly kind: BuiltinShapeKind.Class; readonly value: BuiltinTypeClass };

export class TypeShape implements Value {
  constructor(
    readonly kind: ShapeKind,
    readonly trust: Trust,
  ) {}

  static undeclared(kind: ShapeKind): TypeShape {
    return new TypeShape(kind, Trust.Trusted);
  }

  static declared(kind: ShapeKind, trust: Trust): TypeShape {
    return new TypeShape(kind, trust);
  }

  hasMembers(): boolean {
    "use inline";
    const kind = this.kind;
    if (kind.kind === ShapeKindTag.Object || kind.kind === ShapeKindTag.Class || kind.kind === ShapeKindTag.ConstructorFunctionInstance)
      return true;
    return false;
  }

  builtinDenotation(): Denotation | null {
    const builtinShape = this.builtinShape();
    if (builtinShape === null) return null;
    const denotation = builtinShape.kind === BuiltinShapeKind.Array ? Denotation.Exact : builtinShape.value.denotation;
    return denotation;
  }

  builtinShape(): BuiltinShape | null {
    const kind = this.kind;
    if (kind.kind === ShapeKindTag.Array || kind.kind === ShapeKindTag.Tuple) return { kind: BuiltinShapeKind.Array };
    if (kind.kind === ShapeKindTag.Builtin) return { kind: BuiltinShapeKind.Class, value: kind.class_ };
    return null;
  }

  canAcceptPrimitives(): boolean {
    "use inline";
    const kind = this.kind;
    if (kind.kind === ShapeKindTag.Object || kind.kind === ShapeKindTag.Class || kind.kind === ShapeKindTag.Builtin) return true;
    return false;
  }
}

export const PRIMITIVE_KINDS_BIGINT: PrimitiveKinds = 8;
export const PRIMITIVE_KINDS_BOOLEAN: PrimitiveKinds = 4;
export const PRIMITIVE_KINDS_NUMBER: PrimitiveKinds = 2;
export const PRIMITIVE_KINDS_STRING: PrimitiveKinds = 1;
export const PRIMITIVE_KINDS_SYMBOL: PrimitiveKinds = 16;
