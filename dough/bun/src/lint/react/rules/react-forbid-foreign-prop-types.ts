"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { holdsFor } from "../../../../rust/core.ts";
import { Vec } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { type Key, Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { ident } from "../../ast/index.ts";
import type { Ident, Name as AstNameName } from "../../ast/name.ts";
import { nodeFromExprExpr, nodeFromTyTypeNode } from "../../ast/node.ts";
import { type Pat, PatKindTag, PatProp, PatTag } from "../../ast/pat.ts";
import { TypeKindTag, type TypeNode, TypeTag } from "../../ast/ty.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { PROP_TYPES_BIT_2 } from "./tables.ts";
import { isAssignmentLhs, nameOfKey } from "../util-ast.ts";
import { isMemberCalled } from "../util-is-create-element.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { fileNameOf, mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { isMemberExpression, isPropertyDefinition } from "../../utils/ast-utils.ts";
import { estreeTypeName } from "../../utils/estree-compat.ts";
import { ExprTag, type Name as SemaHirName } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow using another component's propTypes */
export class ForbidForeignPropTypes implements Value {
  constructor(readonly allowInPropTypes: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "forbid-foreign-prop-types", Kind.None);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Dot, ExprTag.Index, ExprTag.Object]).withTypes([TypeTag.Ref]).withPats([PatTag.Object]);
  }

  static new(options: Lasting<Json[]>): ForbidForeignPropTypes {
    "use inline";
    return new ForbidForeignPropTypes(objectBoolOr(optionsObject(options, 0), "allowInPropTypes", false));
  }

  start(file: File): State | null {
    return mentionsBit(file, PROP_TYPES_BIT_2)
      ? new State(fileNameOf(file, "propTypes"), AncestorMemo.default(), AncestorMemo.default())
      : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<ForbidForeignPropTypes, State>>): void {
    const propTypes = cx.state.propTypes;
    const kind = e.kind();
    let property: Span;
    switch (kind.kind) {
      case ExprKindTag.Dot: {
        const name = kind.name;
        if (name.name.eq2(propTypes) && isMemberExpression(e)) {
          property = name.span();
          break;
        }
        return;
      }
      case ExprKindTag.Index: {
        const index = kind.index;
        if (index.asString()?.eq2(propTypes) === true) {
          property = index.span();
          break;
        }
        return;
      }
      case ExprKindTag.Object: {
        const properties = kind.value;
        // An `ObjectPattern`
        const property = properties.find(Prop, property => isPropTypes(property.key()));
        if (property !== null && e.isAssignmentTarget()) cx.report(property.span(), FORBIDDEN_PROP_TYPE).drop();
        return;
      }
      default:
        return;
    }
    if (!isAssignmentLhs(e) && !this.isAllowedAssignment(nodeFromExprExpr(e), cx)) cx.report(property, FORBIDDEN_PROP_TYPE).drop();
  }

  /** `A.b` after `implements`, or after an interface's `extends`, is a `MemberExpression`. */
  onTy(ty: TypeNode, cx: Pinned<Cx<ForbidForeignPropTypes, State>>): void {
    const propTypes = cx.state.propTypes;
    const kind = ty.kind();
    if (kind.kind !== TypeKindTag.Ref) return;
    const name = kind.name;
    const file = name.file;
    const [from, to]: [usize, usize] = name.names.range();
    const names: Lasting<SemaHirName[]> = from <= to && to <= file.hir.names.length ? subarray(file.hir.names, from, to) : [];
    const all: Pinned<Vec<Ident>> = new Vec<Ident>();
    for (let i = 1; i < names.length; i++) {
      const name = names[i];
      const ident2 = ident(file, name.text, name.pos());
      if (!ident2.name.eq2(propTypes)) continue;
      all.push(ident2);
    }
    const properties = all.all();
    const holds =
      properties.length === 0 ||
      holdsFor(
        estreeTypeName(nodeFromTyTypeNode(ty)),
        estreeTypeName2 => !(estreeTypeName2 === "TSClassImplements" || estreeTypeName2 === "TSInterfaceHeritage"),
      );
    if (holds || this.isAllowedAssignment(nodeFromTyTypeNode(ty), cx)) return;
    for (const property of properties) cx.report(property, FORBIDDEN_PROP_TYPE).drop();
  }

  onPat(pat: Pat, cx: Pinned<Cx<ForbidForeignPropTypes, State>>): void {
    const kind = pat.kind();
    if (kind.kind === PatKindTag.Object) {
      const properties = kind.value;
      const property = properties.find(PatProp, property => isPropTypes(property.key()));
      if (property !== null) cx.report(property.span(), FORBIDDEN_PROP_TYPE).drop();
    }
  }

  isAllowedAssignment(node: Node, cx: Pinned<Cx<ForbidForeignPropTypes, State>>): boolean {
    if (!this.allowInPropTypes) return false;
    // `findParentAssignmentExpression`. A default value in a pattern doesn't count.
    const assignment = cx.state.assignments.find(node, (given, parent) => {
      if (parent.kind === NodeKind.Expr) {
        const parent2 = parent.value;
        if (parent2.tag() === ExprTag.Assign && !parent2.isAssignmentTarget()) {
          const callee = parent2.left();
          return callee !== null ? isMemberCalled(callee, "propTypes") : null;
        }
      }
      return null;
    });
    // `findParentClassProperty`
    return (
      assignment === true ||
      cx.state.classProperties.find(node, (given, parent) => {
        if (parent.kind === NodeKind.Member) {
          const member = parent.value;
          if (isPropertyDefinition(member)) return isPropTypes(member.key());
        }
        return null;
      }) === true
    );
  }
}

const FORBIDDEN_PROP_TYPE: Message = Message.new(
  "forbiddenPropType",
  "Using propTypes from another component is not safe because they may be removed in production builds",
);

export class State implements Value {
  constructor(
    readonly propTypes: AstNameName,
    /** Caches whether the nearest enclosing `AssignmentExpression` assigns to a `propTypes`. */
    readonly assignments: Pinned<AncestorMemo<boolean>>,
    /** Caches whether the nearest enclosing `PropertyDefinition` is called `propTypes`. */
    readonly classProperties: Pinned<AncestorMemo<boolean>>,
  ) {}
}

/** `key.name === "propTypes"` */
function isPropTypes(key: Key | null): boolean {
  "use inline";
  const bytes = key !== null ? nameOfKey(key) : null;
  return bytes !== null && isText(bytes, "propTypes");
}
