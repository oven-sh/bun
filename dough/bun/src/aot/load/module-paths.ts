"use on demand";
"use among threads";
import { Buf, concat, stripPrefix, stripPrefixBytes, stripSuffix } from "../../../rust/buf.ts";
import { type Bytes, bytesOf, isSame, isText, kept, startsWithText } from "../../../rust/bytes.ts";
import { type Aim, ToItem, aim, aimed } from "../../../rust/pointers.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { DiagnosticsDiagnostic } from "../diagnostics.ts";
import { CodesCode } from "../diagnostic-codes.ts";
import { InternalError, ThrownInternalError } from "../diagnostics/shared.ts";
import { loaderByName, pathOfFormWithPrefixes } from "../module-keys.ts";
import type { PathOptions } from "../options.ts";
import { BY_NAME, HostLoaderKindTag, hostLoaderKind, loaderByPath, scriptKindOf, toHostLoader } from "./loaders.ts";
import { ENTRY_TEXT_NAMESPACE } from "./plugin-modules.ts";
import { type ModulePaths, type PluginModuleName, type SourceKind, SourceKindTag } from "./sources.ts";
import type { Loader } from "../../ast/loader.ts";
import type { Manifest } from "../../builtin-sources/index.ts";
import { replaceCharInPlace } from "../../bun-core/index.ts";
import { immutableLastIndexOfChar, split } from "../../bun-core/string/immutable.ts";
import { MAX_PATH_BYTES } from "../../bun-core/util.ts";
import { runtimeModuleRegistryId } from "../../codegen/aot-builtin-ids.ts";
import { Stage } from "../../codegen/aot-schema-interface.ts";
import { u8sAndFileIdCmpOrd2 } from "../../common/answers.ts";
import { OfBuf, OfBytes4 } from "../../common/manuals.ts";
import { CowKind } from "../../model/alloc/borrow.ts";
import { repeat } from "../../model/alloc/slice.ts";
import { Split } from "../../model/core/slice/iter.ts";
import "../../model/rustc-hash.ts";
import { EntryKind, HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { isAbsolute, toNative } from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import { toNative as driverHostToNative } from "../../sema/driver/host.ts";
import { type FileId, type Files, OfFileId } from "../../sema/program.ts";
import { FileRole, type HostLoader, filesCompiled, filesIsCompiled, filesRole, hostLoaderCmp } from "../../sema/program/code-graph.ts";
import { CodeImportKind } from "../../sema/resolve/code.ts";
import { sharedSortUnstableByKey } from "../../sema/util.ts";
import { unreachable } from "../../../rust/core.ts";
import { addPathsReadUnderQueries, parsedSource } from "../../ahead.ts";

export const IS_DATA_THAT_ONLY_AN_ATTRIBUTE_ASKS_FOR_TABLE: Lasting<CodeImportKind[]> = [
  CodeImportKind.Import,
  CodeImportKind.Require,
  CodeImportKind.EntryPoint,
];

export function isLinkable(files: Files, file: FileId): boolean {
  return filesIsCompiled(files, file) || filesRole(files, file) === FileRole.TypesOnly;
}

export class FileMaps implements Value {
  constructor(
    readonly primaryFiles: Inline<Pinned<HashMap<Bytes, [FileId, HostLoader], typeof OfBytes4>>>,
    readonly pathsWithMultipleForms: Inline<Pinned<HashSet<Bytes, typeof OfBytes4>>>,
    readonly entryPointIndexes: Inline<Pinned<HashMap<FileId, usize, typeof OfFileId>>>,
    readonly entryPointPaths: Inline<Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>>,
    readonly pathsWithQueries: Inline<Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>>,
  ) {}

  static collect(files: Files, entryPointPaths: Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>): Pinned<FileMaps> {
    const maps = pinned(
      new FileMaps(
        /* primaryFiles */ HashMap.default2(OfBytes4),
        /* pathsWithMultipleForms */ HashSet.default2(OfBytes4),
        /* entryPointIndexes */ HashMap.default2(OfFileId),
        entryPointPaths.moved(),
        /* pathsWithQueries */ HashSet.default2(OfBuf),
      ),
    );
    const end = files.modules.length;
    for (let i = 0; i < end; i++) {
      const file = i >>> 0;
      if (isLinkable(files, file)) {
        const path = files.modules.room[file].module.module.path.text;
        const compiledModule = filesCompiled(files, file);
        const loader = compiledModule !== null ? compiledModule.loader : BY_NAME;
        maps.addLinkableFile(path, file, loader);
      }
      const source = parsedSource(files, file);
      if (source === null) continue;
      const paths = maps.pathsWithQueries;
      const it = source.fileWithQuery;
      if (it !== null) paths.insert(concat(it.file, it.query));
      addPathsReadUnderQueries(files, file, source.ofRun.loads, paths);
    }
    const all = files.codeGraph.entryPoints;
    for (let index = 0; index < all.length; index++) {
      const file = all[index];
      maps.entryPointIndexes.findOrInsert(file, index);
    }
    return maps;
  }

  addLinkableFile(this: Pinned<FileMaps>, path: Bytes, file: FileId, loader: HostLoader): void {
    const entry = this.primaryFiles.entry(path);
    let fileId: Aim<[FileId, HostLoader]>;
    if (entry.kind === EntryKind.Occupied) {
      const it = entry.value;
      const at = it.at;
      fileId = new ToItem<[u32, u8]>(it.rows.values, at);
    } else {
      const it = entry.value;
      const at = it.rows.add(it.hash, it.key, [file, loader]);
      fileId = new ToItem<[u32, u8]>(it.rows.values, at);
    }
    if (aimed<[u32, u8]>(fileId)[0] !== file) this.pathsWithMultipleForms.insert(path);
    if (hostLoaderCmp(loader, aimed<[u32, u8]>(fileId)[1]) < 0) aim<[u32, u8]>(fileId, [file, loader]);
  }

  primaryFile(this: Pinned<FileMaps>, path: Bytes): FileId | null {
    const isSame2 = this.primaryFiles.lookUp(path);
    return isSame2 !== undefined ? isSame2[0] : null;
  }

  hasMultipleForms(this: Pinned<FileMaps>, path: Bytes): boolean {
    return this.pathsWithMultipleForms.has(path);
  }

  shadowsEntryPoint(this: Pinned<FileMaps>, file: FileId, publicPath: Bytes): boolean {
    if (this.entryPointIndexes.has(file)) return false;
    return this.entryPointPaths.hasBytes(publicPath);
  }

  isSecondForm(this: Pinned<FileMaps>, file: FileId, canonicalPath: Bytes): boolean {
    return this.primaryFile(canonicalPath) !== file;
  }

  needsSuffix(this: Pinned<FileMaps>, file: FileId, canonicalPath: Bytes, publicPath: Bytes): boolean {
    "use inline";
    return this.isSecondForm(file, canonicalPath) || this.shadowsEntryPoint(file, publicPath);
  }
}

export function collectEntryPointPaths(
  runsInPlace: boolean,
  paths: PathOptions,
  levelsAboveRoot: usize,
): Pinned<HashSet<Pinned<Buf>, typeof OfBuf>> {
  if (runsInPlace) return HashSet.default2(OfBuf);
  const all = paths.entryPointNames.all();
  const set = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
  for (const item of all) {
    const value = pinned(computeModulePath(paths, levelsAboveRoot, item.bytes()));
    set.insert(value);
  }
  return set;
}

export class PathContext implements Value {
  constructor(
    public runsInPlace: boolean,
    readonly paths: PathOptions,
    readonly levelsAboveRoot: usize,
    readonly loaders: Lasting<[Pinned<Buf>, Loader][]>,
    readonly manifest: Pinned<Manifest>,
    readonly maps: Pinned<FileMaps>,
  ) {}
}

export class PathInput implements Value {
  constructor(
    public file: FileId,
    readonly kind: SourceKind,
    readonly pluginModule: PluginModuleName | null,
    readonly fileName: Bytes,
    readonly query: Bytes,
    readonly canonicalPath: Bytes,
    readonly hostLoader: HostLoader,
    readonly isLinkable: boolean,
    readonly isDefaultLibrary: boolean,
  ) {}
}

export function computePublicPath(context: Pinned<PathContext>, input: Pinned<PathInput>): Bytes {
  const maps = context.maps;
  const module = input.pluginModule;
  if (module !== null && isSame(module.namespace, ENTRY_TEXT_NAMESPACE)) return kept(module.path);
  let path: Pinned<Buf>;
  if (module !== null) {
    path = pluginPublicPath(module.namespace, module.path);
  } else {
    const kind = input.kind;
    matched: {
      arm: {
        switch (kind.kind) {
          case SourceKindTag.RuntimeModule: {
            const module = kind.value;
            return computePathOfRuntimeModule(context.manifest, runtimeModuleRegistryId(module)) ?? kept(input.fileName);
          }
          case SourceKindTag.RuntimeFunctions:
            return kept(input.fileName);
          case SourceKindTag.Program:
          case SourceKindTag.Data: {
            if (input.isDefaultLibrary) break arm;
            const { runsInPlace: x, levelsAboveRoot: x2 } = context;
            const nativePath2 = driverHostToNative(input.fileName);
            const finish = maps.entryPointIndexes.find(input.file);
            const path2 = pinned(
              computeProgramPath(
                x,
                context.paths,
                x2,
                nativePath2,
                finish !== null ? maps.entryPointIndexes.rows.values.room[finish] : null,
              ),
            );
            path2.add(input.query);
            path = path2;
            break matched;
          }
          case SourceKindTag.TypesOnly:
            if (input.isDefaultLibrary as boolean) break arm;
            path = computeProgramPath(context.runsInPlace, context.paths, 0, driverHostToNative(input.fileName), null);
            break matched;
        }
        unreachable();
      }
      return kept(input.fileName);
    }
  }
  const needsSuffix = maps.needsSuffix(input.file, input.canonicalPath, path.bytes()) || isDataThatOnlyAnAttributeAsksFor(context, input);
  if (!input.isLinkable || !needsSuffix) return path.bytes();
  const loader = requestedLoader(input.hostLoader, input.fileName);
  const filePath = pinned(concat(input.fileName, input.query));
  const collidesWithQuery = (prefixCount: usize): boolean => {
    const form = pinned(pathOfFormWithPrefixes(filePath.bytes(), loader, prefixCount));
    return maps.pathsWithQueries.has(form);
  };
  let prefixCount: usize = 0;
  while (collidesWithQuery(prefixCount)) {
    prefixCount++;
  }
  const buffer = pinned(pathOfFormWithPrefixes(path.bytes(), loader, prefixCount));
  return buffer.bytes();
}

export function computeNameOfThirdPartyFile(manifest: Pinned<Manifest>, kind: SourceKind): Bytes | null {
  if (kind.kind !== SourceKindTag.RuntimeModule) return null;
  const module = kind.value;
  const manifestModule = manifest.module(runtimeModuleRegistryId(module));
  if (manifestModule === null) return null;
  const file = manifestModule.path;
  if (file === null) return null;
  const name = stripPrefix(file, "thirdparty/");
  if (name === null) return null;
  const end = immutableLastIndexOfChar(name, ch(".")) ?? name.length;
  return kept(name.subarray(0, end));
}

export function computeNameOfModuleHeldInPart(manifest: Pinned<Manifest>, kind: SourceKind): Bytes | null {
  "use inline";
  if (kind.kind !== SourceKindTag.RuntimeModule) return null;
  const module = kind.value;
  const whole = manifest.moduleHeldInPart(runtimeModuleRegistryId(module));
  if (whole === null) return null;
  return computePathOfRuntimeModule(manifest, whole);
}

function computePathOfRuntimeModule(manifest: Pinned<Manifest>, id: u32): Bytes | null {
  const module = manifest.module(id);
  if (module === null) return null;
  const specifier = module.specifier;
  if (specifier === null) return null;
  const name = stripPrefix(specifier, "internal/");
  if (name !== null) {
    const buffer = pinned(concat(letters("internal:"), name));
    return buffer.bytes();
  }
  return kept(specifier);
}

function requestedLoader(hostLoader: HostLoader, fileName: Bytes): Loader {
  const loaderKind = hostLoaderKind(hostLoader);
  if (loaderKind !== null && loaderKind.kind === HostLoaderKindTag.Loader) return loaderKind.value;
  return loaderByName(fileName);
}

function isDataThatOnlyAnAttributeAsksFor(context: Pinned<PathContext>, input: Pinned<PathInput>): boolean {
  const kind = input.kind;
  const isData =
    kind.kind === SourceKindTag.Data ||
    (kind.kind === SourceKindTag.Program && scriptKindOf(requestedLoader(input.hostLoader, input.fileName)) === null);
  const isFileWithData = isData && input.pluginModule === null;
  if (!isFileWithData) return false;
  if (context.maps.entryPointIndexes.has(input.file)) return false;
  const requested = requestedLoader(input.hostLoader, input.fileName);
  const isOnlyForm = !context.maps.hasMultipleForms(input.canonicalPath);
  return !IS_DATA_THAT_ONLY_AN_ATTRIBUTE_ASKS_FOR_TABLE.some(x => {
    const loader = loaderByPath(context.loaders, input.fileName, x);
    return toHostLoader(loader, input.fileName) === input.hostLoader || (!context.runsInPlace && isOnlyForm && loader === requested);
  });
}

function pluginPublicPath(namespace: Bytes, path: Bytes): Buf {
  const publicPath = pinned(new Buf(namespace.length + 1 + path.length));
  for (const byte of namespace) {
    if (byte === ch(":")) publicPath.addShort(0x613325n, 3);
    else if (byte === ch("%")) publicPath.addShort(0x353225n, 3);
    else publicPath.push(byte);
  }
  publicPath.push(ch(":"));
  publicPath.add(path);
  return publicPath.moved();
}

export function computeProgramPath(
  runsInPlace: boolean,
  paths: PathOptions,
  levelsAboveRoot: usize,
  nativePath: Bytes,
  entryPointIndex: usize | null,
): Buf {
  if (runsInPlace) {
    const native = toNative(nativePath);
    const buf: Pinned<Buf> = native.kind === CowKind.Borrowed ? Buf.of(native.value) : native.value;
    return buf.moved();
  }
  if (entryPointIndex !== null) {
    const name = paths.entryPointNames.room[entryPointIndex];
    return computeModulePath(paths, levelsAboveRoot, name.bytes());
  }
  const relativePath = computeRelativePath(paths.rootDirectory.bytes(), nativePath);
  if (relativePath !== null) return computeModulePath(paths, levelsAboveRoot, relativePath.bytes());
  return computeModulePath(paths, levelsAboveRoot, nativePath);
}

export const FOLDER_ABOVE_ROOT: Bytes = bytesOf("_.._");

export function countFolders(directory: Bytes): usize {
  const isSeparator = (byte: u8): boolean => byte === ch("/");
  const folders = pinned(new Split<u8, Bytes>(directory, isSeparator, false));
  let count = 0;
  for (let next = folders.next_2(); next !== null; next = folders.next_2()) {
    if (next.length === 0) continue;
    count++;
  }
  return count;
}

export function countLevelsAbove(relativePath: Bytes): usize {
  const folders = split(relativePath, letters("/"));
  let count = 0;
  for (let next = folders.iteratorNext(); next !== null; next = folders.iteratorNext()) {
    if (!isText(next, "..")) break;
    count++;
  }
  return count;
}

function spellMountAboveRoot(root: Bytes): Bytes {
  "use inline";
  const folder = stripSuffix(root, "/") ?? root;
  const lastIndex = immutableLastIndexOfChar(folder, ch("/"));
  return root.subarray(0, lastIndex !== null ? lastIndex + 1 : 0);
}

export function spellFolderAboveRoot(root: Bytes, levelsAboveRoot: usize, level: usize): Buf {
  let start: Bytes;
  let folders: usize;
  if (level >= 1 && level <= levelsAboveRoot) {
    start = spellMountAboveRoot(root);
    folders = levelsAboveRoot + 1 - level;
  } else {
    start = root;
    folders = level;
  }
  const buffer = pinned(repeat(letters("_.._/"), folders));
  return concat(start, buffer.bytes());
}

export function withSeparatorsOfHost(nativePath: Bytes, isWindows: boolean): Buf {
  "use inline";
  const path = pinned(Buf.of(nativePath));
  if (isWindows) replaceCharInPlace(path.bytes(), ch("/"), ch("\\"));
  return path.moved();
}

export function computeDisplayPath(projectRoot: Bytes, nativePath: Bytes): Bytes {
  const areAbsolute = isAbsolute(projectRoot) && isAbsolute(nativePath);
  const relativePath = areAbsolute ? computeRelativePath(projectRoot, nativePath) : undefined;
  const relativePath2 = relativePath !== undefined ? relativePath : null;
  return relativePath2 !== null ? relativePath2.bytes() : kept(nativePath);
}

export function computeRelativePath(directory: Bytes, nativePath: Bytes): Pinned<Buf> | null {
  if (fitsPathBuffer(directory) && fitsPathBuffer(nativePath)) {
    const self = pinned(GenericPath.relative(directory, nativePath).intoPortable());
    return Buf.of(self.asSlice());
  }
  return null;
}

const MAX_NORMALIZATION_GROWTH: usize = 2;

function fitsPathBuffer(path: Bytes): boolean {
  return path.length + MAX_NORMALIZATION_GROWTH <= MAX_PATH_BYTES;
}

export function readPathAboveRoot(root: Bytes, levelsAboveRoot: usize, path: Bytes): [usize, Bytes] | null {
  const above = stripPrefixBytes(path, spellMountAboveRoot(root));
  if (above === null) return null;
  const folders = split(above, letters("/"));
  let count = 0;
  for (let next = folders.iteratorNext(); next !== null; next = folders.iteratorNext()) {
    if (!isSame(next, FOLDER_ABOVE_ROOT)) break;
    count++;
  }
  const spelled = Math.min(count, levelsAboveRoot + 1);
  const below = above.subarray(Math.min(above.length, 5 * spelled));
  return spelled > 0 && levelsAboveRoot > 0 ? [levelsAboveRoot + 1 - spelled, below] : null;
}

export function spellWithOtherLevels(root: Bytes, path: Bytes, levels: usize, otherLevels: usize): Buf {
  const pathAboveRoot = readPathAboveRoot(root, levels, path);
  if (pathAboveRoot === null) return Buf.of(path);
  const [level, below] = pathAboveRoot;
  const buffer = pinned(spellFolderAboveRoot(root, otherLevels, level));
  return concat(buffer.bytes(), below);
}

function computeModulePath(paths: PathOptions, levelsAboveRoot: usize, relativePath: Bytes): Buf {
  const level = countLevelsAbove(relativePath);
  const path = pinned(spellFolderAboveRoot(paths.modulePrefix.bytes(), levelsAboveRoot, level));
  appendSanitizedPath(path, relativePath.subarray(Math.min(relativePath.length, 3 * level)));
  return withSeparatorsOfHost(path.bytes(), startsWithText(paths.modulePrefix.bytes(), "B:/"));
}

function appendSanitizedPath(output: Pinned<Buf>, relativePath: Bytes): void {
  const iterator = split(relativePath, letters("/"));
  let count = 0;
  for (let segment = iterator.iteratorNext(); segment !== null; segment = iterator.iteratorNext()) {
    const i = count++;
    if (i > 0) output.push(ch("/"));
    const segment2 = isText(segment, "..") ? letters("_.._") : segment;
    output.add(segment2);
  }
}

function findFilesWithOnePublicPath(modules: Pinned<Vec<[FileId, ModulePaths]>>): [ModulePaths, ModulePaths] | null {
  const all = modules.all();
  const vec = pinned(new Vec<Bytes>());
  vec.reserve(all.length);
  for (const item of all) vec.push(item[1].publicPath);
  let paths = vec.all();
  const seen = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
  let found: boolean = true;
  for (;;) {
    const left = paths;
    if (left.length === 0) break;
    paths = subarray(left, 1);
    const path = left[0];
    if (!seen.insert(path)) {
      found = false;
      break;
    }
  }
  if (found) return null;
  sharedSortUnstableByKey<[FileId, ModulePaths], [Bytes, FileId]>(
    modules.all(),
    given => {
      const [file, paths] = given;
      return [paths.publicPath, file];
    },
    u8sAndFileIdCmpOrd2,
  );
  const modulePathss = modules.all();
  const modulesModulePathss = modules.all();
  const count = Math.min(modulePathss.length, modulesModulePathss.length - 1);
  let modulePaths: [[u32, ModulePaths], [u32, ModulePaths]] | null = null;
  for (let i = 0; i < count; i++) {
    const first = modulePathss[i];
    const second = modulesModulePathss[1 + i];
    if (isSame(first[1].publicPath, second[1].publicPath)) {
      modulePaths = [first, second];
      break;
    }
  }
  return modulePaths !== null ? [modulePaths[0][1], modulePaths[1][1]] : null;
}

export function findFolderNamedAsParentIsSpelled(paths: Lasting<[FileId, ModulePaths][]>): Pinned<DiagnosticsDiagnostic> | null {
  const filesWithOnePublicPath = findFilesWithOnePublicPath(vecOf(paths.slice()));
  if (filesWithOnePublicPath === null) return null;
  const [first, second] = filesWithOnePublicPath;
  const liesInSuchFolder = (paths: ModulePaths): boolean => {
    const iterator = split(paths.displayPath, letters("/"));
    let found: boolean = false;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (isText(next, "_.._")) {
        found = true;
        break;
      }
    }
    return found;
  };
  const diagnostic =
    liesInSuchFolder(first) || liesInSuchFolder(second)
      ? DiagnosticsDiagnostic.new(CodesCode.FolderNamedAsParentIsSpelled, null, [first.publicPath, first.displayPath, second.displayPath])
      : null;
  return diagnostic;
}

export function checkUniquePublicPathsOf(modules: Pinned<Vec<[FileId, ModulePaths]>>): void {
  const filesWithOnePublicPath = findFilesWithOnePublicPath(modules);
  if (filesWithOnePublicPath === null) return;
  const [first, second] = filesWithOnePublicPath;
  const all = pinned(new Buf());
  const bytess: Lasting<Bytes[]> = [
    letters("two modules have the path "),
    first.publicPath,
    letters(": "),
    first.displayPath,
    letters(", "),
    second.displayPath,
  ];
  for (const item of bytess) all.add(item);
  throw new ThrownInternalError(new InternalError(Stage.Load, all.moved()));
}
