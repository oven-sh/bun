"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { isText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { query } from "../../../ahead.ts";
import { IdSet } from "../id-set.ts";
import { TsNode } from "../node.ts";
import type { Type } from "../ty.ts";
import { hasRoomOnTheStack } from "./index.ts";
import {
  type NodeRef,
  TYPE_FLAGS_INTERSECTION,
  TYPE_FLAGS_STRING_LIKE,
  TYPE_FLAGS_TYPE_PARAMETER,
  TYPE_FLAGS_UNION,
} from "../../../sema/check/services/vocabulary.ts";
import { Kind } from "../../../sema/node.ts";

/**
 * `getTypeName(typeChecker, type)`: `string` for any string type, which includes a string literal type, a union of
 * those, an intersection with one, and a type parameter that extends one. For any other type, `Type.toText`.
 */
export function getTypeName(ty: Type): Buf {
  return getTypeNameIn(ty, pinned(IdSet.new<Type>()));
}

/**
 * `visiting` holds the type parameters whose constraints led to `ty`. Without it, `<T extends U, U extends T>` would
 * never terminate.
 */
function getTypeNameIn(ty: Type, visiting: Pinned<IdSet<Type>>): Buf {
  if (!hasRoomOnTheStack()) return ty.toText();
  const flags = ty.flags();
  if ((flags & TYPE_FLAGS_STRING_LIKE) !== 0) return Buf.ofText("string");
  if ((flags & TYPE_FLAGS_TYPE_PARAMETER) !== 0 && !visiting.contains(ty)) {
    const constraint = declaredConstraint(ty);
    if (constraint !== null) {
      visiting.insert(ty);
      const name = pinned(getTypeNameIn(constraint, visiting));
      visiting.remove(ty);
      return name.moved();
    }
  }
  if ((flags & TYPE_FLAGS_UNION) !== 0) {
    const iterator = pinned(ty.types().iter());
    let found: boolean = true;
    for (let value = iterator.next(); value !== null; value = iterator.next()) {
      const buffer = pinned(getTypeNameIn(value, visiting));
      if (!isText(buffer.bytes(), "string")) {
        found = false;
        break;
      }
    }
    if (found) return Buf.ofText("string");
  }
  if ((flags & TYPE_FLAGS_INTERSECTION) !== 0) {
    const iterator = pinned(ty.types().iter());
    let found: boolean = false;
    for (let value = iterator.next(); value !== null; value = iterator.next()) {
      const buffer = pinned(getTypeNameIn(value, visiting));
      if (isText(buffer.bytes(), "string")) {
        found = true;
        break;
      }
    }
    if (found) return Buf.ofText("string");
  }
  return ty.toText();
}

/** `getTypeFromTypeNode(declaration.constraint)` for the type parameter's first declaration. */
function declaredConstraint(ty: Type): Type | null {
  const tySymbol = ty.getSymbol();
  if (tySymbol === null) return null;
  const file = tySymbol.file;
  query<Lasting<NodeRef[]>>(file, q => q.declarations(tySymbol.id));
  const symbol2 = ty.getSymbol();
  if (symbol2 === null) return null;
  const file2 = symbol2.file;
  const declarations2 = query(file2, q => q.declarations(symbol2.id));
  if (0 >= declarations2.length) return null;
  const typeParamDecl = TsNode.of(file2, declarations2[0]);
  if (typeParamDecl.kind() !== Kind.TypeParameter) return null;
  const constraint = typeParamDecl.constraint();
  if (constraint === null) return null;
  return constraint.getTypeFromTypeNode();
}
