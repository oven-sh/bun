"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { isText } from "../../../../rust/bytes.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx, Details } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import {
  Kind,
  Message,
  Meta,
  On,
  PRESETS_RECOMMENDED_TYPE_CHECKED,
  PRESETS_STRICT_TYPE_CHECKED,
  newNodeTags,
  nodeTagsExprs,
} from "../../rule.ts";
import type { File } from "../../runner.ts";
import { intersectionConstituents, isObjectType, unionConstituents } from "../../types/tsutils.ts";
import type { Type } from "../../types/ty.ts";
import { isGlobalRegExpType } from "../../types/utils/builtin-symbol-likes.ts";
import { getTypeName } from "../../types/utils/get-type-name.ts";
import { getConstrainedTypeAtLocation } from "../../types/utils/index.ts";
import { isTypeAnyType } from "../../types/utils/predicates.ts";
import { isTypeFlagSet } from "../../types/utils/type-flag-utils.ts";
import {
  TYPE_FLAGS_ANY,
  TYPE_FLAGS_BIG_INT_LIKE,
  TYPE_FLAGS_BOOLEAN_LIKE,
  TYPE_FLAGS_ES_SYMBOL_LIKE,
  TYPE_FLAGS_INTRINSIC,
  TYPE_FLAGS_NEVER,
  TYPE_FLAGS_NULL,
  TYPE_FLAGS_NUMBER_LIKE,
  TYPE_FLAGS_STRING_LIKE,
  TYPE_FLAGS_UNDEFINED,
  TYPE_FLAGS_UNKNOWN,
} from "../../../sema/check/services/vocabulary.ts";
import { BinOp, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Require both operands of addition to be the same type and be `bigint`, `number`, or `string`. */
export class RestrictPlusOperands implements Value {
  constructor(
    readonly allowAny: boolean,
    readonly allowBoolean: boolean,
    readonly allowNullish: boolean,
    readonly allowNumberAndString: boolean,
    readonly allowRegExp: boolean,
    readonly skipCompoundAssignments: boolean,
    readonly stringLike: string,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("restrict-plus-operands", Kind.Problem)
      .withPresets(PRESETS_RECOMMENDED_TYPE_CHECKED | PRESETS_STRICT_TYPE_CHECKED)
      .getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().withEnter(nodeTagsExprs(newNodeTags(), [ExprTag.Binary, ExprTag.Assign]));
  }

  reportInvalid(cx: Pinned<Cx<RestrictPlusOperands>>, baseNode: Expr, ty: Type): void {
    // tsgolint's span includes the parentheses.
    const reportSpan = cx.base.file.language.isOxlint ? baseNode.outerSpan() : baseNode.span();
    cx.report(reportSpan, INVALID).data<Pinned<Buf>>("type", ty.toText()).data("stringLike", this.stringLike).drop();
  }

  /** Returns true if it reported the operand. */
  checkOperand(cx: Pinned<Cx<RestrictPlusOperands>>, baseNode: Expr, baseType: Type, otherType: Type): boolean {
    if (
      isTypeFlagSet(baseType, TYPE_FLAGS_ES_SYMBOL_LIKE | TYPE_FLAGS_NEVER | TYPE_FLAGS_UNKNOWN) ||
      (!this.allowAny && isTypeFlagSet(baseType, TYPE_FLAGS_ANY)) ||
      (!this.allowBoolean && isTypeFlagSet(baseType, TYPE_FLAGS_BOOLEAN_LIKE)) ||
      (!this.allowNullish && isTypeFlagSet(baseType, TYPE_FLAGS_NULL | TYPE_FLAGS_UNDEFINED))
    ) {
      this.reportInvalid(cx, baseNode, baseType);
      return true;
    }
    let hadIndividualComplaint: boolean = false;
    const iterator = pinned(unionConstituents(baseType).intoIter());
    for (let subBaseType = iterator.next(); subBaseType !== null; subBaseType = iterator.next()) {
      const isRegExp = cx.base.file.language.isOxlint ? isGlobalRegExpType(subBaseType) : isNamedRegExp(subBaseType);
      const isInvalid = isRegExp
        ? !this.allowRegExp || otherType.hasFlags(TYPE_FLAGS_NUMBER_LIKE)
        : (!this.allowAny && isTypeAnyType(subBaseType)) || isDeeplyObjectType(subBaseType);
      if (isInvalid) {
        // tsgolint reports an operand once, with its whole type.
        if (cx.base.file.language.isOxlint) {
          this.reportInvalid(cx, baseNode, baseType);
          return true;
        }
        this.reportInvalid(cx, baseNode, subBaseType);
        hadIndividualComplaint = true;
      }
    }
    return hadIndividualComplaint;
  }

  checkPlusOperands(node: Expr, left: Expr, right: Expr, cx: Pinned<Cx<RestrictPlusOperands>>): void {
    const leftType = getTypeConstrained(left);
    const rightType = getTypeConstrained(right);
    if (leftType.eq2(rightType) && leftType.hasFlags(TYPE_FLAGS_BIG_INT_LIKE | TYPE_FLAGS_NUMBER_LIKE | TYPE_FLAGS_STRING_LIKE)) return;
    if (leftType.isUnresolved() || rightType.isUnresolved()) return;
    const leftHadComplaint = this.checkOperand(cx, left, leftType, rightType);
    const rightHadComplaint = this.checkOperand(cx, right, rightType, leftType);
    if (leftHadComplaint || rightHadComplaint) return;
    // oxlint reports the left side.
    const reportSpan = cx.base.file.language.isOxlint ? left.outerSpan() : node.span();
    const labels = (labels2: Pinned<Details>): void => {
      labels2.first_2(`Type: ${asUtf8(leftType.toText().bytes())}`);
      labels2.push_2(right.outerSpan(), `Type: ${asUtf8(rightType.toText().bytes())}`);
      labels2.push(node, "");
    };
    const all: Lasting<[Type, Type][]> = [
      [leftType, rightType],
      [rightType, leftType],
    ];
    for (const [baseType, otherType] of all) {
      if (
        !this.allowNumberAndString &&
        isTypeFlagSet(baseType, TYPE_FLAGS_STRING_LIKE) &&
        isTypeFlagSet(otherType, TYPE_FLAGS_NUMBER_LIKE | TYPE_FLAGS_BIG_INT_LIKE)
      ) {
        const gone = pinned(
          cx
            .report(reportSpan, MISMATCHED)
            .commentsApplyAt(node.span())
            .data<Pinned<Buf>>("left", leftType.toText())
            .data<Pinned<Buf>>("right", rightType.toText())
            .data("stringLike", this.stringLike)
            .labelsWith(labels),
        );
        gone.drop();
        return;
      }
      if (isTypeFlagSet(baseType, TYPE_FLAGS_NUMBER_LIKE) && isTypeFlagSet(otherType, TYPE_FLAGS_BIG_INT_LIKE)) {
        const gone = pinned(
          cx
            .report(reportSpan, BIGINT_AND_NUMBER)
            .commentsApplyAt(node.span())
            .data<Pinned<Buf>>("left", leftType.toText())
            .data<Pinned<Buf>>("right", rightType.toText())
            .labelsWith(labels),
        );
        gone.drop();
        return;
      }
    }
  }

  static new(options: Lasting<Json[]>): RestrictPlusOperands {
    const options2 = optionsObject(options, 0);
    const allowAny = objectBoolOr(options2, "allowAny", true);
    const allowBoolean = objectBoolOr(options2, "allowBoolean", true);
    const allowNullish = objectBoolOr(options2, "allowNullish", true);
    const allowRegExp = objectBoolOr(options2, "allowRegExp", true);
    const all: Lasting<[boolean, string][]> = [
      [allowAny, "`any`"],
      [allowBoolean, "`boolean`"],
      [allowNullish, "`null`"],
      [allowRegExp, "`RegExp`"],
      [allowNullish, "`undefined`"],
    ];
    const stringLikes = pinned(new Vec<string>());
    for (const item of all) {
      if (!item[0]) continue;
      stringLikes.push(item[1]);
    }
    const stringLike =
      stringLikes.length === 0
        ? "string"
        : stringLikes.length === 1
          ? `string, allowing a string + ${stringLikes.room[0]}`
          : `string, allowing a string + any of: ${stringLikes.all().join(", ")}`;
    return new RestrictPlusOperands(
      allowAny,
      allowBoolean,
      allowNullish,
      /* allowNumberAndString */ objectBoolOr(options2, "allowNumberAndString", true),
      allowRegExp,
      /* skipCompoundAssignments */ objectBoolOr(options2, "skipCompoundAssignments", false),
      stringLike,
    );
  }

  narrow(given: File): On {
    let kinds = nodeTagsExprs(newNodeTags(), [ExprTag.Binary]);
    if (!this.skipCompoundAssignments) kinds = nodeTagsExprs(kinds, [ExprTag.Assign]);
    return On.new().withEnter(kinds);
  }

  enter(node: Node, cx: Pinned<Cx<RestrictPlusOperands>>): void {
    if (node.kind !== NodeKind.Expr) return;
    const node2 = node.value;
    const tag = node2.tag();
    if (tag === ExprTag.Binary) {
      const kind = node2.kind();
      if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Add) {
        this.checkPlusOperands(node2, kind.left, kind.right, cx);
        return;
      }
      return;
    }
    if (tag === ExprTag.Assign) {
      const kind = node2.kind();
      if (kind.kind === ExprKindTag.Assign && kind.op !== 255 && (kind.op as BinOp) === BinOp.Add) {
        this.checkPlusOperands(node2, kind.target, kind.value, cx);
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const BIGINT_AND_NUMBER: Message = Message.new(
  "bigintAndNumber",
  "Numeric '+' operations must either be both bigints or both numbers. Got `{{left}}` + `{{right}}`.",
);

const INVALID: Message = Message.new(
  "invalid",
  "Invalid operand for a '+' operation. Operands must each be a number or {{stringLike}}. Got `{{type}}`.",
);

const MISMATCHED: Message = Message.new(
  "mismatched",
  "Operands of '+' operations must be a number or {{stringLike}}. Got `{{left}}` + `{{right}}`.",
);

function getTypeConstrained(node: Expr): Type {
  return getConstrainedTypeAtLocation(node).getBaseTypeOfLiteralType();
}

function isDeeplyObjectType(ty: Type): boolean {
  if (ty.isIntersection()) {
    const iterator = pinned(intersectionConstituents(ty).iter());
    let found: boolean = true;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (!isObjectType(next)) {
        found = false;
        break;
      }
    }
    return found;
  }
  const iterator = pinned(unionConstituents(ty).iter());
  let found: boolean = true;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (!isObjectType(next)) {
      found = false;
      break;
    }
  }
  return found;
}

/** `getTypeName(typeChecker, type) === 'RegExp'` */
function isNamedRegExp(ty: Type): boolean {
  if (ty.hasFlags(TYPE_FLAGS_INTRINSIC | TYPE_FLAGS_STRING_LIKE)) return false;
  const buffer = pinned(getTypeName(ty));
  return isText(buffer.bytes(), "RegExp");
}
