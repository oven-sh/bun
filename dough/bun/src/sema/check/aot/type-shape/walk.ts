"use on demand";
"use among threads";
import { Vec, pinned } from "../../../../../rust/vec.ts";
import { Wide } from "../../../../../rust/wide.ts";
import { floatOf } from "dough";
import type { SemaAtom } from "../../../atom.ts";
import { FunctionRef, GaveUp, ThrownGaveUp } from "../answers.ts";
import { restsOnInexactPower } from "../enum-constants.ts";
import type { Queries } from "../inferred-from-use.ts";
import { list } from "../queries.ts";
import { Trust, fileTrust, symbolTrust } from "../trust.ts";
import { AnythingReason, type ShapeKind, ShapeKindTag, TupleElement, TupleElementKind, TypeShape } from "../type-shape.ts";
import { walkIntersection } from "./intersections.ts";
import { shapeOfAnonymousType, shapeOfObjectType, shapeOfReference } from "./objects.ts";
import { hasCostlyBaseConstraint } from "./recursive-conditionals.ts";
import { shapeOfUnion } from "./unions.ts";
import { constraintOfTypeParam, declaredType } from "../../decl.ts";
import { data, isStackLow } from "../../index.ts";
import { baseConstraintOf } from "../../relate.ts";
import { typeArguments } from "../../shape.ts";
import type { Sym } from "../../../program.ts";
import {
  ELEM_FLAGS_OPTIONAL,
  ELEM_FLAGS_REST,
  ELEM_FLAGS_VARIADIC,
  type EnumValue,
  EnumValueKind,
  Intrinsic,
  TypeDataKind,
  type TypeId,
  type UniqueSymbolDeclaration,
  UniqueSymbolDeclarationKind,
} from "../../../types.ts";

export const enum WalkStepKind {
  Finished,
  Continue,
}
export type WalkStep =
  { readonly kind: WalkStepKind.Finished; readonly value: TypeShape } | { readonly kind: WalkStepKind.Continue; readonly value: TypeId };

function shapeOfIntrinsic(intrinsic: Intrinsic): ShapeKind | ThrownGaveUp {
  switch (intrinsic) {
    case Intrinsic.Unresolved:
      return new ThrownGaveUp(GaveUp.Unresolved);
    case Intrinsic.Error:
      return new ThrownGaveUp(GaveUp.ErrorType);
    case Intrinsic.Any:
    case Intrinsic.Auto:
    case Intrinsic.IntrinsicMarker:
    case Intrinsic.Wildcard:
    case Intrinsic.NonInferrableAny:
      return { kind: ShapeKindTag.Anything, value: AnythingReason.Any };
    case Intrinsic.Unknown:
      return { kind: ShapeKindTag.Anything, value: AnythingReason.Unknown };
    case Intrinsic.Void:
      return { kind: ShapeKindTag.Anything, value: AnythingReason.Void };
    case Intrinsic.Undefined:
    case Intrinsic.Missing:
    case Intrinsic.UndefinedWidening:
      return { kind: ShapeKindTag.Undefined };
    case Intrinsic.Null:
    case Intrinsic.NullWidening:
      return { kind: ShapeKindTag.Null };
    case Intrinsic.String:
      return { kind: ShapeKindTag.String };
    case Intrinsic.Number:
      return { kind: ShapeKindTag.Number };
    case Intrinsic.BigInt:
      return { kind: ShapeKindTag.BigInt };
    case Intrinsic.Symbol:
      return { kind: ShapeKindTag.Symbol };
    case Intrinsic.Object:
      return { kind: ShapeKindTag.AnyObject };
    default:
      return { kind: ShapeKindTag.Never };
  }
}

function tupleElementKind(flags: Wide): TupleElementKind {
  "use inline";
  if (flags.and(ELEM_FLAGS_VARIADIC).equals(ELEM_FLAGS_VARIADIC)) return TupleElementKind.Variadic;
  if (flags.and(ELEM_FLAGS_REST).equals(ELEM_FLAGS_REST)) return TupleElementKind.Rest;
  if (flags.and(ELEM_FLAGS_OPTIONAL).equals(ELEM_FLAGS_OPTIONAL)) return TupleElementKind.Optional;
  return TupleElementKind.Required;
}

export function computeTypeShape(self: Pinned<Queries>, ty: TypeId): TypeShape | ThrownGaveUp {
  if (isStackLow(self.c)) return new ThrownGaveUp(GaveUp.Unresolved);
  let current: TypeId = ty;
  const visited = pinned(new Vec<u32>(64));
  for (;;) {
    if (visited.all().includes(current)) return new ThrownGaveUp(GaveUp.Unresolved);
    visited.push(current);
    const result = computeWalkStep(self, current);
    if (result instanceof ThrownGaveUp) return result;
    if (result.kind === WalkStepKind.Finished) return result.value;
    current = result.value;
  }
}

function computeWalkStep(self: Pinned<Queries>, ty: TypeId): WalkStep | ThrownGaveUp {
  const data2 = data(self.c, ty);
  let shape: TypeShape;
  switch (data2.it.kind) {
    case TypeDataKind.Intrinsic: {
      const intrinsic = data2.it.value;
      const result = shapeOfIntrinsic(intrinsic);
      if (result instanceof ThrownGaveUp) return result;
      shape = TypeShape.undeclared(result);
      break;
    }
    case TypeDataKind.UnresolvedName:
      return new ThrownGaveUp(GaveUp.ErrorType);
    case TypeDataKind.StringLit:
      shape = TypeShape.undeclared({ kind: ShapeKindTag.StringLiteral, value: data2.it.value });
      break;
    case TypeDataKind.NumberLit:
      shape = TypeShape.undeclared({ kind: ShapeKindTag.NumberLiteral, value: floatOf(data2.it.bits) });
      break;
    case TypeDataKind.BigIntLit:
      shape = TypeShape.undeclared({ kind: ShapeKindTag.BigIntLiteral, digits: data2.it.text, isNegative: data2.it.negative });
      break;
    case TypeDataKind.BoolLit:
      shape = TypeShape.undeclared({ kind: ShapeKindTag.BooleanLiteral, value: data2.it.value });
      break;
    case TypeDataKind.EnumLit:
      shape = shapeOfEnumMember(self, data2.it.member, data2.it.value);
      break;
    case TypeDataKind.Enum:
      shape = TypeShape.declared({ kind: ShapeKindTag.Number }, symbolTrust(self, data2.it.symbol));
      break;
    case TypeDataKind.EvolvingArray:
      shape = TypeShape.undeclared({ kind: ShapeKindTag.Anything, value: AnythingReason.Any });
      break;
    case TypeDataKind.UniqueSymbol:
      shape = shapeOfUniqueSymbol(self, data2.it.symbol);
      break;
    case TypeDataKind.TypeParam: {
      const file = data2.it.first;
      const kind: ShapeKind = { kind: ShapeKindTag.TypeVariable, constraint: constraintOfTypeParam(self.c, ty) };
      shape = TypeShape.declared(kind, fileTrust(self, file));
      break;
    }
    case TypeDataKind.Marker:
      shape = TypeShape.undeclared({ kind: ShapeKindTag.TypeVariable, constraint: null });
      break;
    case TypeDataKind.Cond:
    case TypeDataKind.IndexedAccess:
    case TypeDataKind.Keyof: {
      const constraint = hasCostlyBaseConstraint(self.c, ty) ? null : baseConstraintOf(self.c, ty);
      const constraint2 = constraint !== null && constraint !== ty ? constraint : null;
      shape = TypeShape.undeclared({ kind: ShapeKindTag.TypeVariable, constraint: constraint2 });
      break;
    }
    case TypeDataKind.ThisParam: {
      const symbol = data2.it.value;
      return { kind: WalkStepKind.Continue, value: declaredType(self.c, symbol) };
    }
    case TypeDataKind.Substitution:
      return { kind: WalkStepKind.Continue, value: data2.it.base };
    case TypeDataKind.Union: {
      const members = data2.it.value;
      const result = shapeOfUnion(self, members);
      if (result instanceof ThrownGaveUp) return result;
      shape = result;
      break;
    }
    case TypeDataKind.Intersection: {
      const parts = data2.it.value;
      const result = walkIntersection(self, ty, parts);
      if (result instanceof ThrownGaveUp) return result;
      return result;
    }
    case TypeDataKind.Ref: {
      const result = shapeOfReference(self, ty, data2.it.target);
      if (result instanceof ThrownGaveUp) return result;
      shape = result;
      break;
    }
    case TypeDataKind.Tuple: {
      const flags = data2.it.flags;
      shape = shapeOfTuple(self, ty, flags, data2.it.readonly);
      break;
    }
    case TypeDataKind.Anon:
      shape = shapeOfAnonymousType(self, ty, data2.it.origin);
      break;
    case TypeDataKind.Synth: {
      const shape2 = data2.it.value;
      const constructedBy = shape2.constructedBy;
      if (constructedBy !== null) {
        const [file, function_] = constructedBy;
        const function2 = new FunctionRef(file, function_);
        const kind: ShapeKind = { kind: ShapeKindTag.ConstructorFunctionInstance, value: function2 };
        shape = TypeShape.declared(kind, Trust.Untrusted);
      } else {
        shape = shapeOfObjectType(self, ty);
      }
      break;
    }
    case TypeDataKind.Fns:
    case TypeDataKind.ReverseMapped:
      shape = shapeOfObjectType(self, ty);
      break;
    case TypeDataKind.Template: {
      const texts = data2.it.texts;
      const types = data2.it.types;
      shape = TypeShape.undeclared({
        kind: ShapeKindTag.TemplateLiteral,
        texts: list<SemaAtom>(self, texts),
        types: list<TypeId>(self, types),
      });
      break;
    }
    case TypeDataKind.StringMapping:
      shape = TypeShape.undeclared({ kind: ShapeKindTag.String });
      break;
  }
  return { kind: WalkStepKind.Finished, value: shape };
}

function shapeOfEnumMember(self: Pinned<Queries>, member: Sym, value: EnumValue): TypeShape {
  const rests = restsOnInexactPower(self, member);
  let kind: ShapeKind;
  if (value.kind === EnumValueKind.String && !rests) {
    const text = value.value;
    kind = { kind: ShapeKindTag.StringLiteral, value: text };
  } else if (value.kind === EnumValueKind.String && rests) {
    kind = { kind: ShapeKindTag.String };
  } else if (value.kind === EnumValueKind.Number && !rests) {
    const bits = value.value;
    kind = { kind: ShapeKindTag.NumericEnumMember, value: floatOf(bits) };
  } else {
    kind = { kind: ShapeKindTag.Number };
  }
  return TypeShape.declared(kind, symbolTrust(self, member));
}

function shapeOfUniqueSymbol(self: Pinned<Queries>, declaration: UniqueSymbolDeclaration): TypeShape {
  let trust: Trust;
  switch (declaration.kind) {
    case UniqueSymbolDeclarationKind.Variable: {
      const symbol = declaration.value;
      trust = symbolTrust(self, symbol);
      break;
    }
    case UniqueSymbolDeclarationKind.Member: {
      const file = declaration.first;
      trust = fileTrust(self, file);
      break;
    }
    case UniqueSymbolDeclarationKind.SymbolConstructor:
      trust = Trust.Trusted;
      break;
  }
  return TypeShape.declared({ kind: ShapeKindTag.Symbol }, trust);
}

function shapeOfTuple(self: Pinned<Queries>, ty: TypeId, flags: Lasting<Wide[]>, readonly: boolean): TypeShape {
  const arguments_ = typeArguments(self.c, ty);
  const count = Math.min(arguments_.length, flags.length);
  const elements = pinned(new Vec<TupleElement>(64));
  elements.reserve(count);
  for (let i = 0; i < count; i++) elements.push(new TupleElement(arguments_[i], tupleElementKind(flags[i])));
  return TypeShape.undeclared({ kind: ShapeKindTag.Tuple, elements: list(self, elements.all()), isReadonly: readonly });
}
