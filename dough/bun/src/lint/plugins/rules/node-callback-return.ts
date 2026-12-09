"use on demand";
"use among threads";
import { bytesNear, isAsciiAlphanumeric, isText } from "../../../../rust/bytes.ts";
import { unreachable } from "../../../../rust/core.ts";
import { allFrom } from "../../../../rust/lists.ts";
import { isCharBoundary } from "../../../../rust/texts.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { ch, latin1, letters, subarray } from "dough";
import { indexOfAny, rsplitOnceChar } from "../../../bun-core/string/immutable.ts";
import type { Func } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { List } from "../../ast/index.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { optionsGet } from "../../options.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { BinOp, ExprTag, FnKind } from "../../../sema/hir.ts";
import { type Json, jsonAsArray, jsonAsStr } from "../../../sema/json.ts";

/** Require `return` statements after callbacks. */
export class CallbackReturn implements Value {
  constructor(
    readonly callbacks: Inline<Pinned<Vec<string>>>,
    /** Listens for the calls whose callee can be written as one of `callbacks`. */
    readonly on: Inline<Pinned<On>>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Node, "callback-return", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return CALLBACK_RETURN_ON;
  }

  static new(options: Lasting<Json[]>): CallbackReturn {
    const json = optionsGet(options, 0);
    const names = json !== null ? jsonAsArray(json) : null;
    let callbacks: Pinned<Vec<string>>;
    if (names !== null) {
      const all = pinned(new Vec<string>());
      for (const name of names) {
        const f = (it: Json): string | null => {
          const str = jsonAsStr(it);
          if (str === null) return null;
          return isUtf8(str) ? latin1(str) : null;
        };
        const nameF = f(name);
        if (nameF === null) continue;
        all.push(nameF);
      }
      callbacks = all;
    } else {
      callbacks = vecOf(["callback", "cb", "next"]);
    }
    let on: Pinned<On> = On.new();
    for (const callback of callbacks.all()) {
      const parts = rsplitOnceChar(bytesNear(callback), ch("."));
      let on2: Pinned<On>;
      if (
        parts === null &&
        callback.length !== 0 &&
        allFrom(0, callback.length, i => {
          const it = callback.charCodeAt(i);
          return isAsciiAlphanumeric(it) || it === 95 || it === 36;
        })
      ) {
        on2 = on.functionCall(bytesNear(callback));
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

  start(this: Pinned<CallbackReturn>, file: File): Pinned<State> | null {
    return this.callbacks.all().some(x => mentionsBit(file, bitOfName(firstName(x)))) ? State.default() : null;
  }

  onExpr(this: Pinned<CallbackReturn>, e: Expr, cx: Pinned<Cx<Pinned<CallbackReturn>, Pinned<State>>>): void {
    const callee = e.callee();
    if (callee === null) return;
    const tag = callee.tag();
    if (!(tag === ExprTag.Ident || tag === ExprTag.Dot || tag === ExprTag.Index)) return;
    const text = callee.text();
    if (!this.callbacks.all().some(x => isText(text, x)) || !containsOnlyIdentifiers(callee)) return;
    const closestBlock = cx.state.closestBlock.find({ kind: NodeKind.Expr, value: e }, findClosestBlockParent);
    if (closestBlock === null || (closestBlock !== null && closestBlock.kind === ClosestBlockKind.ReturnOrArrow)) return;
    let blockBody: List<Stmt> | null;
    let isBodyOfFunction: boolean;
    if (closestBlock !== null && closestBlock.kind === ClosestBlockKind.Block) {
      blockBody = closestBlock.value.asBlock();
      isBodyOfFunction = false;
    } else {
      if (!(closestBlock !== null && closestBlock.kind === ClosestBlockKind.FunctionBody)) unreachable();
      blockBody = closestBlock.value.bodyStatements();
      isBodyOfFunction = true;
    }
    const lists: Lasting<List<Stmt>[]> = blockBody !== null ? [blockBody] : [];
    const vec = pinned(new Vec<Stmt>());
    for (const part of lists) {
      for (const stmt of part.each(Stmt)) vec.push(stmt);
    }
    const stmts = vec.all();
    const vec2 = pinned(new Vec<Stmt>());
    vec2.reserve(stmts.length);
    for (let i = stmts.length - 1; i >= 0; i--) vec2.push(stmts[i]);
    let fromTheEnd = vec2.all();
    const left = fromTheEnd;
    if (left.length > 0) fromTheEnd = subarray(left, 1);
    if (left.length > 0) {
      const lastItem = left[0];
      if (isBodyOfFunction && isCallbackExpression(e, lastItem)) return;
      if (lastItem.tag() === StmtTag.Return) {
        const left = fromTheEnd;
        if (left.length > 0) fromTheEnd = subarray(left, 1);
        if (left.length > 0 && isCallbackExpression(e, left[0])) return;
      }
    }
    const inFunction = cx.state.inFunction;
    if (
      isBodyOfFunction ||
      inFunction.find({ kind: NodeKind.Expr, value: e }, (given: Node, parent: Node): true | null => {
        return parent.kind === NodeKind.Func && parent.value.kind() !== FnKind.StaticBlock ? true : null;
      }) !== null
    ) {
      cx.report(e, CALLBACK_RETURN).drop();
    }
  }
}

const CALLBACK_RETURN: Message = Message.new("", "Expected return with your callback function.");

/** The result of `findClosestBlockParent`. */
const enum ClosestBlockKind {
  /** A `return`, or an arrow function that has the node as a parameter or as its whole body. */
  ReturnOrArrow,
  Block,
  FunctionBody,
}
type ClosestBlock =
  | { readonly kind: ClosestBlockKind.ReturnOrArrow }
  | { readonly kind: ClosestBlockKind.Block; readonly value: Stmt }
  | { readonly kind: ClosestBlockKind.FunctionBody; readonly value: Func };

export class State implements Value {
  constructor(
    readonly closestBlock: Inline<Pinned<AncestorMemo<ClosestBlock>>>,
    readonly inFunction: Inline<Pinned<AncestorMemo<true>>>,
  ) {}

  moved(): State {
    return new State(this.closestBlock.moved(), this.inFunction.moved());
  }

  static default(): State {
    "use inline";
    return new State(AncestorMemo.default(), AncestorMemo.default());
  }
}

const CALLBACK_RETURN_ON: Pinned<On> = On.new().withExprs([ExprTag.Call]);

/** Returns the `a` in `a.b` or `a .b`. */
function firstName(callback: string): string {
  "use inline";
  const end = indexOfAny(bytesNear(callback), letters(".[ \t\r\n/"));
  const to = end ?? callback.length;
  return 0 <= to && isCharBoundary(callback, 0) && isCharBoundary(callback, to) ? callback.slice(0, to) : callback;
}

/** `Expression.asMemberExpression` */
function isMemberExpression(e: Expr): boolean {
  "use inline";
  const tag = e.tag();
  return (tag === ExprTag.Dot || tag === ExprTag.Index) && !e.isParenthesized() && !e.isChainRoot();
}

function containsOnlyIdentifiers(expr: Expr): boolean {
  let at = expr;
  for (;;) {
    if (at.tag() === ExprTag.Ident && !at.isParenthesized()) return true;
    const atObject = at.object();
    if (!(atObject !== null && isMemberExpression(at))) return false;
    if (atObject.tag() === ExprTag.Ident && !atObject.isParenthesized()) return true;
    const next = atObject.object();
    if (next !== null && isMemberExpression(atObject)) at = next;
    else return false;
  }
}

function findClosestBlockParent(child: Node, parent: Node): ClosestBlock | null {
  switch (parent.kind) {
    case NodeKind.Stmt: {
      const stmt = parent.value;
      const kind = stmt.kind();
      if (kind.kind === StmtKindTag.Block) return { kind: ClosestBlockKind.Block, value: stmt };
      if (kind.kind === StmtKindTag.Return) return { kind: ClosestBlockKind.ReturnOrArrow };
      return null;
    }
    case NodeKind.Func: {
      const func = parent.value;
      if (func.kind() === FnKind.StaticBlock) return null;
      const parentFunc = parent.value;
      if (child.kind === NodeKind.Stmt) return { kind: ClosestBlockKind.FunctionBody, value: parentFunc };
      const func2 = parent.value;
      if (func2.isArrow()) return { kind: ClosestBlockKind.ReturnOrArrow };
      break;
    }
  }
  return null;
}

/** True if `statement` is `call;`, `a + call;` or `a && call;`. */
function isCallbackExpression(call: Expr, statement: Stmt): boolean {
  const e = statement.asExpr();
  if (e === null) return false;
  if (e.eq2(call)) return true;
  const kind = e.kind();
  return kind.kind === ExprKindTag.Binary && kind.op !== BinOp.Comma && kind.right.eq2(call);
}
