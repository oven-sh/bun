"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { USIZE_MAX } from "../../../../rust/core.ts";
import { Vec } from "../../../../rust/vec.ts";
import { Param } from "../../ast/decl.ts";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Iter } from "../../ast/index.ts";
import { PatTag } from "../../ast/pat.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectArray, objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On, PRESETS_RECOMMENDED_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Reference, referenceList } from "../../semantic/index.ts";
import { typesGetAccessedPropertyName } from "../../types/index.ts";
import { isErrorLike, isPromiseConstructorLike, isPromiseLike, isReadonlyErrorLike } from "../../types/utils/builtin-symbol-likes.ts";
import { isTypeAnyType, isTypeUnknownType } from "../../types/utils/predicates.ts";
import {
  type TypeOrValueSpecifier,
  parseTypeOrValueSpecifiers,
  typeMatchesSomeSpecifier,
} from "../../types/utils/type-or-value-specifier.ts";
import { isStaticMemberAccessOfValue_ExprExprStr } from "../../utils/ts-utils/member-access.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Require using Error objects as Promise rejection reasons. */
export class PreferPromiseRejectErrors implements Value {
  constructor(
    readonly allow: Pinned<Vec<TypeOrValueSpecifier>>,
    readonly allowEmptyReject: boolean,
    readonly allowThrowingAny: boolean,
    readonly allowThrowingUnknown: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("prefer-promise-reject-errors", Kind.Suggestion)
      .withPresets(PRESETS_RECOMMENDED_TYPE_CHECKED)
      .getRequiresTypes()
      .withExtendsBaseRule("prefer-promise-reject-errors");
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Call, ExprTag.New]);
  }

  checkRejectCall(callExpression: Expr, call: Call, cx: Pinned<Cx<PreferPromiseRejectErrors>>): void {
    const argument = call.args().first(Expr);
    if (argument !== null) {
      const ty = argument.ty();
      if (
        ty.isUnresolved() ||
        typeMatchesSomeSpecifier(ty, this.allow.all()) ||
        (this.allowThrowingAny && isTypeAnyType(ty)) ||
        (this.allowThrowingUnknown && isTypeUnknownType(ty)) ||
        isErrorLike(ty) ||
        isReadonlyErrorLike(ty)
      ) {
        return;
      }
    } else if (argument === null && this.allowEmptyReject) {
      return;
    }
    cx.report(callExpression, REJECT_AN_ERROR).claims(callExpression).drop();
  }

  /** `Promise.reject(..)` */
  checkCall(node: Expr, cx: Pinned<Cx<PreferPromiseRejectErrors>>): void {
    const call = node.asCall();
    if (call === null) return;
    const callee = call.callee().withJsdocCast();
    const obj = callee.object();
    if (obj === null) return;
    const isReject = cx.base.file.language.isOxlint
      ? isAccessOfReject(callee)
      : isStaticMemberAccessOfValue_ExprExprStr(callee, ["reject"]);
    if (!isReject) return;
    const objectType = obj.ty();
    if (isPromiseConstructorLike(objectType) || isPromiseLike(objectType)) this.checkRejectCall(node, call, cx);
  }

  /** `new Promise((resolve, reject) => reject(..))` */
  checkNew(node: Expr, cx: Pinned<Cx<PreferPromiseRejectErrors>>): void {
    const self = this;
    const new_ = node.asNew();
    if (new_ === null) return;
    const isOxlint = cx.base.file.language.isOxlint;
    // tsgolint starts from the call of a parameter. It doesn't check which argument the
    // function is, or whether the parameter has a default or is a rest parameter.
    const iterator: Pinned<Iter<Expr>> = new_.args().iter();
    const most = isOxlint ? USIZE_MAX : 1;
    let count = 0;
    while (count < most) {
      const next: Expr | null = iterator.next(Expr);
      if (next === null) break;
      count++;
      const executor = next.withJsdocCast().asFn();
      if (executor === null) continue;
      executor.thisParam();
      const executorIterator = executor.params().intoIter();
      const thisParam = executor.thisParam();
      const params: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
      const iterator2: Pinned<Iter<Param>> = executor.params().intoIter();
      let rejectParam: Param | null = null;
      let count2 = 0;
      outer2: {
        for (const param of params) {
          if (!(count2++ >= 1)) continue;
          rejectParam = param;
          break outer2;
        }
        for (let next: Param | null = iterator2.next(Param); next !== null; next = iterator2.next(Param)) {
          if (!(count2++ >= 1)) continue;
          rejectParam = next;
          break outer2;
        }
      }
      if (rejectParam === null) continue;
      if (rejectParam.pat().tag() !== PatTag.Ident || (!isOxlint && (rejectParam.default() !== null || rejectParam.isRest()))) continue;
      if (!isPromiseConstructorLike(new_.callee().ty())) return;
      const rejectVariable = rejectParam.pat().symbol();
      if (rejectVariable === null) continue;
      const ofVariable = referenceList(rejectVariable.file).ofVariable(rejectVariable.index);
      const list = referenceList(rejectVariable.file).all.all();
      for (const item of ofVariable) {
        const reference = new Reference(rejectVariable.file, list[item]);
        const identifier = reference.expr();
        if (identifier !== null) {
          const parent = identifier.parent();
          if (parent.kind === NodeKind.Expr) {
            const parent2 = parent.value;
            const call = parent2.asCall();
            if (call !== null && call.callee().withJsdocCast().eq2(identifier)) self.checkRejectCall(parent2, call, cx);
          }
        }
      }
    }
  }

  static new(options: Lasting<Json[]>): PreferPromiseRejectErrors {
    const options2 = optionsObject(options, 0);
    return new PreferPromiseRejectErrors(
      /* allow */ parseTypeOrValueSpecifiers(objectArray(options2, "allow")),
      /* allowEmptyReject */ objectBoolOr(options2, "allowEmptyReject", false),
      /* allowThrowingAny */ objectBoolOr(options2, "allowThrowingAny", false),
      /* allowThrowingUnknown */ objectBoolOr(options2, "allowThrowingUnknown", false),
    );
  }

  onExpr(node: Expr, cx: Pinned<Cx<PreferPromiseRejectErrors>>): void {
    "use inline";
    const tag = node.tag();
    if (tag === ExprTag.Call) {
      this.checkCall(node, cx);
      return;
    }
    if (tag === ExprTag.New) this.checkNew(node, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const REJECT_AN_ERROR: Message = Message.new("rejectAnError", "Expected the Promise rejection reason to be an Error.");

/**
 * True if tsgolint's `checker.getAccessedPropertyName(callee)` is `reject`. For `a.#reject` it's
 * `#reject`.
 */
function isAccessOfReject(callee: Expr): boolean {
  const kind = callee.kind();
  if (kind.kind === ExprKindTag.Dot) return isText(kind.name.bytes(), "reject");
  if (kind.kind === ExprKindTag.Index) {
    const accessedPropertyName = typesGetAccessedPropertyName(callee.file, callee);
    if (accessedPropertyName !== null && isText(accessedPropertyName, "reject")) return true;
    return false;
  }
  return false;
}
