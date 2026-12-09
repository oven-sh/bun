"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { IdSet } from "../id-set.ts";
import { intersectionConstituents, isObjectType, isTypeReference, unionConstituents } from "../tsutils.ts";
import type { Type } from "../ty.ts";
import { hasRoomOnTheStack } from "./index.ts";
import {
  OBJECT_FLAGS_CLASS,
  OBJECT_FLAGS_INTERFACE,
  TYPE_FLAGS_NUMBER_LIKE,
  TYPE_FLAGS_STRING_LIKE,
  type TypeFlags,
} from "../../../sema/check/services/vocabulary.ts";

/** `hasBaseTypes(type)`: true if it's the declared type of a class or interface, so `Type.getBaseTypes` applies. */
function hasBaseTypes(ty: Type): boolean {
  return isObjectType(ty) && (ty.objectFlags() & (OBJECT_FLAGS_INTERFACE | OBJECT_FLAGS_CLASS)) !== 0;
}

/** True if every constituent of the union has one of `flags`, or is an intersection with a constituent that does. */
function isLike(ty: Type, flags: TypeFlags): boolean {
  const iterator = pinned(unionConstituents(ty).iter());
  let found: boolean = true;
  for (let unionPart = iterator.next(); unionPart !== null; unionPart = iterator.next()) {
    const iterator2 = pinned(intersectionConstituents(unionPart).iter());
    let holds: boolean = false;
    for (let next = iterator2.next(); next !== null; next = iterator2.next()) {
      if (next.hasFlags(flags)) {
        holds = true;
        break;
      }
    }
    if (!holds) {
      found = false;
      break;
    }
  }
  return found;
}

/** `isNumberLike(type)`: `number`, `1`, a numeric enum, `number & { brand }`, or a union of these. */
export function isNumberLike(ty: Type): boolean {
  return isLike(ty, TYPE_FLAGS_NUMBER_LIKE);
}

/**
 * `isStringLike(type)`: `string`, `"a"`, a template literal type, a string enum, `string & { brand }`, or a union of
 * these.
 */
export function isStringLike(ty: Type): boolean {
  return isLike(ty, TYPE_FLAGS_STRING_LIKE);
}

/**
 * `matchesTypeOrBaseType(services, matcher, type)`: true if `matcher` accepts the type or anything it extends,
 * directly or indirectly.
 */
export function matchesTypeOrBaseType(matcher: (a: Type) => boolean, ty: Type): boolean {
  return matches(matcher, ty, pinned(IdSet.new<Type>()));
}

function matches(matcher: (a: Type) => boolean, ty: Type, seen: Pinned<IdSet<Type>>): boolean {
  if (!hasRoomOnTheStack() || !seen.insert(ty)) return false;
  if (matcher(ty)) return true;
  const interfaceTarget = isTypeReference(ty) ? (ty.target() ?? ty) : ty;
  const interfaceType = hasBaseTypes(interfaceTarget) ? interfaceTarget : null;
  const all: Lasting<Type[]> = interfaceType !== null ? [interfaceType] : [];
  let found: boolean = false;
  outer: for (const part of all) {
    const iterator = pinned(part.getBaseTypes().intoIter());
    for (let base = iterator.next(); base !== null; base = iterator.next()) {
      if (matches(matcher, base, seen)) {
        found = true;
        break outer;
      }
    }
  }
  return found;
}
