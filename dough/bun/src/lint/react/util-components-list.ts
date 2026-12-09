"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, isAsciiDigit, isSame, isText, startsWithText } from "../../../rust/bytes.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { Records, recordsMade, recordsOver } from "../../../rust/records.ts";
import { Pulled, Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { bitOf, int, subarray, u64 } from "dough";
import { parseDecimal } from "../../bun-core/fmt.ts";
import { sortSliceByKey } from "../../collections/index-sort.ts";
import {
  atomEq,
  partsHashOne,
  u32Hash,
  u32TryFromTryFrom,
  u32TryFromWide,
  utilComponentsListAtAndU8CmpOrd2,
} from "../../common/answers.ts";
import { OfBytesAndBooleanAndCowU8s } from "../../common/manuals.ts";
import { Modifier } from "../ast/decl.ts";
import type { List } from "../ast/index.ts";
import { type Node, NodeKind } from "../ast/walk.ts";
import { OfSpanSpan, type Span } from "../span.ts";
import { AncestorMemo } from "../utils/ancestor-memo.ts";
import { estreeParent, estreeSpan, normalize } from "../utils/estree-compat.ts";
import { type Cow, CowKind, OfCowU8s, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { fxBuildHasherBuildHasher } from "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import type { SemaAtom } from "../../sema/atom.ts";

const SPAN_AND_DEPTH_TABLE: Inline<Bytes, 19> = new Uint8Array([0, 3, 1, 3, 5, 2, 2, 4, 2, 2, 4, 2, 2, 2, 2, 2, 2, 2, 2]);

function cloneChildren(children: Children): Children {
  switch (children.kind) {
    case ChildrenKind.None:
      return { kind: ChildrenKind.None };
    case ChildrenKind.Named:
      return { kind: ChildrenKind.Named, value: pinned(children.value.clone()) };
    case ChildrenKind.Union:
      return {
        kind: ChildrenKind.Union,
        value: pinned(recordsOver(recordsMade(children.value.length, i => pinned(children.value.room[i].clone())))),
      };
  }
}

export function atCmp(self: Wide, other: Wide): int {
  "use inline";
  return self.isBelow(other) ? -1 : bitOf(other.isBelow(self));
}

/** `Program:exit` */
export const AT_END: Wide = new Wide(0xffffffffffffffffn, 0xffffffffffffffffn);

/**
 * Of nodes that start together, the longer one is entered first. Of nodes with the same range,
 * the outer one.
 */
export function atEnter(node: Node): Wide {
  const [span, depth]: [Span, u8] = atSpanAndDepth(node);
  return newAt(2n * u64(span.start) + 1n, 0xffffffff - span.end, depth);
}

/** A node that ends where another starts is left before the other is entered. */
export function atExit(node: Node): Wide {
  const [span, depth]: [Span, u8] = atSpanAndDepth(node);
  return newAt(2n * u64(span.end), 0xffffffff - span.start, 255 - depth);
}

/** True if `At.exit` made it. */
export function atIsExit(self: Wide): boolean {
  return self.shr(40).and(new Wide(1n, 0n)).isZero();
}

function newAt(position: u64, tieBreak: u32, depth: u8): Wide {
  "use inline";
  return new Wide(position, 0n)
    .shl(40)
    .or(new Wide(u64(tieBreak), 0n).shl(8))
    .or(new Wide(u64(depth), 0n));
}

/** The range the walk spends inside `node`, and `node`'s depth among nodes with the same range. */
function atSpanAndDepth(node: Node): [Span, u8] {
  const node2 = normalize(node);
  let span: Span;
  if (node2.kind === NodeKind.Class) {
    // ESLint visits decorators as the node's children, even the ones before the node's range.
    span = node2.value.span();
  } else if (node2.kind === NodeKind.Param) {
    span = node2.value.span();
  } else {
    span = estreeSpan(node2);
  }
  const depth = SPAN_AND_DEPTH_TABLE[node2.kind];
  return [span, depth];
}

/** An item popped from a `Queue`. */
export class Event implements Value {
  constructor(
    readonly at: Wide,
    readonly rank: u8,
    readonly node: Node,
  ) {}
}

/** Nodes waiting for a listener call, each with the point in the walk when it's due. */
export class Queue implements Value {
  constructor(
    readonly events: Inline<Pinned<Vec<Event>>>,
    /** Number of `events` already popped. */
    public popped: usize,
    public isSorted: boolean,
  ) {}

  moved(): Queue {
    return new Queue(this.events.moved(), this.popped, this.isSorted);
  }

  static default(): Queue {
    return new Queue(new Vec<Event>(), 0, false);
  }

  /**
   * Among events due at the same point, the lower `rank` comes first, like the earlier rule
   * passed to upstream's `mergeRules`. Within a rank, events keep their push order.
   */
  push(this: Pinned<Queue>, at: Wide, rank: u8, node: Node): void {
    "use inline";
    this.events.push(new Event(at, rank, node));
    this.isSorted = false;
  }

  /** Pops the next event due at or before `at`. Sorts first if there was a `push` since the last call. */
  popUntil(this: Pinned<Queue>, at: Wide): Event | null {
    if (!this.isSorted) {
      if (this.popped > this.events.length) return null;
      const waiting = subarray(this.events.room, this.popped, this.events.length);
      sortSliceByKey(waiting, (it: Event): [Wide, u8] => [it.at, it.rank], utilComponentsListAtAndU8CmpOrd2);
      this.isSorted = true;
    }
    const at2 = this.popped;
    if (at2 >= this.events.length) return null;
    const next = this.events.room[at2];
    if (atCmp(next.at, at) > 0) return null;
    this.popped++;
    return next;
  }
}

/** `type` of a declared prop type. */
export const enum PropTypeKind {
  Shape,
  Exact,
  Object,
  Union,
}

export function childrenDefault(): Children {
  return { kind: ChildrenKind.None };
}

/** `children` of a declared prop type. */
export const enum ChildrenKind {
  None,
  Named,
  Union,
}
export type Children =
  | { readonly kind: ChildrenKind.None }
  | { readonly kind: ChildrenKind.Named; readonly value: Pinned<DeclaredPropTypes> }
  | { readonly kind: ChildrenKind.Union; readonly value: Pinned<Records<DeclaredPropType>> };

/**
 * The result of `buildReactDeclarationTypes` and `DeclarePropTypesForTSTypeAnnotation`. The
 * default is `{}`, which accepts everything.
 */
export class DeclaredPropType implements Value {
  constructor(
    public kind: PropTypeKind | null,
    public children: Children,
    public fullName: Cow<Bytes, Pinned<Buf>> | null,
    public name: Cow<Bytes, Pinned<Buf>> | null,
    public node: Node | null,
    public isRequired: boolean | null,
  ) {}

  moved(): DeclaredPropType {
    return new DeclaredPropType(this.kind, this.children, this.fullName, this.name, this.node, this.isRequired);
  }

  become(this: Pinned<DeclaredPropType>, other: DeclaredPropType): void {
    this.kind = other.kind;
    this.children = other.children;
    this.fullName = other.fullName;
    this.name = other.name;
    this.node = other.node;
    this.isRequired = other.isRequired;
  }

  clone(this: Pinned<DeclaredPropType>): DeclaredPropType {
    const fullName = this.fullName;
    let cow: Cow<Bytes, Pinned<Buf>> | null;
    if (fullName !== null) {
      const fullNameCow: Cow<Bytes, Pinned<Buf>> = fullName.kind === CowKind.Borrowed
        ? { kind: CowKind.Borrowed, value: fullName.value }
        : { kind: CowKind.Owned, value: pinned(Buf.of(fullName.value.bytes())) };
      cow = fullNameCow;
    } else {
      cow = null;
    }
    const name = this.name;
    let cow2: Cow<Bytes, Pinned<Buf>> | null;
    if (name !== null) {
      const cow: Cow<Bytes, Pinned<Buf>> = name.kind === CowKind.Borrowed
        ? { kind: CowKind.Borrowed, value: name.value }
        : { kind: CowKind.Owned, value: pinned(Buf.of(name.value.bytes())) };
      cow2 = cow;
    } else {
      cow2 = null;
    }
    return new DeclaredPropType(this.kind, cloneChildren(this.children), /* fullName */ cow, /* name */ cow2, this.node, this.isRequired);
  }

  static default(): DeclaredPropType {
    return new DeclaredPropType(
      /* kind */ null,
      childrenDefault(),
      /* fullName */ null,
      /* name */ null,
      /* node */ null,
      /* isRequired */ null,
    );
  }
}

/**
 * `declaredPropTypes`, or a shape's `children`. Upstream uses a plain JavaScript object. This only
 * has own properties, while `object[name]` also finds `Object.prototype`'s.
 */
export class DeclaredPropTypes implements Value {
  constructor(
    /** In insertion order. */
    readonly entries: Inline<Pinned<Vec<[Cow<Bytes, Pinned<Buf>>, Pinned<DeclaredPropType>]>>>,
    /** Index into `entries` by name, once there are more than `DeclaredPropTypes.FEW`. */
    readonly index: Inline<Pinned<HashMap<Cow<Bytes, Pinned<Buf>>, u32, typeof OfCowU8s>>>,
    /**
     * The value assigned to `__proto__`, which doesn't create a property. Lookups through the
     * prototype aren't modeled.
     */
    public prototype: Pinned<DeclaredPropType> | null,
  ) {}

  moved(): DeclaredPropTypes {
    return new DeclaredPropTypes(this.entries.moved(), this.index.moved(), this.prototype);
  }

  become(this: Pinned<DeclaredPropTypes>, other: DeclaredPropTypes): void {
    this.entries.become(other.entries);
    this.index.become(other.index);
    this.prototype = other.prototype;
  }

  clone(this: Pinned<DeclaredPropTypes>): DeclaredPropTypes {
    const prototype: Pinned<DeclaredPropType> | null = this.prototype;
    return new DeclaredPropTypes(
      vecOf(
        this.entries.all().map(x => {
          const cow = x[0];
          const cow2: Cow<Bytes, Pinned<Buf>> = cow.kind === CowKind.Borrowed
            ? { kind: CowKind.Borrowed, value: cow.value }
            : { kind: CowKind.Owned, value: pinned(Buf.of(cow.value.bytes())) };
          return [cow2, x[1].clone()];
        }),
      ),
      this.index.clone_3(),
      prototype !== null ? prototype.clone() : null,
    );
  }

  static default(): DeclaredPropTypes {
    "use inline";
    return new DeclaredPropTypes(new Vec<[Cow<Bytes, Pinned<Buf>>, Pinned<DeclaredPropType>]>(), HashMap.default2(OfCowU8s), null);
  }

  /** `name` as a number, if it's an ECMAScript array index. */
  static integer(name: Bytes): u32 | null {
    const isCanonical = name.every(x => isAsciiDigit(x)) && (name.length === 1 || !startsWithText(name, "0"));
    const decimal = parseDecimal<u32>(name, u32TryFromTryFrom, u32TryFromWide);
    return decimal !== null && isCanonical && decimal !== 0xffffffff ? decimal : null;
  }

  position(this: Pinned<DeclaredPropTypes>, name: Bytes): usize | null {
    if (this.entries.length <= DECLARED_PROP_TYPES_FEW) {
      const all = this.entries.all();
      return positionFrom(0, all.length, i => {
        return isSame(cowDeref_U8s(all[i][0]), name);
      });
    }
    const state = fxBuildHasherBuildHasher();
    state.writeUsize(name.length);
    state.write(name);
    const isSame2 = this.index.rows.places.find(state.finish(), i => isSame(cowDeref_U8s(this.index.rows.keys.room[i]), name));
    return isSame2 !== null ? this.index.rows.values.room[isSame2] : null;
  }

  get(this: Pinned<DeclaredPropTypes>, name: Bytes): Pinned<DeclaredPropType> | null {
    if (isText(name, "__proto__")) return this.prototype;
    const position = this.position(name);
    if (position === null) return null;
    if (position >= this.entries.length) return null;
    return this.entries.room[position][1];
  }

  getMut(this: Pinned<DeclaredPropTypes>, name: Bytes): Pinned<DeclaredPropType> | null {
    if (isText(name, "__proto__")) return this.prototype;
    const at = this.position(name);
    if (at === null) return null;
    if (at >= this.entries.length) return null;
    return this.entries.room[at][1];
  }

  /** `object[name] = value`. An existing name keeps its position. */
  insert(this: Pinned<DeclaredPropTypes>, name: Cow<Bytes, Pinned<Buf>>, value: Pinned<DeclaredPropType>): void {
    if (isText(cowDeref_U8s(name), "__proto__")) {
      this.prototype = value;
      return;
    }
    const old = this.getMut(cowDeref_U8s(name));
    if (old !== null) {
      old.become(value);
      return;
    }
    const at = this.entries.length;
    if (at === DECLARED_PROP_TYPES_FEW) {
      const all = this.entries.all();
      const count = all.length;
      for (let i = 0; i < count; i++) {
        const x = all[i][0];
        const k: Cow<Bytes, Pinned<Buf>> = x.kind === CowKind.Borrowed
          ? { kind: CowKind.Borrowed, value: x.value }
          : { kind: CowKind.Owned, value: pinned(Buf.of(x.value.bytes())) };
        this.index.insert(k, i);
      }
    }
    if (at >= DECLARED_PROP_TYPES_FEW) {
      const cow: Cow<Bytes, Pinned<Buf>> = name.kind === CowKind.Borrowed
        ? { kind: CowKind.Borrowed, value: name.value }
        : { kind: CowKind.Owned, value: pinned(Buf.of(name.value.bytes())) };
      this.index.insert(cow, at);
    }
    this.entries.push([name, value]);
  }

  isEmpty(this: Pinned<DeclaredPropTypes>): boolean {
    return this.entries.length === 0;
  }
}

const DECLARED_PROP_TYPES_FEW: usize = 8;

/** An element of `usedPropTypes`. */
export class UsedPropType implements Value {
  constructor(
    readonly name: Bytes,
    /** `typeof name !== "string"`: a pattern's key `1`, as opposed to the `"1"` of `props[1]`. */
    readonly isNumber: boolean,
    readonly allNames: Pinned<Vec<Bytes>>,
    /** The range of `node`. */
    readonly at: Span,
    /** `node.kind === "init"` */
    readonly isProperty: boolean,
  ) {}

  clone(): UsedPropType {
    return new UsedPropType(this.name, this.isNumber, this.allNames.clone(), this.at, this.isProperty);
  }

  /** The key upstream's `usedPropTypesAreEquivalent` compares: `name` and `allNames.join("")`. */
  equivalence(): [Bytes, boolean, Cow<Bytes, Pinned<Buf>>] {
    let allNames: Cow<Bytes, Pinned<Buf>>;
    if (this.allNames.length === 1) {
      const only = this.allNames.room[0];
      allNames = { kind: CowKind.Borrowed, value: only };
    } else {
      const allNames2 = this.allNames.all();
      const all = pinned(new Buf());
      for (const item of allNames2) all.add(item);
      allNames = { kind: CowKind.Owned, value: all };
    }
    return [this.name, this.isNumber, allNames];
  }
}

/** The set of used prop types in a list. The list is append-only. */
class Equivalents implements Value {
  constructor(
    readonly known: Inline<Pinned<HashSet<[Bytes, boolean, Cow<Bytes, Pinned<Buf>>], typeof OfBytesAndBooleanAndCowU8s>>>,
    /** Number of the list's items that are in `known`. */
    public counted: usize,
  ) {}

  moved(): Equivalents {
    return new Equivalents(this.known.moved(), this.counted);
  }

  become(this: Pinned<Equivalents>, other: Equivalents): void {
    this.known.become(other.known);
    this.counted = other.counted;
  }

  static default(): Equivalents {
    return new Equivalents(HashSet.default2(OfBytesAndBooleanAndCowU8s), 0);
  }

  /**
   * Upstream's `mergeUsedPropTypes`. `propsList` becomes its return value. If two of the new
   * ones are equivalent, both are added.
   */
  mergeUsedPropTypes(this: Pinned<Equivalents>, propsList: Pinned<Vec<UsedPropType>>, newPropsList: Pulled<UsedPropType>): void {
    const all = propsList.all();
    for (let i = this.counted; i < all.length; i++) {
      const value = all[i].equivalence();
      this.known.insert(value);
    }
    this.counted = propsList.length;
    while (!!newPropsList.has()) {
      const item = newPropsList.take();
      const result = item.equivalence();
      const state = fxBuildHasherBuildHasher();
      const all = result[0];
      state.writeUsize(all.length);
      state.write(all);
      state.writeU8(bitOf(result[1]));
      const all2 = cowDeref_U8s(result[2]);
      state.writeUsize(all2.length);
      state.write(all2);
      if (
        !!(
          this.known.places.find(state.finish(), i => {
            const item = this.known.all.room[i];
            return isSame(item[0], result[0]) && item[1] === result[1] && isSame(cowDeref_U8s(item[2]), cowDeref_U8s(result[2]));
          }) !== null
        )
      ) {
        continue;
      }
      propsList.push(item);
    }
  }
}

/** A component's `defaultProps`: `"unresolved"`, or each name's node in `Object.keys` order. */
export const enum DefaultPropsKind {
  Unresolved,
  Known,
}
export type DefaultProps =
  | { readonly kind: DefaultPropsKind.Unresolved }
  | { readonly kind: DefaultPropsKind.Known; readonly value: Pinned<Vec<[Cow<Bytes, Pinned<Buf>>, Node]>> };

/** Identifies a component in a `ComponentList` by its insertion index. */
export type ComponentId = u32;

/** A value of upstream's list. */
export class ComponentsListComponent implements Value {
  constructor(
    /** `normalize`d. */
    public node: Node,
    /** 0: banned, 1: maybe, 2: yes. */
    public confidence: u8,
    public declaredPropTypes: Pinned<DeclaredPropTypes> | null,
    public ignorePropsValidation: boolean,
    /** Append-only. See `Component.mergeUsedPropTypes`. */
    public usedPropTypes: Pinned<Vec<UsedPropType>> | null,
    public ignoreUnusedPropTypesValidation: boolean,
    public defaultProps: DefaultProps | null,
    readonly equivalents: Inline<Pinned<Equivalents>>,
  ) {}

  moved(): ComponentsListComponent {
    return new ComponentsListComponent(
      this.node,
      this.confidence,
      this.declaredPropTypes,
      this.ignorePropsValidation,
      this.usedPropTypes,
      this.ignoreUnusedPropTypesValidation,
      this.defaultProps,
      this.equivalents.moved(),
    );
  }

  become(this: Pinned<ComponentsListComponent>, other: ComponentsListComponent): void {
    this.node = other.node;
    this.confidence = other.confidence;
    this.declaredPropTypes = other.declaredPropTypes;
    this.ignorePropsValidation = other.ignorePropsValidation;
    this.usedPropTypes = other.usedPropTypes;
    this.ignoreUnusedPropTypesValidation = other.ignoreUnusedPropTypesValidation;
    this.defaultProps = other.defaultProps;
    this.equivalents.become(other.equivalents);
  }

  /** `component.node.range` */
  span(this: Pinned<ComponentsListComponent>): Span {
    return estreeSpan(this.node);
  }

  /**
   * `component.usedPropTypes = mergeUsedPropTypes(component.usedPropTypes || [], newPropsList)`,
   * which is what `components.set(node, { usedPropTypes: newPropsList })` does to it.
   */
  mergeUsedPropTypes(this: Pinned<ComponentsListComponent>, newPropsList: Pinned<Vec<UsedPropType>>): void {
    if (this.usedPropTypes === null) this.usedPropTypes = new Vec<UsedPropType>();
    const propsList = this.usedPropTypes;
    const list = pinned(vecOf(newPropsList.all()));
    this.equivalents.mergeUsedPropTypes(propsList, new Pulled<UsedPropType>(list.all()));
  }
}

/** Upstream's `getId`. A node is identified by its range. */
function getId(node: Node): Span {
  return estreeSpan(normalize(node));
}

/** True if ESTree has a `Decorator` between `child` and its `parent`. */
function isInDecorator(child: Node, parent: Node): boolean {
  let modifiers: List<Modifier>;
  switch (parent.kind) {
    case NodeKind.Class:
      modifiers = parent.value.modifiers();
      break;
    case NodeKind.Member:
      modifiers = parent.value.modifiers();
      break;
    case NodeKind.Param:
      modifiers = parent.value.modifiers();
      break;
    default:
      return false;
  }
  // Everything else in these nodes comes after the keywords and decorators.
  const last = modifiers.last(Modifier);
  return last !== null && estreeSpan(child).start < last.span().end;
}

/** Upstream's `class Components`. */
export class ComponentList implements Value {
  constructor(
    /** `Object.values(Lists.get(this))` */
    readonly list: Inline<Pinned<Records<ComponentsListComponent>>>,
    readonly byId: Inline<Pinned<HashMap<Span, ComponentId, typeof OfSpanSpan>>>,
    /**
     * Cache for `set`: the component enclosing a node. It's reset when a node that could be on a
     * cached path becomes a component or stops being one.
     */
    readonly enclosingCache: Inline<Pinned<AncestorMemo<ComponentId>>>,
    /** The highest start of any node looked up in `enclosingCache`. */
    public maxQueriedStart: u32,
  ) {}

  moved(): ComponentList {
    return new ComponentList(this.list.moved(), this.byId.moved(), this.enclosingCache.moved(), this.maxQueriedStart);
  }

  static default(): ComponentList {
    "use inline";
    return new ComponentList(
      new Records<ComponentsListComponent>(),
      /* byId */ HashMap.default2(OfSpanSpan),
      /* enclosingCache */ AncestorMemo.default(),
      /* maxQueriedStart */ 0,
    );
  }

  /** Adds a node to the list, or updates it if it's already there. A confidence of 0 is permanent. */
  add(this: Pinned<ComponentList>, node: Node, confidence: u8): ComponentId {
    const k = getId(node);
    const known = this.byId.get(k);
    let id: u32;
    let before: u8;
    let after: u8;
    if (known !== null) {
      const component = this.componentMut(known);
      const componentBefore = component.confidence;
      component.confidence = confidence === 0 || componentBefore === 0 ? 0 : Math.max(componentBefore, confidence);
      id = known;
      before = componentBefore;
      after = component.confidence;
    } else {
      const id2 = this.list.length;
      this.byId.insert(getId(node), id2);
      this.list.push(
        new ComponentsListComponent(
          normalize(node),
          confidence,
          /* declaredPropTypes */ null,
          /* ignorePropsValidation */ false,
          /* usedPropTypes */ null,
          /* ignoreUnusedPropTypesValidation */ false,
          /* defaultProps */ null,
          Equivalents.default(),
        ),
      );
      id = id2;
      before = 0;
      after = confidence;
    }
    // A node that starts before `node` can't be inside it, so the cache stays valid for it.
    if (before >= 1 !== after >= 1 && atSpanAndDepth(node)[0].start <= this.maxQueriedStart) {
      this.enclosingCache.become(AncestorMemo.default<ComponentId>());
      this.maxQueriedStart = 0;
    }
    return id;
  }

  /** `get` on the list's fields, for use while another field is borrowed. */
  static getIn(
    list: Lasting<ComponentsListComponent[]>,
    byId: Pinned<HashMap<Span, ComponentId, typeof OfSpanSpan>>,
    node: Node,
  ): ComponentId | null {
    const k = getId(node);
    const id = byId.lookUp(k);
    if (id === undefined) return null;
    if (id >= list.length) return null;
    return list[id].confidence >= 1 ? id : null;
  }

  /** The component for `node`. `null` if it isn't in the list or is banned. */
  get(this: Pinned<ComponentList>, node: Node): ComponentId | null {
    return ComponentList.getIn(this.list.all(), this.byId, node);
  }

  /**
   * `set(node, {})`. Returns the first of `node` and its ancestors that's currently a component,
   * which is where upstream assigns the properties. `null` if there's none, in which case
   * upstream drops them.
   */
  set(this: Pinned<ComponentList>, node: Node): ComponentId | null {
    const { list, byId } = this;
    const in2 = ComponentList.getIn(list.all(), byId, node);
    let id: ComponentId | null;
    if (in2 !== null) {
      id = in2;
    } else {
      this.maxQueriedStart = Math.max(this.maxQueriedStart, atSpanAndDepth(node)[0].start);
      id = this.enclosingCache.findWith(normalize(node), estreeParent, (given, parent) => ComponentList.getIn(list.all(), byId, parent));
    }
    if (id === null) return null;
    const component = this.componentMut(id);
    if (component.usedPropTypes === null) component.usedPropTypes = new Vec<UsedPropType>();
    return id;
  }

  /**
   * The components with full confidence, in insertion order. Like upstream, it also gives each
   * of them the props used by the uncertain components inside it.
   */
  getList(this: Pinned<ComponentList>): Vec<ComponentId> {
    const self = this;
    const usedPropTypes = pinned(
      HashMap.default2<ComponentId, [Pinned<Vec<UsedPropType>>, Pinned<Equivalents>], typeof OfComponentId>(OfComponentId),
    );
    const enclosingMemo = pinned(AncestorMemo.default<ComponentId | null, ComponentId | null | undefined>());
    // Find props used in components for which we are not confident
    for (const item of self.list.all()) {
      if (item.confidence >= 2) continue;
      const component = enclosingMemo.findWith_2(item.node, estreeParent, (child, parent) => {
        // Stop moving up if we reach a decorator
        if (isInDecorator(child, parent)) return null;
        return self.get(parent) ?? undefined;
      });
      if (!(component !== undefined && component !== null)) continue;
      const usedPropTypes2 = item.usedPropTypes;
      const usedPropTypes3: Lasting<Pinned<Vec<UsedPropType>>[]> = usedPropTypes2 !== null ? [usedPropTypes2] : [];
      const ones = usedPropTypes.findOrInsertWith(component, () => [new Vec<UsedPropType>(), Equivalents.default()]);
      const [propsList, equivalents] = usedPropTypes.rows.values.room[ones];
      equivalents.mergeUsedPropTypes(
        propsList,
        new Pulled<UsedPropType>(
          [],
          (function* (): Generator<UsedPropType> {
            for (const part of usedPropTypes3) {
              for (const item of part.all()) {
                if (item.isProperty) continue;
                yield item.clone();
              }
            }
          })(),
        ),
      );
    }
    // Assign used props in not confident components to the parent component
    const list = pinned(new Vec<u32>());
    const components = self.list.all();
    const count = components.length;
    for (let i = 0; i < count; i++) {
      const component = components[i];
      if (component.confidence < 2) continue;
      list.push(i);
      const usedPropTypesI = usedPropTypes.find(i);
      const usedPropTypes2 =
        usedPropTypesI !== null
          ? usedPropTypes.rows.remove_3<
              [Pinned<Vec<UsedPropType>>, Pinned<Equivalents>],
              Vec<[Pinned<Vec<UsedPropType>>, Pinned<Equivalents>]>,
              [Pinned<Vec<UsedPropType>>, Pinned<Equivalents>]
            >(usedPropTypesI)
          : null;
      if (usedPropTypes2 !== null) {
        const newPropsList = usedPropTypes2[0];
        component.mergeUsedPropTypes(newPropsList);
      }
    }
    return list.moved();
  }

  /** Number of components with full confidence. */
  getLength(this: Pinned<ComponentList>): usize {
    "use inline";
    const all = this.list.all();
    let count = 0;
    for (const item of all) {
      if (item.confidence < 2) continue;
      count++;
    }
    return count;
  }

  component(this: Pinned<ComponentList>, id: ComponentId): Pinned<ComponentsListComponent> {
    return this.list.room[id];
  }

  componentMut(this: Pinned<ComponentList>, id: ComponentId): Pinned<ComponentsListComponent> {
    return this.list.room[id];
  }
}

export class OfComponentId {
  static hashOne(self: ComponentId): u64 {
    "use inline";
    return partsHashOne<u32>(self, u32Hash);
  }

  static eq(self: SemaAtom, other: SemaAtom): boolean {
    "use inline";
    return atomEq(self, other);
  }
}
