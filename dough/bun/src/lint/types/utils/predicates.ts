"use on demand";
"use among threads";
import { isSame } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { unionConstituents } from "../tsutils.ts";
import type { Type } from "../ty.ts";
import { isTypeFlagSet } from "./type-flag-utils.ts";
import {
  OBJECT_FLAGS_REFERENCE,
  TYPE_FLAGS_ANY,
  TYPE_FLAGS_NULL,
  TYPE_FLAGS_OBJECT_FLAGS_TYPE,
  TYPE_FLAGS_UNDEFINED,
  TYPE_FLAGS_UNKNOWN,
  TYPE_FLAGS_VOID,
} from "../../../sema/check/services/vocabulary.ts";

/** `isNullableType(type)`: true if it is, or as a union contains, `any`, `unknown`, `null`, `undefined` or `void`. */
export function isNullableType(ty: Type): boolean {
  "use inline";
  return isTypeFlagSet(ty, TYPE_FLAGS_ANY | TYPE_FLAGS_UNKNOWN | TYPE_FLAGS_NULL | TYPE_FLAGS_UNDEFINED | TYPE_FLAGS_VOID);
}

/** `isTypeArrayTypeOrUnionOfArrayTypes(type, checker)`: an array type, or a union of only array types. */
export function isTypeArrayTypeOrUnionOfArrayTypes(ty: Type): boolean {
  const iterator = pinned(unionConstituents(ty).iter());
  let found: boolean = true;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (!next.isArrayType()) {
      found = false;
      break;
    }
  }
  return found;
}

/** `isTypeUnknownType(type)` */
export function isTypeUnknownType(ty: Type): boolean {
  return isTypeFlagSet(ty, TYPE_FLAGS_UNKNOWN);
}

/** `isTypeReferenceType(type)`: a reference to a generic class or interface, an array or a tuple type. */
export function isTypeReferenceType(ty: Type): boolean {
  "use inline";
  return (ty.flags() & TYPE_FLAGS_OBJECT_FLAGS_TYPE) !== 0 && (ty.objectFlags() & OBJECT_FLAGS_REFERENCE) !== 0;
}

/** `isTypeAnyType(type)`: `any`, which includes the error type but not a type the checker gave up on. */
export function isTypeAnyType(ty: Type): boolean {
  return isTypeFlagSet(ty, TYPE_FLAGS_ANY) && !ty.isUnresolved();
}

/** `isTypeAnyArrayType(type, checker)`: `any[]` or `readonly any[]` */
export function isTypeAnyArrayType(ty: Type): boolean {
  if (!ty.isArrayType()) return false;
  const typeArguments = ty.getTypeArguments().first();
  return typeArguments !== null && isTypeAnyType(typeArguments);
}

/** `isTypeUnknownArrayType(type, checker)`: `unknown[]` or `readonly unknown[]` */
export function isTypeUnknownArrayType(ty: Type): boolean {
  if (!ty.isArrayType()) return false;
  const typeArguments = ty.getTypeArguments().first();
  return typeArguments !== null && isTypeUnknownType(typeArguments);
}

/**
 * `typeIsOrHasBaseType(type, parentType)`: true if the type, or one of the types it directly extends, has the same
 * name as `parentType`.
 */
export function typeIsOrHasBaseType(ty: Type, parentType: Type): boolean {
  const symbol = ty.getSymbol();
  const parentSymbol = parentType.getSymbol();
  if (!(symbol !== null && parentSymbol !== null)) return false;
  const parentName = parentSymbol.getName();
  if (isSame(symbol.getName(), parentName)) return true;
  const iterator = pinned(ty.getBaseTypes().iter());
  let found: boolean = false;
  for (let baseType = iterator.next(); baseType !== null; baseType = iterator.next()) {
    const baseTypeSymbol = baseType.getSymbol();
    if (baseTypeSymbol !== null && isSame(baseTypeSymbol.getName(), parentName)) {
      found = true;
      break;
    }
  }
  return found;
}
