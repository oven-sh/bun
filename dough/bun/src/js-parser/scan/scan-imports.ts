"use on demand";
import { type Bytes, NOTHING, isSame } from "../../../rust/bytes.ts";
import { Ref, failureOf, unreachable } from "../../../rust/core.ts";
import { Vec, pinned, roomy } from "../../../rust/vec.ts";
import { bitOf, letters, subarray, u64 } from "dough";
import { BKind, type Identifier } from "../../ast/b.ts";
import type { Dot } from "../../ast/e.ts";
import { DataKind as AstExprDataKind, Expr } from "../../ast/expr.ts";
import { type Decl, NamespaceAlias } from "../../ast/g.ts";
import {
  FLAGS_CONTAINS_DEFAULT_ALIAS,
  FLAGS_CONTAINS_ES_MODULE_ALIAS,
  FLAGS_CONTAINS_IMPORT_STAR,
  FLAGS_IS_INTERNAL,
  FLAGS_IS_UNUSED,
  FLAGS_WAS_ORIGINALLY_REQUIRE,
  type ImportRecord,
} from "../../ast/import-record.ts";
import {
  type AstRef,
  FlagsFunction,
  ImportKind,
  LOC_EMPTY,
  type Loc,
  REF_NONE,
  Range,
  locIsEmpty,
  locToNullable,
  refEql,
  refInnerIndex,
  refIsSymbol,
  refIsValid,
  refToNullable,
} from "../../ast/index.ts";
import {
  DeclaredSymbol,
  ImportItemStatus,
  type LocRef,
  NamedImport,
  StmtOrExprKind,
  stmtOrExprDefault,
  stmtOrExprToExpr,
  storeRefAsPtr,
} from "../../ast/nodes.ts";
import {
  type Class,
  type ExportClause,
  type ExportDefault,
  type ExportFrom,
  type ExportStar,
  type Import,
  type Local,
  SExpr,
  type SFunction,
  localOriginIsTsImportEquals,
} from "../../ast/s.ts";
import { Scope } from "../../ast/scope.ts";
import { DataKind as AstStmtDataKind, type Stmt } from "../../ast/stmt.ts";
import { Kind, followSymbols } from "../../ast/symbol.ts";
import { astAllocVec, astBox_NamespaceAlias } from "../../bun-alloc/index.ts";
import { eqlComptime, sortDesc } from "../../bun-core/string/immutable.ts";
import { autoContextEql_AstRef, autoContextHash_AstRef } from "../../collections/array-hash-map.ts";
import { vecFromArenaSlice, vecLenU32, vecSlice } from "../../collections/vec-ext.ts";
import { autoHashContextCtxEql_AstRef, autoHashContextCtxHash_AstRef } from "../../collections/zig-hash-map.ts";
import { ThrownJsParserErrorError } from "../error.ts";
import { NAMESPACE } from "../index.ts";
import { lowerImportToDynamic } from "../lower/hoist-test-mocks.ts";
import type { ConvertESMExportsForHmr } from "../lower/lower-esm-exports-hmr.ts";
import {
  type ImportRecordList,
  callRuntime,
  ignoreUsage,
  importRecordListItemsMut,
  moduleExports,
  moduleScope,
  pLog,
  pS,
  recordExport,
  recordExportedBinding,
} from "../p.ts";
import type { P } from "../parse/index.ts";
import { allocSliceCopy2, allocSliceFillDefault } from "../../model/alloc/mimalloc-arena.ts";
import { truncate } from "../../model/ast/nodes.ts";

export class ImportScanner implements Value {
  constructor(public stmts: Lasting<Stmt[]>) {}

  moved(): ImportScanner {
    return new ImportScanner(this.stmts);
  }

  static default(): ImportScanner {
    return new ImportScanner([]);
  }

  static scan<TYPESCRIPT extends boolean, HOT_MODULE_RELOADING_TRANSFORMATIONS extends Exact<boolean>>(
    p: P<TYPESCRIPT, false>,
    stmts: Lasting<Stmt[]>,
    willTransformToCommonJs: boolean,
    hotModuleReloadingContext: Pinned<ConvertESMExportsForHmr> | null,
    hotModuleReloadingTransformations: HOT_MODULE_RELOADING_TRANSFORMATIONS,
  ): ImportScanner {
    const scanner = pinned(ImportScanner.default());
    let stmtsEnd: usize = 0;
    // `arena` (p.arena) dropped — see §Allocators (AST crate).
    // Arena allocs below go through `p.arena` (a &Bump) where they persist.
    const isTypescriptEnabled = p.typescript;
    const end = stmts.length;
    for (let i = 0; i < end; i++) {
      // Index directly to allow in-place mutation + reassignment.
      // copy
      let stmt = stmts[i];
      const data = stmt.data;
      switch (data.kind) {
        case AstStmtDataKind.SImport: {
          const importPtr = data.value;
          const st = storeRefAsPtr<Pinned<Import>>(importPtr)!;
          const importRecordIndex = st.importRecordIndex;
          // We can't keep a long-lived `&mut ImportRecord` for the whole arm
          // alongside other `p.*` borrows. We take a raw pointer once and unsafe-deref
          // at each use site (no operation below grows `p.importRecords`, so
          // the pointer stays valid for this iteration).
          const ref = new Ref<ImportRecordList>(p.importRecords);
          const result = importRecordListItemsMut(ref);
          p.importRecords = ref.value;
          const record: Pinned<ImportRecord> | null = result[importRecordIndex];
          if (isSame(record.path.namespace, NAMESPACE)) {
            // `Path.isMacro()` inlined (no Rust method yet).
            record.flags = (record.flags | FLAGS_IS_UNUSED) >>> 0;
            record.path.isDisabled = true;
            continue;
          }
          // The official TypeScript compiler always removes unused imported
          // symbols. However, we deliberately deviate from the official
          // TypeScript compiler's behavior doing this in a specific scenario:
          // we are not bundling, symbol renaming is off, and the tsconfig.json
          // "importsNotUsedAsValues" setting is present and is not set to
          // "remove".
          //
          // This exists to support the use case of compiling partial modules for
          // compile-to-JavaScript languages such as Svelte. These languages try
          // to reference imports in ways that are impossible for esbuild to know
          // about when esbuild is only given a partial module to compile. Here
          // is an example of some Svelte code that might use esbuild to convert
          // TypeScript to JavaScript:
          //
          //   <script lang="ts">
          //     import Counter from './Counter.svelte';
          //     export let name: string = 'world';
          //   </script>
          //   <main>
          //     <h1>Hello {name}!</h1>
          //     <Counter />
          //   </main>
          //
          // Tools that use esbuild to compile TypeScript code inside a Svelte
          // file like this only give esbuild the contents of the <script> tag.
          // These tools work around this missing import problem when using the
          // official TypeScript compiler by hacking the TypeScript AST to
          // remove the "unused import" flags. This isn't possible in esbuild
          // because esbuild deliberately does not expose an AST manipulation
          // API for performance reasons.
          //
          // We deviate from the TypeScript compiler's behavior in this specific
          // case because doing so is useful for these compile-to-JavaScript
          // languages and is benign in other cases. The rationale is as follows:
          //
          //   * If "importsNotUsedAsValues" is absent or set to "remove", then
          //     we don't know if these imports are values or types. It's not
          //     safe to keep them because if they are types, the missing imports
          //     will cause run-time failures because there will be no matching
          //     exports. It's only safe keep imports if "importsNotUsedAsValues"
          //     is set to "preserve" or "error" because then we can assume that
          //     none of the imports are types (since the TypeScript compiler
          //     would generate an error in that case).
          //
          //   * If we're bundling, then we know we aren't being used to compile
          //     a partial module. The parser is seeing the entire code for the
          //     module so it's safe to remove unused imports. And also we don't
          //     want the linker to generate errors about missing imports if the
          //     imported file is also in the bundle.
          //
          //   * If identifier minification is enabled, then using esbuild as a
          //     partial-module transform library wouldn't work anyway because
          //     the names wouldn't match. And that means we're minifying so the
          //     user is expecting the output to be as small as possible. So we
          //     should omit unused imports.
          //
          let didRemoveStarLoc: boolean = false;
          const keepUnusedImports = !p.options.features.trimUnusedImports;
          // Without trimming (JavaScript), exports deleted on request
          // (`replaceExports`) still take the imports that only they used: a binding
          // goes when its only uses were in them. An import that nothing used stays, for
          // its side effects.
          const onlyDeletedExportsUses = keepUnusedImports && p.options.features.replaceExports.count() > 0;
          // TypeScript always trims unused imports. This is important for
          // correctness since some imports might be fake (only in the type
          // system and used for type-only imports).
          if (!keepUnusedImports || onlyDeletedExportsUses) {
            let foundImports: boolean = false;
            let isUnusedInTypescript: boolean = true;
            const defaultName = st.defaultName;
            if (defaultName !== null) {
              foundImports = true;
              // TypeScript has a separate definition of unused
              if (isTypescriptEnabled && p.tsUseCounts.room[refInnerIndex(defaultName.ref_)] !== 0) isUnusedInTypescript = false;
              // Remove the symbol if it's never used outside a dead code region
              const index = refInnerIndex(defaultName.ref_);
              if (p.symbols.room[index].useCountEstimate === 0 && (!onlyDeletedExportsUses || p.usedByDeletedExports.all().includes(index)))
                st.defaultName = null as LocRef | null;
            }
            // Remove the star import if it's unused
            if (!locIsEmpty(st.starNameLoc)) {
              foundImports = true;
              // TypeScript has a separate definition of unused
              if (isTypescriptEnabled && p.tsUseCounts.room[refInnerIndex(st.namespaceRef)] !== 0) isUnusedInTypescript = false;
              // Remove the symbol if it's never used outside a dead code region.
              //
              // Never strip the namespace binding from an `import defer`
              // statement: the grammar requires `* as ns`, so dropping
              // it would force the printer to emit a bare side-effect
              // import — eagerly evaluating a module the user asked to
              // defer. Keeping the binding preserves the intended
              // semantics (the module is linked but never evaluated,
              // since nothing touches `ns` at runtime).
              const index = refInnerIndex(st.namespaceRef);
              if (
                p.symbols.room[index].useCountEstimate === 0 &&
                (!onlyDeletedExportsUses || p.usedByDeletedExports.all().includes(index)) &&
                !st.phaseDefer
              ) {
                // Make sure we don't remove this if it was used for a property
                // access while bundling
                let hasAny: boolean = false;
                const entry = p.importItemsForNamespace.get(st.namespaceRef, autoHashContextCtxHash_AstRef, autoHashContextCtxEql_AstRef);
                if (entry !== null) {
                  if (entry.inner.count() > 0) hasAny = true;
                }
                if (!hasAny) {
                  st.starNameLoc = LOC_EMPTY;
                  didRemoveStarLoc = true;
                }
              }
            }
            // Remove items if they are unused
            const items = st.items;
            if (items.length !== 0) {
              foundImports = true;
              let itemsEnd: usize = 0;
              const len = items.length;
              for (let idx = 0; idx < len; idx++) {
                const ref_ = items[idx].name.ref_;
                // TypeScript has a separate definition of unused
                if (isTypescriptEnabled && p.tsUseCounts.room[refInnerIndex(ref_)] !== 0) isUnusedInTypescript = false;
                // Remove the symbol if it's never used outside a dead code region
                const index = refInnerIndex(ref_);
                if (!(
                  p.symbols.room[index].useCountEstimate === 0 &&
                  (!onlyDeletedExportsUses || p.usedByDeletedExports.all().includes(index))
                )) {
                  if (itemsEnd < idx) items[itemsEnd] = items[idx].copy();
                  itemsEnd++;
                }
              }
              st.items = truncate(st.items, itemsEnd);
            }
            // -- Original Comment --
            // Omit this statement if we're parsing TypeScript and all imports are
            // unused. Note that this is distinct from the case where there were
            // no imports at all (e.g. "import 'foo'"). In that case we want to keep
            // the statement because the user is clearly trying to import the module
            // for side effects.
            //
            // This culling is important for correctness when parsing TypeScript
            // because a) the TypeScript compiler does this and we want to match it
            // and b) this may be a fake module that only exists in the type system
            // and doesn't actually exist in reality.
            //
            // We do not want to do this culling in JavaScript though because the
            // module may have side effects even if all imports are unused.
            // -- Original Comment --
            // jarred: I think, in this project, we want this behavior, even in JavaScript.
            // I think this would be a big performance improvement.
            // The less you import, the less code you transpile.
            // Side-effect imports are nearly always done through identifier-less imports
            // e.g. `import 'fancy-stylesheet-thing/style.css';`
            // This is a breaking change though. We can make it an option with some guardrail
            // so maybe if it errors, it shows a suggestion "retry without trimming unused imports"
            // Exports deleted on request (`replaceExports`) take the imports that only
            // they used with them.
            const unusedAfterDeletedExports =
              p.options.features.replaceExports.count() > 0 &&
              foundImports &&
              locIsEmpty(st.starNameLoc) &&
              st.items.length === 0 &&
              st.defaultName === null;
            if (
              unusedAfterDeletedExports ||
              (!keepUnusedImports && isTypescriptEnabled && foundImports && isUnusedInTypescript && !p.options.preserveUnusedImportsTs) ||
              (!isTypescriptEnabled &&
                p.options.features.trimUnusedImports &&
                foundImports &&
                locIsEmpty(st.starNameLoc) &&
                st.items.length === 0 &&
                st.defaultName === null)
            ) {
              // internal imports are presumed to be always used
              // require statements cannot be stripped
              if ((record.flags & FLAGS_IS_INTERNAL) === 0 && (record.flags & FLAGS_WAS_ORIGINALLY_REQUIRE) === 0) {
                record.flags = (record.flags | FLAGS_IS_UNUSED) >>> 0;
                continue;
              }
            }
          }
          const namespaceRef = st.namespaceRef;
          // `import defer * as ns` must keep its namespace binding
          // (see the matching guard above): converting it to a
          // clause import would lose the defer phase entirely.
          const convertStarToClause =
            !p.options.bundle && !st.phaseDefer && p.symbols.room[refInnerIndex(namespaceRef)].useCountEstimate === 0;
          if (convertStarToClause && !keepUnusedImports) st.starNameLoc = LOC_EMPTY;
          if (isTypescriptEnabled) {
            const name = st.defaultName;
            const defaultBinding: [AstRef, Loc] | null = name !== null ? [name.ref_, name.loc] : null;
            const nullable = locToNullable(st.starNameLoc);
            const starBinding: [AstRef, Loc] | null = nullable !== null ? [st.namespaceRef, nullable] : null;
            const all = st.items;
            const all2: Lasting<[u64, i32][]> = defaultBinding !== null ? [defaultBinding] : [];
            const all3: Lasting<[u64, i32][]> = starBinding !== null ? [starBinding] : [];
            for (const [nameRef, importLoc] of all2) {
              // Only report source-level re-declarations: `ReplaceWithNew`
              // links the import to the symbol that took over the scope
              // member, while generated symbols (e.g. JSX runtime imports)
              // link the other way.
              const symbol = p.symbols.room[refInnerIndex(nameRef)];
              if (!symbol.hasLink()) continue;
              // Follow the chain of replacements to the live symbol.
              const link = followSymbols(p.symbols.all(), nameRef);
              const name = symbol.originalName;
              const member = moduleScope(p).getMemberWithHash(name, Scope.getMemberHash(name));
              if (member !== null) {
                if (refEql(member.ref_, link)) pLog(p).addSymbolAlreadyDeclaredError(p.source, name, member.loc, importLoc);
              }
            }
            for (const [nameRef, importLoc] of all3) {
              const symbol = p.symbols.room[refInnerIndex(nameRef)];
              if (!symbol.hasLink()) continue;
              const link = followSymbols(p.symbols.all(), nameRef);
              const name = symbol.originalName;
              const member = moduleScope(p).getMemberWithHash(name, Scope.getMemberHash(name));
              if (member !== null) {
                if (refEql(member.ref_, link)) pLog(p).addSymbolAlreadyDeclaredError(p.source, name, member.loc, importLoc);
              }
            }
            for (const item of all) {
              const { ref_: nameRef, loc: importLoc } = item.name;
              const symbol = p.symbols.room[refInnerIndex(nameRef)];
              if (!symbol.hasLink()) continue;
              const link = followSymbols(p.symbols.all(), nameRef);
              const name = symbol.originalName;
              const member = moduleScope(p).getMemberWithHash(name, Scope.getMemberHash(name));
              if (member !== null) {
                if (refEql(member.ref_, link)) pLog(p).addSymbolAlreadyDeclaredError(p.source, name, member.loc, importLoc);
              }
            }
          }
          if (record.kind === ImportKind.Dynamic) {
            const next = lowerImportToDynamic(p, st, stmt.loc);
            stmts[stmtsEnd] = next;
            stmtsEnd++;
            continue;
          }
          if (st.defaultName !== null) record.flags = (record.flags | FLAGS_CONTAINS_DEFAULT_ALIAS) >>> 0;
          // borrow (not clone) — disjoint-field borrow vs. the
          // `p.symbols` / `p.namedImports` / `p.declaredSymbols` writes
          // below. `null` stands in for `ImportItemForNamespaceMap.init()`.
          const existingItems = p.importItemsForNamespace.get(namespaceRef, autoHashContextCtxHash_AstRef, autoHashContextCtxEql_AstRef);
          const existingCount = existingItems !== null ? existingItems.inner.count() : 0;
          const stItems = st.items;
          if (p.options.bundle) {
            if (!locIsEmpty(st.starNameLoc) && existingCount > 0) {
              const existing = existingItems!;
              // Map keys are Box<[u8]> that drop with the parser; copy into the
              // AST arena so the `StoreStr` stored on NamedImport / NamespaceAlias
              // stays valid through linking and printing.
              const sorted = pinned(roomy<Bytes>(existingCount));
              for (const alias of existing.inner.getKeys()) sorted.push(allocSliceCopy2(alias));
              sortDesc(sorted.all());
              p.namedImports.ensureUnusedCapacity(sorted.length);
              // Create named imports for these property accesses. This will
              // cause missing imports to generate useful warnings.
              //
              // It will also improve bundling efficiency for internal imports
              // by still converting property accesses off the namespace into
              // bare identifiers even if the namespace is still needed.
              for (const alias of sorted.all()) {
                const item = existing.get(alias)!;
                p.namedImports.put(
                  item.ref_,
                  pinned(
                    new NamedImport(
                      /* localPartsWithUses */ astAllocVec<u32>(),
                      alias,
                      item.loc,
                      namespaceRef,
                      st.importRecordIndex,
                      /* aliasIsStar */ false,
                      /* isExported */ false,
                    ),
                  ),
                  autoContextHash_AstRef,
                  autoContextEql_AstRef,
                );
                const nameRef = item.ref_;
                // Make sure the printer prints this as a property access
                const at = refInnerIndex(nameRef);
                const symbol = p.symbols.room[at];
                const originalName = symbol.originalName;
                const importRecordIndex = st.importRecordIndex;
                const wasOriginallyPropertyAccess = !locIsEmpty(st.starNameLoc) && existing.contains(originalName);
                symbol.namespaceAlias = astBox_NamespaceAlias(
                  new NamespaceAlias(namespaceRef, alias, wasOriginallyPropertyAccess, importRecordIndex),
                );
                // Also record these automatically-generated top-level namespace alias symbols
                p.declaredSymbols.append(new DeclaredSymbol(nameRef, true));
              }
            }
            p.namedImports.ensureUnusedCapacity(stItems.length + bitOf(st.defaultName !== null) + bitOf(!locIsEmpty(st.starNameLoc)));
            const loc = locToNullable(st.starNameLoc);
            if (loc !== null) {
              record.flags = (record.flags | FLAGS_CONTAINS_IMPORT_STAR) >>> 0;
              p.namedImports.putAssumeCapacity(
                namespaceRef,
                new NamedImport(
                  /* localPartsWithUses */ astAllocVec<u32>(),
                  /* alias */ NOTHING,
                  loc,
                  /* namespaceRef */ REF_NONE,
                  st.importRecordIndex,
                  /* aliasIsStar */ true,
                  /* isExported */ false,
                ),
                autoContextHash_AstRef,
                autoContextEql_AstRef,
              );
            }
            const default_ = st.defaultName;
            if (default_ !== null) {
              record.flags = (record.flags | FLAGS_CONTAINS_DEFAULT_ALIAS) >>> 0;
              p.namedImports.putAssumeCapacity(
                default_.ref_,
                new NamedImport(
                  /* localPartsWithUses */ astAllocVec<u32>(),
                  /* alias */ letters("default"),
                  default_.loc,
                  namespaceRef,
                  st.importRecordIndex,
                  /* aliasIsStar */ false,
                  /* isExported */ false,
                ),
                autoContextHash_AstRef,
                autoContextEql_AstRef,
              );
            }
            for (const stItem of stItems) {
              const name = stItem.name;
              const nameRef = name.ref_;
              p.namedImports.putAssumeCapacity(
                nameRef,
                new NamedImport(
                  /* localPartsWithUses */ astAllocVec<u32>(),
                  stItem.alias,
                  name.loc,
                  namespaceRef,
                  st.importRecordIndex,
                  /* aliasIsStar */ false,
                  /* isExported */ false,
                ),
                autoContextHash_AstRef,
                autoContextEql_AstRef,
              );
            }
          } else {
            // ESM requires live bindings
            // CommonJS does not require live bindings
            // We load ESM in browsers & in Bun.js
            // We have to simulate live bindings for cases where the code is bundled
            // We do not know at this stage whether or not the import statement is bundled
            // This keeps track of the `namespaceAlias` incase, at printing time, we determine that we should print it with the namespace
            for (const stItem of stItems) {
              if (eqlComptime(stItem.alias, letters("default"))) record.flags = (record.flags | FLAGS_CONTAINS_DEFAULT_ALIAS) >>> 0;
              const name = stItem.name;
              const nameRef = name.ref_;
              p.namedImports.put(
                nameRef,
                pinned(
                  new NamedImport(
                    /* localPartsWithUses */ astAllocVec<u32>(),
                    stItem.alias,
                    name.loc,
                    namespaceRef,
                    st.importRecordIndex,
                    /* aliasIsStar */ false,
                    /* isExported */ false,
                  ),
                ),
                autoContextHash_AstRef,
                autoContextEql_AstRef,
              );
              // Make sure the printer prints this as a property access
              const at = refInnerIndex(nameRef);
              const symbol = p.symbols.room[at];
              if ((record.flags & FLAGS_CONTAINS_IMPORT_STAR) !== 0 || !locIsEmpty(st.starNameLoc)) {
                const originalName = symbol.originalName;
                const alias: Bytes = stItem.alias;
                const importRecordIndex = st.importRecordIndex;
                let wasOriginallyPropertyAccess: boolean = !locIsEmpty(st.starNameLoc);
                if (wasOriginallyPropertyAccess) {
                  const x: boolean | null = existingItems !== null ? existingItems.contains(originalName) : null;
                  wasOriginallyPropertyAccess = x ?? false;
                }
                symbol.namespaceAlias = astBox_NamespaceAlias(
                  new NamespaceAlias(namespaceRef, alias, wasOriginallyPropertyAccess, importRecordIndex),
                );
              }
            }
            if ((record.flags & FLAGS_WAS_ORIGINALLY_REQUIRE) !== 0) {
              const at = refInnerIndex(namespaceRef);
              const symbol = p.symbols.room[at];
              symbol.namespaceAlias = astBox_NamespaceAlias(
                new NamespaceAlias(namespaceRef, /* alias */ NOTHING, /* wasOriginallyPropertyAccess */ false, st.importRecordIndex),
              );
            }
          }
          p.importRecordsForCurrentPart.push(st.importRecordIndex);
          if (!locIsEmpty(st.starNameLoc)) record.flags = (record.flags | FLAGS_CONTAINS_IMPORT_STAR) >>> 0;
          if (st.defaultName !== null) record.flags = (record.flags | FLAGS_CONTAINS_DEFAULT_ALIAS) >>> 0;
          for (const stItem of stItems) {
            const alias = stItem.alias;
            if (eqlComptime(alias, letters("default"))) record.flags = (record.flags | FLAGS_CONTAINS_DEFAULT_ALIAS) >>> 0;
            if (eqlComptime(alias, letters("__esModule"))) record.flags = (record.flags | FLAGS_CONTAINS_ES_MODULE_ALIAS) >>> 0;
          }
          break;
        }
        case AstStmtDataKind.SFunction: {
          const st = data.value;
          const function_ = storeRefAsPtr<Pinned<SFunction>>(st)!;
          if ((function_.func.flags & (1 << FlagsFunction.IsExport)) !== 0) {
            const name = storeRefAsPtr<Pinned<SFunction>>(st)!.func.name;
            if (name !== null) {
              const originalName = p.symbols.room[refInnerIndex(name.ref_)].originalName;
              recordExport(p, name.loc, originalName, name.ref_);
            } else {
              pLog(p).addRangeError(
                p.source,
                new Range(storeRefAsPtr<Pinned<SFunction>>(st)!.func.openParensLoc, 2),
                letters("Exported functions must have a name"),
              );
            }
          }
          break;
        }
        case AstStmtDataKind.SClass: {
          const st = data.value;
          if (storeRefAsPtr<Pinned<Class>>(st)!.isExport) {
            const name = storeRefAsPtr<Pinned<Class>>(st)!.class_.className;
            if (name !== null) {
              const originalName = p.symbols.room[refInnerIndex(name.ref_)].originalName;
              recordExport(p, name.loc, originalName, name.ref_);
            } else {
              pLog(p).addRangeError(
                p.source,
                new Range(storeRefAsPtr<Pinned<Class>>(st)!.class_.bodyLoc, 0),
                letters("Exported classes must have a name"),
              );
            }
          }
          break;
        }
        case AstStmtDataKind.SLocal: {
          const st = data.value;
          if (storeRefAsPtr<Pinned<Local>>(st)!.isExport) {
            for (const decl of vecSlice<Vec<Pinned<Decl>>, Pinned<Decl>>(storeRefAsPtr<Pinned<Local>>(st)!.decls)) {
              recordExportedBinding(p, decl.binding);
            }
          }
          // Remove unused import-equals statements, since those likely
          // correspond to types instead of values
          if (
            localOriginIsTsImportEquals(storeRefAsPtr<Pinned<Local>>(st)!.origin) &&
            !storeRefAsPtr<Pinned<Local>>(st)!.isExport &&
            vecLenU32(storeRefAsPtr<Pinned<Local>>(st)!.decls) > 0
          ) {
            const decl = vecSlice<Vec<Pinned<Decl>>, Pinned<Decl>>(storeRefAsPtr<Pinned<Local>>(st)!.decls)[0];
            // Skip to the underlying reference
            let value: Expr | null = decl.value;
            if (decl.value !== null) {
              for (;;) {
                const data = value!.data;
                if (data.kind !== AstExprDataKind.EDot) break;
                const dot = data.value;
                value = storeRefAsPtr<Pinned<Dot>>(dot)!.target;
              }
            }
            // Is this an identifier reference and not a require() call?
            if (value !== null) {
              const data = value.data;
              if (data.kind === AstExprDataKind.EIdentifier) {
                const id = data.value;
                // Is this import statement unused?
                const declData = decl.binding.data;
                if (declData.kind === BKind.BIdentifier) {
                  const bId = declData.value;
                  const bIdRef = storeRefAsPtr<Pinned<Identifier>>(bId)!.ref;
                  if (p.symbols.room[refInnerIndex(bIdRef)].useCountEstimate === 0) {
                    ignoreUsage(p, id);
                    continue;
                  }
                }
              }
            }
          }
          break;
        }
        case AstStmtDataKind.SExportDefault: {
          const st = data.value;
          // Capture default_name now and record the export after the body below.
          const deferredDefaultName = storeRefAsPtr<Pinned<ExportDefault>>(st)!.defaultName;
          const x = storeRefAsPtr<Pinned<ExportDefault>>(st)!.value;
          let aliasOfImport: AstRef;
          if (x.kind === StmtOrExprKind.Expr && p.options.bundle) {
            const expr = x.value;
            const data = expr.data;
            const ref_: AstRef =
              data.kind === AstExprDataKind.EIdentifier
                ? data.value
                : data.kind === AstExprDataKind.EImportIdentifier
                  ? data.value
                  : REF_NONE;
            if (
              refIsSymbol(ref_) &&
              p.symbols.room[refInnerIndex(ref_)].kind === Kind.Import &&
              p.symbols.room[refInnerIndex(ref_)].importItemStatus !== ImportItemStatus.Generated
            ) {
              aliasOfImport = ref_;
            } else {
              aliasOfImport = REF_NONE;
            }
          } else {
            aliasOfImport = REF_NONE;
          }
          // Rewrite this export to be:
          // exports.default =
          // But only if it's anonymous
          // This monomorphization is the parser `P` only (see fn-level TODO).
          if (!hotModuleReloadingTransformations && willTransformToCommonJs) {
            const exportdefault = storeRefAsPtr<Pinned<ExportDefault>>(st)!;
            const old = exportdefault.value;
            exportdefault.value = stmtOrExprDefault();
            const expr = stmtOrExprToExpr(old);
            // Arena allocation that persists in the AST.
            const exportDefaultArgs = allocSliceFillDefault<typeof Expr, Expr>(2, Expr);
            const next = moduleExports(p, expr.loc);
            exportDefaultArgs[0] = next;
            exportDefaultArgs[1] = expr;
            const args = pinned(vecFromArenaSlice(exportDefaultArgs));
            stmt = pS(p, pinned(new SExpr(callRuntime(p, expr.loc, letters("__exportDefault"), args), false)), expr.loc);
          }
          // This is defer'd so that we still record export default for identifiers
          const ref_ = refToNullable(deferredDefaultName.ref_);
          if (ref_ !== null) {
            failureOf(() => recordExport(p, deferredDefaultName.loc, letters("default"), ref_), ThrownJsParserErrorError);
            if (refIsValid(aliasOfImport)) p.exportDefaultAliasOfImport = aliasOfImport;
          }
          break;
        }
        case AstStmtDataKind.SExportClause:
          for (const item of storeRefAsPtr<Pinned<ExportClause>>(data.value)!.items) {
            const alias = item.alias;
            recordExport(p, item.aliasLoc, alias, item.name.ref_);
          }
          break;
        case AstStmtDataKind.SExportStar: {
          const st = data.value;
          p.importRecordsForCurrentPart.push(storeRefAsPtr<Pinned<ExportStar>>(st)!.importRecordIndex);
          const alias = storeRefAsPtr<Pinned<ExportStar>>(st)!.alias;
          if (alias !== null) {
            // "export * as ns from 'path'"
            p.namedImports.put(
              storeRefAsPtr<Pinned<ExportStar>>(st)!.namespaceRef,
              pinned(
                new NamedImport(
                  /* localPartsWithUses */ astAllocVec<u32>(),
                  /* alias */ null,
                  alias.loc,
                  /* namespaceRef */ REF_NONE,
                  storeRefAsPtr<Pinned<ExportStar>>(st)!.importRecordIndex,
                  /* aliasIsStar */ true,
                  /* isExported */ true,
                ),
              ),
              autoContextHash_AstRef,
              autoContextEql_AstRef,
            );
            const original = alias.originalName;
            recordExport(p, alias.loc, original, storeRefAsPtr<Pinned<ExportStar>>(st)!.namespaceRef);
            const ref = new Ref<ImportRecordList>(p.importRecords);
            const result = importRecordListItemsMut(ref);
            p.importRecords = ref.value;
            const at = storeRefAsPtr<Pinned<ExportStar>>(st)!.importRecordIndex;
            result[at].flags = (result[at].flags | FLAGS_CONTAINS_IMPORT_STAR) >>> 0;
          } else if (!hotModuleReloadingTransformations) {
            // "export * from 'path'"
            // (HMR lowering may merge the statement: `convertStmt` lists the record it keeps)
            p.exportStarImportRecords.push(storeRefAsPtr<Pinned<ExportStar>>(st)!.importRecordIndex);
          }
          break;
        }
        case AstStmtDataKind.SExportFrom: {
          const st = data.value;
          p.importRecordsForCurrentPart.push(storeRefAsPtr<Pinned<ExportFrom>>(st)!.importRecordIndex);
          const items = storeRefAsPtr<Pinned<ExportFrom>>(st)!.items;
          p.namedImports.ensureUnusedCapacity(items.length);
          for (const item of items) {
            const ref_ = item.name.ref_;
            // Note that the imported alias is not item.Alias, which is the
            // exported alias. This is somewhat confusing because each
            // SExportFrom statement is basically SImport + SExportClause in one.
            p.namedImports.put(
              ref_,
              pinned(
                new NamedImport(
                  /* localPartsWithUses */ astAllocVec<u32>(),
                  /* alias */ item.originalName,
                  item.name.loc,
                  storeRefAsPtr<Pinned<ExportFrom>>(st)!.namespaceRef,
                  storeRefAsPtr<Pinned<ExportFrom>>(st)!.importRecordIndex,
                  /* aliasIsStar */ false,
                  /* isExported */ true,
                ),
              ),
              autoContextHash_AstRef,
              autoContextEql_AstRef,
            );
            const alias = item.alias;
            recordExport(p, item.name.loc, alias, ref_);
            const ref = new Ref<ImportRecordList>(p.importRecords);
            const result = importRecordListItemsMut(ref);
            p.importRecords = ref.value;
            const record = result[storeRefAsPtr<Pinned<ExportFrom>>(st)!.importRecordIndex];
            const original = item.originalName;
            if (eqlComptime(original, letters("default"))) record.flags = (record.flags | FLAGS_CONTAINS_DEFAULT_ALIAS) >>> 0;
            else if (eqlComptime(original, letters("__esModule"))) record.flags = (record.flags | FLAGS_CONTAINS_ES_MODULE_ALIAS) >>> 0;
          }
          break;
        }
      }
      if (hotModuleReloadingTransformations) {
        if (hotModuleReloadingContext === null) unreachable();
        hotModuleReloadingContext.convertStmt(p, stmt);
      } else {
        stmts[stmtsEnd] = stmt;
        stmtsEnd++;
      }
    }
    if (!hotModuleReloadingTransformations) scanner.stmts = subarray(stmts, 0, stmtsEnd);
    return scanner.moved();
  }
}
