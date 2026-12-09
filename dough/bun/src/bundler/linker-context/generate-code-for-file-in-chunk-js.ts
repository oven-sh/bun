"use on demand";
"use among threads";
import { isText } from "../../../rust/bytes.ts";
import { caught, unreachable } from "../../../rust/core.ts";
import { Vec, pinned, roomy } from "../../../rust/vec.ts";
import { addressOfBytes, letters, subarray } from "dough";
import { BKind, BObject, Identifier as AstBIdentifier, Property as AstBProperty } from "../../ast/b.ts";
import { INDEX_INVALID, indexIsRuntime } from "../../ast/base.ts";
import { Binding } from "../../ast/binding.ts";
import {
  Arrow,
  Call,
  CallKind,
  CallUnwrap,
  EFunction,
  EObject,
  type EString,
  FlattenedKind,
  type Identifier as AstEIdentifier,
} from "../../ast/e.ts";
import { type Data as AstExprData, DataKind as AstExprDataKind, EXPR_EMPTY, Expr, identifierIntoDataStore } from "../../ast/expr.ts";
import { Arg, Decl, Fn, FnBody, Property as AstGProperty, PropertyKind } from "../../ast/g.ts";
import { type AstRef, FUNCTION_NONE, LOC_EMPTY, type Loc, PROPERTY_NONE, REF_NONE, Source, refIsEmpty } from "../../ast/index.ts";
import { NAMESPACE_EXPORT_PART_INDEX, StmtOrExprKind, storeRefAsPtr, storeRefFromBump, storeRefGet } from "../../ast/nodes.ts";
import { type Class as AstSClass, ExportDefault, Kind, Local, LocalOrigin, kindIsUsing } from "../../ast/s.ts";
import { DataKind as AstStmtDataKind, Stmt } from "../../ast/stmt.ts";
import type { AstSymbolMap } from "../../ast/symbol.ts";
import { MetadataKind } from "../../ast/ts.ts";
import { babyVecIntoBumpSlice, babyVecIntoBumpSliceMut } from "../../bun-alloc/mimalloc-arena.ts";
import { boundedArrayAlignedDefault } from "../../bun-core/bounded-array.ts";
import { handleOom, handleOom_PathBundlerErrorError } from "../../bun-core/global.ts";
import { isIdentifier } from "../../bun-core/string/identifier.ts";
import { type PartRange, WrapKind, genericPathWithPrettyInitialized } from "../bundle-v2.ts";
import {
  BundledAst,
  FLAGS_HAS_LAZY_EXPORT,
  FLAGS_USES_EXPORTS_REF,
  FLAGS_USES_MODULE_REF,
  multiArrayListItemsParts,
} from "../bundled-ast.ts";
import type { Chunk } from "../chunk.ts";
import { ThrownBundlerErrorError, errorFromBundlerErrorError } from "../error.ts";
import { multiArrayListItemsSource } from "../graph.ts";
import { type LinkerContext, type StmtList, StmtListWhich } from "../linker-context.ts";
import { convertStmtsForChunk } from "./convert-stmts-for-chunk.ts";
import { convertStmtsForChunkForDevServer } from "./convert-stmts-for-chunk-for-dev-server.ts";
import { multiArrayListItemsFlags, multiArrayListItemsResolvedExports, multiArrayListItemsWrapperPartIndex } from "../linker-graph.ts";
import { autoBitSetIsSet } from "../../collections/bit-set.ts";
import {
  vecAppendSliceAssumeCapacity_Decl,
  vecAppendSlice_Decl,
  vecFromArenaSlice2,
  vecFromSlice,
  vecFromSlice_Decl,
  vecInitCapacity,
  vecSlice,
  vecSliceMut,
} from "../../collections/vec-ext.ts";
import { OF_TEXT_TABLE } from "../../common/tables.ts";
import { ownIntoDataStore } from "../../common/traits.ts";
import { type BufferWriter, type ModuleInfo, type PrintResult, PrintResultKind, PrintResultSuccess } from "../../js-printer/index.ts";
import type { Renamer } from "../../js-printer/renamer.ts";
import { vecFromIter2 } from "../../model/alloc/ast-alloc.ts";
import { CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { allocSliceCopy_Arg } from "../../model/alloc/mimalloc-arena.ts";
import { truncate } from "../../model/ast/nodes.ts";
import { Format, formatIsAlwaysStrictMode } from "../../options-types/bundle-enums.ts";
import type { Path } from "../../paths/index.ts";
import { FileSystem } from "../../resolver/index.ts";

/** For the file that the thread is printing */
let rowHere: PerThread<Pinned<BundledAst> | null> = null;

export function generateCodeForFileInChunkJs(
  c: LinkerContext,
  writer: Pinned<BufferWriter>,
  r: Renamer,
  chunk: Pinned<Chunk>,
  partRange: PartRange,
  toCommonJsRef: AstRef,
  toEsmRef: AstRef,
  runtimeRequireRef: AstRef | null,
  stmts: Pinned<StmtList>,
  moduleInfo: Pinned<ModuleInfo> | null,
): PrintResult {
  const sourceIndex = partRange.sourceIndex;
  const sourceRef = multiArrayListItemsSource(c.bundle.graph.inputFiles)[sourceIndex];
  const parts = subarray(multiArrayListItemsParts(c.graph.ast)[sourceIndex].room, partRange.partIndexBegin, partRange.partIndexEnd);
  const flags = pinned(multiArrayListItemsFlags(c.graph.meta)[sourceIndex].copy());
  const wrapperPartIndex = flags.wrap !== WrapKind.None ? multiArrayListItemsWrapperPartIndex(c.graph.meta)[sourceIndex] : INDEX_INVALID;
  // referencing everything by array makes the code a lot more annoying :(
  //
  // `MultiArrayList.get` returns `ManuallyDrop<BundledAst>` — the
  // storage retains ownership of every Drop field (`parts`, `symbols`,
  // `namedImports`, …). The local `flags` mutation below is intentional and
  // stays scoped to this read view.
  const ast = (rowHere ??= pinned(BundledAst.emptyIn()));
  ast.become(
    new BundledAst(
      c.graph.ast.approximateNewlineCount.room[sourceIndex],
      c.graph.ast.nestedScopeSlotCounts.room[sourceIndex],
      c.graph.ast.exportsKind.room[sourceIndex],
      c.graph.ast.moduleType.room[sourceIndex],
      c.graph.ast.importRecords.room[sourceIndex].moved(),
      c.graph.ast.hashbang.room[sourceIndex],
      c.graph.ast.directives.room[sourceIndex],
      c.graph.ast.exportDefaultAliasOfImport.room[sourceIndex],
      c.graph.ast.parts.room[sourceIndex].moved(),
      c.graph.ast.urlForCss.room[sourceIndex],
      c.graph.ast.symbols.room[sourceIndex].moved(),
      c.graph.ast.moduleScope.room[sourceIndex].moved(),
      c.graph.ast.charFreq.room[sourceIndex],
      c.graph.ast.exportsRef.room[sourceIndex],
      c.graph.ast.moduleRef.room[sourceIndex],
      c.graph.ast.wrapperRef.room[sourceIndex],
      c.graph.ast.topLevelAwaitKeyword.room[sourceIndex],
      c.graph.ast.tlaCheck.room[sourceIndex],
      c.graph.ast.namedImports.room[sourceIndex].moved(),
      c.graph.ast.namedExports.room[sourceIndex].moved(),
      c.graph.ast.exportStarImportRecords.room[sourceIndex].moved(),
      c.graph.ast.dynamicImportAliases.room[sourceIndex].moved(),
      c.graph.ast.topLevelSymbolsToParts.room[sourceIndex].moved(),
      c.graph.ast.scopeUses.room[sourceIndex],
      c.graph.ast.commonjsNamedExports.room[sourceIndex].moved(),
      c.graph.ast.redirectImportRecordIndex.room[sourceIndex],
      c.graph.ast.target.room[sourceIndex],
      c.graph.ast.tsEnums.room[sourceIndex].moved(),
      c.graph.ast.flags.room[sourceIndex],
    ),
  );
  // For HMR, part generation is entirely special cased.
  // - export wrapping is already done.
  // - imports are split from the main code.
  // - one part range per file
  if (c.options.outputFormat === Format.InternalBakeDev) {
    if (!indexIsRuntime(partRange.sourceIndex)) {
      const hmrApiRef = ast.wrapperRef;
      // The prologue of the module is the prologue of its closure.
      for (const directive of ast.directives) stmts.insideWrapperPrefix.appendDirective(directive);
      for (const part of parts) {
        const partStmts = part.stmts;
        convertStmtsForChunkForDevServer(c, stmts, partStmts, ast);
      }
      const mainStmtsLen = stmts.insideWrapperPrefix.stmts.length + stmts.insideWrapperSuffix.length;
      const allStmtsLen = mainStmtsLen + stmts.outsideWrapperPrefix.length + 1;
      stmts.allStmts.reserve(allStmtsLen);
      stmts.allStmts.add(stmts.insideWrapperPrefix.stmts.all());
      stmts.allStmts.add(stmts.insideWrapperSuffix.all());
      const inner = subarray(stmts.allStmts.room, 0, mainStmtsLen);
      const clousureArgs = boundedArrayAlignedDefault<Pinned<Arg>, 3>(3);
      const binding = Binding.alloc(pinned(new AstBIdentifier(hmrApiRef)), LOC_EMPTY);
      clousureArgs.appendAssumeCapacityArg(
        new Arg(/* tsDecorators */ [], binding, /* default_ */ null, /* isTypescriptCtorField */ false, { kind: MetadataKind.MNone }),
      );
      if ((ast.flags & (FLAGS_USES_MODULE_REF | FLAGS_USES_EXPORTS_REF)) !== 0) {
        const binding = Binding.alloc(pinned(new AstBIdentifier(ast.moduleRef)), LOC_EMPTY);
        clousureArgs.appendAssumeCapacityArg(
          new Arg(/* tsDecorators */ [], binding, /* default_ */ null, /* isTypescriptCtorField */ false, { kind: MetadataKind.MNone }),
        );
        const binding2 = Binding.alloc(pinned(new AstBIdentifier(ast.exportsRef)), LOC_EMPTY);
        clousureArgs.appendAssumeCapacityArg(
          new Arg(/* tsDecorators */ [], binding2, /* default_ */ null, /* isTypescriptCtorField */ false, { kind: MetadataKind.MNone }),
        );
      }
      const dupArgs = allocSliceCopy_Arg(clousureArgs.constSlice());
      stmts.allStmts.push(
        Stmt.allocateExpr(
          Expr.init(
            pinned(
              new EFunction(
                new Fn(
                  /* name */ null,
                  /* openParensLoc */ LOC_EMPTY,
                  dupArgs,
                  new FnBody(LOC_EMPTY, inner),
                  /* argumentsRef */ REF_NONE,
                  /* flags */ FUNCTION_NONE,
                  /* returnTsMetadata */ { kind: MetadataKind.MNone },
                ),
              ),
            ),
            LOC_EMPTY,
            ownIntoDataStore,
          ),
        ),
      );
      stmts.allStmts.add(stmts.outsideWrapperPrefix.all());
      ast.flags |= FLAGS_USES_MODULE_REF;
      let sourceStorage: Pinned<Source>;
      // TODO: there is a weird edge case where the pretty path is not computed
      // it does not reproduce when debugging.
      // `Source` is not `Clone`
      // (its `Cow` fields would deep-copy `Owned` data); instead, build a
      // borrowed-field shadow only when the path needs fixing.
      let source: Pinned<Source>;
      if (addressOfBytes(sourceRef.path.text) === addressOfBytes(sourceRef.path.pretty)) {
        const topLevelDir = FileSystem.get().topLevelDir();
        const newPath = handleOom_PathBundlerErrorError(
          caught(
            (): Pinned<Path> => genericPathWithPrettyInitialized(sourceRef.path, c.options.target, topLevelDir),
            ThrownBundlerErrorError,
          ),
        );
        sourceStorage = new Source(
          newPath.copy(),
          { kind: CowKind.Borrowed, value: cowDeref_U8s(sourceRef.contents) },
          { kind: CowKind.Borrowed, value: cowDeref_U8s(sourceRef.identifierName) },
          sourceRef.index,
        );
        source = sourceStorage;
      } else {
        source = sourceRef;
      }
      return c.printCodeForFileInChunkJs(
        r,
        writer,
        subarray(stmts.allStmts.room, mainStmtsLen, stmts.allStmts.length),
        ast,
        flags,
        REF_NONE,
        REF_NONE,
        null,
        partRange.sourceIndex,
        source,
        moduleInfo,
      );
    }
  }
  let needsWrapper: boolean = false;
  const namespaceExportPartIndex = NAMESPACE_EXPORT_PART_INDEX;
  stmts.reset();
  let partIndexForLazyDefaultExport: u32;
  block: {
    if ((ast.flags & FLAGS_HAS_LAZY_EXPORT) === FLAGS_HAS_LAZY_EXPORT) {
      const default_ = multiArrayListItemsResolvedExports(c.graph.meta)[sourceIndex].get(letters("default"));
      if (default_ !== null) {
        partIndexForLazyDefaultExport = c.graph.topLevelSymbolToParts(sourceIndex, default_.data.importRef)[0];
        // this is from `bun build --format=internal_bake_dev`
        break block;
      }
    }
    partIndexForLazyDefaultExport = 0xffffffff;
  }
  const outputFormat = c.options.outputFormat;
  // The top-level directives must come first (the non-wrapped case is handled
  // by the chunk generation code, although only for the entry point of this
  // chunk). An ES module without a wrapper symbol prints no closure to hold them.
  if (flags.wrap !== WrapKind.None && !chunk.isEntryPointFile(sourceIndex) && !refIsEmpty(ast.wrapperRef)) {
    for (const directive of ast.directives) {
      // Every ES module is already in strict mode
      if (
        formatIsAlwaysStrictMode(outputFormat) &&
        directive.data.kind === AstStmtDataKind.SDirective &&
        isText(directive.data.value.value.value, "use strict")
      )
        continue;
      stmts.insideWrapperPrefix.appendDirective(directive);
    }
  }
  const partsLive = c.graph.partsLive.room[sourceIndex];
  if (
    namespaceExportPartIndex >= partRange.partIndexBegin &&
    namespaceExportPartIndex < partRange.partIndexEnd &&
    autoBitSetIsSet(partsLive, namespaceExportPartIndex)
  ) {
    let nsPartStmts = parts[namespaceExportPartIndex].stmts;
    // Step 5 ends this part of a CommonJS entry point with
    // `module.exports = __toCommonJS(exports)`. Only the chunk of that entry point runs it.
    if (
      outputFormat === Format.Cjs &&
      flags.forceIncludeExportsForEntryPoint &&
      !chunk.isEntryPointFile(sourceIndex) &&
      nsPartStmts.length > 0
    ) {
      const rest = subarray(nsPartStmts, 0, nsPartStmts.length - 1);
      nsPartStmts = rest;
    }
    let result: true | ThrownBundlerErrorError;
    try {
      convertStmtsForChunk(c, sourceIndex, stmts, nsPartStmts, chunk, flags.wrap, ast);
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownBundlerErrorError)) throw e;
      result = e;
    }
    if (result instanceof ThrownBundlerErrorError) {
      const err = result.error;
      return { kind: PrintResultKind.Err, value: errorFromBundlerErrorError(err) };
    }
    if (flags.wrap === WrapKind.Esm) {
      // Borrowck: `appendSlice` borrows `stmts` mutably while
      // also reading from a sibling field.
      const suffix = pinned(stmts.insideWrapperSuffix.taken());
      stmts.appendSlice(StmtListWhich.OutsideWrapperPrefix, suffix.all());
      stmts.insideWrapperSuffix.become(suffix);
    } else {
      const suffix = pinned(stmts.insideWrapperSuffix.taken());
      stmts.insideWrapperPrefix.appendNonDependencySlice(suffix.all());
      stmts.insideWrapperSuffix.become(suffix);
    }
    stmts.insideWrapperSuffix.length = 0;
  }
  // Add all other parts in this chunk
  for (let index_ = 0; index_ < parts.length; index_++) {
    const part = parts[index_];
    const index = (partRange.partIndexBegin + (index_ >>> 0)) >>> 0;
    if (!autoBitSetIsSet(partsLive, index)) continue;
    if (index === namespaceExportPartIndex) continue;
    if (index === wrapperPartIndex) {
      // Skip the wrapper part because we already handled it above
      needsWrapper = true;
      // Skip the part if it's not in this chunk
      // Skip the namespace export part because we already handled it above
      continue;
    }
    let singleStmtsList: [Stmt] = [Stmt.empty()];
    let partStmts = part.stmts;
    // If this could be a JSON or TOML file that exports a top-level object literal, go
    // over the non-default top-level properties that ended up being imported
    // and substitute references to them into the main top-level object literal.
    // So this JSON file:
    //
    //   {
    //     "foo": [1, 2, 3],
    //     "bar": [4, 5, 6],
    //   }
    //
    // is initially compiled into this:
    //
    //   export var foo = [1, 2, 3];
    //   export var bar = [4, 5, 6];
    //   export default {
    //     foo: [1, 2, 3],
    //     bar: [4, 5, 6],
    //   };
    //
    // But we turn it into this if both "foo" and "default" are imported:
    //
    //   export var foo = [1, 2, 3];
    //   export default {
    //     foo,
    //     bar: [4, 5, 6],
    //   };
    //
    if (index === partIndexForLazyDefaultExport) {
      const stmt = partStmts[0];
      const data = stmt.data;
      if (data.kind !== AstStmtDataKind.SExportDefault) unreachable();
      const defaultExport = data.value;
      const x = storeRefAsPtr<Pinned<ExportDefault>>(defaultExport)!.value;
      if (x.kind !== StmtOrExprKind.Expr) unreachable();
      let defaultExpr = x.value;
      // Be careful: the top-level value in a JSON file is not necessarily an object
      const defaultExprData = defaultExpr.data;
      if (defaultExprData.kind === AstExprDataKind.EObject) {
        const eObject = defaultExprData.value;
        const newProperties = pinned(vecFromArenaSlice2(storeRefAsPtr<EObject>(eObject)!.properties.all()));
        const resolvedExports = multiArrayListItemsResolvedExports(c.graph.meta)[sourceIndex];
        // If any top-level properties ended up being imported directly, change
        // the property to just reference the corresponding variable instead
        for (const prop of vecSliceMut(newProperties)) {
          if (prop.key === null || prop.key.data.kind !== AstExprDataKind.EString || prop.value === null) continue;
          const data = prop.key.data as AstExprData;
          if (data.kind !== AstExprDataKind.EString) unreachable();
          const flattened = storeRefAsPtr<Pinned<EString>>(data.value)!.flattened();
          const x = flattened.kind === FlattenedKind.Borrowed ? flattened.value : flattened.value;
          const name = handleOom(x.string());
          if (isText(name, "default") || isText(name, "__esModule") || !isIdentifier(name)) continue;
          const exportData = resolvedExports.get(name);
          if (exportData !== null) {
            const exportRef = exportData.data.importRef;
            const partIdx = c.graph.topLevelSymbolToParts(sourceIndex, exportRef)[0];
            if (autoBitSetIsSet(partsLive, partIdx)) {
              const valueLoc = prop.value.loc;
              prop.become(
                new AstGProperty(
                  /* initializer */ null,
                  PropertyKind.Normal,
                  /* flags */ PROPERTY_NONE,
                  /* classStaticBlock */ null,
                  /* tsDecorators */ [],
                  prop.key,
                  Expr.initIdentifier(exportRef, valueLoc),
                  { kind: MetadataKind.MNone },
                ),
              );
            }
          }
        }
        defaultExpr = Expr.allocate(
          new EObject(
            newProperties.moved(),
            /* commaAfterSpread */ LOC_EMPTY,
            /* isSingleLine */ false,
            /* isParenthesized */ false,
            /* wasOriginallyMacro */ false,
            /* closeBraceLoc */ LOC_EMPTY,
          ),
          defaultExpr.loc,
        );
      }
      singleStmtsList = [
        Stmt.allocate(
          pinned(
            new ExportDefault(storeRefAsPtr<Pinned<ExportDefault>>(defaultExport)!.defaultName, {
              kind: StmtOrExprKind.Expr,
              value: defaultExpr,
            }),
          ),
          stmt.loc,
        ),
      ];
      partStmts = [singleStmtsList[0]];
    }
    let result: true | ThrownBundlerErrorError;
    try {
      convertStmtsForChunk(c, sourceIndex, stmts, partStmts, chunk, flags.wrap, ast);
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownBundlerErrorError)) throw e;
      result = e;
    }
    if (result instanceof ThrownBundlerErrorError) {
      const err = result.error;
      return { kind: PrintResultKind.Err, value: errorFromBundlerErrorError(err) };
    }
  }
  // Hoist all import statements before any normal statements. ES6 imports
  // are different than CommonJS imports. All modules imported via ES6 import
  // statements are evaluated before the module doing the importing is
  // evaluated (well, except for cyclic import scenarios). We need to preserve
  // these semantics even when modules imported via ES6 import statements end
  // up being CommonJS modules.
  stmts.allStmts.reserve(stmts.insideWrapperPrefix.stmts.length + stmts.insideWrapperSuffix.length);
  stmts.allStmts.add(stmts.insideWrapperPrefix.stmts.all());
  stmts.allStmts.add(stmts.insideWrapperSuffix.all());
  stmts.insideWrapperPrefix.reset();
  stmts.insideWrapperSuffix.length = 0;
  if (c.options.minifySyntax) mergeAdjacentLocalStmts(stmts.allStmts);
  let outStmts = stmts.allStmts.all();
  // Optionally wrap all statements in a closure
  if (needsWrapper) {
    const wrap = flags.wrap;
    if (wrap === WrapKind.Cjs) {
      // Only include the arguments that are actually used
      const args = pinned(roomy<Pinned<Arg>>((ast.flags & (FLAGS_USES_MODULE_REF | FLAGS_USES_EXPORTS_REF)) !== 0 ? 2 : 0));
      if ((ast.flags & (FLAGS_USES_MODULE_REF | FLAGS_USES_EXPORTS_REF)) !== 0) {
        const binding = Binding.alloc(pinned(new AstBIdentifier(ast.exportsRef)), LOC_EMPTY);
        args.push(
          new Arg(/* tsDecorators */ [], binding, /* default_ */ null, /* isTypescriptCtorField */ false, { kind: MetadataKind.MNone }),
        );
        if ((ast.flags & FLAGS_USES_MODULE_REF) === FLAGS_USES_MODULE_REF) {
          const binding = Binding.alloc(pinned(new AstBIdentifier(ast.moduleRef)), LOC_EMPTY);
          args.push(
            new Arg(/* tsDecorators */ [], binding, /* default_ */ null, /* isTypescriptCtorField */ false, { kind: MetadataKind.MNone }),
          );
        }
      }
      // TODO: variants of the runtime functions
      const bodyStmts = stmts.allStmts.all();
      // The wrapper must be a regular function, not an arrow, so that a
      // top-level `arguments` reference in the CommonJS body binds to the
      // wrapper's own `arguments` object (Node and esbuild both allow it).
      const all = babyVecIntoBumpSlice(args);
      const body = new FnBody(LOC_EMPTY, bodyStmts);
      const cjsArgs = pinned(
        vecFromSlice([
          Expr.init(
            pinned(
              new EFunction(
                new Fn(
                  /* name */ null,
                  /* openParensLoc */ LOC_EMPTY,
                  /* args */ all,
                  body,
                  /* argumentsRef */ REF_NONE,
                  /* flags */ FUNCTION_NONE,
                  /* returnTsMetadata */ { kind: MetadataKind.MNone },
                ),
              ),
            ),
            LOC_EMPTY,
            ownIntoDataStore,
          ),
        ]),
      );
      const commonjsWrapperDefinition = Expr.init(
        pinned(
          new Call(
            /* target */ Expr.init<AstEIdentifier>(c.cjsRuntimeRef, LOC_EMPTY, identifierIntoDataStore),
            cjsArgs.moved(),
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
      // "var require_foo = __commonJS(...);"
      const decls = pinned(
        vecFromSlice_Decl([new Decl(Binding.alloc(pinned(new AstBIdentifier(ast.wrapperRef)), LOC_EMPTY), commonjsWrapperDefinition)]),
      );
      stmts.append(
        StmtListWhich.OutsideWrapperPrefix,
        Stmt.alloc(pinned(new Local(Kind.KVar, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), LOC_EMPTY),
      );
    } else if (wrap === WrapKind.Esm) {
      // The wrapper only needs to be "async" if there is a transitive async
      // dependency. For correctness, we must not use "async" if the module
      // isn't async because then calling "require()" on that module would
      // swallow any exceptions thrown during module initialization.
      const isAsync = flags.isAsyncOrHasAsyncDependency;
      const hoist = pinned(new ExportHoist(new Vec<Pinned<Decl>>(), c.graph.symbols));
      let innerStmts = stmts.allStmts.all();
      // Hoist all top-level "var" and "function" declarations out of the closure
      let end: usize = 0;
      // Iterate by index since we mutate
      // `inner_stmts[end]` and call `stmts.append(...)` inside the loop.
      const stmtsEnd = stmts.allStmts.length;
      for (let i = 0; i < stmtsEnd; i++) {
        const stmt = stmts.allStmts.room[i];
        const data = stmt.data;
        let transformed: Stmt;
        switch (data.kind) {
          case AstStmtDataKind.SLocal: {
            const local = data.value;
            // "using" / "await using" declarations have disposal
            // side-effects tied to the scope they appear in, so
            // they must stay inside the closure rather than being
            // hoisted to `var` + assignment.
            if (kindIsUsing(storeRefAsPtr<Pinned<Local>>(local)!.kind)) {
              transformed = stmt;
            } else {
              // Convert the declarations to assignments
              let value = EXPR_EMPTY;
              for (const decl of vecSlice<Vec<Pinned<Decl>>, Pinned<Decl>>(storeRefAsPtr<Pinned<Local>>(local)!.decls)) {
                const initializer = decl.value;
                if (initializer !== null) {
                  // Keep in sync with `needsWrapperRef` in the parser.
                  if (initializer.canBeMoved() && decl.binding.data.kind === BKind.BIdentifier) {
                    // ie `const main = class { static main() {} }` => `var main = class { static main() {} }`
                    hoist.decls.push(new Decl(decl.binding, decl.value));
                  } else {
                    // A pattern runs getters or the iterator, so it stays inside the wrapper
                    // ie `var { append } = { append() {} }` => `var append; __esm(() => ({ append } = { append() {} }))`
                    const binding = Binding.toExpr(hoist.withoutBoundItems(decl.binding), hoist, exportHoistWrapIdentifier);
                    value = value.joinWithComma(Expr.assign(binding, initializer));
                  }
                } else {
                  Binding.toExpr(hoist.withoutBoundItems(decl.binding), hoist, exportHoistWrapIdentifier);
                }
              }
              if (value.isEmpty()) continue;
              transformed = Stmt.allocateExpr(value);
            }
            break;
          }
          case AstStmtDataKind.SFunction:
            stmts.append(StmtListWhich.OutsideWrapperPrefix, stmt);
            continue;
          case AstStmtDataKind.SClass: {
            const class_ = data.value;
            // `class` is `StoreRef<S.Class>` — an arena-owned pointer.
            // `&mut class.class` (via DerefMut) yields a `&mut G.Class` into arena
            // memory, so wrapping it in a StoreRef for `EClass` is sound.
            if (storeRefAsPtr<Pinned<AstSClass>>(class_)!.class_.canBeMoved()) {
              stmts.append(StmtListWhich.OutsideWrapperPrefix, stmt);
              continue;
            }
            const classNameLoc = storeRefAsPtr<Pinned<AstSClass>>(class_)!.class_.className!.loc;
            const classNameRef = storeRefAsPtr<Pinned<AstSClass>>(class_)!.class_.className!.ref_;
            const lhs = exportHoistWrapIdentifier(hoist, classNameLoc, classNameRef);
            const classRef = storeRefFromBump(storeRefAsPtr<Pinned<AstSClass>>(class_)!.class_);
            transformed = Stmt.allocateExpr(Expr.assign(lhs, new Expr(stmt.loc, { kind: AstExprDataKind.EClass, value: classRef })));
            break;
          }
          default:
            transformed = stmt;
        }
        // `innerStmts` aliases `stmts.allStmts.items` which is not
        // resized in this loop; `end <= i < len`.
        innerStmts[end] = transformed;
        end++;
      }
      innerStmts = truncate(innerStmts, end);
      if (hoist.decls.length !== 0) {
        const decls = pinned(vecFromIter2(pinned(hoist.decls.taken())));
        stmts.append(
          StmtListWhich.OutsideWrapperPrefix,
          Stmt.alloc(pinned(new Local(Kind.KVar, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), LOC_EMPTY),
        );
        hoist.decls.length = 0;
      }
      const innerLen = innerStmts.length;
      // js_parser's needsWrapperRef thought wrapper was not needed
      if (innerLen > 0) {
        // See the comment in needsWrapperRef for why the symbol
        // is sometimes not generated.
        // "__esm(() => { ... })"
        const esmArgs = pinned(
          vecFromSlice([
            Expr.init(
              pinned(
                new Arrow(
                  /* args */ [],
                  new FnBody(LOC_EMPTY, innerStmts),
                  isAsync,
                  /* hasRestArg */ false,
                  /* preferExpr */ false,
                  /* hasReactHooksSuppression */ false,
                ),
              ),
              LOC_EMPTY,
              ownIntoDataStore,
            ),
          ]),
        );
        // "var init_foo = __esm(...);"
        const value = Expr.init(
          pinned(
            new Call(
              /* target */ Expr.initIdentifier(c.esmRuntimeRef, LOC_EMPTY),
              esmArgs.moved(),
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
        const decls = pinned(vecFromSlice_Decl([new Decl(Binding.alloc(pinned(new AstBIdentifier(ast.wrapperRef)), LOC_EMPTY), value)]));
        stmts.append(
          StmtListWhich.OutsideWrapperPrefix,
          Stmt.alloc(pinned(new Local(Kind.KVar, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), LOC_EMPTY),
        );
      } else if (!refIsEmpty(ast.wrapperRef)) {
        // // If this fails, then there will be places we reference
        // // `init_foo` without it actually existing.
        // debug_assert!(ast.wrapper_ref.is_empty());
        // TODO: the edge case where we are wrong is when there
        // are references to other ESM modules, but those get
        // fully hoisted. The look like side effects, but they
        // are removed.
        //
        // It is too late to retroactively delete the
        // wrapper_ref, since printing has already begun.  The
        // most we can do to salvage the situation is to print
        // an empty arrow function.
        //
        // This is marked as a TODO, because this can be solved
        // via a count of external modules, decremented during
        // linking.
        const value = Expr.init(
          pinned(
            new Arrow(
              /* args */ [],
              new FnBody(LOC_EMPTY, innerStmts),
              isAsync,
              /* hasRestArg */ false,
              /* preferExpr */ false,
              /* hasReactHooksSuppression */ false,
            ),
          ),
          LOC_EMPTY,
          ownIntoDataStore,
        );
        const decls = pinned(vecFromSlice_Decl([new Decl(Binding.alloc(pinned(new AstBIdentifier(ast.wrapperRef)), LOC_EMPTY), value)]));
        stmts.append(
          StmtListWhich.OutsideWrapperPrefix,
          Stmt.alloc(pinned(new Local(Kind.KVar, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), LOC_EMPTY),
        );
      }
    }
    outStmts = stmts.outsideWrapperPrefix.all();
  }
  // `outStmts` aliases either `stmts.allStmts` or `stmts.outsideWrapperPrefix`,
  // both of which remain live for the rest of this function.
  if (outStmts.length === 0) return { kind: PrintResultKind.Result, value: new PrintResultSuccess(OF_TEXT_TABLE, null) };
  return c.printCodeForFileInChunkJs(
    r,
    writer,
    outStmts,
    ast,
    flags,
    toEsmRef,
    toCommonJsRef,
    runtimeRequireRef,
    partRange.sourceIndex,
    sourceRef,
    moduleInfo,
  );
}

class ExportHoist implements Value {
  constructor(
    readonly decls: Inline<Pinned<Vec<Pinned<Decl>>>>,
    readonly symbols: Pinned<AstSymbolMap>,
  ) {}

  /**
   * The pattern without the locals the linker bound to exports
   * (`const { a } = await import(…)`): assigning one would
   * overwrite the export.
   */
  withoutBoundItems(this: Pinned<ExportHoist>, binding: Binding): Binding {
    const data = binding.data;
    if (data.kind !== BKind.BObject) return binding;
    const object = data.value;
    const symbols = this.symbols;
    const properties = storeRefGet(object).properties;
    const found = properties.some(item => {
      const data = item.value.data;
      return data.kind === BKind.BIdentifier && symbols.getConst(storeRefGet(data.value).ref)?.isBoundImportItem() === true;
    });
    if (!found) return binding;
    const kept = pinned(roomy<Pinned<AstBProperty>>(properties.length));
    for (const property of properties) {
      const data = property.value.data;
      if (data.kind === BKind.BIdentifier && symbols.getConst(storeRefGet(data.value).ref)?.isBoundImportItem() === true) continue;
      kept.push(new AstBProperty(property.flags, property.key, property.value, property.defaultValue));
    }
    return Binding.alloc(
      pinned(new BObject(babyVecIntoBumpSliceMut(kept), storeRefGet(object).isSingleLine, storeRefGet(object).closeBraceLoc)),
      binding.loc,
    );
  }
}

function exportHoistWrapIdentifier(self: Pinned<ExportHoist>, loc: Loc, ref_: AstRef): Expr {
  self.decls.push(new Decl(Binding.alloc(pinned(new AstBIdentifier(ref_)), loc), null));
  return Expr.initIdentifier(ref_, loc);
}

function mergeAdjacentLocalStmts(stmts: Pinned<Vec<Stmt>>): void {
  if (stmts.length === 0) return;
  let didMergeWithPreviousLocal: boolean = false;
  let end: usize = 1;
  // Iterate by index because we read `stmts[i]`
  // and write `stmts[end - 1]` / `stmts[end]` in the same loop body.
  const stmtsEnd = stmts.length;
  for (let i = 1; i < stmtsEnd; i++) {
    const stmt = stmts.room[i];
    // Try to merge with the previous variable statement
    const data = stmt.data;
    if (data.kind === AstStmtDataKind.SLocal) {
      const after = data.value;
      const x = stmts.room[end - 1].data;
      if (x.kind === AstStmtDataKind.SLocal) {
        const before = x.value;
        // It must be the same kind of variable statement (i.e. let/var/const)
        if (storeRefAsPtr<Pinned<Local>>(before)!.canMergeWith(storeRefAsPtr<Pinned<Local>>(after)!)) {
          if (didMergeWithPreviousLocal) {
            // Avoid O(n^2) behavior for repeated variable declarations
            // Appending to this decls list is safe because did_merge_with_previous_local is true
            vecAppendSlice_Decl(
              storeRefAsPtr<Pinned<Local>>(before)!.decls,
              vecSlice<Vec<Pinned<Decl>>, Pinned<Decl>>(storeRefAsPtr<Pinned<Local>>(after)!.decls),
            );
          } else {
            // Append the declarations to the previous variable statement
            didMergeWithPreviousLocal = true;
            const clone = pinned(
              vecInitCapacity<Pinned<Decl>>(
                storeRefAsPtr<Pinned<Local>>(before)!.decls.length + storeRefAsPtr<Pinned<Local>>(after)!.decls.length,
              ),
            );
            vecAppendSliceAssumeCapacity_Decl(
              clone,
              vecSlice<Vec<Pinned<Decl>>, Pinned<Decl>>(storeRefAsPtr<Pinned<Local>>(before)!.decls),
            );
            vecAppendSliceAssumeCapacity_Decl(clone, vecSlice<Vec<Pinned<Decl>>, Pinned<Decl>>(storeRefAsPtr<Pinned<Local>>(after)!.decls));
            // we must clone instead of overwrite in-place incase the same S.Local is used across threads
            // https://github.com/oven-sh/bun/issues/2942
            const prevLoc = stmts.room[end - 1].loc;
            const isExport = storeRefAsPtr<Pinned<Local>>(before)!.isExport;
            const origin = storeRefAsPtr<Pinned<Local>>(before)!.origin;
            const kind = storeRefAsPtr<Pinned<Local>>(before)!.kind;
            const next = Stmt.allocate(pinned(new Local(kind, /* decls */ clone.moved(), isExport, origin)), prevLoc);
            stmts.room[end - 1] = next;
          }
          continue;
        }
      }
    }
    didMergeWithPreviousLocal = false;
    stmts.room[end] = stmt;
    end++;
  }
  stmts.truncate(end);
}
