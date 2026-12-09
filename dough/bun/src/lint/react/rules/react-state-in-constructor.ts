"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { isSomeAnd } from "../../../../rust/core.ts";
import type { Member } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import { nodeFile } from "../../ast/node.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { optionsStr } from "../../options.ts";
import { asMethodDefinition, asPropertyDefinition } from "../../oxlint/ast-util.ts";
import { getOuterMemberExpression, isEs6Component, isStateMemberExpression as reactReactIsStateMemberExpression } from "../react.ts";
import { STATE_OR_STATE_BITS } from "./tables.ts";
import { inConstructor as utilAstInConstructor, nameOfKey } from "../util-ast.ts";
import {
  Pragmas,
  getParentEs6Component,
  isStateMemberExpression as reactUtilComponentUtilIsStateMemberExpression,
} from "../util-component-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { findName, mentionsBit } from "../../source.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { isPropertyDefinition } from "../../utils/ast-utils.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce class component state initialization style */
export class StateInConstructor implements Value {
  constructor(readonly isAlways: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "state-in-constructor", Kind.None);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Assign]).getMembers();
  }

  static new(options: Lasting<Json[]>): StateInConstructor {
    "use inline";
    return new StateInConstructor(optionsStr(options, 0) !== "never");
  }

  narrow(given: File): On {
    if (this.isAlways) return On.new().getMembers();
    return On.new().withExprs([ExprTag.Assign]);
  }

  start(file: File): Pinned<StateInConstructorState> | null {
    if (!file.hasClasses() || !STATE_OR_STATE_BITS.some(x => mentionsBit(file, x))) return null;
    // Anything oxlint treats as a component extends one of these.
    if (file.language.isOxlint && (findName(file, "Component") ?? findName(file, "PureComponent")) === null) return null;
    return StateInConstructorState.default();
  }

  onExpr(e: Expr, cx: Pinned<Cx<StateInConstructor, Pinned<StateInConstructorState>>>): void {
    const isOxlint = cx.base.file.language.isOxlint;
    const left = e.left();
    if (left === null) return;
    // oxlint also matches `this.state.a = b`. Upstream also matches `this[state] = a` and `this.#state = a`.
    const isState = isOxlint
      ? isSomeAnd(getOuterMemberExpression(left), outerMemberExpression => reactReactIsStateMemberExpression(outerMemberExpression))
      : reactUtilComponentUtilIsStateMemberExpression(left);
    if (!isState || e.isAssignmentTarget()) return;
    const node: Node = { kind: NodeKind.Expr, value: e };
    // oxlint checks the innermost method, upstream every enclosing function.
    const isInConstructor = isOxlint
      ? cx.state.inConstructor.find(node, (given, ancestor) => {
          const methodDefinition = asMethodDefinition(ancestor);
          return methodDefinition !== null ? methodDefinition.isConstructor() : null;
        }) === true
      : utilAstInConstructor(node);
    if (isInConstructor && hasParentEs6Component(node, cx.state, isOxlint)) {
      cx.report(e, isOxlint ? OXLINT_IN_CLASS_PROPERTY : STATE_INIT_CLASS_PROP).drop();
    }
  }

  onMember(member: Member, cx: Pinned<Cx<StateInConstructor, Pinned<StateInConstructorState>>>): void {
    const isOxlint = cx.base.file.language.isOxlint;
    // oxlint also matches `"state"` and an abstract field. Upstream also matches `[state]`.
    let isState: boolean;
    if (isOxlint) {
      isState = asPropertyDefinition({ kind: NodeKind.Member, value: member }) !== null;
      if (isState) {
        const key = member.key();
        const name = key !== null ? key.getName() : null;
        isState = name !== null && name.isAny(["state", "#state"]);
      }
    } else {
      isState = isPropertyDefinition(member);
      if (isState) {
        const key = member.key();
        const bytes = key !== null ? nameOfKey(key) : null;
        isState = bytes !== null && isText(bytes, "state");
      }
    }
    if (isState && !member.isStatic() && hasParentEs6Component({ kind: NodeKind.Member, value: member }, cx.state, isOxlint)) {
      cx.report(member, isOxlint ? OXLINT_IN_CONSTRUCTOR : STATE_INIT_CONSTRUCTOR).drop();
    }
  }
}

const STATE_INIT_CONSTRUCTOR: Message = Message.new("stateInitConstructor", "State initialization should be in a constructor");
const STATE_INIT_CLASS_PROP: Message = Message.new("stateInitClassProp", "State initialization should be in a class property");
const OXLINT_IN_CONSTRUCTOR: Message = Message.new("", "State initialization should be in a constructor");
const OXLINT_IN_CLASS_PROPERTY: Message = Message.new("", "State initialization should be in a class property");

export class StateInConstructorState implements Value {
  constructor(
    /** oxlint's search for an enclosing component class. */
    readonly inEs6Component: Inline<Pinned<AncestorMemo<true>>>,
    /** For oxlint: true if the innermost enclosing method is a constructor. */
    readonly inConstructor: Inline<Pinned<AncestorMemo<boolean>>>,
    public pragmas: Pragmas | null,
  ) {}

  moved(): StateInConstructorState {
    return new StateInConstructorState(this.inEs6Component.moved(), this.inConstructor.moved(), this.pragmas);
  }

  static default(): StateInConstructorState {
    "use inline";
    return new StateInConstructorState(AncestorMemo.default(), AncestorMemo.default(), null);
  }
}

/** oxlint accepts any enclosing class, upstream only the innermost one. */
function hasParentEs6Component(node: Node, state: Pinned<StateInConstructorState>, isOxlint: boolean): boolean {
  if (isOxlint) return state.inEs6Component.find(node, (given, ancestor) => isEs6Component(ancestor) || null) !== null;
  state.pragmas ??= Pragmas.new(nodeFile(node));
  const pragmas = state.pragmas;
  return getParentEs6Component(node, pragmas) !== null;
}
