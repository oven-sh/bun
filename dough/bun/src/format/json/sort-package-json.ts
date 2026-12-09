"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, isSame, isText, startsWithText } from "../../../rust/bytes.ts";
import { Ref, USIZE_MAX, orderOf } from "../../../rust/core.ts";
import { allFrom, positionFrom } from "../../../rust/lists.ts";
import { Vec, mappedList, partitionPoint, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { bitOf, ch, int } from "dough";
import {
  ESLINT_KEYS,
  ESLINT_PROPERTIES,
  PNPM_KEYS,
  PRETTIER_OVERRIDES,
  npmContext as sortPackageJsonNpmContext,
  oxfmtContext as sortPackageJsonOxfmtContext,
  sortByPackageName,
  sortByVersion,
  sortDependencies,
  sortEslintRules,
  sortExports,
  sortPrettierConfig,
  sortScripts as npmSortScripts,
} from "../../ahead.ts";
import { jsStringToNumber } from "../../bun-core/fmt.ts";
import { containsChar } from "../../bun-core/string/immutable.ts";
import { mergeSortSliceBy, sortSlice_U32 } from "../../collections/index-sort.ts";
import { OfBytes4, OfU32 } from "../../common/manuals.ts";
import { Kind, type Node, type Tree } from "./parser.ts";
import { writerCooked } from "./writer.ts";
import { numberToString } from "../../lint/utils/text.ts";
import { type Cow, CowKind, OfCowU8s, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";

export class SortPackageJson implements Value {
  constructor(
    /** oxfmt's `sortScripts`: also sort `scripts`, `betterScripts` and `wireit` by name. */
    readonly sortScripts: boolean,
    /** Sort like `prettier-plugin-packagejson` instead of oxfmt. */
    readonly plugin: Pinned<Plugin> | null,
  ) {}

  withSortScripts(value: boolean): SortPackageJson {
    "use inline";
    return new SortPackageJson(value, this.plugin);
  }

  static default(): SortPackageJson {
    return new SortPackageJson(false, null);
  }
}

/** The settings of `prettier-plugin-packagejson`. */
export class Plugin implements Value {
  constructor(
    /** `packageSortOrder`: these keys come before all others. */
    readonly first: Inline<Pinned<Vec<Pinned<Buf>>>>,
    /** The working directory has `yarn.lock`, `.yarn/`, `.yarnrc.yml`, `pnpm-lock.yaml` or `pnpm-workspace.yaml`. */
    public hasYarnOrPnpmFiles: boolean,
  ) {}

  static default(): Plugin {
    return new Plugin(new Vec<Pinned<Buf>>(), false);
  }
}

/** How to handle a key's value. */
export const enum OverKind {
  Nothing,
  /** In an array of strings, drop duplicates. */
  Unique,
  /** The same, and sort them. */
  UniqueSorted,
  /** These keys first, then the others by name. Then apply the properties. */
  Keys,
  /** Leave the keys where they are and apply the properties. */
  In,
  /** `Over.Keys`, for nested objects too. */
  Deep,
  /** Apply this to every element of an array. */
  Each,
  /** The same, or apply it to the value itself if that's an object. */
  EachOrSelf,
  /** Sort the keys by name and apply this to every value. */
  Values,
  /** Sort like the top level. */
  Fields,
  /** Sort by name, with oxfmt's `sortScripts`. */
  OxfmtScripts,
  Dependencies,
  DependenciesMeta,
  Scripts,
  Exports,
  EslintConfig,
  EslintRules,
  PrettierConfig,
  PnpmConfig,
  PnpmOverrides,
}
export type Over =
  | { readonly kind: OverKind.Nothing }
  | { readonly kind: OverKind.Unique }
  | { readonly kind: OverKind.UniqueSorted }
  | { readonly kind: OverKind.Keys; readonly first: Lasting<string[]>; readonly second: Lasting<[string, Over][]> }
  | { readonly kind: OverKind.In; readonly value: Lasting<[string, Over][]> }
  | { readonly kind: OverKind.Deep; readonly value: Lasting<string[]> }
  | { readonly kind: OverKind.Each; readonly value: Gc<Ref<Over>> }
  | { readonly kind: OverKind.EachOrSelf; readonly value: Gc<Ref<Over>> }
  | { readonly kind: OverKind.Values; readonly value: Gc<Ref<Over>> }
  | { readonly kind: OverKind.Fields }
  | { readonly kind: OverKind.OxfmtScripts }
  | { readonly kind: OverKind.Dependencies }
  | { readonly kind: OverKind.DependenciesMeta }
  | { readonly kind: OverKind.Scripts }
  | { readonly kind: OverKind.Exports }
  | { readonly kind: OverKind.EslintConfig }
  | { readonly kind: OverKind.EslintRules }
  | { readonly kind: OverKind.PrettierConfig }
  | { readonly kind: OverKind.PnpmConfig }
  | { readonly kind: OverKind.PnpmOverrides };

export const AS_IS: Over = { kind: OverKind.Nothing };

export const SORTED: Over = { kind: OverKind.Keys, first: [], second: [] };

/** A member of an object. */
export class Member implements Value {
  constructor(
    /** Decoded. */
    readonly key: Cow<Bytes, Pinned<Buf>>,
    /** The index of its name in the tree. Its value is the next node. */
    readonly name: u32,
  ) {}
}

/** The tree, before anything moves. */
export class Document implements Value {
  constructor(
    readonly text: Bytes,
    readonly nodes: Lasting<Node[]>,
  ) {}

  kind(index: u32): Kind | null {
    "use inline";
    if (index >= this.nodes.length) return null;
    return this.nodes[index].kind;
  }

  source(index: u32): Bytes {
    const span = index < this.nodes.length ? this.nodes[index] : null;
    const bytes =
      span !== null ? (span.start <= span.end && span.end <= this.text.length ? cut(this.text, span.start, span.end) : null) : null;
    return bytes ?? NOTHING;
  }

  members(object: u32): Vec<Member> {
    const end = object < this.nodes.length ? this.nodes[object].next : 0;
    let at: u32 = (object + 1) >>> 0;
    const next = (): u32 | null => {
      const child = at;
      const at2 = at;
      if (!(at2 < this.nodes.length && at < end)) return null;
      at = this.nodes[at2].next;
      return child;
    };
    const all = pinned(new Vec<Member>());
    let count = 0;
    for (let name = next(); name !== null; name = next()) {
      if (!(count++ % 2 === 0)) continue;
      all.push(new Member(this.key(name), name));
    }
    return all.moved();
  }

  /** The decoded text between the quotes of the string or template at `index`. */
  string(index: u32): Cow<Bytes, Pinned<Buf>> | null {
    const kind = this.kind(index);
    if (kind === null) return null;
    if (!(kind === Kind.String || kind === Kind.Template)) return null;
    const source = this.source(index);
    const to = Math.max(source.length - 1, 0);
    if (!(1 <= to && to <= source.length)) return null;
    const raw = cut(source, 1, to);
    return containsChar(raw, ch("\\")) ? { kind: CowKind.Owned, value: writerCooked(raw) } : { kind: CowKind.Borrowed, value: raw };
  }

  /** The name at `index` as a JavaScript property key. */
  key(index: u32): Cow<Bytes, Pinned<Buf>> {
    const source = this.source(index);
    const kind = this.kind(index);
    if (kind !== null && kind === Kind.Number) return { kind: CowKind.Owned, value: numberToString(jsStringToNumber(source)) };
    return this.string(index) ?? { kind: CowKind.Borrowed, value: source };
  }

  /** The value of `key` in the object at `index`: the last one, as for `JSON.parse`. `null` if it isn't an object. */
  get(index: u32, key: Bytes): u32 | null {
    const kind = this.kind(index);
    if (kind === null) return null;
    if (kind !== Kind.Object) return null;
    const end = index < this.nodes.length ? this.nodes[index].next : 0;
    let at: u32 = (index + 1) >>> 0;
    const next = (): u32 | null => {
      const child = at;
      const at2 = at;
      if (!(at2 < this.nodes.length && at < end)) return null;
      at = this.nodes[at2].next;
      return child;
    };
    let sum: u32 | null = null;
    let count = 0;
    for (let item = next(); item !== null; item = next()) {
      if (!(count++ % 2 === 0)) continue;
      if (!isSame(cowDeref_U8s(this.key(item)), key)) continue;
      sum = item;
    }
    return sum !== null ? (sum + 1) >>> 0 : null;
  }

  /** `Boolean(value)` */
  isTruthy(index: u32): boolean {
    const source = this.source(index);
    const kind = this.kind(index);
    if (kind !== null && (kind === Kind.Object || kind === Kind.Array)) return true;
    if (kind !== null && (kind === Kind.String || kind === Kind.Template)) return source.length > 2;
    if (kind !== null && kind === Kind.Number) return jsStringToNumber(source) !== 0;
    if (kind !== null && kind === Kind.Unary) return this.isTruthy((index + 1) >>> 0);
    if (kind !== null && kind === Kind.Identifier) {
      if (isText(source, "true") || isText(source, "Infinity")) return true;
      return false;
    }
    return false;
  }
}

/** The state a step needs besides the value it sorts. */
export class Context implements Value {
  constructor(
    readonly document: Document,
    /** The known keys of the top level, in order. */
    public fields: Lasting<[string, Over][]>,
    /** The keys that come before those. */
    readonly first: Lasting<Pinned<Buf>[]>,
    /** The order "by name". */
    readonly byName: (a: Bytes, b: Bytes) => int,
    readonly sortsScripts: boolean,
    /** See `npm.rs`. */
    readonly sortsDependenciesLikeNpm: boolean,
    readonly hasSequentialScript: boolean,
  ) {}
}

export function sortBy(members: Lasting<Member[]>, compare: (a: Bytes, b: Bytes) => int): void {
  mergeSortSliceBy(members, (a, b) => compare(cowDeref_U8s(a.key), cowDeref_U8s(b.key)));
}

/** The keys in `first` come first, in that order. Then the others, by name. */
export function sortKeys(members: Lasting<Member[]>, first: Lasting<string[]>, context: Pinned<Context>): void {
  sortBy(members, (a, b) => {
    const order = orderOf(
      positionFrom(0, first.length, i => isText(a, first[i])) ?? first.length,
      positionFrom(0, first.length, i => isText(b, first[i])) ?? first.length,
    );
    return order !== 0 ? order : context.byName(a, b);
  });
}

/** `context.first`, then the known keys, then the others by name, with those that start with `_` last. */
function sortFields(members: Lasting<Member[]>, context: Pinned<Context>): void {
  const ranks = pinned(HashMap.default2<Bytes, usize, typeof OfBytes4>(OfBytes4));
  const all = context.first;
  const fields = context.fields;
  let count = 0;
  for (const item of all) {
    const i = count++;
    const name = item.bytes();
    ranks.findOrInsert(name, i);
  }
  for (const field of fields) {
    const i = count++;
    ranks.findOrInsert(bytesNear(field[0]), i);
  }
  sortBy(members, (a, b) => {
    const known = ranks.getOr(a, USIZE_MAX);
    const starts = startsWithText(a, "_");
    const known2 = ranks.getOr(b, USIZE_MAX);
    const startsWithText2 = startsWithText(b, "_");
    const order = orderOf(known, known2) || bitOf(starts) - bitOf(startsWithText2);
    return order !== 0 ? order : context.byName(a, b);
  });
}

/** The new order of some containers' children. */
class Plan implements Value {
  constructor(
    /** Keyed by a container's index: its elements, or its members' names, in their new order. */
    readonly orders: Inline<Pinned<HashMap<u32, Pinned<Vec<u32>>, typeof OfU32>>>,
    /** The dropped elements. */
    readonly removed: Inline<Pinned<Vec<u32>>>,
  ) {}

  moved(): Plan {
    return new Plan(this.orders.moved(), this.removed.moved());
  }

  static default(): Plan {
    "use inline";
    return new Plan(HashMap.default2(OfU32), new Vec<u32>());
  }

  /** Applies `over` to the value at `index`. Nested values wait in a list, so deep nesting costs heap and not stack. */
  static make(index: u32, over: Over, context: Pinned<Context>): Plan {
    const plan = pinned(Plan.default());
    const pending = pinned(vecOf<[u32, Over]>([[index, over]]));
    while (pending.length > 0) {
      const [index, over2] = pending.pop();
      const kind = context.document.kind(index);
      if (kind !== null && kind === Kind.Array) plan.sortArray(index, over2, context, pending);
      else if (kind !== null && kind === Kind.Object) plan.sortObject(index, over2, context, pending);
    }
    return plan.moved();
  }

  sortArray(this: Pinned<Plan>, index: u32, over: Over, context: Pinned<Context>, pending: Pinned<Vec<[u32, Over]>>): void {
    const self = context.document;
    const end = index < self.nodes.length ? self.nodes[index].next : 0;
    let at: u32 = (index + 1) >>> 0;
    const next = (): u32 | null => {
      const child = at;
      const at2 = at;
      if (!(at2 < self.nodes.length && at < end)) return null;
      at = self.nodes[at2].next;
      return child;
    };
    if (over.kind === OverKind.Each || over.kind === OverKind.EachOrSelf) {
      const over2 = over.value;
      for (let item = next(); item !== null; item = next()) pending.push([item, over2.value]);
      return;
    }
    if (over.kind === OverKind.Unique || over.kind === OverKind.UniqueSorted) {
      // An array with anything else in it is left alone.
      const strings = pinned(new Vec<[Cow<Bytes, Pinned<Buf>>, u32]>());
      let found: boolean = true;
      for (let item = next(); item !== null; item = next()) {
        const f = (it: u32): [Cow<Bytes, Pinned<Buf>>, u32] | null => {
          const contextString = context.document.string(it);
          if (contextString === null) return null;
          return [contextString, it];
        };
        const cow = f(item);
        if (cow !== null) strings.push(cow);
        if (cow === null) {
          found = false;
          break;
        }
      }
      if (!found) return;
      const count = strings.length;
      const seen = pinned(HashSet.default2<Cow<Bytes, Pinned<Buf>>, typeof OfCowU8s>(OfCowU8s));
      strings.retain(([string_, element]) => {
        const cow: Cow<Bytes, Pinned<Buf>> = string_.kind === CowKind.Borrowed
          ? { kind: CowKind.Borrowed, value: string_.value }
          : { kind: CowKind.Owned, value: pinned(Buf.of(string_.value.bytes())) };
        const isFirst = seen.insert(cow);
        if (!isFirst) this.removed.push(element);
        return isFirst;
      });
      if (over.kind === OverKind.UniqueSorted)
        mergeSortSliceBy<[Cow<Bytes, Pinned<Buf>>, u32]>(strings.all(), (a, b) => context.byName(cowDeref_U8s(a[0]), cowDeref_U8s(b[0])));
      if (
        strings.length < count ||
        !allFrom(1, strings.length, i => {
          return orderOf(strings.room[i - 1][1], strings.room[i][1]) <= 0;
        })
      ) {
        const cows = strings.all();
        const order = pinned(new Vec<u32>());
        order.reserve(cows.length);
        for (const cow of cows) order.push(cow[1]);
        this.orders.insert_4<Pinned<Vec<u32>>>(index, order);
      }
    }
  }

  sortObject(this: Pinned<Plan>, index: u32, over: Over, context: Pinned<Context>, pending: Pinned<Vec<[u32, Over]>>): void {
    const over2 = over.kind === OverKind.EachOrSelf ? over.value.value : over;
    const members = pinned(context.document.members(index));
    const members2 = members.all();
    let properties: Lasting<[string, Over][]> = [];
    // Applied to the values of the keys that aren't in `properties`.
    let inner: Over = { kind: OverKind.Nothing };
    switch (over2.kind) {
      case OverKind.Nothing:
      case OverKind.Unique:
      case OverKind.UniqueSorted:
      case OverKind.Each:
      case OverKind.EachOrSelf:
        break;
      case OverKind.In:
        // For arrays.
        properties = over2.value;
        break;
      case OverKind.Keys: {
        const first = over2.first;
        const all = over2.second;
        sortKeys(members2, first, context);
        properties = all;
        break;
      }
      case OverKind.Deep: {
        const first = over2.value;
        sortKeys(members2, first, context);
        inner = over2 as Over;
        break;
      }
      case OverKind.Values: {
        const over = over2.value;
        sortKeys(members2, [], context);
        inner = over.value;
        break;
      }
      case OverKind.Fields:
        sortFields(members2, context);
        properties = context.fields;
        break;
      case OverKind.OxfmtScripts:
        if (context.sortsScripts) {
          sortKeys(members2, [], context);
          break;
        }
        break;
      case OverKind.Dependencies:
        sortDependencies(members2, context);
        break;
      case OverKind.DependenciesMeta:
        sortByPackageName(members2);
        inner = over2 as Over;
        break;
      case OverKind.Scripts:
        npmSortScripts(members2, context.hasSequentialScript);
        break;
      case OverKind.Exports:
        sortExports(members2);
        inner = over2 as Over;
        break;
      case OverKind.EslintConfig:
        sortKeys(members2, ESLINT_KEYS, context);
        properties = ESLINT_PROPERTIES;
        break;
      case OverKind.EslintRules:
        sortEslintRules(members2);
        break;
      case OverKind.PrettierConfig:
        sortPrettierConfig(members2);
        properties = PRETTIER_OVERRIDES;
        break;
      case OverKind.PnpmConfig:
        sortKeys(members2, PNPM_KEYS, context);
        properties = [["overrides", { kind: OverKind.PnpmOverrides }]];
        inner = { kind: OverKind.Deep, value: PNPM_KEYS } as Over;
        break;
      case OverKind.PnpmOverrides:
        sortKeys(members2, PNPM_KEYS, context);
        sortByVersion(members2);
        inner = { kind: OverKind.Deep, value: PNPM_KEYS } as Over;
        break;
    }
    for (const member of members2) {
      const matchingProperty = properties.find(item => isText(cowDeref_U8s(member.key), item[0])) ?? null;
      const over = matchingProperty !== null ? matchingProperty[1] : inner;
      if (over.kind !== OverKind.Nothing) pending.push([(member.name + 1) >>> 0, over]);
    }
    if (
      !allFrom(1, members2.length, i => {
        return orderOf(members2[i - 1].name, members2[i].name) <= 0;
      })
    ) {
      const order = mappedList<Member, u32>(members2, item => item.name);
      this.orders.insert_4<Pinned<Vec<u32>>>(index, order);
    }
  }

  /** The nodes of `old` in their new order. A container is still followed by its contents. */
  withApply(this: Pinned<Plan>, old: Lasting<Node[]>): Vec<Node> {
    sortSlice_U32(this.removed.all());
    const nodes = pinned(roomy<Node>(old.length));
    const ranges = pinned(vecOf<[u32, u32]>([[0, old.length]]));
    // Ranges of `old` that have yet to be copied. The last one comes next.
    while (ranges.length > 0) {
      const x = ranges.pop();
      let at: u32 = x[0];
      const end = x[1];
      for (;;) {
        const at2 = at;
        if (!(at2 < old.length && at < end)) break;
        let node = old[at2];
        const container = at;
        const after = node.next;
        const index = at;
        const len =
          (((after - at) >>> 0) -
            (((partitionPoint(this.removed.room, 0, this.removed.length, it => it < after) >>> 0) -
              (partitionPoint(this.removed.room, 0, this.removed.length, it => it < index) >>> 0)) >>>
              0)) >>>
          0;
        node = node.withNext((nodes.length + len) >>> 0);
        at = (at + 1) >>> 0;
        const finish = this.orders.find(container);
        if (finish === null) {
          nodes.push(node);
          continue;
        }
        const order = this.orders.rows.values.room[finish];
        node = node.withCount(order.length);
        nodes.push(node);
        ranges.push([after, end]);
        // A member ends where its value does.
        const last = bitOf(node.kind === Kind.Object);
        const all = order.all();
        for (let i = all.length - 1; i >= 0; i--) {
          const child = all[i];
          const at = (child + last) >>> 0;
          const end = at < old.length ? old[at].next : child;
          ranges.push([child, end]);
        }
        break;
      }
    }
    return nodes.moved();
  }
}

/** Sorts `tree`, which the `json-stringify` parser built from `text`. */
export function sort(text: Bytes, tree: Pinned<Tree>, how: SortPackageJson): void {
  const document = new Document(text, tree.nodes.all());
  const plugin = how.plugin;
  const context =
    plugin !== null ? pinned(sortPackageJsonNpmContext(document, plugin)) : pinned(sortPackageJsonOxfmtContext(document, how.sortScripts));
  const plan = pinned(Plan.make(0, { kind: OverKind.Fields }, context));
  if (plan.orders.rows.keys.length !== 0) tree.nodes.become(plan.withApply(tree.nodes.all()));
}
