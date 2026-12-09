"use on demand";
"use among threads";
import { type Bytes, isAsciiAlphanumeric, isSame, kept } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { rsplitOnceChar } from "../../../bun-core/string/immutable.ts";
import type { Func } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Iter, List } from "../../ast/index.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { optionsGet } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { asFunction_AstNodeNode } from "../../utils/ast-utils.ts";
import { BinOp, ExprTag, FnKind } from "../../../sema/hir.ts";
import { type Json, jsonAsArray, jsonAsStr } from "../../../sema/json.ts";

/** Require `return` statements after callbacks. */
export class CallbackReturn implements Value {
  constructor(
    readonly callbacks: Inline<Pinned<Vec<Bytes>>>,
    /** Matches the calls whose callee could be one of them. */
    readonly on: Inline<Pinned<On>>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("callback-return", Kind.Suggestion).deprecated();
  }

  static get ON(): Pinned<On> {
    return CALLBACK_RETURN_ON;
  }

  static new(options: Lasting<Json[]>): CallbackReturn {
    const json = optionsGet(options, 0);
    const names = json !== null ? jsonAsArray(json) : null;
    let callbacks: Pinned<Vec<Bytes>>;
    if (names !== null) {
      const all = pinned(new Vec<Bytes>());
      for (const name of names) {
        const str = jsonAsStr(name);
        if (str === null) continue;
        all.push(kept(str));
      }
      callbacks = all;
    } else {
      const all: Lasting<Bytes[]> = [letters("callback"), letters("cb"), letters("next")];
      const vec = pinned(new Vec<Bytes>());
      vec.reserve(3);
      for (const item of [letters("callback"), letters("cb"), letters("next")] as const) vec.push(kept(item));
      callbacks = vec;
    }
    let on: Pinned<On> = On.new();
    for (const callback of callbacks.all()) {
      const parts = rsplitOnceChar(callback, ch("."));
      let on2: Pinned<On>;
      if (parts === null && callback.length !== 0 && callback.every(x => isAsciiAlphanumeric(x) || x === 95 || x === 36)) {
        on2 = on.functionCall(callback);
      } else {
        done2: {
          if (parts !== null) {
            const name = parts[1];
            if (name.length !== 0 && name.every(x => isAsciiAlphanumeric(x) || x === 95 || x === 36)) {
              on2 = on.methodCall(name);
              break done2;
            }
          }
          on2 = CALLBACK_RETURN_ON.copy();
        }
      }
      on = on2;
    }
    return new CallbackReturn(callbacks.moved(), on.copy());
  }

  narrow(this: Pinned<CallbackReturn>, given: File): On {
    return this.on.copy();
  }

  start(this: Pinned<CallbackReturn>, given: File): Pinned<State> | null {
    return State.default();
  }

  onExpr(this: Pinned<CallbackReturn>, e: Expr, cx: Pinned<Cx<Pinned<CallbackReturn>, Pinned<State>>>): void {
    const call = e.asCall();
    if (call === null) return;
    const callee = call.callee();
    const tag = callee.tag();
    if (!(tag === ExprTag.Ident || tag === ExprTag.Dot || tag === ExprTag.Index)) return;
    const text = callee.text();
    if (!this.callbacks.all().some(x => isSame(x, text)) || !containsOnlyIdentifiers(callee)) return;
    const enclosing = cx.state.enclosing.find({ kind: NodeKind.Expr, value: e }, (child, ancestor) => {
      if (ancestor.kind === NodeKind.Stmt) {
        const statement = ancestor.value;
        const kind = statement.kind();
        if (kind.kind === StmtKindTag.Return) return { kind: EnclosingKind.Returned };
        if (kind.kind === StmtKindTag.Block) {
          const body = kind.value;
          return { kind: EnclosingKind.Block, first: body, second: false };
        }
        return null;
      }
      if (ancestor.kind === NodeKind.Func) {
        const func = ancestor.value;
        const body = func.bodyStatements();
        if (child.kind === NodeKind.Stmt && body !== null && func.kind() !== FnKind.StaticBlock) {
          return { kind: EnclosingKind.Block, first: body, second: true };
        }
        if (func.isArrow()) return { kind: EnclosingKind.Returned };
        return null;
      }
      return null;
    });
    if (enclosing !== null && enclosing.kind === EnclosingKind.Returned) return;
    if (enclosing !== null && enclosing.kind === EnclosingKind.Block) {
      const { first: body, second: isFunctionBody } = enclosing;
      const iterator: Pinned<Iter<Stmt>> = body.iter();
      const vec = pinned(new Vec<Stmt>());
      for (let next: Stmt | null = iterator.nextBack(Stmt); next !== null; next = iterator.nextBack(Stmt)) vec.push(next);
      let fromLast = vec.all();
      const left = fromLast;
      if (left.length > 0) fromLast = subarray(left, 1);
      const last = left.length > 0 ? left[0] : null;
      const left2 = fromLast;
      if (left2.length > 0) fromLast = subarray(left2, 1);
      const beforeLast = left2.length > 0 ? left2[0] : null;
      if (isFunctionBody && isCallbackExpression(e, last)) return;
      if (last !== null && last.tag() === StmtTag.Return && isCallbackExpression(e, beforeLast)) return;
    }
    if (
      cx.state.functions.find({ kind: NodeKind.Expr, value: e }, (given: Node, it: Node): Func | null => asFunction_AstNodeNode(it)) !==
      null
    ) {
      cx.report(e, MISSING_RETURN).drop();
    }
  }
}

const MISSING_RETURN: Message = Message.new("missingReturn", "Expected return with your callback function.");

/** ESLint's `containsOnlyIdentifiers`: an identifier, or member accesses that start with one. */
function containsOnlyIdentifiers(e: Expr): boolean {
  for (;;) {
    const kind = e.kind();
    switch (kind.kind) {
      case ExprKindTag.Ident:
        return true;
      case ExprKindTag.Dot: {
        const obj = kind.obj;
        if (!e.isChainRoot()) {
          // `(a?.b).c` has a `ChainExpression` in it.
          e = obj;
          continue;
        }
        break;
      }
      case ExprKindTag.Index: {
        const obj = kind.obj;
        if (!e.isChainRoot()) {
          e = obj;
          continue;
        }
        break;
      }
    }
    return false;
  }
}

/** ESLint's `isCallbackExpression`: `statement` is `cb()`, `cb && cb()` or similar. */
function isCallbackExpression(call: Expr, statement: Stmt | null): boolean {
  const stmtKind = statement !== null ? statement.kind() : null;
  if (!(stmtKind !== null && stmtKind.kind === StmtKindTag.Expr)) return false;
  const expression = stmtKind.value;
  // `cb?.()` is in a `ChainExpression`.
  if (call.isChainRoot()) return false;
  if (expression.eq2(call)) return true;
  const kind = expression.kind();
  return kind.kind === ExprKindTag.Binary && kind.op !== BinOp.Comma && kind.right.eq2(call);
}

/** The enclosing node that decides whether the calls inside it are fine. */
const enum EnclosingKind {
  /** A `return`, or an arrow function. */
  Returned,
  /** The closest block, and whether it's a function body. */
  Block,
}
type Enclosing =
  { readonly kind: EnclosingKind.Returned } | { readonly kind: EnclosingKind.Block; readonly first: List<Stmt>; readonly second: boolean };

export class State implements Value {
  constructor(
    readonly enclosing: Inline<Pinned<AncestorMemo<Enclosing>>>,
    /** ESLint's `getUpperFunction`. */
    readonly functions: Inline<Pinned<AncestorMemo<Func>>>,
  ) {}

  moved(): State {
    return new State(this.enclosing.moved(), this.functions.moved());
  }

  static default(): State {
    "use inline";
    return new State(AncestorMemo.default(), AncestorMemo.default());
  }
}

const CALLBACK_RETURN_ON: Pinned<On> = On.new().withExprs([ExprTag.Call]);
