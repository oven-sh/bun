"use on demand";
"use among threads";
import { isText } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { anyFrom } from "../../../rust/lists.ts";
import { Vec, filled, mappedList, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { letters } from "dough";
import {
  checkerUnion,
  intersection,
  isArrayLike,
  isValidSpreadType,
  jsxElementType,
  jsxNamespaceAt,
  mapType,
  reportSpreadInInference,
  sourceOfLiteralMember,
  typeOfExpr,
  typeOfFirstParameterWithFallback,
  typeOfSymbol,
  widenLiteralForContext,
} from "../../ahead.ts";
import { arenaBoxEmpty } from "../../bun-alloc/index.ts";
import { u32Cmp } from "../../common/answers.ts";
import { EntryKind, HashMap } from "../../model/std/collections/hash/map.ts";
import {
  ElementAttributesProperty,
  ElementChildrenAttribute,
  ElementType,
  IntrinsicAttributes,
  IntrinsicClassAttributes,
  IntrinsicElements,
  LibraryManagedAttributes,
  OfU32,
  type SemaAtom,
  children,
  length,
  props,
} from "../atom.ts";
import { SYM_FLAGS_BLOCK_SCOPED_VARIABLE, SYM_FLAGS_ENUM, SYM_FLAGS_TYPE, SYM_FLAGS_TYPE_ALIAS, SYM_FLAGS_VALUE } from "../bind/index.ts";
import { moduleOptions } from "./aot/compiled-file.ts";
import { typeOfSignature } from "./call.ts";
import { apparentTypeOfContextualTypeOfJsxAttributes, contextualProperty } from "./context.ts";
import { declaredType, fillTypeArgsAs, localTypeParamsOfSymbol, sigReturn, typeParamsOfSymbol, typeReference } from "./decl.ts";
import { jsxNamespace as errorsJsxJsxNamespace } from "./errors-jsx.ts";
import { propertiesOfType } from "./explain-relation.ts";
import type { Checker } from "./flow.ts";
import {
  CHECK_MODE_INFERENTIAL,
  arrayOf,
  atoms as check_Atoms,
  checkMode,
  checkerBound,
  checkerHir,
  checkerTypes,
  data,
  isAny,
  isErrorType,
  isTuple,
  isUnion,
  list,
  parts as check_Parts,
  synth,
  tuple,
} from "./index.ts";
import { instantiate, mapperFrom } from "./instantiate.ts";
import { indexTypeOfType } from "./mapped.ts";
import { reducedApparentTypeAsObject } from "./relate.ts";
import { spanOfSymbol } from "./related.ts";
import {
  apparentType,
  applicableIndexInfoForName,
  getPropertyOfType,
  memberName,
  membersForIndexInfos,
  numberName,
  propRef,
  reduced,
  signatures as shapeSignatures,
  spread as shapeSpread,
  typeOfProp,
  typeOfProperty,
  typeOfPropertyOfType,
  unionSignatures,
} from "./shape.ts";
import { isEveryTypeOfKind } from "./shortcuts.ts";
import { type Arg, ArgKind, errorAt } from "./sink.ts";
import { newStored } from "./task.ts";
import {
  EXPR_ID_NONE,
  type ExprId,
  ExprKindTag,
  PropKind,
  arenaFewMapGet,
  exprIdFrom,
  exprIdIsNone,
  isIntrinsicJsxName,
  propIdFrom,
} from "../hir.ts";
import { Kind, type Node, Part, exprIdToNode, nodeWith } from "../node.ts";
import type { FileId, Sym } from "../program.ts";
import { JsxEmit } from "../resolve.ts";
import {
  ELEM_FLAGS_REQUIRED,
  EnumValueKind,
  Literalness,
  MAPPER_ID_IDENTITY,
  NUMBER_LITERAL,
  PROP_FLAGS_JSX_CHILDREN,
  Prop,
  PropSourceKind,
  Shape,
  SigDataKind,
  type SigId,
  SigParam,
  SynthSig,
  TYPE_ID_ANY,
  TYPE_ID_BLANK,
  TYPE_ID_ERROR,
  TYPE_ID_STRING,
  TYPE_ID_UNKNOWN,
  TypeDataKind,
  type TypeId,
  getValueOfEnumValue,
  getValueOfTypeData,
  getValueOfTypeData_2,
} from "../types.ts";
import { listDeref, listIntoVec } from "../util.ts";

/** The single property of `JSX.ElementAttributesProperty` or `JSX.ElementChildrenAttribute`. */
export const enum JsxNameKind {
  /** There's no such interface. */
  Missing,
  /** It has no property. */
  Empty,
  Name,
}
export type JsxName =
  | { readonly kind: JsxNameKind.Missing }
  | { readonly kind: JsxNameKind.Empty }
  | { readonly kind: JsxNameKind.Name; readonly value: SemaAtom };

/** `JsxReferenceKind` */
export const enum JsxReferenceKind {
  Component,
  Function,
  Mixed,
}

/**
 * `getDeclaredTypeOfSymbol` for a member of the `JSX` namespace, which may be an alias
 * (`getDeclaredTypeOfAlias`).
 */
function declaredTypeOfJsxSymbol(self: Checker, symbol: Sym): TypeId {
  const target = self.files.resolveAliasIfNeeded(symbol);
  if (target !== null) return declaredType(self, target);
  return TYPE_ID_ERROR;
}

/**
 * Returns the `JsxOpeningElement`, `JsxSelfClosingElement` or `JsxOpeningFragment` of the
 * element or fragment `e`.
 */
export function jsxOpeningLike(self: Checker, file: FileId, e: ExprId): Node {
  const hir = checkerHir(self, file);
  const node = hir.node<ExprId>(e, exprIdToNode);
  if (hir.withKind(node) === Kind.JsxSelfClosingElement) return node;
  return nodeWith(node, Part.Opening);
}

/** `getJsxType`. `null` is the error type. */
export function jsxType(self: Checker, file: FileId, location: Node, name: SemaAtom): TypeId | null {
  const namespace = jsxNamespaceAt(self, file, location);
  if (namespace === null) return null;
  const typeSymbol = self.files.namespaceMember(namespace, name);
  if (typeSymbol === null) return null;
  if (!self.files.means(typeSymbol, SYM_FLAGS_TYPE)) return null;
  const ty = declaredTypeOfJsxSymbol(self, typeSymbol);
  return !isErrorType(self, ty) ? ty : null;
}

/**
 * `getSymbol(jsxNamespace.Exports, name, SymbolFlagsType)`, as in
 * `getJsxLibraryManagedAttributes`, `getJsxElementTypeSymbol` and the start of
 * `getNameFromJsxElementAttributesContainer`. That table lacks what arrives through
 * `export *`, and an alias found in it stays an alias.
 */
function jsxSymbol(self: Checker, file: FileId, location: Node, name: SemaAtom): Sym | null {
  const jsxNamespace = jsxNamespaceAt(self, file, location);
  if (jsxNamespace === null) return null;
  const symbol2 = self.files.export(jsxNamespace, name);
  if (symbol2 === null) return null;
  const isType = self.files.means(symbol2, SYM_FLAGS_TYPE);
  return isType ? symbol2 : null;
}

/** `instantiateAliasOrInterfaceWithDefaults` */
function instantiateAliasOrInterfaceWithDefaults(
  self: Checker,
  managedSym: Sym,
  typeArguments: Lasting<TypeId[]>,
  inJavascript: boolean,
): TypeId | null {
  if ((self.files.flags(managedSym) & SYM_FLAGS_TYPE_ALIAS) !== 0) {
    const params = pinned(localTypeParamsOfSymbol(self, managedSym));
    if (params.length >= typeArguments.length) {
      const args = pinned(fillTypeArgsAs(self, params.all(), typeArguments, inJavascript));
      return typeReference(self, managedSym, args.all());
    }
  }
  // `ObjectFlagsClassOrInterface`: a class's or interface's declared type, and no other
  // reference to it.
  const declaredManagedType = declaredTypeOfJsxSymbol(self, managedSym);
  const declaredManagedTypeData = data(self, declaredManagedType);
  if (declaredManagedTypeData.it.kind !== TypeDataKind.Ref) return null;
  const target = declaredManagedTypeData.it.target;
  if (declaredType(self, target) !== declaredManagedType) return null;
  const params = pinned(localTypeParamsOfSymbol(self, target));
  if (params.length < typeArguments.length) return null;
  const args = pinned(fillTypeArgsAs(self, params.all(), typeArguments, inJavascript));
  return typeReference(self, target, args.all());
}

/**
 * `getJsxElementTypeTypeAt`: `JSX.ElementType`, with its type parameters instantiated to their
 * defaults.
 */
export function jsxElementTypeConstraint(self: Checker, file: FileId, location: Node): TypeId | null {
  const sym = jsxSymbol(self, file, location, ElementType);
  if (sym === null) return null;
  const inJavascript = checkerHir(self, file).isJs;
  const t = instantiateAliasOrInterfaceWithDefaults(self, sym, [], inJavascript);
  if (t === null) return null;
  return !isErrorType(self, t) ? t : null;
}

/** `getNameFromJsxElementAttributesContainer` */
function jsxNameFromContainer(self: Checker, file: FileId, location: Node, container: SemaAtom): JsxName {
  const symbol = jsxSymbol(self, file, location, container);
  if (symbol === null) return { kind: JsxNameKind.Missing };
  const ty = declaredTypeOfJsxSymbol(self, symbol);
  const properties = propertiesOfType(self, ty);
  if (properties.length === 0) return { kind: JsxNameKind.Empty };
  if (properties.length === 1) {
    const only = properties[0];
    return { kind: JsxNameKind.Name, value: only.name };
  }
  const at = spanOfSymbol(self, symbol);
  if (at !== null) errorAt(self, at, 2608, [{ kind: ArgKind.Atom, value: container }]);
  return { kind: JsxNameKind.Missing };
}

/** `getJsxElementChildrenPropertyName` */
export function jsxChildrenPropertyName(self: Checker, file: FileId, location: Node): JsxName {
  const jsx = moduleOptions(self, file).jsx;
  if (jsx === JsxEmit.ReactJsx || jsx === JsxEmit.ReactJsxDev) return { kind: JsxNameKind.Name, value: children };
  return jsxNameFromContainer(self, file, location, ElementChildrenAttribute);
}

/** `isJsxIntrinsicTagName`. Returns the name used to look up the element. */
export function jsxIntrinsicTagName(self: Checker, file: FileId, tag: ExprId): SemaAtom | null {
  const kind = checkerHir(self, file).exprs[tag].kind;
  if (kind.kind === ExprKindTag.String) return kind.value;
  if (kind.kind === ExprKindTag.Ident) {
    const name = kind.value;
    if (isIntrinsicJsxName(check_Atoms(self).bytes(name))) return name;
  }
  return null;
}

/** `getJsxReferenceKind` */
export function jsxReferenceKind(self: Checker, file: FileId, tag: ExprId): JsxReferenceKind {
  if (jsxIntrinsicTagName(self, file, tag) !== null) return JsxReferenceKind.Mixed;
  const tagType = typeOfExpr(self, file, tag);
  const tagType2 = apparentType(self, tagType);
  if (listDeref<SigId>(shapeSignatures(self, tagType2, true)).length !== 0) return JsxReferenceKind.Component;
  if (listDeref<SigId>(shapeSignatures(self, tagType2, false)).length !== 0) return JsxReferenceKind.Function;
  return JsxReferenceKind.Mixed;
}

/** `getUninstantiatedJsxSignaturesOfType`. `null` means unresolved. */
export function uninstantiatedJsxSignaturesOfType(
  self: Checker,
  file: FileId,
  elementType: TypeId,
  caller: ExprId,
): Pinned<Vec<SigId>> | null {
  if (elementType === TYPE_ID_STRING) return vecOf<u32>([anySignature(self)]);
  const name = stringLiteralValue(self, elementType);
  if (name !== null) {
    const location = jsxOpeningLike(self, file, caller);
    const intrinsicType = jsxAttributesOfLiteralTag(self, file, location, name);
    if (intrinsicType === null) {
      const hir = checkerHir(self, file);
      const kind = hir.exprs[caller].kind;
      if (kind.kind !== ExprKindTag.Jsx) return null;
      const j = kind.value;
      const list = hir.jsx;
      const at = hir.exprs[caller].pos;
      const at2 = (list !== null ? list.all() : [])[j].openingEnd;
      const container: Arg = { kind: ArgKind.Bytes, value: letters("JSX.IntrinsicElements") };
      errorAt(self, [file, at, at2], 2339, [{ kind: ArgKind.Atom, value: name }, container]);
      return new Vec<u32>();
    }
    return vecOf<u32>([jsxIntrinsicSignature(self, file, location, intrinsicType)]);
  }
  const apparent = apparentType(self, elementType);
  // "Resolve the signatures, preferring constructor"
  let signatures = shapeSignatures(self, apparent, true);
  if (listDeref<SigId>(signatures).length === 0) signatures = shapeSignatures(self, apparent, false);
  if (listDeref<SigId>(signatures).length !== 0 || !isUnion(self, apparent)) return listIntoVec<SigId>(signatures);
  const parts = check_Parts(self, apparent);
  const lists = pinned(roomy<Pinned<Vec<u32>>>(parts.length));
  for (const part of parts) {
    const uninstantiatedJsxSignatures = uninstantiatedJsxSignaturesOfType(self, file, part, caller);
    if (uninstantiatedJsxSignatures === null) return null;
    lists.push(uninstantiatedJsxSignatures);
  }
  // `getUnionSignatures`: none if any member has none.
  if (lists.all().some(x => x.length === 0)) return new Vec<u32>();
  return unionSignatures(self, lists.all());
}

/** `anySignature` */
export function anySignature(self: Checker): SigId {
  return checkerTypes(self).internSynthSig(
    new SynthSig(
      /* typeParams */ arenaBoxEmpty<TypeId>(),
      /* params */ arenaBoxEmpty<SigParam>(),
      /* ret */ TYPE_ID_ANY,
      /* this_ */ null,
      /* of */ arenaBoxEmpty<SigId>(),
      /* isUnion */ true,
    ),
  );
}

/**
 * `createSignatureForJSXIntrinsic`: `(props: attributes) => JSX.Element`, the signature that a
 * tag resolves to if it isn't a component.
 */
export function jsxIntrinsicSignature(self: Checker, file: FileId, location: Node, attributes: TypeId): SigId {
  const ret = jsxElementType(self, file, location);
  const params = new SigParam(
    /* name */ props,
    /* ty */ attributes,
    /* optional */ false,
    /* rest */ false,
    /* isRequiredRest */ false,
    /* declaration */ null,
  );
  return checkerTypes(self).internSynthSig(
    new SynthSig(
      /* typeParams */ arenaBoxEmpty<TypeId>(),
      list(self, [params]),
      ret,
      /* this_ */ null,
      /* of */ arenaBoxEmpty<SigId>(),
      /* isUnion */ true,
    ),
  );
}

/**
 * `getOrCreateTypeFromSignature` of `jsxIntrinsicSignature`'s result. It has no declaration,
 * which makes `isConstructor` true.
 */
function jsxIntrinsicFunctionType(self: Checker, file: FileId, location: Node, attributes: TypeId): TypeId {
  "use inline";
  const sig = jsxIntrinsicSignature(self, file, location, attributes);
  return typeOfSignature(self, sig, true);
}

/**
 * `getIntrinsicAttributesTypeFromJsxOpeningLikeElement`. Returns the type
 * `JSX.IntrinsicElements` declares for the tag `name`.
 */
export function jsxIntrinsicAttributes(self: Checker, file: FileId, location: Node, name: SemaAtom): TypeId | null {
  "use inline";
  const intrinsicElementsType = jsxType(self, file, location, IntrinsicElements);
  if (intrinsicElementsType === null) return null;
  return typeOfIntrinsicTagSymbol(self, intrinsicElementsType, name);
}

/**
 * `getIntrinsicTagSymbol`, plus the type that
 * `getIntrinsicAttributesTypeFromJsxOpeningLikeElement` takes from what it finds. `null` is
 * `unknownSymbol`.
 */
export function typeOfIntrinsicTagSymbol(self: Checker, intrinsicElementsType: TypeId, propName: SemaAtom): TypeId | null {
  // `JsxFlagsIntrinsicNamedElement`
  const propertyOfType = getPropertyOfType(self, intrinsicElementsType, propName);
  if (propertyOfType !== null) {
    const [intrinsicProp, mapper] = propertyOfType;
    return typeOfProp(self, intrinsicProp, mapper);
  }
  // `JsxFlagsIntrinsicIndexedElement`
  const members = membersForIndexInfos(self, intrinsicElementsType);
  if (members === null) return null;
  const indexInfo = applicableIndexInfoForName(self, members, propName);
  if (indexInfo === null) return null;
  return indexInfo.value;
}

/** `TypeFlagsStringLiteral`. Returns a string literal type's value, including an enum member's. */
export function stringLiteralValue(self: Checker, ty: TypeId): SemaAtom | null {
  const tyData = data(self, ty);
  if (
    tyData.it.kind === TypeDataKind.StringLit ||
    (tyData.it.kind === TypeDataKind.EnumLit && tyData.it.value.kind === EnumValueKind.String)
  ) {
    const value =
      tyData.it.kind === TypeDataKind.StringLit
        ? getValueOfTypeData(tyData.it)
        : tyData.it.kind === TypeDataKind.EnumLit && tyData.it.value.kind === EnumValueKind.String
          ? getValueOfEnumValue(getValueOfTypeData_2(tyData.it))
          : unreachable();
    return value;
  }
  return null;
}

/**
 * `getIntrinsicAttributesTypeFromStringLiteralType`. Returns the attributes accepted by a tag
 * that's a value whose type is the string literal `name`, or `null` if `JSX.IntrinsicElements`
 * has no entry for it.
 */
function jsxAttributesOfLiteralTag(self: Checker, file: FileId, location: Node, name: SemaAtom): TypeId | null {
  const intrinsicElementsType = jsxType(self, file, location, IntrinsicElements);
  if (intrinsicElementsType === null) return TYPE_ID_ANY;
  const propertyOfType = getPropertyOfType(self, intrinsicElementsType, name);
  if (propertyOfType !== null) {
    const [intrinsicProp, mapper] = propertyOfType;
    return typeOfProp(self, intrinsicProp, mapper);
  }
  return indexTypeOfType(self, intrinsicElementsType, TYPE_ID_STRING);
}

/**
 * `getJSXFragmentType`. Returns the type of the component that `file`'s fragments are created
 * with. The names are resolved from `e`, the first fragment that requests it.
 */
export function jsxFragmentType(self: Checker, file: FileId, e: ExprId): TypeId {
  const known = self.p.jsxFragmentTypes.get(self.task, file);
  if (known !== null) return known;
  const resolved = resolveJsxFragmentType(self, file, e);
  const ty = resolved ?? TYPE_ID_ERROR;
  self.p.jsxFragmentTypes.rewrite(self.task, file, ty, newStored());
  return ty;
}

/** `null` is `errorType`. */
function resolveJsxFragmentType(self: Checker, file: FileId, e: ExprId): TypeId | null {
  const hir = checkerHir(self, file);
  const files = self.files;
  const options = moduleOptions(self, file);
  const atoms = check_Atoms(self);
  const name = errorsJsxJsxNamespace(options, atoms, hir, true);
  if ((options.jsx !== JsxEmit.React && options.jsxFragmentFactory.length === 0) || isText(atoms.bytes(name), "null")) return TYPE_ID_ANY;
  const fragment = atoms.intern(letters("Fragment"));
  // `getJsxNamespaceContainerForImplicitImport`, or else the name as it's in scope.
  const jsxRuntime = files.jsxRuntime(file);
  const runtime = jsxRuntime !== null ? files.moduleOfSpecifier(file, jsxRuntime) : null;
  let member: Sym;
  if (runtime !== null) {
    const moduleExport = files.moduleExport(runtime, fragment);
    if (moduleExport === null) return null;
    member = moduleExport;
  } else {
    const jsx = options.jsx;
    const meaning = jsx === JsxEmit.Preserve || jsx === JsxEmit.ReactNative ? (SYM_FLAGS_VALUE & ~SYM_FLAGS_ENUM) >>> 0 : SYM_FLAGS_VALUE;
    const scope = arenaFewMapGet(checkerBound(self, file).exprScope, e, u32Cmp);
    const scope2 = scope ?? 0;
    const found = files.resolveName(file, scope2, name, meaning);
    if (found === null) return null;
    if (name === fragment) {
      const container = files.resolveAliasIfNeeded(found);
      if (container === null) return null;
      return typeOfSymbol(self, container);
    }
    const container = files.resolveAliasIfNeeded(found);
    if (container === null) return null;
    const namespaceMember = files.namespaceMember(container, fragment);
    if (namespaceMember === null) return null;
    member = namespaceMember;
  }
  if (!files.means(member, SYM_FLAGS_BLOCK_SCOPED_VARIABLE)) return null;
  const filesMember = files.resolveAliasIfNeeded(member);
  if (filesMember === null) return null;
  return typeOfSymbol(self, filesMember);
}

/** `getJsxManagedAttributesFromLocatedAttributes`: `JSX.LibraryManagedAttributes<typeof Component, Props>` */
function jsxManagedAttributes(self: Checker, file: FileId, e: ExprId, attributes: TypeId): TypeId {
  const context = jsxOpeningLike(self, file, e);
  const managedSym = jsxSymbol(self, file, context, LibraryManagedAttributes);
  if (managedSym === null) return attributes;
  const ctorType = staticTypeOfReferencedJsxConstructor(self, file, e);
  const inJavascript = checkerHir(self, file).isJs;
  return instantiateAliasOrInterfaceWithDefaults(self, managedSym, [ctorType, attributes], inJavascript) ?? attributes;
}

/** `getStaticTypeOfReferencedJsxConstructor` */
function staticTypeOfReferencedJsxConstructor(self: Checker, file: FileId, e: ExprId): TypeId {
  const hir = checkerHir(self, file);
  const kind = hir.exprs[e].kind;
  const tag = kind.kind === ExprKindTag.Jsx ? (hir.jsx !== null ? hir.jsx.all() : [])[kind.value].tag : EXPR_ID_NONE;
  if (exprIdIsNone(tag)) return jsxFragmentType(self, file, e);
  const context = jsxOpeningLike(self, file, e);
  const name = jsxIntrinsicTagName(self, file, tag);
  if (name !== null) {
    return jsxIntrinsicFunctionType(self, file, context, jsxIntrinsicAttributes(self, file, context, name) ?? TYPE_ID_ERROR);
  }
  const tagType = typeOfExpr(self, file, tag);
  const name2 = stringLiteralValue(self, tagType);
  if (name2 === null) return tagType;
  const result = jsxAttributesOfLiteralTag(self, file, context, name2);
  if (result !== null) return jsxIntrinsicFunctionType(self, file, context, result);
  return TYPE_ID_ERROR;
}

/** `getJsxPropsTypeFromCallSignature` for a signature whose first parameter is `props`. */
function jsxPropsFromFirstParameter(self: Checker, file: FileId, e: ExprId, props: TypeId): TypeId {
  const props2 = jsxManagedAttributes(self, file, e, props);
  const context = jsxOpeningLike(self, file, e);
  const intrinsic = jsxType(self, file, context, IntrinsicAttributes);
  if (intrinsic !== null) return intersection(self, [intrinsic, props2]);
  return props2;
}

/**
 * `getJsxPropsTypeForSignatureFromMember`. Returns the property `name` of `sig`'s instance
 * type, or `null` if it has none.
 */
function jsxPropsFromMember(self: Checker, sig: SigId, name: SemaAtom): TypeId | null {
  // If the signature represents the signatures of a union's members, each member's instance
  // type is considered.
  const sig2 = checkerTypes(self).sig(sig);
  let sigIds: Lasting<SigId[]>;
  done: {
    if (sig2.kind === SigDataKind.Synth) {
      const of = sig2.value.of;
      if (of.length !== 0) {
        sigIds = of;
        break done;
      }
    }
    sigIds = [sig];
  }
  const results = pinned(roomy<u32>(sigIds.length));
  for (const part of sigIds) {
    const instance = sigReturn(self, part);
    if (isAny(self, instance)) return instance;
    // `getTypeOfPropertyOfType`: an index signature isn't a property.
    const apparent = apparentType(self, instance);
    if (!isUnion(self, apparent) && propRef(self, apparent, name) === null) return null;
    const typeId = typeOfProperty(self, instance, name);
    if (typeId === null) return null;
    results.push(typeId);
  }
  if (results.length === 1) {
    const only = results.room[0];
    return only;
  }
  return intersection(self, results.all());
}

/** `getEffectiveFirstArgumentForJsxSignature` */
export function jsxEffectiveFirstArgument(self: Checker, file: FileId, e: ExprId, sig: SigId): TypeId {
  const kind = checkerHir(self, file).exprs[e].kind;
  let tag: ExprId;
  if (kind.kind === ExprKindTag.Jsx) {
    const j = kind.value;
    const list = checkerHir(self, file).jsx;
    tag = (list !== null ? list.all() : [])[j].tag;
  } else {
    tag = EXPR_ID_NONE;
  }
  if (exprIdIsNone(tag) || jsxReferenceKind(self, file, tag) !== JsxReferenceKind.Component) {
    const props = typeOfFirstParameterWithFallback(self, sig, TYPE_ID_UNKNOWN);
    return jsxPropsFromFirstParameter(self, file, e, props);
  }
  // `getJsxPropsTypeFromClassType`
  const context = jsxOpeningLike(self, file, e);
  const forcedLookupLocation = jsxNameFromContainer(self, file, context, ElementAttributesProperty);
  let attributes: TypeId;
  switch (forcedLookupLocation.kind) {
    case JsxNameKind.Missing:
      attributes = typeOfFirstParameterWithFallback(self, sig, TYPE_ID_UNKNOWN);
      break;
    case JsxNameKind.Empty:
      attributes = sigReturn(self, sig);
      break;
    case JsxNameKind.Name: {
      const name = forcedLookupLocation.value;
      const props = jsxPropsFromMember(self, sig, name);
      if (props !== null) {
        attributes = props;
      } else {
        const hir = checkerHir(self, file);
        const kind = hir.exprs[e].kind;
        if (kind.kind === ExprKindTag.Jsx) {
          const j = kind.value;
          const list = hir.jsx;
          if (!(list !== null ? list.all() : [])[j].attrs.isEmpty()) {
            const jsx = hir.jsx;
            errorAt(self, [file, hir.exprs[e].pos, (jsx !== null ? jsx.all() : [])[j].openingEnd], 2607, [
              { kind: ArgKind.Atom, value: name },
            ]);
          }
        }
        return TYPE_ID_UNKNOWN;
      }
      break;
    }
  }
  const fileAttributes = jsxManagedAttributes(self, file, e, attributes);
  if (isAny(self, fileAttributes)) return fileAttributes;
  const parts = pinned(roomy<u32>(3));
  const typeId = jsxType(self, file, context, IntrinsicAttributes);
  if (typeId !== null) parts.push(typeId);
  const declared = jsxType(self, file, context, IntrinsicClassAttributes);
  if (declared !== null) {
    // The type parameters are those of the type's symbol, so the aliased type's. An alias's
    // own stay uninstantiated.
    const declaredData = data(self, declared);
    let classAttributes: TypeId;
    if (declaredData.it.kind === TypeDataKind.Ref) {
      const params = typeParamsOfSymbol(self, declaredData.it.target);
      if (listDeref<TypeId>(params).length === 0) {
        classAttributes = declared;
      } else {
        const instance = sigReturn(self, sig);
        const inJavascript = checkerHir(self, file).isJs;
        const args = pinned(fillTypeArgsAs(self, listDeref<TypeId>(params), [instance], inJavascript));
        const mapper = mapperFrom(self, listDeref(params), args.all());
        classAttributes = instantiate(self, declared, mapper);
      }
    } else {
      classAttributes = declared;
    }
    parts.push(classAttributes);
  }
  parts.push(fileAttributes);
  // `intersectTypes`
  if (parts.length === 1) {
    const only = parts.room[0];
    return only;
  }
  return intersection(self, parts.all());
}

/** `checkJsxChildren`. Returns the children that count, and the type of each. */
export function jsxChildTypes(self: Checker, file: FileId, e: ExprId): Vec<[ExprId, TypeId]> {
  const hir = checkerHir(self, file);
  const kind = hir.exprs[e].kind;
  if (kind.kind !== ExprKindTag.Jsx) return new Vec<[u32, u32]>();
  const j = kind.value;
  const types = pinned(new Vec<[u32, u32]>());
  const list = hir.jsx;
  const pair = (list !== null ? list.all() : [])[j].children.range();
  const all = hir.ids;
  const [from, to] = pair;
  for (let i = from; i < to; i++) {
    const child = exprIdFrom(all[i]);
    const kind = hir.exprs[child].kind;
    if (kind.kind !== ExprKindTag.Missing) {
      if (kind.kind === ExprKindTag.String || kind.kind === ExprKindTag.JsxText) {
        // `{}` doesn't count.
        // Text is `string`, and so is a string literal in braces once it's widened.
        types.push([child, TYPE_ID_STRING]);
      } else {
        // `checkExpressionForMutableLocation` gets the `JsxExpression`, and
        // `getContextualType` has no case for a child of an element. A fresh literal
        // type is widened even if the children property expects a literal.
        const ty = typeOfExpr(self, file, child);
        types.push([child, widenLiteralForContext(self, ty, null)]);
      }
    }
  }
  return types.moved();
}

/** `isTupleLikeType` */
export function isTupleLike(self: Checker, ty: TypeId): boolean {
  if (isTuple(self, ty)) return true;
  const zero = numberName(self, 0);
  if (getPropertyOfType(self, ty, zero) !== null) return true;
  if (!isArrayLike(self, ty)) return false;
  const typeId = typeOfPropertyOfType(self, ty, length);
  return typeId !== null && isEveryTypeOfKind(self, typeId, NUMBER_LITERAL);
}

/**
 * `createJsxAttributesTypeFromAttributesProperty`. Returns `e`'s attributes and children as
 * one object.
 */
export function jsxAttributesType(self: Checker, file: FileId, e: ExprId): TypeId {
  const hir = checkerHir(self, file);
  const kind = hir.exprs[e].kind;
  if (kind.kind !== ExprKindTag.Jsx) return TYPE_ID_BLANK;
  const j = kind.value;
  const list = hir.jsx;
  const jsx = (list !== null ? list.all() : [])[j];
  const openingLikeElement = jsxOpeningLike(self, file, e);
  const childrenPropertyName = jsxChildrenPropertyName(self, file, openingLikeElement);
  // `emptyJsxObjectType`, onto which everything is spread.
  const base = pinned(Shape.newIn());
  const empty = synth(
    self,
    new Shape(
      base.symbolDeclaredAt,
      base.symbol,
      base.props.moved(),
      base.call.moved(),
      base.construct.moved(),
      base.index.moved(),
      Literalness.JsxAttributes,
      base.isRegular,
      base.containsWideningType,
      base.isJsLiteral,
      base.isObjectRestType,
      base.instantiationExpression,
      base.instantiationTarget,
      base.defaultOf,
      base.createdFrom,
      base.spreadRank,
      base.propertiesOf,
      base.singleSignatureArguments,
      base.hasNoInstantiableSymbol,
      base.patternAt,
      base.constructedBy,
      base.mapper,
    ),
  );
  const from = jsx.attrs.start;
  const end = (jsx.attrs.start + jsx.attrs.len) >>> 0;
  const hasSpread = anyFrom(from, end, i => hir.props[propIdFrom(i)].kind === PropKind.Spread);
  // Next to a spread, the explicit attributes still count as declared here
  // (`shouldCheckAsExcessProperty`), as in an object literal.
  const run = hasSpread ? Literalness.Written : Literalness.JsxAttributes;
  let spread: TypeId | null = null;
  let hasSpreadAnyType: boolean = false;
  // `typeToIntersect`: the types that can't be spread.
  const notSpread = pinned(new Vec<u32>());
  const base2 = pinned(Shape.newIn());
  const pending = pinned(
    new Shape(
      base2.symbolDeclaredAt,
      base2.symbol,
      base2.props.moved(),
      base2.call.moved(),
      base2.construct.moved(),
      base2.index.moved(),
      /* literal */ run,
      base2.isRegular,
      base2.containsWideningType,
      base2.isJsLiteral,
      base2.isObjectRestType,
      base2.instantiationExpression,
      base2.instantiationTarget,
      base2.defaultOf,
      base2.createdFrom,
      base2.spreadRank,
      base2.propertiesOf,
      base2.singleSignatureArguments,
      base2.hasNoInstantiableSymbol,
      base2.patternAt,
      base2.constructedBy,
      base2.mapper,
    ),
  );
  const places = pinned(HashMap.default2<SemaAtom, usize, typeof OfU32>(OfU32));
  const fromStart = jsx.attrs.start;
  const end2 = (jsx.attrs.start + jsx.attrs.len) >>> 0;
  for (let i = fromStart; i < end2; i++) {
    const p = propIdFrom(i);
    const prop = hir.props[p];
    if (prop.kind === PropKind.Spread) {
      if (pending.props.length !== 0) {
        const base3 = pinned(Shape.newIn());
        const old = pinned(pending.moved());
        pending.become(
          new Shape(
            base3.symbolDeclaredAt,
            base3.symbol,
            base3.props.moved(),
            base3.call.moved(),
            base3.construct.moved(),
            base3.index.moved(),
            /* literal */ run,
            base3.isRegular,
            base3.containsWideningType,
            base3.isJsLiteral,
            base3.isObjectRestType,
            base3.instantiationExpression,
            base3.instantiationTarget,
            base3.defaultOf,
            base3.createdFrom,
            base3.spreadRank,
            base3.propertiesOf,
            base3.singleSignatureArguments,
            base3.hasNoInstantiableSymbol,
            base3.patternAt,
            base3.constructedBy,
            base3.mapper,
          ),
        );
        const segment = synth(self, old);
        spread = hasSpread ? shapeSpread(self, spread ?? empty, segment) : segment;
      }
      places.clear();
      const ty = typeOfExpr(self, file, prop.value);
      const ty2 = reduced(self, ty);
      if (isAny(self, ty2)) {
        hasSpreadAnyType = true;
        continue;
      }
      if (isValidSpreadType(self, ty2)) {
        spread = shapeSpread(self, spread ?? empty, ty2);
        // `checkSpreadPropOverrides`. `getPropertiesOfType` creates a union's
        // properties, which resolves each member's type for them.
        if (self.p.files.options.strictNullChecks) reducedApparentTypeAsObject(self, ty2);
      } else {
        if ((checkMode(self) & CHECK_MODE_INFERENTIAL) === CHECK_MODE_INFERENTIAL) reportSpreadInInference(self, file, e, p);
        notSpread.push(ty2);
      }
      continue;
    }
    const name = memberName(self, file, prop.key);
    if (name === null) continue;
    const [source, flags] = sourceOfLiteralMember(self, file, p, name);
    const attribute = pinned(new Prop(name, flags, source, MAPPER_ID_IDENTITY, /* nameType */ TYPE_ID_BLANK));
    // Attributes with the same name are declarations of one symbol, and `compareSymbols`
    // orders by the first declaration.
    const entry = places.entry(name);
    if (entry.kind === EntryKind.Occupied) {
      const place = entry.value;
      pending.props.room[place.rows.values.room[place.at]].become(attribute);
    } else {
      const place = entry.value;
      const at = place.rows.add(place.hash, place.key, pending.props.length);
      pending.props.push(attribute);
    }
  }
  const children = pinned(jsxChildTypes(self, file, e));
  if (hasSpreadAnyType) return TYPE_ID_ANY;
  if (children.length !== 0 && childrenPropertyName.kind === JsxNameKind.Name) {
    const name = childrenPropertyName.value;
    let ty: TypeId;
    if (children.length === 1) {
      const only = children.room[0][1];
      ty = only;
    } else {
      const all = children.all();
      const types = pinned(new Vec<u32>());
      types.reserve(all.length);
      for (const item of all) types.push(item[1]);
      // `getApparentTypeOfContextualType`: the attributes narrow a union of props types
      // first.
      const props = apparentTypeOfContextualTypeOfJsxAttributes(self, file, e, 0);
      const expected = props !== null ? contextualProperty(self, props, name) : null;
      let isTupleExpected: boolean = false;
      if (expected !== null) {
        for (const m of check_Parts(self, expected)) isTupleExpected = isTupleExpected || isTupleLike(self, m);
      }
      if (isTupleExpected) {
        const flags = pinned(vecOf(filled(types.length, ELEM_FLAGS_REQUIRED)));
        ty = tuple(self, types.all(), flags.all(), false);
      } else {
        const element = checkerUnion(self, types.all());
        ty = arrayOf(self, element);
      }
    }
    // The synthesized declaration of the children has the attributes as its parent, so
    // `shouldCheckAsExcessProperty` accepts it. The check only runs on a fresh type, and
    // only `createJsxAttributesType` sets `ObjectFlagsFreshLiteral`, which requires an
    // explicit attribute.
    const fromStart = jsx.attrs.start;
    const end = (jsx.attrs.start + jsx.attrs.len) >>> 0;
    const hasSourceAttribute = anyFrom(fromStart, end, i => hir.props[propIdFrom(i)].kind !== PropKind.Spread);
    const flags = hasSourceAttribute ? PROP_FLAGS_JSX_CHILDREN : 0;
    pending.props.retain(prop => prop.name !== name);
    pending.props.push(new Prop(name, flags, { kind: PropSourceKind.Type, value: ty }, MAPPER_ID_IDENTITY, /* nameType */ TYPE_ID_BLANK));
  }
  if (pending.props.length !== 0) {
    const base3 = pinned(Shape.newIn());
    const old = pinned(pending.moved());
    pending.become(
      new Shape(
        base3.symbolDeclaredAt,
        base3.symbol,
        base3.props.moved(),
        base3.call.moved(),
        base3.construct.moved(),
        base3.index.moved(),
        /* literal */ run,
        base3.isRegular,
        base3.containsWideningType,
        base3.isJsLiteral,
        base3.isObjectRestType,
        base3.instantiationExpression,
        base3.instantiationTarget,
        base3.defaultOf,
        base3.createdFrom,
        base3.spreadRank,
        base3.propertiesOf,
        base3.singleSignatureArguments,
        base3.hasNoInstantiableSymbol,
        base3.patternAt,
        base3.constructedBy,
        base3.mapper,
      ),
    );
    const segment = synth(self, old);
    spread = hasSpread ? shapeSpread(self, spread ?? empty, segment) : segment;
  }
  // `getSpreadType(.., objectFlags, ..)`: the result of a spread is still the attributes type
  // of an element.
  const attributes = spread !== null && hasSpread ? mapType(self, spread, (c, m) => asJsxAttributes(c, m)) : (spread ?? empty);
  if (notSpread.length === 0) return attributes;
  if (attributes !== empty) notSpread.push(attributes);
  return intersection(self, notSpread.all());
}

/** Marks `ty`, the result of a spread into an element's attributes, as JSX attributes. */
function asJsxAttributes(self: Checker, ty: TypeId): TypeId {
  const it = data(self, ty).it;
  if (it.kind === TypeDataKind.Synth) {
    const shape = it.value;
    const literal = shape.literal;
    if (literal === Literalness.WithSpread || literal === Literalness.Written) {
      const base = pinned(shape.cloneIn2());
      return synth(
        self,
        new Shape(
          base.symbolDeclaredAt,
          base.symbol,
          base.props.moved(),
          base.call.moved(),
          base.construct.moved(),
          base.index.moved(),
          Literalness.JsxAttributes,
          base.isRegular,
          base.containsWideningType,
          base.isJsLiteral,
          base.isObjectRestType,
          base.instantiationExpression,
          base.instantiationTarget,
          base.defaultOf,
          base.createdFrom,
          base.spreadRank,
          base.propertiesOf,
          base.singleSignatureArguments,
          base.hasNoInstantiableSymbol,
          base.patternAt,
          base.constructedBy,
          base.mapper,
        ),
      );
    }
  }
  if (it.kind === TypeDataKind.Intersection) {
    const parts = it.value;
    // A generic type isn't spread but intersected with the rest.
    const parts2 = mappedList<u32, u32>(parts, item => asJsxAttributes(self, item));
    return intersection(self, parts2.all());
  }
  return ty;
}
