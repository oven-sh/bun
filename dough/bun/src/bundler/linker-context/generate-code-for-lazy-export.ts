"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { NOTHING } from "../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../rust/core.ts";
import { displayed } from "../../../rust/formatting.ts";
import { boxed } from "../../../rust/pointers.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { letters } from "dough";
import { Identifier } from "../../ast/b.ts";
import { indexInit, indexPart } from "../../ast/base.ts";
import { Binding } from "../../ast/binding.ts";
import {
  type Call,
  CallUnwrap,
  Dot,
  EObject,
  EString,
  FlattenedKind,
  NameOfSymbol,
  Template,
  TemplateContentsKind,
  TemplatePart,
} from "../../ast/e.ts";
import { DataKind as AstExprDataKind, Expr } from "../../ast/expr.ts";
import { Decl, type Property } from "../../ast/g.ts";
import type { ImportRecord } from "../../ast/import-record.ts";
import type { Log, Source } from "../../ast/index.ts";
import { ExportsKind, LocRef, StmtOrExprKind, storeRefAsPtr } from "../../ast/nodes.ts";
import { ExportDefault, Kind, Local, LocalOrigin } from "../../ast/s.ts";
import { DataKind as AstStmtDataKind, Stmt } from "../../ast/stmt.ts";
import { handleOom } from "../../bun-core/global.ts";
import { isIdentifier } from "../../bun-core/string/identifier.ts";
import {
  multiArrayListItemsExportsKind,
  multiArrayListItemsExportsKindMut,
  multiArrayListItemsImportRecords,
  multiArrayListItemsModuleRef,
  multiArrayListItemsPartsMut,
  multiArrayListItemsSymbols,
} from "../bundled-ast.ts";
import { multiArrayListItemsSource } from "../graph.ts";
import type { LinkerContext } from "../linker-context.ts";
import { vecFromSlice_Decl, vecSlice } from "../../collections/vec-ext.ts";
import { ownIntoDataStore } from "../../common/traits.ts";
import { ComposesGraph, ComposesVisitor, ExportedNameKind } from "../../css/css-modules.ts";
import { type LocalEntry, type StyleSheet, cssRefInnerIndex } from "../../css/css-parser.ts";
import { allocSliceCopy2 } from "../../model/alloc/mimalloc-arena.ts";
import { Format } from "../../options-types/bundle-enums.ts";

class GenerateCodeForLazyExportGraphAsComposesGraph extends ComposesGraph {
  constructor(readonly it: Gc<Ref<Graph>>) {
    super();
  }

  stylesheet(a: u32): Pinned<StyleSheet> | null {
    return this.it.value.stylesheet(a);
  }

  source(a: u32): Pinned<Source> {
    return this.it.value.source(a);
  }

  importRecord(a: u32, b: u32): Pinned<ImportRecord> {
    return this.it.value.importRecord(a, b);
  }
}

export function generateCodeForLazyExport(this_: LinkerContext, log: Log, sourceIndex: u32): void {
  let exportsKind = multiArrayListItemsExportsKind(this_.graph.ast)[sourceIndex];
  // The dev server's module format represents lazy-export modules (JSON,
  // TOML, CSS modules, ...) as CommonJS modules evaluated by the HMR
  // runtime, so always generate the `module.exports = ...` form below.
  // The ESM form would synthesize `export` parts that
  // `printDevServerModule` cannot represent.
  if (this_.options.outputFormat === Format.InternalBakeDev && exportsKind !== ExportsKind.Cjs) {
    exportsKind = ExportsKind.Cjs;
    multiArrayListItemsExportsKindMut(this_.graph.ast)[sourceIndex] = exportsKind as ExportsKind;
  }
  const part = multiArrayListItemsPartsMut(this_.graph.ast)[sourceIndex].room[1];
  const stmts = part.stmts;
  if (stmts.length === 0) unreachable();
  if (exportsKind !== ExportsKind.Cjs) part.stmts = [];
  const allSources = multiArrayListItemsSource(this_.bundle.graph.inputFiles);
  const allCssAsts = this_.bundle.graph.cssAsts;
  const maybeCssAst = sourceIndex < allCssAsts.length ? allCssAsts.room[sourceIndex] : null;
  const moduleRef = multiArrayListItemsModuleRef(this_.graph.ast)[sourceIndex];
  // Handle css modules
  //
  // --- original comment from esbuild ---
  // If this JavaScript file is a stub from a CSS file, populate the exports of
  // this JavaScript stub with the local names from that CSS file. This is done
  // now instead of earlier because we need the whole bundle to be present.
  if (maybeCssAst !== null) {
    const stmt = stmts[0];
    if (stmt.data.kind !== AstStmtDataKind.SLazyExport) unreachable();
    if (maybeCssAst.localScope.inner.count() !== 0) {
      const exports = EObject.default2();
      const symbols = multiArrayListItemsSymbols(this_.graph.ast)[sourceIndex];
      const graph = new Graph(multiArrayListItemsImportRecords(this_.graph.ast), allCssAsts, allSources);
      const visitor = pinned(ComposesVisitor.new(new GenerateCodeForLazyExportGraphAsComposesGraph(boxed(graph))));
      for (const entry of maybeCssAst.localScope.inner.getValues<Pinned<LocalEntry>, Vec<Pinned<LocalEntry>>, Pinned<LocalEntry>>()) {
        const ref_ = entry.ref_;
        const names = visitor.exportedNames(maybeCssAst, ref_, sourceIndex, log);
        let value: Expr;
        if (names.length === 1) {
          const name = names[0];
          const expr =
            name.kind === ExportedNameKind.Local
              ? Expr.init(new NameOfSymbol(name.value, false), stmt.loc, ownIntoDataStore)
              : Expr.init(pinned(EString.init(name.value)), stmt.loc, ownIntoDataStore);
          value = expr;
        } else {
          // Move the parts into the linker arena
          // (freed when the linker arena drops).
          const vec = pinned(new Vec<Pinned<TemplatePart>>());
          vec.reserve(names.length);
          for (let i = 0; i < names.length; i++) {
            const tail = i + 1 === names.length ? NOTHING : letters(" ");
            const name = names[i];
            const expr =
              name.kind === ExportedNameKind.Local
                ? Expr.init(new NameOfSymbol(name.value, false), stmt.loc, ownIntoDataStore)
                : Expr.init(pinned(EString.init(name.value)), stmt.loc, ownIntoDataStore);
            vec.push(new TemplatePart(expr, stmt.loc, { kind: TemplateContentsKind.Cooked, value: pinned(EString.init(tail)) }));
          }
          const partsSlice = vec.all();
          value = Expr.init(
            pinned(new Template(null, partsSlice, { kind: TemplateContentsKind.Cooked, value: pinned(EString.init(NOTHING)) })),
            stmt.loc,
            ownIntoDataStore,
          );
        }
        // `Symbol.originalName: StoreStr` — arena-owned for the link pass.
        const key = symbols.room[cssRefInnerIndex(ref_)].originalName;
        exports.put(key, value);
      }
      const data = stmts[0].data;
      if (data.kind === AstStmtDataKind.SLazyExport) {
        const slot = data.value;
        // `StoreRef<ExprData>` is a Copy `NonNull` — write through the pointer.
        slot.value = Expr.init(exports, stmt.loc, ownIntoDataStore).data;
      }
    }
  }
  const stmt = stmts[0];
  const data = stmt.data;
  if (data.kind !== AstStmtDataKind.SLazyExport) unreachable();
  const lazy = data.value;
  const expr = new Expr(stmt.loc, lazy.value);
  // `require(<asset>)` prints as the runtime's `__require` outside CommonJS
  // output, so the part that holds the call must import it.
  const exprData = expr.data;
  const x =
    exprData.kind === AstExprDataKind.ECall &&
    storeRefAsPtr<Pinned<Call>>(exprData.value)!.target.data.kind === AstExprDataKind.ERequireCallTarget;
  const callsRuntimeRequire = x && this_.options.outputFormat !== Format.Cjs;
  if (exportsKind === ExportsKind.Cjs) {
    const next = Stmt.assign(
      Expr.init(
        pinned(
          new Dot(
            /* target */ Expr.initIdentifier(moduleRef, stmt.loc),
            /* name */ letters("exports"),
            stmt.loc,
            /* optionalChain */ null,
            /* canBeRemovedIfUnused */ false,
            /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
            /* isImportPropertyUse */ false,
          ),
        ),
        stmt.loc,
        ownIntoDataStore,
      ),
      expr,
    );
    stmts[0] = next;
    this_.graph.generateSymbolImportAndUse(sourceIndex, 0, moduleRef, 1, indexInit<u32>(sourceIndex));
    if (callsRuntimeRequire) this_.graph.generateRuntimeSymbolImportAndUse(sourceIndex, indexPart(1), letters("__require"), 1);
  } else {
    // Otherwise, generate ES6 export statements. These are added as additional
    // parts so they can be tree shaken individually.
    const data = expr.data;
    if (data.kind === AstExprDataKind.EObject) {
      const eObject = data.value;
      for (const property of vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(storeRefAsPtr<EObject>(eObject)!.properties)) {
        const key = property.key;
        if (key === null) continue;
        const data = key.data;
        if (data.kind !== AstExprDataKind.EString) continue;
        const keyStr = data.value;
        const value = property.value;
        if (value === null) continue;
        if (
          storeRefAsPtr<Pinned<EString>>(keyStr)!.eqlComptime(letters("default")) ||
          storeRefAsPtr<Pinned<EString>>(keyStr)!.eqlComptime(letters("__esModule"))
        )
          continue;
        const flattened = storeRefAsPtr<Pinned<EString>>(keyStr)!.flattened();
        const x = flattened.kind === FlattenedKind.Borrowed ? flattened.value : flattened.value;
        const name = handleOom(x.string());
        // TODO: support non-identifier names
        if (!isIdentifier(name)) continue;
        // This initializes the generated variable with a copy of the property
        // value, which is INCORRECT for values that are objects/arrays because
        // they will have separate object identity. This is fixed up later in
        // "generateCodeForFileInChunkJS" by changing the object literal to
        // reference this generated variable instead.
        //
        // Changing the object literal is deferred until that point instead of
        // doing it now because we only want to do this for top-level variables
        // that actually end up being used, and we don't know which ones will
        // end up actually being used at this point (since import binding hasn't
        // happened yet). So we need to wait until after tree shaking happens.
        const generated = this_.generateNamedExportInFile(sourceIndex, moduleRef, name, name);
        const decls = pinned(vecFromSlice_Decl([new Decl(Binding.alloc(pinned(new Identifier(generated[0])), expr.loc), value)]));
        const stmts: Lasting<Stmt[]> = [
          Stmt.alloc(pinned(new Local(Kind.KVar, decls.moved(), /* isExport */ true, LocalOrigin.Normal)), key.loc),
        ];
        const newStmts = vecOf(stmts).all();
        const parts = multiArrayListItemsPartsMut(this_.graph.ast)[sourceIndex].all();
        parts[generated[1]].stmts = newStmts;
      }
    }
    const nameBuf = pinned(new Buf());
    nameBuf.addText(displayed(allSources[sourceIndex].fmtIdentifier()));
    nameBuf.addShort(0x746c75616665645fn, 8);
    const name = allocSliceCopy2(nameBuf.bytes());
    const generated = this_.generateNamedExportInFile(sourceIndex, moduleRef, name, letters("default"));
    const stmts: Lasting<Stmt[]> = [
      Stmt.alloc(pinned(new ExportDefault(new LocRef(stmt.loc, generated[0]), { kind: StmtOrExprKind.Expr, value: expr })), stmt.loc),
    ];
    const newStmts = vecOf(stmts).all();
    const parts = multiArrayListItemsPartsMut(this_.graph.ast)[sourceIndex].all();
    parts[generated[1]].stmts = newStmts;
    if (callsRuntimeRequire) this_.graph.generateRuntimeSymbolImportAndUse(sourceIndex, indexPart(generated[1]), letters("__require"), 1);
  }
}

class Graph implements Value {
  constructor(
    readonly allImportRecords: Lasting<Pinned<Vec<Pinned<ImportRecord>>>[]>,
    readonly allCssAsts: Pinned<Vec<Pinned<StyleSheet> | null>>,
    readonly allSources: Lasting<Pinned<Source>[]>,
  ) {}

  stylesheet(idx: u32): Pinned<StyleSheet> | null {
    "use inline";
    return idx < this.allCssAsts.length ? this.allCssAsts.room[idx] : null;
  }

  source(idx: u32): Pinned<Source> {
    return this.allSources[idx];
  }

  importRecord(idx: u32, importRecordIdx: u32): Pinned<ImportRecord> {
    return this.allImportRecords[idx].room[importRecordIdx];
  }
}
