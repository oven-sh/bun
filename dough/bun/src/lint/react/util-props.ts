"use on demand";
"use among threads";
import { isText, startsWithText } from "../../../rust/bytes.ts";
import { type Key, KeyKindTag, type Member } from "../ast/decl.ts";
import { type Expr, ExprKindTag } from "../ast/expr.ts";
import { slice } from "../ast/index.ts";
import { type Node, NodeKind } from "../ast/walk.ts";
import { getPropertyName, nameOfKey } from "./util-ast.ts";
import { isMemberCalled } from "./util-is-create-element.ts";
import type { File } from "../runner.ts";
import { isPropertyDefinition } from "../utils/ast-utils.ts";

/** `astUtil.getPropertyName(node) === name` */
function isNamed(node: Node, name: string): boolean {
  "use inline";
  const propertyName = getPropertyName(node);
  return propertyName !== null && isText(propertyName, name);
}

/** `node.key.name === name`, for a `PropertyDefinition`. */
function isFieldNamed(member: Member, name: string): boolean {
  "use inline";
  const key = member.key();
  const keyName = key !== null ? nameOfKey(key) : null;
  return keyName !== null && isText(keyName, name) && isPropertyDefinition(member);
}

/** Upstream's "for Flow" case: a field `name` with a type annotation. */
function isAnnotatedField(node: Node, name: string): boolean {
  if (node.kind === NodeKind.Member) {
    const member = node.value;
    if (member.ty() !== null && isFieldNamed(member, name)) return true;
  }
  return false;
}

export function isPropTypesDeclaration(node: Node): boolean {
  return isAnnotatedField(node, "props") || isNamed(node, "propTypes");
}

export function isContextTypesDeclaration(node: Node): boolean {
  return isAnnotatedField(node, "context") || isNamed(node, "contextTypes");
}

export function isContextTypeDeclaration(node: Node): boolean {
  "use inline";
  return isNamed(node, "contextType");
}

export function isChildContextTypesDeclaration(node: Node): boolean {
  "use inline";
  return isNamed(node, "childContextTypes");
}

export function isDefaultPropsDeclaration(node: Node): boolean {
  "use inline";
  const it = getPropertyName(node);
  return it !== null && (isText(it, "defaultProps") || isText(it, "getDefaultProps"));
}

/**
 * `isDisplayNameDeclaration`, for a field or an expression. A key isn't a node, so use
 * `isDisplayNameKey`. Neither is the `b` in `a.b`, so use `name.name().is("displayName")`.
 */
export function isDisplayNameDeclaration(node: Node): boolean {
  if (node.kind === NodeKind.Member) {
    const member = node.value;
    return isFieldNamed(member, "displayName");
  }
  if (node.kind === NodeKind.Expr) {
    const e = node.value;
    const kind = e.kind();
    if (kind.kind === ExprKindTag.Ident) {
      const name = kind.value;
      return name.is("displayName") && !e.isJsxTagName();
    }
    if (kind.kind === ExprKindTag.String) return kind.value.is("displayName") && !e.isJsxText();
    return false;
  }
  return false;
}

/** `isDisplayNameDeclaration(node.key)` */
export function isDisplayNameKey(file: File, key: Key): boolean {
  const kind = key.kind;
  switch (kind.kind) {
    case KeyKindTag.Ident: {
      const name = kind.value;
      return name.is("displayName") && !key.isJsx;
    }
    case KeyKindTag.String:
      return kind.value.is("displayName");
    case KeyKindTag.ComputedString:
      // A `TemplateLiteral` isn't a `Literal`.
      return kind.value.is("displayName") && !startsWithText(slice(file, key.innerSpan(file)), "`");
    case KeyKindTag.Computed:
      return isDisplayNameDeclaration({ kind: NodeKind.Expr, value: kind.value });
    case KeyKindTag.Number:
    case KeyKindTag.ComputedNumber:
    case KeyKindTag.Private:
      return false;
  }
}

/** `isRequiredPropType`. Also matches `a[isRequired]` and `a.#isRequired`. */
export function isRequiredPropType(e: Expr): boolean {
  return isMemberCalled(e, "isRequired");
}
