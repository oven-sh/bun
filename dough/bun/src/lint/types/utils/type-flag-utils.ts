"use on demand";
"use among threads";
import type { Type } from "../ty.ts";
import type { TypeFlags } from "../../../sema/check/services/vocabulary.ts";

/**
 * `getTypeFlags(type)`: the type's flags. For a union they're the flags of all its constituents, without `UNION`. So
 * `boolean` has `BOOLEAN_LITERAL`, not `BOOLEAN`.
 */
export function getTypeFlags(ty: Type): TypeFlags {
  return ty.flagsOfConstituents();
}

/**
 * `isTypeFlagSet(type, flagsToCheck)`: true if the type, or a constituent if it's a union, has one of the flags. For
 * the type's own flags, use `tsutils::isTypeFlagSet`.
 */
export function isTypeFlagSet(ty: Type, flagsToCheck: TypeFlags): boolean {
  "use inline";
  return (getTypeFlags(ty) & flagsToCheck) !== 0;
}
