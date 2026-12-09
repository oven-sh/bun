"use on demand";
"use among threads";
import { cachedTypeOfExpr } from "../../../ahead.ts";
import type { Queries } from "./inferred-from-use.ts";
import type { ExprId } from "../../hir.ts";
import type { TypeId } from "../../types.ts";

export function typeLeftByCheck(self: Pinned<Queries>, expression: ExprId): TypeId | null {
  return cachedTypeOfExpr(self.c, self.file, expression);
}
