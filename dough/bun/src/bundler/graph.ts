"use on demand";
"use among threads";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { subarray, u64 } from "dough";
import type { CommonJSNamedExport, DynamicImportUse, ScopeUseList } from "../ast/ast-result.ts";
import type { Index } from "../ast/base.ts";
import type { ImportRecord } from "../ast/import-record.ts";
import type { AstRef, Range, Source } from "../ast/index.ts";
import type { Loader, SideEffects } from "../ast/loader.ts";
import type { ExportsKind, InlinedEnumValueDecoded, NamedExport, NamedImport, Part, TlaCheck } from "../ast/nodes.ts";
import type { Scope } from "../ast/scope.ts";
import { List } from "../ast/server-component-boundary.ts";
import type { Stmt } from "../ast/stmt.ts";
import type { AstSymbol } from "../ast/symbol.ts";
import type { Target } from "../ast/target.ts";
import { type AdditionalFile, InputFileColumnsMut, type InputFileFlags, ModuleMap } from "./index.ts";
import { IndexStringMap } from "./index-string-map.ts";
import type { ThreadPool } from "./thread-pool.ts";
import type { ArrayHashMap, StringArrayHashMap, StringHashMap } from "../collections/array-hash-map.ts";
import { MultiArrayListBundledAst, MultiArrayListGraphInputFile } from "../collections/index.ts";
import { OfBytes3 } from "../common/manuals.ts";
import type { StyleSheet } from "../css/css-parser.ts";
import type { ModuleType } from "../options-types/bundle-enums.ts";

export class Graph implements Value {
  constructor(
    /** Drops before `pool`, whose workers' arenas hold parts of each stylesheet. */
    readonly cssAsts: Inline<Pinned<Vec<Pinned<StyleSheet> | null>>>,
    /** Drops before the fields below, which tasks borrow. Boxed: its threads use it while the bundle thread changes the graph. */
    readonly pool: Pinned<ThreadPool>,
    /** Mapping user-specified entry points to their Source Index */
    readonly entryPoints: Inline<Pinned<Vec<Index>>>,
    /** Maps entry point source indices to their original specifiers (for virtual entries resolved by plugins) */
    readonly entryPointOriginalNames: Inline<Pinned<IndexStringMap>>,
    /** Every source index has an associated InputFile */
    readonly inputFiles: Inline<Pinned<MultiArrayListGraphInputFile>>,
    /**
     * Every source index has an associated Ast
     * When a parse is in progress / queued, it is `Ast.empty`
     */
    readonly ast: Inline<Pinned<MultiArrayListBundledAst>>,
    /**
     * During the scan + parse phase, this value keeps a count of the remaining
     * tasks. Once it hits zero, the scan phase ends and linking begins. Note
     * that if `deferredPending > 0`, it means there are plugin callbacks
     * to invoke before linking, which can initiate another scan phase.
     *
     * Increment and decrement this via `incrementScanCounter` and
     * `decrementScanCounter`, as asynchronous bundles check for `0` in the
     * decrement function, instead of at the top of the event loop.
     *
     * - Parsing a file (ParseTask and ServerComponentParseTask)
     * - onResolve and onLoad functions
     * - Resolving an onDefer promise
     */
    public pendingItems: u32,
    /**
     * When an `onLoad` plugin calls `.defer()`, the count from `pendingItems`
     * is "moved" into this counter (pending_items -= 1; deferred_pending += 1)
     *
     * When `pendingItems` hits zero and there are deferred pending tasks, those
     * tasks will be run, and the count is "moved" back to `pendingItems`
     */
    public deferredPending: u32,
    /** How many units of the two counters above are `onResolve` and `onLoad` requests. */
    public pluginRequests: u32,
    /**
     * Which deferred batch is being collected: bumped each time `drainDeferredTasks` moves the parked
     * units back, so a `Load` can tell whether its own unit is still parked. Only the bundle thread writes it.
     */
    public deferEpoch: u32,
    /**
     * The VM that owns the plugins is shutting down: `dispatch()` hands it nothing further (what it
     * holds comes back answered as cancelled) and the pass fails at its next checkpoint.
     */
    public cancelled: boolean,
    /** A map of build targets to their corresponding module graphs. */
    readonly buildGraphs: Inline<Lasting<Pinned<ModuleMap<u32, typeof OfBytes3>>[]>, 5>,
    /**
     * When Server Components is enabled, this holds a list of all boundary
     * files. This happens for all files with a "use <side>" directive.
     */
    readonly serverComponentBoundaries: Inline<Pinned<List>>,
    /**
     * Track HTML imports from server-side code
     * Each entry is the source index of the generated module that stands for an imported HTML file
     *
     * OutputPiece.Kind.HTMLManifest corresponds to indices into the array.
     */
    readonly htmlImports: Inline<Pinned<Vec<u32>>>,
    public estimatedFileLoaderCount: u32,
    /**
     * For Bake, a count of the CSS asts is used to make precise
     * pre-allocations without re-iterating the file listing.
     */
    public cssFileCount: u32,
    public kitReferencedServerData: boolean,
    public kitReferencedClientData: boolean,
    /**
     * Do any input_files have a secondary_path.len > 0?
     *
     * Helps skip a loop.
     */
    public hasAnySecondaryPaths: boolean,
    /** Do any input_files have a key_loader? Helps skip a loop. */
    public hasAnyKeyLoaders: boolean,
  ) {}

  moved(): Graph {
    return new Graph(
      this.cssAsts.moved(),
      this.pool,
      this.entryPoints.moved(),
      this.entryPointOriginalNames.moved(),
      this.inputFiles.moved(),
      this.ast.moved(),
      this.pendingItems,
      this.deferredPending,
      this.pluginRequests,
      this.deferEpoch,
      this.cancelled,
      this.buildGraphs.slice(),
      this.serverComponentBoundaries.moved(),
      this.htmlImports.moved(),
      this.estimatedFileLoaderCount,
      this.cssFileCount,
      this.kitReferencedServerData,
      this.kitReferencedClientData,
      this.hasAnySecondaryPaths,
      this.hasAnyKeyLoaders,
    );
  }

  static new(pool: Pinned<ThreadPool>): Graph {
    const moduleMap: [
      Pinned<ModuleMap<u32, typeof OfBytes3>>,
      Pinned<ModuleMap<u32, typeof OfBytes3>>,
      Pinned<ModuleMap<u32, typeof OfBytes3>>,
      Pinned<ModuleMap<u32, typeof OfBytes3>>,
      Pinned<ModuleMap<u32, typeof OfBytes3>>,
    ] = [
      pinned(ModuleMap.default<u32, typeof OfBytes3>(OfBytes3)),
      pinned(ModuleMap.default<u32, typeof OfBytes3>(OfBytes3)),
      pinned(ModuleMap.default<u32, typeof OfBytes3>(OfBytes3)),
      pinned(ModuleMap.default<u32, typeof OfBytes3>(OfBytes3)),
      pinned(ModuleMap.default<u32, typeof OfBytes3>(OfBytes3)),
    ];
    return new Graph(
      /* cssAsts */ new Vec<Pinned<StyleSheet> | null>(),
      pool,
      /* entryPoints */ new Vec<u32>(),
      /* entryPointOriginalNames */ IndexStringMap.default(),
      /* inputFiles */ new MultiArrayListGraphInputFile(
        new Vec<Pinned<Source>>(),
        /* secondaryPath */ new Vec<Pinned<Buf>>(),
        new Vec<Loader>(),
        new Vec<SideEffects>(),
        new Vec<Pinned<Vec<AdditionalFile>>>(),
        /* uniqueKeyForAdditionalFile */ new Vec<Bytes>(),
        /* contentHashForAdditionalFile */ new Vec<u64>(),
        /* flags */ new Buf(),
        new Vec<Loader | null>(),
        /* len */ 0,
      ),
      new MultiArrayListBundledAst(
        /* approximateNewlineCount */ new Vec<u32>(),
        /* nestedScopeSlotCounts */ new Vec<Lasting<u32[]>>(),
        new Vec<ExportsKind>(),
        new Vec<ModuleType>(),
        new Vec<Pinned<Vec<Pinned<ImportRecord>>>>(),
        /* hashbang */ new Vec<Bytes>(),
        /* directives */ new Vec<Lasting<Stmt[]>>(),
        /* exportDefaultAliasOfImport */ new Vec<u64>(),
        /* parts */ new Vec<Pinned<Vec<Pinned<Part>>>>(),
        /* urlForCss */ new Vec<Bytes>(),
        new Vec<Pinned<Vec<Pinned<AstSymbol>>>>(),
        /* moduleScope */ new Vec<Pinned<Scope>>(),
        /* charFreq */ new Vec<Lasting<i32[]> | null>(),
        /* exportsRef */ new Vec<u64>(),
        /* moduleRef */ new Vec<u64>(),
        /* wrapperRef */ new Vec<u64>(),
        /* topLevelAwaitKeyword */ new Vec<Range>(),
        new Vec<TlaCheck>(),
        new Vec<Pinned<ArrayHashMap<AstRef, Pinned<NamedImport>>>>(),
        new Vec<Pinned<StringArrayHashMap<NamedExport>>>(),
        /* exportStarImportRecords */ new Vec<Pinned<Vec<u32>>>(),
        /* dynamicImportAliases */ new Vec<Pinned<ArrayHashMap<u32, DynamicImportUse>>>(),
        /* topLevelSymbolsToParts */ new Vec<Pinned<ArrayHashMap<AstRef, Pinned<Vec<u32>>>>>(),
        /* scopeUses */ new Vec<ScopeUseList>(),
        new Vec<Pinned<StringArrayHashMap<Pinned<CommonJSNamedExport>>>>(),
        /* redirectImportRecordIndex */ new Vec<u32>(),
        new Vec<Target>(),
        /* tsEnums */ new Vec<
          Pinned<ArrayHashMap<AstRef, Pinned<StringHashMap<InlinedEnumValueDecoded, Vec<InlinedEnumValueDecoded>, typeof OfBytes3>>>>
        >(),
        /* flags */ new Vec<u16>(),
        /* len */ 0,
      ),
      /* pendingItems */ 0,
      /* deferredPending */ 0,
      /* pluginRequests */ 0,
      /* deferEpoch */ 0,
      /* cancelled */ false,
      /* buildGraphs */ [moduleMap[0], moduleMap[1], moduleMap[2], moduleMap[3], moduleMap[4]],
      /* serverComponentBoundaries */ List.default(),
      /* htmlImports */ new Vec<u32>(),
      /* estimatedFileLoaderCount */ 0,
      /* cssFileCount */ 0,
      /* kitReferencedServerData */ false,
      /* kitReferencedClientData */ false,
      /* hasAnySecondaryPaths */ false,
      /* hasAnyKeyLoaders */ false,
    );
  }

  pathToSourceIndexMap(this: Pinned<Graph>, target: Target): Pinned<ModuleMap<u32, typeof OfBytes3>> {
    return this.buildGraphs[target];
  }
}

export function cssAstsPut(self: Pinned<Vec<Pinned<StyleSheet> | null>>, sourceIndex: usize, sheet: Pinned<StyleSheet>): void {
  "use inline";
  if (self.length <= sourceIndex) self.resizeWith(sourceIndex + 1, () => null);
  self.room[sourceIndex] = sheet;
}

export function multiArrayListSplitMut(self: Pinned<MultiArrayListGraphInputFile>): InputFileColumnsMut {
  "use inline";
  const len = self.len;
  return new InputFileColumnsMut(
    subarray(self.source.room, 0, len),
    subarray(self.loader.room, 0, len),
    subarray(self.additionalFiles.room, 0, len),
    subarray(self.uniqueKeyForAdditionalFile.room, 0, len),
    subarray(self.contentHashForAdditionalFile.room, 0, len),
    subarray(self.keyLoader.room, 0, len),
  );
}

export function multiArrayListItemsAdditionalFiles(self: Pinned<MultiArrayListGraphInputFile>): Lasting<Pinned<Vec<AdditionalFile>>[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.additionalFiles.all();
}

export function multiArrayListItemsFlags(self: Pinned<MultiArrayListGraphInputFile>): Bytes {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.flags.bytes();
}

export function multiArrayListItemsKeyLoader(self: Pinned<MultiArrayListGraphInputFile>): Lasting<(Loader | null)[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.keyLoader.all();
}

export function multiArrayListItemsLoader(self: Pinned<MultiArrayListGraphInputFile>): Lasting<Loader[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.loader.all();
}

export function multiArrayListItemsSecondaryPath(self: Pinned<MultiArrayListGraphInputFile>): Lasting<Pinned<Buf>[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.secondaryPath.all();
}

export function multiArrayListItemsSideEffects(self: Pinned<MultiArrayListGraphInputFile>): Lasting<SideEffects[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.sideEffects.all();
}

export function multiArrayListItemsSource(self: Pinned<MultiArrayListGraphInputFile>): Lasting<Pinned<Source>[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.source.all();
}

export function multiArrayListItemsUniqueKeyForAdditionalFile(self: Pinned<MultiArrayListGraphInputFile>): Lasting<Bytes[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.uniqueKeyForAdditionalFile.all();
}

export function multiArrayListItemsAdditionalFilesMut(self: Pinned<MultiArrayListGraphInputFile>): Lasting<Pinned<Vec<AdditionalFile>>[]> {
  return self.additionalFiles.all();
}

export function multiArrayListItemsContentHashForAdditionalFileMut(self: Pinned<MultiArrayListGraphInputFile>): Lasting<u64[]> {
  return self.contentHashForAdditionalFile.all();
}

export function multiArrayListItemsFlagsMut(self: Pinned<MultiArrayListGraphInputFile>): Bytes {
  return self.flags.bytes();
}

export function multiArrayListItemsLoaderMut(self: Pinned<MultiArrayListGraphInputFile>): Lasting<Loader[]> {
  return self.loader.all();
}

export function multiArrayListItemsSideEffectsMut(self: Pinned<MultiArrayListGraphInputFile>): Lasting<SideEffects[]> {
  return self.sideEffects.all();
}

export function multiArrayListItemsSourceMut(self: Pinned<MultiArrayListGraphInputFile>): Lasting<Pinned<Source>[]> {
  return self.source.all();
}

export function multiArrayListItemsUniqueKeyForAdditionalFileMut(self: Pinned<MultiArrayListGraphInputFile>): Lasting<Bytes[]> {
  return self.uniqueKeyForAdditionalFile.all();
}

/** Set when a barrel-eligible file has `export * from` this file. */
export const INPUT_FILE_FLAGS_IS_EXPORT_STAR_TARGET: InputFileFlags = 1 << 1;

/** `source.contents` is what an `onLoad` plugin returned, not what is in the file. */
export const INPUT_FILE_FLAGS_IS_LOADED_BY_PLUGIN: InputFileFlags = 1 << 2;
