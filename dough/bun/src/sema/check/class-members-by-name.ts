"use on demand";
"use among threads";
import { Vec, isSameList, pinned } from "../../../rust/vec.ts";
import { typeOfSymbol } from "../../ahead.ts";
import { OfSymAndSym, OfSymAndU32 } from "../../common/manuals.ts";
import { alloc } from "../../model/alloc/mimalloc-arena.ts";
import { Held } from "../../model/held.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { OfU32, type SemaAtom } from "../atom.ts";
import { SYM_FLAGS_CLASS } from "../bind/index.ts";
import { declaredType as declDeclaredType } from "./decl.ts";
import type { Checker } from "./flow.ts";
import { beginScope, checkerFlags, checkerTypes, data, endScope, intern, isUnit, nonCacheableMark, withFreshness } from "./index.ts";
import { hasLinksOfInstantiatedSymbols, mapMapper } from "./instantiate.ts";
import { ThrownTaskOpen } from "./records.ts";
import { propertyInType, reducedApparentTypeAsObject } from "./relate.ts";
import {
  type Builder,
  Composed,
  MemberBinding,
  Members,
  MembersInPlace,
  Resolved,
  baseConstructorTypeOfClass,
  baseTypes,
  buildOriginShape,
  copyForHeir,
  getPropertyOfType,
  inheritsFromTypeArguments,
  isStaticPrivateName,
  propRef,
  resolveDeclaredMembers,
  resolvedMembers,
  resolvedTypeArguments,
  typeArguments,
  typeWithThisArgument,
} from "./shape.ts";
import { OfSym, type Sym } from "../program.ts";
import {
  MAPPER_ID_IDENTITY,
  type MapperId,
  OBJECT,
  OBJECT_FLAGS_COULD_CONTAIN_TYPE_VARIABLES,
  OBJECT_FLAGS_HAS_OTHER_INSTANTIATION,
  OriginKind,
  PROP_FLAGS_OPTIONAL,
  PROP_FLAGS_REGULAR,
  PROP_FLAGS_WIDEN,
  type Prop,
  PropSourceKind,
  TYPE_ID_UNDEFINED,
  TypeDataKind,
  type TypeId,
} from "../types.ts";
import { listDeref } from "../util.ts";

class PlainClass implements Value {
  constructor(
    readonly declared: Resolved,
    readonly base: [Sym, MapperId] | null,
    readonly mapsOnlyThis: boolean,
  ) {}
}

export class ClassMembersByName implements Value {
  constructor(
    public isOn: boolean,
    readonly classes: Inline<Pinned<HashMap<Sym, PlainClass | null, typeof OfSym>>>,
    readonly inherited: Inline<Pinned<HashMap<[Sym, SemaAtom], Pinned<Prop> | null, typeof OfSymAndU32>>>,
    readonly depths: Inline<Pinned<HashMap<Sym, u32, typeof OfSym>>>,
    readonly leastDepthOfName: Inline<Pinned<HashMap<SemaAtom, u32, typeof OfU32>>>,
    readonly withStoredAncestry: Inline<Pinned<HashSet<Sym, typeof OfSym>>>,
    /** (a class, one that stands above it), where every class between has one base type, and that is stored. */
    readonly rowsKnown: Inline<Pinned<HashSet<[Sym, Sym], typeof OfSymAndSym>>>,
    readonly withOnlyThisAllTheWayUp: Inline<Pinned<HashSet<Sym, typeof OfSym>>>,
    readonly withoutPropertiesAllTheWayUp: Inline<Pinned<HashSet<Sym, typeof OfSym>>>,
    readonly firstUnitProperties: Inline<Pinned<HashMap<Sym, [SemaAtom, TypeId] | null, typeof OfSym>>>,
    /** What a class exports itself, and its base constructor type. */
    readonly staticSides: Inline<Pinned<HashMap<Sym, [Resolved, TypeId] | null, typeof OfSym>>>,
  ) {}

  static default(): ClassMembersByName {
    "use inline";
    return new ClassMembersByName(
      /* isOn */ false,
      /* classes */ HashMap.default2(OfSym),
      /* inherited */ HashMap.default2(OfSymAndU32),
      /* depths */ HashMap.default2(OfSym),
      /* leastDepthOfName */ HashMap.default2(OfU32),
      /* withStoredAncestry */ HashSet.default2(OfSym),
      /* rowsKnown */ HashSet.default2(OfSymAndSym),
      /* withOnlyThisAllTheWayUp */ HashSet.default2(OfSym),
      /* withoutPropertiesAllTheWayUp */ HashSet.default2(OfSym),
      /* firstUnitProperties */ HashMap.default2(OfSym),
      /* staticSides */ HashMap.default2(OfSym),
    );
  }
}

export function propertyOfUnlistedClass(
  self: Checker,
  apparent: TypeId,
  name: SemaAtom,
  skipObjectFunctionPropertyAugment: boolean,
): [Pinned<Prop>, MapperId] | null | undefined {
  "use noinline";
  const apparentData = data(self, apparent);
  if (apparentData.it.kind !== TypeDataKind.Ref) {
    if (
      apparentData.it.kind === TypeDataKind.Anon &&
      apparentData.it.origin.kind === OriginKind.ClassStatic &&
      apparentData.it.mapper === MAPPER_ID_IDENTITY
    ) {
      const class_ = apparentData.it.origin.value;
      return propertyOfUnlistedStaticSide(self, apparent, class_, name, skipObjectFunctionPropertyAugment);
    }
    return undefined;
  }
  const target = apparentData.it.target;
  if (resolvedMembers(self, apparent) !== null || !resolvesNoMembers(self)) return undefined;
  if (plainClass(self, target) === null) return undefined;
  const mapper = mapperOfReference(self, apparent, target);
  if (mapper === null) return undefined;
  const prop = memberOfPlainClass(self, target, name);
  if (prop === undefined) return undefined;
  if (prop !== null) return [prop, mapper];
  if (skipObjectFunctionPropertyAugment) return null;
  const targetPlainClass = plainClass(self, target);
  if (targetPlainClass === null) return undefined;
  const resolved = targetPlainClass.declared;
  return propertyInType(self, apparent, new Members(resolved, mapper), name);
}

/**
 * The static side of a class of which no list has been made has what the class exports itself and, under every other
 * name, what its base constructor type has (`addInheritedMembers`). `null` where the list answers: it alone says what
 * a function has besides.
 */
function propertyOfUnlistedStaticSide(
  self: Checker,
  apparent: TypeId,
  class_: Sym,
  name: SemaAtom,
  skipObjectFunctionPropertyAugment: boolean,
): [Pinned<Prop>, MapperId] | null | undefined {
  if (resolvedMembers(self, apparent) !== null || !resolvesNoMembers(self)) return undefined;
  const resolved = exportsOfClass(self, class_);
  if (resolved === null) return undefined;
  const [exports, base] = resolved;
  const prop = exports.prop(name);
  if (prop !== null) return [prop, MAPPER_ID_IDENTITY];
  const flags2 = (checkerFlags(self, base) & OBJECT) !== 0;
  let inherited: [Pinned<Prop>, MapperId] | null;
  if (flags2) inherited = propRef(self, base, name);
  else if (!flags2 && base === TYPE_ID_UNDEFINED) inherited = null;
  else return undefined;
  const prop2 = inherited !== null ? (!isStaticPrivateName(self, inherited[0]) ? inherited : null) : null;
  if (prop2 !== null && prop2[1] === MAPPER_ID_IDENTITY) {
    const prop = prop2[0];
    return [prop, MAPPER_ID_IDENTITY];
  }
  if (prop2 !== null) return undefined;
  return skipObjectFunctionPropertyAugment ? null : undefined;
}

function exportsOfClass(self: Checker, class_: Sym): [Resolved, TypeId] | null {
  const equals = self.classMembersByName.staticSides.lookUp(class_);
  if (equals !== undefined) {
    const known = equals;
    return known;
  }
  const scope = beginScope(self);
  const counters = nonCacheableMark(self);
  const shape = pinned(buildOriginShape(self, { kind: OriginKind.ClassStatic, value: class_ }, MemberBinding.Late, MembersInPlace.Exports));
  const base = baseConstructorTypeOfClass(self, class_);
  if (endScope(self, scope) instanceof ThrownTaskOpen) return null;
  const cacheableMark = nonCacheableMark(self);
  if (!(cacheableMark[0] === counters[0] && cacheableMark[1] === counters[1])) return null;
  const exports = alloc(Resolved.new(shape));
  const known: [Resolved, TypeId] | null = exports.getHasDistinctNames() ? [exports, base] : null;
  self.classMembersByName.staticSides.insert_2(class_, known);
  return known;
}

/**
 * What an unlisted class declares itself, where no class of its row has a signature: its other properties are
 * found by name.
 */
export function declaredByUnlistedClass(self: Checker, ty: TypeId): Members | null {
  const tyData = data(self, ty);
  if (tyData.it.kind !== TypeDataKind.Ref) return null;
  const target = tyData.it.target;
  if (
    !self.classMembersByName.isOn ||
    resolvedMembers(self, ty) !== null ||
    !resolvesNoMembers(self) ||
    !hasOnlyThisAllTheWayUp(self, target)
  )
    return null;
  const targetPlainClass = plainClass(self, target);
  if (targetPlainClass === null) return null;
  const resolved = targetPlainClass.declared;
  const mapper = mapperOfReference(self, ty, target);
  if (mapper === null) return null;
  return new Members(resolved, mapper);
}

/**
 * Whether `source` has every property that the unlisted class `ty` requires. `null` where the class is listed
 * or some class of its row is not plain: then its list answers.
 */
export function hasRequiredPropertiesOfUnlistedClass(self: Checker, source: TypeId, ty: TypeId): boolean | null {
  const tyData = data(self, ty);
  if (tyData.it.kind !== TypeDataKind.Ref) return null;
  const target = tyData.it.target;
  if (
    !self.classMembersByName.isOn ||
    resolvedMembers(self, ty) !== null ||
    !resolvesNoMembers(self) ||
    !hasOnlyThisAllTheWayUp(self, target)
  )
    return null;
  let at = target;
  for (;;) {
    const plain = plainClass(self, at);
    if (plain === null) return null;
    for (const prop of plain.declared.shape.props) {
      if ((prop.flags & PROP_FLAGS_OPTIONAL) !== 0 || getPropertyOfType(self, source, prop.name) !== null) continue;
      // A subclass may redeclare the name, and that declaration is the one in the list.
      const equals = at.equals(target);
      let listed: Pinned<Prop>;
      if (equals) {
        listed = prop;
      } else {
        const member = memberOfPlainClass(self, target, prop.name);
        if (member === undefined) return null;
        if (member === null) return null;
        listed = member;
      }
      if ((listed.flags & PROP_FLAGS_OPTIONAL) === 0) return false;
    }
    const base = plain.base;
    if (base !== null) {
      const base2 = base[0];
      at = base2;
    } else {
      return true;
    }
  }
}

/** The class of `ty`, where its members are found by name and no list of them has been made. */
function unlistedClassOf(self: Checker, ty: TypeId): Sym | null {
  const tyData = data(self, ty);
  if (tyData.it.kind !== TypeDataKind.Ref) return null;
  const target = tyData.it.target;
  const isUnlisted =
    self.classMembersByName.isOn && resolvedMembers(self, ty) === null && resolvesNoMembers(self) && hasOnlyThisAllTheWayUp(self, target);
  return isUnlisted ? target : null;
}

/**
 * `isEmptyObjectType` of an unlisted class: no class of its row declares a property, and a plain class declares nothing
 * else. `null` where its list answers.
 */
export function isEmptyUnlistedClass(self: Checker, ty: TypeId): boolean | null {
  const unlistedClass = unlistedClassOf(self, ty);
  if (unlistedClass === null) return null;
  let at = unlistedClass;
  const heirs = pinned(new Vec<Sym>(64));
  for (;;) {
    if (self.classMembersByName.withoutPropertiesAllTheWayUp.has(at)) break;
    const plain = plainClass(self, at);
    if (plain === null) return null;
    if (plain.declared.shape.props.length !== 0) return false;
    heirs.push(at);
    const plainBase = plain.base;
    if (plainBase === null) break;
    const base = plainBase[0];
    at = base;
  }
  self.classMembersByName.withoutPropertiesAllTheWayUp.extend2Vec(heirs);
  return true;
}

/**
 * `firstUnitProperty` of an unlisted class in whose row no name is declared twice: its list would be what it declares,
 * then the list of the class above. The types are resolved in that order, as far as the list would be gone through, and
 * each class of a row is gone through once. `null` where the list answers: a type that the mapper of an heir may change.
 */
export function firstUnitPropertyOfUnlistedClass(self: Checker, ty: TypeId): [SemaAtom, TypeId] | null | undefined {
  const unlistedClass = unlistedClassOf(self, ty);
  if (unlistedClass === null) return undefined;
  let at = unlistedClass;
  if (hasLinksOfInstantiatedSymbols(self)) return undefined;
  const before = nonCacheableMark(self);
  const isChanged = OBJECT_FLAGS_COULD_CONTAIN_TYPE_VARIABLES | OBJECT_FLAGS_HAS_OTHER_INSTANTIATION;
  const heirs = pinned(new Vec<Sym>(64));
  let found: [SemaAtom, TypeId] | null;
  outer: for (;;) {
    const known = self.classMembersByName.firstUnitProperties.lookUp(at);
    if (known !== undefined) {
      found = known;
      break;
    }
    const plain = plainClass(self, at);
    if (plain === null) return undefined;
    const plainBase = plain.base;
    if (plainBase !== null) {
      const base = plainBase[0];
      for (const prop of plain.declared.shape.props) {
        const member = memberOfPlainClass(self, base, prop.name);
        if (member === undefined) return undefined;
        if (member !== null) return undefined;
      }
    }
    heirs.push(at);
    for (const prop of plain.declared.shape.props) {
      const source = prop.source;
      if (source.kind !== PropSourceKind.Symbol) return undefined;
      const symbol = source.value;
      const declared = typeOfSymbol(self, symbol);
      const cacheableMark = nonCacheableMark(self);
      if (!(before[0] === cacheableMark[0] && before[1] === cacheableMark[1])) return undefined;
      // An instantiation of an object type is an object type.
      if ((checkerFlags(self, declared) & OBJECT) !== 0) continue;
      const isAdjusted = PROP_FLAGS_OPTIONAL | PROP_FLAGS_WIDEN | PROP_FLAGS_REGULAR;
      if ((prop.flags & isAdjusted) !== 0 || (checkerTypes(self).objectFlags(declared) & isChanged) !== 0) return undefined;
      if (isUnit(self, declared)) {
        found = [prop.name, withFreshness(self, declared, false)];
        break outer;
      }
    }
    const base2 = plain.base;
    if (base2 === null) {
      found = null;
      break;
    }
    const base = base2[0];
    at = base;
  }
  const known = self.classMembersByName.firstUnitProperties;
  for (const heir of heirs.all()) known.insert_2(heir, found);
  return found;
}

export function resolvesNoMembers(self: Checker): boolean {
  return (
    self.unresolvedMembers.length === 0 &&
    self.inheriting.length === 0 &&
    self.lateBinding.length === 0 &&
    self.baseTypesSoFar.length === 0 &&
    self.resolvingAtBaseTypes.length === 0 &&
    self.membersResolvedBeforeBaseTypes.length === 0 &&
    self.declaredMembersInProgress.length === 0 &&
    self.declaredIndexInfosInProgress.length === 0 &&
    self.anonymousMembersInPlace.length === 0 &&
    self.mappedTypesInProgress.length === 0 &&
    self.thisTypesInProgress.length === 0
  );
}

function plainClass(self: Checker, class_: Sym): PlainClass | null {
  const known = self.classMembersByName.classes.lookUp(class_);
  if (known !== undefined) {
    return known;
  }
  const scope = beginScope(self);
  const counters = nonCacheableMark(self);
  const plain = computePlainClass(self, class_);
  if (endScope(self, scope) instanceof ThrownTaskOpen) return null;
  const cacheableMark = nonCacheableMark(self);
  if (!(cacheableMark[0] === counters[0] && cacheableMark[1] === counters[1])) return null;
  self.classMembersByName.classes.insert_2(class_, plain);
  return plain;
}

function computePlainClass(self: Checker, class_: Sym): PlainClass | null {
  if ((self.files.flags(class_) & SYM_FLAGS_CLASS) === 0) return null;
  const declaredType = declDeclaredType(self, class_);
  const declaredTypeData = data(self, declaredType);
  if (
    declaredTypeData.it.kind !== TypeDataKind.Ref ||
    inheritsFromTypeArguments(self, class_) ||
    self.p.circularBaseTypes.get(self.task, class_) !== null
  )
    return null;
  const shape = pinned(resolveDeclaredMembers(self, class_));
  let declaresOnlyProperties: boolean = shape.call.length === 0 && shape.construct.length === 0 && shape.index.length === 0;
  if (declaresOnlyProperties) {
    declaresOnlyProperties = shape.props.all().every(x => {
      return x.source.kind === PropSourceKind.Symbol;
    });
  }
  if (!declaresOnlyProperties) return null;
  const declared = alloc<Resolved>(Resolved.new(shape));
  if (!declared.getHasDistinctNames()) return null;
  const all = listDeref<TypeId>(baseTypes(self, class_));
  let base: [Sym, TypeId] | null;
  if (all.length === 0) {
    base = null;
  } else if (all.length === 1) {
    const base2 = all[0];
    const this_ = intern(self, new Held({ kind: TypeDataKind.ThisParam, value: class_ }));
    const base3 = typeWithThisArgument(self, base2, this_);
    const base4 = reducedApparentTypeAsObject(self, base3);
    const base5 = typeWithThisArgument(self, base4, this_);
    const data2 = data(self, base5);
    if (data2.it.kind !== TypeDataKind.Ref) return null;
    const target = data2.it.target;
    if ((self.files.flags(target) & SYM_FLAGS_CLASS) === 0 || target.equals(class_)) return null;
    base = [target, base5];
  } else {
    return null;
  }
  let base2: [Sym, MapperId] | null;
  if (base !== null) {
    const [target, reference] = base;
    const mapper = mapperOfReference(self, reference, target);
    if (mapper === null) return null;
    base2 = [target, mapper];
  } else {
    base2 = null;
  }
  const mapsOnlyThis = typeArguments(self, declaredType).length === 0;
  return new PlainClass(declared, base2, mapsOnlyThis);
}

export function inheritFromPlainClasses(self: Checker, b: Pinned<Builder>, class_: Sym): boolean {
  if (!hasOnlyThisAllTheWayUp(self, class_)) return false;
  const above = pinned(new Vec<[Resolved, u32]>(96));
  let count: usize = 0;
  let at = class_;
  for (;;) {
    const plain = plainClass(self, at);
    if (!(plain !== null && plain.mapsOnlyThis)) return false;
    if (!at.equals(class_)) {
      const listed = listOfPlainClass(self, at);
      const members = listed ?? plain.declared;
      count += members.shape.props.length;
      const last = above.length - 1;
      above.room[last] = [members, above.room[last][1]];
      if (listed !== null) break;
    }
    const plainBase = plain.base;
    if (plainBase === null) break;
    const [base, step] = plainBase;
    let toClass: MapperId;
    if (above.length > 0) {
      const soFar = above.room[above.length - 1][1];
      toClass = mapMapper(self, step, soFar);
    } else {
      toClass = step;
    }
    above.push([plain.declared, toClass]);
    at = base;
  }
  b.reserve(count);
  const all = above.all();
  for (const [members, toClass] of all) {
    const composed = pinned(Composed.new(toClass));
    for (const prop of members.shape.props) {
      if (!b.has(prop.name)) {
        const prop2 = pinned(copyForHeir(self, prop, toClass, composed));
        b.addNew(prop2);
      }
    }
  }
  return true;
}

function hasOnlyThisAllTheWayUp(self: Checker, class_: Sym): boolean {
  const heirs = pinned(new Vec<Sym>(64));
  let at = class_;
  for (;;) {
    if (self.classMembersByName.withOnlyThisAllTheWayUp.has(at)) break;
    const plain = plainClass(self, at);
    if (!(plain !== null && plain.mapsOnlyThis)) return false;
    heirs.push(at);
    const plainBase = plain.base;
    if (plainBase === null) break;
    const base = plainBase[0];
    at = base;
  }
  self.classMembersByName.withOnlyThisAllTheWayUp.extend2Vec(heirs);
  return true;
}

function listOfPlainClass(self: Checker, class_: Sym): Resolved | null {
  const declaredType = declDeclaredType(self, class_);
  const list = self.p.shapes.handle(self.task, declaredType);
  if (list === null) return null;
  return self.p.shapes.at(self.task, list);
}

function mapperOfReference(self: Checker, ty: TypeId, class_: Sym): MapperId | null {
  const declared = declDeclaredType(self, class_);
  if (data(self, declared).it.kind !== TypeDataKind.Ref) return null;
  const params = typeArguments(self, declared);
  const args = typeArguments(self, ty);
  const typeIds = resolvedTypeArguments(self, ty);
  if (!(typeIds !== null && isSameList(typeIds, args, (x, y) => x === y))) return null;
  const at = params.length;
  const this_ = at < args.length ? args[at] : ty;
  const actual = declared === ty ? 0 : Math.min(params.length, args.length);
  const pairs = pinned(new Vec<[u32, u32]>(64));
  const count = Math.min(params.length, args.length);
  const count2 = Math.min(count, actual);
  for (let i = 0; i < count2; i++) {
    const param = params[i];
    const arg = args[i];
    pairs.push([param, arg]);
  }
  pairs.push([intern(self, new Held({ kind: TypeDataKind.ThisParam, value: class_ })), this_]);
  return checkerTypes(self).mapperOf(pairs.all());
}

function depthOfPlainClass(self: Checker, class_: Sym): u32 | null {
  const heirs = pinned(new Vec<Sym>(64));
  let at = class_;
  let x: u32;
  for (;;) {
    const known = self.classMembersByName.depths.lookUp(at);
    if (known !== undefined) {
      x = (known + 1) >>> 0;
      break;
    }
    heirs.push(at);
    const atPlainClass = plainClass(self, at);
    if (atPlainClass === null) return null;
    const base = atPlainClass.base;
    if (base !== null) {
      const base2 = base[0];
      at = base2;
    } else {
      x = 0;
      break;
    }
  }
  let depth: u32 = x;
  const byName = self.classMembersByName;
  while (heirs.length > 0) {
    const heir = heirs.pop();
    byName.depths.insert(heir, depth);
    const byNamePlainClass = byName.classes.rows.values.room[byName.classes.find(heir)!];
    if (byNamePlainClass === null) return null;
    for (const prop of byNamePlainClass.declared.shape.props) {
      const x = byName.leastDepthOfName.findOrInsert(prop.name, depth);
      byName.leastDepthOfName.rows.values.room[x] = Math.min(depth, byName.leastDepthOfName.rows.values.room[x]);
    }
    depth = (depth + 1) >>> 0;
  }
  return (depth - 1) >>> 0;
}

function memberOfPlainClass(self: Checker, class_: Sym, name: SemaAtom): Pinned<Prop> | null | undefined {
  const depth = depthOfPlainClass(self, class_);
  if (depth === null) return undefined;
  const leastDepth = self.classMembersByName.leastDepthOfName.get(name);
  if (leastDepth === null || leastDepth > depth) return null;
  const heirs = pinned(new Vec<[Sym, u32]>(96));
  let at = class_;
  let prop: Pinned<Prop> | null;
  for (;;) {
    const plain = plainClass(self, at);
    if (plain === null) return undefined;
    const prop2 = plain.declared.prop(name);
    if (prop2 !== null) {
      prop = prop2;
      break;
    }
    const k = at;
    const known = self.classMembersByName.inherited.lookUp([k, name]);
    if (known !== undefined) {
      prop = known;
      break;
    }
    const list = listOfPlainClass(self, at);
    if (list !== null) {
      prop = list.prop(name);
      break;
    }
    const plainBase = plain.base;
    if (plainBase === null) {
      prop = null;
      break;
    }
    const [base, mapper] = plainBase;
    heirs.push([at, mapper]);
    at = base;
  }
  let found = prop;
  if (found === null) {
    if (heirs.length !== 0) self.classMembersByName.inherited.insert_2([class_, name], null);
    return null;
  }
  while (heirs.length > 0) {
    const [heir, mapper] = heirs.pop();
    if (found !== null) {
      const composed = pinned(Composed.new(mapper));
      const copy_: Pinned<Prop> = copyForHeir(self, found, mapper, composed);
      found = alloc<Pinned<Prop>>(copy_);
    }
    self.classMembersByName.inherited.insert_2([heir, name], found);
  }
  return found;
}
