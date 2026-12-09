"use on demand";
"use among threads";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { type Func, KeyKindTag, type Member, Modifier } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { List } from "../../ast/index.ts";
import { Stmt } from "../../ast/stmt.ts";
import { type Node, NodeKind, nodeChildren, nodeForEachChild } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerRemove } from "../../fix.ts";
import { getInnerExpression } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { type TokensToken, commentsExistBetween2, lastToken, tokensAfter } from "../../tokens/index.ts";
import { isSpecificMemberAccess } from "../../utils/ast-utils.ts";
import { isNotClosingParenToken } from "../../utils/eslint-utils/token-predicate.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag, FLAGS_ABSTRACT, FLAGS_ACCESSOR, FnKind, MemberKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const BIND_BIT: u32 = bitOfName("bind");

/** Disallow unnecessary calls to `.bind()`. */
export class NoExtraBind implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-extra-bind", Kind.Suggestion).withFixable(Fixable.Code).reportsOnExit();
  }

  static get ON(): Pinned<On> {
    return On.new().methodCalls(["bind"]);
  }

  static new(given: Lasting<Json[]>): NoExtraBind {
    return new NoExtraBind();
  }

  start(file: File): true | null {
    return mentionsBit(file, BIND_BIT) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoExtraBind>>): void {
    const call = e.asCall();
    if (call === null) return;
    const member = call.callee();
    const function_ = member.object();
    if (function_ === null) return;
    // oxlint looks through `as T` and the like.
    const isOxlint = cx.base.file.language.isOxlint;
    const func = (isOxlint ? getInnerExpression(function_) : function_).asFn();
    if (func === null) return;
    const name = member.memberName();
    const index = member.index();
    let property: Span;
    if (name !== null) property = name.span();
    else if (name === null && index !== null) property = index.span();
    else return;
    const argument = call.args().first(Expr);
    const len = call.args().getLen(Expr);
    if (!(argument !== null && len === 1)) return;
    if (
      argument.tag() === ExprTag.Spread ||
      !isSpecificMemberAccess(member, null, "bind") ||
      (!func.isArrow() && (isOxlint ? bodyContainsThisForOxlint(func) : pinned(ownKeywords(func, true)).this_))
    )
      return;
    const gone = pinned(
      cx.report(property, UNEXPECTED).fix(fixer => {
        const isFixable = isSideEffectFree(argument) && function_.tag() === ExprTag.Fn;
        const fix2 = isFixable ? fix(fixer, e, member, function_) : undefined;
        return fix2 !== undefined ? fix2 : null;
      }),
    );
    gone.drop();
  }
}

const UNEXPECTED: Message = Message.new("unexpected", "The function binding is unnecessary.");

/** The keywords that would change meaning if a function became an arrow function. */
export class OwnKeywords implements Value {
  constructor(
    public this_: boolean,
    public hasSuper: boolean,
    public newTarget: boolean,
  ) {}

  moved(): OwnKeywords {
    return new OwnKeywords(this.this_, this.hasSuper, this.newTarget);
  }

  static default(): OwnKeywords {
    return new OwnKeywords(false, false, false);
  }

  /** Records `e` if it's one of them. Returns whether it is. */
  note(this: Pinned<OwnKeywords>, e: Expr): boolean {
    switch (e.tag()) {
      case ExprTag.This:
        this.this_ = true;
        break;
      case ExprTag.Super:
        this.hasSuper = true;
        break;
      case ExprTag.NewTarget:
        this.newTarget = true;
        break;
      default:
        return false;
    }
    return true;
  }
}

/** True for a class field, whose type and initializer are in a `PropertyDefinition` in ESLint. */
function isPropertyDefinition(member: Member): boolean {
  return member.kind() === MemberKind.Property && !member.isSignature() && (member.flags() & (FLAGS_ACCESSOR | FLAGS_ABSTRACT)) === 0;
}

/**
 * Finds the `this`, `super` and `new.target` in `func`, skipping nested functions that aren't arrow functions. With
 * `classScopes`, also skips field initializers and static blocks of nested classes.
 */
export function ownKeywords(func: Func, classScopes: boolean): OwnKeywords {
  const found = pinned(OwnKeywords.default());
  const pending = pinned(nodeChildren({ kind: NodeKind.Func, value: func }));
  while (pending.length > 0) {
    const node = pending.pop();
    switch (node.kind) {
      case NodeKind.Expr: {
        const e = node.value;
        if (e.tag() === ExprTag.This && e.isJsxTagName()) continue;
        if (found.note(node.value)) continue;
        break;
      }
      case NodeKind.Func: {
        const inner = node.value;
        if (inner.kind() === FnKind.StaticBlock && !classScopes) {
          // In ESLint the `this` of `<this.a />` is a name.
          nodeForEachChild(node, child => {
            pending.push(child);
          });
          continue;
        }
        const nodeInner = node.value;
        if (!nodeInner.isArrow() && nodeInner.hasBody()) continue;
        break;
      }
      case NodeKind.Member: {
        const member = node.value;
        if (classScopes && isPropertyDefinition(member)) {
          // The decorators and the key are evaluated outside.
          for (const modifier of member.modifiers().each(Modifier)) {
            const decorator = modifier.decorator();
            if (decorator === null) continue;
            pending.push({ kind: NodeKind.Expr, value: decorator });
          }
          const key = member.key();
          const keyKind = key !== null ? key.kind : null;
          if (keyKind !== null && keyKind.kind === KeyKindTag.Computed) {
            const key = keyKind.value;
            pending.push({ kind: NodeKind.Expr, value: key });
          }
          continue;
        }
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
 * oxlint's `function_body_contains_this`: it only looks in the body. It counts a JSX element name and the fields and
 * static blocks of classes, but not types.
 */
function bodyContainsThisForOxlint(func: Func): boolean {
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
        if (node.value.tag() === ExprTag.This) return true;
        break;
      case NodeKind.Type:
        continue;
      case NodeKind.Func: {
        const inner = node.value;
        if (!inner.isArrow() && inner.kind() !== FnKind.StaticBlock) continue;
        break;
      }
    }
    nodeForEachChild(node, child => {
      pending.push(child);
    });
  }
  return false;
}

/** ESLint's `isSideEffectFree`. */
function isSideEffectFree(e: Expr): boolean {
  const kind = e.kind();
  switch (kind.kind) {
    case ExprKindTag.String:
    case ExprKindTag.Number:
    case ExprKindTag.BigInt:
    case ExprKindTag.Regex:
    case ExprKindTag.True:
    case ExprKindTag.False:
    case ExprKindTag.Null:
    case ExprKindTag.Ident:
    case ExprKindTag.This:
      return true;
    case ExprKindTag.Fn: {
      const func = kind.value;
      return !func.isArrow();
    }
    default:
      return false;
  }
}

/** Removes `.bind` and `(argument)`. There can be closing parentheses between the two. */
function fix(fixer: File, call: Expr, member: Expr, function_: Expr): [Pinned<Fix>, Pinned<Fix>] | null {
  const iterator = pinned(tokensAfter(fixer, function_));
  let first: TokensToken | null = null;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (isNotClosingParenToken(next)) {
      first = next;
      break;
    }
  }
  if (first === null) return null;
  const iterator2 = pinned(tokensAfter(fixer, member));
  let token: TokensToken | null = null;
  for (let next = iterator2.next(); next !== null; next = iterator2.next()) {
    if (isNotClosingParenToken(next)) {
      token = next;
      break;
    }
  }
  if (token === null) return null;
  const fixerLastToken = lastToken(fixer, call);
  if (fixerLastToken === null) return null;
  if (commentsExistBetween2(fixer, first, fixerLastToken)) return null;
  return [
    pinned(fixerRemove(fixer, Span.new(first.raw.start, member.span().end))),
    pinned(fixerRemove(fixer, Span.new(token.raw.start, call.span().end))),
  ];
}
