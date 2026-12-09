"use on demand";
"use among threads";
import { Buf, concat } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, cut, isText, kept } from "../../../rust/bytes.ts";
import { caught, isSomeAnd, orderOf, unreachable } from "../../../rust/core.ts";
import { defined } from "../../../rust/pointers.ts";
import { Vec, mappedList, pinned, vecOf } from "../../../rust/vec.ts";
import { bitOf, letters, u64 } from "dough";
import { lastIndexOf } from "../../bun-core/string/immutable.ts";
import { findJsLineBreak } from "../../bun-core/string/immutable/whitespace.ts";
import { Class, Func, Member, Param, Prop, TypeParam } from "../ast/decl.ts";
import { type Call, Expr, ExprKindTag, OfExprExpr } from "../ast/expr.ts";
import type { Iter, List } from "../ast/index.ts";
import { nodeAsExpr } from "../ast/node.ts";
import { Stmt, StmtKindTag, StmtTag } from "../ast/stmt.ts";
import { TypeKindTag, TypeNode, TypeTag, getArgsOfTypeKind } from "../ast/ty.ts";
import { type Node, NodeKind } from "../ast/walk.ts";
import { ThrownRangeError } from "./records.ts";
import { PROP_TYPES_OR_PROP_TYPES_BITS, PROPS_OR_PROPS_BITS } from "./tables.ts";
import { isAnnotatedFunctionPropsDeclaration, isProps } from "./util-annotations.ts";
import { getKeyValue, getPropertyName } from "./util-ast.ts";
import { type Components, Instructions, Visit } from "./util-components.ts";
import { ChildrenKind, DeclaredPropType, DeclaredPropTypes } from "./util-components-list.ts";
import { isMemberCalled } from "./util-is-create-element.ts";
import { isFirstLetterCapitalized } from "./util-is-first-letter-capitalized.ts";
import { Branches } from "./util-jsx.ts";
import {
  ReactTypeImports,
  UNDEFINED,
  buildReactDeclarationTypes,
  declarePropTypesForTsTypeAnnotation,
  isValidReactGenericTypeAnnotation,
  keyInFullName,
} from "./util-prop-types-declaration.ts";
import { isPropWrapperFunction } from "./util-prop-wrapper.ts";
import { isPropTypesDeclaration, isRequiredPropType } from "./util-props.ts";
import { getLatestVariableDefinition, getVariableFromContext } from "./util-variable.ts";
import { getFlowVersionFromContext } from "./util-version.ts";
import { type File, groupedExpr } from "../runner.ts";
import { DeclarationKind, declarationKind_586, declarationNode } from "../semantic/index.ts";
import { mentionsBit } from "../source.ts";
import { REACT_BIT } from "../tables.ts";
import { AncestorMemo } from "../utils/ancestor-memo.ts";
import { isFunctionWithBody, isPropertyDefinition } from "../utils/ast-utils.ts";
import { estreeParent } from "../utils/estree-compat.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { BinOp, ExprTag, FnKind, MemberKind, PropKind } from "../../sema/hir.ts";

class PropTypesInstructionsAsInstructions extends Instructions {
  constructor(readonly it: Pinned<PropTypesInstructions>) {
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

/** `name in Object.prototype`, which is what `name in object` comes down to if `name` isn't an own property. */
export function isInObjectPrototype(name: Bytes): boolean {
  if (
    isText(name, "__defineGetter__") ||
    isText(name, "__defineSetter__") ||
    isText(name, "__lookupGetter__") ||
    isText(name, "__lookupSetter__") ||
    isText(name, "__proto__") ||
    isText(name, "constructor") ||
    isText(name, "hasOwnProperty") ||
    isText(name, "isPrototypeOf") ||
    isText(name, "propertyIsEnumerable") ||
    isText(name, "toLocaleString") ||
    isText(name, "toString") ||
    isText(name, "valueOf")
  )
    return true;
  return false;
}

function isSuperTypeParameterPropsDeclaration(node: Class): boolean {
  return !node.extendsArgs().isEmpty(TypeNode);
}

/** `startWithCapitalizedLetter`, which returns the opposite of what its name says. `parent` is `node.parent`. */
function startWithCapitalizedLetter(parent: Node): boolean {
  if (parent.kind === NodeKind.VarDecl) {
    const ident = parent.value.pat().asIdent();
    if (!isFirstLetterCapitalized(ident !== null ? ident.bytes() : null)) return true;
  }
  return false;
}

/** `parent`, if it has a `callee` and type arguments. */
function callWithTypeArguments(parent: Node): Call | null {
  const expr = nodeAsExpr(parent);
  if (expr === null) return null;
  const kind = expr.kind();
  if (kind.kind === ExprKindTag.Call) {
    const call = kind.value;
    if (!call.typeArgs().isEmpty(TypeNode)) return call;
  }
  if (kind.kind === ExprKindTag.New) {
    const call = kind.value;
    if (!call.typeArgs().isEmpty(TypeNode)) return call;
  }
  return null;
}

/** True if `callee` is `forwardRef` or `React.forwardRef`. */
function isForwardRef(callee: Expr): boolean {
  return callee.isIdent("forwardRef") || (isMemberCalled(callee, "forwardRef") && callee.object()?.isIdent("React") === true);
}

/** `parent.id.typeAnnotation.typeAnnotation` */
function siblingTypeAnnotation(parent: Node): TypeNode | null {
  if (parent.kind === NodeKind.VarDecl) return parent.value.ty();
  return null;
}

/** `propsUtil.getTypeArguments(annotation) != null`, for anything but a `TSTypeReference`. */
function hasTypeArguments(annotation: TypeNode): boolean {
  const kind = annotation.kind();
  if (kind.kind === TypeKindTag.Typeof || (kind.kind === TypeKindTag.Import && !kind.isTypeof)) {
    const args = getArgsOfTypeKind(kind);
    return !args.isEmpty(TypeNode);
  }
  if (kind.kind === TypeKindTag.Fn) {
    const func = kind.value;
    // It has no `typeArguments`, so its `typeParameters` are used.
    return !func.typeParams().isEmpty(TypeParam);
  }
  return false;
}

/** `text.replace(/^.*\.propTypes\./, "")` */
function withoutPropTypes(text: Bytes): Bytes {
  const jsLineBreak = findJsLineBreak(text);
  const firstLine = jsLineBreak !== null ? (jsLineBreak[0] <= text.length ? cut(text, 0, jsLineBreak[0]) : null) : null;
  const lastIndex = lastIndexOf(firstLine ?? text, PROP_TYPES);
  let bytes: Bytes | null;
  if (lastIndex !== null) {
    const from = lastIndex + PROP_TYPES.length;
    bytes = from <= text.length ? cut(text, from) : null;
  } else {
    bytes = null;
  }
  return bytes ?? text;
}

const PROP_TYPES: Bytes = bytesOf(".propTypes.");

/** A `MemberExpression`'s `node.parent`, limited to the `type`s that `markPropTypesAsDeclared` checks for. */
const enum ParentKind {
  AssignmentExpression,
  MemberExpression,
  Other,
}
type Parent =
  | { readonly kind: ParentKind.AssignmentExpression; readonly value: Expr }
  | { readonly kind: ParentKind.MemberExpression; readonly value: Expr }
  | { readonly kind: ParentKind.Other };

function parentOf(node: Expr): Parent {
  // The parent is a `ChainExpression` or a `JSXExpressionContainer`.
  if (node.isChainRoot() || node.jsxContainerSpan() !== null) return { kind: ParentKind.Other };
  const parent = estreeParent({ kind: NodeKind.Expr, value: node });
  if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    const tag = parent2.tag();
    if (tag === ExprTag.Assign && !parent2.isAssignmentTarget()) {
      // A default is in an `AssignmentPattern`.
      return { kind: ParentKind.AssignmentExpression, value: parent2 };
    }
    if (tag === ExprTag.Dot || tag === ExprTag.Index) return { kind: ParentKind.MemberExpression, value: parent2 };
    return { kind: ParentKind.Other };
  }
  return { kind: ParentKind.Other };
}

/** The `propTypes` argument of `markPropTypesAsDeclared`. */
const enum PropTypesKind {
  /** `null` */
  Null,
  /** The expression itself, not the `ChainExpression` around it. */
  Expr,
  /** A `TSTypeReference`, or the type in a `TSTypeAnnotation`. */
  Type,
  /** `undefined`, or any other node. */
  Other,
}
type PropTypes =
  | { readonly kind: PropTypesKind.Null }
  | { readonly kind: PropTypesKind.Expr; readonly value: Expr }
  | { readonly kind: PropTypesKind.Type; readonly value: TypeNode }
  | { readonly kind: PropTypesKind.Other };

/**
 * For an expression reached from its parent: a node's `value`, `init`, `argument` or `right`,
 * or one of its `arguments`.
 */
function propTypesFromChild(e: Expr | null): PropTypes {
  "use inline";
  if (e === null) return { kind: PropTypesKind.Null };
  if (e !== null && e.isChainRoot()) return { kind: PropTypesKind.Other };
  if (e === null) unreachable();
  return { kind: PropTypesKind.Expr, value: e };
}

/** `node.parent.right || node.parent` */
function propTypesRightOrParent(node: Expr): PropTypes {
  // The parent is a `ChainExpression` or a `JSXExpressionContainer`.
  if (node.isChainRoot() || node.jsxContainerSpan() !== null) return { kind: PropTypesKind.Other };
  // An `AssignmentPattern`'s `right`.
  const parent = estreeParent({ kind: NodeKind.Expr, value: node });
  let default_: Expr | null;
  switch (parent.kind) {
    case NodeKind.Expr: {
      const parent2 = parent.value;
      const kind = parent2.kind();
      if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma) {
        // A `SequenceExpression` has `expressions`.
        return { kind: PropTypesKind.Other };
      }
      if (kind.kind === ExprKindTag.Binary || kind.kind === ExprKindTag.Assign) {
        const right = kind.kind === ExprKindTag.Binary ? kind.right : kind.kind === ExprKindTag.Assign ? kind.value : unreachable();
        return propTypesFromChild(right);
      }
      return { kind: PropTypesKind.Expr, value: parent2 };
    }
    case NodeKind.Stmt: {
      const parent2 = parent.value;
      const kind = parent2.kind();
      if (kind.kind === StmtKindTag.ForIn || kind.kind === StmtKindTag.ForOf) return propTypesFromChild(kind.expr);
      return { kind: PropTypesKind.Other };
    }
    case NodeKind.PatProp:
      default_ = parent.value.default();
      break;
    case NodeKind.PatElem:
      default_ = parent.value.default();
      break;
    case NodeKind.Param:
      default_ = parent.value.default();
      break;
    default:
      default_ = null;
  }
  if (default_ !== null && default_.eq2(node)) return { kind: PropTypesKind.Expr, value: node };
  return { kind: PropTypesKind.Other };
}

/** The state that `propTypesInstructions` closes over. */
class PropTypesInstructions implements Value {
  constructor(
    readonly classExpressions: Inline<Pinned<Vec<Class>>>,
    readonly customValidators: Inline<Pinned<Vec<Bytes>>>,
    readonly imports: Inline<Pinned<ReactTypeImports>>,
    /** `getFlowVersionFromContext(context)`, computed on first use. */
    public flowVersion: [u64, u64, u64] | null | undefined,
    /** Caches whether a node is inside a `ClassBody`. */
    readonly classBodies: Inline<Pinned<AncestorMemo<true>>>,
    /** Caches whether a node is inside a prop types declaration. */
    readonly declarations: Inline<Pinned<AncestorMemo<true>>>,
  ) {}

  isInsideClassBody(this: Pinned<PropTypesInstructions>, node: Node): boolean {
    const classBody = this.classBodies.find(node, (given, parent) => {
      return parent.kind === NodeKind.Member && !parent.value.isSignature() ? true : null;
    });
    return classBody !== null;
  }

  /** `isUsedInPropTypes`, where `n` starts as `node.parent`. */
  isUsedInPropTypes(this: Pinned<PropTypesInstructions>, node: Expr): boolean {
    const node2: Node = { kind: NodeKind.Expr, value: node };
    const declaration = this.declarations.findWith(node2, estreeParent, (given, n) => {
      let isDeclaration: boolean;
      switch (n.kind) {
        case NodeKind.Expr: {
          const e = n.value;
          isDeclaration =
            e.tag() === ExprTag.Assign &&
            !e.isAssignmentTarget() &&
            isSomeAnd(e.left(), left => isPropTypesDeclaration({ kind: NodeKind.Expr, value: left }));
          break;
        }
        case NodeKind.Member:
          isDeclaration = isPropertyDefinition(n.value) && isPropTypesDeclaration(n);
          break;
        case NodeKind.Prop:
        case NodeKind.PatProp:
          isDeclaration = isPropTypesDeclaration(n);
          break;
        default:
          isDeclaration = false;
      }
      return isDeclaration ? true : null;
    });
    return declaration !== null;
  }

  /** The `case "MemberExpression"` of `markPropTypesAsDeclared`. Returns the new `ignorePropsValidation`. */
  declarePropTypesForMemberExpression(
    this: Pinned<PropTypesInstructions>,
    propTypes: Expr,
    declaredPropTypes: Pinned<DeclaredPropTypes>,
    ignorePropsValidation: boolean,
    rootNode: Node | null,
  ): boolean {
    // `null` is `undefined`, or a union's array, which is treated as having no named properties.
    let curDeclaredPropTypes: Pinned<DeclaredPropTypes> | null = declaredPropTypes;
    // Walk the list of properties, until we reach the assignment
    // ie: ClassX.propTypes.a.b.c = ...
    let assignment: Expr;
    for (;;) {
      const parent = parentOf(propTypes);
      if (parent.kind === ParentKind.AssignmentExpression) {
        assignment = parent.value;
        break;
      }
      const cur: Pinned<DeclaredPropTypes> | null = curDeclaredPropTypes;
      curDeclaredPropTypes = null;
      if (cur === null) return true;
      const propName = getPropertyName({ kind: NodeKind.Expr, value: propTypes }) ?? UNDEFINED;
      const mut = cur.getMut(propName);
      if (mut !== null && mut.children.kind === ChildrenKind.Named) {
        curDeclaredPropTypes = mut.children.value;
      } else if (mut !== null) {
        curDeclaredPropTypes = null;
      } else if (mut === null && isInObjectPrototype(propName)) {
        curDeclaredPropTypes = null;
      } else {
        // This will crash at runtime because we haven't seen this key before
        // stop this and do not declare it
        return true;
      }
      // Found a propType used inside of another propType. This is not considered usage,
      // we'll still validate this component.
      const parent2 = parent as Parent;
      if (parent2.kind !== ParentKind.MemberExpression) return ignorePropsValidation || !this.isUsedInPropTypes(propTypes);
      propTypes = parent2.value;
    }
    const object = propTypes.object();
    const right = assignment.right();
    if (object === null) return true;
    if (assignment.left()?.eq2(propTypes) !== true) return true;
    const parentProp = withoutPropTypes(object.text());
    const built = pinned(buildReactDeclarationTypes(right, parentProp, rootNode, this.customValidators.all()));
    const name = getPropertyName({ kind: NodeKind.Expr, value: propTypes });
    const types = pinned(
      new DeclaredPropType(
        built.kind,
        built.children,
        { kind: CowKind.Owned, value: pinned(concat(parentProp, letters("."), name ?? NOTHING)) },
        name !== null ? { kind: CowKind.Borrowed, value: name } : null,
        { kind: NodeKind.Expr, value: assignment },
        right !== null && isRequiredPropType(right),
      ),
    );
    if (curDeclaredPropTypes !== null) curDeclaredPropTypes.insert({ kind: CowKind.Borrowed, value: name ?? UNDEFINED }, types);
    return ignorePropsValidation;
  }

  /**
   * The `switch` of `markPropTypesAsDeclared`. Returns the new `ignorePropsValidation`. Upstream
   * throws a `RangeError` where the recursion never ends, as with `const a = a`.
   */
  declarePropTypes(
    this: Pinned<PropTypesInstructions>,
    node: Node,
    propTypes: PropTypes,
    declaredPropTypes: Pinned<DeclaredPropTypes>,
    ignorePropsValidation: boolean,
    rootNode: Node | null,
  ): boolean {
    const seen = pinned(HashSet.default2<Expr, typeof OfExprExpr>(OfExprExpr));
    for (;;) {
      let e: Expr;
      switch (propTypes.kind) {
        case PropTypesKind.Null:
          return ignorePropsValidation;
        case PropTypesKind.Expr:
          e = propTypes.value;
          break;
        case PropTypesKind.Type: {
          const ty = propTypes.value;
          const old = pinned(declaredPropTypes.moved());
          declaredPropTypes.become(DeclaredPropTypes.default());
          const tsTypeAnnotation = declarePropTypesForTsTypeAnnotation(ty, old, rootNode, this.imports, this.customValidators.all());
          declaredPropTypes.become(tsTypeAnnotation.declaredPropTypes);
          return tsTypeAnnotation.shouldIgnorePropTypes;
        }
        case PropTypesKind.Other:
          return true;
      }
      if (!seen.insert(e)) throw new ThrownRangeError(true);
      const kind2 = e.kind();
      let propTypes3: PropTypes;
      switch (kind2.kind) {
        case ExprKindTag.Object: {
          const properties = kind2.value;
          for (const propNode of properties.each(Prop)) {
            // A `SpreadElement` has no `value`.
            const isSpread = propNode.kind() === PropKind.Spread;
            const value = propNode.value();
            if (!(value !== null && !isSpread)) {
              ignorePropsValidation = true;
              continue;
            }
            const key = getKeyValue({ kind: NodeKind.Prop, value: propNode });
            const built = pinned(
              buildReactDeclarationTypes(
                value,
                keyInFullName(propNode, key !== null ? cowDeref_U8s(key) : null),
                rootNode,
                this.customValidators.all(),
              ),
            );
            let fullName: Cow<Bytes, Pinned<Buf>> | null;
            if (key !== null) {
              const cow: Cow<Bytes, Pinned<Buf>> = key.kind === CowKind.Borrowed
                ? { kind: CowKind.Borrowed, value: key.value }
                : { kind: CowKind.Owned, value: pinned(Buf.of(key.value.bytes())) };
              fullName = cow;
            } else {
              fullName = null;
            }
            let name: Cow<Bytes, Pinned<Buf>> | null;
            if (key !== null) {
              const cow: Cow<Bytes, Pinned<Buf>> = key.kind === CowKind.Borrowed
                ? { kind: CowKind.Borrowed, value: key.value }
                : { kind: CowKind.Owned, value: pinned(Buf.of(key.value.bytes())) };
              name = cow;
            } else {
              name = null;
            }
            const types = pinned(
              new DeclaredPropType(
                built.kind,
                built.children,
                fullName,
                name,
                { kind: NodeKind.Prop, value: propNode },
                isRequiredPropType(value),
              ),
            );
            declaredPropTypes.insert(key ?? { kind: CowKind.Borrowed, value: UNDEFINED }, types);
          }
          return ignorePropsValidation;
        }
        case ExprKindTag.Dot:
        case ExprKindTag.Index:
          return this.declarePropTypesForMemberExpression(e, declaredPropTypes, ignorePropsValidation, rootNode);
        case ExprKindTag.Ident: {
          const name = kind2.value;
          const firstMatchingVariable = getVariableFromContext(node, name);
          if (firstMatchingVariable === null) return true;
          // A `catch` parameter's `node` is the `CatchClause`.
          const semanticDeclaration = getLatestVariableDefinition(firstMatchingVariable);
          const defInScope =
            semanticDeclaration !== null && declarationKind_586(semanticDeclaration) === DeclarationKind.Variable
              ? semanticDeclaration
              : null;
          const node2 = defInScope !== null ? declarationNode(defInScope) : null;
          if (node2 !== null && node2.kind === NodeKind.VarDecl) propTypes3 = propTypesFromChild(node2.value.init());
          else propTypes3 = { kind: PropTypesKind.Other };
          break;
        }
        case ExprKindTag.Call: {
          const call = kind2.value;
          const argument = call.args().first(Expr);
          if (argument !== null && isPropWrapperFunction(e.file, call.callee().text())) propTypes3 = propTypesFromChild(argument);
          else return ignorePropsValidation;
          break;
        }
        default:
          return true;
      }
      propTypes = propTypes3;
    }
  }

  /**
   * `markPropTypesAsDeclared`. A `RangeError` aborts it like it aborts upstream's, whose
   * `MemberExpression` listener catches the error.
   */
  markPropTypesAsDeclared(
    this: Pinned<PropTypesInstructions>,
    components: Pinned<Components>,
    node: Node,
    propTypes: PropTypes,
    rootNode: Node | null,
  ): void {
    // The component that upstream's loop finds. Without one, the declarations are dropped.
    const id = components.set(node);
    if (id === null) return;
    const component = components.componentMut(id);
    const known = component.declaredPropTypes;
    component.declaredPropTypes = null;
    const ignorePropsValidation = component.ignorePropsValidation;
    const isKnown = known !== null;
    const declaredPropTypes = known ?? pinned(DeclaredPropTypes.default());
    const declared = caught(
      () => this.declarePropTypes(node, propTypes, declaredPropTypes, ignorePropsValidation, rootNode),
      ThrownRangeError,
    );
    const componentsComponent = components.componentMut(id);
    if (!(declared instanceof ThrownRangeError)) {
      componentsComponent.declaredPropTypes = declaredPropTypes;
      componentsComponent.ignorePropsValidation = declared;
      return;
    }
    // Whatever was declared before the error stays in the component's existing object.
    componentsComponent.declaredPropTypes = isKnown ? declaredPropTypes : null;
  }

  markAnnotatedFunctionArgumentsAsDeclared(
    this: Pinned<PropTypesInstructions>,
    components: Pinned<Components>,
    func: Func,
    rootNode: Node | null,
  ): void {
    const node: Node = { kind: NodeKind.Func, value: func };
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
    if (found === null) return;
    const parent = estreeParent(node);
    const call = callWithTypeArguments(parent);
    if (call !== null && isForwardRef(call.callee())) {
      const obj = declarePropTypesForTsTypeAnnotation(
        call.typeArgs().get(1, TypeNode),
        DeclaredPropTypes.default(),
        rootNode,
        this.imports,
        this.customValidators.all(),
      );
      const id = components.set(node);
      if (id !== null) {
        const component = components.componentMut(id);
        component.declaredPropTypes = obj.declaredPropTypes;
        component.ignorePropsValidation = obj.shouldIgnorePropTypes;
      }
      return;
    }
    const siblingAnnotation: TypeNode | null = siblingTypeAnnotation(parent);
    const isNodeAnnotated = isAnnotatedFunctionPropsDeclaration(func);
    if (!isNodeAnnotated && siblingAnnotation === null) return;
    if (func.isArrow() && this.isInsideClassBody(node)) return;
    // Should ignore function that not return JSXElement
    if (!components.isReturningJsxOrNull(node, Branches.Any) || startWithCapitalizedLetter(parent)) return;
    const annotation = isNodeAnnotated
      ? found.ty()
      : siblingAnnotation !== null &&
          (siblingAnnotation.tag() === TypeTag.Ref || hasTypeArguments(siblingAnnotation)) &&
          isValidReactGenericTypeAnnotation(siblingAnnotation, this.imports)
        ? siblingAnnotation
        : null;
    if (annotation !== null) {
      const propTypes: PropTypes = { kind: PropTypesKind.Type, value: annotation };
      this.markPropTypesAsDeclared(components, node, propTypes, rootNode);
    }
  }

  resolveSuperParameterPropsType(this: Pinned<PropTypesInstructions>, node: Class): PropTypes {
    const parameters = node.extendsArgs();
    if (this.flowVersion === undefined) this.flowVersion = getFlowVersionFromContext(node.file);
    const flowVersion = defined(this.flowVersion);
    let propsParameterPosition: usize;
    if (flowVersion !== null) {
      // Flow <=0.52 had 3 required TypedParameters of which the second one is the Props.
      // Flow >=0.53 has 2 optional TypedParameters of which the first one is the Props.
      const [x, flowVersionX, x2] = flowVersion;
      propsParameterPosition = bitOf((orderOf(x, 0n) || orderOf(flowVersionX, 53n) || orderOf(x2, 0n)) < 0);
    } else {
      // In case there is no flow version defined, we can safely assume that when there are
      // 3 Props we are dealing with version <= 0.52
      propsParameterPosition = bitOf(parameters.getLen(TypeNode) > 2);
    }
    const annotation = parameters.get(propsParameterPosition, TypeNode);
    if (annotation !== null && annotation.tag() === TypeTag.Ref) return { kind: PropTypesKind.Type, value: annotation };
    return { kind: PropTypesKind.Other };
  }

  /** `ClassDeclaration(node)`, and `Program:exit`'s handling of a `ClassExpression`. */
  class(this: Pinned<PropTypesInstructions>, components: Pinned<Components>, class_: Class): void {
    "use inline";
    const node: Node = { kind: NodeKind.Class, value: class_ };
    const propTypes = this.resolveSuperParameterPropsType(class_);
    this.markPropTypesAsDeclared(components, node, propTypes, node);
  }

  /** `"ClassProperty, PropertyDefinition"(node)` */
  propertyDefinition(this: Pinned<PropTypesInstructions>, components: Pinned<Components>, member: Member): void {
    const node: Node = { kind: NodeKind.Member, value: member };
    // `isAnnotatedClassPropsDeclaration`
    const annotation = member.ty();
    let typeNode: TypeNode | null;
    if (annotation !== null) {
      const result = member.span();
      typeNode = isProps(member.file, result.start) ? annotation : null;
    } else {
      typeNode = null;
    }
    let propTypes: PropTypes;
    if (typeNode !== null) propTypes = { kind: PropTypesKind.Type, value: typeNode };
    else if (typeNode === null && isPropTypesDeclaration(node)) propTypes = propTypesFromChild(member.init());
    else return;
    this.markPropTypesAsDeclared(components, node, propTypes, node);
  }

  methodDefinition(this: Pinned<PropTypesInstructions>, components: Pinned<Components>, member: Member): void {
    const node: Node = { kind: NodeKind.Member, value: member };
    if (!member.isStatic() || member.kind() !== MemberKind.Getter || !isPropTypesDeclaration(node)) return;
    const func = member.func();
    const body = func !== null ? func.bodyStatements() : null;
    const all: Lasting<List<Stmt>[]> = body !== null ? [body] : [];
    const vec = pinned(new Vec<Stmt>());
    for (const part of all) {
      for (const stmt of part.each(Stmt)) vec.push(stmt);
    }
    const stmts = vec.all();
    let returned: Expr | null | undefined = undefined;
    for (let i = stmts.length - 1; i >= 0; i--) {
      const kind = stmts[i].kind();
      const expr = kind.kind === StmtKindTag.Return ? kind.value : undefined;
      if (expr !== undefined) {
        returned = expr;
        break;
      }
    }
    if (returned !== undefined) {
      const propTypes = propTypesFromChild(returned);
      this.markPropTypesAsDeclared(components, node, propTypes, node);
    }
  }

  objectExpression(this: Pinned<PropTypesInstructions>, components: Pinned<Components>, node: Node, properties: List<Prop>): void {
    // Search for the proptypes declaration
    for (const property of properties.each(Prop)) {
      if (isPropTypesDeclaration({ kind: NodeKind.Prop, value: property })) {
        const propTypes = propTypesFromChild(property.value());
        this.markPropTypesAsDeclared(components, node, propTypes, node);
      }
    }
  }

  memberExpression(this: Pinned<PropTypesInstructions>, components: Pinned<Components>, e: Expr): void {
    const component = components.getRelatedComponent(e);
    if (component === null) return;
    const componentNode = components.component(component).node;
    const propTypes = propTypesRightOrParent(e);
    this.markPropTypesAsDeclared(components, componentNode, propTypes, { kind: NodeKind.Expr, value: e });
  }

  nodes(this: Pinned<PropTypesInstructions>, file: File, add: (a: Node, b: Visit) => void): void {
    // A `PrivateIdentifier`'s `name` has no `#`.
    const mentionsPropTypes = PROP_TYPES_OR_PROP_TYPES_BITS.some(x => mentionsBit(file, x));
    const mentionsProps = PROPS_OR_PROPS_BITS.some(x => mentionsBit(file, x));
    const end = file.hir.classes.length;
    for (let i = 0; i < end; i++) {
      const class_ = Class.fromRaw(file, i >>> 0);
      if (!class_.isInTree()) continue;
      if (isSuperTypeParameterPropsDeclaration(class_)) {
        const node: Node = { kind: NodeKind.Class, value: class_ };
        add(node, Visit.Enter);
      }
      for (const member of class_.members().each(Member)) {
        const node: Node = { kind: NodeKind.Member, value: member };
        if ((mentionsProps && member.ty() !== null) || (mentionsPropTypes && isPropTypesDeclaration(node))) add(node, Visit.Enter);
      }
    }
    if (mentionsPropTypes) {
      for (const item of file.exprsOf(ExprTag.Object)) {
        const e = groupedExpr(file, item);
        const kind = e.kind();
        if (kind.kind === ExprKindTag.Object) {
          const properties = kind.value;
          if (
            properties.some(Prop, property => isPropTypesDeclaration({ kind: NodeKind.Prop, value: property })) &&
            !e.isAssignmentTarget()
          ) {
            const node: Node = { kind: NodeKind.Expr, value: e };
            add(node, Visit.Enter);
          }
        }
      }
      const exprsOf = file.exprsOf(ExprTag.Dot);
      const fileExprsOf = file.exprsOf(ExprTag.Index);
      const list = mappedList<u32, Expr>(exprsOf, item => groupedExpr(file, item));
      const fileExprsOfMappedList = mappedList<u32, Expr>(fileExprsOf, item => groupedExpr(file, item));
      const exprs: Lasting<Lasting<Expr[]>[]> = [list.all(), fileExprsOfMappedList.all()];
      for (const part of exprs) {
        for (const node of part) {
          const node2: Node = { kind: NodeKind.Expr, value: node };
          if (isPropTypesDeclaration(node2)) add(node2, Visit.Enter);
        }
      }
    }
    const fileEnd = file.hir.fns.length;
    for (let i = 0; i < fileEnd; i++) {
      const func = Func.fromRaw(file, i >>> 0);
      if (!func.isInTree()) continue;
      // A class method's function has a `MethodDefinition` as its parent.
      if (!isFunctionWithBody(func) || func.owner().kind === NodeKind.Member) continue;
      const node: Node = { kind: NodeKind.Func, value: func };
      const thisParam = func.thisParam();
      const all: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
      const iterator = func.params().intoIter();
      const funcThisParam = func.thisParam();
      const params: Lasting<Param[]> = funcThisParam !== null ? [funcThisParam] : [];
      const funcIterator: Pinned<Iter<Param>> = func.params().intoIter();
      let found: Param | null = null;
      outer2: {
        for (const param of params) {
          found = param;
          break outer2;
        }
        for (let next: Param | null = funcIterator.next(Param); next !== null; next = funcIterator.next(Param)) {
          found = next;
          break outer2;
        }
      }
      if (found !== null) {
        const parent = estreeParent(node);
        if (found.ty() !== null || siblingTypeAnnotation(parent) !== null || callWithTypeArguments(parent) !== null) add(node, Visit.Enter);
      }
    }
    if (mentionsBit(file, REACT_BIT)) {
      for (const item of file.stmtsOf(StmtTag.Import)) {
        const statement = Stmt.fromRaw(file, item);
        const node: Node = { kind: NodeKind.Stmt, value: statement };
        add(node, Visit.Enter);
      }
    }
  }

  enter(this: Pinned<PropTypesInstructions>, node: Node, components: Pinned<Components>): void {
    switch (node.kind) {
      case NodeKind.Class: {
        const class_ = node.value;
        if (class_.owner().kind === NodeKind.Expr) {
          // TypeParameterDeclaration need to be added to typeScope in order to handle
          // ClassExpressions: processing them is postponed until when the program exists.
          this.classExpressions.push(class_);
          return;
        }
        const nodeClass = node.value;
        this.class(components, nodeClass);
        return;
      }
      case NodeKind.Member: {
        const member = node.value;
        if (isPropertyDefinition(member)) {
          this.propertyDefinition(components, member);
          return;
        }
        const nodeMember = node.value;
        this.methodDefinition(components, nodeMember);
        return;
      }
      case NodeKind.Func: {
        const func = node.value;
        // The listeners for the other two kinds are called with only the node, without a `rootNode`.
        const kind = func.kind();
        const rootNode: Node | null = !(kind === FnKind.Decl || kind === FnKind.Arrow) ? node : null;
        this.markAnnotatedFunctionArgumentsAsDeclared(components, func, rootNode);
        return;
      }
      case NodeKind.Stmt: {
        const statement = node.value;
        const kind = statement.kind();
        if (kind.kind === StmtKindTag.Import) {
          const import_ = kind.value;
          this.imports.add(import_);
          return;
        }
        return;
      }
      case NodeKind.Expr: {
        const e = node.value;
        const kind = e.kind();
        if (kind.kind === ExprKindTag.Object) {
          const properties = kind.value;
          this.objectExpression(components, node, properties);
          return;
        }
        this.memberExpression(components, e);
        return;
      }
      default:
        return;
    }
  }

  programExit(this: Pinned<PropTypesInstructions>, components: Pinned<Components>): void {
    for (const class_ of this.classExpressions.taken().all()) this.class(components, class_);
  }
}

/** `propTypesInstructions`. `customValidators` is `context.options[0].customValidators`. */
export function declared(customValidators: Lasting<Bytes[]>): Instructions {
  return new PropTypesInstructionsAsInstructions(
    new PropTypesInstructions(
      /* classExpressions */ new Vec<Class>(),
      vecOf(customValidators.map(x => kept(x))),
      ReactTypeImports.default(),
      /* flowVersion */ undefined,
      /* classBodies */ AncestorMemo.default(),
      /* declarations */ AncestorMemo.default(),
    ),
  );
}
