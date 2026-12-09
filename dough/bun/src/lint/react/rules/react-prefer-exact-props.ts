"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { unreachable } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { type Member, Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { StmtKindTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { PROP_TYPES_OR_PROP_TYPES_BITS, PROPS_OR_PROPS_BITS } from "../tables.ts";
import { formatExactPropWrapperFunctions, getPropWrapperFunctions, isExactPropWrapperFunction } from "../util-prop-wrapper.ts";
import { isPropTypesDeclaration } from "../util-props.ts";
import { FoundKind, findVariableByName } from "../util-variable.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { isPropertyDefinition } from "../../utils/ast-utils.ts";
import { estreeParent } from "../../utils/estree-compat.ts";
import { BinOp, ExprTag } from "../../../sema/hir.ts";
import { type Json, jsonAsBool, jsonGet } from "../../../sema/json.ts";

/** Prefer exact proptype definitions */
export class PreferExactProps implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "prefer-exact-props", Kind.None);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Dot, ExprTag.Index]).getMembers();
  }

  static new(given: Lasting<Json[]>): PreferExactProps {
    return new PreferExactProps();
  }

  narrow(file: File): On {
    // Upstream treats `#propTypes` like `propTypes`.
    if (PROP_TYPES_OR_PROP_TYPES_BITS.some(x => mentionsBit(file, x))) return On.new().withExprs([ExprTag.Dot, ExprTag.Index]).getMembers();
    if (PROPS_OR_PROPS_BITS.some(x => mentionsBit(file, x))) return On.new().getMembers();
    return On.new();
  }

  start(file: File): true | null {
    getPropWrapperFunctions(file);
    const found =
      getPropWrapperFunctions(file).find(item => {
        const json = jsonGet(item, letters("exact"));
        return (json !== null ? jsonAsBool(json) : null) === true;
      }) ?? null;
    return found !== null ? true : null;
  }

  onExpr(node: Expr, cx: Pinned<Cx<PreferExactProps>>): void {
    if (!isPropTypesDeclaration({ kind: NodeKind.Expr, value: node })) return;
    const right = rightOfParent(node);
    if (right === null) return;
    let notExact = isNotExact(right);
    if (!notExact) {
      const identifier = right.asIdent();
      if (identifier !== null) {
        const propsDefinition = findVariableByName({ kind: NodeKind.Expr, value: node }, identifier);
        notExact = propsDefinition !== null && propsDefinition.kind === FoundKind.Init && isNotExact(propsDefinition.value);
      } else {
        notExact = false;
      }
    }
    if (notExact) reportPropTypesError(node.span(), cx);
  }

  onMember(node: Member, cx: Pinned<Cx<PreferExactProps>>): void {
    if (isPropertyDefinition(node) && isPropTypesDeclaration({ kind: NodeKind.Member, value: node })) {
      const init = node.init();
      if (init !== null && isNotExact(init)) reportPropTypesError(node.span(), cx);
    }
  }
}

const PROP_TYPES: Message = Message.new("propTypes", "Component propTypes should be exact by using {{exactPropWrappers}}.");

/** `node.parent.right`. `null` if the parent has no `right`, where upstream throws. */
function rightOfParent(node: Expr): Expr | null {
  if (node.isChainRoot()) return null;
  const parent = estreeParent({ kind: NodeKind.Expr, value: node });
  if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma) return null;
    if (kind.kind === ExprKindTag.Binary || kind.kind === ExprKindTag.Assign) {
      const right = kind.kind === ExprKindTag.Binary ? kind.right : kind.kind === ExprKindTag.Assign ? kind.value : unreachable();
      return right;
    }
    return null;
  }
  if (parent.kind === NodeKind.Stmt) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    if (kind.kind === StmtKindTag.ForIn || kind.kind === StmtKindTag.ForOf) return kind.expr;
    return null;
  }
  return null;
}

/** `isNonEmptyObjectExpression(node) || isNonExactPropWrapperFunction(node)` */
function isNotExact(node: Expr): boolean {
  const kind = node.kind();
  if (kind.kind === ExprKindTag.Object) {
    const properties = kind.value;
    return !properties.isEmpty(Prop);
  }
  if (kind.kind === ExprKindTag.Call) {
    const call = kind.value;
    return !node.isChainRoot() && !isExactPropWrapperFunction(node.file, call.callee().text());
  }
  return false;
}

function reportPropTypesError(node: Span, cx: Pinned<Cx<PreferExactProps>>): void {
  const formattedWrappers = formatExactPropWrapperFunctions(cx.base.file) ?? pinned(new Buf());
  const all = getPropWrapperFunctions(cx.base.file);
  let count = 0;
  for (const item of all) {
    const json = jsonGet(item, letters("exact"));
    if ((json !== null ? jsonAsBool(json) : null) !== true) continue;
    count++;
  }
  const message = count > 1 ? pinned(concat(letters("one of "), formattedWrappers.bytes())) : formattedWrappers;
  cx.report(node, PROP_TYPES).data("exactPropWrappers", message).drop();
}
