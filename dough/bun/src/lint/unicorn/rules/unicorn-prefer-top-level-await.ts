"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { Func } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import { type Node, NodeKind, getValueOfNode } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { getInnerExpression, isMethodCall } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  type Declaration,
  DeclarationTag,
  Reference,
  declarationNode,
  newDeclaration,
  referenceList,
  variables,
} from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { outermostWrapperAndParent } from "../unicorn.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { ExprTag, VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const PROMISE_METHODS: [string, string, string] = ["then", "catch", "finally"];
const NARROW_TABLE_18: Lasting<string[]> = [PROMISE_METHODS[0], PROMISE_METHODS[1], PROMISE_METHODS[2]];
const NARROW_TABLE_18_BITS: Lasting<u32[]> = bitsOfNames(NARROW_TABLE_18);

/** Prefer top-level await over top-level promises and async function calls. */
export class PreferTopLevelAwait implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-top-level-await", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return PREFER_TOP_LEVEL_AWAIT_ON;
  }

  static new(given: Lasting<Json[]>): PreferTopLevelAwait {
    return new PreferTopLevelAwait();
  }

  /** Listens to calls of `then`, `catch` and `finally`, and of the names declared with an `async` function. */
  narrow(file: File): On {
    const on = pinned(On.new());
    let on2 = on;
    let hasAsyncFunction: boolean = false;
    const end = file.hir.fns.length;
    for (let i = 0; i < end; i++) {
      const it = Func.fromRaw(file, i >>> 0);
      if (!it.isInTree()) continue;
      if (!(it.isAsync() && !it.isGenerator())) continue;
      hasAsyncFunction = true;
      const name = it.getName();
      if (name !== null) on2 = on2.functionCall(name.bytes());
      const owner = it.owner();
      if (owner.kind !== NodeKind.Expr) continue;
      const function_ = owner.value;
      const wrapperAndParent = outermostWrapperAndParent(function_);
      if (wrapperAndParent !== null && wrapperAndParent[1].kind === NodeKind.VarDecl) {
        const varDecl = getValueOfNode(wrapperAndParent[1]);
        const name = varDecl.pat().asIdent();
        if (name !== null) {
          on2 = on2.functionCall(name.bytes());
        } else {
          // A pattern could declare any name.
          return PREFER_TOP_LEVEL_AWAIT_ON.copy();
        }
      }
    }
    if (hasAsyncFunction || NARROW_TABLE_18_BITS.some(x => mentionsBit(file, x))) return on2.methodCalls(NARROW_TABLE_18);
    return On.new();
  }

  start(given: File): State | null {
    return State.default();
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferTopLevelAwait, State>>): void {
    const callExpr = e.asCall();
    if (callExpr === null) return;
    const callee = callExpr.callee();
    let message: Message;
    if (isPromiseMethod(callee)) message = OVER_PROMISE_CHAIN;
    else if (isAsyncFunction(callee)) message = OVER_ASYNC_IIFE;
    else if (callee.tag() === ExprTag.Ident && !callee.isParenthesized()) message = OVER_ASYNC_FUNCTION_CALL;
    else return;
    if (cx.state.bodies.find({ kind: NodeKind.Expr, value: e }, isBody) !== null || isHandled(e)) return;
    if (callee.tag() !== ExprTag.Ident || isOnlyReferenceToAsyncFunction(callee)) cx.report(e, message).drop();
  }
}

const OVER_PROMISE_CHAIN: Message = Message.new("", "Prefer top-level await over using a promise chain.");
const OVER_ASYNC_IIFE: Message = Message.new("", "Prefer top-level await over using an async IIFE.");
const OVER_ASYNC_FUNCTION_CALL: Message = Message.new("", "Prefer top-level await over an async function call.");

export class State implements Value {
  constructor(
    /** Caches which nodes are in the body of a function or a class, or anywhere in an arrow function. */
    readonly bodies: Pinned<AncestorMemo<true>>,
  ) {}

  static default(): State {
    return new State(AncestorMemo.default());
  }
}

const PREFER_TOP_LEVEL_AWAIT_ON: Pinned<On> = On.new().withExprs([ExprTag.Call]);

/** `a.then`, `a.catch` or `a.finally`, not parenthesized. */
function isPromiseMethod(e: Expr): boolean {
  return !e.isParenthesized() && !e.isPrivateMember() && e.memberName()?.name.isAny(NARROW_TABLE_18) === true;
}

/** A function expression that's `async` and not a generator. */
function isAsyncFunction(e: Expr): boolean {
  const it = getInnerExpression(e).asFn();
  return it !== null && it.isAsync() && !it.isGenerator();
}

function isBody(child: Node, parent: Node): true | null {
  // A parameter's default isn't in the function's body.
  if ((parent.kind === NodeKind.Func && child.kind === NodeKind.Stmt) || (parent.kind === NodeKind.Class && child.kind === NodeKind.Member))
    return true;
  if (parent.kind === NodeKind.Func) {
    const func = parent.value;
    if (func.isArrow()) return true;
  }
  return null;
}

/**
 * True if it's awaited, if the expression that uses it is reported instead, or if it's passed to `Promise.all()` and
 * the like.
 */
function isHandled(e: Expr): boolean {
  const parent2 = e.parent();
  if (parent2.kind !== NodeKind.Expr) return false;
  const parent = parent2.value;
  if (!e.isParenthesized()) {
    // `e.then()`
    if (isPromiseMethod(parent)) {
      const parent2 = parent.parent();
      if (parent2.kind === NodeKind.Expr && parent2.value.asCall()?.callee().eq2(parent) === true) return true;
    }
    // `Promise.all([e])`
    if (parent.tag() === ExprTag.Array && !parent.isParenthesized()) {
      const expr = nodeAsExpr(parent.parent());
      const call = expr !== null ? expr.asCall() : null;
      if (call !== null && isMethodCall(call, ["Promise"], ["all", "allSettled", "any", "race"], 1, 1)) return true;
    }
  }
  // `await e`, `await e.a.b`, `await (e as T)`
  let at = parent;
  for (;;) {
    const tag = at.tag();
    let isTransparent: boolean;
    switch (tag) {
      case ExprTag.As:
      case ExprTag.AsConst:
        isTransparent = !at.isAngleBracketAssertion();
        break;
      case ExprTag.Satisfies:
        isTransparent = true;
        break;
      case ExprTag.Dot:
        isTransparent = !at.isPrivateMember();
        break;
      default:
        return (tag as ExprTag) === ExprTag.Await;
    }
    const parent = at.parent();
    if (parent.kind === NodeKind.Expr && isTransparent) at = parent.value;
    else return false;
  }
}

/**
 * `ident` is an identifier. True if it's the only reference to its symbol, which is an `async` function or a `const`
 * initialized with one.
 */
function isOnlyReferenceToAsyncFunction(ident: Expr): boolean {
  const symbol = ident.symbol();
  if (symbol === null) return false;
  // oxlint doesn't count the name in the declaration as a reference.
  const all = referenceList(symbol.file).ofVariable(symbol.index);
  referenceList(symbol.file).all.all();
  const ofVariable = referenceList(symbol.file).ofVariable(symbol.index);
  const rawReferences = referenceList(symbol.file).all.all();
  let found: Reference | null = null;
  let count = 0;
  for (const item of ofVariable) {
    const it = new Reference(symbol.file, rawReferences[item]);
    if (!(!it.isJsxPragma() && it.node().kind !== NodeKind.Pat)) continue;
    if (!(count++ >= 1)) continue;
    found = it;
    break;
  }
  if (found !== null) return false;
  const file = symbol.file;
  const variable = symbol.variable();
  const decls: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
  const symbolFile = symbol.file;
  const symbolVariable = symbol.variable();
  const decls2: Lasting<Decl[]> = symbolVariable !== null ? variables(symbolFile).declarationsOf(symbolVariable) : [];
  let declaration: Declaration | null = null;
  for (const item of decls2) {
    declaration = newDeclaration(symbolFile, item);
    break;
  }
  if (declaration !== null && declaration.kind === DeclarationTag.Fn) {
    const func = declaration.value;
    return func.isAsync() && !func.isGenerator();
  }
  if (declaration !== null && declaration.kind === DeclarationTag.Var) {
    const node2 = declarationNode(declaration);
    if (node2 !== null && node2.kind === NodeKind.VarDecl) {
      const varDecl = node2.value;
      if (varDecl.varKind() === VarKind.Const) {
        const init = varDecl.init();
        if (init !== null && isAsyncFunction(init)) return true;
      }
    }
    return false;
  }
  return false;
}
