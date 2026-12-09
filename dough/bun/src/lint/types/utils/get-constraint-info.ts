"use on demand";
"use among threads";
import { query } from "../../../ahead.ts";
import { TsNode } from "../node.ts";
import { isTypeParameter as tsutilsIsTypeParameter } from "../tsutils.ts";
import type { Type } from "../ty.ts";
import { Kind } from "../../../sema/node.ts";

/** `ConstraintTypeInfo` */
class ConstraintTypeInfo implements Value {
  constructor(
    /** The type itself if it isn't a type parameter. `null` for a type parameter without a constraint. */
    readonly constraintType: Type | null,
    readonly isTypeParameter: boolean,
  ) {}
}

/** `getConstraintInfo(checker, type)`: whether the type is a type parameter, and its constraint. */
export function getConstraintInfo(ty: Type): ConstraintTypeInfo {
  if (tsutilsIsTypeParameter(ty)) return new ConstraintTypeInfo(ty.getBaseConstraintOfType(), true);
  return new ConstraintTypeInfo(ty, false);
}

/** `checker.getConstraintOfTypeParameter(type)`: the constraint as declared, which can itself be a type parameter. */
export function getConstraintOfTypeParameter(ty: Type): Type | null {
  if (!tsutilsIsTypeParameter(ty)) return null;
  const tySymbol = ty.getSymbol();
  if (tySymbol === null) return null;
  const file = tySymbol.file;
  const declarations = query(file, q => q.declarations(tySymbol.id));
  let found: TsNode | null = null;
  for (const declaration of declarations) {
    const item = TsNode.of(file, declaration);
    if (item.kind() !== Kind.TypeParameter) continue;
    const constraint = item.constraint();
    if (constraint !== null) {
      found = constraint;
      break;
    }
  }
  if (found === null) return null;
  return found.getTypeFromTypeNode();
}
