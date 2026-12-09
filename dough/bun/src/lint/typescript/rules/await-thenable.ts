"use on demand";
"use among threads";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { type Stmt, StmtKindTag, StmtTag, VarDecl } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx, Details } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerInsertBefore, fixerRemove } from "../../fix.ts";
import { Kind, Message, Meta, On, PRESETS_RECOMMENDED_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { type TokensToken, tokenAfter, tokensIn } from "../../tokens/index.ts";
import { getWellKnownSymbolPropertyOfType, isTypeReference, unionConstituents } from "../../types/tsutils.ts";
import type { Type } from "../../types/ty.ts";
import { getConstrainedTypeAtLocation } from "../../types/utils/index.ts";
import { isPromiseAggregatorMethod } from "../../types/utils/is-promise-aggregator-method.ts";
import { Awaitable, needsToBeAwaited } from "../../types/utils/needs-to-be-awaited.ts";
import { isTypeAnyType } from "../../types/utils/predicates.ts";
import { getForStatementHeadLoc } from "../../utils/ts-utils/head-loc.ts";
import { FixOrSuggest, getAwaitTokenRemovalRange, getFixOrSuggest } from "../../utils/ts-utils/nodes.ts";
import { isAwaitKeyword } from "../../utils/ts-utils/predicates.ts";
import {
  isStartOfArrowFunctionBodyNeedingParentheses,
  isStartOfExpressionStatementNeedingParentheses,
} from "../../utils/ts-utils/statement-start.ts";
import { ExprTag, VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow awaiting a value that is not a Thenable. */
export class AwaitThenable implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("await-thenable", Kind.Problem)
      .getHasSuggestions()
      .withPresets(PRESETS_RECOMMENDED_TYPE_CHECKED)
      .getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Await, ExprTag.Call]).withStmts([StmtTag.ForOf, StmtTag.Var]);
  }

  checkAwait(node: Expr, cx: Pinned<Cx<AwaitThenable>>): void {
    const parent = node.parent();
    const isDisposed = parent.kind === NodeKind.VarDecl && parent.value.varKind() === VarKind.AwaitUsing;
    // `checkVariableDeclaration` handles that case. Both can report at the same location, the declaration first.
    if (!isDisposed) this.checkAwaitExpression(node, cx);
  }

  checkAwaitExpression(node: Expr, cx: Pinned<Cx<AwaitThenable>>): void {
    const kind = node.kind();
    if (kind.kind !== ExprKindTag.Await) return;
    const argument = kind.value;
    if (needsToBeAwaited(argument, argument.ty()) !== Awaitable.Never) return;
    // oxlint points at the awaited expression.
    const reportSpan = cx.base.file.language.isOxlint ? argument.outerSpan() : node.span();
    const keyword = Span.new(node.span().start, (node.span().start + ("await".length >>> 0)) >>> 0);
    const labels = (labels2: Pinned<Details>): void => {
      labels2.first("This expression is not Promise-like");
      labels2.push(keyword, "");
    };
    const gone = pinned(
      cx
        .report(reportSpan, AWAIT)
        .commentsApplyAt(keyword)
        .labelsWith(labels)
        .suggestBehaviorChange(REMOVE_AWAIT, [], (fixer: File): Pinned<Vec<Pinned<Fix>>> | null => {
          const iterator = pinned(tokensIn(fixer, node));
          let awaitKeyword: TokensToken | null = null;
          for (let next = iterator.next(); next !== null; next = iterator.next()) {
            if (isAwaitKeyword(next)) {
              awaitKeyword = next;
              break;
            }
          }
          if (awaitKeyword === null) return null;
          const awaitRemovalFix = pinned(fixerRemove(fixer, getAwaitTokenRemovalRange(fixer, awaitKeyword)));
          const firstOperandToken = tokenAfter(fixer, awaitKeyword);
          if (firstOperandToken === null) return null;
          if (
            isStartOfArrowFunctionBodyNeedingParentheses(node, firstOperandToken) ||
            isStartOfExpressionStatementNeedingParentheses(node, firstOperandToken)
          )
            return vecOf<Pinned<Fix>>([
              awaitRemovalFix,
              pinned(fixerInsertBefore(fixer, argument, "(")),
              pinned(fixerInsertAfter(fixer, argument, ")")),
            ]);
          return vecOf<Pinned<Fix>>([awaitRemovalFix]);
        }),
    );
    gone.drop();
  }

  checkCall(node: Expr, cx: Pinned<Cx<AwaitThenable>>): void {
    const kind = node.kind();
    if (kind.kind !== ExprKindTag.Call) return;
    const call = kind.value;
    const argument = call.args().first(Expr);
    if (argument === null) return;
    if (!isPromiseAggregatorMethod(node)) return;
    // In tsgolint a range includes the parentheses.
    const isOxlint = cx.base.file.language.isOxlint;
    const argumentKind = argument.kind();
    if (argumentKind.kind === ExprKindTag.Array) {
      const elements = argumentKind.value;
      for (const element of elements.each(Expr)) {
        if (element.isMissing()) continue;
        if (isAlwaysNonAwaitableType(getConstrainedTypeAtLocation(element), element)) {
          const reportSpan = isOxlint ? element.outerSpan() : element.span();
          const gone = pinned(
            cx.report(reportSpan, INVALID_PROMISE_AGGREGATOR_INPUT).labelsWith(labels => {
              labels.first("This expression is not Promise-like");
              labels.push(argument.outerSpan(), "Promise aggregator input");
              labels.push(reportSpan, "");
            }),
          );
          gone.drop();
        }
      }
      return;
    }
    if (isInvalidPromiseAggregatorInput(argument, getConstrainedTypeAtLocation(argument))) {
      const reportSpan = isOxlint ? argument.outerSpan() : argument.span();
      const gone = pinned(
        cx.report(reportSpan, INVALID_PROMISE_AGGREGATOR_INPUT).labelsWith(labels => {
          labels.first("This expression is not Promise-like");
          labels.push(reportSpan, "");
        }),
      );
      gone.drop();
    }
  }

  checkForOf(node: Stmt, cx: Pinned<Cx<AwaitThenable>>): void {
    const kind = node.kind();
    if (!(kind.kind === StmtKindTag.ForOf && kind.isAwait)) return;
    const right = kind.expr;
    const ty = right.ty();
    if (isTypeAnyType(ty) || ty.isUnresolved() || somePartHasWellKnownSymbol(ty, "asyncIterator")) return;
    // The suggestion breaks the code for a sync iterable of promises, because the loop variable isn't awaited.
    // oxlint points at the iterated expression.
    const head = getForStatementHeadLoc(node);
    const gone = pinned(
      cx
        .report(cx.base.file.language.isOxlint ? right.outerSpan() : head, FOR_AWAIT_OF_NON_ASYNC_ITERABLE)
        .commentsApplyAt(head)
        .labelsWith(labels => {
          labels.first("This value is not async iterable");
          labels.push(head, "");
        })
        .suggestBehaviorChange(CONVERT_TO_ORDINARY_FOR, [], fixer => removeAwaitToken(fixer, node.span())),
    );
    gone.drop();
  }

  checkVariableDeclaration(node: Stmt, cx: Pinned<Cx<AwaitThenable>>): void {
    const kind = node.kind();
    if (kind.kind !== StmtKindTag.Var) return;
    const declarations = kind.value;
    const varDecl = declarations.first(VarDecl);
    if (varDecl === null || varDecl.varKind() !== VarKind.AwaitUsing) return;
    for (const declarator of declarations.each(VarDecl)) {
      const init = declarator.init();
      if (init === null) continue;
      const ty = init.ty();
      if (isTypeAnyType(ty) || ty.isUnresolved() || somePartHasWellKnownSymbol(ty, "asyncDispose")) {
        this.checkAwaitExpression(init, cx);
        continue;
      }
      // With several declarators, the user has to fix it by hand.
      const fixOrSuggest = declarations.getLen(VarDecl) === 1 ? FixOrSuggest.Suggest : FixOrSuggest.None;
      const gone = pinned(
        getFixOrSuggest(
          pinned(
            cx.report(init, AWAIT_USING_OF_NON_ASYNC_DISPOSABLE).labelsWith(labels => {
              labels.first("This value is not async disposable");
              labels.push(init, "");
            }),
          ),
          fixOrSuggest,
          REMOVE_AWAIT,
          fixer => removeAwaitToken(fixer, node.span()),
        ),
      );
      gone.drop();
      this.checkAwaitExpression(init, cx);
    }
  }

  static new(given: Lasting<Json[]>): AwaitThenable {
    return new AwaitThenable();
  }

  onExpr(expr: Expr, cx: Pinned<Cx<AwaitThenable>>): void {
    "use inline";
    const tag = expr.tag();
    if (tag === ExprTag.Await) {
      this.checkAwait(expr, cx);
      return;
    }
    if (tag === ExprTag.Call) this.checkCall(expr, cx);
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<AwaitThenable>>): void {
    const tag = stmt.tag();
    if (tag === StmtTag.ForOf) {
      this.checkForOf(stmt, cx);
      return;
    }
    if (tag === StmtTag.Var) this.checkVariableDeclaration(stmt, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const AWAIT: Message = Message.new("await", 'Unexpected `await` of a non-Promise (non-"Thenable") value.');

const AWAIT_USING_OF_NON_ASYNC_DISPOSABLE: Message = Message.new(
  "awaitUsingOfNonAsyncDisposable",
  "Unexpected `await using` of a value that is not async disposable.",
);

const CONVERT_TO_ORDINARY_FOR: Message = Message.new("convertToOrdinaryFor", "Convert to an ordinary `for...of` loop.");

const FOR_AWAIT_OF_NON_ASYNC_ITERABLE: Message = Message.new(
  "forAwaitOfNonAsyncIterable",
  "Unexpected `for await...of` of a value that is not async iterable.",
);

const INVALID_PROMISE_AGGREGATOR_INPUT: Message = Message.new(
  "invalidPromiseAggregatorInput",
  'Unexpected iterable of non-Promise (non-"Thenable") values passed to promise aggregator.',
);

const REMOVE_AWAIT: Message = Message.new("removeAwait", "Remove unnecessary `await`.");

/** Removes the first `await` in `node`, plus the whitespace before the next token or comment. */
function removeAwaitToken(fixer: File, node: Span): Pinned<Fix> | null {
  const iterator = pinned(tokensIn(fixer, node));
  let awaitToken: TokensToken | null = null;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (isAwaitKeyword(next)) {
      awaitToken = next;
      break;
    }
  }
  if (awaitToken === null) return null;
  return pinned(fixerRemove(fixer, getAwaitTokenRemovalRange(fixer, awaitToken)));
}

function somePartHasWellKnownSymbol(ty: Type, name: string): boolean {
  const iterator = pinned(unionConstituents(ty).iter());
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (getWellKnownSymbolPropertyOfType(next, name) !== null) {
      found = true;
      break;
    }
  }
  return found;
}

function isIterable(ty: Type): boolean {
  const iterator = pinned(unionConstituents(ty).iter());
  let found: boolean = true;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (getWellKnownSymbolPropertyOfType(next, "iterator") === null) {
      found = false;
      break;
    }
  }
  return found;
}

function isAlwaysNonAwaitableType(ty: Type, node: Expr): boolean {
  const iterator = pinned(unionConstituents(ty).iter());
  let found: boolean = true;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (needsToBeAwaited(node, next) !== Awaitable.Never) {
      found = false;
      break;
    }
  }
  return found;
}

function containsNonAwaitableType(ty: Type, node: Expr): boolean {
  const iterator = pinned(unionConstituents(ty).iter());
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (needsToBeAwaited(node, next) === Awaitable.Never) {
      found = true;
      break;
    }
  }
  return found;
}

/** True if one of upstream's `getValueTypesOfArrayLike(type)` contains a non-awaitable type. */
function hasNonAwaitableValueType(ty: Type, node: Expr): boolean {
  if (ty.isTupleType()) {
    const iterator = pinned(ty.getTypeArguments().iter());
    let found: boolean = false;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (containsNonAwaitableType(next, node)) {
        found = true;
        break;
      }
    }
    return found;
  }
  // tsgolint uses any type's number index type, and falls back to the type argument only if there isn't one.
  if (node.file.language.isOxlint) {
    const numberIndexType = ty.getNumberIndexType();
    if (numberIndexType !== null) return containsNonAwaitableType(numberIndexType, node);
  } else if (ty.isArrayLikeType()) {
    const numberIndexType = ty.getNumberIndexType();
    return numberIndexType !== null && containsNonAwaitableType(numberIndexType, node);
  }
  // `Iterable<...>`
  if (!isTypeReference(ty)) return false;
  const typeArguments = ty.getTypeArguments().first();
  return typeArguments !== null && containsNonAwaitableType(typeArguments, node);
}

function isInvalidPromiseAggregatorInput(node: Expr, ty: Type): boolean {
  // Anything that isn't an array, a tuple or an iterable is already a type error.
  if (!isIterable(ty)) return false;
  const iterator = pinned(unionConstituents(ty).iter());
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (hasNonAwaitableValueType(next, node)) {
      found = true;
      break;
    }
  }
  return found;
}
