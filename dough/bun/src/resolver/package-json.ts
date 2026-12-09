"use on demand";
import { Buf, concat, stripPrefix, stripPrefixBytes, stripSuffixBytes, zeros } from "../../rust/buf.ts";
import { type Bytes, NOTHING, endsWithText, isSame, isText, kept, lower, startsWithText } from "../../rust/bytes.ts";
import { Ref, caught, unfailing, unreachable } from "../../rust/core.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { Vec, pinned, roomy, vecOf } from "../../rust/vec.ts";
import { ch, letters } from "dough";
import { PARSE_TABLE_6 } from "../ahead.ts";
import { type ArrayJSON, type EString, type JsonTape, type JsonValue, JsonValueKind, type ObjectJSON, jsonValueAsStr } from "../ast/e.ts";
import { type Data, DataKind, type Expr, dataEString } from "../ast/expr.ts";
import { LOC_EMPTY, type Log, Range, Source } from "../ast/index.ts";
import { storeRefAsPtr, storeRefGet2 } from "../ast/nodes.ts";
import { isSliceInBuffer } from "../bun-alloc/index.ts";
import { hexDigitValue } from "../bun-core/fmt.ts";
import { replace, replaceChar, replacementSize } from "../bun-core/index.ts";
import {
  contains,
  containsChar,
  endsWithAny,
  endsWithChar,
  globLengthCompare,
  hasPrefix,
  immutableEndsWith,
  immutableIndexOfChar,
  immutableStartsWith,
  indexOfAny,
  indexOfCharNeg,
  indexOfCharUsize,
  startsWithChar,
} from "../bun-core/string/immutable.ts";
import { type Fd, MAX_PATH_BYTES, PATH_BUFFER_ZEROED, type StackCheck, zStrLen } from "../bun-core/util.ts";
import { ArrayHashMap, AutoContext, StringArrayHashMap, StringHashMapUnownedKey } from "../collections/array-hash-map.ts";
import { sortSliceBy } from "../collections/index-sort.ts";
import {
  type AutoHashContext,
  HashMap,
  OfAutoHashContext13,
  autoHashContextCtxEql_StringHashMapUnownedKey,
  autoHashContextCtxHash_StringHashMapUnownedKey,
} from "../collections/zig-hash-map.ts";
import { vecExprFlagsDefault } from "../common/answers.ts";
import { SystemErrno } from "../errno/linux-errno.ts";
import { Prepared, hasExtglobPrefix } from "../glob/index.ts";
import {
  DEPENDENCY_GROUP_DEPENDENCIES,
  DEPENDENCY_GROUP_DEV,
  DEPENDENCY_GROUP_OPTIONAL,
  DEPENDENCY_GROUP_PEER,
  Dependency,
  type DependencyGroup,
  DependencyVersionTag,
  INVALID_PACKAGE_ID,
} from "../install-types/resolver-hooks.ts";
import { rangeOfIdentifier } from "../js-parser/lexer.ts";
import { type Cow, CowKind, cowDefault_739, cowDeref_U8s } from "../model/alloc/borrow.ts";
import { init, isSafeToRecurse } from "../model/core/util.ts";
import { dirWithTrailingSlash } from "../model/paths/fs.ts";
import { LocalKey } from "../model/std/thread/local.ts";
import { joinPosixT } from "../node-path/index.ts";
import { ModuleType, moduletypelistGet } from "../options-types/bundle-enums.ts";
import {
  type ParsedJson,
  type ValueLocation,
  ValueLocationKind,
  propertyValueLoc,
  valueLocOfProperty,
  valueLocationResolve,
} from "../parsers/json.ts";
import { NODE_MODULES_NEEDLE, extension, isPackagePath, withoutTrailingSep } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import { pathBufferPoolGet } from "../paths/path-buffer-pool.ts";
import { fromPortable, fromPortableRooted, fromPortableSpecifier } from "../paths/portable.ts";
import { detachLifetime } from "../ptr/index.ts";
import { ErrorKind, ThrownResolverErrorError, equalsError, errorName } from "./error.ts";
import { FileSystem, dirnameStoreAppendSlice, fsReadFileAndClose } from "./index.ts";
import type { Resolver } from "./resolver.ts";
import { type DebugLogs, IndentedESModule } from "./result.ts";
import { ArrayHashContext, type SemverStringString, SlicedString, builderStringHash, stringInit } from "../semver/index.ts";
import { convertedSpelling } from "../sys/index.ts";
import { ThrownDecodeError, percentEncodingDecodeInto } from "../url/index.ts";

const INVALID_PERCENT_CHARS: [Bytes, Bytes, Bytes, Bytes] = [letters("%2f"), letters("%2F"), letters("%5c"), letters("%5C")];

const FINALIZE_TABLE: Lasting<Bytes[]> = [
  INVALID_PERCENT_CHARS[0],
  INVALID_PERCENT_CHARS[1],
  INVALID_PERCENT_CHARS[2],
  INVALID_PERCENT_CHARS[3],
];

let MODULE_BUFS_HERE: PerThread<Pinned<LocalKey<Pinned<ModuleBufs> | null>> | null> = null;
function MODULE_BUFS(): Pinned<LocalKey<Pinned<ModuleBufs> | null>> {
  return (MODULE_BUFS_HERE ??= pinned(new LocalKey<Pinned<ModuleBufs> | null>(__RUST_STD_INTERNAL_INIT())));
}

const PARSE_TABLE_4: Lasting<DependencyGroup[]> = [DEPENDENCY_GROUP_DEPENDENCIES, DEPENDENCY_GROUP_DEV, DEPENDENCY_GROUP_OPTIONAL];

const PARSE_TABLE_5: Lasting<DependencyGroup[]> = [
  DEPENDENCY_GROUP_PEER,
  DEPENDENCY_GROUP_DEPENDENCIES,
  DEPENDENCY_GROUP_DEV,
  DEPENDENCY_GROUP_OPTIONAL,
];

function cloneEntryData(entryData: EntryData): EntryData {
  switch (entryData.kind) {
    case EntryDataKind.Invalid:
      return { kind: EntryDataKind.Invalid };
    case EntryDataKind.Null:
      return { kind: EntryDataKind.Null };
    case EntryDataKind.String:
      return { kind: EntryDataKind.String, value: kept(entryData.value) };
    case EntryDataKind.Array:
      return { kind: EntryDataKind.Array, value: entryData.value.map(x => x.clone()) };
    case EntryDataKind.Map:
      return { kind: EntryDataKind.Map, value: entryData.value.clone() };
  }
}

export class DependencyMap implements Value {
  constructor(
    readonly map: Inline<Pinned<ArrayHashMap<SemverStringString, Pinned<Dependency>>>>,
    public sourceBuf: Cow<Bytes, Pinned<Buf>>,
  ) {}

  static default(): DependencyMap {
    "use inline";
    return new DependencyMap(
      ArrayHashMap.default2<SemverStringString, Pinned<Dependency>, AutoContext, typeof AutoContext>(AutoContext),
      cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault),
    );
  }
}

function __RUST_STD_INTERNAL_INIT(): Pinned<ModuleBufs> | null {
  return null;
}

/** Returns `text` as a slice of `buf`. With `copied`, `buf` holds each string in visiting order. */
function sliceInSourceBuf(buf: Bytes, copied: boolean, cursor: Ref<usize>, text: Bytes): Bytes {
  "use inline";
  if (!copied) return text;
  const start = cursor.value;
  cursor.value += text.length;
  return buf.subarray(start, cursor.value);
}

export class PackageJSON implements Value {
  constructor(
    public name: Bytes,
    readonly source: Inline<Pinned<Source>>,
    public jsonTape: Pinned<JsonTape> | null,
    readonly mainFields: Inline<Pinned<StringArrayHashMap<Bytes>>>,
    public moduleType: ModuleType,
    public version: Bytes,
    public scripts: Pinned<StringArrayHashMap<Bytes>> | null,
    public config: Pinned<StringArrayHashMap<Bytes>> | null,
    public packageManagerPackageId: u32,
    readonly dependencies: Inline<Pinned<DependencyMap>>,
    /**
     * Used instead of `dependencies` for a package in node_modules, so that auto-install only
     * parses the row it looks up. Each range is where a group's rows are in `jsonTape`.
     */
    readonly installedDependencyRows: Inline<Lasting<[u32, u32][]>, 2>,
    public sideEffects: SideEffects,
    readonly browserMap: Inline<Pinned<StringArrayHashMap<Bytes>>>,
    public exports: ExportsMap | null,
    public imports: ExportsMap | null,
  ) {}

  /**
   * Returns true if auto-install can look up the version of an imported package in this
   * package.json.
   */
  listsDependencies(this: Pinned<PackageJSON>): boolean {
    return (
      this.dependencies.map.count() > 0 ||
      this.packageManagerPackageId !== INVALID_PACKAGE_ID ||
      this.installedDependencyRows.some(x => !(x[0] >= x[1]))
    );
  }

  static parseMacrosJson(macros: Expr, log: Log, jsonSource: Pinned<Source>): StringArrayHashMap<Pinned<StringArrayHashMap<Bytes>>> {
    const macroMap = pinned(StringArrayHashMap.default2<Pinned<StringArrayHashMap<Bytes>>>());
    if (!macros.isObject()) return macroMap.moved();
    macros.forEachProperty((key, keyLoc, value) => {
      if (!isPackagePath(key)) {
        log.addRangeWarningFmt(
          jsonSource,
          jsonSource.rangeOfString(keyLoc),
          `"${asUtf8(key)}" is not a package path. "macros" remaps package paths to macros. Skipping.`,
        );
        return;
      }
      if (!value.isObject()) {
        log.addWarningFmt(
          jsonSource,
          valueLocOfProperty(cowDeref_U8s(jsonSource.contents), keyLoc, value),
          `Invalid macro remapping in "${asUtf8(key)}": expected object where the keys are import names and the value is a string path to replace`,
        );
        return;
      }
      const remapCount = value.propertyCount();
      if (remapCount === 0) return;
      const map = pinned(StringArrayHashMap.default2<Bytes>());
      map.inner.reserve(remapCount);
      value.forEachProperty((importName, remapKeyLoc, remapValue) => {
        const data = remapValue.data;
        const valid = data.kind === DataKind.EString && storeRefAsPtr<Pinned<EString>>(data.value)!.data.length !== 0;
        if (!valid) {
          log.addWarningFmt(
            jsonSource,
            valueLocOfProperty(cowDeref_U8s(jsonSource.contents), remapKeyLoc, remapValue),
            `Invalid macro remapping for import "${asUtf8(importName)}": expected string to remap to. e.g. "graphql": "bun-macro-relay" `,
          );
          return;
        }
        const s = dataEString(remapValue.data);
        if (s === null) return;
        const remapValueStr = storeRefAsPtr<Pinned<EString>>(s)!.data;
        map.insert(importName, kept(remapValueStr));
      });
      if (map.inner.len() > 0) {
        macroMap.insert(key, map);
        return;
      }
    });
    return macroMap.moved();
  }

  static parse<INCLUDE_DEPENDENCIES extends Exact<IncludeDependencies>>(
    r: Resolver,
    inputPath: Bytes,
    dirnameFd: Fd,
    packageId: u32 | null,
    includeScripts_: IncludeScripts,
    includeDependencies: INCLUDE_DEPENDENCIES,
  ): Pinned<PackageJSON> | null {
    "use noinline";
    const includeScripts = includeScripts_ === IncludeScripts.IncludeScripts;
    const rFs = FileSystem.get();
    const rLog = r.getLog()!;
    const packageJsonPath_ = pinned(GenericPath.resolve([rFs.topLevelDir(), inputPath, letters("package.json")]));
    if (zStrLen(packageJsonPath_.asSlice()) > MAX_PATH_BYTES) {
      rLog.addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, `Cannot read file "${asUtf8(inputPath)}": ENAMETOOLONG`);
      // Invalid package.json in node_modules is noisy.
      // Let's just ignore it.
      // (allocator.free dropped — entry.contents owned by `entry`)
      return null;
    }
    const packageJsonPath = unfailing(() => dirnameStoreAppendSlice(true, packageJsonPath_.asSlice()), ThrownResolverErrorError);
    // DirInfo cache is reused globally
    // So we cannot free these
    // (allocator dropped — global mimalloc)
    const contents = caught((): Pinned<Buf> => fsReadFileAndClose(packageJsonPath, dirnameFd), ThrownResolverErrorError);
    if (contents instanceof ThrownResolverErrorError) {
      const err = contents.error;
      if (!equalsError(err, { kind: ErrorKind.Sys, value: SystemErrno.EISDIR })) {
        rLog.addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, `Cannot read file "${asUtf8(inputPath)}": ${errorName(err)}`);
      }
      return null;
    }
    const entryContents = contents.bytes();
    const debug = r.debugLogs;
    if (debug !== null) {
      debug.addNoteFmt(`The file "${asUtf8(packageJsonPath)}" exists`);
    }
    // `Source.path` is the lightweight `bun_paths::fs::Path<'static>` (no
    // `pretty`/`isNodeModule`); `keyPath` is only used for `text`, so init the
    // source directly from the interned path.
    //
    // `PackageJSON.source` is a `Source<'static>`, so `jsonSource`
    // re-borrows `entryContents` (lifetime-erased) instead of owning it.
    //
    const contentsStatic = detachLifetime(entryContents);
    const jsonSource = pinned(Source.initPathString(packageJsonPath, contentsStatic));
    const parsedJson = caught((): ParsedJson | null => r.caches.json.parsePackageJson(rLog, jsonSource), ThrownResolverErrorError);
    if (!(!(parsedJson instanceof ThrownResolverErrorError) && parsedJson !== null)) {
      if (!(parsedJson instanceof ThrownResolverErrorError) && parsedJson === null) return null;
      if (!(parsedJson instanceof ThrownResolverErrorError)) unreachable();
      return null;
    }
    const json = parsedJson.root;
    if (!json.isObject()) return null;
    const pair: [[u32, u32], [u32, u32]] = [
      [0, 0],
      [0, 0],
    ];
    const packageJson = pinned(
      new PackageJSON(
        /* name */ NOTHING,
        Source.default(),
        /* jsonTape */ null,
        /* mainFields */ StringArrayHashMap.default2(),
        ModuleType.Unknown,
        /* version */ NOTHING,
        /* scripts */ null,
        /* config */ null,
        /* packageManagerPackageId */ INVALID_PACKAGE_ID,
        /* dependencies */ DependencyMap.default(),
        /* installedDependencyRows */ [pair[0], pair[1]],
        { kind: SideEffectsKind.Unspecified },
        /* browserMap */ StringArrayHashMap.default2(),
        /* exports */ null,
        /* imports */ null,
      ),
    );
    // shadow as `&Source`; the owned value is reconstructed at the bottom
    // (Source isn't `Clone`).
    // Note: we tried rewriting this to be fewer loops over all the properties (asProperty loops over each)
    // The end result was: it's not faster! Sometimes, it's slower.
    // It's hard to say why.
    // Feels like a codegen issue.
    // or that looping over every property doesn't really matter because most package.jsons are < 20 properties
    const versionJson = json.asProperty(letters("version"));
    if (versionJson !== null) {
      const versionStr = versionJson.expr.asUtf8StringLiteral();
      if (versionStr !== null) {
        if (versionStr.length !== 0) packageJson.version = kept(versionStr);
      }
    }
    const nameJson = json.asProperty(letters("name"));
    if (nameJson !== null) {
      const nameStr = nameJson.expr.asUtf8StringLiteral();
      if (nameStr !== null) {
        if (nameStr.length !== 0) packageJson.name = kept(nameStr);
      }
    }
    const typeJson = json.asProperty(letters("type"));
    if (typeJson !== null) {
      const typeStr = typeJson.expr.asUtf8StringLiteral();
      if (typeStr !== null) {
        switch (moduletypelistGet(typeStr) ?? ModuleType.Unknown) {
          case ModuleType.Cjs:
            packageJson.moduleType = ModuleType.Cjs;
            break;
          case ModuleType.Esm:
            packageJson.moduleType = ModuleType.Esm;
            break;
          default:
            rLog.addRangeWarningFmt(
              jsonSource,
              jsonSource.rangeOfString(typeJson.loc),
              `"${asUtf8(typeStr)}" is not a valid value for "type" field (must be either "commonjs" or "module")`,
            );
            break;
        }
      } else {
        rLog.addWarning(jsonSource, typeJson.loc, letters('The value for "type" must be a string'));
      }
    }
    // Read the "main" fields
    for (const main of r.opts.mainFields) {
      const mainJson = json.asProperty(main);
      if (mainJson !== null) {
        const str = mainJson.expr.asUtf8StringLiteral();
        if (str !== null) {
          if (str.length !== 0) {
            const spelling = convertedSpelling(str, fromPortableRooted);
            const buf: Pinned<Buf> = spelling.kind === CowKind.Borrowed ? Buf.of(spelling.value) : spelling.value;
            packageJson.mainFields.put(main, buf.bytes());
          }
        }
      }
    }
    // Read the "browser" property
    // Since we cache parsed package.json in-memory, we have to read the "browser" field
    // including when `target` is not `browser` since the developer may later
    // run a build for the browser in the same process (like the DevServer).
    // We both want the ability to have the option of CJS vs. ESM and the
    // option of having node vs. browser. The way to do this is to use the
    // object literal form of the "browser" field like this:
    //
    //   "main": "dist/index.node.cjs.js",
    //   "module": "dist/index.node.esm.js",
    //   "browser": {
    //     "./dist/index.node.cjs.js": "./dist/index.browser.cjs.js",
    //     "./dist/index.node.esm.js": "./dist/index.browser.esm.js"
    //   },
    //
    const browserProp = json.asProperty(letters("browser"));
    if (browserProp !== null) {
      const data = browserProp.expr.data;
      if (data.kind === DataKind.EObjectJSON) {
        const obj = data.value;
        // The value is an object
        // Remap all files in the browser field
        for (const item of storeRefGet2<ObjectJSON>(obj).properties()) {
          // Normalize the path so we can compare against it without getting
          // confused by "./". There is no distinction between package paths and
          // relative paths for these values because some tools (i.e. Browserify)
          // don't make such a distinction.
          //
          // This leads to weird things like a mapping for "./foo" matching an
          // import of "foo", but that's actually not a bug. Or arguably it's a
          // bug in Browserify but we have to replicate this bug because packages
          // do this in the wild.
          const key = pinned(GenericPath.join([letters("."), cowDeref_U8s(withSlashes(item.key))]));
          const key2 = withoutTrailingSep(key.asSlice());
          const key3 = key2.length === 1 && key2[0] === ch(".") ? NOTHING : key2;
          const x = item.value;
          if (x.kind === JsonValueKind.String) {
            const str = x.value;
            // If this is a string, it's a replacement package
            const spelling = convertedSpelling(str, fromPortableSpecifier);
            const buf: Pinned<Buf> = spelling.kind === CowKind.Borrowed ? Buf.of(spelling.value) : spelling.value;
            packageJson.browserMap.put(key3, buf.bytes());
          } else if (x.kind === JsonValueKind.Boolean) {
            const boolean_ = x.value;
            if (!boolean_) packageJson.browserMap.put(key3, NOTHING);
          } else if (!contains(jsonSource.path.text, NODE_MODULES_NEEDLE)) {
            // Only print this warning if its not inside node_modules, since node_modules/ is not actionable.
            const valueLoc = propertyValueLoc(cowDeref_U8s(jsonSource.contents), item.keyLoc) ?? item.keyLoc;
            rLog.addWarning(jsonSource, valueLoc, letters('Each "browser" mapping must be a string or boolean'));
          }
        }
      }
    }
    const exportsProp = json.asProperty(letters("exports"));
    if (exportsProp !== null) {
      const exportsMap = ExportsMap.parse(jsonSource, rLog, exportsProp.expr);
      if (exportsMap !== null) packageJson.exports = exportsMap as ExportsMap | null;
    }
    const importsProp = json.asProperty(letters("imports"));
    if (importsProp !== null) {
      const importsMap = ExportsMap.parse(jsonSource, rLog, importsProp.expr);
      if (importsMap !== null) packageJson.imports = importsMap as ExportsMap | null;
    }
    const sideEffectsField = json.get(letters("sideEffects"));
    if (sideEffectsField !== null) {
      const boolean_ = sideEffectsField.asBool();
      if (boolean_ !== null) {
        if (!boolean_) packageJson.sideEffects = { kind: SideEffectsKind.False } as SideEffects;
      } else {
        const data = sideEffectsField.data;
        if (data.kind === DataKind.EArrayJSON) {
          const eArray = data.value;
          // Handle arrays, including empty arrays
          const items = storeRefGet2<ArrayJSON>(eArray).items();
          const map = pinned(
            HashMap.default2<StringHashMapUnownedKey, true, AutoHashContext, typeof OfAutoHashContext13>(OfAutoHashContext13),
          );
          const globList = pinned(new Vec<Prepared<Bytes>>());
          let hasGlobs: boolean = false;
          let hasExact: boolean = false;
          // First pass: check if we have glob patterns and exact patterns
          for (const item of items) {
            const name = jsonValueAsStr(item);
            if (name !== null) {
              if (
                containsChar(name, ch("*")) ||
                containsChar(name, ch("?")) ||
                containsChar(name, ch("[")) ||
                containsChar(name, ch("{")) ||
                hasExtglobPrefix(name)
              ) {
                hasGlobs = true;
              } else {
                hasExact = true;
              }
            }
          }
          const dir = dirWithTrailingSlash(jsonSource.path.getName());
          // If the array is empty, treat it as false (no side effects)
          if (!hasGlobs && !hasExact) {
            packageJson.sideEffects = { kind: SideEffectsKind.False } as SideEffects;
          } else if (hasGlobs && hasExact) {
            // Mixed patterns - use both exact and glob matching
            map.reserveTrue(items.length);
            globList.reserve(items.length);
            for (const item of items) {
              const name = jsonValueAsStr(item);
              if (name !== null) {
                // Skip CSS files as they're not relevant for tree-shaking
                if (isText(extension(name), ".css")) continue;
                const self = pinned(GenericPath.join([dir, cowDeref_U8s(withSlashes(name))]));
                const pattern = self.asSlice();
                if (
                  containsChar(name, ch("*")) ||
                  containsChar(name, ch("?")) ||
                  containsChar(name, ch("[")) ||
                  containsChar(name, ch("{")) ||
                  hasExtglobPrefix(name)
                ) {
                  const slashes = withSlashes(pattern);
                  const buf: Pinned<Buf> = slashes.kind === CowKind.Borrowed ? Buf.of(slashes.value) : slashes.value;
                  globList.push(Prepared.new(buf.bytes()));
                } else {
                  map.insertTrue(StringHashMapUnownedKey.init(pattern), true, autoHashContextCtxEql_StringHashMapUnownedKey);
                }
              }
            }
            packageJson.sideEffects = { kind: SideEffectsKind.Mixed, value: new MixedPatterns(map, globList) } as SideEffects;
          } else if (hasGlobs) {
            // Only glob patterns
            globList.reserve(items.length);
            for (const item of items) {
              const name = jsonValueAsStr(item);
              if (name !== null) {
                // Skip CSS files as they're not relevant for tree-shaking
                if (isText(extension(name), ".css")) continue;
                const self = pinned(GenericPath.join([dir, cowDeref_U8s(withSlashes(name))]));
                const pattern = self.asSlice();
                const slashes = withSlashes(pattern);
                const buf: Pinned<Buf> = slashes.kind === CowKind.Borrowed ? Buf.of(slashes.value) : slashes.value;
                globList.push(Prepared.new(buf.bytes()));
              }
            }
            packageJson.sideEffects = { kind: SideEffectsKind.Glob, value: globList } as SideEffects;
          } else {
            // Only exact matches
            map.reserveTrue(items.length);
            for (const item of items) {
              const name = jsonValueAsStr(item);
              if (name !== null) {
                const self = pinned(GenericPath.join([dir, cowDeref_U8s(withSlashes(name))]));
                map.insertTrue(StringHashMapUnownedKey.init(self.asSlice()), true, autoHashContextCtxEql_StringHashMapUnownedKey);
              }
            }
            packageJson.sideEffects = { kind: SideEffectsKind.Map, value: map } as SideEffects;
          }
        }
      }
    }
    if (includeDependencies === IncludeDependencies.Main || (includeDependencies as IncludeDependencies) === IncludeDependencies.Local) {
      block: {
        if (packageId !== null) {
          packageJson.packageManagerPackageId = packageId as u32;
          break block;
        }
        // // if there is a name & version, check if the lockfile has the package
        if (packageJson.name.length !== 0 && packageJson.version.length !== 0) {
          const pm = r.autoInstaller();
          if (pm !== null) {
            const tag = pm.inferDependencyTag(packageJson.version);
            if (tag === DependencyVersionTag.Npm) {
              const sliced = SlicedString.init(packageJson.version, packageJson.version);
              const dependencyVersion = pm.parseDependencyWithTag(
                stringInit(packageJson.name, packageJson.name),
                builderStringHash(packageJson.name),
                packageJson.version,
                DependencyVersionTag.Npm,
                sliced,
                rLog,
              );
              if (dependencyVersion !== null) {
                if (dependencyVersion.isExactNpm()) {
                  const resolved = pm.lockfileResolve(packageJson.name, dependencyVersion, packageJson.version);
                  if (resolved !== null) {
                    packageJson.packageManagerPackageId = resolved as u32;
                    if (resolved > 0) break block;
                  }
                }
              }
            }
          }
        }
        // If a name is in several groups, the last group wins, as it does in `bun install`.
        let dependencyGroups: Lasting<DependencyGroup[]>;
        if ((includeDependencies as IncludeDependencies) === IncludeDependencies.Main) {
          dependencyGroups = PARSE_TABLE_4;
        } else if (!contains(packageJsonPath, NODE_MODULES_NEEDLE)) {
          // One of the project's own package.json files. A package.json in the cache
          // has a `packageId`, which is handled above.
          dependencyGroups = PARSE_TABLE_5;
        } else {
          // This runs for every package loaded from node_modules, so it only records
          // where the rows are and parses nothing.
          for (let i = 0; i < 2; i++) {
            const group = PARSE_TABLE_6[i];
            const groupJson = json.get(group.prop);
            if (groupJson !== null) {
              const data = groupJson.data;
              if (data.kind === DataKind.EObjectJSON) {
                const groupObj = data.value;
                const next = storeRefGet2(groupObj).rows();
                packageJson.installedDependencyRows[i] = next;
              }
            }
          }
          break block;
        }
        let totalDependencyCount: usize = 0;
        for (const group of dependencyGroups) {
          const groupJson = json.get(group.prop);
          if (groupJson !== null) {
            const more = groupJson.propertyCount();
            totalDependencyCount += more;
          }
        }
        if (totalDependencyCount > 0) {
          packageJson.dependencies.map.become(
            ArrayHashMap.default2<SemverStringString, Pinned<Dependency>, AutoContext, typeof AutoContext>(AutoContext),
          );
          // source_buf borrows json_source.contents (lifetime-erased;
          // owned by `package_json.sourceContents` on the success path).
          packageJson.dependencies.sourceBuf = { kind: CowKind.Borrowed, value: contentsStatic } as Cow<Bytes, Pinned<Buf>>;
          let copied: boolean = false;
          const visit = (text: Bytes): void => {
            copied ||= !isSliceInBuffer(text, contentsStatic);
          };
          for (const group of dependencyGroups) {
            // A JSON escape is decoded outside the file's text, where offsets can't point.
            const groupJson = json.get(group.prop);
            if (groupJson === null) continue;
            const data = groupJson.data;
            if (data.kind === DataKind.EObjectJSON) {
              const groupObj = data.value;
              for (const item of storeRefGet2<ObjectJSON>(groupObj).properties()) {
                visit(item.key);
                const version = jsonValueAsStr(item.value);
                if (version !== null) visit(version);
              }
            }
          }
          if (copied) {
            const owned = pinned(new Buf());
            const visit = (text: Bytes): void => {
              owned.add(text);
            };
            for (const group of dependencyGroups) {
              const groupJson = json.get(group.prop);
              if (groupJson === null) continue;
              const data = groupJson.data as Data;
              if (data.kind === DataKind.EObjectJSON) {
                const groupObj = data.value;
                for (const item of storeRefGet2<ObjectJSON>(groupObj).properties()) {
                  visit(item.key);
                  const version = jsonValueAsStr(item.value);
                  if (version !== null) visit(version);
                }
              }
            }
            packageJson.dependencies.sourceBuf = { kind: CowKind.Owned, value: owned } as Cow<Bytes, Pinned<Buf>>;
          }
          const sourceBuf = cowDeref_U8s(packageJson.dependencies.sourceBuf);
          let cursor: usize = 0;
          // ArrayHashMap has no `*_context` variant yet — the
          // generic `putAssumeCapacity` path is sufficient because keys are
          // `SemverString` (offset+len into `sourceBuf`, hashed by content).
          packageJson.dependencies.map.ensureTotalCapacity(totalDependencyCount);
          for (const group of dependencyGroups) {
            const groupJson = json.get(group.prop);
            if (groupJson !== null) {
              const data = groupJson.data as Data;
              if (data.kind === DataKind.EObjectJSON) {
                const groupObj = data.value;
                for (const item of storeRefGet2<ObjectJSON>(groupObj).properties()) {
                  const ref = new Ref<usize>(cursor);
                  const nameStr = sliceInSourceBuf(sourceBuf, copied, ref, item.key);
                  cursor = ref.value;
                  const nameHash = builderStringHash(nameStr);
                  const name = stringInit(sourceBuf, nameStr);
                  const versionStr = jsonValueAsStr(item.value);
                  if (versionStr === null) continue;
                  const ref2 = new Ref<usize>(cursor);
                  const versionStr2 = sliceInSourceBuf(sourceBuf, copied, ref2, versionStr);
                  cursor = ref2.value;
                  const slicedStr = SlicedString.init(sourceBuf, versionStr2);
                  const dependencyVersion = r.parseDependency(
                    name,
                    nameHash,
                    versionStr2,
                    slicedStr,
                    rLog,
                    !contains(packageJsonPath, NODE_MODULES_NEEDLE),
                  );
                  if (dependencyVersion !== null) {
                    const dependency = pinned(new Dependency(nameHash, name, dependencyVersion, group.behavior));
                    const ctx: ArrayHashContext = new ArrayHashContext(sourceBuf, sourceBuf);
                    packageJson.dependencies.map.putAssumeCapacityContext(
                      dependency.name,
                      dependency,
                      k => ctx.hash(k),
                      (a, b, i) => ctx.eql(a, b, i),
                    );
                  }
                }
              }
            }
          }
        }
      }
    }
    // used by `bun run`
    if (includeScripts) {
      const propertyStringMap = (name: Bytes): Pinned<StringArrayHashMap<Bytes>> | null => {
        // Local: build a `StringArrayHashMap<&'static [u8]>` for the named
        // top-level object property.
        const prop = json.asProperty(name);
        if (prop === null) return null;
        const data = prop.expr.data;
        if (data.kind !== DataKind.EObjectJSON) return null;
        const obj = data.value;
        const obj2 = storeRefGet2(obj);
        const map = pinned(StringArrayHashMap.default2<Bytes>());
        map.inner.ensureTotalCapacity(obj2.properties().length);
        for (const item of obj2.properties()) {
          const key = item.key;
          const value = jsonValueAsStr(item.value);
          if (value === null) continue;
          // Drop entries where the key OR the value is empty.
          // An empty-valued script (`{"scripts":{"build":""}}`)
          // must NOT become a real (empty) script — report
          // "Script not found".
          // (npm actually runs empty scripts and exits 0; we
          // intentionally diverge here to match released Bun.)
          if (key.length === 0 || value.length === 0) continue;
          map.putAssumeCapacity(key, detachLifetime(value));
        }
        // Return None when the FILTERED map is empty, not just when
        // the raw object had no properties.
        if (map.inner.isEmpty()) return null;
        return map;
      };
      const scripts = propertyStringMap(letters("scripts"));
      if (scripts !== null) packageJson.scripts = scripts as Pinned<StringArrayHashMap<Bytes>> | null;
      const config = propertyStringMap(letters("config"));
      if (config !== null) packageJson.config = config as Pinned<StringArrayHashMap<Bytes>> | null;
    }
    const x = pinned(jsonSource.path.copy());
    const cow: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Borrowed, value: contentsStatic };
    const identifierName = jsonSource.identifierName;
    const identifierNameCow: Cow<Bytes, Pinned<Buf>> = identifierName.kind === CowKind.Borrowed
      ? { kind: CowKind.Borrowed, value: identifierName.value }
      : { kind: CowKind.Owned, value: pinned(Buf.of(identifierName.value.bytes())) };
    packageJson.source.become(new Source(/* path */ x.moved(), /* contents */ cow, identifierNameCow, jsonSource.index));
    // See SAFETY note on `contentsStatic` above — move ownership of the
    // backing buffer into the returned struct (replaces the prior
    // `mem::forget`, forbidden per docs/PORTING.md §Forbidden patterns).
    packageJson.jsonTape = parsedJson.tape;
    return packageJson;
  }
}

export const enum IncludeScripts {
  IgnoreScripts,
  IncludeScripts,
}

export const enum IncludeDependencies {
  Main,
  Local,
  None,
}

/** If a name is in several groups, the last group wins, as it does in `bun install`. */
export const INSTALLED_DEPENDENCY_GROUPS: [DependencyGroup, DependencyGroup] = [DEPENDENCY_GROUP_DEPENDENCIES, DEPENDENCY_GROUP_OPTIONAL];

export const enum SideEffectsKind {
  /**
   * either `package.json` is missing "sideEffects", it is true, or some
   * other unsupported value. Treat all files as side effects
   */
  Unspecified,
  /** "sideEffects": false */
  False,
  /** "sideEffects": ["file.js", "other.js"] */
  Map,
  /** "sideEffects": ["side_effects/*.js"]. Patterns and paths have `/` for `\`, which a glob reads as an escape. */
  Glob,
  /** "sideEffects": ["file.js", "side_effects/*.js"] - mixed patterns */
  Mixed,
}
export type SideEffects =
  | { readonly kind: SideEffectsKind.Unspecified }
  | { readonly kind: SideEffectsKind.False }
  | {
      readonly kind: SideEffectsKind.Map;
      readonly value: Pinned<HashMap<StringHashMapUnownedKey, true, AutoHashContext, typeof OfAutoHashContext13>>;
    }
  | { readonly kind: SideEffectsKind.Glob; readonly value: Pinned<Vec<Prepared<Bytes>>> }
  | { readonly kind: SideEffectsKind.Mixed; readonly value: MixedPatterns };

class MixedPatterns implements Value {
  constructor(
    readonly exact: Pinned<HashMap<StringHashMapUnownedKey, true, AutoHashContext, typeof OfAutoHashContext13>>,
    readonly globs: Pinned<Vec<Prepared<Bytes>>>,
  ) {}
}

/** For text where `\` is no name on any platform, even behind a leading `/`: "sideEffects", globs and URLs. */
function withSlashes(text: Bytes): Cow<Bytes, Pinned<Buf>> {
  return replaceChar(text, ch("\\"), ch("/"));
}

export function sideEffectsHasSideEffects(self: SideEffects, path: Bytes): boolean {
  switch (self.kind) {
    case SideEffectsKind.Unspecified:
      return true;
    case SideEffectsKind.False:
      return false;
    case SideEffectsKind.Map: {
      const map = self.value;
      return map.containsKey(StringHashMapUnownedKey.init(path), autoHashContextCtxHash_StringHashMapUnownedKey);
    }
    case SideEffectsKind.Glob: {
      const globList = self.value;
      // Then check glob patterns with normalized path
      const normalizedPath = withSlashes(path);
      for (const pattern of globList.all()) if (pattern.match(cowDeref_U8s(normalizedPath)).matches) return true;
      return false;
    }
    case SideEffectsKind.Mixed: {
      const mixed = self.value;
      // First check exact matches
      if (mixed.exact.containsKey(StringHashMapUnownedKey.init(path), autoHashContextCtxHash_StringHashMapUnownedKey)) return true;
      const normalizedPath = withSlashes(path);
      for (const pattern of mixed.globs.all()) if (pattern.match(cowDeref_U8s(normalizedPath)).matches) return true;
      return false;
    }
  }
}

export class ExportsMap implements Value {
  constructor(readonly root: Entry) {}

  namesCondition(condition: Bytes): boolean {
    return this.root.namesCondition(condition);
  }

  /** The keys that name one subpath each, without their dot: `/feature` for `"./feature"`. Neither `"."` nor a pattern. */
  writtenSubpaths(): Vec<Bytes> {
    const data = this.root.data;
    if (data.kind !== EntryDataKind.Map) return new Vec<Bytes>();
    const map = data.value;
    const all = map.list.all();
    const vec = pinned(new Vec<Bytes>());
    for (const item of all) {
      const key = item.key;
      if (!(startsWithText(key, "./") && key.length > 2 && !containsChar(key, ch("*")) && !endsWithText(key, "/"))) continue;
      vec.push(item.key.subarray(1));
    }
    return vec.moved();
  }

  /** The subpaths, without their dot, that a key with a `*` may give the file at `pathInPackage` (`/lib/a.js`): for each text that the key can lead to, whatever its conditions, what the `*` has to stand for. */
  subpathsByPattern(pathInPackage: Bytes): Vec<Pinned<Buf>> {
    const data = this.root.data;
    if (data.kind !== EntryDataKind.Map) return new Vec<Pinned<Buf>>();
    const map = data.value;
    const subpaths = pinned(new Vec<Pinned<Buf>>());
    for (const entry of map.list.all()) {
      const parts = splitAtStar(entry.key);
      if (parts === null) continue;
      const [keyStart, keyEnd] = parts;
      const keyStart2 = stripPrefix(keyStart, ".");
      if (keyStart2 === null) continue;
      entry.value.forEachText(target => {
        const parts = splitAtStar(target);
        let bytes: Bytes | null;
        if (parts !== null) {
          const f = ([start, end]: [Bytes, Bytes]): Bytes | null => {
            const rest = stripPrefix(start, ".");
            if (rest === null) return null;
            const prefixBytes = stripPrefixBytes(pathInPackage, rest);
            if (prefixBytes === null) return null;
            return stripSuffixBytes(prefixBytes, end);
          };
          bytes = f(parts);
        } else {
          bytes = null;
        }
        if (bytes !== null && bytes.length !== 0) {
          subpaths.push(concat(keyStart2, bytes, keyEnd));
          return;
        }
      });
    }
    return subpaths.moved();
  }

  static parse(source: Pinned<Source>, log: Log, json: Expr): ExportsMap | null {
    "use inline";
    const visitor = pinned(new Visitor(source, log, init()));
    const root = visitor.visit(json);
    if (root.data.kind === EntryDataKind.Null) return null;
    return new ExportsMap(root);
  }
}

class Visitor implements Value {
  constructor(
    public source: Pinned<Source>,
    readonly log: Log,
    readonly stackCheck: StackCheck,
  ) {}

  visit(this: Pinned<Visitor>, expr: Expr): Entry {
    const vloc: Gc<Ref<ValueLocation>> = new Ref<ValueLocation>({ kind: ValueLocationKind.Property, value: expr.loc });
    const data = expr.data;
    switch (data.kind) {
      case DataKind.ENull:
        return new Entry({ kind: EntryDataKind.Null });
      case DataKind.EString: {
        const str = data.value;
        return new Entry({ kind: EntryDataKind.String, value: kept(storeRefAsPtr<Pinned<EString>>(str)!.data) });
      }
      case DataKind.EObjectJSON: {
        const eObj = data.value;
        return this.visitObject(storeRefGet2(eObj));
      }
      case DataKind.EArrayJSON: {
        const eArray = data.value;
        return this.visitArray(storeRefGet2(eArray), vloc);
      }
      default:
        return this.invalidRoot(data, vloc.value);
    }
  }

  visitValue(this: Pinned<Visitor>, value: JsonValue, vloc: ValueLocation): Entry {
    const vloc2: Gc<Ref<ValueLocation>> = new Ref<ValueLocation>(vloc);
    if (!isSafeToRecurse(this.stackCheck)) {
      const loc = valueLocationResolve(vloc2, cowDeref_U8s(this.source.contents));
      return this.tooDeep(new Range(loc, 1));
    }
    switch (value.kind) {
      case JsonValueKind.Null:
        return new Entry({ kind: EntryDataKind.Null });
      case JsonValueKind.String: {
        const str = value.value;
        return new Entry({ kind: EntryDataKind.String, value: kept(str) });
      }
      case JsonValueKind.Object: {
        const eObj = value.value;
        return this.visitObject(storeRefGet2(eObj));
      }
      case JsonValueKind.Array: {
        const eArray = value.value;
        return this.visitArray(storeRefGet2(eArray), vloc2);
      }
      case JsonValueKind.Boolean: {
        const loc = valueLocationResolve(vloc2, cowDeref_U8s(this.source.contents));
        return this.invalid(rangeOfIdentifier(this.source, loc));
      }
      case JsonValueKind.Number: {
        const loc = valueLocationResolve(vloc2, cowDeref_U8s(this.source.contents));
        return this.invalid(new Range(loc, 1));
      }
    }
  }

  visitObject(this: Pinned<Visitor>, eObj: ObjectJSON): Entry {
    const rows = eObj.properties();
    const mapData = pinned(roomy<MapEntry>(rows.length));
    const expansionKeys = pinned(roomy<MapEntry>(rows.length));
    let isConditionalSugar: boolean = false;
    for (let i = 0; i < rows.length; i++) {
      const prop = rows[i];
      const key = kept(prop.key);
      const keyRange = this.source.rangeOfString(prop.keyLoc);
      // If exports is an Object with both a key starting with "." and a key
      // not starting with ".", throw an Invalid Package Configuration error.
      const curIsConditionalSugar = !startsWithChar(key, ch("."));
      if (i === 0) {
        isConditionalSugar = curIsConditionalSugar;
      } else if (isConditionalSugar !== curIsConditionalSugar) {
        const prev = mapData.room[i - 1];
        this.log.addRangeWarningFmtWithNote(
          this.source,
          keyRange,
          'This object cannot contain keys that both start with "." and don\'t start with "."',
          `The previous key "${asUtf8(prev.key)}" is incompatible with the current key "${asUtf8(key)}"`,
          prev.keyRange,
        );
        return new Entry({ kind: EntryDataKind.Invalid });
      }
      const value = this.visitValue(prop.value, { kind: ValueLocationKind.Property, value: prop.keyLoc });
      // safe to use "/" on windows. exports in package.json does not use "\\"
      if (immutableEndsWith(key, letters("/")) || containsChar(key, ch("*")))
        expansionKeys.push(new MapEntry(kept(key), keyRange, value.clone()));
      mapData.push(new MapEntry(key, keyRange, value));
    }
    // this leaks a lil, but it's fine.
    // Let expansionKeys be the list of keys of matchObj either ending in "/"
    // or containing only a single "*", sorted by the sorting function
    // PATTERN_KEY_COMPARE which orders in descending order of specificity.
    sortSliceBy(expansionKeys.all(), (a, b) => globLengthCompare(a.key, b.key));
    return new Entry({ kind: EntryDataKind.Map, value: new EntryDataMap(expansionKeys.all(), mapData) });
  }

  visitArray(this: Pinned<Visitor>, eArray: ArrayJSON, vloc: Gc<Ref<ValueLocation>>): Entry {
    const items = eArray.items();
    const array = pinned(roomy<Entry>(items.length));
    for (let index = 0; index < items.length; index++) {
      array.push(this.visitValue(items[index], { kind: ValueLocationKind.ArrayItem, first: vloc, second: index }));
    }
    return new Entry({ kind: EntryDataKind.Array, value: array.all() });
  }

  invalidRoot(this: Pinned<Visitor>, data: Data, vloc: ValueLocation): Entry {
    "use cold";
    const vloc2: Gc<Ref<ValueLocation>> = new Ref<ValueLocation>(vloc);
    let firstToken: Range;
    if (data.kind === DataKind.EBoolean) {
      firstToken = rangeOfIdentifier(this.source, valueLocationResolve(vloc2, cowDeref_U8s(this.source.contents)));
    } else if (data.kind === DataKind.ENumber) {
      // TODO: range of number
      firstToken = new Range(valueLocationResolve(vloc2, cowDeref_U8s(this.source.contents)), 1);
    } else {
      const loc = valueLocationResolve(vloc2, cowDeref_U8s(this.source.contents));
      firstToken = new Range(loc, 0);
    }
    return this.invalid(firstToken);
  }

  invalid(this: Pinned<Visitor>, firstToken: Range): Entry {
    "use cold";
    this.log.addRangeWarning(this.source, firstToken, letters("This value must be a string, an object, an array, or null"));
    return new Entry({ kind: EntryDataKind.Invalid });
  }

  tooDeep(this: Pinned<Visitor>, firstToken: Range): Entry {
    "use cold";
    this.log.addRangeWarning(this.source, firstToken, letters("This value is nested too deeply"));
    return new Entry({ kind: EntryDataKind.Invalid });
  }
}

class Entry implements Value {
  constructor(readonly data: EntryData) {}

  clone(): Entry {
    return new Entry(cloneEntryData(this.data));
  }

  namesCondition(condition: Bytes): boolean {
    const data = this.data;
    switch (data.kind) {
      case EntryDataKind.Invalid:
      case EntryDataKind.Null:
      case EntryDataKind.String:
        return false;
      case EntryDataKind.Array:
        return data.value.some(x => x.namesCondition(condition));
      case EntryDataKind.Map: {
        const map = data.value;
        return map.list.all().some(x => isSame(x.key, condition) || x.value.namesCondition(condition));
      }
    }
  }

  forEachText(each: (a: Bytes) => void): void {
    const data = this.data;
    switch (data.kind) {
      case EntryDataKind.Invalid:
      case EntryDataKind.Null:
        return;
      case EntryDataKind.String: {
        const text = data.value;
        each(text);
        return;
      }
      case EntryDataKind.Array: {
        const entries = data.value;
        for (const entry of entries) entry.forEachText(each);
        return;
      }
      case EntryDataKind.Map: {
        const map = data.value;
        for (const item of map.list.all()) item.value.forEachText(each);
        return;
      }
    }
  }

  keysStartWithDot(): boolean {
    const data = this.data;
    if (data.kind === EntryDataKind.Map) {
      const m = data.value;
      if (m.list.length !== 0 && startsWithChar(m.list.room[0].key, ch("."))) return true;
    }
    return false;
  }

  valueForKey(key_: Bytes): Entry | null {
    const data = this.data;
    if (data.kind === EntryDataKind.Map) {
      for (const entry of data.value.list.all()) if (isSame(entry.key, key_)) return entry.value;
      return null;
    }
    return null;
  }
}

const enum EntryDataKind {
  Invalid,
  Null,
  String,
  Array,
  Map,
}
type EntryData =
  | { readonly kind: EntryDataKind.Invalid }
  | { readonly kind: EntryDataKind.Null }
  | { readonly kind: EntryDataKind.String; readonly value: Bytes }
  | { readonly kind: EntryDataKind.Array; readonly value: Lasting<Entry[]> }
  | { readonly kind: EntryDataKind.Map; readonly value: EntryDataMap };

class EntryDataMap implements Value {
  constructor(
    readonly expansionKeys: Lasting<MapEntry[]>,
    readonly list: Pinned<Vec<MapEntry>>,
  ) {}

  clone(): EntryDataMap {
    return new EntryDataMap(
      this.expansionKeys.map(x => x.clone()),
      vecOf(this.list.all().map(x => x.clone())),
    );
  }
}

class MapEntry implements Value {
  constructor(
    readonly key: Bytes,
    readonly keyRange: Range,
    readonly value: Entry,
  ) {}

  clone(): MapEntry {
    return new MapEntry(kept(this.key), this.keyRange, this.value.clone());
  }
}

export function splitAtStar(text: Bytes): [Bytes, Bytes] | null {
  "use inline";
  const star = indexOfCharUsize(text, ch("*"));
  if (star === null) return null;
  return [text.subarray(0, star), text.subarray(star + 1)];
}

export class ESModule implements Value {
  constructor(
    public debugLogs: Pinned<DebugLogs> | null,
    readonly conditions: Pinned<StringArrayHashMap<true>>,
    /** `resolveTarget` uses bigger stack frames than the JSON parser, so it can overflow on a target that parsed. */
    readonly stackCheck: StackCheck,
  ) {}

  hasDebugLogsDebugLogs(this: Pinned<ESModule>): Pinned<DebugLogs> | null {
    return this.debugLogs;
  }

  resolve(this: Pinned<ESModule>, packageUrl: Bytes, subpath: Bytes, exports: Entry): Resolution {
    "use inline";
    const r = pinned(this.resolveExports(packageUrl, subpath, exports));
    return ESModule.finalize(r);
  }

  resolveImports(this: Pinned<ESModule>, specifier: Bytes, imports: Entry): Resolution {
    if (imports.data.kind !== EntryDataKind.Map) return new Resolution(Status.InvalidPackageConfiguration, NOTHING);
    const result = pinned(this.resolveImportsExports(specifier, imports, true, letters("/")));
    const status = result.status;
    if (status === Status.Undefined || status === Status.Null) return new Resolution(Status.PackageImportNotDefined, NOTHING);
    return ESModule.finalize(result);
  }

  static finalize(result_: Pinned<Resolution>): Resolution {
    if (
      result_.status !== Status.Exact &&
      (result_.status as Status) !== Status.ExactEndsWithStar &&
      (result_.status as Status) !== Status.Inexact
    )
      return result_.moved();
    // Fast path: without a '%' there is no percent-encoding, so INVALID_PERCENT_CHARS
    // cannot match, decode_into is the identity, and result.path is already the owned
    // decoded buffer. Only the directory check remains.
    if (!containsChar(result_.path, ch("%"))) {
      if (endsWithAny(result_.path, letters("/\\"))) result_.status = Status.UnsupportedDirectoryImport as Status;
      return result_.moved();
    }
    // If resolved contains any percent encodings of "/" or "\" ("%2f" and "%5C"
    // respectively), then throw an Invalid Module Specifier error.
    // This must be checked on the still-encoded path, before percent-decoding.
    if (FINALIZE_TABLE.some(x => contains(result_.path, x))) return new Resolution(Status.InvalidModuleSpecifier, result_.path);
    const resolvedPathBufPercent = moduleBufs()!.resolvedPathBufPercent;
    const n = caught(() => percentEncodingDecodeInto(resolvedPathBufPercent, result_.path), ThrownDecodeError);
    if (n instanceof ThrownDecodeError) return new Resolution(Status.InvalidModuleSpecifier, result_.path);
    const len: u32 = n;
    const resolvedPath: Bytes = resolvedPathBufPercent.subarray(0, len);
    // If resolved is a directory, throw an Unsupported Directory Import error.
    if (endsWithAny(resolvedPath, letters("/\\"))) return new Resolution(Status.UnsupportedDirectoryImport, result_.path);
    // Copy out — see `Resolution.path` note.
    result_.path = kept(resolvedPath);
    return result_.moved();
  }

  resolveExports(this: Pinned<ESModule>, packageUrl: Bytes, subpath: Bytes, exports: Entry): Resolution {
    if (exports.data.kind === EntryDataKind.Invalid) {
      const logs = this.debugLogs;
      if (logs !== null) logs.addNote(Buf.ofText("Invalid package configuration"));
      return new Resolution(Status.InvalidPackageConfiguration, NOTHING);
    }
    if (isText(subpath, ".")) {
      const data = exports.data as EntryData;
      let mainExport: Entry | null;
      switch (data.kind) {
        case EntryDataKind.String:
        case EntryDataKind.Array:
          mainExport = exports;
          break;
        case EntryDataKind.Map:
          if (!exports.keysStartWithDot()) {
            mainExport = exports;
            break;
          }
          mainExport = exports.valueForKey(letters("."));
          break;
        default:
          mainExport = null;
      }
      if (mainExport !== null) {
        if (mainExport.data.kind !== EntryDataKind.Null) {
          const result = pinned(this.resolveTarget(packageUrl, mainExport, NOTHING, false, false));
          if (result.status !== Status.Null && (result.status as Status) !== Status.Undefined) return result.moved();
        }
      }
    } else {
      if ((exports.data as EntryData).kind === EntryDataKind.Map && exports.keysStartWithDot()) {
        const result = pinned(this.resolveImportsExports(subpath, exports, false, packageUrl));
        if (result.status !== Status.Null && result.status !== Status.Undefined) return result.moved();
        if (result.status === Status.Null) return new Resolution(Status.PackagePathDisabled, NOTHING);
      }
    }
    const logs = this.debugLogs;
    if (logs !== null) {
      logs.addNoteFmt(`The path "${asUtf8(subpath)}" was not exported`);
    }
    return new Resolution(Status.PackagePathNotExported, NOTHING);
  }

  resolveImportsExports(this: Pinned<ESModule>, matchKey: Bytes, matchObj: Entry, isImports: boolean, packageUrl: Bytes): Resolution {
    const logs = this.debugLogs;
    if (logs !== null) {
      logs.addNoteFmt(`Checking object path map for "${asUtf8(matchKey)}"`);
    }
    // If matchKey is a key of matchObj and does not end in "/" or contain "*", then
    if (!endsWithChar(matchKey, ch("/")) && !containsChar(matchKey, ch("*"))) {
      const target = matchObj.valueForKey(matchKey);
      if (target !== null) {
        const log = this.debugLogs;
        if (log !== null) {
          log.addNoteFmt(`Found "${asUtf8(matchKey)}"`);
        }
        return this.resolveTarget(packageUrl, target, NOTHING, isImports, false);
      }
    }
    const data = matchObj.data;
    if (data.kind === EntryDataKind.Map) {
      const map = data.value;
      const expansionKeys = map.expansionKeys;
      for (const expansion of expansionKeys) {
        // If expansionKey contains "*", set patternBase to the substring of
        // expansionKey up to but excluding the first "*" character
        const star = immutableIndexOfChar(expansion.key, ch("*"));
        if (star !== null) {
          const patternBase = expansion.key.subarray(0, star);
          // If patternBase is not null and matchKey starts with but is not equal
          // to patternBase, then
          if (immutableStartsWith(matchKey, patternBase)) {
            // Let patternTrailer be the substring of expansionKey from the index
            // after the first "*" character.
            const patternTrailer = expansion.key.subarray(star + 1);
            // If patternTrailer has zero length, or if matchKey ends with
            // patternTrailer and the length of matchKey is greater than or
            // equal to the length of expansionKey, then
            if (patternTrailer.length === 0 || (immutableEndsWith(matchKey, patternTrailer) && matchKey.length >= expansion.key.length)) {
              const target = expansion.value;
              const subpath = matchKey.subarray(patternBase.length, matchKey.length - patternTrailer.length);
              const log = this.debugLogs;
              if (log !== null) {
                log.addNoteFmt(`The key "${asUtf8(expansion.key)}" matched with "${asUtf8(subpath)}" left over`);
              }
              return this.resolveTarget(packageUrl, target, subpath, isImports, true);
            }
          }
        } else if (immutableStartsWith(matchKey, expansion.key)) {
          // Otherwise if patternBase is null and matchKey starts with
          // expansionKey, then
          const target = expansion.value;
          const subpath = matchKey.subarray(expansion.key.length);
          const log = this.debugLogs;
          if (log !== null) {
            log.addNoteFmt(`The key "${asUtf8(expansion.key)}" matched with "${asUtf8(subpath)}" left over`);
          }
          const result = pinned(this.resolveTarget(packageUrl, target, subpath, isImports, false));
          // Return the object { resolved, exact: false }.
          if (result.status === Status.Exact || (result.status as Status) === Status.ExactEndsWithStar) result.status = Status.Inexact;
          return result.moved();
        }
        const log = this.debugLogs;
        if (log !== null) {
          log.addNoteFmt(`The key "${asUtf8(expansion.key)}" did not match`);
        }
      }
    }
    const log = this.debugLogs;
    if (log !== null) {
      log.addNoteFmt(`No keys matched "${asUtf8(matchKey)}"`);
    }
    return new Resolution(Status.Null, NOTHING);
  }

  resolveTarget<PATTERN extends Exact<boolean>>(
    this: Pinned<ESModule>,
    packageUrl: Bytes,
    target: Entry,
    subpath: Bytes,
    internal: boolean,
    pattern: PATTERN,
  ): Resolution {
    if (!isSafeToRecurse(this.stackCheck)) {
      const logs = this.debugLogs;
      if (logs !== null) logs.addNote(Buf.ofText("The package target is nested too deeply"));
      return new Resolution(Status.InvalidPackageConfiguration, NOTHING);
    }
    const data = target.data;
    switch (data.kind) {
      case EntryDataKind.String: {
        const str = data.value;
        const mb = moduleBufs();
        const resolveTargetBuf = mb!.resolveTargetBuf;
        const log = this.debugLogs;
        if (log !== null) {
          log.addNoteFmt(`Checking path "${asUtf8(subpath)}" against target "${asUtf8(str)}"`);
        }
        using this_ = pinned(IndentedESModule.new(this));
        if (packageUrl.length + str.length + subpath.length + 8 > MAX_PATH_BYTES) {
          const log = this_.value.debugLogs;
          if (log !== null) {
            log.addNoteFmt(`The target "${asUtf8(str)}" is invalid because the resolved path would be too long`);
          }
          return new Resolution(Status.InvalidPackageTarget, kept(str));
        }
        // If pattern is false, subpath has non-zero length and target
        // does not end with "/", throw an Invalid Module Specifier error.
        if (!pattern) {
          if (subpath.length !== 0 && !endsWithChar(str, ch("/"))) {
            const log = this_.value.debugLogs;
            if (log !== null) {
              log.addNoteFmt(`The target "${asUtf8(str)}" is invalid because it doesn't end with a "/"`);
            }
            return new Resolution(Status.InvalidModuleSpecifier, kept(str));
          }
        }
        // If the wildcard match (or trailing-slash remainder) taken from
        // the import specifier contains any ".", ".." or "node_modules"
        // segments, throw an Invalid Module Specifier error. Node's
        // PACKAGE_TARGET_RESOLVE applies the same validation to
        // patternMatch; without it the specifier can substitute "../"
        // segments into the target and escape the package directory.
        if (subpath.length !== 0) {
          const invalid = findInvalidSubpathSegment(subpath);
          if (invalid !== null) {
            const log = this_.value.debugLogs;
            if (log !== null) {
              log.addNoteFmt(`The path "${asUtf8(subpath)}" is invalid because it contains an invalid segment "${asUtf8(invalid)}"`);
            }
            return new Resolution(Status.InvalidModuleSpecifier, kept(subpath));
          }
        }
        // If target does not start with "./", then...
        if (!immutableStartsWith(str, letters("./"))) {
          const log = this_.value.debugLogs;
          if (log !== null) {
            log.addNoteFmt(`The target "${asUtf8(str)}" is invalid because it doesn't start with a "./"`);
          }
          if (internal && !hasPrefix(str, letters("../")) && !hasPrefix(str, letters("/"))) {
            if (pattern) {
              // Return the URL resolution of resolvedTarget with every instance of "*" replaced with subpath.
              const len = replacementSize(str, letters("*"), subpath);
              if (len > MAX_PATH_BYTES) {
                const log = this_.value.debugLogs;
                if (log !== null) {
                  log.addNoteFmt(`The path "${asUtf8(subpath)}" is invalid because it is too long`);
                }
                return new Resolution(Status.InvalidModuleSpecifier, kept(subpath));
              }
              replace(str, letters("*"), subpath, resolveTargetBuf);
              const result = resolveTargetBuf.subarray(0, len);
              const log = this_.value.debugLogs;
              if (log !== null) {
                log.addNoteFmt(`Substituted "${asUtf8(subpath)}" for "*" in ".${asUtf8(str)}" to get ".${asUtf8(result)}" `);
              }
              return new Resolution(Status.PackageResolve, kept(result));
            }
            // Latent Windows bug (#30839): this branch runs when an
            // `imports` target is itself a package specifier
            // (e.g. `@myproject/resolver`) that we hand back to
            // package-resolve. Per the Node.js packages spec these
            // are URL-like specifiers and must keep forward slashes.
            using joined = pinned(pathBufferPoolGet());
            const result = joinPosixT([str, subpath], resolveTargetBuf, joined.buf);
            const log = this_.value.debugLogs;
            if (log !== null) {
              log.addNoteFmt(`Resolved ".${asUtf8(str)}" to ".${asUtf8(result)}"`);
            }
            const path = kept(result);
            return new Resolution(Status.PackageResolve, path);
          }
          return new Resolution(Status.InvalidPackageTarget, kept(str));
        }
        // If target split on "/" or "\" contains any ".", ".." or "node_modules"
        // segments after the first segment, throw an Invalid Package Target error.
        const invalid = findInvalidSegment(str);
        if (invalid !== null) {
          const log = this_.value.debugLogs;
          if (log !== null) {
            log.addNoteFmt(`The target "${asUtf8(str)}" is invalid because it contains an invalid segment "${asUtf8(invalid)}"`);
          }
          return new Resolution(Status.InvalidPackageTarget, kept(str));
        }
        // Let resolvedTarget be the URL resolution of the concatenation of packageURL and target.
        const str2 = cowDeref_U8s(fromPortable(str));
        const subpath2 = cowDeref_U8s(withSlashes(subpath));
        const self = pinned(GenericPath.join([packageUrl, str2]));
        const resolvedTarget = self.asSlice();
        // If target split on "/" or "\" contains any ".", ".." or "node_modules"
        // segments after the first segment, throw an Invalid Package Target error.
        const invalid2 = findInvalidSegment(resolvedTarget);
        if (invalid2 !== null) {
          const log = this_.value.debugLogs;
          if (log !== null) {
            log.addNoteFmt(`The target "${asUtf8(str2)}" is invalid because it contains an invalid segment "${asUtf8(invalid2)}"`);
          }
          return new Resolution(Status.InvalidModuleSpecifier, kept(str2));
        }
        if (pattern) {
          // Return the URL resolution of resolvedTarget with every instance of "*" replaced with subpath.
          const len = replacementSize(resolvedTarget, letters("*"), subpath2);
          if (len > MAX_PATH_BYTES) {
            const log = this_.value.debugLogs;
            if (log !== null) {
              log.addNoteFmt(`The path "${asUtf8(subpath)}" is invalid because it is too long`);
            }
            return new Resolution(Status.InvalidModuleSpecifier, kept(subpath));
          }
          replace(resolvedTarget, letters("*"), subpath2, resolveTargetBuf);
          const path_ = resolveTargetBuf.subarray(0, len);
          const log = this_.value.debugLogs;
          if (log !== null) {
            log.addNoteFmt(`Substituted "${asUtf8(subpath2)}" for "*" in ".${asUtf8(resolvedTarget)}" to get ".${asUtf8(path_)}" `);
          }
          const invalid = findInvalidSegment(path_);
          if (invalid !== null) {
            const log = this_.value.debugLogs;
            if (log !== null) {
              log.addNoteFmt(`The path "${asUtf8(path_)}" is invalid because it contains an invalid segment "${asUtf8(invalid)}"`);
            }
            return new Resolution(Status.InvalidModuleSpecifier, kept(path_));
          }
          // Wildcard expansion: tag for `probeTargetExtensions` (oven-sh/bun#29679, #10001).
          return new Resolution(Status.ExactEndsWithStar, kept(path_));
        }
        const self2 = pinned(GenericPath.join([resolvedTarget, subpath2]));
        const result = self2.asSlice();
        const log2 = this_.value.debugLogs;
        if (log2 !== null) {
          log2.addNoteFmt(`Substituted "${asUtf8(subpath2)}" for "*" in ".${asUtf8(resolvedTarget)}" to get ".${asUtf8(result)}" `);
        }
        const path = kept(result);
        return new Resolution(Status.Exact, path);
      }
      case EntryDataKind.Map: {
        const object = data.value;
        for (const entry of object.list.all()) {
          const key = entry.key;
          if (this.conditions.containsKey(key)) {
            const log = this.debugLogs;
            if (log !== null) {
              log.addNoteFmt(`The key "${asUtf8(key)}" matched`);
            }
            const result = pinned(this.resolveTarget(packageUrl, entry.value, subpath, internal, pattern));
            if (statusIsUndefined(result.status)) continue;
            return result.moved();
          }
          const log = this.debugLogs;
          if (log !== null) {
            log.addNoteFmt(`The key "${asUtf8(key)}" did not match`);
          }
        }
        const log = this.debugLogs;
        if (log !== null) log.addNoteFmt("No keys matched");
        return new Resolution(Status.UndefinedNoConditionsMatch, NOTHING);
      }
      case EntryDataKind.Array: {
        const array = data.value;
        if (array.length === 0) {
          const log = this.debugLogs;
          if (log !== null) {
            log.addNoteFmt(`The path "${asUtf8(subpath)}" is an empty array`);
          }
          return new Resolution(Status.Null, NOTHING);
        }
        let lastException = Status.Undefined;
        for (const targetValue of array) {
          // Let resolved be the result, continuing the loop on any Invalid Package Target error.
          const result = pinned(this.resolveTarget(packageUrl, targetValue, subpath, internal, pattern));
          if (result.status === Status.InvalidPackageTarget || (result.status as Status) === Status.Null) lastException = result.status;
          if (statusIsUndefined(result.status)) continue;
          return result.moved();
        }
        return new Resolution(lastException, NOTHING);
      }
      case EntryDataKind.Null: {
        const log = this.debugLogs;
        if (log !== null) {
          log.addNoteFmt(`The path "${asUtf8(subpath)}" is null`);
        }
        return new Resolution(Status.Null, NOTHING);
      }
    }
    const log = this.debugLogs;
    if (log !== null) {
      log.addNoteFmt(`Invalid package target for path "${asUtf8(subpath)}"`);
    }
    return new Resolution(Status.InvalidPackageTarget, NOTHING);
  }
}

export class Resolution implements Value {
  constructor(
    public status: Status,
    public path: Bytes,
  ) {}

  moved(): Resolution {
    return new Resolution(this.status, this.path);
  }
}

export const enum Status {
  Undefined,
  UndefinedNoConditionsMatch,
  Null,
  Exact,
  ExactEndsWithStar,
  Inexact,
  /** Module specifier is an invalid URL, package name or package subpath specifier. */
  InvalidModuleSpecifier,
  /** package.json configuration is invalid or contains an invalid configuration. */
  InvalidPackageConfiguration,
  /** Package exports or imports define a target module for the package that is an invalid type or string target. */
  InvalidPackageTarget,
  /** Package exports do not define or permit a target subpath in the package for the given module. */
  PackagePathNotExported,
  /** The package or module requested does not exist. */
  ModuleNotFound,
  /** The resolved path corresponds to a directory, which is not a supported target for module imports. */
  UnsupportedDirectoryImport,
  /** When a package path is explicitly set to null, that means it's not exported. */
  PackagePathDisabled,
  PackageImportNotDefined,
  PackageResolve,
}

function statusIsUndefined(self: Status): boolean {
  "use inline";
  if (self === Status.Undefined || self === Status.UndefinedNoConditionsMatch) return true;
  return false;
}

export class Package implements Value {
  constructor(
    /** Borrows from the `specifier` argument to `Package.parse`. */
    readonly name: Bytes,
    /** Borrows from the `specifier` argument to `Package.parse`. */
    readonly version: Bytes,
    /** Borrows from the `subpathBuf` argument to `Package.parse`. */
    readonly subpath: Bytes,
  ) {}

  withVersion(value: Bytes): Package {
    "use inline";
    return new Package(this.name, value, this.subpath);
  }

  withName(value: Bytes): Package {
    "use inline";
    return new Package(value, this.version, this.subpath);
  }

  withSubpath(value: Bytes): Package {
    "use inline";
    return new Package(this.name, this.version, value);
  }

  withAutoVersion(): Package {
    if (this.version.length === 0) return new Package(this.name, letters("latest"), this.subpath);
    return this;
  }

  static parseName(specifier: Bytes): Bytes | null {
    let slash: i32 = indexOfCharNeg(specifier, ch("/"));
    if (!startsWithChar(specifier, ch("@"))) {
      slash = slash === -1 ? specifier.length : slash;
      return specifier.subarray(0, slash);
    }
    if (slash === -1) return null;
    const after = slash + 1;
    const index = immutableIndexOfChar(specifier.subarray(after), ch("/"));
    let slash2: usize;
    if (index !== null) {
      slash2 = index;
    } else {
      const x = (slash + 1) | 0;
      slash2 = specifier.length - x;
    }
    return specifier.subarray(0, ((slash + 1) | 0) + slash2);
  }

  static parseVersion(specifierAfterName: Bytes): Bytes | null {
    const slash = immutableIndexOfChar(specifierAfterName, ch("/"));
    if (slash !== null) {
      // "foo@/bar" is not a valid specifier\
      // "foo@/"   is not a valid specifier
      // "foo/@/bar" is not a valid specifier
      // "foo@1/bar" is a valid specifier
      // "foo@^123.2.3+ba-ab/bar" is a valid specifier
      //      ^^^^^^^^^^^^^^
      //    this is the version
      const remainder = specifierAfterName.subarray(0, slash);
      if (remainder.length !== 0 && remainder[0] === ch("@")) return remainder.subarray(1);
      return remainder;
    }
    return null;
  }

  static parse(specifier: Bytes, subpathBuf: Bytes): Package | null {
    if (specifier.length === 0) return null;
    const name = Package.parseName(specifier);
    if (name === null) return null;
    let package_: Package = new Package(name, NOTHING, NOTHING);
    if (immutableStartsWith(package_.name, letters(".")) || indexOfAny(package_.name, letters("\\%")) !== null) return null;
    // A version delimiter `@` is only valid within the package-name portion of
    // the specifier. Searching the entire specifier misparses wildcard subpaths
    // whose matched substring contains `@` (e.g. `test-pkg/@scope/sub/index.js`
    // or `ember-source/@ember/renderer/...`) as if the package had a version.
    const offset = package_.name.length === 0 || package_.name[0] !== ch("@") ? 0 : 1;
    if (offset < package_.name.length) {
      const at = immutableIndexOfChar(specifier.subarray(offset, package_.name.length), ch("@"));
      if (at !== null) {
        const next = Package.parseVersion(specifier.subarray(offset + at)) ?? NOTHING;
        package_ = package_.withVersion(next);
        if (package_.version.length === 0) {
          package_ = package_.withVersion(specifier.subarray(offset + at));
          if (package_.version.length !== 0 && package_.version[0] === ch("@"))
            package_ = package_.withVersion(package_.version.subarray(1));
        }
        package_ = package_.withName(specifier.subarray(0, at + offset));
        const ref = new Ref<Bytes>(package_.subpath);
        Package.parseSubpath(
          ref,
          specifier.subarray(Math.min(package_.name.length + package_.version.length + 1, specifier.length)),
          subpathBuf,
        );
        package_ = package_.withSubpath(ref.value);
        return package_;
      }
    }
    const ref = new Ref<Bytes>(package_.subpath);
    Package.parseSubpath(ref, specifier.subarray(package_.name.length), subpathBuf);
    package_ = package_.withSubpath(ref.value);
    return package_;
  }

  static parseSubpath(subpath: Ref<Bytes>, specifier: Bytes, subpathBuf: Bytes): void {
    "use inline";
    if (specifier.length + 1 > subpathBuf.length) {
      subpath.value = NOTHING;
      return;
    }
    subpathBuf[0] = ch(".");
    subpathBuf.set(specifier, 1);
    subpath.value = subpathBuf.subarray(0, specifier.length + 1);
  }
}

class ModuleBufs implements Value {
  constructor(
    public resolvedPathBufPercent: Bytes,
    readonly resolveTargetBuf: Bytes,
  ) {}
}

function moduleBufs(): Pinned<ModuleBufs> | null {
  "use inline";
  const localkey = MODULE_BUFS();
  return (localkey.value ??= new ModuleBufs(PATH_BUFFER_ZEROED(), PATH_BUFFER_ZEROED()));
}

function findInvalidSegment(path_: Bytes): Bytes | null {
  const slash = indexOfAny(path_, letters("/\\"));
  if (slash === null) return NOTHING;
  let path = path_.subarray(slash + 1);
  while (path.length !== 0) {
    let segment = path;
    const newSlash = indexOfAny(path, letters("/\\"));
    if (newSlash !== null) {
      segment = path.subarray(0, newSlash);
      path = path.subarray(newSlash + 1);
    } else {
      path = NOTHING;
    }
    if (isInvalidSegment(segment)) return segment;
  }
  return null;
}

function findInvalidSubpathSegment(path_: Bytes): Bytes | null {
  let path = path_;
  while (path.length !== 0) {
    let segment = path;
    const newSlash = indexOfAny(path, letters("/\\"));
    if (newSlash !== null) {
      segment = path.subarray(0, newSlash);
      path = path.subarray(newSlash + 1);
    } else {
      path = NOTHING;
    }
    if (isInvalidSegment(segment)) return segment;
  }
  return null;
}

function isInvalidSegment(segment: Bytes): boolean {
  const decoded = zeros(12);
  let len: usize = 0;
  let i: usize = 0;
  while (i < segment.length) {
    const b = segment[i];
    let c: u8;
    if (b === ch("%") && i + 2 < segment.length) {
      const hi = hexDigitValue(segment[i + 1]);
      const lo = hexDigitValue(segment[i + 2]);
      if (hi !== null && lo !== null) {
        i += 3;
        c = ((hi << 4) & 255) | lo;
      } else {
        i++;
        c = b;
      }
    } else {
      i++;
      c = b;
    }
    if (len === 12) return false;
    decoded[len] = lower(c);
    len++;
  }
  const d = decoded.subarray(0, len);
  return isText(d, ".") || isText(d, "..") || isText(d, "node_modules");
}
