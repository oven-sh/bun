"use on demand";
"use among threads";
import { pinned } from "../../../../../rust/vec.ts";
import { subarray } from "dough";
import { KNOWN_Function, KNOWN_Object, ReadonlyArray } from "../../../atom.ts";
import { type ClassRef, GaveUp, ThrownGaveUp } from "../answers.ts";
import { Denotation } from "../builtin-types.ts";
import type { Queries } from "../inferred-from-use.ts";
import { builtinBase, list } from "../queries.ts";
import { compiledClass, fileTrust, objectTypeTrust, symbolTrust } from "../trust.ts";
import { AnythingReason, FUNCTION_SIGNATURES_NONE, FunctionSignatures, ShapeKindTag, TypeShape } from "../type-shape.ts";
import { localTypeParamsOfSymbol, outerTypeParamsOfSymbol } from "../../decl.ts";
import { checkerHir, data, isArray, isReferenceToGlobal } from "../../index.ts";
import { isGenericMappedType } from "../../mapped.ts";
import { isEmptyObjectType } from "../../relate.ts";
import { checkerMembers, typeArguments, uninstantiatedSignatures } from "../../shape.ts";
import { fileInIsInFactoryWithCopies } from "../../../hir.ts";
import type { Sym } from "../../../program.ts";
import {
  type Origin,
  OriginKind,
  type SigId,
  TYPE_ID_EMPTY_OBJECT,
  TYPE_ID_EMPTY_TYPE_LITERAL,
  TYPE_ID_UNKNOWN_EMPTY_OBJECT,
  TypeDataKind,
  type TypeId,
} from "../../../types.ts";
import { listDeref } from "../../../util.ts";

export function shapeOfReference(self: Pinned<Queries>, ty: TypeId, target: Sym): TypeShape | ThrownGaveUp {
  if (isArray(self.c, ty)) {
    const arguments_ = typeArguments(self.c, ty);
    if (arguments_.length === 0) return new ThrownGaveUp(GaveUp.Unresolved);
    const element = arguments_[0];
    const isReadonly = isReferenceToGlobal(self.c, ty, ReadonlyArray, 1);
    return TypeShape.undeclared({ kind: ShapeKindTag.Array, element, isReadonly });
  }
  if (isReferenceToGlobal(self.c, ty, KNOWN_Object, 0)) {
    return TypeShape.undeclared({ kind: ShapeKindTag.Anything, value: AnythingReason.EmptyObjectType });
  }
  if (isReferenceToGlobal(self.c, ty, KNOWN_Function, 0)) {
    return TypeShape.undeclared({ kind: ShapeKindTag.Function, value: FUNCTION_SIGNATURES_NONE });
  }
  const class_ = self.inputs.builtinTypes.classOf(target);
  if (class_ !== null) {
    const arguments_ = ownTypeArguments(self, ty, target);
    if (arguments_ instanceof ThrownGaveUp) return arguments_;
    return TypeShape.undeclared({ kind: ShapeKindTag.Builtin, class_, arguments_ });
  }
  const classRef = compiledClass(self, target);
  if (classRef !== null) {
    if (isClassOfCopiedFactory(self, classRef)) return TypeShape.undeclared({ kind: ShapeKindTag.Anything, value: AnythingReason.Any });
    const trust = fileTrust(self, classRef.file);
    return TypeShape.declared({ kind: ShapeKindTag.Class, value: classRef }, trust);
  }
  const own = shapeOfObjectType(self, ty);
  if (own.kind.kind !== ShapeKindTag.Object) return own;
  const base = builtinBase(self, ty);
  if (base instanceof ThrownGaveUp) return base;
  if (base !== null && base.builtinDenotation() === Denotation.Exact) return base;
  return own;
}

/** Written types name the class that the factory declares. The program creates those of its copies. */
function isClassOfCopiedFactory(self: Pinned<Queries>, class_: ClassRef): boolean {
  const hir = checkerHir(self.c, class_.file);
  return !hir.isJs && fileInIsInFactoryWithCopies(hir, hir.classes[class_.class_].start);
}

function ownTypeArguments(self: Pinned<Queries>, ty: TypeId, target: Sym): Lasting<TypeId[]> | ThrownGaveUp {
  const outer = listDeref<TypeId>(outerTypeParamsOfSymbol(self.c, target)).length;
  const own = pinned(localTypeParamsOfSymbol(self.c, target)).length;
  const arguments_ = typeArguments(self.c, ty);
  const to = outer + own;
  if (!(outer <= to && to <= arguments_.length)) return new ThrownGaveUp(GaveUp.Unresolved);
  const ownArguments = subarray(arguments_, outer, to);
  return list<TypeId>(self, ownArguments);
}

export function shapeOfAnonymousType(self: Pinned<Queries>, ty: TypeId, origin: Origin): TypeShape {
  let symbol: Sym;
  switch (origin.kind) {
    case OriginKind.TypeLiteral:
    case OriginKind.ObjectLiteral:
    case OriginKind.WidenedLiteral:
      return shapeOfObjectType(self, ty);
    case OriginKind.Mapped:
      if (isGenericMappedType(self.c, ty)) return TypeShape.undeclared({ kind: ShapeKindTag.TypeVariable, constraint: null });
      return shapeOfObjectType(self, ty);
    case OriginKind.ClassStatic: {
      const originSymbol = origin.value;
      const class_ = compiledClass(self, originSymbol);
      if (class_ !== null) {
        if (isClassOfCopiedFactory(self, class_)) return TypeShape.undeclared({ kind: ShapeKindTag.Anything, value: AnythingReason.Any });
        const trust = fileTrust(self, class_.file);
        return TypeShape.declared({ kind: ShapeKindTag.ClassConstructor, value: class_ }, trust);
      }
      const constructs = functionSignatures(self, ty, true);
      const trust = symbolTrust(self, originSymbol);
      return TypeShape.declared({ kind: ShapeKindTag.Function, value: constructs }, trust);
    }
    case OriginKind.Function: {
      const originSymbol = origin.value;
      const calls = functionSignatures(self, ty, false);
      const trust = symbolTrust(self, originSymbol);
      return TypeShape.declared({ kind: ShapeKindTag.Function, value: calls }, trust);
    }
    case OriginKind.EnumObject:
      symbol = origin.value;
      break;
    case OriginKind.Module:
      symbol = origin.value;
      break;
    case OriginKind.Namespace:
      symbol = origin.module;
      break;
    case OriginKind.GlobalThis:
      return TypeShape.undeclared({ kind: ShapeKindTag.AnyObject });
  }
  return TypeShape.declared({ kind: ShapeKindTag.AnyObject }, symbolTrust(self, symbol));
}

function hasNoSignature(self: Pinned<Queries>, ty: TypeId): boolean {
  const data2 = data(self.c, ty);
  if (data2.it.kind === TypeDataKind.Ref || data2.it.kind === TypeDataKind.Synth) {
  } else if (data2.it.kind === TypeDataKind.Anon) {
    const origin = data2.it.origin;
    if (!(
      origin.kind === OriginKind.TypeLiteral ||
      origin.kind === OriginKind.ObjectLiteral ||
      origin.kind === OriginKind.WidenedLiteral
    )) {
      return false;
    }
  } else {
    return false;
  }
  const members2 = checkerMembers(self.c, ty);
  return members2 !== null && !members2.hasSignatures();
}

export function shapeOfObjectType(self: Pinned<Queries>, ty: TypeId): TypeShape {
  if (
    ty === TYPE_ID_EMPTY_OBJECT ||
    ty === TYPE_ID_UNKNOWN_EMPTY_OBJECT ||
    ty === TYPE_ID_EMPTY_TYPE_LITERAL ||
    isEmptyObjectType(self.c, ty)
  ) {
    return TypeShape.undeclared({ kind: ShapeKindTag.Anything, value: AnythingReason.EmptyObjectType });
  }
  const trust = objectTypeTrust(self, ty);
  if (hasNoSignature(self, ty)) return TypeShape.declared({ kind: ShapeKindTag.Object }, trust);
  for (const construct of [false, true] as const) {
    const signatures = functionSignatures(self, ty, construct);
    if (signatures.declared.length !== 0) return TypeShape.declared({ kind: ShapeKindTag.Function, value: signatures }, trust);
  }
  return TypeShape.declared({ kind: ShapeKindTag.Object }, trust);
}

function functionSignatures(self: Pinned<Queries>, ty: TypeId, construct: boolean): FunctionSignatures {
  const declared = uninstantiatedSignatures(self.c, ty, construct)[0];
  return new FunctionSignatures(list<SigId>(self, declared));
}
