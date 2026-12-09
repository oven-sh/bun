"use on demand";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, endsWith, isText, kept, startsWith } from "../../rust/bytes.ts";
import { orderOf } from "../../rust/core.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { Vec, pinned, roomy } from "../../rust/vec.ts";
import { Relaxed, ch, letters, subarray } from "dough";
import { type JsonValue, JsonValueKind, type ObjectJSON, jsonValueAsArray, jsonValueAsObject, jsonValueAsStr } from "../ast/e.ts";
import { DataKind, type Expr } from "../ast/expr.ts";
import { type Loc, Log, type Source } from "../ast/index.ts";
import { storeRefGet2 } from "../ast/nodes.ts";
import { asciiLowercaseBuf } from "../bun-alloc/index.ts";
import { TSCONFIG, TSCONFIG_PATHS } from "../bun-core/global.ts";
import { isIdentifier } from "../bun-core/string/identifier.ts";
import { indexOf, indexOfCharUsize, isNonEmptyField, split } from "../bun-core/string/immutable.ts";
import { StringBuilder } from "../bun-core/string/string-builder.ts";
import { ArrayHashMap, AutoContext } from "../collections/array-hash-map.ts";
import { boxU8sEqPartialEq, boxU8sHash } from "../common/answers.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../model/alloc/borrow.ts";
import { appendTo } from "../model/ast.ts";
import { Pragma, cloneMemberList, memberListFrom, runtimemapGet } from "../options-types/jsx.ts";
import { ThrownParsersErrorError } from "../parsers/error.ts";
import {
  type ParsedJson,
  arrayItemLoc,
  arrayNextItemLoc,
  parseTsConfig,
  parseUtf8,
  parsedJsonParseJsonc,
  parsedJsonParsePackageJson,
  propertyValueLoc,
} from "../parsers/json.ts";
import { fromPortableRooted, fromPortableSpecifier, isSep } from "../paths/portable.ts";
import { ThrownResolverErrorError } from "./error.ts";
import { convertedSpelling } from "../sys/index.ts";

/**
 * Selects strict JSON vs JSONC (comments + trailing commas) parsing in
 * `JsonCache.parseJson`.
 */
export const enum JsonMode {
  Json,
  Jsonc,
}

/**
 * JSON parse cache. Lives below `cache` so the resolver names it
 * directly — `json_parser` is lower-tier than the resolver, so no
 * cycle exists.
 *
 * The arena is lazy-initialized on first `parse()`. `Resolver.forWorker`
 * creates one `CacheSet` (and thus one `JsonCache`) per bundler worker thread,
 * but those workers share the global `DirInfo` cache and almost never call
 * `parse_*` themselves — eagerly constructing `Arena.new()` here costs one
 * `mi_heap_new` per worker (≈11 empty heaps on a typical build/elysia run).
 */
export class JsonCache implements Value {
  constructor(public bump: true | null) {}

  moved(): JsonCache {
    return new JsonCache(this.bump);
  }

  become(this: Pinned<JsonCache>, other: JsonCache): void {
    this.bump = other.bump;
  }

  static init(): JsonCache {
    return new JsonCache(null);
  }

  parse(
    this: Pinned<JsonCache>,
    log: Log,
    source: Pinned<Source>,
    func: (a: Pinned<Source>, b: Log) => Expr | ThrownParsersErrorError,
  ): Expr | null {
    "use inline";
    const tempLog = Log.init();
    if (this.bump === null) this.bump = true as true | null;
    const sourceFunc = func(source, tempLog);
    const result = sourceFunc instanceof ThrownParsersErrorError ? null : sourceFunc;
    appendTo(tempLog, log);
    return result;
  }

  parseRows(
    this: Pinned<JsonCache>,
    log: Log,
    source: Pinned<Source>,
    func: (a: Pinned<Source>, b: Log) => ParsedJson | ThrownParsersErrorError,
  ): ParsedJson | null {
    "use inline";
    const tempLog = Log.init();
    const sourceFunc = func(source, tempLog);
    const result = sourceFunc instanceof ThrownParsersErrorError ? null : sourceFunc;
    appendTo(tempLog, log);
    return result;
  }

  /** Parses tsconfig.json/jsconfig.json source as JSONC into the immutable row AST. */
  parseTsconfig(this: Pinned<JsonCache>, log: Log, source: Pinned<Source>): ParsedJson | null {
    "use inline";
    return this.parseRows(log, source, parsedJsonParseJsonc);
  }

  /** Parses package.json source into the immutable row AST. */
  parsePackageJson(this: Pinned<JsonCache>, log: Log, source: Pinned<Source>): ParsedJson | null {
    "use inline";
    return this.parseRows(log, source, parsedJsonParsePackageJson);
  }

  /**
   * Parses JSON source into the cache arena using `mode` to pick strict
   * JSON vs JSONC.
   */
  parseJson(this: Pinned<JsonCache>, log: Log, source: Pinned<Source>, mode: JsonMode): Expr | null {
    // tsconfig.* and jsconfig.* files are JSON files, but they are not valid JSON files.
    // They are JSON files with comments and trailing commas.
    // Sometimes tooling expects this to work.
    return this.parse(log, source, mode === JsonMode.Jsonc ? parseTsConfig : parseUtf8);
  }
}

const enum JsxField {
  Factory,
  Fragment,
  ImportSource,
  Runtime,
  Development,
}

const enum ImportsNotUsedAsValue {
  Preserve,
  Err,
  Remove,
  Invalid,
}

const VALUES_IMPORTS_NOT_USED_AS_VALUE_LIST: [ImportsNotUsedAsValue, ImportsNotUsedAsValue, ImportsNotUsedAsValue] = [
  ImportsNotUsedAsValue.Preserve,
  ImportsNotUsedAsValue.Err,
  ImportsNotUsedAsValue.Remove,
];

function importsnotusedasvaluelistGet(key: Bytes): ImportsNotUsedAsValue | null {
  "use inline";
  const all: Lasting<ImportsNotUsedAsValue[]> = [
    VALUES_IMPORTS_NOT_USED_AS_VALUE_LIST[0],
    VALUES_IMPORTS_NOT_USED_AS_VALUE_LIST[1],
    VALUES_IMPORTS_NOT_USED_AS_VALUE_LIST[2],
  ];
  const at = importsnotusedasvaluelistKeyIndex(key);
  return at < 3 ? all[at] : null;
}

/** Declaration-order index of `key`, or `u32::MAX` for a miss. */
function importsnotusedasvaluelistKeyIndex(key: Bytes): u32 {
  "use inline";
  switch (key.length) {
    case 5:
      if (isText(key, "error")) return 1;
      return 0xffffffff;
    case 6:
      if (isText(key, "remove")) return 2;
      return 0xffffffff;
    case 8:
      if (isText(key, "preserve")) return 0;
      return 0xffffffff;
    default:
      return 0xffffffff;
  }
}

export class TSConfigJSON implements Value {
  constructor(
    readonly absPath: Bytes,
    /** The absolute path of "compilerOptions.baseUrl" */
    public baseUrl: Bytes,
    /**
     * This is used if "Paths" is non-nil. It's equal to "BaseURL" except if
     * "BaseURL" is missing, in which case it is as if "BaseURL" was ".". This
     * is to implement the "paths without baseUrl" feature from TypeScript 4.1.
     * More info: https://github.com/microsoft/TypeScript/issues/31869
     */
    public baseUrlForPaths: Bytes,
    public extends_: Bytes,
    /**
     * The verbatim values of "compilerOptions.paths". The keys are patterns to
     * match and the values are arrays of fallback paths to search. Each key and
     * each fallback path can optionally have a single "*" wildcard character.
     * If both the key and the value have a wildcard, the substring matched by
     * the wildcard is substituted into the fallback path. The keys represent
     * module-style path names and the fallback paths are relative to the
     * "baseUrl" value in the "tsconfig.json" file.
     */
    readonly paths: Inline<Pinned<ArrayHashMap<Bytes, Pinned<Vec<Bytes>>>>>,
    readonly jsx: Inline<Pinned<Pragma>>,
    public jsxFlags: u8,
    public preserveImportsNotUsedAsValues: boolean | null,
    public emitDecoratorMetadata: boolean,
    public experimentalDecorators: boolean,
    /** `null` = unset (keeps native [[Define]] class-field semantics). */
    public useDefineForClassFields: boolean | null,
    public hasCompilerOptions: boolean,
  ) {}

  static default(): TSConfigJSON {
    "use inline";
    return new TSConfigJSON(
      /* absPath */ NOTHING,
      /* baseUrl */ NOTHING,
      /* baseUrlForPaths */ NOTHING,
      /* extends_ */ NOTHING,
      /* paths */ ArrayHashMap.default2<Bytes, Pinned<Vec<Bytes>>, AutoContext, typeof AutoContext>(AutoContext),
      /* jsx */ Pragma.default().moved(),
      /* jsxFlags */ 0,
      /* preserveImportsNotUsedAsValues */ false,
      /* emitDecoratorMetadata */ false,
      /* experimentalDecorators */ false,
      /* useDefineForClassFields */ null,
      /* hasCompilerOptions */ false,
    );
  }

  static new(v: Pinned<TSConfigJSON>): Pinned<TSConfigJSON> {
    return v;
  }

  static destroy(boxed: Pinned<TSConfigJSON>): void {
    "use inline";
  }

  hasBaseUrl(this: Pinned<TSConfigJSON>): boolean {
    return this.baseUrl.length !== 0;
  }

  absBaseUrlForPaths(this: Pinned<TSConfigJSON>): Bytes {
    "use inline";
    // The explicit base URL should take precedence over the implicit base URL
    // if present. This matters when a tsconfig.json file overrides "baseUrl"
    // from another extended tsconfig.json file but doesn't override "paths".
    if (this.hasBaseUrl()) return this.baseUrl;
    return this.baseUrlForPaths;
  }

  matchPathsWildcard(this: Pinned<TSConfigJSON>, path: Bytes): PathsWildcardMatch | null {
    let longestMatch: PathsWildcardMatch | null = null;
    const all = this.paths.getKeys();
    const values = this.paths.getValues<Pinned<Vec<Bytes>>, Vec<Pinned<Vec<Bytes>>>, Pinned<Vec<Bytes>>>();
    const count = Math.min(all.length, values.length);
    for (let i = 0; i < count; i++) {
      const key = all[i];
      const originalPaths = values[i];
      const star = indexOfCharUsize(key, ch("*"));
      if (star !== null) {
        const prefix = key.subarray(0, star);
        const suffix = key.subarray(star + 1);
        // Find the match with the longest prefix. If two matches have the same
        // prefix length, pick the one with the longest suffix. This second edge
        // case isn't handled by the TypeScript compiler, but we handle it
        // because we want the output to always be deterministic
        if (path.length >= prefix.length + suffix.length && startsWith(path, prefix) && endsWith(path, suffix)) {
          if (
            longestMatch === null ||
            (orderOf(prefix.length, longestMatch.prefix.length) || orderOf(suffix.length, longestMatch.suffix.length)) > 0
          )
            longestMatch = new PathsWildcardMatch(prefix, suffix, originalPaths.all());
        }
      }
    }
    return longestMatch;
  }

  mergeJsx(this: Pinned<TSConfigJSON>, current: Pinned<Pragma>): Pragma {
    if ((this.jsxFlags & (1 << JsxField.Factory)) !== 0) current.factory = cloneMemberList(this.jsx.factory);
    if ((this.jsxFlags & (1 << JsxField.Fragment)) !== 0) current.fragment = cloneMemberList(this.jsx.fragment);
    if ((this.jsxFlags & (1 << JsxField.ImportSource)) !== 0) current.importSource.become(this.jsx.importSource.clone());
    if ((this.jsxFlags & (1 << JsxField.Runtime)) !== 0) current.runtime = this.jsx.runtime;
    if ((this.jsxFlags & (1 << JsxField.Development)) !== 0) current.development = this.jsx.development;
    return current.moved();
  }

  /**
   * Support ${configDir}, but avoid allocating when possible.
   *
   * https://github.com/microsoft/TypeScript/issues/57485
   *
   * https://www.typescriptlang.org/docs/handbook/release-notes/typescript-5-5.html#the-configdir-template-variable-for-configuration-files
   *
   * https://github.com/oven-sh/bun/issues/11752
   *
   */
  static strReplacingTemplates(input: Bytes, source: Pinned<Source>): Bytes {
    let remaining = input;
    const stringBuilder = pinned(new StringBuilder(0, 0, null));
    const configDir = source.path.sourceDir();
    // There's only one template variable we support, so we can keep this simple for now.
    for (;;) {
      const index = indexOf(remaining, TEMPLATE);
      if (index === null) break;
      stringBuilder.count(remaining.subarray(0, index));
      stringBuilder.count(configDir);
      remaining = remaining.subarray(index + TEMPLATE.length);
    }
    // If we didn't find any template variables, return the original string without allocating.
    if (remaining.length === input.length) return input;
    stringBuilder.countZ(remaining);
    stringBuilder.allocate();
    remaining = input;
    for (;;) {
      const index = indexOf(remaining, TEMPLATE);
      if (index === null) break;
      stringBuilder.append(remaining.subarray(0, index));
      stringBuilder.append(configDir);
      remaining = remaining.subarray(index + TEMPLATE.length);
    }
    // The extra null-byte here is unnecessary. But it's kind of nice in the debugger sometimes.
    stringBuilder.appendZ(remaining);
    const len = stringBuilder.len - 1;
    const written = stringBuilder.allocatedSlice();
    return kept(written.subarray(0, len));
  }

  static parse(log: Log, source: Pinned<Source>, jsonCache: Pinned<JsonCache>): Pinned<TSConfigJSON> | null {
    "use noinline";
    // Unfortunately "tsconfig.json" isn't actually JSON. It's some other
    // format that appears to be defined by the implementation details of the
    // TypeScript compiler.
    //
    // Attempt to parse it anyway by modifying the JSON parser, but just for
    // these particular files. This is likely not a completely accurate
    // emulation of what the TypeScript compiler does (e.g. string escape
    // behavior may also be different).
    let result: ParsedJson | null | undefined;
    try {
      result = jsonCache.parseTsconfig(log, source);
    } catch (e) {
      if (!(e instanceof ThrownResolverErrorError)) throw e;
      result = undefined;
    }
    const parsed = result !== undefined ? result : null;
    if (parsed === null) return null;
    const json = parsed.root;
    let was: usize = TSCONFIG[0];
    let isDone = false;
    while (!isDone) {
      const old = Relaxed.compareExchange(TSCONFIG, 0, was, was + 1);
      isDone = old === was;
      was = old;
    }
    const tsConfigJSON = pinned(
      new TSConfigJSON(
        kept(source.path.text),
        /* baseUrl */ NOTHING,
        /* baseUrlForPaths */ NOTHING,
        /* extends_ */ NOTHING,
        /* paths */ ArrayHashMap.default2<Bytes, Pinned<Vec<Bytes>>, AutoContext, typeof AutoContext>(AutoContext),
        /* jsx */ Pragma.default().moved(),
        /* jsxFlags */ 0,
        /* preserveImportsNotUsedAsValues */ false,
        /* emitDecoratorMetadata */ false,
        /* experimentalDecorators */ false,
        /* useDefineForClassFields */ null,
        /* hasCompilerOptions */ false,
      ),
    );
    // PERF: avoid re-scanning each JSON object's
    // property vector once per field — `expr.asProperty(...)` is an O(n)
    // linear scan, and there are ~11 of them on `compilerOptions` plus 2 on
    // the top-level object, so a typical tsconfig walks `compilerOptions`
    // ~11×. Instead, do a single pass over each object's property list,
    // recording the *first* occurrence of each key we care about (matching
    // `asProperty`'s "first match wins" semantics via the `Option.isNone`
    // guards), then handle them below in the original fixed order so any
    // inter-field ordering (`baseUrl` before `paths`, `jsx` before
    // `jsxImportSource`) is preserved.
    let extendsValue: JsonValue | null = null;
    let compilerOpts: JsonValue | null = null;
    const data = json.data;
    if (data.kind === DataKind.EObjectJSON) {
      const obj = data.value;
      for (const item of storeRefGet2<ObjectJSON>(obj).properties()) {
        const key = item.key;
        if (isText(key, "extends") && extendsValue === null) extendsValue = item.value;
        else if (isText(key, "compilerOptions") && compilerOpts === null) compilerOpts = item.value;
      }
    }
    if (extendsValue !== null) {
      if (!source.path.isNodeModule()) {
        const str = jsonValueAsStr(extendsValue);
        if (str !== null) {
          const spelling = convertedSpelling(str, fromPortableRooted);
          const buf: Pinned<Buf> = spelling.kind === CowKind.Borrowed ? Buf.of(spelling.value) : spelling.value;
          tsConfigJSON.extends_ = buf.bytes();
        }
      }
    }
    let hasBaseUrl: boolean = false;
    // Parse "compilerOptions"
    if (compilerOpts !== null) {
      tsConfigJSON.hasCompilerOptions = true;
      // Single pass over `compilerOptions`' properties; first occurrence
      // of each key wins (matching `asProperty`).
      let baseUrlV: JsonValue | null = null;
      let emitDecoratorMetadataV: JsonValue | null = null;
      let experimentalDecoratorsV: JsonValue | null = null;
      let useDefineForClassFieldsV: JsonValue | null = null;
      let jsxFactoryV: [JsonValue, Loc] | null = null;
      let jsxFragmentFactoryV: [JsonValue, Loc] | null = null;
      let jsxV: JsonValue | null = null;
      let jsxImportSourceV: JsonValue | null = null;
      let importsNotUsedV: [JsonValue, Loc] | null = null;
      let moduleSuffixesV: [JsonValue, Loc] | null = null;
      let pathsV: JsonValue | null = null;
      const obj = jsonValueAsObject(compilerOpts);
      if (obj !== null) {
        for (const item of obj.properties()) {
          const { value, keyLoc: loc, key: x } = item;
          if (isText(x, "baseUrl") && baseUrlV === null) baseUrlV = value;
          else if (isText(x, "emitDecoratorMetadata") && emitDecoratorMetadataV === null) emitDecoratorMetadataV = value;
          else if (isText(x, "experimentalDecorators") && experimentalDecoratorsV === null) experimentalDecoratorsV = value;
          else if (isText(x, "useDefineForClassFields") && useDefineForClassFieldsV === null) useDefineForClassFieldsV = value;
          else if (isText(x, "jsxFactory") && jsxFactoryV === null) jsxFactoryV = [value, loc];
          else if (isText(x, "jsxFragmentFactory") && jsxFragmentFactoryV === null) jsxFragmentFactoryV = [value, loc];
          else if (isText(x, "jsx") && jsxV === null) jsxV = value;
          else if (isText(x, "jsxImportSource") && jsxImportSourceV === null) jsxImportSourceV = value;
          else if (isText(x, "importsNotUsedAsValues") && importsNotUsedV === null) importsNotUsedV = [value, loc];
          else if (isText(x, "moduleSuffixes") && moduleSuffixesV === null) moduleSuffixesV = [value, loc];
          else if (isText(x, "paths") && pathsV === null) pathsV = value;
        }
      }
      // Parse "baseUrl"
      if (baseUrlV !== null) {
        const baseUrl = jsonValueAsStr(baseUrlV);
        if (baseUrl !== null) {
          const baseUrl2 = convertedSpelling(baseUrl, fromPortableRooted);
          const buf: Pinned<Buf> = baseUrl2.kind === CowKind.Borrowed ? Buf.of(baseUrl2.value) : baseUrl2.value;
          const v = TSConfigJSON.strReplacingTemplates(buf.bytes(), source);
          tsConfigJSON.baseUrl = v;
          hasBaseUrl = true;
        }
      }
      // Parse "emitDecoratorMetadata"
      if (emitDecoratorMetadataV !== null && emitDecoratorMetadataV.kind === JsonValueKind.Boolean) {
        tsConfigJSON.emitDecoratorMetadata = emitDecoratorMetadataV.value;
      }
      // Parse "experimentalDecorators"
      if (experimentalDecoratorsV !== null && experimentalDecoratorsV.kind === JsonValueKind.Boolean) {
        tsConfigJSON.experimentalDecorators = experimentalDecoratorsV.value;
      }
      // Parse "useDefineForClassFields"
      if (useDefineForClassFieldsV !== null && useDefineForClassFieldsV.kind === JsonValueKind.Boolean) {
        tsConfigJSON.useDefineForClassFields = useDefineForClassFieldsV.value;
      }
      // Parse "jsxFactory"
      if (jsxFactoryV !== null) {
        const [jsxProp, loc] = jsxFactoryV;
        const str = jsonValueAsStr(jsxProp);
        const factory = str !== null ? TSConfigJSON.parseMemberExpressionForJsx(log, source, loc, str) : null;
        if (factory !== null) {
          tsConfigJSON.jsx.factory = memberListFrom(factory);
          const was = (tsConfigJSON.jsxFlags & (1 << JsxField.Factory)) === 0;
          tsConfigJSON.jsxFlags = (tsConfigJSON.jsxFlags | (1 << JsxField.Factory)) & 255;
        }
      }
      // Parse "jsxFragmentFactory"
      if (jsxFragmentFactoryV !== null) {
        const [jsxProp, loc] = jsxFragmentFactoryV;
        const str = jsonValueAsStr(jsxProp);
        const fragment = str !== null ? TSConfigJSON.parseMemberExpressionForJsx(log, source, loc, str) : null;
        if (fragment !== null) {
          tsConfigJSON.jsx.fragment = memberListFrom(fragment);
          const was = (tsConfigJSON.jsxFlags & (1 << JsxField.Fragment)) === 0;
          tsConfigJSON.jsxFlags = (tsConfigJSON.jsxFlags | (1 << JsxField.Fragment)) & 255;
        }
      }
      // https://www.typescriptlang.org/docs/handbook/jsx.html#basic-usages
      const jsxProp = jsxV;
      if (jsxProp !== null) {
        const str = jsonValueAsStr(jsxProp);
        if (str !== null) {
          // PERF: lowercase into a fixed stack buffer instead of
          // allocating before the map lookup. `RUNTIME_MAP`'s keys
          // are all lowercase ASCII and the longest
          // (`b"react-jsxdev"`) is 12 bytes, so a longer value can't
          // match (`asciiLowercaseBuf` returns `null` when it
          // can't fit).
          const lowercaseBuf = asciiLowercaseBuf(str);
          if (lowercaseBuf !== null) {
            const strLower = kept(lowercaseBuf[0]);
            const len = lowercaseBuf[1];
            // - We don't support "preserve" yet
            const runtime = runtimemapGet(strLower.subarray(0, len));
            if (runtime !== null) {
              tsConfigJSON.jsx.runtime = runtime.runtime;
              const was = (tsConfigJSON.jsxFlags & (1 << JsxField.Runtime)) === 0;
              tsConfigJSON.jsxFlags = (tsConfigJSON.jsxFlags | (1 << JsxField.Runtime)) & 255;
              const dev = runtime.development;
              if (dev !== null) {
                tsConfigJSON.jsx.development = dev;
                tsConfigJSON.jsxFlags = (tsConfigJSON.jsxFlags | (1 << JsxField.Development)) & 255;
              }
            }
          }
        }
      }
      // Parse "jsxImportSource"
      if (jsxImportSourceV !== null) {
        const str = jsonValueAsStr(jsxImportSourceV);
        if (str !== null) {
          const portableSpecifier = fromPortableSpecifier(str);
          const buf: Pinned<Buf> = portableSpecifier.kind === CowKind.Borrowed ? Buf.of(portableSpecifier.value) : portableSpecifier.value;
          tsConfigJSON.jsx.packageName = { kind: CowKind.Owned, value: buf } as Cow<Bytes, Pinned<Buf>>;
          tsConfigJSON.jsx.setImportSource();
          const was = (tsConfigJSON.jsxFlags & (1 << JsxField.ImportSource)) === 0;
          tsConfigJSON.jsxFlags = (tsConfigJSON.jsxFlags | (1 << JsxField.ImportSource)) & 255;
        }
      }
      // Parse "importsNotUsedAsValues"
      if (importsNotUsedV !== null) {
        const [jsxProp, loc] = importsNotUsedV;
        // This should never allocate since it will be utf8
        const str = jsonValueAsStr(jsxProp);
        if (str !== null) {
          const x = importsnotusedasvaluelistGet(str) ?? ImportsNotUsedAsValue.Invalid;
          if (x === ImportsNotUsedAsValue.Preserve || x === ImportsNotUsedAsValue.Err) {
            tsConfigJSON.preserveImportsNotUsedAsValues = true;
          } else if (x !== ImportsNotUsedAsValue.Remove) {
            log.addRangeWarningFmt(source, source.rangeOfString(loc), `Invalid value "${asUtf8(str)}" for "importsNotUsedAsValues"`);
          }
        }
      }
      if (moduleSuffixesV !== null) {
        const [prefixes, loc] = moduleSuffixesV;
        if (!source.path.isNodeModule()) {
          block: {
            const array = jsonValueAsArray(prefixes);
            if (array === null) break block;
            for (const element of array.items()) {
              const str = jsonValueAsStr(element);
              if (str !== null) {
                if (str.length !== 0) {
                  // Only warn when there is actually content
                  // Sometimes, people do "moduleSuffixes": [""]
                  log.addWarning(source, loc, letters("moduleSuffixes is not supported yet"));
                  break block;
                }
              }
            }
          }
        }
      }
      // Parse "paths"
      if (pathsV !== null) {
        const paths = jsonValueAsObject(pathsV);
        if (paths !== null) {
          let was: usize = TSCONFIG_PATHS[0];
          let isDone = false;
          while (!isDone) {
            const old = Relaxed.compareExchange(TSCONFIG_PATHS, 0, was, was + 1);
            isDone = old === was;
            was = old;
          }
          tsConfigJSON.baseUrlForPaths = tsConfigJSON.baseUrl.length !== 0 ? kept(tsConfigJSON.baseUrl) : letters(".");
          tsConfigJSON.paths.become(ArrayHashMap.default2<Bytes, Pinned<Vec<Bytes>>, AutoContext, typeof AutoContext>(AutoContext));
          for (const item of paths.properties()) {
            const key = item.key;
            const keyLoc = item.keyLoc;
            if (!TSConfigJSON.isValidTsconfigPathPattern(key, log, source, keyLoc)) continue;
            // The "paths" field is an object which maps a pattern to an
            // array of remapping patterns to try, in priority order. See
            // the documentation for examples of how this is used:
            // https://www.typescriptlang.org/docs/handbook/module-resolution.html#path-mapping.
            //
            // One particular example:
            //
            //   {
            //     "compilerOptions": {
            //       "baseUrl": "projectRoot",
            //       "paths": {
            //         "*": [
            //           "*",
            //           "generated/*"
            //         ]
            //       }
            //     }
            //   }
            //
            // Matching "folder1/file2" should first check "projectRoot/folder1/file2"
            // and then, if that didn't work, also check "projectRoot/generated/folder1/file2".
            const x = item.value;
            if (x.kind === JsonValueKind.Array) {
              const eArray = x.value;
              const array = storeRefGet2(eArray).items();
              // else: Every entry was invalid; nothing to store. `values` drops here.
              if (array.length !== 0) {
                const values = pinned(roomy<Bytes>(array.length));
                const arrayLoc = propertyValueLoc(cowDeref_U8s(source.contents), keyLoc) ?? keyLoc;
                let itemCursor: Loc | null = arrayItemLoc(cowDeref_U8s(source.contents), arrayLoc, 0);
                // errdefer allocator.free(values) — handled by Drop.
                for (const item of array) {
                  const thisItemLoc = itemCursor ?? keyLoc;
                  itemCursor = itemCursor !== null ? arrayNextItemLoc(cowDeref_U8s(source.contents), itemCursor) : null;
                  const str_ = jsonValueAsStr(item);
                  if (str_ !== null) {
                    const str = convertedSpelling(str_, fromPortableRooted);
                    const buf: Pinned<Buf> = str.kind === CowKind.Borrowed ? Buf.of(str.value) : str.value;
                    const v = TSConfigJSON.strReplacingTemplates(buf.bytes(), source);
                    // errdefer allocator.free(str) — handled by Drop.
                    if (
                      TSConfigJSON.isValidTsconfigPathPattern(v, log, source, thisItemLoc) &&
                      (hasBaseUrl || TSConfigJSON.isValidTsconfigPathNoBaseUrlPattern(v, log, source, thisItemLoc))
                    )
                      values.push(v);
                  }
                }
                // Invalid patterns are filtered out above, so count <= array.len.
                // Shrink the allocation so the slice stored in the map is exactly
                // what was allocated — callers that later free these values
                // (the extends-merge in the resolver) pass the stored slice
                // to the allocator, which requires the original length.
                if (values.length !== 0) tsConfigJSON.paths.putVec(kept(key), values, boxU8sHash, boxU8sEqPartialEq);
              }
            } else {
              log.addRangeWarningFmt(source, source.rangeOfString(keyLoc), `Substitutions for pattern "${asUtf8(key)}" should be an array`);
            }
          }
        }
      }
    }
    return TSConfigJSON.new(tsConfigJSON);
  }

  static isValidTsconfigPathPattern(text: Bytes, log: Log, source: Pinned<Source>, loc: Loc): boolean {
    let foundAsterisk: boolean = false;
    for (const c of text) {
      if (c === ch("*")) {
        if (foundAsterisk) {
          const r = source.rangeOfString(loc);
          log.addRangeWarningFmt(source, r, `Invalid pattern "${asUtf8(text)}", must have at most one "*" character`);
          return false;
        }
        foundAsterisk = true;
      }
    }
    return true;
  }

  /**
   * `"React.createElement"` => `["React", "createElement"]`. `null` (after
   * a warning, unless `text` is empty) when `text` is not a dotted chain
   * of identifiers.
   */
  static parseMemberExpressionForJsx(log: Log, source: Pinned<Source>, loc: Loc, text: Bytes): Lasting<Bytes[]> | null {
    if (text.length === 0) return null;
    const iterator = split(text, letters("."));
    const all = pinned(new Vec<Bytes>());
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (!isNonEmptyField(next)) continue;
      all.push(next);
    }
    let parts = all.all();
    // Text made of dots only ("." or "..") has no parts; report the whole text.
    const left = parts;
    let invalid: Bytes | null;
    if (left.length === 0) {
      invalid = text;
    } else {
      let found: Bytes | null = null;
      for (;;) {
        const left = parts;
        if (left.length === 0) break;
        parts = subarray(left, 1);
        const text = left[0];
        if (!isIdentifier(text)) {
          found = text;
          break;
        }
      }
      invalid = found;
    }
    if (invalid !== null) {
      const warn = source.rangeOfString(loc);
      log.addRangeWarningFmt(source, warn, `Invalid JSX member expression: "${asUtf8(invalid)}"`);
      return null;
    }
    const iterator2 = split(text, letters("."));
    const vec = pinned(new Vec<Bytes>());
    for (let next = iterator2.iteratorNext(); next !== null; next = iterator2.iteratorNext()) {
      if (!isNonEmptyField(next)) continue;
      vec.push(kept(next));
    }
    return vec.all();
  }

  static isValidTsconfigPathNoBaseUrlPattern(text: Bytes, log: Log, source: Pinned<Source>, loc: Loc): boolean {
    let c: u8;
    let c2: u8;
    let c3: u8;
    switch (text.length) {
      case 0:
        return false;
      case 1:
        // Relative "." or ".."
        return text[0] === ch(".");
      case 2:
        // "..", ".\", "./"
        return text[0] === ch(".") && (text[1] === ch(".") || text[1] === ch("\\") || text[1] === ch("/"));
      default:
        c = text[0];
        c2 = text[1];
        c3 = text[2];
    }
    // Relative "./" or "../" or ".\\" or "..\\"
    if (c === ch(".") && (isSep(c2) || (c2 === ch(".") && isSep(c3)))) return true;
    // Absolute DOS "c:/" or "c:\\"
    if (c2 === ch(":") && isSep(c3)) {
      switch (c) {
        case ch("a"):
        case ch("b"):
        case ch("c"):
        case ch("d"):
        case ch("e"):
        case ch("f"):
        case ch("g"):
        case ch("h"):
        case ch("i"):
        case ch("j"):
        case ch("k"):
        case ch("l"):
        case ch("m"):
        case ch("n"):
        case ch("o"):
        case ch("p"):
        case ch("q"):
        case ch("r"):
        case ch("s"):
        case ch("t"):
        case ch("u"):
        case ch("v"):
        case ch("w"):
        case ch("x"):
        case ch("y"):
        case ch("z"):
        case ch("A"):
        case ch("B"):
        case ch("C"):
        case ch("D"):
        case ch("E"):
        case ch("F"):
        case ch("G"):
        case ch("H"):
        case ch("I"):
        case ch("J"):
        case ch("K"):
        case ch("L"):
        case ch("M"):
        case ch("N"):
        case ch("O"):
        case ch("P"):
        case ch("Q"):
        case ch("R"):
        case ch("S"):
        case ch("T"):
        case ch("U"):
        case ch("V"):
        case ch("W"):
        case ch("X"):
        case ch("Y"):
        case ch("Z"):
          return true;
      }
    }
    // Absolute unix "/"
    if (isSep(c)) return true;
    const r = source.rangeOfString(loc);
    log.addRangeWarningFmt(
      source,
      r,
      `Non-relative path "${asUtf8(text)}" is not allowed when "baseUrl" is not set (did you forget a leading "./"?)`,
    );
    return false;
  }
}

export class PathsWildcardMatch implements Value {
  constructor(
    readonly prefix: Bytes,
    readonly suffix: Bytes,
    readonly originalPaths: Lasting<Bytes[]>,
  ) {}
}

const TEMPLATE: Bytes = bytesOf("${configDir}");
