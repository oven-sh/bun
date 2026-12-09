"use on demand";
"use among threads";
import { cut, endsWithText } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { ch } from "dough";
import {
  type Reported,
  containingGenerator,
  isAllAssignableToPrimitives,
  isValidConstAssertionArgument,
  iterationTypes,
  maybeTypeOfKindConsideringBaseConstraint,
  typeOfExpr,
} from "../../ahead.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { type BoundInInArena, ParentKind } from "../bind/index.ts";
import { moduleOptions } from "./aot/compiled-file.ts";
import { earlyErrorAt, earlyErrorOnNode } from "./aot/early-errors/sink.ts";
import { resolvedSignature, withReturnType } from "./call.ts";
import { contextualType, declaredOrContextualReturnType } from "./context.ts";
import { typeFromNode } from "./decl.ts";
import { checkReferenceExpression, startOf } from "./errors.ts";
import { checkTypeAssignableToAndOptionallyElaborate, returnTypeFromAnnotation } from "./errors-assign.ts";
import { isUntypedFunctionCall, reportCallResolution } from "./errors-call.ts";
import { errorStartInsideParentheses, errorStartOf } from "./errors-misc.ts";
import { checkTypeAssignableTo } from "./explain-relation.ts";
import type { Checker } from "./flow.ts";
import { checkerBound, checkerHir, data, exprsByKind, hasAnyFlag, isAny, parts } from "./index.ts";
import { baseConstraintOf, isAssignable, isEmptyAnonymousObjectType } from "./relate.ts";
import { spanOfToken } from "./related.ts";
import { apparentType, signatures } from "./shape.ts";
import { error, errorAt } from "./sink.ts";
import { errorEndOf, skipTriviaBack } from "./spans.ts";
import {
  BinOp,
  type CallId,
  Chain,
  type ExprId,
  ExprKindTag,
  ExprTag,
  FLAGS_ASYNC,
  FnKind,
  type IdList,
  type PatId,
  StmtKindTag,
  type TypeNodeId,
  UnOp,
  exprIdFrom,
  exprIdIsSome,
  isParenthesized,
  stmtIdIsSome,
} from "../hir.ts";
import { fileInCheckedKind } from "../hir/expr-flags.ts";
import { type FileInInArena, type Node, exprIdToNode, nodeToNode, patIdToNode } from "../node.ts";
import type { FileId } from "../program.ts";
import { ScriptTarget, scriptTargetCmp } from "../resolve.ts";
import {
  ES_SYMBOL_LIKE,
  type SigId,
  TYPE_ID_BOOLEAN,
  TYPE_ID_SILENT_NEVER,
  TYPE_ID_UNKNOWN_EMPTY_OBJECT,
  TypeDataKind,
  type TypeId,
} from "../types.ts";
import { listDeref } from "../util.ts";
import { Records } from "../../../rust/records.ts";

/** Runs `checkPlainAssignment` for every `a = b`. */
export function checkPlainAssignments(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const index = exprsByKind(self, file);
  for (const e of index.of(ExprTag.Assign)) {
    const kind = hir.exprs[e].kind;
    if (kind.kind === ExprKindTag.Assign && kind.op === 255) {
      const target = kind.target;
      if (!bound.isUnchecked(e)) checkPlainAssignment(self, file, target);
    }
  }
}

/** From `checkAssertion`: 1355. */
export function checkConstAssertion(self: Checker, file: FileId, operand: ExprId): void {
  if (checkerHir(self, file).exprs[operand].kind.kind !== ExprKindTag.Missing && !isValidConstAssertionArgument(self, file, operand)) {
    error<Node>(self, file, checkerHir(self, file).child(operand), 1355, [], nodeToNode);
  }
}

/** `checkGrammarBigIntLiteral`: 2737. A bigint literal type isn't an expression here. */
export function checkGrammarBigIntLiteral(self: Checker, file: FileId, e: ExprId): void {
  const hir = checkerHir(self, file);
  if (scriptTargetCmp(languageVersion(self), ScriptTarget.ES2020) < 0 && !hir.isAmbient(hir.node<ExprId>(e, exprIdToNode))) {
    errorAt(self, [file, hir.exprs[e].pos, 0], 2737, []);
  }
}

/**
 * `checkGrammarBindingElement`, for an element with `...`: 2462, 2566, 1186. The parser reports the trailing comma
 * (1013).
 */
export function checkGrammarRestElement(
  c: Checker,
  file: FileId,
  name: PatId,
  isLast: boolean,
  hasPropertyName: boolean,
  default_: ExprId,
): void {
  if (!isLast) {
    earlyErrorOnNode<PatId>(c, file, name, 2462, [], patIdToNode);
    return;
  }
  if (hasPropertyName) {
    earlyErrorOnNode<PatId>(c, file, name, 2566, [], patIdToNode);
    return;
  }
  if (exprIdIsSome(default_)) {
    const start = startOfEqualsBefore(c, file, default_);
    if (start !== null) earlyErrorAt(c, [file, start, 0], 1186, []);
  }
}

/** `GetEmitScriptTarget`: defaults to the latest standard. A build writes nothing for an older engine. */
export function languageVersion(c: Checker): ScriptTarget {
  "use inline";
  const reported = c.p.files.options.target;
  if (c.p.files.codeGraph.isCompileBuild) return ScriptTarget.ESNext;
  if (reported === ScriptTarget.None) return ScriptTarget.ES2025;
  return reported;
}

/** The end of `GetErrorRangeForNode` of `e` as it appears in the source. 0 if no caller will read it. */
function errorEnd(c: Checker, file: FileId, e: ExprId): u32 {
  return errorEndOf(c, file, e);
}

/** `SkipOuterExpressions(e, OEKAssertions | OEKParentheses)` */
function skipAssertions(hir: Pinned<FileInInArena>, e: ExprId): ExprId {
  for (;;) {
    const kind = hir.exprs[e].kind;
    if (!(
      kind.kind === ExprKindTag.As ||
      kind.kind === ExprKindTag.Satisfies ||
      kind.kind === ExprKindTag.AsConst ||
      kind.kind === ExprKindTag.NonNull
    ))
      break;
    const expr =
      kind.kind === ExprKindTag.As
        ? kind.expr
        : kind.kind === ExprKindTag.Satisfies
          ? kind.expr
          : kind.kind === ExprKindTag.AsConst
            ? kind.value
            : kind.kind === ExprKindTag.NonNull
              ? kind.value
              : unreachable();
    e = expr;
  }
  return e;
}

/** Position of the `=` directly before `value`. */
export function startOfEqualsBefore(c: Checker, file: FileId, value: ExprId): u32 | null {
  const text = checkerHir(c, file).text;
  const start = Math.min(startOf(c, file, value), cowDeref_U8s(text).length);
  const end = skipTriviaBack(cowDeref_U8s(text), start);
  return end > 0 && cowDeref_U8s(text)[end - 1] === ch("=") ? ((end >>> 0) - 1) >>> 0 : null;
}

/** Position of the `...` directly before `operand`. */
export function startOfDotsBefore(c: Checker, file: FileId, operand: ExprId): u32 | null {
  const text = checkerHir(c, file).text;
  const start = Math.min(startOf(c, file, operand), cowDeref_U8s(text).length);
  const end = skipTriviaBack(cowDeref_U8s(text), start);
  return endsWithText(cut(cowDeref_U8s(text), 0, end), "...") ? ((end >>> 0) - 3) >>> 0 : null;
}

/** `isLiteralExpressionOfObject` */
export function isLiteralExpressionOfObject(hir: Pinned<FileInInArena>, e: ExprId): boolean {
  const kind = hir.exprs[e].kind;
  let isLiteral: boolean;
  switch (kind.kind) {
    case ExprKindTag.Object:
    case ExprKindTag.Array:
    case ExprKindTag.Regex:
    case ExprKindTag.Class:
      isLiteral = true;
      break;
    case ExprKindTag.Fn: {
      const f = kind.value;
      isLiteral = hir.fns[f].kind === FnKind.Expr;
      break;
    }
    default:
      isLiteral = false;
  }
  return isLiteral && !isParenthesized(hir, e);
}

/** `checkReferenceExpression`: which of the two codes is reported for `e`, if it isn't a reference. */
export function invalidReferenceCode(hir: Pinned<FileInInArena>, e: ExprId, invalid: u32, optionalChain2: u32): u32 | null {
  const kind = fileInCheckedKind(hir, skipAssertions(hir, e));
  switch (kind.kind) {
    case ExprKindTag.Ident:
    case ExprKindTag.Missing:
      return null;
    case ExprKindTag.Dot:
      if (kind.chain === Chain.No) return null;
      return optionalChain2;
    case ExprKindTag.Index:
      if (kind.chain === Chain.No) return null;
      return optionalChain2;
    default:
      return invalid;
  }
}

/**
 * `a = b`, as in `checkBinaryLikeExpression`: the reference check of `checkAssignmentOperator`.
 * `checkPlainAssignmentOperator` compares the types. A pattern is handled by
 * `checkDestructuringAssignment`.
 */
function checkPlainAssignment(c: Checker, file: FileId, target: ExprId): void {
  const hir = checkerHir(c, file);
  const kind = hir.exprs[target].kind;
  if (!(kind.kind === ExprKindTag.Object || kind.kind === ExprKindTag.Array) || isParenthesized(hir, target)) {
    checkReferenceExpression(c, file, target, 2364, 2779);
  }
}

/** `checkSatisfiesExpressionWorker`, once it has `exprType`, which is `source`. */
export function checkSatisfies(
  c: Checker,
  file: FileId,
  node: ExprId,
  expr: ExprId,
  source: TypeId,
  ty: TypeNodeId,
  diagnosticOutput: Pinned<Records<Reported>> | null,
): void {
  const target = typeFromNode(c, file, ty);
  if (isAssignable(c, source, target)) return;
  checkTypeAssignableToAndOptionallyElaborate(
    c,
    source,
    target,
    spanOfToken(c, file, errorStartInsideParentheses(c, file, node)),
    [file, expr],
    false,
    1360,
    diagnosticOutput,
  );
}

/** `checkTemplateExpression` for the substitutions. */
export function checkTemplateSpans(c: Checker, file: FileId, spans: IdList<ExprId>): void {
  const range = spans.range();
  const all = checkerHir(c, file).ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const span = exprIdFrom(all[i]);
    const ty = typeOfExpr(c, file, span);
    if (maybeTypeOfKindConsideringBaseConstraint(c, ty, ES_SYMBOL_LIKE))
      error<Node>(c, file, checkerHir(c, file).child(span), 2731, [], nodeToNode);
  }
}

/** `resolveTaggedTemplateExpression`, the paths that don't reach `resolveCall`. `checkCalls` reports their errors. */
export function checkTaggedTemplate(c: Checker, file: FileId, call: CallId): void {
  const data = checkerHir(c, file).calls[call];
  const tag = typeOfExpr(c, file, data.callee);
  const apparent = apparentType(c, tag);
  const calls = listDeref<SigId>(signatures(c, apparent, false)).length;
  const constructs = listDeref<SigId>(signatures(c, apparent, true)).length;
  // `resolveUntypedCall`, `resolveErrorCall`: the template is checked like an untagged one.
  if (calls === 0 || isUntypedFunctionCall(c, tag, apparent, calls, constructs)) checkTemplateSpans(c, file, data.args);
}

/**
 * `checkInstanceOfExpression` for `e`, which is `left instanceof right`: 2358 2861, and 2359 2860 from
 * `resolveInstanceofExpression`, the only place that requests the members of the type of `right`.
 */
export function checkInstanceOfExpression(c: Checker, file: FileId, e: ExprId, left: ExprId, right: ExprId): void {
  const l = typeOfExpr(c, file, left);
  if (l === TYPE_ID_SILENT_NEVER || typeOfExpr(c, file, right) === TYPE_ID_SILENT_NEVER) return;
  if (!isAny(c, l) && isAllAssignableToPrimitives(c, l)) error<Node>(c, file, checkerHir(c, file).child(left), 2358, [], nodeToNode);
  const resolved = resolvedSignature(c, file, e);
  const resolved2 = withReturnType(c, resolved);
  reportCallResolution(c, file, e);
  const at = errorStartOf(c, file, right);
  checkTypeAssignableTo(c, resolved2.ret, TYPE_ID_BOOLEAN, [file, at, errorEnd(c, file, right)], 2861);
}

/** `hasEmptyObjectIntersection` */
export function hasEmptyObjectIntersection(c: Checker, ty: TypeId): boolean {
  for (const part of parts(c, ty)) {
    // The `{}` that remains of `unknown`, as opposed to one that's declared or that represents instances of unknown
    // shape.
    if (part === TYPE_ID_UNKNOWN_EMPTY_OBJECT) return true;
    if (data(c, part).it.kind !== TypeDataKind.Intersection) continue;
    const base = baseConstraintOf(c, part) ?? part;
    if (isEmptyAnonymousObjectType(c, base)) return true;
  }
  return false;
}

/** `expressionResultIsUnused` */
function isResultUnused(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, e: ExprId): boolean {
  for (;;) {
    const parentOfExpr = bound.parentOfExpr(e);
    if (parentOfExpr.kind === ParentKind.Stmt) {
      const s = parentOfExpr.value;
      if (stmtIdIsSome(s)) {
        const kind = hir.stmts[s].kind;
        if (kind.kind === StmtKindTag.Expr) return true;
        if (kind.kind === StmtKindTag.For) return kind.update === e;
        return false;
      }
    }
    if (parentOfExpr.kind === ParentKind.Expr) {
      const parent = parentOfExpr.value;
      const kind = hir.exprs[parent].kind;
      if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Void) return true;
      if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma) {
        if (kind.left === e) return true;
        e = parent;
      } else {
        return false;
      }
    } else {
      return false;
    }
  }
}

/** The end of `checkYieldExpression`: 7057. Nothing specifies the type `yield` evaluates to, and that type matters. */
export function checkYieldResult(c: Checker, file: FileId, e: ExprId): void {
  if (!moduleOptions(c, file).noImplicitAny) return;
  const hir = checkerHir(c, file);
  const bound = checkerBound(c, file);
  const func = containingGenerator(c, file, e);
  if (func === null) return;
  const f = hir.fns[func];
  if (returnTypeFromAnnotation(c, file, func) !== null) return;
  // `getContextualIterationType`
  const expected = declaredOrContextualReturnType(c, file, func, 0);
  if (expected !== null && !isAny(c, expected) && iterationTypes(c, expected, (f.flags & FLAGS_ASYNC) !== 0) !== null) return;
  if (isResultUnused(hir, bound, e)) return;
  // `getContextualTypeForArgumentAtIndex`: the argument of `import()` has the contextual type string.
  const parentOfExpr = bound.parentOfExpr(e);
  if (parentOfExpr.kind === ParentKind.Expr && hir.exprs[parentOfExpr.value].kind.kind === ExprKindTag.ImportCall) return;
  // `isTypeAny`
  const expected2 = contextualType(c, file, e, 0);
  if (!(expected2 !== null && hasAnyFlag(c, expected2))) {
    if (expected2 !== null) return;
  }
  errorAt(c, [file, hir.exprs[e].pos, 0], 7057, []);
}
