"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, bytesOf, isSame, isText } from "../../../../rust/bytes.ts";
import { caught, orNull } from "../../../../rust/core.ts";
import { Vec, mappedList, pinned, vecOf } from "../../../../rust/vec.ts";
import { Wide } from "../../../../rust/wide.ts";
import { letters } from "dough";
import { sortSliceByKey } from "../../../collections/index-sort.ts";
import { u128Cmp, u32Cmp } from "../../../common/answers.ts";
import { ThrownVecU8 } from "../../../common/records.ts";
import { Class, Member, Param, Prop } from "../../ast/decl.ts";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Iter, List } from "../../ast/index.ts";
import { type Name, OfNameName } from "../../ast/name.ts";
import { nodeAsExpr, nodeOwnerOrSelf } from "../../ast/node.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { TypeKindTag, TypeNode, TypeTag, getArgsOfTypeKind } from "../../ast/ty.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import { type Cx, interpolateText } from "../../context.ts";
import { objectBoolOr, objectHas, objectStr, objectStrings, optionsGet, optionsObject } from "../../options.ts";
import { PROP_TYPES_OR_PROP_TYPES_BITS } from "../tables.ts";
import { type Property, PropertyKind, getPropertyName, propertyName, propertyNode } from "../util-ast.ts";
import { Components } from "../util-components.ts";
import { type ComponentId, OfComponentId, atEnter } from "../util-components-list.ts";
import { isPropWrapperFunction } from "../util-prop-wrapper.ts";
import { isPropTypesDeclaration } from "../util-props.ts";
import { Regex } from "../../regex/index.ts";
import { ThrownValidatorSyntaxError } from "../../regex/validator.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import { type File, groupedExpr } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { isPropertyDefinition } from "../../utils/ast-utils.ts";
import { estreeParent } from "../../utils/estree-compat.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { BinOp, ExprTag, FnKind, Keyword, MemberKind, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforces consistent naming for boolean props. */
export class BooleanPropNaming implements Value {
  constructor(
    /** `config.rule` */
    readonly pattern: string,
    /** `null` if there are no options, and then nothing is checked. */
    readonly rule: Pinned<Regex> | null,
    readonly propTypeNames: Pinned<Vec<Bytes>>,
    readonly message: string | null,
    readonly validateNested: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "boolean-prop-naming", Kind.None).reportsAtTheEnd();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): BooleanPropNaming {
    const pattern = ruleOf(options);
    const config = optionsObject(options, 0);
    const propTypeNames = objectHas(config, "propTypeNames") ? pinned(objectStrings(config, "propTypeNames")) : pinned(vecOf(["bool"]));
    const x = pattern ?? "";
    const rule: Pinned<Regex> | null = pattern !== null ? orNull(() => Regex.new(pattern, ""), ThrownValidatorSyntaxError) : null;
    const list = mappedList<string, Bytes>(propTypeNames.all(), item => bytesNear(item));
    return new BooleanPropNaming(
      /* pattern */ x,
      rule,
      /* propTypeNames */ list,
      /* message */ objectStr(config, "message") ?? null,
      /* validateNested */ objectBoolOr(config, "validateNested", false),
    );
  }

  static validate(options: Lasting<Json[]>): void {
    const rule = ruleOf(options);
    const regex: Pinned<Regex> | ThrownValidatorSyntaxError | null =
      rule !== null ? caught((): Pinned<Regex> => Regex.new(rule, ""), ThrownValidatorSyntaxError) : null;
    if (regex !== null && regex instanceof ThrownValidatorSyntaxError) throw new ThrownVecU8(Buf.ofText(regex.error.message));
  }

  start(file: File): true | null {
    // A `PrivateIdentifier`'s `name` doesn't include the `#`.
    const names = "#propTypes";
    const names2 = "boolean";
    return (
      (this.rule !== null && bitsOfNames(["propTypes", names, names2]).some(x => mentionsBit(file, x)) && Components.mayHaveAny(file)) ||
      null
    );
  }

  finish(cx: Pinned<Cx<BooleanPropNaming>>): void {
    const rule = this.rule;
    if (rule === null) return;
    const file = cx.base.file;
    const walk = pinned(
      new Walk(
        /* config */ this,
        rule,
        file,
        Components.new(file),
        /* invalidProps */ HashMap.default2(OfComponentId),
        /* objectTypeAnnotations */ null,
      ),
    );
    for (const node of listenerNodes(file).all()) {
      walk.components.advance(atEnter(node));
      if (node.kind === NodeKind.Member) {
        const member = node.value;
        walk.propertyDefinition(member);
      } else if (node.kind === NodeKind.Expr) {
        const e = node.value;
        const kind = e.kind();
        if (kind.kind === ExprKindTag.Object) {
          const properties = kind.value;
          walk.objectExpression(e, properties);
        } else {
          walk.memberExpression(e);
        }
      }
    }
    walk.components.finish();
    for (const id of walk.components.getList().all()) {
      const node = walk.components.component(id).node;
      const componentTypeAnnotation = getComponentTypeAnnotation(node);
      const propType: Pinned<Vec<List<Member>>> | null = componentTypeAnnotation !== null ? walk.propType(componentTypeAnnotation) : null;
      for (const members of (propType ?? pinned(new Vec<List<Member>>(64))).all()) {
        walk.validatePropNaming(node, { kind: PropTypesKind.Members, value: members });
      }
      const walkFinish = walk.invalidProps.lookUp(id);
      const propertys: Lasting<Pinned<Vec<Property>>[]> = walkFinish !== undefined ? [walkFinish] : [];
      for (const part of propertys) {
        for (const propNode of part.all()) this.reportInvalidNaming(propNode, cx);
      }
    }
  }

  /** `reportInvalidNaming`, for one of the `invalidProps`. */
  reportInvalidNaming(propNode: Property, cx: Pinned<Cx<BooleanPropNaming>>): void {
    const propName = propertyName(propNode) ?? UNDEFINED;
    const message = this.message;
    if (message === null) {
      cx.report(propertyNode(propNode), PATTERN_MISMATCH)
        .data("component", propName)
        .data("propName", propName)
        .data("pattern", this.pattern)
        .drop();
      return;
    }
    const message2 = pinned(
      interpolateText(message, name => {
        if (name === "component" || name === "propName") return propName;
        if (name === "pattern") return bytesNear(this.pattern);
        return null;
      }),
    );
    cx.report(propertyNode(propNode), CONFIGURED).data("message", message2).drop();
  }
}

const PATTERN_MISMATCH: Message = Message.new("patternMismatch", "Prop name `{{propName}}` doesn\xe2\x80\x99t match rule `{{pattern}}`");

/** `config.message` */
const CONFIGURED: Message = Message.new("", "{{message}}");

/** A name that's `undefined` is tested and printed as this. */
const UNDEFINED: Bytes = bytesOf("undefined");

/** `config.rule`, with the schema's default. `null` if there are no options. */
function ruleOf(options: Lasting<Json[]>): string | null {
  "use inline";
  return optionsGet(options, 0) !== null ? (objectStr(optionsObject(options, 0), "rule") ?? "^(is|has)[A-Z]([A-Za-z0-9]?)+") : null;
}

/**
 * Returns the nodes where one of upstream's listeners does something before `Program:exit`, in ESLint's traversal
 * order.
 */
function listenerNodes(file: File): Vec<Node> {
  // A typed `props` field only clears what a `propTypes` has added.
  if (!PROP_TYPES_OR_PROP_TYPES_BITS.some(x => mentionsBit(file, x))) return new Vec<Node>();
  const end = file.hir.classes.length;
  const all = file.exprsOf(ExprTag.Dot);
  const exprsOf = file.exprsOf(ExprTag.Index);
  const list = mappedList<u32, Expr>(all, item => groupedExpr(file, item));
  const exprsOfMappedList = mappedList<u32, Expr>(exprsOf, item => groupedExpr(file, item));
  const exprs: Lasting<Lasting<Expr[]>[]> = [list.all(), exprsOfMappedList.all()];
  const fileExprsOf = file.exprsOf(ExprTag.Object);
  const nodes = pinned(new Vec<Node>());
  for (let i = 0; i < end; i++) {
    const fromRaw = Class.fromRaw(file, i >>> 0);
    if (!fromRaw.isInTree()) continue;
    for (const member of fromRaw.members().each(Member)) {
      if (!isPropertyDefinition(member)) continue;
      const node: Node = { kind: NodeKind.Member, value: member };
      if (!isPropTypesDeclaration(node)) continue;
      nodes.push(node);
    }
  }
  for (const part of exprs) {
    for (const item of part) {
      const node: Node = { kind: NodeKind.Expr, value: item };
      if (!isPropTypesDeclaration(node)) continue;
      nodes.push(node);
    }
  }
  for (const item of fileExprsOf) {
    const it = groupedExpr(file, item);
    const kind = it.kind();
    const holds =
      kind.kind === ExprKindTag.Object &&
      kind.value.some(Prop, property => isPropTypesDeclaration({ kind: NodeKind.Prop, value: property }));
    if (!(holds && !it.isAssignmentTarget())) continue;
    nodes.push({ kind: NodeKind.Expr, value: it });
  }
  sortSliceByKey<Node, Wide>(nodes.all(), it => atEnter(it), u128Cmp);
  return nodes.moved();
}

/** `nestedPropTypes`: returns `prop.value` if it's a call. */
function nestedPropTypes(prop: Prop): Call | null {
  const expr = prop.value();
  if (!(expr !== null && prop.kind() !== PropKind.Spread && !expr.isChainRoot())) return null;
  return expr.asCall();
}

/** `node.property.name`. The outer `null` means `node` has no `property`. */
function nameOfProperty(node: Expr): Bytes | null | undefined {
  switch (node.kind().kind) {
    case ExprKindTag.Dot:
    case ExprKindTag.Index:
      if (!node.isChainRoot()) return getPropertyName({ kind: NodeKind.Expr, value: node });
      break;
    case ExprKindTag.ImportMeta:
      // A `MetaProperty` has one too.
      return letters("meta");
    case ExprKindTag.NewTarget:
      return letters("target");
  }
  return undefined;
}

function getPropKey(node: Prop): Bytes | null {
  const value = node.value();
  if (!(value !== null && node.kind() !== PropKind.Spread)) return null;
  const name = nameOfProperty(value);
  if (name !== undefined && name !== null && isText(name, "isRequired")) {
    const node = value.object();
    if (node === null) return null;
    const nodeNameOfProperty = nameOfProperty(node);
    if (nodeNameOfProperty === undefined) return null;
    return nodeNameOfProperty;
  }
  if (name !== undefined) return name;
  const ident = value.asIdent();
  return ident !== null ? ident.bytes() : null;
}

/** Returns `node` as a call, if it calls a prop wrapper function. */
function asPropWrapperCall(node: Expr): Call | null {
  const call = node.asCall();
  if (!(call !== null && !node.isChainRoot())) return null;
  return isPropWrapperFunction(node.file, call.callee().text()) ? call : null;
}

/** `node.parent.right` */
function rightOfParent(node: Expr): Expr | null {
  // A `ChainExpression`, a `JSXExpressionContainer`.
  if (node.isChainRoot() || node.jsxContainerSpan() !== null) return null;
  const parent = estreeParent({ kind: NodeKind.Expr, value: node });
  switch (parent.kind) {
    case NodeKind.Expr: {
      const parent2 = parent.value;
      const kind = parent2.kind();
      if (kind.kind === ExprKindTag.Binary) {
        const { op, right } = kind;
        if (op !== BinOp.Comma) return right;
      }
      if (kind.kind === ExprKindTag.Assign) return kind.value;
      return null;
    }
    case NodeKind.Stmt: {
      const parent2 = parent.value;
      const kind = parent2.kind();
      if (kind.kind === StmtKindTag.ForIn || kind.kind === StmtKindTag.ForOf) return kind.expr;
      return null;
    }
    case NodeKind.Param: {
      const param = parent.value;
      // An `AssignmentPattern`, if `node` is the default value.
      const expr = param.default();
      return expr !== null && expr.eq2(node) ? expr : null;
    }
    case NodeKind.PatProp: {
      const prop = parent.value;
      const expr = prop.default();
      return expr !== null && expr.eq2(node) ? expr : null;
    }
    case NodeKind.PatElem: {
      const element = parent.value;
      const expr = element.default();
      return expr !== null && expr.eq2(node) ? expr : null;
    }
    default:
      return null;
  }
}

function getComponentTypeAnnotation(node: Node): TypeNode | null {
  // If this is a functional component that uses a global type, check it
  // With a default it's an `AssignmentPattern`, which has no annotation.
  if (node.kind === NodeKind.Func) {
    const func = node.value;
    const kind = func.kind();
    if (kind === FnKind.Decl || kind === FnKind.Arrow) {
      func.thisParam();
      const iterator = func.params().intoIter();
      const thisParam = func.thisParam();
      const params: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
      const funcIterator: Pinned<Iter<Param>> = func.params().intoIter();
      let found: Param | null = null;
      outer: {
        for (const param of params) {
          found = param;
          break outer;
        }
        for (let next: Param | null = funcIterator.next(Param); next !== null; next = funcIterator.next(Param)) {
          found = next;
          break outer;
        }
      }
      if (found !== null && found.default() === null) {
        const annotation = found.ty();
        if (annotation !== null) return annotation;
      }
    }
  }
  const sourceExpr = nodeAsExpr(nodeOwnerOrSelf(node));
  if (!(sourceExpr !== null && !sourceExpr.isChainRoot())) return null;
  const parent = estreeParent({ kind: NodeKind.Expr, value: sourceExpr });
  if (parent.kind !== NodeKind.VarDecl) return null;
  const declarator = parent.value;
  const annotation = declarator.ty();
  if (!(annotation !== null && declarator.pat().asIdent() !== null)) return null;
  const kind = annotation.kind();
  if (kind.kind === TypeKindTag.Ref || kind.kind === TypeKindTag.Typeof || (kind.kind === TypeKindTag.Import && !kind.isTypeof)) {
    const args = getArgsOfTypeKind(kind);
    return args.find(TypeNode, arg => arg.tag() === TypeTag.Ref);
  }
  return null;
}

function findAllTypeAnnotations(node: TypeNode, found: Pinned<Vec<List<Member>>>): void {
  const worklist = pinned(new Vec<TypeNode>(96));
  worklist.push(node);
  while (worklist.length > 0) {
    const node = worklist.pop();
    const kind = node.kind();
    if (kind.kind === TypeKindTag.Object) {
      const members = kind.value;
      found.push(members);
    } else if (kind.kind === TypeKindTag.Union || kind.kind === TypeKindTag.Intersection) {
      const types = kind.value;
      const iterator: Pinned<Iter<TypeNode>> = types.iter();
      for (let next: TypeNode | null = iterator.nextBack(TypeNode); next !== null; next = iterator.nextBack(TypeNode)) worklist.push(next);
    }
  }
}

/** `objectTypeAnnotations`, as it is at `Program:exit`. */
function objectTypeAnnotations(file: File): HashMap<Name, Pinned<Vec<List<Member>>>, typeof OfNameName> {
  const all = file.stmtsOf(StmtTag.TypeAlias);
  const stmtsOf = file.stmtsOf(StmtTag.Interface);
  const list = mappedList<u32, Stmt>(all, item => Stmt.fromRaw(file, item));
  const stmtsOfMappedList = mappedList<u32, Stmt>(stmtsOf, item => Stmt.fromRaw(file, item));
  const stmts: Lasting<Lasting<Stmt[]>[]> = [list.all(), stmtsOfMappedList.all()];
  const declarations = pinned(new Vec<Stmt>());
  for (const part of stmts) {
    for (const item of part) declarations.push(item);
  }
  sortSliceByKey(declarations.all(), it => it.spannedSpan().start, u32Cmp);
  const default2 = pinned(HashMap.default2<Name, Pinned<Vec<List<Member>>>, typeof OfNameName>(OfNameName));
  for (const declaration of declarations.all()) {
    const kind = declaration.kind();
    if (kind.kind === StmtKindTag.TypeAlias) {
      const alias = kind.value;
      const node = alias.ty();
      const found = default2.getOrInsertWith(alias.getName().name, () => new Vec<List<Member>>(64));
      findAllTypeAnnotations(node, found);
    } else if (kind.kind === StmtKindTag.Interface) {
      const interface_ = kind.value;
      const lists = default2.getOrInsertWith(interface_.getName().name, () => new Vec<List<Member>>(64));
      lists.push(interface_.members());
    }
  }
  return default2.moved();
}

/** `validatePropNaming`'s `proptypes` argument. */
const enum PropTypesKind {
  Undefined,
  Properties,
  Members,
}
type PropTypes =
  | { readonly kind: PropTypesKind.Undefined }
  | { readonly kind: PropTypesKind.Properties; readonly value: List<Prop> }
  | { readonly kind: PropTypesKind.Members; readonly value: List<Member> };

/** `node.properties` */
function propTypesPropertiesOf(node: Expr): PropTypes {
  "use inline";
  const kind = node.kind();
  if (kind.kind === ExprKindTag.Object) {
    const properties = kind.value;
    return { kind: PropTypesKind.Properties, value: properties };
  }
  return { kind: PropTypesKind.Undefined };
}

/** The local state of upstream's `create`. */
class Walk implements Value {
  constructor(
    readonly config: BooleanPropNaming,
    readonly rule: Pinned<Regex>,
    readonly file: File,
    readonly components: Inline<Pinned<Components>>,
    /** `component.invalidProps` */
    readonly invalidProps: Inline<Pinned<HashMap<ComponentId, Pinned<Vec<Property>>, typeof OfComponentId>>>,
    public objectTypeAnnotations: Pinned<HashMap<Name, Pinned<Vec<List<Member>>>, typeof OfNameName>> | null,
  ) {}

  /** `rule.test(getPropName(prop)) === false` */
  violatesRule(this: Pinned<Walk>, prop: Property): boolean {
    "use inline";
    return !this.rule.test(propertyName(prop) ?? UNDEFINED);
  }

  regularCheck(this: Pinned<Walk>, prop: Prop): boolean {
    const propKey = getPropKey(prop);
    return (
      propKey !== null &&
      this.config.propTypeNames.all().some(x => isSame(propKey, x)) &&
      this.violatesRule({ kind: PropertyKind.Prop, value: prop })
    );
  }

  /** `tsCheck`, for a member of an interface or a type literal. */
  tsCheck(this: Pinned<Walk>, prop: Member): boolean {
    return (
      prop.kind() === MemberKind.Property &&
      prop.ty()?.isKeyword(Keyword.Boolean) === true &&
      this.violatesRule({ kind: PropertyKind.Member, value: prop })
    );
  }

  runCheck(this: Pinned<Walk>, proptypes: PropTypes, invalidProps: Pinned<Vec<Property>>): void {
    let properties: List<Prop>;
    switch (proptypes.kind) {
      case PropTypesKind.Undefined:
        return;
      case PropTypesKind.Members: {
        const members = proptypes.value;
        for (const member of members.each(Member)) {
          if (!this.tsCheck(member)) continue;
          invalidProps.push({ kind: PropertyKind.Member, value: member });
        }
        return;
      }
      case PropTypesKind.Properties:
        properties = proptypes.value;
        break;
    }
    const iterator: Pinned<Iter<Prop>> = properties.iter();
    const worklist = pinned(new Vec<Prop>(96));
    for (let next: Prop | null = iterator.nextBack(Prop); next !== null; next = iterator.nextBack(Prop)) worklist.push(next);
    while (worklist.length > 0) {
      const prop = worklist.pop();
      if (this.config.validateNested) {
        const call = nestedPropTypes(prop);
        if (call !== null) {
          // Upstream throws if there's no argument.
          const args = call.args().first(Expr);
          const exprKind = args !== null ? args.kind() : null;
          if (exprKind !== null && exprKind.kind === ExprKindTag.Object) {
            const nested = exprKind.value;
            const iterator: Pinned<Iter<Prop>> = nested.iter();
            for (let next: Prop | null = iterator.nextBack(Prop); next !== null; next = iterator.nextBack(Prop)) worklist.push(next);
          }
          continue;
        }
      }
      if (this.regularCheck(prop)) invalidProps.push({ kind: PropertyKind.Prop, value: prop });
    }
  }

  validatePropNaming(this: Pinned<Walk>, node: Node, proptypes: PropTypes): void {
    const component = this.components.get(node);
    let propertys: Pinned<Vec<Property>> | null;
    if (component !== null) {
      const i = this.invalidProps.find(component);
      propertys = i !== null ? pinned(this.invalidProps.rows.remove_2(i)) : null;
    } else {
      propertys = null;
    }
    const invalidProps = propertys ?? pinned(new Vec<Property>());
    this.runCheck(proptypes, invalidProps);
    // If `node` isn't a component itself, this overwrites the enclosing component's list, as upstream does.
    const component2 = this.components.set(node);
    if (component2 !== null) this.invalidProps.insert(component2, invalidProps);
  }

  checkPropWrapperArguments(this: Pinned<Walk>, node: Node, args: List<Expr>): void {
    for (const object2 of args.each(Expr)) {
      const properties = propTypesPropertiesOf(object2);
      if (properties.kind === PropTypesKind.Properties) this.validatePropNaming(node, properties);
    }
  }

  /** `"ClassProperty, PropertyDefinition"` */
  propertyDefinition(this: Pinned<Walk>, member: Member): void {
    const node: Node = { kind: NodeKind.Member, value: member };
    const value = member.init();
    if (value !== null) {
      const call = asPropWrapperCall(value);
      if (call !== null) this.checkPropWrapperArguments(node, call.args());
      const properties = propTypesPropertiesOf(value);
      if (properties.kind === PropTypesKind.Properties) this.validatePropNaming(node, properties);
    }
    // No TypeScript type has `properties`.
    if (member.ty() !== null) this.validatePropNaming(node, { kind: PropTypesKind.Undefined });
  }

  memberExpression(this: Pinned<Walk>, node: Expr): void {
    const component = this.components.getRelatedComponent(node);
    if (component === null) return;
    const right = rightOfParent(node);
    if (right === null) return;
    const component2 = this.components.component(component).node;
    const call = asPropWrapperCall(right);
    if (call !== null) {
      this.checkPropWrapperArguments(component2, call.args());
      return;
    }
    this.validatePropNaming(component2, propTypesPropertiesOf(right));
  }

  objectExpression(this: Pinned<Walk>, node: Expr, properties: List<Prop>): void {
    for (const property of properties.each(Prop)) {
      if (isPropTypesDeclaration({ kind: NodeKind.Prop, value: property })) {
        const expr = property.value();
        const proptypes: PropTypes = expr !== null ? propTypesPropertiesOf(expr) : { kind: PropTypesKind.Undefined };
        this.validatePropNaming({ kind: NodeKind.Expr, value: node }, proptypes);
      }
    }
  }

  /** The `propType` in `Program:exit`, minus the types that have no members. */
  propType(this: Pinned<Walk>, annotation: TypeNode): Vec<List<Member>> {
    const kind = annotation.kind();
    let types: Pinned<Vec<TypeNode>>;
    if (kind.kind === TypeKindTag.Intersection) {
      const types2 = kind.value;
      const all = pinned(new Vec<TypeNode>(64));
      for (const type2 of types2.each(TypeNode)) all.push(type2);
      types = all;
    } else {
      const vec = pinned(new Vec<TypeNode>(64));
      vec.push(annotation);
      types = vec;
    }
    const propType = pinned(new Vec<List<Member>>(64));
    for (const ty of types.all()) {
      const kind = ty.kind();
      if (kind.kind === TypeKindTag.Object) {
        const members = kind.value;
        propType.push(members);
      } else if (kind.kind === TypeKindTag.Ref) {
        const name = kind.name;
        this.objectTypeAnnotations ??= objectTypeAnnotations(this.file);
        const objectTypeAnnotations2 = this.objectTypeAnnotations;
        const ident = name.asIdent();
        const lists: Pinned<Vec<List<Member>>> | null = ident !== null ? objectTypeAnnotations2.get(ident.name) : null;
        const lists2: Lasting<Pinned<Vec<List<Member>>>[]> = lists !== null ? [lists] : [];
        for (const part of lists2) {
          for (const item of part.all()) propType.push(item);
        }
      }
    }
    return propType.moved();
  }
}
