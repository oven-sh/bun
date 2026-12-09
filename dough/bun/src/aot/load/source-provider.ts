"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, kept } from "../../../rust/bytes.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import type { EntryPointPaths, FolderPaths } from "../compile/paths.ts";
import type { ImportKind, Log, Msg } from "../../ast/index.ts";
import type { ThrownFailed } from "../../common/records.ts";
import type { Define } from "../../js-parser/index.ts";
import type { ExpandedImportMetaGlob } from "../../js-parser/lower/import-meta-glob.ts";
import { type Cow, CowKind } from "../../model/alloc/borrow.ts";
import { Pragma, Runtime, memberListFrom } from "../../options-types/jsx.ts";
import type { Observer } from "../../react-compiler/observer.ts";
import type { Interner } from "../../sema/atom.ts";
import type { FoldOptions } from "../../sema/fold/inputs.ts";
import type { DataModule } from "../../sema/hir-from-data.ts";
import type { DynHost } from "../../sema/resolve.ts";
import type { FileSearch, FoundCode } from "../../sema/resolve/code-host.ts";
import { JsxRuntime, type JsxSettings, type TranspileSettings } from "../../sema/resolve/code/config.ts";
import { type Loader, loaderIsTypescript } from "../../ast/loader.ts";
import { Options } from "../../ahead.ts";

export abstract class SourceProvider {
  abstract workBesideEngine(a: PathsOfProgram): void;
  abstract foldOptions(b: Pinned<Interner>, c: Log): Pinned<FoldOptions>;
  abstract define(): Pinned<Define> | null;
  abstract outfile(): Bytes | null;
  abstract resolve(a: ResolveRequest, b: Log): Resolution;
  abstract findFile(a: DynHost, b: FileSearch): FoundCode;
  abstract isNamedByTsconfig(a: FileSearch): boolean;
  abstract hasResolvePlugins(): boolean;
  abstract load(a: LoadRequest, b: Log): Loaded;
  abstract hasLoadPlugin(a: ModuleName): boolean;
  abstract finishDeferredLoads(a: Log): Pinned<Vec<Pinned<DeferredLoad>>>;
  abstract dataUrlLoader(a: Bytes): Loader | null;
  abstract decodeDataUrl(a: Bytes): Pinned<Buf> | null;
  abstract loaderOfBlob(a: Bytes | null): Loader | null;
  abstract writeUrl(a: Bytes, b: Bytes | null): Pinned<Buf> | null;
  abstract assetPathsIgnoreContents(): boolean;
  abstract setEmbeddedContents(a: SourceFile, b: Log): void;
  abstract keepWhereTextIsRefused(a: Pinned<RefusedText>): void;
  abstract keepBytesOfDataFile(a: Bytes): void;
  abstract keepPathOfCodeThatFileSystemSees(a: Bytes): void;
  abstract embedsAssets(): boolean;
  abstract highestAssetLevel(): usize;
  abstract isEmbeddableOnlyByAsset(a: Bytes, b: Bytes): boolean;
  abstract isInAsset(a: Bytes): boolean;
  abstract isOwnModuleOfProject(a: Bytes): boolean;
  abstract isOnDisk(a: Bytes, b: Bytes): boolean;
  abstract isEmbeddingUndecided(a: Bytes, b: Bytes): boolean;
  abstract isAssetUnreachable(a: Bytes, b: Bytes): boolean;
  abstract findSymlinkInAsset(a: Bytes): Pinned<Buf> | null;
  abstract isEmbeddedImplicitly(a: Bytes): boolean;
  abstract listFilesEmbeddedImplicitly(): Pinned<Vec<Pinned<Buf>>>;
  abstract findPackageFolder(a: Bytes): Pinned<Buf> | null;
  abstract searchMissesManifest(a: Bytes, b: Bytes): boolean;
  abstract embedFileImplicitly(a: Bytes, b: Bytes, c: Bytes): boolean;
  abstract readWebAssembly(a: Bytes): Pinned<Buf> | null;
  abstract embedNamedFile(a: Bytes, b: Bytes): boolean;
  abstract listFilesToEmbed(a: Bytes, b: boolean): Pinned<Vec<Pinned<Buf>>>;
  abstract listExcludedFolder(a: Bytes): Pinned<Vec<Pinned<Buf>>> | null;
  abstract warnIfNotEmbedded(a: Bytes, b: Msg): void;
  abstract parseData(a: SourceFile, c: Pinned<Interner>, d: Log): DataModule;
  abstract bundlePages(a: Lasting<Bytes[]>, b: Log): Pinned<Vec<Pinned<Buf>>>;
  abstract compileComponents(a: Pinned<ComponentFile>, b: Observer): boolean;
  abstract expandGlobs(a: Pinned<ComponentFile>): Pinned<Vec<Pinned<ExpandedImportMetaGlob>>>;
  abstract checkEmbeddedFiles(a: Log): void;
}

export const enum DataFailure {
  InvalidText,
  Build,
}

export function dataFailureFrom(): DataFailure {
  return DataFailure.Build;
}

export class ModuleName implements Value {
  constructor(
    readonly namespace: Bytes,
    readonly path: Bytes,
  ) {}
}

export class ResolveRequest implements Value {
  constructor(
    readonly specifier: Bytes,
    readonly importer: ModuleName,
    readonly kind: ImportKind,
  ) {}
}

export const enum ResolutionKind {
  NotHandled,
  Module,
  External,
}
export type Resolution =
  | { readonly kind: ResolutionKind.NotHandled }
  | { readonly kind: ResolutionKind.Module; readonly namespace: Pinned<Buf>; readonly path: Pinned<Buf> }
  | { readonly kind: ResolutionKind.External; readonly specifier: Pinned<Buf> };

export class LoadRequest implements Value {
  constructor(
    readonly module: ModuleName,
    readonly defaultLoader: Loader,
    readonly readFile: () => Cow<Bytes, Pinned<Buf>> | null,
  ) {}

  load(log: Log): Loaded {
    "use inline";
    const file = this.readFile();
    return loadedFromFile(file, this.defaultLoader);
  }
}

export const enum LoadedKind {
  Source,
  Deferred,
  NotFound,
}
export type Loaded =
  | {
      readonly kind: LoadedKind.Source;
      readonly contents: Cow<Bytes, Pinned<Buf>>;
      readonly loader: Loader;
      readonly isFromPlugin: boolean;
    }
  | { readonly kind: LoadedKind.Deferred }
  | { readonly kind: LoadedKind.NotFound };

export function loadedFromFile(file: Cow<Bytes, Pinned<Buf>> | null, defaultLoader: Loader): Loaded {
  "use inline";
  if (file !== null) return { kind: LoadedKind.Source, contents: file, loader: defaultLoader, isFromPlugin: false };
  return { kind: LoadedKind.NotFound };
}

export class DeferredLoad implements Value {
  constructor(
    readonly namespace: Inline<Pinned<Buf>>,
    readonly path: Inline<Pinned<Buf>>,
    readonly answer: Loaded | ThrownFailed,
  ) {}
}

export class SourceFile implements Value {
  constructor(
    readonly path: Bytes,
    readonly contents: Bytes,
    readonly loader: Loader,
  ) {}
}

export class ComponentFile implements Value {
  constructor(
    readonly module: ModuleName,
    public contents: Bytes,
    readonly loader: Loader,
    readonly settings: Pinned<TranspileSettings>,
    readonly isEntryPoint: boolean,
  ) {}
}

export class PathsOfProgram implements Value {
  constructor(
    readonly entryPoints: Lasting<Pinned<EntryPointPaths>[]>,
    readonly folders: Lasting<FolderPaths[]>,
    readonly programFiles: Lasting<Pinned<EntryPointPaths>[]>,
  ) {}
}

export class RefusedText implements Value {
  constructor(
    public path: Bytes,
    readonly isSyntaxError: boolean,
    readonly message: Bytes,
    readonly line: i32,
    readonly column: i32,
    readonly offset: usize,
    readonly length: usize,
  ) {}
}

/** `bun run` makes an empty module of such a text and asks no parser (`Transpiler.parse` in bundler/transpiler.rs). */
export function isShortBlankText(text: Bytes): boolean {
  "use inline";
  return text.length < 33 && text.every(x => x === 10 || x === 13 || x === 32);
}

export function applyJsxSettings(pragma: Pinned<Pragma>, settings: JsxSettings): void {
  const members = (path: Lasting<Pinned<Buf>[]>): Lasting<Bytes[]> => {
    const all = pinned(new Vec<Bytes>());
    all.reserve(path.length);
    for (const item of path) all.push(kept(item.bytes()));
    return all.all();
  };
  pragma.runtime = settings.runtime === JsxRuntime.Classic ? Runtime.Classic : Runtime.Automatic;
  pragma.development = settings.isDevelopment;
  if (settings.factory.length !== 0) pragma.factory = memberListFrom(members(settings.factory.all()));
  if (settings.fragment.length !== 0) pragma.fragment = memberListFrom(members(settings.fragment.all()));
  pragma.packageName = { kind: CowKind.Owned, value: pinned(settings.importSource.clone()) } as Cow<Bytes, Pinned<Buf>>;
  const x = pragma.packageName;
  const cow: Cow<Bytes, Pinned<Buf>> = x.kind === CowKind.Borrowed
    ? { kind: CowKind.Borrowed, value: x.value }
    : { kind: CowKind.Owned, value: pinned(Buf.of(x.value.bytes())) };
  pragma.classicImportSource = cow;
  pragma.setImportSource();
}

export function createParserOptions(loader: Loader, settings: Pinned<TranspileSettings>): Pinned<Options> {
  const pragma = Pragma.default();
  applyJsxSettings(pragma, settings.jsx);
  const options = pinned(Options.init(pragma, loader));
  options.warnAboutUnbundledModules = false;
  options.treeShaking = true;
  options.useDefineForClassFields = settings.useDefineForClassFields !== false;
  const hasLegacyDecorators = settings.experimentalDecorators || settings.emitsDecoratorMetadata;
  const features = options.features;
  features.emitDecoratorMetadata = settings.emitsDecoratorMetadata;
  features.standardDecorators = !loaderIsTypescript(loader) || !hasLegacyDecorators;
  features.allowRuntime = true;
  features.trimUnusedImports = loaderIsTypescript(loader);
  features.noMacros = true;
  features.topLevelAwait = true;
  return options;
}

export class ThrownDataFailure {
  constructor(readonly error: DataFailure) {}
}
