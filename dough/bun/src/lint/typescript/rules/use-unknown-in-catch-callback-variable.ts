"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { isSomeAnd } from "../../../../rust/core.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { type Func, Param } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Iter } from "../../ast/index.ts";
import { PatTag } from "../../ast/pat.ts";
import type { TypeNode } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerInsertBefore, fixerReplace } from "../../fix.ts";
import { Kind, Message, Meta, On, PRESETS_STRICT_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { skipTrivia } from "../../tokens/index.ts";
import { typesGetAccessedPropertyName } from "../../types/index.ts";
import { getCallSignaturesOfType, isIntrinsicUnknownType, isThenableType, unionConstituents } from "../../types/tsutils.ts";
import type { Type } from "../../types/ty.ts";
import { isRestParameterDeclaration } from "../../types/utils/misc.ts";
import { estreeSpan } from "../../utils/estree-compat.ts";
import { getStaticMemberAccessValue, memberAccessValueAsString } from "../../utils/ts-utils/member-access.ts";
import { isParenlessArrowFunction } from "../../utils/ts-utils/misc.ts";
import { BinOp, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce typing arguments in Promise rejection callbacks as `unknown`. */
export class UseUnknownInCatchCallbackVariable implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("use-unknown-in-catch-callback-variable", Kind.Suggestion)
      .getHasSuggestions()
      .withPresets(PRESETS_STRICT_TYPE_CHECKED)
      .getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Call]);
  }

  static new(given: Lasting<Json[]>): UseUnknownInCatchCallbackVariable {
    return new UseUnknownInCatchCallbackVariable();
  }

  onExpr(node: Expr, cx: Pinned<Cx<UseUnknownInCatchCallbackVariable>>): void {
    checkCall(node, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const ADD_UNKNOWN_REST_TYPE_ANNOTATION_SUGGESTION: Message = Message.new(
  "addUnknownRestTypeAnnotationSuggestion",
  "Add an explicit `: [unknown]` type annotation to the rejection callback rest variable.",
);

const ADD_UNKNOWN_TYPE_ANNOTATION_SUGGESTION: Message = Message.new(
  "addUnknownTypeAnnotationSuggestion",
  "Add an explicit `: unknown` type annotation to the rejection callback variable.",
);

const USE_UNKNOWN: Message = Message.new("useUnknown", "Prefer the safe `: unknown` for a `{{method}}`{{append}} callback variable.");

const USE_UNKNOWN_ARRAY_DESTRUCTURING_PATTERN: Message = Message.new(
  "useUnknownArrayDestructuringPattern",
  "Prefer the safe `: unknown` for a `{{method}}`{{append}} callback variable. The thrown error may not be iterable.",
);

const USE_UNKNOWN_OBJECT_DESTRUCTURING_PATTERN: Message = Message.new(
  "useUnknownObjectDestructuringPattern",
  "Prefer the safe `: unknown` for a `{{method}}`{{append}} callback variable. The thrown error may be nullable, or may not have the expected shape.",
);

const WRONG_REST_TYPE_ANNOTATION_SUGGESTION: Message = Message.new(
  "wrongRestTypeAnnotationSuggestion",
  "Change existing type annotation to `: [unknown]`.",
);

const WRONG_TYPE_ANNOTATION_SUGGESTION: Message = Message.new(
  "wrongTypeAnnotationSuggestion",
  "Change existing type annotation to `: unknown`.",
);

class PromiseMethod implements Value {
  constructor(
    readonly append: string,
    readonly argIndexToCheck: usize,
    readonly method: string,
  ) {}
}

const CATCH: PromiseMethod = new PromiseMethod("", 0, "catch");

const THEN: PromiseMethod = new PromiseMethod(" rejection", 1, "then");

function isFlaggableHandlerType(ty: Type): boolean {
  const iterator = pinned(unionConstituents(ty).intoIter());
  for (let unionPart = iterator.next(); unionPart !== null; unionPart = iterator.next()) {
    // This rule doesn't care about anything that isn't a function.
    for (const callSignature of getCallSignaturesOfType(unionPart).all()) {
      const firstParam = callSignature.parameters().first();
      if (firstParam === null) continue;
      let firstParamType = firstParam.getType();
      const decl = firstParam.valueDeclaration();
      if (decl !== null && isRestParameterDeclaration(decl)) {
        if (!firstParamType.isArrayType() && !firstParamType.isTupleType()) return !firstParamType.isUnresolved();
        const elementType = firstParamType.getTypeArguments().first();
        if (elementType !== null) firstParamType = elementType;
        else continue;
      }
      if (!isIntrinsicUnknownType(firstParamType) && !firstParamType.isUnresolved()) return true;
    }
  }
  return false;
}

/** tsgolint only replaces the type. typescript-eslint replaces the annotation, starting at its colon. */
function replaceTypeAnnotation(fixer: File, ty: TypeNode, unknown_: string): Fix {
  if (fixer.language.isOxlint) return fixerReplace(fixer, ty.outerSpan(), unknown_);
  return fixerReplace(fixer, ty.annotationSpan(), [": ", unknown_].join(""));
}

/** Reports `argument`, a function whose first parameter is known not to be `unknown`, at that parameter. */
function report(argument: Func, info: PromiseMethod, cx: Pinned<Cx<UseUnknownInCatchCallbackVariable>>): void {
  argument.thisParam();
  const iterator = argument.params().intoIter();
  const thisParam = argument.thisParam();
  const params: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
  const argumentIterator: Pinned<Iter<Param>> = argument.params().intoIter();
  let found: Param | null = null;
  outer: {
    for (const param of params) {
      found = param;
      break outer;
    }
    for (let next: Param | null = argumentIterator.next(Param); next !== null; next = argumentIterator.next(Param)) {
      found = next;
      break outer;
    }
  }
  const catchVariable = found;
  if (catchVariable === null) return;
  const outer = estreeSpan({ kind: NodeKind.Param, value: catchVariable });
  const typeAnnotation = catchVariable.ty();
  if (catchVariable.isRest()) {
    if (typeAnnotation === null) {
      const gone = pinned(
        cx
          .report(outer, USE_UNKNOWN)
          .data("method", info.method)
          .data("append", info.append)
          .suggest(ADD_UNKNOWN_REST_TYPE_ANNOTATION_SUGGESTION, (fixer: File): Pinned<Fix> =>
            pinned(fixerInsertAfter(fixer, outer, ": [unknown]")),
          ),
      );
      gone.drop();
    } else {
      const gone = pinned(
        cx
          .report(outer, USE_UNKNOWN)
          .data("method", info.method)
          .data("append", info.append)
          .suggest(WRONG_REST_TYPE_ANNOTATION_SUGGESTION, (fixer: File): Pinned<Fix> =>
            replaceTypeAnnotation(fixer, typeAnnotation, "[unknown]"),
          ),
      );
      gone.drop();
    }
    return;
  }
  const tag = catchVariable.pat().tag();
  if (tag === PatTag.Ident && typeAnnotation === null) {
    const gone = pinned(
      cx
        .report(outer, USE_UNKNOWN)
        .data("method", info.method)
        .data("append", info.append)
        .suggest(ADD_UNKNOWN_TYPE_ANNOTATION_SUGGESTION, (fixer: File): Pinned<Vec<Pinned<Fix>>> => {
          const inner = catchVariable.bindingSpan();
          // tsgolint only treats `a => b`, where the `=>` follows the parameter, as having no parentheses.
          // `(a,) => b` has them.
          const isParenless = fixer.language.isOxlint
            ? isSomeAnd(argument.arrowSpan(), arrowSpan => skipTrivia(fixer.hir.text, inner.end) === arrowSpan.start)
            : argument.isArrow() && isParenlessArrowFunction(argument);
          if (isParenless)
            return vecOf<Pinned<Fix>>([pinned(fixerInsertBefore(fixer, inner, "(")), pinned(fixerInsertAfter(fixer, inner, ": unknown)"))]);
          return vecOf<Pinned<Fix>>([pinned(fixerInsertAfter(fixer, inner, ": unknown"))]);
        }),
    );
    gone.drop();
  } else if (tag === PatTag.Ident && typeAnnotation !== null) {
    const gone = pinned(
      cx
        .report(outer, USE_UNKNOWN)
        .data("method", info.method)
        .data("append", info.append)
        .suggest(WRONG_TYPE_ANNOTATION_SUGGESTION, (fixer: File): Pinned<Fix> => replaceTypeAnnotation(fixer, typeAnnotation, "unknown")),
    );
    gone.drop();
  } else if (tag === PatTag.Array) {
    cx.report(outer, USE_UNKNOWN_ARRAY_DESTRUCTURING_PATTERN).data("method", info.method).data("append", info.append).drop();
  } else if (tag === PatTag.Object) {
    cx.report(outer, USE_UNKNOWN_OBJECT_DESTRUCTURING_PATTERN).data("method", info.method).data("append", info.append).drop();
  }
}

function checkCall(node: Expr, cx: Pinned<Cx<UseUnknownInCatchCallbackVariable>>): void {
  const call = node.asCall();
  if (call === null) return;
  const callee = call.callee().withJsdocCast();
  const kind = callee.kind();
  if (!(kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index)) return;
  const obj = kind.obj;
  const isOxlint = callee.file.language.isOxlint;
  // `(a?.catch)(..)` calls a `ChainExpression`.
  if (callee.isChainRoot()) return;
  const memberAccessValue = isOxlint ? null : getStaticMemberAccessValue(callee);
  const method = isOxlint
    ? typesGetAccessedPropertyName(callee.file, callee)
    : memberAccessValue !== null
      ? memberAccessValueAsString(memberAccessValue)
      : null;
  let info: PromiseMethod;
  if (method !== null && isText(method, "catch")) info = CATCH;
  else if (method !== null && isText(method, "then")) info = THEN;
  else return;
  // The argument to check and all arguments before it must not be spreads.
  const argToCheck = call.args().get(info.argIndexToCheck, Expr);
  if (argToCheck === null) return;
  const iterator: Pinned<Iter<Expr>> = call.args().iter();
  const most = info.argIndexToCheck + 1;
  let found: boolean = false;
  let count = 0;
  while (count < most) {
    const next: Expr | null = iterator.next(Expr);
    if (next === null) break;
    count++;
    if (next.tag() === ExprTag.Spread) {
      found = true;
      break;
    }
  }
  if (found) return;
  if (!isThenableType(callee, obj.ty())) return;
  const pending = pinned(new Vec<Expr>(64));
  pending.push(argToCheck);
  while (pending.length > 0) {
    const candidate = pending.pop();
    const candidate2 = candidate.withJsdocCast();
    const kind = candidate2.kind();
    switch (kind.kind) {
      case ExprKindTag.Binary:
        if (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish) {
          pending.pushAll(kind.left, kind.right);
          continue;
        }
        if (kind.op === BinOp.Comma) {
          pending.push(kind.right);
          continue;
        }
        break;
      case ExprKindTag.Cond:
        pending.pushAll(kind.yes, kind.no);
        continue;
      case ExprKindTag.Fn: {
        const func = kind.value;
        if (isFlaggableHandlerType(candidate2.ty())) {
          report(func, info, cx);
          continue;
        }
        break;
      }
    }
  }
}
