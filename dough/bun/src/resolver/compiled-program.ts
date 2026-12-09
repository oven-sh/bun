"use on demand";
import { Buf, bytesOf32, concat, orderOfBytes, stripPrefix, stripPrefixBytes, stripSuffix } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, endsWith, endsWithText, isSame, isText, startsWith, startsWithText } from "../../rust/bytes.ts";
import { Ref, orderOf } from "../../rust/core.ts";
import { checkedAddUsize, checkedMulUsize } from "../../rust/integers.ts";
import { ThrownUsize, lastPositionFrom } from "../../rust/lists.ts";
import { makeOnce } from "../../rust/threads.ts";
import { Vec, isSameList, only, pinned, searchBy, sortPart } from "../../rust/vec.ts";
import { bitOf, catchUp, ch, i64, int, letters, load32, load64, subarray, wrapI64, wrapU64 } from "dough";
import { ImportKind } from "../ast/index.ts";
import { replaceChar } from "../bun-core/index.ts";
import { immutableLastIndexOfChar, indexOfAny, split } from "../bun-core/string/immutable.ts";
import { MAX_PATH_BYTES } from "../bun-core/util.ts";
import { RESOLVE_PACKAGE_AMONG_TABLE } from "../common/tables.ts";
import { cowDeref_U8s } from "../model/alloc/borrow.ts";
import { repeat } from "../model/alloc/slice.ts";
import { Split } from "../model/core/slice/iter.ts";
import { forEachModuleStartingWith, searchImage } from "../model/resolver/compiled-program.ts";
import { isBunStandaloneFilePath } from "../options-types/index.ts";
import { isAbsolute, isPackagePath, isSep, withoutNtPrefix, withoutTrailingSep } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import { toPortable } from "../paths/portable.ts";
import { Package, splitAtStar } from "./package-json.ts";
import { Resolver, WrittenIn, pathInNodeModules } from "./resolver.ts";

export class ImageFile implements Value {}

export class CompiledEntryPoint implements Value {
  constructor(
    readonly fileIndex: u32,
    readonly moduleId: u32,
    readonly sourcePath: Bytes,
    /** The key of the compiled module, which frames, `import.meta.path` and `Bun.main` show. */
    readonly modulePath: Bytes,
  ) {}
}

/** A name that leads to an entry point and is not the path of its file: the name of a package, a key of its `exports`, a folder whose `package.json` names its main file, or what the program writes where it starts a Worker. */
export class CompiledPackageName implements Value {
  constructor(
    /** The public path that the name would have as a file: `<folder>/node_modules/<name>`. That of a folder ends in `/`. */
    public path: Bytes,
    /** Indices into `entryPoints`: what `require` finds under the name, and what `import` finds. */
    readonly required: u32 | null,
    readonly imported: u32 | null,
    /** The name is that of a package with `exports`: below it only what is written down is found. */
    readonly hidesOtherPaths: boolean,
    /** The build asked for the name that way, and the `exports` of its package turned it away. */
    readonly isHiddenFromRequire: boolean,
    readonly isHiddenFromImport: boolean,
  ) {}
}

/** `packageNames::FurtherPackageName`, as the executable holds it. */
export class CompiledFurtherPackageName implements Value {
  constructor(
    public path: Bytes,
    readonly required: Bytes | null,
    readonly imported: Bytes | null,
    readonly hidesOtherPaths: boolean,
  ) {}
}

/** One target of a key of "paths" in a tsconfig.json, or its "baseUrl". */
export class CompiledPathAlias implements Value {
  constructor(
    /** The public path of the topmost folder that the tsconfig.json applies to. It applies below that folder too, down to a folder with aliases of its own. */
    readonly folder: Bytes,
    /** With at most one `*`. Empty: the tsconfig.json maps nothing. */
    readonly key: Bytes,
    /** A path relative to `folder`, with a `*` where the text that the key's `*` matched goes. */
    readonly target: Bytes,
    readonly isBaseUrl: boolean,
  ) {}
}

/** Names that are decoded when one is first looked up. */
export class NamesReadLater<T> implements Value {
  readonly namesAt: Inline<Lasting<(Lasting<T[]> | null)[]>, 1>;

  get names(): Lasting<T[]> | null {
    return this.namesAt[0];
  }

  set names(x: Lasting<T[]> | null) {
    this.namesAt[0] = x;
  }

  constructor(
    public encoded: Bytes,
    public entryPointCount: usize,
    public read: (a: Bytes, b: usize) => Lasting<T[]>,
    names: Lasting<T[]> | null,
  ) {
    this.namesAt = [names];
  }

  become(this: Pinned<NamesReadLater<T>>, other: NamesReadLater<T>): void {
    this.encoded = other.encoded;
    this.entryPointCount = other.entryPointCount;
    this.read = other.read;
    this.names = other.names;
  }

  moved(): NamesReadLater<T> {
    return new NamesReadLater<T>(this.encoded, this.entryPointCount, this.read, this.names);
  }

  /** Without `encoded` bytes there are no names. */
  static new<T>(encoded: Bytes, entryPointCount: usize, read: (a: Bytes, b: usize) => Lasting<T[]>): NamesReadLater<T> {
    return new NamesReadLater<T>(encoded, entryPointCount, read, /* names */ null);
  }

  isEmpty(this: Pinned<NamesReadLater<T>>): boolean {
    "use inline";
    const isSet = this.namesAt[0] !== null;
    catchUp();
    if (isSet) {
      const names = this.namesAt[0]!;
      return names.length === 0;
    }
    return this.encoded.length === 0;
  }

  static from<T>(names: Lasting<T[]>): NamesReadLater<T> {
    "use inline";
    const base = pinned(NamesReadLater.new(NOTHING, 0, (given: Bytes, given2: usize): Lasting<T[]> => []));
    return new NamesReadLater<T>(base.encoded, base.entryPointCount, base.read, names);
  }
}

/** `--aot-program-file`: the file stands where the executable would. */
export const FILE_IN_PLACE_OF_EXECUTABLE: Lasting<(FileInPlaceOfExecutable | null)[]> = only<FileInPlaceOfExecutable | null>(null);

export class FileInPlaceOfExecutable implements Value {
  constructor(readonly path: Bytes) {}
}

export class CompiledProgram implements Value {
  readonly moduleLookupAt: Inline<Lasting<(((a: Bytes) => Bytes | null) | null)[]>, 1>;

  get moduleLookup(): ((a: Bytes) => Bytes | null) | null {
    return this.moduleLookupAt[0];
  }

  set moduleLookup(x: ((a: Bytes) => Bytes | null) | null) {
    this.moduleLookupAt[0] = x;
  }

  readonly testOfPathStartsAt: Inline<Lasting<(((a: Bytes) => boolean) | null)[]>, 1>;

  get testOfPathStarts(): ((a: Bytes) => boolean) | null {
    return this.testOfPathStartsAt[0];
  }

  set testOfPathStarts(x: ((a: Bytes) => boolean) | null) {
    this.testOfPathStartsAt[0] = x;
  }

  readonly testOfNamesLeftOutsideAt: Inline<Lasting<(((a: Bytes, b: Bytes) => boolean) | null)[]>, 1>;

  get testOfNamesLeftOutside(): ((a: Bytes, b: Bytes) => boolean) | null {
    return this.testOfNamesLeftOutsideAt[0];
  }

  set testOfNamesLeftOutside(x: ((a: Bytes, b: Bytes) => boolean) | null) {
    this.testOfNamesLeftOutsideAt[0] = x;
  }

  readonly moduleListingAt: Inline<Lasting<(((a: Bytes, b: (a: Bytes) => boolean) => void) | null)[]>, 1>;

  get moduleListing(): ((a: Bytes, b: (a: Bytes) => boolean) => void) | null {
    return this.moduleListingAt[0];
  }

  set moduleListing(x: ((a: Bytes, b: (a: Bytes) => boolean) => void) | null) {
    this.moduleListingAt[0] = x;
  }

  readonly commonStartOfSourcePathsAt: Inline<Lasting<(Bytes | null | undefined)[]>, 1>;

  get commonStartOfSourcePaths(): Bytes | null | undefined {
    return this.commonStartOfSourcePathsAt[0];
  }

  set commonStartOfSourcePaths(x: Bytes | null | undefined) {
    this.commonStartOfSourcePathsAt[0] = x;
  }

  readonly foldersAboveRootWithCodeAt: Inline<Lasting<(Lasting<usize[]> | null)[]>, 1>;

  get foldersAboveRootWithCode(): Lasting<usize[]> | null {
    return this.foldersAboveRootWithCodeAt[0];
  }

  set foldersAboveRootWithCode(x: Lasting<usize[]> | null) {
    this.foldersAboveRootWithCodeAt[0] = x;
  }

  constructor(
    /** Every image of the executable, one behind the other. The first is that of the program the process starts with. */
    readonly image: Bytes,
    /** Ascending by `fileIndex`. */
    readonly entryPoints: Lasting<CompiledEntryPoint[]>,
    readonly preservesSourcePaths: boolean,
    /** Indices into `entryPoints`, ascending by `compareSourcePaths`. */
    readonly sourcePathOrder: Lasting<u32[]>,
    /** Ascending by `path`. */
    readonly packageNames: Inline<Pinned<NamesReadLater<Pinned<CompiledPackageName>>>>,
    /** Those of one folder are in the order of its tsconfig.json. */
    public pathAliases: Lasting<CompiledPathAlias[]>,
    /** Of an executable that loads code from disk: the root directory of the build, relative to the working directory of the build. */
    public rootBelowWorkingDirectory: Bytes | null,
    /** Where the root directory of the build lies, seen from the folder of the executable that the build wrote: `../src`. */
    public rootFromExecutable: Bytes | null,
    /** Of a program that holds `__dirname`, `__filename` or an answer of `require.resolve`: the root directory of the build, which those paths begin with. */
    public rootOnBuildMachine: Bytes | null,
    /** The paths below the root of the files given to `--asset` that their base names find too, each followed by a zero byte. */
    public assetsNamedAtRoot: Bytes,
    /** `encodeRefusedData`, one record after the other. */
    public refusedData: Bytes,
    /** `encodeFilesForFileSystemAlone` */
    public filesForFileSystemAlone: Bytes,
    /** Ascending by path. */
    readonly furtherPackageNames: Inline<Pinned<NamesReadLater<Pinned<CompiledFurtherPackageName>>>>,
    /** Built with `--aot-allow-code-from-disk`. Whether the program itself loads such code is the image's to say. */
    public allowsCodeFromDisk: boolean,
    /** The last folders of the root directory where the program writes a path that goes up out of them and comes back. */
    public rootFoldersSpelled: Bytes,
    /** How many folders above the root directory of the build the folder lies that `/$bunfs/_.._` stands for: one more than the highest file of the program. 0: no file lies above the root directory. */
    public levelsAboveRoot: usize,
    moduleLookup: ((a: Bytes) => Bytes | null) | null,
    testOfPathStarts: ((a: Bytes) => boolean) | null,
    testOfNamesLeftOutside: ((a: Bytes, b: Bytes) => boolean) | null,
    moduleListing: ((a: Bytes, b: (a: Bytes) => boolean) => void) | null,
    /** What every path that the executable answers for outside of its own root begins with; found by the graph at the first question. */
    commonStartOfSourcePaths: Bytes | null | undefined,
    /** `StandaloneModuleGraph.findFoldersAboveRootWithCode` */
    foldersAboveRootWithCode: Lasting<usize[]> | null,
  ) {
    this.moduleLookupAt = [moduleLookup];
    this.testOfPathStartsAt = [testOfPathStarts];
    this.testOfNamesLeftOutsideAt = [testOfNamesLeftOutside];
    this.moduleListingAt = [moduleListing];
    this.commonStartOfSourcePathsAt = [commonStartOfSourcePaths];
    this.foldersAboveRootWithCodeAt = [foldersAboveRootWithCode];
  }

  moved(): CompiledProgram {
    return new CompiledProgram(
      this.image,
      this.entryPoints,
      this.preservesSourcePaths,
      this.sourcePathOrder,
      this.packageNames.moved(),
      this.pathAliases,
      this.rootBelowWorkingDirectory,
      this.rootFromExecutable,
      this.rootOnBuildMachine,
      this.assetsNamedAtRoot,
      this.refusedData,
      this.filesForFileSystemAlone,
      this.furtherPackageNames.moved(),
      this.allowsCodeFromDisk,
      this.rootFoldersSpelled,
      this.levelsAboveRoot,
      this.moduleLookup,
      this.testOfPathStarts,
      this.testOfNamesLeftOutside,
      this.moduleListing,
      this.commonStartOfSourcePaths,
      this.foldersAboveRootWithCode,
    );
  }

  static new(
    image: Bytes,
    backingFile: ImageFile | null,
    entryPoints: Lasting<CompiledEntryPoint[]>,
    sourcePathOrder: Lasting<u32[]>,
    preservesSourcePaths: boolean,
  ): CompiledProgram {
    "use inline";
    return new CompiledProgram(
      image,
      entryPoints,
      preservesSourcePaths,
      sourcePathOrder,
      /* packageNames */ NamesReadLater.from([]),
      /* pathAliases */ [],
      /* rootBelowWorkingDirectory */ null,
      /* rootFromExecutable */ null,
      /* rootOnBuildMachine */ null,
      /* assetsNamedAtRoot */ NOTHING,
      /* refusedData */ NOTHING,
      /* filesForFileSystemAlone */ NOTHING,
      /* furtherPackageNames */ NamesReadLater.from([]),
      /* allowsCodeFromDisk */ false,
      /* rootFoldersSpelled */ NOTHING,
      /* levelsAboveRoot */ 0,
      /* moduleLookup */ null,
      /* testOfPathStarts */ null,
      /* testOfNamesLeftOutside */ null,
      /* moduleListing */ null,
      /* commonStartOfSourcePaths */ undefined,
      /* foldersAboveRootWithCode */ null,
    );
  }

  withPackageNamesReadLater(this: Pinned<CompiledProgram>, names: Pinned<NamesReadLater<Pinned<CompiledPackageName>>>): CompiledProgram {
    "use inline";
    this.packageNames.become(names);
    return this.moved();
  }

  withPathAliases(this: Pinned<CompiledProgram>, aliases: Lasting<CompiledPathAlias[]>): CompiledProgram {
    "use inline";
    this.pathAliases = aliases;
    return this.moved();
  }

  withRootBelowWorkingDirectory(this: Pinned<CompiledProgram>, root: Bytes | null): CompiledProgram {
    "use inline";
    this.rootBelowWorkingDirectory = root;
    return this.moved();
  }

  withCodeFromDisk(this: Pinned<CompiledProgram>, allowsCodeFromDisk: boolean): CompiledProgram {
    "use inline";
    this.allowsCodeFromDisk = allowsCodeFromDisk;
    return this.moved();
  }

  withPluginNamed(this: Pinned<CompiledProgram>, namesPlugin2: boolean): CompiledProgram {
    return this.moved();
  }

  withRootFoldersSpelled(this: Pinned<CompiledProgram>, folders: Bytes): CompiledProgram {
    "use inline";
    this.rootFoldersSpelled = folders;
    return this.moved();
  }

  withLevelsAboveRoot(this: Pinned<CompiledProgram>, levels: usize): CompiledProgram {
    "use inline";
    this.levelsAboveRoot = levels;
    return this.moved();
  }

  /** `joinPublicPath` in this executable. */
  joinPublicPath(this: Pinned<CompiledProgram>, publicRoot: Bytes, sourceDir: Bytes, specifier: Bytes): Pinned<Buf> | null {
    "use inline";
    return joinPublicPath(publicRoot, this.levelsAboveRoot, sourceDir, specifier);
  }

  /** The key under which an asset is mounted. `path` leads to it from the root directory. */
  joinPublicAssetPath(this: Pinned<CompiledProgram>, publicRoot: Bytes, path: Bytes): Pinned<Buf> | null {
    return this.joinPublicPath(publicRoot, publicRoot, path);
  }

  withFurtherPackageNames(
    this: Pinned<CompiledProgram>,
    names: Pinned<NamesReadLater<Pinned<CompiledFurtherPackageName>>>,
  ): CompiledProgram {
    "use inline";
    this.furtherPackageNames.become(names);
    return this.moved();
  }

  withRootFromExecutable(this: Pinned<CompiledProgram>, root: Bytes | null): CompiledProgram {
    "use inline";
    this.rootFromExecutable = root;
    return this.moved();
  }

  withRootOnBuildMachine(this: Pinned<CompiledProgram>, root: Bytes | null): CompiledProgram {
    "use inline";
    this.rootOnBuildMachine = root;
    return this.moved();
  }

  withAssetsNamedAtRoot(this: Pinned<CompiledProgram>, paths: Bytes): CompiledProgram {
    "use inline";
    this.assetsNamedAtRoot = paths;
    return this.moved();
  }

  withRefusedData(this: Pinned<CompiledProgram>, records: Bytes): CompiledProgram {
    "use inline";
    this.refusedData = records;
    return this.moved();
  }

  withFilesForFileSystemAlone(this: Pinned<CompiledProgram>, records: Bytes): CompiledProgram {
    "use inline";
    this.filesForFileSystemAlone = records;
    return this.moved();
  }

  /** What the build laid at `pathBelowRoot` for `node:fs` to find, where nobody embedded it. */
  findForFileSystemAlone(this: Pinned<CompiledProgram>, pathBelowRoot: Bytes): FoundForFileSystemAlone | null {
    return findForFileSystemAlone(this.filesForFileSystemAlone, pathBelowRoot);
  }

  withLoadersGivenToBuild(this: Pinned<CompiledProgram>, loaders: Bytes): CompiledProgram {
    return this.moved();
  }

  /** `path`: that of the module that stands for the file. */
  findRefusedData(this: Pinned<CompiledProgram>, path: Bytes): RefusedData | null {
    let rest = this.refusedData;
    while (rest.length !== 0) {
      const ref = new Ref<Bytes>(rest);
      const result = readRefusedData(ref);
      rest = ref.value;
      if (result === null) return null;
      const [of, refused] = result;
      if (isSame(of, path)) return refused;
    }
    return null;
  }

  holdsRefusedDataStartingWith(this: Pinned<CompiledProgram>, start: Bytes): boolean {
    let rest = this.refusedData;
    while (rest.length !== 0) {
      const ref = new Ref<Bytes>(rest);
      const result = readRefusedData(ref);
      rest = ref.value;
      if (result !== null) {
        const of = result[0];
        if (startsWith(of, start)) return true;
      }
      if (result === null) return false;
    }
    return false;
  }

  /** The path under which the executable knows `path`, a file or a folder of the machine that built it. */
  publicPathOfSource(this: Pinned<CompiledProgram>, publicRoot: Bytes, path: Bytes): Pinned<Buf> | null {
    const root = this.rootOnBuildMachine;
    if (root === null) return null;
    if (!isAbsolute(path) || isBunStandaloneFilePath(path)) return null;
    const self = pinned(GenericPath.relative(root, path));
    const belowRoot = pinned(concat(letters("./"), self.asSlice()));
    return this.joinPublicPath(publicRoot, publicRoot, belowRoot.bytes());
  }

  /** Where the root directory lies below the folder of this executable, wherever it is installed. */
  rootBesideExecutable(this: Pinned<CompiledProgram>, executable: Bytes): Pinned<Buf> | null {
    const root = this.rootFromExecutable;
    if (root === null) return null;
    const self = pinned(GenericPath.resolve([executable, letters(".."), root]));
    return Buf.of(self.asSlice());
  }

  knowsRootOnDisk(this: Pinned<CompiledProgram>): boolean {
    return this.rootBelowWorkingDirectory !== null;
  }

  /** The folder on disk that stands for the root directory of the build. */
  rootOnDisk(this: Pinned<CompiledProgram>, workingDirectory: Bytes): Pinned<Buf> | null {
    const root = this.rootBelowWorkingDirectory;
    if (root === null) return null;
    const self = pinned(GenericPath.resolve([workingDirectory, root]));
    return Buf.of(self.asSlice());
  }

  /** Code that the executable loads from disk finds a package where `bun run` finds it, on disk, also one that was compiled in: a second instance. */
  leavesPackageToDisk(this: Pinned<CompiledProgram>, publicRoot: Bytes, sourceDir: Bytes, specifier: Bytes): boolean {
    return this.allowsCodeFromDisk && this.looksForPackageFromDisk(publicRoot, sourceDir, specifier);
  }

  /** No compiled file lies in `sourceDir` or below it: the build never asked what is found from there. */
  looksForPackageFromDisk(this: Pinned<CompiledProgram>, publicRoot: Bytes, sourceDir: Bytes, specifier: Bytes): boolean {
    if (!(!this.preservesSourcePaths && isPackagePath(specifier) && isAbsolute(sourceDir) && !isBunStandaloneFilePath(sourceDir)))
      return false;
    const publicPathOfSource = this.publicPathOfSource(publicRoot, sourceDir);
    return publicPathOfSource === null || !this.holdsModuleBelow(publicPathOfSource.bytes());
  }

  /** Calls `each` with the path of every compiled file below `directory`, which is written with forward slashes and without one at its end, until `each` answers false. The paths have forward slashes. */
  forEachModuleBelow(this: Pinned<CompiledProgram>, directory: Bytes, each: (a: Bytes) => boolean): void {
    forEachModuleStartingWith(this, concat(directory, letters("/")), each);
  }

  holdsModuleBelow(this: Pinned<CompiledProgram>, directory: Bytes): boolean {
    "use inline";
    let holdsOne: boolean = false;
    this.forEachModuleBelow(directory, given => {
      holdsOne = true;
      return false;
    });
    return holdsOne;
  }

  /** `path` has forward slashes. */
  holdsModuleAt(this: Pinned<CompiledProgram>, path: Bytes): boolean {
    let isFirst: boolean = false;
    // The paths come in their order, so the path itself comes in front of all that it begins.
    forEachModuleStartingWith(this, Buf.of(path), first => {
      isFirst = isSame(first, path);
      return false;
    });
    return isFirst;
  }

  entryPointByModulePath(this: Pinned<CompiledProgram>, path: Bytes): CompiledEntryPoint | null {
    return this.entryPoints.find(item => compareSourcePaths(item.modulePath, path) === 0) ?? null;
  }

  /** The public path of the compiled module that `specifier` names when imported from `sourceDir`. */
  resolveModule(
    this: Pinned<CompiledProgram>,
    publicRoot: Bytes,
    sourceDir: Bytes,
    specifier: Bytes,
    isRequire: boolean,
    search: ExtensionSearch,
  ): Bytes | null {
    const image = searchImage<Bytes | null, Bytes | null | undefined>(this, lookup =>
      this.resolveModuleAmong(lookup, publicRoot, sourceDir, specifier, isRequire, search),
    );
    if (image === undefined) return null;
    return image;
  }

  resolveModuleAmong(
    this: Pinned<CompiledProgram>,
    lookup: (a: Bytes) => Bytes | null,
    publicRoot: Bytes,
    sourceDir: Bytes,
    specifier: Bytes,
    isRequire: boolean,
    search: ExtensionSearch,
  ): Bytes | null {
    if (this.preservesSourcePaths) return null;
    const path = this.joinPublicPath(publicRoot, sourceDir, specifier);
    if (path === null) return null;
    const how = new HowNamed(Resolver.importPathNamesDirectory(specifier), isRequire);
    return this.findFileOrDirectory(path.bytes(), how, search, lookup);
  }

  /** Whether `bun run` finds under `specifier` a file that the executable does not hold, where the executable would find another. */
  leadsOutside(this: Pinned<CompiledProgram>, publicRoot: Bytes, sourceDir: Bytes, specifier: Bytes, isRequire: boolean): boolean {
    const how = new HowNamed(Resolver.importPathNamesDirectory(specifier), isRequire);
    if (this.preservesSourcePaths) return false;
    const joinPublicPath = this.joinPublicPath(publicRoot, sourceDir, specifier);
    return joinPublicPath !== null && this.isMarkedAsLeadingOutside(joinPublicPath.bytes(), how);
  }

  isMarkedAsLeadingOutside(this: Pinned<CompiledProgram>, path: Bytes, how: HowNamed): boolean {
    const mark = how.namesDirectory ? LEADS_OUTSIDE_AS_FOLDER : LEADS_OUTSIDE;
    return !this.packageNames.isEmpty() && this.isHiddenName(concat(path, mark).bytes(), how.isRequire);
  }

  /** Removes `..` steps that the next name undoes: `../app/note.txt` is `note.txt` in the root directory `app`. */
  cancelRootFolders(this: Pinned<CompiledProgram>, parts: Lasting<Bytes[]>): Vec<Bytes> {
    const folders = pinned(splitPath(this.rootFoldersSpelled));
    const folders2 = pinned(new Vec<Bytes>());
    for (let next = folders.next_2(); next !== null; next = folders.next_2()) folders2.push(next);
    let above: usize = countLevelsAboveRoot(parts);
    let rest = subarray(parts, above);
    while (above > 0) {
      if (folders2.length < above) break;
      const at = folders2.length - above;
      if (!(rest.length > 0 && isSame(rest[0], folders2.room[at]))) break;
      above--;
      rest = subarray(rest, 1);
    }
    const vec = pinned(new Vec<Bytes>());
    vec.add(subarray(parts, 0, above));
    vec.add(rest);
    return vec.moved();
  }

  /** `joinPublicPath` of a path that `node:fs` is given. */
  joinPublicFilePath(this: Pinned<CompiledProgram>, publicRoot: Bytes, path: Bytes): Pinned<Buf> | null {
    const levels = this.levelsAboveRoot;
    const parts2 = joinBelowPublicRoot(publicRoot, levels, publicRoot, path);
    if (parts2 === null) return null;
    const parts = pinned(this.cancelRootFolders(parts2.all()));
    return spellPublicPath(publicRoot, levels, parts.all());
  }

  /** The compiled module that `specifier` names by going up out of the root directory and coming back through its folders. */
  resolveModuleThroughRootFolders(
    this: Pinned<CompiledProgram>,
    publicRoot: Bytes,
    sourceDir: Bytes,
    specifier: Bytes,
    isRequire: boolean,
    search: ExtensionSearch,
  ): Bytes | null {
    if (this.rootFoldersSpelled.length === 0) return null;
    const levels = this.levelsAboveRoot;
    const parts = joinBelowPublicRoot(publicRoot, levels, sourceDir, specifier);
    if (parts === null) return null;
    const above = countLevelsAboveRoot(parts.all());
    const iterator = pinned(splitPath(this.rootFoldersSpelled));
    const folders = pinned(new Vec<Bytes>());
    for (let next = iterator.next_2(); next !== null; next = iterator.next_2()) folders.push(next);
    if (folders.length < above) return null;
    const spelled = subarray(folders.room, folders.length - above, folders.length);
    if (above === 0) return null;
    const to = above * 2;
    if (!(above <= to && to <= parts.length)) return null;
    if (!isSameList(subarray(parts.room, above, to), spelled, (x, y) => isSame(x, y))) return null;
    const buf = pinned(new Buf());
    let isFirst = true;
    const from = above * 2;
    for (let i = from; i < parts.length; i++) {
      if (!isFirst) buf.push(ch("/"));
      isFirst = false;
      buf.add(parts.room[i]);
    }
    const path = pinned(concat(publicRoot, buf.bytes()));
    const how = new HowNamed(Resolver.importPathNamesDirectory(specifier), isRequire);
    const image = searchImage<Bytes | null, Bytes | null | undefined>(this, lookup =>
      this.findFileOrDirectory(path.bytes(), how, search, lookup),
    );
    if (image === undefined) return null;
    return image;
  }

  /** The public path of the compiled module whose source is the file on disk that `specifier` names from `sourceDir`. */
  resolveModuleOnDisk(
    this: Pinned<CompiledProgram>,
    publicRoot: Bytes,
    sourceDir: Bytes,
    specifier: Bytes,
    isRequire: boolean,
    search: ExtensionSearch,
  ): Bytes | null {
    const base = isRelativeSpecifier(specifier) ? sourceDir : specifier;
    if (!isAbsolute(base) || isBunStandaloneFilePath(base)) return null;
    const file = pinned(GenericPath.resolve([sourceDir, specifier]));
    const path = this.publicPathOfSource(publicRoot, file.asSlice());
    if (path === null) return null;
    const how = new HowNamed(Resolver.importPathNamesDirectory(specifier), isRequire);
    const image = searchImage<Bytes | null, Bytes | null | undefined>(this, lookup =>
      this.findFileOrDirectory(path.bytes(), how, search, lookup),
    );
    if (image === undefined) return null;
    return image;
  }

  /** `Some(None)`: the build wrote the name down, and loaded that way it leads to no entry point. */
  findPackageName(this: Pinned<CompiledProgram>, path: Bytes, isRequire: boolean): Bytes | null | undefined {
    makeOnce(this.packageNames.namesAt, 0, () => {
      const encoded = this.packageNames.encoded;
      return encoded.length === 0 ? [] : this.packageNames.read(encoded, this.packageNames.entryPointCount);
    });
    catchUp();
    const position = searchBy(this.packageNames.namesAt[0]!, x => orderOfBytes(x.path, path));
    if (!!(position instanceof ThrownUsize)) {
      const further = this.furtherPackageNames;
      makeOnce(further.namesAt, 0, () => {
        const encoded = further.encoded;
        return encoded.length === 0 ? [] : further.read(encoded, further.entryPointCount);
      });
      catchUp();
      const position2 = searchBy(further.namesAt[0]!, x => orderOfBytes(x.path, path));
      if (!!(position2 instanceof ThrownUsize)) return undefined;
      makeOnce(further.namesAt, 0, () => {
        const encoded = further.encoded;
        return encoded.length === 0 ? [] : further.read(encoded, further.entryPointCount);
      });
      catchUp();
      const name = further.namesAt[0]![position2];
      return isRequire ? name.required : name.imported;
    }
    makeOnce(this.packageNames.namesAt, 0, () => {
      const encoded = this.packageNames.encoded;
      return encoded.length === 0 ? [] : this.packageNames.read(encoded, this.packageNames.entryPointCount);
    });
    catchUp();
    const name = this.packageNames.namesAt[0]![position];
    const entryPoint = isRequire ? name.required : name.imported;
    return entryPoint !== null ? this.entryPoints[entryPoint].modulePath : null;
  }

  findNameThatBuildFollowed(
    this: Pinned<CompiledProgram>,
    publicRoot: Bytes,
    sourceDir: Bytes,
    specifier: Bytes,
    isRequire: boolean,
  ): Bytes | null {
    const folder = this.joinPublicPath(publicRoot, sourceDir, letters("."));
    if (folder === null) return null;
    const packageName = this.findPackageName(concat(folder.bytes(), letters("//"), specifier).bytes(), isRequire);
    if (packageName === undefined) return null;
    return packageName;
  }

  /** The order of `bun run`: the file as spelled, with each extension, with a TypeScript extension in place of the written one, then the directory: the main file that its `package.json` names, then its index file. No extension is added to a name that was written as that of a directory, like `./a/`. */
  findFileOrDirectory(
    this: Pinned<CompiledProgram>,
    path: Bytes,
    how: HowNamed,
    search: ExtensionSearch,
    lookup: (a: Bytes) => Bytes | null,
  ): Bytes | null {
    if (this.isMarkedAsLeadingOutside(path, how)) return null;
    const file = findFile(path, how.namesDirectory, search, lookup);
    if (file !== null) return file;
    const listed = this.findPackageName(concat(path, letters("/")).bytes(), how.isRequire);
    if (listed !== undefined) return listed;
    // A program that runs in place has the paths of the host.
    const index = letters("/index");
    return findWithExtensions(concat(path, index).bytes(), search, lookup);
  }

  hidesOtherPaths(this: Pinned<CompiledProgram>, package_: Bytes): boolean {
    makeOnce(this.packageNames.namesAt, 0, () => {
      const encoded = this.packageNames.encoded;
      return encoded.length === 0 ? [] : this.packageNames.read(encoded, this.packageNames.entryPointCount);
    });
    catchUp();
    const position = searchBy(this.packageNames.namesAt[0]!, x => orderOfBytes(x.path, package_));
    const further = this.furtherPackageNames;
    if (!(position instanceof ThrownUsize)) {
      makeOnce(this.packageNames.namesAt, 0, () => {
        const encoded = this.packageNames.encoded;
        return encoded.length === 0 ? [] : this.packageNames.read(encoded, this.packageNames.entryPointCount);
      });
      catchUp();
      if (this.packageNames.namesAt[0]![position].hidesOtherPaths) return true;
    }
    makeOnce(further.namesAt, 0, () => {
      const encoded = further.encoded;
      return encoded.length === 0 ? [] : further.read(encoded, further.entryPointCount);
    });
    catchUp();
    const result = searchBy(further.namesAt[0]!, x => orderOfBytes(x.path, package_));
    if (!(result instanceof ThrownUsize)) {
      makeOnce(further.namesAt, 0, () => {
        const encoded = further.encoded;
        return encoded.length === 0 ? [] : further.read(encoded, further.entryPointCount);
      });
      catchUp();
      return further.namesAt[0]![result].hidesOtherPaths;
    }
    return false;
  }

  isHiddenName(this: Pinned<CompiledProgram>, path: Bytes, isRequire: boolean): boolean {
    makeOnce(this.packageNames.namesAt, 0, () => {
      const encoded = this.packageNames.encoded;
      return encoded.length === 0 ? [] : this.packageNames.read(encoded, this.packageNames.entryPointCount);
    });
    catchUp();
    const position = searchBy(this.packageNames.namesAt[0]!, x => orderOfBytes(x.path, path));
    if (!(position instanceof ThrownUsize)) {
      if (isRequire) {
        makeOnce(this.packageNames.namesAt, 0, () => {
          const encoded = this.packageNames.encoded;
          return encoded.length === 0 ? [] : this.packageNames.read(encoded, this.packageNames.entryPointCount);
        });
        catchUp();
        return this.packageNames.namesAt[0]![position].isHiddenFromRequire;
      }
      makeOnce(this.packageNames.namesAt, 0, () => {
        const encoded = this.packageNames.encoded;
        return encoded.length === 0 ? [] : this.packageNames.read(encoded, this.packageNames.entryPointCount);
      });
      catchUp();
      return this.packageNames.namesAt[0]![position].isHiddenFromImport;
    }
    return false;
  }

  /** What "paths" and "baseUrl" of the tsconfig.json that applies in `sourceDir` map a bare `specifier` to, in the order of `Resolver.matchTsconfigPaths`. */
  resolvePathAlias(
    this: Pinned<CompiledProgram>,
    lookup: (a: Bytes) => Bytes | null,
    publicRoot: Bytes,
    sourceDir: Bytes,
    specifier: Bytes,
    isRequire: boolean,
    search: ExtensionSearch,
  ): Bytes | null {
    const sourceDir2 = withoutTrailingSep(sourceDir);
    const all = this.pathAliases;
    let best: Bytes | null = null;
    let top: usize | null = null;
    for (const item of all) {
      if (!(compareSourcePaths(sourceDir2, item.folder) === 0 || isInDirectory(sourceDir2, item.folder))) continue;
      const key = item.folder.length;
      if (top === null || orderOf(key, top) >= 0) {
        best = item.folder;
        top = key;
      }
    }
    const folder = best;
    if (folder === null) return null;
    // The build writes down no tsconfig.json of a package.
    const iterator = pinned(splitPath(sourceDir2.subarray(folder.length)));
    let holds: boolean = false;
    for (let next = iterator.next_2(); next !== null; next = iterator.next_2()) {
      if (isText(next, "node_modules")) {
        holds = true;
        break;
      }
    }
    if (holds) return null;
    const find = (alias: CompiledPathAlias, matched: Bytes): Bytes | null => {
      const matched2 = replaceChar(matched, ch("\\"), ch("/"));
      const parts = splitAtStar(alias.target);
      const target: Pinned<Buf> = parts !== null ? concat(parts[0], cowDeref_U8s(matched2), parts[1]) : Buf.of(alias.target);
      const how = new HowNamed(Resolver.importPathNamesDirectory(target.bytes()), isRequire);
      const path = this.joinPublicPath(publicRoot, folder, target.bytes());
      if (path === null) return null;
      return this.findFileOrDirectory(path.bytes(), how, search, lookup);
    };
    const pathAliases = this.pathAliases;
    let bytes: Bytes | null = null;
    for (const pathAliase of pathAliases) {
      if (!isSame(pathAliase.folder, folder)) continue;
      if (pathAliase.isBaseUrl) continue;
      if (!isSame(pathAliase.key, specifier)) continue;
      const bytes2 = find(pathAliase, NOTHING);
      if (bytes2 === null) continue;
      bytes = bytes2;
      break;
    }
    const found = bytes;
    if (found !== null) return found;
    // Only the key with the longest text before its `*` counts, and of several the first with the longest text after it.
    let longest: [Bytes, Bytes] | null = null;
    for (const pathAliase of this.pathAliases) {
      if (!isSame(pathAliase.folder, folder)) continue;
      if (pathAliase.isBaseUrl) continue;
      const f = (alias: CompiledPathAlias): [Bytes, Bytes] | null => {
        const parts = splitAtStar(alias.key);
        if (parts === null) return null;
        const [start, end] = parts;
        const matches = specifier.length >= start.length + end.length && startsWith(specifier, start) && endsWith(specifier, end);
        return matches ? [start, end] : null;
      };
      const pathAliaseF = f(pathAliase);
      if (pathAliaseF === null) continue;
      const [start, end] = pathAliaseF;
      let holds: boolean;
      if (longest !== null) {
        const x = longest[0].length;
        const it2 = longest[1].length;
        holds = (orderOf(start.length, x) || orderOf(end.length, it2)) > 0;
      } else {
        holds = true;
      }
      if (holds) longest = [start, end];
    }
    if (longest !== null) {
      const [start, end] = longest;
      const matched = specifier.subarray(start.length, specifier.length - end.length);
      const pathAliases = this.pathAliases;
      let bytes: Bytes | null = null;
      for (const pathAliase of pathAliases) {
        if (!isSame(pathAliase.folder, folder)) continue;
        if (pathAliase.isBaseUrl) continue;
        const parts = splitAtStar(pathAliase.key);
        if (!(parts !== null && isSame(parts[0], start) && isSame(parts[1], end))) continue;
        const bytes2 = find(pathAliase, matched);
        if (bytes2 === null) continue;
        bytes = bytes2;
        break;
      }
      if (bytes !== null) return bytes;
    }
    const pathAliases2 = this.pathAliases;
    const vec = pinned(new Vec<CompiledPathAlias>());
    for (const item of pathAliases2) {
      if (!isSame(item.folder, folder)) continue;
      vec.push(item);
    }
    let left = vec.all();
    let bytes2: Bytes | null = null;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const item = left2[0];
      if (!item.isBaseUrl) continue;
      const bytes = find(item, specifier);
      if (bytes !== null) {
        bytes2 = bytes;
        break;
      }
    }
    return bytes2;
  }

  /** The public path of the compiled module that a bare `specifier` names when loaded from `sourceDir`. */
  resolvePackage(
    this: Pinned<CompiledProgram>,
    publicRoot: Bytes,
    sourceDir: Bytes,
    specifier: Bytes,
    isRequire: boolean,
    search: ExtensionSearch,
  ): PackageLookup {
    const found = searchImage<PackageLookup, PackageLookup | null>(this, lookup =>
      this.resolvePackageAmong(lookup, publicRoot, sourceDir, specifier, isRequire, search),
    );
    return found ?? { kind: PackageLookupKind.Unknown };
  }

  resolvePackageAmong(
    this: Pinned<CompiledProgram>,
    lookup: (a: Bytes) => Bytes | null,
    publicRoot: Bytes,
    sourceDir: Bytes,
    specifier: Bytes,
    isRequire: boolean,
    search: ExtensionSearch,
  ): PackageLookup {
    if (this.preservesSourcePaths || specifier.length === 0 || !isPackagePath(specifier) || !isBunStandaloneFilePath(sourceDir)) {
      return { kind: PackageLookupKind.Unknown };
    }
    const alias = this.resolvePathAlias(lookup, publicRoot, sourceDir, specifier, isRequire, search);
    if (alias !== null) return { kind: PackageLookupKind.Found, value: alias };
    const kind = isRequire ? ImportKind.Require : ImportKind.Stmt;
    const asPath = cowDeref_U8s(pathInNodeModules(specifier, kind, WrittenIn.Code));
    const how = new HowNamed(endsWith(asPath, RESOLVE_PACKAGE_AMONG_TABLE), isRequire);
    const package_ = findNameOfPackageWithExports(specifier);
    const levels = this.levelsAboveRoot;
    const folders = segmentsBelowPublicRoot(publicRoot, levels, sourceDir, NOTHING);
    if (folders === null) return { kind: PackageLookupKind.Unknown };
    makeOnce(this.packageNames.namesAt, 0, () => {
      const encoded = this.packageNames.encoded;
      return encoded.length === 0 ? [] : this.packageNames.read(encoded, this.packageNames.entryPointCount);
    });
    catchUp();
    const all = this.packageNames.namesAt[0]!;
    makeOnce(this.furtherPackageNames.namesAt, 0, () => {
      const encoded = this.furtherPackageNames.encoded;
      return encoded.length === 0 ? [] : this.furtherPackageNames.read(encoded, this.furtherPackageNames.entryPointCount);
    });
    catchUp();
    const compiledFurtherPackageNames = this.furtherPackageNames.namesAt[0]!;
    let best: usize | null = null;
    let top: usize | null = null;
    for (const item of all) {
      const belowRoot = pinned(splitPath(stripPrefixBytes(item.path, publicRoot) ?? NOTHING));
      let count = 0;
      for (let next = belowRoot.next_2(); next !== null; next = belowRoot.next_2()) {
        if (!isSame(next, PARENT_OF_ROOT)) break;
        count++;
      }
      if (top === null || orderOf(count, top) >= 0) {
        best = count;
        top = count;
      }
    }
    for (const compiledFurtherPackageName of compiledFurtherPackageNames) {
      const belowRoot = pinned(splitPath(stripPrefixBytes(compiledFurtherPackageName.path, publicRoot) ?? NOTHING));
      let count = 0;
      for (let next = belowRoot.next_2(); next !== null; next = belowRoot.next_2()) {
        if (!isSame(next, PARENT_OF_ROOT)) break;
        count++;
      }
      if (top === null || orderOf(count, top) >= 0) {
        best = count;
        top = count;
      }
    }
    const highest = Math.max(best ?? 0, levels);
    for (;;) {
      if (!(folders.length > 0 && isText(folders.room[folders.length - 1], "node_modules"))) {
        const segments = pinned(folders.clone());
        segments.push(letters("node_modules"));
        const nodeModules = pinned(spellPublicPath(publicRoot, levels, segments.all()));
        nodeModules.push(ch("/"));
        if (this.isHiddenName(concat(nodeModules.bytes(), specifier).bytes(), isRequire)) return { kind: PackageLookupKind.Hidden };
        if (package_ !== null && this.hidesOtherPaths(concat(nodeModules.bytes(), package_).bytes())) {
          // A key of `exports` is compared as it is written, and none is written down with a separator at its end.
          const listed = endsWithText(specifier, "/")
            ? undefined
            : this.findPackageName(concat(nodeModules.bytes(), specifier).bytes(), isRequire);
          if (listed !== undefined && listed !== null) return { kind: PackageLookupKind.Found, value: listed };
          if (listed !== undefined && listed === null) return { kind: PackageLookupKind.Unknown };
          if (listed === undefined && isText(specifier.subarray(package_.length), "/package.json")) {
            return { kind: PackageLookupKind.Unknown };
          }
          return { kind: PackageLookupKind.Hidden };
        }
        pushSegments(segments, splitPath(asPath));
        const path = pinned(spellPublicPath(publicRoot, levels, segments.all()));
        const folder = how.namesDirectory ? this.findPackageName(concat(path.bytes(), letters("/")).bytes(), isRequire) : undefined;
        const listed = folder !== undefined ? folder : this.findPackageName(path.bytes(), isRequire);
        if (listed !== undefined) {
          return listed !== null ? { kind: PackageLookupKind.Found, value: listed } : { kind: PackageLookupKind.Unknown };
        }
        const found = this.findFileOrDirectory(path.bytes(), how, search, lookup);
        if (found !== null) return { kind: PackageLookupKind.Found, value: found };
        // The build asked where the name of the package leads from here. Where a path below it leads it did not ask: the nearer copy may hold it.
        if (package_ !== null) {
          const mark = pinned(concat(nodeModules.bytes(), package_, ENDS_SEARCH));
          const x = specifier.subarray(package_.length);
          const isNameOfPackage = x.length === 0 || (x.length === 1 && x[0] === ch("/"));
          if (
            isNameOfPackage && !this.allowsCodeFromDisk
              ? this.isHiddenName(mark.bytes(), isRequire)
              : this.findPackageName(mark.bytes(), isRequire) !== undefined
          ) {
            return { kind: PackageLookupKind.Unknown };
          }
        }
      }
      // A package above the root directory of the build need not hold a file of the program.
      const bytess: Lasting<Bytes[]> = [letters("..")];
      for (const segment of bytess) {
        if (!(segment.length === 0 || (segment.length === 1 && segment[0] === ch(".")))) {
          if (isText(segment, "..")) {
            if (folders.length > 0) {
              const last = folders.room[folders.length - 1];
              if (!isText(last, "..")) {
                if (folders.length > 0) folders.pop();
                continue;
              }
            }
            folders.push(letters(".."));
          } else {
            folders.push(segment);
          }
        }
      }
      if (countLevelsAboveRoot(folders.all()) > highest) return { kind: PackageLookupKind.Unknown };
    }
  }

  /** In a program that runs in place: the compiled module at `path`, an absolute path, found as `bun run` finds a file. */
  resolveModuleAtSourcePath(this: Pinned<CompiledProgram>, path: Bytes, how: HowNamed, search: ExtensionSearch): Bytes | null {
    if (!this.preservesSourcePaths) return null;
    const image = searchImage<Bytes | null, Bytes | null | undefined>(this, lookup => this.findFileOrDirectory(path, how, search, lookup));
    if (image === undefined) return null;
    return image;
  }

  /** The entry point that a Worker starts from when it is given `specifier`, whichever program of the executable begins there. It is found as `bun run` finds the file from the root directory of the build: a name without `./` in front leads to a package, else to a file. */
  resolveEntryPoint(
    this: Pinned<CompiledProgram>,
    publicRoot: Bytes,
    specifier: Bytes,
    search: ExtensionSearch,
  ): CompiledEntryPoint | null {
    // `new Worker(__filename)`
    const knownToProgram = this.publicPathOfSource(publicRoot, specifier);
    const specifier2: Bytes = knownToProgram !== null ? knownToProgram.bytes() : specifier;
    const lookup = (path: Bytes): Bytes | null => {
      const entryPoint = this.entryPointByModulePath(path);
      if (entryPoint === null) return null;
      return entryPoint.modulePath;
    };
    if (isPackagePath(specifier2)) {
      const belowNodeModules = pinned(concat(letters("./node_modules/"), specifier2));
      const found = this.entryPointFromWorkingDirectory(publicRoot, belowNodeModules.bytes());
      if (found !== null) return found;
    }
    const package_ = this.resolvePackageAmong(lookup, publicRoot, publicRoot, specifier2, false, search);
    let module: Bytes | null;
    switch (package_.kind) {
      case PackageLookupKind.Found:
        module = package_.value;
        break;
      case PackageLookupKind.Hidden:
        module = null;
        break;
      case PackageLookupKind.Unknown: {
        if (isPackagePath(specifier2)) {
          const f = (specifier: Bytes): Bytes | null => {
            const namesDirectory = Resolver.importPathNamesDirectory(specifier);
            const path = this.joinPublicPath(publicRoot, publicRoot, specifier);
            if (path === null) {
              // `..` has left nothing of the root in a path that began there. The build wrote down what it leads to.
              const written = toPortable(specifier);
              const packageName = this.findPackageName(cowDeref_U8s(written), false);
              if (packageName === undefined) return null;
              return packageName;
            }
            const found = this.entryPointFromWorkingDirectory(publicRoot, specifier);
            if (found !== null) return found.modulePath;
            const listed = this.findPackageName(path.bytes(), false);
            if (listed !== undefined && !namesDirectory) return listed;
            return this.resolveModuleAmong(lookup, publicRoot, publicRoot, specifier, false, search);
          };
          module = f(concat(letters("./"), specifier2).bytes());
          break;
        }
        const f = (specifier: Bytes): Bytes | null => {
          const namesDirectory = Resolver.importPathNamesDirectory(specifier);
          const path = this.joinPublicPath(publicRoot, publicRoot, specifier);
          if (path === null) {
            const written = toPortable(specifier);
            const packageName = this.findPackageName(cowDeref_U8s(written), false);
            if (packageName === undefined) return null;
            return packageName;
          }
          const found = this.entryPointFromWorkingDirectory(publicRoot, specifier);
          if (found !== null) return found.modulePath;
          const listed = this.findPackageName(path.bytes(), false);
          if (listed !== undefined && !namesDirectory) return listed;
          return this.resolveModuleAmong(lookup, publicRoot, publicRoot, specifier, false, search);
        };
        module = f(specifier2);
        break;
      }
    }
    if (module === null) return null;
    return this.entryPointByModulePath(module);
  }

  /** The entry point that the build found under `specifier`, a relative path, from the folder where it ran. `bun run` looks there, so it comes ahead of what the root of the executable holds under that path. The build writes it down only where the two differ. */
  entryPointFromWorkingDirectory(this: Pinned<CompiledProgram>, publicRoot: Bytes, specifier: Bytes): CompiledEntryPoint | null {
    if (!isRelativeSpecifier(specifier) || Resolver.importPathNamesDirectory(specifier)) return null;
    const levels = this.levelsAboveRoot;
    const segments = joinBelowPublicRoot(publicRoot, levels, publicRoot, specifier);
    if (segments === null) return null;
    const all = pinned(new Buf());
    let isFirst = true;
    for (const segment of segments.all()) {
      if (!isFirst) all.push(ch("/"));
      isFirst = false;
      all.add(segment);
    }
    const name = pinned(concat(letters("./"), all.bytes()));
    const packageName = this.findPackageName(name.bytes(), false);
    if (packageName === undefined) return null;
    if (packageName === null) return null;
    return this.entryPointByModulePath(packageName);
  }

  entryPointBySourcePath(this: Pinned<CompiledProgram>, path: Bytes): CompiledEntryPoint | null {
    "use inline";
    const position = searchBy(this.sourcePathOrder, given => compareSourcePaths(this.entryPoints[given].sourcePath, path));
    if (!!(position instanceof ThrownUsize)) return null;
    return this.entryPoints[this.sourcePathOrder[position]];
  }

  entryPointByFileIndex(this: Pinned<CompiledProgram>, fileIndex: u32): CompiledEntryPoint | null {
    "use inline";
    const position = searchBy(this.entryPoints, x => orderOf(x.fileIndex, fileIndex));
    if (!!(position instanceof ThrownUsize)) return null;
    return this.entryPoints[position];
  }
}

/** What `bun run` tries for a path that names no file as spelled. */
export class ExtensionSearch implements Value {
  constructor(
    readonly extensions: Lasting<Bytes[]>,
    readonly extraExtensions: Lasting<Bytes[]>,
    /** The TypeScript extensions that a written extension of a path also stands for. */
    readonly rewrittenExtensions: (a: Bytes, b: Bytes) => Lasting<Bytes[]>,
  ) {}
}

export class HowNamed implements Value {
  constructor(
    /** The specifier was written as the name of a directory, like `./a/`. */
    readonly namesDirectory: boolean,
    readonly isRequire: boolean,
  ) {}
}

/** What an executable answers for a bare specifier. */
export const enum PackageLookupKind {
  Found,
  /** The package has `exports`, which do not list the name. `bun run` looks no further. */
  Hidden,
  Unknown,
}
export type PackageLookup =
  | { readonly kind: PackageLookupKind.Found; readonly value: Bytes }
  | { readonly kind: PackageLookupKind.Hidden }
  | { readonly kind: PackageLookupKind.Unknown };

/** The files that lay above the root directory of the build have a mount of their own beside the root, `/$bunfs/_.._`. It stands for a folder above them all, and each folder on the way down from there to the root directory is spelled `_.._` too. So a `..` that a program joins to such a path takes a folder away and leads up, as on disk. */
const PARENT_OF_ROOT: Bytes = bytesOf("_.._");

/** Behind the public path of the folder of a package: the disk of the build held that folder, so `bun run` finds no copy of the package further up. */
export const ENDS_SEARCH: Bytes = bytesOf("//");

/** Behind a public path without its extension, or that of a folder: on the disk of the build `bun run` finds a file under it that was not compiled. */
export const LEADS_OUTSIDE: Bytes = bytesOf("//.");

/** The same for the name written as that of a folder, `./tool/`. */
export const LEADS_OUTSIDE_AS_FOLDER: Bytes = bytesOf("///.");

export function isRelativeSpecifier(specifier: Bytes): boolean {
  const afterDots = stripPrefix(specifier, "..") ?? stripPrefix(specifier, ".");
  return afterDots !== null && (afterDots.length === 0 || isSep(afterDots[0]));
}

/** The name of the package whose `exports` `bun run` reads for the specifier. */
function findNameOfPackageWithExports(specifier: Bytes): Bytes | null {
  "use inline";
  const name = Package.parseName(specifier);
  if (name === null) return null;
  const isName = !startsWithText(name, ".") && indexOfAny(name, letters("\\%")) === null;
  return isName ? name : null;
}

function splitPath(path: Bytes): Split<u8, Bytes> {
  "use inline";
  return new Split<u8, Bytes>(withoutNtPrefix(path), given => isSep(given), false);
}

/** `..` removes the segment before it. Where there is none it stays. */
function pushSegments(kept: Pinned<Vec<Bytes>>, segments: Pinned<Split<u8, Bytes>>): void {
  for (let segment = segments.next_2(); segment !== null; segment = segments.next_2()) {
    if (!(segment.length === 0 || (segment.length === 1 && segment[0] === ch(".")))) {
      if (isText(segment, "..")) {
        if (kept.length > 0) {
          const last = kept.room[kept.length - 1];
          if (!isText(last, "..")) {
            if (kept.length > 0) kept.pop();
            continue;
          }
        }
        kept.push(letters(".."));
      } else {
        kept.push(segment);
      }
    }
  }
}

function countLevelsAboveRoot(segments: Lasting<Bytes[]>): usize {
  "use inline";
  let count = 0;
  for (const segment of segments) {
    if (!isText(segment, "..")) break;
    count++;
  }
  return count;
}

/** The way from the root directory of the build to what a public path names: a `..` for each folder that it lies above the root directory, then names. */
function segmentsBelowPublicRoot(root: Bytes, levelsAboveRoot: usize, base: Bytes, written: Bytes): Pinned<Vec<Bytes>> | null {
  const segments = pinned(splitPath(base));
  const root2 = stripSuffix(root, "/") ?? root;
  const lastIndex = immutableLastIndexOfChar(root2, ch("/"));
  if (lastIndex === null) return null;
  const at = lastIndex + 1;
  const aboveRoot = root2.subarray(0, at);
  const nameOfRoot = root2.subarray(at);
  const self_ = stripSuffix(aboveRoot, "/");
  if (self_ === null) return null;
  const iterator = split(self_, letters("/"));
  for (let segment = iterator.iteratorNext(); segment !== null; segment = iterator.iteratorNext()) {
    const bytes = segments.next_2();
    if (!(bytes !== null && isSame(bytes, segment))) return null;
  }
  // A slash too many and a `.` name nothing: a mount is known by the first name behind them.
  const all = pinned(new Vec<Bytes>());
  for (let name = segments.next_2(); name !== null; name = segments.next_2()) {
    if (!(name.length !== 0 && !isText(name, "."))) continue;
    all.push(name);
  }
  let allSegments = all.all();
  const kept = pinned(new Vec<Bytes>());
  const left = allSegments;
  let bytes: Bytes | null;
  if (left.length > 0 && isSame(left[0], nameOfRoot)) {
    allSegments = subarray(left, 1);
    bytes = left[0];
  } else {
    bytes = null;
  }
  if (bytes === null) {
    const most = levelsAboveRoot === 0 ? 0 : levelsAboveRoot + 1;
    let spelled: usize = 0;
    while (spelled < most) {
      const left = allSegments;
      if (!(left.length > 0 && isSame(left[0], PARENT_OF_ROOT))) break;
      allSegments = subarray(left, 1);
      if (left[0] === null) break;
      spelled++;
    }
    // A program that goes up from a path in the root, with `..` in a URL or in `path.join()`, names what lies beside the root.
    const level = spelled === 0 ? 1 : most - spelled;
    for (let i = 0; i < level; i++) kept.push(letters(".."));
  }
  const iterator3 = pinned(splitPath(written));
  for (const segment of allSegments) {
    if (!(segment.length === 0 || (segment.length === 1 && segment[0] === ch(".")))) {
      if (isText(segment, "..")) {
        if (kept.length > 0) {
          const last = kept.room[kept.length - 1];
          if (!isText(last, "..")) {
            if (kept.length > 0) kept.pop();
            continue;
          }
        }
        kept.push(letters(".."));
      } else {
        kept.push(segment);
      }
    }
  }
  for (let segment = iterator3.next_2(); segment !== null; segment = iterator3.next_2()) {
    if (!(segment.length === 0 || (segment.length === 1 && segment[0] === ch(".")))) {
      if (isText(segment, "..")) {
        if (kept.length > 0) {
          const last = kept.room[kept.length - 1];
          if (!isText(last, "..")) {
            if (kept.length > 0) kept.pop();
            continue;
          }
        }
        kept.push(letters(".."));
      } else {
        kept.push(segment);
      }
    }
  }
  return kept;
}

/**
 * The public path of what `segments` lead to from the root directory of the build, without a trailing `/`.
 * No file of the program lies above the mount. What the build wrote down about a `node_modules` up there has a `_.._` behind the root for each folder that it lies above the root directory.
 */
function spellPublicPath(publicRoot: Bytes, levelsAboveRoot: usize, segments: Lasting<Bytes[]>): Buf {
  const level = countLevelsAboveRoot(segments);
  const root = stripSuffix(publicRoot, "/") ?? publicRoot;
  const lastIndex = immutableLastIndexOfChar(root, ch("/"));
  const nameOfRoot = lastIndex !== null ? lastIndex + 1 : 0;
  let start: Bytes;
  let folders: usize;
  if (level >= 1 && level <= levelsAboveRoot) {
    start = root.subarray(0, nameOfRoot);
    folders = levelsAboveRoot + 1 - level;
  } else {
    start = publicRoot;
    folders = level;
  }
  const below = pinned(new Buf());
  let isFirst = true;
  for (let i = level; i < segments.length; i++) {
    if (!isFirst) below.push(ch("/"));
    isFirst = false;
    below.add(segments[i]);
  }
  const buffer = pinned(repeat(letters("_.._/"), folders));
  const path = pinned(concat(start, buffer.bytes(), below.bytes()));
  if (endsWithText(path.bytes(), "/")) path.length > 0 ? path.pop() : null;
  return path.moved();
}

/** The public path of the folder that `relative` leads to from the root directory of the build, without a trailing `/`. */
export function publicPathFromRoot(publicRoot: Bytes, levelsAboveRoot: usize, relative: Bytes): Buf {
  const kept = pinned(new Vec<Bytes>());
  pushSegments(kept, splitPath(relative));
  return spellPublicPath(publicRoot, levelsAboveRoot, kept.all());
}

/** The name that `bun build --compile` gives the file of a public path, behind its root: a `_.._` for each folder that the file lies above the root directory of the build. */
export function nameInPlainExecutable(publicRoot: Bytes, levelsAboveRoot: usize, path: Bytes): Pinned<Buf> | null {
  const kept = segmentsBelowPublicRoot(publicRoot, levelsAboveRoot, path, NOTHING);
  if (kept === null) return null;
  const spelled = pinned(spellPublicPath(publicRoot, 0, kept.all()));
  return Buf.of(spelled.room.subarray(Math.min(spelled.length, publicRoot.length), spelled.length));
}

/** The public path a file would have, without a trailing `/`. */
export function joinPublicPath(publicRoot: Bytes, levelsAboveRoot: usize, sourceDir: Bytes, specifier: Bytes): Pinned<Buf> | null {
  "use inline";
  const kept = joinBelowPublicRoot(publicRoot, levelsAboveRoot, sourceDir, specifier);
  if (kept === null) return null;
  return spellPublicPath(publicRoot, levelsAboveRoot, kept.all());
}

function joinBelowPublicRoot(publicRoot: Bytes, levelsAboveRoot: usize, sourceDir: Bytes, specifier: Bytes): Pinned<Vec<Bytes>> | null {
  let base: Bytes;
  let written: Bytes;
  if (isRelativeSpecifier(specifier)) {
    base = sourceDir;
    written = specifier;
  } else {
    base = specifier;
    written = NOTHING;
  }
  if (!isBunStandaloneFilePath(base)) return null;
  // `path.join()` has taken the `..` out of such a path. From the root, one step up leads beside the root. From the mount of what lay above the root, a way that leaves it leads above everything that the executable holds.
  if (written.length === 0) {
    const mountOfPublicPath = findMountOfPublicPath(publicRoot, sourceDir);
    if (mountOfPublicPath !== null && isSame(mountOfPublicPath, PARENT_OF_ROOT)) {
      const mount = findMountOfPublicPath(publicRoot, base);
      if (mount !== null && !isSame(mount, PARENT_OF_ROOT) && !isNameOfRoot(publicRoot, mount)) return null;
    }
  }
  return segmentsBelowPublicRoot(publicRoot, levelsAboveRoot, base, written);
}

function isNameOfRoot(publicRoot: Bytes, name: Bytes): boolean {
  const root = stripSuffix(publicRoot, "/") ?? publicRoot;
  const iterator = pinned(splitPath(root));
  let sum: Bytes | null = null;
  for (let next = iterator.next_2(); next !== null; next = iterator.next_2()) sum = next;
  return sum !== null && isSame(sum, name);
}

/** The first name of a public path behind what the mounts share: that of the root, `_.._`, or the name of what lies beside the root. */
function findMountOfPublicPath(publicRoot: Bytes, path: Bytes): Bytes | null {
  const root = stripSuffix(publicRoot, "/") ?? publicRoot;
  const iterator = pinned(splitPath(root));
  let count = 0;
  while (iterator.next_2() !== null) count++;
  if (count < 1) return null;
  const shared = count - 1;
  const segments = pinned(splitPath(path));
  const iterator2 = pinned(splitPath(root));
  let found: boolean = true;
  let count2 = 0;
  while (count2 < shared) {
    const segment = iterator2.next_2();
    if (segment === null) break;
    count2++;
    const bytes = segments.next_2();
    if (!(bytes !== null && isSame(bytes, segment))) {
      found = false;
      break;
    }
  }
  if (!found) return null;
  let bytes: Bytes | null = null;
  for (let name = segments.next_2(); name !== null; name = segments.next_2()) {
    if (name.length !== 0 && !isText(name, ".")) {
      bytes = name;
      break;
    }
  }
  return bytes;
}

/** Where to search from for what a module in `sourceDir`, a directory of public paths, names outside the executable, when `base` stands for the root directory of the build: the directory itself, then each of its parents below the root. */
export function directoriesOfImporter(publicRoot: Bytes, levelsAboveRoot: usize, sourceDir: Bytes, base: Bytes): Vec<Pinned<Buf>> {
  const segments = segmentsBelowPublicRoot(publicRoot, levelsAboveRoot, sourceDir, NOTHING);
  const segments2 = segments ?? pinned(new Vec<Bytes>());
  let len: usize = 0;
  const all = segments2.all();
  let count = 0;
  for (const item of all) {
    len += item.length + 1;
    if (len >= MAX_PATH_BYTES) break;
    count++;
  }
  const end = count + 1;
  const vec = pinned(new Vec<Pinned<Buf>>());
  vec.reserve(Math.max(end - 1, 0));
  for (let i = end - 1; i >= 1; i--) {
    const relative = pinned(new Buf());
    let isFirst = true;
    for (let i2 = 0; i2 < i; i2++) {
      if (!isFirst) relative.push(ch("/"));
      isFirst = false;
      relative.add(segments2.room[i2]);
    }
    const self = pinned(GenericPath.resolve([base, relative.bytes()]));
    vec.push(Buf.of(self.asSlice()));
  }
  return vec.moved();
}

function findWithExtensions(stem: Bytes, search: ExtensionSearch, lookup: (a: Bytes) => Bytes | null): Bytes | null {
  const all = search.extensions;
  const extraExtensions = search.extraExtensions;
  let found: Bytes | null = null;
  outer: {
    for (const item of all) {
      const lookup2 = lookup(concat(stem, item).bytes());
      if (lookup2 !== null) {
        found = lookup2;
        break outer;
      }
    }
    for (const extraExtension of extraExtensions) {
      const lookup2 = lookup(concat(stem, extraExtension).bytes());
      if (lookup2 !== null) {
        found = lookup2;
        break outer;
      }
    }
  }
  return found;
}

function findFile(path: Bytes, namesDirectory: boolean, search: ExtensionSearch, lookup: (a: Bytes) => Bytes | null): Bytes | null {
  const found: Bytes | null = lookup(path) ?? (namesDirectory ? null : findWithExtensions(path, search, lookup));
  if (found !== null) return found;
  const lastPosition = lastPositionFrom(0, path.length, i => isSep(path[i]));
  const nameStart = lastPosition !== null ? lastPosition + 1 : 0;
  const lastIndex = immutableLastIndexOfChar(path.subarray(nameStart), ch("."));
  if (lastIndex === null) return null;
  const dot = nameStart + lastIndex;
  const stem = path.subarray(0, dot);
  const extension = path.subarray(dot);
  const all = search.rewrittenExtensions(extension, path);
  let bytes: Bytes | null = null;
  for (const item of all) {
    const lookup2 = lookup(concat(stem, item).bytes());
    if (lookup2 !== null) {
      bytes = lookup2;
      break;
    }
  }
  return bytes;
}

function normalizeSeparator(byte: u8): u8 {
  return byte;
}

export function compareSourcePaths(a: Bytes, b: Bytes): int {
  return orderOfBytes(a, b);
}

export function isInDirectory(path: Bytes, directory: Bytes): boolean {
  return (
    path.length > directory.length &&
    isSep(path[directory.length]) &&
    compareSourcePaths(path.subarray(0, directory.length), directory) === 0
  );
}

/** Whether `path` sorts before every path in `directory`. */
export function sortsBeforeDirectoryContents(path: Bytes, directory: Bytes): boolean {
  const sourcePaths = compareSourcePaths(path.subarray(0, Math.min(path.length, directory.length)), directory);
  if (sourcePaths < 0) return true;
  if (sourcePaths > 0) return false;
  const at = directory.length;
  return at >= path.length || normalizeSeparator(path[at]) < ch("/");
}

/** Where the parser refused a file of data at the build, and a sentence that holds nothing of the file: what the parser says quotes the text. No byte of the file is in the executable. */
export class RefusedData implements Value {
  constructor(
    /** What the engine's parser of JSON throws. Every other parser is Bun's, and throws a `BuildMessage`. */
    readonly isSyntaxError: boolean,
    readonly message: Bytes,
    readonly line: i32,
    readonly column: i32,
    readonly offset: u32,
    readonly length: u32,
  ) {}
}

export function encodeRefusedData(path: Bytes, refused: RefusedData): Buf {
  const record = pinned(new Buf());
  const all: Lasting<Bytes[]> = [path, refused.message];
  for (const text of all) {
    record.add32(text.length >>> 0);
    record.add(text);
  }
  record.add32(bitOf(refused.isSyntaxError));
  record.add32(refused.line >>> 0);
  record.add32(refused.column >>> 0);
  record.add32(refused.offset);
  record.add32(refused.length);
  return record.moved();
}

const FILE_FOR_FILE_SYSTEM_RECORD: usize = 24;

/** A file that the build laid into the executable for `node:fs` to find, or a folder that only such files bring into sight. */
export class PathForFileSystemAlone implements Value {
  constructor(
    readonly pathBelowRoot: Inline<Pinned<Buf>>,
    /** When it was last changed on the disk of the build, in milliseconds. A folder is as new as the newest file in it that the executable holds. */
    public modifiedAt: i64,
    readonly isFolder: boolean,
    /** Passed as `--asset`, so `Bun.embeddedFiles` lists it. */
    readonly isAsset: boolean,
  ) {}

  cmp(this: Pinned<PathForFileSystemAlone>, other: Pinned<PathForFileSystemAlone>): int {
    "use inline";
    const cmp = orderOfBytes(this.pathBelowRoot.bytes(), other.pathBelowRoot.bytes());
    if (cmp === 0) {
      const cmp2 = orderOf(this.modifiedAt, other.modifiedAt);
      if (cmp2 === 0) {
        const cmp3 = bitOf(this.isFolder) - bitOf(other.isFolder);
        if (cmp3 === 0) return bitOf(this.isAsset) - bitOf(other.isAsset);
        return cmp3;
      }
      return cmp2;
    }
    return cmp;
  }
}

export class FoundForFileSystemAlone implements Value {
  constructor(
    /** Its place among them, from 1. */
    readonly number: u32,
    readonly modifiedAt: i64,
    readonly isFolder: boolean,
    readonly isAsset: boolean,
  ) {}
}

export function folderOf(path: Bytes): Bytes | null {
  "use inline";
  const lastIndex = immutableLastIndexOfChar(path, ch("/"));
  return lastIndex !== null ? path.subarray(0, lastIndex) : null;
}

/** The number of paths, one record for each path (offset, length, is a folder, is an asset, modification time), then the paths. */
export function encodeFilesForFileSystemAlone(paths: Pinned<Vec<Pinned<PathForFileSystemAlone>>>): Buf {
  if (paths.length === 0) return new Buf();
  sortPart(paths.room, 0, paths.length, (x, y) => x.cmp(y));
  paths.dedupAt((i, k) => isSame(paths.room[i].pathBelowRoot.bytes(), paths.room[k].pathBelowRoot.bytes()));
  const records = pinned(Buf.of(bytesOf32(paths.length)));
  let start: u32 = 0;
  for (const path of paths.all()) {
    records.add32(start);
    records.add32(path.pathBelowRoot.length >>> 0);
    records.add32(bitOf(path.isFolder));
    records.add32(bitOf(path.isAsset));
    records.add64(wrapU64(path.modifiedAt));
    start = (start + (path.pathBelowRoot.length >>> 0)) >>> 0;
  }
  for (const part of paths.all()) {
    for (const item of part.pathBelowRoot.bytes()) records.push(item);
  }
  return records.moved();
}

function findForFileSystemAlone(records: Bytes, path: Bytes): FoundForFileSystemAlone | null {
  if (records.length < 4) return null;
  const count = records.subarray(0, 4);
  const records2 = records.subarray(4);
  const count2 = load32(count, 0);
  const mulUsize = checkedMulUsize(count2, FILE_FOR_FILE_SYSTEM_RECORD);
  if (mulUsize === null) return null;
  if (mulUsize > records2.length) return null;
  const records3 = records2.subarray(0, mulUsize);
  const paths = records2.subarray(mulUsize);
  let low: usize = 0;
  let high: usize = count2;
  while (low < high) {
    const middle = low + Math.trunc((high - low) / 2);
    const f = (index: usize): [Bytes, FoundForFileSystemAlone] | null => {
      const from = index * FILE_FOR_FILE_SYSTEM_RECORD;
      if (from > records3.length) return null;
      const record = records3.subarray(from);
      if (record.length < 4) return null;
      const start = record.subarray(0, 4);
      const record2 = record.subarray(4);
      if (record2.length < 4) return null;
      const length = record2.subarray(0, 4);
      const record3 = record2.subarray(4);
      if (record3.length < 4) return null;
      const isFolder = record3.subarray(0, 4);
      const record4 = record3.subarray(4);
      if (record4.length < 4) return null;
      const isAsset = record4.subarray(0, 4);
      const record5 = record4.subarray(4);
      if (record5.length < 8) return null;
      const modifiedAt = record5.subarray(0, 8);
      record5.subarray(8);
      const start2 = load32(start, 0);
      const addUsize = checkedAddUsize(start2, load32(length, 0));
      if (addUsize === null) return null;
      if (!(start2 <= addUsize && addUsize <= paths.length)) return null;
      const listed = paths.subarray(start2, addUsize);
      const found: FoundForFileSystemAlone = new FoundForFileSystemAlone(
        /* number */ ((index >>> 0) + 1) >>> 0,
        wrapI64(load64(modifiedAt, 0)),
        load32(isFolder, 0) !== 0,
        load32(isAsset, 0) !== 0,
      );
      return [listed, found];
    };
    const middleF = f(middle);
    if (middleF === null) return null;
    const [listed, found] = middleF;
    const order = orderOfBytes(listed, path);
    if (order < 0) low = middle + 1;
    else if (order > 0) high = middle;
    else return found;
  }
  return null;
}

function readRefusedData(rest: Ref<Bytes>): [Bytes, RefusedData] | null {
  const path = readText(rest);
  if (path === null) return null;
  const message = readText(rest);
  if (message === null) return null;
  const restNumber = readNumber(rest);
  if (restNumber === null) return null;
  const isSyntaxError = restNumber !== 0;
  const number2 = readNumber(rest);
  if (number2 === null) return null;
  const line = number2 | 0;
  const number3 = readNumber(rest);
  if (number3 === null) return null;
  const column = number3 | 0;
  const offset = readNumber(rest);
  if (offset === null) return null;
  const length = readNumber(rest);
  if (length === null) return null;
  const refused = new RefusedData(isSyntaxError, message, line, column, offset, length);
  return [path, refused];
}

function readNumber(rest: Ref<Bytes>): u32 | null {
  if (rest.value.length < 4) return null;
  const number = rest.value.subarray(0, 4);
  const behind = rest.value.subarray(4);
  rest.value = behind;
  return load32(number, 0);
}

function readText(rest: Ref<Bytes>): Bytes | null {
  const length = readNumber(rest);
  if (length === null) return null;
  if (length > rest.value.length) return null;
  const text = rest.value.subarray(0, length);
  const behind = rest.value.subarray(length);
  rest.value = behind;
  return text;
}
