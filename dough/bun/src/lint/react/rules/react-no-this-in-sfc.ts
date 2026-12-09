"use on demand";
"use among threads";
import { isSomeAnd } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import type { Func } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { nodeAsExpr, nodeAsFunc, nodeEq, nodeOwnerOrSelf } from "../../ast/node.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { asFunction, asMethodDefinition, asPropertyDefinition, isReactComponentName } from "../../oxlint/ast-util.ts";
import { AncestorWalk, getParentComponent as reactReactGetParentComponent, isJsx } from "../react.ts";
import { CREATE_ELEMENT_BIT_2 } from "../tables.ts";
import { Components } from "../util-components.ts";
import { AT_END, Queue, atEnter } from "../util-components-list.ts";
import { Branches } from "../util-jsx.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { IdMap } from "../../types/id-set.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { isFunctionWithBody, isMemberExpression } from "../../utils/ast-utils.ts";
import { estreeParent } from "../../utils/estree-compat.ts";
import { type ControlFlow, ControlFlowKind } from "../../../model/core/ops/control-flow.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { ExprTag, FLAGS_ACCESSOR, FnKind, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";
import { OfAstNodeNodeAndBoolean, OfU32 as ManualsOfU32 } from "../../../common/manuals.ts";

/** Disallow `this` from being used in stateless functional components */
export class NoThisInSfc implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "no-this-in-sfc", Kind.None);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.This]).finish();
  }

  static new(given: Lasting<Json[]>): NoThisInSfc {
    return new NoThisInSfc();
  }

  narrow(file: File): On {
    const on = pinned(On.new().withExprs([ExprTag.This]));
    // For upstream, whether a function is a component depends on what comes before it.
    if (file.language.isOxlint) return on.copy();
    return on.finish();
  }

  start(file: File): Pinned<State> | null {
    const isCandidate = file.language.isOxlint
      ? isJsx(file)
      : file.hasExprs([ExprTag.This]) &&
        (file.hasExprsHirExprTagAndHirExprTag([ExprTag.Jsx, ExprTag.Null]) || mentionsBit(file, CREATE_ELEMENT_BIT_2));
    return isCandidate
      ? new State(
          /* parentComponent */ AncestorWalk.default(() =>
            HashMap.default2<[Node, boolean], [Node, boolean] | null, typeof OfAstNodeNodeAndBoolean>(OfAstNodeNodeAndBoolean),
          ),
          /* parentClassComponent */ AncestorMemo.default(),
          Components.new(file),
          /* enclosingFunction */ AncestorMemo.default(),
          /* isInCandidate */ IdMap.default<Func, boolean>(() => HashMap.default2<u32, boolean, typeof ManualsOfU32>(ManualsOfU32)),
          /* members */ Queue.default(),
        )
      : null;
  }

  onExpr(this_: Expr, cx: Pinned<Cx<NoThisInSfc, Pinned<State>>>): void {
    const parent = this_.parent();
    if (parent.kind !== NodeKind.Expr) return;
    const member = parent.value;
    const isOxlint = cx.base.file.language.isOxlint;
    // oxlint's AST has a node for the parentheses, and it also accepts the `this` in `a[this]`.
    const isObject = isOxlint ? !this_.isParenthesized() : member.object()?.eq2(this_) === true;
    if (!isObject || !isMemberExpression(member)) return;
    if (isOxlint) {
      const runBoolean = cx.state.parentComponent.runBoolean({ kind: NodeKind.Expr, value: this_ }, false, getParentComponent);
      if (runBoolean !== null && !runBoolean[1]) {
        const component = runBoolean[0];
        if (reactReactGetParentComponent(component, cx.state.parentClassComponent) === null) cx.report(this_, OXLINT).drop();
      }
      return;
    }
    const node: Node = { kind: NodeKind.Expr, value: member };
    let current = cx.state.enclosingFunction.find(node, (given, ancestor) => nodeAsFunc(ancestor));
    // Cache the result for every function passed, so many members under deeply nested functions only climb them
    // once.
    const passed = pinned(new Vec<Func>(96));
    let isInCandidate: boolean;
    for (;;) {
      if (current === null) {
        isInCandidate = false;
        break;
      }
      const known = cx.state.isInCandidate.getBoolean(current);
      if (known !== null) {
        isInCandidate = known;
        break;
      }
      passed.push(current);
      if (canBeComponent(current, cx.state.components)) {
        isInCandidate = true;
        break;
      }
      current = current.enclosing();
    }
    for (const item of passed.all()) cx.state.isInCandidate.insert(item, isInCandidate);
    if (isInCandidate) cx.state.members.push(atEnter(node), 0, node);
  }

  /** Runs upstream's listener in ESLint's traversal order. */
  finish(cx: Pinned<Cx<NoThisInSfc, Pinned<State>>>): void {
    for (let event = cx.state.members.popUntil(AT_END); event !== null; event = cx.state.members.popUntil(AT_END)) {
      const components = cx.state.components;
      components.advance(event.at);
      const parentStatelessComponent = components.getParentStatelessComponent(event.node);
      const component = parentStatelessComponent !== null ? components.get(parentStatelessComponent) : null;
      if (component !== null && !isInProperty(components.component(component).node)) cx.report(event.node, NO_THIS_IN_SFC).drop();
    }
  }
}

const NO_THIS_IN_SFC: Message = Message.new("noThisInSFC", "Stateless functional components should not use `this`");

const OXLINT: Message = Message.new("", "Stateless functional components should not use `this`");

export class State implements Value {
  constructor(
    /** Caches the function that owns a `this`, if it can be a component, and whether a class member is in between. */
    readonly parentComponent: Inline<
      Pinned<AncestorWalk<boolean, [Node, boolean] | null, typeof OfAstNodeNodeAndBoolean, Vec<[Node, boolean] | null>>>
    >,
    readonly parentClassComponent: Inline<Pinned<AncestorMemo<Node>>>,
    readonly components: Inline<Pinned<Components>>,
    readonly enclosingFunction: Inline<Pinned<AncestorMemo<Func>>>,
    /** Caches whether a function or one of its enclosing functions `canBeComponent`. */
    readonly isInCandidate: Inline<Pinned<IdMap<Func, boolean>>>,
    /** The `this.a` expressions inside a function that upstream may treat as a component. */
    readonly members: Inline<Pinned<Queue>>,
  ) {}

  moved(): State {
    return new State(
      this.parentComponent.moved(),
      this.parentClassComponent.moved(),
      this.components.moved(),
      this.enclosingFunction.moved(),
      this.isInCandidate.moved(),
      this.members.moved(),
    );
  }
}

/**
 * True if upstream may treat `func` as a component, meaning it returns JSX or `null` and isn't directly in a class
 * member.
 */
function canBeComponent(func: Func, components: Pinned<Components>): boolean {
  const node: Node = { kind: NodeKind.Func, value: func };
  return isFunctionWithBody(func) && estreeParent(node).kind !== NodeKind.Member && components.isReturningJsxOrNull(node, Branches.Any);
}

/** `node.parent.type === "Property"` */
function isInProperty(node: Node): boolean {
  const parent = estreeParent(node);
  if (nodeAsExpr(node)?.isChainRoot() === true) return false;
  if (parent.kind === NodeKind.Prop) {
    const it = parent.value;
    return it.kind() !== PropKind.Spread && !it.isJsxAttribute();
  }
  if (parent.kind === NodeKind.PatProp) {
    // The default value is inside an `AssignmentPattern`.
    const expr = parent.value.default();
    return !(expr !== null && nodeEq({ kind: NodeKind.Expr, value: expr }, nodeOwnerOrSelf(node)));
  }
  // An optional chain is wrapped in a `ChainExpression`.
  return false;
}

/** One step up from a `this`. `isInNestedThisContext`: a class member has been passed. */
function getParentComponent(child: Node, ancestor: Node, isInNestedThisContext: boolean): ControlFlow<[Node, boolean] | null, boolean> {
  switch (ancestor.kind) {
    case NodeKind.Func: {
      const func = ancestor.value;
      if (func.kind() === FnKind.StaticBlock) return { kind: ControlFlowKind.Break, value: null };
      const ancestorFunc = ancestor.value;
      if (asFunction(ancestor) !== null) {
        const potentialReactComponent = isPotentialReactComponent(ancestorFunc);
        if (potentialReactComponent) {
          // An arrow function uses the enclosing `this`.
          return { kind: ControlFlowKind.Break, value: [ancestor, isInNestedThisContext] };
        }
        if (!potentialReactComponent && ancestorFunc.isArrow()) return { kind: ControlFlowKind.Continue, value: isInNestedThisContext };
        return { kind: ControlFlowKind.Break, value: null };
      }
      break;
    }
    case NodeKind.Member: {
      const member = ancestor.value;
      const holds =
        isInNestedThisContext ||
        asMethodDefinition(ancestor) !== null ||
        asPropertyDefinition(ancestor) !== null ||
        ((member.flags() & FLAGS_ACCESSOR) !== 0 && isSomeAnd(member.init(), init => nodeEq({ kind: NodeKind.Expr, value: init }, child)));
      return { kind: ControlFlowKind.Continue, value: holds };
    }
  }
  return { kind: ControlFlowKind.Continue, value: isInNestedThisContext };
}

function isPotentialReactComponent(func: Func): boolean {
  "use inline";
  const functionName = getFunctionName(func);
  return functionName !== null && isReactComponentName(functionName.bytes());
}

function getFunctionName(func: Func): Name | null {
  if (!func.isArrow()) {
    const name = func.getName();
    return name !== null ? name.name : null;
  }
  const owner = func.owner();
  if (owner.kind === NodeKind.Expr) {
    const e = owner.value;
    if (!e.isParenthesized()) {
      const parent = e.parent();
      if (parent.kind === NodeKind.VarDecl) return parent.value.pat().asIdent();
      return null;
    }
  }
  return null;
}
