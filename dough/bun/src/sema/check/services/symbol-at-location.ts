"use on demand";
"use among threads";
import { Buf, stripPrefixBytes } from "../../../../rust/buf.ts";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { unreachable } from "../../../../rust/core.ts";
import { Vec, mappedList, pinned, reversePart } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import {
  SymbolAtLocationKind,
  isApparentlyUnknown,
  isContextSensitiveFunctionOrMethod,
  leftTypeOfPropertyAccess,
  propertyOfAlias,
  resolveIdentifier,
  siblingAccessor,
  symFlagsFrom,
  symbolOfType,
  thisContainer,
  typeOfExpr,
  typeOfPat,
  typeOfSymbol,
} from "../../../ahead.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { ThrownU32 } from "../../../common/records.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { alloc } from "../../../model/alloc/mimalloc-arena.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import {
  ATOM_NONE,
  IntrinsicElements,
  KNOWN_arguments,
  KNOWN_default,
  OfU32,
  SYMBOL_NAME_PREFIX,
  type SemaAtom,
  atomIsSome,
  empty,
  export_equals,
  prototype,
  require,
} from "../../atom.ts";
import {
  type Decl,
  DeclKind,
  FnOwnerKind,
  JsDeclarationKindTag,
  ParentKind,
  PatParentKind,
  SYM_FLAGS_ALIAS,
  SYM_FLAGS_ENUM_MEMBER,
  SYM_FLAGS_FUNCTION_SCOPED_VARIABLE,
  SYM_FLAGS_MODULE_MEMBER,
  SYM_FLAGS_NAMESPACE,
  SYM_FLAGS_TYPE,
  SYM_FLAGS_VALUE,
  type ScopeId,
  ScopeKindTag,
  type SymFlags,
  type SymbolId,
  assignmentDeclarationKind,
  definePropertyCall,
  equalsDecl,
  requireArgument,
  scopeIdIsNone,
  scopeIdIsSome,
  symbolIdIsNone,
  symbolIdIsSome,
} from "../../bind/index.ts";
import { aliasSymbolOfType } from "../alias.ts";
import { contextualParamType, contextualSignature } from "../context.ts";
import { declaredType, sigDecl, typeFromNode } from "../decl.ts";
import { enclosingScopeOfExpr } from "../enclosing-declaration.ts";
import { reducedApparentType } from "../errors-access.ts";
import type { Checker } from "../flow.ts";
import { atoms as check_Atoms, checkerBound, checkerFlags, checkerHir, data, globalTypeSymbol, isUnion, stringLiteral } from "../index.ts";
import { jsxType } from "../jsx.ts";
import { symbolOfMemberOwner } from "../print.ts";
import { ThrownClassIdAndBool } from "../records.ts";
import { propertyInType } from "../relate.ts";
import { servicesScopeAt, servicesTypeFromTypeNode, servicesValid, servicesVisitedKind } from "../services.ts";
import { type Key, KeyKind, type Services } from "./symbols.ts";
import { getTypeOfExpressionAfterCheck, resolveEntity } from "./type-at-location.ts";
import { type VisitedKind, VisitedKindTag } from "./visited.ts";
import type { NodeRef, SymbolFlags, SymbolRef } from "./vocabulary.ts";
import {
  applicableIndexInfoForName,
  checkerMembers,
  declaredMemberName,
  getPropertyOfType,
  isApplicableIndexType,
  isConstEnumObject,
  numberName,
  propRef,
  structured,
  symbolOfMember,
  typeOfProperty,
} from "../shape.ts";
import {
  type ExprId,
  ExprKindTag,
  FLAGS_EXPORT,
  FLAGS_PARAMETER_PROPERTY,
  FLAGS_STATIC,
  type FnId,
  FnKind,
  ImportEqualsTargetKind,
  type MemberId,
  PatKindTag,
  type PropId,
  PropKeyKind,
  PropKind,
  ResolutionMode,
  StmtKindTag,
  type TypeNodeId,
  TypeNodeKindTag,
  arenaFewMapGet,
  equalsPropKey,
  exprIdIsNone,
  exprIdIsSome,
  fileInIdAt,
  fileInIsInJsdoc,
  fileInIsInWith,
  fileInTemplateTexts,
  isParenthesized,
  memberIdFrom,
  patIdIsNone,
  propKeyName,
  stmtIdIsSome,
  typeNodeIdIsNone,
} from "../../hir.ts";
import { fileInCheckedKind } from "../../hir/expr-flags.ts";
import {
  type FileInInArena,
  Kind,
  NODE_FILE,
  NodeDataKind,
  Part,
  declToNode,
  exprIdToNode,
  nodePart_205,
  nodeRow,
  typeNodeIdToNode,
} from "../../node.ts";
import { type FileId, Sym } from "../../program.ts";
import {
  ENUM_LITERAL,
  MAPPER_ID_IDENTITY,
  type MapperId,
  OriginKind,
  Prop,
  PropSourceKind,
  TF_UNION,
  TYPE_ID_BLANK,
  TYPE_ID_SYMBOL,
  TYPE_ID_UNKNOWN,
  TypeDataKind,
  type TypeId,
  UniqueSymbolDeclarationKind,
} from "../../types.ts";
import { listDeref } from "../../util.ts";

export function equalsDeclaration(declaration: Declaration, declaration2: Declaration): boolean {
  switch (declaration.kind) {
    case DeclarationKind.Bound:
      return declaration2.kind === DeclarationKind.Bound && equalsDecl(declaration.value, declaration2.value);
    case DeclarationKind.Expression:
      return declaration2.kind === DeclarationKind.Expression && declaration.value === declaration2.value;
    case DeclarationKind.TypeNode:
      return declaration2.kind === DeclarationKind.TypeNode && declaration.value === declaration2.value;
    case DeclarationKind.ThisParameter:
      return declaration2.kind === DeclarationKind.ThisParameter && declaration.value === declaration2.value;
  }
}

export function getValueOfDeclaration(declaration: Declaration): Decl {
  switch (declaration.kind) {
    case DeclarationKind.Bound:
      return declaration.value;
    default:
      unreachable();
  }
}

/** An entry of `symbol.Declarations`. */
export const enum DeclarationKind {
  Bound,
  /** A function expression or an object literal. */
  Expression,
  /** A type literal or a mapped type. */
  TypeNode,
  ThisParameter,
}
export type Declaration =
  | { readonly kind: DeclarationKind.Bound; readonly value: Decl }
  | { readonly kind: DeclarationKind.Expression; readonly value: ExprId }
  | { readonly kind: DeclarationKind.TypeNode; readonly value: TypeNodeId }
  | { readonly kind: DeclarationKind.ThisParameter; readonly value: FnId };

/** A property found in a type, or synthesized for a property's declaration. */
export const enum FoundPropKind {
  Existing,
  Synthesized,
}
export type FoundProp =
  | { readonly kind: FoundPropKind.Existing; readonly value: Pinned<Prop> }
  | { readonly kind: FoundPropKind.Synthesized; readonly value: Pinned<Prop> };

/** A symbol without declarations. */
export const enum UndeclaredKind {
  /** `arguments`, `require` */
  Name,
  /** `getUnresolvedSymbolForEntityName` */
  Path,
  /** The `const` of `as const`: a type reference that resolves to nothing. */
  Const,
  /** The `meta` of `import.meta`. */
  ImportMeta,
  GlobalThis,
}
export type Undeclared =
  | { readonly kind: UndeclaredKind.Name; readonly value: SemaAtom }
  | { readonly kind: UndeclaredKind.Path; readonly value: Pinned<Vec<SemaAtom>> }
  | { readonly kind: UndeclaredKind.Const }
  | { readonly kind: UndeclaredKind.ImportMeta }
  | { readonly kind: UndeclaredKind.GlobalThis };

/** The result of `getSymbolAtLocation`. */
export const enum FoundKind {
  Symbol,
  /** A property and the mapper to read it with. */
  Property,
  /**
   * The property `createUnionOrIntersectionProperty` creates for a union, and the mapper to read
   * it with.
   */
  Properties,
  /**
   * A symbol with one declaration that isn't in any table: `__object`, `__type`, a `this`
   * parameter.
   */
  Anonymous,
  Undeclared,
  /** A class's `prototype`. It has no declarations, and its parent is the class. */
  Prototype,
  /**
   * The `default` that `createDefaultPropertyWrapperForModule` creates. It has no declarations,
   * and its parent is the module.
   */
  SyntheticDefault,
  /**
   * `getApplicableIndexSymbol`: `__index`, declared by the index signature of `of` that applies.
   * The parent is `t.symbol`.
   */
  IndexSignature,
}
export type Found =
  | { readonly kind: FoundKind.Symbol; readonly value: Sym }
  | { readonly kind: FoundKind.Property; readonly first: FoundProp; readonly second: MapperId }
  | { readonly kind: FoundKind.Properties; readonly first: Pinned<Prop>; readonly second: MapperId }
  | { readonly kind: FoundKind.Anonymous; readonly file: FileId; readonly declaration: Declaration }
  | { readonly kind: FoundKind.Undeclared; readonly value: Undeclared }
  | { readonly kind: FoundKind.Prototype; readonly value: Sym }
  | { readonly kind: FoundKind.SyntheticDefault; readonly value: Sym }
  | {
      readonly kind: FoundKind.IndexSignature;
      readonly of: TypeId;
      readonly parent: Sym | null;
      readonly declarations: Pinned<Vec<[FileId, MemberId]>>;
    };

function foundSynthesizedProperty(prop: Pinned<Prop>): Found {
  "use inline";
  return { kind: FoundKind.Property, first: { kind: FoundPropKind.Synthesized, value: prop }, second: MAPPER_ID_IDENTITY };
}

/** `getSymbolAtLocation` for the nodes of one file. */
export class SymbolFinder implements Value {
  constructor(
    readonly c: Checker,
    public file: FileId,
  ) {}

  /** `getSymbolAtLocation` */
  getSymbolAtVisitedNode(this: Pinned<SymbolFinder>, kind: VisitedKind): Found | null {
    const file = this.file;
    const hir = checkerHir(this.c, file);
    const bound = checkerBound(this.c, file);
    const files = this.c.files;
    let decl: Decl;
    let id: SymbolId;
    let m: MemberId;
    let p: PropId;
    let e: ExprId;
    let node: TypeNodeId;
    let index: u32;
    arm5: {
      arm4: {
        arm3: {
          arm2: {
            switch (kind.kind) {
              case VisitedKindTag.DeclarationName: {
                const { first: decl2, second: id2 } = kind;
                decl = decl2;
                id = id2;
                break;
              }
              case VisitedKindTag.SpecifierPropertyName: {
                const { first: decl2, second: id2 } = kind;
                decl = decl2;
                id = id2;
                break;
              }
              case VisitedKindTag.LiteralInEnumMemberName: {
                const m = kind.value;
                // `IsLiteralComputedPropertyDeclarationName`: the literal in `["name"]`, `` `name` `` and `[0]` has the
                // declaration's symbol.
                const list = bound.enumMemberSymbol;
                return { kind: FoundKind.Symbol, value: files.sym(file, (list !== null ? list.all() : [])[m]) };
              }
              case VisitedKindTag.MemberName:
                m = kind.value;
                break arm2;
              case VisitedKindTag.LiteralInMemberName:
                m = kind.value;
                break arm2;
              case VisitedKindTag.PropertyName:
                p = kind.value;
                break arm3;
              case VisitedKindTag.LiteralInPropertyName:
                p = kind.value;
                break arm3;
              case VisitedKindTag.BindingName: {
                const pat = kind.value;
                const kind2 = hir.pats[pat].kind;
                if (kind2.kind !== PatKindTag.Ident) return null;
                const name = kind2.value;
                // `IsParameterPropertyDeclaration`: `bindParameter` declares the property last, so that's the node's
                // symbol.
                const item = bound.patParent[pat];
                if (item.kind === PatParentKind.Param) {
                  const parameter = item.value;
                  if (
                    (hir.params[parameter].flags & FLAGS_PARAMETER_PROPERTY) !== 0 &&
                    hir.fns[bound.paramFn[parameter]].kind === FnKind.Constructor
                  ) {
                    const property = bound.symbolOfDeclaration({ kind: DeclKind.ParameterProperty, value: parameter });
                    return foundSynthesizedProperty(
                      new Prop(
                        name,
                        /* flags */ 0,
                        { kind: PropSourceKind.Symbol, value: files.sym(file, property) },
                        MAPPER_ID_IDENTITY,
                        /* nameType */ TYPE_ID_BLANK,
                      ),
                    );
                  }
                }
                const symbol = bound.patSymbol[pat];
                return symbolIdIsSome(symbol) ? { kind: FoundKind.Symbol, value: files.sym(file, symbol) } : null;
              }
              case VisitedKindTag.LiteralInBindingPropertyName: {
                const p = kind.value;
                // `{ ["name"]: local }`: the binding element is the declaration.
                const patId = hir.patProps[p].value;
                if (patIdIsNone(patId) || hir.pats[patId].kind.kind !== PatKindTag.Ident) return null;
                const symbol = bound.patSymbol[patId];
                return symbolIdIsSome(symbol) ? { kind: FoundKind.Symbol, value: files.sym(file, symbol) } : null;
              }
              case VisitedKindTag.BindingPropertyName: {
                const p = kind.value;
                // `{ name: local }`: the property of the pattern's type.
                const parent = bound.patParent[hir.patProps[p].value];
                const key = hir.patProps[p].key;
                if (!(key.kind === PropKeyKind.Name && parent.kind === PatParentKind.Prop)) return null;
                const name = key.value;
                const pattern = parent.first;
                // `getTypeOfNode` of a binding pattern is `getTypeForVariableLikeDeclaration` of its parent, which for
                // a parameter is `getContextuallyTypedParameterType`. "If inference didn't come up with anything but
                // unknown, fall back to the binding pattern" (`assignParameterType`) only affects the symbol's type.
                const item = bound.patParent[pattern];
                if (item.kind === PatParentKind.Param) {
                  const param = item.value;
                  if (typeNodeIdIsNone(hir.params[param].ty)) {
                    const func = bound.paramFn[param];
                    const index = (param - hir.fns[func].params.start) >>> 0;
                    if (contextualParamType(this.c, file, func, index) === TYPE_ID_UNKNOWN) return null;
                  }
                }
                const ty = typeOfPat(this.c, file, pattern);
                return this.getPropertyOfType(ty, name);
              }
              case VisitedKindTag.ThisParameter:
                return this.thisParameter(file, kind.value);
              case VisitedKindTag.Expression:
                e = kind.value;
                break arm4;
              case VisitedKindTag.AccessName:
                e = kind.value;
                break arm4;
              case VisitedKindTag.ConstOfAsConst:
                return { kind: FoundKind.Undeclared, value: { kind: UndeclaredKind.Const } };
              case VisitedKindTag.JsxIntrinsicTagName: {
                const { first: element, second: tag } = kind;
                // `getIntrinsicTagSymbol`
                const kind2 = hir.exprs[tag].kind;
                if (!(kind2.kind === ExprKindTag.String || kind2.kind === ExprKindTag.Ident)) return null;
                const name = kind2.value;
                const location = hir.node<ExprId>(element, exprIdToNode);
                const elements = jsxType(this.c, file, location, IntrinsicElements);
                if (elements === null) return null;
                const ref = propRef(this.c, elements, name);
                if (ref !== null) {
                  const [prop, mapper] = ref;
                  return { kind: FoundKind.Property, first: { kind: FoundPropKind.Existing, value: prop }, second: mapper };
                }
                const found = this.getApplicableIndexSymbol(elements, name);
                if (found !== null) return found;
                // An index signature without a declaration, like the one of
                // `Record<string, any>`, gives `intrinsicElementsType.symbol`.
                const members2 = checkerMembers(this.c, elements);
                if (members2 === null) return null;
                if (applicableIndexInfoForName(this.c, members2, name) === null) return null;
                return this.symbolOfType(elements);
              }
              case VisitedKindTag.TypeReferenceName: {
                const { first: node2, second: index2 } = kind;
                node = node2;
                index = index2;
                break arm5;
              }
              case VisitedKindTag.HeritageClauseName: {
                const { first: node2, second: index2 } = kind;
                node = node2;
                index = index2;
                break arm5;
              }
              case VisitedKindTag.HeritageClausePropertyAccess: {
                const { first: node2, second: index2 } = kind;
                node = node2;
                index = index2;
                break arm5;
              }
              case VisitedKindTag.ImportTypeQualifierName: {
                const { first: node, second: index } = kind;
                // `getTypeFromImportTypeNode`: the identifiers of the qualifier.
                const kind2 = hir.types[node].kind;
                if (kind2.kind !== TypeNodeKindTag.Import) return null;
                const { spec, name, isTypeof: isTypeof2, mode } = kind2;
                if (scopeIdIsNone(bound.typeScope[node])) return null;
                const module = files.moduleOfSpecifierAs(file, spec, files.modeOfImport(file, mode));
                if (module === null) return null;
                let sym = files.moduleValue(module);
                // `getTypeFromImportTypeNode`, `isTypeOf`: each name is a property of the type of
                // the preceding part.
                if (isTypeof2) {
                  let ty: TypeId = typeOfSymbol(this.c, sym);
                  let last: Found | null = null;
                  const range = name.range();
                  const all = hir.names;
                  const [from, to] = range;
                  const count = Math.min(to - from, index + 1);
                  for (let i = 0; i < count; i++) {
                    const part = all[from + i].text;
                    last = this.getPropertyOfType(ty, part);
                    const typeId = typeOfProperty(this.c, ty, part);
                    if (typeId === null) return null;
                    ty = typeId;
                  }
                  return last;
                }
                const range = name.range();
                const all = hir.names;
                const [from, to] = range;
                const count = to - from;
                const count2 = Math.min(count, index + 1);
                for (let i = 0; i < count2; i++) {
                  const part = all[from + i].text;
                  const meaning = i + 1 < name.len ? SYM_FLAGS_NAMESPACE : SYM_FLAGS_TYPE;
                  const container = files.resolveAliasIfNeeded(sym);
                  if (container === null) return null;
                  const namespaceMember = files.namespaceMember(container, part);
                  if (namespaceMember === null) return null;
                  sym = namespaceMember;
                  if (!files.means(sym, meaning)) return null;
                }
                return { kind: FoundKind.Symbol, value: sym };
              }
              case VisitedKindTag.TypePredicateParameter: {
                const node = kind.value;
                const kind2 = hir.types[node].kind;
                if (kind2.kind !== TypeNodeKindTag.Predicate) return null;
                const param = kind2.param;
                const scope = bound.typeScope[node];
                if (scopeIdIsNone(scope)) return null;
                const filesName = files.resolveName(file, scope, param, SYM_FLAGS_FUNCTION_SCOPED_VARIABLE);
                return filesName !== null ? { kind: FoundKind.Symbol, value: filesName } : null;
              }
              case VisitedKindTag.ImportEqualsName: {
                const { first: import_, second: index } = kind;
                // `getSymbolOfPartOfRightHandSideOfImportEquals`
                const list = hir.importEquals;
                const importEqualsTarget = (list !== null ? list.all() : [])[import_].target;
                if (importEqualsTarget.kind !== ImportEqualsTargetKind.Entity) return null;
                const importEqualsTargetList = importEqualsTarget.value;
                const range = importEqualsTargetList.range();
                const all = hir.names;
                const [from, to] = range;
                const count = Math.min(to - from, index + 1);
                const names = pinned(new Vec<u32>());
                names.reserve(count);
                for (let i = 0; i < count; i++) names.push(all[from + i].text);
                const meaning =
                  index > 0 && names.length === importEqualsTargetList.len
                    ? SYM_FLAGS_VALUE | SYM_FLAGS_TYPE | SYM_FLAGS_NAMESPACE
                    : SYM_FLAGS_NAMESPACE;
                const importEqualsScope = bound.importEqualsScope;
                const scope = (importEqualsScope !== null ? importEqualsScope.all() : [])[import_];
                const entity = files.resolveEntity(file, scope, names.all(), meaning);
                return entity !== null ? { kind: FoundKind.Symbol, value: entity } : null;
              }
              case VisitedKindTag.Parenthesized:
              case VisitedKindTag.ModuleSpecifier:
              case VisitedKindTag.ImportDeferName:
              case VisitedKindTag.JsxNamespacedNamePart:
              case VisitedKindTag.ImportAttributeName:
              case VisitedKindTag.LiteralType:
              case VisitedKindTag.LiteralTypeOperand:
              case VisitedKindTag.Label:
                return null;
            }
            if (symbolIdIsNone(id)) return null;
            const symbol = files.sym(file, id);
            if (kind.kind === VisitedKindTag.DeclarationName) {
              // `getUnresolvedSymbolForEntityName`, which is `unknownSymbol` for a missing
              // name.
              return { kind: FoundKind.Symbol, value: symbol };
            }
            // `getImmediateAliasedSymbol`: the `a` of `import { a as b }` and of
            // `export { a as b }`.
            // `getTargetOfModuleDefault`: a synthesized default is
            // `resolveExternalModuleSymbol(moduleSymbol, dontResolveAlias)`, which stops at the
            // module's `export =`.
            const externalModuleMemberOf = files.externalModuleMemberOf(file, decl);
            if (externalModuleMemberOf !== null && externalModuleMemberOf[2] === KNOWN_default) {
              const [specifier, mode] = externalModuleMemberOf;
              const module = files.moduleOfSpecifierAs(file, specifier, mode);
              if (module !== null) {
                const equals = files.export(module, export_equals);
                if (equals !== null) {
                  if (files.aliasTarget(symbol)?.equals(files.moduleValue(module)) === true) {
                    return { kind: FoundKind.Symbol, value: equals };
                  }
                }
              }
            }
            const target = files.aliasTarget(symbol);
            if (target !== null) return { kind: FoundKind.Symbol, value: files.canonical(target) };
            // `getExternalModuleMember`: a property of the value a module exports with
            // `export =`.
            const property = propertyOfAlias(this.c, symbol);
            return property !== null
              ? { kind: FoundKind.Property, first: { kind: FoundPropKind.Existing, value: property }, second: MAPPER_ID_IDENTITY }
              : null;
          }
          // `declareSymbolEx`: a name that declares nothing, like `#x` outside a class or `1n`,
          // still gets a symbol (`InternalSymbolNameMissing`) that isn't in any symbol table.
          const start = hir.members[m].namePos;
          return hir.members[m].key.kind !== PropKeyKind.None || isLiteralNameAt(hir, start) ? this.propertyOfMember(m) : null;
        }
        const name = propKeyName(hir.props[p].key) ?? ATOM_NONE;
        const key = hir.props[p].key;
        return key.kind !== PropKeyKind.None || isLiteralNameAt(hir, hir.props[p].pos)
          ? foundSynthesizedProperty(
              new Prop(
                name,
                /* flags */ 0,
                { kind: PropSourceKind.Literal, first: file, second: p },
                MAPPER_ID_IDENTITY,
                /* nameType */ TYPE_ID_BLANK,
              ),
            )
          : null;
      }
      const isName = kind.kind === VisitedKindTag.AccessName;
      return this.getSymbolOfExpression(e, isName);
    }
    const scope = bound.typeScope[node];
    const kind2 = hir.types[node].kind;
    if (kind2.kind !== TypeNodeKindTag.Ref) return null;
    const name = kind2.name;
    if (scopeIdIsNone(scope)) return null;
    const range = name.range();
    const all = hir.names;
    const [from, to] = range;
    const count = Math.min(to - from, index + 1);
    const names = pinned(new Vec<u32>());
    names.reserve(count);
    for (let i = 0; i < count; i++) names.push(all[from + i].text);
    const meaning = names.length === name.len ? SYM_FLAGS_TYPE : SYM_FLAGS_NAMESPACE;
    const symbol = resolveEntity(this.c, file, scope, names.all(), meaning);
    if (symbol !== null) return { kind: FoundKind.Symbol, value: symbol };
    if (symbol === null) {
      if (kind.kind !== VisitedKindTag.TypeReferenceName) return null;
    }
    if (symbol === null && names.length > 0 && names.room[names.length - 1] === empty) {
      return { kind: FoundKind.Symbol, value: files.unknownSymbol };
    }
    // A type reference that resolves to nothing.
    return { kind: FoundKind.Undeclared, value: { kind: UndeclaredKind.Path, value: names } };
  }

  /** `getSymbolAtLocation` for the expression `e`, or for its final name. */
  getSymbolOfExpression(this: Pinned<SymbolFinder>, e: ExprId, isName: boolean): Found | null {
    const file = this.file;
    const hir = checkerHir(this.c, file);
    const bound = checkerBound(this.c, file);
    const found = this.getSymbolOfNameInClassExtends(e);
    if (found !== null) return found;
    const kind = fileInCheckedKind(hir, e);
    arm: {
      if (bound.parentOfExpr(e).kind === ParentKind.None) return null;
      switch (kind.kind) {
        case ExprKindTag.Ident: {
          const name = kind.value;
          return this.getSymbolOfIdentifier(e, name);
        }
        case ExprKindTag.Dot: {
          const { obj, name, chain } = kind;
          // `isRightSideOfQualifiedNameOrPropertyAccess`: the name has the symbol of the whole access.
          const access = leftTypeOfPropertyAccess(this.c, file, e, obj, chain)[0];
          if (access.anyLike !== null) return null;
          const ty = access.widened;
          if (isApparentlyUnknown(this.c, ty)) return null;
          // `skipObjectFunctionPropertyAugment`: a `const enum` has no `toString`.
          if (isConstEnumObject(this.c, ty)) {
            const members2 = checkerMembers(this.c, ty);
            if (members2 === null || members2.resolved.shape.prop(name) === null) return null;
          }
          // `checkQualifiedName`: `includeTypeOnlyMembers`, so `export type { A }` counts in `typeof ns.A`.
          const it = data(this.c, ty).it;
          let queriedModule: Sym | null = null;
          if (it.kind === TypeDataKind.Anon && (it.origin.kind === OriginKind.Module || it.origin.kind === OriginKind.Namespace)) {
            const module =
              it.origin.kind === OriginKind.Module
                ? it.origin.value
                : it.origin.kind === OriginKind.Namespace
                  ? it.origin.module
                  : unreachable();
            if (bound.isInTypeQuery(e)) queriedModule = module;
          }
          const found = this.getPropertyOfType(access.apparent, name);
          if (found !== null) return found;
          if (found === null && check_Atoms(this.c).isPrivateName(name)) return null;
          if (found === null && queriedModule !== null) {
            const sym = queriedModule !== null ? this.c.files.namespaceMember(queriedModule, name) : null;
            return sym !== null ? { kind: FoundKind.Symbol, value: sym } : null;
          }
          // `checkExpressionCached(name.Expression())`: the unmodified type, including
          // its `undefined`.
          const ty2 = typeOfExpr(this.c, file, obj);
          return this.getApplicableIndexSymbol(ty2, name);
        }
        case ExprKindTag.PrivateIdentifier: {
          const name = kind.value;
          if (hir.isExpressionNode(hir.node<ExprId>(e, exprIdToNode))) return this.getSymbolForPrivateIdentifierExpression(e, name);
          break;
        }
        case ExprKindTag.String:
        case ExprKindTag.Number:
        case ExprKindTag.Template:
          return this.getSymbolOfLiteral(e);
        case ExprKindTag.This: {
          const isQueried = bound.isInTypeQuery(e);
          // `GetThisContainer`
          const function2 = thisContainer(this.c, file, e);
          const function_ = function2 !== null && !(function2 instanceof ThrownClassIdAndBool) ? function2 : null;
          const found = function_ !== null ? this.thisParameterOfFunction(function_) : null;
          if (found !== null) return found;
          // `IsInExpressionContext` is false for the `this` of a bare `typeof this`, whose
          // parent is the type query. Its symbol is `getThisType(node).symbol`, which
          // narrowing doesn't affect. The `this` of `typeof this.x` is under a qualified
          // name, which is an expression node.
          if (isQueried && bound.parentOfExpr(e).kind !== ParentKind.Expr && function_ !== null) {
            const owner = bound.fns[function_].owner;
            if (owner.kind === FnOwnerKind.Member) {
              const m = owner.value;
              if ((hir.members[m].flags & FLAGS_STATIC) === 0) {
                const sym = symbolOfMemberOwner(this.c, file, m);
                return sym !== null ? { kind: FoundKind.Symbol, value: sym } : null;
              }
            }
            // Not bound.
            return null;
          }
          // `c.checkExpression(node).symbol`, which is not memoized.
          const ty = getTypeOfExpressionAfterCheck(this.c, file, e);
          return this.symbolOfType(ty);
        }
        case ExprKindTag.ImportMeta:
          if (isName) {
            // The `meta` of `import.meta` is the member of `getGlobalImportMetaExpressionType`.
            return { kind: FoundKind.Undeclared, value: { kind: UndeclaredKind.ImportMeta } };
          }
          break arm;
        case ExprKindTag.NewTarget: {
          const name = kind.value;
          if (isName && !isText(check_Atoms(this.c).bytes(name), "target")) return null;
          break arm;
        }
        case ExprKindTag.Super:
          break arm;
      }
      // `getSymbolAtLocation`, `KindMetaProperty`: the name has a symbol only if it is the
      // expected one.
      return null;
    }
    // `checkExpression(node).symbol`. The `target` of `new.target` has the same symbol.
    const ty = typeOfExpr(this.c, file, e);
    return this.symbolOfType(ty);
  }

  /**
   * `isInNameOfExpressionWithTypeArguments`, in the extends clause of a class: `e` is either the
   * whole entity name expression, resolved with the value meaning, or the part before a dot in
   * it, resolved with the namespace meaning. An alias matches regardless of its target.
   */
  getSymbolOfNameInClassExtends(this: Pinned<SymbolFinder>, e: ExprId): Found | null {
    const hir = checkerHir(this.c, this.file);
    const bound = checkerBound(this.c, this.file);
    // Checked first, because the walk below from each link of `a.b.b ..` is as long as the rest
    // of the chain.
    if (!hir.isInClassExtends(e)) return null;
    let whole: ExprId = e;
    for (;;) {
      const parentOfExpr = bound.parentOfExpr(whole);
      if (parentOfExpr.kind === ParentKind.ClassExtends) break;
      if (parentOfExpr.kind === ParentKind.Expr) {
        const access = parentOfExpr.value;
        if (exprIdIsSome(access) && !isParenthesized(hir, whole)) {
          const kind = fileInCheckedKind(hir, access);
          if (kind.kind === ExprKindTag.Dot && kind.obj === whole) {
            whole = access;
            continue;
          }
        }
      }
      return null;
    }
    // `IsEntityNameExpression`
    const names = pinned(new Vec<u32>());
    let at: ExprId = e;
    for (;;) {
      const kind = fileInCheckedKind(hir, at);
      if (kind.kind === ExprKindTag.Ident) {
        const name = kind.value;
        names.push(name);
      } else {
        if (kind.kind === ExprKindTag.Dot) {
          const { obj, name } = kind;
          if (!isParenthesized(hir, obj)) {
            names.push(name);
            at = obj;
            continue;
          }
        }
        return null;
      }
      break;
    }
    reversePart(names.room, 0, names.length);
    const meaning = whole === e ? SYM_FLAGS_VALUE : SYM_FLAGS_NAMESPACE;
    const scope = arenaFewMapGet(bound.exprScope, whole, u32Cmp);
    if (scope === null) return null;
    const files = this.c.files;
    const found = files.resolveEntity(this.file, scope, names.all(), (meaning | SYM_FLAGS_ALIAS) >>> 0);
    // `resolveEntityName`: `else if namespace == c.unknownSymbol { return namespace }`
    const namespace = SYM_FLAGS_NAMESPACE | SYM_FLAGS_ALIAS;
    if (found === null && names.length > 1) {
      const first = files.resolveName(this.file, scope, names.room[0], namespace);
      if (first !== null && files.resolveAlias(first) === null) return { kind: FoundKind.Symbol, value: files.unknownSymbol };
    }
    return found !== null ? { kind: FoundKind.Symbol, value: found } : null;
  }

  /** `getSymbolForPrivateIdentifierExpression`, for the `#x` of `#x in a`. */
  getSymbolForPrivateIdentifierExpression(this: Pinned<SymbolFinder>, e: ExprId, name: SemaAtom): Found | null {
    const hir = checkerHir(this.c, this.file);
    const bound = checkerBound(this.c, this.file);
    const class_ = arenaFewMapGet(bound.privateClass, e, u32Cmp);
    if (class_ === null) return null;
    // `lookupSymbolForPrivateIdentifierDeclaration` searches the class's instance members before its statics.
    const self = hir.classes[class_].members;
    const from = self.start;
    const end = (self.start + self.len) >>> 0;
    let found: u32 | null = null;
    for (let i = from; i < end; i++) {
      const member = memberIdFrom(i);
      if (
        equalsPropKey(hir.members[member].key, { kind: PropKeyKind.Private, value: name }) &&
        ((hir.members[member].flags & FLAGS_STATIC) !== 0) === false
      ) {
        found = member;
        break;
      }
    }
    const result = found;
    let member: MemberId | null;
    if (result !== null) {
      member = result;
    } else {
      const self2 = hir.classes[class_].members;
      const fromStart = self2.start;
      const end = (self2.start + self2.len) >>> 0;
      let found: u32 | null = null;
      for (let i = fromStart; i < end; i++) {
        const member = memberIdFrom(i);
        if (
          equalsPropKey(hir.members[member].key, { kind: PropKeyKind.Private, value: name }) &&
          ((hir.members[member].flags & FLAGS_STATIC) !== 0) === true
        ) {
          found = member;
          break;
        }
      }
      member = found;
    }
    if (member === null) return null;
    return this.propertyOfMember(member);
  }

  /** `getSymbolAtLocation` for a string, a number or a template without substitutions. */
  getSymbolOfLiteral(this: Pinned<SymbolFinder>, e: ExprId): Found | null {
    const file = this.file;
    const hir = checkerHir(this.c, file);
    const bound = checkerBound(this.c, file);
    const files = this.c.files;
    const parentOfExpr = bound.parentOfExpr(e);
    if (parentOfExpr.kind !== ParentKind.Expr) return null;
    const parent = parentOfExpr.value;
    if (exprIdIsNone(parent)) return null;
    const kind = hir.exprs[e].kind;
    let name: SemaAtom;
    switch (kind.kind) {
      case ExprKindTag.String:
        name = kind.value;
        break;
      case ExprKindTag.Number: {
        const number = kind.value;
        name = numberName(this.c, hir.numbers[number]);
        break;
      }
      case ExprKindTag.Template: {
        const exprs = kind.exprs;
        if (exprs.isEmpty()) {
          name = fileInIdAt(hir, fileInTemplateTexts(hir, exprs), 0);
          break;
        }
        return null;
      }
      default:
        return null;
    }
    const exprKind = fileInCheckedKind(hir, parent);
    switch (exprKind.kind) {
      case ExprKindTag.Index: {
        const obj = exprKind.obj;
        if (exprKind.index === e && !isParenthesized(hir, e)) {
          // `a["name"]`, `a[0]`
          const ty = typeOfExpr(this.c, file, obj);
          return this.getPropertyOfType(ty, name);
        }
        break;
      }
      case ExprKindTag.ImportCall:
        if (fileInIdAt(hir, exprKind.args, 0) === e) {
          // `resolveExternalModuleName`
          const mode = files.modeOfImportCall(file);
          const kind = hir.exprs[e].kind;
          if (kind.kind === ExprKindTag.String) {
            const text = kind.value;
            const moduleOfSpecifierAs = files.moduleOfSpecifierAs(file, text, mode);
            return moduleOfSpecifierAs !== null ? { kind: FoundKind.Symbol, value: moduleOfSpecifierAs } : null;
          }
          return null;
        }
        break;
      case ExprKindTag.Call: {
        const parentOfExpr = bound.parentOfExpr(parent);
        const x =
          parentOfExpr.kind === ParentKind.VarInit &&
          bound.requiredBy(hir, hir.varDecls[parentOfExpr.value].pat) !== null &&
          (hir.varDecls[parentOfExpr.value].flags & FLAGS_EXPORT) === 0;
        if (x && requireArgument(hir, parent) === e) {
          // `IsVariableDeclarationInitializedToRequire`
          const kind = hir.exprs[e].kind;
          if (kind.kind === ExprKindTag.String) {
            const text = kind.value;
            const moduleOfSpecifierAs = files.moduleOfSpecifierAs(file, text, ResolutionMode.Require);
            return moduleOfSpecifierAs !== null ? { kind: FoundKind.Symbol, value: moduleOfSpecifierAs } : null;
          }
          return null;
        }
        if (hir.isJs && hir.exprs[e].kind.kind !== ExprKindTag.Number) {
          // `getSymbolOfDeclaration(parent)`: the key of `Object.defineProperty(object, "name", descriptor)`, which declares
          // the property in JavaScript.
          const propertyCall = definePropertyCall(hir, parent);
          if (propertyCall === null) return null;
          const [object, key] = propertyCall;
          // Nil if the binder didn't treat the call as a declaration, as for
          // `Object.defineProperty(module, "exports", ..)`.
          const isDeclaration =
            bound.isExpandoDeclaration(parent) ||
            assignmentDeclarationKind(hir, parent).kind === JsDeclarationKindTag.ObjectDefinePropertyExports;
          if (key !== e || !isDeclaration) return null;
          const ty = typeOfExpr(this.c, file, object);
          return this.getPropertyOfType(ty, name);
        }
        break;
      }
    }
    return null;
  }

  /** `member.Symbol` for a member of `this.file`. */
  propertyOfMember(this: Pinned<SymbolFinder>, member: MemberId): Found {
    const file = this.file;
    const name = declaredMemberName(this.c, file, checkerHir(this.c, file).members[member].key);
    return foundSynthesizedProperty(
      new Prop(
        name ?? ATOM_NONE,
        /* flags */ 0,
        { kind: PropSourceKind.Symbol, value: symbolOfMember(this.c, file, member) },
        MAPPER_ID_IDENTITY,
        /* nameType */ TYPE_ID_BLANK,
      ),
    );
  }

  /** `getSignatureFromDeclaration(function).thisParameter` */
  thisParameterOfFunction(this: Pinned<SymbolFinder>, function_: FnId): Found | null {
    const file = this.file;
    const found = this.thisParameter(file, function_);
    if (found !== null) return found;
    // "If only one accessor includes a this-type annotation, the other behaves as if it had the same type annotation"
    const kind = checkerHir(this.c, file).fns[function_].kind;
    const other =
      kind === FnKind.Getter
        ? siblingAccessor(this.c, file, function_, FnKind.Setter)
        : kind === FnKind.Setter
          ? siblingAccessor(this.c, file, function_, FnKind.Getter)
          : null;
    const found2 = other !== null ? this.thisParameter(other[0], other[1]) : null;
    if (found2 !== null) return found2;
    // `assignContextualParameterTypes` copies the contextual signature's `this` parameter, declarations included.
    const owner2 = checkerBound(this.c, file).fns[function_].owner;
    if (owner2.kind !== FnOwnerKind.Expr) return null;
    const owner = owner2.value;
    if (!isContextSensitiveFunctionOrMethod(this.c, file, function_, owner)) return null;
    const context = contextualSignature(this.c, file, function_);
    if (context === null) return null;
    const decl = sigDecl(this.c, context);
    if (decl === null) return null;
    const [declFile, declFunction] = decl;
    return this.thisParameter(declFile, declFunction);
  }

  /** The symbol of the `this` parameter that `function` declares. */
  thisParameter(this: Pinned<SymbolFinder>, file: FileId, function_: FnId): Found | null {
    const hir = checkerHir(this.c, file);
    if (hir.fns[function_].thisParam >= hir.params.length) return null;
    return { kind: FoundKind.Anonymous, file, declaration: { kind: DeclarationKind.ThisParameter, value: function_ } };
  }

  /**
   * `resolveEntityName(name, SymbolFlagsValue, ..)` for the identifier `e` that
   * `checkIdentifier` resolves to `exported`. `checkIdentifier` also requests `ExportValue`, and
   * follows the local symbol it finds to `ExportSymbol`. Without `ExportValue` a local symbol
   * that is not a value is skipped in favor of the entry in the exports table.
   */
  resolveWithoutExportValue(this: Pinned<SymbolFinder>, e: ExprId, name: SemaAtom, exported: Sym): Sym | null {
    const file = this.file;
    const files = this.c.files;
    const bound = checkerBound(this.c, this.file);
    let scope: ScopeId = enclosingScopeOfExpr(this.c, file, e);
    while (scopeIdIsSome(scope)) {
      const s = bound.scopes[scope];
      const kind = s.kind;
      if (kind.kind === ScopeKindTag.File || kind.kind === ScopeKindTag.Module) {
        const local = bound.lookup(s.locals, name);
        if (local !== null) {
          const mapsToExported =
            symbolIdIsSome(bound.symbol(local).exportSymbol) &&
            files.exportSymbolOfValueSymbolIfExported(files.sym(file, local)).equals(exported);
          if (mapsToExported) return files.resolveName(file, scope, name, SYM_FLAGS_VALUE);
          return exported;
        }
      }
      scope = s.parent;
    }
    return exported;
  }

  /** `getSymbolOfNameOrPropertyAccessExpression` for an identifier that is an expression. */
  getSymbolOfIdentifier(this: Pinned<SymbolFinder>, e: ExprId, name: SemaAtom): Found | null {
    const file = this.file;
    const hir = checkerHir(this.c, file);
    const bound = checkerBound(this.c, file);
    const files = this.c.files;
    // `export default a`, `export = a`: all meanings are accepted.
    const parentOfExpr = bound.parentOfExpr(e);
    if (parentOfExpr.kind === ParentKind.Stmt) {
      const statement = parentOfExpr.value;
      if (stmtIdIsSome(statement)) {
        const kind = hir.stmts[statement].kind;
        if (
          (kind.kind === StmtKindTag.ExportDefault || kind.kind === StmtKindTag.ExportAssign) &&
          !isParenthesized(checkerHir(this.c, file), e)
        ) {
          const scope = arenaFewMapGet(bound.exprScope, e, u32Cmp);
          if (scope !== null) {
            const symbol = files.resolveName(file, scope, name, SYM_FLAGS_VALUE | SYM_FLAGS_TYPE | SYM_FLAGS_NAMESPACE | SYM_FLAGS_ALIAS);
            if (symbol !== null) return { kind: FoundKind.Symbol, value: symbol };
          }
        }
      }
    }
    // `ignoreErrors`
    let e2: ThrownU32;
    const identifier = resolveIdentifier(this.c, file, e, name, true);
    let symbol: Sym | null;
    if (identifier instanceof ThrownU32) {
      e2 = identifier;
      symbol = null;
    } else {
      symbol = identifier;
    }
    if (symbol !== null) {
      if (!files.means(symbol, SYM_FLAGS_VALUE)) return null;
    }
    if (symbol !== null) {
      const withoutExportValue = this.resolveWithoutExportValue(e, name, symbol);
      return withoutExportValue !== null ? { kind: FoundKind.Symbol, value: withoutExportValue } : null;
    }
    if (name === KNOWN_arguments && bound.isArgumentsObject(e)) {
      // `RequireSymbol`
      return { kind: FoundKind.Undeclared, value: { kind: UndeclaredKind.Name, value: name } };
    }
    if (name === require) {
      if (hir.isJs) {
        const parentOfExpr = bound.parentOfExpr(e);
        if (
          parentOfExpr.kind === ParentKind.Expr &&
          exprIdIsSome(parentOfExpr.value) &&
          requireArgument(hir, parentOfExpr.value) !== null
        ) {
          return { kind: FoundKind.Undeclared, value: { kind: UndeclaredKind.Name, value: name } };
        }
      }
    }
    // `getSymbol`: an alias whose target isn't a value is not found.
    return null;
  }

  /** `getPropertyOfType` */
  getPropertyOfType(this: Pinned<SymbolFinder>, ty: TypeId, name: SemaAtom): Found | null {
    // `getReducedApparentType`
    const ty2 = reducedApparentType(this.c, ty);
    if (data(this.c, ty2).it.kind !== TypeDataKind.Union) {
      const members2 = checkerMembers(this.c, ty2);
      if (members2 === null) return null;
      // `typeOnlyExportStarMap`: a member that a module has through `export type *` is listed
      // but can't be looked up.
      if (members2.resolved.shape.prop(name) !== null && propRef(this.c, ty2, name) === null) return null;
      const property = propertyInType(this.c, ty2, members2, name);
      if (property === null) return null;
      const [prop, mapper] = property;
      // `bindClassLikeDeclaration`
      if (name === prototype && prop.source.kind === PropSourceKind.Type) {
        const data2 = data(this.c, ty2);
        if (data2.it.kind === TypeDataKind.Anon && data2.it.origin.kind === OriginKind.ClassStatic) {
          const class_ = data2.it.origin.value;
          return { kind: FoundKind.Prototype, value: class_ };
        }
      }
      if (name === KNOWN_default && prop.source.kind === PropSourceKind.Type) {
        const data2 = data(this.c, ty2);
        let module: Sym | null;
        if (data2.it.kind === TypeDataKind.Synth) {
          module = data2.it.value.defaultOf;
        } else if (data2.it.kind === TypeDataKind.Anon && data2.it.origin.kind === OriginKind.Namespace) {
          const originatingImport = data2.it.origin.originatingImport;
          // `resolveESModuleSymbol`: `moduleSymbol`, not its `export =` target.
          const files = this.c.files;
          const at = originatingImport.file;
          const declarations = files.symbol(originatingImport).decls;
          let found: Sym | null = null;
          for (const declaration of declarations) {
            if (declaration.kind === DeclKind.ImportNamespace) {
              const import_ = declaration.value;
              const import2 = checkerHir(this.c, at).imports[import_];
              const mode = files.modeOfImport(at, import2.mode);
              const moduleOfSpecifierAs = files.moduleOfSpecifierAs(at, import2.spec, mode);
              if (moduleOfSpecifierAs !== null) {
                found = moduleOfSpecifierAs;
                break;
              }
            }
          }
          module = found;
        } else {
          module = null;
        }
        if (module !== null) return { kind: FoundKind.SyntheticDefault, value: module };
      }
      return { kind: FoundKind.Property, first: { kind: FoundPropKind.Existing, value: prop }, second: mapper };
    }
    const propertyOfType = getPropertyOfType(this.c, ty2, name);
    if (propertyOfType === null) return null;
    const [prop, mapper] = propertyOfType;
    const source = prop.source;
    return source.kind === PropSourceKind.Intersected
      ? { kind: FoundKind.Properties, first: prop, second: mapper }
      : { kind: FoundKind.Property, first: { kind: FoundPropKind.Existing, value: prop }, second: mapper };
  }

  /** `getApplicableIndexSymbol`, for the key `name`. */
  getApplicableIndexSymbol(this: Pinned<SymbolFinder>, ty: TypeId, name: SemaAtom): Found | null {
    // `getIndexInfosOfType`: `getReducedApparentType`. An index info created by
    // `getUnionIndexInfos` has no declaration.
    const apparent = reducedApparentType(this.c, ty);
    if (isUnion(this.c, apparent)) return null;
    const members2 = checkerMembers(this.c, apparent);
    if (members2 === null) return null;
    const info = applicableIndexInfoForName(this.c, members2, name);
    if (info === null) return null;
    const declarations = pinned(new Vec<[u32, u32]>());
    const declaration = info.declaration;
    if (declaration !== null) {
      declarations.push(declaration);
    } else {
      const keyType = check_Atoms(this.c).isSymbolName(name) ? TYPE_ID_SYMBOL : stringLiteral(this.c, name, false);
      for (const info of structured(this.c, members2).indexInfos()) {
        const declaration = info.declaration;
        if (declaration !== null && isApplicableIndexType(this.c, keyType, info.key)) declarations.push(declaration);
      }
    }
    if (declarations.length === 0) return null;
    // `t.symbol`
    const data2 = data(this.c, ty);
    let parent: Sym | null;
    matched: {
      switch (data2.it.kind) {
        case TypeDataKind.Ref:
          parent = data2.it.target;
          break matched;
        case TypeDataKind.ThisParam:
          parent = data2.it.value;
          break matched;
        case TypeDataKind.Anon:
          if (data2.it.origin.kind === OriginKind.ClassStatic) {
            parent = data2.it.origin.value;
            break matched;
          }
          break;
        case TypeDataKind.TypeParam: {
          const { first: file, second: parameter } = data2.it;
          const symbol = checkerBound(this.c, file).typeParamSymbol[parameter];
          parent = symbolIdIsSome(symbol) ? this.c.files.sym(file, symbol) : null;
          break matched;
        }
        case TypeDataKind.Synth: {
          const shape = data2.it.value;
          // `getRestType`: the symbol of the binding element.
          const symbolDeclaredAt = shape.symbolDeclaredAt;
          if (symbolDeclaredAt !== null) {
            const f = ([of, pos]: [FileId, u32, ExprId]): Sym | null => {
              const all = checkerHir(this.c, of).pats;
              let pat: usize | null = null;
              let count = 0;
              for (const item of all) {
                if (item.pos === pos && item.kind.kind === PatKindTag.Ident) {
                  pat = count;
                  break;
                }
                count++;
              }
              if (pat === null) return null;
              const symbol = checkerBound(this.c, of).patSymbol[pat];
              return symbolIdIsSome(symbol) ? this.c.files.sym(of, symbol) : null;
            };
            parent = f(symbolDeclaredAt);
          } else {
            parent = null;
          }
          break matched;
        }
      }
      parent = null;
    }
    return { kind: FoundKind.IndexSignature, of: apparent, parent, declarations };
  }

  /** `t.symbol` */
  symbolOfType(this: Pinned<SymbolFinder>, ty: TypeId): Found | null {
    const files = this.c.files;
    const data2 = data(this.c, ty);
    let found: Found;
    switch (data2.it.kind) {
      case TypeDataKind.ThisParam: {
        const symbol = data2.it.value;
        found = { kind: FoundKind.Symbol, value: symbol };
        break;
      }
      case TypeDataKind.Enum:
        found = { kind: FoundKind.Symbol, value: data2.it.symbol };
        break;
      case TypeDataKind.Ref:
        found = { kind: FoundKind.Symbol, value: data2.it.target };
        break;
      case TypeDataKind.EnumLit:
        found = { kind: FoundKind.Symbol, value: data2.it.member };
        break;
      case TypeDataKind.TypeParam: {
        const { first: file, second: parameter } = data2.it;
        const symbol = checkerBound(this.c, file).typeParamSymbol[parameter];
        if (symbolIdIsNone(symbol)) return null;
        found = { kind: FoundKind.Symbol, value: files.sym(file, symbol) };
        break;
      }
      case TypeDataKind.Anon: {
        const origin = data2.it.origin;
        switch (origin.kind) {
          case OriginKind.ClassStatic: {
            const symbol = origin.value;
            found = { kind: FoundKind.Symbol, value: symbol };
            break;
          }
          case OriginKind.Function: {
            const symbol = origin.value;
            found = { kind: FoundKind.Symbol, value: symbol };
            break;
          }
          case OriginKind.EnumObject: {
            const symbol = origin.value;
            found = { kind: FoundKind.Symbol, value: symbol };
            break;
          }
          case OriginKind.Module: {
            const symbol = origin.value;
            found = { kind: FoundKind.Symbol, value: symbol };
            break;
          }
          case OriginKind.Namespace:
            found = { kind: FoundKind.Symbol, value: origin.module };
            break;
          case OriginKind.ObjectLiteral: {
            const file = origin.first;
            found = { kind: FoundKind.Anonymous, file, declaration: { kind: DeclarationKind.Expression, value: origin.second } };
            break;
          }
          case OriginKind.WidenedLiteral: {
            const file = origin.first;
            found = { kind: FoundKind.Anonymous, file, declaration: { kind: DeclarationKind.Expression, value: origin.second } };
            break;
          }
          case OriginKind.TypeLiteral: {
            const { first: file, second: node } = origin;
            found = { kind: FoundKind.Anonymous, file, declaration: { kind: DeclarationKind.TypeNode, value: node } };
            break;
          }
          case OriginKind.Mapped: {
            const { first: file, second: node } = origin;
            found = { kind: FoundKind.Anonymous, file, declaration: { kind: DeclarationKind.TypeNode, value: node } };
            break;
          }
          case OriginKind.GlobalThis:
            found = { kind: FoundKind.Undeclared, value: { kind: UndeclaredKind.GlobalThis } };
            break;
        }
        break;
      }
      case TypeDataKind.Fns: {
        // A function expression or an arrow function.
        const all = data2.it.decls;
        if (all.length === 0) return null;
        const [file, function_] = all[0];
        const bound = checkerBound(this.c, file);
        const symbol = bound.fnSymbol[function_];
        if (symbolIdIsSome(symbol) && atomIsSome(checkerHir(this.c, file).fns[function_].name)) {
          return { kind: FoundKind.Symbol, value: files.sym(file, symbol) };
        }
        const owner = bound.fns[function_].owner;
        if (owner.kind === FnOwnerKind.Expr) {
          // `() => T`, `new () => T`
          found = { kind: FoundKind.Anonymous, file, declaration: { kind: DeclarationKind.Expression, value: owner.value } };
        } else if (owner.kind === FnOwnerKind.Type) {
          const node = owner.value;
          found = { kind: FoundKind.Anonymous, file, declaration: { kind: DeclarationKind.TypeNode, value: node } };
        } else {
          return null;
        }
        break;
      }
      default:
        return null;
    }
    return found;
  }
}

/** True if the source has a `#x` or a number at `pos`. The HIR stores no name for those. */
function isLiteralNameAt(hir: Pinned<FileInInArena>, pos: u32): boolean {
  const all = cowDeref_U8s(hir.text);
  if (pos < all.length && (all[pos] === 35 || (all[pos] >= 48 && all[pos] <= 57))) return true;
  return false;
}

function servicesSymbolOfFound(self: Pinned<Services>, found: Found): SymbolRef {
  let prop: Pinned<Prop>;
  let mapper: MapperId;
  switch (found.kind) {
    case FoundKind.Symbol: {
      const symbol = found.value;
      return self.symbol(symbol);
    }
    case FoundKind.Property:
      if (found.first.kind === FoundPropKind.Existing) {
        const foundProp = found.first.value;
        const foundMapper = found.second;
        prop = foundProp;
        mapper = foundMapper;
        break;
      }
      if (found.first.kind === FoundPropKind.Synthesized) {
        const prop = found.first.value;
        const mapper = found.second;
        // A property synthesized for a declared member only identifies the symbol.
        const source = prop.source;
        if (source.kind === PropSourceKind.Symbol) {
          const symbol = source.value;
          const symbol2 = self.c.files.canonical(symbol);
          return self.namedSymbol({ kind: KeyKind.Symbol, value: symbol2 }, prop.name);
        }
        if (source.kind === PropSourceKind.Literal) {
          const { first: file, second: p } = source;
          const prop2 = alloc(prop);
          return self.internSymbol({ kind: KeyKind.LiteralMember, first: file, second: p }, [prop2, mapper]);
        }
        const prop2 = alloc(prop);
        return self.symbolOfProp(prop2, mapper);
      }
      unreachable();
    case FoundKind.Properties: {
      const foundProp = found.first;
      const foundMapper = found.second;
      prop = foundProp;
      mapper = foundMapper;
      break;
    }
    case FoundKind.Anonymous: {
      const { file, declaration } = found;
      const hir = checkerHir(self.c, file);
      let key: Key;
      switch (declaration.kind) {
        case DeclarationKind.Bound: {
          const decl = declaration.value;
          key = { kind: KeyKind.Anonymous, first: file, second: hir.node(decl, declToNode) };
          break;
        }
        case DeclarationKind.Expression: {
          const e = declaration.value;
          key = { kind: KeyKind.Anonymous, first: file, second: hir.node<ExprId>(e, exprIdToNode) };
          break;
        }
        case DeclarationKind.TypeNode: {
          const node = declaration.value;
          key = { kind: KeyKind.Anonymous, first: file, second: hir.node<TypeNodeId>(node, typeNodeIdToNode) };
          break;
        }
        case DeclarationKind.ThisParameter: {
          const function_ = declaration.value;
          key = { kind: KeyKind.ThisParameter, first: file, second: function_ };
          break;
        }
      }
      return self.internSymbol(key, null);
    }
    case FoundKind.Undeclared: {
      const undeclared = found.value;
      const atoms = check_Atoms(self.c);
      let name: SemaAtom;
      switch (undeclared.kind) {
        case UndeclaredKind.Name:
          name = undeclared.value;
          break;
        case UndeclaredKind.Path: {
          const names = undeclared.value;
          const last = names.length > 0 ? names.room[names.length - 1] : ATOM_NONE;
          const names2 = mappedList<u32, Bytes>(names.all(), item => atoms.bytes(item));
          const buf = pinned(new Buf());
          let isFirst = true;
          for (const item of names2.all()) {
            if (!isFirst) buf.push(ch("."));
            isFirst = false;
            buf.add(item);
          }
          const path = atoms.intern(buf.bytes());
          return self.namedSymbol({ kind: KeyKind.Undeclared, value: path }, last);
        }
        case UndeclaredKind.Const: {
          const name = atoms.intern(letters("const"));
          return self.namedSymbol({ kind: KeyKind.Undeclared, value: name }, name);
        }
        case UndeclaredKind.ImportMeta:
          name = atoms.intern(letters("meta"));
          break;
        case UndeclaredKind.GlobalThis:
          return self.symbol(self.c.files.globalThisSymbol);
      }
      return self.internSymbol({ kind: KeyKind.Undeclared, value: name }, null);
    }
    case FoundKind.Prototype: {
      const class_ = found.value;
      return self.internSymbol({ kind: KeyKind.Prototype, value: class_ }, null);
    }
    case FoundKind.SyntheticDefault: {
      const module = found.value;
      return self.internSymbol({ kind: KeyKind.SyntheticDefault, value: module }, null);
    }
    case FoundKind.IndexSignature: {
      const { of, declarations } = found;
      if (declarations.length === 1) {
        const declaration = declarations.room[0];
        return self.internSymbol({ kind: KeyKind.Index, first: of, second: declaration }, null);
      }
      return self.uniqueSymbol();
    }
  }
  return self.symbolOfProp(prop, mapper);
}

/** `type.symbol` */
export function servicesSymbolOfType(self: Pinned<Services>, ty: TypeId): SymbolRef | null {
  // The declared type of an enum with several members is a union with the enum's symbol.
  if ((checkerFlags(self.c, ty) & (TF_UNION | ENUM_LITERAL)) === (TF_UNION | ENUM_LITERAL)) {
    const symbol = aliasSymbolOfType(self.c, ty);
    if (symbol !== null) return self.symbol(symbol);
  }
  const data2 = data(self.c, ty);
  if (data2.it.kind === TypeDataKind.UniqueSymbol) {
    const { symbol, name } = data2.it;
    switch (symbol.kind) {
      case UniqueSymbolDeclarationKind.Variable: {
        const symbol2 = symbol.value;
        return self.symbol(symbol2);
      }
      case UniqueSymbolDeclarationKind.Member: {
        const { first: file, second: member } = symbol;
        const symbol2 = symbolOfMember(self.c, file, member);
        return self.symbol(symbol2);
      }
      case UniqueSymbolDeclarationKind.SymbolConstructor: {
        // `Symbol.iterator`: the property of the global `SymbolConstructor`.
        const atoms = check_Atoms(self.c);
        const propertyName = stripPrefixBytes(atoms.bytes(name), SYMBOL_NAME_PREFIX);
        if (propertyName === null) return null;
        const atomsPropertyName = atoms.lookup(propertyName);
        if (atomsPropertyName === null) return null;
        const atomsConstructor_ = atoms.lookup(letters("SymbolConstructor"));
        if (atomsConstructor_ === null) return null;
        const constructor_2 = globalTypeSymbol(self.c, atomsConstructor_);
        if (constructor_2 === null) return null;
        const constructor_ = declaredType(self.c, constructor_2);
        const propertyOfType = getPropertyOfType(self.c, constructor_, atomsPropertyName);
        if (propertyOfType === null) return null;
        const [prop, mapper] = propertyOfType;
        return self.symbolOfProp(prop, mapper);
      }
    }
    unreachable();
  }
  const symbolAtLocation = symbolOfType(self.c, ty);
  if (symbolAtLocation === null) return null;
  if (symbolAtLocation.kind === SymbolAtLocationKind.Symbol) {
    const symbol = symbolAtLocation.value;
    return self.symbol(symbol);
  }
  if (symbolAtLocation.kind !== SymbolAtLocationKind.Anonymous) return null;
  const { first: file, second: node } = symbolAtLocation;
  // A method's type has the method's symbol.
  const data3 = checkerHir(self.c, file).data(node);
  if (data3.kind === NodeDataKind.Member) {
    const member = data3.value;
    const symbol = symbolOfMember(self.c, file, member);
    const name = declaredMemberName(self.c, file, checkerHir(self.c, file).members[member].key);
    const symbol2 = self.c.files.canonical(symbol);
    return self.namedSymbol({ kind: KeyKind.Symbol, value: symbol2 }, name ?? ATOM_NONE);
  }
  if (data3.kind === NodeDataKind.Prop) {
    const p = data3.value;
    const prop = alloc<Pinned<Prop>>(
      new Prop(
        propKeyName(checkerHir(self.c, file).props[p].key) ?? ATOM_NONE,
        /* flags */ 0,
        { kind: PropSourceKind.Literal, first: file, second: p },
        MAPPER_ID_IDENTITY,
        /* nameType */ TYPE_ID_BLANK,
      ),
    );
    return self.internSymbol({ kind: KeyKind.LiteralMember, first: file, second: p }, [prop, MAPPER_ID_IDENTITY]);
  }
  const key: Key = { kind: KeyKind.Anonymous, first: file, second: node };
  return self.internSymbol(key, null);
}

/** `getSymbolAtLocation` */
export function servicesSymbolAtLocation(self: Pinned<Services>, node: NodeRef): SymbolRef | null {
  const fileIn = servicesValid(self, node);
  if (fileIn === null) return null;
  const [hir, at] = fileIn;
  const file = node.file;
  const files = self.c.files;
  if (at === NODE_FILE) return files.module(file).isModule() ? self.symbol(files.fileSymbol(file)) : null;
  const start = hir.start(at);
  if (fileInIsInWith(hir, start) || fileInIsInJsdoc(hir, start)) return null;
  // An import or export specifier resolves to the module.
  if (nodePart_205(at) === Part.Specifier) {
    const specifier = hir.withText(at);
    if (!atomIsSome(specifier)) return null;
    const module = files.moduleOfSpecifier(file, specifier);
    if (module === null) return null;
    return self.symbol(module);
  }
  // The literal in `T["name"]` resolves to the property.
  if (nodePart_205(at) === Part.Literal) {
    const data = hir.data(nodeRow(at));
    if (data.kind === NodeDataKind.Type) {
      const literal = data.value;
      const data2 = hir.data(hir.parent(nodeRow(at)));
      if (data2.kind === NodeDataKind.Type) {
        const access = data2.value;
        const kind = hir.types[access].kind;
        if (kind.kind === TypeNodeKindTag.IndexedAccess) {
          const obj = kind.obj;
          if (kind.index === literal) {
            const kind2 = hir.types[literal].kind;
            let name: SemaAtom;
            if (kind2.kind === TypeNodeKindTag.StringLit) {
              name = kind2.value;
            } else if (kind2.kind === TypeNodeKindTag.NumberLit) {
              const number = kind2.value;
              if (number >= hir.numbers.length) return null;
              name = numberName(self.c, hir.numbers[number]);
            } else {
              return null;
            }
            const object = typeFromNode(self.c, file, obj);
            const propertyOfType = getPropertyOfType(self.c, object, name);
            if (propertyOfType === null) return null;
            const [prop, mapper] = propertyOfType;
            return self.symbolOfProp(prop, mapper);
          }
        }
      }
    }
  }
  // `getTypeFromThisTypeNode(node).symbol`
  if (hir.withKind(at) === Kind.ThisType) {
    const ty = servicesTypeFromTypeNode(self, node);
    return servicesSymbolOfType(self, ty);
  }
  const kind = servicesVisitedKind(self, node);
  if (kind === null) return null;
  const found = new SymbolFinder(self.c, file).getSymbolAtVisitedNode(kind);
  if (found === null) return null;
  return servicesSymbolOfFound(self, found);
}

export function servicesShorthandAssignmentValueSymbol(self: Pinned<Services>, node: NodeRef): SymbolRef | null {
  const fileIn = servicesValid(self, node);
  if (fileIn === null) return null;
  const hir = fileIn[0];
  const data = hir.data(fileIn[1]);
  if (data.kind !== NodeDataKind.Prop) return null;
  const p = data.value;
  if (hir.props[p].kind !== PropKind.Shorthand) return null;
  const kind = hir.exprs[hir.props[p].value].kind;
  const value = kind.kind === ExprKindTag.Assign ? kind.target : hir.props[p].value;
  const kind2 = hir.exprs[value].kind;
  if (kind2.kind !== ExprKindTag.Ident) return null;
  const name = kind2.value;
  const identifier = resolveIdentifier(self.c, node.file, value, name, true);
  const symbol = identifier instanceof ThrownU32 ? undefined : identifier;
  if (symbol === undefined) return null;
  if (symbol === null) return null;
  return self.symbol(symbol);
}

/**
 * `getSymbolsInScope(node, meaning).find(it => it.name === name)`, without collecting the
 * others.
 */
export function servicesSymbolInScope(self: Pinned<Services>, node: NodeRef, meaning: SymbolFlags, name: Bytes): SymbolRef | null {
  const name2 = check_Atoms(self.c).lookup(name);
  if (name2 === null) return null;
  const room = pinned(servicesCopySymbolsInScope(self, node, meaning, name2));
  if (room.length === 0) return null;
  const found = room.pop();
  return self.symbol(found);
}

/** With `only`, collects just the symbol with that name. */
function servicesCopySymbolsInScope(self: Pinned<Services>, node: NodeRef, meaning: SymbolFlags, only: SemaAtom | null): Vec<Sym> {
  const fileIn = servicesValid(self, node);
  if (fileIn === null) return new Vec<Sym>();
  const [hir, at] = fileIn;
  const scopeId = servicesScopeAt(self, node);
  if (!(scopeId !== null && !fileInIsInWith(hir, hir.start(at)))) return new Vec<Sym>();
  let scope: ScopeId = scopeId;
  const files = self.c.files;
  const bound = checkerBound(self.c, node.file);
  const file = node.file;
  const meaning2 = symFlagsFrom(meaning);
  const seen = pinned(HashMap.default2<SemaAtom, true, typeof OfU32>(OfU32));
  const found = pinned(new Vec<Sym>());
  const copy_ = (name: SemaAtom, symbol: Sym, meaning: SymFlags): void => {
    // `copySymbol`, `symbolsToArray`
    // `getCombinedLocalAndExportSymbolFlags`
    const own = files.symbol(symbol);
    const exported = symbolIdIsSome(own.exportSymbol) ? bound.symbol(own.exportSymbol).flags : 0;
    const text = files.atoms.bytes(name);
    const isReserved = (text.length > 0 && text[0] === 254) || isText(text, "this");
    if (((own.flags | exported) & meaning) !== 0 && seen.insertAtom(name, true) === null && !isReserved) {
      found.push(symbol);
      return;
    }
  };
  let isStatic: boolean = false;
  let depth: i32 = 0;
  for (;;) {
    if (scope >= bound.scopes.length) break;
    const boundAt = bound.scopes[scope];
    // A script's declarations are globals.
    const isGlobalSourceFile = boundAt.kind.kind === ScopeKindTag.File && symbolIdIsNone(boundAt.symbol);
    // The type parameters of a class or interface are among its members, which a static
    // member can't see.
    const kind = boundAt.kind;
    const meaningOfLocals =
      (kind.kind === ScopeKindTag.Class || kind.kind === ScopeKindTag.Interface) && isStatic
        ? 0
        : kind.kind === ScopeKindTag.Class || kind.kind === ScopeKindTag.Interface
          ? (meaning2 & SYM_FLAGS_TYPE) >>> 0
          : meaning2;
    if (!isGlobalSourceFile && meaningOfLocals !== 0) {
      if (only !== null) {
        const id = bound.lookup(boundAt.locals, only);
        if (id !== null) copy_(only, new Sym(file, id), meaningOfLocals);
      } else {
        const all = bound.table(boundAt.locals);
        for (const [name, id] of all) copy_(name, new Sym(file, id), meaningOfLocals);
      }
    }
    const boundAtKind = boundAt.kind;
    const meaningOfExports =
      boundAtKind.kind === ScopeKindTag.File || boundAtKind.kind === ScopeKindTag.Module
        ? (meaning2 & SYM_FLAGS_MODULE_MEMBER) >>> 0
        : boundAtKind.kind === ScopeKindTag.Enum
          ? (meaning2 & SYM_FLAGS_ENUM_MEMBER) >>> 0
          : 0;
    if (symbolIdIsSome(boundAt.symbol) && meaningOfExports !== 0) {
      const container = files.sym(file, boundAt.symbol);
      // `copyLocallyVisibleExportSymbols`
      if (only !== null) {
        const filesSymbol = files.export(container, only);
        if (filesSymbol !== null) {
          let holds = boundAt.kind.kind === ScopeKindTag.Enum;
          if (!holds) {
            let holds2 = only !== KNOWN_default;
            if (holds2) {
              holds2 = !listDeref<[FileId, Decl]>(files.declsOf(filesSymbol)).some(([, x2]) => {
                return x2.kind === DeclKind.ExportSpec || x2.kind === DeclKind.ExportStarAs;
              });
            }
            holds = holds2;
          }
          const sym = holds ? filesSymbol : null;
          if (sym !== null) copy_(only, sym, meaningOfExports);
        }
      } else {
        const iterator = pinned(files.eachExport(container));
        for (let next = iterator.next(); next !== null; next = iterator.next()) {
          const [name, symbol] = next;
          if (boundAt.kind.kind !== ScopeKindTag.Enum) {
            let holds = name !== KNOWN_default;
            if (holds) {
              holds = !listDeref<[FileId, Decl]>(files.declsOf(symbol)).some(([, x2]) => {
                return x2.kind === DeclKind.ExportSpec || x2.kind === DeclKind.ExportStarAs;
              });
            }
            if (!holds) continue;
          }
          const [nextName, nextSymbol] = next;
          copy_(nextName, nextSymbol, meaningOfExports);
        }
      }
    }
    isStatic = boundAt.kind.kind === ScopeKindTag.StaticMember;
    scope = boundAt.parent;
    depth = (depth + 1) | 0;
    if (scopeIdIsNone(scope) || depth > 0x1000) break;
  }
  if (only !== null) {
    const symbol = files.globals.get(only);
    if (symbol !== null) copy_(only, symbol, meaning2);
  } else {
    const all = files.globals.entries.all();
    for (const [name, symbol] of all) copy_(name, symbol, meaning2);
  }
  return found.moved();
}
