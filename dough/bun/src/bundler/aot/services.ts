"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes, stripPrefixBytes, zeros } from "../../../rust/buf.ts";
import { type Bytes, bytesOf, isSame, isText, kept, lower, startsWithText } from "../../../rust/bytes.ts";
import { caught, holdsFor, orNull, orderOf, unreachable } from "../../../rust/core.ts";
import { orderOfOptions } from "../../../rust/formatting.ts";
import { lastPositionFrom } from "../../../rust/lists.ts";
import { mappedBytes } from "../../../rust/rare.ts";
import { Vec, mappedList, pinned, sortPart, vecOf } from "../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import {
  type ComponentFile,
  DeferredLoad,
  type LoadRequest,
  type Loaded,
  ModuleName,
  type PathsOfProgram,
  type RefusedText,
  type Resolution,
  ResolutionKind,
  type ResolveRequest,
  type SourceFile,
  SourceProvider,
} from "../../aot/load/source-provider.ts";
import type { Options } from "../../aot/options.ts";
import { ImportKind, Log, type Msg } from "../../ast/index.ts";
import { Loader, SideEffects } from "../../ast/loader.ts";
import { stringViewBorrowUtf8 } from "../../bun-core/string/index.ts";
import { FileKind, fdCwd, zBoxAsZstr, zBoxFromBytes, zBoxFromBytes_VecU8 } from "../../bun-core/util.ts";
import { EmbeddedFiles, assetPathsIgnoreContents } from "./assets.ts";
import { compileComponents, expandGlobs } from "./components.ts";
import { parseData } from "./data-loaders.ts";
import { foldOptions } from "./defines.ts";
import { hasBeforeParsePlugins, runBeforeParse } from "./native-plugins.ts";
import { bundlePages } from "./page-bundles.ts";
import { absolutePath } from "./paths.ts";
import { PluginRequests } from "./plugins.ts";
import type { BundleV2 } from "../bundle-v2.ts";
import { type BundleOptions, loaderFromMimeType } from "../options.ts";
import type { OutputFile } from "../output-file.ts";
import { Worker } from "../thread-pool.ts";
import { type Transpiler, resolverBundleOptionsSubset } from "../transpiler.ts";
import { OfBytes2 } from "../../common/manuals.ts";
import { dropWorkerGuard } from "../../common/members.ts";
import { ThrownFailed, ThrownParseDataURLError } from "../../common/records.ts";
import { Category, MimeType, NONE, byNameStatic } from "../../http-types/mime-type.ts";
import type { Define } from "../../js-parser/index.ts";
import type { ExpandedImportMetaGlob } from "../../js-parser/lower/import-meta-glob.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { Split } from "../../model/core/slice/iter.ts";
import { resolveAndAutoInstall } from "../../model/resolver/resolver.ts";
import "../../model/rustc-hash.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { GlobalCache } from "../../options-types/global-cache.ts";
import { basename, bunPathsComponents, dirname, isSep, toNative, toNativeInPlace, withoutTrailingSep } from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import type { HeapBackend } from "../../paths/path-backend.ts";
import { type PoolGuard, pathBufferPoolGet } from "../../paths/path-buffer-pool.ts";
import type { Observer } from "../../react-compiler/observer.ts";
import { RefusedData, encodeRefusedData } from "../../resolver/compiled-program.ts";
import { DataURL, ThrownDecodeDataError } from "../../resolver/data-url.ts";
import { ExternalModules, Packages } from "../../resolver/options.ts";
import type { Status } from "../../resolver/package-json.ts";
import {
  BuildPaths,
  type FurtherPackageName,
  type PackageName,
  type PathAlias,
  RefusedName,
  resolverFindFurtherPackageNames,
  resolverFindNamesThatLeadOutside,
  resolverFindNearerPackages,
  resolverFindPackageNames,
  resolverFindPathAliases,
} from "../../resolver/package-names.ts";
import { Resolver } from "../../resolver/resolver.ts";
import { ResultUnionKind, resultFlagsIsExternal } from "../../resolver/result.ts";
import type { Interner } from "../../sema/atom.ts";
import { fromNative, isBelowBackslash, isRegularFile, toNative as driverHostToNative } from "../../sema/driver/host.ts";
import type { FoldOptions } from "../../sema/fold/inputs.ts";
import type { DataModule } from "../../sema/hir-from-data.ts";
import type { DynHost } from "../../sema/resolve.ts";
import { type CodeFailure, CodeImportKind, codeFailureIsRefusalOfPackageJson } from "../../sema/resolve/code.ts";
import { type FileSearch, type FoundCode, FoundCodeKind, foundCodeNotFound } from "../../sema/resolve/code-host.ts";
import { AOT_CONDITION } from "../../sema/resolve/code/options.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";
import { ExistsAtType, type IteratorResult, RDONLY, existsAtType, iterate, openDirForIteration, realpath } from "../../sys/index.ts";
import { GuardedBy } from "../../threading/guarded.ts";
import { hrefFromString, join } from "../../url/index.ts";

export class BundlerServicesAsSourceProvider extends SourceProvider {
  constructor(readonly it: Pinned<BundlerServices>) {
    super();
  }

  workBesideEngine(a: PathsOfProgram): void {
    this.it.workBesideEngine(a);
  }

  foldOptions(b: Pinned<Interner>, c: Log): Pinned<FoldOptions> {
    return this.it.foldOptions(b, c);
  }

  define(): Pinned<Define> | null {
    return this.it.define();
  }

  outfile(): Bytes | null {
    return this.it.outfile();
  }

  resolve(a: ResolveRequest, b: Log): Resolution {
    return this.it.resolve(a, b);
  }

  findFile(a: DynHost, b: FileSearch): FoundCode {
    return this.it.findFile(a, b);
  }

  isNamedByTsconfig(a: FileSearch): boolean {
    return this.it.isNamedByTsconfig(a);
  }

  hasResolvePlugins(): boolean {
    return this.it.hasResolvePlugins();
  }

  load(a: LoadRequest, b: Log): Loaded {
    return this.it.load(a, b);
  }

  hasLoadPlugin(a: ModuleName): boolean {
    return this.it.hasLoadPlugin(a);
  }

  finishDeferredLoads(a: Log): Pinned<Vec<Pinned<DeferredLoad>>> {
    return this.it.finishDeferredLoads(a);
  }

  dataUrlLoader(a: Bytes): Loader | null {
    return this.it.dataUrlLoader(a);
  }

  decodeDataUrl(a: Bytes): Pinned<Buf> | null {
    return this.it.decodeDataUrl(a);
  }

  loaderOfBlob(a: Bytes | null): Loader | null {
    return this.it.loaderOfBlob(a);
  }

  writeUrl(a: Bytes, b: Bytes | null): Pinned<Buf> | null {
    return this.it.writeUrl(a, b);
  }

  assetPathsIgnoreContents(): boolean {
    return this.it.assetPathsIgnoreContents();
  }

  setEmbeddedContents(a: SourceFile, b: Log): void {
    this.it.setEmbeddedContents(a, b);
  }

  keepWhereTextIsRefused(a: Pinned<RefusedText>): void {
    this.it.keepWhereTextIsRefused(a);
  }

  keepBytesOfDataFile(a: Bytes): void {
    this.it.keepBytesOfDataFile(a);
  }

  keepPathOfCodeThatFileSystemSees(a: Bytes): void {
    this.it.keepPathOfCodeThatFileSystemSees(a);
  }

  embedsAssets(): boolean {
    return this.it.embedsAssets();
  }

  highestAssetLevel(): usize {
    return this.it.highestAssetLevel();
  }

  isEmbeddableOnlyByAsset(a: Bytes, b: Bytes): boolean {
    return this.it.isEmbeddableOnlyByAsset(a, b);
  }

  isInAsset(a: Bytes): boolean {
    return this.it.isInAsset(a);
  }

  isOwnModuleOfProject(a: Bytes): boolean {
    return this.it.isOwnModuleOfProject(a);
  }

  isOnDisk(a: Bytes, b: Bytes): boolean {
    return this.it.isOnDisk(a, b);
  }

  isEmbeddingUndecided(a: Bytes, b: Bytes): boolean {
    return this.it.isEmbeddingUndecided(a, b);
  }

  isAssetUnreachable(a: Bytes, b: Bytes): boolean {
    return this.it.isAssetUnreachable(a, b);
  }

  findSymlinkInAsset(a: Bytes): Pinned<Buf> | null {
    return this.it.findSymlinkInAsset(a);
  }

  isEmbeddedImplicitly(a: Bytes): boolean {
    return this.it.isEmbeddedImplicitly(a);
  }

  listFilesEmbeddedImplicitly(): Pinned<Vec<Pinned<Buf>>> {
    return this.it.listFilesEmbeddedImplicitly();
  }

  findPackageFolder(a: Bytes): Pinned<Buf> | null {
    return this.it.findPackageFolder(a);
  }

  searchMissesManifest(a: Bytes, b: Bytes): boolean {
    return this.it.searchMissesManifest(a, b);
  }

  embedFileImplicitly(a: Bytes, b: Bytes, c: Bytes): boolean {
    return this.it.embedFileImplicitly(a, b, c);
  }

  readWebAssembly(a: Bytes): Pinned<Buf> | null {
    return this.it.readWebAssembly(a);
  }

  embedNamedFile(a: Bytes, b: Bytes): boolean {
    return this.it.embedNamedFile(a, b);
  }

  listFilesToEmbed(a: Bytes, b: boolean): Pinned<Vec<Pinned<Buf>>> {
    return this.it.listFilesToEmbed(a, b);
  }

  listExcludedFolder(a: Bytes): Pinned<Vec<Pinned<Buf>>> | null {
    return this.it.listExcludedFolder(a);
  }

  warnIfNotEmbedded(a: Bytes, b: Msg): void {
    this.it.warnIfNotEmbedded(a, b);
  }

  parseData(a: SourceFile, c: Pinned<Interner>, d: Log): DataModule {
    return this.it.parseData(a, c, d);
  }

  bundlePages(a: Lasting<Bytes[]>, b: Log): Pinned<Vec<Pinned<Buf>>> {
    return this.it.bundlePages(a, b);
  }

  compileComponents(a: Pinned<ComponentFile>, b: Observer): boolean {
    return this.it.compileComponents(a, b);
  }

  expandGlobs(a: Pinned<ComponentFile>): Pinned<Vec<Pinned<ExpandedImportMetaGlob>>> {
    return this.it.expandGlobs(a);
  }

  checkEmbeddedFiles(a: Log): void {
    this.it.checkEmbeddedFiles(a);
  }
}

const DESCRIBE_FAILURE_TABLE: Inline<Lasting<CodeFailure[]>, 15> = [3, 3, 3, 0, 0, 0, 5, 7, 6, 3, 0, 8, 3, 4, 0];

export class BuildContext implements Value {
  constructor(
    readonly bundle: BundleV2,
    public modulePrefix: Bytes,
    public firstEntryPoint: [Pinned<Buf>, u8] | null,
    public beforeRead: ((a: Bytes) => void) | null,
  ) {}

  moved(): BuildContext {
    return new BuildContext(this.bundle, this.modulePrefix, this.firstEntryPoint, this.beforeRead);
  }

  getBundle(this: Pinned<BuildContext>): BundleV2 {
    return this.bundle;
  }

  options(this: Pinned<BuildContext>): BundleOptions {
    return this.getBundle().transpiler.options;
  }

  withWorker(
    this: Pinned<BuildContext>,
    work: (a: Transpiler) => Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>,
  ): Vec<[Pinned<Buf>, Pinned<Buf>]> {
    const worker = pinned(Worker.get(this.getBundle()));
    let workerLives = true;
    try {
      return withAstScope2(() => work(worker.value.transpiler));
    } finally {
      if (workerLives) dropWorkerGuard(worker);
    }
  }
}

export function withAstScope<U>(work: () => U): U {
  return work();
}

export function withAstScope2<U>(work: () => Pinned<Vec<U>>): Vec<U> {
  return work().moved();
}

function withAstScope_UnitFn(work: () => void): void {
  work();
}

/** `conditions`: those of "exports" and "imports" that hold beside the ones of `transpiler`. */
export function newFileFinder(transpiler: Transpiler, conditions: Lasting<Pinned<Buf>[]>): Resolver {
  const options = pinned(resolverBundleOptionsSubset(transpiler.options));
  // Whoever asks has taken out what is external and the modules of Bun's own that it has.
  options.markBuiltinsAsExternal = false;
  options.packages = Packages.Bundle;
  options.external.become(ExternalModules.default());
  options.preserveSymlinks = transpiler.resolver.opts.preserveSymlinks;
  // `bun build` adds "development" by itself. A compiled program runs the files that `bun run` runs.
  if (!transpiler.options.customConditions.all().some(x => isText(x, "development"))) {
    options.conditions.import_.swapRemoveTrue(letters("development"));
    options.conditions.require.swapRemoveTrue(letters("development"));
  }
  for (const condition of conditions) {
    options.conditions.import_.insert_2(condition.bytes(), true);
    options.conditions.require.insert_2(condition.bytes(), true);
  }
  const resolver = transpiler.resolver;
  return Resolver.forWorker(resolver, resolver.log, options);
}

export function fileFinderFind(self: Resolver, search: FileSearch): FoundCode {
  "use inline";
  return withAstScope<FoundCode>(() => fileFinderFindInAstScope(self, search));
}

function fileFinderIsNamedByTsconfig(self: Resolver, search: FileSearch): boolean {
  return withAstScope<boolean>(() => {
    const unreadLog = Log.init();
    using logScope = pinned(Resolver.scopedLog(self, unreadLog));
    const directory = toNative(driverHostToNative(search.directory));
    return self.isNamedByTsconfig(cowDeref_U8s(directory), search.specifier, importKind(search.kind));
  });
}

function fileFinderFindInAstScope(self: Resolver, search: FileSearch): FoundCode {
  const kind = importKind(search.kind);
  const unreadLog = Log.init();
  using logScope = pinned(Resolver.scopedLog(self, unreadLog));
  self.preferModuleField = search.prefersModuleField;
  self.esmFailure = null as Status | null;
  const directory = pinned(GenericPath.fromU8(cowDeref_U8s(toNative(driverHostToNative(search.directory)))));
  directory.pushTrailingSepHeapBackend();
  const result = resolveAndAutoInstall(self, directory.asSlice(), search.specifier, kind, GlobalCache.disable);
  const failure = self.esmFailure;
  self.esmFailure = null;
  if (result.kind !== ResultUnionKind.Success) return failure !== null ? describeFailure(failure) : foundCodeNotFound();
  const result2 = result.value;
  const path = result2.pathConst();
  if (path === null) return foundCodeNotFound();
  if (path !== null && (resultFlagsIsExternal(result2.flags) || path.isDataUrl())) {
    return { kind: FoundCodeKind.External, value: pinned(Buf.of(path.text)) };
  }
  if (path !== null && isBelowBackslash(path.text)) return foundCodeNotFound();
  if (path === null) unreachable();
  const native = pinned(fromNative(path.text));
  const secondary = result2.pathPair.secondary;
  const required: Pinned<Buf> | null = secondary !== null ? fromNative(secondary.text) : null;
  return {
    kind: FoundCodeKind.File,
    path: native,
    required,
    linksFollowed: true,
    hasSideEffects: result2.primarySideEffectsData === SideEffects.HasSideEffects,
  };
}

function importKind(kind: CodeImportKind): ImportKind {
  "use inline";
  switch (kind) {
    case CodeImportKind.EntryPoint:
      return ImportKind.EntryPointBuild;
    case CodeImportKind.Import:
      return ImportKind.Stmt;
    default:
      return ImportKind.Require;
  }
}

function describeFailure(status: Status): FoundCode {
  "use inline";
  const failure = DESCRIBE_FAILURE_TABLE[status];
  return { kind: FoundCodeKind.NotFound, value: failure };
}

export class BundlerServices implements Value {
  constructor(
    readonly context: Inline<Pinned<BuildContext>>,
    readonly userDefinedNames: Lasting<Bytes[]>,
    readonly plugins: Pinned<PluginRequests> | null,
    readonly embedded: EmbeddedFiles,
    /** Those that no thread holds. */
    readonly fileFinders: Inline<Pinned<GuardedBy<Pinned<Vec<Resolver>>, Vec<Resolver>>>>,
    readonly refusedNames: Inline<Pinned<GuardedBy<Pinned<Vec<RefusedName>>, Vec<RefusedName>>>>,
    /** `CompiledProgram.refusedData` */
    readonly refusedData: Inline<Pinned<GuardedBy<Pinned<Buf>, Buf>>>,
    readonly filesForFileSystem: Inline<Pinned<GuardedBy<Pinned<FilesForFileSystem>, FilesForFileSystem>>>,
    /** What `--asset` names, by absolute paths. */
    public assets: Lasting<Pinned<Buf>[]>,
    /** An asset below this folder is embedded under its path from the root, where the code beside it looks for it. Any other is embedded under its name alone. */
    readonly assetsRoot: Inline<Pinned<Buf>>,
    readonly namesWanted: NamesWanted,
    readonly namesOfPackages: Inline<Pinned<GuardedBy<Pinned<NamesOfPackages>, NamesOfPackages>>>,
  ) {}

  moved(): BundlerServices {
    return new BundlerServices(
      this.context.moved(),
      this.userDefinedNames,
      this.plugins,
      this.embedded,
      this.fileFinders.moved(),
      this.refusedNames.moved(),
      this.refusedData.moved(),
      this.filesForFileSystem.moved(),
      this.assets,
      this.assetsRoot.moved(),
      this.namesWanted,
      this.namesOfPackages.moved(),
    );
  }

  static new(bundle: BundleV2, modulePrefix: Bytes, userDefinedNames: Lasting<Bytes[]>, namesWanted: NamesWanted): BundlerServices {
    const context = pinned(new BuildContext(bundle, kept(modulePrefix), /* firstEntryPoint */ null, /* beforeRead */ null));
    const plugins: Pinned<PluginRequests> | null = context.getBundle().plugins !== null ? PluginRequests.new(bundle) : null;
    const list = pinned(vecOf(userDefinedNames.map(x => kept(x))));
    return new BundlerServices(
      context.moved(),
      /* userDefinedNames */ list.all(),
      plugins,
      EmbeddedFiles.default(),
      /* fileFinders */ GuardedBy.new<Pinned<Vec<Resolver>>, Vec<Resolver>>(new Vec<Resolver>()).moved(),
      GuardedBy.new<Pinned<Vec<RefusedName>>, Vec<RefusedName>>(new Vec<RefusedName>()).moved(),
      /* refusedData */ GuardedBy.new<Pinned<Buf>, Buf>(new Buf()).moved(),
      GuardedBy.new<Pinned<FilesForFileSystem>, FilesForFileSystem>(FilesForFileSystem.default()).moved(),
      /* assets */ [],
      /* assetsRoot */ new Buf(),
      namesWanted,
      GuardedBy.new<Pinned<NamesOfPackages>, NamesOfPackages>(NamesOfPackages.default()).moved(),
    );
  }

  withAssets(this: Pinned<BundlerServices>, assets: Lasting<Pinned<Buf>[]>, assetsRoot: Pinned<Buf>): BundlerServices {
    "use inline";
    this.assets = assets;
    this.assetsRoot.become(assetsRoot);
    return this.moved();
  }

  withOptions(this: Pinned<BundlerServices>, options: Pinned<Options>, directory: Bytes): BundlerServices {
    const paths = options.entryPoints;
    const role = paths.length === 1 ? ch("2") : ch("1");
    this.context.beforeRead = options.aot.beforeRead;
    this.context.firstEntryPoint =
      paths.length > 0 && !options.aot.runsTests ? [absolutePath(directory, paths.room[0].bytes()), role] : null;
    return this.moved();
  }

  takeNamesOfPackages(this: Pinned<BundlerServices>): NamesOfPackages {
    using made = this.namesOfPackages.lock();
    const old = pinned(made.unsynchronizedValue.moved());
    made.unsynchronizedValue.become(NamesOfPackages.default());
    return old.moved();
  }

  takeRefusedNames(this: Pinned<BundlerServices>): Vec<RefusedName> {
    using made = this.refusedNames.lock();
    return made.unsynchronizedValue.taken().moved();
  }

  takeRefusedData(this: Pinned<BundlerServices>): Buf {
    using made = this.refusedData.lock();
    return made.unsynchronizedValue.taken().moved();
  }

  /** `SourceProvider.embedFileImplicitly()` for a file of a kind that may be embedded. */
  embedEligibleFile(this: Pinned<BundlerServices>, modulePath: Bytes, sourcePath: Bytes): boolean {
    const modulePath2 = cowDeref_U8s(toNative(modulePath));
    const sourcePath2 = cowDeref_U8s(toNative(sourcePath));
    if (this.namesWanted.runsInPlace) return false;
    if (this.assets.some(x => isAtOrBelow(sourcePath2, x.bytes())) || this.isFoundByPattern(sourcePath)) return false;
    // A file is embedded at its real path, where a read through a symlink does not find it, and a symlink may lead to a file of the application.
    const unlinked = findNodeModulesParent(sourcePath2) ?? dirname(sourcePath2);
    if (unlinked === null || isReachedThroughSymlink(unlinked, sourcePath2)) return false;
    // The levels above the root are already settled. They reach as far up as code does, and one level always exists.
    const root = withoutTrailingSep(this.namesWanted.rootDirectory);
    const highest = Math.max(countLexicalLevelsAbove(root, modulePath2), 1);
    const isEmbedded = countLexicalLevelsAbove(root, sourcePath2) <= highest && isRegularFile(sourcePath2) && isReadable(sourcePath2);
    if (isEmbedded) {
      using made = this.filesForFileSystem.lock();
      made.unsynchronizedValue.embed(sourcePath2);
    }
    return isEmbedded;
  }

  isFoundByPattern(this: Pinned<BundlerServices>, sourcePath: Bytes): boolean {
    using files = this.filesForFileSystem.lock();
    return files.unsynchronizedValue.dataFoundByPatterns.all().some(x => isSame(x, sourcePath));
  }

  /** The executable's folders reach as far above the root as code does. */
  isNearCode(this: Pinned<BundlerServices>, modulePath: Bytes, sourcePath: Bytes): boolean {
    const root = withoutTrailingSep(this.namesWanted.rootDirectory);
    if (isAtOrBelow(sourcePath, this.assetsRoot.bytes())) return true;
    const levels = countLexicalLevelsAbove(root, sourcePath);
    return levels > 0 && levels <= countLexicalLevelsAbove(root, modulePath);
  }

  isEmbeddableAsAsset(this: Pinned<BundlerServices>, modulePath: Bytes, sourcePath: Bytes): boolean {
    const modulePath2 = cowDeref_U8s(toNative(modulePath));
    const sourcePath2 = cowDeref_U8s(toNative(sourcePath));
    const all = this.assets;
    const vec = pinned(new Vec<Pinned<Buf>>());
    for (const item of all) {
      if (!isAtOrBelow(sourcePath2, item.bytes())) continue;
      vec.push(item);
    }
    let around = vec.all();
    if (around.length === 0) {
      if (!this.isNearCode(modulePath2, sourcePath2)) return false;
    } else {
      let found: boolean = true;
      for (;;) {
        const left = around;
        if (left.length === 0) break;
        around = subarray(left, 1);
        if (!isReachedThroughSymlink(left[0].bytes(), sourcePath2)) {
          found = false;
          break;
        }
      }
      if (!found) return false;
    }
    const result = caught(() => existsAtType(fdCwd(), zBoxAsZstr(zBoxFromBytes(sourcePath2))), ThrownSysErrorError);
    return !(result instanceof ThrownSysErrorError) && result === ExistsAtType.File;
  }

  takeFilesForFileSystem(this: Pinned<BundlerServices>): FilesForFileSystem {
    const made = this.filesForFileSystem.lock();
    let files: Pinned<FilesForFileSystem>;
    try {
      const old = pinned(made.unsynchronizedValue.moved());
      made.unsynchronizedValue.become(FilesForFileSystem.default());
      files = old;
    } finally {
      made.drop();
    }
    const found = files.dataFoundByPatterns;
    const seen = files.codeSeen;
    const all: Lasting<Pinned<Vec<Bytes>>[]> = [found, seen, files.implicitlyEmbedded];
    for (const paths of all) {
      sortPart(paths.room, 0, paths.length, (x, y) => orderOfBytes(x, y));
      paths.dedup((x, y) => isSame(x, y));
    }
    sortPart(files.warningsIfNotEmbedded.room, 0, files.warningsIfNotEmbedded.length, (x, y) => {
      const place = x[1].data.location;
      const place2: [Bytes, i32, i32] | null = place !== null ? [kept(place.file), place.line, place.column] : null;
      const text = x[1].data.text;
      const cow: Cow<Bytes, Pinned<Buf>> = text.kind === CowKind.Borrowed
        ? { kind: CowKind.Borrowed, value: text.value }
        : { kind: CowKind.Owned, value: pinned(Buf.of(text.value.bytes())) };
      const place3 = y[1].data.location;
      const place4: [Bytes, i32, i32] | null = place3 !== null ? [kept(place3.file), place3.line, place3.column] : null;
      const text2 = y[1].data.text;
      const cow2: Cow<Bytes, Pinned<Buf>> = text2.kind === CowKind.Borrowed
        ? { kind: CowKind.Borrowed, value: text2.value }
        : { kind: CowKind.Owned, value: pinned(Buf.of(text2.value.bytes())) };
      return (
        orderOfOptions(place2, place4, (x, y) => {
          const x2 = x[1];
          const x3 = y[1];
          const x4 = x[2];
          const x5 = y[2];
          return orderOfBytes(x[0], y[0]) || orderOf(x2, x3) || orderOf(x4, x5);
        }) || orderOfBytes(cowDeref_U8s(cow), cowDeref_U8s(cow2))
      );
    });
    files.warningsIfNotEmbedded.dedup((x, y) => {
      const place = x[1].data.location;
      const place2: [Bytes, i32, i32] | null = place !== null ? [kept(place.file), place.line, place.column] : null;
      const x2 = x[1].data.text;
      const cow: Cow<Bytes, Pinned<Buf>> = x2.kind === CowKind.Borrowed
        ? { kind: CowKind.Borrowed, value: x2.value }
        : { kind: CowKind.Owned, value: pinned(Buf.of(x2.value.bytes())) };
      const place3 = y[1].data.location;
      const place4: [Bytes, i32, i32] | null = place3 !== null ? [kept(place3.file), place3.line, place3.column] : null;
      const x3 = y[1].data.text;
      const cow2: Cow<Bytes, Pinned<Buf>> = x3.kind === CowKind.Borrowed
        ? { kind: CowKind.Borrowed, value: x3.value }
        : { kind: CowKind.Owned, value: pinned(Buf.of(x3.value.bytes())) };
      return (
        (place2 === null || place4 === null
          ? place2 === null && place4 === null
          : isSame(place2[0], place4[0]) && place2[1] === place4[1] && place2[2] === place4[2]) &&
        isSame(cowDeref_U8s(cow), cowDeref_U8s(cow2))
      );
    });
    return files.moved();
  }

  shutDown(this: Pinned<BundlerServices>): Vec<Pinned<OutputFile>> {
    const plugins = this.plugins;
    if (plugins !== null) plugins.shutDown();
    return this.embedded.intoOutputFiles();
  }

  withFileFinder<R>(this: Pinned<BundlerServices>, ask: (a: Resolver) => R): R {
    const made = this.fileFinders.lock();
    let idle: Resolver | null;
    try {
      idle = made.unsynchronizedValue.length > 0 ? made.unsynchronizedValue.pop() : null;
    } finally {
      made.drop();
    }
    let finder: Resolver;
    if (idle !== null) {
      finder = idle;
    } else {
      const conditions = pinned(Buf.of(AOT_CONDITION));
      finder = newFileFinder(this.context.getBundle().transpiler, [conditions]);
    }
    const answer = ask(finder);
    using made2 = this.fileFinders.lock();
    made2.unsynchronizedValue.push(finder);
    return answer;
  }

  workBesideEngine(this: Pinned<BundlerServices>, paths: PathsOfProgram): void {
    const wanted = this.namesWanted;
    const all = paths.entryPoints;
    const entryPoints = pinned(new Vec<BuildPaths>());
    entryPoints.reserve(all.length);
    for (const item of all) {
      const sourcePath = item.sourcePath.bytes();
      const publicPath = item.publicPath.bytes();
      entryPoints.push(new BuildPaths(sourcePath, publicPath));
    }
    const folders = paths.folders;
    const folders2 = pinned(new Vec<BuildPaths>());
    folders2.reserve(folders.length);
    for (const folder of folders) {
      const sourcePath = folder.sourcePath.bytes();
      const publicPath = folder.publicPath.bytes();
      folders2.push(new BuildPaths(sourcePath, publicPath));
    }
    const programFiles = paths.programFiles;
    const files = pinned(new Vec<BuildPaths>());
    files.reserve(programFiles.length);
    for (const programFile of programFiles) {
      const sourcePath = programFile.sourcePath.bytes();
      const publicPath = programFile.publicPath.bytes();
      files.push(new BuildPaths(sourcePath, publicPath));
    }
    const resolver = this.context.bundle.transpiler.resolver;
    const names = pinned(NamesOfPackages.default());
    withAstScope_UnitFn(() => {
      // A program that runs in place asks the disk, and one entry point is loaded by nobody.
      if (!wanted.runsInPlace && entryPoints.length > 1) {
        names.ofEntryPointsAndFolders.become(resolverFindPackageNames(resolver, entryPoints.all(), folders2.all()));
        names.pathAliases.become(resolverFindPathAliases(resolver, folders2.all()));
      }
      if (!wanted.runsInPlace) {
        names.nearer.become(resolverFindNearerPackages(resolver, folders2.all()));
        names.thatLeadOutside.become(resolverFindNamesThatLeadOutside(resolver, files.all(), entryPoints.all()));
      }
      if (wanted.loadsCodeFromDisk && files.length !== 0) {
        const root = new BuildPaths(wanted.rootDirectory, this.context.modulePrefix);
        names.further.become(resolverFindFurtherPackageNames(resolver, files.all(), root));
        return;
      }
    });
    using made = this.namesOfPackages.lock();
    made.unsynchronizedValue.become(names);
  }

  foldOptions(this: Pinned<BundlerServices>, atoms: Pinned<Interner>, log: Log): Pinned<FoldOptions> {
    "use inline";
    const options = this.context.options();
    return foldOptions(options, this.userDefinedNames, atoms, log);
  }

  define(this: Pinned<BundlerServices>): Pinned<Define> | null {
    return this.context.options().define;
  }

  outfile(this: Pinned<BundlerServices>): Bytes | null {
    "use inline";
    const resolver = this.context.getBundle().transpiler.resolver;
    return resolver.outfileOfBuild;
  }

  resolve(this: Pinned<BundlerServices>, request: ResolveRequest, log: Log): Resolution {
    "use inline";
    const plugins = this.plugins;
    if (plugins !== null) return plugins.resolve(request, log);
    return { kind: ResolutionKind.NotHandled };
  }

  hasResolvePlugins(this: Pinned<BundlerServices>): boolean {
    return this.plugins !== null;
  }

  isNamedByTsconfig(this: Pinned<BundlerServices>, search: FileSearch): boolean {
    "use inline";
    return this.withFileFinder(finder => fileFinderIsNamedByTsconfig(finder, search));
  }

  findFile(this: Pinned<BundlerServices>, host: DynHost, search: FileSearch): FoundCode {
    const found = this.withFileFinder(finder => fileFinderFind(finder, search));
    if (found.kind === FoundCodeKind.NotFound) {
      const failure = found.value;
      if (codeFailureIsRefusalOfPackageJson(failure) && search.kind !== CodeImportKind.EntryPoint) {
        const directory = pinned(Buf.of(driverHostToNative(search.directory)));
        toNativeInPlace(directory.bytes());
        using made = this.refusedNames.lock();
        made.unsynchronizedValue.push(
          new RefusedName(directory, Buf.of(search.specifier), (search.kind as CodeImportKind) === CodeImportKind.Require),
        );
      }
    }
    return found;
  }

  load(this: Pinned<BundlerServices>, request: LoadRequest, log: Log): Loaded {
    const plugins = this.plugins;
    const loaded = plugins !== null ? plugins.load(request, log) : request.load(log);
    return runBeforeParse(this.context, request.module, loaded, log);
  }

  hasLoadPlugin(this: Pinned<BundlerServices>, module: ModuleName): boolean {
    "use inline";
    const plugins = this.plugins;
    return (plugins !== null && plugins.hasLoadPlugin(module)) || hasBeforeParsePlugins(this.context);
  }

  finishDeferredLoads(this: Pinned<BundlerServices>, log: Log): Vec<Pinned<DeferredLoad>> {
    const plugins = this.plugins;
    if (plugins === null) return new Vec<Pinned<DeferredLoad>>();
    const all = plugins.finishDeferredLoads(log).all();
    const vec = pinned(new Vec<Pinned<DeferredLoad>>());
    vec.reserve(all.length);
    for (const [namespace, path, answer] of all) {
      const module: ModuleName = new ModuleName(namespace.bytes(), path.bytes());
      let answer2: Loaded | ThrownFailed;
      try {
        if (answer instanceof ThrownFailed) throw answer;
        answer2 = runBeforeParse(this.context, module, answer, log);
      } catch (e) {
        if (!(e instanceof ThrownFailed)) throw e;
        answer2 = e;
      }
      vec.push(new DeferredLoad(namespace.moved(), path.moved(), answer2));
    }
    return vec.moved();
  }

  dataUrlLoader(this: Pinned<BundlerServices>, url: Bytes): Loader | null {
    let result: Pinned<DataURL> | null | undefined;
    try {
      result = DataURL.parse(url);
    } catch (e) {
      if (!(e instanceof ThrownParseDataURLError)) throw e;
      result = undefined;
    }
    const url2 = result !== undefined ? result : null;
    if (url2 === null) return null;
    const category = url2.decodeMimeType().category;
    if (category === Category.Javascript) return Loader.Tsx;
    if (category === Category.Json) return Loader.Json;
    return null;
  }

  decodeDataUrl(this: Pinned<BundlerServices>, url: Bytes): Pinned<Buf> | null {
    let result: Pinned<DataURL> | null | undefined;
    try {
      result = DataURL.parse(url);
    } catch (e) {
      if (!(e instanceof ThrownParseDataURLError)) throw e;
      result = undefined;
    }
    const url2 = result !== undefined ? result : null;
    if (url2 === null) return null;
    return orNull(() => url2.decodeData(), ThrownDecodeDataError);
  }

  loaderOfBlob(this: Pinned<BundlerServices>, type: Bytes | null): Loader | null {
    // The constructor takes no type that is empty or holds more than printable ASCII. It keeps what goes with a name that it knows, and any other in lower case.
    if (!(type !== null && type.length !== 0 && type.every(x => x >= 32 && x <= 126))) return loaderFromMimeType(NONE());
    const known = byNameStatic(type);
    let kept: Pinned<Buf>;
    if (known !== null) {
      const x = known.value;
      const buf: Pinned<Buf> = x.kind === CowKind.Borrowed ? Buf.of(x.value) : x.value;
      kept = buf;
    } else {
      kept = mappedBytes(type, lower);
    }
    const kept2 = MimeType.init(kept.bytes());
    return loaderFromMimeType(kept2);
  }

  writeUrl(this: Pinned<BundlerServices>, text: Bytes, base: Bytes | null): Pinned<Buf> | null {
    const text2 = stringViewBorrowUtf8(text);
    const href = base === null ? hrefFromString(text2) : join(stringViewBorrowUtf8(base), text2);
    return !href.isDead() ? href.toOwnedSlice() : null;
  }

  assetPathsIgnoreContents(this: Pinned<BundlerServices>): boolean {
    return assetPathsIgnoreContents(this.context);
  }

  setEmbeddedContents(this: Pinned<BundlerServices>, file: SourceFile, log: Log): void {
    this.embedded.setContents(this.context, file, log);
  }

  keepWhereTextIsRefused(this: Pinned<BundlerServices>, refused: Pinned<RefusedText>): void {
    const record = new RefusedData(
      refused.isSyntaxError,
      refused.message,
      refused.line,
      refused.column,
      refused.offset >>> 0,
      refused.length >>> 0,
    );
    const record2 = pinned(encodeRefusedData(refused.path, record));
    using made = this.refusedData.lock();
    made.unsynchronizedValue.add(record2.bytes());
  }

  keepBytesOfDataFile(this: Pinned<BundlerServices>, sourcePath: Bytes): void {
    "use inline";
    using files = this.filesForFileSystem.lock();
    files.unsynchronizedValue.dataFoundByPatterns.push(kept(sourcePath));
  }

  keepPathOfCodeThatFileSystemSees(this: Pinned<BundlerServices>, sourcePath: Bytes): void {
    using made = this.filesForFileSystem.lock();
    made.unsynchronizedValue.codeSeen.push(kept(sourcePath));
  }

  embedsAssets(this: Pinned<BundlerServices>): boolean {
    return this.assets.length !== 0 && !this.namesWanted.runsInPlace;
  }

  highestAssetLevel(this: Pinned<BundlerServices>): usize {
    if (this.namesWanted.runsInPlace) return 0;
    const root = withoutTrailingSep(this.namesWanted.rootDirectory);
    const all = this.assets;
    let best: usize | null = null;
    let top: usize | null = null;
    for (const item of all) {
      const levelsAbove = countLevelsAbove(root, item.bytes());
      if (top === null || orderOf(levelsAbove, top) >= 0) {
        best = levelsAbove;
        top = levelsAbove;
      }
    }
    return best ?? 0;
  }

  isEmbeddableOnlyByAsset(this: Pinned<BundlerServices>, modulePath: Bytes, sourcePath: Bytes): boolean {
    "use inline";
    return !this.isFoundByPattern(sourcePath) && this.isEmbeddableAsAsset(modulePath, sourcePath);
  }

  isInAsset(this: Pinned<BundlerServices>, sourcePath: Bytes): boolean {
    const sourcePath2 = cowDeref_U8s(toNative(sourcePath));
    return this.assets.some(x => isAtOrBelow(sourcePath2, x.bytes()));
  }

  findPackageFolder(this: Pinned<BundlerServices>, modulePath: Bytes): Pinned<Buf> | null {
    const packageRoot = findPackageRoot(cowDeref_U8s(toNative(modulePath)));
    return packageRoot !== null ? Buf.of(packageRoot) : null;
  }

  searchMissesManifest(this: Pinned<BundlerServices>, modulePath: Bytes, folder: Bytes): boolean {
    const modulePath2 = cowDeref_U8s(toNative(modulePath));
    const folder2 = cowDeref_U8s(toNative(folder));
    const root = findPackageRoot(modulePath2);
    if (root === null) return false;
    if (this.namesWanted.runsInPlace) return false;
    const result = caught(() => existsAtType(fdCwd(), zBoxAsZstr(zBoxFromBytes(folder2))), ThrownSysErrorError);
    if (!(!(result instanceof ThrownSysErrorError) && result === ExistsAtType.Directory)) return false;
    using files = this.filesForFileSystem.lock();
    const all = files.unsynchronizedValue.embeddedManifests.all();
    let best: Bytes | null = null;
    let top: usize | null = null;
    for (const item of all) {
      const ancestor = dirname(item);
      if (!(ancestor !== null && isAtOrBelow(folder2, ancestor))) continue;
      const key = item.length;
      if (top === null || orderOf(key, top) >= 0) {
        best = item;
        top = key;
      }
    }
    const nearest = best !== null ? dirname(best) : null;
    if (nearest === null && isAtOrBelow(folder2, root)) return false;
    let current: Bytes | null = folder2;
    for (;;) {
      if (current === null) break;
      if (nearest !== null && isSame(nearest, current)) return false;
      const manifest = pinned(inFolder(current, letters("package.json")));
      let result: ExistsAtType | ThrownSysErrorError;
      try {
        const path = manifest.asSlice();
        result = existsAtType(fdCwd(), zBoxAsZstr(zBoxFromBytes(path)));
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result = e;
      }
      if (!(result instanceof ThrownSysErrorError)) return true;
      current = dirname(current);
    }
    return false;
  }

  isOwnModuleOfProject(this: Pinned<BundlerServices>, modulePath: Bytes): boolean {
    return !this.namesWanted.runsInPlace && findNodeModulesParent(cowDeref_U8s(toNative(modulePath))) === null;
  }

  isOnDisk(this: Pinned<BundlerServices>, modulePath: Bytes, sourcePath: Bytes): boolean {
    const modulePath2 = cowDeref_U8s(toNative(modulePath));
    const sourcePath2 = cowDeref_U8s(toNative(sourcePath));
    const holds =
      !this.namesWanted.runsInPlace &&
      this.isNearCode(modulePath2, sourcePath2) &&
      !(caught(() => existsAtType(fdCwd(), zBoxAsZstr(zBoxFromBytes(sourcePath2))), ThrownSysErrorError) instanceof ThrownSysErrorError);
    return holds;
  }

  isEmbeddingUndecided(this: Pinned<BundlerServices>, modulePath: Bytes, sourcePath: Bytes): boolean {
    "use inline";
    return this.isFoundByPattern(sourcePath) && this.isEmbeddableAsAsset(modulePath, sourcePath);
  }

  isAssetUnreachable(this: Pinned<BundlerServices>, modulePath: Bytes, sourcePath: Bytes): boolean {
    const modulePath2 = cowDeref_U8s(toNative(modulePath));
    const sourcePath2 = cowDeref_U8s(toNative(sourcePath));
    const root = withoutTrailingSep(this.namesWanted.rootDirectory);
    // Almost every file is below the root.
    if (this.namesWanted.runsInPlace || isAtOrBelow(sourcePath2, root)) return false;
    const all = this.assets;
    const holds =
      all.some(x => isAtOrBelow(sourcePath2, x.bytes())) &&
      countLexicalLevelsAbove(root, sourcePath2) >= 2 &&
      countLevelsAbove(root, modulePath2) === 0 &&
      !(caught(() => existsAtType(fdCwd(), zBoxAsZstr(zBoxFromBytes(sourcePath2))), ThrownSysErrorError) instanceof ThrownSysErrorError);
    return holds;
  }

  isEmbeddedImplicitly(this: Pinned<BundlerServices>, sourcePath: Bytes): boolean {
    const sourcePath2 = cowDeref_U8s(toNative(sourcePath));
    const files = this.filesForFileSystem.lock();
    try {
      return files.unsynchronizedValue.embeddedIndex.has(sourcePath2);
    } finally {
      files.drop();
    }
  }

  listFilesEmbeddedImplicitly(this: Pinned<BundlerServices>): Vec<Pinned<Buf>> {
    using files = this.filesForFileSystem.lock();
    const paths = mappedList<Bytes, Pinned<Buf>>(files.unsynchronizedValue.implicitlyEmbedded.all(), item => Buf.of(item));
    sortPart(paths.room, 0, paths.length, (x, y) => orderOfBytes(x.bytes(), y.bytes()));
    paths.dedup((x, y) => isSame(x.bytes(), y.bytes()));
    return paths.moved();
  }

  embedFileImplicitly(this: Pinned<BundlerServices>, entryPath: Bytes, modulePath: Bytes, sourcePath: Bytes): boolean {
    const entry = cowDeref_U8s(toNative(entryPath));
    const source = cowDeref_U8s(toNative(sourcePath));
    return (isInstalledPackageFile(source) || isNearestPackageJson(entry, source)) && this.embedEligibleFile(modulePath, sourcePath);
  }

  readWebAssembly(this: Pinned<BundlerServices>, sourcePath: Bytes): Pinned<Buf> | null {
    const source = cowDeref_U8s(toNative(sourcePath));
    if (!isRegularFile(source)) return null;
    const bytes: Pinned<Buf> | null = orNull(() => File.readFromFd(fdCwd(), source), ThrownSysErrorError);
    if (bytes === null) return null;
    return startsWithText(bytes.bytes(), "\u0000asm\u0001\u0000\u0000\u0000") ? bytes : null;
  }

  embedNamedFile(this: Pinned<BundlerServices>, modulePath: Bytes, sourcePath: Bytes): boolean {
    const source = cowDeref_U8s(toNative(sourcePath));
    return (
      isInstalledPackageFile(source) && !isPackageJson(source) && !isNativeProgram(source) && this.embedEligibleFile(modulePath, sourcePath)
    );
  }

  listFilesToEmbed(this: Pinned<BundlerServices>, folder: Bytes, reachesBelow: boolean): Vec<Pinned<Buf>> {
    const folder2 = cowDeref_U8s(toNative(folder));
    const folder3 = withoutTrailingSep(folder2);
    if (reachesBelow && isInstalledPackageFile(folder3)) return listFilesBelow(folder3);
    if (!reachesBelow && findNodeModulesParent(folder3) !== null) {
      const folder = listFolder(folder3);
      return folder !== null ? folder[0].moved() : new Vec<Pinned<Buf>>();
    }
    return new Vec<Pinned<Buf>>();
  }

  listExcludedFolder(this: Pinned<BundlerServices>, folder: Bytes): Pinned<Vec<Pinned<Buf>>> | null {
    const folder2 = cowDeref_U8s(toNative(folder));
    const folder3 = withoutTrailingSep(folder2);
    if (this.assets.some(x => isAtOrBelow(folder3, x.bytes())) || !isAtOrBelow(folder3, this.assetsRoot.bytes())) return null;
    const bufs = listFolder(folder3);
    return bufs !== null ? bufs[0] : null;
  }

  findSymlinkInAsset(this: Pinned<BundlerServices>, sourcePath: Bytes): Pinned<Buf> | null {
    const sourcePath2 = cowDeref_U8s(toNative(sourcePath));
    const all = this.assets;
    let best: Pinned<Buf> | null = null;
    let top: usize | null = null;
    for (const item of all) {
      if (!isAtOrBelow(sourcePath2, item.bytes())) continue;
      const key = item.length;
      if (top === null || orderOf(key, top) >= 0) {
        best = item;
        top = key;
      }
    }
    if (best === null) return null;
    const from = best.length + 1;
    const end = sourcePath2.length;
    const all2: Lasting<usize[]> = [sourcePath2.length];
    const vec = pinned(new Vec<usize>());
    for (let item = from; item < end; item++) {
      if (!isSep(sourcePath2[item])) continue;
      vec.push(item);
    }
    vec.add(all2);
    let left = vec.all();
    let link: Bytes | null = null;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const item = left2[0];
      const name = sourcePath2.subarray(0, item);
      if (isReachedThroughSymlink(best.bytes(), name)) {
        link = sourcePath2.subarray(0, item);
        break;
      }
    }
    if (link === null) return null;
    return Buf.of(link);
  }

  warnIfNotEmbedded(this: Pinned<BundlerServices>, sourcePath: Bytes, warning: Msg): void {
    "use inline";
    using files = this.filesForFileSystem.lock();
    files.unsynchronizedValue.warningsIfNotEmbedded.push([kept(sourcePath), warning]);
  }

  parseData(this: Pinned<BundlerServices>, file: SourceFile, atoms: Pinned<Interner>, log: Log): DataModule {
    return parseData(this.context, this.embedded, file, atoms, log);
  }

  bundlePages(this: Pinned<BundlerServices>, pages: Lasting<Bytes[]>, log: Log): Vec<Pinned<Buf>> {
    return bundlePages(this.context, this.embedded, pages, log);
  }

  compileComponents(this: Pinned<BundlerServices>, file: Pinned<ComponentFile>, observer: Observer): boolean {
    "use inline";
    const room = Log.init();
    return compileComponents(this.context, file, observer, room);
  }

  expandGlobs(this: Pinned<BundlerServices>, file: Pinned<ComponentFile>): Vec<Pinned<ExpandedImportMetaGlob>> {
    "use inline";
    const room = Log.init();
    return expandGlobs(this.context, file, room);
  }

  checkEmbeddedFiles(this: Pinned<BundlerServices>, log: Log): void {
    this.embedded.checkNames(log);
  }
}

export function isAtOrBelow(path: Bytes, ancestor: Bytes): boolean {
  const rest = stripPrefixBytes(path, ancestor);
  return rest !== null && (rest.length === 0 || isSep(rest[0]));
}

function isPackageJson(path: Bytes): boolean {
  return isText(basename(path), "package.json");
}

/** `folder` keeps its spelling: paths are compared by their bytes here. */
function inFolder(folder: Bytes, name: Bytes): GenericPath<Pinned<HeapBackend>> {
  "use inline";
  const path = pinned(GenericPath.fromU8(folder));
  path.push(name);
  return path.moved();
}

function countLevelsAbove(root: Bytes, asset: Bytes): usize {
  const writtenFolder = dirname(asset);
  if (writtenFolder === null) return 0;
  const buffer = pinned(pathBufferPoolGet());
  try {
    const realFolder: Bytes | null = orNull(() => realpath(zBoxAsZstr(zBoxFromBytes(writtenFolder)), buffer.buf), ThrownSysErrorError);
    let found: boolean = false;
    for (const item of [realFolder, writtenFolder] as const) {
      if (item === null) continue;
      if (isAtOrBelow(item, root)) {
        found = true;
        break;
      }
    }
    if (found) return 0;
    const relative = pinned(GenericPath.relative(root, realFolder ?? writtenFolder));
    const steps = pinned(bunPathsComponents(relative.asSlice()));
    let count = 0;
    for (let next = steps.next(); next !== null; next = steps.next()) {
      if (!isText(next, "..")) break;
      count++;
    }
    return count;
  } finally {
    buffer.drop();
  }
}

const LOCK_FILES: Lasting<Bytes[]> = [
  letters("bun.lock"),
  letters("bun.lockb"),
  letters("npm-shrinkwrap.json"),
  letters("package-lock.json"),
  letters("pnpm-lock.yaml"),
  letters("yarn.lock"),
];

/** `path` is below a folder that is directly below `node_modules`, or below a scope there, and holds a `package.json`. Hidden files, files in hidden folders and lock files don't count. */
function isInstalledPackageFile(path: Bytes): boolean {
  const iterator: Pinned<Split<u8, Bytes>> = new Split<u8, Bytes>(path, given => isSep(given), false);
  const segments = pinned(new Vec<Bytes>());
  for (let next = iterator.next_2(); next !== null; next = iterator.next_2()) segments.push(next);
  const bytess = segments.all();
  const innermost = lastPositionFrom(0, bytess.length, i => isText(bytess[i], "node_modules"));
  if (innermost === null) return false;
  const below = subarray(segments.room, innermost + 1, segments.length);
  const isScoped = below.length > 0 && holdsFor(below[0], it => it.length > 0 && it[0] === ch("@"));
  const packageDepth = isScoped ? 2 : 1;
  let holds: boolean = below.length <= packageDepth || below.some(x => x.length > 0 && x[0] === ch("."));
  if (!holds) {
    if (below.length > 0) {
      const item = below[below.length - 1];
      holds =
        isSame(item, LOCK_FILES[0]) ||
        isSame(item, LOCK_FILES[1]) ||
        isSame(item, LOCK_FILES[2]) ||
        isSame(item, LOCK_FILES[3]) ||
        isSame(item, LOCK_FILES[4]) ||
        isSame(item, LOCK_FILES[5]);
    } else {
      holds = false;
    }
  }
  if (holds) return false;
  const to = innermost + packageDepth + 1;
  let sum: usize = 0;
  for (let i = 0; i < to; i++) sum += segments.room[i].length + 1;
  const manifest = zBoxFromBytes_VecU8(concat(path.subarray(0, sum), letters("package.json")));
  const kind = caught(() => existsAtType(fdCwd(), zBoxAsZstr(manifest)), ThrownSysErrorError);
  if (!(kind instanceof ThrownSysErrorError) && kind === ExistsAtType.File) return true;
  return false;
}

/** Without the packages below it. */
function listFilesBelow(folder: Bytes): Vec<Pinned<Buf>> {
  const pending = pinned(vecOf<Pinned<Buf>>([Buf.of(folder)]));
  const below = pinned(new Vec<Pinned<Buf>>());
  while (pending.length > 0) {
    const folder = pending.pop();
    const bufs = listFolder(folder.bytes());
    if (bufs !== null) {
      const [files, folders] = bufs;
      below.add(files.all());
      for (const folder of folders.all()) {
        if (isText(basename(folder.bytes()), "node_modules")) continue;
        pending.push(folder);
      }
    }
  }
  sortPart(below.room, 0, below.length, (x, y) => orderOfBytes(x.bytes(), y.bytes()));
  return below.moved();
}

/** The paths of the files and the folders in `folder` itself. */
function listFolder(folder: Bytes): [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>] | null {
  const result: Pinned<File> | null = orNull(() => File.fromFd(openDirForIteration(fdCwd(), folder)), ThrownSysErrorError);
  if (result === null) return null;
  using directory = result;
  const entries = iterate(directory.handle);
  const files = pinned(new Vec<Pinned<Buf>>());
  const folders = pinned(new Vec<Pinned<Buf>>());
  const path = pinned(GenericPath.fromU8(folder));
  for (;;) {
    let iteratorResult: Pinned<IteratorResult> | null | undefined;
    try {
      iteratorResult = entries.next();
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      iteratorResult = undefined;
    }
    if (iteratorResult === undefined) return null;
    if (iteratorResult === null) break;
    const kind = iteratorResult.kind;
    let list: Pinned<Vec<Pinned<Buf>>>;
    if (kind === FileKind.File) list = files;
    else if (kind === FileKind.Directory) list = folders;
    else continue;
    using made = pinned(path.pushScoped(iteratorResult.name));
    list.push(Buf.of(made.path.asSlice()));
  }
  return [files, folders];
}

/** A program or a library of machine code. A process is started from it, or it is loaded. */
function isNativeProgram(path: Bytes): boolean {
  if (!isRegularFile(path)) return false;
  const result = caught((): Pinned<File> => File.openat(fdCwd(), path, RDONLY, 0), ThrownSysErrorError);
  if (!!(result instanceof ThrownSysErrorError)) return false;
  using file = result;
  const start = zeros(4);
  let read: usize;
  try {
    read = file.readAll(start);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    read = 0;
  }
  const start2 = start.subarray(0, read);
  return (
    isSame(start2, ELF) ||
    startsWithText(start2, "MZ") ||
    isSame(start2, MACH_O[0]) ||
    isSame(start2, MACH_O[1]) ||
    isSame(start2, MACH_O[2]) ||
    isSame(start2, MACH_O[3]) ||
    isSame(start2, MACH_O[4])
  );
}

const ELF: Bytes = bytesOf("\x7fELF");

const MACH_O: [Bytes, Bytes, Bytes, Bytes, Bytes] = [
  letters("\xfe\xed\xfa\xce"),
  letters("\xfe\xed\xfa\xcf"),
  letters("\xce\xfa\xed\xfe"),
  letters("\xcf\xfa\xed\xfe"),
  letters("\xca\xfe\xba\xbe"),
];

function isReadable(path: Bytes): boolean {
  const made = caught((): Pinned<File> => File.openat(fdCwd(), path, RDONLY, 0), ThrownSysErrorError);
  try {
    return !(made instanceof ThrownSysErrorError);
  } finally {
    if (!(made instanceof ThrownSysErrorError)) made.drop();
  }
}

/** The folder that holds the outermost `node_modules` of `path`. */
function findNodeModulesParent(path: Bytes): Bytes | null {
  let start: usize = 0;
  const iterator: Pinned<Split<u8, Bytes>> = new Split<u8, Bytes>(path, given => isSep(given), false);
  for (let segment = iterator.next_2(); segment !== null; segment = iterator.next_2()) {
    if (isText(segment, "node_modules")) return path.subarray(0, Math.max(start, 1) - 1);
    start += segment.length + 1;
  }
  return null;
}

/** The folder of the innermost installed package that `path` lies in. */
function findPackageRoot(path: Bytes): Bytes | null {
  const segments = pinned(new Vec<[Bytes, usize]>());
  let start: usize = 0;
  const iterator: Pinned<Split<u8, Bytes>> = new Split<u8, Bytes>(path, given => isSep(given), false);
  for (let segment = iterator.next_2(); segment !== null; segment = iterator.next_2()) {
    start += segment.length + 1;
    segments.push([segment, start - 1]);
  }
  const all = segments.all();
  const store = lastPositionFrom(0, all.length, i => isText(all[i][0], "node_modules"));
  if (store === null) return null;
  const at = store + 1;
  if (at >= segments.length) return null;
  const segmentsAll = segments.room[at][0];
  const isScoped = segmentsAll.length > 0 && segmentsAll[0] === ch("@");
  const at2 = store + (isScoped ? 2 : 1);
  if (at2 >= segments.length) return null;
  const end = segments.room[at2][1];
  return path.subarray(0, end);
}

/** `path` is an existing file. */
function isNearestPackageJson(entryPath: Bytes, path: Bytes): boolean {
  const pathDirname = dirname(path);
  const holder = pathDirname !== null ? (isText(basename(path), "package.json") ? pathDirname : null) : null;
  let folder = dirname(entryPath);
  for (;;) {
    if (!(holder !== null && folder !== null)) break;
    const nearer = pinned(inFolder(folder, letters("package.json")));
    if (
      isSame(folder, holder) ||
      !(caught(() => existsAtType(fdCwd(), nearer.asSlice()), ThrownSysErrorError) instanceof ThrownSysErrorError)
    )
      return isSame(folder, holder);
    const currentDirname = dirname(folder);
    folder = currentDirname !== null && currentDirname.length < folder.length ? currentDirname : null;
  }
  return false;
}

/** Embedding an asset's folder does not follow symlinks below it, so their targets are not embedded. `asset` itself may be a symlink. */
function isReachedThroughSymlink(asset: Bytes, path: Bytes): boolean {
  const first = pinned(pathBufferPoolGet());
  const second = pinned(pathBufferPoolGet());
  using first2: Pinned<PoolGuard> = first;
  using second2: Pinned<PoolGuard> = second;
  const realAsset: Bytes | null = orNull(() => realpath(zBoxAsZstr(zBoxFromBytes(asset)), first.buf), ThrownSysErrorError);
  const realPath: Bytes | null = orNull(() => realpath(zBoxAsZstr(zBoxFromBytes(path)), second.buf), ThrownSysErrorError);
  let holds: boolean;
  if (realAsset !== null && realPath !== null) {
    const rest = stripPrefixBytes(realPath, realAsset);
    const prefixBytes = stripPrefixBytes(path, asset);
    holds = rest === null || prefixBytes === null ? rest === null && prefixBytes === null : isSame(rest, prefixBytes);
  } else {
    holds = false;
  }
  return !holds;
}

/** Purely lexical, because the executable does not follow symlinks. */
function countLexicalLevelsAbove(root: Bytes, written: Bytes): usize {
  const folder = dirname(written) ?? written;
  const relative = pinned(GenericPath.relative(root, folder));
  const steps = pinned(bunPathsComponents(relative.asSlice()));
  let count = 0;
  for (let next = steps.next(); next !== null; next = steps.next()) {
    if (!isText(next, "..")) break;
    count++;
  }
  return count;
}

export class NamesWanted implements Value {
  constructor(
    readonly runsInPlace: boolean,
    readonly loadsCodeFromDisk: boolean,
    readonly rootDirectory: Bytes,
  ) {}
}

class NamesOfPackages implements Value {
  constructor(
    readonly ofEntryPointsAndFolders: Inline<Pinned<Vec<Pinned<PackageName>>>>,
    readonly pathAliases: Inline<Pinned<Vec<PathAlias>>>,
    readonly nearer: Inline<Pinned<Vec<Pinned<PackageName>>>>,
    readonly thatLeadOutside: Inline<Pinned<Vec<Pinned<PackageName>>>>,
    readonly further: Inline<Pinned<Vec<Pinned<FurtherPackageName>>>>,
  ) {}

  moved(): NamesOfPackages {
    return new NamesOfPackages(
      this.ofEntryPointsAndFolders.moved(),
      this.pathAliases.moved(),
      this.nearer.moved(),
      this.thatLeadOutside.moved(),
      this.further.moved(),
    );
  }

  become(this: Pinned<NamesOfPackages>, other: NamesOfPackages): void {
    this.ofEntryPointsAndFolders.become(other.ofEntryPointsAndFolders);
    this.pathAliases.become(other.pathAliases);
    this.nearer.become(other.nearer);
    this.thatLeadOutside.become(other.thatLeadOutside);
    this.further.become(other.further);
  }

  static default(): NamesOfPackages {
    "use inline";
    return new NamesOfPackages(
      /* ofEntryPointsAndFolders */ new Vec<Pinned<PackageName>>(),
      new Vec<PathAlias>(),
      /* nearer */ new Vec<Pinned<PackageName>>(),
      /* thatLeadOutside */ new Vec<Pinned<PackageName>>(),
      new Vec<Pinned<FurtherPackageName>>(),
    );
  }
}

/** Where they lie on the disk of the build, ascending. */
export class FilesForFileSystem implements Value {
  constructor(
    /** The data files that a path made at run time may name. */
    readonly dataFoundByPatterns: Inline<Pinned<Vec<Bytes>>>,
    /** The compiled files that `node:fs` finds in the executable. Empty where there is no such data file. */
    readonly codeSeen: Inline<Pinned<Vec<Bytes>>>,
    /** `SourceProvider.embedFileImplicitly`. */
    readonly implicitlyEmbedded: Inline<Pinned<Vec<Bytes>>>,
    /** What that list holds, and each `package.json` of it. */
    readonly embeddedIndex: Inline<Pinned<HashSet<Bytes, typeof OfBytes2>>>,
    readonly embeddedManifests: Inline<Pinned<Vec<Bytes>>>,
    /** A data file's path and the warning if `node:fs` can't find it. Sorted, without duplicates. */
    readonly warningsIfNotEmbedded: Inline<Pinned<Vec<[Bytes, Msg]>>>,
  ) {}

  become(this: Pinned<FilesForFileSystem>, other: FilesForFileSystem): void {
    this.dataFoundByPatterns.become(other.dataFoundByPatterns);
    this.codeSeen.become(other.codeSeen);
    this.implicitlyEmbedded.become(other.implicitlyEmbedded);
    this.embeddedIndex.become(other.embeddedIndex);
    this.embeddedManifests.become(other.embeddedManifests);
    this.warningsIfNotEmbedded.become(other.warningsIfNotEmbedded);
  }

  moved(): FilesForFileSystem {
    return new FilesForFileSystem(
      this.dataFoundByPatterns.moved(),
      this.codeSeen.moved(),
      this.implicitlyEmbedded.moved(),
      this.embeddedIndex.moved(),
      this.embeddedManifests.moved(),
      this.warningsIfNotEmbedded.moved(),
    );
  }

  static default(): FilesForFileSystem {
    "use inline";
    return new FilesForFileSystem(
      /* dataFoundByPatterns */ new Vec<Bytes>(),
      /* codeSeen */ new Vec<Bytes>(),
      /* implicitlyEmbedded */ new Vec<Bytes>(),
      /* embeddedIndex */ HashSet.default2(OfBytes2),
      /* embeddedManifests */ new Vec<Bytes>(),
      /* warningsIfNotEmbedded */ new Vec<[Bytes, Msg]>(),
    );
  }

  embed(this: Pinned<FilesForFileSystem>, path: Bytes): void {
    if (this.embeddedIndex.insert(kept(path))) {
      this.implicitlyEmbedded.push(kept(path));
      if (isPackageJson(path)) this.embeddedManifests.push(kept(path));
    }
  }

  takeOut(this: Pinned<FilesForFileSystem>, isOut: (a: Bytes) => boolean): void {
    this.implicitlyEmbedded.retain(it => !isOut(it));
    this.embeddedIndex.retain_2(it => !isOut(it));
    this.embeddedManifests.retain(it => !isOut(it));
  }
}
