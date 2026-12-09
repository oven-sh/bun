"use on demand";
"use among threads";
import type { JSObject } from "../../../../bun/rust/script.ts";
import { Buf, orderOfBytes } from "../../../rust/buf.ts";
import { type Bytes, isSame, kept } from "../../../rust/bytes.ts";
import { Ref, caught } from "../../../rust/core.ts";
import { Vec, pinned, sortPart } from "../../../rust/vec.ts";
import { letters } from "dough";
import type { TargetImageForm } from "../../aot/engine/shared.ts";
import { encodeLoadersGivenToBuild } from "../../aot/module-keys.ts";
import type { ModuleList } from "../../aot/module-list.ts";
import { type Compilation, ThrownBuildFailed } from "../../aot/interface/compile.ts";
import { statisticsDefault } from "../../aot/interface/statistics.ts";
import { Log } from "../../ast/index.ts";
import { OptionsInput, optionsFromBundler } from "./options.ts";
import { type AotEntryPoint, EntryPointNames, finishBuild } from "./output.ts";
import { absolutePath } from "./paths.ts";
import { BundlerServices, BundlerServicesAsSourceProvider, type FilesForFileSystem, NamesWanted, isAtOrBelow } from "./services.ts";
import { BundleV2, type CompletionHandle, type FileMap } from "../bundle-v2.ts";
import type { OutputFile } from "../output-file.ts";
import type { Transpiler } from "../transpiler.ts";
import { dropBundleV2 } from "../../common/members.ts";
import type { ContextId } from "../../event-loop/concurrent-task.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { bunAotCompile } from "../../model/aot-interface/linked.ts";
import { appendTo } from "../../model/ast.ts";
import type { DynAny_3 } from "../../model/core/any.ts";
import type { AnyEventLoop } from "../../model/event-loop/any-event-loop.ts";
import type { AotOptions } from "../../options-types/aot-options.ts";
import { withoutTrailingSep } from "../../paths/index.ts";
import { FileSystem } from "../../resolver/index.ts";
import {
  BuildPaths,
  FurtherPackageName,
  type PackageName,
  type PathAlias,
  addHiddenNames,
  addWrittenNames,
  resolverFindHiddenNames,
  resolverPassOverOutfile,
} from "../../resolver/package-names.ts";
import { wakeIdleRegionThreads } from "../../sema/driver/compile/threads.ts";
import type { Libs } from "../../sema/driver/index.ts";

export class PluginSetup implements Value {
  constructor(
    readonly plugins: JSObject,
    readonly context: ContextId,
    readonly completion: CompletionHandle,
  ) {}
}

export class AotBuildRequest implements Value {
  constructor(
    readonly transpiler: Transpiler,
    readonly entryPoints: Lasting<Bytes[]>,
    readonly assets: Lasting<Bytes[]>,
    readonly options: Pinned<AotOptions>,
    readonly executableIdentity: Inline<Bytes, 16>,
    readonly imageForm: TargetImageForm | null,
    readonly modulePrefix: Bytes,
    /** The absolute path of the executable that the build writes. */
    readonly outfile: Bytes | null,
    /** The real path of the file that the executable replaces, if any. */
    readonly replacedFile: Bytes | null,
    /**
     * `transpiler.log`. The resolver and the bundler write through that pointer while the build
     * runs, so no reference to the log is held across a call that may reach them.
     */
    readonly log: Log | null,
    readonly eventLoop: Gc<Ref<AnyEventLoop>> | null,
    readonly workerPool: true | null,
    readonly plugins: PluginSetup | null,
    readonly fileMap: Pinned<FileMap> | null,
    readonly typescriptLibs: Libs,
  ) {}
}

export class AotBuild implements Value {
  constructor(
    /** `Compilation.rootFoldersSpelled` */
    readonly rootFoldersSpelled: Inline<Pinned<Buf>>,
    /** `Compilation.levelsAboveRoot` */
    readonly levelsAboveRoot: usize,
    /** `Compilation.holdsSourcePaths` */
    readonly holdsSourcePaths: boolean,
    readonly namesPlugin: boolean,
    /** `Compilation.namesAddedToBuiltins` */
    readonly namesAddedToBuiltins: Inline<Pinned<Vec<[u32, Pinned<Buf>]>>>,
    /** `Resolver.find_further_package_names` */
    readonly furtherPackageNames: Inline<Pinned<Vec<Pinned<FurtherPackageName>>>>,
    /** `CompiledProgram.refusedData` */
    readonly refusedData: Inline<Pinned<Buf>>,
    readonly filesForFileSystem: Inline<Pinned<FilesForFileSystem>>,
    /** Whether `AotBuildRequest.replacedFile` is a source of the program or an embedded file. */
    public isSourceReplaced: boolean,
    /** `CompiledProgram.loadersGivenToBuild` */
    readonly loadersGivenToBuild: Inline<Pinned<Buf>>,
    readonly outputFiles: Inline<Pinned<Vec<Pinned<OutputFile>>>>,
    readonly engine: DynAny_3,
    /** `Compilation.startsWorkersFromUnseenCode` */
    readonly startsWorkersFromUnseenCode: boolean,
    readonly entryPoints: Inline<Pinned<Vec<AotEntryPoint>>>,
    readonly rootDirectory: Inline<Pinned<Buf>>,
    /** The names of packages that lead to entry points. The positions are those in `entryPoints`. */
    readonly packageNames: Inline<Pinned<Vec<Pinned<PackageName>>>>,
    /** "paths" and "baseUrl" of the tsconfig.json files of the program. */
    readonly pathAliases: Inline<Pinned<Vec<PathAlias>>>,
    readonly texts: DynAny_3,
    readonly statistics: DynAny_3,
    /** For a build that writes a metafile. */
    readonly modules: ModuleList | null,
  ) {}

  moved(): AotBuild {
    return new AotBuild(
      this.rootFoldersSpelled.moved(),
      this.levelsAboveRoot,
      this.holdsSourcePaths,
      this.namesPlugin,
      this.namesAddedToBuiltins.moved(),
      this.furtherPackageNames.moved(),
      this.refusedData.moved(),
      this.filesForFileSystem.moved(),
      this.isSourceReplaced,
      this.loadersGivenToBuild.moved(),
      this.outputFiles.moved(),
      this.engine,
      this.startsWorkersFromUnseenCode,
      this.entryPoints.moved(),
      this.rootDirectory.moved(),
      this.packageNames.moved(),
      this.pathAliases.moved(),
      this.texts,
      this.statistics,
      this.modules,
    );
  }
}

export class AotBuildFailure implements Value {
  constructor(readonly statistics: DynAny_3) {}
}

export function aotBuild(request: Pinned<AotBuildRequest>): AotBuild {
  const transpiler = request.transpiler;
  const entryPoints = request.entryPoints;
  const assets = request.assets;
  const { options: aot, modulePrefix, outfile, replacedFile, log, eventLoop, workerPool, plugins, fileMap, typescriptLibs } = request;
  if (outfile !== null) resolverPassOverOutfile(transpiler.resolver, outfile);
  const isRootWritten = transpiler.options.rootDir.length !== 0;
  const input = pinned(
    new OptionsInput(
      transpiler.options,
      entryPoints,
      assets,
      aot,
      modulePrefix,
      typescriptLibs,
      fileMap,
      /* workingDirectory */ FileSystem.get().topLevelDir(),
      /* nodePath */ transpiler.env!.get(letters("NODE_PATH")),
    ),
  );
  const options = optionsFromBundler(input, log!);
  if (options === null) throw new ThrownAotBuildFailure(new AotBuildFailure(statisticsDefault()));
  transpiler.options.rootDir = kept(options.paths.rootDirectory.bytes());
  transpiler.resolver.opts.rootDir = kept(transpiler.options.rootDir);
  const bundle = BundleV2.initWithoutStartingThreads(transpiler, null, eventLoop, workerPool);
  let bundleLives = true;
  try {
    bundle.fileMap = fileMap;
    if (plugins !== null) {
      bundle.plugins = plugins.plugins;
      bundle.pluginContext = plugins.context;
      bundle.completion = plugins.completion;
    }
    const workingDirectory = FileSystem.get().topLevelDir();
    const workingDirectory2 = withoutTrailingSep(workingDirectory);
    const all: Pinned<Vec<Pinned<Buf>>> = new Vec<Pinned<Buf>>();
    all.reserve(assets.length);
    for (const asset of assets) {
      const path = pinned(absolutePath(workingDirectory2, asset));
      all.push(Buf.of(withoutTrailingSep(path.bytes())));
    }
    const assetsByAbsolutePaths: Lasting<Pinned<Buf>[]> = all.all();
    // `options::rootDirectory` widens a root that nobody wrote to the assets below the working directory.
    const rootDirectory = options.paths.rootDirectory.bytes();
    const isRootWidened = !isRootWritten && isAtOrBelow(rootDirectory, workingDirectory2);
    const assetsRoot = isRootWidened ? pinned(Buf.of(workingDirectory2)) : pinned(Buf.of(rootDirectory));
    const services = pinned(
      BundlerServices.new(
        bundle,
        modulePrefix,
        aot.userDefinedNames.all(),
        new NamesWanted(aot.runsInPlace, aot.loadsCodeFromDisk, kept(options.paths.rootDirectory.bytes())),
      )
        .withAssets(assetsByAbsolutePaths, assetsRoot)
        .withOptions(options, workingDirectory2),
    );
    const saidByCompiler = Log.init();
    const result = caught(
      (): Pinned<Compilation> => bunAotCompile(options, new BundlerServicesAsSourceProvider(services), saidByCompiler),
      ThrownBuildFailed,
    );
    appendTo(saidByCompiler, log!);
    let levelsAboveRoot: usize;
    if (!(result instanceof ThrownBuildFailed)) {
      const compilation = result as Pinned<Compilation>;
      levelsAboveRoot = compilation.levelsAboveRoot;
    } else {
      levelsAboveRoot = 0;
    }
    const refusedNames = pinned(services.takeRefusedNames());
    const refusedData = pinned(services.takeRefusedData());
    const filesForFileSystem = pinned(services.takeFilesForFileSystem());
    const foundBesideEngine = pinned(services.takeNamesOfPackages());
    const embedded = pinned(services.shutDown());
    let packageNames: Pinned<Vec<Pinned<PackageName>>>;
    let pathAliases: Pinned<Vec<PathAlias>>;
    done: {
      if (!(result instanceof ThrownBuildFailed)) {
        const compilation = result as Pinned<Compilation>;
        if (!aot.runsInPlace && compilation.summary.entryPoints.length > 1) {
          // A program that runs in place asks the disk, and one entry point is loaded by nobody.
          const entryPointPathss = compilation.summary.entryPoints.all();
          const entryPoints = pinned(new Vec<BuildPaths>());
          entryPoints.reserve(entryPointPathss.length);
          for (const item of entryPointPathss) {
            const sourcePath = item.sourcePath.bytes();
            const publicPath = item.publicPath.bytes();
            entryPoints.push(new BuildPaths(sourcePath, publicPath));
          }
          const compilationEntryPointPathss = compilation.namesOfWorkerFiles.all();
          const written = pinned(new Vec<BuildPaths>());
          written.reserve(compilationEntryPointPathss.length);
          for (const item of compilationEntryPointPathss) {
            const sourcePath = item.sourcePath.bytes();
            const publicPath = item.publicPath.bytes();
            written.push(new BuildPaths(sourcePath, publicPath));
          }
          const names = foundBesideEngine.ofEntryPointsAndFolders;
          const names2 = pinned(addWrittenNames(names, written.all(), entryPoints.all()));
          packageNames = names2;
          pathAliases = foundBesideEngine.pathAliases;
          break done;
        }
      }
      packageNames = new Vec<Pinned<PackageName>>();
      pathAliases = new Vec<PathAlias>();
    }
    let packageNames2: Pinned<Vec<Pinned<PackageName>>>;
    if (!(result instanceof ThrownBuildFailed) && !aot.runsInPlace) {
      const names = pinned(addHiddenNames(packageNames, foundBesideEngine.nearer));
      packageNames2 = addHiddenNames(names, foundBesideEngine.thatLeadOutside);
    } else {
      packageNames2 = packageNames;
    }
    // A program that runs in place reads the package.json files itself.
    const x = !(result instanceof ThrownBuildFailed) && !aot.runsInPlace && refusedNames.length !== 0;
    let packageNames3: Pinned<Vec<Pinned<PackageName>>>;
    if (x) {
      const root = new BuildPaths(options.paths.rootDirectory.bytes(), modulePrefix);
      const resolver = bundle.transpiler.resolver;
      packageNames3 = addHiddenNames(packageNames2, resolverFindHiddenNames(resolver, refusedNames.all(), root, levelsAboveRoot));
    } else {
      packageNames3 = packageNames2;
    }
    const furtherPackageNames = !(result instanceof ThrownBuildFailed)
      ? foundBesideEngine.further
      : pinned(new Vec<Pinned<FurtherPackageName>>());
    if (!(result instanceof ThrownBuildFailed)) {
      const compilation = result as Pinned<Compilation>;
      for (const item of compilation.namesFollowed.all()) {
        const publicPathForRequire = item.publicPathForRequire;
        const publicPathForImport = item.publicPathForImport;
        furtherPackageNames.push(
          new FurtherPackageName(
            /* path */ item.folderAndNameAsWritten.clone(),
            /* required */ publicPathForRequire !== null ? publicPathForRequire.clone() : null,
            /* imported */ publicPathForImport !== null ? publicPathForImport.clone() : null,
            /* hidesOtherPaths */ false,
          ),
        );
      }
      sortPart(furtherPackageNames.room, 0, furtherPackageNames.length, (x, y) => orderOfBytes(x.path.bytes(), y.path.bytes()));
    }
    bundleLives = false;
    dropBundleV2(bundle);
    wakeIdleRegionThreads();
    if (!(result instanceof ThrownBuildFailed)) {
      const compilation = result as Pinned<Compilation>;
      const names = new EntryPointNames(
        modulePrefix,
        levelsAboveRoot,
        /* shown */ options.paths.entryPointNames.all(),
        /* embedded */ options.paths.entryPointFileNames.all(),
      );
      const isSourceReplaced =
        replacedFile !== null &&
        (compilation.programFiles.all().some(x => isSame(x.sourcePath.bytes(), replacedFile)) ||
          embedded.all().some(x => isSame(cowDeref_U8s(x.srcPath), replacedFile)));
      const prefixedForms = pinned(compilation.prefixedForms.taken());
      const build = pinned(finishBuild(compilation, names, embedded));
      build.isSourceReplaced = isSourceReplaced;
      build.packageNames.become(packageNames3);
      build.furtherPackageNames.become(furtherPackageNames);
      build.refusedData.become(refusedData);
      build.filesForFileSystem.become(filesForFileSystem);
      build.loadersGivenToBuild.become(encodeLoadersGivenToBuild(options.load.loaders.all()));
      build.loadersGivenToBuild.add(prefixedForms.bytes());
      build.pathAliases.become(pathAliases);
      build.rootDirectory.become(options.paths.rootDirectory);
      return build.moved();
    }
    const statistics: DynAny_3 = result.error.statistics;
    throw new ThrownAotBuildFailure(new AotBuildFailure(statistics));
  } finally {
    if (bundleLives) dropBundleV2(bundle);
  }
}

export class ThrownAotBuildFailure {
  constructor(readonly error: AotBuildFailure) {}
}
