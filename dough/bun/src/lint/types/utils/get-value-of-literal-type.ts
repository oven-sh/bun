"use on demand";
"use among threads";
import { ch, letters } from "dough";
import type { Type } from "../ty.ts";
import { type LiteralValue, LiteralValueKind } from "../../../sema/check/services/vocabulary.ts";

/**
 * `getValueOfLiteralType(type)`: the string, number or bigint. `null` if `Type.isLiteral` is false. As a `BigInt`,
 * `-0n` is `0n`.
 */
export function getValueOfLiteralType(ty: Type): LiteralValue | null {
  const value = ty.value();
  if (value === null) return null;
  return value.kind === LiteralValueKind.BigInt && value.base10.length === 1 && value.base10[0] === ch("0")
    ? { kind: LiteralValueKind.BigInt, negative: false, base10: letters("0") }
    : value;
}
