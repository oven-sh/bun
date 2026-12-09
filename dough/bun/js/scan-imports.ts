import { fixedOf } from "dough";
import { NOTHING, bytesOf, isSame } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { madeFixed, shortened } from "../rust/rows.ts";
import { attemptFailure } from "./base/failure.ts";
import { NO_REF, innerIndex, isSameRef, isSymbolRef, isValidRef, keyOfRef, refOrNull } from "./base/ref.ts";
import type { SymbolRef } from "./base/ref.ts";
import { orderOf } from "./base/text.ts";
import { Stmt, StmtTag } from "./ast-stmt.ts";
import { SymbolKind, followSymbols } from "./ast-symbol.ts";
import { lowerImportToDynamic } from "./lower-hoist-test-mocks.ts";
import { SExportDefault, SExpr, SImport, localOriginIsTsImportEquals } from "./ast-s.ts";
import { BindingTag } from "./ast-binding.ts";
import { NamespaceAlias } from "./ast-g.ts";
import { FnFlag, ImportKind, SourceRange, locToNullable } from "./ast.ts";
import type { Loc } from "./ast.ts";
import { Expr, ExprTag } from "./ast-expr.ts";
import { replaceableExportMapCount } from "./ast-runtime.ts";
import { P } from "./parser-p.ts";
import { recordExport, recordExportedBinding } from "./parser-p-4.ts";
import { ignoreUsage } from "./parser-p-9.ts";
import { callRuntime } from "./parser-p-10.ts";
import { moduleExports } from "./parser-p-11.ts";
import { DeclaredSymbol, ImportItemStatus, NamedImport, StmtOrExprKind, stmtOrExprDefault, stmtOrExprToExpr } from "./ast-nodes.ts";
import { Scope } from "./ast-scope.ts";
import {
  IMPORT_RECORD_FLAGS_CONTAINS_DEFAULT_ALIAS,
  IMPORT_RECORD_FLAGS_CONTAINS_ES_MODULE_ALIAS,
  IMPORT_RECORD_FLAGS_CONTAINS_IMPORT_STAR,
  IMPORT_RECORD_FLAGS_IS_INTERNAL,
  IMPORT_RECORD_FLAGS_IS_UNUSED,
  IMPORT_RECORD_FLAGS_WAS_ORIGINALLY_REQUIRE,
  NO_STMTS,
} from "./tables.ts";

const BYTES_MACRO = bytesOf("macro");
const BYTES_DEFAULT = bytesOf("default");
const BYTES___ESMODULE = bytesOf("__esModule");
const BYTES___EXPORTDEFAULT = bytesOf("__exportDefault");

export class ImportScanner implements Value {
  constructor(public stmts: Fixed<Stmt>) {}

  static initial(): ImportScanner {
    return new ImportScanner(NO_STMTS);
  }

  static scan(p: P, stmts: Fixed<Stmt>, willTransformToCommonJs: boolean): ImportScanner {
    const scanner = ImportScanner.initial();
    let stmtsEnd: usize = 0;
    const isTypescriptEnabled = p.typescript;
    for (let i = 0; i < stmts.length; i++) {
      let stmt: Stmt = stmts[i];
      const data = stmt.data;
      switch (data.kind) {
        case StmtTag.SImport: {
          let importPtr: SImport = data.value;
          const st = importPtr;
          const importRecordIndex = st.importRecordIndex;
          const record = p.importRecords[importRecordIndex];
          if (isSame(record.path.namespace, BYTES_MACRO)) {
            record.flags |= IMPORT_RECORD_FLAGS_IS_UNUSED;
            record.path = record.path.withIsDisabled(true);
            continue;
          }
          let didRemoveStarLoc: boolean = false;
          const keepUnusedImports = !p.options.features.trimUnusedImports;
          const onlyDeletedExportsUses = keepUnusedImports && replaceableExportMapCount(p.options.features.replaceExports) > 0;
          if (!keepUnusedImports || onlyDeletedExportsUses) {
            let foundImports: boolean = false;
            let isUnusedInTypescript: boolean = true;
            const defaultName = st.defaultName;
            if (defaultName !== null) {
              foundImports = true;
              if (isTypescriptEnabled && p.tsUseCounts[innerIndex(defaultName.ref)] !== 0) isUnusedInTypescript = false;
              const index = innerIndex(defaultName.ref);
              if (p.symbols[index].useCountEstimate === 0 && (!onlyDeletedExportsUses || p.usedByDeletedExports.includes(index)))
                st.defaultName = null;
            }
            if (st.starNameLoc !== -1) {
              foundImports = true;
              if (isTypescriptEnabled && p.tsUseCounts[innerIndex(st.namespaceRef)] !== 0) isUnusedInTypescript = false;
              const index = innerIndex(st.namespaceRef);
              if (
                p.symbols[index].useCountEstimate === 0 &&
                (!onlyDeletedExportsUses || p.usedByDeletedExports.includes(index)) &&
                !st.phaseDefer
              ) {
                let hasAny: boolean = false;
                const entry = p.importItemsForNamespace.get(keyOfRef(st.namespaceRef));
                if (entry !== null) if (entry.size > 0) hasAny = true;
                if (!hasAny) {
                  st.starNameLoc = -1;
                  didRemoveStarLoc = true;
                }
              }
            }
            const items = st.items;
            if (items.length !== 0) {
              foundImports = true;
              let itemsEnd: usize = 0;
              const len = items.length;
              for (let idx = 0; idx < len; idx++) {
                const ref = items[idx].name.ref;
                if (isTypescriptEnabled && p.tsUseCounts[innerIndex(ref)] !== 0) isUnusedInTypescript = false;
                const index = innerIndex(ref);
                if (p.symbols[index].useCountEstimate !== 0 || (onlyDeletedExportsUses && !p.usedByDeletedExports.includes(index))) {
                  if (itemsEnd < idx) items[itemsEnd] = items[idx];
                  itemsEnd++;
                }
              }
              st.items = shortened(st.items, itemsEnd);
            }
            const unusedAfterDeletedExports =
              replaceableExportMapCount(p.options.features.replaceExports) > 0 &&
              foundImports &&
              st.starNameLoc === -1 &&
              st.items.length === 0 &&
              st.defaultName === null;
            if (
              unusedAfterDeletedExports ||
              (!keepUnusedImports && isTypescriptEnabled && foundImports && isUnusedInTypescript && !p.options.preserveUnusedImportsTs) ||
              (!isTypescriptEnabled &&
                p.options.features.trimUnusedImports &&
                foundImports &&
                st.starNameLoc === -1 &&
                st.items.length === 0 &&
                st.defaultName === null)
            ) {
              if (
                (record.flags & IMPORT_RECORD_FLAGS_IS_INTERNAL) === 0 &&
                (record.flags & IMPORT_RECORD_FLAGS_WAS_ORIGINALLY_REQUIRE) === 0
              ) {
                record.flags |= IMPORT_RECORD_FLAGS_IS_UNUSED;
                continue;
              }
            }
          }
          const namespaceRef = st.namespaceRef;
          const convertStarToClause = !p.options.bundle && !st.phaseDefer && p.symbols[innerIndex(namespaceRef)].useCountEstimate === 0;
          if (convertStarToClause && !keepUnusedImports) st.starNameLoc = -1;
          if (isTypescriptEnabled) {
            const it = st.defaultName;
            const defaultBinding: [SymbolRef, Loc] | null = it !== null ? [it.ref, it.loc] : null;
            const it2 = locToNullable(st.starNameLoc);
            const starBinding: [SymbolRef, Loc] | null = it2 !== null ? [st.namespaceRef, it2] : null;
            if (defaultBinding !== null) {
              do {
                const [nameRef, importLoc] = defaultBinding;
                // Only report source-level re-declarations: `ReplaceWithNew`
                // links the import to the symbol that took over the scope
                // member, while generated symbols (e.g. JSX runtime imports)
                // link the other way.
                const symbol = p.symbols[innerIndex(nameRef)];
                if (!symbol.hasLink()) continue;
                // Follow the chain of replacements to the live symbol.
                const link = followSymbols(p.symbols, nameRef);
                const name = symbol.originalName;
                const member = p.moduleScope.getMemberWithHash(name, Scope.getMemberHash(name));
                if (member !== null) if (isSameRef(member.ref, link)) p.log.alreadyDeclared(p.source, name, member.loc, importLoc);
              } while (false);
            }
            if (starBinding !== null) {
              do {
                const [nameRef, importLoc] = starBinding;
                const symbol = p.symbols[innerIndex(nameRef)];
                if (!symbol.hasLink()) continue;
                const link = followSymbols(p.symbols, nameRef);
                const name = symbol.originalName;
                const member = p.moduleScope.getMemberWithHash(name, Scope.getMemberHash(name));
                if (member !== null) if (isSameRef(member.ref, link)) p.log.alreadyDeclared(p.source, name, member.loc, importLoc);
              } while (false);
            }
            for (const x of st.items) {
              const { ref: nameRef, loc: importLoc } = x.name;
              const symbol = p.symbols[innerIndex(nameRef)];
              if (!symbol.hasLink()) continue;
              const link = followSymbols(p.symbols, nameRef);
              const name = symbol.originalName;
              const member = p.moduleScope.getMemberWithHash(name, Scope.getMemberHash(name));
              if (member !== null) if (isSameRef(member.ref, link)) p.log.alreadyDeclared(p.source, name, member.loc, importLoc);
            }
          }
          if (record.kind === ImportKind.Dynamic) {
            stmts[stmtsEnd] = lowerImportToDynamic(p, st, stmt.loc);
            stmtsEnd++;
            continue;
          }
          if (st.defaultName !== null) record.flags |= IMPORT_RECORD_FLAGS_CONTAINS_DEFAULT_ALIAS;
          // borrow (not clone) — disjoint-field borrow vs. the
          // `p.symbols` / `p.named_imports` / `p.declared_symbols` writes
          // below. `None` stands in for `ImportItemForNamespaceMap.init()`.
          const existingItems = p.importItemsForNamespace.get(keyOfRef(namespaceRef));
          const existingCount = existingItems !== null ? existingItems.size : 0;
          const stItems = st.items;
          if (p.options.bundle) {
            if (st.starNameLoc !== -1 && existingCount > 0) {
              const existing = existingItems!;
              // Map keys are Box<[u8]> that drop with the parser; copy into the
              // AST arena so the `StoreStr` stored on NamedImport / NamespaceAlias
              // stays valid through linking and printing.
              const sorted: Bytes[] = [];
              for (const alias of existing.keys) sorted.push(alias);
              sorted.sort((a, b) => orderOf(b, a));
              // Create named imports for these property accesses. This will
              // cause missing imports to generate useful warnings.
              //
              // It will also improve bundling efficiency for internal imports
              // by still converting property accesses off the namespace into
              // bare identifiers even if the namespace is still needed.
              for (const alias of sorted) {
                const item = existing.get(alias)!;
                p.namedImports.set(
                  keyOfRef(item.ref),
                  new NamedImport([], alias, item.loc, namespaceRef, st.importRecordIndex, false, false),
                );
                const name = item;
                const nameRef = name.ref;
                // Make sure the printer prints this as a property access
                const symbol = p.symbols[innerIndex(nameRef)];
                const originalName = symbol.originalName;
                symbol.namespaceAlias = new NamespaceAlias(
                  namespaceRef,
                  alias,
                  st.starNameLoc !== -1 && existing.has(originalName),
                  st.importRecordIndex,
                );
                // Also record these automatically-generated top-level namespace alias symbols
                p.declaredSymbols.append(new DeclaredSymbol(nameRef, true));
              }
            }
            const loc = locToNullable(st.starNameLoc);
            if (loc !== null) {
              record.flags |= IMPORT_RECORD_FLAGS_CONTAINS_IMPORT_STAR;
              p.namedImports.set(
                keyOfRef(namespaceRef),
                new NamedImport([], rawStr(NOTHING), loc, NO_REF, st.importRecordIndex, true, false),
              );
            }
            const default_ = st.defaultName;
            if (default_ !== null) {
              record.flags |= IMPORT_RECORD_FLAGS_CONTAINS_DEFAULT_ALIAS;
              p.namedImports.set(
                keyOfRef(default_.ref),
                new NamedImport([], rawStr(BYTES_DEFAULT), default_.loc, namespaceRef, st.importRecordIndex, false, false),
              );
            }
            for (const item of stItems) {
              const name = item.name;
              const nameRef = name.ref;
              p.namedImports.set(
                keyOfRef(nameRef),
                new NamedImport([], item.alias, name.loc, namespaceRef, st.importRecordIndex, false, false),
              );
            }
          } else {
            // ESM requires live bindings
            // CommonJS does not require live bindings
            // We load ESM in browsers & in Bun.js
            // We have to simulate live bindings for cases where the code is bundled
            // We do not know at this stage whether or not the import statement is bundled
            // This keeps track of the `namespace_alias` incase, at printing time, we determine that we should print it with the namespace
            for (const item of stItems) {
              if (isSame(item.alias, BYTES_DEFAULT)) record.flags |= IMPORT_RECORD_FLAGS_CONTAINS_DEFAULT_ALIAS;
              const name = item.name;
              const nameRef = name.ref;
              const result = p.namedImports.set(
                keyOfRef(nameRef),
                new NamedImport([], item.alias, name.loc, namespaceRef, st.importRecordIndex, false, false),
              );
              // Make sure the printer prints this as a property access
              const symbol = p.symbols[innerIndex(nameRef)];
              if ((record.flags & IMPORT_RECORD_FLAGS_CONTAINS_IMPORT_STAR) !== 0 || st.starNameLoc !== -1) {
                const originalName = symbol.originalName;
                symbol.namespaceAlias = new NamespaceAlias(
                  namespaceRef,
                  item.alias,
                  st.starNameLoc !== -1 && existingItems !== null && existingItems.has(originalName),
                  st.importRecordIndex,
                );
              }
            }
            if ((record.flags & IMPORT_RECORD_FLAGS_WAS_ORIGINALLY_REQUIRE) !== 0) {
              const symbol = p.symbols[innerIndex(namespaceRef)];
              symbol.namespaceAlias = new NamespaceAlias(namespaceRef, NOTHING, false, st.importRecordIndex);
            }
          }
          p.importRecordsForCurrentPart.push(st.importRecordIndex);
          if (st.starNameLoc !== -1) record.flags |= IMPORT_RECORD_FLAGS_CONTAINS_IMPORT_STAR;
          if (st.defaultName !== null) record.flags |= IMPORT_RECORD_FLAGS_CONTAINS_DEFAULT_ALIAS;
          for (const item of stItems) {
            const alias = item.alias;
            if (isSame(alias, BYTES_DEFAULT)) record.flags |= IMPORT_RECORD_FLAGS_CONTAINS_DEFAULT_ALIAS;
            if (isSame(alias, BYTES___ESMODULE)) record.flags |= IMPORT_RECORD_FLAGS_CONTAINS_ES_MODULE_ALIAS;
          }
          break;
        }
        case StmtTag.SFunction: {
          const st = data.value;
          if ((st.func.flags & (1 << FnFlag.IsExport)) !== 0) {
            const name = st.func.name;
            if (name !== null) {
              const originalName = p.symbols[innerIndex(name.ref)].originalName;
              recordExport(p, name.loc, originalName, name.ref);
            } else {
              p.log.error(p.source, new SourceRange(st.func.openParensLoc, 2), "Exported functions must have a name");
            }
          }
          break;
        }
        case StmtTag.SClass: {
          const st = data.value;
          if (st.isExport) {
            const name = st.class_.className;
            if (name !== null) {
              const originalName = p.symbols[innerIndex(name.ref)].originalName;
              recordExport(p, name.loc, originalName, name.ref);
            } else {
              p.log.error(p.source, new SourceRange(st.class_.bodyLoc, 0), "Exported classes must have a name");
            }
          }
          break;
        }
        case StmtTag.SLocal: {
          const st = data.value;
          if (st.isExport) for (const decl of st.decls) recordExportedBinding(p, decl.binding);
          // Remove unused import-equals statements, since those likely
          // correspond to types instead of values
          if (localOriginIsTsImportEquals(st.origin) && !st.isExport && st.decls.length > 0) {
            const decl = st.decls[0];
            // Skip to the underlying reference
            let value: Expr | null = decl.value;
            if (decl.value !== null) {
              for (;;) {
                const data2 = value!.data;
                if (data2.kind !== ExprTag.EDot) break;
                const dot = data2.value;
                value = dot.target;
              }
            }
            // Is this an identifier reference and not a require() call?
            if (value !== null) {
              const val = value;
              const data2 = val.data;
              if (data2.kind === ExprTag.EIdentifier) {
                const id = data2.value;
                const data3 = decl.binding.data;
                if (data3.kind === BindingTag.BIdentifier) {
                  const bId = data3.value;
                  const bIdRef = bId.ref;
                  if (p.symbols[innerIndex(bIdRef)].useCountEstimate === 0) {
                    ignoreUsage(p, id);
                    continue;
                  }
                }
              }
            }
          }
          break;
        }
        case StmtTag.SExportDefault: {
          let st: SExportDefault = data.value;
          // Capture default_name now and record the export after the body below.
          const deferredDefaultName = st.defaultName;
          let aliasOfImport: SymbolRef;
          const value = st.value;
          if (value.kind === StmtOrExprKind.Expr && p.options.bundle) {
            const expr = value.value;
            const data2 = expr.data;
            const ref = data2.kind === ExprTag.EIdentifier ? data2.value : data2.kind === ExprTag.EImportIdentifier ? data2.value : NO_REF;
            if (
              isSymbolRef(ref) &&
              p.symbols[innerIndex(ref)].kind === SymbolKind.Import &&
              p.symbols[innerIndex(ref)].importItemStatus !== ImportItemStatus.Generated
            ) {
              aliasOfImport = ref;
            } else {
              aliasOfImport = NO_REF;
            }
          } else {
            aliasOfImport = NO_REF;
          }
          if (willTransformToCommonJs) {
            const old = st.value;
            st.value = stmtOrExprDefault();
            const expr2 = stmtOrExprToExpr(old);
            // Arena allocation that persists in the AST.
            const exportDefaultArgs = madeFixed(2, () => Expr.initial());
            exportDefaultArgs[0] = moduleExports(p, expr2.loc);
            exportDefaultArgs[1] = expr2;
            const args = exportDefaultArgs;
            const value2 = callRuntime(p, expr2.loc, BYTES___EXPORTDEFAULT, args);
            stmt = new Stmt(expr2.loc, { kind: StmtTag.SExpr, value: new SExpr(value2, false) });
          }
          // This is defer'd so that we still record export default for identifiers
          const ref = refOrNull(deferredDefaultName.ref);
          if (ref !== null) {
            attemptFailure(() => recordExport(p, deferredDefaultName.loc, BYTES_DEFAULT, ref));
            if (isValidRef(aliasOfImport)) p.exportDefaultAliasOfImport = aliasOfImport;
          }
          break;
        }
        case StmtTag.SExportClause: {
          const st = data.value;
          for (const item of st.items) {
            const alias = item.alias;
            recordExport(p, item.aliasLoc, alias, item.name.ref);
          }
          break;
        }
        case StmtTag.SExportStar: {
          const st = data.value;
          p.importRecordsForCurrentPart.push(st.importRecordIndex);
          const alias = st.alias;
          if (alias !== null) {
            // "export * as ns from 'path'"
            const result = p.namedImports.set(
              keyOfRef(st.namespaceRef),
              new NamedImport([], null, alias.loc, NO_REF, st.importRecordIndex, true, true),
            );
            const original = alias.originalName;
            recordExport(p, alias.loc, original, st.namespaceRef);
            p.importRecords[st.importRecordIndex].flags |= IMPORT_RECORD_FLAGS_CONTAINS_IMPORT_STAR;
          } else {
            // "export * from 'path'"
            // (HMR lowering may merge the statement: `convert_stmt` lists the record it keeps)
            p.exportStarImportRecords.push(st.importRecordIndex);
          }
          break;
        }
        case StmtTag.SExportFrom: {
          const st = data.value;
          p.importRecordsForCurrentPart.push(st.importRecordIndex);
          const items = st.items;
          for (const item of items) {
            const ref = item.name.ref;
            // Note that the imported alias is not item.Alias, which is the
            // exported alias. This is somewhat confusing because each
            // SExportFrom statement is basically SImport + SExportClause in one.
            const result = p.namedImports.set(
              keyOfRef(ref),
              new NamedImport([], item.originalName, item.name.loc, st.namespaceRef, st.importRecordIndex, false, true),
            );
            const alias = item.alias;
            recordExport(p, item.name.loc, alias, ref);
            const record = p.importRecords[st.importRecordIndex];
            const original = item.originalName;
            if (isSame(original, BYTES_DEFAULT)) {
              record.flags |= IMPORT_RECORD_FLAGS_CONTAINS_DEFAULT_ALIAS;
            } else if (isSame(original, BYTES___ESMODULE)) {
              record.flags |= IMPORT_RECORD_FLAGS_CONTAINS_ES_MODULE_ALIAS;
            }
          }
          break;
        }
      }
      stmts[stmtsEnd] = stmt;
      stmtsEnd++;
    }
    scanner.stmts = stmtsEnd === stmts.length ? stmts : fixedOf(stmts, 0, stmtsEnd);
    return scanner;
  }
}

function rawStr(s: Bytes): Bytes {
  "use inline";
  return s;
}
