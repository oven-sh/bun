"use on demand";
import { Buf, bytesOf64 } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, bytesOf, isAsciiAlphanumeric, isSame, isText } from "../../rust/bytes.ts";
import { Ref, caught, failureOf, isSomeAnd, unfailing, unreachable } from "../../rust/core.ts";
import { displayed, formatted } from "../../rust/formatting.ts";
import { addAsUtf8, asUtf8 } from "../../rust/highway.ts";
import { saturatingAddU32, usizeOfInt } from "../../rust/integers.ts";
import { either } from "../../rust/lists.ts";
import { type Aim, ToItem, ToPlace, aim, aimed } from "../../rust/pointers.ts";
import { Vec, exactCopy, pinned, roomy, sortPart, vecOf } from "../../rust/vec.ts";
import { addressOfBytes, bitOf, ch, copyOver, int, letters, subarray, u64, wrapU64 } from "dough";
import {
  Ast,
  CommonJSExportValueKind,
  type CommonJSNamedExport,
  type DynamicImportUse,
  ScopeUse,
  ScopeUseList,
  ScopeUseSpan,
} from "../ast/ast-result.ts";
import {
  type B,
  BArray,
  BKind,
  BObject,
  Identifier as AstBIdentifier,
  Missing as AstBMissing,
  Property as AstBProperty,
  getValueOfB,
  getValueOfB_2,
  getValueOfB_3,
} from "../ast/b.ts";
import { INDEX_INVALID } from "../ast/base.ts";
import { Binding } from "../ast/binding.ts";
import { charFreqScan } from "../ast/char-freq.ts";
import {
  Arrow,
  Await,
  Binary,
  Call,
  CallKind,
  CallUnwrap,
  Dot,
  EArray,
  EFunction,
  type ENumber,
  EObject,
  EString,
  type Identifier as AstEIdentifier,
  If as AstEIf,
  Import as AstEImport,
  type ImportIdentifier,
  Index,
  InlinedEnum,
  Missing as AstEMissing,
  type New,
  Null,
  type RequireResolveString,
  RequireString,
  SpecialKind,
  Spread,
  Super,
  type Template,
  TemplateContentsKind,
  This,
  ToLeftOfBinary,
  ToTargetOfDot,
  UNARY_FLAGS_WAS_ORIGINALLY_TYPEOF_IDENTIFIER,
  type Unary,
  Undefined,
  type Yield,
  identifierCanBeRemovedIfUnused,
  identifierInit,
  identifierMustKeepDueToWithStmt,
  identifierWithCallCanBeUnwrappedIfUnused,
  identifierWithCanBeRemovedIfUnused,
  identifierWithMustKeepDueToWithStmt,
  newImportIdentifier,
  newNumber,
} from "../ast/e.ts";
import { ThrownAstErrorError } from "../ast/error.ts";
import {
  type Data as AstExprData,
  DataKind as AstExprDataKind,
  Expr,
  PrimitiveType,
  booleanIntoDataStore,
  dataAsEString,
  dataEBinaryMut,
  dataEDot,
  dataEDotMut,
  dataEFunction,
  dataEIf,
  dataESpread,
  dataEString,
  dataETemplate,
  dataIsSafeToString,
  dataKnownPrimitive,
  dataTag,
  dataWriteToHasher,
  getValueOfData,
  getValueOfData_2,
  identifierIntoDataStore,
  importIdentifierIntoDataStore,
  intoDataStore,
  numberIntoDataStore,
  requireResolveStringIntoDataStore,
  tagIsPrimitiveLiteral,
} from "../ast/expr.ts";
import {
  Arg,
  Class as AstGClass,
  type Comment,
  Decl,
  Fn,
  FnBody,
  NamespaceAlias,
  Property as AstGProperty,
  PropertyKind,
} from "../ast/g.ts";
import {
  FLAGS_HANDLES_IMPORT_ERRORS,
  FLAGS_IS_INTERNAL,
  FLAGS_IS_UNUSED,
  FLAGS_PHASE_DEFER,
  FLAGS_WAS_ORIGINALLY_BARE_IMPORT,
  ImportRecord,
  Tag,
  isTestModule,
} from "../ast/import-record.ts";
import {
  type AstRef,
  Data as AstData,
  FUNCTION_NONE,
  FlagsFunction,
  ImportKind,
  LOC_EMPTY,
  Level,
  type Loc,
  Location,
  type Log,
  PROPERTY_NONE,
  Property as AstProperty,
  RANGE_NONE,
  REF_NONE,
  Range,
  RefTag,
  type Source,
  locDefault,
  locI,
  locIsEmpty,
  locToNullable,
  newRef,
  rangeData,
  refEq,
  refEql,
  refHash,
  refInit,
  refInnerIndex,
  refIsEmpty,
  refIsValid,
  refSourceIndex,
  refTag,
  refToNullable,
  refWithUserBitsFrom,
} from "../ast/index.ts";
import { T } from "../ast/lexer-tables.ts";
import { FromFrom as LoaderFromFrom, Loader } from "../ast/loader.ts";
import {
  ArrayBinding,
  AssignTarget,
  Catch,
  ClauseItem,
  DeclaredSymbol,
  DeclaredSymbolList,
  type Dependency,
  ExportsKind,
  Finally,
  ImportItemStatus,
  type InlinedEnumValueDecoded,
  InlinedEnumValueDecodedKind,
  LocRef,
  NAMESPACE_EXPORT_PART_INDEX,
  NamedExport,
  NamedImport,
  Part,
  PartTag,
  PropertyUse,
  type StmtOrExpr,
  StmtOrExprKind,
  StrictModeKind,
  emptyArenaStr,
  storeRefAsPtr,
  storeRefEq,
  storeRefFrom,
  storeRefFromBump,
  storeRefGet,
  storeSliceFromPinned,
} from "../ast/nodes.ts";
import { Code, codeBinaryAssignTarget } from "../ast/op.ts";
import {
  IMPORTS_NAME,
  Imports,
  type ReplaceableExport,
  ReplaceableExportKind,
  ReplaceableExportMap,
  ServerComponentsMode,
  reactCompilerModeIsEnabled,
  replaceableExportInjectsDefault,
} from "../ast/runtime.ts";
import {
  Block,
  type Class as AstSClass,
  ExportClause,
  ExportDefault,
  type ExportEquals,
  type If as AstSIf,
  Import as AstSImport,
  Kind as AstSKind,
  Local,
  LocalOrigin,
  Return,
  SEmpty,
  SExpr,
  type Switch,
  type Throw,
  ToTestOfIf,
  ToTestOfSwitch,
  ToValueOfSExpr,
  ToValueOfThrow,
  Try,
  kindIsUsing,
  localOriginIsCommonjsExport,
} from "../ast/s.ts";
import {
  FromFrom as ScopeFromFrom,
  Kind as AstScopeKind,
  MEMBERS_EMPTY,
  Member,
  type Members,
  type MembersIter,
  Scope,
  SymbolMergeResult,
  membersCount,
  membersDefault,
  membersGet,
  membersGetOrPutHashed,
  membersHash,
  membersIter,
  membersIterNext,
  membersPut,
  membersReserve,
} from "../ast/scope.ts";
import { type Data as AstStmtData, DataKind as AstStmtDataKind, Stmt, dataSClass } from "../ast/stmt.ts";
import {
  AstSymbol,
  INVALID_CHUNK_INDEX,
  INVALID_NESTED_SCOPE_SLOT,
  Kind as AstSymbolKind,
  SlotNamespace,
  type Use,
  followSymbols,
  kindIsFunction,
  useAddScoped,
  useCountEstimate,
  useMerge,
  useSubtract,
  useUnscoped,
} from "../ast/symbol.ts";
import { Target } from "../ast/target.ts";
import {
  type Data as AstTsData,
  DataKind as AstTsDataKind,
  type Metadata,
  MetadataKind,
  TSNamespaceMember,
  TSNamespaceScope,
} from "../ast/ts.ts";
import { encodeLenFromSize } from "../base64/index.ts";
import { astAllocVec, astAllocVecFromSlice, astBox_CharFreq, astBox_NamespaceAlias, trim } from "../bun-alloc/index.ts";
import { ArenaString, babyVecIntoBumpSlice, babyVecIntoBumpSliceMut, vecIntoBumpSlice } from "../bun-alloc/mimalloc-arena.ts";
import { SUPPORT_JSXS_IN_JSX_TRANSFORM } from "../bun-core/feature-flags.ts";
import { fmtIdentifier, truncatedHash32, truncatedHash32Fmt } from "../bun-core/fmt.ts";
import { TODO_PANIC, handleOom2 } from "../bun-core/global.ts";
import { contains, immutableConcat, indexOfAny, lastIndexOf } from "../bun-core/string/immutable.ts";
import { isStrictModeReservedWord } from "../bun-core/string/index.ts";
import { encode, genericIndexInit, genericIndexOptionalGet, genericIndexToOptional } from "../bun-core/util.ts";
import {
  ArrayHashMap,
  AutoContext,
  StringArrayHashMap,
  StringHashMap,
  autoContextEql_AstRef,
  autoContextHash_AstRef,
  mapEntryOrInsertWith,
  ownedKey,
  stringHashMapPropertyUseAstAllocDefault_Default,
} from "../collections/array-hash-map.ts";
import {
  vecAppend,
  vecAppend2,
  vecAppendAssumeCapacity_Decl,
  vecAppendSlice,
  vecAt,
  vecEnsureUnusedCapacity,
  vecFromArenaSlice,
  vecFromSlice,
  vecFromSlice_Decl,
  vecInitCapacity,
  vecInitOne,
  vecInitOne2,
  vecLenU32,
  vecOrderedRemove,
  vecSlice,
  vecSliceMut,
} from "../collections/vec-ext.ts";
import {
  type AutoHashContext,
  HashMap,
  type Keys,
  MapEntryKind,
  OfAutoHashContext21,
  OfAutoHashContext3,
  OfAutoHashContext6,
  autoHashContextCtxEql_AstRef,
  autoHashContextCtxHash_AstRef,
  autoHashContextCtxHash_U32,
} from "../collections/zig-hash-map.ts";
import { OfBytes3 } from "../common/manuals.ts";
import { filled64I32 } from "../common/members.ts";
import { IMPORTS_ALL_AT_HAND } from "../common/tables.ts";
import { ownIntoDataStore, ownNext } from "../common/traits.ts";
import { ThrownJsParserErrorError } from "./error.ts";
import { checkIfDefinedHelper, maybeDefinedHelper, maybeRewritePropertyAccess } from "./fold.ts";
import {
  type Define,
  type DefineData,
  NAMESPACE,
  assignNestedScopeSlots,
  findSymbol,
  findSymbolWithRecordUsage,
  isMacroPath,
} from "./index.ts";
import { type Lexer, type LexerSnapshot, rangeOfIdentifier } from "./lexer.ts";
import { WhileLoading, commentOnLoads, deferRequires } from "./lower/defer-requires.ts";
import { mockApiFromExportName } from "./lower/hoist-test-mocks.ts";
import { ImportMetaGlobUse, dependsOnMoreThanSource } from "./lower/import-meta-glob.ts";
import { lowerStandardDecoratorsStmt } from "./lower/lower-decorators.ts";
import { ConvertESMExportsForHmr } from "./lower/lower-esm-exports-hmr.ts";
import { P } from "./parse/index.ts";
import type { Options } from "./parse/parse-entry.ts";
import {
  ARGUMENTS_STR,
  AllowUnresolvedKind,
  AwaitOrYield,
  BuiltInHook,
  type DeferredArrowArgErrors,
  type DeferredErrors,
  DeferredImportNamespace,
  EXPORTS_STRING_NAME,
  ExprBindingTuple,
  FindLabelSymbolResult,
  type FindSymbolResult,
  FnOnlyDataVisit,
  FnOrArrowDataParse,
  FnOrArrowDataVisit,
  Format,
  HookContext,
  InvalidLoc,
  InvalidLocTag,
  JSXImport,
  JSXImportSymbols,
  Jest,
  LOC_MODULE_SCOPE,
  MacroRefData,
  MacroState,
  ParsePassSymbolUse,
  type ParseStatementOptions,
  type ParsedPath,
  ReactRefresh,
  ScopeOrder,
  StmtsKind,
  StrictModeFeature,
  type Substitution,
  SubstitutionKind,
  type TempRef,
  ThenCatchChain,
  type TransposeState,
  UsedAs,
  WrapMode,
  allowUnresolvedAllows,
  builtInHookFromBytes,
  chaiImportsName,
  formatIsEsm,
  isEvalOrArguments,
  jsxImportTagName,
  jsxTransformTypeFromParseFlag,
  jsxTransformTypeIsEnabled,
  statementCaresAboutScope,
  statementScopeIsNamespace,
  usedAsIsAssigned,
  usedAsIsAssignedOrDeleted,
  usedAsIsCallee,
  usedAsIsObject,
} from "./parser.ts";
import { applyReplTransforms } from "./repl-transforms.ts";
import { ImportScanner } from "./scan/scan-imports.ts";
import { sideEffectsCanChangeStrictToLoose } from "./scan/scan-side-effects.ts";
import { leadingDirectiveCount, visitExpr, visitStmtsAndPrependTempRefs } from "./visit/index.ts";
import type { BinaryExpressionVisitor } from "./visit/visit-binary.ts";
import { visitAndAppendStmt } from "./visit/visit-stmt.ts";
import { vecFromIterIn } from "../model/alloc.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../model/alloc/borrow.ts";
import {
  alloc,
  allocSliceCopy,
  allocSliceCopy2,
  allocSliceCopy_Arg,
  allocSliceFillDefault,
  allocSliceFillDefault2,
  allocSliceFillDefault_U8,
  allocSliceFillWith,
} from "../model/alloc/mimalloc-arena.ts";
import { inlinedEnumValueEncode } from "../model/ast/nodes.ts";
import { errorWriter } from "../model/core/output.ts";
import { init as utilInit, isSafeToRecurse } from "../model/core/util.ts";
import { RawEntryMutKind } from "../model/hashbrown/raw-entry.ts";
import { ModuleType } from "../options-types/bundle-enums.ts";
import { type MemberList, Pragma, memberListIter, runtimemapGet } from "../options-types/jsx.ts";
import { NODE_MODULES_NEEDLE, Path, PathName } from "../paths/index.ts";
import { Wyhash, hash as wyhashHash } from "../wyhash/index.ts";
import { Records } from "../../rust/records.ts";

const THIS_IMPORT_EXPRESSION: Bytes = letters('This "import" expression cannot be bundled because the argument is not a string literal');

const THIS_REQUIRE_RESOLVE: Bytes = letters(
  'This "require.resolve" expression cannot be bundled because the argument is not a string literal',
);

export function pNewExpr<TS extends boolean, SCAN extends boolean, T_>(
  self: P<TS, SCAN>,
  t: T_,
  loc: Loc,
  intoDataStore: (dot: T_) => AstExprData,
): Expr {
  return newExpr<TS, SCAN, T_>(self, t, loc, intoDataStore);
}

export function pStoreNameInRef<TS extends boolean, SCAN extends boolean>(self: P<TS, SCAN>, name: Bytes): AstRef {
  return storeNameInRef(self, name);
}

export const enum ImportRecordListKind {
  Owned,
  /** The list of a `ScanPassResult`, which gets it back after the scan. */
  Scan,
}
export type ImportRecordList =
  | { readonly kind: ImportRecordListKind.Owned; readonly value: Pinned<Vec<Pinned<ImportRecord>>> }
  | { readonly kind: ImportRecordListKind.Scan; readonly value: Pinned<Vec<Pinned<ImportRecord>>> };

export function importRecordListItems(self: ImportRecordList): Lasting<Pinned<ImportRecord>[]> {
  "use inline";
  if (self.kind === ImportRecordListKind.Owned) return self.value.all();
  return self.value.all();
}

export function importRecordListItemsMut(self: Ref<ImportRecordList>): Lasting<Pinned<ImportRecord>[]> {
  "use inline";
  const x = self.value;
  if (x.kind === ImportRecordListKind.Owned) return x.value.all();
  return x.value.all();
}

function importRecordListPush(self: ImportRecordList, record: Pinned<ImportRecord>): ImportRecordList {
  "use inline";
  if (self.kind === ImportRecordListKind.Owned) {
    self.value.push(record);
    return self;
  }
  self.value.push(record);
  return self;
}

export function importRecordListLen(self: ImportRecordList): usize {
  "use inline";
  if (self.kind === ImportRecordListKind.Owned) return self.value.length;
  return self.value.length;
}

function importRecordListTruncate(self: ImportRecordList, len: usize): ImportRecordList {
  "use inline";
  if (self.kind === ImportRecordListKind.Owned) {
    self.value.truncate(len);
    return self;
  }
  self.value.truncate(len);
  return self;
}

/**
 * Transfer the
 * backing storage into a `Vec<ImportRecord>` and leave `self` empty
 * (so the parser can be dropped without aliasing the records the linker /
 * printer now own). Move-and-zero semantics: if `toAst` merely borrowed
 * the live BumpVec slice, the BumpVec's Drop would then run element
 * destructors on records the returned `Ast` still points at.
 */
export function importRecordListMoveToBabyList(self: Ref<ImportRecordList>): Vec<Pinned<ImportRecord>> {
  const old = self.value;
  self.value = { kind: ImportRecordListKind.Owned, value: new Vec<Pinned<ImportRecord>>() } as ImportRecordList;
  if (old.kind === ImportRecordListKind.Owned) return old.value.moved();
  // SCAN_ONLY path never reaches `toAst`, so `Scan` never hits
  // this arm at runtime; the copy keeps the type checker happy.
  return vecFromIterIn<Pinned<ImportRecord>, Pinned<Vec<Pinned<ImportRecord>>>>(old.value);
}

/** The list a scan was given, to hand back. */
export function importRecordListTakeScan(self: Ref<ImportRecordList>): Vec<Pinned<ImportRecord>> {
  const old = self.value;
  self.value = { kind: ImportRecordListKind.Owned, value: new Vec<Pinned<ImportRecord>>() } as ImportRecordList;
  if (old.kind === ImportRecordListKind.Owned) return vecOf<Pinned<ImportRecord>>(old.value.all());
  return old.value.moved();
}

/** See `P.parserSnapshot`. */
class ParserSnapshot implements Value {
  constructor(
    readonly lexer: Pinned<LexerSnapshot>,
    readonly commentsToPreserveBefore: Inline<Pinned<Vec<Comment>>>,
    readonly logMsgsLen: usize,
    readonly logErrors: u32,
    readonly logWarnings: u32,
    readonly allowIn: boolean,
    readonly allowPrivateIdentifiers: boolean,
    readonly hasClassicRuntimeWarned: boolean,
    readonly hasNonLocalExportDeclareInsideNamespace: boolean,
    readonly shouldFoldTypescriptConstantExpressions: boolean,
    readonly fnOrArrowDataParse: Inline<Pinned<FnOrArrowDataParse>>,
    readonly latestArrowArgLoc: Loc,
    readonly forbidSuffixAfterAsLoc: Loc,
    readonly afterArrowBodyLoc: Loc,
    readonly esmImportKeyword: Range,
    readonly esmExportKeyword: Range,
    readonly enclosingClassKeyword: Range,
    readonly currentScope: Pinned<Scope>,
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
    public expr: AstExprData,
    public map: Pinned<StringArrayHashMap<Pinned<TSNamespaceMember>>> | null,
  ) {}

  moved(): RecentlyVisitedTSNamespace {
    return new RecentlyVisitedTSNamespace(this.expr, this.map);
  }

  become(this: Pinned<RecentlyVisitedTSNamespace>, other: RecentlyVisitedTSNamespace): void {
    this.expr = other.expr;
    this.map = other.map;
  }
}

/**
 * Keyed by where the node is: an async arrow's `async` -> its parameters; an arrow's `=>` -> its expression body; a
 * class element's name or static block -> the element (its `static`, its `[`).
 */
export class StartsForParseOnly implements Value {
  constructor(
    readonly asyncArrowParameters: Inline<Pinned<HashMap<i32, i32, AutoHashContext, typeof OfAutoHashContext6>>>,
    readonly arrowExpressionBodies: Inline<Pinned<HashMap<i32, i32, AutoHashContext, typeof OfAutoHashContext6>>>,
    readonly classElements: Inline<Pinned<HashMap<i32, i32, AutoHashContext, typeof OfAutoHashContext6>>>,
  ) {}

  static default(): StartsForParseOnly {
    "use inline";
    return new StartsForParseOnly(
      HashMap.default2(OfAutoHashContext6),
      HashMap.default2(OfAutoHashContext6),
      HashMap.default2(OfAutoHashContext6),
    );
  }
}

export class ReactRefreshImportClause implements Value {
  constructor(
    readonly name: Bytes,
    readonly enabled: boolean,
    readonly ref: AstRef,
  ) {}
}

export const enum ReactRefreshExportKind {
  Named,
  Default,
}

/**
 * Runtime replacement for the former `IS_JSX_ENABLED` associated const
 * (JSX is no longer a const-generic type parameter — see `jsxTransform`).
 */
export function isJsxEnabled<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(self: P<TYPESCRIPT, SCAN_ONLY>): boolean {
  return jsxTransformTypeIsEnabled(self.jsxTransform);
}

/**
 * Reborrow the shared `Log`. The `&self` receiver lets call sites pass
 * other `self.*` fields as arguments (`self.log().add_error(Some(self.source), …)`)
 * without a borrow-checker conflict; callers must not hold two results of
 * `log()` live at once.
 */
export function pLog<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(self: P<TYPESCRIPT, SCAN_ONLY>): Log {
  return self.log;
}

export function reportStackOverflow<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, loc: Loc): void {
  "use inline";
  if (self.reportedStackOverflow) return;
  self.reportedStackOverflow = true;
  pLog(self).addError(self.source, loc, letters("Maximum call stack size exceeded"));
}

/**
 * Safe mutable projection of `nearestStmtList`.
 *
 * The pointer targets a `ListManaged` living on a parent
 * `visitStmtsAndPrependTempRefs` stack frame (saved/restored around
 * each visit), disjoint from `*self`, so a transient `&mut` tied to
 * `&mut self` cannot alias any other live borrow. Centralises the
 * `unsafe` so call sites stay safe.
 */
export function nearestStmtListMut<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>): Pinned<Vec<Stmt>> | null {
  "use inline";
  const nearestStmtList = self.nearestStmtList;
  if (nearestStmtList !== null) return nearestStmtList;
  return null;
}

/**
 * Shared borrow of the current scope.
 *
 * `currentScope` is a [`StoreRef`](js_ast::StoreRef) into the parser
 * arena: initialised to a valid arena-allocated Scope in `init()` and
 * every reassignment (push/pop scope) stores another arena-owned handle;
 * the pointee outlives `'a` and is never freed during parsing.
 */
export function currentScope<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(self: P<TYPESCRIPT, SCAN_ONLY>): Pinned<Scope> {
  return storeRefAsPtr<Pinned<Scope>>(self.currentScope)!;
}

/**
 * Unique borrow of the current scope. Takes `&mut self` so two live
 * `&mut Scope` cannot alias from a shared `&P` (PORTING.md §Forbidden).
 * Caller must not also hold a borrow obtained via `module_scope[_mut]()`
 * when the two handles alias (top level).
 */
export function currentScopeMut<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(self: P<TYPESCRIPT, SCAN_ONLY>): Pinned<Scope> {
  return storeRefAsPtr<Pinned<Scope>>(self.currentScope)!;
}

/** Shared borrow of the module (top-level) scope. */
export function moduleScope<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>): Pinned<Scope> {
  return storeRefAsPtr<Pinned<Scope>>(self.moduleScope)!;
}

/**
 * Unique borrow of the module scope. Takes `&mut self` (see
 * `currentScopeMut`).
 */
export function moduleScopeMut<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(self: P<TYPESCRIPT, SCAN_ONLY>): Pinned<Scope> {
  return storeRefAsPtr<Pinned<Scope>>(self.moduleScope)!;
}

export function newExpr<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean, T_>(
  self: P<TYPESCRIPT, SCAN_ONLY>,
  t: T_,
  loc: Loc,
  intoDataStore: (arrow: T_) => AstExprData,
): Expr {
  // The import-record side-effect is order-independent of `Expr.init`'s
  // Store allocation.
  const expr = Expr.init<T_>(t, loc, intoDataStore);
  if (self.scanOnly) {
    const data = expr.data;
    if (data.kind === AstExprDataKind.ECall) {
      const call = data.value;
      const data2 = storeRefAsPtr<Pinned<Call>>(call)!.target.data;
      if (data2.kind === AstExprDataKind.EIdentifier) {
        const ident = data2.value;
        // is this a require("something")
        if (isText(loadNameFromRef(self, ident), "require") && vecLenU32(storeRefAsPtr<Pinned<Call>>(call)!.args) === 1) {
          const data = vecAt(storeRefAsPtr<Pinned<Call>>(call)!.args, 0).data;
          if (data.kind === AstExprDataKind.EString) {
            addImportRecord(self, ImportKind.Require, loc, storeRefAsPtr<Pinned<EString>>(data.value)!.string());
          }
        }
      }
    }
  }
  return expr;
}

export function pS<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean, T_ extends { storeAlloc(): AstStmtData }>(
  self: P<TYPESCRIPT, SCAN_ONLY>,
  t: T_,
  loc: Loc,
): Stmt {
  return Stmt.alloc(t, loc);
}

export function loadNameFromRef<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(self: P<TYPESCRIPT, SCAN_ONLY>, ref: AstRef): Bytes {
  switch (refTag(ref)) {
    case RefTag.Symbol:
      return self.symbols.room[refInnerIndex(ref)].originalName;
    case RefTag.SourceContentsSlice: {
      const start = refSourceIndex(ref);
      const end = start + refInnerIndex(ref);
      return cowDeref_U8s(self.source.contents).subarray(start, end);
    }
    case RefTag.AllocatedName:
      return self.allocatedNames.room[refInnerIndex(ref)];
    default:
      unreachable();
  }
}

/**
 * use this instead of checking p.source.index
 * because when not bundling, p.source.index is `0`
 */
export function isSourceRuntime<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>): boolean {
  "use inline";
  // Index 0 is the synthetic runtime chunk.
  return self.options.bundle && self.source.index === 0;
}

/**
 * Extracts a matchable "shape" from a dynamic import argument.
 * Template literals: static parts joined by \x00 placeholders.
 * Everything else: empty string.
 */
function extractDynamicSpecifierShape<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, arg: Expr, buf: Pinned<Buf>): Bytes {
  const tmpl = dataETemplate(arg.data);
  if (tmpl !== null) {
    if (storeRefAsPtr<Pinned<Template>>(tmpl)!.tag !== null) return NOTHING;
    const head = storeRefAsPtr<Pinned<Template>>(tmpl)!.head;
    if (head.kind === TemplateContentsKind.Cooked) {
      const head2 = head.value;
      buf.add(head2.string());
    } else {
      // tagged template — opaque
      // shouldn't happen post-visit but be safe
      return NOTHING;
    }
    for (const part of storeRefAsPtr<Pinned<Template>>(tmpl)!.getParts()) {
      // \x00 placeholder per interpolation
      buf.push(0);
      const tail = part.tail;
      if (tail.kind === TemplateContentsKind.Cooked) {
        const tail2 = tail.value;
        buf.add(tail2.string());
      } else {
        // raw tail — treat as opaque
        return NOTHING;
      }
    }
    return buf.bytes();
  }
  return NOTHING;
}

export function checkDynamicSpecifier<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, arg: Expr, loc: Loc, kind: string): void {
  if (!self.options.bundle || self.options.allowUnresolved.kind === AllowUnresolvedKind.All) return;
  const shapeBuf = pinned(new Buf());
  const shape = extractDynamicSpecifierShape(self, arg, shapeBuf);
  if (!allowUnresolvedAllows(self.options.allowUnresolved, shape)) {
    const r = rangeOfIdentifier(self.source, loc);
    if (shape.length !== 0) {
      // Print a human-readable shape: replace \x00 with *
      const display = allocSliceCopy2(shape);
      for (let i = 0; i < display.length; i++) if (display[i] === 0) display[i] = ch("*");
      pLog(self).addRangeErrorFmtWithNote(
        self.source,
        r,
        `This ${kind} expression will not be bundled because the argument is not a string literal`,
        `The specifier shape "${asUtf8(display)}" does not match any --allow-unresolved pattern. To allow it, add a matching pattern: Bun.build({ allowUnresolved: ["${asUtf8(display)}"] }) or --allow-unresolved '${asUtf8(display)}'`,
        r,
      );
    } else {
      pLog(self).addRangeErrorFmtWithNote(
        self.source,
        r,
        `This ${kind} expression will not be bundled because the argument is not a string literal`,
        'To allow opaque dynamic specifiers, use Bun.build({ allowUnresolved: [""] }) or pass --allow-unresolved with an empty-string pattern',
        r,
      );
    }
  }
}

/**
 * Applies `leaf` to every branch of a nested ternary. Loops over the `no` branches and only
 * recurses into `yes`. Returns `null` after logging a stack overflow.
 */
function transposeEachBranch<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  arg: Expr,
  leaf: (a: P<TYPESCRIPT, false>, b: Expr) => Expr,
): Expr | null {
  const data = arg.data;
  if (data.kind !== AstExprDataKind.EIf) return leaf(self, arg);
  const first = data.value;
  if (!isSafeToRecurse(self.stackCheck) || self.reportedStackOverflow) {
    reportStackOverflow(self, arg.loc);
    return null;
  }
  const result = storeRefAsPtr<Pinned<AstEIf>>(first);
  const root = Expr.init(pinned(new AstEIf(result!.test, result!.yes, result!.no)), arg.loc, ownIntoDataStore);
  let link = dataEIf(root.data)!;
  for (;;) {
    const yes = transposeEachBranch(self, storeRefAsPtr<Pinned<AstEIf>>(link)!.yes, leaf);
    if (yes === null) return null;
    storeRefAsPtr<Pinned<AstEIf>>(link)!.yes = yes;
    const no = storeRefAsPtr<Pinned<AstEIf>>(link)!.no;
    const data = no.data;
    if (data.kind !== AstExprDataKind.EIf) {
      const next = leaf(self, no);
      storeRefAsPtr<Pinned<AstEIf>>(link)!.no = next;
      return root;
    }
    const ptr = storeRefAsPtr<Pinned<AstEIf>>(data.value);
    const next = Expr.init(pinned(new AstEIf(ptr!.test, ptr!.yes, ptr!.no)), no.loc, ownIntoDataStore);
    storeRefAsPtr<Pinned<AstEIf>>(link)!.no = next;
    link = dataEIf(storeRefAsPtr<Pinned<AstEIf>>(link)!.no.data)!;
  }
}

export function maybeTransposeIfImport<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  arg: Expr,
  state: Pinned<TransposeState>,
): Expr | null {
  "use inline";
  return transposeEachBranch(self, arg, (p, branch) => transposeImport(p, branch, state));
}

export function maybeTransposeIfRequire<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  arg: Expr,
  state: Pinned<TransposeState>,
): Expr | null {
  "use inline";
  return transposeEachBranch(self, arg, (p, branch) => transposeRequire(p, branch, state));
}

export function maybeTransposeIfRequireResolve<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  arg: Expr,
  state: Expr,
): Expr | null {
  "use inline";
  return transposeEachBranch(self, arg, (p, branch) => transposeRequireResolve(p, branch, state));
}

/**
 * Record the destructured property names of an `await import()` /
 * `import().then(({...}) => ...)` / `require()` result under the given
 * namespace ref. Returns `null` (and records nothing) if any property is
 * not a simple `{key}` / `{key: ident}` / `{key = default}` shape — the
 * caller must then leave the namespace escaped. A trailing `{...rest}`
 * registers `rest` as a namespace local so later `rest.foo` accesses are
 * recorded too. The expression itself is never rewritten.
 * `keepAll`: every key counts as observed even if its local is never
 * read (`export const { a } = …` re-exports it).
 */
export function tryTrackDynamicImportDestructure<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  namespaceRef: AstRef,
  records: Lasting<u32[]>,
  properties: Lasting<Pinned<AstBProperty>[]>,
  keepAll: boolean,
): true | null {
  const map = self.importItemsForNamespace.getMut(namespaceRef)!;
  const restRef = recordDestructuredAliases(map, properties, keepAll);
  if (restRef === undefined) return null;
  if (restRef !== null) {
    const [rest, loc] = restRef;
    self.dynamicImportCopiedLocals.insertTrue(rest, true, autoHashContextCtxEql_AstRef);
    registerDynamicImportNamespaceLocalMulti(self, rest, loc, records);
  }
  // The destructured locals live in this scope: a direct `eval` here can
  // read them (or the namespace) by name.
  for (const importRecordId of records) {
    self.importsToConvertFromDynamicImport.push(
      new DeferredImportNamespace(new LocRef(LOC_EMPTY, namespaceRef), importRecordId, self.currentScope),
    );
  }
  return true;
}

/**
 * Registers the items of each tracked call as named imports of its record,
 * as `import { alias as local }` would: the linker matches each against
 * the export and merges the symbol. One it does not bind reads as written
 * (`LinkerContext.matchImportsWithExportsForFile`). An exported local
 * stays a local, or an importer of this file would bind through it and
 * load the module eagerly. Runs after `ImportScanner` records exports.
 */
function registerDynamicImportItems<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>): void {
  if (self.dynamicImportAliases.count() === 0) return;
  const exported = pinned(HashMap.default2<AstRef, true, AutoHashContext, typeof OfAutoHashContext3>(OfAutoHashContext3));
  for (const export_ of self.namedExports.inner.getValues<NamedExport, Vec<NamedExport>, NamedExport>()) {
    exported.insertTrue(export_.ref_, true, autoHashContextCtxEql_AstRef);
  }
  const end = self.dynamicImportAliases.count();
  for (let i = 0; i < end; i++) {
    const record = self.dynamicImportAliases.getKeys()[i];
    for (const item of self.dynamicImportAliases.getValues<DynamicImportUse, Vec<DynamicImportUse>, DynamicImportUse>()[i].items) {
      if (exported.containsKey(item.local, autoHashContextCtxHash_AstRef)) continue;
      self.isImportItem.insertTrue(item.local, true, autoHashContextCtxEql_AstRef);
      // A name the importee does not export reads `undefined`, as it
      // does off a namespace object, rather than failing the build.
      self.symbols.room[refInnerIndex(item.local)].importItemStatus = ImportItemStatus.Generated;
      self.namedImports.put(
        item.local,
        pinned(
          new NamedImport(
            /* localPartsWithUses */ astAllocVec<u32>(),
            item.alias,
            /* aliasLoc */ LOC_EMPTY,
            item.namespaceRef,
            record,
            /* aliasIsStar */ false,
            /* isExported */ false,
          ),
        ),
        autoContextHash_AstRef,
        autoContextEql_AstRef,
      );
      handleOom2(true);
    }
  }
}

/**
 * The import record `ns.name` reads an export of, when `ns` holds that one
 * module's namespace, so the read can become an import item.
 */
export function dynamicImportItemRecord<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, ns: AstRef, name: Bytes): u32 | null {
  if (
    !self.options.bundle ||
    self.options.outputFormat === Format.InternalBakeDev ||
    self.dynamicImportCopiedLocals.containsKey(ns, autoHashContextCtxHash_AstRef)
  )
    return null;
  const x = self.dynamicImportNamespaceLocals.get(ns, autoHashContextCtxHash_AstRef, autoHashContextCtxEql_AstRef);
  if (x === null) return null;
  if (x.length !== 1) return null;
  const record = x.room[0];
  if (
    self.dynamicImportNeedsObject.containsKey(record, autoHashContextCtxHash_U32) ||
    isRequireMarker(importRecordListItems(self.importRecords)[record], name)
  )
    return null;
  // A destructure of `ns` already holds the name with its own local.
  const stringArrayHashMap = self.importItemsForNamespace.get(ns, autoHashContextCtxHash_AstRef, autoHashContextCtxEql_AstRef);
  if (stringArrayHashMap === null) return null;
  const existing = stringArrayHashMap.get(name);
  if (existing !== null && !self.isImportItem.containsKey(existing.ref_, autoHashContextCtxHash_AstRef)) return null;
  return record;
}

/**
 * `const { a, b: c } = …` or `.then(({ a }) => …)`: the locals may become
 * import items. One already read (before its declaration, or from a
 * function above it) stays a local, since that read must not see the
 * export.
 */
export function noteDestructuredLocals<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  properties: Lasting<Pinned<AstBProperty>[]>,
): void {
  // The dev server does not link, so nothing would bind them. A bound
  // name leaves the pattern, and `...rest` would then collect it.
  if (
    !self.options.bundle ||
    self.options.outputFormat === Format.InternalBakeDev ||
    self.reactCompilerMayReplaceBody ||
    properties.some(x => (x.flags & (1 << AstProperty.IsSpread)) !== 0)
  )
    return;
  for (const prop of properties) {
    const data = prop.value.data;
    if (data.kind === BKind.BIdentifier) {
      const id = data.value;
      if (
        prop.defaultValue === null &&
        (prop.flags & (1 << AstProperty.IsSpread)) === 0 &&
        self.symbols.room[refInnerIndex(storeRefAsPtr<Pinned<AstBIdentifier>>(id)!.ref)].useCountEstimate === 0
      )
        self.dynamicImportDestructuredLocals.insertTrue(storeRefAsPtr<Pinned<AstBIdentifier>>(id)!.ref, true, autoHashContextCtxEql_AstRef);
    }
  }
}

/**
 * Register a user-declared local (`const|let|var ns`, `.then(ns => …)`,
 * `{...rest}`) as a dynamic-import namespace so later `ns.foo` accesses
 * are recorded for tree-shaking.
 */
export function registerDynamicImportNamespaceLocal<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  local: AstRef,
  loc: Loc,
  importRecordId: u32,
): void {
  registerDynamicImportNamespaceLocalMulti(self, local, loc, [importRecordId]);
}

/**
 * One declaration binding `local` to any of `records` (a conditional
 * initializer); its accesses are attributed to every one of them.
 */
export function registerDynamicImportNamespaceLocalMulti<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  local: AstRef,
  loc: Loc,
  records: Lasting<u32[]>,
): void {
  // One local re-bound to another namespace later (`var {..., ...r} = `
  // twice, or an unwrap-cjs require local): accesses can't be
  // attributed, all escape.
  if (self.importItemsForNamespace.containsKey(local, autoHashContextCtxHash_AstRef)) {
    const others = self.dynamicImportNamespaceLocals.get(local, autoHashContextCtxHash_AstRef, autoHashContextCtxEql_AstRef);
    if (others !== null) {
      for (const r of others.clone().all()) self.dynamicImportEscapedRecords.insert_12(r, true);
    }
    for (const r of records) self.dynamicImportEscapedRecords.insert_12(r, true);
    return;
  }
  if (records.length === 0) return;
  // `ns.a` can only be rewritten to `a` when `ns` is one namespace.
  if (records.length > 1) {
    for (const r of records) self.dynamicImportNeedsObject.insert_12(r, true);
  }
  self.importItemsForNamespace.insert(local, pinned(StringArrayHashMap.default2<LocRef>()));
  self.dynamicImportNamespaceLocals.insert(local, pinned(vecOf(records.slice())));
  if (self.reactCompilerMayReplaceBody) self.dynamicImportCopiedLocals.insertTrue(local, true, autoHashContextCtxEql_AstRef);
  for (const importRecordId of records) {
    self.importsToConvertFromDynamicImport.push(new DeferredImportNamespace(new LocRef(loc, local), importRecordId, self.currentScope));
  }
}

/** One use of `ns` (counted by `recordUsage`) is an accounted-for read. */
export function noteTrackedNamespaceUse<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, ns: AstRef): void {
  if (self.isRevisitForSubstitution || self.isControlFlowDead) return;
  const entry = self.namespaceTrackedUses.entry(ns, autoHashContextCtxEql_AstRef);
  let x: Aim<u32>;
  if (entry.kind === MapEntryKind.Occupied) {
    const o = entry.value;
    const at = o.idx;
    const slot = o.map.slots.room[at];
    if (slot === null) unreachable();
    x = new ToPlace<u32>(
      () => slot[1],
      x2 => {
        o.map.slots.room[at] = [slot[0], x2];
      },
    );
  } else {
    const v = entry.value;
    const idx = v.map.getOrPutSlot_2(v.key, autoHashContextCtxEql_AstRef)[0];
    v.map.slots.room[idx] = [v.key, 0];
    const slot = v.map.slots.room[idx];
    if (slot === null) unreachable();
    x = new ToPlace<u32>(
      () => slot[1],
      x2 => {
        v.map.slots.room[idx] = [slot[0], x2];
      },
    );
  }
  aim<u32>(x, saturatingAddU32(aimed(x), 1));
}

/**
 * `ns` in a position that only tests it for null/truthiness (`if (ns)`,
 * `!ns`, `ns ? a : b`, `ns && …`, `ns == null`, `typeof ns`): no export is
 * observed, so the use does not make the namespace escape.
 */
export function ignoreNamespaceLocalTestUse<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, expr: Expr): void {
  "use inline";
  const data = expr.data;
  if (data.kind === AstExprDataKind.EIdentifier) {
    const id = data.value;
    if (self.dynamicImportNamespaceLocals.containsKey(id, autoHashContextCtxHash_AstRef)) noteTrackedNamespaceUse(self, id);
  }
}

/**
 * `const ns = cond ? require("./a") : cond2 ? await import("./b") : null` —
 * collect the import records of the branches; `null` if any branch is
 * something else.
 */
export function conditionalNamespaceRecords<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  expr: Expr,
  out: Pinned<Vec<u32>>,
): true | null {
  for (;;) {
    const data = expr.data;
    if (data.kind !== AstExprDataKind.EIf) break;
    const e = data.value;
    if (!isSafeToRecurse(self.stackCheck) || self.reportedStackOverflow) {
      reportStackOverflow(self, expr.loc);
      return null;
    }
    if (conditionalNamespaceRecords(self, storeRefAsPtr<Pinned<AstEIf>>(e)!.yes, out) === null) return null;
    expr = storeRefAsPtr<Pinned<AstEIf>>(e)!.no;
  }
  const data = expr.data as AstExprData;
  switch (data.kind) {
    case AstExprDataKind.ERequireString: {
      const req = data.value;
      if (self.options.bundle && genericIndexOptionalGet(req.unwrappedId) === null) {
        out.push(req.importRecordIndex);
        return true;
      }
      break;
    }
    case AstExprDataKind.EAwait: {
      const data2 = storeRefAsPtr<Pinned<Await>>(data.value)!.value.data;
      if (data2.kind === AstExprDataKind.EImport) {
        const im = data2.value;
        if (refIsValid(storeRefAsPtr<Pinned<AstEImport>>(im)!.namespaceRef)) {
          noteTrackedNamespaceUse(self, storeRefAsPtr<Pinned<AstEImport>>(im)!.namespaceRef);
          out.push(storeRefAsPtr<Pinned<AstEImport>>(im)!.importRecordIndex);
          return true;
        }
      }
      return null;
    }
    case AstExprDataKind.ENull:
    case AstExprDataKind.EUndefined:
      return true;
  }
  return null;
}

/**
 * `Promise.all([import("a"), import("b"), other])` — returns the array
 * literal's items when the callee is the unbound global `Promise.all` and
 * the single argument is an array literal without spread.
 */
export function promiseAllImportItems<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, call: Pinned<Call>): EArray | null {
  const data = call.target.data;
  if (data.kind !== AstExprDataKind.EDot) return null;
  const dot = data.value;
  if (storeRefAsPtr<Pinned<Dot>>(dot)!.optionalChain !== null || !isText(storeRefAsPtr<Pinned<Dot>>(dot)!.name, "all")) return null;
  const data2 = storeRefAsPtr<Pinned<Dot>>(dot)!.target.data;
  if (data2.kind !== AstExprDataKind.EIdentifier) return null;
  const id = data2.value;
  const sym = self.symbols.room[refInnerIndex(id)];
  if (sym.kind !== AstSymbolKind.Unbound || !isText(sym.originalName, "Promise")) return null;
  const args = vecSlice<Vec<Expr>, Expr>(call.args);
  if (args.length !== 1) return null;
  const argsData = args[0].data;
  if (argsData.kind !== AstExprDataKind.EArray) return null;
  const arr = argsData.value;
  const items = vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<EArray>(arr)!.items);
  if (
    items.some(x => {
      return x.data.kind === AstExprDataKind.ESpread;
    })
  ) {
    return null;
  }
  const found = items.some(item => {
    const data = item.data;
    return data.kind === AstExprDataKind.EImport && refIsValid(storeRefAsPtr<Pinned<AstEImport>>(data.value)!.namespaceRef);
  });
  if (!found) return null;
  return arr;
}

/**
 * Pair each `import()` in a `Promise.all([...])` array with the matching
 * element of an array destructuring pattern and record the referenced
 * exports (track-only: the expressions are left intact). An `import()`
 * with no corresponding binding element observes no exports.
 */
export function trackPromiseAllDestructure<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  arr: EArray,
  pattern: Pinned<BArray>,
): void {
  if (pattern.hasSpread) return;
  const items = vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<EArray>(arr)!.items);
  const bindings = pattern.items;
  for (let i = 0; i < items.length; i++) {
    const data = items[i].data;
    if (data.kind !== AstExprDataKind.EImport) continue;
    const im = data.value;
    if (!refIsValid(storeRefAsPtr<Pinned<AstEImport>>(im)!.namespaceRef)) continue;
    if (i >= bindings.length) {
      noteTrackedNamespaceUse(self, storeRefAsPtr<Pinned<AstEImport>>(im)!.namespaceRef);
      continue;
    }
    const b = bindings[i];
    if (b.defaultValue !== null) continue;
    const data2 = b.binding.data;
    switch (data2.kind) {
      case BKind.BMissing:
        noteTrackedNamespaceUse(self, storeRefAsPtr<Pinned<AstEImport>>(im)!.namespaceRef);
        break;
      case BKind.BObject: {
        const obj = data2.value;
        if (
          tryTrackDynamicImportDestructure(
            self,
            storeRefAsPtr<Pinned<AstEImport>>(im)!.namespaceRef,
            [storeRefAsPtr<Pinned<AstEImport>>(im)!.importRecordIndex],
            storeRefAsPtr<Pinned<BObject>>(obj)!.getProperties(),
            false,
          ) !== null
        )
          noteTrackedNamespaceUse(self, storeRefAsPtr<Pinned<AstEImport>>(im)!.namespaceRef);
        break;
      }
      case BKind.BIdentifier: {
        const local = storeRefAsPtr<Pinned<AstBIdentifier>>(data2.value)!.ref;
        if (self.importItemsForNamespace.containsKey(local, autoHashContextCtxHash_AstRef)) continue;
        registerDynamicImportNamespaceLocal(self, local, b.binding.loc, storeRefAsPtr<Pinned<AstEImport>>(im)!.importRecordIndex);
        noteTrackedNamespaceUse(self, storeRefAsPtr<Pinned<AstEImport>>(im)!.namespaceRef);
        break;
      }
    }
  }
}

/**
 * `require("str")` of an ES module returns its (wrapped or split-out)
 * namespace, so the same referenced-export tracking as `import()`
 * applies. Mints a namespace ref for the record so
 * `tryTrackDynamicImportDestructure` / `maybeRewritePropertyAccess`
 * can record aliases against it.
 */
export function requireNamespaceRef<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, req: RequireString): AstRef | null {
  if (!self.options.bundle || genericIndexOptionalGet(req.unwrappedId) !== null) return null;
  const ns = newSymbol(self, AstSymbolKind.Other, letters("require_ns"));
  vecAppend<AstRef>(moduleScopeMut(self).generated, ns);
  self.importItemsForNamespace.insert(ns, pinned(StringArrayHashMap.default2<LocRef>()));
  self.dynamicImportNamespaceLocals.insert(ns, pinned(vecOf([req.importRecordIndex])));
  self.dynamicImportCopiedLocals.insertTrue(ns, true, autoHashContextCtxEql_AstRef);
  self.importsToConvertFromDynamicImport.push(new DeferredImportNamespace(new LocRef(LOC_EMPTY, ns), req.importRecordIndex, null));
  return ns;
}

export function transposeImport<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, arg: Expr, state: Pinned<TransposeState>): Expr {
  // The argument must be a string
  const str_ = dataAsEString(arg.data);
  if (str_ !== null) {
    const str = str_ as Pinned<EString>;
    // Ignore calls to import() if the control flow is provably dead here.
    // We don't want to spend time scanning the required files if they will
    // never be used.
    if (self.isControlFlowDead) return newExpr(self, new Null(), arg.loc, ownIntoDataStore);
    const importRecordIndex = addImportRecord(self, ImportKind.Dynamic, arg.loc, storeRefAsPtr<Pinned<EString>>(str)!.slice());
    const loader = state.importLoader;
    if (loader !== null) {
      const ref = new Ref<ImportRecordList>(self.importRecords);
      const result = importRecordListItemsMut(ref);
      self.importRecords = ref.value;
      result[importRecordIndex].loader = loader as Loader | null;
    }
    const ref = new Ref<ImportRecordList>(self.importRecords);
    const result = importRecordListItemsMut(ref);
    self.importRecords = ref.value;
    if ((state.isAwaitTarget && self.fnOrArrowDataVisit.tryBodyCount !== 0) || state.isThenCatchTarget) {
      result[importRecordIndex].flags = (result[importRecordIndex].flags | FLAGS_HANDLES_IMPORT_ERRORS) >>> 0;
    } else {
      result[importRecordIndex].flags = (result[importRecordIndex].flags & ~FLAGS_HANDLES_IMPORT_ERRORS) >>> 0;
    }
    self.importRecordsForCurrentPart.push(importRecordIndex);
    // Mint a namespace symbol for this import() so that property
    // accesses / destructuring of the awaited result can be recorded
    // and the importee's unobserved exports tree-shaken. It counts as
    // escaped unless exactly the consumer of this expression (`sLocal`,
    // `maybeRewritePropertyAccess`, `.then`, …) notes a tracked use.
    let namespaceRef: AstRef;
    if (self.options.bundle && self.options.outputFormat !== Format.InternalBakeDev) {
      const pathName = PathName.init(storeRefAsPtr<Pinned<EString>>(str)!.slice());
      const s = ArenaString.newIn();
      s.writeStr(`import_${displayed(fmtIdentifier(pathName.nonUniqueNameStringBase()))}`)!;
      const name = bytesNear(s.intoBumpStr());
      const ns = newSymbol(self, AstSymbolKind.Other, name);
      vecAppend<AstRef>(moduleScopeMut(self).generated, ns);
      self.importItemsForNamespace.insert(ns, pinned(StringArrayHashMap.default2<LocRef>()));
      // The synthetic ref is not a source-visible name, so a
      // direct `eval()` in this scope cannot observe it.
      self.importsToConvertFromDynamicImport.push(new DeferredImportNamespace(new LocRef(arg.loc, ns), importRecordIndex, null));
      namespaceRef = ns;
    } else {
      namespaceRef = REF_NONE;
    }
    return newExpr(
      self,
      pinned(new AstEImport(/* expr */ arg, state.importOptions, importRecordIndex, namespaceRef)),
      state.loc,
      ownIntoDataStore,
    );
  }
  if (self.options.warnAboutUnbundledModules) {
    // Use a debug log so people can see this if they want to
    const r = rangeOfIdentifier(self.source, state.loc);
    pLog(self).addRangeDebug(self.source, r, THIS_IMPORT_EXPRESSION);
  }
  failureOf(() => checkDynamicSpecifier(self, arg, arg.loc, "import()"), ThrownJsParserErrorError);
  return newExpr(
    self,
    pinned(new AstEImport(/* expr */ arg, state.importOptions, /* importRecordIndex */ 0xffffffff, /* namespaceRef */ REF_NONE)),
    state.loc,
    ownIntoDataStore,
  );
}

function transposeRequireResolve<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, arg: Expr, requireResolveRef: Expr): Expr {
  // The argument must be a string
  if (arg.data.kind === AstExprDataKind.EString) return transposeRequireResolveKnownString(self, arg, requireResolveRef.loc);
  if (self.options.warnAboutUnbundledModules) {
    // Use a debug log so people can see this if they want to
    const r = rangeOfIdentifier(self.source, arg.loc);
    pLog(self).addRangeDebug(self.source, r, THIS_REQUIRE_RESOLVE);
  }
  failureOf(() => checkDynamicSpecifier(self, arg, arg.loc, "require.resolve()"), ThrownJsParserErrorError);
  const args = pinned(vecInitOne2(arg));
  return newExpr(
    self,
    pinned(
      new Call(
        /* target */ requireResolveRef,
        args.moved(),
        /* optionalChain */ null,
        CallKind.AsPrinted,
        /* closeParenLoc */ LOC_EMPTY,
        /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
        /* wasJsxElement */ false,
      ),
    ),
    arg.loc,
    ownIntoDataStore,
  );
}

export function transposeRequireResolveKnownString<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, arg: Expr, loc: Loc): Expr {
  // Ignore calls to import() if the control flow is provably dead here.
  // We don't want to spend time scanning the required files if they will
  // never be used.
  if (self.isControlFlowDead) return newExpr(self, new Null(), arg.loc, ownIntoDataStore);
  const importRecordIndex = addImportRecord(
    self,
    ImportKind.RequireResolve,
    arg.loc,
    storeRefAsPtr<Pinned<EString>>(dataEString(arg.data)!)!.string(),
  );
  const ref = new Ref<ImportRecordList>(self.importRecords);
  const result = importRecordListItemsMut(ref);
  self.importRecords = ref.value;
  if (self.fnOrArrowDataVisit.tryBodyCount !== 0) {
    result[importRecordIndex].flags = (result[importRecordIndex].flags | FLAGS_HANDLES_IMPORT_ERRORS) >>> 0;
  } else {
    result[importRecordIndex].flags = (result[importRecordIndex].flags & ~FLAGS_HANDLES_IMPORT_ERRORS) >>> 0;
  }
  self.importRecordsForCurrentPart.push(importRecordIndex);
  // .leading_interior_comments = arg.getString().
  return newExpr<TYPESCRIPT, false, RequireResolveString>(self, importRecordIndex, loc, requireResolveStringIntoDataStore);
}

export function transposeRequire<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, arg: Expr, state: Pinned<TransposeState>): Expr {
  if (!self.options.features.allowRuntime) {
    const target = valueForRequire(self, arg.loc);
    const args = pinned(vecInitOne2(arg));
    return newExpr(
      self,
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
      arg.loc,
      ownIntoDataStore,
    );
  }
  const data = arg.data;
  if (data.kind === AstExprDataKind.EString) {
    const str_ = data.value;
    // Ignore calls to require() if the control flow is provably dead here.
    // We don't want to spend time scanning the required files if they will
    // never be used.
    if (self.isControlFlowDead) return new Expr(arg.loc, nullExprData());
    storeRefAsPtr<Pinned<EString>>(str_)!.resolveRopeIfNeeded();
    const pathname = storeRefAsPtr<Pinned<EString>>(str_)!.string();
    const path = pinned(Path.init(pathname));
    const handlesImportErrors = self.fnOrArrowDataVisit.tryBodyCount !== 0;
    // For unwrapping CommonJS into ESM to fully work
    // we must also unwrap requires into imports.
    // We cannot unwrap a require wrapped in a try/catch because
    // import statements cannot be wrapped in a try/catch and
    // require cannot return a promise.
    const holds =
      self.options.features.unwrapCommonjsToEsm &&
      (self.unwrapAllRequires ||
        isSomeAnd(pathPackageName(path), pathPackageName2 => self.options.features.shouldUnwrapRequire(pathPackageName2)));
    const shouldUnwrapRequire = holds && !handlesImportErrors;
    if (shouldUnwrapRequire) {
      const importRecordIndex = addImportRecordByRangeAndPath(self, ImportKind.Stmt, self.source.rangeOfString(arg.loc), path);
      const ref = new Ref<ImportRecordList>(self.importRecords);
      const result = importRecordListItemsMut(ref);
      self.importRecords = ref.value;
      if (handlesImportErrors) result[importRecordIndex].flags = (result[importRecordIndex].flags | FLAGS_HANDLES_IMPORT_ERRORS) >>> 0;
      else result[importRecordIndex].flags = (result[importRecordIndex].flags & ~FLAGS_HANDLES_IMPORT_ERRORS) >>> 0;
      // Note that this symbol may be completely removed later.
      const pathName = PathName.init(pathname);
      // Render the sanitized-identifier formatter into the bump arena.
      const buf = ArenaString.newIn();
      buf.writeStr(`${displayed(fmtIdentifier(pathName.nonUniqueNameStringBase()))}`)!;
      const name = bytesNear(buf.intoBumpStr());
      const namespaceRef = newSymbol(self, AstSymbolKind.Other, name);
      self.importsToConvertFromRequire.push(new DeferredImportNamespace(new LocRef(arg.loc, namespaceRef), importRecordIndex, null));
      self.importItemsForNamespace.insert(namespaceRef, pinned(StringArrayHashMap.default2<LocRef>()));
      recordUsage(self, namespaceRef);
      if (!state.isRequireImmediatelyAssignedToDecl)
        return newExpr<TYPESCRIPT, false, AstEIdentifier>(self, namespaceRef, arg.loc, identifierIntoDataStore);
      const unwrappedId = genericIndexToOptional(genericIndexInit(self.importsToConvertFromRequire.length - 1));
      return newExpr(self, new RequireString(importRecordIndex, unwrappedId), state.loc, ownIntoDataStore);
    }
    const importRecordIndex = addImportRecordByRangeAndPath(self, ImportKind.Require, self.source.rangeOfString(arg.loc), path);
    const ref = new Ref<ImportRecordList>(self.importRecords);
    const result = importRecordListItemsMut(ref);
    self.importRecords = ref.value;
    if (handlesImportErrors) result[importRecordIndex].flags = (result[importRecordIndex].flags | FLAGS_HANDLES_IMPORT_ERRORS) >>> 0;
    else result[importRecordIndex].flags = (result[importRecordIndex].flags & ~FLAGS_HANDLES_IMPORT_ERRORS) >>> 0;
    self.importRecordsForCurrentPart.push(importRecordIndex);
    if (self.options.features.listsLoads && self.whileLoading.functionsAround === 0) self.whileLoading.requires.push(importRecordIndex);
    return newExpr(self, new RequireString(importRecordIndex, 0xffffffff), state.loc, ownIntoDataStore);
  }
  failureOf(() => checkDynamicSpecifier(self, arg, arg.loc, "require()"), ThrownJsParserErrorError);
  recordUsageOfRuntimeRequire(self);
  const target = valueForRequire(self, arg.loc);
  const args = pinned(vecInitOne2(arg));
  return newExpr(
    self,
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
    arg.loc,
    ownIntoDataStore,
  );
}

export function shouldUnwrapCommonjsToEsm<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>): boolean {
  return self.options.features.unwrapCommonjsToEsm;
}

export function isDeoptimizedCommonjs<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>): boolean {
  return isDeoptimizedCommonJs(self);
}

export function deoptimizeCommonjsNamedExports<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>): void {
  deoptimizeCommonJsNamedExports(self);
}

function clearSymbolUsagesFromDeadPart<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, part: Pinned<Part>): void {
  const symbolUseRefs = part.symbolUses.getKeys();
  const symbolUseValues = part.symbolUses.getValues<u32, Vec<Use>, u32>();
  const symbols = self.symbols.all();
  const count = Math.min(symbolUseRefs.length, symbolUseValues.length);
  for (let i = 0; i < count; i++) {
    const ref = symbolUseRefs[i];
    const prev = symbolUseValues[i];
    symbols[refInnerIndex(ref)].useCountEstimate = Math.max(symbols[refInnerIndex(ref)].useCountEstimate - useCountEstimate(prev), 0);
  }
  const declaredRefs = part.declaredSymbols.refs();
  for (const declared of declaredRefs) symbols[refInnerIndex(declared)].useCountEstimate = 0;
}

function takeScopeUses<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>): ScopeUseList {
  if (!self.trackScopeUses) return ScopeUseList.default();
  // Pushed first in the visit pass and never popped.
  const next = Math.max(self.visitScopeCount - 1, 0);
  const scope = moduleScopeMut(self);
  scope.visitSpan = [scope.visitSpan[0], next];
  const spans = pinned(roomy<ScopeUseSpan>(self.spanUses.length + 2));
  const all = self.spanUses.all();
  for (const [scope, symbol] of all) {
    const x = scope !== null ? storeRefAsPtr<Pinned<Scope>>(scope)!.getVisitSpan() : null;
    const scopeUseSpan = x !== null ? new ScopeUseSpan(symbol, x[0], x[1]) : ScopeUseSpan.wholeFile(symbol);
    spans.push(scopeUseSpan);
  }
  // `module.exports` prints as `exports`, `exports` may print as
  // `module.exports`.
  spans.push(ScopeUseSpan.wholeFile(refInnerIndex(self.exportsRef)));
  spans.push(ScopeUseSpan.wholeFile(refInnerIndex(self.moduleRef)));
  // The parser may print a temporary or helper it generated in a deeper
  // scope than it referenced it in; not so its generated import items.
  generated(self.symbols.all(), moduleScope(self), spans);
  sortPart(spans.room, 0, spans.length, (x, y) => x.cmp(y));
  spans.dedup((x, y) => x.equals(y));
  const list = new ScopeUseList(true, pinned(astAllocVecFromSlice(self.scopeUses.all())), pinned(astAllocVecFromSlice(spans.all())));
  self.scopeUses.length = 0;
  return list;
}

function generated(symbols: Lasting<Pinned<AstSymbol>[]>, scope: Pinned<Scope>, spans: Pinned<Vec<ScopeUseSpan>>): void {
  for (const ref_ of vecSlice<Vec<AstRef>, u64>(scope.generated)) {
    if (symbols[refInnerIndex(ref_)].kind !== AstSymbolKind.Import) spans.push(ScopeUseSpan.wholeFile(refInnerIndex(ref_)));
  }
  for (const child of vecSlice<Vec<Pinned<Scope>>, Pinned<Scope>>(scope.children)) {
    generated(symbols, storeRefAsPtr<Pinned<Scope>>(child)!, spans);
  }
}

function computeCharacterFrequency<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>): Lasting<i32[]> | null {
  if (!self.options.features.minifyIdentifiers || isSourceRuntime(self)) return null;
  // Add everything in the file to the histogram
  const freq = filled64I32(0);
  charFreqScan(freq, cowDeref_U8s(self.source.contents), 1);
  // Subtract out all comments
  for (const commentRange of self.lexer.allComments.all()) charFreqScan(freq, self.source.textForRange(commentRange), -1);
  // Subtract out all import paths
  for (const record of importRecordListItems(self.importRecords)) charFreqScan(freq, record.path.text, -1);
  visit(self.symbols.all(), freq, moduleScope(self));
  // TODO: mangledProps
  return freq.slice();
}

function visit(symbols: Lasting<Pinned<AstSymbol>[]>, charFreq: Lasting<i32[]>, scope: Pinned<Scope>): void {
  let iterator = membersIter(scope.members);
  for (;;) {
    const ref = new Ref<MembersIter>(iterator);
    const result = membersIterNext(ref);
    iterator = ref.value;
    if (result === null) break;
    const member = result[1];
    const symbol = symbols[refInnerIndex(member.ref_)];
    if (symbol.slotNamespace() !== SlotNamespace.MustNotBeRenamed) charFreqScan(charFreq, symbol.originalName, 0 - symbol.useCountEstimate);
  }
  const ref = refToNullable(scope.labelRef);
  if (ref !== null) {
    const symbol = symbols[refInnerIndex(ref)];
    if (symbol.slotNamespace() !== SlotNamespace.MustNotBeRenamed)
      charFreqScan(charFreq, symbol.originalName, (0 - symbol.useCountEstimate - 1) | 0);
  }
  for (const child of vecSlice<Vec<Pinned<Scope>>, Pinned<Scope>>(scope.children)) {
    visit(symbols, charFreq, storeRefAsPtr<Pinned<Scope>>(child)!);
  }
}

/**
 * Bump-allocate a binding payload and wrap it in `Binding`.
 *
 * If a caller needs to wrap an already-stored payload, construct
 * `Binding { loc, data }` directly.
 */
export function b<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean, T_ extends { allocIntoB(): B }>(
  self: P<TYPESCRIPT, SCAN_ONLY>,
  t: T_,
  loc: Loc,
): Binding {
  return Binding.alloc(t, loc);
}

export function recordExportedBinding<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, binding: Binding): void {
  const data = binding.data;
  switch (data.kind) {
    case BKind.BMissing:
      return;
    case BKind.BIdentifier: {
      const ident = data.value;
      const ident2 = storeRefGet(ident);
      // `Symbol.originalName` is an arena-owned `StoreStr` valid for 'a.
      const name = self.symbols.room[refInnerIndex(ident2.ref)].originalName;
      unfailing(() => recordExport(self, binding.loc, name, ident2.ref), ThrownJsParserErrorError);
      return;
    }
    case BKind.BArray: {
      const array = data.value;
      for (const prop of storeRefAsPtr<Pinned<BArray>>(array)!.items) recordExportedBinding(self, prop.binding);
      return;
    }
    case BKind.BObject: {
      const obj = data.value;
      for (const prop of storeRefAsPtr<Pinned<BObject>>(obj)!.properties) recordExportedBinding(self, prop.value);
      return;
    }
  }
}

export function recordExport<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, loc: Loc, alias: Bytes, ref: AstRef): void {
  const name = self.namedExports.get(alias);
  if (name !== null) {
    // Duplicate exports are an error
    const text: Cow<Bytes, Pinned<Buf>> = {
      kind: CowKind.Owned,
      value: Buf.ofText(`"${asUtf8(alias)}" was originally exported here`),
    };
    const location = Location.initOrNull(self.source, rangeOfIdentifier(self.source, name.aliasLoc));
    const notes: Lasting<AstData[]> = [new AstData(text, location)];
    pLog(self).addRangeErrorFmtWithNotes(
      self.source,
      rangeOfIdentifier(self.source, loc),
      notes,
      `Multiple exports with the same name "${asUtf8(trim(alias, letters("\"'")))}"`,
    );
  } else if (!isDeoptimizedCommonJs(self)) {
    self.namedExports.put(alias, new NamedExport(ref, loc));
  }
}

function isDeoptimizedCommonJs<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>): boolean {
  "use inline";
  return self.commonjsNamedExportsDeoptimized && self.commonjsNamedExports.inner.count() > 0;
}

export function recordUsage<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, ref_: AstRef): void {
  recordUsageImpl(self, ref_, true);
}

export function recordScopeUse<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(self: P<TYPESCRIPT, SCAN_ONLY>, ref_: AstRef): void {
  if (!self.trackScopeUses) return;
  const symbol = refInnerIndex(ref_);
  const scope = self.currentScope;
  if (storeRefAsPtr<Pinned<Scope>>(scope)!.visitSpan[0] === 0xffffffff) {
    // The parse pass (TypeScript decorator metadata resolves type
    // names then): no scope numbering yet.
    self.spanUses.push([null, symbol]);
  } else if (storeRefAsPtr<Pinned<Scope>>(scope)!.kind === AstScopeKind.ClassBody) {
    // A field initializer is visited in the class body scope but may
    // be printed inside the constructor.
    let holds: boolean = false;
    if (self.spanUses.length > 0) {
      const spanUse = self.spanUses.room[self.spanUses.length - 1];
      const storeRef = spanUse[0];
      holds = storeRef !== null && storeRefEq(storeRef, scope) && spanUse[1] === symbol;
    }
    if (!holds) self.spanUses.push([scope, symbol]);
  } else {
    const point = new ScopeUse(storeRefAsPtr<Pinned<Scope>>(scope)!.visitSpan[0], symbol);
    if (!(self.scopeUses.length > 0 && self.scopeUses.room[self.scopeUses.length - 1].equals(point))) self.scopeUses.push(point);
  }
  for (const classBody of self.fieldInitClassBodies.all()) {
    let holds: boolean = false;
    if (self.spanUses.length > 0) {
      const spanUse = self.spanUses.room[self.spanUses.length - 1];
      const storeRef = spanUse[0];
      holds = storeRef !== null && storeRefEq(storeRef, classBody) && spanUse[1] === symbol;
    }
    if (!holds) self.spanUses.push([classBody, symbol]);
  }
}

function existingPartUse<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, ref_: AstRef): Aim<Use> | null {
  const at = refInnerIndex(ref_);
  if (at >= self.partUseSlot.length) return null;
  const slot = self.partUseSlot.room[at];
  if (int(slot >> 32n) !== self.partGeneration) return null;
  const at2 = int(slot & 0xffffffffn);
  return new ToPlace<u32>(
    () => self.partUses.room[at2][1],
    x => {
      self.partUses.room[at2] = [self.partUses.room[at2][0], x];
    },
  );
}

/** Drop the current part's uses of `ref_`. */
export function forgetPartUse<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, ref_: AstRef): void {
  "use inline";
  const at = refInnerIndex(ref_);
  if (at < self.partUseSlot.length) self.partUseSlot.room[at] = 0n;
}

/** The current part's uses as a map; starts the next part. */
function takeImportSymbolPropertyUses<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
): Pinned<ArrayHashMap<AstRef, Pinned<StringHashMap<PropertyUse, Vec<PropertyUse>, typeof OfBytes3>>>> {
  const uses = pinned(self.importSymbolPropertyUses.moved());
  self.importSymbolPropertyUses.become(
    ArrayHashMap.default2<AstRef, Pinned<StringHashMap<PropertyUse, Vec<PropertyUse>, typeof OfBytes3>>, AutoContext, typeof AutoContext>(
      AutoContext,
    ),
  );
  return uses;
}

export function takeSymbolUses<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>): ArrayHashMap<AstRef, Use> {
  const map = pinned(self.symbolUses.moved());
  self.symbolUses.become(ArrayHashMap.default2<AstRef, Use, AutoContext, typeof AutoContext>(AutoContext));
  map.clearRetainingCapacity();
  map.ensureTotalCapacity(self.partUses.length);
  const generation = wrapU64(u64(self.partGeneration) << 32n);
  const all = self.partUses.all();
  for (let at = 0; at < all.length; at++) {
    const [ref_, use_] = all[at];
    if (self.partUseSlot.room[refInnerIndex(ref_)] === (generation | u64(at)))
      map.putAssumeCapacity(ref_, use_, autoContextHash_AstRef, autoContextEql_AstRef);
  }
  self.partUses.length = 0;
  self.partGeneration = (self.partGeneration + 1) >>> 0;
  return map.moved();
}

/**
 * `scope_use = false`: the reference can never be captured by renaming
 * another binding (an unbound global, whose name every scope already
 * avoids), so `scopeUses` skips it.
 */
export function recordUsageImpl<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  self: P<TYPESCRIPT, SCAN_ONLY>,
  ref_: AstRef,
  scopeUse: boolean,
): void {
  if (self.isRevisitForSubstitution) return;
  // The use count stored in the symbol is used for generating symbol names
  // during minification. These counts shouldn't include references inside dead
  // code regions since those will be culled.
  if (self.isControlFlowDead && self.inDeletedExport) {
    const index = refInnerIndex(ref_);
    if (!self.usedByDeletedExports.all().includes(index)) self.usedByDeletedExports.push(refInnerIndex(ref_));
  }
  if (!self.isControlFlowDead) {
    const at = refInnerIndex(ref_);
    self.symbols.room[at].useCountEstimate = (self.symbols.room[at].useCountEstimate + 1) >>> 0;
    const i = refInnerIndex(ref_);
    if (i >= self.partUseSlot.length) self.partUseSlot.resize(self.symbols.length, 0n);
    const slot = self.partUseSlot.room[i];
    let index: usize;
    if (int(slot >> 32n) === self.partGeneration) {
      index = int(slot & 0xffffffffn);
    } else {
      const index2 = self.partUses.length;
      self.partUseSlot.room[i] = wrapU64(u64(self.partGeneration) << 32n) | u64(index2);
      self.partUses.push([ref_, 0]);
      index = index2;
    }
    const ref = new Ref<u32>(self.partUses.room[index][1]);
    useAddScoped(ref, 1);
    self.partUses.room[index] = [self.partUses.room[index][0], ref.value];
    if (scopeUse) recordScopeUse(self, ref_);
  }
  // The correctness of TypeScript-to-JavaScript conversion relies on accurate
  // symbol use counts for the whole file, including dead code regions. This is
  // tracked separately in a parser-only data structure.
  if (self.typescript) {
    const at = refInnerIndex(ref_);
    self.tsUseCounts.room[at] = (self.tsUseCounts.room[at] + 1) >>> 0;
  }
}

/**
 * Marks the root of the link chain, the symbol `symbol::Map.follow`
 * returns. A block `var n` hoisted onto a parameter `n` is a linked ref
 * of the same variable.
 */
export function recordAssignment<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, ref_: AstRef): void {
  const root = followSymbols(self.symbols.all(), ref_);
  self.symbols.room[refInnerIndex(root)].setHasBeenAssignedTo(true);
}

/** See `Symbol.importUsedAsValue`. */
function noteImportUse<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, ref_: AstRef, usedAs: UsedAs): void {
  if (!usedAsIsObject(usedAs) && !self.isControlFlowDead) self.symbols.room[refInnerIndex(ref_)].setImportUsedAsValue(true);
}

/** The renamer follows links before it reads the flag, so pin the whole chain. */
export function setMustNotBeRenamedThroughLinks<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  self: P<TYPESCRIPT, SCAN_ONLY>,
  ref_: AstRef,
): void {
  let ref2 = ref_;
  for (;;) {
    const at = refInnerIndex(ref2);
    const symbol = self.symbols.room[at];
    symbol.setMustNotBeRenamed(true);
    if (!symbol.hasLink()) return;
    ref2 = symbol.link;
  }
}

export function logArrowArgErrors<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  self: P<TYPESCRIPT, SCAN_ONLY>,
  errors: Ref<DeferredArrowArgErrors>,
): void {
  if (errors.value.invalidExprAwait.len > 0) {
    const r = errors.value.invalidExprAwait;
    pLog(self).addRangeError(self.source, r, letters('Cannot use an "await" expression here'));
  }
  if (errors.value.invalidExprYield.len > 0) {
    const r = errors.value.invalidExprYield;
    pLog(self).addRangeError(self.source, r, letters('Cannot use a "yield" expression here'));
  }
}

export function keyNameForError<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(self: P<TYPESCRIPT, SCAN_ONLY>, key: Expr): Bytes {
  "use cold";
  const data = key.data;
  if (data.kind === AstExprDataKind.EString) return storeRefAsPtr<Pinned<EString>>(data.value)!.string();
  if (data.kind === AstExprDataKind.EPrivateIdentifier) {
    const private_ = data.value;
    return loadNameFromRef(self, private_);
  }
  return letters("property");
}

/** This function is very very hot. */
export function handleIdentifier<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  loc: Loc,
  ident: AstEIdentifier,
  originalName: Bytes | null,
  usedAs: UsedAs,
  wasOriginallyIdentifier: boolean,
): Expr {
  if (self.options.features.inlining) {
    const replacement = self.constValues.get(ident, refHash, refEq);
    if (replacement !== null) {
      ignoreUsage(self, ident);
      return replacement;
    }
  }
  // Run-time TypeError per spec; only hard-error when bundling (scope hoisting would hide it).
  if (self.options.bundle && usedAsIsAssignedOrDeleted(usedAs) && self.symbols.room[refInnerIndex(ident)].kind === AstSymbolKind.Import) {
    const r = rangeOfIdentifier(self.source, loc);
    const original = self.symbols.room[refInnerIndex(ident)].originalName;
    pLog(self).addRangeErrorFmt(self.source, r, `Cannot assign to import "${asUtf8(original)}"`);
  }
  // Substitute an EImportIdentifier now if this has a namespace alias
  if (!usedAsIsAssignedOrDeleted(usedAs)) {
    // copy the alias out so the &self.symbols borrow is released
    // before the &mut self calls below.
    const a = self.symbols.room[refInnerIndex(ident)].namespaceAlias;
    const nsAliasOpt: [AstRef, Bytes] | null = a !== null ? [a.value.namespaceRef, a.value.alias] : null;
    if (nsAliasOpt !== null) {
      const [nsRef, aliasPtr] = nsAliasOpt;
      const data = self.refToTsNamespaceMember.get(nsRef, autoHashContextCtxHash_AstRef, autoHashContextCtxEql_AstRef);
      if (data !== null && data.kind === AstTsDataKind.Namespace) {
        const nsMap = storeRefAsPtr<Pinned<StringArrayHashMap<Pinned<TSNamespaceMember>>>>(data.value)!;
        const member = nsMap.get(aliasPtr);
        if (member !== null) {
          const data = member.data;
          switch (data.kind) {
            case AstTsDataKind.EnumNumber: {
              const num = data.value;
              const name = self.symbols.room[refInnerIndex(ident)].originalName;
              return wrapInlinedEnum(self, new Expr(loc, { kind: AstExprDataKind.ENumber, value: newNumber(num) }), name);
            }
            case AstTsDataKind.EnumString: {
              const strPtr = data.value;
              const name = self.symbols.room[refInnerIndex(ident)].originalName;
              return wrapInlinedEnum(self, newExpr(self, storeRefAsPtr<Pinned<EString>>(strPtr)!, loc, intoDataStore), name);
            }
            case AstTsDataKind.Namespace: {
              const map = data.value;
              const target = newExpr(self, identifierInit(nsRef), loc, identifierIntoDataStore);
              const expr = newExpr(
                self,
                pinned(
                  new Dot(
                    target,
                    /* name */ aliasPtr,
                    loc,
                    /* optionalChain */ null,
                    /* canBeRemovedIfUnused */ false,
                    /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
                    /* isImportPropertyUse */ false,
                  ),
                ),
                loc,
                ownIntoDataStore,
              );
              self.tsNamespace.become(new RecentlyVisitedTSNamespace(expr.data, map));
              return expr;
            }
          }
        }
      }
      noteImportUse(self, ident, usedAs);
      return newExpr<TYPESCRIPT, false, ImportIdentifier>(self, newImportIdentifier(ident, true), loc, importIdentifierIntoDataStore);
    }
  }
  // Substitute an EImportIdentifier now if this is an import item
  if (self.isImportItem.containsKey(ident, autoHashContextCtxHash_AstRef)) {
    noteImportUse(self, ident, usedAs);
    return newExpr<TYPESCRIPT, false, ImportIdentifier>(
      self,
      newImportIdentifier(ident, wasOriginallyIdentifier),
      loc,
      importIdentifierIntoDataStore,
    );
  }
  if (self.typescript) {
    const memberData = self.refToTsNamespaceMember.get(ident, autoHashContextCtxHash_AstRef, autoHashContextCtxEql_AstRef);
    if (memberData !== null) {
      const data = memberData as AstTsData;
      switch (data.kind) {
        case AstTsDataKind.EnumNumber: {
          const num = data.value;
          const name = self.symbols.room[refInnerIndex(ident)].originalName;
          return wrapInlinedEnum(self, new Expr(loc, { kind: AstExprDataKind.ENumber, value: newNumber(num) }), name);
        }
        case AstTsDataKind.EnumString: {
          const strPtr = data.value;
          const name = self.symbols.room[refInnerIndex(ident)].originalName;
          return wrapInlinedEnum(self, newExpr(self, storeRefAsPtr<Pinned<EString>>(strPtr)!, loc, intoDataStore), name);
        }
        case AstTsDataKind.Namespace: {
          const map = data.value;
          const expr = new Expr(loc, { kind: AstExprDataKind.EIdentifier, value: ident });
          self.tsNamespace.become(new RecentlyVisitedTSNamespace(expr.data, map));
          return expr;
        }
      }
    }
    // Substitute a namespace export reference now if appropriate
    const nsRef = self.isExportedInsideNamespace.get(ident, autoHashContextCtxHash_AstRef, autoHashContextCtxEql_AstRef);
    if (nsRef !== null) {
      const name = self.symbols.room[refInnerIndex(ident)].originalName;
      recordUsage(self, nsRef);
      const target = newExpr(self, identifierInit(nsRef), loc, identifierIntoDataStore);
      const prop = newExpr(
        self,
        pinned(
          new Dot(
            target,
            name,
            loc,
            /* optionalChain */ null,
            /* canBeRemovedIfUnused */ false,
            /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
            /* isImportPropertyUse */ false,
          ),
        ),
        loc,
        ownIntoDataStore,
      );
      const expr = self.tsNamespace.expr;
      if (expr.kind === AstExprDataKind.EIdentifier && refEql(expr.value, ident)) self.tsNamespace.expr = prop.data;
      return prop;
    }
  }
  if (originalName !== null) {
    const result = unfailing(() => findSymbol(self, loc, originalName), ThrownJsParserErrorError);
    let idClone: AstEIdentifier = ident;
    // Flags ride in `ref_`'s user-bit lane, so re-apply
    // them across the identity write or the visitor's
    // must_keep_due_to_with_stmt / can_be_removed_if_unused /
    // call_can_be_unwrapped_if_unused hints would be silently dropped.
    idClone = refWithUserBitsFrom(result.ref, ident);
    return newExpr<TYPESCRIPT, false, AstEIdentifier>(self, idClone, loc, identifierIntoDataStore);
  }
  return new Expr(loc, { kind: AstExprDataKind.EIdentifier, value: ident });
}

/** `var { a, b } = require("bun:wrap")`. An import statement can't stand in the function that wraps a CommonJS module. */
export function generateRuntimeRequireStmt<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  imports: Bytes,
  parts: Pinned<Vec<Pinned<Part>>>,
): void {
  "use noinline";
  const importRecordId = addImportRecord(self, ImportKind.Require, LOC_EMPTY, IMPORTS_NAME);
  const ref = new Ref<ImportRecordList>(self.importRecords);
  const result = importRecordListItemsMut(ref);
  self.importRecords = ref.value;
  const record = result[importRecordId];
  record.path.namespace = letters("runtime");
  record.flags = (record.flags | FLAGS_IS_INTERNAL) >>> 0;
  const declaredSymbols = pinned(DeclaredSymbolList.default());
  declaredSymbols.ensureTotalCapacity(imports.length);
  const properties = pinned(roomy<Pinned<AstBProperty>>(imports.length));
  for (const import_ of imports) {
    const r = self.runtimeImports.get(import_)!;
    const key = newExpr(
      self,
      pinned(
        new EString(
          /* data */ IMPORTS_ALL_AT_HAND[import_],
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
      new AstBProperty(
        /* flags */ PROPERTY_NONE,
        key,
        /* value */ b(self, pinned(new AstBIdentifier(r)), LOC_EMPTY),
        /* defaultValue */ null,
      ),
    );
    declaredSymbols.appendAssumeCapacity(new DeclaredSymbol(r, true));
  }
  const binding = b(self, pinned(new BObject(properties.all(), true, LOC_EMPTY)), LOC_EMPTY);
  const value = newExpr(self, new RequireString(importRecordId, 0xffffffff), LOC_EMPTY, ownIntoDataStore);
  const decls = pinned(vecInitCapacity<Pinned<Decl>>(1));
  vecAppendAssumeCapacity_Decl(decls, new Decl(binding, value));
  const stmt = pS(self, pinned(new Local(AstSKind.KVar, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), LOC_EMPTY);
  const stmts = storeSliceFromPinned(allocSliceFillWith(1, given => stmt));
  const importRecordIndices = pinned(vecInitOne2<u32>(importRecordId));
  parts.push(
    new Part(
      stmts,
      /* scopes */ [],
      importRecordIndices.moved(),
      declaredSymbols.moved(),
      ArrayHashMap.default2<AstRef, Use, AutoContext, typeof AutoContext>(AutoContext),
      /* importSymbolPropertyUses */ null,
      /* dependencies */ new Vec<Dependency>(),
      /* canBeRemovedIfUnused */ false,
      /* forceTreeShaking */ false,
      PartTag.Runtime,
    ),
  );
}

/** `imports` holds the name of each export and the symbol it is bound to. */
export function generateImportStmt<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  importPath: Bytes,
  imports: Lasting<[Bytes, AstRef][]>,
  parts: Pinned<Vec<Pinned<Part>>>,
  additionalStmt: Stmt | null,
  prefix: Bytes,
  isInternal: boolean,
  tag: PartTag,
): void {
  const importRecordI = addImportRecordByRange(self, ImportKind.Stmt, RANGE_NONE, importPath);
  const ref = new Ref<ImportRecordList>(self.importRecords);
  const result = importRecordListItemsMut(ref);
  self.importRecords = ref.value;
  const importRecord = result[importRecordI];
  if (isInternal) importRecord.path.namespace = letters("runtime");
  if (isInternal) importRecord.flags = (importRecord.flags | FLAGS_IS_INTERNAL) >>> 0;
  else importRecord.flags = (importRecord.flags & ~FLAGS_IS_INTERNAL) >>> 0;
  // Render the sanitized-identifier formatter into the bump arena (same
  // pattern as `transposeRequire` above).
  const base = importRecordListItems(self.importRecords)[importRecordI].path.getName().nonUniqueNameStringBase();
  const buf = ArenaString.newIn();
  buf.writeStr(displayed(fmtIdentifier(base)))!;
  const importPathIdentifier = bytesNear(buf.intoBumpStr());
  const namespaceIdentifier = pinned(new Buf(importPathIdentifier.length + prefix.length));
  namespaceIdentifier.add(prefix);
  namespaceIdentifier.add(importPathIdentifier);
  const namespaceIdentifier2 = vecIntoBumpSlice(namespaceIdentifier);
  const clauseItems = allocSliceFillWith(
    imports.length,
    (given: usize): Pinned<ClauseItem> =>
      new ClauseItem(/* alias */ NOTHING, /* aliasLoc */ locDefault(), /* name */ LocRef.default(), /* originalName */ NOTHING),
  );
  const declaredSymbols = pinned(DeclaredSymbolList.default());
  declaredSymbols.ensureTotalCapacity(imports.length + 1);
  const namespaceRef = newSymbol(self, AstSymbolKind.Other, namespaceIdentifier2);
  declaredSymbols.appendAssumeCapacity(new DeclaredSymbol(namespaceRef, true));
  vecAppend<AstRef>(moduleScopeMut(self).generated, namespaceRef);
  const count = Math.min(imports.length, clauseItems.length);
  for (let i = 0; i < count; i++) {
    const [aliasName, ref_] = imports[i];
    const clauseItem = clauseItems[i];
    clauseItem.become(
      new ClauseItem(aliasName, /* aliasLoc */ locDefault(), /* name */ new LocRef(locDefault(), ref_), /* originalName */ aliasName),
    );
    declaredSymbols.appendAssumeCapacity(new DeclaredSymbol(ref_, true));
    // ensure every e_import_identifier holds the namespace
    if (self.options.features.hotModuleReloading) {
      const at = refInnerIndex(ref_);
      const symbol = self.symbols.room[at];
      if (symbol.namespaceAlias === null)
        symbol.namespaceAlias = astBox_NamespaceAlias(
          new NamespaceAlias(namespaceRef, aliasName, /* wasOriginallyPropertyAccess */ false, importRecordI),
        );
    }
    self.isImportItem.insertTrue(ref_, true, autoHashContextCtxEql_AstRef);
    self.namedImports.put(
      ref_,
      pinned(
        new NamedImport(
          /* localPartsWithUses */ astAllocVec<u32>(),
          aliasName,
          /* aliasLoc */ locDefault(),
          namespaceRef,
          importRecordI,
          /* aliasIsStar */ false,
          /* isExported */ false,
        ),
      ),
      autoContextHash_AstRef,
      autoContextEql_AstRef,
    );
  }
  const importStmt = pS(
    self,
    pinned(
      new AstSImport(
        namespaceRef,
        /* defaultName */ null,
        storeSliceFromPinned(clauseItems),
        /* starNameLoc */ LOC_EMPTY,
        importRecordI,
        /* isSingleLine */ true,
        /* phaseDefer */ false,
      ),
    ),
    locDefault(),
  );
  const stmts = allocSliceFillWith(1 + bitOf(additionalStmt !== null), (given: usize): Stmt => importStmt);
  if (additionalStmt !== null) stmts[1] = additionalStmt;
  // This import is placed in a part before the main code, however
  // the bundler ends up re-ordering this to be after... The order
  // does not matter as ESM imports are always hoisted.
  //
  // The JSX auto-import only exists to provide `jsx`/`jsxs`/`jsxDEV`/
  // `Fragment`/`createElement` to lowered JSX. When every JSX call is
  // tree-shaken, nothing references this part's declared symbols and the
  // import itself should disappear: the user never wrote it, so keeping
  // it "for side effects" pulls in React for code the user never asked
  // to run. See mark_file_live_step for the matching JsxImport skip.
  const isJsx = tag === PartTag.JsxImport;
  parts.push(
    new Part(
      storeSliceFromPinned(stmts),
      /* scopes */ [],
      vecInitOne2(importRecordI),
      declaredSymbols.moved(),
      ArrayHashMap.default2<AstRef, Use, AutoContext, typeof AutoContext>(AutoContext),
      /* importSymbolPropertyUses */ null,
      /* dependencies */ new Vec<Dependency>(),
      /* canBeRemovedIfUnused */ isJsx,
      /* forceTreeShaking */ isJsx,
      tag,
    ),
  );
}

export function generateReactRefreshImport<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  parts: Pinned<Vec<Pinned<Part>>>,
  importPath: Bytes,
  clauses: Lasting<ReactRefreshImportClause[]>,
): void {
  "use inline";
  if (self.options.features.hotModuleReloading) {
    generateReactRefreshImportHmr(self, parts, importPath, clauses, true);
    return;
  }
  generateReactRefreshImportHmr(self, parts, importPath, clauses, false);
}

function generateReactRefreshImportHmr<TYPESCRIPT extends boolean, HOT_MODULE_RELOADING extends Exact<boolean>>(
  self: P<TYPESCRIPT, false>,
  parts: Pinned<Vec<Pinned<Part>>>,
  importPath: Bytes,
  clauses: Lasting<ReactRefreshImportClause[]>,
  hotModuleReloading: HOT_MODULE_RELOADING,
): void {
  // If `hotModuleReloading`, we are going to generate a require call:
  //
  //     const { $RefreshSig$, $RefreshReg$ } = require("react-refresh/runtime")`
  //
  // Otherwise we are going to settle on an import statement. Using
  // require is fine in HMR bundling because `react-refresh` itself is
  // already a CommonJS module, and it will actually be more efficient
  // at runtime this way.
  const importRecordIndex = addImportRecordByRange(self, ImportKind.Stmt, RANGE_NONE, importPath);
  // Const generics can't select a type
  // for a local, so we keep two arena vecs and only fill the one the
  // const-generic arm selects (the other stays empty / zero-cost).
  const len = 1 + bitOf(self.reactRefresh.registerUsed) + bitOf(self.reactRefresh.signatureUsed);
  const itemsHmr = pinned(roomy<Pinned<AstBProperty>>(hotModuleReloading ? len : 0));
  const itemsImport = pinned(roomy<Pinned<ClauseItem>>(hotModuleReloading ? 0 : len));
  const declaredSymbols = pinned(DeclaredSymbolList.default());
  declaredSymbols.ensureTotalCapacity(len);
  const namespaceRef = newSymbol(self, AstSymbolKind.Other, letters("RefreshRuntime"));
  declaredSymbols.appendAssumeCapacity(new DeclaredSymbol(namespaceRef, true));
  vecAppend<AstRef>(moduleScopeMut(self).generated, namespaceRef);
  for (const entry of clauses) {
    if (entry.enabled) {
      if (hotModuleReloading) {
        const key = newExpr(self, pinned(EString.init(entry.name)), LOC_EMPTY, ownIntoDataStore);
        itemsHmr.push(
          new AstBProperty(
            /* flags */ 0,
            key,
            /* value */ b(self, pinned(new AstBIdentifier(entry.ref)), LOC_EMPTY),
            /* defaultValue */ null,
          ),
        );
      } else {
        itemsImport.push(
          new ClauseItem(/* alias */ entry.name, /* aliasLoc */ locDefault(), /* name */ new LocRef(locDefault(), entry.ref), entry.name),
        );
      }
      declaredSymbols.appendAssumeCapacity(new DeclaredSymbol(entry.ref, true));
      self.isImportItem.insertTrue(entry.ref, true, autoHashContextCtxEql_AstRef);
      self.namedImports.put(
        entry.ref,
        pinned(
          new NamedImport(
            /* localPartsWithUses */ astAllocVec<u32>(),
            /* alias */ entry.name,
            /* aliasLoc */ LOC_EMPTY,
            namespaceRef,
            importRecordIndex,
            /* aliasIsStar */ false,
            /* isExported */ false,
          ),
        ),
        autoContextHash_AstRef,
        autoContextEql_AstRef,
      );
    }
  }
  let stmt: Stmt;
  if (hotModuleReloading) {
    const binding = b(self, pinned(new BObject(itemsHmr.all(), false, LOC_EMPTY)), LOC_EMPTY);
    const decls = pinned(
      vecFromSlice_Decl([new Decl(binding, newExpr(self, new RequireString(importRecordIndex, 0xffffffff), LOC_EMPTY, ownIntoDataStore))]),
    );
    stmt = pS(self, pinned(new Local(AstSKind.KConst, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), LOC_EMPTY);
  } else {
    stmt = pS(
      self,
      pinned(
        new AstSImport(
          namespaceRef,
          /* defaultName */ null,
          itemsImport.all(),
          /* starNameLoc */ LOC_EMPTY,
          importRecordIndex,
          /* isSingleLine */ false,
          /* phaseDefer */ false,
        ),
      ),
      LOC_EMPTY,
    );
  }
  const stmt2 = stmt;
  const stmts = allocSliceFillWith(1, given => stmt2);
  parts.push(
    new Part(
      storeSliceFromPinned(stmts),
      /* scopes */ [],
      /* importRecordIndices */ vecInitOne2<u32>(importRecordIndex),
      declaredSymbols.moved(),
      ArrayHashMap.default2<AstRef, Use, AutoContext, typeof AutoContext>(AutoContext),
      /* importSymbolPropertyUses */ null,
      /* dependencies */ new Vec<Dependency>(),
      /* canBeRemovedIfUnused */ false,
      /* forceTreeShaking */ false,
      PartTag.Runtime,
    ),
  );
}

export function substituteSingleUseSymbolInStmt<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  stmt: Stmt,
  ref: AstRef,
  replacement: Expr,
): boolean {
  // `StmtData` stores `StoreRef<S::*>` (Copy NonNull); matching by value yields
  // an owned `StoreRef` whose `DerefMut` reaches the underlying arena slot,
  // so writing to `*expr` below mutates the AST in place.
  let expr2: Aim<Expr>;
  {
    const data = stmt.data;
    switch (data.kind) {
      case AstStmtDataKind.SExpr: {
        const exp = data.value;
        const sexpr = storeRefAsPtr<Pinned<SExpr>>(exp)!;
        expr2 = new ToValueOfSExpr(sexpr);
        break;
      }
      case AstStmtDataKind.SThrow: {
        const throw_ = data.value;
        const throw2 = storeRefAsPtr<Pinned<Throw>>(throw_)!;
        expr2 = new ToValueOfThrow(throw2);
        break;
      }
      case AstStmtDataKind.SReturn: {
        const ret = data.value;
        const return_ = storeRefAsPtr<Pinned<Return>>(ret)!;
        if (return_.value !== null) {
          // `const value = call(); return value` is not a tail call. `return call()` is one, and it drops the frame of the function.
          if (
            replacement.endsInCall() &&
            return_.value!.anyInTailPosition(last => {
              const data = last.data;
              if (data.kind === AstExprDataKind.EIdentifier) {
                if (isUseOf(self, data.value, ref)) return true;
              }
              return false;
            })
          ) {
            return false;
          }
          expr2 = new ToPlace<Expr>(
            () => return_.value!,
            expr => {
              return_.value = expr as Expr | null;
            },
          );
          break;
        }
        return false;
      }
      case AstStmtDataKind.SIf: {
        const ifStmt = data.value;
        const if_ = storeRefAsPtr<Pinned<AstSIf>>(ifStmt)!;
        expr2 = new ToTestOfIf(if_);
        break;
      }
      case AstStmtDataKind.SSwitch: {
        const switchStmt = data.value;
        const switch_ = storeRefAsPtr<Pinned<Switch>>(switchStmt)!;
        expr2 = new ToTestOfSwitch(switch_);
        break;
      }
      case AstStmtDataKind.SLocal: {
        const local = data.value;
        if (vecLenU32(storeRefAsPtr<Pinned<Local>>(local)!.decls) > 0) {
          const first = vecSliceMut(storeRefAsPtr<Pinned<Local>>(local)!.decls)[0];
          if (first.binding.data.kind === BKind.BIdentifier) {
            if (first.value !== null) {
              expr2 = new ToPlace<Expr>(
                () => first.value!,
                expr => {
                  first.value = expr;
                },
              );
              break;
            }
          }
        }
        return false;
      }
      default:
        return false;
    }
  }
  const expr: Aim<Expr> = expr2;
  // `StoreRef<Expr>: DerefMut` — arena-owned slot, parser holds exclusive
  // access during the single-threaded visit pass.
  const to = expr;
  // Only continue trying to insert this replacement into sub-expressions
  // after the first one if the replacement has no side effects:
  //
  //   // Substitution is ok
  //   let replacement = 123;
  //   return x + replacement;
  //
  //   // Substitution is not ok because "fn()" may change "x"
  //   let replacement = fn();
  //   return x + replacement;
  //
  //   // Substitution is not ok because "x == x" may change "x" due to "valueOf()" evaluation
  //   let replacement = [x];
  //   return (x == x) + replacement;
  //
  const replacementCanBeRemoved = exprCanBeRemovedIfUnused(self, replacement);
  const substituteSingleUseSymbol: Substitution = substituteSingleUseSymbolInExpr(
    self,
    aimed<Expr>(to),
    ref,
    replacement,
    replacementCanBeRemoved,
  );
  if (substituteSingleUseSymbol.kind === SubstitutionKind.Success) {
    const result = substituteSingleUseSymbol.value;
    const data = result.data;
    if (data.kind === AstExprDataKind.EBinary || data.kind === AstExprDataKind.EUnary || data.kind === AstExprDataKind.EIf) {
      const prevSubstituting = self.isRevisitForSubstitution;
      self.isRevisitForSubstitution = true;
      // O(n^2) and we will need to think more carefully about
      // this once we implement syntax compression
      aim<Expr>(to, result);
      const ref = new Ref<Expr>(aimed<Expr>(to));
      visitExpr(self, ref);
      aim<Expr>(to, ref.value);
      self.isRevisitForSubstitution = prevSubstituting;
    } else {
      aim<Expr>(to, result);
    }
    return true;
  }
  return false;
}

function isUseOf<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, used: AstRef, ref: AstRef): boolean {
  if (refEql(used, ref)) return true;
  const at = refInnerIndex(used);
  return refEql(self.symbols.room[at].link, ref);
}

function substituteSingleUseSymbolInExpr<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  expr: Expr,
  ref: AstRef,
  replacement: Expr,
  replacementCanBeRemoved: boolean,
): Substitution {
  if (!isSafeToRecurse(self.stackCheck) || self.reportedStackOverflow) {
    reportStackOverflow(self, expr.loc);
    return { kind: SubstitutionKind.Failure, value: expr };
  }
  // `ExprData` is `Copy`; matching by value yields owned
  // `StoreRef<E::*>` copies whose `DerefMut` writes to the same arena slot,
  // so `e.target = result` mutates the AST in place.
  block: {
    const data = expr.data;
    switch (data.kind) {
      case AstExprDataKind.EIdentifier: {
        const ident = data.value;
        if (isUseOf(self, ident, ref)) {
          ignoreUsage(self, ref);
          return { kind: SubstitutionKind.Success, value: replacement };
        }
        break;
      }
      case AstExprDataKind.ENew: {
        const new_ = data.value;
        const new2 = storeRefAsPtr<Pinned<New>>(new_)!;
        const ref2 = new Ref<Expr>(new2.target);
        const done = substituteSingleUseSymbolInChild(self, ref2, expr, ref, replacement, replacementCanBeRemoved);
        new2.target = ref2.value;
        if (done !== null) return done;
        // Do not substitute our unconditionally-executed value into a branch
        // unless the value itself has no side effects
        if (replacementCanBeRemoved) {
          const all = vecSliceMut(storeRefAsPtr<Pinned<New>>(new_)!.args);
          for (let i = 0; i < all.length; i++) {
            const ref2 = new Ref<Expr>(all[i]);
            const done = substituteSingleUseSymbolInChild(self, ref2, expr, ref, replacement, replacementCanBeRemoved);
            all[i] = ref2.value;
            if (done !== null) return done;
          }
        }
        break;
      }
      case AstExprDataKind.ESpread: {
        const spread = data.value;
        const spread2 = storeRefAsPtr<Pinned<Spread>>(spread)!;
        const ref2 = new Ref<Expr>(spread2.value);
        const done = substituteSingleUseSymbolInChild(self, ref2, expr, ref, replacement, replacementCanBeRemoved);
        spread2.value = ref2.value;
        if (done !== null) return done;
        break;
      }
      case AstExprDataKind.EAwait: {
        const awaitExpr = data.value;
        const await_ = storeRefAsPtr<Pinned<Await>>(awaitExpr)!;
        const ref2 = new Ref<Expr>(await_.value);
        const done = substituteSingleUseSymbolInChild(self, ref2, expr, ref, replacement, replacementCanBeRemoved);
        await_.value = ref2.value;
        if (done !== null) return done;
        break;
      }
      case AstExprDataKind.EYield: {
        const yield_ = data.value;
        let next: Expr =
          storeRefAsPtr<Pinned<Yield>>(yield_)!.value ?? new Expr(expr.loc, { kind: AstExprDataKind.EMissing, value: new AstEMissing() });
        const ref2 = new Ref<Expr>(next);
        const done = substituteSingleUseSymbolInChild(self, ref2, expr, ref, replacement, replacementCanBeRemoved);
        next = ref2.value;
        if (done !== null) {
          storeRefAsPtr<Pinned<Yield>>(yield_)!.value = next;
          // todo: mangle template parts
          return done;
        }
        break;
      }
      case AstExprDataKind.EImport: {
        const import_ = data.value;
        const import2 = storeRefAsPtr<Pinned<AstEImport>>(import_)!;
        const ref2 = new Ref<Expr>(import2.expr);
        const done = substituteSingleUseSymbolInChild(self, ref2, expr, ref, replacement, replacementCanBeRemoved);
        import2.expr = ref2.value;
        if (done !== null) return done;
        // If both the replacement and this expression have no observable side
        // effects, then we can reorder the replacement past this expression
        if (replacementCanBeRemoved && exprCanBeRemovedIfUnused(self, storeRefAsPtr<Pinned<AstEImport>>(import_)!.expr)) {
          return { kind: SubstitutionKind.Continue };
        }
        break;
      }
      case AstExprDataKind.EUnary: {
        const e = data.value;
        switch (storeRefAsPtr<Pinned<Unary>>(e)!.op) {
          case Code.UnPreInc:
          case Code.UnPostInc:
          case Code.UnPreDec:
          case Code.UnPostDec:
          case Code.UnDelete:
            break;
          default: {
            // Do not substitute into an assignment position
            const unary = storeRefAsPtr<Pinned<Unary>>(e)!;
            const ref2 = new Ref<Expr>(unary.value);
            const done = substituteSingleUseSymbolInChild(self, ref2, expr, ref, replacement, replacementCanBeRemoved);
            unary.value = ref2.value;
            if (done !== null) return done;
          }
        }
        break;
      }
      case AstExprDataKind.EDot: {
        const dot = storeRefAsPtr<Pinned<Dot>>(data.value)!;
        const ref2 = new Ref<Expr>(dot.target);
        const done = substituteSingleUseSymbolInChild(self, ref2, expr, ref, replacement, replacementCanBeRemoved);
        dot.target = ref2.value;
        if (done !== null) return done;
        break;
      }
      case AstExprDataKind.EBinary: {
        const e = data.value;
        // Do not substitute into an assignment position
        if (codeBinaryAssignTarget(storeRefAsPtr<Pinned<Binary>>(e)!.op) === AssignTarget.None) {
          const binary = storeRefAsPtr<Pinned<Binary>>(e)!;
          const ref2 = new Ref<Expr>(binary.left);
          const done = substituteSingleUseSymbolInChild(self, ref2, expr, ref, replacement, replacementCanBeRemoved);
          binary.left = ref2.value;
          if (done !== null) return done;
        } else {
          if (!exprCanBeRemovedIfUnused(self, storeRefAsPtr<Pinned<Binary>>(e)!.left)) {
            // Do not reorder past a side effect in an assignment target, as that may
            // change the replacement value. For example, "fn()" may change "a" here:
            //
            //   let a = 1;
            //   foo[fn()] = a;
            //
            // If this is a read-modify-write assignment and the replacement has side
            // effects, don't reorder it past the assignment target. The assignment
            // target is being read so it may be changed by the side effect. For
            // example, "fn()" may change "foo" here:
            //
            //   let a = fn();
            //   foo += a;
            //
            return { kind: SubstitutionKind.Failure, value: expr };
          }
          if (codeBinaryAssignTarget(storeRefAsPtr<Pinned<Binary>>(e)!.op) === AssignTarget.Update && !replacementCanBeRemoved) {
            return { kind: SubstitutionKind.Failure, value: expr };
          }
        }
        // If we get here then it should be safe to attempt to substitute the
        // replacement past the left operand into the right operand.
        const binary = storeRefAsPtr<Pinned<Binary>>(e)!;
        const ref2 = new Ref<Expr>(binary.right);
        const done = substituteSingleUseSymbolInChild(self, ref2, expr, ref, replacement, replacementCanBeRemoved);
        binary.right = ref2.value;
        if (done !== null) return done;
        break;
      }
      case AstExprDataKind.EIf: {
        const e = data.value;
        const if_ = storeRefAsPtr<Pinned<AstEIf>>(e)!;
        const ref2 = new Ref<Expr>(if_.test);
        const done = substituteSingleUseSymbolInChild(self, ref2, expr, ref, replacement, replacementCanBeRemoved);
        if_.test = ref2.value;
        if (done !== null) return done;
        if (replacementCanBeRemoved) {
          // Unlike other branches in this function such as "a && b" or "a?.[b]",
          // the "a ? b : c" form has potential code evaluation along both control
          // flow paths. Handle this by allowing substitution into either branch.
          // Side effects in one branch should not prevent the substitution into
          // the other branch.
          const yes = substituteSingleUseSymbolInExpr(
            self,
            storeRefAsPtr<Pinned<AstEIf>>(e)!.yes,
            ref,
            replacement,
            replacementCanBeRemoved,
          );
          if (yes.kind === SubstitutionKind.Success) {
            const r = yes.value;
            storeRefAsPtr<Pinned<AstEIf>>(e)!.yes = r;
            return { kind: SubstitutionKind.Success, value: expr };
          }
          const no = substituteSingleUseSymbolInExpr(self, storeRefAsPtr<Pinned<AstEIf>>(e)!.no, ref, replacement, replacementCanBeRemoved);
          if (no.kind === SubstitutionKind.Success) {
            const r = no.value;
            storeRefAsPtr<Pinned<AstEIf>>(e)!.no = r;
            return { kind: SubstitutionKind.Success, value: expr };
          }
          // Side effects in either branch should stop us from continuing to try to
          // substitute the replacement after the control flow branches merge again.
          if (yes.kind !== SubstitutionKind.Continue || no.kind !== SubstitutionKind.Continue) {
            return { kind: SubstitutionKind.Failure, value: expr };
          }
        }
        break;
      }
      case AstExprDataKind.EIndex: {
        const index = data.value;
        const index2 = storeRefAsPtr<Pinned<Index>>(index)!;
        const ref2 = new Ref<Expr>(index2.target);
        const done = substituteSingleUseSymbolInChild(self, ref2, expr, ref, replacement, replacementCanBeRemoved);
        index2.target = ref2.value;
        if (done !== null) return done;
        // Do not substitute our unconditionally-executed value into a branch
        // unless the value itself has no side effects
        if (replacementCanBeRemoved || storeRefAsPtr<Pinned<Index>>(index)!.optionalChain === null) {
          const index2 = storeRefAsPtr<Pinned<Index>>(index)!;
          const ref2 = new Ref<Expr>(index2.index);
          const done = substituteSingleUseSymbolInChild(self, ref2, expr, ref, replacement, replacementCanBeRemoved);
          index2.index = ref2.value;
          if (done !== null) return done;
        }
        break;
      }
      case AstExprDataKind.ECall: {
        const e = data.value;
        // Don't substitute something into a call target that could change "this"
        const replacementData = replacement.data;
        if (replacementData.kind === AstExprDataKind.EDot || replacementData.kind === AstExprDataKind.EIndex) {
          const data = storeRefAsPtr<Pinned<Call>>(e)!.target.data;
          if (data.kind === AstExprDataKind.EIdentifier && refEql(data.value, ref)) break block;
        }
        const call = storeRefAsPtr<Pinned<Call>>(e)!;
        const ref2 = new Ref<Expr>(call.target);
        const done = substituteSingleUseSymbolInChild(self, ref2, expr, ref, replacement, replacementCanBeRemoved);
        call.target = ref2.value;
        if (done !== null) return done;
        // Do not substitute our unconditionally-executed value into a branch
        // unless the value itself has no side effects
        if (replacementCanBeRemoved || storeRefAsPtr<Pinned<Call>>(e)!.optionalChain === null) {
          const all = vecSliceMut(storeRefAsPtr<Pinned<Call>>(e)!.args);
          for (let i = 0; i < all.length; i++) {
            const ref2 = new Ref<Expr>(all[i]);
            const done = substituteSingleUseSymbolInChild(self, ref2, expr, ref, replacement, replacementCanBeRemoved);
            all[i] = ref2.value;
            if (done !== null) return done;
          }
        }
        break;
      }
      case AstExprDataKind.EArray: {
        const all = vecSliceMut(storeRefAsPtr<EArray>(data.value)!.items);
        for (let i = 0; i < all.length; i++) {
          const ref2 = new Ref<Expr>(all[i]);
          const done = substituteSingleUseSymbolInChild(self, ref2, expr, ref, replacement, replacementCanBeRemoved);
          all[i] = ref2.value;
          if (done !== null) return done;
        }
        break;
      }
      case AstExprDataKind.EObject:
        for (const property of vecSliceMut(storeRefAsPtr<EObject>(data.value)!.properties)) {
          // Check the key
          if ((property.flags & (1 << AstProperty.IsComputed)) !== 0) {
            if (property.key === null) unreachable();
            const ref2 = new Ref<Expr>(property.key);
            const done = substituteSingleUseSymbolInChild(self, ref2, expr, ref, replacement, replacementCanBeRemoved);
            property.key = ref2.value;
            if (done !== null) return done;
            return { kind: SubstitutionKind.Failure, value: expr };
          }
          // Check the value
          if (property.value !== null) {
            const ref2 = new Ref<Expr>(property.value);
            const done = substituteSingleUseSymbolInChild(self, ref2, expr, ref, replacement, replacementCanBeRemoved);
            property.value = ref2.value;
            if (done !== null) {
              if (property.value.data.kind === AstExprDataKind.EMissing) property.value = null as Expr | null;
              return done;
            }
          }
        }
        break;
      case AstExprDataKind.ETemplate: {
        const e = data.value;
        const template = storeRefAsPtr<Pinned<Template>>(e)!;
        const tag = template.tag;
        if (tag !== null) {
          const ref2 = new Ref<Expr>(tag.expr);
          const done = substituteSingleUseSymbolInChild(self, ref2, expr, ref, replacement, replacementCanBeRemoved);
          tag.expr = ref2.value;
          if (done !== null) return done;
        }
        // `E.Template.parts` is `StoreSlice<TemplatePart>` (arena-owned, mutable
        // provenance preserved end-to-end) so derive the unique view directly.
        for (const part of storeRefAsPtr<Pinned<Template>>(e)!.partsMut()) {
          const ref2 = new Ref<Expr>(part.value);
          const done = substituteSingleUseSymbolInChild(self, ref2, expr, ref, replacement, replacementCanBeRemoved);
          part.value = ref2.value;
          if (done !== null) return done;
        }
        break;
      }
    }
  }
  // The "import()" expression has side effects but the side effects are
  // always asynchronous so there is no way for the side effects to modify
  // the replacement value. So it's ok to reorder the replacement value
  // past the "import()" expression assuming everything else checks out.
  if (replacementCanBeRemoved && exprCanBeRemovedIfUnused(self, expr)) return { kind: SubstitutionKind.Continue };
  // We can always reorder past primitive values
  if (tagIsPrimitiveLiteral(dataTag(expr.data))) return { kind: SubstitutionKind.Continue };
  // Stop now because both computed keys and property spread have side effects
  // Otherwise we should stop trying to substitute past this point
  return { kind: SubstitutionKind.Failure, value: expr };
}

/** `null` is `Continue`; otherwise `slot` was rewritten and this is `parent`'s outcome. */
function substituteSingleUseSymbolInChild<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  slot: Ref<Expr>,
  parent: Expr,
  ref: AstRef,
  replacement: Expr,
  replacementCanBeRemoved: boolean,
): Substitution | null {
  const substituteSingleUseSymbol = substituteSingleUseSymbolInExpr(self, slot.value, ref, replacement, replacementCanBeRemoved);
  switch (substituteSingleUseSymbol.kind) {
    case SubstitutionKind.Continue:
      return null;
    case SubstitutionKind.Success:
      slot.value = substituteSingleUseSymbol.value;
      return { kind: SubstitutionKind.Success, value: parent };
    case SubstitutionKind.Failure:
      slot.value = substituteSingleUseSymbol.value;
      return { kind: SubstitutionKind.Failure, value: parent };
  }
}

export function prepareForVisitPass<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>): void {
  // Compact `scopesInOrder` (parse pass leaves None holes from
  // popAndDiscardScope) into a dense bump-slice for the visit pass.
  const buf = self.orders;
  buf.length = 0;
  buf.reserve(self.scopesInOrder.length);
  for (const item_ of self.scopesInOrder.all()) {
    if (item_ === null) continue;
    buf.push(item_);
  }
  // `into_bump_slice()` leaks the BumpVec into the arena and returns
  // a `&'a [T]` for that allocation.
  self.scopeOrderToVisit = babyVecIntoBumpSlice(buf);
  self.isFileConsideredToHaveEsmExports =
    !self.topLevelAwaitKeyword.isEmpty() || !self.esmExportKeyword.isEmpty() || self.options.moduleType === ModuleType.Esm;
  pushScopeForVisitPass(self, AstScopeKind.Entry, LOC_MODULE_SCOPE);
  self.fnOrArrowDataVisit = self.fnOrArrowDataVisit.withIsOutsideFnOrArrow(true);
  self.moduleScope = self.currentScope;
  self.hasEsModuleSyntax =
    self.hasEsModuleSyntax || self.esmImportKeyword.len > 0 || self.esmExportKeyword.len > 0 || self.topLevelAwaitKeyword.len > 0;
  const factory = self.lexer.jsxPragma.jsx();
  if (factory !== null) {
    // `Span.text` is a `StoreStr` into lexer-owned source; valid for 'a.
    const text = factory.text;
    const members = Pragma.memberListToComponentsIfDifferent(self.options.jsx.factory, text);
    if (members !== null) {
      self.options.jsx.factory = members;
    } else {
      pLog(self).addRangeWarningFmt(self.source, factory.range, `Invalid JSX factory: "${asUtf8(text)}"`);
    }
  }
  const fragment = self.lexer.jsxPragma.jsxFrag();
  if (fragment !== null) {
    const text = fragment.text;
    const members = Pragma.memberListToComponentsIfDifferent(self.options.jsx.fragment, text);
    if (members !== null) {
      self.options.jsx.fragment = members;
    } else {
      pLog(self).addRangeWarningFmt(self.source, fragment.range, `Invalid JSX fragment: "${asUtf8(text)}"`);
    }
  }
  const importSource = self.lexer.jsxPragma.jsxImportSource();
  if (importSource !== null) {
    const text = importSource.text;
    self.options.jsx.classicImportSource = { kind: CowKind.Owned, value: pinned(Buf.of(text)) } as Cow<Bytes, Pinned<Buf>>;
    const x = self.options.jsx.classicImportSource;
    const cow: Cow<Bytes, Pinned<Buf>> = x.kind === CowKind.Borrowed
      ? { kind: CowKind.Borrowed, value: x.value }
      : { kind: CowKind.Owned, value: pinned(Buf.of(x.value.bytes())) };
    self.options.jsx.packageName = cow;
    self.options.jsx.setImportSource();
  }
  const runtime = self.lexer.jsxPragma.jsxRuntime();
  if (runtime !== null) {
    const text = runtime.text;
    const jsxRuntime = runtimemapGet(text);
    if (jsxRuntime !== null) {
      self.options.jsx.runtime = jsxRuntime.runtime;
      const dev = jsxRuntime.development;
      if (dev !== null) self.options.jsx.development = dev;
    } else {
      // make this a warning instead of an error because we don't support "preserve" right now
      pLog(self).addRangeWarningFmt(self.source, runtime.range, `Unsupported JSX runtime: "${asUtf8(text)}"`);
    }
  }
  // ECMAScript modules are always interpreted as strict mode. This has to be
  // done before "hoistSymbols" because strict mode can alter hoisting (!).
  if (self.esmImportKeyword.len > 0) moduleScopeMut(self).recursiveSetStrictMode(StrictModeKind.ImplicitStrictModeImport);
  else if (self.esmExportKeyword.len > 0) moduleScopeMut(self).recursiveSetStrictMode(StrictModeKind.ImplicitStrictModeExport);
  else if (self.topLevelAwaitKeyword.len > 0) moduleScopeMut(self).recursiveSetStrictMode(StrictModeKind.ImplicitStrictModeTopLevelAwait);
  hoistSymbols(self, self.moduleScope);
  let generatedSymbolsCount: u32 = 3;
  if (self.options.features.reactFastRefresh) generatedSymbolsCount = (generatedSymbolsCount + 3) >>> 0;
  if (isJsxEnabled(self)) {
    generatedSymbolsCount = (generatedSymbolsCount + 7) >>> 0;
    if (self.options.jsx.development) generatedSymbolsCount = (generatedSymbolsCount + 1) >>> 0;
  }
  vecEnsureUnusedCapacity(moduleScopeMut(self).generated, generatedSymbolsCount * 3);
  self.exportsRef = declareCommonJsSymbol(self, AstSymbolKind.Hoisted, letters("exports"));
  self.moduleRef = declareCommonJsSymbol(self, AstSymbolKind.Hoisted, letters("module"));
  self.requireRef = declareCommonJsSymbol(self, AstSymbolKind.Unbound, letters("require"));
  self.dirnameRef = declareCommonJsSymbol(self, AstSymbolKind.Unbound, letters("__dirname"));
  self.filenameRef = declareCommonJsSymbol(self, AstSymbolKind.Unbound, letters("__filename"));
  if (self.options.features.reactFastRefresh) {
    self.reactRefresh.createSignatureRef = declareGeneratedSymbol(self, AstSymbolKind.Other, letters("$RefreshSig$"));
    self.reactRefresh.registerRef = declareGeneratedSymbol(self, AstSymbolKind.Other, letters("$RefreshReg$"));
  }
  // TODO: these wrapping modes.
  switch (self.options.features.serverComponents) {
    case ServerComponentsMode.None:
    case ServerComponentsMode.ClientSide:
      break;
    case ServerComponentsMode.WrapExportsForClientReference:
      self.serverComponentsWrapRef = declareGeneratedSymbol(self, AstSymbolKind.Other, letters("registerClientReference"));
      break;
    case ServerComponentsMode.WrapAnonServerFunctions:
      break;
    default:
      break;
  }
  if (self.options.features.hotModuleReloading) self.hmrApiRef = declareCommonJsSymbol(self, AstSymbolKind.Unbound, letters("hmr"));
}

function ensureRequireSymbol<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>): void {
  "use inline";
  if (!refIsEmpty(self.runtimeImports.__require)) return;
  const ref_ = declareGeneratedSymbol(self, AstSymbolKind.Other, letters("__require"));
  self.runtimeImports.__require = ref_;
  self.runtimeImports.put(letters("__require"), ref_);
}

function willUseRenamer<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>): boolean {
  return self.options.bundle || self.options.features.minifyIdentifiers;
}

function hoistSymbols<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, scope: Pinned<Scope>): void {
  // This runs before the visit pass, so it walks the scope tree at the full
  // nesting depth the parser allowed; deep trees must error here instead of
  // overflowing the stack.
  if (!isSafeToRecurse(self.stackCheck) || self.reportedStackOverflow) {
    reportStackOverflow(self, LOC_EMPTY);
    return;
  }
  // The directive of a function also makes strict what its parameters hold, such as a function in a decorator.
  if (
    storeRefAsPtr<Pinned<Scope>>(scope)!.kind === AstScopeKind.FunctionArgs &&
    storeRefAsPtr<Pinned<Scope>>(scope)!.strictMode === StrictModeKind.ExplicitStrictMode
  ) {
    const all = vecSliceMut(storeRefAsPtr<Pinned<Scope>>(scope)!.children);
    for (let i = 0; i < all.length; i++) storeRefAsPtr<Pinned<Scope>>(all[i])!.recursiveSetStrictMode(StrictModeKind.ExplicitStrictMode);
  }
  // `StoreRef` is the arena back-pointer with safe `Deref`/`DerefMut` —
  // scope is arena-owned and valid for the parser 'a lifetime; the visit
  // pass is single-threaded so no aliasing `&mut` is outstanding. Read the
  // immutable bits (kind/parent/strict_mode/members snapshot) up front; the
  // only later access is the `scope.generated` push (DerefMut, after the
  // shared borrow is dropped) and the post-loop `children` walk.
  const scopeRef = storeRefAsPtr<Pinned<Scope>>(scope)!;
  if (!scopeRef.kindStopsHoisting()) {
    // Re-borrow `this.symbols` after each `newSymbol` call.
    // Check for collisions that would prevent to hoisting "var" symbols up to the enclosing function scope
    const scopeParent = scopeRef.parent;
    if (scopeParent !== null) {
      const scopeStrictMode = scopeRef.strictMode;
      const scopeIsWith = scopeRef.kind === AstScopeKind.With;
      // The loop below never inserts into `scope.members` itself (only ancestors), so
      // snapshotting `(namePtr, Member)` pairs up front preserves iteration semantics
      // and lets us re-borrow `*scope` mutably inside the body.
      const members = scopeRef.members;
      const v = pinned(roomy<[Bytes, Member]>(membersCount(members)));
      let iterator = membersIter(members);
      for (;;) {
        const ref = new Ref<MembersIter>(iterator);
        const result = membersIterNext(ref);
        iterator = ref.value;
        if (result === null) break;
        const [k, m] = result;
        v.push([k, m]);
      }
      // `scopeRef` (shared borrow of the `StoreRef` local) must end
      // before the `DerefMut` write to `scope.generated` inside the
      // loop; NLL drops it at last use (the snapshot block above).
      outer: for (const item of v.all()) {
        let next = item[1];
        let symbolIdx: usize = refInnerIndex(next.ref_);
        // `Symbol.originalName` is an arena-owned `StoreStr` valid for 'a.
        const name = self.symbols.room[symbolIdx].originalName;
        let hash: u32 | null = null;
        if (
          storeRefAsPtr<Pinned<Scope>>(scopeParent)!.kind === AstScopeKind.CatchBinding &&
          self.symbols.room[symbolIdx].kind !== AstSymbolKind.Hoisted
        ) {
          hash = Scope.getMemberHash(name);
          const existingMember = storeRefAsPtr<Pinned<Scope>>(scopeParent)!.getMemberWithHash(name, hash);
          if (existingMember !== null) {
            pLog(self).addSymbolAlreadyDeclaredError(self.source, name, next.loc, existingMember.loc);
            continue;
          }
        }
        if (!self.symbols.room[symbolIdx].isHoisted()) continue;
        let scopePtr: Pinned<Scope> | null = scopeParent;
        let isSloppyModeBlockLevelFnStmt: boolean = false;
        const originalMemberRef = next.ref_;
        if (self.symbols.room[symbolIdx].kind === AstSymbolKind.HoistedFunction) {
          // Block-level function declarations behave like "let" in strict mode
          if (scopeStrictMode !== StrictModeKind.SloppyMode) continue;
          // In sloppy mode, block level functions behave like "let" except with
          // an assignment to "var", sort of. This code:
          //
          //   if (x) {
          //     f();
          //     function f() {}
          //   }
          //   f();
          //
          // behaves like this code:
          //
          //   if (x) {
          //     let f2 = function() {}
          //     var f = f2;
          //     f2();
          //   }
          //   f();
          //
          if (willUseRenamer(self)) {
            // `Symbol.originalName` is an arena-owned `StoreStr` valid for 'a.
            const originalName = self.symbols.room[symbolIdx].originalName;
            const hoistedRef = newSymbol(self, AstSymbolKind.Hoisted, originalName);
            // No live `&` borrow of `scope` exists here (the members
            // snapshot was taken by value); `StoreRef` `DerefMut`.
            vecAppend<AstRef>(storeRefAsPtr<Pinned<Scope>>(scope)!.generated, hoistedRef);
            self.hoistedRefForSloppyModeBlockFn.insert(next.ref_, hoistedRef);
            next = next.withRef(hoistedRef);
            symbolIdx = refInnerIndex(hoistedRef);
            isSloppyModeBlockLevelFnStmt = true;
          }
        }
        // `with (obj) var t = 2` declares `t` in the "with" scope, which the walk below starts above.
        if (scopeIsWith) setMustNotBeRenamedThroughLinks(self, next.ref_);
        if (hash === null) hash = Scope.getMemberHash(name);
        for (;;) {
          if (scopePtr === null) break;
          const scopePtr2: Pinned<Scope> = scopePtr;
          // `_scope_ptr` walks the parent chain so it never aliases `scope`
          // (whose only live borrow is the by-value members snapshot above).
          const scope = storeRefAsPtr<Pinned<Scope>>(scopePtr2)!;
          const scopeKind = scope.kind;
          // Variable declarations hoisted past a "with" statement may actually end
          // up overwriting a property on the target of the "with" statement instead
          // of initializing the variable. We must not rename them or we risk
          // causing a behavior change.
          //
          //   var obj = { foo: 1 }
          //   with (obj) { var foo = 2 }
          //   assert(foo === undefined)
          //   assert(obj.foo === 2)
          //
          if (scopeKind === AstScopeKind.With) setMustNotBeRenamedThroughLinks(self, next.ref_);
          const memberInScope = scope.getMemberWithHash(name, hash);
          if (memberInScope !== null) {
            const existingIdx = refInnerIndex(memberInScope.ref_);
            const existingKind = self.symbols.room[existingIdx].kind;
            // We can hoist the symbol from the child scope into the symbol in
            // this scope if:
            //
            //   - The symbol is unbound (i.e. a global variable access)
            //   - The symbol is also another hoisted variable
            //   - The symbol is a function of any kind and we're in a function or module scope
            //
            // Is this unbound (i.e. a global access) or also hoisted?
            if (
              existingKind === AstSymbolKind.Unbound ||
              (existingKind as AstSymbolKind) === AstSymbolKind.Hoisted ||
              (AstSymbol.isKindFunction(existingKind) && (scopeKind === AstScopeKind.Entry || scopeKind === AstScopeKind.FunctionBody))
            ) {
              // Silently merge this symbol into the existing symbol
              self.symbols.room[symbolIdx].link = memberInScope.ref_;
              if (self.symbols.room[symbolIdx].mustNotBeRenamed()) setMustNotBeRenamedThroughLinks(self, memberInScope.ref_);
              // `StringHashMap` get_or_put already stores the key on insert and
              // cannot hand out `&mut K` (see StringHashMapGetOrPut docs), so
              // no key write is needed here.
              const membersgetorput = scope.getOrPutMemberWithHash(name, hash);
              aim<Member>(membersgetorput.valuePtr, memberInScope);
              // "function foo() {} { var foo; }"
              if (
                storeRefEq(scopePtr2, self.moduleScope) &&
                self.symbols.room[symbolIdx].kind === AstSymbolKind.Hoisted &&
                AstSymbol.isKindFunction(existingKind)
              )
                self.hasTopLevelFunctionMergedWithVar = true;
              continue outer;
            }
            // Otherwise if this isn't a catch identifier, it's a collision
            if (
              (existingKind as AstSymbolKind) !== AstSymbolKind.CatchIdentifier &&
              (existingKind as AstSymbolKind) !== AstSymbolKind.Arguments
            ) {
              // An identifier binding from a catch statement and a function
              // declaration can both silently shadow another hoisted symbol
              if (
                self.symbols.room[symbolIdx].kind !== AstSymbolKind.CatchIdentifier &&
                self.symbols.room[symbolIdx].kind !== AstSymbolKind.HoistedFunction
              ) {
                if (!isSloppyModeBlockLevelFnStmt) {
                  const r = rangeOfIdentifier(self.source, next.loc);
                  const msg = pinned(new Buf());
                  addAsUtf8(msg, name);
                  msg.addText(" was originally declared here");
                  const datas: Lasting<AstData[]> = [rangeData(self.source, r, msg)];
                  pLog(self).addRangeErrorFmtWithNotes(
                    self.source,
                    rangeOfIdentifier(self.source, memberInScope.loc),
                    datas,
                    `${asUtf8(name)} has already been declared`,
                  );
                } else if (storeRefEq(scopePtr2, scopeParent)) {
                  // Never mind about this, turns out it's not needed after all
                  self.hoistedRefForSloppyModeBlockFn.remove(originalMemberRef);
                }
              }
              continue outer;
            }
            // If this is a catch identifier, silently merge the existing symbol
            // into this symbol but continue hoisting past this catch scope
            self.symbols.room[existingIdx].link = next.ref_;
            const membersgetorput = scope.getOrPutMemberWithHash(name, hash);
            aim<Member>(membersgetorput.valuePtr, next);
          }
          if (scope.kindStopsHoisting()) {
            const membersgetorput = scope.getOrPutMemberWithHash(name, hash);
            aim<Member>(membersgetorput.valuePtr, next);
            break;
          }
          scopePtr = scope.parent;
        }
      }
    }
  }
  // `StoreRef` Deref — arena-owned, valid for parser 'a lifetime; the
  // recursive calls only touch descendant scopes.
  const children = vecSlice<Vec<Pinned<Scope>>, Pinned<Scope>>(storeRefAsPtr<Pinned<Scope>>(scope)!.children);
  for (const child of children) hoistSymbols(self, child);
}

function nextScopeInOrderForVisitPass<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>): ScopeOrder {
  "use inline";
  if (self.scopeOrderToVisit.length === 0) unreachable();
  const head = self.scopeOrderToVisit[0];
  const rest = subarray(self.scopeOrderToVisit, 1);
  self.scopeOrderToVisit = rest;
  return head;
}

export function pushScopeForVisitPass<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, kind: AstScopeKind, loc: Loc): void {
  if (self.reportedStackOverflow) {
    while (self.scopeOrderToVisit.length > 0) {
      const head = self.scopeOrderToVisit[0];
      const rest = subarray(self.scopeOrderToVisit, 1);
      if (head.loc === loc && storeRefAsPtr<Pinned<Scope>>(head.scopeRef())!.kind === kind) break;
      self.scopeOrderToVisit = rest;
    }
  }
  const order = nextScopeInOrderForVisitPass(self);
  // Sanity-check that the scopes generated by the first and second passes match
  // The kind check is unconditional in release builds; only the loc
  // check is debug-only. Preserve that grouping here.
  const orderScope = order.scopeRef();
  if (storeRefAsPtr<Pinned<Scope>>(orderScope)!.kind !== kind) {
    pLog(self).level = Level.Verbose;
    pLog(self).addDebugFmt(self.source, loc, `Expected this scope (.${ScopeFromFrom(kind)})`);
    pLog(self).addDebugFmt(self.source, order.loc, `Found this scope (.${ScopeFromFrom(storeRefAsPtr<Pinned<Scope>>(orderScope)!.kind)})`);
    panic(self, "Scope mismatch while visiting", "");
  }
  const scope = order.scopeRef();
  const next = self.visitScopeCount;
  const scope2 = storeRefAsPtr<Pinned<Scope>>(scope)!;
  scope2.visitSpan = [next, scope2.visitSpan[1]];
  self.visitScopeCount = (self.visitScopeCount + 1) >>> 0;
  self.currentScope = scope;
  self.scopesForCurrentPart.push(order.scope);
}

export function pushScopeForParsePass<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  self: P<TYPESCRIPT, SCAN_ONLY>,
  KIND: AstScopeKind,
  loc: Loc,
): usize {
  const parent = self.currentScope;
  // Consume the arena `&mut Scope` directly into a `NonNull` so the
  // SharedRW raw-pointer tag derived inside `NonNull.from` is the one
  // stored in `parent.children` / `currentScope` / `scopesInOrder`.
  // Deriving `scopeNn` from a `&mut` reborrow and then writing through
  // the original `&mut` would pop `scopeNn`'s tag off the borrow stack
  // (Stacked Borrows); going `&mut → NonNull → StoreRef` avoids that —
  // every later deref/store goes through the `StoreRef` wrapping `scopeNn`.
  // `..Scope.EMPTY` (a `const`) instead of `..Default.default()` so the
  // remaining fields are filled from a compile-time value: no temporary
  // `Scope` is built via the `Default` chain and then partially dropped,
  // and the `members`/`children`/`generated` empty headers const-fold.
  // This runs once per pushed scope (every block/fn/class body).
  const scopeNn = alloc<Pinned<Scope>>(
    new Scope(
      KIND,
      parent,
      /* children */ astAllocVec<Pinned<Scope>>(),
      MEMBERS_EMPTY(),
      /* generated */ astAllocVec<AstRef>(),
      /* visitSpan */ [0xffffffff, 0xffffffff],
      /* labelRef */ REF_NONE,
      /* labelStmtIsLoop */ false,
      /* containsDirectEval */ false,
      /* containsWith */ false,
      /* forbidArguments */ false,
      StrictModeKind.SloppyMode,
      /* isAfterConstLocalPrefix */ false,
      /* tsNamespace */ null,
    ),
  );
  // `StoreRef` wraps the SharedRW `NonNull` derived above; every later
  // `Deref`/`DerefMut` goes through `scopeNn`, so reborrows do not pop
  // its tag (see comment above).
  const scope = storeRefFrom<Pinned<Scope>>(scopeNn);
  // `parent != scope` (fresh alloc) so the two `&mut` do not alias.
  vecAppend(storeRefAsPtr<Pinned<Scope>>(parent)!.children, scope);
  const next = storeRefAsPtr<Pinned<Scope>>(parent)!.strictMode;
  storeRefAsPtr<Pinned<Scope>>(scope)!.strictMode = next;
  self.currentScope = scope;
  if (KIND === AstScopeKind.With) {
    // "with" statements change the default from ESModule to CommonJS at runtime.
    // "with" statements are not allowed in strict mode.
    if (self.options.features.commonjsAtRuntime) self.hasWithScope = true;
    // Marked up the chain like contains_direct_eval, for compute_reserved_names_for_scope.
    let scopeIter: Pinned<Scope> | null = scope;
    for (;;) {
      if (scopeIter === null) break;
      if (storeRefAsPtr<Pinned<Scope>>(scopeIter)!.containsWith) break;
      storeRefAsPtr<Pinned<Scope>>(scopeIter)!.containsWith = true;
      scopeIter = storeRefAsPtr<Pinned<Scope>>(scopeIter)!.parent;
    }
  }
  // Enforce strictly increasing scope locations to catch parse/visit pass
  // mismatches. Skip once a parse error is logged: error recovery can push
  // two scopes at one loc and the visit pass won't run anyway.
  // reshaped for borrowck — copy out loc before borrowing self mutably.
  // Copy down function arguments into the function body scope. That way we get
  // errors if a statement in the function body tries to re-declare any of the
  // arguments.
  if (KIND === AstScopeKind.FunctionBody) {
    // `parent` is the saved old `currentScope`; arena-owned, distinct
    // from the freshly-allocated `scope`, so the read does not alias the
    // `&mut *scope` write below.
    let iterator = membersIter(storeRefAsPtr<Pinned<Scope>>(parent)!.members);
    for (;;) {
      const ref = new Ref<MembersIter>(iterator);
      const result = membersIterNext(ref);
      iterator = ref.value;
      if (result === null) break;
      const [key, member] = result;
      // Don't copy down the optional function expression name. Re-declaring
      // the name of a function expression is allowed.
      const adjacentKind = self.symbols.room[refInnerIndex(member.ref_)].kind;
      if (adjacentKind !== AstSymbolKind.HoistedFunction) {
        const scope2 = storeRefAsPtr<Pinned<Scope>>(scope)!;
        const ref = new Ref<Members>(scope2.members);
        membersPut(ref, key, member);
        scope2.members = ref.value;
      }
    }
  }
  // Remember the length in case we call popAndDiscardScope() later
  const scopeIndex = self.scopesInOrder.length;
  self.scopesInOrder.push(ScopeOrder.new(loc, storeRefAsPtr<Pinned<Scope>>(scope)));
  // Output.print("\nLoc: {d}\n", .{loc.start});
  return scopeIndex;
}

function convertExprToBinding<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  self: P<TYPESCRIPT, SCAN_ONLY>,
  expr: Expr,
  invalidLoc: Pinned<Vec<InvalidLoc>>,
): Binding | null {
  const data = expr.data;
  switch (data.kind) {
    case AstExprDataKind.EMissing:
      return null;
    case AstExprDataKind.EIdentifier:
      return b(self, pinned(new AstBIdentifier(data.value)), expr.loc);
    case AstExprDataKind.EArray: {
      const ex = data.value;
      const spread = locToNullable(storeRefAsPtr<EArray>(ex)!.commaAfterSpread);
      if (spread !== null) invalidLoc.push(new InvalidLoc(spread, InvalidLocTag.Spread));
      if (storeRefAsPtr<EArray>(ex)!.isParenthesized)
        invalidLoc.push(new InvalidLoc(self.source.rangeOfOperatorBefore(expr.loc, letters("(")).loc, InvalidLocTag.Parentheses));
      // p.markSyntaxFeature(Destructing)
      const babyVec = pinned(roomy<Pinned<ArrayBinding>>(vecLenU32(storeRefAsPtr<EArray>(ex)!.items)));
      let isSpread: boolean = false;
      const end = vecLenU32(storeRefAsPtr<EArray>(ex)!.items);
      for (let i = 0; i < end; i++) {
        let expr = vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<EArray>(ex)!.items)[i];
        if (expr.data.kind === AstExprDataKind.ESpread) {
          isSpread = true;
          expr = storeRefAsPtr<Pinned<Spread>>(dataESpread(expr.data)!)!.value;
        }
        const ref = new Ref<Expr>(expr);
        const res = pinned(convertExprToBindingAndInitializer(self, ref, invalidLoc, isSpread));
        expr = ref.value;
        // It's valid for it to be missing
        // An example:
        //      Promise.all(promises).then(([, len]) => true);
        //                                   ^ Binding is missing there
        babyVec.push(new ArrayBinding(res.binding ?? b(self, new AstBMissing(), expr.loc), res.expr));
      }
      return b(self, pinned(new BArray(babyVecIntoBumpSliceMut(babyVec), isSpread, storeRefAsPtr<EArray>(ex)!.isSingleLine)), expr.loc);
    }
    case AstExprDataKind.EObject: {
      const ex = data.value;
      const sp = locToNullable(storeRefAsPtr<EObject>(ex)!.commaAfterSpread);
      if (sp !== null) invalidLoc.push(new InvalidLoc(sp, InvalidLocTag.Spread));
      if (storeRefAsPtr<EObject>(ex)!.isParenthesized)
        invalidLoc.push(new InvalidLoc(self.source.rangeOfOperatorBefore(expr.loc, letters("(")).loc, InvalidLocTag.Parentheses));
      // p.markSyntaxFeature(compat.Destructuring, p.source.RangeOfOperatorAfter(expr.Loc, "{"))
      const properties = pinned(roomy<Pinned<AstBProperty>>(vecLenU32(storeRefAsPtr<EObject>(ex)!.properties)));
      for (const property of vecSliceMut(storeRefAsPtr<EObject>(ex)!.properties)) {
        if (
          (property.flags & (1 << AstProperty.IsMethod)) !== 0 ||
          property.kind === PropertyKind.Get ||
          (property.kind as PropertyKind) === PropertyKind.Set
        ) {
          invalidLoc.push(
            new InvalidLoc(
              property.key!.loc,
              (property.flags & (1 << AstProperty.IsMethod)) !== 0
                ? InvalidLocTag.Method
                : property.kind === PropertyKind.Get
                  ? InvalidLocTag.Getter
                  : InvalidLocTag.Setter,
            ),
          );
          continue;
        }
        if (property.value === null) unreachable();
        const ref = new Ref<Expr>(property.value);
        const tup = pinned(convertExprToBindingAndInitializer(self, ref, invalidLoc, false));
        property.value = ref.value;
        const initializer = tup.expr ?? property.initializer;
        const isSpread = (property.kind as PropertyKind) === PropertyKind.Spread || (property.flags & (1 << AstProperty.IsSpread)) !== 0;
        let flags: u8 = 0;
        if (isSpread) flags = (flags | (1 << AstProperty.IsSpread)) & 255;
        if ((property.flags & (1 << AstProperty.IsComputed)) !== 0) flags = (flags | (1 << AstProperty.IsComputed)) & 255;
        const key = property.key ?? newExpr(self, new AstEMissing(), expr.loc, ownIntoDataStore);
        const binding = tup.binding;
        properties.push(
          new AstBProperty(flags, key, /* value */ binding ?? b(self, new AstBMissing(), expr.loc), /* defaultValue */ initializer),
        );
      }
      return b(
        self,
        pinned(
          new BObject(
            babyVecIntoBumpSliceMut(properties),
            storeRefAsPtr<EObject>(ex)!.isSingleLine,
            storeRefAsPtr<EObject>(ex)!.closeBraceLoc,
          ),
        ),
        expr.loc,
      );
    }
    default:
      invalidLoc.push(new InvalidLoc(expr.loc, InvalidLocTag.Unknown));
      return null;
  }
}

export function convertExprToBindingAndInitializer<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  self: P<TYPESCRIPT, SCAN_ONLY>,
  expr: Ref<Expr>,
  invalidLog: Pinned<Vec<InvalidLoc>>,
  isSpread: boolean,
): ExprBindingTuple {
  let initializer: Expr | null = null;
  // `Expr` is `Copy`; read it by value so the `EBinary` arm can switch
  // `expr` to `bin.left` via `StoreRef::Deref` (safe arena read) instead
  // of forging a `&mut` through `asPtr()`. The result is only ever read.
  let expr2 = expr.value;
  const data = expr2.data;
  if (data.kind === AstExprDataKind.EBinary) {
    const bin = data.value;
    if (storeRefAsPtr<Pinned<Binary>>(bin)!.op === Code.BinAssign) {
      initializer = storeRefAsPtr<Pinned<Binary>>(bin)!.right;
      expr2 = storeRefAsPtr<Pinned<Binary>>(bin)!.left;
    }
  }
  const bind = convertExprToBinding(self, expr2, invalidLog);
  if (initializer !== null) {
    const equalsRange = self.source.rangeOfOperatorBefore(initializer.loc, letters("="));
    // p.markSyntaxFeature();
    if (isSpread) pLog(self).addRangeError(self.source, equalsRange, letters("A rest argument cannot have a default initializer"));
  }
  return new ExprBindingTuple(initializer, bind);
}

export function forbidLexicalDecl<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(self: P<TYPESCRIPT, SCAN_ONLY>, loc: Loc): void {
  "use cold";
  pLog(self).addError(self.source, loc, letters("Cannot use a declaration in a single-statement context"));
}

export function logExprErrors<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  self: P<TYPESCRIPT, SCAN_ONLY>,
  errors: Pinned<DeferredErrors>,
): void {
  const r = errors.invalidExprDefaultValue;
  if (r !== null) pLog(self).addRangeError(self.source, r, letters('Unexpected "="'));
  const errorsR = errors.invalidExprAfterQuestion;
  if (errorsR !== null) {
    pLog(self).addRangeErrorFmt(
      self.source,
      errorsR,
      `Unexpected ${asUtf8(cowDeref_U8s(self.source.contents).subarray(locI(errorsR.loc), errorsR.endI()))}`,
    );
  }
}

export function popAndDiscardScope<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  self: P<TYPESCRIPT, SCAN_ONLY>,
  scopeIndex: usize,
): void {
  // Move up to the parent scope
  const toDiscard = self.currentScope;
  const parent = storeRefAsPtr<Pinned<Scope>>(toDiscard)!.parent!;
  self.currentScope = parent;
  // Truncate the scope order where we started to pretend we never saw this scope
  self.scopesInOrder.truncate(scopeIndex);
  const children = storeRefAsPtr<Pinned<Scope>>(parent)!.children;
  // Remove the last child from the parent scope
  const last = (vecLenU32(children) - 1) >>> 0;
  if (!storeRefEq(vecSlice<Vec<Pinned<Scope>>, Pinned<Scope>>(children)[last], toDiscard)) {
    // Intentionally leave `parent.children` unchanged (contrast
    // `discardScopesUpTo`, which writes the modified children list back).
    // The discarded scope remains in `parent.children` and is later visited
    // by the hoist-symbols / compute-character-frequency recursion.
    // Only assert above; do not actually pop.
    panic(self, "Internal error", "");
  }
}

export function processImportStatement<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  self: P<TYPESCRIPT, SCAN_ONLY>,
  stmt_: Pinned<AstSImport>,
  path: ParsedPath,
  loc: Loc,
  wasOriginallyBareImport: boolean,
): Stmt {
  const isMacro = path.isMacro || isMacroPath(path.text);
  if (isMacro) {
    const id = addImportRecord(self, ImportKind.Stmt, path.loc, path.text);
    const ref = new Ref<ImportRecordList>(self.importRecords);
    const result = importRecordListItemsMut(ref);
    self.importRecords = ref.value;
    result[id].path.namespace = NAMESPACE;
    const ref2 = new Ref<ImportRecordList>(self.importRecords);
    const mut = importRecordListItemsMut(ref2);
    self.importRecords = ref2.value;
    mut[id].flags = (mut[id].flags | FLAGS_IS_UNUSED) >>> 0;
    const nameLoc = stmt_.defaultName;
    if (nameLoc !== null) {
      const name = loadNameFromRef(self, nameLoc.ref_);
      const ref = declareSymbol(self, AstSymbolKind.Other, nameLoc.loc, name);
      self.isImportItem.insertTrue(ref, true, autoHashContextCtxEql_AstRef);
      self.macro_.refs.put(ref, new MacroRefData(id, letters("default")), autoContextHash_AstRef, autoContextEql_AstRef);
    }
    const star = locToNullable(stmt_.starNameLoc);
    if (star !== null) {
      const name = loadNameFromRef(self, stmt_.namespaceRef);
      const ref = declareSymbol(self, AstSymbolKind.Other, star, name);
      stmt_.namespaceRef = ref;
      self.macro_.refs.put(ref, new MacroRefData(id, null), autoContextHash_AstRef, autoContextEql_AstRef);
    }
    // arena-owned `StoreSlice<ClauseItem>` valid for parser 'a.
    for (const item of stmt_.items) {
      const name = loadNameFromRef(self, item.name.ref_);
      const ref = declareSymbol(self, AstSymbolKind.Other, item.name.loc, name);
      self.isImportItem.insertTrue(ref, true, autoHashContextCtxEql_AstRef);
      // `ClauseItem.alias` is an arena-owned `StoreStr` valid for 'a.
      self.macro_.refs.put(ref, new MacroRefData(id, item.alias), autoContextHash_AstRef, autoContextEql_AstRef);
    }
    return pS(self, new SEmpty(), loc);
  }
  // Handle `import { feature } from "bun:bundle"` - this is a special import
  // that provides static feature flag checking at bundle time.
  // We handle it here at parse time (similar to macros) rather than at visit time.
  if (isText(path.text, "bun:bundle")) {
    // Look for the "feature" import and validate specifiers
    // arena-owned `StoreSlice<ClauseItem>` valid for parser 'a;
    // loop body only reads from `item`, so a shared borrow suffices and
    // avoids holding a unique borrow across `&mut self` method calls.
    for (const item of stmt_.items) {
      // In ClauseItem from parseImportClause:
      // - alias is the name from the source module ("feature")
      // - original_name is the local binding name
      // - name.ref is the ref for the local binding
      // `ClauseItem.alias` is an arena-owned `StoreStr` valid for 'a.
      const alias = item.alias;
      if (isText(alias, "feature")) {
        // Check for duplicate imports of feature
        if (refIsValid(self.bundlerFeatureFlagRef)) {
          pLog(self).addError(self.source, item.aliasLoc, letters('`feature` from "bun:bundle" may only be imported once'));
          continue;
        }
        // Declare the symbol and store the ref
        const name = loadNameFromRef(self, item.name.ref_);
        const ref = declareSymbol(self, AstSymbolKind.Other, item.name.loc, name);
        self.bundlerFeatureFlagRef = ref;
      } else {
        pLog(self).addErrorFmt(self.source, item.aliasLoc, `"bun:bundle" has no export named "${asUtf8(alias)}"`);
      }
    }
    // Return empty statement - the import is completely removed
    return pS(self, new SEmpty(), loc);
  }
  const macroRemap2 = self.options.macroRemap;
  const macroRemap = macroRemap2 !== null && !macroRemap2.inner.isEmpty() ? macroRemap2.get(path.text) : null;
  // `import defer` grammatically admits only `* as ns` — no default
  // binding, no named clause. The parser guarantees this by
  // construction; assert it here so any future S::Import producer
  // that sets `phaseDefer` without upholding the shape is caught
  // immediately rather than surfacing as odd printer output.
  stmt_.importRecordIndex = addImportRecord(self, ImportKind.Stmt, path.loc, path.text);
  const ref = new Ref<ImportRecordList>(self.importRecords);
  const result = importRecordListItemsMut(ref);
  self.importRecords = ref.value;
  const at = stmt_.importRecordIndex;
  if (wasOriginallyBareImport) result[at].flags = (result[at].flags | FLAGS_WAS_ORIGINALLY_BARE_IMPORT) >>> 0;
  else result[at].flags = (result[at].flags & ~FLAGS_WAS_ORIGINALLY_BARE_IMPORT) >>> 0;
  const ref2 = new Ref<ImportRecordList>(self.importRecords);
  const mut = importRecordListItemsMut(ref2);
  self.importRecords = ref2.value;
  const at2 = stmt_.importRecordIndex;
  if (stmt_.phaseDefer) mut[at2].flags = (mut[at2].flags | FLAGS_PHASE_DEFER) >>> 0;
  else mut[at2].flags = (mut[at2].flags & ~FLAGS_PHASE_DEFER) >>> 0;
  const star = locToNullable(stmt_.starNameLoc);
  if (star !== null) {
    const name = loadNameFromRef(self, stmt_.namespaceRef);
    stmt_.namespaceRef = declareSymbol(self, AstSymbolKind.Import, star, name);
    if (self.scanOnly && self.typescript) {
      const uses = self.parsePassSymbolUses;
      if (uses !== null) uses.put(name, new ParsePassSymbolUse(false, stmt_.importRecordIndex));
    }
  } else {
    // TODO: not sure how to handle macro remappings for namespace imports
    const pathName = PathName.init(path.text);
    const s = ArenaString.newIn();
    s.writeStr(`import_${displayed(fmtIdentifier(pathName.nonUniqueNameStringBase()))}`)!;
    const name = bytesNear(s.intoBumpStr());
    stmt_.namespaceRef = newSymbol(self, AstSymbolKind.Other, name);
    vecAppend<AstRef>(currentScopeMut(self).generated, stmt_.namespaceRef);
  }
  const itemRefs = pinned(StringArrayHashMap.default2<LocRef>());
  // arena-owned `StoreSlice<ClauseItem>` valid for parser 'a.
  const countExcludingNamespace = stmt_.items.length + bitOf(stmt_.defaultName !== null);
  itemRefs.inner.ensureUnusedCapacity(countExcludingNamespace);
  // Even though we allocate ahead of time here
  // we cannot use putAssumeCapacity because a symbol can have existing links
  // those may write to this hash table, so this estimate may be innaccurate
  self.isImportItem.reserveTrue(countExcludingNamespace);
  let remapCount: u32 = 0;
  // Link the default item to the namespace
  const nameLoc = stmt_.defaultName;
  if (nameLoc !== null) {
    // No need to add the `defaultName` to `itemRefs` because
    // `.scanImportsAndExports(...)` special cases and handles
    // `defaultName` separately
    block: {
      const name = loadNameFromRef(self, stmt_.defaultName!.ref_);
      const ref = declareSymbol(self, AstSymbolKind.Import, stmt_.defaultName!.loc, name);
      stmt_.defaultName = stmt_.defaultName!.withRef(ref);
      self.isImportItem.insertTrue(ref, true, autoHashContextCtxEql_AstRef);
      // ensure every e_import_identifier holds the namespace
      if (self.options.features.hotModuleReloading) {
        const at = refInnerIndex(ref);
        const symbol = self.symbols.room[at];
        if (symbol.namespaceAlias === null)
          symbol.namespaceAlias = astBox_NamespaceAlias(
            new NamespaceAlias(
              stmt_.namespaceRef,
              /* alias */ letters("default"),
              /* wasOriginallyPropertyAccess */ false,
              stmt_.importRecordIndex,
            ),
          );
      }
      if (macroRemap !== null) {
        const remappedPath = macroRemap.get(letters("default"));
        if (remappedPath !== null) {
          const newImportId = addImportRecord(self, ImportKind.Stmt, path.loc, remappedPath);
          self.macro_.refs.put(ref, new MacroRefData(newImportId, letters("default")), autoContextHash_AstRef, autoContextEql_AstRef);
          const ref2 = new Ref<ImportRecordList>(self.importRecords);
          const mut = importRecordListItemsMut(ref2);
          self.importRecords = ref2.value;
          mut[newImportId].path.namespace = NAMESPACE;
          const ref3 = new Ref<ImportRecordList>(self.importRecords);
          const itemsMut2 = importRecordListItemsMut(ref3);
          self.importRecords = ref3.value;
          itemsMut2[newImportId].flags = (itemsMut2[newImportId].flags | FLAGS_IS_UNUSED) >>> 0;
          if (self.scanOnly) {
            const ref = new Ref<ImportRecordList>(self.importRecords);
            const mut = importRecordListItemsMut(ref);
            self.importRecords = ref.value;
            mut[newImportId].flags = (mut[newImportId].flags | FLAGS_IS_INTERNAL) >>> 0;
            const ref2 = new Ref<ImportRecordList>(self.importRecords);
            const itemsMut2 = importRecordListItemsMut(ref2);
            self.importRecords = ref2.value;
            itemsMut2[newImportId].path.isDisabled = true;
          }
          stmt_.defaultName = null as LocRef | null;
          remapCount = (remapCount + 1) >>> 0;
          break block;
        }
      }
      if (self.scanOnly && self.typescript) {
        const uses = self.parsePassSymbolUses;
        if (uses !== null) uses.put(name, new ParsePassSymbolUse(false, stmt_.importRecordIndex));
      }
    }
  }
  let end: usize = 0;
  const itemsSlice = stmt_.items;
  const itemsSliceEnd = itemsSlice.length;
  for (let i = 0; i < itemsSliceEnd; i++) {
    const item = itemsSlice[i];
    const name = loadNameFromRef(self, item.name.ref_);
    const ref = declareSymbol(self, AstSymbolKind.Import, item.name.loc, name);
    item.name = item.name.withRef(ref);
    self.isImportItem.insertTrue(ref, true, autoHashContextCtxEql_AstRef);
    // `ClauseItem.alias` is an arena-owned `StoreStr` valid for 'a.
    const alias = item.alias;
    if (self.options.features.injectJestGlobals && isText(path.text, "vitest")) {
      const aliasName = chaiImportsName(alias);
      if (aliasName !== null) {
        self.chaiImports.push([aliasName, ref]);
        continue;
      }
    }
    // ensure every e_import_identifier holds the namespace
    if (self.options.features.hotModuleReloading) {
      const at = refInnerIndex(ref);
      const symbol = self.symbols.room[at];
      if (symbol.namespaceAlias === null)
        symbol.namespaceAlias = astBox_NamespaceAlias(
          new NamespaceAlias(stmt_.namespaceRef, alias, /* wasOriginallyPropertyAccess */ false, stmt_.importRecordIndex),
        );
    }
    if (macroRemap !== null) {
      const remappedPath = macroRemap.get(alias);
      if (remappedPath !== null) {
        const newImportId = addImportRecord(self, ImportKind.Stmt, path.loc, remappedPath);
        self.macro_.refs.put(ref, new MacroRefData(newImportId, alias), autoContextHash_AstRef, autoContextEql_AstRef);
        const ref2 = new Ref<ImportRecordList>(self.importRecords);
        const mut = importRecordListItemsMut(ref2);
        self.importRecords = ref2.value;
        mut[newImportId].path.namespace = NAMESPACE;
        const ref3 = new Ref<ImportRecordList>(self.importRecords);
        const itemsMut2 = importRecordListItemsMut(ref3);
        self.importRecords = ref3.value;
        itemsMut2[newImportId].flags = (itemsMut2[newImportId].flags | FLAGS_IS_UNUSED) >>> 0;
        if (self.scanOnly) {
          const ref = new Ref<ImportRecordList>(self.importRecords);
          const mut = importRecordListItemsMut(ref);
          self.importRecords = ref.value;
          mut[newImportId].flags = (mut[newImportId].flags | FLAGS_IS_INTERNAL) >>> 0;
          const ref2 = new Ref<ImportRecordList>(self.importRecords);
          const itemsMut2 = importRecordListItemsMut(ref2);
          self.importRecords = ref2.value;
          itemsMut2[newImportId].path.isDisabled = true;
        }
        remapCount = (remapCount + 1) >>> 0;
        continue;
      }
    }
    if (self.scanOnly && self.typescript) {
      const uses = self.parsePassSymbolUses;
      if (uses !== null) uses.put(name, new ParsePassSymbolUse(false, stmt_.importRecordIndex));
    }
    itemRefs.putAssumeCapacity(alias, item.name);
    itemsSlice[end] = item;
    end++;
  }
  stmt_.items = subarray(itemsSlice, 0, end);
  // If we remapped the entire import away
  // i.e. import {graphql} "react-relay"
  // arena-owned `StoreSlice<ClauseItem>` valid for parser 'a.
  if (remapCount > 0 && stmt_.items.length === 0 && stmt_.defaultName === null) {
    const ref = new Ref<ImportRecordList>(self.importRecords);
    const mut = importRecordListItemsMut(ref);
    self.importRecords = ref.value;
    mut[stmt_.importRecordIndex].path.namespace = NAMESPACE;
    const ref2 = new Ref<ImportRecordList>(self.importRecords);
    const itemsMut2 = importRecordListItemsMut(ref2);
    self.importRecords = ref2.value;
    const at = stmt_.importRecordIndex;
    itemsMut2[at].flags = (itemsMut2[at].flags | FLAGS_IS_UNUSED) >>> 0;
    if (self.scanOnly) {
      const ref = new Ref<ImportRecordList>(self.importRecords);
      const mut = importRecordListItemsMut(ref);
      self.importRecords = ref.value;
      mut[stmt_.importRecordIndex].path.isDisabled = true;
      const ref2 = new Ref<ImportRecordList>(self.importRecords);
      const itemsMut2 = importRecordListItemsMut(ref2);
      self.importRecords = ref2.value;
      const at10 = stmt_.importRecordIndex;
      itemsMut2[at10].flags = (itemsMut2[at10].flags | FLAGS_IS_INTERNAL) >>> 0;
    }
    // arena-owned `StoreSlice<ClauseItem>` valid for parser 'a.
    return pS(self, new SEmpty(), loc);
  }
  if (remapCount > 0) itemRefs.inner.shrinkAndFree(stmt_.items.length + bitOf(stmt_.defaultName !== null));
  if (path.importTag !== Tag.None || path.loader !== null) validateAndSetImportType(self, path, stmt_);
  if (self.options.features.injectJestGlobals && isTestModule(path.text)) {
    for (const item of stmt_.items) {
      const api = mockApiFromExportName(item.alias);
      if (api !== null) self.importedMockApis.insert(item.name.ref_, api);
    }
  }
  // Track the items for this namespace
  self.importItemsForNamespace.insert(stmt_.namespaceRef, itemRefs);
  return pS(self, stmt_, loc);
}

function validateAndSetImportType<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  self: P<TYPESCRIPT, SCAN_ONLY>,
  path: ParsedPath,
  stmt: Pinned<AstSImport>,
): void {
  "use cold";
  const loader = path.loader;
  if (loader !== null) {
    const ref = new Ref<ImportRecordList>(self.importRecords);
    const result = importRecordListItemsMut(ref);
    self.importRecords = ref.value;
    result[stmt.importRecordIndex].loader = loader as Loader | null;
    if (loader === Loader.Sqlite || loader === Loader.SqliteEmbedded) {
      // arena-owned `StoreSlice<ClauseItem>` valid for parser 'a.
      for (const item of stmt.items) {
        // `ClauseItem.alias` is an arena-owned `StoreStr` valid for 'a.
        const alias = item.alias;
        if (!(isText(alias, "default") || isText(alias, "db"))) {
          pLog(self).addError(self.source, item.name.loc, letters('sqlite imports only support the "default" or "db" imports'));
          break;
        }
      }
    } else if (loader === Loader.File || loader === Loader.Text) {
      // arena-owned `StoreSlice<ClauseItem>` valid for parser 'a.
      for (const item of stmt.items) {
        // `ClauseItem.alias` is an arena-owned `StoreStr` valid for 'a.
        if (!isText(item.alias, "default")) {
          pLog(self).addErrorFmt<Pinned<Source> | null>(
            self.source,
            item.name.loc,
            `The "${LoaderFromFrom(loader)}" loader only supports the "default" import`,
          );
          break;
        }
      }
    }
  } else if (path.importTag === Tag.BakeResolveToSsrGraph) {
    const next = path.importTag;
    const ref = new Ref<ImportRecordList>(self.importRecords);
    const result = importRecordListItemsMut(ref);
    self.importRecords = ref.value;
    result[stmt.importRecordIndex].tag = next as Tag;
  }
}

export function createDefaultName<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(self: P<TYPESCRIPT, SCAN_ONLY>, loc: Loc): LocRef {
  const s = `${displayed(self.source.path.getName().fmtIdentifier())}_default`;
  const identifier = allocSliceCopy2(bytesNear(s));
  const name = new LocRef(loc, newSymbol(self, AstSymbolKind.Other, identifier));
  vecAppend<AstRef>(currentScopeMut(self).generated, name.ref_);
  return name;
}

export function newSymbol<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  self: P<TYPESCRIPT, SCAN_ONLY>,
  kind: AstSymbolKind,
  identifier: Bytes,
): AstRef {
  // @truncate
  const innerIndex = self.symbols.length;
  self.symbols.push(
    new AstSymbol(
      /* originalName */ identifier,
      /* namespaceAlias */ null,
      /* link */ REF_NONE,
      /* useCountEstimate */ 0,
      INVALID_CHUNK_INDEX,
      INVALID_NESTED_SCOPE_SLOT,
      kind,
      ImportItemStatus.None,
      /* flags */ 0,
    ),
  );
  if (self.typescript) self.tsUseCounts.push(0);
  return newRef(innerIndex, self.source.index, RefTag.Symbol);
}

export function discardScopesUpTo<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  self: P<TYPESCRIPT, SCAN_ONLY>,
  scopeIndex: usize,
): void {
  // Remove any direct children from their parent. `StoreRef` is `Copy` and
  // does not borrow `self`, so the immutable iter over `scopesInOrder`
  // can run while `children` is held `&mut` through the handle.
  const cur = self.currentScope;
  const currentScopePtr = storeRefAsPtr<Pinned<Scope>>(cur);
  const scope = storeRefAsPtr<Pinned<Scope>>(cur)!;
  const children = scope.children;
  for (let i = scopeIndex; i < self.scopesInOrder.length; i++) {
    const child = self.scopesInOrder.room[i];
    if (child === null) continue;
    const parent = storeRefAsPtr<Pinned<Scope>>(child.scopeRef())!.parent;
    const scope = parent !== null ? storeRefAsPtr<Pinned<Scope>>(parent) : undefined;
    if (scope !== undefined && scope === currentScopePtr) {
      let i2: usize = (vecLenU32(children) - 1) >>> 0;
      for (;;) {
        if (storeRefAsPtr<Pinned<Scope>>(children.room[i2]) === child.scope) {
          vecOrderedRemove(children, i2);
          break;
        }
        if (i2 === 0) break;
        i2--;
      }
    }
  }
  // Truncate the scope order where we started to pretend we never saw this scope
  self.scopesInOrder.truncate(scopeIndex);
}

export function defineExportedNamespaceBinding<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  self: P<TYPESCRIPT, SCAN_ONLY>,
  exportedMembers: Pinned<StringArrayHashMap<Pinned<TSNamespaceMember>>>,
  binding: Binding,
): void {
  "use cold";
  const data = binding.data;
  switch (data.kind) {
    case BKind.BMissing:
      break;
    case BKind.BIdentifier: {
      const id = storeRefGet(data.value);
      // `Symbol.originalName` is an arena-owned `StoreStr` valid for 'a.
      const name = self.symbols.room[refInnerIndex(id.ref)].originalName;
      exportedMembers.put(name, new TSNamespaceMember(binding.loc, { kind: AstTsDataKind.Property }));
      self.refToTsNamespaceMember.insert(id.ref, { kind: AstTsDataKind.Property });
      break;
    }
    case BKind.BObject: {
      const obj = data.value;
      for (const prop of storeRefAsPtr<Pinned<BObject>>(obj)!.properties) defineExportedNamespaceBinding(self, exportedMembers, prop.value);
      break;
    }
    case BKind.BArray: {
      const obj = data.value;
      for (const prop of storeRefAsPtr<Pinned<BArray>>(obj)!.items) defineExportedNamespaceBinding(self, exportedMembers, prop.binding);
      break;
    }
  }
}

export function forbidInitializers<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  self: P<TYPESCRIPT, SCAN_ONLY>,
  decls: Lasting<Pinned<Decl>[]>,
  loopType: string,
  isVar: boolean,
): void {
  const x = decls.length;
  if (x !== 0) {
    if (x === 1) {
      const value = decls[0].value;
      if (value !== null) {
        // This is a weird special case. Initializers are allowed in "var"
        // statements with identifier bindings.
        if (isVar && decls[0].binding.data.kind === BKind.BIdentifier) return;
        pLog(self).addErrorFmt<Pinned<Source> | null>(self.source, value.loc, `for-${loopType} loop variables cannot have an initializer`);
      }
    } else {
      pLog(self).addErrorFmt<Pinned<Source> | null>(
        self.source,
        decls[0].binding.loc,
        `for-${loopType} loops must have a single declaration`,
      );
    }
  }
}

export function requireInitializers<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  self: P<TYPESCRIPT, SCAN_ONLY>,
  KIND: AstSKind,
  decls: Lasting<Pinned<Decl>[]>,
): void {
  let what: string;
  if (KIND === AstSKind.KAwaitUsing || KIND === AstSKind.KUsing) what = "declaration";
  else if (KIND === AstSKind.KConst) what = "constant";
  else unreachable();
  for (const decl of decls) {
    if (decl.value === null) {
      const data = decl.binding.data;
      if (data.kind === BKind.BIdentifier) {
        const ident = data.value;
        // return;/
        const r = rangeOfIdentifier(self.source, decl.binding.loc);
        const identRef = storeRefAsPtr<Pinned<AstBIdentifier>>(ident)!.ref;
        const name = self.symbols.room[refInnerIndex(identRef)].originalName;
        pLog(self).addRangeErrorFmt(self.source, r, `The ${what} "${asUtf8(name)}" must be initialized`);
      } else {
        pLog(self).addErrorFmt<Pinned<Source> | null>(self.source, decl.binding.loc, `This ${what} must be initialized`);
      }
    }
  }
}

export function getOrCreateExportedNamespaceMembers<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  self: P<TYPESCRIPT, SCAN_ONLY>,
  name: Bytes,
  isExport: boolean,
  isEnumScope: boolean,
): Pinned<TSNamespaceScope> {
  "use cold";
  let map: Pinned<StringArrayHashMap<Pinned<TSNamespaceMember>>> | null;
  block: {
    // Merge with a sibling namespace from the same scope
    const existingMember = membersGet(currentScope(self).members, name);
    if (existingMember !== null) {
      const memberData = self.refToTsNamespaceMember.get(existingMember.ref_, autoHashContextCtxHash_AstRef, autoHashContextCtxEql_AstRef);
      if (memberData !== null) {
        if (memberData.kind === AstTsDataKind.Namespace) {
          map = memberData.value;
          break block;
        }
      }
    }
    // Merge with a sibling namespace from a different scope
    if (isExport) {
      const ns = currentScope(self).tsNamespace;
      if (ns !== null) {
        const exported = storeRefAsPtr<Pinned<StringArrayHashMap<Pinned<TSNamespaceMember>>>>(
          storeRefAsPtr<Pinned<TSNamespaceScope>>(ns)!.exportedMembers,
        )!;
        const member = exported.get(name);
        if (member !== null) {
          const data = member.data;
          if (data.kind === AstTsDataKind.Namespace) {
            map = data.value;
            break block;
          }
        }
      }
    }
    map = null;
  }
  const exportedMembers =
    map ?? storeRefFromBump(alloc<Pinned<StringArrayHashMap<Pinned<TSNamespaceMember>>>>(StringArrayHashMap.default2()));
  return storeRefFromBump<Pinned<TSNamespaceScope>>(
    alloc<Pinned<TSNamespaceScope>>(
      new TSNamespaceScope(/* argRef */ REF_NONE, exportedMembers, /* propertyAccesses */ StringArrayHashMap.default2(), isEnumScope),
    ),
  );
}

/** A bundle keeps the "use strict" of the code, and one such error would make the whole bundle unparsable. */
export function markFeatureUnderKeptDirective<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  feature: StrictModeFeature,
  r: Range,
  detail: Bytes,
): void {
  if (self.options.bundle && currentScope(self).strictMode === StrictModeKind.ExplicitStrictMode) {
    // It adds to the log, and nothing in it fails.
    failureOf(() => markStrictModeFeature(self, feature, r, detail), ThrownJsParserErrorError);
  }
}

export function markStrictModeFeature<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  self: P<TYPESCRIPT, SCAN_ONLY>,
  feature: StrictModeFeature,
  r: Range,
  detail: Bytes,
): void {
  let text: Bytes;
  switch (feature) {
    case StrictModeFeature.DeleteBareName:
      text = letters("Delete of a bare identifier");
      break;
    case StrictModeFeature.WithStatement:
      text = letters("With statements");
      break;
    case StrictModeFeature.EvalOrArguments: {
      const s = ArenaString.newIn();
      s.writeStr(`Declarations with the name "${asUtf8(detail)}"`)!;
      text = bytesNear(s.intoBumpStr());
      break;
    }
    default: {
      const s = ArenaString.newIn();
      s.writeStr(`"${asUtf8(detail)}" is a reserved word and`)!;
      text = bytesNear(s.intoBumpStr());
      break;
    }
  }
  const scope = currentScope(self);
  if (isStrictMode(self)) {
    let why = NOTHING;
    let where_ = RANGE_NONE;
    switch (scope.strictMode) {
      case StrictModeKind.ImplicitStrictModeImport:
        where_ = self.esmImportKeyword;
        break;
      case StrictModeKind.ImplicitStrictModeExport:
        where_ = self.esmExportKeyword;
        break;
      case StrictModeKind.ImplicitStrictModeTopLevelAwait:
        where_ = self.topLevelAwaitKeyword;
        break;
      case StrictModeKind.ImplicitStrictModeClass:
        why = letters("All code inside a class is implicitly in strict mode");
        where_ = self.enclosingClassKeyword;
        break;
      case StrictModeKind.ExplicitStrictMode:
        why = letters('Strict mode is triggered by a "use strict" directive');
        break;
    }
    if (why.length === 0) {
      const s = ArenaString.newIn();
      s.writeStr(`This file is implicitly in strict mode because of the "${asUtf8(self.source.textForRange(where_))}" keyword here`)!;
      why = bytesNear(s.intoBumpStr());
    }
    // bun_ast::Data is !Copy (Cow) — build the notes Box directly.
    const all: Lasting<AstData[]> = [rangeData<Pinned<Buf>>(self.source, where_, Buf.of(why))];
    pLog(self).addRangeErrorFmtWithNotes(self.source, r, all, `${asUtf8(text)} cannot be used in strict mode`);
  } else if (isStrictModeOutputFormat(self)) {
    pLog(self).addRangeErrorFmt(self.source, r, `${asUtf8(text)} cannot be used with the ESM output format due to strict mode`);
  }
}

export function isStrictMode<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(self: P<TYPESCRIPT, SCAN_ONLY>): boolean {
  return currentScope(self).strictMode !== StrictModeKind.SloppyMode;
}

function isStrictModeOutputFormat<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(self: P<TYPESCRIPT, SCAN_ONLY>): boolean {
  return self.options.bundle && formatIsEsm(self.options.outputFormat);
}

/**
 * Declare an ambient symbol resolvable BY NAME via `findSymbol`
 * during visit (writes `module_scope.members[name]`). Use for parser-minted
 * symbols that user code references as a bare identifier: CJS wrapper vars
 * (`exports`, `module`, `require`, `__dirname`, `__filename`), jest globals,
 * `hmr`.
 *
 * Collision contract when a user binding already owns `name` in
 * `moduleScope.members`:
 * - Both sides `Hoisted` and the file has no ESM syntax: not a collision
 *   (`var exports` inside the CJS wrapper merges with the `exports`
 *   argument). Returns the user's existing ref.
 * - Otherwise: returns a fresh ref appended to `moduleScope.generated`
 *   (so generated code referencing it still gets a renamer-unique name)
 *   and leaves the user's member entry untouched.
 *
 * Callers that only want to emit when the ambient was actually reached check
 * `symbols[ref].use_count_estimate > 0` after visit: a fresh shadowed ref
 * is never recorded by `findSymbol`, so the count stays 0.
 *
 * Named for its original CJS-wrapper callers. For parser-generated symbols
 * consumed BY REF (never via `findSymbol`), use
 * `declareGeneratedSymbol`.
 */
export function declareCommonJsSymbol<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, kind: AstSymbolKind, name: Bytes): AstRef {
  const nameHash = Scope.getMemberHash(name);
  const member = moduleScope(self).getMemberWithHash(name, nameHash);
  // If the code declared this symbol using "var name", then this is actually
  // not a collision. For example, node will let you do this:
  //
  //   var exports;
  //   module.exports.foo = 123;
  //   console.log(exports.foo);
  //
  // This works because node's implementation of CommonJS wraps the entire
  // source file like this:
  //
  //   (function(require, exports, module, __filename, __dirname) {
  //     var exports;
  //     module.exports.foo = 123;
  //     console.log(exports.foo);
  //   })
  //
  // Both the "exports" argument and "var exports" are hoisted variables, so
  // they don't collide.
  if (member !== null) {
    if (
      self.symbols.room[refInnerIndex(member.ref_)].kind === AstSymbolKind.Hoisted &&
      kind === AstSymbolKind.Hoisted &&
      !self.hasEsModuleSyntax
    )
      return member.ref_;
  }
  // Create a new symbol if we didn't merge with an existing one above
  const ref_ = newSymbol(self, kind, name);
  if (member === null) {
    const scope = moduleScopeMut(self);
    const ref = new Ref<Members>(scope.members);
    membersPut(ref, name, new Member(ref_, LOC_EMPTY));
    scope.members = ref.value;
    return ref_;
  }
  // If the variable was declared, then it shadows this symbol. The code in
  // this module will be unable to reference this symbol. However, we must
  // still add the symbol to the scope so it gets minified (automatically-
  // generated code may still reference the symbol).
  vecAppend<AstRef>(moduleScopeMut(self).generated, ref_);
  return ref_;
}

/** Hashed generated-symbol name; arena-owned for symbol lifetime. */
function hashGeneratedName<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, name: Bytes): Bytes {
  const hash = wyhashHash(name);
  const s = ArenaString.newIn();
  s.writeStr(`${asUtf8(name)}_${formatted(f => truncatedHash32Fmt(truncatedHash32(hash), f))}`)!;
  return bytesNear(s.intoBumpStr());
}

/**
 * Create a parser-generated symbol (runtime/JSX auto-imports, fast-refresh
 * hooks, etc.) and register it on `moduleScope.generated` only.
 *
 * Never inserts into `currentScope.members`, so a user binding of the
 * same name in any scope cannot capture it. Safe to call from the visit
 * pass where `currentScope` is nested.
 *
 * Name selection:
 * - `willUseRenamer` (bundle or `minifyIdentifiers`): keep
 *   `name` as-is. Collision-free printing additionally requires the ref
 *   to land in some live `Part.declaredSymbols` with `is_top_level =
 *   true` (or the file to be CJS-wrapped); callers do this via their
 *   import-stmt emitters (`generateImportStmt` etc.).
 *   `moduleScope.generated` alone is not read by `NumberRenamer`'s
 *   top-level pass for wrap=none/ESM.
 * - Otherwise: `printAst` uses `Renamer.noOp`, which prints
 *   `symbol.originalName` verbatim with no collision handling. The
 *   `generatedSymbolName` hash suffix appended here is the sole
 *   collision guard on that path.
 *
 * The `'static` bound is the line: generated symbols whose name is
 * computed at runtime (react-compiler temps, namespace refs from import
 * paths, `${name}` CJS-export shims) hand-roll `newSymbol` +
 * `moduleScope.generated.append` instead.
 */
export function declareGeneratedSymbol<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, kind: AstSymbolKind, name: Bytes): AstRef {
  let ref_: AstRef;
  if (willUseRenamer(self)) {
    ref_ = newSymbol(self, kind, name);
  } else {
    const hashed = hashGeneratedName(self, name);
    ref_ = newSymbol(self, kind, hashed);
  }
  vecAppend<AstRef>(moduleScopeMut(self).generated, ref_);
  return ref_;
}

export function declareSymbol<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  self: P<TYPESCRIPT, SCAN_ONLY>,
  kind: AstSymbolKind,
  loc: Loc,
  name: Bytes,
): AstRef {
  // p.checkForNonBMPCodePoint(loc, name)
  // Forbid declaring a symbol with a reserved word in strict mode
  if (isStrictMode(self) && addressOfBytes(name) !== addressOfBytes(ARGUMENTS_STR) && isStrictModeReservedWord(name))
    markStrictModeFeature(self, StrictModeFeature.ReservedWord, rangeOfIdentifier(self.source, loc), name);
  // Allocate a new symbol
  let ref_ = newSymbol(self, kind, name);
  // Single-probe `getOrPut`. The previous two-probe shape
  // (`members.get` then `members.put_borrowed`) existed only because the
  // merge decision read `this.currentScope()` while the entry borrow was
  // live, which under Stacked Borrows invalidated the entry's `&mut`.
  // That coupling is gone: `canMergeSymbolKinds` is an associated fn
  // taking the scope `Kind` by value, so we copy `scope.kind` out before
  // taking the entry, and every other read inside the match
  // (`this.symbols`, `this.log()`, `this.source`) touches `P` fields
  // disjoint from the arena `Scope` the entry borrows. Copying the
  // `StoreRef` out (instead of going through `currentScopeMut`, which
  // would tie the borrow to `&mut self`) is what lets borrowck see that
  // disjointness — `StoreRef` is `Copy` and does not borrow `self`, so
  // the entry below can coexist with `this.symbols` / `this.log()` reads.
  const scope = self.currentScope;
  const scopeKind = storeRefAsPtr<Pinned<Scope>>(scope)!.kind;
  const scope2 = storeRefAsPtr<Pinned<Scope>>(scope)!;
  const ref = new Ref<Members>(scope2.members);
  const entry = membersGetOrPutHashed(ref, membersHash(name), name);
  scope2.members = ref.value;
  if (entry.foundExisting) {
    const existing = aimed<Member>(entry.valuePtr);
    const symbolIdx = refInnerIndex(existing.ref_);
    const merge = Scope.canMergeSymbolKinds(scopeKind, self.symbols.room[symbolIdx].kind, kind, self.typescript);
    switch (merge) {
      case SymbolMergeResult.Forbidden: {
        // Entry already holds `existing`; leave it untouched.
        const orig = self.symbols.room[symbolIdx].originalName;
        pLog(self).addSymbolAlreadyDeclaredError(self.source, orig, loc, existing.loc);
        return existing.ref_;
      }
      case SymbolMergeResult.KeepExisting:
        ref_ = existing.ref_;
        break;
      case SymbolMergeResult.ReplaceWithNew: {
        self.symbols.room[symbolIdx].link = ref_;
        const existingKind = self.symbols.room[symbolIdx].kind;
        // If these are both functions, remove the overwritten declaration
        if (kindIsFunction(kind) && kindIsFunction(existingKind)) {
          self.symbols.room[symbolIdx].setRemoveOverwrittenFunctionDeclaration(true);
        } else if (
          storeRefEq(self.currentScope, self.moduleScope) &&
          ((existingKind === AstSymbolKind.Hoisted && kindIsFunction(kind)) ||
            (kindIsFunction(existingKind) && kind === AstSymbolKind.Hoisted))
        ) {
          // "var foo; function foo() {}" or "function foo() {} var foo;"
          self.hasTopLevelFunctionMergedWithVar = true;
        }
        break;
      }
      case SymbolMergeResult.BecomePrivateGetSetPair:
        ref_ = existing.ref_;
        self.symbols.room[symbolIdx].kind = AstSymbolKind.PrivateGetSetPair;
        break;
      case SymbolMergeResult.BecomePrivateStaticGetSetPair:
        ref_ = existing.ref_;
        self.symbols.room[symbolIdx].kind = AstSymbolKind.PrivateStaticGetSetPair;
        break;
      default:
        break;
    }
  }
  aim<Member>(entry.valuePtr, new Member(ref_, loc));
  return ref_;
}

export function validateFunctionName<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  self: P<TYPESCRIPT, SCAN_ONLY>,
  func: Pinned<Fn>,
): void {
  const name = func.name;
  if (name !== null) {
    const originalName = self.symbols.room[refInnerIndex(name.ref_)].originalName;
    if ((func.flags & (1 << FlagsFunction.IsAsync)) !== 0 && isText(originalName, "await")) {
      pLog(self).addRangeError(self.source, rangeOfIdentifier(self.source, name.loc), letters('An async function cannot be named "await"'));
      return;
    }
    if ((func.flags & (1 << FlagsFunction.IsGenerator)) !== 0 && isText(originalName, "yield")) {
      pLog(self).addRangeError(
        self.source,
        rangeOfIdentifier(self.source, name.loc),
        letters('A generator function expression cannot be named "yield"'),
      );
    }
  }
}

export function declareBinding<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  self: P<TYPESCRIPT, SCAN_ONLY>,
  kind: AstSymbolKind,
  binding: Ref<Binding>,
  opts: Pinned<ParseStatementOptions>,
): void {
  switch (binding.value.data.kind) {
    case BKind.BMissing:
      break;
    case BKind.BIdentifier:
      if (!opts.isTypescriptDeclare || (statementScopeIsNamespace(opts.scope) && opts.isExport)) {
        const next = declareSymbol(
          self,
          kind,
          binding.value.loc,
          loadNameFromRef(self, storeRefAsPtr<Pinned<AstBIdentifier>>(getValueOfB(binding.value.data))!.ref),
        );
        storeRefAsPtr<Pinned<AstBIdentifier>>(getValueOfB(binding.value.data))!.ref = next;
      }
      break;
    case BKind.BArray:
      for (const item of storeRefAsPtr<Pinned<BArray>>(getValueOfB_2(binding.value.data))!.itemsMut()) {
        try {
          const ref = new Ref<Binding>(item.binding);
          try {
            declareBinding(self, kind, ref, opts);
          } finally {
            item.binding = ref.value;
          }
        } catch (e) {
          if (!(e instanceof ThrownJsParserErrorError)) throw e;
          unreachable();
        }
      }
      break;
    case BKind.BObject:
      for (const prop of storeRefAsPtr<Pinned<BObject>>(getValueOfB_3(binding.value.data))!.propertiesMut()) {
        try {
          const ref = new Ref<Binding>(prop.value);
          try {
            declareBinding(self, kind, ref, opts);
          } finally {
            prop.value = ref.value;
          }
        } catch (e) {
          if (!(e instanceof ThrownJsParserErrorError)) throw e;
          unreachable();
        }
      }
      break;
  }
}

export function storeNameInRef<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(self: P<TYPESCRIPT, SCAN_ONLY>, name: Bytes): AstRef {
  if (self.scanOnly && self.typescript) {
    const uses = self.parsePassSymbolUses;
    if (uses !== null) {
      const res = uses.getPtrMutParsePassSymbolUse(name);
      if (res !== null) aim<ParsePassSymbolUse>(res, aimed<ParsePassSymbolUse>(res).withUsed(true));
    }
  }
  const contentsPtr = addressOfBytes(cowDeref_U8s(self.source.contents));
  const namePtr = addressOfBytes(name);
  if (contentsPtr <= namePtr && namePtr + name.length <= contentsPtr + cowDeref_U8s(self.source.contents).length) {
    // Both values are
    // bounded by `source.contents.len()` which the lexer already
    // requires to fit in u32 (Loc is i32). debug_assert preserves the
    // safety check without the per-identifier branch in release.
    const off = namePtr - contentsPtr;
    return newRef(name.length >>> 0, off >>> 0, RefTag.SourceContentsSlice);
  }
  // `allocatedNames.len()` is bounded by the
  // symbol budget (asserted by Ref::pack's INNER_INDEX_BITS check).
  const innerIndex = self.allocatedNames.length;
  self.allocatedNames.push(name);
  return refInit(innerIndex, self.source.index, false);
}

export function addImportRecord<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  self: P<TYPESCRIPT, SCAN_ONLY>,
  kind: ImportKind,
  loc: Loc,
  name: Bytes,
): u32 {
  return addImportRecordByRange(self, kind, self.source.rangeOfString(loc), name);
}

export function addImportRecordByRange<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  self: P<TYPESCRIPT, SCAN_ONLY>,
  kind: ImportKind,
  range: Range,
  name: Bytes,
): u32 {
  "use inline";
  return addImportRecordByRangeAndPath(self, kind, range, pinned(Path.init(name)));
}

function addImportRecordByRangeAndPath<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  self: P<TYPESCRIPT, SCAN_ONLY>,
  kind: ImportKind,
  range: Range,
  path: Pinned<Path>,
): u32 {
  const path2 = pinned(path.copy());
  // No `impl Default for ImportRecord` (range/path/kind have no defaults) —
  // spell out the optional fields explicitly.
  const index = importRecordListLen(self.importRecords);
  self.importRecords = importRecordListPush(
    self.importRecords,
    new ImportRecord(
      range,
      path2.copy(),
      kind,
      Tag.None,
      /* loader */ null,
      /* sourceIndex */ INDEX_INVALID,
      /* originalPath */ NOTHING,
      /* flags */ 0,
    ),
  );
  return index;
}

export function popScope<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(self: P<TYPESCRIPT, SCAN_ONLY>): void {
  // `StoreRef` handle is `Copy` and does not borrow `self`, so the loop
  // body can write to `this.symbols` (disjoint allocation) while the
  // scope is read via `Deref`.
  const currentScope = self.currentScope;
  // We cannot rename anything inside a scope containing a direct eval() call
  if (storeRefAsPtr<Pinned<Scope>>(currentScope)!.containsDirectEval) {
    let iter = membersIter(storeRefAsPtr<Pinned<Scope>>(currentScope)!.members);
    for (;;) {
      const ref = new Ref<MembersIter>(iter);
      const member = membersIterNext(ref);
      iter = ref.value;
      if (member === null) break;
      // Using direct eval when bundling is not a good idea in general because
      // esbuild must assume that it can potentially reach anything in any of
      // the containing scopes. We try to make it work but this isn't possible
      // in some cases.
      //
      // For example, symbols imported using an ESM import are a live binding
      // to the underlying symbol in another file. This is emulated during
      // scope hoisting by erasing the ESM import and just referencing the
      // underlying symbol in the flattened bundle directly. However, that
      // symbol may have a different name which could break uses of direct
      // eval:
      //
      //   // Before bundling
      //   import { foo as bar } from './foo.js'
      //   console.log(eval('bar'))
      //
      //   // After bundling
      //   let foo = 123 // The contents of "foo.js"
      //   console.log(eval('bar'))
      //
      // There really isn't any way to fix this. You can't just rename "foo" to
      // "bar" in the example above because there may be a third bundled file
      // that also contains direct eval and imports the same symbol with a
      // different conflicting import alias. And there is no way to store a
      // live binding to the underlying symbol in a variable with the import's
      // name so that direct eval can access it:
      //
      //   // After bundling
      //   let foo = 123 // The contents of "foo.js"
      //   const bar = /* cannot express a live binding to "foo" here */
      //   console.log(eval('bar'))
      //
      // Technically a "with" statement could potentially make this work (with
      // a big hit to performance), but they are deprecated and are unavailable
      // in strict mode. This is a non-starter since all ESM code is strict mode.
      //
      // So while we still try to obey the requirement that all symbol names are
      // pinned when direct eval is present, we make an exception for top-level
      // symbols in an ESM file when bundling is enabled. We make no guarantee
      // that "eval" will be able to reach these symbols and we allow them to be
      // renamed or removed by tree shaking.
      // if (p.currentScope.parent == null and p.has_es_module_syntax) {
      //     continue;
      // }
      self.symbols.room[refInnerIndex(member[1].ref_)].setMustNotBeRenamed(true);
    }
  }
  // The parse pass pops scopes before the visit pass numbers them.
  if (storeRefAsPtr<Pinned<Scope>>(currentScope)!.visitSpan[0] !== 0xffffffff) {
    const next = (self.visitScopeCount - 1) >>> 0;
    const scope2 = storeRefAsPtr<Pinned<Scope>>(currentScope)!;
    scope2.visitSpan = [scope2.visitSpan[0], next];
  }
  const parent = storeRefAsPtr<Pinned<Scope>>(currentScope)!.parent;
  if (parent === null) {
    panic(self, "Internal error: attempted to call popScope() on the topmost scope", "");
    unreachable();
  }
  self.currentScope = parent;
}

export function markExprAsParenthesized<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  self: P<TYPESCRIPT, SCAN_ONLY>,
  expr: Ref<Expr>,
): void {
  const data = expr.value.data;
  if (data.kind === AstExprDataKind.EArray) {
    storeRefAsPtr<EArray>(getValueOfData_2(expr.value.data))!.isParenthesized = true;
    return;
  }
  if (data.kind === AstExprDataKind.EObject) storeRefAsPtr<EObject>(getValueOfData(expr.value.data))!.isParenthesized = true;
}

export function panic<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  self: P<TYPESCRIPT, SCAN_ONLY>,
  fmt: string,
  args: string,
): never {
  "use alone";
  "use among threads";
  panicLoc(self, fmt, args, null);
  unreachable();
}

function panicLoc<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  self: P<TYPESCRIPT, SCAN_ONLY>,
  fmt: string,
  args: string,
  loc: Loc | null,
): never {
  "use alone";
  "use among threads";
  // panic during visit pass leaves the lexer at the end, which
  // would make this location absolutely useless.
  const location = loc ?? self.lexer.loc();
  if (usizeOfInt(location) < cowDeref_U8s(self.lexer.source.contents).length && !locIsEmpty(location))
    pLog(self).addRangeErrorFmt(self.source, new Range(location, 0), "panic here");
  pLog(self).level = Level.Verbose;
  pLog(self).print(errorWriter());
  unreachable();
}

function jsxStringsToMemberExpression<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, loc: Loc, parts: Lasting<Bytes[]>): Expr {
  const result = findSymbol(self, loc, parts[0]);
  const initialValue = handleIdentifier(
    self,
    loc,
    identifierWithCanBeRemovedIfUnused(identifierWithMustKeepDueToWithStmt(identifierInit(result.ref), result.isInsideWithScope), true),
    parts[0],
    parts.length > 1 ? UsedAs.Object : UsedAs.Value,
    true,
  );
  if (parts.length > 1) return memberExpression(self, loc, initialValue, subarray(parts, 1));
  return initialValue;
}

/**
 * The classic runtime's `options.jsx.factory` / `options.jsx.fragment` as
 * a member expression (`React.createElement`), resolved from the current
 * scope. `options.jsx` is dropped when `Parser.parse` returns, but the
 * parts live on in symbols and `E.Dot.name` until the printer runs, so
 * they are duped into the AST arena.
 */
export function jsxClassicMemberExpression<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  loc: Loc,
  members: (a: Pinned<Pragma>) => MemberList,
): Expr {
  const iterator = memberListIter(members(self.options.jsx));
  const all = pinned(new Vec<Bytes>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) all.push(allocSliceCopy2(next));
  const parts = all.all();
  return unfailing(() => jsxStringsToMemberExpression(self, loc, parts), ThrownJsParserErrorError);
}

function memberExpression<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  loc: Loc,
  initialValue: Expr,
  parts: Lasting<Bytes[]>,
): Expr {
  let target = initialValue;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const rewrote = maybeRewritePropertyAccess(self, loc, target, part, loc, i + 1 < parts.length ? UsedAs.Object : UsedAs.Value);
    if (rewrote !== null) {
      target = rewrote as Expr;
    } else {
      const isImportPropertyUse = recordImportPropertyUse(self, target, part, UsedAs.Value);
      target = newExpr(
        self,
        pinned(
          new Dot(
            target,
            /* name */ part,
            loc,
            /* optionalChain */ null,
            /* canBeRemovedIfUnused */ self.options.features.deadCodeElimination,
            /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
            isImportPropertyUse,
          ),
        ),
        loc,
        ownIntoDataStore,
      );
    }
  }
  return target;
}

export function willNeedBindingPattern<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(self: P<TYPESCRIPT, SCAN_ONLY>): boolean {
  switch (self.lexer.token) {
    case T.TEquals:
      // "[a] = b;"
      return true;
    case T.TIn:
      // "for ([a] in b) {}"
      return !self.allowIn;
    case T.TIdentifier:
      // "for ([a] of b) {}"
      return !self.allowIn && self.lexer.isContextualKeyword(letters("of"));
    default:
      return false;
  }
}

/** Returns `false` if visiting removed every statement and no part was pushed. */
export function appendPart<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  parts: Pinned<Vec<Pinned<Part>>>,
  stmts: Lasting<Stmt[]>,
): boolean {
  // Uses recorded outside a part's visit (the parse pass resolving
  // decorator-metadata types) belong to no part.
  self.partUses.length = 0;
  self.partGeneration = (self.partGeneration + 1) >>> 0;
  self.declaredSymbols.clearRetainingCapacity();
  self.scopesForCurrentPart.length = 0;
  self.importRecordsForCurrentPart.length = 0;
  self.importSymbolPropertyUses.clearRetainingCapacity();
  self.hadCommonjsNamedExportsThisVisit = false;
  let opts = StmtsKind.None;
  const partStmts = pinned(vecOf(stmts.slice()));
  const ref = new Ref<StmtsKind>(opts);
  try {
    visitStmtsAndPrependTempRefs(self, partStmts, ref);
  } finally {
    opts = ref.value;
  }
  // Insert any relocated variable statements now
  if (self.relocatedTopLevelVars.length !== 0) {
    const alreadyDeclared = pinned(HashMap.default2<AstRef, true, AutoHashContext, typeof OfAutoHashContext3>(OfAutoHashContext3));
    const end = self.relocatedTopLevelVars.length;
    for (let i = 0; i < end; i++) {
      // Follow links because "var" declarations may be merged due to hoisting
      let local = self.relocatedTopLevelVars.room[i];
      if (!refIsEmpty(local.ref_)) {
        const next = followSymbols(self.symbols.all(), local.ref_);
        local = local.withRef(next);
      }
      self.relocatedTopLevelVars.room[i] = local;
      const ref_ = refToNullable(local.ref_);
      if (ref_ === null) continue;
      const declarationEntry = alreadyDeclared.getOrPutTrue(ref_);
      if (!declarationEntry.foundExisting) {
        const decls = pinned(astAllocVec<Pinned<Decl>>());
        vecAppend2(decls, pinned(new Decl(b(self, pinned(new AstBIdentifier(ref_)), local.loc), null)));
        partStmts.push(pS(self, pinned(new Local(AstSKind.KVar, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), local.loc));
        self.declaredSymbols.append(new DeclaredSymbol(ref_, true));
      }
    }
    self.relocatedTopLevelVars.length = 0;
  }
  const appended = partStmts.length !== 0;
  if (appended) {
    const finalStmts = partStmts.all();
    const canBeRemovedIfUnused = stmtsCanBeRemovedIfUnused(self, finalStmts);
    const symbolUses = pinned(takeSymbolUses(self));
    const importSymbolPropertyUses = self.importSymbolPropertyUses.isEmpty() ? null : takeImportSymbolPropertyUses(self);
    const ownedSlice = pinned(self.declaredSymbols.clone());
    self.declaredSymbols.clearRetainingCapacity();
    const fromSlice2 = pinned(vecFromSlice(self.importRecordsForCurrentPart.all()));
    self.importRecordsForCurrentPart.length = 0;
    const scopes: Lasting<(Pinned<Scope> | null)[]> =
      self.scopesForCurrentPart.length === 0 ? [] : exactCopy(self.scopesForCurrentPart.all());
    self.scopesForCurrentPart.length = 0;
    const tag = self.hadCommonjsNamedExportsThisVisit ? PartTag.CommonjsNamedExport : PartTag.None;
    parts.push(
      new Part(
        finalStmts,
        scopes,
        /* importRecordIndices */ fromSlice2.moved(),
        /* declaredSymbols */ ownedSlice.moved(),
        symbolUses.moved(),
        importSymbolPropertyUses,
        /* dependencies */ new Vec<Dependency>(),
        canBeRemovedIfUnused,
        /* forceTreeShaking */ false,
        tag,
      ),
    );
    // `symbolUses` / `importSymbolPropertyUses` were already reset
    // to empty by `core::mem::take` above; no second assignment needed.
    self.hadCommonjsNamedExportsThisVisit = false;
  } else if (self.declaredSymbols.len() > 0 || self.partUses.length !== 0) {
    // if the part is dead, invalidate all the usage counts
    const symbolUses = pinned(takeSymbolUses(self));
    const declaredSymbols = pinned(self.declaredSymbols.clone());
    clearSymbolUsagesFromDeadPart(
      self,
      pinned(
        new Part(
          /* stmts */ [],
          /* scopes */ [],
          /* importRecordIndices */ new Vec<u32>(),
          declaredSymbols.moved(),
          symbolUses.moved(),
          /* importSymbolPropertyUses */ null,
          /* dependencies */ new Vec<Dependency>(),
          /* canBeRemovedIfUnused */ false,
          /* forceTreeShaking */ false,
          PartTag.None,
        ),
      ),
    );
    self.declaredSymbols.clearRetainingCapacity();
    self.importRecordsForCurrentPart.length = 0;
  }
  return appended;
}

/** A pattern runs getters or the iterator on its value, so only a literal value is side-effect free. */
function declBindingCanBeRemovedIfUnusedWithoutDceCheck<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  decl: Pinned<Decl>,
): boolean {
  "use inline";
  const value = decl.value;
  if (value !== null) return patternCanBeRemovedIfUnusedWithoutDceCheck(self, decl.binding, value);
  if (decl.binding.data.kind === BKind.BIdentifier) return true;
  return false;
}

function patternCanBeRemovedIfUnusedWithoutDceCheck<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  binding: Binding,
  value: Expr,
): boolean {
  const data = binding.data;
  switch (data.kind) {
    case BKind.BIdentifier:
    case BKind.BMissing:
      return true;
    case BKind.BArray: {
      const bi = data.value;
      // Like esbuild: identifiers and holes over an array literal only.
      if (value.data.kind !== AstExprDataKind.EArray) return false;
      for (const item of storeRefAsPtr<Pinned<BArray>>(bi)!.items) {
        const data = item.binding.data;
        if (!(data.kind === BKind.BIdentifier || data.kind === BKind.BMissing)) return false;
        const default_ = item.defaultValue;
        if (default_ !== null) {
          if (!exprCanBeRemovedIfUnusedWithoutDceCheck(self, default_)) return false;
        }
      }
      return true;
    }
    case BKind.BObject: {
      const bo = data.value;
      // Every key of the pattern must name a data property of the literal.
      const data2 = value.data as AstExprData;
      if (data2.kind !== AstExprDataKind.EObject) return false;
      const literal = data2.value;
      if (!objectLiteralHasOnlyPlainKeys(storeRefAsPtr<EObject>(literal)!)) return false;
      for (const property of storeRefAsPtr<Pinned<BObject>>(bo)!.properties) {
        if ((property.flags & (1 << AstProperty.IsSpread)) !== 0 || (property.flags & (1 << AstProperty.IsComputed)) !== 0) return false;
        const default_ = property.defaultValue;
        if (default_ !== null) {
          if (!exprCanBeRemovedIfUnusedWithoutDceCheck(self, default_)) return false;
        }
        const data = property.key.data;
        if (data.kind !== AstExprDataKind.EString) return false;
        const key = data.value;
        const matched = objectLiteralDataProperty(storeRefAsPtr<EObject>(literal)!, storeRefAsPtr<Pinned<EString>>(key)!);
        if (matched === null) return false;
        if (!patternCanBeRemovedIfUnusedWithoutDceCheck(self, property.value, matched)) return false;
      }
      return true;
    }
  }
}

/** Only string keys (a numeric key `0` is the same property as `"0"`), no spread, no computed key, and no `__proto__` (it sets the prototype). */
function objectLiteralHasOnlyPlainKeys(literal: EObject): boolean {
  const found = vecSlice<Vec<Pinned<AstGProperty>>, Pinned<AstGProperty>>(literal.properties).every(item => {
    const holds =
      item.kind !== PropertyKind.Spread &&
      (item.flags & (1 << AstProperty.IsComputed)) === 0 &&
      item.initializer === null &&
      item.key !== null &&
      item.key.data.kind === AstExprDataKind.EString &&
      !storeRefAsPtr<Pinned<EString>>(item.key.data.value)!.eqlComptime(letters("__proto__"));
    return holds;
  });
  return found;
}

/** The value of data property `key`: the last duplicate key wins, an accessor gives `null`. */
function objectLiteralDataProperty(literal: EObject, key: Pinned<EString>): Expr | null {
  const all = vecSlice<Vec<Pinned<AstGProperty>>, Pinned<AstGProperty>>(literal.properties);
  let found: Pinned<AstGProperty> | null = null;
  for (let i = all.length - 1; i >= 0; i--) {
    const property = all[i];
    const propertyKey = property.key;
    if (propertyKey !== null && propertyKey.data.kind === AstExprDataKind.EString) {
      const literalKey = propertyKey.data.value;
      if (storeRefAsPtr<Pinned<EString>>(literalKey)!.eqlString(key)) {
        found = property;
        break;
      }
    }
  }
  return found !== null ? (found.kind === PropertyKind.Normal ? found.value : null) : null;
}

function stmtsCanBeRemovedIfUnused<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, stmts: Lasting<Stmt[]>): boolean {
  "use inline";
  if (!self.options.features.deadCodeElimination) return false;
  return stmtsCanBeRemovedIfUnusedWithoutDceCheck(self, stmts);
}

function stmtsCanBeRemovedIfUnusedWithoutDceCheck<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, stmts: Lasting<Stmt[]>): boolean {
  for (const stmt of stmts) {
    const data = stmt.data;
    switch (data.kind) {
      case AstStmtDataKind.SFunction:
      case AstStmtDataKind.SEmpty:
      case AstStmtDataKind.SImport:
        break;
      case AstStmtDataKind.SClass:
        // These never have side effects
        // Let these be removed if they are unused. Note that we also need to
        // check if the imported file is marked as "sideEffects: false" before we
        // can remove a SImport statement. Otherwise the import must be kept for
        // its side effects.
        // These never have side effects
        if (!classCanBeRemovedIfUnused(self, storeRefAsPtr<Pinned<AstSClass>>(data.value)!.class_)) return false;
        break;
      case AstStmtDataKind.SExpr: {
        const st = data.value;
        // Expressions marked with this are automatically generated and have
        // no side effects by construction.
        if (storeRefAsPtr<Pinned<SExpr>>(st)!.doesNotAffectTreeShaking) continue;
        if (!exprCanBeRemovedIfUnusedWithoutDceCheck(self, storeRefAsPtr<Pinned<SExpr>>(st)!.value)) return false;
        break;
      }
      case AstStmtDataKind.SLocal: {
        const st = data.value;
        // "await" is a side effect because it affects code timing
        if (storeRefAsPtr<Pinned<Local>>(st)!.kind === AstSKind.KAwaitUsing) return false;
        for (const decl of vecSlice<Vec<Pinned<Decl>>, Pinned<Decl>>(storeRefAsPtr<Pinned<Local>>(st)!.decls)) {
          if (!declBindingCanBeRemovedIfUnusedWithoutDceCheck(self, decl)) return false;
          const declValue = decl.value;
          if (declValue !== null) {
            if (!exprCanBeRemovedIfUnusedWithoutDceCheck(self, declValue)) return false;
            if (storeRefAsPtr<Pinned<Local>>(st)!.kind === AstSKind.KUsing) {
              // "using" declarations are only side-effect free if they are initialized to null or undefined
              const data = declValue.data;
              if (!(data.kind === AstExprDataKind.ENull || data.kind === AstExprDataKind.EUndefined)) return false;
            }
          }
        }
        break;
      }
      case AstStmtDataKind.STry: {
        const try_ = data.value;
        // arena-owned `StoreSlice<Stmt>` valid for parser 'a; no aliasing &mut outstanding
        if (
          !stmtsCanBeRemovedIfUnusedWithoutDceCheck(self, storeRefAsPtr<Pinned<Try>>(try_)!.body) ||
          (storeRefAsPtr<Pinned<Try>>(try_)!.finally_ !== null &&
            !stmtsCanBeRemovedIfUnusedWithoutDceCheck(self, storeRefAsPtr<Pinned<Try>>(try_)!.finally_!.stmts))
        )
          return false;
        break;
      }
      case AstStmtDataKind.SExportClause:
      case AstStmtDataKind.SExportFrom:
        break;
      case AstStmtDataKind.SExportDefault: {
        // Exports are tracked separately, so this isn't necessary
        const x = storeRefAsPtr<Pinned<ExportDefault>>(data.value)!.value;
        if (x.kind === StmtOrExprKind.Stmt) {
          const data = x.value.data;
          switch (data.kind) {
            case AstStmtDataKind.SExpr: {
              const sExpr = data.value;
              if (!exprCanBeRemovedIfUnusedWithoutDceCheck(self, storeRefAsPtr<Pinned<SExpr>>(sExpr)!.value)) return false;
              break;
            }
            case AstStmtDataKind.SFunction:
              break;
            case AstStmtDataKind.SClass:
              if (!classCanBeRemovedIfUnused(self, storeRefAsPtr<Pinned<AstSClass>>(data.value)!.class_)) return false;
              break;
            default:
              // Standard decorator lowering can produce non-class
              // statements as the export default value; conservatively
              // assume they have side effects.
              return false;
          }
        } else {
          const exp = x.value;
          if (!exprCanBeRemovedIfUnusedWithoutDceCheck(self, exp)) return false;
        }
        break;
      }
      default:
        // Assume that all statements not explicitly special-cased here have side
        // effects, and cannot be removed even if unused
        return false;
    }
  }
  return true;
}

export function deoptimizeCommonJsNamedExports<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>): void {
  "use inline";
  // exists for debugging
  self.commonjsNamedExportsDeoptimized = true;
}

/** Records an assignment to `exports.name`, or a call of it. */
export function noteCommonjsExportUse<TYPESCRIPT extends boolean>(
  p: P<TYPESCRIPT, false>,
  name: Bytes,
  ref_: AstRef,
  usedAs: UsedAs,
): void {
  if (usedAsIsAssigned(usedAs)) {
    const export_ = p.commonjsNamedExports.getMut(name);
    if (export_ !== null) export_.assignCount = saturatingAddU32(export_.assignCount, 1);
  }
  if (usedAsIsCallee(usedAs)) {
    p.symbols.room[refInnerIndex(ref_)].setCalledAsMethod(true);
    if (!p.isRevisitForSubstitution) {
      const self = pinned(
        p.importSymbolPropertyUses.getOrPutValue(
          p.exportsRef,
          pinned(StringHashMap.default2<PropertyUse, typeof OfBytes3>(OfBytes3)),
          stringHashMapPropertyUseAstAllocDefault_Default,
        ),
      ).valuePtr;
      const value = PropertyUse.default();
      const hash = self.hashKey(name);
      const fromKeyHashedNocheck = self.inner.rawEntryMut().fromKeyHashedNocheck(hash, name);
      let propertyUse: Aim<PropertyUse>;
      if (fromKeyHashedNocheck.kind === RawEntryMutKind.Occupied) {
        const e = fromKeyHashedNocheck.value;
        const at = e.at;
        propertyUse = new ToItem<PropertyUse>(e.map.values, at);
      } else {
        const e = fromKeyHashedNocheck.value;
        const at = e.map.add(hash, ownedKey(name), value);
        propertyUse = new ToItem<PropertyUse>(e.map.values, at);
      }
      aim<PropertyUse>(
        propertyUse,
        aimed<PropertyUse>(propertyUse).withCountEstimate((aimed<PropertyUse>(propertyUse).countEstimate + 1) >>> 0),
      );
      aim<PropertyUse>(propertyUse, aimed<PropertyUse>(propertyUse).withIsCallTarget(true));
    }
  }
}

/** Sets `CALL_IGNORES_THIS` on each lifted export whose calls ignore `this`. */
function markCommonjsExportsThatIgnoreThis<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>): void {
  for (const export_ of self.commonjsNamedExports.inner.getValues<
    Pinned<CommonJSNamedExport>,
    Vec<Pinned<CommonJSNamedExport>>,
    Pinned<CommonJSNamedExport>
  >()) {
    if (export_.assignCount !== 1) continue;
    const declValue = export_.declValue;
    let ignoresThis: boolean;
    switch (declValue.kind) {
      case CommonJSExportValueKind.Other:
        ignoresThis = false;
        break;
      case CommonJSExportValueKind.FunctionIgnoringThis:
        ignoresThis = true;
        break;
      case CommonJSExportValueKind.Identifier: {
        const binding = declValue.value;
        // An assignment can change `name`. A merged `var` keeps the file wrapped.
        const symbol = self.symbols.room[refInnerIndex(binding)];
        ignoresThis = kindIsFunction(symbol.kind) && symbol.callIgnoresThis() && !symbol.hasBeenAssignedTo();
        break;
      }
    }
    if (ignoresThis) self.symbols.room[refInnerIndex(export_.locRef.ref_)].setCallIgnoresThis(true);
  }
}

/** Moves the recorded calls out of each part. A call that reads `this` uses `exportsRef`. */
function useNamespaceForMethodCalls<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, parts: Lasting<Pinned<Part>[]>): void {
  for (const part of parts) {
    const uses = part.importSymbolPropertyUses;
    if (uses === null) continue;
    const calls = uses.removeRef(self.exportsRef);
    if (calls === null) continue;
    if (uses.isEmpty())
      part.importSymbolPropertyUses = null as Pinned<
        ArrayHashMap<AstRef, Pinned<StringHashMap<PropertyUse, Vec<PropertyUse>, typeof OfBytes3>>>
      > | null;
    const iterator = pinned(calls.inner.iter());
    let count: u32 = 0;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      const name = next[0];
      const commonJSNamedExport = self.commonjsNamedExports.get(name);
      if (!(commonJSNamedExport !== null && !self.symbols.room[refInnerIndex(commonJSNamedExport.locRef.ref_)].callIgnoresThis())) continue;
      count += next[1].countEstimate;
    }
    if (count > 0) {
      const getorputresult = pinned(part.symbolUses.getOrPutValueRef(self.exportsRef, 0));
      const to = getorputresult.valuePtr;
      const ref = new Ref<u32>(aimed(to));
      useMerge(ref, useUnscoped(count));
      aim<u32>(to, ref.value);
    }
  }
}

export function maybeKeepExprSymbolName<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  expr: Expr,
  originalName: Bytes,
  wasAnonymousNamedExpr: boolean,
): Expr {
  "use inline";
  if (wasAnonymousNamedExpr) return keepExprSymbolName(self, expr, originalName);
  return expr;
}

export function valueForThis<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, loc: Loc): Expr | null {
  if (!self.fnOnlyDataVisit.isThisNested) {
    // In the REPL, top-level `this` must evaluate to the global object
    // (matching Node's `> this` and `deno repl > this`). The REPL wraps
    // user input in an arrow IIFE that has no `exports` binding, so the
    // CommonJS substitution below would emit a reference to an
    // undefined `exports`. Leaving `E.This` in place lets the arrow
    // inherit `this` from the enclosing (global) scope at runtime.
    if (self.options.replMode) return null;
    // In an ES6 module, "this" is supposed to be undefined. Instead of
    // doing this at runtime using "fn.call(undefined)", we do it at
    // compile time using expression substitution here.
    if (self.hasEsModuleSyntax && self.commonjsNamedExports.inner.count() === 0) return new Expr(loc, nullValueExpr());
    // In a CommonJS module, "this" is supposed to be the same as "exports".
    // Instead of doing this at runtime using "fn.call(module.exports)", we
    // do it at compile time using expression substitution here.
    const exportsRef = self.exportsRef;
    recordUsage(self, exportsRef);
    deoptimizeCommonJsNamedExports(self);
    return newExpr<TYPESCRIPT, false, AstEIdentifier>(self, exportsRef, loc, identifierIntoDataStore);
  }
  return null;
}

export function isValidAssignmentTarget<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, expr: Expr): boolean {
  const data = expr.data;
  switch (data.kind) {
    case AstExprDataKind.EIdentifier: {
      const ident = data.value;
      return !isEvalOrArguments(loadNameFromRef(self, ident));
    }
    case AstExprDataKind.EDot:
      return storeRefAsPtr<Pinned<Dot>>(data.value)!.optionalChain === null;
    case AstExprDataKind.EIndex:
      return storeRefAsPtr<Pinned<Index>>(data.value)!.optionalChain === null;
    case AstExprDataKind.EArray:
      return !storeRefAsPtr<EArray>(data.value)!.isParenthesized;
    case AstExprDataKind.EObject:
      return !storeRefAsPtr<EObject>(data.value)!.isParenthesized;
    default:
      return false;
  }
}

/**
 * This is only allowed to be called if allow_runtime is true
 * If --target=bun, this does nothing.
 */
export function recordUsageOfRuntimeRequire<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>): void {
  // target bun does not have __require
  if (self.options.features.autoPolyfillRequire) {
    ensureRequireSymbol(self);
    const r = runtimeIdentifierRef(self, letters("__require"));
    recordUsage(self, r);
  }
}

export function ignoreUsageOfRuntimeRequire<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>): void {
  if (self.options.features.autoPolyfillRequire) {
    const r = runtimeIdentifierRef(self, letters("__require"));
    ignoreUsage(self, r);
    self.symbols.room[refInnerIndex(self.requireRef)].useCountEstimate = Math.max(
      self.symbols.room[refInnerIndex(self.requireRef)].useCountEstimate - 1,
      0,
    );
  }
}

export function valueForRequire<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, loc: Loc): Expr {
  return new Expr(loc, { kind: AstExprDataKind.ERequireCallTarget });
}

export function valueForImportMetaMain<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, inverted: boolean, loc: Loc): Expr {
  const known = self.options.importMetaMainValue;
  if (known !== null) return new Expr(loc, { kind: AstExprDataKind.EBoolean, value: inverted ? !known : known });
  // Node.js does not have import.meta.main, so we end up lowering
  // this to `require.main === module`, but with the ESM format,
  // both `require` and `module` are not present, so the code
  // generation we need is:
  //
  //     import { createRequire } from "node:module";
  //     var __require = createRequire(import.meta.url);
  //     var import_meta_main = __require.main === __require.module;
  //
  // The printer can handle this for us, but we need to reference
  // a handle to the `__require` function.
  if (self.options.lowerImportMetaMainForNodeJs) recordUsageOfRuntimeRequire(self);
  return new Expr(loc, { kind: AstExprDataKind.EImportMetaMain, value: inverted });
}

export function keepExprSymbolName<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, value: Expr, name: Bytes): Expr {
  return value;
}

export function isSimpleParameterList(args: Lasting<Pinned<Arg>[]>, hasRestArg: boolean): boolean {
  "use inline";
  if (hasRestArg) return false;
  for (const arg of args) if (arg.binding.data.kind !== BKind.BIdentifier || arg.default_ !== null) return false;
  return true;
}

function classCanBeRemovedIfUnused<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, class_: Pinned<AstGClass>): boolean {
  const extends_ = class_.extends_;
  if (extends_ !== null) {
    if (!exprCanBeRemovedIfUnusedWithoutDceCheck(self, extends_)) return false;
  }
  // arena-owned `StoreSlice<Property>` valid for parser 'a; no aliasing &mut outstanding
  for (const property of class_.properties) {
    if (property.kind === PropertyKind.ClassStaticBlock) {
      const csb = property.classStaticBlockRef()!;
      if (!stmtsCanBeRemovedIfUnusedWithoutDceCheck(self, vecSlice<Vec<Stmt>, Stmt>(csb.stmts))) return false;
      continue;
    }
    // ToPropertyKey on a computed key can run user code (a custom
    // "toString"), so a non-primitive literal key keeps the class.
    // A side-effect-free reference (`[TypeId]`, `[Ns.TypeId]`) is
    // accepted anyway: such keys are almost always string or symbol
    // constants, and rejecting them blocks tree-shaking of entire
    // libraries that brand classes with type-id fields (#40114).
    if ((property.flags & (1 << AstProperty.IsComputed)) !== 0) {
      const key = property.key;
      if (key === null) return false;
      const key2 = key.unwrapInlined();
      const data = key2.data;
      const isReference =
        data.kind === AstExprDataKind.EIdentifier ||
        data.kind === AstExprDataKind.EImportIdentifier ||
        data.kind === AstExprDataKind.ECommonjsExportIdentifier ||
        data.kind === AstExprDataKind.EDot;
      if (!key2.isPrimitiveLiteral() && !(isReference && exprCanBeRemovedIfUnusedWithoutDceCheck(self, key2))) return false;
    }
    // Non-static values/initializers only run on construction or access, never for an unused class.
    if ((property.flags & (1 << AstProperty.IsStatic)) !== 0) {
      const val = property.value;
      if (val !== null) {
        if (!exprCanBeRemovedIfUnusedWithoutDceCheck(self, val)) return false;
      }
      const propertyVal = property.initializer;
      if (propertyVal !== null) {
        if (!exprCanBeRemovedIfUnusedWithoutDceCheck(self, propertyVal)) return false;
      }
    }
  }
  return true;
}

export function exprCanBeRemovedIfUnused<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, expr: Expr): boolean {
  "use inline";
  if (!self.options.features.deadCodeElimination) return false;
  return exprCanBeRemovedIfUnusedWithoutDceCheck(self, expr);
}

function exprCanBeRemovedIfUnusedWithoutDceCheck<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, expr: Expr): boolean {
  if (!isSafeToRecurse(self.stackCheck) || self.reportedStackOverflow) {
    reportStackOverflow(self, expr.loc);
    return false;
  }
  const data = expr.data;
  switch (data.kind) {
    case AstExprDataKind.ENull:
    case AstExprDataKind.EUndefined:
    case AstExprDataKind.EMissing:
    case AstExprDataKind.EBoolean:
    case AstExprDataKind.EBranchBoolean:
    case AstExprDataKind.ENumber:
    case AstExprDataKind.EBigInt:
    case AstExprDataKind.EString:
    case AstExprDataKind.EThis:
    case AstExprDataKind.ERegExp:
    case AstExprDataKind.EFunction:
    case AstExprDataKind.EArrow:
    case AstExprDataKind.EImportMeta:
      return true;
    case AstExprDataKind.EInlinedEnum:
      return exprCanBeRemovedIfUnusedWithoutDceCheck(self, storeRefAsPtr<Pinned<InlinedEnum>>(data.value)!.value);
    case AstExprDataKind.EDot:
      return storeRefAsPtr<Pinned<Dot>>(data.value)!.canBeRemovedIfUnused;
    case AstExprDataKind.EClass:
      return classCanBeRemovedIfUnused(self, storeRefAsPtr<Pinned<AstGClass>>(data.value)!);
    case AstExprDataKind.EIdentifier: {
      const ex = data.value;
      // was not visited
      if (identifierMustKeepDueToWithStmt(ex)) return false;
      // Unbound identifiers cannot be removed because they can have side effects.
      // One possible side effect is throwing a ReferenceError if they don't exist.
      // Another one is a getter with side effects on the global object:
      //
      //   Object.defineProperty(globalThis, 'x', {
      //     get() {
      //       sideEffect();
      //     },
      //   });
      //
      // Be very careful about this possibility. It's tempting to treat all
      // identifier expressions as not having side effects but that's wrong. We
      // must make sure they have been declared by the code we are currently
      // compiling before we can tell that they have no side effects.
      //
      // Note that we currently ignore ReferenceErrors due to TDZ access. This is
      // incorrect but proper TDZ analysis is very complicated and would have to
      // be very conservative, which would inhibit a lot of optimizations of code
      // inside closures. This may need to be revisited if it proves problematic.
      if (identifierCanBeRemovedIfUnused(ex) || self.symbols.room[refInnerIndex(ex)].kind !== AstSymbolKind.Unbound) return true;
      break;
    }
    case AstExprDataKind.ECommonjsExportIdentifier:
    case AstExprDataKind.EImportIdentifier:
      // References to an ES6 import item are always side-effect free in an
      // ECMAScript environment.
      //
      // They could technically have side effects if the imported module is a
      // CommonJS module and the import item was translated to a property access
      // (which esbuild's bundler does) and the property has a getter with side
      // effects.
      //
      // But this is very unlikely and respecting this edge case would mean
      // disabling tree shaking of all code that references an export from a
      // CommonJS module. It would also likely violate the expectations of some
      // developers because the code *looks* like it should be able to be tree
      // shaken.
      //
      // So we deliberately ignore this edge case and always treat import item
      // references as being side-effect free.
      return true;
    case AstExprDataKind.EIf: {
      const ex = data.value;
      return (
        exprCanBeRemovedIfUnusedWithoutDceCheck(self, storeRefAsPtr<Pinned<AstEIf>>(ex)!.test) &&
        (isSideEffectFreeUnboundIdentifierRef(
          self,
          storeRefAsPtr<Pinned<AstEIf>>(ex)!.yes,
          storeRefAsPtr<Pinned<AstEIf>>(ex)!.test,
          true,
        ) ||
          exprCanBeRemovedIfUnusedWithoutDceCheck(self, storeRefAsPtr<Pinned<AstEIf>>(ex)!.yes)) &&
        (isSideEffectFreeUnboundIdentifierRef(
          self,
          storeRefAsPtr<Pinned<AstEIf>>(ex)!.no,
          storeRefAsPtr<Pinned<AstEIf>>(ex)!.test,
          false,
        ) ||
          exprCanBeRemovedIfUnusedWithoutDceCheck(self, storeRefAsPtr<Pinned<AstEIf>>(ex)!.no))
      );
    }
    case AstExprDataKind.EArray:
      for (const item of vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<EArray>(data.value)!.items)) {
        if (!exprCanBeRemovedIfUnusedWithoutDceCheck(self, item)) return false;
      }
      return true;
    case AstExprDataKind.EObject:
      for (const property of vecSlice<Vec<Pinned<AstGProperty>>, Pinned<AstGProperty>>(storeRefAsPtr<EObject>(data.value)!.properties)) {
        // The key must still be evaluated if it's computed or a spread.
        // A computed key is side-effect free only if it's a primitive
        // literal; unwrap inlined enum members (e.g. `[A.FOO]`) first so
        // they're treated like the literal they inline to.
        let holds = property.kind === PropertyKind.Spread;
        if (!holds) {
          holds = (property.flags & (1 << AstProperty.IsComputed)) !== 0;
          if (holds) {
            const key = property.key;
            const x = key !== null ? key.unwrapInlined().isPrimitiveLiteral() : null;
            holds = !(x ?? false);
          }
        }
        if (holds || (property.flags & (1 << AstProperty.IsSpread)) !== 0) return false;
        const val = property.value;
        if (val !== null) {
          if (!exprCanBeRemovedIfUnusedWithoutDceCheck(self, val)) return false;
        }
      }
      return true;
    case AstExprDataKind.ECall: {
      const ex = data.value;
      // A call that has been marked "__PURE__" can be removed if all arguments
      // can be removed. The annotation causes us to ignore the target.
      if (storeRefAsPtr<Pinned<Call>>(ex)!.canBeUnwrappedIfUnused !== CallUnwrap.Never) {
        for (const arg of vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<Pinned<Call>>(ex)!.args)) {
          if (!(
            exprCanBeRemovedIfUnusedWithoutDceCheck(self, arg) ||
            (storeRefAsPtr<Pinned<Call>>(ex)!.canBeUnwrappedIfUnused === CallUnwrap.IfUnusedAndToStringSafe && dataIsSafeToString(arg.data))
          ))
            return false;
        }
        return true;
      }
      break;
    }
    case AstExprDataKind.ENew: {
      const ex = data.value;
      // A call that has been marked "__PURE__" can be removed if all arguments
      // can be removed. The annotation causes us to ignore the target.
      if (storeRefAsPtr<Pinned<New>>(ex)!.canBeUnwrappedIfUnused !== CallUnwrap.Never) {
        for (const arg of vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<Pinned<New>>(ex)!.args)) {
          if (!(
            exprCanBeRemovedIfUnusedWithoutDceCheck(self, arg) ||
            (storeRefAsPtr<Pinned<New>>(ex)!.canBeUnwrappedIfUnused === CallUnwrap.IfUnusedAndToStringSafe && dataIsSafeToString(arg.data))
          ))
            return false;
        }
        return true;
      }
      break;
    }
    case AstExprDataKind.EUnary: {
      const ex = data.value;
      const op = storeRefAsPtr<Pinned<Unary>>(ex)!.op;
      if (op === Code.UnVoid || op === Code.UnNot)
        return exprCanBeRemovedIfUnusedWithoutDceCheck(self, storeRefAsPtr<Pinned<Unary>>(ex)!.value);
      if (op === Code.UnTypeof) {
        // The "typeof" operator doesn't do any type conversions so it can be removed
        // if the result is unused and the operand has no side effects. However, it
        // has a special case where if the operand is an identifier expression such
        // as "typeof x" and "x" doesn't exist, no reference error is thrown so the
        // operation has no side effects.
        //
        // Note that there *is* actually a case where "typeof x" can throw an error:
        // when "x" is being referenced inside of its TDZ (temporal dead zone). TDZ
        // checks are not yet handled correctly by bun or esbuild, so this possibility is
        // currently ignored.
        const data = storeRefAsPtr<Pinned<Unary>>(ex)!.value.data;
        if (
          data.kind === AstExprDataKind.EIdentifier &&
          (storeRefAsPtr<Pinned<Unary>>(ex)!.flags & UNARY_FLAGS_WAS_ORIGINALLY_TYPEOF_IDENTIFIER) !== 0
        )
          return true;
        // These operators must not have any type conversions that can execute code
        // such as "toString" or "valueOf". They must also never throw any exceptions.
        return exprCanBeRemovedIfUnusedWithoutDceCheck(self, storeRefAsPtr<Pinned<Unary>>(ex)!.value);
      }
      break;
    }
    case AstExprDataKind.EBinary: {
      const ex = data.value;
      switch (storeRefAsPtr<Pinned<Binary>>(ex)!.op) {
        case Code.BinStrictEq:
        case Code.BinStrictNe:
        case Code.BinComma:
        case Code.BinNullishCoalescing:
          // These operators must not have any type conversions that can execute code
          // such as "toString" or "valueOf". They must also never throw any exceptions.
          // Special-case "||" to make sure "typeof x === 'undefined' || x" can be removed
          // Special-case "&&" to make sure "typeof x !== 'undefined' && x" can be removed
          return (
            exprCanBeRemovedIfUnusedWithoutDceCheck(self, storeRefAsPtr<Pinned<Binary>>(ex)!.left) &&
            exprCanBeRemovedIfUnusedWithoutDceCheck(self, storeRefAsPtr<Pinned<Binary>>(ex)!.right)
          );
        case Code.BinLogicalOr:
          return (
            exprCanBeRemovedIfUnusedWithoutDceCheck(self, storeRefAsPtr<Pinned<Binary>>(ex)!.left) &&
            (isSideEffectFreeUnboundIdentifierRef(
              self,
              storeRefAsPtr<Pinned<Binary>>(ex)!.right,
              storeRefAsPtr<Pinned<Binary>>(ex)!.left,
              false,
            ) ||
              exprCanBeRemovedIfUnusedWithoutDceCheck(self, storeRefAsPtr<Pinned<Binary>>(ex)!.right))
          );
        case Code.BinLogicalAnd:
          return (
            exprCanBeRemovedIfUnusedWithoutDceCheck(self, storeRefAsPtr<Pinned<Binary>>(ex)!.left) &&
            (isSideEffectFreeUnboundIdentifierRef(
              self,
              storeRefAsPtr<Pinned<Binary>>(ex)!.right,
              storeRefAsPtr<Pinned<Binary>>(ex)!.left,
              true,
            ) ||
              exprCanBeRemovedIfUnusedWithoutDceCheck(self, storeRefAsPtr<Pinned<Binary>>(ex)!.right))
          );
        case Code.BinLooseEq:
        case Code.BinLooseNe:
          // For "==" and "!=", pretend the operator was actually "===" or "!==". If
          // we know that we can convert it to "==" or "!=", then we can consider the
          // operator itself to have no side effects. This matters because our mangle
          // logic will convert "typeof x === 'object'" into "typeof x == 'object'"
          // and since "typeof x === 'object'" is considered to be side-effect free,
          // we must also consider "typeof x == 'object'" to be side-effect free.
          return (
            sideEffectsCanChangeStrictToLoose(
              storeRefAsPtr<Pinned<Binary>>(ex)!.left.data,
              storeRefAsPtr<Pinned<Binary>>(ex)!.right.data,
            ) &&
            exprCanBeRemovedIfUnusedWithoutDceCheck(self, storeRefAsPtr<Pinned<Binary>>(ex)!.left) &&
            exprCanBeRemovedIfUnusedWithoutDceCheck(self, storeRefAsPtr<Pinned<Binary>>(ex)!.right)
          );
        case Code.BinLt:
        case Code.BinGt:
        case Code.BinLe:
        case Code.BinGe: {
          // Special-case "<" and ">" with string, number, or bigint arguments
          const left = dataKnownPrimitive(storeRefAsPtr<Pinned<Binary>>(ex)!.left.data);
          const right = dataKnownPrimitive(storeRefAsPtr<Pinned<Binary>>(ex)!.right.data);
          if (left === PrimitiveType.String || left === PrimitiveType.Number || left === PrimitiveType.Bigint)
            return (
              right === left &&
              exprCanBeRemovedIfUnusedWithoutDceCheck(self, storeRefAsPtr<Pinned<Binary>>(ex)!.left) &&
              exprCanBeRemovedIfUnusedWithoutDceCheck(self, storeRefAsPtr<Pinned<Binary>>(ex)!.right)
            );
          break;
        }
      }
      break;
    }
    case AstExprDataKind.ETemplate: {
      const templ = data.value;
      if (storeRefAsPtr<Pinned<Template>>(templ)!.tag === null) {
        for (const part of storeRefAsPtr<Pinned<Template>>(templ)!.getParts()) {
          if (!exprCanBeRemovedIfUnusedWithoutDceCheck(self, part.value) || dataKnownPrimitive(part.value.data) === PrimitiveType.Unknown)
            return false;
        }
        return true;
      }
      break;
    }
  }
  return false;
}

function isSideEffectFreeUnboundIdentifierRef<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  value: Expr,
  guardCondition: Expr,
  isYesBranch_: boolean,
): boolean {
  const data = value.data;
  if (data.kind !== AstExprDataKind.EIdentifier) return false;
  const id = data.value;
  if (self.symbols.room[refInnerIndex(id)].kind !== AstSymbolKind.Unbound) return false;
  const guardConditionData = guardCondition.data;
  if (guardConditionData.kind !== AstExprDataKind.EBinary) return false;
  const binary = guardConditionData.value;
  let isYesBranch = isYesBranch_;
  switch (storeRefAsPtr<Pinned<Binary>>(binary)!.op) {
    case Code.BinStrictEq:
    case Code.BinStrictNe:
    case Code.BinLooseEq:
    case Code.BinLooseNe: {
      // typeof x !== 'undefined'
      let typeof_ = storeRefAsPtr<Pinned<Binary>>(binary)!.left.data;
      let compare = storeRefAsPtr<Pinned<Binary>>(binary)!.right.data;
      // typeof 'undefined' !== x
      if (typeof_.kind === AstExprDataKind.EString) {
        typeof_ = storeRefAsPtr<Pinned<Binary>>(binary)!.right.data;
        compare = storeRefAsPtr<Pinned<Binary>>(binary)!.left.data;
      }
      // this order because Expr.Data Tag is not a pointer
      // so it should be slightly faster to compare
      if (compare.kind !== AstExprDataKind.EString) return false;
      const compareStr = compare.value;
      if (typeof_.kind !== AstExprDataKind.EUnary) return false;
      const unary = typeof_.value;
      if (storeRefAsPtr<Pinned<Unary>>(unary)!.op !== Code.UnTypeof) return false;
      const data3 = storeRefAsPtr<Pinned<Unary>>(unary)!.value.data;
      if (data3.kind !== AstExprDataKind.EIdentifier) return false;
      const id2 = data3.value;
      return (
        (storeRefAsPtr<Pinned<EString>>(compareStr)!.eqlComptime(letters("undefined")) === isYesBranch) ===
          (storeRefAsPtr<Pinned<Binary>>(binary)!.op === Code.BinStrictNe ||
            storeRefAsPtr<Pinned<Binary>>(binary)!.op === Code.BinLooseNe) && refEql(id, id2)
      );
    }
    case Code.BinLt:
    case Code.BinGt:
    case Code.BinLe:
    case Code.BinGe: {
      // Pattern match for "typeof x < <string>"
      let typeof_ = storeRefAsPtr<Pinned<Binary>>(binary)!.left.data;
      let str_ = storeRefAsPtr<Pinned<Binary>>(binary)!.right.data;
      // Check if order is flipped: 'u' >= typeof x
      if (typeof_.kind === AstExprDataKind.EString) {
        typeof_ = storeRefAsPtr<Pinned<Binary>>(binary)!.right.data;
        str_ = storeRefAsPtr<Pinned<Binary>>(binary)!.left.data;
        isYesBranch = !isYesBranch;
      }
      const data = typeof_;
      if (data.kind === AstExprDataKind.EUnary && str_.kind === AstExprDataKind.EString) {
        const unary = data.value;
        const s = str_.value;
        if (
          storeRefAsPtr<Pinned<Unary>>(unary)!.op === Code.UnTypeof &&
          (storeRefAsPtr<Pinned<Unary>>(unary)!.flags & UNARY_FLAGS_WAS_ORIGINALLY_TYPEOF_IDENTIFIER) !== 0 &&
          storeRefAsPtr<Pinned<EString>>(s)!.eqlComptime(letters("u"))
        ) {
          const data = storeRefAsPtr<Pinned<Unary>>(unary)!.value.data;
          if (data.kind === AstExprDataKind.EIdentifier) {
            const id2 = data.value;
            // In "typeof x < 'u' ? x : null", the reference to "x" is side-effect free
            // In "typeof x > 'u' ? x : null", the reference to "x" is side-effect free
            if (
              isYesBranch ===
                (storeRefAsPtr<Pinned<Binary>>(binary)!.op === Code.BinLt || storeRefAsPtr<Pinned<Binary>>(binary)!.op === Code.BinLe) &&
              refEql(id, id2)
            )
              return true;
          }
        }
      }
      return false;
    }
    default:
      return false;
  }
}

export function jsxImportAutomatic<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, loc: Loc, isStatic: boolean): Expr {
  "use inline";
  return jsxImport(
    self,
    isStatic && !self.options.jsx.development && SUPPORT_JSXS_IN_JSX_TRANSFORM
      ? JSXImport.Jsxs
      : self.options.jsx.development
        ? JSXImport.JsxDEV
        : JSXImport.Jsx,
    loc,
  );
}

export function jsxImport<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, kind: JSXImport, loc: Loc): Expr {
  const existing = self.jsxImports.getWithTag(kind);
  let ref_: AstRef;
  if (existing !== null) {
    ref_ = existing;
  } else {
    const symbolName = jsxImportTagName(kind);
    const newRef = declareGeneratedSymbol(self, AstSymbolKind.Other, symbolName);
    const locRef = new LocRef(loc, newRef);
    self.isImportItem.insertTrue(newRef, true, autoHashContextCtxEql_AstRef);
    self.jsxImports.set(kind, locRef);
    ref_ = newRef;
  }
  recordUsage(self, ref_);
  return handleIdentifier(
    self,
    loc,
    identifierWithCallCanBeUnwrappedIfUnused(identifierWithCanBeRemovedIfUnused(identifierInit(ref_), true), true),
    null,
    UsedAs.Value,
    true,
  );
}

export function shouldRemoveDeadStatements<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>): boolean {
  "use inline";
  const features = self.options.features;
  return features.minifySyntax || (features.isLibrary && features.deadCodeElimination);
}

export function selectLocalKind<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, kind: AstSKind): AstSKind {
  // Use "var" instead of "let" and "const" if the variable declaration may
  // need to be separated from the initializer. This allows us to safely move
  // this declaration into a nested scope.
  if (
    (self.options.bundle || self.willWrapModuleInTryCatchForUsing) &&
    currentScope(self).parent === null &&
    !kindIsUsing(kind) &&
    !(kind === AstSKind.KConst && self.options.features.isLibrary && !self.willWrapModuleInTryCatchForUsing)
  )
    return AstSKind.KVar;
  // Optimization: use "let" instead of "const" because it's shorter. This is
  // only done when bundling because assigning to "const" is only an error when bundling.
  if (
    (self.options.bundle as boolean) &&
    (kind as AstSKind) === AstSKind.KConst &&
    self.options.features.minifySyntax &&
    !self.options.features.isLibrary
  )
    return AstSKind.KLet;
  return kind;
}

/**
 * `X.name` / `X["name"]` on an import: count it as a use of the property
 * rather than of `X` itself, so that cross-file enum inlining and
 * namespace-member binding in the linker can drop `X` when every use was
 * resolved that way. Returns whether it was recorded; the caller marks the
 * node (`E.Dot.isImportPropertyUse`) so the printer knows the two agree.
 */
export function recordImportPropertyUse<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  target: Expr,
  name: Bytes,
  usedAs: UsedAs,
): boolean {
  const data = target.data;
  let base: AstRef;
  if (data.kind === AstExprDataKind.EImportIdentifier) {
    // Not an import item until `parseEntry` decides it is one, but
    // its reads are recorded the same way so that it can be.
    // Every `x.y` reaches this: skip the lookup call in a file with none.
    base = data.value;
  } else {
    if (
      data.kind === AstExprDataKind.EIdentifier &&
      !self.dynamicImportDestructuredLocals.isEmpty() &&
      self.dynamicImportDestructuredLocals.containsKey(data.value, autoHashContextCtxHash_AstRef)
    ) {
      base = data.value;
    } else {
      return false;
    }
  }
  if (!self.options.bundle || self.isControlFlowDead || usedAsIsAssignedOrDeleted(usedAs)) return false;
  // Same node visited again (const inlining); already counted.
  if (self.isRevisitForSubstitution) return true;
  const use_ = existingPartUse(self, base);
  if (use_ === null) return false;
  const ref = new Ref<u32>(aimed(use_));
  useSubtract(ref, 1);
  aim<u32>(use_, ref.value);
  // note: this use is not removed as we assume it exists later
  const gop = pinned(
    self.importSymbolPropertyUses.getOrPutValue(
      base,
      pinned(StringHashMap.default2<PropertyUse, typeof OfBytes3>(OfBytes3)),
      stringHashMapPropertyUseAstAllocDefault_Default,
    ),
  );
  const value = PropertyUse.default();
  const hash = gop.valuePtr.hashKey(name);
  const fromKeyHashedNocheck = gop.valuePtr.inner.rawEntryMut().fromKeyHashedNocheck(hash, name);
  let propertyUse: Aim<PropertyUse>;
  if (fromKeyHashedNocheck.kind === RawEntryMutKind.Occupied) {
    const e = fromKeyHashedNocheck.value;
    const at = e.at;
    propertyUse = new ToItem<PropertyUse>(e.map.values, at);
  } else {
    const e = fromKeyHashedNocheck.value;
    const at = e.map.add(hash, ownedKey(name), value);
    propertyUse = new ToItem<PropertyUse>(e.map.values, at);
  }
  aim<PropertyUse>(
    propertyUse,
    aimed<PropertyUse>(propertyUse).withCountEstimate((aimed<PropertyUse>(propertyUse).countEstimate + 1) >>> 0),
  );
  aim<PropertyUse>(
    propertyUse,
    aimed<PropertyUse>(propertyUse).withIsCallTarget(either(aimed<PropertyUse>(propertyUse).isCallTarget, usedAsIsCallee(usedAs))),
  );
  return true;
}

export function ignoreUsage<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, ref: AstRef): void {
  if (!self.isControlFlowDead && !self.isRevisitForSubstitution) {
    self.symbols.room[refInnerIndex(ref)].useCountEstimate = Math.max(self.symbols.room[refInnerIndex(ref)].useCountEstimate - 1, 0);
    const use_ = existingPartUse(self, ref);
    if (use_ !== null) {
      const ref2 = new Ref<u32>(aimed(use_));
      useSubtract(ref2, 1);
      aim<u32>(use_, ref2.value);
      if (useCountEstimate(aimed(use_)) === 0) {
        // Don't roll back the "tsUseCounts" increment. This must be counted even if
        // the value is ignored because that's what the TypeScript compiler does.
        forgetPartUse(self, ref);
      }
    }
  }
}

export function ignoreUsageOfIdentifierInDotChain<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, expr: Expr): void {
  let current = expr;
  for (;;) {
    const data = current.data;
    switch (data.kind) {
      case AstExprDataKind.EIdentifier:
        ignoreUsage(self, data.value);
        break;
      case AstExprDataKind.EDot: {
        const dot = data.value;
        current = storeRefAsPtr<Pinned<Dot>>(dot)!.target;
        continue;
      }
      case AstExprDataKind.EIndex: {
        const index = data.value;
        if (storeRefAsPtr<Pinned<Index>>(index)!.index.isString()) {
          current = storeRefAsPtr<Pinned<Index>>(index)!.target;
          continue;
        }
        break;
      }
      default:
        return;
    }
    return;
  }
}

export function isExportToEliminate<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, ref: AstRef): boolean {
  const symbolName = loadNameFromRef(self, ref);
  return self.options.features.replaceExports.contains(symbolName);
}

export function injectReplacementExport<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  stmts: Pinned<Vec<Stmt>>,
  nameRef: AstRef,
  loc: Loc,
  replacement: ReplaceableExport,
): boolean {
  switch (replacement.kind) {
    case ReplaceableExportKind.Delete:
      return false;
    case ReplaceableExportKind.Replace: {
      const value = replacement.value;
      const count = stmts.length;
      const decls = pinned(vecFromSlice_Decl([new Decl(b(self, pinned(new AstBIdentifier(nameRef)), loc), value)]));
      let local = pS(self, pinned(new Local(AstSKind.KVar, decls.moved(), /* isExport */ true, LocalOrigin.Normal)), loc);
      try {
        const ref = new Ref<Stmt>(local);
        try {
          visitAndAppendStmt(self, stmts, ref);
        } finally {
          local = ref.value;
        }
      } catch (e) {
        if (!(e instanceof ThrownJsParserErrorError)) throw e;
        unreachable();
      }
      return count !== stmts.length;
    }
    case ReplaceableExportKind.Inject: {
      const value = replacement.value;
      if (replaceableExportInjectsDefault(replacement)) return injectDefaultExport(self, stmts, value, loc);
      const { name, value: value2 } = replacement;
      const count = stmts.length;
      // `ReplaceableExport.Inject` boxes the name, so copy into the bump
      // arena to satisfy `declareSymbol`'s `&'a [u8]`.
      const name2 = allocSliceCopy2(name);
      const injectRef = unfailing(() => declareSymbol(self, AstSymbolKind.Other, loc, name2), ThrownJsParserErrorError);
      const decls = pinned(vecFromSlice_Decl([new Decl(b(self, pinned(new AstBIdentifier(injectRef)), loc), value2)]));
      let local = pS(self, pinned(new Local(AstSKind.KVar, decls.moved(), /* isExport */ true, LocalOrigin.Normal)), loc);
      try {
        const ref = new Ref<Stmt>(local);
        try {
          visitAndAppendStmt(self, stmts, ref);
        } finally {
          local = ref.value;
        }
      } catch (e) {
        if (!(e instanceof ThrownJsParserErrorError)) throw e;
        unreachable();
      }
      return count !== stmts.length;
    }
  }
}

export function injectDefaultExport<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  stmts: Pinned<Vec<Stmt>>,
  value: Expr,
  loc: Loc,
): boolean {
  const count = stmts.length;
  let exportDefault = pS(self, pinned(new ExportDefault(LocRef.default(), { kind: StmtOrExprKind.Expr, value })), loc);
  // Hide `replaceExports` from the visitor so it doesn't replace the export generated here.
  const replaceExports = pinned(self.options.features.replaceExports.moved());
  self.options.features.replaceExports.become(ReplaceableExportMap.default());
  // The export that this one replaces is visited as dead code.
  const wasDead = self.isControlFlowDead;
  self.isControlFlowDead = false;
  try {
    const ref = new Ref<Stmt>(exportDefault);
    try {
      visitAndAppendStmt(self, stmts, ref);
    } finally {
      exportDefault = ref.value;
    }
  } catch (e) {
    if (!(e instanceof ThrownJsParserErrorError)) throw e;
    unreachable();
  }
  self.isControlFlowDead = wasDead;
  self.options.features.replaceExports.become(replaceExports);
  return count !== stmts.length;
}

export function replaceDeclAndPossiblyRemove<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  decl: Pinned<Decl>,
  replacement: ReplaceableExport,
): boolean {
  switch (replacement.kind) {
    case ReplaceableExportKind.Delete:
      // `sLocal` injects `export default` because `default` can't be a binding name.
      return false;
    case ReplaceableExportKind.Inject: {
      if (replaceableExportInjectsDefault(replacement)) return false;
      const { name, value } = replacement;
      const bindLoc = decl.binding.loc;
      const expr = decl.value;
      const valLoc = expr !== null ? expr.loc : bindLoc;
      // declare_symbol stores the name in the symbol table for the parser lifetime;
      // arena-copy the boxed `name` so it lives for `'a`.
      const name2 = allocSliceCopy2(name);
      const ref = unfailing(() => declareSymbol(self, AstSymbolKind.Other, bindLoc, name2), ThrownJsParserErrorError);
      // Preserve pre-refactor evaluation order: original by-value form built the
      // G::Decl struct literal field-order (binding via self.b() first, then
      // visit_expr for value). P::b is a pure arena alloc so the order is not
      // observable today, but keep it mechanical so the &mut refactor stays a
      // semantics-neutral rewrite.
      const binding = b(self, pinned(new AstBIdentifier(ref)), bindLoc);
      let v: Expr = new Expr(valLoc, value.data);
      const ref2 = new Ref<Expr>(v);
      visitExpr(self, ref2);
      v = ref2.value;
      decl.become(new Decl(binding, v));
      return true;
    }
    case ReplaceableExportKind.Replace: {
      let v = replacement.value;
      const ref = new Ref<Expr>(v);
      visitExpr(self, ref);
      v = ref.value;
      decl.value = v;
      return true;
    }
  }
}

export function markExportedDeclsInsideNamespace<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  nsRef: AstRef,
  decls: Lasting<Pinned<Decl>[]>,
): void {
  "use cold";
  for (const decl of decls) markExportedBindingInsideNamespace(self, nsRef, decl.binding);
}

export function appendIfBodyPreservingScope<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  stmts: Pinned<Vec<Stmt>>,
  body: Stmt,
): void {
  const data = body.data;
  if (data.kind === AstStmtDataKind.SBlock) {
    const block = data.value;
    // `S.Block.stmts` is `StoreSlice<Stmt>` arena-owned for parser 'a; no aliasing &mut.
    const blockStmts = storeRefAsPtr<Pinned<Block>>(block)!.stmts;
    let keepBlock: boolean = false;
    for (const stmt of blockStmts) {
      if (statementCaresAboutScope(stmt)) {
        keepBlock = true;
        break;
      }
    }
    if (!keepBlock && blockStmts.length !== 0) {
      stmts.add(blockStmts);
      return;
    }
  }
  if (statementCaresAboutScope(body)) {
    const blockStmts = allocSliceCopy([body]);
    stmts.push(pS(self, pinned(new Block(storeSliceFromPinned(blockStmts), LOC_EMPTY)), body.loc));
    return;
  }
  stmts.push(body);
}

function markExportedBindingInsideNamespace<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, ref: AstRef, binding: Binding): void {
  "use cold";
  const data = binding.data;
  switch (data.kind) {
    case BKind.BMissing:
      return;
    case BKind.BIdentifier: {
      const ident = data.value;
      self.isExportedInsideNamespace.insert(storeRefAsPtr<Pinned<AstBIdentifier>>(ident)!.ref, ref);
      return;
    }
    case BKind.BArray: {
      const array = data.value;
      for (const item of storeRefAsPtr<Pinned<BArray>>(array)!.items) markExportedBindingInsideNamespace(self, ref, item.binding);
      return;
    }
    case BKind.BObject: {
      const obj = data.value;
      for (const property of storeRefAsPtr<Pinned<BObject>>(obj)!.properties) markExportedBindingInsideNamespace(self, ref, property.value);
      return;
    }
  }
}

export function generateClosureForTypeScriptNamespaceOrEnum<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  stmts: Pinned<Vec<Stmt>>,
  stmtLoc: Loc,
  isExport: boolean,
  nameLoc: Loc,
  originalNameRef: AstRef,
  argRef: AstRef,
  stmtsInsideClosure: Lasting<Stmt[]>,
  allValuesArePure: boolean,
): void {
  "use cold";
  // Follow the link chain in case symbols were merged
  const nameRef = followSymbols(self.symbols.all(), originalNameRef);
  const symbolKind = self.symbols.room[refInnerIndex(nameRef)].kind;
  // Make sure to only emit a variable once for a given namespace, since there
  // can be multiple namespace blocks for the same namespace
  if (
    (symbolKind === AstSymbolKind.TsNamespace || (symbolKind as AstSymbolKind) === AstSymbolKind.TsEnum) &&
    !self.emittedNamespaceVars.containsKey(nameRef, autoHashContextCtxHash_AstRef)
  ) {
    self.emittedNamespaceVars.putNoClobber(nameRef, true);
    const decls = pinned(vecFromSlice_Decl([new Decl(b(self, pinned(new AstBIdentifier(nameRef)), nameLoc), null)]));
    if (storeRefEq(self.currentScope, self.moduleScope)) {
      // Top-level namespace: "var"
      // Nested namespace: "let"
      stmts.push(pS(self, pinned(new Local(AstSKind.KVar, decls.moved(), isExport, LocalOrigin.Normal)), stmtLoc));
    } else {
      stmts.push(pS(self, pinned(new Local(AstSKind.KLet, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), stmtLoc));
    }
  }
  let argExpr: Expr;
  // TODO: unsupportedJSFeatures.has(.logical_assignment)
  // If the "||=" operator is supported, our minified output can be slightly smaller
  if (isExport && self.enclosingNamespaceArgRef !== null) {
    const namespace = self.enclosingNamespaceArgRef;
    const name = self.symbols.room[refInnerIndex(nameRef)].originalName;
    // "name = (enclosing.name ||= {})"
    recordUsage(self, namespace);
    recordUsage(self, nameRef);
    // `Symbol.originalName` is already `StoreStr` (= `E.Str`); plain copy.
    const left = newExpr(
      self,
      pinned(
        new Dot(
          /* target */ Expr.initIdentifier(namespace, nameLoc),
          name,
          nameLoc,
          /* optionalChain */ null,
          /* canBeRemovedIfUnused */ false,
          /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
          /* isImportPropertyUse */ false,
        ),
      ),
      nameLoc,
      ownIntoDataStore,
    );
    const right = newExpr(self, EObject.default2(), nameLoc, ownIntoDataStore);
    argExpr = Expr.assign(
      Expr.initIdentifier(nameRef, nameLoc),
      newExpr(self, pinned(new Binary(left, right, Code.BinLogicalOrAssign)), nameLoc, ownIntoDataStore),
    );
  } else {
    // "name ||= {}"
    recordUsage(self, nameRef);
    const right = newExpr(self, EObject.default2(), nameLoc, ownIntoDataStore);
    argExpr = newExpr(
      self,
      pinned(new Binary(Expr.initIdentifier(nameRef, nameLoc), right, Code.BinLogicalOrAssign)),
      nameLoc,
      ownIntoDataStore,
    );
  }
  const binding = b(self, pinned(new AstBIdentifier(argRef)), nameLoc);
  const funcArgs = allocSliceCopy_Arg([
    new Arg(/* tsDecorators */ [], binding, /* default_ */ null, /* isTypescriptCtorField */ false, { kind: MetadataKind.MNone }),
  ]);
  const argsList = pinned(vecInitOne2(argExpr));
  // "(() => { foo() })()" => "(() => foo())()"
  if (self.options.features.minifySyntax && stmtsInsideClosure.length === 1) {
    const data = stmtsInsideClosure[0].data;
    if (data.kind === AstStmtDataKind.SExpr) {
      const val = storeRefAsPtr<Pinned<SExpr>>(data.value)!.value;
      const l = stmtsInsideClosure[0].loc;
      const next = pS(self, pinned(new Return(val)), l);
      stmtsInsideClosure[0] = next;
    }
  }
  const body = new FnBody(stmtLoc, storeSliceFromPinned(allocSliceCopy(stmtsInsideClosure)));
  const target = newExpr(
    self,
    pinned(
      new Arrow(funcArgs, body, /* isAsync */ false, /* hasRestArg */ false, /* preferExpr */ true, /* hasReactHooksSuppression */ false),
    ),
    stmtLoc,
    ownIntoDataStore,
  );
  // Call the closure with the name object
  // TODO: make these fully tree-shakable. this annotation
  // as-is is incorrect.  This would be done by changing all
  // enum wrappers into `var Enum = ...` instead of two
  // separate statements. This way, the @__PURE__ annotation
  // is attached to the variable binding.
  //
  // can_be_unwrapped_if_unused: all_values_are_pure,
  const call = newExpr(
    self,
    pinned(
      new Call(
        target,
        argsList.moved(),
        /* optionalChain */ null,
        CallKind.AsPrinted,
        /* closeParenLoc */ LOC_EMPTY,
        /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
        /* wasJsxElement */ false,
      ),
    ),
    stmtLoc,
    ownIntoDataStore,
  );
  const closure = pS(self, pinned(new SExpr(call, allValuesArePure)), stmtLoc);
  stmts.push(closure);
}

export function wrapInlinedEnum<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, value: Expr, comment: Bytes): Expr {
  "use cold";
  // Don't wrap with a comment
  if (contains(comment, letters("*/"))) return value;
  // Wrap with a comment
  const loc = value.loc;
  return newExpr(self, pinned(new InlinedEnum(value, comment)), loc, ownIntoDataStore);
}

export function runtimeIdentifierRef<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, name: Bytes): AstRef {
  self.hasCalledRuntime = true;
  if (!self.runtimeImports.contains(name)) {
    const ref_ = declareGeneratedSymbol(self, AstSymbolKind.Other, name);
    self.runtimeImports.put(name, ref_);
    return ref_;
  }
  return self.runtimeImports.at(name)!;
}

function runtimeIdentifier<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, loc: Loc, name: Bytes): Expr {
  const ref_ = runtimeIdentifierRef(self, name);
  recordUsage(self, ref_);
  return newExpr<TYPESCRIPT, false, ImportIdentifier>(self, newImportIdentifier(ref_, false), loc, importIdentifierIntoDataStore);
}

export function callRuntime<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, loc: Loc, name: Bytes, args: Pinned<Vec<Expr>>): Expr {
  "use inline";
  const target = runtimeIdentifier(self, loc, name);
  return newExpr(
    self,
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
    loc,
    ownIntoDataStore,
  );
}

export function valueForDefine<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  loc: Loc,
  usedAs: UsedAs,
  defineData: Pinned<DefineData>,
): Expr {
  // Callers gate on `!valueless()` before reaching here, so `value` is a
  // real Expr.Data by contract.
  const data = defineData.value;
  switch (data.kind) {
    case AstExprDataKind.EIdentifier: {
      const id = data.value;
      // Identifier defines always carry a name. Match the
      // contract so `handleIdentifier`'s trailing `findSymbol`
      // rebind runs against the *resolved* scope ref, not the
      // define-time ref silently passed through with `null`.
      const originalName = defineData.getOriginalName()!;
      return handleIdentifier(self, loc, id, originalName, usedAs, true);
    }
    case AstExprDataKind.EString: {
      const str_ = data.value;
      return newExpr(self, storeRefAsPtr<Pinned<EString>>(str_)!, loc, intoDataStore);
    }
    case AstExprDataKind.EObject:
    case AstExprDataKind.EArray: {
      // The define table is shared by every parse and later passes mutate AST nodes in place,
      // so clone the value.
      const shared = new Expr(loc, data);
      const result = caught(() => shared.deepCloneNoDetach(self.stackCheck), ThrownAstErrorError);
      if (!(result instanceof ThrownAstErrorError)) {
        const copy_ = result as Expr;
        return copy_;
      }
      break;
    }
  }
  return new Expr(loc, data);
}

export function isDotDefineMatch<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, expr: Expr, parts: Lasting<Bytes[]>): boolean {
  while (parts.length > 1) {
    const last = parts.length - 1;
    // Intermediates must be dot expressions
    const data = expr.data;
    if (data.kind === AstExprDataKind.EDot) {
      const ex = data.value;
      if (storeRefAsPtr<Pinned<Dot>>(ex)!.optionalChain !== null || !isSame(parts[last], storeRefAsPtr<Pinned<Dot>>(ex)!.name))
        return false;
      expr = storeRefAsPtr<Pinned<Dot>>(ex)!.target;
      parts = subarray(parts, 0, last);
      continue;
    }
    // Note: this behavior differs from esbuild
    // esbuild does not try to match index accessors
    // we do, but only if it's a UTF8 string
    // the intent is to handle people using this form instead of E.Dot. So we really only want to do this if the accessor can also be an identifier
    const exprData = expr.data;
    if (exprData.kind === AstExprDataKind.EIndex) {
      const index = exprData.value;
      const data = storeRefAsPtr<Pinned<Index>>(index)!.index.data;
      if (data.kind === AstExprDataKind.EString) {
        const s = data.value;
        if (storeRefAsPtr<Pinned<EString>>(s)!.isUtf8()) {
          if (
            storeRefAsPtr<Pinned<Index>>(index)!.optionalChain !== null ||
            !isSame(parts[last], storeRefAsPtr<Pinned<EString>>(s)!.slice())
          )
            return false;
          expr = storeRefAsPtr<Pinned<Index>>(index)!.target;
          parts = subarray(parts, 0, last);
          continue;
        }
      }
    }
    break;
  }
  const data = expr.data;
  if (data.kind === AstExprDataKind.EImportMeta) return parts.length === 2 && isText(parts[0], "import") && isText(parts[1], "meta");
  if (data.kind === AstExprDataKind.EIdentifier) {
    const ex = data.value;
    // The last expression must be an identifier
    if (parts.length === 1) {
      const name = loadNameFromRef(self, ex);
      if (!isSame(name, parts[0])) return false;
      let findSymbolResult: FindSymbolResult | ThrownJsParserErrorError;
      try {
        findSymbolResult = findSymbolWithRecordUsage(self, expr.loc, name, false);
      } catch (e) {
        if (!(e instanceof ThrownJsParserErrorError)) throw e;
        findSymbolResult = e;
      }
      if (!!(findSymbolResult instanceof ThrownJsParserErrorError)) return false;
      // We must not be in a "with" statement scope
      if (findSymbolResult.isInsideWithScope) return false;
      // when there's actually no symbol by that name, we return Ref.None
      // If a symbol had already existed by that name, we return .unbound
      return refIsEmpty(findSymbolResult.ref) || self.symbols.room[refInnerIndex(findSymbolResult.ref)].kind === AstSymbolKind.Unbound;
    }
  }
  return false;
}

/** The unscoped npm package of a specifier (`react/x`) or path (`node_modules<sep>react<sep>x.js`). */
function pathPackageName(path: Pinned<Path>): Bytes | null {
  const nodeModules = lastIndexOf(path.text, NODE_MODULES_NEEDLE);
  let nameToUse: Bytes;
  let separators: Bytes;
  if (nodeModules !== null) {
    nameToUse = path.text.subarray(nodeModules + NODE_MODULES_NEEDLE.length);
    separators = letters("/");
  } else {
    nameToUse = path.pretty;
    separators = letters("/");
  }
  let pkgname: Bytes;
  block: {
    if (nameToUse.length === 0) {
      pkgname = nameToUse;
      break block;
    }
    if (nameToUse[0] === ch("@")) {
      const firstSlash = indexOfAny(nameToUse.subarray(1), separators);
      if (firstSlash !== null) {
        const remainder = nameToUse.subarray(1 + firstSlash + 1);
        const lastSlash = indexOfAny(remainder, separators);
        if (lastSlash !== null) {
          pkgname = nameToUse.subarray(0, firstSlash + 1 + lastSlash + 1);
          break block;
        }
      }
    }
    const firstSlash = indexOfAny(nameToUse, separators);
    if (firstSlash !== null) {
      pkgname = nameToUse.subarray(0, firstSlash);
      break block;
    }
    pkgname = nameToUse;
  }
  if (pkgname.length === 0 || !isAsciiAlphanumeric(pkgname[0])) return null;
  return pkgname;
}

export function lowerClass<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, stmtorexpr: StmtOrExpr): Lasting<Stmt[]> {
  if (stmtorexpr.kind === StmtOrExprKind.Stmt) {
    const stmt = stmtorexpr.value;
    // Every call site is the visitStmt s_class branch. `StoreRef` gives us
    // safe `Deref`/`DerefMut` into the arena-owned `S.Class`; each access
    // below materialises a fresh short-lived borrow, so the `&mut self`
    // helper calls in between never overlap an outstanding `&mut G.Class`.
    const sClass = dataSClass(stmt.data)!;
    // Standard decorator lowering path (for both JS and TS files)
    if (storeRefAsPtr<Pinned<AstSClass>>(sClass)!.class_.shouldLowerStandardDecorators) {
      // `lowerStandardDecoratorsStmt` takes an out-param Vec; wrap to
      // keep this function's slice contract.
      const out = pinned(new Vec<Stmt>());
      lowerStandardDecoratorsStmt(self, stmt, out);
      return babyVecIntoBumpSliceMut(out);
    }
    if (!self.typescript) {
      if (!storeRefAsPtr<Pinned<AstSClass>>(sClass)!.class_.hasDecorators) return allocSliceCopy([stmt]);
    }
    let constructorFunction: Pinned<EFunction> | null = null;
    const staticDecorators = pinned(new Vec<Stmt>());
    const instanceDecorators = pinned(new Vec<Stmt>());
    const instanceMembers = pinned(new Vec<Stmt>());
    const staticMembers = pinned(new Vec<Stmt>());
    const classProperties = pinned(new Vec<Pinned<AstGProperty>>());
    const constructorParamDecorators = pinned(new Vec<Expr>());
    for (const prop of storeRefAsPtr<Pinned<AstSClass>>(sClass)!.class_.properties) {
      const paramDecorators = pinned(new Vec<Expr>());
      // merge parameter decorators with method decorators
      if ((prop.flags & (1 << AstProperty.IsMethod)) !== 0) {
        const propValue = prop.value;
        if (propValue !== null) {
          // The visit pass skipped this method after a stack overflow.
          const data = propValue.data;
          if (data.kind === AstExprDataKind.EFunction) {
            const func = data.value;
            const k = prop.key;
            let isConstructor: boolean = false;
            if (k !== null) {
              const data = k.data;
              if (
                data.kind === AstExprDataKind.EString &&
                storeRefAsPtr<Pinned<EString>>(data.value)!.eqlComptime(letters("constructor"))
              ) {
                isConstructor = true;
              }
            }
            if (isConstructor) constructorFunction = func;
            // arena-owned `StoreSlice<Arg>` valid for parser 'a.
            const args = storeRefAsPtr<Pinned<EFunction>>(func)!.func.args;
            for (let i = 0; i < args.length; i++) {
              const arg = args[i];
              for (const argDecorator of arg.tsDecorators) {
                const arg2 = newExpr<TYPESCRIPT, false, ENumber>(self, newNumber(i), argDecorator.loc, numberIntoDataStore);
                const args = allocSliceCopy([arg2, argDecorator]);
                const args2 = pinned(vecFromArenaSlice(args));
                const call = callRuntime(self, argDecorator.loc, letters("__legacyDecorateParamTS"), args2);
                if (isConstructor) constructorParamDecorators.push(call);
                else paramDecorators.push(call);
              }
            }
          } else if (!(data.kind === AstExprDataKind.EMissing && self.reportedStackOverflow)) {
            unreachable();
          }
        }
      }
      // TODO: prop.kind == .declare and prop.value == null
      const isDecorated = prop.tsDecorators.length !== 0 || paramDecorators.length !== 0;
      if (isDecorated) {
        const descriptorKey = prop.key!;
        const loc = descriptorKey.loc;
        // TODO: when we have the `accessor` modifier, add `and !prop.flags.contains(.has_accessor_modifier)` to
        // the if statement.
        const descriptorKind =
          (prop.flags & (1 << AstProperty.IsMethod)) === 0
            ? newExpr(self, new Undefined(), loc, ownIntoDataStore)
            : newExpr(self, new Null(), loc, ownIntoDataStore);
        const className = storeRefAsPtr<Pinned<AstSClass>>(sClass)!.class_.className!;
        const classRef = className.ref_;
        let target: Expr;
        if ((prop.flags & (1 << AstProperty.IsStatic)) !== 0) {
          recordUsage(self, classRef);
          target = newExpr<TYPESCRIPT, false, AstEIdentifier>(self, identifierInit(classRef), className.loc, identifierIntoDataStore);
        } else {
          const inner = newExpr<TYPESCRIPT, false, AstEIdentifier>(self, identifierInit(classRef), className.loc, identifierIntoDataStore);
          target = newExpr(
            self,
            pinned(
              new Dot(
                /* target */ inner,
                /* name */ letters("prototype"),
                loc,
                /* optionalChain */ null,
                /* canBeRemovedIfUnused */ false,
                /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
                /* isImportPropertyUse */ false,
              ),
            ),
            loc,
            ownIntoDataStore,
          );
        }
        const array = pinned(new Vec<Expr>());
        if (self.options.features.emitDecoratorMetadata) emitDecoratorMetadataForProp(self, prop, array, loc);
        const full = pinned(roomy<Expr>(prop.tsDecorators.length + paramDecorators.length + array.length));
        full.add(prop.tsDecorators);
        full.add(paramDecorators.all());
        full.add(array.all());
        const arrayExpr = newExpr(
          self,
          new EArray(
            /* items */ full.moved(),
            /* commaAfterSpread */ LOC_EMPTY,
            /* isSingleLine */ false,
            /* isParenthesized */ false,
            /* wasOriginallyMacro */ false,
            /* closeBracketLoc */ LOC_EMPTY,
          ),
          loc,
          ownIntoDataStore,
        );
        const argsSlice = allocSliceCopy([arrayExpr, target, descriptorKey, descriptorKind]);
        const args = pinned(vecFromArenaSlice(argsSlice));
        const decorator = callRuntime(self, prop.key!.loc, letters("__legacyDecorateClassTS"), args);
        const decoratorStmt = pS(self, pinned(new SExpr(decorator, false)), decorator.loc);
        if ((prop.flags & (1 << AstProperty.IsStatic)) !== 0) staticDecorators.push(decoratorStmt);
        else instanceDecorators.push(decoratorStmt);
      }
      if (prop.kind !== PropertyKind.ClassStaticBlock && (prop.flags & (1 << AstProperty.IsMethod)) === 0) {
        const key = prop.key;
        const data = key !== null ? key.data : null;
        if (!(data !== null && data.kind === AstExprDataKind.EPrivateIdentifier) && isDecorated) {
          // remove decorated fields without initializers to avoid assigning undefined.
          const initializer = prop.initializer;
          if (initializer === null) continue;
          let target: Expr;
          if ((prop.flags & (1 << AstProperty.IsStatic)) !== 0) {
            const className = storeRefAsPtr<Pinned<AstSClass>>(sClass)!.class_.className!;
            const classRef = className.ref_;
            recordUsage(self, classRef);
            target = newExpr<TYPESCRIPT, false, AstEIdentifier>(self, identifierInit(classRef), className.loc, identifierIntoDataStore);
          } else {
            target = newExpr(self, new This(), prop.key!.loc, ownIntoDataStore);
          }
          const key = prop.key!;
          const keyData = key.data;
          let expr: Expr;
          if (
            keyData.kind === AstExprDataKind.EString &&
            storeRefAsPtr<Pinned<EString>>(keyData.value)!.isUtf8() &&
            (prop.flags & (1 << AstProperty.IsComputed)) === 0
          ) {
            const s = keyData.value;
            expr = newExpr(
              self,
              pinned(
                new Dot(
                  target,
                  /* name */ storeRefAsPtr<Pinned<EString>>(s)!.data,
                  key.loc,
                  /* optionalChain */ null,
                  /* canBeRemovedIfUnused */ false,
                  /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
                  /* isImportPropertyUse */ false,
                ),
              ),
              key.loc,
              ownIntoDataStore,
            );
          } else {
            expr = newExpr(
              self,
              pinned(new Index(/* index */ key, target, /* optionalChain */ null, /* isImportPropertyUse */ false)),
              key.loc,
              ownIntoDataStore,
            );
          }
          target = expr;
          // remove fields with decorators from class body. Move static members outside of class.
          if ((prop.flags & (1 << AstProperty.IsStatic)) !== 0) staticMembers.push(Stmt.assign(target, initializer));
          else instanceMembers.push(Stmt.assign(target, initializer));
          continue;
        }
      }
      classProperties.push(prop);
    }
    const properties = babyVecIntoBumpSliceMut(classProperties);
    storeRefAsPtr<Pinned<AstSClass>>(sClass)!.class_.properties = properties;
    // TODO: make sure "super()" comes before instance field initializers
    // https://github.com/evanw/esbuild/blob/e9413cc4f7ab87263ea244a999c6fa1f1e34dc65/internal/js_parser/js_parser_lower.go#L2742
    if (instanceMembers.length !== 0) {
      if (constructorFunction !== null) {
        // `body.stmts` is an arena-owned `StoreSlice<Stmt>`.
        const oldStmts = storeRefAsPtr<Pinned<EFunction>>(constructorFunction)!.func.body.stmts;
        // statements coming from class body inserted after super call or beginning of constructor,
        // where a directive prologue still comes first.
        let superIndex: usize | null = null;
        for (let index = 0; index < oldStmts.length; index++) {
          const data = oldStmts[index].data;
          if (data.kind !== AstStmtDataKind.SExpr) continue;
          const data2 = storeRefAsPtr<Pinned<SExpr>>(data.value)!.value.data;
          if (data2.kind !== AstExprDataKind.ECall || storeRefAsPtr<Pinned<Call>>(data2.value)!.target.data.kind !== AstExprDataKind.ESuper)
            continue;
          superIndex = index as usize | null;
          break;
        }
        const i = superIndex !== null ? superIndex + 1 : leadingDirectiveCount(oldStmts);
        const constructorStmts = pinned(roomy<Stmt>(oldStmts.length + instanceMembers.length));
        constructorStmts.add(subarray(oldStmts, 0, i));
        constructorStmts.add(instanceMembers.all());
        constructorStmts.add(subarray(oldStmts, i));
        const bumpSliceMut = babyVecIntoBumpSliceMut(constructorStmts);
        const function_ = storeRefAsPtr<Pinned<EFunction>>(constructorFunction)!;
        function_.func.body = function_.func.body.withStmts(bumpSliceMut);
      } else {
        // Rebuild the property list with the new entry at index 0
        const oldProps = storeRefAsPtr<Pinned<AstSClass>>(sClass)!.class_.properties;
        const oldLen = oldProps.length;
        const properties = pinned(roomy<Pinned<AstGProperty>>(oldLen + 1));
        const constructorStmts = pinned(new Vec<Stmt>());
        if (storeRefAsPtr<Pinned<AstSClass>>(sClass)!.class_.extends_ !== null) {
          const target = newExpr(self, new Super(), stmt.loc, ownIntoDataStore);
          const argumentsRef = newSymbol(self, AstSymbolKind.Unbound, ARGUMENTS_STR);
          vecAppend<AstRef>(currentScopeMut(self).generated, argumentsRef);
          const spreadInner = newExpr<TYPESCRIPT, false, AstEIdentifier>(
            self,
            identifierInit(argumentsRef),
            stmt.loc,
            identifierIntoDataStore,
          );
          const super_ = newExpr(self, pinned(new Spread(spreadInner)), stmt.loc, ownIntoDataStore);
          const args = pinned(vecInitOne2(super_));
          const callValue = newExpr(
            self,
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
          constructorStmts.push(pS(self, pinned(new SExpr(callValue, false)), stmt.loc));
        }
        constructorStmts.add(instanceMembers.all());
        const keyExpr = newExpr(self, pinned(EString.fromStatic(letters("constructor"))), stmt.loc, ownIntoDataStore);
        const body = new FnBody(stmt.loc, babyVecIntoBumpSliceMut(constructorStmts));
        const valueExpr = newExpr(
          self,
          pinned(
            new EFunction(
              new Fn(
                /* name */ null,
                /* openParensLoc */ LOC_EMPTY,
                /* args */ [],
                body,
                /* argumentsRef */ REF_NONE,
                /* flags */ FUNCTION_NONE,
                /* returnTsMetadata */ { kind: MetadataKind.MNone },
              ),
            ),
          ),
          stmt.loc,
          ownIntoDataStore,
        );
        properties.push(
          new AstGProperty(
            /* initializer */ null,
            PropertyKind.Normal,
            (1 << AstProperty.IsMethod) & 255,
            /* classStaticBlock */ null,
            /* tsDecorators */ [],
            keyExpr,
            valueExpr,
            { kind: MetadataKind.MNone },
          ),
        );
        properties.add(oldProps);
        const bumpSliceMut = babyVecIntoBumpSliceMut(properties);
        storeRefAsPtr<Pinned<AstSClass>>(sClass)!.class_.properties = bumpSliceMut;
      }
    }
    let stmtsCount: usize = 1 + staticMembers.length + instanceDecorators.length + staticDecorators.length;
    const isDecorated =
      storeRefAsPtr<Pinned<AstSClass>>(sClass)!.class_.tsDecorators.length !== 0 || constructorParamDecorators.length !== 0;
    if (isDecorated) stmtsCount++;
    const stmts = pinned(roomy<Stmt>(stmtsCount));
    stmts.push(stmt);
    stmts.add(staticMembers.all());
    stmts.add(instanceDecorators.all());
    stmts.add(staticDecorators.all());
    if (isDecorated) {
      const class2 = storeRefAsPtr<Pinned<AstSClass>>(sClass)!;
      const decorators = class2.class_.tsDecorators;
      class2.class_.tsDecorators = [];
      const array = pinned(vecInitCapacity<Expr>(decorators.length + constructorParamDecorators.length + 1));
      array.add(decorators);
      array.add(constructorParamDecorators.all());
      if (self.options.features.emitDecoratorMetadata) {
        if (constructorFunction !== null) {
          // design:paramtypes
          const constructorArgs = storeRefAsPtr<Pinned<EFunction>>(constructorFunction)!.func.args;
          let args2: Expr;
          if (constructorArgs.length !== 0) {
            const paramArray = allocSliceFillDefault<typeof Expr, Expr>(constructorArgs.length, Expr);
            for (let i = 0; i < constructorArgs.length; i++) {
              const ca = constructorArgs[i];
              const result = unfailing(() => serializeMetadata(self, ca.tsMetadata), ThrownJsParserErrorError);
              paramArray[i] = result;
            }
            args2 = newExpr(
              self,
              new EArray(
                /* items */ vecFromArenaSlice(paramArray).moved(),
                /* commaAfterSpread */ LOC_EMPTY,
                /* isSingleLine */ false,
                /* isParenthesized */ false,
                /* wasOriginallyMacro */ false,
                /* closeBracketLoc */ LOC_EMPTY,
              ),
              LOC_EMPTY,
              ownIntoDataStore,
            );
          } else {
            args2 = newExpr(
              self,
              new EArray(
                /* items */ astAllocVec<Expr>(),
                /* commaAfterSpread */ LOC_EMPTY,
                /* isSingleLine */ false,
                /* isParenthesized */ false,
                /* wasOriginallyMacro */ false,
                /* closeBracketLoc */ LOC_EMPTY,
              ),
              LOC_EMPTY,
              ownIntoDataStore,
            );
          }
          const label = newExpr(self, pinned(EString.fromStatic(letters("design:paramtypes"))), LOC_EMPTY, ownIntoDataStore);
          const argsSlice = allocSliceCopy([label, args2]);
          const args = pinned(vecFromArenaSlice(argsSlice));
          array.push(callRuntime(self, stmt.loc, letters("__legacyMetadataTS"), args));
        }
      }
      const className = storeRefAsPtr<Pinned<AstSClass>>(sClass)!.class_.className!;
      const classRef = className.ref_;
      const arrayExpr = newExpr(
        self,
        new EArray(
          /* items */ array.moved(),
          /* commaAfterSpread */ LOC_EMPTY,
          /* isSingleLine */ false,
          /* isParenthesized */ false,
          /* wasOriginallyMacro */ false,
          /* closeBracketLoc */ LOC_EMPTY,
        ),
        stmt.loc,
        ownIntoDataStore,
      );
      const classIdent = newExpr<TYPESCRIPT, false, AstEIdentifier>(self, identifierInit(classRef), className.loc, identifierIntoDataStore);
      const argsSlice = allocSliceCopy([arrayExpr, classIdent]);
      const args = pinned(vecFromArenaSlice(argsSlice));
      const lhs = newExpr<TYPESCRIPT, false, AstEIdentifier>(self, identifierInit(classRef), className.loc, identifierIntoDataStore);
      const rhs = callRuntime(self, stmt.loc, letters("__legacyDecorateClassTS"), args);
      stmts.push(Stmt.assign(lhs, rhs));
      recordUsage(self, classRef);
      recordUsage(self, classRef);
    }
    return babyVecIntoBumpSliceMut(stmts);
  }
  const expr = stmtorexpr.value;
  return allocSliceCopy([pS(self, pinned(new SExpr(expr, false)), expr.loc)]);
}

function emitDecoratorMetadataForProp<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  prop: Pinned<AstGProperty>,
  array: Pinned<Vec<Expr>>,
  loc: Loc,
): void {
  "use cold";
  // The visit pass skipped this method after a stack overflow.
  if (self.reportedStackOverflow && prop.value !== null && prop.value.isMissing()) return;
  switch (prop.kind) {
    case PropertyKind.Normal:
    case PropertyKind.Abstract: {
      // design:type
      const value = unfailing(() => serializeMetadata(self, prop.tsMetadata), ThrownJsParserErrorError);
      const label = newExpr(self, pinned(EString.fromStatic(letters("design:type"))), LOC_EMPTY, ownIntoDataStore);
      const args = allocSliceCopy([label, value]);
      const args2 = pinned(vecFromArenaSlice(args));
      array.push(callRuntime(self, loc, letters("__legacyMetadataTS"), args2));
      // design:paramtypes and design:returntype if method
      if ((prop.flags & (1 << AstProperty.IsMethod)) !== 0) {
        const propValue = prop.value;
        if (propValue !== null) {
          const func = dataEFunction(propValue.data)!;
          // arena-owned `StoreSlice<Arg>` valid for parser 'a.
          const methodArgs = storeRefAsPtr<Pinned<EFunction>>(func)!.func.args;
          const argsArray = allocSliceFillDefault<typeof Expr, Expr>(methodArgs.length, Expr);
          const count = Math.min(argsArray.length, methodArgs.length);
          for (let i = 0; i < count; i++) {
            const methodArg = methodArgs[i];
            const value = unfailing(() => serializeMetadata(self, methodArg.tsMetadata), ThrownJsParserErrorError);
            argsArray[i] = value;
          }
          const arr = newExpr(
            self,
            new EArray(
              /* items */ vecFromArenaSlice(argsArray).moved(),
              /* commaAfterSpread */ LOC_EMPTY,
              /* isSingleLine */ false,
              /* isParenthesized */ false,
              /* wasOriginallyMacro */ false,
              /* closeBracketLoc */ LOC_EMPTY,
            ),
            LOC_EMPTY,
            ownIntoDataStore,
          );
          const label = newExpr(self, pinned(EString.fromStatic(letters("design:paramtypes"))), LOC_EMPTY, ownIntoDataStore);
          const args = allocSliceCopy([label, arr]);
          const args2 = pinned(vecFromArenaSlice(args));
          array.push(callRuntime(self, loc, letters("__legacyMetadataTS"), args2));
          const value = unfailing(
            () => serializeMetadata(self, storeRefAsPtr<Pinned<EFunction>>(func)!.func.returnTsMetadata),
            ThrownJsParserErrorError,
          );
          const label2 = newExpr(self, pinned(EString.fromStatic(letters("design:returntype"))), LOC_EMPTY, ownIntoDataStore);
          const args3 = allocSliceCopy([label2, value]);
          const args4 = pinned(vecFromArenaSlice(args3));
          array.push(callRuntime(self, loc, letters("__legacyMetadataTS"), args4));
          return;
        }
        return;
      }
      return;
    }
    case PropertyKind.Get:
      if ((prop.flags & (1 << AstProperty.IsMethod)) !== 0) {
        // typescript sets design:type to the return value & design:paramtypes to [].
        const propValue = prop.value;
        if (propValue !== null) {
          const func = dataEFunction(propValue.data)!;
          const value = unfailing(
            () => serializeMetadata(self, storeRefAsPtr<Pinned<EFunction>>(func)!.func.returnTsMetadata),
            ThrownJsParserErrorError,
          );
          const label = newExpr(self, pinned(EString.fromStatic(letters("design:type"))), LOC_EMPTY, ownIntoDataStore);
          const args = allocSliceCopy([label, value]);
          const args2 = pinned(vecFromArenaSlice(args));
          array.push(callRuntime(self, loc, letters("__legacyMetadataTS"), args2));
          const arr = newExpr(
            self,
            new EArray(
              /* items */ astAllocVec<Expr>(),
              /* commaAfterSpread */ LOC_EMPTY,
              /* isSingleLine */ false,
              /* isParenthesized */ false,
              /* wasOriginallyMacro */ false,
              /* closeBracketLoc */ LOC_EMPTY,
            ),
            LOC_EMPTY,
            ownIntoDataStore,
          );
          // Local helper: bump-alloc an arg pair and call __legacyMetadataTS.
          // pulled out of the per-arm code to cut a ~3x repetition.
          const label2 = newExpr(self, pinned(EString.fromStatic(letters("design:paramtypes"))), LOC_EMPTY, ownIntoDataStore);
          const args3 = allocSliceCopy([label2, arr]);
          const args4 = pinned(vecFromArenaSlice(args3));
          array.push(callRuntime(self, loc, letters("__legacyMetadataTS"), args4));
          return;
        }
        return;
      }
      return;
    case PropertyKind.Set:
      if ((prop.flags & (1 << AstProperty.IsMethod)) !== 0) {
        // typescript sets design:type to the return value & design:paramtypes to [arg].
        // note that typescript does not allow you to put a decorator on both the getter and the setter.
        // if you do anyway, bun will set design:type and design:paramtypes twice, so it's fine.
        const propValue = prop.value;
        if (propValue !== null) {
          const func = dataEFunction(propValue.data)!;
          // arena-owned `StoreSlice<Arg>` valid for parser 'a.
          const methodArgs = storeRefAsPtr<Pinned<EFunction>>(func)!.func.args;
          const argsArray = allocSliceFillDefault<typeof Expr, Expr>(methodArgs.length, Expr);
          const count = Math.min(argsArray.length, methodArgs.length);
          for (let i = 0; i < count; i++) {
            const methodArg = methodArgs[i];
            const value = unfailing(() => serializeMetadata(self, methodArg.tsMetadata), ThrownJsParserErrorError);
            argsArray[i] = value;
          }
          const arr = newExpr(
            self,
            new EArray(
              /* items */ vecFromArenaSlice(argsArray).moved(),
              /* commaAfterSpread */ LOC_EMPTY,
              /* isSingleLine */ false,
              /* isParenthesized */ false,
              /* wasOriginallyMacro */ false,
              /* closeBracketLoc */ LOC_EMPTY,
            ),
            LOC_EMPTY,
            ownIntoDataStore,
          );
          const label = newExpr(self, pinned(EString.fromStatic(letters("design:paramtypes"))), LOC_EMPTY, ownIntoDataStore);
          const args = allocSliceCopy([label, arr]);
          const args2 = pinned(vecFromArenaSlice(args));
          array.push(callRuntime(self, loc, letters("__legacyMetadataTS"), args2));
          if (methodArgs.length !== 0) {
            const value = unfailing(() => serializeMetadata(self, methodArgs[0].tsMetadata), ThrownJsParserErrorError);
            const label = newExpr(self, pinned(EString.fromStatic(letters("design:type"))), LOC_EMPTY, ownIntoDataStore);
            const args = allocSliceCopy([label, value]);
            const args2 = pinned(vecFromArenaSlice(args));
            array.push(callRuntime(self, loc, letters("__legacyMetadataTS"), args2));
            // not allowed in a class (auto_accessor is standard decorators only)
            // not allowed to decorate this
            return;
          }
          return;
        }
        return;
      }
      return;
    case PropertyKind.Spread:
    case PropertyKind.Declare:
    case PropertyKind.AutoAccessor:
      return;
    default:
      return;
  }
}

function serializeMetadata<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, tsMetadata: Metadata): Expr {
  let expr: Expr;
  switch (tsMetadata.kind) {
    case MetadataKind.MNone:
    case MetadataKind.MAny:
    case MetadataKind.MUnknown:
    case MetadataKind.MObject: {
      const r = unfailing(() => findSymbol(self, LOC_EMPTY, letters("Object")), ThrownJsParserErrorError).ref;
      expr = newExpr<TYPESCRIPT, false, AstEIdentifier>(self, identifierInit(r), LOC_EMPTY, identifierIntoDataStore);
      break;
    }
    case MetadataKind.MNever:
    case MetadataKind.MUndefined:
    case MetadataKind.MNull:
    case MetadataKind.MVoid:
      expr = newExpr(self, new Undefined(), LOC_EMPTY, ownIntoDataStore);
      break;
    case MetadataKind.MString: {
      const r = unfailing(() => findSymbol(self, LOC_EMPTY, letters("String")), ThrownJsParserErrorError).ref;
      expr = newExpr<TYPESCRIPT, false, AstEIdentifier>(self, identifierInit(r), LOC_EMPTY, identifierIntoDataStore);
      break;
    }
    case MetadataKind.MNumber: {
      const r = unfailing(() => findSymbol(self, LOC_EMPTY, letters("Number")), ThrownJsParserErrorError).ref;
      expr = newExpr<TYPESCRIPT, false, AstEIdentifier>(self, identifierInit(r), LOC_EMPTY, identifierIntoDataStore);
      break;
    }
    case MetadataKind.MFunction: {
      const r = unfailing(() => findSymbol(self, LOC_EMPTY, letters("Function")), ThrownJsParserErrorError).ref;
      expr = newExpr<TYPESCRIPT, false, AstEIdentifier>(self, identifierInit(r), LOC_EMPTY, identifierIntoDataStore);
      break;
    }
    case MetadataKind.MBoolean: {
      const r = unfailing(() => findSymbol(self, LOC_EMPTY, letters("Boolean")), ThrownJsParserErrorError).ref;
      expr = newExpr<TYPESCRIPT, false, AstEIdentifier>(self, identifierInit(r), LOC_EMPTY, identifierIntoDataStore);
      break;
    }
    case MetadataKind.MArray: {
      const r = unfailing(() => findSymbol(self, LOC_EMPTY, letters("Array")), ThrownJsParserErrorError).ref;
      expr = newExpr<TYPESCRIPT, false, AstEIdentifier>(self, identifierInit(r), LOC_EMPTY, identifierIntoDataStore);
      break;
    }
    case MetadataKind.MBigint: {
      const r = unfailing(() => findSymbol(self, LOC_EMPTY, letters("BigInt")), ThrownJsParserErrorError).ref;
      expr = maybeDefinedHelper(
        self,
        newExpr<TYPESCRIPT, false, AstEIdentifier>(self, identifierInit(r), LOC_EMPTY, identifierIntoDataStore),
      );
      break;
    }
    case MetadataKind.MSymbol: {
      const r = unfailing(() => findSymbol(self, LOC_EMPTY, letters("Symbol")), ThrownJsParserErrorError).ref;
      expr = maybeDefinedHelper(
        self,
        newExpr<TYPESCRIPT, false, AstEIdentifier>(self, identifierInit(r), LOC_EMPTY, identifierIntoDataStore),
      );
      break;
    }
    case MetadataKind.MPromise: {
      const r = unfailing(() => findSymbol(self, LOC_EMPTY, letters("Promise")), ThrownJsParserErrorError).ref;
      expr = newExpr<TYPESCRIPT, false, AstEIdentifier>(self, identifierInit(r), LOC_EMPTY, identifierIntoDataStore);
      break;
    }
    case MetadataKind.MIdentifier: {
      const ref_ = tsMetadata.value;
      recordUsage(self, ref_);
      let e: Expr;
      if (self.isImportItem.containsKey(ref_, autoHashContextCtxHash_AstRef)) {
        noteImportUse(self, ref_, UsedAs.Value);
        e = newExpr<TYPESCRIPT, false, ImportIdentifier>(self, ref_, LOC_EMPTY, importIdentifierIntoDataStore);
      } else {
        e = newExpr<TYPESCRIPT, false, AstEIdentifier>(self, identifierInit(ref_), LOC_EMPTY, identifierIntoDataStore);
      }
      return maybeDefinedHelper(self, e);
    }
    case MetadataKind.MDot: {
      const refs = tsMetadata.value;
      // (refs.deinit(p.arena) — arena-backed; nothing to free in Rust)
      // patched below
      const name = loadNameFromRef(self, refs[refs.length - 1]);
      const target = Expr.default2();
      let dots = newExpr(
        self,
        pinned(
          new Dot(
            target,
            name,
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
      // `StoreRef<Expr>` (safe `Deref`/`DerefMut`) tracks the arena slot
      // being patched, so the chain walk stays in safe code per hop.
      const ref = new Ref<AstExprData>(dots.data);
      const result = dataEDotMut(ref);
      dots = dots.withData(ref.value);
      let currentExpr: Aim<Expr> = new ToTargetOfDot(result!);
      let i: usize = refs.length - 2;
      while (i > 0) {
        const name = loadNameFromRef(self, refs[i]);
        const target = Expr.default2();
        const next = newExpr(
          self,
          pinned(
            new Dot(
              target,
              name,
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
        aim<Expr>(currentExpr, next);
        const ref = new Ref<AstExprData>(aimed<Expr>(currentExpr).data);
        const dotMut = dataEDotMut(ref);
        aim<Expr>(currentExpr, aimed<Expr>(currentExpr).withData(ref.value));
        currentExpr = new ToTargetOfDot(dotMut!);
        i--;
      }
      if (self.isImportItem.containsKey(refs[0], autoHashContextCtxHash_AstRef)) {
        const next = newExpr<TYPESCRIPT, false, ImportIdentifier>(self, refs[0], LOC_EMPTY, importIdentifierIntoDataStore);
        aim<Expr>(currentExpr, next);
      } else {
        const next = newExpr<TYPESCRIPT, false, AstEIdentifier>(self, identifierInit(refs[0]), LOC_EMPTY, identifierIntoDataStore);
        aim<Expr>(currentExpr, next);
      }
      const dotIdentifier = aimed<Expr>(currentExpr);
      let currentDot = dots;
      const right = checkIfDefinedHelper(self, currentDot);
      // patched below
      let maybeDefinedDots = newExpr(self, pinned(new Binary(Expr.default2(), right, Code.BinLogicalOr)), LOC_EMPTY, ownIntoDataStore);
      if (i < refs.length - 2) currentDot = storeRefAsPtr<Pinned<Dot>>(dataEDot(currentDot.data)!)!.target;
      const ref2 = new Ref<AstExprData>(maybeDefinedDots.data);
      const binaryMut = dataEBinaryMut(ref2);
      maybeDefinedDots = maybeDefinedDots.withData(ref2.value);
      currentExpr = new ToLeftOfBinary(binaryMut!);
      while (i < refs.length - 2) {
        const rightN = checkIfDefinedHelper(self, currentDot);
        const next = newExpr(self, pinned(new Binary(Expr.default2(), rightN, Code.BinLogicalOr)), LOC_EMPTY, ownIntoDataStore);
        aim<Expr>(currentExpr, next);
        const ref = new Ref<AstExprData>(aimed<Expr>(currentExpr).data);
        const binaryMut = dataEBinaryMut(ref);
        aim<Expr>(currentExpr, aimed<Expr>(currentExpr).withData(ref.value));
        currentExpr = new ToLeftOfBinary(binaryMut!);
        i++;
        if (i < refs.length - 2) currentDot = storeRefAsPtr<Pinned<Dot>>(dataEDot(currentDot.data)!)!.target;
      }
      const next = checkIfDefinedHelper(self, dotIdentifier);
      aim<Expr>(currentExpr, next);
      // Local: `findSymbol` for a builtin name as an E::Identifier expr.
      const r = unfailing(() => findSymbol(self, LOC_EMPTY, letters("Object")), ThrownJsParserErrorError).ref;
      const yes = newExpr<TYPESCRIPT, false, AstEIdentifier>(self, identifierInit(r), LOC_EMPTY, identifierIntoDataStore);
      const root = newExpr(self, pinned(new AstEIf(maybeDefinedDots, yes, dots)), LOC_EMPTY, ownIntoDataStore);
      return root;
    }
  }
  return expr;
}

export function wrapIdentifierNamespace<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, loc: Loc, ref: AstRef): Expr {
  "use cold";
  const enclosingRef = self.enclosingNamespaceArgRef!;
  recordUsage(self, enclosingRef);
  // E::Dot.name is `&'static [u8]` pending crate-wide 'bump
  // threading. Symbol.original_name is an arena-owned `StoreStr` (lives for
  // parser 'a, which outlives every Expr). Erase the lifetime to fit the
  // placeholder field type.
  const name = self.symbols.room[refInnerIndex(ref)].originalName;
  return newExpr(
    self,
    pinned(
      new Dot(
        /* target */ Expr.initIdentifier(enclosingRef, loc),
        name,
        loc,
        /* optionalChain */ null,
        /* canBeRemovedIfUnused */ false,
        /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
        /* isImportPropertyUse */ false,
      ),
    ),
    loc,
    ownIntoDataStore,
  );
}

export function wrapIdentifierHoisting<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, loc: Loc, ref: AstRef): Expr {
  self.relocatedTopLevelVars.push(new LocRef(loc, ref));
  recordUsage(self, ref);
  return Expr.initIdentifier(ref, loc);
}

export function stmtsToSingleStmt<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, loc: Loc, stmts: Lasting<Stmt[]>): Stmt {
  if (stmts.length === 0) return new Stmt(loc, { kind: AstStmtDataKind.SEmpty, value: new SEmpty() });
  // "let" and "const" must be put in a block when in a single-statement context
  if (stmts.length === 1 && !statementCaresAboutScope(stmts[0])) return stmts[0];
  return pS(self, pinned(new Block(stmts, LOC_EMPTY)), loc);
}

export function findLabelSymbol<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, loc: Loc, name: Bytes): FindLabelSymbolResult {
  let res: FindLabelSymbolResult = new FindLabelSymbolResult(REF_NONE, false, false);
  // `StoreRef<Scope>` is a `Copy` arena handle with safe `Deref`, so the
  // parent-chain walk needs no raw-pointer `unsafe` and does not borrow
  // `self` (allowing `recordUsage(&mut self)` inside the loop).
  let scope: Pinned<Scope> | null = self.currentScope;
  for (;;) {
    if (scope === null) break;
    if (storeRefAsPtr<Pinned<Scope>>(scope)!.kindStopsHoisting()) break;
    const labelRef = refToNullable(storeRefAsPtr<Pinned<Scope>>(scope)!.labelRef);
    if (labelRef !== null) {
      if (
        storeRefAsPtr<Pinned<Scope>>(scope)!.kind === AstScopeKind.Label &&
        isSame(name, self.symbols.room[refInnerIndex(labelRef)].originalName)
      ) {
        // `Symbol.originalName` is an arena-owned `StoreStr` valid for 'a.
        // Track how many times we've referenced this symbol
        recordUsage(self, labelRef);
        res = res.withRef(labelRef);
        const next = storeRefAsPtr<Pinned<Scope>>(scope)!.labelStmtIsLoop;
        res = res.withIsLoop(next);
        res = res.withFound(true);
        return res;
      }
    }
    scope = storeRefAsPtr<Pinned<Scope>>(scope)!.parent;
  }
  const r = rangeOfIdentifier(self.source, loc);
  pLog(self).addRangeErrorFmt(self.source, r, `There is no containing label named "${asUtf8(name)}"`);
  // Allocate an "unbound" symbol
  const ref = newSymbol(self, AstSymbolKind.Unbound, allocSliceCopy2(name));
  // Track how many times we've referenced this symbol
  recordUsage(self, ref);
  return res;
}

export function extractDeclsForBinding(binding: Binding, decls: Pinned<Vec<Pinned<Decl>>>): void {
  const data = binding.data;
  switch (data.kind) {
    case BKind.BMissing:
      break;
    case BKind.BIdentifier:
      decls.push(new Decl(binding, null));
      break;
    case BKind.BArray: {
      const arr = data.value;
      for (const item of storeRefAsPtr<Pinned<BArray>>(arr)!.getItems()) {
        unfailing(() => extractDeclsForBinding(item.binding, decls), ThrownJsParserErrorError);
      }
      break;
    }
    case BKind.BObject: {
      const obj = data.value;
      for (const prop of storeRefAsPtr<Pinned<BObject>>(obj)!.getProperties()) {
        unfailing(() => extractDeclsForBinding(prop.value, decls), ThrownJsParserErrorError);
      }
      break;
    }
  }
}

export function moduleExports<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, loc: Loc): Expr {
  "use inline";
  const target = newExpr(self, self.moduleRef, loc, identifierIntoDataStore);
  return newExpr(
    self,
    pinned(
      new Dot(
        target,
        EXPORTS_STRING_NAME,
        loc,
        /* optionalChain */ null,
        /* canBeRemovedIfUnused */ false,
        /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
        /* isImportPropertyUse */ false,
      ),
    ),
    loc,
    ownIntoDataStore,
  );
}

export function popAndFlattenScope<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  self: P<TYPESCRIPT, SCAN_ONLY>,
  scopeIndex: usize,
): void {
  // Move up to the parent scope. `StoreRef` handles are `Copy` and carry
  // safe `Deref`/`DerefMut`, so the parent-chain walk needs no open-coded
  // raw-pointer derefs. `toFlatten` and `parent` are distinct arena
  // allocations (a scope is never its own parent), so the shared read of
  // `toFlatten.children` below does not alias the `&mut parent.children`
  // writes.
  const toFlatten = self.currentScope;
  const parent = storeRefAsPtr<Pinned<Scope>>(toFlatten)!.parent!;
  self.currentScope = parent;
  // Erase this scope from the order. This will shift over the indices of all
  // the scopes that were created after us. However, we shouldn't have to
  // worry about other code with outstanding scope indices for these scopes.
  // These scopes were all created in between this scope's push and pop
  // operations, so they should all be child scopes and should all be popped
  // by the time we get here.
  self.scopesInOrder.room[scopeIndex] = null;
  // Decrement the length so that in code with lots of scopes, we use
  // less memory and do less work
  if (self.scopesInOrder.length === scopeIndex + 1) self.scopesInOrder.truncate(scopeIndex);
  // Remove the last child from the parent scope
  const last = (vecLenU32(storeRefAsPtr<Pinned<Scope>>(parent)!.children) - 1) >>> 0;
  storeRefAsPtr<Pinned<Scope>>(parent)!.children.truncate(last);
  for (const item of vecSlice<Vec<Pinned<Scope>>, Pinned<Scope>>(storeRefAsPtr<Pinned<Scope>>(toFlatten)!.children)) {
    storeRefAsPtr<Pinned<Scope>>(item)!.parent = parent;
    vecAppend(storeRefAsPtr<Pinned<Scope>>(parent)!.children, item);
  }
}

/**
 * Everything the parse pass mutates, so that a speculative parse of an
 * expression can be undone with `restoreParserSnapshot`. The
 * lexer-only backtracking in `parse_skip_typescript.rs` only covers
 * types: an expression also declares symbols, pushes scopes, records
 * dynamic imports and logs through `P.log()`, which ignores
 * `lexer.isLogDisabled`. Lists are captured as lengths and truncated
 * on restore; the attempt's arena allocations just become unreachable.
 * The legal comments waiting for the next statement are moved out
 * instead: a block body or `import()` drains them, so a length cannot
 * restore them.
 */
export function parserSnapshot<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(self: P<TYPESCRIPT, SCAN_ONLY>): ParserSnapshot {
  const commentsToPreserveBefore = pinned(self.lexer.commentsToPreserveBefore.taken());
  const log = pLog(self);
  return new ParserSnapshot(
    self.lexer.snapshot(),
    commentsToPreserveBefore.moved(),
    log.msgs.length,
    log.errors,
    log.warnings,
    self.allowIn,
    self.allowPrivateIdentifiers,
    self.hasClassicRuntimeWarned,
    self.hasNonLocalExportDeclareInsideNamespace,
    self.shouldFoldTypescriptConstantExpressions,
    self.fnOrArrowDataParse.clone(),
    self.latestArrowArgLoc,
    self.forbidSuffixAfterAsLoc,
    self.afterArrowBodyLoc,
    self.esmImportKeyword,
    self.esmExportKeyword,
    self.enclosingClassKeyword,
    self.currentScope,
    storeRefAsPtr<Pinned<Scope>>(self.currentScope)!.children.length,
    self.scopesInOrder.length,
    self.scopesInOrderForEnum.len(),
    self.symbols.length,
    self.allocatedNames.length,
    importRecordListLen(self.importRecords),
  );
}

/** Undo every parse-pass mutation made since `parserSnapshot`. */
export function restoreParserSnapshot<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  self: P<TYPESCRIPT, SCAN_ONLY>,
  snapshot: Pinned<ParserSnapshot>,
): void {
  self.lexer.restore(snapshot.lexer);
  self.lexer.commentsToPreserveBefore.become(snapshot.commentsToPreserveBefore.moved());
  const log = pLog(self);
  log.msgs.truncate(snapshot.logMsgsLen);
  log.errors = snapshot.logErrors;
  log.warnings = snapshot.logWarnings;
  self.allowIn = snapshot.allowIn;
  self.allowPrivateIdentifiers = snapshot.allowPrivateIdentifiers;
  self.hasClassicRuntimeWarned = snapshot.hasClassicRuntimeWarned;
  self.hasNonLocalExportDeclareInsideNamespace = snapshot.hasNonLocalExportDeclareInsideNamespace;
  self.shouldFoldTypescriptConstantExpressions = snapshot.shouldFoldTypescriptConstantExpressions;
  self.fnOrArrowDataParse.become(snapshot.fnOrArrowDataParse.moved());
  self.latestArrowArgLoc = snapshot.latestArrowArgLoc;
  self.forbidSuffixAfterAsLoc = snapshot.forbidSuffixAfterAsLoc;
  self.afterArrowBodyLoc = snapshot.afterArrowBodyLoc;
  self.esmImportKeyword = snapshot.esmImportKeyword;
  self.esmExportKeyword = snapshot.esmExportKeyword;
  self.enclosingClassKeyword = snapshot.enclosingClassKeyword;
  // Every scope pushed since is a descendant of the then-current scope, appended
  // to its `children` (also by `popAndFlattenScope`) and to `scopesInOrder`.
  const scope = snapshot.currentScope;
  storeRefAsPtr<Pinned<Scope>>(scope)!.children.truncate(snapshot.currentScopeChildrenLen);
  self.currentScope = scope;
  self.scopesInOrder.truncate(snapshot.scopesInOrderLen);
  while (self.scopesInOrderForEnum.len() > snapshot.scopesInOrderForEnumLen) self.scopesInOrderForEnum.pop();
  // Enum and namespace symbols also key `refToTsNamespaceMember`; a symbol
  // that later reuses the index must not inherit their namespace data.
  if (self.symbols.length > snapshot.symbolsLen) {
    self.symbols.truncate(snapshot.symbolsLen);
    if (self.typescript) self.tsUseCounts.truncate(snapshot.symbolsLen);
    const iterator: Pinned<Keys<AstRef, AstTsData>> = self.refToTsNamespaceMember.keys();
    const stale = pinned(new Vec<u64>());
    for (let next: AstRef | null = iterator.next(ownNext); next !== null; next = iterator.next(ownNext)) {
      if (!(refInnerIndex(next) >= snapshot.symbolsLen)) continue;
      stale.push(next);
    }
    for (const ref_ of stale.all()) self.refToTsNamespaceMember.remove(ref_);
  }
  self.allocatedNames.truncate(snapshot.allocatedNamesLen);
  self.importRecords = importRecordListTruncate(self.importRecords, snapshot.importRecordsLen);
}

/**
 * When not transpiling we dont use the renamer, so our solution is to generate really
 * hard to collide with variables, instead of actually making things collision free
 */
export function generateTempRef<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, defaultName: Bytes | null): AstRef {
  return generateTempRefWithScope(self, defaultName, self.currentScope);
}

function generateTempRefWithScope<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  defaultName: Bytes | null,
  scope: Pinned<Scope>,
): AstRef {
  let name: Bytes;
  if (defaultName !== null && willUseRenamer(self)) {
    name = defaultName;
  } else {
    self.tempRefCount = (self.tempRefCount + 1) | 0;
    const s = ArenaString.newIn();
    s.writeStr(`__bun_temp_ref_${self.tempRefCount.toString(16)}$`)!;
    name = bytesNear(s.intoBumpStr());
  }
  const ref = newSymbol(self, AstSymbolKind.Other, name);
  vecAppend<AstRef>(storeRefAsPtr<Pinned<Scope>>(scope)!.generated, ref);
  return ref;
}

/** `bun run` doesn't rename symbols, so there a generated name gets a per-file counter. */
export function tempVarName<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, name: Bytes): Bytes {
  if (willUseRenamer(self)) return name;
  self.tempRefCount = (self.tempRefCount + 1) | 0;
  const s = ArenaString.newIn();
  s.writeStr(`${asUtf8(name)}$${self.tempRefCount}`)!;
  return bytesNear(s.intoBumpStr());
}

export function generateTempVar<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, name: Bytes): AstRef {
  "use inline";
  const name2 = tempVarName(self, name);
  const ref_ = newSymbol(self, AstSymbolKind.Other, name2);
  declareTempVar(self, ref_);
  return ref_;
}

/** Nested scopes are renamed from `Scope.generated`, a file's top level from `Part.declaredSymbols`. */
export function declareTempVar<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, ref_: AstRef): void {
  let scope = self.currentScope;
  // A parameter default has no statement list; its `var` goes outside the function.
  while (
    !storeRefAsPtr<Pinned<Scope>>(scope)!.kindStopsHoisting() ||
    storeRefAsPtr<Pinned<Scope>>(scope)!.kind === AstScopeKind.FunctionArgs
  ) {
    scope = storeRefAsPtr<Pinned<Scope>>(scope)!.parent!;
  }
  vecAppend<AstRef>(storeRefAsPtr<Pinned<Scope>>(scope)!.generated, ref_);
  self.declaredSymbols.append(new DeclaredSymbol(ref_, storeRefEq(scope, self.moduleScope)));
}

export function shouldLowerUsingDeclarations<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, stmts: Lasting<Stmt[]>): boolean {
  // TODO: We do not support lowering await, but when we do this needs to point to that var
  // Check feature flags first, then iterate statements.
  if (!self.options.features.lowerUsing) return false;
  for (const stmt of stmts) {
    const data = stmt.data;
    if (data.kind === AstStmtDataKind.SLocal) {
      const local = data.value;
      // Need to re-check lower_using for the k_using case in case lower_await is true
      if (
        (storeRefAsPtr<Pinned<Local>>(local)!.kind === AstSKind.KUsing && self.options.features.lowerUsing) ||
        storeRefAsPtr<Pinned<Local>>(local)!.kind === AstSKind.KAwaitUsing
      )
        return true;
    }
  }
  return false;
}

const P_IMPORT_META_HOT_ACCEPT_ERR_FalseFalse: Bytes = bytesOf(
  "Dependencies to `import.meta.hot.accept` must be statically analyzable module specifiers matching direct imports.",
);

/**
 * The signatures for `import.meta.hot.accept` are:
 * `accept()`                   - self accept
 * `accept(Function)`           - self accept
 * `accept(string, Function)`   - accepting another module
 * `accept(string[], Function)` - accepting multiple modules
 *
 * The strings that can be passed in the first argument must be module
 * specifiers that were imported. We enforce that they line up exactly
 * with ones that were imported, so that it can share an import record.
 *
 * This function replaces all specifier strings with `e_special.resolved_specifier_string`
 */
export function handleImportMetaHotAcceptCall<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, call: Pinned<Call>): void {
  if (vecLenU32(call.args) === 0) return;
  // match `data` by value (it is `Copy`) so the `StoreRef<_>`
  // payloads bind owned + `mut`, letting `toUtf8` mutate the EString in
  // place and `arr.items.sliceMut()` write through `DerefMut` into the
  // underlying arena slots.
  const data = vecAt(call.args, 0).data;
  if (data.kind === AstExprDataKind.EString) {
    const str_ = data.value;
    const loc = vecAt(call.args, 0).loc;
    const d = rewriteImportMetaHotAcceptString(self, storeRefAsPtr<Pinned<EString>>(str_)!, loc);
    if (d === null) return;
    call.args.room[0] = call.args.room[0].withData(d);
  } else if (data.kind === AstExprDataKind.EArray) {
    const arr = data.value;
    const all = vecSliceMut(storeRefAsPtr<EArray>(arr)!.items);
    for (let i = 0; i < all.length; i++) {
      const data = all[i].data;
      if (data.kind !== AstExprDataKind.EString) {
        pLog(self).addError(self.source, all[i].loc, P_IMPORT_META_HOT_ACCEPT_ERR_FalseFalse);
        continue;
      }
      const s = data.value;
      const d = rewriteImportMetaHotAcceptString(self, storeRefAsPtr<Pinned<EString>>(s)!, all[i].loc);
      if (d === null) return;
      all[i] = all[i].withData(d);
    }
  } else {
    return;
  }
  call.target = call.target.withData({ kind: AstExprDataKind.ESpecial, value: { kind: SpecialKind.HotAcceptVisited } });
}

function rewriteImportMetaHotAcceptString<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  str_: Pinned<EString>,
  loc: Loc,
): AstExprData | null {
  str_.toUtf8();
  const specifier = str_.data;
  let importRecordIndex: usize;
  block: {
    const all = importRecordListItems(self.importRecords);
    for (let i = 0; i < all.length; i++) {
      const importRecord = all[i];
      if (isSame(specifier, importRecord.path.text)) {
        importRecordIndex = i;
        break block;
      }
    }
    pLog(self).addError(self.source, loc, P_IMPORT_META_HOT_ACCEPT_ERR_FalseFalse);
    return null;
  }
  return { kind: AstExprDataKind.ESpecial, value: { kind: SpecialKind.ResolvedSpecifierString, value: importRecordIndex } };
}

/**
 * Like react-refresh's Babel plugin: a function, or a call such as `memo()` or `forwardRef()` whose first
 * argument is a function, a component or such a call.
 */
export function makesReactComponent<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, value: Expr): boolean {
  let value2 = value;
  let isArgument: boolean = false;
  for (;;) {
    const data = value2.data;
    switch (data.kind) {
      case AstExprDataKind.EArrow:
      case AstExprDataKind.EFunction:
        return true;
      case AstExprDataKind.EIdentifier: {
        const ref_ = data.value;
        if (isArgument) {
          const name = self.symbols.room[refInnerIndex(ref_)].originalName;
          return ReactRefresh.isComponentishName(name);
        }
        break;
      }
      case AstExprDataKind.EImportIdentifier: {
        const ref_ = data.value;
        if (isArgument) {
          const name = self.symbols.room[refInnerIndex(ref_)].originalName;
          return ReactRefresh.isComponentishName(name);
        }
        break;
      }
      case AstExprDataKind.ECall: {
        const call = data.value;
        const data2 = storeRefAsPtr<Pinned<Call>>(call)!.target.data;
        if (
          data2.kind === AstExprDataKind.EIdentifier ||
          data2.kind === AstExprDataKind.EImportIdentifier ||
          data2.kind === AstExprDataKind.EDot
        ) {
          const all = vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<Pinned<Call>>(call)!.args);
          if (all.length === 0) return false;
          const first = all[0];
          value2 = first;
          isArgument = true;
          continue;
        }
        break;
      }
    }
    return false;
  }
}

export function handleReactRefreshRegister<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  stmts: Pinned<Vec<Stmt>>,
  originalName: Bytes,
  ref: AstRef,
  exportKind: ReactRefreshExportKind,
): void {
  "use inline";
  if (ReactRefresh.isComponentishName(originalName)) emitReactRefreshRegister(self, stmts, originalName, ref, exportKind);
}

export function emitReactRefreshRegister<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  stmts: Pinned<Vec<Stmt>>,
  originalName: Bytes,
  ref: AstRef,
  exportKind: ReactRefreshExportKind,
): void {
  // $RefreshReg$(component, "file.ts:Original Name")
  const loc = LOC_EMPTY;
  const label = allocSliceCopy2(
    immutableConcat([
      self.source.path.pretty,
      letters(":"),
      exportKind === ReactRefreshExportKind.Named ? originalName : letters("default"),
    ]),
  );
  const labelExpr = newExpr(self, pinned(EString.init(label)), loc, ownIntoDataStore);
  const target = Expr.initIdentifier(self.reactRefresh.registerRef, loc);
  const args = pinned(vecFromSlice([Expr.initIdentifier(ref, loc), labelExpr]));
  const call = newExpr(
    self,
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
    loc,
    ownIntoDataStore,
  );
  stmts.push(pS(self, pinned(new SExpr(call, false)), loc));
  recordUsage(self, ref);
  self.reactRefresh.registerUsed = true;
}

export function wrapValueForServerComponentReference<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  val: Expr,
  originalName: Bytes,
): Expr {
  if (self.options.features.serverComponents === ServerComponentsMode.WrapExportsForServerReference) {
    TODO_PANIC[0] = 1;
    unreachable();
  }
  // Dev server only (`ParseTask` rejects production), where the source path is the module id.
  const modulePath = newExpr(self, pinned(EString.init(self.source.path.pretty)), LOC_EMPTY, ownIntoDataStore);
  // registerClientReference(
  //   Comp,
  //   "src/filepath.tsx",
  //   "Comp"
  // );
  const nameExpr = newExpr(self, pinned(EString.init(originalName)), LOC_EMPTY, ownIntoDataStore);
  const target = Expr.initIdentifier(self.serverComponentsWrapRef, LOC_EMPTY);
  const args = pinned(vecFromSlice([val, modulePath, nameExpr]));
  return newExpr(
    self,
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
    LOC_EMPTY,
    ownIntoDataStore,
  );
}

export function handleReactRefreshHookCall<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  hookCall: Pinned<Call>,
  originalName: Bytes,
): void {
  // `ReactRefresh.hook_ctx_mut` centralises the
  // raw-pointer deref and returns a borrow detached from `self` (the
  // storage is on a caller stack frame), so we can call other `&mut self`
  // methods (generate_temp_ref_with_scope, declared_symbols.append) while
  // holding it.
  // not in a function, ignore this hook call.
  const p = self.reactRefresh.hookCtxStorage;
  if (p === null) return;
  // if this function has no hooks recorded, initialize a hook context
  // every function visit provides stack storage, which it will inspect at visit finish.
  if (p.value === null) {
    self.reactRefresh.signatureUsed = true;
    // `var _s = $RefreshSig$()` goes in the statement list around this
    // function, so the name lives where a `var` there hoists to.
    let scope = self.currentScope;
    while (storeRefAsPtr<Pinned<Scope>>(scope)!.kind !== AstScopeKind.FunctionBody) {
      const p = storeRefAsPtr<Pinned<Scope>>(scope)!.parent;
      if (p === null) break;
      scope = p;
    }
    // Out of this function: its body, then its arguments.
    for (let i = 0; i < 2; i++) {
      const p = storeRefAsPtr<Pinned<Scope>>(scope)!.parent;
      if (p !== null) scope = p;
    }
    while (
      !storeRefAsPtr<Pinned<Scope>>(scope)!.kindStopsHoisting() ||
      storeRefAsPtr<Pinned<Scope>>(scope)!.kind === AstScopeKind.FunctionArgs
    ) {
      const p = storeRefAsPtr<Pinned<Scope>>(scope)!.parent;
      if (p === null) break;
      scope = p;
    }
    const signatureCb = generateTempRefWithScope(self, letters("_s"), scope);
    p.value = new HookContext(
      Wyhash.init(0n).moved(),
      signatureCb,
      ArrayHashMap.default2<AstRef, Expr, AutoContext, typeof AutoContext>(AutoContext),
    );
    // The file's top level is renamed from `Part.declaredSymbols`.
    self.declaredSymbols.append(new DeclaredSymbol(signatureCb, true));
  }
  const ctx = p.value;
  ctx.hasher.update(originalName);
  const builtInHook = builtInHookFromBytes(originalName);
  if (builtInHook !== null) {
    block: {
      let argIndex: usize;
      if (builtInHook === BuiltInHook.useState) {
        // useState first argument is initial state.
        argIndex = 0;
      } else if (builtInHook === BuiltInHook.useReducer) {
        // useReducer second argument is initial state.
        argIndex = 1;
      } else {
        break block;
      }
      if (vecLenU32(hookCall.args) <= argIndex) break block;
      const arg = vecSlice<Vec<Expr>, Expr>(hookCall.args)[argIndex];
      dataWriteToHasher(arg.data, ctx.hasher, self.symbols.all());
    }
  } else {
    const data = hookCall.target.data;
    switch (data.kind) {
      case AstExprDataKind.EIdentifier: {
        const id = data.value;
        const gop = pinned(ctx.userHooks.getOrPutVec(id, Expr, autoContextHash_AstRef, autoContextEql_AstRef));
        if (!gop.foundExisting) aim<Expr>(gop.valuePtr, new Expr(LOC_EMPTY, { kind: AstExprDataKind.EIdentifier, value: id }));
        break;
      }
      case AstExprDataKind.EImportIdentifier: {
        const id = data.value;
        const gop = pinned(ctx.userHooks.getOrPutVec(id, Expr, autoContextHash_AstRef, autoContextEql_AstRef));
        if (!gop.foundExisting) aim<Expr>(gop.valuePtr, new Expr(LOC_EMPTY, { kind: AstExprDataKind.EImportIdentifier, value: id }));
        break;
      }
      case AstExprDataKind.ECommonjsExportIdentifier: {
        const id = data.value;
        const gop = pinned(ctx.userHooks.getOrPutVec(id, Expr, autoContextHash_AstRef, autoContextEql_AstRef));
        if (!gop.foundExisting) {
          aim<Expr>(gop.valuePtr, new Expr(LOC_EMPTY, { kind: AstExprDataKind.ECommonjsExportIdentifier, value: id }));
        }
        break;
      }
    }
  }
  ctx.hasher.update(letters("\u0000"));
  self.reactRefresh.lastHookSeen = hookCall;
}

export function handleReactRefreshPostVisitFunctionBody<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  stmts: Pinned<Vec<Stmt>>,
  hook: Pinned<HookContext>,
): void {
  // We need to prepend `_s();` as a statement, after the directive prologue.
  const at = leadingDirectiveCount(stmts.all());
  if (stmts.length === stmts.capacity()) {
    // If the ArrayList does not have enough capacity, it is
    // re-allocated entirely to fit. Only one slot of new capacity
    // is used since we know this statement list is not going to be
    // appended to afterwards; This function is a post-visit handler.
    const newStmts = pinned(roomy<Stmt>(stmts.length + 1));
    newStmts.add(subarray(stmts.room, 0, at));
    // placeholder, overwritten below
    newStmts.push(Stmt.empty());
    newStmts.add(subarray(stmts.room, at, stmts.length));
    stmts.become(newStmts);
  } else {
    // The array has enough capacity, so there is no possibility of
    // allocation failure. We just move all of the statements over
    // by one, and increase the length using `addOneAssumeCapacity`
    stmts.push(Stmt.empty());
    const len = stmts.length;
    stmts.room.copyWithin(at + 1, at, len - 1);
  }
  const loc = LOC_EMPTY;
  const value = newExpr(
    self,
    pinned(
      new Call(
        /* target */ Expr.initIdentifier(hook.signatureCb, loc),
        /* args */ astAllocVec<Expr>(),
        /* optionalChain */ null,
        CallKind.AsPrinted,
        /* closeParenLoc */ LOC_EMPTY,
        /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
        /* wasJsxElement */ false,
      ),
    ),
    loc,
    ownIntoDataStore,
  );
  const prependedStmt = pS(self, pinned(new SExpr(value, false)), loc);
  stmts.room[at] = prependedStmt;
}

export function getReactRefreshHookSignalDecl<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, signalCbRef: AstRef): Stmt {
  const loc = LOC_EMPTY;
  // var s_ = $RefreshSig$();
  const binding = b(self, pinned(new AstBIdentifier(signalCbRef)), loc);
  const value: Expr | null = newExpr(
    self,
    pinned(
      new Call(
        /* target */ Expr.initIdentifier(self.reactRefresh.createSignatureRef, loc),
        /* args */ astAllocVec<Expr>(),
        /* optionalChain */ null,
        CallKind.AsPrinted,
        /* closeParenLoc */ LOC_EMPTY,
        /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
        /* wasJsxElement */ false,
      ),
    ),
    loc,
    ownIntoDataStore,
  );
  const decls = pinned(vecInitOne(pinned(new Decl(binding, value))));
  return pS(self, pinned(new Local(AstSKind.KVar, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), loc);
}

export function getReactRefreshHookSignalInit<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  ctx: Pinned<HookContext>,
  functionWithHookCalls: Expr,
): Expr {
  const loc = LOC_EMPTY;
  const final_ = ctx.hasher.final();
  const hashData = allocSliceFillDefault_U8(encodeLenFromSize(8));
  encode(hashData, bytesOf64(final_));
  const haveCustomHooks = ctx.userHooks.count() > 0;
  const haveForceArg = haveCustomHooks || self.reactRefresh.forceReset;
  const nArgs = 2 + bitOf(haveForceArg) + bitOf(haveCustomHooks);
  const args = pinned(roomy<Expr>(nArgs));
  args.push(functionWithHookCalls);
  args.push(newExpr(self, pinned(EString.init(hashData)), loc, ownIntoDataStore));
  if (haveForceArg) args.push(newExpr(self, self.reactRefresh.forceReset, loc, booleanIntoDataStore));
  if (haveCustomHooks) {
    // () => [useCustom1, useCustom2]
    const items = pinned(vecFromSlice(ctx.userHooks.getValues<Expr, Vec<Expr>, Expr>()));
    const array = newExpr(
      self,
      new EArray(
        items.moved(),
        /* commaAfterSpread */ LOC_EMPTY,
        /* isSingleLine */ false,
        /* isParenthesized */ false,
        /* wasOriginallyMacro */ false,
        /* closeBracketLoc */ LOC_EMPTY,
      ),
      loc,
      ownIntoDataStore,
    );
    const ret = pS(self, pinned(new Return(array)), loc);
    const stmts = allocSliceCopy([ret]);
    args.push(
      newExpr(
        self,
        pinned(
          new Arrow(
            /* args */ [],
            new FnBody(loc, stmts),
            /* isAsync */ false,
            /* hasRestArg */ false,
            /* preferExpr */ true,
            /* hasReactHooksSuppression */ false,
          ),
        ),
        loc,
        ownIntoDataStore,
      ),
    );
  }
  // _s(func, "<hash>", force, () => [useCustom])
  const target = Expr.initIdentifier(ctx.signatureCb, loc);
  const args2 = pinned(vecFromSlice(args.all()));
  return newExpr(
    self,
    pinned(
      new Call(
        target,
        args2.moved(),
        /* optionalChain */ null,
        CallKind.AsPrinted,
        /* closeParenLoc */ LOC_EMPTY,
        /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
        /* wasJsxElement */ false,
      ),
    ),
    loc,
    ownIntoDataStore,
  );
}

export function toAst<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  parts: Pinned<Vec<Pinned<Part>>>,
  exportsKind: ExportsKind,
  wrapMode: WrapMode,
  hashbang: Bytes,
  directives: Lasting<Stmt[]>,
): Pinned<Ast> {
  // if (p.options.tree_shaking and p.options.features.trim_unused_imports) {
  //     p.treeShake(&parts, false);
  // }
  const bundling = self.options.bundle;
  // When bundling with HMR, we need every module to be just a
  // single part, as we later wrap each module into a function,
  // which requires a single part. Otherwise, you'll end up with
  // multiple instances of a module, each with different parts of
  // the file. That is also why tree-shaking is disabled.
  if (self.options.features.hotModuleReloading) {
    // `split_last_mut` keeps the head slice and tail part as
    // disjoint borrows; `finalize()` takes only the head prefix so the
    // two `&mut` regions stay disjoint (Stacked-Borrows-clean).
    if (parts.length === 0) unreachable();
    const to = parts.length - 1;
    const lastPart = parts.room[parts.length - 1];
    const headParts = subarray(parts.room, 0, to);
    const hmrTransformCtx = pinned(
      new ConvertESMExportsForHmr(
        lastPart,
        /* isInNodeModules */ self.source.path.isNodeModule(),
        /* importsSeen */ StringArrayHashMap.default2(),
        /* exportStarProps */ new Vec<Pinned<AstGProperty>>(),
        /* exportProps */ new Vec<Pinned<AstGProperty>>(),
        new Vec<Stmt>(),
      ),
    );
    // get a estimate on how many statements there are going to be
    let count: usize = 0;
    for (const part of headParts) count += part.stmts.length;
    count += hmrTransformCtx.lastPart.stmts.length;
    hmrTransformCtx.stmts.reserve(count + 2);
    for (const part of headParts) {
      // Bake does not care about 'import =', as it handles it on it's own
      pinned(ImportScanner.scan(self, part.stmts, wrapMode !== WrapMode.None, hmrTransformCtx, true));
    }
    // Re-run for the last part.
    const lastStmts = hmrTransformCtx.lastPart.stmts;
    pinned(ImportScanner.scan(self, lastStmts, wrapMode !== WrapMode.None, hmrTransformCtx, true));
    hmrTransformCtx.finalize(self, headParts);
  } else {
    // Handle import paths after the whole file has been visited because we need
    // symbol usage counts to be able to remove unused type-only imports in
    // TypeScript code.
    // leave the first part in there for namespace export when bundling
    const begin2 = bitOf(bundling);
    let partsEnd: usize = begin2;
    const slots = parts.all();
    // Potentially remove some statements, then the parts that have none left
    const end = slots.length;
    for (let idx = begin2; idx < end; idx++) {
      const before = subarray(slots, 0, idx);
      const rest = subarray(slots, idx);
      const part = rest[0];
      self.importRecordsForCurrentPart.length = 0;
      self.declaredSymbols.clearRetainingCapacity();
      part.stmts = pinned(ImportScanner.scan(self, part.stmts, wrapMode !== WrapMode.None, null, false)).stmts;
      if (part.stmts.length === 0) continue;
      // The eval'd code may reference any top-level symbol.
      if (moduleScope(self).containsDirectEval && part.declaredSymbols.len() > 0) part.canBeRemovedIfUnused = false;
      if (part.declaredSymbols.len() === 0) part.declaredSymbols.become(self.declaredSymbols.clone());
      else part.declaredSymbols.appendList(self.declaredSymbols);
      if (part.importRecordIndices.length === 0) {
        part.importRecordIndices.become(vecFromArenaSlice<u32>(self.importRecordsForCurrentPart.all()));
      } else {
        vecAppendSlice<u32>(part.importRecordIndices, self.importRecordsForCurrentPart.all());
      }
      if (partsEnd < before.length) {
        const removed = before[partsEnd];
        removed.swapWith(part);
      }
      partsEnd++;
    }
    parts.truncate(partsEnd);
    // Do a second pass for exported items now that imported items are filled out.
    // This isn't done for HMR because it already deletes all `.sExportClause`s
    for (const part of parts.all()) {
      for (const stmt of part.stmts) {
        const data = stmt.data;
        if (data.kind === AstStmtDataKind.SExportClause) {
          const clause = data.value;
          for (const item of storeRefAsPtr<Pinned<ExportClause>>(clause)!.items) {
            const import_ = self.namedImports.getPtrMut(item.name.ref_, refHash, refEq);
            if (import_ !== null) import_.isExported = true;
          }
        }
      }
    }
  }
  registerDynamicImportItems(self);
  // A direct eval at module scope can assign every top-level variable and
  // reach every top-level name. Nested scopes are pinned in `popScope`;
  // the module scope never pops. When the bundler wraps this file in a
  // CommonJS closure those names stay private to it, so pin them too. A
  // flat ESM file's top-level names share the chunk's scope with other
  // files', so they stay renameable (as in esbuild) and eval may not see
  // them. Import bindings are left out: the linker merges them into the
  // exporting file's symbol, which would pin that name in every chunk
  // that references it.
  if (moduleScope(self).containsDirectEval) {
    const pin = bundling && exportsKind === ExportsKind.Cjs;
    let iterator = membersIter(storeRefAsPtr<Pinned<Scope>>(self.moduleScope)!.members);
    for (;;) {
      const ref = new Ref<MembersIter>(iterator);
      const result = membersIterNext(ref);
      iterator = ref.value;
      if (result === null) break;
      const member = result[1];
      const kind = self.symbols.room[refInnerIndex(member.ref_)].kind;
      if (kind === AstSymbolKind.Import) continue;
      if ((kind as AstSymbolKind) !== AstSymbolKind.Unbound) recordAssignment(self, member.ref_);
      if (pin) self.symbols.room[refInnerIndex(member.ref_)].setMustNotBeRenamed(true);
    }
  }
  if (self.options.features.listsLoads && !self.options.features.removeCjsModuleWrapper) {
    const isWrapped = wrapMode === WrapMode.BunCommonjs;
    const depth = isWrapped && self.options.features.defersRequires ? deferRequires(self, parts.all()) : 0;
    const comment = commentOnLoads(self, (depth + bitOf(isWrapped)) >>> 0);
    const stmts = allocSliceCopy([comment]);
    parts.push(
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
  if (wrapMode === WrapMode.BunCommonjs && !self.options.features.removeCjsModuleWrapper) {
    // This transforms the user's code into.
    //
    //   (function (exports, require, module, __filename, __dirname) {
    //      ...
    //   })
    //
    //  which is then called in `evaluateCommonJSModuleOnce`
    const args = allocSliceFillDefault2<Pinned<Arg>>(5 + bitOf(self.hasImportMeta), Arg.default);
    const binding = b(self, pinned(new AstBIdentifier(self.exportsRef)), LOC_EMPTY);
    args[0] = new Arg(/* tsDecorators */ [], binding, /* default_ */ null, /* isTypescriptCtorField */ false, { kind: MetadataKind.MNone });
    const binding2 = b(self, pinned(new AstBIdentifier(self.requireRef)), LOC_EMPTY);
    args[1] = new Arg(/* tsDecorators */ [], binding2, /* default_ */ null, /* isTypescriptCtorField */ false, {
      kind: MetadataKind.MNone,
    });
    const binding3 = b(self, pinned(new AstBIdentifier(self.moduleRef)), LOC_EMPTY);
    args[2] = new Arg(/* tsDecorators */ [], binding3, /* default_ */ null, /* isTypescriptCtorField */ false, {
      kind: MetadataKind.MNone,
    });
    const binding4 = b(self, pinned(new AstBIdentifier(self.filenameRef)), LOC_EMPTY);
    args[3] = new Arg(/* tsDecorators */ [], binding4, /* default_ */ null, /* isTypescriptCtorField */ false, {
      kind: MetadataKind.MNone,
    });
    const binding5 = b(self, pinned(new AstBIdentifier(self.dirnameRef)), LOC_EMPTY);
    args[4] = new Arg(/* tsDecorators */ [], binding5, /* default_ */ null, /* isTypescriptCtorField */ false, {
      kind: MetadataKind.MNone,
    });
    if (self.hasImportMeta) {
      self.importMetaRef = newSymbol(self, AstSymbolKind.Other, letters("$Bun_import_meta"));
      const binding = b(self, pinned(new AstBIdentifier(self.importMetaRef)), LOC_EMPTY);
      args[5] = new Arg(/* tsDecorators */ [], binding, /* default_ */ null, /* isTypescriptCtorField */ false, {
        kind: MetadataKind.MNone,
      });
    }
    // The prologue of the file is the prologue of the wrapper function.
    let totalStmtsCount: usize = directives.length;
    for (const part of parts.all()) totalStmtsCount += part.stmts.length;
    // Stmt is not Default; fill with `Stmt.empty()`.
    const stmtsToCopy = allocSliceFillWith(totalStmtsCount, given => Stmt.empty());
    let remainingStmts = stmtsToCopy;
    copyOver(remainingStmts, 0, directives);
    remainingStmts = subarray(remainingStmts, directives.length);
    directives = [];
    for (const part of parts.all()) {
      const src = part.stmts;
      copyOver(remainingStmts, 0, src);
      remainingStmts = subarray(remainingStmts, src.length);
    }
    const wrapper = newExpr(
      self,
      pinned(
        new EFunction(
          new Fn(
            /* name */ null,
            /* openParensLoc */ LOC_EMPTY,
            args,
            new FnBody(LOC_EMPTY, stmtsToCopy),
            /* argumentsRef */ REF_NONE,
            /* flags */ FUNCTION_NONE,
            /* returnTsMetadata */ { kind: MetadataKind.MNone },
          ),
        ),
      ),
      LOC_EMPTY,
      ownIntoDataStore,
    );
    const topLevelStmts = allocSliceCopy([pS(self, pinned(new SExpr(wrapper, false)), LOC_EMPTY)]);
    // BumpVec has no `set_len`-on-grow path; ensure at least one slot then truncate.
    if (parts.length === 0) parts.push(Part.default());
    parts.truncate(1);
    parts.room[0].stmts = topLevelStmts;
  }
  // REPL mode transforms
  if (self.options.replMode) {
    // `applyReplTransforms` is declared in ast::repl_transforms as an
    // `impl P` mixin.
    if (applyReplTransforms(self, parts, directives)) directives = [];
  }
  const topLevelSymbolsToParts = pinned(ArrayHashMap.default2<AstRef, Pinned<Vec<u32>>, AutoContext, typeof AutoContext>(AutoContext));
  if (self.options.bundle) {
    // Each part tracks the other parts it depends on within this file
    // closure captures (top_level, symbols) via the `ctx` arg of
    // `forEachTopLevelSymbol`, since the iterator borrows `parts` while the
    // closure mutates `topLevelSymbolsToParts` (disjoint from `this.symbols`).
    const all = parts.all();
    for (let partIndex = 0; partIndex < all.length; partIndex++) {
      const part = all[partIndex];
      const ctx = pinned(new Ctx(topLevelSymbolsToParts, self.symbols.all(), partIndex >>> 0));
      DeclaredSymbol.forEachTopLevelSymbol(part.declaredSymbols, ctx, (ctx2, input) => {
        // If this symbol was merged, use the symbol at the end of the
        // linked list in the map. This is the case for multiple "var"
        // declarations with the same name, for example.
        const ref = followSymbols(ctx2.symbols, input);
        // Pulling in the exports of this module always pulls in the export part
        mapEntryOrInsertWith<AstRef, Pinned<Vec<u32>>>(ctx2.topLevel.entry(ref, autoContextHash_AstRef, autoContextEql_AstRef), () => {
          return astAllocVec<u32>();
        }).push(ctx2.partIndex);
      });
    }
    mapEntryOrInsertWith<AstRef, Pinned<Vec<u32>>>(
      topLevelSymbolsToParts.entry(self.exportsRef, autoContextHash_AstRef, autoContextEql_AstRef),
      () => {
        return astAllocVec<u32>();
      },
    ).push(NAMESPACE_EXPORT_PART_INDEX);
  }
  const forceCjsToEsm = self.unwrapAllRequires || exportsKind === ExportsKind.EsmWithDynamicFallbackFromCjs;
  let wrapperRef: AstRef;
  if (self.options.features.hotModuleReloading) {
    wrapperRef = self.hmrApiRef;
  } else {
    // When code splitting is enabled, always create wrapper_ref to match esbuild behavior.
    // The linker wraps every CommonJS file and may wrap a FORCE_CJS_TO_ESM file, so those need one too.
    // Otherwise, use needsWrapperRef() to optimize away unnecessary wrappers.
    if (
      self.options.bundle &&
      (self.options.codeSplitting || exportsKind === ExportsKind.Cjs || forceCjsToEsm || needsWrapperRef(self, parts.all()))
    ) {
      const buf = ArenaString.newIn();
      buf.writeStr(`require_${displayed(self.source.fmtIdentifier())}`);
      wrapperRef = newSymbol(self, AstSymbolKind.Other, bytesNear(buf.intoBumpStr()));
    } else {
      wrapperRef = REF_NONE;
    }
  }
  // ── Precompute fields whose initializers borrow `self` mutably so the
  //    Ast struct literal below has no overlapping borrows ──
  // Assign slots to symbols in nested scopes. This is some precomputation for
  // the symbol renaming pass that will happen later in the linker. It's done
  // now in the parser because we want it to be done in parallel per file and
  // we're already executing code in parallel here
  let nestedScopeSlotCounts: Lasting<u32[]>;
  if (self.options.features.minifyIdentifiers) {
    // `StoreRef` handle does not borrow `self`, so the `&mut this.symbols`
    // below does not conflict with the scope read.
    nestedScopeSlotCounts = assignNestedScopeSlots(storeRefGet<Pinned<Scope>>(self.moduleScope), self.symbols.all());
  } else {
    nestedScopeSlotCounts = [0, 0, 0, 0, 0];
  }
  const tsEnums = pinned(computeTsEnumsMap(self));
  const characterFrequency = computeCharacterFrequency(self);
  const charFreq = characterFrequency !== null ? astBox_CharFreq(characterFrequency) : null;
  const scopeUses = takeScopeUses(self);
  // Scope is not `Clone` (Vec/HashMap members), so move it out and leave
  // a default in `*self.module_scope`. `toAst` is terminal — the parser
  // does not touch `moduleScope` afterwards.
  const result = moduleScopeMut(self);
  const moduleScope2 = pinned(result.moved());
  result.become(Scope.default());
  const usesModuleRef = self.symbols.room[refInnerIndex(self.moduleRef)].useCountEstimate > 0;
  const usesExportsRef = self.symbols.room[refInnerIndex(self.exportsRef)].useCountEstimate > 0;
  const usesRequireRef = self.options.bundle
    ? !refIsEmpty(self.runtimeImports.__require) && self.symbols.room[refInnerIndex(self.runtimeImports.__require)].useCountEstimate > 0
    : self.symbols.room[refInnerIndex(self.requireRef)].useCountEstimate > 0;
  // Move the
  // parser's accumulated runtime-helper refs into the Ast so the linker /
  // printer can emit `__require`, `__toESM`, etc. Precompute `requireRef`
  // first since it reads `__require` from the same struct we're taking.
  const requireRef = refToNullable(self.runtimeImports.__require) ?? self.requireRef;
  self.runtimeImports.become(Imports.default());
  if (!self.commonjsNamedExportsDeoptimized) markCommonjsExportsThatIgnoreThis(self);
  if (self.options.features.unwrapCommonjsToEsm) useNamespaceForMethodCalls(self, parts.all());
  // Re-tag the arena-backed buffer
  // into the `Ast` and leave the parser-side slot empty — a pointer move,
  // no realloc/memcpy. `Ast.{symbols,parts,import_records}` are now
  // `ArenaVec<'a, T>` so the move is type-checked.
  const symbols = pinned(self.symbols.taken());
  const partsList = pinned(parts.taken());
  const ref = new Ref<ImportRecordList>(self.importRecords);
  const importRecords = pinned(importRecordListMoveToBabyList(ref));
  self.importRecords = ref.value;
  // PERF: box at the construction site so the ~1 KB `Ast` is written
  // straight into the heap allocation and only the thin `Box` pointer is
  // returned up the `_parse → parse → cache → transpiler` chain (see
  // `js_parser::Result` PERF NOTE).
  // TODO: cross-module constant inlining
  // const_values: self.const_values,
  // ── Remaining fields spelled out explicitly. Previously
  //    `..Default.default()` constructed a
  //    full temporary `Ast` — including a `Scope.default()` for
  //    `moduleScope` and empty `Vec`/map headers for
  //    `parts`/`symbols`/`importRecords`/`named_*` — only to drop
  //    every one of those (all are explicitly set above). Spelling
  //    the six actually-defaulted scalars avoids that temporary's
  //    construct/drop entirely. ──
  const exportsRef = self.exportsRef;
  const moduleRef = self.moduleRef;
  const vecFromSlice2 = pinned(astAllocVecFromSlice<u32>(self.exportStarImportRecords.all()));
  const approximateNewlineCount = self.lexer.approximateNewlineCount;
  const old = pinned(self.namedImports.moved());
  self.namedImports.become(ArrayHashMap.default2<AstRef, Pinned<NamedImport>, AutoContext, typeof AutoContext>(AutoContext));
  const old2 = pinned(self.namedExports.moved());
  self.namedExports.become(StringArrayHashMap.default2<NamedExport>());
  const old3 = pinned(self.dynamicImportAliases.moved());
  self.dynamicImportAliases.become(ArrayHashMap.default2<u32, DynamicImportUse, AutoContext, typeof AutoContext>(AutoContext));
  const exportKeyword = self.esmExportKeyword;
  const commonjsLiftedToEsm = forceCjsToEsm && !self.hasEsModuleSyntax;
  const { commonjsModuleExportsAssignedDeoptimized: x2, topLevelAwaitKeyword: x3 } = self;
  const old4 = pinned(self.commonjsNamedExports.moved());
  self.commonjsNamedExports.become(StringArrayHashMap.default2<Pinned<CommonJSNamedExport>>());
  return new Ast(
    approximateNewlineCount,
    /* hasLazyExport */ false,
    /* nestedScopeSlotCounts */ nestedScopeSlotCounts.slice(),
    usesExportsRef,
    usesModuleRef,
    usesRequireRef,
    /* commonjsModuleExportsAssignedDeoptimized */ x2,
    forceCjsToEsm,
    commonjsLiftedToEsm,
    exportsKind,
    exportKeyword,
    /* topLevelAwaitKeyword */ x3,
    importRecords.moved(),
    hashbang,
    directives,
    self.exportDefaultAliasOfImport,
    partsList.moved(),
    symbols.moved(),
    moduleScope2.moved(),
    charFreq,
    scopeUses,
    exportsRef,
    moduleRef,
    wrapperRef,
    requireRef,
    /* namedImports */ old.moved(),
    /* namedExports */ old2.moved(),
    /* exportStarImportRecords */ vecFromSlice2.moved(),
    /* dynamicImportAliases */ old3.moved(),
    topLevelSymbolsToParts.moved(),
    /* commonjsNamedExports */ old4.moved(),
    /* redirectImportRecordIndex */ null,
    Target.Browser,
    tsEnums.moved(),
    self.hasCommonjsExportNames,
    self.importMetaRef,
    dependsOnMoreThanSource(self),
    self.hasDeferredRequires,
  );
}

class Ctx implements Value {
  constructor(
    public topLevel: Pinned<ArrayHashMap<AstRef, Pinned<Vec<u32>>>>,
    readonly symbols: Lasting<Pinned<AstSymbol>[]>,
    readonly partIndex: u32,
  ) {}
}

function computeTsEnumsMap<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
): ArrayHashMap<AstRef, Pinned<StringHashMap<InlinedEnumValueDecoded, Vec<InlinedEnumValueDecoded>, typeof OfBytes3>>> {
  "use cold";
  // When hot module reloading is enabled, we disable enum inlining
  // to avoid making the HMR graph more complicated.
  if (self.options.features.hotModuleReloading)
    return ArrayHashMap.default2<
      AstRef,
      Pinned<StringHashMap<InlinedEnumValueDecoded, Vec<InlinedEnumValueDecoded>, typeof OfBytes3>>,
      AutoContext,
      typeof AutoContext
    >(AutoContext);
  const map = pinned(
    ArrayHashMap.default2<
      AstRef,
      Pinned<StringHashMap<InlinedEnumValueDecoded, Vec<InlinedEnumValueDecoded>, typeof OfBytes3>>,
      AutoContext,
      typeof AutoContext
    >(AutoContext),
  );
  map.ensureTotalCapacity(self.topLevelEnums.length);
  for (const ref of self.topLevelEnums.all()) {
    // Only the newest symbol of a merged `enum E {} enum E {}` is looked up. It has no link.
    if (self.symbols.room[refInnerIndex(ref)].hasLink()) continue;
    const data = self.refToTsNamespaceMember.get(ref, autoHashContextCtxHash_AstRef, autoHashContextCtxEql_AstRef);
    if (!(data !== null && data.kind === AstTsDataKind.Namespace)) unreachable();
    const namespace = data.value;
    // Must be present and a namespace for top-level enums.
    const ns = storeRefAsPtr<Pinned<StringArrayHashMap<Pinned<TSNamespaceMember>>>>(namespace)!;
    const innerMap = pinned(StringHashMap.default2<InlinedEnumValueDecoded, typeof OfBytes3>(OfBytes3));
    innerMap.ensureTotalCapacity(ns.inner.count());
    const end = ns.inner.count();
    for (let i = 0; i < end; i++) {
      const key = ns.inner.getKeys()[i];
      const val = ns.inner.getValues<Pinned<TSNamespaceMember>, Vec<Pinned<TSNamespaceMember>>, Pinned<TSNamespaceMember>>()[i];
      const data = val.data;
      if (data.kind === AstTsDataKind.EnumNumber) {
        const num = data.value;
        innerMap.putAssumeCapacity<typeof OfBytes3>(key, inlinedEnumValueEncode({ kind: InlinedEnumValueDecodedKind.Number, value: num }));
      } else if (data.kind === AstTsDataKind.EnumString) {
        const str_ = data.value;
        innerMap.putAssumeCapacity<typeof OfBytes3>(
          key,
          inlinedEnumValueEncode({ kind: InlinedEnumValueDecodedKind.String, value: storeRefAsPtr<Pinned<EString>>(str_) }),
        );
      } else {
        continue;
      }
    }
    map.putAssumeCapacity(ref, innerMap, autoContextHash_AstRef, autoContextEql_AstRef);
  }
  return map.moved();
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
function needsWrapperRef<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, parts: Lasting<Pinned<Part>[]>): boolean {
  for (const part of parts) {
    // Part.stmts is an arena-owned slice valid for 'a.
    for (const stmt of part.stmts) {
      const data = stmt.data;
      switch (data.kind) {
        case AstStmtDataKind.SFunction:
          break;
        case AstStmtDataKind.SClass: {
          const class_ = data.value;
          if (!storeRefAsPtr<Pinned<AstSClass>>(class_)!.class_.canBeMoved()) return true;
          break;
        }
        case AstStmtDataKind.SLocal: {
          const local = data.value;
          // The linker keeps a `using` declaration inside the wrapper.
          if (kindIsUsing(storeRefAsPtr<Pinned<Local>>(local)!.kind)) return true;
          if (localOriginIsCommonjsExport(storeRefAsPtr<Pinned<Local>>(local)!.origin) || self.commonjsNamedExports.inner.count() === 0) {
            for (const decl of vecSlice<Vec<Pinned<Decl>>, Pinned<Decl>>(storeRefAsPtr<Pinned<Local>>(local)!.decls)) {
              const value = decl.value;
              if (value !== null) {
                // The linker keeps a pattern inside the wrapper.
                if (value.data.kind !== AstExprDataKind.EMissing && (!value.canBeMoved() || decl.binding.data.kind !== BKind.BIdentifier))
                  return true;
              }
            }
            continue;
          }
          return true;
        }
        case AstStmtDataKind.SExportDefault:
          if (!storeRefAsPtr<Pinned<ExportDefault>>(data.value)!.canBeMoved()) return true;
          break;
        case AstStmtDataKind.SExportEquals:
          if (!storeRefAsPtr<Pinned<ExportEquals>>(data.value)!.value.canBeMoved()) return true;
          break;
        default:
          return true;
      }
    }
  }
  return false;
}

/** PERF: `P` is over 4 KiB. The literal is the tail expression, with no `Result`, so it is written in the caller's frame. */
export function init<TYPESCRIPT extends Exact<boolean>, SCAN_ONLY extends Exact<boolean>>(
  log: Log,
  source: Pinned<Source>,
  define: Pinned<Define>,
  lexer: Pinned<Lexer>,
  opts: Pinned<Options>,
  typescript: TYPESCRIPT,
  scanOnly: SCAN_ONLY,
): P<TYPESCRIPT, SCAN_ONLY> {
  // Pre-size the parser's per-file name/ref-keyed symbol maps so the
  // common case never re-hashes while it grows. Profiling the runtime
  // transpiler showed
  // `hashbrown` `make_hash` / `reserve_rehash` churn from the module
  // scope's member map and the visit-pass `symbolUses` map being created
  // at zero capacity and reserved one identifier reference at a time. A
  // `source.len() / 16` hint (≈ one symbol per 16 source bytes) covers
  // the vast majority of real files in a single allocation.
  const estimatedSymbolCount = Math.trunc(cowDeref_U8s(source.contents).length / 128) + 16;
  // ~one scope per 64 source bytes covers most files without regrowth.
  const scopeOrder = pinned(
    roomy<ScopeOrder | null>(opts.bundle ? 1 : Math.max(Math.trunc(cowDeref_U8s(source.contents).length / 512), 1)),
  );
  const base = pinned(Scope.default());
  const scopeObj = alloc<Pinned<Scope>>(
    new Scope(
      AstScopeKind.Entry,
      /* parent */ null,
      /* children */ astAllocVec<Pinned<Scope>>(),
      membersDefault(),
      /* generated */ astAllocVec<AstRef>(),
      base.visitSpan,
      /* labelRef */ REF_NONE,
      base.labelStmtIsLoop,
      base.containsDirectEval,
      base.containsWith,
      base.forbidArguments,
      base.strictMode,
      base.isAfterConstLocalPrefix,
      base.tsNamespace,
    ),
  );
  const ref = new Ref<Members>(scopeObj.members);
  membersReserve(ref, estimatedSymbolCount);
  scopeObj.members = ref.value;
  const scope = storeRefFromBump(scopeObj);
  scopeOrder.push(ScopeOrder.new(LOC_MODULE_SCOPE, storeRefAsPtr<Pinned<Scope>>(scope)));
  // Only enable during bundling, when not bundling CJS
  const commonjsNamedExportsDeoptimized = opts.bundle ? opts.outputFormat === Format.Cjs : true;
  lexer.trackComments = opts.features.minifyIdentifiers;
  const trackScopeUses = opts.bundle && !opts.features.minifyIdentifiers;
  lexer.trackReactSuppressions = reactCompilerModeIsEnabled(opts.features.reactCompiler);
  // This is so it doesn't impact runtime transpiler caching when not in use
  if (!typescript) opts.features.emitDecoratorMetadata = false;
  let unwrapAllRequires: boolean;
  block: {
    if (opts.bundle && opts.outputFormat !== Format.Cjs) {
      // `bun_paths::fs::Path<'static>` is the
      // crate-local minimal stub (no `pretty`, no `packageName()`),
      // so reuse the free `pathPackageName` body via a borrowed
      // `Path` view over the same `text`. `pretty`
      // is irrelevant once `node_modules/` is found in `text`; when
      // it isn't, the result won't match any `unwrapCommonjsPackages`
      // entry anyway. (Goes away if `bun_paths::fs::Path<'static>` is
      // ever unified with the resolver `Path`.)
      const pathView = pinned(
        new Path(/* pretty */ source.path.text, source.path.text, /* namespace */ NOTHING, /* isDisabled */ false, /* isSymlink */ false),
      );
      const pkg = pathPackageName(pathView);
      if (pkg !== null) {
        if (opts.features.shouldUnwrapRequire(pkg)) {
          if (isText(pkg, "react") || isText(pkg, "react-dom")) {
            const version = opts.packageVersion;
            if (version.length > 2 && (version[0] === ch("0") || (version[0] === ch("1") && version[1] < ch("8")))) {
              unwrapAllRequires = false;
              break block;
            }
          }
          unwrapAllRequires = true;
          break block;
        }
      }
    }
    unwrapAllRequires = false;
  }
  const fnOrArrowDataParse = pinned(FnOrArrowDataParse.default());
  if (opts.features.topLevelAwait || scanOnly) {
    fnOrArrowDataParse.allowAwait = AwaitOrYield.AllowExpr;
    fnOrArrowDataParse.isTopLevel = true;
  }
  const symbolUses = pinned(ArrayHashMap.default2<AstRef, Use, AutoContext, typeof AutoContext>(AutoContext));
  symbolUses.ensureTotalCapacity(estimatedSymbolCount);
  // JSX transform mode — was the `<J: JsxT>` const-generic parameter,
  // now a runtime field (matches `Parser.parse`'s own `if jsx.parse`
  // dispatch). Computed before the literal so it can still read `opts`.
  const jsxTransform = jsxTransformTypeFromParseFlag(opts.jsx.parse);
  // This must default to true or else parsing "in" won't work right.
  // It will fail for the case in the "in-keyword.js" file
  // overwritten below for !SCAN_ONLY
  // ─── all remaining fields default ───
  // Moved-in last so the field expressions above can still read `opts.*`.
  // The transposer recursion lives as inherent `P::maybe_transpose_if_*` methods
  // called directly (no stored `*mut P`).
  //
  // For SCAN_ONLY, the caller (Parser) moves the `ScanPassResult`'s containers in afterwards.
  const stmtExprValue = nullExprData();
  const loopBody = nullStmtData();
  const importRecords: ImportRecordList = {
    kind: ImportRecordListKind.Owned,
    value: new Vec<Pinned<ImportRecord>>(),
  };
  const stackCheck = utilInit();
  const thenCatchChain = new ThenCatchChain(nullExprData(), false, false);
  const macro_ = pinned(MacroState.init());
  const fnOrArrowDataVisit = FnOrArrowDataVisit.default();
  const symbols = pinned(roomy<Pinned<AstSymbol>>(estimatedSymbolCount));
  const all: Lasting<ScopeOrder[]> = [];
  const tsNamespace = pinned(new RecentlyVisitedTSNamespace(nullExprData(), null));
  return new P<TYPESCRIPT, SCAN_ONLY>(
    jsxTransform,
    macro_.moved(),
    /* options */ opts.moved(),
    log,
    define,
    source,
    lexer.moved(),
    /* allowIn */ true,
    /* allowPrivateIdentifiers */ false,
    /* hasTopLevelReturn */ false,
    /* latestReturnHadSemicolon */ false,
    /* hasImportMeta */ false,
    /* hasEsModuleSyntax */ false,
    /* topLevelAwaitKeyword */ RANGE_NONE,
    fnOrArrowDataParse.moved(),
    fnOrArrowDataVisit,
    WhileLoading.default(),
    /* hasDeferredRequires */ false,
    FnOnlyDataVisit.default(),
    /* allocatedNames */ new Vec<Bytes>(),
    /* latestArrowArgLoc */ LOC_EMPTY,
    /* forbidSuffixAfterAsLoc */ LOC_EMPTY,
    scope,
    /* scopesForCurrentPart */ new Vec<Pinned<Scope> | null>(),
    symbols.moved(),
    /* tsUseCounts */ new Vec<u32>(),
    /* exportsRef */ REF_NONE,
    /* requireRef */ REF_NONE,
    /* moduleRef */ REF_NONE,
    /* filenameRef */ REF_NONE,
    /* dirnameRef */ REF_NONE,
    /* importMetaRef */ REF_NONE,
    /* hmrApiRef */ REF_NONE,
    /* bundlerFeatureFlagRef */ REF_NONE,
    /* inBranchCondition */ false,
    /* hasClassicRuntimeWarned */ false,
    /* macroCallCount */ 0,
    /* hoistedRefForSloppyModeBlockFn */ HashMap.default2(OfAutoHashContext3),
    /* hasWithScope */ false,
    /* hasTopLevelFunctionMergedWithVar */ false,
    /* isFileConsideredToHaveEsmExports */ false,
    /* hasCalledRuntime */ false,
    symbolUses.moved(),
    /* partUses */ new Vec<[u64, u32]>(),
    /* partUseSlot */ new Vec<u64>(),
    /* partGeneration */ 1,
    /* declaredSymbols */ DeclaredSymbolList.default(),
    Imports.default(),
    /* importsToConvertFromRequire */ new Vec<Pinned<DeferredImportNamespace>>(),
    /* importsToConvertFromDynamicImport */ new Vec<Pinned<DeferredImportNamespace>>(),
    /* dynamicImportAliases */ ArrayHashMap.default2<u32, DynamicImportUse, AutoContext, typeof AutoContext>(AutoContext),
    /* dynamicImportNamespaceLocals */ HashMap.default2(OfAutoHashContext3),
    /* dynamicImportEscapedRecords */ HashMap.default2(OfAutoHashContext21),
    /* dynamicImportNeedsObject */ HashMap.default2(OfAutoHashContext21),
    /* dynamicImportCopiedLocals */ HashMap.default2(OfAutoHashContext3),
    /* dynamicImportDestructuredLocals */ HashMap.default2(OfAutoHashContext3),
    /* namespaceTrackedUses */ HashMap.default2(OfAutoHashContext3),
    unwrapAllRequires,
    /* commonjsNamedExports */ StringArrayHashMap.default2(),
    commonjsNamedExportsDeoptimized,
    /* commonjsModuleExportsAssignedDeoptimized */ false,
    /* moduleExportsRewriteCount */ 0,
    /* commonjsNamedExportsNeedsConversion */ 0xffffffff,
    /* hadCommonjsNamedExportsThisVisit */ false,
    /* commonjsReplacementStmts */ [],
    /* thisExprCount */ 0,
    /* parsePassSymbolUses */ null,
    /* hasCommonjsExportNames */ false,
    stackCheck,
    /* startsForParseOnly */ null,
    /* reportedStackOverflow */ false,
    /* tsInferConstraintBacktracks */ new Vec<u32>(),
    /* tsConditionalArrowAttempts */ new Vec<u32>(),
    /* shouldFoldTypescriptConstantExpressions */ false,
    /* emittedNamespaceVars */ HashMap.default2(OfAutoHashContext3),
    /* isExportedInsideNamespace */ HashMap.default2(OfAutoHashContext3),
    /* localTypeNames */ StringHashMap.default2(OfBytes3),
    /* enclosingNamespaceArgRef */ null,
    JSXImportSymbols.default(),
    ReactRefresh.default(),
    /* reactCompiler */ null,
    /* reactCompilerCandidateName */ null,
    /* reactCompilerInReactHoc */ false,
    /* reactCompilerPending */ null,
    /* reactCompilerResult */ null,
    /* reactCompilerMayReplaceBody */ false,
    /* reactCompilerOutlinedFromNested */ new Vec<Stmt>(),
    /* serverComponentsWrapRef */ REF_NONE,
    Jest.default(),
    /* importedMockApis */ HashMap.default2(OfAutoHashContext3),
    /* chaiImports */ new Vec<[Bytes, u64]>(),
    /* hasHoistedMockStmt */ false,
    ImportMetaGlobUse.None,
    /* importMetaGlobImports */ new Vec<Stmt>(),
    /* importMetaGlobEagerCalls */ new Vec<Expr>(),
    importRecords,
    /* importRecordsForCurrentPart */ new Vec<u32>(),
    /* exportStarImportRecords */ new Vec<u32>(),
    ArrayHashMap.default2<AstRef, Pinned<StringHashMap<PropertyUse, Vec<PropertyUse>, typeof OfBytes3>>, AutoContext, typeof AutoContext>(
      AutoContext,
    ),
    /* esmImportKeyword */ RANGE_NONE,
    /* esmExportKeyword */ RANGE_NONE,
    /* enclosingClassKeyword */ RANGE_NONE,
    /* importItemsForNamespace */ HashMap.default2(OfAutoHashContext3),
    /* isImportItem */ HashMap.default2(OfAutoHashContext3),
    /* exportDefaultAliasOfImport */ REF_NONE,
    ArrayHashMap.default2<AstRef, Pinned<NamedImport>, AutoContext, typeof AutoContext>(AutoContext),
    /* namedExports */ StringArrayHashMap.default2(),
    /* needsJsxImport */ false,
    /* scopesInOrder */ scopeOrder.moved(),
    /* scopeOrderToVisit */ all,
    stmtExprValue,
    /* calledBinary */ null,
    loopBody,
    scope,
    /* isControlFlowDead */ false,
    /* inDeletedExport */ false,
    /* usedByDeletedExports */ new Vec<u32>(),
    trackScopeUses,
    /* visitScopeCount */ 0,
    /* fieldInitClassBodies */ new Vec<Pinned<Scope>>(),
    new Vec<ScopeUse>(),
    /* spanUses */ new Vec<[Pinned<Scope> | null, u32]>(),
    /* isInsideSingleStmtBody */ false,
    /* isRevisitForSubstitution */ false,
    /* methodCallMustBeReplacedWithUndefined */ false,
    /* hasNonLocalExportDeclareInsideNamespace */ false,
    /* awaitTarget */ null,
    thenCatchChain,
    new Vec<TempRef>(),
    /* tempRefCount */ 0,
    /* decoratedClassNames */ new Vec<[u64, u64]>(),
    /* relocatedTopLevelVars */ new Vec<LocRef>(),
    /* afterArrowBodyLoc */ LOC_EMPTY,
    /* constValues */ ArrayHashMap.default2<AstRef, Expr, AutoContext, typeof AutoContext>(AutoContext),
    /* binaryExpressionStack */ new Records<BinaryExpressionVisitor>(),
    new Vec<Pinned<Binary>>(),
    /* refToTsNamespaceMember */ HashMap.default2(OfAutoHashContext3),
    tsNamespace.moved(),
    /* topLevelEnums */ new Vec<u64>(),
    /* scopesInOrderForEnum */ ArrayHashMap.default2<Loc, Lasting<ScopeOrder[]>, AutoContext, typeof AutoContext>(AutoContext),
    /* willWrapModuleInTryCatchForUsing */ false,
    /* nearestStmtList */ null,
    /* decoratorClassName */ null,
    scanOnly,
    typescript,
  );
}

export class LowerUsingDeclarationsContext implements Value {
  constructor(
    public firstUsingLoc: Loc,
    readonly stackRef: AstRef,
    public hasAwaitUsing: boolean,
  ) {}

  static init<T_ extends boolean>(p: P<T_, false>): LowerUsingDeclarationsContext {
    "use inline";
    return new LowerUsingDeclarationsContext(LOC_EMPTY, generateTempRef(p, letters("__stack")), false);
  }

  scanStmts<T_ extends boolean>(this: Pinned<LowerUsingDeclarationsContext>, p: P<T_, false>, stmts: Lasting<Stmt[]>): void {
    for (let i = 0; i < stmts.length; i++) {
      // Match the `StoreRef` by value (Copy ptr)
      // so DerefMut writes through to the arena slot.
      const stmtLoc = stmts[i].loc;
      const data = stmts[i].data;
      if (data.kind !== AstStmtDataKind.SLocal) continue;
      const local = data.value;
      if (!kindIsUsing(storeRefAsPtr<Pinned<Local>>(local)!.kind)) continue;
      if (locIsEmpty(this.firstUsingLoc)) this.firstUsingLoc = stmtLoc;
      if (storeRefAsPtr<Pinned<Local>>(local)!.kind === AstSKind.KAwaitUsing) this.hasAwaitUsing = true;
      const localKind = storeRefAsPtr<Pinned<Local>>(local)!.kind;
      for (const decl of vecSliceMut(storeRefAsPtr<Pinned<Local>>(local)!.decls)) {
        const declValue = decl.value;
        if (declValue !== null) {
          const valueLoc = decl.value!.loc;
          recordUsage(p, this.stackRef);
          // 1. always pass this param for hopefully better jit performance
          // 2. pass 1 or 0 to be shorter than `true` or `false`
          const args = allocSliceCopy([
            newExpr(p, this.stackRef, stmtLoc, identifierIntoDataStore),
            decl.value!,
            newExpr(p, newNumber(localKind === AstSKind.KAwaitUsing ? 1 : 0), stmtLoc, numberIntoDataStore),
          ]);
          decl.value = callRuntime(p, valueLoc, letters("__using"), pinned(vecFromArenaSlice(args)));
        }
      }
      if (p.willWrapModuleInTryCatchForUsing && currentScope(p).kind === AstScopeKind.Entry) {
        storeRefAsPtr<Pinned<Local>>(local)!.kind = AstSKind.KVar as AstSKind;
      } else {
        storeRefAsPtr<Pinned<Local>>(local)!.kind = AstSKind.KConst as AstSKind;
      }
    }
  }

  finalize<T_ extends boolean>(
    this: Pinned<LowerUsingDeclarationsContext>,
    p: P<T_, false>,
    stmts: Lasting<Stmt[]>,
    shouldHoistFns: boolean,
  ): Vec<Stmt> {
    const result = pinned(new Vec<Stmt>());
    const exports = pinned(new Vec<Pinned<ClauseItem>>());
    let end: u32 = 0;
    const stmtsEnd = stmts.length;
    for (let i = 0; i < stmtsEnd; i++) {
      const stmt = stmts[i];
      const data = stmt.data;
      switch (data.kind) {
        case AstStmtDataKind.SDirective:
        case AstStmtDataKind.SImport:
        case AstStmtDataKind.SExportFrom:
        case AstStmtDataKind.SExportStar:
          // These can't go in a try/catch block
          result.push(stmt);
          continue;
        case AstStmtDataKind.SClass: {
          const c = data.value;
          // An exported class leaves the try block unless it has static blocks or computed keys.
          const runsCode =
            storeRefAsPtr<Pinned<AstSClass>>(c)!.isExport &&
            storeRefAsPtr<Pinned<AstSClass>>(c)!.class_.properties.some(
              x => x.kind === PropertyKind.ClassStaticBlock || (x.flags & (1 << AstProperty.IsComputed)) !== 0,
            );
          if (storeRefAsPtr<Pinned<AstSClass>>(c)!.isExport && !runsCode) {
            result.push(stmt);
            continue;
          }
          if (storeRefAsPtr<Pinned<AstSClass>>(c)!.isExport) {
            const name = storeRefAsPtr<Pinned<AstSClass>>(c)!.class_.className!;
            exports.push(
              new ClauseItem(
                /* alias */ p.symbols.room[refInnerIndex(name.ref_)].originalName,
                name.loc,
                new LocRef(name.loc, name.ref_),
                /* originalName */ emptyArenaStr(),
              ),
            );
            const class_ = storeRefAsPtr<Pinned<AstSClass>>(c)!;
            const class_2 = pinned(class_.class_.moved());
            class_.class_.become(AstGClass.default());
            const value = newExpr(p, class_2, stmt.loc, ownIntoDataStore);
            const binding = b(p, pinned(new AstBIdentifier(name.ref_)), name.loc);
            const decls = pinned(vecInitOne(pinned(new Decl(binding, value))));
            const next = pS(p, pinned(new Local(AstSKind.KVar, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), stmt.loc);
            stmts[end] = next;
            end = (end + 1) >>> 0;
            // this prevents re-exporting default since we already have it as an .s_export_clause
            continue;
          }
          break;
        }
        case AstStmtDataKind.SExportDefault:
          continue;
        case AstStmtDataKind.SExportClause: {
          const data2 = data.value;
          // Merge export clauses together.
          for (const item of storeRefAsPtr<Pinned<ExportClause>>(data2)!.items) exports.push(item.copy());
          continue;
        }
        case AstStmtDataKind.SFunction:
          if (shouldHoistFns) {
            // Hoist function declarations for cross-file ESM references
            result.push(stmt);
            continue;
          }
          break;
        case AstStmtDataKind.SLocal: {
          const local = data.value;
          // If any of these are exported, turn it into a "var" and add export clauses
          if (storeRefAsPtr<Pinned<Local>>(local)!.isExport) {
            storeRefAsPtr<Pinned<Local>>(local)!.isExport = false;
            // Writing `local.kind` inside the decls loop would alias through
            // StoreRef DerefMut; hoist the kind write below.
            let anyIdent: boolean = false;
            for (const decl of vecSlice<Vec<Pinned<Decl>>, Pinned<Decl>>(storeRefAsPtr<Pinned<Local>>(local)!.decls)) {
              const data = decl.binding.data;
              if (data.kind === BKind.BIdentifier) {
                const identifier = data.value;
                const idRef = storeRefAsPtr<Pinned<AstBIdentifier>>(identifier)!.ref;
                exports.push(
                  new ClauseItem(
                    /* alias */ p.symbols.room[refInnerIndex(idRef)].originalName,
                    decl.binding.loc,
                    /* name */ new LocRef(decl.binding.loc, idRef),
                    /* originalName */ emptyArenaStr(),
                  ),
                );
                anyIdent = true;
              }
            }
            if (anyIdent) storeRefAsPtr<Pinned<Local>>(local)!.kind = AstSKind.KVar as AstSKind;
          }
          break;
        }
      }
      stmts[end] = stmt;
      end = (end + 1) >>> 0;
    }
    const nonExportedStatements = subarray(stmts, 0, end);
    const caughtRef = generateTempRef(p, letters("_catch"));
    const errRef = generateTempRef(p, letters("_err"));
    const hasErrRef = generateTempRef(p, letters("_hasErr"));
    const all: Lasting<u64[]> = [this.stackRef, caughtRef, errRef, hasErrRef];
    for (const ref_ of all) declareTempVar(p, ref_);
    const loc = this.firstUsingLoc;
    recordUsage(p, this.stackRef);
    recordUsage(p, errRef);
    recordUsage(p, hasErrRef);
    const args = allocSliceCopy([
      newExpr(p, this.stackRef, loc, identifierIntoDataStore),
      newExpr(p, errRef, loc, identifierIntoDataStore),
      newExpr(p, hasErrRef, loc, identifierIntoDataStore),
    ]);
    const callDispose = callRuntime(p, loc, letters("__callDispose"), pinned(vecFromArenaSlice(args)));
    let stmts2: Lasting<Stmt[]>;
    if (this.hasAwaitUsing) {
      const promiseRef = generateTempRef(p, letters("_promise"));
      declareTempVar(p, promiseRef);
      const promiseRefExpr = newExpr(p, promiseRef, loc, identifierIntoDataStore);
      const awaitExpr = newExpr(p, pinned(new Await(promiseRefExpr)), loc, ownIntoDataStore);
      recordUsage(p, promiseRef);
      // var promise = __callDispose(stack, error, hasError);
      const promiseBinding = b(p, pinned(new AstBIdentifier(promiseRef)), loc);
      const decls = pinned(vecInitOne(pinned(new Decl(promiseBinding, callDispose))));
      const stmt = pS(p, pinned(new Local(AstSKind.KVar, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), loc);
      // The "await" must not happen if an error was thrown before the
      // "await using", so we conditionally await here:
      //
      //   var promise = __callDispose(stack, error, hasError);
      //   promise && await promise;
      //
      const condAwait = newExpr(p, pinned(new Binary(promiseRefExpr, awaitExpr, Code.BinLogicalAnd)), loc, ownIntoDataStore);
      const stmt2 = pS(p, pinned(new SExpr(condAwait, false)), loc);
      stmts2 = allocSliceCopy([stmt, stmt2]);
    } else {
      const callDisposeLoc = callDispose.loc;
      stmts2 = allocSliceCopy([pS(p, pinned(new SExpr(callDispose, false)), callDisposeLoc)]);
    }
    const finallyStmts = stmts2 as Lasting<Stmt[]>;
    // Wrap everything in a try/catch/finally block
    recordUsage(p, caughtRef);
    result.reserve(2 + bitOf(exports.length !== 0));
    const stackBinding = b(p, pinned(new AstBIdentifier(this.stackRef)), loc);
    const stackInit = newExpr(p, EArray.default(), loc, ownIntoDataStore);
    const decls = pinned(vecInitOne(pinned(new Decl(stackBinding, stackInit))));
    result.push(pS(p, pinned(new Local(AstSKind.KLet, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), loc));
    const catchBinding = b(p, pinned(new AstBIdentifier(caughtRef)), loc);
    const errBinding = b(p, pinned(new AstBIdentifier(errRef)), loc);
    const errValue = newExpr(p, caughtRef, loc, identifierIntoDataStore);
    const hasErrBinding = b(p, pinned(new AstBIdentifier(hasErrRef)), loc);
    const hasErrValue = newExpr(p, newNumber(1), loc, numberIntoDataStore);
    const decls2 = pinned(astAllocVec<Pinned<Decl>>());
    vecAppend2(decls2, pinned(new Decl(errBinding, errValue)));
    vecAppend2(decls2, pinned(new Decl(hasErrBinding, hasErrValue)));
    const stmt = pS(p, pinned(new Local(AstSKind.KVar, decls2.moved(), /* isExport */ false, LocalOrigin.Normal)), loc);
    const catchBody = allocSliceCopy([stmt]);
    result.push(
      pS(
        p,
        pinned(
          new Try(loc, /* body */ nonExportedStatements, new Catch(loc, catchBinding, catchBody, loc), new Finally(loc, finallyStmts, loc)),
        ),
        loc,
      ),
    );
    if (exports.length !== 0) result.push(pS(p, pinned(new ExportClause(babyVecIntoBumpSliceMut(exports), false)), loc));
    return result.moved();
  }
}

function nullExprData(): AstExprData {
  return { kind: AstExprDataKind.EMissing, value: new AstEMissing() };
}

function nullStmtData(): AstStmtData {
  return { kind: AstStmtDataKind.SEmpty, value: new SEmpty() };
}

function nullValueExpr(): AstExprData {
  return { kind: AstExprDataKind.ENull, value: new Null() };
}

/**
 * `require()` of an ES module returns a copy of the namespace with
 * `__esModule` set, and reads `default` off `module.exports`: neither name is
 * the export the linker would bind.
 */
export function isRequireMarker(record: Pinned<ImportRecord>, name: Bytes): boolean {
  "use inline";
  return record.kind === ImportKind.Require && (isText(name, "default") || isText(name, "__esModule"));
}

/**
 * The property walk of `tryTrackDynamicImportDestructure`, which does not
 * depend on the parser's const generics: validate the pattern, record each
 * key into `map`, and hand back the trailing `...rest` binding if any.
 */
function recordDestructuredAliases(
  map: Pinned<StringArrayHashMap<LocRef>>,
  properties: Lasting<Pinned<AstBProperty>[]>,
  keepAll: boolean,
): [AstRef, Loc] | null | undefined {
  let restRef: [AstRef, Loc] | null = null;
  for (let i = 0; i < properties.length; i++) {
    const prop = properties[i];
    if ((prop.flags & (1 << AstProperty.IsSpread)) !== 0) {
      // An exported `...rest` is observed whole by importers of this file.
      if (i + 1 !== properties.length || keepAll) return undefined;
      const data = prop.value.data;
      if (data.kind !== BKind.BIdentifier) return undefined;
      restRef = [storeRefAsPtr<Pinned<AstBIdentifier>>(data.value)!.ref, prop.value.loc];
      continue;
    }
    if ((prop.flags & (1 << AstProperty.IsComputed)) !== 0) return undefined;
    if (dataAsEString(prop.key.data) === null) return undefined;
  }
  for (const prop of properties) {
    if ((prop.flags & (1 << AstProperty.IsSpread)) !== 0) continue;
    const alias = storeRefAsPtr<Pinned<EString>>(dataAsEString(prop.key.data)!)!.slice();
    // `Ref.NONE` keeps the alias regardless of whether the local is
    // read: a default value makes reading the (possibly absent) export
    // observable, a nested pattern reads through it, and a repeated key
    // (`{x, x: y}`) has two locals.
    const data = prop.value.data;
    const localRef =
      data.kind === BKind.BIdentifier && !keepAll && prop.defaultValue === null && !map.contains(alias)
        ? storeRefAsPtr<Pinned<AstBIdentifier>>(data.value)!.ref
        : REF_NONE;
    map.put(alias, new LocRef(prop.key.loc, localRef));
  }
  return restRef;
}
