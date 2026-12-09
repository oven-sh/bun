"use on demand";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, isSame, kept, startsWithText } from "../../../../rust/bytes.ts";
import { Ref, caught, unreachable } from "../../../../rust/core.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { Ptr, aim, aimed, givenUp } from "../../../../rust/pointers.ts";
import { Vec, pinned, roomy } from "../../../../rust/vec.ts";
import { ch, letters, subarray, u64 } from "dough";
import { GraphsAsInsertionHandler, RouteScanAsInsertionHandler, styleParse } from "../../../ahead.ts";
import { boundedArrayAlignedDefault } from "../../../bun-core/bounded-array.ts";
import { genericIndexEq, genericIndexGet, genericIndexInit } from "../../../bun-core/util.ts";
import { ArrayHashMap, StringArrayHashMap } from "../../../collections/array-hash-map.ts";
import { HashMap } from "../../../collections/zig-hash-map.ts";
import { stringIntoJs } from "../../../jsc/bun-string-jsc.ts";
import { jsValueCreateEmptyObject, jsValuePutBunStringOneOrArray } from "../../../jsc/jsvalue.ts";
import type { Optional } from "../../../jsc/strong.ts";
import type { BoundedArrayAligned } from "../../../model/core/bounded-array.ts";
import { cloneUtf8 } from "../../../model/core/string.ts";
import { JSVALUE_NULL, type JSValue } from "../../../model/jsc/js-value.ts";
import { basename, extension, stem, withoutTrailingSep } from "../../../paths/index.ts";
import { GenericPath } from "../../../paths/path.ts";
import type { DirInfo } from "../../../resolver/dir-info.ts";
import { type Entry, EntryKind } from "../../../resolver/fs.ts";
import { FileSystem } from "../../../resolver/index.ts";
import type { Resolver } from "../../../resolver/resolver.ts";
import type { Graphs } from "../dev-server/incremental-graph.ts";
import type { RouteScan } from "../production/entry-points.ts";
import {
  EffectiveUrlContext,
  EncodedPattern,
  ParsedPatternKind,
  type Part,
  PartKind,
  STORED_PART_ROOT,
  StoredPart,
  partEql,
  staticRoutePath,
} from "./pattern.ts";
import type { Style } from "./style.ts";
import { TinyLog } from "./tiny-log.ts";
import { ThrownRuntimeErrorError } from "../../error.ts";
import { mutexGuardDrop } from "../../../threading/mutex.ts";
import { hash } from "../../../wyhash/index.ts";

export abstract class InsertionHandler {
  abstract getFileIdForRouter(a: Bytes, b: u32, c: FileKind): u32;
  abstract onRouterSyntaxError(a: Bytes, b: Pinned<TinyLog>): void;
  abstract onRouterCollisionError(a: Bytes, b: u32, c: FileKind): void;
}

export class ToBundleOfRouterRoute extends Ptr<u32 | null> {
  constructor(private readonly it: Pinned<RouterRoute>) {
    super();
  }

  get(): u32 | null {
    return this.it.bundle;
  }

  set(x: u32 | null): void {
    this.it.bundle = x;
  }
}

class ToFileLayoutOfRouterRoute extends Ptr<u32 | null> {
  constructor(private readonly it: Pinned<RouterRoute>) {
    super();
  }

  get(): u32 | null {
    return this.it.fileLayout;
  }

  set(x: u32 | null): void {
    this.it.fileLayout = x;
  }
}

class ToFilePageOfRouterRoute extends Ptr<u32 | null> {
  constructor(private readonly it: Pinned<RouterRoute>) {
    super();
  }

  get(): u32 | null {
    return this.it.filePage;
  }

  set(x: u32 | null): void {
    this.it.filePage = x;
  }
}

export class FrameworkRouter implements Value {
  constructor(
    /** Absolute project root. Only used to shorten file paths in errors. A `Type.absRoot` can be outside it. */
    public root: Bytes,
    public types: Lasting<Pinned<Type>[]>,
    readonly routes: Inline<Pinned<Vec<Pinned<RouterRoute>>>>,
    /**
     * Keys are full URL, with leading /, no trailing /
     * Value is Route Index
     */
    readonly staticRoutes: Inline<Pinned<StringArrayHashMap<u32>>>,
    /**
     * A flat list of all dynamic patterns.
     *
     * Used to detect routes that have the same effective URL. Examples:
     * - `/hello/[foo]/bar` and `/hello/[baz]/bar`
     * - `/(one)/abc/def` and `/(two)/abc/def`
     *
     * Note that file that match to the same exact route are already caught as
     * errors since the Route cannot store a list of files. Examples:
     * - `/about/index.tsx` and `/about.tsx` with style `.nextjs-pages`
     * Key in this map is EncodedPattern.
     *
     * Root files are not caught using this technique, since every route tree has a
     * root. This check is special cased.
     */
    readonly dynamicRoutes: Inline<Pinned<ArrayHashMap<Pinned<EncodedPattern>, u32, EffectiveUrlContext>>>,
    /** Backing storage for `Route.part`. */
    readonly partPayloads: Inline<Pinned<Buf>>,
  ) {}

  moved(): FrameworkRouter {
    return new FrameworkRouter(
      this.root,
      this.types,
      this.routes.moved(),
      this.staticRoutes.moved(),
      this.dynamicRoutes.moved(),
      this.partPayloads.moved(),
    );
  }

  become(this: Pinned<FrameworkRouter>, other: FrameworkRouter): void {
    this.root = other.root;
    this.types = other.types;
    this.routes.become(other.routes);
    this.staticRoutes.become(other.staticRoutes);
    this.dynamicRoutes.become(other.dynamicRoutes);
    this.partPayloads.become(other.partPayloads);
  }

  static initEmpty(root: Bytes, types: Lasting<Pinned<Type>[]>): Pinned<FrameworkRouter> {
    const routes = pinned(roomy<Pinned<RouterRoute>>(types.length));
    // errdefer: Vec drops on error path automatically
    for (let typeIndex = 0; typeIndex < types.length; typeIndex++) {
      const ty = types[typeIndex];
      ty.absRoot = kept(withoutTrailingSep(ty.absRoot));
      // file_not_found: None,
      routes.push(
        new RouterRoute(
          STORED_PART_ROOT,
          genericIndexInit(typeIndex),
          /* parent */ null,
          /* firstChild */ null,
          /* nextSibling */ null,
          /* filePage */ null,
          /* fileLayout */ null,
          /* bundle */ null,
        ),
      );
    }
    const root2 = kept(withoutTrailingSep(root));
    return new FrameworkRouter(
      root2,
      types,
      routes.moved(),
      /* staticRoutes */ StringArrayHashMap.default2(),
      /* dynamicRoutes */ ArrayHashMap.default2<Pinned<EncodedPattern>, u32, EffectiveUrlContext, typeof EffectiveUrlContext>(
        EffectiveUrlContext,
      ),
      /* partPayloads */ new Buf(),
    );
  }

  scanAll(this: Pinned<FrameworkRouter>, r: Resolver, ctx: InsertionHandler): void {
    "use inline";
    const end = this.types.length;
    for (let i = 0; i < end; i++) this.scan(genericIndexInit(i), r, ctx);
  }

  /**
   * Insert a new file, potentially creating a Route for that file.
   *
   * This function is designed so that any insertion order will create an
   * equivalent routing tree, but it does not guarantee that route indices
   * would match up if a different insertion order was picked.
   */
  insert(
    this: Pinned<FrameworkRouter>,
    ty: u8,
    parts: Lasting<Part[]>,
    staticLen: usize | null,
    fileKind: FileKind,
    filePath: Bytes,
    ctx: InsertionHandler,
    outCollidingFileId: Ref<u32>,
  ): void {
    // The root route is the index of the type
    const rootRoute = Type.rootRouteIndex(ty);
    // Group parts get route nodes only in dynamic patterns.
    let left = parts;
    let newRouteIndex: u32;
    block: {
      let found: Part | null = null;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        const part = left2[0];
        if (!(staticLen === null || part.kind !== PartKind.Group)) continue;
        found = part;
        break;
      }
      if (found === null) {
        newRouteIndex = rootRoute;
        break block;
      }
      let currentPart: Part = found;
      let routeIndex: u32 = rootRoute;
      outer: for (;;) {
        let next: u32 | null = this.routePtr(routeIndex).firstChild;
        for (;;) {
          const current = next;
          if (current === null) break;
          if (partEql(currentPart, this.partOf(this.routePtr(current)))) {
            let part: Part | null = null;
            for (;;) {
              const left2 = left;
              if (left2.length === 0) break;
              left = subarray(left2, 1);
              const part2 = left2[0];
              if (!(staticLen === null || part2.kind !== PartKind.Group)) continue;
              part = part2;
              break;
            }
            if (part === null) {
              // found it!
              newRouteIndex = current;
              break block;
            }
            currentPart = part;
            routeIndex = current;
            continue outer;
          }
          const s = this.routePtr(next!).nextSibling;
          if (s !== null) next = s;
          else break;
        }
        // Must add to this child
        let newRouteIndex2: u32 = this.newRoute(
          new RouterRoute(
            StoredPart.append(currentPart, this.partPayloads),
            /* type */ ty,
            /* parent */ routeIndex,
            /* firstChild */ null,
            /* nextSibling */ null,
            /* filePage */ null,
            /* fileLayout */ null,
            /* bundle */ null,
          ),
        );
        if (next !== null) this.routePtrMut(next).nextSibling = newRouteIndex2;
        else this.routePtrMut(routeIndex).firstChild = newRouteIndex2;
        // Build each part out as another node in the routing graph. This makes
        // inserting routes simpler to implement, but could technically be avoided.
        for (;;) {
          const left2 = left;
          if (left2.length === 0) break;
          left = subarray(left2, 1);
          const part = left2[0];
          if (!(staticLen === null || part.kind !== PartKind.Group)) continue;
          const newerRouteIndex = this.newRoute(
            new RouterRoute(
              StoredPart.append(part, this.partPayloads),
              /* type */ ty,
              /* parent */ newRouteIndex2,
              /* firstChild */ null,
              /* nextSibling */ null,
              /* filePage */ null,
              /* fileLayout */ null,
              /* bundle */ null,
            ),
          );
          this.routePtrMut(newRouteIndex2).firstChild = newerRouteIndex;
          newRouteIndex2 = newerRouteIndex;
        }
        newRouteIndex = newRouteIndex2;
        break block;
      }
    }
    const fileId = ctx.getFileIdForRouter(filePath, newRouteIndex, fileKind);
    const newRoute = this.routePtrMut(newRouteIndex);
    const to = fileKind === FileKind.Page ? new ToFilePageOfRouterRoute(newRoute) : new ToFileLayoutOfRouterRoute(newRoute);
    const existing = aimed<u32 | null>(to);
    if (existing !== null) {
      // exact match already exists. Hot-reloading code hits this
      if (genericIndexEq(existing, fileId)) return;
      outCollidingFileId.value = existing;
      throw new ThrownInsertError(InsertError.RouteCollision);
    }
    const to2 = fileKind === FileKind.Page ? new ToFilePageOfRouterRoute(newRoute) : new ToFileLayoutOfRouterRoute(newRoute);
    aim<u32 | null>(to2, fileId);
    if (fileKind === FileKind.Page) {
      // Another page with a different file path but the same URL pattern: `(a)/about.tsx`
      // and `(b)/about.tsx`, or `[a].tsx` and `[b].tsx`.
      let aliased: u32 | null;
      if (staticLen !== null) {
        // The inner map takes ownership of the key instead of copying it.
        const gop = pinned(this.staticRoutes.inner.getOrPutBytes(staticRoutePath(parts, staticLen)));
        if (gop.foundExisting) {
          aliased = aimed<u32>(gop.valuePtr);
        } else {
          aim<u32>(gop.valuePtr, newRouteIndex);
          aliased = null;
        }
      } else {
        const pattern = EncodedPattern.initFromParts(parts);
        const gop = pinned(this.dynamicRoutes.getOrPutEncodedPattern(pattern));
        if (gop.foundExisting) {
          aliased = aimed<u32>(gop.valuePtr);
        } else {
          aim<u32>(gop.valuePtr, newRouteIndex);
          aliased = null;
        }
      }
      if (aliased !== null) {
        this.routePtrMut(newRouteIndex).filePage = null;
        const existing = this.routePtr(aliased).filePage;
        if (existing !== null) outCollidingFileId.value = existing;
        throw new ThrownInsertError(InsertError.RouteCollision);
      }
    }
  }

  /**
   * Fast enough for development to be seamless, but avoids building a
   * complicated data structure that production uses to efficiently map
   * urls to routes instead of this tree-traversal algorithm.
   */
  matchSlow(this: Pinned<FrameworkRouter>, path: Bytes, params: Pinned<MatchedParams>): u32 | null {
    params.params.become(boundedArrayAlignedDefault<MatchedParamEntry, 64>(64));
    // Every route pattern starts with '/', but a request target or a path from JS might not.
    if (!(path.length > 0 && path[0] === ch("/"))) return null;
    const staticRoute = this.staticRoutes.get(path);
    if (staticRoute !== null) return staticRoute;
    const all = this.dynamicRoutes.getKeys();
    for (let i = 0; i < all.length; i++) {
      const pattern = all[i];
      if (pattern.matches(path, params)) return this.dynamicRoutes.getValues<u32, Vec<u32>, u32>()[i];
    }
    return null;
  }

  routePtr(this: Pinned<FrameworkRouter>, i: u32): Pinned<RouterRoute> {
    return this.routes.room[genericIndexGet<u32>(i)];
  }

  partOf(this: Pinned<FrameworkRouter>, route: Pinned<RouterRoute>): Part {
    return route.part.get(this.partPayloads.bytes());
  }

  routePtrMut(this: Pinned<FrameworkRouter>, i: u32): Pinned<RouterRoute> {
    return this.routes.room[genericIndexGet<u32>(i)];
  }

  typePtr(this: Pinned<FrameworkRouter>, i: u8): Pinned<Type> {
    return this.types[genericIndexGet<u8>(i)];
  }

  typePtrConst(this: Pinned<FrameworkRouter>, i: u8): Pinned<Type> {
    return this.types[genericIndexGet<u8>(i)];
  }

  newRoute(this: Pinned<FrameworkRouter>, routeData: Pinned<RouterRoute>): u32 {
    "use inline";
    const i = this.routes.length;
    this.routes.push(routeData);
    return genericIndexInit<u32>(i);
  }

  scan(this: Pinned<FrameworkRouter>, ty: u8, r: Resolver, ctx: InsertionHandler): void {
    const absRoot = kept(this.types[genericIndexGet<u8>(ty)].absRoot);
    const rootInfo = r.readDirInfoIgnoreError(absRoot);
    if (rootInfo === null) return;
    this.scanInner(ty, r, rootInfo.get<Pinned<DirInfo>>(), ctx);
  }

  scanInner(this: Pinned<FrameworkRouter>, tIndex: u8, r: Resolver, dirInfo: Pinned<DirInfo>, ctx: InsertionHandler): void {
    const fsRef = FileSystem.get();
    // Note: `entries.data` is backed by `std::collections::HashMap`,
    // whose iteration order is unspecified. The route-tree child order
    // is this iteration order (see `insert`), and
    // `test/bake/framework-router.test.ts` snapshots it. Rebuild into a
    // `zig_hash_map` (fixed wyhash/seed/probe) so the walk order is
    // deterministic. Absent hash collisions (the common case for small
    // dirs) the bucket order is fully determined by the hash, so
    // re-insertion order is irrelevant.
    const zigOrder = pinned(
      HashMap.default2<Bytes, Pinned<Entry>, ZigStringHashContext, typeof OfZigStringHashContext>(OfZigStringHashContext),
    );
    // Copy under `entriesMutex`: other threads rewrite the cached
    // `DirEntry` map in place under that lock. Dropped before the
    // walk so the `readDirInfoIgnoreError` recursion can re-lock.
    const entriesLock = fsRef.fs.entriesMutex.lockGuard();
    try {
      const entries = dirInfo.getEntriesConst();
      if (entries !== null) {
        const iterator = pinned(entries.filled().data.inner.iter());
        for (let next = iterator.next(); next !== null; next = iterator.next()) {
          const [k, v] = next;
          zigOrder.put(kept(k), v);
        }
      }
    } finally {
      mutexGuardDrop(entriesLock);
    }
    const iterator = pinned(zigOrder.values());
    outer: for (let file: Pinned<Entry> | null = iterator.next(); file !== null; file = iterator.next()) {
      const base = file.base();
      switch (file.kind(fsRef.fs, false)) {
        case EntryKind.Dir: {
          const t = this.types[genericIndexGet<u8>(tIndex)];
          if (t.ignoreUnderscores && startsWithText(base, "_")) continue;
          for (const bannedDir of t.ignoreDirs) if (isSame(base, bannedDir)) continue outer;
          const path = file.buildAbsPath();
          const childInfo = path !== null ? r.readDirInfoIgnoreError(path.asSlice()) : null;
          if (childInfo !== null) this.scanInner(tIndex, r, childInfo.get<Pinned<DirInfo>>(), ctx);
          break;
        }
        case EntryKind.File: {
          const ext = extension(base);
          const t = this.types[genericIndexGet<u8>(tIndex)];
          if (t.extensions.length !== 0) {
            let found: boolean = false;
            for (const allowedExt of t.extensions) {
              if (isSame(ext, allowedExt)) {
                found = true;
                break;
              }
            }
            if (!found) continue;
          }
          const t2 = this.types[genericIndexGet<u8>(tIndex)];
          const absPath = file.buildAbsPath();
          if (absPath === null) continue;
          const absPath2 = absPath.asSlice();
          // Parse the pattern from the path relative to this type's root, which can be outside `this.root`.
          const relPath = pinned(GenericPath.relative(t2.absRoot, absPath2).intoPortable());
          relPath.prepend(letters("/"));
          const relPath2 = relPath.asSlice();
          const self = pinned(GenericPath.relative(this.root, absPath2).intoPortable());
          const fullRelPath = self.asSlice();
          const log = TinyLog.empty();
          // Not `reset`, which pays `mi_heap_destroy + mi_heap_new` per file.
          const parseResult = caught(() => styleParse(t2.style, relPath2, ext, log, t2.allowLayouts), ThrownRuntimeErrorError);
          if (parseResult instanceof ThrownRuntimeErrorError) {
            // `cursorAt` is an index into `relPath`. It only maps to
            // `fullRelPath` inside their common suffix.
            const count = Math.min(relPath2.length, fullRelPath.length);
            let count2 = 0;
            for (let i = 0; i < count; i++) {
              const a = relPath2[relPath2.length - 1 - i];
              const b = fullRelPath[fullRelPath.length - 1 - i];
              if (a !== b) break;
              count2++;
            }
            const fromEnd = Math.max(relPath2.length - log.cursorAt, 0);
            let label: Bytes;
            if (fromEnd <= count2) {
              log.cursorAt = fullRelPath.length - fromEnd;
              label = fullRelPath;
            } else {
              label = relPath2;
            }
            ctx.onRouterSyntaxError(label, log);
            continue;
          }
          if (parseResult === null) continue;
          if (parseResult === null) unreachable();
          if (parseResult.kind === ParsedPatternKind.Page && t2.ignoreUnderscores && startsWithText(base, "_")) continue;
          let staticTotalLen: usize = 0;
          let paramCount: usize = 0;
          for (const part of parseResult.parts) {
            switch (part.kind) {
              case PartKind.Text: {
                const data = part.value;
                staticTotalLen += 1 + data.length;
                break;
              }
              case PartKind.Param:
              case PartKind.CatchAll:
              case PartKind.CatchAllOptional:
                paramCount++;
                break;
              case PartKind.Group:
                break;
            }
          }
          if (paramCount > 64) {
            log.write("Pattern cannot have more than 64 param");
            log.cursorAt = 0;
            log.cursorLen = fullRelPath.length;
            ctx.onRouterSyntaxError(fullRelPath, log);
            continue;
          }
          let outCollidingFileId: u32 = genericIndexInit(0);
          const kind = parseResult.kind;
          let fileKind: FileKind;
          switch (kind) {
            case ParsedPatternKind.Page:
              fileKind = FileKind.Page;
              break;
            case ParsedPatternKind.Layout:
              fileKind = FileKind.Layout;
              break;
            default: {
              const fileName = basename(fullRelPath);
              log.fail(
                `Bun Bake currently does not support "${asUtf8(stem(fullRelPath))}" files`,
                fullRelPath.length - fileName.length,
                fileName.length,
              );
              ctx.onRouterSyntaxError(fullRelPath, log);
              continue;
            }
          }
          let result: true | ThrownInsertError;
          try {
            const ref = new Ref<u32>(outCollidingFileId);
            try {
              this.insert(tIndex, parseResult.parts, paramCount === 0 ? staticTotalLen : null, fileKind, absPath2, ctx, ref);
            } finally {
              outCollidingFileId = ref.value;
            }
            result = true;
          } catch (e) {
            if (!(e instanceof ThrownInsertError)) throw e;
            result = e;
          }
          if (!!(result instanceof ThrownInsertError)) {
            if (result instanceof ThrownInsertError && result.error === InsertError.OutOfMemory) givenUp();
            ctx.onRouterCollisionError(fullRelPath, outCollidingFileId, fileKind);
          }
          break;
        }
        default:
          break;
      }
    }
  }
}

/** A logical route, for which layouts are looked up on after resolving a route. */
export class RouterRoute implements Value {
  constructor(
    readonly part: StoredPart,
    public type: u8,
    readonly parent: u32 | null,
    public firstChild: u32 | null,
    public nextSibling: u32 | null,
    public filePage: u32 | null,
    public fileLayout: u32 | null,
    /** Only used by DevServer, if this route is 1. navigatable & 2. has been requested at least once */
    public bundle: u32 | null,
  ) {}
}

export const enum FileKind {
  Page,
  Layout,
}

/** The noun in "Multiple {} matching the same route pattern is ambiguous". */
export function fileKindCollisionNoun(self: FileKind): string {
  "use inline";
  if (self === FileKind.Page) return "pages";
  return "layout";
}

/** Native code for `FrameworkFileSystemRouterType` */
export class Type implements Value {
  constructor(
    public absRoot: Bytes,
    readonly ignoreUnderscores: boolean,
    readonly ignoreDirs: Lasting<Bytes[]>,
    readonly extensions: Lasting<Bytes[]>,
    readonly style: Style,
    readonly allowLayouts: boolean,
    /** `FrameworkRouter` itself does not use this value. See `FileSystemRouterType.clientPages`. */
    readonly clientPages: boolean,
    /** `FrameworkRouter` itself does not use this value. */
    readonly clientFile: u32 | null,
    /** `FrameworkRouter` itself does not use this value. */
    readonly serverFile: u32,
    /** `FrameworkRouter` itself does not use this value. */
    readonly serverFileString: Inline<Pinned<Optional>>,
  ) {}

  static rootRouteIndex(typeIndex: u8): u32 {
    return genericIndexInit<u32>(genericIndexGet<u8>(typeIndex));
  }
}

const enum InsertError {
  RouteCollision,
  OutOfMemory,
}

/** An enforced upper bound of 64 unique patterns allows routing to use no heap allocation */
export class MatchedParams implements Value {
  constructor(readonly params: Inline<Pinned<BoundedArrayAligned<MatchedParamEntry, 64>>>) {}

  static default(): Pinned<MatchedParams> {
    "use inline";
    return new MatchedParams(boundedArrayAlignedDefault<MatchedParamEntry, 64>(64).moved());
  }

  /**
   * Convert the matched params to a JavaScript object
   * Returns null if there are no params
   */
  toJs(this: Pinned<MatchedParams>): JSValue {
    const paramsArray = this.params.constSlice();
    if (paramsArray.length === 0) return JSVALUE_NULL;
    // Create a JavaScript object with params
    const obj = jsValueCreateEmptyObject(paramsArray.length);
    for (const param of paramsArray) {
      const keyStr = cloneUtf8(param.key);
      const valueStr = cloneUtf8(param.value);
      jsValuePutBunStringOneOrArray(obj, keyStr, stringIntoJs(valueStr));
    }
    return obj;
  }
}

export class MatchedParamEntry implements Value {
  constructor(
    readonly key: Bytes,
    readonly value: Bytes,
  ) {}
}

export const MATCHED_PARAMS_MAX_COUNT: usize = 64;

/**
 * Hash context (wyhash final4, seed 0) for the `zig_hash_map` rebuild below.
 *
 * `scanInner` walks `DirEntry.data` to discover routes; the resulting child
 * order is the map's iteration order, and the linear-probe bucket walk is
 * what `test/bake/framework-router.test.ts` snapshots. `EntryMap` is a
 * `std::collections::HashMap`, which has a different layout, so we rebuild
 * into a `zig_hash_map` keyed/hashed deterministically before iterating.
 */
class ZigStringHashContext implements Value {
  static ctxHash(key: Bytes): u64 {
    "use inline";
    // `hash` is the wyhash final4 variant with seed 0.
    // (Don't route through `autoHash`/`OneShotHasher`
    // here: Rust's `<[u8] as Hash>` mixes in a length prefix, which would
    // shift the bucket layout the snapshot below depends on.)
    return hash(key);
  }

  static ctxEql(a: Bytes, b: Bytes): boolean {
    return isSame(a, b);
  }
}

/** Thin shim over the trait-object form (`&mut dyn InsertionHandler`). */
export function insertionContextWrap(ctx: Pinned<Graphs>): InsertionHandler {
  return new GraphsAsInsertionHandler(ctx);
}

/** Thin shim over the trait-object form (`&mut dyn InsertionHandler`). */
export function insertionContextWrap_RouteScan(ctx: Pinned<RouteScan>): InsertionHandler {
  return new RouteScanAsInsertionHandler(ctx);
}

class ThrownInsertError {
  constructor(readonly error: InsertError) {}
}

class OfZigStringHashContext {
  static ctxHash(key: Bytes): u64 {
    "use inline";
    return ZigStringHashContext.ctxHash(key);
  }

  static ctxEql(a: Bytes, b: Bytes): boolean {
    "use inline";
    return ZigStringHashContext.ctxEql(a, b);
  }
}
