"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Scope } from "../../semantic/index.ts";
import { getStaticValue } from "./get-static-value.ts";
import { staticValueToJsString } from "./static-value.ts";
import type { Cow } from "../../../model/alloc/borrow.ts";

/**
 * eslint-utils' `getStringIfConstant`: `String(value)` of `expr`'s static value.
 *
 * A regular expression is `/pattern/flags`, with the flags in the order of `regex.flags`. A
 * `bigint` is its decimal digits.
 */
export function getStringIfConstant(expr: Expr, scope: Scope | null): Cow<Bytes, Pinned<Buf>> | null {
  "use inline";
  const staticValue2 = getStaticValue(expr, scope);
  if (staticValue2 === null) return null;
  return staticValueToJsString(staticValue2);
}
