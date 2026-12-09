"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, startsWithText } from "../../../../rust/bytes.ts";
import { letters } from "dough";
import { type Key, KeyKindTag, type Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { nodeFromDeclProp, nodeFromExprExpr } from "../../ast/node.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Scope } from "../../semantic/index.ts";
import { getStringIfConstant } from "./get-string-if-constant.ts";
import { type Cow, CowKind } from "../../../model/alloc/borrow.ts";
import { MemberKind } from "../../../sema/hir.ts";

/** The property name of `key`. `null` for `#a`, and for a computed key that isn't constant. */
export function propertyNameOfKey(key: Key, scope: Scope | null): Cow<Bytes, Pinned<Buf>> | null {
  const kind = key.kind;
  switch (kind.kind) {
    case KeyKindTag.Ident: {
      const name = kind.value;
      return { kind: CowKind.Borrowed, value: name.bytes() };
    }
    case KeyKindTag.String: {
      const name = kind.value;
      return { kind: CowKind.Borrowed, value: name.bytes() };
    }
    case KeyKindTag.Number: {
      const name = kind.value;
      return { kind: CowKind.Borrowed, value: name.bytes() };
    }
    case KeyKindTag.ComputedString: {
      const name = kind.value;
      return { kind: CowKind.Borrowed, value: name.bytes() };
    }
    case KeyKindTag.ComputedNumber: {
      const name = kind.value;
      return { kind: CowKind.Borrowed, value: name.bytes() };
    }
    case KeyKindTag.Private:
      return null;
    case KeyKindTag.Computed:
      return getStringIfConstant(kind.value, scope);
  }
}

/**
 * eslint-utils' `getPropertyName`: the name of the property that `node` accesses or defines.
 * `node` is a member access (an `Expr` that's a `Dot` or an `Index`), a `Prop`, a `PatProp` or a
 * `Member`. `null` for anything else, for a private name, for a spread, and for a computed name
 * that `getStringIfConstant` can't evaluate.
 *
 * With a `scope`, identifiers in a computed name are resolved.
 */
export function getPropertyName_DeclProp(node: Prop, scope: Scope | null): Cow<Bytes, Pinned<Buf>> | null {
  const node2 = nodeFromDeclProp(node);
  switch (node2.kind) {
    case NodeKind.Expr: {
      const kind = node2.value.kind();
      switch (kind.kind) {
        case ExprKindTag.Dot:
          if (startsWithText(kind.name.bytes(), "#")) return null;
          return { kind: CowKind.Borrowed, value: kind.name.bytes() };
        case ExprKindTag.Index:
          return getStringIfConstant(kind.index, scope);
        default:
          return null;
      }
      break;
    }
    case NodeKind.Prop: {
      const prop = node2.value;
      const key = prop.key();
      if (key === null) return null;
      return propertyNameOfKey(key, scope);
    }
    case NodeKind.PatProp: {
      const prop = node2.value;
      const key = prop.key();
      if (key === null) return null;
      return propertyNameOfKey(key, scope);
    }
    case NodeKind.Member: {
      const member = node2.value;
      if (member.kind() === MemberKind.Constructor) return { kind: CowKind.Borrowed, value: letters("constructor") };
      const member2 = node2.value;
      const key = member2.key();
      if (key === null) return null;
      return propertyNameOfKey(key, scope);
    }
    default:
      return null;
  }
}

/**
 * eslint-utils' `getPropertyName`: the name of the property that `node` accesses or defines.
 * `node` is a member access (an `Expr` that's a `Dot` or an `Index`), a `Prop`, a `PatProp` or a
 * `Member`. `null` for anything else, for a private name, for a spread, and for a computed name
 * that `getStringIfConstant` can't evaluate.
 *
 * With a `scope`, identifiers in a computed name are resolved.
 */
export function getPropertyName(node: Expr, scope: Scope | null): Cow<Bytes, Pinned<Buf>> | null {
  const node2 = nodeFromExprExpr(node);
  switch (node2.kind) {
    case NodeKind.Expr: {
      const kind = node2.value.kind();
      switch (kind.kind) {
        case ExprKindTag.Dot:
          if (startsWithText(kind.name.bytes(), "#")) return null;
          return { kind: CowKind.Borrowed, value: kind.name.bytes() };
        case ExprKindTag.Index: {
          const index = kind.index;
          return getStringIfConstant(index, scope);
        }
        default:
          return null;
      }
      break;
    }
    case NodeKind.Prop: {
      const prop = node2.value;
      const key = prop.key();
      if (key === null) return null;
      return propertyNameOfKey(key, scope);
    }
    case NodeKind.PatProp: {
      const prop = node2.value;
      const key = prop.key();
      if (key === null) return null;
      return propertyNameOfKey(key, scope);
    }
    case NodeKind.Member: {
      const member = node2.value;
      if (member.kind() === MemberKind.Constructor) return { kind: CowKind.Borrowed, value: letters("constructor") };
      const member2 = node2.value;
      const key = member2.key();
      if (key === null) return null;
      return propertyNameOfKey(key, scope);
    }
    default:
      return null;
  }
}
