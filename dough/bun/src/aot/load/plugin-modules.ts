"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes, stripPrefixBytes } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isSame, isText } from "../../../rust/bytes.ts";
import { Ref, caught, unreachable } from "../../../rust/core.ts";
import { boxed, defined } from "../../../rust/pointers.ts";
import { beginOnce, endOnce } from "../../../rust/threads.ts";
import { Vec, only, pinned } from "../../../rust/vec.ts";
import { addressOfElement, catchUp, ch, int, letters } from "dough";
import type { LoadMessages } from "../diagnostics.ts";
import {
  LoadRequest,
  LoadedKind,
  ModuleName,
  type Resolution,
  ResolutionKind,
  ResolveRequest,
  type SourceProvider,
} from "./source-provider.ts";
import { DATABASE_NAMESPACE, nameOfDatabase } from "../module-keys.ts";
import type { EntryText } from "../options.ts";
import { HOST_ROOT, isHostPath, readFileBytes } from "./index.ts";
import { readsRawBytes } from "./loaders.ts";
import { ImportKind, Kind0, Log } from "../../ast/index.ts";
import { Loader, loaderIsJavascriptLike } from "../../ast/loader.ts";
import { hexByteLower, hexDigitValue } from "../../bun-core/fmt.ts";
import { split } from "../../bun-core/string/immutable.ts";
import { bomDetect, bomRemoveAndConvertToUtf8AndFree } from "../../bun-core/string/immutable/unicode.ts";
import { partsHashOne, vecU8AndCodeImportKindAndCodeImportFormHash } from "../../common/answers.ts";
import { OfBuf } from "../../common/manuals.ts";
import { ThrownFailed } from "../../common/records.ts";
import { OF_TEXT_TABLE } from "../../common/tables.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { Send } from "../../model/core/marker.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { type Disk, fromArgument, fromNative, toNative } from "../../sema/driver/host.ts";
import { didReadSource } from "../../sema/driver/index.ts";
import { parentDirectory, toPath } from "../../sema/resolve.ts";
import { CodeImportForm, CodeImportKind, type CodeRequest } from "../../sema/resolve/code.ts";
import { ShardedMap, ShardedMapOfBytes, sharedSortBy } from "../../sema/util.ts";
import { GuardedBy } from "../../threading/guarded.ts";

class ShardedMapVecU8AndVecU8AndCodeImportKindAndCodeImportFormOnceLockPluginResolution256AndShardedMapVecU8OnceLockModuleLoad256AndShardedMapVecU8VecU8AndVecU8256AndShardedMapVecU8Bool256AsSend extends Send {
  constructor(
    readonly it: Gc<
      Ref<
        [
          ShardedMap<[Pinned<Buf>, Pinned<Buf>, CodeImportKind, CodeImportForm], Lasting<(PluginResolution | null)[]>, typeof OfRequest>,
          ShardedMapOfBytes<Lasting<(ModuleLoad | null)[]>>,
          ShardedMapOfBytes<[Pinned<Buf>, Pinned<Buf>]>,
          ShardedMapOfBytes<boolean>,
        ]
      >
    >,
  ) {
    super();
  }
}

type Request = [Pinned<Buf>, Pinned<Buf>, CodeImportKind, CodeImportForm];

class OfRequest {
  static hashOne(key: Request): u64 {
    return partsHashOne<Request>(key, vecU8AndCodeImportKindAndCodeImportFormHash);
  }

  static eq(key: Request, other: Request): boolean {
    return (
      isSame(key[0].bytes(), other[0].bytes()) && isSame(key[1].bytes(), other[1].bytes()) && key[2] === other[2] && key[3] === other[3]
    );
  }
}

function clonePluginResolution(pluginResolution: PluginResolution): PluginResolution {
  switch (pluginResolution.kind) {
    case PluginResolutionKind.NotHandled:
      return { kind: PluginResolutionKind.NotHandled };
    case PluginResolutionKind.Path:
      return { kind: PluginResolutionKind.Path, value: pinned(pluginResolution.value.clone()) };
    case PluginResolutionKind.External:
      return { kind: PluginResolutionKind.External, specifier: pinned(pluginResolution.specifier.clone()) };
  }
}

function getValueOfModuleLoad(moduleLoad: ModuleLoad): StoredModule | null | undefined {
  switch (moduleLoad.kind) {
    case ModuleLoadKind.Deferred:
      return moduleLoad.value;
    default:
      unreachable();
  }
}

const FILE_NAMESPACE: Bytes = bytesOf("file");

export const ENTRY_TEXT_NAMESPACE: Bytes = bytesOf("entrytext");

export const FOLDER_OF_DATABASE_NAMESPACE: Bytes = bytesOf("folder-of-database");

const VIRTUAL_DIRECTORY: Bytes = bytesOf("plugin/");

const ENCODED_EMPTY_SEGMENT: Bytes = bytesOf("%2f");

export const enum PluginResolutionKind {
  NotHandled,
  Path,
  External,
}
export type PluginResolution =
  | { readonly kind: PluginResolutionKind.NotHandled }
  | { readonly kind: PluginResolutionKind.Path; readonly value: Pinned<Buf> }
  | { readonly kind: PluginResolutionKind.External; readonly specifier: Pinned<Buf> };

export const enum ModuleTextKind {
  Text,
  Deferred,
  Missing,
  Failed,
}
export type ModuleText =
  | { readonly kind: ModuleTextKind.Text; readonly value: Cow<Bytes, Pinned<Buf>> }
  | { readonly kind: ModuleTextKind.Deferred }
  | { readonly kind: ModuleTextKind.Missing }
  | { readonly kind: ModuleTextKind.Failed };

export class DeferredReads implements Value {
  constructor(
    readonly texts: Pinned<Vec<[Pinned<Buf>, Cow<Bytes, Pinned<Buf>>]>>,
    readonly missing: Pinned<Vec<Pinned<Buf>>>,
    readonly stillDeferred: Pinned<Vec<Pinned<Buf>>>,
  ) {}

  static default(): DeferredReads {
    "use inline";
    return new DeferredReads(new Vec<[Pinned<Buf>, Cow<Bytes, Pinned<Buf>>]>(), new Vec<Pinned<Buf>>(), new Vec<Pinned<Buf>>());
  }
}

export const enum ModuleLoadKind {
  Loaded,
  Deferred,
  Missing,
  Failed,
}
export type ModuleLoad =
  | { readonly kind: ModuleLoadKind.Loaded; readonly value: StoredModule }
  | { readonly kind: ModuleLoadKind.Deferred; readonly value: StoredModule | null | undefined }
  | { readonly kind: ModuleLoadKind.Missing }
  | { readonly kind: ModuleLoadKind.Failed };

export class StoredModule implements Value {
  constructor(
    readonly loader: Loader,
    readonly isFromPlugin: boolean,
    readonly contents: Cow<Bytes, Pinned<Buf>> | null,
  ) {}

  static new(contents: Cow<Bytes, Pinned<Buf>>, loader: Loader, isFromPlugin: boolean): StoredModule {
    let cow: Cow<Bytes, Pinned<Buf>> | null;
    if (isFromPlugin) {
      const contentsCow: Cow<Bytes, Pinned<Buf>> = contents.kind === CowKind.Borrowed
        ? { kind: CowKind.Borrowed, value: contents.value }
        : { kind: CowKind.Owned, value: pinned(Buf.of(contents.value.bytes())) };
      cow = contentsCow;
    } else {
      cow = null;
    }
    return new StoredModule(loader, isFromPlugin, cow);
  }
}

export class DeferredModule implements Value {
  constructor(
    readonly hostPath: Inline<Pinned<Buf>>,
    readonly namespace: Inline<Pinned<Buf>>,
    readonly path: Inline<Pinned<Buf>>,
    public isStillDeferred: boolean,
  ) {}

  compareName(this: Pinned<DeferredModule>, namespace: Bytes, path: Bytes): int {
    "use inline";
    return orderOfBytes(this.namespace.bytes(), namespace) || orderOfBytes(this.path.bytes(), path);
  }
}

export class PluginModules implements Value {
  readonly holdsFailuresAt: Inline<Lasting<boolean[]>, 1>;

  get holdsFailures(): boolean {
    return this.holdsFailuresAt[0];
  }

  set holdsFailures(x: boolean) {
    this.holdsFailuresAt[0] = x;
  }

  constructor(
    readonly provider: SourceProvider,
    readonly disk: Pinned<Disk>,
    readonly messages: LoadMessages,
    readonly inMemoryFiles: Inline<Pinned<HashMap<Pinned<Buf>, Bytes, typeof OfBuf>>>,
    readonly resolutions: ShardedMap<
      [Pinned<Buf>, Pinned<Buf>, CodeImportKind, CodeImportForm],
      Lasting<(PluginResolution | null)[]>,
      typeof OfRequest
    >,
    readonly modules: ShardedMapOfBytes<Lasting<(ModuleLoad | null)[]>>,
    readonly virtualModules: ShardedMapOfBytes<[Pinned<Buf>, Pinned<Buf>]>,
    readonly pathsAskedForLoadPlugin: ShardedMapOfBytes<boolean>,
    readonly deferred: Inline<Pinned<GuardedBy<Pinned<Vec<Pinned<DeferredModule>>>, Vec<Pinned<DeferredModule>>>>>,
    holdsFailures: boolean,
    readonly failedLoads: Inline<Pinned<GuardedBy<Pinned<Vec<[Pinned<Buf>, Log]>>, Vec<[Pinned<Buf>, Log]>>>>,
  ) {
    this.holdsFailuresAt = [holdsFailures];
  }

  moved(): PluginModules {
    return new PluginModules(
      this.provider,
      this.disk,
      this.messages,
      this.inMemoryFiles.moved(),
      this.resolutions,
      this.modules,
      this.virtualModules,
      this.pathsAskedForLoadPlugin,
      this.deferred.moved(),
      this.holdsFailures,
      this.failedLoads.moved(),
    );
  }

  intoLeftovers(this: Pinned<PluginModules>): Send {
    "use inline";
    return new ShardedMapVecU8AndVecU8AndCodeImportKindAndCodeImportFormOnceLockPluginResolution256AndShardedMapVecU8OnceLockModuleLoad256AndShardedMapVecU8VecU8AndVecU8256AndShardedMapVecU8Bool256AsSend(
      boxed<
        [
          ShardedMap<[Pinned<Buf>, Pinned<Buf>, CodeImportKind, CodeImportForm], Lasting<(PluginResolution | null)[]>, typeof OfRequest>,
          ShardedMapOfBytes<Lasting<(ModuleLoad | null)[]>>,
          ShardedMapOfBytes<[Pinned<Buf>, Pinned<Buf>]>,
          ShardedMapOfBytes<boolean>,
        ]
      >([this.resolutions, this.modules, this.virtualModules, this.pathsAskedForLoadPlugin]),
    );
  }

  static new(
    provider: SourceProvider,
    disk: Pinned<Disk>,
    messages: LoadMessages,
    inMemoryFiles: Lasting<[Pinned<Buf>, Pinned<Buf>][]>,
  ): Pinned<PluginModules> {
    const isCaseSensitive = disk.caseSensitive;
    const map = pinned(HashMap.default2<Pinned<Buf>, Bytes, typeof OfBuf>(OfBuf));
    for (const [path, contents] of inMemoryFiles) {
      const cow = toPath(fromNative(path.bytes()).bytes(), isCaseSensitive);
      const cowPath: Pinned<Buf> = cow.kind === CowKind.Borrowed ? Buf.of(cow.value) : cow.value;
      const v = contents.bytes();
      map.insert(cowPath, v);
    }
    return new PluginModules(
      provider,
      disk,
      messages,
      /* inMemoryFiles */ map.moved(),
      /* resolutions */ ShardedMap.new<
        [Pinned<Buf>, Pinned<Buf>, CodeImportKind, CodeImportForm],
        Lasting<(PluginResolution | null)[]>,
        typeof OfRequest
      >(OfRequest),
      /* modules */ new ShardedMapOfBytes<Lasting<(ModuleLoad | null)[]>>(),
      /* virtualModules */ new ShardedMapOfBytes<[Pinned<Buf>, Pinned<Buf>]>(),
      /* pathsAskedForLoadPlugin */ new ShardedMapOfBytes<boolean>(),
      GuardedBy.new<Pinned<Vec<Pinned<DeferredModule>>>, Vec<Pinned<DeferredModule>>>(new Vec<Pinned<DeferredModule>>()).moved(),
      /* holdsFailures */ false,
      /* failedLoads */ GuardedBy.new<Pinned<Vec<[Pinned<Buf>, Log]>>, Vec<[Pinned<Buf>, Log]>>(new Vec<[Pinned<Buf>, Log]>()).moved(),
    );
  }

  /** From here on what a plugin says of a load that fails waits until it is known who loads the file. */
  holdFailures(this: Pinned<PluginModules>): void {
    this.holdsFailuresAt[0] = true;
  }

  takeFailedLoads(this: Pinned<PluginModules>): Vec<[Pinned<Buf>, Log]> {
    const made = this.failedLoads.lock();
    let failed: Pinned<Vec<[Pinned<Buf>, Log]>>;
    try {
      failed = pinned(made.unsynchronizedValue.taken());
    } finally {
      made.drop();
    }
    sharedSortBy(failed.all(), (a, b) => orderOfBytes(a[0].bytes(), b[0].bytes()));
    return failed.moved();
  }

  resolve(this: Pinned<PluginModules>, request: CodeRequest): PluginResolution {
    if (!this.provider.hasResolvePlugins()) return { kind: PluginResolutionKind.NotHandled };
    const key: Request = [Buf.of(request.specifier), Buf.of(request.importer), request.kind, request.form];
    const cell = this.resolutions.get(key) ?? this.resolutions.insert(key, only<PluginResolution | null>(null));
    const resolve = (): PluginResolution => {
      const providerRequest = new ResolveRequest(
        request.specifier,
        this.moduleName(request.importer),
        importKind(request.kind, request.form),
      );
      const provider = this.provider;
      const isGuess = request.form === CodeImportForm.Guess;
      let resolved: Resolution | ThrownFailed;
      try {
        resolved = this.messages.withLogALogSourceProviderResolution(log => {
          const result2 = caught(() => provider.resolve(providerRequest, log), ThrownFailed);
          if (isGuess) warnInsteadOfErrors(log);
          if (result2 instanceof ThrownFailed) throw result2;
          return result2;
        });
      } catch (e) {
        if (!(e instanceof ThrownFailed)) throw e;
        resolved = e;
      }
      if (resolved instanceof ThrownFailed && isGuess) {
        return { kind: PluginResolutionKind.External, specifier: pinned(Buf.of(request.specifier)) };
      }
      if ((!(resolved instanceof ThrownFailed) && resolved.kind === ResolutionKind.NotHandled) || resolved instanceof ThrownFailed) {
        return { kind: PluginResolutionKind.NotHandled };
      }
      if (!(resolved instanceof ThrownFailed) && resolved.kind === ResolutionKind.External) {
        return { kind: PluginResolutionKind.External, specifier: resolved.specifier };
      }
      if (!(resolved instanceof ThrownFailed) && resolved.kind === ResolutionKind.Module) {
        const { namespace, path } = resolved;
        if (namespace.length === 0 || isSame(namespace.bytes(), FILE_NAMESPACE)) {
          return { kind: PluginResolutionKind.Path, value: fromNative(path.bytes()) };
        }
      }
      if (!(!(resolved instanceof ThrownFailed) && resolved.kind === ResolutionKind.Module)) unreachable();
      const { namespace, path } = resolved;
      const virtualPath = pinned(createVirtualPath(namespace.bytes(), path.bytes()));
      this.virtualModules.insert(virtualPath.bytes(), [namespace, path]);
      return { kind: PluginResolutionKind.Path, value: virtualPath };
    };
    if (cell[0] === null) {
      const turn = beginOnce(addressOfElement(cell, 0));
      try {
        if (cell[0] === null) {
          cell[0] = null;
          cell[0] = resolve();
        }
      } finally {
        endOnce(turn);
      }
    }
    catchUp();
    return clonePluginResolution(cell[0]!);
  }

  addDatabase(this: Pinned<PluginModules>, specifier: Bytes): Buf {
    const name = pinned(Buf.of(toNative(nameOfDatabase(specifier).bytes())));
    const virtualPath = pinned(createVirtualPath(DATABASE_NAMESPACE, name.bytes()));
    const module = new StoredModule(Loader.Sqlite, false, { kind: CowKind.Borrowed, value: NOTHING });
    const load: Lasting<(ModuleLoad | null)[]> = only({ kind: ModuleLoadKind.Loaded, value: module });

    this.modules.insert(virtualPath.bytes(), load);
    const name2 = pinned(Buf.of(DATABASE_NAMESPACE));
    this.virtualModules.insert(virtualPath.bytes(), [name2, name]);
    return virtualPath.moved();
  }

  addFolderOfDatabase(this: Pinned<PluginModules>, importer: Bytes, name: Bytes): Pinned<Buf> | null {
    const virtualModule = this.virtualModule(importer);
    if (virtualModule === null) return null;
    const [namespace, database] = virtualModule;
    if (!isSame(namespace, DATABASE_NAMESPACE) || !isSame(database, name)) return null;
    const virtualPath = pinned(createVirtualPath(FOLDER_OF_DATABASE_NAMESPACE, name));
    const module = new StoredModule(Loader.Js, true, { kind: CowKind.Borrowed, value: letters("module.exports = process.cwd();\n") });
    const load: Lasting<(ModuleLoad | null)[]> = only({ kind: ModuleLoadKind.Loaded, value: module });

    this.modules.insert(virtualPath.bytes(), load);
    const name2 = pinned(Buf.of(FOLDER_OF_DATABASE_NAMESPACE));
    const name3 = pinned(Buf.of(name));
    this.virtualModules.insert(virtualPath.bytes(), [name2, name3]);
    return virtualPath;
  }

  addEntryText(this: Pinned<PluginModules>, text: EntryText, levels: usize | null): Buf {
    const place = levels === null ? pinned(text.name.clone()) : pinned(concat(bytesOf(`levels-${levels}/`), text.name.bytes()));
    const virtualPath = pinned(createVirtualPath(ENTRY_TEXT_NAMESPACE, place.bytes()));
    const module = new StoredModule(text.loader, false, { kind: CowKind.Owned, value: pinned(text.contents.clone()) });
    const load: Lasting<(ModuleLoad | null)[]> = only({ kind: ModuleLoadKind.Loaded, value: module });

    this.modules.insert(virtualPath.bytes(), load);
    const name = pinned(Buf.of(ENTRY_TEXT_NAMESPACE));
    const textName = pinned(text.name.clone());
    this.virtualModules.insert(virtualPath.bytes(), [name, textName]);
    return virtualPath.moved();
  }

  nameOfEntryText(this: Pinned<PluginModules>, path: Bytes): Bytes | null {
    "use inline";
    const virtualModule = this.virtualModule(path);
    if (virtualModule === null) return null;
    const [namespace, name] = virtualModule;
    return isSame(namespace, ENTRY_TEXT_NAMESPACE) ? name : null;
  }

  loaderOfEntryText(this: Pinned<PluginModules>, path: Bytes): Loader | null {
    const virtualModule = this.virtualModule(path);
    if (virtualModule === null) return null;
    const namespace = virtualModule[0];
    if (isSame(namespace, ENTRY_TEXT_NAMESPACE)) {
      const loaded = this.loaded(path);
      if (loaded === null) return null;
      return loaded.loader;
    }
    return null;
  }

  read(this: Pinned<PluginModules>, path: Bytes, defaultLoader: Loader): ModuleText {
    return this.readFromDiskAs(path, defaultLoader, defaultLoader);
  }

  /**
   * What a plugin answers for a file that is carried unparsed, else the file's own bytes. The plugin is told the loader
   * of the file's name, as ever.
   */
  readBytes(this: Pinned<PluginModules>, path: Bytes, defaultLoader: Loader): ModuleText {
    return this.readFromDiskAs(path, defaultLoader, Loader.File);
  }

  readFromDiskAs(this: Pinned<PluginModules>, path: Bytes, defaultLoader: Loader, diskLoader: Loader): ModuleText {
    const moduleLoads = this.modules.get(path);
    let cell: Lasting<(ModuleLoad | null)[]>;
    if (moduleLoads !== null) {
      cell = moduleLoads;
    } else {
      cell = this.modules.insert(path, only(null));
    }
    let firstText: Cow<Bytes, Pinned<Buf>> | null = null;
    if (cell[0] === null) {
      const turn = beginOnce(addressOfElement(cell, 0));
      try {
        if (cell[0] === null) {
          cell[0] = null;
          const module = this.moduleName(path);
          const readFile = (): Cow<Bytes, Pinned<Buf>> | null => this.readFile(path, diskLoader);
          const request = new LoadRequest(module, defaultLoader, readFile);
          const log = Log.init();
          const loaded = caught(() => this.provider.load(request, log), ThrownFailed);
          if (loaded instanceof ThrownFailed && this.holdsFailuresAt[0]) {
            using made = this.failedLoads.lock();
            made.unsynchronizedValue.push([Buf.of(path), log]);
          } else {
            this.messages.say(log);
          }
          let moduleLoad: ModuleLoad;
          if (!(loaded instanceof ThrownFailed) && loaded.kind === LoadedKind.Source) {
            const contents = loaded.contents;
            const { loader, isFromPlugin } = loaded;
            if (isFromPlugin) didReadSource(cowDeref_U8s(contents).length);
            const stored = StoredModule.new(contents, loader, isFromPlugin);
            firstText = contents;
            moduleLoad = { kind: ModuleLoadKind.Loaded, value: stored };
          } else if (!(loaded instanceof ThrownFailed) && loaded.kind === LoadedKind.Deferred) {
            {
              using made = this.deferred.lock();
              made.unsynchronizedValue.push(
                new DeferredModule(Buf.of(path), Buf.of(module.namespace), Buf.of(module.path), /* isStillDeferred */ false),
              );
            }
            moduleLoad = { kind: ModuleLoadKind.Deferred, value: undefined };
          } else if (!(loaded instanceof ThrownFailed) && loaded.kind === LoadedKind.NotFound) {
            moduleLoad = { kind: ModuleLoadKind.Missing };
          } else {
            moduleLoad = { kind: ModuleLoadKind.Failed };
          }
          cell[0] = moduleLoad as ModuleLoad | null;
        }
      } finally {
        endOnce(turn);
      }
    }
    catchUp();
    const load = cell[0]!;
    if (firstText !== null) return { kind: ModuleTextKind.Text, value: firstText };
    switch (load.kind) {
      case ModuleLoadKind.Loaded: {
        const module = load.value;
        return this.readAgain(module, path, diskLoader);
      }
      case ModuleLoadKind.Deferred: {
        const isSet = load.value !== undefined;
        catchUp();
        const module: StoredModule | null | undefined = isSet ? defined(load.value) : undefined;
        if (module === undefined) return { kind: ModuleTextKind.Deferred };
        if (module !== undefined && module !== null) return this.readAgain(module, path, diskLoader);
        return { kind: ModuleTextKind.Failed };
      }
      case ModuleLoadKind.Missing:
        return { kind: ModuleTextKind.Missing };
      case ModuleLoadKind.Failed:
        return { kind: ModuleTextKind.Failed };
    }
  }

  hasLoadPlugin(this: Pinned<PluginModules>, path: Bytes): boolean {
    "use inline";
    const answer = this.pathsAskedForLoadPlugin.get(path);
    if (answer !== null) return answer;
    const answer2 = this.provider.hasLoadPlugin(this.moduleName(path));
    return this.pathsAskedForLoadPlugin.insert(path, answer2);
  }

  wasRead(this: Pinned<PluginModules>, path: Bytes): boolean {
    const moduleLoads = this.modules.get(path);
    return moduleLoads !== null;
  }

  loaded(this: Pinned<PluginModules>, path: Bytes): StoredModule | null {
    const moduleLoads = this.modules.get(path);
    if (moduleLoads === null) return null;
    const isSet = moduleLoads[0] !== null;
    catchUp();
    if (!isSet) return null;
    const x = moduleLoads[0]!;
    switch (x.kind) {
      case ModuleLoadKind.Loaded:
        return x.value;
      case ModuleLoadKind.Deferred: {
        const isSet = getValueOfModuleLoad(moduleLoads[0]!) !== undefined;
        catchUp();
        if (!isSet) return null;
        return defined(getValueOfModuleLoad(moduleLoads[0]!));
      }
      case ModuleLoadKind.Missing:
      case ModuleLoadKind.Failed:
        return null;
    }
  }

  virtualModule(this: Pinned<PluginModules>, path: Bytes): [Bytes, Bytes] | null {
    if (!isHostPath(path)) return null;
    const ref = this.virtualModules.get(path);
    if (ref === null) return null;
    const [namespace, pluginPath] = ref;
    return [namespace.bytes(), pluginPath.bytes()];
  }

  directoryOfVirtualModule(this: Pinned<PluginModules>, path: Bytes, workingDirectory: Bytes): Pinned<Buf> | null {
    const virtualModule = this.virtualModule(path);
    if (virtualModule === null) return null;
    const [namespace, pluginPath] = virtualModule;
    if (isSame(namespace, ENTRY_TEXT_NAMESPACE)) return Buf.of(workingDirectory);
    const asFile = pinned(fromArgument(workingDirectory, pluginPath));
    return Buf.of(parentDirectory(asFile.bytes()));
  }

  providerPath(this: Pinned<PluginModules>, path: Bytes): Bytes {
    return this.moduleName(path).path;
  }

  moduleName(this: Pinned<PluginModules>, path: Bytes): ModuleName {
    const virtualModule = this.virtualModule(path);
    if (virtualModule !== null) {
      const [namespace, pluginPath] = virtualModule;
      return new ModuleName(namespace, pluginPath);
    }
    return new ModuleName(FILE_NAMESPACE, toNative(path));
  }

  readAgain(this: Pinned<PluginModules>, module: StoredModule, path: Bytes, defaultLoader: Loader): ModuleText {
    const contents = module.contents;
    let text: Cow<Bytes, Pinned<Buf>> | null;
    if (contents !== null) {
      const cow = contents;
      const cow2: Cow<Bytes, Pinned<Buf>> = cow.kind === CowKind.Borrowed
        ? { kind: CowKind.Borrowed, value: cow.value }
        : { kind: CowKind.Owned, value: pinned(Buf.of(cow.value.bytes())) };
      text = cow2;
    } else {
      text = this.readFile(path, defaultLoader);
    }
    return text !== null ? { kind: ModuleTextKind.Text, value: text } : { kind: ModuleTextKind.Missing };
  }

  readFile(this: Pinned<PluginModules>, path: Bytes, loader: Loader): Cow<Bytes, Pinned<Buf>> | null {
    if (this.virtualModule(path) !== null) return null;
    if (loaderIsJavascriptLike(loader)) return this.disk.read(path);
    const inMemoryPath = toPath(path, this.disk.caseSensitive);
    const result = cowDeref_U8s(inMemoryPath);
    const contents = this.inMemoryFiles.lookUpBytes(result);
    let bytes: Pinned<Buf>;
    if (contents !== undefined) {
      bytes = Buf.of(contents);
    } else {
      const fileBytes = readFileBytes(path);
      if (fileBytes === null) return null;
      bytes = fileBytes;
    }
    const mark = bomDetect(bytes.bytes());
    return {
      kind: CowKind.Owned,
      value: mark !== null && !readsRawBytes(loader) ? pinned(bomRemoveAndConvertToUtf8AndFree(mark, bytes)) : bytes,
    };
  }

  unansweredRead(this: Pinned<PluginModules>, hostPath: Bytes): Lasting<(StoredModule | null | undefined)[]> | null {
    const moduleLoads = this.modules.get(hostPath);
    if (moduleLoads === null) return null;
    const isSet = moduleLoads[0] !== null;
    catchUp();
    if (!isSet) return null;
    if (moduleLoads[0]!.kind === ModuleLoadKind.Deferred) {
      const isSet = getValueOfModuleLoad(moduleLoads[0]!) !== undefined;
      catchUp();
      return !isSet ? only(getValueOfModuleLoad(moduleLoads[0]!)) : null;
    }
    return null;
  }
}

export function firstErrorOf(log: Log): Buf {
  const first = log.msgs.all().find(item => item.kind === Kind0.Err) ?? null;
  return first !== null ? Buf.of(cowDeref_U8s(first.data.text)) : new Buf();
}

export function warnInsteadOfErrors(log: Log): void {
  for (const message of log.msgs.all()) {
    if (message.kind !== Kind0.Err) continue;
    message.kind = Kind0.Warn;
    log.errors = (log.errors - 1) >>> 0;
    log.warnings = (log.warnings + 1) >>> 0;
  }
}

function importKind(kind: CodeImportKind, form: CodeImportForm): ImportKind {
  if (kind === CodeImportKind.EntryPoint) return ImportKind.EntryPointBuild;
  if (form === CodeImportForm.ResolveOnly) return ImportKind.RequireResolve;
  if (form === CodeImportForm.Dynamic) return ImportKind.Dynamic;
  if (kind === CodeImportKind.Import) return ImportKind.Stmt;
  return ImportKind.Require;
}

/** Whether a plugin has given the module a namespace of its own. */
export function isModuleOfPlugin(path: Bytes): boolean {
  const belowRoot = stripPrefixBytes(path, HOST_ROOT);
  const belowPlugins = belowRoot !== null ? stripPrefixBytes(belowRoot, VIRTUAL_DIRECTORY) : null;
  if (belowPlugins === null) return false;
  const namespace = split(belowPlugins, letters("/")).next() ?? NOTHING;
  return !(isSame(namespace, ENTRY_TEXT_NAMESPACE) || isSame(namespace, DATABASE_NAMESPACE));
}

function createVirtualPath(namespace: Bytes, path: Bytes): Buf {
  const virtualPath = pinned(new Buf());
  for (const item of [HOST_ROOT, VIRTUAL_DIRECTORY] as const) virtualPath.add(item);
  appendEncodedSegment(virtualPath, namespace);
  const iterator = split(path, letters("/"));
  for (let segment = iterator.iteratorNext(); segment !== null; segment = iterator.iteratorNext()) {
    virtualPath.push(ch("/"));
    appendEncodedSegment(virtualPath, segment);
  }
  return virtualPath.moved();
}

/** The second argument of `createVirtualPath`. */
export function pathGivenByPlugin(virtualPath: Bytes): Pinned<Buf> | null {
  const belowRoot = stripPrefixBytes(virtualPath, HOST_ROOT);
  if (belowRoot === null) return null;
  const belowPlugins = stripPrefixBytes(belowRoot, VIRTUAL_DIRECTORY);
  if (belowPlugins === null) return null;
  const path = pinned(new Buf(belowPlugins.length));
  const iterator = split(belowPlugins, letters("/"));
  let count = 0;
  for (let segment = iterator.iteratorNext(); segment !== null; segment = iterator.iteratorNext()) {
    if (!(count++ >= 1)) continue;
    let rest: Bytes = isText(segment, "%2f") ? OF_TEXT_TABLE : segment;
    for (;;) {
      if (rest.length < 1) break;
      const byte = rest[0];
      const behind = rest.subarray(1);
      rest = behind;
      let x2: u8;
      if (byte === ch("%") && behind.length >= 2) {
        const highDigit = behind[0];
        const lowDigit = behind[1];
        const behind2 = behind.subarray(2);
        rest = behind2;
        const digitValue = hexDigitValue(highDigit);
        if (digitValue === null) return null;
        const lowDigitHexDigitValue = hexDigitValue(lowDigit);
        if (lowDigitHexDigitValue === null) return null;
        x2 = ((digitValue << 4) & 255) | lowDigitHexDigitValue;
      } else {
        x2 = byte;
      }
      path.push(x2);
    }
    path.push(ch("/"));
  }
  if (path.length > 0) path.pop();
  return path;
}

function appendEncodedSegment(target: Pinned<Buf>, segment: Bytes): void {
  if (segment.length === 0) {
    target.add(ENCODED_EMPTY_SEGMENT);
    return;
  }
  const isDotSegment = (segment.length === 1 && segment[0] === ch(".")) || isText(segment, "..");
  for (const byte of segment) {
    let holds: boolean;
    switch (byte) {
      case 97:
      case 98:
      case 99:
      case 100:
      case 101:
      case 102:
      case 103:
      case 104:
      case 105:
      case 106:
      case 107:
      case 108:
      case 109:
      case 110:
      case 111:
      case 112:
      case 113:
      case 114:
      case 115:
      case 116:
      case 117:
      case 118:
      case 119:
      case 120:
      case 121:
      case 122:
      case 48:
      case 49:
      case 50:
      case 51:
      case 52:
      case 53:
      case 54:
      case 55:
      case 56:
      case 57:
      case 46:
      case 95:
      case 45:
        holds = true;
        break;
      default:
        holds = false;
    }
    if (holds && !isDotSegment) {
      target.push(byte);
    } else {
      const [highDigit, lowDigit]: Bytes = hexByteLower(byte);
      target.pushAll(ch("%"), highDigit, lowDigit);
    }
  }
}
