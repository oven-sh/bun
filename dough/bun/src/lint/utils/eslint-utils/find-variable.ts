"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { bytesNear } from "../../../../rust/bytes.ts";
import type { Expr } from "../../ast/expr.ts";
import { NodeKind } from "../../ast/walk.ts";
import { type Scope, type SemanticSymbol, nodeScope } from "../../semantic/index.ts";

/**
 * eslint-utils' `findVariable(initialScope, name)`: resolves `name` in `scope`.
 *
 * A global variable that the file doesn't declare isn't a `Symbol`, so the result is `null` where upstream finds the
 * global scope's variable that the configuration defines.
 */
export function findVariable(scope: Scope, name: string): SemanticSymbol | null {
  return scope.resolveBytes(bytesNear(name));
}

/**
 * eslint-utils' `findVariable(initialScope, name)`: resolves `name` in `scope`.
 *
 * A global variable that the file doesn't declare isn't a `Symbol`, so the result is `null` where upstream finds the
 * global scope's variable that the configuration defines.
 */
export function findVariable_VecU8(scope: Scope, name: Pinned<Buf>): SemanticSymbol | null {
  return scope.resolveBytes(name.bytes());
}

/**
 * eslint-utils' `findVariable(initialScope, identifierNode)`: resolves the identifier `expr`'s name at its position.
 * Like upstream, it looks the name up in the scopes, so it also finds a type with that name, which isn't what a
 * reference resolves to (`Expr.reference`). `null` for a global variable, as with `findVariable`.
 */
export function findVariableOf(expr: Expr): SemanticSymbol | null {
  const scope2 = nodeScope({ kind: NodeKind.Expr, value: expr });
  const ident = expr.asIdent();
  if (ident === null) return null;
  return scope2.resolveName(ident);
}
