"use on demand";
"use among threads";
import { Buf, orderOfBytes, stripPrefix, trimAsciiStart } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, isSame, isText, kept, startsWithText } from "../../../rust/bytes.ts";
import { caught, orNull, unfailing, unreachable } from "../../../rust/core.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { Vec, chunkByList, mappedList, pinned, reversePart, roomy, rotate, sortPart, vecOf } from "../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { CodesCode } from "../../aot/diagnostic-codes.ts";
import { type EntryText, Externals, LoadOptions, Options, PathOptions, RemovableOptions } from "../../aot/options.ts";
import { bunAotLogDiagnostic } from "../../aot/interface/linked.ts";
import { LOC_EMPTY, type Log, type Source } from "../../ast/index.ts";
import { Loader } from "../../ast/loader.ts";
import { Target, targetNamingPlaceholder } from "../../ast/target.ts";
import { ThrownErrorError } from "../../bun-core/error.ts";
import { handleOom2 } from "../../bun-core/global.ts";
import { indexOf } from "../../bun-core/string/immutable.ts";
import { MAX_PATH_BYTES } from "../../bun-core/util.ts";
import { absolutePath, relativePath, reportLongPath } from "./paths.ts";
import { isAtOrBelow } from "./services.ts";
import type { FileMap } from "../bundle-v2.ts";
import {
  type BundleOptions,
  DEFAULT_WILDCARD_PATTERNS,
  PATH_TEMPLATE_FILE,
  PackagesOption,
  PathTemplate,
  PlaceholderField,
} from "../options.ts";
import { StringSet } from "../../collections/array-hash-map.ts";
import { vecU8CmpOrd } from "../../common/answers.ts";
import { OfBuf } from "../../common/manuals.ts";
import { dropGlobWalkerIteratorSyscallAccessorFalse, dropGlobWalkerSyscallAccessorFalse } from "../../common/members.ts";
import {
  GlobWalker,
  GlobWalkerIteratorDirEntryAccessorFalse,
  type SyscallAccessor,
  type SyscallDirIter,
  type WorkItem,
} from "../../glob/glob-walker.ts";
import { detectGlobSyntax } from "../../glob/index.ts";
import { type AllowUnresolved, AllowUnresolvedKind } from "../../js-parser/parser.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { BTreeMap, IntoIter } from "../../model/alloc/collections/btree/map.ts";
import { Split } from "../../model/core/slice/iter.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import type { AotOptions } from "../../options-types/aot-options.ts";
import { Format } from "../../options-types/bundle-enums.ts";
import { type Pragma, Runtime, memberListIter } from "../../options-types/jsx.ts";
import {
  PathName,
  ancestors,
  basename,
  dirname,
  dirnameOrRoot,
  extension as pathsExtension,
  root,
  withoutLeadingDotSlash,
  withoutTrailingSep,
} from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import { pathBufferPoolGet } from "../../paths/path-buffer-pool.ts";
import { commonAncestor } from "../../paths/path-style.ts";
import { toPortableInPlace } from "../../paths/portable.ts";
import { checkEntryPointDirs, fromArgument, fromNative, toNative } from "../../sema/driver/host.ts";
import type { Libs } from "../../sema/driver/index.ts";
import { JsxRuntime, JsxSettings } from "../../sema/resolve/code/config.ts";
import { CodeOptions } from "../../sema/resolve/code/options.ts";
import { sharedSortUnstable10, sharedSortUnstable6, sharedSortUnstableBy, sharedSortUnstable_VecU8AndVecU8 } from "../../sema/util.ts";
import { Dir } from "../../sys/dir.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { exists, realpath } from "../../sys/index.ts";

export class OptionsInput implements Value {
  constructor(
    readonly bundleOptions: BundleOptions,
    public entryPoints: Lasting<Bytes[]>,
    readonly assets: Lasting<Bytes[]>,
    readonly aot: Pinned<AotOptions>,
    readonly modulePrefix: Bytes,
    readonly typescriptLibs: Libs,
    readonly fileMap: Pinned<FileMap> | null,
    readonly workingDirectory: Bytes,
    readonly nodePath: Bytes | null,
  ) {}
}

export function optionsFromBundler(input: Pinned<OptionsInput>, log: Log): Pinned<Options> | null {
  const isSupported = reportUnsupportedOptions(input.bundleOptions, log);
  const entryPoints = expandEntryPoints(input.entryPoints, input.workingDirectory, input.fileMap, log);
  const entryPoints2: Pinned<Vec<Pinned<Buf>>> | null = entryPoints !== null ? followLinks(input, entryPoints) : null;
  const entryPoints3: Pinned<Vec<Pinned<Buf>>> | null =
    entryPoints2 !== null && checkEntryPointDirs(input.workingDirectory, entryPoints2.all(), log) ? entryPoints2 : null;
  const entryPoints4: Pinned<Vec<Pinned<Buf>>> | null = entryPoints3 !== null ? startWithFirstScript(input, entryPoints3, log) : null;
  const paths: PathOptions | null = entryPoints4 !== null ? pathOptions(input, entryPoints4.all(), log) : null;
  if (!(isSupported && entryPoints4 !== null && paths !== null)) return null;
  // An obfuscated executable shows no name.
  return new Options(
    input.aot,
    entryPoints4.moved(),
    codeOptions(input),
    input.typescriptLibs,
    loadOptions(input),
    paths,
    new RemovableOptions(
      /* ignoresPureAnnotations */ input.bundleOptions.ignoreDceAnnotations,
      input.bundleOptions.jsx.sideEffects,
      /* hasNoBundle */ input.aot.runsTests || input.aot.runsInPlace,
      input.bundleOptions.minifySyntax && !input.bundleOptions.isLibrary,
    ),
    /* listsModules */ input.bundleOptions.metafile,
  );
}

function reportUnsupportedOptions(options: BundleOptions, log: Log): boolean {
  // Every field is named: a new bundler option must not compile until it is classified here.
  const {
    banner,
    footer,
    outputFormat,
    target,
    bytecode,
    transformOnly,
    serverComponents,
    allowUnresolved,
    macroRemap,
    inject,
    framework,
    devServer,
    hotModuleReloading,
    ignoreModuleResolutionErrors,
    disableTranspilation,
    replMode,
    reactCompilerParseTestPragmas,
  } = options;
  const isDevelopmentServer = framework !== null || devServer !== null || hotModuleReloading;
  const isOtherCommand = ignoreModuleResolutionErrors || disableTranspilation || replMode;
  const unsupported: Lasting<(string | null)[]> = [
    hasCode(cowDeref_U8s(banner)) ? "--banner with code" : null,
    hasCode(cowDeref_U8s(footer)) ? "--footer with code" : null,
    formatArgument(outputFormat),
    targetArgument(target),
    bytecode ? "--bytecode" : null,
    transformOnly ? "--no-bundle" : null,
    serverComponents ? "--server-components" : null,
    unresolvedArgument(allowUnresolved),
    !macroRemap.inner.isEmpty() ? 'the "macros" map of bunfig.toml' : null,
    inject !== null && inject.length !== 0 ? "inject" : null,
    reactCompilerParseTestPragmas ? "reactCompilerParseTestPragmas" : null,
    isDevelopmentServer ? "a development server" : null,
    isOtherCommand ? "this command" : null,
  ];
  const reported = pinned(new Vec<string>());
  for (const argument of unsupported) {
    if (argument === null) continue;
    if (!reported.all().includes(argument)) {
      bunAotLogDiagnostic(log, CodesCode.UnsupportedOption, [bytesNear(argument)]);
      reported.push(argument);
    }
  }
  return reported.length === 0;
}

function unresolvedArgument(allowUnresolved: AllowUnresolved): string | null {
  "use inline";
  switch (allowUnresolved.kind) {
    case AllowUnresolvedKind.All:
      return null;
    case AllowUnresolvedKind.None:
      return "--reject-unresolved";
    case AllowUnresolvedKind.Patterns:
      return "--allow-unresolved";
  }
}

function formatArgument(format: Format): string | null {
  "use inline";
  switch (format) {
    case Format.Esm:
      return null;
    case Format.Cjs:
      return "--format=cjs";
    case Format.Iife:
      return "--format=iife";
    default:
      return "a development server";
  }
}

function targetArgument(target: Target): string | null {
  "use inline";
  switch (target) {
    case Target.Bun:
      return null;
    case Target.Browser:
      return "--target=browser";
    case Target.Node:
      return "--target=node";
    default:
      return "this target";
  }
}

function hasCode(text: Bytes): boolean {
  let rest: Bytes = startsWithText(text, "#!") ? skipLine(text) : text;
  for (;;) {
    rest = trimAsciiStart(rest);
    const afterMark = stripPrefix(rest, "\xef\xbb\xbf");
    if (afterMark !== null) {
      rest = afterMark;
    } else if (startsWithText(rest, "//")) {
      rest = skipLine(rest);
    } else {
      const comment = stripPrefix(rest, "/*");
      if (comment !== null) {
        const end = indexOf(comment, letters("*/"));
        if (end === null) return true;
        rest = comment.subarray(end + 2);
      } else {
        return rest.length !== 0;
      }
    }
  }
}

function skipLine(text: Bytes): Bytes {
  for (let index = 0; index < text.length; index++) {
    const byte = text[index];
    if (byte === 10 || byte === 13) return text.subarray(index + 1);
    if (byte === 226) {
      const x = text.subarray(index + 1);
      if (x.length >= 2 && x[0] === 128 && (x[1] === 168 || x[1] === 169)) return text.subarray(index + 3);
    }
  }
  return NOTHING;
}

function codeOptions(input: Pinned<OptionsInput>): CodeOptions {
  const options = input.bundleOptions;
  const code = pinned(CodeOptions.bunRun(fromNative(input.workingDirectory).bytes()));
  for (const condition of options.customConditions.all()) code.addCustomCondition(condition);
  if (options.transformOptions.allowAddons === false) code.conditions.retain(condition => !isText(condition.bytes(), "node-addons"));
  // An executable holds the file of a package that a bundle holds. `bun run` takes "main" where a package has both.
  code.prefersModuleField = !input.aot.runsInPlace;
  code.buildsExecutable = !input.aot.runsInPlace;
  code.preservesSymlinks = options.preserveSymlinks;
  code.ignoresDeclaredSideEffects = options.ignoreDceAnnotations;
  // As `bun run` and `bun test` transpile the same files.
  code.transpilesByWorkingDirectory = input.aot.runsInPlace;
  code.allowsEsModuleMark = input.aot.checksOnly || input.aot.runsTests;
  const paths = pathsOfPreloads(input).all();
  const vec = pinned(new Vec<Pinned<Buf>>());
  vec.reserve(paths.length);
  for (const path of paths) vec.push(fromArgument(code.workingDirectory.bytes(), path.bytes()));
  code.entryPointsThatRunFirst.become(vec);
  const path = options.tsconfigOverride ?? input.aot.missingTsconfigOverride;
  code.tsconfigOverride = path !== null ? fromArgument(code.workingDirectory.bytes(), path) : null;
  const orders = options.extensionOrder;
  code.extensionOrders.import_.become(ownedList(orders.default_.esm));
  code.extensionOrders.require.become(ownedList(orders.default_.default_));
  code.extensionOrders.nodeModulesImport.become(ownedList(orders.nodeModules.esm));
  code.extensionOrders.nodeModulesRequire.become(ownedList(orders.nodeModules.default_));
  const delimiter = ch(":");
  const iterator: Pinned<Split<u8, Bytes>> = new Split<u8, Bytes>(input.nodePath ?? NOTHING, given => given === delimiter, false);
  const vec2 = pinned(new Vec<Pinned<Buf>>());
  for (let next = iterator.next_2(); next !== null; next = iterator.next_2()) {
    if (next.length === 0) continue;
    vec2.push(fromArgument(code.workingDirectory.bytes(), next));
  }
  code.nodePaths.become(vec2);
  code.jsx = jsxSettings(options.jsx);
  code.forcedJsxDevelopment = options.forcedJsxDevelopment();
  return code.moved();
}

function jsxSettings(pragma: Pinned<Pragma>): JsxSettings {
  const runtime = pragma.runtime === Runtime.Classic ? JsxRuntime.Classic : JsxRuntime.Automatic;
  const isDevelopment = pragma.development;
  const iterator = memberListIter(pragma.factory);
  const factory = pinned(new Vec<Pinned<Buf>>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) factory.push(Buf.of(next));
  const iterator2 = memberListIter(pragma.fragment);
  const fragment = pinned(new Vec<Pinned<Buf>>());
  for (let next = iterator2.next(); next !== null; next = iterator2.next()) fragment.push(Buf.of(next));
  return new JsxSettings(runtime, isDevelopment, factory, fragment, /* importSource */ Buf.of(cowDeref_U8s(pragma.packageName)));
}

function ownedList(list: Lasting<Bytes[]>): Vec<Pinned<Buf>> {
  "use inline";
  return mappedList<Bytes, Pinned<Buf>>(list, item => Buf.of(item)).moved();
}

function loadOptions(input: Pinned<OptionsInput>): LoadOptions {
  const options = input.bundleOptions;
  const all = options.loaders.inner.getKeys();
  const values = options.loaders.inner.getValues<Loader, Vec<Loader>, Loader>();
  const count = Math.min(all.length, values.length);
  const loaders = pinned(new Vec<[Pinned<Buf>, Loader]>());
  loaders.reserve(count);
  for (let i = 0; i < count; i++) loaders.push([Buf.of(all[i]), values[i]]);
  sharedSortUnstableBy<[Pinned<Buf>, Loader]>(loaders.all(), (a, b) => orderOfBytes(a[0].bytes(), b[0].bytes()));
  // Nobody reads the test files ahead of the build, so any of them may import it. A file that they share asks as it loads.
  const withoutTrailingSep2 = pinned(Buf.of(withoutTrailingSep(input.workingDirectory)));
  const externals2 = externals(options);
  const reactCompiler = options.reactCompiler;
  const reactCompilerFilter: ((a: Bytes) => boolean) | null = options.reactCompilerFilter;
  const bytes: ((a: Bytes) => boolean) | null = reactCompilerFilter;
  const memoryFiles = pinned(inMemoryFiles(input));
  const memoryFileKeys = pinned(inMemoryFileKeys(input));
  const { omitsBuiltinModules: x, runsTests: x2, hasGlobalsOfVitest: x3, runsTests: x4 } = input.aot;
  const sorted = pinned(vecOf(input.aot.replacedByTests.builtins.all().slice()));
  sharedSortUnstable6<u32>(sorted.all());
  sorted.dedup((x, y) => x === y);
  return new LoadOptions(
    /* projectRoot */ withoutTrailingSep2.moved(),
    loaders.moved(),
    externals2,
    reactCompiler,
    /* reactCompilerFilter */ bytes,
    memoryFiles.moved(),
    memoryFileKeys.moved(),
    new Vec<EntryText>(),
    /* omitsBuiltinModules */ x,
    /* runsTests */ x2,
    /* hasGlobalsOfVitest */ x3,
    /* entryPointImportsVitest */ x4,
    /* replacedBuiltins */ sorted.moved(),
    followLinks(input, vecOf(input.aot.replacedByTests.testFiles.all().map(x => pinned(x.clone())))),
    pathsOfPreloads(input),
  );
}

function pathsOfPreloads(input: Pinned<OptionsInput>): Vec<Pinned<Buf>> {
  const all = input.aot.replacedByTests.preloads.all();
  const vec = pinned(new Vec<Pinned<Buf>>());
  for (const part of all) {
    const absolute = pinned(absolutePath(input.workingDirectory, part.bytes()));
    const filePath = realFilePath(absolute.bytes());
    const bufs: Lasting<Pinned<Buf>[]> = filePath !== null ? [filePath] : [];
    for (const buf of bufs) vec.push(buf);
    for (const item of [absolute] as const) vec.push(item);
  }
  return vec.moved();
}

function inMemoryFiles(input: Pinned<OptionsInput>): Vec<[Pinned<Buf>, Pinned<Buf>]> {
  const fileMap = input.fileMap;
  if (fileMap === null) return new Vec<[Pinned<Buf>, Pinned<Buf>]>();
  const byPath = pinned(inMemoryFilesByPath(fileMap, input.workingDirectory));
  const all = byPath.keys.all();
  const vec = pinned(new Vec<Pinned<Buf>>());
  for (const part of all) {
    for (const item of part.all()) vec.push(item);
  }
  reversePart(vec.room, 0, vec.length);
  const bytess = byPath.values.all();
  const all2 = pinned(new Vec<[Bytes, Bytes]>());
  for (const part of bytess) {
    for (const item of part.all()) all2.push(item);
  }
  reversePart(all2.room, 0, all2.length);
  const files = pinned(new IntoIter<Pinned<Buf>, [Bytes, Bytes]>(vec.moved(), all2.moved()));
  const vec2 = pinned(new Vec<[Pinned<Buf>, Pinned<Buf>]>());
  for (let next = files.next(); next !== null; next = files.next()) vec2.push([next[0], Buf.of(next[1][1])]);
  return vec2.moved();
}

function inMemoryFileKeys(input: Pinned<OptionsInput>): Vec<[Pinned<Buf>, Pinned<Buf>]> {
  const fileMap = input.fileMap;
  if (fileMap === null) return new Vec<[Pinned<Buf>, Pinned<Buf>]>();
  const byPath = pinned(inMemoryFilesByPath(fileMap, input.workingDirectory));
  const all = byPath.keys.all();
  const vec = pinned(new Vec<Pinned<Buf>>());
  for (const part of all) {
    for (const item of part.all()) vec.push(item);
  }
  reversePart(vec.room, 0, vec.length);
  const bytess = byPath.values.all();
  const all2 = pinned(new Vec<[Bytes, Bytes]>());
  for (const part of bytess) {
    for (const item of part.all()) all2.push(item);
  }
  reversePart(all2.room, 0, all2.length);
  const iterator: Pinned<IntoIter<Pinned<Buf>, [Bytes, Bytes]>> = new IntoIter<Pinned<Buf>, [Bytes, Bytes]>(vec.moved(), all2.moved());
  const keys = pinned(new Vec<[Pinned<Buf>, Pinned<Buf>]>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) keys.push([Buf.of(next[1][0]), next[0]]);
  sharedSortUnstable_VecU8AndVecU8(keys.all());
  return keys.moved();
}

/** For the path of each file of `files`, its key as it is written and its contents. Of two keys for one path the later one counts. */
export function inMemoryFilesByPath(fileMap: Pinned<FileMap>, workingDirectory: Bytes): BTreeMap<Pinned<Buf>, [Bytes, Bytes]> {
  const workingDirectory2 = pinned(fromNative(workingDirectory));
  const iterator = pinned(fileMap.map.inner.iter());
  const files = pinned(new Vec<[Bytes, Bytes]>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) files.push(next);
  sharedSortUnstableBy<[Bytes, Bytes]>(files.all(), (a, b) => orderOfBytes(a[0], b[0]));
  const bytess = files.all();
  const all = pinned(new Vec<[Pinned<Buf>, [Bytes, Bytes]]>());
  all.reserve(bytess.length);
  for (const item of bytess) {
    const key = item[0];
    all.push([inMemoryPath(workingDirectory2.bytes(), key), [key, item[1]]]);
  }
  sortPart(all.room, 0, all.length, (x, y) => orderOfBytes(x[0].bytes(), y[0].bytes()));
  const map = pinned(
    new BTreeMap<Pinned<Buf>, [Bytes, Bytes]>(new Vec<Pinned<Vec<Pinned<Buf>>>>(), new Vec<Pinned<Vec<[Bytes, Bytes]>>>(), 0),
  );
  const bufs = all.all();
  for (const [k, v] of bufs) map.insert(k, v, vecU8CmpOrd);
  return map.moved();
}

function inMemoryPath(workingDirectory: Bytes, key: Bytes): Buf {
  return Buf.of(toNative(fromArgument(workingDirectory, key).bytes()));
}

function externals(options: BundleOptions): Externals {
  const external = options.external;
  const all = external.patterns.all();
  const areAllPackages = options.packages === PackagesOption.External;
  const sorted = mappedList<Bytes, Pinned<Buf>>(external.nodeModules.keys(), item => Buf.of(item));
  sharedSortUnstable10(sorted.all());
  sorted.dedup((x, y) => isSame(x.bytes(), y.bytes()));
  const sorted2 = mappedList<Bytes, Pinned<Buf>>(external.absPaths.keys(), item => Buf.of(item));
  sharedSortUnstable10(sorted2.all());
  sorted2.dedup((x, y) => isSame(x.bytes(), y.bytes()));
  const sorted3 = pinned(new Vec<[Pinned<Buf>, Pinned<Buf>]>());
  for (const item of all) {
    if (!!DEFAULT_WILDCARD_PATTERNS.some(other => isSame(other[0], item.prefix) && isSame(other[1], item.suffix))) continue;
    const { prefix, suffix } = item;
    sorted3.push([Buf.of(prefix), Buf.of(suffix)]);
  }
  sharedSortUnstable_VecU8AndVecU8(sorted3.all());
  sorted3.dedup((x, y) => {
    const buffer = x[0];
    const buffer2 = y[0];
    const buffer3 = x[1];
    const buffer4 = y[1];
    return isSame(buffer.bytes(), buffer2.bytes()) && isSame(buffer3.bytes(), buffer4.bytes());
  });
  return new Externals(areAllPackages, /* packages */ sorted, /* paths */ sorted2, /* patterns */ sorted3);
}

function pathOptions(input: Pinned<OptionsInput>, entryPoints: Lasting<Pinned<Buf>[]>, log: Log): PathOptions | null {
  const directory = rootDirectory(input, entryPoints, log);
  if (directory === null) return null;
  const pointNames = entryPointNames(input, entryPoints, directory.bytes(), log);
  if (pointNames === null) return null;
  // A program that runs in place has the paths of its files on disk, and no other names.
  let entryPointFileNames: Pinned<Vec<Pinned<Buf>>>;
  if (input.aot.runsInPlace) {
    entryPointFileNames = new Vec<Pinned<Buf>>();
  } else {
    const bufs = embeddedEntryPointNames(input.bundleOptions, input.workingDirectory, entryPoints, directory.bytes(), log);
    if (bufs === null) return null;
    entryPointFileNames = bufs;
  }
  return new PathOptions(Buf.of(input.modulePrefix), directory, pointNames, entryPointFileNames);
}

function rootDirectory(input: Pinned<OptionsInput>, entryPoints: Lasting<Pinned<Buf>[]>, log: Log): Pinned<Buf> | null {
  const written = input.bundleOptions.rootDir;
  if (written.length === 0) {
    const directory = pinned(commonEntryDirectory(input.workingDirectory, entryPoints));
    const assets: Lasting<Bytes[]> = input.aot.runsInPlace ? [] : input.assets;
    const directory2 = pinned(widenToAssets(input.workingDirectory, directory, assets));
    const directory3 = realDirectoryPath(directory2.bytes()) ?? directory2;
    return Buf.of(widenOutOfPackages(directory3.bytes()));
  }
  const rootDirectory2 = pinned(absolutePath(input.workingDirectory, written));
  if (rootDirectory2.length >= MAX_PATH_BYTES) {
    reportLongPath(log, "root directory", written);
    return null;
  }
  return rootDirectory2;
}

function commonEntryDirectory(workingDirectory: Bytes, entryPoints: Lasting<Pinned<Buf>[]>): Buf {
  const paths = pinned(new Vec<Pinned<Buf>>());
  paths.reserve(entryPoints.length);
  for (const entryPoint of entryPoints) paths.push(absolutePath(workingDirectory, entryPoint.bytes()));
  if (paths.length === 0) return Buf.of(withoutTrailingSep(workingDirectory));
  const first = paths.room[0];
  const rest = subarray(paths.room, 1, paths.length);
  // A later entry point can be a folder.
  const bytess: Lasting<Bytes[]> = [dirnameOrRoot(first.bytes())];
  const vec = pinned(new Vec<Bytes>());
  for (const item of bytess) vec.push(item);
  for (const item of rest) vec.push(item.bytes());
  const common = commonAncestor(vec.all()) ?? root(workingDirectory);
  return Buf.of(withoutTrailingSep(common));
}

function widenOutOfPackages(directory: Bytes): Bytes {
  const iterator = pinned(ancestors(directory));
  let sum: Bytes | null = null;
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    if (!isText(basename(next), "node_modules")) continue;
    const above = dirname(next);
    if (above === null) continue;
    if (isSame(above, root(above))) continue;
    sum = above;
  }
  return sum ?? directory;
}

/** Never above the working directory: the executable would name the folders of the machine that built it. */
function widenToAssets(workingDirectory: Bytes, entryDirectory: Pinned<Buf>, assets: Lasting<Bytes[]>): Buf {
  const workingDirectory2 = pinned(absolutePath(workingDirectory, NOTHING));
  const path = entryDirectory.bytes();
  if (!isAtOrBelow(path, withoutTrailingSep(workingDirectory2.bytes()))) return entryDirectory.moved();
  const inside = pinned(new Vec<Pinned<Buf>>());
  for (const asset of assets) {
    const path = pinned(absolutePath(workingDirectory2.bytes(), asset));
    const path2 = path.bytes();
    if (!(isAtOrBelow(path2, withoutTrailingSep(workingDirectory2.bytes())) && path.length > workingDirectory2.length)) continue;
    inside.push(path);
  }
  const bufs = inside.all();
  const bytess: Lasting<Bytes[]> = [entryDirectory.bytes()];
  const vec = pinned(new Vec<Bytes>());
  for (const buf of bufs) {
    const dirname2 = dirname(buf.bytes());
    if (dirname2 === null) continue;
    vec.push(dirname2);
  }
  for (const item of bytess) vec.push(item);
  const common = commonAncestor(vec.all());
  return Buf.of(withoutTrailingSep(common ?? workingDirectory2.bytes()));
}

/** `bun run` starts a file under its real path, and so `node_modules/.bin/tool` finds what lies beside the file that the link names. */
function followLinks(input: Pinned<OptionsInput>, entryPoints: Pinned<Vec<Pinned<Buf>>>): Vec<Pinned<Buf>> {
  const followed = pinned(roomy<Pinned<Buf>>(entryPoints.length));
  const seen = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
  for (const entry of entryPoints.all()) {
    const fileMap = input.fileMap;
    const isInMemory = fileMap !== null && fileMap.contains(entry.bytes());
    const absolute = pinned(absolutePath(input.workingDirectory, entry.bytes()));
    let real: Pinned<Buf> | null;
    if (isInMemory) {
      real = null;
    } else {
      const filePath = realFilePath(absolute.bytes());
      real = filePath !== null && !isSame(filePath.bytes(), absolute.bytes()) ? filePath : null;
    }
    const entry2 = real ?? entry;
    if (seen.insert(entry2.clone())) followed.push(entry2);
  }
  return followed.moved();
}

/** As with `bun build --compile`, an executable starts with the first entry point that is neither a stylesheet nor a page. */
function startWithFirstScript(
  input: Pinned<OptionsInput>,
  entryPoints: Pinned<Vec<Pinned<Buf>>>,
  log: Log,
): Pinned<Vec<Pinned<Buf>>> | null {
  const all = entryPoints.all();
  const first = positionFrom(0, all.length, i => {
    const entry = all[i];
    const loader = input.bundleOptions.loader(pathsExtension(entry.bytes()));
    return !(loader === Loader.Css || loader === Loader.Html);
  });
  if (first === null) {
    log.addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, "No output files to bundle");
    return null;
  }
  const to = first + 1;
  rotate(entryPoints.room, 0, to, to - 1);
  return entryPoints;
}

function realFilePath(path: Bytes): Pinned<Buf> | null {
  using buffer = pinned(pathBufferPoolGet());
  let realPath: Bytes | null;
  try {
    const self = pinned(GenericPath.fromU8(path));
    realPath = realpath(self.asSlice(), buffer.buf);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    realPath = null;
  }
  if (realPath === null) return null;
  return Buf.of(realPath);
}

function realDirectoryPath(directory: Bytes): Pinned<Buf> | null {
  const opened: Pinned<Dir> | null = orNull(() => Dir.open(directory), ThrownSysErrorError);
  if (opened === null) return null;
  try {
    const buffer = pinned(pathBufferPoolGet());
    try {
      const realPath: Bytes | null = orNull(() => opened.getFdPath(buffer.buf), ThrownSysErrorError);
      if (realPath === null) return null;
      return Buf.of(realPath);
    } finally {
      buffer.drop();
    }
  } finally {
    opened.drop();
  }
}

function entryPointNames(
  input: Pinned<OptionsInput>,
  entryPoints: Lasting<Pinned<Buf>[]>,
  rootDirectory: Bytes,
  log: Log,
): Pinned<Vec<Pinned<Buf>>> | null {
  const template = entryNameTemplate(input.bundleOptions.entryNaming);
  if (template !== null && template.needs(PlaceholderField.Hash)) {
    bunAotLogDiagnostic(log, CodesCode.UnsupportedOption, [letters("[hash] in --entry-naming")]);
    return null;
  }
  const names = pinned(new Vec<Pinned<Buf> | null>());
  names.reserve(entryPoints.length);
  for (const entryPoint of entryPoints) {
    const f = (entry: Pinned<Buf>): Pinned<Buf> | null => {
      const relative = relativePath(input.workingDirectory, rootDirectory, entry.bytes());
      if (relative === null) return null;
      return entryName(template, relative);
    };
    names.push(f(entryPoint));
  }
  const bufs = names.all();
  const count = Math.min(entryPoints.length, bufs.length);
  for (let i = 0; i < count; i++) {
    const entry = entryPoints[i];
    const name = bufs[i];
    if (name !== null) continue;
    reportLongPath(log, "entry point", entry.bytes());
  }
  const namesBufs = names.all();
  const vec = pinned(new Vec<Pinned<Buf>>());
  const found = namesBufs.every(item => {
    if (item !== null) vec.push(item);
    return item !== null;
  });
  if (!found) return null;
  return withoutEqualNames(vec, log);
}

/** The names of the entry points' files in the executable, which are those that `bun build --compile` gives them: the resolver looks for an entry point under `.js` whatever the extension of its source was, and tools read the list. */
function embeddedEntryPointNames(
  options: BundleOptions,
  workingDirectory: Bytes,
  entryPoints: Lasting<Pinned<Buf>[]>,
  rootDirectory: Bytes,
  log: Log,
): Pinned<Vec<Pinned<Buf>>> | null {
  const compileName = options.compileEntryPointName.length !== 0 ? options.compileEntryPointName : null;
  const template = pinned(outputNameTemplate(options.entryNaming));
  const names = pinned(new Vec<Pinned<Buf>>());
  let found: boolean = true;
  for (let i = 0; i < entryPoints.length; i++) {
    const f = ([index, entry]: [usize, Pinned<Buf>]): Pinned<Buf> | null => {
      if (compileName !== null && index === 0) return Buf.of(compileName);
      const relative = relativePath(workingDirectory, rootDirectory, entry.bytes());
      if (relative === null) return null;
      const loader = options.loader(pathsExtension(entry.bytes()));
      const extension = loader === Loader.Css ? letters("css") : loader === Loader.Html ? letters("html") : letters("js");
      template.placeholder.ext = kept(extension);
      return entryName(template, relative);
    };
    const buf = f([i, entryPoints[i]]);
    if (buf !== null) names.push(buf);
    if (buf === null) {
      found = false;
      break;
    }
  }
  if (!found) return null;
  return withoutEqualNames(names, log);
}

function withoutEqualNames(names: Pinned<Vec<Pinned<Buf>>>, log: Log): Pinned<Vec<Pinned<Buf>>> | null {
  const sorted = pinned(vecOf(names.all().slice()));
  sharedSortUnstable10(sorted.all());
  let hasDuplicate: boolean = false;
  for (const group of chunkByList(sorted.all(), (a, b) => isSame(a.bytes(), b.bytes()))) {
    if (group.length <= 1) continue;
    hasDuplicate = true;
    log.addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, `Multiple files share the same output path: ${asUtf8(group[0].bytes())}`);
  }
  return !hasDuplicate ? names : null;
}

function entryNameTemplate(entryNaming: Bytes): Pinned<PathTemplate> | null {
  "use inline";
  const isDefault = entryNaming.length === 0 || isSame(entryNaming, PATH_TEMPLATE_FILE.data);
  return !isDefault ? outputNameTemplate(entryNaming) : null;
}

function outputNameTemplate(entryNaming: Bytes): PathTemplate {
  const template = pinned(PathTemplate.from(PATH_TEMPLATE_FILE));
  if (entryNaming.length !== 0) template.data = kept(entryNaming);
  template.placeholder.ext = letters("js");
  if (template.needs(PlaceholderField.Target)) template.placeholder.target = kept(targetNamingPlaceholder(Target.Bun));
  return template.moved();
}

function entryName(template: Pinned<PathTemplate> | null, relative: Pinned<Buf>): Buf {
  let name: Pinned<Buf>;
  if (template === null) {
    name = relative;
  } else {
    const pathname = PathName.init(relative.bytes());
    const directory = pathname.dir.length === 0 ? letters(".") : pathname.dir;
    template.placeholder.name = kept(pathname.base);
    template.placeholder.dir = kept(directory);
    const name2 = pinned(new Buf());
    unfailing(() => template.print(name2, false), ThrownErrorError);
    name = name2;
  }
  toPortableInPlace(name.bytes());
  return Buf.of(withoutLeadingDotSlash(name.bytes()));
}

export function expandEntryPoints(
  entryPoints: Lasting<Bytes[]>,
  workingDirectory: Bytes,
  fileMap: Pinned<FileMap> | null,
  log: Log,
): Pinned<Vec<Pinned<Buf>>> | null {
  const expanded = pinned(new Vec<Pinned<Buf>>());
  const absolutePaths = pinned(StringSet.new());
  let hasFailed: boolean = false;
  for (const entry of entryPoints) {
    const absoluteEntry = pinned(absolutePath(workingDirectory, entry));
    if (absoluteEntry.length >= MAX_PATH_BYTES) {
      hasFailed = true;
      reportLongPath(log, "entry point", entry);
      continue;
    }
    const files = !isEntryPattern(fileMap, entry, absoluteEntry.bytes())
      ? pinned(vecOf<Pinned<Buf>>([Buf.of(entry)]))
      : (globMatches(entry, workingDirectory) ?? pinned(new Vec<Pinned<Buf>>()));
    if (files.length === 0) {
      hasFailed = true;
      log.addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, `no file matches the entry point "${asUtf8(entry)}"`);
    }
    for (const file of files.all()) {
      const path = pinned(absolutePath(workingDirectory, file.bytes()));
      if (!absolutePaths.contains(path.bytes())) {
        absolutePaths.insert(path.bytes());
        handleOom2(true);
        expanded.push(file);
      }
    }
  }
  return !hasFailed ? expanded : null;
}

export function expandEntryPoints_VecU8(
  entryPoints: Lasting<Pinned<Buf>[]>,
  workingDirectory: Bytes,
  fileMap: Pinned<FileMap> | null,
  log: Log,
): Pinned<Vec<Pinned<Buf>>> | null {
  const expanded = pinned(new Vec<Pinned<Buf>>());
  const absolutePaths = pinned(StringSet.new());
  let hasFailed: boolean = false;
  for (const entryPoint of entryPoints) {
    const entry = entryPoint.bytes();
    const absoluteEntry: Pinned<Buf> = absolutePath(workingDirectory, entry);
    if (absoluteEntry.length >= MAX_PATH_BYTES) {
      hasFailed = true;
      reportLongPath(log, "entry point", entry);
      continue;
    }
    const files = !isEntryPattern(fileMap, entry, absoluteEntry.bytes())
      ? pinned(vecOf<Pinned<Buf>>([Buf.of(entry)]))
      : (globMatches(entry, workingDirectory) ?? pinned(new Vec<Pinned<Buf>>()));
    if (files.length === 0) {
      hasFailed = true;
      log.addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, `no file matches the entry point "${asUtf8(entry)}"`);
    }
    for (const file of files.all()) {
      const path: Pinned<Buf> = absolutePath(workingDirectory, file.bytes());
      if (!absolutePaths.contains(path.bytes())) {
        absolutePaths.insert(path.bytes());
        handleOom2(true);
        expanded.push(file);
      }
    }
  }
  return !hasFailed ? expanded : null;
}

function isEntryPattern(fileMap: Pinned<FileMap> | null, entry: Bytes, absoluteEntry: Bytes): boolean {
  "use inline";
  return detectGlobSyntax(entry) && !(fileMap !== null && fileMap.contains(entry)) && !exists(absoluteEntry);
}

function globMatches(pattern: Bytes, workingDirectory: Bytes): Pinned<Vec<Pinned<Buf>>> | null {
  const held = caught(
    () => GlobWalker.initWithCwdSyscallAccessor(pattern, workingDirectory, false, false, true, false, true, null),
    ThrownErrorError,
  );
  const held2:
    Pinned<GlobWalker<SyscallAccessor, Vec<Pinned<WorkItem<SyscallAccessor, Pinned<Dir>>>>>> | ThrownSysErrorError | ThrownErrorError =
    held;
  let resultLives = true;
  try {
    if (!(!(held instanceof ThrownErrorError) && !(held instanceof ThrownSysErrorError))) return null;
    resultLives = false;
    try {
      const iterator = pinned(
        GlobWalkerIteratorDirEntryAccessorFalse.new<
          SyscallAccessor,
          Vec<Pinned<WorkItem<SyscallAccessor, Pinned<Dir>>>>,
          Pinned<Dir>,
          SyscallDirIter
        >(held),
      );
      try {
        const result = caught(() => iterator.initDir(), ThrownErrorError);
        if (!(!(result instanceof ThrownErrorError) && !(result instanceof ThrownSysErrorError))) return null;
        const matches = pinned(new Vec<Pinned<Buf>>());
        for (;;) {
          const path = caught(() => iterator.next_2(), ThrownErrorError);
          if (!(path instanceof ThrownErrorError) && !(path instanceof ThrownSysErrorError) && path !== null) {
            matches.push(Buf.of(path));
          } else {
            if (!(path instanceof ThrownErrorError) && !(path instanceof ThrownSysErrorError) && path === null) break;
            return null;
          }
        }
        sharedSortUnstable10(matches.all());
        return matches;
      } finally {
        dropGlobWalkerIteratorSyscallAccessorFalse(iterator);
      }
    } finally {
      dropGlobWalkerSyscallAccessorFalse(held);
    }
  } finally {
    if (resultLives && !(held2 instanceof ThrownErrorError) && !(held2 instanceof ThrownSysErrorError))
      dropGlobWalkerSyscallAccessorFalse(held2);
  }
  unreachable();
}
