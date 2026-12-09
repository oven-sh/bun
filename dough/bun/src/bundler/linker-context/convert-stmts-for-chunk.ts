"use on demand";
"use among threads";
import { Ref, unreachable } from "../../../rust/core.ts";
import { pinned } from "../../../rust/vec.ts";
import { bitOf, letters } from "dough";
import { BKind, Identifier as AstBIdentifier } from "../../ast/b.ts";
import { indexIsValid } from "../../ast/base.ts";
import { Binding } from "../../ast/binding.ts";
import {
  Binary,
  Call,
  CallKind,
  CallUnwrap,
  type CommonJSExportIdentifier,
  Dot,
  type Identifier as AstEIdentifier,
  RequireString,
} from "../../ast/e.ts";
import { Expr, commonJSExportIdentifierIntoDataStore, identifierIntoDataStore } from "../../ast/expr.ts";
import { Decl } from "../../ast/g.ts";
import { FLAGS_CALLS_RUNTIME_RE_EXPORT_FN, FLAGS_IS_UNUSED } from "../../ast/import-record.ts";
import { type AstRef, FlagsFunction, LOC_EMPTY, type Loc, refIsValid } from "../../ast/index.ts";
import {
  ClauseItem,
  ExportsKind,
  StmtOrExprKind,
  emptyArenaStr,
  exportsKindIsEsmWithDynamicFallback,
  storeRefAsPtr,
  storeSliceFromPinned,
} from "../../ast/nodes.ts";
import { Code } from "../../ast/op.ts";
import {
  Class,
  type ExportDefault,
  type ExportFrom,
  type ExportStar,
  Import,
  Kind as AstSKind,
  Local,
  LocalOrigin,
  SExpr,
  SFunction,
  localOriginIsCommonjsExport,
} from "../../ast/s.ts";
import { type Data, DataKind, Stmt, dataSClassMut, dataSFunctionMut, dataSLocalMut } from "../../ast/stmt.ts";
import { astAllocVec } from "../../bun-alloc/index.ts";
import { UNWRAP_COMMONJS_TO_ESM } from "../../bun-core/feature-flags.ts";
import { WrapKind } from "../bundle-v2.ts";
import {
  type BundledAst,
  FLAGS_COMMONJS_LIFTED_TO_ESM,
  multiArrayListItemsExportsKind,
  multiArrayListItemsExportsRef,
  multiArrayListItemsWrapperRef,
} from "../bundled-ast.ts";
import type { Chunk } from "../chunk.ts";
import { type LinkerContext, LinkerOptionsMode, type StmtList, StmtListWhich } from "../linker-context.ts";
import { Kind as LinkerGraphKind, multiArrayListItemsEntryPointKind, multiArrayListItemsFlags } from "../linker-graph.ts";
import { vecAt, vecFromSlice_Decl, vecInitCapacity } from "../../collections/vec-ext.ts";
import { ownIntoDataStore } from "../../common/traits.ts";
import { allocSliceFillDefault2 } from "../../model/alloc/mimalloc-arena.ts";
import { Format, formatKeepEs6ImportExportSyntax } from "../../options-types/bundle-enums.ts";

/**
 * Code we ultimately include in the bundle is potentially wrapped
 *
 * In that case, we do a final pass over the statements list to figure out
 * where it needs to go in the wrapper, following the syntax of the output
 * format ESM import and export statements to always be top-level, so they
 * can never be inside the wrapper.
 *
 * ```text
 * prefix - outer
 * ...
 * var init_foo = __esm(() => {
 *     prefix - inner
 *     ...
 *     suffix - inenr
 * });
 * ...
 * suffix - outer
 * ```
 *
 * Keep in mind that we may need to wrap ES modules in some cases too
 * Consider:
 *
 * ```text
 * import * as foo from 'bar';
 * foo[computedProperty]
 * ```
 *
 * In that case, when bundling, we still need to preserve that module
 * namespace object (foo) because we cannot know what they are going to
 * attempt to access statically
 */
export function convertStmtsForChunk(
  c: LinkerContext,
  sourceIndex: u32,
  stmts: Pinned<StmtList>,
  partStmts: Lasting<Stmt[]>,
  chunk: Pinned<Chunk>,
  wrap: WrapKind,
  ast: Pinned<BundledAst>,
): void {
  const shouldExtractEsmStmtsForWrap = wrap !== WrapKind.None;
  const shouldStripExports =
    c.options.mode !== LinkerOptionsMode.Passthrough ||
    multiArrayListItemsEntryPointKind(c.graph.files)[sourceIndex] !== LinkerGraphKind.None;
  const outputFormat = c.options.outputFormat;
  // If this file is the CommonJS entry point of this chunk, double-write re-exports
  // to the external CommonJS "module.exports" object in addition to our internal ESM
  // export namespace object. The difference between these two objects is that
  // our internal one must not have the "__esModule" marker while the external
  // one must have the "__esModule" marker. This is done because an ES module
  // importing itself should not see the "__esModule" marker but a CommonJS module
  // importing us should see the "__esModule" marker.
  let moduleExportsForExport: Expr | null = null;
  if (outputFormat === Format.Cjs && chunk.isEntryPointFile(sourceIndex))
    moduleExportsForExport = Expr.allocate(
      pinned(
        new Dot(
          /* target */ Expr.allocate<AstEIdentifier>(c.unboundModuleRef, LOC_EMPTY),
          /* name */ letters("exports"),
          /* nameLoc */ LOC_EMPTY,
          /* optionalChain */ null,
          /* canBeRemovedIfUnused */ false,
          /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
          /* isImportPropertyUse */ false,
        ),
      ),
      LOC_EMPTY,
    );
  for (const stmt_ of partStmts) {
    let stmt = stmt_;
    const data = stmt.data;
    switch (data.kind) {
      case DataKind.SImport: {
        const s = data.value;
        // "import * as ns from 'path'"
        // "import {foo} from 'path'"
        if (
          c.shouldRemoveImportExportStmt(
            stmts,
            stmt.loc,
            storeRefAsPtr<Pinned<Import>>(s)!.namespaceRef,
            storeRefAsPtr<Pinned<Import>>(s)!.importRecordIndex,
            ast,
          )
        )
          continue;
        // Make sure these don't end up in the wrapper closure
        if (shouldExtractEsmStmtsForWrap) {
          stmts.append(StmtListWhich.OutsideWrapperPrefix, stmt);
          continue;
        }
        break;
      }
      case DataKind.SExportStar: {
        const s = data.value;
        // "export * as ns from 'path'"
        const alias = storeRefAsPtr<Pinned<ExportStar>>(s)!.alias;
        if (alias !== null) {
          if (
            c.shouldRemoveImportExportStmt(
              stmts,
              stmt.loc,
              storeRefAsPtr<Pinned<ExportStar>>(s)!.namespaceRef,
              storeRefAsPtr<Pinned<ExportStar>>(s)!.importRecordIndex,
              ast,
            )
          )
            continue;
          if (shouldStripExports)
            stmt = Stmt.alloc(
              pinned(
                new Import(
                  storeRefAsPtr<Pinned<ExportStar>>(s)!.namespaceRef,
                  /* defaultName */ null,
                  /* items */ [],
                  alias.loc,
                  storeRefAsPtr<Pinned<ExportStar>>(s)!.importRecordIndex,
                  /* isSingleLine */ false,
                  /* phaseDefer */ false,
                ),
              ),
              stmt.loc,
            );
          // Make sure these don't end up in the wrapper closure
          if (shouldExtractEsmStmtsForWrap) {
            stmts.append(StmtListWhich.OutsideWrapperPrefix, stmt);
            continue;
          }
          break;
        }
        // "export * from 'path'"
        const record = ast.importRecords.room[storeRefAsPtr<Pinned<ExportStar>>(s)!.importRecordIndex];
        // Barrel optimization: deferred export * records should be dropped
        if ((record.flags & FLAGS_IS_UNUSED) !== 0) continue;
        if (!shouldStripExports) break;
        // A lifted CommonJS file's export star was `module.exports = require("path")`
        // (see `parse_entry.rs`): inside a `__commonJS` wrapper, print that again.
        const isModuleExportsOfWrappedFile =
          wrap === WrapKind.Cjs &&
          (ast.flags & FLAGS_COMMONJS_LIFTED_TO_ESM) !== 0 &&
          !(indexIsValid(record.sourceIndex) && record.sourceIndex === sourceIndex);
        // Is this export star evaluated at run time?
        if (!indexIsValid(record.sourceIndex) && formatKeepEs6ImportExportSyntax(c.options.outputFormat)) {
          if (isModuleExportsOfWrappedFile) {
            stmts.append(
              StmtListWhich.OutsideWrapperPrefix,
              Stmt.alloc(
                pinned(
                  new Import(
                    storeRefAsPtr<Pinned<ExportStar>>(s)!.namespaceRef,
                    /* defaultName */ null,
                    /* items */ [],
                    stmt.loc,
                    storeRefAsPtr<Pinned<ExportStar>>(s)!.importRecordIndex,
                    /* isSingleLine */ false,
                    /* phaseDefer */ false,
                  ),
                ),
                stmt.loc,
              ),
            );
            stmt = assignModuleExports(
              ast.moduleRef,
              Expr.initIdentifier(storeRefAsPtr<Pinned<ExportStar>>(s)!.namespaceRef, stmt.loc),
              stmt.loc,
            );
            break;
          }
          if ((record.flags & FLAGS_CALLS_RUNTIME_RE_EXPORT_FN) !== 0) {
            // Turn this statement into "import * as ns from 'path'"
            stmt = Stmt.alloc(
              pinned(
                new Import(
                  storeRefAsPtr<Pinned<ExportStar>>(s)!.namespaceRef,
                  /* defaultName */ null,
                  /* items */ [],
                  stmt.loc,
                  storeRefAsPtr<Pinned<ExportStar>>(s)!.importRecordIndex,
                  /* isSingleLine */ false,
                  /* phaseDefer */ false,
                ),
              ),
              stmt.loc,
            );
            // Prefix this module with "__reExport(exports, ns, module.exports)"
            const exportStarRef = c.runtimeFunction(letters("__reExport"));
            const argsLen = 2 + bitOf(moduleExportsForExport !== null);
            const args = pinned(vecInitCapacity<Expr>(argsLen));
            args.push(Expr.init<AstEIdentifier>(ast.exportsRef, stmt.loc, identifierIntoDataStore));
            args.push(Expr.init<AstEIdentifier>(storeRefAsPtr<Pinned<ExportStar>>(s)!.namespaceRef, stmt.loc, identifierIntoDataStore));
            // Per the "__reExport(exports, ns, module.exports)"
            // call shape above, this is the third argument,
            // so append at index 2.
            if (moduleExportsForExport !== null) args.push(moduleExportsForExport);
            const value = Expr.allocate(
              pinned(
                new Call(
                  /* target */ Expr.allocate<AstEIdentifier>(exportStarRef, stmt.loc),
                  args.moved(),
                  /* optionalChain */ null,
                  CallKind.AsPrinted,
                  /* closeParenLoc */ LOC_EMPTY,
                  /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
                  /* wasJsxElement */ false,
                ),
              ),
              stmt.loc,
            );
            stmts.insideWrapperPrefix.appendNonDependency(Stmt.alloc(pinned(new SExpr(value, false)), stmt.loc));
            // Make sure these don't end up in the wrapper closure
            if (shouldExtractEsmStmtsForWrap) {
              stmts.append(StmtListWhich.OutsideWrapperPrefix, stmt);
              continue;
            }
          }
        } else {
          if (indexIsValid(record.sourceIndex)) {
            const otherSourceIndex = record.sourceIndex as usize;
            const flag = pinned(multiArrayListItemsFlags(c.graph.meta)[otherSourceIndex].copy());
            const wrapperRef = multiArrayListItemsWrapperRef(c.graph.ast)[otherSourceIndex];
            if (flag.wrap === WrapKind.Esm && refIsValid(wrapperRef)) {
              const value = Expr.init(
                pinned(
                  new Call(
                    /* target */ Expr.init<AstEIdentifier>(wrapperRef, stmt.loc, identifierIntoDataStore),
                    /* args */ astAllocVec<Expr>(),
                    /* optionalChain */ null,
                    CallKind.AsPrinted,
                    /* closeParenLoc */ LOC_EMPTY,
                    /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
                    /* wasJsxElement */ false,
                  ),
                ),
                stmt.loc,
                ownIntoDataStore,
              );
              stmts.insideWrapperPrefix.appendNonDependency(Stmt.alloc(pinned(new SExpr(value, false)), stmt.loc));
            }
          }
          if (isModuleExportsOfWrappedFile) {
            const value =
              indexIsValid(record.sourceIndex) && multiArrayListItemsExportsKind(c.graph.ast)[record.sourceIndex] !== ExportsKind.Cjs
                ? Expr.initIdentifier(multiArrayListItemsExportsRef(c.graph.ast)[record.sourceIndex], stmt.loc)
                : Expr.init(
                    new RequireString(storeRefAsPtr<Pinned<ExportStar>>(s)!.importRecordIndex, 0xffffffff),
                    stmt.loc,
                    ownIntoDataStore,
                  );
            stmt = assignModuleExports(ast.moduleRef, value, stmt.loc);
            break;
          }
          if ((record.flags & FLAGS_CALLS_RUNTIME_RE_EXPORT_FN) !== 0) {
            let target: Expr;
            if (
              indexIsValid(record.sourceIndex) &&
              exportsKindIsEsmWithDynamicFallback(multiArrayListItemsExportsKind(c.graph.ast)[record.sourceIndex])
            ) {
              // Prefix this module with "__reExport(exports, otherExports, module.exports)"
              target = Expr.initIdentifier(multiArrayListItemsExportsRef(c.graph.ast)[record.sourceIndex], stmt.loc);
            } else {
              target = Expr.init(
                new RequireString(storeRefAsPtr<Pinned<ExportStar>>(s)!.importRecordIndex, 0xffffffff),
                stmt.loc,
                ownIntoDataStore,
              );
            }
            // Prefix this module with "__reExport(exports, require(path), module.exports)"
            const exportStarRef = c.runtimeFunction(letters("__reExport"));
            const argsLen = 2 + bitOf(moduleExportsForExport !== null);
            const args = pinned(vecInitCapacity<Expr>(argsLen));
            args.push(Expr.init<AstEIdentifier>(ast.exportsRef, stmt.loc, identifierIntoDataStore));
            args.push(target);
            if (moduleExportsForExport !== null) args.push(moduleExportsForExport);
            const value = Expr.init(
              pinned(
                new Call(
                  /* target */ Expr.init<AstEIdentifier>(exportStarRef, stmt.loc, identifierIntoDataStore),
                  args.moved(),
                  /* optionalChain */ null,
                  CallKind.AsPrinted,
                  /* closeParenLoc */ LOC_EMPTY,
                  /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
                  /* wasJsxElement */ false,
                ),
              ),
              stmt.loc,
              ownIntoDataStore,
            );
            stmts.insideWrapperPrefix.appendNonDependency(Stmt.alloc(pinned(new SExpr(value, false)), stmt.loc));
          }
          // Remove the export star statement
          continue;
        }
        break;
      }
      case DataKind.SExportFrom: {
        const s = data.value;
        // "export {foo} from 'path'"
        if (
          c.shouldRemoveImportExportStmt(
            stmts,
            stmt.loc,
            storeRefAsPtr<Pinned<ExportFrom>>(s)!.namespaceRef,
            storeRefAsPtr<Pinned<ExportFrom>>(s)!.importRecordIndex,
            ast,
          )
        )
          continue;
        if (shouldStripExports) {
          // Turn this statement into "import {foo} from 'path'"
          // TODO: is this allocation necessary?
          const srcItems = storeRefAsPtr<Pinned<ExportFrom>>(s)!.items;
          const items = allocSliceFillDefault2(srcItems.length, ClauseItem.default);
          const count = Math.min(srcItems.length, items.length);
          for (let i = 0; i < count; i++) {
            const src = srcItems[i];
            const dest = items[i];
            dest.become(new ClauseItem(/* alias */ src.originalName, src.aliasLoc, src.name, /* originalName */ emptyArenaStr()));
          }
          // Turn this statement into "import * as ns from 'path'"
          stmt = Stmt.alloc(
            pinned(
              new Import(
                storeRefAsPtr<Pinned<ExportFrom>>(s)!.namespaceRef,
                /* defaultName */ null,
                storeSliceFromPinned(items),
                /* starNameLoc */ LOC_EMPTY,
                storeRefAsPtr<Pinned<ExportFrom>>(s)!.importRecordIndex,
                storeRefAsPtr<Pinned<ExportFrom>>(s)!.isSingleLine,
                /* phaseDefer */ false,
              ),
            ),
            stmt.loc,
          );
        }
        // Make sure these don't end up in the wrapper closure
        // Make sure these don't end up in the wrapper closure
        if (shouldExtractEsmStmtsForWrap) {
          stmts.append(StmtListWhich.OutsideWrapperPrefix, stmt);
          continue;
        }
        break;
      }
      case DataKind.SExportClause:
        // "export {foo}"
        if (shouldStripExports) continue;
        if (shouldExtractEsmStmtsForWrap) {
          stmts.append(StmtListWhich.OutsideWrapperPrefix, stmt);
          // Remove export statements entirely
          continue;
        }
        break;
      case DataKind.SFunction: {
        const s = data.value;
        // Strip the "export" keyword while bundling
        if (shouldStripExports) {
          const function_ = storeRefAsPtr<Pinned<SFunction>>(s)!;
          if ((function_.func.flags & (1 << FlagsFunction.IsExport)) !== 0) {
            // Be c areful to not modify the original statement
            stmt = Stmt.alloc(pinned(new SFunction(storeRefAsPtr<Pinned<SFunction>>(s)!.func.copy())), stmt.loc);
            const ref = new Ref<Data>(stmt.data);
            const result = dataSFunctionMut(ref);
            stmt = stmt.withData(ref.value);
            result!.func.flags = result!.func.flags & ~(1 << FlagsFunction.IsExport) & 255;
          }
        }
        break;
      }
      case DataKind.SClass: {
        const s = data.value;
        // Strip the "export" keyword while bundling
        if (shouldStripExports && storeRefAsPtr<Pinned<Class>>(s)!.isExport)
          stmt = Stmt.alloc(pinned(new Class(storeRefAsPtr<Pinned<Class>>(s)!.class_.copy(), false)), stmt.loc);
        break;
      }
      case DataKind.SLocal: {
        const s = data.value;
        // Strip the "export" keyword while bundling
        if (shouldStripExports && storeRefAsPtr<Pinned<Local>>(s)!.isExport) {
          // Be careful to not modify the original statement
          const copied = pinned(storeRefAsPtr<Pinned<Local>>(s)!.copy());
          stmt = Stmt.alloc(copied, stmt.loc);
          const ref = new Ref<Data>(stmt.data);
          const result = dataSLocalMut(ref);
          stmt = stmt.withData(ref.value);
          result!.isExport = false;
        } else if (
          UNWRAP_COMMONJS_TO_ESM &&
          localOriginIsCommonjsExport(storeRefAsPtr<Pinned<Local>>(s)!.origin) &&
          wrap === WrapKind.Cjs
        ) {
          const decl = pinned(vecAt(storeRefAsPtr<Pinned<Local>>(s)!.decls, 0).copy());
          const declValue = decl.value;
          if (declValue !== null) {
            const data = decl.binding.data;
            if (data.kind !== BKind.BIdentifier) unreachable();
            const identRef = storeRefAsPtr<Pinned<AstBIdentifier>>(data.value)!.ref;
            const value = Expr.init(
              pinned(
                new Binary(
                  Expr.init<CommonJSExportIdentifier>(identRef, decl.binding.loc, commonJSExportIdentifierIntoDataStore),
                  declValue,
                  Code.BinAssign,
                ),
              ),
              stmt.loc,
              ownIntoDataStore,
            );
            stmt = Stmt.alloc(pinned(new SExpr(value, false)), stmt.loc);
          } else {
            continue;
          }
        }
        break;
      }
      case DataKind.SExportDefault: {
        const s = data.value;
        // "export default foo"
        if (shouldStripExports) {
          const x = storeRefAsPtr<Pinned<ExportDefault>>(s)!.value;
          if (x.kind === StmtOrExprKind.Stmt) {
            const stmt2 = x.value;
            const data = stmt2.data;
            switch (data.kind) {
              case DataKind.SExpr: {
                const s2 = data.value;
                // "export default foo;" => "var default = foo;"
                const decls = pinned(
                  vecFromSlice_Decl([
                    pinned(
                      new Decl(
                        Binding.alloc(
                          pinned(new AstBIdentifier(storeRefAsPtr<Pinned<ExportDefault>>(s)!.defaultName.ref_)),
                          storeRefAsPtr<Pinned<SExpr>>(s2)!.value.loc,
                        ),
                        storeRefAsPtr<Pinned<SExpr>>(s2)!.value,
                      ),
                    ),
                  ]),
                );
                stmt = Stmt.alloc(pinned(new Local(AstSKind.KVar, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), stmt.loc);
                break;
              }
              case DataKind.SFunction: {
                // "export default function() {}" => "function default() {}"
                // "export default function foo() {}" => "function foo() {}"
                // Be careful to not modify the original statement
                stmt = Stmt.alloc(pinned(new SFunction(storeRefAsPtr<Pinned<SFunction>>(data.value)!.func.copy())), stmt2.loc);
                const next = storeRefAsPtr<Pinned<ExportDefault>>(s)!.defaultName;
                const ref = new Ref<Data>(stmt.data);
                const result = dataSFunctionMut(ref);
                stmt = stmt.withData(ref.value);
                result!.func.name = next;
                break;
              }
              case DataKind.SClass: {
                // Be careful to not modify the original statement
                // "export default class {}" => "class default {}"
                // "export default class foo {}" => "class foo {}"
                // Be careful to not modify the original statement
                stmt = Stmt.alloc(pinned(new Class(storeRefAsPtr<Pinned<Class>>(data.value)!.class_.copy(), false)), stmt2.loc);
                const next = storeRefAsPtr<Pinned<ExportDefault>>(s)!.defaultName;
                const ref = new Ref<Data>(stmt.data);
                const result = dataSClassMut(ref);
                stmt = stmt.withData(ref.value);
                result!.class_.className = next;
                break;
              }
              default:
                unreachable();
            }
          } else {
            const e = x.value;
            const decls = pinned(
              vecFromSlice_Decl([
                pinned(
                  new Decl(Binding.alloc(pinned(new AstBIdentifier(storeRefAsPtr<Pinned<ExportDefault>>(s)!.defaultName.ref_)), e.loc), e),
                ),
              ]),
            );
            stmt = Stmt.alloc(pinned(new Local(AstSKind.KVar, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), stmt.loc);
          }
        }
        break;
      }
    }
    stmts.append(StmtListWhich.InsideWrapperSuffix, stmt);
  }
}

/** `module.exports = value;` */
function assignModuleExports(moduleRef: AstRef, value: Expr, loc: Loc): Stmt {
  const left = Expr.allocate(
    pinned(
      new Dot(
        /* target */ Expr.allocate<AstEIdentifier>(moduleRef, loc),
        /* name */ letters("exports"),
        loc,
        /* optionalChain */ null,
        /* canBeRemovedIfUnused */ false,
        /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
        /* isImportPropertyUse */ false,
      ),
    ),
    loc,
  );
  return Stmt.alloc(pinned(new SExpr(Expr.init(pinned(new Binary(left, value, Code.BinAssign)), loc, ownIntoDataStore), false)), loc);
}
