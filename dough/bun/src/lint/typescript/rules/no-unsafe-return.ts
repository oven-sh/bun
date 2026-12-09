"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { isSomeAnd } from "../../../../rust/core.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { FnBodyKind, type Func } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import type { Cx, Details } from "../../context.ts";
import { Kind, Message, Meta, On, PRESETS_RECOMMENDED_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { typesCompilerOptions } from "../../types/index.ts";
import type { Signature } from "../../types/signature.ts";
import { CompilerOption, getCallSignaturesOfType, isIntrinsicErrorType, isStrictCompilerOptionEnabled } from "../../types/tsutils.ts";
import type { Type } from "../../types/ty.ts";
import { AnyType, discriminateAnyType } from "../../types/utils/discriminate-any-type.ts";
import { getContextualType } from "../../types/utils/get-contextual-type.ts";
import { getConstrainedTypeAtLocation } from "../../types/utils/index.ts";
import { isUnsafeAssignment } from "../../types/utils/is-unsafe-assignment.ts";
import { isTypeAnyType, isTypeUnknownArrayType, isTypeUnknownType } from "../../types/utils/predicates.ts";
import { isTypeFlagSet } from "../../types/utils/type-flag-utils.ts";
import { getParentFunctionNode, getThisExpression } from "../../utils/ts-utils/nodes.ts";
import { TYPE_FLAGS_ANY, TYPE_FLAGS_UNKNOWN } from "../../../sema/check/services/vocabulary.ts";
import { FnKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow returning a value with type `any` from a function. */
export class NoUnsafeReturn implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("no-unsafe-return", Kind.Problem).withPresets(PRESETS_RECOMMENDED_TYPE_CHECKED).getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().funcs().withStmts([StmtTag.Return]);
  }

  static new(given: Lasting<Json[]>): NoUnsafeReturn {
    return new NoUnsafeReturn();
  }

  onFunc(func: Func, cx: Pinned<Cx<NoUnsafeReturn>>): void {
    "use inline";
    const body = func.body();
    if (body.kind === FnBodyKind.Expr) {
      const body2 = body.value;
      checkReturn(body2, body2.span(), cx);
    }
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<NoUnsafeReturn>>): void {
    "use inline";
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.Return && kind.value !== null) {
      const argument = kind.value;
      checkReturn(argument, statement.span(), cx);
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const UNSAFE_RETURN: Message = Message.new("unsafeReturn", "Unsafe return of a value of type {{type}}.");

const UNSAFE_RETURN_ASSIGNMENT: Message = Message.new(
  "unsafeReturnAssignment",
  "Unsafe return of type `{{sender}}` from function with return type `{{receiver}}`.",
);

const UNSAFE_RETURN_THIS: Message = Message.new(
  "unsafeReturnThis",
  "Unsafe return of a value of type `{{type}}`. `this` is typed as `any`.\nYou can try to fix this by turning on the `noImplicitThis` compiler option, or adding a `this` parameter to the function.",
);

function checkReturn(returnNode: Expr, reportingNode: Span, cx: Pinned<Cx<NoUnsafeReturn>>): void {
  const functionNode = getParentFunctionNode(returnNode);
  if (functionNode === null) return;
  const arrow = functionNode.arrowSpan();
  let keyword: Span;
  done: {
    if (arrow !== null) {
      const body = functionNode.body();
      if (body.kind === FnBodyKind.Expr && body.value.eq2(returnNode)) {
        keyword = arrow;
        break done;
      }
    }
    keyword = Span.new(reportingNode.start, (reportingNode.start + ("return".length >>> 0)) >>> 0);
  }
  const keyword2 = keyword;
  // oxlint points at the returned expression.
  const reportingNode2 = cx.base.file.language.isOxlint ? returnNode.outerSpan() : reportingNode;
  const returnNodeType = returnNode.ty();
  const anyType = discriminateAnyType(returnNodeType, returnNode);
  // A function expression's return type doesn't depend on what receives it, so use the contextual type. In
  // `const foo: () => Set<string> = () => new Set<any>()` the arrow function returns a `Set<any>`.
  const kind = functionNode.kind();
  const functionType = kind === FnKind.Expr || kind === FnKind.Arrow ? getContextualType(functionNode) : null;
  const usesContextualType = functionType !== null;
  const functionType2 = functionType ?? functionNode.typeAtLocation();
  // tsgolint labels the returned type and, if it's written in the file, the expected type.
  const labels = (labels2: Pinned<Details>): void => {
    const ty = getConstrainedTypeAtLocation(returnNode);
    const returned = isIntrinsicErrorType(ty) ? pinned(Buf.ofText("error")) : pinned(ty.toText());
    labels2.first_2(`Returned expression has type \`${asUtf8(returned.bytes())}\`.`);
    const functionNodeTy = functionNode.returnType();
    let expected: [Span, Type] | null;
    if (functionNodeTy !== null) {
      expected = [functionNodeTy.outerSpan(), functionNodeTy.ty()];
    } else if (functionNodeTy === null && usesContextualType) {
      const all = getCallSignaturesOfType(functionType2).all();
      let found: [Span, Type] | null = null;
      for (const item of all) {
        const f = (signature: Signature): [Span, Type] | null => {
          const declaration = signature.declaration();
          if (declaration === null) return null;
          const ty = declaration.typeNode();
          if (!(ty !== null && ty.isInLintedFile())) return null;
          return [ty.span(), signature.getReturnType()];
        };
        const span = f(item);
        if (span !== null) {
          found = span;
          break;
        }
      }
      expected = found;
    } else {
      expected = null;
    }
    if (expected !== null) {
      const [at, ty] = expected;
      labels2.push_2(
        at,
        `Function expects return type \`${asUtf8((isIntrinsicErrorType(ty) ? pinned(Buf.ofText("error")) : pinned(ty.toText())).bytes())}\`.`,
      );
    }
    labels2.push(keyword2, "");
  };
  const isOxlint = cx.base.file.language.isOxlint;
  const hasReturnType = functionNode.returnType() !== null;
  const callSignatures =
    hasReturnType || anyType !== AnyType.Safe || isOxlint ? pinned(getCallSignaturesOfType(functionType2)) : pinned(new Vec<Signature>());
  const anyOrUnknown = TYPE_FLAGS_ANY | TYPE_FLAGS_UNKNOWN;
  // An explicit annotation is intentional, even if it's unsafe.
  if (hasReturnType) {
    for (const signature of callSignatures.all()) {
      const signatureReturnType = signature.getReturnType();
      if (returnNodeType.eq2(signatureReturnType) || isTypeFlagSet(signatureReturnType, anyOrUnknown)) return;
      if (functionNode.isAsync()) {
        const awaitedSignatureReturnType = signatureReturnType.getAwaitedType();
        const awaitedType = returnNodeType.getAwaitedType();
        if (
          (awaitedType === null || awaitedSignatureReturnType === null
            ? awaitedType === null && awaitedSignatureReturnType === null
            : awaitedType.eq2(awaitedSignatureReturnType)) ||
          (awaitedSignatureReturnType !== null && isTypeFlagSet(awaitedSignatureReturnType, anyOrUnknown))
        )
          return;
      }
    }
  }
  if (anyType !== AnyType.Safe) {
    // `any` may be returned as `unknown`, `any[]` as `unknown[]`.
    for (const signature of callSignatures.all()) {
      const functionReturnType = signature.getReturnType();
      switch (anyType) {
        case AnyType.Any:
          if (isTypeUnknownType(functionReturnType)) return;
          break;
        case AnyType.AnyArray:
          if (isTypeUnknownArrayType(functionReturnType)) return;
          break;
        case AnyType.PromiseAny: {
          const ty = functionReturnType.getAwaitedType();
          if (ty !== null && isTypeUnknownType(ty)) return;
          break;
        }
        default:
          break;
      }
    }
    if (anyType === AnyType.PromiseAny && !functionNode.isAsync()) return;
    const options = typesCompilerOptions(cx.base.file);
    const isThisAny =
      !isStrictCompilerOptionEnabled(options, CompilerOption.NoImplicitThis) &&
      isSomeAnd(getThisExpression(returnNode), thisExpression => isTypeAnyType(getConstrainedTypeAtLocation(thisExpression)));
    const message = isThisAny ? UNSAFE_RETURN_THIS : UNSAFE_RETURN;
    const ty = isIntrinsicErrorType(getConstrainedTypeAtLocation(returnNode))
      ? "error"
      : anyType === AnyType.Any
        ? "`any`"
        : anyType === AnyType.PromiseAny
          ? "`Promise<any>`"
          : "`any[]`";
    cx.report(reportingNode2, message).commentsApplyAt(keyword2).data("type", ty).labelsWith(labels).drop();
    return;
  }
  // tsgolint uses the first of the signatures collected from the constituents.
  let signature: Signature | null;
  let senderNode: Expr | null;
  if (isOxlint) {
    signature = callSignatures.length > 0 ? callSignatures.room[0] : null;
    senderNode = returnNode;
  } else {
    signature = functionType2.getCallSignatures().first();
    senderNode = returnNode;
  }
  if (signature === null) return;
  const result = isUnsafeAssignment<Expr | null>(returnNodeType, signature.getReturnType(), senderNode);
  if (result === null) return;
  const gone = pinned(
    cx
      .report(reportingNode2, UNSAFE_RETURN_ASSIGNMENT)
      .commentsApplyAt(keyword2)
      .data<Pinned<Buf>>("receiver", result.receiver.toText())
      .data<Pinned<Buf>>("sender", result.sender.toText())
      .labelsWith(labels),
  );
  gone.drop();
}
