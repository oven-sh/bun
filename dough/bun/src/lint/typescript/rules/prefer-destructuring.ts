"use on demand";
"use among threads";
import { numberFract, numberIsFinite } from "../../../../rust/formatting.ts";
import { pinned } from "../../../../rust/vec.ts";
import type { Expr } from "../../ast/expr.ts";
import { nodeFromExprExpr, nodeFromStmtVarDecl } from "../../ast/node.ts";
import type { VarDecl } from "../../ast/stmt.ts";
import type { Node } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { Config, PREFER_DESTRUCTURING } from "../../eslint/rules/prefer-destructuring.ts";
import { objectBoolOr, objectHas, objectObject, optionsObject } from "../../options.ts";
import { Fixable, Kind, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { getWellKnownSymbolPropertyOfType } from "../../types/tsutils.ts";
import type { Type } from "../../types/ty.ts";
import { isTypeAnyType } from "../../types/utils/predicates.ts";
import { isAssignmentTarget } from "../../utils/estree-compat.ts";
import { Chain, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Require destructuring from arrays and/or objects. */
export class PreferDestructuring implements Value {
  constructor(
    readonly base: Config,
    readonly enforceForDeclarationWithTypeAnnotation: boolean,
    /**
     * `getNormalizedEnabledType(nodeType, 'object')`. Unlike the base rule, it reads the options after they're merged
     * into the defaults.
     */
    readonly objectInVariableDeclarator: boolean,
    readonly objectInAssignmentExpression: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("prefer-destructuring", Kind.Suggestion)
      .withFixable(Fixable.Code)
      .getRequiresTypes()
      .withExtendsBaseRule("prefer-destructuring");
  }

  static get ON(): Pinned<On> {
    return On.new().varDecls().withExprs([ExprTag.Assign]);
  }

  /** Returns true if the base rule should run. `isObjectEnabled` is the `object` option for `reportNode`'s kind. */
  checkIndexAccess(right: Expr, reportNode: Node, isObjectEnabled: boolean, cx: Pinned<Cx<PreferDestructuring>>): boolean {
    const object2 = objectOfIntegerIndexAccess(right);
    if (!(object2 !== null && object2.tag() !== ExprTag.Super)) return true;
    const objectType = object2.ty();
    if (objectType.isUnresolved()) return false;
    if (isTypeAnyOrIterableType(objectType)) return true;
    if (this.base.enforceForRenamedProperties && isObjectEnabled) {
      cx.report(reportNode, PREFER_DESTRUCTURING).claims(reportNode).data("type", "object").drop();
    }
    return false;
  }

  checkVariableDeclarator(node: VarDecl, cx: Pinned<Cx<PreferDestructuring>>): void {
    const it = node.init();
    if (it === null) return;
    const tag = it.tag();
    const init = tag === ExprTag.Dot || tag === ExprTag.Index ? it : null;
    if (init === null) return;
    const hasTypeAnnotation = node.ty() !== null;
    if (hasTypeAnnotation && !this.enforceForDeclarationWithTypeAnnotation) return;
    if (this.checkIndexAccess(init, nodeFromStmtVarDecl(node), this.objectInVariableDeclarator, cx)) {
      this.base.checkVariableDeclarator(node, cx, !hasTypeAnnotation, PreferDestructuring);
    }
  }

  checkAssignmentExpression(node: Expr, cx: Pinned<Cx<PreferDestructuring>>): void {
    const assign = node.asAssign();
    if (!(assign !== null && assign[0] === null)) return;
    const value = assign[2];
    const tag = value.tag();
    if (!(tag === ExprTag.Dot || tag === ExprTag.Index) || isAssignmentTarget(node)) return;
    if (this.checkIndexAccess(value, nodeFromExprExpr(node), this.objectInAssignmentExpression, cx)) {
      this.base.checkAssignmentExpression(node, cx, PreferDestructuring);
    }
  }

  static new(options: Lasting<Json[]>): PreferDestructuring {
    const enabledTypes = optionsObject(options, 0);
    const base = Config.new(options);
    const enforceForDeclarationWithTypeAnnotation = objectBoolOr(
      optionsObject(options, 1),
      "enforceForDeclarationWithTypeAnnotation",
      false,
    );
    const nodeType = "VariableDeclarator";
    const x = objectHas(enabledTypes, "object") || objectHas(enabledTypes, "array");
    const objectInVariableDeclarator = x
      ? objectBoolOr(enabledTypes, "object", false)
      : objectBoolOr(objectObject(enabledTypes, nodeType), "object", true);
    const nodeType2 = "AssignmentExpression";
    const x2 = objectHas(enabledTypes, "object") || objectHas(enabledTypes, "array");
    return new PreferDestructuring(
      base,
      enforceForDeclarationWithTypeAnnotation,
      objectInVariableDeclarator,
      /* objectInAssignmentExpression */ x2
        ? objectBoolOr(enabledTypes, "object", false)
        : objectBoolOr(objectObject(enabledTypes, nodeType2), "object", true),
    );
  }

  onVarDecl(node: VarDecl, cx: Pinned<Cx<PreferDestructuring>>): void {
    this.checkVariableDeclarator(node, cx);
  }

  onExpr(node: Expr, cx: Pinned<Cx<PreferDestructuring>>): void {
    this.checkAssignmentExpression(node, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

function isTypeAnyOrIterableType(ty: Type): boolean {
  if (isTypeAnyType(ty)) return true;
  if (!ty.isUnion()) return getWellKnownSymbolPropertyOfType(ty, "iterator") !== null;
  const iterator = pinned(ty.types().iter());
  let found: boolean = true;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (!isTypeAnyOrIterableType(next)) {
      found = false;
      break;
    }
  }
  return found;
}

/** `isArrayLiteralIntegerIndexAccess`: returns `object` if `node` is `object[0]`. */
function objectOfIntegerIndexAccess(node: Expr): Expr | null {
  const nodeIndex = node.asIndex();
  if (!(nodeIndex !== null && nodeIndex[2] === Chain.No)) return null;
  const [obj, index] = nodeIndex;
  const n = index.asNumber();
  if (n !== null && numberIsFinite(+n) && numberFract(+n) === 0) return obj;
  return null;
}
