"use on demand";
"use among threads";
import type { IrFormatterFormatter } from "../../ir/formatter.ts";
import { type AstNodes, AstNodesKind, astNodesParent, typeNodeAstParent } from "../ast-nodes.ts";
import { flowNeedsParentheses } from "../print/flow.ts";
import { flavorIsOxfmt } from "../../options.ts";
import type { List } from "../../../lint/ast/index.ts";
import { TypeKindTag, TypeNode } from "../../../lint/ast/ty.ts";
import { FnKind } from "../../../sema/hir.ts";

function memberCount(ty: TypeNode): usize {
  const kind = ty.kind();
  if (kind.kind === TypeKindTag.Union || kind.kind === TypeKindTag.Intersection) return kind.value.getLen(TypeNode);
  return 0;
}

/** `| A` is a union of one type here. Prettier's parsers produce just `A`, so the parent of `A` is the union's parent. */
export function effectiveParent(parent: AstNodes): AstNodes {
  "use inline";
  for (;;) {
    const astNodes = parent;
    if (!(astNodes.kind === AstNodesKind.TSUnionType || astNodes.kind === AstNodesKind.TSIntersectionType)) break;
    if (!(memberCount(astNodes.value) <= 1)) break;
    parent = astNodesParent(parent);
  }
  return parent;
}

export function needsParentheses(ty: TypeNode, f: Pinned<IrFormatterFormatter>): boolean {
  if (f.file().isFlow) return flowNeedsParentheses(ty);
  const kind = ty.kind();
  matched: {
    let types: List<TypeNode>;
    arm2: {
      switch (kind.kind) {
        case TypeKindTag.Fn: {
          const func = kind.value;
          const parent = effectiveParent(typeNodeAstParent(ty));
          // `(): (() => void) => ..`
          if (
            func.kind() !== FnKind.ConstructorType &&
            parent.kind === AstNodesKind.TSTypeAnnotation &&
            astNodesParent(parent).kind === AstNodesKind.ArrowFunctionExpression
          )
            return true;
          return functionLikeTypeNeedsParentheses(ty, parent, func.returnType(), f);
        }
        case TypeKindTag.Infer: {
          const param = kind.value;
          const parent = effectiveParent(typeNodeAstParent(ty));
          if (parent.kind === AstNodesKind.TSIntersectionType || parent.kind === AstNodesKind.TSUnionType)
            return param.constraint() !== null || everyInferInUnionHasParentheses(f);
          if (parent.kind === AstNodesKind.TSRestType) return false;
          return operatorTypeOrHigherNeedsParens(ty, parent);
        }
        case TypeKindTag.Union:
          types = kind.value;
          break;
        case TypeKindTag.Intersection:
          types = kind.value;
          break;
        case TypeKindTag.Cond: {
          const parent = effectiveParent(typeNodeAstParent(ty));
          switch (parent.kind) {
            case AstNodesKind.TSConditionalType: {
              const parent2 = parent.value;
              const kind = parent2.kind();
              if (kind.kind === TypeKindTag.Cond) {
                const { check_, extends_ } = kind;
                if (check_.eq(ty) || extends_.eq(ty)) return true;
              }
              return false;
            }
            case AstNodesKind.TSTypeParameter: {
              const param = parent.value;
              // `<A extends (B extends C ? D : E)>() => {}`
              return param.constraint()?.eq(ty) === true;
            }
            case AstNodesKind.TSUnionType: {
              const parent2 = parent.value;
              return memberCount(parent2) > 1;
            }
            case AstNodesKind.TSIntersectionType: {
              const parent2 = parent.value;
              return memberCount(parent2) > 1;
            }
            default:
              return operatorTypeOrHigherNeedsParens(ty, parent);
          }
          break matched;
        }
        case TypeKindTag.Keyof:
        case TypeKindTag.Readonly:
        case TypeKindTag.UniqueSymbol:
        case TypeKindTag.Unique:
          return operatorTypeOrHigherNeedsParens(ty, effectiveParent(typeNodeAstParent(ty)));
        case TypeKindTag.Typeof:
          break arm2;
        case TypeKindTag.Import:
          if (kind.isTypeof) break arm2;
          return false;
        default:
          return false;
      }
      if (types.getLen(TypeNode) <= 1) return false;
      const parent = effectiveParent(typeNodeAstParent(ty));
      if (parent.kind === AstNodesKind.TSUnionType || parent.kind === AstNodesKind.TSIntersectionType) {
        const parent2 = parent.value;
        return memberCount(parent2) > 1;
      }
      return operatorTypeOrHigherNeedsParens(ty, parent);
    }
    const astNodes = effectiveParent(typeNodeAstParent(ty));
    if (astNodes.kind === AstNodesKind.TSArrayType) return true;
    if (astNodes.kind === AstNodesKind.TSIndexedAccessType) {
      const parent = astNodes.value;
      // `(typeof a)[0]` means the same as `typeof a[0]`, unlike in an expression.
      const kind = parent.kind();
      if (kind.kind === TypeKindTag.IndexedAccess) {
        if (kind.obj.eq(ty)) return true;
      }
      return false;
    }
    return false;
  }
}

/** `A extends (infer B) | C`. Prettier prints the parentheses only if `B` has a constraint. */
function everyInferInUnionHasParentheses(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/** `A extends ((b: B) => b is C) ? D : E`. Prettier prints the parentheses only if `C` is an `infer` with a constraint. */
function everyPredicateAfterExtendsHasParentheses(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

function functionLikeTypeNeedsParentheses(
  ty: TypeNode,
  parent: AstNodes,
  returnType: TypeNode | null,
  f: Pinned<IrFormatterFormatter>,
): boolean {
  if (parent.kind === AstNodesKind.TSConditionalType) {
    const conditional = parent.value;
    const kind = conditional.kind();
    if (kind.kind !== TypeKindTag.Cond) return false;
    const { check_, extends_ } = kind;
    if (check_.eq(ty)) return true;
    if (!extends_.eq(ty)) return false;
    const typeKind = returnType !== null ? returnType.kind() : null;
    if (typeKind !== null && typeKind.kind === TypeKindTag.Predicate && typeKind.ty !== null && everyPredicateAfterExtendsHasParentheses(f))
      return true;
    const returnType2 = typeKind !== null && typeKind.kind === TypeKindTag.Predicate && typeKind.ty !== null ? typeKind.ty : returnType;
    const typeKind2 = returnType2 !== null ? returnType2.kind() : null;
    if (typeKind2 !== null && typeKind2.kind === TypeKindTag.Infer) {
      const param = typeKind2.value;
      if (param.constraint() !== null) return true;
    }
    return false;
  }
  if (parent.kind === AstNodesKind.TSUnionType || parent.kind === AstNodesKind.TSIntersectionType) {
    const parent2 = parent.value;
    return memberCount(parent2) > 1;
  }
  return operatorTypeOrHigherNeedsParens(ty, parent);
}

/** True if `parent` is an operator that binds more tightly than anything `ty` can be. */
function operatorTypeOrHigherNeedsParens(ty: TypeNode, parent: AstNodes): boolean {
  switch (parent.kind) {
    case AstNodesKind.TSArrayType:
    case AstNodesKind.TSTypeOperator:
    case AstNodesKind.TSRestType:
    case AstNodesKind.TSOptionalType:
      return true;
    case AstNodesKind.TSIndexedAccessType: {
      const indexed = parent.value;
      const kind = indexed.kind();
      if (kind.kind === TypeKindTag.IndexedAccess) {
        if (kind.obj.eq(ty)) return true;
      }
      return false;
    }
    default:
      return false;
  }
}
