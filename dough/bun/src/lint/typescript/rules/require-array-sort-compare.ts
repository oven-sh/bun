"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { typesGetAccessedPropertyName } from "../../types/index.ts";
import { getTypeName } from "../../types/utils/get-type-name.ts";
import { getConstrainedTypeAtLocation } from "../../types/utils/index.ts";
import { isTypeArrayTypeOrUnionOfArrayTypes } from "../../types/utils/predicates.ts";
import { isStaticMemberAccessOfValue_ExprExprStr } from "../../utils/ts-utils/member-access.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Require `Array#sort` and `Array#toSorted` calls to always provide a `compareFunction`. */
export class RequireArraySortCompare implements Value {
  constructor(readonly ignoreStringArrays: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("require-array-sort-compare", Kind.Problem).getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Call]);
  }

  check(node: Expr, cx: Pinned<Cx<RequireArraySortCompare>>): void {
    const kind = node.kind();
    if (kind.kind !== ExprKindTag.Call) return;
    const call = kind.value;
    if (!call.args().isEmpty(Expr)) return;
    const callee = call.callee();
    const isOxlint = cx.base.file.language.isOxlint;
    const obj = callee.object();
    if (obj === null) return;
    // `(a?.sort)()` calls a `ChainExpression`.
    let isSort = !callee.isChainRoot();
    if (isSort) {
      if (isOxlint) {
        const accessedPropertyName = typesGetAccessedPropertyName(callee.file, callee);
        if (accessedPropertyName !== null && (isText(accessedPropertyName, "sort") || isText(accessedPropertyName, "toSorted"))) {
          isSort = true;
        } else {
          isSort = false;
        }
      } else {
        isSort = isStaticMemberAccessOfValue_ExprExprStr(callee, ["sort", "toSorted"]);
      }
    }
    if (!isSort) return;
    if (this.ignoreStringArrays && isStringArrayNode(obj)) return;
    if (isTypeArrayTypeOrUnionOfArrayTypes(getConstrainedTypeAtLocation(obj))) cx.report(node, REQUIRE_COMPARE).drop();
  }

  static new(options: Lasting<Json[]>): RequireArraySortCompare {
    "use inline";
    return new RequireArraySortCompare(objectBoolOr(optionsObject(options, 0), "ignoreStringArrays", true));
  }

  onExpr(expr: Expr, cx: Pinned<Cx<RequireArraySortCompare>>): void {
    this.check(expr, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const REQUIRE_COMPARE: Message = Message.new("requireCompare", "Require 'compare' argument.");

/** True if `node` is an array whose elements are all strings. */
function isStringArrayNode(node: Expr): boolean {
  const ty = getConstrainedTypeAtLocation(node);
  if (!(ty.isArrayType() || ty.isTupleType())) return false;
  const iterator = pinned(ty.getTypeArguments().iter());
  let found: boolean = true;
  for (let arg = iterator.next(); arg !== null; arg = iterator.next()) {
    const buffer = pinned(getTypeName(arg.getBaseConstraintOfType() ?? arg));
    if (!isText(buffer.bytes(), "string")) {
      found = false;
      break;
    }
  }
  return found;
}
