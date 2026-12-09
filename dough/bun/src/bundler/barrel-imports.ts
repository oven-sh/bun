"use on demand";
"use among threads";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, NOTHING, isSame } from "../../rust/bytes.ts";
import { orderOf } from "../../rust/core.ts";
import { givenUp } from "../../rust/pointers.ts";
import { Vec, pinned, sortPart, vecOf } from "../../rust/vec.ts";
import { letters } from "dough";
import type { DynamicImportUse } from "../ast/ast-result.ts";
import { indexIsValid } from "../ast/base.ts";
import {
  FLAGS_IS_BARREL_DEFERRED,
  FLAGS_IS_INTERNAL,
  FLAGS_IS_UNUSED,
  FLAGS_WAS_ORIGINALLY_BARE_IMPORT,
  type ImportRecord,
} from "../ast/import-record.ts";
import { type AstRef, ImportKind, refEq, refHash } from "../ast/index.ts";
import { SideEffects } from "../ast/loader.ts";
import type { NamedExport, NamedImport } from "../ast/nodes.ts";
import type { Target } from "../ast/target.ts";
import { type BundleV2, PluginAnswerKind } from "./bundle-v2.ts";
import {
  multiArrayListItemsDynamicImportAliases,
  multiArrayListItemsExportStarImportRecords,
  multiArrayListItemsImportRecords,
  multiArrayListItemsImportRecordsMut,
  multiArrayListItemsNamedExports,
  multiArrayListItemsNamedImports,
  multiArrayListItemsTarget,
} from "./bundled-ast.ts";
import { ThrownBundlerErrorError } from "./error.ts";
import { INPUT_FILE_FLAGS_IS_EXPORT_STAR_TARGET, multiArrayListItemsFlags } from "./graph.ts";
import type { DevServerHandle, ModuleMap } from "./index.ts";
import { type Result, ResultValueKind } from "./parse-task.ts";
import { ArrayHashMap, AutoContext, StringArrayHashMap } from "../collections/array-hash-map.ts";
import { autoBitSetInitEmpty, autoBitSetIsSet, autoBitSetSet } from "../collections/bit-set.ts";
import type { OfBytes3 } from "../common/manuals.ts";
import type { Path } from "../paths/index.ts";
import { BackRef } from "../ptr/index.ts";

export const enum RequestedExportsKind {
  All,
  Partial,
}
export type RequestedExports =
  | { readonly kind: RequestedExportsKind.All }
  | { readonly kind: RequestedExportsKind.Partial; readonly value: Pinned<StringArrayHashMap<true>> };

function requestedExportsDefault(): RequestedExports {
  return { kind: RequestedExportsKind.Partial, value: StringArrayHashMap.default2<true>() };
}

function requestedExportsLookup(map: Lasting<(RequestedExports | null)[]>, idx: u32): RequestedExports | null {
  return idx < map.length ? map[idx] : null;
}

class BarrelExportResolution implements Value {
  constructor(
    readonly importRecordIndex: u32,
    /** The original alias in the source module (e.g. "d" for `export { d as c }`) */
    readonly originalAlias: Bytes | null,
    /**
     * True when the underlying import is `import * as ns` — propagation
     * through this export must treat the target as needing all exports.
     */
    readonly aliasIsStar: boolean,
  ) {}
}

/**
 * Look up an export name → import_record_index by chasing
 * named_exports[alias].ref through named_imports.
 * Also returns the original alias from the source module for BFS propagation.
 */
function resolveBarrelExport(
  alias: Bytes,
  namedExports: Pinned<StringArrayHashMap<NamedExport>>,
  namedImports: Pinned<ArrayHashMap<AstRef, Pinned<NamedImport>>>,
): BarrelExportResolution | null {
  const exportEntry = namedExports.get(alias);
  if (exportEntry === null) return null;
  const importEntry = namedImports.get(exportEntry.ref_, refHash, refEq);
  if (importEntry === null) return null;
  return new BarrelExportResolution(importEntry.importRecordIndex, importEntry.alias, importEntry.aliasIsStar);
}

/**
 * Analyze a parsed file to determine if it's a barrel and mark unneeded
 * import records as is_unused so they won't be resolved. Runs BEFORE resolution.
 *
 * A file qualifies as a barrel if:
 * 1. It has `sideEffects: false` or is in `optimizeImports`, AND
 * 2. All named exports are re-exports (no local definitions), AND
 * 3. It is not an export star target of another barrel.
 *
 * Export * records are never deferred (always resolved) to avoid circular races.
 */
export function applyBarrelOptimization(this_: BundleV2, parseResult: Pinned<Result>): void {
  "use inline";
  // bun.handleOom: Rust aborts on OOM via the global arena; unwrap is for
  // bun_collections ops that still surface AllocError.
  applyBarrelOptimizationImpl(this_, parseResult);
}

function applyBarrelOptimizationImpl(this_: BundleV2, parseResult: Pinned<Result>): void {
  const result = parseResult.value;
  if (result.kind !== ResultValueKind.Success) return;
  const result2 = result.value;
  const sourceIndex = result2.source.index;
  const oi = this_.transpiler.options.optimizeImports;
  const isExplicit = oi !== null && oi.map.contains(result2.packageName);
  const isSideEffectsFalse = result2.sideEffects === SideEffects.NoSideEffectsPackageJson;
  if (!isExplicit && !isSideEffectsFalse) return;
  // An entry point's exports are the public interface of the build. No file
  // imports an entry point, so nothing seeds `requestedExports` for it and a
  // deferred record would never be un-deferred. The linked output would then
  // emit the export clause with the re-exported bindings shaken away.
  if (this_.graph.entryPoints.all().some(x => x === sourceIndex)) return;
  const ast = result2.ast;
  if (ast.importRecords.length === 0) return;
  if (ast.namedExports.inner.count() === 0 && ast.exportStarImportRecords.length === 0) return;
  // Verify pure barrel: all named exports must be re-exports
  for (const entry of ast.namedExports.inner.getValues<NamedExport, Vec<NamedExport>, NamedExport>()) {
    if (ast.namedImports.get(entry.ref_, refHash, refEq) === null) return;
  }
  // If this barrel is a star target of another barrel, can't safely defer
  if (
    (multiArrayListItemsFlags(this_.graph.inputFiles)[sourceIndex] & INPUT_FILE_FLAGS_IS_EXPORT_STAR_TARGET) ===
    INPUT_FILE_FLAGS_IS_EXPORT_STAR_TARGET
  )
    return;
  // Check requested_exports to see which exports were already requested by
  // files parsed before this barrel. scheduleBarrelDeferredImports records
  // requests eagerly as each file is processed, so we don't need to scan
  // the graph.
  // import * already seen — load everything
  const requestedExports = requestedExportsLookup(this_.requestedExports.all(), sourceIndex);
  if (requestedExports !== null && requestedExports.kind === RequestedExportsKind.All) return;
  const requested = requestedExports !== null && requestedExports.kind === RequestedExportsKind.Partial ? requestedExports.value : null;
  // Build the set of needed import_record_indices from already-requested
  // export names. Export * records are always needed.
  const neededRecords = pinned(ArrayHashMap.default2<u32, true, AutoContext, typeof AutoContext>(AutoContext));
  for (const recordIdx of ast.exportStarImportRecords.all()) neededRecords.putAutoContext(recordIdx, true);
  if (requested !== null) {
    for (const key of requested.inner.getKeys()) {
      const resolution = resolveBarrelExport(key, ast.namedExports, ast.namedImports);
      if (resolution !== null) neededRecords.putAutoContext(resolution.importRecordIndex, true);
    }
  }
  // Dev server: also include exports persisted from previous builds. This
  // handles the case where file A imports Alpha from the barrel (previous
  // build) and file B adds Beta (current build). Without this, Alpha would
  // be re-deferred because only B's requests are in requested_exports.
  // `DevServerHandle` is `Copy`; copied out so the `&self` borrow
  // doesn't conflict with later `&mut this.requestedExports`.
  const devHandle = this_.devServerHandle();
  if (devHandle !== null) {
    const needed = devHandle.barrelNeededExports()!;
    const persisted = needed.get(result2.source.path.text);
    if (persisted !== null) {
      const iterator = pinned(persisted.inner.getKeys());
      for (let alias = iterator.next(); alias !== null; alias = iterator.next()) {
        const resolution = resolveBarrelExport(alias, ast.namedExports, ast.namedImports);
        if (resolution !== null) neededRecords.putAutoContext(resolution.importRecordIndex, true);
      }
    }
  }
  // When HMR is active, ConvertESMExportsForHmr deduplicates import records
  // by path — two `export { ... } from './utils.js'` blocks get merged into
  // one record. The surviving record might be the one barrel optimization
  // would mark as unused (its exports not needed), while the other record
  // (whose exports ARE needed) gets marked unused by HMR dedup. To prevent
  // both records from ending up unused, promote needed_records to cover ALL
  // import records that share a path with any needed record.
  if (devHandle !== null) {
    // Collect paths of needed records.
    const neededPaths = pinned(StringArrayHashMap.default2<true>());
    for (const recIdx of neededRecords.getKeys()) {
      if (recIdx < ast.importRecords.length) neededPaths.putTrue(ast.importRecords.room[recIdx].path.text, true);
    }
    // Add all records sharing a needed path to the needed set.
    for (const entry of ast.namedExports.inner.getValues<NamedExport, Vec<NamedExport>, NamedExport>()) {
      const imp = ast.namedImports.get(entry.ref_, refHash, refEq);
      if (imp !== null) {
        if (imp.importRecordIndex < ast.importRecords.length) {
          if (neededPaths.contains(ast.importRecords.room[imp.importRecordIndex].path.text))
            neededRecords.putAutoContext(imp.importRecordIndex, true);
        }
      }
    }
  }
  // Defer unneeded named re-export records: is_unused keeps them out of
  // resolution and linking, is_barrel_deferred lets un_defer_record tell them
  // from the records the parser marked is_unused.
  let hasDeferrals: boolean = false;
  // Borrowck: collect (ref_, import_record_index)
  // pairs first so we can mutate `ast.importRecords` without aliasing
  // `ast.namedExports`/`ast.namedImports`.
  const end = ast.namedExports.inner.count();
  for (let i = 0; i < end; i++) {
    const entry = ast.namedExports.inner.getValues<NamedExport, Vec<NamedExport>, NamedExport>()[i];
    const imp = ast.namedImports.get(entry.ref_, refHash, refEq);
    if (imp !== null) {
      const iri = imp.importRecordIndex;
      if (!neededRecords.containsU32(iri)) {
        if (iri < ast.importRecords.length) {
          ast.importRecords.room[iri].flags = (ast.importRecords.room[iri].flags | (FLAGS_IS_UNUSED | FLAGS_IS_BARREL_DEFERRED)) >>> 0;
          hasDeferrals = true;
        }
      }
    }
  }
  if (hasDeferrals) {
    // Merge with existing entry (keep already-requested names) or create new
    if (sourceIndex >= this_.requestedExports.length) {
      const x = sourceIndex + 1;
      const x2 = (): RequestedExports | null => null;
      this_.requestedExports.resizeWith(x, x2);
    }
    if (this_.requestedExports.room[sourceIndex] === null) this_.requestedExports.room[sourceIndex] = requestedExportsDefault();
    // Register with DevServer so isFileCached returns null for this barrel,
    // ensuring it gets re-parsed on every incremental build. This is needed
    // because the set of needed exports can change when importing files change.
    if (devHandle !== null) {
      try {
        devHandle.registerBarrelWithDeferrals(result2.source.path.text);
      } catch (e) {
        if (!(e instanceof ThrownBundlerErrorError)) throw e;
        givenUp();
      }
    }
  }
}

/**
 * Make a record that `applyBarrelOptimization` deferred live again. Returns true if the
 * record was un-deferred. A record that is is_unused for another reason (an unused
 * TypeScript import, a macro import, an HMR duplicate) is not deferred and stays as it is.
 */
function unDeferRecord(importRecords: Pinned<Vec<Pinned<ImportRecord>>>, recordIdx: usize): boolean {
  "use inline";
  if (recordIdx >= importRecords.length) return false;
  const rec = importRecords.room[recordIdx];
  if ((rec.flags & FLAGS_IS_BARREL_DEFERRED) === 0) return false;
  rec.flags = (rec.flags & ~(FLAGS_IS_UNUSED | FLAGS_IS_BARREL_DEFERRED)) >>> 0;
  return true;
}

/** A module that became an entry point after an import made it: the build's users can read every export. */
export function requestEveryExport(this_: BundleV2, sourceIndex: u32): void {
  if (sourceIndex >= this_.requestedExports.length) {
    const x = sourceIndex + 1;
    const x2 = (): RequestedExports | null => null;
    this_.requestedExports.resizeWith(x, x2);
  }
  if (this_.requestedExports.room[sourceIndex] === null) this_.requestedExports.room[sourceIndex] = requestedExportsDefault();
  this_.requestedExports.room[sourceIndex] = { kind: RequestedExportsKind.All } as RequestedExports | null;
}

/**
 * The record's patched source_index, or (dev server, where indices are left
 * unset on import records) a path-map lookup.
 */
function recordTarget(
  rec: Pinned<ImportRecord>,
  map: BackRef<Pinned<ModuleMap<u32, typeof OfBytes3>>, Pinned<ModuleMap<u32, typeof OfBytes3>>> | null,
): u32 | null {
  "use inline";
  if (indexIsValid(rec.sourceIndex)) return rec.sourceIndex;
  if (map === null) return null;
  return map.get<Pinned<ModuleMap<u32, typeof OfBytes3>>>().getPath(rec.path);
}

/**
 * The export names the result of `import()` / `require()` record `idx` can
 * be read by, when the parser accounted for every use of it: the names read
 * off it, and the one the call itself reads (`await` reads `then`; `require()`
 * of an ES module returns its `module.exports` export). `null`: every export.
 */
function callReads(
  uses: Pinned<ArrayHashMap<u32, DynamicImportUse>>,
  devServer: boolean,
  idx: usize,
  kind: ImportKind,
): Lasting<Bytes[]> | null {
  if (devServer) return null;
  const dynamicUse = uses.getU32(idx >>> 0);
  if (dynamicUse === null) return null;
  const implicit = kind === ImportKind.Require ? letters("module.exports") : letters("then");
  const all = dynamicUse.aliases;
  const vec = pinned(new Vec<Bytes>());
  for (const item of all) vec.push(item);
  for (const item of [implicit] as const) vec.push(item);
  return vec.all();
}

/** BFS work queue item: un-defer an export from a barrel. */
export class BarrelWorkItem implements Value {
  constructor(
    readonly barrelSourceIndex: u32,
    readonly alias: Bytes,
    readonly isStar: boolean,
  ) {}
}

/**
 * Resolve the records the BFS just un-deferred in one barrel (`unDeferred`,
 * ascending indices), schedule their modules, and patch their source indices.
 */
function resolveBarrelRecords(this_: BundleV2, barrelIdx: u32, unDeferred: Lasting<u32[]>): i32 {
  "use inline";
  const target = multiArrayListItemsTarget(this_.graph.ast)[barrelIdx];
  return this_.resolveRecordsOfParsedFile(barrelIdx, target, unDeferred, { kind: PluginAnswerKind.NotAsked });
}

/**
 * After a new file's import records are patched with source_indices,
 * record what this file requests from each target in requested_exports
 * (eagerly, before barrels are known), then BFS through barrel chains
 * to un-defer needed records. Each un-deferred record is resolved at once
 * through resolveImportRecords (same path as initial resolution), so the BFS
 * can continue into the module it points at.
 * Returns the number of newly scheduled parse tasks.
 */
export function scheduleBarrelDeferredImports(this_: BundleV2, resultSourceIndex: u32, resultAstTarget: Target): i32 {
  // `result.ast` is *moved*
  // into `graph.ast` before this fn runs, so this fn reads the just-written
  // `graph.ast[result_source_index]`. Phase 1/2 only read
  // `importRecords` / `namedImports` for THIS index; the BFS (Phase 3)
  // takes fresh `&mut graph.ast` borrows after these raw reads are dead.
  //
  // `graph.ast` SoA columns are not reallocated for the duration of this fn
  // (no `graph.ast.append`/`set`); `items_*_mut()` in the BFS only re-slices
  // the existing backing. The backrefs below are dereferenced only during
  // Phase 1/2 (queue seeding), strictly before the BFS takes any `&mut` to
  // the same column. `BackRef` detaches the borrowck lifetime so later
  // `&mut this.*` borrows don't conflict.
  const fileImportRecords = BackRef.new<Pinned<Vec<Pinned<ImportRecord>>>>(
    multiArrayListItemsImportRecords(this_.graph.ast)[resultSourceIndex],
  );
  const fileNamedImports = BackRef.new(multiArrayListItemsNamedImports(this_.graph.ast)[resultSourceIndex]);
  const fileDynamicUses = BackRef.new(multiArrayListItemsDynamicImportAliases(this_.graph.ast)[resultSourceIndex]);
  // `DevServerHandle` copied out so `&mut this.*` field borrows
  // don't conflict with the `&self` accessor.
  const devHandle = this_.devServerHandle();
  // Phase 1: Seed — eagerly record what this file requests from each target.
  // This runs for every file, even before any barrels are known. When a barrel
  // is later parsed, applyBarrelOptimization reads these pre-recorded requests
  // to decide which exports to keep. O(file's imports) per file.
  // In dev server mode, patchImportRecordSourceIndices skips saving source_indices
  // on import records (the dev server uses path-based identifiers instead). But
  // barrel optimization requires source_indices to seed requested_exports and to
  // BFS un-defer records. Resolve paths → source_indices here as a fallback.
  //
  // Borrowck: `pathToSourceIndexMap` borrows
  // `&mut this.graph`; wrap in `BackRef` so the long-lived read borrow
  // doesn't conflict with `&mut this.requestedExports` /
  // `&mut this.graph.ast` below. The map struct sits at a stable address in
  // `graph.build_graphs[target]`; `resolveBarrelRecords` may grow it
  // through its own `&mut` reborrow, but no `&mut` is live when this
  // `BackRef` is dereferenced (`recordTarget` re-derefs fresh each call).
  const pathToSourceIndexMap = devHandle !== null ? BackRef.new(this_.pathToSourceIndexMap(resultAstTarget)) : null;
  // Read-only deref — valid through Phase 2 (see the raw-read note above).
  const fileImportRecords2 = fileImportRecords.get<Pinned<Vec<Pinned<ImportRecord>>>>();
  // Build a set of import_record_indices that have named_imports entries,
  // so we can detect bare imports (those with no specific export bindings).
  let namedIrIndices = autoBitSetInitEmpty(fileImportRecords2.length);
  // In HMR, ConvertESMExportsForHmr deduplicates import records by path:
  // two `import { X } from 'mod'` statements become one, and the second
  // record is marked is_unused=true. resolveImportRecords then skips those
  // records, so their path.text stays as the raw specifier while the
  // surviving record's path.text becomes the resolved absolute path.
  // named_imports entries created for the dedup'd record still point at
  // its index, so the direct path lookup below fails for those entries.
  // Build a fallback: raw specifier → surviving record's resolved path,
  // using non-unused records in this file. See #28886.
  const dedupFallback = pinned(StringArrayHashMap.default2<Pinned<Path>>());
  if (devHandle !== null) {
    for (const irProbe of fileImportRecords2.all()) {
      if ((irProbe.flags & FLAGS_IS_UNUSED) !== 0 || (irProbe.flags & FLAGS_IS_INTERNAL) !== 0) continue;
      if (irProbe.originalPath.length === 0) continue;
      if (isSame(irProbe.originalPath, irProbe.path.text)) continue;
      dedupFallback.putPath(irProbe.originalPath, irProbe.path.copy());
    }
  }
  // Read-only deref — valid through Phase 2 (see the raw-read note above).
  for (const ni of fileNamedImports
    .get<Pinned<ArrayHashMap<AstRef, Pinned<NamedImport>>>>()
    .getValues<Pinned<NamedImport>, Vec<Pinned<NamedImport>>, Pinned<NamedImport>>()) {
    if (ni.importRecordIndex >= fileImportRecords2.length) continue;
    const ir = fileImportRecords2.room[ni.importRecordIndex];
    // A name destructured from `import()` / `require()` is a named import
    // too, but the call needs every export (see below).
    const kind = ir.kind;
    if (kind === ImportKind.Require || kind === ImportKind.Dynamic) continue;
    namedIrIndices = autoBitSetSet(namedIrIndices, ni.importRecordIndex);
    let resolvedPath: Pinned<Path>;
    if ((ir.flags & FLAGS_IS_UNUSED) !== 0) {
      const path = dedupFallback.get(ir.path.text);
      resolvedPath = path !== null ? path.copy() : ir.path.copy();
    } else {
      resolvedPath = ir.path.copy();
    }
    let target: u32;
    if (indexIsValid(ir.sourceIndex)) {
      target = ir.sourceIndex;
    } else if (pathToSourceIndexMap !== null) {
      const t = pathToSourceIndexMap.get<Pinned<ModuleMap<u32, typeof OfBytes3>>>().getPath(resolvedPath);
      if (t !== null) target = t;
      else continue;
    } else {
      continue;
    }
    if (target >= this_.requestedExports.length) {
      const x = target + 1;
      const x2 = (): RequestedExports | null => null;
      this_.requestedExports.resizeWith(x, x2);
    }
    const found = this_.requestedExports.room[target] !== null;
    if (this_.requestedExports.room[target] === null) this_.requestedExports.room[target] = requestedExportsDefault();
    if (ni.aliasIsStar) {
      this_.requestedExports.room[target] = { kind: RequestedExportsKind.All } as RequestedExports | null;
    } else {
      const aliasPtr = ni.alias;
      if (aliasPtr !== null) {
        const requestedExport = this_.requestedExports.room[target]!;
        if (requestedExport.kind !== RequestedExportsKind.All) requestedExport.value.putTrue(aliasPtr, true);
        // Persist the export request on DevServer so it survives across builds.
        if (devHandle !== null) persistBarrelExport(devHandle, resolvedPath.text, aliasPtr);
      }
    }
  }
  // Handle import records without named bindings (not in named_imports).
  // - `import "x"` (bare statement): tree-shakeable with sideEffects: false — skip.
  // - `require("x")`: synchronous, needs full module — always mark as .all.
  // - `import("x")`: returns the full module namespace at runtime — consumer
  //   can destructure or access any export. Must mark as .all. We cannot
  //   safely assume which exports will be used.
  const importRecords = fileImportRecords2.all();
  for (let idx = 0; idx < importRecords.length; idx++) {
    const ir = importRecords[idx];
    const target = recordTarget(ir, pathToSourceIndexMap);
    if (target === null) continue;
    if ((ir.flags & FLAGS_IS_INTERNAL) !== 0) continue;
    if (autoBitSetIsSet(namedIrIndices, idx)) continue;
    if ((ir.flags & FLAGS_WAS_ORIGINALLY_BARE_IMPORT) !== 0) continue;
    const kind = ir.kind as ImportKind;
    if (kind === ImportKind.Require || kind === ImportKind.Dynamic) {
      // require() and import() expose the full module namespace: preserve
      // every export, unless the parser saw each name the result is read by.
      if (target >= this_.requestedExports.length) {
        const x = target + 1;
        const x2 = (): RequestedExports | null => null;
        this_.requestedExports.resizeWith(x, x2);
      }
      const found = this_.requestedExports.room[target] !== null;
      if (this_.requestedExports.room[target] === null) this_.requestedExports.room[target] = requestedExportsDefault();
      const names = callReads(fileDynamicUses.get<Pinned<ArrayHashMap<u32, DynamicImportUse>>>(), devHandle !== null, idx, ir.kind);
      if (names !== null) {
        const requestedExport = this_.requestedExports.room[target]!;
        if (requestedExport.kind === RequestedExportsKind.Partial) {
          const p = requestedExport.value;
          for (const name of names) p.putTrue(name, true);
        }
      } else {
        this_.requestedExports.room[target] = { kind: RequestedExportsKind.All } as RequestedExports | null;
      }
    }
  }
  // Phase 2: BFS — un-defer barrel records that are now needed.
  // Build work queue from this file's named_imports, then propagate
  // through chains of barrels. Only runs real work when barrels exist
  // (targets with deferred records).
  const seededPartialAliases = pinned(new Vec<Bytes>());
  const queue = pinned(this_.barrelQueue.taken());
  queue.truncate(0);
  // Read-only deref — valid through Phase 2 (see the raw-read note above).
  const values = fileNamedImports
    .get<Pinned<ArrayHashMap<AstRef, Pinned<NamedImport>>>>()
    .getValues<Pinned<NamedImport>, Vec<Pinned<NamedImport>>, Pinned<NamedImport>>();
  for (const ni of values) {
    if (ni.importRecordIndex >= fileImportRecords2.length) continue;
    const ir = fileImportRecords2.room[ni.importRecordIndex];
    const kind = ir.kind as ImportKind;
    if (kind === ImportKind.Require || kind === ImportKind.Dynamic) continue;
    // In dev server mode, source_index may not be patched — resolve via
    // path map as a read-only fallback. Do NOT write back to the import
    // record — the dev server intentionally leaves source_indices unset
    // and other code (IncrementalGraph, printer) depends on that.
    // For dedup'd HMR records (is_unused), fall back to a sibling's
    // resolved path text since the record itself still has the raw
    // specifier in path.text.
    let resolvedPath: Pinned<Path>;
    if ((ir.flags & FLAGS_IS_UNUSED) !== 0) {
      const path = dedupFallback.get(ir.path.text);
      resolvedPath = path !== null ? path.copy() : ir.path.copy();
    } else {
      resolvedPath = ir.path.copy();
    }
    let irTarget: u32;
    if (indexIsValid(ir.sourceIndex)) {
      irTarget = ir.sourceIndex;
    } else if (pathToSourceIndexMap !== null) {
      const t = pathToSourceIndexMap.get<Pinned<ModuleMap<u32, typeof OfBytes3>>>().getPath(resolvedPath);
      if (t !== null) irTarget = t;
      else continue;
    } else {
      continue;
    }
    if (ni.aliasIsStar as boolean) {
      queue.push(new BarrelWorkItem(irTarget, NOTHING, true));
    } else {
      const aliasPtr = ni.alias;
      if (aliasPtr !== null) queue.push(new BarrelWorkItem(irTarget, aliasPtr, false));
    }
  }
  // Add bare require/dynamic-import targets to BFS as star imports — both
  // always need the full namespace.
  const importRecords2 = fileImportRecords2.all();
  for (let idx = 0; idx < importRecords2.length; idx++) {
    const ir = importRecords2[idx];
    const target = recordTarget(ir, pathToSourceIndexMap);
    if (target === null) continue;
    if ((ir.flags & FLAGS_IS_INTERNAL) !== 0) continue;
    if (autoBitSetIsSet(namedIrIndices, idx)) continue;
    if ((ir.flags & FLAGS_WAS_ORIGINALLY_BARE_IMPORT) !== 0) continue;
    const shouldAdd = (ir.kind as ImportKind) === ImportKind.Require || (ir.kind as ImportKind) === ImportKind.Dynamic;
    if (shouldAdd) {
      const names = callReads(fileDynamicUses.get<Pinned<ArrayHashMap<u32, DynamicImportUse>>>(), devHandle !== null, idx, ir.kind);
      if (names !== null) {
        for (const alias of names) queue.push(new BarrelWorkItem(target, alias, false));
      } else {
        queue.push(new BarrelWorkItem(target, NOTHING, true));
      }
    }
  }
  // `export * from` re-exports every name of the target: request it in full.
  // (IS_EXPORT_STAR_TARGET only covers the exporter-parses-first order.)
  const starRecordIndices = pinned(vecOf(multiArrayListItemsExportStarImportRecords(this_.graph.ast)[resultSourceIndex].all().slice()));
  for (const starIdx of starRecordIndices.all()) {
    if (starIdx >= fileImportRecords2.length) continue;
    const ir = fileImportRecords2.room[starIdx];
    if ((ir.flags & FLAGS_IS_INTERNAL) !== 0) continue;
    const target = recordTarget(ir, pathToSourceIndexMap);
    if (target === null) continue;
    if (target >= this_.requestedExports.length) {
      const x = target + 1;
      const x2 = (): RequestedExports | null => null;
      this_.requestedExports.resizeWith(x, x2);
    }
    const found = this_.requestedExports.room[target] !== null;
    if (this_.requestedExports.room[target] === null) this_.requestedExports.room[target] = requestedExportsDefault();
    if (found && (this_.requestedExports.room[target]! as RequestedExports).kind === RequestedExportsKind.All) continue;
    this_.requestedExports.room[target] = { kind: RequestedExportsKind.All } as RequestedExports | null;
    queue.push(new BarrelWorkItem(target, NOTHING, true));
  }
  // Also seed the BFS with exports previously requested from THIS file
  // that couldn't propagate because this file wasn't parsed yet.
  // This handles the case where file A requests export "d" from file B,
  // but B hadn't been parsed when A's BFS ran, so B's export * records
  // were empty and the propagation stopped.
  const existing = requestedExportsLookup(this_.requestedExports.all(), resultSourceIndex);
  if (existing !== null) {
    if (existing.kind === RequestedExportsKind.All) {
      queue.push(new BarrelWorkItem(resultSourceIndex, NOTHING, true));
    } else {
      const partial = existing.value;
      for (const key of partial.inner.getKeys()) {
        const buffer = pinned(Buf.of(key));
        seededPartialAliases.push(buffer.bytes());
      }
    }
  }
  for (const alias of seededPartialAliases.all()) queue.push(new BarrelWorkItem(resultSourceIndex, alias, false));
  // Items [0, initial_queue_len) are from this file's imports and were
  // already recorded in requested_exports during seeding (phase 1).
  // Skip dedup for them so un-deferral proceeds correctly.
  // Items added during BFS propagation (>= initial_queue_len) use normal
  // dedup via requested_exports to prevent cycles.
  const initialQueueLen = queue.length;
  let newlyScheduled: i32 = 0;
  let qi: usize = 0;
  while (qi < queue.length) {
    const itemBarrelIdx = queue.room[qi].barrelSourceIndex;
    const itemAlias = queue.room[qi].alias;
    const itemIsStar = queue.room[qi].isStar;
    // For BFS-propagated items (not from initial queue), use
    // requested_exports for dedup and cycle detection.
    if (qi >= initialQueueLen) {
      if (itemBarrelIdx >= this_.requestedExports.length) {
        const x = itemBarrelIdx + 1;
        const x2 = (): RequestedExports | null => null;
        this_.requestedExports.resizeWith(x, x2);
      }
      const found = this_.requestedExports.room[itemBarrelIdx] !== null;
      if (this_.requestedExports.room[itemBarrelIdx] === null) this_.requestedExports.room[itemBarrelIdx] = requestedExportsDefault();
      if (itemIsStar) {
        // Already-All barrels were propagated once; skipping here
        // terminates `export *` cycles.
        if (found && this_.requestedExports.room[itemBarrelIdx]!.kind === RequestedExportsKind.All) {
          qi++;
          continue;
        }
        this_.requestedExports.room[itemBarrelIdx] = { kind: RequestedExportsKind.All } as RequestedExports | null;
      } else {
        const x = this_.requestedExports.room[itemBarrelIdx]! as RequestedExports;
        if (x.kind === RequestedExportsKind.All) {
          if (found) {
            qi++;
            continue;
          }
        } else {
          const aliasGop = pinned(x.value.getOrPutTrue(itemAlias));
          if (found && aliasGop.foundExisting) {
            qi++;
            continue;
          }
        }
      }
    }
    if (itemBarrelIdx >= this_.graph.ast.len) {
      qi++;
      continue;
    }
    // Use a helper to get barrel_ir freshly each time, since
    // resolveBarrelRecords can reallocate graph.ast and invalidate pointers.
    // Re-borrow the `graph.ast` column after each mutation (borrowck).
    const barrelIr = multiArrayListItemsImportRecordsMut(this_.graph.ast)[itemBarrelIdx];
    if (itemIsStar) {
      const unDeferred = pinned(new Vec<u32>());
      const end = barrelIr.length;
      for (let idx = 0; idx < end; idx++) if (unDeferRecord(barrelIr, idx)) unDeferred.push(idx);
      // Resolve now: propagation below needs source indices.
      if (unDeferred.length !== 0) {
        const more = resolveBarrelRecords(this_, itemBarrelIdx, unDeferred.all());
        newlyScheduled = (newlyScheduled + more) | 0;
      }
      // A namespace request covers every export: request each
      // re-exported name from its source module and `export *` targets
      // in full, so already-parsed inner barrels un-defer too.
      const irs = multiArrayListItemsImportRecords(this_.graph.ast)[itemBarrelIdx];
      const namedExports = multiArrayListItemsNamedExports(this_.graph.ast)[itemBarrelIdx];
      const namedImports = multiArrayListItemsNamedImports(this_.graph.ast)[itemBarrelIdx];
      for (const entry of namedExports.inner.getValues<NamedExport, Vec<NamedExport>, NamedExport>()) {
        const imp = namedImports.get(entry.ref_, refHash, refEq);
        if (imp === null) continue;
        if (imp.importRecordIndex >= irs.length) continue;
        const rec = irs.room[imp.importRecordIndex];
        if ((rec.flags & FLAGS_IS_INTERNAL) !== 0) continue;
        const target = recordTarget(rec, pathToSourceIndexMap);
        if (target === null) continue;
        if (imp.aliasIsStar) queue.push(new BarrelWorkItem(target, NOTHING, true));
        else if (imp.alias !== null) queue.push(new BarrelWorkItem(target, imp.alias, false));
      }
      for (const starIdx of multiArrayListItemsExportStarImportRecords(this_.graph.ast)[itemBarrelIdx].all()) {
        if (starIdx >= irs.length) continue;
        const rec = irs.room[starIdx];
        if ((rec.flags & FLAGS_IS_INTERNAL) !== 0) continue;
        const target = recordTarget(rec, pathToSourceIndexMap);
        if (target === null) continue;
        queue.push(new BarrelWorkItem(target, NOTHING, true));
      }
      qi++;
      continue;
    }
    const resolution = resolveBarrelExport(
      itemAlias,
      multiArrayListItemsNamedExports(this_.graph.ast)[itemBarrelIdx],
      multiArrayListItemsNamedImports(this_.graph.ast)[itemBarrelIdx],
    );
    if (resolution === null) {
      // Name not in named re-exports — might come from export *.
      // Clone the small u32 slice so iterating it doesn't
      // alias the mutable `barrelIr` borrow taken inside the loop.
      for (const starIdx of multiArrayListItemsExportStarImportRecords(this_.graph.ast)[itemBarrelIdx].all()) {
        const barrelIr = multiArrayListItemsImportRecordsMut(this_.graph.ast)[itemBarrelIdx];
        if (starIdx >= barrelIr.length) continue;
        if (unDeferRecord(barrelIr, starIdx)) {
          // Resolve now: propagation below needs the source index.
          const more = resolveBarrelRecords(this_, itemBarrelIdx, [starIdx]);
          newlyScheduled = (newlyScheduled + more) | 0;
        }
        const starRecSi = multiArrayListItemsImportRecords(this_.graph.ast)[itemBarrelIdx].room[starIdx].sourceIndex;
        if (indexIsValid(starRecSi)) queue.push(new BarrelWorkItem(starRecSi, itemAlias, false));
      }
      qi++;
      continue;
    }
    const barrelIr2 = multiArrayListItemsImportRecordsMut(this_.graph.ast)[itemBarrelIdx];
    const recordIdx = resolution.importRecordIndex;
    const unDeferred = pinned(new Vec<u32>());
    // In the dev server the record can be a duplicate, and the one that is printed another record of the
    // same specifier: they go live together, as they are needed together in `applyBarrelOptimization`.
    if (devHandle !== null && recordIdx < barrelIr2.length) {
      const specifier = barrelIr2.room[recordIdx].path.text;
      const isDeferred = (barrelIr2.room[recordIdx].flags & FLAGS_IS_BARREL_DEFERRED) !== 0;
      const end = barrelIr2.length;
      for (let idx = 0; idx < end; idx++) {
        if (isDeferred && idx !== recordIdx && isSame(barrelIr2.room[idx].path.text, specifier) && unDeferRecord(barrelIr2, idx))
          unDeferred.push(idx);
      }
    }
    const wentLive = unDeferRecord(barrelIr2, recordIdx);
    if (wentLive) {
      unDeferred.push(resolution.importRecordIndex);
      sortPart(unDeferred.room, 0, unDeferred.length, (x, y) => orderOf(x, y));
      // Resolve now: propagation below needs the source index.
      const more = resolveBarrelRecords(this_, itemBarrelIdx, unDeferred.all());
      newlyScheduled = (newlyScheduled + more) | 0;
    }
    // `originalAlias` is an arena-backed `StoreStr` valid for the
    // bundler-arena lifetime (see the comment on `BarrelExportResolution`).
    const p = resolution.originalAlias;
    const propagateAlias = p !== null ? p : itemAlias;
    const all = multiArrayListItemsImportRecords(this_.graph.ast)[itemBarrelIdx];
    const at = resolution.importRecordIndex;
    const recSi = at < all.length ? all.room[at].sourceIndex : null;
    if (recSi !== null && indexIsValid(recSi)) {
      // When the barrel re-exports a namespace import (`import * as X; export { X }`),
      // propagate as a star import so the target barrel loads all exports.
      queue.push(new BarrelWorkItem(recSi, propagateAlias, resolution.aliasIsStar));
      // The record just went from deferred to live. Propagate every
      // other alias this barrel imports through it, exactly as Phase 1
      // seeding does for a record that is live when the barrel finishes
      // parsing. Propagating only the alias that triggered the un-defer
      // makes a downstream barrel's deferral set (and with it the
      // symbol binding the linker produces) depend on parse completion
      // order (#40657).
      if (wentLive) {
        const namedImports = multiArrayListItemsNamedImports(this_.graph.ast)[itemBarrelIdx];
        for (const ni of namedImports.getValues<Pinned<NamedImport>, Vec<Pinned<NamedImport>>, Pinned<NamedImport>>()) {
          if (ni.importRecordIndex !== resolution.importRecordIndex) continue;
          if (ni.aliasIsStar as boolean) {
            // Arena-backed `StoreStr`, valid for the bundler-arena lifetime.
            queue.push(new BarrelWorkItem(recSi, NOTHING, true));
          } else {
            const aliasPtr = ni.alias;
            if (aliasPtr !== null) queue.push(new BarrelWorkItem(recSi, aliasPtr, false));
          }
        }
      }
    }
    qi++;
  }
  this_.barrelQueue.become(queue);
  return newlyScheduled;
}

/**
 * Persist an export name for a barrel file on the DevServer. Called during
 * seeding so that exports requested in previous builds are not lost when the
 * barrel is re-parsed in an incremental build where the requesting file is
 * not stale.
 */
function persistBarrelExport(dev: DevServerHandle, barrelPath: Bytes, alias: Bytes): void {
  dev.registerBarrelExport(barrelPath, alias);
}
