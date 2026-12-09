"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import type { IrFormatterFormatter } from "../../ir/formatter.ts";
import { type AstNodes, typeNodeAsAstNodes } from "../ast-nodes.ts";
import { isInterfaceType } from "../print/flow.ts";
import type { List } from "../../../lint/ast/index.ts";
import { TypeKindTag, TypeNode } from "../../../lint/ast/ty.ts";
import { Keyword } from "../../../sema/hir.ts";

/** A keyword, a literal, or a name without type arguments. */
export function isSimpleType(ty: TypeNode): boolean {
  const kind = ty.kind();
  switch (kind.kind) {
    case TypeKindTag.Keyword: {
      const keyword = kind.value;
      return keyword !== Keyword.Intrinsic;
    }
    case TypeKindTag.Template:
    case TypeKindTag.StringLit:
    case TypeKindTag.NumberLit:
    case TypeKindTag.BigIntLit:
    case TypeKindTag.BoolLit:
      return true;
    case TypeKindTag.Ref:
      return kind.args.isEmpty(TypeNode);
    default:
      return false;
  }
}

/** `{ .. }`: a type literal or a mapped type. */
export function isObjectLikeType(ty: TypeNode): boolean {
  "use inline";
  const kind = ty.kind();
  if (kind.kind === TypeKindTag.Object || kind.kind === TypeKindTag.Mapped) return true;
  return false;
}

/** `| A` and `& A` are a union and an intersection of one type here. Prettier's parsers produce plain `A`. */
export function withoutLoneOperator(ty: TypeNode): TypeNode {
  for (;;) {
    const kind = ty.kind();
    if (!(kind.kind === TypeKindTag.Union || kind.kind === TypeKindTag.Intersection)) break;
    const types = kind.value;
    if (types.getLen(TypeNode) !== 1) break;
    const only = types.first(TypeNode);
    if (only === null) break;
    if (isInterfaceType(ty)) break;
    ty = only;
  }
  return ty;
}

/** Prettier's `hasLeadingOwnLineComment`: a leading comment of `node` is the last thing on its line. */
export function hasLeadingOwnLineComment(node: AstNodes, f: Pinned<IrFormatterFormatter>): boolean {
  if (!!f.isQuiet()) return false;
  const iterator = pinned(f.comments().ofNode(node).leading.iter());
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (next.hasNewlineAfter()) {
      found = true;
      break;
    }
  }
  return found;
}

/**
 * Prettier's `shouldHugUnionType`: `types` are one object type or type reference, and otherwise only `null` and `void`.
 *
 * ```ts
 * let a: {
 *   b: string;
 * } | null;
 * ```
 */
export function shouldHugType(types: List<TypeNode>, f: Pinned<IrFormatterFormatter>): boolean {
  const objectType = types.find(TypeNode, t => {
    const kind = t.kind();
    return kind.kind === TypeKindTag.Object || kind.kind === TypeKindTag.Ref;
  });
  if (objectType === null) return false;
  let holds: boolean = true;
  for (const t of types.each(TypeNode)) {
    if (!t.eq(objectType)) {
      const kind = t.kind();
      if (!(kind.kind === TypeKindTag.Keyword && (kind.value === Keyword.Void || kind.value === Keyword.Null))) {
        holds = false;
        break;
      }
    }
  }
  return holds && (f.isQuiet() || !types.some(TypeNode, type2 => f.comments().hasComments(typeNodeAsAstNodes(type2))));
}
