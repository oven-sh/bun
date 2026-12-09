"use on demand";
"use among threads";
import { type Bytes, NOTHING } from "../../rust/bytes.ts";
import { unreachable } from "../../rust/core.ts";
import { Vec, pinned, roomy } from "../../rust/vec.ts";
import { letters, u64 } from "dough";
import { type DynamicImportUse, ScopeUseList } from "../ast/ast-result.ts";
import { type BArray, BKind, type BObject, Identifier } from "../ast/b.ts";
import { indexDefault } from "../ast/base.ts";
import { Binding } from "../ast/binding.ts";
import { CallUnwrap, Dot, EObject, EString } from "../ast/e.ts";
import { type Data as AstExprData, EXPR_EMPTY, Expr, importIdentifierIntoDataStore } from "../ast/expr.ts";
import { Decl, NamespaceAlias, Property, PropertyKind } from "../ast/g.ts";
import { ImportRecord, Tag, internalBitFlagsDefault as importRecordInternalBitFlagsDefault } from "../ast/import-record.ts";
import {
  type AstRef,
  ImportKind,
  LOC_EMPTY,
  type Loc,
  PROPERTY_NONE,
  RANGE_NONE,
  REF_NONE,
  Range,
  RefTag,
  type Source,
  newRef,
  refHash,
  refInnerIndex,
} from "../ast/index.ts";
import {
  ClauseItem,
  DeclaredSymbol,
  DeclaredSymbolList,
  Dependency,
  ExportsKind,
  ImportItemStatus,
  type InlinedEnumValueDecoded,
  LocRef,
  NamedExport,
  NamedImport,
  Part,
  PartTag,
  TlaCheck,
  stmtOrExprToExpr,
  storeRefAsPtr,
} from "../ast/nodes.ts";
import { type ExportDefault, Import, Kind as AstSKind, Local, LocalOrigin, SExpr } from "../ast/s.ts";
import { Kind as AstScopeKind, Scope } from "../ast/scope.ts";
import { type Data as AstStmtData, DataKind, Stmt } from "../ast/stmt.ts";
import { AstSymbol, INVALID_CHUNK_INDEX, INVALID_NESTED_SCOPE_SLOT, Kind as AstSymbolKind, type Use, useUnscoped } from "../ast/symbol.ts";
import type { Target } from "../ast/target.ts";
import { MetadataKind } from "../ast/ts.ts";
import { astAllocVec, astAllocVecFromSlice, astBox_NamespaceAlias } from "../bun-alloc/index.ts";
import { append } from "../bun-core/string/immutable.ts";
import { MutableString } from "../bun-core/string/mutable-string.ts";
import { BundledAst, internalBitFlagsDefault as bundlerBundledAstInternalBitFlagsDefault } from "./bundled-ast.ts";
import {
  ArrayHashMap,
  AutoContext,
  StringArrayHashMap,
  type StringHashMap,
  autoContextEql_AstRef,
  autoContextHash_AstRef,
} from "../collections/array-hash-map.ts";
import { vecAppend, vecFromSlice_Decl, vecLenU32, vecSlice } from "../collections/vec-ext.ts";
import type { OfBytes3 } from "../common/manuals.ts";
import { ownIntoDataStore } from "../common/traits.ts";
import { vecFromIterIn } from "../model/alloc.ts";
import { vecFromIter, vecFromIter2 } from "../model/alloc/ast-alloc.ts";
import { allocSliceCopy, allocSliceCopy2, allocSliceFillDefault2 } from "../model/alloc/mimalloc-arena.ts";
import { ModuleType } from "../options-types/bundle-enums.ts";
import { Path, PathName } from "../paths/index.ts";

export class AstBuilder implements Value {
  constructor(
    readonly sourceIndex: u32,
    readonly stmts: Inline<Pinned<Vec<Stmt>>>,
    readonly symbols: Inline<Pinned<Vec<Pinned<AstSymbol>>>>,
    readonly importRecords: Inline<Pinned<Vec<Pinned<ImportRecord>>>>,
    readonly namedImports: Inline<Pinned<ArrayHashMap<AstRef, Pinned<NamedImport>>>>,
    readonly namedExports: Inline<Pinned<StringArrayHashMap<NamedExport>>>,
    readonly importRecordsForCurrentPart: Inline<Pinned<Vec<u32>>>,
    readonly currentScope: Inline<Pinned<Scope>>,
    public moduleRef: AstRef,
    readonly declaredSymbols: Inline<Pinned<DeclaredSymbolList>>,
    /** When set, codegen is altered */
    readonly hotReloading: boolean,
    public hmrApiRef: AstRef,
  ) {}

  moved(): AstBuilder {
    return new AstBuilder(
      this.sourceIndex,
      this.stmts.moved(),
      this.symbols.moved(),
      this.importRecords.moved(),
      this.namedImports.moved(),
      this.namedExports.moved(),
      this.importRecordsForCurrentPart.moved(),
      this.currentScope.moved(),
      this.moduleRef,
      this.declaredSymbols.moved(),
      this.hotReloading,
      this.hmrApiRef,
    );
  }

  static init(source: Pinned<Source>, hotReloading: boolean): AstBuilder {
    // overwritten below
    // overwritten below
    const base = pinned(Scope.default());
    const ab = pinned(
      new AstBuilder(
        source.index,
        new Vec<Stmt>(),
        new Vec<Pinned<AstSymbol>>(),
        new Vec<Pinned<ImportRecord>>(),
        ArrayHashMap.default2<AstRef, Pinned<NamedImport>, AutoContext, typeof AutoContext>(AutoContext),
        /* namedExports */ StringArrayHashMap.default2(),
        /* importRecordsForCurrentPart */ new Vec<u32>(),
        /* currentScope */ new Scope(
          AstScopeKind.Entry,
          /* parent */ null,
          base.children.moved(),
          base.members,
          base.generated.moved(),
          base.visitSpan,
          /* labelRef */ REF_NONE,
          base.labelStmtIsLoop,
          base.containsDirectEval,
          base.containsWith,
          base.forbidArguments,
          base.strictMode,
          base.isAfterConstLocalPrefix,
          base.tsNamespace,
        ),
        /* moduleRef */ REF_NONE,
        /* declaredSymbols */ DeclaredSymbolList.default(),
        hotReloading,
        /* hmrApiRef */ REF_NONE,
      ),
    );
    ab.moduleRef = ab.newSymbol(AstSymbolKind.Other, letters("module"));
    ab.hmrApiRef = ab.newSymbol(AstSymbolKind.Other, letters("hmr"));
    return ab.moved();
  }

  newSymbol(this: Pinned<AstBuilder>, kind: AstSymbolKind, identifier: Bytes): u64 {
    const innerIndex = this.symbols.length;
    this.symbols.push(
      new AstSymbol(
        /* originalName */ identifier,
        /* namespaceAlias */ null,
        /* link */ REF_NONE,
        /* useCountEstimate */ 0,
        INVALID_CHUNK_INDEX,
        INVALID_NESTED_SCOPE_SLOT,
        kind,
        ImportItemStatus.None,
        /* flags */ 0,
      ),
    );
    const ref_ = newRef(innerIndex, this.sourceIndex, RefTag.Symbol);
    this.currentScope.generated.push(ref_);
    this.declaredSymbols.append(new DeclaredSymbol(ref_, true));
    return ref_;
  }

  getSymbol(this: Pinned<AstBuilder>, ref_: AstRef): Pinned<AstSymbol> {
    return this.symbols.room[refInnerIndex(ref_)];
  }

  addImportRecord(this: Pinned<AstBuilder>, path: Bytes, kind: ImportKind): u32 {
    const index = this.importRecords.length;
    this.importRecords.push(
      new ImportRecord(
        Range.default(),
        Path.init(path),
        kind,
        Tag.None,
        /* loader */ null,
        /* sourceIndex */ indexDefault(),
        /* originalPath */ NOTHING,
        importRecordInternalBitFlagsDefault(),
      ),
    );
    return index;
  }

  addImportStmt(this: Pinned<AstBuilder>, path: Bytes, identifiersToImport: [Bytes]): [Expr] {
    const out: Lasting<Expr[]> = [EXPR_EMPTY];
    const record = this.addImportRecord(path, ImportKind.Stmt);
    const pathName = PathName.init(path);
    const nonUnique = MutableString.ensureValidIdentifier(pathName.nonUniqueNameStringBase());
    const name = append(letters("import_"), nonUnique);
    // Copy into the arena so the raw `*const [u8]` stored on the
    // Symbol outlives this stack frame.
    const name2 = allocSliceCopy2(name);
    const namespaceRef = this.newSymbol(AstSymbolKind.Other, name2);
    const clauses = allocSliceFillDefault2(1, ClauseItem.default);
    const all: Lasting<Bytes[]> = [identifiersToImport[0]];
    const count = Math.min(1, clauses.length);
    for (let i = 0; i < count; i++) {
      const importId = all[i];
      const clause = clauses[i];
      // must be given '[N][]const u8'
      const ref_ = this.newSymbol(AstSymbolKind.Import, importId);
      if (this.hotReloading) {
        const next = astBox_NamespaceAlias(
          new NamespaceAlias(namespaceRef, /* alias */ importId, /* wasOriginallyPropertyAccess */ false, record),
        );
        this.getSymbol(ref_).namespaceAlias = next;
      }
      out[i] = this.newExpr(ref_, importIdentifierIntoDataStore);
      clause.become(
        new ClauseItem(/* alias */ importId, /* aliasLoc */ LOC_EMPTY, /* name */ new LocRef(LOC_EMPTY, ref_), /* originalName */ importId),
      );
    }
    this.appendStmt(
      pinned(
        new Import(
          namespaceRef,
          /* defaultName */ null,
          /* items */ clauses,
          /* starNameLoc */ LOC_EMPTY,
          record,
          /* isSingleLine */ 1 < 1,
          /* phaseDefer */ false,
        ),
      ),
    );
    return [out[0]];
  }

  appendStmt<T extends { storeAlloc(): AstStmtData }>(this: Pinned<AstBuilder>, data: T): void {
    "use inline";
    this.stmts.reserve(1);
    this.stmts.push(this.newStmt(data));
  }

  newStmt<T extends { storeAlloc(): AstStmtData }>(this: Pinned<AstBuilder>, data: T): Stmt {
    return Stmt.alloc(data, LOC_EMPTY);
  }

  newExpr<T>(this: Pinned<AstBuilder>, data: T, intoDataStore: (arrow: T) => AstExprData): Expr {
    return Expr.init<T>(data, LOC_EMPTY, intoDataStore);
  }

  newExternalSymbol(this: Pinned<AstBuilder>, name: Bytes): u64 {
    const ref_ = this.newSymbol(AstSymbolKind.Other, name);
    const sym = this.getSymbol(ref_);
    sym.setMustNotBeRenamed(true);
    return ref_;
  }

  toBundledAst(this: Pinned<AstBuilder>, target: Target): BundledAst {
    // TODO: missing import scanner
    const parts = pinned(roomy<Pinned<Part>>(2));
    // `*parts.mut_(i) = ...` on a grown-but-uninitialized slot first
    // *drops* the (uninitialized) prior `Part` — and `Part` carries Drop
    // fields (`Vec`/`HashMap`), so that drop frees garbage and corrupts the
    // heap (observed downstream as `printStmt` reading a junk `Stmt`
    // discriminant from an arena allocation that was clobbered). Append
    // into the reserved capacity instead so no drop runs.
    parts.push(Part.default());
    // overwritten below with the arena-backed copy (`stmtsInBump`)
    // pretend that every symbol was used
    const map = pinned(ArrayHashMap.default2<AstRef, Use, AutoContext, typeof AutoContext>(AutoContext));
    map.ensureTotalCapacity(this.symbols.length);
    const end = this.symbols.length;
    for (let i = 0; i < end; i++) {
      map.putAssumeCapacity(newRef(i, this.sourceIndex, RefTag.Symbol), useUnscoped(1), autoContextHash_AstRef, autoContextEql_AstRef);
    }
    parts.push(
      new Part(
        /* stmts */ [],
        /* scopes */ [],
        /* importRecordIndices */ new Vec<u32>(),
        /* declaredSymbols */ DeclaredSymbolList.default(),
        /* symbolUses */ map.moved(),
        /* importSymbolPropertyUses */ null,
        /* dependencies */ new Vec<Dependency>(),
        /* canBeRemovedIfUnused */ false,
        /* forceTreeShaking */ false,
        PartTag.None,
      ),
    );
    const topLevelSymbolsToParts = pinned(ArrayHashMap.default2<AstRef, Pinned<Vec<u32>>, AutoContext, typeof AutoContext>(AutoContext));
    const generatedLen = this.currentScope.generated.length;
    topLevelSymbolsToParts.ensureTotalCapacity(generatedLen);
    // `ArrayHashMap` keeps keys/values in private `Vec`s and rebuilds
    // hashes on every `putAssumeCapacity`, so a plain pre-reserved
    // insert loop suffices (and `reIndex` is a no-op here). `Vec` is
    // move-only, so allocate a fresh one per key.
    for (const ref_ of vecSlice<Vec<AstRef>, u64>(this.currentScope.generated)) {
      topLevelSymbolsToParts.putAssumeCapacityRef(ref_, astAllocVecFromSlice([1]));
    }
    topLevelSymbolsToParts.reIndex(refHash);
    // For more details on this section, look at js_parser.toAST
    // This is mimicking how it calls ImportScanner
    //
    // `ImportScanner` is currently monomorphized
    // over the concrete `P<'_, TS, J, SCAN>` parser only (see
    // ImportScanner.rs:30), so the equivalent transform is open-coded here
    // for the stmt shapes `AstBuilder` callers actually emit (`S.Import`,
    // `S.Local{is_export}`, `S.ExportDefault(expr)`). Without this, the
    // generated server-component proxy keeps raw `export` keywords inside
    // the HMR function wrapper and JSC rejects the chunk with
    // `SyntaxError: Unexpected keyword 'export'`. If `ImportScanner` /
    // `ConvertESMExportsForHmr` ever grow a `ParserLike` host trait, this
    // open-coded transform can be replaced by the real implementations.
    //
    // A `Vec<Stmt>` would
    // drop with `self`, leaving `parts[1].stmts` dangling once the
    // builder goes out of scope (UAF in the printer). Copy the `Copy`
    // `Stmt`s into the bump arena so the returned
    // `BundledAst` owns them with parser-arena lifetime.
    if (this.hotReloading) {
      // get a estimate on how many statements there are going to be
      const preallocCount = this.stmts.length + 2;
      const hmrStmts = pinned(roomy<Stmt>(preallocCount));
      const exportProps = pinned(new Vec<Pinned<Property>>());
      // Walk the input stmts once, mirroring what `ImportScanner.scan`
      // (with `hot_module_reloading_transformations=true`) followed by
      // `ConvertESMExportsForHmr.convertStmt` would do for each shape.
      const inStmts = pinned(this.stmts.taken());
      for (const stmt of inStmts.all()) {
        const data = stmt.data;
        switch (data.kind) {
          case DataKind.SImport: {
            const st = data.value;
            // ImportScanner: track the record + named_imports for
            // each clause item so the linker can bind symbols.
            this.importRecordsForCurrentPart.push(storeRefAsPtr<Pinned<Import>>(st)!.importRecordIndex);
            for (const item of storeRefAsPtr<Pinned<Import>>(st)!.items) {
              const ref_ = item.name.ref_;
              this.namedImports.put(
                ref_,
                pinned(
                  new NamedImport(
                    /* localPartsWithUses */ astAllocVec<u32>(),
                    item.alias,
                    item.aliasLoc,
                    storeRefAsPtr<Pinned<Import>>(st)!.namespaceRef,
                    storeRefAsPtr<Pinned<Import>>(st)!.importRecordIndex,
                    /* aliasIsStar */ false,
                    /* isExported */ false,
                  ),
                ),
                autoContextHash_AstRef,
                autoContextEql_AstRef,
              );
            }
            // convertStmt: `deduplicatedImport` is a no-op for
            // AstBuilder (each generated file emits at most one
            // import per record), so just forward the stmt.
            hmrStmts.push(stmt);
            continue;
          }
          case DataKind.SLocal: {
            const st = data.value;
            if (storeRefAsPtr<Pinned<Local>>(st)!.isExport) {
              // convertStmt: strip `export`, then visitBindingToExport
              // for each decl. AstBuilder only emits `B.Identifier`
              // bindings with `kind != .import` and
              // `has_been_assigned_to == false`, so the simple
              // `'abc,'` arm of visitRefToExport applies.
              storeRefAsPtr<Pinned<Local>>(st)!.isExport = false;
              const end = vecLenU32(storeRefAsPtr<Pinned<Local>>(st)!.decls);
              for (let i = 0; i < end; i++) {
                const binding = vecSlice<Vec<Pinned<Decl>>, Pinned<Decl>>(storeRefAsPtr<Pinned<Local>>(st)!.decls)[i].binding;
                const data = binding.data;
                if (data.kind === BKind.BIdentifier) {
                  const ref_ = storeRefAsPtr<Pinned<Identifier>>(data.value)!.ref;
                  const originalName = this.symbols.room[refInnerIndex(ref_)].originalName;
                  // ImportScanner.recordExportedBinding → recordExport
                  this.recordExport(binding.loc, originalName, ref_);
                  const key = Expr.init(pinned(EString.init(originalName)), binding.loc, ownIntoDataStore);
                  const value = Expr.initIdentifier(ref_, binding.loc);
                  exportProps.push(
                    new Property(
                      /* initializer */ null,
                      PropertyKind.Normal,
                      /* flags */ PROPERTY_NONE,
                      /* classStaticBlock */ null,
                      /* tsDecorators */ [],
                      key,
                      value,
                      { kind: MetadataKind.MNone },
                    ),
                  );
                }
              }
              hmrStmts.push(stmt);
              continue;
            }
            break;
          }
          case DataKind.SExportDefault: {
            const st = data.value;
            // ImportScanner: recordExport("default", default_name.ref)
            const defaultRef = storeRefAsPtr<Pinned<ExportDefault>>(st)!.defaultName.ref_;
            this.recordExport(storeRefAsPtr<Pinned<ExportDefault>>(st)!.defaultName.loc, letters("default"), defaultRef);
            // convertStmt: AstBuilder only emits the `.expr` arm
            // (`registerClientReference(...)`), which is not
            // `canBeMoved()` — generate a temp const binding and
            // reference it from `exportProps`.
            const value = stmtOrExprToExpr(storeRefAsPtr<Pinned<ExportDefault>>(st)!.value);
            const tempId = this.generateTempRef(letters("default_export"));
            parts.room[1].declaredSymbols.append(new DeclaredSymbol(tempId, true));
            parts.room[1].symbolUses.put(tempId, useUnscoped(1), autoContextHash_AstRef, autoContextEql_AstRef);
            vecAppend<AstRef>(this.currentScope.generated, tempId);
            const key = Expr.init(pinned(EString.init(letters("default"))), stmt.loc, ownIntoDataStore);
            const initIdentifier = Expr.initIdentifier(tempId, stmt.loc);
            exportProps.push(
              new Property(
                /* initializer */ null,
                PropertyKind.Normal,
                /* flags */ PROPERTY_NONE,
                /* classStaticBlock */ null,
                /* tsDecorators */ [],
                key,
                /* value */ initIdentifier,
                { kind: MetadataKind.MNone },
              ),
            );
            const decls = pinned(vecFromSlice_Decl([new Decl(Binding.alloc(pinned(new Identifier(tempId)), stmt.loc), value)]));
            hmrStmts.push(
              Stmt.alloc(pinned(new Local(AstSKind.KConst, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), stmt.loc),
            );
            continue;
          }
        }
        hmrStmts.push(stmt);
      }
      // ConvertESMExportsForHmr.finalize:
      if (exportProps.length !== 0) {
        // `hmr.exports = { ... };`
        const init = Expr.init(
          pinned(
            new Dot(
              /* target */ Expr.initIdentifier(this.hmrApiRef, LOC_EMPTY),
              /* name */ letters("exports"),
              /* nameLoc */ LOC_EMPTY,
              /* optionalChain */ null,
              /* canBeRemovedIfUnused */ false,
              /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
              /* isImportPropertyUse */ false,
            ),
          ),
          LOC_EMPTY,
          ownIntoDataStore,
        );
        const properties = pinned(vecFromIter2(exportProps));
        const value = Expr.assign(
          init,
          Expr.init(
            new EObject(
              properties.moved(),
              /* commaAfterSpread */ LOC_EMPTY,
              /* isSingleLine */ false,
              /* isParenthesized */ false,
              /* wasOriginallyMacro */ false,
              /* closeBraceLoc */ LOC_EMPTY,
            ),
            LOC_EMPTY,
            ownIntoDataStore,
          ),
        );
        hmrStmts.push(Stmt.alloc(pinned(new SExpr(value, false)), LOC_EMPTY));
        // mark a dependency on module_ref so it is renamed
        parts.room[1].symbolUses.put(this.moduleRef, useUnscoped(1), autoContextHash_AstRef, autoContextEql_AstRef);
        parts.room[1].declaredSymbols.append(new DeclaredSymbol(this.moduleRef, true));
      }
      // Head-part bookkeeping (only `parts[0]`, which is the empty
      // namespace-export part): mark dead and depend on `parts[1]`.
      parts.room[0].tag = PartTag.DeadDueToInlining;
      parts.room[0].dependencies.push(new Dependency(this.sourceIndex, 1));
      const stmtsInBump = allocSliceCopy(hmrStmts.all());
      parts.room[1].stmts = stmtsInBump;
    } else {
      // Non-HMR path: mirror `ImportScanner.scan(AstBuilder, p, stmts,
      // false, false, {})` for the stmt shapes AstBuilder callers emit
      // (`S.Import`, `S.Local{is_export}`, `S.ExportDefault`). This
      // scan is what populates `namedExports` /
      // `namedImports` / `importRecordsForCurrentPart`; without it
      // the linker can't bind imports against this generated module
      // (e.g. `import { ssrManifest } from "bun:bake/server"` →
      // "No matching export"). See the note above re: monomorphization.
      const inStmts = pinned(this.stmts.taken());
      for (const stmt of inStmts.all()) {
        const data = stmt.data;
        switch (data.kind) {
          case DataKind.SImport: {
            const st = data.value;
            this.importRecordsForCurrentPart.push(storeRefAsPtr<Pinned<Import>>(st)!.importRecordIndex);
            for (const item of storeRefAsPtr<Pinned<Import>>(st)!.items) {
              const ref_ = item.name.ref_;
              this.namedImports.put(
                ref_,
                pinned(
                  new NamedImport(
                    /* localPartsWithUses */ astAllocVec<u32>(),
                    item.alias,
                    item.name.loc,
                    storeRefAsPtr<Pinned<Import>>(st)!.namespaceRef,
                    storeRefAsPtr<Pinned<Import>>(st)!.importRecordIndex,
                    /* aliasIsStar */ false,
                    /* isExported */ false,
                  ),
                ),
                autoContextHash_AstRef,
                autoContextEql_AstRef,
              );
            }
            continue;
          }
          case DataKind.SLocal: {
            const st = data.value;
            if (storeRefAsPtr<Pinned<Local>>(st)!.isExport) {
              const end = vecLenU32(storeRefAsPtr<Pinned<Local>>(st)!.decls);
              for (let i = 0; i < end; i++) {
                const binding = vecSlice<Vec<Pinned<Decl>>, Pinned<Decl>>(storeRefAsPtr<Pinned<Local>>(st)!.decls)[i].binding;
                this.recordExportedBinding(binding);
              }
              continue;
            }
            break;
          }
          case DataKind.SExportDefault: {
            const st = data.value;
            const defaultRef = storeRefAsPtr<Pinned<ExportDefault>>(st)!.defaultName.ref_;
            this.recordExport(storeRefAsPtr<Pinned<ExportDefault>>(st)!.defaultName.loc, letters("default"), defaultRef);
            continue;
          }
        }
      }
      const stmtsInBump = allocSliceCopy(inStmts.all());
      parts.room[1].stmts = stmtsInBump;
    }
    const old = pinned(this.declaredSymbols.moved());
    this.declaredSymbols.become(DeclaredSymbolList.default());
    parts.room[1].declaredSymbols.become(old);
    const next = pinned(vecFromIter<u32, Pinned<Vec<u32>>>(pinned(this.importRecordsForCurrentPart.taken())));
    parts.room[1].importRecordIndices.become(next);
    const old2 = pinned(this.currentScope.moved());
    this.currentScope.become(Scope.default());
    const vecFromIterIn2 = pinned(vecFromIterIn<Pinned<AstSymbol>, Pinned<Vec<Pinned<AstSymbol>>>>(pinned(this.symbols.taken())));
    const moduleRef = this.moduleRef;
    const vecFromIterIn3 = pinned(
      vecFromIterIn<Pinned<ImportRecord>, Pinned<Vec<Pinned<ImportRecord>>>>(pinned(this.importRecords.taken())),
    );
    const vec2 = pinned(astAllocVec<u32>());
    const old3 = pinned(this.namedImports.moved());
    this.namedImports.become(ArrayHashMap.default2<AstRef, Pinned<NamedImport>, AutoContext, typeof AutoContext>(AutoContext));
    const old4 = pinned(this.namedExports.moved());
    this.namedExports.become(StringArrayHashMap.default2<NamedExport>());
    return new BundledAst(
      /* approximateNewlineCount */ 1,
      /* nestedScopeSlotCounts */ [0, 0, 0, 0, 0],
      ExportsKind.Esm,
      ModuleType.Unknown,
      /* importRecords */ vecFromIterIn3.moved(),
      /* hashbang */ NOTHING,
      /* directives */ [],
      /* exportDefaultAliasOfImport */ REF_NONE,
      parts.moved(),
      /* urlForCss */ NOTHING,
      /* symbols */ vecFromIterIn2.moved(),
      /* moduleScope */ old2.moved(),
      /* charFreq */ null,
      /* exportsRef */ REF_NONE,
      moduleRef,
      /* wrapperRef */ REF_NONE,
      /* topLevelAwaitKeyword */ RANGE_NONE,
      TlaCheck.default(),
      /* namedImports */ old3.moved(),
      /* namedExports */ old4.moved(),
      /* exportStarImportRecords */ vec2.moved(),
      /* dynamicImportAliases */ ArrayHashMap.default2<u32, DynamicImportUse, AutoContext, typeof AutoContext>(AutoContext),
      topLevelSymbolsToParts.moved(),
      /* scopeUses */ ScopeUseList.default(),
      /* commonjsNamedExports */ StringArrayHashMap.default2(),
      /* redirectImportRecordIndex */ 0xffffffff,
      target,
      /* tsEnums */ ArrayHashMap.default2<
        AstRef,
        Pinned<StringHashMap<InlinedEnumValueDecoded, Vec<InlinedEnumValueDecoded>, typeof OfBytes3>>,
        AutoContext,
        typeof AutoContext
      >(AutoContext),
      bundlerBundledAstInternalBitFlagsDefault(),
    );
  }

  generateTempRef(this: Pinned<AstBuilder>, name: Bytes | null): AstRef {
    "use inline";
    // Rust aborts on OOM by default; explicit expect for clarity
    return this.newSymbol(AstSymbolKind.Other, name ?? letters("temp"));
  }

  recordExport(this: Pinned<AstBuilder>, loc: Loc, alias: Bytes, ref_: AstRef): void {
    "use inline";
    // Duplicate exports are an error
    if (this.namedExports.get(alias) !== null) unreachable();
    this.namedExports.put(alias, new NamedExport(ref_, LOC_EMPTY));
  }

  recordExportedBinding(this: Pinned<AstBuilder>, binding: Binding): void {
    const data = binding.data;
    switch (data.kind) {
      case BKind.BMissing:
        return;
      case BKind.BIdentifier: {
        const ident = data.value;
        const originalName = this.symbols.room[refInnerIndex(storeRefAsPtr<Pinned<Identifier>>(ident)!.ref)].originalName;
        this.recordExport(binding.loc, originalName, storeRefAsPtr<Pinned<Identifier>>(ident)!.ref);
        return;
      }
      case BKind.BArray: {
        const array = data.value;
        for (const prop of storeRefAsPtr<Pinned<BArray>>(array)!.getItems()) this.recordExportedBinding(prop.binding);
        return;
      }
      case BKind.BObject: {
        const obj = data.value;
        for (const prop of storeRefAsPtr<Pinned<BObject>>(obj)!.getProperties()) this.recordExportedBinding(prop.value);
        return;
      }
    }
  }
}
