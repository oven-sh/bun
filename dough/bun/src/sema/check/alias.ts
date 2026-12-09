"use on demand";
"use among threads";
import { unreachable } from "../../../rust/core.ts";
import { allFrom } from "../../../rust/lists.ts";
import { Vec, isSameList, mappedList, pinned, vecCopied } from "../../../rust/vec.ts";
import { FnOwnerKind, SYM_FLAGS_CLASS, SYM_FLAGS_ENUM, SYM_FLAGS_INTERFACE, type ScopeId, symbolIdIsNone } from "../bind/index.ts";
import { aliasWithBody, fillTypeArgs, isInstantiating, localTypeParamsOfSymbol } from "./decl.ts";
import type { Checker } from "./flow.ts";
import { QueryKind, checkerBound, checkerHir, checkerTypes, data, internKey, isInFlight, isUnion, parts } from "./index.ts";
import { couldContainTypeVariables as inferCouldContainTypeVariables, isNonGenericTopLevelAlias } from "./infer.ts";
import {
  inInstantiation,
  instantiate,
  instantiateAll,
  instantiateDeferredTypeReference,
  mapMapper,
  normalizedTuple,
} from "./instantiate.ts";
import { conditionalTypeInstantiation, indexedAccessFlagged, instantiateMappedType } from "./mapped.ts";
import { createTypeReference, typeArguments } from "./shape.ts";
import { intersectionWithAlias, unionWithAlias } from "./unions.ts";
import { type TypeNodeId, TypeNodeKindTag } from "../hir.ts";
import type { FileId, Sym } from "../program.ts";
import {
  InstantiationClass,
  type MapperId,
  type OriginKey,
  OriginKeyKind,
  OriginKind,
  ProvenanceKey,
  TYPE_ID_UNKNOWN,
  TypeDataKind,
  type TypeId,
  type TypeKey,
  TypeKeyKind,
  type UnionOrigin,
  UnionOriginKind,
  equalsOrigin,
  getFileOfTypeData,
  getFirstOfOrigin,
  getMapperOfTypeData,
  getNodeOfTypeData,
  getOriginOfTypeData,
  getSecondOfOrigin,
  originKeyFrom,
} from "../types.ts";

const NO_ORIGIN: UnionOrigin = { kind: UnionOriginKind.None };

/** The alias passed to `instantiateMappedType`. */
export const enum NewAliasKind {
  /**
   * `getObjectTypeInstantiation` without an alias: `instantiateTypeAlias(t.alias, m)` for a type
   * that doesn't store an alias. It's the alias whose body is the node, instantiated with the
   * mapper.
   */
  OfNode,
  Given,
}
export type NewAlias =
  { readonly kind: NewAliasKind.OfNode } | { readonly kind: NewAliasKind.Given; readonly first: Sym; readonly second: Lasting<TypeId[]> };

/** `UnionType.origin` */
export function checkerOrigin(self: Checker, ty: TypeId): UnionOrigin {
  "use inline";
  const provenance = checkerTypes(self).provenance(ty);
  if (provenance !== null) return provenance.origin;
  return NO_ORIGIN;
}

/** Interns `key` with `alias` as `Type.alias` and `origin` as `UnionType.origin`. */
export function internKeyWithAlias(self: Checker, key: TypeKey, alias: [Sym, Lasting<TypeId[]>] | null, origin: OriginKey): TypeId {
  const isEnum = alias !== null && (self.files.flags(alias[0]) & SYM_FLAGS_ENUM) !== 0;
  // `!isNonGenericTopLevelType`
  const hasOtherInstantiation =
    alias !== null &&
    alias[1].length === 0 &&
    checkerTypes(self).hasConstituentWithOtherInstantiation(key, origin) &&
    !isNonGenericTopLevelAlias(self, alias[0]);
  return checkerTypes(self).internKeyWith(
    key,
    new ProvenanceKey(
      alias,
      origin,
      isEnum,
      /* storedUnder */ null,
      /* isArrayLiteral */ false,
      /* isArrayPattern */ false,
      hasOtherInstantiation,
    ),
  );
}

/** `getUnionTypeFromSortedList`: returns a union with `union`'s members, `origin` and no alias. */
export function withOrigin(self: Checker, union: TypeId, origin: OriginKey): TypeId {
  "use inline";
  return internKeyWithAlias(self, { kind: TypeKeyKind.Data, value: data(self, union) }, null, origin);
}

/** The alias stored in `ty`. */
export function storedAlias(self: Checker, ty: TypeId): [Sym, Lasting<TypeId[]>] | null {
  "use inline";
  const provenance = checkerTypes(self).provenance(ty);
  if (provenance === null) return null;
  return provenance.alias;
}

/** Returns `ty` with `alias` and `typeArguments` as `Type.alias`. */
export function withAlias(self: Checker, ty: TypeId, alias: Sym, typeArguments: Lasting<TypeId[]>): TypeId {
  const key: TypeKey = { kind: TypeKeyKind.Data, value: data(self, ty) };
  const alias2: [Sym, Lasting<TypeId[]>] | null = [alias, typeArguments];
  return internKeyWithAlias(self, key, alias2, originKeyFrom(checkerOrigin(self, ty)));
}

/**
 * The end of `getUnionTypeWorker` when it's given an alias. `created` is the union without the
 * alias. If a named union already has every member, `getUnionTypeWorker` returns it when
 * there's no alias and uses it as the `origin` when there is one.
 */
export function unionTypeWithAlias(self: Checker, created: TypeId, alias: Sym, typeArguments: Lasting<TypeId[]>): TypeId {
  // `addNamedUnions`
  const own = checkerTypes(self).provenance(created);
  let isNamed: boolean;
  if (own !== null) {
    const origin = own.origin;
    if (origin.kind === UnionOriginKind.None || origin.kind === UnionOriginKind.Union) isNamed = own.alias !== null && !own.isEnum;
    else isNamed = true;
  } else {
    isNamed = false;
  }
  if (!isNamed) return withAlias(self, created, alias, typeArguments);
  const couldContainTypeVariables =
    !isNonGenericTopLevelAlias(self, alias) && parts(self, created).some(x => inferCouldContainTypeVariables(self, x));
  const provenance: Pinned<ProvenanceKey> = new ProvenanceKey(
    [alias, typeArguments],
    { kind: OriginKeyKind.Union, value: [created] },
    /* isEnum */ false,
    /* storedUnder */ null,
    /* isArrayLiteral */ false,
    /* isArrayPattern */ false,
    /* hasOtherInstantiation */ couldContainTypeVariables,
  );
  return checkerTypes(self).internKeyWith({ kind: TypeKeyKind.Data, value: data(self, created) }, provenance);
}

/**
 * `t.alias`. A type identified by its type node has the alias whose body is that node, with
 * the alias's type parameters instantiated by the type's mapper.
 */
export function aliasOfType(self: Checker, ty: TypeId): [Sym, Pinned<Vec<TypeId>>] | null {
  const alias = storedAlias(self, ty);
  if (alias !== null) {
    const [alias2, typeArguments] = alias;
    return [alias2, vecCopied(typeArguments, 64)];
  }
  const aliasNode = aliasNodeOfType(self, ty);
  if (aliasNode === null) return null;
  const mapper = aliasNode[2];
  const alias2 = aliasSymbolOfType(self, ty);
  if (alias2 === null) return null;
  return [alias2, aliasTypeParametersUnder(self, alias2, mapper)];
}

function aliasTypeParametersUnder(self: Checker, alias: Sym, mapper: MapperId): Vec<TypeId> {
  const typeArguments = pinned(localTypeParamsOfSymbol(self, alias));
  const all = typeArguments.all();
  for (let i = 0; i < all.length; i++) {
    const mapped = checkerTypes(self).map(mapper, all[i]);
    if (mapped !== null) all[i] = mapped;
  }
  return typeArguments.moved();
}

function aliasTypeArgumentsFrom(
  self: Checker,
  alias: Sym,
  storedOrNode: Lasting<TypeId[]> | ThrownFileIdAndTypeNodeIdAndMapperId,
): Vec<TypeId> {
  "use inline";
  if (!(storedOrNode instanceof ThrownFileIdAndTypeNodeIdAndMapperId)) return vecCopied<u32>(storedOrNode, 64);
  const mapper = storedOrNode.error[2];
  return aliasTypeParametersUnder(self, alias, mapper);
}

/** `t.alias.symbol`, without computing the alias type arguments. */
export function aliasSymbolOfType(self: Checker, ty: TypeId): Sym | null {
  // FOR SPEED: tsgo reads a field of the type. `CompareTypes` looks this up for both types of
  // every comparison, and for the members of intersections.
  const cached = self.links.aliasSymbol(ty);
  if (cached !== undefined) return cached;
  return deriveAndCacheAliasSymbolOfType(self, ty);
}

function deriveAndCacheAliasSymbolOfType(self: Checker, ty: TypeId): Sym | null {
  "use cold";
  const alias = deriveAliasSymbolOfType(self, ty);
  self.links.cacheAliasSymbol(ty, alias);
  return alias;
}

function deriveAliasSymbolOfType(self: Checker, ty: TypeId): Sym | null {
  const alias = storedAlias(self, ty);
  if (alias !== null) {
    const alias2 = alias[0];
    return alias2;
  }
  const aliasNode = aliasNodeOfType(self, ty);
  if (aliasNode !== null) {
    const [file, node] = aliasNode;
    const scope = checkerBound(self, file).typeScope[node];
    return aliasSymbolForTypeNode(self, file, scope, node);
  }
  return null;
}

/**
 * The type node that identifies `ty`, and its mapper. A type that doesn't store an alias has
 * the alias whose body is that node.
 */
function aliasNodeOfType(self: Checker, ty: TypeId): [FileId, TypeNodeId, MapperId] | null {
  const tyData = data(self, ty);
  if (
    (tyData.it.kind === TypeDataKind.Anon &&
      (tyData.it.origin.kind === OriginKind.TypeLiteral || tyData.it.origin.kind === OriginKind.Mapped)) ||
    tyData.it.kind === TypeDataKind.Cond
  ) {
    const file =
      tyData.it.kind === TypeDataKind.Anon &&
      (tyData.it.origin.kind === OriginKind.TypeLiteral || tyData.it.origin.kind === OriginKind.Mapped)
        ? getFirstOfOrigin(getOriginOfTypeData(tyData.it))
        : tyData.it.kind === TypeDataKind.Cond
          ? getFileOfTypeData(tyData.it)
          : unreachable();
    const node =
      tyData.it.kind === TypeDataKind.Anon &&
      (tyData.it.origin.kind === OriginKind.TypeLiteral || tyData.it.origin.kind === OriginKind.Mapped)
        ? getSecondOfOrigin(getOriginOfTypeData(tyData.it))
        : tyData.it.kind === TypeDataKind.Cond
          ? getNodeOfTypeData(tyData.it)
          : unreachable();
    const mapper = getMapperOfTypeData(tyData.it);
    return [file, node, mapper];
  }
  if (tyData.it.kind === TypeDataKind.Fns) {
    const { decls, mapper } = tyData.it;
    const all = decls;
    if (all.length !== 1) return null;
    const file = all[0][0];
    const func = all[0][1];
    const owner = checkerBound(self, file).fns[func].owner;
    if (owner.kind !== FnOwnerKind.Type) return null;
    const node = owner.value;
    return [file, node, mapper];
  }
  return null;
}

/** The alias whose body is `node`, with its type parameters instantiated by `mapper`. */
export function aliasOfNodeUnder(self: Checker, file: FileId, node: TypeNodeId, mapper: MapperId): [Sym, Pinned<Vec<TypeId>>] | null {
  const scope = checkerBound(self, file).typeScope[node];
  const syms = aliasForTypeNode(self, file, scope, node);
  if (syms === null) return null;
  const [alias, parameters] = syms;
  return [alias, mappedList<u32, u32>(parameters.all(), item => checkerTypes(self).map(mapper, item) ?? item)];
}

/**
 * Returns `created` with the given `newAlias`. `created` is an instantiation that
 * `getObjectTypeInstantiation` stores under
 * `getTypeInstantiationKey(typeArguments, newAlias)`. If `newAlias` equals the alias that
 * `created` already has from its node, the result doesn't store an alias, so both ways of
 * passing it produce the same key.
 */
export function withAliasOfInstantiation(self: Checker, created: TypeId, alias: Sym, typeArguments: Lasting<TypeId[]>): TypeId {
  const nodeAndMapper = aliasNodeOfType(self, created);
  if (nodeAndMapper !== null) {
    const [file, node, mapper] = nodeAndMapper;
    const scope = checkerBound(self, file).typeScope[node];
    if (!(aliasSymbolForTypeNode(self, file, scope, node)?.equals(alias) !== true)) {
      const parameters = pinned(localTypeParamsOfSymbol(self, alias));
      let holds = parameters.length === typeArguments.length;
      if (holds) {
        const all = parameters.all();
        const count = Math.min(all.length, typeArguments.length);
        holds = allFrom(0, count, i => {
          const parameter = all[i];
          return (checkerTypes(self).map(mapper, parameter) ?? parameter) === typeArguments[i];
        });
      }
      if (holds) return internKey(self, { kind: TypeKeyKind.Data, value: data(self, created) });
    }
  }
  return withAlias(self, created, alias, typeArguments);
}

/**
 * If `source.alias.symbol == target.alias.symbol`, returns that alias,
 * `fillMissingTypeArguments` of each type's alias type arguments, and
 * `len(source.alias.typeArguments) != 0`. Both lists are empty if neither type has any. Also
 * returns `null` while the alias is in progress, because nothing can be measured yet.
 */
export function sameAlias(self: Checker, source: TypeId, target: TypeId): [Sym, Pinned<Vec<TypeId>>, Pinned<Vec<TypeId>>, boolean] | null {
  // Fast path for the common failure. Two types that don't store an alias only have the same
  // alias if they have the same type node, because an alias declaration has one body.
  const alias = storedAlias(self, source);
  let storedOrNodeOfSource: Lasting<TypeId[]> | ThrownFileIdAndTypeNodeIdAndMapperId;
  if (alias !== null) {
    const typeArguments = alias[1];
    storedOrNodeOfSource = typeArguments;
  } else {
    const error = aliasNodeOfType(self, source);
    if (error === null) return null;
    storedOrNodeOfSource = new ThrownFileIdAndTypeNodeIdAndMapperId(error);
  }
  const syms = storedAlias(self, target);
  let storedOrNodeOfTarget: Lasting<TypeId[]> | ThrownFileIdAndTypeNodeIdAndMapperId;
  if (syms !== null) {
    const typeArguments = syms[1];
    storedOrNodeOfTarget = typeArguments;
  } else {
    const error = aliasNodeOfType(self, target);
    if (error === null) return null;
    storedOrNodeOfTarget = new ThrownFileIdAndTypeNodeIdAndMapperId(error);
  }
  if (
    storedOrNodeOfSource instanceof ThrownFileIdAndTypeNodeIdAndMapperId &&
    storedOrNodeOfTarget instanceof ThrownFileIdAndTypeNodeIdAndMapperId
  ) {
    const source = storedOrNodeOfSource.error;
    const target = storedOrNodeOfTarget.error;
    if (!(source[0] === target[0] && source[1] === target[1])) return null;
  }
  return sameAliasBySymbol(self, source, target, storedOrNodeOfSource, storedOrNodeOfTarget);
}

function sameAliasBySymbol(
  self: Checker,
  source: TypeId,
  target: TypeId,
  storedOrNodeOfSource: Lasting<TypeId[]> | ThrownFileIdAndTypeNodeIdAndMapperId,
  storedOrNodeOfTarget: Lasting<TypeId[]> | ThrownFileIdAndTypeNodeIdAndMapperId,
): [Sym, Pinned<Vec<TypeId>>, Pinned<Vec<TypeId>>, boolean] | null {
  "use noinline";
  // The symbols are compared before any alias type argument is computed.
  const alias = aliasSymbolOfType(self, source);
  if (alias === null) return null;
  const aliasSymbol = aliasSymbolOfType(self, target);
  if (aliasSymbol === null) return null;
  if (!aliasSymbol.equals(alias) || isInFlight(self, { kind: QueryKind.Declared, value: alias })) return null;
  const sources = pinned(aliasTypeArgumentsFrom(self, alias, storedOrNodeOfSource));
  const targets = pinned(aliasTypeArgumentsFrom(self, alias, storedOrNodeOfTarget));
  if (sources.length === 0 && targets.length === 0) return [alias, sources, targets, false];
  const hasTypeArguments = sources.length !== 0;
  const params = pinned(localTypeParamsOfSymbol(self, alias));
  const sources2 = pinned(fillAliasArguments(self, params.all(), sources));
  const targets2 = pinned(fillAliasArguments(self, params.all(), targets));
  return [alias, sources2, targets2, hasTypeArguments];
}

/** `fillMissingTypeArguments`. Returns a complete list unchanged. */
function fillAliasArguments(self: Checker, params: Lasting<TypeId[]>, typeArguments: Pinned<Vec<TypeId>>): Vec<TypeId> {
  "use inline";
  if (typeArguments.length === params.length) return typeArguments.moved();
  return fillTypeArgs(self, params, typeArguments.all());
}

/** `getAliasForTypeNode` */
export function aliasForTypeNode(self: Checker, file: FileId, scope: ScopeId, node: TypeNodeId): [Sym, Pinned<Vec<TypeId>>] | null {
  const alias = aliasSymbolForTypeNode(self, file, scope, node);
  if (alias === null) return null;
  return [alias, localTypeParamsOfSymbol(self, alias)];
}

/** `getAliasSymbolForTypeNode` */
function aliasSymbolForTypeNode(self: Checker, file: FileId, scope: ScopeId, node: TypeNodeId): Sym | null {
  const alias2 = aliasWithBody(self, file, scope, node);
  if (alias2 === null) return null;
  const symbol = checkerBound(self, file).aliasSymbol[alias2];
  if (symbolIdIsNone(symbol)) return null;
  const alias = self.files.sym(file, symbol);
  // If a class or an interface has the same name, the name refers to it.
  if ((self.files.flags(alias) & (SYM_FLAGS_CLASS | SYM_FLAGS_INTERFACE)) !== 0) return null;
  return alias;
}

/**
 * Does what `getTypeFromUnionTypeNode` does with `getAliasForTypeNode(node)`. `ty` is the type
 * that `node` resolves to.
 */
export function withAliasForTypeNode(self: Checker, file: FileId, node: TypeNodeId, ty: TypeId): TypeId {
  if (
    !checkerBound(self, file).typeByAlias[node] ||
    checkerHir(self, file).types[node].kind.kind !== TypeNodeKindTag.Union ||
    !isUnion(self, ty)
  )
    return ty;
  const scope = checkerBound(self, file).typeScope[node];
  const alias = aliasForTypeNode(self, file, scope, node);
  if (alias !== null) {
    const [alias2, typeArguments] = alias;
    return unionTypeWithAlias(self, ty, alias2, typeArguments.all());
  }
  return ty;
}

/** `instantiateTypeWithAlias`, given an alias. */
export function instantiateWithAlias(self: Checker, ty: TypeId, mapper: MapperId, alias: [Sym, Lasting<TypeId[]>]): TypeId {
  if (checkerTypes(self).instantiationClass(ty) === InstantiationClass.Unchanged) return ty;
  // For any other type the worker calls `instantiate`, which counts the instantiation level itself.
  let isInstantiatedHere = checkerTypes(self).deferred(ty) !== null;
  if (!isInstantiatedHere) {
    const tyData = data(self, ty);
    matched: {
      switch (tyData.it.kind) {
        case TypeDataKind.Union:
        case TypeDataKind.Intersection:
        case TypeDataKind.IndexedAccess:
        case TypeDataKind.Cond:
          isInstantiatedHere = true;
          break matched;
        case TypeDataKind.Anon:
          if (tyData.it.origin.kind === OriginKind.Mapped) {
            isInstantiatedHere = true;
            break matched;
          }
          break;
        case TypeDataKind.Tuple:
          isInstantiatedHere = storedAlias(self, ty) === null;
          break matched;
      }
      isInstantiatedHere = false;
    }
  }
  if (!isInstantiatedHere) return instantiateWithAliasWorker(self, ty, mapper, alias);
  return inInstantiation(self, mapper, c => instantiateWithAliasWorker(c, ty, mapper, alias));
}

function instantiateWithAliasWorker(self: Checker, ty: TypeId, mapper: MapperId, alias: [Sym, Lasting<TypeId[]>]): TypeId {
  if (checkerTypes(self).deferred(ty) !== null) return instantiateDeferredTypeReference(self, ty, mapper, alias);
  const it = data(self, ty).it;
  switch (it.kind) {
    case TypeDataKind.Union:
    case TypeDataKind.Intersection:
      return instantiateUnionOrIntersection(self, ty, mapper, alias);
    case TypeDataKind.IndexedAccess:
      return instantiateIndexedAccess(self, ty, mapper, alias);
    case TypeDataKind.Cond: {
      const { file, node, mapper: own } = it;
      const new_ = mapMapper(self, own, mapper);
      return conditionalTypeInstantiation(self, file, node, new_, alias);
    }
    case TypeDataKind.Anon:
      if (it.origin.kind === OriginKind.Mapped) {
        const { first: file, second: node } = it.origin;
        const own = it.mapper;
        const new_ = mapMapper(self, own, mapper);
        if (new_ === own) return ty;
        // Only a deferred type reference goes through `getObjectTypeInstantiation`. It's the
        // body of an alias and has that alias.
        return instantiateMappedType(self, file, node, new_, { kind: NewAliasKind.Given, first: alias[0], second: alias[1] });
      }
      break;
    case TypeDataKind.Ref:
      if (storedAlias(self, ty) === null) return instantiate(self, ty, mapper);
      break;
    case TypeDataKind.Tuple: {
      const flags = it.flags;
      const readonly = it.readonly;
      if (storedAlias(self, ty) === null) {
        // Only `links.instantiations`, whose key includes the alias, caches the result, so
        // `createNormalizedTupleType` reports a tuple that's too large once per alias.
        const elems = typeArguments(self, ty);
        const elems2 = pinned(instantiateAll(self, elems, mapper));
        return normalizedTuple(self, elems2.all(), flags, readonly);
      }
      break;
    }
  }
  return withNewAlias(self, ty, mapper, instantiate(self, ty, mapper), alias);
}

/**
 * Applies `getObjectTypeInstantiation`'s `newAlias` to `result`, the instantiation of `ty`
 * with `mapper`. `newAlias` is `alias`, or else `instantiateTypeAlias(t.alias, m)` if `ty`
 * stores an alias.
 */
export function withNewAlias(self: Checker, ty: TypeId, mapper: MapperId, result: TypeId, alias: [Sym, Lasting<TypeId[]>] | null): TypeId {
  "use inline";
  if (alias === null && storedAlias(self, ty) === null) return result;
  return withGivenOrStoredAlias(self, ty, mapper, result, alias);
}

function withGivenOrStoredAlias(
  self: Checker,
  ty: TypeId,
  mapper: MapperId,
  result: TypeId,
  alias: [Sym, Lasting<TypeId[]>] | null,
): TypeId {
  "use noinline";
  const ownAlias = storedAlias(self, ty);
  if (checkerTypes(self).deferred(result) !== null) return result;
  // `createDeferredTypeReference`, `instantiateAnonymousType`
  const tyData = data(self, ty);
  const data2 = data(self, result);
  if (
    ((tyData.it.kind === TypeDataKind.Ref || tyData.it.kind === TypeDataKind.Tuple) &&
      (data2.it.kind === TypeDataKind.Ref || data2.it.kind === TypeDataKind.Tuple)) ||
    (tyData.it.kind === TypeDataKind.Fns && data2.it.kind === TypeDataKind.Fns) ||
    (tyData.it.kind === TypeDataKind.Synth && data2.it.kind === TypeDataKind.Synth)
  ) {
  } else if (tyData.it.kind === TypeDataKind.Anon && data2.it.kind === TypeDataKind.Anon) {
    if (!equalsOrigin(tyData.it.origin, data2.it.origin)) return result;
  } else {
    return result;
  }
  // A type that doesn't reference a type parameter isn't instantiated.
  if (alias !== null && result === ty) return ty;
  if (alias !== null) {
    const [alias2, typeArguments] = alias;
    return withAliasOfInstantiation(self, result, alias2, typeArguments);
  }
  if (alias === null && ownAlias !== null) {
    const [ownAliasAlias, typeArguments] = ownAlias;
    // A stored alias has a different symbol than the node's alias, or fewer type arguments.
    const instantiated = pinned(instantiateAll(self, typeArguments, mapper));
    if (result === ty && isSameList(instantiated.all(), typeArguments, (x, y) => x === y)) return ty;
    return withAlias(self, result, ownAliasAlias, instantiated.all());
  }
  return result;
}

/** The branch of `instantiateTypeWorker` for a union or an intersection. */
export function instantiateUnionOrIntersection(
  self: Checker,
  ty: TypeId,
  mapper: MapperId,
  alias: [Sym, Lasting<TypeId[]>] | null,
): TypeId {
  // Instantiates through its `origin`, if that's a union or an intersection.
  let types: Lasting<u32[]>;
  const tyData = data(self, ty);
  const unionOrigin = checkerOrigin(self, ty);
  let isIntersection: boolean;
  if (tyData.it.kind === TypeDataKind.Union && unionOrigin.kind === UnionOriginKind.Intersection) {
    const origin = unionOrigin.value;
    types = origin;
    isIntersection = true;
  } else if (tyData.it.kind === TypeDataKind.Union && unionOrigin.kind === UnionOriginKind.Union) {
    const origin = unionOrigin.value;
    types = origin;
    isIntersection = false;
  } else if (tyData.it.kind === TypeDataKind.Union) {
    const members = tyData.it.value;
    types = members;
    isIntersection = false;
  } else if (tyData.it.kind === TypeDataKind.Intersection) {
    const members = tyData.it.value;
    types = members;
    isIntersection = true;
  } else {
    return ty;
  }
  const new_ = pinned(instantiateAll(self, types, mapper));
  const own = storedAlias(self, ty);
  // A declared type has no mapper in tsgo. Here it has a mapper of identity pairs.
  if (isSameList(new_.all(), types, (x, y) => x === y)) {
    const sym = alias !== null ? alias[0] : null;
    const sym2 = own !== null ? own[0] : null;
    if (
      (sym === null || sym2 === null ? sym === null && sym2 === null : sym.equals(sym2)) ||
      (alias === null && !isInstantiating(self, mapper))
    )
      return ty;
  }
  let instantiated: Pinned<Vec<u32>>;
  let alias2: [Sym, Lasting<TypeId[]>] | null;
  if (alias === null && own !== null) {
    const [symbol, typeArguments] = own;
    instantiated = instantiateAll(self, typeArguments, mapper);
    alias2 = [symbol, instantiated.all()];
  } else {
    alias2 = alias;
  }
  if (isIntersection) return intersectionWithAlias(self, new_.all(), alias2);
  return unionWithAlias(self, new_.all(), alias2);
}

/** The branch of `instantiateTypeWorker` for an indexed access. */
export function instantiateIndexedAccess(self: Checker, ty: TypeId, mapper: MapperId, alias: [Sym, Lasting<TypeId[]>] | null): TypeId {
  const tyData = data(self, ty);
  if (tyData.it.kind !== TypeDataKind.IndexedAccess) return ty;
  const { obj: declared, index, undefined_ } = tyData.it;
  const obj = instantiate(self, declared, mapper);
  const index2 = instantiate(self, index, mapper);
  const syms = storedAlias(self, ty);
  let instantiated: Pinned<Vec<u32>>;
  let alias2: [Sym, Lasting<TypeId[]>] | null;
  if (alias === null && syms !== null) {
    const [symbol, typeArguments] = syms;
    instantiated = instantiateAll(self, typeArguments, mapper);
    alias2 = [symbol, instantiated.all()];
  } else {
    alias2 = alias;
  }
  // `getIndexedAccessTypeEx(.., t.accessFlags, nil)`: there is no node to report at, so a
  // missing property is `unknown`.
  return indexedAccessFlagged(self, obj, index2, undefined_, alias2) ?? TYPE_ID_UNKNOWN;
}

/**
 * Returns `ty` as `createTypeReference` creates it: a reference or a tuple without the alias
 * it has as a deferred reference.
 */
export function withoutAliasOfReference(self: Checker, ty: TypeId): TypeId {
  if (storedAlias(self, ty) === null && checkerTypes(self).deferred(ty) === null) return ty;
  const arguments_ = typeArguments(self, ty);
  return createTypeReference(self, ty, arguments_);
}

class ThrownFileIdAndTypeNodeIdAndMapperId implements Value {
  constructor(readonly error: [u32, u32, u32]) {}
}
