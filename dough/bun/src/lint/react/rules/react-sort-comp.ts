"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, isSame, isText, kept } from "../../../../rust/bytes.ts";
import { orNull } from "../../../../rust/core.ts";
import { absDiff } from "../../../../rust/integers.ts";
import { positionFrom } from "../../../../rust/lists.ts";
import { Vec, madeTimes, pinned, roomy, vecCopied, vecOf } from "../../../../rust/vec.ts";
import { ch, letters, u64, wrapU64 } from "dough";
import { containsChar } from "../../../bun-core/string/immutable.ts";
import { ThrownVecU8 } from "../../../common/records.ts";
import { type Class, Member } from "../../ast/decl.ts";
import type { Cx } from "../../context.ts";
import { objectHas, objectObject, objectStrings, optionsObject } from "../../options.ts";
import {
  type Property,
  PropertyKind,
  getComponentProperties,
  propertyFunc,
  propertyIsStatic,
  propertyKey,
  propertyName,
  propertyNode,
} from "../util-ast.ts";
import { Components } from "../util-components.ts";
import { getCreateClassFromContext, mentionsCreateClass } from "../util-pragma.ts";
import { Regex } from "../../regex/index.ts";
import { ThrownValidatorSyntaxError } from "../../regex/validator.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { isPropertyDefinition } from "../../utils/ast-utils.ts";
import { LazyLock } from "../../../model/std/sync/lazy-lock.ts";
import { FLAGS_ABSTRACT, MemberKind, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const DEFAULT_ORDER: [string, string, string, string] = ["static-methods", "lifecycle", "everything-else", "render"];
const NEW_TABLE_2: Lasting<string[]> = [DEFAULT_ORDER[0], DEFAULT_ORDER[1], DEFAULT_ORDER[2], DEFAULT_ORDER[3]];

/** Enforce component methods order */
export class SortComp implements Value {
  constructor(
    /** `null` if `Rule.validate` rejected the options. The rule doesn't run then. */
    readonly methodsOrder: MethodsOrder | null,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "sort-comp", Kind.None).reportsAtTheEnd();
  }

  static get ON(): Pinned<On> {
    return On.new().classes().finish();
  }

  static new(options: Lasting<Json[]>): SortComp {
    "use inline";
    return new SortComp(orNull(() => MethodsOrder.new(optionsObject(options, 0)), ThrownValidatorSyntaxError));
  }

  static validate(options: Lasting<Json[]>): void {
    "use inline";
    try {
      MethodsOrder.new(optionsObject(options, 0));
    } catch (e) {
      if (!(e instanceof ThrownValidatorSyntaxError)) throw e;
      throw new ThrownVecU8(Buf.ofText(e.error.message));
    }
  }

  start(file: File): boolean | null {
    if (this.methodsOrder === null) return null;
    // Object literals aren't checked up front, so a file that mentions `createClass` always runs the detection.
    const createsClasses = mentionsCreateClass(file, getCreateClassFromContext(file));
    return (file.hasClasses() || createsClasses) && Components.mayHaveAny(file) ? createsClasses : null;
  }

  onClass(class_: Class, cx: Pinned<Cx<SortComp, boolean>>): void {
    const methodsOrder = this.methodsOrder;
    if (!(methodsOrder !== null && !cx.state)) return;
    let highest: u32 = 0;
    for (const member of class_.members().each(Member)) {
      const indexes = methodsOrder.indexesOf({ kind: PropertyKind.Member, value: member });
      cx.state ||= highest > indexes.last;
      highest = Math.max(highest, indexes.first);
    }
  }

  finish(cx: Pinned<Cx<SortComp, boolean>>): void {
    const methodsOrder = this.methodsOrder;
    if (!(methodsOrder !== null && cx.state)) return;
    const components = pinned(Components.new(cx.base.file));
    components.finish();
    const errors = pinned(vecOf(madeTimes(methodsOrder.groups.length + 1, (): Pinned<ReactSortCompError> | null => null)));
    // One list for all components, like upstream.
    for (const id of components.getList().all()) {
      const properties = pinned(getComponentProperties(components.component(id).node));
      methodsOrder.checkPropsOrder(properties.all(), errors.all());
    }
    // Upstream's `dedupeErrors`. It iterates over the errors that existed at the start.
    const errors2 = vecOf(errors.all().map(x => (x === null ? null : pinned(x.copy())))).all();
    for (let i = 0; i < errors2.length; i++) {
      const error = errors2[i];
      if (error === null) continue;
      const index = error.refIndex;
      const other = index < errors.length ? errors.room[index] : undefined;
      if (!(other !== undefined && other !== null)) continue;
      const deleted = error.score > other.score ? index : i;
      if (deleted < errors.length) errors.room[deleted] = null as Pinned<ReactSortCompError> | null;
    }
    const errors3 = errors.all();
    for (let indexA = 0; indexA < errors3.length; indexA++) {
      const error = errors3[indexA];
      if (error === null) continue;
      const gone = pinned(
        cx
          .report(propertyNode(error.node), UNSORTED_PROPS)
          .data("propA", error.name ?? letters("undefined"))
          .data("propB", error.refName ?? letters("undefined"))
          .data("position", indexA >>> 0 < error.refIndex ? "before" : "after"),
      );
      gone.drop();
    }
  }
}

const UNSORTED_PROPS: Message = Message.new("unsortedProps", "{{propA}} should be placed {{position}} {{propB}}");

const LIFECYCLE: Lasting<string[]> = [
  "displayName",
  "propTypes",
  "contextTypes",
  "childContextTypes",
  "mixins",
  "statics",
  "defaultProps",
  "constructor",
  "getDefaultProps",
  "state",
  "getInitialState",
  "getChildContext",
  "getDerivedStateFromProps",
  "componentWillMount",
  "UNSAFE_componentWillMount",
  "componentDidMount",
  "componentWillReceiveProps",
  "UNSAFE_componentWillReceiveProps",
  "shouldComponentUpdate",
  "componentWillUpdate",
  "UNSAFE_componentWillUpdate",
  "getSnapshotBeforeUpdate",
  "componentDidUpdate",
  "componentDidCatch",
  "componentWillUnmount",
];

const REG_EXP_REG_EXP: Pinned<LazyLock<Pinned<Regex>, Pinned<Regex> | null, Pinned<Regex>>> = new LazyLock<
  Pinned<Regex>,
  Pinned<Regex> | null,
  Pinned<Regex>
>(null, () => pinned(Regex.literal("/\\/(.*)\\/([gimsuy]*)/")));

const GETTER: u8 = 1 << 0;
const SETTER: u8 = 1 << 1;
const TYPE_ANNOTATION: u8 = 1 << 2;
const STATIC_VARIABLE: u8 = 1 << 3;
const STATIC_METHOD: u8 = 1 << 4;
const INSTANCE_VARIABLE: u8 = 1 << 5;
const INSTANCE_METHOD: u8 = 1 << 6;

const enum GroupKind {
  Kind,
  RegExp,
  Name,
}
type Group =
  | { readonly kind: GroupKind.Kind; readonly value: u8 }
  | { readonly kind: GroupKind.RegExp; readonly value: Pinned<Regex> }
  | { readonly kind: GroupKind.Name; readonly value: Bytes };

/** Fails with the error that `new RegExp(..)` throws. */
function newGroup(group: Bytes): Group {
  const hasSlash = containsChar(group, ch("/"));
  if (isText(group, "getters")) return { kind: GroupKind.Kind, value: GETTER };
  if (isText(group, "setters")) return { kind: GroupKind.Kind, value: SETTER };
  if (isText(group, "type-annotations")) return { kind: GroupKind.Kind, value: TYPE_ANNOTATION };
  if (isText(group, "static-variables")) return { kind: GroupKind.Kind, value: STATIC_VARIABLE };
  if (isText(group, "static-methods")) return { kind: GroupKind.Kind, value: STATIC_METHOD };
  if (isText(group, "instance-variables")) return { kind: GroupKind.Kind, value: INSTANCE_VARIABLE };
  if (isText(group, "instance-methods")) return { kind: GroupKind.Kind, value: INSTANCE_METHOD };
  const captures = hasSlash ? REG_EXP_REG_EXP.deref().execAt(group, 0) : undefined;
  const found = captures !== undefined ? captures : null;
  if (found !== null) return { kind: GroupKind.RegExp, value: Regex.fromBytes(found.bytes(1), found.bytes(2)) };
  return { kind: GroupKind.Name, value: kept(group) };
}

/** The first and last index that upstream's `getRefPropIndexes` returns. The ones in between never affect the result. */
class RefPropIndexes implements Value {
  constructor(
    readonly first: u32,
    readonly last: u32,
  ) {}

  equals(refPropIndexes: RefPropIndexes): boolean {
    return this.first === refPropIndexes.first && this.last === refPropIndexes.last;
  }
}

class PropertyInfo implements Value {
  constructor(
    readonly node: Property,
    readonly name: Bytes | null,
    readonly indexes: RefPropIndexes,
    /** Index of its `IndexGroup` group. */
    readonly indexGroup: usize,
  ) {}
}

/** A component's properties that have the same indexes. They all compare the same way against any other property. */
class IndexGroup implements Value {
  constructor(
    readonly indexes: RefPropIndexes,
    readonly count: u64,
    /** Position of the last one. */
    readonly last: usize,
    /** The same two, counting only the properties before the one being checked. */
    readonly countBefore: u64,
    readonly lastBefore: usize,
  ) {}

  withCount(value: u64): IndexGroup {
    "use inline";
    return new IndexGroup(this.indexes, /* count */ value, this.last, this.countBefore, this.lastBefore);
  }

  withLast(value: usize): IndexGroup {
    "use inline";
    return new IndexGroup(this.indexes, this.count, /* last */ value, this.countBefore, this.lastBefore);
  }

  withCountBefore(value: u64): IndexGroup {
    "use inline";
    return new IndexGroup(this.indexes, this.count, this.last, /* countBefore */ value, this.lastBefore);
  }

  withLastBefore(value: usize): IndexGroup {
    "use inline";
    return new IndexGroup(this.indexes, this.count, this.last, this.countBefore, /* lastBefore */ value);
  }
}

/** A value in upstream's `errors`. Its key is its index in the list. */
class ReactSortCompError implements Value {
  constructor(
    readonly node: Property,
    public name: Bytes | null,
    public score: u64,
    public distance: u32,
    public refName: Bytes | null,
    public refIndex: u32,
  ) {}

  copy(): ReactSortCompError {
    return new ReactSortCompError(this.node, this.name, this.score, this.distance, this.refName, this.refIndex);
  }
}

class MethodsOrder implements Value {
  constructor(
    readonly groups: Pinned<Vec<Group>>,
    /** `methodsOrder.indexOf("everything-else")`, or `MethodsOrder.infinity`. */
    readonly everythingElse: u32,
  ) {}

  /** Upstream's `getMethodsOrder`. */
  static new(userConfig: Lasting<[Pinned<Buf>, Json][]>): MethodsOrder {
    const userGroups = objectObject(userConfig, "groups");
    const order = objectHas(userConfig, "order") ? pinned(objectStrings(userConfig, "order")) : pinned(vecCopied<string>(NEW_TABLE_2));
    const groups = pinned(new Vec<Group>());
    let everythingElse: u32 | null = null;
    for (const entry of order.all()) {
      const config = objectHas(userGroups, entry)
        ? pinned(objectStrings(userGroups, entry))
        : entry === "lifecycle"
          ? pinned(vecCopied(LIFECYCLE))
          : pinned(vecOf([entry]));
      for (const group of config.all()) {
        if (group === "everything-else" && everythingElse === null) everythingElse = groups.length;
        groups.push(newGroup(bytesNear(group)));
      }
    }
    const infinity = groups.length;
    return new MethodsOrder(groups, everythingElse ?? infinity);
  }

  /** The index that represents `Infinity`. */
  infinity(): u32 {
    return this.groups.length;
  }

  /** `Math.abs(a - b)`, for two different indexes. */
  distance(a: u32, b: u32): u32 {
    "use inline";
    if (Math.max(a, b) === this.infinity()) return 0xffffffff;
    return absDiff(a, b);
  }

  getRefPropIndexes(name: Bytes | null, kinds: u8): RefPropIndexes {
    let indexes: RefPropIndexes | null = null;
    const all = this.groups.all();
    for (let groupIndex = 0; groupIndex < all.length; groupIndex++) {
      const currentGroup = all[groupIndex];
      let isMatching: boolean;
      switch (currentGroup.kind) {
        case GroupKind.Kind: {
          const kind = currentGroup.value;
          isMatching = (kinds & kind) !== 0;
          break;
        }
        case GroupKind.RegExp:
          isMatching = currentGroup.value.test(name ?? letters("undefined"));
          break;
        case GroupKind.Name: {
          const group = currentGroup.value;
          isMatching = name !== null && isSame(name, group);
          break;
        }
      }
      if (isMatching) {
        const last = groupIndex >>> 0;
        indexes = new RefPropIndexes(indexes !== null ? indexes.first : last, last);
      }
    }
    return indexes ?? new RefPropIndexes(this.everythingElse, this.everythingElse);
  }

  indexesOf(node: Property): RefPropIndexes {
    "use inline";
    const kinds = kindsOf(node);
    return this.getRefPropIndexes(getPropertyName(node, kinds), kinds);
  }

  /**
   * Upstream's `checkPropsOrder`, which compares every pair of properties. Two are in the wrong order if every index
   * of the earlier one is higher than every index of the later one.
   */
  checkPropsOrder(properties: Lasting<Property[]>, errors: Lasting<(Pinned<ReactSortCompError> | null)[]>): void {
    const indexGroups = pinned(new Vec<IndexGroup>());
    const propertiesInfos = pinned(roomy<PropertyInfo>(properties.length));
    for (let i = 0; i < properties.length; i++) {
      const node = properties[i];
      const kinds = kindsOf(node);
      const name = getPropertyName(node, kinds);
      const indexes = this.getRefPropIndexes(name, kinds);
      const all = indexGroups.all();
      const known = positionFrom(0, all.length, i2 => all[i2].indexes.equals(indexes));
      const next = indexGroups.length;
      const indexGroup = known ?? next;
      if (known === null) indexGroups.push(new IndexGroup(indexes, /* count */ 0n, /* last */ i, /* countBefore */ 0n, /* lastBefore */ i));
      if (indexGroup < indexGroups.length) {
        indexGroups.room[indexGroup] = indexGroups.room[indexGroup].withCount(wrapU64(indexGroups.room[indexGroup].count + 1n));
        indexGroups.room[indexGroup] = indexGroups.room[indexGroup].withLast(i);
      }
      propertiesInfos.push(new PropertyInfo(node, name, indexes, indexGroup));
    }
    const all = propertiesInfos.all();
    for (let i = 0; i < all.length; i++) {
      const propA = all[i];
      const indexA = propA.indexes.last;
      let score: u64 = 0n;
      // Upstream's `storeError` keeps a candidate that's no farther than any earlier one, so this is the last of
      // the closest.
      let closest: [u32, usize] | null = null;
      for (const it of indexGroups.all()) {
        let count: u64;
        let k: usize;
        if (it.indexes.first > indexA) {
          count = it.countBefore;
          k = it.lastBefore;
        } else if (it.indexes.last < propA.indexes.first) {
          count = wrapU64(it.count - it.countBefore);
          k = it.last;
        } else {
          continue;
        }
        const distance = this.distance(indexA, it.indexes.last);
        if (count > 0n && (closest === null || distance < closest[0] || (distance === closest[0] && k > closest[1])))
          closest = [distance, k];
        score = wrapU64(score + count);
      }
      const at = propA.indexGroup;
      if (at < indexGroups.length) {
        indexGroups.room[at] = indexGroups.room[at].withCountBefore(wrapU64(indexGroups.room[at].countBefore + 1n));
        indexGroups.room[at] = indexGroups.room[at].withLastBefore(i);
      }
      if (closest === null) continue;
      const [distance, k] = closest;
      if (!(k < propertiesInfos.length && indexA < errors.length)) continue;
      const propB = propertiesInfos.room[k];
      if (errors[indexA] === null)
        errors[indexA] = new ReactSortCompError(
          propA.node,
          propA.name,
          /* score */ 0n,
          /* distance */ 0xffffffff,
          /* refName */ null,
          /* refIndex */ 0,
        );
      const error = errors[indexA]!;
      error.score = wrapU64(error.score + score);
      if (
        (error.name === null || propA.name === null ? error.name === null && propA.name === null : isSame(error.name, propA.name)) &&
        distance <= error.distance
      ) {
        error.distance = distance;
        error.refName = propB.name;
        error.refIndex = propB.indexes.last;
      }
    }
  }
}

function kindsOf(node: Property): u8 {
  if (node.kind !== PropertyKind.Member) {
    const prop = node.value;
    const kind = prop.kind();
    if (kind === PropKind.Getter) return GETTER;
    if (kind === PropKind.Setter) return SETTER;
    return 0;
  }
  const member = node.value;
  const kind = member.kind();
  let kinds: u8;
  switch (kind) {
    case MemberKind.Getter:
      kinds = GETTER;
      break;
    case MemberKind.Setter:
      kinds = SETTER;
      break;
    case MemberKind.Property:
      if (member.ty() !== null && member.init() === null) {
        // Also applies to `accessor` and `abstract` fields.
        kinds = TYPE_ANNOTATION;
        break;
      }
      kinds = 0;
      break;
    default:
      kinds = 0;
  }
  const isFunction = propertyFunc(node) !== null;
  if (isPropertyDefinition(member)) {
    const nodeIsStatic = propertyIsStatic(node);
    return (
      kinds |
      (nodeIsStatic && isFunction
        ? STATIC_METHOD
        : nodeIsStatic && !isFunction
          ? STATIC_VARIABLE
          : !nodeIsStatic && isFunction
            ? INSTANCE_METHOD
            : INSTANCE_VARIABLE)
    );
  }
  const isMethodDefinition = member.kind() !== MemberKind.Property && (member.flags() & FLAGS_ABSTRACT) === 0;
  if (isMethodDefinition && isFunction && propertyIsStatic(node)) return kinds | STATIC_METHOD;
  return kinds;
}

/** Upstream's `getPropertyName`. `null` is `undefined`, the `name` of a key that isn't an identifier. */
function getPropertyName(node: Property, kinds: u8): Bytes | null {
  if ((kinds & GETTER) !== 0) return letters("getter functions");
  if ((kinds & SETTER) !== 0) return letters("setter functions");
  return (
    propertyName(node) ??
    (!(propertyKey(node) !== null || (node.kind === PropertyKind.Member && node.value.constructorKeyword() !== null)) ? NOTHING : null)
  );
}
