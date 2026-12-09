"use on demand";
"use among threads";
import { type Bytes, bytesOf, isSame, isText } from "../../../rust/bytes.ts";
import { isSomeAnd, orderOf } from "../../../rust/core.ts";
import { Vec, mappedList, pinned, vecCopied, vecOf } from "../../../rust/vec.ts";
import { bitOf, letters, u64 } from "dough";
import { sortSliceUnstable } from "../../collections/index-sort.ts";
import { Func, KeyKindTag, Param, Prop } from "../ast/decl.ts";
import { Expr, ExprKindTag } from "../ast/expr.ts";
import type { Iter, List } from "../ast/index.ts";
import { type Name, OfNameName } from "../ast/name.ts";
import { nodeAsExpr, nodeOwnerOrSelf } from "../ast/node.ts";
import { PatKindTag, PatProp } from "../ast/pat.ts";
import { Stmt, StmtKindTag, StmtTag, VarDecl } from "../ast/stmt.ts";
import { type Node, NodeKind } from "../ast/walk.ts";
import {
  PropertyKind,
  getKeyValue,
  getPropertyName as reactUtilAstGetPropertyName,
  getPropertyNameNode,
  inConstructor,
  isAssignmentLhs,
  propertyFunc,
  unwrapTsAsExpression,
} from "./util-ast.ts";
import { type Pragmas, getParentEs5Component, getParentEs6Component } from "./util-component-util.ts";
import { type Components, Instructions, Visit } from "./util-components.ts";
import { type ComponentId, type ComponentsListComponent, DeclaredPropTypes, UsedPropType } from "./util-components-list.ts";
import { isMemberCalled } from "./util-is-create-element.ts";
import { isInObjectPrototype } from "./util-prop-types.ts";
import { getReactVersionFromContext } from "./util-version.ts";
import { type File, groupedExpr } from "../runner.ts";
import { nodeScope } from "../semantic/index.ts";
import { fileNameOf } from "../source.ts";
import { AncestorMemo } from "../utils/ancestor-memo.ts";
import { isFunctionWithBody, isMemberExpression } from "../utils/ast-utils.ts";
import { estreeParent, estreeTypeName } from "../utils/estree-compat.ts";
import { CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { init, isSafeToRecurse } from "../../model/core/util.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { ExprTag, PropKind } from "../../sema/hir.ts";

class UsedPropTypesInstructionsAsInstructions extends Instructions {
  constructor(readonly it: Pinned<UsedPropTypesInstructions>) {
    super();
  }

  nodes(a: File, b: (a: Node, b: Visit) => void): void {
    this.it.nodes(a, b);
  }

  enter(a: Node, b: Pinned<Components>): void {
    this.it.enter(a, b);
  }

  exit(a: Node, b: Pinned<Components>): void {
    this.it.exit(a, b);
  }

  programExit(a: Pinned<Components>): void {
    this.it.programExit(a);
  }
}

const LIFE_CYCLE_METHODS: [Bytes, Bytes, Bytes, Bytes] = [
  letters("componentWillReceiveProps"),
  letters("shouldComponentUpdate"),
  letters("componentWillUpdate"),
  letters("componentDidUpdate"),
];

const ASYNC_SAFE_LIFE_CYCLE_METHODS: [Bytes, Bytes, Bytes, Bytes] = [
  letters("getDerivedStateFromProps"),
  letters("getSnapshotBeforeUpdate"),
  letters("UNSAFE_componentWillReceiveProps"),
  letters("UNSAFE_componentWillUpdate"),
];

const COMPUTED_PROP: Bytes = bytesOf("__COMPUTED_PROP__");

/** `parentNames.concat(name)` */
function utilUsedPropTypesConcat(parentNames: Lasting<Bytes[]>, name: Bytes): Vec<Bytes> {
  "use inline";
  const allNames = pinned(vecCopied(parentNames, 64));
  allNames.push(name);
  return allNames.moved();
}

/**
 * `createPropVariables`: maps a variable's name to its definition. Where upstream copies the map
 * for a scope, this records what the scope overwrites and restores it at the end.
 */
class PropVariables implements Value {
  constructor(
    readonly propVariables: Inline<Pinned<HashMap<Name, Pinned<Vec<Bytes>>, typeof OfNameName>>>,
    public hasBeenWritten: boolean,
    /** For each scope that has its own map upstream: the length of `overwritten` before it. */
    readonly stack: Inline<Pinned<Vec<usize | null>>>,
    readonly overwritten: Inline<Pinned<Vec<[Name, Pinned<Vec<Bytes>> | null]>>>,
  ) {}

  static new(): PropVariables {
    "use inline";
    return new PropVariables(
      /* propVariables */ HashMap.default2(OfNameName),
      /* hasBeenWritten */ false,
      /* stack */ vecOf<usize | null>([null]),
      /* overwritten */ new Vec<[Name, Pinned<Vec<Bytes>> | null]>(),
    );
  }

  /**
   * Like upstream, this leaves `hasBeenWritten` as the last `popScope` set it. So after a
   * `popScope`, a new scope inside a scope that has written keeps writing to that outer scope's
   * map.
   */
  pushScope(this: Pinned<PropVariables>): void {
    this.stack.push(null);
  }

  popScope(this: Pinned<PropVariables>): void {
    const before = this.stack.length > 0 ? this.stack.pop() : undefined;
    if (before !== undefined && before !== null) {
      while (this.overwritten.length > before) {
        if (this.overwritten.length === 0) break;
        const [name, allNames] = this.overwritten.pop();
        if (allNames !== null) {
          this.propVariables.insert_4<Pinned<Vec<Bytes>>>(name, allNames);
        } else {
          const i = this.propVariables.find(name);
          if (i !== null) this.propVariables.rows.remove_6(i);
        }
      }
    }
    this.hasBeenWritten = this.stack.length > 0 && this.stack.room[this.stack.length - 1] !== null;
  }

  /** Adds a variable name to the current scope. */
  set(this: Pinned<PropVariables>, name: Name, allNames: Pinned<Vec<Bytes>>): void {
    // copy on write
    if (!this.hasBeenWritten) {
      const last = this.stack.length - 1;
      if (this.stack.length > 0) {
        if (this.stack.room[last] === null) this.stack.room[last] = this.overwritten.length;
      }
    }
    const before = this.propVariables.insert_4<Pinned<Vec<Bytes>>>(name, allNames);
    this.overwritten.push([name, before]);
  }

  /** Returns a variable's definition. */
  get(this: Pinned<PropVariables>, name: Name): Pinned<Vec<Bytes>> | null {
    return this.propVariables.get(name);
  }
}

function isCommonVariableNameForProps(name: Name): boolean {
  return name.isAny(["props", "nextProps", "prevProps"]);
}

function mustBeValidated(component: Pinned<ComponentsListComponent>): boolean {
  return !component.ignorePropsValidation;
}

/** True if `name` is in `LIFE_CYCLE_METHODS`, or in the async-safe list if that's checked too. */
function isNameOfLifeCycleMethod(name: Bytes, checkAsyncSafeLifeCycles: boolean): boolean {
  return (
    isSame(name, LIFE_CYCLE_METHODS[0]) ||
    isSame(name, LIFE_CYCLE_METHODS[1]) ||
    isSame(name, LIFE_CYCLE_METHODS[2]) ||
    isSame(name, LIFE_CYCLE_METHODS[3]) ||
    (checkAsyncSafeLifeCycles &&
      (isSame(name, ASYNC_SAFE_LIFE_CYCLE_METHODS[0]) ||
        isSame(name, ASYNC_SAFE_LIFE_CYCLE_METHODS[1]) ||
        isSame(name, ASYNC_SAFE_LIFE_CYCLE_METHODS[2]) ||
        isSame(name, ASYNC_SAFE_LIFE_CYCLE_METHODS[3])))
  );
}

/**
 * `node.parent` if it has a `key`, for a function, a class or a field's initializer. The result is
 * a `Member` or a `Prop`.
 */
function parentWithKey(node: Node): Node | null {
  const sourceNode = nodeOwnerOrSelf(node);
  if (sourceNode.kind === NodeKind.Member) {
    const member = sourceNode.value;
    // A signature is the node itself.
    return !member.isSignature() ? sourceNode : null;
  }
  if (sourceNode.kind === NodeKind.Expr) {
    const e = sourceNode.value;
    const parent = e.parent();
    if (parent.kind === NodeKind.Prop) return parent;
    if (parent.kind === NodeKind.Member) {
      const member = parent.value;
      // A decorator doesn't count.
      return member.init()?.eq2(e) === true ? parent : null;
    }
    return null;
  }
  return null;
}

function inLifeCycleMethod(node: Node, checkAsyncSafeLifeCycles: boolean): boolean {
  const iterator = pinned(nodeScope(node).chain());
  let found: boolean = false;
  for (let iteratorScope = iterator.iteratorNext(); iteratorScope !== null; iteratorScope = iterator.iteratorNext()) {
    const node = parentWithKey(iteratorScope.node());
    const name = node !== null ? reactUtilAstGetPropertyName(node) : null;
    if (name !== null && isNameOfLifeCycleMethod(name, checkAsyncSafeLifeCycles)) {
      found = true;
      break;
    }
  }
  return found;
}

/** `isNodeALifeCycleMethod`, for a `Member`, a `Prop` or a `PatProp`. */
function isNodeALifeCycleMethod(node: Node, checkAsyncSafeLifeCycles: boolean): boolean {
  if (node.kind === NodeKind.Member && node.value.isConstructor()) return true;
  const name = reactUtilAstGetPropertyName(node);
  return name !== null && isNameOfLifeCycleMethod(name, checkAsyncSafeLifeCycles);
}

function isSetStateUpdater(node: Func): boolean {
  const functionExpr = nodeAsExpr(node.owner());
  if (functionExpr === null) return false;
  const expr = nodeAsExpr(functionExpr.parent());
  const parent = expr !== null ? expr.asCall() : null;
  // Make sure we are in the updater not the callback
  return (
    parent !== null &&
    isMemberCalled(unwrapTsAsExpression(parent.callee()), "setState") &&
    isSomeAnd(parent.args().first(Expr), args => args.eq2(functionExpr))
  );
}

/** `param.name` */
function nameOfParam(param: Param): Name | null {
  const isPattern = !param.isRest() && !param.isParameterProperty() && param.default() === null;
  const ident = param.pat().asIdent();
  return ident !== null && isPattern ? ident : null;
}

function isPropArgumentInSetStateUpdater(node: Node, name: Name): boolean {
  const iterator = pinned(nodeScope(node).chain());
  let propArgument: Param | null = null;
  for (let iteratorScope = iterator.iteratorNext(); iteratorScope !== null; iteratorScope = iterator.iteratorNext()) {
    const node = iteratorScope.node();
    if (node.kind === NodeKind.Func && isSetStateUpdater(node.value)) {
      const block = node.value;
      block.thisParam();
      const iterator = block.params().intoIter();
      const thisParam = block.thisParam();
      const params: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
      const blockIterator: Pinned<Iter<Param>> = block.params().intoIter();
      let param: Param | null = null;
      let count = 0;
      outer2: {
        for (const param2 of params) {
          if (!(count++ >= 1)) continue;
          param = param2;
          break outer2;
        }
        for (let next: Param | null = blockIterator.next(Param); next !== null; next = blockIterator.next(Param)) {
          if (!(count++ >= 1)) continue;
          param = next;
          break outer2;
        }
      }
      if (param !== null) {
        propArgument = param;
        break;
      }
    }
  }
  const name2 = propArgument !== null ? nameOfParam(propArgument) : null;
  return name2 !== null && name2.eq2(name);
}

function isInClassComponent(node: Node, pragmas: Pragmas): boolean {
  "use inline";
  return getParentEs6Component(node, pragmas) !== null || getParentEs5Component(node, pragmas) !== null;
}

/** `isThisDotProps`, for a node as its parent sees it. */
function isThisDotProps(node: Expr): boolean {
  "use inline";
  if (!isMemberCalled(node, "props")) return false;
  const nodeObject = node.object();
  return nodeObject !== null && unwrapTsAsExpression(nodeObject).tag() === ExprTag.This;
}

/** `isPropTypesUsageByMemberExpression`: `this.props.*`, `props.*`, `prevProps.*`, `nextProps.*`. */
function isPropTypesUsageByMemberExpression(node: Expr, pragmas: Pragmas, checkAsyncSafeLifeCycles: boolean): boolean {
  const nodeObject = node.object();
  const unwrappedObjectNode = nodeObject !== null ? unwrapTsAsExpression(nodeObject) : null;
  if (unwrappedObjectNode === null) return false;
  const name = unwrappedObjectNode.asIdent();
  const member: Node = { kind: NodeKind.Expr, value: node };
  // this.props.*
  // props.* or prevProps.* or nextProps.*
  // this.setState((_, props) => props.*))
  if (isInClassComponent(member, pragmas))
    return (
      isThisDotProps(unwrappedObjectNode) ||
      (name !== null &&
        isCommonVariableNameForProps(name) &&
        (inLifeCycleMethod(member, checkAsyncSafeLifeCycles) || inConstructor(member))) ||
      (name !== null && isPropArgumentInSetStateUpdater(member, name))
    );
  // props.* in function component
  return name !== null && name.is("props") && !isAssignmentLhs(node);
}

/** `getPropertyName`. The result can be empty. */
function getPropertyName(node: Expr, pragmas: Pragmas, checkAsyncSafeLifeCycles: boolean): Bytes | null {
  const kind = node.kind();
  if (kind.kind === ExprKindTag.Dot) {
    const name = kind.name;
    return !node.isPrivateMember() ? name.bytes() : null;
  }
  if (kind.kind === ExprKindTag.Index) {
    const index = kind.index;
    const indexKind = index.kind();
    switch (indexKind.kind) {
      case ExprKindTag.Dot:
      case ExprKindTag.Index:
        if (!index.isChainRoot()) return null;
        break;
      case ExprKindTag.String:
        // Accept computed properties that are literal strings
        // Accept number as well but only accept props[123]
        return indexKind.value.bytes();
      case ExprKindTag.Number:
        if (isPropTypesUsageByMemberExpression(node, pragmas, checkAsyncSafeLifeCycles)) return index.text();
        break;
    }
    return COMPUTED_PROP;
  }
  return null;
}

/** `param.type === "AssignmentPattern" ? param.left.properties : param.properties` */
function propertiesOfParam(param: Param): List<PatProp> | null {
  const kind = param.pat().kind();
  if (kind.kind === PatKindTag.Object) {
    const properties = kind.value;
    if (!param.isRest() && !param.isParameterProperty()) return properties;
  }
  return null;
}

/** `isSetStateUpdater(node) ? node.params[1] : node.params[0]` */
function propParam(node: Func): Param | null {
  node.thisParam();
  const iterator = node.params().intoIter();
  isSetStateUpdater(node);
  const thisParam = node.thisParam();
  const params: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
  const nodeIterator: Pinned<Iter<Param>> = node.params().intoIter();
  const setStateUpdater = isSetStateUpdater(node);
  let found: Param | null = null;
  let count = 0;
  outer: {
    for (const param of params) {
      if (!(count++ >= bitOf(setStateUpdater))) continue;
      found = param;
      break outer;
    }
    for (let next: Param | null = nodeIterator.next(Param); next !== null; next = nodeIterator.next(Param)) {
      if (!(count++ >= bitOf(setStateUpdater))) continue;
      found = next;
      break outer;
    }
  }
  return found;
}

/** `components.get(utils.getParentComponent(node))` */
function getParentComponent(node: Node, components: Pinned<Components>): ComponentId | null {
  "use inline";
  const parentComponent = components.getParentComponent(node);
  if (parentComponent === null) return null;
  return components.get(parentComponent);
}

/** `components.set(component ? component.node : node, ..)`. Returns the component whose properties are assigned. */
function utilUsedPropTypesSet(component: ComponentId | null, node: Node, components: Pinned<Components>): ComponentId | null {
  "use inline";
  const node2 = component !== null ? components.component(component).node : node;
  return components.set(node2);
}

/** `usedPropTypes` in `markPropTypesAsUsed`. */
class UsedPropTypes implements Value {
  constructor(
    /** Set if it's this component's own array. Then a push lands in the component immediately, duplicates included. */
    public of: ComponentId | null,
    /**
     * Otherwise it's a separate array. At the end, the entries that the component doesn't have yet
     * are merged in.
     */
    readonly new_: Inline<Pinned<Vec<UsedPropType>>>,
  ) {}

  push(this: Pinned<UsedPropTypes>, usedPropType: UsedPropType, components: Pinned<Components>): void {
    const id = this.of;
    if (id !== null) {
      const component = components.componentMut(id);
      const own = component.usedPropTypes;
      if (own !== null) {
        own.push(usedPropType);
        return;
      }
    }
    this.new_.push(usedPropType);
  }
}

/** `JSXSpreadAttribute(node)` */
function jsxSpreadAttribute(node: Prop, components: Pinned<Components>): void {
  const component = getParentComponent({ kind: NodeKind.Prop, value: node }, components);
  const id = utilUsedPropTypesSet(component, { kind: NodeKind.Prop, value: node }, components);
  if (id !== null) {
    const expr = node.value();
    const next = expr === null || expr.tag() !== ExprTag.Object;
    components.componentMut(id).ignoreUnusedPropTypesValidation = next;
  }
}

class UsedPropTypesInstructions implements Value {
  constructor(
    readonly checkAsyncSafeLifeCycles: boolean,
    readonly propVariables: Inline<Pinned<PropVariables>>,
    /** Cache for `isInLifeCycleMethod`. */
    readonly lifeCycleMethods: Inline<Pinned<AncestorMemo<true>>>,
  ) {}

  /** `isInLifeCycleMethod`, for a node that isn't a `MethodDefinition` or `Property` itself. */
  isInLifeCycleMethod(this: Pinned<UsedPropTypesInstructions>, node: Node): boolean {
    const checkAsyncSafeLifeCycles = this.checkAsyncSafeLifeCycles;
    const found = this.lifeCycleMethods.findWith(node, estreeParent, (given, parent) => {
      const isMethodDefinitionOrProperty =
        parent.kind === NodeKind.Member
          ? estreeTypeName(parent) === "MethodDefinition"
          : parent.kind === NodeKind.Prop || parent.kind === NodeKind.PatProp;
      return (isMethodDefinitionOrProperty && isNodeALifeCycleMethod(parent, checkAsyncSafeLifeCycles)) || null;
    });
    return found !== null;
  }

  /** `markPropTypesAsUsed`, for a `MemberExpression`, a function or an `ObjectPattern`. */
  markPropTypesAsUsed(
    this: Pinned<UsedPropTypesInstructions>,
    node: Node,
    parentNames: Lasting<Bytes[]>,
    components: Pinned<Components>,
  ): void {
    if (!isSafeToRecurse(init())) return;
    let direct: UsedPropType | null = null;
    let properties: List<PatProp> | null = null;
    switch (node.kind) {
      case NodeKind.Expr: {
        const member = node.value;
        const pragmas = components.getPragmas();
        const name: Bytes | null = getPropertyName(member, pragmas, this.checkAsyncSafeLifeCycles);
        if (name !== null && name.length !== 0) {
          const allNames = pinned(utilUsedPropTypesConcat(parentNames, name));
          const parent = member.parent();
          if (!member.isChainRoot()) {
            if (parent.kind === NodeKind.Expr && parent.value.object()?.eq2(member) === true && isMemberExpression(parent.value)) {
              const parent2 = parent.value;
              // Its parent is a `ChainExpression`.
              // Match props.foo.bar, don't match bar[props.foo]
              this.markPropTypesAsUsed({ kind: NodeKind.Expr, value: parent2 }, allNames.all(), components);
            } else if (parent.kind === NodeKind.VarDecl) {
              const parent2 = parent.value;
              const kind = parent2.pat().kind();
              if (kind.kind === PatKindTag.Object) {
                // Handle the destructuring part of `const {foo} = props.a.b`
                const id: Node = { kind: NodeKind.Pat, value: parent2.pat() };
                this.markPropTypesAsUsed(id, allNames.all(), components);
              } else if (kind.kind === PatKindTag.Ident) {
                const id = kind.value;
                // const a = props.a
                this.propVariables.set(id, allNames.clone());
              }
            }
          }
          // Do not mark computed props as used.
          const at = getPropertyNameNode(node);
          direct =
            at !== null && !isSame(name, COMPUTED_PROP)
              ? new UsedPropType(name, /* isNumber */ false, allNames, at, /* isProperty */ false)
              : null;
        }
        break;
      }
      case NodeKind.Func: {
        const func = node.value;
        if (!func.hasBody()) break;
        const nodeFunc = node.value;
        // Upstream skips a `TSEmptyBodyFunctionExpression`.
        const param = propParam(nodeFunc);
        properties = param !== null ? propertiesOfParam(param) : null;
        break;
      }
      case NodeKind.Pat: {
        const pat = node.value;
        const kind = pat.kind();
        if (kind.kind === PatKindTag.Object) properties = kind.value;
        else return;
        break;
      }
      default:
        return;
    }
    const component = getParentComponent(node, components);
    const known = component !== null ? components.component(component) : null;
    const usedPropTypes = pinned(
      new UsedPropTypes(component !== null && known !== null && known.usedPropTypes !== null ? component : null, new Vec<UsedPropType>()),
    );
    let ignoreUnusedPropTypesValidation: boolean = known !== null && known.ignoreUnusedPropTypesValidation;
    // Ignore Object methods
    if (direct !== null && !isInObjectPrototype(direct.name)) usedPropTypes.push(direct, components);
    const all: Lasting<List<PatProp>[]> = properties !== null ? [properties] : [];
    outer: for (const part of all) {
      for (const property of part.each(PatProp)) {
        const key = property.key();
        if (property.isRest() || (key !== null && key.isComputed())) {
          ignoreUnusedPropTypesValidation = true;
          break outer;
        }
        // Only a computed key produces an owned value, and those were handled above.
        const keyValue = getKeyValue({ kind: NodeKind.PatProp, value: property });
        if (!(keyValue !== null && keyValue.kind === CowKind.Borrowed)) break outer;
        const propName = keyValue.value;
        // `!propName`
        if (propName.length === 0) break outer;
        const keyKind = key !== null ? key.kind : null;
        if (keyKind !== null && keyKind.kind === KeyKindTag.Number && keyKind.value.is("0")) break outer;
        const allNames = pinned(utilUsedPropTypesConcat(parentNames, propName));
        const keyKind2 = key !== null ? key.kind : null;
        const usedPropType: UsedPropType = new UsedPropType(
          propName,
          keyKind2 !== null && keyKind2.kind === KeyKindTag.Number,
          allNames.clone(),
          /* at */ property.span(),
          /* isProperty */ true,
        );
        usedPropTypes.push(usedPropType, components);
        const kind = property.value().kind();
        if (property.default() === null) {
          if (kind.kind === PatKindTag.Object) {
            // The value is an `AssignmentPattern`.
            const value: Node = { kind: NodeKind.Pat, value: property.value() };
            this.markPropTypesAsUsed(value, allNames.all(), components);
            // That call replaced the component's array.
            usedPropTypes.of = null;
          } else if (kind.kind === PatKindTag.Ident) {
            const value = kind.value;
            this.propVariables.set(value, allNames);
          }
        }
      }
    }
    const id = utilUsedPropTypesSet(component, node, components);
    if (id !== null) {
      const component = components.componentMut(id);
      component.ignoreUnusedPropTypesValidation = ignoreUnusedPropTypesValidation;
      if (usedPropTypes.new_.length !== 0) component.mergeUsedPropTypes(usedPropTypes.new_.moved());
    }
  }

  markDestructuredFunctionArgumentsAsUsed(this: Pinned<UsedPropTypesInstructions>, node: Func, components: Pinned<Components>): void {
    const param = propParam(node);
    const destructuring = (param !== null ? propertiesOfParam(param) : null) !== null;
    if (destructuring) {
      let holds = components.get({ kind: NodeKind.Func, value: node }) !== null;
      if (!holds) {
        const f = (): Node | null => {
          // A declaration's parent is a block, the program or an `export`, none of which is a component.
          const functionExpr = nodeAsExpr(node.owner());
          if (functionExpr === null) return null;
          // It's in a `JSXExpressionContainer` or a `Decorator`.
          const parent = estreeParent({ kind: NodeKind.Func, value: node });
          if (functionExpr.jsxContainerSpan() !== null) return null;
          if (parent.kind === NodeKind.Class) {
            const class_ = parent.value;
            if (class_.extends()?.eq2(functionExpr) !== true) return null;
          }
          return parent;
        };
        const f2 = f();
        holds = f2 !== null && components.get(f2) !== null;
      }
      if (holds) this.markPropTypesAsUsed({ kind: NodeKind.Func, value: node }, [], components);
    }
  }

  handleSetStateUpdater(this: Pinned<UsedPropTypesInstructions>, node: Func, components: Pinned<Components>): void {
    node.thisParam();
    const iterator = node.params().intoIter();
    const thisParam = node.thisParam();
    const params: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
    const nodeIterator: Pinned<Iter<Param>> = node.params().intoIter();
    let found: Param | null = null;
    let count = 0;
    outer: {
      for (const param of params) {
        if (!(count++ >= 1)) continue;
        found = param;
        break outer;
      }
      for (let next: Param | null = nodeIterator.next(Param); next !== null; next = nodeIterator.next(Param)) {
        if (!(count++ >= 1)) continue;
        found = next;
        break outer;
      }
    }
    if (found === null || !isSetStateUpdater(node)) return;
    this.markPropTypesAsUsed({ kind: NodeKind.Func, value: node }, [], components);
  }

  /** `handleFunctionLikeExpressions`: both stateless functions and setState updater functions. */
  handleFunctionLikeExpressions(this: Pinned<UsedPropTypesInstructions>, node: Func, components: Pinned<Components>): void {
    "use inline";
    this.propVariables.pushScope();
    this.handleSetStateUpdater(node, components);
    this.markDestructuredFunctionArgumentsAsUsed(node, components);
  }

  handleCustomValidators(this: Pinned<UsedPropTypesInstructions>, component: ComponentId, components: Pinned<Components>): void {
    const propTypes = components.component(component).declaredPropTypes;
    if (propTypes === null) return;
    const entries = propTypes.entries;
    const all = entries.all();
    const count = all.length;
    const integers = pinned(new Vec<[u32, u32]>());
    for (let i = 0; i < count; i++) {
      const cow = all[i][0];
      const f = ([it, at]: [u32 | null, u32]): [u32, u32] | null => {
        if (it === null) return null;
        return [it, at];
      };
      const f2 = f([DeclaredPropTypes.integer(cowDeref_U8s(cow)), i]);
      if (f2 === null) continue;
      integers.push(f2);
    }
    sortSliceUnstable<u32, u32>(integers.all());
    const integersAll = integers.all();
    const cows = entries.all();
    const values = pinned(new Vec<Func>());
    for (const [, at] of integersAll) {
      if (at >= entries.length) continue;
      const node = entries.room[at][1].node;
      const func2 = node !== null && node.kind === NodeKind.Prop ? propertyFunc({ kind: PropertyKind.Prop, value: node.value }) : null;
      if (func2 === null) continue;
      values.push(func2);
    }
    for (const cow of cows) {
      if (DeclaredPropTypes.integer(cowDeref_U8s(cow[0])) !== null) continue;
      const node = cow[1].node;
      const func2 = node !== null && node.kind === NodeKind.Prop ? propertyFunc({ kind: PropertyKind.Prop, value: node.value }) : null;
      if (func2 === null) continue;
      values.push(func2);
    }
    for (const value of values.all()) this.markPropTypesAsUsed({ kind: NodeKind.Func, value }, [], components);
  }

  variableDeclarator(this: Pinned<UsedPropTypesInstructions>, node: VarDecl, components: Pinned<Components>): void {
    const init = node.init();
    const unwrappedInitNode = init !== null ? unwrapTsAsExpression(init) : null;
    if (unwrappedInitNode === null) return;
    const declarator: Node = { kind: NodeKind.VarDecl, value: node };
    const id: Node = { kind: NodeKind.Pat, value: node.pat() };
    const pragmas = components.getPragmas();
    const kind = node.pat().kind();
    if (kind.kind === PatKindTag.Ident) {
      const id = kind.value;
      // let props = this.props
      if (isThisDotProps(unwrappedInitNode) && isInClassComponent(declarator, pragmas)) this.propVariables.set(id, new Vec<Bytes>(64));
      return;
    }
    if (kind.kind !== PatKindTag.Object) {
      // Only handles destructuring
      return;
    }
    const properties = kind.value;
    if (unwrappedInitNode.tag() === ExprTag.This) {
      const propsProperty = properties.find(PatProp, property => {
        const key = getKeyValue({ kind: NodeKind.PatProp, value: property });
        return !property.isRest() && key !== null && isText(cowDeref_U8s(key), "props");
      });
      // With a default, it's an `AssignmentPattern`.
      if (!(propsProperty !== null && propsProperty.default() === null)) return;
      const kind = propsProperty.value().kind();
      if (kind.kind === PatKindTag.Object) {
        // let {props: {firstname}} = this
        // let {props} = this
        this.markPropTypesAsUsed({ kind: NodeKind.Pat, value: propsProperty.value() }, [], components);
      } else if (kind.kind === PatKindTag.Ident) {
        const name = kind.value;
        if (name.is("props")) this.propVariables.set(name, new Vec<Bytes>(64));
      }
      return;
    }
    // let {firstname} = props
    const name = unwrappedInitNode.asIdent();
    if (
      name !== null &&
      isCommonVariableNameForProps(name) &&
      (components.getParentStatelessComponent(declarator) !== null || this.isInLifeCycleMethod(declarator))
    ) {
      this.markPropTypesAsUsed(id, [], components);
      return;
    }
    // let {firstname} = this.props
    if (isThisDotProps(unwrappedInitNode) && isInClassComponent(declarator, pragmas)) {
      this.markPropTypesAsUsed(id, [], components);
      return;
    }
    // let {firstname} = thing, where thing is defined by const thing = this.props.**.*
    const bytess = name !== null ? this.propVariables.get(name) : null;
    if (bytess !== null) {
      const propVariable = pinned(bytess.clone());
      this.markPropTypesAsUsed(id, propVariable.all(), components);
    }
  }

  /** `"MemberExpression, OptionalMemberExpression"(node)` */
  memberExpression(this: Pinned<UsedPropTypesInstructions>, node: Expr, components: Pinned<Components>): void {
    if (isPropTypesUsageByMemberExpression(node, components.getPragmas(), this.checkAsyncSafeLifeCycles)) {
      this.markPropTypesAsUsed({ kind: NodeKind.Expr, value: node }, [], components);
      return;
    }
    const nodeObject = node.object();
    const object = nodeObject !== null ? unwrapTsAsExpression(nodeObject) : null;
    const name = object !== null ? object.asIdent() : null;
    const bytess = name !== null ? this.propVariables.get(name) : null;
    if (bytess !== null) {
      const propVariable = pinned(bytess.clone());
      this.markPropTypesAsUsed({ kind: NodeKind.Expr, value: node }, propVariable.all(), components);
    }
  }

  nodes(this: Pinned<UsedPropTypesInstructions>, file: File, add: (a: Node, b: Visit) => void): void {
    // Every name that can refer to the props or end up in `propVariables`.
    const names = pinned(HashSet.default2<Name, typeof OfNameName>(OfNameName));
    names.extend2_7([fileNameOf(file, "props"), fileNameOf(file, "nextProps"), fileNameOf(file, "prevProps")]);
    // VariableDeclarator
    for (const item of file.stmtsOf(StmtTag.Var)) {
      const statement = Stmt.fromRaw(file, item);
      const kind = statement.kind();
      if (kind.kind !== StmtKindTag.Var) continue;
      const declarations = kind.value;
      for (const node of declarations.each(VarDecl)) {
        const nodeInit = node.init();
        const init = nodeInit !== null ? unwrapTsAsExpression(nodeInit) : null;
        if (init === null) continue;
        const kind = node.pat().kind();
        let isWanted: boolean;
        if (kind.kind === PatKindTag.Ident) {
          const id = kind.value;
          const tag = init.tag();
          if (tag === ExprTag.Dot || tag === ExprTag.Index) names.insert(id);
          isWanted = isThisDotProps(init);
        } else if (kind.kind === PatKindTag.Object) {
          node.pat().forEachBinding(it => {
            names.extend2(it.asIdent());
          });
          const tag = init.tag();
          isWanted = tag === ExprTag.This || tag === ExprTag.Ident || isThisDotProps(init);
        } else {
          isWanted = false;
        }
        if (isWanted) add({ kind: NodeKind.VarDecl, value: node }, Visit.Enter);
      }
    }
    const end = file.hir.fns.length;
    for (let i = 0; i < end; i++) {
      const node = Func.fromRaw(file, i >>> 0);
      if (!node.isInTree()) continue;
      // FunctionDeclaration, ArrowFunctionExpression, FunctionExpression
      if (isFunctionWithBody(node)) {
        add({ kind: NodeKind.Func, value: node }, Visit.EnterAndExit);
        const thisParam = node.thisParam();
        const params: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
        const iterator: Pinned<Iter<Param>> = node.params().intoIter();
        let count = 0;
        outer2: {
          for (const param of params) {
            if (!(count < 2)) break outer2;
            count++;
            if (propertiesOfParam(param) !== null) {
              param.pat().forEachBinding(it => {
                names.extend2(it.asIdent());
              });
            }
          }
          for (;;) {
            if (!(count < 2)) break outer2;
            const param: Param | null = iterator.next(Param);
            if (param === null) break;
            count++;
            if (propertiesOfParam(param) !== null) {
              param.pat().forEachBinding(it => {
                names.extend2(it.asIdent());
              });
            }
          }
        }
        if (isSetStateUpdater(node)) {
          const thisParam = node.thisParam();
          const params: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
          const iterator = node.params().intoIter();
          const nodeThisParam = node.thisParam();
          const params2: Lasting<Param[]> = nodeThisParam !== null ? [nodeThisParam] : [];
          const nodeIterator: Pinned<Iter<Param>> = node.params().intoIter();
          let param: Param | null = null;
          let count = 0;
          outer2: {
            for (const item of params2) {
              if (!(count++ >= 1)) continue;
              param = item;
              break outer2;
            }
            for (let next: Param | null = nodeIterator.next(Param); next !== null; next = nodeIterator.next(Param)) {
              if (!(count++ >= 1)) continue;
              param = next;
              break outer2;
            }
          }
          names.extend2(param !== null ? nameOfParam(param) : null);
        }
      }
      // ObjectPattern: a destructured props object in a lifecycle method
      const parent = parentWithKey({ kind: NodeKind.Func, value: node });
      if (parent !== null && isNodeALifeCycleMethod(parent, this.checkAsyncSafeLifeCycles)) {
        const thisParam = node.thisParam();
        const params: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
        const iterator: Pinned<Iter<Param>> = node.params().intoIter();
        for (const param of params) {
          if (param.default() === null) {
            const properties = propertiesOfParam(param);
            if (properties !== null && !properties.isEmpty(PatProp)) add({ kind: NodeKind.Pat, value: param.pat() }, Visit.Enter);
          }
        }
        for (let param: Param | null = iterator.next(Param); param !== null; param = iterator.next(Param)) {
          if (param.default() === null) {
            const properties = propertiesOfParam(param);
            if (properties !== null && !properties.isEmpty(PatProp)) add({ kind: NodeKind.Pat, value: param.pat() }, Visit.Enter);
          }
        }
      }
    }
    // JSXSpreadAttribute
    for (const item of file.exprsOf(ExprTag.Jsx)) {
      const kind = groupedExpr(file, item).kind();
      if (kind.kind !== ExprKindTag.Jsx) continue;
      const jsx = kind.value;
      for (const attribute of jsx.attrs().each(Prop)) {
        if (attribute.kind() === PropKind.Spread) add({ kind: NodeKind.Prop, value: attribute }, Visit.Enter);
      }
    }
    // MemberExpression
    const exprsOf = file.exprsOf(ExprTag.Dot);
    const fileExprsOf = file.exprsOf(ExprTag.Index);
    const list = mappedList<u32, Expr>(exprsOf, item => groupedExpr(file, item));
    const fileExprsOfMappedList = mappedList<u32, Expr>(fileExprsOf, item => groupedExpr(file, item));
    const exprs: Lasting<Lasting<Expr[]>[]> = [list.all(), fileExprsOfMappedList.all()];
    for (const part of exprs) {
      for (const node of part) {
        const nodeObject = node.object();
        const object = nodeObject !== null ? unwrapTsAsExpression(nodeObject) : null;
        if (object === null) continue;
        const name = object.asIdent();
        const isWanted: boolean = name !== null ? names.has(name) : isThisDotProps(object);
        if (isWanted && isMemberExpression(node)) add({ kind: NodeKind.Expr, value: node }, Visit.Enter);
      }
    }
  }

  enter(this: Pinned<UsedPropTypesInstructions>, node: Node, components: Pinned<Components>): void {
    switch (node.kind) {
      case NodeKind.VarDecl: {
        const node2 = node.value;
        this.variableDeclarator(node2, components);
        return;
      }
      case NodeKind.Func: {
        const node2 = node.value;
        this.handleFunctionLikeExpressions(node2, components);
        return;
      }
      case NodeKind.Prop: {
        const node2 = node.value;
        jsxSpreadAttribute(node2, components);
        return;
      }
      case NodeKind.Expr: {
        const node2 = node.value;
        this.memberExpression(node2, components);
        return;
      }
      case NodeKind.Pat: {
        const node2 = node.value;
        // ObjectPattern: `nodes` has already checked `node.parent.parent`.
        const parent = node2.parent();
        if (parent.kind === NodeKind.Param) {
          const param = parent.value;
          const func = param.func();
          if (func !== null) {
            this.markPropTypesAsUsed({ kind: NodeKind.Func, value: func }, [], components);
            return;
          }
        }
        return;
      }
      default:
        return;
    }
  }

  exit(this: Pinned<UsedPropTypesInstructions>, given: Node, given2: Pinned<Components>): void {
    this.propVariables.popScope();
  }

  programExit(this: Pinned<UsedPropTypesInstructions>, components: Pinned<Components>): void {
    for (const id of components.getList().all()) if (mustBeValidated(components.component(id))) this.handleCustomValidators(id, components);
  }
}

/** `usedPropTypesInstructions` */
export function used(file: File): Instructions {
  const [x, x2, x3]: [u64, u64, u64] = getReactVersionFromContext(file);
  return new UsedPropTypesInstructionsAsInstructions(
    new UsedPropTypesInstructions(
      (orderOf(x, 16n) || orderOf(x2, 3n) || orderOf(x3, 0n)) >= 0,
      PropVariables.new(),
      AncestorMemo.default(),
    ),
  );
}
