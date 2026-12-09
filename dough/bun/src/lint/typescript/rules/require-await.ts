"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { isText } from "../../../../rust/bytes.ts";
import { holdsFor } from "../../../../rust/core.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { FnBodyKind, type Func, Param } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { nodeFromAstStmtStmt, nodeFromExprExpr, nodeFromStmtVarDecl } from "../../ast/node.ts";
import { Stmt, StmtKindTag, StmtTag, type VarDecl } from "../../ast/stmt.ts";
import { TypeKindTag } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { MISSING_AWAIT, REMOVE_ASYNC, State, markEnclosingFunction, nodeWithAsyncKeyword } from "../../eslint/rules/require-await.ts";
import { type Fix, fixerRemove, fixerReplace, fixerReplace2 } from "../../fix.ts";
import { Kind, Meta, On, PRESETS_RECOMMENDED_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { type TokensToken, tokenAfter, tokensAfter, tokensIn } from "../../tokens/index.ts";
import type { TsNode } from "../../types/node.ts";
import { getWellKnownSymbolPropertyOfType, isThenableType } from "../../types/tsutils.ts";
import type { Type } from "../../types/ty.ts";
import { isStartOfExpressionStatement_AstNodeNode } from "../../utils/ast-utils.ts";
import { getFunctionNameWithKind } from "../../utils/eslint-utils/get-function-name-with-kind.ts";
import { tsgolintFunctionHeadLoc } from "../../utils/oxlint.ts";
import { upperCaseFirst } from "../../utils/text.ts";
import { getFunctionHeadLoc } from "../../utils/ts-utils/head-loc.ts";
import { needsPrecedingSemicolon_AstNodeNode } from "../../utils/ts-utils/statement-start.ts";
import { CowKind } from "../../../model/alloc/borrow.ts";
import { EMPTY_ID_LIST, ExprTag, VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow async functions which do not return promises and have no `await` expression. */
export class RequireAwait implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("require-await", Kind.Suggestion)
      .getHasSuggestions()
      .withPresets(PRESETS_RECOMMENDED_TYPE_CHECKED)
      .getRequiresTypes()
      .withExtendsBaseRule("require-await")
      .reportsOnExit();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Await]).withStmts([StmtTag.ForOf]).varDecls().finish();
  }

  static new(given: Lasting<Json[]>): RequireAwait {
    return new RequireAwait();
  }

  start(file: File): Pinned<State> | null {
    return State.new(file, true);
  }

  onExpr(node: Expr, cx: Pinned<Cx<RequireAwait, Pinned<State>>>): void {
    "use inline";
    markEnclosingFunction(nodeFromExprExpr(node), cx);
  }

  onStmt(node: Stmt, cx: Pinned<Cx<RequireAwait, Pinned<State>>>): void {
    "use inline";
    const forOf = node.asForOf();
    if (forOf !== null && forOf[3]) markEnclosingFunction(nodeFromAstStmtStmt(node), cx);
  }

  onVarDecl(node: VarDecl, cx: Pinned<Cx<RequireAwait, Pinned<State>>>): void {
    "use inline";
    if (node.varKind() === VarKind.AwaitUsing) markEnclosingFunction(nodeFromStmtVarDecl(node), cx);
  }

  finish(cx: Pinned<Cx<RequireAwait, Pinned<State>>>): void {
    const isOxlint = cx.base.file.language.isOxlint;
    const hasAwait = pinned(cx.state.hasAwait.taken());
    const all = cx.state.candidates.taken().all();
    const hasAwaitAll = hasAwait.all();
    const count = Math.min(all.length, hasAwaitAll.length);
    for (let i = 0; i < count; i++) {
      const func = all[i];
      const hasAwait = hasAwaitAll[i];
      if (hasAwait || returnsThenable(func, isOxlint) || (func.isGenerator() && isAsyncYield(func, isOxlint))) continue;
      const name = pinned(getFunctionNameWithKind(func, false));
      const reportSpan = cx.base.file.language.isOxlint ? tsgolintFunctionHeadLoc(func) : getFunctionHeadLoc(func);
      const claims = pinned(cx.report(reportSpan, MISSING_AWAIT).claims(func));
      const caseFirst = upperCaseFirst(name.bytes());
      const buf: Pinned<Buf> = caseFirst.kind === CowKind.Borrowed ? Buf.of(caseFirst.value) : caseFirst.value;
      claims
        .data("name", buf)
        .suggestBehaviorChange(REMOVE_ASYNC, [], fixer => removeAsync(fixer, func))
        .drop();
    }
  }
}

function isThenable<U extends { locate(file: File): TsNode }>(node: U, ty: Type): boolean {
  "use inline";
  return ty.isUnresolved() || isThenableType(node, ty);
}

function isThenableExpression(node: Expr): boolean {
  return isThenable(node, node.ty());
}

/** Upstream gets the type of the `ts.ReturnStatement`'s `expression`, which includes the parentheses. */
function isThenableReturn(statement: Stmt): boolean {
  const kind = statement.kind();
  if (kind.kind === StmtKindTag.Return && kind.value !== null) {
    const argument = kind.value;
    if (isThenable(argument, argument.tsNodeWithParentheses().getTypeAtLocation())) return true;
  }
  return false;
}

/** True if `func` returns something thenable. */
function returnsThenable(func: Func, isOxlint: boolean): boolean {
  if (func.isArrow()) {
    // typescript-eslint checks every child of the arrow function that's neither a block nor an `await`, which
    // includes the parameters. tsgolint only checks the body.
    const hasThenableParameter =
      !isOxlint &&
      holdsFor(
        func
          .params()
          .some(Param, param =>
            param.default() === null && !param.isRest()
              ? isThenable(param.pat(), param.pat().ty())
              : isThenable(param, param.typeAtLocation()),
          ),
        found => found,
      );
    if (hasThenableParameter) return true;
    const body = func.body();
    if (body.kind === FnBodyKind.Expr) {
      const body2 = body.value;
      if (isThenableExpression(body2)) return true;
    }
  }
  const { file, id: at } = func;
  const [from, to]: [usize, usize] = (at < file.bound.fns.length ? file.bound.fns[at].returns : EMPTY_ID_LIST).range();
  const ids: Lasting<u32[]> = from <= to && to <= file.bound.ids.length ? subarray(file.bound.ids, from, to) : [];
  return ids.some(x => isThenableReturn(Stmt.new(file, x)));
}

function hasAsyncIterator(ty: Type): boolean {
  if (ty.isUnionOrIntersection()) {
    const iterator = pinned(ty.types().iter());
    let found: boolean = false;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (hasAsyncIterator(next)) {
        found = true;
        break;
      }
    }
    return found;
  }
  return ty.isUnresolved() || getWellKnownSymbolPropertyOfType(ty, "asyncIterator") !== null;
}

/** True if the generator `func` delegates to an async generator or yields something thenable. */
function isAsyncYield(func: Func, isOxlint: boolean): boolean {
  const { file, id: at } = func;
  const [from, to]: [usize, usize] = (at < file.bound.fns.length ? file.bound.fns[at].yields : EMPTY_ID_LIST).range();
  const ids: Lasting<u32[]> = from <= to && to <= file.bound.ids.length ? subarray(file.bound.ids, from, to) : [];
  let found: boolean = false;
  for (const id of ids) {
    const node = Expr.new(file, id);
    const nodeYield = node.asYield();
    let holds: boolean;
    if (!(nodeYield !== null && nodeYield[0] !== null)) {
      holds = false;
    } else {
      const argument = nodeYield[0];
      const star = nodeYield[1];
      const kind = argument.kind();
      matched: {
        switch (kind.kind) {
          case ExprKindTag.String:
          case ExprKindTag.Number:
          case ExprKindTag.BigInt:
          case ExprKindTag.Regex:
            // typescript-eslint skips a `Literal`, tsgolint an `ast.IsLiteralExpression`.
            holds = false;
            break matched;
          case ExprKindTag.True:
          case ExprKindTag.False:
          case ExprKindTag.Null:
            if (!isOxlint) {
              holds = false;
              break matched;
            }
            break;
          case ExprKindTag.Template: {
            const template = kind.value;
            if (isOxlint && template.getExprs().isEmpty(Expr)) {
              holds = false;
              break matched;
            }
            break;
          }
        }
        if (star) {
          holds = hasAsyncIterator(argument.ty());
          break matched;
        }
        holds = isThenableExpression(argument);
      }
    }
    if (holds) {
      found = true;
      break;
    }
  }
  return found;
}

function removeAsync(fixer: File, func: Func): Pinned<Vec<Pinned<Fix>>> | null {
  const node = nodeWithAsyncKeyword(func);
  const iterator = pinned(tokensIn(fixer, node));
  let asyncToken: TokensToken | null = null;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (isText(next.value(), "async")) {
      asyncToken = next;
      break;
    }
  }
  if (asyncToken === null) return null;
  const after = tokensAfter(fixer, asyncToken).withComments().next();
  if (after === null) return null;
  const nextToken = tokenAfter(fixer, asyncToken);
  if (nextToken === null) return null;
  // Without the `async`, the next token could continue the previous line.
  const addSemiColon =
    (nextToken.isPunctuator("[") || nextToken.isPunctuator("(")) &&
    (node.kind === NodeKind.Member || isStartOfExpressionStatement_AstNodeNode(node)) &&
    needsPrecedingSemicolon_AstNodeNode(node);
  const changes = pinned(vecOf([pinned(fixerReplace(fixer, Span.new(asyncToken.raw.start, after.raw.start), addSemiColon ? ";" : ""))]));
  // `Promise<T>` becomes `T`, and `AsyncGenerator<T>` becomes `Generator<T>`.
  const returnType = func.returnType();
  if (returnType !== null) {
    const kind = returnType.kind();
    if (kind.kind === TypeKindTag.Ref) {
      const { name, args } = kind;
      const typeName = name.asIdent();
      if (typeName !== null) {
        if (func.isGenerator()) {
          if (typeName.name.is("AsyncGenerator")) changes.push(pinned(fixerReplace2(fixer, typeName, "Generator")));
        } else if (typeName.name.is("Promise")) {
          const angles = args.angleBracketsSpan();
          if (angles !== null) {
            changes.push(pinned(fixerRemove(fixer, Span.new((angles.end - 1) >>> 0, angles.end))));
            changes.push(pinned(fixerRemove(fixer, Span.new(typeName.start, (angles.start + 1) >>> 0))));
          }
        }
      }
    }
  }
  return changes;
}
