"use on demand";
"use among threads";
import { Buf, concat, stripPrefixBytes } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, endsWithText, isAsciiAlphanumeric, isSame, isText } from "../../../rust/bytes.ts";
import { Ref, holdsFor, isSomeAnd, orderOf, unreachable } from "../../../rust/core.ts";
import { eqIgnoreAsciiCase, isSameLetter, numberFract, u32OfFloat } from "../../../rust/formatting.ts";
import { allFrom } from "../../../rust/lists.ts";
import { Vec, mappedList, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { bitOf, ch, letters, subarray } from "dough";
import { replaceOwned } from "../../bun-core/index.ts";
import { containsChar } from "../../bun-core/string/immutable.ts";
import { u32Cmp } from "../../common/answers.ts";
import { OfBooleanAndAstNodeNode, OfMaybeAstNodeNode, OfU32 as ManualsOfU32 } from "../../common/manuals.ts";
import { FnBodyKind, type Func, ImportSpec, Param } from "../ast/decl.ts";
import { type Call, Expr, ExprKindTag } from "../ast/expr.ts";
import { type Iter, type List, body, name, slice } from "../ast/index.ts";
import { type Name, OfNameName } from "../ast/name.ts";
import { nodeAncestors, nodeAsExpr, nodeAsStmt, nodeEq } from "../ast/node.ts";
import { type Pat, PatKindTag, PatProp, PatTag } from "../ast/pat.ts";
import { Stmt, StmtKindTag, StmtTag, VarDecl } from "../ast/stmt.ts";
import { type Node, NodeKind, nodeForEachChild, walkNode, walkNode2 } from "../ast/walk.ts";
import type { Report } from "../context.ts";
import { type Fix, fixerInsertBefore, fixerRemove, fixerReplace } from "../fix.ts";
import { collectSortedByKey2 } from "../index.ts";
import {
  Arguments,
  type AstKind,
  AstKindTag,
  type Ctx,
  ExpectError,
  type JestFnKind,
  JestFnKindTag,
  JestGeneralFnKind,
  KnownMemberExpressionParentKind,
  type PossibleCall,
  PossibleJestNode,
  Runner,
  astKindAncestors,
  astKindAsExpr,
  astKindAsFunction,
  astKindAsStmt,
  astKindIsMemberExpressionKind,
  astKindParent,
  astKindSpan,
  convertPattern,
  enclosingFunction,
  enclosingFunctionsOf,
  equalsJestFnKind,
  getFirstNodeName,
  getNodeName,
  getNodeNameVec,
  isInCallOrMember,
  isTypeOfJestFnCall,
  isVitest,
  isVitestImportSource,
  jestFnKindFrom,
  parseExpectJestFnCall,
  parseGeneralJestFnCall,
  possibleJestNodeOf,
  possibleJestNodes,
  scopesOf,
} from "./jest.ts";
import { EXPECT_BIT } from "./tables.ts";
import { objectBoolOr, objectGet, objectNumber, objectStrings, optionsObject } from "../options.ts";
import { getDeclarationOfVariable, getInnerExpression, staticPropertyName } from "../oxlint/ast-util.ts";
import { ImportEntry, type ImportImportName, ImportImportNameKind } from "../oxlint/import.ts";
import type { Regex } from "../regex/index.ts";
import { Message } from "../rule.ts";
import { type File, groupedExpr } from "../runner.ts";
import { DeclarationTag, Reference, type SemanticSymbol, referenceList } from "../semantic/index.ts";
import { findName, mentionsBit } from "../source.ts";
import { Span } from "../span.ts";
import { IdMap, IdSet } from "../types/id-set.ts";
import { AncestorMemo } from "../utils/ancestor-memo.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import "../../model/rustc-hash.ts";
import { HashMap, Values } from "../../model/std/collections/hash/map.ts";
import { atomIsSome } from "../../sema/atom.ts";
import { BinOp, ExprTag, FnKind } from "../../sema/hir.ts";
import { type Json, jsonAsArray } from "../../sema/json.ts";

/**
 * Returns the callee if it's a `Dot` or an `Index`, with the property's name:
 * `callExpr.callee.asMemberExpression()` and its `staticPropertyName()`.
 */
function calleeMember(callExpr: Call): [Expr, Name | null] | null {
  const callee = callExpr.callee();
  const tag = callee.tag();
  return (tag === ExprTag.Dot || tag === ExprTag.Index) && !callee.isParenthesized() ? [callee, staticPropertyName(callee)] : null;
}

/** `Promise.all(..)`, `Promise["x"](..)` */
function isMethodOfPromise(callExpr: Call): boolean {
  const member = calleeMember(callExpr);
  const it = member !== null ? member[0].object() : null;
  return it !== null && it.isIdent("Promise") && !it.isParenthesized();
}

const MATCHER_NOT_FOUND: Message = Message.new("", "Expect must have a corresponding matcher call.");

const MATCHER_NOT_CALLED: Message = Message.new("", "Matchers must be called to assert.");

const MODIFIER_UNKNOWN: Message = Message.new("", "Expect has an unknown modifier.");

const ASYNC_MUST_BE_AWAITED: Message = Message.new("", "Async assertions must be awaited.");

const PROMISES_WITH_ASYNC_ASSERTIONS_MUST_BE_AWAITED: Message = Message.new("", "Promises which return async assertions must be awaited.");

const TOO_MANY_ARGUMENTS: Message = Message.new("", "Expect takes at most {{count}} argument{{s}} ");

const NOT_ENOUGH_ARGUMENTS: Message = Message.new("", "Expect requires at least {{count}} argument{{s}} ");

const ADD_AWAIT: Message = Message.new("", "Add `await`.");

const ADD_AWAIT_AND_ASYNC: Message = Message.new("", "Add `await` and make the enclosing function `async`.");

export class ValidExpectConfig implements Value {
  constructor(
    readonly asyncMatchers: Pinned<Vec<string>>,
    readonly minArgs: u32,
    readonly maxArgs: u32,
    /** A second argument that's a string or a template is a message. With Bun, any second argument is. */
    readonly allowStringMessageArg: boolean,
    readonly alwaysAwait: boolean,
  ) {}

  static new(options: Lasting<Json[]>, allowStringMessageArg: boolean): ValidExpectConfig {
    const config = optionsObject(options, 0);
    const json = objectGet(config, "asyncMatchers");
    const jsons = json !== null ? jsonAsArray(json) : null;
    const asyncMatchers: Pinned<Vec<string>> =
      jsons !== null
        ? mappedList<string, string>(objectStrings(config, "asyncMatchers").all(), item => item)
        : vecOf<string>(["toResolve", "toReject"]);
    const key = "minArgs";
    const it = objectNumber(config, key);
    const count = it !== null && it >= 0 && numberFract(+it) === 0 ? it : null;
    const minArgs = count !== null ? (count <= (0xffffffff as number) ? u32OfFloat(count) : 1) : 1;
    const key2 = "maxArgs";
    const it2 = objectNumber(config, key2);
    const count2 = it2 !== null && it2 >= 0 && numberFract(+it2) === 0 ? it2 : null;
    return new ValidExpectConfig(
      asyncMatchers,
      minArgs,
      /* maxArgs */ count2 !== null ? (count2 <= (0xffffffff as number) ? u32OfFloat(count2) : 1) : 1,
      allowStringMessageArg,
      /* alwaysAwait */ objectBoolOr(config, "alwaysAwait", false),
    );
  }

  runOnce(ctx: Ctx): void {
    // The functions that a fix has made `async`.
    const fixedFunctionExpression = pinned(IdSet.new<Func>());
    const runner = ctx.runner;
    const it = possibleJestNodes(ctx.file, runner);
    const bytess: [Lasting<Bytes[]>, Lasting<PossibleCall[]>] = it !== null ? [it.originals.all(), it.calls.all()] : [[], []];
    const [originals, calls] = bytess;
    for (const call of calls) {
      const jestNode = PossibleJestNode.of(ctx.file, runner, originals, call);
      this.run(jestNode, fixedFunctionExpression, ctx);
    }
  }

  run(possibleJestNode: Pinned<PossibleJestNode>, fixedFunctionExpression: Pinned<IdSet<Func>>, ctx: Ctx): void {
    const node = possibleJestNode.node;
    const jestFnCall = parseExpectJestFnCall(ctx.file, possibleJestNode);
    if (jestFnCall === null) return;
    const expectError = jestFnCall.expectError;
    if (expectError !== null) {
      const whole = findTopMostMemberExpression(node) ?? node;
      // `(expect(1) as any).toBeOne()`, `const one = expect(1)`: the matcher can be called elsewhere.
      if (ctx.runner === Runner.Bun && expectError !== ExpectError.ModifierUnknown && !isDiscarded(whole)) return;
      const reportingSpan = whole.span();
      let message: Message;
      switch (expectError) {
        case ExpectError.MatcherNotFound:
          message = MATCHER_NOT_FOUND;
          break;
        case ExpectError.MatcherNotCalled:
          message = MATCHER_NOT_CALLED;
          break;
        default:
          message = MODIFIER_UNKNOWN;
          break;
      }
      ctx.withReport(reportingSpan, message).drop();
      return;
    }
    const expect = jestFnCall.head.parent;
    if (!(expect !== null && expect.tag() === ExprTag.Call)) return;
    const arguments_ = jestFnCall.expectArguments;
    if (arguments_ === null) return;
    const argumentCount = arguments_.getLen(Expr) >>> 0;
    let allowMessageArg: boolean = this.allowStringMessageArg && argumentCount === 2;
    if (allowMessageArg) {
      let holds = ctx.runner === Runner.Bun;
      if (!holds) {
        const it = arguments_.get(1, Expr);
        holds = it !== null && holdsFor(it.tag(), tag => (tag === ExprTag.String || tag === ExprTag.Template) && !it.isParenthesized());
      }
      allowMessageArg = holds;
    }
    if (argumentCount > this.maxArgs && !allowMessageArg) {
      ctx
        .withReport(expect, TOO_MANY_ARGUMENTS)
        .data<u32>("count", this.maxArgs)
        .data("s", this.maxArgs > 1 ? "s" : "")
        .drop();
      return;
    }
    // `expect().pass()`, `expect().fail()`
    const needsNoArgument =
      ctx.runner === Runner.Bun && isSomeAnd(jestFnCall.matcher(), it => it.isNameEqual("pass") || it.isNameEqual("fail"));
    if (argumentCount < this.minArgs && !needsNoArgument) {
      ctx
        .withReport(expect, NOT_ENOUGH_ARGUMENTS)
        .data<u32>("count", this.minArgs)
        .data("s", this.minArgs > 1 ? "s" : "")
        .drop();
      return;
    }
    const it = jestFnCall.matcher();
    const matcherName = it !== null ? it.getName() : null;
    if (matcherName === null) return;
    const found = jestFnCall.modifierIndices.all().some(item => {
      if (item >= jestFnCall.members.length) return false;
      return jestFnCall.members.room[item].isNameUnequal("not");
    });
    const shouldBeAwaited = found || this.asyncMatchers.all().some(x => isText(matcherName, x));
    if (!shouldBeAwaited) return;
    // Include the `then` and `catch` calls that follow.
    const targetNode = getParentIfThenable(node);
    const finalNode = findPromiseCallExpressionNode(node, targetNode);
    if (finalNode === null) return;
    const parent = astKindParent({ kind: AstKindTag.Expr, value: finalNode });
    if (isAcceptableReturnNode(parent, !this.alwaysAwait)) return;
    // `const later = expect(a).resolves.toBe(1)`, `all.push(expect(a).resolves.toBe(1))`: it can be awaited elsewhere.
    if (ctx.runner === Runner.Bun && !this.alwaysAwait && !isDiscarded(finalNode)) return;
    const message = targetNode.eq2(finalNode) ? ASYNC_MUST_BE_AWAITED : PROMISES_WITH_ASYNC_ASSERTIONS_MUST_BE_AWAITED;
    let report = pinned(ctx.withReport(finalNode, message));
    let reportLives = true;
    try {
      if (!this.alwaysAwait) {
        reportLives = false;
        const next = pinned(report.hint("Add await, or return the promise."));
        if (reportLives) report.drop();
        report = next;
        reportLives = true;
      }
      const iterator = pinned(astKindAncestors({ kind: AstKindTag.Expr, value: node }));
      let astKind: [AstKind, Func] | null = null;
      for (let it = iterator.iteratorNext(); it !== null; it = iterator.iteratorNext()) {
        const func = astKindAsFunction(it);
        if (func !== null) {
          astKind = [it, func];
          break;
        }
      }
      const result = astKind;
      if (result === null) return;
      const [functionScopeNode, func] = result;
      const needsAsync = !func.isAsync() && fixedFunctionExpression.insert(func);
      reportLives = false;
      const gone = pinned(
        report.suggest(needsAsync ? ADD_AWAIT_AND_ASYNC : ADD_AWAIT, (fixer: File): Pinned<Vec<Pinned<Fix>>> => {
          const fixes = pinned(roomy<Pinned<Fix>>(2));
          if (needsAsync) {
            // For an object's method, insert before its name.
            const astKind = astKindParent(functionScopeNode);
            let spanToInsertBefore: Span;
            done2: {
              if (astKind.kind === AstKindTag.Other && astKind.value.kind === NodeKind.Prop) {
                const property = astKind.value.value;
                if (!property.isJsxAttribute()) {
                  spanToInsertBefore = property.span();
                  break done2;
                }
              }
              if (functionScopeNode.kind === AstKindTag.Stmt) spanToInsertBefore = functionScopeNode.value.spanWithoutExport();
              else spanToInsertBefore = astKindSpan(functionScopeNode);
            }
            fixes.push(pinned(fixerInsertBefore(fixer, spanToInsertBefore, "async ")));
          }
          if (parent.kind === AstKindTag.Stmt && this.alwaysAwait && parent.value.tag() === StmtTag.Return) {
            const statement = parent.value;
            fixes.push(
              fixerReplace<Stmt, Pinned<Buf>>(fixer, statement, replaceOwned(statement.text(), letters("return"), letters("await"))),
            );
          } else {
            fixes.push(pinned(fixerInsertBefore(fixer, finalNode, "await ")));
          }
          return fixes;
        }),
      );
      gone.drop();
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }
}

/** True if `e`, or the `await` of it, is an expression statement. */
function isDiscarded(e: Expr): boolean {
  const iterator = pinned(astKindAncestors({ kind: AstKindTag.Expr, value: e }));
  let found: AstKind | null = null;
  let skips = true;
  for (let it = iterator.iteratorNext(); it !== null; it = iterator.iteratorNext()) {
    const holds =
      it.kind === AstKindTag.ParenthesizedExpression || it.kind === AstKindTag.ChainExpression
        ? true
        : it.kind === AstKindTag.Expr
          ? it.value.tag() === ExprTag.Await
          : false;
    if (skips && holds) continue;
    skips = false;
    found = it;
    break;
  }
  if (found !== null && found.kind === AstKindTag.Stmt) {
    if (found.value.tag() === StmtTag.Expr) return true;
  }
  return false;
}

/** Returns the last member of `node.a.b().c`. */
function findTopMostMemberExpression(node: Expr): Expr | null {
  let topMostMemberExpression: Expr | null = null;
  let at: AstKind = { kind: AstKindTag.Expr, value: node };
  for (;;) {
    const parent = astKindParent(at);
    if (astKindIsMemberExpressionKind(at)) topMostMemberExpression = astKindAsExpr(at);
    else if (!astKindIsMemberExpressionKind(parent)) return topMostMemberExpression;
    at = parent;
  }
}

function isAcceptableReturnNode(node: AstKind, allowReturn: boolean): boolean {
  let at = node;
  for (;;) {
    const astKind = at;
    switch (astKind.kind) {
      case AstKindTag.Stmt: {
        const statement = astKind.value;
        if (statement.tag() === StmtTag.Return) return allowReturn;
        const astKindStatement = astKind.value;
        if (astKindStatement.tag() !== StmtTag.Expr) return false;
        break;
      }
      case AstKindTag.FunctionBody:
        break;
      case AstKindTag.Expr: {
        const kind = astKind.value.kind();
        switch (kind.kind) {
          case ExprKindTag.Cond:
            break;
          case ExprKindTag.Fn: {
            const func = kind.value;
            return func.isArrow() && func.body().kind === FnBodyKind.Expr;
          }
          case ExprKindTag.Await:
            return true;
          default:
            return false;
        }
        break;
      }
      default:
        return false;
    }
    at = astKindParent(at);
  }
}

/** True if `node` is an argument of the call `parent`, and that isn't a call to a `Promise` method. */
function shouldSkipParentNode(node: AstKind, parent: AstKind): boolean {
  const parent2 = astKindAsExpr(parent);
  if (parent2 === null) return false;
  const kind = parent2.kind();
  if (kind.kind === ExprKindTag.Call) {
    const call = kind.value;
    if (isMethodOfPromise(call)) return false;
  }
  if (kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New) {
    const call = kind.value;
    return call.args().some(Expr, arg => arg.outerSpan().equals(astKindSpan(node)));
  }
  return false;
}

/**
 * Returns `node`'s parent, skipping the calls that have it as an argument, and true if it's the first element when
 * that parent is an array.
 */
function getParentWithIgnore(node: AstKind): [AstKind, boolean] {
  let at = node;
  for (;;) {
    const parent = astKindParent(at);
    if (!shouldSkipParentNode(at, parent)) {
      // `Promise.all([a, b])` is reported once.
      const expr = astKindAsExpr(parent);
      const exprKind = expr !== null ? expr.kind() : null;
      const isFirstItem =
        !(exprKind !== null && exprKind.kind === ExprKindTag.Array) ||
        exprKind.value.first(Expr)?.outerSpan().equals(astKindSpan(at)) === true;
      return [parent, isFirstItem];
    }
    at = parent;
  }
}

/** `null` means it's reported along with another node. */
function findPromiseCallExpressionNode(node: Expr, defaultNode: Expr): Expr | null {
  const [parent, isFirstArrayItem] = getParentWithIgnore({ kind: AstKindTag.Expr, value: node });
  const it = astKindAsExpr(parent);
  if (it === null) return defaultNode;
  const tag = it.tag();
  const expr = tag === ExprTag.Call || tag === ExprTag.Array ? it : null;
  if (expr === null) return defaultNode;
  let promiseCall = expr;
  if (promiseCall.tag() === ExprTag.Array) {
    const grandparent = astKindAsExpr(getParentWithIgnore(parent)[0]);
    if (grandparent !== null && grandparent.tag() === ExprTag.Call) promiseCall = grandparent;
  }
  const callExpr = promiseCall.asCall();
  if (callExpr !== null && isMethodOfPromise(callExpr)) return isFirstArrayItem ? promiseCall : null;
  return defaultNode;
}

function getParentIfThenable(node: Expr): Expr {
  let at = node;
  for (;;) {
    const grandparent = astKindAsExpr(astKindParent(astKindParent({ kind: AstKindTag.Expr, value: at })));
    if (grandparent === null) break;
    const callExpr = grandparent.asCall();
    if (callExpr === null) break;
    const member = calleeMember(callExpr);
    if (!(member !== null && member[1] !== null)) break;
    const name = member[1];
    if (!name.isAny(["then", "catch"])) break;
    at = grandparent;
  }
  return at;
}

const EXPECT_IN_UNHANDLED_PROMISE: Message = Message.new("", "Expect in a promise chain must be awaited or returned");

const EXPECT_IN_PROMISE_AFTER_RETURN: Message = Message.new("", "Expect in a promise chain is unreachable after a `return` statement");

export function validExpectInPromiseRun(possibleJestNode: Pinned<PossibleJestNode>, ctx: Ctx): void {
  const call = possibleJestNode.node.asCall();
  const callback = call !== null ? Arguments.of(call.args(), ctx.runner).callback : null;
  if (callback === null) return;
  const parsedJestFn = parseGeneralJestFnCall(ctx.file, possibleJestNode);
  if (parsedJestFn === null) return;
  if (!equalsJestFnKind(parsedJestFn.kind, { kind: JestFnKindTag.General, value: JestGeneralFnKind.Test })) return;
  // Only a function with a block body and no parameters is checked, because `done` is another way to wait. A rest
  // parameter doesn't count.
  const it = callback.asFn();
  const func = it !== null ? (!callback.isParenthesized() && it.params().every(Param, param => !!param.isRest()) ? it : null) : null;
  const statements = func !== null ? func.bodyStatements() : null;
  if (statements === null) return;
  const pendingPromises = pinned(HashMap.default2<Name, Span, typeof OfNameName>(OfNameName));
  let returnFound: boolean = false;
  const ref = new Ref<boolean>(returnFound);
  processStatements(statements, pendingPromises, ref, ctx);
  returnFound = ref.value;
  const list = pinned(
    collectSortedByKey2(pinned(new Values<Name, Span, Span>(pendingPromises.iter<Span, Span>())), (it: Span): u32 => it.start, u32Cmp),
  );
  for (const span of list.all()) ctx.withReport(span, EXPECT_IN_UNHANDLED_PROMISE).drop();
}

function processStatements(
  statements: List<Stmt>,
  pendingPromises: Pinned<HashMap<Name, Span, typeof OfNameName>>,
  returnFound: Ref<boolean>,
  ctx: Ctx,
): void {
  for (const statement of statements.each(Stmt)) {
    if (returnFound.value) {
      if (pinned(PromiseExpectScanner.scan({ kind: NodeKind.Stmt, value: statement })).foundExpectInPromise) {
        ctx.withReport(statement, EXPECT_IN_PROMISE_AFTER_RETURN).drop();
      }
      continue;
    }
    // A block is scanned statement by statement.
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.Block) {
      const body = kind.value;
      processStatements(body, pendingPromises, returnFound, ctx);
      continue;
    }
    const scanner = pinned(PromiseExpectScanner.scan({ kind: NodeKind.Stmt, value: statement }));
    const statementKind = statement.kind();
    let assignment: [Expr, Expr] | null;
    if (statementKind.kind === StmtKindTag.Expr && !statementKind.value.isParenthesized()) {
      const kind = statementKind.value.kind();
      if (kind.kind === ExprKindTag.Assign) assignment = [kind.target, kind.value];
      else assignment = null;
    } else {
      assignment = null;
    }
    // An assignment can make a promise unreachable, or continue its chain.
    if (assignment === null) {
      for (const name of scanner.resolvedNames.all()) {
        const i = pendingPromises.find(name);
        if (i !== null) pendingPromises.rows.removeVec(i);
      }
    }
    if (assignment !== null) {
      const [target, expr] = assignment;
      const name = getIdentifierName(target);
      if (name !== null) {
        if (!expressionContainsIdentifier(expr, name)) {
          const i = pendingPromises.find(name);
          const oldSpan = i !== null ? pendingPromises.rows.removeVec(i) : null;
          if (oldSpan !== null) ctx.withReport(oldSpan, EXPECT_IN_UNHANDLED_PROMISE).drop();
        }
        if (scanner.foundExpectInPromise) pendingPromises.insert(name, statement.span());
      } else if (name === null && scanner.foundExpectInPromise) {
        ctx.withReport(statement, EXPECT_IN_UNHANDLED_PROMISE).drop();
      }
      continue;
    }
    const kind2 = statement.kind();
    switch (kind2.kind) {
      case StmtKindTag.Var: {
        const declarations = kind2.value;
        if (scanner.foundExpectInPromise) {
          for (const declarator of declarations.each(VarDecl)) {
            const init = declarator.init();
            const name = declarator.pat().asIdent();
            if (
              init !== null &&
              name !== null &&
              pinned(PromiseExpectScanner.scan({ kind: NodeKind.Expr, value: init })).foundExpectInPromise
            )
              pendingPromises.insert(name, declarator.span());
          }
          break;
        }
        break;
      }
      case StmtKindTag.Expr: {
        const e = kind2.value;
        // A chain nested deep in another expression can't be tracked.
        if (scanner.foundExpectInPromise && !e.isParenthesized() && !e.isChainRoot()) {
          const callExpr = e.asCall();
          if (callExpr !== null && isPromiseCallExpression(callExpr)) ctx.withReport(statement, EXPECT_IN_UNHANDLED_PROMISE).drop();
        }
        break;
      }
      case StmtKindTag.Return: {
        const argument = kind2.value;
        const name = argument !== null ? identNameOf(argument) : null;
        if (name !== null) {
          const i = pendingPromises.find(name);
          if (i !== null) pendingPromises.rows.removeVec(i);
        }
        returnFound.value = true;
        break;
      }
    }
  }
}

function identNameOf(expr: Expr): Name | null {
  const ident = expr.asIdent();
  return ident !== null && !expr.isParenthesized() ? ident : null;
}

/** `SimpleAssignmentTarget::getIdentifierName`: the `a` of `a = ..`, the `b` of `a.b = ..`. */
function getIdentifierName(target: Expr): Name | null {
  return target.asIdent() ?? staticPropertyName(target);
}

function expressionContainsIdentifier(expr: Expr, name: Name): boolean {
  "use inline";
  const finder = pinned(new IdentifierFinder(name, false));
  walkNode2({ kind: NodeKind.Expr, value: expr }, finder);
  return finder.found;
}

class IdentifierFinder implements Value {
  constructor(
    readonly name: Name,
    public found: boolean,
  ) {}

  enter(this: Pinned<IdentifierFinder>, node: Node): void {
    const x = node.kind === NodeKind.Expr && node.value.asIdent()?.eq2(this.name) === true;
    this.found ||= x;
  }
}

/** `.then(..)`, `.catch(..)`, `.finally(..)` */
function isPromiseCallExpression(callExpr: Call): boolean {
  const member = calleeMember(callExpr);
  if (member !== null && member[1] !== null) {
    const name = member[1];
    if (name.isAny(["then", "catch", "finally"])) return true;
  }
  return false;
}

/** Returns the first argument of the `expect(..)` that the chain `callExpr` starts with. */
function findExpectArg(callExpr: Expr): Expr | null {
  let at = callExpr;
  for (;;) {
    if (at.isParenthesized()) return null;
    const kind = at.kind();
    switch (kind.kind) {
      case ExprKindTag.Call: {
        const call = kind.value;
        if (call.callee().isIdent("expect") && !call.callee().isParenthesized()) {
          const args = call.args().first(Expr);
          return args !== null && args.tag() !== ExprTag.Spread ? args : null;
        }
        at = kind.value.callee();
        break;
      }
      case ExprKindTag.Dot:
        at = kind.obj;
        break;
      case ExprKindTag.Index:
        at = kind.obj;
        break;
      default:
        return null;
    }
  }
}

class PromiseExpectScanner implements Value {
  constructor(
    /** True while in a callback of a promise chain. */
    public inPromiseChain: boolean,
    public inAwait: boolean,
    /** True if there's an `expect()` in a callback of a promise chain that isn't awaited. */
    public foundExpectInPromise: boolean,
    /** The names that are awaited, or expected to resolve. */
    readonly resolvedNames: Inline<Pinned<Vec<Name>>>,
    /** The value of `inPromiseChain` or `inAwait` before entering each of these expressions. */
    readonly saved: Inline<Pinned<Vec<[Expr, boolean]>>>,
    /** Nothing inside this expression is visited. */
    public skipped: Expr | null,
  ) {}

  moved(): PromiseExpectScanner {
    return new PromiseExpectScanner(
      this.inPromiseChain,
      this.inAwait,
      this.foundExpectInPromise,
      this.resolvedNames.moved(),
      this.saved.moved(),
      this.skipped,
    );
  }

  static default(): PromiseExpectScanner {
    "use inline";
    return new PromiseExpectScanner(
      /* inPromiseChain */ false,
      /* inAwait */ false,
      /* foundExpectInPromise */ false,
      /* resolvedNames */ new Vec<Name>(64),
      /* saved */ new Vec<[Expr, boolean]>(),
      /* skipped */ null,
    );
  }

  static scan(node: Node): PromiseExpectScanner {
    "use inline";
    const scanner = pinned(PromiseExpectScanner.default());
    walkNode(node, scanner);
    return scanner.moved();
  }

  resolveIdent(this: Pinned<PromiseExpectScanner>, expr: Expr): void {
    "use inline";
    const identName = identNameOf(expr);
    if (identName !== null) this.resolvedNames.push(identName);
  }

  /** `Promise.all([a, b])`, `Promise.resolve(a)` */
  collectResolvedFromPromiseWrapper(this: Pinned<PromiseExpectScanner>, callExpr: Call): void {
    if (!isMethodOfPromise(callExpr)) return;
    const args = callExpr.args().first(Expr);
    const firstArg = args !== null && args.tag() !== ExprTag.Spread ? args : null;
    const member = calleeMember(callExpr);
    if (!(member !== null && member[1] !== null && firstArg !== null)) return;
    const name = member[1];
    if (name.isAny(["resolve", "reject"])) {
      this.resolveIdent(firstArg);
      return;
    }
    if (name.isAny(["all", "allSettled", "race", "any"]) && !firstArg.isParenthesized()) {
      const kind = firstArg.kind();
      if (kind.kind === ExprKindTag.Array) {
        const elements = kind.value;
        for (const it of elements.each(Expr)) this.resolveIdent(it);
      }
    }
  }

  visitCallExpression(this: Pinned<PromiseExpectScanner>, e: Expr, callExpr: Call): void {
    const calleeName = pinned(getNodeNameVec(callExpr.callee()));
    const isExpectNode = calleeName.length > 0 && isText(calleeName.room[0], "expect");
    if (isExpectNode && calleeName.all().some(x => isText(x, "resolves") || isText(x, "rejects"))) {
      const expr = findExpectArg(e);
      if (expr !== null) this.resolveIdent(expr);
    }
    this.collectResolvedFromPromiseWrapper(callExpr);
    if (isPromiseCallExpression(callExpr)) {
      this.saved.push([e, this.inPromiseChain]);
      this.inPromiseChain = !this.inAwait;
      return;
    }
    if (this.inPromiseChain && isExpectNode) {
      this.foundExpectInPromise = true;
      this.skipped = e;
    }
  }

  enter(this: Pinned<PromiseExpectScanner>, node: Node): void {
    if (node.kind !== NodeKind.Expr) return;
    const e = node.value;
    if (this.skipped !== null) return;
    // Only the first two arguments of `.then(..)` count.
    if (this.saved.length > 0) {
      const promiseCall = this.saved.room[this.saved.length - 1][0];
      const call = promiseCall.asCall();
      const third = call !== null ? call.args().get(2, Expr) : null;
      if (third !== null && e.span().start >= third.span().start && nodeEq(e.parent(), { kind: NodeKind.Expr, value: promiseCall })) {
        this.skipped = e;
        return;
      }
    }
    const kind = e.kind();
    if (kind.kind === ExprKindTag.Call) {
      const callExpr = kind.value;
      this.visitCallExpression(e, callExpr);
      return;
    }
    if (kind.kind === ExprKindTag.Await) {
      const argument = kind.value;
      this.resolveIdent(argument);
      this.saved.push([e, this.inAwait]);
      this.inAwait = true;
    }
  }

  exit(this: Pinned<PromiseExpectScanner>, node: Node): void {
    if (node.kind !== NodeKind.Expr) return;
    const e = node.value;
    if (this.skipped !== null) {
      const skipped: Expr | null = this.skipped;
      this.skipped = skipped !== null && !skipped.eq2(e) ? skipped : null;
      return;
    }
    const expr = this.saved.length > 0 && this.saved.room[this.saved.length - 1][0].eq2(e) ? (() => this.saved.pop())() : null;
    if (expr !== null) {
      const before = expr[1];
      if (e.tag() === ExprTag.Await) {
        this.inAwait = before;
        return;
      }
      this.inPromiseChain = before;
    }
  }
}

const EXPECT_EXPECT: Message = Message.new("", "Test has no assertions");

const enum AssertFunctionMatcherKind {
  Exact,
  Pattern,
}
type AssertFunctionMatcher =
  | { readonly kind: AssertFunctionMatcherKind.Exact; readonly value: string }
  | { readonly kind: AssertFunctionMatcherKind.Pattern; readonly value: Pinned<Regex> };

/** Returns `null` for an invalid pattern. */
function newAssertFunctionMatcher(name: string, runner: Runner): AssertFunctionMatcher | null {
  const x = allFrom(0, name.length, i => {
    const byte = name.charCodeAt(i);
    return isAsciiAlphanumeric(byte) || byte === 95 || byte === 46;
  });
  if (x) return { kind: AssertFunctionMatcherKind.Exact, value: name };
  const pattern = convertPattern(name, runner);
  return pattern !== null ? { kind: AssertFunctionMatcherKind.Pattern, value: pattern } : null;
}

/**
 * `names` are the names in a chain, which are compared joined with dots. The chain can continue after the
 * expected name.
 */
function assertFunctionMatcherIsMatch(self: AssertFunctionMatcher, names: Lasting<Bytes[]>): boolean {
  switch (self.kind) {
    case AssertFunctionMatcherKind.Pattern: {
      const pattern = self.value;
      const all = pinned(new Buf());
      let isFirst = true;
      for (const name of names) {
        if (!isFirst) all.push(ch("."));
        isFirst = false;
        all.add(name);
      }
      return pattern.test(all.bytes());
    }
    case AssertFunctionMatcherKind.Exact: {
      const expected = self.value;
      if (names.length <= 1) {
        const name = names.length > 0 ? names[0] : NOTHING;
        const at = expected.length;
        return (
          (at >= name.length || (at < name.length && name[at] === 46)) &&
          expected.length <= name.length &&
          eqIgnoreAsciiCase(cut(name, 0, expected.length), bytesNear(expected))
        );
      }
      const expected2 = self.value;
      const all = pinned(new Buf());
      for (let part = 0; part < names.length; part++) {
        const dot: u8 | null = part > 0 ? ch(".") : null;
        const all2: Lasting<u8[]> = dot !== null ? [dot] : [];
        const name = names[part];
        for (const item of all2) all.push(item);
        for (const item of name) all.push(item);
      }
      let name = all.bytes();
      let found: boolean = true;
      for (let i = 0; i < expected2.length; i++) {
        const it = expected2.charCodeAt(i);
        const left = name;
        if (left.length > 0) name = cut(left, 1);
        if (!(left.length > 0 && isSameLetter(left[0], it))) {
          found = false;
          break;
        }
      }
      if (!found) return false;
      const left = name;
      if (left.length > 0) name = cut(left, 1);
      return left.length === 0 || (left.length > 0 && left[0] === 46);
    }
  }
  unreachable();
}

/** True if every one of `matchers` needs the chain to have a name, and only depends on the chain's first name. */
function matchFirstNameOnly(matchers: Lasting<AssertFunctionMatcher[]>): boolean {
  return matchers.every(
    item => item.kind === AssertFunctionMatcherKind.Exact && item.value !== "" && !containsChar(bytesNear(item.value), ch(".")),
  );
}

export class ExpectExpectConfig implements Value {
  constructor(
    /** For Jest, or for Bun. */
    readonly assertFunctionMatchersJest: Pinned<Vec<AssertFunctionMatcher>>,
    readonly assertFunctionMatchersVitest: Pinned<Vec<AssertFunctionMatcher>>,
    readonly additionalTestBlockFunctions: Pinned<Vec<string>>,
  ) {}

  static new(options: Lasting<Json[]>, runner: Runner): ExpectExpectConfig {
    const config = optionsObject(options, 0);
    const json = objectGet(config, "assertFunctionNames");
    const jsons = json !== null ? jsonAsArray(json) : null;
    const configured: Pinned<Vec<string>> | null = jsons !== null ? objectStrings(config, "assertFunctionNames") : null;
    const all: Lasting<string[]> = runner === Runner.Bun ? ["expect", "expectTypeOf"] : ["expect"];
    const all2: Lasting<string[]> = configured !== null ? configured.all() : all;
    const assertFunctionMatchersJest = pinned(new Vec<AssertFunctionMatcher>());
    for (const item of all2) {
      const assertFunctionMatcher = newAssertFunctionMatcher(item, runner);
      if (assertFunctionMatcher === null) continue;
      assertFunctionMatchersJest.push(assertFunctionMatcher);
    }
    const all3: Lasting<string[]> = ["expect", "expectTypeOf", "assert", "assertType"];
    const all4: Lasting<string[]> = configured !== null ? configured.all() : all3;
    const assertFunctionMatchersVitest = pinned(new Vec<AssertFunctionMatcher>());
    for (const item of all4) {
      const assertFunctionMatcher = newAssertFunctionMatcher(item, runner);
      if (assertFunctionMatcher === null) continue;
      assertFunctionMatchersVitest.push(assertFunctionMatcher);
    }
    return new ExpectExpectConfig(
      assertFunctionMatchersJest,
      assertFunctionMatchersVitest,
      mappedList<string, string>(objectStrings(config, "additionalTestBlockFunctions").all(), item => item),
    );
  }

  /** The `jest` rule goes by the file's imports. */
  runOnce(ctx: Ctx): void {
    const useVitestAssertions = ctx.runner === Runner.Vitest || isVitest(ctx.file, ctx.runner);
    const visitor = pinned(
      AssertionVisitor.new(useVitestAssertions ? this.assertFunctionMatchersVitest.all() : this.assertFunctionMatchersJest.all()),
    );
    const runner = ctx.runner;
    const it = possibleJestNodes(ctx.file, runner);
    const bytess: [Lasting<Bytes[]>, Lasting<PossibleCall[]>] = it !== null ? [it.originals.all(), it.calls.all()] : [[], []];
    const [originals, calls] = bytess;
    const file = ctx.file;
    const runner2 = ctx.runner;
    const all = file.exprsOf(ExprTag.Call);
    for (const call of calls) {
      const possibleJestNode = PossibleJestNode.of(ctx.file, runner, originals, call);
      this.run(possibleJestNode, ctx, useVitestAssertions, visitor);
    }
    until: {
      for (const item of all) {
        const it = groupedExpr(file, item);
        if (!(runner2 === Runner.Bun && this.additionalTestBlockFunctions.length !== 0)) break until;
        const expr = it.callee();
        const buf: Pinned<Buf> | null = expr !== null ? getNodeName(expr) : null;
        const name = buf ?? pinned(new Buf());
        if (!(
          this.additionalTestBlockFunctions.all().some(x => isText(name.bytes(), x)) &&
          !isInCallOrMember(it) &&
          possibleJestNodeOf(file, runner2, it) === null
        ))
          continue;
        const possibleJestNode = PossibleJestNode.new(it, runner2);
        this.run(possibleJestNode, ctx, useVitestAssertions, visitor);
      }
    }
  }

  run(possibleJestNode: Pinned<PossibleJestNode>, ctx: Ctx, useVitestAssertions: boolean, visitor: Pinned<AssertionVisitor>): void {
    const callExpr = possibleJestNode.node.asCall();
    if (callExpr === null) return;
    const callee = callExpr.callee();
    const test: JestFnKind = { kind: JestFnKindTag.General, value: JestGeneralFnKind.Test };
    if (!isTypeOfJestFnCall(ctx.file, possibleJestNode, [test])) {
      if (this.additionalTestBlockFunctions.length === 0) return;
      const name = pinned(getNodeName(callee));
      if (!this.additionalTestBlockFunctions.all().some(x => isText(name.bytes(), x))) return;
    }
    const member = calleeMember(callExpr);
    if (member !== null) {
      const propertyName = member[1];
      if (
        propertyName === null ||
        propertyName.is("todo") ||
        (propertyName.is("skip") && (useVitestAssertions || ctx.runner === Runner.Bun))
      )
        return;
    }
    // `test.todoIf(a)("b")`
    if (ctx.runner === Runner.Bun && Arguments.of(callExpr.args(), ctx.runner).callback === null) return;
    const all = pinned(new Vec<Task>());
    for (const arg of callExpr.args().each(Expr)) all.push({ kind: TaskKind.Check, value: arg });
    if (!visitor.findsAssertion(ctx.file, all.all())) ctx.withReport(callee, EXPECT_EXPECT).drop();
  }
}

const enum TaskKind {
  /** `checkExpression`: enters a function expression, and the function that an identifier names. */
  Check,
  /** Visits the node like oxlint's visitor. */
  Visit,
  /** `visitFunctionBody` */
  Body,
  /** Everything reachable from the last entry of `open` has been visited. */
  Close,
}
type Task =
  | { readonly kind: TaskKind.Check; readonly value: Expr }
  | { readonly kind: TaskKind.Visit; readonly value: Node }
  | { readonly kind: TaskKind.Body; readonly value: Func }
  | { readonly kind: TaskKind.Close };

/**
 * oxlint's visitor stops at the first assertion. Which one that is doesn't matter, so neither does the visiting
 * order. Here the nodes to visit wait in a work list.
 *
 * One visitor is shared by all the tests in a file, because tests can be nested and many tests call the same
 * functions. It caches for each node whether an assertion is reachable from it, and never visits a node twice.
 * Functions can call each other, so a node is only known to reach no assertion once everything that leads back to
 * a still-open node has been visited. That's how a graph's strongly connected components are found.
 */
class AssertionVisitor implements Value {
  constructor(
    readonly assertFunctionMatchers: Lasting<AssertFunctionMatcher[]>,
    /** The result of `matchFirstNameOnly`. */
    readonly firstNameOnly: boolean,
    /** True if the file has any assertion at all. Computed on first use. */
    public hasAssertion: boolean | null,
    readonly pending: Inline<Pinned<Vec<Task>>>,
    /** True if an assertion is reachable from the node. */
    readonly results: Inline<Pinned<HashMap<[boolean, Node], boolean, typeof OfBooleanAndAstNodeNode>>>,
    /** The nodes whose result isn't known yet, in the order they were first reached. */
    readonly unknown_: Inline<Pinned<Vec<[boolean, Node]>>>,
    /** Each node's index in `unknown`. */
    readonly positions: Inline<Pinned<HashMap<[boolean, Node], u32, typeof OfBooleanAndAstNodeNode>>>,
    /**
     * The nodes being visited, each reached from the previous one: its position, and the lowest position it leads
     * back to.
     */
    readonly open: Inline<Pinned<Vec<[u32, u32]>>>,
  ) {}

  static new(assertFunctionMatchers: Lasting<AssertFunctionMatcher[]>): AssertionVisitor {
    "use inline";
    return new AssertionVisitor(
      assertFunctionMatchers,
      matchFirstNameOnly(assertFunctionMatchers),
      /* hasAssertion */ null,
      /* pending */ new Vec<Task>(),
      /* results */ HashMap.default2(OfBooleanAndAstNodeNode),
      /* unknown_ */ new Vec<[boolean, Node]>(),
      /* positions */ HashMap.default2(OfBooleanAndAstNodeNode),
      /* open */ new Vec<[u32, u32]>(),
    );
  }

  findsAssertion(this: Pinned<AssertionVisitor>, file: File, tasks: Lasting<Task[]>): boolean {
    if (this.hasAssertion === null) {
      const mayHaveName = !this.firstNameOnly || this.mayHaveAssertion(file);
      let left = mappedList<u32, Expr>(file.exprsOf(ExprTag.Call), item => groupedExpr(file, item)).all();
      let hasAssertion = mayHaveName;
      if (hasAssertion) {
        let found: boolean = false;
        for (;;) {
          const left2 = left;
          if (left2.length === 0) break;
          left = subarray(left2, 1);
          const call = left2[0].asCall();
          if (call === null) continue;
          if (this.isAssertion(call)) {
            found = true;
            break;
          }
        }
        hasAssertion = found;
      }
      this.hasAssertion = hasAssertion;
    }
    if (this.hasAssertion === false) return false;
    this.pending.add(tasks);
    let isFound: boolean = false;
    while (!isFound) {
      if (this.pending.length === 0) break;
      const task = this.pending.pop();
      let holds: boolean;
      switch (task.kind) {
        case TaskKind.Check:
          holds = this.checkExpression(task.value);
          break;
        case TaskKind.Visit: {
          const node = task.value;
          holds = this.visit(node);
          break;
        }
        case TaskKind.Body: {
          const func = task.value;
          holds = this.visitFunctionBody(func);
          break;
        }
        case TaskKind.Close:
          this.close();
          holds = false;
          break;
      }
      isFound = holds;
    }
    // Each of these is open or leads back to an open one, and the open ones lead to the assertion.
    for (const item of this.unknown_.drainFrom(0)) this.results.insert(item, isFound);
    this.pending.length = 0;
    this.positions.clear();
    this.open.length = 0;
    return isFound;
  }

  /** Fast check for when only a chain's first name counts. That name has to be among the file's names. */
  mayHaveAssertion(this: Pinned<AssertionVisitor>, file: File): boolean {
    const all = this.assertFunctionMatchers;
    let best: usize | null = null;
    let top: usize | null = null;
    for (const item of all) {
      const x = item.kind === AssertFunctionMatcherKind.Exact ? item.value : null;
      if (x === null) continue;
      const item2 = x.length;
      if (top === null || orderOf(item2, top) < 0) {
        best = item2;
        top = item2;
      }
    }
    const shortest = best ?? 0;
    // Nearly every file with an assertion spells the name exactly like this. Otherwise it's in a different
    // case, or before a dot in a string.
    const found = this.assertFunctionMatchers.some(item => {
      const text = item.kind === AssertFunctionMatcherKind.Exact ? item.value : null;
      if (text === null) return false;
      return findName(file, text) !== null;
    });
    if (found) return true;
    const texts = file.texts;
    if (!!(file.hir.mentioned.length !== 0 && texts.spanOf(0) !== null)) {
      let holds: boolean = false;
      for (let atomAtom = 0; ; atomAtom++) {
        if (texts.spanOf(atomAtom) === null) break;
        if (!atomIsSome(atomAtom)) continue;
        const it = name(file, atomAtom);
        if (it.len() < shortest) continue;
        const text = it.bytes();
        const found = this.assertFunctionMatchers.some(item => {
          const x = item.kind === AssertFunctionMatcherKind.Exact ? item.value : null;
          if (x === null) return false;
          const at = x.length;
          return at >= text.length || (at < text.length && text[at] === 46);
        });
        if (found && this.isMatch([text])) {
          holds = true;
          break;
        }
      }
      return holds;
    }
    return true;
  }

  isMatch(this: Pinned<AssertionVisitor>, names: Lasting<Bytes[]>): boolean {
    return this.assertFunctionMatchers.some(x => assertFunctionMatcherIsMatch(x, names));
  }

  isAssertion(this: Pinned<AssertionVisitor>, callExpr: Call): boolean {
    if (this.firstNameOnly) {
      const firstNodeName = getFirstNodeName(callExpr.callee());
      const bytes = firstNodeName !== null ? firstNodeName.bytes() : null;
      return this.isMatch(bytes !== null ? [bytes] : []);
    }
    return this.isMatch(getNodeNameVec(callExpr.callee()).all());
  }

  /**
   * Returns whether an assertion is reachable from `visitKey`, if that's known. `null` means the caller has to
   * visit it now.
   */
  enter(this: Pinned<AssertionVisitor>, visitKey: [boolean, Node]): boolean | null {
    const x = this.results.lookUp(visitKey);
    if (x !== undefined) return x;
    const x2 = this.positions.lookUp(visitKey);
    if (x2 !== undefined) {
      const position = x2;
      const last = this.open.length - 1;
      if (this.open.length > 0) this.open.room[last] = [this.open.room[last][0], Math.min(position, this.open.room[last][1])];
      return false;
    }
    const position = this.unknown_.length;
    this.unknown_.push(visitKey);
    this.positions.insert(visitKey, position);
    this.open.push([position, position]);
    this.pending.push({ kind: TaskKind.Close });
    return null;
  }

  close(this: Pinned<AssertionVisitor>): void {
    if (this.open.length === 0) return;
    const x = this.open.pop();
    const [position, least] = x;
    if (least < position) {
      const last = this.open.length - 1;
      if (this.open.length > 0) this.open.room[last] = [this.open.room[last][0], Math.min(least, this.open.room[last][1])];
      return;
    }
    // Nothing after it leads further back than to it, so none of them reaches an assertion.
    for (const visitKey of this.unknown_.drainFrom(Math.min(position, this.unknown_.length))) {
      const x = this.positions.find(visitKey);
      if (x !== null) this.positions.rows.removeVec(x);
      this.results.insert(visitKey, false);
    }
  }

  visitChildren(this: Pinned<AssertionVisitor>, node: Node): void {
    nodeForEachChild(node, child => {
      // These are half of all nodes, and they have nothing to visit.
      let isLeaf: boolean;
      if (child.kind === NodeKind.Expr) {
        switch (child.value.tag()) {
          case ExprTag.Ident:
          case ExprTag.String:
          case ExprTag.Number:
          case ExprTag.True:
          case ExprTag.False:
          case ExprTag.Null:
          case ExprTag.This:
            isLeaf = true;
            break;
          default:
            isLeaf = false;
        }
      } else if (child.kind === NodeKind.Param || child.kind === NodeKind.Type || child.kind === NodeKind.TypeParam) {
        isLeaf = true;
      } else {
        isLeaf = false;
      }
      if (!isLeaf) {
        this.pending.push({ kind: TaskKind.Visit, value: child });
        return;
      }
    });
  }

  /**
   * True if checking `e`, which is also visited, reaches more than visiting it does. A call and an arrow
   * function are entered either way.
   */
  static needsSeparateCheck(e: Expr): boolean {
    const tag = e.tag();
    if (tag === ExprTag.Fn) {
      const fn = e.asFn();
      return fn !== null && !fn.isArrow();
    }
    const exprTag = tag as ExprTag;
    if (exprTag === ExprTag.Ident || exprTag === ExprTag.Await || exprTag === ExprTag.Array) return true;
    return false;
  }

  visitFunctionBody(this: Pinned<AssertionVisitor>, func: Func): boolean {
    const result = this.enter([false, { kind: NodeKind.Func, value: func }]);
    if (result !== null) return result;
    const body = func.body();
    switch (body.kind) {
      case FnBodyKind.Block: {
        const statements = body.value;
        for (const statement of statements.each(Stmt)) {
          this.pending.push({ kind: TaskKind.Visit, value: { kind: NodeKind.Stmt, value: statement } });
        }
        break;
      }
      case FnBodyKind.Expr: {
        const e = body.value;
        this.pending.push({ kind: TaskKind.Visit, value: { kind: NodeKind.Expr, value: e } });
        break;
      }
      case FnBodyKind.None:
        break;
    }
    return false;
  }

  checkExpression(this: Pinned<AssertionVisitor>, e: Expr): boolean {
    if (e.isParenthesized() || e.isChainRoot()) return false;
    const kind = e.kind();
    let function_: Func | null;
    switch (kind.kind) {
      case ExprKindTag.Fn:
        function_ = kind.value;
        break;
      case ExprKindTag.Ident: {
        const declarationOfVariable = getDeclarationOfVariable(e);
        if (declarationOfVariable !== null && declarationOfVariable.kind === DeclarationTag.Fn) function_ = declarationOfVariable.value;
        else return false;
        break;
      }
      case ExprKindTag.Call:
      case ExprKindTag.Await:
      case ExprKindTag.Array:
        function_ = null;
        break;
      default:
        return false;
    }
    const result = this.enter([true, { kind: NodeKind.Expr, value: e }]);
    if (result !== null) return result;
    if (function_ !== null) this.pending.push({ kind: TaskKind.Body, value: function_ });
    const kind2 = e.kind();
    switch (kind2.kind) {
      case ExprKindTag.Call:
        this.pending.push({ kind: TaskKind.Visit, value: { kind: NodeKind.Expr, value: e } });
        break;
      case ExprKindTag.Await: {
        const argument = kind2.value;
        this.pending.push({ kind: TaskKind.Check, value: argument });
        break;
      }
      case ExprKindTag.Array: {
        const elements = kind2.value;
        for (const element of elements.each(Expr)) this.pending.push({ kind: TaskKind.Check, value: element });
        break;
      }
    }
    return false;
  }

  /** Returns true if an assertion is already known to be reachable from `node`. */
  visit(this: Pinned<AssertionVisitor>, node: Node): boolean {
    switch (node.kind) {
      case NodeKind.Expr: {
        const kind = node.value.kind();
        switch (kind.kind) {
          case ExprKindTag.Call: {
            const callExpr = kind.value;
            if (this.isAssertion(callExpr)) return true;
            const result = this.enter([false, node]);
            if (result !== null) return result;
            for (const arg of callExpr.args().each(Expr)) {
              if (!AssertionVisitor.needsSeparateCheck(arg)) continue;
              this.pending.push({ kind: TaskKind.Check, value: arg });
            }
            this.visitChildren(node);
            break;
          }
          case ExprKindTag.Fn: {
            const func = kind.value;
            if (func.isArrow()) {
              // A function expression or a method is only entered where it's checked.
              this.pending.push({ kind: TaskKind.Body, value: func });
              break;
            }
            break;
          }
          default:
            this.visitChildren(node);
        }
        break;
      }
      case NodeKind.Stmt: {
        const statement = node.value;
        const kind = statement.kind();
        switch (kind.kind) {
          case StmtKindTag.Expr: {
            const e = kind.value;
            const checked = AssertionVisitor.needsSeparateCheck(e) ? e : null;
            if (checked !== null) this.pending.push({ kind: TaskKind.Check, value: checked });
            this.pending.push({ kind: TaskKind.Visit, value: { kind: NodeKind.Expr, value: e } });
            break;
          }
          case StmtKindTag.If: {
            const yes = kind.yes;
            const no = kind.no;
            // Skip the test, and visit the consequent only if it's a block.
            const all: Lasting<Stmt[]> = yes.tag() === StmtTag.Block ? [yes] : [];
            const stmts: Lasting<Stmt[]> = no !== null ? [no] : [];
            for (const item of all) this.pending.push({ kind: TaskKind.Visit, value: { kind: NodeKind.Stmt, value: item } });
            for (const stmt of stmts) this.pending.push({ kind: TaskKind.Visit, value: { kind: NodeKind.Stmt, value: stmt } });
            break;
          }
          case StmtKindTag.Fn: {
            const func = kind.value;
            this.pending.push({ kind: TaskKind.Body, value: func });
            break;
          }
          default:
            this.visitChildren(node);
        }
        break;
      }
      case NodeKind.Func: {
        const func = node.value;
        if (func.kind() === FnKind.StaticBlock) {
          this.pending.push({ kind: TaskKind.Body, value: func });
          break;
        }
        break;
      }
      case NodeKind.Param:
      case NodeKind.Type:
      case NodeKind.TypeParam:
        break;
      default:
        this.visitChildren(node);
    }
    return false;
  }
}

const NO_STANDALONE_EXPECT: Message = Message.new("", "`expect` must be inside of a test block.");

export class NoStandaloneExpectConfig implements Value {
  constructor(readonly additionalTestBlockFunctions: Pinned<Vec<string>>) {}

  static new(options: Lasting<Json[]>): NoStandaloneExpectConfig {
    const names = pinned(objectStrings(optionsObject(options, 0), "additionalTestBlockFunctions"));
    return new NoStandaloneExpectConfig(mappedList<string, string>(names.all(), item => item));
  }

  runOnce(ctx: Ctx): void {
    const caches = pinned(WalkCaches.default());
    const runner = ctx.runner;
    const it = possibleJestNodes(ctx.file, runner);
    const bytess: [Lasting<Bytes[]>, Lasting<PossibleCall[]>] = it !== null ? [it.originals.all(), it.calls.all()] : [[], []];
    const [originals, calls] = bytess;
    for (const call of calls) {
      const possibleJestNode = PossibleJestNode.of(ctx.file, runner, originals, call);
      const jestFnCall = parseExpectJestFnCall(ctx.file, possibleJestNode);
      if (jestFnCall === null) continue;
      // Among the members of `expect` itself, only `expect.hasAssertions` and `expect.assertions` count.
      if (jestFnCall.members.length === 1) {
        const member = jestFnCall.members.room[0];
        if (
          member.isNameUnequal("assertions") &&
          member.isNameUnequal("hasAssertions") &&
          jestFnCall.head.parentKind === KnownMemberExpressionParentKind.Member
        )
          continue;
      }
      if (!this.isCorrectPlaceToCallExpect(possibleJestNode.node, caches, ctx)) {
        ctx.withReport(jestFnCall.head.span, NO_STANDALONE_EXPECT).drop();
      }
    }
  }

  isCorrectPlaceToCallExpect(node: Expr, caches: Pinned<WalkCaches>, ctx: Ctx): boolean {
    const self = this;
    const at = node.span();
    const enclosing = enclosingFunctionsOf(caches.functions, { kind: NodeKind.Expr, value: node });
    let at2 = at;
    let func = enclosing;
    // The functions the walk has exited. The result found further up applies to each of them.
    const exited = pinned(new Vec<Func>(96));
    let isCorrect: boolean = false;
    for (;;) {
      if (func === null) break;
      const owner = func.owner();
      const function_: AstKind =
        owner.kind === NodeKind.Stmt
          ? { kind: AstKindTag.Stmt, value: owner.value }
          : owner.kind === NodeKind.Expr
            ? { kind: AstKindTag.Expr, value: owner.value }
            : { kind: AstKindTag.Function, value: func };
      // A non-arrow function's parameters don't count as inside it.
      if (func.isArrow() || func.bodySpan()?.contains(at2) === true) {
        // `function foo() { expect(1).toBe(1); }`, `test('foo', function () { expect(1).toBe(1) })`,
        // `const foo = () => expect(1).toBe(1)`
        isCorrect = astKindAsStmt(function_) !== null || self.isVarDeclaratorOrTestBlock(astKindParent(function_), caches, ctx);
        if (isCorrect) break;
      }
      const cachedResult = caches.functionResults.getBoolean(func);
      if (cachedResult !== null) {
        isCorrect = cachedResult;
        break;
      }
      exited.push(func);
      at2 = astKindSpan(function_);
      func = enclosingFunction(func);
    }
    if (exited.length > 8) {
      for (const item of exited.all()) caches.functionResults.insert(item, isCorrect);
    }
    return isCorrect;
  }

  isVarDeclaratorOrTestBlock(node: AstKind, caches: Pinned<WalkCaches>, ctx: Ctx): boolean {
    // The arrays, objects and calls the walk has exited. The answer is the same for each of them.
    const exited = pinned(new Vec<Expr>(96));
    const answer = this.isVarDeclaratorOrTestBlockUncached(node, caches.blocks, exited, ctx);
    if (exited.length > 8) {
      for (const item of exited.all()) caches.blocks.insert(item, answer);
    }
    return answer;
  }

  isVarDeclaratorOrTestBlockUncached(
    node: AstKind,
    cachedAnswers: Pinned<IdMap<Expr, boolean>>,
    exited: Pinned<Vec<Expr>>,
    ctx: Ctx,
  ): boolean {
    let at = node;
    // A function that's an element or a property, however deeply nested, is judged by the outermost array or
    // object.
    for (;;) {
      const it = at;
      if (it.kind === AstKindTag.Expr) {
        const tag = it.value.tag();
        if (!(tag === ExprTag.Array || tag === ExprTag.Object)) break;
      } else if (it.kind === AstKindTag.Other && it.value.kind === NodeKind.Prop) {
        const property = it.value.value;
        if (!!property.isJsxAttribute()) break;
      } else {
        break;
      }
      const astKind = at;
      if (astKind.kind === AstKindTag.Expr) {
        const e = astKind.value;
        const answer = cachedAnswers.getBoolean(e);
        if (answer !== null) return answer;
        exited.push(e);
      }
      at = astKindParent(at);
    }
    if (at.kind === AstKindTag.Other && at.value.kind === NodeKind.VarDecl) return true;
    // `it.each(..)(..)`: continue with the call to the call's result.
    for (;;) {
      const e = astKindAsExpr(at);
      if (e === null) break;
      const callExpr = e.asCall();
      if (callExpr === null) break;
      const answer = cachedAnswers.getBoolean(e);
      if (answer !== null) return answer;
      exited.push(e);
      if (this.additionalTestBlockFunctions.length !== 0) {
        const nodeName = pinned(getNodeName(callExpr.callee()));
        if (this.additionalTestBlockFunctions.all().some(x => isText(nodeName.bytes(), x))) return true;
      }
      const jestNode = possibleJestNodeOf(ctx.file, ctx.runner, e);
      if (jestNode !== null) {
        const jestFnCall = parseGeneralJestFnCall(ctx.file, jestNode);
        if (jestFnCall !== null) return equalsJestFnKind(jestFnCall.kind, { kind: JestFnKindTag.General, value: JestGeneralFnKind.Test });
      }
      at = astKindParent(at);
    }
    return false;
  }
}

/** Caches the results of long walks up the tree, for later walks along the same path. */
class WalkCaches implements Value {
  constructor(
    readonly functions: Inline<Pinned<AncestorMemo<Func>>>,
    /** True if `expect` may be called in the function. */
    readonly functionResults: Inline<Pinned<IdMap<Func, boolean>>>,
    /** `isVarDeclaratorOrTestBlock` of an array, an object or a call. */
    readonly blocks: Inline<Pinned<IdMap<Expr, boolean>>>,
  ) {}

  static default(): WalkCaches {
    "use inline";
    return new WalkCaches(
      AncestorMemo.default(),
      IdMap.default(() => HashMap.default2<u32, boolean, typeof ManualsOfU32>(ManualsOfU32)),
      IdMap.default(() => HashMap.default2<u32, boolean, typeof ManualsOfU32>(ManualsOfU32)),
    );
  }
}

const NO_CONDITIONAL_EXPECT: Message = Message.new("", "Unexpected conditional expect");

/** The node that stops the walk up from an `expect`. */
const enum StopKind {
  /** An `if`, a `switch`, a `catch`, `a ? b : c`, `a && b`, `.catch(..)` */
  Conditional,
  /** A call to `it` or `test`. */
  Test,
  /**
   * A non-arrow function, with the symbol its name declares. For `bun:test` it has to be a method or have a name it can
   * be called by. A bare `function () {}` or `() => {}` runs where it's passed, so the walk continues through it.
   */
  Function,
}
type Stop =
  | { readonly kind: StopKind.Conditional }
  | { readonly kind: StopKind.Test }
  | { readonly kind: StopKind.Function; readonly value: SemanticSymbol | null };

/** Returns `check` for the function in `const check = () => {};`. */
function variableOf(func: Func): SemanticSymbol | null {
  const function_ = nodeAsExpr(func.owner());
  if (function_ === null) return null;
  const parent = function_.parent();
  if (parent.kind === NodeKind.VarDecl) {
    const it = parent.value;
    if (it.init()?.eq2(function_) === true) return it.pat().symbol();
  }
  return null;
}

function isTest(ctx: Ctx, node: Node): boolean {
  const expr = nodeAsExpr(node);
  const expr2 = expr !== null && expr.tag() === ExprTag.Call ? expr : null;
  return (
    expr2 !== null &&
    isTypeOfJestFnCall(ctx.file, PossibleJestNode.new(expr2, ctx.runner), [{ kind: JestFnKindTag.General, value: JestGeneralFnKind.Test }])
  );
}

/** Returns the stop that ends the walk, if `parent` is one. */
function end(ctx: Ctx, parent: Node): Stop | null {
  if (parent.kind === NodeKind.Func) {
    const func = parent.value;
    const runner = ctx.runner;
    const kind = func.kind();
    if (kind === FnKind.StaticBlock || ((runner === Runner.Jest || runner === Runner.Vitest) && kind === FnKind.Arrow)) return null;
    if (runner === Runner.Bun && (kind === FnKind.Arrow || kind === FnKind.Expr)) {
      const variable = variableOf(func);
      return variable !== null ? { kind: StopKind.Function, value: variable } : null;
    }
    return { kind: StopKind.Function, value: func.getName() !== null ? func.symbol() : null };
  }
  return isTest(ctx, parent) ? { kind: StopKind.Test } : null;
}

function isConditional(child: Node, parent: Node): boolean {
  if (parent.kind === NodeKind.Stmt) {
    const statement = parent.value;
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.If || kind.kind === StmtKindTag.Switch) return true;
    if (kind.kind === StmtKindTag.Try) {
      const param = kind.param;
      const handler = kind.handler;
      if (child.kind === NodeKind.VarDecl) {
        const it = child.value;
        return param !== null && param.eq(it);
      }
      const stmt = nodeAsStmt(child);
      return stmt === null || handler === null ? stmt === null && handler === null : stmt.eq(handler);
    }
    return false;
  }
  if (parent.kind === NodeKind.Expr) {
    const kind = parent.value.kind();
    if (
      kind.kind === ExprKindTag.Cond ||
      (kind.kind === ExprKindTag.Binary && (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish))
    )
      return true;
    if (kind.kind === ExprKindTag.Call) {
      const callExpr = kind.value;
      const member = calleeMember(callExpr);
      if (member !== null && member[1] !== null) {
        const name = member[1];
        if (name.is("catch")) return true;
      }
      return false;
    }
    return false;
  }
  return false;
}

export function noConditionalExpectRun(ctx: Ctx): void {
  const file = ctx.file;
  // Memos for the first stop of any kind, for the stop that ends the walk, and for whether a node is in a test.
  const stops = pinned(AncestorMemo.default<Stop>());
  const ends = pinned(AncestorMemo.default<Stop>());
  const tests = pinned(AncestorMemo.default<true>());
  const runner = ctx.runner;
  const it = possibleJestNodes(file, runner);
  const bytess: [Lasting<Bytes[]>, Lasting<PossibleCall[]>] = it !== null ? [it.originals.all(), it.calls.all()] : [[], []];
  const [originals, calls] = bytess;
  for (const call of calls) {
    const possibleJestNode = PossibleJestNode.of(file, runner, originals, call);
    const jestFnCall = parseExpectJestFnCall(file, possibleJestNode);
    if (jestFnCall === null) continue;
    const node: Node = { kind: NodeKind.Expr, value: possibleJestNode.node };
    const first = stops.find(node, (child, parent) => {
      return end(ctx, parent) ?? (isConditional(child, parent) ? { kind: StopKind.Conditional } : null);
    });
    if (!(first !== null && first.kind === StopKind.Conditional)) continue;
    const endsEnd = ends.find(node, (given, parent) => end(ctx, parent));
    let isInTest: boolean;
    if (endsEnd !== null && endsEnd.kind === StopKind.Function) {
      const symbol = endsEnd.value;
      if (symbol !== null) {
        const all = referenceList(symbol.file).ofVariable(symbol.index);
        const list = referenceList(symbol.file).all.all();
        const found = all.some(item => {
          const it: Expr | null = new Reference(symbol.file, list[item]).expr();
          if (it === null) return false;
          return (
            tests.find({ kind: NodeKind.Expr, value: it }, (given: Node, parent: Node): true | null => isTest(ctx, parent) || null) !== null
          );
        });
        isInTest = found;
      } else {
        isInTest = false;
      }
    } else if (endsEnd !== null) {
      isInTest = true;
    } else {
      isInTest = false;
    }
    if (isInTest) ctx.withReport(jestFnCall.head.span, NO_CONDITIONAL_EXPECT).drop();
  }
}

const EXCEEDED_MAX_ASSERTION: Message = Message.new("", "Enforces a maximum number assertion calls in a test body.");

/** True if `func` is an argument of a call or is called right where it's written, and isn't a test's callback. */
function runsInline(ctx: Ctx, func: Func): boolean {
  const expr = nodeAsExpr(func.owner());
  const node = expr !== null ? expr.parent() : null;
  if (node !== null && node.kind === NodeKind.Expr) {
    const call = node.value;
    if (
      call.tag() === ExprTag.Call &&
      !isTypeOfJestFnCall(ctx.file, PossibleJestNode.new(call, ctx.runner), [
        { kind: JestFnKindTag.General, value: JestGeneralFnKind.Test },
      ])
    )
      return true;
  }
  return false;
}

export function maxExpectsRunOnce(max: u32, ctx: Ctx): void {
  const scopes = pinned(AncestorMemo.default<Node>());
  const functions = pinned(AncestorMemo.default<Node>());
  // Number of `expect` calls per scope (a block is a scope). For `bun:test`, per test with its blocks and callbacks.
  const countMap = pinned(HashMap.default2<Node | null, u32, typeof OfMaybeAstNodeNode>(OfMaybeAstNodeNode));
  const runner = ctx.runner;
  const it = possibleJestNodes(ctx.file, runner);
  const bytess: [Lasting<Bytes[]>, Lasting<PossibleCall[]>] = it !== null ? [it.originals.all(), it.calls.all()] : [[], []];
  const [originals, calls] = bytess;
  for (const call of calls) {
    const jestNode = PossibleJestNode.of(ctx.file, runner, originals, call);
    const it = jestNode.node.callee();
    if (!(it !== null && it.isIdent("expect") && !it.isParenthesized())) continue;
    const node: Node = { kind: NodeKind.Expr, value: jestNode.node };
    const runner2 = ctx.runner;
    let scope: Node | null;
    let limit: u32;
    if (runner2 === Runner.Jest || runner2 === Runner.Vitest) {
      // The first `expect` is never over the limit, even with `max: 0`.
      scope = scopesOf(scopes, node);
      limit = Math.max(max, 1);
    } else {
      scope = functions.find(node, (given, parent) => {
        if (parent.kind === NodeKind.Func) {
          const func = parent.value;
          if (!runsInline(ctx, func)) return parent;
        }
        return null;
      });
      limit = max;
    }
    const x = countMap.findOrInsert(scope, 0);
    countMap.rows.values.room[x] = (countMap.rows.values.room[x] + 1) >>> 0;
    if (countMap.rows.values.room[x] > limit) {
      ctx.withReport(it, EXCEEDED_MAX_ASSERTION).data("count", String(countMap.rows.values.room[x])).data("max", String(max)).drop();
    }
  }
}

const HAVE_EXPECT_ASSERTIONS_JEST: Message = Message.new(
  "",
  "Every test should have either `{{prefix}}.assertions(<number of assertions>)` or `{{prefix}}.hasAssertions()` as its first expression.",
);

const HAVE_EXPECT_ASSERTIONS_VITEST: Message = Message.new(
  "",
  "This test should have either `{{prefix}}.assertions(<number of assertions>)` or `{{prefix}}.hasAssertions()` as its first expression.",
);

const EXPECT_SHADOWED_BY_PARAMETER: Message = Message.new(
  "",
  "`expect` is shadowed by a callback parameter and cannot be used for assertions.",
);

const HAS_ASSERTIONS_TAKES_NO_ARGUMENTS: Message = Message.new("", "`{{prefix}}.hasAssertions` expects no arguments.");

const ASSERTIONS_REQUIRES_ONE_ARGUMENT: Message = Message.new("", "`{{prefix}}.assertions` expects a single argument of type number.");

const ASSERTIONS_REQUIRES_NUMBER_ARGUMENT: Message = Message.new("", "This argument should be a number.");

const REMOVE_EXTRA_ARGUMENTS: Message = Message.new("", "Remove extra arguments");

const ADD_HAS_ASSERTIONS: Message = Message.new("", "Add `{{prefix}}.hasAssertions()`");

const ADD_ASSERTIONS: Message = Message.new("", "Add `{{prefix}}.assertions(<number of assertions>)");

export class PreferExpectAssertionsConfig implements Value {
  constructor(
    readonly onlyFunctionsWithAsyncKeyword: boolean,
    readonly onlyFunctionsWithExpectInCallback: boolean,
    readonly onlyFunctionsWithExpectInLoop: boolean,
  ) {}

  static new(options: Lasting<Json[]>): PreferExpectAssertionsConfig {
    "use inline";
    const config = optionsObject(options, 0);
    return new PreferExpectAssertionsConfig(
      objectBoolOr(config, "onlyFunctionsWithAsyncKeyword", false),
      objectBoolOr(config, "onlyFunctionsWithExpectInCallback", false),
      objectBoolOr(config, "onlyFunctionsWithExpectInLoop", false),
    );
  }

  runOnce(ctx: Ctx): void {
    const isForVitest = ctx.runner === Runner.Vitest;
    // The local name that `expect` is imported as.
    let found: ImportEntry | null = null;
    outer: for (const stmt of body(ctx.file).each(Stmt)) {
      const kind = stmt.kind();
      const declaration = kind.kind === StmtKindTag.Import ? kind.value : null;
      if (declaration === null) continue;
      const ident = declaration.default();
      const all: Lasting<ImportImportName[]> = ident !== null ? [{ kind: ImportImportNameKind.Default, value: ident }] : [];
      const namespace = declaration.namespace();
      const importImportNames: Lasting<ImportImportName[]> =
        namespace !== null ? [{ kind: ImportImportNameKind.NamespaceObject, value: namespace }] : [];
      const iterator: Pinned<Iter<ImportSpec>> = declaration.named().iter();
      const vec = pinned(new Vec<ImportImportName>());
      vec.add(all);
      vec.add(importImportNames);
      for (let next: ImportSpec | null = iterator.next(ImportSpec); next !== null; next = iterator.next(ImportSpec)) {
        vec.push({ kind: ImportImportNameKind.Name, value: next });
      }
      for (const item of vec.all()) {
        const it = new ImportEntry(declaration, item);
        if (!mentionsBit(ctx.file, EXPECT_BIT)) break outer;
        if (it.isType()) continue;
        const runner = ctx.runner;
        const source = it.declaration.spec().bytes();
        if (runner === Runner.Jest) {
          if (!isText(source, "@jest/globals")) continue;
        } else if (runner === Runner.Vitest) {
          if (!isVitestImportSource(source)) continue;
        } else {
          if (runner !== Runner.Bun) unreachable();
          if (!isText(source, "bun:test")) continue;
        }
        const importName = it.importName;
        if (importName.kind === ImportImportNameKind.Name && isText(importName.value.imported().bytes(), "expect")) {
          found = it;
          break outer;
        }
      }
    }
    const fileExpectPrefix: Bytes = found !== null ? found.localName().bytes() : letters("expect");
    // The `describe` calls with a hook that calls `expect.hasAssertions()` before or after each test. `None` is
    // the file.
    const coveredDescribeIds = pinned(new Vec<Node | null>());
    const runner = ctx.runner;
    const it = possibleJestNodes(ctx.file, runner);
    const bytess: [Lasting<Bytes[]>, Lasting<PossibleCall[]>] = it !== null ? [it.originals.all(), it.calls.all()] : [[], []];
    const [originals, calls] = bytess;
    for (const call of calls) {
      const jestNode = PossibleJestNode.of(ctx.file, runner, originals, call);
      const callExpr = jestNode.node.asCall();
      if (callExpr === null) continue;
      const general = parseGeneralJestFnCall(ctx.file, jestNode);
      if (general === null) continue;
      const kind = general.kind;
      if (kind.kind === JestFnKindTag.General && kind.value === JestGeneralFnKind.Hook && endsWithText(general.name, "Each")) {
        checkEachHook(jestNode.node, callExpr, fileExpectPrefix, coveredDescribeIds, ctx);
      } else if (kind.kind === JestFnKindTag.General && kind.value === JestGeneralFnKind.Test) {
        const isParameterized = general.members.all().some(x => x.isNameEqual("each") || x.isNameEqual("for"));
        let isCovered2: boolean = coveredDescribeIds.all().some(other => other === null);
        if (!isCovered2) {
          let holds: boolean = coveredDescribeIds.length !== 0;
          if (holds) {
            const iterator = pinned(nodeAncestors({ kind: NodeKind.Expr, value: jestNode.node }));
            let holds2: boolean = false;
            for (;;) {
              const it = iterator.next();
              if (it === null) break;
              if (isDescribeCall(it) && coveredDescribeIds.all().some(other => other !== null && nodeEq(other, it))) {
                holds2 = true;
                break;
              }
            }
            holds = holds2;
          }
          isCovered2 = holds;
        }
        if (!isCovered2) this.checkTest(jestNode.node, callExpr, isParameterized, fileExpectPrefix, isForVitest, ctx);
      }
    }
  }

  checkTest(node: Expr, callExpr: Call, isParameterized: boolean, fileExpectPrefix: Bytes, isForVitest: boolean, ctx: Ctx): void {
    const testCallback = findTestCallback(callExpr, ctx.runner);
    if (!(testCallback !== null && (ctx.runner === Runner.Bun || callExpr.args().getLen(Expr) >= 2) && testCallback[1].hasBody())) return;
    const [callback, func] = testCallback;
    let prefix: Cow<Bytes, Pinned<Buf>> | null;
    if (!isForVitest) {
      if (mentionsBit(ctx.file, EXPECT_BIT)) {
        const scope = func.scope();
        if (scope !== null && scope.get("expect") !== null) {
          ctx.withReport(callExpr.callee(), EXPECT_SHADOWED_BY_PARAMETER).drop();
          return;
        }
      }
      prefix = null;
    } else if (isParameterized) {
      const parameters = pinned(preferExpectAssertionsParameters(func));
      const contextParameterIndex = parameterizedContextParameterIndex(callExpr);
      let cow: Cow<Bytes, Pinned<Buf>> | null;
      if (contextParameterIndex !== null) {
        const f = (parameters2: Lasting<Param[]>, index: usize): Cow<Bytes, Pinned<Buf>> | null => {
          if (index >= parameters2.length) return null;
          return resolveExpectParameterPrefixFromPattern(parameters2[index].pat());
        };
        cow = f(parameters.all(), contextParameterIndex);
      } else {
        cow = null;
      }
      if (cow !== null) {
        prefix = cow;
      } else {
        const all = parameters.all();
        let found: Cow<Bytes, Pinned<Buf>> | null = null;
        for (let item = all.length - 1; item >= 0; item--) {
          const param = all[item];
          // The last parameter that provides an `expect` that the callback calls.
          const pat = param.pat();
          const prefix = item !== 0 || pat.tag() === PatTag.Object ? pat : null;
          const prefix2 = prefix !== null ? resolveExpectParameterPrefixFromPattern(prefix) : null;
          if (prefix2 !== null) {
            const nodes: Lasting<Node[]> = [{ kind: NodeKind.Expr, value: callback }];
            const calls = pinned(new Calls((given: Expr, callExpr: Call): boolean => isExpectCall(callExpr, cowDeref_U8s(prefix2)), false));
            for (const node of nodes) {
              walkNode2(node, calls);
            }
            const cow = calls.found ? prefix2 : null;
            if (cow !== null) {
              found = cow;
              break;
            }
          }
        }
        prefix = found;
      }
    } else {
      const f = (parameters: Lasting<Param[]>, index: usize): Cow<Bytes, Pinned<Buf>> | null => {
        if (index >= parameters.length) return null;
        return resolveExpectParameterPrefixFromPattern(parameters[index].pat());
      };
      prefix = f(preferExpectAssertionsParameters(func).all(), 0);
    }
    const prefix2 = prefix ?? { kind: CowKind.Borrowed, value: fileExpectPrefix };
    const hasOptions = this.onlyFunctionsWithAsyncKeyword || this.onlyFunctionsWithExpectInCallback || this.onlyFunctionsWithExpectInLoop;
    if (
      hasOptions &&
      !this.shouldCheck(func, cowDeref_U8s(prefix2)) &&
      !(isForVitest && !isSame(cowDeref_U8s(prefix2), fileExpectPrefix) && this.shouldCheck(func, fileExpectPrefix))
    )
      return;
    if (checkFirstStatement(func, cowDeref_U8s(prefix2), ctx)) return;
    const message = isForVitest ? HAVE_EXPECT_ASSERTIONS_VITEST : HAVE_EXPECT_ASSERTIONS_JEST;
    const withReport = pinned(ctx.withReport(node, message));
    const cow: Cow<Bytes, Pinned<Buf>> = prefix2.kind === CowKind.Borrowed
      ? { kind: CowKind.Borrowed, value: prefix2.value }
      : { kind: CowKind.Owned, value: pinned(Buf.of(prefix2.value.bytes())) };
    let report: Pinned<Report> = withReport.data<Cow<Bytes, Pinned<Buf>>>("prefix", cow);
    let reportLives = true;
    try {
      const all: Lasting<[Message, string][]> = [
        [ADD_HAS_ASSERTIONS, ".hasAssertions();"],
        [ADD_ASSERTIONS, ".assertions();"],
      ];
      for (const [message, method] of all) {
        reportLives = false;
        const next = pinned(
          report.suggestWith(message, [["prefix", cowDeref_U8s(prefix2)]], (fixer: File): Pinned<Fix> | null => {
            const call = pinned(concat(cowDeref_U8s(prefix2), bytesNear(method)));
            const body = func.body();
            if (body.kind === FnBodyKind.Expr) {
              const expression = body.value;
              const source = slice(fixer, expression.outerSpan());
              const code = pinned(concat(letters("{"), call.bytes(), letters("return "), source, letters(";}")));
              return fixerReplace<Span, Pinned<Buf>>(fixer, expression.outerSpan(), code);
            }
            const bodySpan = func.bodySpan();
            if (bodySpan === null) return null;
            return fixerInsertBefore<Span, Pinned<Buf>>(fixer, Span.empty((bodySpan.start + 1) >>> 0), call);
          }),
        );
        if (reportLives) report.drop();
        report = next;
        reportLives = true;
      }
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }

  shouldCheck(callback: Func, prefix: Bytes): boolean {
    if (this.onlyFunctionsWithAsyncKeyword && callback.isAsync()) return true;
    if (!this.onlyFunctionsWithExpectInCallback && !this.onlyFunctionsWithExpectInLoop) return false;
    const scanner = pinned(new BodyScanner(prefix, /* expressionDepth */ 0, /* loopDepth */ 0, /* inCallback */ false, /* inLoop */ false));
    const body = callback.body();
    const expression: Node | null = body.kind === FnBodyKind.Expr ? { kind: NodeKind.Expr, value: body.value } : null;
    const bodyStatements = callback.bodyStatements();
    const all: Lasting<List<Stmt>[]> = bodyStatements !== null ? [bodyStatements] : [];
    const nodes: Lasting<Node[]> = expression !== null ? [expression] : [];
    for (const part of all) {
      for (const stmt of part.each(Stmt)) {
        const it: Node = { kind: NodeKind.Stmt, value: stmt };
        walkNode(it, scanner);
      }
    }
    for (const node of nodes) {
      walkNode(node, scanner);
    }
    return (this.onlyFunctionsWithExpectInCallback && scanner.inCallback) || (this.onlyFunctionsWithExpectInLoop && scanner.inLoop);
  }
}

/** True if the callee's dotted name is `prefix`, or starts with `prefix` and a dot. */
function isExpectCall(callExpr: Call, prefix: Bytes): boolean {
  const buffer = pinned(getNodeName(callExpr.callee()));
  const rest = stripPrefixBytes(buffer.bytes(), prefix);
  return rest !== null && (rest.length === 0 || (rest.length > 0 && rest[0] === 46));
}

class Calls implements Value {
  constructor(
    readonly visit: (a: Expr, b: Call) => boolean,
    public found: boolean,
  ) {}

  enter(this: Pinned<Calls>, node: Node): void {
    if (!this.found && node.kind === NodeKind.Expr) {
      const e = node.value;
      const callExpr = e.asCall();
      if (callExpr !== null) {
        this.found = this.visit(e, callExpr);
      }
    }
  }
}

/** Returns `arguments_span()`, and the span that a fix removes, which extends up to the `)`. */
function argumentsSpans(call: Expr, callExpr: Call): [Span, Span] | null {
  const args = callExpr.args().first(Expr);
  if (args === null) return null;
  const first = args.outerSpan();
  const callExprArgs = callExpr.args().last(Expr);
  if (callExprArgs === null) return null;
  const last = callExprArgs.outerSpan();
  return [first.to(last), Span.new(first.start, Math.max(call.span().end - 1, 0))];
}

function isDescribeCall(node: Node): boolean {
  const expr = nodeAsExpr(node);
  const call = expr !== null ? expr.asCall() : null;
  const callee = call !== null ? call.callee() : null;
  if (!(callee !== null && !callee.isParenthesized())) return false;
  const kind = callee.kind();
  const calleeName =
    kind.kind === ExprKindTag.Ident
      ? kind.value.bytes()
      : kind.kind === ExprKindTag.TaggedTemplate
        ? objectName(kind.value.callee())
        : objectName(callee);
  return (
    calleeName !== null && equalsJestFnKind(jestFnKindFrom(calleeName), { kind: JestFnKindTag.General, value: JestGeneralFnKind.Describe })
  );
}

function objectName(member: Expr): Bytes | null {
  const kind = member.kind();
  if (kind.kind === ExprKindTag.Dot) {
    const obj = kind.obj;
    if (!member.isPrivateMember() && !member.isParenthesized()) {
      const ident = getInnerExpression(obj).asIdent();
      return ident !== null ? ident.bytes() : null;
    }
  }
  return null;
}

/** Returns the last argument that's a function. */
function findTestCallback(callExpr: Call, runner: Runner): [Expr, Func] | null {
  if (runner === Runner.Bun) {
    const callback = Arguments.of(callExpr.args(), runner).callback;
    return callback !== null ? asFunction(callback) : null;
  }
  const iterator: Pinned<Iter<Expr>> = callExpr.args().iter();
  let found: [Expr, Func] | null = null;
  for (let next: Expr | null = iterator.nextBack(Expr); next !== null; next = iterator.nextBack(Expr)) {
    const expr = asFunction(next);
    if (expr !== null) {
      found = expr;
      break;
    }
  }
  return found;
}

function asFunction(it: Expr): [Expr, Func] | null {
  const fn = it.asFn();
  if (!(fn !== null && !it.isParenthesized())) return null;
  return [it, fn];
}

/** `ctx.expect` for the parameter `ctx`, `e` for `{ expect: e }`. */
function resolveExpectParameterPrefixFromPattern(pattern: Pat): Cow<Bytes, Pinned<Buf>> | null {
  const kind = pattern.kind();
  if (kind.kind === PatKindTag.Ident) {
    const name = kind.value;
    return { kind: CowKind.Owned, value: pinned(concat(name.bytes(), letters(".expect"))) };
  }
  if (kind.kind === PatKindTag.Object) {
    const properties = kind.value;
    const prop = properties.find(PatProp, p => p.key()?.is("expect") === true);
    if (prop === null) return null;
    const ident = prop.value().asIdent();
    const localName = ident !== null && prop.default() === null ? ident : null;
    return { kind: CowKind.Borrowed, value: localName !== null ? localName.bytes() : letters("expect") };
  }
  return null;
}

/** Returns the parameters, except a rest parameter. */
function preferExpectAssertionsParameters(callback: Func): Vec<Param> {
  const all = pinned(new Vec<Param>(64));
  for (const param of callback.params().each(Param)) {
    if (param.isRest()) continue;
    all.push(param);
  }
  return all.moved();
}

/**
 * Returns the index of the callback parameter of `it.each(rows)(..)` or `it.for(rows)(..)` that's the test
 * context.
 */
function parameterizedContextParameterIndex(callExpr: Call): usize | null {
  const callee = callExpr.callee();
  if (callee.isParenthesized()) return null;
  const parameterizedCall = callee.asCall();
  if (parameterizedCall === null) return null;
  const member = calleeMember(parameterizedCall);
  if (member === null) return null;
  const method = member[1];
  if (method === null) return null;
  if (method.is("for")) return 1;
  const first = parameterizedCall.args().first(Expr);
  if (!(first !== null && method.is("each") && first.tag() !== ExprTag.Spread)) return null;
  const kind = getInnerExpression(first).kind();
  if (kind.kind !== ExprKindTag.Array) return null;
  const rows = kind.value;
  const all = pinned(new Vec<usize | null>());
  for (const row of rows.each(Expr)) {
    const kind = getInnerExpression(row).kind();
    let x: usize | null;
    if (row.tag() === ExprTag.Spread || row.isMissing()) {
      x = null;
    } else if (kind.kind === ExprKindTag.Array) {
      const arguments_ = kind.value;
      const found = arguments_.every(Expr, expr => expr.tag() !== ExprTag.Spread);
      const len = arguments_.getLen(Expr);
      x = found ? len : null;
    } else {
      x = 1;
    }
    all.push(x);
  }
  let argumentCounts = all.all();
  const left = argumentCounts;
  if (left.length > 0) argumentCounts = subarray(left, 1);
  if (left.length === 0) return null;
  const argumentCount = left[0];
  if (argumentCount === null) return null;
  let found: boolean = true;
  for (;;) {
    const left = argumentCounts;
    if (left.length === 0) break;
    argumentCounts = subarray(left, 1);
    if (left[0] !== argumentCount) {
      found = false;
      break;
    }
  }
  return found ? argumentCount : null;
}

function checkEachHook(hook: Expr, callExpr: Call, fileExpectPrefix: Bytes, coveredDescribeIds: Pinned<Vec<Node | null>>, ctx: Ctx): void {
  const testCallback = findTestCallback(callExpr, ctx.runner);
  if (testCallback === null) return;
  const func = testCallback[1];
  const expectedName = pinned(concat(fileExpectPrefix, letters(".hasAssertions")));
  let hasExpectHasAssertions: boolean = false;
  let invalidArgs: [Span, Span] | null = null as [Span, Span] | null;
  const body = func.body();
  const expression: Node | null = body.kind === FnBodyKind.Expr ? { kind: NodeKind.Expr, value: body.value } : null;
  const bodyStatements = func.bodyStatements();
  const all: Lasting<List<Stmt>[]> = bodyStatements !== null ? [bodyStatements] : [];
  const nodes: Lasting<Node[]> = expression !== null ? [expression] : [];
  const calls: Pinned<Calls> = new Calls((call, callExpr) => {
    const buffer = pinned(getNodeName(callExpr.callee()));
    if (isSame(buffer.bytes(), expectedName.bytes())) {
      hasExpectHasAssertions = true;
      invalidArgs = argumentsSpans(call, callExpr) ?? invalidArgs;
    }
    return false;
  }, false);
  for (const part of all) {
    for (const stmt of part.each(Stmt)) {
      const it: Node = { kind: NodeKind.Stmt, value: stmt };
      walkNode2(it, calls);
    }
  }
  for (const node of nodes) {
    walkNode2(node, calls);
  }
  if (!hasExpectHasAssertions) return;
  const span = invalidArgs;
  if (span !== null) {
    const [argsSpan, deleteSpan] = span;
    const gone = pinned(
      ctx
        .withReport(argsSpan, HAS_ASSERTIONS_TAKES_NO_ARGUMENTS)
        .data("prefix", fileExpectPrefix)
        .suggest(REMOVE_EXTRA_ARGUMENTS, fixer => pinned(fixerRemove(fixer, deleteSpan))),
    );
    gone.drop();
  }
  const iterator = pinned(nodeAncestors({ kind: NodeKind.Expr, value: hook }));
  let found: Node | null = null;
  for (let next: Node | null = iterator.next(); next !== null; next = iterator.next()) {
    if (isDescribeCall(next)) {
      found = next;
      break;
    }
  }
  const parentDescribeId = found;
  if (
    !coveredDescribeIds
      .all()
      .some(other =>
        other === null || parentDescribeId === null ? other === null && parentDescribeId === null : nodeEq(other, parentDescribeId),
      )
  ) {
    coveredDescribeIds.push(parentDescribeId);
  }
}

/** True if the test starts with `expect.hasAssertions()` or `expect.assertions(1)`. Also reports invalid arguments. */
function checkFirstStatement(callback: Func, prefix: Bytes, ctx: Ctx): boolean {
  const body = callback.body();
  let firstExpression: Expr | null;
  if (body.kind === FnBodyKind.Expr) {
    firstExpression = body.value;
  } else {
    const it = callback.bodyStatements();
    const stmt = it !== null ? it.find(Stmt, stmt => stmt.directive() === null) : null;
    const stmtKind = stmt !== null ? stmt.kind() : null;
    if (stmtKind !== null && stmtKind.kind === StmtKindTag.Expr) {
      firstExpression = stmtKind.value;
    } else {
      firstExpression = null;
    }
  }
  if (firstExpression === null) return false;
  const first = !firstExpression.isParenthesized() && !firstExpression.isChainRoot() ? firstExpression : null;
  if (first === null) return false;
  const firstCall = first.asCall();
  if (firstCall === null) return false;
  // The last name in the callee's chain.
  const names = pinned(getNodeNameVec(firstCall.callee()));
  const name = names.length > 0 ? names.room[names.length - 1] : NOTHING;
  const arguments_ = firstCall.args();
  if (endsWithText(name, "hasAssertions")) {
    const spans = argumentsSpans(first, firstCall);
    if (spans !== null) {
      const [argsSpan, deleteSpan] = spans;
      const gone = pinned(
        ctx
          .withReport(argsSpan, HAS_ASSERTIONS_TAKES_NO_ARGUMENTS)
          .data<Pinned<Buf>>("prefix", Buf.of(prefix))
          .suggest(REMOVE_EXTRA_ARGUMENTS, fixer => pinned(fixerRemove(fixer, deleteSpan))),
      );
      gone.drop();
    }
    return true;
  }
  if (!endsWithText(name, "assertions")) return false;
  const arg = arguments_.first(Expr);
  const len = arguments_.getLen(Expr);
  if (arg === null) {
    ctx.withReport(firstCall.callee().outerSpan(), ASSERTIONS_REQUIRES_ONE_ARGUMENT).data<Pinned<Buf>>("prefix", Buf.of(prefix)).drop();
  } else if (arg !== null && len === 1) {
    if (arg.tag() !== ExprTag.Number || arg.isParenthesized()) {
      ctx.withReport(arg.outerSpan(), ASSERTIONS_REQUIRES_NUMBER_ARGUMENT).drop();
    }
  } else {
    if (arg === null) unreachable();
    const extraSpan = Span.after(arg.outerSpan(), Math.max(first.span().end - 1, 0));
    const gone = pinned(
      ctx
        .withReport(extraSpan, ASSERTIONS_REQUIRES_ONE_ARGUMENT)
        .data<Pinned<Buf>>("prefix", Buf.of(prefix))
        .suggest(REMOVE_EXTRA_ARGUMENTS, fixer => pinned(fixerRemove(fixer, extraSpan))),
    );
    gone.drop();
  }
  return true;
}

class BodyScanner implements Value {
  constructor(
    public prefix: Bytes,
    /** The number of enclosing functions. */
    public expressionDepth: u32,
    public loopDepth: u32,
    public inCallback: boolean,
    public inLoop: boolean,
  ) {}

  enter(this: Pinned<BodyScanner>, node: Node): void {
    this.expressionDepth = (this.expressionDepth + bitOf(isFunctionWithBody(node))) >>> 0;
    const more = bitOf(isLoop(node));
    this.loopDepth = (this.loopDepth + more) >>> 0;
    if (node.kind === NodeKind.Expr) {
      const callExpr = node.value.asCall();
      if (
        callExpr !== null &&
        ((this.expressionDepth > 0 && !this.inCallback) || (this.loopDepth > 0 && !this.inLoop)) &&
        isExpectCall(callExpr, this.prefix)
      ) {
        this.inCallback ||= this.expressionDepth > 0;
        this.inLoop ||= this.loopDepth > 0;
      }
    }
  }

  exit(this: Pinned<BodyScanner>, node: Node): void {
    "use inline";
    this.expressionDepth = (this.expressionDepth - bitOf(isFunctionWithBody(node))) >>> 0;
    const more = bitOf(isLoop(node));
    this.loopDepth = (this.loopDepth - more) >>> 0;
  }
}

/** True if `node` adds to `expression_depth`. */
function isFunctionWithBody(node: Node): boolean {
  if (node.kind === NodeKind.Func) {
    const func = node.value;
    if (func.hasBody() && func.kind() !== FnKind.StaticBlock) return true;
  }
  return false;
}

/** True if `node` adds to `loop_depth`. */
function isLoop(node: Node): boolean {
  if (node.kind === NodeKind.Stmt) {
    const statement = node.value;
    if (statement.isLoop()) return true;
  }
  return false;
}

// From src/lint/jest/jest_expect.rs:
// The logic of the `jest` and `vitest` rules about where and how `expect` is called. Each module is a port of one file
// in oxlint's `rules/shared/jest_vitest`. See [`jest`](crate::jest).
