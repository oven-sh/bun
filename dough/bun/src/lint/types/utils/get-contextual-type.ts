"use on demand";
"use among threads";
import { ExprKindTag } from "../../ast/expr.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { TsNode } from "../node.ts";
import type { Type } from "../ty.ts";
import { Kind } from "../../../sema/node.ts";

/**
 * `getContextualType(checker, node)`: the type of the place the expression flows into. That's the parameter's type for
 * an argument, the annotation for an initializer, and the target's type for an assigned value. `null` for any position
 * outside the handful it knows.
 *
 * As upstream, a parenthesized expression has none, because its parent is the `ParenthesizedExpression`.
 */
export function getContextualType<U extends { toTsNode(): TsNode }>(node: U): Type | null {
  const node2 = node.toTsNode();
  const parent = node2.parent();
  if (parent === null) return null;
  const kind = parent.kind();
  switch (kind) {
    case Kind.CallExpression:
    case Kind.NewExpression:
      if (parent.expression()?.eq(node2) === true) return null;
      break;
    case Kind.VariableDeclaration:
    case Kind.PropertyDeclaration:
    case Kind.Parameter: {
      const typeNode = parent.typeNode();
      if (typeNode === null) return null;
      return typeNode.getTypeFromTypeNode();
    }
    case Kind.JsxExpression: {
      // `checker.getContextualType(parent)`: as an attribute's value the container has a contextual type, and its
      // content has the same one. As an element's child it has none.
      const parent2 = parent.parent();
      if (parent2 === null) return null;
      if (parent2.kind() !== Kind.JsxAttribute) return null;
      break;
    }
    case Kind.PropertyAssignment:
    case Kind.ShorthandPropertyAssignment:
      if (node2.kind() === Kind.Identifier) break;
      return null;
    case Kind.BinaryExpression: {
      const assignmentTarget = assignmentTargetOf(parent, node2);
      if (assignmentTarget === null) return null;
      return assignmentTarget.getTypeAtLocation();
    }
    case Kind.TemplateSpan:
      break;
    default:
      return null;
  }
  return node2.getContextualType();
}

/** `parent.left`, if `parent` is `left = node`. */
function assignmentTargetOf(parent: TsNode, node: TsNode): TsNode | null {
  const ast = parent.toAst();
  if (ast === null) return null;
  if (ast.kind !== NodeKind.Expr) return null;
  const assignment = ast.value;
  const kind = assignment.kind();
  if (!(kind.kind === ExprKindTag.Assign && kind.op === 255)) return null;
  const target = kind.target;
  return kind.value.tsNode().eq(node) ? target.tsNodeWithParentheses() : null;
}
