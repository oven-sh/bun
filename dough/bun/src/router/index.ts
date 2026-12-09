"use on demand";
import { zeros } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, endsWithText, isSame, isText, kept, startsWithText } from "../../rust/bytes.ts";
import { Ref, caught, orderOf, unfailing, unreachable } from "../../rust/core.ts";
import { formatted } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { addressOfBytes, bitOf, ch, int, letters, u64 } from "dough";
import { LOC_EMPTY, type Log, Source } from "../ast/index.ts";
import { SEP, SEP_STR, trimLeft, trimRight } from "../bun-alloc/index.ts";
import { describedFmt_U8s } from "../bun-core/comptime-string-map.ts";
import { HASHED_STRING_EMPTY, type HashedString, hashedStringInit, hashedStringInitNoHash } from "../bun-core/string/hashed-string.ts";
import { NewCodePointIterator, indexOfCharUsize } from "../bun-core/string/immutable.ts";
import { type Fd, MAX_PATH_BYTES, StringPointer, fdUnwrapValid, zStrLen } from "../bun-core/util.ts";
import { ArrayHashMap, AutoContext, MapEntryKind, StringHashMap } from "../collections/array-hash-map.ts";
import { sortSliceUnstableBy } from "../collections/index-sort.ts";
import { atomEq, u32Hash } from "../common/answers.ts";
import { OfBytes3 } from "../common/manuals.ts";
import type { URLPath } from "../http-types/mime-type.ts";
import { CowKind } from "../model/alloc/borrow.ts";
import { extension, withoutLeadingSep, withoutTrailingSep } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import { pathBufferPoolGet } from "../paths/path-buffer-pool.ts";
import { toPortable } from "../paths/portable.ts";
import type { DirInfo } from "../resolver/dir-info.ts";
import { type Entry, EntryKind } from "../resolver/fs.ts";
import { FileSystem, dirnameStoreAppend, dirnameStoreAppendLowerCase } from "../resolver/index.ts";
import { ThrownRouterErrorError } from "./error.ts";
import type { RouterResolver } from "../runtime/api/filesystem-router.ts";
import { ThrownSysErrorError } from "../sys/error.ts";
import type { File } from "../sys/file.ts";
import { OPEN_FLAGS_READ_ONLY, getFdPath, openFileAbsoluteZ } from "../sys/index.ts";
import { mutexGuardDrop } from "../threading/mutex.ts";
import { RouteParamParam } from "../url/index.ts";
import { hash, hashConst } from "../wyhash/index.ts";

const SORT_TABLE: Bytes = buildSortTable();

const SORT_TABLE_AT_HAND: Inline<Bytes, 256> = SORT_TABLE.slice();

function bunRouterWyhash(input: Bytes): u64 {
  return hash(input);
}

export class RouteConfig implements Value {
  constructor(
    public dir: Bytes,
    public extensions: Lasting<Bytes[]>,
  ) {}

  moved(): RouteConfig {
    return new RouteConfig(this.dir, this.extensions);
  }

  become(this: Pinned<RouteConfig>, other: RouteConfig): void {
    this.dir = other.dir;
    this.extensions = other.extensions;
  }

  clone(this: Pinned<RouteConfig>): RouteConfig {
    return new RouteConfig(
      kept(this.dir),
      this.extensions.map(x => kept(x)),
    );
  }
}

const INDEX_ROUTE_HASH: u32 = int(hashConst(0n, letters("$$/index-route$$-!(@*@#&*%-901823098123")) & 0xffffffffn);

export class Router implements Value {
  constructor(
    readonly routes: Inline<Pinned<Routes>>,
    public loadedRoutes: boolean,
    readonly config: Inline<Pinned<RouteConfig>>,
  ) {}

  moved(): Router {
    return new Router(this.routes.moved(), this.loadedRoutes, this.config.moved());
  }

  swapWith(this: Pinned<Router>, other: Pinned<Router>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  become(this: Pinned<Router>, other: Router): void {
    this.routes.become(other.routes);
    this.loadedRoutes = other.loadedRoutes;
    this.config.become(other.config);
  }

  static init(config: Pinned<RouteConfig>): Pinned<Router> {
    return new Router(
      new Routes(
        RouteIndexList.default().moved(),
        /* dynamicStart */ null,
        /* dynamicLen */ 0,
        /* static_ */ StringHashMap.new(OfBytes3),
        /* index */ null,
      ),
      false,
      config.moved(),
    );
  }

  getEntryPoints(this: Pinned<Router>): Lasting<Bytes[]> {
    return this.routes.list.itemsFilepath();
  }

  getNames(this: Pinned<Router>): Lasting<Bytes[]> {
    return this.routes.list.itemsName();
  }

  loadRoutes(this: Pinned<Router>, log: Log, rootDirInfo: Pinned<DirInfo>, resolver: Pinned<RouterResolver>, baseDir: Bytes): void {
    "use inline";
    if (this.loadedRoutes) return;
    this.routes.become(RouteLoader.loadAll(this.config.clone(), log, resolver, rootDirInfo, baseDir));
    this.loadedRoutes = true;
  }
}

export const BANNED_DIRS: [Bytes] = [letters("node_modules")];

class RouteIndexList implements Value {
  constructor(
    readonly route: Inline<Pinned<Vec<Pinned<Route>>>>,
    readonly name: Inline<Pinned<Vec<Bytes>>>,
    readonly filepath: Inline<Pinned<Vec<Bytes>>>,
  ) {}

  moved(): RouteIndexList {
    return new RouteIndexList(this.route.moved(), this.name.moved(), this.filepath.moved());
  }

  become(this: Pinned<RouteIndexList>, other: RouteIndexList): void {
    this.route.become(other.route);
    this.name.become(other.name);
    this.filepath.become(other.filepath);
  }

  static default(): Pinned<RouteIndexList> {
    "use inline";
    return new RouteIndexList(new Vec<Pinned<Route>>(), new Vec<Bytes>(), new Vec<Bytes>());
  }

  setCapacity(this: Pinned<RouteIndexList>, cap: usize): void {
    "use inline";
    this.route.reserve(cap);
    this.name.reserve(cap);
    this.filepath.reserve(cap);
  }

  push(this: Pinned<RouteIndexList>, route: Pinned<Route>): void {
    "use inline";
    this.route.push(route);
    this.name.push(route.name);
    this.filepath.push(route.absPath);
  }

  len(this: Pinned<RouteIndexList>): usize {
    return this.route.length;
  }

  itemsRoute(this: Pinned<RouteIndexList>): Lasting<Pinned<Route>[]> {
    return this.route.all();
  }

  itemsName(this: Pinned<RouteIndexList>): Lasting<Bytes[]> {
    return this.name.all();
  }

  itemsFilepath(this: Pinned<RouteIndexList>): Lasting<Bytes[]> {
    return this.filepath.all();
  }
}

class Routes implements Value {
  constructor(
    readonly list: Inline<Pinned<RouteIndexList>>,
    /**
     * Index into `list`'s columns where dynamic routes begin (sorted after
     * static). Stored as an offset+len instead of materialized slices to avoid
     * a self-referential struct; we re-slice on each `matchDynamic` call.
     */
    public dynamicStart: usize | null,
    public dynamicLen: usize,
    /**
     * completely static children of indefinite depth
     * `"blog/posts"`
     * `"dashboard"`
     * `"profiles"`
     * this is a fast path?
     */
    readonly static_: Inline<Pinned<StringHashMap<Pinned<Route>, Vec<Pinned<Route>>, typeof OfBytes3>>>,
    /** Corresponds to "index.js" on the filesystem. */
    public index: Pinned<Route> | null,
  ) {}

  moved(): Routes {
    return new Routes(this.list.moved(), this.dynamicStart, this.dynamicLen, this.static_.moved(), this.index);
  }

  become(this: Pinned<Routes>, other: Routes): void {
    this.list.become(other.list);
    this.dynamicStart = other.dynamicStart;
    this.dynamicLen = other.dynamicLen;
    this.static_.become(other.static_);
    this.index = other.index;
  }

  matchPageWithAllocator(this: Pinned<Routes>, urlPath: URLPath, params: Pinned<Vec<RouteParamParam>>): Match | null {
    // Trim trailing slash
    let path = urlPath.path;
    let redirect: boolean = false;
    // Normalize trailing slash
    // "/foo/bar/index/" => "/foo/bar/index"
    if (path.length !== 0 && path[path.length - 1] === ch("/")) {
      path = path.subarray(0, path.length - 1);
      redirect = true;
    }
    // Normal case: "/foo/bar/index" => "/foo/bar"
    // Pathological: "/foo/bar/index/index/index/index/index/index" => "/foo/bar"
    // Extremely pathological: "/index/index/index/index/index/index/index" => "index"
    while (endsWithText(path, "/index")) {
      path = path.subarray(0, path.length - 6);
      redirect = true;
    }
    if (isText(path, "index")) {
      path = NOTHING;
      redirect = true;
    }
    // one final time, trim trailing slash
    while (path.length !== 0 && path[path.length - 1] === ch("/")) {
      path = path.subarray(0, path.length - 1);
      redirect = true;
    }
    if (isText(path, ".")) {
      path = NOTHING;
      redirect = false;
    }
    if (path.length === 0) {
      const index = this.index;
      if (index !== null) return new Match(urlPath.pathname, /* filePath */ index.absPath, index.name, urlPath.queryString);
      return null;
    }
    const route = this.match(path, params);
    if (route !== null) return new Match(urlPath.pathname, /* filePath */ route.absPath, route.name, urlPath.queryString);
    return null;
  }

  matchDynamic(this: Pinned<Routes>, path: Bytes, params: Pinned<Vec<RouteParamParam>>): Pinned<Route> | null {
    // its cleaned, so now we search the big list of strings
    const start = this.dynamicStart;
    if (start === null) return null;
    const end = start + this.dynamicLen;
    const all = this.list.itemsRoute();
    for (let i = start; i < end; i++) {
      const route = all[i];
      if (Pattern.match(path, route.name.subarray(1), route.matchName, params)) return route;
      // A failed match can leave params behind.
      params.length = 0;
    }
    return null;
  }

  match(this: Pinned<Routes>, pathname_: Bytes, params: Pinned<Vec<RouteParamParam>>): Pinned<Route> | null {
    const pathname = trimLeft(pathname_, letters("/"));
    if (pathname.length === 0) return this.index;
    return this.static_.inner.get(pathname) ?? this.matchDynamic(pathname, params);
  }
}

class RouteLoader implements Value {
  constructor(
    readonly fs: Pinned<FileSystem>,
    readonly config: Inline<Pinned<RouteConfig>>,
    readonly routeDirnameLen: u16,
    readonly dedupeDynamic: Inline<Pinned<ArrayHashMap<u32, Bytes>>>,
    readonly log: Log,
    public index: Pinned<Route> | null,
    readonly staticList: Inline<Pinned<StringHashMap<Pinned<Route>, Vec<Pinned<Route>>, typeof OfBytes3>>>,
    readonly allRoutes: Inline<Pinned<Vec<Pinned<Route>>>>,
  ) {}

  appendRoute(this: Pinned<RouteLoader>, route: Pinned<Route>): void {
    // /index.js
    if (route.fullHash === INDEX_ROUTE_HASH) {
      this.allRoutes.push(route);
      this.index = route;
      return;
    }
    // static route
    if (route.paramCount === 0) {
      const existing = this.staticList.inner.get(route.matchName);
      if (existing !== null) {
        const source = pinned(Source.initEmptyFile(route.absPath));
        this.log.addErrorFmt<Pinned<Source> | null>(
          source,
          LOC_EMPTY,
          `Route "${asUtf8(route.name)}" is already defined by ${asUtf8(existing.absPath)}`,
        );
        return;
      }
      // Handle static routes with uppercase characters by ensuring exact case still matches
      // Longer-term:
      // - We should have an option for controlling this behavior
      // - We should have an option for allowing case-sensitive matching
      // - But the default should be case-insensitive matching
      // This hack is below the engineering quality bar I'm happy with.
      // It will cause unexpected behavior.
      if (route.hasUppercase) {
        const existing = this.staticList.inner.get(route.name.subarray(1));
        if (existing !== null) {
          const source = pinned(Source.initEmptyFile(route.absPath));
          this.log.addErrorFmt<Pinned<Source> | null>(
            source,
            LOC_EMPTY,
            `Route "${asUtf8(route.name)}" is already defined by ${asUtf8(existing.absPath)}`,
          );
          return;
        }
        this.staticList.putAssumeCapacity<typeof OfBytes3>(route.name.subarray(1), route);
      }
      this.staticList.putAssumeCapacity<typeof OfBytes3>(route.matchName, route);
      this.allRoutes.push(route);
      return;
    }
    const entryAutoContext = this.dedupeDynamic.entryAutoContext(route.fullHash, u32Hash, atomEq);
    if (entryAutoContext.kind === MapEntryKind.Occupied) {
      const e = entryAutoContext.value;
      const source = pinned(Source.initEmptyFile(route.absPath));
      this.log.addErrorFmt<Pinned<Source> | null>(
        source,
        LOC_EMPTY,
        `Route "${asUtf8(route.name)}" is already defined by ${asUtf8(e.get())}`,
      );
      return;
    }
    const v = entryAutoContext.value;
    const i = v.map.pushEntry(v.key, route.absPath, v.hash);
    this.allRoutes.push(route);
  }

  static loadAll(
    config: Pinned<RouteConfig>,
    log: Log,
    resolver: Pinned<RouterResolver>,
    rootDirInfo: Pinned<DirInfo>,
    baseDir: Bytes,
  ): Pinned<Routes> {
    let routeDirnameLen: u16 = 0;
    // Call bun_paths directly to avoid the higher-tier bun_resolver dep.
    const relativeDir = pinned(GenericPath.relative(baseDir, config.dir));
    if (!startsWithText(relativeDir.asSlice(), ".."))
      routeDirnameLen = (zStrLen(relativeDir.asSlice()) + bitOf(config.dir[config.dir.length - 1] !== SEP)) & 0xffff;
    const fs = resolver.fs();
    const staticList = pinned(StringHashMap.new<Pinned<Route>, typeof OfBytes3>(OfBytes3));
    const dedupeDynamic = pinned(ArrayHashMap.new<u32, Bytes, AutoContext, typeof AutoContext>(AutoContext));
    const this_ = pinned(
      new RouteLoader(
        fs,
        config.moved(),
        routeDirnameLen,
        dedupeDynamic.moved(),
        log,
        /* index */ null,
        staticList.moved(),
        new Vec<Pinned<Route>>(),
      ),
    );
    this_.load(resolver, rootDirInfo, baseDir);
    if (this_.allRoutes.length === 0)
      return new Routes(
        RouteIndexList.default().moved(),
        /* dynamicStart */ null,
        /* dynamicLen */ 0,
        this_.staticList.moved(),
        /* index */ null,
      );
    sortSliceUnstableBy(this_.allRoutes.all(), sortByNameCmp);
    const routeList = RouteIndexList.default();
    unfailing(() => routeList.setCapacity(this_.allRoutes.length), ThrownRouterErrorError);
    let dynamicStart: usize | null = null;
    let indexId: usize | null = null;
    const all = this_.allRoutes.all();
    for (let i = 0; i < all.length; i++) {
      const route = all[i];
      if (route.kind > 0 + 0 && dynamicStart === null) dynamicStart = i as usize | null;
      if (route.fullHash === INDEX_ROUTE_HASH) indexId = i as usize | null;
      routeList.push(route);
    }
    let dynamicLen: usize = 0;
    if (dynamicStart !== null) {
      dynamicLen = routeList.len() - dynamicStart;
      if (indexId !== null) {
        // Due to the sorting order, the index route can be the last route.
        // We don't want to attempt to match the index route or different stuff will break.
        if (indexId > dynamicStart) dynamicLen--;
      }
    }
    return new Routes(routeList.moved(), dynamicStart, dynamicLen, this_.staticList.moved(), this_.index);
  }

  load(this: Pinned<RouteLoader>, resolver: Pinned<RouterResolver>, rootDirInfo: Pinned<DirInfo>, baseDir: Bytes): void {
    const fs = this.fs;
    // Snapshot the cached `DirEntry`'s entries under `entriesMutex`:
    // another thread (e.g. the bundler's resolver) rewrites this map in place
    // under that lock, so iterating it live would walk freed buckets.
    const entriesLock = fs.fs.entriesMutex.lockGuard();
    let entries: Pinned<Vec<Pinned<Entry>>>;
    try {
      const rootDirInfoEntries = rootDirInfo.getEntriesConst();
      if (rootDirInfoEntries !== null) {
        const iterator = pinned(rootDirInfoEntries.filled().data.values());
        const all = pinned(new Vec<Pinned<Entry>>());
        for (let next = iterator.next(); next !== null; next = iterator.next()) all.push(next);
        entries = all;
      } else {
        return;
      }
    } finally {
      mutexGuardDrop(entriesLock);
    }
    // NOTE: the guard is dropped before this loop on purpose — the
    // `readDirInfoIgnoreError` recursion below re-acquires `entriesMutex`.
    outer: for (const entry of entries.all()) {
      if (entry.base()[0] === ch(".")) continue;
      switch (entry.kind(fs.fs, false)) {
        case EntryKind.Dir: {
          for (const bannedDir of [BANNED_DIRS[0]] as const) if (isSame(entry.base(), bannedDir)) continue outer;
          const path = entry.buildAbsPath();
          const dirInfo = path !== null ? resolver.readDirInfoIgnoreError(path.asSlice()) : null;
          if (dirInfo !== null) this.load(resolver, dirInfo.get<Pinned<DirInfo>>(), baseDir);
          break;
        }
        case EntryKind.File: {
          const extname = extension(entry.base());
          // exclude "." or ""
          if (extname.length < 2) continue;
          for (const extname2 of this.config.extensions) {
            if (isSame(extname.subarray(1), extname2)) {
              // `entry.dir()` is `baseDir` or a subdirectory of it, cached
              // with or without a trailing slash depending on which resolver
              // spelled it first (`baseDir` always has one). Both spellings
              // trim to the same `publicDir`.
              const entryDir = entry.dir;
              const publicDir = entryDir.subarray(baseDir.length - 1);
              const route = Route.parse(entry.base(), extname, entry, this.log, publicDir, this.routeDirnameLen);
              if (route !== null) this.appendRoute(route);
              break;
            }
          }
          break;
        }
        default:
          break;
      }
    }
  }
}

type TinyPtr = u32;

function tinyPtrLen(self: TinyPtr): u16 {
  return self >>> 16;
}

function tinyPtrSetOffset(self: TinyPtr, offset: u16): TinyPtr {
  "use inline";
  self = ((self & 0xffff0000) | offset) >>> 0;
  return self;
}

function tinyPtrSetLen(self: TinyPtr, len: u16): TinyPtr {
  "use inline";
  self = ((self & 0xffff) | (len << 16)) >>> 0;
  return self;
}

function stringPointerFrom(ptr: TinyPtr): StringPointer {
  return new StringPointer(ptr & 0xffff, tinyPtrLen(ptr));
}

class Route implements Value {
  constructor(
    /**
     * Public display name for the route.
     * "/", "/index" is "/"
     * "/foo/index.js" becomes "/foo"
     * case-sensitive, has leading slash
     */
    public name: Bytes,
    /**
     * Name used for matching.
     * - Omits leading slash
     * - Lowercased
     * This is [inconsistent with Next.js](https://github.com/vercel/next.js/issues/21498)
     */
    readonly matchName: Bytes,
    readonly fullHash: u32,
    readonly paramCount: u16,
    readonly absPath: Bytes,
    readonly kind: Tag,
    readonly hasUppercase: boolean,
  ) {}

  static parse(
    base_: Bytes,
    extname: Bytes,
    entry: Pinned<Entry>,
    log: Log,
    publicDir_: Bytes,
    routesDirnameLen: u16,
  ): Pinned<Route> | null {
    const base = base_.subarray(0, base_.length - extname.length);
    const dir = withoutTrailingSep(entry.dir);
    if (dir.length + 1 + base_.length >= MAX_PATH_BYTES) {
      log.addErrorFmt<Pinned<Source> | null>(
        null,
        LOC_EMPTY,
        `Could not open the route ${asUtf8(dir)}${SEP_STR}${asUtf8(base_)}: the path is too long (ENAMETOOLONG)`,
      );
      return null;
    }
    const publicDir = withoutLeadingSep(withoutTrailingSep(publicDir_));
    // this is a path like
    // "/pages/index.js"
    // "/pages/foo/index.ts"
    // "/pages/foo/bar.tsx"
    // the name we actually store will often be this one
    const x = base.length === 0;
    const self = x ? pinned(GenericPath.fromU8(publicDir)) : pinned(GenericPath.fromParts([letters("/"), publicDir, base_]).intoPortable());
    const publicPath = self.asSlice();
    let name = publicPath.subarray(0, publicPath.length - extname.length);
    while (name.length > 1 && name[name.length - 1] === ch("/")) name = name.subarray(0, name.length - 1);
    name = name.subarray(routesDirnameLen);
    if (endsWithText(name, "/index")) name = name.subarray(0, name.length - 6);
    name = trimRight(name, letters("/"));
    let validationResult = ValidationResult.default();
    const isIndex = name.length === 0;
    let hasUppercase: boolean = false;
    let name2: Bytes;
    let matchName: Bytes;
    if (name.length !== 0) {
      const validate = Pattern.validate(name.subarray(1), log);
      if (validate === null) return null;
      validationResult = validate;
      let nameI: usize = 0;
      while (!hasUppercase && nameI < publicPath.length) {
        hasUppercase = publicPath[nameI] >= ch("A") && publicPath[nameI] <= ch("Z");
        nameI++;
      }
      const nameOffset = addressOfBytes(name) - addressOfBytes(publicPath);
      const nameLen = name.length;
      FileSystem.get().dirnameStore;
      const publicPath2 = dirnameStoreAppend(true, publicPath);
      const name3 = publicPath2.subarray(nameOffset, nameOffset + nameLen);
      const matchName2 = hasUppercase ? dirnameStoreAppendLowerCase(true, name3.subarray(1)) : name3.subarray(1);
      name2 = name3;
      matchName = matchName2;
    } else {
      name2 = ROUTE_INDEX_ROUTE_NAME;
      matchName = ROUTE_INDEX_ROUTE_NAME;
    }
    // The closure runs under the per-entry mutex, like every other write to a cached `Entry`.
    const entryAbsPath = entry.absPathOrTryFillMaybeBytes(() => {
      const absPath = entry.buildAbsPath();
      if (absPath === null) return null;
      let openedKept: Pinned<File> | null = null as Pinned<File> | null;
      let opened: Pinned<File>;
      try {
        const cached = fdUnwrapValid(entry.getCache().fd);
        let fd: Fd;
        if (cached !== null) {
          fd = cached;
        } else {
          const file = caught((): Pinned<File> => openFileAbsoluteZ(absPath.asSlice(), OPEN_FLAGS_READ_ONLY), ThrownSysErrorError);
          if (!(file instanceof ThrownSysErrorError)) {
            if (openedKept !== null) openedKept.drop();
            opened = file;
            openedKept = opened;
          } else {
            const err = file.error;
            log.addErrorFmt<Pinned<Source> | null>(
              null,
              LOC_EMPTY,
              `Could not open the route ${asUtf8(absPath.asSlice())}: ${formatted(f => describedFmt_U8s(err.getName(), f))}`,
            );
            return null;
          }
          FileSystem.setMaxFd(opened.handle);
          fd = opened.handle;
        }
        const fd2 = fd;
        const fdPathBuf = pinned(pathBufferPoolGet());
        try {
          const abs = caught(() => getFdPath(fd2, fdPathBuf.buf), ThrownSysErrorError);
          if (abs instanceof ThrownSysErrorError) {
            const err = abs.error;
            log.addErrorFmt<Pinned<Source> | null>(
              null,
              LOC_EMPTY,
              `Could not resolve the route ${asUtf8(absPath.asSlice())}: ${formatted(f => describedFmt_U8s(err.getName(), f))}`,
            );
            return null;
          }
          FileSystem.get().dirnameStore;
          return dirnameStoreAppend(true, abs);
        } finally {
          fdPathBuf.drop();
        }
      } finally {
        if (openedKept !== null) openedKept.drop();
      }
    });
    if (entryAbsPath === null) return null;
    const portable = toPortable(entryAbsPath);
    let absPath: Bytes;
    if (portable.kind === CowKind.Borrowed) {
      const path = portable.value;
      absPath = path;
    } else {
      const path = portable.value;
      FileSystem.get().dirnameStore;
      absPath = dirnameStoreAppend(true, path.bytes());
    }
    const absPath2 = absPath;
    return new Route(
      name2,
      matchName,
      /* fullHash */ isIndex ? INDEX_ROUTE_HASH : int(bunRouterWyhash(name2) & 0xffffffffn),
      validationResult.paramCount,
      absPath2,
      validationResult.kind,
      hasUppercase,
    );
  }
}

const ROUTE_INDEX_ROUTE_NAME: Bytes = bytesOf("/");

function buildSortTable(): Bytes {
  "use inline";
  const table = zeros(256);
  let i: usize = 0;
  while (i < 0x100) {
    table[i] = i & 255;
    i++;
  }
  // move dynamic routes to the bottom
  table[91] = 252;
  table[93] = 253;
  // of each segment
  table[47] = 254;
  return kept(table);
}

function sortByNameString(lhs: Bytes, rhs: Bytes): boolean {
  const n = Math.min(lhs.length, rhs.length);
  for (let i = 0; i < n; i++) {
    const lhsI = lhs[i];
    const rhsI = rhs[i];
    const order = orderOf(SORT_TABLE_AT_HAND[lhsI], SORT_TABLE_AT_HAND[rhsI]);
    if (order === 0) continue;
    if (order < 0) return true;
    return false;
  }
  return orderOf(lhs.length, rhs.length) === -1;
}

function sortByName(a: Pinned<Route>, b: Pinned<Route>): boolean {
  const aName = a.matchName;
  const bName = b.matchName;
  // route order determines route match order
  // - static routes go first because we match those first
  // - dynamic, catch-all, and optional catch all routes are sorted lexicographically, except "[", "]" appear last so that deepest routes are tested first
  // - catch-all & optional catch-all appear at the end because we want to test those at the end.
  const order = orderOf(a.kind, b.kind);
  if (order === 0) {
    // static + dynamic are sorted alphabetically
    const kind = a.kind;
    if (kind === Tag.Static || kind === Tag.Dynamic) return sortByNameString(aName, bName);
    // catch all and optional catch all must appear below dynamic
    const orderOf2 = orderOf(a.paramCount, b.paramCount);
    if (orderOf2 === 0) return sortByNameString(aName, bName);
    if (orderOf2 < 0) return false;
    return true;
  }
  if (order < 0) return true;
  return false;
}

/** Adapter for slice::sort_by which expects an Ordering. */
function sortByNameCmp(a: Pinned<Route>, b: Pinned<Route>): int {
  "use inline";
  if (sortByName(a, b)) return -1;
  if (sortByName(b, a)) return 1;
  return 0;
}

export class Match implements Value {
  constructor(
    /** raw url path from the request */
    readonly pathname: Bytes,
    /** absolute filesystem path to the entry point */
    readonly filePath: Bytes,
    /** route name, like `"posts/[id]"` */
    readonly name: Bytes,
    readonly queryString: Bytes,
  ) {}
}

class Pattern implements Value {
  constructor(
    readonly value: PatternValue,
    readonly len: u16,
  ) {}

  /** Match a filesystem route pattern to a URL path. */
  static match(path: Bytes, name: Bytes, matchName: Bytes, params: Pinned<Vec<RouteParamParam>>): boolean {
    // `rest` is a suffix of `path`. The value is the first `len` bytes of `rest`.
    const param = (ptr: TinyPtr, rest: Bytes, len: usize): RouteParamParam =>
      new RouteParamParam(stringPointerFrom(ptr), new StringPointer((path.length - rest.length) >>> 0, len >>> 0));
    let offset: u16 = 0;
    let path_ = path;
    while (offset < name.length) {
      let result: Pattern;
      try {
        result = Pattern.init(matchName, offset);
      } catch (e) {
        if (!(e instanceof ThrownPatternParseError)) throw e;
        unreachable();
      }
      let pattern = result;
      offset = pattern.len;
      const x = pattern.value;
      switch (x.kind) {
        case ValueKind.Static: {
          const str_ = x.value;
          const segment = path_.subarray(0, indexOfCharUsize(path_, ch("/")) ?? path_.length);
          if (!str_.eqlBytes(segment)) {
            // shrinkRetainingCapacity(0)
            params.length = 0;
            return false;
          }
          path_ = segment.length < path_.length ? path_.subarray(segment.length + 1) : NOTHING;
          if (path_.length === 0 && pattern.isEnd(name)) return true;
          break;
        }
        case ValueKind.Dynamic: {
          const dynamic = x.value;
          const i = indexOfCharUsize(path_, ch("/"));
          if (i !== null) {
            params.push(param(dynamic, path_, i));
            path_ = path_.subarray(i + 1);
            if (pattern.isEnd(name)) {
              // shrinkRetainingCapacity(0)
              params.length = 0;
              return false;
            }
            continue;
          }
          if (pattern.isEnd(name)) {
            params.push(param(dynamic, path_, path_.length));
            return true;
          }
          try {
            pattern = Pattern.init(matchName, offset);
          } catch (e) {
            if (!(e instanceof ThrownPatternParseError)) throw e;
            unreachable();
          }
          if (pattern.value.kind === ValueKind.OptionalCatchAll) {
            params.push(param(dynamic, path_, path_.length));
            path_ = NOTHING;
            return true;
          }
          // shrinkRetainingCapacity(0)
          params.length = 0;
          return false;
        }
        case ValueKind.CatchAll: {
          const dynamic = x.value;
          if (path_.length !== 0) {
            params.push(param(dynamic, path_, path_.length));
            return true;
          }
          return false;
        }
        case ValueKind.OptionalCatchAll: {
          const dynamic = x.value;
          if (path_.length !== 0) params.push(param(dynamic, path_, path_.length));
          return true;
        }
      }
    }
    return false;
  }

  /**
   * Validate a Route pattern, returning the number of route parameters.
   * `null` means invalid. Error messages are logged.
   * That way, we can provide a list of all invalid routes rather than failing the first time.
   */
  static validate(input: Bytes, log: Log): ValidationResult | null {
    if (NewCodePointIterator.needsUtf8Decoding(input)) {
      const source = pinned(Source.initEmptyFile(input));
      log.addErrorFmt<Pinned<Source> | null>(source, LOC_EMPTY, "Route name must be plaintext");
      return null;
    }
    let paramCount: u16 = 0;
    let offset: u16 = 0;
    let kind = Tag.Static;
    const end = (input.length - 1) >>> 0;
    while (offset < end) {
      let pattern: Pattern | ThrownPatternParseError;
      try {
        pattern = Pattern.initUnhashed(input, offset);
      } catch (e) {
        if (!(e instanceof ThrownPatternParseError)) throw e;
        pattern = e;
      }
      if (pattern instanceof ThrownPatternParseError) {
        const err = pattern.error;
        const source = pinned(Source.initEmptyFile(input));
        switch (err) {
          case PatternParseError.CatchAllMustBeAtTheEnd:
            log.addErrorFmt<Pinned<Source> | null>(source, LOC_EMPTY, "Catch-all route must be at the end of the path");
            break;
          case PatternParseError.InvalidCatchAllRoute:
            log.addErrorFmt<Pinned<Source> | null>(source, LOC_EMPTY, "Invalid catch-all route, e.g. should be [...param]");
            break;
          case PatternParseError.InvalidOptionalCatchAllRoute:
            log.addErrorFmt<Pinned<Source> | null>(source, LOC_EMPTY, "Invalid optional catch-all route, e.g. should be [[...param]]");
            break;
          case PatternParseError.InvalidRoutePattern:
            log.addErrorFmt<Pinned<Source> | null>(source, LOC_EMPTY, "Invalid dynamic route");
            break;
          case PatternParseError.MissingParamName:
            log.addErrorFmt<Pinned<Source> | null>(source, LOC_EMPTY, "Route is missing a parameter name, e.g. [param]");
            break;
          default:
            log.addErrorFmt<Pinned<Source> | null>(source, LOC_EMPTY, 'Route is missing a closing bracket "]"');
            break;
        }
        return null;
      }
      offset = pattern.len;
      const tag = valueTag(pattern.value);
      if (tag > kind) kind = tag;
      paramCount = (paramCount + bitOf(tag > 0 + 0)) & 0xffff;
    }
    return new ValidationResult(paramCount, kind);
  }

  static init(input: Bytes, offset_: u16): Pattern {
    return Pattern.initMaybeHash(input, offset_, true);
  }

  isEnd(input: Bytes): boolean {
    return this.len >= input.length - 1;
  }

  static initUnhashed(input: Bytes, offset_: u16): Pattern {
    return Pattern.initMaybeHash(input, offset_, false);
  }

  static initMaybeHash<DO_HASH extends Exact<boolean>>(input: Bytes, offset_: u16, doHash: DO_HASH): Pattern {
    const initHashedString = doHash ? hashedStringInit : hashedStringInitNoHash;
    let offset: u16 = offset_;
    while (input.length > offset && input[offset] === ch("/")) offset = (offset + 1) & 0xffff;
    if (input.length === 0 || input.length <= offset) {
      return new Pattern({ kind: ValueKind.Static, value: HASHED_STRING_EMPTY }, Math.min(input.length, offset));
    }
    let i: u16 = offset;
    const end = input.length - 1;
    if (offset === end) return new Pattern({ kind: ValueKind.Static, value: HASHED_STRING_EMPTY }, offset);
    while (i <= end) {
      const c = input[i];
      if (c === ch("/")) {
        const len = Math.min((i + 1) & 0xffff, end);
        const value: PatternValue = { kind: ValueKind.Static, value: initHashedString(input.subarray(offset, i)) };
        return new Pattern(value, len);
      }
      if (c === ch("[")) {
        if (i > offset) {
          const value: PatternValue = { kind: ValueKind.Static, value: initHashedString(input.subarray(offset, i)) };
          return new Pattern(value, i);
        }
        let tag = Tag.Dynamic;
        let param: TinyPtr = 0;
        i = (i + 1) & 0xffff;
        param = tinyPtrSetOffset(param, i);
        if (i >= end) throw new ThrownPatternParseError(PatternParseError.InvalidRoutePattern);
        switch (input[i]) {
          case ch("/"):
          case ch("]"):
            throw new ThrownPatternParseError(PatternParseError.MissingParamName);
          case ch("["): {
            tag = Tag.OptionalCatchAll;
            if (end < ((i + 4) & 0xffff)) throw new ThrownPatternParseError(PatternParseError.InvalidOptionalCatchAllRoute);
            i = (i + 1) & 0xffff;
            if (!startsWithText(input.subarray(i), "..."))
              throw new ThrownPatternParseError(PatternParseError.InvalidOptionalCatchAllRoute);
            i = (i + 3) & 0xffff;
            const ref = new Ref<u32>(param);
            ref.value = tinyPtrSetOffset(ref.value, i);
            param = ref.value;
            break;
          }
          case ch("."): {
            tag = Tag.CatchAll;
            i = (i + 1) & 0xffff;
            if (end < ((i + 2) & 0xffff)) throw new ThrownPatternParseError(PatternParseError.InvalidCatchAllRoute);
            if (!startsWithText(input.subarray(i), "..")) throw new ThrownPatternParseError(PatternParseError.InvalidCatchAllRoute);
            i = (i + 2) & 0xffff;
            const ref = new Ref<u32>(param);
            ref.value = tinyPtrSetOffset(ref.value, i);
            param = ref.value;
            break;
          }
        }
        i = (i + 1) & 0xffff;
        while (i <= end && input[i] !== ch("]")) {
          if (input[i] === ch("/")) throw new ThrownPatternParseError(PatternParseError.InvalidRoutePattern);
          i = (i + 1) & 0xffff;
        }
        if (i > end) throw new ThrownPatternParseError(PatternParseError.PatternMissingClosingBracket);
        const ref = new Ref<u32>(param);
        ref.value = tinyPtrSetLen(ref.value, (i - (param & 0xffff)) & 0xffff);
        param = ref.value;
        i = (i + 1) & 0xffff;
        if (tag === Tag.OptionalCatchAll) {
          if (i > end || input[i] !== ch("]")) throw new ThrownPatternParseError(PatternParseError.PatternMissingClosingBracket);
          i = (i + 1) & 0xffff;
        }
        if (tag > 1 + 0 && i <= end) throw new ThrownPatternParseError(PatternParseError.CatchAllMustBeAtTheEnd);
        const len = Math.min((i + 1) & 0xffff, end);
        const tag2 = tag as Tag;
        let value: PatternValue;
        switch (tag2) {
          case Tag.Dynamic:
            value = { kind: ValueKind.Dynamic, value: param };
            break;
          case Tag.CatchAll:
            value = { kind: ValueKind.CatchAll, value: param };
            break;
          case Tag.OptionalCatchAll:
            value = { kind: ValueKind.OptionalCatchAll, value: param };
            break;
          default:
            unreachable();
        }
        return new Pattern(value, len);
      }
      i = (i + 1) & 0xffff;
    }
    return new Pattern({ kind: ValueKind.Static, value: hashedStringInit(input.subarray(offset, i)) }, i);
  }
}

class ValidationResult implements Value {
  constructor(
    readonly paramCount: u16,
    readonly kind: Tag,
  ) {}

  static default(): ValidationResult {
    return new ValidationResult(0, Tag.Static);
  }
}

const enum PatternParseError {
  CatchAllMustBeAtTheEnd,
  InvalidCatchAllRoute,
  InvalidOptionalCatchAllRoute,
  InvalidRoutePattern,
  MissingParamName,
  PatternMissingClosingBracket,
}

const enum Tag {
  Static,
  Dynamic,
  CatchAll,
  OptionalCatchAll,
}

/** Data → discriminant projection. */
function valueTag(self: PatternValue): Tag {
  "use inline";
  switch (self.kind) {
    case ValueKind.Static:
      return Tag.Static;
    case ValueKind.Dynamic:
      return Tag.Dynamic;
    case ValueKind.CatchAll:
      return Tag.CatchAll;
    case ValueKind.OptionalCatchAll:
      return Tag.OptionalCatchAll;
  }
}

const enum ValueKind {
  Static,
  Dynamic,
  CatchAll,
  OptionalCatchAll,
}
type PatternValue =
  | { readonly kind: ValueKind.Static; readonly value: HashedString }
  | { readonly kind: ValueKind.Dynamic; readonly value: TinyPtr }
  | { readonly kind: ValueKind.CatchAll; readonly value: TinyPtr }
  | { readonly kind: ValueKind.OptionalCatchAll; readonly value: TinyPtr };

class ThrownPatternParseError {
  constructor(readonly error: PatternParseError) {}
}
