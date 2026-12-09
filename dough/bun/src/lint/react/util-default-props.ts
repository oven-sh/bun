"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, cut, isText } from "../../../rust/bytes.ts";
import { Vec, mappedList, pinned, vecOf } from "../../../rust/vec.ts";
import { letters, subarray } from "dough";
import { sortSliceUnstable } from "../../collections/index-sort.ts";
import { Class, Member, Prop } from "../ast/decl.ts";
import { type Call, Expr, ExprKindTag } from "../ast/expr.ts";
import { type List, slice } from "../ast/index.ts";
import { type Stmt, StmtKindTag } from "../ast/stmt.ts";
import { type Node, NodeKind } from "../ast/walk.ts";
import { PropertyKind, findReturnStatement, getPropertyName, propertyFunc } from "./util-ast.ts";
import { getParentEs6Component, isEs5Component } from "./util-component-util.ts";
import { type Components, Instructions, Visit } from "./util-components.ts";
import {
  type ComponentId,
  DeclaredPropType,
  DeclaredPropTypes,
  type DefaultProps,
  DefaultPropsKind,
  OfComponentId,
  childrenDefault,
} from "./util-components-list.ts";
import { getCreateClassFromContext, mentionsCreateClass } from "./util-pragma.ts";
import { isPropWrapperFunction } from "./util-prop-wrapper.ts";
import { isDefaultPropsDeclaration } from "./util-props.ts";
import { FoundKind, findVariableByName } from "./util-variable.ts";
import { type File, groupedExpr } from "../runner.ts";
import { mentionsBit } from "../source.ts";
import { isMemberExpression, isPropertyDefinition } from "../utils/ast-utils.ts";
import { estreeParent } from "../utils/estree-compat.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { bitsOfNames } from "../../model/lint/source.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { ExprTag, FLAGS_ABSTRACT, MemberKind, PropKind } from "../../sema/hir.ts";

class DefaultPropsInstructionsAsInstructions extends Instructions {
  constructor(readonly it: Pinned<DefaultPropsInstructions>) {
    super();
  }

  nodes(a: File, b: (a: Node, b: Visit) => void): void {
    this.it.nodes(a, b);
  }

  enter(a: Node, b: Pinned<Components>): void {
    this.it.enter(a, b);
  }

  exit(a: Node, b: Pinned<Components>): void {}

  programExit(a: Pinned<Components>): void {
    this.it.programExit(a);
  }
}

const NAMES: [string, string, string, string] = ["defaultProps", "getDefaultProps", "#defaultProps", "#getDefaultProps"];

const NODES_TABLE: Lasting<string[]> = [NAMES[0], NAMES[1], NAMES[2], NAMES[3]];

const NODES_TABLE_BITS: Lasting<u32[]> = bitsOfNames(NODES_TABLE);

/** `node.type === "AssignmentExpression"`. A default in a pattern is an `AssignmentPattern`. */
function isAssignmentExpression(node: Expr): boolean {
  "use inline";
  return node.tag() === ExprTag.Assign && !node.isAssignmentTarget();
}

/** `node.properties`, if `node.type === "ObjectExpression"`. */
function propertiesOfObjectExpression(node: Expr): List<Prop> | null {
  "use inline";
  const kind = node.kind();
  if (kind.kind === ExprKindTag.Object) return kind.value;
  return null;
}

/** `returnStatement.argument`. Upstream throws if there is none. */
function argumentOf(returnStatement: Stmt): Expr | null {
  "use inline";
  const kind = returnStatement.kind();
  if (kind.kind === StmtKindTag.Return) {
    const argument = kind.value;
    return argument;
  }
  return null;
}

/**
 * `resolveNodeValue`, for a node as its parent sees it. Also `null` for an import specifier, which
 * isn't an expression.
 */
function resolveNodeValue(node: Expr): Expr | null {
  for (;;) {
    const name = node.asIdent();
    if (name !== null) {
      const variableByName = findVariableByName({ kind: NodeKind.Expr, value: node }, name);
      if (variableByName === null) return null;
      if (variableByName.kind === FoundKind.Init) return variableByName.value;
      return null;
    }
    const nodeCall = node.asCall();
    const call = nodeCall !== null && !node.isChainRoot() ? nodeCall : null;
    let wrapped: Call | null;
    if (call !== null) {
      const name = call.callee().asIdent();
      wrapped = name !== null && isPropWrapperFunction(node.file, name.bytes()) ? call : null;
    } else {
      wrapped = null;
    }
    const argument = wrapped !== null ? wrapped.args().first(Expr) : null;
    if (argument !== null) node = argument;
    else return node;
  }
}

function getDefaultPropsFromObjectExpression(properties: List<Prop>): Pinned<Vec<[Bytes, Node]>> | null {
  if (properties.some(Prop, property => property.kind() === PropKind.Spread)) return null;
  const all = pinned(new Vec<[Bytes, Node]>());
  for (const property of properties.each(Prop)) {
    const f = (defaultProp: Prop): [Bytes, Node] | null => {
      const file = defaultProp.file;
      const key = defaultProp.key();
      if (key === null) return null;
      let name = slice(file, key.innerSpan(file));
      // `QUOTES_REGEX`: one quote at the start and one at the end, whatever is between them.
      if (name.length >= 1) {
        const first = name[0];
        const rest = cut(name, 1);
        if (first === 34 || first === 39) name = rest;
      }
      if (name.length >= 1) {
        const last = name[name.length - 1];
        const rest = cut(name, 0, name.length - 1);
        if (last === 34 || last === 39) name = rest;
      }
      return [name, { kind: NodeKind.Prop, value: defaultProp }];
    };
    const propertyF = f(property);
    if (propertyF === null) continue;
    all.push(propertyF);
  }
  return all;
}

/** `components.get(componentUtil.getParentES6Component(context, node))` */
function getEnclosingEs6Component(node: Member, components: Pinned<Components>): ComponentId | null {
  const class_ = getParentEs6Component({ kind: NodeKind.Member, value: node }, components.getPragmas());
  if (class_ === null) return null;
  return components.get({ kind: NodeKind.Class, value: class_ });
}

class DefaultPropsInstructions implements Value {
  constructor(
    /** `component.defaultProps`, for the components that have one. `null` is `"unresolved"`. */
    readonly defaultProps: Inline<Pinned<HashMap<ComponentId, Pinned<DeclaredPropTypes> | null, typeof OfComponentId>>>,
  ) {}

  static default(): DefaultPropsInstructions {
    return new DefaultPropsInstructions(HashMap.default2(OfComponentId));
  }

  markDefaultPropsAsUnresolved(this: Pinned<DefaultPropsInstructions>, component: ComponentId, components: Pinned<Components>): void {
    const node = components.component(component).node;
    const updated = components.set(node);
    if (updated !== null) this.defaultProps.insert_2(updated, null);
  }

  addDefaultPropsToComponent(
    this: Pinned<DefaultPropsInstructions>,
    component: ComponentId,
    defaultProps: Pinned<Vec<[Bytes, Node]>> | null,
    components: Pinned<Components>,
  ): void {
    // Early return if this component's defaultProps is already marked as "unresolved".
    const declaredPropTypes = this.defaultProps.lookUp(component);
    if (declaredPropTypes !== undefined && declaredPropTypes === null) return;
    if (defaultProps === null) {
      this.markDefaultPropsAsUnresolved(component, components);
      return;
    }
    const node = components.component(component).node;
    // For a banned component, `set` returns the enclosing component.
    const updated = components.set(node);
    if (updated === null) return;
    const x = updated === component;
    let defaults: Pinned<DeclaredPropTypes> | null | undefined;
    if (x) {
      const i = this.defaultProps.find(component);
      defaults =
        i !== null
          ? this.defaultProps.rows.remove_3<
              Pinned<DeclaredPropTypes> | null,
              Vec<Pinned<DeclaredPropTypes> | null>,
              Pinned<DeclaredPropTypes> | null
            >(i)
          : undefined;
    } else {
      const value = this.defaultProps.lookUp(component);
      if (value !== undefined) {
        defaults = value !== null ? value.clone() : null;
      } else {
        defaults = undefined;
      }
    }
    const declaredPropTypes2 = defaults !== undefined ? defaults : null;
    const newDefaultProps = declaredPropTypes2 ?? pinned(DeclaredPropTypes.default());
    const all = defaultProps.all();
    for (const [name, node] of all) {
      // `Object.assign` calls the `__proto__` setter, so no property is created.
      if (isText(name, "__proto__")) continue;
      const prop = pinned(
        new DeclaredPropType(
          /* kind */ null,
          childrenDefault(),
          /* fullName */ null,
          { kind: CowKind.Borrowed, value: name },
          node,
          /* isRequired */ null,
        ),
      );
      newDefaultProps.insert({ kind: CowKind.Borrowed, value: name }, prop);
    }
    this.defaultProps.insert_2(updated, newDefaultProps);
  }

  /** `MemberExpression(node)`, for a node that passes `isDefaultPropsDeclaration`. */
  memberExpression(this: Pinned<DefaultPropsInstructions>, node: Expr, components: Pinned<Components>): void {
    // find component this defaultProps belongs to
    const component = components.getRelatedComponent(node);
    if (component === null) return;
    // A whole optional chain's parent is a `ChainExpression`.
    if (node.isChainRoot()) return;
    const estreeParent2 = estreeParent({ kind: NodeKind.Expr, value: node });
    if (estreeParent2.kind !== NodeKind.Expr) return;
    const parent = estreeParent2.value;
    // e.g.: MyComponent.defaultProps = { foo: 1 };
    // or: MyComponent.defaultProps = myDefaultProps;
    if (isAssignmentExpression(parent)) {
      const node = parent.right();
      const expression = node !== null ? resolveNodeValue(node) : null;
      const properties = expression !== null ? propertiesOfObjectExpression(expression) : null;
      if (properties !== null) {
        this.addDefaultPropsToComponent(component, getDefaultPropsFromObjectExpression(properties), components);
      } else {
        // If a value can't be found, we mark the defaultProps declaration as "unresolved".
        this.markDefaultPropsAsUnresolved(component, components);
      }
      return;
    }
    // e.g.: MyComponent.defaultProps.baz = 1;
    if (isMemberExpression(parent) && !parent.isChainRoot()) {
      const node = estreeParent({ kind: NodeKind.Expr, value: parent });
      if (node.kind === NodeKind.Expr) {
        const assignment = node.value;
        if (isAssignmentExpression(assignment)) {
          // `node.parent.property.name`, as a key.
          const name = getPropertyName({ kind: NodeKind.Expr, value: parent }) ?? letters("undefined");
          const defaultProps = pinned(vecOf<[Bytes, Node]>([[name, { kind: NodeKind.Expr, value: assignment }]]));
          this.addDefaultPropsToComponent(component, defaultProps, components);
        }
      }
    }
  }

  /** `MethodDefinition(node)`, for a static one that passes `isDefaultPropsDeclaration`. */
  methodDefinition(this: Pinned<DefaultPropsInstructions>, node: Member, components: Pinned<Components>): void {
    if (node.kind() !== MemberKind.Getter || (node.flags() & FLAGS_ABSTRACT) !== 0) return;
    // find component this propTypes/defaultProps belongs to
    const component = getEnclosingEs6Component(node, components);
    if (component === null) return;
    const returnStatement = findReturnStatement({ kind: NodeKind.Member, value: node });
    if (returnStatement === null) return;
    const argument = argumentOf(returnStatement);
    const expression = argument !== null ? resolveNodeValue(argument) : null;
    const properties = expression !== null ? propertiesOfObjectExpression(expression) : null;
    if (properties === null) return;
    this.addDefaultPropsToComponent(component, getDefaultPropsFromObjectExpression(properties), components);
  }

  /**
   * `"ClassProperty, PropertyDefinition"(node)`, for a static one that passes
   * `isDefaultPropsDeclaration`.
   */
  propertyDefinition(this: Pinned<DefaultPropsInstructions>, node: Member, components: Pinned<Components>): void {
    const value = node.init();
    if (!(value !== null && isPropertyDefinition(node))) return;
    // find component this propTypes/defaultProps belongs to
    const component = getEnclosingEs6Component(node, components);
    if (component === null) return;
    const expression = resolveNodeValue(value);
    const properties = expression !== null ? propertiesOfObjectExpression(expression) : null;
    if (properties === null) return;
    this.addDefaultPropsToComponent(component, getDefaultPropsFromObjectExpression(properties), components);
  }

  objectExpression(this: Pinned<DefaultPropsInstructions>, node: Expr, properties: List<Prop>, components: Pinned<Components>): void {
    // find component this propTypes/defaultProps belongs to
    const isEs = isEs5Component({ kind: NodeKind.Expr, value: node }, components.getPragmas());
    const componentId = isEs ? components.get({ kind: NodeKind.Expr, value: node }) : undefined;
    const component = componentId !== undefined ? componentId : null;
    if (component === null) return;
    // Search for the proptypes declaration
    for (const property of properties.each(Prop)) {
      const isDefaultProp = isDefaultPropsDeclaration({ kind: NodeKind.Prop, value: property });
      if (!isDefaultProp) continue;
      const func2 = propertyFunc({ kind: PropertyKind.Prop, value: property });
      if (!(func2 !== null && !func2.isArrow())) continue;
      const returnStatement = findReturnStatement({ kind: NodeKind.Prop, value: property });
      const argument = returnStatement !== null ? argumentOf(returnStatement) : null;
      const properties2 = argument !== null ? propertiesOfObjectExpression(argument) : null;
      if (properties2 !== null) this.addDefaultPropsToComponent(component, getDefaultPropsFromObjectExpression(properties2), components);
    }
  }

  nodes(this: Pinned<DefaultPropsInstructions>, file: File, add: (a: Node, b: Visit) => void): void {
    // A `PrivateIdentifier`'s `name` has no `#`.
    if (!NODES_TABLE_BITS.some(x => mentionsBit(file, x))) return;
    // MemberExpression
    const all = file.exprsOf(ExprTag.Dot);
    const exprsOf = file.exprsOf(ExprTag.Index);
    const list = mappedList<u32, Expr>(all, item => groupedExpr(file, item));
    const exprsOfMappedList = mappedList<u32, Expr>(exprsOf, item => groupedExpr(file, item));
    const exprs: Lasting<Lasting<Expr[]>[]> = [list.all(), exprsOfMappedList.all()];
    for (const part of exprs) {
      for (const node of part) {
        const node2: Node = { kind: NodeKind.Expr, value: node };
        if (isDefaultPropsDeclaration(node2)) add(node2, Visit.Enter);
      }
    }
    // MethodDefinition, PropertyDefinition
    const end = file.hir.classes.length;
    for (let i = 0; i < end; i++) {
      const fromRaw = Class.fromRaw(file, i >>> 0);
      if (!fromRaw.isInTree()) continue;
      for (const member of fromRaw.members().each(Member)) {
        const node: Node = { kind: NodeKind.Member, value: member };
        if (member.isStatic() && isDefaultPropsDeclaration(node)) add(node, Visit.Enter);
      }
    }
    // ObjectExpression
    if (!mentionsCreateClass(file, getCreateClassFromContext(file))) return;
    const fileExprsOf = file.exprsOf(ExprTag.Call);
    const exprsOf2 = file.exprsOf(ExprTag.New);
    const fileExprsOfMappedList = mappedList<u32, Expr>(fileExprsOf, item => groupedExpr(file, item));
    const mappedList2 = mappedList<u32, Expr>(exprsOf2, item => groupedExpr(file, item));
    const exprs2: Lasting<Lasting<Expr[]>[]> = [fileExprsOfMappedList.all(), mappedList2.all()];
    for (const part of exprs2) {
      for (const call of part) {
        const call2 = call.asCallLike();
        if (call2 === null) continue;
        for (const argument of call2.args().each(Expr)) {
          const properties = propertiesOfObjectExpression(argument);
          const lists: Lasting<List<Prop>[]> = properties !== null ? [properties] : [];
          const vec = pinned(new Vec<Prop>());
          for (const part of lists) {
            for (const prop of part.each(Prop)) vec.push(prop);
          }
          let left = vec.all();
          let found: boolean = false;
          for (;;) {
            const left2 = left;
            if (left2.length === 0) break;
            left = subarray(left2, 1);
            if (isDefaultPropsDeclaration({ kind: NodeKind.Prop, value: left2[0] })) {
              found = true;
              break;
            }
          }
          if (found) add({ kind: NodeKind.Expr, value: argument }, Visit.Enter);
        }
      }
    }
  }

  enter(this: Pinned<DefaultPropsInstructions>, node: Node, components: Pinned<Components>): void {
    if (node.kind === NodeKind.Expr) {
      const e = node.value;
      const properties = propertiesOfObjectExpression(e);
      if (properties !== null) {
        this.objectExpression(e, properties, components);
        return;
      }
      this.memberExpression(e, components);
      return;
    }
    if (node.kind === NodeKind.Member) {
      const member = node.value;
      this.methodDefinition(member, components);
      this.propertyDefinition(member, components);
    }
  }

  programExit(this: Pinned<DefaultPropsInstructions>, components: Pinned<Components>): void {
    const iterator = pinned(this.defaultProps.drain());
    for (let next = iterator.inner.next_2(); next !== null; next = iterator.inner.next_2()) {
      const [component, defaultProps] = next;
      let defaultProps2: DefaultProps;
      if (defaultProps !== null) {
        const entries = defaultProps.entries;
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
        const vec = pinned(new Vec<[Cow<Bytes, Pinned<Buf>>, Node]>());
        for (const [, at] of integersAll) {
          if (at >= entries.length) continue;
          const [name, value] = entries.room[at];
          const f = ([, prop]: [Bytes, Pinned<DeclaredPropType>]): [Cow<Bytes, Pinned<Buf>>, Node] | null => {
            const name = prop.name;
            let cow: Cow<Bytes, Pinned<Buf>> | null;
            if (name !== null) {
              const nameCow: Cow<Bytes, Pinned<Buf>> = name.kind === CowKind.Borrowed
                ? { kind: CowKind.Borrowed, value: name.value }
                : { kind: CowKind.Owned, value: pinned(Buf.of(name.value.bytes())) };
              cow = nameCow;
            } else {
              cow = null;
            }
            if (cow === null) return null;
            const node = prop.node;
            if (node === null) return null;
            return [cow, node];
          };
          const cow = f([cowDeref_U8s(name), value]);
          if (cow === null) continue;
          vec.push(cow);
        }
        for (const cow of cows) {
          if (DeclaredPropTypes.integer(cowDeref_U8s(cow[0])) !== null) continue;
          const [name, value] = cow;
          const f = ([, prop]: [Bytes, Pinned<DeclaredPropType>]): [Cow<Bytes, Pinned<Buf>>, Node] | null => {
            const name = prop.name;
            let cow: Cow<Bytes, Pinned<Buf>> | null;
            if (name !== null) {
              const nameCow: Cow<Bytes, Pinned<Buf>> = name.kind === CowKind.Borrowed
                ? { kind: CowKind.Borrowed, value: name.value }
                : { kind: CowKind.Owned, value: pinned(Buf.of(name.value.bytes())) };
              cow = nameCow;
            } else {
              cow = null;
            }
            if (cow === null) return null;
            const node = prop.node;
            if (node === null) return null;
            return [cow, node];
          };
          const f2 = f([cowDeref_U8s(name), value]);
          if (f2 === null) continue;
          vec.push(f2);
        }
        defaultProps2 = { kind: DefaultPropsKind.Known, value: vec };
      } else {
        defaultProps2 = { kind: DefaultPropsKind.Unresolved };
      }
      components.componentMut(component).defaultProps = defaultProps2 as DefaultProps | null;
    }
  }
}

/** `defaultPropsInstructions(context, components, utils)` */
export function defaults(): Instructions {
  return new DefaultPropsInstructionsAsInstructions(DefaultPropsInstructions.default());
}
