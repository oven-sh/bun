"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import { Ref, holdsFor, unreachable } from "../../../rust/core.ts";
import { aim, aimed } from "../../../rust/pointers.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { copyOver, letters, subarray } from "dough";
import { type BArray, BKind, type BObject, Identifier } from "../../ast/b.ts";
import type { Index } from "../../ast/base.ts";
import { Binding } from "../../ast/binding.ts";
import { Call, CallKind, CallUnwrap, Dot, EFunction, EObject, EString, type ImportIdentifier } from "../../ast/e.ts";
import { DataKind as AstExprDataKind, Expr, importIdentifierIntoDataStore } from "../../ast/expr.ts";
import { Decl, Fn, FnBody, NamespaceAlias, Property, PropertyKind } from "../../ast/g.ts";
import { FLAGS_IS_UNUSED } from "../../ast/import-record.ts";
import {
  type AstRef,
  FUNCTION_NONE,
  FlagsFunction,
  LOC_EMPTY,
  type Loc,
  PROPERTY_NONE,
  REF_NONE,
  locIsEmpty,
  locToNullable,
  refHash,
  refInnerIndex,
  refIsValid,
} from "../../ast/index.ts";
import {
  ClauseItem,
  DeclaredSymbol,
  DeclaredSymbolList,
  Dependency,
  type LocRef,
  type Part,
  PartTag,
  StmtOrExprKind,
  stmtOrExprToExpr,
  storeRefAsPtr,
} from "../../ast/nodes.ts";
import {
  type Class,
  type ExportClause,
  type ExportDefault,
  type ExportFrom,
  type ExportStar,
  Import,
  Kind as AstSKind,
  Local,
  LocalOrigin,
  Return,
  SExpr,
  type SFunction,
} from "../../ast/s.ts";
import { DataKind as AstStmtDataKind, Stmt } from "../../ast/stmt.ts";
import { Kind as AstSymbolKind, type Use, useMerge, useUnscoped } from "../../ast/symbol.ts";
import { MetadataKind } from "../../ast/ts.ts";
import { astAllocVec, astBox_NamespaceAlias } from "../../bun-alloc/index.ts";
import { type StringArrayHashMap, autoContextEql_AstRef, autoContextHash_AstRef } from "../../collections/array-hash-map.ts";
import { vecAppend, vecAppend2, vecAppendSlice, vecClearRetainingCapacity, vecLenU32, vecSlice } from "../../collections/vec-ext.ts";
import { ownIntoDataStore } from "../../common/traits.ts";
import {
  type ImportRecordList,
  currentScopeMut,
  forgetPartUse,
  generateTempRef,
  importRecordListItems,
  importRecordListItemsMut,
} from "../p.ts";
import type { P } from "../parse/index.ts";
import { ReactRefresh } from "../parser.ts";
import { allocSliceCopy, allocSliceFillWith } from "../../model/alloc/mimalloc-arena.ts";

export class ConvertESMExportsForHmr implements Value {
  constructor(
    readonly lastPart: Pinned<Part>,
    /**
     * files in node modules will not get hot updates, so the code generation
     * can be a bit more concise for re-exports
     */
    readonly isInNodeModules: boolean,
    readonly importsSeen: Inline<Pinned<StringArrayHashMap<Pinned<ImportRef>>>>,
    readonly exportStarProps: Inline<Pinned<Vec<Pinned<Property>>>>,
    readonly exportProps: Inline<Pinned<Vec<Pinned<Property>>>>,
    readonly stmts: Inline<Pinned<Vec<Stmt>>>,
  ) {}

  convertStmt<TS extends boolean>(this: Pinned<ConvertESMExportsForHmr>, p: P<TS, false>, stmt: Stmt): void {
    const data = stmt.data;
    let newStmt: Stmt;
    switch (data.kind) {
      case AstStmtDataKind.SLocal: {
        const st = data.value;
        if (!storeRefAsPtr<Pinned<Local>>(st)!.isExport) {
          newStmt = stmt;
        } else {
          storeRefAsPtr<Pinned<Local>>(st)!.isExport = false;
          let newLen: usize = 0;
          const declsLen = vecLenU32(storeRefAsPtr<Pinned<Local>>(st)!.decls);
          for (let i = 0; i < declsLen; i++) {
            const x = storeRefAsPtr<Pinned<Local>>(st)!.decls.room[i];
            const { binding, value } = x;
            if (value === null) {
              const next = pinned(new Decl(binding, null));
              storeRefAsPtr<Pinned<Local>>(st)!.decls.room[newLen] = next;
              newLen++;
              this.visitBindingToExport(p, binding);
              continue;
            }
            const data = binding.data;
            if (data.kind !== BKind.BMissing) {
              if (data.kind === BKind.BIdentifier) {
                const idRef = storeRefAsPtr<Pinned<Identifier>>(data.value)!.ref;
                const symbol = p.symbols.room[refInnerIndex(idRef)];
                // if the symbol is not used, we don't need to preserve
                // a binding in this scope. we can move it to the exports object.
                if (symbol.useCountEstimate === 0 && value.canBeMoved()) {
                  const key = Expr.init(pinned(EString.init(symbol.originalName)), binding.loc, ownIntoDataStore);
                  this.exportProps.push(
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
                } else {
                  const next = pinned(new Decl(binding, value));
                  storeRefAsPtr<Pinned<Local>>(st)!.decls.room[newLen] = next;
                  newLen++;
                  this.visitBindingToExport(p, binding);
                }
              } else {
                const next = pinned(new Decl(binding, value));
                storeRefAsPtr<Pinned<Local>>(st)!.decls.room[newLen] = next;
                newLen++;
                this.visitBindingToExport(p, binding);
              }
            }
          }
          if (newLen === 0) return;
          storeRefAsPtr<Pinned<Local>>(st)!.decls.truncate(newLen);
          newStmt = stmt;
        }
        break;
      }
      case AstStmtDataKind.SExportDefault: {
        const st = data.value;
        block: {
          // When React Fast Refresh needs to tag the default export, the statement
          // cannot be moved, since a local reference is required.
          if (p.options.features.reactFastRefresh) {
            const x = storeRefAsPtr<Pinned<ExportDefault>>(st)!.value;
            if (x.kind === StmtOrExprKind.Stmt && x.value.data.kind === AstStmtDataKind.SFunction) {
              // All other functions can be properly moved.
              const x2 = storeRefAsPtr<Pinned<ExportDefault>>(st)!.value;
              if (x2.kind !== StmtOrExprKind.Stmt) unreachable();
              const s = x2.value;
              const data = s.data;
              if (data.kind !== AstStmtDataKind.SFunction) unreachable();
              const symbol = storeRefAsPtr<Pinned<SFunction>>(data.value)!.func.name;
              if (symbol !== null) {
                const name = p.symbols.room[refInnerIndex(symbol.ref_)].originalName;
                if (ReactRefresh.isComponentishName(name)) {
                  // Lower to a function statement, and reference the function in the export list.
                  const key = Expr.init(pinned(EString.init(letters("default"))), stmt.loc, ownIntoDataStore);
                  const value = Expr.initIdentifier(symbol.ref_, stmt.loc);
                  this.exportProps.push(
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
                  newStmt = s;
                  break block;
                }
              }
            }
          }
          // Try to move the export default expression to the end.
          const x = storeRefAsPtr<Pinned<ExportDefault>>(st)!.value;
          let canBeMovedToInnerScope: boolean;
          if (x.kind === StmtOrExprKind.Stmt) {
            const data = x.value.data;
            if (data.kind === AstStmtDataKind.SClass) {
              const c = data.value;
              const holds =
                storeRefAsPtr<Pinned<Class>>(c)!.class_.canBeMoved() &&
                holdsFor(storeRefAsPtr<Pinned<Class>>(c)!.class_.className, name =>
                  name !== null ? p.symbols.room[refInnerIndex(name.ref_)].useCountEstimate === 0 : true,
                );
              canBeMovedToInnerScope = holds;
            } else if (data.kind === AstStmtDataKind.SFunction) {
              const name = storeRefAsPtr<Pinned<SFunction>>(data.value)!.func.name;
              if (name !== null) canBeMovedToInnerScope = p.symbols.room[refInnerIndex(name.ref_)].useCountEstimate === 0;
              else canBeMovedToInnerScope = true;
            } else {
              unreachable();
            }
          } else {
            const e = x.value;
            if (e.data.kind === AstExprDataKind.EIdentifier) canBeMovedToInnerScope = true;
            else canBeMovedToInnerScope = e.canBeMoved();
          }
          if (canBeMovedToInnerScope) {
            const value = stmtOrExprToExpr(storeRefAsPtr<Pinned<ExportDefault>>(st)!.value);
            const key = Expr.init(pinned(EString.init(letters("default"))), stmt.loc, ownIntoDataStore);
            this.exportProps.push(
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
            // no statement emitted
            return;
          }
          // Otherwise, an identifier must be exported
          const x2 = storeRefAsPtr<Pinned<ExportDefault>>(st)!.value;
          if (x2.kind === StmtOrExprKind.Expr) {
            const tempId = generateTempRef(p, letters("default_export"));
            this.lastPart.declaredSymbols.append(new DeclaredSymbol(tempId, true));
            this.lastPart.symbolUses.putNoClobber(tempId, useUnscoped(1), refHash);
            vecAppend<AstRef>(currentScopeMut(p).generated, tempId);
            const key = Expr.init(pinned(EString.init(letters("default"))), stmt.loc, ownIntoDataStore);
            const value = Expr.initIdentifier(tempId, stmt.loc);
            this.exportProps.push(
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
            const expr = stmtOrExprToExpr(storeRefAsPtr<Pinned<ExportDefault>>(st)!.value);
            const decls = pinned(astAllocVec<Pinned<Decl>>());
            vecAppend2(decls, pinned(new Decl(Binding.alloc(pinned(new Identifier(tempId)), stmt.loc), expr)));
            newStmt = Stmt.alloc(pinned(new Local(AstSKind.KConst, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), stmt.loc);
            break block;
          }
          const s = x2.value;
          const data = s.data;
          let ref_: AstRef;
          if (data.kind === AstStmtDataKind.SClass) {
            const class_ = data.value;
            // The visit pass names an anonymous default function
            // but leaves an anonymous default class unnamed. A
            // class statement needs a binding, so use the
            // statement's default name like convertStmtsForChunk.
            const class2 = storeRefAsPtr<Pinned<Class>>(class_)!;
            const exportdefault = storeRefAsPtr<Pinned<ExportDefault>>(st)!;
            if (class2.class_.className === null) class2.class_.className = exportdefault.defaultName;
            ref_ = class2.class_.className.ref_;
          } else if (data.kind === AstStmtDataKind.SFunction) {
            const func = data.value;
            ref_ = storeRefAsPtr<Pinned<SFunction>>(func)!.func.name!.ref_;
          } else {
            unreachable();
          }
          const key = Expr.init(pinned(EString.init(letters("default"))), stmt.loc, ownIntoDataStore);
          const value = Expr.initIdentifier(ref_, stmt.loc);
          this.exportProps.push(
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
          newStmt = s;
          break block;
        }
        break;
      }
      case AstStmtDataKind.SClass: {
        const st = data.value;
        // Strip the "export" keyword
        if (!storeRefAsPtr<Pinned<Class>>(st)!.isExport) {
          newStmt = stmt;
        } else {
          const classNameRef = storeRefAsPtr<Pinned<Class>>(st)!.class_.className!.ref_;
          // Export as CommonJS
          const key = Expr.init(pinned(EString.init(p.symbols.room[refInnerIndex(classNameRef)].originalName)), stmt.loc, ownIntoDataStore);
          const value = Expr.initIdentifier(classNameRef, stmt.loc);
          this.exportProps.push(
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
          storeRefAsPtr<Pinned<Class>>(st)!.isExport = false;
          newStmt = stmt;
        }
        break;
      }
      case AstStmtDataKind.SFunction: {
        const st = data.value;
        // Strip the "export" keyword
        const function_ = storeRefAsPtr<Pinned<SFunction>>(st)!;
        if ((function_.func.flags & (1 << FlagsFunction.IsExport)) === 0) {
          newStmt = stmt;
        } else {
          const function2 = storeRefAsPtr<Pinned<SFunction>>(st)!;
          function2.func.flags = function2.func.flags & ~(1 << FlagsFunction.IsExport) & 255;
          this.visitRefToExport(p, storeRefAsPtr<Pinned<SFunction>>(st)!.func.name!.ref_, null, stmt.loc, false);
          newStmt = stmt;
        }
        break;
      }
      case AstStmtDataKind.SExportClause:
        for (const item of storeRefAsPtr<Pinned<ExportClause>>(data.value)!.items) {
          this.visitRefToExport(p, item.name.ref_, item.alias, item.name.loc, false);
        }
        // do not emit a statement here
        return;
      case AstStmtDataKind.SExportFrom: {
        const st = data.value;
        const deduped = this.deduplicatedImport(
          p,
          storeRefAsPtr<Pinned<ExportFrom>>(st)!.importRecordIndex,
          storeRefAsPtr<Pinned<ExportFrom>>(st)!.namespaceRef,
          storeRefAsPtr<Pinned<ExportFrom>>(st)!.items,
          stmt.loc,
          null,
          stmt.loc,
        );
        for (const item of storeRefAsPtr<Pinned<ExportFrom>>(st)!.items) {
          const ref_ = item.name.ref_;
          const at = refInnerIndex(ref_);
          const symbol = p.symbols.room[at];
          // Always set the namespace alias using the deduplicated import
          // record. When two `export { ... } from` statements reference
          // the same source, the second import record is marked unused
          // and its items are merged into the first. The symbols may
          // already have a namespace_alias from ImportScanner pointing at
          // the now-unused record, so we must update it.
          symbol.namespaceAlias = astBox_NamespaceAlias(
            new NamespaceAlias(
              deduped.namespaceRef,
              /* alias */ item.originalName,
              /* wasOriginallyPropertyAccess */ false,
              deduped.importRecordIndex,
            ),
          );
          // live binding when this may be replaced
          this.visitRefToExport(p, ref_, item.alias, item.name.loc, !this.isInNodeModules);
          // imports and export statements have their alias +
          // original_name swapped. this is likely a design bug in
          // the parser but since everything uses these
          // assumptions, this hack is simpler than making it
          // proper
          const old = item.alias;
          item.alias = item.originalName;
          item.originalName = old;
        }
        return;
      }
      case AstStmtDataKind.SExportStar: {
        const st = data.value;
        const deduped = this.deduplicatedImport(
          p,
          storeRefAsPtr<Pinned<ExportStar>>(st)!.importRecordIndex,
          storeRefAsPtr<Pinned<ExportStar>>(st)!.namespaceRef,
          [],
          stmt.loc,
          null,
          stmt.loc,
        );
        const alias = storeRefAsPtr<Pinned<ExportStar>>(st)!.alias;
        if (alias !== null) {
          // 'export * as ns from' creates one named property.
          const key = Expr.init(pinned(EString.init(alias.originalName)), stmt.loc, ownIntoDataStore);
          const value = Expr.initIdentifier(deduped.namespaceRef, stmt.loc);
          this.exportProps.push(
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
        } else {
          // 'export * from' creates a spread, hoisted at the top.
          this.exportStarProps.push(
            new Property(
              /* initializer */ null,
              PropertyKind.Spread,
              /* flags */ PROPERTY_NONE,
              /* classStaticBlock */ null,
              /* tsDecorators */ [],
              /* key */ null,
              /* value */ Expr.initIdentifier(deduped.namespaceRef, stmt.loc),
              { kind: MetadataKind.MNone },
            ),
          );
          p.exportStarImportRecords.push(deduped.importRecordIndex);
        }
        return;
      }
      case AstStmtDataKind.SImport: {
        const st = data.value;
        // De-duplicate import statements. It is okay to disregard
        // named/default imports here as we always rewrite them as
        // full qualified property accesses (needed for live-bindings)
        this.deduplicatedImport(
          p,
          storeRefAsPtr<Pinned<Import>>(st)!.importRecordIndex,
          storeRefAsPtr<Pinned<Import>>(st)!.namespaceRef,
          storeRefAsPtr<Pinned<Import>>(st)!.items,
          storeRefAsPtr<Pinned<Import>>(st)!.starNameLoc,
          storeRefAsPtr<Pinned<Import>>(st)!.defaultName,
          stmt.loc,
        );
        return;
      }
      default:
        newStmt = stmt;
    }
    this.stmts.push(newStmt);
  }

  /**
   * Deduplicates imports, returning a previously used Ref and import record
   * index if present.
   */
  deduplicatedImport<TS extends boolean>(
    this: Pinned<ConvertESMExportsForHmr>,
    p: P<TS, false>,
    importRecordIndex: u32,
    namespaceRef: AstRef,
    items2: Lasting<Pinned<ClauseItem>[]>,
    starNameLoc: Loc,
    defaultName: LocRef | null,
    loc: Loc,
  ): DeduplicatedImportResult {
    const pathText = importRecordListItems(p.importRecords)[importRecordIndex].path.text;
    const gop = pinned(this.importsSeen.getOrPut(pathText, ImportRef.default));
    if (gop.foundExisting) {
      const stmtIndex = gop.valuePtr.stmtIndex;
      // Disable this one since an older record is getting used.  It isn't
      // practical to delete this import record entry since an import or
      // require expression can exist.
      const ref = new Ref<ImportRecordList>(p.importRecords);
      const result = importRecordListItemsMut(ref);
      p.importRecords = ref.value;
      result[importRecordIndex].flags = (result[importRecordIndex].flags | FLAGS_IS_UNUSED) >>> 0;
      const data = this.stmts.room[stmtIndex].data;
      if (data.kind !== AstStmtDataKind.SImport) unreachable();
      const stmt = data.value;
      // The surviving record may have been marked is_unused by barrel
      // optimization (when the first export-from statement's exports
      // were all deferred). Since we are merging new items into it,
      // clear is_unused so the import is actually emitted.
      const ref2 = new Ref<ImportRecordList>(p.importRecords);
      const mut = importRecordListItemsMut(ref2);
      p.importRecords = ref2.value;
      const at = storeRefAsPtr<Pinned<Import>>(stmt)!.importRecordIndex;
      mut[at].flags = (mut[at].flags & ~FLAGS_IS_UNUSED) >>> 0;
      const itemsLen = items2.length;
      if (itemsLen > 0) {
        if (storeRefAsPtr<Pinned<Import>>(stmt)!.items.length === 0) {
          storeRefAsPtr<Pinned<Import>>(stmt)!.items = items2;
        } else {
          // Allocate the concatenated slice in the arena.
          const prev = storeRefAsPtr<Pinned<Import>>(stmt)!.items;
          const concat = allocSliceFillWith(prev.length + itemsLen, (given): Pinned<ClauseItem> => ClauseItem.default2());
          const at = prev.length;
          const head = subarray(concat, 0, at);
          const tail = subarray(concat, at);
          copyOver(
            head,
            0,
            prev.map(x => pinned(x.copy())),
          );
          copyOver(
            tail,
            0,
            items2.map(x => pinned(x.copy())),
          );
          storeRefAsPtr<Pinned<Import>>(stmt)!.items = concat;
        }
      }
      if (refIsValid(namespaceRef)) {
        if (!refIsValid(storeRefAsPtr<Pinned<Import>>(stmt)!.namespaceRef)) {
          storeRefAsPtr<Pinned<Import>>(stmt)!.namespaceRef = namespaceRef;
          return new DeduplicatedImportResult(namespaceRef, storeRefAsPtr<Pinned<Import>>(stmt)!.importRecordIndex);
        }
        // Erase this namespace ref, but since it may be used in
        // existing AST trees, a link must be established.
        const at = refInnerIndex(namespaceRef);
        const symbol = p.symbols.room[at];
        symbol.useCountEstimate = 0;
        symbol.link = storeRefAsPtr<Pinned<Import>>(stmt)!.namespaceRef;
        // Note: the concrete `P` always carries `symbolUses`;
        // once a `ParserLike` trait is introduced for
        // AstBuilder, that variant should override this to a no-op.
        forgetPartUse(p, namespaceRef);
      }
      if (locIsEmpty(storeRefAsPtr<Pinned<Import>>(stmt)!.starNameLoc)) {
        const stl = locToNullable(starNameLoc);
        if (stl !== null) storeRefAsPtr<Pinned<Import>>(stmt)!.starNameLoc = stl;
      }
      if (storeRefAsPtr<Pinned<Import>>(stmt)!.defaultName === null) {
        if (defaultName !== null) storeRefAsPtr<Pinned<Import>>(stmt)!.defaultName = defaultName as LocRef | null;
      }
      return new DeduplicatedImportResult(
        storeRefAsPtr<Pinned<Import>>(stmt)!.namespaceRef,
        storeRefAsPtr<Pinned<Import>>(stmt)!.importRecordIndex,
      );
    }
    this.stmts.push(
      Stmt.alloc(
        pinned(
          new Import(namespaceRef, defaultName, items2, starNameLoc, importRecordIndex, /* isSingleLine */ true, /* phaseDefer */ false),
        ),
        loc,
      ),
    );
    const stmtIndex = this.stmts.length - 1;
    gop.valuePtr.become(new ImportRef(stmtIndex));
    return new DeduplicatedImportResult(namespaceRef, importRecordIndex);
  }

  visitBindingToExport<TS extends boolean>(this: Pinned<ConvertESMExportsForHmr>, p: P<TS, false>, binding: Binding): void {
    const data = binding.data;
    switch (data.kind) {
      case BKind.BMissing:
        break;
      case BKind.BIdentifier:
        this.visitRefToExport(p, storeRefAsPtr<Pinned<Identifier>>(data.value)!.ref, null, binding.loc, false);
        break;
      case BKind.BArray: {
        const array = data.value;
        for (const item of storeRefAsPtr<Pinned<BArray>>(array)!.items) this.visitBindingToExport(p, item.binding);
        break;
      }
      case BKind.BObject: {
        const object = data.value;
        for (const property of storeRefAsPtr<Pinned<BObject>>(object)!.properties) this.visitBindingToExport(p, property.value);
        break;
      }
    }
  }

  visitRefToExport<TS extends boolean>(
    this: Pinned<ConvertESMExportsForHmr>,
    p: P<TS, false>,
    ref_: AstRef,
    exportSymbolName: Bytes | null,
    loc: Loc,
    isLiveBindingSource: boolean,
  ): void {
    const symbol = p.symbols.room[refInnerIndex(ref_)];
    const hasBeenAssignedTo = symbol.hasBeenAssignedTo();
    const { kind, originalName } = symbol;
    const id =
      kind === AstSymbolKind.Import
        ? Expr.init<ImportIdentifier>(ref_, loc, importIdentifierIntoDataStore)
        : Expr.initIdentifier(ref_, loc);
    if (isLiveBindingSource || (kind === AstSymbolKind.Import && !this.isInNodeModules) || hasBeenAssignedTo) {
      // TODO (2024-11-24) instead of requiring getters for live-bindings,
      // a callback propagation system should be considered.  mostly
      // because here, these might not even be live bindings, and
      // re-exports are so, so common.
      //
      // update(2025-03-05): HMRModule in ts now contains an exhaustive map
      // of importers. For local live bindings, these can just remember to
      // mutate the field in the exports object. Re-exports can just be
      // encoded into the module format, propagated in `replaceModules`
      const key = Expr.init(pinned(EString.init(exportSymbolName ?? originalName)), loc, ownIntoDataStore);
      // This is technically incorrect in that we've marked this as a
      // top level symbol. but all we care about is preventing name
      // collisions, not necessarily the best minificaiton (dev only)
      const arg = generateTempRef(p, originalName);
      this.lastPart.declaredSymbols.append(new DeclaredSymbol(arg, true));
      this.lastPart.symbolUses.putNoClobber(arg, useUnscoped(1), refHash);
      vecAppend<AstRef>(currentScopeMut(p).generated, arg);
      // 'get abc() { return abc }'
      const bodyStmts = allocSliceCopy([Stmt.alloc(pinned(new Return(id)), loc)]);
      const value = Expr.init(
        pinned(
          new EFunction(
            new Fn(
              /* name */ null,
              /* openParensLoc */ LOC_EMPTY,
              /* args */ [],
              new FnBody(loc, bodyStmts),
              /* argumentsRef */ REF_NONE,
              /* flags */ FUNCTION_NONE,
              /* returnTsMetadata */ { kind: MetadataKind.MNone },
            ),
          ),
        ),
        loc,
        ownIntoDataStore,
      );
      this.exportProps.push(
        new Property(
          /* initializer */ null,
          PropertyKind.Get,
          /* flags */ PROPERTY_NONE,
          /* classStaticBlock */ null,
          /* tsDecorators */ [],
          key,
          value,
          { kind: MetadataKind.MNone },
        ),
      );
    } else {
      // no setter is added since live bindings are read-only
      // 'abc,'
      const key = Expr.init(pinned(EString.init(exportSymbolName ?? originalName)), loc, ownIntoDataStore);
      this.exportProps.push(
        new Property(
          /* initializer */ null,
          PropertyKind.Normal,
          /* flags */ PROPERTY_NONE,
          /* classStaticBlock */ null,
          /* tsDecorators */ [],
          key,
          /* value */ id,
          { kind: MetadataKind.MNone },
        ),
      );
    }
  }

  finalize<TS extends boolean>(this: Pinned<ConvertESMExportsForHmr>, p: P<TS, false>, headParts: Lasting<Pinned<Part>[]>): void {
    if (this.exportStarProps.length !== 0 || this.exportProps.length !== 0) {
      const starProps = pinned(this.exportStarProps.taken());
      const props = pinned(this.exportProps.taken());
      const all = starProps.all();
      const propsAll = props.all();
      const vec2 = pinned(new Vec<Pinned<Property>>());
      for (const item of all) vec2.push(item.copy());
      for (const item of propsAll) vec2.push(item.copy());
      const obj = Expr.init(
        new EObject(
          /* properties */ vec2.moved(),
          /* commaAfterSpread */ LOC_EMPTY,
          /* isSingleLine */ false,
          /* isParenthesized */ false,
          /* wasOriginallyMacro */ false,
          /* closeBraceLoc */ LOC_EMPTY,
        ),
        LOC_EMPTY,
        ownIntoDataStore,
      );
      // `hmr.exports = ...`
      const value = Expr.assign(
        Expr.init(
          pinned(
            new Dot(
              /* target */ Expr.initIdentifier(p.hmrApiRef, LOC_EMPTY),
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
        ),
        obj,
      );
      this.stmts.push(Stmt.alloc(pinned(new SExpr(value, false)), LOC_EMPTY));
      // mark a dependency on module_ref so it is renamed
      this.lastPart.symbolUses.put(p.moduleRef, useUnscoped(1), autoContextHash_AstRef, autoContextEql_AstRef);
      this.lastPart.declaredSymbols.append(new DeclaredSymbol(p.moduleRef, true));
    }
    if (p.options.features.reactFastRefresh && p.reactRefresh.registerUsed) {
      const target = Expr.init(
        pinned(
          new Dot(
            /* target */ Expr.initIdentifier(p.hmrApiRef, LOC_EMPTY),
            /* name */ letters("reactRefreshAccept"),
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
      const args = pinned(astAllocVec<Expr>());
      const value = Expr.init(
        pinned(
          new Call(
            target,
            args.moved(),
            /* optionalChain */ null,
            CallKind.AsPrinted,
            /* closeParenLoc */ LOC_EMPTY,
            /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
            /* wasJsxElement */ false,
          ),
        ),
        LOC_EMPTY,
        ownIntoDataStore,
      );
      this.stmts.push(Stmt.alloc(pinned(new SExpr(value, false)), LOC_EMPTY));
    }
    // Merge all part metadata into the first part.
    const lastIdx = headParts.length;
    for (const part of headParts) {
      const old = pinned(part.declaredSymbols.moved());
      part.declaredSymbols.become(DeclaredSymbolList.default());
      this.lastPart.declaredSymbols.appendList(old);
      vecAppendSlice(this.lastPart.importRecordIndices, vecSlice<Vec<Index>, u32>(part.importRecordIndices));
      const end = part.symbolUses.count();
      for (let i = 0; i < end; i++) {
        const k = part.symbolUses.getKeys()[i];
        const v = part.symbolUses.getValues<u32, Vec<Use>, u32>()[i];
        const gop = pinned(this.lastPart.symbolUses.getOrPutUse(k));
        if (!gop.foundExisting) {
          aim<u32>(gop.valuePtr, v);
        } else {
          const to = gop.valuePtr;
          const ref = new Ref<u32>(aimed(to));
          useMerge(ref, v);
          aim<u32>(to, ref.value);
        }
      }
      part.stmts = [];
      // Note: `declaredSymbols` already cleared via `mem::take` above.
      part.tag = PartTag.DeadDueToInlining;
      vecClearRetainingCapacity(part.dependencies);
      part.dependencies.push(new Dependency(p.source.index, lastIdx));
    }
    vecAppendSlice(this.lastPart.importRecordIndices, p.importRecordsForCurrentPart.all());
    this.lastPart.declaredSymbols.appendList(p.declaredSymbols);
    // Note: `Stmt` is `Copy`;
    // copy into the parser arena so the `StoreSlice<Stmt>` outlives this struct.
    const stmts = pinned(this.stmts.taken());
    this.lastPart.stmts = allocSliceCopy(stmts.all());
    this.lastPart.tag = PartTag.None;
  }
}

class ImportRef implements Value {
  constructor(
    /** Index into ConvertESMExportsForHmr.stmts */
    public stmtIndex: u32,
  ) {}

  become(this: Pinned<ImportRef>, other: ImportRef): void {
    this.stmtIndex = other.stmtIndex;
  }

  static default(): Pinned<ImportRef> {
    return ImportRef.default2();
  }

  static default2(): ImportRef {
    return new ImportRef(0);
  }
}

class DeduplicatedImportResult implements Value {
  constructor(
    readonly namespaceRef: AstRef,
    readonly importRecordIndex: u32,
  ) {}
}
