"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, isSame, isText } from "../../../rust/bytes.ts";
import { Ref, holdsFor, unreachable } from "../../../rust/core.ts";
import { Formatter, displayed } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, filled, pinned, reversePart, roomy, vecOf } from "../../../rust/vec.ts";
import { bitOf, ch, letters } from "dough";
import type { DynamicImportUse } from "../../ast/ast-result.ts";
import {
  INDEX_INVALID,
  INDEX_RUNTIME,
  type Index,
  indexIsInvalid,
  indexIsValid,
  indexPart,
  u32IntoIndexInt,
  usizeIntoIndexInt,
} from "../../ast/base.ts";
import {
  FLAGS_CALLS_RUNTIME_RE_EXPORT_FN,
  FLAGS_CONTAINS_DEFAULT_ALIAS,
  FLAGS_CONTAINS_ES_MODULE_ALIAS,
  FLAGS_CONTAINS_IMPORT_STAR,
  FLAGS_CROSS_CHUNK_REQUIRE_DEFAULT,
  FLAGS_NAMESPACE_UNUSED,
  FLAGS_WRAP_WITH_TO_COMMONJS,
  FLAGS_WRAP_WITH_TO_ESM,
  type ImportRecord,
} from "../../ast/import-record.ts";
import {
  type AstRef,
  Data,
  ImportKind,
  Kind0,
  type Log,
  MetadataKind,
  Msg,
  REF_NONE,
  Range,
  type Source,
  allocPrint,
  locDefault,
  rangeData,
  refEq,
  refHash,
  refIsValid,
} from "../../ast/index.ts";
import {
  DeclaredSymbolList,
  Dependency,
  ExportsKind,
  ImportItemStatus,
  NAMESPACE_EXPORT_PART_INDEX,
  type NamedExport,
  type NamedImport,
  Part,
  PartTag,
  exportsKindIsDynamic,
  exportsKindIsEsmWithDynamicFallback,
} from "../../ast/nodes.ts";
import { type AstSymbolMap, Kind as AstSymbolKind, type Use } from "../../ast/symbol.ts";
import { astAllocVec, astAllocVecWithCapacity } from "../../bun-alloc/index.ts";
import { count as bunCoreFmtCount, fmtIdentifier, quote, vecWriterWriteStr } from "../../bun-core/fmt.ts";
import { replaceCharInPlace } from "../../bun-core/index.ts";
import { ENABLE_ANSI_COLORS_STDERR } from "../../bun-core/output.ts";
import { containsAny, containsChar, indexOfCharUsize } from "../../bun-core/string/immutable.ts";
import { StringBuilder } from "../../bun-core/string/string-builder.ts";
import { ImportTracker, WrapKind } from "../bundle-v2.ts";
import {
  FLAGS_COMMONJS_LIFTED_TO_ESM,
  FLAGS_FORCE_CJS_TO_ESM,
  FLAGS_HAS_LAZY_EXPORT,
  FLAGS_USES_EXPORTS_REF,
  multiArrayListItemsExportStarImportRecords,
  multiArrayListItemsExportsKind,
  multiArrayListItemsExportsRef,
  multiArrayListItemsFlags as bundledAstMultiArrayListItemsFlags,
  multiArrayListItemsFlagsMut as bundledAstMultiArrayListItemsFlagsMut,
  multiArrayListItemsImportRecords,
  multiArrayListItemsModuleRef,
  multiArrayListItemsNamedExports,
  multiArrayListItemsNamedImports,
  multiArrayListItemsWrapperRef,
  multiArrayListSplitMut as bundledAstMultiArrayListSplitMut,
} from "../bundled-ast.ts";
import { multiArrayListItemsLoader, multiArrayListItemsSource } from "../graph.ts";
import { type ImportMemberResolution, LinkError, LinkerContext, ThrownLinkError } from "../linker-context.ts";
import {
  type DynamicImportReferencedAliases,
  ExportData,
  type Flags as LinkerGraphFlags,
  ImportData,
  Kind as LinkerGraphKind,
  type LinkerGraph,
  SymbolUseColumns,
  addPartToFile,
  dynamicImportReferencedAliasesInsert,
  dynamicImportReferencedAliasesMergeAll,
  dynamicImportReferencedAliasesMergePartial,
  generateNewSymbol,
  isExternalDynamicImport,
  kindIsEntryPoint,
  multiArrayListItemsEntryPointKind,
  multiArrayListItemsFlags as linkerGraphMultiArrayListItemsFlags,
  multiArrayListItemsFlagsMut as linkerGraphMultiArrayListItemsFlagsMut,
  multiArrayListItemsLiftedSetterParamMut,
  multiArrayListItemsResolvedExportStarMut,
  multiArrayListSplitMut as linkerGraphMultiArrayListSplitMut,
  topLevelSymbolToParts,
} from "../linker-graph.ts";
import {
  ArrayHashMap,
  AutoContext,
  StringArrayHashMap,
  autoContextEql_AstRef,
  autoContextHash_AstRef,
} from "../../collections/array-hash-map.ts";
import {
  type AutoBitSet,
  arrayBitSetIterSet,
  autoBitSetInitEmpty,
  autoBitSetIsSet,
  autoBitSetSet,
  autoBitSetUnset,
} from "../../collections/bit-set.ts";
import { smallListSlice } from "../../collections/index.ts";
import {
  vecAppendAssumeCapacity,
  vecAppendSliceAssumeCapacity,
  vecEnsureTotalCapacity,
  vecSlice,
  vecSliceConst,
} from "../../collections/vec-ext.ts";
import { type AutoHashContext, HashMap, OfAutoHashContext17, OfAutoHashContext21 } from "../../collections/zig-hash-map.ts";
import { type ComposesEntry, type LocalEntry, type StyleSheet, cssRefToRealRef } from "../../css/css-parser.ts";
import { type Composes, SpecifierTag } from "../../css/properties/css-modules.ts";
import { PROPERTY_ID_TAG_VARIANTS, propertyIdTagName } from "../../css/properties/property-table.ts";
import { CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { allocSliceCopy2, allocSliceFillDefault_U8 } from "../../model/alloc/mimalloc-arena.ts";
import { threadPoolEach } from "../../model/threading/thread-pool.ts";
import { Format, formatKeepEs6ImportExportSyntax } from "../../options-types/bundle-enums.ts";
import { Package } from "../../resolver/package-json.ts";

const enum ScanImportsAndExportsError {
  OutOfMemory,
  ImportResolutionFailed,
}

function linkErrorFrom(e: ScanImportsAndExportsError): LinkError {
  "use inline";
  if (e === ScanImportsAndExportsError.OutOfMemory) return LinkError.OutOfMemory;
  return LinkError.ImportResolutionFailed;
}

/** Unlike `import`, `require()` does not read `\` as `/` everywhere the bundle may run. */
function specifierForRequire(specifier: Bytes): Bytes {
  const end = indexOfCharUsize(specifier, ch("?")) ?? specifier.length;
  const name = Package.parseName(specifier) ?? NOTHING;
  // An absolute path, a key of package.json "imports", the name of a package and a URL stay.
  if (
    name.length === 0 ||
    (name.length >= 1 && name[0] === ch("#")) ||
    containsAny(name, letters("\\:")) ||
    !containsChar(specifier.subarray(0, end), ch("\\"))
  )
    return specifier;
  const text = allocSliceCopy2(specifier);
  replaceCharInPlace(text.subarray(0, end), ch("\\"), ch("/"));
  return text;
}

export function scanImportsAndExports(this_: LinkerContext, log: Log): void {
  const outputFormat = this_.options.outputFormat;
  // `reachableFiles` is borrowed out of `this.graph` while the
  // body also calls `&mut this.graph` methods. Snapshot the indices.
  const reachable = pinned(vecOf(vecSlice<Vec<Index>, u32>(this_.graph.reachableFiles).slice()));
  const inputFiles = multiArrayListItemsSource(this_.bundle.graph.inputFiles);
  const loaders = multiArrayListItemsLoader(this_.bundle.graph.inputFiles);
  // No post-fan-out ownership transfer is needed: `doStep5` only grows
  // global-allocator `Vec`s (`part.dependencies`, `declaredSymbols`),
  // which are thread-safe to grow per-row, and never pushes to the
  // arena-backed `PartList`/import-record columns.
  const cssAsts = this_.bundle.graph.cssAsts;
  const ast = pinned(bundledAstMultiArrayListSplitMut(this_.graph.ast));
  const meta = pinned(linkerGraphMultiArrayListSplitMut(this_.graph.meta));
  const dynRefAliases = meta.dynamicImportReferencedAliases;
  const entryPointKinds = multiArrayListItemsEntryPointKind(this_.graph.files);
  const codeSplitting = this_.graph.codeSplitting;
  // Step 1: Figure out what modules must be CommonJS
  for (const sourceIndex_ of reachable.all()) {
    // does it have a JS AST?
    if (sourceIndex_ >= ast.importRecords.length) continue;
    // Is it CSS?
    if ((sourceIndex_ < cssAsts.length ? cssAsts.room[sourceIndex_] : null) !== null) {
      // Inline URLs for non-CSS files into the CSS file
      LinkerContext.scanCssImports(sourceIndex_, ast.importRecords[sourceIndex_].all(), cssAsts, inputFiles, loaders, log);
      // Validate cross-file "composes: ... from" named imports and
      // composes-from property collisions.
      validateCssImportComposes(this_.graph.symbols, log, sourceIndex_, cssAsts, ast.importRecords, inputFiles);
      continue;
    }
    // Named static imports contribute exactly their aliases to the
    // importee's observable-export set (see below); `* as ns` and
    // `export * from` make everything observable.
    const keys = ast.namedImports[sourceIndex_].getKeys();
    const values = ast.namedImports[sourceIndex_].getValues<Pinned<NamedImport>, Vec<Pinned<NamedImport>>, Pinned<NamedImport>>();
    const count = Math.min(keys.length, values.length);
    for (let i = 0; i < count; i++) {
      const importRef = keys[i];
      const ni = values[i];
      const importRecord = ast.importRecords[sourceIndex_];
      const at = ni.importRecordIndex;
      if (at >= importRecord.length) continue;
      const record = importRecord.room[at];
      if (record.kind !== ImportKind.Stmt || !indexIsValid(record.sourceIndex)) continue;
      const other = record.sourceIndex;
      if (other >= ast.exportsKind.length) continue;
      // `Object.freeze`, `defineProperty` and `delete` on a held default import need the real `module.exports`.
      if (
        (ast.flags[other] & FLAGS_COMMONJS_LIFTED_TO_ESM) === FLAGS_COMMONJS_LIFTED_TO_ESM &&
        !ni.aliasIsStar &&
        ni.alias !== null &&
        isText(ni.alias, "default")
      ) {
        const symbol2 = this_.graph.symbols.getConst(importRef);
        if (symbol2 !== null && symbol2.importItemStatus !== ImportItemStatus.Generated && (ni.isExported || symbol2.importUsedAsValue())) {
          // `ns.default` can be the module's own `default` export, which only step 3 resolves.
          ast.exportsKind[other] = ExportsKind.Cjs;
          meta.flags[other].wrap = WrapKind.Cjs;
        }
      }
      if (ast.exportsKind[other] !== ExportsKind.Esm) continue;
      // The default import of a lifted CommonJS module is its namespace.
      if (ni.aliasIsStar || ((ast.flags[other] & FLAGS_COMMONJS_LIFTED_TO_ESM) !== 0 && ni.alias !== null && isText(ni.alias, "default"))) {
        const ref = new Ref<DynamicImportReferencedAliases>(dynRefAliases[other]);
        ref.value = dynamicImportReferencedAliasesMergeAll(ref.value);
        dynRefAliases[other] = ref.value;
      } else {
        const alias = ni.alias;
        if (alias !== null) {
          const ref = new Ref<DynamicImportReferencedAliases>(dynRefAliases[other]);
          ref.value = dynamicImportReferencedAliasesInsert(ref.value, alias);
          dynRefAliases[other] = ref.value;
        }
      }
    }
    for (const star of ast.exportStarImportRecords[sourceIndex_].all()) {
      const importRecord = ast.importRecords[sourceIndex_];
      if (star < importRecord.length) {
        const record = importRecord.room[star];
        if (indexIsValid(record.sourceIndex)) {
          const at = record.sourceIndex;
          const ref = new Ref<DynamicImportReferencedAliases>(dynRefAliases[at]);
          ref.value = dynamicImportReferencedAliasesMergeAll(ref.value);
          dynRefAliases[at] = ref.value;
        }
      }
    }
    const importRecords = ast.importRecords[sourceIndex_].all();
    for (let importRecordIndex = 0; importRecordIndex < importRecords.length; importRecordIndex++) {
      const record = importRecords[importRecordIndex];
      if (!indexIsValid(record.sourceIndex)) continue;
      const otherFile = record.sourceIndex;
      const otherFlags = ast.flags[otherFile];
      // other file is empty
      if (otherFile >= ast.exportsKind.length) continue;
      const otherKind = ast.exportsKind[otherFile];
      // Union, per importee, of the export names its importers can
      // observe: named static imports contribute their aliases, a
      // tracked `import()` / `require()` its recorded ones, anything
      // else (`import *`, `export *`, an untracked namespace) all of
      // them. Step 5 narrows a lazily loaded ES module's export object
      // (or its chunk's exports when splitting) to this set. CJS
      // importees synthesize `default` from the filtered list itself,
      // so they always keep everything.
      if (otherKind !== ExportsKind.Esm) {
        const ref = new Ref<DynamicImportReferencedAliases>(dynRefAliases[otherFile]);
        ref.value = dynamicImportReferencedAliasesMergeAll(ref.value);
        dynRefAliases[otherFile] = ref.value;
      } else {
        const kind = record.kind;
        if (!(kind === ImportKind.Stmt && (record.flags & FLAGS_CONTAINS_IMPORT_STAR) === 0)) {
          if (kind === ImportKind.Dynamic || kind === ImportKind.Require) {
            // Named / bare static imports were accounted for above.
            const dynamicUse = ast.dynamicImportAliases[sourceIndex_].getU32(importRecordIndex >>> 0);
            if (dynamicUse === null) {
              // `default` of a lifted CommonJS module is its namespace.
              // Observed without being named: `await import()`
              // resolves through a `then` export, and `require()`
              // of an ES module returns its `module.exports`
              // export when it has one.
              const ref = new Ref<DynamicImportReferencedAliases>(dynRefAliases[otherFile]);
              ref.value = dynamicImportReferencedAliasesMergeAll(ref.value);
              dynRefAliases[otherFile] = ref.value;
            } else {
              if (
                dynamicUse !== null &&
                record.kind === ImportKind.Dynamic &&
                (otherFlags & FLAGS_COMMONJS_LIFTED_TO_ESM) !== 0 &&
                dynamicUse.aliases.some(x => isText(x, "default"))
              ) {
                const ref = new Ref<DynamicImportReferencedAliases>(dynRefAliases[otherFile]);
                ref.value = dynamicImportReferencedAliasesMergeAll(ref.value);
                dynRefAliases[otherFile] = ref.value;
              } else {
                if (dynamicUse === null) unreachable();
                const ref = new Ref<DynamicImportReferencedAliases>(dynRefAliases[otherFile]);
                dynamicImportReferencedAliasesMergePartial(ref, dynamicUse.aliases);
                dynRefAliases[otherFile] = ref.value;
                dynRefAliases[otherFile] = dynamicImportReferencedAliasesInsert(
                  dynRefAliases[otherFile],
                  record.kind === ImportKind.Require ? letters("module.exports") : letters("then"),
                );
              }
            }
          } else {
            const ref = new Ref<DynamicImportReferencedAliases>(dynRefAliases[otherFile]);
            ref.value = dynamicImportReferencedAliasesMergeAll(ref.value);
            dynRefAliases[otherFile] = ref.value;
          }
        }
      }
      switch (record.kind) {
        case ImportKind.Stmt:
          // Importing using ES6 syntax from a file without any ES6 syntax
          // causes that module to be considered CommonJS-style, even if it
          // doesn't have any CommonJS exports.
          //
          // That means the ES6 imports will become undefined instead of
          // causing errors. This is for compatibility with older CommonJS-
          // style bundlers.
          //
          // We emit a warning in this case but try to avoid turning the module
          // into a CommonJS module if possible. This is possible with named
          // imports (the module stays an ECMAScript module but the imports are
          // rewritten with undefined) but is not possible with star or default
          // imports:
          //
          //   import * as ns from './empty-file'
          //   import defVal from './empty-file'
          //   console.log(ns, defVal)
          //
          // In that case the module *is* considered a CommonJS module because
          // the namespace object must be created.
          if (
            ((record.flags & FLAGS_CONTAINS_IMPORT_STAR) !== 0 || (record.flags & FLAGS_CONTAINS_DEFAULT_ALIAS) !== 0) &&
            (otherFlags & FLAGS_HAS_LAZY_EXPORT) !== FLAGS_HAS_LAZY_EXPORT &&
            (otherFlags & FLAGS_FORCE_CJS_TO_ESM) !== FLAGS_FORCE_CJS_TO_ESM &&
            ast.exportsKind[otherFile] === ExportsKind.None
          ) {
            ast.exportsKind[otherFile] = ExportsKind.Cjs;
            meta.flags[otherFile].wrap = WrapKind.Cjs;
          }
          // A default import of a lifted CommonJS module binds to its
          // namespace (`advanceImportTracker`) unless `__esModule`
          // has to be checked at run time.
          if (
            (record.flags & FLAGS_CONTAINS_DEFAULT_ALIAS) !== 0 &&
            (otherFlags & FLAGS_FORCE_CJS_TO_ESM) !== 0 &&
            ((otherFlags & FLAGS_COMMONJS_LIFTED_TO_ESM) !== FLAGS_COMMONJS_LIFTED_TO_ESM ||
              LinkerContext.liftedDefaultImportNeedsWrapper(ast.moduleType[sourceIndex_], ast.namedExports[otherFile]))
          ) {
            ast.exportsKind[otherFile] = ExportsKind.Cjs;
            meta.flags[otherFile].wrap = WrapKind.Cjs;
          }
          break;
        case ImportKind.Require:
          // Files that are imported with require() must be CommonJS modules,
          // unless a split `require()` loads the file at runtime as its own
          // chunk (no wrapper, the same as a cross-chunk `import()` below).
          if (!isExternalDynamicImport(codeSplitting, entryPointKinds, record, sourceIndex_)) {
            if (otherKind === ExportsKind.Esm) {
              meta.flags[otherFile].wrap = WrapKind.Esm;
            } else {
              // TODO: introduce a NamedRequire for require("./foo").Bar AST nodes to support tree-shaking those.
              meta.flags[otherFile].wrap = WrapKind.Cjs;
              ast.exportsKind[otherFile] = ExportsKind.Cjs;
            }
          }
          break;
        case ImportKind.Dynamic:
          if (!codeSplitting) {
            // If we're not splitting, then import() is just a require() that
            // returns a promise, so the imported file must be a CommonJS module
            if (ast.exportsKind[otherFile] === ExportsKind.Esm) {
              meta.flags[otherFile].wrap = WrapKind.Esm;
            } else {
              // TODO: introduce a NamedRequire for require("./foo").Bar AST nodes to support tree-shaking those.
              meta.flags[otherFile].wrap = WrapKind.Cjs;
              ast.exportsKind[otherFile] = ExportsKind.Cjs;
            }
          } else if (
            (otherFlags & FLAGS_FORCE_CJS_TO_ESM) === FLAGS_FORCE_CJS_TO_ESM &&
            isExternalDynamicImport(codeSplitting, entryPointKinds, record, sourceIndex_)
          ) {
            const exports = ast.namedExports[otherFile];
            const userEntry = entryPointKinds[otherFile] === LinkerGraphKind.UserSpecified;
            // `__esModule` makes `exports.default` the `default`, as in `bun run`.
            const defaultIsModuleExports =
              !exports.contains(letters("default")) ||
              ((otherFlags & FLAGS_COMMONJS_LIFTED_TO_ESM) === FLAGS_COMMONJS_LIFTED_TO_ESM &&
                !userEntry &&
                !exports.contains(letters("__esModule")));
            let defaultIsRead = userEntry;
            if (!defaultIsRead) {
              const dynamicUse = ast.dynamicImportAliases[sourceIndex_].getU32(importRecordIndex >>> 0);
              defaultIsRead = dynamicUse === null || dynamicUse.aliases.some(x => isText(x, "default"));
            }
            if (defaultIsModuleExports && defaultIsRead) meta.flags[otherFile].needsSyntheticDefaultExport = true;
          }
          break;
      }
    }
    const kind = ast.exportsKind[sourceIndex_];
    // If the output format doesn't have an implicit CommonJS wrapper, any file
    // that uses CommonJS features will need to be wrapped, even though the
    // resulting wrapper won't be invoked by other files. An exception is
    // made for entry point files in CommonJS format (or when in pass-through mode).
    if (
      kind === ExportsKind.Cjs &&
      (!kindIsEntryPoint(entryPointKinds[sourceIndex_]) || outputFormat === Format.Iife || (outputFormat as Format) === Format.Esm)
    )
      meta.flags[sourceIndex_].wrap = WrapKind.Cjs;
  }
  // Step 2: Propagate dynamic export status for export star statements that
  // are re-exports from a module whose exports are not statically analyzable.
  // In this case the export star must be evaluated at run time instead of at
  // bundle time.
  const dependencyWrapper = pinned(
    new DependencyWrapper(
      meta.flags,
      ast.exportsKind,
      ast.importRecords,
      /* exportStarMap */ HashMap.default2(OfAutoHashContext21),
      entryPointKinds,
      /* exportStarRecords */ ast.exportStarImportRecords,
      outputFormat,
      /* wrapStack */ new Vec<u32>(),
      /* exportStarStack */ new Vec<Pinned<ExportStarFrame>>(),
    ),
  );
  for (const sourceIndex_ of reachable.all()) {
    // does it have a JS AST?
    if (sourceIndex_ >= dependencyWrapper.importRecords.length) continue;
    if (dependencyWrapper.flags[sourceIndex_].wrap !== WrapKind.None) dependencyWrapper.wrap(sourceIndex_);
    if (dependencyWrapper.exportStarRecords[sourceIndex_].length > 0) {
      dependencyWrapper.exportStarMap.clear();
      const hasDynamicExports = dependencyWrapper.hasDynamicExportsDueToExportStar(sourceIndex_);
      // A lifted file's export star was `module.exports = require("./b")`. With no
      // static exports in "./b", keep the wrapper (see `convertStmtsForChunk`).
      if (
        hasDynamicExports &&
        dependencyWrapper.exportsKind[sourceIndex_] !== ExportsKind.Cjs &&
        (ast.flags[sourceIndex_] & FLAGS_COMMONJS_LIFTED_TO_ESM) !== 0
      ) {
        dependencyWrapper.exportsKind[sourceIndex_] = ExportsKind.Cjs;
        dependencyWrapper.flags[sourceIndex_].wrap = WrapKind.Cjs;
        dependencyWrapper.wrap(sourceIndex_);
      }
    }
    // Even if the output file is CommonJS-like, we may still need to wrap
    // CommonJS-style files. Any file that imports a CommonJS-style file will
    // cause that file to need to be wrapped. This is because the import
    // method, whatever it is, will need to invoke the wrapper. Note that
    // this can include entry points (e.g. an entry point that imports a file
    // that imports that entry point).
    // `importRecords` is a `&'a [_]` (Copy) field — copy it out so
    // the loop borrow does not overlap `&mut dependencyWrapper`.
    const importRecords = dependencyWrapper.importRecords;
    for (const record of importRecords[sourceIndex_].all()) {
      if (indexIsValid(record.sourceIndex)) {
        const si = record.sourceIndex;
        if (dependencyWrapper.exportsKind[si] === ExportsKind.Cjs) dependencyWrapper.wrap(si);
      }
    }
  }
  // Step 3: Resolve "export * from" statements. This must be done after we
  // discover all modules that can have dynamic exports because export stars
  // are ignored for those modules.
  let exportStarCtx: Pinned<ExportStarContext> | null = null;
  for (const sourceIndex_ of reachable.all()) {
    const exportsRef = multiArrayListItemsExportsRef(this_.graph.ast)[sourceIndex_];
    const hasExportStars = multiArrayListItemsExportStarImportRecords(this_.graph.ast)[sourceIndex_].length > 0;
    // Expression-style loaders defer code generation until linking. Code
    // generation is done here because at this point we know that the
    // "ExportsKind" field has its final value and will not be changed.
    if ((bundledAstMultiArrayListItemsFlags(this_.graph.ast)[sourceIndex_] & FLAGS_HAS_LAZY_EXPORT) === FLAGS_HAS_LAZY_EXPORT)
      this_.generateCodeForLazyExport(log, sourceIndex_);
    // Propagate exports for export star statements
    if (hasExportStars) {
      if (exportStarCtx === null)
        exportStarCtx = new ExportStarContext(
          roomy<Pinned<ExportStarFrame>>(32),
          autoBitSetInitEmpty(multiArrayListItemsNamedExports(this_.graph.ast).length),
        );
      exportStarCtx.addExports(this_.graph, sourceIndex_);
    }
    // Also add a special export so import stars can bind to it. This must be
    // done in this step because it must come after CommonJS module discovery
    // but before matching imports with exports.
    const next = pinned(
      new ExportData(astAllocVec<ImportData>(), new ImportTracker(u32IntoIndexInt(sourceIndex_), locDefault(), exportsRef)),
    );
    multiArrayListItemsResolvedExportStarMut(this_.graph.meta)[sourceIndex_] = next;
  }
  // Step 4: Match imports with exports. This must be done after we process all
  // export stars because imports can bind to export star re-exports.
  const cycleDetector = pinned(new Vec<ImportTracker>());
  const memberResolutions = pinned(
    HashMap.default2<[u32, Bytes], ImportMemberResolution | null, AutoHashContext, typeof OfAutoHashContext17>(OfAutoHashContext17),
  );
  for (const sourceIndex_ of reachable.all()) {
    // not a JS ast or empty
    if (sourceIndex_ >= multiArrayListItemsNamedImports(this_.graph.ast).length) continue;
    const exportKind = multiArrayListItemsExportsKind(this_.graph.ast)[sourceIndex_];
    const isLiftedCommonjs = (bundledAstMultiArrayListItemsFlags(this_.graph.ast)[sourceIndex_] & FLAGS_COMMONJS_LIFTED_TO_ESM) !== 0;
    const wrappedRef = multiArrayListItemsWrapperRef(this_.graph.ast)[sourceIndex_];
    if (multiArrayListItemsNamedImports(this_.graph.ast)[sourceIndex_].count() > 0) {
      this_.matchImportsWithExportsForFile(log, cycleDetector, sourceIndex_, memberResolutions);
      if (log.errors > 0) throw new ThrownScanImportsAndExportsError(ScanImportsAndExportsError.ImportResolutionFailed);
    }
    const flag = pinned(linkerGraphMultiArrayListItemsFlags(this_.graph.meta)[sourceIndex_].copy());
    // If we're exporting as CommonJS and this file was originally CommonJS,
    // then we'll be using the actual CommonJS "exports" and/or "module"
    // symbols. In that case make sure to mark them as such so they don't
    // get minified.
    if (
      outputFormat === Format.Cjs &&
      kindIsEntryPoint(multiArrayListItemsEntryPointKind(this_.graph.files)[sourceIndex_]) &&
      exportKind === ExportsKind.Cjs &&
      flag.wrap === WrapKind.None
    ) {
      const exportsRef = this_.graph.symbols.follow(multiArrayListItemsExportsRef(this_.graph.ast)[sourceIndex_]);
      const moduleRef = this_.graph.symbols.follow(multiArrayListItemsModuleRef(this_.graph.ast)[sourceIndex_]);
      this_.graph.symbols.getMut(exportsRef)!.kind = AstSymbolKind.Unbound;
      this_.graph.symbols.getMut(moduleRef)!.kind = AstSymbolKind.Unbound;
    } else if (flag.forceIncludeExportsForEntryPoint || exportKind !== ExportsKind.Cjs) {
      flag.needsExportsVariable = true;
      const next = pinned(flag.copy());
      linkerGraphMultiArrayListItemsFlagsMut(this_.graph.meta)[sourceIndex_].become(next);
    }
    if (isLiftedCommonjs && flag.wrap === WrapKind.Cjs) {
      // The wrapper prints `exports.x = ...` again, so it takes `exports`.
      const flagsMut = bundledAstMultiArrayListItemsFlagsMut(this_.graph.ast);
      flagsMut[sourceIndex_] = flagsMut[sourceIndex_] | FLAGS_USES_EXPORTS_REF;
    } else if (isLiftedCommonjs && exportKind !== ExportsKind.Cjs) {
      // Step 5 runs in parallel, so the export setters' parameter is made here.
      const param = this_.graph.generateNewSymbol(sourceIndex_, AstSymbolKind.Other, letters("value"));
      multiArrayListItemsLiftedSetterParamMut(this_.graph.meta)[sourceIndex_] = param;
    }
    // Create the wrapper part for wrapped files. This is needed by a later step.
    // if this one is null, the AST does not need to be wrapped.
    this_.createWrapperForFile(flag.wrap, wrappedRef, sourceIndex_);
  }
  // Step 5: Create namespace exports for every file. This is always necessary
  // for CommonJS files, and is also necessary for other files if they are
  // imported using an import star statement.
  // Note: `do` will wait for all to finish before moving forward
  //
  // `doStep5` only touches distinct SoA rows per `sourceIndex` (the
  // columns are pre-sized and never reallocate during this step).
  // The tasks share one `&LinkerContext`; the callee uses it
  // for reads and writes per-row cells via raw `split_raw()` pointers.
  threadPoolEach(
    this_,
    (ctx, sourceIndex, i) => {
      ctx.doStep5(sourceIndex, i);
    },
    reachable.all(),
  );
  // An `import()` / `require()` of a wrapped ES module whose every read step
  // 4 bound to an export needs no value: nothing depends on the namespace
  // object through it, so tree shaking can drop that object.
  const ast2 = pinned(bundledAstMultiArrayListSplitMut(this_.graph.ast));
  const meta2 = pinned(linkerGraphMultiArrayListSplitMut(this_.graph.meta));
  for (const sourceIndex_ of reachable.all()) {
    const uses = ast2.dynamicImportAliases[sourceIndex_];
    const keys = uses.getKeys();
    const values = uses.getValues<DynamicImportUse, Vec<DynamicImportUse>, DynamicImportUse>();
    const count = Math.min(keys.length, values.length);
    for (let i = 0; i < count; i++) {
      const recordIndex = keys[i];
      const dynamicUse = values[i];
      const record = ast2.importRecords[sourceIndex_].room[recordIndex];
      if (
        dynamicUse.needsNamespaceObject ||
        !indexIsValid(record.sourceIndex) ||
        meta2.flags[record.sourceIndex].wrap !== WrapKind.Esm ||
        ast2.exportsKind[record.sourceIndex] !== ExportsKind.Esm
      )
        continue;
      const bound = meta2.importsToBind[sourceIndex_];
      // `ns.a` of a name the importee does not export prints `undefined`.
      // A pattern would read it off `{}`, which has a prototype.
      const items = dynamicUse.items;
      let found: boolean = true;
      for (const item of items) {
        if (!bound.contains(item.local, refHash, refEq)) {
          const symbol2 = this_.graph.symbols.getConst(item.local);
          if (!(symbol2 !== null && symbol2.importItemStatus === ImportItemStatus.Missing && symbol2.namespaceAlias !== null)) {
            found = false;
            break;
          }
        }
      }
      if (found)
        ast2.importRecords[sourceIndex_].room[recordIndex].flags =
          (ast2.importRecords[sourceIndex_].room[recordIndex].flags | FLAGS_NAMESPACE_UNUSED) >>> 0;
    }
  }
  // Step 6: Bind imports to exports. This adds non-local dependencies on the
  // parts that declare the export to all parts that use the import. Also
  // generate wrapper parts for wrapped files.
  // const needs_export_symbol_from_runtime: []const bool = this.graph.meta.items().needs_export_symbol_from_runtime;
  let runtimeExportSymbolRef = REF_NONE;
  let runtimeExportCjsSymbolRef = REF_NONE;
  const identScratch = pinned(new Buf());
  const modulePreload = this_.modulePreload();
  const exportRuntimeFunction = this_.exportRuntimeFunction();
  const codeSplitting2 = this_.graph.codeSplitting;
  this_.entryPointPartIndices.become(vecOf(filled(this_.graph.ast.len, 0xffffffff)));
  const ast3 = pinned(bundledAstMultiArrayListSplitMut(this_.graph.ast));
  const meta3 = pinned(linkerGraphMultiArrayListSplitMut(this_.graph.meta));
  const entryPointKinds2 = multiArrayListItemsEntryPointKind(this_.graph.files);
  const exportsRefs = ast3.exportsRef;
  const moduleRefs = ast3.moduleRef;
  const uses = pinned(
    new SymbolUseColumns(
      ast3.parts,
      ast3.flags,
      exportsRefs,
      moduleRefs,
      ast3.namedExports,
      ast3.topLevelSymbolsToParts,
      meta3.topLevelSymbolToPartsOverlay,
      meta3.importsToBind,
    ),
  );
  for (const sourceIndex_ of reachable.all()) {
    const isEntryPoint = kindIsEntryPoint(entryPointKinds2[sourceIndex_]);
    const aliases = meta3.sortedAndFilteredExportAliases[sourceIndex_];
    const flag = pinned(meta3.flags[sourceIndex_].copy());
    const wrap = flag.wrap;
    const exportKind = ast3.exportsKind[sourceIndex_];
    const source = inputFiles[sourceIndex_];
    const exportsRef = exportsRefs[sourceIndex_];
    const moduleRef = moduleRefs[sourceIndex_];
    // Format the source identifier once into a reusable scratch so the
    // per-file `init_/exports_/module_` writes below are plain memcpys
    // instead of three trips through `core::fmt::write`.
    let ident: Bytes;
    if (cowDeref_U8s(source.identifierName).length !== 0) {
      ident = cowDeref_U8s(source.identifierName);
    } else {
      identScratch.length = 0;
      vecWriterWriteStr(identScratch, displayed(source.fmtIdentifier()))!;
      ident = identScratch.bytes();
    }
    let count: usize = 0;
    if (isEntryPoint && outputFormat === Format.Esm) {
      for (const alias of aliases.all()) {
        const more = bunCoreFmtCount(`export_${displayed(fmtIdentifier(alias))}`);
        count += more;
      }
    }
    const identFmtLen = ident.length;
    if (wrap === WrapKind.Esm && refIsValid(ast3.wrapperRef[sourceIndex_])) count += "init_".length + identFmtLen;
    if (wrap !== WrapKind.Cjs && exportKind !== ExportsKind.Cjs && outputFormat !== Format.InternalBakeDev) {
      count += "exports_".length + identFmtLen;
      count += "module_".length + identFmtLen;
    }
    const stringBufferLen = count;
    // Allocate the identifier-name buffer from the linker arena so it is
    // reclaimed when the link pass ends.
    // The slices handed out below are stored in `Symbol.original_name: *const [u8]`,
    // which is arena-lifetime by construction.
    const stringBuffer = allocSliceFillDefault_U8(stringBufferLen);
    // `StringBuilder.drop` reconstructs a `Box<[u8]>` from
    // `ptr`/`cap` and frees it via the global arena. Here the
    // backing buffer is arena-owned (bumpalo), so dropping would hand
    // mimalloc a pointer it never allocated. Wrap in `ManuallyDrop` —
    // the arena reclaims the storage on reset.
    const builder = pinned(new StringBuilder(0, stringBuffer.length, stringBuffer));
    // Pre-generate symbols for re-exports CommonJS symbols in case they
    // are necessary later. This is done now because the symbols map cannot be
    // mutated later due to parallelism.
    if (isEntryPoint && outputFormat === Format.Esm) {
      const copies = pinned(astAllocVecWithCapacity<AstRef>(aliases.length));
      copies.resize(aliases.length, REF_NONE);
      const bytess = aliases.all();
      const all = copies.all();
      const count = Math.min(bytess.length, all.length);
      for (let i = 0; i < count; i++) {
        const alias = bytess[i];
        const originalName = builder.fmt(`export_${displayed(fmtIdentifier(alias))}`);
        const next = generateNewSymbol(this_.graph.symbols, ast3.moduleScope, sourceIndex_, AstSymbolKind.Other, originalName);
        all[i] = next;
      }
      meta3.cjsExportCopies[sourceIndex_].become(copies);
    }
    // Use "init_*" for ESM wrappers instead of "require_*"
    if (wrap === WrapKind.Esm) {
      const ref = ast3.wrapperRef[sourceIndex_];
      if (refIsValid(ref)) {
        const start = builder.len;
        builder.append(letters("init_"));
        builder.append(ident);
        const end = builder.len;
        const originalName = builder.allocatedSlice().subarray(start, end);
        this_.graph.symbols.getMut(ref)!.originalName = originalName;
      }
    }
    // If this isn't CommonJS, then rename the unused "exports" and "module"
    // variables to avoid them causing the identically-named variables in
    // actual CommonJS files from being renamed. This is purely about
    // aesthetics and is not about correctness. This is done here because by
    // this point, we know the CommonJS status will not change further.
    if (wrap !== WrapKind.Cjs && exportKind !== ExportsKind.Cjs && outputFormat !== Format.InternalBakeDev) {
      const start = builder.len;
      builder.append(letters("exports_"));
      builder.append(ident);
      const end = builder.len;
      const exportsName = builder.allocatedSlice().subarray(start, end);
      const builderStart = builder.len;
      builder.append(letters("module_"));
      builder.append(ident);
      const builderEnd = builder.len;
      const moduleName = builder.allocatedSlice().subarray(builderStart, builderEnd);
      if (refIsValid(exportsRef)) {
        const s = this_.graph.symbols.getMut(exportsRef);
        if (s !== null) s.originalName = exportsName;
      }
      if (refIsValid(moduleRef)) {
        const s = this_.graph.symbols.getMut(moduleRef);
        if (s !== null) s.originalName = moduleName;
      }
    }
    // End-of-scope assert; relies on there being no
    // early returns inside this block.
    // Include the "__export" symbol from the runtime if it was used in the
    // previous step. The previous step can't do this because it's running in
    // parallel and can't safely mutate the "importsToBind" map of another file.
    if (flag.needsExportSymbolFromRuntime) {
      let exportSymbolRef: AstRef;
      if (refIsValid(meta3.liftedSetterParam[sourceIndex_])) {
        if (!refIsValid(runtimeExportCjsSymbolRef)) runtimeExportCjsSymbolRef = uses.runtimeFunction(letters("__exportCjs"));
        exportSymbolRef = runtimeExportCjsSymbolRef;
      } else {
        if (!refIsValid(runtimeExportSymbolRef)) runtimeExportSymbolRef = uses.runtimeFunction(exportRuntimeFunction);
        exportSymbolRef = runtimeExportSymbolRef;
      }
      uses.generateSymbolImportAndUse(sourceIndex_, NAMESPACE_EXPORT_PART_INDEX, exportSymbolRef, 1, INDEX_RUNTIME);
    }
    const importsToBind = uses.importsToBind[sourceIndex_];
    const keys = importsToBind.getKeys();
    const values = importsToBind.getValues<ImportData, Vec<ImportData>, ImportData>();
    const count2 = Math.min(keys.length, values.length);
    for (let i = 0; i < count2; i++) {
      const ref = keys[i];
      const import_ = values[i];
      const { sourceIndex: importSourceIndex, importRef } = import_.data;
      const reExports = vecSlice<Vec<Dependency>, Dependency>(import_.reExports);
      const namedImport = ast3.namedImports[sourceIndex_].get(ref, refHash, refEq);
      if (namedImport !== null) {
        const partsDeclaringSymbol = topLevelSymbolToParts(
          uses.topLevelSymbolToPartsOverlay,
          uses.topLevelSymbolsToParts,
          importSourceIndex,
          importRef,
        );
        for (const partIndex of vecSlice<Vec<u32>, u32>(namedImport.localPartsWithUses)) {
          const part = uses.parts[sourceIndex_].room[partIndex];
          const totalLen = partsDeclaringSymbol.length + reExports.length + part.dependencies.length;
          vecEnsureTotalCapacity(part.dependencies, totalLen);
          // Depend on the file containing the imported symbol
          for (const resolvedPartIndex of partsDeclaringSymbol) {
            vecAppendAssumeCapacity(part.dependencies, new Dependency(usizeIntoIndexInt(importSourceIndex), resolvedPartIndex));
          }
          // Also depend on any files that re-exported this symbol in between the
          // file containing the import and the file containing the imported symbol
          vecAppendSliceAssumeCapacity(part.dependencies, reExports);
        }
      }
      this_.graph.symbols.merge(ref, importRef);
    }
    // If this is an entry point, depend on all exports so they are included
    if (isEntryPoint) {
      const forceIncludeExports = flag.forceIncludeExportsForEntryPoint;
      const includeNamespace = forceIncludeExports || LinkerContext.chunkDefaultExportIsNamespace(flag, uses.astFlags[sourceIndex_]);
      const addWrapper = wrap !== WrapKind.None;
      const extraCount = bitOf(includeNamespace) + bitOf(addWrapper);
      const dependencies = pinned(roomy<Dependency>(extraCount));
      for (const alias of meta3.sortedAndFilteredExportAliases[sourceIndex_].all()) {
        const exp = meta3.resolvedExports[sourceIndex_].get(alias)!;
        let targetSourceIndex: Index = exp.data.sourceIndex;
        let targetRef = exp.data.importRef;
        // If this is an import, then target what the import points to
        const importData = uses.importsToBind[targetSourceIndex].get(targetRef, refHash, refEq);
        if (importData !== null) {
          targetSourceIndex = importData.data.sourceIndex;
          targetRef = importData.data.importRef;
          for (const dep of vecSlice<Vec<Dependency>, Dependency>(importData.reExports)) dependencies.push(dep);
        }
        // Pull in all declarations of this symbol
        const topToParts = topLevelSymbolToParts(
          uses.topLevelSymbolToPartsOverlay,
          uses.topLevelSymbolsToParts,
          targetSourceIndex,
          targetRef,
        );
        dependencies.reserve(topToParts.length);
        for (const partIndex of topToParts) {
          // `Index` ↔ `Index` are both
          // `#[repr(transparent)] u32` newtypes;
          // bridge by `.value` until B-3
          // collapses them to a single re-export.
          dependencies.push(new Dependency(targetSourceIndex, partIndex));
        }
      }
      dependencies.reserve(extraCount);
      // Ensure "exports" is included if the current output format needs it
      if (includeNamespace) dependencies.push(new Dependency(usizeIntoIndexInt(sourceIndex_), NAMESPACE_EXPORT_PART_INDEX));
      // Include the wrapper if present
      if (addWrapper) dependencies.push(new Dependency(usizeIntoIndexInt(sourceIndex_), meta3.wrapperPartIndex[sourceIndex_]));
      // Represent these constraints with a dummy part
      const entryPointPartIndex = addPartToFile(
        uses.parts,
        uses.topLevelSymbolToPartsOverlay,
        uses.topLevelSymbolsToParts,
        sourceIndex_,
        new Part(
          /* stmts */ [],
          /* scopes */ [],
          /* importRecordIndices */ new Vec<u32>(),
          /* declaredSymbols */ DeclaredSymbolList.default(),
          ArrayHashMap.default2<AstRef, Use, AutoContext, typeof AutoContext>(AutoContext),
          /* importSymbolPropertyUses */ null,
          dependencies.moved(),
          /* canBeRemovedIfUnused */ false,
          /* forceTreeShaking */ false,
          PartTag.None,
        ),
      );
      // Pull in the "__toCommonJS" symbol if we need it due to being an entry point
      if (forceIncludeExports && outputFormat !== Format.InternalBakeDev)
        uses.generateRuntimeSymbolImportAndUse(sourceIndex_, indexPart(entryPointPartIndex), letters("__toCommonJS"), 1);
      this_.entryPointPartIndices.room[sourceIndex_] = entryPointPartIndex;
    }
    // Encode import-specific constraints in the dependency graph
    const partsLen = uses.parts[sourceIndex_].length;
    for (let partIndex = 0; partIndex < partsLen; partIndex++) {
      let toEsmUses: u32 = 0;
      let toCommonJsUses: u32 = 0;
      let runtimeRequireUses: u32 = 0;
      let preloadUses: u32 = 0;
      // Imports of wrapped files must depend on the wrapper
      // By index, because the body writes to `uses.parts`.
      const importRecordIndicesLen = uses.parts[sourceIndex_].room[partIndex].importRecordIndices.length;
      for (let iri = 0; iri < importRecordIndicesLen; iri++) {
        const importRecordIndex = vecSlice<Vec<u32>, u32>(uses.parts[sourceIndex_].room[partIndex].importRecordIndices)[iri];
        const record = ast3.importRecords[sourceIndex_].room[importRecordIndex];
        const kind = record.kind;
        const { sourceIndex: recSourceIndex, flags: recFlags } = record;
        // Don't follow external imports (this includes import() expressions)
        // Short-circuit: `isExternalDynamicImport` indexes by
        // `record.sourceIndex`, so it must only run when that index is valid.
        const isExternalDyn =
          indexIsValid(recSourceIndex) &&
          holdsFor(ast3.importRecords[sourceIndex_].room[importRecordIndex], record =>
            isExternalDynamicImport(codeSplitting2, entryPointKinds2, record, sourceIndex_),
          );
        if (!indexIsValid(recSourceIndex) || isExternalDyn) {
          if (outputFormat === Format.InternalBakeDev) continue;
          if (modulePreload && isExternalDyn && kind === ImportKind.Dynamic) preloadUses = (preloadUses + 1) >>> 0;
          // This is an external import. Check if it will be a "require()" call.
          if (kind === ImportKind.Require || !formatKeepEs6ImportExportSyntax(outputFormat) || kind === ImportKind.Dynamic) {
            // We should use "__require" instead of "require" if we're not
            // generating a CommonJS output file, since it won't exist otherwise.
            // An `import()` is printed as-is and never becomes `__require()`,
            // nor does a split `require()` (`import.meta.require`).
            if (kind !== ImportKind.Dynamic && !isExternalDyn && shouldCallRuntimeRequire(outputFormat))
              runtimeRequireUses = (runtimeRequireUses + 1) >>> 0;
            const record = ast3.importRecords[sourceIndex_].room[importRecordIndex];
            if (kind === ImportKind.Stmt && isSame(record.path.text, record.originalPath))
              record.path.text = specifierForRequire(record.path.text);
            // A split `require()` whose target is CommonJS at link
            // time (for example a lifted `module.exports = require()`
            // file the linker wrapped again): the chunk exports only
            // `default: module.exports`, so the printed call reads
            // `.default` to return `module.exports`, the same value
            // an unsplit `require()` returns.
            if (
              kind === ImportKind.Require &&
              isExternalDyn &&
              indexIsValid(recSourceIndex) &&
              ast3.exportsKind[recSourceIndex] === ExportsKind.Cjs
            )
              ast3.importRecords[sourceIndex_].room[importRecordIndex].flags =
                (ast3.importRecords[sourceIndex_].room[importRecordIndex].flags | FLAGS_CROSS_CHUNK_REQUIRE_DEFAULT) >>> 0;
            // If this wasn't originally a "require()" call, then we may need
            // to wrap this in a call to the "__toESM" wrapper to convert from
            // CommonJS semantics to ESM semantics.
            //
            // Unfortunately this adds some additional code since the conversion
            // is somewhat complex. As an optimization, we can avoid this if the
            // following things are true:
            //
            // - The import is an ES module statement (e.g. not an "import()" expression)
            // - The ES module namespace object must not be captured
            // - The "default" and "__esModule" exports must not be accessed
            //
            // Dynamic imports of an ES module chunk or a truly external module: no wrapping
            if (
              kind !== ImportKind.Require &&
              (kind !== ImportKind.Stmt ||
                (recFlags & FLAGS_CONTAINS_IMPORT_STAR) !== 0 ||
                (recFlags & FLAGS_CONTAINS_DEFAULT_ALIAS) !== 0 ||
                (recFlags & FLAGS_CONTAINS_ES_MODULE_ALIAS) !== 0)
            ) {
              // For dynamic imports to cross-chunk CJS modules, we need extra
              // unwrapping in js_printer (.then((m)=>__toESM(m.default))).
              // For other cases (static imports, truly external), use standard wrapping.
              if (indexIsValid(recSourceIndex) && isExternalDyn && ast3.exportsKind[recSourceIndex] === ExportsKind.Cjs) {
                // Cross-chunk dynamic import to CJS - needs special handling in printer
                ast3.importRecords[sourceIndex_].room[importRecordIndex].flags =
                  (ast3.importRecords[sourceIndex_].room[importRecordIndex].flags | FLAGS_WRAP_WITH_TO_ESM) >>> 0;
                toEsmUses = (toEsmUses + 1) >>> 0;
              } else if (kind !== ImportKind.Dynamic) {
                // Static imports to external CJS modules need __toESM wrapping
                ast3.importRecords[sourceIndex_].room[importRecordIndex].flags =
                  (ast3.importRecords[sourceIndex_].room[importRecordIndex].flags | FLAGS_WRAP_WITH_TO_ESM) >>> 0;
                toEsmUses = (toEsmUses + 1) >>> 0;
              }
            }
          }
          continue;
        }
        const otherFlags = pinned(meta3.flags[recSourceIndex].copy());
        const otherExportKind = ast3.exportsKind[recSourceIndex];
        if (otherFlags.wrap !== WrapKind.None) {
          // Depend on the automatically-generated require wrapper symbol
          const wrapperRef = ast3.wrapperRef[recSourceIndex];
          if (refIsValid(wrapperRef))
            uses.generateSymbolImportAndUse(sourceIndex_, partIndex, wrapperRef, 1, u32IntoIndexInt(recSourceIndex));
          // This is an ES6 import of a CommonJS module, so it needs the
          // "__toESM" wrapper as long as it's not a bare "require()".
          // A same-chunk `import()` of a lifted CommonJS module needs it
          // too, so that `default` is `module.exports` (the namespace).
          if (
            kind !== ImportKind.Require &&
            (otherExportKind === ExportsKind.Cjs ||
              (kind === ImportKind.Dynamic &&
                (otherFlags.wrap as WrapKind) === WrapKind.Esm &&
                (uses.astFlags[recSourceIndex] & FLAGS_COMMONJS_LIFTED_TO_ESM) !== 0)) &&
            outputFormat !== Format.InternalBakeDev
          ) {
            ast3.importRecords[sourceIndex_].room[importRecordIndex].flags =
              (ast3.importRecords[sourceIndex_].room[importRecordIndex].flags | FLAGS_WRAP_WITH_TO_ESM) >>> 0;
            toEsmUses = (toEsmUses + 1) >>> 0;
          }
          // If this is an ESM wrapper, also depend on the exports object
          // since the final code will contain an inline reference to it.
          // This must be done for "require()" and "import()" expressions
          // but does not need to be done for "import" statements since
          // those just cause us to reference the exports directly.
          if ((otherFlags.wrap as WrapKind) === WrapKind.Esm && kind !== ImportKind.Stmt && (recFlags & FLAGS_NAMESPACE_UNUSED) === 0) {
            uses.generateSymbolImportAndUse(sourceIndex_, partIndex, exportsRefs[recSourceIndex], 1, u32IntoIndexInt(recSourceIndex));
            // If this is a "require()" call, then we should add the
            // "__esModule" marker to behave as if the module was converted
            // from ESM to CommonJS. This is done via a wrapper instead of
            // by modifying the exports object itself because the same ES
            // module may be simultaneously imported and required, and the
            // importing code should not see "__esModule" while the requiring
            // code should see "__esModule". This is an extremely complex
            // and subtle set of transpiler interop issues. See for example
            // https://github.com/evanw/esbuild/issues/1591.
            if (kind === ImportKind.Require) {
              ast3.importRecords[sourceIndex_].room[importRecordIndex].flags =
                (ast3.importRecords[sourceIndex_].room[importRecordIndex].flags | FLAGS_WRAP_WITH_TO_COMMONJS) >>> 0;
              toCommonJsUses = (toCommonJsUses + 1) >>> 0;
            }
          }
        } else if (kind === ImportKind.Stmt && exportKind === ExportsKind.EsmWithDynamicFallback) {
          // This is an import of a module that has a dynamic export fallback
          // object. In that case we need to depend on that object in case
          // something ends up needing to use it later. This could potentially
          // be omitted in some cases with more advanced analysis if this
          // dynamic export fallback object doesn't end up being needed.
          uses.generateSymbolImportAndUse(sourceIndex_, partIndex, exportsRefs[recSourceIndex], 1, u32IntoIndexInt(recSourceIndex));
        }
      }
      // If there's an ES6 export star statement of a non-ES6 module, then we're
      // going to need the "__reExport" symbol from the runtime
      let reExportUses: u32 = 0;
      for (const importRecordIndex of ast3.exportStarImportRecords[sourceIndex_].all()) {
        const recSourceIndex = ast3.importRecords[sourceIndex_].room[importRecordIndex].sourceIndex;
        // `convertStmtsForChunk` prints a wrapped lifted file's export star as
        // `module.exports = <value>`: the part needs `module` and that value.
        if (
          wrap === WrapKind.Cjs &&
          (uses.astFlags[sourceIndex_] & FLAGS_COMMONJS_LIFTED_TO_ESM) !== 0 &&
          !(indexIsValid(recSourceIndex) && recSourceIndex === sourceIndex_)
        ) {
          if (indexIsValid(recSourceIndex)) {
            if (ast3.exportsKind[recSourceIndex] !== ExportsKind.Cjs) {
              uses.generateSymbolImportAndUse(sourceIndex_, partIndex, exportsRefs[recSourceIndex], 1, u32IntoIndexInt(recSourceIndex));
            }
          } else if (formatKeepEs6ImportExportSyntax(outputFormat)) {
            ast3.importRecords[sourceIndex_].room[importRecordIndex].flags =
              (ast3.importRecords[sourceIndex_].room[importRecordIndex].flags | FLAGS_CONTAINS_IMPORT_STAR) >>> 0;
          }
          uses.generateSymbolImportAndUse(sourceIndex_, partIndex, moduleRefs[sourceIndex_], 1, u32IntoIndexInt(sourceIndex_));
          continue;
        }
        let happensAtRuntime: boolean = indexIsInvalid(recSourceIndex) && (!isEntryPoint || !formatKeepEs6ImportExportSyntax(outputFormat));
        if (indexIsValid(recSourceIndex)) {
          const otherExportKind = ast3.exportsKind[recSourceIndex];
          if (recSourceIndex !== sourceIndex_ && exportsKindIsDynamic(otherExportKind)) happensAtRuntime = true;
          if (exportsKindIsEsmWithDynamicFallback(otherExportKind))
            uses.generateSymbolImportAndUse(sourceIndex_, partIndex, exportsRefs[recSourceIndex], 1, u32IntoIndexInt(recSourceIndex));
        }
        if (happensAtRuntime) {
          // This looks like "__reExport(exports_a, exports_b)". Make sure to
          // pull in the "exports_b" symbol into this export star. This matters
          // in code splitting situations where the "export_b" symbol might live
          // in a different chunk than this export star.
          // Depend on this file's "exports" object for the first argument to "__reExport"
          uses.generateSymbolImportAndUse(sourceIndex_, partIndex, exportsRefs[sourceIndex_], 1, u32IntoIndexInt(sourceIndex_));
          uses.astFlags[sourceIndex_] = uses.astFlags[sourceIndex_] | FLAGS_USES_EXPORTS_REF;
          ast3.importRecords[sourceIndex_].room[importRecordIndex].flags =
            (ast3.importRecords[sourceIndex_].room[importRecordIndex].flags | FLAGS_CALLS_RUNTIME_RE_EXPORT_FN) >>> 0;
          reExportUses = (reExportUses + 1) >>> 0;
        }
      }
      if (outputFormat !== Format.InternalBakeDev) {
        // If there's an ES6 import of a CommonJS module, then we're going to need the
        // "__toESM" symbol from the runtime to wrap the result of "require()"
        // If there's a CommonJS require of an ES6 module, then we're going to need the
        // "__toCommonJS" symbol from the runtime to wrap the exports object
        // If there are unbundled calls to "require()" and we're not generating
        // code for node, then substitute a "__require" wrapper for "require".
        uses.generateRuntimeSymbolImportAndUse(sourceIndex_, indexPart(partIndex), letters("__toESM"), toEsmUses);
        uses.generateRuntimeSymbolImportAndUse(sourceIndex_, indexPart(partIndex), letters("__toCommonJS"), toCommonJsUses);
        uses.generateRuntimeSymbolImportAndUse(sourceIndex_, indexPart(partIndex), letters("__require"), runtimeRequireUses);
        uses.generateRuntimeSymbolImportAndUse(sourceIndex_, indexPart(partIndex), letters("__reExport"), reExportUses);
        uses.generateRuntimeSymbolImportAndUse(sourceIndex_, indexPart(partIndex), letters("__preload"), preloadUses);
      }
    }
  }
}

function shouldCallRuntimeRequire(format: Format): boolean {
  return format !== Format.Cjs;
}

class DependencyWrapper implements Value {
  constructor(
    readonly flags: Lasting<Pinned<LinkerGraphFlags>[]>,
    readonly exportsKind: Lasting<ExportsKind[]>,
    readonly importRecords: Lasting<Pinned<Vec<Pinned<ImportRecord>>>[]>,
    readonly exportStarMap: Inline<Pinned<HashMap<u32, true, AutoHashContext, typeof OfAutoHashContext21>>>,
    readonly entryPointKinds: Lasting<LinkerGraphKind[]>,
    readonly exportStarRecords: Lasting<Pinned<Vec<u32>>[]>,
    readonly outputFormat: Format,
    readonly wrapStack: Inline<Pinned<Vec<u32>>>,
    readonly exportStarStack: Inline<Pinned<Vec<Pinned<ExportStarFrame>>>>,
  ) {}

  /**
   * Marks `sourceIndex` as `EsmWithDynamicFallback` if it transitively
   * `export *`s from a file whose exports are not statically analyzable
   * (CommonJS, or an unresolved external `export *`), along with every file
   * on the `export *` path to that file. Returns true if `sourceIndex` has
   * dynamic exports.
   */
  hasDynamicExportsDueToExportStar(this: Pinned<DependencyWrapper>, sourceIndex: u32): boolean {
    switch (this.enterExportStar(sourceIndex)) {
      case ExportStarEntry.Dynamic:
        return true;
      case ExportStarEntry.Visited:
        return false;
      default:
        break;
    }
    for (;;) {
      const last = this.exportStarStack.length - 1;
      if (this.exportStarStack.length === 0) break;
      const frame = this.exportStarStack.room[last];
      const sourceIndex = frame.sourceIndex;
      const all = this.exportStarRecords[sourceIndex];
      const at = frame.nextRecord;
      if (at >= all.length) {
        if (this.exportStarStack.length > 0) this.exportStarStack.pop();
        continue;
      }
      const id = all.room[at];
      frame.nextRecord++;
      // This file has dynamic exports if the exported imports are from a file
      // that either has dynamic exports directly or transitively by itself
      // having an export star from a file with dynamic exports.
      const kind = this.entryPointKinds[sourceIndex];
      const recSourceIndex = this.importRecords[sourceIndex].room[id].sourceIndex;
      let foundDynamic: boolean;
      if (indexIsInvalid(recSourceIndex)) {
        foundDynamic = !kindIsEntryPoint(kind) || !formatKeepEs6ImportExportSyntax(this.outputFormat);
      } else if (recSourceIndex !== sourceIndex) {
        if (this.enterExportStar(recSourceIndex) === ExportStarEntry.Dynamic) foundDynamic = true;
        else foundDynamic = false;
      } else {
        foundDynamic = false;
      }
      if (foundDynamic) {
        for (const frame of this.exportStarStack.drainFrom(0)) this.exportsKind[frame.sourceIndex] = ExportsKind.EsmWithDynamicFallback;
        return true;
      }
    }
    return false;
  }

  enterExportStar(this: Pinned<DependencyWrapper>, sourceIndex: u32): ExportStarEntry {
    // Terminate the traversal now if this file already has dynamic exports
    const item = this.exportsKind[sourceIndex];
    if (item === ExportsKind.Cjs || item === ExportsKind.EsmWithDynamicFallback) return ExportStarEntry.Dynamic;
    // Avoid infinite loops due to cycles in the export star graph
    const hasVisited = this.exportStarMap.getOrPut_6(sourceIndex);
    if (hasVisited.foundExisting) return ExportStarEntry.Visited;
    this.exportStarStack.push(new ExportStarFrame(sourceIndex, 0));
    return ExportStarEntry.Pushed;
  }

  wrap(this: Pinned<DependencyWrapper>, sourceIndex: u32): void {
    // Explicit worklist (was per-edge recursive). Only flag bits are
    // written and never re-read to decide later iterations, so
    // processing order is irrelevant.
    this.wrapStack.push(sourceIndex);
    while (this.wrapStack.length > 0) {
      const sourceIndex = this.wrapStack.pop();
      const flag = this.flags[sourceIndex];
      if (flag.didWrapDependencies) continue;
      flag.didWrapDependencies = true;
      // Never wrap the runtime file since it always comes first
      if (sourceIndex === INDEX_RUNTIME) continue;
      // This module must be wrapped
      if (flag.wrap === WrapKind.None) flag.wrap = this.exportsKind[sourceIndex] === ExportsKind.Cjs ? WrapKind.Cjs : WrapKind.Esm;
      for (const record of this.importRecords[sourceIndex].all()) {
        if (indexIsValid(record.sourceIndex) && !this.flags[record.sourceIndex].didWrapDependencies)
          this.wrapStack.push(record.sourceIndex);
      }
    }
  }
}

/** A file in an `export *` traversal and the index of its next export star record. */
class ExportStarFrame implements Value {
  constructor(
    public sourceIndex: u32,
    public nextRecord: usize,
  ) {}
}

const enum ExportStarEntry {
  /** The file already has dynamic exports. */
  Dynamic,
  /** The file was already visited from this root. */
  Visited,
  /** The file is on the stack and its export stars need to be followed. */
  Pushed,
}

class ExportStarContext implements Value {
  constructor(
    readonly stack: Inline<Pinned<Vec<Pinned<ExportStarFrame>>>>,
    /** Has a bit set for each source index on `stack`. */
    public onStack: AutoBitSet,
  ) {}

  /**
   * Merges the re-exports reachable through `sourceIndex`'s `export *`
   * statements into its `resolvedExports`. `stack` is the
   * `export *` path from `sourceIndex` to the file being merged.
   */
  addExports(this: Pinned<ExportStarContext>, graph: Pinned<LinkerGraph>, sourceIndex: u32): void {
    const exportStarRecords = multiArrayListItemsExportStarImportRecords(graph.ast);
    const importRecordsList = multiArrayListItemsImportRecords(graph.ast);
    const namedExports = multiArrayListItemsNamedExports(graph.ast);
    const exportsKind = multiArrayListItemsExportsKind(graph.ast);
    const astFlags = bundledAstMultiArrayListItemsFlags(graph.ast);
    const meta = pinned(linkerGraphMultiArrayListSplitMut(graph.meta));
    const resolvedExports = meta.resolvedExports[sourceIndex];
    this.push(sourceIndex);
    for (;;) {
      const last = this.stack.length - 1;
      if (this.stack.length === 0) break;
      const frame = this.stack.room[last];
      const sourceIndex = frame.sourceIndex;
      const all = exportStarRecords[sourceIndex];
      const at = frame.nextRecord;
      if (at >= all.length) {
        if (this.stack.length > 0) this.stack.pop();
        this.onStack = autoBitSetUnset(this.onStack, sourceIndex);
        // this AST was empty or it wasn't a JS AST
        continue;
      }
      const importId = all.room[at];
      frame.nextRecord++;
      // A lifted file's export star was `module.exports = ns`, so it re-exports `default` too.
      const reexportsDefault = this.stack.all().every(x => (astFlags[x.sourceIndex] & FLAGS_COMMONJS_LIFTED_TO_ESM) !== 0);
      const otherSourceIndex = importRecordsList[sourceIndex].room[importId].sourceIndex;
      if (otherSourceIndex >= namedExports.length) continue;
      // Export stars from a CommonJS module don't work because they can't be
      // statically discovered. Just silently ignore them in this case.
      //
      // We could attempt to check whether the imported file still has ES6
      // exports even though it still uses CommonJS features. However, when
      // doing this we'd also have to rewrite any imports of these export star
      // re-exports as property accesses off of a generated require() call.
      if (exportsKind[otherSourceIndex] === ExportsKind.Cjs) continue;
      const exports = namedExports[otherSourceIndex];
      const keys = exports.inner.getKeys();
      const values = exports.inner.getValues<NamedExport, Vec<NamedExport>, NamedExport>();
      const count = Math.min(keys.length, values.length);
      outer2: for (let i = 0; i < count; i++) {
        const alias = keys[i];
        const name = values[i];
        // ES6 export star statements ignore exports named "default"
        if (isText(alias, "default") && !reexportsDefault) continue;
        // This export star is shadowed if any file in the stack has a matching real named export
        for (const prev of this.stack.all()) if (namedExports[prev.sourceIndex].contains(alias)) continue outer2;
        const gop = pinned(resolvedExports.getOrPut(alias, ExportData.default));
        if (!gop.foundExisting) {
          // Initialize the re-export
          gop.valuePtr.become(
            new ExportData(astAllocVec<ImportData>(), new ImportTracker(u32IntoIndexInt(otherSourceIndex), name.aliasLoc, name.ref_)),
          );
          // Make sure the symbol is marked as imported so that code splitting
          // imports it correctly if it ends up being shared with another chunk
          meta.importsToBind[sourceIndex].put(
            name.ref_,
            new ImportData(astAllocVec<Dependency>(), new ImportTracker(u32IntoIndexInt(otherSourceIndex), locDefault(), name.ref_)),
            autoContextHash_AstRef,
            autoContextEql_AstRef,
          );
        } else if (gop.valuePtr.data.sourceIndex !== otherSourceIndex) {
          // Two different re-exports colliding makes it potentially ambiguous
          gop.valuePtr.potentiallyAmbiguousExportStarRefs.push(
            new ImportData(astAllocVec<Dependency>(), new ImportTracker(u32IntoIndexInt(otherSourceIndex), name.aliasLoc, name.ref_)),
          );
        }
      }
      // Search further through this file's export stars, unless it's
      // already on the stack (a cycle)
      if (!autoBitSetIsSet(this.onStack, otherSourceIndex)) this.push(otherSourceIndex);
    }
  }

  push(this: Pinned<ExportStarContext>, sourceIndex: u32): void {
    "use inline";
    this.onStack = autoBitSetSet(this.onStack, sourceIndex);
    this.stack.push(new ExportStarFrame(sourceIndex, 0));
  }
}

function validateCssImportComposes(
  symbols: Pinned<AstSymbolMap>,
  log: Log,
  id: usize,
  cssAsts: Pinned<Vec<Pinned<StyleSheet> | null>>,
  importRecordsList: Lasting<Pinned<Vec<Pinned<ImportRecord>>>[]>,
  inputFiles: Lasting<Pinned<Source>[]>,
): void {
  // `css_asts[id]` checked Some by caller. We only *read* the AST here;
  // `otherCssAst` below may alias the same allocation when a file
  // composes from itself, so bind as shared.
  const cssAst = (id < cssAsts.length ? cssAsts.room[id] : null)!;
  const importRecords = importRecordsList[id].all();
  // Validate cross-file "composes: ... from" named imports
  for (const item of cssAst.composes.getValues<Pinned<ComposesEntry>, Records<ComposesEntry>, ComposesEntry>()) {
    for (const compose of vecSlice<Records<Composes>, Composes>(item.composes)) {
      const x = compose.from;
      if (!(x !== null && x.kind === SpecifierTag.ImportRecordIndex)) continue;
      const importRecordIdx = x.value;
      const record = importRecords[importRecordIdx];
      if (!indexIsValid(record.sourceIndex)) continue;
      // Read-only; may alias `cssAst` if a file composes from
      // itself (both `&`).
      const sourceIndex = record.sourceIndex;
      const otherCssAst = sourceIndex < cssAsts.length ? cssAsts.room[sourceIndex] : null;
      if (otherCssAst === null) continue;
      for (const name of smallListSlice<Vec<Bytes>, Bytes>(compose.names)) {
        if (!otherCssAst.localScope.contains(name)) {
          log.addErrorFmt(
            inputFiles[record.sourceIndex],
            compose.loc,
            `The name "${asUtf8(name)}" never appears in "${asUtf8(inputFiles[record.sourceIndex].path.pretty)}" as a CSS modules locally scoped class name. Note that "composes" only works with single class selectors.`,
          );
        }
      }
    }
  }
  validateComposesFromProperties(symbols, log, id >>> 0, cssAst, importRecordsList, cssAsts, inputFiles);
}

/**
 * CSS modules spec says that the following is undefined behavior:
 *
 * ```css
 * .foo {
 *     composes: bar;
 *     color: red;
 * }
 *
 * .bar {
 *     color: blue;
 * }
 * ```
 *
 * Specfically, composing two classes that both define the same property is undefined behavior.
 *
 * We check this by recording, at parse time, properties that classes use in the `PropertyUsage` struct.
 * Then here, we compare the properties of the two classes to ensure that there are no conflicts.
 *
 * There is one case we skip, which is checking the properties of composing from the global scope (`composes: X from global`).
 *
 * The reason we skip this is because it would require tracking _every_ property of _every_ class (not just CSS module local classes).
 * This sucks because:
 * 1. It introduces a performance hit even if the user did not use CSS modules
 * 2. Composing from the global scope is pretty rare
 *
 * We should find a way to do this without incurring performance penalties to the common cases.
 */
function validateComposesFromProperties(
  allSymbols: Pinned<AstSymbolMap>,
  log: Log,
  index: u32,
  rootCssAst: Pinned<StyleSheet>,
  allImportRecords: Lasting<Pinned<Vec<Pinned<ImportRecord>>>[]>,
  allCssAsts: Pinned<Vec<Pinned<StyleSheet> | null>>,
  allSources: Lasting<Pinned<Source>[]>,
): void {
  const visitor = pinned(
    new Visitor(
      /* visited */ ArrayHashMap.default2<AstRef, true, AutoContext, typeof AutoContext>(AutoContext),
      /* properties */ StringArrayHashMap.default2(),
      /* stack */ new Vec<Frame>(),
      allImportRecords,
      allCssAsts,
      allSymbols,
      allSources,
      log,
    ),
  );
  for (const local of rootCssAst.localScope.inner.getValues<Pinned<LocalEntry>, Vec<Pinned<LocalEntry>>, Pinned<LocalEntry>>()) {
    visitor.clearRetainingCapacity();
    visitor.visit(index, cssRefToRealRef(local.ref_, index));
  }
}

class PropertyInFile implements Value {
  constructor(
    public sourceIndex: u32,
    public range: Range,
  ) {}

  become(this: Pinned<PropertyInFile>, other: PropertyInFile): void {
    this.sourceIndex = other.sourceIndex;
    this.range = other.range;
  }

  static default(): Pinned<PropertyInFile> {
    return PropertyInFile.default2();
  }

  static default2(): PropertyInFile {
    return new PropertyInFile(0, Range.default());
  }
}

/** A traversal step for the class `Ref` in the CSS file `IndexInt`. */
const enum FrameKind {
  Enter,
  Leave,
}
type Frame =
  | { readonly kind: FrameKind.Enter; readonly first: u32; readonly second: AstRef }
  | { readonly kind: FrameKind.Leave; readonly first: u32; readonly second: AstRef };

class Visitor implements Value {
  constructor(
    readonly visited: Inline<Pinned<ArrayHashMap<AstRef, true>>>,
    readonly properties: Inline<Pinned<StringArrayHashMap<Pinned<PropertyInFile>>>>,
    readonly stack: Inline<Pinned<Vec<Frame>>>,
    readonly allImportRecords: Lasting<Pinned<Vec<Pinned<ImportRecord>>>[]>,
    readonly allCssAsts: Pinned<Vec<Pinned<StyleSheet> | null>>,
    readonly allSymbols: Pinned<AstSymbolMap>,
    readonly allSources: Lasting<Pinned<Source>[]>,
    readonly log: Log,
  ) {}

  addPropertyOrWarn(this: Pinned<Visitor>, local: AstRef, propertyName: Bytes, sourceIndex: u32, range: Range): void {
    const entry = pinned(this.properties.getOrPut(propertyName, PropertyInFile.default));
    if (!entry.foundExisting) {
      entry.valuePtr.become(new PropertyInFile(sourceIndex, range));
      return;
    }
    if (entry.valuePtr.sourceIndex === sourceIndex || entry.valuePtr.sourceIndex === INDEX_INVALID) return;
    const localOriginalName = this.allSymbols.getConst(local)!.originalName;
    const data = rangeData(
      this.allSources[sourceIndex],
      range,
      ENABLE_ANSI_COLORS_STDERR[0]
        ? allocPrint(
            `\u001b[0mThe value of \u001b[1m${asUtf8(propertyName)}\u001b[0m in the class \u001b[1m${asUtf8(localOriginalName)}\u001b[0m is undefined.`,
          )
        : allocPrint(`The value of ${asUtf8(propertyName)} in the class ${asUtf8(localOriginalName)} is undefined.`),
    );
    const x = rangeData(
      this.allSources[entry.valuePtr.sourceIndex],
      entry.valuePtr.range,
      ENABLE_ANSI_COLORS_STDERR[0]
        ? allocPrint(`The first definition of ${asUtf8(propertyName)} is in this style rule:`)
        : allocPrint(`The first definition of ${asUtf8(propertyName)} is in this style rule:`),
    );
    const v = pinned(new Buf());
    const formatter = new Formatter();
    quote(propertyName).fmt(formatter);
    const formatter2 = new Formatter();
    quote(localOriginalName).fmt(formatter2);
    const formatter3 = new Formatter();
    quote(propertyName).fmt(formatter3);
    const formatter4 = new Formatter();
    quote(localOriginalName).fmt(formatter4);
    v.addText(
      'The specification of "composes" does not define an order when class declarations from separate files are composed together. The value of the ',
    );
    v.addText(formatter.text);
    v.addText(" property for ");
    v.addText(formatter2.text);
    v.addText(" may change unpredictably as the code is edited. Make sure that all definitions of ");
    v.addText(formatter3.text);
    v.addShort(0x20726f6620n, 5);
    v.addText(formatter4.text);
    v.addText(" are in a single file.");
    const list = pinned(vecOf([x, new Data({ kind: CowKind.Owned, value: v }, null)].map(x => x.clone())));
    this.log.addMsg(new Msg(Kind0.Err, data, { kind: MetadataKind.Build }, /* notes */ list.all(), /* redactSensitiveInformation */ false));
    // Don't warn more than once
    entry.valuePtr.sourceIndex = INDEX_INVALID;
  }

  clearRetainingCapacity(this: Pinned<Visitor>): void {
    this.visited.clearRetainingCapacity();
    this.properties.inner.clearRetainingCapacity();
  }

  /** Frames only reference classes found in a CSS AST, so `idx` always has one. */
  cssAst(this: Pinned<Visitor>, idx: u32): Pinned<StyleSheet> {
    "use inline";
    return (idx < this.allCssAsts.length ? this.allCssAsts.room[idx] : null)!;
  }

  /**
   * Records the properties of `root` and everything it transitively
   * composes, and warns when two files set the same property. Visits
   * in postorder, so a class's properties are recorded after those of
   * the classes it composes.
   */
  visit(this: Pinned<Visitor>, idx: u32, root: AstRef): void {
    this.stack.push({ kind: FrameKind.Enter, first: idx, second: root });
    while (this.stack.length > 0) {
      const frame = this.stack.pop();
      if (frame.kind === FrameKind.Leave) {
        const { first: idx, second: ref2 } = frame;
        this.recordProperties(idx, ref2);
        continue;
      }
      const { first: idx, second: ref2 } = frame;
      if (this.visited.contains(ref2, refHash, refEq)) continue;
      this.visited.putTrue(ref2, true, autoContextHash_AstRef, autoContextEql_AstRef);
      const ast = this.cssAst(idx);
      const mark = this.stack.length;
      // This local name was in a style rule that
      const composes = ast.composes.get(ref2, refHash, refEq);
      if (composes !== null) {
        for (const compose of vecSliceConst<Records<Composes>, Composes>(composes.composes)) {
          // is an import
          const from = compose.from;
          if (from !== null) {
            // Otherwise it is composed from the global scope.
            //
            // See comment above for why we are skipping checking this for now.
            const specifier = from;
            if (specifier.kind === SpecifierTag.ImportRecordIndex) {
              const importRecordIdx = specifier.value;
              const record = this.allImportRecords[idx].room[importRecordIdx];
              if (indexIsInvalid(record.sourceIndex)) continue;
              const otherIdx = record.sourceIndex;
              const otherAst = otherIdx < this.allCssAsts.length ? this.allCssAsts.room[otherIdx] : null;
              if (otherAst === null) continue;
              for (const name of smallListSlice<Vec<Bytes>, Bytes>(compose.names)) {
                const otherName = otherAst.localScope.get(name);
                if (otherName === null) continue;
                this.stack.push({ kind: FrameKind.Enter, first: otherIdx, second: cssRefToRealRef(otherName.ref_, otherIdx) });
              }
            }
          } else {
            // inside this file
            for (const name of smallListSlice<Vec<Bytes>, Bytes>(compose.names)) {
              const nameEntry = ast.localScope.get(name);
              if (nameEntry === null) continue;
              this.stack.push({ kind: FrameKind.Enter, first: idx, second: cssRefToRealRef(nameEntry.ref_, idx) });
            }
          }
        }
      }
      this.stack.push({ kind: FrameKind.Leave, first: idx, second: ref2 });
      reversePart(this.stack.room, mark, this.stack.length);
    }
  }

  recordProperties(this: Pinned<Visitor>, idx: u32, ref: AstRef): void {
    const ast = this.cssAst(idx);
    const propertyUsage = ast.localProperties.get(ref, refHash, refEq);
    if (propertyUsage === null) return;
    // Warn about cross-file composition with the same CSS properties
    const iter = pinned(arrayBitSetIterSet(propertyUsage.bitset));
    for (let propertyTag: usize | null = iter.next(); propertyTag !== null; propertyTag = iter.next()) {
      const propertyIdTag = PROPERTY_ID_TAG_VARIANTS[propertyTag];
      this.addPropertyOrWarn(ref, propertyIdTagName(propertyIdTag), idx, propertyUsage.range);
    }
    for (const property of propertyUsage.customProperties.all()) this.addPropertyOrWarn(ref, property, idx, propertyUsage.range);
  }
}

class ThrownScanImportsAndExportsError {
  constructor(readonly error: ScanImportsAndExportsError) {}
}

export function viaScanImportsAndExportsError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownScanImportsAndExportsError)) throw e;
    throw new ThrownLinkError(linkErrorFrom(e.error));
  }
}
