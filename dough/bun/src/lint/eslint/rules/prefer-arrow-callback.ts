"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { NOTHING } from "../../../../rust/bytes.ts";
import { isSomeAnd, orderOf } from "../../../../rust/core.ts";
import { Vec, partitionPoint, pinned, roomy, sortPart, vecOf } from "../../../../rust/vec.ts";
import { bitOf, letters } from "dough";
import { type Func, Param } from "../../ast/decl.ts";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import { type List, slice } from "../../ast/index.ts";
import { type Name, OfNameName } from "../../ast/name.ts";
import { nodeAsExpr, nodeEnclosingFunction, nodeEq, nodeFile, nodeFromExprExpr } from "../../ast/node.ts";
import { Stmt } from "../../ast/stmt.ts";
import { type Node, NodeKind, nodeForEachChild } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { OwnKeywords, ownKeywords } from "./no-extra-bind.ts";
import { type Fix, fixerInsertAfter, fixerInsertBefore, fixerRemove, fixerReplace } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import { type File, groupedExpr } from "../../runner.ts";
import { Reference, SemanticSymbol, referenceList, variables } from "../../semantic/index.ts";
import { lineOf } from "../../source.ts";
import { Span } from "../../span.ts";
import { HAS_KEYWORD_IN_TABLE } from "../../tables.ts";
import { type TokensToken, commentsExistBetween2, lastToken, skipTrivia, tokenBefore, tokensAfter, tokensIn } from "../../tokens/index.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { isParenthesised } from "../../utils/ast-utils.ts";
import { isNotClosingParenToken, isOpeningParenToken } from "../../utils/eslint-utils/token-predicate.ts";
import { isScript } from "../../utils/oxlint.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { BinOp, ExprTag, FnKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Require using arrow functions for callbacks. */
export class PreferArrowCallback implements Value {
  constructor(
    readonly allowNamedFunctions: boolean,
    readonly allowUnboundThis: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("prefer-arrow-callback", Kind.Suggestion).withFixable(Fixable.Code).reportsOnExit();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Fn]);
  }

  static new(options: Lasting<Json[]>): PreferArrowCallback {
    "use inline";
    const options2 = optionsObject(options, 0);
    return new PreferArrowCallback(objectBoolOr(options2, "allowNamedFunctions", false), objectBoolOr(options2, "allowUnboundThis", true));
  }

  start(given: File): Pinned<State> | null {
    return State.default();
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferArrowCallback, Pinned<State>>>): void {
    const func = e.asFn();
    if (func === null) return;
    if (func.kind() !== FnKind.Expr || func.isGenerator() || (this.allowNamedFunctions && func.getName() !== null)) return;
    const isOxlint = cx.base.file.language.isOxlint;
    const isLexicalThis2 = isCallbackWithLexicalThis(e, cx.state.values);
    let isLexicalThis: boolean;
    if (isLexicalThis2 !== null) isLexicalThis = isLexicalThis2;
    else if (isLexicalThis2 === null && isOxlint && e.isParenthesized() && isArgumentOfAwait(e)) isLexicalThis = false;
    else return;
    const isLexicalThis3 = isLexicalThis;
    const file = cx.base.file;
    const hasKeywordIn = cx.state.hasKeywordIn(file, e.span());
    const own = !hasKeywordIn
      ? pinned(OwnKeywords.default())
      : hasKeywordIn && isOxlint
        ? pinned(oxlintOwnKeywords(func))
        : pinned(ownKeywords(func, false));
    let holds: boolean = own.hasSuper || own.newTarget || (this.allowUnboundThis && own.this_ && !isLexicalThis3);
    if (!holds) {
      const name = func.symbol();
      if (name !== null) {
        const body = func.bodySpan();
        if (body !== null && isOxlint) {
          // oxlint only looks for the name in the body.
          const all = referenceList(name.file).ofVariable(name.index);
          const list = referenceList(name.file).all.all();
          holds = all.some(x => body.contains(new Reference(name.file, list[x]).span()));
        } else {
          const all = referenceList(name.file).ofVariable(name.index);
          referenceList(name.file).all.all();
          const ofVariable = referenceList(name.file).ofVariable(name.index);
          referenceList(name.file).all.all();
          holds = ofVariable.length > 0;
        }
      } else {
        holds = false;
      }
    }
    if (holds || usesArguments(func)) return;
    const gone = pinned(
      cx.report(e, PREFER_ARROW_CALLBACK).fix((fixer): Pinned<Vec<Pinned<Fix>>> | null => {
        // Without `.bind(this)` there's no telling what `this` should be.
        if ((!isLexicalThis3 && own.this_) || hasDuplicateParams(func) || func.thisParam() !== null) return null;
        if (isOxlint) {
          const fixerFixAsOxlint = fixAsOxlint(fixer, e, func, isLexicalThis3);
          return fixerFixAsOxlint !== null ? vecOf([fixerFixAsOxlint]) : null;
        }
        return fix(fixer, e, func, isLexicalThis3);
      }),
    );
    gone.drop();
  }
}

const PREFER_ARROW_CALLBACK: Message = Message.new("preferArrowCallback", "Unexpected function expression.");

export class State implements Value {
  constructor(
    readonly values: Inline<Pinned<AncestorMemo<Node>>>,
    /** The sorted start offsets of every `this`, `super` and `new.target` in the file, computed on first use. */
    public keywords: Pinned<Vec<u32>> | null,
  ) {}

  moved(): State {
    return new State(this.values.moved(), this.keywords);
  }

  static default(): State {
    return new State(AncestorMemo.default(), null);
  }

  /** True if there's a `this`, a `super` or a `new.target` in `span`. */
  hasKeywordIn(this: Pinned<State>, file: File, span: Span): boolean {
    if (this.keywords === null) {
      const starts = pinned(new Vec<u32>());
      for (const part of HAS_KEYWORD_IN_TABLE) {
        for (const item of file.exprsOf(part)) starts.push(groupedExpr(file, item).span().start);
      }
      sortPart(starts.room, 0, starts.length, (x, y) => orderOf(x, y));
      this.keywords = starts;
    }
    const keywords = this.keywords;
    const at = partitionPoint(keywords.room, 0, keywords.length, it => it < span.start);
    const first = at < keywords.length ? keywords.room[at] : null;
    return first !== null && first < span.end;
  }
}

/** Returns `child` if its parent, `parent`, can't evaluate to it. */
function isOutermostWithValue(child: Node, parent: Node): Node | null {
  const expr = nodeAsExpr(parent);
  const exprKind = expr !== null ? expr.kind() : null;
  let isValueOfParent: boolean;
  if (
    exprKind !== null &&
    exprKind.kind === ExprKindTag.Binary &&
    (exprKind.op === BinOp.And || exprKind.op === BinOp.Or || exprKind.op === BinOp.Nullish)
  ) {
    isValueOfParent = true;
  } else if (exprKind !== null && exprKind.kind === ExprKindTag.Cond) {
    // A conditional never evaluates to its test, but oxlint treats it as if it could.
    isValueOfParent = !nodeEq({ kind: NodeKind.Expr, value: exprKind.test }, child) || nodeFile(parent).language.isOxlint;
  } else if (exprKind !== null && exprKind.kind === ExprKindTag.Binary && exprKind.op === BinOp.Comma) {
    // oxlint also continues from the last expression of a sequence.
    isValueOfParent = nodeEq({ kind: NodeKind.Expr, value: exprKind.right }, child) && nodeFile(parent).language.isOxlint;
  } else {
    isValueOfParent = false;
  }
  return !isValueOfParent ? child : null;
}

/** ESLint's `getCallbackInfo`. Returns `null` if `function` isn't a callback, otherwise true if it has `.bind(this)`. */
function isCallbackWithLexicalThis(function_: Expr, values: Pinned<AncestorMemo<Node>>): boolean | null {
  let current = function_;
  let isLexicalThis: boolean | null = null;
  for (;;) {
    const astNodeNode = values.find(nodeFromExprExpr(current), isOutermostWithValue);
    if (astNodeNode === null) return null;
    const expr = nodeAsExpr(astNodeNode);
    if (expr === null) return null;
    current = expr;
    const parent = nodeAsExpr(current.parent());
    if (parent === null) return null;
    const kind = parent.kind();
    matched: {
      let call: Call;
      switch (kind.kind) {
        case ExprKindTag.Dot: {
          const { obj, name } = kind;
          if (obj.eq2(current) && name.name.is("bind")) break matched;
          return null;
        }
        case ExprKindTag.Index: {
          const { obj, index } = kind;
          if (obj.eq2(current) && index.isIdent("bind")) break matched;
          return null;
        }
        case ExprKindTag.Call:
          call = kind.value;
          break;
        case ExprKindTag.New:
          call = kind.value;
          break;
        default:
          return null;
      }
      // Upstream treats `[bind]` like `.bind`.
      return !call.callee().eq2(current) ? (isLexicalThis ?? false) : null;
    }
    const bound = nodeAsExpr(parent.parent());
    if (bound === null) return null;
    const call = bound.asCall();
    if (!(call !== null && call.callee().eq2(parent))) return null;
    // Only the first `.bind()` counts.
    if (isLexicalThis === null) {
      const args = call.args();
      isLexicalThis = args.getLen(Expr) === 1 && isSomeAnd(args.first(Expr), expr => expr.tag() === ExprTag.This);
    }
    current = bound;
  }
}

/** oxlint's `ScopeScanner`: it only scans the body, and skips any class in it. */
function oxlintOwnKeywords(func: Func): OwnKeywords {
  const found = pinned(OwnKeywords.default());
  const bodyStatements = func.bodyStatements();
  const all: Lasting<List<Stmt>[]> = bodyStatements !== null ? [bodyStatements] : [];
  const pending = pinned(new Vec<Node>());
  for (const part of all) {
    for (const stmt of part.each(Stmt)) pending.push({ kind: NodeKind.Stmt, value: stmt });
  }
  while (pending.length > 0) {
    const node = pending.pop();
    switch (node.kind) {
      case NodeKind.Expr:
        if (found.note(node.value)) continue;
        break;
      case NodeKind.Class:
        continue;
      case NodeKind.Func: {
        const inner = node.value;
        if (!inner.isArrow()) continue;
        break;
      }
    }
    nodeForEachChild(node, child => {
      pending.push(child);
    });
  }
  return found.moved();
}

/**
 * In a file that oxc parses as a script, the `await` of a top-level `await (function () {})()` is a function that's
 * called with `function`.
 */
function isArgumentOfAwait(function_: Expr): boolean {
  let leftmost = function_;
  for (;;) {
    const leftmostParent = leftmost.parent();
    if (leftmostParent.kind !== NodeKind.Expr) break;
    const parent = leftmostParent.value;
    const kind = parent.kind();
    let isLeftmostOfParent: boolean;
    switch (kind.kind) {
      case ExprKindTag.Await:
        return isScript(function_.file) && nodeEnclosingFunction({ kind: NodeKind.Expr, value: parent }) === null;
      case ExprKindTag.Call:
        isLeftmostOfParent = kind.value.callee().eq2(leftmost);
        break;
      case ExprKindTag.Dot:
        isLeftmostOfParent = kind.obj.eq2(leftmost);
        break;
      case ExprKindTag.Index:
        isLeftmostOfParent = kind.obj.eq2(leftmost);
        break;
      default:
        isLeftmostOfParent = false;
    }
    if (!isLeftmostOfParent || parent.isParenthesized()) return false;
    leftmost = parent;
  }
  return false;
}

/** Returns the name of a parameter that's just an identifier. */
function simpleName(param: Param): Name | null {
  const name = param.default() === null && !param.isRest() ? param.pat().asIdent() : undefined;
  return name !== undefined ? name : null;
}

/** ESLint's `hasDuplicateParams`. */
function hasDuplicateParams(func: Func): boolean {
  const names = pinned(HashSet.default2<Name, typeof OfNameName>(OfNameName));
  let hasDuplicate: boolean = false;
  for (const param of func.params().each(Param)) {
    const name = simpleName(param);
    if (name !== null) {
      const more = !names.insert(name);
      hasDuplicate ||= more;
    } else {
      return false;
    }
  }
  return hasDuplicate;
}

function usesArguments(func: Func): boolean {
  const scope = func.scope();
  if (scope === null) return false;
  const rangeOfScope = variables(scope.file).rangeOfScope(scope.id);
  const file = scope.file;
  const [from2, end]: [usize, usize] = variables(file).rangeOfScope(scope.id);
  const first = from2 < end ? SemanticSymbol.at(file, from2 >>> 0) : null;
  if (first === null) return false;
  if (!first.isImplicitArguments()) return false;
  const all = referenceList(first.file).ofVariable(first.index);
  referenceList(first.file).all.all();
  const ofVariable = referenceList(first.file).ofVariable(first.index);
  referenceList(first.file).all.all();
  return ofVariable.length > 0;
}

function fix(fixer: File, e: Expr, func: Func, isLexicalThis: boolean): Pinned<Vec<Pinned<Fix>>> | null {
  const iterator = pinned(tokensIn(fixer, e));
  let functionToken: TokensToken | null = null;
  let count = 0;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (!(count++ >= bitOf(func.isAsync()))) continue;
    functionToken = next;
    break;
  }
  if (functionToken === null) return null;
  const iterator2 = pinned(tokensAfter(fixer, functionToken));
  let token: TokensToken | null = null;
  for (let next = iterator2.next(); next !== null; next = iterator2.next()) {
    if (isOpeningParenToken(next)) {
      token = next;
      break;
    }
  }
  const leftParen = token;
  if (leftParen === null) return null;
  if (func.isAsync() && lineOf(fixer, functionToken.raw.end) < lineOf(fixer, leftParen.raw.start)) return null;
  const fixes = pinned(roomy<Pinned<Fix>>(6));
  let replaced = e;
  if (isLexicalThis) {
    // `(foo || function(){}).bind(this)` isn't fixed.
    const it = nodeAsExpr(e.parent());
    if (it === null) return null;
    const tag = it.tag();
    const member = tag === ExprTag.Dot || tag === ExprTag.Index ? it : null;
    if (member === null) return null;
    const call = nodeAsExpr(member.parent());
    if (call === null) return null;
    const iterator = pinned(tokensAfter(fixer, e));
    let token: TokensToken | null = null;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (isNotClosingParenToken(next)) {
        token = next;
        break;
      }
    }
    if (token === null) return null;
    const last = lastToken(fixer, call);
    if (last === null) return null;
    if (isParenthesised(member) || commentsExistBetween2(fixer, token, last)) return null;
    fixes.push(pinned(fixerRemove(fixer, Span.new(token.raw.start, last.raw.end))));
    replaced = call;
  }
  const bodySpan = func.bodySpan();
  if (bodySpan === null) return null;
  const beforeBody = tokenBefore(fixer, Span.empty(bodySpan.start));
  if (beforeBody === null) return null;
  if (commentsExistBetween2(fixer, functionToken, leftParen)) {
    fixes.push(pinned(fixerRemove(fixer, functionToken)));
    const name = func.getName();
    if (name !== null) fixes.push(pinned(fixerRemove(fixer, name)));
  } else {
    fixes.push(pinned(fixerRemove(fixer, Span.new(functionToken.raw.start, leftParen.raw.start))));
  }
  fixes.push(pinned(fixerInsertAfter(fixer, beforeBody, " =>")));
  // `foo || () => {}` is invalid syntax. ESLint has a `ChainExpression` around a chain.
  let isInCallOrConditional = !replaced.isChainRoot();
  if (isInCallOrConditional) {
    const expr = nodeAsExpr(replaced.parent());
    const exprTag = expr !== null ? expr.tag() : null;
    isInCallOrConditional = exprTag !== null && (exprTag === ExprTag.Call || exprTag === ExprTag.Cond);
  }
  if (!isInCallOrConditional && !isParenthesised(replaced) && !isParenthesised(e)) {
    fixes.push(pinned(fixerInsertBefore(fixer, replaced, "(")));
    fixes.push(pinned(fixerInsertAfter(fixer, replaced, ")")));
  }
  return fixes;
}

/** oxlint's `buildFix`: replaces the whole function, or `function () {}.bind(this)`, with the arrow function. */
function fixAsOxlint(fixer: File, e: Expr, func: Func, isLexicalThis: boolean): Pinned<Fix> | null {
  const params = func.paramsSpan();
  if (params === null) return null;
  const body = func.bodySpan();
  if (body === null) return null;
  // `: T`
  const returnType = func.returnType();
  const returnType2 = returnType !== null ? Span.new(skipTrivia(fixer.hir.text, params.end), returnType.outerSpan().end) : null;
  const bytes = func.isAsync() ? letters("async ") : NOTHING;
  const span = func.typeParams().angleBracketsSpan2();
  const arrow = span !== null ? slice(fixer, span) : NOTHING;
  const arrow2 = slice(fixer, params);
  const arrow3 = returnType2 !== null ? slice(fixer, returnType2) : NOTHING;
  const arrow4 = slice(fixer, Span.new((returnType2 ?? params).end, body.end));
  let replaced: Expr;
  if (isLexicalThis) {
    const it = nodeAsExpr(e.parent());
    if (it === null) return null;
    const tag = it.tag();
    const member = tag === ExprTag.Dot || tag === ExprTag.Index ? it : null;
    if (member === null) return null;
    const expr = nodeAsExpr(member.parent());
    if (expr === null) return null;
    replaced = expr;
  } else {
    replaced = e;
  }
  const expr = nodeAsExpr(replaced.parent());
  const exprTag = expr !== null ? expr.tag() : null;
  const isInCallOrConditional = exprTag !== null && (exprTag === ExprTag.Call || exprTag === ExprTag.New || exprTag === ExprTag.Cond);
  if (isInCallOrConditional || replaced.isParenthesized()) {
    const all = pinned(new Buf());
    for (const item of [bytes, arrow, arrow2, arrow3, letters(" =>"), arrow4] as const) all.add(item);
    return fixerReplace<Expr, Pinned<Buf>>(fixer, replaced, all);
  }
  const all = pinned(new Buf());
  for (const item of [bytes, arrow, arrow2, arrow3, letters(" =>"), arrow4] as const) all.add(item);
  return fixerReplace<Expr, Pinned<Buf>>(fixer, replaced, concat(letters("("), all.bytes(), letters(")")));
}
