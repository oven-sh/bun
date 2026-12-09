"use on demand";
"use among threads";
import { Buf, concat } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, endsWithText, isSame, isText } from "../../../rust/bytes.ts";
import { Ref, caught } from "../../../rust/core.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { letters } from "dough";
import { OfBytes4 } from "../../common/manuals.ts";
import { type FnBody, FnBodyKind, type Func, type Import, ImportSpec, KeyKindTag, Member, Prop, getValueOfFnBody } from "../ast/decl.ts";
import { type Call, Expr, ExprKindTag } from "../ast/expr.ts";
import { type List, body, slice } from "../ast/index.ts";
import { type Ident, type Name, OfNameName } from "../ast/name.ts";
import { Stmt, StmtKindTag, StmtTag, VarDecl } from "../ast/stmt.ts";
import { type EntityName, TypeKindTag, TypeNode } from "../ast/ty.ts";
import { type Node, NodeKind } from "../ast/walk.ts";
import { ThrownRangeError } from "./records.ts";
import { findReturnStatement, getKeyValue, getPropertyName, nameOfKey } from "./util-ast.ts";
import { ChildrenKind, DeclaredPropType, DeclaredPropTypes, PropTypeKind, childrenDefault } from "./util-components-list.ts";
import { isRequiredPropType } from "./util-props.ts";
import type { File } from "../runner.ts";
import {
  type Declaration,
  DeclarationTag,
  type SemanticSymbol,
  declarationNode,
  newDeclaration,
  nodeScope,
  topLevelScope,
  variables,
} from "../semantic/index.ts";
import { IdSet } from "../types/id-set.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { init, isSafeToRecurse } from "../../model/core/util.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import type { Decl } from "../../sema/bind/index.ts";
import { ExprTag, FLAGS_OPTIONAL, FnKind, MemberKind, PropKind } from "../../sema/hir.ts";

/** The name of the property that `object[undefined] = ..` creates. */
export const UNDEFINED: Bytes = bytesOf("undefined");

const ANY_KEY: Bytes = bytesOf("__ANY_KEY__");

/** `genericTypeParamIndexWherePropsArePresent[name]`. Its keys are `allowedGenericTypes`. */
function genericTypeParamIndexWherePropsArePresent(name: Bytes): usize | null {
  if (isText(name, "ForwardRefRenderFunction") || isText(name, "forwardRef")) return 1;
  if (
    isText(name, "ComponentProps") ||
    isText(name, "ComponentPropsWithRef") ||
    isText(name, "ComponentPropsWithoutRef") ||
    isText(name, "VoidFunctionComponent") ||
    isText(name, "VFC") ||
    isText(name, "PropsWithChildren") ||
    isText(name, "SFC") ||
    isText(name, "StatelessComponent") ||
    isText(name, "FunctionComponent") ||
    isText(name, "FC")
  )
    return 0;
  return null;
}

/**
 * `genericReactTypesImport` and `localToImportedMap`: the local names for the `react` module and
 * its generic types, from the imports that the walk has reached so far.
 */
export class ReactTypeImports implements Value {
  constructor(
    /** Keyed by local name. `Some` is the name that `react` exports. */
    readonly locals: Inline<Pinned<HashMap<Bytes, Bytes | null, typeof OfBytes4>>>,
  ) {}

  static default(): ReactTypeImports {
    return new ReactTypeImports(HashMap.default2(OfBytes4));
  }

  /** `ImportDeclaration(node)` */
  add(this: Pinned<ReactTypeImports>, import_: Import): void {
    if (!import_.spec().is("react")) return;
    const ident = import_.default();
    const all: Lasting<Ident[]> = ident !== null ? [ident] : [];
    const namespace = import_.namespace();
    const idents: Lasting<Ident[]> = namespace !== null ? [namespace] : [];
    for (const local of all) {
      this.locals.findOrInsert(local.bytes(), null);
    }
    for (const local of idents) {
      this.locals.findOrInsert(local.bytes(), null);
    }
    for (const specifier of import_.named().each(ImportSpec)) {
      const imported = specifier.imported();
      const isAllowed = genericTypeParamIndexWherePropsArePresent(imported.bytes()) !== null;
      if (isAllowed && !imported.isString()) {
        const local = specifier.local().bytes();
        this.locals.insert_2(local, imported.bytes());
      }
    }
  }

  /** `genericReactTypesImport.has(local)` */
  has(this: Pinned<ReactTypeImports>, local: Bytes): boolean {
    return this.locals.has(local);
  }

  /** `localToImportedMap[local]` */
  imported(this: Pinned<ReactTypeImports>, local: Bytes): Bytes | null {
    return this.locals.get(local);
  }
}

/**
 * `key`, which is `getKeyValue(context, property)`, as `[.., key].join(".")` prints it:
 * `undefined` and `null` become empty strings.
 */
export function keyInFullName(property: Prop, key: Bytes | null): Bytes {
  const propertyKey = property.key();
  const keyKind = propertyKey !== null ? propertyKey.kind : null;
  const isNull = keyKind !== null && keyKind.kind === KeyKindTag.Computed && keyKind.value.tag() === ExprTag.Null;
  return key !== null && !isNull ? key : NOTHING;
}

/** The state that `buildReactDeclarationTypes` closes over. */
class ReactDeclarationTypes implements Value {
  constructor(
    readonly rootNode: Node | null,
    readonly customValidators: Lasting<Bytes[]>,
    /** The values that are being built right now, further up the stack. */
    readonly inProgress: Inline<Pinned<IdSet<Expr>>>,
    /**
     * Set when `build` reaches one of those values again, where upstream recurses until its stack
     * overflows, or when the stack is nearly full here. Nothing more is built after that.
     */
    public hasGivenUp: boolean,
  ) {}

  hasCustomValidator(this: Pinned<ReactDeclarationTypes>, validator: Name): boolean {
    "use inline";
    return this.customValidators.some(x => {
      return isSame(validator.bytes(), x);
    });
  }

  /**
   * `resolveValueForIdentifierNode`, whose callback is `*node = new_value`. Returns true if the
   * callback is called.
   */
  resolveValueForIdentifierNode(this: Pinned<ReactDeclarationTypes>, node: Ref<Expr | null>): boolean {
    const expr = node.value;
    const rootNode = this.rootNode;
    const name = expr !== null ? expr.asIdent() : null;
    if (!(rootNode !== null && name !== null)) return false;
    const identVariable = nodeScope(rootNode).variableScope().getName(name);
    // `arguments` has no definition.
    if (identVariable === null) return false;
    const file = identVariable.file;
    const variable = identVariable.variable();
    const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
    const identVariableFile = identVariable.file;
    const identVariableVariable = identVariable.variable();
    const decls: Lasting<Decl[]> = identVariableVariable !== null ? variables(identVariableFile).declarationsOf(identVariableVariable) : [];
    let declaration: Declaration | null = null;
    for (let i = decls.length - 1; i >= 0; i--) {
      declaration = newDeclaration(identVariableFile, decls[i]);
      break;
    }
    if (declaration === null) return false;
    const definitionNode = declarationNode(declaration);
    const expr2: Expr | null = definitionNode !== null && definitionNode.kind === NodeKind.VarDecl ? definitionNode.value.init() : null;
    node.value = expr2;
    return true;
  }

  build(this: Pinned<ReactDeclarationTypes>, value: Expr | null, parentName: Bytes): DeclaredPropType {
    const isNew = value === null || this.inProgress.insert(value);
    const more = !isNew || !isSafeToRecurse(init());
    this.hasGivenUp ||= more;
    if (this.hasGivenUp) return DeclaredPropType.default();
    const built = pinned(this.buildDeclarationTypes(value, parentName));
    if (value !== null) this.inProgress.remove(value);
    return built.moved();
  }

  /** `buildReactDeclarationTypes` */
  buildDeclarationTypes(this: Pinned<ReactDeclarationTypes>, value: Expr | null, parentName: Bytes): DeclaredPropType {
    const expr2 = value !== null && !value.isChainRoot() ? value : null;
    const expr3 = expr2 !== null ? expr2.callee() : null;
    const expr4 = expr3 !== null && !expr3.isChainRoot() ? expr3 : null;
    const expr5 = expr4 !== null ? expr4.object() : null;
    const objectOfCallee = expr5 !== null ? expr5.asIdent() : null;
    if (objectOfCallee !== null && this.hasCustomValidator(objectOfCallee)) return DeclaredPropType.default();
    const ref = new Ref<Expr | null>(value);
    const identNodeResolved = this.resolveValueForIdentifierNode(ref);
    value = ref.value;
    if (value !== null && isRequiredPropType(value)) value = value.object();
    if (!identNodeResolved) {
      const ref = new Ref<Expr | null>(value);
      this.resolveValueForIdentifierNode(ref);
      value = ref.value;
    }
    const expr7 = value !== null && !value.isChainRoot() ? value : null;
    const call = expr7 !== null ? expr7.asCall() : null;
    if (call === null) return DeclaredPropType.default();
    const callee = call.callee();
    const propertyName = getPropertyName({ kind: NodeKind.Expr, value: callee });
    const callName = propertyName !== null && !callee.isChainRoot() ? propertyName : null;
    const argument = call.args().first(Expr);
    if (!(callName !== null && argument !== null)) return DeclaredPropType.default();
    if (isText(callName, "shape") || isText(callName, "exact")) {
      const argumentKind = argument.kind();
      if (argumentKind.kind !== ExprKindTag.Object) return DeclaredPropType.default();
      const properties = argumentKind.value;
      const children = pinned(DeclaredPropTypes.default());
      for (const propNode of properties.each(Prop)) {
        // A spread has no `value`.
        const isSpread = propNode.kind() === PropKind.Spread;
        const childValue = propNode.value();
        if (!(childValue !== null && !isSpread)) continue;
        const childKey = getKeyValue({ kind: NodeKind.Prop, value: propNode });
        const joinedKey = keyInFullName(propNode, childKey !== null ? cowDeref_U8s(childKey) : null);
        const fullName = pinned(concat(parentName, letters("."), joinedKey));
        const built = pinned(this.build(childValue, fullName.bytes()));
        const cow: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Owned, value: fullName };
        let name: Cow<Bytes, Pinned<Buf>> | null;
        if (childKey !== null) {
          const cow: Cow<Bytes, Pinned<Buf>> = childKey.kind === CowKind.Borrowed
            ? { kind: CowKind.Borrowed, value: childKey.value }
            : { kind: CowKind.Owned, value: pinned(Buf.of(childKey.value.bytes())) };
          name = cow;
        } else {
          name = null;
        }
        const types = pinned(
          new DeclaredPropType(
            built.kind,
            built.children,
            /* fullName */ cow,
            name,
            { kind: NodeKind.Prop, value: propNode },
            built.isRequired,
          ),
        );
        children.insert(childKey ?? { kind: CowKind.Borrowed, value: UNDEFINED }, types);
      }
      const kind = isText(callName, "shape") ? PropTypeKind.Shape : PropTypeKind.Exact;
      return new DeclaredPropType(
        kind,
        { kind: ChildrenKind.Named, value: children },
        /* fullName */ null,
        /* name */ null,
        /* node */ null,
        /* isRequired */ null,
      );
    }
    if (isText(callName, "arrayOf") || isText(callName, "objectOf")) {
      const fullName = pinned(concat(parentName, letters(".*")));
      const built = pinned(this.build(argument, fullName.bytes()));
      const child = pinned(
        new DeclaredPropType(
          built.kind,
          built.children,
          { kind: CowKind.Owned, value: fullName },
          /* name */ { kind: CowKind.Borrowed, value: ANY_KEY },
          { kind: NodeKind.Expr, value: argument },
          built.isRequired,
        ),
      );
      const children = pinned(DeclaredPropTypes.default());
      children.insert({ kind: CowKind.Borrowed, value: ANY_KEY }, child);
      return new DeclaredPropType(
        PropTypeKind.Object,
        { kind: ChildrenKind.Named, value: children },
        /* fullName */ null,
        /* name */ null,
        /* node */ null,
        /* isRequired */ null,
      );
    }
    if (isText(callName, "oneOfType")) {
      const kind = argument.kind();
      if (kind.kind === ExprKindTag.Array) {
        const elements = kind.value;
        if (!elements.isEmpty(Expr)) {
          const all = pinned(new Records<DeclaredPropType>());
          for (const element of elements.each(Expr)) all.push(this.build(element, parentName));
          return new DeclaredPropType(
            PropTypeKind.Union,
            { kind: ChildrenKind.Union, value: all },
            /* fullName */ null,
            /* name */ null,
            /* node */ null,
            /* isRequired */ null,
          );
        }
      }
      return DeclaredPropType.default();
    }
    return DeclaredPropType.default();
  }
}

/**
 * `buildReactDeclarationTypes`. Pass an empty `parentName` for `undefined` or `null`. The
 * `FunctionDeclaration` and `ArrowFunctionExpression` listeners have no `rootNode`.
 */
export function buildReactDeclarationTypes(
  value: Expr | null,
  parentName: Bytes,
  rootNode: Node | null,
  customValidators: Lasting<Bytes[]>,
): DeclaredPropType {
  const types = pinned(new ReactDeclarationTypes(rootNode, customValidators, /* inProgress */ IdSet.new(), /* hasGivenUp */ false));
  const built = pinned(types.build(value, parentName));
  if (types.hasGivenUp) throw new ThrownRangeError(true);
  return built.moved();
}

export function isValidReactGenericTypeAnnotation(annotation: TypeNode, imports: Pinned<ReactTypeImports>): boolean {
  const kind = annotation.kind();
  if (kind.kind !== TypeKindTag.Ref) return true;
  const typeName = kind.name;
  const name = typeName.first();
  const right = typeName.last();
  const len = typeName.len();
  if (name !== null && len === 1) return imports.has(name.bytes());
  if (name !== null && right !== null && len === 2)
    return imports.has(name.bytes()) && genericTypeParamIndexWherePropsArePresent(right.bytes()) !== null;
  // The `left` of `A.B.C` is a `TSQualifiedName`, which has no `name`.
  return false;
}

/** `tsInterfaceBody.key[accessor]`: an identifier's `name`, a number's `raw`, or any other literal's `value`. */
function keyOfSignature(tsInterfaceBody: Member): Cow<Bytes, Pinned<Buf>> | null {
  const file = tsInterfaceBody.file;
  const key = tsInterfaceBody.key();
  const keyKind = key !== null ? key.kind : null;
  let number: Bytes | null;
  if (keyKind !== null && (keyKind.kind === KeyKindTag.Number || keyKind.kind === KeyKindTag.ComputedNumber)) {
    number = key !== null ? slice(file, key.innerSpan(file)) : null;
  } else {
    if (keyKind !== null && keyKind.kind === KeyKindTag.Computed && keyKind.value.tag() === ExprTag.Number) {
      number = keyKind.value.text();
    } else {
      if (keyKind !== null && keyKind.kind === KeyKindTag.Private) {
        const bytes = key !== null ? nameOfKey(key) : null;
        return bytes !== null ? { kind: CowKind.Borrowed, value: bytes } : null;
      }
      number = null;
    }
  }
  // A `bigint` isn't a number.
  if (number !== null && !endsWithText(number, "n")) return { kind: CowKind.Borrowed, value: number };
  return getKeyValue({ kind: NodeKind.Member, value: tsInterfaceBody });
}

/**
 * The `VariableDeclaration`s in `sourceCode.ast.body` with a declarator whose `id.name` is `name`.
 * `null` is `undefined`, which is a pattern's `name`.
 */
function variableDeclarations(file: File, name: Name | null): Vec<Stmt> {
  if (name === null) {
    const all = pinned(new Vec<Stmt>(64));
    for (const it of body(file).each(Stmt)) {
      const kind = it.kind();
      if (!(
        kind.kind === StmtKindTag.Var &&
        it.parent().kind === NodeKind.File &&
        !it.isExported() &&
        kind.value.some(VarDecl, declaration => declaration.pat().asIdent() === null)
      ))
        continue;
      all.push(it);
    }
    return all.moved();
  }
  // That scope has the top-level declarations, plus the `var`s hoisted out of nested blocks.
  const variable = topLevelScope(file).getName(name);
  const found = pinned(new Vec<Stmt>(64));
  const all: Lasting<SemanticSymbol[]> = variable !== null ? [variable] : [];
  for (const part of all) {
    const file = part.file;
    const variable = part.variable();
    const decls: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
    for (const decl of decls) {
      const definition = newDeclaration(file, decl);
      const definitionNode = declarationNode(definition);
      if (definitionNode !== null && definitionNode.kind === NodeKind.VarDecl) {
        const dec = definitionNode.value;
        const ident = dec.pat().asIdent();
        if (ident !== null && ident.eq2(name)) {
          const parent = dec.parent();
          if (parent.kind === NodeKind.Stmt) {
            const statement = parent.value;
            if (statement.tag() === StmtTag.Var) {
              if (
                statement.parent().kind === NodeKind.File &&
                !statement.isExported() &&
                !(found.length > 0 && found.room[found.length - 1].eq(statement))
              )
                found.push(statement);
            }
          }
        }
      }
    }
  }
  return found.moved();
}

/** `class DeclarePropTypesForTSTypeAnnotation` */
class DeclarePropTypesForTsTypeAnnotation implements Value {
  constructor(
    readonly declaredPropTypes: Inline<Pinned<DeclaredPropTypes>>,
    readonly foundDeclaredPropertiesList: Inline<Pinned<Vec<Member>>>,
    readonly referenceNameMap: Inline<Pinned<HashSet<Name, typeof OfNameName>>>,
    public shouldIgnorePropTypes: boolean,
    public shouldSpecifyOptionalChildrenProps: boolean,
    public shouldSpecifyClassNameProp: boolean,
    readonly rootNode: Node | null,
    readonly imports: Pinned<ReactTypeImports>,
    readonly customValidators: Lasting<Bytes[]>,
  ) {}

  /**
   * `visitTSNode`. A `TSTypeAnnotation` isn't a node here. Neither is a
   * `TSTypeParameterInstantiation`, which `visitTypeArguments` handles.
   */
  visitTsNode(this: Pinned<DeclarePropTypesForTsTypeAnnotation>, node: TypeNode | null): void {
    if (node === null) return;
    if (!isSafeToRecurse(init())) {
      this.shouldIgnorePropTypes = true;
      return;
    }
    const kind = node.kind();
    switch (kind.kind) {
      case TypeKindTag.Ref:
        this.searchDeclarationByName(node, kind.name, kind.args);
        return;
      case TypeKindTag.Object: {
        const members = kind.value;
        for (const member of members.each(Member)) this.foundDeclaredPropertiesList.push(member);
        return;
      }
      case TypeKindTag.Intersection: {
        const types = kind.value;
        this.convertIntersectionTypeToPropTypes(types);
        return;
      }
      default:
        this.shouldIgnorePropTypes = true;
        return;
    }
  }

  /**
   * `this.visitTSNode(propsUtil.getTypeArguments(call))`, or `this.shouldIgnorePropTypes = true`
   * if there are no type arguments. Returns true if there are.
   */
  visitTypeArguments(this: Pinned<DeclarePropTypesForTsTypeAnnotation>, call: Call): boolean {
    const params = call.typeArgs();
    for (const param of params.each(TypeNode)) this.visitTsNode(param);
    const more = params.isEmpty(TypeNode);
    this.shouldIgnorePropTypes ||= more;
    return !params.isEmpty(TypeNode);
  }

  /** `searchDeclarationByName`, for a `TSTypeReference` or a `TSInterfaceHeritage`. */
  searchDeclarationByName(
    this: Pinned<DeclarePropTypesForTsTypeAnnotation>,
    node: TypeNode,
    name: EntityName,
    nodeTypeArguments: List<TypeNode>,
  ): void {
    const parent = node.parent();
    const isTsInterfaceHeritage = parent.kind === NodeKind.Stmt && parent.value.tag() === StmtTag.Interface;
    if (!isTsInterfaceHeritage) {
      const leftMostName = name.first();
      const rightMostName = name.last();
      if (
        leftMostName !== null &&
        rightMostName !== null &&
        this.imports.has(leftMostName.bytes()) &&
        !nodeTypeArguments.isEmpty(TypeNode)
      ) {
        const leftMostName2 = leftMostName.name;
        const rightMostName2 = rightMostName.name;
        this.shouldSpecifyOptionalChildrenProps = true;
        if (leftMostName2.is("React") && rightMostName2.isAny(["HTMLAttributes", "HTMLElement", "HTMLProps"]))
          this.shouldSpecifyClassNameProp = true;
        const genericType = !leftMostName2.eq2(rightMostName2) ? rightMostName2.bytes() : this.imports.imported(rightMostName2.bytes());
        const idx: usize | null = genericType !== null ? genericTypeParamIndexWherePropsArePresent(genericType) : null;
        this.visitTsNode(idx !== null ? nodeTypeArguments.get(idx, TypeNode) : null);
        return;
      }
    }
    // `A.B` has no `name`, neither as a type nor as an expression.
    const ident = name.asIdent();
    if (ident === null) {
      this.shouldIgnorePropTypes = true;
      return;
    }
    const typeName = ident.name;
    if (typeName.is("ReturnType")) {
      this.convertReturnTypeToPropTypes(node.file, nodeTypeArguments);
      return;
    }
    if (!this.referenceNameMap.insert(typeName)) {
      this.shouldIgnorePropTypes = true;
      return;
    }
    // That scope's interfaces and type aliases are the ones in `sourceCode.ast.body`.
    const variable = topLevelScope(node.file).getName(typeName);
    let isDeclared: boolean = false;
    const all: Lasting<SemanticSymbol[]> = variable !== null ? [variable] : [];
    for (const part of all) {
      const file = part.file;
      const variable = part.variable();
      const decls: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
      for (const decl of decls) {
        const declaration = newDeclaration(file, decl);
        let isInterfaceOrTypeAlias: boolean;
        if (declaration.kind === DeclarationTag.Interface) {
          // Upstream doesn't look into an `ExportDefaultDeclaration`.
          isInterfaceOrTypeAlias = !declaration.value.stmt().isDefaultExport();
        } else if (declaration.kind === DeclarationTag.TypeAlias) {
          isInterfaceOrTypeAlias = true;
        } else {
          isInterfaceOrTypeAlias = false;
        }
        if (isInterfaceOrTypeAlias) {
          isDeclared = true;
          this.traverseDeclaredInterfaceOrTypeAlias(declaration);
        }
      }
    }
    this.shouldIgnorePropTypes ||= !isDeclared;
  }

  traverseDeclaredInterfaceOrTypeAlias(this: Pinned<DeclarePropTypesForTsTypeAnnotation>, node: Declaration): void {
    if (node.kind === DeclarationTag.Interface) {
      const it = node.value;
      for (const member of it.members().each(Member)) this.foundDeclaredPropertiesList.push(member);
      for (const extend of it.extends().each(TypeNode)) this.visitTsNode(extend);
      return;
    }
    if (node.kind === DeclarationTag.TypeAlias) this.visitTsNode(node.value.ty());
  }

  convertIntersectionTypeToPropTypes(this: Pinned<DeclarePropTypesForTsTypeAnnotation>, types: List<TypeNode>): void {
    for (const type2 of types.each(TypeNode)) this.visitTsNode(type2);
  }

  convertReturnTypeToPropTypes(this: Pinned<DeclarePropTypesForTsTypeAnnotation>, file: File, nodeTypeArguments: List<TypeNode>): void {
    const returnType = nodeTypeArguments.first(TypeNode);
    const returnType2 = returnType !== null && nodeTypeArguments.getLen(TypeNode) === 1 ? returnType : null;
    const typeKind = returnType2 !== null ? returnType2.kind() : null;
    let exprName: Name | null;
    if (typeKind !== null && typeKind.kind === TypeKindTag.Typeof) {
      exprName = typeKind.expr.asIdent();
    } else if (typeKind !== null && typeKind.kind === TypeKindTag.Import && typeKind.isTypeof) {
      exprName = null;
    } else {
      if (typeKind !== null && typeKind.kind === TypeKindTag.Fn) {
        const it = typeKind.value;
        if (it.kind() === FnKind.FunctionType && it.returnType() !== null) {
          this.visitTsNode(it.returnType());
          return;
        }
      }
      this.shouldIgnorePropTypes = true;
      return;
    }
    const declarations = pinned(variableDeclarations(file, exprName));
    this.shouldIgnorePropTypes ||= declarations.length === 0;
    for (const declaration of declarations.all()) {
      const kind = declaration.kind();
      if (kind.kind === StmtKindTag.Var) {
        const declarators = kind.value;
        for (const dec of declarators.each(VarDecl)) this.convertReturnedValueToPropTypes(dec.init());
      }
    }
  }

  /** The callback of `returnTypeFunction.forEach(..)` in `convertReturnTypeToPropTypes`. */
  convertReturnedValueToPropTypes(this: Pinned<DeclarePropTypesForTsTypeAnnotation>, func: Expr | null): void {
    const it = func !== null ? func.asFn() : null;
    const func2: [Func, FnBody] | null = it !== null ? [it, it.body()] : null;
    let res: Expr | null;
    if (func2 !== null && func2[1].kind === FnBodyKind.Expr) {
      const body = getValueOfFnBody(func2[1]);
      res = body;
    } else if (func2 !== null && func2[1].kind === FnBodyKind.Block) {
      const statement = findReturnStatement({ kind: NodeKind.Func, value: func2[0] });
      if (statement !== null) {
        const kind = statement.kind();
        const expr = kind.kind === StmtKindTag.Return ? kind.value : null;
        res = expr;
      } else {
        res = null;
      }
    } else {
      res = null;
    }
    if (res === null) return;
    const kind = res.kind();
    if (kind.kind === ExprKindTag.Object) {
      const properties = kind.value;
      for (const propNode of properties.each(Prop)) this.convertReturnedPropertyToPropTypes(propNode);
      return;
    }
    if (kind.kind === ExprKindTag.Call) {
      const call = kind.value;
      if (!res.isChainRoot()) this.visitTypeArguments(call);
    }
  }

  /** The callback of `iterateProperties(..)` in `convertReturnTypeToPropTypes`. */
  convertReturnedPropertyToPropTypes(this: Pinned<DeclarePropTypesForTsTypeAnnotation>, propNode: Prop): void {
    const isSpread = propNode.kind() === PropKind.Spread;
    if (isSpread) {
      const value = propNode.value();
      if (value !== null && !value.isChainRoot()) {
        const call = value.asCall();
        if (call !== null && !this.visitTypeArguments(call)) return;
      }
    }
    const value = propNode.value();
    if (!(value !== null && !isSpread)) {
      this.shouldIgnorePropTypes = true;
      return;
    }
    const key = getKeyValue({ kind: NodeKind.Prop, value: propNode });
    const built = caught(
      (): Pinned<DeclaredPropType> =>
        buildReactDeclarationTypes(
          value,
          keyInFullName(propNode, key !== null ? cowDeref_U8s(key) : null),
          this.rootNode,
          this.customValidators,
        ),
      ThrownRangeError,
    );
    if (!!(built instanceof ThrownRangeError)) {
      this.shouldIgnorePropTypes = true;
      return;
    }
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
      const cow = key;
      const cow2: Cow<Bytes, Pinned<Buf>> = cow.kind === CowKind.Borrowed
        ? { kind: CowKind.Borrowed, value: cow.value }
        : { kind: CowKind.Owned, value: pinned(Buf.of(cow.value.bytes())) };
      name = cow2;
    } else {
      name = null;
    }
    const types = pinned(
      new DeclaredPropType(built.kind, built.children, fullName, name, { kind: NodeKind.Prop, value: propNode }, isRequiredPropType(value)),
    );
    this.declaredPropTypes.insert(key ?? { kind: CowKind.Borrowed, value: UNDEFINED }, types);
  }

  /** `this.declaredPropTypes[name] = { fullName: name, name, isRequired: false }` */
  specifyOptionalProp(this: Pinned<DeclarePropTypesForTsTypeAnnotation>, name: Bytes): void {
    const types = pinned(
      new DeclaredPropType(
        /* kind */ null,
        childrenDefault(),
        { kind: CowKind.Borrowed, value: name },
        { kind: CowKind.Borrowed, value: name },
        /* node */ null,
        /* isRequired */ false,
      ),
    );
    this.declaredPropTypes.insert({ kind: CowKind.Borrowed, value: name }, types);
  }

  endAndStructDeclaredPropTypes(this: Pinned<DeclarePropTypesForTsTypeAnnotation>): void {
    if (this.shouldSpecifyOptionalChildrenProps) this.specifyOptionalProp(letters("children"));
    if (this.shouldSpecifyClassNameProp) this.specifyOptionalProp(letters("className"));
    for (const tsInterfaceBody of this.foundDeclaredPropertiesList.taken().all()) {
      // Neither a `TSPropertySignature` nor a `TSMethodSignature`.
      const kind = tsInterfaceBody.kind();
      if (kind === MemberKind.CallSignature || kind === MemberKind.ConstructSignature || kind === MemberKind.IndexSignature) continue;
      const key = keyOfSignature(tsInterfaceBody);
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
      const node: Node = { kind: NodeKind.Member, value: tsInterfaceBody };
      const isRequired = (tsInterfaceBody.flags() & FLAGS_OPTIONAL) === 0;
      const types = pinned(new DeclaredPropType(/* kind */ null, childrenDefault(), fullName, name, node, isRequired));
      this.declaredPropTypes.insert(key ?? { kind: CowKind.Borrowed, value: UNDEFINED }, types);
    }
  }
}

/** The fields that callers read from a `DeclarePropTypesForTSTypeAnnotation`. */
class TsAnnotation implements Value {
  constructor(
    readonly declaredPropTypes: Pinned<DeclaredPropTypes>,
    readonly shouldIgnorePropTypes: boolean,
  ) {}
}

/**
 * `new DeclarePropTypesForTSTypeAnnotation(propTypes, declaredPropTypes, rootNode)`. For a
 * `TSTypeAnnotation`, pass the type inside it. For `rootNode`, see
 * `buildReactDeclarationTypes`.
 */
export function declarePropTypesForTsTypeAnnotation(
  propTypes: TypeNode | null,
  declaredPropTypes: Pinned<DeclaredPropTypes>,
  rootNode: Node | null,
  imports: Pinned<ReactTypeImports>,
  customValidators: Lasting<Bytes[]>,
): TsAnnotation {
  const annotation = pinned(
    new DeclarePropTypesForTsTypeAnnotation(
      declaredPropTypes.moved(),
      /* foundDeclaredPropertiesList */ new Vec<Member>(),
      /* referenceNameMap */ HashSet.default2(OfNameName),
      /* shouldIgnorePropTypes */ false,
      /* shouldSpecifyOptionalChildrenProps */ false,
      /* shouldSpecifyClassNameProp */ false,
      rootNode,
      imports,
      customValidators,
    ),
  );
  annotation.visitTsNode(propTypes);
  annotation.endAndStructDeclaredPropTypes();
  return new TsAnnotation(annotation.declaredPropTypes.moved(), annotation.shouldIgnorePropTypes);
}
