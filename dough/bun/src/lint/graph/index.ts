"use on demand";
"use among threads";
import { Buf, bytesOf32, concat, listed, stripPrefix, stripPrefixBytes, stripSuffixBytes } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWith, endsWithText, isSame, isText, kept, startsWith, startsWithText } from "../../../rust/bytes.ts";
import { Ref, USIZE_MAX, caught, orNull, orderOf } from "../../../rust/core.ts";
import { allFrom, positionFrom } from "../../../rust/lists.ts";
import { boxed } from "../../../rust/pointers.ts";
import { Records, recordsOf, recordsOver } from "../../../rust/records.ts";
import { beginOnce, endOnce, makeOnce } from "../../../rust/threads.ts";
import { Vec, filled, madeTimes, pinned, roomy, sortPart, vecOf } from "../../../rust/vec.ts";
import { Relaxed, addressOfElement, bitOf, catchUp, ch, letters, subarray } from "dough";
import { ThrownErrorError } from "../../bun-core/error.ts";
import { contains, containsAny, immutableLastIndexOfChar, split } from "../../bun-core/string/immutable.ts";
import { sortSliceByKey } from "../../collections/index-sort.ts";
import { usizeCmp } from "../../common/answers.ts";
import { OfBuf } from "../../common/manuals.ts";
import { dropDisk, dropGlobWalkerIteratorSyscallAccessorFalse, dropGlobWalkerSyscallAccessorFalse } from "../../common/members.ts";
import { ThrownVecConfigError } from "../../common/records.ts";
import { OF_TEXT_TABLE, SEARCH_TABLE } from "../../common/tables.ts";
import {
  GlobWalker,
  GlobWalkerIteratorDirEntryAccessorFalse,
  type SyscallAccessor,
  type SyscallDirIter,
  type WorkItem,
} from "../../glob/glob-walker.ts";
import { Pattern, ofFastGlob } from "../../glob/pattern.ts";
import { isLaterScript, newFile } from "../ast/index.ts";
import { dropLintGraphStore } from "../driver/members.ts";
import { parse } from "../json.ts";
import { type Global, InferGlobals, LANGUAGE_OPTIONS_LATEST_ECMA_VERSION, LanguageOptions, Parser, SourceType } from "../language.ts";
import { parseError } from "../linter/syntax/index.ts";
import {
  Declaration,
  Flavor,
  Import,
  type Listed,
  type Lookup,
  LookupKind,
  type ModuleId,
  Modules,
  type ModulesRecord,
  OfModulesModuleId,
  type Reader,
  type Request,
  RequestKind,
  type ResolveBy,
  Resolved,
  flavorCountsSelfImports,
  flavorResolvesAsNode,
  requestsOf,
  setModules,
} from "../modules.ts";
import { dirname, isAbsolute, relative } from "../paths.ts";
import type { Meta } from "../rule.ts";
import type { File } from "../runner.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import type { DynAny } from "../../model/core/any.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { AtomInternerAsIntern, Interner } from "../../sema/atom.ts";
import { BindOptions, Recycled, bindForLintIn } from "../../sema/bind/index.ts";
import {
  type Project,
  findConfig,
  findConfigFile,
  loadOverriding,
  resolveConfigFileNameOfProjectReference,
  withoutConfig,
} from "../../sema/config.ts";
import { Disk, DiskAsHost, fromArgument, fromNative } from "../../sema/driver/host.ts";
import { ResolutionMode } from "../../sema/hir.ts";
import { type Json, JsonKind, jsonAsObject, jsonAsStr, jsonClone, jsonEq, jsonGet } from "../../sema/json.ts";
import type { FileInInArena } from "../../sema/node.ts";
import { summarizeAs } from "../../sema/parser/summarize.ts";
import {
  AsRequire,
  DynHost,
  type FileStamp,
  type ParseOptions,
  type ResolvedModule,
  Resolver,
  type ScriptKind,
  ancestors,
  endsTheProcess,
  extendedConfig,
  fileStamp,
  helpersNow,
  ioPool,
  isSeenByEveryFile,
  isSeenInPart,
  isSingleThreaded,
  join,
  logStepsOfLoad,
  origin,
  parallelWhile,
  parseTopLevel,
  readPartSeenByEveryFile,
  readSource,
  runRegionsInline,
  scriptKindFromFileName,
  sharedPaths,
  takeUnreadable,
  threads,
  typescriptPath,
  withHelpers,
} from "../../sema/resolve.ts";
import { Session } from "../../sema/session.ts";
import { ShardedMapOfBytes } from "../../sema/util.ts";
import type { Dir } from "../../sys/dir.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { Condition } from "../../threading/condition.ts";
import { GuardedBy, GuardedBy2 } from "../../threading/guarded.ts";

export class LintGraphGraphAsModules extends Modules {
  constructor(readonly it: Pinned<Graph>) {
    super();
  }

  isComplete(): boolean {
    return this.it.isComplete();
  }

  record(a: Bytes, b: Lasting<Request[]>, c: boolean, d: Flavor): void {
    this.it.record(a, b, c, d);
  }

  resolveBy(a: () => ResolveBy): void {
    this.it.resolveBy(a);
  }

  recordExports(a: File, b: (a: File) => Pinned<ModulesRecord>): void {
    this.it.recordExports(a, b);
  }

  followPackages(): void {
    this.it.followPackages();
  }

  recordOf(a: u32): Pinned<ModulesRecord> | null {
    return this.it.recordOf(a);
  }

  find(a: Bytes): u32 | null {
    return this.it.find(a);
  }

  resolve(a: Bytes, b: Bytes, c: boolean): Resolved | null {
    return this.it.resolve(a, b, c);
  }

  path(a: u32): Bytes {
    return this.it.path(a);
  }

  isPathOf(a: u32, b: Bytes): boolean {
    return this.it.isPathOf(a, b);
  }

  imports(a: u32): Lasting<Import[]> {
    return this.it.imports(a);
  }

  component(a: u32): u32 {
    return this.it.component(a);
  }

  resolveFile(a: Bytes, b: Bytes, c: boolean, d: Lookup): Pinned<Buf> | null {
    return this.it.resolveFile(a, b, c, d);
  }

  cwd(): Bytes {
    return this.it.cwd();
  }

  exists(a: Bytes): boolean {
    return this.it.exists(a);
  }

  read(a: Bytes): Cow<Bytes, Pinned<Buf>> | null {
    return this.it.readBytes(a);
  }

  listFiles(a: Lasting<Bytes[]>, b: Lasting<Bytes[]>): Pinned<Vec<Listed>> {
    return this.it.listFiles(a, b);
  }

  facts(a: Bytes, b: Pinned<LanguageOptions>, c: Reader): DynAny | null {
    return this.it.facts(a, b, c);
  }

  esModuleInterop(a: Bytes): boolean {
    return this.it.esModuleInterop(a);
  }

  packageJson(a: Bytes): Json | null {
    return this.it.packageJson(a);
  }
}

const RESOLVE_FILE_TABLE: Lasting<Bytes[]> = [letters(".json"), letters(".node")];

const RESOLVE_FILE_TS_ETC: Lasting<Bytes[]> = [
  letters(".ts"),
  letters(".tsx"),
  letters(".d.ts"),
  letters(".js"),
  letters(".jsx"),
  letters(".json"),
  letters(".node"),
];

class WithoutListingsAsHost extends DynHost {
  constructor(readonly it: Gc<Ref<WithoutListings>>) {
    super();
  }

  read(a: Bytes): Cow<Bytes, Pinned<Buf>> | null {
    return this.it.value.read(a);
  }

  readSource(a: Bytes): Cow<Bytes, Pinned<Buf>> {
    return readSource<WithoutListings>(this.it.value, a);
  }

  isSeenInPart(a: Bytes): boolean {
    return isSeenInPart<WithoutListings>(this.it.value, a);
  }

  readPartSeenByEveryFile(a: Bytes): Cow<Bytes, Pinned<Buf>> {
    return readPartSeenByEveryFile<WithoutListings>(this.it.value, a);
  }

  isSeenByEveryFile(a: Bytes, b: u32): boolean {
    return isSeenByEveryFile<WithoutListings>(this.it.value, a, b);
  }

  origin(a: Bytes): usize {
    return origin<WithoutListings>(this.it.value, a);
  }

  takeUnreadable(): Pinned<Vec<Pinned<Buf>>> {
    return pinned(takeUnreadable(this.it.value));
  }

  fileStamp(a: Bytes): FileStamp | null {
    return fileStamp<WithoutListings>(this.it.value, a);
  }

  isFile(a: Bytes): boolean {
    return this.it.value.isFile(a);
  }

  isDir(a: Bytes): boolean {
    return this.it.value.isDir(a);
  }

  realpath(a: Bytes): Pinned<Buf> {
    return this.it.value.realpath(a);
  }

  listDir(a: Bytes): Pinned<Vec<Pinned<Buf>>> {
    return this.it.value.listDir(a);
  }

  entries(a: Bytes): [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>] {
    return this.it.value.entries(a);
  }

  isCaseSensitive(): boolean {
    return this.it.value.isCaseSensitive();
  }

  scriptKind(a: Bytes): ScriptKind | null {
    return this.it.value.scriptKind(a);
  }

  extraFileExtensions(): Lasting<[Pinned<Buf>, ScriptKind][]> {
    return this.it.value.extraFileExtensions();
  }

  scriptsOfPage(a: Bytes): Pinned<Vec<Pinned<Buf>>> {
    return this.it.value.scriptsOfPage(a);
  }

  parse(b: Bytes, c: Bytes, d: Pinned<Interner>, e: ParseOptions): Pinned<FileInInArena> {
    return this.it.value.parse(b, c, d, e);
  }

  parseTopLevel(b: Bytes, c: Bytes, d: Pinned<Interner>, e: ParseOptions): Pinned<FileInInArena> | null {
    return parseTopLevel<WithoutListings>(this.it.value, b, c, d, e);
  }

  parsePackageJson(b: Bytes): Json | null {
    return this.it.value.parsePackageJson(b);
  }

  extendedConfig(a: Bytes): DynAny | null {
    return extendedConfig<WithoutListings>(this.it.value, a);
  }

  cacheExtendedConfig(a: Bytes, b: () => DynAny): void {}

  sharedPaths(a: Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>>): Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>> {
    return sharedPaths<WithoutListings>(this.it.value, a);
  }

  parallel(a: usize, b: (a: usize) => void): void {
    this.it.value.parallel(a, b);
  }

  parallelWhile(a: usize, b: (a: usize) => void, c: () => void): void {
    parallelWhile(this.it.value, a, b, c);
  }

  runRegionsInline(a: () => void): void {
    runRegionsInline(this.it.value, a);
  }

  isSingleThreaded(): boolean {
    return isSingleThreaded<WithoutListings>(this.it.value);
  }

  endsTheProcess(a: boolean): boolean {
    return endsTheProcess<WithoutListings>(this.it.value, a);
  }

  helpersNow(): usize | null {
    return helpersNow<WithoutListings>(this.it.value);
  }

  withHelpers(a: usize, b: usize, c: (a: usize) => void): void {
    withHelpers(this.it.value, a, b, c);
  }

  loaded(): void {}

  threads(): usize {
    return threads<WithoutListings>(this.it.value);
  }

  logStepsOfLoad(): ((a: string) => void) | null {
    return logStepsOfLoad<WithoutListings>(this.it.value);
  }

  ioPool(): true | null {
    return ioPool<WithoutListings>(this.it.value);
  }
}

/** The data a `Graph` borrows from. It costs nothing until a rule queries it. */
export class Store implements Value {
  readonly diskAt: Inline<Lasting<(Pinned<Disk> | null)[]>, 1>;

  get disk(): Pinned<Disk> | null {
    return this.diskAt[0];
  }

  set disk(x: Pinned<Disk> | null) {
    this.diskAt[0] = x;
  }

  readonly alreadyReadAt: Inline<Lasting<(Pinned<HashMap<Pinned<Buf>, Pinned<Buf>, typeof OfBuf>> | null)[]>, 1>;

  get alreadyRead(): Pinned<HashMap<Pinned<Buf>, Pinned<Buf>, typeof OfBuf>> | null {
    return this.alreadyReadAt[0];
  }

  set alreadyRead(x: Pinned<HashMap<Pinned<Buf>, Pinned<Buf>, typeof OfBuf>> | null) {
    this.alreadyReadAt[0] = x;
  }

  constructor(
    readonly session: Inline<Pinned<Session>>,
    disk: Pinned<Disk> | null,
    alreadyRead: Pinned<HashMap<Pinned<Buf>, Pinned<Buf>, typeof OfBuf>> | null,
    readonly cwd: Inline<Pinned<Buf>>,
    /**
     * If no tsconfig.json is configured, use the one nearest to the file, like TypeScript, instead of the one in
     * `cwd`, like eslint-import-resolver-typescript.
     */
    readonly usesNearestTsconfig: boolean,
    /**
     * `--tsconfig`. oxlint uses it to resolve the imports of every file outside `node_modules`, and doesn't look for
     * any other.
     */
    readonly tsconfig: Pinned<Buf> | null,
  ) {
    this.diskAt = [disk];
    this.alreadyReadAt = [alreadyRead];
  }

  [Symbol.dispose](this: Pinned<Store>): void {
    "use inline";
    dropLintGraphStore(this);
  }

  /** `cwd` is a directory on the file system that the files are on. */
  static new(cwd: Bytes): Store {
    "use inline";
    return new Store(
      Session.new(),
      /* disk */ null,
      /* alreadyRead */ null,
      fromNative(cwd),
      /* usesNearestTsconfig */ false,
      /* tsconfig */ null,
    );
  }

  /** `path` is the path as given on the command line. */
  withTsconfig(this: Pinned<Store>, path: Bytes): Store {
    let lintGraphStorePartLives = true;
    let lintGraphStorePartLives2 = true;
    try {
      const path2 = pinned(fromArgument(this.cwd.bytes(), path));
      lintGraphStorePartLives = false;
      lintGraphStorePartLives2 = false;
      return new Store(
        this.session.moved(),
        this.diskAt[0],
        this.alreadyReadAt[0],
        this.cwd.moved(),
        this.usesNearestTsconfig,
        /* tsconfig */ resolveConfigFileNameOfProjectReference(path2.bytes()),
      );
    } finally {
      if (lintGraphStorePartLives) this.session.drop();
      if (lintGraphStorePartLives2) {
        const gone = this.diskAt[0];
        if (gone !== null) dropDisk(gone);
      }
    }
  }

  /** For a run without an ESLint or oxlint config. See `usesNearestTsconfig`. */
  withNearestTsconfig(this: Pinned<Store>): Store {
    let lintGraphStorePartLives = true;
    let lintGraphStorePartLives2 = true;
    try {
      lintGraphStorePartLives = false;
      lintGraphStorePartLives2 = false;
      return new Store(
        this.session.moved(),
        this.diskAt[0],
        this.alreadyReadAt[0],
        this.cwd.moved(),
        /* usesNearestTsconfig */ true,
        this.tsconfig,
      );
    } finally {
      if (lintGraphStorePartLives) this.session.drop();
      if (lintGraphStorePartLives2) {
        const gone = this.diskAt[0];
        if (gone !== null) dropDisk(gone);
      }
    }
  }

  /**
   * Makes the store read the files in `alreadyRead` from memory instead of from disk. Call it before any rule
   * queries the store.
   */
  provide(this: Pinned<Store>, alreadyRead: Pinned<HashMap<Pinned<Buf>, Pinned<Buf>, typeof OfBuf>>): void {
    "use inline";
    let isSet = false;
    const turn = beginOnce(addressOfElement(this.alreadyReadAt, 0));
    try {
      if (this.alreadyReadAt[0] === null) {
        this.alreadyReadAt[0] = alreadyRead;
        isSet = true;
      }
    } finally {
      endOnce(turn);
    }
  }

  getDisk(this: Pinned<Store>): Pinned<Disk> {
    makeOnce(this.diskAt, 0, () => {
      const hashMap = this.alreadyReadAt[0];
      const alreadyRead =
        hashMap !== null ? pinned(hashMap.cloneBuf()) : pinned(HashMap.default2<Pinned<Buf>, Pinned<Buf>, typeof OfBuf>(OfBuf));
      return pinned(Disk.withAlreadyRead(1, alreadyRead, this.cwd.bytes()).startedIn(this.cwd.bytes()));
    });
    return this.diskAt[0]!;
  }
}

/** A file's imports, before the files are assigned IDs. */
class Recorded implements Value {
  constructor(
    readonly path: Inline<Pinned<Buf>>,
    /** The path that each request resolves to, with its declaration and kind. */
    readonly requests: Inline<Pinned<Vec<[Cow<Bytes, Pinned<Buf>>, Declaration, RequestKind]>>>,
    public isAlwaysChecked: boolean,
    /** The path it's linted under, if it's one of the linted files. */
    public lintedAs: Pinned<Buf> | null,
    /** If `lintedAs` is a symbolic link: the paths that the requests resolve to from the link's location. */
    readonly foundFromLink: Inline<Pinned<Vec<Pinned<Buf>>>>,
  ) {}

  moved(): Recorded {
    return new Recorded(this.path.moved(), this.requests.moved(), this.isAlwaysChecked, this.lintedAs, this.foundFromLink.moved());
  }

  become(this: Pinned<Recorded>, other: Recorded): void {
    this.path.become(other.path);
    this.requests.become(other.requests);
    this.isAlwaysChecked = other.isAlwaysChecked;
    this.lintedAs = other.lintedAs;
    this.foundFromLink.become(other.foundFromLink);
  }
}

class Complete implements Value {
  constructor(
    readonly ids: ShardedMapOfBytes<u32>,
    readonly paths: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly imports: Inline<Pinned<Vec<Pinned<Records<Import>>>>>,
    readonly components: Inline<Pinned<Vec<u32>>>,
  ) {}

  /** Tarjan's algorithm on the value imports. */
  findComponents(this: Pinned<Complete>): void {
    const count = this.paths.length;
    const index = pinned(vecOf<u32>(filled<u32>(count, UNSEEN)));
    const low = pinned(vecOf(filled<u32>(count, 0)));
    const isOnStack = pinned(vecOf(filled(count, false)));
    const stack = pinned(new Vec<u32>());
    const calls = pinned(new Vec<[u32, u32]>());
    let nextIndex: u32 = 0;
    let nextComponent: u32 = 0;
    this.components.become(vecOf(filled(count, 0)));
    for (let root = 0; root < count; root++) {
      if (index.room[root] !== UNSEEN) continue;
      calls.push([root, 0]);
      for (;;) {
        const last = calls.length - 1;
        if (calls.length === 0) break;
        const [at, edge] = calls.room[last];
        if (edge === 0) {
          index.room[at] = nextIndex;
          low.room[at] = nextIndex;
          isOnStack.room[at] = true;
          nextIndex = (nextIndex + 1) >>> 0;
          stack.push(at);
        }
        const all = this.imports.room[at];
        if (edge < all.length) {
          const import_ = all.room[edge];
          calls.room[last] = [calls.room[last][0], (calls.room[last][1] + 1) >>> 0];
          const to = import_.module;
          if (import_.declarations.all().every(x => x.isOnlyImportingTypes)) continue;
          if (index.room[to] === UNSEEN) calls.push([to, 0]);
          else if (isOnStack.room[to]) low.room[at] = Math.min(low.room[at], index.room[to]);
          continue;
        }
        if (calls.length > 0) calls.pop();
        if (calls.length > 0) {
          const caller = calls.room[calls.length - 1][0];
          low.room[caller] = Math.min(low.room[caller], low.room[at]);
        }
        if (low.room[at] === index.room[at]) {
          while (stack.length > 0) {
            const member = stack.pop();
            isOnStack.room[member] = false;
            this.components.room[member] = nextComponent;
            if (member === at) break;
          }
          nextComponent = (nextComponent + 1) >>> 0;
        }
      }
    }
  }
}

/** The extensions that oxlint tries, in oxlint's order. */
const EXTENSIONS: Lasting<Bytes[]> = [
  letters(".js"),
  letters(".mjs"),
  letters(".cjs"),
  letters(".jsx"),
  letters(".ts"),
  letters(".mts"),
  letters(".cts"),
  letters(".tsx"),
];

class ProjectResolver implements Value {
  constructor(
    readonly resolver: Pinned<Resolver>,
    /** `baseUrl`, which TypeScript 7 dropped but ESLint's and oxlint's resolvers still support. */
    readonly baseUrl: Pinned<Buf> | null,
    /** The raw value from the config. */
    readonly esModuleInterop: boolean,
  ) {}
}

/** Caches for lookups that are repeated often. */
class Caches implements Value {
  unused: u8 = 0;

  constructor(
    /** Keyed by the `tsconfig.json` path. An empty key means there's none. */
    readonly resolvers: ShardedMapOfBytes<ProjectResolver>,
    /** Maps a directory to the `tsconfig.json` path for its files. With `Store.tsconfig`, the key is a file. */
    readonly configs: ShardedMapOfBytes<Pinned<Buf>>,
    /** Caches `Graph.scopesIn` and `Graph.scopesOf`. */
    readonly scopes: ShardedMapOfBytes<Pinned<Records<Scope>>>,
    /**
     * Caches `Graph.configsOfTypescriptResolver`, keyed by the directory and the projects, and
     * `Graph.listedProjects`, keyed by the projects.
     */
    readonly typescriptConfigs: ShardedMapOfBytes<Pinned<Vec<Pinned<Buf>>>>,
    /**
     * The resolution of a non-relative specifier, keyed by the `tsconfig.json`, the directory, the kind of import and
     * the specifier.
     */
    readonly nonRelative: ShardedMapOfBytes<[Pinned<Buf>, boolean] | null>,
    /** Maps a path to its real path, with symbolic links followed. */
    readonly realPaths: ShardedMapOfBytes<Pinned<Buf>>,
    /** The closest `package.json`, by directory. */
    readonly packages: ShardedMapOfBytes<Json | null>,
    /**
     * For `Modules.recordExports`. Keyed by the real path, followed by a `\0` for a script that isn't the first in
     * its file. `null` means the file can't be parsed.
     */
    readonly records: ShardedMapOfBytes<Pinned<ModulesRecord> | null>,
    /** For `Modules.facts`. Keyed by the path and the parse options. */
    readonly facts: ShardedMapOfBytes<DynAny | null>,
  ) {}

  static default(): Caches {
    "use inline";
    return new Caches(
      /* resolvers */ new ShardedMapOfBytes<ProjectResolver>(),
      /* configs */ new ShardedMapOfBytes<Pinned<Buf>>(),
      /* scopes */ new ShardedMapOfBytes<Pinned<Records<Scope>>>(),
      /* typescriptConfigs */ new ShardedMapOfBytes<Pinned<Vec<Pinned<Buf>>>>(),
      /* nonRelative */ new ShardedMapOfBytes<[Pinned<Buf>, boolean] | null>(),
      /* realPaths */ new ShardedMapOfBytes<Pinned<Buf>>(),
      /* packages */ new ShardedMapOfBytes<Json | null>(),
      /* records */ new ShardedMapOfBytes<Pinned<ModulesRecord> | null>(),
      /* facts */ new ShardedMapOfBytes<DynAny | null>(),
    );
  }
}

export class Graph implements Value {
  readonly cachesAt: Inline<Lasting<(Pinned<Caches> | null)[]>, 1>;

  get caches(): Pinned<Caches> | null {
    return this.cachesAt[0];
  }

  set caches(x: Pinned<Caches> | null) {
    this.cachesAt[0] = x;
  }

  readonly recordMakerAt: Inline<Lasting<(((a: File) => Pinned<ModulesRecord>) | null)[]>, 1>;

  get recordMaker(): ((a: File) => Pinned<ModulesRecord>) | null {
    return this.recordMakerAt[0];
  }

  set recordMaker(x: ((a: File) => Pinned<ModulesRecord>) | null) {
    this.recordMakerAt[0] = x;
  }

  readonly listerAt: Inline<Lasting<(((a: Lasting<Bytes[]>, b: Lasting<Bytes[]>) => Pinned<Vec<Listed>>) | null)[]>, 1>;

  get lister(): ((a: Lasting<Bytes[]>, b: Lasting<Bytes[]>) => Pinned<Vec<Listed>>) | null {
    return this.listerAt[0];
  }

  set lister(x: ((a: Lasting<Bytes[]>, b: Lasting<Bytes[]>) => Pinned<Vec<Listed>>) | null) {
    this.listerAt[0] = x;
  }

  readonly resolverAt: Inline<Lasting<(ResolveBy | null)[]>, 1>;

  get resolver(): ResolveBy | null {
    return this.resolverAt[0];
  }

  set resolver(x: ResolveBy | null) {
    this.resolverAt[0] = x;
  }

  readonly followsPackagesAt: Inline<Lasting<boolean[]>, 1>;

  get followsPackages(): boolean {
    return this.followsPackagesAt[0];
  }

  set followsPackages(x: boolean) {
    this.followsPackagesAt[0] = x;
  }

  readonly followsOxlintAt: Inline<Lasting<boolean[]>, 1>;

  get followsOxlint(): boolean {
    return this.followsOxlintAt[0];
  }

  set followsOxlint(x: boolean) {
    this.followsOxlintAt[0] = x;
  }

  readonly completeAt: Inline<Lasting<(Pinned<Complete> | null)[]>, 1>;

  get complete(): Pinned<Complete> | null {
    return this.completeAt[0];
  }

  set complete(x: Pinned<Complete> | null) {
    this.completeAt[0] = x;
  }

  constructor(
    readonly store: Pinned<Store>,
    /** Created on first use, because most runs have no cross-file rule and the tables are large. */
    caches: Pinned<Caches> | null,
    readonly loading: Inline<Pinned<GuardedBy2<true>>>,
    readonly recorded: Inline<Pinned<GuardedBy<Pinned<Records<Recorded>>, Records<Recorded>>>>,
    recordMaker: ((a: File) => Pinned<ModulesRecord>) | null,
    lister: ((a: Lasting<Bytes[]>, b: Lasting<Bytes[]>) => Pinned<Vec<Listed>>) | null,
    /** `Modules.resolveBy` */
    resolver: ResolveBy | null,
    /** `Modules.followPackages` */
    followsPackages: boolean,
    /** `Flavor.Oxlint` */
    followsOxlint: boolean,
    complete: Pinned<Complete> | null,
  ) {
    this.cachesAt = [caches];
    this.recordMakerAt = [recordMaker];
    this.listerAt = [lister];
    this.resolverAt = [resolver];
    this.followsPackagesAt = [followsPackages];
    this.followsOxlintAt = [followsOxlint];
    this.completeAt = [complete];
  }

  static new(store: Pinned<Store>): Graph {
    "use inline";
    return new Graph(
      store,
      /* caches */ null,
      /* loading */ GuardedBy2.new<true>(true).moved(),
      GuardedBy.new<Pinned<Records<Recorded>>, Records<Recorded>>(new Records<Recorded>()).moved(),
      /* recordMaker */ null,
      /* lister */ null,
      /* resolver */ null,
      /* followsPackages */ false,
      /* followsOxlint */ false,
      /* complete */ null,
    );
  }

  /** Sets the function that implements `Modules.listFiles`. Without it no files are found. */
  listFilesBy(this: Pinned<Graph>, lister: (a: Lasting<Bytes[]>, b: Lasting<Bytes[]>) => Pinned<Vec<Listed>>): void {
    "use inline";
    let isSet = false;
    const turn = beginOnce(addressOfElement(this.listerAt, 0));
    try {
      if (this.listerAt[0] === null) {
        this.listerAt[0] = lister;
        isSet = true;
      }
    } finally {
      endOnce(turn);
    }
  }

  getCaches(this: Pinned<Graph>): Pinned<Caches> {
    makeOnce(this.cachesAt, 0, () => pinned(Caches.default()));
    return this.cachesAt[0]!;
  }

  /** Returns a module's path as stored here: in the checker's format, where a drive's root is `/C:`. */
  storedPath(this: Pinned<Graph>, module: ModuleId): Bytes {
    const complete = this.completeAt[0];
    const buf = complete !== null ? (module < complete.paths.length ? complete.paths.room[module] : null) : null;
    return buf !== null ? buf.bytes() : OF_TEXT_TABLE;
  }

  loadProject(this: Pinned<Graph>, config: Bytes, directory: Bytes): Project {
    // These override the project's options. JavaScript is linted too, and the resolvers emulated here ignore
    // TypeScript's resolution options.
    //
    // oxlint's `condition_names` are `module` and `import`.
    const conditions = flavorResolvesAsNode(this.flavor())
      ? pinned(vecOf<Json>([{ kind: JsonKind.String, value: Buf.ofText("module") }]))
      : pinned(new Vec<Json>());
    const disk = this.store.getDisk();
    const session = this.store.session;
    let loaded: Pinned<Project> | null | undefined;
    if (config.length !== 0) {
      const result: Pinned<Project> | null = orNull(
        () =>
          loadOverriding(new WithoutListingsAsHost(boxed(new WithoutListings(disk))), session, config, given =>
            vecOf([
              [Buf.ofText("allowJs"), { kind: JsonKind.Bool, value: true }],
              [Buf.ofText("resolveJsonModule"), { kind: JsonKind.Bool, value: true }],
              [Buf.ofText("allowImportingTsExtensions"), { kind: JsonKind.Bool, value: true }],
              [Buf.ofText("module"), { kind: JsonKind.String, value: Buf.ofText("esnext") }],
              [Buf.ofText("moduleResolution"), { kind: JsonKind.String, value: Buf.ofText("bundler") }],
              [Buf.ofText("customConditions"), { kind: JsonKind.Array, value: vecOf<Json>(conditions.all().map(x => jsonClone(x))) }],
            ]),
          ),
        ThrownVecConfigError,
      );
      loaded = result;
    } else {
      loaded = undefined;
    }
    // Pass a file, so that the directory isn't searched for files.
    const project = loaded !== undefined ? loaded : null;
    return project !== null
      ? project.moved()
      : withoutConfig(
          new WithoutListingsAsHost(boxed(new WithoutListings(disk))),
          directory,
          {
            kind: JsonKind.Object,
            value: pinned(
              vecOf([
                [Buf.ofText("allowJs"), { kind: JsonKind.Bool, value: true }],
                [Buf.ofText("resolveJsonModule"), { kind: JsonKind.Bool, value: true }],
                [Buf.ofText("allowImportingTsExtensions"), { kind: JsonKind.Bool, value: true }],
                [Buf.ofText("module"), { kind: JsonKind.String, value: Buf.ofText("esnext") }],
                [Buf.ofText("moduleResolution"), { kind: JsonKind.String, value: Buf.ofText("bundler") }],
                [Buf.ofText("customConditions"), { kind: JsonKind.Array, value: vecOf<Json>(conditions.all().map(x => jsonClone(x))) }],
              ]),
            ),
          },
          vecOf([Buf.ofText("index.ts")]),
        );
  }

  /**
   * Returns the `tsconfig.json` in `directory`, if there is one, preceded by the configs it references, because
   * oxlint checks those first. References of references aren't followed.
   */
  scopesIn(this: Pinned<Graph>, directory: Bytes): Lasting<Scope[]> {
    "use inline";
    const scopes = this.getCaches().scopes.get(directory);
    if (scopes !== null) return scopes.all();
    return this.loadScopes(directory, join(directory, letters("tsconfig.json")).bytes());
  }

  /** The same for the config at `config`, whatever its file name. */
  scopesOf(this: Pinned<Graph>, config: Bytes): Lasting<Scope[]> {
    "use inline";
    const scopes = this.getCaches().scopes.get(config);
    if (scopes !== null) return scopes.all();
    return this.loadScopes(config, config);
  }

  loadScopes(this: Pinned<Graph>, key: Bytes, config: Bytes): Lasting<Scope[]> {
    const caches = this.getCaches();
    using loading = this.loading.lock();
    const scopes = caches.scopes.get(key);
    if (scopes !== null) return scopes.all();
    const disk = new WithoutListings(this.store.getDisk());
    let project: Pinned<Project> | null | undefined;
    if (disk.isFile(config)) {
      const result: Pinned<Project> | null = orNull(
        () =>
          loadOverriding(
            new WithoutListingsAsHost(boxed(disk)),
            this.store.session,
            config,
            (given: boolean): Pinned<Vec<[Pinned<Buf>, Json]>> => new Vec<[Pinned<Buf>, Json]>(),
          ),
        ThrownVecConfigError,
      );
      project = result;
    } else {
      project = undefined;
    }
    const project2 = project !== undefined ? project : null;
    let scopes2: Pinned<Records<Scope>>;
    if (project2 !== null) {
      const all = project2.references.all();
      const own: Pinned<Scope> | null = Scope.new(project2);
      const records = pinned(new Records<Scope>());
      let found: boolean = true;
      outer: {
        for (const item of all) {
          const config = resolveConfigFileNameOfProjectReference(item.path.bytes()).bytes();
          const project = caught(
            (): Pinned<Project> =>
              loadOverriding(
                new WithoutListingsAsHost(boxed(disk)),
                this.store.session,
                config,
                (given: boolean): Pinned<Vec<[Pinned<Buf>, Json]>> => new Vec<[Pinned<Buf>, Json]>(),
              ),
            ThrownVecConfigError,
          );
          let project2: Pinned<Project> | null;
          try {
            if (project instanceof ThrownVecConfigError) throw project;
            project2 = project;
          } catch (e) {
            if (!(e instanceof ThrownVecConfigError)) throw e;
            project2 = null;
          }
          const scope: Pinned<Scope> | null = project2 !== null ? Scope.new(project2) : null;
          if (scope !== null) records.push(scope);
          if (scope === null) {
            found = false;
            break outer;
          }
        }
        for (const item of [own] as const) {
          if (item !== null) records.push(item);
          if (item === null) {
            found = false;
            break outer;
          }
        }
      }
      const scopes: Pinned<Records<Scope>> | null = found ? records : null;
      scopes2 = scopes ?? recordsOver(recordsOf([Scope.BROKEN()]));
    } else {
      scopes2 = new Records<Scope>();
    }
    return caches.scopes.insert(key, scopes2).all();
  }

  /** Returns the `tsconfig.json`, or else the `jsconfig.json`, in `directory`. */
  configIn(this: Pinned<Graph>, directory: Bytes): Pinned<Buf> | null {
    let left = SEARCH_TABLE;
    let found: Pinned<Buf> | null = null;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const directoryJoin = pinned(join(directory, left2[0]));
      if (this.store.getDisk().isFile(directoryJoin.bytes())) {
        found = directoryJoin;
        break;
      }
    }
    return found;
  }

  /** eslint-import-resolver-typescript 4's `normalizeOptions`: returns the configs that its `project` option lists. */
  listedProjects(this: Pinned<Graph>, projects: Lasting<Bytes[]>): Lasting<Pinned<Buf>[]> {
    const all = pinned(new Buf());
    let isFirst = true;
    for (const project of projects) {
      if (!isFirst) all.push(ch("\u0000"));
      isFirst = false;
      all.add(project);
    }
    const key = pinned(concat(letters("\u0000"), all.bytes()));
    const listed = this.getCaches().typescriptConfigs.get(key.bytes());
    if (listed !== null) return listed.all();
    const disk = this.store.getDisk();
    const cwd = this.store.cwd.bytes();
    const named = pinned(new Vec<Pinned<Buf>>());
    for (const project of projects) {
      if (!containsAny(project, letters("*?[{(!"))) {
        named.push(join(cwd, project));
        continue;
      }
      // Match hidden entries and directories too.
      const isIgnored = (name: Bytes): boolean => isText(name, "node_modules");
      const cwd2 = typescriptPath(cwd);
      const isIgnored2: ((a: Bytes) => boolean) | null = isIgnored;
      const walker2 = caught(
        () => GlobWalker.initWithCwdSyscallAccessor(project, cwd2, true, true, false, false, false, isIgnored2),
        ThrownErrorError,
      );
      const walker:
        Pinned<GlobWalker<SyscallAccessor, Vec<Pinned<WorkItem<SyscallAccessor, Pinned<Dir>>>>>> | ThrownSysErrorError | ThrownErrorError =
        walker2;
      let resultLives = true;
      try {
        if (!(!(walker2 instanceof ThrownErrorError) && !(walker2 instanceof ThrownSysErrorError))) continue;
        resultLives = false;
        try {
          const matches = pinned(
            GlobWalkerIteratorDirEntryAccessorFalse.new<
              SyscallAccessor,
              Vec<Pinned<WorkItem<SyscallAccessor, Pinned<Dir>>>>,
              Pinned<Dir>,
              SyscallDirIter
            >(walker2),
          );
          try {
            const result = caught(() => matches.initDir(), ThrownErrorError);
            if (!(result instanceof ThrownErrorError) && !(result instanceof ThrownSysErrorError)) {
              for (;;) {
                const path = caught(() => matches.next_2(), ThrownErrorError);
                if (!(!(path instanceof ThrownErrorError) && !(path instanceof ThrownSysErrorError) && path !== null)) break;
                // `tryFile`
                named.push(fromNative(Buf.of(path).bytes()));
              }
            }
          } finally {
            dropGlobWalkerIteratorSyscallAccessorFalse(matches);
          }
        } finally {
          dropGlobWalkerSyscallAccessorFalse(walker2);
        }
      } finally {
        if (resultLives) {
          if (!(walker instanceof ThrownErrorError)) {
            if (!(walker instanceof ThrownSysErrorError)) dropGlobWalkerSyscallAccessorFalse(walker);
          }
        }
      }
    }
    const bufs = named.all();
    const listed2 = pinned(new Vec<Pinned<Buf>>());
    for (const buf of bufs) {
      const diskBuf = disk.isFile(buf.bytes()) ? buf : this.configIn(buf.bytes());
      if (diskBuf === null) continue;
      listed2.push(diskBuf);
    }
    return this.getCaches().typescriptConfigs.insert(key.bytes(), listed2).all();
  }

  /**
   * Returns the configs whose `paths` eslint-import-resolver-typescript 4 tries for `from`'s imports, in its order.
   * An empty path means no config. `projects` is its `project` option.
   */
  configsOfTypescriptResolver(this: Pinned<Graph>, projects: Lasting<Bytes[]>, from: Bytes): Lasting<Pinned<Buf>[]> {
    const directory = directoryOf(from);
    const all = pinned(new Buf());
    let isFirst = true;
    for (const project of projects) {
      if (!isFirst) all.push(ch("\u0000"));
      isFirst = false;
      all.add(project);
    }
    const key = pinned(concat(directory, letters("\u0000"), all.bytes()));
    const configs = this.getCaches().typescriptConfigs.get(key.bytes());
    if (configs !== null) return configs.all();
    const listed = pinned(vecOf(this.listedProjects(projects).map(x => pinned(x.clone()))));
    // `computeAffinity`
    const distance = (config: Pinned<Buf>): usize => {
      const iterator = split(directoryOf(config.bytes()), letters("/"));
      const iterator2 = split(directory, letters("/"));
      const left = iterator.next();
      const right = iterator2.next();
      let bytes = left;
      let right2 = right;
      while (bytes !== null && (bytes === null || right2 === null ? bytes === null && right2 === null : isSame(bytes, right2))) {
        const next = iterator.next();
        const next2 = iterator2.next();
        bytes = next;
        right2 = next2;
      }
      const bytess: Lasting<Bytes[]> = bytes !== null ? [bytes] : [];
      const x = bytess.length;
      let count = 0;
      while (iterator.iteratorNext() !== null) count++;
      const bytess2: Lasting<Bytes[]> = right2 !== null ? [right2] : [];
      const x2 = x + count + bytess2.length;
      let count2 = 0;
      while (iterator2.iteratorNext() !== null) count2++;
      return x2 + count2;
    };
    sortSliceByKey(listed.all(), distance, usizeCmp);
    listed.dedup((x, y) => isSame(x.bytes(), y.bytes()));
    const x = listed.length;
    let chosen: Pinned<Vec<Pinned<Buf>>>;
    switch (x) {
      case 0: {
        if (this.store.usesNearestTsconfig) {
          let next: Bytes | null = directory;
          const next2 = (): Bytes | null => {
            const current = next;
            if (current === null) return null;
            const parent = dirname(current);
            next = parent.length < current.length ? parent : null;
            return current;
          };
          let found: Pinned<Buf> | null = null;
          for (let item = next2(); item !== null; item = next2()) {
            const configIn = this.configIn(item);
            if (configIn !== null) {
              found = configIn;
              break;
            }
          }
          const bufs: Lasting<Pinned<Buf>[]> = found !== null ? [found] : [];
          chosen = vecOf(bufs);
          break;
        }
        const configIn = this.configIn(this.store.cwd.bytes());
        const bufs: Lasting<Pinned<Buf>[]> = configIn !== null ? [configIn] : [];
        chosen = vecOf(bufs);
        break;
      }
      case 1:
        chosen = listed;
        break;
      default: {
        const bufs = listed.all();
        const at = positionFrom(0, bufs.length, i => {
          const scopesOf = this.scopesOf(bufs[i].bytes());
          return scopesOf.length > 0 && scopesOf[scopesOf.length - 1].has(from);
        });
        if (at !== null) chosen = vecOf([listed.swapRemove(at)]);
        else chosen = listed;
      }
    }
    const configs2 = pinned(new Vec<Pinned<Buf>>());
    for (const config of chosen.all()) {
      // `references: "auto"`
      const scopesOf = this.scopesOf(config.bytes());
      let referenced: Lasting<Scope[]>;
      if (scopesOf.length > 0) {
        const to = scopesOf.length - 1;
        const it = scopesOf[scopesOf.length - 1];
        referenced = subarray(scopesOf, 0, to);
      } else {
        referenced = [];
      }
      const found =
        referenced.find(item => {
          const rest = stripPrefixBytes(directory, item.base.bytes());
          return item.config.length !== 0 && rest !== null && (rest.length === 0 || (rest.length >= 1 && rest[0] === ch("/")));
        }) ?? null;
      if (found !== null) configs2.push(found.config.clone());
      configs2.push(config);
    }
    if (configs2.length === 0) configs2.push(new Buf());
    return this.getCaches().typescriptConfigs.insert(key.bytes(), configs2).all();
  }

  /** Returns the `tsconfig.json` that applies to the imports of the file `from`, or an empty path if there's none. */
  configOf(this: Pinned<Graph>, from: Bytes): Bytes {
    const directory = directoryOf(from);
    if (!flavorResolvesAsNode(this.flavor())) {
      const caches = this.getCaches();
      const config = caches.configs.get(directory);
      if (config !== null) return config.bytes();
      const found = findConfig(new DiskAsHost(this.store.getDisk()), directory) ?? pinned(new Buf());
      return caches.configs.insert(directory, found).bytes();
    }
    const config = this.store.tsconfig;
    if (config !== null) {
      const all = this.scopesOf(config.bytes());
      const scopes: [Pinned<Scope>, Lasting<Scope[]>] | null =
        all.length > 0 ? [all[all.length - 1], subarray(all, 0, all.length - 1)] : null;
      if (!(scopes !== null && !isInPackage(from))) return NOTHING;
      const [own, referenced] = scopes;
      if (referenced.length === 0) return own.config.bytes();
      const caches = this.getCaches();
      const cachesConfig = caches.configs.get(from);
      if (cachesConfig !== null) return cachesConfig.bytes();
      const scope: Pinned<Scope> | null = referenced.find(item => item.has(from)) ?? null;
      const fileScope = scope ?? own;
      const fileScopeConfig = pinned(fileScope.config.clone());
      return caches.configs.insert(from, fileScopeConfig).bytes();
    }
    const iterator = pinned(ancestors(directory));
    for (let directory: Bytes | null = iterator.iteratorNext(); directory !== null; directory = iterator.iteratorNext()) {
      const scope: Pinned<Scope> | null = this.scopesIn(directory).find(item => item.has(from)) ?? null;
      if (scope !== null) return scope.config.bytes();
      if (endsWithText(directory, "/node_modules")) break;
    }
    return NOTHING;
  }

  /**
   * Returns the resolver for the files that the config at `config` applies to. An empty `config` means no config.
   * `directory` is the directory of one of those files.
   */
  resolverOf(this: Pinned<Graph>, config: Bytes, directory: Bytes): ProjectResolver {
    const caches = this.getCaches();
    const resolver = caches.resolvers.get(config);
    if (resolver !== null) return resolver;
    using loading = this.loading.lock();
    const cachesResolver = caches.resolvers.get(config);
    if (cachesResolver !== null) return cachesResolver;
    const store = this.store;
    const project = pinned(this.loadProject(config, directory));
    const result = project.rawCompilerOptions.all().find(item => isText(item[0].bytes(), "baseUrl")) ?? null;
    const bytes = result !== null ? jsonAsStr(result[1]) : null;
    const baseUrl: Pinned<Buf> | null = bytes !== null ? Buf.of(bytes) : null;
    const buf = project.rawCompilerOptions.all().find(item => isText(item[0].bytes(), "esModuleInterop")) ?? null;
    const esModuleInterop = buf !== null && jsonEq(buf[1], { kind: JsonKind.Bool, value: true });
    if (baseUrl !== null) project.options.pathsBaseDir.become(baseUrl.clone());
    const project2 = project;
    const resolver2 = pinned(Resolver.new(store.session, new DiskAsHost(store.getDisk()), project2.options));
    const resolver3 = new ProjectResolver(resolver2, baseUrl, esModuleInterop);
    return caches.resolvers.insert(config, resolver3);
  }

  /** `configuredPaths` is the `paths` option, whose entries are relative to the working directory. */
  resolveAsRequire(
    this: Pinned<Graph>,
    given: [Bytes, Bytes],
    extensions: Lasting<Bytes[]>,
    configuredPaths: Lasting<Bytes[]>,
    moduleDirectories: Lasting<Bytes[]>,
  ): Pinned<Buf> | null {
    const [specifier, from] = given;
    const disk = this.store.getDisk();
    const cwd = this.store.cwd.bytes();
    const paths = pinned(new Vec<Pinned<Buf>>(64));
    for (const configuredPath of configuredPaths) {
      const cwdJoin = pinned(join(cwd, configuredPath));
      const path = cwdJoin.bytes();
      // `resolve`'s `loadpkg` walks up from where the file would be until it finds a `package.json`. On a relative
      // path it never gets past `.` and overflows the stack there, so nothing is found in that entry or in any later
      // one.
      const candidate = pinned(join(path, specifier));
      const directory = directoryOf(candidate.bytes());
      const iterator = pinned(ancestors(directory));
      if (!(isAbsolute(configuredPath) || !disk.isDir(directory))) {
        let found: boolean = false;
        outer2: {
          until: {
            for (let it = iterator.iteratorNext(); it !== null; it = iterator.iteratorNext()) {
              if (startsWith(cwd, it)) break until;
              if (endsWithText(it, "/node_modules") || disk.isFile(join(it, letters("package.json")).bytes())) {
                found = true;
                break outer2;
              }
            }
          }
          for (const item of [cwd] as const) {
            if (endsWithText(item, "/node_modules") || disk.isFile(join(item, letters("package.json")).bytes())) {
              found = true;
              break outer2;
            }
          }
        }
        if (!found) break;
      }
      paths.push(cwdJoin);
    }
    const bufs = paths.all();
    const paths2 = pinned(new Vec<Bytes>(64));
    paths2.reserve(bufs.length);
    for (const buf of bufs) paths2.push(buf.bytes());
    const how = pinned(
      new AsRequire(extensions, moduleDirectories, paths2.all(), /* throughPaths */ false, /* asImport */ false, /* baseUrl */ null),
    );
    // No TypeScript config applies here.
    const plain = this.resolverOf(NOTHING, cwd);
    const asRequire = plain.resolver.resolveAsRequire(specifier, from, how);
    if (asRequire === null) return null;
    const [found, at] = asRequire;
    // `path.join(configuredPaths, specifier)`
    const path = at !== null ? (at < configuredPaths.length ? configuredPaths[at] : null) : null;
    const isRelative = path !== null && !isAbsolute(path);
    return isRelative ? relative(cwd, found.bytes()) : found;
  }

  /**
   * Resolves what eslint-import-resolver-typescript finds and TypeScript doesn't: a file by its full name, whatever
   * its extension, or with one of `extensions` appended. This also goes through `paths` and `baseUrl`.
   */
  resolveOtherFile(this: Pinned<Graph>, config: Bytes, given: [Bytes, Bytes], extensions: Lasting<Bytes[]>): Pinned<Buf> | null {
    const [specifier, from] = given;
    const resolverOf = this.resolverOf(config, directoryOf(from));
    const { resolver, baseUrl } = resolverOf;
    const how = pinned(
      new AsRequire(
        extensions,
        /* moduleDirectories */ [letters("node_modules")],
        /* paths */ [],
        /* throughPaths */ true,
        /* asImport */ false,
        /* baseUrl */ null,
      ),
    );
    const found = resolver.resolveAsRequire(specifier, from, how);
    let buf: [Pinned<Buf>, usize | null] | null;
    if (found !== null) {
      buf = found;
    } else {
      const f = (): [Pinned<Buf>, usize | null] | null => {
        if (!(baseUrl !== null && !startsWithText(specifier, ".") && !startsWithText(specifier, "/"))) return null;
        return resolver.resolveAsRequire(join(baseUrl.bytes(), specifier).bytes(), from, how);
      };
      buf = f();
    }
    if (buf === null) return null;
    return buf[0];
  }

  /**
   * Returns the path that identifies the file linted as `path`. oxlint follows links. eslint-plugin-import
   * identifies a linted file by its name, so a link to another file is a separate module.
   */
  identityPath(this: Pinned<Graph>, path: Bytes): Buf {
    const path2 = pinned(fromNative(path));
    if (this.flavor() === Flavor.Oxlint) return this.store.getDisk().realpath(path2.bytes());
    return path2.moved();
  }

  flavor(this: Pinned<Graph>): Flavor {
    "use inline";
    if (this.followsOxlintAt[0]) return Flavor.Oxlint;
    return Flavor.EslintPluginImport;
  }

  /** Returns the path, and true if it was found in a `node_modules`. */
  resolvePath(this: Pinned<Graph>, from: Bytes, specifier: Bytes, isRequire: boolean): [Cow<Bytes, Pinned<Buf>>, boolean] | null {
    // No system allows a path that long, and the lookup walks up directory by directory.
    if (specifier.length > 0x1000) return null;
    const flavor = this.flavor();
    const isSet = this.resolverAt[0] !== null;
    catchUp();
    if (flavor === Flavor.EslintPluginImport && isSet) {
      const by = this.resolverAt[0]!;
      const found = by.resolve(new LintGraphGraphAsModules(this), typescriptPath(from), specifier, isRequire);
      if (found === null) return null;
      return [{ kind: CowKind.Owned, value: pinned(join(this.store.cwd.bytes(), found.bytes())) }, false];
    }
    const anyPath = this.resolveAnyPath(this.configOf(from), from, specifier, isRequire);
    return anyPath !== null && (!flavorResolvesAsNode(this.flavor()) || isReadByOxlint(cowDeref_U8s(anyPath[0]))) ? anyPath : null;
  }

  resolveAnyPath(
    this: Pinned<Graph>,
    config: Bytes,
    from: Bytes,
    specifier: Bytes,
    isRequire: boolean,
  ): [Cow<Bytes, Pinned<Buf>>, boolean] | null {
    const isRelative =
      startsWithText(specifier, "./") ||
      startsWithText(specifier, "../") ||
      (specifier.length === 1 && specifier[0] === ch(".")) ||
      isText(specifier, "..");
    if (isRelative) {
      if (flavorResolvesAsNode(this.flavor())) {
        const found = this.resolveRelativeAsNode(from, specifier);
        if (found !== undefined) return found !== null ? [{ kind: CowKind.Owned, value: found }, false] : null;
      }
      return this.resolveWithProject(config, from, specifier, isRequire);
    }
    // A non-relative specifier resolves the same way in every file of a directory with the same `tsconfig.json`,
    // and it's slow to resolve.
    const key = pinned(
      concat(config, letters("\u0000"), directoryOf(from), isRequire ? letters("\u0000r\u0000") : letters("\u0000i\u0000"), specifier),
    );
    const found = this.getCaches().nonRelative.lookUp(key.bytes());
    let found2: [Pinned<Buf>, boolean] | null;
    if (found !== undefined) {
      found2 = found;
    } else {
      const it = this.resolveWithProject(config, from, specifier, isRequire);
      let found: [Pinned<Buf>, boolean] | null;
      if (it !== null) {
        const x = it[0];
        const buf: Pinned<Buf> = x.kind === CowKind.Borrowed ? Buf.of(x.value) : x.value;
        found = [buf, it[1]];
      } else {
        found = null;
      }
      found2 = this.getCaches().nonRelative.insert(key.bytes(), found);
    }
    if (found2 !== null) return [{ kind: CowKind.Owned, value: pinned(found2[0].clone()) }, found2[1]];
    return null;
  }

  /**
   * Resolves a relative specifier the way oxlint does, without going through TypeScript's resolution. The outer
   * `null` means this fast path can't decide.
   */
  resolveRelativeAsNode(this: Pinned<Graph>, from: Bytes, specifier: Bytes): Pinned<Buf> | null | undefined {
    const disk = this.store.getDisk();
    const base = pinned(join(directoryOf(from), specifier));
    const aliases: [[Bytes, [Bytes, Bytes]], [Bytes, [Bytes, Bytes]], [Bytes, [Bytes, Bytes]]] = [
      [letters(".js"), [letters(".js"), letters(".ts")]],
      [letters(".mjs"), [letters(".mjs"), letters(".mts")]],
      [letters(".cjs"), [letters(".cjs"), letters(".cts")]],
    ];
    let bytes: [Bytes, [Bytes, Bytes]] | null = null;
    for (const item of [aliases[0], aliases[1], aliases[2]] as const) {
      if (endsWith(base.bytes(), item[0])) {
        bytes = item;
        break;
      }
    }
    let found: Pinned<Buf> | null;
    if (bytes !== null) {
      const [specifierExtension, tried] = bytes;
      let buf: Pinned<Buf> | null = null;
      for (const item of [tried[0], tried[1]] as const) {
        const path = pinned(concat(cut(base.room, 0, base.length - specifierExtension.length), item));
        const diskBuf = disk.isFile(path.bytes()) ? path : null;
        if (diskBuf !== null) {
          buf = diskBuf;
          break;
        }
      }
      found = buf;
    } else {
      let buf: Pinned<Buf> | null;
      if (endsWithText(specifier, "/")) {
        buf = null;
      } else {
        const path = pinned(base.clone());
        const diskBuf = disk.isFile(path.bytes()) ? path : null;
        if (diskBuf !== null) {
          buf = diskBuf;
        } else {
          let buf2: Pinned<Buf> | null = null;
          for (const item of EXTENSIONS) {
            const path = pinned(concat(base.bytes(), item));
            const buf = disk.isFile(path.bytes()) ? path : null;
            if (buf !== null) {
              buf2 = buf;
              break;
            }
          }
          buf = buf2;
        }
      }
      let buf2 = buf;
      if (buf2 === null && disk.isDir(base.bytes())) {
        const manifest = pinned(join(base.bytes(), letters("package.json")));
        let isFile = disk.isFile(manifest.bytes());
        if (isFile) {
          const text = disk.read(manifest.bytes());
          if (text !== null) {
            // A `package.json` with an entry point isn't handled here.
            const manifest = parse(cowDeref_U8s(text));
            isFile = manifest === null || (jsonGet(manifest, letters("module")) ?? jsonGet(manifest, letters("main"))) !== null;
          } else {
            isFile = true;
          }
        }
        if (isFile) return undefined;
        let buf: Pinned<Buf> | null = null;
        for (const item of EXTENSIONS) {
          const path = pinned(concat(base.bytes(), letters("/index"), item));
          const diskBuf = disk.isFile(path.bytes()) ? path : null;
          if (diskBuf !== null) {
            buf = diskBuf;
            break;
          }
        }
        buf2 = buf;
      }
      found = buf2;
    }
    return found !== null ? this.real(found) : null;
  }

  resolveWithProject(
    this: Pinned<Graph>,
    config: Bytes,
    from: Bytes,
    specifier: Bytes,
    isRequire: boolean,
  ): [Cow<Bytes, Pinned<Buf>>, boolean] | null {
    const mode = isRequire ? ResolutionMode.Require : ResolutionMode.Import;
    const resolverOf = this.resolverOf(config, directoryOf(from));
    const { resolver, baseUrl } = resolverOf;
    const baseUrl2 = baseUrl !== null && !startsWithText(specifier, ".") && !startsWithText(specifier, "/") ? baseUrl : null;
    // TypeScript resolves to the types. oxlint reads the code.
    if (flavorResolvesAsNode(this.flavor())) {
      const how = pinned(
        new AsRequire(
          EXTENSIONS,
          /* moduleDirectories */ [letters("node_modules")],
          /* paths */ [],
          /* throughPaths */ true,
          /* asImport */ true,
          baseUrl2 !== null ? baseUrl2.bytes() : null,
        ),
      );
      const asRequire = resolver.resolveAsRequire(specifier, from, how);
      if (asRequire === null) return null;
      const code = pinned(this.real(asRequire[0]));
      const isExternal = isInPackage(code.bytes());
      return [{ kind: CowKind.Owned, value: code }, isExternal];
    }
    const moduleName = resolver.resolveModuleName(specifier, from, mode);
    let found: Pinned<ResolvedModule> | null;
    if (moduleName !== null) {
      found = moduleName;
    } else {
      const f = (): Pinned<ResolvedModule> | null => {
        if (baseUrl2 === null) return null;
        return resolver.resolveModuleName(join(baseUrl2.bytes(), specifier).bytes(), from, mode);
      };
      found = f();
    }
    if (found === null) return null;
    return [{ kind: CowKind.Borrowed, value: found.fileName }, found.isExternalLibraryImport];
  }

  /** Returns `path` with symbolic links followed. */
  real(this: Pinned<Graph>, path: Pinned<Buf>): Buf {
    const real = this.getCaches().realPaths.get(path.bytes());
    if (real !== null) return real.clone();
    const real2 = pinned(this.store.getDisk().realpath(path.bytes()));
    return this.getCaches().realPaths.insert(path.bytes(), real2).clone();
  }

  makeRecord(
    this: Pinned<Graph>,
    path: Pinned<Buf>,
    requests: Lasting<Request[]>,
    isAlwaysChecked: boolean,
    lintedAs: Pinned<Buf> | null,
  ): Recorded {
    const link: Pinned<Buf> | null = lintedAs !== null ? fromNative(lintedAs.bytes()) : null;
    const all = pinned(new Vec<[Cow<Bytes, Pinned<Buf>>, Declaration, RequestKind]>());
    for (const request of requests) {
      const f = (it: Request): [Cow<Bytes, Pinned<Buf>>, Declaration, RequestKind] | null => {
        const declaration: Declaration = new Declaration(
          kept(it.specifier),
          it.line,
          it.kind === RequestKind.Dynamic,
          it.isOnlyImportingTypes,
        );
        const path2 = this.resolvePath(path.bytes(), it.specifier, it.kind === RequestKind.Other);
        if (path2 === null) return null;
        const resolved = path2[0];
        return !(it.mayReexportItself && isSame(cowDeref_U8s(resolved), path.bytes())) ? [resolved, declaration, it.kind] : null;
      };
      const cow = f(request);
      if (cow === null) continue;
      all.push(cow);
    }
    let bufs: Pinned<Vec<Pinned<Buf>>>;
    if (link !== null && !isSame(link.bytes(), path.bytes())) {
      const vec = pinned(new Vec<Pinned<Buf>>());
      for (const request of requests) {
        const path = this.resolvePath(link.bytes(), request.specifier, request.kind === RequestKind.Other);
        if (path === null) continue;
        const cow = path[0];
        const buf: Pinned<Buf> = cow.kind === CowKind.Borrowed ? Buf.of(cow.value) : cow.value;
        vec.push(buf);
      }
      bufs = vec;
    } else {
      bufs = new Vec<Pinned<Buf>>();
    }
    return new Recorded(path.moved(), /* requests */ all.moved(), isAlwaysChecked, lintedAs, /* foundFromLink */ bufs.moved());
  }

  /** Reads the imports of the file at `path`, which isn't linted. */
  read(this: Pinned<Graph>, path: Bytes): Pinned<Recorded> | null {
    const text = this.store.getDisk().read(path);
    if (text === null) return null;
    const flavor = this.flavor();
    const isSet = this.resolverAt[0] !== null;
    catchUp();
    if (flavor === Flavor.EslintPluginImport && isSet) {
      const by = this.resolverAt[0]!;
      if (!by.isKnown(typescriptPath(path), cowDeref_U8s(text))) return this.makeRecord(Buf.of(path), [], false, null);
    }
    // Accept anything that can be parsed.
    const isOxlint = this.flavor() === Flavor.Oxlint;
    const language = pinned(
      new LanguageOptions(
        LANGUAGE_OPTIONS_LATEST_ECMA_VERSION,
        SourceType.Module,
        new Vec<[Bytes, Global]>(),
        /* enabledOwnGlobals */ new Vec<Bytes>(),
        new Vec<[Bytes, Global]>(),
        /* envs */ new Vec<Bytes>(),
        new Vec<[Bytes, Global]>(),
        Parser.TypeScript,
        /* isBabel */ false,
        /* globalReturn */ false,
        /* impliedStrict */ false,
        /* jsx */ false,
        /* parserSourceType */ null,
        /* lib */ null,
        /* jsxPragma */ letters("React"),
        /* jsxFragmentName */ null,
        /* emitDecoratorMetadata */ false,
        /* experimentalDecorators */ true,
        /* wantsTypes */ false,
        /* rejectsWhatParserRejects */ !isOxlint,
        isOxlint,
        /* hasNoForeignConfig */ false,
        /* withoutModuleSyntax */ null,
        /* hasOxcScopes */ false,
        /* rulesMissingInOxlint */ new Vec<Pinned<Meta>>(),
        /* hasRuleThatRequiresTypes */ false,
        /* parserTracksNames */ false,
        /* eslint8 */ null,
        /* eslintMajor */ 10,
        /* withoutModules */ false,
        /* infersGlobals */ InferGlobals.No,
        /* parserOptions */ { kind: JsonKind.Null },
        /* settings */ { kind: JsonKind.Null },
        /* configGlobals */ null,
      ),
    );
    return withFile<Pinned<Recorded>>(path, cowDeref_U8s(text), language, null, file => {
      // Like eslint-plugin-import, treat a file that can't be parsed as having no imports.
      const requests = this.isUnparsable(file) ? pinned(new Vec<Request>()) : pinned(requestsOf(file, this.flavor()));
      const record = this.cacheRecord(Buf.of(path), file);
      // For a package, only its re-exports matter.
      if (isInPackage(path) && !this.followsPackagesAt[0]) {
        requests.retain(it => {
          const specifier = it.specifier;
          if (record === null) return false;
          const all = record.indirectExportEntries;
          return record.starExportEntries.some(x => isSame(x, specifier)) || all.some(x => isSame(x.moduleRequest, specifier));
        });
      }
      return this.makeRecord(Buf.of(path), requests.all(), false, null);
    });
  }

  /** True if `file` is treated as unparsable. oxlint also rejects a file that parses but has an early error. */
  isUnparsable(this: Pinned<Graph>, file: File): boolean {
    "use inline";
    if (this.flavor() === Flavor.Oxlint) return parseError(file) !== null;
    return file.hasParseErrors;
  }

  /**
   * Creates and caches the `Record` of `file`, which is at `path`, if a rule needs records and it isn't cached
   * yet.
   */
  cacheRecord(this: Pinned<Graph>, path: Pinned<Buf>, file: File): Pinned<ModulesRecord> | null {
    const make: ((a: File) => Pinned<ModulesRecord>) | null = this.recordMakerAt[0];
    if (make === null) return null;
    const cached = this.getCaches().records.lookUp(path.bytes());
    if (cached !== undefined) return cached;
    const record = !this.isUnparsable(file) ? make(file) : null;
    return this.getCaches().records.insert(path.bytes(), record);
  }

  /** True if the file at `path`, which isn't linted, should be read. */
  shouldRead(this: Pinned<Graph>, path: Bytes): boolean {
    "use inline";
    return scriptKindFromFileName(path) !== null && (this.recordMakerAt[0] !== null || this.followsPackagesAt[0] || !isInPackage(path));
  }

  /**
   * Call this once, after every file is linted. Returns the files to lint again now that `Modules.isComplete` is
   * true, each by the path it was linted under.
   */
  withComplete(this: Pinned<Graph>, parallel: (a: usize, b: (a: usize) => void) => void): Vec<Pinned<Buf>> {
    const made = this.recorded.lock();
    let recorded: Pinned<Records<Recorded>>;
    try {
      recorded = pinned(made.unsynchronizedValue.taken());
    } finally {
      made.drop();
    }
    if (recorded.length === 0) return new Vec<Pinned<Buf>>();
    const ids = pinned(Ids.default());
    // From here on, a path that has no ID is that of a file that isn't linted.
    const paths = pinned(roomy<[u32, Pinned<Buf>]>(recorded.length));
    for (const item of recorded.all()) ids.intern(item.path.bytes(), paths);
    const recordeds = recorded.all();
    const vec = pinned(new Vec<[usize, Pinned<Recorded>]>());
    vec.reserve(recordeds.length);
    for (let item = 0; item < recordeds.length; item++) vec.push([item, recordeds[item].moved()]);
    const queue: Gc<Ref<Pinned<Queue>>> = new Ref<Pinned<Queue>>(
      new Queue(
        GuardedBy.new<Pinned<QueueState>, QueueState>(
          new QueueState(
            /* recorded */ vec.moved(),
            /* unread */ new Vec<Pinned<Buf>>(),
            /* busy */ 0,
            new Vec<Numbered>(),
            /* paths */ new Vec<[u32, Pinned<Buf>]>(),
          ),
        ).moved(),
        Condition.new(),
      ),
    );
    parallel(MAX_WORKERS, given => {
      this.workOff(queue.value, ids);
    });
    const result = queue.value.state.getMut();
    const old = pinned(result.moved());
    result.become(QueueState.default());
    const { numbered, paths: morePaths } = old;
    paths.add(morePaths.all());
    const count = ids.nextAt[0];
    const each = pinned(new Buf());
    const complete2 = pinned(
      new Complete(
        ids.byPath,
        /* paths */ vecOf<Pinned<Buf>>(madeTimes(count, (): Pinned<Buf> => each.clone())),
        /* imports */ new Vec<Pinned<Records<Import>>>(),
        /* components */ new Vec<u32>(),
      ),
    );
    const x = (): Pinned<Records<Import>> => {
      return new Records<Import>();
    };
    complete2.imports.resizeWith(count, x);
    const bufs = paths.all();
    for (const [id, path] of bufs) complete2.paths.room[id].become(path);
    // Per module: whether it's always checked, and the paths it's linted under.
    const each2 = pinned(new Vec<Pinned<Buf>>());
    const isAlwaysChecked = pinned(vecOf(filled(count, false)));
    const lintedAs = pinned(vecOf(madeTimes(count, (): Pinned<Vec<Pinned<Buf>>> => vecOf(each2.all().map(x => pinned(x.clone()))))));
    sortPart(numbered.room, 0, numbered.length, (x, y) => orderOf(x.turn, y.turn));
    for (const record of numbered.all()) {
      const { module: at, imports } = record;
      // A file that has several names through links is linted under each name.
      const list = lintedAs.room[at];
      const recordLintedAs = record.lintedAs;
      if (recordLintedAs !== null) list.push(recordLintedAs);
      isAlwaysChecked.room[at] ||= record.isAlwaysChecked;
      // Several rules may have recorded the same file. One of them may count type imports.
      const recordedImports = complete2.imports.room[at];
      let isTheSame = recordedImports.length === imports.length;
      if (isTheSame) {
        const recordedImportsImports = recordedImports.all();
        const imports2 = imports.all();
        const count = Math.min(recordedImportsImports.length, imports2.length);
        isTheSame = allFrom(0, count, i => recordedImportsImports[i].module === imports2[i].module);
      }
      let holds = !isTheSame;
      if (!holds) {
        const imports2 = imports.all();
        let count = 0;
        for (const item of imports2) {
          for (const declaration of item.declarations.all()) {
            if (!declaration.isOnlyImportingTypes) continue;
            count++;
          }
        }
        const recordedImportsImports = recordedImports.all();
        let count2 = 0;
        for (const recordedImportsImport of recordedImportsImports) {
          for (const declaration of recordedImportsImport.declarations.all()) {
            if (!declaration.isOnlyImportingTypes) continue;
            count2++;
          }
        }
        holds = count < count2;
      }
      if (holds) complete2.imports.room[at] = imports;
    }
    complete2.findComponents();
    const sizes = pinned(vecOf<u32>(filled<u32>(complete2.paths.length, 0)));
    for (const component of complete2.components.all()) sizes.room[component] = (sizes.room[component] + 1) >>> 0;
    const countsSelfImports = flavorCountsSelfImports(this.flavor());
    const lintedAsBufs = lintedAs.all();
    const toRelint = pinned(new Vec<Pinned<Buf>>());
    for (let part = 0; part < lintedAsBufs.length; part++) {
      const lintedAsBuf = lintedAsBufs[part];
      if (!(isAlwaysChecked.room[part] || sizes.room[complete2.components.room[part]] > 1)) {
        if (!countsSelfImports) continue;
        const imports = complete2.imports.room[part].all();
        let found: boolean = false;
        for (const import2 of imports) {
          if (import2.module === part && !import2.declarations.all().every(x => x.isOnlyImportingTypes)) {
            found = true;
            break;
          }
        }
        if (!found) continue;
      }
      for (const item of lintedAsBuf.all()) toRelint.push(item);
    }
    let isSet = false;
    const turn = beginOnce(addressOfElement(this.completeAt, 0));
    try {
      if (this.completeAt[0] === null) {
        this.completeAt[0] = complete2;
        isSet = true;
      }
    } finally {
      endOnce(turn);
    }
    return toRelint.moved();
  }

  /** Returns when all files that the records lead to have been read. */
  workOff(this: Pinned<Graph>, queue: Pinned<Queue>, ids: Pinned<Ids>): void {
    const numbered = pinned(new Vec<Numbered>());
    const paths = pinned(new Vec<[u32, Pinned<Buf>]>());
    let state = queue.state.lock();
    let stateLives = true;
    try {
      for (;;) {
        const unread = state.unsynchronizedValue.unread.length > 0 ? state.unsynchronizedValue.unread.pop() : null;
        const rest =
          unread !== null ? state.unsynchronizedValue.recorded.length : Math.max(state.unsynchronizedValue.recorded.length - 64, 0);
        const records = pinned(state.unsynchronizedValue.recorded.splitOff(rest));
        if (unread === null && records.length === 0) {
          if (state.unsynchronizedValue.busy === 0) break;
          queue.hasChanged.waitGuarded(state);
          continue;
        }
        state.unsynchronizedValue.busy++;
        stateLives = false;
        state.drop();
        if (unread !== null) {
          const f = (path: Pinned<Buf>): [usize, Pinned<Recorded>] | null => {
            const read = this.read(path.bytes());
            if (read === null) return null;
            return [USIZE_MAX, read];
          };
          const recorded = f(unread);
          if (recorded !== null) records.push(recorded);
        }
        const known = paths.length;
        const all = records.all();
        for (const [turn, record] of all) numbered.push(ids.number(turn, record, paths));
        const found = pinned(new Vec<Pinned<Buf>>());
        for (let i = known; i < paths.length; i++) {
          const item = paths.room[i][1];
          if (!this.shouldRead(item.bytes())) continue;
          found.push(item.clone());
        }
        const next = queue.state.lock();
        if (stateLives) state.drop();
        state = next;
        stateLives = true;
        state.unsynchronizedValue.busy--;
        if (state.unsynchronizedValue.busy === 0 && found.length === 0) {
          queue.hasChanged.notifyAll();
        } else {
          // This thread takes one.
          queue.hasChanged.notifyMany(Math.max(found.length - 1, 0));
        }
        state.unsynchronizedValue.unread.add(found.all());
      }
      state.unsynchronizedValue.numbered.add(numbered.all());
      numbered.length = 0;
      state.unsynchronizedValue.paths.add(paths.all());
      paths.length = 0;
      return;
    } finally {
      if (stateLives) state.drop();
    }
  }

  isComplete(this: Pinned<Graph>): boolean {
    return this.completeAt[0] !== null;
  }

  record(this: Pinned<Graph>, path: Bytes, requests: Lasting<Request[]>, isAlwaysChecked: boolean, flavor: Flavor): void {
    const given = flavor === Flavor.Oxlint;
    this.followsOxlintAt[0] = given;
    const identityPath = pinned(this.identityPath(path));
    const record = pinned(this.makeRecord(identityPath, requests, isAlwaysChecked, Buf.of(path)));
    using made = this.recorded.lock();
    made.unsynchronizedValue.push(record);
  }

  resolveBy(this: Pinned<Graph>, make: () => ResolveBy): void {
    makeOnce(this.resolverAt, 0, () => make());
    catchUp();
  }

  recordExports(this: Pinned<Graph>, file: File, make: (a: File) => Pinned<ModulesRecord>): void {
    // Only oxlint's rules keep records. They call this before `record`, and `cacheRecord` reads the flavor.
    this.followsOxlintAt[0] = true;
    let isSet = false;
    const turn = beginOnce(addressOfElement(this.recordMakerAt, 0));
    try {
      if (this.recordMakerAt[0] === null) {
        this.recordMakerAt[0] = make;
        isSet = true;
      }
    } finally {
      endOnce(turn);
    }
    const real = pinned(this.store.getDisk().realpath(fromNative(file.path).bytes()));
    if (isLaterScript(file)) real.push(0);
    this.cacheRecord(real, file);
  }

  followPackages(this: Pinned<Graph>): void {
    this.followsPackagesAt[0] = true;
  }

  recordOf(this: Pinned<Graph>, module: ModuleId): Pinned<ModulesRecord> | null {
    const path = this.storedPath(module);
    const records = this.getCaches().records;
    // For a file with several scripts, oxlint uses the last one that can be parsed.
    const hasScripts = scriptKindFromFileName(path) === null;
    let record: Pinned<ModulesRecord> | null | undefined;
    if (hasScripts) {
      const f = (): Pinned<ModulesRecord> | null => {
        const buffer = pinned(concat(path, letters("\u0000")));
        const ref = records.lookUp(buffer.bytes());
        if (ref === undefined) return null;
        return ref;
      };
      record = f();
    } else {
      record = undefined;
    }
    const record2 = record !== undefined ? record : null;
    if (record2 !== null) return record2;
    const f = (): Pinned<ModulesRecord> | null => {
      const ref = records.lookUp(path);
      if (ref === undefined) return null;
      return ref;
    };
    return f();
  }

  find(this: Pinned<Graph>, path: Bytes): ModuleId | null {
    const complete = this.completeAt[0];
    if (complete === null) return null;
    const buffer = pinned(this.identityPath(path));
    return complete.ids.get(buffer.bytes());
  }

  resolve(this: Pinned<Graph>, from: Bytes, specifier: Bytes, isRequire: boolean): Resolved | null {
    // Resolve from the file's own name, even if that's a link.
    const fromFromNative = pinned(fromNative(from));
    const path2 = this.resolvePath(fromFromNative.bytes(), specifier, isRequire);
    if (path2 === null) return null;
    const path = path2[0];
    const complete = this.completeAt[0];
    if (complete === null) return null;
    const module = complete.ids.get(cowDeref_U8s(path));
    if (module === null) return null;
    return new Resolved(module);
  }

  resolveFile(this: Pinned<Graph>, from: Bytes, specifier: Bytes, isRequire: boolean, lookup: Lookup): Pinned<Buf> | null {
    const fromFromNative = pinned(fromNative(from));
    // No system allows a path that long.
    let found: Pinned<Buf>;
    if (specifier.length > 0x1000) return null;
    switch (lookup.kind) {
      case LookupKind.TypeScript: {
        const projects = lookup.value;
        // `removeQuerystring`
        const end = immutableLastIndexOfChar(specifier, ch("?")) ?? specifier.length;
        const specifier2 = cut(specifier, 0, end);
        const isDirectorySpecifier = startsWithText(specifier2, ".") && endsWithText(specifier2, "/");
        if (isDirectorySpecifier && !this.store.getDisk().isDir(join(directoryOf(fromFromNative.bytes()), specifier2).bytes())) return null;
        const real = pinned(this.store.getDisk().realpath(fromFromNative.bytes()));
        const configs = this.configsOfTypescriptResolver(projects.all(), fromFromNative.bytes());
        // A name that exists as a file resolves to that file before any extension is tried. A name with a
        // script extension can resolve to another script.
        const lastIndex = immutableLastIndexOfChar(specifier2, ch("/"));
        const name = cut(specifier2, lastIndex !== null ? lastIndex + 1 : 0);
        const isScript = scriptKindFromFileName(name) !== null;
        let cow: [Cow<Bytes, Pinned<Buf>>, boolean] | null = null;
        for (const config of configs) {
          const f = (config: Pinned<Buf>): [Cow<Bytes, Pinned<Buf>>, boolean] | null => {
            let buf: Pinned<Buf> | null | undefined;
            if (!isScript && name.length < specifier2.length) {
              const all: Lasting<Bytes[]> = [];
              buf = this.resolveOtherFile(config.bytes(), [specifier2, fromFromNative.bytes()], all);
            } else {
              buf = undefined;
            }
            const exactFile = buf !== undefined ? buf : null;
            let exactFile2: Pinned<Buf> | null;
            if (exactFile !== null) {
              const rest = stripSuffixBytes(exactFile.bytes(), name);
              exactFile2 = rest !== null && endsWithText(rest, "/") ? exactFile : null;
            } else {
              exactFile2 = null;
            }
            if (exactFile2 !== null) return [{ kind: CowKind.Owned, value: exactFile2 }, false];
            const anyPath = this.resolveAnyPath(config.bytes(), real.bytes(), specifier2, isRequire);
            const added = isScript ? RESOLVE_FILE_TABLE : RESOLVE_FILE_TS_ETC;
            if (anyPath !== null) return anyPath;
            const f2 = (): [Cow<Bytes, Pinned<Buf>>, boolean] | null => {
              const otherFile = this.resolveOtherFile(config.bytes(), [specifier2, fromFromNative.bytes()], added);
              if (otherFile === null) return null;
              return [{ kind: CowKind.Owned, value: otherFile }, false];
            };
            return f2();
          };
          const configF = f(config);
          if (configF !== null) {
            cow = configF;
            break;
          }
        }
        // TypeScript doesn't append `.json` or `.node` to a name. Such a file is preferred to a directory.
        const named = pinned(join(directoryOf(fromFromNative.bytes()), specifier2));
        done: {
          if (cow !== null) {
            const rest = stripPrefixBytes(cowDeref_U8s(cow[0]), named.bytes());
            const mayBeFile = startsWithText(specifier2, ".") && !endsWithText(specifier2, "/");
            if (mayBeFile && rest !== null && startsWithText(rest, "/")) {
              let left = RESOLVE_FILE_TABLE;
              let buf: Pinned<Buf> | null = null;
              for (;;) {
                const left2 = left;
                if (left2.length === 0) break;
                left = subarray(left2, 1);
                const concat2 = pinned(concat(named.bytes(), left2[0]));
                if (this.store.getDisk().isFile(concat2.bytes())) {
                  buf = concat2;
                  break;
                }
              }
              const file = buf;
              if (file !== null) {
                found = file;
              } else {
                const x = cow[0];
                const buf: Pinned<Buf> = x.kind === CowKind.Borrowed ? Buf.of(x.value) : x.value;
                found = buf;
              }
              break done;
            }
          }
          if (cow === null) return null;
          const x = cow[0];
          const buf: Pinned<Buf> = x.kind === CowKind.Borrowed ? Buf.of(x.value) : x.value;
          found = buf;
        }
        break;
      }
      case LookupKind.Node: {
        const extensions = lookup.value;
        const asRequire = this.resolveAsRequire([specifier, fromFromNative.bytes()], extensions.all(), [], [letters("node_modules")]);
        if (asRequire === null) return null;
        found = asRequire;
        break;
      }
      case LookupKind.NodeWith: {
        const { extensions, paths, moduleDirectories } = lookup;
        const asRequire = this.resolveAsRequire(
          [specifier, fromFromNative.bytes()],
          extensions.all(),
          paths.all(),
          moduleDirectories.all(),
        );
        if (asRequire === null) return null;
        found = asRequire;
        break;
      }
    }
    return Buf.of(typescriptPath(found.bytes()));
  }

  cwd(this: Pinned<Graph>): Bytes {
    return typescriptPath(this.store.cwd.bytes());
  }

  exists(this: Pinned<Graph>, path: Bytes): boolean {
    "use inline";
    const path2 = pinned(fromNative(path));
    const disk = this.store.getDisk();
    return disk.isFile(path2.bytes()) || disk.isDir(path2.bytes());
  }

  readBytes(this: Pinned<Graph>, path: Bytes): Cow<Bytes, Pinned<Buf>> | null {
    "use inline";
    return this.store.getDisk().read(fromNative(path).bytes());
  }

  listFiles(this: Pinned<Graph>, patterns: Lasting<Bytes[]>, extensions: Lasting<Bytes[]>): Vec<Listed> {
    "use inline";
    const bytess: ((a: Lasting<Bytes[]>, b: Lasting<Bytes[]>) => Pinned<Vec<Listed>>) | null = this.listerAt[0];
    return bytess !== null ? bytess(patterns, extensions).moved() : new Vec<Listed>();
  }

  facts(this: Pinned<Graph>, path: Bytes, language: Pinned<LanguageOptions>, reader: Reader): DynAny | null {
    const how = listed([
      language.parser,
      language.scopeSourceType(),
      bitOf(language.withoutModuleSyntax !== null),
      bitOf(language.jsx),
      bitOf(language.experimentalDecorators),
      bitOf(language.eslint8 !== null),
    ]);
    const edition = bytesOf32(language.ecmaVersion);
    const key = pinned(concat(path, how, edition));
    const cached = this.getCaches().facts.lookUp(key.bytes());
    if (cached !== undefined) return cached;
    const text = this.store.getDisk().read(fromNative(path).bytes());
    const text2 = text !== null && reader.shouldParse(cowDeref_U8s(text)) ? text : null;
    const made = text2 !== null ? withFile(path, cowDeref_U8s(text2), language, null, reader.read) : null;
    return this.getCaches().facts.insert(key.bytes(), made);
  }

  esModuleInterop(this: Pinned<Graph>, directory: Bytes): boolean {
    "use inline";
    const directory2 = pinned(fromNative(directory));
    const config = findConfigFile(new DiskAsHost(this.store.getDisk()), directory2.bytes()) ?? pinned(new Buf());
    return this.resolverOf(config.bytes(), directory2.bytes()).esModuleInterop;
  }

  isPathOf(this: Pinned<Graph>, module: ModuleId, path: Bytes): boolean {
    "use inline";
    const all = this.storedPath(module);
    const buffer = pinned(this.store.getDisk().withOnDiskCasing(fromNative(path).bytes()));
    return isSame(all, buffer.bytes());
  }

  path(this: Pinned<Graph>, module: ModuleId): Bytes {
    return typescriptPath(this.storedPath(module));
  }

  imports(this: Pinned<Graph>, module: ModuleId): Lasting<Import[]> {
    const complete = this.completeAt[0];
    const imports2 = complete !== null ? (module < complete.imports.length ? complete.imports.room[module] : null) : null;
    return imports2 !== null ? imports2.all() : [];
  }

  component(this: Pinned<Graph>, module: ModuleId): u32 {
    "use inline";
    const complete = this.completeAt[0];
    const x = complete !== null ? (module < complete.components.length ? complete.components.room[module] : null) : null;
    return x ?? 0xffffffff;
  }

  packageJson(this: Pinned<Graph>, path: Bytes): Json | null {
    const path2 = pinned(fromNative(path));
    const directory = directoryOf(path2.bytes());
    const cached = this.getCaches().packages.lookUp(directory);
    if (cached !== undefined) return cached;
    const disk = this.store.getDisk();
    const iterator = pinned(ancestors(directory));
    let found: Json | null = null;
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      const f = (it: Bytes): Json | null => {
        const file = pinned(join(it, letters("package.json")));
        const text = disk.isFile(file.bytes()) ? disk.read(file.bytes()) : undefined;
        if (text === undefined) return null;
        if (text === null) return null;
        const json = parse(cowDeref_U8s(text));
        return json !== null && jsonAsObject(json) !== null ? json : null;
      };
      const json = f(next);
      if (json !== null) {
        found = json;
        break;
      }
    }
    return this.getCaches().packages.insert(directory, found);
  }
}

/**
 * Parses `text` as the file at `path`, binds it without type information, and calls `then` with the file, which has
 * `modules` set. Returns `null` if the code is nested too deeply.
 */
function withFile<R>(path: Bytes, text: Bytes, language: Pinned<LanguageOptions>, modules: Modules | null, then: (a: File) => R): R | null {
  const session = pinned(Session.new());
  try {
    const atoms = Interner.newIn(session);
    const how = language.parseOptions(path);
    const hir = summarizeAs(how.dialect, path, how.scriptKind, text, atoms, how.experimentalDecorators, how.everyFileIsAModule);
    hir.text = { kind: CowKind.Borrowed, value: text } as Cow<Bytes, Pinned<Buf>>;
    const bindOptions = new BindOptions(
      /* emitStandardClassFields */ true,
      /* beforeEs2020 */ false,
      /* beforeEs2017 */ false,
      /* runtime */ null,
    );
    using recycled = pinned(Recycled.forCurrentThread());
    const bound = bindForLintIn(hir, bindOptions, new AtomInternerAsIntern(atoms), recycled);
    if (hir.ranOutOfStack || bound.ranOutOfStack) return null;
    const file = newFile(path, hir, bound, new AtomInternerAsIntern(atoms), language, null);
    if (modules !== null) setModules(file, modules);
    return then(file);
  } finally {
    session.drop();
  }
}

/**
 * The set of files a `tsconfig.json` applies to, as decided by oxc-resolver, which oxlint uses. TypeScript decides
 * this differently.
 */
class Scope implements Value {
  constructor(
    /** Empty if the config can't be read. It then applies to every file. */
    readonly config: Inline<Pinned<Buf>>,
    /** `baseUrl`, or else the config's directory. */
    readonly base: Inline<Pinned<Buf>>,
    readonly files: Inline<Pinned<Vec<Pinned<Buf>>>>,
    /**
     * Absolute patterns. The flag is true if the pattern ends in a `*`, in which case it only matches JavaScript and
     * TypeScript files.
     */
    readonly include: Inline<Pinned<Vec<[Pinned<Pattern>, boolean]>>>,
    readonly exclude: Inline<Pinned<Records<Pattern>>>,
    public allowsJs: boolean,
  ) {}

  moved(): Scope {
    return new Scope(this.config.moved(), this.base.moved(), this.files.moved(), this.include.moved(), this.exclude.moved(), this.allowsJs);
  }

  become(this: Pinned<Scope>, other: Scope): void {
    this.config.become(other.config);
    this.base.become(other.base);
    this.files.become(other.files);
    this.include.become(other.include);
    this.exclude.become(other.exclude);
    this.allowsJs = other.allowsJs;
  }

  static BROKEN(): Pinned<Scope> {
    return new Scope(
      /* config */ new Buf(),
      /* base */ new Buf(),
      /* files */ new Vec<Pinned<Buf>>(),
      /* include */ new Vec<[Pinned<Pattern>, boolean]>(),
      /* exclude */ new Records<Pattern>(),
      /* allowsJs */ false,
    );
  }

  static new(project: Pinned<Project>): Scope {
    const directory = directoryOf(project.configPath.bytes());
    const rawConfig = project.written;
    const everything = pinned(Buf.ofText("**/*"));
    const { include: include2, files: x } = rawConfig;
    const include: Lasting<Pinned<Buf>[]> = include2 !== null ? include2.all() : include2 === null && x !== null ? [] : [everything];
    const allowJs = project.rawCompilerOptions.all().find(item => isText(item[0].bytes(), "allowJs")) ?? null;
    const baseUrl = project.rawCompilerOptions.all().find(item => isText(item[0].bytes(), "baseUrl")) ?? null;
    const projectX = pinned(project.configPath.clone());
    const bytes = baseUrl !== null ? jsonAsStr(baseUrl[1]) : null;
    const x2 = pinned(Buf.of(bytes ?? directory));
    const files = rawConfig.files;
    const bufs: Lasting<Pinned<Vec<Pinned<Buf>>>[]> = files !== null ? [files] : [];
    const vec = pinned(new Vec<Pinned<Buf>>());
    for (const part of bufs) {
      for (const item of part.all()) {
        const relativePath = item.bytes();
        const rest = stripPrefix(relativePath, "${configDir}");
        vec.push(rest !== null ? join(directory, stripPrefix(rest, "/") ?? rest) : join(directory, relativePath));
      }
    }
    const vec2 = pinned(new Vec<[Pinned<Pattern>, boolean]>());
    vec2.reserve(include.length);
    for (const configGlob of include) {
      const relativePath = configGlob.bytes();
      const rest = stripPrefix(relativePath, "${configDir}");
      const path = rest !== null ? pinned(join(directory, stripPrefix(rest, "/") ?? rest)) : pinned(join(directory, relativePath));
      // A last segment without a `.` or a wildcard is treated as a directory.
      const last = cut(path.room, directoryOf(path.bytes()).length, path.length);
      if (!containsAny(last, letters(".*?"))) path.addShort(0x2a2f2a2a2fn, 5);
      vec2.push([Pattern.new(cowDeref_U8s(ofFastGlob(path.bytes()))), endsWithText(path.bytes(), "*")]);
    }
    const exclude = rawConfig.exclude;
    const bufs2: Lasting<Pinned<Buf>[]> = exclude !== null ? exclude.all() : [];
    const vec3 = pinned(new Vec<[Pinned<Pattern>, boolean]>());
    vec3.reserve(bufs2.length);
    for (const item of bufs2) {
      const relativePath = item.bytes();
      const rest = stripPrefix(relativePath, "${configDir}");
      const path = rest !== null ? pinned(join(directory, stripPrefix(rest, "/") ?? rest)) : pinned(join(directory, relativePath));
      const last = cut(path.room, directoryOf(path.bytes()).length, path.length);
      if (!containsAny(last, letters(".*?"))) path.addShort(0x2a2f2a2a2fn, 5);
      vec3.push([Pattern.new(cowDeref_U8s(ofFastGlob(path.bytes()))), endsWithText(path.bytes(), "*")]);
    }
    const patterns = vec3.all();
    const records = pinned(new Records<Pattern>());
    records.reserve(patterns.length);
    for (const pattern of patterns) records.push(pattern[0]);
    return new Scope(
      /* config */ projectX.moved(),
      /* base */ x2.moved(),
      /* files */ vec.moved(),
      /* include */ vec2.moved(),
      /* exclude */ records.moved(),
      /* allowsJs */ allowJs !== null && jsonEq(allowJs[1], { kind: JsonKind.Bool, value: true }),
    );
  }

  has(this: Pinned<Scope>, path: Bytes): boolean {
    if (this.config.length === 0 || this.files.all().some(x => isSame(x.bytes(), path))) return true;
    const lastIndex = immutableLastIndexOfChar(path, ch("."));
    const extension = lastIndex !== null ? cut(path, lastIndex + 1) : NOTHING;
    const isJs = isText(extension, "js") || isText(extension, "jsx") || isText(extension, "mjs") || isText(extension, "cjs");
    if (isJs && !this.allowsJs) return false;
    const isScript = isJs || isText(extension, "ts") || isText(extension, "tsx") || isText(extension, "mts") || isText(extension, "cts");
    let left = this.include.all();
    let found: boolean = false;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const item = left2[0];
      if (!(isScript || !item[1])) continue;
      if (item[0].matches(path)) {
        found = true;
        break;
      }
    }
    return found && !this.exclude.all().some(x => x.matches(path));
  }
}

function directoryOf(path: Bytes): Bytes {
  "use inline";
  const slash = immutableLastIndexOfChar(path, ch("/"));
  if ((slash !== null && slash === 0) || slash === null) return letters("/");
  return cut(path, 0, slash);
}

function isInPackage(path: Bytes): boolean {
  return contains(path, letters("/node_modules/"));
}

/** oxlint treats any other file as if it didn't exist. */
function isReadByOxlint(path: Bytes): boolean {
  let found: boolean = false;
  outer: {
    for (const item of EXTENSIONS) {
      if (endsWith(path, item)) {
        found = true;
        break outer;
      }
    }
    for (const item of [letters(".vue"), letters(".astro"), letters(".svelte")] as const) {
      if (endsWith(path, item)) {
        found = true;
        break outer;
      }
    }
  }
  return found;
}

/** Those that don't get a thread of their own find nothing left to do. */
const MAX_WORKERS: usize = 0x100;

/** The work of `Graph.complete` */
class Queue implements Value {
  constructor(
    readonly state: Inline<Pinned<GuardedBy<Pinned<QueueState>, QueueState>>>,
    readonly hasChanged: Condition,
  ) {}
}

class QueueState implements Value {
  constructor(
    /** Each with `Numbered.turn` */
    readonly recorded: Inline<Pinned<Vec<[usize, Pinned<Recorded>]>>>,
    readonly unread: Inline<Pinned<Vec<Pinned<Buf>>>>,
    /** The number of threads that may add to `unread` */
    public busy: usize,
    readonly numbered: Inline<Pinned<Vec<Numbered>>>,
    readonly paths: Inline<Pinned<Vec<[ModuleId, Pinned<Buf>]>>>,
  ) {}

  moved(): QueueState {
    return new QueueState(this.recorded.moved(), this.unread.moved(), this.busy, this.numbered.moved(), this.paths.moved());
  }

  become(this: Pinned<QueueState>, other: QueueState): void {
    this.recorded.become(other.recorded);
    this.unread.become(other.unread);
    this.busy = other.busy;
    this.numbered.become(other.numbered);
    this.paths.become(other.paths);
  }

  static default(): QueueState {
    "use inline";
    return new QueueState(
      new Vec<[usize, Pinned<Recorded>]>(),
      /* unread */ new Vec<Pinned<Buf>>(),
      /* busy */ 0,
      new Vec<Numbered>(),
      /* paths */ new Vec<[u32, Pinned<Buf>]>(),
    );
  }
}

/** A `Recorded`, after the files are assigned IDs. */
class Numbered implements Value {
  constructor(
    /** Orders the records of one file. */
    readonly turn: usize,
    readonly module: ModuleId,
    readonly imports: Pinned<Records<Import>>,
    readonly isAlwaysChecked: boolean,
    readonly lintedAs: Pinned<Buf> | null,
  ) {}
}

class Ids implements Value {
  readonly nextAt: Inline<Lasting<u32[]>, 1>;

  get next(): u32 {
    return this.nextAt[0];
  }

  set next(x: u32) {
    this.nextAt[0] = x;
  }

  constructor(
    readonly byPath: ShardedMapOfBytes<u32>,
    /** An ID stays unused if two threads add a path at the same time. */
    next: u32,
  ) {
    this.nextAt = [next];
  }

  static default(): Ids {
    "use inline";
    return new Ids(new ShardedMapOfBytes<u32>(), 0);
  }

  /** Appends to `added` if `path` had no ID. */
  intern(this: Pinned<Ids>, path: Bytes, added: Pinned<Vec<[ModuleId, Pinned<Buf>]>>): ModuleId {
    const id = this.byPath.get(path);
    if (id !== null) return id;
    const new_ = Relaxed.add(this.nextAt, 0, 1);
    const id2 = this.byPath.insert(path, new_);
    if (id2 === new_) added.push([id2, Buf.of(path)]);
    return id2;
  }

  number(this: Pinned<Ids>, turn: usize, record: Pinned<Recorded>, added: Pinned<Vec<[ModuleId, Pinned<Buf>]>>): Numbered {
    const imports = pinned(new Records<Import>());
    // Maps a module to its index in `imports`. Only filled once there are more than a few.
    const positions = pinned(HashMap.default2<ModuleId, usize, typeof OfModulesModuleId>(OfModulesModuleId));
    const all = record.requests.all();
    for (const [target, declaration, kind] of all) {
      const target2 = this.intern(cowDeref_U8s(target), added);
      if (imports.length > 16 && positions.rows.keys.length < imports.length) {
        const imports2 = imports.all();
        for (let i = positions.rows.keys.length; i < imports2.length; i++) {
          const k = imports2[i].module;
          positions.insert(k, i);
        }
      }
      const x = positions.rows.keys.length === 0;
      let existing: Pinned<Import> | null;
      if (x) {
        existing = imports.all().find(item => item.module === target2) ?? null;
      } else {
        const at = positions.lookUp(target2);
        if (at !== undefined) {
          existing = at < imports.length ? imports.room[at] : null;
        } else {
          existing = null;
        }
      }
      if (kind !== RequestKind.Other) {
        if (kind === RequestKind.Dynamic && existing !== null) {
          // Like eslint-plugin-import: the last dynamic import replaces the others.
          const declarations: Lasting<Declaration[]> = [declaration];
          existing.declarations.become(vecOf(declarations));
        } else if (kind === RequestKind.Static && existing !== null) {
          existing.declarations.push(declaration);
        } else {
          const declarations: Lasting<Declaration[]> = [declaration];
          imports.push(new Import(target2, vecOf(declarations)));
        }
      }
    }
    for (const path of record.foundFromLink.all()) this.intern(path.bytes(), added);
    return new Numbered(turn, /* module */ this.intern(record.path.bytes(), added), imports, record.isAlwaysChecked, record.lintedAs);
  }
}

const UNSEEN: u32 = 0xffffffff;

/**
 * A view of the disk for reading a `tsconfig.json` when only its options matter. Its `include` doesn't match anything,
 * and no directory is searched.
 */
class WithoutListings implements Value {
  constructor(readonly value: Pinned<Disk>) {}

  read(path: Bytes): Cow<Bytes, Pinned<Buf>> | null {
    return this.value.read(path);
  }

  isFile(path: Bytes): boolean {
    return this.value.isFile(path);
  }

  isDir(path: Bytes): boolean {
    return this.value.isDir(path);
  }

  realpath(path: Bytes): Buf {
    return this.value.realpath(path);
  }

  listDir(given: Bytes): Vec<Pinned<Buf>> {
    return new Vec<Pinned<Buf>>();
  }

  entries(given: Bytes): [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>] {
    return [new Vec<Pinned<Buf>>(), new Vec<Pinned<Buf>>()];
  }

  isCaseSensitive(): boolean {
    return this.value.caseSensitive;
  }

  scriptKind(path: Bytes): ScriptKind | null {
    return this.value.scriptKind(path);
  }

  extraFileExtensions(): Lasting<[Pinned<Buf>, ScriptKind][]> {
    return this.value.extraFileExtensions();
  }

  scriptsOfPage(page: Bytes): Vec<Pinned<Buf>> {
    return this.value.scriptsOfPageBytes(page);
  }

  parse(path: Bytes, text: Bytes, atoms: Pinned<Interner>, options: ParseOptions): Pinned<FileInInArena> {
    return this.value.parse(path, text, atoms, options);
  }

  parsePackageJson(text: Bytes): Json | null {
    return this.value.parsePackageJson(text);
  }

  /**
   * Runs on the current thread. It may belong to a pool, and then all of the pool's threads could end up waiting for
   * each other.
   */
  parallel(count: usize, work: (a: usize) => void): void {
    "use inline";
    for (let item = 0; item < count; item++) work(item);
  }
}
