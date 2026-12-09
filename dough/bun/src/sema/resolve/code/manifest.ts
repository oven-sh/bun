"use on demand";
"use among threads";
import { Buf, stripPrefixBytes } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, endsWithText, isSame, isText, startsWith, startsWithText } from "../../../../rust/bytes.ts";
import { boxed } from "../../../../rust/pointers.ts";
import { Vec, mappedList, pinned, vecOf } from "../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { withoutTrailingSlash } from "../../../bun-core/index.ts";
import { containsChar, globLengthCompare } from "../../../bun-core/string/immutable.ts";
import type { StackCheck } from "../../../bun-core/util.ts";
import { sortSliceBy } from "../../../collections/index-sort.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { alloc } from "../../../model/alloc/mimalloc-arena.ts";
import { init, isSafeToRecurse } from "../../../model/core/util.ts";
import { sliceIn, sliceIn_U8 } from "../../fold.ts";
import { type Json, JsonKind, jsonAsObject, jsonAsStr } from "../../json.ts";
import { DeclaredModuleType } from "../../module-format.ts";
import { type Resolver, ancestors, basename, inside, join, normalizedForLookup, parentDirectory, rootLength } from "../../resolve.ts";
import { CodeImportKind, getFirst, resolverCodeHost, resolverCodeOptions, resolverCodeState, resolverReadManifestText } from "../code.ts";
import { type DeclaredSideEffects, DeclaredSideEffectsKind, EnclosingPackage, FileSearch, FoundCodeKind } from "../code-host.ts";
import { AOT_CONDITION } from "./options.ts";
import { isInNodeModules, resolverModulePath } from "./search.ts";
import "../../session.ts";

export const enum ExportsEntryKind {
  Invalid,
  Null,
  Target,
  Array,
  Map,
}
export type ExportsEntry =
  | { readonly kind: ExportsEntryKind.Invalid }
  | { readonly kind: ExportsEntryKind.Null }
  | { readonly kind: ExportsEntryKind.Target; readonly value: Bytes }
  | { readonly kind: ExportsEntryKind.Array; readonly value: Lasting<ExportsEntry[]> }
  | { readonly kind: ExportsEntryKind.Map; readonly value: ExportsMap };

export class ExportsMap implements Value {
  constructor(
    readonly entries: Lasting<[Bytes, ExportsEntry][]>,
    readonly expansionKeys: Lasting<[Bytes, ExportsEntry][]>,
  ) {}
}

export class CodeManifest implements Value {
  constructor(
    public directory: Bytes,
    readonly name: Bytes,
    readonly version: Bytes,
    readonly moduleType: DeclaredModuleType,
    readonly exports: ExportsEntry | null,
    readonly namesAotCondition: boolean,
    readonly module: Bytes,
    readonly sideEffects: DeclaredSideEffects,
  ) {}

  package(this: Pinned<CodeManifest>): EnclosingPackage | null {
    "use inline";
    const hasIdentity = this.name.length !== 0 && this.version.length !== 0;
    return hasIdentity ? new EnclosingPackage(this.directory) : null;
  }
}

export function exportsEntryTargets(self: ExportsEntry): Vec<Bytes> {
  const targets = pinned(new Vec<Bytes>());
  const pending = pinned(vecOf([self]));
  while (pending.length > 0) {
    const entry = pending.pop();
    switch (entry.kind) {
      case ExportsEntryKind.Invalid:
      case ExportsEntryKind.Null:
        break;
      case ExportsEntryKind.Target: {
        const target = entry.value;
        targets.push(target);
        break;
      }
      case ExportsEntryKind.Array: {
        const items = entry.value;
        for (let i = items.length - 1; i >= 0; i--) pending.push(items[i]);
        break;
      }
      case ExportsEntryKind.Map: {
        const map = entry.value;
        const all = map.entries;
        for (let i = all.length - 1; i >= 0; i--) pending.push(all[i][1]);
        break;
      }
    }
  }
  return targets.moved();
}

export function resolverCodeManifest(self: Pinned<Resolver>, directory: Bytes): Pinned<CodeManifest> | null {
  const directory2 = withoutTrailingSlash(directory);
  const manifests = resolverCodeState(self).manifests;
  const known = manifests.lookUp(directory2);
  if (known !== undefined) return known;
  const normalized = normalizedForLookup(directory2);
  if (normalized !== null) return resolverCodeManifest(self, normalized.bytes());
  const directory3 = self.keep(directory2);
  return manifests.insert(directory3, resolverReadCodeManifest(self, directory3));
}

export function resolverNearestCodeManifest(self: Pinned<Resolver>, directory: Bytes): Pinned<CodeManifest> | null {
  const iterator = pinned(ancestors(directory));
  let found: Pinned<CodeManifest> | null = null;
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    const manifest = resolverCodeManifest(self, next);
    if (manifest !== null) {
      found = manifest;
      break;
    }
  }
  return found;
}

function resolverNearestNamedManifest(self: Pinned<Resolver>, directory: Bytes): Pinned<CodeManifest> | null {
  const byDirectory = resolverCodeState(self).namedManifests;
  const known = byDirectory.lookUp(directory);
  if (known !== undefined) return known;
  const iterator = pinned(ancestors(directory));
  let nearest: Pinned<CodeManifest> | null = null;
  for (let ancestor = iterator.iteratorNext(); ancestor !== null; ancestor = iterator.iteratorNext()) {
    const manifest = resolverCodeManifest(self, ancestor);
    if (manifest !== null && manifest.name.length !== 0) {
      nearest = manifest;
      break;
    }
  }
  return byDirectory.insert(directory, nearest);
}

export function resolverModuleTypeManifest(self: Pinned<Resolver>, directory: Bytes): Pinned<CodeManifest> | null {
  const directory2 = withoutTrailingSlash(directory);
  if (directory2.length === rootLength(directory2) || !self.isDir(directory2)) return null;
  const manifest = resolverCodeManifest(self, directory2);
  if (manifest !== null) return manifest;
  const iterator = pinned(ancestors(directory2));
  let found: Pinned<CodeManifest> | null = null;
  let count = 0;
  for (let ancestor = iterator.iteratorNext(); ancestor !== null; ancestor = iterator.iteratorNext()) {
    if (!(count++ >= 1)) continue;
    const manifest = resolverCodeManifest(self, ancestor);
    if (manifest !== null && manifest.name.length !== 0) {
      found = manifest;
      break;
    }
  }
  return found;
}

export function resolverEnclosingPackage(self: Pinned<Resolver>, path: Bytes): EnclosingPackage | null {
  if (!startsWithText(path, "/")) return null;
  const iterator = pinned(ancestors(parentDirectory(path)));
  let found: EnclosingPackage | null = null;
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    const f = (ancestor: Bytes): EnclosingPackage | null => {
      const manifest = resolverCodeManifest(self, ancestor);
      if (manifest === null) return null;
      return manifest.package();
    };
    const nextF = f(next);
    if (nextF !== null) {
      found = nextF;
      break;
    }
  }
  return found;
}

export function resolverIsInAotPackage(self: Pinned<Resolver>, path: Bytes): boolean {
  return resolverAotPackageDirectory(self, path) !== null;
}

export function resolverAotPackageDirectory(self: Pinned<Resolver>, path: Bytes): Bytes | null {
  if (!startsWithText(path, "/")) return null;
  const directory = parentDirectory(path);
  const byDirectory = resolverCodeState(self).aotPackageDirectories;
  const known = byDirectory.lookUp(directory);
  if (known !== undefined) return known;
  const found = resolverFindAotPackageDirectory(self, directory);
  return byDirectory.insert(directory, found);
}

function resolverFindAotPackageDirectory(self: Pinned<Resolver>, directory: Bytes): Bytes | null {
  const iterator = pinned(ancestors(directory));
  let manifest: Pinned<CodeManifest> | null = null;
  for (let ancestor = iterator.iteratorNext(); ancestor !== null; ancestor = iterator.iteratorNext()) {
    if (isText(basename(ancestor), "node_modules")) break;
    const it = resolverCodeManifest(self, ancestor);
    if (it !== null && (it.exports !== null || it.namesAotCondition)) {
      manifest = it;
      break;
    }
  }
  if (manifest === null) return null;
  return manifest.namesAotCondition ? manifest.directory : null;
}

export function resolverIsSamePackage(self: Pinned<Resolver>, importer: Bytes, path: Bytes): boolean {
  if (!startsWithText(importer, "/")) return false;
  const manifest = resolverNearestCodeManifest(self, parentDirectory(importer));
  if (manifest === null) return false;
  const relative = stripPrefixBytes(path, manifest.directory);
  if (!(relative !== null && startsWithText(relative, "/") && !isInNodeModules(relative))) return false;
  const codeManifest = resolverNearestCodeManifest(self, parentDirectory(path));
  return codeManifest !== null && manifest === codeManifest;
}

export function resolverDeclaredSideEffects(self: Pinned<Resolver>, path: Bytes): DeclaredSideEffects {
  if (!startsWithText(path, "/")) return { kind: DeclaredSideEffectsKind.Unspecified };
  const directory = parentDirectory(path);
  const manifest = resolverNearestNamedManifest(self, directory);
  const declared: DeclaredSideEffects = manifest !== null ? manifest.sideEffects : { kind: DeclaredSideEffectsKind.Unspecified };
  if (declared.kind === DeclaredSideEffectsKind.Unspecified) return declared;
  const iterator = pinned(ancestors(directory));
  let sum: Bytes | null = null;
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    if (isText(basename(next), "node_modules")) break;
    if (!!startsWithText(basename(next), "@")) continue;
    sum = next;
  }
  const installedPackage = sum !== null && isInNodeModules(path) ? sum : null;
  const own = installedPackage !== null ? resolverCodeManifest(self, installedPackage) : null;
  if (own !== null && own.name.length !== 0 && own.sideEffects.kind === DeclaredSideEffectsKind.Unspecified) {
    return { kind: DeclaredSideEffectsKind.Unspecified };
  }
  const iterator2 = pinned(ancestors(directory));
  let found: boolean = false;
  for (let next = iterator2.iteratorNext(); next !== null; next = iterator2.iteratorNext()) {
    if (isText(basename(next), "node_modules")) break;
    const manifest = resolverCodeManifest(self, next);
    if (manifest === null) continue;
    const main = resolverFindMainBesideModule(self, manifest, path);
    if (main !== null) {
      const declared = manifest.sideEffects;
      const file = main.bytes();
      if (declared.kind === DeclaredSideEffectsKind.Listed) {
        const directory = declared.directory;
        const entries = declared.entries;
        const host = resolverCodeHost(self);
        if (entries.some(x => host.namesFileWithSideEffects(directory, x, file))) {
          found = true;
          break;
        }
      }
    }
  }
  if (found) return { kind: DeclaredSideEffectsKind.Unspecified };
  const iterator3 = pinned(ancestors(directory));
  let declaredSideEffects2: DeclaredSideEffects | null = null;
  for (let next = iterator3.iteratorNext(); next !== null; next = iterator3.iteratorNext()) {
    if (isText(basename(next), "node_modules")) break;
    const manifest = resolverCodeManifest(self, next);
    if (manifest === null) continue;
    const declared = manifest.sideEffects;
    if (declared.kind === DeclaredSideEffectsKind.Listed) {
      const directory = declared.directory;
      const entries = declared.entries;
      const host = resolverCodeHost(self);
      if (entries.some(x => host.namesFileWithSideEffects(directory, x, path))) {
        declaredSideEffects2 = manifest.sideEffects;
        break;
      }
    }
  }
  return declaredSideEffects2 ?? declared;
}

/** The file that "main" names in `manifest`, if an import of its directory takes `module` for "module". */
function resolverFindMainBesideModule(self: Pinned<Resolver>, manifest: Pinned<CodeManifest>, module: Bytes): Pinned<Buf> | null {
  const isListed = manifest.sideEffects.kind === DeclaredSideEffectsKind.Listed;
  const named = pinned(join(manifest.directory, manifest.module));
  if (!isListed || manifest.module.length === 0 || !startsWith(module, named.bytes())) return null;
  const search = new FileSearch(
    manifest.directory,
    /* specifier */ letters("."),
    CodeImportKind.Import,
    resolverCodeOptions(self).prefersModuleField,
  );
  const codeFile = resolverCodeHost(self).findCodeFile(search);
  if (codeFile.kind !== FoundCodeKind.File) return null;
  const path = codeFile.path;
  const required = codeFile.required;
  const linksFollowed = codeFile.linksFollowed;
  if (required !== null) {
    const buffer = linksFollowed ? path : pinned(resolverModulePath(self, path.bytes()));
    let buf: Pinned<Buf> | null;
    buf = isSame(buffer.bytes(), module) ? required : null;
    if (buf !== null) return linksFollowed ? buf : resolverModulePath(self, buf.bytes());
  }
  return null;
}

function resolverReadCodeManifest(self: Pinned<Resolver>, directory: Bytes): Pinned<CodeManifest> | null {
  const path = pinned(inside(directory, letters("package.json")));
  if (!self.isFile(path.bytes())) return null;
  const session = self.session;
  const text = resolverReadManifestText(self, path.bytes());
  if (text === null) return null;
  const json = resolverCodeHost(self).parseRuntimePackageJson(cowDeref_U8s(text));
  if (json === null) return null;
  const codeManifest = readManifest(directory, json);
  if (codeManifest === null) return null;
  const manifest = alloc(codeManifest);
  return manifest;
}

export function buildExportsEntry(json: Json): ExportsEntry {
  return buildEntry(json, init());
}

function buildEntry(json: Json, stack: StackCheck): ExportsEntry {
  if (!isSafeToRecurse(stack)) return { kind: ExportsEntryKind.Invalid };
  switch (json.kind) {
    case JsonKind.Null:
      return { kind: ExportsEntryKind.Null };
    case JsonKind.Bool:
    case JsonKind.Number:
      return { kind: ExportsEntryKind.Invalid };
    case JsonKind.String: {
      const target = json.value;
      return { kind: ExportsEntryKind.Target, value: sliceIn_U8(target.bytes()) };
    }
    case JsonKind.Array:
      return {
        kind: ExportsEntryKind.Array,
        value: mappedList<Json, ExportsEntry>(json.value.all(), item => buildEntry(item, stack)).all(),
      };
    case JsonKind.Object: {
      const properties = json.value;
      return buildMap(properties.all(), stack);
    }
  }
}

function buildMap(properties: Lasting<[Pinned<Buf>, Json][]>, stack: StackCheck): ExportsEntry {
  if (properties.length >= 1) {
    const first = properties[0];
    const rest = subarray(properties, 1);
    if (rest.some(x => startsWithText(x[0].bytes(), ".") !== startsWithText(first[0].bytes(), "."))) {
      return { kind: ExportsEntryKind.Invalid };
    }
  }
  const all = pinned(new Vec<[Bytes, ExportsEntry]>());
  all.reserve(properties.length);
  for (const [key, value] of properties) all.push([sliceIn_U8(key.bytes()), buildEntry(value, stack)]);
  const entries = all.all();
  const expansionKeys = pinned(new Vec<[Bytes, ExportsEntry]>());
  for (const entry of entries) {
    const key = entry[0];
    if (!(endsWithText(key, "/") || containsChar(key, ch("*")))) continue;
    expansionKeys.push(entry);
  }
  sortSliceBy<[Bytes, ExportsEntry]>(expansionKeys.all(), (a, b) => globLengthCompare(a[0], b[0]));
  const box = boxed(new ExportsMap(entries, sliceIn(expansionKeys.all())));
  return { kind: ExportsEntryKind.Map, value: box.value };
}

function readManifest(directory: Bytes, json: Json): Pinned<CodeManifest> | null {
  if (jsonAsObject(json) === null) return null;
  const emptyStringProperty = nonEmptyStringProperty(json, letters("type"));
  const moduleType =
    emptyStringProperty !== null && isText(emptyStringProperty, "commonjs")
      ? DeclaredModuleType.CommonJs
      : emptyStringProperty !== null && isText(emptyStringProperty, "module")
        ? DeclaredModuleType.Esm
        : DeclaredModuleType.Unknown;
  const json2 = getFirst(json, letters("exports"));
  const root = json2 !== null ? buildExportsEntry(json2) : null;
  const exports: ExportsEntry | null = root !== null ? (root.kind !== ExportsEntryKind.Null ? root : null) : null;
  const name = nonEmptyStringProperty(json, letters("name")) ?? NOTHING;
  const version = nonEmptyStringProperty(json, letters("version")) ?? NOTHING;
  const nameSliceIn = sliceIn_U8(name);
  const versionSliceIn = sliceIn_U8(version);
  const json3 = getFirst(json, letters("imports"));
  const root2 = json3 !== null ? buildExportsEntry(json3) : null;
  const exportsEntry: ExportsEntry | null = root2 !== null ? (root2.kind !== ExportsEntryKind.Null ? root2 : null) : null;
  let namesAotCondition: boolean = false;
  for (const item of [exports, exportsEntry] as const) {
    if (item === null) continue;
    if (namesCondition(item, AOT_CONDITION)) {
      namesAotCondition = true;
      break;
    }
  }
  const module = sliceIn_U8(nonEmptyStringProperty(json, letters("module")) ?? NOTHING);
  const sideEffects = readSideEffects(directory, json);
  return new CodeManifest(directory, nameSliceIn, versionSliceIn, moduleType, exports, namesAotCondition, module, sideEffects);
}

function namesCondition(entry: ExportsEntry, condition: Bytes): boolean {
  if (!isSafeToRecurse(init())) return false;
  switch (entry.kind) {
    case ExportsEntryKind.Invalid:
    case ExportsEntryKind.Null:
    case ExportsEntryKind.Target:
      return false;
    case ExportsEntryKind.Array:
      return entry.value.some(x => namesCondition(x, condition));
    case ExportsEntryKind.Map: {
      const map = entry.value;
      return map.entries.some(([key, entry]) => {
        return isSame(key, condition) || namesCondition(entry, condition);
      });
    }
  }
}

function readSideEffects(directory: Bytes, json: Json): DeclaredSideEffects {
  const json2 = getFirst(json, letters("sideEffects"));
  if (json2 !== null && json2.kind === JsonKind.Bool && !json2.value) return { kind: DeclaredSideEffectsKind.None };
  if (json2 !== null && json2.kind === JsonKind.Array) {
    const all = json2.value.all();
    const entries = pinned(new Vec<Bytes>());
    for (const item of all) {
      const list = jsonAsStr(item);
      if (list === null) continue;
      entries.push(sliceIn_U8(list));
    }
    if (entries.length === 0) return { kind: DeclaredSideEffectsKind.None };
    return { kind: DeclaredSideEffectsKind.Listed, directory, entries: sliceIn<Bytes>(entries.all()) };
  }
  return { kind: DeclaredSideEffectsKind.Unspecified };
}

export function nonEmptyStringProperty(json: Json, key: Bytes): Bytes | null {
  const json2 = getFirst(json, key);
  if (json2 === null) return null;
  const text = jsonAsStr(json2);
  if (text === null) return null;
  return text.length !== 0 ? text : null;
}
