"use on demand";
import { Buf, orderOfBytes, zeros } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, bytesOf, isSame, isText, startsWith, startsWithText } from "../../../rust/bytes.ts";
import { Ref, caught, failureOf, holdsFor, orNull, orderOf, unfailing, unreachable } from "../../../rust/core.ts";
import { Formatter, displayed } from "../../../rust/formatting.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { type Aim, aim, aimed, boxed, storedAll } from "../../../rust/pointers.ts";
import { Vec, mappedList, pinned, reversePart, roomy, sortPart, vecOf } from "../../../rust/vec.ts";
import { bitOf, ch, letters, subarray, u64 } from "dough";
import { Ast, type CommonJSNamedExport, DynamicImportItem, DynamicImportUse } from "../../ast/ast-result.ts";
import { BObject, Identifier as AstBIdentifier, Property } from "../../ast/b.ts";
import {
  type Binary,
  Call,
  CallKind,
  CallUnwrap,
  Dot,
  type EArray,
  type EObject,
  EString,
  ImportMeta,
  RequireString,
  identifierInit,
  tomlDateTimeKindTemporalClass,
} from "../../ast/e.ts";
import { type Data as AstExprData, DataKind as AstExprDataKind, type Expr, identifierIntoDataStore } from "../../ast/expr.ts";
import { Decl } from "../../ast/g.ts";
import {
  FLAGS_CALLS_RUNTIME_RE_EXPORT_FN,
  FLAGS_IS_INTERNAL,
  FLAGS_IS_UNUSED,
  FLAGS_WAS_ORIGINALLY_BARE_IMPORT,
  isTestModule,
} from "../../ast/import-record.ts";
import {
  type AstRef,
  Data as AstData,
  ImportKind,
  LOC_EMPTY,
  type Loc,
  Log,
  PROPERTY_NONE,
  RANGE_NONE,
  Source,
  refEq,
  refEql,
  refHash,
  refInnerIndex,
  refIsValid,
} from "../../ast/index.ts";
import { T } from "../../ast/lexer-tables.ts";
import { Loader, loaderIsJsx, loaderIsTypescript } from "../../ast/loader.ts";
import {
  ClauseItem,
  DeclaredSymbol,
  DeclaredSymbolList,
  type Dependency,
  ExportsKind,
  LocRef,
  type NamedExport,
  NamedImport,
  Part,
  PartTag,
  StrictModeKind,
  storeRefAsPtr,
  storeRefGet,
  storeSliceFromPinned,
} from "../../ast/nodes.ts";
import { Code } from "../../ast/op.ts";
import {
  IMPORTS_ALL_SORTED_INDEX,
  IMPORTS_NAME,
  type ImportsIteratorEntry,
  ReplaceableExportMap,
  reactCompilerModeIsEnabled,
  reactCompilerModeIsSsr,
} from "../../ast/runtime.ts";
import {
  type Class,
  Debugger,
  type ExportDefault,
  ExportStar,
  Import,
  Kind as AstSKind,
  Local,
  LocalOrigin,
  SEmpty,
  SExpr,
  type SFunction,
} from "../../ast/s.ts";
import type { Scope } from "../../ast/scope.ts";
import { DataKind as AstStmtDataKind, Stmt } from "../../ast/stmt.ts";
import { type AstSymbol, Kind as AstSymbolKind, type Use, useCountEstimate, useSubtract } from "../../ast/symbol.ts";
import { astAllocVec } from "../../bun-alloc/index.ts";
import { babyVecIntoBumpSlice, babyVecIntoBumpSliceMut } from "../../bun-alloc/mimalloc-arena.ts";
import { cStrRefFrom_41 } from "../../bun-core/c-str-list.ts";
import { RUNTIME_TRANSPILER_CACHE } from "../../bun-core/feature-flags.ts";
import { QuotedFormatter } from "../../bun-core/fmt.ts";
import { handleOom, handleOom2 } from "../../bun-core/global.ts";
import { hasSuffixComptime, lastIndexOf } from "../../bun-core/string/immutable.ts";
import {
  ArrayHashMap,
  AutoContext,
  type GetOrPutResult,
  StringArrayHashMap,
  autoContextEql_AstRef,
  autoContextEql_U32,
  autoContextHash_AstRef,
  autoContextHash_U32,
} from "../../collections/array-hash-map.ts";
import { sortSliceUnstableBy2 } from "../../collections/index-sort.ts";
import {
  vecAppend,
  vecAppendAssumeCapacity_Decl,
  vecFromArenaSlice,
  vecInitCapacity,
  vecInitOne,
  vecInitOne2,
  vecLenU32,
  vecSlice,
  vecSliceMut,
} from "../../collections/vec-ext.ts";
import {
  type AutoHashContext,
  HashMap,
  OfAutoHashContext2,
  OfAutoHashContext3,
  autoHashContextCtxEql_AstRef,
  autoHashContextCtxEql_AstRefAndU32,
  autoHashContextCtxEql_I32,
  autoHashContextCtxHash_AstRef,
  autoHashContextCtxHash_I32,
  autoHashContextCtxHash_U32,
} from "../../collections/zig-hash-map.ts";
import { boxU8sEqPartialEq } from "../../common/answers.ts";
import { ThrownSourceTooLarge } from "../../common/records.ts";
import { ALLOW_UNRESOLVED_DEFAULT_KEPT, IMPORTS_ALL_AT_HAND, OF_TEXT_TABLE } from "../../common/tables.ts";
import { ownIntoDataStore } from "../../common/traits.ts";
import { ErrorKind, ThrownJsParserErrorError, errorFrom, viaJsParserLexerError } from "../error.ts";
import { AlreadyBundled, Define, type MacroContext, type Result, ResultKind } from "../index.ts";
import { Lexer } from "../lexer.ts";
import {
  MockHoistOrder,
  appendHoistedMocks,
  hasGlobalsOfVitest,
  importsVitest,
  planImport,
  planMockHoisting,
  usesTestApi as hoistTestMocksUsesTestApi,
} from "../lower/hoist-test-mocks.ts";
import {
  type ImportMetaGlobHost,
  dependsOnMoreThanSource,
  importMetaGlobDefinition,
  rejectEagerImportMetaGlobs,
} from "../lower/import-meta-glob.ts";
import {
  type ImportRecordList,
  ImportRecordListKind,
  ReactRefreshImportClause,
  StartsForParseOnly,
  addImportRecord,
  appendPart,
  b as pB,
  callRuntime,
  declareCommonJsSymbol,
  declareSymbol,
  deoptimizeCommonjsNamedExports,
  generateImportStmt,
  generateReactRefreshImport,
  generateRuntimeRequireStmt,
  importRecordListItems,
  importRecordListItemsMut,
  importRecordListLen,
  importRecordListMoveToBabyList,
  importRecordListTakeScan,
  init,
  isDeoptimizedCommonjs,
  isRequireMarker,
  loadNameFromRef,
  moduleScope,
  moduleScopeMut,
  newExpr,
  newSymbol,
  pLog,
  pS,
  prepareForVisitPass,
  recordUsage,
  shouldLowerUsingDeclarations,
  shouldUnwrapCommonjsToEsm,
  takeSymbolUses,
  toAst,
} from "../p.ts";
import type { P } from "./index.ts";
import {
  type AllowUnresolved,
  Features,
  Format,
  type Framework,
  JEST_GLOBALS,
  Jest,
  LexicalDecl,
  type ParsePassSymbolUse,
  ParseStatementOptions,
  type ScanPassResult,
  type ScopeOrder,
  StatementScope,
  WrapMode,
} from "../parser.ts";
import { ReactCompilerHost, ReactCompilerHostAsHost_5 } from "../react-compiler-host.ts";
import { CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { allocSliceCopy, allocSliceCopy2, allocSliceFillWith } from "../../model/alloc/mimalloc-arena.ts";
import { ModuleType } from "../../options-types/bundle-enums.ts";
import { Pragma, Runtime } from "../../options-types/jsx.ts";
import { CompileOutputKind } from "../../react-compiler/compile-result.ts";
import { EnvironmentConfig } from "../../react-compiler/hir/environment-config.ts";
import { ReactCompilerOptions } from "../../react-compiler/options.ts";
import { ReactCompilerState, collectImportBindings, finish, hasModuleScopeOptOut } from "../../react-compiler/program.ts";
import type { Wyhash } from "../../wyhash/index.ts";

export abstract class TranspilerCache {
  abstract get(a: Pinned<Source>, b: Pinned<Options>, c: boolean): CacheLookup;
}

const IMPORTS_ALL_SORTED_INDEX_AT_HAND: Inline<Lasting<usize[]>, 28> = IMPORTS_ALL_SORTED_INDEX.slice();

/** What `Parser.parseOnly` parsed. */
export class ParsedOnly implements Value {
  constructor(
    readonly stmts: Lasting<Stmt[]>,
    readonly p: P<false, false>,
  ) {}

  /** An unvisited identifier is its spelling. */
  nameOf(ref: AstRef): Bytes {
    return loadNameFromRef(this.p, ref);
  }

  /** Where the parameters of the async arrow at `at` start. */
  asyncArrowParameters(at: Loc): i32 | null {
    "use inline";
    const starts = this.starts();
    if (starts === null) return null;
    return starts.asyncArrowParameters.get(at, autoHashContextCtxHash_I32, autoHashContextCtxEql_I32);
  }

  /** Where the expression after the `=>` at `at` starts. */
  arrowExpressionBody(at: Loc): i32 | null {
    "use inline";
    const starts = this.starts();
    if (starts === null) return null;
    return starts.arrowExpressionBodies.get(at, autoHashContextCtxHash_I32, autoHashContextCtxEql_I32);
  }

  /** Where the class element whose name or static block is at `at` starts. */
  classElement(at: Loc): i32 | null {
    "use inline";
    const starts = this.starts();
    if (starts === null) return null;
    return starts.classElements.get(at, autoHashContextCtxHash_I32, autoHashContextCtxEql_I32);
  }

  starts(): Pinned<StartsForParseOnly> | null {
    return this.p.startsForParseOnly;
  }

  importPath(importRecordIndex: u32): Bytes {
    const all = importRecordListItems(this.p.importRecords);
    return importRecordIndex < all.length ? all[importRecordIndex].path.text : OF_TEXT_TABLE;
  }

  moduleSyntax(): ModuleSyntax {
    return new ModuleSyntax(this.p.hasImportMeta, this.p.topLevelAwaitKeyword.len > 0);
  }
}

/** Module record flags found while parsing. */
export class ModuleSyntax implements Value {
  constructor(
    readonly importMeta: boolean,
    readonly topLevelAwait: boolean,
  ) {}

  withImportMeta(value: boolean): ModuleSyntax {
    "use inline";
    return new ModuleSyntax(value, this.topLevelAwait);
  }

  withTopLevelAwait(value: boolean): ModuleSyntax {
    "use inline";
    return new ModuleSyntax(this.importMeta, value);
  }

  static default(): ModuleSyntax {
    return new ModuleSyntax(false, false);
  }
}

/**
 * Runs `Parser.parseOnly` on JavaScript text that isn't one of the build's files. Returns `null`
 * on a parse error.
 */
export function parseOnlyText<R>(text: Bytes, topLevelAwait: boolean, jscBuiltinSyntax: boolean, f: (a: ParsedOnly) => R): R | null {
  const source = pinned(Source.initPathString(letters("chunk.js"), text));
  const options = pinned(Options.init(Pragma.default(), Loader.Js));
  options.features.noMacros = true;
  options.features.topLevelAwait = topLevelAwait;
  options.jscBuiltinSyntax = jscBuiltinSyntax;
  options.suppressWarningsAboutWeirdCode = true;
  const define = pinned(Define.default());
  const log = Log.init();
  const parser: Parser | null = orNull(() => Parser.init(options, log, source, define), ThrownJsParserErrorError);
  if (parser === null) return null;
  return orNull(() => parser.parseOnly<R>(f), ThrownJsParserErrorError);
}

export class Parser implements Value {
  constructor(
    readonly options: Pinned<Options>,
    readonly lexer: Pinned<Lexer>,
    /**
     * Raw pointer alias of `lexer.log`. Rust
     * cannot hold two live `&'a mut Log`, so both the parser- and lexer-side
     * handles are `NonNull` and dereferenced at use sites (see `logMut` /
     * `Lexer.log()`). The pointee outlives `'a` (see `init`).
     */
    readonly log: Log,
    readonly source: Pinned<Source>,
    readonly define: Pinned<Define>,
    /** `log.errors` before the priming `lexer.next()` in `init`. */
    readonly origErrorCount: u32,
  ) {}

  static init(options: Pinned<Options>, log: Log, source: Pinned<Source>, define: Pinned<Define>): Parser {
    try {
      source.checkParseableLen(log, "File");
    } catch (e) {
      if (!(e instanceof ThrownSourceTooLarge)) throw e;
      throw new ThrownJsParserErrorError(errorFrom());
    }
    const origErrorCount = log.errors;
    const lexer = pinned(Lexer.initWithoutReading(log, source));
    // Must be set before the priming `next()` so leading comments are seen.
    lexer.trackComments = options.features.minifyIdentifiers;
    lexer.trackReactSuppressions = reactCompilerModeIsEnabled(options.features.reactCompiler);
    lexer.jscBuiltinSyntax = options.jscBuiltinSyntax;
    lexer.step();
    viaJsParserLexerError(() => lexer.next());
    // Copy the lexer's `NonNull<Log>` so both handles share one provenance
    // chain (the `&'a mut Log` was consumed by `Lexer.init`).
    const logPtr = lexer.log;
    return new Parser(options, lexer, logPtr, source, define, origErrorCount);
  }

  getParse(): Result {
    "use inline";
    return this.parseWithCache(null);
  }

  parseWithCache(cache: TranspilerCache | null): Result {
    "use inline";
    // JSX is no longer part of the parser's monomorphization (it only
    // affects a few expr arms — see `parser.rs`); `P.init` reads the
    // transform mode off `options.jsx.parse` at runtime, so the only
    // remaining compile-time split is TypeScript.
    if (this.options.ts) return this.withParse(cache, true);
    return this.withParse(cache, false);
  }

  /**
   * Parses, and visits nothing: `f` gets the statements as they were written (nothing folded, dropped or bound).
   * `Err`: the source does not parse.
   */
  parseOnly<R>(f: (a: ParsedOnly) => R): R {
    "use cold";
    const p = init(this.log, this.source, this.define, this.lexer, this.options, false, false);
    p.startsForParseOnly = StartsForParseOnly.default();
    if (p.lexer.token === T.THashbang) viaJsParserLexerError(() => p.lexer.next());
    if (pLog(p).errors > this.origErrorCount) throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
    const opts = pinned(
      new ParseStatementOptions(
        /* tsDecorators */ null,
        LexicalDecl.Forbid,
        StatementScope.Module,
        /* isExport */ false,
        /* isUsingStatement */ false,
        /* isNameOptional */ false,
        /* isTypescriptDeclare */ false,
        /* isForLoopInit */ false,
        /* allowDirectivePrologue */ true,
      ),
    );
    const stmts = pinned(p.parseStmtsUpTo(T.TEndOfFile, opts));
    // What the parser only logs is still an error: the statements are its best guess.
    if (pLog(p).errors > this.origErrorCount) throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
    return f(new ParsedOnly(stmts.all(), p));
  }

  /**
   * Bundler-only scan pass (see `bundler/cache.rs`). Never reached from
   * `bun run`, so keep the `_scan_imports` monomorphizations out of the hot
   * `.text` between the lexer and the live `_parse` bodies.
   */
  scanImports(scanPass: Pinned<ScanPassResult>): void {
    "use cold";
    if (this.options.ts) {
      this.scanImports2(scanPass, true);
      return;
    }
    this.scanImports2(scanPass, false);
  }

  scanImports2<TS extends Exact<boolean>>(scanPass: Pinned<ScanPassResult>, ts: TS): void {
    "use cold";
    const p = init(this.log, this.source, this.define, this.lexer, this.options, ts, true);
    // `p` holds the result's containers while it scans.
    p.importRecords = { kind: ImportRecordListKind.Scan, value: pinned(scanPass.importRecords.taken()) } as ImportRecordList;
    const old = pinned(scanPass.namedImports.moved());
    scanPass.namedImports.become(ArrayHashMap.default2<AstRef, Pinned<NamedImport>, AutoContext, typeof AutoContext>(AutoContext));
    p.namedImports.become(old);
    if (ts) {
      const old = pinned(scanPass.usedSymbols.moved());
      scanPass.usedSymbols.become(StringArrayHashMap.default2<ParsePassSymbolUse>());
      p.parsePassSymbolUses = old;
    }
    const result = failureOf(() => Parser.scanImportsWith(p), ThrownJsParserErrorError);
    const ref = new Ref<ImportRecordList>(p.importRecords);
    const scan = pinned(importRecordListTakeScan(ref));
    p.importRecords = ref.value;
    scanPass.importRecords.become(scan);
    const old2 = pinned(p.namedImports.moved());
    p.namedImports.become(ArrayHashMap.default2<AstRef, Pinned<NamedImport>, AutoContext, typeof AutoContext>(AutoContext));
    scanPass.namedImports.become(old2);
    const usedSymbols = p.parsePassSymbolUses;
    p.parsePassSymbolUses = null;
    if (usedSymbols !== null) scanPass.usedSymbols.become(usedSymbols);
    if (result instanceof ThrownJsParserErrorError) throw result;
  }

  static scanImportsWith<TS extends boolean>(p: P<TS, true>): void {
    "use cold";
    // The problem with our scan pass approach is type-only imports.
    // We don't have accurate symbol counts.
    // So we don't have a good way to distinguish between a type-only import and not.
    // Pre-size the name-keyed usage map so the scan pass doesn't
    // re-hash it one identifier reference at a time (≈ one tracked
    // symbol per 16 source bytes). `ensureTotalCapacity` is a no-op
    // when the map already retains enough capacity from a prior file.
    if (p.typescript) p.parsePassSymbolUses!.inner.ensureTotalCapacity(Math.trunc(cowDeref_U8s(p.source.contents).length / 16));
    // Parse the file in the first pass, but do not bind symbols
    const opts = pinned(
      new ParseStatementOptions(
        /* tsDecorators */ null,
        LexicalDecl.Forbid,
        StatementScope.Module,
        /* isExport */ false,
        /* isUsingStatement */ false,
        /* isNameOptional */ false,
        /* isTypescriptDeclare */ false,
        /* isForLoopInit */ false,
        /* allowDirectivePrologue */ true,
      ),
    );
    // Parsing seems to take around 2x as much time as visiting.
    // Which makes sense.
    // June 4: "Parsing took: 18028000"
    // June 4: "Rest of this took: 8003000"
    const result = caught((): Pinned<Vec<Stmt>> => p.parseStmtsUpTo(T.TEndOfFile, opts), ThrownJsParserErrorError);
    if (!!(result instanceof ThrownJsParserErrorError)) {
      const e = result.error;
      if (e.kind === ErrorKind.StackOverflow) {
        // The lexer location won't be totally accurate, but it's kind of helpful.
        pLog(p).addError(p.source, p.lexer.loc(), letters("Maximum call stack size exceeded"));
        return;
      }
      throw new ThrownJsParserErrorError(e);
    }
    //
    if (p.typescript) {
      const ref = new Ref<ImportRecordList>(p.importRecords);
      const mut = importRecordListItemsMut(ref);
      p.importRecords = ref.value;
      for (const importRecord of mut) {
        // Mark everything as unused
        // Except:
        // - export * as ns from 'foo';
        // - export * from 'foo';
        // - import 'foo';
        // - import("foo")
        // - require("foo")
        const newUnused =
          (importRecord.flags & FLAGS_IS_UNUSED) !== 0 ||
          (importRecord.kind === ImportKind.Stmt &&
            (importRecord.flags & FLAGS_WAS_ORIGINALLY_BARE_IMPORT) === 0 &&
            (importRecord.flags & FLAGS_CALLS_RUNTIME_RE_EXPORT_FN) === 0);
        if (newUnused) importRecord.flags = (importRecord.flags | FLAGS_IS_UNUSED) >>> 0;
        else importRecord.flags = (importRecord.flags & ~FLAGS_IS_UNUSED) >>> 0;
      }
      const ref2 = new Ref<ImportRecordList>(p.importRecords);
      const importRecords = importRecordListItemsMut(ref2);
      p.importRecords = ref2.value;
      const iter = pinned(p.parsePassSymbolUses!.inner.iterator());
      for (;;) {
        const entry = iter.next<ParsePassSymbolUse, Aim<ParsePassSymbolUse>>();
        if (entry === null) break;
        const val = entry.valuePtr;
        if (aimed<ParsePassSymbolUse>(val).used) {
          const at = aimed<ParsePassSymbolUse>(val).importRecordIndex;
          importRecords[at].flags = (importRecords[at].flags & ~FLAGS_IS_UNUSED) >>> 0;
        }
      }
    }
    // Symbol use counts are unavailable
    // So we say "did we parse any JSX?"
    // if yes, just automatically add the import so that .bun knows to include the file.
    if (p.options.jsx.parse && p.needsJsxImport) {
      // `addImportRecord` requires `&'a [u8]`, but borrowing
      // `p.options` would conflict with `&mut p`, so copy into the arena.
      const importSource = allocSliceCopy2(p.options.jsx.getImportSource());
      const classicImportSource = allocSliceCopy2(cowDeref_U8s(p.options.jsx.classicImportSource));
      // Ensure we have both classic and automatic
      // This is to handle cases where they use fragments in the automatic runtime
      addImportRecord(p, ImportKind.Require, 0, importSource);
      addImportRecord(p, ImportKind.Require, 0, classicImportSource);
    }
  }

  intoLazyExportAst(expr: Expr, runtimeApiCall: Bytes, symbols: Pinned<Vec<Pinned<AstSymbol>>>): Result {
    const self = this;
    const p = init(self.log, self.source, self.define, self.lexer, self.options, false, false);
    // Instead of doing "should_fold_typescript_constant_expressions or features.minify_syntax"
    // Let's enable this flag file-wide
    if (p.options.features.minifySyntax || p.options.features.inlining) p.shouldFoldTypescriptConstantExpressions = true;
    // If we added to `p.symbols` it's going to fuck up all the indices
    // in the `symbols` array.
    // The buffer is already arena-backed, so this is a plain move.
    p.symbols.become(symbols);
    prepareForVisitPass(p);
    let finalExpr = expr;
    // TOML date/time literals become `Temporal.*.from("...")` calls over
    // a real unbound symbol, so the chunk renamer reserves the name
    // instead of letting a user `Temporal` binding capture it.
    if (p.options.lowerTomlDatetimes) {
      let temporalRef: AstRef | null = null;
      const ref = new Ref<Expr>(finalExpr);
      const ref2 = new Ref<u64 | null>(temporalRef);
      try {
        lowerDateTimeLiterals(p, ref, ref2);
      } finally {
        finalExpr = ref.value;
        temporalRef = ref2.value;
      }
    }
    // Optionally call a runtime API function to transform the expression
    if (runtimeApiCall.length !== 0) {
      const argsSlice = allocSliceFillWith(1, given => expr);
      const args = pinned(vecFromArenaSlice(argsSlice));
      finalExpr = callRuntime(p, expr.loc, runtimeApiCall, args);
    }
    const nsExportPart = pinned(
      new Part(
        /* stmts */ [],
        /* scopes */ [],
        /* importRecordIndices */ new Vec<u32>(),
        /* declaredSymbols */ DeclaredSymbolList.default(),
        ArrayHashMap.default2<AstRef, Use, AutoContext, typeof AutoContext>(AutoContext),
        /* importSymbolPropertyUses */ null,
        /* dependencies */ new Vec<Dependency>(),
        /* canBeRemovedIfUnused */ true,
        /* forceTreeShaking */ false,
        PartTag.None,
      ),
    );
    const box = boxed<AstExprData>(finalExpr.data);
    const stmts = allocSliceFillWith(1, (given: usize): Stmt => new Stmt(expr.loc, { kind: AstStmtDataKind.SLazyExport, value: box }));
    const stmts2 = storeSliceFromPinned(stmts);
    const symbolUses = pinned(takeSymbolUses(p));
    const part = pinned(
      new Part(
        stmts2,
        /* scopes */ [],
        /* importRecordIndices */ new Vec<u32>(),
        /* declaredSymbols */ DeclaredSymbolList.default(),
        symbolUses.moved(),
        /* importSymbolPropertyUses */ null,
        /* dependencies */ new Vec<Dependency>(),
        /* canBeRemovedIfUnused */ false,
        /* forceTreeShaking */ false,
        PartTag.None,
      ),
    );
    const parts = pinned(roomy<Pinned<Part>>(2));
    parts.push(nsExportPart);
    parts.push(part);
    let exportsKind: ExportsKind;
    block: {
      if (expr.data.kind === AstExprDataKind.EUndefined) {
        const ext = self.source.path.getName().ext;
        if (isText(ext, ".cjs")) {
          exportsKind = ExportsKind.Cjs;
          break block;
        }
        if (isText(ext, ".mjs")) {
          exportsKind = ExportsKind.Esm;
          break block;
        }
      }
      exportsKind = ExportsKind.None;
    }
    return { kind: ResultKind.Ast, value: toAst(p, parts, exportsKind, WrapMode.None, NOTHING, []) };
  }

  withParse<TS extends Exact<boolean>>(cache: TranspilerCache | null, ts: TS): Result {
    "use inline";
    const { options, lexer, log, source, define, origErrorCount } = this;
    // `P.log` and `Lexer.log` are both `NonNull<Log>` (see P.rs / lexer.rs
    // field docs), so handing the same raw pointer to both is defined —
    // no `&mut` is materialized.
    const p = init(log, source, define, lexer, options, ts, false);
    // Instead of doing "should_fold_typescript_constant_expressions or features.minify_syntax"
    // Let's enable this flag file-wide
    if (p.options.features.minifySyntax || p.options.features.inlining) p.shouldFoldTypescriptConstantExpressions = true;
    // Pre-sized to typical worst-case binary-expression nesting depth.
    p.binaryExpressionSimplifyStack.become(roomy<Pinned<Binary>>(47));
    if (p.options.bundle) p.takeRooms();
    // Consume a leading hashbang comment
    let hashbang: Bytes = NOTHING;
    if (p.lexer.token === T.THashbang) {
      hashbang = p.lexer.identifier;
      viaJsParserLexerError(() => p.lexer.next());
    }
    // The first token may already have logged an error; halt before the early returns below.
    if (pLog(p).errors > origErrorCount) throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
    // Detect a leading "// @bun" pragma
    if (p.options.features.dontBundleTwice) {
      const pragma = Parser.hasBunPragma(cowDeref_U8s(source.contents), hashbang.length !== 0);
      if (pragma !== null) return { kind: ResultKind.AlreadyBundled, value: pragma };
    }
    let parsedForCache: Aim<ParsedForCache | null> | null = null;
    // We must check the cache only after we've consumed the hashbang and leading // @bun pragma
    // We don't want to ever put files with `// @bun` into this cache, as that would be wasteful.
    if (RUNTIME_TRANSPILER_CACHE) {
      if (cache !== null) {
        // `Path.isNodeModule`/`isJsxFile` live on the resolver
        // `fs::Path` (not the logger stub) — their bodies are inlined here.
        const name = p.source.path.getName();
        const isNodeModule = lastIndexOf(name.dir, NM) !== null;
        const isJsxFile = hasSuffixComptime(name.filename, letters(".jsx")) || hasSuffixComptime(name.filename, letters(".tsx"));
        const cacheLookup = cache.get(p.source, p.options, p.options.jsx.parse && (!isNodeModule || isJsxFile));
        switch (cacheLookup.kind) {
          case CacheLookupKind.Hit:
            return { kind: ResultKind.Cached };
          case CacheLookupKind.Miss: {
            const parsed = cacheLookup.value;
            parsedForCache = parsed;
            break;
          }
          case CacheLookupKind.Skipped:
            break;
        }
      }
    }
    // Parse the file in the first pass, but do not bind symbols
    const opts = pinned(
      new ParseStatementOptions(
        /* tsDecorators */ null,
        LexicalDecl.Forbid,
        StatementScope.Module,
        /* isExport */ false,
        /* isUsingStatement */ false,
        /* isNameOptional */ false,
        /* isTypescriptDeclare */ false,
        /* isForLoopInit */ false,
        /* allowDirectivePrologue */ true,
      ),
    );
    // Parsing seems to take around 2x as much time as visiting.
    // Which makes sense.
    // June 4: "Parsing took: 18028000"
    // June 4: "Rest of this took: 8003000"
    const result = caught((): Pinned<Vec<Stmt>> => p.parseStmtsUpTo(T.TEndOfFile, opts), ThrownJsParserErrorError);
    if (result instanceof ThrownJsParserErrorError) {
      const e = result.error;
      if (e.kind === ErrorKind.StackOverflow) {
        // The lexer location won't be totally accurate, but it's kind of helpful.
        pLog(p).addError<Bytes>(p.source, p.lexer.loc(), letters("Maximum call stack size exceeded"));
        // Return a SyntaxError so that we reuse existing code for handling errors.
        throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
      }
      throw new ThrownJsParserErrorError(e);
    }
    const s = result;
    const stmts = babyVecIntoBumpSliceMut(s);
    // Halt parsing right here if there were any errors
    // This fixes various conditions that would cause crashes due to the AST being in an invalid state while visiting
    // In a number of situations, we continue to parsing despite errors so that we can report more errors to the user
    //   Example where NOT halting causes a crash: A TS enum with a number literal as a member name
    //     https://discord.com/channels/876711213126520882/876711213126520885/1039325382488371280
    if (pLog(p).errors > origErrorCount) throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
    // `keepDirectives` leaves each directive where it is written.
    let directives: Lasting<Stmt[]>;
    let stmts2: Lasting<Stmt[]>;
    if (p.options.keepDirectives) {
      directives = [];
      stmts2 = stmts;
    } else {
      const parts = splitDirectivePrologue(stmts);
      directives = parts[0];
      stmts2 = parts[1];
    }
    // A second guard dropped at end of `_parse` restores the previous action.
    prepareForVisitPass(p);
    if (reactCompilerModeIsEnabled(p.options.features.reactCompiler)) {
      const rcOptions = pinned(
        new ReactCompilerOptions(
          /* filename */ null,
          /* compilationMode */ null,
          /* panicThreshold */ null,
          /* target */ null,
          EnvironmentConfig.default(),
          /* dynamicGating */ null,
          /* outputMode */ reactCompilerModeIsSsr(p.options.features.reactCompiler) ? "ssr" : null,
          p.options.features.reactCompilerParseTestPragmas,
        ),
      );
      const optOut = hasModuleScopeOptOut(directives);
      const importBindings = pinned(collectImportBindings(stmts2, importRecordListItems(p.importRecords), p.symbols.all()));
      p.reactCompiler = ReactCompilerState.new(rcOptions, optOut, importBindings);
    }
    const before = pinned(new Vec<Pinned<Part>>());
    const after = pinned(new Vec<Pinned<Part>>());
    const parts = pinned(roomy<Pinned<Part>>(stmts2.length + 2));
    const hoistedMocks = pinned(new Vec<Pinned<Part>>());
    const importsAfterHoistedMocks = pinned(new Vec<Pinned<Part>>());
    // The bundler requires a part for generated module wrappers. This
    // part must be at the start as it is referred to by index.
    if (p.options.bundle) before.push(Part.default());
    // --inspect-brk
    if (p.options.features.setBreakpointOnFirstLine) {
      const debuggerStmts = allocSliceFillWith(
        1,
        (given: usize): Stmt => new Stmt(LOC_EMPTY, { kind: AstStmtDataKind.SDebugger, value: Debugger.default() }),
      );
      before.push(
        new Part(
          storeSliceFromPinned(debuggerStmts),
          /* scopes */ [],
          /* importRecordIndices */ new Vec<u32>(),
          /* declaredSymbols */ DeclaredSymbolList.default(),
          ArrayHashMap.default2<AstRef, Use, AutoContext, typeof AutoContext>(AutoContext),
          /* importSymbolPropertyUses */ null,
          /* dependencies */ new Vec<Dependency>(),
          /* canBeRemovedIfUnused */ false,
          /* forceTreeShaking */ false,
          PartTag.None,
        ),
      );
    }
    // When "using" declarations appear at the top level, we change all TDZ
    // variables in the top-level scope into "var" so that they aren't harmed
    // when they are moved into the try/catch statement that lowering will
    // generate.
    //
    // This is necessary because exported function declarations must be hoisted
    // outside of the try/catch statement because they can be evaluated before
    // this module is evaluated due to ESM cross-file function hoisting. And
    // these function bodies might reference anything else in this scope, which
    // must still work when those things are moved inside a try/catch statement.
    //
    // Before:
    //
    //   using foo = get()
    //   export function fn() {
    //     return [foo, new Bar]
    //   }
    //   class Bar {}
    //
    // After ("fn" is hoisted, "Bar" is converted to "var"):
    //
    //   export function fn() {
    //     return [foo, new Bar]
    //   }
    //   try {
    //     var foo = get();
    //     var Bar = class {};
    //   } catch (_) {
    //     ...
    //   } finally {
    //     ...
    //   }
    //
    // This is also necessary because other code might be appended to the code
    // that we're processing and expect to be able to access top-level variables.
    p.willWrapModuleInTryCatchForUsing = shouldLowerUsingDeclarations(p, stmts2);
    // Bind symbols in a second pass over the AST. I started off doing this in a
    // single pass, but it turns out it's pretty much impossible to do this
    // correctly while handling arrow functions because of the grammar
    // ambiguities.
    //
    // Note that top-level lowered "using" declarations disable tree-shaking
    // because we only do tree-shaking on top-level statements and lowering
    // a top-level "using" declaration moves all top-level statements into a
    // nested scope.
    const asksUsesTestApi = parsedForCache !== null;
    if (!p.options.treeShaking || p.willWrapModuleInTryCatchForUsing) {
      // When tree shaking is disabled, everything comes in a single part
      appendPart(p, parts, stmts2);
    } else {
      const mockHoistOrder = p.options.features.injectJestGlobals || asksUsesTestApi ? planMockHoisting(p, stmts2) : null;
      // Preprocess TypeScript enums to improve code generation. Otherwise
      // uses of an enum before that enum has been declared won't be inlined:
      //
      //   console.log(Foo.FOO) // We want "FOO" to be inlined here
      //   const enum Foo { FOO = 0 }
      //
      // The TypeScript compiler itself contains code with this pattern, so
      // it's important to implement this optimization.
      // `Loc` lacks `Hash` (logger crate), so the
      // `scopesInOrderForEnum` lookups linear-scan `keys()` —
      // fine at small N (one
      // entry per top-level `enum`). `scopeOrderToVisit` is
      // `&'a [_]` (a `Copy` cursor) so save/restore is a plain value
      // copy.
      const preprocessedEnums = pinned(new Vec<Pinned<Vec<Pinned<Part>>>>());
      let preprocessedEnumI: usize = 0;
      if (p.scopesInOrderForEnum.count() > 0) {
        for (let i = 0; i < stmts2.length; i++) {
          if (stmts2[i].data.kind === AstStmtDataKind.SEnum) {
            const oldScopesInOrder = p.scopeOrderToVisit;
            const all = p.scopesInOrderForEnum.getKeys();
            const idx = positionFrom(0, all.length, i2 => all[i2] === stmts2[i].loc)!;
            // Map stores `&'a [ScopeOrder]`; shared borrow may freely alias the inner
            // re-lookup performed by `append_part → visit_stmts`.
            p.scopeOrderToVisit = p.scopesInOrderForEnum.getValues<
              Lasting<ScopeOrder[]>,
              Vec<Lasting<ScopeOrder[]>>,
              Lasting<ScopeOrder[]>
            >()[idx];
            const enumParts = pinned(new Vec<Pinned<Part>>());
            const sliced = allocSliceCopy([stmts2[i]]);
            appendPart(p, enumParts, sliced);
            preprocessedEnums.push(enumParts);
            p.scopeOrderToVisit = oldScopesInOrder;
          }
        }
      }
      // When tree shaking is enabled, each top-level statement is potentially a separate part.
      for (let i = 0; i < stmts2.length; i++) {
        const stmt = stmts2[i];
        const movedParts =
          mockHoistOrder !== null && mockHoistOrder[i] === MockHoistOrder.BeforeHoisted
            ? before
            : mockHoistOrder !== null && mockHoistOrder[i] === MockHoistOrder.Hoisted
              ? hoistedMocks
              : mockHoistOrder !== null && mockHoistOrder[i] === MockHoistOrder.LoweredImport
                ? importsAfterHoistedMocks
                : null;
        if (movedParts !== null) {
          const sliced = allocSliceCopy([stmt]);
          appendPart(p, movedParts, sliced);
          continue;
        }
        const data = stmt.data;
        switch (data.kind) {
          case AstStmtDataKind.SLocal: {
            const local = data.value;
            if (vecLenU32(storeRefAsPtr<Pinned<Local>>(local)!.decls) > 1) {
              for (const decl of vecSlice<Vec<Pinned<Decl>>, Pinned<Decl>>(storeRefAsPtr<Pinned<Local>>(local)!.decls)) {
                const kind = storeRefAsPtr<Pinned<Local>>(local)!.kind;
                const isExport = storeRefAsPtr<Pinned<Local>>(local)!.isExport;
                const origin = storeRefAsPtr<Pinned<Local>>(local)!.origin;
                const decls = pinned(vecInitOne(pinned(decl.copy())));
                const local2 = pinned(new Local(kind, decls.moved(), isExport, origin));
                const newStmt = pS(p, local2, stmt.loc);
                const sliced = allocSliceCopy([newStmt]);
                appendPart(p, parts, sliced);
              }
            } else {
              const sliced = allocSliceCopy([stmt]);
              appendPart(p, parts, sliced);
            }
            break;
          }
          case AstStmtDataKind.SImport:
          case AstStmtDataKind.SExportFrom:
          case AstStmtDataKind.SExportStar: {
            // Move imports (and import-like exports) to the top of the file to
            // ensure that if they are converted to a require() call, the effects
            // will take place before any other statements are evaluated.
            // If we aren't doing any format conversion, just keep these statements
            // inline where they were. Exports are sorted so order doesn't matter:
            // https://262.ecma-international.org/6.0/#sec-module-namespace-exotic-objects.
            // However, this is likely an aesthetic issue that some people will
            // complain about. In addition, there are code transformation tools
            // such as TypeScript and Babel with bugs where the order of exports
            // in the file is incorrectly preserved instead of sorted, so preserving
            // the order of exports ourselves here may be preferable.
            const partsList = p.options.bundle ? before : parts;
            const sliced = allocSliceCopy([stmt]);
            appendPart(p, partsList, sliced);
            break;
          }
          case AstStmtDataKind.SClass: {
            const class_ = data.value;
            // Move class export statements to the top of the file if we can
            // This automatically resolves some cyclical import issues
            // https://github.com/kysely-org/kysely/issues/412
            const shouldMove = !p.options.bundle && storeRefAsPtr<Pinned<Class>>(class_)!.class_.canBeMoved();
            const sliced = allocSliceCopy([stmt]);
            const appended = appendPart(p, parts, sliced);
            // `Part` isn't `Copy`; pop+push instead of last+truncate.
            if (shouldMove && appended) before.push((parts.length > 0 ? parts.pop() : null)!);
            break;
          }
          case AstStmtDataKind.SExportDefault: {
            const value = data.value;
            // We move export default statements when we can
            // This automatically resolves some cyclical import issues in packages like luxon
            // https://github.com/oven-sh/bun/issues/1961
            const shouldMove = !p.options.bundle && storeRefAsPtr<Pinned<ExportDefault>>(value)!.canBeMoved();
            const sliced = allocSliceCopy([stmt]);
            const appended = appendPart(p, parts, sliced);
            if (shouldMove && appended) before.push((parts.length > 0 ? parts.pop() : null)!);
            break;
          }
          case AstStmtDataKind.SEnum: {
            // `Part` isn't `Clone`; move out the
            // pre-visited parts instead of `appendSlice`.
            const enumParts = pinned(preprocessedEnums.room[preprocessedEnumI].moved());
            preprocessedEnums.room[preprocessedEnumI].become(new Vec<Pinned<Part>>());
            for (const part of enumParts.all()) parts.push(part);
            preprocessedEnumI++;
            const keys = p.scopesInOrderForEnum.getKeys();
            const idx = positionFrom(0, keys.length, i2 => keys[i2] === stmt.loc)!;
            const enumScopeCount = p.scopesInOrderForEnum.getValues<
              Lasting<ScopeOrder[]>,
              Vec<Lasting<ScopeOrder[]>>,
              Lasting<ScopeOrder[]>
            >()[idx].length;
            // Advance the shared-slice cursor past this enum's scopes.
            p.scopeOrderToVisit = subarray(p.scopeOrderToVisit, enumScopeCount);
            break;
          }
          default: {
            const sliced = allocSliceCopy([stmt]);
            appendPart(p, parts, sliced);
          }
        }
      }
    }
    // If there were errors while visiting, also halt here
    if (pLog(p).errors > origErrorCount) throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
    // `perf::Ctx` ends the span in its `Drop` impl — bind it for the rest of `_parse`.
    let usesDirname: boolean = p.symbols.room[refInnerIndex(p.dirnameRef)].useCountEstimate > 0;
    let usesFilename: boolean = p.symbols.room[refInnerIndex(p.filenameRef)].useCountEstimate > 0;
    // Handle dirname and filename at bundle-time
    // We always inject it at the top of the module
    //
    // This inlines
    //
    //    var __dirname = "foo/bar"
    //    var __filename = "foo/bar/baz.js"
    //
    if (p.options.bundle || !p.options.features.commonjsAtRuntime) {
      if (usesDirname || usesFilename) {
        const count = bitOf(usesDirname) + bitOf(usesFilename);
        const declaredSymbols = pinned(DeclaredSymbolList.initCapacity(count));
        const decls = allocSliceFillWith(count, (given): Pinned<Decl> => Decl.default());
        if (usesDirname) {
          const binding = pB(p, pinned(new AstBIdentifier(p.dirnameRef)), LOC_EMPTY);
          const data = cStrRefFrom_41(p.source.path.getName().dir);
          const next = pinned(
            new Decl(
              binding,
              newExpr(
                p,
                pinned(
                  new EString(
                    data,
                    /* next */ null,
                    /* end */ null,
                    /* ropeLen */ 0,
                    /* preferTemplate */ false,
                    /* isUtf16 */ false,
                    /* tomlDatetime */ null,
                  ),
                ),
                LOC_EMPTY,
                ownIntoDataStore,
              ),
            ),
          );
          decls[0] = next;
          declaredSymbols.appendAssumeCapacity(new DeclaredSymbol(p.dirnameRef, true));
        }
        if (usesFilename) {
          const next = pinned(
            new Decl(
              pB(p, pinned(new AstBIdentifier(p.filenameRef)), LOC_EMPTY),
              newExpr(
                p,
                pinned(
                  new EString(
                    /* data */ p.source.path.text,
                    /* next */ null,
                    /* end */ null,
                    /* ropeLen */ 0,
                    /* preferTemplate */ false,
                    /* isUtf16 */ false,
                    /* tomlDatetime */ null,
                  ),
                ),
                LOC_EMPTY,
                ownIntoDataStore,
              ),
            ),
          );
          decls[bitOf(usesDirname)] = next;
          declaredSymbols.appendAssumeCapacity(new DeclaredSymbol(p.filenameRef, true));
        }
        const partStmts = allocSliceFillWith(1, given => {
          const dl = pinned(vecInitCapacity<Pinned<Decl>>(decls.length));
          for (const d of decls) {
            const old = pinned(d.moved());
            d.become(Decl.default());
            vecAppendAssumeCapacity_Decl(dl, old);
          }
          return pS(p, pinned(new Local(AstSKind.KVar, /* decls */ dl.moved(), /* isExport */ false, LocalOrigin.Normal)), LOC_EMPTY);
        });
        before.push(
          new Part(
            storeSliceFromPinned(partStmts),
            /* scopes */ [],
            /* importRecordIndices */ new Vec<u32>(),
            declaredSymbols.moved(),
            ArrayHashMap.default2<AstRef, Use, AutoContext, typeof AutoContext>(AutoContext),
            /* importSymbolPropertyUses */ null,
            /* dependencies */ new Vec<Dependency>(),
            /* canBeRemovedIfUnused */ false,
            /* forceTreeShaking */ false,
            PartTag.DirnameFilename,
          ),
        );
        usesDirname = false;
        usesFilename = false;
      }
    }
    // Finalize referenced-export tracking for `import("str")` /
    // `require("str")`. Several namespace refs may exist for one import
    // record (the synthetic ref from `transposeImport` plus a
    // `const ns = …` / `.then(ns => …)` / `{...rest}` local). A record is
    // fully tracked only when *every* such ref had all its uses accounted
    // for (`use_count_estimate == 0`); the alias set is the union across
    // them. Untracked records get no entry and keep every export.
    if (p.importsToConvertFromDynamicImport.length !== 0) {
      const byRecord = pinned(ArrayHashMap.default2<u32, Pinned<PerRecord>, AutoContext, typeof AutoContext>(AutoContext));
      // A namespace ref is listed once per registration and once per
      // destructure of it; its alias map only needs one walk.
      const seenNamespace = pinned(HashMap.default2<[AstRef, u32], true, AutoHashContext, typeof OfAutoHashContext2>(OfAutoHashContext2));
      const end = p.importsToConvertFromDynamicImport.length;
      for (let i = 0; i < end; i++) {
        const d = p.importsToConvertFromDynamicImport.room[i];
        const nsRef = d.namespace.ref_;
        const { importRecordId, scope } = d;
        const symbol = p.symbols.room[refInnerIndex(nsRef)];
        // `mustNotBeRenamed` / `containsDirectEval` cover
        // direct `eval()` (or `with`) in scope, which can read the
        // namespace by name without a tracked property access. A
        // linked symbol was merged with another declaration (a
        // hoisted `var`, a parameter), so its own use count says
        // nothing.
        // A source-visible local escapes when it has uses nobody
        // accounted for; the synthetic per-`import()` ref (never
        // referenced in source) escapes when its one consumer did not.
        const tracked = p.namespaceTrackedUses.get(nsRef, autoHashContextCtxHash_AstRef, autoHashContextCtxEql_AstRef) ?? 0;
        const escaped =
          (p.dynamicImportNamespaceLocals.containsKey(nsRef, autoHashContextCtxHash_AstRef)
            ? symbol.useCountEstimate > tracked || tracked === 0xffffffff
            : tracked === 0) ||
          symbol.mustNotBeRenamed() ||
          symbol.hasLink() ||
          (scope !== null && storeRefAsPtr<Pinned<Scope>>(scope)!.containsDirectEval) ||
          p.dynamicImportEscapedRecords.containsKey(importRecordId, autoHashContextCtxHash_U32);
        const entry = handleOom<Pinned<GetOrPutResult<u32, Pinned<PerRecord>, Aim<u32>, Pinned<PerRecord>>>>(
          byRecord.getOrPut_4(importRecordId, PerRecord.default),
        );
        if (!entry.foundExisting) entry.valuePtr.become(PerRecord.default2());
        const rec = entry.valuePtr;
        rec.escaped ||= escaped;
        if (rec.escaped || seenNamespace.insertTrue([nsRef, importRecordId], true, autoHashContextCtxEql_AstRefAndU32) !== null) continue;
        const map = p.importItemsForNamespace.get(nsRef, autoHashContextCtxHash_AstRef, autoHashContextCtxEql_AstRef);
        if (map === null) continue;
        const all = map.inner.getKeys();
        const values = map.inner.getValues<LocRef, Vec<LocRef>, LocRef>();
        const count = Math.min(all.length, values.length);
        for (let i2 = 0; i2 < count; i2++) {
          const key = all[i2];
          const locRef = values[i2];
          const local = locRef.ref_;
          // A destructured local that is never read does not keep
          // its export alive — unless it was merged with another
          // declaration or a direct `eval` can read it by name.
          if (refIsValid(local)) {
            const symbol2 = p.symbols.room[refInnerIndex(local)];
            if (symbol2.useCountEstimate === 0 && !symbol2.hasLink() && !symbol2.mustNotBeRenamed()) continue;
          }
          const alias = allocSliceCopy2(key);
          rec.aliases.push(alias);
          const importRecords = importRecordListItems(p.importRecords);
          const isRequireMarker2 = importRecordId < importRecords.length && isRequireMarker(importRecords[importRecordId], key);
          // A read off `ns` (an item already), or a local a pattern
          // binds. Assigning to either, or reaching the local through
          // a hoisting merge or a direct `eval`, keeps the read as
          // written.
          let holds: boolean =
            refIsValid(local) &&
            !isRequireMarker2 &&
            (p.isImportItem.containsKey(local, autoHashContextCtxHash_AstRef) ||
              p.dynamicImportDestructuredLocals.containsKey(local, autoHashContextCtxHash_AstRef)) &&
            !p.symbols.room[refInnerIndex(nsRef)].hasBeenAssignedTo();
          if (holds) {
            const x = p.dynamicImportNamespaceLocals.get(nsRef, autoHashContextCtxHash_AstRef, autoHashContextCtxEql_AstRef);
            holds = x === null || x.length === 1;
          }
          const isItem =
            holds &&
            holdsFor(
              p.symbols.room[refInnerIndex(local)],
              symbol2 =>
                !symbol2.hasBeenAssignedTo() &&
                !symbol2.hasLink() &&
                !symbol2.mustNotBeRenamed() &&
                !p.namedImports.contains(local, refHash, refEq),
            );
          if (isItem) rec.items.push(new DynamicImportItem(local, alias, nsRef));
          else rec.needsValue = true;
        }
      }
      const byRecordEnd = byRecord.len();
      for (let i = 0; i < byRecordEnd; i++) {
        const importRecordId = byRecord.getKeys()[i];
        const rec = byRecord.valuesMut()[i];
        if (rec.escaped) continue;
        sortPart(rec.aliases.room, 0, rec.aliases.length, (x, y) => orderOfBytes(x, y));
        const list = rec.aliases;
        list.dedupAt((i2, k) => isSame(list.room[i2], list.room[k]));
        const aliases = allocSliceCopy<Bytes>(rec.aliases.all());
        const items2 = allocSliceCopy(rec.items.all());
        p.dynamicImportAliases.putU32(
          importRecordId,
          new DynamicImportUse(
            aliases,
            items2,
            rec.needsValue || p.dynamicImportNeedsObject.containsKey(importRecordId, autoHashContextCtxHash_U32),
          ),
          autoContextHash_U32,
          autoContextEql_U32,
        );
        handleOom2(true);
      }
    }
    // This is a workaround for broken module environment checks in packages like lodash-es
    // https://github.com/lodash/lodash/issues/5660
    let forceEsm: boolean = false;
    if (shouldUnwrapCommonjsToEsm(p)) {
      if (p.importsToConvertFromRequire.length !== 0) {
        const allStmts = allocSliceFillWith(
          p.importsToConvertFromRequire.length,
          (given: usize): Stmt => new Stmt(LOC_EMPTY, { kind: AstStmtDataKind.SEmpty, value: new SEmpty() }),
        );
        before.reserve(p.importsToConvertFromRequire.length);
        let remainingStmts = allStmts;
        const end = p.importsToConvertFromRequire.length;
        for (let i = 0; i < end; i++) {
          const deferredImport = p.importsToConvertFromRequire.room[i];
          const { ref_: nsRef, loc: nsLoc } = deferredImport.namespace;
          const importRecordId = deferredImport.importRecordId;
          const importPartStmts = subarray(remainingStmts, 0, 1);
          const rest = subarray(remainingStmts, 1);
          remainingStmts = rest;
          vecAppend<AstRef>(moduleScopeMut(p).generated, nsRef);
          const next = Stmt.alloc(
            pinned(
              new Import(
                /* namespaceRef */ nsRef,
                /* defaultName */ null,
                /* items */ [],
                /* starNameLoc */ nsLoc,
                /* importRecordIndex */ importRecordId,
                /* isSingleLine */ false,
                /* phaseDefer */ false,
              ),
            ),
            nsLoc,
          );
          importPartStmts[0] = next;
          const declaredSymbols = pinned(DeclaredSymbolList.initCapacity(1));
          declaredSymbols.appendAssumeCapacity(new DeclaredSymbol(nsRef, true));
          // This part has a single symbol, so it may be removed if unused.
          before.push(
            new Part(
              storeSliceFromPinned(importPartStmts),
              /* scopes */ [],
              /* importRecordIndices */ new Vec<u32>(),
              declaredSymbols.moved(),
              ArrayHashMap.default2<AstRef, Use, AutoContext, typeof AutoContext>(AutoContext),
              /* importSymbolPropertyUses */ null,
              /* dependencies */ new Vec<Dependency>(),
              /* canBeRemovedIfUnused */ true,
              /* forceTreeShaking */ false,
              PartTag.ImportToConvertFromRequire,
            ),
          );
        }
      }
      if (p.commonjsNamedExports.inner.count() > 0) {
        const exportNamesLen = p.commonjsNamedExports.inner.getKeys().length;
        const firstExportRefLoc = p.commonjsNamedExports.inner.getValues<
          Pinned<CommonJSNamedExport>,
          Vec<Pinned<CommonJSNamedExport>>,
          Pinned<CommonJSNamedExport>
        >()[0].locRef.loc;
        const exportRefsLen = p.commonjsNamedExports.inner.getValues<
          Pinned<CommonJSNamedExport>,
          Vec<Pinned<CommonJSNamedExport>>,
          Pinned<CommonJSNamedExport>
        >().length;
        if (!p.commonjsNamedExportsDeoptimized) {
          let needsDeclCount: usize = 0;
          for (const exportRef of p.commonjsNamedExports.inner.getValues<
            Pinned<CommonJSNamedExport>,
            Vec<Pinned<CommonJSNamedExport>>,
            Pinned<CommonJSNamedExport>
          >()) {
            needsDeclCount += bitOf(exportRef.needsDecl);
          }
          // This is a workaround for packages which have broken ESM checks
          // If they never actually assign to exports.foo, only check for it
          // and the package specifies type "module"
          // and the package uses ESM syntax
          // We should just say
          // You're ESM and lying about it.
          if ((p.options.moduleType === ModuleType.Esm || p.hasEsModuleSyntax) && needsDeclCount === exportNamesLen) {
            forceEsm = true;
          } else if (needsDeclCount > 0 || p.hasTopLevelFunctionMergedWithVar) {
            const at = refInnerIndex(p.exportsRef);
            p.symbols.room[at].useCountEstimate = (p.symbols.room[at].useCountEstimate + exportRefsLen) >>> 0;
            // `module.constructor` and other uses of `module` need the wrapper.
            deoptimizeCommonjsNamedExports(p);
          } else if (p.symbols.room[refInnerIndex(p.moduleRef)].useCountEstimate > p.moduleExportsRewriteCount) {
            deoptimizeCommonjsNamedExports(p);
          }
        }
        if (!p.commonjsNamedExportsDeoptimized && p.esmExportKeyword.len === 0) {
          p.esmExportKeyword = p.esmExportKeyword.withLoc(firstExportRefLoc);
          p.esmExportKeyword = p.esmExportKeyword.withLen(5);
        }
      }
    }
    if (parts.length < 4 && parts.length > 0 && p.options.features.unwrapCommonjsToEsm) {
      // Specially handle modules shaped like this:
      //
      //   CommonJS:
      //
      //    if (process.env.NODE_ENV === 'production')
      //         module.exports = require('./foo.prod.js')
      //     else
      //         module.exports = require('./foo.dev.js')
      //
      // Find the part containing the actual module.exports = require() statement,
      // skipping over parts that only contain comments, directives, and empty statements.
      // This handles files like:
      //
      //    /*!
      //     * express
      //     * MIT Licensed
      //     */
      //    'use strict';
      //    module.exports = require('./lib/express');
      //
      // When tree-shaking is enabled, each statement becomes its own part, so we need
      // to look across all parts to find the single meaningful statement.
      let stmtAndPart: StmtAndPart | null;
      block: {
        let found: StmtAndPart | null = null;
        const all = parts.all();
        for (let partIdx = 0; partIdx < all.length; partIdx++) {
          // `Part.stmts` is a `StoreSlice<Stmt>` (arena-owned). It is
          // only ever populated from bump-allocated slices in this fn.
          for (const s of all[partIdx].stmts) {
            const data = s.data;
            if (data.kind === AstStmtDataKind.SComment || data.kind === AstStmtDataKind.SDirective || data.kind === AstStmtDataKind.SEmpty)
              continue;
            // If we already found a non-trivial statement, there's more than one
            if (found !== null) {
              stmtAndPart = null;
              break block;
            }
            found = new StmtAndPart(s, partIdx);
          }
        }
        stmtAndPart = found;
      }
      if (stmtAndPart !== null) {
        const { stmt, partIdx: at } = stmtAndPart;
        const part = parts.room[at];
        if (p.symbols.room[refInnerIndex(p.moduleRef)].useCountEstimate === 1) {
          const data = stmt.data;
          if (data.kind === AstStmtDataKind.SExpr) {
            const sExpr = data.value;
            const data2 = storeRefAsPtr<Pinned<SExpr>>(sExpr)!.value.data;
            if (data2.kind === AstExprDataKind.EBinary) {
              const bin = data2.value;
              const left = storeRefAsPtr<Pinned<Binary>>(bin)!.left;
              const right = storeRefAsPtr<Pinned<Binary>>(bin)!.right;
              let ptr = storeRefAsPtr<Pinned<Binary>>(bin)!.op === Code.BinAssign;
              if (ptr) {
                const data = left.data;
                done7: {
                  if (data.kind === AstExprDataKind.EDot) {
                    const d = data.value;
                    if (boxU8sEqPartialEq(storeRefAsPtr<Pinned<Dot>>(d)!.name, letters("exports"))) {
                      const data = storeRefAsPtr<Pinned<Dot>>(d)!.target.data;
                      if (data.kind === AstExprDataKind.EIdentifier && refEql(data.value, p.moduleRef)) {
                        ptr = true;
                        break done7;
                      }
                    }
                  }
                  ptr = false;
                }
              }
              if (ptr) {
                // general case:
                //
                //      module.exports = require("foo");
                //
                const data = right.data;
                let redirectImportRecordIndex: u32 | null;
                if (data.kind === AstExprDataKind.ERequireString) {
                  redirectImportRecordIndex = data.value.importRecordIndex;
                } else {
                  // special case: a module for us to unwrap
                  //
                  //      module.exports = require("react/jsx-runtime")
                  //                       ^ was converted into:
                  //
                  //      import * as Foo from 'bar';
                  //      module.exports = Foo;
                  //
                  // This is what fixes #3537
                  const data = right.data;
                  if (
                    data.kind === AstExprDataKind.EIdentifier &&
                    importRecordListLen(p.importRecords) === 1 &&
                    p.importsToConvertFromRequire.length === 1 &&
                    refEql(p.importsToConvertFromRequire.room[0].namespace.ref_, data.value)
                  ) {
                    // We know it's 0 because there is only one import in the whole file
                    // so that one import must be the one we're looking for
                    redirectImportRecordIndex = 0;
                  } else {
                    redirectImportRecordIndex = null;
                  }
                }
                if (redirectImportRecordIndex !== null) {
                  if (!p.options.isEntryPoint) {
                    part.symbolUses.become(ArrayHashMap.default2<AstRef, Use, AutoContext, typeof AutoContext>(AutoContext));
                    const ref = new Ref<ImportRecordList>(p.importRecords);
                    const move = pinned(importRecordListMoveToBabyList(ref));
                    p.importRecords = ref.value;
                    const old = pinned(p.namedImports.moved());
                    p.namedImports.become(ArrayHashMap.default2<AstRef, Pinned<NamedImport>, AutoContext, typeof AutoContext>(AutoContext));
                    const old2 = pinned(p.namedExports.moved());
                    p.namedExports.become(StringArrayHashMap.default2<NamedExport>());
                    const base = pinned(Ast.emptyIn());
                    return {
                      kind: ResultKind.Ast,
                      value: new Ast(
                        base.approximateNewlineCount,
                        base.hasLazyExport,
                        base.nestedScopeSlotCounts,
                        base.usesExportsRef,
                        base.usesModuleRef,
                        base.usesRequireRef,
                        base.commonjsModuleExportsAssignedDeoptimized,
                        base.forceCjsToEsm,
                        base.commonjsLiftedToEsm,
                        base.exportsKind,
                        base.exportKeyword,
                        base.topLevelAwaitKeyword,
                        /* importRecords */ move.moved(),
                        base.hashbang,
                        base.directives,
                        base.exportDefaultAliasOfImport,
                        base.parts.moved(),
                        base.symbols.moved(),
                        base.moduleScope.moved(),
                        base.charFreq,
                        base.scopeUses,
                        base.exportsRef,
                        base.moduleRef,
                        base.wrapperRef,
                        base.requireRef,
                        /* namedImports */ old.moved(),
                        /* namedExports */ old2.moved(),
                        base.exportStarImportRecords.moved(),
                        base.dynamicImportAliases.moved(),
                        base.topLevelSymbolsToParts.moved(),
                        base.commonjsNamedExports.moved(),
                        /* redirectImportRecordIndex */ redirectImportRecordIndex,
                        base.target,
                        base.tsEnums.moved(),
                        base.hasCommonjsExportNames,
                        base.importMetaRef,
                        base.dependsOnMoreThanSource,
                        base.hasDeferredRequires,
                      ),
                    };
                  }
                }
              }
            }
          }
        }
      }
    }
    // `checkDCE(); module.exports = require('./cjs/...')` (react-dom/index.js in production).
    // The unwrapped require() is already an `import * as ns`, so `export * from` replaces
    // the assignment and the file needs no wrapper (`convertStmtsForChunk` undoes it).
    if (
      p.options.features.unwrapCommonjsToEsm &&
      p.unwrapAllRequires &&
      !p.options.isEntryPoint &&
      !p.hasEsModuleSyntax &&
      p.commonjsNamedExports.inner.count() === 0 &&
      !p.hasTopLevelReturn &&
      !p.hasWithScope &&
      !p.hasTopLevelFunctionMergedWithVar &&
      p.symbols.room[refInnerIndex(p.moduleRef)].useCountEstimate === 1 &&
      p.symbols.room[refInnerIndex(p.exportsRef)].useCountEstimate === 0
    ) {
      let found: Pinned<ModuleExportsOfNamespace> | null;
      block: {
        const all = parts.all();
        for (let partIdx = 0; partIdx < all.length; partIdx++) {
          const stmts = all[partIdx].stmts;
          for (let stmtIdx = 0; stmtIdx < stmts.length; stmtIdx++) {
            const stmt = stmts[stmtIdx];
            const data = stmt.data;
            if (data.kind !== AstStmtDataKind.SExpr) continue;
            const sExpr = data.value;
            const value = storeRefAsPtr<Pinned<SExpr>>(sExpr)!.value;
            const data2 = value.data;
            let leading: Expr | null;
            let assign: Expr;
            if (data2.kind === AstExprDataKind.EBinary && storeRefAsPtr<Pinned<Binary>>(data2.value)!.op === Code.BinComma) {
              const bin = data2.value;
              leading = storeRefAsPtr<Pinned<Binary>>(bin)!.left;
              assign = storeRefAsPtr<Pinned<Binary>>(bin)!.right;
            } else {
              leading = null;
              assign = value;
            }
            const assignData = assign.data;
            if (assignData.kind !== AstExprDataKind.EBinary) continue;
            const bin = assignData.value;
            if (storeRefAsPtr<Pinned<Binary>>(bin)!.op !== Code.BinAssign) continue;
            const data3 = storeRefAsPtr<Pinned<Binary>>(bin)!.left.data;
            {
              if (data3.kind !== AstExprDataKind.EDot) continue;
              const d = data3.value;
              if (!boxU8sEqPartialEq(storeRefAsPtr<Pinned<Dot>>(d)!.name, letters("exports"))) continue;
              const data = storeRefAsPtr<Pinned<Dot>>(d)!.target.data;
              if (data.kind !== AstExprDataKind.EIdentifier || !refEql(data.value, p.moduleRef)) continue;
            }
            const data4 = storeRefAsPtr<Pinned<Binary>>(bin)!.right.data;
            if (data4.kind !== AstExprDataKind.EIdentifier) continue;
            const id = data4.value;
            const deferred = p.importsToConvertFromRequire.all().find(item => refEql(item.namespace.ref_, id)) ?? null;
            if (deferred === null) continue;
            found = new ModuleExportsOfNamespace(
              partIdx,
              stmtIdx,
              leading,
              assign.loc,
              /* namespaceRef */ id,
              /* importRecordIndex */ deferred.importRecordId,
            );
            break block;
          }
        }
        found = null;
      }
      if (found !== null) {
        const found2 = found;
        const at = found2.partIdx;
        const part = parts.room[at];
        const stmtLoc = part.stmts[found2.stmtIdx].loc;
        // Like `sExportStar`: the export star declares its own namespace symbol.
        const name = loadNameFromRef(p, found2.namespaceRef);
        const exportStarRef = newSymbol(p, AstSymbolKind.Other, name);
        vecAppend<AstRef>(moduleScopeMut(p).generated, exportStarRef);
        part.declaredSymbols.append(new DeclaredSymbol(exportStarRef, true));
        const oldStmts = part.stmts;
        const newStmts = pinned(roomy<Stmt>(oldStmts.length + 1));
        newStmts.add(subarray(oldStmts, 0, found2.stmtIdx));
        const leading = found2.leading;
        if (leading !== null) newStmts.push(Stmt.alloc(pinned(new SExpr(leading, false)), stmtLoc));
        newStmts.push(Stmt.alloc(pinned(new ExportStar(exportStarRef, null, found2.importRecordIndex)), found2.assignLoc));
        newStmts.add(subarray(oldStmts, found2.stmtIdx + 1));
        part.stmts = newStmts.all();
        // The assignment was the only use of `module` and one use of `ns`.
        part.symbolUses.swapRemoveRef(p.moduleRef);
        p.symbols.room[refInnerIndex(p.moduleRef)].useCountEstimate = 0;
        const uses = part.symbolUses.getPtrMutRef(found2.namespaceRef);
        if (uses !== null && useCountEstimate(aimed<u32>(uses)) > 1) {
          const ref = new Ref<u32>(aimed<u32>(uses));
          useSubtract(ref, 1);
          aim<u32>(uses, ref.value);
        } else {
          part.symbolUses.swapRemoveRef(found2.namespaceRef);
        }
        const at2 = refInnerIndex(found2.namespaceRef);
        const nsSymbol = p.symbols.room[at2];
        nsSymbol.useCountEstimate = Math.max(nsSymbol.useCountEstimate - 1, 0);
        let nsIsUnused = nsSymbol.useCountEstimate === 0;
        if (nsIsUnused) {
          const stringArrayHashMap = p.importItemsForNamespace.get(
            found2.namespaceRef,
            autoHashContextCtxHash_AstRef,
            autoHashContextCtxEql_AstRef,
          );
          nsIsUnused = !(stringArrayHashMap !== null && stringArrayHashMap.inner.count() > 0);
        }
        if (nsIsUnused) {
          // Drop the unused `import * as ns` part, keeping the other imports in order.
          const all = before.all();
          let i: usize | null = null;
          let count = 0;
          for (const item of all) {
            if (item.tag === PartTag.ImportToConvertFromRequire && item.declaredSymbols.refs().some(x => refEql(x, found2.namespaceRef))) {
              i = count;
              break;
            }
            count++;
          }
          if (i !== null) before.remove(i);
        }
        if (p.esmExportKeyword.len === 0) {
          p.esmExportKeyword = p.esmExportKeyword.withLoc(stmtLoc);
          p.esmExportKeyword = p.esmExportKeyword.withLen(5);
        }
      }
    }
    // Analyze cross-part dependencies for tree shaking and code splitting.
    // The if/else-if/else-match below exhaustively assigns this on every path.
    const exportsRefUsageCount = p.symbols.room[refInnerIndex(p.exportsRef)].useCountEstimate;
    const usesExportsRef = exportsRefUsageCount > 0;
    if (usesExportsRef && p.commonjsNamedExports.inner.count() > 0 && !forceEsm) deoptimizeCommonjsNamedExports(p);
    const usesModuleRef = p.symbols.room[refInnerIndex(p.moduleRef)].useCountEstimate > 0;
    let wrapMode: WrapMode = WrapMode.None;
    // Checked after `toAst`, which marks TypeScript type-only imports unused.
    let rejectImportStatements: boolean = false;
    let exportsKind: ExportsKind;
    if (isDeoptimizedCommonjs(p)) {
      exportsKind = ExportsKind.Cjs;
    } else if (p.esmExportKeyword.len > 0 || p.topLevelAwaitKeyword.len > 0) {
      exportsKind = ExportsKind.Esm;
    } else if (usesExportsRef || usesModuleRef || p.hasTopLevelReturn || p.hasWithScope) {
      exportsKind = ExportsKind.Cjs;
      if (p.options.features.commonjsAtRuntime) {
        wrapMode = WrapMode.BunCommonjs;
        rejectImportStatements = true;
      }
    } else {
      switch (p.options.moduleType) {
        case ModuleType.Cjs:
          // ".cjs" or ".cts" or ("type: commonjs" and (".js" or ".jsx" or ".ts" or ".tsx"))
          // There are no commonjs-only features used (require is allowed in ESM)
          // Use ESM if the file has ES module syntax (import)
          exportsKind = p.hasEsModuleSyntax ? ExportsKind.Esm : ExportsKind.Cjs;
          break;
        case ModuleType.Esm:
          exportsKind = ExportsKind.Esm;
          break;
        default: {
          // Divergence from esbuild and Node.js: we default to ESM
          // when there are no exports.
          //
          // However, this breaks certain packages.
          // For example, the checkpoint-client used by
          // Prisma does an eval("__dirname") but does not export
          // anything.
          //
          // If they use an import statement, we say it's ESM because that's not allowed in CommonJS files.
          let usesAnyImportStatements: boolean;
          block: {
            for (const importRecord of importRecordListItems(p.importRecords)) {
              if ((importRecord.flags & (FLAGS_IS_INTERNAL | FLAGS_IS_UNUSED)) !== 0) continue;
              if (importRecord.kind === ImportKind.Stmt) {
                usesAnyImportStatements = true;
                break block;
              }
            }
            usesAnyImportStatements = false;
          }
          if (usesAnyImportStatements) {
            exportsKind = ExportsKind.Esm;
          } else if (
            p.symbols.room[refInnerIndex(p.requireRef)].useCountEstimate > 0 ||
            usesDirname ||
            usesFilename ||
            (!p.options.bundle && moduleScope(p).strictMode === StrictModeKind.ExplicitStrictMode)
          ) {
            // Otherwise, if they use CommonJS features its CommonJS.
            // If you add a 'use strict'; at the top, you probably meant CommonJS because "use strict"; does nothing in ESM.
            exportsKind = ExportsKind.Cjs;
          } else {
            // If unknown, we default to ESM
            exportsKind = ExportsKind.Esm;
          }
          break;
        }
      }
      if (exportsKind === ExportsKind.Cjs && p.options.features.commonjsAtRuntime) wrapMode = WrapMode.BunCommonjs as WrapMode;
    }
    if (rejectImportStatements) rejectEagerImportMetaGlobs(p);
    // Glob imports go before the file's own imports, whether or not they're lowered.
    const loweredGlobImports = pinned(new Vec<Pinned<Part>>());
    for (const stmt of p.importMetaGlobImports.taken().all()) {
      let isLowered2 = !(hoistedMocks.length === 0 && importsAfterHoistedMocks.length === 0);
      if (isLowered2) {
        const data = stmt.data;
        done: {
          if (data.kind === AstStmtDataKind.SImport) {
            const import_ = data.value;
            const planImport2 = planImport(
              p,
              storeRefAsPtr<Pinned<Import>>(import_)!,
              pinned(HashMap.default2<AstRef, true, AutoHashContext, typeof OfAutoHashContext3>(OfAutoHashContext3)),
            );
            if (planImport2 === MockHoistOrder.LoweredImport) {
              isLowered2 = true;
              break done;
            }
          }
          isLowered2 = false;
        }
      }
      const sliced = allocSliceCopy([stmt]);
      appendPart(p, isLowered2 ? loweredGlobImports : before, sliced);
    }
    loweredGlobImports.add(importsAfterHoistedMocks.all());
    importsAfterHoistedMocks.length = 0;
    const stmt = importMetaGlobDefinition(p);
    if (stmt !== null) {
      const stmts = storeSliceFromPinned(allocSliceCopy([stmt]));
      before.insert(
        0,
        new Part(
          stmts,
          /* scopes */ [],
          /* importRecordIndices */ new Vec<u32>(),
          /* declaredSymbols */ DeclaredSymbolList.default(),
          ArrayHashMap.default2<AstRef, Use, AutoContext, typeof AutoContext>(AutoContext),
          /* importSymbolPropertyUses */ null,
          /* dependencies */ new Vec<Dependency>(),
          /* canBeRemovedIfUnused */ false,
          /* forceTreeShaking */ false,
          PartTag.None,
        ),
      );
    }
    // Handle dirname and filename at runtime.
    //
    // If we reach this point, it means:
    //
    // 1) we are building an ESM file that uses __dirname or __filename
    // 2) we are targeting bun's runtime.
    // 3) we are not bundling.
    //
    if ((exportsKind as ExportsKind) === ExportsKind.Esm && (usesDirname || usesFilename)) {
      const count = bitOf(usesDirname) + bitOf(usesFilename);
      const declaredSymbols = pinned(DeclaredSymbolList.initCapacity(count));
      const decls = allocSliceFillWith(count, (given): Pinned<Decl> => Decl.default());
      if (usesDirname) {
        // var __dirname = import.meta
        const importMeta = newExpr(p, new ImportMeta(), LOC_EMPTY, ownIntoDataStore);
        const next = pinned(
          new Decl(
            pB(p, pinned(new AstBIdentifier(p.dirnameRef)), LOC_EMPTY),
            newExpr(
              p,
              pinned(
                new Dot(
                  /* target */ importMeta,
                  /* name */ letters("dir"),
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
        );
        decls[0] = next;
        declaredSymbols.appendAssumeCapacity(new DeclaredSymbol(p.dirnameRef, true));
      }
      if (usesFilename) {
        // var __filename = import.meta.path
        const importMeta = newExpr(p, new ImportMeta(), LOC_EMPTY, ownIntoDataStore);
        const next = pinned(
          new Decl(
            pB(p, pinned(new AstBIdentifier(p.filenameRef)), LOC_EMPTY),
            newExpr(
              p,
              pinned(
                new Dot(
                  /* target */ importMeta,
                  /* name */ letters("path"),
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
        );
        decls[bitOf(usesDirname)] = next;
        declaredSymbols.appendAssumeCapacity(new DeclaredSymbol(p.filenameRef, true));
      }
      const partStmts = allocSliceFillWith(1, given => {
        const dl = pinned(vecInitCapacity<Pinned<Decl>>(decls.length));
        for (const d of decls) {
          const old = pinned(d.moved());
          d.become(Decl.default());
          vecAppendAssumeCapacity_Decl(dl, old);
        }
        return pS(p, pinned(new Local(AstSKind.KVar, /* decls */ dl.moved(), /* isExport */ false, LocalOrigin.Normal)), LOC_EMPTY);
      });
      before.push(
        new Part(
          storeSliceFromPinned(partStmts),
          /* scopes */ [],
          /* importRecordIndices */ new Vec<u32>(),
          declaredSymbols.moved(),
          ArrayHashMap.default2<AstRef, Use, AutoContext, typeof AutoContext>(AutoContext),
          /* importSymbolPropertyUses */ null,
          /* dependencies */ new Vec<Dependency>(),
          /* canBeRemovedIfUnused */ false,
          /* forceTreeShaking */ false,
          PartTag.DirnameFilename,
        ),
      );
    }
    if ((exportsKind as ExportsKind) === ExportsKind.Esm && p.commonjsNamedExports.inner.count() > 0 && !p.unwrapAllRequires && !forceEsm)
      exportsKind = ExportsKind.EsmWithDynamicFallbackFromCjs;
    // Must run before the globals' import record is added below, because only `bun test` adds it.
    const usesTestApi = asksUsesTestApi && hoistTestMocksUsesTestApi(p);
    const importsVitest2 = usesTestApi && importsVitest(p);
    // Auto inject jest globals into the test file
    if (p.options.features.injectJestGlobals) {
      // A file that imports a test module keeps any global that a script put on `globalThis` itself.
      const leftAlone = importRecordListItems(p.importRecords).some(x => isTestModule(x.path.text)) ? p.options.features.ownTestGlobals : 0;
      const count = Math.min(JEST_GLOBALS.length, 21);
      const used = pinned(new Vec<[string, u64]>());
      for (let item = 0; item < count; item++) {
        const item2 = JEST_GLOBALS[item];
        const global = p.jest.refs[item];
        if (!((leftAlone & (1 << item)) === 0 && refIsValid(global) && p.symbols.room[refInnerIndex(global)].useCountEstimate > 0))
          continue;
        used.push([item2, global]);
      }
      let importPath: Bytes;
      if (hasGlobalsOfVitest(p)) {
        used.retain(([name]) => {
          return !Jest.isOfBunOnly(name);
        });
        importPath = letters("vitest");
      } else {
        used.retain(([name]) => {
          return !Jest.isOfVitestOnly(name);
        });
        importPath = letters("bun:test");
      }
      if (used.length !== 0) {
        const declaredSymbols = pinned(DeclaredSymbolList.default());
        declaredSymbols.ensureTotalCapacity(used.length);
        // For CommonJS modules, use require instead of import
        if (exportsKind === ExportsKind.Cjs) {
          const importRecordId = addImportRecord(p, ImportKind.Require, LOC_EMPTY, importPath);
          // Create object binding pattern for destructuring
          const properties = pinned(roomy<Pinned<Property>>(used.length));
          const all = used.all();
          for (const [symbolName, r] of all) {
            const key = newExpr(
              p,
              pinned(
                new EString(
                  /* data */ bytesNear(symbolName),
                  /* next */ null,
                  /* end */ null,
                  /* ropeLen */ 0,
                  /* preferTemplate */ false,
                  /* isUtf16 */ false,
                  /* tomlDatetime */ null,
                ),
              ),
              LOC_EMPTY,
              ownIntoDataStore,
            );
            properties.push(
              new Property(
                /* flags */ PROPERTY_NONE,
                key,
                /* value */ pB(p, pinned(new AstBIdentifier(r)), LOC_EMPTY),
                /* defaultValue */ null,
              ),
            );
            declaredSymbols.appendAssumeCapacity(new DeclaredSymbol(r, true));
          }
          const properties2 = properties.all();
          // Create: const { test, expect, ... } = require("bun:test")
          const binding = pB(p, pinned(new BObject(properties2, false, LOC_EMPTY)), LOC_EMPTY);
          const value = newExpr(p, new RequireString(importRecordId, 0xffffffff), LOC_EMPTY, ownIntoDataStore);
          const decls = pinned(vecInitCapacity<Pinned<Decl>>(1));
          vecAppendAssumeCapacity_Decl(decls, new Decl(binding, value));
          const localStmt = pS(p, pinned(new Local(AstSKind.KConst, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), LOC_EMPTY);
          const partStmts = allocSliceFillWith(1, given => localStmt);
          before.push(
            new Part(
              storeSliceFromPinned(partStmts),
              /* scopes */ [],
              /* importRecordIndices */ vecInitOne2<u32>(importRecordId),
              declaredSymbols.moved(),
              ArrayHashMap.default2<AstRef, Use, AutoContext, typeof AutoContext>(AutoContext),
              /* importSymbolPropertyUses */ null,
              /* dependencies */ new Vec<Dependency>(),
              /* canBeRemovedIfUnused */ false,
              /* forceTreeShaking */ false,
              PartTag.BunTest,
            ),
          );
        } else {
          const importRecordId = addImportRecord(p, ImportKind.Stmt, LOC_EMPTY, importPath);
          // For ESM modules, use import statement
          const clauses = pinned(roomy<Pinned<ClauseItem>>(used.length));
          const all = used.all();
          for (const [symbolName, r] of all) {
            clauses.push(
              new ClauseItem(
                /* alias */ bytesNear(symbolName),
                /* aliasLoc */ LOC_EMPTY,
                /* name */ new LocRef(LOC_EMPTY, r),
                /* originalName */ NOTHING,
              ),
            );
            declaredSymbols.appendAssumeCapacity(new DeclaredSymbol(r, true));
          }
          const clauses2 = clauses.all();
          const namespaceRef = unfailing(
            () => declareSymbol(p, AstSymbolKind.Unbound, LOC_EMPTY, letters("bun_test_import_namespace_for_internal_use_only")),
            ThrownJsParserErrorError,
          );
          const importStmt = pS(
            p,
            pinned(
              new Import(
                namespaceRef,
                /* defaultName */ null,
                /* items */ clauses2,
                /* starNameLoc */ LOC_EMPTY,
                /* importRecordIndex */ importRecordId,
                /* isSingleLine */ false,
                /* phaseDefer */ false,
              ),
            ),
            LOC_EMPTY,
          );
          const partStmts = allocSliceFillWith(1, given => importStmt);
          before.push(
            new Part(
              storeSliceFromPinned(partStmts),
              /* scopes */ [],
              /* importRecordIndices */ vecInitOne2<u32>(importRecordId),
              declaredSymbols.moved(),
              ArrayHashMap.default2<AstRef, Use, AutoContext, typeof AutoContext>(AutoContext),
              /* importSymbolPropertyUses */ null,
              /* dependencies */ new Vec<Dependency>(),
              /* canBeRemovedIfUnused */ false,
              /* forceTreeShaking */ false,
              PartTag.BunTest,
            ),
          );
        }
      }
    }
    if (p.hasCalledRuntime) {
      const runtimeImports = zeros(28);
      const iter = pinned(p.runtimeImports.iter());
      let i: usize = 0;
      for (let entry: ImportsIteratorEntry | null = iter.next(); entry !== null; entry = iter.next()) {
        runtimeImports[i] = entry as u8;
        i++;
      }
      sortSliceUnstableBy2(runtimeImports.subarray(0, i), (a, b) => {
        return orderOf(IMPORTS_ALL_SORTED_INDEX_AT_HAND[a], IMPORTS_ALL_SORTED_INDEX_AT_HAND[b]);
      });
      if (i > 0 && wrapMode === WrapMode.BunCommonjs) {
        generateRuntimeRequireStmt(p, runtimeImports.subarray(0, i), before);
      } else if (i > 0) {
        const imports = pinned(new Vec<[Bytes, u64]>());
        imports.reserve(i);
        for (let i2 = 0; i2 < i; i2++) {
          const key = runtimeImports[i2];
          const symbol = p.runtimeImports.get(key)!;
          imports.push([IMPORTS_ALL_AT_HAND[key], symbol]);
        }
        unfailing(
          () => generateImportStmt(p, IMPORTS_NAME, imports.all(), before, null, letters("import_"), true, PartTag.Runtime),
          ThrownJsParserErrorError,
        );
      }
    }
    // handle new way to do automatic JSX imports which fixes symbol collision issues
    if ((p.options.jsx.parse as boolean) && p.options.features.autoImportJsx && p.options.jsx.runtime === Runtime.Automatic) {
      // `generateImportStmt` takes `import_path: &'a [u8]`, so the Pragma-owned `Box<[u8]>`
      // paths are copied into the bump arena.
      const importSource = allocSliceCopy2(p.options.jsx.getImportSource());
      const packageName = allocSliceCopy2(cowDeref_U8s(p.options.jsx.packageName));
      let buf: [Bytes, Bytes, Bytes] = [NOTHING, NOTHING, NOTHING];
      const ref = new Ref<[Bytes, Bytes, Bytes]>(buf);
      const runtimeImportNames = p.jsxImports.runtimeImportNames(ref);
      buf = ref.value;
      const names = runtimeImportNames as Lasting<Bytes[]>;
      const imports = mappedList<Bytes, [Bytes, u64]>(names, item => [item, p.jsxImports.get(item)!]);
      const names2 = p.jsxImports.sourceImportNames();
      const sourceImports = mappedList<Bytes, [Bytes, u64]>(names2, item => [item, p.jsxImports.get(item)!]);
      if (imports.length !== 0) {
        unfailing(
          () => generateImportStmt(p, importSource, imports.all(), before, null, NOTHING, false, PartTag.JsxImport),
          ThrownJsParserErrorError,
        );
      }
      if (sourceImports.length !== 0) {
        unfailing(
          () => generateImportStmt(p, packageName, sourceImports.all(), before, null, NOTHING, false, PartTag.JsxImport),
          ThrownJsParserErrorError,
        );
      }
    }
    if (p.chaiImports.length !== 0) {
      const chaiImports = pinned(p.chaiImports.taken());
      unfailing(
        () => generateImportStmt(p, letters("chai"), chaiImports.all(), before, null, letters("import_"), false, PartTag.None),
        ThrownJsParserErrorError,
      );
    }
    if (refIsValid(p.serverComponentsWrapRef)) {
      const framework = p.options.framework;
      if (framework === null) unreachable();
      const sc = framework.serverComponents!;
      generateReactRefreshImport(p, before, cowDeref_U8s(sc.serverRuntimeImport), [
        new ReactRefreshImportClause(cowDeref_U8s(sc.serverRegisterClientReference), true, p.serverComponentsWrapRef),
      ]);
    }
    const rcState = p.reactCompiler;
    p.reactCompiler = null;
    if (rcState !== null) {
      const rcStmts = pinned(new Vec<Stmt>());
      const compileOutput = finish(rcState, new ReactCompilerHostAsHost_5<TS>(pinned(ReactCompilerHost.new(p))), rcStmts);
      if (compileOutput.kind === CompileOutputKind.Error) {
        const error = compileOutput.error;
        pLog(p).addRangeErrorFmt(p.source, RANGE_NONE, `React Compiler: ${displayed(error)}`);
      }
      if (rcStmts.length !== 0) {
        const declaredSymbols = pinned(DeclaredSymbolList.default());
        const importRecordIndices = pinned(astAllocVec<u32>());
        for (const stmt of rcStmts.all()) {
          const data = stmt.data;
          if (data.kind === AstStmtDataKind.SImport) {
            const import_ = data.value;
            importRecordIndices.push(storeRefAsPtr<Pinned<Import>>(import_)!.importRecordIndex);
            declaredSymbols.append(new DeclaredSymbol(storeRefAsPtr<Pinned<Import>>(import_)!.namespaceRef, true));
            for (const item of storeRefAsPtr<Pinned<Import>>(import_)!.items) {
              declaredSymbols.append(new DeclaredSymbol(item.name.ref_, true));
              p.isImportItem.insertTrue(item.name.ref_, true, autoHashContextCtxEql_AstRef);
              p.namedImports.put(
                item.name.ref_,
                pinned(
                  new NamedImport(
                    /* localPartsWithUses */ astAllocVec<u32>(),
                    item.alias,
                    item.aliasLoc,
                    storeRefAsPtr<Pinned<Import>>(import_)!.namespaceRef,
                    storeRefAsPtr<Pinned<Import>>(import_)!.importRecordIndex,
                    /* aliasIsStar */ false,
                    /* isExported */ false,
                  ),
                ),
                autoContextHash_AstRef,
                autoContextEql_AstRef,
              );
            }
          } else if (data.kind === AstStmtDataKind.SFunction) {
            const func = data.value;
            const name = storeRefAsPtr<Pinned<SFunction>>(func)!.func.name;
            if (name !== null) declaredSymbols.append(new DeclaredSymbol(name.ref_, true));
          }
        }
        const stmts = storeSliceFromPinned(allocSliceCopy(rcStmts.all()));
        before.push(
          new Part(
            stmts,
            /* scopes */ [],
            importRecordIndices.moved(),
            declaredSymbols.moved(),
            ArrayHashMap.default2<AstRef, Use, AutoContext, typeof AutoContext>(AutoContext),
            /* importSymbolPropertyUses */ null,
            /* dependencies */ new Vec<Dependency>(),
            /* canBeRemovedIfUnused */ true,
            /* forceTreeShaking */ false,
            PartTag.ReactCompiler,
          ),
        );
      }
    }
    if (p.reactRefresh.registerUsed || p.reactRefresh.signatureUsed) {
      const fw = p.options.framework;
      generateReactRefreshImport(
        p,
        before,
        fw !== null ? cowDeref_U8s(fw.reactFastRefresh!.importSource) : letters("react-refresh/runtime"),
        [
          new ReactRefreshImportClause(letters("register"), p.reactRefresh.registerUsed, p.reactRefresh.registerRef),
          new ReactRefreshImportClause(
            letters("createSignatureFunctionForTransform"),
            p.reactRefresh.signatureUsed,
            p.reactRefresh.createSignatureRef,
          ),
        ],
      );
    }
    appendHoistedMocks(p, before, hoistedMocks, loweredGlobImports, exportsKind);
    if (before.length !== 0 || after.length !== 0) {
      // Single up-front reserve; the inner
      // reserve() calls in prepend_from / append become no-ops.
      parts.reserve(before.length + after.length);
      parts.prependFrom(before);
      parts.add(after.all());
      after.length = 0;
    }
    // Pop the module scope to apply the "ContainsDirectEval" rules
    // p.popScope();
    if (RUNTIME_TRANSPILER_CACHE) {
      if (parsedForCache !== null)
        aim<ParsedForCache | null>(
          parsedForCache,
          !dependsOnMoreThanSource(p) ? new ParsedForCache(exportsKind, usesTestApi, importsVitest2) : null,
        );
    }
    // A test entry point gets its own cache key.
    const ast = toAst(p, parts, exportsKind, wrapMode, hashbang, directives);
    p.leaveRooms();
    if (rejectImportStatements) {
      // An empty range marks a parser-generated record, like the JSX runtime import.
      const importRecords = ast.importRecords.all();
      const found =
        importRecords.find(
          item => (item.flags & (FLAGS_IS_INTERNAL | FLAGS_IS_UNUSED)) === 0 && item.kind === ImportKind.Stmt && !item.range.isEmpty(),
        ) ?? null;
      if (found !== null) {
        const notes = pinned(new Vec<AstData>());
        const v = pinned(new Buf());
        const formatter = new Formatter();
        new QuotedFormatter(found.path.text).fmt(formatter);
        v.addText("Try require(");
        v.addText(formatter.text);
        v.addText(") instead");
        notes.push(new AstData({ kind: CowKind.Owned, value: v }, null));
        if (usesModuleRef) {
          notes.push(new AstData({ kind: CowKind.Borrowed, value: letters("This file is CommonJS because 'module' was used") }, null));
        }
        if (usesExportsRef) {
          notes.push(new AstData({ kind: CowKind.Borrowed, value: letters("This file is CommonJS because 'exports' was used") }, null));
        }
        if (p.hasTopLevelReturn) {
          notes.push(
            new AstData({ kind: CowKind.Borrowed, value: letters("This file is CommonJS because top-level return was used") }, null),
          );
        }
        if (p.hasWithScope) {
          notes.push(
            new AstData({ kind: CowKind.Borrowed, value: letters('This file is CommonJS because a "with" statement is used') }, null),
          );
        }
        const log2 = pLog(p);
        const range = found.range;
        const list = pinned(vecOf<AstData>(notes.all()));
        log2.addRangeErrorWithNotes<Bytes>(p.source, range, letters("Cannot use import statement with CommonJS-only features"), list.all());
      }
    }
    // If there were errors during to_ast, also halt here
    if (pLog(p).errors > origErrorCount) throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
    return { kind: ResultKind.Ast, value: ast };
  }

  static hasBunPragma(contents: Bytes, hasHashbang: boolean): AlreadyBundled | null {
    const end = contents.length;
    // pragmas may appear after a hashbang comment
    //
    //   ```js
    //   #!/usr/bin/env bun
    //   // @bun
    //   const myCode = 1;
    //   ```
    let cursor: usize = 0;
    if (hasHashbang) {
      while (contents[cursor] !== 10) {
        cursor++;
        if (cursor >= end) return null;
      }
      // eat the last newline
      // NOTE: in windows, \n comes after \r so no extra work needs to be done
      cursor++;
    }
    if (!startsWith(contents.subarray(cursor), BUN_PRAGMA)) return null;
    cursor += BUN_PRAGMA.length;
    const state = pinned(PragmaState.default());
    while (cursor < end) {
      const c = contents[cursor];
      if (c === 10) break;
      if (c === ch("@")) {
        cursor++;
        if (cursor >= contents.length) break;
        if (contents[cursor] !== ch("b")) {
          cursor++;
          continue;
        }
        const slice = contents.subarray(cursor);
        if (startsWithText(slice, "bun-cjs")) {
          state.seenCjs = true;
          cursor += 7;
        } else if (startsWithText(slice, "bytecode")) {
          state.seenBytecode = true;
          cursor += 8;
        }
      }
      cursor++;
    }
    if (state.seenCjs) return state.seenBytecode ? AlreadyBundled.BytecodeCjs : AlreadyBundled.BunCjs;
    return state.seenBytecode ? AlreadyBundled.Bytecode : AlreadyBundled.Bun;
  }
}

export class Options implements Value {
  constructor(
    readonly jsx: Inline<Pinned<Pragma>>,
    readonly ts: boolean,
    public ignoreDceAnnotations: boolean,
    /**
     * Keeps every directive in its original position and with its original text, and keeps
     * `"use asm"`. The string that starts a block is kept the same way. Otherwise a directive
     * has its string value, an escaped spelling of `"use strict"` is dropped, and the prologue
     * of the file moves to `Ast.directives`.
     */
    public keepDirectives: boolean,
    readonly preserveUnusedImportsTs: boolean,
    public useDefineForClassFields: boolean,
    public suppressWarningsAboutWeirdCode: boolean,
    readonly features: Inline<Pinned<Features>>,
    public treeShaking: boolean,
    public bundle: boolean,
    public codeSplitting: boolean,
    public packageVersion: Bytes,
    public macroContext: MacroContext | null,
    public macroRemap: Pinned<StringArrayHashMap<Pinned<StringArrayHashMap<Bytes>>>> | null,
    public warnAboutUnbundledModules: boolean,
    public allowUnresolved: AllowUnresolved,
    public moduleType: ModuleType,
    /** The source is one of JavaScriptCore's builtins: `@name` is a name. */
    public jscBuiltinSyntax: boolean,
    public outputFormat: Format,
    /** `null` leaves `import.meta.glob()` calls untouched. */
    public importMetaGlob: ImportMetaGlobHost | null,
    /** Used for inlining the state of import.meta.main during visiting */
    public importMetaMainValue: boolean | null,
    public lowerImportMetaMainForNodeJs: boolean,
    /**
     * When using react fast refresh or server components, the framework is
     * able to customize what import sources are used.
     */
    public framework: Framework | null,
    /**
     * REPL mode: transforms code for interactive evaluation
     * - Wraps lone object literals `{...}` in parentheses
     * - Hoists variable declarations for REPL persistence
     * - Wraps last expression in { value: expr } for result capture
     * - Wraps code with await in async IIFE
     */
    public replMode: boolean,
    /** Lower `tomlDatetime`-tagged strings in a lazy-export AST to `Temporal.*.from` calls. */
    readonly lowerTomlDatetimes: boolean,
    /**
     * A bundle entry point: its own output is needed, so a `module.exports = require(...)`-only file stays a real
     * module rather than becoming a redirect to what it re-exports.
     */
    public isEntryPoint: boolean,
  ) {}

  moved(): Options {
    return new Options(
      this.jsx.moved(),
      this.ts,
      this.ignoreDceAnnotations,
      this.keepDirectives,
      this.preserveUnusedImportsTs,
      this.useDefineForClassFields,
      this.suppressWarningsAboutWeirdCode,
      this.features.moved(),
      this.treeShaking,
      this.bundle,
      this.codeSplitting,
      this.packageVersion,
      this.macroContext,
      this.macroRemap,
      this.warnAboutUnbundledModules,
      this.allowUnresolved,
      this.moduleType,
      this.jscBuiltinSyntax,
      this.outputFormat,
      this.importMetaGlob,
      this.importMetaMainValue,
      this.lowerImportMetaMainForNodeJs,
      this.framework,
      this.replMode,
      this.lowerTomlDatetimes,
      this.isEntryPoint,
    );
  }

  /**
   * Field-by-field clone for the bundler's empty-file fallback
   * (`getEmptyAST(..., opts, ...)` after `caches.js.parse(..., opts, ...)`
   * returned null). `parse()` consumes `opts`.
   *
   * Co-located with the struct so adding a field is a hard error here —
   * the struct-literal below has no `..Default.default()` tail. Callers
   * take this snapshot *before* moving `opts` into `parse()`.
   *
   * Intentionally NOT carried over (lazy-export / `intoLazyExportAst` does
   * not consult them):
   * - `macroContext`, `macroRemap` — macro evaluation runs only on the full
   *   parse path.
   * - `features.replaceExports` — visit-pass-only; the lazy stub has no
   *   user statements to rewrite.
   * - `features.bundlerFeatureFlags` — `import { feature } from
   *   "bun:bundle"` cannot appear in a synthetic single-expr AST.
   */
  cloneForLazyExport(this: Pinned<Options>): Options {
    const f = this.features;
    return new Options(
      this.jsx.clone(),
      this.ts,
      this.ignoreDceAnnotations,
      this.keepDirectives,
      this.preserveUnusedImportsTs,
      this.useDefineForClassFields,
      this.suppressWarningsAboutWeirdCode,
      new Features(
        f.reactFastRefresh,
        f.reactCompiler,
        f.reactCompilerParseTestPragmas,
        f.hotModuleReloading,
        f.serverComponents,
        f.isMacroRuntime,
        f.topLevelAwait,
        f.autoImportJsx,
        f.allowRuntime,
        f.inlining,
        f.injectJestGlobals,
        f.isTestEntryPoint,
        f.vitestGlobals,
        f.ownTestGlobals,
        f.noMacros,
        f.commonjsNamedExports,
        f.minifySyntax,
        f.isLibrary,
        f.minifyIdentifiers,
        f.minifyKeepNames,
        f.minifyWhitespace,
        f.deadCodeElimination,
        f.setBreakpointOnFirstLine,
        f.trimUnusedImports,
        f.autoPolyfillRequire,
        /* replaceExports */ ReplaceableExportMap.default(),
        f.dontBundleTwice,
        f.codeCoverage,
        f.unwrapCommonjsPackages,
        f.commonjsAtRuntime,
        f.listsLoads,
        f.defersRequires,
        f.unwrapCommonjsToEsm,
        f.emitDecoratorMetadata,
        f.standardDecorators,
        f.removeCjsModuleWrapper,
        f.lowerUsing,
        f.asciiOnly,
        /* bundlerFeatureFlags */ null,
        f.defineHash,
        f.replMode,
        f.jsxOptimizationInline,
      ),
      this.treeShaking,
      this.bundle,
      this.codeSplitting,
      this.packageVersion,
      /* macroContext */ null,
      /* macroRemap */ null,
      this.warnAboutUnbundledModules,
      this.allowUnresolved,
      this.moduleType,
      this.jscBuiltinSyntax,
      this.outputFormat,
      this.importMetaGlob,
      this.importMetaMainValue,
      this.lowerImportMetaMainForNodeJs,
      this.framework,
      this.replMode,
      this.lowerTomlDatetimes,
      this.isEntryPoint,
    );
  }

  hashForRuntimeTranspiler(this: Pinned<Options>, hasher: Pinned<Wyhash>, didUseJsx: boolean): void {
    if (didUseJsx) {
      if (this.jsx.parse) {
        this.jsx.hashForRuntimeTranspiler(hasher);
        // this holds the values for the jsx optimizaiton flags, which have both been removed
        // as the optimizations break newer versions of react, see https://github.com/oven-sh/bun/issues/11025
        hasher.update(
          storedAll([false, false], 1, (bytes, to, at) => {
            to[at] |= bitOf(bytes);
          }),
        );
      } else {
        hasher.update(letters("NO_JSX"));
      }
    }
    if (this.ts) hasher.update(letters("TS"));
    else hasher.update(letters("NO_TS"));
    if (this.ignoreDceAnnotations) hasher.update(letters("no_dce"));
    if (!this.useDefineForClassFields) hasher.update(letters("udfcf=0"));
    this.features.hashForRuntimeTranspiler(hasher);
  }

  runsReactCompiler(this: Pinned<Options>): boolean {
    return reactCompilerModeIsEnabled(this.features.reactCompiler);
  }

  hashTestFeaturesForRuntimeTranspiler(this: Pinned<Options>, hasher: Pinned<Wyhash>): void {
    this.features.hashTestFeaturesForRuntimeTranspiler(hasher);
  }

  runtimeMergeAdjacentExpressionStatements(this: Pinned<Options>): boolean {
    return this.bundle && !this.features.isLibrary;
  }

  static init(jsx: Pinned<Pragma>, loader: Loader): Options {
    const opts = pinned(
      new Options(
        jsx.moved(),
        /* ts */ loaderIsTypescript(loader),
        /* ignoreDceAnnotations */ false,
        /* keepDirectives */ false,
        /* preserveUnusedImportsTs */ false,
        /* useDefineForClassFields */ true,
        /* suppressWarningsAboutWeirdCode */ true,
        Features.default(),
        /* treeShaking */ false,
        /* bundle */ false,
        /* codeSplitting */ false,
        /* packageVersion */ NOTHING,
        /* macroContext */ null,
        /* macroRemap */ null,
        /* warnAboutUnbundledModules */ true,
        ALLOW_UNRESOLVED_DEFAULT_KEPT,
        ModuleType.Unknown,
        /* jscBuiltinSyntax */ false,
        /* outputFormat */ Format.Esm,
        /* importMetaGlob */ null,
        /* importMetaMainValue */ null,
        /* lowerImportMetaMainForNodeJs */ false,
        /* framework */ null,
        /* replMode */ false,
        loader === Loader.Toml,
        /* isEntryPoint */ false,
      ),
    );
    opts.jsx.parse = loaderIsJsx(loader);
    return opts.moved();
  }
}

export const enum CacheLookupKind {
  Hit,
  /** The parser stores `null` if the output must not be saved. */
  Miss,
  /** The cache is off, or the source is too small or not a file. */
  Skipped,
}
export type CacheLookup =
  | { readonly kind: CacheLookupKind.Hit }
  | { readonly kind: CacheLookupKind.Miss; readonly value: Aim<ParsedForCache | null> }
  | { readonly kind: CacheLookupKind.Skipped };

export class ParsedForCache implements Value {
  constructor(
    readonly exportsKind: ExportsKind,
    readonly usesTestApi: boolean,
    readonly importsVitest: boolean,
  ) {}
}

/**
 * Takes the directive prologue off the front of a module's statements. The prologue is data on
 * the AST (`Ast.directives`), and what prints it prints it ahead of the statements it adds.
 * A legal comment inside the prologue stays with the statements.
 */
function splitDirectivePrologue(stmts: Lasting<Stmt[]>): [Lasting<Stmt[]>, Lasting<Stmt[]>] {
  let prologueLen: usize = 0;
  let directiveCount: usize = 0;
  for (let i = 0; i < stmts.length; i++) {
    const stmt = stmts[i];
    const data = stmt.data;
    if (data.kind === AstStmtDataKind.SDirective) {
      directiveCount++;
      prologueLen = i + 1;
    } else if (data.kind !== AstStmtDataKind.SComment) {
      break;
    }
  }
  if (prologueLen === directiveCount) {
    const directives = subarray(stmts, 0, prologueLen);
    const stmts2 = subarray(stmts, prologueLen);
    return [directives, stmts2];
  }
  const directives = pinned(roomy<Stmt>(directiveCount));
  let keptFrom: usize = prologueLen;
  for (let i = prologueLen - 1; i >= 0; i--) {
    if (stmts[i].data.kind === AstStmtDataKind.SComment) {
      keptFrom--;
      stmts[keptFrom] = stmts[i];
    } else {
      directives.push(stmts[i]);
    }
  }
  reversePart(directives.room, 0, directives.length);
  return [babyVecIntoBumpSlice(directives), subarray(stmts, keptFrom)];
}

/** A container queued by `lowerDateTimeLiterals`' worklist. */
const enum DateTimeLowerContainerKind {
  Object,
  Array,
}
type DateTimeLowerContainer =
  | { readonly kind: DateTimeLowerContainerKind.Object; readonly value: EObject }
  | { readonly kind: DateTimeLowerContainerKind.Array; readonly value: EArray };

/**
 * Rewrites every `tomlDatetime`-tagged `E.String` in `expr` (in place)
 * into a `Temporal.<Class>.from("<text>")` call, declaring the unbound
 * `Temporal` symbol on first use. The calls are pure-annotated so tree
 * shaking may drop unused exports. Iterative: deep dotted TOML headers nest
 * objects far beyond safe recursion depth.
 */
function lowerDateTimeLiterals(p: P<false, false>, expr: Ref<Expr>, temporalRef: Ref<AstRef | null>): void {
  const work = pinned(new Vec<DateTimeLowerContainer>());
  lowerOneDateTimeLiteral(p, expr, temporalRef, work);
  while (work.length > 0) {
    const container = work.pop();
    if (container.kind === DateTimeLowerContainerKind.Object) {
      const obj = container.value;
      for (const property of vecSliceMut(storeRefAsPtr<EObject>(obj)!.properties)) {
        if (property.value !== null) {
          const ref = new Ref<Expr>(property.value);
          try {
            lowerOneDateTimeLiteral(p, ref, temporalRef, work);
          } finally {
            property.value = ref.value;
          }
        }
      }
    } else {
      const arr = container.value;
      const all = vecSliceMut(storeRefAsPtr<EArray>(arr)!.items);
      for (let i = 0; i < all.length; i++) {
        const ref = new Ref<Expr>(all[i]);
        try {
          lowerOneDateTimeLiteral(p, ref, temporalRef, work);
        } finally {
          all[i] = ref.value;
        }
      }
    }
  }
}

function lowerOneDateTimeLiteral(
  p: P<false, false>,
  expr: Ref<Expr>,
  temporalRef: Ref<AstRef | null>,
  work: Pinned<Vec<DateTimeLowerContainer>>,
): void {
  const data = expr.value.data;
  switch (data.kind) {
    case AstExprDataKind.EString: {
      const str = data.value;
      if (storeRefAsPtr<Pinned<EString>>(str)!.tomlDatetime !== null) {
        const ref2 = temporalRef.value;
        let ref_: AstRef;
        if (ref2 !== null) {
          ref_ = ref2;
        } else {
          const ref3 = declareCommonJsSymbol(p, AstSymbolKind.Unbound, letters("Temporal"));
          temporalRef.value = ref3;
          ref_ = ref3;
        }
        const str2 = storeRefGet(str);
        const kind = str2.tomlDatetime!;
        const class_ = tomlDateTimeKindTemporalClass(kind);
        const text = str2.slice8();
        const loc = expr.value.loc;
        recordUsage(p, ref_);
        const namespace = newExpr(p, identifierInit(ref_), loc, identifierIntoDataStore);
        const classDot = newExpr(
          p,
          pinned(
            new Dot(
              /* target */ namespace,
              /* name */ class_,
              loc,
              /* optionalChain */ null,
              /* canBeRemovedIfUnused */ true,
              /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
              /* isImportPropertyUse */ false,
            ),
          ),
          loc,
          ownIntoDataStore,
        );
        const fromDot = newExpr(
          p,
          pinned(
            new Dot(
              /* target */ classDot,
              /* name */ letters("from"),
              loc,
              /* optionalChain */ null,
              /* canBeRemovedIfUnused */ true,
              /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
              /* isImportPropertyUse */ false,
            ),
          ),
          loc,
          ownIntoDataStore,
        );
        const arg = newExpr(p, pinned(EString.init(text)), loc, ownIntoDataStore);
        const argsSlice = allocSliceFillWith(1, given => arg);
        const args = pinned(vecFromArenaSlice(argsSlice));
        expr.value = newExpr(
          p,
          pinned(
            new Call(
              /* target */ fromDot,
              args.moved(),
              /* optionalChain */ null,
              CallKind.AsPrinted,
              /* closeParenLoc */ LOC_EMPTY,
              CallUnwrap.IfUnused,
              /* wasJsxElement */ false,
            ),
          ),
          loc,
          ownIntoDataStore,
        );
        return;
      }
      break;
    }
    case AstExprDataKind.EArray: {
      const arr = data.value;
      work.push({ kind: DateTimeLowerContainerKind.Array, value: arr });
      return;
    }
    case AstExprDataKind.EObject: {
      const obj = data.value;
      work.push({ kind: DateTimeLowerContainerKind.Object, value: obj });
      return;
    }
  }
}

const NM: Bytes = bytesOf("/node_modules/");

class PerRecord implements Value {
  constructor(
    public escaped: boolean,
    readonly aliases: Inline<Pinned<Vec<Bytes>>>,
    readonly items: Inline<Pinned<Vec<DynamicImportItem>>>,
    /**
     * A name is read some other way (a `{...rest}` copy, a local
     * that stays one), so the call's value must hold it.
     */
    public needsValue: boolean,
  ) {}

  become(this: Pinned<PerRecord>, other: PerRecord): void {
    this.escaped = other.escaped;
    this.aliases.become(other.aliases);
    this.items.become(other.items);
    this.needsValue = other.needsValue;
  }

  static default(): Pinned<PerRecord> {
    return PerRecord.default2();
  }

  static default2(): PerRecord {
    "use inline";
    return new PerRecord(
      /* escaped */ false,
      /* aliases */ new Vec<Bytes>(),
      /* items */ new Vec<DynamicImportItem>(),
      /* needsValue */ false,
    );
  }
}

class StmtAndPart implements Value {
  constructor(
    readonly stmt: Stmt,
    readonly partIdx: usize,
  ) {}
}

class ModuleExportsOfNamespace implements Value {
  constructor(
    public partIdx: usize,
    readonly stmtIdx: usize,
    /**
     * `checkDCE(), module.exports = ns` (the `if` block folded by
     * minification): the operand before the assignment.
     */
    readonly leading: Expr | null,
    readonly assignLoc: Loc,
    readonly namespaceRef: AstRef,
    readonly importRecordIndex: u32,
  ) {}
}

const BUN_PRAGMA: Bytes = bytesOf("// @bun");

class PragmaState implements Value {
  constructor(
    public seenCjs: boolean,
    public seenBytecode: boolean,
  ) {}

  static default(): PragmaState {
    return new PragmaState(false, false);
  }
}
