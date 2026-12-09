"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { isObjectType } from "../tsutils.ts";
import type { Type } from "../ty.ts";
import {
  TYPE_FLAGS_BIG_INT,
  TYPE_FLAGS_NUMBER,
  TYPE_FLAGS_STRING,
  TYPE_FLAGS_TEMPLATE_LITERAL,
} from "../../../sema/check/services/vocabulary.ts";

function isLiteralOrTaggablePrimitiveLike(ty: Type): boolean {
  return ty.isLiteral() || ty.hasFlags(TYPE_FLAGS_BIG_INT | TYPE_FLAGS_NUMBER | TYPE_FLAGS_STRING | TYPE_FLAGS_TEMPLATE_LITERAL);
}

function isObjectLiteralLike(ty: Type): boolean {
  return isObjectType(ty) && ty.getCallSignatures().isEmpty() && ty.getConstructSignatures().isEmpty();
}

function isTypeBrandedLiteral(ty: Type): boolean {
  if (!ty.isIntersection()) return false;
  let hadObjectLike: boolean = false;
  let hadPrimitiveLike: boolean = false;
  const iterator = pinned(ty.types().intoIter());
  for (let constituent = iterator.next(); constituent !== null; constituent = iterator.next()) {
    if (isObjectLiteralLike(constituent)) hadObjectLike = true;
    else if (isLiteralOrTaggablePrimitiveLike(constituent)) hadPrimitiveLike = true;
    else return false;
  }
  return hadPrimitiveLike && hadObjectLike;
}

/** `isTypeBrandedLiteralLike(type)`: `string & { __brand: "a" }`, or a union of such types. */
export function isTypeBrandedLiteralLike(ty: Type): boolean {
  if (ty.isUnion()) {
    const iterator = pinned(ty.types().iter());
    let found: boolean = true;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (!isTypeBrandedLiteral(next)) {
        found = false;
        break;
      }
    }
    return found;
  }
  return isTypeBrandedLiteral(ty);
}
