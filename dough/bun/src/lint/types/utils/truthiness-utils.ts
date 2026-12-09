"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { rawEquals } from "dough";
import { intersectionConstituents, isFalsyType, isTrueLiteralType, unionConstituents } from "../tsutils.ts";
import type { Type } from "../ty.ts";
import { LiteralValueKind, TYPE_FLAGS_POSSIBLY_FALSY } from "../../../sema/check/services/vocabulary.ts";

function isTruthyLiteral(ty: Type): boolean {
  if (isTrueLiteralType(ty)) return true;
  if (!ty.isLiteral()) return false;
  const literalValue = ty.value();
  if (literalValue !== null && literalValue.kind === LiteralValueKind.String) return literalValue.value.length !== 0;
  if (literalValue !== null && literalValue.kind === LiteralValueKind.Number) {
    const value = literalValue.value;
    return value !== 0 && rawEquals(value, value);
  }
  if (literalValue !== null && literalValue.kind === LiteralValueKind.BigInt) {
    const base10 = literalValue.base10;
    return !isText(base10, "0");
  }
  return false;
}

/**
 * `isPossiblyFalsy(type)`: true if some value of the type is falsy. It looks into an intersection such as
 * `string & {}`.
 */
export function isPossiblyFalsy(ty: Type): boolean {
  // `POSSIBLY_FALSY` includes all literal types.
  const iterator = pinned(unionConstituents(ty).iter());
  let found: boolean = false;
  outer: for (let next: Type | null = iterator.next(); next !== null; next = iterator.next()) {
    const iterator2 = pinned(intersectionConstituents(next).intoIter());
    for (let t = iterator2.next(); t !== null; t = iterator2.next()) {
      if (t.hasFlags(TYPE_FLAGS_POSSIBLY_FALSY) && !isTruthyLiteral(t)) {
        found = true;
        break outer;
      }
    }
  }
  return found;
}

/**
 * `isPossiblyTruthy(type)`: true if some value of the type is truthy. An intersection with an always-falsy type, such
 * as `"" & { __brand: string }`, is always falsy.
 */
export function isPossiblyTruthy(ty: Type): boolean {
  const iterator = pinned(unionConstituents(ty).iter());
  let found: boolean = false;
  for (let unionPart = iterator.next(); unionPart !== null; unionPart = iterator.next()) {
    const iterator2 = pinned(intersectionConstituents(unionPart).iter());
    let holds: boolean = true;
    for (let next = iterator2.next(); next !== null; next = iterator2.next()) {
      if (isFalsyType(next)) {
        holds = false;
        break;
      }
    }
    if (holds) {
      found = true;
      break;
    }
  }
  return found;
}
