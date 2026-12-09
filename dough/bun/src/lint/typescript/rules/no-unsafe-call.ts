"use on demand";
"use among threads";
import { isSomeAnd } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { type Call, type Expr, ExprKindTag } from "../../ast/expr.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On, PRESETS_RECOMMENDED_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import { typesCompilerOptions } from "../../types/index.ts";
import { CompilerOption, isIntrinsicErrorType, isIntrinsicVoidType, isStrictCompilerOptionEnabled } from "../../types/tsutils.ts";
import { isBuiltinSymbolLike } from "../../types/utils/builtin-symbol-likes.ts";
import { getConstrainedTypeAtLocation, strIncludes } from "../../types/utils/index.ts";
import { isTypeAnyType } from "../../types/utils/predicates.ts";
import { getThisExpression } from "../../utils/ts-utils/nodes.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow calling a value with type `any`. */
export class NoUnsafeCall implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("no-unsafe-call", Kind.Problem).withPresets(PRESETS_RECOMMENDED_TYPE_CHECKED).getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Call, ExprTag.New, ExprTag.TaggedTemplate]);
  }

  static new(given: Lasting<Json[]>): NoUnsafeCall {
    return new NoUnsafeCall();
  }

  onExpr(node: Expr, cx: Pinned<Cx<NoUnsafeCall>>): void {
    const kind = node.kind();
    let how: Use;
    let call: Call;
    switch (kind.kind) {
      case ExprKindTag.Call: {
        const call2 = kind.value;
        how = Use.Call;
        call = call2;
        break;
      }
      case ExprKindTag.TaggedTemplate: {
        const call2 = kind.value;
        how = Use.TemplateTag;
        call = call2;
        break;
      }
      case ExprKindTag.New: {
        const call = kind.value;
        checkCall(call.callee(), node.span(), Use.New, cx);
        // The new object can itself be called or used as a tag, which gives two reports at one location.
        // typescript-eslint listens for callees and tags, with selectors that are more specific than
        // `NewExpression` and so run after it. tsgolint listens for calls.
        if (!cx.base.file.language.isOxlint) {
          const parent = node.parent();
          if (parent.kind === NodeKind.Expr) {
            const parent2 = parent.value;
            const kind = parent2.kind();
            if (kind.kind === ExprKindTag.Call && kind.value.callee().eq2(node)) {
              checkCall(node, node.span(), Use.Call, cx);
            } else if (kind.kind === ExprKindTag.TaggedTemplate) {
              const outer = kind.value;
              if (outer.callee().eq2(node)) checkCall(node, node.span(), Use.TemplateTag, cx);
            }
          }
        }
        return;
      }
      default:
        return;
    }
    const callee = call.callee();
    if (cx.base.file.language.isOxlint && callee.isParenthesized()) {
      // tsgolint reports the ParenthesizedExpression.
      checkCall(callee, callee.outerSpan(), how, cx);
      return;
    }
    if (cx.base.file.language.isOxlint || callee.tag() !== ExprTag.New) checkCall(callee, callee.span(), how, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const ERROR_CALL: Message = Message.new("errorCall", "Unsafe call of a type that could not be resolved.");

const ERROR_CALL_THIS: Message = Message.new("errorCallThis", "Unsafe call of a `this` type that could not be resolved.");

const ERROR_NEW: Message = Message.new("errorNew", "Unsafe construction of a type that could not be resolved.");

const ERROR_TEMPLATE_TAG: Message = Message.new("errorTemplateTag", "Unsafe use of a template tag whose type could not be resolved.");

const UNSAFE_CALL: Message = Message.new("unsafeCall", "Unsafe call of {{type}} typed value.");

const UNSAFE_CALL_THIS: Message = Message.new(
  "unsafeCallThis",
  "Unsafe call of {{type}} typed value. `this` is typed as {{type}}.\nYou can try to fix this by turning on the `noImplicitThis` compiler option, or adding a `this` parameter to the function.",
);

const UNSAFE_NEW: Message = Message.new("unsafeNew", "Unsafe construction of {{type}} typed value.");

const UNSAFE_TEMPLATE_TAG: Message = Message.new("unsafeTemplateTag", "Unsafe use of {{type}} typed template tag.");

const enum Use {
  Call,
  New,
  TemplateTag,
}

function checkCall(node: Expr, reportingNode: Span, how: Use, cx: Pinned<Cx<NoUnsafeCall>>): void {
  let unsafeMessage: Message;
  let errorMessage: Message;
  switch (how) {
    case Use.Call:
      unsafeMessage = UNSAFE_CALL;
      errorMessage = ERROR_CALL;
      break;
    case Use.New:
      unsafeMessage = UNSAFE_NEW;
      errorMessage = ERROR_NEW;
      break;
    default:
      unsafeMessage = UNSAFE_TEMPLATE_TAG;
      errorMessage = ERROR_TEMPLATE_TAG;
      break;
  }
  const ty = getConstrainedTypeAtLocation(node);
  if (isTypeAnyType(ty)) {
    const options = typesCompilerOptions(cx.base.file);
    // `this()`, `this.foo()`, `this.foo[bar]()`
    const isThisAny =
      !isStrictCompilerOptionEnabled(options, CompilerOption.NoImplicitThis) &&
      isSomeAnd(getThisExpression(node), thisExpression => isTypeAnyType(getConstrainedTypeAtLocation(thisExpression)));
    const intrinsicErrorType = isIntrinsicErrorType(ty);
    const message =
      intrinsicErrorType && isThisAny
        ? ERROR_CALL_THIS
        : intrinsicErrorType && !isThisAny
          ? errorMessage
          : !intrinsicErrorType && isThisAny
            ? UNSAFE_CALL_THIS
            : unsafeMessage;
    const described = cx.base.file.language.isOxlint ? "a(n) `any`" : "an `any`";
    cx.report(reportingNode, message).data("type", described).drop();
    return;
  }
  // This includes types that extend `Function`, like `interface Foo extends Function {}`. Such a type is safe to call
  // if it has a call or construct signature, and safe to construct if it has a construct signature or a call
  // signature that doesn't return `void`.
  if (isBuiltinSymbolLike(ty, "Function", strIncludes)) {
    if (!ty.getConstructSignatures().isEmpty()) return;
    const callSignatures = ty.getCallSignatures();
    let isSafe: boolean;
    if (how === Use.New) {
      const iterator = pinned(callSignatures.iter());
      let found: boolean = false;
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        if (!isIntrinsicVoidType(next.getReturnType())) {
          found = true;
          break;
        }
      }
      isSafe = found;
    } else {
      isSafe = !callSignatures.isEmpty();
    }
    if (!isSafe) {
      const described = cx.base.file.language.isOxlint ? "a(n) `Function`" : "a `Function`";
      cx.report(reportingNode, unsafeMessage).data("type", described).drop();
    }
  }
}
