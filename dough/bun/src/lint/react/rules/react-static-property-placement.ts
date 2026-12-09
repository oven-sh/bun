"use on demand";
"use among threads";
import { positionFrom } from "../../../../rust/lists.ts";
import { pinned } from "../../../../rust/vec.ts";
import type { Member } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { StmtKindTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectStr, optionsObject, optionsStr } from "../../options.ts";
import { getParentEs6Component, mayHaveExplicitComponents } from "../util-component-util.ts";
import { Components } from "../util-components.ts";
import {
  isChildContextTypesDeclaration,
  isContextTypeDeclaration,
  isContextTypesDeclaration,
  isDefaultPropsDeclaration,
  isDisplayNameDeclaration,
  isDisplayNameKey,
  isPropTypesDeclaration,
} from "../util-props.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { nodeScope } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { isMemberExpression, isPropertyDefinition } from "../../utils/ast-utils.ts";
import { estreeParent } from "../../utils/estree-compat.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import { BinOp, ExprTag, FLAGS_ABSTRACT, FLAGS_STATIC, MemberKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const CLASS_PROPERTIES: Lasting<string[]> = [
  "propTypes",
  "defaultProps",
  "childContextTypes",
  "contextTypes",
  "contextType",
  "displayName",
];

const CLASS_PROPERTIES_AT_HAND: Inline<Lasting<string[]>, 6> = CLASS_PROPERTIES.slice();

/** The values of `propertiesToCheck`, in `CLASS_PROPERTIES` order. */
const PROPERTIES_TO_CHECK: Lasting<((a: Node) => boolean)[]> = [
  isPropTypesDeclaration,
  isDefaultPropsDeclaration,
  isChildContextTypesDeclaration,
  isContextTypesDeclaration,
  isContextTypeDeclaration,
  isDisplayName,
];

const PROPERTIES_TO_CHECK_AT_HAND: Inline<Lasting<((a: Node) => boolean)[]>, 6> = PROPERTIES_TO_CHECK.slice();

/** The names a declaration can have. Upstream treats `#a` like `a`, except for `displayName`. */
const NAMES: Lasting<string[]> = [
  "propTypes",
  "defaultProps",
  "getDefaultProps",
  "childContextTypes",
  "contextTypes",
  "contextType",
  "displayName",
  "#propTypes",
  "#defaultProps",
  "#getDefaultProps",
  "#childContextTypes",
  "#contextTypes",
  "#contextType",
];

const NAMES_BITS: Lasting<u32[]> = bitsOfNames(NAMES);

/** With a type annotation, these fields count as `propTypes` and `contextTypes`. */
const ANNOTATED_FIELDS: [string, string, string, string] = ["props", "context", "#props", "#context"];

const START_TABLE_14: Lasting<string[]> = [ANNOTATED_FIELDS[0], ANNOTATED_FIELDS[1], ANNOTATED_FIELDS[2], ANNOTATED_FIELDS[3]];
const START_TABLE_14_BITS: Lasting<u32[]> = bitsOfNames(START_TABLE_14);

/** Enforces where React component static properties should be positioned. */
export class StaticPropertyPlacement implements Value {
  constructor(
    /** Upstream's `config`, in `CLASS_PROPERTIES` order. */
    readonly config: Inline<Lasting<Placement[]>, 6>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "static-property-placement", Kind.None);
  }

  static get ON(): Pinned<On> {
    return STATIC_PROPERTY_PLACEMENT_ON;
  }

  static new(options: Lasting<Json[]>): StaticPropertyPlacement {
    const setting = optionsStr(options, 0);
    const placement = setting !== null ? placementOf(setting) : null;
    const defaultCheckType = placement ?? Placement.StaticPublicField;
    const additionalConfig = optionsObject(options, 1);
    const additionalConfigStr = objectStr(additionalConfig, CLASS_PROPERTIES[0]);
    const placement2 = additionalConfigStr !== null ? placementOf(additionalConfigStr) : null;
    const x = placement2 ?? defaultCheckType;
    const str2 = objectStr(additionalConfig, CLASS_PROPERTIES[1]);
    const placement3 = str2 !== null ? placementOf(str2) : null;
    const x2 = placement3 ?? defaultCheckType;
    const str3 = objectStr(additionalConfig, CLASS_PROPERTIES[2]);
    const placement4 = str3 !== null ? placementOf(str3) : null;
    const x3 = placement4 ?? defaultCheckType;
    const str4 = objectStr(additionalConfig, CLASS_PROPERTIES[3]);
    const placement5 = str4 !== null ? placementOf(str4) : null;
    const x4 = placement5 ?? defaultCheckType;
    const str5 = objectStr(additionalConfig, CLASS_PROPERTIES[4]);
    const placement6 = str5 !== null ? placementOf(str5) : null;
    const x5 = placement6 ?? defaultCheckType;
    const str6 = objectStr(additionalConfig, CLASS_PROPERTIES[5]);
    const placement7 = str6 !== null ? placementOf(str6) : null;
    return new StaticPropertyPlacement([x, x2, x3, x4, x5, placement7 ?? defaultCheckType]);
  }

  narrow(this: Pinned<StaticPropertyPlacement>, file: File): On {
    if (!file.hasClasses() && !(NAMES_BITS.some(x => mentionsBit(file, x)) && mayHaveExplicitComponents(file))) return On.new();
    // If every property is configured as a property assignment, no assignment can be wrong.
    const isAnyInTheClass = this.config.some(x => x !== Placement.PropertyAssignment);
    if (isAnyInTheClass && NAMES_BITS.some(x => mentionsBit(file, x))) return STATIC_PROPERTY_PLACEMENT_ON.copy();
    return On.new().getMembers();
  }

  start(this: Pinned<StaticPropertyPlacement>, file: File): State | null {
    return NAMES_BITS.some(x => mentionsBit(file, x)) || START_TABLE_14_BITS.some(x => mentionsBit(file, x))
      ? new State(Components.new(file))
      : null;
  }

  onExpr(this: Pinned<StaticPropertyPlacement>, node: Expr, cx: Pinned<Cx<Pinned<StaticPropertyPlacement>, State>>): void {
    if (!parentHasRight(node) || !isMemberExpression(node)) return;
    const misplaced = this.misplaced({ kind: NodeKind.Expr, value: node }, Placement.PropertyAssignment, false);
    if (misplaced === null) return;
    if (isContextInClass(node)) return;
    const components = cx.state.components;
    const relatedComponent = components.getRelatedComponent(node);
    if (relatedComponent === null) return;
    const relatedNode = components.component(relatedComponent).node;
    if (components.isEs6Component(relatedNode)) cx.report(node, misplaced.message).data("name", misplaced.name).drop();
  }

  onMember(this: Pinned<StaticPropertyPlacement>, node: Member, cx: Pinned<Cx<Pinned<StaticPropertyPlacement>, State>>): void {
    const kind = node.kind();
    let expectedRule: Placement;
    if (kind === MemberKind.Property && isPropertyDefinition(node)) expectedRule = Placement.StaticPublicField;
    else if (kind === MemberKind.Getter && isStaticGetter(node)) expectedRule = Placement.StaticGetter;
    else return;
    const isStatic = node.isStatic();
    const misplaced = this.misplaced({ kind: NodeKind.Member, value: node }, expectedRule, isStatic);
    if (misplaced !== null && getParentEs6Component({ kind: NodeKind.Member, value: node }, cx.state.components.getPragmas()) !== null) {
      cx.report(node, misplaced.message).data("name", misplaced.name).drop();
    }
  }

  /** Upstream's `reportNodeIncorrectlyPositioned`, minus the report itself. */
  misplaced(this: Pinned<StaticPropertyPlacement>, node: Node, expectedRule: Placement, isStatic: boolean): Misplaced | null {
    const property = positionFrom(0, 6, i => PROPERTIES_TO_CHECK_AT_HAND[i](node));
    if (property === null) return null;
    if (property >= 6) return null;
    const configured = this.config[property];
    if (property >= 6) return null;
    const name = CLASS_PROPERTIES_AT_HAND[property];
    return configured !== expectedRule || (!isStatic && configured !== Placement.PropertyAssignment)
      ? new Misplaced(name, placementErrorMessage(configured))
      : null;
  }
}

const NOT_STATIC_CLASS_PROP: Message = Message.new("notStaticClassProp", "'{{name}}' should be declared as a static class property.");

const NOT_GETTER_CLASS_FUNC: Message = Message.new(
  "notGetterClassFunc",
  "'{{name}}' should be declared as a static getter class function.",
);

const DECLARE_OUTSIDE_CLASS: Message = Message.new("declareOutsideClass", "'{{name}}' should be declared outside the class body.");

/** `POSITION_SETTINGS` */
const enum Placement {
  StaticPublicField,
  StaticGetter,
  PropertyAssignment,
}

function placementOf(setting: string): Placement | null {
  "use inline";
  if (setting === "static public field") return Placement.StaticPublicField;
  if (setting === "static getter") return Placement.StaticGetter;
  if (setting === "property assignment") return Placement.PropertyAssignment;
  return null;
}

/** `ERROR_MESSAGES` */
function placementErrorMessage(self: Placement): Message {
  "use inline";
  switch (self) {
    case Placement.StaticPublicField:
      return NOT_STATIC_CLASS_PROP;
    case Placement.StaticGetter:
      return NOT_GETTER_CLASS_FUNC;
    default:
      return DECLARE_OUTSIDE_CLASS;
  }
}

/** The data for a `reportNodeIncorrectlyPositioned` report. */
class Misplaced implements Value {
  constructor(
    readonly name: string,
    readonly message: Message,
  ) {}
}

export class State implements Value {
  constructor(readonly components: Pinned<Components>) {}
}

const STATIC_PROPERTY_PLACEMENT_ON: Pinned<On> = On.new().withExprs([ExprTag.Dot, ExprTag.Index]).getMembers();

/** `propsUtil.isDisplayNameDeclaration(astUtil.getPropertyNameNode(node))` */
function isDisplayName(node: Node): boolean {
  if (node.kind === NodeKind.Member) {
    const member = node.value;
    const key = member.key();
    return key !== null && isDisplayNameKey(member.file, key);
  }
  if (node.kind === NodeKind.Expr) {
    const kind = node.value.kind();
    if (kind.kind === ExprKindTag.Dot) return kind.name.name.is("displayName");
    if (kind.kind === ExprKindTag.Index) return isDisplayNameDeclaration({ kind: NodeKind.Expr, value: kind.index });
    return false;
  }
  return false;
}

/** True if a getter is a `static` `MethodDefinition`. */
function isStaticGetter(member: Member): boolean {
  const flags = member.flags();
  return (flags & FLAGS_STATIC) !== 0 && (flags & FLAGS_ABSTRACT) === 0 && !member.isSignature();
}

/** True if `node.parent.right` exists. It can be `node` itself. */
function parentHasRight(node: Expr): boolean {
  if (node.isChainRoot()) return false;
  const parent = estreeParent({ kind: NodeKind.Expr, value: node });
  switch (parent.kind) {
    case NodeKind.Expr: {
      const parent2 = parent.value;
      const kind = parent2.kind();
      if (kind.kind === ExprKindTag.Assign) return true;
      if (kind.kind === ExprKindTag.Binary) return kind.op !== BinOp.Comma;
      return false;
    }
    case NodeKind.Stmt: {
      const parent2 = parent.value;
      const kind = parent2.kind();
      if (kind.kind === StmtKindTag.ForIn || kind.kind === StmtKindTag.ForOf) return true;
      return false;
    }
    case NodeKind.Param: {
      const param = parent.value;
      // A default is the `right` of an `AssignmentPattern`.
      return param.default()?.eq2(node) === true;
    }
    case NodeKind.PatProp: {
      const property = parent.value;
      return property.default()?.eq2(node) === true;
    }
    case NodeKind.PatElem: {
      const element = parent.value;
      return element.default()?.eq2(node) === true;
    }
    default:
      return false;
  }
}

/** Upstream's `isContextInClass`. Only class declarations count, not class expressions. */
function isContextInClass(node: Expr): boolean {
  const scopes = pinned(nodeScope({ kind: NodeKind.Expr, value: node }).chain());
  let found: boolean = false;
  for (let scopesScope = scopes.iteratorNext(); scopesScope !== null; scopesScope = scopes.iteratorNext()) {
    const node = scopesScope.node();
    if (node.kind === NodeKind.Class && node.value.owner().kind === NodeKind.Stmt) {
      found = true;
      break;
    }
  }
  return found;
}
