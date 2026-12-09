"use on demand";
"use among threads";
import { Buf, concat, stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, cut, isAsciiDigit, isAsciiUpper, isText } from "../../../../rust/bytes.ts";
import { holdsFor } from "../../../../rust/core.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { containsChar } from "../../../bun-core/string/immutable.ts";
import { wtf8CodepointAt } from "../../../bun-core/string/immutable/wtf8-text.ts";
import type { Class, Func } from "../../ast/decl.ts";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import { settings } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { nodeAsExpr, nodeEq, nodeOwnerOrSelf as nodeNodeOwnerOrSelf, nodeParent } from "../../ast/node.ts";
import { StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { Minimatch } from "../../glob.ts";
import { objectBoolOr, objectStr, optionsObject } from "../../options.ts";
import {
  asCallExpression,
  asFunction,
  asFunctionExpression,
  asMemberExpression,
  asObjectProperty,
  calleeName,
  isReactComponentName,
  isReactHook,
  staticName,
  staticPropertyName,
} from "../../oxlint/ast-util.ts";
import { globMatch } from "../../oxlint/text.ts";
import {
  FunctionsWithJsx,
  componentWrapperFunctions as reactComponentWrapperFunctions,
  isCreateElementCall,
  isEs6Component,
  isHocCall,
  isJsx,
} from "../react.ts";
import { CREATE_ELEMENT_BIT_2 } from "../tables.ts";
import { getPropertyName, nameOfKey } from "../util-ast.ts";
import { getParentEs6Component } from "../util-component-util.ts";
import { Components as ReactUtilComponentsComponents } from "../util-components.ts";
import { AT_END, Queue, atEnter } from "../util-components-list.ts";
import { isCreateElement, isMemberCalled } from "../util-is-create-element.ts";
import { Branches } from "../util-jsx.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { MEMO_OR_FORWARD_REF_BITS } from "../../tables.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { isFunctionWithBody } from "../../utils/ast-utils.ts";
import { estreeParent, estreeSpan } from "../../utils/estree-compat.ts";
import { isLowerCase } from "../../utils/text.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import { type Json, jsonGet } from "../../../sema/json.ts";

/** Properties that make upstream treat the object they belong to as a component. */
const RELATED: [string, string, string] = ["propTypes", "defaultProps", "getDefaultProps"];

const NARROW_TABLE_19: Lasting<string[]> = [RELATED[0], RELATED[1], RELATED[2]];
const NARROW_TABLE_19_BITS: Lasting<u32[]> = bitsOfNames(NARROW_TABLE_19);

/** Disallow creating unstable components inside components */
export class NoUnstableNestedComponents implements Value {
  constructor(
    public allowAsProps: boolean,
    readonly propNamePattern: Bytes,
    /** `propNamePattern` as upstream matches it, with minimatch. */
    readonly minimatch: Minimatch,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "no-unstable-nested-components", Kind.None);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Call]).funcs().classes().finish();
  }

  static new(options: Lasting<Json[]>): NoUnstableNestedComponents {
    const options2 = optionsObject(options, 0);
    const propNamePattern = objectStr(options2, "propNamePattern");
    // Upstream treats an empty pattern as unset.
    const minimatch = propNamePattern !== null && propNamePattern !== "" ? propNamePattern : "render*";
    return new NoUnstableNestedComponents(
      objectBoolOr(options2, "allowAsProps", false),
      bytesNear(propNamePattern ?? "render*"),
      Minimatch.new(bytesNear(minimatch)),
    );
  }

  narrow(this: Pinned<NoUnstableNestedComponents>, file: File): On {
    const isOxlint = file.language.isOxlint;
    const hasRelated = !isOxlint && NARROW_TABLE_19_BITS.some(x => mentionsBit(file, x));
    const hasJsx = file.hasExprs([ExprTag.Jsx]) || mentionsBit(file, CREATE_ELEMENT_BIT_2);
    const hasWrapperFunctions2 = isOxlint ? reactComponentWrapperFunctions(file).length !== 0 : hasWrapperFunctions(file);
    let on: Pinned<On> = On.new().classes();
    if (hasJsx || hasRelated) on = on.funcs();
    // For oxlint, a wrapper only makes a component out of a function that contains JSX.
    if (hasRelated || ((hasJsx || !isOxlint) && (hasWrapperFunctions2 || MEMO_OR_FORWARD_REF_BITS.some(x => mentionsBit(file, x)))))
      on = on.withExprs([ExprTag.Call]);
    // For upstream, whether a node is a component depends on the code before it, so the checks run in `finish`.
    if (isOxlint) return on.copy();
    return on.finish();
  }

  start(this: Pinned<NoUnstableNestedComponents>, file: File): Pinned<State> | null {
    const isOxlint = file.language.isOxlint;
    const canHaveComponents = isOxlint ? isJsx(file) : ReactUtilComponentsComponents.mayHaveAny(file);
    if (!canHaveComponents) return null;
    let components: Components | null;
    if (isOxlint) {
      const wrapperFunctions = reactComponentWrapperFunctions(file);
      components = new Components(FunctionsWithJsx.new(file), wrapperFunctions);
    } else {
      components = null;
    }
    const upstream: Pinned<Upstream> | null = !isOxlint
      ? new Upstream(
          /* detected */ ReactUtilComponentsComponents.new(file),
          Queue.default(),
          /* hasRelated */ NARROW_TABLE_19_BITS.some(x => mentionsBit(file, x)),
          hasWrapperFunctions(file),
        )
      : null;
    return new State(
      components,
      upstream,
      /* inJsxAttributeExpression */ AncestorMemo.default(),
      /* insideCreateElementPropsObject */ AncestorMemo.default(),
      /* nearestCreateElementCall */ AncestorMemo.default(),
      /* nearestObject */ AncestorMemo.default(),
      /* nearestJsxAttributeName */ AncestorMemo.default(),
      /* nearestCall */ AncestorMemo.default(),
      /* inComponent */ AncestorMemo.default(),
    );
  }

  onExpr(this: Pinned<NoUnstableNestedComponents>, e: Expr, cx: Pinned<Cx<Pinned<NoUnstableNestedComponents>, Pinned<State>>>): void {
    "use inline";
    this.listen({ kind: NodeKind.Expr, value: e }, cx);
  }

  onFunc(this: Pinned<NoUnstableNestedComponents>, func: Func, cx: Pinned<Cx<Pinned<NoUnstableNestedComponents>, Pinned<State>>>): void {
    "use inline";
    this.listen({ kind: NodeKind.Func, value: func }, cx);
  }

  onClass(
    this: Pinned<NoUnstableNestedComponents>,
    class_: Class,
    cx: Pinned<Cx<Pinned<NoUnstableNestedComponents>, Pinned<State>>>,
  ): void {
    this.listen({ kind: NodeKind.Class, value: class_ }, cx);
  }

  finish(this: Pinned<NoUnstableNestedComponents>, cx: Pinned<Cx<Pinned<NoUnstableNestedComponents>, Pinned<State>>>): void {
    const old = cx.state.upstream;
    cx.state.upstream = null;
    if (old === null) return;
    const { detected, queue } = old;
    for (let event = queue.popUntil(AT_END); event !== null; event = queue.popUntil(AT_END)) {
      detected.advance(event.at);
      reactNoUnstableNestedComponentsCheck(this, event.node, detected, cx);
    }
  }

  listen(this: Pinned<NoUnstableNestedComponents>, node: Node, cx: Pinned<Cx<Pinned<NoUnstableNestedComponents>, Pinned<State>>>): void {
    const upstream = cx.state.upstream;
    if (upstream === null) {
      reactNoUnstableNestedComponentsCheck(this, node, null, cx);
      return;
    }
    if (upstream.canReport(node)) upstream.queue.push(atEnter(node), 0, node);
  }
}

/** Upstream's `generateErrorMessageWithParentName`. `info` is `COMPONENT_AS_PROPS_INFO` or empty. */
const DO_NOT_DEFINE_COMPONENTS_DURING_RENDER: Message = Message.new(
  "",
  "Do not define components during render. React will see a new component type on every render and destroy the entire subtree\xe2\x80\x99s DOM nodes and state (https://reactjs.org/docs/reconciliation.html#elements-of-different-types). Instead, move this component definition out of the parent component{{parentName}}and pass data as props.{{info}}",
);

const NO_UNSTABLE_NESTED_COMPONENTS: Message = Message.new("", "Do not define components during render.");
const COMPONENT_AS_PROPS_INFO: string = " If you want to allow component creation in props, set allowAsProps option to true.";

/** How oxlint detects components. */
class Components implements Value {
  constructor(
    readonly functionsWithJsx: FunctionsWithJsx,
    readonly componentWrapperFunctions: Lasting<Json[]>,
  ) {}

  /**
   * Name of a function with JSX, a component class, or a call that creates a component.
   * `null` if `node` is none of these, `Some(None)` if it's unnamed.
   */
  nameOfCandidate(node: Node): Name | null | undefined {
    let name: Name | null;
    switch (node.kind) {
      case NodeKind.Func: {
        const func = node.value;
        if (asFunction(node) !== null && this.functionsWithJsx.functionContainsJsx(func)) {
          const funcName = func.getName();
          name = funcName !== null ? funcName.name : functionLikeName(node);
          break;
        }
        return undefined;
      }
      case NodeKind.Class: {
        const class_ = node.value;
        if (isEs6Component(node)) {
          const name = class_.getName();
          return name !== null ? name.name : functionLikeName(node);
        }
        return undefined;
      }
      case NodeKind.Expr: {
        const call = node.value.asCall();
        if (call !== null && this.isHocComponentCall(call)) {
          name = null;
          break;
        }
        return undefined;
      }
      default:
        return undefined;
    }
    return !this.isFirstArgumentOfHocCall(node) ? name : undefined;
  }

  /** `memo(forwardRef(() => <a />))` */
  isHocComponentCall(call: Call): boolean {
    let call2 = call;
    for (;;) {
      const name = calleeName(call2);
      if (!(name !== null && isHocCall(name.bytes(), this.componentWrapperFunctions))) return false;
      const first = call2.args().first(Expr);
      if (first === null) return false;
      const function_ = asFunctionExpression(first);
      if (function_ !== null) return this.functionsWithJsx.functionContainsJsx(function_);
      const inner = asCallExpression(first);
      if (inner !== null) call2 = inner;
      else return false;
    }
  }

  isFirstArgumentOfHocCall(node: Node): boolean {
    "use inline";
    const firstArgument = asFirstArgument(node);
    return firstArgument !== null && this.isHocComponentCall(firstArgument);
  }

  /**
   * oxlint's `find_parent_component_name` stops at the first ancestor for which this returns `Some`.
   * `null` if `ancestor` isn't a component, `Some(None)` if it's an unnamed one.
   */
  componentName(ancestor: Node): Name | null | undefined {
    switch (ancestor.kind) {
      case NodeKind.Func: {
        const func = ancestor.value;
        if (asFunction(ancestor) !== null) {
          if (!this.functionsWithJsx.functionContainsJsx(func) || this.isFirstArgumentOfHocCall(ancestor)) return undefined;
          const funcName = func.getName();
          const name = funcName !== null ? funcName.name : functionLikeName(ancestor);
          if (name !== null) return isReactComponentName(name.bytes()) ? name : undefined;
          return isAnonymousDefaultExport(ancestor) ? null : undefined;
        }
        break;
      }
      case NodeKind.Class: {
        const class_ = ancestor.value;
        if (isEs6Component(ancestor)) {
          const name = class_.getName();
          const name2 = name !== null ? name.name : functionLikeName(ancestor);
          const name3 = name2 !== null && isReactComponentName(name2.bytes()) ? name2 : null;
          return name3 ?? undefined;
        }
        break;
      }
      case NodeKind.Expr: {
        const call = ancestor.value.asCall();
        if (!(call !== null && this.isHocComponentCall(call))) return undefined;
        if (this.isFirstArgumentOfHocCall(ancestor)) return undefined;
        const likeName = functionLikeName(ancestor);
        const name = likeName !== null && isReactComponentName(likeName.bytes()) ? likeName : null;
        if (name !== null) return name;
        const firstArgumentName = hocFirstArgumentName(call);
        return firstArgumentName !== null && isReactComponentName(firstArgumentName.bytes()) ? firstArgumentName : null;
      }
    }
    return undefined;
  }
}

/** How upstream detects components. */
class Upstream implements Value {
  constructor(
    readonly detected: Inline<Pinned<ReactUtilComponentsComponents>>,
    /** The nodes upstream listens for, minus those that can't be reported. */
    readonly queue: Inline<Pinned<Queue>>,
    /** The file mentions one of `RELATED`. */
    readonly hasRelated: boolean,
    /** The settings define `componentWrapperFunctions`. */
    readonly hasWrapperFunctions: boolean,
  ) {}

  /** Returns false only if `node` can't be reported: it doesn't return JSX and can't be in the component list. */
  canReport(this: Pinned<Upstream>, node: Node): boolean {
    switch (node.kind) {
      case NodeKind.Func: {
        const func = node.value;
        return isFunctionWithBody(func) && (this.detected.isReturningJsxOrNull(node, Branches.Any) || this.canBeRelated(node));
      }
      case NodeKind.Class: {
        const class_ = node.value;
        if (class_.owner().kind === NodeKind.Stmt) return true;
        return false;
      }
      case NodeKind.Expr: {
        const call = node.value;
        let hasWrapperFunctions = this.hasWrapperFunctions;
        if (!hasWrapperFunctions) {
          const name = "memo";
          const callee = call.callee();
          hasWrapperFunctions = callee !== null && (callee.isIdent(name) || isMemberCalled(callee, name));
        }
        let holds = hasWrapperFunctions;
        if (!holds) {
          const name = "forwardRef";
          const callee = call.callee();
          holds = callee !== null && (callee.isIdent(name) || isMemberCalled(callee, name));
        }
        return holds || this.canBeRelated(node);
      }
      default:
        return false;
    }
  }

  /** True if `getRelatedComponent` can find `node`: it's a declaration, or its parent's `init`, `right` or `value`. */
  canBeRelated(this: Pinned<Upstream>, node: Node): boolean {
    if (!this.hasRelated) return false;
    const nodeOwnerOrSelf = nodeNodeOwnerOrSelf(node);
    if (nodeOwnerOrSelf.kind === NodeKind.Stmt) {
      return true;
    } else if (nodeOwnerOrSelf.kind === NodeKind.Expr) {
      const parent = nodeOwnerOrSelf.value.parent();
      switch (parent.kind) {
        case NodeKind.VarDecl:
        case NodeKind.Prop:
          return true;
        case NodeKind.Expr: {
          const parent2 = parent.value;
          const tag = parent2.tag();
          if (tag === ExprTag.Assign || tag === ExprTag.Binary) return true;
          return false;
        }
        case NodeKind.Stmt: {
          const parent2 = parent.value;
          const tag = parent2.tag();
          if (tag === StmtTag.ForIn || tag === StmtTag.ForOf) return true;
          return false;
        }
        default:
          return false;
      }
    } else {
      return false;
    }
  }
}

export class State implements Value {
  constructor(
    readonly components: Components | null,
    /** `null` when emulating oxlint. */
    public upstream: Pinned<Upstream> | null,
    readonly inJsxAttributeExpression: Inline<Pinned<AncestorMemo<boolean>>>,
    readonly insideCreateElementPropsObject: Inline<Pinned<AncestorMemo<boolean>>>,
    readonly nearestCreateElementCall: Inline<Pinned<AncestorMemo<Expr>>>,
    readonly nearestObject: Inline<Pinned<AncestorMemo<Expr>>>,
    readonly nearestJsxAttributeName: Inline<Pinned<AncestorMemo<Name | null, Name | null | undefined>>>,
    readonly nearestCall: Inline<Pinned<AncestorMemo<Expr>>>,
    /** Name of the enclosing component. `Some(None)` if it's unnamed. */
    readonly inComponent: Inline<Pinned<AncestorMemo<Name | null, Name | null | undefined>>>,
  ) {}

  moved(): State {
    return new State(
      this.components,
      this.upstream,
      this.inJsxAttributeExpression.moved(),
      this.insideCreateElementPropsObject.moved(),
      this.nearestCreateElementCall.moved(),
      this.nearestObject.moved(),
      this.nearestJsxAttributeName.moved(),
      this.nearestCall.moved(),
      this.inComponent.moved(),
    );
  }
}

/** `context.settings.componentWrapperFunctions` */
function hasWrapperFunctions(file: File): boolean {
  "use inline";
  return jsonGet(settings(file), letters("componentWrapperFunctions")) !== null;
}

/**
 * `node` is a `Func`, a `Class`, or a call `Expr`. `detected` has upstream's components at the point where ESLint
 * enters `node`.
 */
function reactNoUnstableNestedComponentsCheck(
  rule: Pinned<NoUnstableNestedComponents>,
  node: Node,
  detected: Pinned<ReactUtilComponentsComponents> | null,
  cx: Pinned<Cx<Pinned<NoUnstableNestedComponents>, Pinned<State>>>,
): void {
  const file = cx.base.file;
  const state = cx.state;
  const isOxlint = detected === null;
  // Checks that don't walk the tree come first. oxlint detects components by the JSX in a function and by name.
  let isComponent: boolean;
  const components = state.components;
  let isReturningJsx: boolean;
  if (detected !== null) {
    // `isReturningJsxOrNull` is already known for every function, so it's tested first.
    const detectedIsReturningJsx = detected.isReturningJsxOrNull(node, Branches.Any) && detected.isReturningJsx(node, Branches.Any);
    isComponent = detected.get(node) !== null;
    isReturningJsx = detectedIsReturningJsx;
  } else if (detected === null && components !== null) {
    const name = components.nameOfCandidate(node);
    if (name !== undefined) {
      isComponent = node.kind === NodeKind.Expr || (name !== null && isReactComponentName(name.bytes()));
      isReturningJsx = true;
    } else {
      return;
    }
  } else {
    return;
  }
  if (!isComponent && !isReturningJsx) return;
  const parent = parentNode(node, isOxlint);
  const outer = nodeNodeOwnerOrSelf(node);
  const property = parent !== null && isProperty(parent, outer, isOxlint) ? parent : null;
  const pragma = detected !== null ? detected.getPragmas().pragma : null;
  // Upstream's `isComponentInProp`
  const isComponentInProp =
    property !== null ||
    state.inJsxAttributeExpression.find(outer, (child, parent) => isInJsxAttributeExpression(child, parent, isOxlint)) === true
      ? isReturningJsx
      : !!mentionsBit(file, CREATE_ELEMENT_BIT_2) &&
        (pragma !== null
          ? isComponent && isComponentInsideCreateElementsProp(outer, pragma, state)
          : state.insideCreateElementPropsObject.find(outer, isInsideCreateElementPropsObject) === true);
  const isCandidate = isComponentInProp || isComponent || (detected !== null && isFunctionComponentInsideClassComponent(node, detected));
  if (!isCandidate || (isComponentInProp && rule.allowAsProps) || isMapCallback(node, isOxlint)) return;
  // `is_return_statement_of_hook`
  if (parent !== null && parent.kind === NodeKind.Stmt && parent.value.tag() === StmtTag.Return) {
    const expr = state.nearestCall.find(outer, (given, ancestor) => {
      const ancestorExpr = nodeAsExpr(ancestor);
      return ancestorExpr !== null && ancestorExpr.tag() === ExprTag.Call ? ancestorExpr : null;
    });
    const callee = expr !== null ? expr.callee() : null;
    if (callee !== null && (isOxlint ? isReactHook(callee) : isCalledAsAHook(callee))) return;
  }
  if (property !== null) {
    const f = (it: Node): Bytes | null => {
      if (isOxlint) {
        const objectProperty = asObjectProperty(it);
        if (objectProperty === null) return null;
        const key = objectProperty.key();
        const name = key !== null ? staticName(key) : null;
        return name !== null ? name.bytes() : null;
      }
      return getPropertyName(it);
    };
    const key = f(property);
    if (key !== null) {
      if ((isOxlint ? globMatch(rule.propNamePattern, key) : rule.minimatch.matches(key)) || (isOxlint && isText(key, "children"))) return;
    }
  }
  // Upstream only checks this for components declared in props.
  if (isOxlint || isComponentInProp) {
    if (isDirectJsxChildRenderProp(node, isOxlint)) return;
    const name = state.nearestJsxAttributeName.find_2(outer, (child, parent) => nearestJsxAttributeName(child, parent, isOxlint));
    const it = name !== undefined ? name : null;
    if (
      it !== null &&
      (it.is("children") || holdsFor(it.bytes(), it => (isOxlint ? globMatch(rule.propNamePattern, it) : rule.minimatch.matches(it))))
    )
      return;
  }
  const detected2 = detected;
  const stateComponents = state.components;
  let parentName: Bytes | null | undefined;
  if (detected2 !== null) {
    if (isInsideRenderMethod(node, detected2) || isStatelessComponentReturningNull(node, detected2)) return;
    const isInChainExpression = node.kind === NodeKind.Expr && node.value.isChainRoot();
    // Upstream identifies a component by its range, and the `ChainExpression` around a call has the same range.
    const parent = estreeParent(node);
    const parentComponent = isInChainExpression ? detected2.get(node) : parent.kind === NodeKind.File ? null : detected2.set(parent);
    parentName = parentComponent !== null ? resolveComponentName(detected2.component(parentComponent).node) : undefined;
  } else if (detected2 === null && stateComponents !== null) {
    const name = state.inComponent.find_2(outer, (given, ancestor) => stateComponents.componentName(ancestor));
    parentName = name !== undefined ? (name !== null ? name.bytes() : null) : undefined;
  } else {
    parentName = undefined;
  }
  if (parentName === undefined) return;
  const parentName2 = parentName;
  const span = estreeSpan(node);
  if (isOxlint) {
    const gone = pinned(
      cx.report(span, NO_UNSTABLE_NESTED_COMPONENTS).helpWith(() => {
        const parent = parentName2 !== null ? ` \`${asUtf8(parentName2)}\`` : "";
        const info = isComponentInProp ? " If you want to allow component creation in props, set `allowAsProps` option to true." : "";
        return `Move this component definition out of the parent component${parent} and pass data as props.${info}`;
      }),
    );
    gone.drop();
    // `is_allowed_render_prop`. Upstream only allows `children` as an attribute name, not as a property key.
    return;
  }
  // Exclude lowercase parents, e.g. function createTestComponent()
  // For a character outside the BMP, `parentName[0]` is a lone surrogate, which has no case.
  let isLowercase: boolean;
  if (parentName2 !== null) {
    const [first, size]: [u32, usize] = wtf8CodepointAt(parentName2, 0);
    isLowercase = first > 0xffff || (size <= parentName2.length && isLowerCase(cut(parentName2, 0, size)));
  } else {
    isLowercase = false;
  }
  if (!isLowercase) {
    const parentName: Pinned<Buf> | null =
      parentName2 !== null ? concat(letters(" \xe2\x80\x9c"), parentName2, letters("\xe2\x80\x9d ")) : null;
    const gone = pinned(
      cx
        .report(span, DO_NOT_DEFINE_COMPONENTS_DURING_RENDER)
        .data<Pinned<Buf>>("parentName", parentName ?? Buf.ofText(" "))
        .data("info", isComponentInProp ? COMPONENT_AS_PROPS_INFO : ""),
    );
    gone.drop();
  }
}

/**
 * Upstream's `isComponentInsideCreateElementsProp`, for a component. Also true if the call has no second argument and
 * `node` isn't inside an object, because both lookups then come back empty.
 */
function isComponentInsideCreateElementsProp(node: Node, pragma: Bytes, state: Pinned<State>): boolean {
  const createElementParent = state.nearestCreateElementCall.find(node, (given, ancestor) => {
    const expr = nodeAsExpr(ancestor);
    const expr2 = expr !== null && expr.tag() === ExprTag.Call ? expr : null;
    return expr2 !== null && isCreateElement(expr2, pragma) ? expr2 : null;
  });
  const call = createElementParent !== null ? createElementParent.asCall() : null;
  if (call === null) return false;
  const args = call.args().get(1, Expr);
  const expr = state.nearestObject.find(node, (given, it) => {
    const expr2 = nodeAsExpr(it);
    const expr3 = expr2 !== null && expr2.tag() === ExprTag.Object ? expr2 : null;
    return expr3 !== null && !expr3.isAssignmentTarget() ? expr3 : null;
  });
  return args === null || expr === null ? args === null && expr === null : args.eq2(expr);
}

/** Upstream's `isFunctionComponentInsideClassComponent`, for a `node` that returns JSX. */
function isFunctionComponentInsideClassComponent(node: Node, detected: Pinned<ReactUtilComponentsComponents>): boolean {
  if (!isInClassDeclaration(node, detected)) return false;
  const it = detected.getParentStatelessComponent(node);
  return it !== null && detected.getStatelessComponent(it) !== null;
}

/** `utils.getParentComponent(node).type === "ClassDeclaration"` */
function isInClassDeclaration(node: Node, detected: Pinned<ReactUtilComponentsComponents>): boolean {
  "use inline";
  const it = getParentEs6Component(node, detected.getPragmas());
  return it !== null && it.owner().kind === NodeKind.Stmt;
}

function isInsideRenderMethod(node: Node, detected: Pinned<ReactUtilComponentsComponents>): boolean {
  const nodeOwnerOrSelf = nodeNodeOwnerOrSelf(node);
  let holds: boolean = false;
  if (nodeOwnerOrSelf.kind === NodeKind.Member) {
    const method = nodeOwnerOrSelf.value;
    const key = method.key();
    const bytes = key !== null ? nameOfKey(key) : null;
    if (bytes !== null && isText(bytes, "render")) holds = true;
  }
  return holds && isInClassDeclaration(node, detected);
}

function isStatelessComponentReturningNull(node: Node, detected: Pinned<ReactUtilComponentsComponents>): boolean {
  const statelessComponent = detected.getStatelessComponent(node);
  return statelessComponent !== null && !detected.isReturningJsx(statelessComponent, Branches.Any);
}

function resolveComponentName(node: Node): Bytes | null {
  switch (node.kind) {
    case NodeKind.Func: {
      const func = node.value;
      if (func.isArrow()) {
        const parent = estreeParent(node);
        if (parent.kind === NodeKind.VarDecl) {
          const declarator = parent.value;
          const ident = declarator.pat().asIdent();
          return ident !== null ? ident.bytes() : null;
        }
        return null;
      }
      const nodeFunc = node.value;
      const name = nodeFunc.getName();
      return name !== null ? name.bytes() : null;
    }
    case NodeKind.Class: {
      const class_ = node.value;
      const name = class_.getName();
      return name !== null ? name.bytes() : null;
    }
    case NodeKind.VarDecl: {
      const declarator = node.value;
      const ident = declarator.pat().asIdent();
      return ident !== null ? ident.bytes() : null;
    }
    default:
      return null;
  }
}

/** `HOOK_REGEXP.test(callee.name)` */
function isCalledAsAHook(callee: Expr): boolean {
  const ident = callee.asIdent();
  const afterUse = ident !== null ? stripPrefix(ident.bytes(), "use") : null;
  const it = afterUse !== null ? (afterUse.length > 0 ? afterUse[0] : null) : null;
  return it !== null && (isAsciiUpper(it) || isAsciiDigit(it));
}

/** True if `child`'s `parent` is a `Property`. Upstream also counts a property of an object pattern. */
function isProperty(parent: Node, child: Node, isOxlint: boolean): boolean {
  if (parent.kind === NodeKind.PatProp) {
    const property = parent.value;
    if (isOxlint) return false;
    const expr = property.default();
    return !(expr !== null && nodeEq({ kind: NodeKind.Expr, value: expr }, child));
  }
  return asObjectProperty(parent) !== null;
}

/**
 * Parent of a function, class or call. `null` if the node is a whole optional chain or, for oxlint (which has nodes
 * for parentheses), is parenthesized.
 */
function parentNode(node: Node, isOxlint: boolean): Node | null {
  const outer = nodeNodeOwnerOrSelf(node);
  if (outer.kind === NodeKind.Expr) {
    const e = outer.value;
    // A method's function has the method as its parent.
    return !(isOxlint && e.isParenthesized()) && !e.isChainRoot() ? e.parent() : null;
  }
  if (outer.kind === NodeKind.Member) return outer;
  return nodeParent(outer);
}

/** Returns the enclosing call if `argument` is its first argument. */
function asFirstArgument(argument: Node): Call | null {
  const astNodeNode = parentNode(argument, true);
  if (astNodeNode === null) return null;
  const expr = nodeAsExpr(astNodeNode);
  if (expr === null) return null;
  const call = expr.asCall();
  if (call === null) return null;
  const args = call.args().first(Expr);
  return args !== null && nodeEq({ kind: NodeKind.Expr, value: args }, nodeNodeOwnerOrSelf(argument)) ? call : null;
}

/** The `A` of `memo(forwardRef(function A() {}))`. */
function hocFirstArgumentName(call: Call): Name | null {
  for (;;) {
    const it = call.args().first(Expr);
    if (!(it !== null && !it.isParenthesized() && !it.isChainRoot())) return null;
    const kind = it.kind();
    if (kind.kind === ExprKindTag.Fn) {
      const func = kind.value;
      if (!func.isArrow()) {
        const name = func.getName();
        return name !== null ? name.name : null;
      }
    }
    if (kind.kind === ExprKindTag.Call) call = kind.value;
    else return null;
  }
}

/** Name of the variable, property or assignment target that `node` is assigned to. */
function functionLikeName(node: Node): Name | null {
  const parent = parentNode(node, true);
  if (parent === null) return null;
  switch (parent.kind) {
    case NodeKind.VarDecl:
      return parent.value.pat().asIdent();
    case NodeKind.Prop: {
      const objectProperty = asObjectProperty(parent);
      if (objectProperty === null) return null;
      const key = objectProperty.key();
      return key !== null ? staticName(key) : null;
    }
    case NodeKind.Expr: {
      const assign = parent.value;
      if (assign.tag() === ExprTag.Assign) {
        const left = assign.left();
        if (left === null) return null;
        return left.asIdent() ?? staticPropertyName(left);
      }
      break;
    }
  }
  return null;
}

function isAnonymousDefaultExport(node: Node): boolean {
  const nodeOwnerOrSelf = nodeNodeOwnerOrSelf(node);
  if (nodeOwnerOrSelf.kind === NodeKind.Stmt) return nodeOwnerOrSelf.value.isDefaultExport();
  const parentNode2 = parentNode(node, true);
  if (parentNode2 !== null && parentNode2.kind === NodeKind.Stmt) {
    if (parentNode2.value.tag() === StmtTag.ExportDefault) return true;
  }
  return false;
}

/** True if `child` is the `e` in `{e}`. */
function isInJsxExpressionContainer(child: Node): boolean {
  "use inline";
  if (child.kind === NodeKind.Expr) {
    const e = child.value;
    if (e.tag() !== ExprTag.Spread && e.jsxContainerSpan() !== null) return true;
  }
  return false;
}

/**
 * One step of the ancestor walk. For oxlint, true if the nearest enclosing `{}` belongs to an attribute, with no
 * element, function or class in between. For upstream, true if any enclosing `{}` belongs to an attribute.
 */
function isInJsxAttributeExpression(child: Node, parent: Node, isOxlint: boolean): boolean | null {
  if (isInJsxExpressionContainer(child) && (isOxlint || parent.kind === NodeKind.Prop)) return parent.kind === NodeKind.Prop;
  if (!isOxlint) return null;
  switch (parent.kind) {
    case NodeKind.Expr:
      if (parent.value.tag() === ExprTag.Jsx) return false;
      break;
    case NodeKind.Func:
      if (asFunction(parent) !== null) return false;
      break;
    case NodeKind.Class:
      return false;
  }
  return null;
}

/** One step of the ancestor walk. True if the first object that's a `createElement` argument is the second argument. */
function isInsideCreateElementPropsObject(child: Node, parent: Node): boolean | null {
  const it = nodeAsExpr(child);
  if (!(it !== null && it.tag() === ExprTag.Object && !it.isParenthesized())) return null;
  const expr = nodeAsExpr(parent);
  if (expr === null) return null;
  const call = expr.asCall();
  if (!(call !== null && isCreateElementCall(call))) return null;
  const args = call.args().get(1, Expr);
  return args !== null && args.eq2(it);
}

/** One step of the ancestor walk. Returns the name of the attribute whose `{}` encloses the node. */
function nearestJsxAttributeName(child: Node, parent: Node, isOxlint: boolean): Name | null | undefined {
  if (isInJsxExpressionContainer(child)) {
    if (parent.kind !== NodeKind.Prop) return null;
    const attribute = parent.value;
    const key = attribute.key();
    const name = key !== null ? key.getName() : null;
    return name !== null && !containsChar(name.bytes(), ch(":")) ? name : null;
  }
  // oxlint stops at the nearest element.
  return isOxlint && parent.kind === NodeKind.Expr && parent.value.tag() === ExprTag.Jsx ? null : undefined;
}

/** `<a>{() => <b />}</a>`. Upstream accepts anything in the braces, not only a function. */
function isDirectJsxChildRenderProp(node: Node, isOxlint: boolean): boolean {
  if (!((!isOxlint || node.kind === NodeKind.Func) && isInJsxExpressionContainer(nodeNodeOwnerOrSelf(node)))) return false;
  const parentNode2 = parentNode(node, isOxlint);
  if (parentNode2 !== null && parentNode2.kind === NodeKind.Expr) {
    const kind = parentNode2.value.kind();
    if (kind.kind === ExprKindTag.Jsx && !kind.value.isFragment()) return true;
  }
  return false;
}

/** `a.map(node)`. Upstream also accepts `a.map(b, node)`, `new a.map(node)`, and a `node` that is itself `a.map()`. */
function isMapCallback(node: Node, isOxlint: boolean): boolean {
  if (!isOxlint) {
    const expr = nodeAsExpr(node);
    const callee = expr !== null ? expr.callee() : null;
    if (callee !== null && isMemberCalled(callee, "map")) return true;
    const it = parentNode(node, isOxlint);
    if (it !== null) {
      const expr = nodeAsExpr(it);
      const expr2 = expr !== null ? expr.callee() : null;
      return expr2 !== null && isMemberCalled(expr2, "map");
    }
    return false;
  }
  const call = asFirstArgument(node);
  if (call === null) return false;
  const member = asMemberExpression(call.callee());
  const name = member !== null ? staticPropertyName(member) : null;
  return name !== null && name.is("map");
}
