"use on demand";
"use among threads";
import { u32OfFloat } from "../../../../rust/formatting.ts";
import type { Expr } from "../../ast/expr.ts";
import { nodeEq } from "../../ast/node.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectNumber, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Limit the depth of nested calls. */
export class MaxNestedCalls implements Value {
  constructor(readonly max: u32) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "max-nested-calls", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Call, ExprTag.New]);
  }

  static new(options: Lasting<Json[]>): MaxNestedCalls {
    "use inline";
    const number2 = objectNumber(optionsObject(options, 0), "max");
    return new MaxNestedCalls(number2 !== null ? u32OfFloat(number2) : 3);
  }

  start(given: File): Pinned<State> | null {
    return State.default();
  }

  onExpr(e: Expr, cx: Pinned<Cx<MaxNestedCalls, Pinned<State>>>): void {
    // Stop walking up once the depth exceeds `max`.
    let depth: u32 = 1;
    let at = e;
    while (depth <= this.max) {
      const call = cx.state.enclosingCalls.find_2({ kind: NodeKind.Expr, value: at }, enclosingCall);
      if (!(call !== undefined && call !== null)) break;
      depth = (depth + 1) >>> 0;
      at = call;
    }
    if (depth > this.max) cx.report(e, MAX_NESTED_CALLS).data("max", String(this.max)).drop();
  }
}

const MAX_NESTED_CALLS: Message = Message.new("", "Call is nested too deeply. Maximum allowed is {{max}}.");

export class State implements Value {
  constructor(
    /** Maps a node to the call whose argument contains it. `null` if a function, a class or JSX comes first. */
    readonly enclosingCalls: Inline<Pinned<AncestorMemo<Expr | null, Expr | null | undefined>>>,
  ) {}

  moved(): State {
    return new State(this.enclosingCalls.moved());
  }

  static default(): State {
    return new State(AncestorMemo.default());
  }
}

function enclosingCall(child: Node, parent: Node): Expr | null | undefined {
  switch (parent.kind) {
    case NodeKind.Func:
    case NodeKind.Class:
    case NodeKind.Stmt:
    case NodeKind.VarDecl:
      // Calls inside a new scope are counted independently. A statement is in such a scope or at the top level.
      return null;
    case NodeKind.Expr: {
      const e = parent.value;
      const tag = e.tag();
      if (tag === ExprTag.Jsx) return null;
      if (tag === ExprTag.Call || tag === ExprTag.New) {
        const callee = e.callee();
        if (!(callee !== null && nodeEq({ kind: NodeKind.Expr, value: callee }, child))) return e;
      }
      return undefined;
    }
    default:
      return undefined;
  }
}
