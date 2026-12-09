"use on demand";
"use among threads";
import { Buf } from "../../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, isSame, isText } from "../../../../../rust/bytes.ts";
import { orderOf } from "../../../../../rust/core.ts";
import { asUtf8 } from "../../../../../rust/highway.ts";
import { anyFrom, lastPositionFrom } from "../../../../../rust/lists.ts";
import { Records } from "../../../../../rust/records.ts";
import { Vec, orderOfAll, pinned, vecOf } from "../../../../../rust/vec.ts";
import { int, letters } from "dough";
import { split } from "../../../../bun-core/string/immutable.ts";
import { mergeSortSliceBy, sortSlice } from "../../../../collections/index-sort.ts";
import { ThrownVecU8 } from "../../../../common/records.ts";
import { fastGlobMatch } from "../../../../glob/pattern.ts";
import { parse } from "../../../../lint/json.ts";
import { type Json, JsonKind, jsonAsArray, jsonAsBool, jsonAsStr, jsonGet } from "../../../../sema/json.ts";

function selectorCmp(self: Selector, other: Selector): int {
  return orderOf(self, other);
}

/** The kind of import, or where it comes from. In priority order. */
export const enum Selector {
  Type,
  SideEffectStyle,
  SideEffect,
  Style,
  Index,
  Sibling,
  Parent,
  Subpath,
  Internal,
  Builtin,
  External,
  Import,
}

function selectorParse(name: Bytes): Selector | null {
  if (isText(name, "type")) return Selector.Type;
  if (isText(name, "side_effect_style")) return Selector.SideEffectStyle;
  if (isText(name, "side_effect")) return Selector.SideEffect;
  if (isText(name, "style")) return Selector.Style;
  if (isText(name, "index")) return Selector.Index;
  if (isText(name, "sibling")) return Selector.Sibling;
  if (isText(name, "parent")) return Selector.Parent;
  if (isText(name, "subpath")) return Selector.Subpath;
  if (isText(name, "internal")) return Selector.Internal;
  if (isText(name, "builtin")) return Selector.Builtin;
  if (isText(name, "external")) return Selector.External;
  if (isText(name, "import")) return Selector.Import;
  return null;
}

export function selectorBit(self: Selector): u16 {
  return (1 << self) & 0xffff;
}

function modifierCmp(self: Modifier, other: Modifier): int {
  return orderOf(self, other);
}

/** How an import is written. In priority order. */
export const enum Modifier {
  SideEffect,
  Type,
  Value,
  Default,
  Wildcard,
  Named,
}

function modifierParse(name: Bytes): Modifier | null {
  if (isText(name, "side_effect")) return Modifier.SideEffect;
  if (isText(name, "type")) return Modifier.Type;
  if (isText(name, "value")) return Modifier.Value;
  if (isText(name, "default")) return Modifier.Default;
  if (isText(name, "wildcard")) return Modifier.Wildcard;
  if (isText(name, "named")) return Modifier.Named;
  return null;
}

export function modifierBit(self: Modifier): u8 {
  return (1 << self) & 255;
}

/** `type-external`: modifiers, sorted, and a selector. */
class GroupName implements Value {
  constructor(
    readonly selector: Selector,
    readonly modifiers: Pinned<Vec<Modifier>>,
  ) {}

  static parse(name: Bytes): GroupName | null {
    const iterator = split(name, letters("-"));
    const parts = pinned(new Vec<Bytes>());
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) parts.push(next);
    if (parts.length === 0) return null;
    const bytes = parts.pop();
    const selector = selectorParse(bytes);
    if (selector === null) return null;
    const bytess = parts.all();
    const modifiers = pinned(new Vec<Modifier>());
    const found = bytess.every(item => {
      const modifier = modifierParse(item);
      if (modifier !== null) modifiers.push(modifier);
      return modifier !== null;
    });
    if (!found) return null;
    sortSlice(modifiers.all(), modifierCmp);
    modifiers.dedup((x, y) => x === y);
    return new GroupName(selector, modifiers);
  }
}

/** A `customGroups` element that `groups` refers to. */
class CustomGroup implements Value {
  constructor(
    readonly elementNamePattern: Pinned<Vec<Pinned<Buf>>>,
    readonly selector: Selector | null,
    readonly modifiers: u8,
    /** Its index in `groups`. */
    readonly group: usize,
  ) {}
}

export class Options implements Value {
  constructor(
    readonly partitionByNewline: boolean,
    readonly partitionByComment: boolean,
    readonly sortSideEffects: boolean,
    readonly isDescending: boolean,
    readonly ignoreCase: boolean,
    readonly newlinesBetween: boolean,
    readonly internalPattern: Inline<Pinned<Vec<Pinned<Buf>>>>,
    /**
     * For each boundary between two groups, the value of a `{ "newlinesBetween": .. }` marker there. Empty if there
     * are none.
     */
    readonly newlineBoundaryOverrides: Inline<Pinned<Vec<boolean | null>>>,
    readonly customGroups: Inline<Pinned<Vec<CustomGroup>>>,
    /** By priority: a selector, modifiers, and the index in `groups`. */
    readonly predefinedGroups: Inline<Pinned<Vec<[Selector, u8, usize]>>>,
    readonly unknownGroup: usize,
    /** A group matches all side-effect imports, so they're moved there even though they aren't sorted. */
    readonly regroupsSideEffect: boolean,
    readonly regroupsSideEffectStyle: boolean,
    /** Treat side-effect imports as barriers. oxfmt only keeps them at their index and lets other imports move past them. */
    readonly stopsAtSideEffects: boolean,
  ) {}

  /** `GroupMatcher::compute_group_index` */
  groupOf(this: Pinned<Options>, source: Bytes, selectors: u16, modifiers: u8): usize {
    const custom =
      this.customGroups.all().find(item => {
        const holds = item.elementNamePattern.length === 0 || item.elementNamePattern.all().some(x => globMatch(x.bytes(), source));
        return (
          holds && (item.selector === null || (selectors & selectorBit(item.selector)) !== 0) && (item.modifiers & (~modifiers & 255)) === 0
        );
      }) ?? null;
    if (custom !== null) return custom.group;
    const selectors2 = this.predefinedGroups.all();
    const predefined = selectors2.find(item => (selectors & selectorBit(item[0])) !== 0 && (item[1] & (~modifiers & 255)) === 0) ?? null;
    return predefined !== null ? predefined[2] : this.unknownGroup;
  }
}

/** `fast_glob::globMatch`. `bunGlob` is a port of the same `glob-match`. */
function globMatch(pattern: Bytes, source: Bytes): boolean {
  return fastGlobMatch(pattern, source);
}

function invalid(what: string): Buf {
  return Buf.ofText(`Invalid \`sortImports\` configuration: ${what}`);
}

function optionsBoolean(config: Json, name: string, default_: boolean): boolean {
  const json = jsonGet(config, bytesNear(name));
  if (json === null || (json !== null && json.kind === JsonKind.Null)) return default_;
  if (json !== null && json.kind === JsonKind.Bool) return json.value;
  throw new ThrownVecU8(invalid(`\`${name}\` must be a boolean`));
}

function strings(value: Json, name: string): Vec<Pinned<Buf>> {
  const items = jsonAsArray(value);
  if (items === null) {
    throw new ThrownVecU8(invalid(`\`${name}\` must be an array of strings`));
  }
  const all = pinned(new Vec<Pinned<Buf>>());
  all.reserve(items.length);
  for (const item of items) {
    const str = jsonAsStr(item);
    if (str === null) {
      throw new ThrownVecU8(invalid(`\`${name}\` must be an array of strings`));
    }
    all.push(Buf.of(str));
  }
  return all.moved();
}

/** `value` is the raw JSON. Returns `null` if imports are left as they are. */
export function compile(value: Bytes, stopsAtSideEffects: boolean): Pinned<Options> | null {
  const config2 = parse(value);
  if (config2 !== null && config2.kind === JsonKind.Bool && !config2.value) return null;
  let config: Json;
  if (config2 !== null && config2.kind === JsonKind.Bool && config2.value) {
    config = { kind: JsonKind.Object, value: new Vec<[Pinned<Buf>, Json]>() };
  } else if (config2 !== null && config2.kind === JsonKind.Object) {
    config = config2;
  } else {
    throw new ThrownVecU8(invalid("it must be a boolean or an object"));
  }
  // The names in `groups`, and the markers between them.
  const groups = pinned(new Vec<Pinned<Vec<Pinned<Buf>>>>());
  const newlineBoundaryOverrides = pinned(new Vec<boolean | null>());
  const name = "groups";
  const value2 = jsonGet(config, bytesNear(name));
  const json: Json | null = value2 !== null ? (value2.kind !== JsonKind.Null ? value2 : null) : null;
  if (json === null) {
    const default_: Lasting<Lasting<string[]>[]> = [
      ["builtin"],
      ["external"],
      ["internal", "subpath"],
      ["parent", "sibling", "index"],
      ["style"],
      ["unknown"],
    ];
    for (const item of default_) {
      const all = pinned(new Vec<Pinned<Buf>>());
      all.reserve(item.length);
      for (const item2 of item) all.push(Buf.ofText(item2));
      groups.push(all);
    }
  } else {
    const items = jsonAsArray(json);
    if (items === null) throw new ThrownVecU8(invalid("`groups` must be an array"));
    if (items.length > 0 && items[0].kind === JsonKind.Object) {
      throw new ThrownVecU8(invalid('`{ "newlinesBetween" }` marker cannot appear at the start of `groups`'));
    }
    if (items.length > 0 && items[items.length - 1].kind === JsonKind.Object) {
      throw new ThrownVecU8(invalid('`{ "newlinesBetween" }` marker cannot appear at the end of `groups`'));
    }
    const count = Math.min(items.length, items.length - 1);
    if (
      anyFrom(0, count, i => {
        const item = items[i];
        const itemsItem = items[1 + i];
        return item.kind === JsonKind.Object && itemsItem.kind === JsonKind.Object;
      })
    ) {
      throw new ThrownVecU8(invalid('consecutive `{ "newlinesBetween" }` markers are not allowed in `groups`'));
    }
    let pendingOverride: boolean | null = null;
    for (const item of items) {
      const other = item;
      if (other.kind === JsonKind.Object) {
        const json = jsonGet(item, letters("newlinesBetween"));
        const marker = json !== null ? jsonAsBool(json) : null;
        if (marker === null) throw new ThrownVecU8(invalid('a marker in `groups` must be `{ "newlinesBetween": boolean }`'));
        pendingOverride = marker;
        continue;
      }
      const names: Pinned<Vec<Pinned<Buf>>> = other.kind === JsonKind.String ? vecOf([other.value.clone()]) : strings(other, "groups");
      if (groups.length !== 0) {
        const old = pendingOverride;
        pendingOverride = null;
        newlineBoundaryOverrides.push(old);
      }
      groups.push(names);
    }
  }
  const definitions = pinned(new Records<Definition>());
  const name2 = "customGroups";
  const value3 = jsonGet(config, bytesNear(name2));
  const json2: Json | null = value3 !== null ? (value3.kind !== JsonKind.Null ? value3 : null) : null;
  let jsons: Lasting<Json[]> | null;
  if (json2 !== null) {
    const jsons2 = jsonAsArray(json2);
    if (jsons2 === null) throw new ThrownVecU8(invalid("`customGroups` must be an array"));
    jsons = jsons2;
  } else {
    jsons = null;
  }
  const all: Lasting<Json[]> = jsons !== null ? jsons : [];
  for (const item of all) {
    const name = "groupName";
    const value = jsonGet(item, bytesNear(name));
    const json: Json | null = value !== null ? (value.kind !== JsonKind.Null ? value : null) : null;
    const bytes: Bytes | null = json !== null ? jsonAsStr(json) : null;
    const x = pinned(Buf.of(bytes ?? NOTHING));
    const name2 = "elementNamePattern";
    const value2 = jsonGet(item, bytesNear(name2));
    const json2: Json | null = value2 !== null ? (value2.kind !== JsonKind.Null ? value2 : null) : null;
    const bufs: Pinned<Vec<Pinned<Buf>>> | null = json2 !== null ? strings(json2, "elementNamePattern") : null;
    const vec = bufs ?? pinned(new Vec<Pinned<Buf>>());
    const name3 = "selector";
    const value3 = jsonGet(item, bytesNear(name3));
    const json3: Json | null = value3 !== null ? (value3.kind !== JsonKind.Null ? value3 : null) : null;
    let selector: Selector | null;
    if (json3 === null) {
      selector = null;
    } else {
      const name = jsonAsStr(json3);
      const selector2: Selector | null = name !== null ? selectorParse(name) : null;
      if (selector2 === null) throw new ThrownVecU8(invalid("unknown `selector` in `customGroups`"));
      selector = selector2;
    }
    const name4 = "modifiers";
    const value4 = jsonGet(item, bytesNear(name4));
    const json4: Json | null = value4 !== null ? (value4.kind !== JsonKind.Null ? value4 : null) : null;
    let modifiers: Pinned<Vec<Modifier>>;
    if (json4 === null) {
      modifiers = new Vec<Modifier>();
    } else {
      const bufs = strings(json4 as Json, "modifiers").all();
      const vec = pinned(new Vec<Modifier>());
      vec.reserve(bufs.length);
      for (const buf of bufs) {
        const modifier = modifierParse(buf.bytes());
        if (modifier === null) throw new ThrownVecU8(invalid("unknown modifier in `customGroups`"));
        vec.push(modifier);
      }
      modifiers = vec;
    }
    definitions.push(new Definition(/* name */ x.moved(), /* elementNamePattern */ vec.moved(), selector, modifiers.moved()));
  }
  const partitionByNewline = optionsBoolean(config, "partitionByNewline", false);
  const newlinesBetween = optionsBoolean(config, "newlinesBetween", true);
  const sortSideEffects = optionsBoolean(config, "sortSideEffects", false);
  // `SortImportsOptions::validate`
  if (partitionByNewline && newlineBoundaryOverrides.all().some(x => x !== null)) {
    throw new ThrownVecU8(invalid('`partitionByNewline` and per-group `{ "newlinesBetween" }` markers cannot be used together'));
  }
  if (partitionByNewline && newlinesBetween)
    throw new ThrownVecU8(invalid("`partitionByNewline: true` and `newlinesBetween: true` cannot be used together"));
  for (const part of groups.all()) {
    for (const name of part.all()) {
      const name2 = name.bytes();
      if (!!(isText(name2, "unknown") || GroupName.parse(name2) !== null)) continue;
      if (!definitions.all().some(x => isSame(x.name.bytes(), name.bytes()))) {
        throw new ThrownVecU8(invalid(`unknown group name \`${asUtf8(name.bytes())}\` in \`groups\``));
      }
    }
  }
  const found =
    definitions.all().find(item => {
      const name = item.name.bytes();
      return isText(name, "unknown") || GroupName.parse(name) !== null;
    }) ?? null;
  const definition = found;
  if (definition !== null) {
    throw new ThrownVecU8(
      invalid(
        `\`customGroups\` name \`${asUtf8(definition.name.bytes())}\` conflicts with a predefined group name; predefined names and \`unknown\` cannot be used as \`groupName\``,
      ),
    );
  }
  // `GroupMatcher::new`
  let unknownGroup: usize = groups.length;
  const predefined = pinned(new Vec<[GroupName, usize]>());
  const bufs = groups.all();
  for (let part = 0; part < bufs.length; part++) {
    const names = bufs[part];
    for (const name of names.all()) {
      const group = GroupName.parse(name.bytes());
      if (isText(name.bytes(), "unknown")) unknownGroup = part;
      else if (group !== null) predefined.push([group, part]);
    }
  }
  mergeSortSliceBy<[GroupName, usize]>(predefined.all(), (a, b) => {
    const order = selectorCmp(a[0].selector, b[0].selector);
    const x = order !== 0 ? order : orderOf(b[0].modifiers.length, a[0].modifiers.length);
    return x !== 0 ? x : orderOfAll<Modifier>(a[0].modifiers.all(), b[0].modifiers.all(), (x, y) => modifierCmp(x, y));
  });
  const definitions2 = definitions.all();
  const customGroups = pinned(new Vec<CustomGroup>());
  for (const item of definitions2) {
    const f = (definition: Pinned<Definition>): CustomGroup | null => {
      const bufs = groups.all();
      const group = lastPositionFrom(0, bufs.length, i => {
        const name = definition.name;
        return bufs[i].all().some(other => isSame(other.bytes(), name.bytes()));
      });
      if (group === null) return null;
      const elementNamePattern = definition.elementNamePattern;
      const selector = definition.selector;
      const modifiers = definition.modifiers.all();
      let sum: u8 = 0;
      for (const modifier of modifiers) sum |= modifierBit(modifier);
      return new CustomGroup(elementNamePattern, selector, /* modifiers */ sum, group);
    };
    const customGroup = f(item);
    if (customGroup === null) continue;
    customGroups.push(customGroup);
  }
  const partitionByComment = optionsBoolean(config, "partitionByComment", false);
  const name3 = "order";
  const value4 = jsonGet(config, bytesNear(name3));
  const json3: Json | null = value4 !== null ? (value4.kind !== JsonKind.Null ? value4 : null) : null;
  const bytes: Bytes | null | undefined = json3 !== null ? jsonAsStr(json3) : undefined;
  let isDescending: boolean;
  if (bytes === undefined || (bytes !== undefined && bytes !== null && isText(bytes, "asc"))) isDescending = false;
  else if (bytes !== undefined && bytes !== null && isText(bytes, "desc")) isDescending = true;
  else throw new ThrownVecU8(invalid('`order` must be "asc" or "desc"'));
  const ignoreCase = optionsBoolean(config, "ignoreCase", true);
  const name4 = "internalPattern";
  const value5 = jsonGet(config, bytesNear(name4));
  const json4: Json | null = value5 !== null ? (value5.kind !== JsonKind.Null ? value5 : null) : null;
  const bufs2: Pinned<Vec<Pinned<Buf>>> =
    json4 === null ? vecOf([Buf.ofText("~/"), Buf.ofText("@/"), Buf.ofText("#")]) : strings(json4, "internalPattern");
  const groupNames = predefined.all();
  const regroupsSideEffect =
    groupNames.some(x => x[0].selector === Selector.SideEffect && x[0].modifiers.length === 0) ||
    customGroups.all().some(x => x.selector === Selector.SideEffect && x.elementNamePattern.length === 0 && x.modifiers === 0);
  const predefinedGroupNames = predefined.all();
  const regroupsSideEffectStyle =
    predefinedGroupNames.some(x => x[0].selector === Selector.SideEffectStyle && x[0].modifiers.length === 0) ||
    customGroups.all().some(x => x.selector === Selector.SideEffectStyle && x.elementNamePattern.length === 0 && x.modifiers === 0);
  let holds2: boolean = stopsAtSideEffects && !sortSideEffects;
  if (holds2) {
    const groupNames = predefined.all();
    const it =
      groupNames.some(x => x[0].selector === Selector.SideEffect && x[0].modifiers.length === 0) ||
      customGroups.all().some(x => x.selector === Selector.SideEffect && x.elementNamePattern.length === 0 && x.modifiers === 0);
    holds2 = !it;
  }
  let x17 = holds2;
  if (x17) {
    const groupNames = predefined.all();
    const it =
      groupNames.some(x => x[0].selector === Selector.SideEffectStyle && x[0].modifiers.length === 0) ||
      customGroups.all().some(x => x.selector === Selector.SideEffectStyle && x.elementNamePattern.length === 0 && x.modifiers === 0);
    x17 = !it;
  }
  const groupNames2 = predefined.all();
  const vec = pinned(new Vec<[Selector, u8, usize]>());
  vec.reserve(groupNames2.length);
  for (const item of groupNames2) {
    const group = item[0];
    const selector = group.selector;
    const modifiers = group.modifiers.all();
    let sum: u8 = 0;
    for (const modifier of modifiers) sum |= modifierBit(modifier);
    vec.push([selector, sum, item[1]]);
  }
  return new Options(
    partitionByNewline,
    partitionByComment,
    sortSideEffects,
    isDescending,
    ignoreCase,
    newlinesBetween,
    /* internalPattern */ bufs2.moved(),
    newlineBoundaryOverrides.moved(),
    customGroups.moved(),
    /* predefinedGroups */ vec.moved(),
    unknownGroup,
    regroupsSideEffect,
    regroupsSideEffectStyle,
    /* stopsAtSideEffects */ x17,
  );
}

class Definition implements Value {
  constructor(
    readonly name: Inline<Pinned<Buf>>,
    readonly elementNamePattern: Inline<Pinned<Vec<Pinned<Buf>>>>,
    public selector: Selector | null,
    readonly modifiers: Inline<Pinned<Vec<Modifier>>>,
  ) {}

  moved(): Definition {
    return new Definition(this.name.moved(), this.elementNamePattern.moved(), this.selector, this.modifiers.moved());
  }

  become(this: Pinned<Definition>, other: Definition): void {
    this.name.become(other.name);
    this.elementNamePattern.become(other.elementNamePattern);
    this.selector = other.selector;
    this.modifiers.become(other.modifiers);
  }
}
