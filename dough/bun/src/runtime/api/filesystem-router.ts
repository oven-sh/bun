"use on demand";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, isSame, isText, kept } from "../../../rust/bytes.ts";
import { caught, failureOf, unfailing, unreachable } from "../../../rust/core.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { absent } from "../../../rust/system.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { Log } from "../../ast/index.ts";
import { trimLeft } from "../../bun-alloc/index.ts";
import type { ExternalShared } from "../../bun-core/external-shared.ts";
import { ThrownJsError } from "../../bun-core/global.ts";
import { contains, hasPrefix } from "../../bun-core/string/immutable.ts";
import { type Utf8Bytes, Utf8BytesKind, utf8BytesSlice } from "../../bun-core/string/index.ts";
import {
  type FileSystemRouterOptions,
  type Routable,
  RoutableKind,
  RouteKind,
  RouterStyle,
  routesSetCached,
} from "../../codegen/generated-bindgen-bun-runtime.ts";
import { ThrownBindgenError, ThrownStringTooLong } from "../../common/records.ts";
import { URLPathParse, decode } from "../../http-types/mime-type.ts";
import {
  errorFromJsError,
  intoJs,
  jsHeapError,
  jsHeapInvalidArguments,
  jsWrapperToJs,
  via_bindgenErrorFromJsError_ThrownJsError,
} from "../../jsc/bindgen.ts";
import { logToJs } from "../../jsc/index.ts";
import { jsGlobalObjectThrowStringTooLong, jsGlobalObjectThrowValue } from "../../jsc/jsglobal-object.ts";
import type { WTFStringImplStruct } from "../../model/alloc.ts";
import { Bun__Bindgen__FileSystemRouter__create, Bun__Bindgen__MatchedRoute__create } from "../../model/jsc/bindgen/made.ts";
import { bunVm } from "../../model/jsc/js-global-object.ts";
import { JSVALUE_ZERO, type JSValue } from "../../model/jsc/js-value.ts";
import { virtualMachineGet } from "../../model/jsc/virtual-machine.ts";
import { createQueryObject } from "../../model/runtime/api/filesystem-router.ts";
import { withoutTrailingSep } from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import { type BackRef, newJsCell } from "../../ptr/index.ts";
import type { DirInfo } from "../../resolver/dir-info.ts";
import { ThrownResolverErrorError } from "../../resolver/error.ts";
import { type Entry, EntryKind } from "../../resolver/fs.ts";
import { FileSystem } from "../../resolver/index.ts";
import { Resolver } from "../../resolver/resolver.ts";
import { ThrownRouterErrorError } from "../../router/error.ts";
import { BANNED_DIRS, RouteConfig, Router } from "../../router/index.ts";
import { getPublicPathWithAssetPrefix } from "./bun-object.ts";
import { validNoNullBytes } from "../node/types.ts";
import { mutexGuardDrop } from "../../threading/mutex.ts";
import { errorName } from "../../url/error.ts";
import { CombinedScanner, QueryStringMap, type RouteParamParam, ThrownDecodeError, URL, errorFrom } from "../../url/index.ts";

const DEFAULT_EXTENSIONS_TABLE: Lasting<Bytes[]> = [
  letters("tsx"),
  letters("jsx"),
  letters("ts"),
  letters("mjs"),
  letters("cjs"),
  letters("js"),
];

const DEFAULT_EXTENSIONS: Lasting<Bytes[]> = DEFAULT_EXTENSIONS_TABLE;

/**
 * Newtype so the orphan rule lets us `impl ResolverLike` for the foreign
 * `Resolver`.
 */
export class RouterResolver implements Value {
  unused: u8 = 0;

  constructor(readonly value: Resolver) {}

  fs(this: Pinned<RouterResolver>): Pinned<FileSystem> {
    return FileSystem.get();
  }

  readDirInfoIgnoreError(this: Pinned<RouterResolver>, path: Bytes): BackRef<Pinned<DirInfo>, Pinned<DirInfo>> | null {
    "use inline";
    return this.value.readDirInfoIgnoreError(path);
  }
}

export class FileSystemRouter {
  constructor(
    readonly origin: ExternalShared<Pinned<WTFStringImplStruct>> | null,
    readonly baseDir: ExternalShared<Pinned<WTFStringImplStruct>>,
    readonly router: Inline<Pinned<Router>>,
    readonly assetPrefix: ExternalShared<Pinned<WTFStringImplStruct>> | null,
  ) {}

  static bustDirCacheRecursive(path: Bytes): void {
    const vm = virtualMachineGet();
    const result = caught(() => vm.transpiler.resolver.readDirInfo(path), ThrownResolverErrorError);
    if (result instanceof ThrownResolverErrorError) return;
    const rootDirInfo = result;
    if (rootDirInfo !== null) {
      const dirRef = rootDirInfo;
      // Snapshot the cached `DirEntry`'s entries under `entriesMutex`
      // (other threads rewrite the map in place under that lock), then drop
      // the guard: `bustDirCache` / the recursion below re-acquire it.
      const entriesLock = FileSystem.get().fs.entriesMutex.lockGuard();
      let entries: Pinned<Vec<Pinned<Entry>>>;
      try {
        const dirRefEntries = dirRef.get<Pinned<DirInfo>>().getEntriesConst();
        if (dirRefEntries !== null) {
          const iterator = pinned(dirRefEntries.filled().data.values());
          const all = pinned(new Vec<Pinned<Entry>>());
          for (let next = iterator.next(); next !== null; next = iterator.next()) all.push(next);
          entries = all;
        } else {
          entries = new Vec<Pinned<Entry>>();
        }
      } finally {
        mutexGuardDrop(entriesLock);
      }
      outer: for (const entry of entries.all()) {
        const base = entry.base();
        if (base.length > 0 && base[0] === ch(".")) continue;
        if (entry.kind(vm.fs().fs, false) === EntryKind.Dir) {
          for (const bannedDir of [BANNED_DIRS[0]] as const) if (isSame(entry.base(), bannedDir)) continue outer;
          const fullPath = entry.buildAbsPath();
          if (fullPath === null) continue;
          vm.transpiler.resolver.bustDirCache(fullPath.asSlice());
          FileSystemRouter.bustDirCacheRecursive(fullPath.asSlice());
        }
      }
    }
    vm.transpiler.resolver.bustDirCache(path);
  }

  static getConstructor(options: Pinned<FileSystemRouterOptions>): FileSystemRouter {
    const style = options.style;
    if (!(style !== null && isText(style, "nextjs"))) {
      if (style !== null) throw new ThrownBindgenError(jsHeapInvalidArguments("Only 'nextjs' style is currently implemented"));
      throw new ThrownBindgenError(jsHeapInvalidArguments('Expected \'style\' option (ex: "style": "nextjs")'));
    }
    via_bindgenErrorFromJsError_ThrownJsError(() => validNoNullBytes(options.dir, "dir", "a string"));
    // An absolute path is normalized too: a route's name is cut from the resolver's spelling.
    const resolved = pinned(GenericPath.resolve([bunVm().topLevelDir(), options.dir]));
    resolved.copyTrailingSepFrom(options.dir);
    const rootDirPath = resolved.asSlice();
    const fileExtensions = options.fileExtensions;
    const all: Lasting<Pinned<Vec<Utf8Bytes>>[]> = fileExtensions !== null ? [fileExtensions] : [];
    const vec = pinned(new Vec<Bytes>());
    for (const part of all) {
      for (const item of part.all()) {
        if (utf8BytesSlice(item).length === 0) continue;
        vec.push(kept(utf8BytesSlice(item).subarray(1)));
      }
    }
    let extensions = vec;
    if (extensions.length === 0) {
      const vec = pinned(new Vec<Bytes>());
      vec.reserve(DEFAULT_EXTENSIONS.length);
      for (const item of DEFAULT_EXTENSIONS) vec.push(kept(item));
      extensions = vec;
    }
    const dirWithTrailingSep = pinned(GenericPath.fromU8(rootDirPath));
    dirWithTrailingSep.pushTrailingSepHeapBackend();
    const config = pinned(new RouteConfig(kept(dirWithTrailingSep.asSlice()), extensions.all()));
    const via$bindgenErrorFromJsError$ThrownJsError2: [Pinned<Router>, BackRef<Pinned<DirInfo>, Pinned<DirInfo>>] | null =
      via_bindgenErrorFromJsError_ThrownJsError(() => loadRouter(config, Load.Cached));
    if (via$bindgenErrorFromJsError$ThrownJsError2 === null) {
      throw new ThrownBindgenError(jsHeapError(`Unable to find directory: ${asUtf8(rootDirPath)}`));
    }
    const router = via$bindgenErrorFromJsError$ThrownJsError2[0];
    const rootDirInfo = via$bindgenErrorFromJsError$ThrownJsError2[1];
    const baseDirStr =
      rootDirInfo.get<Pinned<DirInfo>>().absRealPath.length !== 0
        ? rootDirInfo.get<Pinned<DirInfo>>().absRealPath
        : rootDirInfo.get<Pinned<DirInfo>>().absPath;
    const vm = bunVm();
    const refCounted = (bytes: Bytes): ExternalShared<Pinned<WTFStringImplStruct>> => {
      try {
        return vm.refCountedString(bytes);
      } catch (e) {
        if (!(e instanceof ThrownStringTooLong)) throw e;
        throw new ThrownJsError(jsGlobalObjectThrowStringTooLong());
      }
    };
    const baseDir = via_bindgenErrorFromJsError_ThrownJsError(() => refCounted(baseDirStr));
    router.config.dir = kept(baseDir.ptr.bytes);
    const notEmpty = (bytes: Bytes): boolean => bytes.length !== 0;
    let origin: ExternalShared<Pinned<WTFStringImplStruct>> | null;
    try {
      const optionsOrigin = options.origin;
      origin = optionsOrigin !== null && notEmpty(optionsOrigin) ? refCounted(optionsOrigin) : null;
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      throw new ThrownBindgenError(errorFromJsError(e.error));
    }
    let assetPrefix: ExternalShared<Pinned<WTFStringImplStruct>> | null;
    try {
      const optionsAssetPrefix = options.assetPrefix;
      assetPrefix = optionsAssetPrefix !== null && notEmpty(optionsAssetPrefix) ? refCounted(optionsAssetPrefix) : null;
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      throw new ThrownBindgenError(errorFromJsError(e.error));
    }
    const router2 = newJsCell<Pinned<Router>>(router);
    return new FileSystemRouter(origin, baseDir, router2.moved(), assetPrefix);
  }

  getAssetPrefix(): Bytes | null {
    "use inline";
    const assetPrefix = this.assetPrefix;
    return assetPrefix !== null ? assetPrefix.ptr.bytes : null;
  }

  match(input: Routable): unknown | null {
    // `path` is moved into the `MatchedRoute`, so every arm must own its bytes.
    let utf8Bytes: Utf8Bytes;
    switch (input.kind) {
      case RoutableKind.Path:
        utf8Bytes = input.value.intoUtf8();
        break;
      case RoutableKind.Request:
        absent("bun_runtime::webcore::request::ensure_url");
      case RoutableKind.Response:
        absent("bun_runtime::webcore::response::url");
    }
    let path = utf8Bytes;
    if (utf8BytesSlice(path).length === 0 || (utf8BytesSlice(path).length === 1 && utf8BytesSlice(path)[0] === ch("/"))) {
      path = { kind: Utf8BytesKind.Borrowed, value: letters("/") } as Utf8Bytes;
    }
    if (
      hasPrefix(utf8BytesSlice(path), letters("http://")) ||
      hasPrefix(utf8BytesSlice(path), letters("https://")) ||
      hasPrefix(utf8BytesSlice(path), letters("file://"))
    ) {
      path = { kind: Utf8BytesKind.Owned, value: pinned(Buf.of(pinned(URL.parse(utf8BytesSlice(path))).pathname)) } as Utf8Bytes;
    }
    // URLPath::parse strips byte 0 and the route table is keyed without the
    // leading slash, so "Xtop" would match "/top". The URL branch above and
    // the empty-input normalisation both yield '/'-prefixed paths already.
    const all = utf8BytesSlice(path);
    if (!(all.length > 0 && all[0] === ch("/"))) return null;
    let decoded: Pinned<Buf> | null | ThrownDecodeError;
    try {
      decoded = decode(utf8BytesSlice(path));
    } catch (e) {
      if (!(e instanceof ThrownDecodeError)) throw e;
      decoded = e;
    }
    if (!(decoded instanceof ThrownDecodeError) && decoded !== null) {
      path = { kind: Utf8BytesKind.Owned, value: decoded } as Utf8Bytes;
    } else if (!(!(decoded instanceof ThrownDecodeError) && decoded === null)) {
      if (!(decoded instanceof ThrownDecodeError)) unreachable();
      const err = decoded.error;
      throw new ThrownBindgenError(jsHeapError(`${errorName(errorFrom(err))} parsing path: ${asUtf8(utf8BytesSlice(path))}`));
    }
    const urlPath = URLPathParse(utf8BytesSlice(path));
    const paramsList = pinned(new Vec<RouteParamParam>());
    const route = this.router.routes.matchPageWithAllocator(urlPath, paramsList);
    if (route === null) return null;
    const paramMap = newJsCell<QueryStringMap | null>(null);
    const origin = this.origin;
    const externalShared = origin !== null ? origin.clone() : null;
    const assetPrefix2 = this.assetPrefix;
    const name = route.name;
    const filePath = route.filePath;
    const queryStart = route.pathname.length - route.queryString.length;
    const assetPrefix = assetPrefix2 !== null ? assetPrefix2.clone() : null;
    const baseDir = this.baseDir.clone();
    const matched = new MatchedRoute(
      name,
      filePath,
      path,
      queryStart,
      paramsList.moved(),
      paramMap,
      /* origin */ externalShared,
      assetPrefix,
      baseDir,
    );
    return intoJs(matched, MatchedRoute);
  }

  getOrigin(): Bytes | null {
    "use inline";
    const origin = this.origin;
    return origin !== null ? origin.ptr.bytes : null;
  }

  reload(thisValue: unknown): unknown {
    const config = pinned(this.router.config.clone());
    const via$bindgenErrorFromJsError$ThrownJsError2: [Pinned<Router>, BackRef<Pinned<DirInfo>, Pinned<DirInfo>>] | null =
      via_bindgenErrorFromJsError_ThrownJsError(() => loadRouter(config, Load.FromDisk));
    if (via$bindgenErrorFromJsError$ThrownJsError2 === null) {
      throw new ThrownBindgenError(jsHeapError(`Unable to find directory: ${asUtf8(this.router.config.dir)}`));
    }
    const router = via$bindgenErrorFromJsError$ThrownJsError2[0];
    this.router.swapWith(router);
    routesSetCached(jsWrapperToJs(thisValue), JSVALUE_ZERO);
    return thisValue;
  }

  getStyle(): RouterStyle {
    return RouterStyle.Nextjs;
  }

  static createCell(global: true | null, structure: unknown): unknown {
    return Bun__Bindgen__FileSystemRouter__create(global, structure);
  }
}

const enum Load {
  /** From the resolver's cache of the directory. A warning is an error. */
  Cached,
  /** From the disk. Warnings pass. */
  FromDisk,
}

/** The routes of `config.dir`, or `null` if there is no such directory. */
function loadRouter(config: Pinned<RouteConfig>, load: Load): [Pinned<Router>, BackRef<Pinned<DirInfo>, Pinned<DirInfo>>] | null {
  const transpiler = virtualMachineGet().transpiler;
  const log = Log.new();
  using restoreLog = pinned(Resolver.scopedLog(transpiler.resolver, log));
  if (load === Load.FromDisk) FileSystemRouter.bustDirCacheRecursive(withoutTrailingSep(config.dir));
  const info = caught(() => transpiler.resolver.readDirInfo(config.dir), ThrownResolverErrorError);
  if (!(!(info instanceof ThrownResolverErrorError) && info !== null)) {
    if (!(info instanceof ThrownResolverErrorError) && info === null) return null;
    const error = logToJs(log, "reading root directory");
    throw new ThrownJsError(jsGlobalObjectThrowValue(error));
  }
  const router = unfailing(() => Router.init(config), ThrownRouterErrorError);
  const configDir = kept(router.config.dir);
  const loaded = failureOf(
    () => router.loadRoutes(log, info.get<Pinned<DirInfo>>(), pinned(new RouterResolver(transpiler.resolver)), configDir),
    ThrownRouterErrorError,
  );
  if (loaded instanceof ThrownRouterErrorError || (load === Load.Cached && (log.errors + log.warnings) >>> 0 > 0)) {
    const error = logToJs(log, "loading routes");
    throw new ThrownJsError(jsGlobalObjectThrowValue(error));
  }
  return [router, info];
}

export class MatchedRoute {
  constructor(
    /** The route's. The resolver's DirnameStore holds it for the life of the process, as it does `filePath`. */
    readonly name: Bytes,
    readonly filePath: Bytes,
    /** Decoded, with the query string. */
    readonly pathname: Utf8Bytes,
    /** Where the query string starts in `pathname`. */
    readonly queryStart: usize,
    /** Ranges into `name[1..]` and `pathname` after its leading slashes. */
    readonly paramsList: Inline<Pinned<Vec<RouteParamParam>>>,
    /** Made by the first of `params` and `query` to need it. */
    public paramMap: QueryStringMap | null,
    readonly origin: ExternalShared<Pinned<WTFStringImplStruct>> | null,
    readonly assetPrefix: ExternalShared<Pinned<WTFStringImplStruct>> | null,
    readonly baseDir: ExternalShared<Pinned<WTFStringImplStruct>>,
  ) {}

  scanner(queryString: Bytes): Pinned<CombinedScanner> {
    const pathname = trimLeft(utf8BytesSlice(this.pathname), letters("/"));
    return CombinedScanner.init(queryString, pathname, this.name.subarray(1), this.paramsList.all());
  }

  getKind(): RouteKind {
    const name = this.name;
    if (contains(name, letters("[[..."))) return RouteKind.OptionalCatchAll;
    if (contains(name, letters("[..."))) return RouteKind.CatchAll;
    if (contains(name, letters("["))) return RouteKind.Dynamic;
    return RouteKind.Exact;
  }

  getParams(): JSValue {
    "use inline";
    if (this.paramsList.length === 0) return createQueryObject(null);
    if (this.paramMap === null) this.paramMap = QueryStringMap.initWithScanner(this.scanner(NOTHING));
    return createQueryObject(this.paramMap);
  }

  getPathname(): Bytes {
    return utf8BytesSlice(this.pathname);
  }

  getQuery(): JSValue {
    const queryString = utf8BytesSlice(this.pathname).subarray(this.queryStart);
    if (queryString.length === 0) return this.getParams();
    const map = this.paramsList.length === 0 ? QueryStringMap.init(queryString) : QueryStringMap.initWithScanner(this.scanner(queryString));
    return createQueryObject(map);
  }

  getScriptSrc(): Buf {
    return this.getSrc();
  }

  getSrc(): Buf {
    const src = pinned(new Buf());
    const origin = this.origin;
    const originUrl: Pinned<URL> | null = origin !== null ? URL.parse(origin.ptr.bytes) : null;
    const assetPrefix = this.assetPrefix;
    getPublicPathWithAssetPrefix(
      this.filePath,
      this.baseDir.ptr.bytes,
      originUrl ?? pinned(URL.default()),
      assetPrefix !== null ? assetPrefix.ptr.bytes : NOTHING,
      src,
    );
    return src.moved();
  }

  static createCell(global: true | null, structure: unknown): unknown {
    return Bun__Bindgen__MatchedRoute__create(global, structure);
  }
}
