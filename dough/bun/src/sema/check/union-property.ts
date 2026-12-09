"use on demand";
"use among threads";
import { holdsFor } from "../../../rust/core.ts";
import { type One, oneOf } from "../../../rust/pointers.ts";
import { Vec, pinned, roomy } from "../../../rust/vec.ts";
import { subarray, swap, u64 } from "dough";
import { OfMaybeTypesPropAndU32, OfU644 } from "../../common/manuals.ts";
import { vecFromIterIn2 } from "../../model/alloc.ts";
import "../../model/rustc-hash.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { type SemaAtom, atomIsSome } from "../atom.ts";
import { localTypeParamsOfSymbol } from "./decl.ts";
import type { Checker } from "./flow.ts";
import {
  atoms,
  beginScope,
  checkerFlags,
  checkerIsBoolean,
  checkerListOf,
  checkerTypes,
  data as check_Data,
  endScopeByCounters,
  isDeferred,
  isErrorType,
  isEveryTypeUnit,
  isStringLike,
  nonCacheableMark,
  parts as check_Parts,
  removeMissingType,
  stringLiteral,
  synth,
} from "./index.ts";
import { instantiateProp } from "./instantiate.ts";
import { keyTypeOfProps } from "./mapped.ts";
import { ThrownTaskOpen } from "./records.ts";
import {
  intersectionMemberHasOtherApparentType,
  isApparentTypeOfIntersectionNever,
  isIntersection,
  isNeverInherited,
  isSameUninstantiatedMember,
} from "./relate.ts";
import {
  LONG_PROP_LIST,
  type Members,
  type PropertyHolder,
  PropertyHolderKind,
  apparentType,
  apparentTypeOrTypeVariable,
  applicableIndexInfoForName,
  beyondFixedElements,
  declaredProperties,
  hasOnlyOwnApparentTypes,
  identityOfFoundProperty,
  identityOfOwnProperty,
  isMemberSymbol,
  isNumericName,
  isReadonlySymbol,
  mayBeReduced,
  membersForIndexInfos,
  propertyHolderOfMember,
  propertyOfHolder,
  resolvedMembers,
  setModifiersOfValueDeclaration,
  typeAndWriteTypeOfProp,
  typeOfProp,
  valueDeclaration,
  writeTypeOfProp,
} from "./shape.ts";
import { IS_IN_MEMBER_FACTS, IS_WALKED_UNION, TypeNumbers, isPlainObjectType } from "./shortcuts.ts";
import { isClosedObjectLiteralType } from "./symbols.ts";
import { isPatternLiteral } from "./unions.ts";
import {
  InstantiationClass,
  MAPPER_ID_IDENTITY,
  type MapperId,
  OBJECT,
  OriginKind,
  PROP_FLAGS_ACCESSOR,
  PROP_FLAGS_HAS_LITERAL_TYPE,
  PROP_FLAGS_HAS_NON_UNIFORM_TYPE,
  PROP_FLAGS_OPTIONAL,
  PROP_FLAGS_PRIVATE,
  PROP_FLAGS_PROTECTED,
  PROP_FLAGS_READONLY,
  PROP_FLAGS_READ_PARTIAL,
  PROP_FLAGS_STRING_NAME,
  PROP_FLAGS_WITHOUT_OPTIONALITY,
  PROP_FLAGS_WRITE_ONLY,
  PROP_FLAGS_WRITE_PARTIAL,
  Prop,
  type PropFlags,
  PropSourceKind,
  Shape,
  TF_INTERSECTION,
  TYPE_ID_BLANK,
  TYPE_ID_NEVER,
  TYPE_ID_STRING,
  TYPE_ID_UNDEFINED,
  TypeDataKind,
  type TypeId,
  equalsPropSource,
  typeIdIsNever,
} from "../types.ts";
import { newPositionSet, positionSetInsert } from "../util.ts";

/** Shorter unions don't use `MemberFacts`. Most unions are short, and there's little to save in them. */
const MIN_MEMBERS_FOR_FACTS: usize = 8;

/**
 * Length of `UnionMembers.recent`. Only a few unions have more members than this, and `task_fact::IS_WALKED_UNION`
 * covers those.
 */
const RECENT_UNION_MEMBERS: usize = 0x200;

/** Flags that, together with `READONLY`, record which accessors a property has. */
const ACCESSOR_KIND: PropFlags = PROP_FLAGS_ACCESSOR | PROP_FLAGS_WRITE_ONLY;

/** A member's contribution to a union property that the member doesn't have. */
const enum MissingKind {
  /**
   * `getApplicableIndexInfoForName` found an index signature. `value` is its type, or for a tuple, the type of the
   * elements after the fixed ones.
   */
  IndexSignature,
  /**
   * The member is the type of an object literal without spreads, so it can't have other properties. It contributes
   * `undefined`.
   */
  ClosedObjectLiteral,
  /** `CheckFlagsReadPartial` */
  ReadPartial,
}
type Missing =
  | { readonly kind: MissingKind.IndexSignature; readonly value: TypeId; readonly isReadonly: boolean }
  | { readonly kind: MissingKind.ClosedObjectLiteral }
  | { readonly kind: MissingKind.ReadPartial };

/** A member's `Missing` value for any ordinary name it doesn't have. */
const enum WhenMissingKind {
  /**
   * Not computed yet. Computing it needs the member's index signatures, and resolving an intersection's index
   * signatures compares its constituents' signatures. That work is deferred until a lookup misses.
   */
  Unknown,
  /**
   * The member is a tuple, has an index signature whose key type isn't `string`, or has one whose type is
   * instantiated on every read.
   */
  DependsOnName,
  Adds,
}
type WhenMissing =
  | { readonly kind: WhenMissingKind.Unknown }
  | { readonly kind: WhenMissingKind.DependsOnName }
  | { readonly kind: WhenMissingKind.Adds; readonly value: Missing };

/**
 * Everything the first loop of `createUnionOrIntersectionProperty` computes about a union member before it uses the
 * name. Every property of the member that has an ordinary name is in `members`.
 */
class MemberFacts implements Value {
  constructor(
    /** `getApparentType` of the member. */
    readonly apparentType: TypeId,
    /** `getReducedApparentType(apparentType)`. `members` are this type's members. */
    readonly reducedApparentType: TypeId,
    readonly members: Members,
    readonly whenMissing: WhenMissing,
  ) {}

  withWhenMissing(value: WhenMissing): MemberFacts {
    "use inline";
    return new MemberFacts(this.apparentType, this.reducedApparentType, this.members, /* whenMissing */ value);
  }
}

/** Type ids can be task-local, so none of this is shared between tasks. */
export class UnionMembers implements Value {
  constructor(
    readonly facts: Inline<Pinned<Vec<MemberFacts>>>,
    /** Maps a member to 1 + the index of its facts in `facts`, or to 0 if it doesn't have facts. */
    readonly factsOf: Inline<Pinned<TypeNumbers>>,
    /**
     * Recently visited members without facts, each stored at its id modulo the length. A member that is found here on
     * its next visit gets facts even if its union is being walked for the first time. Narrowing one union in many ways
     * creates many unions that are each walked only once.
     */
    readonly recent: Inline<Pinned<Vec<TypeId>>>,
    /** True while a caller looks up every name that a union's members have. See `propertyHolderOfMember`. */
    public isListing: boolean,
  ) {}

  static default(): UnionMembers {
    "use inline";
    return new UnionMembers(
      new Vec<MemberFacts>(),
      /* factsOf */ TypeNumbers.default(),
      /* recent */ new Vec<u32>(),
      /* isListing */ false,
    );
  }

  /** Sets `isListing` and returns the previous value. */
  setListing(this: Pinned<UnionMembers>, isListing: boolean): boolean {
    "use inline";
    const old = this.isListing;
    this.isListing = isListing;
    return old;
  }

  withFacts(this: Pinned<UnionMembers>, member: TypeId): MemberFacts | null {
    "use inline";
    const x = this.factsOf.get(member);
    if (x < 1) return null;
    const at = x - 1;
    return at < this.facts.length ? this.facts.room[at] : null;
  }

  factsMut(this: Pinned<UnionMembers>, member: TypeId): One<MemberFacts> | null {
    const x = this.factsOf.get(member);
    if (x < 1) return null;
    const at = x - 1;
    return at < this.facts.length ? oneOf(this.facts.room, at) : null;
  }

  cacheFacts(this: Pinned<UnionMembers>, member: TypeId, facts: MemberFacts): void {
    "use inline";
    const existing = this.factsMut(member);
    if (existing !== null) {
      existing[0] = facts;
      return;
    }
    this.facts.push(facts);
    this.factsOf.set(member, this.facts.length);
  }
}

/** Result of `addMember`. */
class MemberLookup implements Value {
  constructor(
    readonly holder: PropertyHolder,
    /** True if `nonCacheableMark` didn't change while `holder` was computed, so `holder` is safe to cache. */
    readonly isHolderFinal: boolean,
    /**
     * `Some` if the member doesn't have the property. The pair is the member's contribution and a flag that is true if
     * the contribution is safe to cache too.
     */
    readonly missing: [Missing, boolean] | null,
  ) {}
}

/** State shared by every member visit while one union property is built. */
class Walk implements Value {
  constructor(
    public name: SemaAtom,
    /** `skipObjectFunctionPropertyAugment` */
    readonly skipsAugment: boolean,
    readonly isLateBound: boolean,
    readonly usesFacts: boolean,
    /** True if every member of the union has been visited before with `usesFacts` set. */
    readonly wasWalkedBefore: boolean,
    /** Memo for `Checker.isOrdinaryName`, filled on first use. */
    public isOrdinaryName: boolean | null,
    /** True once the name's literal type has been created. */
    public hasLiteralType: boolean,
  ) {}
}

/** Accumulates the results of the first loop of `createUnionOrIntersectionProperty` for a union. */
class UnionPropertyBuilder implements Value {
  constructor(
    /** The first entry is `singleProp`. */
    readonly propSet: Inline<Pinned<Vec<Pinned<Prop>>>>,
    /** `Prop.fxHashWithoutLists` of every entry in `propSet`. Empty until `propSet` reaches `LONG_PROP_LIST`. */
    readonly propHashes: Inline<Pinned<HashSet<u64, typeof OfU644>>>,
    /**
     * Symbols seen in earlier members. Mirrors `prop != singleProp` and `propSet.Add(prop)`, so a symbol that many
     * members inherit is processed only once.
     */
    readonly symbols: Inline<Pinned<Vec<[Pinned<Prop> | null, MapperId]>>>,
    /** Everything in `symbols`, plus the symbols added after it filled up. */
    readonly moreSymbols: Inline<Pinned<HashSet<[Pinned<Prop> | null, MapperId], typeof OfMaybeTypesPropAndU32>>>,
    /** `indexTypes`. It's only passed to `getUnionType`, so duplicates are dropped. */
    readonly indexTypes: Inline<Pinned<Vec<TypeId>>>,
    public mergedInstantiations: boolean,
    public flags: PropFlags,
    public isPublic: boolean,
    /** Apparent type of the member that has `singleProp`. */
    public firstOwner: TypeId,
  ) {}

  static new(containingType: TypeId): UnionPropertyBuilder {
    "use inline";
    return new UnionPropertyBuilder(
      /* propSet */ new Vec<Pinned<Prop>>(64),
      /* propHashes */ HashSet.default2(OfU644),
      /* symbols */ new Vec<[Pinned<Prop> | null, u32]>(128),
      /* moreSymbols */ HashSet.default2(OfMaybeTypesPropAndU32),
      /* indexTypes */ new Vec<u32>(64),
      /* mergedInstantiations */ false,
      /* flags */ 0,
      /* isPublic */ false,
      /* firstOwner */ containingType,
    );
  }

  /** Returns false if an earlier member already had the symbol. */
  insertSymbol(this: Pinned<UnionPropertyBuilder>, symbol: [Pinned<Prop> | null, MapperId]): boolean {
    if (this.symbols.length < LONG_PROP_LIST) {
      if (this.symbols.all().some(other => other[0] === symbol[0] && other[1] === symbol[1])) return false;
      this.symbols.push(symbol);
      return true;
    }
    if (this.moreSymbols.all.length === 0) {
      for (const value of this.symbols.all()) this.moreSymbols.insert(value);
    }
    return this.moreSymbols.insert(symbol);
  }

  /** True if `prop` isn't in `propSet` yet. The caller must then push it. */
  isNewProp(this: Pinned<UnionPropertyBuilder>, prop: Pinned<Prop>): boolean {
    if (this.propSet.length < LONG_PROP_LIST) return !this.propSet.all().some(other => other.equals(prop));
    if (this.propHashes.all.length === 0) {
      for (const item of this.propSet.all()) {
        const value = item.fxHashWithoutLists();
        this.propHashes.insert(value);
      }
    }
    // An unseen hash proves that the property is new. On a hash hit, search the list.
    return this.propHashes.insert(prop.fxHashWithoutLists()) || !this.propSet.all().some(other => other.equals(prop));
  }

  /** Records that the next member doesn't have the property. */
  addMissing(this: Pinned<UnionPropertyBuilder>, missing: Missing): void {
    switch (missing.kind) {
      case MissingKind.IndexSignature: {
        const { value, isReadonly } = missing;
        // Only `singleProp` sets these flags, so a member before it has nothing to clear.
        this.flags = (this.flags & ~ACCESSOR_KIND) >>> 0;
        if (isReadonly) this.flags = (this.flags | PROP_FLAGS_READONLY) >>> 0;
        this.addIndexType(value);
        return;
      }
      case MissingKind.ClosedObjectLiteral:
        this.addIndexType(TYPE_ID_UNDEFINED);
        return;
      case MissingKind.ReadPartial:
        this.flags = (this.flags | PROP_FLAGS_READ_PARTIAL) >>> 0;
        return;
    }
  }

  addIndexType(this: Pinned<UnionPropertyBuilder>, ty: TypeId): void {
    "use inline";
    this.flags = (this.flags | PROP_FLAGS_WRITE_PARTIAL) >>> 0;
    if (!this.indexTypes.all().includes(ty)) this.indexTypes.push(ty);
  }
}

/** `getUnionOrIntersectionProperty` for a union. */
export function unionProperty(self: Checker, union: TypeId, name: SemaAtom): Pinned<Prop> | null {
  return unionPropertyEx(self, union, name, false);
}

/**
 * `skipsAugment` is `skipObjectFunctionPropertyAugment`, and `unionProperties` is `propertyCache`. There's no
 * `propertyCacheWithoutFunctionPropertyAugment` because only importing a name from a module with `export =` looks
 * up a union property that way.
 */
export function unionPropertyEx(self: Checker, union: TypeId, name: SemaAtom, skipsAugment: boolean): Pinned<Prop> | null {
  const cached = skipsAugment ? undefined : self.p.unionProperties.lookUp(self.task, [union, name]);
  let holder: TypeId | null;
  if (cached !== undefined) {
    holder = cached;
  } else {
    const scope = beginScope(self);
    const unionProperty = createUnionProperty(self, union, name, skipsAugment);
    let holder2: TypeId | null;
    if (unionProperty !== null) {
      const base = pinned(Shape.newIn());
      holder2 = synth(
        self,
        new Shape(
          base.symbolDeclaredAt,
          base.symbol,
          /* props */ vecFromIterIn2<Pinned<Prop>>([unionProperty]),
          base.call.moved(),
          base.construct.moved(),
          base.index.moved(),
          base.literal,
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
    } else {
      holder2 = null;
    }
    const stored = endScopeByCounters(self, scope);
    if (!(stored instanceof ThrownTaskOpen)) {
      if (!skipsAugment) self.p.unionProperties.insert(self.task, [union, name], holder2, stored);
    }
    holder = holder2;
  }
  if (holder === null) return null;
  const holderData = check_Data(self, holder);
  if (holderData.it.kind === TypeDataKind.Synth) {
    const shape = holderData.it.value;
    return shape.props.length > 0 ? shape.props.room[0] : null;
  }
  return null;
}

/**
 * Returns `CheckFlagsHasNonUniformType` and `CheckFlagsHasLiteralType` for the property that
 * `createUnionOrIntersectionProperty` builds from `props`. A union property stores them in its flags. An
 * intersection property doesn't, because its type is resolved lazily.
 */
function nonUniformAndLiteral(self: Checker, props: Lasting<Pinned<Prop>[]>): PropFlags {
  let flags: PropFlags = 0;
  const firstType = typeOfProp(self, props[0], MAPPER_ID_IDENTITY);
  for (const prop of props) {
    const t = typeOfProp(self, prop, MAPPER_ID_IDENTITY);
    if (t !== firstType) flags = (flags | PROP_FLAGS_HAS_NON_UNIFORM_TYPE) >>> 0;
    // `isLiteralType`, `isPatternLiteralType`
    if (checkerIsBoolean(self, t) || (!typeIdIsNever(t) && isEveryTypeUnit(self, t)) || isPatternLiteral(self, t))
      flags = (flags | PROP_FLAGS_HAS_LITERAL_TYPE) >>> 0;
  }
  return flags;
}

/** The `isUnion` half of `createUnionOrIntersectionProperty`. */
function createUnionProperty(
  self: Checker,
  containingType: TypeId,
  name: SemaAtom,
  skipObjectFunctionPropertyAugment: boolean,
): Pinned<Prop> | null {
  if (!skipObjectFunctionPropertyAugment) {
    const grown = propertyOfGrownUnion(self, containingType, name);
    if (grown !== null) return grown;
  }
  if (!skipObjectFunctionPropertyAugment) {
    const left = propertyOfUnionLessAMember(self, containingType, name);
    if (left !== null) return left;
  }
  const parts = check_Parts(self, containingType);
  const usesFacts = parts.length >= MIN_MEMBERS_FOR_FACTS && !skipObjectFunctionPropertyAugment && areMemberFactsValid(self);
  const walk = pinned(
    new Walk(
      name,
      /* skipsAugment */ skipObjectFunctionPropertyAugment,
      /* isLateBound */ atoms(self).isSymbolName(name),
      usesFacts,
      /* wasWalkedBefore */ usesFacts && !self.taskFacts.add(containingType, IS_WALKED_UNION),
      /* isOrdinaryName */ null,
      /* hasLiteralType */ false,
    ),
  );
  const builder = pinned(UnionPropertyBuilder.new(containingType));
  for (const current of parts) visitMember(self, walk, builder, current);
  return finishUnionProperty(self, builder, containingType, name);
}

function propertyOfUnionLessAMember(self: Checker, union: TypeId, name: SemaAtom): Pinned<Prop> | null {
  const loss = self.unionsLessAMember.lookUp(union);
  if (loss === undefined) return null;
  if (loss.name !== name) return null;
  const holder = self.p.unionProperties.lookUp(self.task, [loss.from, name]);
  if (holder === undefined) return null;
  if (holder === null) return null;
  const holderData = check_Data(self, holder);
  if (holderData.it.kind !== TypeDataKind.Synth) return null;
  const shape = holderData.it.value;
  if (shape.props.length === 0) return null;
  const soFar = shape.props.room[0];
  const source = soFar.source;
  if (source.kind !== PropSourceKind.Intersected) return null;
  const whole = source.first;
  const parts = source.second;
  const ofSomeMembers =
    PROP_FLAGS_PRIVATE |
    PROP_FLAGS_PROTECTED |
    PROP_FLAGS_READ_PARTIAL |
    PROP_FLAGS_WRITE_PARTIAL |
    PROP_FLAGS_OPTIONAL |
    PROP_FLAGS_READONLY |
    ACCESSOR_KIND;
  if (
    whole !== loss.from ||
    parts.length !== check_Parts(self, loss.from).length ||
    parts.length !== check_Parts(self, union).length + 1 ||
    parts.length < 3 ||
    (soFar.flags & ofSomeMembers) !== 0 ||
    parts.some(x => (x.flags & ofSomeMembers) !== 0) ||
    valueDeclaration(soFar) !== null ||
    isNumericName(self, name)
  )
    return null;
  const at = loss.at;
  const before = subarray(parts, 0, at);
  const after = subarray(parts, at);
  const flags = soFar.flags;
  const list = pinned(roomy<Pinned<Prop>>(0));
  for (const item of before) list.push(item.cloneIn());
  for (let i = 1; i < after.length; i++) list.push(after[i].cloneIn());
  const prop = pinned(
    new Prop(
      name,
      flags,
      { kind: PropSourceKind.Intersected, first: union, second: list.all() },
      MAPPER_ID_IDENTITY,
      /* nameType */ TYPE_ID_BLANK,
    ),
  );
  setModifiersOfValueDeclaration(self, prop);
  return prop;
}

/**
 * The property `name` of a union that has grown by a member (`Growth`), made of that property of the union it has grown
 * from, where each member has a public property of its own, and so has the new one. It's what the two loops of
 * `createUnionOrIntersectionProperty` make: they find nothing new about the other members. `null`: they make it.
 */
function propertyOfGrownUnion(self: Checker, union: TypeId, name: SemaAtom): Pinned<Prop> | null {
  const growth = self.grownUnions.lookUp(union);
  if (growth === undefined) return null;
  const key = growth.from;
  const holder = self.p.unionProperties.lookUp(self.task, [key, name]);
  if (holder === undefined) return null;
  if (holder === null) return null;
  const holderData = check_Data(self, holder);
  if (holderData.it.kind !== TypeDataKind.Synth) return null;
  const shape = holderData.it.value;
  if (shape.props.length === 0) return null;
  const soFar = shape.props.room[0];
  const source = soFar.source;
  if (source.kind !== PropSourceKind.Intersected) return null;
  const whole = source.first;
  const parts = source.second;
  const other = PROP_FLAGS_PRIVATE | PROP_FLAGS_PROTECTED | PROP_FLAGS_READ_PARTIAL | PROP_FLAGS_WRITE_PARTIAL;
  // The first member has `singleProp`.
  if (
    whole !== growth.from ||
    growth.at === 0 ||
    parts.length !== check_Parts(self, growth.from).length ||
    (soFar.flags & other) !== 0 ||
    valueDeclaration(soFar) !== null ||
    isNumericName(self, name)
  )
    return null;
  const walk = pinned(
    new Walk(
      name,
      /* skipsAugment */ false,
      /* isLateBound */ atoms(self).isSymbolName(name),
      /* usesFacts */ false,
      /* wasWalkedBefore */ false,
      /* isOrdinaryName */ null,
      /* hasLiteralType */ false,
    ),
  );
  const builder = pinned(UnionPropertyBuilder.new(union));
  if (addMember(self, walk, builder, growth.added) === null) return null;
  if (builder.propSet.length !== 1 || builder.indexTypes.length !== 0 || (builder.flags & other) !== 0) return null;
  const added = builder.propSet.length > 0 ? builder.propSet.pop() : null;
  if (added === null) return null;
  const single = parts[0];
  if (
    equalsPropSource(single.source, added.source) ||
    isSameUninstantiatedMember(self, single, added) ||
    parts.some(other => other.equals(added))
  )
    return null;
  let flags: PropFlags = (soFar.flags | (builder.flags & (PROP_FLAGS_OPTIONAL | PROP_FLAGS_READONLY))) >>> 0;
  const x = (added.flags & PROP_FLAGS_ACCESSOR) !== 0;
  const x2 = (single.flags & PROP_FLAGS_ACCESSOR) !== 0;
  if (
    (x ? (added.flags & (ACCESSOR_KIND | PROP_FLAGS_READONLY)) >>> 0 : 0) !==
    (x2 ? (single.flags & (ACCESSOR_KIND | PROP_FLAGS_READONLY)) >>> 0 : 0)
  )
    flags = (flags & ~ACCESSOR_KIND) >>> 0;
  typeAndWriteTypeOfProp(self, added);
  const firstAndAdded = pinned(single.cloneIn());
  const other2 = nonUniformAndLiteral(self, [firstAndAdded, added]);
  flags = (flags | other2) >>> 0;
  const at = growth.at;
  const before = subarray(parts, 0, at);
  const after = subarray(parts, at);
  const list = pinned(roomy<Pinned<Prop>>(0));
  for (const item of before) list.push(item.cloneIn());
  for (const item of [added] as const) list.push(item);
  for (const item of after) list.push(item.cloneIn());
  const prop = pinned(
    new Prop(
      name,
      /* flags */ flags,
      { kind: PropSourceKind.Intersected, first: union, second: list.all() },
      MAPPER_ID_IDENTITY,
      /* nameType */ TYPE_ID_BLANK,
    ),
  );
  setModifiersOfValueDeclaration(self, prop);
  return prop;
}

/** True if a full lookup would match the cached facts, given the computations currently in progress. */
function areMemberFactsValid(self: Checker): boolean {
  "use inline";
  // Looking a name up in an intersection that is being reduced creates its properties a second time. See
  // `reduceApparentTypeOfIntersectionInProgress`.
  const all = self.neverInProgress.all();
  // While `unresolvedMembers` is non-empty, `members` omits a type reference's inherited members.
  return self.unresolvedMembers.length === 0 && !all.some(x => self.taskFacts.has(x, IS_IN_MEMBER_FACTS));
}

/**
 * True if a member's `Missing` value for this name can be reused for other names. Object types must never inherit
 * the name from `Object` or `Function`, and the name must not be late-bound or numeric, because then an index
 * signature's key type decides if the signature applies.
 */
function isOrdinaryName(self: Checker, walk: Pinned<Walk>): boolean {
  const { name, isLateBound } = walk;
  if (walk.isOrdinaryName === null) walk.isOrdinaryName = isOrdinary(self, name, isLateBound);
  return walk.isOrdinaryName;
}

/** `isLateBound` must be `Atoms.isSymbolName(name)`. */
function isOrdinary(self: Checker, name: SemaAtom, isLateBound: boolean): boolean {
  "use inline";
  return atomIsSome(name) && !isLateBound && !isNumericName(self, name) && isNeverInherited(self, name);
}

/**
 * True if a lookup in the member `current`, whose facts are `facts`, can only find the properties in
 * `facts.members`. The member must be an object type, which is its own apparent type, without index signatures.
 */
function hasOnlyItsProperties(self: Checker, current: TypeId, facts: MemberFacts): boolean {
  const shape = facts.members.resolved.shape;
  return (
    (checkerFlags(self, current) & OBJECT) !== 0 &&
    facts.apparentType === current &&
    facts.reducedApparentType === current &&
    shape.getPropertiesOf() === null &&
    shape.index.length === 0
  );
}

/**
 * For `getTypeOfPropertyOfContextualType`. Returns the members of `union` to search for the property `name`, or
 * `null` to search all of them.
 *
 * A skipped member passes `hasOnlyItsProperties`, and `name`, which is ordinary, isn't one of those properties.
 * So the member doesn't have the property, doesn't inherit it, and doesn't have an applicable index signature.
 * Checking that only reads the member's stored members and resolves nothing, so skipping the member isn't
 * observable.
 */
export function membersToSearchForContext(self: Checker, union: TypeId, name: SemaAtom): Pinned<Vec<u64>> | null {
  const parts = check_Parts(self, union);
  // Members only get facts while a union property is built. If that never happened for this union, looking up
  // each member's facts isn't worth it.
  if (
    parts.length < MIN_MEMBERS_FOR_FACTS ||
    !self.taskFacts.has(union, IS_WALKED_UNION) ||
    !areMemberFactsValid(self) ||
    !isOrdinary(self, name, atoms(self).isSymbolName(name))
  )
    return null;
  const toSearch = pinned(newPositionSet(parts.length));
  for (let at = 0; at < parts.length; at++) {
    const member = parts[at];
    const facts = self.unionMembers.withFacts(member);
    const lacksIt = facts !== null && hasOnlyItsProperties(self, member, facts) && facts.members.resolved.prop(name) === null;
    if (!lacksIt) positionSetInsert(toSearch, at);
  }
  return toSearch;
}

/** One iteration of the first loop of `createUnionOrIntersectionProperty`, for the member `current`. */
function visitMember(self: Checker, walk: Pinned<Walk>, builder: Pinned<UnionPropertyBuilder>, current: TypeId): void {
  // Only object types and intersections can have facts.
  const mayHaveFacts = walk.usesFacts && (checkerFlags(self, current) & (OBJECT | TF_INTERSECTION)) !== 0;
  const facts = mayHaveFacts ? self.unionMembers.withFacts(current) : null;
  if (facts === null) {
    const lookup = addMember(self, walk, builder, current);
    if (mayHaveFacts && lookup !== null && (walk.wasWalkedBefore || wasRecentlyVisited(self, current)))
      cacheMemberFacts(self, walk, current, lookup);
    return;
  }
  const { apparentType: t, members } = facts;
  const prop = members.resolved.prop(walk.name);
  if (prop !== null) {
    const symbol = identityOfOwnProperty(self, facts.reducedApparentType, prop);
    addMemberProperty(self, builder, t, [symbol, prop], members.mapper);
    return;
  }
  if (!isOrdinaryName(self, walk)) {
    addMember(self, walk, builder, current);
    return;
  }
  const factsWhenMissing = facts.whenMissing;
  let missing: Missing;
  switch (factsWhenMissing.kind) {
    case WhenMissingKind.Adds: {
      const factsWhenMissingMissing = factsWhenMissing.value;
      // `getApplicableIndexInfoForName` creates the name's literal type.
      if (!walk.hasLiteralType && factsWhenMissingMissing.kind === MissingKind.IndexSignature) {
        stringLiteral(self, walk.name, false);
        walk.hasLiteralType = true;
      }
      missing = factsWhenMissingMissing;
      break;
    }
    case WhenMissingKind.DependsOnName:
      missing = missingFromMember(self, t, walk.name, false);
      break;
    case WhenMissingKind.Unknown: {
      const before = nonCacheableMark(self);
      const missing2 = missingFromMember(self, t, walk.name, false);
      const cacheableMark = nonCacheableMark(self);
      if (cacheableMark[0] === before[0] && cacheableMark[1] === before[1]) {
        const whenMissing = checkerWhenMissing(self, facts.reducedApparentType, missing2);
        const facts2 = self.unionMembers.factsMut(current);
        if (facts2 !== null) facts2[0] = facts2[0].withWhenMissing(whenMissing);
      }
      missing = missing2;
      break;
    }
  }
  builder.addMissing(missing);
}

/** True if `current` was already in `UnionMembers.recent`. Inserts it either way. */
function wasRecentlyVisited(self: Checker, current: TypeId): boolean {
  "use inline";
  const recent = self.unionMembers.recent;
  if (recent.length === 0) recent.resize(RECENT_UNION_MEMBERS, TYPE_ID_NEVER);
  const at = current % RECENT_UNION_MEMBERS;
  const old = recent.room[at];
  recent.room[at] = current;
  return old === current;
}

/** `lookup` must be the value that `addMember` just returned for `current`. */
function cacheMemberFacts(self: Checker, walk: Pinned<Walk>, current: TypeId, lookup: MemberLookup): void {
  const facts = factsOfMember(self, current, lookup);
  if (facts === null) return;
  let facts2 = facts;
  const missing = lookup.missing;
  if (missing !== null && missing[1]) {
    const missing2 = missing[0];
    if (isOrdinaryName(self, walk)) {
      const next = checkerWhenMissing(self, facts2.reducedApparentType, missing2);
      facts2 = facts2.withWhenMissing(next);
    }
  }
  const all: Lasting<u32[]> = [facts2.apparentType, facts2.reducedApparentType];
  for (const ty of all) if (isIntersection(self, ty)) self.taskFacts.add(ty, IS_IN_MEMBER_FACTS);
  self.unionMembers.cacheFacts(current, facts2);
}

/**
 * Returns `apparentType(ty)` for an intersection or a non-mapped object type, if the answer is already in the
 * type's flags or in a memo, so that reading it computes nothing.
 */
function knownApparentType(self: Checker, ty: TypeId): TypeId | null {
  if (!isIntersection(self, ty) || hasOnlyOwnApparentTypes(self, ty)) return ty;
  return self.apparentTypesOfIntersections.get2(ty);
}

/** Returns `reduced(ty)` for the same kinds of types, under the same condition. */
function knownReducedType(self: Checker, ty: TypeId): TypeId | null {
  if (!mayBeReduced(self, ty) || !isIntersection(self, ty)) return ty;
  const isNever = self.p.neverIntersections.get(self.task, ty);
  if (isNever === null) return null;
  return isNever ? TYPE_ID_NEVER : ty;
}

/**
 * Returns the facts for the union member `current`, with `whenMissing` still `Unknown`. Returns `null` if this
 * kind of type needs more work on every lookup, or if some of its data isn't final.
 */
function factsOfMember(self: Checker, current: TypeId, lookup: MemberLookup): MemberFacts | null {
  const holder = lookup.holder;
  if (holder.kind !== PropertyHolderKind.Members) return null;
  const { first: apparent, second: members } = holder;
  const holds =
    !lookup.isHolderFinal ||
    holdsFor(check_Data(self, current), data => !(isPlainObjectType(self, current) || data.it.kind === TypeDataKind.Intersection));
  if (holds || isDeferred(self, current)) return null;
  const t = knownApparentType(self, current);
  if (t === null) return null;
  const it = check_Data(self, t).it;
  const isRebuiltEveryTime = it.kind === TypeDataKind.Intersection && it.value.some(x => intersectionMemberHasOtherApparentType(self, x));
  // `isApparentTypeOfIntersectionNever` rebuilds this kind of intersection on every call.
  const data = check_Data(self, t);
  let plainObjectType = isPlainObjectType(self, t);
  if (!plainObjectType) plainObjectType = data.it.kind === TypeDataKind.Intersection;
  if (!plainObjectType || isRebuiltEveryTime) return null;
  const reducedType = knownReducedType(self, t);
  if (reducedType === null) return null;
  if (reducedType !== t) return null;
  const apparentTypeOfReduced = knownApparentType(self, t);
  if (apparentTypeOfReduced === null) return null;
  // The kinds that `knownApparentType` and `knownReducedType` support. Any other kind's apparent type is
  // recomputed every time, from a base constraint, by instantiating a mapped type, or by resolving a global type.
  const apparentTypeOfReducedData = check_Data(self, apparentTypeOfReduced);
  if (!(isPlainObjectType(self, apparentTypeOfReduced) || apparentTypeOfReducedData.it.kind === TypeDataKind.Intersection)) return null;
  const typeId = knownReducedType(self, apparentTypeOfReduced);
  if (typeId === null) return null;
  if (typeId !== apparent) return null;
  // `isTypeOnlyMember`: a module's object type can list a property that a lookup must not find.
  const apparentData = check_Data(self, apparent);
  if (
    apparentData.it.kind === TypeDataKind.Anon &&
    (apparentData.it.origin.kind === OriginKind.Module || apparentData.it.origin.kind === OriginKind.Namespace)
  )
    return null;
  // Members that aren't stored are replaced later and don't outlive the file.
  const stored = resolvedMembers(self, apparent);
  if (stored === null) return null;
  if (
    stored.resolved !== members.resolved ||
    stored.mapper !== members.mapper ||
    self.neverInProgress.all().includes(t) ||
    self.neverInProgress.all().includes(apparent)
  )
    return null;
  return new MemberFacts(/* apparentType */ t, apparent, members, { kind: WhenMissingKind.Unknown });
}

/**
 * Returns `MemberFacts.whenMissing` for a member whose `reducedApparentType` is `apparent`. `missing` is the
 * value that `missingFromMember` just returned for an ordinary name. The result is `Adds(missing)` if
 * `missingFromMember` would return that value for every ordinary name without computing anything.
 */
function checkerWhenMissing(self: Checker, apparent: TypeId, missing: Missing): WhenMissing {
  const apparentData = check_Data(self, apparent);
  const object = apparentData.it.kind === TypeDataKind.Intersection ? self.p.intersectionObjects.get(self.task, apparent) : apparent;
  const members = object !== null ? resolvedMembers(self, object) : null;
  if (members === null) return { kind: WhenMissingKind.Unknown };
  const shape = members.resolved.shape;
  // `instantiate` counts its calls and fails past a limit, so skipping a call is observable.
  const holds = shape.getPropertiesOf() === null && check_Data(self, apparent).it.kind !== TypeDataKind.Tuple;
  const isNameIndependent =
    holds &&
    shape.index.every(
      x =>
        x.key === TYPE_ID_STRING &&
        (members.mapper === MAPPER_ID_IDENTITY || checkerTypes(self).instantiationClass(x.value) === InstantiationClass.Unchanged),
    );
  if (isNameIndependent) return { kind: WhenMissingKind.Adds, value: missing };
  return { kind: WhenMissingKind.DependsOnName };
}

/**
 * The slow path of `visitMember`, which doesn't use facts. Returns `null` if the member doesn't contribute to the
 * property.
 */
function addMember(self: Checker, walk: Pinned<Walk>, builder: Pinned<UnionPropertyBuilder>, current: TypeId): MemberLookup | null {
  const before = nonCacheableMark(self);
  const t = apparentType(self, current);
  // An intersection's apparent type is `never` if a member's apparent type is `never`, e.g. a conditional type
  // with that constraint.
  if (isErrorType(self, t) || typeIdIsNever(t) || isApparentTypeOfIntersectionNever(self, t)) return null;
  const holder = apparentTypeOrTypeVariable(self, current, t);
  const holder2 = propertyHolderOfMember(self, holder, self.unionMembers.isListing);
  const cacheableMark = nonCacheableMark(self);
  const isHolderFinal = cacheableMark[0] === before[0] && cacheableMark[1] === before[1];
  const property = propertyOfHolder(self, holder2, walk.name, walk.skipsAugment);
  let missing: [Missing, boolean] | null;
  if (property !== null) {
    const [prop, mapper] = property;
    const symbol = identityOfFoundProperty(self, holder2, prop);
    addMemberProperty(self, builder, t, [symbol, prop], mapper);
    missing = null;
  } else {
    const before = nonCacheableMark(self);
    const missing2 = missingFromMember(self, t, walk.name, walk.isLateBound);
    builder.addMissing(missing2);
    const cacheableMark = nonCacheableMark(self);
    missing = [missing2, cacheableMark[0] === before[0] && cacheableMark[1] === before[1]];
  }
  return new MemberLookup(holder2, isHolderFinal, missing);
}

/**
 * Records that the member whose apparent type is `t` has `prop`. `symbol` is the result of
 * `identityOfOwnProperty`.
 */
function addMemberProperty(
  self: Checker,
  builder: Pinned<UnionPropertyBuilder>,
  t: TypeId,
  given: [Pinned<Prop> | null, Pinned<Prop>],
  mapper: MapperId,
): void {
  const [symbol, prop] = given;
  const access = PROP_FLAGS_PRIVATE | PROP_FLAGS_PROTECTED;
  if (!builder.insertSymbol([symbol, mapper])) return;
  const prop2 = pinned(prop.cloneIn());
  instantiateProp(self, prop2, mapper);
  // `prop.Flags&SymbolFlagsClassMember`: variables of a module or of `globalThis` are ignored.
  const source = prop2.source;
  if (!(source.kind === PropSourceKind.Symbol && !isMemberSymbol(self, source.value)))
    builder.flags = (builder.flags | (prop2.flags & PROP_FLAGS_OPTIONAL)) >>> 0;
  builder.flags = (builder.flags | (prop2.flags & (PROP_FLAGS_READONLY | access))) >>> 0;
  builder.isPublic ||= (prop2.flags & access) === 0;
  if (builder.propSet.length === 0) {
    builder.firstOwner = t;
    builder.flags = (builder.flags | (prop2.flags & ACCESSOR_KIND)) >>> 0;
    builder.propSet.push(prop2);
    return;
  }
  const single = builder.propSet.room[0];
  // `prop == singleProp`
  if (isSameUninstantiatedMember(self, single, prop2)) return;
  const x = (prop2.flags & PROP_FLAGS_ACCESSOR) !== 0;
  const x2 = (single.flags & PROP_FLAGS_ACCESSOR) !== 0;
  if (
    (x ? (prop2.flags & (ACCESSOR_KIND | PROP_FLAGS_READONLY)) >>> 0 : 0) !==
    (x2 ? (single.flags & (ACCESSOR_KIND | PROP_FLAGS_READONLY)) >>> 0 : 0)
  )
    builder.flags = (builder.flags & ~ACCESSOR_KIND) >>> 0;
  // `isInstantiation`: instantiations of the same property that `compareProperties` considers equal count as one
  // property.
  const isSame = equalsPropSource(single.source, prop2.source) && compareProperties(self, single, prop2);
  if (isSame) {
    const source = single.source;
    let mergedInstantiations: boolean = false;
    if (source.kind === PropSourceKind.Symbol) {
      const sourceSymbol = source.value;
      const sym = self.files.parentOfSymbol(sourceSymbol);
      if (sym !== null && pinned(localTypeParamsOfSymbol(self, sym)).length !== 0) mergedInstantiations = true;
    }
    builder.mergedInstantiations = mergedInstantiations;
    // `prop.Flags&SymbolFlagsAccessor`: a property with only a getter is read-only.
    return;
  }
  if (builder.isNewProp(prop2)) builder.propSet.push(prop2);
}

/**
 * Returns the contribution of a member with apparent type `t` to the union's property `name`, which the member
 * doesn't have.
 */
function missingFromMember(self: Checker, t: TypeId, name: SemaAtom, isLateBound: boolean): Missing {
  const members = membersForIndexInfos(self, t);
  const indexInfo = members !== null && !isLateBound ? applicableIndexInfoForName(self, members, name) : null;
  if (indexInfo !== null) {
    return { kind: MissingKind.IndexSignature, value: beyondFixedElements(self, t) ?? indexInfo.value, isReadonly: indexInfo.readonly };
  }
  if (isClosedObjectLiteralType(self, t)) return { kind: MissingKind.ClosedObjectLiteral };
  return { kind: MissingKind.ReadPartial };
}

/** The rest of `createUnionOrIntersectionProperty`, after its first loop. */
function finishUnionProperty(
  self: Checker,
  builder: Pinned<UnionPropertyBuilder>,
  containingType: TypeId,
  name: SemaAtom,
): Pinned<Prop> | null {
  const propSet = pinned(builder.propSet.moved());
  const indexTypes = pinned(builder.indexTypes.moved());
  const mergedInstantiations = builder.mergedInstantiations;
  let flags: PropFlags = builder.flags;
  const { isPublic, firstOwner } = builder;
  const access = PROP_FLAGS_PRIVATE | PROP_FLAGS_PROTECTED;
  const isPartial = (flags & (PROP_FLAGS_READ_PARTIAL | PROP_FLAGS_WRITE_PARTIAL)) !== 0;
  // "No property was found, or, in a union, a property has a private or protected declaration in one constituent,
  // but is missing or has a different declaration in another constituent."
  if (
    propSet.length === 0 ||
    ((propSet.length > 1 || isPartial) && (flags & access) !== 0 && !(propSet.length > 1 && hasCommonDeclaration(propSet.all())))
  )
    return null;
  if (propSet.length === 1 && !isPartial) {
    // There's only one distinct property, so the union reuses it. An intersection property gets its two flags
    // here. See `nonUniformAndLiteral`.
    const single = propSet.length > 0 ? propSet.pop() : null;
    if (single === null) return null;
    const source = single.source;
    if (source.kind === PropSourceKind.Intersected) {
      const of = source.first;
      const props = source.second;
      if (isIntersection(self, of)) {
        const other = nonUniformAndLiteral(self, props);
        single.flags = (single.flags | other) >>> 0;
      }
    }
    // `links.writeType` of `singleProp`'s clone.
    if (mergedInstantiations) writeTypeOfProp(self, single, MAPPER_ID_IDENTITY);
    return single;
  }
  for (const prop of propSet.all()) typeAndWriteTypeOfProp(self, prop);
  const other = nonUniformAndLiteral(self, propSet.all());
  flags = (flags | other) >>> 0;
  const optionality = PROP_FLAGS_OPTIONAL | PROP_FLAGS_WITHOUT_OPTIONALITY;
  if ((flags & PROP_FLAGS_OPTIONAL) !== 0 && propSet.all().every(x => (x.flags & optionality) >>> 0 !== PROP_FLAGS_OPTIONAL))
    flags = (flags | PROP_FLAGS_WITHOUT_OPTIONALITY) >>> 0;
  // `links.nameType`
  if (isNumericName(self, name)) {
    const ty = keyTypeOfProps(self, firstOwner, propSet.all());
    if (ty !== null && isStringLike(self, ty)) flags = (flags | PROP_FLAGS_STRING_NAME) >>> 0;
  }
  // `getDeclarationModifierFlagsFromSymbol`: private if any is private, else public if any is public, else
  // protected.
  if ((flags & PROP_FLAGS_PRIVATE) !== 0 || isPublic) flags = (flags & ~PROP_FLAGS_PROTECTED) >>> 0;
  for (const indexType of indexTypes.all()) {
    propSet.push(
      new Prop(
        name,
        PROP_FLAGS_WRITE_PARTIAL,
        { kind: PropSourceKind.Type, value: indexType },
        MAPPER_ID_IDENTITY,
        /* nameType */ TYPE_ID_BLANK,
      ),
    );
  }
  const prop = pinned(
    new Prop(
      name,
      flags,
      { kind: PropSourceKind.Intersected, first: containingType, second: checkerListOf(self, propSet) },
      MAPPER_ID_IDENTITY,
      /* nameType */ TYPE_ID_BLANK,
    ),
  );
  setModifiersOfValueDeclaration(self, prop);
  return prop;
}

/** `compareProperties(sourceProp, targetProp, compareTypesEqual)` */
function compareProperties(self: Checker, source: Pinned<Prop>, target: Pinned<Prop>): boolean {
  if (source.equals(target)) return true;
  const access = PROP_FLAGS_PRIVATE | PROP_FLAGS_PROTECTED;
  const accessibility = (source.flags & access) >>> 0;
  if (accessibility !== (target.flags & access) >>> 0) return false;
  if (accessibility !== 0) {
    // `getTargetSymbol`
    if (!equalsPropSource(source.source, target.source)) return false;
  } else if (((source.flags ^ target.flags) & PROP_FLAGS_OPTIONAL) >>> 0 === PROP_FLAGS_OPTIONAL) {
    return false;
  }
  if (isReadonlySymbol(self, source) !== isReadonlySymbol(self, target)) return false;
  // `getNonMissingTypeOfSymbol`
  const ty = typeOfProp(self, source, MAPPER_ID_IDENTITY);
  const source2 = removeMissingType(self, ty, (source.flags & PROP_FLAGS_OPTIONAL) !== 0);
  const ty2 = typeOfProp(self, target, MAPPER_ID_IDENTITY);
  const target2 = removeMissingType(self, ty2, (target.flags & PROP_FLAGS_OPTIONAL) !== 0);
  return source2 === target2;
}

/** `hasCommonDeclaration` */
function hasCommonDeclaration(props: Lasting<Pinned<Prop>[]>): boolean {
  const common = pinned(declaredProperties([props[0]]));
  for (let i = 1; i < props.length; i++) {
    const prop = props[i];
    const other = pinned(declaredProperties([prop]));
    let kept = 0;
    for (let i2 = 0; i2 < common.length; i2++) {
      const declared = common.room[i2];
      if (other.all().some(x => equalsPropSource(x.source, declared.source))) swap(common.room, kept++, i2);
    }
    common.length = kept;
  }
  return common.length !== 0;
}
