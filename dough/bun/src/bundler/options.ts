"use on demand";
"use among threads";
import { Buf, oneByte, stripPrefix } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, bytesOf, isAsciiDigit, isText, kept, startsWithText } from "../../rust/bytes.ts";
import { caught, orderOf, unreachable } from "../../rust/core.ts";
import { displayed } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { at5, lastPositionFrom, positionFrom } from "../../rust/lists.ts";
import { type Aim, Ptr, aim, aimed } from "../../rust/pointers.ts";
import { Pulled, Vec, mappedList, pinned, roomy, vecOf } from "../../rust/vec.ts";
import { Relaxed, bitOf, ch, int, letters, subarray, u64 } from "dough";
import { CallUnwrap, type EString, Undefined } from "../ast/e.ts";
import { DataKind } from "../ast/expr.ts";
import { Kind0, LOC_EMPTY, type Log, type Msg, RANGE_NONE, Source } from "../ast/index.ts";
import { Loader as LoaderLoader } from "../ast/loader.ts";
import { storeRefAsPtr } from "../ast/nodes.ts";
import { ReactCompilerMode } from "../ast/runtime.ts";
import { Target, targetIsBun, targetProcessBrowserDefineValue } from "../ast/target.ts";
import { SEP, SEP_STR } from "../bun-alloc/index.ts";
import { CONTENT_HASH_DEFAULT_LEN, ContentHash, formatJsonStringUtf8, jsonFormatterUTF8OptionsDefault, quote } from "../bun-core/fmt.ts";
import { DEFINE, EXTERNAL, LOADERS, MACROS, handleOom, handleOom2 } from "../bun-core/global.ts";
import { replaceChar, replaceCharInPlace } from "../bun-core/index.ts";
import {
  contains,
  endsWithChar,
  immutableIndexOfChar,
  indexOf,
  split,
  splitOnceChar,
  startsWithChar,
} from "../bun-core/string/immutable.ts";
import { MAX_PATH_BYTES, OfBridgeVecU8AsWrite_2, WriteWriteFmt, fdCwd, vecWriteAll } from "../bun-core/util.ts";
import { type Framework, Graph } from "./bundle-v2.ts";
import { copyEnvForDefine, defineDataFromInput, defineInit } from "./defines.ts";
import type { OutputFile } from "./output-file.ts";
import { StringArrayHashMap, StringHashMap, StringSet } from "../collections/array-hash-map.ts";
import { OfBytes2 } from "../common/manuals.ts";
import {
  DOT_ENV_BEHAVIOR_LoadAll,
  DOT_ENV_BEHAVIOR_LoadAllWithoutInlining,
  DotEnvBehavior,
  type Loader as DotenvEnvLoaderLoader,
} from "../dotenv/env-loader.ts";
import {
  CSS,
  Category,
  HTML,
  JAVASCRIPT,
  JSON,
  type MimeType,
  OTHER,
  WASM,
  byExtension as mimeTypeByExtension,
  byExtensionNoDefault,
} from "../http-types/mime-type.ts";
import { Define, DefineData, Options } from "../js-parser/index.ts";
import { type AllowUnresolved, AllowUnresolvedKind, Features, cloneAllowUnresolved } from "../js-parser/parser.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../model/alloc/borrow.ts";
import { ForceNodeEnv, Format, loaderFromApi, targetFromApi } from "../options-types/bundle-enums.ts";
import { CompileTarget } from "../options-types/compile-target.ts";
import { GlobalCache } from "../options-types/global-cache.ts";
import { Pragma } from "../options-types/jsx.ts";
import { OfflineMode } from "../options-types/offline-mode.ts";
import { type BunInstall, LoaderMap, PackagesMode, SourceMapMode, type StringMap, type TransformOptions } from "../options-types/schema.ts";
import {
  PathName,
  bunPathsStripPrefix,
  dirname,
  extension,
  hasLeadingSep,
  hasTrailingSep,
  isPackagePath,
  isSep,
  root,
  toNative,
  volume as pathsVolume,
} from "../paths/index.ts";
import { Alias } from "../resolve-builtins/hardcoded-module.ts";
import { NODE_BUILTIN_PATTERNS } from "../resolve-builtins/node-builtins.ts";
import { DataURL } from "../resolver/data-url.ts";
import { FileSystem } from "../resolver/index.ts";
import { ExternalModules, WildcardPattern } from "../resolver/options.ts";
import { resolveKeepingSep } from "../resolver/resolver.ts";
import { ThrownSysErrorError } from "../sys/error.ts";
import { File } from "../sys/file.ts";
import { OwnedURL } from "../url/index.ts";

const DEFAULT_LOADER_EXT_BUN_TABLE: Lasting<Bytes[]> = [letters(".node"), letters(".html")];

const DEFAULT_LOADER_EXT_TABLE: Lasting<Bytes[]> = [
  letters(".jsx"),
  letters(".json"),
  letters(".js"),
  letters(".mjs"),
  letters(".cjs"),
  letters(".css"),
  letters(".ts"),
  letters(".tsx"),
  letters(".mts"),
  letters(".cts"),
  letters(".toml"),
  letters(".yaml"),
  letters(".yml"),
  letters(".wasm"),
  letters(".txt"),
  letters(".text"),
  letters(".jsonc"),
  letters(".json5"),
];

const TARGET_MAIN_FIELD_NAMES: [Bytes, Bytes, Bytes, Bytes] = [
  letters("browser"),
  letters("module"),
  letters("main"),
  letters("jsnext:main"),
];

const DEFAULT_MAIN_FIELDS_BROWSER_TABLE: Lasting<Bytes[]> = [
  TARGET_MAIN_FIELD_NAMES[0],
  TARGET_MAIN_FIELD_NAMES[1],
  TARGET_MAIN_FIELD_NAMES[3],
  TARGET_MAIN_FIELD_NAMES[2],
];

const DEFAULT_MAIN_FIELDS_BUN_TABLE: Lasting<Bytes[]> = [
  TARGET_MAIN_FIELD_NAMES[1],
  TARGET_MAIN_FIELD_NAMES[2],
  TARGET_MAIN_FIELD_NAMES[3],
];

const DEFAULT_MAIN_FIELDS_NODE_TABLE: Lasting<Bytes[]> = [TARGET_MAIN_FIELD_NAMES[2], TARGET_MAIN_FIELD_NAMES[1]];

const DEFAULT_UNWRAP_COMMONJS_PACKAGES_TABLE: Lasting<Bytes[]> = [
  letters("react"),
  letters("react-is"),
  letters("react-dom"),
  letters("scheduler"),
  letters("react-client"),
  letters("react-server"),
  letters("react-refresh"),
];

const EXTENSION_ORDER_TABLE: Lasting<Bytes[]> = [
  letters(".jsx"),
  letters(".cjs"),
  letters(".js"),
  letters(".mjs"),
  letters(".mts"),
  letters(".tsx"),
  letters(".ts"),
  letters(".cts"),
  letters(".json"),
];

const EXTENSION_ORDER_TSX_ETC: Lasting<Bytes[]> = [
  letters(".tsx"),
  letters(".ts"),
  letters(".jsx"),
  letters(".cts"),
  letters(".cjs"),
  letters(".js"),
  letters(".mjs"),
  letters(".mts"),
  letters(".json"),
];

const EXT_WITH_NODE_TABLE: Lasting<Bytes[]> = [
  letters(".tsx"),
  letters(".ts"),
  letters(".jsx"),
  letters(".cts"),
  letters(".cjs"),
  letters(".js"),
  letters(".mjs"),
  letters(".mts"),
  letters(".json"),
  letters(".node"),
];

const MAIN_FIELD_EXTENSION_ORDER_TABLE: Lasting<Bytes[]> = [
  letters(".js"),
  letters(".cjs"),
  letters(".cts"),
  letters(".tsx"),
  letters(".ts"),
  letters(".jsx"),
  letters(".json"),
];

const MODULE_EXTENSION_ORDER_TABLE: Lasting<Bytes[]> = [
  letters(".mjs"),
  letters(".jsx"),
  letters(".mts"),
  letters(".js"),
  letters(".cjs"),
  letters(".tsx"),
  letters(".ts"),
  letters(".cts"),
  letters(".json"),
];

const MODULE_EXTENSION_ORDER_TSX_ETC: Lasting<Bytes[]> = [
  letters(".tsx"),
  letters(".jsx"),
  letters(".mts"),
  letters(".ts"),
  letters(".mjs"),
  letters(".js"),
  letters(".cts"),
  letters(".cjs"),
  letters(".json"),
];

const NM_EXT_WITH_NODE_TABLE: Lasting<Bytes[]> = [
  letters(".jsx"),
  letters(".cjs"),
  letters(".js"),
  letters(".mjs"),
  letters(".mts"),
  letters(".tsx"),
  letters(".ts"),
  letters(".cts"),
  letters(".json"),
  letters(".node"),
];

const OUT_EXTENSIONS_LIST_TABLE: Lasting<Bytes[]> = [
  letters(".js"),
  letters(".cjs"),
  letters(".mts"),
  letters(".cts"),
  letters(".ts"),
  letters(".tsx"),
  letters(".jsx"),
  letters(".json"),
];

class ToDirOfPlaceholder extends Ptr<Bytes> {
  constructor(private readonly it: Pinned<Placeholder>) {
    super();
  }

  get(): Bytes {
    return this.it.dir;
  }

  set(x: Bytes): void {
    this.it.dir = x;
  }
}

class ToExtOfPlaceholder extends Ptr<Bytes> {
  constructor(private readonly it: Pinned<Placeholder>) {
    super();
  }

  get(): Bytes {
    return this.it.ext;
  }

  set(x: Bytes): void {
    this.it.ext = x;
  }
}

class ToNameOfPlaceholder extends Ptr<Bytes> {
  constructor(private readonly it: Pinned<Placeholder>) {
    super();
  }

  get(): Bytes {
    return this.it.name;
  }

  set(x: Bytes): void {
    this.it.name = x;
  }
}

/** The root of a build that names none. Outputs are named from it, so another answer moves them. */
export function defaultRootDir(entryPoints: Lasting<Bytes[]>): Bytes {
  if (entryPoints.length === 0) return NOTHING;
  let root: Bytes | null;
  if (entryPoints.length === 1) {
    const path = entryPoints[0];
    root = dirname(path);
  } else {
    if (entryPoints.length < 1) unreachable();
    const first = entryPoints[0];
    const rest = subarray(entryPoints, 1);
    root = sharedRootDir(first, rest);
  }
  if (root === null) return letters(".");
  if (root === null) unreachable();
  // No drive, so nothing to open. `/a.js` is what a plugin's entry point looks like.
  return root;
}

/** Compares the entry points as they are written, so it is not always a directory that holds them all. */
function sharedRootDir(first: Bytes, rest: Lasting<Bytes[]>): Bytes | null {
  let best: usize | null = null;
  let top: usize | null = null;
  for (const item of [first] as const) {
    const item2 = item.length;
    if (top === null || orderOf(item2, top) < 0) {
      best = item2;
      top = item2;
    }
  }
  for (const item of rest) {
    const item2 = item.length;
    if (top === null || orderOf(item2, top) < 0) {
      best = item2;
      top = item2;
    }
  }
  if (best === null) return null;
  const bytess: Lasting<Bytes[]> = [first];
  let shared: usize | null = null;
  let top2: usize | null = null;
  for (const item of bytess) {
    const count = Math.min(best, item.length);
    let count2 = 0;
    for (let i = 0; i < count; i++) {
      const a = first[i];
      const b = item[i];
      if (a !== b) break;
      count2++;
    }
    if (top2 === null || orderOf(count2, top2) < 0) {
      shared = count2;
      top2 = count2;
    }
  }
  for (const item of rest) {
    const count = Math.min(best, item.length);
    let count2 = 0;
    for (let i = 0; i < count; i++) {
      const a = first[i];
      const b = item[i];
      if (a !== b) break;
      count2++;
    }
    if (top2 === null || orderOf(count2, top2) < 0) {
      shared = count2;
      top2 = count2;
    }
  }
  if (shared === null) return null;
  const isMany = rest.length >= 8;
  if (best === 0 || (isMany && best === 1 && shared === 1)) return bytesNear(SEP_STR);
  // Nine or more nearly always get the working directory, and builds depend on that.
  if (isMany) {
    const start = first.subarray(0, best);
    const other = rest[0];
    const count = Math.min(best, other.length);
    let count2 = 0;
    for (let i = 0; i < count; i++) {
      const a = first[i];
      const b = other[i];
      if (a !== b) break;
      count2++;
    }
    const isDir = count2 === best && hasTrailingSep(start);
    return isDir ? start : null;
  }
  const sep = lastPositionFrom(0, shared, i => isSep(first[i]));
  if (sep === null) return null;
  let bytes: Bytes | null = null;
  outer: {
    for (const item of [first] as const) {
      if (hasLeadingSep(item.subarray(shared))) {
        bytes = item;
        break outer;
      }
    }
    for (const item of rest) {
      if (hasLeadingSep(item.subarray(shared))) {
        bytes = item;
        break outer;
      }
    }
  }
  if (bytes !== null) return bytes.subarray(0, shared + 1);
  return first.subarray(0, sep + 1);
}

/**
 * Free fn (not an inherent
 * method) because `ExternalModules` is now a foreign type and Rust forbids
 * inherent impls across crates (E0116).
 */
export function isNodeBuiltin(str: Bytes): boolean {
  return Alias.has(str, Target.Node, false);
}

export const DEFAULT_WILDCARD_PATTERNS: Lasting<[Bytes, Bytes][]> = [[letters("/bun:"), NOTHING]];

function defaultWildcardPatterns(): Vec<WildcardPattern> {
  const all = pinned(new Vec<WildcardPattern>());
  all.reserve(DEFAULT_WILDCARD_PATTERNS.length);
  for (const [p, s] of DEFAULT_WILDCARD_PATTERNS) all.push(new WildcardPattern(kept(p), kept(s)));
  return all.moved();
}

/**
 * Free fn for the same orphan-rule
 * reason as `isNodeBuiltin`; stays at bundler tier because it needs
 * `logger`/`NODE_BUILTIN_PATTERNS`.
 */
function initExternalModules(cwd: Bytes, externals: Lasting<Bytes[]>, log: Log, target: Target): ExternalModules {
  const patterns = pinned(defaultWildcardPatterns());
  const result = pinned(new ExternalModules(patterns.moved(), StringSet.default(), StringSet.default()));
  if (target === Target.Node) {
    // TODO: fix this stupid copy
    result.nodeModules.map.inner.ensureTotalCapacity(NODE_BUILTIN_PATTERNS.length);
    for (const pattern of NODE_BUILTIN_PATTERNS) result.nodeModules.insert(pattern);
  } else if (target === Target.Bun) {
  }
  if (externals.length === 0) return result.moved();
  const patterns2 = pinned(roomy<WildcardPattern>(DEFAULT_WILDCARD_PATTERNS.length));
  patterns2.add(defaultWildcardPatterns().all());
  for (const external of externals) {
    const i = immutableIndexOfChar(external, ch("*"));
    if (i !== null) {
      if (immutableIndexOfChar(external.subarray(i + 1), ch("*")) !== null) {
        log.addErrorFmt<Pinned<Source> | null>(
          null,
          LOC_EMPTY,
          `External path "${asUtf8(external)}" cannot have more than one "*" wildcard`,
        );
        return result.moved();
      }
      patterns2.push(new WildcardPattern(kept(external.subarray(0, i)), kept(external.subarray(i + 1))));
    } else if (isPackagePath(external)) {
      result.nodeModules.insert(external);
    } else {
      // On POSIX `import` reads `\` as `/`, and `require()` does not.
      const imported = pinned(Buf.of(external));
      const belowCwd = bunPathsStripPrefix(external, cwd) ?? external;
      const start = external.length - belowCwd.length;
      replaceCharInPlace(imported.room.subarray(start, imported.length), ch("\\"), SEP);
      const all: Lasting<Bytes[]> = [external, imported.bytes()];
      for (const spelling of all) {
        const normalized = pinned(resolveKeepingSep([cwd, spelling]));
        result.absPaths.insert(normalized.asSlice());
      }
    }
  }
  result.patterns.become(patterns2);
  return result.moved();
}

export class PACKAGESOPTIONMAP implements Value {
  get(key: Bytes): PackagesOption | null {
    "use inline";
    const all: Lasting<PackagesOption[]> = [VALUES_PACKAGES_OPTION_MAP[0], VALUES_PACKAGES_OPTION_MAP[1]];
    const at = packagesoptionmapKeyIndex(key);
    return at < 2 ? all[at] : null;
  }

  lookup(key: Bytes): PackagesOption | null {
    "use inline";
    return this.get(key);
  }
}

export class SOURCEMAPOPTIONMAP implements Value {
  get(key: Bytes): SourceMapOption | null {
    const all: Lasting<SourceMapOption[]> = [
      VALUES_SOURCE_MAP_OPTION_MAP[0],
      VALUES_SOURCE_MAP_OPTION_MAP[1],
      VALUES_SOURCE_MAP_OPTION_MAP[2],
      VALUES_SOURCE_MAP_OPTION_MAP[3],
    ];
    const at = sourcemapoptionmapKeyIndex(key);
    return at < 4 ? all[at] : null;
  }

  lookup(key: Bytes): SourceMapOption | null {
    return this.get(key);
  }
}

export const PACKAGES_OPTION_MAP: PACKAGESOPTIONMAP = new PACKAGESOPTIONMAP();
export const SOURCE_MAP_OPTION_MAP: SOURCEMAPOPTIONMAP = new SOURCEMAPOPTIONMAP();

export const enum PackagesOption {
  Bundle,
  External,
}

const VALUES_PACKAGES_OPTION_MAP: [PackagesOption, PackagesOption] = [PackagesOption.External, PackagesOption.Bundle];

export const enum PlaceholderField {
  Dir,
  Name,
  Ext,
  Hash,
  Target,
}

const VALUES_PLACEHOLDER_MAP: [PlaceholderField, PlaceholderField, PlaceholderField, PlaceholderField, PlaceholderField] = [
  PlaceholderField.Dir,
  PlaceholderField.Name,
  PlaceholderField.Ext,
  PlaceholderField.Hash,
  PlaceholderField.Target,
];

export const enum SourceMapOption {
  None,
  Inline,
  External,
  Linked,
}

const VALUES_SOURCE_MAP_OPTION_MAP: [SourceMapOption, SourceMapOption, SourceMapOption, SourceMapOption] = [
  SourceMapOption.None,
  SourceMapOption.Inline,
  SourceMapOption.External,
  SourceMapOption.Linked,
];

/** Declaration-order index of `key`, or `u32::MAX` for a miss. */
function packagesoptionmapKeyIndex(key: Bytes): u32 {
  "use inline";
  const x = key.length;
  if (x === 6) {
    if (isText(key, "bundle")) return 1;
    return 0xffffffff;
  }
  if (x === 8) {
    if (isText(key, "external")) return 0;
    return 0xffffffff;
  }
  return 0xffffffff;
}

function placeholdermapGet(key: Bytes): PlaceholderField | null {
  const all: Lasting<PlaceholderField[]> = [
    VALUES_PLACEHOLDER_MAP[0],
    VALUES_PLACEHOLDER_MAP[1],
    VALUES_PLACEHOLDER_MAP[2],
    VALUES_PLACEHOLDER_MAP[3],
    VALUES_PLACEHOLDER_MAP[4],
  ];
  const at = placeholdermapKeyIndex(key);
  return at < 5 ? all[at] : null;
}

/** Declaration-order index of `key`, or `u32::MAX` for a miss. */
function placeholdermapKeyIndex(key: Bytes): u32 {
  "use inline";
  switch (key.length) {
    case 3:
      if (isText(key, "dir")) return 0;
      if (isText(key, "ext")) return 2;
      return 0xffffffff;
    case 4:
      if (isText(key, "hash")) return 3;
      if (isText(key, "name")) return 1;
      return 0xffffffff;
    case 6:
      if (isText(key, "target")) return 4;
      return 0xffffffff;
    default:
      return 0xffffffff;
  }
}

/** Declaration-order index of `key`, or `u32::MAX` for a miss. */
function sourcemapoptionmapKeyIndex(key: Bytes): u32 {
  "use inline";
  switch (key.length) {
    case 4:
      if (isText(key, "none")) return 0;
      return 0xffffffff;
    case 6:
      if (isText(key, "inline")) return 1;
      if (isText(key, "linked")) return 3;
      return 0xffffffff;
    case 8:
      if (isText(key, "external")) return 2;
      return 0xffffffff;
    default:
      return 0xffffffff;
  }
}

const DEFAULT_MAIN_FIELDS_NODE: Lasting<Bytes[]> = DEFAULT_MAIN_FIELDS_NODE_TABLE;
const DEFAULT_MAIN_FIELDS_BROWSER: Lasting<Bytes[]> = DEFAULT_MAIN_FIELDS_BROWSER_TABLE;
const DEFAULT_MAIN_FIELDS_BUN: Lasting<Bytes[]> = DEFAULT_MAIN_FIELDS_BUN_TABLE;

function defaultMainFieldsMap(): [Lasting<Bytes[]>, Lasting<Bytes[]>, Lasting<Bytes[]>, Lasting<Bytes[]>, Lasting<Bytes[]>] {
  return [DEFAULT_MAIN_FIELDS_BROWSER, DEFAULT_MAIN_FIELDS_BUN, DEFAULT_MAIN_FIELDS_BUN, DEFAULT_MAIN_FIELDS_NODE, DEFAULT_MAIN_FIELDS_BUN];
}

function defaultConditionsMap(): [Lasting<Bytes[]>, Lasting<Bytes[]>, Lasting<Bytes[]>, Lasting<Bytes[]>, Lasting<Bytes[]>] {
  const bytess: Lasting<Bytes[]> = [letters("browser"), letters("module")];
  const bytess2: Lasting<Bytes[]> = [letters("bun"), letters("node")];
  const bytess3: Lasting<Bytes[]> = [letters("macro"), letters("bun"), letters("node")];
  const bytess4: Lasting<Bytes[]> = [letters("node")];
  const bytess5: Lasting<Bytes[]> = [letters("bun"), letters("node")];
  return [bytess, bytess2, bytess3, bytess4, bytess5];
}

export function targetBakeGraph(self: Target): Graph {
  "use inline";
  switch (self) {
    case Target.Browser:
      return Graph.Client;
    case Target.ServerComponentsSsr:
      return Graph.Ssr;
    default:
      return Graph.Server;
  }
}

function targetOutExtensions(self: Target): StringHashMap<Bytes, Vec<Bytes>, typeof OfBytes2> {
  const exts = pinned(StringHashMap.default2<Bytes, typeof OfBytes2>(OfBytes2));
  if (self === Target.Node) {
    exts.ensureTotalCapacity(OUT_EXTENSIONS_LIST.length * 2);
    for (const ext of OUT_EXTENSIONS_LIST) exts.putStaticKey<typeof OfBytes2>(ext, letters(".mjs"));
  } else {
    exts.ensureTotalCapacity(OUT_EXTENSIONS_LIST.length + 1);
    exts.putStaticKey<typeof OfBytes2>(letters(".mjs"), letters(".js"));
  }
  for (const ext of OUT_EXTENSIONS_LIST) exts.putStaticKey<typeof OfBytes2>(ext, letters(".js"));
  return exts.moved();
}

const OUT_EXTENSIONS_LIST: Lasting<Bytes[]> = OUT_EXTENSIONS_LIST_TABLE;

export function loaderToMimeType(self: LoaderLoader, paths: Lasting<Bytes[]>): MimeType {
  switch (self) {
    case LoaderLoader.Jsx:
    case LoaderLoader.Js:
    case LoaderLoader.Ts:
    case LoaderLoader.Tsx:
      return JAVASCRIPT();
    case LoaderLoader.Css:
      return CSS();
    case LoaderLoader.Toml:
    case LoaderLoader.Yaml:
    case LoaderLoader.Json:
    case LoaderLoader.Jsonc:
    case LoaderLoader.Json5:
    case LoaderLoader.Xml:
      return JSON();
    case LoaderLoader.Wasm:
      return WASM();
    case LoaderLoader.Html:
    case LoaderLoader.Md:
      return HTML();
    default:
      for (const path of paths) {
        let extname = extension(path);
        if (startsWithChar(extname, ch("."))) extname = extname.subarray(1);
        if (extname.length !== 0) {
          const mime = byExtensionNoDefault(extname);
          if (mime !== null) return mime;
        }
      }
      return OTHER();
  }
}

export function loaderFromMimeType(mimeType: MimeType): LoaderLoader {
  if (startsWithText(cowDeref_U8s(mimeType.value), "application/javascript-jsx")) return LoaderLoader.Jsx;
  if (startsWithText(cowDeref_U8s(mimeType.value), "application/typescript-jsx")) return LoaderLoader.Tsx;
  if (startsWithText(cowDeref_U8s(mimeType.value), "application/javascript")) return LoaderLoader.Js;
  if (startsWithText(cowDeref_U8s(mimeType.value), "application/typescript")) return LoaderLoader.Ts;
  if (startsWithText(cowDeref_U8s(mimeType.value), "application/json5")) return LoaderLoader.Json5;
  if (startsWithText(cowDeref_U8s(mimeType.value), "application/jsonc")) return LoaderLoader.Jsonc;
  if (startsWithText(cowDeref_U8s(mimeType.value), "application/json")) return LoaderLoader.Json;
  if (mimeType.category === Category.Text) return LoaderLoader.Text;
  // Be maximally permissive.
  return LoaderLoader.Tsx;
}

/** Vite's import path suffixes, as in `./icon.svg?raw`. */
export const enum ImportSuffixKind {
  Raw,
  Url,
  Inline,
  Init,
  Worker,
}
export type ImportSuffix =
  | { readonly kind: ImportSuffixKind.Raw }
  | { readonly kind: ImportSuffixKind.Url }
  | { readonly kind: ImportSuffixKind.Inline }
  | { readonly kind: ImportSuffixKind.Init }
  | { readonly kind: ImportSuffixKind.Worker; readonly value: string };

/** Parameter precedence matches Vite. */
export function importSuffixFind(query: Bytes, byExtension: LoaderLoader | null): ImportSuffix | null {
  let raw: boolean = false;
  let url: boolean = false;
  let inline: boolean = false;
  let init: boolean = false;
  let worker: string | null = null;
  const self_ = stripPrefix(query, "?");
  if (self_ === null) return null;
  const iterator = split(self_, letters("&"));
  for (let parameter = iterator.iteratorNext(); parameter !== null; parameter = iterator.iteratorNext()) {
    if (isText(parameter, "raw")) {
      raw = true;
    } else if (isText(parameter, "url")) {
      url = true;
    } else if (isText(parameter, "init")) {
      // On WebAssembly, whichever of `init` and `inline` comes first wins.
      init = !inline;
    } else if (isText(parameter, "worker")) {
      worker = worker ?? "Worker";
    } else if (isText(parameter, "sharedworker")) {
      worker = worker ?? "SharedWorker";
    } else {
      // Vite matches `/[?&]inline\b/`.
      const rest = stripPrefix(parameter, "inline");
      inline ||=
        rest !== null &&
        !(
          rest.length > 0 &&
          ((rest[0] >= 48 && rest[0] <= 57) || (rest[0] >= 65 && rest[0] <= 90) || (rest[0] >= 97 && rest[0] <= 122) || rest[0] === 95)
        );
    }
  }
  const init2 = init && byExtension === LoaderLoader.Wasm;
  const isAsset =
    byExtension === null ||
    (byExtension !== null && (byExtension === LoaderLoader.File || byExtension === LoaderLoader.Wasm || byExtension === LoaderLoader.Text));
  if (worker !== null && url) return { kind: ImportSuffixKind.Url };
  if (worker !== null) return { kind: ImportSuffixKind.Worker, value: worker };
  if (worker === null && raw) return { kind: ImportSuffixKind.Raw };
  if (worker === null && inline && isAsset && !init2) return { kind: ImportSuffixKind.Inline };
  if (worker === null && url) return { kind: ImportSuffixKind.Url };
  if (worker === null && inline && byExtension === LoaderLoader.Css) return { kind: ImportSuffixKind.Raw };
  if (worker === null && init2) return { kind: ImportSuffixKind.Init };
  return null;
}

export function importSuffixLoader(self: ImportSuffix): LoaderLoader {
  "use inline";
  switch (self.kind) {
    case ImportSuffixKind.Raw:
      return LoaderLoader.Text;
    case ImportSuffixKind.Url:
      return LoaderLoader.File;
    case ImportSuffixKind.Inline:
    case ImportSuffixKind.Init:
    case ImportSuffixKind.Worker:
      return LoaderLoader.Js;
  }
}

/** Loaded instead of `file`. Named `specifier` so an error in it isn't shown with `file`'s source. */
export function importSuffixModule(self: ImportSuffix, file: Bytes, specifier: Bytes): Pinned<Source> | null {
  const quoted = formatJsonStringUtf8(file, jsonFormatterUTF8OptionsDefault());
  let contents: string;
  switch (self.kind) {
    case ImportSuffixKind.Raw:
    case ImportSuffixKind.Url:
      return null;
    case ImportSuffixKind.Inline: {
      const bytes = caught((): Pinned<Buf> => File.readFromFd(fdCwd(), file), ThrownSysErrorError);
      if (!(bytes instanceof ThrownSysErrorError)) {
        const extension = PathName.init(file).extWithoutLeadingDot();
        const mimeType = mimeTypeByExtension(extension).value;
        const parts = splitOnceChar(cowDeref_U8s(mimeType), ch(";"));
        const mimeType2 = parts !== null ? parts[0] : cowDeref_U8s(mimeType);
        const url = isText(mimeType2, "image/svg+xml")
          ? pinned(DataURL.encodeSvgAsDataUrl(bytes.bytes()))
          : pinned(DataURL.encodeAsBase64DataUrl(mimeType2, bytes.bytes()));
        const url2 = formatJsonStringUtf8(url.bytes(), jsonFormatterUTF8OptionsDefault());
        contents = `export default ${displayed(url2)};\n`;
      } else {
        const err = bytes.error;
        const message = displayed(err);
        const message2 = formatJsonStringUtf8(bytesNear(message), jsonFormatterUTF8OptionsDefault());
        contents = `throw new Error(${displayed(message2)});\n`;
      }
      break;
    }
    case ImportSuffixKind.Init:
      contents = `export default async function init(imports) {\n  return (await WebAssembly.instantiate(await Bun.file(${displayed(quoted)}).arrayBuffer(), imports)).instance;\n}\n`;
      break;
    case ImportSuffixKind.Worker: {
      const constructor_ = self.value;
      contents = `export default function WorkerWrapper(options) {\n  return new ${constructor_}(${displayed(quoted)}, { type: "module", name: options?.name });\n}\n`;
      break;
    }
  }
  return Source.initPathStringOwned(specifier, Buf.ofText(contents));
}

export function defaultLoadersGet(ext: Bytes): LoaderLoader | null {
  // Length-gate first: almost every miss falls out on the single `usize`
  // compare. Within each arm, keys are fixed-width so `==` is a single
  // word compare (no memcmp loop).
  switch (ext.length) {
    case 3:
      if (isText(ext, ".js")) return LoaderLoader.Jsx;
      if (isText(ext, ".ts")) return LoaderLoader.Ts;
      if (isText(ext, ".md")) return LoaderLoader.Md;
      return null;
    case 4:
      if (isText(ext, ".jsx")) return LoaderLoader.Jsx;
      if (isText(ext, ".tsx")) return LoaderLoader.Tsx;
      if (isText(ext, ".mjs")) return LoaderLoader.Js;
      if (isText(ext, ".cjs")) return LoaderLoader.Js;
      if (isText(ext, ".mts")) return LoaderLoader.Ts;
      if (isText(ext, ".cts")) return LoaderLoader.Ts;
      if (isText(ext, ".css")) return LoaderLoader.Css;
      if (isText(ext, ".yml")) return LoaderLoader.Yaml;
      if (isText(ext, ".xml")) return LoaderLoader.Xml;
      if (isText(ext, ".txt")) return LoaderLoader.Text;
      return null;
    case 5:
      if (isText(ext, ".json")) return LoaderLoader.Json;
      if (isText(ext, ".toml")) return LoaderLoader.Toml;
      if (isText(ext, ".yaml")) return LoaderLoader.Yaml;
      if (isText(ext, ".wasm")) return LoaderLoader.Wasm;
      if (isText(ext, ".node")) return LoaderLoader.Napi;
      if (isText(ext, ".text")) return LoaderLoader.Text;
      if (isText(ext, ".html")) return LoaderLoader.Html;
      return null;
    case 6:
      if (isText(ext, ".jsonc")) return LoaderLoader.Jsonc;
      if (isText(ext, ".json5")) return LoaderLoader.Json5;
      return null;
    case 2:
      if (isText(ext, ".c")) return LoaderLoader.C;
      break;
    case 9:
      if (isText(ext, ".markdown")) return LoaderLoader.Md;
      break;
  }
  return null;
}

export function defaultLoadersContainsKey(ext: Bytes): boolean {
  return defaultLoadersGet(ext) !== null;
}

export class ESMConditions implements Value {
  constructor(
    readonly default_: Inline<Pinned<StringArrayHashMap<true>>>,
    readonly import_: Inline<Pinned<StringArrayHashMap<true>>>,
    readonly require: Inline<Pinned<StringArrayHashMap<true>>>,
    readonly style: Inline<Pinned<StringArrayHashMap<true>>>,
  ) {}

  become(this: Pinned<ESMConditions>, other: ESMConditions): void {
    this.default_.become(other.default_);
    this.import_.become(other.import_);
    this.require.become(other.require);
    this.style.become(other.style);
  }

  moved(): ESMConditions {
    return new ESMConditions(this.default_.moved(), this.import_.moved(), this.require.moved(), this.style.moved());
  }

  static init(defaults: Lasting<Bytes[]>, allowAddons: boolean, conditions: Lasting<Bytes[]>): ESMConditions {
    const defaultConditionAmp = pinned(StringArrayHashMap.default2<true>());
    const importConditionMap = pinned(StringArrayHashMap.default2<true>());
    const requireConditionMap = pinned(StringArrayHashMap.default2<true>());
    const styleConditionMap = pinned(StringArrayHashMap.default2<true>());
    const addonExtra = allowAddons ? 1 : 0;
    defaultConditionAmp.inner.reserve(defaults.length + 2 + addonExtra + conditions.length);
    importConditionMap.inner.reserve(defaults.length + 2 + addonExtra + conditions.length);
    requireConditionMap.inner.reserve(defaults.length + 2 + addonExtra + conditions.length);
    styleConditionMap.inner.reserve(defaults.length + 2 + conditions.length);
    importConditionMap.insert_2(letters("import"), true);
    requireConditionMap.insert_2(letters("require"), true);
    styleConditionMap.insert_2(letters("style"), true);
    for (const condition of conditions) {
      importConditionMap.insert_2(condition, true);
      requireConditionMap.insert_2(condition, true);
      defaultConditionAmp.insert_2(condition, true);
    }
    for (const default_ of defaults) {
      defaultConditionAmp.insert_2(default_, true);
      importConditionMap.insert_2(default_, true);
      requireConditionMap.insert_2(default_, true);
      styleConditionMap.insert_2(default_, true);
    }
    // style is not here because you don't import N-API addons inside css files.
    if (allowAddons) {
      defaultConditionAmp.insert_2(letters("node-addons"), true);
      importConditionMap.insert_2(letters("node-addons"), true);
      requireConditionMap.insert_2(letters("node-addons"), true);
    }
    defaultConditionAmp.insert_2(letters("default"), true);
    importConditionMap.insert_2(letters("default"), true);
    requireConditionMap.insert_2(letters("default"), true);
    styleConditionMap.insert_2(letters("default"), true);
    return new ESMConditions(
      defaultConditionAmp.moved(),
      importConditionMap.moved(),
      requireConditionMap.moved(),
      styleConditionMap.moved(),
    );
  }

  appendSlice(this: Pinned<ESMConditions>, conditions: Lasting<Bytes[]>): void {
    this.default_.inner.reserve(conditions.length);
    this.import_.inner.reserve(conditions.length);
    this.require.inner.reserve(conditions.length);
    this.style.inner.reserve(conditions.length);
    for (const condition of conditions) {
      this.default_.insert_2(condition, true);
      this.import_.insert_2(condition, true);
      this.require.insert_2(condition, true);
      this.style.insert_2(condition, true);
    }
  }
}

export const NODE_ENV_KEY: Bytes = bytesOf("process.env.NODE_ENV");
const PROCESS_BROWSER_DEFINE_KEY: Bytes = bytesOf("process.browser");

function definesFromTransformOptions(
  log: Log,
  maybeInputDefine: Pinned<StringMap> | null,
  target: Target,
  envLoader: Pinned<DotenvEnvLoaderLoader> | null,
  frameworkEnv: Pinned<Env> | null,
  nodeEnv: Bytes | null,
  drop: Lasting<Bytes[]>,
  omitUnusedGlobalCalls: boolean,
): Pinned<Define> {
  let inputKeys: Lasting<Bytes[]>;
  let inputValues: Lasting<Bytes[]>;
  if (maybeInputDefine !== null) {
    inputKeys = maybeInputDefine.keys.all();
    inputValues = maybeInputDefine.values.all();
  } else {
    inputKeys = [];
    inputValues = [];
  }
  const userDefines = pinned(StringArrayHashMap.default2<Bytes>());
  userDefines.inner.reserve(inputKeys.length + 4);
  for (let i = 0; i < inputKeys.length; i++) {
    const key = inputKeys[i];
    userDefines.insert(key, kept(inputValues[i]));
  }
  const environmentDefines = pinned(StringArrayHashMap.default2<Pinned<DefineData>>());
  let behavior = DotEnvBehavior.disable;
  if (envLoader !== null) {
    if (frameworkEnv !== null) {
      behavior = frameworkEnv.behavior;
      if (!(behavior === DOT_ENV_BEHAVIOR_LoadAllWithoutInlining || behavior === DotEnvBehavior.disable)) {
        copyEnvForDefine(envLoader, environmentDefines, behavior, frameworkEnv.prefix);
      }
    }
  }
  if (behavior !== DOT_ENV_BEHAVIOR_LoadAllWithoutInlining) {
    let quotedNodeEnv: Bytes;
    if (nodeEnv !== null && nodeEnv.length !== 0) {
      if (
        (startsWithChar(nodeEnv, ch('"')) && endsWithChar(nodeEnv, ch('"'))) ||
        (startsWithChar(nodeEnv, ch("'")) && endsWithChar(nodeEnv, ch("'")))
      ) {
        quotedNodeEnv = kept(nodeEnv);
      } else {
        // avoid allocating if we can
        if (isText(nodeEnv, "production")) {
          quotedNodeEnv = letters('"production"');
        } else if (isText(nodeEnv, "development")) {
          quotedNodeEnv = letters('"development"');
        } else if (isText(nodeEnv, "test")) {
          quotedNodeEnv = letters('"test"');
        } else {
          const v = pinned(new Buf(nodeEnv.length + 2));
          v.push(ch('"'));
          v.add(nodeEnv);
          v.push(ch('"'));
          quotedNodeEnv = v.bytes();
        }
      }
    } else {
      quotedNodeEnv = letters('"development"');
    }
    pinned(userDefines.getOrPutValueBytes(letters("process.env.NODE_ENV"), kept(quotedNodeEnv)));
    pinned(userDefines.getOrPutValueBytes(letters("process.env.BUN_ENV"), quotedNodeEnv));
    // Automatically set `process.browser` to `true` for browsers and false for node+js
    // This enables some extra dead code elimination
    const value = targetProcessBrowserDefineValue(target);
    if (value !== null) pinned(userDefines.getOrPutValueBytes(PROCESS_BROWSER_DEFINE_KEY, bytesNear(value)));
  }
  if (targetIsBun(target)) {
    if (!userDefines.contains(letters("window"))) {
      pinned(
        environmentDefines.getOrPutValue(
          letters("window"),
          DefineData.init(
            new Options(
              /* originalName */ letters("window"),
              { kind: DataKind.EUndefined, value: Undefined.default2() },
              /* valueless */ true,
              /* canBeRemovedIfUnused */ false,
              /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
              /* methodCallMustBeReplacedWithUndefined */ false,
            ),
          ),
        ),
      );
    }
  }
  const resolvedDefines = pinned(defineDataFromInput(userDefines, drop, log));
  const dropDebugger = drop.some(x => isText(x, "debugger"));
  const all = userDefines.inner.getKeys();
  const values = userDefines.inner.getValues<Bytes, Vec<Bytes>, Bytes>();
  const count = Math.min(all.length, values.length);
  const keys = environmentDefines.inner.getKeys();
  const environmentDefinesValues = environmentDefines.inner.getValues<Pinned<DefineData>, Vec<Pinned<DefineData>>, Pinned<DefineData>>();
  const count2 = Math.min(keys.length, environmentDefinesValues.length);
  const vec = pinned(new Vec<[Bytes, Bytes]>());
  vec.reserve(count);
  for (let i = 0; i < count; i++) vec.push([all[i], values[i]]);
  const vec2 = pinned(new Vec<[Bytes, Bytes]>());
  for (let i = 0; i < count2; i++) {
    const k = keys[i];
    const v = environmentDefinesValues[i];
    const x = v.value;
    const bytes: [Bytes, Bytes] | null =
      x.kind === DataKind.EString && storeRefAsPtr<Pinned<EString>>(x.value)!.isUtf8()
        ? [k, storeRefAsPtr<Pinned<EString>>(x.value)!.slice8()]
        : null;
    if (bytes === null) continue;
    vec2.push(bytes);
  }
  const userHash = Define.hashUserInputs(vec.all(), vec2.all(), drop);
  const define = pinned(defineInit(resolvedDefines, environmentDefines, dropDebugger, omitUnusedGlobalCalls));
  define.userHash = userHash;
  return define;
}

const DEFAULT_LOADER_EXT_BUN: Lasting<Bytes[]> = DEFAULT_LOADER_EXT_BUN_TABLE;
const DEFAULT_LOADER_EXT: Lasting<Bytes[]> = DEFAULT_LOADER_EXT_TABLE;
const DEFAULT_LOADER_EXT_BROWSER: Lasting<Bytes[]> = [letters(".html")];

export class ResolveFileExtensions implements Value {
  constructor(
    readonly nodeModules: Inline<Pinned<ResolveFileExtensionsGroup>>,
    readonly default_: Inline<Pinned<ResolveFileExtensionsGroup>>,
  ) {}

  moved(): ResolveFileExtensions {
    return new ResolveFileExtensions(this.nodeModules.moved(), this.default_.moved());
  }

  clone(this: Pinned<ResolveFileExtensions>): ResolveFileExtensions {
    return new ResolveFileExtensions(this.nodeModules.clone(), this.default_.clone());
  }

  static default(): ResolveFileExtensions {
    "use inline";
    return new ResolveFileExtensions(
      new ResolveFileExtensionsGroup(ownedStringList(NODE_MODULES_MODULE_EXTENSION_ORDER), ownedStringList(NODE_MODULES_EXTENSION_ORDER)),
      ResolveFileExtensionsGroup.default(),
    );
  }
}

/**
 * Convert a static `&[&[u8]]` default into an owned `Box<[Box<[u8]>]>`.
 * We own them so
 * user-provided lists (e.g. `transform.extensionOrder`) can be stored without
 * `Box.leak` (PORTING.md §Forbidden patterns).
 */
function ownedStringList(s: Lasting<Bytes[]>): Lasting<Bytes[]> {
  "use inline";
  return mappedList<Bytes, Bytes>(s, item => kept(item)).all();
}

export class ResolveFileExtensionsGroup implements Value {
  constructor(
    public esm: Lasting<Bytes[]>,
    public default_: Lasting<Bytes[]>,
  ) {}

  moved(): ResolveFileExtensionsGroup {
    return new ResolveFileExtensionsGroup(this.esm, this.default_);
  }

  clone(this: Pinned<ResolveFileExtensionsGroup>): ResolveFileExtensionsGroup {
    return new ResolveFileExtensionsGroup(
      this.esm.map(x => kept(x)),
      this.default_.map(x => kept(x)),
    );
  }

  static default(): ResolveFileExtensionsGroup {
    "use inline";
    return new ResolveFileExtensionsGroup(
      ownedStringList(BUNDLE_OPTIONS_DEFAULTS_MODULE_EXTENSION_ORDER),
      ownedStringList(BUNDLE_OPTIONS_DEFAULTS_EXTENSION_ORDER),
    );
  }
}

export function loadersFromTransformOptions(loaders: Pinned<LoaderMap> | null, target: Target): StringArrayHashMap<LoaderLoader> {
  // Borrow the caller's `LoaderMap` (a `Vec<u8>` + `Vec<Box<[u8]>>`); this fn
  // only reads from it, so there's no need to clone it on every call.
  const empty = LoaderMap.default();
  const inputLoaders = loaders ?? empty;
  const loaderValues = pinned(roomy<LoaderLoader>(inputLoaders.loaders.length));
  for (const input of inputLoaders.loaders.all()) loaderValues.push(loaderFromApi(input));
  const totalCapacity =
    inputLoaders.extensions.length +
    (targetIsBun(target) ? DEFAULT_LOADER_EXT_BUN.length : 0) +
    (target === Target.Browser ? DEFAULT_LOADER_EXT_BROWSER.length : 0) +
    DEFAULT_LOADER_EXT.length;
  const loaders2 = pinned(StringArrayHashMap.default2<LoaderLoader>());
  loaders2.inner.reserve(totalCapacity);
  const bytess = inputLoaders.extensions.all();
  for (let i = 0; i < bytess.length; i++) {
    const ext = bytess[i];
    loaders2.insert(ext, loaderValues.room[i]);
  }
  // contains+insert (only when absent); `Loader` is not `Default`
  // so the `V: Default`-gated `StringArrayHashMap.getOrPutValue` does not
  // apply.
  for (const ext of DEFAULT_LOADER_EXT) if (!loaders2.contains(ext)) loaders2.insert(ext, defaultLoadersGet(ext)!);
  if (targetIsBun(target)) {
    for (const ext of DEFAULT_LOADER_EXT_BUN) if (!loaders2.contains(ext)) loaders2.insert(ext, defaultLoadersGet(ext)!);
  }
  if (target === Target.Browser) {
    for (const ext of DEFAULT_LOADER_EXT_BROWSER) if (!loaders2.contains(ext)) loaders2.insert(ext, defaultLoadersGet(ext)!);
  }
  return loaders2.moved();
}

export function sourceMapOptionFromApi(sourceMap: SourceMapMode | null): SourceMapOption {
  "use inline";
  switch (sourceMap ?? SourceMapMode.None) {
    case SourceMapMode.External:
      return SourceMapOption.External;
    case SourceMapMode.Inline:
      return SourceMapOption.Inline;
    case SourceMapMode.Linked:
      return SourceMapOption.Linked;
    default:
      return SourceMapOption.None;
  }
}

export function sourceMapOptionToApi(sourceMap: SourceMapOption | null): SourceMapMode {
  "use inline";
  switch (sourceMap ?? SourceMapOption.None) {
    case SourceMapOption.External:
      return SourceMapMode.External;
    case SourceMapOption.Inline:
      return SourceMapMode.Inline;
    case SourceMapOption.Linked:
      return SourceMapMode.Linked;
    default:
      return SourceMapMode.None;
  }
}

export function sourceMapOptionHasExternalFiles(self: SourceMapOption): boolean {
  "use inline";
  if (self === SourceMapOption.Linked || self === SourceMapOption.External) return true;
  return false;
}

/**
 * `--compile --bytecode`: the executable whose internal JS modules (node:fs, ...) get ahead-of-time bytecode. Their
 * sources differ per platform, so for another platform they are read out of that bun executable's builtins section
 * (`builtins`); `null` is a target executable without one (an older bun), which then gets no builtin
 * bytecode.
 */
export const enum CompileTargetBuiltinsKind {
  Host,
  Target,
  None,
}
export type CompileTargetBuiltins =
  | { readonly kind: CompileTargetBuiltinsKind.Host }
  | { readonly kind: CompileTargetBuiltinsKind.Target; readonly value: Bytes }
  | { readonly kind: CompileTargetBuiltinsKind.None };

/** What `--compile` resolved to for this bundle. */
export const enum CompileMode {
  None,
  Executable,
  StandaloneHtml,
}

export function compileModeIsExecutable(self: CompileMode): boolean {
  "use inline";
  if (self === CompileMode.Executable) return true;
  return false;
}

export function compileModeIsStandaloneHtml(self: CompileMode): boolean {
  "use inline";
  if (self === CompileMode.StandaloneHtml) return true;
  return false;
}

function packagesOptionFromApi(packages: PackagesMode | null): PackagesOption {
  "use inline";
  if ((packages ?? PackagesMode.Bundle) === PackagesMode.External) return PackagesOption.External;
  return PackagesOption.Bundle;
}

export function packagesOptionToApi(packages: PackagesOption | null): PackagesMode {
  "use inline";
  if ((packages ?? PackagesOption.Bundle) === PackagesOption.External) return PackagesMode.External;
  return PackagesMode.Bundle;
}

/** What `BundleOptions.typeCheck` checks. */
export class TypeChecked implements Value {
  constructor(
    public cwd: Bytes,
    /** `tsconfigOverride`, which the resolver reads in place of every other. */
    readonly tsconfig: Bytes | null,
    /** `customConditions` */
    readonly conditions: Lasting<Bytes[]>,
    /** `loaders`. A file that only has types is not in the bundle, so not among `sources`. */
    readonly loaders: Pinned<StringArrayHashMap<LoaderLoader>>,
    /**
     * The path of each JavaScript or TypeScript file that an entry point resolved to, or that a
     * page imports.
     */
    readonly entryPoints: Pulled<Bytes>,
    /**
     * The path, the text and the loader of each JavaScript, TypeScript and JSON file of the
     * bundle, which the type checker takes instead of reading the file again.
     */
    readonly sources: Pulled<[Bytes, Bytes, LoaderLoader]>,
  ) {}
}

/** BundleOptions is effectively webpack + babel */
export class BundleOptions {
  constructor(
    public footer: Cow<Bytes, Pinned<Buf>>,
    public banner: Cow<Bytes, Pinned<Buf>>,
    public define: Pinned<Define>,
    public drop: Lasting<Bytes[]>,
    /**
     * Set of enabled feature flags for dead-code elimination via `import { feature } from "bun:bundle"`.
     * Initialized once from the CLI --feature flags.
     *
     * `null` ≡ the static empty set; `Some` is the owned `Box` returned by
     * `Runtime.Features.initBundlerFeatureFlags` (freed on Drop).
     */
    public bundlerFeatureFlags: Pinned<StringSet> | null,
    readonly loaders: Inline<Pinned<StringArrayHashMap<LoaderLoader>>>,
    readonly jsx: Inline<Pinned<Pragma>>,
    public emitDecoratorMetadata: boolean,
    public experimentalDecorators: boolean,
    public useDefineForClassFields: boolean,
    public autoImportJsx: boolean,
    public allowRuntime: boolean,
    public trimUnusedImports: boolean | null,
    public markBuiltinsAsExternal: boolean,
    public serverComponents: boolean,
    public hotModuleReloading: boolean,
    public reactFastRefresh: boolean,
    public reactCompiler: ReactCompilerMode,
    public reactCompilerParseTestPragmas: boolean,
    /** Set by `bun test`: returns whether to compile the file at this path. The bundler leaves it `null`. */
    public reactCompilerFilter: ((a: Bytes) => boolean) | null,
    readonly inject: Lasting<Bytes[]> | null,
    public origin: OwnedURL,
    public outputDir: Bytes,
    public rootDir: Bytes,
    readonly preserveSymlinks: boolean,
    readonly preserveExtensions: boolean,
    public production: boolean,
    public outputFormat: Format,
    public tsconfigOverride: Bytes | null,
    public target: Target,
    public mainFields: Lasting<Bytes[]>,
    /**
     * TODO: remove this in favor accessing bundler.log
     * raw `*mut` (not `&'a mut`) — the same `*Log` is aliased
     * into `Transpiler.log` / `Resolver.log` / `Linker.log`. A stored
     * `&'a mut` here would assert uniqueness for `'a` and make every access
     * through those sibling raw pointers UB under stacked borrows.
     */
    public log: Log | null,
    readonly external: Inline<Pinned<ExternalModules>>,
    public allowUnresolved: AllowUnresolved,
    public entryPoints: Lasting<Bytes[]>,
    public entryNaming: Bytes,
    public assetNaming: Bytes,
    public chunkNaming: Bytes,
    public publicPath: Bytes,
    readonly extensionOrder: Inline<Pinned<ResolveFileExtensions>>,
    readonly mainFieldExtensionOrder: Lasting<Bytes[]>,
    /**
     * This list applies to all extension resolution cases. The runtime uses
     * this for implementing `require.extensions`
     */
    readonly extraCjsExtensions: Lasting<Bytes[]>,
    readonly outExtensions: Inline<Pinned<StringHashMap<Bytes, Vec<Bytes>, typeof OfBytes2>>>,
    public importPathFormat: ImportPathFormat,
    public definesLoaded: boolean,
    readonly env: Inline<Pinned<Env>>,
    /**
     * The raw `TransformOptions` as passed to `fromApi`. Kept around because a
     * handful of places (jsx auto-detect, resolver `mainFieldsIsDefault`,
     * `configureDefines`, runtime VM/server config) re-read the original
     * user-supplied flags after projection. `Arc` so `forWorker` is a
     * pointer-clone instead of a deep clone of the (large) struct —
     * workers never mutate it.
     */
    readonly transformOptions: Pinned<TransformOptions>,
    public polyfillNodeGlobals: boolean,
    public transformOnly: boolean,
    public loadTsconfigJson: boolean,
    readonly loadPackageJson: boolean,
    public rewriteJestForTests: boolean,
    /** `bun test --globals=vitest` */
    public vitestGlobals: boolean,
    /** Same effect as `vitestGlobals`, for everything loaded by a test file that imports "vitest". */
    public testFileImportsVitest: boolean,
    /** See `RuntimeFeatures::ownTestGlobals`. */
    public ownTestGlobals: u32,
    readonly macroRemap: Inline<Pinned<StringArrayHashMap<Pinned<StringArrayHashMap<Bytes>>>>>,
    public noMacros: boolean,
    readonly conditions: Inline<Pinned<ESMConditions>>,
    public treeShaking: boolean,
    public treeShakingOverride: boolean | null,
    public codeSplitting: boolean,
    /**
     * With `codeSplitting`, target bun: `require()` of a bundled ESM file
     * becomes a chunk of its own, loaded synchronously at the call. On by
     * default; `--no-split-require` / `splitRequire: false` opts out.
     */
    public splitRequire: boolean,
    public sourceMap: SourceMapOption,
    public packages: PackagesOption,
    public disableTranspilation: boolean,
    public globalCache: GlobalCache,
    public installPreference: OfflineMode,
    /**
     * Stored as a raw
     * `NonNull` (not `Option<&'a _>`) because every CLI caller borrows the
     * process-lifetime `ctx.install: Box<BunInstall>` whose lifetime is
     * unrelated to `'a`; a typed reference forced an `unsafe { &*(p as *const _) }`
     * lifetime-extension cast at every call site (PORTING.md §Forbidden).
     * The sole consumer (`PackageManager.initWithRuntime` via the resolver's
     * `BundleOptions.install`) only reads through it.
     */
    public install: Pinned<BunInstall> | null,
    public inlining: boolean,
    public inlineEntrypointImportMetaMain: boolean,
    public minifyWhitespace: boolean,
    public minifySyntax: boolean,
    /** See `Features.isLibrary` of the parser. */
    public isLibrary: boolean,
    public minifyIdentifiers: boolean,
    public keepNames: boolean,
    public deadCodeElimination: boolean,
    /**
     * REPL mode: transforms code for interactive evaluation with vm.runInContext.
     * Hoists declarations as var for persistence, wraps code in IIFE, and
     * captures the last expression in { value: expr } for result extraction.
     */
    public replMode: boolean,
    public cssChunking: boolean,
    /**
     * Code splitting: also fold side-effect-free chunks whose source is
     * smaller than this many bytes into a chunk more entry points load.
     * 0 disables that; chunks with identical load conditions always fold.
     * `null` picks `defaultMinChunkSize(target)`.
     */
    public minChunkSize: u64 | null,
    /**
     * Code splitting: fold chunks together (`mergeSmallChunks`). Only
     * tests turn it off (`foldChunksForTesting: false`), to compare a bundle
     * with and without folding.
     */
    public foldChunks: boolean,
    /** `<link rel=modulepreload>` for split browser chunks (HTML + `import()`). */
    public modulePreload: boolean,
    /**
     * `--check`, `check: true`: type checks the program when every file is parsed, before
     * anything is linked. `bun_runtime` provides it: the bundler does not depend on the type
     * checker.
     */
    public typeCheck: ((a: Pinned<TypeChecked>, b: Log) => boolean) | null,
    /** `--conditions`, `conditions`: those of `conditions` that are not there by default. */
    readonly customConditions: Inline<Pinned<Vec<Bytes>>>,
    public ignoreDceAnnotations: boolean,
    public emitDceAnnotations: boolean,
    /**
     * Namespace objects (`import *`, `export * as`) get a setter per export so
     * assigning to them is silently accepted instead of throwing. Deprecated;
     * off makes them getter-only like real module namespace objects.
     */
    public deprecatedNamespaceObjectSetters: boolean,
    public bytecode: boolean,
    /** How many levels of nested functions get bytecode (`u32::MAX` = all; 0 = only each module's top level). */
    public bytecodeDepth: u32,
    /** Run JSC's build-time bytecode optimization passes over the cached bytecode (`optimize.bytecode`). */
    public optimizeBytecode: boolean,
    /** `--compile --bytecode`: payload order files to lay the bytecode out by (`bytecodeOrder`), most important first. */
    readonly bytecodeOrder: Inline<Pinned<Vec<Bytes>>>,
    /** `--compile --bytecode`: whose internal modules get ahead-of-time bytecode embedded alongside the bundle's. */
    public compileTargetBuiltins: CompileTargetBuiltins,
    readonly targetOfC: Inline<Pinned<CompileTarget>>,
    public codeCoverage: boolean,
    /** For a linter's configuration and plugins. See `Features.listsLoads` and `Features.defersRequires`. */
    public defersRequires: boolean,
    public debugger_: boolean,
    public compileMode: CompileMode,
    /** `--compile`: the name of the entry point's chunk, `/$bunfs/root/<name>` in the executable. */
    public compileEntryPointName: Bytes,
    public metafile: boolean,
    /** Path to write JSON metafile (for Bun.build API) */
    public metafileJsonPath: Bytes,
    /** Path to write markdown metafile (for Bun.build API) */
    public metafileMarkdownPath: Bytes,
    /** Set when bake.DevServer is bundling. */
    public devServer: unknown,
    /** Set when Bake is bundling. Affects module resolution. */
    public framework: Pinned<Framework> | null,
    public servePlugins: Lasting<Bytes[]> | null,
    public bunfigPath: Bytes,
    /**
     * This is a list of packages which even when require() is used, we will
     * instead convert to ESM import statements.
     *
     * This is not normally a safe transformation.
     *
     * So we have a list of packages which we know are safe to do this with.
     */
    public unwrapCommonjsPackages: Lasting<Bytes[]>,
    public supportsMultipleOutputs: boolean,
    /**
     * This is set by the process environment, which is used to override the
     * JSX configuration. When this is unspecified, the tsconfig.json is used
     * to determine if a development jsx-runtime is used (by going between
     * "react-jsx" or "react-jsx-dev-runtime")
     */
    public forceNodeEnv: ForceNodeEnv,
    public ignoreModuleResolutionErrors: boolean,
    /**
     * Package names whose barrel files should be optimized.
     * When set, barrel files from these packages will only load submodules
     * that are actually imported. Also, any file with sideEffects: false
     * in its package.json is automatically a barrel candidate.
     */
    public optimizeImports: Pinned<StringSet> | null,
  ) {}

  setProduction(value: boolean): void {
    "use inline";
    if (this.forceNodeEnv === ForceNodeEnv.Unspecified) {
      this.production = value;
      this.jsx.development = !value;
    }
  }

  forcedJsxDevelopment(): boolean {
    "use inline";
    switch (this.forceNodeEnv) {
      case ForceNodeEnv.Development:
        return true;
      case ForceNodeEnv.Production:
        return false;
      default:
        return this.jsx.development;
    }
  }

  /**
   * Per-worker deep clone — replaces the prior bitwise
   * `ptr::copy_nonoverlapping` of the parent `Transpiler` (which aliased
   * every `Box`/`Vec` in here between parent and worker; reassigning any of
   * them on the worker dropped the parent's allocation). Every owned field
   * is `Clone`d; raw-pointer / `Copy` / `&'a` fields copy directly.
   *
   * These fields are owned as `Box`,
   * so a per-worker clone allocates. Profile if it shows up on a hot path;
   * the hot fields (`define`, `loaders`, `conditions`) are O(dozens) entries.
   */
  forWorker(): BundleOptions {
    // The owning handle stays with the parent; copying it here would
    // close the parent's fd when the worker options drop.
    const footer = this.footer;
    const cow: Cow<Bytes, Pinned<Buf>> = footer.kind === CowKind.Borrowed
      ? { kind: CowKind.Borrowed, value: footer.value }
      : { kind: CowKind.Owned, value: pinned(Buf.of(footer.value.bytes())) };
    const banner = this.banner;
    const bannerCow: Cow<Bytes, Pinned<Buf>> = banner.kind === CowKind.Borrowed
      ? { kind: CowKind.Borrowed, value: banner.value }
      : { kind: CowKind.Owned, value: pinned(Buf.of(banner.value.bytes())) };
    const bundlerFeatureFlags = this.bundlerFeatureFlags;
    const stringSet = bundlerFeatureFlags !== null ? handleOom<Pinned<StringSet>>(bundlerFeatureFlags.clone()) : null;
    const inject = this.inject;
    const tsconfigOverride = this.tsconfigOverride;
    const x = pinned(this.external.clone());
    const macroRemap = pinned(cloneMacroRemap(this.macroRemap));
    const x2 = pinned(vecOf(this.customConditions.all().map(x => kept(x))));
    const x3 = pinned(vecOf(this.bytecodeOrder.all().map(x => kept(x))));
    const servePlugins = this.servePlugins;
    return new BundleOptions(
      /* footer */ cow,
      bannerCow,
      this.define.copy(),
      this.drop.map(x => kept(x)),
      /* bundlerFeatureFlags */ stringSet,
      this.loaders.copy(),
      this.jsx.clone(),
      this.emitDecoratorMetadata,
      this.experimentalDecorators,
      this.useDefineForClassFields,
      this.autoImportJsx,
      this.allowRuntime,
      this.trimUnusedImports,
      this.markBuiltinsAsExternal,
      this.serverComponents,
      this.hotModuleReloading,
      this.reactFastRefresh,
      this.reactCompiler,
      this.reactCompilerParseTestPragmas,
      this.reactCompilerFilter,
      inject !== null ? inject.map(x => kept(x)) : null,
      this.origin.clone(),
      kept(this.outputDir),
      kept(this.rootDir),
      this.preserveSymlinks,
      this.preserveExtensions,
      this.production,
      this.outputFormat,
      tsconfigOverride !== null ? kept(tsconfigOverride) : null,
      this.target,
      this.mainFields.map(x => kept(x)),
      this.log,
      /* external */ x.moved(),
      cloneAllowUnresolved(this.allowUnresolved),
      this.entryPoints.map(x => kept(x)),
      kept(this.entryNaming),
      kept(this.assetNaming),
      kept(this.chunkNaming),
      kept(this.publicPath),
      this.extensionOrder.clone(),
      this.mainFieldExtensionOrder,
      this.extraCjsExtensions.map(x => kept(x)),
      this.outExtensions.clone(),
      this.importPathFormat,
      this.definesLoaded,
      this.env.clone(),
      this.transformOptions,
      this.polyfillNodeGlobals,
      this.transformOnly,
      this.loadTsconfigJson,
      this.loadPackageJson,
      this.rewriteJestForTests,
      this.vitestGlobals,
      this.testFileImportsVitest,
      this.ownTestGlobals,
      macroRemap.moved(),
      this.noMacros,
      new ESMConditions(
        this.conditions.default_.copy(),
        this.conditions.import_.copy(),
        this.conditions.require.copy(),
        this.conditions.style.copy(),
      ),
      this.treeShaking,
      this.treeShakingOverride,
      this.codeSplitting,
      this.splitRequire,
      this.sourceMap,
      this.packages,
      this.disableTranspilation,
      this.globalCache,
      this.installPreference,
      this.install,
      this.inlining,
      this.inlineEntrypointImportMetaMain,
      this.minifyWhitespace,
      this.minifySyntax,
      this.isLibrary,
      this.minifyIdentifiers,
      this.keepNames,
      this.deadCodeElimination,
      this.replMode,
      this.cssChunking,
      this.minChunkSize,
      this.foldChunks,
      this.modulePreload,
      this.typeCheck,
      /* customConditions */ x2.moved(),
      this.ignoreDceAnnotations,
      this.emitDceAnnotations,
      this.deprecatedNamespaceObjectSetters,
      this.bytecode,
      this.bytecodeDepth,
      this.optimizeBytecode,
      /* bytecodeOrder */ x3.moved(),
      this.compileTargetBuiltins,
      this.targetOfC.copy(),
      this.codeCoverage,
      this.defersRequires,
      this.debugger_,
      this.compileMode,
      kept(this.compileEntryPointName),
      this.metafile,
      kept(this.metafileJsonPath),
      kept(this.metafileMarkdownPath),
      this.devServer,
      this.framework,
      servePlugins !== null ? servePlugins.map(x => kept(x)) : null,
      kept(this.bunfigPath),
      this.unwrapCommonjsPackages,
      this.supportsMultipleOutputs,
      this.forceNodeEnv,
      this.ignoreModuleResolutionErrors,
      this.optimizeImports,
    );
  }

  /**
   * Whether `bake.DevServer` is driving this bundle. The stored pointer is
   * erased (`*const ()` — runtime type lives behind `dispatch::DevServerVTable`),
   * so no `&T` accessor is possible; bundler code only ever tests presence.
   */
  hasDevServer(): boolean {
    return this.devServer !== null;
  }

  loadDefines(loader_: Pinned<DotenvEnvLoaderLoader> | null): void {
    // Forwarding the env as an `Option<&Env>` parameter forced the
    // caller into an aliased-`&mut` UB
    // raw-pointer dance under Stacked Borrows. Dropped the param and read
    // `&this.env` here instead — disjoint from the `this.define` /
    // `this.definesLoaded` writes below, so borrowck splits it cleanly.
    //
    // The `arena` param is kept (spec passes `this.arena`, i.e.
    // `bun.default_allocator`) because `DefineData.from_input` JSON-parses
    // each define value into `EString` nodes whose `.data` slices borrow
    // the arena — they must outlive `this.define`, not just this call.
    if (this.definesLoaded) return;
    // PERF: borrowed static literals for the three
    // constant cases; only the env-loader case needs an owned copy (it has
    // to outlive the `&mut loader_` we pass below, so it can't stay a borrow
    // into the loader). `Cow` keeps the literals zero-alloc — matters because
    // every VM with no `NODE_ENV` in its env hits the `"development"` arm.
    let nodeEnv: Cow<Bytes, Pinned<Buf>> | null;
    block: {
      if (loader_ !== null) {
        const env_ = loader_.getNodeEnv();
        if (env_ !== null) {
          nodeEnv = { kind: CowKind.Owned, value: pinned(Buf.of(env_)) };
          break block;
        }
      }
      if (this.rewriteJestForTests) {
        nodeEnv = { kind: CowKind.Borrowed, value: letters('"test"') };
        break block;
      }
      if (this.production) {
        nodeEnv = { kind: CowKind.Borrowed, value: letters('"production"') };
        break block;
      }
      nodeEnv = { kind: CowKind.Borrowed, value: letters('"development"') };
    }
    const target = this.target;
    const bytes = nodeEnv !== null ? cowDeref_U8s(nodeEnv) : null;
    const list = mappedList<Bytes, Bytes>(this.drop, item => item);
    this.define = definesFromTransformOptions(
      this.log!,
      this.transformOptions.define,
      target,
      loader_,
      this.env,
      bytes,
      list.all(),
      this.deadCodeElimination && this.minifySyntax,
    );
    this.definesLoaded = true;
  }

  loader(ext: Bytes): LoaderLoader {
    return this.loaders.get(ext) ?? LoaderLoader.File;
  }

  static fromApi(log: Log | null, transform: Pinned<TransformOptions>): BundleOptions {
    // Keep `transform` behind an `Arc` so stashing it in `transformOptions`
    // is a refcount bump rather than a deep clone of ~30 heap fields, and so
    // dropping the local at the end of this fn is a refcount decrement rather
    // than recursive `drop_in_place` over every `Box<[u8]>`/`Vec`.
    const target = targetFromApi(transform.target);
    const loaders = pinned(loadersFromTransformOptions(transform.loaders, target));
    const bundlerFeatureFlags = Features.initBundlerFeatureFlags(
      mappedList<Bytes, Bytes>(transform.featureFlags.all(), item => item).all(),
    );
    // `define` is filled by `loadDefines` later;
    // initialize empty so the struct is well-formed before `loadDefines` runs.
    // filled below
    // filled below
    // filled below
    const footer: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Borrowed, value: NOTHING };
    const banner: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Borrowed, value: NOTHING };
    const outputDir = kept(transform.outputDir ?? letters("out"));
    const list = pinned(vecOf(transform.entryPoints.all().map(x => kept(x))));
    const x = pinned(vecOf(transform.conditions.all().map(x => kept(x))));
    const list2 = pinned(vecOf(transform.drop.all().map(x => kept(x))));
    const jsx = Pragma.default();
    const origin = OwnedURL.fromHref(NOTHING);
    const mainFields = ownedStringList(at5(defaultMainFieldsMap(), Target.Browser));
    const allowUnresolved: AllowUnresolved = { kind: AllowUnresolvedKind.All };
    const extensionOrder = pinned(ResolveFileExtensions.default());
    const extraCjsExtensions: Lasting<Bytes[]> = [];
    const conditions = pinned(
      new ESMConditions(
        StringArrayHashMap.default2(),
        /* import_ */ StringArrayHashMap.default2(),
        /* require */ StringArrayHashMap.default2(),
        /* style */ StringArrayHashMap.default2(),
      ),
    );
    const globalCache = GlobalCache.disable;
    const compileTargetBuiltins: CompileTargetBuiltins = { kind: CompileTargetBuiltinsKind.Host };
    const targetOfC = CompileTarget.default();
    const opts = new BundleOptions(
      footer,
      banner,
      Define.default(),
      /* drop */ list2.all(),
      bundlerFeatureFlags,
      loaders.moved(),
      jsx.moved(),
      /* emitDecoratorMetadata */ false,
      /* experimentalDecorators */ false,
      /* useDefineForClassFields */ true,
      /* autoImportJsx */ true,
      /* allowRuntime */ true,
      /* trimUnusedImports */ null,
      /* markBuiltinsAsExternal */ false,
      /* serverComponents */ false,
      /* hotModuleReloading */ false,
      /* reactFastRefresh */ false,
      ReactCompilerMode.Disabled,
      /* reactCompilerParseTestPragmas */ false,
      /* reactCompilerFilter */ null,
      /* inject */ null,
      origin,
      outputDir,
      /* rootDir */ NOTHING,
      /* preserveSymlinks */ false,
      /* preserveExtensions */ false,
      /* production */ false,
      Format.Esm,
      /* tsconfigOverride */ null,
      target,
      mainFields,
      log,
      ExternalModules.default(),
      allowUnresolved,
      /* entryPoints */ list.all(),
      /* entryNaming */ NOTHING,
      /* assetNaming */ NOTHING,
      /* chunkNaming */ NOTHING,
      /* publicPath */ NOTHING,
      extensionOrder.moved(),
      MAIN_FIELD_EXTENSION_ORDER,
      extraCjsExtensions,
      /* outExtensions */ StringHashMap.default2(OfBytes2),
      ImportPathFormat.Relative,
      /* definesLoaded */ false,
      Env.default(),
      transform,
      /* polyfillNodeGlobals */ false,
      /* transformOnly */ false,
      /* loadTsconfigJson */ true,
      /* loadPackageJson */ true,
      /* rewriteJestForTests */ false,
      /* vitestGlobals */ false,
      /* testFileImportsVitest */ false,
      /* ownTestGlobals */ 0,
      /* macroRemap */ StringArrayHashMap.default2(),
      /* noMacros */ false,
      conditions.moved(),
      /* treeShaking */ false,
      /* treeShakingOverride */ null,
      /* codeSplitting */ false,
      /* splitRequire */ true,
      SourceMapOption.None,
      PackagesOption.Bundle,
      /* disableTranspilation */ false,
      globalCache,
      /* installPreference */ OfflineMode.Online,
      /* install */ null,
      /* inlining */ false,
      /* inlineEntrypointImportMetaMain */ false,
      /* minifyWhitespace */ false,
      /* minifySyntax */ false,
      /* isLibrary */ false,
      /* minifyIdentifiers */ false,
      /* keepNames */ false,
      /* deadCodeElimination */ true,
      /* replMode */ false,
      /* cssChunking */ false,
      /* minChunkSize */ null,
      /* foldChunks */ true,
      /* modulePreload */ true,
      /* typeCheck */ null,
      /* customConditions */ x.moved(),
      /* ignoreDceAnnotations */ false,
      /* emitDceAnnotations */ false,
      /* deprecatedNamespaceObjectSetters */ true,
      /* bytecode */ false,
      /* bytecodeDepth */ 0xffffffff,
      /* optimizeBytecode */ true,
      /* bytecodeOrder */ new Vec<Bytes>(),
      compileTargetBuiltins,
      targetOfC.moved(),
      /* codeCoverage */ false,
      /* defersRequires */ false,
      /* debugger_ */ false,
      CompileMode.None,
      /* compileEntryPointName */ NOTHING,
      /* metafile */ false,
      /* metafileJsonPath */ NOTHING,
      /* metafileMarkdownPath */ NOTHING,
      /* devServer */ null,
      /* framework */ null,
      /* servePlugins */ null,
      /* bunfigPath */ NOTHING,
      BUNDLE_OPTIONS_DEFAULT_UNWRAP_COMMONJS_PACKAGES,
      /* supportsMultipleOutputs */ true,
      ForceNodeEnv.Unspecified,
      /* ignoreModuleResolutionErrors */ false,
      /* optimizeImports */ null,
    );
    const given = bitOf(transform.define !== null);
    let was: usize = DEFINE[0];
    let isDone = false;
    while (!isDone) {
      const old = Relaxed.compareExchange(DEFINE, 0, was, was + given);
      isDone = old === was;
      was = old;
    }
    const given2 = bitOf(transform.loaders !== null);
    let was2: usize = LOADERS[0];
    let isDone2 = false;
    while (!isDone2) {
      const old = Relaxed.compareExchange(LOADERS, 0, was2, was2 + given2);
      isDone2 = old === was2;
      was2 = old;
    }
    const servePlugins = transform.servePlugins;
    const bytess = servePlugins !== null ? vecOf(servePlugins.all().map(x => kept(x))).all() : null;
    opts.servePlugins = bytess;
    opts.bunfigPath = kept(transform.bunfigPath);
    if (transform.envFiles.length !== 0) {
      const list = pinned(vecOf(transform.envFiles.all().map(x => kept(x))));
      opts.env.files = list.all();
    }
    opts.env.disableDefaultEnvFiles = transform.disableDefaultEnvFiles;
    // ownership — `URL<'_>` borrows its input; `OwnedURL` owns the href and
    // callers borrow via `.url()`.
    const origin2 = transform.origin;
    if (origin2 !== null) opts.origin = OwnedURL.fromHref(kept(origin2));
    const jsxOpts = transform.jsx;
    if (jsxOpts !== null) opts.jsx.become(Pragma.fromApi(jsxOpts.clone()));
    if (transform.extensionOrder.length !== 0) {
      const list = mappedList<Bytes, Bytes>(transform.extensionOrder.all(), item => kept(item));
      opts.extensionOrder.default_.default_ = list.all();
    }
    const t = transform.target;
    if (t !== null) {
      opts.target = targetFromApi(t);
      opts.mainFields = ownedStringList(at5(defaultMainFieldsMap(), opts.target));
    }
    // conditions:
    // 1. defaults
    // 2. node-addons
    // 3. user conditions
    const at52 = at5(defaultConditionsMap(), opts.target);
    const transformX = transform.allowAddons ?? true;
    const mappedList2 = mappedList<Bytes, Bytes>(transform.conditions.all(), item => item);
    opts.conditions.become(ESMConditions.init(at52, transformX, mappedList2.all()));
    const optsTarget = opts.target;
    if (optsTarget === Target.Node) {
      opts.importPathFormat = ImportPathFormat.Relative;
      opts.allowRuntime = false;
    } else if (optsTarget === Target.Bun) {
      opts.importPathFormat =
        opts.importPathFormat === ImportPathFormat.AbsoluteUrl ? ImportPathFormat.AbsoluteUrl : ImportPathFormat.AbsolutePath;
      opts.env.behavior = DOT_ENV_BEHAVIOR_LoadAll;
      if (transform.extensionOrder.length === 0) {
        // we must also support require'ing .node files
        opts.extensionOrder.default_.default_ = ownedStringList(EXT_WITH_NODE);
        opts.extensionOrder.nodeModules.default_ = ownedStringList(NM_EXT_WITH_NODE);
      }
    }
    if (transform.mainFields.length !== 0) opts.mainFields = mappedList<Bytes, Bytes>(transform.mainFields.all(), item => kept(item)).all();
    // Reborrow the raw `*mut Log`
    // for the duration of this call only.
    // sole live `&mut` for this call (struct not yet returned).
    const cwd = FileSystem.get().topLevelDir();
    const mappedList3 = mappedList<Bytes, Bytes>(transform.external.all(), item => item);
    opts.external.become(initExternalModules(cwd, mappedList3.all(), opts.log!, opts.target));
    opts.outExtensions.become(targetOutExtensions(opts.target));
    opts.sourceMap = sourceMapOptionFromApi(transform.sourceMap);
    opts.packages = packagesOptionFromApi(transform.packages);
    opts.treeShaking = targetIsBun(opts.target) || opts.production;
    opts.inlining = opts.treeShaking;
    if (opts.inlining) opts.minifySyntax = true;
    if (opts.origin.url().isAbsolute()) opts.importPathFormat = ImportPathFormat.AbsoluteUrl as ImportPathFormat;
    opts.polyfillNodeGlobals = opts.target === Target.Browser;
    const tsconfig = transform.tsconfigOverride;
    if (tsconfig !== null) opts.tsconfigOverride = kept(tsconfig);
    const given3 = bitOf(opts.target === Target.BunMacro);
    let was3: usize = MACROS[0];
    let isDone3 = false;
    while (!isDone3) {
      const old = Relaxed.compareExchange(MACROS, 0, was3, was3 + given3);
      isDone3 = old === was3;
      was3 = old;
    }
    const given4 = bitOf(transform.external.length !== 0);
    let was4: usize = EXTERNAL[0];
    let isDone4 = false;
    while (!isDone4) {
      const old = Relaxed.compareExchange(EXTERNAL, 0, was4, was4 + given4);
      isDone4 = old === was4;
      was4 = old;
    }
    return opts;
  }
}

/**
 * Manual deep clone for `MacroRemap` (= `StringArrayHashMap<StringArrayHashMap<Box<[u8]>>>`).
 * The inner map's `clone()` is an inherent fallible method (not `impl Clone`),
 * so the outer `StringArrayHashMap::<V: Clone>::clone()` bound is unmet —
 * rebuild entrywise instead.
 */
function cloneMacroRemap(
  src: Pinned<StringArrayHashMap<Pinned<StringArrayHashMap<Bytes>>>>,
): StringArrayHashMap<Pinned<StringArrayHashMap<Bytes>>> {
  const out = pinned(StringArrayHashMap.default2<Pinned<StringArrayHashMap<Bytes>>>());
  const all = src.inner.keys.all();
  const stringArrayHashMaps = src.inner.values.all();
  const count = Math.min(all.length, stringArrayHashMaps.length);
  for (let i = 0; i < count; i++) {
    const k = all[i];
    const v = stringArrayHashMaps[i];
    out.put(k, handleOom<Pinned<StringArrayHashMap<Bytes>>>(v.clone_3()));
    handleOom2(true);
  }
  return out.moved();
}

const BUNDLE_OPTIONS_DEFAULT_UNWRAP_COMMONJS_PACKAGES: Lasting<Bytes[]> = DEFAULT_UNWRAP_COMMONJS_PACKAGES_TABLE;
const EXT_WITH_NODE: Lasting<Bytes[]> = EXT_WITH_NODE_TABLE;
const NM_EXT_WITH_NODE: Lasting<Bytes[]> = NM_EXT_WITH_NODE_TABLE;

export const enum ImportPathFormat {
  Relative,
  AbsoluteUrl,
  AbsolutePath,
  PackagePath,
}

const BUNDLE_OPTIONS_DEFAULTS_EXTENSION_ORDER: Lasting<Bytes[]> = EXTENSION_ORDER_TSX_ETC;
const MAIN_FIELD_EXTENSION_ORDER: Lasting<Bytes[]> = MAIN_FIELD_EXTENSION_ORDER_TABLE;
export const BUNDLE_OPTIONS_DEFAULTS_MODULE_EXTENSION_ORDER: Lasting<Bytes[]> = MODULE_EXTENSION_ORDER_TSX_ETC;
const NODE_MODULES_EXTENSION_ORDER: Lasting<Bytes[]> = EXTENSION_ORDER_TABLE;
const NODE_MODULES_MODULE_EXTENSION_ORDER: Lasting<Bytes[]> = MODULE_EXTENSION_ORDER_TABLE;

export class TransformResult implements Value {
  constructor(
    readonly errors: Lasting<Msg[]>,
    readonly outputFiles: Lasting<Pinned<OutputFile>[]>,
    readonly outbase: Bytes,
  ) {}

  static default(): TransformResult {
    return new TransformResult([], [], NOTHING);
  }

  static init(outbase: Bytes, outputFiles: Lasting<Pinned<OutputFile>[]>, log: Log): TransformResult {
    const errors = pinned(roomy<Msg>(log.errors));
    for (const msg of log.msgs.all()) if (msg.kind === Kind0.Err) errors.push(msg.clone());
    return new TransformResult(errors.all(), outputFiles, outbase);
  }
}

export class Env implements Value {
  constructor(
    public behavior: DotEnvBehavior,
    public prefix: Bytes,
    /** List of explicit env files to load (e..g specified by --env-file args) */
    public files: Lasting<Bytes[]>,
    /** If true, disable loading of default .env files (from --no-env-file flag or bunfig) */
    public disableDefaultEnvFiles: boolean,
  ) {}

  clone(this: Pinned<Env>): Env {
    return new Env(
      this.behavior,
      kept(this.prefix),
      this.files.map(x => kept(x)),
      this.disableDefaultEnvFiles,
    );
  }

  static default(): Env {
    return new Env(DotEnvBehavior.disable, /* prefix */ NOTHING, /* files */ [], /* disableDefaultEnvFiles */ false);
  }
}

export class PathTemplate implements Value {
  constructor(
    public data: Bytes,
    readonly placeholder: Inline<Pinned<Placeholder>>,
  ) {}

  become(this: Pinned<PathTemplate>, other: PathTemplate): void {
    this.data = other.data;
    this.placeholder.become(other.placeholder);
  }

  moved(): PathTemplate {
    return new PathTemplate(this.data, this.placeholder.moved());
  }

  static default(): PathTemplate {
    return new PathTemplate(NOTHING, Placeholder.default());
  }

  needs(this: Pinned<PathTemplate>, field: PlaceholderField): boolean {
    return pathTemplateNeeds(this.data, field);
  }

  /** Makes `[dir]` lead to a real path, as `rootDir` is. On Windows the working directory keeps junctions and `subst` drives. */
  resolveDir(this: Pinned<PathTemplate>, rootDir: Bytes): void {
    "use inline";
  }

  /** The width this template's `[hash]`/`[hashN]` asks for. */
  hashLen(this: Pinned<PathTemplate>): usize {
    return pathTemplateHashLen(this.data) ?? CONTENT_HASH_DEFAULT_LEN;
  }

  /**
   * `hash` at the width this template prints its own hash: what `[hashN]`
   * asks for, or wider if the linker widened it to keep names distinct.
   */
  contentHash(this: Pinned<PathTemplate>, hash: u64): ContentHash {
    const hash2 = this.placeholder.hash;
    return ContentHash.new(hash, hash2 !== null ? hash2.len : this.hashLen());
  }

  static writeReplacingSlashesOnWindows(w: Pinned<Buf>, slice: Bytes): void {
    "use inline";
    vecWriteAll(w, cowDeref_U8s(toNative(slice)));
  }

  print(this: Pinned<PathTemplate>, writer: Pinned<Buf>, sanitizeParentDirs: boolean): void {
    "use inline";
    pathTemplatePrint(
      writer,
      this.data,
      this.placeholder.dir,
      this.placeholder.name,
      this.placeholder.ext,
      this.placeholder.hash,
      this.placeholder.target,
      sanitizeParentDirs,
    );
  }

  /** Logs an error and returns `false` when `outputPath` exceeds `MAX_OUTPUT_PATH_LEN`. */
  checkOutputPath(this: Pinned<PathTemplate>, log: Log, input: Bytes, outputPath: Bytes): boolean {
    if (outputPath.length <= PATH_TEMPLATE_MAX_OUTPUT_PATH_LEN) return true;
    const x = `Output path for ${displayed(quote(input))} is too long (${outputPath.length} bytes, the limit on this platform is ${PATH_TEMPLATE_MAX_OUTPUT_PATH_LEN})`;
    log.addRangeErrorFmtWithNote(null, RANGE_NONE, x, `naming template is ${displayed(quote(this.data))}`, RANGE_NONE);
    return false;
  }

  static from(c: PathTemplateConst): PathTemplate {
    "use inline";
    return new PathTemplate(
      kept(c.data),
      new Placeholder(
        kept(c.placeholder.dir),
        kept(c.placeholder.name),
        kept(c.placeholder.ext),
        c.placeholder.hash,
        kept(c.placeholder.target),
      ),
    );
  }
}

export function pathTemplateNeeds(data: Bytes, field: PlaceholderField): boolean {
  "use inline";
  let needle: Bytes;
  switch (field) {
    case PlaceholderField.Dir:
      needle = letters("[dir]");
      break;
    case PlaceholderField.Name:
      needle = letters("[name]");
      break;
    case PlaceholderField.Ext:
      needle = letters("[ext]");
      break;
    case PlaceholderField.Hash:
      return pathTemplateHashLen(data) !== null;
    default:
      needle = letters("[target]");
      break;
  }
  return contains(data, needle);
}

/** `[hash]` or `[hashN]`: the field and how many characters it prints. */
function placeholderField(name: Bytes): [PlaceholderField, usize] | null {
  const placeholderField2 = placeholdermapGet(name);
  if (placeholderField2 !== null) return [placeholderField2, CONTENT_HASH_DEFAULT_LEN];
  const digits = stripPrefix(name, "hash");
  if (digits === null) return null;
  if (digits.length === 0 || digits.length > 2 || !digits.every(x => isAsciiDigit(x))) return null;
  let sum: usize = 0;
  for (const digit of digits) sum = sum * 10 + ((digit - ch("0")) & 255);
  if (sum === 0) return null;
  return [PlaceholderField.Hash, sum];
}

/** The width of the first `[hash]`/`[hashN]` placeholder in `data`, if any. */
export function pathTemplateHashLen(data: Bytes): usize | null {
  let remain = data;
  for (;;) {
    const open = indexOf(remain, letters("[hash"));
    if (open === null) break;
    remain = remain.subarray(open + 1);
    const close = immutableIndexOfChar(remain, ch("]"));
    if (close === null) break;
    const field = placeholderField(remain.subarray(0, close));
    if (field !== null && field[0] === PlaceholderField.Hash) {
      const len = field[1];
      return ContentHash.new(0n, len).len;
    }
  }
  return null;
}

/** `Some((index_of_open_bracket, &template[index..]))` when a `` has no matching ``. */
export function findUnterminatedPlaceholder(template: Bytes): [usize, Bytes] | null {
  let remain = template;
  for (;;) {
    const j = immutableIndexOfChar(remain, ch("["));
    if (j === null) break;
    const openAt = template.length - remain.length + j;
    remain = remain.subarray(j + 1);
    let count: int = 1;
    let close: usize | null = null;
    for (let idx = 0; idx < remain.length; idx++) {
      const c = remain[idx];
      count += c === ch("[") ? 1 : c === ch("]") ? -1 : 0;
      if (count === 0) {
        close = idx as usize | null;
        break;
      }
    }
    if (close === null) return [openAt, template.subarray(openAt)];
    remain = remain.subarray(close + 1);
  }
  return null;
}

function pathTemplatePrint(
  writer: Pinned<Buf>,
  data: Bytes,
  dir: Bytes,
  name: Bytes,
  ext: Bytes,
  hash: ContentHash | null,
  target: Bytes,
  sanitizeParentDirs: boolean,
): void {
  let remain = data;
  for (;;) {
    const j = immutableIndexOfChar(remain, ch("["));
    if (j === null) break;
    PathTemplate.writeReplacingSlashesOnWindows(writer, remain.subarray(0, j));
    remain = remain.subarray(j + 1);
    let count: int = 1;
    let endLen: usize = remain.length;
    for (let idx = 0; idx < remain.length; idx++) {
      const c = remain[idx];
      count += c === ch("[") ? 1 : c === ch("]") ? -1 : 0;
      if (count === 0) {
        endLen = idx;
        break;
      }
    }
    if (count !== 0) {
      // No matching `]`: emit `[` and fall through to write `remain` literally.
      vecWriteAll(writer, letters("["));
      break;
    }
    const placeholder = remain.subarray(0, endLen);
    const placeholderField2 = placeholderField(placeholder);
    if (placeholderField2 === null) {
      // Unknown placeholder: keep `[placeholder]` verbatim in the output.
      vecWriteAll(writer, letters("["));
      PathTemplate.writeReplacingSlashesOnWindows(writer, placeholder);
      vecWriteAll(writer, letters("]"));
      remain = remain.subarray(endLen + 1);
      continue;
    }
    const [field, hashLen] = placeholderField2;
    switch (field) {
      case PlaceholderField.Dir:
        if (dir.length === 0) {
          vecWriteAll(writer, letters("."));
        } else if (sanitizeParentDirs) {
          // Rewrite `..` segments so `[dir]` can't escape outdir for an
          // out-of-root source. `--compile` skips this: bunfs entries keep
          // `..` so runtime references to them resolve.
          writeSanitizedParentDirs(writer, dir);
        } else {
          PathTemplate.writeReplacingSlashesOnWindows(writer, dir);
        }
        break;
      case PlaceholderField.Name:
        PathTemplate.writeReplacingSlashesOnWindows(writer, name);
        break;
      case PlaceholderField.Ext:
        PathTemplate.writeReplacingSlashesOnWindows(writer, ext);
        break;
      case PlaceholderField.Hash:
        if (hash !== null) {
          WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
            writer,
            displayed(ContentHash.new(hash.value, Math.max(hashLen, hash.len))),
            OfBridgeVecU8AsWrite_2,
          );
        }
        break;
      default:
        PathTemplate.writeReplacingSlashesOnWindows(writer, target);
        break;
    }
    remain = remain.subarray(endLen + 1);
  }
  PathTemplate.writeReplacingSlashesOnWindows(writer, remain);
}

/**
 * Rewrite every `..` path segment to `_.._` so the path cannot traverse above
 * its base directory on disk. Separators become native on Windows, matching
 * the rest of the path template output.
 */
export function writeSanitizedParentDirs(writer: Pinned<Buf>, dir: Bytes): void {
  // The path from one drive or share to another is absolute. `D:\a` becomes `D_\a`.
  const at = pathsVolume(dir).length;
  const volume = dir.subarray(0, at);
  const rest = dir.subarray(at);
  let rest2 = rest;
  for (const byte of volume) {
    const isName = !(byte === 92 || byte === 47 || byte === 58 || byte === 63);
    vecWriteAll(writer, oneByte(isName ? byte : ch("_")));
  }
  if (root(dir).length === dir.length) return;
  for (;;) {
    const sep = positionFrom(0, rest2.length, i => isSep(rest2[i]));
    const seg = sep !== null ? rest2.subarray(0, sep) : rest2;
    PathTemplate.writeReplacingSlashesOnWindows(writer, isText(seg, "..") ? letters("_.._") : seg);
    if (sep === null) return;
    PathTemplate.writeReplacingSlashesOnWindows(writer, letters("/"));
    rest2 = rest2.subarray(sep + 1);
  }
}

class PathTemplateConst implements Value {
  constructor(
    readonly data: Bytes,
    readonly placeholder: Pinned<PlaceholderConst>,
  ) {}
}

class PlaceholderConst implements Value {
  constructor(
    public dir: Bytes,
    readonly name: Bytes,
    readonly ext: Bytes,
    readonly hash: ContentHash | null,
    readonly target: Bytes,
  ) {}
}

export const PATH_TEMPLATE_CHUNK: PathTemplateConst = new PathTemplateConst(
  letters("./chunk-[hash].[ext]"),
  pinned(
    new PlaceholderConst(/* dir */ NOTHING, /* name */ letters("chunk"), /* ext */ letters("js"), /* hash */ null, /* target */ NOTHING),
  ),
);

export const PATH_TEMPLATE_CHUNK_WITH_TARGET: PathTemplateConst = new PathTemplateConst(
  letters("[dir]/[target]/chunk-[hash].[ext]"),
  pinned(
    new PlaceholderConst(/* dir */ NOTHING, /* name */ letters("chunk"), /* ext */ letters("js"), /* hash */ null, /* target */ NOTHING),
  ),
);

const PLACEHOLDER_CONST_DEFAULT: Pinned<PlaceholderConst> = new PlaceholderConst(
  /* dir */ NOTHING,
  /* name */ NOTHING,
  /* ext */ NOTHING,
  /* hash */ null,
  /* target */ NOTHING,
);

export const PATH_TEMPLATE_FILE: PathTemplateConst = new PathTemplateConst(letters("[dir]/[name].[ext]"), PLACEHOLDER_CONST_DEFAULT);

export const PATH_TEMPLATE_FILE_WITH_TARGET: PathTemplateConst = new PathTemplateConst(
  letters("[dir]/[target]/[name].[ext]"),
  PLACEHOLDER_CONST_DEFAULT,
);

export const PATH_TEMPLATE_ASSET: PathTemplateConst = new PathTemplateConst(letters("./[name]-[hash].[ext]"), PLACEHOLDER_CONST_DEFAULT);

export const PATH_TEMPLATE_ASSET_WITH_TARGET: PathTemplateConst = new PathTemplateConst(
  letters("[dir]/[target]/[name]-[hash].[ext]"),
  PLACEHOLDER_CONST_DEFAULT,
);

/** Max output path length. A `PathBuffer` also needs room for a `.map` or `.jsc` suffix and the NUL. */
const PATH_TEMPLATE_MAX_OUTPUT_PATH_LEN: usize = MAX_PATH_BYTES - 1 - ".map".length;

export class Placeholder implements Value {
  constructor(
    public dir: Bytes,
    public name: Bytes,
    public ext: Bytes,
    public hash: ContentHash | null,
    public target: Bytes,
  ) {}

  become(this: Pinned<Placeholder>, other: Placeholder): void {
    this.dir = other.dir;
    this.name = other.name;
    this.ext = other.ext;
    this.hash = other.hash;
    this.target = other.target;
  }

  moved(): Placeholder {
    return new Placeholder(this.dir, this.name, this.ext, this.hash, this.target);
  }

  /** For an output that is referenced by URL, where a `\` in the name of its source would be `/`. */
  replaceBackslashes(this: Pinned<Placeholder>): void {
    const all: Lasting<Aim<Bytes>[]> = [new ToDirOfPlaceholder(this), new ToNameOfPlaceholder(this), new ToExtOfPlaceholder(this)];
    for (let i = 0; i < all.length; i++) {
      const text = all[i];
      const char = replaceChar(aimed(text), ch("\\"), ch("_"));
      if (char.kind === CowKind.Owned) {
        const replaced = char.value;
        aim<Bytes>(text, replaced.bytes());
      }
    }
  }

  static default(): Placeholder {
    return new Placeholder(/* dir */ NOTHING, /* name */ NOTHING, /* ext */ NOTHING, /* hash */ null, /* target */ NOTHING);
  }
}

/**
 * `--min-chunk-size` when none was given: off for now. In a browser every
 * chunk is a request and what an entry point can gain is bounded (see
 * `mergeSmallChunks`), so `Target.Browser` is meant to default to 16 KiB
 * once the pass has shipped opt-in for a release or two.
 */
export function defaultMinChunkSize(target: Target): u64 {
  return 0n;
}
