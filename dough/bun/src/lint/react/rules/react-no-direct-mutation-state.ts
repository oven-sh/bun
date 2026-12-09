"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { Class, Member } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { asMethodDefinition } from "../../oxlint/ast-util.ts";
import {
  AncestorWalk,
  getOuterMemberExpression,
  isEs5Component,
  isEs6Component,
  isJsx,
  isStateMemberExpression as reactReactIsStateMemberExpression,
} from "../react.ts";
import { isStateMemberExpression as reactUtilComponentUtilIsStateMemberExpression } from "../util-component-util.ts";
import { Components } from "../util-components.ts";
import { AT_END, type ComponentId, OfComponentId, Queue, atEnter, atExit, atIsExit } from "../util-components-list.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import { type File, groupedExpr } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { estreeTypeName } from "../../utils/estree-compat.ts";
import { ControlFlowKind } from "../../../model/core/ops/control-flow.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";
import { OfAstNodeNodeAndU8 } from "../../../common/manuals.ts";

const STATE_BIT: u32 = bitOfName("state");

const STATE_BIT_2: u32 = bitOfName("#state");

const UPDATES: [UnOp, UnOp, UnOp, UnOp] = [UnOp.PreInc, UnOp.PreDec, UnOp.PostInc, UnOp.PostDec];

const ON_TABLE_22: Lasting<UnOp[]> = [UPDATES[0], UPDATES[1], UPDATES[2], UPDATES[3]];

/** Disallow direct mutation of this.state */
export class NoDirectMutationState implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "no-direct-mutation-state", Kind.None).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Assign]).withUnaries(ON_TABLE_22).finish();
  }

  static new(given: Lasting<Json[]>): NoDirectMutationState {
    return new NoDirectMutationState();
  }

  narrow(file: File): On {
    const on = pinned(On.new().withExprs([ExprTag.Assign]).withUnaries(ON_TABLE_22));
    // For upstream, what counts as a component and what's inside it depends on what comes before.
    if (file.language.isOxlint) return on.copy();
    return on.finish();
  }

  start(file: File): Pinned<State> | null {
    const isOxlint = file.language.isOxlint;
    // upstream treats `this.#state` as `this.state`.
    const isCandidate =
      (mentionsBit(file, STATE_BIT) || (!isOxlint && mentionsBit(file, STATE_BIT_2))) &&
      file.hasExprs([ExprTag.This]) &&
      (isOxlint ? isJsx(file) : Components.mayHaveAny(file));
    return isCandidate ? State.default() : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoDirectMutationState, Pinned<State>>>): void {
    const isOxlint = cx.base.file.language.isOxlint;
    const left = e.left();
    if (!(left !== null && stateOf(left, isOxlint) !== null && !e.isAssignmentTarget())) return;
    if (!isOxlint) {
      cx.state.mutations.push(e);
      return;
    }
    if (!shouldIgnoreComponent(e, cx)) cx.report(left, OXLINT).drop();
  }

  onUnary(e: Expr, cx: Pinned<Cx<NoDirectMutationState, Pinned<State>>>): void {
    const isOxlint = cx.base.file.language.isOxlint;
    const target = e.operand();
    if ((target !== null ? stateOf(target, isOxlint) : null) === null) return;
    if (!isOxlint) {
      cx.state.mutations.push(e);
      return;
    }
    if (!shouldIgnoreComponent(e, cx)) cx.report(e, OXLINT).drop();
  }

  finish(cx: Pinned<Cx<NoDirectMutationState, Pinned<State>>>): void {
    "use inline";
    const mutations = pinned(cx.state.mutations.taken());
    if (mutations.length !== 0 && !walk(mutations.all(), false, cx)) walk(mutations.all(), true, cx);
  }
}

const NO_DIRECT_MUTATION: Message = Message.new("noDirectMutation", "Do not mutate state directly. Use setState().");

const OXLINT: Message = Message.new("", "Never mutate `this.state` directly.");

const IN_CONSTRUCTOR: u8 = 1 << 0;

const IN_CALL_EXPRESSION: u8 = 1 << 1;

const IN_COMPONENT: u8 = 1 << 2;

export class State implements Value {
  constructor(
    /** Caches what a node is inside of, up to the innermost class. */
    readonly enclosingContext: Inline<Pinned<AncestorWalk<u8, u8, typeof OfAstNodeNodeAndU8, Buf>>>,
    /** For upstream: the assignments to and updates of something in `this.state`. */
    readonly mutations: Inline<Pinned<Vec<Expr>>>,
  ) {}

  moved(): State {
    return new State(this.enclosingContext.moved(), this.mutations.moved());
  }

  static default(): State {
    "use inline";
    return new State(
      AncestorWalk.default(() => HashMap.default2_3<[Node, u8], typeof OfAstNodeNodeAndU8>(OfAstNodeNodeAndU8)),
      new Vec<Expr>(),
    );
  }
}

/** The properties that upstream stores on a component. */
class Component implements Value {
  constructor(
    readonly inConstructor: boolean,
    readonly inCallExpression: boolean,
    /** The index of its `mutations` list. Two components can share one. */
    readonly mutations: usize | null,
  ) {}

  withInConstructor(value: boolean): Component {
    "use inline";
    return new Component(value, this.inCallExpression, this.mutations);
  }

  withInCallExpression(value: boolean): Component {
    "use inline";
    return new Component(this.inConstructor, value, this.mutations);
  }

  withMutations(value: usize | null): Component {
    "use inline";
    return new Component(this.inConstructor, this.inCallExpression, value);
  }

  static default(): Component {
    return new Component(false, false, null);
  }
}

/** Returns the `this.state` that the assignment target `target` is or is part of. */
function stateOf(target: Expr, isOxlint: boolean): Expr | null {
  if (isOxlint) {
    const expression = getOuterMemberExpression(target);
    return expression !== null && reactReactIsStateMemberExpression(expression) ? expression : null;
  }
  // upstream's `getOuterMemberExpression`, where `(a?.b)` is wrapped in a `ChainExpression`.
  const tag = target.tag();
  const expr = (tag === ExprTag.Dot || tag === ExprTag.Index) && !target.isChainRoot() ? target : null;
  if (expr === null) return null;
  let expr2 = expr;
  for (let it = expr2.object(); it !== null; it = expr2.object()) {
    const tag = it.tag();
    const object2 = (tag === ExprTag.Dot || tag === ExprTag.Index) && !it.isChainRoot() ? it : null;
    if (object2 === null) break;
    expr2 = object2;
  }
  return reactUtilComponentUtilIsStateMemberExpression(expr2) ? expr2 : null;
}

function shouldIgnoreComponent(e: Expr, cx: Pinned<Cx<NoDirectMutationState, Pinned<State>>>): boolean {
  const found = cx.state.enclosingContext.runU8({ kind: NodeKind.Expr, value: e }, 0, (given, parent, found2) => {
    switch (parent.kind) {
      case NodeKind.Member:
        if (asMethodDefinition(parent)?.isConstructor() === true) return { kind: ControlFlowKind.Continue, value: found2 | IN_CONSTRUCTOR };
        break;
      case NodeKind.Expr:
        if (parent.value.tag() === ExprTag.Call && isEs5Component(parent)) {
          return { kind: ControlFlowKind.Continue, value: found2 | IN_CALL_EXPRESSION | IN_COMPONENT };
        }
        if (parent.value.tag() === ExprTag.Call) return { kind: ControlFlowKind.Continue, value: found2 | IN_CALL_EXPRESSION };
        break;
      case NodeKind.Class:
        if (isEs6Component(parent)) return { kind: ControlFlowKind.Break, value: found2 | IN_COMPONENT };
        return { kind: ControlFlowKind.Break, value: found2 };
      case NodeKind.File:
        return { kind: ControlFlowKind.Break, value: found2 };
    }
    return { kind: ControlFlowKind.Continue, value: found2 };
  });
  return (found & (IN_CONSTRUCTOR | IN_CALL_EXPRESSION)) === IN_CONSTRUCTOR || (found & IN_COMPONENT) === 0;
}

/**
 * Runs upstream's listeners in ESLint's traversal order, for a file that has `mutations`, then its `Program:exit`.
 * Returns false without reporting anything if it needs `inCallExpression`, which is only tracked `withCalls`.
 */
function walk(mutations: Lasting<Expr[]>, withCalls: boolean, cx: Pinned<Cx<NoDirectMutationState, Pinned<State>>>): boolean {
  const file = cx.base.file;
  const queue = pinned(Queue.default());
  for (const e of mutations) queue.push(atEnter({ kind: NodeKind.Expr, value: e }), 0, { kind: NodeKind.Expr, value: e });
  const end = file.hir.classes.length;
  const calls = withCalls
    ? mappedList<u32, Node>(file.exprsOf(ExprTag.Call), item => ({ kind: NodeKind.Expr, value: groupedExpr(file, item) })).all()
    : null;
  const all: Lasting<Lasting<Node[]>[]> = calls !== null ? [calls] : [];
  for (let i = 0; i < end; i++) {
    const fromRaw = Class.fromRaw(file, i >>> 0);
    if (!fromRaw.isInTree()) continue;
    for (const member of fromRaw.members().each(Member)) {
      if (!member.isConstructor()) continue;
      const node: Node = { kind: NodeKind.Member, value: member };
      if (estreeTypeName(node) !== "MethodDefinition") continue;
      queue.push(atEnter(node), 0, node);
      queue.push(atExit(node), 0, node);
    }
  }
  for (const part of all) {
    for (const node of part) {
      queue.push(atEnter(node), 0, node);
      queue.push(atExit(node), 0, node);
    }
  }
  const components = pinned(Components.new(file));
  const known = pinned(HashMap.default2<ComponentId, Component, typeof OfComponentId>(OfComponentId));
  const lists = pinned(new Vec<Pinned<Vec<Span>>>());
  for (let event = queue.popUntil(AT_END); event !== null; event = queue.popUntil(AT_END)) {
    components.advance(event.at);
    const isEntered = !atIsExit(event.at);
    const node = event.node;
    if (!(node.kind === NodeKind.Expr && node.value.tag() !== ExprTag.Call)) {
      const id = components.set(node);
      if (id !== null) {
        const one = known.findOrInsertWith(id, () => Component.default());
        if (node.kind === NodeKind.Member) known.rows.values.room[one] = known.rows.values.room[one].withInConstructor(isEntered);
        else known.rows.values.room[one] = known.rows.values.room[one].withInCallExpression(isEntered);
      }
      continue;
    }
    const e = node.value;
    const parentComponent = components.getParentComponent(event.node);
    const parent: ComponentId | null = parentComponent !== null ? components.get(parentComponent) : null;
    if (parent === null) continue;
    const finish = known.lookUp(parent);
    const component: Component | null = finish !== undefined ? finish : Component.default();
    if (component === null) continue;
    if (component.inConstructor && !withCalls) return false;
    if (component.inConstructor && !component.inCallExpression) continue;
    // For an assignment it's `node.left.object`, for an update the `this.state`.
    const left = e.left();
    let mutation: Expr | null;
    if (left !== null) {
      mutation = left.object();
    } else {
      const target = e.operand();
      mutation = target !== null ? stateOf(target, cx.base.file.language.isOxlint) : null;
    }
    const next = lists.length;
    const list = component.mutations ?? next;
    if (list === next) lists.push(new Vec<Span>());
    if (list < lists.length) {
      const listsList = lists.room[list];
      const span = mutation !== null ? mutation.span() : null;
      if (span !== null) listsList.push(span);
    }
    const id = components.set(event.node);
    if (id !== null) {
      const one = known.findOrInsertWith(id, () => Component.default());
      known.rows.values.room[one] = known.rows.values.room[one].withMutations(list);
    }
  }
  components.finish();
  for (const id of components.getList().all()) {
    const finish = known.find(id);
    let list: Pinned<Vec<Span>> | null;
    if (finish !== null) {
      const f = (it: Component): Pinned<Vec<Span>> | null => {
        const mutations = it.mutations;
        if (mutations === null) return null;
        return mutations < lists.length ? lists.room[mutations] : null;
      };
      list = f(known.rows.values.room[finish]);
    } else {
      list = null;
    }
    const spans: Lasting<Pinned<Vec<Span>>[]> = list !== null ? [list] : [];
    for (const part of spans) {
      for (const mutation of part.all()) cx.report(mutation, NO_DIRECT_MUTATION).atTheEnd().drop();
    }
  }
  return true;
}
