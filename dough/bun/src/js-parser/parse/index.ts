"use on demand";
import { type Bytes, NOTHING, bytesOf, isSame, isText } from "../../../rust/bytes.ts";
import { Ref, caught, failureOf, holdsFor, orderOf, unfailing, unreachable } from "../../../rust/core.ts";
import { displayed } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { type Aim, ToPlace, ToRef, aim, aimed } from "../../../rust/pointers.ts";
import { Vec, exactCopy, pinned, roomy, searchBy, vecOf } from "../../../rust/vec.ts";
import { addressOfBytes, bitOf, ch, letters, subarray, u64 } from "dough";
import type { CommonJSNamedExport, DynamicImportUse, ScopeUse } from "../../ast/ast-result.ts";
import { BArray, BKind, BObject, Identifier as AstBIdentifier, Missing as AstBMissing, Property as AstBProperty } from "../../ast/b.ts";
import { Binding } from "../../ast/binding.ts";
import {
  Arrow,
  Await,
  BigInt,
  type Binary,
  Call,
  CallKind,
  CallUnwrap,
  type Dot,
  EArray,
  EFunction,
  EObject,
  ERegExp,
  EString,
  type Identifier as AstEIdentifier,
  Import,
  ImportMeta,
  type Index,
  JSXElement,
  JSXSpecialProp,
  Missing as AstEMissing,
  New,
  Null,
  type PrivateIdentifier,
  Spread,
  Super,
  Template,
  type TemplateContents,
  TemplateContentsKind,
  TemplatePart,
  UNARY_FLAGS_WAS_ORIGINALLY_DELETE_OF_IDENTIFIER_OR_PROPERTY_ACCESS,
  UNARY_FLAGS_WAS_ORIGINALLY_TYPEOF_IDENTIFIER,
  Unary,
  type UnaryFlags,
  Yield,
  identifierInit,
  internalBitFlagsDefault,
  jsxSpecialPropFromBytes,
  newNumber,
} from "../../ast/e.ts";
import {
  type Data as AstExprData,
  DataKind as AstExprDataKind,
  EFlags,
  EXPR_EMPTY,
  Expr,
  booleanIntoDataStore,
  getValueOfData_3,
  getValueOfData_4,
  getValueOfData_7,
  getValueOfData_8,
  identifierIntoDataStore,
  newTargetIntoDataStore,
  numberIntoDataStore,
  privateIdentifierIntoDataStore,
} from "../../ast/expr.ts";
import { Arg, Class as AstGClass, ClassStaticBlock, Decl, Fn, FnBody, Property as AstGProperty, PropertyKind } from "../../ast/g.ts";
import { Tag } from "../../ast/import-record.ts";
import {
  type AstRef,
  FlagsFunction,
  ImportKind,
  LOC_EMPTY,
  type Loc,
  type Log,
  PROPERTY_NONE,
  Property as AstProperty,
  RANGE_NONE,
  REF_NONE,
  Range,
  type Source,
  addRangeError,
  locDefault,
  locEql,
  locI,
  refInnerIndex,
} from "../../ast/index.ts";
import {
  PropertyModifierKeyword,
  T,
  isTypeScriptAccessibilityModifier,
  keyword as astLexerTablesKeyword,
  propertyModifierKeywordFind,
  tIsCloseBraceOrEof,
} from "../../ast/lexer-tables.ts";
import { Loader, loaderFromString } from "../../ast/loader.ts";
import {
  ArrayBinding,
  ClauseItem,
  DeclaredSymbolList,
  LocRef,
  type NamedExport,
  type NamedImport,
  type PropertyUse,
  type StmtOrExpr,
  StmtOrExprKind,
  StrictModeKind,
  getValueOfStmtOrExpr,
  storeRefAsPtr,
  storeRefEq,
  storeRefFromBump,
  storeSliceFromPinned,
  storeSliceFromVec,
} from "../../ast/nodes.ts";
import { Code, Level, levelGt, levelGte, levelLt, levelLte, levelSub } from "../../ast/op.ts";
import type { Imports } from "../../ast/runtime.ts";
import {
  Class as AstSClass,
  Comment,
  Directive,
  Kind as AstSKind,
  Local,
  LocalOrigin,
  Return,
  SEmpty,
  type SExpr,
  SFunction,
  TypeScript,
} from "../../ast/s.ts";
import { Kind as AstScopeKind, type Scope, membersContainsKey } from "../../ast/scope.ts";
import { type Data as AstStmtData, DataKind as AstStmtDataKind, Stmt } from "../../ast/stmt.ts";
import { type AstSymbol, Kind as AstSymbolKind, type Use } from "../../ast/symbol.ts";
import {
  type Data as AstTsData,
  METADATA_DEFAULT,
  type Metadata,
  MetadataKind,
  metadataDefault,
  metadataFinishIntersection,
  metadataFinishUnion,
  metadataMergeIntersection,
  metadataMergeUnion,
} from "../../ast/ts.ts";
import { astAllocVec } from "../../bun-alloc/index.ts";
import { babyVecIntoBumpSliceMut } from "../../bun-alloc/mimalloc-arena.ts";
import { quote } from "../../bun-core/fmt.ts";
import { toUtf8AllocWithType } from "../../bun-core/string/immutable.ts";
import type { StackCheck } from "../../bun-core/util.ts";
import type { ArrayHashMap, StringArrayHashMap, StringHashMap } from "../../collections/array-hash-map.ts";
import { vecFromArenaSlice, vecFromArenaSlice2, vecFromSlice, vecSlice } from "../../collections/vec-ext.ts";
import type { AutoHashContext, OfAutoHashContext21 } from "../../collections/zig-hash-map.ts";
import type { OfBytes3 } from "../../common/manuals.ts";
import { ownIntoDataStore } from "../../common/traits.ts";
import {
  ErrorKind,
  type JsParserErrorError,
  ThrownJsParserErrorError,
  errorFromJsParserLexerError,
  viaJsParserLexerError,
} from "../error.ts";
import { maybeCommaSpreadError } from "../fold.ts";
import { type Define, findSymbol } from "../index.ts";
import { type Lexer, ThrownJsParserLexerError, rangeOfIdentifier } from "../lexer.ts";
import type { WhileLoading } from "../lower/defer-requires.ts";
import type { MockApi } from "../lower/hoist-test-mocks.ts";
import type { ImportMetaGlobUse } from "../lower/import-meta-glob.ts";
import {
  type ImportRecordList,
  type RecentlyVisitedTSNamespace,
  type StartsForParseOnly,
  addImportRecord,
  b,
  convertExprToBindingAndInitializer,
  currentScope,
  declareBinding,
  declareSymbol,
  discardScopesUpTo,
  forbidLexicalDecl,
  isJsxEnabled,
  keyNameForError,
  loadNameFromRef,
  logArrowArgErrors,
  logExprErrors,
  markExprAsParenthesized,
  newExpr,
  newSymbol,
  pLog,
  pS,
  parserSnapshot,
  popAndDiscardScope,
  popAndFlattenScope,
  popScope,
  pushScopeForParsePass,
  requireInitializers,
  restoreParserSnapshot,
  storeNameInRef,
  validateFunctionName,
  willNeedBindingPattern,
} from "../p.ts";
import type { Options } from "./parse-entry.ts";
import { parseStmt } from "./parse-stmt.ts";
import { parseSuffix } from "./parse-suffix.ts";
import { parseTypeScriptDecorators } from "./parse-typescript.ts";
import {
  ARGUMENTS_STR,
  AsyncPrefixExpression,
  AwaitOrYield,
  DeferredArrowArgErrors,
  DeferredErrors,
  type DeferredImportNamespace,
  ExportClauseResult,
  ExprListLoc,
  ExprOrLetStmt,
  type FnOnlyDataVisit,
  FnOrArrowDataParse,
  type FnOrArrowDataVisit,
  ImportClause,
  type InvalidLoc,
  type JSXImportSymbols,
  JSXTag,
  type JSXTransformType,
  type Jest,
  LexicalDecl,
  type MacroState,
  ParenExprOpts,
  ParseClassOptions,
  type ParsePassSymbolUse,
  ParseStatementOptions,
  ParsedPath,
  PropertyOpts,
  type ReactRefresh,
  type ScopeOrder,
  SkipTypeParameterResult,
  StatementScope,
  THIS,
  TYPE_PARAMETER_FLAG_ALLOW_CONST_MODIFIER,
  TYPE_PARAMETER_FLAG_ALLOW_EMPTY_TYPE_PARAMETERS,
  TYPE_PARAMETER_FLAG_ALLOW_IN_OUT_VARIANCE_ANNOTATIONS,
  type TempRef,
  type ThenCatchChain,
  type TypeParameterFlag,
  asyncPrefixExpressionFind,
  isEvalOrArguments,
  jsxTagDataAsExpr,
  statementScopeIsModule,
  statementScopeIsNamespace,
} from "../parser.ts";
import {
  Kind as TypescriptKind,
  SkipTypeOptions,
  canFollowTypeArgumentsInExpression,
  isStartOfExpression,
  isTsArrowFnJsx,
  kindForIdentifier,
} from "../typescript.ts";
import type { BinaryExpressionVisitor } from "../visit/visit-binary.ts";
import { vecFromIter, vecFromIter2 } from "../../model/alloc/ast-alloc.ts";
import { alloc, allocSliceCopy, allocSliceCopy2, allocSliceCopy_Arg, allocSliceFillWith } from "../../model/alloc/mimalloc-arena.ts";
import { slice16 } from "../../model/ast/e.ts";
import { isSafeToRecurse } from "../../model/core/util.ts";
import { toEString } from "../../model/js-parser/lexer.ts";
import { Runtime } from "../../options-types/jsx.ts";
import { detachLifetime } from "../../ptr/index.ts";
import type { CompileResult, PendingCompile, ReactCompilerState } from "../../react-compiler/program.ts";
import { Records } from "../../../rust/records.ts";
import { HashMap, OfAutoHashContext3 } from "../../collections/zig-hash-map.ts";

const KEY_PROP_AFTER: Bytes = letters('"key" prop after a {...spread} is deprecated in JSX. Falling back to classic runtime.');

const INVALID_JSX_ESCAPE: Bytes = letters("Invalid JSX escape - use XML entity codes quotes or pass a JavaScript string instead");

const THE_FOLLOWING_EXPRESSION: Bytes = letters("The following expression is not returned because of an automatically-inserted semicolon");

/** What a parser of the bundler leaves to the next one of its thread */
class Rooms {
  readonly orders: Inline<Pinned<Vec<ScopeOrder>>> = new Vec<ScopeOrder>();
  readonly scopesInOrder: Inline<Pinned<Vec<ScopeOrder | null>>> = new Vec<ScopeOrder | null>();
  readonly scopeUses: Inline<Pinned<Vec<ScopeUse>>> = new Vec<ScopeUse>();
  readonly spanUses: Inline<Pinned<Vec<[Pinned<Scope> | null, u32]>>> = new Vec<[Pinned<Scope> | null, u32]>();
  readonly tsUseCounts: Inline<Pinned<Vec<u32>>> = new Vec<u32>();
  readonly partUses: Inline<Pinned<Vec<[u64, u32]>>> = new Vec<[u64, u32]>();
  readonly partUseSlot: Inline<Pinned<Vec<u64>>> = new Vec<u64>();
  readonly scopesForCurrentPart: Inline<Pinned<Vec<Pinned<Scope> | null>>> = new Vec<Pinned<Scope> | null>();
  readonly importRecordsForCurrentPart: Inline<Pinned<Vec<u32>>> = new Vec<u32>();
  readonly stmtsBeingParsed: Inline<Pinned<Vec<Stmt>>> = new Vec<Stmt>();
  readonly binaryExpressionSimplifyStack: Inline<Pinned<Vec<Pinned<Binary>>>> = new Vec<Pinned<Binary>>();
  readonly lists: Inline<Pinned<Vec<Pinned<Vec<Stmt>>>>> = new Vec<Pinned<Vec<Stmt>>>();
  readonly binaryExpressionStack: Inline<Pinned<Records<BinaryExpressionVisitor>>> = new Records<BinaryExpressionVisitor>();
  readonly declaredSymbols: Inline<Pinned<DeclaredSymbolList>> = DeclaredSymbolList.default();
  readonly isImportItem: Inline<Pinned<HashMap<AstRef, true, AutoHashContext, typeof OfAutoHashContext3>>> =
    HashMap.default2(OfAutoHashContext3);
}

let roomsHere: PerThread<Rooms | null> = null;

export class P<TYPESCRIPT_ extends Exact<boolean>, SCAN_ONLY extends Exact<boolean>> {
  /** Of all blocks that are open */
  readonly stmtsBeingParsed: Inline<Pinned<Vec<Stmt>>> = new Vec<Stmt>();

  readonly orders: Inline<Pinned<Vec<ScopeOrder>>> = new Vec<ScopeOrder>();
  readonly lists: Inline<Pinned<Vec<Pinned<Vec<Stmt>>>>> = new Vec<Pinned<Vec<Stmt>>>();
  takeList(): Pinned<Vec<Stmt>> {
    return this.lists.length > 0 ? this.lists.room[--this.lists.length] : pinned(new Vec<Stmt>());
  }
  putList(it: Pinned<Vec<Stmt>>): void {
    it.length = 0;
    this.lists.push(it);
  }
  private rooms: Rooms | null = null;

  /** Before the first statement */
  takeRooms(): void {
    const rooms = roomsHere ?? new Rooms();
    roomsHere = null;
    this.rooms = rooms;
    const first = this.scopesInOrder.pop();
    this.orders.takeRoomOf(rooms.orders);
    this.scopesInOrder.takeRoomOf(rooms.scopesInOrder);
    this.scopeUses.takeRoomOf(rooms.scopeUses);
    this.spanUses.takeRoomOf(rooms.spanUses);
    this.tsUseCounts.takeRoomOf(rooms.tsUseCounts);
    this.partUses.takeRoomOf(rooms.partUses);
    this.partUseSlot.takeRoomOf(rooms.partUseSlot);
    this.scopesForCurrentPart.takeRoomOf(rooms.scopesForCurrentPart);
    this.importRecordsForCurrentPart.takeRoomOf(rooms.importRecordsForCurrentPart);
    this.stmtsBeingParsed.takeRoomOf(rooms.stmtsBeingParsed);
    this.binaryExpressionSimplifyStack.takeRoomOf(rooms.binaryExpressionSimplifyStack);
    this.scopesInOrder.push(first);
    this.lists.become(rooms.lists);
    this.binaryExpressionStack.takeRoomOf(rooms.binaryExpressionStack);
    this.declaredSymbols.become(rooms.declaredSymbols);
    this.isImportItem.become(rooms.isImportItem);
  }

  /** Nothing is parsed or visited after this. */
  leaveRooms(): void {
    const rooms = this.rooms;
    if (rooms === null) return;
    rooms.orders.takeRoomOf(this.orders);
    rooms.scopesInOrder.takeRoomOf(this.scopesInOrder);
    rooms.scopeUses.takeRoomOf(this.scopeUses);
    rooms.spanUses.takeRoomOf(this.spanUses);
    rooms.tsUseCounts.takeRoomOf(this.tsUseCounts);
    rooms.partUses.takeRoomOf(this.partUses);
    rooms.partUseSlot.takeRoomOf(this.partUseSlot);
    rooms.scopesForCurrentPart.takeRoomOf(this.scopesForCurrentPart);
    rooms.importRecordsForCurrentPart.takeRoomOf(this.importRecordsForCurrentPart);
    rooms.stmtsBeingParsed.takeRoomOf(this.stmtsBeingParsed);
    rooms.binaryExpressionSimplifyStack.takeRoomOf(this.binaryExpressionSimplifyStack);
    rooms.lists.become(this.lists);
    rooms.binaryExpressionStack.takeRoomOf(this.binaryExpressionStack);
    this.declaredSymbols.clearRetainingCapacity();
    rooms.declaredSymbols.become(this.declaredSymbols);
    if (this.isImportItem.capacity() > 0x1000) this.isImportItem.become(HashMap.default2(OfAutoHashContext3));
    this.isImportItem.clear();
    rooms.isImportItem.become(this.isImportItem);
    roomsHere = rooms;
  }

  constructor(
    /**
     * Runtime JSX transform mode. Was the `<J: JsxT>` const-generic type
     * parameter; demoted to a field because JSX only affects a handful of
     * expression arms (see the `bun .` startup note in `parser.rs`) and the
     * 4× monomorphization (TYPESCRIPT × JSX) faulted in four copies of every
     * parser / visitor / lowerer body at startup.
     */
    readonly jsxTransform: JSXTransformType,
    readonly macro_: Inline<Pinned<MacroState>>,
    readonly options: Inline<Pinned<Options>>,
    /**
     * Raw pointer alias of `lexer.log`. Rust cannot store two `&'a mut Log` to one allocation
     * (Stacked-Borrows UB), so this is a `NonNull` and reborrowed at use sites
     * via `P.log()`. The pointee outlives `'a` (enforced by `Parser.init`).
     */
    readonly log: Log,
    readonly define: Pinned<Define>,
    readonly source: Pinned<Source>,
    readonly lexer: Inline<Pinned<Lexer>>,
    public allowIn: boolean,
    public allowPrivateIdentifiers: boolean,
    readonly hasTopLevelReturn: boolean,
    public latestReturnHadSemicolon: boolean,
    public hasImportMeta: boolean,
    public hasEsModuleSyntax: boolean,
    public topLevelAwaitKeyword: Range,
    readonly fnOrArrowDataParse: Inline<Pinned<FnOrArrowDataParse>>,
    public fnOrArrowDataVisit: FnOrArrowDataVisit,
    /** Only with `Features.listsLoads` */
    readonly whileLoading: Inline<Pinned<WhileLoading>>,
    public hasDeferredRequires: boolean,
    readonly fnOnlyDataVisit: Inline<Pinned<FnOnlyDataVisit>>,
    readonly allocatedNames: Inline<Pinned<Vec<Bytes>>>,
    public latestArrowArgLoc: Loc,
    public forbidSuffixAfterAsLoc: Loc,
    public currentScope: Pinned<Scope>,
    readonly scopesForCurrentPart: Inline<Pinned<Vec<Pinned<Scope> | null>>>,
    readonly symbols: Inline<Pinned<Vec<Pinned<AstSymbol>>>>,
    readonly tsUseCounts: Inline<Pinned<Vec<u32>>>,
    public exportsRef: AstRef,
    public requireRef: AstRef,
    public moduleRef: AstRef,
    public filenameRef: AstRef,
    public dirnameRef: AstRef,
    public importMetaRef: AstRef,
    public hmrApiRef: AstRef,
    /**
     * Used to track the `feature` function from `import { feature } from "bun:bundle"`.
     * When visiting e_call, if the target ref matches this, we replace the call with
     * a boolean based on whether the feature flag is enabled.
     */
    public bundlerFeatureFlagRef: AstRef,
    /** Set to true when visiting an if/ternary condition. feature() calls are only valid in this context. */
    public inBranchCondition: boolean,
    public hasClassicRuntimeWarned: boolean,
    public macroCallCount: u32,
    readonly hoistedRefForSloppyModeBlockFn: Inline<Pinned<HashMap<AstRef, AstRef, AutoHashContext, typeof OfAutoHashContext3>>>,
    public hasWithScope: boolean,
    /** A module-scope `var` has the name of a top-level function, which module code rejects. */
    public hasTopLevelFunctionMergedWithVar: boolean,
    public isFileConsideredToHaveEsmExports: boolean,
    public hasCalledRuntime: boolean,
    /**
     * The current part's symbol uses, built from `partUses` when the part
     * is done (`takeSymbolUses`); empty while visiting.
     */
    readonly symbolUses: Inline<Pinned<ArrayHashMap<AstRef, Use>>>,
    /**
     * The current part's uses in first-use order. By symbol inner index,
     * `part_use_slot[i]` says whether symbol `i` has a live entry in
     * `partUses` this part and where: one dense lookup per reference
     * instead of a hash-map probe.
     */
    readonly partUses: Inline<Pinned<Vec<[AstRef, Use]>>>,
    /** `generation << 32 | index`. */
    readonly partUseSlot: Inline<Pinned<Vec<u64>>>,
    public partGeneration: u32,
    readonly declaredSymbols: Inline<Pinned<DeclaredSymbolList>>,
    readonly runtimeImports: Inline<Pinned<Imports>>,
    /** Used with unwrap_commonjs_packages */
    readonly importsToConvertFromRequire: Inline<Pinned<Vec<Pinned<DeferredImportNamespace>>>>,
    readonly importsToConvertFromDynamicImport: Inline<Pinned<Vec<Pinned<DeferredImportNamespace>>>>,
    readonly dynamicImportAliases: Inline<Pinned<ArrayHashMap<u32, DynamicImportUse>>>,
    /**
     * User-declared locals holding an `import()` / `require()` namespace
     * (`const ns = await import(...)`, `.then(ns => ...)`, `{...rest}`):
     * `ns.foo` records the alias and the access is left as written.
     * Membership distinguishes these from unwrap_commonjs
     * `const x = require()` locals in `maybeRewritePropertyAccess`.
     */
    readonly dynamicImportNamespaceLocals: Inline<Pinned<HashMap<AstRef, Pinned<Vec<u32>>, AutoHashContext, typeof OfAutoHashContext3>>>,
    /**
     * Import records whose namespace is known to escape regardless of use
     * counts (one local bound to two records).
     */
    readonly dynamicImportEscapedRecords: Inline<Pinned<HashMap<u32, true, AutoHashContext, typeof OfAutoHashContext21>>>,
    /**
     * Import records with a use the printer can't rewrite to a direct read
     * of an export, so the linker must keep the namespace object.
     */
    readonly dynamicImportNeedsObject: Inline<Pinned<HashMap<u32, true, AutoHashContext, typeof OfAutoHashContext21>>>,
    /**
     * Namespace locals that hold a copy, not the namespace (`{...rest}`), or
     * that no source reads by name (`requireNamespaceRef`).
     */
    readonly dynamicImportCopiedLocals: Inline<Pinned<HashMap<AstRef, true, AutoHashContext, typeof OfAutoHashContext3>>>,
    /**
     * Locals a tracked destructure binds (`const { z } = await import(...)`).
     * `z.name` off one is recorded as an import property use so the linker
     * can bind it, once `parseEntry` has made the local an import item.
     */
    readonly dynamicImportDestructuredLocals: Inline<Pinned<HashMap<AstRef, true, AutoHashContext, typeof OfAutoHashContext3>>>,
    /**
     * Per namespace ref, how many of its `useCountEstimate` uses were an
     * accounted-for read (`ns.a`, a destructure, a truthiness test). Kept
     * beside the real count rather than decremented from it so the minifier's
     * single-use substitution still sees every use.
     */
    readonly namespaceTrackedUses: Inline<Pinned<HashMap<AstRef, u32, AutoHashContext, typeof OfAutoHashContext3>>>,
    readonly unwrapAllRequires: boolean,
    readonly commonjsNamedExports: Inline<Pinned<StringArrayHashMap<Pinned<CommonJSNamedExport>>>>,
    public commonjsNamedExportsDeoptimized: boolean,
    public commonjsModuleExportsAssignedDeoptimized: boolean,
    /** Uses of `module` that became `module.exports` and stay in its use count. */
    public moduleExportsRewriteCount: u32,
    public commonjsNamedExportsNeedsConversion: u32,
    public hadCommonjsNamedExportsThisVisit: boolean,
    public commonjsReplacementStmts: Lasting<Stmt[]>,
    /** How many `this` expressions the visit pass has seen. */
    public thisExprCount: u32,
    public parsePassSymbolUses: Pinned<StringArrayHashMap<ParsePassSymbolUse>> | null,
    /** Used by commonjs_at_runtime */
    public hasCommonjsExportNames: boolean,
    readonly stackCheck: StackCheck,
    /** `Parser.parseOnly`: where what does not say so itself starts. */
    public startsForParseOnly: Pinned<StartsForParseOnly> | null,
    public reportedStackOverflow: boolean,
    /**
     * Attempts to skip the constraint of an `infer` type that already backtracked,
     * keyed by the byte offset of the `extends` token shifted left by one, with the
     * low bit set when conditional types were disallowed. The outcome of such an
     * attempt is fully determined by that key, so a repeated attempt can return
     * `false` immediately instead of re-parsing the constraint. Without this memo,
     * every backtracked constraint gets re-parsed as the `extends` clause of a
     * conditional type, which re-runs the attempts nested inside it — exponential
     * for deeply nested `infer X extends` constraints inside template literal types
     * (found by fuzzing). Kept sorted for binary search; stays empty (no allocation)
     * until a constraint attempt actually backtracks, which is rare in real code.
     */
    readonly tsInferConstraintBacktracks: Inline<Pinned<Vec<u32>>>,
    /**
     * Outcomes of `isTypeScriptArrowReturnTypeAfterQuestionAndBeforeColon`,
     * keyed by the byte offset of the `:` shifted left by one, with the low bit set
     * when the attempt parsed an arrow function. The outcome depends only on the
     * source from that offset on, so the real parse that follows a discarded
     * attempt can reuse it. Without this memo every nested
     * `a ? (b) : c => <body> : e` inside the body is parsed once by the attempt and
     * once for real, which is exponential in the nesting depth. Kept sorted for
     * binary search.
     */
    readonly tsConditionalArrowAttempts: Inline<Pinned<Vec<u32>>>,
    /**
     * When this flag is enabled, we attempt to fold all expressions that
     * TypeScript would consider to be "constant expressions". This flag is
     * enabled inside each enum body block since TypeScript requires numeric
     * constant folding in enum definitions.
     *
     * We also enable this flag in certain cases in JavaScript files such as when
     * parsing "const" declarations at the top of a non-ESM file, but we still
     * reuse TypeScript's notion of "constant expressions" for our own convenience.
     *
     * As of TypeScript 5.0, a "constant expression" is defined as follows:
     *
     *   An expression is considered a constant expression if it is
     *
     *   * a number or string literal,
     *   * a unary +, -, or ~ applied to a numeric constant expression,
     *   * a binary +, -, *, /, %, **, <<, >>, >>>, |, &, ^ applied to two numeric constant expressions,
     *   * a binary + applied to two constant expressions whereof at least one is a string,
     *   * a template expression where each substitution expression is a constant expression,
     *   * a parenthesized constant expression,
     *   * a dotted name (e.g. x.y.z) that references a const variable with a constant expression initializer and no type annotation,
     *   * a dotted name that references an enum member with an enum literal type, or
     *   * a dotted name indexed by a string literal (e.g. x.y["z"]) that references an enum member with an enum literal type.
     *
     * More detail: https://github.com/microsoft/TypeScript/pull/50528. Note that
     * we don't implement certain items in this list. For example, we don't do all
     * number-to-string conversions since ours might differ from how JavaScript
     * would do it, which would be a correctness issue.
     *
     * This flag is also set globally when minify_syntax is enabled, in which this means
     * we always fold constant expressions.
     */
    public shouldFoldTypescriptConstantExpressions: boolean,
    readonly emittedNamespaceVars: Inline<Pinned<HashMap<AstRef, true, AutoHashContext, typeof OfAutoHashContext3>>>,
    readonly isExportedInsideNamespace: Inline<Pinned<HashMap<AstRef, AstRef, AutoHashContext, typeof OfAutoHashContext3>>>,
    readonly localTypeNames: Inline<Pinned<StringHashMap<boolean, Vec<boolean>, typeof OfBytes3>>>,
    public enclosingNamespaceArgRef: AstRef | null,
    readonly jsxImports: Inline<Pinned<JSXImportSymbols>>,
    /**
     * only applicable when `.options.features.reactFastRefresh` is set.
     * populated before visit pass starts.
     */
    readonly reactRefresh: Inline<Pinned<ReactRefresh>>,
    /**
     * only applicable when `.options.features.reactCompiler` is set.
     * populated before visit pass starts; `take()`n at each post-visit
     * hook site so a `ReactCompilerHost(&mut P)` can borrow alongside it.
     */
    public reactCompiler: ReactCompilerState | null,
    /**
     * The name that the `S.Function` / `S.Local` / `S.ExportDefault` statement being visited gives to the function
     * visited next. Consumed by `enterReactCompilerCandidate` one frame down.
     */
    public reactCompilerCandidateName: AstRef | null,
    /** The function visited next is the argument of a `memo(...)` / `forwardRef(...)` call. */
    public reactCompilerInReactHoc: boolean,
    /**
     * See `PendingCompile`. Set by `visitFunc` /
     * arrow-visit, consumed inside `visitStmts` between visit and mangle.
     */
    public reactCompilerPending: PendingCompile | null,
    /**
     * Compiled args/flags written by the `visitStmts` hook for `visitFunc` /
     * arrow-visit to apply to the original `G.Fn` / `E.Arrow`.
     */
    public reactCompilerResult: CompileResult | null,
    /** Visiting a function that is handed to the React Compiler, which re-declares its locals as new symbols. */
    public reactCompilerMayReplaceBody: boolean,
    /**
     * Functions the compiler outlined from a function that isn't at the top level. `visitStmts` puts them after the
     * statement it is visiting.
     */
    readonly reactCompilerOutlinedFromNested: Inline<Pinned<Vec<Stmt>>>,
    /**
     * only applicable when `.options.features.serverComponents` is
     * configured to wrap exports. populated before visit pass starts.
     */
    public serverComponentsWrapRef: AstRef,
    readonly jest: Inline<Pinned<Jest>>,
    readonly importedMockApis: Inline<Pinned<HashMap<AstRef, MockApi, AutoHashContext, typeof OfAutoHashContext3>>>,
    /** `assert` and `should` imported from "vitest", which re-exports them from chai. Bun imports them from the project's chai. */
    readonly chaiImports: Inline<Pinned<Vec<[Bytes, AstRef]>>>,
    /** Also computed outside `bun test`, for `usesTestApi()`. */
    public hasHoistedMockStmt: boolean,
    public importMetaGlobUse: ImportMetaGlobUse,
    readonly importMetaGlobImports: Inline<Pinned<Vec<Stmt>>>,
    /** The `(() => ({ ... }))()` wrappers that `rejectEagerImportMetaGlobs` makes throw in a CommonJS module. */
    readonly importMetaGlobEagerCalls: Inline<Pinned<Vec<Expr>>>,
    public importRecords: ImportRecordList,
    readonly importRecordsForCurrentPart: Inline<Pinned<Vec<u32>>>,
    readonly exportStarImportRecords: Inline<Pinned<Vec<u32>>>,
    /** Also holds the calls of `exports.name` under `exportsRef`, until `toAst`. */
    readonly importSymbolPropertyUses: Inline<
      Pinned<ArrayHashMap<AstRef, Pinned<StringHashMap<PropertyUse, Vec<PropertyUse>, typeof OfBytes3>>>>
    >,
    public esmImportKeyword: Range,
    public esmExportKeyword: Range,
    public enclosingClassKeyword: Range,
    readonly importItemsForNamespace: Inline<
      Pinned<HashMap<AstRef, Pinned<StringArrayHashMap<LocRef>>, AutoHashContext, typeof OfAutoHashContext3>>
    >,
    readonly isImportItem: Inline<Pinned<HashMap<AstRef, true, AutoHashContext, typeof OfAutoHashContext3>>>,
    /** See `Ast.exportDefaultAliasOfImport`. */
    public exportDefaultAliasOfImport: AstRef,
    readonly namedImports: Inline<Pinned<ArrayHashMap<AstRef, Pinned<NamedImport>>>>,
    readonly namedExports: Inline<Pinned<StringArrayHashMap<NamedExport>>>,
    public needsJsxImport: boolean,
    readonly scopesInOrder: Inline<Pinned<Vec<ScopeOrder | null>>>,
    public scopeOrderToVisit: Lasting<ScopeOrder[]>,
    public stmtExprValue: AstExprData,
    /** The target of the call that was entered last, if it is a binary expression. */
    public calledBinary: Pinned<Binary> | null,
    public loopBody: AstStmtData,
    public moduleScope: Pinned<Scope>,
    public isControlFlowDead: boolean,
    /**
     * Visiting an export that `replaceExports` deletes. Its uses are not counted (the code is
     * dead), but recorded in `usedByDeletedExports`.
     */
    public inDeletedExport: boolean,
    /**
     * The symbols (by inner index) that the deleted exports use. An import that only they use goes
     * with them, also in JavaScript, where an unused import otherwise stays for its side effects.
     * Few: the data functions of a page and what they use.
     */
    readonly usedByDeletedExports: Inline<Pinned<Vec<u32>>>,
    /** Fill `scopeUses` (bundling with the number renamer). */
    readonly trackScopeUses: boolean,
    /** Next `Scope.visitSpan` pre-order index. The module scope is 0. */
    public visitScopeCount: u32,
    /**
     * Class body scopes whose field initializer is being visited. Lowering
     * may move the initializer into the constructor, so its uses count as
     * uses anywhere in the class body.
     */
    readonly fieldInitClassBodies: Inline<Pinned<Vec<Pinned<Scope>>>>,
    /** Becomes `Ast.scopeUses`. */
    readonly scopeUses: Inline<Pinned<Vec<ScopeUse>>>,
    /**
     * `(class body scope, symbol)`; becomes `Ast.scopeUses.spans` once the
     * visit pass has numbered every scope. A `null` scope is the whole file.
     */
    readonly spanUses: Inline<Pinned<Vec<[Pinned<Scope> | null, u32]>>>,
    /**
     * True while `visitSingleStmt` is visiting a non-block body. `if`,
     * `else`, `while`, and `do` reach it without pushing a scope, so inside
     * their unbraced body `current_scope == module_scope` is still true at
     * module level even though the statement is not a top-level module
     * statement. `sExpr` consults this together with the scope check to
     * gate the CJS→ESM `export {}` rewrite. (`for`/`with`/`label` callers
     * push a scope first, and braced bodies take the `visitSingleStmtBlock`
     * path which also pushes a scope, so this flag is redundant for those.)
     */
    public isInsideSingleStmtBody: boolean,
    /**
     * We must be careful to avoid revisiting nodes that have scopes.
     * A revisited node can be part of a `define` value, which is shared with other parses.
     */
    public isRevisitForSubstitution: boolean,
    public methodCallMustBeReplacedWithUndefined: boolean,
    public hasNonLocalExportDeclareInsideNamespace: boolean,
    public awaitTarget: AstExprData | null,
    public thenCatchChain: ThenCatchChain,
    readonly tempRefsToDeclare: Inline<Pinned<Vec<TempRef>>>,
    public tempRefCount: i32,
    /**
     * `(innerClassRef, class name)` of each enclosing class whose body
     * reads the class through `innerClassRef`. A write to the name targets
     * the class's own binding, which throws as the immutable binding does.
     */
    readonly decoratedClassNames: Inline<Pinned<Vec<[AstRef, AstRef]>>>,
    readonly relocatedTopLevelVars: Inline<Pinned<Vec<LocRef>>>,
    public afterArrowBodyLoc: Loc,
    readonly constValues: Inline<Pinned<ArrayHashMap<AstRef, Expr>>>,
    readonly binaryExpressionStack: Inline<Pinned<Records<BinaryExpressionVisitor>>>,
    readonly binaryExpressionSimplifyStack: Inline<Pinned<Vec<Pinned<Binary>>>>,
    /**
     * We build up enough information about the TypeScript namespace hierarchy to
     * be able to resolve scope lookups and property accesses for TypeScript enum
     * and namespace features. Each JavaScript scope object inside a namespace
     * has a reference to a map of exported namespace members from sibling scopes.
     *
     * In addition, there is a map from each relevant symbol reference to the data
     * associated with that namespace or namespace member: "ref_to_ts_namespace_member".
     * This gives enough info to be able to resolve queries into the namespace.
     */
    readonly refToTsNamespaceMember: Inline<Pinned<HashMap<AstRef, AstTsData, AutoHashContext, typeof OfAutoHashContext3>>>,
    /**
     * When visiting expressions, namespace metadata is associated with the most
     * recently visited node. If namespace metadata is present, "tsNamespaceTarget"
     * will be set to the most recently visited node (as a way to mark that this
     * node has metadata) and "tsNamespaceMemberData" will be set to the metadata.
     */
    readonly tsNamespace: Inline<Pinned<RecentlyVisitedTSNamespace>>,
    readonly topLevelEnums: Inline<Pinned<Vec<AstRef>>>,
    readonly scopesInOrderForEnum: Inline<Pinned<ArrayHashMap<Loc, Lasting<ScopeOrder[]>>>>,
    public willWrapModuleInTryCatchForUsing: boolean,
    /** Used for react refresh, it must be able to insert `const _s = $RefreshSig$();` */
    public nearestStmtList: Pinned<Vec<Stmt>> | null,
    /**
     * Name from assignment context for anonymous decorated class expressions.
     * Set before visitExpr, consumed by lowerStandardDecoratorsImpl.
     */
    public decoratorClassName: Bytes | null,
    readonly scanOnly: SCAN_ONLY,
    readonly typescript: TYPESCRIPT_,
  ) {}

  parserLikeLexer(): Pinned<Lexer> {
    return this.lexer;
  }

  logPtr(): Log {
    return this.log;
  }

  eqlParserModuleRef(): AstRef {
    return this.moduleRef;
  }

  parserLikeSource(): Pinned<Source> {
    return this.source;
  }

  parseJsxElement(loc: Loc): Expr {
    // Nested child elements (`<a><b><c>...`) recurse back into this function,
    // so guard the stack the same way the other recursive parse entry points do.
    if (!isSafeToRecurse(this.stackCheck)) throw new ThrownJsParserErrorError({ kind: ErrorKind.StackOverflow });
    if (this.scanOnly) this.needsJsxImport = true;
    const tag = pinned(JSXTag.parse(this));
    // The tag may have TypeScript type arguments: "<Foo<T>/>"
    // Pass a flag to the type argument skipper because we need to call
    if (this.typescript) this.skipTypeScriptTypeArguments(false, true);
    let previousStringWithBackslashLoc: Loc = locDefault();
    let properties: Pinned<Vec<Pinned<AstGProperty>>> = astAllocVec<Pinned<AstGProperty>>();
    let keyPropI: i32 = -1;
    let flags: u8 = 0;
    let startTag: Expr | null = null;
    let canBeInlined: boolean = false;
    // Fragments don't have props
    // Fragments of the form "React.Fragment" are not parsed as fragments.
    const t = jsxTagDataAsExpr(tag.data);
    if (t !== null) {
      startTag = t as Expr | null;
      canBeInlined = this.options.features.jsxOptimizationInline;
      let spreadLoc: Loc = LOC_EMPTY;
      const props = pinned(new Vec<Pinned<AstGProperty>>());
      let firstSpreadPropI: i32 = -1;
      let i: i32 = 0;
      for (;;) {
        const token = this.lexer.token;
        if (token === T.TIdentifier) {
          // `i` must be incremented whenever this arm pushes a property.
          // The early `continue` for an ignored bare `key` prop
          // intentionally skips the increment: no property is pushed there, so
          // `keyPropI`/`firstSpreadPropI` stay valid indices into `props`.
          // Parse the prop name
          const keyRange = this.lexer.range();
          const propNameLiteral = this.lexer.identifier;
          const specialProp = jsxSpecialPropFromBytes(propNameLiteral) ?? JSXSpecialProp.Any;
          viaJsParserLexerError(() => this.lexer.nextInsideJsxElement());
          if (specialProp === JSXSpecialProp.Key) {
            // <ListItem key>
            if (this.lexer.token !== T.TEquals) {
              // Unlike Babel, we're going to just warn here and move on.
              pLog(this).addWarning(this.source, keyRange.loc, letters('"key" prop ignored. Must be a string, number or symbol.'));
              continue;
            }
            keyPropI = i;
          }
          const propName = newExpr(this, pinned(EString.init(propNameLiteral)), keyRange.loc, ownIntoDataStore);
          // Parse the value
          let value: Expr;
          if (this.lexer.token !== T.TEquals) {
            // Implicitly true value
            // <button selected>
            value = newExpr(this, true, (keyRange.loc + keyRange.len) | 0, booleanIntoDataStore);
          } else {
            canBeInlined = false;
            const ref = new Ref<i32>(previousStringWithBackslashLoc);
            try {
              value = this.parseJsxPropValueIdentifier(ref);
            } finally {
              previousStringWithBackslashLoc = ref.value;
            }
          }
          props.push(
            new AstGProperty(
              /* initializer */ null,
              PropertyKind.Normal,
              /* flags */ PROPERTY_NONE,
              /* classStaticBlock */ null,
              /* tsDecorators */ [],
              /* key */ propName,
              value,
              { kind: MetadataKind.MNone },
            ),
          );
          i = (i + 1) | 0;
        } else if (token === T.TOpenBrace) {
          // This arm must increment `i` once before exiting.
          // Use Next() not ExpectInsideJSXElement() so we can parse "..."
          viaJsParserLexerError(() => this.lexer.next());
          switch (this.lexer.token) {
            case T.TDotDotDot: {
              viaJsParserLexerError(() => this.lexer.next());
              canBeInlined = false;
              if (firstSpreadPropI === -1) firstSpreadPropI = i;
              spreadLoc = this.lexer.loc();
              const value = this.parseExpr(Level.Comma);
              props.push(
                new AstGProperty(
                  /* initializer */ null,
                  PropertyKind.Spread,
                  /* flags */ PROPERTY_NONE,
                  /* classStaticBlock */ null,
                  /* tsDecorators */ [],
                  /* key */ null,
                  value,
                  { kind: MetadataKind.MNone },
                ),
              );
              break;
            }
            case T.TIdentifier: {
              // This implements
              //  <div {foo} />
              //  ->
              //  <div foo={foo} />
              canBeInlined = false;
              // we need to figure out what the key they mean is
              // to do that, we must determine the key name
              const expr = this.parseExpr(Level.Lowest);
              let key: Expr;
              block: {
                const data = expr.data;
                switch (data.kind) {
                  case AstExprDataKind.EImportIdentifier: {
                    const ident = data.value;
                    key = newExpr(this, pinned(EString.init(loadNameFromRef(this, ident))), expr.loc, ownIntoDataStore);
                    break block;
                  }
                  case AstExprDataKind.ECommonjsExportIdentifier: {
                    const ident = data.value;
                    key = newExpr(this, pinned(EString.init(loadNameFromRef(this, ident))), expr.loc, ownIntoDataStore);
                    break block;
                  }
                  case AstExprDataKind.EIdentifier: {
                    const ident = data.value;
                    key = newExpr(this, pinned(EString.init(loadNameFromRef(this, ident))), expr.loc, ownIntoDataStore);
                    break block;
                  }
                  case AstExprDataKind.EDot: {
                    const dot = data.value;
                    key = newExpr(
                      this,
                      pinned(EString.init(storeRefAsPtr<Pinned<Dot>>(dot)!.name)),
                      storeRefAsPtr<Pinned<Dot>>(dot)!.nameLoc,
                      ownIntoDataStore,
                    );
                    break block;
                  }
                  case AstExprDataKind.EIndex: {
                    const index = data.value;
                    if (storeRefAsPtr<Pinned<Index>>(index)!.index.data.kind === AstExprDataKind.EString) {
                      key = storeRefAsPtr<Pinned<Index>>(index)!.index;
                      break block;
                    }
                    break;
                  }
                }
                // If we get here, it's invalid
                pLog(this).addError(this.source, expr.loc, letters("Invalid JSX prop shorthand, must be identifier, dot or string"));
                throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
              }
              props.push(
                new AstGProperty(
                  /* initializer */ null,
                  PropertyKind.Normal,
                  /* flags */ PROPERTY_NONE,
                  /* classStaticBlock */ null,
                  /* tsDecorators */ [],
                  key,
                  /* value */ expr,
                  { kind: MetadataKind.MNone },
                ),
              );
              break;
            }
            case T.TStringLiteral: {
              // This implements
              //  <div {"foo"} />
              //  <div {'foo'} />
              //  ->
              //  <div foo="foo" />
              // note: template literals are not supported, operations on strings are not supported either
              const keyLoc = this.lexer.loc();
              const keyStr: Pinned<EString> = viaJsParserLexerError(() => toEString(this.lexer));
              const key = newExpr(this, keyStr, keyLoc, ownIntoDataStore);
              viaJsParserLexerError(() => this.lexer.next());
              props.push(
                new AstGProperty(
                  /* initializer */ null,
                  PropertyKind.Normal,
                  /* flags */ PROPERTY_NONE,
                  /* classStaticBlock */ null,
                  /* tsDecorators */ [],
                  key,
                  /* value */ key,
                  { kind: MetadataKind.MNone },
                ),
              );
              break;
            }
            default:
              viaJsParserLexerError(() => this.lexer.unexpected());
          }
          viaJsParserLexerError(() => this.lexer.nextInsideJsxElement());
          i = (i + 1) | 0;
        } else {
          break;
        }
      }
      const isKeyAfterSpread = keyPropI > -1 && firstSpreadPropI > -1 && keyPropI > firstSpreadPropI;
      if (isKeyAfterSpread) flags = (flags | 1) & 255;
      properties = pinned(vecFromIter2(props));
      if (isKeyAfterSpread && this.options.jsx.runtime === Runtime.Automatic && !this.hasClassicRuntimeWarned) {
        pLog(this).addWarning(this.source, spreadLoc, KEY_PROP_AFTER);
        this.hasClassicRuntimeWarned = true;
      }
    }
    // People sometimes try to use the output of "JSON.stringify()" as a JSX
    // attribute when automatically-generating JSX code. Doing so is incorrect
    // because JSX strings work like XML instead of like JS (since JSX is XML-in-
    // JS). Specifically, using a backslash before a quote does not cause it to
    // be escaped:
    //
    //   JSX ends the "content" attribute here and sets "content" to 'some so-called \\'
    //                                          v
    //         <Button content="some so-called \"button text\"" />
    //                                                      ^
    //       There is no "=" after the JSX attribute "text", so we expect a ">"
    //
    // This code special-cases this error to provide a less obscure error message.
    if (this.lexer.token === T.TSyntaxError && isText(this.lexer.raw(), "\\") && previousStringWithBackslashLoc > 0) {
      const r = this.lexer.range();
      // Not dealing with this right now.
      pLog(this).addRangeError(this.source, r, INVALID_JSX_ESCAPE);
      throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
    }
    // A slash here is a self-closing element
    if (this.lexer.token === T.TSlash) {
      const closeTagLoc = this.lexer.loc();
      // Use NextInsideJSXElement() not Next() so we can parse ">>" as ">"
      viaJsParserLexerError(() => this.lexer.nextInsideJsxElement());
      if ((this.lexer.token as T) !== T.TGreaterThan) viaJsParserLexerError(() => this.lexer.expected(T.TGreaterThan));
      return newExpr(
        this,
        pinned(new JSXElement(startTag, properties.moved(), /* children */ astAllocVec<Expr>(), keyPropI, flags, closeTagLoc)),
        loc,
        ownIntoDataStore,
      );
    }
    // Use ExpectJSXElementChild() so we parse child strings
    viaJsParserLexerError(() => this.lexer.expectJsxElementChild(T.TGreaterThan));
    const children = pinned(new Vec<Expr>());
    // var last_element_i: usize = 0;
    for (;;) {
      switch (this.lexer.token as T) {
        case T.TStringLiteral: {
          const eString: Pinned<EString> = viaJsParserLexerError(() => toEString(this.lexer));
          children.push(newExpr(this, eString, loc, ownIntoDataStore));
          // Use Next() instead of NextJSXElementChild() here since the next token is an expression
          viaJsParserLexerError(() => this.lexer.nextJsxElementChild());
          break;
        }
        case T.TOpenBrace: {
          viaJsParserLexerError(() => this.lexer.next());
          const isSpread = (this.lexer.token as T) === T.TDotDotDot;
          if (isSpread) viaJsParserLexerError(() => this.lexer.next());
          // The expression is optional, and may be absent
          if ((this.lexer.token as T) !== T.TCloseBrace) {
            if (canBeInlined) canBeInlined = false;
            let expr = this.parseExpr(Level.Lowest);
            if (isSpread) expr = newExpr(this, pinned(new Spread(expr)), loc, ownIntoDataStore);
            children.push(expr);
          }
          // Use ExpectJSXElementChild() so we parse child strings
          viaJsParserLexerError(() => this.lexer.expectJsxElementChild(T.TCloseBrace));
          break;
        }
        case T.TLessThan: {
          const lessThanLoc = this.lexer.loc();
          viaJsParserLexerError(() => this.lexer.nextInsideJsxElement());
          if ((this.lexer.token as T) !== T.TSlash) {
            // This is a child element
            const child = this.parseJsxElement(lessThanLoc);
            children.push(child);
            // The call to parseJSXElement() above doesn't consume the last
            // TGreaterThan because the caller knows what Next() function to call.
            // Use NextJSXElementChild() here since the next token is an element
            // child.
            viaJsParserLexerError(() => this.lexer.nextJsxElementChild());
            continue;
          }
          // This is the closing element
          viaJsParserLexerError(() => this.lexer.nextInsideJsxElement());
          const endTag = pinned(JSXTag.parse(this));
          if (!isSame(endTag.name, tag.name)) {
            pLog(this).addRangeErrorFmtWithNote(
              this.source,
              endTag.range,
              `Expected closing JSX tag to match opening tag "<${asUtf8(tag.name)}>"`,
              "Opening tag here:",
              tag.range,
            );
            throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
          }
          if ((this.lexer.token as T) !== T.TGreaterThan) viaJsParserLexerError(() => this.lexer.expected(T.TGreaterThan));
          const tag2 = jsxTagDataAsExpr(tag.data);
          const children2 = pinned(vecFromIter<Expr, Pinned<Vec<Expr>>>(children));
          const closeTagLoc = endTag.range.loc;
          return newExpr(
            this,
            pinned(new JSXElement(tag2, properties.moved(), children2.moved(), keyPropI, flags, closeTagLoc)),
            loc,
            ownIntoDataStore,
          );
        }
        default:
          viaJsParserLexerError(() => this.lexer.unexpected());
          throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
      }
    }
  }

  /** Note: The caller has already parsed the "import" keyword */
  parseImportExpr(loc: Loc, level: Level): Expr {
    // Parse an "import.meta" expression
    if (this.lexer.token === T.TDot) {
      this.esmImportKeyword = rangeOfIdentifier(this.source, loc);
      viaJsParserLexerError(() => this.lexer.next());
      if (this.lexer.isContextualKeyword(letters("meta"))) {
        viaJsParserLexerError(() => this.lexer.next());
        this.hasImportMeta = true;
        return newExpr(this, new ImportMeta(), loc, ownIntoDataStore);
      }
      viaJsParserLexerError(() => this.lexer.expectedString(letters('"meta"')));
    }
    if (levelGt(level, Level.Call)) {
      const r = rangeOfIdentifier(this.source, loc);
      pLog(this).addRangeError(this.source, r, letters('Cannot use an "import" expression here without parentheses'));
    }
    // allow "in" inside call arguments;
    const oldAllowIn = this.allowIn;
    this.allowIn = true;
    this.lexer.preserveAllCommentsBefore = true;
    viaJsParserLexerError(() => this.lexer.expect(T.TOpenParen));
    // const comments = try p.lexer.comments_to_preserve_before.toOwnedSlice();
    this.lexer.commentsToPreserveBefore.length = 0;
    this.lexer.preserveAllCommentsBefore = false;
    const expr = this.parseExpr(Level.Comma);
    let importOptions = EXPR_EMPTY;
    if (this.lexer.token === T.TComma) {
      // "import('./foo.json', )"
      viaJsParserLexerError(() => this.lexer.next());
      if ((this.lexer.token as T) !== T.TCloseParen) {
        // "import('./foo.json', { assert: { type: 'json' } })"
        importOptions = this.parseExpr(Level.Comma);
        if (this.lexer.token === T.TComma) {
          // "import('./foo.json', { assert: { type: 'json' } }, )"
          viaJsParserLexerError(() => this.lexer.next());
        }
      }
    }
    viaJsParserLexerError(() => this.lexer.expect(T.TCloseParen));
    this.allowIn = oldAllowIn;
    if (this.scanOnly) {
      const data = expr.data;
      const sliceOpt =
        data.kind === AstExprDataKind.EString
          ? storeRefAsPtr<Pinned<EString>>(getValueOfData_7(expr.data))!.isUtf8() &&
            storeRefAsPtr<Pinned<EString>>(getValueOfData_7(expr.data))!.isPresent()
            ? storeRefAsPtr<Pinned<EString>>(getValueOfData_7(expr.data))!.slice()
            : null
          : null;
      if (sliceOpt !== null) {
        const importRecordIndex = addImportRecord(this, ImportKind.Dynamic, expr.loc, sliceOpt);
        // _ = comments; // TODO: leading_interior comments
        // .leading_interior_comments = comments,
        return newExpr(
          this,
          pinned(new Import(expr, importOptions, importRecordIndex, /* namespaceRef */ REF_NONE)),
          loc,
          ownIntoDataStore,
        );
      }
    }
    return newExpr(
      this,
      pinned(new Import(expr, importOptions, /* importRecordIndex */ 0xffffffff, /* namespaceRef */ REF_NONE)),
      loc,
      ownIntoDataStore,
    );
  }

  /** This assumes the "function" token has already been parsed */
  parseFnStmt(loc: Loc, opts: Pinned<ParseStatementOptions>, asyncRange: Range | null): Stmt {
    const isGenerator = this.lexer.token === T.TAsterisk;
    const isAsync = asyncRange !== null;
    // p.markLoweredSyntaxFeature(compat.AsyncAwait, asyncRange, compat.Generator)
    if (isGenerator) {
      // p.markSyntaxFeature(compat.Generator, p.lexer.Range())
      viaJsParserLexerError(() => this.lexer.next());
    } else if (isAsync) {
    }
    const lexicalDecl = opts.lexicalDecl;
    if (lexicalDecl === LexicalDecl.Forbid) {
      forbidLexicalDecl(this, loc);
    } else if (lexicalDecl === LexicalDecl.AllowFnInsideIf || lexicalDecl === LexicalDecl.AllowFnInsideLabel) {
      // Allow certain function statements in certain single-statement contexts
      if (opts.isTypescriptDeclare || isGenerator || isAsync) forbidLexicalDecl(this, loc);
    }
    let name: LocRef | null = null;
    let nameText = NOTHING;
    // The name is optional for "export default function() {}" pseudo-statements
    if (!opts.isNameOptional || this.lexer.token === T.TIdentifier) {
      const nameLoc = this.lexer.loc();
      nameText = this.lexer.identifier;
      viaJsParserLexerError(() => this.lexer.expect(T.TIdentifier));
      // Difference
      const ref_ = newSymbol(this, AstSymbolKind.Other, nameText);
      name = new LocRef(nameLoc, ref_);
    }
    // Even anonymous functions can have TypeScript type parameters
    if (this.typescript) this.skipTypeScriptTypeParameters(TYPE_PARAMETER_FLAG_ALLOW_CONST_MODIFIER);
    // Introduce a fake block scope for function declarations inside if statements
    let ifStmtScopeIndex: usize = 0;
    const hasIfScope = opts.lexicalDecl === LexicalDecl.AllowFnInsideIf;
    if (hasIfScope) ifStmtScopeIndex = pushScopeForParsePass(this, AstScopeKind.Block, loc);
    const scopeIndex = pushScopeForParsePass(this, AstScopeKind.FunctionArgs, this.lexer.loc());
    // Only allow omitting the body if we're parsing TypeScript
    const func = pinned(
      this.parseFn(
        name,
        new FnOrArrowDataParse(
          loc,
          /* allowAwait */ isAsync ? AwaitOrYield.AllowExpr : AwaitOrYield.AllowIdent,
          /* allowYield */ isGenerator ? AwaitOrYield.AllowExpr : AwaitOrYield.AllowIdent,
          /* allowSuperCall */ false,
          /* allowSuperProperty */ false,
          /* isTopLevel */ false,
          /* isConstructor */ false,
          opts.isTypescriptDeclare,
          /* hasArgumentDecorators */ false,
          /* hasDecorators */ false,
          /* isReturnDisallowed */ false,
          /* isThisDisallowed */ false,
          DeferredArrowArgErrors.default(),
          /* trackArrowArgErrors */ false,
          this.typescript,
          /* allowTsDecorators */ false,
        ),
      ),
    );
    this.fnOrArrowDataParse.hasArgumentDecorators = false;
    if (this.typescript) {
      // Don't output anything if it's just a forward declaration of a function
      if (opts.isTypescriptDeclare || (func.flags & (1 << FlagsFunction.IsForwardDeclaration)) !== 0) {
        popAndDiscardScope(this, scopeIndex);
        // Discard the fake block scope introduced above. A forward declaration
        // emits nothing (`S.TypeScript`), so the block must be removed from
        // `scopesInOrder` too — a plain `popScope()` only updates
        // `currentScope` and would leave the block orphaned in the scope order,
        // desyncing the visit pass (scope mismatch / pop past the topmost scope).
        if (hasIfScope) popAndDiscardScope(this, ifStmtScopeIndex);
        if (opts.isTypescriptDeclare && statementScopeIsNamespace(opts.scope) && opts.isExport)
          this.hasNonLocalExportDeclareInsideNamespace = true;
        return pS(this, new TypeScript(), loc);
      }
    }
    popScope(this);
    // Only declare the function after we know if it had a body or not. Otherwise
    // TypeScript code such as this will double-declare the symbol:
    //
    //     function foo(): void;
    //     function foo(): void {}
    //
    if (name !== null) {
      const kind = isGenerator || isAsync ? AstSymbolKind.GeneratorOrAsyncFunction : AstSymbolKind.HoistedFunction;
      const next = declareSymbol(this, kind, name.loc, nameText);
      name = name.withRef(next);
    }
    func.name = name;
    // flags is freshly built so unset → only insert when true
    if (hasIfScope) func.flags = (func.flags | (1 << FlagsFunction.HasIfScope)) & 255;
    if (opts.isExport) func.flags = (func.flags | (1 << FlagsFunction.IsExport)) & 255;
    // Balance the fake block scope introduced above
    if (hasIfScope) popScope(this);
    return pS(this, pinned(new SFunction(func.copy())), loc);
  }

  skipTypescriptReturnType(): void {
    "use inline";
    this.skipTypeScriptTypeWithOpts(Level.Lowest, (1 << SkipTypeOptions.IsReturnType) & 255, null, false);
  }

  static pfxTSuper<TYPESCRIPT_ extends boolean, SCAN_ONLY extends boolean>(p: P<TYPESCRIPT_, SCAN_ONLY>, level: Level): Expr {
    const loc = p.lexer.loc();
    const superRange = p.lexer.range();
    viaJsParserLexerError(() => p.lexer.next());
    const token = p.lexer.token;
    if (token === T.TOpenParen) {
      if (levelLt(level, Level.Call) && p.fnOrArrowDataParse.allowSuperCall) return newExpr(p, new Super(), loc, ownIntoDataStore);
    } else if (token === T.TDot || token === T.TOpenBracket) {
      if (p.fnOrArrowDataParse.allowSuperProperty) return newExpr(p, new Super(), loc, ownIntoDataStore);
    }
    pLog(p).addRangeError(p.source, superRange, letters('Unexpected "super"'));
    return newExpr(p, new Super(), loc, ownIntoDataStore);
  }

  parseMethodExpression(
    kind: PropertyKind,
    opts: Pinned<PropertyOpts>,
    isComputed: boolean,
    key: Ref<Expr>,
    keyRange: Range,
  ): Pinned<AstGProperty> | null {
    // markSyntaxFeature object extensions
    if (this.lexer.token === T.TOpenParen && kind !== PropertyKind.Get && (kind as PropertyKind) !== PropertyKind.Set) {
    }
    const loc = this.lexer.loc();
    const scopeIndex: usize = unfailing(() => pushScopeForParsePass(this, AstScopeKind.FunctionArgs, loc), ThrownJsParserErrorError);
    let isConstructor: boolean = false;
    // Forbid the names "constructor" and "prototype" in some cases
    if (opts.isClass && !isComputed) {
      const data = key.value.data;
      if (data.kind === AstExprDataKind.EString) {
        const str_ = data.value;
        if (!opts.isStatic && storeRefAsPtr<Pinned<EString>>(str_)!.eqlComptime(letters("constructor"))) {
          if (kind === PropertyKind.Get) {
            pLog(this).addRangeError(this.source, keyRange, letters("Class constructor cannot be a getter"));
          } else if (kind === PropertyKind.Set) {
            pLog(this).addRangeError(this.source, keyRange, letters("Class constructor cannot be a setter"));
          } else if (opts.isAsync) {
            pLog(this).addRangeError(this.source, keyRange, letters("Class constructor cannot be an async function"));
          } else if (opts.isGenerator) {
            pLog(this).addRangeError(this.source, keyRange, letters("Class constructor cannot be a generator function"));
          } else {
            isConstructor = true;
          }
        } else if (opts.isStatic && storeRefAsPtr<Pinned<EString>>(str_)!.eqlComptime(letters("prototype"))) {
          pLog(this).addRangeError(this.source, keyRange, letters('Invalid static method name "prototype"'));
        }
      }
    }
    // Only allow omitting the body if we're parsing TypeScript class
    const func = pinned(
      this.parseFn(
        null,
        new FnOrArrowDataParse(
          key.value.loc,
          /* allowAwait */ opts.isAsync ? AwaitOrYield.AllowExpr : AwaitOrYield.AllowIdent,
          /* allowYield */ opts.isGenerator ? AwaitOrYield.AllowExpr : AwaitOrYield.AllowIdent,
          /* allowSuperCall */ opts.classHasExtends && isConstructor,
          /* allowSuperProperty */ true,
          /* isTopLevel */ false,
          isConstructor,
          /* isTypescriptDeclare */ false,
          /* hasArgumentDecorators */ false,
          /* hasDecorators */ opts.tsDecorators.length > 0 || (opts.hasClassDecorators && isConstructor),
          /* isReturnDisallowed */ false,
          /* isThisDisallowed */ false,
          DeferredArrowArgErrors.default(),
          /* trackArrowArgErrors */ false,
          this.typescript && opts.isClass,
          opts.allowTsDecorators,
        ),
      ),
    );
    opts.hasArgumentDecorators = opts.hasArgumentDecorators || this.fnOrArrowDataParse.hasArgumentDecorators;
    this.fnOrArrowDataParse.hasArgumentDecorators = false;
    // "class Foo { foo(): void; foo(): void {} }"
    if ((func.flags & (1 << FlagsFunction.IsForwardDeclaration)) !== 0) {
      // Skip this property entirely
      popAndDiscardScope(this, scopeIndex);
      return null;
    }
    popScope(this);
    const func2 = pinned(func.copy());
    func2.flags = (func2.flags | (1 << FlagsFunction.IsUniqueFormalParameters)) & 255;
    const args = func2.args;
    const value = newExpr(this, pinned(new EFunction(func2.copy())), loc, ownIntoDataStore);
    // Enforce argument rules for accessors
    if (kind === PropertyKind.Get) {
      if (args.length > 0) {
        const r = rangeOfIdentifier(this.source, args[0].binding.loc);
        const keyName = keyNameForError(this, key.value);
        pLog(this).addRangeErrorFmt(this.source, r, `Getter ${asUtf8(keyName)} must have zero arguments`);
      }
    } else if (kind === PropertyKind.Set) {
      if (args.length !== 1) {
        let r = rangeOfIdentifier(this.source, args.length > 0 ? args[0].binding.loc : loc);
        if (args.length > 1) r = rangeOfIdentifier(this.source, args[1].binding.loc);
        const keyName = keyNameForError(this, key.value);
        pLog(this).addRangeErrorFmt(this.source, r, `Setter ${asUtf8(keyName)} must have exactly 1 argument (there are ${args.length})`);
      }
    }
    // Special-case private identifiers
    if (key.value.data.kind === AstExprDataKind.EPrivateIdentifier) {
      const declare =
        kind === PropertyKind.Get
          ? opts.isStatic
            ? AstSymbolKind.PrivateStaticGet
            : AstSymbolKind.PrivateGet
          : kind === PropertyKind.Set
            ? opts.isStatic
              ? AstSymbolKind.PrivateStaticSet
              : AstSymbolKind.PrivateSet
            : opts.isStatic
              ? AstSymbolKind.PrivateStaticMethod
              : AstSymbolKind.PrivateMethod;
      const name = loadNameFromRef(this, getValueOfData_8(key.value.data));
      if (isText(name, "#constructor")) pLog(this).addRangeError(this.source, keyRange, letters('Invalid method name "#constructor"'));
      const ref = unfailing(() => declareSymbol(this, declare, key.value.loc, name), ThrownJsParserErrorError);
      key.value = key.value.withData({ kind: AstExprDataKind.EPrivateIdentifier, value: ref });
    }
    let propFlags: u8 = 0;
    if (isComputed) propFlags = (propFlags | (1 << AstProperty.IsComputed)) & 255;
    propFlags = (propFlags | (1 << AstProperty.IsMethod)) & 255;
    if (opts.isStatic) propFlags = (propFlags | (1 << AstProperty.IsStatic)) & 255;
    return new AstGProperty(/* initializer */ null, kind, propFlags, /* classStaticBlock */ null, opts.tsDecorators, key.value, value, {
      kind: MetadataKind.MFunction,
    });
  }

  skipTypescriptReturnTypeWithMetadata(): Metadata {
    "use inline";
    const result: Gc<Ref<Metadata>> = new Ref<Metadata>(METADATA_DEFAULT);
    this.skipTypeScriptTypeWithOpts(Level.Lowest, (1 << SkipTypeOptions.IsReturnType) & 255, new ToRef<Metadata>(result), true);
    return result.value;
  }

  parseExprOrBindings(level: Level, errors: Pinned<DeferredErrors> | null, expr: Ref<Expr>): void {
    this.parseExprCommon(level, errors, EFlags.None, expr);
  }

  skipTypeScriptType(level: Level): void {
    this.skipTypeScriptTypeWithOpts(level, 0, null, false);
  }

  static pfxTOpenParen<TYPESCRIPT_ extends boolean, SCAN_ONLY extends boolean>(
    p: P<TYPESCRIPT_, SCAN_ONLY>,
    level: Level,
    flags: EFlags,
  ): Expr {
    const loc = p.lexer.loc();
    viaJsParserLexerError(() => p.lexer.next());
    // Arrow functions aren't allowed in the middle of expressions
    if (levelGt(level, Level.Assign)) {
      // Allow "in" inside parentheses
      const oldAllowIn = p.allowIn;
      p.allowIn = true;
      let value = p.parseExpr(Level.Lowest);
      const ref = new Ref<Expr>(value);
      markExprAsParenthesized(p, ref);
      value = ref.value;
      viaJsParserLexerError(() => p.lexer.expect(T.TCloseParen));
      p.allowIn = oldAllowIn;
      return value;
    }
    return p.parseParenExpr(loc, level, new ParenExprOpts(false, false, flags === EFlags.AfterQuestionAndBeforeColon));
  }

  skipTypeScriptTypeWithMetadata(level: Level): Metadata {
    "use inline";
    const result: Gc<Ref<Metadata>> = new Ref<Metadata>(METADATA_DEFAULT);
    this.skipTypeScriptTypeWithOpts(level, 0, new ToRef<Metadata>(result), true);
    return result.value;
  }

  parseExpr(level: Level): Expr {
    "use inline";
    let expr = EXPR_EMPTY;
    const ref = new Ref<Expr>(expr);
    try {
      this.parseExprCommon(level, null, EFlags.None, ref);
    } finally {
      expr = ref.value;
    }
    return expr;
  }

  parseExprWithFlags(level: Level, flags: EFlags, expr: Ref<Expr>): void {
    this.parseExprCommon(level, null, flags, expr);
  }

  skipTypeScriptBinding(): void {
    // Nested destructuring patterns in skipped type positions recurse through
    // this function; bound it like `parseBinding` does.
    if (!isSafeToRecurse(this.stackCheck)) throw new ThrownJsParserErrorError({ kind: ErrorKind.StackOverflow });
    switch (this.lexer.token) {
      case T.TIdentifier:
      case T.TThis:
        viaJsParserLexerError(() => this.lexer.next());
        break;
      case T.TOpenBracket:
        viaJsParserLexerError(() => this.lexer.next());
        // "[, , a]"
        while ((this.lexer.token as T) === T.TComma) viaJsParserLexerError(() => this.lexer.next());
        // "[a, b]"
        while ((this.lexer.token as T) !== T.TCloseBracket) {
          // "[...a]"
          if ((this.lexer.token as T) === T.TDotDotDot) viaJsParserLexerError(() => this.lexer.next());
          this.skipTypeScriptBinding();
          if ((this.lexer.token as T) !== T.TComma) break;
          viaJsParserLexerError(() => this.lexer.next());
        }
        viaJsParserLexerError(() => this.lexer.expect(T.TCloseBracket));
        break;
      case T.TOpenBrace:
        viaJsParserLexerError(() => this.lexer.next());
        while ((this.lexer.token as T) !== T.TCloseBrace) {
          let foundIdentifier: boolean = false;
          switch (this.lexer.token as T) {
            case T.TIdentifier:
              foundIdentifier = true;
              // "{...x}"
              viaJsParserLexerError(() => this.lexer.next());
              break;
            case T.TDotDotDot:
              viaJsParserLexerError(() => this.lexer.next());
              if ((this.lexer.token as T) !== T.TIdentifier) viaJsParserLexerError(() => this.lexer.unexpected());
              foundIdentifier = true;
              // "{1: y}"
              // "{'x': y}"
              viaJsParserLexerError(() => this.lexer.next());
              break;
            case T.TStringLiteral:
            case T.TNumericLiteral:
              viaJsParserLexerError(() => this.lexer.next());
              break;
            default:
              if (this.lexer.isIdentifierOrKeyword()) {
                // "{if: x}"
                viaJsParserLexerError(() => this.lexer.next());
              } else {
                viaJsParserLexerError(() => this.lexer.unexpected());
              }
          }
          if ((this.lexer.token as T) === T.TColon || !foundIdentifier) {
            viaJsParserLexerError(() => this.lexer.expect(T.TColon));
            this.skipTypeScriptBinding();
          }
          if ((this.lexer.token as T) !== T.TComma) break;
          viaJsParserLexerError(() => this.lexer.next());
        }
        viaJsParserLexerError(() => this.lexer.expect(T.TCloseBrace));
        break;
      default:
        viaJsParserLexerError(() => this.lexer.unexpected());
        throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
    }
  }

  parseExprCommon(level: Level, errors: Pinned<DeferredErrors> | null, flags: EFlags, expr: Ref<Expr>): void {
    if (!isSafeToRecurse(this.stackCheck)) throw new ThrownJsParserErrorError({ kind: ErrorKind.StackOverflow });
    const hadPureCommentBefore = this.lexer.hasPureCommentBefore && !this.options.ignoreDceAnnotations;
    expr.value = this.parsePrefix(level, errors, flags);
    // `errors` is reborrowed via as_deref_mut for each call site.
    // There is no formal spec for "__PURE__" comments but from reverse-
    // engineering, it looks like they apply to the next CallExpression or
    // NewExpression. So in "/* @__PURE__ */ a().b() + c()" the comment applies
    // to the expression "a().b()".
    if (hadPureCommentBefore && levelLt(level, Level.Call)) {
      parseSuffix(this, expr, levelSub(Level.Call, 1), errors, flags);
      const data = expr.value.data;
      if (data.kind === AstExprDataKind.ECall) {
        storeRefAsPtr<Pinned<Call>>(getValueOfData_3(expr.value.data))!.canBeUnwrappedIfUnused = CallUnwrap.IfUnused as CallUnwrap;
      } else if (data.kind === AstExprDataKind.ENew) {
        storeRefAsPtr<Pinned<New>>(getValueOfData_4(expr.value.data))!.canBeUnwrappedIfUnused = CallUnwrap.IfUnused as CallUnwrap;
      }
    }
    parseSuffix(this, expr, level, errors, flags);
  }

  static pfxTFalse<TYPESCRIPT_ extends boolean, SCAN_ONLY extends boolean>(p: P<TYPESCRIPT_, SCAN_ONLY>): Expr {
    "use inline";
    const loc = p.lexer.loc();
    viaJsParserLexerError(() => p.lexer.next());
    return newExpr<TYPESCRIPT_, SCAN_ONLY, boolean>(p, false, loc, booleanIntoDataStore);
  }

  static pfxTTrue<TYPESCRIPT_ extends boolean, SCAN_ONLY extends boolean>(p: P<TYPESCRIPT_, SCAN_ONLY>): Expr {
    "use inline";
    const loc = p.lexer.loc();
    viaJsParserLexerError(() => p.lexer.next());
    return newExpr<TYPESCRIPT_, SCAN_ONLY, boolean>(p, true, loc, booleanIntoDataStore);
  }

  static pfxTNull<TYPESCRIPT_ extends boolean, SCAN_ONLY extends boolean>(p: P<TYPESCRIPT_, SCAN_ONLY>): Expr {
    "use inline";
    const loc = p.lexer.loc();
    viaJsParserLexerError(() => p.lexer.next());
    return newExpr(p, new Null(), loc, ownIntoDataStore);
  }

  static pfxTThis<TYPESCRIPT_ extends boolean, SCAN_ONLY extends boolean>(p: P<TYPESCRIPT_, SCAN_ONLY>): Expr {
    const loc = p.lexer.loc();
    if (p.fnOrArrowDataParse.isThisDisallowed) pLog(p).addRangeError(p.source, p.lexer.range(), letters('Cannot use "this" here'));
    viaJsParserLexerError(() => p.lexer.next());
    return new Expr(loc, THIS);
  }

  parseYieldExpr(loc: Loc): Expr {
    let isStar: boolean = false;
    let value: Expr | null = null;
    // Nothing after a line break belongs to the "yield".
    if (!this.lexer.hasNewlineBefore) {
      // Parse a yield-from expression, which yields from an iterator
      isStar = this.lexer.token === T.TAsterisk;
      if (isStar) viaJsParserLexerError(() => this.lexer.next());
      // After "*" the operand is parsed whatever follows.
      if (isStar || this.isStartOfExpressionOrShiftAssign()) value = this.parseExpr(Level.Yield);
    }
    // `parseAssignmentExpressionOrHigher` returns it as it is: like the body of an arrow
    // function it ends the assignment expression.
    this.afterArrowBodyLoc = this.lexer.loc();
    return newExpr(this, pinned(new Yield(value, isStar)), loc, ownIntoDataStore);
  }

  static pfxTPrivateIdentifier<TYPESCRIPT_ extends boolean, SCAN_ONLY extends boolean>(p: P<TYPESCRIPT_, SCAN_ONLY>, level: Level): Expr {
    const loc = p.lexer.loc();
    if (!p.allowPrivateIdentifiers || !p.allowIn || levelGte(level, Level.Compare)) {
      viaJsParserLexerError(() => p.lexer.unexpected());
      throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
    }
    const name = p.lexer.identifier;
    viaJsParserLexerError(() => p.lexer.next());
    // Check for "#foo in bar"
    if (p.lexer.token !== T.TIn) viaJsParserLexerError(() => p.lexer.expected(T.TIn));
    const ref_ = storeNameInRef(p, name);
    return newExpr<TYPESCRIPT_, SCAN_ONLY, PrivateIdentifier>(p, ref_, loc, privateIdentifierIntoDataStore);
  }

  parseImportClause(): ImportClause {
    const babyVec = pinned(new Vec<Pinned<ClauseItem>>());
    viaJsParserLexerError(() => this.lexer.expect(T.TOpenBrace));
    let isSingleLine = !this.lexer.hasNewlineBefore;
    // this variable should not exist if we're not in a typescript file
    // Declared unconditionally — dead-store elim removes it when !TS.
    let hadTypeOnlyImports: boolean = false;
    while (this.lexer.token !== T.TCloseBrace) {
      // The alias may be a keyword;
      const isIdentifier = (this.lexer.token as T) === T.TIdentifier;
      const aliasLoc = this.lexer.loc();
      const alias = this.parseClauseAlias(letters("import"));
      let name: LocRef = new LocRef(aliasLoc, storeNameInRef(this, alias));
      let originalName = alias;
      viaJsParserLexerError(() => this.lexer.next());
      const probablyTypeOnlyImport =
        this.typescript && isText(alias, "type") && (this.lexer.token as T) !== T.TComma && (this.lexer.token as T) !== T.TCloseBrace;
      // "import { type xx } from 'mod'"
      // "import { type xx as yy } from 'mod'"
      // "import { type 'xx' as yy } from 'mod'"
      // "import { type as } from 'mod'"
      // "import { type as as } from 'mod'"
      // "import { type as as as } from 'mod'"
      if (probablyTypeOnlyImport) {
        if (this.lexer.isContextualKeyword(letters("as"))) {
          viaJsParserLexerError(() => this.lexer.next());
          if (this.lexer.isContextualKeyword(letters("as"))) {
            originalName = this.lexer.identifier;
            name = new LocRef(this.lexer.loc(), storeNameInRef(this, originalName));
            viaJsParserLexerError(() => this.lexer.next());
            if ((this.lexer.token as T) === T.TIdentifier) {
              // "import { type as as as } from 'mod'"
              // "import { type as as foo } from 'mod'"
              hadTypeOnlyImports = true;
              viaJsParserLexerError(() => this.lexer.next());
            } else {
              // "import { type as as } from 'mod'"
              babyVec.push(new ClauseItem(alias, aliasLoc, name, originalName));
            }
          } else if ((this.lexer.token as T) === T.TIdentifier) {
            hadTypeOnlyImports = true;
            // "import { type as xxx } from 'mod'"
            originalName = this.lexer.identifier;
            name = new LocRef(this.lexer.loc(), storeNameInRef(this, originalName));
            viaJsParserLexerError(() => this.lexer.expect(T.TIdentifier));
            if (isEvalOrArguments(originalName)) {
              const r = this.source.rangeOfString(name.loc);
              pLog(this).addRangeErrorFmt(this.source, r, `Cannot use ${asUtf8(originalName)} as an identifier here`);
            }
            babyVec.push(new ClauseItem(alias, aliasLoc, name, originalName));
          }
        } else {
          const isIdentifierInner = (this.lexer.token as T) === T.TIdentifier;
          // "import { type xx } from 'mod'"
          // "import { type xx as yy } from 'mod'"
          // "import { type if as yy } from 'mod'"
          // "import { type 'xx' as yy } from 'mod'"
          this.parseClauseAlias(letters("import"));
          viaJsParserLexerError(() => this.lexer.next());
          if (this.lexer.isContextualKeyword(letters("as"))) {
            // An import where the name is a keyword must have an alias
            viaJsParserLexerError(() => this.lexer.next());
            viaJsParserLexerError(() => this.lexer.expect(T.TIdentifier));
          } else if (!isIdentifierInner) {
            viaJsParserLexerError(() => this.lexer.expectedString(letters('"as"')));
          }
          hadTypeOnlyImports = true;
        }
      } else {
        if (this.lexer.isContextualKeyword(letters("as"))) {
          viaJsParserLexerError(() => this.lexer.next());
          originalName = this.lexer.identifier;
          name = new LocRef(aliasLoc, storeNameInRef(this, originalName));
          // An import where the name is a keyword must have an alias
          viaJsParserLexerError(() => this.lexer.expect(T.TIdentifier));
        } else if (!isIdentifier) {
          viaJsParserLexerError(() => this.lexer.expectedString(letters('"as"')));
        }
        // Reject forbidden names
        if (isEvalOrArguments(originalName)) {
          const r = rangeOfIdentifier(this.source, name.loc);
          pLog(this).addRangeErrorFmt(this.source, r, `Cannot use "${asUtf8(originalName)}" as an identifier here`);
        }
        babyVec.push(new ClauseItem(alias, aliasLoc, name, originalName));
      }
      if ((this.lexer.token as T) !== T.TComma) break;
      if (this.lexer.hasNewlineBefore) isSingleLine = false;
      viaJsParserLexerError(() => this.lexer.next());
      if (this.lexer.hasNewlineBefore) isSingleLine = false;
    }
    if (this.lexer.hasNewlineBefore) isSingleLine = false;
    viaJsParserLexerError(() => this.lexer.expect(T.TCloseBrace));
    return new ImportClause(babyVecIntoBumpSliceMut(babyVec), isSingleLine, this.typescript && hadTypeOnlyImports);
  }

  static pfxTIdentifier<TYPESCRIPT_ extends boolean, SCAN_ONLY extends boolean>(
    p: P<TYPESCRIPT_, SCAN_ONLY>,
    level: Level,
    flags: EFlags,
  ): Expr {
    const loc = p.lexer.loc();
    const name = p.lexer.identifier;
    // Fast path: only `async` / `await` / `yield` need `nameRange` and the raw
    // (possibly escaped) token text. For every other identifier — the vast
    // majority of identifier-prefix expressions — skip the bounds-checked
    // `raw()` slice and the `range()` construction. Both must be read before
    // `lexer.next()` advances past the token, so compute them here when needed.
    const asyncKind = asyncPrefixExpressionFind(name);
    let nameRange: Range;
    let raw: Bytes;
    if (asyncKind === AsyncPrefixExpression.None) {
      nameRange = RANGE_NONE;
      raw = name;
    } else {
      nameRange = p.lexer.range();
      raw = p.lexer.raw();
    }
    viaJsParserLexerError(() => p.lexer.next());
    // Handle async and await expressions
    switch (asyncKind) {
      case AsyncPrefixExpression.IsAsync:
        if (
          (addressOfBytes(raw) === addressOfBytes(name) && raw.length === name.length) ||
          asyncPrefixExpressionFind(raw) === AsyncPrefixExpression.IsAsync
        )
          return p.parseAsyncPrefixExpr(nameRange, level, flags);
        break;
      case AsyncPrefixExpression.IsAwait:
        switch (p.fnOrArrowDataParse.allowAwait) {
          case AwaitOrYield.ForbidAll:
            pLog(p).addRangeError(p.source, nameRange, letters('The keyword "await" cannot be used here'));
            break;
          case AwaitOrYield.AllowExpr:
            if (asyncPrefixExpressionFind(raw) !== AsyncPrefixExpression.IsAwait) {
              pLog(p).addRangeError(p.source, nameRange, letters('The keyword "await" cannot be escaped'));
            } else {
              if (p.fnOrArrowDataParse.isTopLevel) p.topLevelAwaitKeyword = nameRange;
              if (p.fnOrArrowDataParse.trackArrowArgErrors)
                p.fnOrArrowDataParse.arrowArgErrors = p.fnOrArrowDataParse.arrowArgErrors.withInvalidExprAwait(nameRange);
              const value = p.parseExpr(Level.Prefix);
              if (p.lexer.token === T.TAsteriskAsterisk) {
                viaJsParserLexerError(() => p.lexer.unexpected());
                throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
              }
              return newExpr(p, pinned(new Await(value)), loc, ownIntoDataStore);
            }
            break;
          default:
            p.lexer.prevTokenWasAwaitKeyword = true;
            p.lexer.fnOrArrowStartLoc = p.fnOrArrowDataParse.needsAsyncLoc;
            break;
        }
        break;
      case AsyncPrefixExpression.IsYield: {
        const allowYield = p.fnOrArrowDataParse.allowYield;
        if (allowYield === AwaitOrYield.ForbidAll) {
          pLog(p).addRangeError(p.source, nameRange, letters('The keyword "yield" cannot be used here'));
        } else if (allowYield === AwaitOrYield.AllowExpr) {
          if (asyncPrefixExpressionFind(raw) !== AsyncPrefixExpression.IsYield) {
            pLog(p).addRangeError(p.source, nameRange, letters('The keyword "yield" cannot be escaped'));
          } else {
            if (levelGt(level, Level.Assign))
              pLog(p).addRangeError(p.source, nameRange, letters('Cannot use a "yield" here without parentheses'));
            if (p.fnOrArrowDataParse.trackArrowArgErrors)
              p.fnOrArrowDataParse.arrowArgErrors = p.fnOrArrowDataParse.arrowArgErrors.withInvalidExprYield(nameRange);
            return p.parseYieldExpr(loc);
          }
        } else if (!p.lexer.hasNewlineBefore) {
          // .allow_ident => {
          // },
          // Try to gracefully recover if "yield" is used in the wrong place
          switch (p.lexer.token) {
            case T.TNull:
            case T.TIdentifier:
            case T.TFalse:
            case T.TTrue:
            case T.TNumericLiteral:
            case T.TBigIntegerLiteral:
            case T.TStringLiteral:
              pLog(p).addRangeError(p.source, nameRange, letters('Cannot use "yield" outside a generator function'));
              break;
          }
        }
        break;
      }
      default:
        break;
    }
    // Handle the start of an arrow expression
    if (p.lexer.token === T.TEqualsGreaterThan && levelLte(level, Level.Assign)) {
      const ref_ = storeNameInRef(p, name);
      const binding = b(p, pinned(new AstBIdentifier(ref_)), loc);
      const args = allocSliceCopy_Arg([
        new Arg(/* tsDecorators */ [], binding, /* default_ */ null, /* isTypescriptCtorField */ false, { kind: MetadataKind.MNone }),
      ]);
      unfailing(() => pushScopeForParsePass(p, AstScopeKind.FunctionArgs, loc), ThrownJsParserErrorError);
      // pop_scope runs before `?` propagates
      const fnOrArrowData = pinned(
        new FnOrArrowDataParse(
          loc,
          /* allowAwait */ AwaitOrYield.AllowIdent,
          /* allowYield */ AwaitOrYield.AllowIdent,
          /* allowSuperCall */ false,
          /* allowSuperProperty */ false,
          /* isTopLevel */ false,
          /* isConstructor */ false,
          /* isTypescriptDeclare */ false,
          /* hasArgumentDecorators */ false,
          /* hasDecorators */ false,
          /* isReturnDisallowed */ false,
          /* isThisDisallowed */ false,
          DeferredArrowArgErrors.default(),
          /* trackArrowArgErrors */ false,
          /* allowMissingBodyForTypeScript */ false,
          /* allowTsDecorators */ false,
        ),
      );
      const arrowResult = caught((): Pinned<Arrow> => p.parseArrowBody(args, fnOrArrowData), ThrownJsParserErrorError);
      popScope(p);
      if (arrowResult instanceof ThrownJsParserErrorError) throw arrowResult;
      return newExpr(p, arrowResult, loc, ownIntoDataStore);
    }
    const ref_ = storeNameInRef(p, name);
    return Expr.initIdentifier(ref_, loc);
  }

  /**
   * `isStartOfExpression`. TypeScript's scanner always produces `>` first and only rescans on request, so until then `>>=` and `>>>=`
   * count as binary operators, and a binary operator counts as the start of an expression with a missing left operand.
   */
  isStartOfExpressionOrShiftAssign(): boolean {
    "use cold";
    return (
      isStartOfExpression(this) ||
      this.lexer.token === T.TGreaterThanGreaterThanEquals ||
      this.lexer.token === T.TGreaterThanGreaterThanGreaterThanEquals
    );
  }

  parseClass(classKeyword: Range, name: LocRef | null, classOpts: Pinned<ParseClassOptions>): AstGClass {
    let extends_: Expr | null = null;
    let hasDecorators: boolean = false;
    let hasAutoAccessor: boolean = false;
    if (this.lexer.token === T.TExtends) {
      viaJsParserLexerError(() => this.lexer.next());
      extends_ = this.parseExpr(Level.New);
      // TypeScript's type argument parser inside expressions backtracks if the
      // first token after the end of the type parameter list is "{", so the
      // parsed expression above will have backtracked if there are any type
      // arguments. This means we have to re-parse for any type arguments here.
      // This seems kind of wasteful to me but it's what the official compiler
      // does and it probably doesn't have that high of a performance overhead
      // because "extends" clauses aren't that frequent, so it should be ok.
      // isInsideJSXElement
      if (this.typescript) this.skipTypeScriptTypeArguments(false, false);
    }
    if (this.typescript) {
      if (this.lexer.isContextualKeyword(letters("implements"))) {
        viaJsParserLexerError(() => this.lexer.next());
        for (;;) {
          this.skipTypeScriptType(Level.Lowest);
          if (this.lexer.token !== T.TComma) break;
          viaJsParserLexerError(() => this.lexer.next());
        }
      }
    }
    const bodyLoc = this.lexer.loc();
    viaJsParserLexerError(() => this.lexer.expect(T.TOpenBrace));
    const properties = pinned(new Vec<Pinned<AstGProperty>>());
    // Allow "in" and private fields inside class bodies
    const { allowIn: oldAllowIn, allowPrivateIdentifiers: oldAllowPrivateIdentifiers } = this;
    this.allowIn = true;
    this.allowPrivateIdentifiers = true;
    // A scope is needed for private identifiers
    const scopeIndex: usize = unfailing(() => pushScopeForParsePass(this, AstScopeKind.ClassBody, bodyLoc), ThrownJsParserErrorError);
    while (!tIsCloseBraceOrEof(this.lexer.token)) {
      if (this.lexer.token === T.TSemicolon) {
        viaJsParserLexerError(() => this.lexer.next());
        continue;
      }
      // `opts` is fully
      // reinitialized here every iteration before any read, so declare
      // per-iteration.
      const opts = pinned(
        new PropertyOpts(
          /* declareRange */ RANGE_NONE,
          /* isAsync */ false,
          /* isGenerator */ false,
          /* isStatic */ false,
          /* isClass */ true,
          extends_ !== null,
          classOpts.allowTsDecorators,
          /* isTsAbstract */ false,
          /* tsDecorators */ [],
          /* hasArgumentDecorators */ false,
          /* hasClassDecorators */ false,
        ),
      );
      // Parse decorators for this property
      const firstDecoratorLoc = this.lexer.loc();
      const propertyScopeIndex = this.scopesInOrder.length;
      if (opts.allowTsDecorators) {
        opts.tsDecorators = storeSliceFromPinned(parseTypeScriptDecorators(this));
        opts.hasClassDecorators = classOpts.tsDecorators.length > 0;
        hasDecorators = hasDecorators || opts.tsDecorators.length > 0;
      }
      // This property may turn out to be a type in TypeScript, which should be ignored
      const property = this.parseProperty(PropertyKind.Normal, opts, null);
      if (property !== null) {
        const starts = this.startsForParseOnly;
        if (starts !== null) {
          const block = property.classStaticBlockRef();
          const namedAt = block !== null ? block.loc : property.key !== null ? property.key.loc : null;
          if (namedAt !== null) starts.classElements.insert(namedAt, firstDecoratorLoc);
        }
        properties.push(property);
        hasAutoAccessor = hasAutoAccessor || property.kind === PropertyKind.AutoAccessor;
        // Forbid decorators on class constructors
        if (opts.tsDecorators.length > 0) {
          const key = property.key;
          if (key !== null) {
            const data = key.data;
            if (data.kind === AstExprDataKind.EString) {
              const str_ = data.value;
              if (storeRefAsPtr<Pinned<EString>>(str_)!.eqlComptime(letters("constructor")))
                pLog(this).addError<Bytes>(
                  this.source,
                  firstDecoratorLoc,
                  letters("TypeScript does not allow decorators on class constructors"),
                );
            }
          }
        }
        hasDecorators = hasDecorators || opts.hasArgumentDecorators;
      } else {
        // The property was dropped (e.g. a TypeScript overload signature or
        // abstract method), which drops its decorators and computed key too.
        // Discard any scopes recorded while parsing them or the visit pass
        // will hit a scope order mismatch.
        discardScopesUpTo(this, propertyScopeIndex);
      }
    }
    if (classOpts.isTypeScriptDeclare) popAndDiscardScope(this, scopeIndex);
    else popScope(this);
    this.allowIn = oldAllowIn;
    this.allowPrivateIdentifiers = oldAllowPrivateIdentifiers;
    const closeBraceLoc = this.lexer.loc();
    viaJsParserLexerError(() => this.lexer.expect(T.TCloseBrace));
    const hasAnyDecorators = hasDecorators || classOpts.tsDecorators.length > 0;
    // `classOpts` holds a shared slice; the visit pass writes to this one.
    const tsDecorators = storeSliceFromPinned(vecFromArenaSlice(classOpts.tsDecorators).all());
    const all = babyVecIntoBumpSliceMut(properties);
    const shouldLowerStandardDecorators = this.options.features.standardDecorators && (hasAnyDecorators || hasAutoAccessor);
    return new AstGClass(
      classKeyword,
      tsDecorators,
      name,
      /* extends_ */ extends_,
      bodyLoc,
      closeBraceLoc,
      /* properties */ all,
      /* hasDecorators */ hasAnyDecorators,
      shouldLowerStandardDecorators,
      /* assignsFieldsInConstructor */ false,
      /* innerClassRef */ REF_NONE,
    );
  }

  skipTypescriptFnArgs(): void {
    viaJsParserLexerError(() => this.lexer.expect(T.TOpenParen));
    while (this.lexer.token !== T.TCloseParen) {
      // "(...a)"
      if ((this.lexer.token as T) === T.TDotDotDot) viaJsParserLexerError(() => this.lexer.next());
      this.skipTypeScriptBinding();
      // "(a?)"
      if ((this.lexer.token as T) === T.TQuestion) viaJsParserLexerError(() => this.lexer.next());
      // "(a: any)"
      if ((this.lexer.token as T) === T.TColon) {
        viaJsParserLexerError(() => this.lexer.next());
        this.skipTypeScriptType(Level.Lowest);
      }
      // "(a, b)"
      if ((this.lexer.token as T) !== T.TComma) break;
      viaJsParserLexerError(() => this.lexer.next());
    }
    viaJsParserLexerError(() => this.lexer.expect(T.TCloseParen));
  }

  parseFn(name: LocRef | null, opts: Pinned<FnOrArrowDataParse>): Fn {
    let initialFlags: u8 = 0;
    if (opts.allowAwait === AwaitOrYield.AllowExpr) initialFlags = (initialFlags | (1 << FlagsFunction.IsAsync)) & 255;
    if (opts.allowYield === AwaitOrYield.AllowExpr) initialFlags = (initialFlags | (1 << FlagsFunction.IsGenerator)) & 255;
    const func = pinned(
      new Fn(
        name,
        this.lexer.loc(),
        /* args */ [],
        new FnBody(LOC_EMPTY, []),
        /* argumentsRef */ REF_NONE,
        initialFlags,
        /* returnTsMetadata */ { kind: MetadataKind.MNone },
      ),
    );
    viaJsParserLexerError(() => this.lexer.expect(T.TOpenParen));
    // Await and yield are not allowed in function arguments
    // `FnOrArrowDataParse` is `Clone`, so save/restore is a clone.
    const oldFnOrArrowData = pinned(this.fnOrArrowDataParse.clone());
    this.fnOrArrowDataParse.allowAwait = opts.allowAwait === AwaitOrYield.AllowExpr ? AwaitOrYield.ForbidAll : AwaitOrYield.AllowIdent;
    this.fnOrArrowDataParse.allowYield = opts.allowYield === AwaitOrYield.AllowExpr ? AwaitOrYield.ForbidAll : AwaitOrYield.AllowIdent;
    // Don't suggest inserting "async" before anything if "await" is found
    this.fnOrArrowDataParse.needsAsyncLoc = LOC_EMPTY;
    // If "super()" is allowed in the body, it's allowed in the arguments
    this.fnOrArrowDataParse.allowSuperCall = opts.allowSuperCall;
    this.fnOrArrowDataParse.allowSuperProperty = opts.allowSuperProperty;
    let restArg: boolean = false;
    let argHasDecorators: boolean = false;
    const args = pinned(new Vec<Pinned<Arg>>());
    while (this.lexer.token !== T.TCloseParen) {
      // Skip over "this" type annotations
      if (this.typescript && (this.lexer.token as T) === T.TThis) {
        viaJsParserLexerError(() => this.lexer.next());
        if ((this.lexer.token as T) === T.TColon) {
          viaJsParserLexerError(() => this.lexer.next());
          this.skipTypeScriptType(Level.Lowest);
        }
        if ((this.lexer.token as T) !== T.TComma) break;
        viaJsParserLexerError(() => this.lexer.next());
        continue;
      }
      let tsDecorators: Lasting<Expr[]> = [];
      if (opts.allowTsDecorators) {
        tsDecorators = storeSliceFromPinned(parseTypeScriptDecorators(this));
        if (tsDecorators.length !== 0) argHasDecorators = true;
      }
      if ((func.flags & (1 << FlagsFunction.HasRestArg)) === 0 && (this.lexer.token as T) === T.TDotDotDot) {
        // p.markSyntaxFeature
        viaJsParserLexerError(() => this.lexer.next());
        restArg = true;
        func.flags = (func.flags | (1 << FlagsFunction.HasRestArg)) & 255;
      }
      let isTypescriptCtorField: boolean = false;
      const isIdentifier = (this.lexer.token as T) === T.TIdentifier;
      let text = this.lexer.identifier;
      let arg = this.parseBinding(false);
      let tsMetadata = metadataDefault();
      if (this.typescript) {
        if (isIdentifier && opts.isConstructor) {
          // Skip over TypeScript accessibility modifiers, which turn this argument
          // into a class field when used inside a class constructor. This is known
          // as a "parameter property" in TypeScript.
          for (;;) {
            const token = this.lexer.token as T;
            if (token === T.TIdentifier || token === T.TOpenBrace || token === T.TOpenBracket) {
              if (!isTypeScriptAccessibilityModifier(text)) break;
              isTypescriptCtorField = true;
              // TypeScript requires an identifier binding
              if ((this.lexer.token as T) !== T.TIdentifier) viaJsParserLexerError(() => this.lexer.expect(T.TIdentifier));
              text = this.lexer.identifier;
              // Re-parse the binding (the current binding is the TypeScript keyword)
              arg = this.parseBinding(false);
            } else {
              break;
            }
          }
        }
        // "function foo(a?) {}"
        if ((this.lexer.token as T) === T.TQuestion) viaJsParserLexerError(() => this.lexer.next());
        // "function foo(a: any) {}"
        if ((this.lexer.token as T) === T.TColon) {
          viaJsParserLexerError(() => this.lexer.next());
          if (!restArg) {
            if (
              this.options.features.emitDecoratorMetadata &&
              opts.allowTsDecorators &&
              (opts.hasArgumentDecorators || opts.hasDecorators || argHasDecorators)
            ) {
              tsMetadata = this.skipTypeScriptTypeWithMetadata(Level.Lowest);
            } else {
              // rest parameter is always object, leave metadata as m_none
              this.skipTypeScriptType(Level.Lowest);
            }
          } else {
            this.skipTypeScriptType(Level.Lowest);
          }
        }
      }
      const parseStmtOpts = pinned(ParseStatementOptions.default());
      try {
        const ref = new Ref<Binding>(arg);
        try {
          declareBinding(this, AstSymbolKind.Hoisted, ref, parseStmtOpts);
        } finally {
          arg = ref.value;
        }
      } catch (e) {
        if (!(e instanceof ThrownJsParserErrorError)) throw e;
        unreachable();
      }
      let defaultValue: Expr | null = null;
      if ((func.flags & (1 << FlagsFunction.HasRestArg)) === 0 && (this.lexer.token as T) === T.TEquals) {
        // p.markSyntaxFeature
        viaJsParserLexerError(() => this.lexer.next());
        defaultValue = this.parseExpr(Level.Comma);
      }
      // We need to track this because it affects code generation
      args.push(new Arg(tsDecorators, /* binding */ arg, defaultValue, isTypescriptCtorField, tsMetadata));
      if ((this.lexer.token as T) !== T.TComma) break;
      if ((func.flags & (1 << FlagsFunction.HasRestArg)) !== 0) {
        // JavaScript does not allow a comma after a rest argument
        if (opts.isTypescriptDeclare) {
          // TypeScript does allow a comma after a rest argument in a "declare" context
          viaJsParserLexerError(() => this.lexer.next());
        } else {
          viaJsParserLexerError(() => this.lexer.expect(T.TCloseParen));
        }
        break;
      }
      viaJsParserLexerError(() => this.lexer.next());
      restArg = false;
    }
    if (args.length !== 0) func.args = babyVecIntoBumpSliceMut(args);
    // Reserve the special name "arguments" in this scope. This ensures that it
    // shadows any variable called "arguments" in any parent scopes. But only do
    // this if it wasn't already declared above because arguments are allowed to
    // be called "arguments", in which case the real "arguments" is inaccessible.
    if (!membersContainsKey(currentScope(this).members, ARGUMENTS_STR)) {
      func.argumentsRef = unfailing(
        () => declareSymbol(this, AstSymbolKind.Arguments, func.openParensLoc, ARGUMENTS_STR),
        ThrownJsParserErrorError,
      );
      this.symbols.room[refInnerIndex(func.argumentsRef)].setMustNotBeRenamed(true);
    }
    viaJsParserLexerError(() => this.lexer.expect(T.TCloseParen));
    this.fnOrArrowDataParse.become(oldFnOrArrowData);
    this.fnOrArrowDataParse.hasArgumentDecorators = argHasDecorators;
    // "function foo(): any {}"
    if (this.typescript) {
      if (this.lexer.token === T.TColon) {
        viaJsParserLexerError(() => this.lexer.next());
        if (this.options.features.emitDecoratorMetadata && opts.allowTsDecorators && (opts.hasArgumentDecorators || opts.hasDecorators)) {
          func.returnTsMetadata = this.skipTypescriptReturnTypeWithMetadata();
        } else {
          this.skipTypescriptReturnType();
        }
      } else if (
        this.options.features.emitDecoratorMetadata &&
        opts.allowTsDecorators &&
        (opts.hasArgumentDecorators || opts.hasDecorators)
      ) {
        if ((func.flags & (1 << FlagsFunction.IsAsync)) !== 0) func.returnTsMetadata = { kind: MetadataKind.MPromise } as Metadata;
        else func.returnTsMetadata = { kind: MetadataKind.MUndefined } as Metadata;
      }
    }
    // "function foo(): any;"
    if (opts.allowMissingBodyForTypeScript && this.lexer.token !== T.TOpenBrace) {
      viaJsParserLexerError(() => this.lexer.expectOrInsertSemicolon());
      func.flags = (func.flags | (1 << FlagsFunction.IsForwardDeclaration)) & 255;
      return func.copy();
    }
    func.body = this.parseFnBody(opts);
    if (this.lexer.hasReactHooksSuppressionBefore || this.lexer.hasReactHooksBlockSuppression) {
      func.flags = (func.flags | (1 << FlagsFunction.HasReactHooksSuppression)) & 255;
      // next-line semantics: a suppression marks the enclosing top-level
      // function and is consumed; it never reaches that function's siblings.
      if (this.fnOrArrowDataParse.isTopLevel) this.lexer.hasReactHooksSuppressionBefore = false;
    }
    return func.copy();
  }

  /**
   * This is a spot where the TypeScript grammar is highly ambiguous. Here are
   * some cases that are valid:
   *
   * ```ts
   * let x = (y: any): (() => {}) => { };
   * let x = (y: any): () => {} => { };
   * let x = (y: any): (y) => {} => { };
   * let x = (y: any): (y[]) => {};
   * let x = (y: any): (a | b) => {};
   * ```
   *
   * Here are some cases that aren't valid:
   *
   * ```ts
   * let x = (y: any): (y) => {};
   * let x = (y: any): (y) => {return 0};
   * let x = (y: any): asserts y is (y) => {};
   * ```
   *
   */
  skipTypeScriptParenOrFnType<GET_METADATA extends Exact<boolean>>(result: Aim<Metadata> | null, getMetadata: GET_METADATA): void {
    if (this.trySkipTypeScriptArrowArgsWithBacktracking()) {
      this.skipTypescriptReturnType();
      if (getMetadata) {
        const to = result!;
        aim<Metadata>(to, { kind: MetadataKind.MFunction });
      }
    } else {
      viaJsParserLexerError(() => this.lexer.expect(T.TOpenParen));
      if (getMetadata) {
        const next = this.skipTypeScriptTypeWithMetadata(Level.Lowest);
        const to = result!;
        aim<Metadata>(to, next);
      } else {
        this.skipTypeScriptType(Level.Lowest);
      }
      viaJsParserLexerError(() => this.lexer.expect(T.TCloseParen));
    }
  }

  parseProperty(kind_: PropertyKind, opts: Pinned<PropertyOpts>, errors_: Pinned<DeferredErrors> | null): Pinned<AstGProperty> | null {
    if (!isSafeToRecurse(this.stackCheck)) throw new ThrownJsParserErrorError({ kind: ErrorKind.StackOverflow });
    let kind = kind_;
    let errors = errors_;
    // This while loop exists to conserve stack space by reducing (but not completely eliminating) recursion.
    for (;;) {
      // Every match arm below assigns `key` (or `continue 'restart` /
      // `return`) before any read.
      const keyRange = this.lexer.range();
      let isComputed: boolean = false;
      let key: Expr;
      switch (this.lexer.token) {
        case T.TNumericLiteral:
          key = newExpr(this, newNumber(this.lexer.number), this.lexer.loc(), numberIntoDataStore);
          // p.checkForLegacyOctalLiteral()
          viaJsParserLexerError(() => this.lexer.next());
          break;
        case T.TStringLiteral:
          key = this.parseStringLiteral();
          break;
        case T.TBigIntegerLiteral:
          key = newExpr(this, pinned(new BigInt(this.lexer.identifier)), this.lexer.loc(), ownIntoDataStore);
          // markSyntaxFeature
          viaJsParserLexerError(() => this.lexer.next());
          break;
        case T.TPrivateIdentifier: {
          if (!opts.isClass || (opts.tsDecorators.length > 0 && !this.options.features.standardDecorators)) {
            viaJsParserLexerError(() => this.lexer.expected(T.TIdentifier));
          }
          const ident = this.lexer.identifier;
          const ref_ = storeNameInRef(this, ident);
          key = newExpr(this, ref_, this.lexer.loc(), privateIdentifierIntoDataStore);
          viaJsParserLexerError(() => this.lexer.next());
          break;
        }
        case T.TOpenBracket: {
          isComputed = true;
          // p.markSyntaxFeature(compat.objectExtensions, p.lexer.range())
          viaJsParserLexerError(() => this.lexer.next());
          const wasIdentifier = (this.lexer.token as T) === T.TIdentifier;
          const expr = this.parseExpr(Level.Comma);
          if (this.typescript) {
            // Handle index signatures
            if ((this.lexer.token as T) === T.TColon && wasIdentifier && opts.isClass) {
              if (expr.data.kind === AstExprDataKind.EIdentifier) {
                viaJsParserLexerError(() => this.lexer.next());
                this.skipTypeScriptType(Level.Lowest);
                viaJsParserLexerError(() => this.lexer.expect(T.TCloseBracket));
                viaJsParserLexerError(() => this.lexer.expect(T.TColon));
                this.skipTypeScriptType(Level.Lowest);
                viaJsParserLexerError(() => this.lexer.expectOrInsertSemicolon());
                // Skip this property entirely
                return null;
              }
            }
          }
          viaJsParserLexerError(() => this.lexer.expect(T.TCloseBracket));
          key = expr;
          break;
        }
        case T.TAsterisk:
          if (kind !== PropertyKind.Normal || opts.isGenerator) {
            viaJsParserLexerError(() => this.lexer.unexpected());
            throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
          }
          viaJsParserLexerError(() => this.lexer.next());
          opts.isGenerator = true;
          kind = PropertyKind.Normal;
          continue;
        default: {
          const name = this.lexer.identifier;
          const raw = this.lexer.raw();
          const nameRange = this.lexer.range();
          if (!this.lexer.isIdentifierOrKeyword()) viaJsParserLexerError(() => this.lexer.expect(T.TIdentifier));
          viaJsParserLexerError(() => this.lexer.next());
          // Support contextual keywords
          if (kind === PropertyKind.Normal && !opts.isGenerator) {
            // Does the following token look like a key?
            const holds =
              this.lexer.isIdentifierOrKeyword() ||
              holdsFor(
                this.lexer.token as T,
                token =>
                  token === T.TOpenBracket || token === T.TNumericLiteral || token === T.TStringLiteral || token === T.TPrivateIdentifier,
              );
            const couldBeModifierKeyword =
              holds || ((this.lexer.token as T) === T.TAsterisk && (opts.isAsync || (!isText(raw, "get") && !isText(raw, "set"))));
            // If so, check for a modifier keyword
            if (couldBeModifierKeyword) {
              // TODO: micro-optimization, use a smaller list for non-typescript files.
              const keyword = propertyModifierKeywordFind(name);
              if (keyword !== null) {
                switch (keyword) {
                  case PropertyModifierKeyword.PGet:
                    if (!opts.isAsync && propertyModifierKeywordFind(raw) === PropertyModifierKeyword.PGet) {
                      kind = PropertyKind.Get;
                      errors = null;
                      continue;
                    }
                    break;
                  case PropertyModifierKeyword.PSet:
                    if (!opts.isAsync && propertyModifierKeywordFind(raw) === PropertyModifierKeyword.PSet) {
                      // p.markSyntaxFeature(ObjectAccessors, name_range)
                      kind = PropertyKind.Set;
                      errors = null;
                      continue;
                    }
                    break;
                  case PropertyModifierKeyword.PAsync:
                    if (
                      !opts.isAsync &&
                      propertyModifierKeywordFind(raw) === PropertyModifierKeyword.PAsync &&
                      !this.lexer.hasNewlineBefore
                    ) {
                      opts.isAsync = true;
                      // p.markSyntaxFeature(ObjectAccessors, name_range)
                      errors = null;
                      continue;
                    }
                    break;
                  case PropertyModifierKeyword.PStatic:
                    if (
                      !opts.isStatic &&
                      !opts.isAsync &&
                      opts.isClass &&
                      propertyModifierKeywordFind(raw) === PropertyModifierKeyword.PStatic
                    ) {
                      opts.isStatic = true;
                      kind = PropertyKind.Normal;
                      errors = null;
                      continue;
                    }
                    break;
                  case PropertyModifierKeyword.PDeclare:
                    // skip declare keyword entirely
                    // https://github.com/oven-sh/bun/issues/1907
                    if (opts.isClass && this.typescript && !this.lexer.hasNewlineBefore && isText(raw, "declare")) {
                      const scopeIndex = this.scopesInOrder.length;
                      const prop = this.parseProperty(kind, opts, null);
                      if (prop !== null) {
                        const prop2 = pinned(prop.copy());
                        if (prop2.kind === PropertyKind.Normal && prop2.value === null && opts.tsDecorators.length > 0) {
                          prop2.kind = PropertyKind.Declare;
                          return prop2.copy();
                        }
                      }
                      discardScopesUpTo(this, scopeIndex);
                      return null;
                    }
                    break;
                  case PropertyModifierKeyword.PAbstract:
                    if (opts.isClass && this.typescript && !this.lexer.hasNewlineBefore && !opts.isTsAbstract && isText(raw, "abstract")) {
                      opts.isTsAbstract = true;
                      const scopeIndex = this.scopesInOrder.length;
                      const prop = this.parseProperty(kind, opts, null);
                      if (prop !== null) {
                        if (prop.kind === PropertyKind.Normal && prop.value === null && opts.tsDecorators.length > 0) {
                          const prop_ = pinned(prop.copy());
                          prop_.kind = PropertyKind.Abstract;
                          return prop_.copy();
                        }
                      }
                      discardScopesUpTo(this, scopeIndex);
                      return null;
                    }
                    break;
                  case PropertyModifierKeyword.PAccessor:
                    // "accessor" keyword for auto-accessor fields (TC39 standard decorators)
                    if (
                      opts.isClass &&
                      !this.lexer.hasNewlineBefore &&
                      this.options.features.standardDecorators &&
                      propertyModifierKeywordFind(raw) === PropertyModifierKeyword.PAccessor
                    ) {
                      kind = PropertyKind.AutoAccessor;
                      errors = null;
                      continue;
                    }
                    break;
                  default:
                    // Skip over TypeScript keywords
                    if (opts.isClass && this.typescript && propertyModifierKeywordFind(raw) === keyword) {
                      errors = null;
                      continue;
                    }
                    break;
                }
              }
            } else if (opts.isClass && (this.lexer.token as T) === T.TOpenBrace && isText(name, "static")) {
              if (opts.tsDecorators.length > 0) {
                const decorator = opts.tsDecorators[0];
                pLog(this).addError(this.source, decorator.loc, letters("Decorators are not valid here"));
                throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
              }
              const loc = this.lexer.loc();
              viaJsParserLexerError(() => this.lexer.next());
              const oldFnOrArrowDataParse = pinned(this.fnOrArrowDataParse.clone());
              this.fnOrArrowDataParse.become(
                new FnOrArrowDataParse(
                  /* needsAsyncLoc */ LOC_EMPTY,
                  /* allowAwait */ AwaitOrYield.ForbidAll,
                  /* allowYield */ AwaitOrYield.AllowIdent,
                  /* allowSuperCall */ false,
                  /* allowSuperProperty */ true,
                  /* isTopLevel */ false,
                  /* isConstructor */ false,
                  /* isTypescriptDeclare */ false,
                  /* hasArgumentDecorators */ false,
                  /* hasDecorators */ false,
                  /* isReturnDisallowed */ true,
                  /* isThisDisallowed */ false,
                  DeferredArrowArgErrors.default(),
                  /* trackArrowArgErrors */ false,
                  /* allowMissingBodyForTypeScript */ false,
                  /* allowTsDecorators */ false,
                ),
              );
              pushScopeForParsePass(this, AstScopeKind.ClassStaticInit, loc);
              const parseOpts = pinned(ParseStatementOptions.default());
              const stmts = pinned(this.parseStmtsUpTo(T.TCloseBrace, parseOpts));
              popScope(this);
              this.fnOrArrowDataParse.become(oldFnOrArrowDataParse);
              viaJsParserLexerError(() => this.lexer.expect(T.TCloseBrace));
              // Vec::from_slice copies the bump-backed StmtList into a heap-backed list.
              // TODO(perf): route ClassStaticBlock.stmts through arena slice directly.
              const stmtList = pinned(vecFromSlice(stmts.all()));
              const block = alloc<Pinned<ClassStaticBlock>>(new ClassStaticBlock(stmtList.moved(), loc));
              const classStaticBlock = storeRefFromBump<Pinned<ClassStaticBlock>>(block);
              return new AstGProperty(
                /* initializer */ null,
                PropertyKind.ClassStaticBlock,
                /* flags */ PROPERTY_NONE,
                classStaticBlock,
                /* tsDecorators */ [],
                /* key */ null,
                /* value */ null,
                { kind: MetadataKind.MNone },
              );
            }
          }
          // Handle invalid identifiers in property names
          // https://github.com/oven-sh/bun/issues/12039
          if ((this.lexer.token as T) === T.TSyntaxError) {
            pLog(this).addRangeErrorFmt(this.source, nameRange, `Unexpected ${displayed(quote(name))}`);
            throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
          }
          key = newExpr(this, pinned(EString.init(name)), nameRange.loc, ownIntoDataStore);
          // Parse a shorthand property
          const isShorthandProperty =
            !opts.isClass &&
            kind === PropertyKind.Normal &&
            (this.lexer.token as T) !== T.TColon &&
            (this.lexer.token as T) !== T.TOpenParen &&
            (this.lexer.token as T) !== T.TLessThan &&
            !opts.isGenerator &&
            !opts.isAsync &&
            astLexerTablesKeyword(name) === null;
          if (isShorthandProperty) {
            if (
              (this.fnOrArrowDataParse.allowAwait !== AwaitOrYield.AllowIdent && isText(name, "await")) ||
              (this.fnOrArrowDataParse.allowYield !== AwaitOrYield.AllowIdent && isText(name, "yield"))
            ) {
              if (isText(name, "await")) pLog(this).addRangeError(this.source, nameRange, letters('Cannot use "await" here'));
              else pLog(this).addRangeError(this.source, nameRange, letters('Cannot use "yield" here'));
            }
            const ref_ = storeNameInRef(this, name);
            const value = newExpr(this, identifierInit(ref_), key.loc, identifierIntoDataStore);
            // Destructuring patterns have an optional default value
            let initializer: Expr | null = null;
            if (errors !== null) {
              if ((this.lexer.token as T) === T.TEquals) {
                errors.invalidExprDefaultValue = this.lexer.range();
                viaJsParserLexerError(() => this.lexer.next());
                initializer = this.parseExpr(Level.Comma);
              }
            }
            return new AstGProperty(
              initializer,
              kind,
              (1 << AstProperty.WasShorthand) & 255,
              /* classStaticBlock */ null,
              /* tsDecorators */ [],
              key,
              value,
              { kind: MetadataKind.MNone },
            );
          }
        }
      }
      let hasTypeParameters: boolean = false;
      let hasDefiniteAssignmentAssertionOperator: boolean = false;
      if (this.typescript) {
        if (opts.isClass) {
          if ((this.lexer.token as T) === T.TQuestion) {
            // "class X { foo?: number }"
            // "class X { foo!: number }"
            // "class X { foo!: number }"
            viaJsParserLexerError(() => this.lexer.next());
          } else if (
            (this.lexer.token as T) === T.TExclamation &&
            !this.lexer.hasNewlineBefore &&
            (kind === PropertyKind.Normal || kind === PropertyKind.AutoAccessor) &&
            !opts.isAsync &&
            !opts.isGenerator
          ) {
            viaJsParserLexerError(() => this.lexer.next());
            hasDefiniteAssignmentAssertionOperator = true;
          }
        }
        // "class X { foo?<T>(): T }"
        // "const x = { foo<T>(): T {} }"
        if (!hasDefiniteAssignmentAssertionOperator)
          hasTypeParameters =
            this.skipTypeScriptTypeParameters(TYPE_PARAMETER_FLAG_ALLOW_CONST_MODIFIER) !== SkipTypeParameterResult.DidNotSkipAnything;
      }
      // Parse a class field with an optional initial value
      if (
        opts.isClass &&
        (kind === PropertyKind.Normal || kind === PropertyKind.AutoAccessor) &&
        !opts.isAsync &&
        !opts.isGenerator &&
        (this.lexer.token as T) !== T.TOpenParen &&
        !hasTypeParameters &&
        ((this.lexer.token as T) !== T.TOpenParen || hasDefiniteAssignmentAssertionOperator)
      ) {
        let initializer: Expr | null = null;
        let tsMetadata = metadataDefault();
        // Forbid the names "constructor" and "prototype" in some cases
        if (!isComputed) {
          const data = key.data;
          if (data.kind === AstExprDataKind.EString) {
            const str_ = data.value;
            if (
              storeRefAsPtr<Pinned<EString>>(str_)!.eqlComptime(letters("constructor")) ||
              (opts.isStatic && storeRefAsPtr<Pinned<EString>>(str_)!.eqlComptime(letters("prototype")))
            )
              pLog(this).addRangeError(this.source, keyRange, letters("Invalid field name"));
          }
        }
        if (this.typescript) {
          // Skip over types
          if ((this.lexer.token as T) === T.TColon) {
            viaJsParserLexerError(() => this.lexer.next());
            if (this.options.features.emitDecoratorMetadata && opts.isClass && opts.tsDecorators.length > 0) {
              tsMetadata = this.skipTypeScriptTypeWithMetadata(Level.Lowest);
            } else {
              this.skipTypeScriptType(Level.Lowest);
            }
          }
        }
        if ((this.lexer.token as T) === T.TEquals) {
          if (this.typescript) {
            if (!opts.declareRange.isEmpty())
              pLog(this).addRangeError(this.source, this.lexer.range(), letters('Class fields that use "declare" cannot be initialized'));
          }
          viaJsParserLexerError(() => this.lexer.next());
          // "this" and "super" property access is allowed in field initializers
          const { isThisDisallowed: oldIsThisDisallowed, allowSuperProperty: oldAllowSuperProperty } = this.fnOrArrowDataParse;
          this.fnOrArrowDataParse.isThisDisallowed = false;
          this.fnOrArrowDataParse.allowSuperProperty = true;
          initializer = this.parseExpr(Level.Comma);
          this.fnOrArrowDataParse.isThisDisallowed = oldIsThisDisallowed;
          this.fnOrArrowDataParse.allowSuperProperty = oldAllowSuperProperty;
        }
        // Special-case private identifiers
        if (key.data.kind === AstExprDataKind.EPrivateIdentifier) {
          const name = loadNameFromRef(this, getValueOfData_8(key.data));
          if (isText(name, "#constructor")) pLog(this).addRangeError(this.source, keyRange, letters('Invalid field name "#constructor"'));
          const declare = opts.isStatic ? AstSymbolKind.PrivateStaticField : AstSymbolKind.PrivateField;
          let result: AstRef;
          try {
            result = declareSymbol(this, declare, key.loc, name);
          } catch (e) {
            if (!(e instanceof ThrownJsParserErrorError)) throw e;
            unreachable();
          }
          key = key.withData({ kind: AstExprDataKind.EPrivateIdentifier, value: result });
        }
        viaJsParserLexerError(() => this.lexer.expectOrInsertSemicolon());
        let propFlags: u8 = 0;
        if (isComputed) propFlags = (propFlags | (1 << AstProperty.IsComputed)) & 255;
        if (opts.isStatic) propFlags = (propFlags | (1 << AstProperty.IsStatic)) & 255;
        return new AstGProperty(
          initializer,
          kind,
          propFlags,
          /* classStaticBlock */ null,
          opts.tsDecorators,
          key,
          /* value */ null,
          tsMetadata,
        );
      }
      // Auto-accessor fields cannot be methods
      if (kind === PropertyKind.AutoAccessor && (this.lexer.token as T) === T.TOpenParen) {
        // TODO: fmt error message to include string value.
        pLog(this).addRangeError(this.source, keyRange, letters("auto-accessor properties cannot have a method body"));
        throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
      }
      // Parse a method expression
      if ((this.lexer.token as T) === T.TOpenParen || kind !== PropertyKind.Normal || opts.isClass || opts.isAsync || opts.isGenerator) {
        const ref = new Ref<Expr>(key);
        // Parse an object key/value pair
        try {
          return this.parseMethodExpression(kind, opts, isComputed, ref, keyRange);
        } finally {
          key = ref.value;
        }
      }
      viaJsParserLexerError(() => this.lexer.expect(T.TColon));
      let propFlags: u8 = 0;
      if (isComputed) propFlags = (propFlags | (1 << AstProperty.IsComputed)) & 255;
      const property = pinned(
        new AstGProperty(
          /* initializer */ null,
          kind,
          propFlags,
          /* classStaticBlock */ null,
          /* tsDecorators */ [],
          key,
          new Expr(locDefault(), { kind: AstExprDataKind.EMissing, value: new AstEMissing() }),
          { kind: MetadataKind.MNone },
        ),
      );
      // `errors` is Option<&mut _>; reborrow via as_deref_mut so the caller's binding stays usable
      const deferredErrors = errors;
      const expr = property.value;
      if (expr === null) unreachable();
      const ref = new Ref<Expr>(expr);
      try {
        this.parseExprOrBindings(Level.Comma, deferredErrors, ref);
      } finally {
        property.value = ref.value;
      }
      return property.copy();
    }
  }

  skipTypeScriptTypeWithOpts<GET_METADATA extends Exact<boolean>>(
    level: Level,
    opts: u8,
    result: Aim<Metadata> | null,
    getMetadata: GET_METADATA,
  ): void {
    // Deeply nested types ("[[[[...", "A<A<A<...", ...) recurse through this
    // function, so bound it the same way `parseExprCommon` bounds expression
    // recursion instead of overflowing the stack.
    if (!isSafeToRecurse(this.stackCheck)) throw new ThrownJsParserErrorError({ kind: ErrorKind.StackOverflow });
    outer: for (;;) {
      switch (this.lexer.token) {
        case T.TNumericLiteral:
          viaJsParserLexerError(() => this.lexer.next());
          if (getMetadata) {
            const next: Metadata = { kind: MetadataKind.MNumber };
            if (result === null) unreachable();
            aim<Metadata>(result, next);
          }
          break;
        case T.TBigIntegerLiteral:
          viaJsParserLexerError(() => this.lexer.next());
          if (getMetadata) {
            const next: Metadata = { kind: MetadataKind.MBigint };
            if (result === null) unreachable();
            aim<Metadata>(result, next);
          }
          break;
        case T.TStringLiteral:
        case T.TNoSubstitutionTemplateLiteral:
          viaJsParserLexerError(() => this.lexer.next());
          if (getMetadata) {
            const next: Metadata = { kind: MetadataKind.MString };
            if (result === null) unreachable();
            aim<Metadata>(result, next);
          }
          break;
        case T.TTrue:
        case T.TFalse:
          viaJsParserLexerError(() => this.lexer.next());
          if (getMetadata) {
            const next: Metadata = { kind: MetadataKind.MBoolean };
            if (result === null) unreachable();
            aim<Metadata>(result, next);
          }
          break;
        case T.TNull:
          viaJsParserLexerError(() => this.lexer.next());
          if (getMetadata) {
            const next: Metadata = { kind: MetadataKind.MNull };
            if (result === null) unreachable();
            aim<Metadata>(result, next);
          }
          break;
        case T.TVoid:
          viaJsParserLexerError(() => this.lexer.next());
          if (getMetadata) {
            const next: Metadata = { kind: MetadataKind.MVoid };
            if (result === null) unreachable();
            aim<Metadata>(result, next);
          }
          break;
        case T.TConst: {
          const r = this.lexer.range();
          viaJsParserLexerError(() => this.lexer.next());
          // ["const: number]"
          if ((opts & (1 << SkipTypeOptions.AllowTupleLabels)) !== 0 && (this.lexer.token as T) === T.TColon)
            pLog(this).addRangeError(this.source, r, letters('Unexpected "const"'));
          break;
        }
        case T.TThis:
          viaJsParserLexerError(() => this.lexer.next());
          // "function check(): this is boolean"
          if (this.lexer.isContextualKeyword(letters("is")) && !this.lexer.hasNewlineBefore) {
            viaJsParserLexerError(() => this.lexer.next());
            this.skipTypeScriptType(Level.Lowest);
            return;
          }
          if (getMetadata) {
            const next: Metadata = { kind: MetadataKind.MObject };
            if (result === null) unreachable();
            aim<Metadata>(result, next);
          }
          break;
        case T.TMinus:
          // "-123"
          // "-123n"
          viaJsParserLexerError(() => this.lexer.next());
          if ((this.lexer.token as T) === T.TBigIntegerLiteral) {
            viaJsParserLexerError(() => this.lexer.next());
            if (getMetadata) {
              const next: Metadata = { kind: MetadataKind.MBigint };
              if (result === null) unreachable();
              aim<Metadata>(result, next);
            }
          } else {
            viaJsParserLexerError(() => this.lexer.expect(T.TNumericLiteral));
            if (getMetadata) {
              const next: Metadata = { kind: MetadataKind.MNumber };
              if (result === null) unreachable();
              aim<Metadata>(result, next);
            }
          }
          break;
        case T.TAmpersand:
        case T.TBar:
          // Support things like "type Foo = | A | B" and "type Foo = & A & B"
          viaJsParserLexerError(() => this.lexer.next());
          // "typeof import('fs')"
          continue;
        case T.TImport:
          // "import('fs')"
          viaJsParserLexerError(() => this.lexer.next());
          // "[import: number]"
          // "[import?: number]"
          if (
            (opts & (1 << SkipTypeOptions.AllowTupleLabels)) !== 0 &&
            ((this.lexer.token as T) === T.TColon || (this.lexer.token as T) === T.TQuestion)
          )
            return;
          viaJsParserLexerError(() => this.lexer.expect(T.TOpenParen));
          viaJsParserLexerError(() => this.lexer.expect(T.TStringLiteral));
          // "import('./foo.json', { assert: { type: 'json' } })"
          // "import('./foo.json', { with: { type: 'json' } })"
          if ((this.lexer.token as T) === T.TComma) {
            viaJsParserLexerError(() => this.lexer.next());
            this.skipTypeScriptObjectType();
            // "import('./foo.json', { assert: { type: 'json' } }, )"
            // "import('./foo.json', { with: { type: 'json' } }, )"
            if ((this.lexer.token as T) === T.TComma) {
              // "new () => Foo"
              // "new <T>() => Foo<T>"
              viaJsParserLexerError(() => this.lexer.next());
            }
          }
          viaJsParserLexerError(() => this.lexer.expect(T.TCloseParen));
          break;
        case T.TNew:
          viaJsParserLexerError(() => this.lexer.next());
          // "[new: number]"
          // "[new?: number]"
          if (
            (opts & (1 << SkipTypeOptions.AllowTupleLabels)) !== 0 &&
            ((this.lexer.token as T) === T.TColon || (this.lexer.token as T) === T.TQuestion)
          )
            return;
          this.skipTypeScriptTypeParameters(TYPE_PARAMETER_FLAG_ALLOW_CONST_MODIFIER);
          this.skipTypeScriptParenOrFnType(result, getMetadata);
          break;
        case T.TLessThan:
          // "<T>() => Foo<T>"
          this.skipTypeScriptTypeParameters(TYPE_PARAMETER_FLAG_ALLOW_CONST_MODIFIER);
          // "(number | string)"
          this.skipTypeScriptParenOrFnType(result, getMetadata);
          break;
        case T.TOpenParen:
          this.skipTypeScriptParenOrFnType(result, getMetadata);
          break;
        case T.TIdentifier: {
          const kind = kindForIdentifier(this.lexer.identifier) ?? TypescriptKind.Normal;
          let checkTypeParameters: boolean = true;
          switch (kind) {
            case TypescriptKind.PrefixKeyof:
              viaJsParserLexerError(() => this.lexer.next());
              // Valid:
              //   "[keyof: string]"
              //   "[keyof?: string]"
              //   "{[keyof: string]: number}"
              //   "{[keyof in string]: number}"
              //
              // Invalid:
              //   "A extends B ? keyof : string"
              //
              if (
                ((this.lexer.token as T) !== T.TColon && (this.lexer.token as T) !== T.TQuestion && (this.lexer.token as T) !== T.TIn) ||
                ((opts & (1 << SkipTypeOptions.IsIndexSignature)) === 0 && (opts & (1 << SkipTypeOptions.AllowTupleLabels)) === 0)
              )
                this.skipTypeScriptType(Level.Prefix);
              if (getMetadata) {
                const next: Metadata = { kind: MetadataKind.MObject };
                if (result === null) unreachable();
                aim<Metadata>(result, next);
              }
              break outer;
            case TypescriptKind.PrefixReadonly:
              viaJsParserLexerError(() => this.lexer.next());
              if (
                ((this.lexer.token as T) !== T.TColon && (this.lexer.token as T) !== T.TQuestion && (this.lexer.token as T) !== T.TIn) ||
                ((opts & (1 << SkipTypeOptions.IsIndexSignature)) === 0 && (opts & (1 << SkipTypeOptions.AllowTupleLabels)) === 0)
              )
                this.skipTypeScriptType(Level.Prefix);
              // assume array or tuple literal
              if (getMetadata) {
                const next: Metadata = { kind: MetadataKind.MArray };
                if (result === null) unreachable();
                aim<Metadata>(result, next);
              }
              break outer;
            case TypescriptKind.Infer:
              viaJsParserLexerError(() => this.lexer.next());
              // "type Foo = Bar extends [infer T] ? T : null"
              // "type Foo = Bar extends [infer T extends string] ? T : null"
              // "type Foo = Bar extends [infer T extends string ? infer T : never] ? T : null"
              // "type Foo = { [infer in Bar]: number }"
              // "type Foo = [infer?: number]"
              if (
                ((this.lexer.token as T) !== T.TColon && (this.lexer.token as T) !== T.TQuestion && (this.lexer.token as T) !== T.TIn) ||
                ((opts & (1 << SkipTypeOptions.IsIndexSignature)) === 0 && (opts & (1 << SkipTypeOptions.AllowTupleLabels)) === 0)
              ) {
                viaJsParserLexerError(() => this.lexer.expect(T.TIdentifier));
                if ((this.lexer.token as T) === T.TExtends) this.trySkipTypeScriptConstraintOfInferTypeWithBacktracking(opts);
              }
              break outer;
            case TypescriptKind.Unique:
              viaJsParserLexerError(() => this.lexer.next());
              // "let foo: unique symbol"
              if (this.lexer.isContextualKeyword(letters("symbol"))) {
                viaJsParserLexerError(() => this.lexer.next());
                break outer;
              }
              break;
            case TypescriptKind.Abstract:
              viaJsParserLexerError(() => this.lexer.next());
              // "let foo: abstract new () => {}" added in TypeScript 4.2
              if ((this.lexer.token as T) === T.TNew) continue;
              break;
            case TypescriptKind.Asserts:
              viaJsParserLexerError(() => this.lexer.next());
              // "function assert(x: boolean): asserts x"
              // "function assert(x: boolean): asserts x is boolean"
              if (
                (opts & (1 << SkipTypeOptions.IsReturnType)) !== 0 &&
                !this.lexer.hasNewlineBefore &&
                ((this.lexer.token as T) === T.TIdentifier || (this.lexer.token as T) === T.TThis)
              ) {
                viaJsParserLexerError(() => this.lexer.next());
              }
              break;
            case TypescriptKind.PrimitiveAny:
              viaJsParserLexerError(() => this.lexer.next());
              checkTypeParameters = false;
              if (getMetadata) {
                const next: Metadata = { kind: MetadataKind.MAny };
                if (result === null) unreachable();
                aim<Metadata>(result, next);
              }
              break;
            case TypescriptKind.PrimitiveNever:
              viaJsParserLexerError(() => this.lexer.next());
              checkTypeParameters = false;
              if (getMetadata) {
                const next: Metadata = { kind: MetadataKind.MNever };
                if (result === null) unreachable();
                aim<Metadata>(result, next);
              }
              break;
            case TypescriptKind.PrimitiveUnknown:
              viaJsParserLexerError(() => this.lexer.next());
              checkTypeParameters = false;
              if (getMetadata) {
                const next: Metadata = { kind: MetadataKind.MUnknown };
                if (result === null) unreachable();
                aim<Metadata>(result, next);
              }
              break;
            case TypescriptKind.PrimitiveUndefined:
              viaJsParserLexerError(() => this.lexer.next());
              checkTypeParameters = false;
              if (getMetadata) {
                const next: Metadata = { kind: MetadataKind.MUndefined };
                if (result === null) unreachable();
                aim<Metadata>(result, next);
              }
              break;
            case TypescriptKind.PrimitiveObject:
              viaJsParserLexerError(() => this.lexer.next());
              checkTypeParameters = false;
              if (getMetadata) {
                const next: Metadata = { kind: MetadataKind.MObject };
                if (result === null) unreachable();
                aim<Metadata>(result, next);
              }
              break;
            case TypescriptKind.PrimitiveNumber:
              viaJsParserLexerError(() => this.lexer.next());
              checkTypeParameters = false;
              if (getMetadata) {
                const next: Metadata = { kind: MetadataKind.MNumber };
                if (result === null) unreachable();
                aim<Metadata>(result, next);
              }
              break;
            case TypescriptKind.PrimitiveString:
              viaJsParserLexerError(() => this.lexer.next());
              checkTypeParameters = false;
              if (getMetadata) {
                const next: Metadata = { kind: MetadataKind.MString };
                if (result === null) unreachable();
                aim<Metadata>(result, next);
              }
              break;
            case TypescriptKind.PrimitiveBoolean:
              viaJsParserLexerError(() => this.lexer.next());
              checkTypeParameters = false;
              if (getMetadata) {
                const next: Metadata = { kind: MetadataKind.MBoolean };
                if (result === null) unreachable();
                aim<Metadata>(result, next);
              }
              break;
            case TypescriptKind.PrimitiveBigint:
              viaJsParserLexerError(() => this.lexer.next());
              checkTypeParameters = false;
              if (getMetadata) {
                const next: Metadata = { kind: MetadataKind.MBigint };
                if (result === null) unreachable();
                aim<Metadata>(result, next);
              }
              break;
            case TypescriptKind.PrimitiveSymbol:
              viaJsParserLexerError(() => this.lexer.next());
              checkTypeParameters = false;
              if (getMetadata) {
                const next: Metadata = { kind: MetadataKind.MSymbol };
                if (result === null) unreachable();
                aim<Metadata>(result, next);
              }
              break;
            default:
              if (getMetadata) {
                const ident = this.lexer.identifier;
                const findResult = findSymbol(this, LOC_EMPTY, ident);
                const next: Metadata = { kind: MetadataKind.MIdentifier, value: findResult.ref };
                if (result === null) unreachable();
                aim<Metadata>(result, next);
              }
              viaJsParserLexerError(() => this.lexer.next());
              break;
          }
          // "function assert(x: any): x is boolean"
          if (this.lexer.isContextualKeyword(letters("is")) && !this.lexer.hasNewlineBefore) {
            viaJsParserLexerError(() => this.lexer.next());
            this.skipTypeScriptType(Level.Lowest);
            return;
          }
          // "let foo: any \n <number>foo" must not become a single type
          if (checkTypeParameters && !this.lexer.hasNewlineBefore) this.skipTypeScriptTypeArguments(false, false);
          break;
        }
        case T.TTypeof:
          viaJsParserLexerError(() => this.lexer.next());
          // "[typeof: number]"
          // "[typeof?: number]"
          if (
            (opts & (1 << SkipTypeOptions.AllowTupleLabels)) !== 0 &&
            ((this.lexer.token as T) === T.TColon || (this.lexer.token as T) === T.TQuestion)
          )
            return;
          if (getMetadata) {
            const next: Metadata = { kind: MetadataKind.MObject };
            if (result === null) unreachable();
            aim<Metadata>(result, next);
          }
          if ((this.lexer.token as T) === T.TImport) continue;
          // "typeof x"
          if (!this.lexer.isIdentifierOrKeyword()) viaJsParserLexerError(() => this.lexer.expected(T.TIdentifier));
          viaJsParserLexerError(() => this.lexer.next());
          // "typeof x.#y"
          // "typeof x.y"
          while ((this.lexer.token as T) === T.TDot) {
            viaJsParserLexerError(() => this.lexer.next());
            if (!this.lexer.isIdentifierOrKeyword() && (this.lexer.token as T) !== T.TPrivateIdentifier) {
              viaJsParserLexerError(() => this.lexer.expected(T.TIdentifier));
            }
            viaJsParserLexerError(() => this.lexer.next());
          }
          if (!this.lexer.hasNewlineBefore) this.skipTypeScriptTypeArguments(false, false);
          break;
        case T.TOpenBracket:
          // "[number, string]"
          // "[first: number, second: string]"
          viaJsParserLexerError(() => this.lexer.next());
          if (getMetadata) {
            const next: Metadata = { kind: MetadataKind.MArray };
            if (result === null) unreachable();
            aim<Metadata>(result, next);
          }
          while ((this.lexer.token as T) !== T.TCloseBracket) {
            if ((this.lexer.token as T) === T.TDotDotDot) viaJsParserLexerError(() => this.lexer.next());
            this.skipTypeScriptTypeWithOpts(Level.Lowest, (1 << SkipTypeOptions.AllowTupleLabels) & 255, null, false);
            if ((this.lexer.token as T) === T.TQuestion) viaJsParserLexerError(() => this.lexer.next());
            if ((this.lexer.token as T) === T.TColon) {
              viaJsParserLexerError(() => this.lexer.next());
              this.skipTypeScriptType(Level.Lowest);
            }
            if ((this.lexer.token as T) !== T.TComma) break;
            viaJsParserLexerError(() => this.lexer.next());
          }
          viaJsParserLexerError(() => this.lexer.expect(T.TCloseBracket));
          break;
        case T.TOpenBrace:
          this.skipTypeScriptObjectType();
          if (getMetadata) {
            const next: Metadata = { kind: MetadataKind.MObject };
            if (result === null) unreachable();
            aim<Metadata>(result, next);
          }
          break;
        case T.TTemplateHead:
          // "`${'a' | 'b'}-${'c' | 'd'}`"
          for (;;) {
            viaJsParserLexerError(() => this.lexer.next());
            this.skipTypeScriptType(Level.Lowest);
            viaJsParserLexerError(() => this.lexer.getRescanCloseBraceAsTemplateToken());
            if ((this.lexer.token as T) === T.TTemplateTail) {
              viaJsParserLexerError(() => this.lexer.next());
              break;
            }
          }
          if (getMetadata) {
            const next: Metadata = { kind: MetadataKind.MString };
            if (result === null) unreachable();
            aim<Metadata>(result, next);
          }
          break;
        default:
          // "[function: number]"
          if ((opts & (1 << SkipTypeOptions.AllowTupleLabels)) !== 0 && this.lexer.isIdentifierOrKeyword()) {
            if ((this.lexer.token as T) !== T.TFunction) viaJsParserLexerError(() => this.lexer.unexpected());
            viaJsParserLexerError(() => this.lexer.next());
            if ((this.lexer.token as T) !== T.TColon && (this.lexer.token as T) !== T.TQuestion) {
              viaJsParserLexerError(() => this.lexer.expect(T.TColon));
            }
            return;
          }
          viaJsParserLexerError(() => this.lexer.unexpected());
      }
      break;
    }
    for (;;) {
      switch (this.lexer.token as T) {
        case T.TBar:
          if (levelGte(level, Level.BitwiseOr)) return;
          viaJsParserLexerError(() => this.lexer.next());
          // always `Object`
          if (getMetadata) {
            if (result === null) unreachable();
            let left: Metadata = aimed(result);
            const ref = new Ref<Metadata>(left);
            const final_ = metadataFinishUnion(ref, r => loadNameFromRef(this, r));
            left = ref.value;
            if (final_ !== null) {
              // finish skipping the rest of the type without collecting type metadata.
              // finish skipping the rest of the type without collecting type metadata.
              if (result === null) unreachable();
              aim<Metadata>(result, final_);
              this.skipTypeScriptTypeWithOpts(Level.BitwiseOr, opts, null, false);
            } else {
              this.skipTypeScriptTypeWithOpts(Level.BitwiseOr, opts, result, getMetadata);
              if (result === null) unreachable();
              const ref = new Ref<Metadata>(aimed(result));
              metadataMergeUnion(ref, left);
              aim<Metadata>(result, ref.value);
            }
          } else {
            this.skipTypeScriptTypeWithOpts(Level.BitwiseOr, opts, null, false);
          }
          break;
        case T.TAmpersand:
          if (levelGte(level, Level.BitwiseAnd)) return;
          viaJsParserLexerError(() => this.lexer.next());
          if (getMetadata) {
            if (result === null) unreachable();
            let left: Metadata = aimed(result);
            const ref = new Ref<Metadata>(left);
            const final_ = metadataFinishIntersection(ref, r => loadNameFromRef(this, r));
            left = ref.value;
            if (final_ !== null) {
              if (result === null) unreachable();
              aim<Metadata>(result, final_);
              this.skipTypeScriptTypeWithOpts(Level.BitwiseAnd, opts, null, false);
            } else {
              this.skipTypeScriptTypeWithOpts(Level.BitwiseAnd, opts, result, getMetadata);
              if (result === null) unreachable();
              const ref = new Ref<Metadata>(aimed(result));
              metadataMergeIntersection(ref, left);
              aim<Metadata>(result, ref.value);
            }
          } else {
            this.skipTypeScriptTypeWithOpts(Level.BitwiseAnd, opts, null, false);
          }
          break;
        case T.TExclamation:
          // A postfix "!" is allowed in JSDoc types in TypeScript, which are only
          // present in comments. While it's not valid in a non-comment position,
          // it's still parsed and turned into a soft error by the TypeScript
          // compiler. It turns out parsing this is important for correctness for
          // "as" casts because the "!" token must still be consumed.
          if (this.lexer.hasNewlineBefore) return;
          viaJsParserLexerError(() => this.lexer.next());
          break;
        case T.TDot: {
          const names = pinned(new Vec<u64>());
          if (getMetadata) {
            const metadata = result !== null ? aimed<Metadata>(result) : null;
            if (metadata !== null && metadata.kind === MetadataKind.MIdentifier) {
              const idRef = metadata.value;
              names.push(idRef);
            } else if (metadata !== null && metadata.kind === MetadataKind.MDot) {
              const dot = metadata.value;
              names.add(dot);
            }
          }
          for (;;) {
            viaJsParserLexerError(() => this.lexer.next());
            if (!this.lexer.isIdentifierOrKeyword()) viaJsParserLexerError(() => this.lexer.expect(T.TIdentifier));
            if (getMetadata && names.length !== 0) {
              const ident = this.lexer.identifier;
              names.push(findSymbol(this, LOC_EMPTY, ident).ref);
            }
            viaJsParserLexerError(() => this.lexer.next());
            // "{ <A extends B>(): c.d \n <E extends F>(): g.h }" must not become a single type
            if (!this.lexer.hasNewlineBefore) this.skipTypeScriptTypeArguments(false, false);
            if (!getMetadata || names.length === 0) break;
            // As in the arm above, so that "a.b!.c" is still one run of names.
            while ((this.lexer.token as T) === T.TExclamation && !this.lexer.hasNewlineBefore) {
              viaJsParserLexerError(() => this.lexer.next());
            }
            if ((this.lexer.token as T) !== T.TDot) {
              const next: Metadata = { kind: MetadataKind.MDot, value: storeSliceFromVec(names) };
              if (result === null) unreachable();
              aim<Metadata>(result, next);
              break;
            }
          }
          break;
        }
        case T.TOpenBracket: {
          // "{ ['x']: string \n ['y']: string }" must not become a single type
          if (this.lexer.hasNewlineBefore as boolean) return;
          viaJsParserLexerError(() => this.lexer.next());
          let skipped: boolean = false;
          if ((this.lexer.token as T) !== T.TCloseBracket) {
            skipped = true;
            this.skipTypeScriptType(Level.Lowest);
          }
          viaJsParserLexerError(() => this.lexer.expect(T.TCloseBracket));
          if (getMetadata) {
            if (result === null) unreachable();
            if (aimed<Metadata>(result).kind === MetadataKind.MNone) {
              aim<Metadata>(result, { kind: MetadataKind.MArray });
            } else if (skipped) {
              // if something was skipped, it is object type
              aim<Metadata>(result, { kind: MetadataKind.MObject });
            } else {
              aim<Metadata>(result, { kind: MetadataKind.MArray });
            }
          }
          break;
        }
        case T.TExtends: {
          // "{ x: number \n extends: boolean }" must not become a single type
          if ((this.lexer.hasNewlineBefore as boolean) || (opts & (1 << SkipTypeOptions.DisallowConditionalTypes)) !== 0) return;
          viaJsParserLexerError(() => this.lexer.next());
          // The type following "extends" is not permitted to be another conditional type
          let extendsType: Metadata | null = (getMetadata ? METADATA_DEFAULT : null) as Metadata | null;
          const metadata = extendsType;
          this.skipTypeScriptTypeWithOpts(
            Level.Lowest,
            (1 << SkipTypeOptions.DisallowConditionalTypes) & 255,
            metadata !== null
              ? new ToPlace<Metadata>(
                  () => metadata,
                  metadata2 => {
                    extendsType = metadata2;
                  },
                )
              : null,
            getMetadata,
          );
          if (getMetadata) {
            // intersection
            viaJsParserLexerError(() => this.lexer.expect(T.TQuestion));
            let left = this.skipTypeScriptTypeWithMetadata(Level.Lowest);
            viaJsParserLexerError(() => this.lexer.expect(T.TColon));
            const ref = new Ref<Metadata>(left);
            const final_ = metadataFinishIntersection(ref, r => loadNameFromRef(this, r));
            left = ref.value;
            if (final_ !== null) {
              if (result === null) unreachable();
              aim<Metadata>(result, final_);
              this.skipTypeScriptType(Level.Lowest);
            } else {
              this.skipTypeScriptTypeWithOpts(Level.BitwiseAnd, 0, result, getMetadata);
              if (result === null) unreachable();
              const ref = new Ref<Metadata>(aimed(result));
              metadataMergeIntersection(ref, left);
              aim<Metadata>(result, ref.value);
            }
          } else {
            viaJsParserLexerError(() => this.lexer.expect(T.TQuestion));
            this.skipTypeScriptType(Level.Lowest);
            viaJsParserLexerError(() => this.lexer.expect(T.TColon));
            this.skipTypeScriptType(Level.Lowest);
          }
          break;
        }
        default:
          return;
      }
    }
  }

  static pfxTTemplateHead<TYPESCRIPT_ extends boolean, SCAN_ONLY extends boolean>(p: P<TYPESCRIPT_, SCAN_ONLY>): Expr {
    const loc = p.lexer.loc();
    const head: Pinned<EString> = viaJsParserLexerError(() => toEString(p.lexer));
    const parts: Lasting<Pinned<TemplatePart>[]> = p.parseTemplateParts(false)[0];
    // Check if TemplateLiteral is unsupported. We don't care for this product.`
    // if ()
    return newExpr(p, pinned(new Template(null, parts, { kind: TemplateContentsKind.Cooked, value: head })), loc, ownIntoDataStore);
  }

  parseExportClause(): ExportClauseResult {
    const babyVec = pinned(roomy<Pinned<ClauseItem>>(1));
    viaJsParserLexerError(() => this.lexer.expect(T.TOpenBrace));
    let isSingleLine = !this.lexer.hasNewlineBefore;
    let firstNonIdentifierLoc: Loc = 0;
    let hadTypeOnlyExports: boolean = false;
    while (this.lexer.token !== T.TCloseBrace) {
      let alias = this.parseClauseAlias(letters("export"));
      let aliasLoc: Loc = this.lexer.loc();
      const name: LocRef = new LocRef(aliasLoc, storeNameInRef(this, alias));
      const originalName = alias;
      // The name can actually be a keyword if we're really an "export from"
      // statement. However, we won't know until later. Allow keywords as
      // identifiers for now and throw an error later if there's no "from".
      //
      //   // This is fine
      //   export { default } from 'path'
      //
      //   // This is a syntax error
      //   export { default }
      //
      if ((this.lexer.token as T) !== T.TIdentifier && firstNonIdentifierLoc === 0) firstNonIdentifierLoc = this.lexer.loc();
      viaJsParserLexerError(() => this.lexer.next());
      if (this.typescript) {
        if (isText(alias, "type") && (this.lexer.token as T) !== T.TComma && (this.lexer.token as T) !== T.TCloseBrace) {
          if (this.lexer.isContextualKeyword(letters("as"))) {
            viaJsParserLexerError(() => this.lexer.next());
            if (this.lexer.isContextualKeyword(letters("as"))) {
              alias = this.parseClauseAlias(letters("export"));
              aliasLoc = this.lexer.loc();
              viaJsParserLexerError(() => this.lexer.next());
              if ((this.lexer.token as T) !== T.TComma && (this.lexer.token as T) !== T.TCloseBrace) {
                // "export { type as as as }"
                // "export { type as as foo }"
                // "export { type as as 'foo' }"
                let result: Bytes;
                try {
                  result = this.parseClauseAlias(letters("export"));
                } catch (e) {
                  if (!(e instanceof ThrownJsParserErrorError)) throw e;
                  result = NOTHING;
                }
                hadTypeOnlyExports = true;
                viaJsParserLexerError(() => this.lexer.next());
              } else {
                // "export { type as as }"
                babyVec.push(new ClauseItem(alias, aliasLoc, name, originalName));
              }
            } else if ((this.lexer.token as T) !== T.TComma && (this.lexer.token as T) !== T.TCloseBrace) {
              // "export { type as xxx }"
              // "export { type as 'xxx' }"
              alias = this.parseClauseAlias(letters("export"));
              aliasLoc = this.lexer.loc();
              viaJsParserLexerError(() => this.lexer.next());
              babyVec.push(new ClauseItem(alias, aliasLoc, name, originalName));
            } else {
              hadTypeOnlyExports = true;
            }
          } else {
            // The name can actually be a keyword if we're really an "export from"
            // statement. However, we won't know until later. Allow keywords as
            // identifiers for now and throw an error later if there's no "from".
            //
            //   // This is fine
            //   export { default } from 'path'
            //
            //   // This is a syntax error
            //   export { default }
            //
            if ((this.lexer.token as T) !== T.TIdentifier && firstNonIdentifierLoc === 0) firstNonIdentifierLoc = this.lexer.loc();
            // "export { type xx }"
            // "export { type xx as yy }"
            // "export { type xx as if }"
            // "export { type default } from 'path'"
            // "export { type default as if } from 'path'"
            // "export { type xx as 'yy' }"
            // "export { type 'xx' } from 'mod'"
            let result: Bytes;
            try {
              result = this.parseClauseAlias(letters("export"));
            } catch (e) {
              if (!(e instanceof ThrownJsParserErrorError)) throw e;
              result = NOTHING;
            }
            viaJsParserLexerError(() => this.lexer.next());
            if (this.lexer.isContextualKeyword(letters("as"))) {
              viaJsParserLexerError(() => this.lexer.next());
              let bytes: Bytes;
              try {
                bytes = this.parseClauseAlias(letters("export"));
              } catch (e) {
                if (!(e instanceof ThrownJsParserErrorError)) throw e;
                bytes = NOTHING;
              }
              viaJsParserLexerError(() => this.lexer.next());
            }
            hadTypeOnlyExports = true;
          }
        } else {
          if (this.lexer.isContextualKeyword(letters("as"))) {
            viaJsParserLexerError(() => this.lexer.next());
            alias = this.parseClauseAlias(letters("export"));
            aliasLoc = this.lexer.loc();
            viaJsParserLexerError(() => this.lexer.next());
          }
          babyVec.push(new ClauseItem(alias, aliasLoc, name, originalName));
        }
      } else {
        if (this.lexer.isContextualKeyword(letters("as"))) {
          viaJsParserLexerError(() => this.lexer.next());
          alias = this.parseClauseAlias(letters("export"));
          aliasLoc = this.lexer.loc();
          viaJsParserLexerError(() => this.lexer.next());
        }
        babyVec.push(new ClauseItem(alias, aliasLoc, name, originalName));
      }
      // we're done if there's no comma
      if ((this.lexer.token as T) !== T.TComma) break;
      if (this.lexer.hasNewlineBefore) isSingleLine = false;
      viaJsParserLexerError(() => this.lexer.next());
      if (this.lexer.hasNewlineBefore) isSingleLine = false;
    }
    if (this.lexer.hasNewlineBefore) isSingleLine = false;
    viaJsParserLexerError(() => this.lexer.expect(T.TCloseBrace));
    // Throw an error here if we found a keyword earlier and this isn't an
    // "export from" statement after all
    if (firstNonIdentifierLoc !== 0 && !this.lexer.isContextualKeyword(letters("from"))) {
      const r = rangeOfIdentifier(this.source, firstNonIdentifierLoc);
      viaJsParserLexerError(() => addRangeError(this.lexer, r, `Expected identifier but found "${asUtf8(this.source.textForRange(r))}"`));
      throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
    }
    return new ExportClauseResult(babyVecIntoBumpSliceMut(babyVec), isSingleLine, hadTypeOnlyExports);
  }

  parseTemplateParts(includeRaw: boolean): [Lasting<Pinned<TemplatePart>[]>, Loc] {
    const parts = pinned(roomy<Pinned<TemplatePart>>(1));
    // Allow "in" inside template literals
    const oldAllowIn = this.allowIn;
    this.allowIn = true;
    let tailLoc: i32;
    // Reassigned every iteration of the (always-entered) loop body before
    // any read; the loop's only `break` is after the assignment.
    for (;;) {
      viaJsParserLexerError(() => this.lexer.next());
      const value = this.parseExpr(Level.Lowest);
      tailLoc = this.lexer.loc();
      viaJsParserLexerError(() => this.lexer.getRescanCloseBraceAsTemplateToken());
      const tail: TemplateContents = !includeRaw
        ? { kind: TemplateContentsKind.Cooked, value: viaJsParserLexerError(() => toEString(this.lexer)) }
        : { kind: TemplateContentsKind.Raw, value: this.lexer.rawTemplateContents() };
      parts.push(new TemplatePart(value, tailLoc, tail));
      if (this.lexer.token === T.TTemplateTail) {
        viaJsParserLexerError(() => this.lexer.next());
        break;
      }
    }
    this.allowIn = oldAllowIn;
    // `from_bump` leaks into the arena and wraps the unique `&'bump mut [T]`
    // so mutable provenance is preserved for the visit pass.
    return [parts.all(), tailLoc];
  }

  static pfxTNumericLiteral<TYPESCRIPT_ extends boolean, SCAN_ONLY extends boolean>(p: P<TYPESCRIPT_, SCAN_ONLY>): Expr {
    "use inline";
    const loc = p.lexer.loc();
    const value = newExpr(p, newNumber(p.lexer.number), loc, numberIntoDataStore);
    // p.checkForLegacyOctalLiteral()
    viaJsParserLexerError(() => p.lexer.next());
    return value;
  }

  static pfxTBigIntegerLiteral<TYPESCRIPT_ extends boolean, SCAN_ONLY extends boolean>(p: P<TYPESCRIPT_, SCAN_ONLY>): Expr {
    "use inline";
    const loc = p.lexer.loc();
    const value = p.lexer.identifier;
    // markSyntaxFeature bigInt
    viaJsParserLexerError(() => p.lexer.next());
    return newExpr(p, pinned(new BigInt(value)), loc, ownIntoDataStore);
  }

  static pfxTSlash<TYPESCRIPT_ extends boolean, SCAN_ONLY extends boolean>(p: P<TYPESCRIPT_, SCAN_ONLY>): Expr {
    const loc = p.lexer.loc();
    viaJsParserLexerError(() => p.lexer.scanRegExp());
    // always set regex_flags_start to null to make sure we don't accidentally use the wrong value later
    // Reset after both success and
    // the `next()?` error path: capture, advance, then unconditionally reset before
    // propagating any error from `next()`.
    const value = p.lexer.raw();
    const nextResult = failureOf(() => p.lexer.next(), ThrownJsParserLexerError);
    const flagsOffset = p.lexer.regexFlagsStart;
    p.lexer.regexFlagsStart = null;
    try {
      if (nextResult instanceof ThrownJsParserLexerError) throw nextResult;
    } catch (e) {
      if (!(e instanceof ThrownJsParserLexerError)) throw e;
      throw new ThrownJsParserErrorError(errorFromJsParserLexerError(e.error));
    }
    return newExpr(p, pinned(new ERegExp(value, flagsOffset)), loc, ownIntoDataStore);
  }

  parseStringLiteral(): Expr {
    const loc = this.lexer.loc();
    const str_: Pinned<EString> = viaJsParserLexerError(() => toEString(this.lexer));
    str_.preferTemplate = this.lexer.token === T.TNoSubstitutionTemplateLiteral;
    const expr = newExpr(this, str_, loc, ownIntoDataStore);
    viaJsParserLexerError(() => this.lexer.next());
    return expr;
  }

  static pfxTVoid<TYPESCRIPT_ extends boolean, SCAN_ONLY extends boolean>(p: P<TYPESCRIPT_, SCAN_ONLY>): Expr {
    const loc = p.lexer.loc();
    viaJsParserLexerError(() => p.lexer.next());
    const value = p.parseExpr(Level.Prefix);
    if (p.lexer.token === T.TAsteriskAsterisk) {
      viaJsParserLexerError(() => p.lexer.unexpected());
      throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
    }
    return newExpr(p, pinned(new Unary(Code.UnVoid, value, internalBitFlagsDefault())), loc, ownIntoDataStore);
  }

  parseCallArgs(): ExprListLoc {
    // Allow "in" inside call arguments; restored on every exit path
    const oldAllowIn = this.allowIn;
    this.allowIn = true;
    const result = caught(() => this.parseCallArgsInner(), ThrownJsParserErrorError);
    this.allowIn = oldAllowIn;
    if (result instanceof ThrownJsParserErrorError) throw result;
    return result;
  }

  parseCallArgsInner(): ExprListLoc {
    const args = pinned(new Vec<Expr>(64));
    viaJsParserLexerError(() => this.lexer.expect(T.TOpenParen));
    while (this.lexer.token !== T.TCloseParen) {
      const loc = this.lexer.loc();
      const isSpread = (this.lexer.token as T) === T.TDotDotDot;
      if (isSpread) {
        // p.mark_syntax_feature(compat.rest_argument, p.lexer.range());
        viaJsParserLexerError(() => this.lexer.next());
      }
      let arg = this.parseExpr(Level.Comma);
      if (isSpread) arg = newExpr(this, pinned(new Spread(arg)), loc, ownIntoDataStore);
      args.push(arg);
      if ((this.lexer.token as T) !== T.TComma) break;
      viaJsParserLexerError(() => this.lexer.next());
    }
    const closeParenLoc = this.lexer.loc();
    viaJsParserLexerError(() => this.lexer.expect(T.TCloseParen));
    return new ExprListLoc(pinned(vecFromArenaSlice(args.all())), closeParenLoc);
  }

  static pfxTTypeof<TYPESCRIPT_ extends boolean, SCAN_ONLY extends boolean>(p: P<TYPESCRIPT_, SCAN_ONLY>): Expr {
    const loc = p.lexer.loc();
    viaJsParserLexerError(() => p.lexer.next());
    const value = p.parseExpr(Level.Prefix);
    if (p.lexer.token === T.TAsteriskAsterisk) {
      viaJsParserLexerError(() => p.lexer.unexpected());
      throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
    }
    let flags: UnaryFlags = internalBitFlagsDefault();
    if (value.data.kind === AstExprDataKind.EIdentifier) flags |= UNARY_FLAGS_WAS_ORIGINALLY_TYPEOF_IDENTIFIER;
    return newExpr(p, pinned(new Unary(Code.UnTypeof, value, flags)), loc, ownIntoDataStore);
  }

  static pfxTDelete<TYPESCRIPT_ extends boolean, SCAN_ONLY extends boolean>(p: P<TYPESCRIPT_, SCAN_ONLY>): Expr {
    const loc = p.lexer.loc();
    viaJsParserLexerError(() => p.lexer.next());
    const value = p.parseExpr(Level.Prefix);
    if (p.lexer.token === T.TAsteriskAsterisk) {
      viaJsParserLexerError(() => p.lexer.unexpected());
      throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
    }
    const data = value.data;
    if (data.kind === AstExprDataKind.EIndex) {
      const eIndex = data.value;
      const data2 = storeRefAsPtr<Pinned<Index>>(eIndex)!.index.data;
      if (data2.kind === AstExprDataKind.EPrivateIdentifier) {
        const private_ = data2.value;
        const name = loadNameFromRef(p, private_);
        const range = new Range(value.loc, name.length);
        pLog(p).addRangeErrorFmt(p.source, range, `Deleting the private name "${asUtf8(name)}" is forbidden`);
      }
    }
    let flags: UnaryFlags = internalBitFlagsDefault();
    const data2 = value.data;
    if (data2.kind === AstExprDataKind.EIdentifier || data2.kind === AstExprDataKind.EDot || data2.kind === AstExprDataKind.EIndex)
      flags |= UNARY_FLAGS_WAS_ORIGINALLY_DELETE_OF_IDENTIFIER_OR_PROPERTY_ACCESS;
    return newExpr(p, pinned(new Unary(Code.UnDelete, value, flags)), loc, ownIntoDataStore);
  }

  parseJsxPropValueIdentifier(previousStringWithBackslashLoc: Ref<Loc>): Expr {
    // Use NextInsideJSXElement() not Next() so we can parse a JSX-style string literal
    viaJsParserLexerError(() => this.lexer.nextInsideJsxElement());
    if (this.lexer.token === T.TStringLiteral) {
      previousStringWithBackslashLoc.value = Math.max(this.lexer.loc(), this.lexer.previousBackslashQuoteInJsx.loc);
      const estr: Pinned<EString> = viaJsParserLexerError(() => toEString(this.lexer));
      const expr = newExpr(this, estr, previousStringWithBackslashLoc.value, ownIntoDataStore);
      viaJsParserLexerError(() => this.lexer.nextInsideJsxElement());
      return expr;
    }
    // Use Expect() not ExpectInsideJSXElement() so we can parse expression tokens
    viaJsParserLexerError(() => this.lexer.expect(T.TOpenBrace));
    const value = this.parseExpr(Level.Lowest);
    viaJsParserLexerError(() => this.lexer.expectInsideJsxElement(T.TCloseBrace));
    return value;
  }

  parseFnExpr(loc: Loc, isAsync: boolean): Expr {
    viaJsParserLexerError(() => this.lexer.next());
    const isGenerator = this.lexer.token === T.TAsterisk;
    // p.markLoweredSyntaxFeature(compat.AsyncAwait, asyncRange, compat.Generator)
    if (isGenerator) {
      // p.markSyntaxFeature()
      viaJsParserLexerError(() => this.lexer.next());
    } else if (isAsync) {
    }
    let name: LocRef | null = null;
    unfailing(() => pushScopeForParsePass(this, AstScopeKind.FunctionArgs, loc), ThrownJsParserErrorError);
    // The name is optional
    if (this.lexer.token === T.TIdentifier) {
      const text = this.lexer.identifier;
      // Don't declare the name "arguments" since it's shadowed and inaccessible
      const nameLoc = this.lexer.loc();
      const ref_ =
        text.length !== 0 && !isSame(text, ARGUMENTS_STR)
          ? declareSymbol(this, AstSymbolKind.HoistedFunction, nameLoc, text)
          : newSymbol(this, AstSymbolKind.HoistedFunction, text);
      name = new LocRef(nameLoc, ref_);
      viaJsParserLexerError(() => this.lexer.next());
    }
    // Even anonymous functions can have TypeScript type parameters
    if (this.typescript) this.skipTypeScriptTypeParameters(TYPE_PARAMETER_FLAG_ALLOW_CONST_MODIFIER);
    const func = pinned(
      this.parseFn(
        name,
        new FnOrArrowDataParse(
          loc,
          /* allowAwait */ isAsync ? AwaitOrYield.AllowExpr : AwaitOrYield.AllowIdent,
          /* allowYield */ isGenerator ? AwaitOrYield.AllowExpr : AwaitOrYield.AllowIdent,
          /* allowSuperCall */ false,
          /* allowSuperProperty */ false,
          /* isTopLevel */ false,
          /* isConstructor */ false,
          /* isTypescriptDeclare */ false,
          /* hasArgumentDecorators */ false,
          /* hasDecorators */ false,
          /* isReturnDisallowed */ false,
          /* isThisDisallowed */ false,
          DeferredArrowArgErrors.default(),
          /* trackArrowArgErrors */ false,
          /* allowMissingBodyForTypeScript */ false,
          /* allowTsDecorators */ false,
        ),
      ),
    );
    this.fnOrArrowDataParse.hasArgumentDecorators = false;
    validateFunctionName(this, func);
    popScope(this);
    return newExpr(this, pinned(new EFunction(func.copy())), loc, ownIntoDataStore);
  }

  /** This assumes that the open parenthesis has already been parsed by the caller */
  parseParenExpr(loc: Loc, level: Level, opts: ParenExprOpts): Expr {
    const itemsList = pinned(new Vec<Expr>());
    const errors = pinned(DeferredErrors.default());
    let arrowArgErrors = DeferredArrowArgErrors.default();
    let spreadRange = Range.default();
    let typeColonRange = Range.default();
    let commaAfterSpread: Loc = LOC_EMPTY;
    // Push a scope assuming this is an arrow function. It may not be, in which
    // case we'll need to roll this change back. This has to be done ahead of
    // parsing the arguments instead of later on when we hit the "=>" token and
    // we know it's an arrow function because the arguments may have default
    // values that introduce new scopes and declare new symbols. If this is an
    // arrow function, then those new scopes will need to be parented under the
    // scope of the arrow function itself.
    const scopeIndex = pushScopeForParsePass(this, AstScopeKind.FunctionArgs, loc);
    // Allow "in" inside parentheses
    const oldAllowIn = this.allowIn;
    this.allowIn = true;
    // Forbid "await" and "yield", but only for arrow functions
    const oldFnOrArrowData = pinned(this.fnOrArrowDataParse.clone());
    this.fnOrArrowDataParse.arrowArgErrors = arrowArgErrors;
    this.fnOrArrowDataParse.trackArrowArgErrors = true;
    // Scan over the comma-separated arguments or expressions
    while (this.lexer.token !== T.TCloseParen) {
      const isSpread = (this.lexer.token as T) === T.TDotDotDot;
      if (isSpread) {
        spreadRange = this.lexer.range();
        // p.markSyntaxFeature()
        viaJsParserLexerError(() => this.lexer.next());
      }
      // We don't know yet whether these are arguments or expressions, so parse
      this.latestArrowArgLoc = this.lexer.loc();
      let expr = EXPR_EMPTY;
      const ref = new Ref<Expr>(expr);
      try {
        this.parseExprOrBindings(Level.Comma, errors, ref);
      } finally {
        expr = ref.value;
      }
      if (isSpread) expr = newExpr(this, pinned(new Spread(expr)), loc, ownIntoDataStore);
      // Skip over types
      if (this.typescript && (this.lexer.token as T) === T.TColon) {
        typeColonRange = this.lexer.range();
        viaJsParserLexerError(() => this.lexer.next());
        this.skipTypeScriptType(Level.Lowest);
      }
      // There may be a "=" after the type (but not after an "as" cast)
      if (this.typescript && (this.lexer.token as T) === T.TEquals && !locEql(this.forbidSuffixAfterAsLoc, this.lexer.loc())) {
        viaJsParserLexerError(() => this.lexer.next());
        const rhs = this.parseExpr(Level.Comma);
        expr = Expr.assign(expr, rhs);
      }
      itemsList.push(expr);
      if ((this.lexer.token as T) !== T.TComma) break;
      // Spread arguments must come last. If there's a spread argument followed
      if (isSpread) commaAfterSpread = this.lexer.loc();
      // Eat the comma token
      viaJsParserLexerError(() => this.lexer.next());
    }
    const items = babyVecIntoBumpSliceMut(itemsList);
    // The parenthetical construct must end with a close parenthesis
    viaJsParserLexerError(() => this.lexer.expect(T.TCloseParen));
    // Restore "in" operator status before we parse the arrow function body
    this.allowIn = oldAllowIn;
    // Also restore "await" and "yield" expression errors
    this.fnOrArrowDataParse.become(oldFnOrArrowData);
    // Are these arguments to an arrow function?
    let isArrowFn = this.lexer.token === T.TEqualsGreaterThan;
    if (isArrowFn || opts.forceArrowFn || (this.typescript && this.lexer.token === T.TColon)) {
      // Arrow functions are not allowed inside certain expressions
      if (levelGt(level, Level.Assign)) {
        viaJsParserLexerError(() => this.lexer.unexpected());
        throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
      }
      const invalidLog = pinned(new Vec<InvalidLoc>());
      const args = pinned(new Vec<Pinned<Arg>>());
      // markl,oweredsyntaxpoksdpokasd
      // First, try converting the expressions to bindings
      const end = items.length;
      for (let i = 0; i < end; i++) {
        let isSpread: boolean = false;
        const data = items[i].data;
        if (data.kind === AstExprDataKind.ESpread) {
          const v = data.value;
          isSpread = true;
          const inner = storeRefAsPtr<Pinned<Spread>>(v)!.value;
          items[i] = inner;
        }
        let item = items[i];
        const ref = new Ref<Expr>(item);
        const tuple = pinned(convertExprToBindingAndInitializer(this, ref, invalidLog, isSpread));
        item = ref.value;
        // double allocations
        args.push(
          new Arg(
            /* tsDecorators */ [],
            tuple.binding ?? new Binding(item.loc, { kind: BKind.BMissing, value: new AstBMissing() }),
            /* default_ */ tuple.expr,
            /* isTypescriptCtorField */ false,
            { kind: MetadataKind.MNone },
          ),
        );
      }
      const arrowData = pinned(
        new FnOrArrowDataParse(
          /* needsAsyncLoc */ LOC_EMPTY,
          /* allowAwait */ opts.isAsync ? AwaitOrYield.AllowExpr : AwaitOrYield.AllowIdent,
          /* allowYield */ AwaitOrYield.AllowIdent,
          /* allowSuperCall */ false,
          /* allowSuperProperty */ false,
          /* isTopLevel */ false,
          /* isConstructor */ false,
          /* isTypescriptDeclare */ false,
          /* hasArgumentDecorators */ false,
          /* hasDecorators */ false,
          /* isReturnDisallowed */ false,
          /* isThisDisallowed */ false,
          DeferredArrowArgErrors.default(),
          /* trackArrowArgErrors */ false,
          /* allowMissingBodyForTypeScript */ false,
          /* allowTsDecorators */ false,
        ),
      );
      // Avoid parsing TypeScript code like "a ? (1 + 2) : (3 + 4)" as an arrow
      // function. The ":" after the ")" may be a return type annotation, so we
      // attempt to convert the expressions to bindings first before deciding
      // whether this is an arrow function, and only pick an arrow function if
      // there were no conversion errors.
      if (this.typescript && this.lexer.token === T.TColon && invalidLog.length === 0) {
        if (opts.isAfterQuestionAndBeforeColon) {
          // Only do this very expensive check if we must
          isArrowFn = this.isTypeScriptArrowReturnTypeAfterQuestionAndBeforeColon(arrowData);
          if (isArrowFn) {
            // We know this will succeed because we've already done it once above
            viaJsParserLexerError(() => this.lexer.next());
            this.skipTypescriptReturnType();
          }
        } else {
          // Otherwise, do the less expensive check
          isArrowFn = this.trySkipTypeScriptArrowReturnTypeWithBacktracking();
        }
      }
      if (isArrowFn || opts.forceArrowFn) {
        maybeCommaSpreadError(this, commaAfterSpread);
        const ref = new Ref<DeferredArrowArgErrors>(arrowArgErrors);
        logArrowArgErrors(this, ref);
        arrowArgErrors = ref.value;
        // Now that we've decided we're an arrow function, report binding pattern
        // conversion errors
        if (invalidLog.length !== 0) {
          for (const loc_ of invalidLog.all()) loc_.addError(pLog(this), this.source);
        }
        const argsSlice = babyVecIntoBumpSliceMut(args);
        const arrow = pinned(this.parseArrowBody(argsSlice, arrowData));
        arrow.isAsync = opts.isAsync;
        arrow.hasRestArg = spreadRange.len > 0;
        popScope(this);
        return newExpr(this, arrow, loc, ownIntoDataStore);
      }
    }
    // If we get here, it's not an arrow function so undo the pushing of the
    // scope we did earlier. This needs to flatten any child scopes into the
    // parent scope as if the scope was never pushed in the first place.
    popAndFlattenScope(this, scopeIndex);
    // If this isn't an arrow function, then types aren't allowed
    if (typeColonRange.len > 0) {
      pLog(this).addRangeError(this.source, typeColonRange, letters('Unexpected ":"'));
      throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
    }
    // Are these arguments for a call to a function named "async"?
    if (opts.isAsync) {
      logExprErrors(this, errors);
      const asyncRef = storeNameInRef(this, letters("async"));
      const asyncExpr = newExpr(this, asyncRef, loc, identifierIntoDataStore);
      const args = pinned(vecFromArenaSlice(items));
      return newExpr(
        this,
        pinned(
          new Call(
            /* target */ asyncExpr,
            args.moved(),
            /* optionalChain */ null,
            CallKind.Plain,
            /* closeParenLoc */ LOC_EMPTY,
            /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
            /* wasJsxElement */ false,
          ),
        ),
        loc,
        ownIntoDataStore,
      );
    }
    // Is this a chain of expressions and comma operators?
    if (items.length > 0) {
      logExprErrors(this, errors);
      if (spreadRange.len > 0) {
        pLog(this).addRangeError(this.source, typeColonRange, letters('Unexpected "..."'));
        throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
      }
      let value = Expr.joinAllWithComma(items);
      const ref = new Ref<Expr>(value);
      markExprAsParenthesized(this, ref);
      value = ref.value;
      return value;
    }
    // Indicate that we expected an arrow function
    viaJsParserLexerError(() => this.lexer.expected(T.TEqualsGreaterThan));
    throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
  }

  static pfxTPlus<TYPESCRIPT_ extends boolean, SCAN_ONLY extends boolean>(p: P<TYPESCRIPT_, SCAN_ONLY>): Expr {
    const loc = p.lexer.loc();
    viaJsParserLexerError(() => p.lexer.next());
    const value = p.parseExpr(Level.Prefix);
    if (p.lexer.token === T.TAsteriskAsterisk) {
      viaJsParserLexerError(() => p.lexer.unexpected());
      throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
    }
    return newExpr(p, pinned(new Unary(Code.UnPos, value, internalBitFlagsDefault())), loc, ownIntoDataStore);
  }

  static pfxTMinus<TYPESCRIPT_ extends boolean, SCAN_ONLY extends boolean>(p: P<TYPESCRIPT_, SCAN_ONLY>): Expr {
    const loc = p.lexer.loc();
    viaJsParserLexerError(() => p.lexer.next());
    const value = p.parseExpr(Level.Prefix);
    if (p.lexer.token === T.TAsteriskAsterisk) {
      viaJsParserLexerError(() => p.lexer.unexpected());
      throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
    }
    return newExpr(p, pinned(new Unary(Code.UnNeg, value, internalBitFlagsDefault())), loc, ownIntoDataStore);
  }

  static pfxTTilde<TYPESCRIPT_ extends boolean, SCAN_ONLY extends boolean>(p: P<TYPESCRIPT_, SCAN_ONLY>): Expr {
    const loc = p.lexer.loc();
    viaJsParserLexerError(() => p.lexer.next());
    const value = p.parseExpr(Level.Prefix);
    if (p.lexer.token === T.TAsteriskAsterisk) {
      viaJsParserLexerError(() => p.lexer.unexpected());
      throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
    }
    return newExpr(p, pinned(new Unary(Code.UnCpl, value, internalBitFlagsDefault())), loc, ownIntoDataStore);
  }

  parseFnBody(data: Pinned<FnOrArrowDataParse>): FnBody {
    const oldFnOrArrowData = pinned(this.fnOrArrowDataParse.clone());
    const oldAllowIn = this.allowIn;
    this.fnOrArrowDataParse.become(data.clone());
    this.allowIn = true;
    const loc = this.lexer.loc();
    let pushedScopeForFunctionBody: boolean = false;
    if (this.lexer.token === T.TOpenBrace) {
      pushScopeForParsePass(this, AstScopeKind.FunctionBody, this.lexer.loc());
      pushedScopeForFunctionBody = true;
    }
    viaJsParserLexerError(() => this.lexer.expect(T.TOpenBrace));
    const opts = pinned(
      new ParseStatementOptions(
        /* tsDecorators */ null,
        LexicalDecl.Forbid,
        StatementScope.Nested,
        /* isExport */ false,
        /* isUsingStatement */ false,
        /* isNameOptional */ false,
        /* isTypescriptDeclare */ false,
        /* isForLoopInit */ false,
        /* allowDirectivePrologue */ true,
      ),
    );
    const stmts = pinned(this.parseStmtsUpTo(T.TCloseBrace, opts));
    viaJsParserLexerError(() => this.lexer.next());
    if (pushedScopeForFunctionBody) popScope(this);
    this.allowIn = oldAllowIn;
    this.fnOrArrowDataParse.become(oldFnOrArrowData);
    return new FnBody(loc, babyVecIntoBumpSliceMut(stmts));
  }

  static pfxTExclamation<TYPESCRIPT_ extends boolean, SCAN_ONLY extends boolean>(p: P<TYPESCRIPT_, SCAN_ONLY>): Expr {
    const loc = p.lexer.loc();
    viaJsParserLexerError(() => p.lexer.next());
    const value = p.parseExpr(Level.Prefix);
    if (p.lexer.token === T.TAsteriskAsterisk) {
      viaJsParserLexerError(() => p.lexer.unexpected());
      throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
    }
    return newExpr(p, pinned(new Unary(Code.UnNot, value, internalBitFlagsDefault())), loc, ownIntoDataStore);
  }

  static pfxTMinusMinus<TYPESCRIPT_ extends boolean, SCAN_ONLY extends boolean>(p: P<TYPESCRIPT_, SCAN_ONLY>): Expr {
    const loc = p.lexer.loc();
    viaJsParserLexerError(() => p.lexer.next());
    return newExpr(p, pinned(new Unary(Code.UnPreDec, p.parseExpr(Level.Prefix), internalBitFlagsDefault())), loc, ownIntoDataStore);
  }

  static pfxTPlusPlus<TYPESCRIPT_ extends boolean, SCAN_ONLY extends boolean>(p: P<TYPESCRIPT_, SCAN_ONLY>): Expr {
    const loc = p.lexer.loc();
    viaJsParserLexerError(() => p.lexer.next());
    return newExpr(p, pinned(new Unary(Code.UnPreInc, p.parseExpr(Level.Prefix), internalBitFlagsDefault())), loc, ownIntoDataStore);
  }

  parseArrowBody(args: Lasting<Pinned<Arg>[]>, data: Pinned<FnOrArrowDataParse>): Arrow {
    const arrowLoc = this.lexer.loc();
    // Newlines are not allowed before "=>"
    if (this.lexer.hasNewlineBefore) {
      pLog(this).addRangeError(this.source, this.lexer.range(), letters('Unexpected newline before "=>"'));
      throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
    }
    viaJsParserLexerError(() => this.lexer.expect(T.TEqualsGreaterThan));
    for (const arg of args) {
      const opts = pinned(ParseStatementOptions.default());
      const ref = new Ref<Binding>(arg.binding);
      try {
        declareBinding(this, AstSymbolKind.Hoisted, ref, opts);
      } finally {
        arg.binding = ref.value;
      }
    }
    // The ability to use "this" and "super()" is inherited by arrow functions
    data.allowSuperCall = this.fnOrArrowDataParse.allowSuperCall;
    data.allowSuperProperty = this.fnOrArrowDataParse.allowSuperProperty;
    data.isThisDisallowed = this.fnOrArrowDataParse.isThisDisallowed;
    if (this.lexer.token === T.TOpenBrace) {
      const body = this.parseFnBody(data);
      this.afterArrowBodyLoc = this.lexer.loc();
      const hasReactHooksSuppression = this.lexer.hasReactHooksSuppressionBefore || this.lexer.hasReactHooksBlockSuppression;
      if (hasReactHooksSuppression && this.fnOrArrowDataParse.isTopLevel) this.lexer.hasReactHooksSuppressionBefore = false;
      return new Arrow(args, body, /* isAsync */ false, /* hasRestArg */ false, /* preferExpr */ false, hasReactHooksSuppression);
    }
    const starts = this.startsForParseOnly;
    if (starts !== null) starts.arrowExpressionBodies.insert(arrowLoc, this.lexer.loc());
    pushScopeForParsePass(this, AstScopeKind.FunctionBody, arrowLoc);
    // `popScope` is called explicitly before each return below.
    const oldFnOrArrowData = pinned(this.fnOrArrowDataParse.clone());
    this.fnOrArrowDataParse.become(data.clone());
    const expr = caught(() => this.parseExpr(Level.Comma), ThrownJsParserErrorError);
    if (expr instanceof ThrownJsParserErrorError) {
      const err = expr.error;
      // The error path returns without restoring fn_or_arrow_data_parse;
      // only the scope pop runs.
      popScope(this);
      throw new ThrownJsParserErrorError(err);
    }
    this.fnOrArrowDataParse.become(oldFnOrArrowData);
    const retStmt = pS(this, pinned(new Return(expr)), expr.loc);
    const stmts = allocSliceCopy([retStmt]);
    popScope(this);
    const hasReactHooksSuppression = this.lexer.hasReactHooksSuppressionBefore || this.lexer.hasReactHooksBlockSuppression;
    if (hasReactHooksSuppression && this.fnOrArrowDataParse.isTopLevel) this.lexer.hasReactHooksSuppressionBefore = false;
    return new Arrow(
      args,
      new FnBody(arrowLoc, stmts),
      /* isAsync */ false,
      /* hasRestArg */ false,
      /* preferExpr */ true,
      hasReactHooksSuppression,
    );
  }

  static pfxTFunction<TYPESCRIPT_ extends boolean, SCAN_ONLY extends boolean>(p: P<TYPESCRIPT_, SCAN_ONLY>): Expr {
    "use inline";
    const loc = p.lexer.loc();
    return p.parseFnExpr(loc, false);
  }

  static pfxTClass<TYPESCRIPT_ extends boolean, SCAN_ONLY extends boolean>(p: P<TYPESCRIPT_, SCAN_ONLY>): Expr {
    const loc = p.lexer.loc();
    const classKeyword = p.lexer.range();
    // markSyntaxFEatuer class
    viaJsParserLexerError(() => p.lexer.next());
    let name: LocRef | null = null;
    unfailing(() => pushScopeForParsePass(p, AstScopeKind.ClassName, loc), ThrownJsParserErrorError);
    // Parse an optional class name
    if (p.lexer.token === T.TIdentifier) {
      const nameText = p.lexer.identifier;
      if (!p.typescript || !isText(nameText, "implements")) {
        if (p.fnOrArrowDataParse.allowAwait !== AwaitOrYield.AllowIdent && isText(nameText, "await"))
          pLog(p).addRangeError(p.source, p.lexer.range(), letters('Cannot use "await" as an identifier here'));
        name = new LocRef(p.lexer.loc(), newSymbol(p, AstSymbolKind.Other, nameText));
        viaJsParserLexerError(() => p.lexer.next());
      }
    }
    // Even anonymous classes can have TypeScript type parameters
    if (p.typescript)
      p.skipTypeScriptTypeParameters(TYPE_PARAMETER_FLAG_ALLOW_IN_OUT_VARIANCE_ANNOTATIONS | TYPE_PARAMETER_FLAG_ALLOW_CONST_MODIFIER);
    const class_ = pinned(
      p.parseClass(classKeyword, name, new ParseClassOptions([], p.typescript || p.options.features.standardDecorators, false)),
    );
    popScope(p);
    return newExpr(p, class_, loc, ownIntoDataStore);
  }

  static pfxTAt<TYPESCRIPT_ extends boolean, SCAN_ONLY extends boolean>(p: P<TYPESCRIPT_, SCAN_ONLY>): Expr {
    // Parse decorators before a class expression: @dec class { ... }
    const tsDecorators = parseTypeScriptDecorators(p);
    // Expect class keyword after decorators
    if (p.lexer.token !== T.TClass) {
      viaJsParserLexerError(() => p.lexer.expected(T.TClass));
      throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
    }
    const loc = p.lexer.loc();
    const classKeyword = p.lexer.range();
    viaJsParserLexerError(() => p.lexer.next());
    let name: LocRef | null = null;
    unfailing(() => pushScopeForParsePass(p, AstScopeKind.ClassName, loc), ThrownJsParserErrorError);
    // Parse an optional class name
    if ((p.lexer.token as T) === T.TIdentifier) {
      const nameText = p.lexer.identifier;
      if (!p.typescript || !isText(nameText, "implements")) {
        if (p.fnOrArrowDataParse.allowAwait !== AwaitOrYield.AllowIdent && isText(nameText, "await"))
          pLog(p).addRangeError(p.source, p.lexer.range(), letters('Cannot use "await" as an identifier here'));
        name = new LocRef(p.lexer.loc(), newSymbol(p, AstSymbolKind.Other, nameText));
        viaJsParserLexerError(() => p.lexer.next());
      }
    }
    // Even anonymous classes can have TypeScript type parameters
    if (p.typescript)
      p.skipTypeScriptTypeParameters(TYPE_PARAMETER_FLAG_ALLOW_IN_OUT_VARIANCE_ANNOTATIONS | TYPE_PARAMETER_FLAG_ALLOW_CONST_MODIFIER);
    const class_ = pinned(p.parseClass(classKeyword, name, new ParseClassOptions(tsDecorators, true, false)));
    popScope(p);
    return newExpr(p, class_, loc, ownIntoDataStore);
  }

  static pfxTNew<TYPESCRIPT_ extends boolean, SCAN_ONLY extends boolean>(p: P<TYPESCRIPT_, SCAN_ONLY>, flags: EFlags): Expr {
    const loc = p.lexer.loc();
    viaJsParserLexerError(() => p.lexer.next());
    // Special-case the weird "new.target" expression here
    if (p.lexer.token === T.TDot) {
      viaJsParserLexerError(() => p.lexer.next());
      if ((p.lexer.token as T) !== T.TIdentifier || !isText(p.lexer.raw(), "target")) {
        viaJsParserLexerError(() => p.lexer.unexpected());
        throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
      }
      const range = new Range(loc, (p.lexer.range().end() - loc) | 0);
      viaJsParserLexerError(() => p.lexer.next());
      return newExpr(p, range, loc, newTargetIntoDataStore);
    }
    // This will become the new expr
    // Parse target into a local, then construct E::New once.
    let target = EXPR_EMPTY;
    const ref = new Ref<Expr>(target);
    try {
      p.parseExprWithFlags(Level.Member, flags, ref);
    } finally {
      target = ref.value;
    }
    if (p.typescript) {
      // Skip over TypeScript type arguments here if there are any
      if ((p.lexer.token as T) === T.TLessThan) p.trySkipTypeScriptTypeArgumentsWithBacktracking();
    }
    let args: Pinned<Vec<Expr>>;
    let closeParensLoc: i32;
    if ((p.lexer.token as T) === T.TOpenParen) {
      const callArgs = p.parseCallArgs();
      args = callArgs.list;
      closeParensLoc = callArgs.loc;
    } else {
      args = astAllocVec<Expr>();
      closeParensLoc = LOC_EMPTY;
    }
    return newExpr(
      p,
      pinned(new New(target, args.moved(), /* canBeUnwrappedIfUnused */ CallUnwrap.Never, closeParensLoc, /* isInTailPosition */ false)),
      loc,
      ownIntoDataStore,
    );
  }

  parseLabelName(): LocRef | null {
    if (this.lexer.token !== T.TIdentifier || this.lexer.hasNewlineBefore) return null;
    const name = new LocRef(this.lexer.loc(), storeNameInRef(this, this.lexer.identifier));
    viaJsParserLexerError(() => this.lexer.next());
    return name;
  }

  parseClassStmt(loc: Loc, opts: Pinned<ParseStatementOptions>): Stmt {
    let name: LocRef | null = null;
    const classKeyword = this.lexer.range();
    if (this.lexer.token === T.TClass) {
      //marksyntaxfeature
      viaJsParserLexerError(() => this.lexer.next());
    } else {
      viaJsParserLexerError(() => this.lexer.expected(T.TClass));
    }
    const isIdentifier = this.lexer.token === T.TIdentifier;
    if (!opts.isNameOptional || (isIdentifier && (!this.typescript || !isText(this.lexer.identifier, "implements")))) {
      const nameLoc = this.lexer.loc();
      const nameText = this.lexer.identifier;
      viaJsParserLexerError(() => this.lexer.expect(T.TIdentifier));
      // We must return here
      // or the lexer will crash loop!
      // example:
      // export class {}
      if (!isIdentifier) throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
      if (this.fnOrArrowDataParse.allowAwait !== AwaitOrYield.AllowIdent && isText(nameText, "await"))
        pLog(this).addRangeError(this.source, this.lexer.range(), letters('Cannot use "await" as an identifier here'));
      name = new LocRef(nameLoc, REF_NONE);
      if (!opts.isTypescriptDeclare) {
        const result = unfailing(() => declareSymbol(this, AstSymbolKind.Class, nameLoc, nameText), ThrownJsParserErrorError);
        const locRef: LocRef | null = name;
        if (locRef === null) unreachable();
        name = locRef.withRef(result);
      }
    }
    // Even anonymous classes can have TypeScript type parameters
    if (this.typescript)
      this.skipTypeScriptTypeParameters(TYPE_PARAMETER_FLAG_ALLOW_IN_OUT_VARIANCE_ANNOTATIONS | TYPE_PARAMETER_FLAG_ALLOW_CONST_MODIFIER);
    const classOpts = pinned(new ParseClassOptions([], true, opts.isTypescriptDeclare));
    const dec = opts.tsDecorators;
    if (dec !== null) classOpts.tsDecorators = dec.values;
    const scopeIndex: usize = unfailing(() => pushScopeForParsePass(this, AstScopeKind.ClassName, loc), ThrownJsParserErrorError);
    const class_ = pinned(this.parseClass(classKeyword, name, classOpts));
    if (this.typescript) {
      if (opts.isTypescriptDeclare) {
        popAndDiscardScope(this, scopeIndex);
        if (statementScopeIsNamespace(opts.scope) && opts.isExport) this.hasNonLocalExportDeclareInsideNamespace = true as boolean;
        return pS(this, new TypeScript(), loc);
      }
    }
    popScope(this);
    return pS(this, pinned(new AstSClass(class_.copy(), opts.isExport)), loc);
  }

  static pfxTOpenBracket<TYPESCRIPT_ extends boolean, SCAN_ONLY extends boolean>(
    p: P<TYPESCRIPT_, SCAN_ONLY>,
    errors: Pinned<DeferredErrors> | null,
  ): Expr {
    const loc = p.lexer.loc();
    viaJsParserLexerError(() => p.lexer.next());
    let isSingleLine = !p.lexer.hasNewlineBefore;
    const items = pinned(new Vec<Expr>(128));
    const selfErrors = pinned(DeferredErrors.default());
    let commaAfterSpread: Loc = locDefault();
    // Allow "in" inside arrays
    const oldAllowIn = p.allowIn;
    p.allowIn = true;
    while (p.lexer.token !== T.TCloseBracket) {
      const token = p.lexer.token as T;
      if (token === T.TComma) {
        items.push(new Expr(p.lexer.loc(), { kind: AstExprDataKind.EMissing, value: new AstEMissing() }));
      } else if (token === T.TDotDotDot) {
        const dotsLoc = p.lexer.loc();
        viaJsParserLexerError(() => p.lexer.next());
        // Parse into a local then push.
        let value = EXPR_EMPTY;
        const ref = new Ref<Expr>(value);
        try {
          p.parseExprOrBindings(Level.Comma, selfErrors, ref);
        } finally {
          value = ref.value;
        }
        items.push(newExpr(p, pinned(new Spread(value)), dotsLoc, ownIntoDataStore));
        // Commas are not allowed here when destructuring
        if ((p.lexer.token as T) === T.TComma) commaAfterSpread = p.lexer.loc();
      } else {
        let expr = EXPR_EMPTY;
        const ref = new Ref<Expr>(expr);
        try {
          p.parseExprOrBindings(Level.Comma, selfErrors, ref);
        } finally {
          expr = ref.value;
        }
        items.push(expr);
      }
      if ((p.lexer.token as T) !== T.TComma) break;
      if (p.lexer.hasNewlineBefore) isSingleLine = false;
      viaJsParserLexerError(() => p.lexer.next());
      if (p.lexer.hasNewlineBefore) isSingleLine = false;
    }
    if (p.lexer.hasNewlineBefore) isSingleLine = false;
    const closeBracketLoc = p.lexer.loc();
    viaJsParserLexerError(() => p.lexer.expect(T.TCloseBracket));
    p.allowIn = oldAllowIn;
    // Is this a binding pattern?
    if (!willNeedBindingPattern(p)) {
      if (errors === null) {
        // noop
        // Is this an expression?
        logExprErrors(p, selfErrors);
      } else {
        // In this case, we can't distinguish between the two yet
        selfErrors.mergeInto(errors);
      }
    }
    const itemsList = pinned(vecFromArenaSlice(items.all()));
    return newExpr(
      p,
      new EArray(
        itemsList.moved(),
        commaAfterSpread,
        isSingleLine,
        /* isParenthesized */ false,
        /* wasOriginallyMacro */ false,
        closeBracketLoc,
      ),
      loc,
      ownIntoDataStore,
    );
  }

  parseClauseAlias(kind: Bytes): Bytes {
    // The alias may now be a utf-16 (not wtf-16) string (see https://github.com/tc39/ecma262/pull/2154)
    if (this.lexer.token === T.TStringLiteral) {
      const estr: Pinned<EString> = viaJsParserLexerError(() => toEString(this.lexer));
      if (estr.isUtf8()) return detachLifetime<Bytes>(estr.slice8());
      // Lone surrogates are replaced with U+FFFD; the surrogate-error
      // diagnostic path is dropped until the strict variant lands.
      const aliasUtf8 = pinned(toUtf8AllocWithType(slice16(estr)));
      const leaked = allocSliceCopy2(aliasUtf8.bytes());
      return leaked;
    }
    // The alias may be a keyword
    if (!this.lexer.isIdentifierOrKeyword()) viaJsParserLexerError(() => this.lexer.expect(T.TIdentifier));
    return this.lexer.identifier;
  }

  static pfxTOpenBrace<TYPESCRIPT_ extends boolean, SCAN_ONLY extends boolean>(
    p: P<TYPESCRIPT_, SCAN_ONLY>,
    errors: Pinned<DeferredErrors> | null,
  ): Expr {
    const loc = p.lexer.loc();
    viaJsParserLexerError(() => p.lexer.next());
    let isSingleLine = !p.lexer.hasNewlineBefore;
    const properties = pinned(new Vec<Pinned<AstGProperty>>());
    const selfErrors = pinned(DeferredErrors.default());
    let commaAfterSpread: Loc = locDefault();
    // Allow "in" inside object literals
    const oldAllowIn = p.allowIn;
    p.allowIn = true;
    while (p.lexer.token !== T.TCloseBrace) {
      if ((p.lexer.token as T) === T.TDotDotDot) {
        viaJsParserLexerError(() => p.lexer.next());
        let value = EXPR_EMPTY;
        const ref = new Ref<Expr>(value);
        try {
          p.parseExprOrBindings(Level.Comma, selfErrors, ref);
        } finally {
          value = ref.value;
        }
        properties.push(
          new AstGProperty(
            /* initializer */ null,
            PropertyKind.Spread,
            /* flags */ PROPERTY_NONE,
            /* classStaticBlock */ null,
            /* tsDecorators */ [],
            /* key */ null,
            value,
            { kind: MetadataKind.MNone },
          ),
        );
        // Commas are not allowed here when destructuring
        if ((p.lexer.token as T) === T.TComma) commaAfterSpread = p.lexer.loc();
      } else {
        // This property may turn out to be a type in TypeScript, which should be ignored
        const propertyOpts = pinned(PropertyOpts.default());
        const prop = p.parseProperty(PropertyKind.Normal, propertyOpts, selfErrors);
        if (prop !== null) properties.push(prop);
      }
      if ((p.lexer.token as T) !== T.TComma) break;
      if (p.lexer.hasNewlineBefore) isSingleLine = false;
      viaJsParserLexerError(() => p.lexer.next());
      if (p.lexer.hasNewlineBefore) isSingleLine = false;
    }
    if (p.lexer.hasNewlineBefore) isSingleLine = false;
    const closeBraceLoc = p.lexer.loc();
    viaJsParserLexerError(() => p.lexer.expect(T.TCloseBrace));
    p.allowIn = oldAllowIn;
    if (!willNeedBindingPattern(p)) {
      if (errors === null) {
        // Is this a binding pattern?
        // Is this an expression?
        logExprErrors(p, selfErrors);
      } else {
        // In this case, we can't distinguish between the two yet
        selfErrors.mergeInto(errors);
      }
    }
    // BumpVec → Vec via arena slice; see pfx_t_open_bracket.
    return newExpr(
      p,
      new EObject(
        properties.moved(),
        commaAfterSpread,
        isSingleLine,
        /* isParenthesized */ false,
        /* wasOriginallyMacro */ false,
        closeBraceLoc,
      ),
      loc,
      ownIntoDataStore,
    );
  }

  parseExprOrLetStmt(opts: Pinned<ParseStatementOptions>): ExprOrLetStmt {
    const tokenRange = this.lexer.range();
    if (this.lexer.token !== T.TIdentifier) {
      const stmtOrExpr: StmtOrExpr = { kind: StmtOrExprKind.Expr, value: this.parseExpr(Level.Lowest) };
      return new ExprOrLetStmt(stmtOrExpr, []);
    }
    const raw = this.lexer.raw();
    if (isText(raw, "let")) {
      viaJsParserLexerError(() => this.lexer.next());
      const token = this.lexer.token as T;
      if (token === T.TIdentifier || token === T.TOpenBracket || token === T.TOpenBrace) {
        if (opts.lexicalDecl === LexicalDecl.AllowAll || !this.lexer.hasNewlineBefore || (this.lexer.token as T) === T.TOpenBracket) {
          if ((opts.lexicalDecl as LexicalDecl) !== LexicalDecl.AllowAll) forbidLexicalDecl(this, tokenRange.loc);
          const decls = pinned(this.parseAndDeclareDecls(AstSymbolKind.Other, opts));
          const declsSlice = vecSlice<Vec<Pinned<Decl>>, Pinned<Decl>>(decls);
          return new ExprOrLetStmt(
            {
              kind: StmtOrExprKind.Stmt,
              value: pS(this, pinned(new Local(AstSKind.KLet, decls.moved(), opts.isExport, LocalOrigin.Normal)), tokenRange.loc),
            },
            declsSlice,
          );
        }
      }
    } else if (isText(raw, "using")) {
      // Handle an "using" declaration
      if (opts.isExport) pLog(this).addError(this.source, tokenRange.loc, letters('Cannot use "export" with a "using" declaration'));
      viaJsParserLexerError(() => this.lexer.next());
      if ((this.lexer.token as T) === T.TIdentifier && !this.lexer.hasNewlineBefore) {
        if (opts.lexicalDecl !== LexicalDecl.AllowAll) forbidLexicalDecl(this, tokenRange.loc);
        // p.markSyntaxFeature(.using, token_range.loc);
        opts.isUsingStatement = true;
        const decls = pinned(this.parseAndDeclareDecls(AstSymbolKind.Constant, opts));
        const declsSlice = vecSlice<Vec<Pinned<Decl>>, Pinned<Decl>>(decls);
        if (opts.isTypescriptDeclare) {
          // TypeScript does not allow "using" declarations in ambient
          // contexts ("declare using x", "declare namespace { using x }").
          // Their bindings are also never declared as symbols, so
          // require_initializers (which looks up the binding's symbol)
          // must not run here.
          pLog(this).addError(this.source, tokenRange.loc, letters('Cannot use "declare" with a "using" declaration'));
        } else if (!opts.isForLoopInit) {
          requireInitializers(this, AstSKind.KUsing, vecSlice<Vec<Pinned<Decl>>, Pinned<Decl>>(decls));
        }
        return new ExprOrLetStmt(
          {
            kind: StmtOrExprKind.Stmt,
            value: pS(this, pinned(new Local(AstSKind.KUsing, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), tokenRange.loc),
          },
          declsSlice,
        );
      }
    } else {
      if (this.fnOrArrowDataParse.allowAwait === AwaitOrYield.AllowExpr && isText(raw, "await")) {
        // Handle an "await using" declaration
        if (opts.isExport)
          pLog(this).addError(this.source, tokenRange.loc, letters('Cannot use "export" with an "await using" declaration'));
        if (this.fnOrArrowDataParse.isTopLevel) this.topLevelAwaitKeyword = tokenRange;
        viaJsParserLexerError(() => this.lexer.next());
        const raw2 = this.lexer.raw();
        let expr2: Expr;
        if ((this.lexer.token as T) === T.TIdentifier && isText(raw2, "using")) {
          // const using_loc = p.saveExprCommentsHere();
          const usingRange = this.lexer.range();
          viaJsParserLexerError(() => this.lexer.next());
          if ((this.lexer.token as T) === T.TIdentifier && !this.lexer.hasNewlineBefore) {
            // It's an "await using" declaration if we get here
            if (opts.lexicalDecl !== LexicalDecl.AllowAll) forbidLexicalDecl(this, usingRange.loc);
            // p.markSyntaxFeature(.using, using_range.loc);
            opts.isUsingStatement = true;
            const decls = pinned(this.parseAndDeclareDecls(AstSymbolKind.Constant, opts));
            const declsSlice = vecSlice<Vec<Pinned<Decl>>, Pinned<Decl>>(decls);
            if (opts.isTypescriptDeclare) {
              pLog(this).addError(this.source, tokenRange.loc, letters('Cannot use "declare" with an "await using" declaration'));
            } else if (!opts.isForLoopInit) {
              requireInitializers(this, AstSKind.KAwaitUsing, vecSlice<Vec<Pinned<Decl>>, Pinned<Decl>>(decls));
            }
            return new ExprOrLetStmt(
              {
                kind: StmtOrExprKind.Stmt,
                value: pS(
                  this,
                  pinned(new Local(AstSKind.KAwaitUsing, decls.moved(), /* isExport */ false, LocalOrigin.Normal)),
                  tokenRange.loc,
                ),
              },
              declsSlice,
            );
          }
          const r = storeNameInRef(this, raw2);
          // TODO: implement saveExprCommentsHere and use using_loc here
          expr2 = newExpr(this, r, usingRange.loc, identifierIntoDataStore);
        } else {
          expr2 = this.parseExpr(Level.Prefix);
        }
        let value = expr2 as Expr;
        if ((this.lexer.token as T) === T.TAsteriskAsterisk) viaJsParserLexerError(() => this.lexer.unexpected());
        const ref = new Ref<Expr>(value);
        try {
          parseSuffix(this, ref, Level.Prefix, null, EFlags.None);
        } finally {
          value = ref.value;
        }
        let expr = newExpr(this, pinned(new Await(value)), tokenRange.loc, ownIntoDataStore);
        const ref2 = new Ref<Expr>(expr);
        try {
          parseSuffix(this, ref2, Level.Lowest, null, EFlags.None);
        } finally {
          expr = ref2.value;
        }
        return new ExprOrLetStmt({ kind: StmtOrExprKind.Expr, value: expr }, []);
      }
      const stmtOrExpr: StmtOrExpr = { kind: StmtOrExprKind.Expr, value: this.parseExpr(Level.Lowest) };
      return new ExprOrLetStmt(stmtOrExpr, []);
    }
    // Parse the remainder of this expression that starts with an identifier
    const ref_ = storeNameInRef(this, raw);
    const stmtOrExpr: StmtOrExpr = {
      kind: StmtOrExprKind.Expr,
      value: newExpr<TYPESCRIPT_, SCAN_ONLY, AstEIdentifier>(this, ref_, tokenRange.loc, identifierIntoDataStore),
    };
    let result: ExprOrLetStmt = new ExprOrLetStmt(stmtOrExpr, []);
    if (result.stmtOrExpr.kind === StmtOrExprKind.Expr) {
      const ref = new Ref<Expr>(getValueOfStmtOrExpr(result.stmtOrExpr));
      try {
        parseSuffix(this, ref, Level.Lowest, null, EFlags.None);
      } finally {
        result = result.withStmtOrExpr({ kind: StmtOrExprKind.Expr, value: ref.value });
      }
    }
    return result;
  }

  static pfxTLessThan<TYPESCRIPT_ extends boolean, SCAN_ONLY extends boolean>(
    p: P<TYPESCRIPT_, SCAN_ONLY>,
    level: Level,
    errors: Pinned<DeferredErrors> | null,
    flags: EFlags,
  ): Expr {
    const loc = p.lexer.loc();
    // This is a very complicated and highly ambiguous area of TypeScript
    // syntax. Many similar-looking things are overloaded.
    //
    // TS:
    //
    //   A type cast:
    //     <A>(x)
    //     <[]>(x)
    //     <A[]>(x)
    //
    //   An arrow function with type parameters:
    //     <A>(x) => {}
    //     <A, B>(x) => {}
    //     <A = B>(x) => {}
    //     <A extends B>(x) => {}
    //
    // TSX:
    //
    //   A JSX element:
    //     <A>(x) => {}</A>
    //     <A extends>(x) => {}</A>
    //     <A extends={false}>(x) => {}</A>
    //
    //   An arrow function with type parameters:
    //     <A, B>(x) => {}
    //     <A extends B>(x) => {}
    //
    //   A syntax error:
    //     <[]>(x)
    //     <A[]>(x)
    //     <A>(x) => {}
    //     <A = B>(x) => {}
    if (p.typescript && isJsxEnabled(p)) {
      if (isTsArrowFnJsx(p)) {
        p.skipTypeScriptTypeParameters(TYPE_PARAMETER_FLAG_ALLOW_CONST_MODIFIER);
        viaJsParserLexerError(() => p.lexer.expect(T.TOpenParen));
        return p.parseParenExpr(loc, level, new ParenExprOpts(false, true, false));
      }
    }
    if (isJsxEnabled(p)) {
      // Use NextInsideJSXElement() instead of Next() so we parse "<<" as "<"
      viaJsParserLexerError(() => p.lexer.nextInsideJsxElement());
      const element = p.parseJsxElement(loc);
      // The call to parseJSXElement() above doesn't consume the last
      // TGreaterThan because the caller knows what Next() function to call.
      // Use Next() instead of NextInsideJSXElement() here since the next
      // token is an expression.
      viaJsParserLexerError(() => p.lexer.next());
      return element;
    }
    if (p.typescript) {
      // This is either an old-style type cast or a generic lambda function
      // "<T>(x)"
      // "<T>(x) => {}"
      const result = p.trySkipTypeScriptTypeParametersThenOpenParenWithBacktracking();
      if (result !== SkipTypeParameterResult.DidNotSkipAnything) {
        viaJsParserLexerError(() => p.lexer.expect(T.TOpenParen));
        return p.parseParenExpr(
          loc,
          level,
          new ParenExprOpts(false, (result as SkipTypeParameterResult) === SkipTypeParameterResult.DefinitelyTypeParameters, false),
        );
      }
      // "<T>x"
      viaJsParserLexerError(() => p.lexer.next());
      p.skipTypeScriptType(Level.Lowest);
      viaJsParserLexerError(() => p.lexer.expectGreaterThan(false));
      return p.parsePrefix(level, errors, flags);
    }
    viaJsParserLexerError(() => p.lexer.unexpected());
    throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
  }

  static pfxTImport<TYPESCRIPT_ extends boolean, SCAN_ONLY extends boolean>(p: P<TYPESCRIPT_, SCAN_ONLY>, level: Level): Expr {
    "use inline";
    const loc = p.lexer.loc();
    viaJsParserLexerError(() => p.lexer.next());
    return p.parseImportExpr(loc, level);
  }

  parsePrefix(level: Level, errors: Pinned<DeferredErrors> | null, flags: EFlags): Expr {
    switch (this.lexer.token) {
      case T.TOpenBracket:
        return P.pfxTOpenBracket(this, errors);
      case T.TOpenBrace:
        return P.pfxTOpenBrace(this, errors);
      case T.TLessThan:
        return P.pfxTLessThan(this, level, errors, flags);
      case T.TImport:
        return P.pfxTImport(this, level);
      case T.TOpenParen:
        return P.pfxTOpenParen(this, level, flags);
      case T.TPrivateIdentifier:
        return P.pfxTPrivateIdentifier(this, level);
      case T.TIdentifier:
        return P.pfxTIdentifier(this, level, flags);
      case T.TFalse:
        return P.pfxTFalse(this);
      case T.TTrue:
        return P.pfxTTrue(this);
      case T.TNull:
        return P.pfxTNull(this);
      case T.TThis:
        return P.pfxTThis(this);
      case T.TTemplateHead:
        return P.pfxTTemplateHead(this);
      case T.TNumericLiteral:
        return P.pfxTNumericLiteral(this);
      case T.TBigIntegerLiteral:
        return P.pfxTBigIntegerLiteral(this);
      case T.TStringLiteral:
      case T.TNoSubstitutionTemplateLiteral:
        return this.parseStringLiteral();
      case T.TSlashEquals:
      case T.TSlash:
        return P.pfxTSlash(this);
      case T.TVoid:
        return P.pfxTVoid(this);
      case T.TTypeof:
        return P.pfxTTypeof(this);
      case T.TDelete:
        return P.pfxTDelete(this);
      case T.TPlus:
        return P.pfxTPlus(this);
      case T.TMinus:
        return P.pfxTMinus(this);
      case T.TTilde:
        return P.pfxTTilde(this);
      case T.TExclamation:
        return P.pfxTExclamation(this);
      case T.TMinusMinus:
        return P.pfxTMinusMinus(this);
      case T.TPlusPlus:
        return P.pfxTPlusPlus(this);
      case T.TFunction:
        return P.pfxTFunction(this);
      case T.TClass:
        return P.pfxTClass(this);
      case T.TAt:
        return P.pfxTAt(this);
      case T.TNew:
        return P.pfxTNew(this, flags);
      case T.TSuper:
        return P.pfxTSuper(this, level);
      default:
        viaJsParserLexerError(() => this.lexer.unexpected());
        throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
    }
  }

  parseBinding(opts: boolean): Binding {
    if (!isSafeToRecurse(this.stackCheck)) throw new ThrownJsParserErrorError({ kind: ErrorKind.StackOverflow });
    const loc = this.lexer.loc();
    switch (this.lexer.token) {
      case T.TIdentifier: {
        const name = this.lexer.identifier;
        if (
          (this.fnOrArrowDataParse.allowAwait !== AwaitOrYield.AllowIdent && isText(name, "await")) ||
          (this.fnOrArrowDataParse.allowYield !== AwaitOrYield.AllowIdent && isText(name, "yield"))
        )
          pLog(this).addRangeError(this.source, this.lexer.range(), letters('Cannot use "yield" or "await" here.'));
        const ref_ = storeNameInRef(this, name);
        viaJsParserLexerError(() => this.lexer.next());
        return b(this, pinned(new AstBIdentifier(ref_)), loc);
      }
      case T.TOpenBracket:
        if (!opts) {
          viaJsParserLexerError(() => this.lexer.next());
          let isSingleLine = !this.lexer.hasNewlineBefore;
          const babyVec = pinned(new Vec<Pinned<ArrayBinding>>());
          let hasSpread: boolean = false;
          // "in" expressions are allowed
          const oldAllowIn = this.allowIn;
          this.allowIn = true;
          while ((this.lexer.token as T) !== T.TCloseBracket) {
            if ((this.lexer.token as T) === T.TComma) {
              babyVec.push(new ArrayBinding(new Binding(this.lexer.loc(), { kind: BKind.BMissing, value: new AstBMissing() }), null));
            } else {
              if ((this.lexer.token as T) === T.TDotDotDot) {
                viaJsParserLexerError(() => this.lexer.next());
                hasSpread = true;
                // This was a bug in the ES2015 spec that was fixed in ES2016
                // p.markSyntaxFeature(compat.NestedRestBinding, p.lexer.Range())
                if ((this.lexer.token as T) !== T.TIdentifier) {
                }
              }
              const binding = this.parseBinding(opts);
              let defaultValue: Expr | null = null;
              if (!hasSpread && (this.lexer.token as T) === T.TEquals) {
                viaJsParserLexerError(() => this.lexer.next());
                defaultValue = this.parseExpr(Level.Comma);
              }
              babyVec.push(new ArrayBinding(binding, defaultValue));
              // Commas after spread elements are not allowed
              if (hasSpread && (this.lexer.token as T) === T.TComma) {
                // TODO: add fmt to addRangeError
                pLog(this).addRangeError(this.source, this.lexer.range(), letters('Unexpected "," after rest pattern'));
                throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
              }
            }
            if ((this.lexer.token as T) !== T.TComma) break;
            if (this.lexer.hasNewlineBefore) isSingleLine = false;
            viaJsParserLexerError(() => this.lexer.next());
            if (this.lexer.hasNewlineBefore) isSingleLine = false;
          }
          this.allowIn = oldAllowIn;
          if (this.lexer.hasNewlineBefore) isSingleLine = false;
          viaJsParserLexerError(() => this.lexer.expect(T.TCloseBracket));
          return b(this, pinned(new BArray(babyVecIntoBumpSliceMut(babyVec), hasSpread, isSingleLine)), loc);
        }
        break;
      case T.TOpenBrace:
        if (!opts) {
          // p.markSyntaxFeature(compat.Destructuring, p.lexer.Range())
          viaJsParserLexerError(() => this.lexer.next());
          let isSingleLine = !this.lexer.hasNewlineBefore;
          const properties = pinned(new Vec<Pinned<AstBProperty>>());
          // "in" expressions are allowed
          const oldAllowIn = this.allowIn;
          this.allowIn = true;
          while ((this.lexer.token as T) !== T.TCloseBrace) {
            const property = pinned(this.parsePropertyBinding());
            const isSpread = (property.flags & (1 << AstProperty.IsSpread)) !== 0;
            properties.push(property);
            // Commas after spread elements are not allowed
            if (isSpread && (this.lexer.token as T) === T.TComma) {
              pLog(this).addRangeError(this.source, this.lexer.range(), letters('Unexpected "," after rest pattern'));
              throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
            }
            if ((this.lexer.token as T) !== T.TComma) break;
            if (this.lexer.hasNewlineBefore) isSingleLine = false;
            viaJsParserLexerError(() => this.lexer.next());
            if (this.lexer.hasNewlineBefore) isSingleLine = false;
          }
          this.allowIn = oldAllowIn;
          if (this.lexer.hasNewlineBefore) isSingleLine = false;
          const closeBraceLoc = this.lexer.loc();
          viaJsParserLexerError(() => this.lexer.expect(T.TCloseBrace));
          return b(this, pinned(new BObject(babyVecIntoBumpSliceMut(properties), isSingleLine, closeBraceLoc)), loc);
        }
        break;
    }
    viaJsParserLexerError(() => this.lexer.expect(T.TIdentifier));
    return new Binding(loc, { kind: BKind.BMissing, value: new AstBMissing() });
  }

  skipTypeScriptObjectType(): void {
    viaJsParserLexerError(() => this.lexer.expect(T.TOpenBrace));
    while (this.lexer.token !== T.TCloseBrace) {
      // "{ -readonly [K in keyof T]: T[K] }"
      // "{ +readonly [K in keyof T]: T[K] }"
      if ((this.lexer.token as T) === T.TPlus || (this.lexer.token as T) === T.TMinus) viaJsParserLexerError(() => this.lexer.next());
      // Skip over modifiers and the property identifier
      let foundKey: boolean = false;
      while (
        this.lexer.isIdentifierOrKeyword() ||
        (this.lexer.token as T) === T.TStringLiteral ||
        (this.lexer.token as T) === T.TNumericLiteral
      ) {
        viaJsParserLexerError(() => this.lexer.next());
        foundKey = true;
      }
      if ((this.lexer.token as T) === T.TOpenBracket) {
        // Index signature or computed property
        viaJsParserLexerError(() => this.lexer.next());
        this.skipTypeScriptTypeWithOpts(Level.Lowest, (1 << SkipTypeOptions.IsIndexSignature) & 255, null, false);
        // "{ [key: string]: number }"
        // "{ readonly [K in keyof T]: T[K] }"
        const token = this.lexer.token as T;
        if (token === T.TColon) {
          viaJsParserLexerError(() => this.lexer.next());
          this.skipTypeScriptType(Level.Lowest);
        } else if (token === T.TIn) {
          viaJsParserLexerError(() => this.lexer.next());
          this.skipTypeScriptType(Level.Lowest);
          if (this.lexer.isContextualKeyword(letters("as"))) {
            // "{ [K in keyof T as `get-${K}`]: T[K] }"
            viaJsParserLexerError(() => this.lexer.next());
            this.skipTypeScriptType(Level.Lowest);
          }
        }
        viaJsParserLexerError(() => this.lexer.expect(T.TCloseBracket));
        // "{ [K in keyof T]+?: T[K] }"
        // "{ [K in keyof T]-?: T[K] }"
        const token2 = this.lexer.token as T;
        if (token2 === T.TPlus || token2 === T.TMinus) viaJsParserLexerError(() => this.lexer.next());
        foundKey = true;
      }
      // "?" indicates an optional property
      // "!" indicates an initialization assertion
      if (foundKey && ((this.lexer.token as T) === T.TQuestion || (this.lexer.token as T) === T.TExclamation)) {
        viaJsParserLexerError(() => this.lexer.next());
      }
      // Type parameters come right after the optional mark
      this.skipTypeScriptTypeParameters(TYPE_PARAMETER_FLAG_ALLOW_CONST_MODIFIER);
      const token = this.lexer.token as T;
      if (token === T.TColon) {
        // Regular property
        if (!foundKey) viaJsParserLexerError(() => this.lexer.expect(T.TIdentifier));
        viaJsParserLexerError(() => this.lexer.next());
        this.skipTypeScriptType(Level.Lowest);
      } else if (token === T.TOpenParen) {
        // Method signature
        this.skipTypescriptFnArgs();
        if ((this.lexer.token as T) === T.TColon) {
          viaJsParserLexerError(() => this.lexer.next());
          this.skipTypescriptReturnType();
        }
      } else if (!foundKey) {
        viaJsParserLexerError(() => this.lexer.unexpected());
        throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
      }
      const token2 = this.lexer.token as T;
      if (token2 !== T.TCloseBrace) {
        if (token2 === T.TComma || token2 === T.TSemicolon) {
          viaJsParserLexerError(() => this.lexer.next());
        } else if (!this.lexer.hasNewlineBefore) {
          viaJsParserLexerError(() => this.lexer.unexpected());
          throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
        }
      }
    }
    viaJsParserLexerError(() => this.lexer.expect(T.TCloseBrace));
  }

  skipTypeScriptTypeParameters(flags: TypeParameterFlag): SkipTypeParameterResult {
    if (this.lexer.token !== T.TLessThan) return SkipTypeParameterResult.DidNotSkipAnything;
    let result = SkipTypeParameterResult.CouldBeTypeCast;
    viaJsParserLexerError(() => this.lexer.next());
    if ((this.lexer.token as T) === T.TGreaterThan && (flags & TYPE_PARAMETER_FLAG_ALLOW_EMPTY_TYPE_PARAMETERS) !== 0) {
      viaJsParserLexerError(() => this.lexer.next());
      return SkipTypeParameterResult.DefinitelyTypeParameters;
    }
    for (;;) {
      let hasIn: boolean = false;
      let hasOut: boolean = false;
      let expectIdentifier: boolean = true;
      let invalidModifierRange = RANGE_NONE;
      // Scan over a sequence of "in" and "out" modifiers (a.k.a. optional
      // variance annotations) as well as "const" modifiers
      for (;;) {
        if ((this.lexer.token as T) === T.TConst) {
          // Valid:
          //   "class Foo<const T> {}"
          // Invalid:
          //   "interface Foo<const T> {}"
          if (
            invalidModifierRange.len === 0 &&
            (flags & TYPE_PARAMETER_FLAG_ALLOW_CONST_MODIFIER) !== TYPE_PARAMETER_FLAG_ALLOW_CONST_MODIFIER
          )
            invalidModifierRange = this.lexer.range();
          result = SkipTypeParameterResult.DefinitelyTypeParameters;
          viaJsParserLexerError(() => this.lexer.next());
          expectIdentifier = true;
          continue;
        }
        if ((this.lexer.token as T) === T.TIn) {
          // Valid:
          //   "type Foo<in T> = T"
          // Invalid:
          //   "type Foo<in in T> = T"
          //   "type Foo<out in T> = T"
          if (
            invalidModifierRange.len === 0 &&
            ((flags & TYPE_PARAMETER_FLAG_ALLOW_IN_OUT_VARIANCE_ANNOTATIONS) !== TYPE_PARAMETER_FLAG_ALLOW_IN_OUT_VARIANCE_ANNOTATIONS ||
              hasIn ||
              hasOut)
          )
            invalidModifierRange = this.lexer.range();
          viaJsParserLexerError(() => this.lexer.next());
          hasIn = true;
          expectIdentifier = true;
          continue;
        }
        if (this.lexer.isContextualKeyword(letters("out"))) {
          const r = this.lexer.range();
          // Valid:
          //   "type Foo<out T> = T"
          // Invalid:
          //   "type Foo<out out T> = T"
          //   "type Foo<in out T> = T"
          if (
            invalidModifierRange.len === 0 &&
            (flags & TYPE_PARAMETER_FLAG_ALLOW_IN_OUT_VARIANCE_ANNOTATIONS) !== TYPE_PARAMETER_FLAG_ALLOW_IN_OUT_VARIANCE_ANNOTATIONS
          )
            invalidModifierRange = r;
          viaJsParserLexerError(() => this.lexer.next());
          // Valid:
          //   "type Foo<out T> = T"
          //   "type Foo<out out> = T"
          //   "type Foo<out out, T> = T"
          //   "type Foo<out out = T> = T"
          //   "type Foo<out out extends T> = T"
          // Invalid:
          //   "type Foo<out out in T> = T"
          //   "type Foo<out out T> = T"
          if (invalidModifierRange.len === 0 && hasOut && ((this.lexer.token as T) === T.TIn || (this.lexer.token as T) === T.TIdentifier))
            invalidModifierRange = r;
          hasOut = true;
          expectIdentifier = false;
          continue;
        }
        break;
      }
      // Only report an error for the first invalid modifier
      if (invalidModifierRange.len > 0) {
        pLog(this).addRangeErrorFmt(
          this.source,
          invalidModifierRange,
          `The modifier "${asUtf8(this.source.textForRange(invalidModifierRange))}" is not valid here`,
        );
      }
      // expectIdentifier => Mandatory identifier (e.g. after "type Foo <in ___")
      // !expectIdentifier => Optional identifier (e.g. after "type Foo <out ___" since "out" may be the identifier)
      if (expectIdentifier || (this.lexer.token as T) === T.TIdentifier) viaJsParserLexerError(() => this.lexer.expect(T.TIdentifier));
      // "class Foo<T extends number> {}"
      if ((this.lexer.token as T) === T.TExtends) {
        result = SkipTypeParameterResult.DefinitelyTypeParameters;
        viaJsParserLexerError(() => this.lexer.next());
        this.skipTypeScriptType(Level.Lowest);
      }
      // "class Foo<T = void> {}"
      if ((this.lexer.token as T) === T.TEquals) {
        result = SkipTypeParameterResult.DefinitelyTypeParameters;
        viaJsParserLexerError(() => this.lexer.next());
        this.skipTypeScriptType(Level.Lowest);
      }
      if ((this.lexer.token as T) !== T.TComma) break;
      viaJsParserLexerError(() => this.lexer.next());
      if ((this.lexer.token as T) === T.TGreaterThan) {
        result = SkipTypeParameterResult.DefinitelyTypeParameters;
        break;
      }
    }
    viaJsParserLexerError(() => this.lexer.expectGreaterThan(false));
    return result;
  }

  parsePropertyBinding(): AstBProperty {
    // Every match arm below assigns `key` (or `return`s) before any read.
    let isComputed: boolean = false;
    let key: Expr;
    switch (this.lexer.token) {
      case T.TDotDotDot: {
        viaJsParserLexerError(() => this.lexer.next());
        const identRef = storeNameInRef(this, this.lexer.identifier);
        const value = b(this, pinned(new AstBIdentifier(identRef)), this.lexer.loc());
        viaJsParserLexerError(() => this.lexer.expect(T.TIdentifier));
        const key = newExpr(this, new AstEMissing(), this.lexer.loc(), ownIntoDataStore);
        const flags = (1 << AstProperty.IsSpread) & 255;
        return new AstBProperty(flags, key, value, /* defaultValue */ null);
      }
      case T.TNumericLiteral:
        key = newExpr(this, newNumber(this.lexer.number), this.lexer.loc(), numberIntoDataStore);
        // check for legacy octal literal
        viaJsParserLexerError(() => this.lexer.next());
        break;
      case T.TStringLiteral:
        key = this.parseStringLiteral();
        break;
      case T.TBigIntegerLiteral:
        key = newExpr(this, pinned(new BigInt(this.lexer.identifier)), this.lexer.loc(), ownIntoDataStore);
        // p.markSyntaxFeature(compat.BigInt, p.lexer.Range())
        viaJsParserLexerError(() => this.lexer.next());
        break;
      case T.TOpenBracket:
        isComputed = true;
        viaJsParserLexerError(() => this.lexer.next());
        key = this.parseExpr(Level.Comma);
        viaJsParserLexerError(() => this.lexer.expect(T.TCloseBracket));
        break;
      default: {
        const name = this.lexer.identifier;
        const loc = this.lexer.loc();
        if (!this.lexer.isIdentifierOrKeyword()) viaJsParserLexerError(() => this.lexer.expect(T.TIdentifier));
        viaJsParserLexerError(() => this.lexer.next());
        key = newExpr(
          this,
          pinned(
            new EString(
              /* data */ name,
              /* next */ null,
              /* end */ null,
              /* ropeLen */ 0,
              /* preferTemplate */ false,
              /* isUtf16 */ false,
              /* tomlDatetime */ null,
            ),
          ),
          loc,
          ownIntoDataStore,
        );
        if ((this.lexer.token as T) !== T.TColon && (this.lexer.token as T) !== T.TOpenParen) {
          const ref_ = storeNameInRef(this, name);
          const value = b(this, pinned(new AstBIdentifier(ref_)), loc);
          let defaultValue: Expr | null = null;
          if ((this.lexer.token as T) === T.TEquals) {
            viaJsParserLexerError(() => this.lexer.next());
            defaultValue = this.parseExpr(Level.Comma);
          }
          return new AstBProperty(/* flags */ PROPERTY_NONE, key, value, defaultValue);
        }
      }
    }
    viaJsParserLexerError(() => this.lexer.expect(T.TColon));
    const value = this.parseBinding(false);
    let defaultValue: Expr | null = null;
    if ((this.lexer.token as T) === T.TEquals) {
      viaJsParserLexerError(() => this.lexer.next());
      defaultValue = this.parseExpr(Level.Comma);
    }
    return new AstBProperty(isComputed ? (1 << AstProperty.IsComputed) & 255 : PROPERTY_NONE, key, value, defaultValue);
  }

  parseAndDeclareDecls(kind: AstSymbolKind, opts: Pinned<ParseStatementOptions>): Vec<Pinned<Decl>> {
    const decls = pinned(new Vec<Pinned<Decl>>(64));
    for (;;) {
      // Forbid "let let" and "const let" but not "var let"
      if (
        (kind === AstSymbolKind.Other || (kind as AstSymbolKind) === AstSymbolKind.Constant) &&
        this.lexer.isContextualKeyword(letters("let"))
      )
        pLog(this).addRangeError(this.source, this.lexer.range(), letters('Cannot use "let" as an identifier here'));
      let value: Expr | null = null;
      let local = this.parseBinding(opts.isUsingStatement);
      try {
        const ref = new Ref<Binding>(local);
        try {
          declareBinding(this, kind, ref, opts);
        } finally {
          local = ref.value;
        }
      } catch (e) {
        if (!(e instanceof ThrownJsParserErrorError)) throw e;
        unreachable();
      }
      // Skip over types
      if (this.typescript) {
        // "let foo!"
        const isDefiniteAssignmentAssertion = this.lexer.token === T.TExclamation && !this.lexer.hasNewlineBefore;
        if (isDefiniteAssignmentAssertion) viaJsParserLexerError(() => this.lexer.next());
        // "let foo: number"
        if (isDefiniteAssignmentAssertion || this.lexer.token === T.TColon) {
          viaJsParserLexerError(() => this.lexer.expect(T.TColon));
          this.skipTypeScriptType(Level.Lowest);
        }
      }
      if (this.lexer.token === T.TEquals) {
        viaJsParserLexerError(() => this.lexer.next());
        value = this.parseExpr(Level.Comma);
      }
      decls.push(new Decl(local, value));
      if (this.lexer.token !== T.TComma) break;
      viaJsParserLexerError(() => this.lexer.next());
    }
    return vecFromArenaSlice2(decls.all());
  }

  skipTypeScriptTypeStmt(opts: Pinned<ParseStatementOptions>): void {
    if (opts.isExport) {
      const token = this.lexer.token;
      if (token === T.TOpenBrace) {
        // "export type {foo}"
        // "export type {foo} from 'bar'"
        this.parseExportClause();
        if (this.lexer.isContextualKeyword(letters("from"))) {
          viaJsParserLexerError(() => this.lexer.next());
          this.parsePath();
        }
        viaJsParserLexerError(() => this.lexer.expectOrInsertSemicolon());
        return;
      }
      if (token === T.TAsterisk) {
        // https://github.com/microsoft/TypeScript/pull/52217
        // - export type * as Foo from 'bar';
        // - export type Foo from 'bar';
        viaJsParserLexerError(() => this.lexer.next());
        if (this.lexer.isContextualKeyword(letters("as"))) {
          // "export type * as ns from 'path'"
          viaJsParserLexerError(() => this.lexer.next());
          this.parseClauseAlias(letters("export"));
          viaJsParserLexerError(() => this.lexer.next());
        }
        viaJsParserLexerError(() => this.lexer.expectContextualKeyword(letters("from")));
        this.parsePath();
        viaJsParserLexerError(() => this.lexer.expectOrInsertSemicolon());
        return;
      }
    }
    const name = this.lexer.identifier;
    viaJsParserLexerError(() => this.lexer.expect(T.TIdentifier));
    if (statementScopeIsModule(opts.scope)) this.localTypeNames.put<typeof OfBytes3>(name, true);
    this.skipTypeScriptTypeParameters(
      TYPE_PARAMETER_FLAG_ALLOW_IN_OUT_VARIANCE_ANNOTATIONS | TYPE_PARAMETER_FLAG_ALLOW_EMPTY_TYPE_PARAMETERS,
    );
    viaJsParserLexerError(() => this.lexer.expect(T.TEquals));
    this.skipTypeScriptType(Level.Lowest);
    viaJsParserLexerError(() => this.lexer.expectOrInsertSemicolon());
  }

  parsePath(): ParsedPath {
    const pathText: Pinned<EString> = viaJsParserLexerError(() => this.lexer.toUtf8EString());
    let path: ParsedPath = new ParsedPath(
      this.lexer.loc(),
      detachLifetime(pathText.slice8()),
      /* isMacro */ false,
      /* importTag */ Tag.None,
      /* loader */ null,
    );
    if (this.lexer.token === T.TNoSubstitutionTemplateLiteral) viaJsParserLexerError(() => this.lexer.next());
    else viaJsParserLexerError(() => this.lexer.expect(T.TStringLiteral));
    if (!this.lexer.hasNewlineBefore && (this.lexer.isContextualKeyword(letters("assert")) || this.lexer.token === T.TWith)) {
      // Import Assertions are deprecated.
      // Import Attributes are the new way to do this.
      // But some code may still use "assert"
      // We support both and treat them identically.
      // Once Prettier & TypeScript support import attributes, we will add runtime support
      viaJsParserLexerError(() => this.lexer.next());
      viaJsParserLexerError(() => this.lexer.expect(T.TOpenBrace));
      let hasSeenEmbedTrue: boolean = false;
      while (this.lexer.token !== T.TCloseBrace) {
        let supportedAttribute: SupportedAttribute | null;
        block: {
          // Parse the key
          if (this.lexer.isIdentifierOrKeyword()) {
            if (isText(this.lexer.identifier, "type")) {
              supportedAttribute = SupportedAttribute.Type;
              break block;
            }
            if (isText(this.lexer.identifier, "embed")) {
              supportedAttribute = SupportedAttribute.Embed;
              break block;
            }
            if (isText(this.lexer.identifier, "bunBakeGraph")) {
              supportedAttribute = SupportedAttribute.BunBakeGraph;
              break block;
            }
          } else if (this.lexer.token === T.TStringLiteral) {
            const estr: Pinned<EString> = viaJsParserLexerError(() => this.lexer.toUtf8EString());
            const stringLiteralText: Bytes = estr.slice8();
            if (isText(stringLiteralText, "type")) {
              supportedAttribute = SupportedAttribute.Type;
              break block;
            }
            if (isText(stringLiteralText, "embed")) {
              supportedAttribute = SupportedAttribute.Embed;
              break block;
            }
            if (isText(stringLiteralText, "bunBakeGraph")) {
              supportedAttribute = SupportedAttribute.BunBakeGraph;
              break block;
            }
          } else {
            viaJsParserLexerError(() => this.lexer.expect(T.TIdentifier));
          }
          supportedAttribute = null;
          break block;
        }
        viaJsParserLexerError(() => this.lexer.next());
        viaJsParserLexerError(() => this.lexer.expect(T.TColon));
        viaJsParserLexerError(() => this.lexer.expect(T.TStringLiteral));
        const estr: Pinned<EString> = viaJsParserLexerError(() => this.lexer.toUtf8EString());
        const stringLiteralText = estr.slice8();
        if (supportedAttribute !== null) {
          switch (supportedAttribute) {
            case SupportedAttribute.Type:
              // unknown loader; consider erroring
              if (isText(stringLiteralText, "macro")) {
                path = path.withIsMacro(true);
              } else {
                const loader = loaderFromString(stringLiteralText);
                if (loader !== null) {
                  path = path.withLoader(loader);
                  if (loader === Loader.Sqlite && hasSeenEmbedTrue) path = path.withLoader(Loader.SqliteEmbedded);
                }
              }
              break;
            case SupportedAttribute.Embed:
              if (isText(stringLiteralText, "true")) {
                hasSeenEmbedTrue = true;
                if (path.loader === Loader.Sqlite) path = path.withLoader(Loader.SqliteEmbedded);
              }
              break;
            default:
              if (isText(stringLiteralText, "ssr")) {
                path = path.withImportTag(Tag.BakeResolveToSsrGraph);
              } else {
                const r = this.lexer.range();
                viaJsParserLexerError(() => addRangeError(this.lexer, r, "'bunBakeGraph' can only be set to 'ssr'"));
              }
              break;
          }
        }
        if (this.lexer.token !== T.TComma) break;
        viaJsParserLexerError(() => this.lexer.next());
      }
      viaJsParserLexerError(() => this.lexer.expect(T.TCloseBrace));
    }
    return path;
  }

  skipTypeScriptInterfaceStmt(opts: Pinned<ParseStatementOptions>): void {
    const name = this.lexer.identifier;
    viaJsParserLexerError(() => this.lexer.expect(T.TIdentifier));
    if (statementScopeIsModule(opts.scope)) this.localTypeNames.put<typeof OfBytes3>(name, true);
    this.skipTypeScriptTypeParameters(
      TYPE_PARAMETER_FLAG_ALLOW_IN_OUT_VARIANCE_ANNOTATIONS | TYPE_PARAMETER_FLAG_ALLOW_EMPTY_TYPE_PARAMETERS,
    );
    if (this.lexer.token === T.TExtends) {
      viaJsParserLexerError(() => this.lexer.next());
      for (;;) {
        this.skipTypeScriptType(Level.Lowest);
        if ((this.lexer.token as T) !== T.TComma) break;
        viaJsParserLexerError(() => this.lexer.next());
      }
    }
    if (this.lexer.isContextualKeyword(letters("implements"))) {
      viaJsParserLexerError(() => this.lexer.next());
      for (;;) {
        this.skipTypeScriptType(Level.Lowest);
        if (this.lexer.token !== T.TComma) break;
        viaJsParserLexerError(() => this.lexer.next());
      }
    }
    this.skipTypeScriptObjectType();
  }

  skipTypeScriptTypeArguments<IS_INSIDE_JSX_ELEMENT extends Exact<boolean>, IS_PARSE_TYPE_ARGUMENTS_IN_EXPRESSION extends Exact<boolean>>(
    isParseTypeArgumentsInExpression: IS_PARSE_TYPE_ARGUMENTS_IN_EXPRESSION,
    isInsideJsxElement: IS_INSIDE_JSX_ELEMENT,
  ): boolean {
    const token = this.lexer.token;
    if (!(token === T.TLessThan || token === T.TLessThanEquals || token === T.TLessThanLessThan || token === T.TLessThanLessThanEquals))
      return false;
    viaJsParserLexerError(() => this.lexer.expectLessThan());
    for (;;) {
      this.skipTypeScriptType(Level.Lowest);
      if (this.lexer.token !== T.TComma) break;
      viaJsParserLexerError(() => this.lexer.next());
    }
    // This type argument list must end with a ">"
    if (!isParseTypeArgumentsInExpression) {
      // Normally TypeScript allows any token starting with ">". For example,
      // "Array<Array<number>>()" is a type argument list even though there's
      // a ">>" token, because ">>" starts with ">".
      viaJsParserLexerError(() => this.lexer.expectGreaterThan(isInsideJsxElement));
    } else if (isInsideJsxElement) {
      // However, when emulating the TypeScript compiler's
      // "parseTypeArgumentsInExpression" function, only the ">" token
      // itself is allowed. For example, "x < y >= z" is not a type argument
      // list. Nested type arguments ("Array<Array<number>>()") still work
      // because the inner list is in a type context and already stripped one
      // ">" from the ">>" before we see the outer closer here.
      viaJsParserLexerError(() => this.lexer.expectInsideJsxElement(T.TGreaterThan));
    } else {
      viaJsParserLexerError(() => this.lexer.expect(T.TGreaterThan));
    }
    return true;
  }

  lexerBacktrackerBool(func: (a: P<TYPESCRIPT_, SCAN_ONLY>) => boolean): boolean {
    // The Lexer
    // holds `&mut Log`, so backtracking goes through a POD `LexerSnapshot` + `restore()`.
    const oldLexer = this.lexer.snapshot();
    const oldLogDisabled = this.lexer.isLogDisabled;
    this.lexer.isLogDisabled = true;
    let backtrack: boolean = false;
    let exhausted: JsParserErrorError | null = null;
    const result = caught(() => func(this), ThrownJsParserErrorError);
    if (!!(result instanceof ThrownJsParserErrorError)) {
      const err = result.error;
      backtrack = true;
      if (err.kind === ErrorKind.StackOverflow || err.kind === ErrorKind.Alloc) exhausted = err as JsParserErrorError | null;
    }
    if (backtrack) this.lexer.restore(oldLexer);
    this.lexer.isLogDisabled = oldLogDisabled;
    if (exhausted !== null) throw new ThrownJsParserErrorError(exhausted);
    return !backtrack;
  }

  lexerBacktrackerBool_2(func: (a: P<TYPESCRIPT_, SCAN_ONLY>) => void): boolean {
    // The Lexer
    // holds `&mut Log`, so backtracking goes through a POD `LexerSnapshot` + `restore()`.
    const oldLexer = this.lexer.snapshot();
    const oldLogDisabled = this.lexer.isLogDisabled;
    this.lexer.isLogDisabled = true;
    let backtrack: boolean = false;
    let exhausted: JsParserErrorError | null = null;
    const result = failureOf(() => func(this), ThrownJsParserErrorError);
    if (!!(result instanceof ThrownJsParserErrorError)) {
      const err = result.error;
      backtrack = true;
      if (err.kind === ErrorKind.StackOverflow || err.kind === ErrorKind.Alloc) exhausted = err as JsParserErrorError | null;
    }
    if (backtrack) this.lexer.restore(oldLexer);
    this.lexer.isLogDisabled = oldLogDisabled;
    if (exhausted !== null) throw new ThrownJsParserErrorError(exhausted);
    return !backtrack;
  }

  /**
   * What the string literal statement at `loc`, a member of a directive prologue, becomes:
   * an `S.Directive`, or an `S.Empty` when it is dropped. `null` leaves it as it is.
   * `isPrologue` is false for the string that `keepDirectives` keeps at the start of a
   * list that has no prologue: it does not make the code strict.
   */
  directiveData(loc: Loc, string_: Pinned<EString>, isPrologue: boolean): AstStmtData | null {
    "use cold";
    const source = this.source;
    const dropped: AstStmtData | null = { kind: AstStmtDataKind.SEmpty, value: new SEmpty() };
    const isUseStrict = isPrologue && isUseStrictToken(source.getContents(), loc);
    if (isUseStrict) markUseStrict(this.currentScope);
    let value: Bytes;
    if (this.options.keepDirectives) {
      // The text is kept as written because an escape makes it a different directive.
      value = stringTokenText(source.getContents(), loc);
    } else {
      if (!isUseStrict && string_.eqlComptime(letters("use strict"))) {
        // `"use\x20strict"` has the value of a Use Strict Directive but is not one, and
        // the printer writes the value. As the last statement of a REPL line it stays a
        // string expression, which is the result of the line.
        if (this.options.replMode && storeRefEq(this.currentScope, this.moduleScope) && this.lexer.token === T.TEndOfFile) return null;
        // In the REPL the directive stays a string
        // statement so it evaluates as the result,
        // like node ('use asm' prints 'use asm').
        return dropped;
      }
      if (string_.eqlComptime(letters("use asm")) && !this.options.replMode) return dropped;
      value = string_.string();
    }
    const directive = new Directive(value);
    return Stmt.alloc(directive, loc).data;
  }

  lexerBacktrackerResult(func: (a: P<TYPESCRIPT_, SCAN_ONLY>) => SkipTypeParameterResult): SkipTypeParameterResult {
    const oldLexer = this.lexer.snapshot();
    const oldLogDisabled = this.lexer.isLogDisabled;
    this.lexer.isLogDisabled = true;
    let backtrack: boolean = false;
    let exhausted: JsParserErrorError | null = null;
    const r = caught(() => func(this), ThrownJsParserErrorError);
    let result2: SkipTypeParameterResult;
    if (!(r instanceof ThrownJsParserErrorError)) {
      result2 = r;
    } else {
      const err = r.error;
      backtrack = true;
      if (err.kind === ErrorKind.StackOverflow || err.kind === ErrorKind.Alloc) exhausted = err as JsParserErrorError | null;
      result2 = SkipTypeParameterResult.DidNotSkipAnything;
    }
    if (backtrack) this.lexer.restore(oldLexer);
    this.lexer.isLogDisabled = oldLogDisabled;
    if (exhausted !== null) throw new ThrownJsParserErrorError(exhausted);
    return result2;
  }

  parseStmtsUpTo(eend: T, opts: Pinned<ParseStatementOptions>): Vec<Stmt> {
    const opts2 = pinned(opts.copy());
    const stmts = this.stmtsBeingParsed;
    const first = stmts.length;
    // An attempt that has failed leaves statements behind.
    let end = first;
    let returnWithoutSemicolonStart: i32 = -1;
    opts2.lexicalDecl = LexicalDecl.AllowAll;
    const isPrologue = opts2.allowDirectivePrologue;
    opts2.allowDirectivePrologue = false;
    // `keepDirectives` keeps the string that starts any list of statements, as it is written.
    let isDirectivePrologue: boolean = isPrologue || this.options.keepDirectives;
    for (;;) {
      for (const comment of this.lexer.commentsToPreserveBefore.all()) {
        const loc = this.lexer.loc();
        stmts.length = end++;
        stmts.push(pS(this, new Comment(comment.text), loc));
      }
      this.lexer.commentsToPreserveBefore.length = 0;
      if (this.lexer.token === eend) break;
      const currentOpts = pinned(opts2.copy());
      let stmt = parseStmt(this, currentOpts);
      // Skip TypeScript types entirely
      if (this.typescript) {
        if (stmt.data.kind === AstStmtDataKind.STypeScript) continue;
      }
      let skip: boolean = (stmt.data as AstStmtData).kind === AstStmtDataKind.SEmpty;
      // Parse one or more directives at the beginning
      if (isDirectivePrologue) {
        isDirectivePrologue = false;
        const data = stmt.data as AstStmtData;
        if (data.kind === AstStmtDataKind.SExpr) {
          const expr = data.value;
          const data2 = storeRefAsPtr<Pinned<SExpr>>(expr)!.value.data;
          if (data2.kind === AstExprDataKind.EString) {
            const str_ = data2.value;
            if (!storeRefAsPtr<Pinned<EString>>(str_)!.preferTemplate && storeRefAsPtr<Pinned<SExpr>>(expr)!.value.loc === stmt.loc) {
              // A directive is a string literal token that starts the statement:
              // `("use strict")` and a template literal end the prologue.
              isDirectivePrologue = true;
              const data = this.directiveData(stmt.loc, storeRefAsPtr<Pinned<EString>>(str_)!, isPrologue);
              if (data !== null) {
                skip = data.kind === AstStmtDataKind.SEmpty;
                stmt = stmt.withData(data);
              }
            }
          }
        }
      }
      if (!skip) {
        stmts.length = end++;
        stmts.push(stmt);
      }
      // Warn about ASI and return statements. Here's an example of code with
      // this problem: https://github.com/rollup/rollup/issues/3729
      if (!this.options.suppressWarningsAboutWeirdCode) {
        let needsCheck: boolean = true;
        const data = stmt.data;
        if (data.kind === AstStmtDataKind.SReturn) {
          const ret = data.value;
          if (storeRefAsPtr<Pinned<Return>>(ret)!.value === null && !this.latestReturnHadSemicolon) {
            returnWithoutSemicolonStart = stmt.loc;
            needsCheck = false;
          }
        }
        if (needsCheck && returnWithoutSemicolonStart !== -1) {
          if (stmt.data.kind === AstStmtDataKind.SExpr)
            pLog(this).addWarning(this.source, (returnWithoutSemicolonStart + 6) | 0, THE_FOLLOWING_EXPRESSION);
          returnWithoutSemicolonStart = -1;
        }
      }
    }
    stmts.length = first;
    return end === first ? new Vec<Stmt>() : vecOf<Stmt>(exactCopy(subarray(stmts.room, first, end)));
  }

  skipTypeScriptConstraintOfInferTypeWithBacktracking(flags: u8): boolean {
    viaJsParserLexerError(() => this.lexer.expect(T.TExtends));
    this.skipTypeScriptTypeWithOpts(Level.Prefix, (1 << SkipTypeOptions.DisallowConditionalTypes) & 255, null, false);
    if ((flags & (1 << SkipTypeOptions.DisallowConditionalTypes)) === 0 && this.lexer.token === T.TQuestion) {
      throw new ThrownJsParserErrorError({ kind: ErrorKind.Backtrack });
    }
    return true;
  }

  /**
   * Whether the ":" after a parenthesized expression that sits between the
   * "?" and ":" of a conditional starts an arrow function return type. The
   * TypeScript compiler parses the whole arrow function and keeps it only
   * when another ":" follows its body:
   *
   *   x = a ? (b) : c => d;      // "(b)" is an expression, ":" pairs with "?"
   *   y = a ? (b) : c => d : e;  // "(b) : c => d" is an arrow function
   *
   * The body is parsed here and thrown away, then parsed again by the
   * caller when this returns true. Parsing an expression mutates parser
   * state, so the whole parser is restored from a snapshot. The current
   * scope is the arrow's `FunctionArgs` scope; no arguments are declared so
   * that its members stay untouched. The outcome is memoized by the offset
   * of the ":" in `tsConditionalArrowAttempts`, so the real parse does not
   * repeat the attempts nested inside the body.
   */
  isTypeScriptArrowReturnTypeAfterQuestionAndBeforeColon(arrowData: Pinned<FnOrArrowDataParse>): boolean {
    const memoKey = this.lexer.start >>> 0;
    const i = searchBy(this.tsConditionalArrowAttempts.all(), x => {
      return orderOf(x >>> 1, memoKey);
    });
    if (!(i instanceof ThrownUsize)) return (this.tsConditionalArrowAttempts.room[i] & 1) === 1;
    const snapshot = pinned(parserSnapshot(this));
    this.lexer.isLogDisabled = true;
    // Metadata looks up type names, which adds unbound symbols to the module scope.
    const emitDecoratorMetadata = this.options.features.emitDecoratorMetadata;
    this.options.features.emitDecoratorMetadata = false;
    const data = pinned(arrowData.clone());
    let result: true | ThrownJsParserErrorError;
    try {
      viaJsParserLexerError(() => this.lexer.expect(T.TColon));
      this.skipTypescriptReturnType();
      pinned(this.parseArrowBody([], data));
      // The ":" that pairs with the "?"
      viaJsParserLexerError(() => this.lexer.expect(T.TColon));
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownJsParserErrorError)) throw e;
      result = e;
    }
    restoreParserSnapshot(this, snapshot);
    this.options.features.emitDecoratorMetadata = emitDecoratorMetadata;
    let isArrowFn: boolean;
    if (!(result instanceof ThrownJsParserErrorError)) {
      isArrowFn = true;
    } else {
      if (
        result instanceof ThrownJsParserErrorError &&
        (result.error.kind === ErrorKind.StackOverflow || result.error.kind === ErrorKind.Alloc)
      ) {
        const err: JsParserErrorError = result.error;
        // Stack and memory exhaustion are not properties of the attempt
        throw new ThrownJsParserErrorError(err);
      }
      isArrowFn = false;
    }
    // Re-search for the insertion point: attempts nested inside this one may
    // have added entries of their own.
    const insertAt = searchBy(this.tsConditionalArrowAttempts.all(), x => {
      return orderOf(x >>> 1, memoKey);
    });
    if (insertAt instanceof ThrownUsize) {
      const insertAt2 = insertAt.error;
      this.tsConditionalArrowAttempts.insert(insertAt2, ((memoKey << 1) | bitOf(isArrowFn)) >>> 0);
    }
    return isArrowFn;
  }

  /**
   * One-token lookahead: advance past the current token, evaluate `pred`,
   * then unconditionally restore the lexer (including `isLogDisabled`).
   */
  nextTokenMatches(pred: (a: P<TYPESCRIPT_, SCAN_ONLY>) => boolean): boolean {
    "use inline";
    const oldLexer = this.lexer.snapshot();
    this.lexer.isLogDisabled = true;
    const result = !(failureOf(() => this.lexer.next(), ThrownJsParserLexerError) instanceof ThrownJsParserLexerError) && pred(this);
    this.lexer.restore(oldLexer);
    return result;
  }

  checkForArrowAfterTheCurrentToken(): boolean {
    "use inline";
    return this.nextTokenMatches(p => p.lexer.token === T.TEqualsGreaterThan);
  }

  /**
   * This parses an expression. This assumes we've already parsed the "async"
   * keyword and are currently looking at the following token.
   */
  parseAsyncPrefixExpr(asyncRange: Range, level: Level, flags: EFlags): Expr {
    const starts = this.startsForParseOnly;
    if (starts !== null) starts.asyncArrowParameters.insert(asyncRange.loc, this.lexer.loc());
    // "async function() {}"
    if (!this.lexer.hasNewlineBefore && this.lexer.token === T.TFunction) return this.parseFnExpr(asyncRange.loc, true);
    // Check the precedence level to avoid parsing an arrow function in
    // "new async () => {}". This also avoids parsing "new async()" as
    // "new (async())()" instead.
    if (!this.lexer.hasNewlineBefore && levelLt(level, Level.Member)) {
      switch (this.lexer.token) {
        case T.TEqualsGreaterThan:
          // "async => {}"
          if (levelLte(level, Level.Assign)) {
            const asyncRef = storeNameInRef(this, letters("async"));
            const argBinding = b(this, pinned(new AstBIdentifier(asyncRef)), asyncRange.loc);
            const args = allocSliceFillWith(
              1,
              (given): Pinned<Arg> =>
                new Arg(/* tsDecorators */ [], argBinding, /* default_ */ null, /* isTypescriptCtorField */ false, {
                  kind: MetadataKind.MNone,
                }),
            );
            unfailing(() => pushScopeForParsePass(this, AstScopeKind.FunctionArgs, asyncRange.loc), ThrownJsParserErrorError);
            const data = pinned(
              new FnOrArrowDataParse(
                asyncRange.loc,
                /* allowAwait */ AwaitOrYield.AllowIdent,
                /* allowYield */ AwaitOrYield.AllowIdent,
                /* allowSuperCall */ false,
                /* allowSuperProperty */ false,
                /* isTopLevel */ false,
                /* isConstructor */ false,
                /* isTypescriptDeclare */ false,
                /* hasArgumentDecorators */ false,
                /* hasDecorators */ false,
                /* isReturnDisallowed */ false,
                /* isThisDisallowed */ false,
                DeferredArrowArgErrors.default(),
                /* trackArrowArgErrors */ false,
                /* allowMissingBodyForTypeScript */ false,
                /* allowTsDecorators */ false,
              ),
            );
            const arrowBody = pinned(this.parseArrowBody(args, data));
            popScope(this);
            return newExpr(this, arrowBody, asyncRange.loc, ownIntoDataStore);
          }
          break;
        case T.TIdentifier:
          // "async x => {}"
          if (levelLte(level, Level.Assign)) {
            // p.markLoweredSyntaxFeature();
            // In TypeScript, "async <ident>" not followed by "=>" treats "async" as
            // a plain identifier (e.g. "async as T"), matching tsc's two-token
            // lookahead in isUnParenthesizedAsyncArrowFunctionWorker (TypeScript#8444).
            const isArrowFn = !this.typescript || this.checkForArrowAfterTheCurrentToken();
            if (isArrowFn) {
              const ref_ = storeNameInRef(this, this.lexer.identifier);
              const argLoc = this.lexer.loc();
              const argBinding = b(this, pinned(new AstBIdentifier(ref_)), argLoc);
              const args = allocSliceFillWith(
                1,
                (given: usize): Pinned<Arg> =>
                  new Arg(/* tsDecorators */ [], argBinding, /* default_ */ null, /* isTypescriptCtorField */ false, {
                    kind: MetadataKind.MNone,
                  }),
              );
              viaJsParserLexerError(() => this.lexer.next());
              pushScopeForParsePass(this, AstScopeKind.FunctionArgs, asyncRange.loc);
              const data = pinned(
                new FnOrArrowDataParse(
                  args[0].binding.loc,
                  /* allowAwait */ AwaitOrYield.AllowExpr,
                  /* allowYield */ AwaitOrYield.AllowIdent,
                  /* allowSuperCall */ false,
                  /* allowSuperProperty */ false,
                  /* isTopLevel */ false,
                  /* isConstructor */ false,
                  /* isTypescriptDeclare */ false,
                  /* hasArgumentDecorators */ false,
                  /* hasDecorators */ false,
                  /* isReturnDisallowed */ false,
                  /* isThisDisallowed */ false,
                  DeferredArrowArgErrors.default(),
                  /* trackArrowArgErrors */ false,
                  /* allowMissingBodyForTypeScript */ false,
                  /* allowTsDecorators */ false,
                ),
              );
              // Pop the scope on the error path too.
              const body = caught((): Pinned<Arrow> => this.parseArrowBody(args, data), ThrownJsParserErrorError);
              if (body instanceof ThrownJsParserErrorError) {
                const e = body.error;
                popScope(this);
                throw new ThrownJsParserErrorError(e);
              }
              body.isAsync = true;
              popScope(this);
              return newExpr(this, body, asyncRange.loc, ownIntoDataStore);
            }
          }
          break;
        case T.TOpenParen:
          // "async()"
          // "async () => {}"
          viaJsParserLexerError(() => this.lexer.next());
          return this.parseParenExpr(asyncRange.loc, level, new ParenExprOpts(true, false, flags === EFlags.AfterQuestionAndBeforeColon));
        case T.TLessThan:
          // "async<T>()"
          // "async <T>() => {}"
          if (this.typescript && (!isJsxEnabled(this) || isTsArrowFnJsx(this))) {
            const result = this.trySkipTypeScriptTypeParametersThenOpenParenWithBacktracking();
            if (result !== SkipTypeParameterResult.DidNotSkipAnything) {
              viaJsParserLexerError(() => this.lexer.next());
              return this.parseParenExpr(
                asyncRange.loc,
                level,
                new ParenExprOpts(true, (result as SkipTypeParameterResult) === SkipTypeParameterResult.DefinitelyTypeParameters, false),
              );
            }
          }
          break;
      }
    }
    // "async"
    // "async + 1"
    const asyncRef = storeNameInRef(this, letters("async"));
    return newExpr<TYPESCRIPT_, SCAN_ONLY, AstEIdentifier>(this, asyncRef, asyncRange.loc, identifierIntoDataStore);
  }

  trySkipTypeScriptTypeParametersThenOpenParenWithBacktracking(): SkipTypeParameterResult {
    "use inline";
    return this.lexerBacktrackerResult(skipTypeScriptTypeParametersThenOpenParenWithBacktracking);
  }

  trySkipTypeScriptTypeArgumentsWithBacktracking(): boolean {
    "use inline";
    return this.lexerBacktrackerBool(skipTypeScriptTypeArgumentsWithBacktracking);
  }

  trySkipTypeScriptArrowReturnTypeWithBacktracking(): boolean {
    return this.lexerBacktrackerBool_2(skipTypeScriptArrowReturnTypeWithBacktracking);
  }

  trySkipTypeScriptArrowArgsWithBacktracking(): boolean {
    return this.lexerBacktrackerBool(skipTypeScriptArrowArgsWithBacktracking);
  }

  trySkipTypeScriptConstraintOfInferTypeWithBacktracking(flags: u8): boolean {
    // The outcome of this attempt depends only on the position of the `extends`
    // token and on whether conditional types are allowed, so an attempt that
    // already backtracked here can be skipped. Each backtracked constraint gets
    // re-parsed by the caller as the `extends` clause of a conditional type,
    // which repeats the attempts nested inside it; without the memo that's
    // exponential for deeply nested `infer X extends` constraints inside
    // template literal types (found by fuzzing).
    //
    // Token offsets fit in 31 bits (`Loc` is an `i32`), so the offset and the
    // flag bit pack into a `u32`.
    const memoKey = ((this.lexer.start << 1) | bitOf((flags & (1 << SkipTypeOptions.DisallowConditionalTypes)) !== 0)) >>> 0;
    if (!(searchBy(this.tsInferConstraintBacktracks.all(), x => orderOf(x, memoKey)) instanceof ThrownUsize)) return false;
    const skipped = this.lexerBacktrackerBool(p => p.skipTypeScriptConstraintOfInferTypeWithBacktracking(flags));
    if (!skipped) {
      // Re-search for the insertion point: attempts nested inside the one that
      // just failed may have added entries of their own.
      const insertAt = searchBy(this.tsInferConstraintBacktracks.all(), x => orderOf(x, memoKey));
      if (insertAt instanceof ThrownUsize) {
        const insertAt2 = insertAt.error;
        this.tsInferConstraintBacktracks.insert(insertAt2, memoKey);
      }
    }
    return skipped;
  }
}

const enum SupportedAttribute {
  Type,
  Embed,
  BunBakeGraph,
}

function skipTypeScriptTypeParametersThenOpenParenWithBacktracking<TYPESCRIPT_ extends boolean, SCAN_ONLY extends boolean>(
  self: P<TYPESCRIPT_, SCAN_ONLY>,
): SkipTypeParameterResult {
  "use inline";
  const result = self.skipTypeScriptTypeParameters(TYPE_PARAMETER_FLAG_ALLOW_CONST_MODIFIER);
  if (self.lexer.token !== T.TOpenParen) throw new ThrownJsParserErrorError({ kind: ErrorKind.Backtrack });
  return result;
}

function skipTypeScriptArrowArgsWithBacktracking<TYPESCRIPT_ extends boolean, SCAN_ONLY extends boolean>(
  self: P<TYPESCRIPT_, SCAN_ONLY>,
): boolean {
  self.skipTypescriptFnArgs();
  if (failureOf(() => self.lexer.expect(T.TEqualsGreaterThan), ThrownJsParserLexerError) instanceof ThrownJsParserLexerError) {
    throw new ThrownJsParserErrorError({ kind: ErrorKind.Backtrack });
  }
  return true;
}

function skipTypeScriptTypeArgumentsWithBacktracking<TYPESCRIPT_ extends boolean, SCAN_ONLY extends boolean>(
  self: P<TYPESCRIPT_, SCAN_ONLY>,
): boolean {
  "use inline";
  if (self.skipTypeScriptTypeArguments(true, false)) {
    // Check the token after this and backtrack if it's the wrong one
    if (!canFollowTypeArgumentsInExpression(self)) throw new ThrownJsParserErrorError({ kind: ErrorKind.Backtrack });
  }
  return true;
}

function skipTypeScriptArrowReturnTypeWithBacktracking<TYPESCRIPT_ extends boolean, SCAN_ONLY extends boolean>(
  self: P<TYPESCRIPT_, SCAN_ONLY>,
): void {
  viaJsParserLexerError(() => self.lexer.expect(T.TColon));
  self.skipTypescriptReturnType();
  // Check the token after this and backtrack if it's the wrong one
  if (self.lexer.token !== T.TEqualsGreaterThan) throw new ThrownJsParserErrorError({ kind: ErrorKind.Backtrack });
}

/**
 * A Use Strict Directive is the token `"use strict"` or `'use strict'`. An escape or a line
 * continuation gives the same string value but no directive.
 */
function isUseStrictToken(contents: Bytes, loc: Loc): boolean {
  const start = locI(loc) + 1;
  const end = start + RAW.length;
  if (!(start <= end && end <= contents.length && isSame(contents.subarray(start, end), RAW))) return false;
  const at = locI(loc);
  return (end < contents.length ? contents[end] : null) === (at < contents.length ? contents[at] : null);
}

const RAW: Bytes = bytesOf("use strict");

/** What a Use Strict Directive does to the scope of the body it starts. */
function markUseStrict(scope: Pinned<Scope>): void {
  storeRefAsPtr<Pinned<Scope>>(scope)!.strictMode = StrictModeKind.ExplicitStrictMode as StrictModeKind;
  // The directive of a function body also makes its parameters strict:
  // `function f(arguments) { "use strict" }` is a syntax error.
  if (storeRefAsPtr<Pinned<Scope>>(scope)!.kind === AstScopeKind.FunctionBody) {
    const parent = storeRefAsPtr<Pinned<Scope>>(scope)!.parent;
    if (parent !== null) {
      if (
        storeRefAsPtr<Pinned<Scope>>(parent)!.kind === AstScopeKind.FunctionArgs &&
        storeRefAsPtr<Pinned<Scope>>(parent)!.strictMode === StrictModeKind.SloppyMode
      ) {
        // The scopes that they already hold follow in `hoistSymbols`: this attempt at a function can still be abandoned.
        storeRefAsPtr<Pinned<Scope>>(parent)!.strictMode = StrictModeKind.ExplicitStrictMode as StrictModeKind;
      }
    }
  }
}

/** The text between the quotes of the string literal token at `loc`, as it is written. */
function stringTokenText(contents: Bytes, loc: Loc): Bytes {
  const text = contents.subarray(locI(loc));
  let end: usize = 1;
  for (;;) {
    if (!(end < text.length && text[end] !== text[0])) break;
    end += 1 + bitOf(text[end] === ch("\\"));
  }
  return text.subarray(1, Math.min(end, text.length));
}
