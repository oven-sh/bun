"use on demand";
import { Buf, bytesOf32, bytesOf64 } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, kept } from "../../../../rust/bytes.ts";
import { Ref, failureOf, holdsFor, unreachable } from "../../../../rust/core.ts";
import { formatted } from "../../../../rust/formatting.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { divCeil } from "../../../../rust/integers.ts";
import { aim, aimed } from "../../../../rust/pointers.ts";
import { Vec, pinned, roomy } from "../../../../rust/vec.ts";
import { ch, int, letters, u64 } from "dough";
import { type Index, indexIsRuntime, indexIsValid } from "../../../ast/base.ts";
import { FLAGS_IS_UNUSED, type Flags } from "../../../ast/import-record.ts";
import type { Log } from "../../../ast/index.ts";
import { Loader, loaderIsCss, loaderIsJavascriptLike } from "../../../ast/loader.ts";
import { Target } from "../../../ast/target.ts";
import { handleOom_UnitBundlerErrorError, package_json_version_with_canary } from "../../../bun-core/global.ts";
import { Destination, errGeneric, printTintedTo } from "../../../bun-core/output.ts";
import { immutableCountChar } from "../../../bun-core/string/immutable.ts";
import { genericIndexDefault, genericIndexEq, genericIndexGet, genericIndexInit, zStrFromSliceWithNul } from "../../../bun-core/util.ts";
import { type BundleV2, Graph, Side } from "../../../bundler/bundle-v2.ts";
import { ThrownBundlerErrorError } from "../../../bundler/error.ts";
import {
  ArrayHashMap,
  AutoContext,
  StringArrayHashMap,
  autoContextEql_U32,
  autoContextEql_OwnerPacked,
  autoContextHash_U32,
  autoContextHash_OwnerPacked,
} from "../../../collections/array-hash-map.ts";
import { DynamicBitSet } from "../../../collections/bit-set.ts";
import { atomEq, u32Hash } from "../../../common/answers.ts";
import { ThrownJsPrinterErrorError } from "../../../js-printer/error.ts";
import { writeJsonString } from "../../../js-printer/index.ts";
import { hexBytesFmt } from "../../../model/core/fmt.ts";
import { type ControlFlow, ControlFlowKind } from "../../../model/core/ops/control-flow.ts";
import { errorWriter, flush } from "../../../model/core/output.ts";
import { dirname as pathsDirname } from "../../../paths/index.ts";
import { GenericPath } from "../../../paths/path.ts";
import type { Assets } from "./assets.ts";
import { type EntryPointList, type RouteIndexAndRecurseFlag, newRouteIndexAndRecurseFlag } from "./bundle.ts";
import { removeDependenciesForFile } from "./directory-watch-store.ts";
import { type HotUpdateContext, cachedFileIndexFrom, cachedFileIndexUnwrap } from "./finalize.ts";
import {
  CLIENT_PREFIX,
  ChunkKind,
  FileKind as BakeDevServerFileKind,
  GraphTraceState,
  type IncrementalResult,
  TraceImportGoal,
} from "./index.ts";
import {
  PackedMap,
  type PackedMapShared,
  SharedKind,
  sharedClone,
  sharedDefault,
  sharedGet,
  sharedMemoryCost,
  sharedTake,
} from "./packed-map.ts";
import type { DevServer } from "./render.ts";
import { type ClientPageFiles, fromOpaqueFileId, routerGlueRelativePath, toOpaqueFileId } from "./router-glue.ts";
import { OwnerKind, type OwnerPacked, SerializedFailure, newOwnerPacked } from "./serialized-failure.ts";
import { Entry, type Key } from "./source-map-store.ts";
import { HmrRuntime, getHmrRuntime } from "../hmr-runtime.ts";
import { FileKind as BakeRouterFileKind, fileKindCollisionNoun } from "../router/index.ts";
import type { TinyLog } from "../router/tiny-log.ts";
import { ThrownRuntimeErrorError, errorFromJsPrinterErrorError } from "../../error.ts";
import type { Chunk } from "../../../sourcemap/chunk.ts";

/** Return shape for `IncrementalGraph.insertEmpty`. */
class InsertEmptyResult<SIDE extends Side> implements Value {
  constructor(
    readonly index: u32,
    /**
     * Borrow of the interned key in `bundledFiles`. The key `Box<[u8]>` lives
     * until `disconnectAndDeleteClientFile` frees it, and
     * `removeDependenciesForFile` is called first — so every holder
     * outlives no read past that point (`RawSlice` invariant). Callers compare
     * it by pointer identity.
     */
    readonly key: Bytes,
  ) {}
}

/**
 * One edge in the import graph. `File` objects act as nodes in a directional
 * many-to-many graph, where edges represent the imports between modules. A
 * `dependency` is a file that must be notified when `imported` changes. This
 * is implemented using an array of `Edge` objects that act as linked-list
 * nodes; each file stores the first import and dependency (`EdgeLists`).
 */
export class Edge<SIDE extends Side> implements Value {
  constructor(
    /** The file with the import statement. */
    public dependency: u32,
    /** The file the import statement references. */
    readonly imported: u32,
    /** Next edge in the "imports" linked list for the `dependency` file. */
    public nextImport: u32 | null,
    /** Next edge in the "dependencies" linked list for the `imported` file. */
    public nextDependency: u32 | null,
    /**
     * Previous edge in the "dependencies" linked list for the `imported` file.
     * Enables O(1) removal from the middle of the list.
     */
    public prevDependency: u32 | null,
  ) {}

  copy(): Edge<SIDE> {
    return new Edge<SIDE>(this.dependency, this.imported, this.nextImport, this.nextDependency, this.prevDependency);
  }
}

/** Heads of one file's two edge linked lists. */
export class EdgeLists implements Value {
  constructor(
    /** Start of the "dependencies" linked list (files that import this file). */
    readonly firstDep: u32 | null,
    /** Start of the "imports" linked list (files this file imports). */
    readonly firstImport: u32 | null,
  ) {}

  withFirstImport(value: u32 | null): EdgeLists {
    "use inline";
    return new EdgeLists(this.firstDep, value);
  }

  withFirstDep(value: u32 | null): EdgeLists {
    "use inline";
    return new EdgeLists(value, this.firstImport);
  }

  static default(): EdgeLists {
    return new EdgeLists(null, null);
  }
}

function contentDefault(): Content {
  return { kind: ContentKind.Unknown };
}

export const enum ContentKind {
  Unknown,
  /**
   * When stale, the code is "", otherwise it contains at least one
   * non-whitespace character (empty chunks contain a function wrapper).
   */
  Js,
  /** A module whose loader isn't JavaScript-like. Only copied files are in `Graphs.assets`. */
  Asset,
  /**
   * First file in a CSS bundle (the one HTML/JS points into). Re-bundles
   * of any downstream `CssChild` re-queue the root.
   */
  CssRoot,
  CssChild,
}
export type Content =
  | { readonly kind: ContentKind.Unknown }
  | { readonly kind: ContentKind.Js; readonly value: Bytes }
  | { readonly kind: ContentKind.Asset; readonly value: Bytes }
  | { readonly kind: ContentKind.CssRoot; readonly value: u64 }
  | { readonly kind: ContentKind.CssChild };

function contentJsCode(self: Content): Bytes | null {
  "use inline";
  if (self.kind === ContentKind.Js || self.kind === ContentKind.Asset) return self.value;
  return null;
}

function contentKind(self: Content): BakeDevServerFileKind {
  "use inline";
  switch (self.kind) {
    case ContentKind.Unknown:
      return BakeDevServerFileKind.Unknown;
    case ContentKind.Js:
      return BakeDevServerFileKind.Js;
    case ContentKind.Asset:
      return BakeDevServerFileKind.Asset;
    case ContentKind.CssRoot:
    case ContentKind.CssChild:
      return BakeDevServerFileKind.Css;
  }
}

/**
 * Per-file metadata, folded across both sides; per-side fields are simply
 * unused on the other side (costs ~24 bytes/file on the server graph versus
 * a per-side layout).
 */
export class File implements Value {
  constructor(
    /** Server-side `kind`. For client side this mirrors `content.kind()`. */
    public kind: BakeDevServerFileKind,
    /** If the file has an error, the failure can be looked up in `Graphs.bundlingFailures`. */
    public failed: boolean,
    public isRsc: boolean,
    public isSsr: boolean,
    public isClientComponentBoundary: boolean,
    public isRoute: boolean,
    public isHmrRoot: boolean,
    public isSpecialFrameworkFile: boolean,
    public htmlRouteBundleIndex: u32 | null,
    public sourceMap: PackedMapShared,
    public content: Content,
  ) {}

  become(this: Pinned<File>, other: File): void {
    this.kind = other.kind;
    this.failed = other.failed;
    this.isRsc = other.isRsc;
    this.isSsr = other.isSsr;
    this.isClientComponentBoundary = other.isClientComponentBoundary;
    this.isRoute = other.isRoute;
    this.isHmrRoot = other.isHmrRoot;
    this.isSpecialFrameworkFile = other.isSpecialFrameworkFile;
    this.htmlRouteBundleIndex = other.htmlRouteBundleIndex;
    this.sourceMap = other.sourceMap;
    this.content = other.content;
  }

  static default(): Pinned<File> {
    return File.default2();
  }

  /**
   * True if a rebuild must enqueue this file for the SSR graph. Parsing a client component
   * boundary for the server already queues its SSR copy.
   */
  rebundlesForSsrGraph(this: Pinned<File>): boolean {
    return this.isSsr && !this.isClientComponentBoundary;
  }

  /** `ServerFile.stopsDependencyTrace` / `ClientFile.stopsDependencyTrace`. */
  stopsDependencyTrace(this: Pinned<File>, side: Side): boolean {
    "use inline";
    if (side === Side.Server) return this.isClientComponentBoundary;
    return false;
  }

  /** Frees what a client file holds; a css root stays one. Returns whether it was a css child. */
  freeContent(this: Pinned<File>): boolean {
    const ref = new Ref<PackedMapShared>(this.sourceMap);
    sharedTake(ref);
    this.sourceMap = ref.value;
    if (this.content.kind === ContentKind.CssRoot) {
      this.kind = BakeDevServerFileKind.Css;
      return false;
    }
    this.kind = BakeDevServerFileKind.Unknown;
    const old = this.content;
    this.content = contentDefault();
    if ((old as Content).kind === ContentKind.CssChild) return true;
    return false;
  }

  static default2(): Pinned<File> {
    "use inline";
    return new File(
      BakeDevServerFileKind.Unknown,
      /* failed */ false,
      /* isRsc */ false,
      /* isSsr */ false,
      /* isClientComponentBoundary */ false,
      /* isRoute */ false,
      /* isHmrRoot */ false,
      /* isSpecialFrameworkFile */ false,
      /* htmlRouteBundleIndex */ null,
      /* sourceMap */ sharedDefault(),
      { kind: ContentKind.Unknown },
    );
  }
}

/**
 * Pairs a server file with its source map for the chunk currently being
 * assembled.
 */
export class CurrentChunkSourceMapData implements Value {
  constructor(
    readonly fileIndex: u32,
    readonly sourceMap: PackedMapShared,
  ) {}
}

export const enum ProcessMode {
  Normal,
  Css,
}

export const enum TraceDependencyGoal {
  StopAtBoundary,
  NoStop,
}

const enum EdgeAttachmentMode {
  JsOrHtml,
  Css,
}

const enum EdgeAttachmentResult {
  Continue,
  Stop,
}

/** `Route` on the server must also be registered in `Graphs.routeLookup`. */
export const enum RouteKind {
  NotRoute,
  Route,
}

export const enum InsertFailureKeyKind {
  /** A file that may not be in the graph yet, plus the graph the failed task was queued for. */
  AbsPath,
  /** Raw file index into the `bundledFiles` of `SIDE`. The record keeps its graph flags. */
  Index,
}
export type InsertFailureKey =
  | { readonly kind: InsertFailureKeyKind.AbsPath; readonly first: Bytes; readonly second: Graph }
  | { readonly kind: InsertFailureKeyKind.Index; readonly value: u32 };

export class ReceiveChunkSourceMap implements Value {
  constructor(
    readonly chunk: Inline<Pinned<Chunk>>,
    public escapedSource: Bytes | null,
  ) {}
}

export const enum ReceiveChunkContentKind {
  Js,
  Css,
}
export type ReceiveChunkContent =
  | { readonly kind: ReceiveChunkContentKind.Js; readonly code: Bytes; readonly sourceMap: Pinned<ReceiveChunkSourceMap> | null }
  | { readonly kind: ReceiveChunkContentKind.Css; readonly value: u64 };

export class TakeJSBundleOptionsClient implements Value {
  constructor(
    readonly kind: ChunkKind,
    public scriptId: Key,
    /** `Graphs.root`. Only read for `ChunkKind.InitialResponse`. */
    readonly root: Bytes,
    /** `DevServer.configurationHashKey`. Only read for `ChunkKind.InitialResponse`. */
    readonly configurationHashKey: Bytes,
    readonly initialResponseEntryPoint: Bytes,
    readonly reactRefreshEntryPoint: Bytes,
    readonly consoleLog: boolean,
    /** The page and layouts of a route whose pages also run in the browser: `config.route`. */
    readonly routePageFiles: ClientPageFiles | null,
  ) {}
}

export class TakeJSBundleOptionsServer implements Value {
  constructor(readonly kind: ChunkKind) {}
}

class TempLookup implements Value {
  constructor(
    public edgeIndex: u32,
    public seen: boolean,
  ) {}

  become(this: Pinned<TempLookup>, other: TempLookup): void {
    this.edgeIndex = other.edgeIndex;
    this.seen = other.seen;
  }

  static default(): Pinned<TempLookup> {
    return TempLookup.default2();
  }

  static default2(): Pinned<TempLookup> {
    return new TempLookup(genericIndexDefault(), false);
  }
}

/**
 * Parameterized via `adt_const_params` on `bake::Side`; `File` itself is
 * still the folded union (see TODO above) until a trait dispatch picks the
 * per-side layout.
 */
export class IncrementalGraph<SIDE extends Exact<Side>> implements Value {
  constructor(
    /** Keys are absolute paths for the "file" namespace (owned). Index = `FileIndex`. */
    readonly bundledFiles: Inline<Pinned<StringArrayHashMap<Pinned<File>>>>,
    /** Parallel to `bundledFiles`; bit set = file is stale and must rebundle. */
    readonly staleFiles: Inline<Pinned<DynamicBitSet>>,
    /** Parallel to `bundledFiles`; the heads of each file's lists in `edges`. */
    readonly edgeLists: Inline<Pinned<Vec<EdgeLists>>>,
    /** Edge storage; indices into this are `EdgeIndex`. */
    readonly edges: Inline<Pinned<Vec<Pinned<Edge<SIDE>>>>>,
    /** Freed edge slots for reuse by `newEdge`. */
    readonly edgesFreeList: Inline<Pinned<Vec<u32>>>,
    /** Total byte length of the current JS chunk being assembled. */
    public currentChunkLen: usize,
    /**
     * Client side: file indices contributing to the current chunk (emit order).
     * Server side: unused (server stores code slices in `currentChunkCode`).
     */
    readonly currentChunkParts: Inline<Pinned<Vec<u32>>>,
    /**
     * Server side: owned code slices contributing to the current chunk.
     * Client side: unused.
     */
    readonly currentChunkCode: Inline<Pinned<Vec<Bytes>>>,
    /** Server side: `{file_index, source_map}` parallel to `currentChunkCode`. */
    readonly currentChunkSourceMaps: Inline<Pinned<Vec<CurrentChunkSourceMapData>>>,
    /** Client side: CSS asset content-hashes referenced by the current chunk. */
    readonly currentCssFiles: Inline<Pinned<Vec<u64>>>,
    readonly side: SIDE,
  ) {}

  moved(): IncrementalGraph<SIDE> {
    return new IncrementalGraph<SIDE>(
      this.bundledFiles.moved(),
      this.staleFiles.moved(),
      this.edgeLists.moved(),
      this.edges.moved(),
      this.edgesFreeList.moved(),
      this.currentChunkLen,
      this.currentChunkParts.moved(),
      this.currentChunkCode.moved(),
      this.currentChunkSourceMaps.moved(),
      this.currentCssFiles.moved(),
      this.side,
    );
  }

  become(this: Pinned<IncrementalGraph<SIDE>>, other: IncrementalGraph<SIDE>): void {
    this.bundledFiles.become(other.bundledFiles);
    this.staleFiles.become(other.staleFiles);
    this.edgeLists.become(other.edgeLists);
    this.edges.become(other.edges);
    this.edgesFreeList.become(other.edgesFreeList);
    this.currentChunkLen = other.currentChunkLen;
    this.currentChunkParts.become(other.currentChunkParts);
    this.currentChunkCode.become(other.currentChunkCode);
    this.currentChunkSourceMaps.become(other.currentChunkSourceMaps);
    this.currentCssFiles.become(other.currentCssFiles);
  }

  static default<SIDE extends Exact<Side>>(side: SIDE): Pinned<IncrementalGraph<SIDE>> {
    return new IncrementalGraph<SIDE>(
      /* bundledFiles */ StringArrayHashMap.default2(),
      /* staleFiles */ DynamicBitSet.default(),
      new Vec<EdgeLists>(),
      /* edges */ new Vec<Pinned<Edge<SIDE>>>(),
      /* edgesFreeList */ new Vec<u32>(),
      /* currentChunkLen */ 0,
      /* currentChunkParts */ new Vec<u32>(),
      /* currentChunkCode */ new Vec<Bytes>(),
      /* currentChunkSourceMaps */ new Vec<CurrentChunkSourceMapData>(),
      /* currentCssFiles */ new Vec<u64>(),
      side,
    );
  }

  /** `IncrementalGraph(side).getFileByIndex` — direct value-slot accessor. */
  getFileByIndex(this: Pinned<IncrementalGraph<SIDE>>, index: u32): Pinned<File> {
    "use inline";
    return this.bundledFiles.inner.getValues<Pinned<File>, Vec<Pinned<File>>, Pinned<File>>()[genericIndexGet<u32>(index)];
  }

  /** `IncrementalGraph(side).getFileIndex(absPath)` — path → `FileIndex` lookup. */
  getFileIndex(this: Pinned<IncrementalGraph<SIDE>>, absPath: Bytes): u32 | null {
    "use inline";
    const index = this.bundledFiles.getIndex(absPath);
    return index !== null ? genericIndexInit<u32>(index >>> 0) : null;
  }

  /** `null` for an html file that is not the file of a route. */
  htmlRouteBundleIndex(this: Pinned<IncrementalGraph<SIDE>>, index: u32): u32 | null {
    "use inline";
    return this.bundledFiles.inner.getValues<Pinned<File>, Vec<Pinned<File>>, Pinned<File>>()[genericIndexGet<u32>(index)]
      .htmlRouteBundleIndex;
  }

  /**
   * Clears the per-bundle mutation tracking (`current_chunk_*`) without
   * touching the persisted file/edge storage.
   */
  reset(this: Pinned<IncrementalGraph<SIDE>>): void {
    "use inline";
    this.currentChunkLen = 0;
    if (this.side === Side.Client) {
      this.currentCssFiles.length = 0;
    } else {
      // `Box<[u8]>` drops on clear; ditto `Shared` in source_maps.
      this.currentChunkCode.length = 0;
      this.currentChunkSourceMaps.length = 0;
    }
    this.currentChunkParts.length = 0;
  }

  /**
   * Grows `staleFiles` to cover all currently-known files, filling new
   * bits with `areNewFilesStale`.
   */
  ensureStaleBitCapacity(this: Pinned<IncrementalGraph<SIDE>>, areNewFilesStale: boolean): void {
    "use inline";
    const want = Math.max(this.bundledFiles.inner.count(), this.staleFiles.bitLength);
    // Align forward to 8 usize words (8*64 bits).
    const aligned = divCeil(want, STEP) * STEP;
    this.staleFiles.resize(aligned, areNewFilesStale);
  }

  newEdge(this: Pinned<IncrementalGraph<SIDE>>, edge: Pinned<Edge<SIDE>>): u32 {
    const index = this.edgesFreeList.length > 0 ? this.edgesFreeList.pop() : null;
    if (index !== null) {
      this.edges.room[genericIndexGet<u32>(index)] = pinned(edge.copy());
      return index;
    }
    const index2 = genericIndexInit<u32>(this.edges.length);
    this.edges.push(edge.copy());
    return index2;
  }

  /**
   * Does nothing besides release the `Edge` for reallocation by `newEdge`.
   * Caller must detach the dependency from the linked list it is in.
   */
  freeEdge(this: Pinned<IncrementalGraph<SIDE>>, edgeIndex: u32): void {
    "use inline";
    if (genericIndexGet<u32>(edgeIndex) === this.edges.length - 1) {
      if (this.edges.length > 0) this.edges.pop();
      return;
    }
    // Leak on OOM is fine; next GC cycle reclaims it.
    this.edgesFreeList.push(edgeIndex);
  }

  /**
   * When we delete an edge, connect its `prevDependency` to its
   * `nextDependency` (and vice versa). Does NOT touch the import list.
   */
  disconnectEdgeFromDependencyList(this: Pinned<IncrementalGraph<SIDE>>, edgeIndex: u32): void {
    const edge = pinned(this.edges.room[genericIndexGet<u32>(edgeIndex)].copy());
    const prev = edge.prevDependency;
    if (prev !== null) {
      this.edges.room[genericIndexGet<u32>(prev)].nextDependency = edge.nextDependency;
      const next = edge.nextDependency;
      if (next !== null) {
        this.edges.room[genericIndexGet<u32>(next)].prevDependency = edge.prevDependency;
        return;
      }
      return;
    }
    // No prev → must be the head of the `imported` file's dependency list.
    const at = genericIndexGet<u32>(edge.imported);
    const next = edge.nextDependency;
    if (next !== null) {
      this.edges.room[genericIndexGet<u32>(next)].prevDependency = null as u32 | null;
      this.edgeLists.room[at] = this.edgeLists.room[at].withFirstDep(next);
      return;
    }
    this.edgeLists.room[at] = this.edgeLists.room[at].withFirstDep(null);
  }

  /** Ensures a bundled chunk has an entry in `bundledFiles`. Returns whether it already had one. */
  getOrPutChunkFile(
    this: Pinned<IncrementalGraph<SIDE>>,
    ctx: Pinned<HotUpdateContext>,
    index: Index,
    content: ReceiveChunkContent,
  ): [u32, boolean] {
    const path = ctx.sources[index].path;
    const key = path.keyForIncrementalGraph();
    const gop = pinned(this.bundledFiles.getOrPut(key, File.default2));
    const fileIndex = genericIndexInit<u32>(gop.index >>> 0);
    const foundExisting = gop.foundExisting;
    if (!foundExisting) aim<Bytes>(gop.keyPtr, kept(key));
    // Note: drop `gop` borrow before pushing to other Vecs / re-borrowing.
    if (!foundExisting) this.edgeLists.push(EdgeLists.default());
    if (this.staleFiles.bitLength > genericIndexGet<u32>(fileIndex)) this.staleFiles.unset(genericIndexGet<u32>(fileIndex));
    const side = this.side;
    const len = ctx.sources.length;
    const start = side === Side.Client ? 0 : len;
    ctx.resolvedIndexCache[start + index] = cachedFileIndexFrom(fileIndex);
    return [fileIndex, foundExisting];
  }

  /** `IncrementalGraph(side).insertEmpty(absPath, kind)` (spec :1354). */
  insertEmpty(this: Pinned<IncrementalGraph<SIDE>>, absPath: Bytes, kind: BakeDevServerFileKind): InsertEmptyResult<SIDE> {
    const gop = pinned(this.bundledFiles.getOrPut(absPath, File.default2));
    const { index: idx, foundExisting } = gop;
    if (!foundExisting) {
      aim<Bytes>(gop.keyPtr, kept(absPath));
      const side = this.side;
      let file: Pinned<File>;
      if (side === Side.Client) {
        let content: Content;
        switch (kind) {
          case BakeDevServerFileKind.Unknown:
            content = { kind: ContentKind.Unknown };
            break;
          case BakeDevServerFileKind.Js:
            content = { kind: ContentKind.Js, value: NOTHING };
            break;
          case BakeDevServerFileKind.Asset:
            content = { kind: ContentKind.Asset, value: NOTHING };
            break;
          default:
            content = { kind: ContentKind.CssChild };
            break;
        }
        file = new File(
          kind,
          /* failed */ false,
          /* isRsc */ false,
          /* isSsr */ false,
          /* isClientComponentBoundary */ false,
          /* isRoute */ false,
          /* isHmrRoot */ false,
          /* isSpecialFrameworkFile */ false,
          /* htmlRouteBundleIndex */ null,
          /* sourceMap */ sharedDefault(),
          content,
        );
      } else {
        file = new File(
          kind,
          /* failed */ false,
          /* isRsc */ false,
          /* isSsr */ false,
          /* isClientComponentBoundary */ false,
          /* isRoute */ false,
          /* isHmrRoot */ false,
          /* isSpecialFrameworkFile */ false,
          /* htmlRouteBundleIndex */ null,
          /* sourceMap */ sharedDefault(),
          { kind: ContentKind.Unknown },
        );
      }
      gop.valuePtr.become(file);
    }
    // Capture the interned-key fat ptr now so the `gop` borrow on
    // `bundledFiles` ends before `ensureStaleBitCapacity` reborrows.
    const key = aimed<Bytes>(gop.keyPtr);
    if (!foundExisting) {
      this.edgeLists.push(EdgeLists.default());
      this.ensureStaleBitCapacity(true);
      this.staleFiles.set(idx);
    }
    return new InsertEmptyResult<SIDE>(genericIndexInit(idx >>> 0), key);
  }

  /**
   * `IncrementalGraph(.server).insertCssFileOnServer` (spec :1390).
   * Server CSS files are just targets for graph traversal; content lives
   * only on the client.
   */
  insertCssFileOnServer(this: Pinned<IncrementalGraph<SIDE>>, ctx: Pinned<HotUpdateContext>, index: Index, absPath: Bytes): void {
    const gop = pinned(this.bundledFiles.getOrPut(absPath, File.default2));
    const fileIndex = genericIndexInit<u32>(gop.index >>> 0);
    const foundExisting = gop.foundExisting;
    if (!foundExisting) aim<Bytes>(gop.keyPtr, kept(absPath));
    gop.valuePtr.become(
      new File(
        BakeDevServerFileKind.Css,
        /* failed */ false,
        /* isRsc */ false,
        /* isSsr */ false,
        /* isClientComponentBoundary */ false,
        /* isRoute */ false,
        /* isHmrRoot */ false,
        /* isSpecialFrameworkFile */ false,
        /* htmlRouteBundleIndex */ null,
        /* sourceMap */ sharedDefault(),
        { kind: ContentKind.Unknown },
      ),
    );
    if (!foundExisting) this.edgeLists.push(EdgeLists.default());
    const len = ctx.sources.length;
    ctx.resolvedIndexCache[len + index] = cachedFileIndexFrom(fileIndex);
  }

  /**
   * Makes the entry point of a chunk that failed to print a css root again, so a trace
   * still finds the stylesheet. `id` is the hash of its path.
   */
  restoreFailedCssRoot(this: Pinned<IncrementalGraph<SIDE>>, index: u32, id: u64): void {
    const at = genericIndexGet<u32>(index);
    const f = this.bundledFiles.inner.valuesMut()[at];
    f.kind = BakeDevServerFileKind.Css;
    f.content = { kind: ContentKind.CssRoot, value: id } as Content;
  }

  /** `IncrementalGraph(side).onFileDeleted` (spec :1528). */
  onFileDeleted(this: Pinned<IncrementalGraph<SIDE>>, absPath: Bytes, bv: BundleV2): void {
    const index = this.getFileIndex(absPath);
    if (index === null) return;
    // Disconnect all imports.
    const at = genericIndexGet<u32>(index);
    const old = this.edgeLists.room[at].firstImport;
    this.edgeLists.room[at] = this.edgeLists.room[at].withFirstImport(null);
    let it: u32 | null = old;
    for (;;) {
      const edgeIndex = it;
      if (edgeIndex === null) break;
      const dep = pinned(this.edges.room[genericIndexGet<u32>(edgeIndex)].copy());
      it = dep.nextImport;
      this.disconnectEdgeFromDependencyList(edgeIndex);
      this.freeEdge(edgeIndex);
    }
    // Rebuild all dependencies.
    let firstDep: u32 | null = this.edgeLists.room[genericIndexGet<u32>(index)].firstDep;
    for (;;) {
      if (firstDep === null) break;
      const dep = pinned(this.edges.room[genericIndexGet<u32>(firstDep)].copy());
      firstDep = dep.nextDependency;
      const key = this.bundledFiles.inner.getKeys()[genericIndexGet<u32>(dep.dependency)];
      const file = this.bundledFiles.inner.getValues<Pinned<File>, Vec<Pinned<File>>, Pinned<File>>()[genericIndexGet<u32>(dep.dependency)];
      const loader: Loader | null = file.htmlRouteBundleIndex !== null ? Loader.Html : null;
      const enqueue = (target: Target): void => {
        handleOom_UnitBundlerErrorError(
          failureOf(() => bv.enqueueFileFromDevServerIncrementalGraphInvalidation(key, target, loader), ThrownBundlerErrorError),
        );
      };
      if (this.side === Side.Client) {
        enqueue(Target.Browser);
      } else {
        if (file.isRsc) enqueue(Target.Bun);
        if (file.rebundlesForSsrGraph()) enqueue(Target.ServerComponentsSsr);
      }
    }
    // Bust the resolution cache of the dir containing this file.
    const dirname = pathsDirname(absPath) ?? absPath;
    bv.transpiler.resolver.bustDirCache(dirname);
    // Clear the cached entry from the path→source-index maps.
    for (const map of bv.graph.buildGraphs) map.remove(absPath);
  }

  /** See `EntryPointList.appendHtml`. */
  appendClientEntryPoint(this: Pinned<IncrementalGraph<SIDE>>, entryPoints: Pinned<EntryPointList>, index: usize): void {
    "use inline";
    const absPath = this.bundledFiles.inner.getKeys()[index];
    if (this.bundledFiles.inner.getValues<Pinned<File>, Vec<Pinned<File>>, Pinned<File>>()[index].htmlRouteBundleIndex !== null) {
      entryPoints.appendHtml(absPath);
      return;
    }
    entryPoints.appendJs(absPath, Graph.Client);
  }

  /**
   * `IncrementalGraph(side).invalidate` (spec :1589). Given a set of paths,
   * mark the relevant files as stale and append them into `entryPoints`.
   */
  invalidate(this: Pinned<IncrementalGraph<SIDE>>, paths: Lasting<Bytes[]>, entryPoints: Pinned<EntryPointList>): void {
    for (const path of paths) {
      const index = this.bundledFiles.getIndex(path);
      if (index === null) continue;
      this.staleFiles.set(index);
      // Store the graph-owned key, not the incoming `path` (which may be
      // freed before `entryPoints` is consumed).
      const ownedPath = this.bundledFiles.inner.getKeys()[index];
      if (this.side === Side.Client) {
        switch (this.bundledFiles.inner.getValues<Pinned<File>, Vec<Pinned<File>>, Pinned<File>>()[index].content.kind) {
          case ContentKind.CssRoot:
          case ContentKind.CssChild: {
            const content = this.bundledFiles.inner.getValues<Pinned<File>, Vec<Pinned<File>>, Pinned<File>>()[index].content;
            if (content.kind === ContentKind.CssRoot) entryPoints.appendCss(ownedPath);
            let edgeIndex: u32 | null = this.edgeLists.room[index].firstDep;
            for (;;) {
              if (edgeIndex === null) break;
              const entry = pinned(this.edges.room[genericIndexGet<u32>(edgeIndex)].copy());
              const dep = entry.dependency;
              this.staleFiles.set(genericIndexGet<u32>(dep));
              const content = this.bundledFiles.inner.getValues<Pinned<File>, Vec<Pinned<File>>, Pinned<File>>()[genericIndexGet<u32>(dep)]
                .content;
              if (content.kind === ContentKind.CssRoot) {
                const k = this.bundledFiles.inner.getKeys()[genericIndexGet<u32>(dep)];
                entryPoints.appendCss(k);
              }
              edgeIndex = entry.nextDependency;
            }
            break;
          }
          case ContentKind.Asset: {
            let edgeIndex: u32 | null = this.edgeLists.room[index].firstDep;
            for (;;) {
              if (edgeIndex === null) break;
              const entry = pinned(this.edges.room[genericIndexGet<u32>(edgeIndex)].copy());
              const dep = entry.dependency;
              this.staleFiles.set(genericIndexGet<u32>(dep));
              const k = this.bundledFiles.inner.getKeys()[genericIndexGet<u32>(dep)];
              const content = this.bundledFiles.inner.getValues<Pinned<File>, Vec<Pinned<File>>, Pinned<File>>()[genericIndexGet<u32>(dep)]
                .content;
              if (content.kind === ContentKind.CssRoot) entryPoints.appendCss(k);
              else this.appendClientEntryPoint(entryPoints, genericIndexGet<u32>(dep));
              edgeIndex = entry.nextDependency;
            }
            this.appendClientEntryPoint(entryPoints, index);
            break;
          }
          case ContentKind.Js:
          case ContentKind.Unknown:
            // When re-bundling SCBs, only bundle the server.
            if (!this.bundledFiles.inner.getValues<Pinned<File>, Vec<Pinned<File>>, Pinned<File>>()[index].isHmrRoot)
              this.appendClientEntryPoint(entryPoints, index);
            break;
        }
      } else {
        const f = this.bundledFiles.inner.getValues<Pinned<File>, Vec<Pinned<File>>, Pinned<File>>()[index];
        if (f.isRsc) entryPoints.appendJs(ownedPath, Graph.Server);
        if (f.rebundlesForSsrGraph()) entryPoints.appendJs(ownedPath, Graph.Ssr);
      }
    }
  }

  /** `IncrementalGraph(.server).takeJSBundle` — server-side overload. */
  takeJsBundleServer(this: Pinned<IncrementalGraph<SIDE>>, opts: TakeJSBundleOptionsServer): Buf {
    "use inline";
    const chunk = pinned(new Buf());
    this.takeJsBundleToListServer(chunk, opts);
    return chunk.moved();
  }

  /**
   * `IncrementalGraph(.client).takeJSBundle` — client-side overload (kept
   * under the side-agnostic name for existing call sites).
   */
  takeJsBundle(this: Pinned<IncrementalGraph<SIDE>>, opts: Pinned<TakeJSBundleOptionsClient>): Buf {
    "use inline";
    const chunk = pinned(new Buf());
    this.takeJsBundleToList(chunk, opts);
    return chunk.moved();
  }

  /** `IncrementalGraph(.client).takeJSBundleToList` (spec :1713). */
  takeJsBundleToList(this: Pinned<IncrementalGraph<SIDE>>, list: Pinned<Buf>, options: Pinned<TakeJSBundleOptionsClient>): void {
    const kind = options.kind;
    const runtime = kind === ChunkKind.InitialResponse ? getHmrRuntime(Side.Client) : new HmrRuntime(TAKE_JS_BUNDLE_TO_LIST_Z, 1);
    const endList = pinned(new Buf(0x100));
    if (kind === ChunkKind.InitialResponse) {
      endList.addText("}, {\n  main: ");
      if (options.initialResponseEntryPoint.length !== 0) {
        const buf = pinned(GenericPath.new());
        const rel = routerGlueRelativePath(options.root, buf, options.initialResponseEntryPoint);
        const result = writeJsonString(rel, endList);
        let e: ThrownJsPrinterErrorError;
        if (result instanceof ThrownJsPrinterErrorError) {
          e = result;
          throw new ThrownRuntimeErrorError(errorFromJsPrinterErrorError(e.error));
        }
      } else {
        endList.addShort(0x6c6c756en, 4);
      }
      endList.addText(',\n  bun: "');
      endList.addText(package_json_version_with_canary);
      endList.push(ch('"'));
      endList.addText(',\n  generation: "');
      const generation = int(options.scriptId >> 32n);
      endList.addText(formatted(f => hexBytesFmt(bytesOf32(generation), f, true)));
      endList.addText('",\n  version: "');
      endList.add(options.configurationHashKey);
      if (options.consoleLog) endList.addText('",\n  console: true');
      else endList.addText('",\n  console: false');
      if (options.reactRefreshEntryPoint.length !== 0) {
        endList.addText(",\n  refresh: ");
        const buf = pinned(GenericPath.new());
        const rel = routerGlueRelativePath(options.root, buf, options.reactRefreshEntryPoint);
        const result = writeJsonString(rel, endList);
        let e: ThrownJsPrinterErrorError;
        if (result instanceof ThrownJsPrinterErrorError) {
          e = result;
          throw new ThrownRuntimeErrorError(errorFromJsPrinterErrorError(e.error));
        }
      }
      const files = options.routePageFiles;
      if (files !== null) {
        const writeId = (endList: Pinned<Buf>, abs: Bytes): void => {
          const buf = pinned(GenericPath.new());
          const rel = routerGlueRelativePath(options.root, buf, abs);
          const result = writeJsonString(rel, endList);
          let e: ThrownJsPrinterErrorError;
          if (result instanceof ThrownJsPrinterErrorError) {
            e = result;
            throw new ThrownRuntimeErrorError(errorFromJsPrinterErrorError(e.error));
          }
        };
        endList.addText(",\n  route: { page: ");
        const page = files.page;
        if (page !== null) writeId(endList, page);
        else endList.addShort(0x6c6c756en, 4);
        endList.addText(", layouts: [");
        const all = files.layouts.all();
        for (let i = 0; i < all.length; i++) {
          const layout = all[i];
          if (i > 0) endList.addShort(0x202cn, 2);
          writeId(endList, layout);
        }
        endList.addShort(0x7d205dn, 3);
      }
      endList.addShort(0x297d0an, 3);
    } else {
      endList.addShort(0x22202c7dn, 4);
      endList.addText(formatted(f => hexBytesFmt(bytesOf64(options.scriptId), f, true)));
      endList.addShort(0x2922n, 2);
    }
    // sourceMappingURL footer (client only).
    endList.addText("\n//# sourceMappingURL=");
    endList.addText(CLIENT_PREFIX);
    endList.push(ch("/"));
    endList.addText(formatted(f => hexBytesFmt(bytesOf64(options.scriptId), f, true)));
    endList.addShort(0xa70616d2e736a2en, 8);
    const runtimeCode = runtime.code;
    const start = list.length;
    const need = this.currentChunkLen + runtimeCode.length + endList.length;
    if (start === 0) list.reserveExactly(need);
    else list.reserve(need);
    list.add(runtimeCode);
    for (const entry of this.currentChunkParts.all()) {
      const code = contentJsCode(
        this.bundledFiles.inner.getValues<Pinned<File>, Vec<Pinned<File>>, Pinned<File>>()[genericIndexGet<u32>(entry)].content,
      );
      if (code !== null) list.add(code);
    }
    list.add(endList.bytes());
  }

  /** `IncrementalGraph(.server).takeJSBundleToList` (spec :1713). */
  takeJsBundleToListServer(this: Pinned<IncrementalGraph<SIDE>>, list: Pinned<Buf>, options: TakeJSBundleOptionsServer): void {
    const runtime =
      options.kind === ChunkKind.InitialResponse ? getHmrRuntime(Side.Server) : new HmrRuntime(TAKE_JS_BUNDLE_TO_LIST_SERVER_Z, 0);
    // Server `.InitialResponse` is unreachable per spec; only HmrChunk hits
    // the end-builder.
    const runtimeCode = runtime.code;
    list.reserveExactly(this.currentChunkLen + runtimeCode.length + 2);
    list.add(runtimeCode);
    for (const code of this.currentChunkCode.all()) list.add(code);
    list.addShort(0x297dn, 2);
  }

  /**
   * `IncrementalGraph(side).takeSourceMap` (spec :1843).
   * Fills in all fields of `out` except `refCount`.
   */
  takeSourceMap(this: Pinned<IncrementalGraph<SIDE>>, out: Pinned<Entry>): void {
    const paths = this.bundledFiles.inner.getKeys();
    if (this.side === Side.Client) {
      const filePaths = pinned(roomy<Bytes>(this.currentChunkParts.length));
      const containedMaps = pinned(roomy<PackedMapShared>(this.currentChunkParts.length));
      let overlappingMemoryCost: usize = 0;
      for (const fileIndex of this.currentChunkParts.all()) {
        // Borrowing slice headers from `bundledFiles.keys()`
        // would be self-referential w.r.t. `DevServer`, so own a
        // copy. Paths are short and source-map entries are
        // infrequent — profile if hot.
        filePaths.push(kept(paths[genericIndexGet<u32>(fileIndex)]));
        const sm = sharedClone(
          this.bundledFiles.inner.getValues<Pinned<File>, Vec<Pinned<File>>, Pinned<File>>()[genericIndexGet<u32>(fileIndex)].sourceMap,
        );
        const map = sharedGet(sm);
        if (map !== null) overlappingMemoryCost += map.memoryCost();
        containedMaps.push(sm);
      }
      const more = containedMaps.capacity() * 16 + filePaths.length * 16;
      overlappingMemoryCost += more;
      out.become(new Entry(out.refCount, filePaths.all(), /* files */ containedMaps.moved(), overlappingMemoryCost >>> 0));
    } else {
      const filePaths = pinned(roomy<Bytes>(this.currentChunkSourceMaps.length));
      const containedMaps = pinned(roomy<PackedMapShared>(this.currentChunkSourceMaps.length));
      let overlappingMemoryCost: u32 = 0;
      for (const currentChunkSourceMap of this.currentChunkSourceMaps.all()) {
        filePaths.push(kept(paths[genericIndexGet<u32>(currentChunkSourceMap.fileIndex)]));
        containedMaps.push(sharedClone(currentChunkSourceMap.sourceMap));
        overlappingMemoryCost = (overlappingMemoryCost + (sharedMemoryCost(currentChunkSourceMap.sourceMap) >>> 0)) >>> 0;
      }
      const more = (containedMaps.capacity() * 16 + filePaths.length * 16) >>> 0;
      overlappingMemoryCost = (overlappingMemoryCost + more) >>> 0;
      out.become(new Entry(out.refCount, filePaths.all(), /* files */ containedMaps.moved(), overlappingMemoryCost));
    }
  }
}

/** The client and server graphs, and the state their methods share. */
export class Graphs implements Value {
  constructor(
    /** Absolute path to the project root. The HMR runtime's module IDs are relative to it. */
    public root: Bytes,
    readonly client: Inline<Pinned<IncrementalGraph<Side.Client>>>,
    readonly server: Inline<Pinned<IncrementalGraph<Side.Server>>>,
    /** State populated during bundling and hot updates. Often cleared */
    readonly incrementalResult: Inline<Pinned<IncrementalResult>>,
    /** Route index by file, including layouts and unbundled routes. */
    readonly routeLookup: Inline<Pinned<ArrayHashMap<u32, RouteIndexAndRecurseFlag>>>,
    /** Accessible via `/_bun/asset/<key>`. */
    readonly assets: Inline<Pinned<Assets>>,
    /** Kept until the file is rebuilt, in the wire format that the HMR runtime expects. */
    readonly bundlingFailures: Inline<Pinned<ArrayHashMap<OwnerPacked, Pinned<SerializedFailure>>>>,
  ) {}

  moved(): Graphs {
    return new Graphs(
      this.root,
      this.client.moved(),
      this.server.moved(),
      this.incrementalResult.moved(),
      this.routeLookup.moved(),
      this.assets.moved(),
      this.bundlingFailures.moved(),
    );
  }

  become(this: Pinned<Graphs>, other: Graphs): void {
    this.root = other.root;
    this.client.become(other.client);
    this.server.become(other.server);
    this.incrementalResult.become(other.incrementalResult);
    this.routeLookup.become(other.routeLookup);
    this.assets.become(other.assets);
    this.bundlingFailures.become(other.bundlingFailures);
  }

  /**
   * `extraClientBits` is specified if it is possible that the client graph may
   * increase in size while the bits are being used.
   */
  initGraphTraceState(this: Pinned<Graphs>, extraClientBits: usize): Pinned<GraphTraceState> {
    const clientFiles = this.client.bundledFiles.inner.len() + extraClientBits;
    const serverBits = pinned(DynamicBitSet.initEmpty(this.server.bundledFiles.inner.len()));
    const clientBits = pinned(DynamicBitSet.initEmpty(clientFiles));
    return new GraphTraceState(clientBits.moved(), serverBits.moved(), new Vec<Pinned<SerializedFailure>>());
  }

  getFileIdForRouter(this: Pinned<Graphs>, absPath: Bytes, associatedRoute: u32, fileKind: BakeRouterFileKind): u32 {
    const index = this.insertStaleExtraSideServer(absPath, Graph.Server, RouteKind.Route);
    this.routeLookup.put(
      index,
      newRouteIndexAndRecurseFlag(associatedRoute, fileKind === BakeRouterFileKind.Layout),
      autoContextHash_U32,
      autoContextEql_U32,
    );
    return toOpaqueFileId(index);
  }

  onRouterSyntaxError(this: Pinned<Graphs>, relPath: Bytes, log: Pinned<TinyLog>): void {
    "use inline";
    // TODO: maybe this should track the error, send over HmrSocket?
    log.print(relPath);
  }

  onRouterCollisionError(this: Pinned<Graphs>, relPath: Bytes, otherId: u32, ty: BakeRouterFileKind): void {
    // TODO: maybe this should track the error, send over HmrSocket?
    errGeneric("Multiple {} matching the same route pattern is ambiguous", [fileKindCollisionNoun(ty)]);
    printTintedTo(Destination.Stderr, c => `  - ${c.blue}${asUtf8(relPath)}${c.r}\n`);
    const buf = pinned(GenericPath.new());
    const p02 = routerGlueRelativePath(
      this.root,
      buf,
      this.server.bundledFiles.inner.getKeys()[genericIndexGet<u32>(fromOpaqueFileId(otherId))],
    );
    printTintedTo(Destination.Stderr, c => `  - ${c.blue}${asUtf8(p02)}${c.r}\n`);
    flush();
  }

  /**
   * Second pass of IncrementalGraph indexing: updates dependency information
   * for each file and resolves what the HMR roots are.
   */
  processChunkDependencies(this: Pinned<Graphs>, ctx: Pinned<HotUpdateContext>, mode: ProcessMode, bundleGraphIndex: Index): void {
    // do not process for failed chunks
    const side = Side.Client;
    const len = ctx.sources.length;
    const start = side === Side.Client ? 0 : len;
    const fileIndex = cachedFileIndexUnwrap(ctx.resolvedIndexCache[start + bundleGraphIndex])!;
    // Build a map from the existing import list. Later, entries that
    // were not marked as `.seen = true` will be freed.
    const quickLookup = pinned(ArrayHashMap.default2<u32, Pinned<TempLookup>, AutoContext, typeof AutoContext>(AutoContext));
    const graph = this.client;
    let it: u32 | null = graph.edgeLists.room[genericIndexGet<u32>(fileIndex)].firstImport;
    for (;;) {
      const edgeIndex = it;
      if (edgeIndex === null) break;
      const dep = pinned(graph.edges.room[genericIndexGet<u32>(edgeIndex)].copy());
      it = dep.nextImport;
      quickLookup.putNoClobber(dep.imported, new TempLookup(edgeIndex, false), u32Hash);
    }
    // `processChunkImportRecords` appends new entries (always seen=true).
    // Snapshot the length so the new ones are ignored when removing edges.
    const quickLookupValuesToCareLen = quickLookup.count();
    // A new import linked list is constructed from scratch.
    let newImports: u32 | null = null as u32 | null;
    // RSC+SSR dual-index dispatch (`ctx.scbs.getSSRIndex`) is
    // intentionally not implemented.
    if (mode === ProcessMode.Normal && false) {
      if (ctx.serverSeenBitSet.isSet(genericIndexGet(fileIndex))) {
        const at = genericIndexGet(fileIndex);
        graph.edgeLists.room[at] = graph.edgeLists.room[at].withFirstImport(newImports);
        return;
      }
    }
    if (mode === ProcessMode.Normal) {
      const ref = new Ref<u32 | null>(newImports);
      try {
        this.processChunkImportRecords(ctx, quickLookup, ref, fileIndex, bundleGraphIndex);
      } finally {
        newImports = ref.value;
      }
    } else {
      const ref = new Ref<u32 | null>(newImports);
      try {
        this.processCssChunkImportRecords(ctx, quickLookup, ref, fileIndex, bundleGraphIndex);
      } finally {
        newImports = ref.value;
      }
    }
    // Clear the old head before freeing so `check_edge_removal` wouldn't
    // see a stale reference.
    const at = genericIndexGet<u32>(fileIndex);
    this.client.edgeLists.room[at] = this.client.edgeLists.room[at].withFirstImport(null);
    // '.seen = false' means an import was removed and should be freed.
    const all = quickLookup.getValues<Pinned<TempLookup>, Vec<Pinned<TempLookup>>, Pinned<TempLookup>>();
    for (let i = 0; i < quickLookupValuesToCareLen; i++) {
      const val = all[i];
      if (!val.seen) {
        this.incrementalResult.hadAdjustedEdges = true;
        const graph = this.client;
        graph.disconnectEdgeFromDependencyList(val.edgeIndex);
        graph.freeEdge(val.edgeIndex);
      }
    }
    const at2 = genericIndexGet<u32>(fileIndex);
    this.client.edgeLists.room[at2] = this.client.edgeLists.room[at2].withFirstImport(newImports);
    // Follow this file to the route / HMR root to mark it stale.
    this.traceDependencies(fileIndex, ctx.gts, TraceDependencyGoal.StopAtBoundary, fileIndex);
  }

  /**
   * Second pass of IncrementalGraph indexing: updates dependency information
   * for each file and resolves what the HMR roots are.
   */
  processChunkDependenciesSideServer(
    this: Pinned<Graphs>,
    ctx: Pinned<HotUpdateContext>,
    mode: ProcessMode,
    bundleGraphIndex: Index,
  ): void {
    // do not process for failed chunks
    const start = ctx.sources.length;
    const fileIndex = cachedFileIndexUnwrap(ctx.resolvedIndexCache[start + bundleGraphIndex])!;
    // Build a map from the existing import list. Later, entries that
    // were not marked as `.seen = true` will be freed.
    const quickLookup = pinned(ArrayHashMap.default2<u32, Pinned<TempLookup>, AutoContext, typeof AutoContext>(AutoContext));
    const graph = this.server;
    let it: u32 | null = graph.edgeLists.room[genericIndexGet<u32>(fileIndex)].firstImport;
    for (;;) {
      const edgeIndex = it;
      if (edgeIndex === null) break;
      const dep = pinned(graph.edges.room[genericIndexGet<u32>(edgeIndex)].copy());
      it = dep.nextImport;
      quickLookup.putNoClobber(dep.imported, new TempLookup(edgeIndex, false), u32Hash);
    }
    // `processChunkImportRecords` appends new entries (always seen=true).
    // Snapshot the length so the new ones are ignored when removing edges.
    const quickLookupValuesToCareLen = quickLookup.count();
    // A new import linked list is constructed from scratch.
    let newImports: u32 | null = null as u32 | null;
    // RSC+SSR dual-index dispatch (`ctx.scbs.getSSRIndex`) is
    // intentionally not implemented.
    if (mode === ProcessMode.Normal && true) {
      if (ctx.serverSeenBitSet.isSet(genericIndexGet<u32>(fileIndex))) {
        const at = genericIndexGet<u32>(fileIndex);
        graph.edgeLists.room[at] = graph.edgeLists.room[at].withFirstImport(newImports);
        return;
      }
    }
    if (mode === ProcessMode.Normal) {
      const ref = new Ref<u32 | null>(newImports);
      try {
        this.processChunkImportRecordsSideServer(ctx, quickLookup, ref, fileIndex, bundleGraphIndex);
      } finally {
        newImports = ref.value;
      }
    } else {
      const ref = new Ref<u32 | null>(newImports);
      try {
        this.processCssChunkImportRecords_2(ctx, quickLookup, ref, fileIndex, bundleGraphIndex);
      } finally {
        newImports = ref.value;
      }
    }
    // Clear the old head before freeing so `check_edge_removal` wouldn't
    // see a stale reference.
    const at = genericIndexGet<u32>(fileIndex);
    this.server.edgeLists.room[at] = this.server.edgeLists.room[at].withFirstImport(null);
    // '.seen = false' means an import was removed and should be freed.
    const all = quickLookup.getValues<Pinned<TempLookup>, Vec<Pinned<TempLookup>>, Pinned<TempLookup>>();
    for (let i = 0; i < quickLookupValuesToCareLen; i++) {
      const val = all[i];
      if (!val.seen) {
        this.incrementalResult.hadAdjustedEdges = true;
        const graph = this.server;
        graph.disconnectEdgeFromDependencyList(val.edgeIndex);
        graph.freeEdge(val.edgeIndex);
      }
    }
    const at2 = genericIndexGet<u32>(fileIndex);
    this.server.edgeLists.room[at2] = this.server.edgeLists.room[at2].withFirstImport(newImports);
    // Follow this file to the route / HMR root to mark it stale.
    this.traceDependenciesSideServer(fileIndex, ctx.gts, TraceDependencyGoal.StopAtBoundary, fileIndex);
  }

  processChunkImportRecords(
    this: Pinned<Graphs>,
    ctx: Pinned<HotUpdateContext>,
    quickLookup: Pinned<ArrayHashMap<u32, Pinned<TempLookup>>>,
    newImports: Ref<u32 | null>,
    fileIndex: u32,
    index: Index,
  ): void {
    const recordsLen = ctx.importRecords[index].length;
    for (let i = 0; i < recordsLen; i++) {
      // Note: snapshot the three fields we need so the shared borrow
      // on `ctx.importRecords` ends before `processEdgeAttachment`
      // takes `&mut ctx`.
      const ir = ctx.importRecords[index].room[i];
      // If an `onResolve` plugin resolved the import, `ir.path` is still the specifier.
      const path = indexIsValid(ir.sourceIndex) ? ctx.sources[ir.sourceIndex].path : ir.path;
      const key = path.keyForIncrementalGraph();
      const { flags, sourceIndex: src } = ir;
      this.processEdgeAttachment(ctx, quickLookup, newImports, fileIndex, flags, src, key, EdgeAttachmentMode.JsOrHtml);
    }
  }

  processChunkImportRecordsSideServer(
    this: Pinned<Graphs>,
    ctx: Pinned<HotUpdateContext>,
    quickLookup: Pinned<ArrayHashMap<u32, Pinned<TempLookup>>>,
    newImports: Ref<u32 | null>,
    fileIndex: u32,
    index: Index,
  ): void {
    const recordsLen = ctx.importRecords[index].length;
    for (let i = 0; i < recordsLen; i++) {
      // Note: snapshot the three fields we need so the shared borrow
      // on `ctx.importRecords` ends before `processEdgeAttachment`
      // takes `&mut ctx`.
      const ir = ctx.importRecords[index].room[i];
      // If an `onResolve` plugin resolved the import, `ir.path` is still the specifier.
      const path = indexIsValid(ir.sourceIndex) ? ctx.sources[ir.sourceIndex].path : ir.path;
      const key = path.keyForIncrementalGraph();
      const { flags, sourceIndex: src } = ir;
      this.processEdgeAttachmentSideServer(ctx, quickLookup, newImports, fileIndex, flags, src, key, EdgeAttachmentMode.JsOrHtml);
    }
  }

  processCssChunkImportRecords(
    this: Pinned<Graphs>,
    ctx: Pinned<HotUpdateContext>,
    quickLookup: Pinned<ArrayHashMap<u32, Pinned<TempLookup>>>,
    newImports: Ref<u32 | null>,
    fileIndex: u32,
    bundlerIndex: Index,
  ): void {
    // Queue avoids stack overflow; `processEdgeAttachment` stops at a file
    // this walk has already seen.
    const queue = pinned(new Vec<u32>());
    queue.push(bundlerIndex);
    while (queue.length > 0) {
      const idx = queue.pop();
      const recordsLen = ctx.importRecords[idx].length;
      for (let i = 0; i < recordsLen; i++) {
        const ir = ctx.importRecords[idx].room[i];
        const key = ir.path.keyForIncrementalGraph();
        const { flags, sourceIndex: src } = ir;
        if (
          this.processEdgeAttachment(ctx, quickLookup, newImports, fileIndex, flags, src, key, EdgeAttachmentMode.Css) ===
            EdgeAttachmentResult.Continue &&
          indexIsValid(src)
        )
          queue.push(src);
      }
    }
  }

  processCssChunkImportRecords_2(
    this: Pinned<Graphs>,
    ctx: Pinned<HotUpdateContext>,
    quickLookup: Pinned<ArrayHashMap<u32, Pinned<TempLookup>>>,
    newImports: Ref<u32 | null>,
    fileIndex: u32,
    bundlerIndex: Index,
  ): void {
    // Queue avoids stack overflow; `processEdgeAttachment` stops at a file
    // this walk has already seen.
    const queue = pinned(new Vec<u32>());
    queue.push(bundlerIndex);
    while (queue.length > 0) {
      const idx = queue.pop();
      const recordsLen = ctx.importRecords[idx].length;
      for (let i = 0; i < recordsLen; i++) {
        const ir = ctx.importRecords[idx].room[i];
        const key = ir.path.keyForIncrementalGraph();
        const { flags, sourceIndex: src } = ir;
        const result = this.processEdgeAttachmentSideServer(
          ctx,
          quickLookup,
          newImports,
          fileIndex,
          flags,
          src,
          key,
          EdgeAttachmentMode.Css,
        );
        if (result === EdgeAttachmentResult.Continue && indexIsValid(src)) queue.push(src);
      }
    }
  }

  processEdgeAttachment(
    this: Pinned<Graphs>,
    ctx: Pinned<HotUpdateContext>,
    quickLookup: Pinned<ArrayHashMap<u32, Pinned<TempLookup>>>,
    newImports: Ref<u32 | null>,
    fileIndex: u32,
    irFlags: Flags,
    irSourceIndex: Index,
    key: Bytes,
    mode: EdgeAttachmentMode,
  ): EdgeAttachmentResult {
    // Duplicated import records are marked unused by `ConvertESMExportsForHmr`.
    if ((irFlags & FLAGS_IS_UNUSED) !== 0) return EdgeAttachmentResult.Stop;
    if (indexIsRuntime(irSourceIndex)) return EdgeAttachmentResult.Stop;
    // Locate the FileIndex from bundle_v2's Source.Index.
    let importedFileIndex: u32;
    block: {
      if (indexIsValid(irSourceIndex)) {
        const kind =
          mode === EdgeAttachmentMode.Css
            ? loaderIsCss(ctx.loaders[irSourceIndex])
              ? BakeDevServerFileKind.Css
              : BakeDevServerFileKind.Asset
            : BakeDevServerFileKind.Unknown;
        const start = 0;
        const i = cachedFileIndexUnwrap(ctx.resolvedIndexCache[start + irSourceIndex]);
        if (i !== null) {
          importedFileIndex = i;
          break block;
        }
        if (mode === EdgeAttachmentMode.Css) {
          const index = this.client.insertEmpty(key, kind).index;
          ctx.gts.resize(Side.Client, genericIndexGet<u32>(index) + 1);
          if ((kind as BakeDevServerFileKind) === BakeDevServerFileKind.Css) this.receiveCssChild(index);
          importedFileIndex = index;
          break block;
        }
      }
      // Invalid source indices in CSS are external URLs.
      if (mode === EdgeAttachmentMode.Css) return EdgeAttachmentResult.Stop;
      // Check IncrementalGraph for a file from a prior build.
      const i = this.client.getFileIndex(key);
      if (i !== null) importedFileIndex = i;
      else return EdgeAttachmentResult.Continue;
    }
    const graph = this.client;
    const gop = pinned(quickLookup.getOrPutAutoContext(importedFileIndex, TempLookup));
    if (gop.foundExisting) {
      // Ends the walk of circular `@import`s. Each css root walks on its own, because two roots
      // of one bundle can import the same file and both need the edge.
      if (gop.valuePtr.seen) return EdgeAttachmentResult.Stop;
      gop.valuePtr.seen = true;
      const ei = gop.valuePtr.edgeIndex;
      graph.edges.room[genericIndexGet<u32>(ei)].nextImport = newImports.value;
      newImports.value = ei;
    } else {
      // A new edge is needed to represent the dependency and import.
      const firstDep = graph.edgeLists.room[genericIndexGet<u32>(importedFileIndex)].firstDep;
      const edge = graph.newEdge(
        new Edge<Side.Client>(
          /* dependency */ fileIndex,
          importedFileIndex,
          /* nextImport */ newImports.value,
          /* nextDependency */ firstDep,
          /* prevDependency */ null,
        ),
      );
      if (firstDep !== null) graph.edges.room[genericIndexGet<u32>(firstDep)].prevDependency = edge;
      newImports.value = edge;
      const at = genericIndexGet<u32>(importedFileIndex);
      graph.edgeLists.room[at] = graph.edgeLists.room[at].withFirstDep(edge);
      this.incrementalResult.hadAdjustedEdges = true;
      gop.valuePtr.become(new TempLookup(edge, true));
    }
    return EdgeAttachmentResult.Continue;
  }

  processEdgeAttachmentSideServer(
    this: Pinned<Graphs>,
    ctx: Pinned<HotUpdateContext>,
    quickLookup: Pinned<ArrayHashMap<u32, Pinned<TempLookup>>>,
    newImports: Ref<u32 | null>,
    fileIndex: u32,
    irFlags: Flags,
    irSourceIndex: Index,
    key: Bytes,
    mode: EdgeAttachmentMode,
  ): EdgeAttachmentResult {
    // Duplicated import records are marked unused by `ConvertESMExportsForHmr`.
    if ((irFlags & FLAGS_IS_UNUSED) !== 0) return EdgeAttachmentResult.Stop;
    if (indexIsRuntime(irSourceIndex)) return EdgeAttachmentResult.Stop;
    // Locate the FileIndex from bundle_v2's Source.Index.
    let importedFileIndex: u32;
    block: {
      if (indexIsValid(irSourceIndex)) {
        const kind =
          mode === EdgeAttachmentMode.Css
            ? loaderIsCss(ctx.loaders[irSourceIndex])
              ? BakeDevServerFileKind.Css
              : BakeDevServerFileKind.Asset
            : BakeDevServerFileKind.Unknown;
        const len = ctx.sources.length;
        const i = cachedFileIndexUnwrap(ctx.resolvedIndexCache[len + irSourceIndex]);
        if (i !== null) {
          importedFileIndex = i;
          break block;
        }
        if (mode === EdgeAttachmentMode.Css) {
          const index = this.server.insertEmpty(key, kind).index;
          ctx.gts.resize(Side.Server, genericIndexGet<u32>(index) + 1);
          if ((kind as BakeDevServerFileKind) === BakeDevServerFileKind.Css) this.receiveCssChildSideServer(index);
          importedFileIndex = index;
          break block;
        }
      }
      // Invalid source indices in CSS are external URLs.
      if (mode === EdgeAttachmentMode.Css) return EdgeAttachmentResult.Stop;
      // Check IncrementalGraph for a file from a prior build.
      const i = this.server.getFileIndex(key);
      if (i !== null) importedFileIndex = i;
      else return EdgeAttachmentResult.Continue;
    }
    const graph = this.server;
    const gop = pinned(quickLookup.getOrPutAutoContext(importedFileIndex, TempLookup));
    if (gop.foundExisting) {
      // Ends the walk of circular `@import`s. Each css root walks on its own, because two roots
      // of one bundle can import the same file and both need the edge.
      if (gop.valuePtr.seen) return EdgeAttachmentResult.Stop;
      gop.valuePtr.seen = true;
      const ei = gop.valuePtr.edgeIndex;
      graph.edges.room[genericIndexGet<u32>(ei)].nextImport = newImports.value;
      newImports.value = ei;
    } else {
      // A new edge is needed to represent the dependency and import.
      const firstDep = graph.edgeLists.room[genericIndexGet<u32>(importedFileIndex)].firstDep;
      const edge = graph.newEdge(
        new Edge<Side.Server>(
          /* dependency */ fileIndex,
          importedFileIndex,
          /* nextImport */ newImports.value,
          /* nextDependency */ firstDep,
          /* prevDependency */ null,
        ),
      );
      if (firstDep !== null) graph.edges.room[genericIndexGet<u32>(firstDep)].prevDependency = edge;
      newImports.value = edge;
      const at = genericIndexGet<u32>(importedFileIndex);
      graph.edgeLists.room[at] = graph.edgeLists.room[at].withFirstDep(edge);
      this.incrementalResult.hadAdjustedEdges = true;
      gop.valuePtr.become(new TempLookup(edge, true));
    }
    return EdgeAttachmentResult.Continue;
  }

  /**
   * An `@import`ed stylesheet gets no `receiveClientChunk`, so the pass over its root's imports
   * keeps it a css child and clears a failure that this bundle did not repeat.
   */
  receiveCssChild(this: Pinned<Graphs>, index: u32): void {
    const at = genericIndexGet<u32>(index);
    const file = this.client.bundledFiles.inner.valuesMut()[at];
    const content = file.content;
    if (content.kind === ContentKind.Unknown) {
      file.kind = BakeDevServerFileKind.Css;
      file.content = { kind: ContentKind.CssChild } as Content;
    } else if (content.kind !== ContentKind.CssChild) {
      return;
    }
    if (!file.failed) return;
    const failedInThisBundle = (failure: Pinned<SerializedFailure>): boolean => {
      const owner = failure.getOwner();
      if (owner.kind === OwnerKind.Client) {
        const owner2 = owner.value;
        if (genericIndexGet<u32>(owner2) === genericIndexGet<u32>(index)) return true;
      }
      return false;
    };
    if (this.incrementalResult.failuresAdded.all().some(x => failedInThisBundle(x))) return;
    this.client.bundledFiles.inner.valuesMut()[genericIndexGet<u32>(index)].failed = false;
    const owner = newOwnerPacked(Side.Client, genericIndexGet(index));
    const kv = this.bundlingFailures.fetchSwapRemove(owner, autoContextHash_OwnerPacked, autoContextEql_OwnerPacked);
    if (kv !== null) this.incrementalResult.failuresRemoved.push(kv[1]);
  }

  /**
   * An `@import`ed stylesheet gets no `receiveClientChunk`, so the pass over its root's imports
   * keeps it a css child and clears a failure that this bundle did not repeat.
   */
  receiveCssChildSideServer(this: Pinned<Graphs>, index: u32): void {
    const at = genericIndexGet<u32>(index);
    const file = this.server.bundledFiles.inner.valuesMut()[at];
    const content = file.content;
    if (content.kind === ContentKind.Unknown) {
      file.kind = BakeDevServerFileKind.Css;
      file.content = { kind: ContentKind.CssChild } as Content;
    } else if (content.kind !== ContentKind.CssChild) {
      return;
    }
    if (!file.failed) return;
    const failedInThisBundle = (failure: Pinned<SerializedFailure>): boolean => {
      const owner = failure.getOwner();
      if (owner.kind === OwnerKind.Client) {
        const owner2 = owner.value;
        if (genericIndexGet<u32>(owner2) === genericIndexGet<u32>(index)) return true;
      }
      return false;
    };
    if (this.incrementalResult.failuresAdded.all().some(x => failedInThisBundle(x))) return;
    this.server.bundledFiles.inner.valuesMut()[genericIndexGet<u32>(index)].failed = false;
    const owner = newOwnerPacked(Side.Client, genericIndexGet(index));
    const kv = this.bundlingFailures.fetchSwapRemove(owner, autoContextHash_OwnerPacked, autoContextEql_OwnerPacked);
    if (kv !== null) this.incrementalResult.failuresRemoved.push(kv[1]);
  }

  /**
   * Walks dependents (importers) outward from `fileIndex`, marking
   * visited files in `gts` to find the routes/HMR roots affected by a
   * change.
   */
  traceDependencies(
    this: Pinned<Graphs>,
    fileIndex: u32,
    gts: Pinned<GraphTraceState>,
    goal: TraceDependencyGoal,
    fromFileIndex: u32,
  ): void {
    if (gts.bits(Side.Client).isSet(genericIndexGet<u32>(fileIndex))) return;
    gts.bits(Side.Client).set(genericIndexGet<u32>(fileIndex));
    const file = genericIndexInit<u32>(genericIndexGet<u32>(fileIndex));
    const from = genericIndexInit<u32>(genericIndexGet<u32>(fromFileIndex));
    if (this.visitClientDependency(file, gts, goal, from).kind === ControlFlowKind.Break) return;
    const graph = this.client;
    // Certain files do not propagate updates to dependencies.
    if (goal === TraceDependencyGoal.StopAtBoundary) {
      if (
        graph.bundledFiles.inner
          .getValues<Pinned<File>, Vec<Pinned<File>>, Pinned<File>>()
          [genericIndexGet<u32>(fileIndex)].stopsDependencyTrace(Side.Client)
      )
        return;
    }
    // Recurse.
    let depIndex: u32 | null = graph.edgeLists.room[genericIndexGet<u32>(fileIndex)].firstDep;
    for (;;) {
      if (depIndex === null) break;
      const edge = pinned(this.client.edges.room[genericIndexGet<u32>(depIndex)].copy());
      depIndex = edge.nextDependency;
      this.traceDependencies(edge.dependency, gts, goal, fileIndex);
    }
  }

  /**
   * Walks dependents (importers) outward from `fileIndex`, marking
   * visited files in `gts` to find the routes/HMR roots affected by a
   * change.
   */
  traceDependenciesSideServer(
    this: Pinned<Graphs>,
    fileIndex: u32,
    gts: Pinned<GraphTraceState>,
    goal: TraceDependencyGoal,
    fromFileIndex: u32,
  ): void {
    if (gts.bits(Side.Server).isSet(genericIndexGet<u32>(fileIndex))) return;
    gts.bits(Side.Server).set(genericIndexGet<u32>(fileIndex));
    this.visitServerDependency(genericIndexInit(genericIndexGet(fileIndex)));
    const graph = this.server;
    // Certain files do not propagate updates to dependencies.
    if (goal === TraceDependencyGoal.StopAtBoundary) {
      if (
        graph.bundledFiles.inner
          .getValues<Pinned<File>, Vec<Pinned<File>>, Pinned<File>>()
          [genericIndexGet<u32>(fileIndex)].stopsDependencyTrace(Side.Server)
      )
        return;
    }
    // Recurse.
    let depIndex: u32 | null = graph.edgeLists.room[genericIndexGet<u32>(fileIndex)].firstDep;
    for (;;) {
      if (depIndex === null) break;
      const edge = pinned(this.server.edges.room[genericIndexGet<u32>(depIndex)].copy());
      depIndex = edge.nextDependency;
      this.traceDependenciesSideServer(edge.dependency, gts, goal, fileIndex);
    }
  }

  visitServerDependency(this: Pinned<Graphs>, fileIndex: u32): void {
    const file = this.server.bundledFiles.inner.getValues<Pinned<File>, Vec<Pinned<File>>, Pinned<File>>()[genericIndexGet<u32>(fileIndex)];
    const { isRoute, isClientComponentBoundary: isScb } = file;
    if (isRoute) {
      const routeIndexAndRecurseFlag = this.routeLookup.get(fileIndex, u32Hash, atomEq);
      if (routeIndexAndRecurseFlag === null) unreachable();
      this.incrementalResult.frameworkRoutesAffected.push(routeIndexAndRecurseFlag);
    }
    if (isScb) this.incrementalResult.clientComponentsAffected.push(fileIndex);
  }

  visitClientDependency(
    this: Pinned<Graphs>,
    fileIndex: u32,
    gts: Pinned<GraphTraceState>,
    goal: TraceDependencyGoal,
    fromFileIndex: u32,
  ): ControlFlow<true, true> {
    const file = this.client.bundledFiles.inner.getValues<Pinned<File>, Vec<Pinned<File>>, Pinned<File>>()[genericIndexGet<u32>(fileIndex)];
    const { isHmrRoot, htmlRouteBundleIndex: htmlRbi } = file;
    if (isHmrRoot) {
      const key = this.client.bundledFiles.inner.getKeys()[genericIndexGet<u32>(fileIndex)];
      const index = this.server.getFileIndex(key);
      if (index !== null) this.traceDependenciesSideServer(index, gts, goal, index);
    } else if (htmlRbi !== null) {
      // HTML modified or asset modified → hard reload; else soft.
      const hard =
        genericIndexEq(fromFileIndex, fileIndex) ||
        holdsFor(
          this.client.bundledFiles.inner.getValues<Pinned<File>, Vec<Pinned<File>>, Pinned<File>>()[genericIndexGet<u32>(fromFileIndex)]
            .content,
          content => content.kind === ContentKind.Asset,
        );
      const ir = this.incrementalResult;
      if (hard) ir.htmlRoutesHardAffected.push(htmlRbi);
      else ir.htmlRoutesSoftAffected.push(htmlRbi);
      if (goal === TraceDependencyGoal.StopAtBoundary) return { kind: ControlFlowKind.Break, value: true };
    }
    return { kind: ControlFlowKind.Continue, value: true };
  }

  /**
   * Walks imports inward from `fileIndex`, marking visited files in
   * `gts` to collect everything a bundle for this file must include.
   */
  traceImports(this: Pinned<Graphs>, fileIndex: u32, gts: Pinned<GraphTraceState>, goal: TraceImportGoal): void {
    if (gts.bits(Side.Client).isSet(genericIndexGet<u32>(fileIndex))) return;
    gts.bits(Side.Client).set(genericIndexGet<u32>(fileIndex));
    const file = genericIndexInit<u32>(genericIndexGet(fileIndex));
    if (this.visitClientImport(file, gts, goal).kind === ControlFlowKind.Break) return;
    // Recurse.
    let depIndex: u32 | null = this.client.edgeLists.room[genericIndexGet<u32>(fileIndex)].firstImport;
    for (;;) {
      if (depIndex === null) break;
      const edge = pinned(this.client.edges.room[genericIndexGet<u32>(depIndex)].copy());
      depIndex = edge.nextImport;
      this.traceImports(edge.imported, gts, goal);
    }
  }

  /**
   * Walks imports inward from `fileIndex`, marking visited files in
   * `gts` to collect everything a bundle for this file must include.
   */
  traceImportsSideServer(this: Pinned<Graphs>, fileIndex: u32, gts: Pinned<GraphTraceState>, goal: TraceImportGoal): void {
    if (gts.bits(Side.Server).isSet(genericIndexGet<u32>(fileIndex))) return;
    gts.bits(Side.Server).set(genericIndexGet<u32>(fileIndex));
    this.visitServerImport(genericIndexInit(genericIndexGet(fileIndex)), gts, goal);
    // Recurse.
    let depIndex: u32 | null = this.server.edgeLists.room[genericIndexGet<u32>(fileIndex)].firstImport;
    for (;;) {
      if (depIndex === null) break;
      const edge = pinned(this.server.edges.room[genericIndexGet<u32>(depIndex)].copy());
      depIndex = edge.nextImport;
      this.traceImportsSideServer(edge.imported, gts, goal);
    }
  }

  visitServerImport(this: Pinned<Graphs>, fileIndex: u32, gts: Pinned<GraphTraceState>, goal: TraceImportGoal): void {
    const f = this.server.bundledFiles.inner.getValues<Pinned<File>, Vec<Pinned<File>>, Pinned<File>>()[genericIndexGet<u32>(fileIndex)];
    const { isClientComponentBoundary: isScb, kind, failed } = f;
    // Server CSS files never have imports.
    if (isScb || kind === BakeDevServerFileKind.Css) {
      const key = this.server.bundledFiles.inner.getKeys()[genericIndexGet<u32>(fileIndex)];
      const index = this.client.getFileIndex(key);
      if (index !== null) this.traceImports(index, gts, goal);
    }
    if (goal === TraceImportGoal.FindErrors && failed) {
      const owner = newOwnerPacked(Side.Server, genericIndexGet(fileIndex));
      const serializedFailure = this.bundlingFailures.get_2(owner, autoContextHash_OwnerPacked, autoContextEql_OwnerPacked);
      if (serializedFailure === null) unreachable();
      const fail = pinned(serializedFailure.clone());
      gts.failures.push(fail);
    }
  }

  visitClientImport(this: Pinned<Graphs>, fileIndex: u32, gts: Pinned<GraphTraceState>, goal: TraceImportGoal): ControlFlow<true, true> {
    // A failed css root keeps its `CssRoot` content, so check for failures before the css check.
    if (
      goal === TraceImportGoal.FindErrors &&
      this.client.bundledFiles.inner.getValues<Pinned<File>, Vec<Pinned<File>>, Pinned<File>>()[genericIndexGet<u32>(fileIndex)].failed
    ) {
      const owner = newOwnerPacked(Side.Client, genericIndexGet(fileIndex));
      const serializedFailure = this.bundlingFailures.get_2(owner, autoContextHash_OwnerPacked, autoContextEql_OwnerPacked);
      if (serializedFailure === null) unreachable();
      const fail = pinned(serializedFailure.clone());
      gts.failures.push(fail);
      return { kind: ControlFlowKind.Break, value: true };
    }
    const f = this.client.bundledFiles.inner.getValues<Pinned<File>, Vec<Pinned<File>>, Pinned<File>>()[genericIndexGet<u32>(fileIndex)];
    const content = f.content;
    if (content.kind !== ContentKind.CssChild) {
      if (content.kind === ContentKind.CssRoot) {
        const id = content.value;
        if (goal === TraceImportGoal.FindCss) this.client.currentCssFiles.push(id);
        // CSS can't import JS, but an `@import` can fail to parse.
        if (goal !== TraceImportGoal.FindErrors) return { kind: ControlFlowKind.Break, value: true };
      }
    }
    if (goal === TraceImportGoal.FindClientModules) {
      const code = contentJsCode(
        this.client.bundledFiles.inner.getValues<Pinned<File>, Vec<Pinned<File>>, Pinned<File>>()[genericIndexGet<u32>(fileIndex)].content,
      );
      const len = code !== null ? code.length : 0;
      this.client.currentChunkParts.push(fileIndex);
      this.client.currentChunkLen += len;
    }
    return { kind: ControlFlowKind.Continue, value: true };
  }

  /**
   * `IncrementalGraph(side).insertStale` — adds a file to the graph in the
   * stale state without bundled content. Thin forwarder (spec :1295).
   */
  insertStale(this: Pinned<Graphs>, absPath: Bytes, bakeGraph: Graph): u32 {
    return this.insertStaleExtra(absPath, bakeGraph, RouteKind.NotRoute);
  }

  /**
   * `IncrementalGraph(side).insertStale` — adds a file to the graph in the
   * stale state without bundled content. Thin forwarder (spec :1295).
   */
  insertStaleSideServer(this: Pinned<Graphs>, absPath: Bytes, bakeGraph: Graph): u32 {
    return this.insertStaleExtraSideServer(absPath, bakeGraph, RouteKind.NotRoute);
  }

  /** `IncrementalGraph(side).insertStaleExtra` (spec :1300). */
  insertStaleExtra(this: Pinned<Graphs>, absPath: Bytes, bakeGraph: Graph, route: RouteKind): u32 {
    const graph = this.client;
    const gop = pinned(graph.bundledFiles.getOrPut(absPath, File.default2));
    const { index: idx, foundExisting } = gop;
    if (!foundExisting) aim<Bytes>(gop.keyPtr, kept(absPath));
    if (!foundExisting) graph.edgeLists.push(EdgeLists.default());
    graph.ensureStaleBitCapacity(true);
    graph.staleFiles.set(idx);
    // The rebuild replaces a css root's asset (`replaceAssetPath`) or drops it (`insertFailure`).
    if (graph.bundledFiles.inner.valuesMut()[idx].freeContent()) this.assets.unrefByPath(absPath);
    return genericIndexInit<u32>(idx >>> 0);
  }

  /** `IncrementalGraph(side).insertStaleExtra` (spec :1300). */
  insertStaleExtraSideServer(this: Pinned<Graphs>, absPath: Bytes, bakeGraph: Graph, route: RouteKind): u32 {
    const graph = this.server;
    const gop = pinned(graph.bundledFiles.getOrPut(absPath, File.default2));
    const { index: idx, foundExisting } = gop;
    if (foundExisting) {
      if (true && route === RouteKind.Route) gop.valuePtr.isRoute = true;
    } else {
      aim<Bytes>(gop.keyPtr, kept(absPath));
    }
    if (!foundExisting) graph.edgeLists.push(EdgeLists.default());
    graph.ensureStaleBitCapacity(true);
    graph.staleFiles.set(idx);
    const isSsrGraph = bakeGraph === Graph.Ssr;
    if (!foundExisting) {
      const next = pinned(
        new File(
          BakeDevServerFileKind.Unknown,
          /* failed */ false,
          /* isRsc */ !isSsrGraph,
          isSsrGraph,
          /* isClientComponentBoundary */ false,
          route === RouteKind.Route,
          /* isHmrRoot */ false,
          /* isSpecialFrameworkFile */ false,
          /* htmlRouteBundleIndex */ null,
          /* sourceMap */ sharedDefault(),
          { kind: ContentKind.Unknown },
        ),
      );
      graph.bundledFiles.inner.valuesMut()[idx] = next;
    } else if (isSsrGraph) {
      graph.bundledFiles.inner.valuesMut()[idx].isSsr = true;
    } else {
      graph.bundledFiles.inner.valuesMut()[idx].isRsc = true;
    }
    return genericIndexInit<u32>(idx >>> 0);
  }

  /** `IncrementalGraph(side).insertFailure` (spec :1419). */
  insertFailure(this: Pinned<Graphs>, key: InsertFailureKey, log: Log): void {
    const graph = this.client;
    let idx: usize;
    let parsedFor: Graph | null;
    if (key.kind === InsertFailureKeyKind.AbsPath) {
      const { first: absPath, second: bakeGraph } = key;
      const gop = pinned(graph.bundledFiles.getOrPut(absPath, File.default2));
      if (!gop.foundExisting) aim<Bytes>(gop.keyPtr, kept(absPath));
      const i = gop.index;
      if (!gop.foundExisting) graph.edgeLists.push(EdgeLists.default());
      idx = i;
      parsedFor = bakeGraph;
    } else {
      idx = key.value;
      parsedFor = null;
    }
    graph.ensureStaleBitCapacity(true);
    graph.staleFiles.set(idx);
    const file = graph.bundledFiles.inner.valuesMut()[idx];
    file.failed = true;
    if (true) {
      if (file.freeContent() || file.kind === BakeDevServerFileKind.Css) {
        this.assets.unrefByPath(this.client.bundledFiles.inner.getKeys()[idx]);
      }
    } else if (parsedFor !== null && parsedFor === Graph.Ssr) {
      file.isSsr = true;
    } else if (parsedFor !== null) {
      file.isRsc = true;
    }
    const failOwner = newOwnerPacked(Side.Client, idx >>> 0);
    // Errors print straight to the terminal; a stdio manager that could
    // re-render the error list alongside a REPL is a pending idea.
    log.print(errorWriter());
    const buf = pinned(GenericPath.new());
    const key2 = this.client.bundledFiles.inner.getKeys()[idx];
    const ownerDisplayName = routerGlueRelativePath(this.root, buf, key2);
    const failure = SerializedFailure.initFromLog(
      { kind: OwnerKind.Client, value: genericIndexInit<u32>(idx >>> 0) },
      ownerDisplayName,
      log.msgs.all(),
    );
    const failGop = pinned(this.bundlingFailures.getOrPutAutoContext(failOwner, SerializedFailure));
    this.incrementalResult.failuresAdded.push(failure.clone());
    if (failGop.foundExisting) {
      failGop.valuePtr.swapWith(failure);
      this.incrementalResult.failuresRemoved.push(failure);
    } else {
      failGop.valuePtr.become(failure);
    }
  }

  /** `IncrementalGraph(side).insertFailure` (spec :1419). */
  insertFailureSideServer(this: Pinned<Graphs>, key: InsertFailureKey, log: Log): void {
    const graph = this.server;
    let idx: usize;
    let parsedFor: Graph | null;
    if (key.kind === InsertFailureKeyKind.AbsPath) {
      const { first: absPath, second: bakeGraph } = key;
      const gop = pinned(graph.bundledFiles.getOrPut(absPath, File.default2));
      if (!gop.foundExisting) aim<Bytes>(gop.keyPtr, kept(absPath));
      const i = gop.index;
      if (!gop.foundExisting) graph.edgeLists.push(EdgeLists.default());
      idx = i;
      parsedFor = bakeGraph;
    } else {
      idx = key.value;
      parsedFor = null;
    }
    graph.ensureStaleBitCapacity(true);
    graph.staleFiles.set(idx);
    const file = graph.bundledFiles.inner.valuesMut()[idx];
    file.failed = true;
    if (false) {
      if (file.freeContent() || file.kind === BakeDevServerFileKind.Css) {
        this.assets.unrefByPath(this.client.bundledFiles.inner.getKeys()[idx]);
      }
    } else if (parsedFor !== null && parsedFor === Graph.Ssr) {
      file.isSsr = true;
    } else if (parsedFor !== null) {
      file.isRsc = true;
    }
    const failOwner = newOwnerPacked(Side.Server, idx >>> 0);
    // Errors print straight to the terminal; a stdio manager that could
    // re-render the error list alongside a REPL is a pending idea.
    log.print(errorWriter());
    const buf = pinned(GenericPath.new());
    const key2 = this.server.bundledFiles.inner.getKeys()[idx];
    const ownerDisplayName = routerGlueRelativePath(this.root, buf, key2);
    const failure = SerializedFailure.initFromLog(
      { kind: OwnerKind.Server, value: genericIndexInit<u32>(idx >>> 0) },
      ownerDisplayName,
      log.msgs.all(),
    );
    const failGop = pinned(this.bundlingFailures.getOrPutAutoContext(failOwner, SerializedFailure));
    this.incrementalResult.failuresAdded.push(failure.clone());
    if (failGop.foundExisting) {
      failGop.valuePtr.swapWith(failure);
      this.incrementalResult.failuresRemoved.push(failure);
    } else {
      failGop.valuePtr.become(failure);
    }
  }
}

const TAKE_JS_BUNDLE_TO_LIST_SERVER_Z: Bytes = zStrFromSliceWithNul(letters("({\u0000"));

const TAKE_JS_BUNDLE_TO_LIST_Z: Bytes = zStrFromSliceWithNul(letters('self[Symbol.for("bun:hmr")]({\n\u0000'));

const STEP: usize = 0x200;

function disconnectAndDeleteClientFile(self: DevServer, fileIndex: u32): void {
  const graph = self.graphs.client;
  const at = genericIndexGet<u32>(fileIndex);
  // must have no dependencies
  // Disconnect all imports.
  const old = graph.edgeLists.room[at].firstImport;
  graph.edgeLists.room[at] = graph.edgeLists.room[at].withFirstImport(null);
  let it: u32 | null = old;
  for (;;) {
    const edgeIndex = it;
    if (edgeIndex === null) break;
    const dep = pinned(graph.edges.room[genericIndexGet<u32>(edgeIndex)].copy());
    it = dep.nextImport;
    graph.disconnectEdgeFromDependencyList(edgeIndex);
    graph.freeEdge(edgeIndex);
  }
  // DirectoryWatchStore.Dep.source_file_path borrows this key; remove
  // any such dependencies before freeing it so they do not dangle.
  removeDependenciesForFile(self, fileIndex);
  // Free the key string and tombstone the slot. Cannot swap-remove since
  // FrameworkRouter / SerializedFailure hold FileIndices into this graph.
  // Tombstoned slots are not reused; a free-list is a pending idea.
  const graph2 = self.graphs.client;
  graph2.bundledFiles.inner.keysMut()[genericIndexGet<u32>(fileIndex)] = NOTHING;
}

/** The code is kept in `currentChunkCode` until `reset`. */
export function receiveServerChunk(
  self: DevServer,
  ctx: Pinned<HotUpdateContext>,
  index: Index,
  content: ReceiveChunkContent,
  isSsrGraph: boolean,
): void {
  const graph = self.graphs.server;
  const [fileIndex, foundExisting]: [u32, boolean] = graph.getOrPutChunkFile(ctx, index, content);
  const newKind = content.kind === ReceiveChunkContentKind.Js ? BakeDevServerFileKind.Js : BakeDevServerFileKind.Css;
  const scb = ctx.serverToClientBitset.isSet(index);
  const at = genericIndexGet<u32>(fileIndex);
  const f = graph.bundledFiles.inner.valuesMut()[at];
  const result = self.graphs.incrementalResult;
  if (!foundExisting) {
    f.become(
      new File(
        newKind,
        /* failed */ false,
        /* isRsc */ !isSsrGraph,
        isSsrGraph,
        /* isClientComponentBoundary */ scb,
        /* isRoute */ false,
        /* isHmrRoot */ false,
        /* isSpecialFrameworkFile */ false,
        /* htmlRouteBundleIndex */ null,
        /* sourceMap */ sharedDefault(),
        { kind: ContentKind.Unknown },
      ),
    );
    if (scb) result.clientComponentsAdded.push(fileIndex);
  } else {
    f.kind = newKind as BakeDevServerFileKind;
    if (isSsrGraph) f.isSsr = true;
    else f.isRsc = true;
    const old = f.failed;
    f.failed = false;
    if (old) {
      const owner = newOwnerPacked(Side.Server, genericIndexGet(fileIndex));
      const kv = self.graphs.bundlingFailures.fetchSwapRemove(owner, autoContextHash_OwnerPacked, autoContextEql_OwnerPacked);
      if (kv === null) unreachable();
      result.failuresRemoved.push(kv[1]);
    }
    if (scb) {
      f.isClientComponentBoundary = true;
      result.clientComponentsAdded.push(fileIndex);
    } else {
      if (!isSsrGraph) {
        const old = f.isClientComponentBoundary;
        f.isClientComponentBoundary = false;
        if (old) {
          result.clientComponentsRemoved.push(fileIndex);
          const key = graph.bundledFiles.inner.getKeys()[genericIndexGet<u32>(fileIndex)];
          const client = self.graphs.client;
          const clientIndex = client.getFileIndex(key);
          if (clientIndex !== null) {
            const i = genericIndexGet<u32>(clientIndex);
            if (client.edgeLists.room[i].firstDep !== null) {
              // Another client component imports it.
              client.bundledFiles.inner.valuesMut()[i].isHmrRoot = false;
            } else {
              disconnectAndDeleteClientFile(self, clientIndex);
            }
          }
        }
      }
    }
  }
  const graph2 = self.graphs.server;
  if (content.kind === ReceiveChunkContentKind.Js) {
    const { code, sourceMap } = content;
    const codeLen = code.length;
    const lineCount = immutableCountChar(code, 10) >>> 0;
    graph2.currentChunkCode.push(code);
    graph2.currentChunkLen += codeLen;
    let packed: PackedMapShared;
    if (sourceMap !== null && sourceMap.chunk.buffer.len() > 0 && sourceMap.escapedSource !== null) {
      const old = sourceMap.escapedSource;
      sourceMap.escapedSource = null;
      packed = { kind: SharedKind.Some, value: PackedMap.newNonEmpty(sourceMap.chunk, old) };
    } else {
      packed = { kind: SharedKind.LineCount, value: genericIndexInit<u32>(lineCount) };
    }
    graph2.currentChunkSourceMaps.push(new CurrentChunkSourceMapData(fileIndex, packed));
  }
}

/** The graph takes ownership of the code. */
export function receiveClientChunk(self: DevServer, ctx: Pinned<HotUpdateContext>, index: Index, content: ReceiveChunkContent): void {
  const graph = self.graphs.client;
  const fileIndex = graph.getOrPutChunkFile(ctx, index, content)[0];
  const x = graph.bundledFiles.inner.getValues<Pinned<File>, Vec<Pinned<File>>, Pinned<File>>()[genericIndexGet<u32>(fileIndex)];
  const { failed, htmlRouteBundleIndex, isSpecialFrameworkFile } = x;
  if (failed) {
    const owner = newOwnerPacked(Side.Client, genericIndexGet(fileIndex));
    const kv = self.graphs.bundlingFailures.fetchSwapRemove(owner, autoContextHash_OwnerPacked, autoContextEql_OwnerPacked);
    if (kv === null) unreachable();
    self.graphs.incrementalResult.failuresRemoved.push(kv[1]);
  }
  let newContent: Content;
  let newSourceMap: PackedMapShared;
  let codeLen: usize | null;
  if (content.kind === ReceiveChunkContentKind.Css) {
    const css = content.value;
    newContent = { kind: ContentKind.CssRoot, value: css };
    newSourceMap = { kind: SharedKind.None };
    codeLen = null;
  } else {
    const { code, sourceMap } = content;
    const len = code.length;
    const kind: Content = loaderIsJavascriptLike(ctx.loaders[index])
      ? { kind: ContentKind.Js, value: code }
      : { kind: ContentKind.Asset, value: code };
    // suspect behind #17956
    let sm: PackedMapShared;
    if (sourceMap !== null && sourceMap.chunk.buffer.len() > 0) {
      const old = sourceMap.escapedSource;
      sourceMap.escapedSource = null;
      sm = { kind: SharedKind.Some, value: PackedMap.newNonEmpty(sourceMap.chunk, old!) };
    } else {
      // Source-map concatenation needs to know how many newlines to skip.
      const count: u32 = kind.kind === ContentKind.Js || kind.kind === ContentKind.Asset ? immutableCountChar(kind.value, 10) >>> 0 : 0;
      sm = { kind: SharedKind.LineCount, value: genericIndexInit<u32>(count) };
    }
    newContent = kind;
    newSourceMap = sm;
    codeLen = len;
  }
  const next = pinned(
    new File(
      contentKind(newContent),
      /* failed */ false,
      /* isRsc */ false,
      /* isSsr */ false,
      /* isClientComponentBoundary */ false,
      /* isRoute */ false,
      /* isHmrRoot */ ctx.serverToClientBitset.isSet(index),
      isSpecialFrameworkFile,
      htmlRouteBundleIndex,
      newSourceMap,
      newContent,
    ),
  );
  graph.bundledFiles.inner.valuesMut()[genericIndexGet<u32>(fileIndex)] = next;
  if (codeLen !== null) {
    graph.currentChunkParts.push(fileIndex);
    graph.currentChunkLen += codeLen;
  }
}
