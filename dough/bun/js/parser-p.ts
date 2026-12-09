import { u64 } from "dough";
import type { Bytes } from "../rust/bytes.ts";
import { BytesMap, IntMap } from "../rust/maps.ts";
import type { SymbolRef } from "./base/ref.ts";
import { Log } from "./base/log.ts";
import { DeclaredSymbolList } from "./base/declared.ts";
import { RuntimeImports } from "./base/runtime-imports.ts";
import { storeNameInRef } from "./by-hand.ts";
import { Stmt } from "./ast-stmt.ts";
import type { StmtData } from "./ast-stmt.ts";
import { Sym } from "./ast-symbol.ts";
import type { Use } from "./ast-symbol.ts";
import type { BinaryExpressionSimplifyVisitor } from "./scan-side-effects.ts";
import { ImportRecord } from "./ast-import-record.ts";
import { MockApi } from "./lower-hoist-test-mocks.ts";
import { BinaryExpressionVisitor } from "./visit-binary.ts";
import { Comment } from "./ast-g.ts";
import { Source, SourceRange } from "./ast.ts";
import type { Loc } from "./ast.ts";
import { CommonJSNamedExport, DynamicImportUse, ScopeUse } from "./ast-result.ts";
import { EBinary, EDot } from "./ast-e.ts";
import type { EIdentifier } from "./ast-e.ts";
import { EString } from "./ast-e-2.ts";
import { Expr } from "./ast-expr.ts";
import type { ExprData } from "./ast-expr.ts";
import { Lexer, LexerSnapshot } from "./parser-lexer.ts";
import { DeferredImportNamespace, JSXImportSymbols } from "./parser-parser.ts";
import type { ChaiImports } from "./parser-parser.ts";
import {
  FnOnlyDataVisit,
  FnOrArrowDataParse,
  FnOrArrowDataVisit,
  JSXTransformType,
  Jest,
  MacroState,
  ParsePassSymbolUse,
  ScopeOrder,
  ThenCatchChain,
  jSXTransformTypeIsEnabled,
} from "./parser-parser-2.ts";
import type { TempRef } from "./parser-parser-2.ts";
import { TSNamespaceMember } from "./ast-ts.ts";
import type { TSMemberData } from "./ast-ts.ts";
import { newExprEDot, newExprEIdentifier, newExprEString } from "./parser-p-3.ts";
import { ParserOptions } from "./parse-entry.ts";
import { LocRef, NamedExport, NamedImport, PropertyUse } from "./ast-nodes.ts";
import { Define } from "./parser.ts";
import { Scope } from "./ast-scope.ts";

export function lexer(p: P): View<Lexer> {
  "use inline";
  return p.lexer;
}

export function logPtr(p: P): Log {
  "use inline";
  return p.log;
}

export function source(p: P): Source {
  "use inline";
  return p.source;
}

export function pNewExprEDot(p: P, t: EDot, loc: Loc): Expr {
  "use inline";
  return newExprEDot(p, t, loc);
}

export function pNewExprEIdentifier(p: P, t: EIdentifier, loc: Loc): Expr {
  "use inline";
  return newExprEIdentifier(p, t, loc);
}

export function pNewExprEString(p: P, t: EString, loc: Loc): Expr {
  "use inline";
  return newExprEString(p, t, loc);
}

export function pStoreNameInRef(p: P, name: Bytes): SymbolRef {
  "use inline";
  return storeNameInRef(p, name);
}

/** See [`P::parser_snapshot`]. */
export class ParserSnapshot implements Value {
  constructor(
    readonly lexer: LexerSnapshot,
    readonly commentsToPreserveBefore: Comment[],
    readonly logMsgsLen: usize,
    readonly logErrors: u32,
    readonly logWarnings: u32,
    readonly allowIn: boolean,
    readonly allowPrivateIdentifiers: boolean,
    readonly hasClassicRuntimeWarned: boolean,
    readonly hasNonLocalExportDeclareInsideNamespace: boolean,
    readonly shouldFoldTypescriptConstantExpressions: boolean,
    readonly fnOrArrowDataParse: FnOrArrowDataParse,
    readonly latestArrowArgLoc: Loc,
    readonly forbidSuffixAfterAsLoc: Loc,
    readonly afterArrowBodyLoc: Loc,
    readonly esmImportKeyword: SourceRange,
    readonly esmExportKeyword: SourceRange,
    readonly enclosingClassKeyword: SourceRange,
    readonly currentScope: Scope,
    readonly currentScopeChildrenLen: usize,
    readonly scopesInOrderLen: usize,
    readonly scopesInOrderForEnumLen: usize,
    readonly symbolsLen: usize,
    readonly allocatedNamesLen: usize,
    readonly importRecordsLen: usize,
  ) {}
}

export class RecentlyVisitedTSNamespace implements Value {
  constructor(
    public expr: ExprData,
    readonly map: BytesMap<TSNamespaceMember> | null,
  ) {}
}

/**
 * Keyed by where the node is: an async arrow's `async` -> its parameters; an arrow's `=>` -> its expression body; a
 * class element's name or static block -> the element (its `static`, its `[`).
 */
class StartsForParseOnly implements Value {
  constructor(
    readonly asyncArrowParameters: IntMap<i32>,
    readonly arrowExpressionBodies: IntMap<i32>,
    readonly classElements: IntMap<i32>,
  ) {}
}

export class P {
  constructor(
    readonly typescript: boolean,
    readonly scanOnly: boolean,
    /**
     * Runtime JSX transform mode. Was the `<J: JsxT>` const-generic type
     * parameter; demoted to a field because JSX only affects a handful of
     * expression arms (see the `bun .` startup note in `parser.rs`) and the
     * 4× monomorphization (TYPESCRIPT × JSX) faulted in four copies of every
     * parser / visitor / lowerer body at startup.
     */
    readonly jsxTransform: JSXTransformType,
    readonly macro: MacroState,
    readonly options: ParserOptions,
    /**
     * Raw pointer alias of `lexer.log`. Rust cannot store two `&'a mut Log` to one allocation
     * (Stacked-Borrows UB), so this is a `NonNull` and reborrowed at use sites
     * via `P::log()`. The pointee outlives `'a` (enforced by `Parser::init`).
     */
    readonly log: Log,
    readonly define: Define,
    readonly source: Source,
    readonly lexer: Lexer,
    public allowIn: boolean,
    public allowPrivateIdentifiers: boolean,
    readonly hasTopLevelReturn: boolean,
    public latestReturnHadSemicolon: boolean,
    public hasImportMeta: boolean,
    public hasEsModuleSyntax: boolean,
    public topLevelAwaitKeyword: SourceRange,
    public fnOrArrowDataParse: FnOrArrowDataParse,
    public fnOrArrowDataVisit: FnOrArrowDataVisit,
    public fnOnlyDataVisit: FnOnlyDataVisit,
    readonly allocatedNames: Bytes[],
    public latestArrowArgLoc: Loc,
    public forbidSuffixAfterAsLoc: Loc,
    public currentScope: Scope,
    public scopesForCurrentPart: Scope[],
    public symbols: Sym[],
    readonly tsUseCounts: u32[],
    public exportsRef: SymbolRef,
    public requireRef: SymbolRef,
    public moduleRef: SymbolRef,
    public filenameRef: SymbolRef,
    public dirnameRef: SymbolRef,
    public importMetaRef: SymbolRef,
    /**
     * Used to track the `feature` function from `import { feature } from "bun:bundle"`.
     * When visiting e_call, if the target ref matches this, we replace the call with
     * a boolean based on whether the feature flag is enabled.
     */
    public bundlerFeatureFlagRef: SymbolRef,
    /** Set to true when visiting an if/ternary condition. feature() calls are only valid in this context. */
    public inBranchCondition: boolean,
    public hasClassicRuntimeWarned: boolean,
    public macroCallCount: u32,
    readonly hoistedRefForSloppyModeBlockFn: IntMap<SymbolRef>,
    public hasWithScope: boolean,
    /** A module-scope `var` has the name of a top-level function, which module code rejects. */
    public hasTopLevelFunctionMergedWithVar: boolean,
    public isFileConsideredToHaveEsmExports: boolean,
    public hasCalledRuntime: boolean,
    /**
     * The current part's symbol uses, built from `part_uses` when the part
     * is done (`take_symbol_uses`); empty while visiting.
     */
    public symbolUses: IntMap<Use>,
    /**
     * The current part's uses in first-use order. By symbol inner index,
     * `part_use_slot[i]` says whether symbol `i` has a live entry in
     * `part_uses` this part and where: one dense lookup per reference
     * instead of a hash-map probe.
     */
    readonly partUses: [SymbolRef, Use][],
    /** `generation << 32 | index`. */
    readonly partUseSlot: u64[],
    public partGeneration: u32,
    readonly declaredSymbols: DeclaredSymbolList,
    public runtimeImports: RuntimeImports,
    /** Used with unwrap_commonjs_packages */
    readonly importsToConvertFromRequire: DeferredImportNamespace[],
    readonly importsToConvertFromDynamicImport: DeferredImportNamespace[],
    public dynamicImportAliases: IntMap<DynamicImportUse>,
    /**
     * User-declared locals holding an `import()` / `require()` namespace
     * (`const ns = await import(...)`, `.then(ns => ...)`, `{...rest}`):
     * `ns.foo` records the alias and the access is left as written.
     * Membership distinguishes these from unwrap_commonjs
     * `const x = require()` locals in `maybe_rewrite_property_access`.
     */
    readonly dynamicImportNamespaceLocals: IntMap<u32[]>,
    /**
     * Import records whose namespace is known to escape regardless of use
     * counts (one local bound to two records).
     */
    readonly dynamicImportEscapedRecords: IntMap<boolean>,
    /**
     * Import records with a use the printer can't rewrite to a direct read
     * of an export, so the linker must keep the namespace object.
     */
    readonly dynamicImportNeedsObject: IntMap<boolean>,
    /**
     * Namespace locals that hold a copy, not the namespace (`{...rest}`), or
     * that no source reads by name (`require_namespace_ref`).
     */
    readonly dynamicImportCopiedLocals: IntMap<boolean>,
    /**
     * Locals a tracked destructure binds (`const { z } = await import(...)`).
     * `z.name` off one is recorded as an import property use so the linker
     * can bind it, once `parse_entry` has made the local an import item.
     */
    readonly dynamicImportDestructuredLocals: IntMap<boolean>,
    /**
     * Per namespace ref, how many of its `use_count_estimate` uses were an
     * accounted-for read (`ns.a`, a destructure, a truthiness test). Kept
     * beside the real count rather than decremented from it so the minifier's
     * single-use substitution still sees every use.
     */
    readonly namespaceTrackedUses: IntMap<u32>,
    readonly unwrapAllRequires: boolean,
    public commonjsNamedExports: BytesMap<CommonJSNamedExport>,
    public commonjsNamedExportsDeoptimized: boolean,
    public commonjsModuleExportsAssignedDeoptimized: boolean,
    /** Uses of `module` that became `module.exports` and stay in its use count. */
    public moduleExportsRewriteCount: u32,
    public commonjsNamedExportsNeedsConversion: u32,
    public hadCommonjsNamedExportsThisVisit: boolean,
    public commonjsReplacementStmts: Fixed<Stmt>,
    public thisExprCount: u32,
    public parsePassSymbolUses: BytesMap<ParsePassSymbolUse> | null,
    public hasCommonjsExportNames: boolean,
    public startsForParseOnly: StartsForParseOnly | null,
    public reportedStackOverflow: boolean,
    readonly tsInferConstraintBacktracks: u32[],
    readonly tsConditionalArrowAttempts: u32[],
    public shouldFoldTypescriptConstantExpressions: boolean,
    readonly emittedNamespaceVars: IntMap<boolean>,
    readonly isExportedInsideNamespace: IntMap<SymbolRef>,
    readonly localTypeNames: BytesMap<boolean>,
    public enclosingNamespaceArgRef: SymbolRef | null,
    readonly jsxImports: JSXImportSymbols,
    readonly jest: Jest,
    readonly importedMockApis: IntMap<MockApi>,
    public chaiImports: ChaiImports,
    public didApplyTestFeature: boolean,
    public hasHoistedMockStmt: boolean,
    public importRecords: ImportRecord[],
    public importRecordsForCurrentPart: u32[],
    readonly exportStarImportRecords: u32[],
    public importSymbolPropertyUses: IntMap<BytesMap<PropertyUse>>,
    public esmImportKeyword: SourceRange,
    public esmExportKeyword: SourceRange,
    public enclosingClassKeyword: SourceRange,
    readonly importItemsForNamespace: IntMap<BytesMap<LocRef>>,
    readonly isImportItem: IntMap<boolean>,
    public exportDefaultAliasOfImport: SymbolRef,
    public namedImports: IntMap<NamedImport>,
    public namedExports: BytesMap<NamedExport>,
    public needsJsxImport: boolean,
    readonly scopesInOrder: (ScopeOrder | null)[],
    public scopeOrderToVisit: Fixed<ScopeOrder>,
    public stmtExprValue: ExprData,
    public calledBinary: EBinary | null,
    public loopBody: StmtData,
    public moduleScope: Scope,
    public isControlFlowDead: boolean,
    public inDeletedExport: boolean,
    readonly usedByDeletedExports: u32[],
    readonly trackScopeUses: boolean,
    public visitScopeCount: u32,
    readonly fieldInitClassBodies: Scope[],
    public scopeUses: ScopeUse[],
    readonly spanUses: [Scope | null, u32][],
    public isInsideSingleStmtBody: boolean,
    public isRevisitForSubstitution: boolean,
    public methodCallMustBeReplacedWithUndefined: boolean,
    public hasNonLocalExportDeclareInsideNamespace: boolean,
    public awaitTarget: ExprData | null,
    public thenCatchChain: ThenCatchChain,
    public tempRefsToDeclare: TempRef[],
    public tempRefCount: i32,
    readonly decoratedClassNames: [SymbolRef, SymbolRef][],
    readonly relocatedTopLevelVars: LocRef[],
    public afterArrowBodyLoc: Loc,
    readonly constValues: IntMap<Expr>,
    public binaryExpressionStack: BinaryExpressionVisitor[],
    public binaryExpressionSimplifyStack: BinaryExpressionSimplifyVisitor[],
    readonly refToTsNamespaceMember: IntMap<TSMemberData>,
    public tsNamespace: RecentlyVisitedTSNamespace,
    readonly topLevelEnums: SymbolRef[],
    readonly scopesInOrderForEnum: IntMap<Fixed<ScopeOrder>>,
    public willWrapModuleInTryCatchForUsing: boolean,
    public hasNearestStmtList: boolean,
    public decoratorClassName: Bytes | null,
  ) {}

  readonly forNearestStmtList: Stmt[] = [];

  scopeOrderAt: u32 = 0;
}

/**
 * Runtime replacement for the former `IS_JSX_ENABLED` associated const
 * (JSX is no longer a const-generic type parameter — see `jsx_transform`).
 */
export function isJsxEnabled(p: P): boolean {
  "use inline";
  return jSXTransformTypeIsEnabled(p.jsxTransform);
}

export function reportStackOverflow(p: P, loc: Loc): void {
  if (p.reportedStackOverflow) return;
  p.reportedStackOverflow = true;
  p.log.errorAt(p.source, loc, "Maximum call stack size exceeded");
}

/**
 * Safe mutable projection of `nearest_stmt_list`.
 *
 * The pointer targets a `ListManaged` living on a parent
 * `visit_stmts_and_prepend_temp_refs` stack frame (saved/restored around
 * each visit), disjoint from `*self`, so a transient `&mut` tied to
 * `&mut self` cannot alias any other live borrow. Centralises the
 * `unsafe` so call sites stay safe.
 */
export function nearestStmtListMut(p: P): View<Stmt[]> | null {
  return p.hasNearestStmtList ? p.forNearestStmtList : null;
}
