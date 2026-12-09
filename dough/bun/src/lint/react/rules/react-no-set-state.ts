"use on demand";
"use among threads";
import { Vec, pinned } from "../../../../rust/vec.ts";
import type { Expr } from "../../ast/expr.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { calleeOfThisSetState, getParentComponent, isJsx } from "../react.ts";
import { SET_STATE_BIT, SET_STATE_OR_SET_STATE_BITS } from "./tables.ts";
import { Components } from "../util-components.ts";
import { AT_END, type ComponentId, OfComponentId, Queue, atEnter } from "../util-components-list.ts";
import { isMemberCalled } from "../util-is-create-element.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow usage of setState */
export class NoSetState implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "no-set-state", Kind.None);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Call]).finish();
  }

  static new(given: Lasting<Json[]>): NoSetState {
    return new NoSetState();
  }

  narrow(file: File): On {
    const on = pinned(On.new().withExprs([ExprTag.Call]));
    // For upstream, what counts as a component depends on what comes before it.
    if (file.language.isOxlint) return on.copy();
    return on.finish();
  }

  start(file: File): Pinned<State> | null {
    // upstream treats a private name like the plain name.
    const isCandidate = file.language.isOxlint
      ? isJsx(file) && mentionsBit(file, SET_STATE_BIT)
      : SET_STATE_OR_SET_STATE_BITS.some(x => mentionsBit(file, x)) && file.hasExprs([ExprTag.This]) && Components.mayHaveAny(file);
    return isCandidate ? State.default() : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoSetState, Pinned<State>>>): void {
    if (!cx.base.file.language.isOxlint) {
      // Also `this[setState]()` and `(this).setState()`, not `this["setState"]()`.
      const callee = e.callee();
      if (callee !== null && isMemberCalled(callee, "setState")) {
        const calleeObject = callee.object();
        if (calleeObject !== null && calleeObject.tag() === ExprTag.This) cx.state.calls.push(e);
      }
      return;
    }
    const callee = calleeOfThisSetState(e);
    if (callee !== null && getParentComponent({ kind: NodeKind.Expr, value: e }, cx.state.enclosingComponent) !== null) {
      cx.report(callee, OXLINT).drop();
    }
  }

  /** Runs upstream's listener in ESLint's traversal order, then its `Program:exit`. */
  finish(cx: Pinned<Cx<NoSetState, Pinned<State>>>): void {
    const queue = pinned(Queue.default());
    for (const call of cx.state.calls.taken().all()) {
      queue.push(atEnter({ kind: NodeKind.Expr, value: call }), 0, { kind: NodeKind.Expr, value: call });
    }
    const components = pinned(Components.new(cx.base.file));
    // `component.setStateUsages`, as an index into `lists`. Two components can share one.
    const setStateUsages = pinned(HashMap.default2<ComponentId, usize, typeof OfComponentId>(OfComponentId));
    const lists = pinned(new Vec<Pinned<Vec<Span>>>());
    for (let event = queue.popUntil(AT_END); event !== null; event = queue.popUntil(AT_END)) {
      components.advance(event.at);
      const parentComponent = components.getParentComponent(event.node);
      const component = parentComponent !== null ? components.get(parentComponent) : null;
      const known: usize | null = component !== null ? setStateUsages.get(component) : null;
      const assignedTo = components.set(event.node);
      if (known === null && assignedTo === null) continue;
      const next = lists.length;
      const list = known ?? next;
      if (list === next) lists.push(new Vec<Span>());
      if (list < lists.length) {
        const usages = lists.room[list];
        const expr = nodeAsExpr(event.node);
        const expr2 = expr !== null ? expr.callee() : null;
        const span: Span | null = expr2 !== null ? expr2.span() : null;
        if (span !== null) usages.push(span);
      }
      if (assignedTo !== null) setStateUsages.insert(assignedTo, list);
    }
    if (lists.length === 0) return;
    components.finish();
    for (const id of components.getList().all()) {
      const at = setStateUsages.lookUp(id);
      let usages: Pinned<Vec<Span>> | null;
      if (at !== undefined) {
        usages = at < lists.length ? lists.room[at] : null;
      } else {
        usages = null;
      }
      const spans: Lasting<Pinned<Vec<Span>>[]> = usages !== null ? [usages] : [];
      for (const part of spans) {
        for (const setStateUsage of part.all()) cx.report(setStateUsage, NO_SET_STATE).atTheEnd().drop();
      }
    }
  }
}

const NO_SET_STATE: Message = Message.new("noSetState", "Do not use setState");

const OXLINT: Message = Message.new("", "Do not use `setState`.");

export class State implements Value {
  constructor(
    /** Caches a node's enclosing component, as oxlint finds it. */
    readonly enclosingComponent: Inline<Pinned<AncestorMemo<Node>>>,
    /** For upstream: the `this.setState` calls. */
    readonly calls: Inline<Pinned<Vec<Expr>>>,
  ) {}

  moved(): State {
    return new State(this.enclosingComponent.moved(), this.calls.moved());
  }

  static default(): State {
    "use inline";
    return new State(AncestorMemo.default(), new Vec<Expr>());
  }
}
