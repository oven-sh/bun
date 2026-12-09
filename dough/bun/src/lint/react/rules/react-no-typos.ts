"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, isText } from "../../../../rust/bytes.ts";
import { eqIgnoreAsciiCase } from "../../../../rust/formatting.ts";
import { Vec, partitionPoint, pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { sortSliceUnstableByKey } from "../../../collections/index-sort.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { type Class, type Import, ImportSpec, Member, Prop } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { List } from "../../ast/index.ts";
import type { Ident, Name } from "../../ast/name.ts";
import { nodeSpan } from "../../ast/node.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import {
  type Property,
  PropertyKind,
  getKeyValue,
  getPropertyName,
  getPropertyNameNode,
  propertyIsStatic,
  propertyNode,
} from "../util-ast.ts";
import { isEs5Component, isEs6Component } from "../util-component-util.ts";
import { Components } from "../util-components.ts";
import { isMemberCalled } from "../util-is-create-element.ts";
import { Branches } from "../util-jsx.ts";
import { INSTANCE, STATIC } from "../util-lifecycle-methods.ts";
import { getCreateClassFromContext, mentionsCreateClass } from "../util-pragma.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { isMemberExpression as utilsAstUtilsIsMemberExpression, isPropertyDefinition } from "../../utils/ast-utils.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import { ExprTag, FLAGS_ABSTRACT, MemberKind, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const PROP_TYPES_OR_REACT_BITS: Lasting<u32[]> = bitsOfNames(["prop-types", "react"]);

/** Disallow common typos */
export class NoTypos implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "no-typos", Kind.None);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Assign, ExprTag.Call, ExprTag.New]).withStmts([StmtTag.Import]).classes();
  }

  static new(given: Lasting<Json[]>): NoTypos {
    return new NoTypos();
  }

  narrow(file: File): On {
    let on: Pinned<On> = On.new().withExprs([ExprTag.Assign]).classes();
    if (PROP_TYPES_OR_REACT_BITS.some(x => mentionsBit(file, x))) on = on.withStmts([StmtTag.Import]);
    if (mentionsCreateClass(file, getCreateClassFromContext(file))) on = on.withExprs([ExprTag.Call, ExprTag.New]);
    return on.copy();
  }

  start(file: File): Pinned<State> | null {
    return new State(Components.new(file), null);
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoTypos, Pinned<State>>>): void {
    // upstream's `MemberExpression` listener, which only does something inside an `AssignmentExpression`.
    const kind = e.kind();
    if (kind.kind === ExprKindTag.Assign) {
      const { target, value } = kind;
      for (const node of [target, value] as const) memberExpression(node, e, value, cx);
      return;
    }
    if (kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New) {
      const call = kind.value;
      for (const argument of call.args().each(Expr)) objectExpression(argument, cx);
    }
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<NoTypos, Pinned<State>>>): void {
    const kind = statement.kind();
    if (kind.kind !== StmtKindTag.Import) return;
    const import_ = kind.value;
    const spec = import_.spec().bytes();
    let message: Message;
    if (isText(spec, "prop-types")) message = NO_PROP_TYPES_BINDING;
    else if (isText(spec, "react")) message = NO_REACT_BINDING;
    else return;
    if (firstSpecifier(import_) === null) cx.report(statement, message).drop();
  }

  /** upstream's `PropertyDefinition` and `MethodDefinition` listeners. */
  onClass(class_: Class, cx: Pinned<Cx<NoTypos, Pinned<State>>>): void {
    let isComponent: boolean | null = null;
    for (const member of class_.members().each(Member)) {
      const node: Node = { kind: NodeKind.Member, value: member };
      const kind = member.kind();
      let finding: Finding | null;
      if (kind === MemberKind.Property) {
        const propertyCasing = findingFromPropertyCasing(node, member.init(), cx);
        finding = propertyCasing !== null && member.isStatic() && isPropertyDefinition(member) ? propertyCasing : null;
      } else if (kind === MemberKind.Method || kind === MemberKind.Getter || kind === MemberKind.Setter) {
        const lifecycleMethodCasing = findingFromLifecycleMethodCasing({ kind: PropertyKind.Member, value: member });
        finding = lifecycleMethodCasing !== null && (member.flags() & FLAGS_ABSTRACT) === 0 ? lifecycleMethodCasing : null;
      } else {
        finding = null;
      }
      if (finding === null) continue;
      if (isComponent === null) isComponent = isEs6Component(class_, cx.state.components.getPragmas());
      if (!isComponent) return;
      findingReport(finding, TYPO_STATIC_CLASS_PROP, cx);
    }
  }
}

const TYPO_PROP_TYPE_CHAIN: Message = Message.new("typoPropTypeChain", "Typo in prop type chain qualifier: {{name}}");
const TYPO_PROP_TYPE: Message = Message.new("typoPropType", "Typo in declared prop type: {{name}}");
const TYPO_STATIC_CLASS_PROP: Message = Message.new("typoStaticClassProp", "Typo in static class property declaration");
const TYPO_PROP_DECLARATION: Message = Message.new("typoPropDeclaration", "Typo in property declaration");

const TYPO_LIFECYCLE_METHOD: Message = Message.new(
  "typoLifecycleMethod",
  "Typo in component lifecycle method declaration: {{actual}} should be {{expected}}",
);

const STATIC_LIFECYCLE_METHOD: Message = Message.new("staticLifecycleMethod", "Lifecycle method should be static: {{method}}");
const NO_PROP_TYPES_BINDING: Message = Message.new("noPropTypesBinding", "`'prop-types'` imported without a local `PropTypes` binding.");
const NO_REACT_BINDING: Message = Message.new("noReactBinding", "`'react'` imported without a local `React` binding.");

/** `Object.keys(require("prop-types"))` in prop-types 15.8.1 */
const PROP_TYPES: Lasting<string[]> = [
  "array",
  "bigint",
  "bool",
  "func",
  "number",
  "object",
  "string",
  "symbol",
  "any",
  "arrayOf",
  "element",
  "elementType",
  "instanceOf",
  "node",
  "objectOf",
  "oneOf",
  "oneOfType",
  "shape",
  "exact",
  "checkPropTypes",
  "resetWarningCache",
  "PropTypes",
];

const STATIC_CLASS_PROPERTIES: [string, string, string, string] = ["propTypes", "contextTypes", "childContextTypes", "defaultProps"];

/** `propTypesPackageName` and `reactPackageName` */
class Packages implements Value {
  constructor(
    readonly propTypes: Name | null,
    readonly react: Name | null,
  ) {}

  withReact(value: Name | null): Packages {
    "use inline";
    return new Packages(this.propTypes, value);
  }

  withPropTypes(value: Name | null): Packages {
    "use inline";
    return new Packages(value, this.react);
  }

  static default(): Packages {
    return new Packages(null, null);
  }

  isPropTypesPackage(node: Expr): boolean {
    const name = node.asIdent();
    if (name !== null) return this.propTypes !== null && this.propTypes.eq2(name);
    if (!(this.react !== null && isMemberCalled(node, "PropTypes"))) return false;
    const nodeObject = node.object();
    const name2 = nodeObject !== null ? nodeObject.asIdent() : null;
    return name2 === null || this.react === null ? name2 === null && this.react === null : name2.eq2(this.react);
  }

  /** upstream's `checkValidPropObject`, for the properties of an `ObjectExpression`. */
  checkValidPropObject(properties: List<Prop>, cx: Pinned<Cx<NoTypos, Pinned<State>>>): void {
    const pending = pinned(new Vec<Expr>(96));
    for (const property of properties.each(Prop)) {
      if (property.kind() === PropKind.Spread) continue;
      const expr = property.value();
      if (expr === null) continue;
      pending.push(expr);
    }
    while (pending.length > 0) {
      const node = pending.pop();
      this.checkValidProp(node, pending, cx);
    }
  }

  /** upstream's `checkValidProp`, if at least one of the two names is known. */
  checkValidProp(node: Expr, pending: Pinned<Vec<Expr>>, cx: Pinned<Cx<NoTypos, Pinned<State>>>): void {
    if (isCallExpression(node)) checkValidCallExpression(node, pending);
    const nodeObject = node.object();
    if (!(nodeObject !== null && isMemberExpression(node))) return;
    if (isMemberExpression(nodeObject)) {
      const nodeObjectObject = nodeObject.object();
      if (nodeObjectObject !== null && this.isPropTypesPackage(nodeObjectObject)) {
        // PropTypes.myProp.isRequired
        checkValidPropType(nodeObject, cx);
        checkValidPropTypeQualifier(node, cx);
        return;
      }
    }
    if (this.isPropTypesPackage(nodeObject) && !isMemberCalled(node, "isRequired")) {
      // PropTypes.myProp
      checkValidPropType(node, cx);
      return;
    }
    if (isCallExpression(nodeObject)) {
      checkValidPropTypeQualifier(node, cx);
      checkValidCallExpression(nodeObject, pending);
    }
  }
}

/** The two names after all the imports up to the one that starts at `start`. */
class Imported implements Value {
  constructor(
    readonly start: u32,
    readonly packages: Packages,
  ) {}
}

export class State implements Value {
  constructor(
    readonly components: Inline<Pinned<Components>>,
    /** The imports of `prop-types` and `react` that have a specifier, in source order. */
    public imports: Pinned<Vec<Imported>> | null,
  ) {}

  moved(): State {
    return new State(this.components.moved(), this.imports);
  }

  /** Returns the two names as they are when ESLint's traversal reaches `position`. */
  packagesAt(this: Pinned<State>, file: File, position: u32): Packages {
    this.imports ??= importsOf(file);
    const imports = this.imports;
    const before = partitionPoint(imports.room, 0, imports.length, it => it.start < position);
    let imported: Imported | null;
    if (before >= 1) {
      const at = before - 1;
      imported = at < imports.length ? imports.room[at] : null;
    } else {
      imported = null;
    }
    return imported !== null ? imported.packages : Packages.default();
  }
}

/** An action upstream takes for one property of a component. It's computed before the component lookup. */
const enum FindingKind {
  /** The key, which differs from one of `STATIC_CLASS_PROPERTIES` only in case. */
  Casing,
  /** The properties of the value of `propTypes`, `contextTypes` or `childContextTypes`. */
  PropObject,
  /** `nodeKeyName` differs from `method` only in case, or lacks the `static` it needs. */
  LifecycleMethod,
}
type Finding =
  | { readonly kind: FindingKind.Casing; readonly value: Span }
  | { readonly kind: FindingKind.PropObject; readonly first: List<Prop>; readonly second: Packages }
  | {
      readonly kind: FindingKind.LifecycleMethod;
      readonly node: Node;
      readonly nodeKeyName: Cow<Bytes, Pinned<Buf>>;
      readonly method: string;
      readonly isStatic: boolean;
    };

/** `node.specifiers[0].local.name` */
function firstSpecifier(import_: Import): Name | null {
  const first = import_.default() ?? import_.namespace();
  let ident: Ident | null;
  if (first !== null) {
    ident = first;
  } else {
    const named = import_.named().first(ImportSpec);
    ident = named !== null ? named.local() : null;
  }
  return ident !== null ? ident.name : null;
}

/** upstream's `MemberExpression` listener, for the left or right side of `parent`, whose right side is `right`. */
function memberExpression(node: Expr, parent: Expr, right: Expr, cx: Pinned<Cx<NoTypos, Pinned<State>>>): void {
  const tag = node.tag();
  if (!(tag === ExprTag.Dot || tag === ExprTag.Index)) return;
  const finding = findingFromPropertyCasing({ kind: NodeKind.Expr, value: node }, right, cx);
  if (finding === null) return;
  // An optional chain is wrapped in a `ChainExpression`. A default value is inside an `AssignmentPattern`.
  if (node.isChainRoot() || parent.isAssignmentTarget()) return;
  const components = cx.state.components;
  const relatedComponent = components.getRelatedComponent(node);
  if (relatedComponent === null) return;
  const relatedNode = components.component(relatedComponent).node;
  const isComponent =
    components.isEs6Component(relatedNode) || (relatedNode.kind !== NodeKind.Class && components.isReturningJsx(relatedNode, Branches.Any));
  if (isComponent) findingReport(finding, TYPO_STATIC_CLASS_PROP, cx);
}

/**
 * upstream's `ObjectExpression` listener, for an argument of a call or a `new`. Anything that satisfies
 * `isES5Component` is in the component list, so there's no lookup.
 */
function objectExpression(node: Expr, cx: Pinned<Cx<NoTypos, Pinned<State>>>): void {
  const kind = node.kind();
  if (kind.kind !== ExprKindTag.Object) return;
  const properties = kind.value;
  if (!isEs5Component({ kind: NodeKind.Expr, value: node }, cx.state.components.getPragmas())) return;
  for (const property of properties.each(Prop)) {
    if (property.kind() === PropKind.Spread) continue;
    const casing = findingFromPropertyCasing({ kind: NodeKind.Prop, value: property }, property.value(), cx);
    const all: Lasting<Finding[]> = casing !== null ? [casing] : [];
    const lifecycleMethodCasing = findingFromLifecycleMethodCasing({ kind: PropertyKind.Prop, value: property });
    const findings: Lasting<Finding[]> = lifecycleMethodCasing !== null ? [lifecycleMethodCasing] : [];
    for (const finding of all) findingReport(finding, TYPO_PROP_DECLARATION, cx);
    for (const finding of findings) findingReport(finding, TYPO_PROP_DECLARATION, cx);
  }
}

/** upstream's `ImportDeclaration` listener, minus the reports. */
function importsOf(file: File): Vec<Imported> {
  const all = file.stmtsOf(StmtTag.Import);
  const statements = pinned(new Vec<Stmt>(64));
  for (const item of all) {
    const it = Stmt.fromRaw(file, item);
    const kind = it.kind();
    if (!(kind.kind === StmtKindTag.Import && kind.value.spec().isAny(["prop-types", "react"]))) continue;
    statements.push(it);
  }
  sortSliceUnstableByKey(statements.all(), it => it.spannedSpan().start, u32Cmp);
  let packages = Packages.default();
  const imports = pinned(new Vec<Imported>(72));
  for (const statement of statements.all()) {
    const kind = statement.kind();
    if (kind.kind !== StmtKindTag.Import) continue;
    const import_ = kind.value;
    const first = firstSpecifier(import_);
    if (first === null) continue;
    if (import_.spec().is("react")) {
      packages = packages.withReact(first);
      const propTypesSpecifier = import_.named().find(ImportSpec, it => !it.imported().isString() && it.imported().name.is("PropTypes"));
      if (propTypesSpecifier !== null) packages = packages.withPropTypes(propTypesSpecifier.local().name);
    } else {
      packages = packages.withPropTypes(first);
    }
    imports.push(new Imported(statement.span().start, packages));
  }
  return imports.moved();
}

/** upstream's `reportErrorIfPropertyCasingTypo`, for a `Member`, a `Prop`, a `Dot` or an `Index`. */
function findingFromPropertyCasing(property: Node, propertyValue: Expr | null, cx: Pinned<Cx<NoTypos, Pinned<State>>>): Finding | null {
  const propertyName = getPropertyName(property);
  if (propertyName === null) return null;
  // No non-ASCII character lowercases to a letter in these names.
  let classProp: string | null = null;
  for (const item of [
    STATIC_CLASS_PROPERTIES[0],
    STATIC_CLASS_PROPERTIES[1],
    STATIC_CLASS_PROPERTIES[2],
    STATIC_CLASS_PROPERTIES[3],
  ] as const) {
    if (eqIgnoreAsciiCase(propertyName, bytesNear(item))) {
      classProp = item;
      break;
    }
  }
  if (classProp === null) return null;
  if (!isText(propertyName, classProp)) {
    const propertyNameNode = getPropertyNameNode(property);
    return propertyNameNode !== null ? { kind: FindingKind.Casing, value: propertyNameNode } : null;
  }
  if (!(propertyValue !== null && classProp !== "defaultProps")) return null;
  const kind = propertyValue.kind();
  if (kind.kind !== ExprKindTag.Object) return null;
  const properties = kind.value;
  const packages = cx.state.packagesAt(cx.base.file, nodeSpan(property).start);
  return packages.propTypes !== null || packages.react !== null
    ? { kind: FindingKind.PropObject, first: properties, second: packages }
    : null;
}

/**
 * upstream's `reportErrorIfLifecycleMethodCasingTypo`. Upstream throws on a numeric key. Here it just doesn't
 * match any method.
 */
function findingFromLifecycleMethodCasing(property: Property): Finding | null {
  const node = propertyNode(property);
  const propertyName = getPropertyName(node);
  const nodeKeyName: Cow<Bytes, Pinned<Buf>> | null =
    propertyName !== null ? { kind: CowKind.Borrowed, value: propertyName } : getKeyValue(node);
  if (nodeKeyName === null) return null;
  let method: string | null = null;
  outer: {
    for (const item of INSTANCE) {
      if (eqIgnoreAsciiCase(cowDeref_U8s(nodeKeyName), bytesNear(item))) {
        method = item;
        break outer;
      }
    }
    for (const item of [STATIC[0]] as const) {
      if (eqIgnoreAsciiCase(cowDeref_U8s(nodeKeyName), bytesNear(item))) {
        method = item;
        break outer;
      }
    }
  }
  if (method === null) return null;
  const isStatic = propertyIsStatic(property);
  return !isText(cowDeref_U8s(nodeKeyName), method) || (!isStatic && method === STATIC[0])
    ? { kind: FindingKind.LifecycleMethod, node, nodeKeyName, method, isStatic }
    : null;
}

/** `typo`: the message for a wrongly cased `STATIC_CLASS_PROPERTIES` name. */
function findingReport(self: Finding, typo: Message, cx: Pinned<Cx<NoTypos, Pinned<State>>>): void {
  switch (self.kind) {
    case FindingKind.Casing: {
      const propertyKey = self.value;
      cx.report(propertyKey, typo).drop();
      return;
    }
    case FindingKind.PropObject: {
      const properties = self.first;
      self.second.checkValidPropObject(properties, cx);
      return;
    }
    case FindingKind.LifecycleMethod: {
      const { node, nodeKeyName, method } = self;
      if (!self.isStatic && method === STATIC[0]) {
        const nodeReport = pinned(cx.report(node, STATIC_LIFECYCLE_METHOD));
        const cow: Cow<Bytes, Pinned<Buf>> = nodeKeyName.kind === CowKind.Borrowed
          ? { kind: CowKind.Borrowed, value: nodeKeyName.value }
          : { kind: CowKind.Owned, value: pinned(Buf.of(nodeKeyName.value.bytes())) };
        nodeReport.data("method", cow).drop();
      }
      if (!isText(cowDeref_U8s(nodeKeyName), method)) {
        cx.report(node, TYPO_LIFECYCLE_METHOD).data("actual", nodeKeyName).data("expected", method).drop();
        return;
      }
      return;
    }
  }
}

/** `node.type === "MemberExpression"`. Seen from its parent, the root of an optional chain is a `ChainExpression`. */
function isMemberExpression(node: Expr): boolean {
  "use inline";
  return utilsAstUtilsIsMemberExpression(node) && !node.isChainRoot();
}

/** `astUtil.isCallExpression(node)`. Seen from its parent, the root of an optional chain is a `ChainExpression`. */
function isCallExpression(node: Expr): boolean {
  "use inline";
  return node.tag() === ExprTag.Call && !node.isChainRoot();
}

function checkValidPropTypeQualifier(member: Expr, cx: Pinned<Cx<NoTypos, Pinned<State>>>): void {
  const node: Node = { kind: NodeKind.Expr, value: member };
  const name = getPropertyName(node);
  if (name === null || !isText(name, "isRequired")) {
    const property = getPropertyNameNode(node);
    if (property !== null) {
      cx.report(property, TYPO_PROP_TYPE_CHAIN)
        .data("name", name ?? letters("undefined"))
        .drop();
    }
  }
}

function checkValidPropType(member: Expr, cx: Pinned<Cx<NoTypos, Pinned<State>>>): void {
  const node: Node = { kind: NodeKind.Expr, value: member };
  const name = getPropertyName(node);
  if (name !== null && !PROP_TYPES.some(x => isText(name, x))) {
    const property = getPropertyNameNode(node);
    if (property !== null) cx.report(property, TYPO_PROP_TYPE).data("name", name).drop();
  }
}

/** upstream's `checkValidCallExpression`. `pending`: the nodes still to be passed to `checkValidProp`. */
function checkValidCallExpression(node: Expr, pending: Pinned<Vec<Expr>>): void {
  const call = node.asCall();
  if (call === null) return;
  const args = call.args().first(Expr);
  const first = args !== null ? args.kind() : null;
  if (isMemberCalled(call.callee(), "shape")) {
    if (first !== null && first.kind === ExprKindTag.Object) {
      const properties = first.value;
      for (const property of properties.each(Prop)) {
        if (property.kind() === PropKind.Spread) continue;
        const expr = property.value();
        if (expr === null) continue;
        pending.push(expr);
      }
      return;
    }
    return;
  }
  if (isMemberCalled(call.callee(), "oneOfType") && first !== null && first.kind === ExprKindTag.Array) {
    const elements = first.value;
    for (const element of elements.each(Expr)) pending.push(element);
  }
}
