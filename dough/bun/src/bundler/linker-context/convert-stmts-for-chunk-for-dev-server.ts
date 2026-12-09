"use on demand";
"use among threads";
import { Vec, pinned } from "../../../rust/vec.ts";
import { letters } from "dough";
import { BArray, BKind, Identifier, Missing } from "../../ast/b.ts";
import { indexIsValid } from "../../ast/base.ts";
import { Binding } from "../../ast/binding.ts";
import { Arrow, Binary, Call, CallKind, CallUnwrap, Dot, EArray, EObject, EString } from "../../ast/e.ts";
import { Expr } from "../../ast/expr.ts";
import { Arg, Decl, FnBody } from "../../ast/g.ts";
import { FLAGS_IS_UNUSED, Tag } from "../../ast/import-record.ts";
import { LOC_EMPTY, locIsEmpty, locToNullable } from "../../ast/index.ts";
import { Loader } from "../../ast/loader.ts";
import { ArrayBinding, storeRefAsPtr } from "../../ast/nodes.ts";
import { Code } from "../../ast/op.ts";
import { type Import, Kind, Local, LocalOrigin, SExpr } from "../../ast/s.ts";
import { DataKind, Stmt } from "../../ast/stmt.ts";
import { MetadataKind } from "../../ast/ts.ts";
import { babyVecIntoBumpSliceMut } from "../../bun-alloc/mimalloc-arena.ts";
import type { BundledAst } from "../bundled-ast.ts";
import { multiArrayListItemsLoader, multiArrayListItemsSource } from "../graph.ts";
import { type LinkerContext, type StmtList, StmtListWhich } from "../linker-context.ts";
import { vecFromSlice, vecFromSlice_Decl } from "../../collections/vec-ext.ts";
import { ownIntoDataStore } from "../../common/traits.ts";
import { vecFromIter } from "../../model/alloc/ast-alloc.ts";
import { alloc2 } from "../../model/alloc/mimalloc-arena.ts";

/**
 * For CommonJS, all statements are copied `insideWrapperSuffix` and this returns.
 * The conversion logic is completely different for format .internal_bake_dev
 *
 * For ESM, this function populates all three lists:
 * 1. outside_wrapper_prefix: all import statements, unmodified.
 * 2. inside_wrapper_prefix: a var decl line and a call to `module.retrieve`
 * 3. inside_wrapper_suffix: all non-import statements
 *
 * The imports are rewritten at print time to fit the packed array format
 * that the HMR runtime can decode. This encoding is low on JS objects and
 * indentation.
 *
 * 1 ┃ "module/esm": [ [
 *   ┃   'module_1', 1, "add",
 *   ┃   'module_2', 2, "mul", "div",
 *   ┃   'module_3', 0, // bare or import star
 *     ], [ "default" ], [], (hmr) => {
 * 2 ┃   var [module_1, module_2, module_3] = hmr.imports;
 *   ┃   hmr.onUpdate = [
 *   ┃     (module) => (module_1 = module),
 *   ┃     (module) => (module_2 = module),
 *   ┃     (module) => (module_3 = module),
 *   ┃   ];
 *
 * 3 ┃   console.log("my module", module_1.add(1, module_2.mul(2, 3));
 *   ┃   module.exports = {
 *   ┃     default: module_3.something(module_2.div),
 *   ┃   };
 *     }, false ],
 *        ----- "is the module async?"
 */
export function convertStmtsForChunkForDevServer(
  c: LinkerContext,
  stmts: Pinned<StmtList>,
  partStmts: Lasting<Stmt[]>,
  ast: Pinned<BundledAst>,
): void {
  const hmrApiRef = ast.wrapperRef;
  const hmrApiId = Expr.initIdentifier(hmrApiRef, LOC_EMPTY);
  const esmDecls = pinned(new Vec<Pinned<ArrayBinding>>());
  const esmCallbacks = pinned(new Vec<Expr>());
  const inputFiles = c.bundle.graph.inputFiles;
  const loaders = multiArrayListItemsLoader(inputFiles);
  const sources = multiArrayListItemsSource(inputFiles);
  for (const record of ast.importRecords.all()) {
    if (record.path.isDisabled) continue;
    if (indexIsValid(record.sourceIndex) && loaders[record.sourceIndex] === Loader.Css) {
      record.path.isDisabled = true;
      continue;
    }
    // Make sure the printer gets the resolved path
    if (indexIsValid(record.sourceIndex)) record.path.become(sources[record.sourceIndex].path);
  }
  // Modules which do not have side effects
  for (const stmt of partStmts) {
    const data = stmt.data;
    if (data.kind === DataKind.SImport) {
      const st = data.value;
      const at = storeRefAsPtr<Pinned<Import>>(st)!.importRecordIndex;
      const record = ast.importRecords.room[at];
      if (record.path.isDisabled) continue;
      if ((record.flags & FLAGS_IS_UNUSED) !== 0) {
        // Barrel optimization: this import was deferred (unused submodule).
        // Don't add to dep array, but declare the namespace ref as an
        // empty object so body code referencing it doesn't throw.
        const itemsLen = storeRefAsPtr<Pinned<Import>>(st)!.items.length;
        if (
          !locIsEmpty(storeRefAsPtr<Pinned<Import>>(st)!.starNameLoc) ||
          itemsLen > 0 ||
          storeRefAsPtr<Pinned<Import>>(st)!.defaultName !== null
        ) {
          const decls = pinned(
            vecFromSlice_Decl([
              pinned(
                new Decl(
                  Binding.alloc(pinned(new Identifier(storeRefAsPtr<Pinned<Import>>(st)!.namespaceRef)), stmt.loc),
                  Expr.init(EObject.default2(), stmt.loc, ownIntoDataStore),
                ),
              ),
            ]),
          );
          stmts.insideWrapperPrefix.appendNonDependency(
            Stmt.alloc(pinned(new Local(Kind.KVar, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), stmt.loc),
          );
        }
        continue;
      }
      const isBuiltin = record.tag === Tag.Builtin || (record.tag as Tag) === Tag.Bun || (record.tag as Tag) === Tag.Runtime;
      const isBareImport =
        locIsEmpty(storeRefAsPtr<Pinned<Import>>(st)!.starNameLoc) &&
        storeRefAsPtr<Pinned<Import>>(st)!.items.length === 0 &&
        storeRefAsPtr<Pinned<Import>>(st)!.defaultName === null;
      if (isBuiltin) {
        if (!isBareImport) {
          // hmr.importBuiltin('...') or hmr.require('bun:wrap')
          const target = Expr.init(
            pinned(
              new Dot(
                /* target */ hmrApiId,
                /* name */ record.tag === Tag.Runtime ? letters("require") : letters("builtin"),
                stmt.loc,
                /* optionalChain */ null,
                /* canBeRemovedIfUnused */ false,
                /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
                /* isImportPropertyUse */ false,
              ),
            ),
            stmt.loc,
            ownIntoDataStore,
          );
          const args = pinned(
            vecFromSlice([
              Expr.init(
                pinned(
                  new EString(
                    /* data */ record.tag === Tag.Runtime ? letters("bun:wrap") : record.path.pretty,
                    /* next */ null,
                    /* end */ null,
                    /* ropeLen */ 0,
                    /* preferTemplate */ false,
                    /* isUtf16 */ false,
                    /* tomlDatetime */ null,
                  ),
                ),
                record.range.loc,
                ownIntoDataStore,
              ),
            ]),
          );
          const call = Expr.init(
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
            stmt.loc,
            ownIntoDataStore,
          );
          // var namespace = ...;
          // remove a tdz
          const decls = pinned(
            vecFromSlice_Decl([
              pinned(
                new Decl(
                  Binding.alloc(
                    pinned(new Identifier(storeRefAsPtr<Pinned<Import>>(st)!.namespaceRef)),
                    locToNullable(storeRefAsPtr<Pinned<Import>>(st)!.starNameLoc) ?? stmt.loc,
                  ),
                  call,
                ),
              ),
            ]),
          );
          stmts.insideWrapperPrefix.appendNonDependency(
            Stmt.alloc(pinned(new Local(Kind.KVar, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), stmt.loc),
          );
        }
      } else {
        const loc = locToNullable(storeRefAsPtr<Pinned<Import>>(st)!.starNameLoc) ?? stmt.loc;
        if (isBareImport) {
          esmDecls.push(pinned(new ArrayBinding(new Binding(LOC_EMPTY, { kind: BKind.BMissing, value: new Missing() }), null)));
          esmCallbacks.push(Expr.init(Arrow.NOOPRETURNUNDEFINED(), LOC_EMPTY, ownIntoDataStore));
        } else {
          const binding = Binding.alloc(pinned(new Identifier(storeRefAsPtr<Pinned<Import>>(st)!.namespaceRef)), loc);
          esmDecls.push(pinned(new ArrayBinding(binding, null)));
          const binding2 = Binding.alloc(pinned(new Identifier(ast.moduleRef)), LOC_EMPTY);
          const arrowArgs: Lasting<Pinned<Arg>[]> = [
            alloc2(
              pinned(
                new Arg(/* tsDecorators */ [], binding2, /* default_ */ null, /* isTypescriptCtorField */ false, {
                  kind: MetadataKind.MNone,
                }),
              ),
            ),
          ];
          const body = FnBody.initReturnExpr(
            Expr.init(
              pinned(
                new Binary(
                  Expr.initIdentifier(storeRefAsPtr<Pinned<Import>>(st)!.namespaceRef, LOC_EMPTY),
                  Expr.initIdentifier(ast.moduleRef, LOC_EMPTY),
                  Code.BinAssign,
                ),
              ),
              LOC_EMPTY,
              ownIntoDataStore,
            ),
          );
          esmCallbacks.push(
            Expr.init(
              pinned(
                new Arrow(
                  arrowArgs,
                  body,
                  /* isAsync */ false,
                  /* hasRestArg */ false,
                  /* preferExpr */ true,
                  /* hasReactHooksSuppression */ false,
                ),
              ),
              LOC_EMPTY,
              ownIntoDataStore,
            ),
          );
        }
        stmts.append(StmtListWhich.OutsideWrapperPrefix, stmt);
      }
    } else {
      stmts.append(StmtListWhich.InsideWrapperSuffix, stmt);
    }
  }
  if (esmDecls.length > 0) {
    // var ...;
    // remove a tdz
    const decls = pinned(
      vecFromSlice_Decl([
        pinned(
          new Decl(
            Binding.alloc(pinned(new BArray(babyVecIntoBumpSliceMut(esmDecls), false, true)), LOC_EMPTY),
            Expr.init(
              pinned(
                new Dot(
                  /* target */ hmrApiId,
                  /* name */ letters("imports"),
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
          ),
        ),
      ]),
    );
    stmts.insideWrapperPrefix.appendNonDependency(
      Stmt.alloc(pinned(new Local(Kind.KVar, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), LOC_EMPTY),
    );
    // hmr.onUpdate = [ ... ];
    // Capture len before moving `esmCallbacks` (borrowck).
    const callbacksLen = esmCallbacks.length;
    const left = Expr.init(
      pinned(
        new Dot(
          /* target */ hmrApiId,
          /* name */ letters("updateImport"),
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
    const items = pinned(vecFromIter<Expr, Pinned<Vec<Expr>>>(esmCallbacks));
    const isSingleLine = callbacksLen <= 2;
    const right = Expr.init(
      new EArray(
        items.moved(),
        /* commaAfterSpread */ LOC_EMPTY,
        isSingleLine,
        /* isParenthesized */ false,
        /* wasOriginallyMacro */ false,
        /* closeBracketLoc */ LOC_EMPTY,
      ),
      LOC_EMPTY,
      ownIntoDataStore,
    );
    const value = Expr.init(pinned(new Binary(left, right, Code.BinAssign)), LOC_EMPTY, ownIntoDataStore);
    stmts.insideWrapperPrefix.appendNonDependency(Stmt.alloc(pinned(new SExpr(value, false)), LOC_EMPTY));
  }
}
