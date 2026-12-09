"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { nodeAncestors, nodeParent } from "../../ast/node.ts";
import { StmtKindTag } from "../../ast/stmt.ts";
import { TypeNode } from "../../ast/ty.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On, PRESETS_RECOMMENDED_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import { typesCompilerOptions } from "../../types/index.ts";
import { CompilerOption, isIntrinsicErrorType, isStrictCompilerOptionEnabled } from "../../types/tsutils.ts";
import type { Type } from "../../types/ty.ts";
import { getConstrainedTypeAtLocation } from "../../types/utils/index.ts";
import { isTypeAnyType } from "../../types/utils/predicates.ts";
import { getThisExpression } from "../../utils/ts-utils/nodes.ts";
import { ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow member access on a value with type `any`. */
export class NoUnsafeMemberAccess implements Value {
  constructor(readonly allowOptionalChaining: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("no-unsafe-member-access", Kind.Problem).withPresets(PRESETS_RECOMMENDED_TYPE_CHECKED).getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Dot, ExprTag.Index]);
  }

  /** True if the member expression `node`, or one nested in its object, reads from an `any`. */
  isUnsafe(node: Expr, isOxlint: boolean): boolean {
    for (;;) {
      const object = objectOf(node);
      if (object === null) return false;
      if (this.allowOptionalChaining && node.isOptional()) return false;
      if (isTypeAnyType(object.ty())) return true;
      if (endsMemberChain(object, isOxlint)) return false;
      node = object;
    }
  }

  checkMemberExpression(node: Expr, cx: Pinned<Cx<NoUnsafeMemberAccess>>): void {
    const isOxlint = cx.base.file.language.isOxlint;
    const kind = node.kind();
    let object: Expr;
    let property: Span;
    let computed: boolean;
    switch (kind.kind) {
      case ExprKindTag.Dot: {
        const { obj, name } = kind;
        // tsgolint reports the `ArgumentExpression`, which includes its parentheses.
        object = obj;
        property = name.span();
        computed = false;
        break;
      }
      case ExprKindTag.Index: {
        const { obj, index } = kind;
        if (isOxlint) {
          object = obj;
          property = index.outerSpan();
          computed = true;
          break;
        }
        const { obj: obj2, index: index2 } = kind;
        object = obj2;
        property = index2.span();
        computed = true;
        break;
      }
      default:
        return;
    }
    if (this.allowOptionalChaining && node.isOptional()) return;
    // For tsgolint the `a.b` in `<a.b>` and `</a.b>` is a member expression like any other.
    if (!computed && (node.isInTypeQuery() || (node.isJsxTagName() && !cx.base.file.language.isOxlint))) return;
    const ty = object.ty();
    if (!isTypeAnyType(ty)) return;
    // Only the innermost unsafe access is reported.
    if (!endsMemberChain(object, isOxlint) && this.isUnsafe(object, isOxlint)) return;
    if (isInImplementsOrInterfaceHeritage(node) || (isOxlint && isInClassExtends(node))) return;
    const options = typesCompilerOptions(cx.base.file);
    const strictCompilerOptionEnabled = isStrictCompilerOptionEnabled(options, CompilerOption.NoImplicitThis);
    let thisType: Type | null;
    if (strictCompilerOptionEnabled) {
      thisType = null;
    } else {
      const thisExpression = getThisExpression(node);
      const ty = thisExpression !== null ? getConstrainedTypeAtLocation(thisExpression) : null;
      thisType = ty !== null && isTypeAnyType(ty) ? ty : null;
    }
    let message: Message;
    if (thisType !== null && isIntrinsicErrorType(thisType)) {
      message = ERROR_THIS_MEMBER_EXPRESSION;
    } else {
      if (thisType !== null) message = UNSAFE_THIS_MEMBER_EXPRESSION;
      else if (thisType === null && isIntrinsicErrorType(ty)) message = ERROR_MEMBER_EXPRESSION;
      else message = UNSAFE_MEMBER_EXPRESSION;
    }
    const propertyName = slice(cx.base.file, property);
    const propertyText = computed ? pinned(concat(letters("["), propertyName, letters("]"))) : pinned(concat(letters("."), propertyName));
    cx.report(property, message).data("property", propertyText).drop();
  }

  checkComputedProperty(parent: Expr, cx: Pinned<Cx<NoUnsafeMemberAccess>>): void {
    const kind = parent.kind();
    if (kind.kind !== ExprKindTag.Index) return;
    const node = kind.index;
    if (this.allowOptionalChaining && parent.isOptional()) return;
    const nodeKind = node.kind();
    switch (nodeKind.kind) {
      case ExprKindTag.String:
      case ExprKindTag.Number:
      case ExprKindTag.BigInt:
      case ExprKindTag.Regex:
      case ExprKindTag.True:
      case ExprKindTag.False:
      case ExprKindTag.Null:
        return;
      case ExprKindTag.Unary:
        if (nodeKind.op === UnOp.PreInc || nodeKind.op === UnOp.PreDec || nodeKind.op === UnOp.PostInc || nodeKind.op === UnOp.PostDec)
          return;
        break;
    }
    const ty = node.ty();
    if (!isTypeAnyType(ty)) return;
    const message = isIntrinsicErrorType(ty) ? ERROR_COMPUTED_MEMBER_ACCESS : UNSAFE_COMPUTED_MEMBER_ACCESS;
    // tsgolint reports the `ArgumentExpression`, which includes its parentheses.
    if (cx.base.file.language.isOxlint && node.isParenthesized()) {
      const span = node.outerSpan();
      cx.report(span, message)
        .data<Pinned<Buf>>("property", concat(letters("["), slice(cx.base.file, span), letters("]")))
        .drop();
      return;
    }
    cx.report(node, message)
      .data<Pinned<Buf>>("property", concat(letters("["), node.text(), letters("]")))
      .drop();
  }

  static new(options: Lasting<Json[]>): NoUnsafeMemberAccess {
    "use inline";
    return new NoUnsafeMemberAccess(objectBoolOr(optionsObject(options, 0), "allowOptionalChaining", false));
  }

  onExpr(node: Expr, cx: Pinned<Cx<NoUnsafeMemberAccess>>): void {
    "use inline";
    this.checkMemberExpression(node, cx);
    if (node.tag() === ExprTag.Index) this.checkComputedProperty(node, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const ERROR_COMPUTED_MEMBER_ACCESS: Message = Message.new(
  "errorComputedMemberAccess",
  "The type of computed name {{property}} cannot be resolved.",
);

const ERROR_MEMBER_EXPRESSION: Message = Message.new(
  "errorMemberExpression",
  "Unsafe member access {{property}} on a type that cannot be resolved.",
);

const ERROR_THIS_MEMBER_EXPRESSION: Message = Message.new(
  "errorThisMemberExpression",
  "Unsafe member access {{property}}. The type of `this` cannot be resolved.\nYou can try to fix this by turning on the `noImplicitThis` compiler option, or adding a `this` parameter to the function.",
);

const UNSAFE_COMPUTED_MEMBER_ACCESS: Message = Message.new(
  "unsafeComputedMemberAccess",
  "Computed name {{property}} resolves to an `any` value.",
);

const UNSAFE_MEMBER_EXPRESSION: Message = Message.new("unsafeMemberExpression", "Unsafe member access {{property}} on an `any` value.");

const UNSAFE_THIS_MEMBER_EXPRESSION: Message = Message.new(
  "unsafeThisMemberExpression",
  "Unsafe member access {{property}} on an `any` value. `this` is typed as `any`.\nYou can try to fix this by turning on the `noImplicitThis` compiler option, or adding a `this` parameter to the function.",
);

/** The `object` of a `MemberExpression`. */
function objectOf(node: Expr): Expr | null {
  "use inline";
  const kind = node.kind();
  if (kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index) return kind.obj;
  return null;
}

/** `TSClassImplements MemberExpression, TSInterfaceHeritage MemberExpression`: true if it's in a type argument there. */
function isInImplementsOrInterfaceHeritage(node: Expr): boolean {
  const iterator = pinned(nodeAncestors({ kind: NodeKind.Expr, value: node }));
  let found: boolean = false;
  for (let ancestor = iterator.next(); ancestor !== null; ancestor = iterator.next()) {
    let holds: boolean;
    if (ancestor.kind !== NodeKind.Type) {
      holds = false;
    } else {
      const ty = ancestor.value;
      const parent = ty.parent();
      if (parent.kind === NodeKind.Class) {
        const class_ = parent.value;
        holds = class_.implements().some(TypeNode, implement => implement.eq(ty));
      } else if (parent.kind === NodeKind.Stmt) {
        const parent2 = parent.value;
        const kind = parent2.kind();
        if (kind.kind === StmtKindTag.Interface && kind.value.extends().some(TypeNode, extend => extend.eq(ty))) holds = true;
        else holds = false;
      } else {
        holds = false;
      }
    }
    if (holds) {
      found = true;
      break;
    }
  }
  return found;
}

/** tsgolint looks for a `HeritageClause` ancestor, which includes a class's `extends` and everything written in it. */
function isInClassExtends(node: Expr): boolean {
  let child: Node = { kind: NodeKind.Expr, value: node };
  for (;;) {
    const parent = nodeParent(child);
    const node = child;
    if (parent.kind === NodeKind.File) return false;
    if (parent.kind === NodeKind.Class && node.kind === NodeKind.Expr) {
      const class_ = parent.value;
      const child = node.value;
      if (class_.extends()?.eq2(child) === true) return true;
    }
    child = parent as Node;
  }
}

/**
 * True if the accesses inside `object` aren't checked. ESLint has a `ChainExpression` there, and tsgolint has a
 * `ParenthesizedExpression`, which isn't an access expression.
 */
function endsMemberChain(object: Expr, isOxlint: boolean): boolean {
  "use inline";
  if (isOxlint) return object.isParenthesized();
  return object.isChainRoot();
}
