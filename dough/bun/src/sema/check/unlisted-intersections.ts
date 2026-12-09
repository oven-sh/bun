"use on demand";
"use among threads";
import { holdsFor } from "../../../rust/core.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { subarray, u64 } from "dough";
import { alloc } from "../../model/alloc/mimalloc-arena.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { OfU32, type SemaAtom } from "../atom.ts";
import type { Checker } from "./flow.ts";
import { beginScope, data } from "./index.ts";
import { type PropInstantiation, instantiationOfProp, propInstantiationApplyTo } from "./instantiate.ts";
import { propertyInType } from "./relate.ts";
import {
  Built,
  FEW,
  Members,
  RECENT_MEMBERS,
  Resolved,
  SharedNames,
  cacheMembers,
  checkerMembers,
  hasStoredMembers,
  membersNotRecent,
  propertiesOfIntersection,
} from "./shape.ts";
import type { Stored } from "./task.ts";
import { MAPPER_ID_IDENTITY, type MapperId, OfTypesTypeId, type Prop, PropSourceKind, Shape, TypeDataKind, type TypeId } from "../types.ts";
import { BitsOfWord, newPositionSet, positionSetContains, positionSetInsert } from "../util.ts";

/**
 * An intersection whose constituents have fewer properties than this is listed immediately. Most intersections are
 * small. Their list is cheap to build, and finding a name in it is faster than a lookup in a table by type followed by
 * one in each constituent.
 */
const MIN_PROPERTIES: usize = 32;

/** A constituent of an intersection, with what `buildIntersectionShape` computed for its properties. */
export class Constituent implements Value {
  constructor(
    /** The type whose entry in `Program.members` is `members`. */
    public queriedType: TypeId,
    public members: Members,
    /**
     * The result of `instantiationOfProp` for each property. Empty if `Members.mapper` is the identity, or if the
     * properties take the mapper as is (`mapperAppliesUnchanged`).
     */
    public instantiations: Lasting<PropInstantiation[]>,
    /** Positions of the properties whose name another constituent also has. See `Unlisted.combined`. */
    readonly shared: Inline<Pinned<Vec<u64>>>,
  ) {}

  moved(): Constituent {
    return new Constituent(this.queriedType, this.members, this.instantiations, this.shared.moved());
  }

  become(this: Pinned<Constituent>, other: Constituent): void {
    this.queriedType = other.queriedType;
    this.members = other.members;
    this.instantiations = other.instantiations;
    this.shared.become(other.shared);
  }

  props(this: Pinned<Constituent>): Lasting<Pinned<Prop>[]> {
    return this.members.resolved.shape.props;
  }

  /** Returns the property at `position`, as `instantiateProp` would produce it. */
  copyOfProperty(this: Pinned<Constituent>, position: usize): Prop {
    const own = pinned(this.props()[position].cloneIn());
    if (position < this.instantiations.length) {
      const instantiation = this.instantiations[position];
      propInstantiationApplyTo(instantiation, own);
    } else if (position >= this.instantiations.length && this.members.mapper !== MAPPER_ID_IDENTITY) {
      own.mapper = this.members.mapper;
    }
    return own.moved();
  }
}

/** True if `instantiationOfProp(prop, mapper)` is `mapper` for each of `props` and computes nothing. */
function mapperAppliesUnchanged(props: Lasting<Pinned<Prop>[]>): boolean {
  const found = props.every(item => {
    const holds =
      item.mapper === MAPPER_ID_IDENTITY &&
      holdsFor(
        item.source,
        source =>
          source.kind === PropSourceKind.Symbol ||
          source.kind === PropSourceKind.Literal ||
          source.kind === PropSourceKind.Intersected ||
          source.kind === PropSourceKind.ReverseMapped,
      );
    return holds;
  });
  return found;
}

/**
 * Sets `Constituent.shared` and returns the number of shared properties. No constituent has the same name twice. For
 * each pair of constituents, the names of the one with fewer properties are looked up in the other.
 */
export function findSharedNames(constituents: Lasting<Constituent[]>): usize {
  for (const constituent of constituents) constituent.shared.become(newPositionSet(constituent.props().length));
  const all = pinned(new Vec<Members>(96));
  all.reserve(constituents.length);
  for (const constituent of constituents) all.push(constituent.members);
  if (all.length > FEW) {
    const names = SharedNames.of(all.all());
    let start: usize = 0;
    for (const end of names.ends.all()) {
      const nameHolders = subarray(names.holders.room, start, end);
      start = end;
      if (nameHolders.length <= 1) continue;
      for (const [at, position] of nameHolders) positionSetInsert(constituents[at].shared, position);
    }
    let start2: usize = 0;
    const namesAll = names.ends.all();
    let sum: usize = 0;
    for (const item of namesAll) {
      const nameHolders = subarray(names.holders.room, start2, item);
      start2 = item;
      if (nameHolders.length <= 1) continue;
      sum += nameHolders.length;
    }
    return sum;
  }
  const end = constituents.length;
  for (let later = 1; later < end; later++) {
    const earlier = subarray(constituents, 0, later);
    const rest = subarray(constituents, later);
    const restLater = rest[0];
    for (const item of earlier) {
      let few: Pinned<Constituent>;
      let many: Pinned<Constituent>;
      if (item.props().length <= restLater.props().length) {
        few = item;
        many = restLater;
      } else {
        few = restLater;
        many = item;
      }
      const props = few.props();
      for (let position = 0; position < props.length; position++) {
        const prop = props[position];
        const other = many.members.resolved.position(prop.name);
        if (other !== null) {
          positionSetInsert(few.shared, position);
          positionSetInsert(many.shared, other);
        }
      }
    }
  }
  let sum: usize = 0;
  for (const constituent of constituents) {
    const all = constituent.shared.all();
    let count = 0;
    for (let part = 0; part < all.length; part++) {
      const word = all[part];
      const iterator: Pinned<BitsOfWord> = new BitsOfWord(word);
      while (iterator.next() !== null) count++;
    }
    sum += count;
  }
  return sum;
}

/** An intersection whose properties aren't listed. */
class Unlisted implements Value {
  constructor(
    readonly constituents: Inline<Pinned<Records<Constituent>>>,
    /**
     * The result of `buildIntersectionShape`: the properties whose name several constituents have, and everything an
     * intersection's members have besides properties.
     */
    public combined: Resolved,
    /** Permission to store the list. */
    public stored: Stored,
    /** The properties looked up so far that only one constituent has. */
    readonly found: Inline<Pinned<HashMap<SemaAtom, Pinned<Prop>, typeof OfU32>>>,
    /** Total number of properties in the constituents. */
    public count: usize,
    /** Number of `propertyOfUnlistedIntersection` calls. */
    public lookups: usize,
  ) {}

  moved(): Unlisted {
    return new Unlisted(this.constituents.moved(), this.combined, this.stored, this.found.moved(), this.count, this.lookups);
  }

  become(this: Pinned<Unlisted>, other: Unlisted): void {
    this.constituents.become(other.constituents);
    this.combined = other.combined;
    this.stored = other.stored;
    this.found.become(other.found);
    this.count = other.count;
    this.lookups = other.lookups;
  }

  swapWith(this: Pinned<Unlisted>, other: Pinned<Unlisted>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  find(this: Pinned<Unlisted>, name: SemaAtom): Pinned<Prop> | null {
    const prop = this.combined.prop(name);
    if (prop !== null) return prop;
    const finish = this.found.lookUp(name);
    if (finish !== undefined) {
      const prop = finish;
      return prop;
    }
    for (const constituent of this.constituents.all()) {
      const position = constituent.members.resolved.position(name);
      if (position === null) continue;
      const copy_ = alloc<Pinned<Prop>>(constituent.copyOfProperty(position));
      this.found.insert(name, copy_);
      return copy_;
    }
    return null;
  }
}

export class UnlistedIntersections implements Value {
  constructor(
    readonly byType: Inline<Pinned<HashMap<TypeId, Pinned<Unlisted>, typeof OfTypesTypeId, Records<Unlisted>>>>,
    /**
     * The last intersection of many constituents that was tested for `never`, if its constituents share the names of
     * more than half of their properties. See `addShared`. Its properties are requested next.
     */
    public sharesMostNames: TypeId | null,
  ) {}

  static default(): UnlistedIntersections {
    return new UnlistedIntersections(HashMap.default2_2(OfTypesTypeId), null);
  }
}

/**
 * Computes what `buildIntersectionShape` needs for the properties in `members`, which are the members of
 * `queriedType`.
 */
export function instantiateConstituent(self: Checker, queriedType: TypeId, members: Members): Constituent {
  const props = members.resolved.shape.props;
  const computesNothing = members.mapper === MAPPER_ID_IDENTITY || mapperAppliesUnchanged(props);
  let instantiations: Lasting<PropInstantiation[]>;
  if (computesNothing) {
    instantiations = [];
  } else {
    const all = pinned(new Vec<PropInstantiation>());
    all.reserve(props.length);
    for (const prop of props) all.push(instantiationOfProp(self, prop, members.mapper));
    instantiations = all.all();
  }
  return new Constituent(queriedType, members, instantiations, /* shared */ new Vec<u64>(64));
}

/** `names`: the names of `ty`'s constituents. */
export function noteNamesOfConstituents(self: Checker, ty: TypeId, names: SharedNames): void {
  let start: usize = 0;
  const all = names.ends.all();
  let sum: usize = 0;
  for (const item of all) {
    const nameHolders = subarray(names.holders.room, start, item);
    start = item;
    if (nameHolders.length <= 1) continue;
    sum += nameHolders.length;
  }
  self.unlistedIntersections.sharesMostNames = sum * 2 > names.holders.length ? ty : null;
}

/**
 * True if the properties of the intersection `whole` may stay in `constituents`, provided their list would be
 * stored.
 */
export function mayStayUnlisted(self: Checker, whole: TypeId, constituents: Lasting<Constituent[]>): boolean {
  let sum: usize = 0;
  for (const constituent of constituents) sum += constituent.props().length;
  // Two same-named properties of one constituent are combined too.
  return (
    sum >= MIN_PROPERTIES &&
    self.unlistedIntersections.sharesMostNames !== whole &&
    constituents.every(x => x.members.resolved.getHasDistinctNames()) &&
    constituents.every(x => hasStoredMembers(self, x.queriedType, x.members))
  );
}

/**
 * Leaves the properties of the intersection `ty` in `constituents`. `combined` and `constituents` are the results
 * of `buildIntersectionShape`. `stored` is the permission to store the list. The result isn't `ty`'s members,
 * and `membersForAName` drops it.
 */
export function leaveUnlisted(
  self: Checker,
  ty: TypeId,
  combined: Pinned<Shape>,
  constituents: Pinned<Records<Constituent>>,
  stored: Stored,
): Built {
  const combined2 = alloc(Resolved.new(combined));
  const all = constituents.all();
  let count: usize = 0;
  for (const item of all) count += item.props().length;
  const unlisted = pinned(
    new Unlisted(constituents.moved(), combined2, stored, /* found */ HashMap.default2(OfU32), count, /* lookups */ 0),
  );
  self.unlistedIntersections.byType.insertRecords(ty, unlisted);
  return new Built(combined2, null);
}

/** Returns the property list of `ty` and the permission to store it, if `leaveUnlisted` left `ty` without a list. */
export function listUnlistedIntersection(self: Checker, ty: TypeId): [Pinned<Shape>, Stored] | null {
  const i = self.unlistedIntersections.byType.find(ty);
  const unlisted: Pinned<Unlisted> | null =
    i !== null ? self.unlistedIntersections.byType.rows.remove_3<Pinned<Unlisted>, Records<Unlisted>, Unlisted>(i) : null;
  if (unlisted === null) return null;
  const shape = pinned(listProperties(unlisted.combined, unlisted.constituents.all()));
  return [shape, unlisted.stored];
}

/**
 * Builds what `buildIntersectionShape` returns when nothing is deferred, from what it returned when
 * `constituents` were left unlisted.
 */
export function listProperties(combined: Resolved, constituents: Lasting<Constituent[]>): Shape {
  let sum: usize = 0;
  for (const constituent of constituents) {
    const x = constituent.props().length;
    const all = constituent.shared.all();
    let count = 0;
    for (let part = 0; part < all.length; part++) {
      const word = all[part];
      const iterator: Pinned<BitsOfWord> = new BitsOfWord(word);
      while (iterator.next() !== null) count++;
    }
    sum += x - count;
  }
  const count = sum + combined.shape.props.length;
  const shape = pinned(Shape.newIn());
  shape.props.reserve(count);
  // A property's position is where the first constituent with that name has it.
  const isListed = pinned(newPositionSet(combined.shape.props.length));
  for (const constituent of constituents) {
    const all = constituent.props();
    for (let position = 0; position < all.length; position++) {
      const prop = all[position];
      if (!positionSetContains(constituent.shared, position)) {
        shape.props.push(constituent.copyOfProperty(position));
      } else {
        const at = combined.position(prop.name);
        if (at !== null && !positionSetContains(isListed, at)) {
          positionSetInsert(isListed, at);
          shape.props.push(combined.shape.props[at].cloneIn());
        }
      }
    }
  }
  shape.call.add(combined.shape.call);
  shape.construct.add(combined.shape.construct);
  shape.propertiesOf = combined.shape.getPropertiesOf();
  return shape.moved();
}

/**
 * `members(ty)` for the intersection `ty`, for a caller that looks up one name in them. Returns `null` if `ty`'s
 * properties aren't listed. Then `propertyOfUnlistedIntersection` finds them.
 */
export function membersForAName(self: Checker, ty: TypeId): Members | null {
  "use inline";
  const recent = self.recentMembers[ty % RECENT_MEMBERS];
  if (recent.ty === ty && self.unresolvedMembers.length === 0) {
    const resolved = recent.resolved;
    if (resolved !== null) return new Members(resolved, recent.mapper);
  }
  return membersForANameNotRecent(self, ty);
}

function membersForANameNotRecent(self: Checker, ty: TypeId): Members | null {
  "use noinline";
  if (self.p.members.get(self.task, ty) !== null) return membersNotRecent(self, ty);
  if (self.unlistedIntersections.byType.find(ty) !== null) return null;
  const tyData = data(self, ty);
  if (tyData.it.kind !== TypeDataKind.Intersection) return membersNotRecent(self, ty);
  const parts = tyData.it.value;
  // `membersOnCacheMiss`
  const scope = beginScope(self);
  const built = propertiesOfIntersection(self, ty, parts, true);
  const members = cacheMembers(self, ty, scope, [built, MAPPER_ID_IDENTITY]);
  if (self.unlistedIntersections.byType.find(ty) !== null) return null;
  return members;
}

/** `propertyOfHolder` for the intersection `ty`, for which `membersForAName` returned `null`. */
export function propertyOfUnlistedIntersection(
  self: Checker,
  ty: TypeId,
  name: SemaAtom,
  skipObjectFunctionPropertyAugment: boolean,
): [Pinned<Prop>, MapperId] | null {
  "use noinline";
  const unlisted = self.unlistedIntersections.byType.lookUp(ty);
  if (unlisted === undefined) return null;
  const found = unlisted.find(name);
  const combined = unlisted.combined;
  unlisted.lookups++;
  // Misses count too, because a union looks up every member's names in all the other members.
  const isLookedUpOften = unlisted.lookups * 4 >= unlisted.count;
  if (isLookedUpOften) checkerMembers(self, ty);
  if (found !== null) return [found, MAPPER_ID_IDENTITY];
  if (skipObjectFunctionPropertyAugment) return null;
  // `combined` doesn't have the name either, but it has the signatures that determine which global types `ty`
  // inherits properties from.
  const members = new Members(combined, MAPPER_ID_IDENTITY);
  return propertyInType(self, ty, members, name);
}

/**
 * True if `prop` is an own property of the intersection `ty`. `propertyOfUnlistedIntersection` has just found
 * it, either there or in a global type whose properties `ty` inherits, and may have listed the properties.
 */
export function isOwnPropertyOfIntersection(self: Checker, ty: TypeId, prop: Pinned<Prop>): boolean {
  const unlisted = self.unlistedIntersections.byType.lookUp(ty);
  if (unlisted !== undefined) {
    return unlisted.found.has(prop.name) || unlisted.combined.prop(prop.name) !== null;
  }
  const tyMembers = checkerMembers(self, ty);
  return tyMembers !== null && tyMembers.resolved.prop(prop.name) !== null;
}
