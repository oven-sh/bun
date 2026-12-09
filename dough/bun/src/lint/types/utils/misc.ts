"use on demand";
"use among threads";
import type { TsNode } from "../node.ts";
import { Kind } from "../../../sema/node.ts";

/** `isRestParameterDeclaration(decl)`: `...name` in a function's parameter list. */
export function isRestParameterDeclaration(decl: TsNode): boolean {
  return decl.kind() === Kind.Parameter && decl.hasDotDotDotToken();
}
