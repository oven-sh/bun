import { ch, fixedOf, swap } from "dough";
import { Vec8, bytesOf, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { append, truncate, unreachable } from "../rust/core.ts";
import { BytesMap, IntMap } from "../rust/maps.ts";
import { madeFixed, shortened } from "../rust/rows.ts";
import { NO_REF, innerIndex, isEmptyRef, keyOfRef, refOrNull } from "./base/ref.ts";
import type { SymbolRef } from "./base/ref.ts";
import { Log } from "./base/log.ts";
import { DeclaredSymbolList, forEachTopLevel } from "./base/declared.ts";
import { RuntimeImports } from "./base/runtime-imports.ts";
import { Path } from "./base/path.ts";
import { Stmt, StmtTag } from "./ast-stmt.ts";
import type { StmtData } from "./ast-stmt.ts";
import { SymbolKind, followSymbols } from "./ast-symbol.ts";
import type { Use } from "./ast-symbol.ts";
import { OpCode } from "./ast-op.ts";
import { Target } from "./ast-target.ts";
import { ImportScanner } from "./scan-imports.ts";
import { MockApi } from "./lower-hoist-test-mocks.ts";
import {
  LocalKind,
  LocalOrigin,
  SClass,
  SExportClause,
  SExpr,
  SLocal,
  STry,
  localKindDefault,
  localKindIsUsing,
  localOriginIsCommonjsExport,
} from "./ast-s.ts";
import { Binding, BindingTag } from "./ast-binding.ts";
import { Arg, Class, Decl, Fn, FnBody, PropertyKind } from "./ast-g.ts";
import { ENUM_SET_FUNCTION_NONE, PropertyFlag, SOURCE_RANGE_NONE, Source } from "./ast.ts";
import type { Loc } from "./ast.ts";
import { Ast, CommonJSNamedExport, DynamicImportUse } from "./ast-result.ts";
import { EArray, EBinary, EFunction } from "./ast-e.ts";
import { EAwait } from "./ast-e-2.ts";
import { Expr, ExprTag } from "./ast-expr.ts";
import type { ExprData } from "./ast-expr.ts";
import { applyReplTransforms } from "./parser-repl-transforms.ts";
import { BIdentifier } from "./ast-b.ts";
import { Lexer } from "./parser-lexer.ts";
import { JSXImportSymbols, LOC_MODULE_SCOPE, OutputFormat, chaiImportsDefault } from "./parser-parser.ts";
import {
  AwaitOrYield,
  FnOnlyDataVisit,
  FnOrArrowDataParse,
  FnOrArrowDataVisit,
  JSXTransformType,
  Jest,
  MacroState,
  ScopeOrder,
  ThenCatchChain,
  jSXTransformTypeFromParseFlag,
} from "./parser-parser-2.ts";
import { WrapMode } from "./parser-parser-3.ts";
import { MetadataKind, TSMemberDataKind } from "./ast-ts.ts";
import type { TSMemberData } from "./ast-ts.ts";
import { P, RecentlyVisitedTSNamespace } from "./parser-p.ts";
import {
  newExprClass,
  newExprEArray,
  newExprEAwait,
  newExprEBinary,
  newExprEFunction,
  newExprEIdentifier,
  newExprENumber,
  registerDynamicImportItems,
} from "./parser-p-3.ts";
import { computeCharacterFrequency, recordAssignment, recordUsage, shouldUnwrapCommonJsToEsm, takeScopeUses } from "./parser-p-4.ts";
import { newSymbol } from "./parser-p-7.ts";
import { markCommonjsExportsThatIgnoreThis, useNamespaceForMethodCalls } from "./parser-p-8.ts";
import { callRuntime, pathPackageName } from "./parser-p-10.ts";
import { declareTempVar, generateTempRef } from "./parser-p-11.ts";
import { ParserOptions } from "./parse-entry.ts";
import {
  Catch,
  ClauseItem,
  ExportsKind,
  Finally,
  InlinedEnumValueDecodedKind,
  LocRef,
  NAMESPACE_EXPORT_PART_INDEX,
  NamedExport,
  NamedImport,
  Part,
  PropertyUse,
  emptyArenaStr,
  slotCountsDefault,
} from "./ast-nodes.ts";
import type { InlinedEnumValueDecoded, SlotCounts } from "./ast-nodes.ts";
import { Define, assignNestedScopeSlots } from "./parser.ts";
import { Scope, ScopeKind } from "./ast-scope.ts";
import { NO_EXPRS, NO_SCOPE_ORDERS, NO_STMTS } from "./tables.ts";

const BYTES_DOLLAR_BUN_IMPORT_META = bytesOf("$Bun_import_meta");
const BYTES___STACK = bytesOf("__stack");
const BYTES___USING = bytesOf("__using");
const BYTES__CATCH = bytesOf("_catch");
const BYTES__ERR = bytesOf("_err");
const BYTES__HASERR = bytesOf("_hasErr");
const BYTES___CALLDISPOSE = bytesOf("__callDispose");
const BYTES__PROMISE = bytesOf("_promise");

export function toAst(
  p: P,
  parts: Own<Part[]>,
  exportsKind: ExportsKind,
  wrapMode: WrapMode,
  hashbang: Bytes,
  directives: Fixed<Stmt>,
): Ast {
  const bundling = p.options.bundle;
  // When bundling with HMR, we need every module to be just a
  // single part, as we later wrap each module into a function,
  // which requires a single part. Otherwise, you'll end up with
  // multiple instances of a module, each with different parts of
  // the file. That is also why tree-shaking is disabled.
  // leave the first part in there for namespace export when bundling
  const begin = bundling ? 1 : 0;
  let partsEnd: usize = begin;
  const slots = parts;
  // Potentially remove some statements, then the parts that have none left
  for (let idx = begin; idx < slots.length; idx++) {
    const part = slots[idx];
    p.importRecordsForCurrentPart.length = 0;
    p.declaredSymbols.clear();
    const result = ImportScanner.scan(p, part.stmts, wrapMode !== WrapMode.None);
    part.stmts = result.stmts;
    if (part.stmts.length === 0) continue;
    if (p.moduleScope.containsDirectEval && part.declaredSymbols.refs.length > 0) {
      // The eval'd code may reference any top-level symbol.
      part.canBeRemovedIfUnused = false;
    }
    if (part.declaredSymbols.refs.length === 0) {
      part.declaredSymbols = p.declaredSymbols.copy();
    } else {
      part.declaredSymbols.appendList(p.declaredSymbols);
    }
    if (part.importRecordIndices.length === 0) {
      part.importRecordIndices = p.importRecordsForCurrentPart.slice();
    } else {
      append(part.importRecordIndices, p.importRecordsForCurrentPart);
    }
    swap(slots, partsEnd, idx);
    partsEnd++;
  }
  truncate(parts, partsEnd);
  // Do a second pass for exported items now that imported items are filled out.
  // This isn't done for HMR because it already deletes all `.s_export_clause`s
  for (const part of parts) {
    for (const stmt of part.stmts) {
      const data = stmt.data;
      if (data.kind === StmtTag.SExportClause) {
        const clause = data.value;
        for (const item of clause.items) {
          const import_ = p.namedImports.get(keyOfRef(item.name.ref));
          if (import_ !== null) import_.isExported = true;
        }
      }
    }
  }
  registerDynamicImportItems(p);
  // A direct eval at module scope can assign every top-level variable and
  // reach every top-level name. Nested scopes are pinned in `pop_scope`;
  // the module scope never pops. When the bundler wraps this file in a
  // CommonJS closure those names stay private to it, so pin them too. A
  // flat ESM file's top-level names share the chunk's scope with other
  // files', so they stay renameable (as in esbuild) and eval may not see
  // them. Import bindings are left out: the linker merges them into the
  // exporting file's symbol, which would pin that name in every chunk
  // that references it.
  if (p.moduleScope.containsDirectEval) {
    const pin = bundling && exportsKind === ExportsKind.Cjs;
    const moduleScope = p.moduleScope;
    for (let each = moduleScope.members.first; each !== null; each = each.next) {
      const member = each.member;
      const kind: SymbolKind = p.symbols[innerIndex(member.ref)].kind;
      if (kind === SymbolKind.Import) continue;
      if (kind !== SymbolKind.Unbound) recordAssignment(p, member.ref);
      if (pin) p.symbols[innerIndex(member.ref)].setMustNotBeRenamed(true);
    }
  }
  if (wrapMode === WrapMode.BunCommonjs && !p.options.features.removeCjsModuleWrapper) {
    // This transforms the user's code into.
    //
    //   (function (exports, require, module, __filename, __dirname) {
    //      ...
    //   })
    //
    //  which is then called in `evaluateCommonJSModuleOnce`
    const args = madeFixed(5 + (p.hasImportMeta ? 1 : 0), () => Arg.initial());
    args[0] = new Arg(NO_EXPRS, new Binding(-1, { kind: BindingTag.BIdentifier, value: new BIdentifier(p.exportsRef) }), null, false, {
      kind: MetadataKind.MNone,
    });
    args[1] = new Arg(NO_EXPRS, new Binding(-1, { kind: BindingTag.BIdentifier, value: new BIdentifier(p.requireRef) }), null, false, {
      kind: MetadataKind.MNone,
    });
    args[2] = new Arg(NO_EXPRS, new Binding(-1, { kind: BindingTag.BIdentifier, value: new BIdentifier(p.moduleRef) }), null, false, {
      kind: MetadataKind.MNone,
    });
    args[3] = new Arg(NO_EXPRS, new Binding(-1, { kind: BindingTag.BIdentifier, value: new BIdentifier(p.filenameRef) }), null, false, {
      kind: MetadataKind.MNone,
    });
    args[4] = new Arg(NO_EXPRS, new Binding(-1, { kind: BindingTag.BIdentifier, value: new BIdentifier(p.dirnameRef) }), null, false, {
      kind: MetadataKind.MNone,
    });
    if (p.hasImportMeta) {
      p.importMetaRef = newSymbol(p, SymbolKind.Other, BYTES_DOLLAR_BUN_IMPORT_META);
      args[5] = new Arg(NO_EXPRS, new Binding(-1, { kind: BindingTag.BIdentifier, value: new BIdentifier(p.importMetaRef) }), null, false, {
        kind: MetadataKind.MNone,
      });
    }
    // The prologue of the file is the prologue of the wrapper function.
    // Stmt is not Default; fill with `Stmt::empty()`.
    const allStmts = directives.slice();
    directives = NO_STMTS;
    for (const part of parts) for (const stmt of part.stmts) allStmts.push(stmt);
    const stmtsToCopy = fixedOf(allStmts);
    const wrapper = newExprEFunction(
      p,
      new EFunction(new Fn(null, -1, args, new FnBody(-1, stmtsToCopy), NO_REF, ENUM_SET_FUNCTION_NONE, { kind: MetadataKind.MNone })),
      -1,
    );
    const topLevelStmts = fixedOf<Stmt>([new Stmt(-1, { kind: StmtTag.SExpr, value: new SExpr(wrapper, false) })]);
    // BumpVec has no `set_len`-on-grow path; ensure at least one slot then truncate.
    if (parts.length === 0) parts.push(Part.initial());
    truncate(parts, 1);
    parts[0].stmts = topLevelStmts;
  }
  // REPL mode transforms
  if (p.options.replMode) if (applyReplTransforms(p, parts, directives)) directives = NO_STMTS;
  const topLevelSymbolsToParts = new IntMap<u32[]>();
  if (p.options.bundle) {
    for (let partIndex = 0; partIndex < parts.length; partIndex++) {
      const part = parts[partIndex];
      forEachTopLevel(part.declaredSymbols, input => {
        // If this symbol was merged, use the symbol at the end of the
        // linked list in the map. This is the case for multiple "var"
        // declarations with the same name, for example.
        const ref = followSymbols(p.symbols, input);
        const entry = topLevelSymbolsToParts.entry(keyOfRef(ref), []);
        topLevelSymbolsToParts.values[entry.index].push(partIndex >>> 0);
      });
    }
    // Pulling in the exports of this module always pulls in the export part
    const entry = topLevelSymbolsToParts.entry(keyOfRef(p.exportsRef), []);
    topLevelSymbolsToParts.values[entry.index].push(NAMESPACE_EXPORT_PART_INDEX);
  }
  const forceCjsToEsm = p.unwrapAllRequires || exportsKind === ExportsKind.EsmWithDynamicFallbackFromCjs;
  let wrapperRef: SymbolRef;
  brk: {
    // When code splitting is enabled, always create wrapper_ref to match esbuild behavior.
    // The linker wraps every CommonJS file and may wrap a FORCE_CJS_TO_ESM file, so those need one too.
    // Otherwise, use needsWrapperRef() to optimize away unnecessary wrappers.
    if (p.options.bundle && (p.options.codeSplitting || exportsKind === ExportsKind.Cjs || forceCjsToEsm || needsWrapperRef(p, parts))) {
      const buf = new Vec8();
      buf.addUtf8(`require_${p.source.path.name().identifier()}`);
      wrapperRef = newSymbol(p, SymbolKind.Other, buf.finish());
      break brk;
    }
    wrapperRef = NO_REF;
  }
  // ── Precompute fields whose initializers borrow `self` mutably so the
  //    Ast struct literal below has no overlapping borrows ──
  // Assign slots to symbols in nested scopes. This is some precomputation for
  // the symbol renaming pass that will happen later in the linker. It's done
  // now in the parser because we want it to be done in parallel per file and
  // we're already executing code in parallel here
  let nestedScopeSlotCounts: SlotCounts;
  if (p.options.features.minifyIdentifiers) {
    // `StoreRef` handle does not borrow `self`, so the `&mut self.symbols`
    // below does not conflict with the scope read.
    const moduleScope = p.moduleScope;
    nestedScopeSlotCounts = assignNestedScopeSlots(moduleScope, p.symbols);
  } else {
    nestedScopeSlotCounts = slotCountsDefault();
  }
  const tsEnums = computeTsEnumsMap(p);
  const it = computeCharacterFrequency(p);
  const charFreq = it !== null ? it.slice() : null;
  const scopeUses = takeScopeUses(p);
  // Scope is not `Clone` (Vec/HashMap members), so move it out and leave
  // a default in `*self.module_scope`. `to_ast` is terminal — the parser
  // does not touch `module_scope` afterwards.
  const it2 = p.moduleScope;
  const moduleScope = it2;
  const usesModuleRef = p.symbols[innerIndex(p.moduleRef)].useCountEstimate > 0;
  const usesExportsRef = p.symbols[innerIndex(p.exportsRef)].useCountEstimate > 0;
  const usesRequireRef = p.options.bundle
    ? !isEmptyRef(p.runtimeImports.require) && p.symbols[innerIndex(p.runtimeImports.require)].useCountEstimate > 0
    : p.symbols[innerIndex(p.requireRef)].useCountEstimate > 0;
  // Move the
  // parser's accumulated runtime-helper refs into the Ast so the linker /
  // printer can emit `__require`, `__toESM`, etc. Precompute `require_ref`
  // first since it reads `__require` from the same struct we're taking.
  const requireRef = refOrNull(p.runtimeImports.require) ?? p.requireRef;
  const runtimeImports = p.runtimeImports;
  p.runtimeImports = new RuntimeImports();
  if (!p.commonjsNamedExportsDeoptimized) markCommonjsExportsThatIgnoreThis(p);
  if (shouldUnwrapCommonJsToEsm(p)) useNamespaceForMethodCalls(p, parts);
  // Re-tag the arena-backed buffer
  // into the `Ast` and leave the parser-side slot empty — a pointer move,
  // no realloc/memcpy. `Ast.{symbols,parts,import_records}` are now
  // `ArenaVec<'a, T>` so the move is type-checked.
  const symbols = p.symbols;
  p.symbols = [];
  const partsList = parts;
  const importRecords = p.importRecords.splice(0);
  const { exportsRef, moduleRef } = p;
  const vecFromSlice = p.exportStarImportRecords.slice();
  const approximateNewlineCount = p.lexer.approximateNewlineCount;
  const old5 = p.namedImports;
  p.namedImports = new IntMap<NamedImport>();
  const old6 = p.namedExports;
  p.namedExports = new BytesMap<NamedExport>();
  const old7 = p.dynamicImportAliases;
  p.dynamicImportAliases = new IntMap<DynamicImportUse>();
  const esmExportKeyword = p.esmExportKeyword;
  const it4 = forceCjsToEsm && !p.hasEsModuleSyntax;
  const { commonjsModuleExportsAssignedDeoptimized, topLevelAwaitKeyword, commonjsNamedExports: old8 } = p;
  p.commonjsNamedExports = new BytesMap<CommonJSNamedExport>();
  return new Ast(
    approximateNewlineCount,
    false,
    runtimeImports,
    nestedScopeSlotCounts,
    usesExportsRef,
    usesModuleRef,
    usesRequireRef,
    commonjsModuleExportsAssignedDeoptimized,
    forceCjsToEsm,
    it4,
    exportsKind,
    esmExportKeyword,
    topLevelAwaitKeyword,
    importRecords,
    hashbang,
    directives,
    p.exportDefaultAliasOfImport,
    partsList,
    symbols,
    moduleScope,
    charFreq,
    scopeUses,
    exportsRef,
    moduleRef,
    wrapperRef,
    requireRef,
    old5,
    old6,
    vecFromSlice,
    old7,
    topLevelSymbolsToParts,
    old8,
    null,
    Target.Browser,
    tsEnums,
    p.hasCommonjsExportNames,
    p.importMetaRef,
    false,
  );
}

function computeTsEnumsMap(p: P): IntMap<BytesMap<InlinedEnumValueDecoded>> {
  "use cold";
  // When hot module reloading is enabled, we disable enum inlining
  // to avoid making the HMR graph more complicated.
  const map = new IntMap<BytesMap<InlinedEnumValueDecoded>>();
  for (const ref of p.topLevelEnums) {
    // Only the newest symbol of a merged `enum E {} enum E {}` is looked up. It has no link.
    if (p.symbols[innerIndex(ref)].hasLink()) continue;
    const namespace = p.refToTsNamespaceMember.get(keyOfRef(ref));
    if (namespace === null || namespace.kind !== TSMemberDataKind.Namespace) unreachable();
    const namespace2 = namespace.value;
    const ns = namespace2;
    const innerMap = new BytesMap<InlinedEnumValueDecoded>();
    for (let i = 0; i < ns.size; i++) {
      const key = ns.keys[i];
      const val = ns.values[i];
      const data = val.data;
      if (data.kind === TSMemberDataKind.EnumNumber) {
        const num = data.value;
        innerMap.set(key, { kind: InlinedEnumValueDecodedKind.Number, value: num });
      } else if (data.kind === TSMemberDataKind.EnumString) {
        const str = data.value;
        innerMap.set(key, { kind: InlinedEnumValueDecodedKind.String, value: str });
      } else {
        continue;
      }
    }
    map.set(keyOfRef(ref), innerMap);
  }
  return map;
}

/**
 * The bundler will generate wrappers to contain top-level side effects using
 * the '__esm' helper. Example:
 *
 * ```js
 * var init_foo = __esm(() => {
 *     someExport = Math.random();
 * });
 * ```
 *
 * This wrapper can be removed if all of the constructs get moved
 * outside of the file. Due to paralleization, we can't retroactively
 * delete the `init_foo` symbol, but instead it must be known far in
 * advance if the symbol is needed or not.
 *
 * The logic in this function must be in sync with the hoisting
 * logic in `LinkerContext.generateCodeForFileInChunkJS`
 */
function needsWrapperRef(p: P, parts: Part[]): boolean {
  // Used for forcing CommonJS
  for (const part of parts) {
    for (const stmt of part.stmts) {
      const data = stmt.data;
      switch (data.kind) {
        case StmtTag.SFunction:
          break;
        case StmtTag.SClass: {
          const class_ = data.value;
          if (!class_.class_.canBeMoved()) return true;
          break;
        }
        case StmtTag.SLocal: {
          const local = data.value;
          // The linker keeps a `using` declaration inside the wrapper.
          if (localKindIsUsing(local.kind)) return true;
          if (localOriginIsCommonjsExport(local.origin) || p.commonjsNamedExports.size === 0) {
            for (const decl of local.decls) {
              const value = decl.value;
              if (value !== null) {
                const data2 = value.data;
                if (data2.kind !== ExprTag.EMissing) {
                  let holds2 = !value.canBeMoved();
                  if (!holds2) {
                    let holds = false;
                    const data3 = decl.binding.data;
                    if (data3.kind !== BindingTag.BIdentifier) holds = true;
                    holds2 = holds;
                  }
                  if (holds2) return true;
                }
              }
            }
            continue;
          }
          return true;
        }
        case StmtTag.SExportDefault: {
          const ed = data.value;
          if (!ed.canBeMoved()) return true;
          break;
        }
        case StmtTag.SExportEquals: {
          const e = data.value;
          if (!e.value.canBeMoved()) return true;
          break;
        }
        default:
          return true;
      }
    }
  }
  return false;
}

/** PERF: `P` is over 4 KiB. The literal is the tail expression, with no `Result`, so it is written in the caller's frame. */
export function pInit(
  typescript: boolean,
  scanOnly: boolean,
  log: Log,
  source: Source,
  define: Define,
  lexer: Own<Lexer>,
  opts: Own<ParserOptions>,
): P {
  // Pre-size the parser's per-file name/ref-keyed symbol maps so the
  // common case never re-hashes while it grows. Profiling the runtime
  // transpiler showed
  // `hashbrown` `make_hash` / `reserve_rehash` churn from the module
  // scope's member map and the visit-pass `symbol_uses` map being created
  // at zero capacity and reserved one identifier reference at a time. A
  // `source.len() / 16` hint (≈ one symbol per 16 source bytes) covers
  // the vast majority of real files in a single allocation.
  const estimatedSymbolCount = Math.trunc(source.contents.length / 16);
  // ~one scope per 64 source bytes covers most files without regrowth.
  const scopeOrder: (ScopeOrder | null)[] = [];
  const scopeObj = Scope.initial();
  scopeObj.kind = ScopeKind.Entry;
  const scope = scopeObj;
  scopeOrder.push(ScopeOrder.create(LOC_MODULE_SCOPE, scope));
  // Only enable during bundling, when not bundling CJS
  const commonjsNamedExportsDeoptimized = !opts.bundle || opts.outputFormat === OutputFormat.Cjs;
  lexer.trackComments = opts.features.minifyIdentifiers;
  const trackScopeUses = opts.bundle && !opts.features.minifyIdentifiers;
  if (!typescript) {
    // This is so it doesn't impact runtime transpiler caching when not in use
    opts.features.emitDecoratorMetadata = false;
  }
  let unwrapAllRequires: boolean;
  brk: {
    if (opts.bundle && opts.outputFormat !== OutputFormat.Cjs) {
      // `bun_paths::fs::Path<'static>` is the
      // crate-local minimal stub (no `pretty`, no `package_name()`),
      // so reuse the free `path_package_name` body via a borrowed
      // `bun_paths::fs::Path` view over the same `text`. `pretty`
      // is irrelevant once `node_modules/` is found in `text`; when
      // it isn't, the result won't match any `unwrap_commonjs_packages`
      // entry anyway. (Goes away if `bun_paths::fs::Path<'static>` is
      // ever unified with the resolver `bun_paths::fs::Path`.)
      const pathView = new Path(source.path.text, source.path.text, undefined, false, false);
      const pkg = pathPackageName(pathView);
      if (pkg !== null) {
        if (opts.features.shouldUnwrapRequire(pkg)) {
          if (isText(pkg, "react") || isText(pkg, "react-dom")) {
            const version = opts.packageVersion;
            if (version.length > 2 && (version[0] === ch("0") || (version[0] === ch("1") && version[1] < ch("8")))) {
              unwrapAllRequires = false;
              break brk;
            }
          }
          unwrapAllRequires = true;
          break brk;
        }
      }
    }
    unwrapAllRequires = false;
  }
  const fnOrArrowDataParse = FnOrArrowDataParse.initial();
  if (opts.features.topLevelAwait || scanOnly) {
    fnOrArrowDataParse.allowAwait = AwaitOrYield.AllowExpr;
    fnOrArrowDataParse.isTopLevel = true;
  }
  const symbolUses = new IntMap<Use>();
  // JSX transform mode — was the `<J: JsxT>` const-generic parameter,
  // now a runtime field (matches `Parser::parse`'s own `if jsx.parse`
  // dispatch). Computed before the literal so it can still read `opts`.
  const jsxTransform: JSXTransformType = jSXTransformTypeFromParseFlag(opts.jsx.parse);
  return new P(
    typescript,
    scanOnly,
    jsxTransform,
    MacroState.init(),
    opts,
    log,
    define,
    source,
    lexer,
    true,
    false,
    false,
    false,
    false,
    false,
    SOURCE_RANGE_NONE,
    fnOrArrowDataParse,
    FnOrArrowDataVisit.initial(),
    FnOnlyDataVisit.initial(),
    [],
    -1,
    -1,
    scope,
    [],
    [],
    [],
    NO_REF,
    NO_REF,
    NO_REF,
    NO_REF,
    NO_REF,
    NO_REF,
    NO_REF,
    false,
    false,
    0,
    new IntMap<SymbolRef>(),
    false,
    false,
    false,
    false,
    symbolUses,
    [],
    [],
    1,
    new DeclaredSymbolList(),
    new RuntimeImports(),
    [],
    [],
    new IntMap<DynamicImportUse>(),
    new IntMap<u32[]>(),
    new IntMap<boolean>(),
    new IntMap<boolean>(),
    new IntMap<boolean>(),
    new IntMap<boolean>(),
    new IntMap<u32>(),
    unwrapAllRequires,
    new BytesMap<CommonJSNamedExport>(),
    commonjsNamedExportsDeoptimized,
    false,
    0,
    0xffffffff,
    false,
    NO_STMTS,
    0,
    null,
    false,
    null,
    false,
    [],
    [],
    false,
    new IntMap<boolean>(),
    new IntMap<SymbolRef>(),
    new BytesMap<boolean>(),
    null,
    JSXImportSymbols.initial(),
    Jest.initial(),
    new IntMap<MockApi>(),
    chaiImportsDefault(),
    false,
    false,
    [],
    [],
    [],
    new IntMap<BytesMap<PropertyUse>>(),
    SOURCE_RANGE_NONE,
    SOURCE_RANGE_NONE,
    SOURCE_RANGE_NONE,
    new IntMap<BytesMap<LocRef>>(),
    new IntMap<boolean>(),
    NO_REF,
    new IntMap<NamedImport>(),
    new BytesMap<NamedExport>(),
    false,
    scopeOrder,
    NO_SCOPE_ORDERS,
    nullExprData(),
    null,
    nullStmtData(),
    scope,
    false,
    false,
    [],
    trackScopeUses,
    0,
    [],
    [],
    [],
    false,
    false,
    false,
    false,
    null,
    new ThenCatchChain(nullExprData(), false, false),
    [],
    0,
    [],
    [],
    -1,
    new IntMap<Expr>(),
    [],
    [],
    new IntMap<TSMemberData>(),
    new RecentlyVisitedTSNamespace(nullExprData(), null),
    [],
    new IntMap<Fixed<ScopeOrder>>(),
    false,
    false,
    null,
  );
}

export class LowerUsingDeclarationsContext implements Value {
  constructor(
    public firstUsingLoc: Loc,
    readonly stackRef: SymbolRef,
    public hasAwaitUsing: boolean,
  ) {}

  static init(p: P): LowerUsingDeclarationsContext {
    return new LowerUsingDeclarationsContext(-1, generateTempRef(p, BYTES___STACK), false);
  }

  scanStmts(p: P, stmts: Fixed<Stmt>): void {
    for (let i = 0; i < stmts.length; i++) {
      // Match the `StoreRef` by value (Copy ptr)
      // so DerefMut writes through to the arena slot.
      const stmtLoc = stmts[i].loc;
      const data = stmts[i].data;
      if (data.kind !== StmtTag.SLocal) continue;
      let local: SLocal = data.value;
      if (!localKindIsUsing(local.kind)) continue;
      if (this.firstUsingLoc === -1) this.firstUsingLoc = stmtLoc;
      if (local.kind === LocalKind.KAwaitUsing) this.hasAwaitUsing = true;
      const localKind: LocalKind = local.kind;
      for (let i2 = 0; i2 < local.decls.length; i2++) {
        const decl = local.decls[i2];
        const value = decl.value;
        if (value !== null) {
          const declValue = value;
          const valueLoc = declValue.loc;
          recordUsage(p, this.stackRef);
          const args = fixedOf<Expr>([
            newExprEIdentifier(p, this.stackRef, stmtLoc),
            declValue,
            newExprENumber(p, localKind === LocalKind.KAwaitUsing ? 1 : 0, stmtLoc),
          ]);
          decl.value = callRuntime(p, valueLoc, BYTES___USING, args);
        }
      }
      if (p.willWrapModuleInTryCatchForUsing && p.currentScope.kind === ScopeKind.Entry) {
        local.kind = LocalKind.KVar;
      } else {
        local.kind = LocalKind.KConst;
      }
    }
  }

  finalize(p: P, stmts: Fixed<Stmt>, shouldHoistFns: boolean): Stmt[] {
    const result: Stmt[] = [];
    const exports: ClauseItem[] = [];
    let end: u32 = 0;
    for (let i = 0; i < stmts.length; i++) {
      const stmt = stmts[i];
      const data = stmt.data;
      switch (data.kind) {
        case StmtTag.SDirective:
        case StmtTag.SImport:
        case StmtTag.SExportFrom:
        case StmtTag.SExportStar:
          // These can't go in a try/catch block
          result.push(stmt);
          continue;
        case StmtTag.SClass: {
          let c: SClass = data.value;
          // An exported class leaves the try block unless it has static blocks or computed keys.
          const runsCode =
            c.isExport &&
            c.class_.properties.some(
              property => property.kind === PropertyKind.ClassStaticBlock || (property.flags & (1 << PropertyFlag.IsComputed)) !== 0,
            );
          if (c.isExport && !runsCode) {
            result.push(stmt);
            continue;
          }
          if (c.isExport) {
            const name = c.class_.className!;
            exports.push(
              new ClauseItem(p.symbols[innerIndex(name.ref)].originalName, name.loc, new LocRef(name.loc, name.ref), emptyArenaStr()),
            );
            const class_ = c.class_;
            c.class_ = Class.initial();
            const value = newExprClass(p, class_, stmt.loc);
            const binding = new Binding(name.loc, { kind: BindingTag.BIdentifier, value: new BIdentifier(name.ref) });
            stmts[end] = new Stmt(stmt.loc, {
              kind: StmtTag.SLocal,
              value: new SLocal(LocalKind.KVar, fixedOf([new Decl(binding, value)]), false, LocalOrigin.Normal),
            });
            end++;
            continue;
          }
          break;
        }
        case StmtTag.SExportDefault:
          continue;
        case StmtTag.SExportClause: {
          const data2 = data.value;
          // Merge export clauses together.
          append(exports, data2.items);
          continue;
        }
        case StmtTag.SFunction:
          if (shouldHoistFns) {
            // Hoist function declarations for cross-file ESM references
            result.push(stmt);
            continue;
          }
          break;
        case StmtTag.SLocal: {
          let local: SLocal = data.value;
          if (local.isExport) {
            local.isExport = false;
            // Writing `local.kind` inside the decls loop would alias through
            // StoreRef DerefMut; hoist the kind write below.
            let anyIdent: boolean = false;
            for (const decl of local.decls) {
              const data2 = decl.binding.data;
              if (data2.kind === BindingTag.BIdentifier) {
                const identifier = data2.value;
                const idRef = identifier.ref;
                exports.push(
                  new ClauseItem(
                    p.symbols[innerIndex(idRef)].originalName,
                    decl.binding.loc,
                    new LocRef(decl.binding.loc, idRef),
                    emptyArenaStr(),
                  ),
                );
                anyIdent = true;
              }
            }
            if (anyIdent) local.kind = LocalKind.KVar;
          }
          break;
        }
      }
      stmts[end] = stmt;
      end++;
    }
    const nonExportedStatements = shortened(stmts, end);
    const caughtRef = generateTempRef(p, BYTES__CATCH);
    const errRef = generateTempRef(p, BYTES__ERR);
    const hasErrRef = generateTempRef(p, BYTES__HASERR);
    const end2 = [this.stackRef, caughtRef, errRef, hasErrRef].length;
    for (const ref of [this.stackRef, caughtRef, errRef, hasErrRef]) declareTempVar(p, ref);
    const loc = this.firstUsingLoc;
    recordUsage(p, this.stackRef);
    recordUsage(p, errRef);
    recordUsage(p, hasErrRef);
    const args = fixedOf<Expr>([
      newExprEIdentifier(p, this.stackRef, loc),
      newExprEIdentifier(p, errRef, loc),
      newExprEIdentifier(p, hasErrRef, loc),
    ]);
    const callDispose = callRuntime(p, loc, BYTES___CALLDISPOSE, args);
    let finallyStmts: Fixed<Stmt>;
    if (this.hasAwaitUsing) {
      const promiseRef = generateTempRef(p, BYTES__PROMISE);
      declareTempVar(p, promiseRef);
      const promiseRefExpr = newExprEIdentifier(p, promiseRef, loc);
      const awaitExpr = newExprEAwait(p, new EAwait(promiseRefExpr), loc);
      recordUsage(p, promiseRef);
      // var promise = __callDispose(stack, error, hasError);
      const promiseBinding = new Binding(loc, { kind: BindingTag.BIdentifier, value: new BIdentifier(promiseRef) });
      const stmt0 = new Stmt(loc, {
        kind: StmtTag.SLocal,
        value: new SLocal(localKindDefault(), fixedOf([new Decl(promiseBinding, callDispose)]), false, LocalOrigin.Normal),
      });
      // The "await" must not happen if an error was thrown before the
      // "await using", so we conditionally await here:
      //
      //   var promise = __callDispose(stack, error, hasError);
      //   promise && await promise;
      //
      const condAwait = newExprEBinary(p, new EBinary(promiseRefExpr, awaitExpr, OpCode.BinLogicalAnd), loc);
      const stmt1 = new Stmt(loc, { kind: StmtTag.SExpr, value: new SExpr(condAwait, false) });
      finallyStmts = fixedOf<Stmt>([stmt0, stmt1]);
    } else {
      const callDisposeLoc = callDispose.loc;
      finallyStmts = fixedOf<Stmt>([new Stmt(callDisposeLoc, { kind: StmtTag.SExpr, value: new SExpr(callDispose, false) })]);
    }
    // Wrap everything in a try/catch/finally block
    recordUsage(p, caughtRef);
    const stackBinding = new Binding(loc, { kind: BindingTag.BIdentifier, value: new BIdentifier(this.stackRef) });
    const stackInit = newExprEArray(p, EArray.initial(), loc);
    result.push(
      new Stmt(loc, {
        kind: StmtTag.SLocal,
        value: new SLocal(LocalKind.KLet, fixedOf([new Decl(stackBinding, stackInit)]), false, LocalOrigin.Normal),
      }),
    );
    const catchBinding = new Binding(loc, { kind: BindingTag.BIdentifier, value: new BIdentifier(caughtRef) });
    const errBinding = new Binding(loc, { kind: BindingTag.BIdentifier, value: new BIdentifier(errRef) });
    const errValue = newExprEIdentifier(p, caughtRef, loc);
    const hasErrBinding = new Binding(loc, { kind: BindingTag.BIdentifier, value: new BIdentifier(hasErrRef) });
    const hasErrValue = newExprENumber(p, 1, loc);
    let decls: Decl[] = [];
    decls.push(new Decl(errBinding, errValue));
    decls.push(new Decl(hasErrBinding, hasErrValue));
    const stmt0 = new Stmt(loc, { kind: StmtTag.SLocal, value: new SLocal(localKindDefault(), fixedOf(decls), false, LocalOrigin.Normal) });
    const catchBody = fixedOf<Stmt>([stmt0]);
    result.push(
      new Stmt(loc, {
        kind: StmtTag.STry,
        value: new STry(loc, nonExportedStatements, new Catch(loc, catchBinding, catchBody, loc), new Finally(loc, finallyStmts, loc)),
      }),
    );
    if (exports.length !== 0)
      result.push(new Stmt(loc, { kind: StmtTag.SExportClause, value: new SExportClause(fixedOf(exports), false) }));
    return result;
  }
}

export function nullExprData(): ExprData {
  "use inline";
  return { kind: ExprTag.EMissing };
}

function nullStmtData(): StmtData {
  "use inline";
  return { kind: StmtTag.SEmpty };
}

export function nullValueExpr(): ExprData {
  "use inline";
  return { kind: ExprTag.ENull };
}
