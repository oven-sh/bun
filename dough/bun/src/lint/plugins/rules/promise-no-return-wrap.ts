"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import type { Func } from "../../ast/decl.ts";
import { type Call, Expr } from "../../ast/expr.ts";
import { nodeAsExpr, nodeAsFunc } from "../../ast/node.ts";
import { StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { getInnerExpression, isGlobalReference } from "../../oxlint/ast-util.ts";
import { isPromise } from "../oxlint/promise.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { REJECT_BIT, PROMISE_BIT } from "../../tables.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { Chain, ExprTag, FnKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const RESOLVE_BIT: u32 = bitOfName("resolve");

/** Prevents unnecessary wrapping of return values in promises with `Promise.resolve` or `Promise.reject`. */
export class NoReturnWrap implements Value {
  constructor(readonly allowReject: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Promise, "no-return-wrap", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().methodCalls(["resolve", "reject"]);
  }

  static new(options: Lasting<Json[]>): NoReturnWrap {
    "use inline";
    return new NoReturnWrap(objectBoolOr(optionsObject(options, 0), "allowReject", false));
  }

  start(file: File): State | null {
    return mentionsBit(file, PROMISE_BIT) && (mentionsBit(file, RESOLVE_BIT) || (!this.allowReject && mentionsBit(file, REJECT_BIT)))
      ? State.default()
      : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoReturnWrap, State>>): void {
    const call = e.asCall();
    const message = call !== null ? this.checkForResolveReject(call) : null;
    if (message === null) return;
    // In oxlint's AST a parenthesized expression or an optional chain isn't a call.
    if (e.isParenthesized() || e.chain() !== Chain.No) return;
    // It has to be what a function expression or an arrow function returns ..
    const parent = e.parent();
    let func: Func | null;
    if (parent.kind === NodeKind.Func) {
      func = parent.value;
    } else if (parent.kind === NodeKind.Stmt && parent.value.tag() === StmtTag.Return) {
      const parent2 = parent.value;
      func = cx.state.functions.find({ kind: NodeKind.Stmt, value: parent2 }, (given: Node, ancestor: Node): Func | null =>
        nodeAsFunc(ancestor),
      );
    } else {
      func = null;
    }
    let func2: Func | null;
    if (func !== null) {
      const kind = func.kind();
      func2 = kind === FnKind.Expr || kind === FnKind.Arrow ? func : null;
    } else {
      func2 = null;
    }
    const node = func2 !== null ? func2.owner() : null;
    if (!(node !== null && node.kind === NodeKind.Expr)) return;
    const callback = node.value;
    // .. and that function has to be an argument of a promise method call, or of a call inside one.
    const callExpr = callWithCallback(callback);
    if (callExpr === null) return;
    const isInsidePromiseCb = (given: Node, ancestor: Node): true | null => {
      const it = nodeAsExpr(ancestor);
      let expr2: Expr | null;
      if (it !== null) {
        const callExpr = it.asCall();
        expr2 = callExpr !== null && isPromise(callExpr) !== null ? it : null;
      } else {
        expr2 = null;
      }
      return expr2 !== null || null;
    };
    const callExprCall = callExpr.asCall();
    if (
      (callExprCall !== null && isPromise(callExprCall) !== null) ||
      cx.state.promises.find({ kind: NodeKind.Expr, value: callExpr }, isInsidePromiseCb) !== null
    ) {
      // oxlint runs the rule on the call that takes the callback.
      cx.report(e, message).calledWith(callExpr).drop();
    }
  }

  /** Returns the message if the call is to the global `Promise.resolve` or `Promise.reject`. */
  checkForResolveReject(callExpr: Call): Message | null {
    const callee = callExpr.callee();
    const memberName = callee.memberName();
    if (memberName === null) return null;
    const bytes = memberName.bytes();
    let message: Message;
    if (isText(bytes, "resolve")) message = RESOLVE;
    else if (isText(bytes, "reject") && !this.allowReject) message = REJECT;
    else return null;
    const calleeObject = callee.object();
    if (calleeObject === null) return null;
    const obj = getInnerExpression(calleeObject);
    return obj.isIdent("Promise") && !callee.isParenthesized() && isGlobalReference(obj) ? message : null;
  }
}

const RESOLVE: Message = Message.new("", "Avoid wrapping return values in Promise.resolve");
const REJECT: Message = Message.new("", "Expected throw instead of Promise.reject");

export class State implements Value {
  constructor(
    /** Caches a node's enclosing function. */
    readonly functions: Pinned<AncestorMemo<Func>>,
    /** Caches whether a node is inside a promise method call. */
    readonly promises: Pinned<AncestorMemo<true>>,
  ) {}

  static default(): State {
    "use inline";
    return new State(AncestorMemo.default(), AncestorMemo.default());
  }
}

/** Returns the call that `e` is an argument of. */
function callWithArgument(e: Expr): Expr | null {
  const it = nodeAsExpr(e.parent());
  if (it !== null) {
    const call = it.asCall();
    return call !== null && !call.callee().eq2(e) ? it : null;
  }
  return null;
}

/** Returns the expression around `e` and any `as T`, `!` .. that follow it. */
function outerExpression(e: Expr): Expr | null {
  const expr = nodeAsExpr(e.parent());
  if (expr === null) return null;
  let parent = expr;
  for (;;) {
    const tag = parent.tag();
    let holds: boolean;
    switch (tag) {
      case ExprTag.As:
      case ExprTag.AsConst:
      case ExprTag.Satisfies:
      case ExprTag.NonNull:
      case ExprTag.Instantiation:
        holds = true;
        break;
      default:
        holds = false;
    }
    if (!holds) break;
    const expr = nodeAsExpr(parent.parent());
    if (expr === null) return null;
    parent = expr;
  }
  return parent;
}

/** Returns the `object.name(..)` call on `object`, and whether it's `object.bind(this)`. */
function methodCallOn(object: Expr): [Expr, boolean] | null {
  const it = outerExpression(object);
  if (!(it !== null && it.tag() === ExprTag.Dot && !it.isPrivateMember())) return null;
  const callExpr = outerExpression(it);
  if (callExpr === null) return null;
  const call = callExpr.asCall();
  if (!(call !== null && getInnerExpression(call.callee()).eq2(it))) return null;
  const args = call.args().first(Expr);
  const isThisArg = args !== null && args.tag() === ExprTag.This && !args.isParenthesized();
  return [callExpr, isThisArg && it.memberName()?.name.is("bind") === true];
}

/** Returns the call that takes `callback`, `callback.bind(this)` or `callback.a().bind(this)` as an argument. */
function callWithCallback(callback: Expr): Expr | null {
  const callExpr = callWithArgument(callback);
  if (callExpr !== null) return callExpr;
  const methodCall = methodCallOn(callback);
  if (!(methodCall !== null && methodCall[0].chain() === Chain.No)) return null;
  const [first, isBound] = methodCall;
  if (isBound) {
    const callExpr = callWithArgument(first);
    if (callExpr !== null) return callExpr;
  }
  // In that last form only parentheses are allowed around the function.
  const expr = nodeAsExpr(callback.parent());
  if (!(expr !== null && expr.tag() === ExprTag.Dot)) return null;
  const callOn = methodCallOn(first);
  if (!(callOn !== null && callOn[0].chain() === Chain.No)) return null;
  const [second, callOnIsBound] = callOn;
  const call = callWithArgument(second);
  return call !== null && callOnIsBound ? call : null;
}
