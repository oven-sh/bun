"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, isSame, isText } from "../../../rust/bytes.ts";
import { Ref, holdsFor, isSomeAnd, orderOf, unreachable } from "../../../rust/core.ts";
import { numberAbs, saturatingAddUsize, usizeOfFloat } from "../../../rust/formatting.ts";
import { isAscii } from "../../../rust/highway.ts";
import { absDiff } from "../../../rust/integers.ts";
import { ThrownUsize, anyFrom, positionFrom } from "../../../rust/lists.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, partitionPoint, pinned, reversePart, searchBy, vecCopied, vecOf } from "../../../rust/vec.ts";
import { bitOf, ch, floatOf, int, letters, u64, wrapU64 } from "dough";
import {
  AccessKeyKind,
  AliasTargetKind,
  ArgKind,
  CheckerAsEntityNameLookup,
  DiagnosticSubjectKind,
  ES_SYMBOL_LIKE,
  EmitResolverLinks,
  Enclosing,
  EnumValueKind,
  GET_INDEX_TYPE_EX_TABLE,
  GRAMMAR_ERRORS,
  MAPPER_ID_IDENTITY,
  MAX_SERIALIZATION_LEVEL,
  ModuleKind,
  NODE_FILE,
  NO_DIRECTIVE,
  NodeDataKind,
  NonNullErrorKind,
  OfFileId,
  OfSemaNodeNode,
  PLAIN_JS_ERRORS,
  Part,
  PropSourceKind,
  Reported,
  Requested,
  SemaNodeKind as Kind,
  SpecifierSite,
  SymbolTableKind,
  TYPE_ID_BIGINT,
  TYPE_ID_BLANK,
  TYPE_ID_BOOLEAN,
  TYPE_ID_NUMBER,
  TYPE_ID_OBJECT,
  TYPE_ID_STRING,
  TYPE_ID_UNKNOWN,
  TYPE_ID_VOID,
  TypeDataKind,
  UNARY_RESULT_TYPE_TABLE,
  UNDEFINED,
  WORK_TRAP_DISARMED,
  addDiagnostic,
  addErrorOrSuggestion,
  aliasTargetInProgress,
  areComparable,
  atoms as check_Atoms,
  awaitedNoAlias,
  awaitedOrNone,
  baseOfLiteral,
  beginStackOfFile,
  canHaveSyntheticDefault,
  checkAliasErrors,
  checkAllInstantiationExpressions,
  checkAssignments,
  checkCalls,
  checkCircularities,
  checkDeclarationEmit,
  checkDeclarations,
  checkDeclareModifiers,
  checkDuplicates,
  checkEnumsAndNames,
  checkExternalEmitHelpers,
  checkGrammar,
  checkIteration,
  checkJsx,
  checkMisc,
  checkModuleStatements,
  checkNamesAndExports,
  checkPlainAssignments,
  checkPropertyAccesses,
  checkQualifiedName,
  checkRequiredGlobalTypes,
  checkResolvedBlockScopedVariable,
  checkSourceFile,
  checkStrictModeStatements,
  checkTargetOfAliasSymbol,
  checkTypeAssignableTo,
  checkTypeAssignableToAndOptionallyElaborate,
  checkUnused,
  checkUseBeforeDeclaration,
  checkerBound,
  checkerEntityNameLookupGetSymbol,
  checkerHir,
  checkerResolve as resolve,
  checkerResolveExportByName,
  checkerUnion,
  classSym,
  clearDeadCodeRanges,
  closeCycle,
  computeDeadCodeRanges,
  constantValue,
  containsUndefined,
  data,
  declToNode,
  declarationNameStart,
  declaredMemberName,
  declaredType,
  directivesPreceding,
  discardErrorsOfExportEquals,
  discardTaskUnlessFirst,
  displayedPath,
  distanceOfCandidate,
  earlyErrorOnNode,
  earlyErrorsOfUncheckedFile,
  emitDeclarationFile,
  emitsFirst,
  enclosingClasses,
  enclosingScopeOfExpr,
  endOfExpr,
  endOfIdentifierAt,
  endOfMemberName,
  endOfNameAt,
  endOfStmt,
  endOfTypeArgs,
  equalsAliasTarget,
  error,
  errorAt,
  errorEndInsideParentheses,
  errorEndOf,
  errorSpanOfDeclaration,
  errorStartInsideParentheses,
  errorStartOf,
  expectedErrors as errorsAliasesExpectedErrors,
  exprIdToNode,
  exprsByKind,
  findLeftOutRanges,
  flagsOfAliasTarget,
  flagsOfProperty,
  forgetRejected,
  forgetUnwound,
  fullyQualifiedName,
  getAdditionalJsSyntacticDiagnostics,
  getErrorRangeForNode,
  getGlobalType,
  getPropertyOfType,
  getSymbol,
  getSymbolFlags,
  hasEmptyObjectIntersection,
  includeProcessorDiagnostics,
  inlineConstEnums,
  invalidReferenceCode,
  isAny,
  isAnyAliasTargetInProgress,
  isAssignable,
  isAssignmentTarget,
  isCheckedNoLaterThan,
  isCommonjsRequire,
  isErrorType,
  isExactOptionalPropertyMismatch,
  isImmediatelyInvoked,
  isInClassOfMisplacedExportEquals,
  isInLeftOutFunction,
  isMarked,
  isMisplacedImportAliasUnresolved,
  isNameWithObjectAssignmentInitializer,
  isNeverChecked,
  isNumberLike,
  isPlainJs,
  isPrimitiveTypeName,
  isReadonlySymbol,
  isRelative,
  isUncheckedJsSuggestion,
  isUnconditionalError,
  keepUnreachedJsdocUntilChecked,
  keepUntilChecked,
  listDeref,
  logReportedFrom,
  mangleScoped,
  mapType,
  markPropertyAliasesReferenced,
  maybeMappedType,
  maybeTypeOfKind,
  maybeTypeOfKindConsideringBaseConstraint,
  memberContainer,
  moduleKindCmp,
  moduleKindName,
  moduleOptions,
  modulesIsIdentifierChecked,
  nameIdToNode,
  neverCheckDeadCode,
  newDiagnostic,
  newDiagnosticChain,
  newStored,
  nodeIsNone,
  nodeIsSome,
  nodePart_205,
  nodeRow,
  nodeToNode,
  noteErrorIn,
  noteLookAtExportEquals,
  noteNameInExport,
  noteVisitedTrees,
  optional,
  positionSetContains,
  positionSetInsert,
  positionSetReset,
  produceDeferredDiagnostics,
  produceTypeNotIterableErrors,
  propRef,
  propertyOfAlias,
  querySyntax,
  rangeSetContain,
  rangeSetContain_BoxHirTextRanges,
  releaseProvisionalShapes,
  removeDiagnosticsInDeadCode,
  removeDiagnosticsInUncheckedRanges,
  removeExpectedErrorsInDeadCode,
  reportDecorators,
  reportEarlyErrors,
  reportNonexistentProperty,
  reportsNullChecks,
  reportsSemanticErrors,
  resolveAlias,
  resolveExternalModule,
  resolveIdentifier,
  resolveMisplacedExportEquals,
  resolveSymbol_Sym,
  rootDeclaration,
  runesOf,
  sharedSortByKey,
  sharedSortUnstableByKey,
  sinkHeld,
  skipTrivia,
  spanOfToken,
  spanOfValueDeclaration,
  startOfErrorRange,
  startOfTokenBefore,
  symbolFromVariable,
  symbolOfIdentifier,
  symbolOfMember,
  targetKind,
  thenableValue,
  typeIdIsNull,
  typeIdIsUndefined,
  typeNamesForErrorDisplay,
  typeOfExpr,
  typeOfMemberDeclaration,
  typeOfProp,
  typeOfProperty,
  typeOfPropertyOfType,
  typeOfSpreadExpression,
  typeOfSymbol,
  uncheckedJsdocTypes,
  valueDeclaration as shapeValueDeclaration,
  valueOfOtherDeclaration,
  valueSymbolOfIdentifier,
  varDeclIdToNode,
  writeTypeOfProperty,
} from "../../ahead.ts";
import { Step } from "../../bun-core/current-work.ts";
import { contains, containsChar } from "../../bun-core/string/immutable.ts";
import { fileIdAndExprIdCmpOrd2, u32Cmp, u32Hash, usizeAndU32CmpOrd2 } from "../../common/answers.ts";
import { OfBuf, OfU32, OfU32AndBooleanAndBoolean, OfU32AndU32AndU32AndU32 } from "../../common/manuals.ts";
import { ThrownU32 } from "../../common/records.ts";
import { OF_TEXT_TABLE } from "../../common/tables.ts";
import { CowKind, cowDeref, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { workingOn_CheckedFn } from "../../model/core/current-work.ts";
import type { FxHasher } from "../../model/rustc-hash.ts";
import { HashMap, type IntoIter } from "../../model/std/collections/hash/map.ts";
import {
  KNOWN_BigInt,
  KNOWN_Boolean,
  KNOWN_Function,
  KNOWN_Number,
  KNOWN_Object,
  KNOWN_String,
  KNOWN_Symbol,
  KNOWN_arguments,
  KNOWN_await,
  KNOWN_default,
  KNOWN_this,
  KNOWN_undefined,
  type SemaAtom,
  atomIsNone,
  atomIsSome,
  empty,
  export_equals,
  numberToString,
  prototype,
} from "../atom.ts";
import {
  AssignmentKind,
  ClassOwnerKind,
  type Decl,
  DeclKind,
  type FlowId,
  FlowKind,
  FlowTargetKind,
  FnOwnerKind,
  MemberOwnerKind,
  OfFlowId,
  type Parent,
  ParentKind,
  PatParentKind,
  SYM_FLAGS_ALIAS,
  SYM_FLAGS_CLASS,
  SYM_FLAGS_CONST,
  SYM_FLAGS_ENUM,
  SYM_FLAGS_EXPORT_VALUE,
  SYM_FLAGS_FUNCTION,
  SYM_FLAGS_INTERFACE,
  SYM_FLAGS_MODULE,
  SYM_FLAGS_MODULE_EXPORTS,
  SYM_FLAGS_NAMESPACE,
  SYM_FLAGS_NAMESPACE_MODULE,
  SYM_FLAGS_PARAMETER,
  SYM_FLAGS_PROPERTY,
  SYM_FLAGS_TYPE,
  SYM_FLAGS_TYPE_ALIAS,
  SYM_FLAGS_VALUE,
  SYM_FLAGS_VARIABLE,
  type ScopeId,
  type ScopeKind,
  ScopeKindTag,
  type SymFlags,
  type SymbolId,
  classOwnerToParent,
  equalsDecl,
  equalsMemberOwner,
  flowAntecedents,
  flowIdIsNone,
  getValueOfDecl,
  requireCallArgument,
  scopeIdIsNone,
  scopeIdIsSome,
  scopeIdSome,
  stringLiteralText,
  symbolIdDefault,
  symbolIdIsNone,
  symbolIdIsSome,
} from "../bind/index.ts";
import { DiagnosticClass } from "./aot/diagnostic-class.ts";
import type { DiagnosticSubject } from "./aot/diagnostic-subject.ts";
import type { FileDirectives } from "./errors-aliases.ts";
import { Line, NOWHERE, atomText, capturesSuggestions, resolveSpanEnd, sourceText } from "./explain.ts";
import type { AccessKey, Checker, NonNullError } from "./flow.ts";
import type { Arg } from "./sink.ts";
import type { AliasTarget } from "./symbols.ts";
import {
  BinOp,
  type Class,
  type ClassId,
  type Diagnostic,
  DiagnosticKind,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  ExprTag,
  FLAGS_ABSTRACT,
  FLAGS_ACCESSOR,
  FLAGS_AMBIENT,
  FLAGS_DEFINITE,
  FLAGS_EXPORT,
  FLAGS_LITERAL_NAME,
  FLAGS_OPTIONAL,
  FLAGS_STATIC,
  FileKind,
  FnBodyKind,
  type FnId,
  FnKind,
  type IdList,
  type ImportEquals,
  type ImportEqualsId,
  type ImportEqualsTarget,
  ImportEqualsTargetKind,
  type ImportId,
  JsDocTypeOwnerKind,
  type MemberId,
  MemberKind,
  type ModuleId,
  ModuleNameKind,
  type NameId,
  OfExprId,
  type PatId,
  PatKindTag,
  type PatPropId,
  type Prop as SemaHirProp,
  type PropId,
  PropKeyKind,
  PropKind,
  ResolutionMode,
  type Span,
  SpecifierKind,
  SpecifierUse,
  type StmtId,
  StmtKindTag,
  TextRange,
  TypeNodeKindTag,
  type VarDeclId,
  VarKind,
  arenaFewMapContainsKey,
  classIdSome,
  exportSpecIdFrom,
  exprIdCmp,
  exprIdFrom,
  exprIdIsNone,
  exprIdIsSome,
  fileInHasDiagnostic,
  fileInIdAt,
  fileInIsInCopiedFactory,
  fileInIsInKnownEvaluation,
  fileInIsInWith,
  fileInJsdocType,
  fileInNamePos,
  firstIdentifier,
  fnIdIsSome,
  importEqualsTargetSpec,
  importSpecIdFrom,
  isEntityNameExpression,
  isParenthesized,
  isPrivateNameAt,
  isPropertyAccessEntityNameExpression,
  isStringLiteralLike,
  memberIdFrom,
  memberIdIsNone,
  nameIdFrom,
  patElemIdFrom,
  patPropIdFrom,
  propIdFrom,
  startInsideParentheses as hirStartInsideParentheses,
  startOf as semaHirStartOf,
  stmtIdFrom,
  stmtIdIsNone,
  stmtIdIsSome,
  typeNodeIdIsNone,
  typeNodeIdIsSome,
} from "../hir.ts";
import { fileInCheckedKind } from "../hir/expr-flags.ts";
import type { FileInInArena, Node } from "../node.ts";
import type { Exports, FileId, Files, Sym, SymbolTable } from "../program.ts";
import { ThrownU32AndMemberId } from "../records.ts";
import type { Prop as SemaTypesProp, TypeId } from "../types.ts";
import type { List } from "../util.ts";
import { type One, oneOf } from "../../../rust/pointers.ts";
import { Successors } from "../../model/core/iter/sources/successors.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";

export abstract class SuggestionLookup {
  abstract tryResolveAlias(a: Sym): u32 | null;
  abstract getSymbol(a: Sym | null, b: u32): Sym | null;
}

class AliasInReachAsSuggestionLookup extends SuggestionLookup {
  constructor(readonly it: Pinned<AliasInReach>) {
    super();
  }

  tryResolveAlias(a: Sym): u32 | null {
    return this.it.tryResolveAlias(a);
  }

  getSymbol(a: Sym | null, b: u32): Sym | null {
    return this.it.getSymbol(a, b);
  }
}

class AliasesInReachAsSuggestionLookup extends SuggestionLookup {
  constructor(readonly it: Pinned<AliasesInReach>) {
    super();
  }

  tryResolveAlias(a: Sym): u32 | null {
    return this.it.tryResolveAlias(a);
  }

  getSymbol(a: Sym | null, b: u32): Sym | null {
    return this.it.getSymbol(a, b);
  }
}

class CheckerAsSuggestionLookup extends SuggestionLookup {
  constructor(readonly it: Checker) {
    super();
  }

  tryResolveAlias(a: Sym): u32 | null {
    return checkerTryResolveAlias(this.it, a);
  }

  getSymbol(a: Sym | null, b: u32): Sym | null {
    return checkerEntityNameLookupGetSymbol(this.it, a, b);
  }
}

export function equalsPassed(passed: Passed, passed2: Passed): boolean {
  switch (passed.kind) {
    case PassedKind.Expr:
      return passed2.kind === PassedKind.Expr && passed.value === passed2.value;
    case PassedKind.Stmt:
      return passed2.kind === PassedKind.Stmt && passed.value === passed2.value;
  }
}

export function passedEq(self: Passed, other: Passed): boolean {
  return equalsPassed(self, other);
}

/**
 * The finalized diagnostics that `checkFile` passes to `Program.finishFile`. Diagnostics reported inside a query
 * are in their file's buffer instead.
 */
export class Checked implements Value {
  constructor(
    /** `GetSyntacticDiagnostics` */
    readonly syntactic: Inline<Pinned<Records<Reported>>>,
    /**
     * The part of `getBindAndCheckDiagnostics` that was reported with no query in flight, plus `JSDocDiagnostics`.
     * `null` if the file isn't checked.
     */
    public semantic: Pinned<Records<Reported>> | null,
    /** `GetDeclarationDiagnostics` */
    readonly declaration: Inline<Pinned<Records<Reported>>>,
    /** `GetIncludeProcessorDiagnostics`, minus those that a directive suppresses. */
    readonly include: Inline<Pinned<Records<Reported>>>,
    /** `Checker.expectedErrors` */
    readonly expectedErrors: Inline<Pinned<Records<Reported>>>,
    readonly neverChecked: Inline<Pinned<Vec<[u32, u32]>>>,
    /**
     * The private members that `checkUnusedClassMembers` reported, and where. See
     * `Program.propertiesReferencedBefore`.
     */
    readonly unusedPrivateMembers: Inline<Pinned<Vec<[Sym, u32]>>>,
    /** The imports that `reportUnusedImports` reported, by position. See `Program.importsReferencedBefore`. */
    readonly unusedImports: Inline<Pinned<Vec<UnusedImport>>>,
    /** `Options.writesDeclarationFiles`: the emitted text of the file's declaration file, if it has one. */
    public declarationFile: Pinned<Buf> | null,
  ) {}

  moved(): Checked {
    return new Checked(
      this.syntactic.moved(),
      this.semantic,
      this.declaration.moved(),
      this.include.moved(),
      this.expectedErrors.moved(),
      this.neverChecked.moved(),
      this.unusedPrivateMembers.moved(),
      this.unusedImports.moved(),
      this.declarationFile,
    );
  }

  /**
   * Moves the declaration diagnostics (`GetDeclarationDiagnostics`) into their own `Checked`, so that `finishFile`
   * converts them separately. Returns `null` if there are none.
   */
  takeDeclarationDiagnostics(this: Pinned<Checked>): Pinned<Checked> | null {
    if (this.declaration.length !== 0) {
      const x = pinned(this.declaration.taken());
      return new Checked(
        /* syntactic */ new Records<Reported>(),
        /* semantic */ null,
        /* declaration */ x.moved(),
        /* include */ new Records<Reported>(),
        /* expectedErrors */ new Records<Reported>(),
        /* neverChecked */ new Vec<[u32, u32]>(),
        /* unusedPrivateMembers */ new Vec<[Sym, u32]>(),
        new Vec<UnusedImport>(),
        /* declarationFile */ null,
      );
    }
    return null;
  }
}

export class UnusedImport implements Value {
  constructor(
    readonly symbol: Sym,
    /** Of its own error. */
    readonly start: u32,
    /** Of the import declaration, if every import of it is unused. */
    readonly declaration: u32 | null,
  ) {}
}

export function passedHash_119(self: Passed, state: Pinned<FxHasher>): void {
  "use inline";
  state.writeIsize(self.kind);
  if (self.kind === PassedKind.Expr) {
    const self0 = self.value;
    u32Hash(self0, state);
    return;
  }
  const self0 = self.value;
  u32Hash(self0, state);
}

/** An expression or a statement that a walk outwards has passed. Loops nested in one another are as deep as a sum is long. */
export const enum PassedKind {
  Expr,
  Stmt,
}
export type Passed =
  { readonly kind: PassedKind.Expr; readonly value: ExprId } | { readonly kind: PassedKind.Stmt; readonly value: StmtId };

function cannotfindnamediagnosticsGet(key: Bytes): [u32, u32] | null {
  switch (key.length) {
    case 1:
      if (isText(key, "$")) return [2581, 2592];
      break;
    case 2:
      if (isText(key, "it")) return [2582, 2593];
      break;
    case 3:
      if (isText(key, "Bun")) return [2867, 2868];
      if (isText(key, "Map")) return [2583, 2583];
      if (isText(key, "Set")) return [2583, 2583];
      break;
    case 4:
      if (isText(key, "test")) return [2582, 2593];
      break;
    case 5:
      if (isText(key, "suite")) return [2582, 2593];
      break;
    case 6:
      if (isText(key, "Buffer")) return [2580, 2591];
      if (isText(key, "module")) return [2580, 2591];
      if (isText(key, "NodeJS")) return [2580, 2591];
      if (isText(key, "BigInt")) return [2583, 2583];
      break;
    case 7:
      if (isText(key, "console")) return [2584, 2584];
      if (isText(key, "process")) return [2580, 2591];
      if (isText(key, "require")) return [2580, 2591];
      if (isText(key, "Promise")) return [2583, 2583];
      if (isText(key, "WeakMap")) return [2583, 2583];
      if (isText(key, "WeakSet")) return [2583, 2583];
      if (isText(key, "Atomics")) return [2583, 2583];
      if (isText(key, "Reflect")) return [2583, 2583];
      break;
    case 8:
      if (isText(key, "document")) return [2584, 2584];
      if (isText(key, "describe")) return [2582, 2593];
      if (isText(key, "Iterator")) return [2583, 2583];
      break;
    case 10:
      if (isText(key, "beforeEach")) return [2582, 2593];
      break;
    case 13:
      if (isText(key, "AsyncIterator")) return [2583, 2583];
      if (isText(key, "AsyncIterable")) return [2583, 2583];
      if (isText(key, "BigInt64Array")) return [2583, 2583];
      break;
    case 14:
      if (isText(key, "AsyncGenerator")) return [2583, 2583];
      if (isText(key, "BigUint64Array")) return [2583, 2583];
      break;
    case 17:
      if (isText(key, "SharedArrayBuffer")) return [2583, 2583];
      break;
    case 21:
      if (isText(key, "AsyncIterableIterator")) return [2583, 2583];
      break;
    case 22:
      if (isText(key, "AsyncGeneratorFunction")) return [2583, 2583];
      break;
  }
  return null;
}

function suggestedlibsContainsKey(key: Bytes): boolean {
  return suggestedlibsGet(key) !== null;
}

function suggestedlibsGet(key: Bytes): Bytes | null {
  switch (key.length) {
    case 3:
      if (isText(key, "Map")) return letters("es2015");
      if (isText(key, "Set")) return letters("es2015");
      return null;
    case 4:
      if (isText(key, "Date")) return letters("esnext");
      if (isText(key, "Intl")) return letters("es2018");
      if (isText(key, "Math")) return letters("es2015");
      return null;
    case 5:
      if (isText(key, "Array")) return letters("es2015");
      if (isText(key, "Error")) return letters("es2022");
      return null;
    case 6:
      if (isText(key, "BigInt")) return letters("es2020");
      if (isText(key, "RegExp")) return letters("es2015");
      if (isText(key, "String")) return letters("es2015");
      if (isText(key, "Symbol")) return letters("es2015");
      return null;
    case 7:
      if (isText(key, "Atomics")) return letters("es2017");
      if (isText(key, "Promise")) return letters("es2015");
      if (isText(key, "Reflect")) return letters("es2015");
      if (isText(key, "WeakMap")) return letters("es2015");
      if (isText(key, "WeakSet")) return letters("es2015");
      return null;
    case 8:
      if (isText(key, "DataView")) return letters("es2020");
      if (isText(key, "Iterator")) return letters("es2015");
      return null;
    case 9:
      if (isText(key, "Int8Array")) return letters("es2022");
      return null;
    case 10:
      if (isText(key, "Int16Array")) return letters("es2022");
      if (isText(key, "Int32Array")) return letters("es2022");
      if (isText(key, "Uint8Array")) return letters("es2022");
      return null;
    case 11:
      if (isText(key, "ArrayBuffer")) return letters("es2024");
      if (isText(key, "Uint16Array")) return letters("es2022");
      if (isText(key, "Uint32Array")) return letters("es2022");
      return null;
    case 12:
      if (isText(key, "Float16Array")) return letters("es2025");
      if (isText(key, "Float32Array")) return letters("es2022");
      if (isText(key, "Float64Array")) return letters("es2022");
      if (isText(key, "NumberFormat")) return letters("es2018");
      return null;
    case 13:
      if (isText(key, "AsyncIterable")) return letters("es2018");
      if (isText(key, "AsyncIterator")) return letters("es2015");
      if (isText(key, "BigInt64Array")) return letters("es2020");
      return null;
    case 14:
      if (isText(key, "AsyncGenerator")) return letters("es2018");
      if (isText(key, "BigUint64Array")) return letters("es2020");
      if (isText(key, "DateTimeFormat")) return letters("es2017");
      if (isText(key, "MapConstructor")) return letters("es2024");
      return null;
    case 15:
      if (isText(key, "DisposableStack")) return letters("esnext");
      if (isText(key, "RegExpExecArray")) return letters("es2018");
      return null;
    case 16:
      if (isText(key, "ArrayConstructor")) return letters("es2015");
      if (isText(key, "ErrorConstructor")) return letters("esnext");
      if (isText(key, "RegExpMatchArray")) return letters("es2018");
      return null;
    case 17:
      if (isText(key, "NumberConstructor")) return letters("es2015");
      if (isText(key, "ObjectConstructor")) return letters("es2015");
      if (isText(key, "RegExpConstructor")) return letters("es2025");
      if (isText(key, "SharedArrayBuffer")) return letters("es2017");
      if (isText(key, "StringConstructor")) return letters("es2015");
      if (isText(key, "SymbolConstructor")) return letters("es2020");
      if (isText(key, "Uint8ClampedArray")) return letters("es2022");
      return null;
    case 18:
      if (isText(key, "PromiseConstructor")) return letters("es2015");
      if (isText(key, "RelativeTimeFormat")) return letters("es2020");
      return null;
    case 20:
      if (isText(key, "AsyncDisposableStack")) return letters("esnext");
      return null;
    case 21:
      if (isText(key, "AsyncIterableIterator")) return letters("es2018");
      if (isText(key, "Uint8ArrayConstructor")) return letters("esnext");
      return null;
    case 22:
      if (isText(key, "AsyncGeneratorFunction")) return letters("es2018");
      return null;
    default:
      return null;
  }
}

export function passedOf(parent: Parent): Passed | null {
  "use inline";
  if (parent.kind === ParentKind.Expr) return { kind: PassedKind.Expr, value: parent.value };
  if (parent.kind === ParentKind.Stmt) return { kind: PassedKind.Stmt, value: parent.value };
  return null;
}

/** The result of `getControlFlowContainer`. */
export const enum ContainerKind {
  File,
  /** `IsFunctionLike` */
  Fn,
  /** `IsModuleBlock` */
  Module,
  /** `IsPropertyDeclaration` */
  Member,
  /**
   * In a type literal, whose parent isn't stored. It compares unequal to everything, itself included, because no
   * variable is declared there.
   */
  Other,
}
export type Container =
  | { readonly kind: ContainerKind.File }
  | { readonly kind: ContainerKind.Fn; readonly value: FnId }
  | { readonly kind: ContainerKind.Module; readonly value: ModuleId }
  | { readonly kind: ContainerKind.Member; readonly value: MemberId }
  | { readonly kind: ContainerKind.Other };

export function containerEq(self: Container, other: Container): boolean {
  if (self.kind === ContainerKind.File && other.kind === ContainerKind.File) return true;
  if (self.kind === ContainerKind.Fn && other.kind === ContainerKind.Fn) return self.value === other.value;
  if (self.kind === ContainerKind.Module && other.kind === ContainerKind.Module) return self.value === other.value;
  if (self.kind === ContainerKind.Member && other.kind === ContainerKind.Member) return self.value === other.value;
  return false;
}

/** See `Checker.forgetNodesOfLeaf`. */
export class CheckedLeaves implements Value {
  constructor(
    /** Checked leaf files whose nodes are still in the memos, indexed by `FileId`. */
    readonly files: Inline<Pinned<Vec<u64>>>,
    public hasFiles: boolean,
    /** Number of entries left in the memos after the last sweep. */
    public entriesAfterSweep: usize,
  ) {}

  become(this: Pinned<CheckedLeaves>, other: CheckedLeaves): void {
    this.files.become(other.files);
    this.hasFiles = other.hasFiles;
    this.entriesAfterSweep = other.entriesAfterSweep;
  }

  static default(): CheckedLeaves {
    return new CheckedLeaves(new Vec<u64>(64), false, 0);
  }
}

/**
 * Drops this checker's memos that are keyed by a node of `file`, a leaf (`isLeaf`) that has been checked. No
 * other file refers to it, so none of its nodes is evaluated again. A task checks dozens of such files. The
 * capacity is kept for the next one.
 *
 * A sweep takes time proportional to the memo's size, however few entries it drops, and the number of entries kept
 * for other files only grows. So one sweep drops the nodes of several files, once the memos have doubled in size.
 * Until then nothing reads the stale entries, and they use no more memory than the entries that are kept.
 */
function forgetNodesOfLeaf(self: Checker, file: FileId): void {
  if (!self.checkedLeaves.hasFiles) {
    const files = self.files.modules.length;
    positionSetReset(self.checkedLeaves.files, files);
    self.checkedLeaves.hasFiles = true;
  }
  positionSetInsert(self.checkedLeaves.files, file);
  if (entriesByNode(self) < 2 * self.checkedLeaves.entriesAfterSweep + 0x400) return;
  const leaves = pinned(self.checkedLeaves.files.moved());
  self.checkedLeaves.files.become(new Vec<u64>(64));
  self.discriminated.retainVec((key, given) => !positionSetContains(leaves, key[0]));
  self.conditionalRoots.retainConditionalRoot((key, given) => !positionSetContains(leaves, key[0]));
  self.nonExistentProperties.retain((key, given) => !positionSetContains(leaves, key[0]));
  self.recheckedExprs.retainVec((key, given) => !positionSetContains(leaves, key[0]));
  self.recheckedMembers.retainVec((key, given) => !positionSetContains(leaves, key[0]));
  self.lateBoundMembers.retain((key, given) => !positionSetContains(leaves, key[0].file));
  self.thislessMembers.retain((key, given) => !positionSetContains(leaves, key.file));
  self.flowTypeSkips.retain((key, given) => !positionSetContains(leaves, key[0]));
  self.permanentlyEarlyBound.retain(key => !positionSetContains(leaves, key[0].file));
  self.contextCheckedHere.retain(key => !positionSetContains(leaves, key[0]));
  self.prepared.retain(key => !positionSetContains(leaves, key[0]));
  self.circularBeforeParameterSymbol.retain(key => !positionSetContains(leaves, key[0]));
  self.checkedLeaves.become(new CheckedLeaves(leaves.moved(), false, entriesByNode(self)));
}

/** Total number of entries in the memos that `forgetNodesOfLeaf` sweeps. */
function entriesByNode(self: Checker): usize {
  return (
    self.discriminated.rows.keys.length +
    self.conditionalRoots.rows.keys.length +
    self.nonExistentProperties.rows.keys.length +
    self.recheckedExprs.rows.keys.length +
    self.recheckedMembers.rows.keys.length +
    self.lateBoundMembers.len() +
    self.thislessMembers.len() +
    self.flowTypeSkips.rows.keys.length +
    self.permanentlyEarlyBound.all.length +
    self.contextCheckedHere.all.length +
    self.prepared.all.length +
    self.circularBeforeParameterSymbol.all.length
  );
}

/** Begins a visit for questions about a file that another task checks. */
export function beginQuestions(self: Checker, file: FileId): void {
  "use inline";
  beginVisit(self, file);
  self.isTypeChecked = true;
}

function beginVisit(self: Checker, file: FileId): void {
  self.referencesOfDeclaredAliases.clear();
  const previous = self.task.file;
  if (previous !== null && previous !== file && self.files.module(previous).isLeaf) forgetNodesOfLeaf(self, previous);
  if (self.task.file !== file) {
    self.flowMemo.letKeptWalksGo();
    self.exprsByKind.fill(null);
    self.words.clear();
    self.aliasDeclarations = null;
    self.spareAliasDeclarations.reset();
  }
  self.recentSymbolTypes.beginVisit();
  self.task.beginFile(file, !self.files.module(file).isLeaf);
  noteVisitedTrees(self, file);
  self.provisional.clear();
  forgetRejected(self);
  forgetUnwound(self);
  self.sideEffectFree.clear();
  self.contextSensitiveFunctions.clear();
  self.workTrap = WORK_TRAP_DISARMED;
  self.limitsInEarlierFiles = wrapU64(self.limitsInEarlierFiles + wrapU64(self.limits + self.instantiationLimitHits));
  self.limits = 0n;
  // tsgo never resets it. Once a module body gets 2563, each of its checkers stops reporting anything that needs
  // a reference's type in all later files.
  self.flowAnalysisDisabled.length = 0;
  self.outermostComparison = undefined;
  self.checkedTypeReferences = [null, self.checkedTypeReferences[1]];
  self.instantiationLimitHits = 0n;
  self.instantiationsUpToALimit.clear();
  self.mappedConstraintsUpToALimit.clear();
  self.membersUpToALimit.clear();
  self.relationsCutShort.clear();
  self.variancesCutShort.clear();
  self.genericMappedTypesCutShort.length = 0;
  self.deferredDiagnostics.length = 0;
  self.nodeCheckFlags.clear();
  self.neverChecked.length = 0;
  self.aliasesOfProperties = [0xffffffff, self.aliasesOfProperties[1], self.aliasesOfProperties[2]];
  findLeftOutRanges(self, file);
  clearDeadCodeRanges(self);
  self.discardsErrorsOfExportEquals = null;
  self.aliasesLookedUp.clear();
  self.aliasTargetsReported.places.clear();
  self.aliasTargetsReported.all.length = 0;
  self.signaturesResolvedWithErrorsDiscarded.length = 0;
  self.expressionsCachedWithErrorsDiscarded.length = 0;
  self.startsOfDiscardedErrors.length = 0;
  self.reported.length = 0;
  releaseProvisionalShapes(self);
  self.isTypeChecked = false;
  self.readsTypesAlone = self.expected === Requested.All && self.files.codeGraph.isCompileBuild;
  if (checkerHir(self, file).ranOutOfStack) self.ranOutOfStack = true;
}

/**
 * Runs every check that queries `file`. Diagnostics it causes in other files, or that other files cause in this
 * one, go to the sink.
 */
export function checkFile(self: Checker, file: FileId): Checked {
  "use inline";
  const path = self.files.module(file).path.pretty;
  return workingOn_CheckedFn(Step.Check, path, () => runChecks(self, file));
}

function runChecks(self: Checker, file: FileId): Checked {
  beginStackOfFile(self);
  beginVisit(self, file);
  if (self.expected === Requested.Declaration) {
    self.emitResolverLinks = EmitResolverLinks.default();
    const declaration = pinned(getDeclarationDiagnostics(self, file));
    self.isTypeChecked = true as boolean;
    return checkerChecked(self, new Records<Reported>(), declaration);
  }
  const hir = checkerHir(self, file);
  // `GetSyntacticDiagnostics` and `getBindAndCheckDiagnosticsWithChecker` are separate. Only the second depends
  // on whether the file is checked.
  reportHirDiagnostics(self, file, [DiagnosticKind.Parse, DiagnosticKind.Js]);
  getAdditionalJsSyntacticDiagnostics(self, file);
  // `getBindAndCheckDiagnostics` doesn't report anything for a JSON file.
  const isJson = hir.kind === FileKind.Json;
  const expected = self.expected as Requested;
  let isChecked: boolean;
  switch (expected) {
    case Requested.All:
      isChecked = true;
      break;
    case Requested.Types:
      // In such a file the types depend on what was checked earlier, and the lint rules don't query in file
      // order.
      isChecked = checkerBound(self, file).hasTypesThatDependOnOrder();
      break;
    default:
      isChecked = false;
      break;
  }
  if (!isChecked || isJson || !reportsSemanticErrors(self, file)) {
    const syntactic = pinned(self.reported.splitOff(0));
    const earlyErrors = pinned(earlyErrorsOfUncheckedFile(self, file));
    let declaration: Pinned<Records<Reported>> = new Records<Reported>();
    if ((self.expected as Requested) === Requested.All) {
      self.emitResolverLinks.clear();
      declaration = getDeclarationDiagnostics(self, file);
    }
    self.isTypeChecked = true;
    const checked = pinned(checkerChecked(self, syntactic, declaration));
    checked.syntactic.add(earlyErrors.all());
    return checked.moved();
  }
  computeDeadCodeRanges(self, file);
  const syntactic = pinned(self.reported.splitOff(0));
  // `hasParseDiagnostics`: parse errors suppress `grammarErrorOnNode` and similar, and the binder's
  // `checkContextualIdentifier` and `checkPrivateIdentifier`. They don't suppress errors reported through a plain
  // `c.error`.
  if (!hir.hasParseDiagnostics) reportHirDiagnostics(self, file, [DiagnosticKind.Grammar]);
  reportHirDiagnostics(self, file, [DiagnosticKind.Checker]);
  // `checkUnmatchedJSDocParameters`
  const list = checkerBound(self, file).jsdocParamErrors;
  const all: Lasting<u32[]> = list !== null ? list.all() : [];
  for (const index of all) {
    const diagnostic = cowDeref<[FnId, Pinned<Diagnostic>]>(hir.jsdocParamErrors)[index][1];
    addDiagnostic(self, Reported.fromHir(file, diagnostic));
  }
  self.emitResolverLinks.clear();
  if (emitsFirst(self)) {
    const from = self.reported.length;
    self.isEmitting = true;
    markLinkedReferencesRecursively(self, file);
    markPropertyAliasesReferenced(self, file);
    inlineConstEnums(self, file);
    self.isEmitting = false;
    const reporteds = self.reported.all();
    for (let i = from; i < reporteds.length; i++) {
      const d = reporteds[i];
      d.byEmit = true;
    }
  }
  checkRequiredGlobalTypes(self, file);
  self.saveDeferredDiagnostics = true;
  const logged = self.task.diagnostics.length;
  checkSourceFile(self, file);
  // The file will be rechecked, so skip the remaining passes.
  if (self.task.getWasDiscarded()) {
    self.reported.length = 0;
    self.isTypeChecked = true;
    return checkerChecked(self, syntactic, new Records<Reported>());
  }
  checkDeclareModifiers(self, file);
  checkModules(self, file);
  reportUnresolvedIdentifiers(self);
  checkPropertyAccesses(self, file);
  checkCalls(self, file);
  checkUnused(self, file);
  checkGrammar(self, file);
  checkDuplicates(self, file);
  checkJsx(self, file);
  checkUseBeforeDeclaration(self, file);
  resolveNamesForArguments(self, file);
  checkIteration(self, file);
  checkNamesAndExports(self, file);
  checkDeclarations(self, file);
  checkMisc(self, file);
  checkCircularities(self, file);
  checkAssignments(self, file);
  checkAliasErrors(self, file);
  // Removes the diagnostics reported for specifiers that are never resolved.
  checkModuleStatements(self, file);
  produceDeferredDiagnostics(self, file);
  checkAllInstantiationExpressions(self, file);
  // These replace messages that were already reported, for assignments and for unresolved names.
  checkPlainAssignments(self, file);
  checkEnumsAndNames(self, file);
  reportUnresolvedIdentifiers(self);
  checkExternalEmitHelpers(self, file);
  // Removes the diagnostics reported for misplaced decorators.
  reportDecorators(self, file);
  checkStrictModeStatements(self, file);
  const deadCode = pinned(neverCheckDeadCode(self, file));
  // `checkWithStatement`, `checkReturnStatement`, `checkExportAssignment`: removes diagnostics in the nodes they
  // never check, whichever check reported them.
  discardErrorsOfExportEquals(self, file);
  removeDiagnosticsInUncheckedRanges(self, file);
  reportAssignedNamesNeverChecked(self, file);
  // `MarkLinkedReferencesRecursively` visits those nodes too.
  if (self.p.files.options.emitsFirst && elidesImports(self, file)) markIdentifierAliasesReferenced(self, file, true);
  produceTypeNotIterableErrors(self, logged);
  reportUnresolvedIdentifiers(self);
  removeDiagnosticsInDeadCode(self, file, deadCode.all());
  resolveMisplacedExportEquals(self, file);
  reportEarlyErrors(self, file);
  // `GetDeclarationDiagnostics`: no comment directive suppresses these, and plain JavaScript gets them too. A
  // diagnostic located in another file goes to that file's buffer at the next commit.
  const semantic = pinned(self.reported.splitOff(0));
  semantic.retain(reported => {
    if (reported.file !== file) self.reported.push(reported);
    return reported.file === file;
  });
  logReportedFrom(self, 0);
  const emitsLater = !emitsFirst(self);
  self.isTypeChecked = emitsLater;
  let declaration: Pinned<Records<Reported>>;
  if (emitsLater && isDeclarationLeft(self, file)) {
    declaration = new Records<Reported>();
  } else {
    self.isPrintingDeclarations = emitsLater;
    const declaration2 = pinned(getDeclarationDiagnostics(self, file));
    self.isPrintingDeclarations = false;
    declaration = declaration2;
  }
  self.isTypeChecked = true;
  const directives = pinned(HashMap.default2<FileId, Pinned<FileDirectives> | null, typeof OfFileId>(OfFileId));
  semantic.retain(reported => settled(self, reported, directives) !== null);
  const expectedErrors = pinned(errorsAliasesExpectedErrors(self, file));
  removeExpectedErrorsInDeadCode(self, file, deadCode.all(), directives, expectedErrors);
  // The file's diagnostics have been collected, so diagnostics from queries first evaluated while processing the
  // directives are dropped.
  self.reported.length = 0;
  const checked = pinned(checkerChecked(self, syntactic, declaration));
  checked.expectedErrors.become(expectedErrors);
  if (hir.checkDirective !== false) {
    // `JSDocDiagnostics` skip the filters of `settled`, but a directive still suppresses them.
    if (!isPlainJs(self, file)) {
      reportHirDiagnostics(self, file, [DiagnosticKind.JsDoc]);
      for (const item of self.reported.splitOff(0).all()) {
        resolveSpanEnd(self, item);
        item.directive = directivesPreceding(directives, file, hir, item.start);
        semantic.push(item);
      }
    }
    // `GetIncludeProcessorDiagnostics`: skipped under `SkipTypeChecking`. Its directive filter is a separate
    // pass that doesn't mark directives as used.
    checked.include.become(unsuppressedIncludeDiagnostics(self, file, directives));
    for (const item of checked.include.all()) resolveSpanEnd(self, item);
  }
  checked.semantic = semantic;
  return checked.moved();
}

function unsuppressedIncludeDiagnostics(
  self: Checker,
  file: FileId,
  directives: Pinned<HashMap<FileId, Pinned<FileDirectives> | null, typeof OfFileId>>,
): Records<Reported> {
  const hir = checkerHir(self, file);
  includeProcessorDiagnostics(self, file);
  const include = pinned(self.reported.splitOff(0));
  include.retain(d => directivesPreceding(directives, file, hir, d.start) === NO_DIRECTIVE);
  return include.moved();
}

/**
 * `GetIncludeProcessorDiagnostics` alone: what `checkFile` reports about the files that `file` brings into the
 * program. It computes no type.
 */
export function checkIncludedFiles(self: Checker, file: FileId): Checked {
  beginVisit(self, file);
  let include: Pinned<Records<Reported>> = new Records<Reported>();
  if (checkerHir(self, file).kind !== FileKind.Json && reportsSemanticErrors(self, file)) {
    const room = pinned(HashMap.default2<FileId, Pinned<FileDirectives> | null, typeof OfFileId>(OfFileId));
    include = unsuppressedIncludeDiagnostics(self, file, room);
  }
  self.isTypeChecked = true;
  return checkerChecked(self, include, new Records<Reported>());
}

/**
 * `GetDeclarationDiagnostics`. It also runs for files that aren't type-checked. `this.reported` must be empty on
 * entry.
 */
function getDeclarationDiagnostics(self: Checker, file: FileId): Records<Reported> {
  const options = self.files.options;
  if (options.emitsDeclarations && options.writesDeclarationFiles) self.declarationFile = emitDeclarationFile(self, file);
  else if (options.emitsDeclarations) checkDeclarationEmit(self, file);
  const reported = pinned(self.reported.splitOff(0));
  for (const item of reported.all()) item.class_ = DiagnosticClass.DeclarationFile;
  return reported.moved();
}

function checkerChecked(self: Checker, syntactic: Pinned<Records<Reported>>, declaration: Pinned<Records<Reported>>): Checked {
  const all = syntactic.all();
  const reporteds = declaration.all();
  for (const item of all) resolveSpanEnd(self, item);
  for (const reported of reporteds) resolveSpanEnd(self, reported);
  const neverChecked = pinned(self.neverChecked.taken());
  if (self.files.codeGraph.isCompileBuild) self.neverCheckedInLastFile.become(neverChecked.clone());
  const x = pinned(self.unusedPrivateMembers.taken());
  const x2 = pinned(self.unusedImports.taken());
  const old = self.declarationFile;
  self.declarationFile = null;
  return new Checked(
    syntactic.moved(),
    /* semantic */ null,
    declaration.moved(),
    /* include */ new Records<Reported>(),
    /* expectedErrors */ new Records<Reported>(),
    neverChecked.moved(),
    /* unusedPrivateMembers */ x.moved(),
    /* unusedImports */ x2.moved(),
    /* declarationFile */ old,
  );
}

/**
 * Fills in the fields of `d`, a diagnostic of `getBindAndCheckDiagnostics`, that need its file's HIR: its end, and
 * the comment directive that suppresses it. Returns `null` if its file doesn't report it. Runs on the task's
 * thread, before `d` leaves it.
 */
export function settled(
  self: Checker,
  d: Pinned<Reported>,
  directives: Pinned<HashMap<FileId, Pinned<FileDirectives> | null, typeof OfFileId>>,
): Pinned<Reported> | null {
  if (d.file === NOWHERE[0]) return d;
  const hir = checkerHir(self, d.file);
  // What a string holds is the run's. The tree may be gone before the build sorts what it reports.
  if (fileInIsInKnownEvaluation(hir, d.start) || fileInIsInCopiedFactory(hir, d.start)) return null;
  const isUnconditional = isUnconditionalError(self, d);
  // `SkipTypeChecking`
  if (hir.checkDirective === false && !isUnconditional) return null;
  // `bindNamespaceExportDeclaration` reports 1184 whether or not the file parses.
  if (hir.hasParseDiagnostics && isGrammarError(d.code) && !(d.code === 1184 && isBeforeNamespaceExport(hir, d.start))) return null;
  if (!isPlainJs(self, d.file)) d.directive = directivesPreceding(directives, d.file, hir, d.start);
  else if (!isUnconditional && searchBy(PLAIN_JS_ERRORS, x => orderOf(x, d.code)) instanceof ThrownUsize) return null;
  if (hir.kind === FileKind.Declaration) d.class_ = DiagnosticClass.DeclarationFile as DiagnosticClass;
  resolveSpanEnd(self, d);
  d.start = startOfErrorRange(hir, d.start, d.end);
  return d;
}

/** Reports the HIR diagnostics of `file` whose kind is in `kinds`. */
export function reportHirDiagnostics(self: Checker, file: FileId, kinds: Lasting<DiagnosticKind[]>): void {
  for (const diagnostic of cowDeref<Diagnostic, Records<Diagnostic>>(checkerHir(self, file).diagnostics)) {
    if (!kinds.includes(diagnostic.kind)) continue;
    self.reported.push(Reported.fromHir(file, diagnostic));
  }
}

/** True if `file`'s declaration transformer waits until every file is checked. */
function isDeclarationLeft(self: Checker, file: FileId): boolean {
  const files = self.files;
  if (!files.options.emitsDeclarations || !files.components.importsLaterFile(file)) return false;
  using left = self.p.declarationsLeft.lock();
  const isLeft = left.unsynchronizedValue.all().includes(file);
  // Nothing rechecks what the last round checks.
  if (!isLeft && self.task.isTrusted) {
    left.unsynchronizedValue.push(file);
    return true;
  }
  return isLeft;
}

/**
 * `CreateModuleNotFoundChain`: the hint for `spec`, which resolves into `package`, which has no type declarations.
 * `alternate` is `AlternateResult`.
 */
function moduleNotFoundHint(self: Checker, spec: Bytes, package_: Bytes, alternate: Bytes | null): Line {
  const mangled = pinned(mangleScoped(package_));
  if (alternate !== null) {
    const package2 = contains(alternate, letters("/node_modules/@types/"))
      ? pinned(concat(letters("@types/"), mangled.bytes()))
      : pinned(Buf.of(package_));
    const path = displayedPath(alternate);
    const buf: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
    return new Line(6278, sinkHeld(vecOf([buf, package2])), 1);
  }
  // `typesPackageExists`, `packageBundlesTypes`
  const typesPackage = pinned(concat(letters("@types/"), mangled.bytes()));
  const atoms = check_Atoms(self);
  const all = self.files.modules.all();
  let hasTypesPackage: boolean = false;
  let hasDeclarations: boolean = false;
  for (const item of all) {
    const list = item.module.module.resolvedPackages;
    const all2: Lasting<[u32, boolean][]> = list !== null ? list.all() : [];
    for (const [name, isDeclarationFile] of all2) {
      const atomsName = atoms.bytes(name);
      hasTypesPackage ||= isSame(atomsName, typesPackage.bytes());
      hasDeclarations ||= isDeclarationFile && isSame(atomsName, package_);
    }
  }
  let code: u32;
  let args: Pinned<Vec<Pinned<Buf>>>;
  if (hasTypesPackage) {
    code = 7040;
    args = vecOf([Buf.of(package_), mangled]);
  } else if (hasDeclarations) {
    code = 7058;
    args = vecOf([Buf.of(package_), Buf.of(spec)]);
  } else {
    code = 7035;
    args = vecOf([Buf.of(spec), mangled]);
  }
  return new Line(code, sinkHeld(args), 1);
}

/**
 * Call when the declaration transformer has come around a cycle, whose queries are `stack[from..]`. It runs after every
 * file is checked in tsgo. A later file that's in the cycle enters it elsewhere, so the visit of the current file is
 * discarded, and the recheck leaves its transformer to the end.
 */
export function leaveDeclaration(self: Checker, from: usize): void {
  "use cold";
  const file = self.task.file;
  if (file === null) return;
  const files = self.files;
  if (
    self.task.getWasDiscarded() ||
    !anyFrom(from, self.stack.length, i => {
      const it = querySyntax(self.stack.room[i]);
      return (
        it !== null &&
        files.rankOfFile(it) > files.rankOfFile(file) &&
        (it < files.components.ofFile.length ? files.components.ofFile[it] : null) ===
          (file < files.components.ofFile.length ? files.components.ofFile[file] : null)
      );
    })
  ) {
    return;
  }
  using left = self.p.declarationsLeft.lock();
  if (!left.unsynchronizedValue.all().includes(file)) left.unsynchronizedValue.push(file);
  self.task.discardUntilRecheck();
}

/**
 * The callers of `resolveExternalModule` other than import and export declarations. Also reports 2322 and 2880 for
 * the options of `import()`.
 */
function checkModules(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const isAmbient = hir.kind === FileKind.Declaration;
  // `getTypeFromImportTypeNode`
  const ignored = pinned(typesOfAliasedExports(self, file));
  for (const specifierUse of hir.specifierUses) {
    if (specifierUse.kind === SpecifierKind.ImportType && !rangeSetContain(ignored, specifierUse.pos)) {
      const site: SpecifierSite = new SpecifierSite(
        /* isEmittable */ false,
        /* isTypeOnly */ false,
        /* isTypeOnlyImport */ false,
        isAmbient,
        /* isForAugmentation */ false,
        /* isNotValidated */ false,
      );
      resolveExternalModule(self, file, specifierUse, site);
    }
  }
  const index = exprsByKind(self, file);
  // `checkImportCallExpression`
  for (const e of index.of(ExprTag.ImportCall)) {
    const kind = hir.exprs[e].kind;
    if (kind.kind !== ExprKindTag.ImportCall) continue;
    const args = kind.args;
    if (checkerBound(self, file).isUnchecked(e) || isNeverChecked(self, hir.exprs[e].pos)) continue;
    const from = args.range()[0];
    const range = args.range();
    const ids = hir.ids;
    const [rangeFrom, to] = range;
    const from2 = rangeFrom + 1;
    if (from2 < to) {
      const options = exprIdFrom(ids[from2]);
      checkImportCallOptions(self, file, options);
    }
    const argument = fileInIdAt(hir, args, 0);
    // `resolveExternalModuleNameWorker`
    if (isStringLiteralLike(hir, argument)) {
      const specifierUse: SpecifierUse = new SpecifierUse(
        /* spec */ stringLiteralText(hir, argument),
        hir.exprs[argument].pos,
        SpecifierKind.ImportCall,
        ResolutionMode.None,
      );
      const site: SpecifierSite = new SpecifierSite(
        /* isEmittable */ true,
        /* isTypeOnly */ false,
        /* isTypeOnlyImport */ false,
        isAmbient,
        /* isForAugmentation */ false,
        /* isNotValidated */ false,
      );
      resolveExternalModule(self, file, specifierUse, site);
    }
  }
  // `checkAliasSymbol` for the names that `const a = require("m")` declares, and
  // `resolveExternalModuleTypeByLiteral` for every other `require("m")`. JavaScript only. Both report at the
  // string.
  if (hir.isJs) {
    const bound = checkerBound(self, file);
    for (const call of index.of(ExprTag.Call)) {
      const callArgument = requireCallArgument(hir, call);
      if (callArgument === null) continue;
      const [argument, spec] = callArgument;
      // The loader only resolves the specifiers that the binder collected.
      if (!bound.specifiers.includes(spec)) continue;
      // `bindVariableDeclarationOrBindingElement`: the name, or each identifier directly in the binding
      // pattern, is an alias, whatever `require` resolves to.
      const parentOfExpr = bound.parentOfExpr(call);
      if (parentOfExpr.kind === ParentKind.None) continue;
      let declaresAlias: boolean;
      if (parentOfExpr.kind === ParentKind.VarInit && externalModuleRequireArgument(self, file, parentOfExpr.value) !== null) {
        const decl = parentOfExpr.value;
        const kind = hir.pats[hir.varDecls[decl].pat].kind;
        switch (kind.kind) {
          case PatKindTag.Ident:
            declaresAlias = true;
            break;
          case PatKindTag.Object: {
            const props = kind.value;
            const from = props.start;
            const end = (props.start + props.len) >>> 0;
            declaresAlias = anyFrom(from, end, i => {
              const pat = hir.patProps[patPropIdFrom(i)].value;
              return hir.pats[pat].kind.kind === PatKindTag.Ident;
            });
            break;
          }
          case PatKindTag.Array: {
            const elems = kind.value;
            const from = elems.start;
            const end = (elems.start + elems.len) >>> 0;
            declaresAlias = anyFrom(from, end, i => {
              const pat = hir.patElems[patElemIdFrom(i)].pat;
              return hir.pats[pat].kind.kind === PatKindTag.Ident;
            });
            break;
          }
          case PatKindTag.Missing:
            declaresAlias = false;
            break;
        }
      } else {
        declaresAlias = false;
      }
      if (!declaresAlias && !isCommonjsRequire(self, file, call)) continue;
      resolveRequiredModule(self, file, argument, spec);
    }
  }
}

/**
 * `resolveExternalModuleName` for `argument`, the argument of `require(spec)`. Returns true if the module is
 * found.
 */
function resolveRequiredModule(self: Checker, file: FileId, argument: ExprId, spec: SemaAtom): boolean {
  const specifierUse = new SpecifierUse(
    spec,
    checkerHir(self, file).exprs[argument].pos,
    SpecifierKind.RequireCall,
    requireResolutionMode(self, file, spec),
  );
  return resolveExternalModule(self, file, specifierUse, SpecifierSite.default());
}

/**
 * Same as `resolveRequiredModule`, for the module that initializes the variable declaration or binding element
 * named `name` (`getTargetOfImportEqualsDeclaration`, `getExternalModuleMember`).
 */
export function resolveModuleRequiredBy(self: Checker, file: FileId, name: PatId): boolean {
  const declaration = rootDeclaration(checkerBound(self, file), name);
  if (declaration.kind !== PatParentKind.Var) return false;
  const decl = declaration.value;
  const moduleRequireArgument = externalModuleRequireArgument(self, file, decl);
  if (moduleRequireArgument === null) return false;
  const [argument, spec] = moduleRequireArgument;
  // The loader only resolves the specifiers that the binder collected.
  return checkerBound(self, file).specifiers.includes(spec) && resolveRequiredModule(self, file, argument, spec);
}

/** The part of `checkImportCallExpression` that handles `options`, the second argument. */
function checkImportCallOptions(self: Checker, file: FileId, options: ExprId): void {
  const hir = checkerHir(self, file);
  const operandType = typeOfExpr(self, file, options);
  const optionsType =
    hir.exprs[options].kind.kind === ExprKindTag.Spread ? typeOfSpreadExpression(self, file, options, operandType) : operandType;
  // `getGlobalImportCallOptionsTypeChecked`
  const name = check_Atoms(self).intern(letters("ImportCallOptions"));
  const sym = getGlobalType(self, name, 0);
  if (sym !== null) {
    const expected = declaredType(self, sym);
    const expected2 = optional(self, expected);
    const errorNode = spanOfParenthesizedExpr(self, file, options);
    checkTypeAssignableTo(self, optionsType, expected2, errorNode, null);
  }
  const kind = hir.exprs[options].kind;
  if (kind.kind === ExprKindTag.Object) {
    const props = kind.value;
    if (!isParenthesized(hir, options)) {
      const from = props.start;
      const end = (props.start + props.len) >>> 0;
      let found: SemaHirProp | null = null;
      for (let i = from; i < end; i++) {
        const prop = hir.props[propIdFrom(i)];
        if (prop.kind === PropKind.Init) {
          const key = prop.key;
          if (key.kind === PropKeyKind.Name && isText(check_Atoms(self).bytes(key.value), "assert")) {
            const all = cowDeref_U8s(hir.text);
            const at = prop.pos;
            if (!(at >= all.length || (at < all.length && (all[at] === 34 || all[at] === 39 || all[at] === 91)))) {
              found = prop;
              break;
            }
          }
        }
      }
      if (found !== null) {
        // `IsIdentifier(prop.Name())`: `"assert"` and `["assert"]` have the same key.
        errorAt(self, [file, found.pos, 0], 2880, []);
      }
    }
  }
}

/**
 * The errors `getTargetOfAliasDeclaration` reports for `decl`, the declaration in `file` of the alias `sym`, if
 * its module resolves: `getTargetOfModuleDefault`, `getExternalModuleMember`.
 */
export function checkTargetOfAliasDeclaration(self: Checker, file: FileId, sym: Sym, decl: Decl): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const files = self.files;
  const declarationOfAliasSymbol = files.declarationOfAliasSymbol(sym);
  if (!(declarationOfAliasSymbol !== null && declarationOfAliasSymbol[0] === file && equalsDecl(declarationOfAliasSymbol[1], decl))) return;
  let member: [SemaAtom, ResolutionMode, SemaAtom] | null;
  if (decl.kind === DeclKind.ImportDefault) {
    const i = decl.value;
    const mode = files.modeOfImport(file, hir.imports[i].mode);
    member = [hir.imports[i].spec, mode, KNOWN_default];
  } else {
    member = files.externalModuleMemberOf(file, decl);
  }
  if (!(member !== null && atomIsSome(member[2]))) return;
  const [spec, mode, name] = member;
  const module = files.moduleOfSpecifierAs(file, spec, mode);
  if (module === null) return;
  // `node.PropertyNameOrName()`, and the specifier's `getEmitSyntaxForModuleSpecifierExpression`.
  let start: u32;
  let usage: ResolutionMode;
  switch (decl.kind) {
    case DeclKind.ImportSpec: {
      const s = decl.value;
      start = hir.importSpecs[s].importedPos;
      usage = files.emitSyntaxOfImport(file);
      break;
    }
    case DeclKind.ExportSpec: {
      const s = decl.value;
      start = hir.exportSpecs[s].localPos;
      usage = files.emitSyntaxOfImport(file);
      break;
    }
    case DeclKind.Require: {
      const pat = decl.value;
      const item = bound.patParent[pat];
      if (item.kind === PatParentKind.Prop) {
        const p = item.second;
        start = hir.patProps[p].keyPos;
        usage = ResolutionMode.Require;
      } else if (item.kind === PatParentKind.Elem) {
        start = hir.pats[pat].pos;
        usage = ResolutionMode.Require;
      } else {
        return;
      }
      break;
    }
    default:
      start = 0;
      usage = files.emitSyntaxOfImport(file);
  }
  const target = files.moduleValue(module);
  // `TryGetModuleSpecifierFromDeclaration(node)`: nil for a binding element.
  const node = decl.kind !== DeclKind.Require ? mode : null;
  // This applies in a binding pattern too: `symbolFromModule == nil && nameText == InternalSymbolNameDefault`.
  if (name === KNOWN_default) {
    if (moduleHasDefault(self, [file, usage], module)) return;
    if (decl.kind === DeclKind.ImportDefault) {
      reportNonDefaultExport(self, file, decl.value, module);
      return;
    }
    errorNoModuleMemberSymbol(self, module, target, [file, node], name, start);
    return;
  }
  if (decl.kind !== DeclKind.Require && files.isOnlyImportableAsDefault<[FileId, ResolutionMode]>([file, usage], module)) {
    const at = spanOfToken(self, file, start);
    const moduleKind = moduleOptions(self, file).module;
    errorAt(self, at, 1544, [{ kind: ArgKind.Bytes, value: moduleKindName(moduleKind) }]);
    return;
  }
  if (files.aliasLinks(sym).immediateTarget === null && symbolFromVariable(self, sym) === null) {
    errorNoModuleMemberSymbol(self, module, target, [file, node], name, start);
  }
}

/** `reportNonDefaultExport` */
function reportNonDefaultExport(self: Checker, file: FileId, import_: ImportId, module: Sym): void {
  const import2 = checkerHir(self, file).imports[import_];
  if (self.files.export(module, import2.default_) !== null) {
    const end = import2.clauseEnd;
    const args: Arg = { kind: ArgKind.Sym, value: module };
    const args2: Arg = { kind: ArgKind.Atom, value: import2.default_ };
    errorAt(self, [file, import2.clauseStart, end], 2613, [args, args2]);
    return;
  }
  const exportStar = exportStarOfModuleWithDefault(self, module);
  const related: Pinned<Reported> | null = exportStar !== null ? newDiagnostic(self, exportStar, 1195, []) : null;
  const end = endOfIdentifierAt(self, file, import2.default_, import2.defaultPos);
  const list = errorAt(self, [file, import2.defaultPos, end], 1192, [{ kind: ArgKind.Sym, value: module }]).relatedInformation;
  if (related !== null) list.push(related);
}

/**
 * `errorNoModuleMemberSymbol`: `name`, at `start` in `from`, is imported from `module`, which has no such export.
 * `target` is the value `module` exports with `export =`, or else `module`. `specifierMode` is
 * `GetModeForUsageLocation` of `node`'s module specifier.
 */
function errorNoModuleMemberSymbol(
  self: Checker,
  module: Sym,
  target: Sym,
  given: [FileId, ResolutionMode | null],
  name: SemaAtom,
  start: u32,
): void {
  const [from, specifierMode] = given;
  if (self.files.options.noCheck) return;
  const [code, other] = missingModuleMemberError(self, from, module, target, name, start);
  self.enclosingModuleSpecifierMode = specifierMode;
  const containingLocation: Enclosing | null = Enclosing.atScope(from, 0);
  const moduleName = pinned(fullyQualifiedName(self, module, containingLocation));
  self.enclosingModuleSpecifierMode = null;
  // `DeclarationNameToString`: a string literal name keeps its quotes.
  const all = cowDeref_U8s(checkerHir(self, from).text);
  const nameText =
    start < all.length && (all[start] === ch('"') || all[start] === ch("'"))
      ? pinned(errorsWordAt(self, from, start))
      : pinned(atomText(self, name));
  const moduleName2: Arg = { kind: ArgKind.Bytes, value: moduleName.bytes() };
  const nameText2: Arg = { kind: ArgKind.Bytes, value: nameText.bytes() };
  const related = pinned(new Records<Reported>());
  if (code === 2724 && other !== null) {
    const declarationSpan = spanOfValueDeclaration(self, other);
    if (declarationSpan !== null) related.push(newDiagnostic(self, declarationSpan, 2728, [{ kind: ArgKind.Sym, value: other }]));
  } else if (code === 2459 || code === 2460) {
    // `reportNonExportedMember`
    const local = self.files.localOfModule(module, name);
    const declarations = local !== null ? self.files.declsOf(local) : null;
    const lists: Lasting<List<[FileId, Decl]>[]> = declarations !== null ? [declarations] : [];
    let count = 0;
    for (const part of lists) {
      for (const item of listDeref<[FileId, Decl]>(part)) {
        const i = count++;
        const [of, decl] = item;
        const declarationSpan = errorSpanOfDeclaration(self, of, decl);
        if (declarationSpan !== null)
          related.push(i === 0 ? newDiagnostic(self, declarationSpan, 2728, [nameText2]) : newDiagnostic(self, declarationSpan, 6204, []));
      }
    }
  }
  let args: Lasting<Arg[]>;
  switch (code) {
    case 2460:
    case 2724:
      args = [moduleName2, nameText2, other !== null ? { kind: ArgKind.Sym, value: other } : { kind: ArgKind.Bytes, value: NOTHING }];
      break;
    case 2595:
    case 2597:
      args = [nameText2];
      break;
    case 2616:
      args = [nameText2, nameText2, moduleName2];
      break;
    default:
      args = [moduleName2, nameText2];
  }
  const at = spanOfToken(self, from, start);
  const container = memberContainer(self, module);
  const reported = errorAt(self, at, code, args);
  reported.relatedInformation.become(related);
  reported.subject = container;
}

/**
 * The types of the `@type` tags on the assignments of `file` that declare an alias (`exports.a = b`). Nothing
 * resolves them.
 */
function typesOfAliasedExports(self: Checker, file: FileId): Vec<TextRange> {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const list = hir.jsdocTypes;
  const count = (list !== null ? list.all() : []).length === 0 ? 0 : bound.symbols.len();
  const ranges = pinned(new Vec<TextRange>());
  for (let i = 0; i < count; i++) {
    const boundSymbol = bound.symbol(i >>> 0);
    if ((boundSymbol.flags & (SYM_FLAGS_VALUE | SYM_FLAGS_ALIAS)) >>> 0 !== SYM_FLAGS_ALIAS) continue;
    for (const decl of boundSymbol.decls) {
      const f = (given: Decl): TextRange | null => {
        if (!(given.kind === DeclKind.ModuleExports || given.kind === DeclKind.ExportsProperty)) return null;
        const annotation = fileInJsdocType(hir, { kind: JsDocTypeOwnerKind.Assign, value: given.value });
        return typeNodeIdIsSome(annotation) ? new TextRange(hir.types[annotation].pos, hir.types[annotation].end) : null;
      };
      const textRange = f(decl);
      if (textRange === null) continue;
      ranges.push(textRange);
    }
  }
  sharedSortUnstableByKey(ranges.all(), range => range.pos, u32Cmp);
  ranges.dedupAt((i, k) => {
    const overlaps = ranges.room[i].pos < ranges.room[k].end;
    ranges.room[k] = ranges.room[k].withEnd(overlaps ? Math.max(ranges.room[k].end, ranges.room[i].end) : ranges.room[k].end);
    return overlaps;
  });
  return ranges.moved();
}

/**
 * `reportNonDefaultExport`: the first `export *` of `module` that targets a module with a default export, which
 * `export *` doesn't re-export.
 */
function exportStarOfModuleWithDefault(self: Checker, module: Sym): [FileId, u32, u32] | null {
  const files = self.files;
  for (const part of listDeref<Sym>(files.parts(module))) {
    const hir = checkerHir(self, part.file);
    for (const decl of files.symbol(part).decls) {
      let body: IdList<StmtId>;
      if (decl.kind === DeclKind.File) {
        body = hir.body;
      } else if (decl.kind === DeclKind.Module) {
        const m = decl.value;
        const list = hir.modules;
        body = (list !== null ? list.all() : [])[m].body;
      } else {
        continue;
      }
      const range = body.range();
      const ids = hir.ids;
      const [from, to] = range;
      for (let i = from; i < to; i++) {
        const s = stmtIdFrom(ids[i]);
        const kind = hir.stmts[s].kind;
        if (kind.kind === StmtKindTag.ExportStar) {
          const spec = kind.spec;
          if (atomIsNone(kind.alias)) {
            const target = files.moduleOfSpecifier(part.file, spec);
            if (target !== null && files.export(target, KNOWN_default) !== null)
              return [part.file, hir.stmts[s].start, endOfStmt(self, part.file, s)];
          }
        }
      }
    }
  }
  return null;
}

/**
 * `getTargetOfModuleDefault`: true if `module` has a default export, which is its export `"module.exports"`, its
 * own default or a synthetic one. `usage` is the importing file, and the syntax the specifier is emitted as
 * (`getEmitSyntaxForModuleSpecifierExpression`), regardless of the resolution mode it specifies.
 */
function moduleHasDefault(self: Checker, usage: [FileId, ResolutionMode], module: Sym): boolean {
  const files = self.files;
  if (files.isCommonjsImportOfEsmFile(usage, module)) {
    const moduleExports = files.moduleExportsName();
    if (moduleExports !== null && hasExportByName(self, module, moduleExports)) return true;
  }
  return (
    files.isOnlyImportableAsDefault(usage, module) ||
    canHaveSyntheticDefault(self, usage, module) ||
    hasExportByName(self, module, KNOWN_default)
  );
}

/**
 * `resolveExportByName(module, name, ..) != nil`. For a module with `export =`, it looks for a property of the
 * exported value.
 */
function hasExportByName(self: Checker, module: Sym, name: SemaAtom): boolean {
  "use inline";
  const files = self.files;
  if (files.export(module, export_equals) !== null) return checkerResolveExportByName(self, module, name) !== null;
  return files.export(module, name) !== null;
}

/**
 * `errorNoModuleMemberSymbol`, `reportNonExportedMember`, `reportInvalidImportEqualsExportMember`. Takes the same
 * arguments as `errorNoModuleMemberSymbol`. 2724 comes with the suggested name, 2460 with the name it's
 * exported as.
 */
function missingModuleMemberError(self: Checker, from: FileId, module: Sym, target: Sym, name: SemaAtom, start: u32): [u32, Sym | null] {
  const files = self.files;
  const text = check_Atoms(self).bytes(name);
  // `getSuggestedSymbolForNonexistentModule`: only for an identifier, not a string literal, and only among module
  // members (`SymbolFlagsModuleMember`).
  const all = cowDeref_U8s(checkerHir(self, from).text);
  const isIdentifier = !(start < all.length && (all[start] === 34 || all[start] === 39));
  const moduleMember =
    SYM_FLAGS_VARIABLE |
    SYM_FLAGS_FUNCTION |
    SYM_FLAGS_CLASS |
    SYM_FLAGS_INTERFACE |
    SYM_FLAGS_ENUM |
    SYM_FLAGS_MODULE |
    SYM_FLAGS_TYPE_ALIAS |
    SYM_FLAGS_ALIAS;
  const exports =
    (files.flags(target) & SYM_FLAGS_MODULE) !== 0 ? pinned(vecCopied(files.exportsOfModule(target))) : pinned(files.exports(target));
  if (isIdentifier && exports.all().some(x => (files.flags(x[1]) & moduleMember) !== 0 && isClose(text, check_Atoms(self).bytes(x[0])))) {
    const syms = exports.all();
    const compare = (a: [Bytes, SpellingSuggestion], b: [Bytes, SpellingSuggestion]): int => {
      const suggestion = a[1];
      const x = suggestion.kind === SpellingSuggestionKind.Symbol ? sortKeyOfFirstDeclaration(files, suggestion.value) : null;
      const suggestion2 = b[1];
      const x2 = suggestion2.kind === SpellingSuggestionKind.Symbol ? sortKeyOfFirstDeclaration(files, suggestion2.value) : null;
      let x3: int;
      if (x !== null && x2 !== null) {
        const x4 = x[0];
        const x5 = x2[0];
        const x6 = x[1];
        const x7 = x2[1];
        const x8 = x[2];
        const x9 = x2[2];
        x3 = bitOf(x4) - bitOf(x5) || orderOf(x6, x7) || orderOf(x8, x9);
      } else {
        const x4 = x2 !== null;
        const x5 = x !== null;
        x3 = bitOf(x4) - bitOf(x5);
      }
      return x3 !== 0 ? x3 : orderOfBytes(a[0], b[0]);
    };
    const nameRunes = pinned(runesOf(text));
    let bestDistance: number = Math.floor(+(nameRunes.length * 0.4)) + 0.9;
    let best: [Bytes, SpellingSuggestion] | null = null;
    for (const candidate of syms) {
      if ((files.flags(candidate[1]) & moduleMember) === 0) continue;
      const name = check_Atoms(self).bytes(candidate[0]);
      const spellingSuggestion: SpellingSuggestion = { kind: SpellingSuggestionKind.Symbol, value: candidate[1] };
      const distance = distanceOfCandidate([text, nameRunes.all()], getCandidateName(name), bestDistance);
      if (distance === null) continue;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = [name, spellingSuggestion];
      } else {
        if (best === null || compare([name, spellingSuggestion], best) < 0) best = [name, spellingSuggestion];
      }
    }
    const spellingSuggestion = best !== null ? best[1] : null;
    if (spellingSuggestion !== null && spellingSuggestion.kind === SpellingSuggestionKind.Symbol) {
      const suggestion = spellingSuggestion.value;
      return [2724, suggestion];
    }
    return [2724, null];
  }
  if (files.export(module, KNOWN_default) !== null) return [2614, null];
  const local = files.localOfModule(module, name);
  if (local === null) return [2305, null];
  // `getSymbolIfSameReference`
  const equals = files.export(module, export_equals);
  if (equals === null) {
    const own = pinned(files.exports(module));
    const found =
      own.all().find(([, exported]) => {
        return equalsAliasTarget(mergedResolvedSymbol(self, exported), mergedResolvedSymbol(self, local));
      }) ?? null;
    if (found !== null) {
      const exported = found[1];
      return [2460, exported];
    }
    return [2459, null];
  }
  const code = !equalsAliasTarget(mergedResolvedSymbol(self, equals), mergedResolvedSymbol(self, local))
    ? 2305
    : moduleKindCmp(moduleOptions(self, from).module, ModuleKind.Es2015) >= 0
      ? 2595
      : checkerHir(self, from).isJs
        ? 2597
        : 2616;
  return [code, null];
}

/**
 * `getMergedSymbol(resolveSymbol(getMergedSymbol(symbol)))`, which `getSymbolIfSameReference`
 * compares.
 */
export function mergedResolvedSymbol(self: Checker, symbol: Sym): AliasTarget {
  const files = self.files;
  const target = resolveSymbol_Sym(self, files.canonical(symbol));
  if (target.kind === AliasTargetKind.Symbol) {
    const target2 = target.value;
    return { kind: AliasTargetKind.Symbol, value: files.canonical(target2) };
  }
  return target;
}

/**
 * `errorOnImplicitAnyModule` with `isError`: reports 7016 at `at` for `spec`, which is one of `file`'s
 * `untypedImports` in `mode`.
 */
export function errorOnImplicitAnyModule(self: Checker, file: FileId, spec: SemaAtom, mode: ResolutionMode, at: [FileId, u32, u32]): void {
  const module = self.files.module(file);
  const list = module.untypedImports;
  const all: Lasting<[u32, ResolutionMode][]> = list !== null ? list.all() : [];
  const index = positionFrom(0, all.length, i => {
    const item = all[i];
    return item[0] === spec && item[1] === mode;
  });
  if (index === null) return;
  const untypedImportFiles = module.untypedImportFiles;
  const [path, package_]: [u32, u32 | null] = (untypedImportFiles !== null ? untypedImportFiles.all() : [])[index];
  const atoms = check_Atoms(self);
  const text = atoms.bytes(spec);
  let errorInfo: Pinned<Reported> | null;
  if (package_ !== null && !isRelative(text)) {
    const list = module.untypedImportAlternates;
    const resolutionModes: Lasting<[u32, ResolutionMode, u32][]> = list !== null ? list.all() : [];
    const resolutionModesAlternate = resolutionModes.find(item => item[0] === spec && item[1] === mode) ?? null;
    const alternate: Bytes | null = resolutionModesAlternate !== null ? atoms.bytes(resolutionModesAlternate[2]) : null;
    const hint = moduleNotFoundHint(self, text, atoms.bytes(package_), alternate);
    errorInfo = Reported.new(at, hint.code, hint.args);
  } else {
    errorInfo = null;
  }
  const args: Arg = { kind: ArgKind.Atom, value: spec };
  const args2: Arg = { kind: ArgKind.Path, value: atoms.bytes(path) };
  const diagnostic = pinned(newDiagnosticChain(self, errorInfo, at, 7016, [args, args2]));
  diagnostic.subject = { kind: DiagnosticSubjectKind.ModuleSpecifier, value: spec } as DiagnosticSubject;
  addDiagnostic(self, diagnostic);
}

/**
 * `getModeForUsageLocation` for the argument of `require(spec)`: CommonJS. If the loader didn't resolve `spec` as
 * CommonJS, falls back to the first mode it did resolve it in, in the order of `Files.moduleOfSpecifier`.
 */
function requireResolutionMode(self: Checker, file: FileId, spec: SemaAtom): ResolutionMode {
  const module = self.files.module(file);
  const all: Lasting<ResolutionMode[]> = [ResolutionMode.Require, module.defaultMode, ResolutionMode.Import, ResolutionMode.None];
  const found =
    all.find(
      item =>
        module.imports.containsKey([spec, item]) ||
        (module.untypedImports !== null ? module.untypedImports.all() : []).some(other => other[0] === spec && other[1] === item),
    ) ?? null;
  return found ?? ResolutionMode.Require;
}

/**
 * `getExternalModuleRequireArgument`: the argument of `require("m")` and its text, if
 * `IsVariableDeclarationInitializedToRequire` is true for `decl`: JavaScript, no `export`, no type annotation, and
 * the initializer is the call itself.
 */
export function externalModuleRequireArgument(self: Checker, file: FileId, decl: VarDeclId): [ExprId, SemaAtom] | null {
  const hir = checkerHir(self, file);
  if (checkerBound(self, file).requiredBy(hir, hir.varDecls[decl].pat) === null) return null;
  return requireCallArgument(hir, hir.varDecls[decl].init);
}

/**
 * `symbol.ValueDeclaration` of the symbol the identifier `e` resolves to, if that's a `var`, `let` or `const` of
 * this file. Returns the binding name and the declaration that contains it.
 */
function valueDeclarationOfVariable(self: Checker, file: FileId, e: ExprId): [PatId, VarDeclId] | null {
  const bound = checkerBound(self, file);
  const s = bound.symbols.get(bound.symbolOfExpr(e));
  if (s === null) return null;
  // `isParameter`, `isAlias`
  if ((s.flags & SYM_FLAGS_VARIABLE) === 0 || (s.flags & (SYM_FLAGS_PARAMETER | SYM_FLAGS_ALIAS)) !== 0) return null;
  const sym = self.files.sym(file, bound.symbolOfExpr(e));
  const valueDeclaration = self.files.valueDeclaration(sym);
  if (!(valueDeclaration !== null && valueDeclaration[1].kind === DeclKind.Var)) return null;
  const of = valueDeclaration[0];
  const pat = getValueOfDecl(valueDeclaration[1]);
  // In an augmentation or another file it's ambient or an outer variable, so it's initialized either way.
  if (of !== file || valueOfOtherDeclaration(self, file, e) !== null) return null;
  const declaration = rootDeclaration(bound, pat);
  if (declaration.kind === PatParentKind.Var) return [pat, declaration.value];
  return null;
}

/** True if `stmt` declares the variable of a `for`-`in` or a `for`-`of`. */
function declaresLoopVariable(self: Checker, file: FileId, stmt: StmtId): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const parentOfStmt = bound.parentOfStmt(stmt);
  if (parentOfStmt.kind === ParentKind.Stmt) {
    const owner = parentOfStmt.value;
    const kind = hir.stmts[owner].kind;
    const holds =
      kind.kind === StmtKindTag.ForIn && kind.left === stmt ? true : kind.kind === StmtKindTag.ForOf && kind.left === stmt ? true : false;
    if (holds) return true;
  }
  return false;
}

/**
 * `checkIdentifier`: true if the variable that the identifier `e` reads, whose type is `declared`, is assumed to
 * be initialized at the start of its control flow container (`assumeInitialized`).
 */
export function assumesInitialized(self: Checker, file: FileId, e: ExprId, declared: TypeId): boolean {
  const isAutomatic = self.isAutomaticType(declared);
  if (
    !isAutomatic &&
    (!reportsNullChecks(self, file) || declared === TYPE_ID_UNKNOWN || declared === TYPE_ID_VOID || isAny(self, declared))
  )
    return true;
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const parent = bound.parentOfExpr(e);
  if (hir.kind === FileKind.Declaration || parent.kind === ParentKind.None) return true;
  const valueDeclaration = valueDeclarationOfVariable(self, file, e);
  if (valueDeclaration === null) return true;
  const [pat, d] = valueDeclaration;
  const decl = hir.varDecls[d];
  const stmt = bound.varStmt[d];
  // The variable of a `catch` clause is initialized with the thrown value.
  if ((decl.flags & (FLAGS_AMBIENT | FLAGS_DEFINITE)) !== 0 || stmtIdIsNone(stmt) || hir.stmts[stmt].kind.kind !== StmtKindTag.Var)
    return true;
  // `x!`, but not `(x)!`: only the immediate syntactic parent counts.
  if (parent.kind === ParentKind.Expr) {
    const x = parent.value;
    if (hir.exprs[x].kind.kind === ExprKindTag.NonNull && !isParenthesized(hir, e)) return true;
  }
  // `isSameScopedBindingElement`. FOR SPEED: nodes in the pattern are numbered before the initializer.
  if (decl.pat !== pat && e < decl.init) {
    const bindingElement = hir.findAncestorKind(hir.node<ExprId>(e, exprIdToNode), Kind.BindingElement);
    if (nodeIsSome(bindingElement) && hir.getRootDeclaration(bindingElement) === hir.node<VarDeclId>(d, varDeclIdToNode)) return true;
  }
  // `isOuterVariable`, which uses the flow container before it's moved out of function expressions.
  const declaredIn = bound.parentOfStmt(stmt);
  if (containerEq(getControlFlowContainer(self, file, parent), getControlFlowContainer(self, file, declaredIn)))
    return !isAutomatic && (bound.isInTypeQuery(e) || hir.isInAmbientOrTypeNode(hir.node<ExprId>(e, exprIdToNode)));
  // It's an outer variable, so what's been assigned by the time this code runs is unknown, unless it's never
  // assigned.
  return (
    !isNeverInitialized(self, file, e) ||
    (!isAutomatic && (bound.isInTypeQuery(e) || hir.isInAmbientOrTypeNode(hir.node<ExprId>(e, exprIdToNode))))
  );
}

/** `isNeverInitialized` of `checkIdentifier`, for the identifier `e`. */
function isNeverInitialized(self: Checker, file: FileId, e: ExprId): boolean {
  return isDeclaredWithoutInitializer(self, file, e) && !self.isSymbolAssignedDefinitely(file, checkerBound(self, file).symbolOfExpr(e));
}

/** `isMutableLocalVariableDeclaration` */
export function isMutableLocalVariableDeclaration(self: Checker, file: FileId, d: VarDeclId): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const stmt = bound.varStmt[d];
  // `IsGlobalSourceFile`
  const holds =
    hir.varDecls[d].kind === VarKind.Let &&
    (hir.varDecls[d].flags & FLAGS_EXPORT) === 0 &&
    !(
      stmtIdIsSome(stmt) &&
      hir.stmts[stmt].kind.kind === StmtKindTag.Var &&
      bound.parentOfStmt(stmt).kind === ParentKind.File &&
      !self.files.module(file).isModule()
    );
  return holds;
}

/**
 * `checkPropertyInitialization`. Reports 2564: a property that requires a value has no initializer and isn't
 * definitely assigned in the constructor.
 */
export function checkPropertyInitialization(self: Checker, file: FileId, c: ClassId): void {
  const hir = checkerHir(self, file);
  const class_ = hir.classes[c];
  if (
    !reportsNullChecks(self, file) ||
    !moduleOptions(self, file).strictPropertyInitialization ||
    hir.kind === FileKind.Declaration ||
    (class_.flags & FLAGS_AMBIENT) !== 0
  )
    return;
  const from = class_.members.start;
  const end = (class_.members.start + class_.members.len) >>> 0;
  let found: u32 | null = null;
  for (let i = from; i < end; i++) {
    const m = memberIdFrom(i);
    if (hir.members[m].kind === MemberKind.Constructor && hir.fns[hir.members[m].func].body.kind !== FnBodyKind.None) {
      found = m;
      break;
    }
  }
  const constructor_ = found !== null ? hir.members[found].func : null;
  const fromStart = class_.members.start;
  const end2 = (class_.members.start + class_.members.len) >>> 0;
  for (let i = fromStart; i < end2; i++) {
    const m = memberIdFrom(i);
    const member = hir.members[m];
    if (
      member.kind !== MemberKind.Property ||
      exprIdIsSome(member.init) ||
      (member.flags & (FLAGS_STATIC | FLAGS_ABSTRACT | FLAGS_AMBIENT | FLAGS_DEFINITE | FLAGS_LITERAL_NAME)) !== 0
    )
      continue;
    // The symbol's name, and `getTypeOfSymbol` of the declaration: the declared type, with `this`
    // uninstantiated.
    let name: u32 | null;
    const atom = declaredMemberName(self, file, member.key);
    let ty: u32 | null;
    if (atom !== null) {
      const sym = classSym(self, file, c);
      const instance = declaredType(self, sym);
      const ref = propRef(self, instance, atom);
      if (ref === null) continue;
      const prop = ref[0];
      // A symbol's declarations share one type: `m: string = ""; m?: number` has type `string`. A
      // declaration that `declareSymbolEx` rejected has its own symbol.
      const own = symbolIdIsSome(checkerBound(self, file).memberSymbol[m]) ? symbolOfMember(self, file, m) : null;
      const source = prop.source;
      const ty2 =
        source.kind === PropSourceKind.Symbol && own !== null && own.equals(source.value)
          ? typeOfProp(self, prop, MAPPER_ID_IDENTITY)
          : null;
      name = atom;
      ty = ty2;
    } else {
      if (atom === null && member.key.kind === PropKeyKind.Computed) {
        // `[k]: T` is checked whatever `k` is.
        name = null;
        ty = null;
      } else {
        // The type includes `undefined`, except for an `accessor` field.
        continue;
      }
    }
    let ty2: TypeId;
    if (ty !== null) {
      ty2 = ty;
    } else {
      if (ty === null && (member.flags & FLAGS_OPTIONAL) !== 0 && (member.flags & FLAGS_ACCESSOR) === 0) continue;
      ty2 = typeOfMemberDeclaration(self, file, m);
    }
    if (ty2 === TYPE_ID_BLANK || ty2 === TYPE_ID_UNKNOWN || isAny(self, ty2) || containsUndefined(self, ty2)) continue;
    // `isPropertyInitializedInConstructor`: the reference is `this.name`, or `this[k]` for the name `[k]`,
    // whatever symbol that declares.
    let isAssigned: boolean;
    if (constructor_ !== null) {
      const memberKey = member.key;
      const key: AccessKey | null =
        memberKey.kind === PropKeyKind.Computed
          ? self.accessKey(file, memberKey.value)
          : name !== null
            ? { kind: AccessKeyKind.Name, value: name }
            : null;
      if (key !== null) isAssigned = self.isAssignedInConstructor(file, constructor_, key, ty2);
      else isAssigned = false;
    } else {
      isAssigned = false;
    }
    if (!isAssigned) {
      // `DeclarationNameToString`
      const start = member.namePos;
      const end = endOfMemberName(self, file, m);
      const name: Arg = { kind: ArgKind.Bytes, value: cut(cowDeref_U8s(hir.text), start, end) };
      errorAt(self, [file, start, end], 2564, [name]);
    }
  }
}

/** `getControlFlowContainer` for a direct child of `parent`. */
export function getControlFlowContainer(self: Checker, file: FileId, parent: Parent): Container {
  // As in `enclosingScopeOfExpr`.
  const bound = checkerBound(self, file);
  let steps: usize = 0;
  const passed = pinned(new Vec<Passed>());
  let container: Container;
  outer: for (;;) {
    const parent2 = parent;
    let func: FnId;
    matched: {
      switch (parent2.kind) {
        case ParentKind.FnBody:
          func = parent2.value;
          break matched;
        case ParentKind.ParamDefault: {
          const p = parent2.value;
          func = bound.paramFn[p];
          break matched;
        }
        case ParentKind.MemberInit: {
          const m = parent2.value;
          if (bound.memberOwner[m].kind === MemberOwnerKind.Class) {
            container = { kind: ContainerKind.Member, value: m };
            break outer;
          }
          break;
        }
        case ParentKind.Module:
          container = { kind: ContainerKind.Module, value: parent2.value };
          break outer;
        case ParentKind.File:
          container = { kind: ContainerKind.File };
          break outer;
        case ParentKind.None:
          container = { kind: ContainerKind.Other };
          break outer;
      }
      if (steps >= UNCACHED_STEPS) {
        const at = passedOf(parent);
        if (at !== null) {
          const known = self.containersInside.lookUp([file, at]);
          if (known !== undefined) {
            container = known;
            break;
          }
          passed.push(at);
        }
      }
      steps++;
      const parent4 =
        parent.kind === ParentKind.Expr && exprIdIsSome(parent.value)
          ? bound.parentOfExpr(parent.value)
          : parent.kind === ParentKind.Stmt && stmtIdIsSome(parent.value)
            ? bound.parentOfStmt(parent.value)
            : parentOfNode(self, file, parent);
      parent = parent4;
      continue;
    }
    const it = immediatelyInvokedContainer(self, file, func);
    if (it !== null) {
      parent = it;
    } else {
      container = { kind: ContainerKind.Fn, value: func };
      break;
    }
  }
  if (passed.length !== 0) {
    const known = self.containersInside;
    for (const item of passed.all()) known.insert([file, item], container);
  }
  return container;
}

const UNCACHED_STEPS: usize = 32;

/**
 * `node.Parent` of the node that `parent` represents, as far as `Parent` can express it. Patterns are skipped.
 * Returns `Parent.None` for a member of a type literal and for a function type, whose parents aren't stored.
 */
export function parentOfNode(self: Checker, file: FileId, parent: Parent): Parent {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  let p: PropId;
  let p2: PatPropId;
  let m: MemberId;
  arm3: {
    arm2: {
      switch (parent.kind) {
        case ParentKind.None:
        case ParentKind.File:
          return { kind: ParentKind.None };
        case ParentKind.Expr:
          if (exprIdIsNone(parent.value)) return { kind: ParentKind.None };
          return bound.parentOfExpr(parent.value);
        case ParentKind.Stmt:
          if (stmtIdIsNone(parent.value)) return { kind: ParentKind.None };
          return bound.parentOfStmt(parent.value);
        case ParentKind.VarInit: {
          const d = parent.value;
          return { kind: ParentKind.Stmt, value: bound.varStmt[d] };
        }
        case ParentKind.Prop:
          p = parent.value;
          break;
        case ParentKind.PropKey:
          p = parent.value;
          break;
        case ParentKind.Case: {
          const c = parent.value;
          return { kind: ParentKind.Stmt, value: bound.caseStmt[c] };
        }
        case ParentKind.FnBody: {
          const f = parent.value;
          const owner = bound.fns[f].owner;
          switch (owner.kind) {
            case FnOwnerKind.Expr:
              return { kind: ParentKind.Expr, value: owner.value };
            case FnOwnerKind.Stmt:
              return { kind: ParentKind.Stmt, value: owner.value };
            case FnOwnerKind.Member: {
              const m = owner.value;
              const item = bound.memberOwner[m];
              const parent: Parent =
                item.kind === MemberOwnerKind.Class
                  ? classOwnerToParent(bound.classOwner[item.value])
                  : item.kind === MemberOwnerKind.Interface
                    ? { kind: ParentKind.Stmt, value: hir.interfaces[item.value].stmt }
                    : { kind: ParentKind.None };
              return parent;
            }
            default:
              return { kind: ParentKind.None };
          }
        }
        case ParentKind.ParamDefault: {
          const p = parent.value;
          const f = bound.paramFn[p];
          const owner = bound.fns[f].owner;
          switch (owner.kind) {
            case FnOwnerKind.Expr:
              return { kind: ParentKind.Expr, value: owner.value };
            case FnOwnerKind.Stmt:
              return { kind: ParentKind.Stmt, value: owner.value };
            case FnOwnerKind.Member: {
              const m = owner.value;
              const x = bound.memberOwner[m];
              const parent: Parent =
                x.kind === MemberOwnerKind.Class
                  ? classOwnerToParent(bound.classOwner[x.value])
                  : x.kind === MemberOwnerKind.Interface
                    ? { kind: ParentKind.Stmt, value: hir.interfaces[x.value].stmt }
                    : { kind: ParentKind.None };
              return parent;
            }
            default:
              return { kind: ParentKind.None };
          }
        }
        case ParentKind.MemberInit: {
          const m = parent.value;
          const x = bound.memberOwner[m];
          const parent2: Parent =
            x.kind === MemberOwnerKind.Class
              ? classOwnerToParent(bound.classOwner[x.value])
              : x.kind === MemberOwnerKind.Interface
                ? { kind: ParentKind.Stmt, value: hir.interfaces[x.value].stmt }
                : { kind: ParentKind.None };
          return parent2;
        }
        case ParentKind.PatPropDefault:
          p2 = parent.value;
          break arm2;
        case ParentKind.PatKey:
          p2 = parent.value;
          break arm2;
        case ParentKind.PatElemDefault: {
          const p = parent.value;
          const pat = hir.patElems[p].pat;
          const declaration = rootDeclaration(bound, pat);
          const declarationParent: Parent =
            declaration.kind === PatParentKind.Var
              ? { kind: ParentKind.VarInit, value: declaration.value }
              : declaration.kind === PatParentKind.Param
                ? { kind: ParentKind.ParamDefault, value: declaration.value }
                : { kind: ParentKind.None };
          return declarationParent;
        }
        case ParentKind.MethodKey: {
          const p = parent.value;
          // A member's or parameter's name and decorators are its children.
          const kind = hir.exprs[hir.props[p].value].kind;
          if (kind.kind === ExprKindTag.Fn) return { kind: ParentKind.FnBody, value: kind.value };
          return { kind: ParentKind.None };
        }
        case ParentKind.MemberKey:
          m = parent.value;
          break arm3;
        case ParentKind.MemberDecorator:
          m = parent.value;
          break arm3;
        case ParentKind.ParamDecorator:
          return { kind: ParentKind.ParamDefault, value: parent.value };
        case ParentKind.ClassExtends: {
          const c = parent.value;
          return classOwnerToParent(bound.classOwner[c]);
        }
        case ParentKind.ClassDecorator: {
          const c = parent.value;
          return classOwnerToParent(bound.classOwner[c]);
        }
        case ParentKind.EnumInit: {
          const m = parent.value;
          const list = bound.enumMemberOwner;
          const id = (list !== null ? list.all() : [])[m];
          const enums = hir.enums;
          return { kind: ParentKind.Stmt, value: (enums !== null ? enums.all() : [])[id].stmt };
        }
        case ParentKind.Module: {
          const m = parent.value;
          const list = hir.modules;
          return { kind: ParentKind.Stmt, value: (list !== null ? list.all() : [])[m].stmt };
        }
      }
      return { kind: ParentKind.Expr, value: bound.propOwner[p] };
    }
    const pat = hir.patProps[p2].value;
    const declaration = rootDeclaration(bound, pat);
    const declarationParent: Parent =
      declaration.kind === PatParentKind.Var
        ? { kind: ParentKind.VarInit, value: declaration.value }
        : declaration.kind === PatParentKind.Param
          ? { kind: ParentKind.ParamDefault, value: declaration.value }
          : { kind: ParentKind.None };
    return declarationParent;
  }
  if (fnIdIsSome(hir.members[m].func)) return { kind: ParentKind.FnBody, value: hir.members[m].func };
  return { kind: ParentKind.MemberInit, value: m };
}

/** The part of `isNeverInitialized` that comes before `isSymbolAssignedDefinitely`. */
function isDeclaredWithoutInitializer(self: Checker, file: FileId, e: ExprId): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const valueDeclaration = valueDeclarationOfVariable(self, file, e);
  if (valueDeclaration === null) return false;
  const pat = valueDeclaration[0];
  const d = valueDeclaration[1];
  const decl = hir.varDecls[d];
  const stmt = bound.varStmt[d];
  const holds = decl.pat === pat && stmtIdIsSome(stmt) && hir.stmts[stmt].kind.kind === StmtKindTag.Var;
  return (
    holds &&
    !declaresLoopVariable(self, file, stmt) &&
    exprIdIsNone(decl.init) &&
    (decl.flags & FLAGS_DEFINITE) === 0 &&
    isMutableLocalVariableDeclaration(self, file, d)
  );
}

/**
 * `getControlFlowContainer`: a static block isn't function-like, and an immediately invoked function expression
 * (`GetImmediatelyInvokedFunctionExpression`), `async` or not, belongs to the enclosing container. Returns the
 * class or the call if `f` is one of these.
 */
function immediatelyInvokedContainer(self: Checker, file: FileId, f: FnId): Parent | null {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const kind = hir.fns[f].kind;
  const owner = bound.fns[f].owner;
  if (kind === FnKind.StaticBlock && owner.kind === FnOwnerKind.Member) {
    const m = owner.value;
    const item = bound.memberOwner[m];
    if (item.kind === MemberOwnerKind.Class) {
      const c = item.value;
      return classOwnerToParent(bound.classOwner[c]);
    }
    return null;
  }
  if ((kind === FnKind.Expr || kind === FnKind.Arrow) && owner.kind === FnOwnerKind.Expr) {
    const e = owner.value;
    if (isImmediatelyInvoked(self, file, f)) return bound.parentOfExpr(e);
  }
  return null;
}

/**
 * `getResolvedSymbol`, where `resolveName` finds nothing for the identifier `e`. The check of the file that `e` is in
 * always reports it. TypeScript 7.0 reports it on the first call, and loses it if that's while a type is printed two
 * messages deep.
 */
export function noteUnresolvedIdentifier(self: Checker, file: FileId, e: ExprId, name: SemaAtom): void {
  // `checkExportAssignment` doesn't check the expression if the statement is misplaced.
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const parentOfExpr = bound.parentOfExpr(e);
  if (parentOfExpr.kind === ParentKind.Stmt) {
    const s = parentOfExpr.value;
    const kind = hir.stmts[s].kind;
    if (kind.kind === StmtKindTag.ExportAssign || kind.kind === StmtKindTag.ExportDefault) {
      if (bound.parentOfStmt(s).kind !== ParentKind.File) keepUntilChecked(self);
    }
  }
  keepUnreachedJsdocUntilChecked(self, file, hir.exprs[e].pos);
  noteLookForIdentifier(self, file, e, name);
  if (self.task.file !== file) {
    noteErrorIn(self, file);
    // `checkWithStatement` doesn't check the body, so that file's `checkFile` only evaluates `e` if it's told.
    if (fileInIsInWith(hir, hir.exprs[e].pos)) self.p.deferredNodes.insert(self.task, [file, e], true, newStored());
  }
  self.unresolvedIdentifiers.push([file, e, name]);
  // Inside two messages, the errors of the aliases would be discarded.
  if (self.serializationLevel < MAX_SERIALIZATION_LEVEL) resolveAliasesInReach(self, file, e, name);
}

/**
 * `getSuggestedSymbolForNonexistentSymbol` resolves the aliases in reach of the identifier `e`, while the query
 * that checks `e` is in progress. If the target of one of them depends on that query, it's circular.
 */
function resolveAliasesInReach(self: Checker, file: FileId, e: ExprId, name: SemaAtom): void {
  const files = self.files;
  const bound = checkerBound(self, file);
  // `getTargetOfAliasLikeExpression` runs before any types are known. See `reportUnresolvedIdentifierIf`.
  if (self.stack.length === 0 || files.failedLookupsOf(file, e).length !== 0 || suggestedlibsContainsKey(check_Atoms(self).bytes(name)))
    return;
  if (self.aliasesOfProperties[0] !== file) {
    const until = unresolvedUntil(self, file);
    const firstMarks = until === 0 ? pinned(new Vec<[Sym, u32]>()) : pinned(firstMarksOfMissing(self, file));
    self.aliasesOfProperties = [file, until, firstMarks];
  }
  const i = searchBy(bound.freeIdents, x => exprIdCmp(x[0], e));
  if (!!(i instanceof ThrownUsize)) return;
  const scope = bound.freeIdents[i][1];
  // `checkAndReportErrorForUsingNamespaceAsTypeOrValue`, `checkAndReportErrorForUsingTypeAsValue`: there's no
  // suggestion for a name that has another meaning.
  const pos = checkerHir(self, file).exprs[e].pos;
  // `checkAndReportErrorForInvalidInitializer`
  const holds =
    pos >= self.aliasesOfProperties[1] ||
    isPrimitiveTypeName(check_Atoms(self).bytes(name)) ||
    files.resolveName(file, scope, name, 0x7fffffff) !== null ||
    files.resolve(file, scope, name, SYM_FLAGS_VALUE, true) instanceof ThrownU32AndMemberId;
  if (holds) return;
  // The check of an earlier file resolves the aliases. The file's own check doesn't resolve the ones in reach of a
  // name that it has marked.
  let marked: Pinned<Vec<Sym>> = new Vec<Sym>();
  const visited = self.task.file;
  if (visited !== null && visited === file) {
    const all: Lasting<[Sym, u32][]> = self.aliasesOfProperties[2].all();
    const vec = pinned(new Vec<Sym>());
    for (const item of all) {
      if (!(pos >= item[1])) continue;
      vec.push(item[0]);
    }
    marked = vec;
    if (marked.length !== 0) {
      keepUntilChecked(self);
      const files = self.files;
      const hir = checkerHir(self, file);
      const fileBound = checkerBound(self, file);
      const iterator: Pinned<Successors<ScopeId>> = new Successors<ScopeId>(scopeIdSome(scope), at =>
        scopeIdSome(fileBound.scopes[at].parent),
      );
      let found: boolean = true;
      outer: for (let next: ScopeId | null = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
        const table = fileBound.table(fileBound.scopes[next].locals);
        for (const [, id] of table) {
          const decls = fileBound.symbol(id).decls;
          const decl = decls.length > 0 ? decls[0] : null;
          const sym: [Sym, ImportEqualsId] | null =
            decl !== null && decl.kind === DeclKind.ImportEquals ? [files.sym(file, id), decl.value] : null;
          if (sym === null) continue;
          const alias = sym[0];
          const i2 = sym[1];
          const list = hir.importEquals;
          const importEqualsTarget = (list !== null ? list.all() : [])[i2].target;
          if (!(importEqualsTarget.kind === ImportEqualsTargetKind.Entity && files.resolveAlias(alias) === null)) continue;
          const x = sym[0];
          if (!marked.all().some(other => other.equals(x))) {
            found = false;
            break outer;
          }
        }
      }
      if (found) return;
    }
  } else if (visited !== null) {
    const list = bound.importEqualsScope;
    if ((list !== null ? list.all() : []).length !== 0 && !isCheckedNoLaterThan(self, visited, file)) keepUntilChecked(self);
  }
  const isInTypeQuery = bound.isInTypeQuery(e);
  // FOR SPEED: the aliases in reach are resolved one after the other, not each from the one before.
  if (isInTypeQuery && self.reportingNonexistent.all().some(x => checkerBound(self, x[0]).isInTypeQuery(x[1]))) return;
  if (isPrefixKnownToBeMissing(self, file, e, name)) return;
  // `links.resolvedSymbol` isn't set yet, so a query that gets to `e` again looks it up again, without the aliases
  // in progress.
  // An access of the identifier has the error type then, too.
  const outer = self.reportingNonexistent.length;
  const hir = checkerHir(self, file);
  const depth = self.stack.length;
  self.resolvingAliasesInReach.push(depth);
  self.reportingNonexistent.push([file, e, depth]);
  let accessed: ExprId = e;
  for (;;) {
    const parentOfExpr = bound.parentOfExpr(accessed);
    if (parentOfExpr.kind !== ParentKind.Expr) break;
    const access = parentOfExpr.value;
    const kind = hir.exprs[access].kind;
    if (!(kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index)) break;
    if (kind.obj !== accessed) break;
    self.reportingNonexistent.push([file, access, depth]);
    accessed = access;
  }
  // `checkVariableLikeDeclaration` and `checkTypeParameter` check a type node before they ask for the type, so none of
  // the queries in progress are.
  const resolutionStart = self.resolutionStart;
  if (isInTypeQuery) self.resolutionStart = depth as usize;
  // The target of a global alias is a module. `tryResolveAlias` returns `null` for an alias in progress.
  const before = self.cycles;
  const before2 = self.taints;
  const isCacheable = marked.length === 0 && self.aliasTargetsInProgress.length === 0 && !isAnyAliasTargetInProgress(self);
  const known = pinned(self.suggestionsAmongGlobals.moved());
  self.suggestionsAmongGlobals.become(SuggestionCache.default());
  const found = pinned(SuggestionCache.default());
  {
    const atoms2 = check_Atoms(self).bytes(name);
    const room = pinned(new AliasesInReach(self, marked.moved()));
    filesSuggestedSymbolForNonexistentSymbol(
      files,
      [file, scope],
      [name, atoms2],
      SYM_FLAGS_VALUE | SYM_FLAGS_EXPORT_VALUE,
      new AliasesInReachAsSuggestionLookup(room),
      { kind: SuggestionGlobalsKind.Skipped, value: isCacheable ? [known, found] : null },
    );
  }
  // `reportUnresolvedIdentifiers` finds the same, unless something in progress was asked for.
  if (self.cycles === before && self.taints === before2) {
    const { keys, values } = found.amongLocals.rows;
    for (let i = 0; i < keys.length; i++) known.amongLocals.insert(keys.room[i], values.room[i]);
  }
  self.suggestionsAmongGlobals.become(known);
  self.resolutionStart = resolutionStart;
  self.reportingNonexistent.truncate(outer);
  self.resolvingAliasesInReach.length > 0 ? self.resolvingAliasesInReach.pop() : null;
}

/**
 * `addLazyDiagnostic`, which wraps `onFailedToResolveSymbol` in checker.ts. Choosing the message queries class
 * members, which would close a cycle with a query in flight. So it's reported when no query is in flight.
 *
 * Only for the file being checked. No other task stores an unresolved identifier's entry
 * (`hasSideEffectForCheckFile`), so another file's `checkFile` evaluates its own identifiers itself, before
 * its last call of this function. The exception is an operand of `typeof` in a JSDoc type that `checkSourceFile`
 * doesn't reach. The type has an entry.
 */
export function reportUnresolvedIdentifiers(self: Checker): void {
  while (self.unresolvedIdentifiers.length !== 0) {
    const unresolved = pinned(self.unresolvedIdentifiers.taken());
    unresolved.retain((given): boolean => {
      const file = given[0];
      const e = given[1];
      const visited = self.task.file;
      return visited !== null && (visited === file || reportsIdentifierOfLaterFile(self, visited, file, e));
    });
    sharedSortUnstableByKey(unresolved.all(), (u: [FileId, ExprId, SemaAtom]): [FileId, ExprId] => [u[0], u[1]], fileIdAndExprIdCmpOrd2);
    unresolved.dedup((x, y) => x[0] === y[0] && x[1] === y[1]);
    const all = unresolved.all();
    for (const [file, e, name] of all) reportUnresolvedIdentifier(self, file, e, name);
  }
}

/** `getResolvedSymbol`, where `resolveName` finds nothing: `name`, the identifier `e`, doesn't resolve to a value. */
function reportUnresolvedIdentifier(self: Checker, file: FileId, e: ExprId, name: SemaAtom): void {
  const from = self.reported.length;
  reportUnresolvedIdentifierIf(self, file, e, name, true);
  const at = checkerHir(self, file).exprs[e].pos;
  const all = self.reported.all();
  for (let i = from; i < all.length; i++) {
    const diagnostic = all[i];
    diagnostic.isDroppedByFirst = diagnostic.file === file && diagnostic.start === at;
  }
}

/**
 * `isChecked` selects which identifiers are reported: those that `checkSourceFile` resolves if true, those that
 * it doesn't if false.
 */
export function reportUnresolvedIdentifierIf(self: Checker, file: FileId, e: ExprId, name: SemaAtom, isChecked: boolean): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const f = (idents: Lasting<[ExprId, ScopeId][]>): ScopeId | null => {
    const i = searchBy(idents, x => exprIdCmp(x[0], e));
    if (!!(i instanceof ThrownUsize)) return null;
    return idents[i][1];
  };
  const scopeId = f(bound.freeIdents);
  let scopeId2: ScopeId | null;
  if (scopeId !== null) {
    scopeId2 = scopeId;
  } else {
    const f2 = (idents: Lasting<[ExprId, ScopeId][]>): ScopeId | null => {
      const i = searchBy(idents, x => exprIdCmp(x[0], e));
      if (!!(i instanceof ThrownUsize)) return null;
      return idents[i][1];
    };
    scopeId2 = f2(bound.aliasIdents);
  }
  if (scopeId2 === null) return;
  const scope = scopeId2 as u32;
  // `await x` where it isn't allowed: the parser treated the keyword as an identifier and already reported the
  // error.
  if (name === KNOWN_await && fileInHasDiagnostic(hir, hir.exprs[e].pos, 1308)) return;
  const other = SYM_FLAGS_TYPE | SYM_FLAGS_NAMESPACE;
  let isResolvedByCheck = !bound.isUnchecked(e);
  if (isResolvedByCheck) {
    const parentOfExpr = bound.parentOfExpr(e);
    done: {
      if (parentOfExpr.kind === ParentKind.Stmt) {
        const s = parentOfExpr.value;
        const kind = hir.stmts[s].kind;
        if (kind.kind === StmtKindTag.ExportAssign || kind.kind === StmtKindTag.ExportDefault) {
          const parentOfStmt = bound.parentOfStmt(s);
          let holds: boolean;
          done2: {
            if (parentOfStmt.kind === ParentKind.Module) {
              const m = parentOfStmt.value;
              const list = hir.modules;
              const moduleName = (list !== null ? list.all() : [])[m].name;
              if (moduleName.kind === ModuleNameKind.Ident) {
                holds = true;
                break done2;
              }
            }
            holds = false;
          }
          if (holds || (!isParenthesized(hir, e) && self.files.resolveName(file, scope, name, other) !== null)) {
            // `checkExportAssignment`: `export = A` and `export default A` resolve `A` with any meaning, while
            // `(A)` is checked as an expression. In a namespace they're invalid, and neither is checked.
            isResolvedByCheck = false;
            break done;
          }
        }
      }
      isResolvedByCheck = !isNameWithObjectAssignmentInitializer(self, file, e);
    }
  }
  if (isResolvedByCheck !== isChecked) return;
  const location = hir.node<ExprId>(e, exprIdToNode);
  const result = self.files.resolve(file, scope, name, SYM_FLAGS_VALUE, true);
  if (result instanceof ThrownU32AndMemberId) {
    const error = result.error;
    checkAndReportErrorForInvalidInitializer(self, file, location, scope, name, SYM_FLAGS_VALUE, error);
    return;
  }
  const message = getCannotFindNameDiagnosticForName(self, file, location, name);
  const meaning = SYM_FLAGS_VALUE | SYM_FLAGS_EXPORT_VALUE;
  // `getTargetOfAliasLikeExpression` runs `checkExpressionCached` while aliases are in progress, and a
  // second time if that interrupts the first.
  const lookups = self.files.failedLookupsOf(file, e);
  const all: Lasting<Lasting<Sym[]>[]> = lookups.length === 0 ? [[]] : [];
  {
    for (const lookup of lookups) {
      const inProgress = lookup.aliasesInProgress;
      const outer = self.aliasTargetsInProgress.length;
      for (const alias of inProgress) {
        if (!isMisplacedImportAliasUnresolved(self, file, alias)) self.aliasTargetsInProgress.push(alias);
      }
      onFailedToResolveSymbol(self, file, location, scope, name, meaning, message);
      self.aliasTargetsInProgress.truncate(outer);
    }
    for (const inProgress of all) {
      const outer = self.aliasTargetsInProgress.length;
      for (const alias of inProgress) {
        if (!isMisplacedImportAliasUnresolved(self, file, alias)) self.aliasTargetsInProgress.push(alias);
      }
      onFailedToResolveSymbol(self, file, location, scope, name, meaning, message);
      self.aliasTargetsInProgress.truncate(outer);
    }
  }
}

/**
 * `getResolvedSymbol` for the identifiers named `arguments` that aren't expressions. Only
 * `containsArgumentsReference` resolves them.
 */
function resolveNamesForArguments(self: Checker, file: FileId): void {
  const name = KNOWN_arguments;
  const list = checkerBound(self, file).namesResolvedForArguments;
  const all: Lasting<[u32, u32, u32][]> = list !== null ? list.all() : [];
  for (const [location, scope, local] of all) {
    if (symbolIdIsSome(local)) {
      // `onSuccessfullyResolvedSymbol`
      checkResolvedBlockScopedVariable(self, file, self.files.sym(file, local), location);
      continue;
    }
    const result = self.files.resolve(file, scope, name, SYM_FLAGS_VALUE, true);
    if (result instanceof ThrownU32AndMemberId) {
      const error = result.error;
      checkAndReportErrorForInvalidInitializer(self, file, location, scope, name, SYM_FLAGS_VALUE, error);
    } else if (result === null) {
      const message = getCannotFindNameDiagnosticForName(self, file, location, name);
      const meaning = SYM_FLAGS_VALUE | SYM_FLAGS_EXPORT_VALUE;
      onFailedToResolveSymbol(self, file, location, scope, name, meaning, message);
    }
  }
}

/**
 * True if `ImportElisionTransformer` runs on `file`: `emitJSFile`, `sourceFileMayBeEmitted`,
 * `importElisionEnabled`, `canCollectSymbolAliasAccessibilityData`.
 */
function elidesImports(self: Checker, file: FileId): boolean {
  const files = self.files;
  const hir = checkerHir(self, file);
  const module = files.module(file);
  const options = files.options;
  const holds =
    options.noEmit ||
    options.emitDeclarationOnly ||
    moduleOptions(self, file).verbatimModuleSyntax ||
    !(hir.kind === FileKind.Ts || hir.kind === FileKind.Tsx);
  return !(holds || hir.isJs || module.isFromExternalLibrary);
}

/**
 * `markIdentifierAliasReferenced`, `markPropertyAliasReferenced`: `getResolvedSymbol` for the identifiers that are
 * emitted as expressions. `isChecked` is passed on to `reportUnresolvedIdentifierIf`. If it's set, only
 * identifiers in a `neverChecked` range are visited. Call it after the passes' diagnostics in those ranges have
 * been removed.
 */
function markIdentifierAliasesReferenced(self: Checker, file: FileId, isChecked: boolean): void {
  const files = self.files;
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const neverChecked = pinned(self.neverChecked.clone());
  // `MarkLinkedReferencesRecursively` doesn't descend into these.
  const isImport = (n: Node): boolean => {
    const data = hir.data(n);
    if (data.kind === NodeDataKind.Stmt) {
      const s = data.value;
      const kind = hir.stmts[s].kind;
      const holds =
        kind.kind === StmtKindTag.Import
          ? true
          : kind.kind === StmtKindTag.ImportEquals
            ? ((hir.importEquals !== null ? hir.importEquals.all() : [])[kind.value].flags & FLAGS_EXPORT) >>> 0 !== FLAGS_EXPORT
            : false;
      if (holds) return true;
    }
    return false;
  };
  const all = bound.freeIdents;
  const aliasIdents = bound.aliasIdents;
  const idents = pinned(new Vec<[u32, u32]>());
  idents.add(all);
  idents.add(aliasIdents);
  const identsAll = idents.all();
  for (const [e, scope] of identsAll) {
    const kind = hir.exprs[e].kind;
    if (kind.kind !== ExprKindTag.Ident) continue;
    const name = kind.value;
    const pos = hir.exprs[e].pos;
    if (isChecked && !neverChecked.all().some(x => pos >= x[0] && pos < x[1])) continue;
    const location = hir.node<ExprId>(e, exprIdToNode);
    const parent = hir.parent(location);
    // `IsValueAliasDeclaration`, which `ImportElisionTransformer` calls for `export = A` and
    // `export default A` in a file or a namespace.
    const isExported =
      hir.withKind(parent) === Kind.ExportAssignment &&
      hir.findAncestor(hir.parent(parent), n => {
        const withKind = hir.withKind(n);
        return !(withKind === Kind.ModuleBlock || withKind === Kind.ModuleDeclaration);
      }) === NODE_FILE;
    const parentOfExpr = bound.parentOfExpr(e);
    if (
      parentOfExpr.kind === ParentKind.None ||
      hir.isAmbient(location) ||
      !(hir.isExpressionNode(location) || hir.withKind(parent) === Kind.ShorthandPropertyAssignment || isExported)
    )
      continue;
    // `getTargetOfAliasLikeExpression` only checks an `A` that has no meaning at all.
    const other = SYM_FLAGS_TYPE | SYM_FLAGS_NAMESPACE;
    if (isExported && files.resolveName(file, scope, name, other) !== null) continue;
    // Same as in `typeOfIdentifier`.
    const sym = resolveIdentifier(self, file, e, name, true);
    let isUnresolved: boolean;
    if (sym instanceof ThrownU32) {
      isUnresolved = true;
    } else if (sym === null) {
      isUnresolved = !(name === KNOWN_arguments && bound.isArgumentsObject(e));
    } else {
      if (sym === null) unreachable();
      isUnresolved = valueSymbolOfIdentifier(self, file, e, name, sym) === null;
    }
    if (isUnresolved && nodeIsNone(hir.findAncestor(parent, isImport))) reportUnresolvedIdentifierIf(self, file, e, name, isChecked);
  }
}

/**
 * `MarkLinkedReferencesRecursively`, which `ImportElisionTransformer` runs before a file is emitted.
 * `markIdentifierAliasReferenced` and `markPropertyAliasReferenced` call `getResolvedSymbol` on every identifier
 * that's emitted as an expression. The check resolves nearly all of them too. Errors for the others only show up
 * in tsgo's test harness, which counts the errors with and without `Emit` (TS-1).
 */
function markLinkedReferencesRecursively(self: Checker, file: FileId): void {
  const files = self.files;
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  if (!elidesImports(self, file)) return;
  // The `q` of `export import r = q`, which the check resolves as a namespace.
  const meaning = SYM_FLAGS_VALUE | SYM_FLAGS_EXPORT_VALUE;
  const list = hir.importEquals;
  const all: Lasting<ImportEquals[]> = list !== null ? list.all() : [];
  for (let i = 0; i < all.length; i++) {
    const import_ = all[i];
    const target = import_.target;
    if (target.kind !== ImportEqualsTargetKind.Entity) continue;
    const names = target.value;
    // `NodeFlagsAmbient`
    let isAmbient2: boolean = (import_.flags & FLAGS_AMBIENT) !== 0;
    if (!isAmbient2) {
      const parentOfStmt = bound.parentOfStmt(import_.stmt);
      done: {
        if (parentOfStmt.kind === ParentKind.Module) {
          const m = parentOfStmt.value;
          const list = hir.modules;
          if (((list !== null ? list.all() : [])[m].flags & FLAGS_AMBIENT) >>> 0 === FLAGS_AMBIENT) {
            isAmbient2 = true;
            break done;
          }
        }
        isAmbient2 = false;
      }
    }
    if ((import_.flags & FLAGS_EXPORT) === 0 || names.len !== 1 || isAmbient2) continue;
    const list = bound.importEqualsScope;
    const scope = (list !== null ? list.all() : [])[i];
    const first = names.at(0);
    const location = hir.node<NameId>(first, nameIdToNode);
    const name = hir.names[first].text;
    if (files.resolveName(file, scope, name, meaning) === null) {
      const message = getCannotFindNameDiagnosticForName(self, file, location, name);
      onFailedToResolveSymbol(self, file, location, scope, name, meaning, message);
    }
  }
  markIdentifierAliasesReferenced(self, file, false);
  // The `this` of `typeof this.a` is an identifier, which `checkTypeQuery` doesn't resolve. It resolves to a
  // `this` parameter, which `bindParameter` declares like any other.
  const types = hir.types;
  for (let i = 0; i < types.length; i++) {
    const node = types[i];
    const kind = node.kind;
    if (kind.kind !== TypeNodeKindTag.Typeof) continue;
    const expr = kind.expr;
    if (exprIdIsNone(expr)) continue;
    const first = firstIdentifier(hir, expr);
    const kind2 = hir.exprs[first].kind;
    if (
      kind2.kind === ExprKindTag.This &&
      !hir.isAmbient(hir.node<ExprId>(first, exprIdToNode)) &&
      files.resolveName(file, bound.typeScope[i], KNOWN_this, meaning) === null
    ) {
      addDiagnostic(self, Reported.new(spanOfToken(self, file, hir.exprs[first].pos), 0x900, sinkHeld(vecOf([Buf.ofText("this")]))));
    }
  }
}

/**
 * The error `resolveEntityName` reports for `names`, which don't resolve. `meaning` is the meaning required of the
 * last name.
 */
export function reportUnresolvedEntityName(self: Checker, file: FileId, scope: ScopeId, names: Span<NameId>, meaning: SymFlags): void {
  const hir = checkerHir(self, file);
  const fromStart = names.start;
  const end = (names.start + names.len) >>> 0;
  if (fromStart >= end) return;
  const first = nameIdFrom(fromStart);
  const location = hir.node<NameId>(first, nameIdToNode);
  const name = hir.names[first].text;
  const meaningOfFirst = names.len > 1 ? SYM_FLAGS_NAMESPACE : meaning;
  const isNamespace = meaningOfFirst === SYM_FLAGS_NAMESPACE;
  // `NodeIsMissing(name)`
  if (name === empty) return;
  const result = resolve(self, file, scope, name, meaningOfFirst, true);
  if (!(result instanceof ThrownU32AndMemberId) && result !== null && names.len > 1) {
    checkQualifiedName(self, file, scope, names, meaning);
    return;
  }
  if (!(result instanceof ThrownU32AndMemberId) && result !== null) return;
  if (result instanceof ThrownU32AndMemberId) {
    const error = result.error;
    checkAndReportErrorForInvalidInitializer(self, file, location, scope, name, meaningOfFirst, error);
    return;
  }
  const message = isNamespace ? 2503 : getCannotFindNameDiagnosticForName(self, file, location, name);
  onFailedToResolveSymbol(self, file, location, scope, name, meaningOfFirst, message);
}

/**
 * `checkAndReportErrorForInvalidInitializer`: reports 2301 or 2844 if there's a `property`. Without one, reports
 * `code`, one of the errors `Resolve` reports itself: 2302, 2467, 2562.
 */
function checkAndReportErrorForInvalidInitializer(
  self: Checker,
  file: FileId,
  location: Node,
  scope: ScopeId,
  name: SemaAtom,
  meaning: SymFlags,
  given: [u32, MemberId],
): void {
  const [code, property] = given;
  if (memberIdIsNone(property)) {
    error<Node>(self, file, location, code, [], nodeToNode);
    return;
  }
  // `result == nil`
  const isArgumentsSymbol =
    name === KNOWN_arguments &&
    (meaning & SYM_FLAGS_VARIABLE) !== 0 &&
    checkerBound(self, file).isInFunctionWithArguments(checkerHir(self, file), scope);
  if (
    !isArgumentsSymbol &&
    self.files.resolveName(file, scope, name, meaning) === null &&
    checkAndReportErrorForMissingPrefix(self, file, location, name)
  )
    return;
  // `DeclarationNameToString`
  const hir = checkerHir(self, file);
  const from = hir.members[property].namePos;
  const to = endOfMemberName(self, file, property);
  const all = cowDeref_U8s(hir.text);
  const args: Arg = { kind: ArgKind.Bytes, value: from <= to && to <= all.length ? cut(all, from, to) : NOTHING };
  const args2: Arg = { kind: ArgKind.Atom, value: name };
  error<Node>(self, file, location, code, [args, args2], nodeToNode);
}

/**
 * The end of the part of `file` where a name that isn't found can be the first to resolve an alias whose target
 * isn't in the symbol tables: the first import or export at the top of the file of a name that isn't found, or the
 * first import from the file itself that resolves such an export. Its check, and whatever asks for the type of the
 * module, resolves the aliases in reach before anything depends on them.
 */
function unresolvedUntil(self: Checker, file: FileId): u32 {
  const files = self.files;
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const end = bound.symbols.len();
  let found: boolean = false;
  for (let i = 0; i < end; i++) {
    const alias = files.sym(file, i >>> 0);
    if ((files.flags(alias) & SYM_FLAGS_ALIAS) === 0) continue;
    if ((files.flags(alias) & SYM_FLAGS_VALUE) === 0 && (files.resolveAlias(alias) === null || files.hasSymbolToCombine(alias))) {
      found = true;
      break;
    }
  }
  if (!found) return 0;
  const module = files.sym(file, bound.fileSymbol);
  const all = SYM_FLAGS_VALUE | SYM_FLAGS_TYPE | SYM_FLAGS_NAMESPACE;
  // Each one's name as an export of the file, and its start if it's an identifier at the top of the file.
  const boundEnd = bound.symbols.len();
  const missing = pinned(new Vec<[u32 | null, u32 | null]>());
  for (let i = 0; i < boundEnd; i++) {
    const alias = files.sym(file, i >>> 0);
    if ((files.flags(alias) & SYM_FLAGS_ALIAS) === 0) continue;
    for (const item of pinned(vecCopied<[u32, Decl]>(listDeref<[FileId, Decl]>(files.declsOf(alias)))).all()) {
      const f = (given: [Sym, [FileId, Decl]]): [SemaAtom | null, u32 | null] | null => {
        const alias = given[0];
        const of = given[1][0];
        const decl = given[1][1];
        let isAccess: boolean = false;
        let s: u32;
        let scope: u32;
        let name: u32;
        let exported: u32;
        matched: {
          if (of !== file) return null;
          switch (decl.kind) {
            case DeclKind.ExportSpec: {
              const x = decl.value;
              if (!hir.exports[hir.exportSpecs[x].export_].hasModuleSpecifier) {
                const export_ = hir.exportSpecs[x].export_;
                s = hir.exports[export_].stmt;
                scope = bound.exportScope[export_];
                name = hir.exportSpecs[x].local;
                exported = hir.exportSpecs[x].exported;
                break matched;
              }
              break;
            }
            case DeclKind.ExportExpr: {
              const declS = decl.value;
              const kind = hir.stmts[declS].kind;
              let e: u32;
              let exported2: u32;
              if (kind.kind === StmtKindTag.ExportDefault) {
                e = kind.value;
                exported2 = KNOWN_default;
              } else if (kind.kind === StmtKindTag.ExportAssign) {
                e = kind.value;
                exported2 = export_equals;
              } else {
                return null;
              }
              let e2: ExprId = e;
              const exported22: SemaAtom = exported2;
              for (;;) {
                const kind = hir.exprs[e2].kind;
                if (kind.kind !== ExprKindTag.Dot) break;
                e2 = kind.obj;
                isAccess = true;
              }
              const kind2 = hir.exprs[e2].kind as ExprKind;
              if (kind2.kind !== ExprKindTag.Ident) return null;
              const name2 = kind2.value;
              const key = e2;
              const i2 = searchBy(bound.freeIdents, x => exprIdCmp(x[0], key));
              const result: usize | null = i2 instanceof ThrownUsize ? null : i2;
              const result2: usize | null = result;
              if (result2 === null) return null;
              s = declS;
              scope = bound.freeIdents[result2][1];
              name = name2;
              exported = exported22;
              break matched;
            }
            case DeclKind.ImportEquals: {
              const x = decl.value;
              const list = hir.importEquals;
              const importEqualsTarget = (list !== null ? list.all() : [])[x].target;
              if (importEqualsTarget.kind !== ImportEqualsTargetKind.Entity) return null;
              const names = importEqualsTarget.value;
              if (names.isEmpty()) return null;
              const name2 = hir.names[names.at(0)].text;
              const importEqualsScope = bound.importEqualsScope;
              const scope2 = (importEqualsScope !== null ? importEqualsScope.all() : [])[x];
              const importEquals = hir.importEquals;
              const x2 = (importEquals !== null ? importEquals.all() : [])[x].stmt;
              const list2 = hir.importEquals;
              s = x2;
              scope = scope2;
              name = name2;
              exported = (list2 !== null ? list2.all() : [])[x].name;
              break matched;
            }
          }
          return null;
        }
        const s2: StmtId = s;
        const scope2: ScopeId = scope;
        const name2 = name;
        const exported2: SemaAtom = exported;
        if (scopeIdIsNone(scope2) || files.resolveName(file, scope2, name2, all) !== null) return null;
        const isExport = files.export(module, exported2)?.equals(alias) === true;
        const isAtTop = !isAccess && bound.parentOfStmt(s2).kind === ParentKind.File;
        return [isExport ? exported2 : null, isAtTop ? hir.stmts[s2].start : null];
      };
      const atom = f([alias, item]);
      if (atom === null) continue;
      missing.push(atom);
    }
  }
  const missingAll: Lasting<[u32 | null, u32 | null][]> = missing.all();
  let best: u32 | null = null;
  let top: u32 | null = null;
  for (const item of missingAll) {
    const item2 = item[1];
    if (item2 === null) continue;
    if (top === null || orderOf(item2, top) < 0) {
      best = item2;
      top = item2;
    }
  }
  const first: u32 | null = best;
  if (first !== null) {
    const until = files.rankOfFile(file);
    const order = files.order;
    const count = Math.min(order.length, saturatingAddUsize(until, 1));
    let holds: boolean = false;
    for (let i = 0; i < count; i++) {
      const other = order[i];
      const importer = files.module(other);
      const x = other === file;
      let mayResolve: boolean;
      if (x) {
        const end = bound.symbols.len();
        let sym: Sym | null = null;
        let count = 0;
        for (let i2 = 0; i2 < end; i2++) {
          const alias = files.sym(file, i2 >>> 0);
          if ((files.flags(alias) & SYM_FLAGS_ALIAS) === 0) continue;
          const decls = listDeref<[FileId, Decl]>(files.declsOf(alias));
          let holds: boolean = false;
          for (const [of, decl] of decls) {
            const decl2 = decl as Decl;
            if (decl2.kind === DeclKind.ImportEquals && of === file) {
              const x = decl2.value;
              // The target of each of two aliases can depend on the other one.
              const list = hir.importEquals;
              const x2 = (list !== null ? list.all() : [])[x].target as ImportEqualsTarget;
              if (x2.kind === ImportEqualsTargetKind.Entity && !x2.value.isEmpty()) {
                const names = x2.value;
                const list = bound.importEqualsScope;
                const scope = (list !== null ? list.all() : [])[x];
                const name = names.at(0);
                if (scopeIdIsNone(scope) || files.resolveName(file, scope, hir.names[name].text, all) !== null) {
                  holds = true;
                  break;
                }
              }
            }
          }
          if (!holds) continue;
          if (!(count++ >= 1)) continue;
          sym = alias;
          break;
        }
        mayResolve = sym !== null;
      } else {
        mayResolve = !importer.isLeaf;
      }
      if (mayResolve) {
        const iterator = pinned(importer.imports.iter());
        let holds2: boolean = false;
        for (let next: [[SemaAtom, ResolutionMode], FileId] | null = iterator.next(); next !== null; next = iterator.next()) {
          if (next[1] === file && files.moduleOfSpecifierAs(other, next[0][0], next[0][1])?.equals(module) === true) {
            holds2 = true;
            break;
          }
        }
        if (holds2) {
          holds = true;
          break;
        }
      }
    }
    if (holds) return 0;
  }
  const first2 = first ?? 0xffffffff;
  if (missing.all().some(x => x[0] !== null)) {
    const end = bound.symbols.len();
    let sym: Sym | null = null;
    let count = 0;
    for (let i = 0; i < end; i++) {
      const alias = files.sym(file, i >>> 0);
      if ((files.flags(alias) & SYM_FLAGS_ALIAS) === 0) continue;
      const decls = listDeref<[FileId, Decl]>(files.declsOf(alias));
      let holds: boolean = false;
      for (const [of, decl] of decls) {
        const decl2 = decl as Decl;
        if (decl2.kind === DeclKind.ImportEquals && of === file) {
          const x = decl2.value;
          const list = hir.importEquals;
          const importEqualsTarget = (list !== null ? list.all() : [])[x].target;
          if (importEqualsTarget.kind === ImportEqualsTargetKind.Entity && !importEqualsTarget.value.isEmpty()) {
            const names = importEqualsTarget.value;
            const list = bound.importEqualsScope;
            const scope = (list !== null ? list.all() : [])[x];
            const name = names.at(0);
            if (scopeIdIsNone(scope) || files.resolveName(file, scope, hir.names[name].text, all) !== null) {
              holds = true;
              break;
            }
          }
        }
      }
      if (!holds) continue;
      if (!(count++ >= 1)) continue;
      sym = alias;
      break;
    }
    if (sym === null) return Math.min(first2, firstImportOfMissing(self, file, module, missing.all()));
  }
  return first2;
}

/** `checkAndReportErrorForMissingPrefix` */
function checkAndReportErrorForMissingPrefix(self: Checker, file: FileId, location: Node, name: SemaAtom): boolean {
  const hir = checkerHir(self, file);
  if (
    hir.withKind(location) !== Kind.Identifier ||
    hir.withText(location) !== name ||
    isTypeReferenceIdentifier(hir, location) ||
    hir.isInTypeQuery(location)
  )
    return false;
  const container = hir.getThisContainer(location, false, false);
  let at: Node = container;
  while (nodeIsSome(hir.parent(at))) {
    const class_ = classIdSome(hir.classOf(hir.parent(at)));
    if (class_ !== null) {
      const class2 = classSym(self, file, class_);
      const constructor_ = typeOfSymbol(self, class2);
      if (getPropertyOfType(self, constructor_, name) !== null) {
        error<Node>(
          self,
          file,
          location,
          2662,
          [
            { kind: ArgKind.Atom, value: name },
            { kind: ArgKind.Sym, value: class2 },
          ],
          nodeToNode,
        );
        return true;
      }
      if (at === container && !hir.isStatic(at)) {
        const instance = declaredType(self, class2);
        if (getPropertyOfType(self, instance, name) !== null) {
          error<Node>(self, file, location, 2663, [{ kind: ArgKind.Atom, value: name }], nodeToNode);
          return true;
        }
      }
    }
    at = hir.parent(at);
  }
  return false;
}

/** `isTypeReferenceIdentifier` */
function isTypeReferenceIdentifier(hir: Pinned<FileInInArena>, node: Node): boolean {
  while (hir.withKind(hir.parent(node)) === Kind.QualifiedName) node = hir.parent(node);
  return hir.withKind(hir.parent(node)) === Kind.TypeReference;
}

/** `getCannotFindNameDiagnosticForName` */
export function getCannotFindNameDiagnosticForName(self: Checker, file: FileId, node: Node, name: SemaAtom): u32 {
  const hir = checkerHir(self, file);
  const text = check_Atoms(self).bytes(name);
  const x = cannotfindnamediagnosticsGet(text);
  if (x !== null) {
    const [withAllTypes, otherwise] = x;
    // `UsesWildcardTypes`: in that case there's nothing to add to `types`.
    const types = self.p.files.options.types;
    if (types !== null && types.all().some(x => isText(x.bytes(), "*"))) return withAllTypes;
    return otherwise;
  }
  const withKind = hir.withKind(hir.parent(node));
  if (withKind === Kind.CallExpression && isText(text, "await")) return 2311;
  if (withKind === Kind.ShorthandPropertyAssignment) return 18004;
  return 0x900;
}

/**
 * Each `import a = b.c` in reach of an assigned name that isn't found, and the first identifier of `file` whose check
 * calls `markNodeAssignments` where that looks up the name.
 */
function firstMarksOfMissing(self: Checker, file: FileId): Vec<[Sym, u32]> {
  const firstMarks = pinned(new Vec<[Sym, u32]>());
  // The check of an earlier file gets to the names of `file` before that file's check marks anything.
  if (self.task.file !== file) return firstMarks.moved();
  const files = self.files;
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const list = bound.importEqualsScope;
  if ((list !== null ? list.all() : []).length === 0) return firstMarks.moved();
  const value = SYM_FLAGS_VALUE | SYM_FLAGS_EXPORT_VALUE;
  // `true`: the name's lookup asks for the type of a class that the alias depends on, before it resolves the alias.
  const all = bound.freeIdents;
  const missing = pinned(new Vec<[u32, Pinned<Vec<[Sym, boolean]>>]>());
  for (const item of all) {
    const e = item[0];
    const scope = item[1];
    const kind = hir.exprs[e].kind;
    if (!(
      kind.kind === ExprKindTag.Ident &&
      bound.getAssignmentTargetKind(hir, e) !== AssignmentKind.None &&
      files.resolveName(file, scope, kind.value, value) === null
    ))
      continue;
    const e2 = item[0];
    const scope2 = item[1];
    // `checkAndReportErrorForMissingPrefix` gets the types of the classes around the name first.
    const classes = pinned(classesAroundThis(self, file, e2));
    const files2 = self.files;
    const fileHir = checkerHir(self, file);
    const fileBound = checkerBound(self, file);
    const iterator: Pinned<Successors<ScopeId>> = new Successors<ScopeId>(scopeIdSome(scope2), at =>
      scopeIdSome(fileBound.scopes[at].parent),
    );
    const vec = pinned(new Vec<[Sym, boolean]>());
    for (let next: ScopeId | null = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      const table = fileBound.table(fileBound.scopes[next].locals);
      for (const [, id] of table) {
        const decls = fileBound.symbol(id).decls;
        const decl = decls.length > 0 ? decls[0] : null;
        const sym: [Sym, ImportEqualsId] | null =
          decl !== null && decl.kind === DeclKind.ImportEquals ? [files2.sym(file, id), decl.value] : null;
        if (sym === null) continue;
        const alias = sym[0];
        const i = sym[1];
        const list = fileHir.importEquals;
        const importEqualsTarget = (list !== null ? list.all() : [])[i].target;
        if (!(importEqualsTarget.kind === ImportEqualsTargetKind.Entity && files2.resolveAlias(alias) === null)) continue;
        const x = sym[0];
        const i2 = sym[1];
        const importEquals = hir.importEquals;
        const importEqualsTarget2 = (importEquals !== null ? importEquals.all() : [])[i2].target;
        let holds: boolean;
        if (importEqualsTarget2.kind !== ImportEqualsTargetKind.Entity) {
          holds = false;
        } else {
          const names = importEqualsTarget2.value;
          const list = bound.importEqualsScope;
          const scope = (list !== null ? list.all() : [])[i2];
          holds = !names.isEmpty() && scopeIdIsSome(scope);
          if (holds) {
            const name = files.resolveName(file, scope, hir.names[names.at(0)].text, 0x7fffffff);
            holds = name !== null && classes.all().some(other => other.equals(name));
          }
        }
        vec.push([x, holds]);
      }
    }
    if (vec.length === 0) continue;
    missing.push([e2, vec]);
  }
  if (missing.length === 0) return firstMarks.moved();
  sharedSortByKey<[ExprId, Pinned<Vec<[Sym, boolean]>>], u32>(
    missing.all(),
    (it: [ExprId, Pinned<Vec<[Sym, boolean]>>]) => hir.exprs[it[0]].pos,
    u32Cmp,
  );
  const end = hir.exprs.length;
  for (let i = 0; i < end; i++) {
    const e = i >>> 0;
    const symbol = bound.symbolOfExpr(e);
    const kind = hir.exprs[e].kind as ExprKind;
    if (
      kind.kind !== ExprKindTag.Ident ||
      symbolIdIsNone(symbol) ||
      bound.getAssignmentTargetKind(hir, e) === AssignmentKind.Definite ||
      !(isDeclaredWithoutInitializer(self, file, e) || self.isCapturedWithOuterFlow(file, symbol, e))
    )
      continue;
    const function_: Node | null = self.functionThatDeclares(file, symbol);
    if (function_ === null) continue;
    const all: Lasting<u32[]> = [function_];
    const set = pinned(HashSet.default2<Node, typeof OfSemaNodeNode>(OfSemaNodeNode));
    for (const value of [function_] as const) {
      set.insert(value);
    }
    const pos = hir.exprs[e].pos;
    const aliases = pinned(new Vec<[Sym, boolean]>());
    for (const item of missing.all()) {
      if (!isMarked(hir, set, hir.node<ExprId>(item[0], exprIdToNode))) continue;
      const reached = item[1];
      for (const alias of reached.all()) {
        if (!aliases.all().some(x => x[0].equals(alias[0]))) aliases.push(alias);
      }
    }
    aliases.retain((given): boolean => {
      const alias = given[0];
      const dependsOnClass = given[1];
      return !dependsOnClass && !firstMarks.all().some(x => x[0].equals(alias) && x[1] <= pos);
    });
    if (aliases.length === 0 || bound.isUnchecked(e) || isLeftOutOfWalk(self, file, e) || self.deferralDepth(file, e) !== 0) continue;
    const syms = aliases.all();
    for (const [alias] of syms) {
      const firstMarksSyms = firstMarks.all();
      let found: One<[Sym, u32]> | null = null;
      for (let i2 = 0; i2 < firstMarksSyms.length; i2++) {
        if (firstMarksSyms[i2][0].equals(alias)) {
          found = oneOf<[Sym, u32]>(firstMarksSyms, i2);
          break;
        }
      }
      const result: One<[Sym, u32]> | null = found;
      if (result !== null) {
        result[0] = [result[0][0], Math.min(pos, result[0][1])];
      } else {
        firstMarks.push([alias, pos]);
      }
    }
  }
  return firstMarks.moved();
}

/** The classes whose types `checkAndReportErrorForMissingPrefix` gets for the identifier `e`. */
function classesAroundThis(self: Checker, file: FileId, e: ExprId): Vec<Sym> {
  const hir = checkerHir(self, file);
  let at: Node = hir.getThisContainer(hir.node<ExprId>(e, exprIdToNode), false, false);
  const classes = pinned(new Vec<Sym>());
  while (nodeIsSome(hir.parent(at))) {
    at = hir.parent(at);
    const class_ = classIdSome(hir.classOf(at));
    if (class_ !== null) classes.push(classSym(self, file, class_));
  }
  return classes.moved();
}

/**
 * True if `checkSourceFile` doesn't get to the identifier `e`, whatever has been checked so far: it's in the body of
 * a `with`, a decorator or an export where none is allowed, or a module specifier.
 */
function isLeftOutOfWalk(self: Checker, file: FileId, e: ExprId): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const pos = checkerHir(self, file).exprs[e].pos;
  const list = hir.importEquals;
  const all: Lasting<ImportEquals[]> = list !== null ? list.all() : [];
  const specifierExpressions = hir.specifierExpressions;
  const all2: Lasting<u32[]> = specifierExpressions !== null ? specifierExpressions.all() : [];
  const parentOfExpr = bound.parentOfExpr(e);
  let isMisplacedExport: boolean;
  done: {
    if (parentOfExpr.kind === ParentKind.Stmt) {
      const s = parentOfExpr.value;
      const kind = hir.stmts[s].kind;
      if (
        (kind.kind === StmtKindTag.ExportAssign || kind.kind === StmtKindTag.ExportDefault) &&
        bound.parentOfStmt(s).kind !== ParentKind.File
      ) {
        isMisplacedExport = true;
        break done;
      }
    }
    isMisplacedExport = false;
  }
  let holds: boolean = fileInIsInWith(hir, pos) || isMisplacedExport;
  if (!holds) {
    const list = bound.rejectedDecorators;
    const all: Lasting<u32[]> = list !== null ? list.all() : [];
    holds = all.some(x => exprIdIsSome(x) && pos >= startOf(self, file, x) && pos < endOfExpr(self, file, x));
  }
  let holds2: boolean = holds;
  if (!holds2) {
    const list = hir.strayDecorators;
    const all: Lasting<[u32, u32][]> = list !== null ? list.all() : [];
    holds2 = all.some(x => pos >= x[0] && pos < x[1]);
  }
  let holds3 = holds2;
  if (!holds3) {
    let found: boolean = false;
    outer: {
      for (const item of all2) {
        if (exprIdIsSome(item) && pos >= startOf(self, file, item) && pos < endOfExpr(self, file, item)) {
          found = true;
          break outer;
        }
      }
      for (const item of all) {
        const exprId = item.expression;
        if (exprIdIsSome(exprId) && pos >= startOf(self, file, exprId) && pos < endOfExpr(self, file, exprId)) {
          found = true;
          break outer;
        }
      }
    }
    holds3 = found;
  }
  return holds3 || isInLeftOutFunction(self, pos);
}

/** The first import of `file` from itself that resolves one of the exports `missing`. */
function firstImportOfMissing(self: Checker, file: FileId, module: Sym, missing: Lasting<[SemaAtom | null, u32 | null][]>): u32 {
  const files = self.files;
  const hir = checkerHir(self, file);
  let first: u32 = 0xffffffff;
  for (const import_ of hir.imports) {
    const spec = import_.spec;
    const mode = files.modeOfImport(file, import_.mode);
    if (!(atomIsSome(spec) && files.moduleOfSpecifierAs(file, spec, mode)?.equals(module) === true)) continue;
    const hasDefault = atomIsSome(import_.default_);
    const some = atomIsSome(import_.namespace);
    let isMissing: boolean;
    if (!hasDefault && some) {
      isMissing = true;
    } else if (hasDefault && some) {
      isMissing = missing.some(x => {
        const name = x[0];
        return name !== null && name !== KNOWN_default && name !== export_equals;
      });
      if (!isMissing) {
        const name = KNOWN_default;
        isMissing = missing.some(x => x[0] === name);
      }
    } else {
      if (some) unreachable();
      const hasNames = !import_.named.isEmpty();
      let holds: boolean = hasDefault || hasNames;
      if (holds) {
        const name = export_equals;
        holds = missing.some(x => x[0] === name);
      }
      let holds2: boolean = holds;
      if (!holds2) {
        holds2 = hasDefault;
        if (holds2) {
          const name = KNOWN_default;
          holds2 = missing.some(x => x[0] === name);
        }
      }
      let holds3 = holds2;
      if (!holds3) {
        const from = import_.named.start;
        const end = (import_.named.start + import_.named.len) >>> 0;
        holds3 = anyFrom(from, end, i => {
          const it = importSpecIdFrom(i);
          // `reportNonExportedMember`
          const name = hir.importSpecs[it].imported;
          return files.export(module, name) !== null
            ? missing.some(x => x[0] === name)
            : name !== KNOWN_default &&
                missing.some(x2 => {
                  const name2: SemaAtom | null = x2[0];
                  return name2 !== null && name2 !== KNOWN_default && name2 !== export_equals;
                }) &&
                files.export(module, KNOWN_default) === null;
        });
      }
      isMissing = holds3;
    }
    if (isMissing) first = Math.min(first, hir.stmts[import_.stmt].start);
  }
  for (const export_ of hir.exports) {
    const spec = export_.spec;
    const mode = files.modeOfImport(file, export_.mode);
    if (atomIsSome(spec) && files.moduleOfSpecifierAs(file, spec, mode)?.equals(module) === true) {
      const from = export_.items.start;
      const end = (export_.items.start + export_.items.len) >>> 0;
      let found: boolean = false;
      for (let i = from; i < end; i++) {
        const name = hir.exportSpecs[exportSpecIdFrom(i)].local;
        let some = missing.some(x => x[0] === name);
        if (!some) {
          const name = export_equals;
          some = missing.some(x => x[0] === name);
        }
        if (some) {
          found = true;
          break;
        }
      }
      if (found) first = Math.min(first, hir.stmts[export_.stmt].start);
    }
  }
  const list = hir.importEquals;
  const importEqualss: Lasting<ImportEquals[]> = list !== null ? list.all() : [];
  for (const import_ of importEqualss) {
    const name = export_equals;
    if (missing.some(x => x[0] === name)) {
      const spec = importEqualsTargetSpec(import_.target);
      const mode = files.modeOfRequire(file);
      if (atomIsSome(spec) && files.moduleOfSpecifierAs(file, spec, mode)?.equals(module) === true)
        first = Math.min(first, hir.stmts[import_.stmt].start);
    }
  }
  for (const it of hir.specifierUses) {
    const kind = it.kind;
    let mode: ResolutionMode;
    if (kind === SpecifierKind.ImportType || kind === SpecifierKind.ImportCall) {
      mode = files.modeOfImport(file, it.mode);
    } else if (kind === SpecifierKind.RequireCall) {
      mode = files.modeOfRequire(file);
    } else {
      continue;
    }
    let isResolved: boolean = (it.kind as SpecifierKind) !== SpecifierKind.ImportType;
    if (!isResolved) {
      const name = export_equals;
      isResolved = missing.some(x => x[0] === name);
    }
    if (isResolved) {
      const spec = it.spec;
      if (atomIsSome(spec) && files.moduleOfSpecifierAs(file, spec, mode)?.equals(module) === true) first = Math.min(first, it.pos);
    }
  }
  return first;
}

/** `onFailedToResolveSymbol`. `scope` is the scope of `location`. */
export function onFailedToResolveSymbol(
  self: Checker,
  file: FileId,
  location: Node,
  scope: ScopeId,
  name: SemaAtom,
  meaning: SymFlags,
  nameNotFoundMessage: u32,
): void {
  const files = self.files;
  const hir = checkerHir(self, file);
  if (checkAndReportErrorForMissingPrefix(self, file, location, name)) return;
  const [start, end]: [u32, u32] = getErrorRangeForNode(self, file, location);
  const text = check_Atoms(self).bytes(name);
  const reported: Arg = { kind: ArgKind.Atom, value: name } as Arg;
  const data = hir.data(location);
  if (data.kind === NodeDataKind.Expr) {
    if (checkAndReportErrorForExtendingInterface(self, file, data.value)) return;
  }
  // `checkAndReportErrorForUsingTypeAsNamespace`
  if (meaning === SYM_FLAGS_NAMESPACE) {
    const meaning2 = (SYM_FLAGS_TYPE & ~SYM_FLAGS_NAMESPACE) >>> 0;
    const found = resolve(self, file, scope, name, meaning2, false);
    const sym = found instanceof ThrownU32AndMemberId ? null : found;
    if (sym !== null) {
      const symbol = sym as Sym;
      const filesSymbol = files.resolveAliasAsWith(symbol, SYM_FLAGS_TYPE, new CheckerAsEntityNameLookup(self));
      if (filesSymbol !== null && (files.flags(filesSymbol) & SYM_FLAGS_TYPE) !== 0) {
        const parent = hir.parent(location);
        const withKind = hir.withKind(parent);
        const data = hir.data(nodeRow(parent));
        if (withKind === Kind.QualifiedName && data.kind === NodeDataKind.Name) {
          const right = data.value;
          const declared = declaredType(self, filesSymbol);
          const right2 = hir.names[right].text;
          if (getPropertyOfType(self, declared, right2) !== null) {
            error<Node>(self, file, parent, 2713, [reported, { kind: ArgKind.Atom, value: right2 }], nodeToNode);
            return;
          }
        }
        errorAt(self, [file, start, end], 2702, [reported]);
        return;
      }
    }
  }
  const isPrimitive = isPrimitiveTypeName(text);
  // `checkAndReportErrorForExportingPrimitiveType`
  if (isPrimitive && hir.withKind(hir.parent(location)) === Kind.ExportSpecifier) {
    errorAt(self, [file, start, end], 2661, [reported]);
    return;
  }
  // `checkAndReportErrorForUsingNamespaceAsTypeOrValue`
  let namespace: u32;
  let code: u32;
  if ((meaning & (SYM_FLAGS_VALUE & ~SYM_FLAGS_TYPE)) !== 0) {
    namespace = SYM_FLAGS_NAMESPACE_MODULE;
    code = 2708;
  } else {
    namespace = SYM_FLAGS_MODULE;
    code = 2709;
  }
  if (code === 2708 || (meaning & (SYM_FLAGS_TYPE & ~SYM_FLAGS_VALUE)) !== 0) {
    const found: Sym | null | ThrownU32AndMemberId = resolve(self, file, scope, name, namespace, false) as
      Sym | null | ThrownU32AndMemberId;
    const sym = found instanceof ThrownU32AndMemberId ? null : found;
    if (sym !== null) {
      const symbol = sym as Sym;
      if ((resolvedFlags(self, symbol) & namespace) !== 0) {
        errorAt(self, [file, start, end], code, [reported]);
        return;
      }
    }
  }
  // `checkAndReportErrorForUsingTypeAsValue`
  if ((meaning & SYM_FLAGS_VALUE) !== 0) {
    if (isPrimitive) {
      // `errorLocation.Parent.Parent`
      const clause = hir.parent(hir.parent(location));
      let code: u32;
      if (hir.withKind(clause) !== Kind.HeritageClause) {
        code = 2693;
      } else {
        const withKind = hir.withKind(hir.parent(clause)) as Kind;
        const clausePart = nodePart_205(clause);
        if (withKind === Kind.InterfaceDeclaration && clausePart !== null && clausePart === Part.Extends) {
          code = 2840;
        } else if (
          (withKind === Kind.ClassDeclaration || withKind === Kind.ClassExpression) &&
          clausePart !== null &&
          clausePart === Part.Extends
        ) {
          code = 2863;
        } else if (withKind === Kind.ClassDeclaration || withKind === Kind.ClassExpression) {
          code = 2864;
        } else {
          return;
        }
      }
      errorAt(self, [file, start, end], code, [reported]);
      return;
    }
    const meaning2 = (SYM_FLAGS_TYPE & ~SYM_FLAGS_VALUE) >>> 0;
    const found: Sym | null | ThrownU32AndMemberId = resolve(self, file, scope, name, meaning2, false) as Sym | null | ThrownU32AndMemberId;
    const sym = found instanceof ThrownU32AndMemberId ? null : found;
    if (sym !== null) {
      const symbol = sym as Sym;
      const flags = resolvedFlags(self, symbol);
      if ((flags & SYM_FLAGS_TYPE) !== 0 && (flags & SYM_FLAGS_VALUE) === 0) {
        // `isES2015OrLaterConstructorName`
        if (
          isText(text, "Promise") ||
          isText(text, "Symbol") ||
          isText(text, "Map") ||
          isText(text, "WeakMap") ||
          isText(text, "Set") ||
          isText(text, "WeakSet")
        ) {
          errorAt(self, [file, start, end], 2585, [reported]);
        } else if (maybeMappedType(self, file, location, symbol)) {
          const parameter = isText(text, "K") ? "P" : "K";
          errorAt(self, [file, start, end], 2690, [reported, { kind: ArgKind.Text, value: parameter }]);
        } else {
          errorAt(self, [file, start, end], 2693, [reported]);
        }
        return;
      }
    }
  }
  // `checkAndReportErrorForUsingValueAsType`
  if ((meaning & (SYM_FLAGS_TYPE & ~SYM_FLAGS_NAMESPACE)) !== 0) {
    // `argumentsSymbol`, which isn't in any table, is a property.
    let flags: SymFlags | null;
    if (name === KNOWN_arguments && checkerBound(self, file).isInFunctionWithArguments(hir, scope)) {
      flags = SYM_FLAGS_PROPERTY;
    } else {
      const meaning = (SYM_FLAGS_VALUE & ~SYM_FLAGS_TYPE) >>> 0;
      const found: Sym | null | ThrownU32AndMemberId = resolve(self, file, scope, name, meaning, false) as
        Sym | null | ThrownU32AndMemberId;
      const sym = found instanceof ThrownU32AndMemberId ? null : found;
      if (sym !== null) {
        const symbol = sym as Sym;
        flags = (self.files.flags(symbol) & SYM_FLAGS_ALIAS) !== 0 ? flagsOfAliasTarget(self, symbol) : self.files.flags(symbol);
      } else {
        flags = null;
      }
    }
    if (flags !== null) {
      const it = flags;
      if (it !== 0x7fffffff && (it & SYM_FLAGS_NAMESPACE) === 0) {
        errorAt(self, [file, start, end], 2749, [reported]);
        return;
      }
    }
  }
  // `DeclarationNameToString`: keeps the escapes as written in the source text.
  const all = cowDeref_U8s(hir.text);
  let rawName: Bytes | null;
  if (start <= end && end <= all.length) {
    const rawName2 = cut(all, start, end);
    rawName =
      containsChar(rawName2, ch("\\")) && hir.withKind(location) === Kind.Identifier && hir.withText(location) === name
        ? cut(all, start, end)
        : null;
  } else {
    rawName = null;
  }
  const declarationName: Arg = rawName !== null ? { kind: ArgKind.Bytes, value: rawName } : reported;
  const diagnostic = pinned(
    nameNotFoundDiagnostic(self, [file, scope], [file, start, end], declarationName, name, meaning, nameNotFoundMessage),
  );
  addDiagnostic(self, diagnostic);
}

/**
 * The end of `onFailedToResolveSymbol`, which is all that runs without an `errorLocation`. Reports the missing
 * library, a spelling suggestion, or `nameNotFoundMessage`. `location` is the file and the scope of
 * `errorLocation`, and `at` is its error range.
 */
export function nameNotFoundDiagnostic(
  self: Checker,
  location: [FileId, ScopeId] | null,
  at: [FileId, u32, u32],
  declarationName: Arg,
  name: SemaAtom,
  meaning: SymFlags,
  nameNotFoundMessage: u32,
): Reported {
  // `getSuggestedLibForNonExistentName`
  const lib = suggestedlibsGet(check_Atoms(self).bytes(name));
  if (lib !== null) {
    const args: Arg = { kind: ArgKind.Bytes, value: lib };
    return newDiagnostic(self, at, nameNotFoundMessage, [declarationName, args]);
  }
  // `getSuggestedSymbolForNonexistentSymbol`
  if (location !== null) {
    const file = location[0];
    const scope = location[1];
    const pos = at[1];
    noteLookForSuggestion(self, file, pos, scope, name, meaning);
  }
  self.resolvingAliasesInReach.push(self.stack.length);
  const suggested = spellingSuggestionInScope(self, location, name, meaning);
  self.resolvingAliasesInReach.length > 0 ? self.resolvingAliasesInReach.pop() : null;
  if (suggested === null) return newDiagnostic(self, at, nameNotFoundMessage, [declarationName]);
  const suggestion = suggested[0];
  const leadsToExport = suggested[1];
  let suggestion2: Arg;
  let declared: [u32, u32, u32] | null;
  switch (suggestion.kind) {
    case SpellingSuggestionKind.Symbol: {
      const sym = suggestion.value;
      if (leadsToExport) {
        // `suggestion.ValueDeclaration`, which a symbol that only refers to an export symbol doesn't have.
        suggestion2 = { kind: ArgKind.Sym, value: sym };
        declared = null;
        break;
      }
      const suggestionSym = suggestion.value;
      suggestion2 = { kind: ArgKind.Sym, value: suggestionSym };
      declared = spanOfValueDeclaration(self, suggestionSym);
      break;
    }
    case SpellingSuggestionKind.Word: {
      const word = suggestion.value;
      suggestion2 = { kind: ArgKind.Text, value: word };
      declared = null;
      break;
    }
  }
  const code = meaning === SYM_FLAGS_NAMESPACE ? 2833 : 2552;
  const diagnostic = pinned(newDiagnostic(self, at, code, [declarationName, suggestion2]));
  if (declared !== null) diagnostic.addRelatedInfo(newDiagnostic(self, declared, 2728, [suggestion2]));
  return diagnostic.moved();
}

/** `checkAndReportErrorForExtendingInterface` */
export function checkAndReportErrorForExtendingInterface(self: Checker, file: FileId, errorLocation: ExprId): boolean {
  const hir = checkerHir(self, file);
  const expression = getEntityNameForExtendingInterface(self, file, errorLocation);
  if (expression === null) return false;
  // `resolveEntityName(expression, SymbolFlagsInterface, ignoreErrors)`
  const names = pinned(new Vec<u32>());
  let first: ExprId = expression;
  for (;;) {
    const kind = fileInCheckedKind(hir, first);
    if (kind.kind !== ExprKindTag.Dot) break;
    const obj = kind.obj;
    names.push(kind.name);
    first = obj;
  }
  // `NodeIsMissing`
  const kind = hir.exprs[first].kind;
  if (kind.kind !== ExprKindTag.Ident) return false;
  const name = kind.value;
  names.push(name);
  reversePart(names.room, 0, names.length);
  const scope = enclosingScopeOfExpr(self, file, first);
  const interface_ = SYM_FLAGS_INTERFACE;
  const sym = self.files.resolveEntity(file, scope, names.all(), interface_);
  if (sym === null || (resolvedFlags(self, sym) & interface_) >>> 0 !== interface_) return false;
  const fromStartOf = startOf(self, file, expression);
  const to = endOfExpr(self, file, expression);
  const start = startOf(self, file, errorLocation);
  const end = endOfExpr(self, file, errorLocation);
  const text = pinned(sourceText(self, file, fromStartOf, to));
  errorAt(self, [file, start, end], 2689, [{ kind: ArgKind.Bytes, value: text.bytes() }]);
  return true;
}

/**
 * `getEntityNameForExtendingInterface`. An `ExpressionWithTypeArguments` is what a class
 * extends, or an instantiation expression.
 */
export function getEntityNameForExtendingInterface(self: Checker, file: FileId, node: ExprId): ExprId | null {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  for (;;) {
    const kind = fileInCheckedKind(hir, node);
    if (!(kind.kind === ExprKindTag.Ident || kind.kind === ExprKindTag.Dot) || isParenthesized(hir, node)) return null;
    const parentOfExpr = bound.parentOfExpr(node);
    if (parentOfExpr.kind === ParentKind.Expr && exprIdIsSome(parentOfExpr.value)) {
      const parent = parentOfExpr.value;
      const kind = fileInCheckedKind(hir, parent);
      if (kind.kind === ExprKindTag.Dot) {
        node = parent;
      } else {
        if (kind.kind === ExprKindTag.Instantiation) break;
        return null;
      }
    } else {
      if (parentOfExpr.kind === ParentKind.ClassExtends) break;
      return null;
    }
  }
  return isEntityNameExpression(hir, node) ? node : null;
}

function reportsIdentifierOfLaterFile(self: Checker, visited: FileId, file: FileId, e: ExprId): boolean {
  "use cold";
  const hir = checkerHir(self, file);
  return (
    hir.isJs &&
    isCheckedNoLaterThan(self, visited, file) &&
    rangeSetContain_BoxHirTextRanges(uncheckedJsdocTypes(self, file), hir.exprs[e].pos) &&
    !wasDiscardedByEarlierFile(self, [file, hir.exprs[e].pos])
  );
}

/** True if the check of an earlier file got to the error at this position first, and discarded it. */
export function wasDiscardedByEarlierFile(self: Checker, name: [FileId, u32]): boolean {
  "use cold";
  const made = self.p.errorsMetByEarlierFiles.lock();
  let met: [u32, boolean] | null;
  try {
    met = made.unsynchronizedValue.get(name);
  } finally {
    made.drop();
  }
  const x: [u32, boolean] | null = met !== null ? met : self.errorsMetInLaterFiles.get(name);
  return x !== null && x[1];
}

/** `getSymbolFlags`. Empty for an alias that doesn't resolve. */
function resolvedFlags(self: Checker, sym: Sym): SymFlags {
  "use inline";
  const flags = getSymbolFlags(self, sym);
  if (flags === 0x7fffffff) return 0;
  return flags;
}

/**
 * Codes that aren't reported in a file with parse diagnostics (`hasParseDiagnostics`). Only for diagnostics that
 * aren't the parser's own.
 */
function isGrammarError(code: u32): boolean {
  // The parser also reports these codes. The checker reports them through
  // `grammarErrorOnNode` and similar functions.
  // The message reaches `grammarErrorOnNode` and similar functions through a variable
  // or a parameter, or is added under `!hasParseDiagnostics`.
  // `checkContextualIdentifier`, `checkPrivateIdentifier` (binder)
  let searchBy2 = !(searchBy(GRAMMAR_ERRORS, x => orderOf(x, code)) instanceof ThrownUsize);
  if (!searchBy2) {
    switch (code) {
      case 1003:
      case 1005:
      case 1110:
      case 1142:
      case 1206:
      case 1433:
      case 1453:
      case 8038:
      case 1009:
      case 1013:
      case 0x401:
      case 1091:
      case 1103:
      case 1104:
      case 1105:
      case 1115:
      case 1116:
      case 1162:
      case 1165:
      case 1166:
      case 1168:
      case 1169:
      case 1170:
      case 1184:
      case 1188:
      case 1189:
      case 1190:
      case 1231:
      case 1232:
      case 1233:
      case 1234:
      case 1235:
      case 1244:
      case 1253:
      case 1255:
      case 1258:
      case 1263:
      case 1264:
      case 1276:
      case 1308:
      case 1309:
      case 1375:
      case 1378:
      case 1431:
      case 1432:
      case 1473:
      case 1474:
      case 1497:
      case 2206:
      case 2207:
      case 2404:
      case 2483:
      case 2852:
      case 2853:
      case 2854:
      case 17019:
      case 17020:
      case 1212:
      case 1213:
      case 1214:
      case 1262:
      case 1359:
      case 18012:
        searchBy2 = true;
        break;
      default:
        searchBy2 = false;
    }
  }
  return searchBy2;
}

/**
 * Records how the check of an earlier file gets to an error at `pos` in `file`: an unresolved identifier, or an error
 * in a JSDoc type that `checkSourceFile` doesn't reach. tsc drops the error if it gets there two messages deep, and
 * the check of `file` then doesn't report it.
 */
export function noteErrorMetInLaterFile(self: Checker, file: FileId, pos: u32): void {
  "use cold";
  const file2 = self.task.file;
  const x: u32 | null = file2 !== null ? self.p.files.rankOfFile(file2) : null;
  if (x === null) return;
  const rank = x < self.p.files.rankOfFile(file) ? x : null;
  if (rank === null) return;
  const isDiscarded = self.serializationLevel >= MAX_SERIALIZATION_LEVEL;
  if (self.errorsMetInLaterFiles.has([file, pos])) {
    return;
  }
  if (isDiscarded) discardTaskUnlessFirst(self);
  self.errorsMetInLaterFiles.insert([file, pos], [rank, isDiscarded]);
}

/** True if an `export as namespace` statement that has modifiers starts at `start`. */
function isBeforeNamespaceExport(hir: Pinned<FileInInArena>, start: u32): boolean {
  "use inline";
  return hir.modifiersOfStmts.some(x => {
    return hir.stmts[x[0]].kind.kind === StmtKindTag.ExportAsNamespace && hir.stmts[x[0]].start === start;
  });
}

/**
 * True if `checkAndReportErrorForMissingPrefix` reports an error for the identifier `e`, as far as it can be known
 * without the types of the classes around it, which may be in progress.
 */
function isPrefixKnownToBeMissing(self: Checker, file: FileId, e: ExprId, name: SemaAtom): boolean {
  const files = self.files;
  const hir = checkerHir(self, file);
  const location = hir.node<ExprId>(e, exprIdToNode);
  if (hir.isInTypeQuery(location)) return false;
  const container = hir.getThisContainer(location, false, false);
  let isInClass: boolean = false;
  let at: Node = container;
  while (nodeIsSome(hir.parent(at))) {
    const class_ = classIdSome(hir.classOf(hir.parent(at)));
    if (class_ !== null) {
      isInClass = true;
      const class2 = classSym(self, file, class_);
      const isInstance = at === container && !hir.isStatic(at);
      if (name === prototype || files.export(class2, name) !== null || (isInstance && files.member(class2, name) !== null)) return true;
    }
    at = hir.parent(at);
  }
  // A class has the members of `Function` and `Object`.
  let holds: boolean = isInClass;
  if (holds) {
    const all: Lasting<u32[]> = [KNOWN_Function, KNOWN_Object];
    holds = all.some(x => {
      const global = files.global(x, SYM_FLAGS_TYPE);
      return global !== null && files.member(global, name) !== null;
    });
  }
  return holds;
}

/** True if `GetSpellingSuggestion` would suggest `candidate` for `name` if it were the only candidate. */
export function isClose(name: Bytes, candidate: Bytes): boolean {
  // FOR SPEED: this is its first test, and most candidates fail it. Every name in scope is tested for every name that
  // isn't found.
  if (isAscii(name)) {
    const maximumLengthDifference = Math.max(2, usizeOfFloat(name.length * 0.34));
    if (absDiff(candidate.length, name.length) > maximumLengthDifference) return false;
  }
  const all: Lasting<Bytes[]> = [candidate];
  const nameRunes = pinned(runesOf(name));
  let bestDistance: number = Math.floor(+(nameRunes.length * 0.4)) + 0.9;
  let best: Bytes | null = null;
  for (const candidate of all) {
    const distance = distanceOfCandidate([name, nameRunes.all()], getCandidateName(candidate), bestDistance);
    if (distance === null) continue;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = candidate;
    } else {
      if (best === null || orderOfBytes(candidate, best) < 0) best = candidate;
    }
  }
  return best !== null;
}

/** `getCandidateName`: empty for a module's name and for a name that starts with `InternalSymbolNamePrefix`. */
function getCandidateName(name: Bytes): Bytes {
  "use inline";
  if (name.length >= 1 && (name[0] === ch('"') || name[0] === 254)) return OF_TEXT_TABLE;
  return name;
}

/** `DeclarationNameToString`, `TokenText`: the name or the word at `start`. */
function errorsWordAt(c: Checker, file: FileId, start: u32): Buf {
  return sourceText(c, file, start, endOfNameAt(c, file, start));
}

/** A spelling suggestion for an unresolved name. */
export const enum SpellingSuggestionKind {
  Symbol,
  /** A suggestion without a declaration: the name of a primitive type, `undefined`, `globalThis`. */
  Word,
}
export type SpellingSuggestion =
  | { readonly kind: SpellingSuggestionKind.Symbol; readonly value: Sym }
  | { readonly kind: SpellingSuggestionKind.Word; readonly value: string };

/**
 * `compareSymbols`, `compareNodes`: the sort key of `sym`'s first declaration, in the form that
 * `positionInProgramOrder` returns.
 */
function sortKeyOfFirstDeclaration(files: Files, sym: Sym): [boolean, u32, u32] | null {
  const all = listDeref<[FileId, Decl]>(files.declsOf(sym));
  if (all.length === 0) return null;
  const [file, decl] = all[0];
  const pos = filesStartOfDeclaration(files, file, decl);
  return [!files.module(file).isLib, files.rankOfFile(file), pos];
}

/**
 * `getSuggestedSymbolForNonexistentSymbol`, plus a flag that's true if the suggestion was found among the locals of
 * the module or namespace block that exports it. `declareModuleMember`: the local there is a symbol that only refers
 * to the export symbol.
 */
function spellingSuggestionInScope(
  c: Checker,
  location: [FileId, ScopeId] | null,
  name: SemaAtom,
  meaning: SymFlags,
): [SpellingSuggestion, boolean] | null {
  const files = c.files;
  const name2 = check_Atoms(c).bytes(name);
  const amongGlobals = pinned(c.suggestionsAmongGlobals.moved());
  c.suggestionsAmongGlobals.become(SuggestionCache.default());
  // `tryResolveAlias` returns `null` for an alias in progress.
  const isCacheable = c.aliasTargetsInProgress.length === 0 && !isAnyAliasTargetInProgress(c);
  let suggested: [SpellingSuggestion, boolean] | null | ThrownU32AndMemberId;
  {
    const result = filesSuggestedSymbolForNonexistentSymbol(
      files,
      location,
      [name, name2],
      meaning,
      new CheckerAsSuggestionLookup(c),
      isCacheable ? { kind: SuggestionGlobalsKind.Cached, value: amongGlobals } : { kind: SuggestionGlobalsKind.Searched },
    );
    suggested = result;
  }
  c.suggestionsAmongGlobals.become(amongGlobals);
  // `Resolve` returns nil where the name can't be used.
  let e: ThrownU32AndMemberId;
  let spellingSuggestion: [SpellingSuggestion, boolean] | null | undefined;
  if (suggested instanceof ThrownU32AndMemberId) {
    e = suggested;
    spellingSuggestion = undefined;
  } else {
    spellingSuggestion = suggested;
  }
  return spellingSuggestion !== undefined ? spellingSuggestion : null;
}

function checkerTryResolveAlias(self: Checker, candidate: Sym): SymFlags | null {
  return tryResolveAliasEx(self, candidate, false);
}

/**
 * `tryResolveAlias`. `asksForType`: request the type of an `import a = b.c` that resolves to nothing, so that a
 * target that depends on the alias itself is found to be circular.
 */
function tryResolveAliasEx(self: Checker, candidate: Sym, asksForType: boolean): SymFlags | null {
  const files = self.files;
  // `findResolutionCycleStartIndex(symbol, TypeSystemPropertyNameAliasTarget) >= 0`
  if (self.aliasTargetsInProgress.all().some(other => other.equals(candidate))) return null;
  const i: usize | null = aliasTargetInProgress(self, candidate);
  if (i !== null) {
    // What's in progress above it would depend on `candidate` if it had been entered from elsewhere.
    closeCycle(self, i);
    return null;
  }
  noteNameInExport(self, candidate);
  // Same as in `getSymbolFlags`: the symbol tables have the target, unless types are needed.
  const target = files.resolveAlias(candidate);
  if (target !== null && !files.hasSymbolToCombine(candidate)) return files.flags(target);
  const alias = resolveAlias(self, candidate);
  let symFlags: SymFlags;
  switch (alias.kind) {
    case AliasTargetKind.Symbol: {
      const target = alias.value;
      symFlags = files.flags(target);
      break;
    }
    case AliasTargetKind.Property: {
      const property = propertyOfAlias(self, candidate);
      if (property !== null && property.source.kind === PropSourceKind.Symbol) {
        const member = property.source.value;
        symFlags = files.flags(member);
      } else {
        symFlags = SYM_FLAGS_PROPERTY;
      }
      break;
    }
    case AliasTargetKind.Unknown: {
      // The tree of another file may have been freed.
      const isInTask = self.task.file === candidate.file;
      if (isInTask && self.hasImportEquals[0] !== candidate.file) {
        const list = checkerBound(self, candidate.file).importEqualsScope;
        const hasAny = (list !== null ? list.all() : []).length !== 0;
        self.hasImportEquals = [candidate.file, hasAny];
      }
      let holds: boolean = asksForType;
      if (holds) {
        const all = listDeref<[FileId, Decl]>(files.declsOf(candidate));
        if (all.length === 1) {
          const decl = all[0][1];
          if (decl.kind === DeclKind.ImportEquals) {
            holds = true;
          } else {
            holds = false;
          }
        } else {
          const declarationOfAliasSymbol = files.declarationOfAliasSymbol(candidate);
          if (declarationOfAliasSymbol !== null && declarationOfAliasSymbol[1].kind === DeclKind.ImportEquals) {
            holds = true;
          } else {
            holds = false;
          }
        }
      }
      let holds2: boolean = holds;
      if (!holds2) {
        let holds: boolean = isInTask && self.hasImportEquals[1];
        if (holds) {
          // `tryGetQualifiedNameAsValue` evaluates the members of an enum that doesn't export the name.
          const file = candidate.file;
          const bound = checkerBound(self, candidate.file);
          const all = listDeref<[FileId, Decl]>(files.declsOf(candidate));
          done2: {
            if (all.length === 1 && all[0][1].kind === DeclKind.ImportEquals) {
              const of = all[0][0];
              const i2 = getValueOfDecl(all[0][1]);
              if (of === file) {
                const list = checkerHir(self, file).importEquals;
                const importEqualsTarget = (list !== null ? list.all() : [])[i2].target;
                if (importEqualsTarget.kind === ImportEqualsTargetKind.Entity && !importEqualsTarget.value.isEmpty()) {
                  const names = importEqualsTarget.value;
                  const list = bound.importEqualsScope;
                  const scope = (list !== null ? list.all() : [])[i2];
                  const name = checkerHir(self, file).names[names.at(0)].text;
                  const filesName = files.resolveName(file, scope, name, SYM_FLAGS_NAMESPACE);
                  const found = filesName !== null && scopeIdIsSome(scope) ? filesName : null;
                  holds = found !== null && (files.flags(found) & SYM_FLAGS_ENUM) !== 0;
                } else {
                  holds = false;
                }
                break done2;
              }
            }
            holds = false;
          }
        }
        holds2 = holds;
      }
      if (holds2) typeOfSymbol(self, candidate);
      checkTargetOfAliasSymbol(self, candidate);
      symFlags = files.flags(files.unknownSymbol);
      break;
    }
  }
  return symFlags;
}

/** The lookup of `noteLookForSuggestion`. */
class AliasInReach implements Value {
  constructor(
    readonly checker: Checker,
    readonly alias: Sym,
    public isReached: boolean,
  ) {}

  getSymbol(this: Pinned<AliasInReach>, tableSymbol: Sym | null, meaning: SymFlags): Sym | null {
    return getSymbol(this.checker, tableSymbol, meaning);
  }

  tryResolveAlias(this: Pinned<AliasInReach>, candidate: Sym): SymFlags | null {
    const files = this.checker.files;
    const more = files.canonical(candidate).equals(this.alias);
    this.isReached ||= more;
    const target = files.resolveAlias(candidate);
    return files.flags(target ?? files.unknownSymbol);
  }
}

/**
 * The lookup of `resolveAliasesInReach`.
 * - `.1`: the aliases that have been resolved.
 */
class AliasesInReach implements Value {
  constructor(
    readonly first: Checker,
    readonly second: Inline<Pinned<Vec<Sym>>>,
  ) {}

  getSymbol(this: Pinned<AliasesInReach>, tableSymbol: Sym | null, meaning: SymFlags): Sym | null {
    return getSymbol(this.first, tableSymbol, meaning);
  }

  tryResolveAlias(this: Pinned<AliasesInReach>, candidate: Sym): SymFlags | null {
    "use inline";
    if (this.second.all().some(other => other.equals(candidate))) return null;
    return tryResolveAliasEx(this.first, candidate, true);
  }
}

/** How `suggested_symbol_for_nonexistent_symbol` looks in `globals`. */
export const enum SuggestionGlobalsKind {
  /**
   * And caches what it finds, there and in every other table. Only if `tryResolveAlias` is a pure function of its
   * argument.
   */
  Cached,
  Searched,
  /** With what is known of the other tables, and where to add what is found in them. */
  Skipped,
}
export type SuggestionGlobals =
  | { readonly kind: SuggestionGlobalsKind.Cached; readonly value: Pinned<SuggestionCache> }
  | { readonly kind: SuggestionGlobalsKind.Searched }
  | { readonly kind: SuggestionGlobalsKind.Skipped; readonly value: [Pinned<SuggestionCache>, Pinned<SuggestionCache>] | null };

/**
 * Caches the results of `getSuggestionForSymbolNameLookup`. A program that lacks its test framework's types looks up
 * the same few names thousands of times, from everywhere in a file.
 */
export class SuggestionCache implements Value {
  constructor(
    /** In `globals`, by `meaning` and by the name's text. */
    readonly amongGlobals: Inline<
      Pinned<HashMap<u32, Pinned<HashMap<Pinned<Buf>, SpellingSuggestion | null, typeof OfBuf>>, typeof OfU32>>
    >,
    /** In a scope's locals, by the scope, `meaning` and the name. */
    readonly amongLocals: Inline<
      Pinned<HashMap<[FileId, ScopeId, u32, SemaAtom], SpellingSuggestion | null, typeof OfU32AndU32AndU32AndU32>>
    >,
  ) {}

  moved(): SuggestionCache {
    return new SuggestionCache(this.amongGlobals.moved(), this.amongLocals.moved());
  }

  become(this: Pinned<SuggestionCache>, other: SuggestionCache): void {
    this.amongGlobals.become(other.amongGlobals);
    this.amongLocals.become(other.amongLocals);
  }

  static default(): SuggestionCache {
    "use inline";
    return new SuggestionCache(HashMap.default2(OfU32), HashMap.default2(OfU32AndU32AndU32AndU32));
  }
}

/** True if no query of another type checks the identifier `e`: what it's part of is a statement that's an expression. */
function isOnlyCheckedInItsTurn(self: Checker, file: FileId, e: ExprId): boolean {
  const hir = checkerHir(self, file);
  let node: Node = hir.node<ExprId>(e, exprIdToNode);
  for (;;) {
    const parent = hir.parent(node);
    switch (hir.withKind(parent)) {
      case Kind.ExpressionStatement:
        return true;
      case Kind.ParenthesizedExpression:
      case Kind.PropertyAccessExpression:
      case Kind.ElementAccessExpression:
      case Kind.NonNullExpression:
      case Kind.VoidExpression:
      case Kind.TypeOfExpression:
        node = parent;
        break;
      default:
        return false;
    }
  }
}

/**
 * `markNodeAssignmentsWorker`: `getResolvedSymbol` for every name that's assigned in a function that declares a
 * variable whose assignments `checkIdentifier` asks for, also in the nodes that are never checked.
 */
function reportAssignedNamesNeverChecked(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const names = pinned(new Vec<[u32, u32]>());
  const all = bound.freeIdents;
  for (const [e] of all) {
    const kind = hir.exprs[e].kind;
    if (kind.kind === ExprKindTag.Ident) {
      const name = kind.value;
      if (
        (bound.isUnchecked(e) || isNeverChecked(self, hir.exprs[e].pos)) &&
        bound.getAssignmentTargetKind(hir, e) !== AssignmentKind.None
      ) {
        const result = resolveIdentifier(self, file, e, name, true);
        if (!(result instanceof ThrownU32) && result === null && !(name === KNOWN_arguments && bound.isArgumentsObject(e)))
          names.push([e, name]);
      }
    }
  }
  const aliases = pinned(new Vec<[u32, Sym]>());
  const aliasIdents = bound.aliasIdents;
  for (const [e] of aliasIdents) {
    if (
      (bound.isUnchecked(e) || isNeverChecked(self, hir.exprs[e].pos)) &&
      bound.getAssignmentTargetKind(hir, e) !== AssignmentKind.None &&
      !modulesIsIdentifierChecked(self, file, e)
    )
      aliases.push([e, self.files.sym(file, bound.symbolOfExpr(e))]);
  }
  if (names.length === 0 && aliases.length === 0) return;
  const [marked, mayBeMarked]: [Pinned<HashSet<Node, typeof OfSemaNodeNode>>, Pinned<HashSet<Node, typeof OfSemaNodeNode>>] =
    functionsWithMarkedAssignments(self, file);
  const namesAll = names.all();
  for (const [e, name] of namesAll) {
    if (isMarked(hir, marked, hir.node<ExprId>(e, exprIdToNode))) reportUnresolvedIdentifierIf(self, file, e, name, !bound.isUnchecked(e));
  }
  if (aliases.length === 0) return;
  const inFlow = pinned(assignmentsInFlowOfReferences(self, file, mayBeMarked));
  const syms = aliases.all();
  for (const [e, alias] of syms) {
    let marked: boolean = isMarked(hir, mayBeMarked, hir.node<ExprId>(e, exprIdToNode));
    if (!marked) {
      marked = inFlow.has(e);
    }
    if (marked) checkTargetOfAliasSymbol(self, alias);
  }
}

/**
 * The targets of the assignments that the control flow analysis of the checked references to variables passes:
 * `isMatchingReference` calls `getResolvedSymbol` for each. Adds to `marked` the functions that declare a variable for which a
 * condition on the way calls `isConstantReference`.
 *
 * Follows `getTypeAtFlowNode` in this: a walk ends at an assignment to its variable or at the start of a function, which only
 * that of a constant leaves, and a constant with an initializer and no type annotation is taken as an aliased condition.
 * Leaves out the types: a loop's back edges are only walked if the variable may be unassigned there, only the first antecedent
 * of a join is walked if it's assumed to be initialized, and narrowing never matters. References to properties aren't walked.
 */
function assignmentsInFlowOfReferences(
  self: Checker,
  file: FileId,
  marked: Pinned<HashSet<Node, typeof OfSemaNodeNode>>,
): HashSet<ExprId, typeof OfExprId> {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const references = pinned(
    HashMap.default2<[SymbolId, boolean, boolean], Pinned<Vec<FlowId>>, typeof OfU32AndBooleanAndBoolean>(OfU32AndBooleanAndBoolean),
  );
  const end = hir.exprs.length;
  for (let i = 0; i < end; i++) {
    const e = i >>> 0;
    const symbol = bound.symbolOfExpr(e);
    const kind = hir.exprs[e].kind;
    if (
      kind.kind !== ExprKindTag.Ident ||
      symbolIdIsNone(symbol) ||
      bound.isUnchecked(e) ||
      isNeverChecked(self, hir.exprs[e].pos) ||
      self.nameOfValueDeclaration(file, symbol) === null
    )
      continue;
    const isConstant = (bound.symbol(symbol).flags & SYM_FLAGS_CONST) !== 0;
    const assignmentTargetKind = bound.getAssignmentTargetKind(hir, e);
    if (assignmentTargetKind !== AssignmentKind.None) {
      if (!(assignmentTargetKind === AssignmentKind.Compound && !isConstant)) continue;
    }
    const declared = typeOfSymbol(self, self.files.sym(file, symbol));
    const isAssumed = assumesInitialized(self, file, e, declared);
    const leavesFunctions = isConstant && declared !== self.autoArrayType;
    const flowIds = references.getOrInsertWith([symbol, leavesFunctions, isAssumed], () => new Vec<u32>());
    flowIds.push(bound.flowOfExpr(e));
  }
  const passed = pinned(HashSet.default2<ExprId, typeof OfExprId>(OfExprId));
  const iterator: Pinned<IntoIter<[SymbolId, boolean, boolean], Pinned<Vec<FlowId>>>> = references.intoIter();
  for (let next: [[SymbolId, boolean, boolean], Pinned<Vec<FlowId>>] | null = iterator.next(); next !== null; next = iterator.next()) {
    const symbol = next[0][0];
    const leavesFunctions = next[0][1];
    const assumesInitialized = next[0][2];
    const open = next[1];
    const seen = pinned(HashSet.default2<FlowId, typeof OfFlowId>(OfFlowId));
    const backEdges = pinned(new Vec<u32>());
    let mayBeUnassigned: boolean = false;
    for (;;) {
      const flowId: FlowId | null = open.length > 0 ? open.pop() : null;
      let flowId2: FlowId | null;
      if (flowId !== null) {
        flowId2 = flowId;
      } else {
        const backEdge: FlowId | null = backEdges.length > 0 ? backEdges.pop() : null;
        flowId2 = backEdge !== null && mayBeUnassigned ? backEdge : null;
      }
      if (flowId2 === null) break;
      const flow = flowId2 as u32;
      if (flowIdIsNone(flow) || !seen.insert(flow)) continue;
      const node = bound.flow[flow];
      const antecedents = flowAntecedents(node, bound.flowEdges);
      let assigned: SymbolId;
      matched: {
        switch (node.kind) {
          case FlowKind.Start:
            if (!leavesFunctions) {
              mayBeUnassigned ||= !assumesInitialized;
              continue;
            }
            break;
          case FlowKind.Loop:
            // Once an antecedent gives the declared type, the others aren't asked.
            if (antecedents.length > 0) open.push(antecedents[0]);
            for (let i = 1; i < antecedents.length; i++) {
              backEdges.push(antecedents[i]);
            }
            continue;
          case FlowKind.Label:
            if (assumesInitialized) {
              if (antecedents.length > 0) open.push(antecedents[0]);
              continue;
            }
            break;
          case FlowKind.Cond: {
            const expr = node.expr;
            const condition = bound.symbolOfExpr(expr);
            if (
              hir.exprs[expr].kind.kind === ExprKindTag.Ident &&
              condition !== symbol &&
              symbolIdIsSome(condition) &&
              (bound.symbol(condition).flags & SYM_FLAGS_CONST) !== 0
            ) {
              const pat = self.nameOfValueDeclaration(file, condition);
              if (pat !== null) {
                const item = bound.patParent[pat];
                if (item.kind === PatParentKind.Var) {
                  const d = item.value;
                  if (
                    typeNodeIdIsNone(hir.varDecls[d].ty) &&
                    exprIdIsSome(hir.varDecls[d].init) &&
                    self.isParameterOrMutableLocalVariable(file, symbol)
                  )
                    marked.extend2(self.functionThatDeclares(file, symbol));
                }
              }
            }
            assigned = symbolIdDefault();
            break matched;
          }
          case FlowKind.Assign: {
            const target = node.target;
            switch (target.kind) {
              case FlowTargetKind.Var: {
                const d = target.value;
                assigned = bound.patSymbol[hir.varDecls[d].pat];
                break;
              }
              case FlowTargetKind.Pat: {
                const pat = target.value;
                assigned = bound.patSymbol[pat];
                break;
              }
              case FlowTargetKind.Expr: {
                const e = target.value;
                passed.insert(e);
                if (bound.getAssignmentTargetKind(hir, e) === AssignmentKind.Definite) {
                  assigned = bound.symbolOfExpr(e);
                } else {
                  assigned = symbolIdDefault();
                }
                break;
              }
            }
            break matched;
          }
        }
        assigned = symbolIdDefault();
      }
      if (assigned !== symbol) open.add(antecedents);
    }
  }
  return passed.moved();
}

/**
 * `getSuggestedSymbolForNonexistentSymbol`, plus a flag that's true if the result is among the locals of a block
 * that exports it.
 * - `location`: the node's file and scope. `null` is nil, so only `globals` is searched.
 * - `text`: the text of `name`, which may be a task-local atom.
 * - `Err`: see `resolveWith`.
 */
export function filesSuggestedSymbolForNonexistentSymbol(
  self: Files,
  location: [FileId, ScopeId] | null,
  given: [SemaAtom, Bytes],
  meaning: SymFlags,
  symbols: SuggestionLookup,
  inGlobals: SuggestionGlobals,
): [SpellingSuggestion, boolean] | null | ThrownU32AndMemberId {
  const name = given[0];
  const text = given[1];
  const amongGlobals: Pinned<SuggestionCache> | null = inGlobals.kind === SuggestionGlobalsKind.Cached ? inGlobals.value : null;
  const amongGlobals2: Pinned<SuggestionCache> | null = amongGlobals;
  let amongLocals: [Pinned<SuggestionCache>, Pinned<SuggestionCache>] | null;
  switch (inGlobals.kind) {
    case SuggestionGlobalsKind.Cached: {
      const amongGlobals = inGlobals.value;
      amongLocals = [amongGlobals, amongGlobals];
      break;
    }
    case SuggestionGlobalsKind.Searched:
      amongLocals = null;
      break;
    case SuggestionGlobalsKind.Skipped:
      amongLocals = inGlobals.value;
      break;
  }
  const amongLocals2: [Pinned<SuggestionCache>, Pinned<SuggestionCache>] | null = amongLocals;
  let word: string | null = null as string | null;
  let isAmongLocals: boolean = false as boolean;
  // `getSuggestionForSymbolNameLookup`
  const lookup = (table: SymbolTable, tableEntry: Sym | null, meaning: SymFlags): Sym | null => {
    isAmongLocals = table.kind === SymbolTableKind.Locals;
    const found = symbols.getSymbol(tableEntry, meaning);
    if (found !== null) return found;
    // `GetSpellingSuggestion` first gets each candidate's name, then computes its edit distance.
    let suggestion: SpellingSuggestion | null;
    switch (table.kind) {
      case SymbolTableKind.Locals: {
        const { first: file, second: scope } = table;
        const hir = self.hir(file);
        const bound = self.bound(file);
        const s = bound.scopes[scope];
        // `IsGlobalSourceFile`: a script's declarations are globals.
        if (s.kind.kind === ScopeKindTag.File && symbolIdIsNone(s.symbol)) return null;
        // `KindInferType`: it has no table either. `Resolve` compares the name directly.
        if ((s.kind as ScopeKind).kind === ScopeKindTag.InferConstraint) return null;
        const known = amongLocals2 !== null ? amongLocals2[0].amongLocals.lookUp([file, scope, meaning, name]) : undefined;
        if (known !== undefined) {
          suggestion = known;
        } else {
          const all = bound.table(s.locals);
          const compare = (a: [Bytes, SpellingSuggestion], b: [Bytes, SpellingSuggestion]): int => {
            const suggestion = a[1];
            const x = suggestion.kind === SpellingSuggestionKind.Symbol ? sortKeyOfFirstDeclaration(self, suggestion.value) : null;
            const suggestion2 = b[1];
            const x2 = suggestion2.kind === SpellingSuggestionKind.Symbol ? sortKeyOfFirstDeclaration(self, suggestion2.value) : null;
            let x3: int;
            if (x !== null && x2 !== null) {
              const a = x as [boolean, u32, u32];
              const b = x2 as [boolean, u32, u32];
              const x4 = a[0];
              const x5 = b[0];
              const x6 = a[1];
              const x7 = b[1];
              const x8 = a[2];
              const x9 = b[2];
              x3 = bitOf(x4) - bitOf(x5) || orderOf(x6, x7) || orderOf(x8, x9);
            } else {
              const x4 = x2 !== null;
              const x5 = x !== null;
              x3 = bitOf(x4) - bitOf(x5);
            }
            const x4: int = x3;
            return x4 !== 0 ? x4 : orderOfBytes(a[0], b[0]);
          };
          const nameRunes = pinned(runesOf(text));
          let bestDistance: number = Math.floor(+((nameRunes.length as number) * 0.4)) + 0.9;
          let best: [Bytes, SpellingSuggestion] | null = null;
          for (const candidate of all) {
            const id = candidate[1];
            const decls = bound.symbol(id).decls;
            const decl = decls.length > 0 ? decls[0] : null;
            if (decl !== null && decl.kind === DeclKind.Fn) {
              const f = decl.value;
              // tsgo doesn't put the name of a function or class expression in any symbol table. `Resolve`
              // compares it directly.
              if (hir.fns[f].kind === FnKind.Expr) continue;
            } else if (decl !== null && decl.kind === DeclKind.Class) {
              const c = decl.value;
              if (bound.classOwner[c].kind === ClassOwnerKind.Expr) continue;
            }
            const item = candidate[0];
            const sym = self.sym(file, candidate[1]);
            if (!filesIsSpellingCandidate(self, sym, meaning, symbols)) continue;
            const name = self.atoms.bytes(item);
            const spellingSuggestion: SpellingSuggestion = { kind: SpellingSuggestionKind.Symbol, value: sym } as SpellingSuggestion;
            const distance = distanceOfCandidate([text, nameRunes.all()], getCandidateName(name), bestDistance);
            if (distance === null) continue;
            if (distance < bestDistance) {
              bestDistance = distance as number;
              best = [name, spellingSuggestion];
            } else {
              const bytes: [Bytes, SpellingSuggestion] | null = best;
              if (bytes === null || compare([name, spellingSuggestion], bytes) < 0) best = [name, spellingSuggestion];
            }
          }
          const bytes: [Bytes, SpellingSuggestion] | null = best;
          const suggestion2: SpellingSuggestion | null = bytes !== null ? bytes[1] : null;
          if (amongLocals2 !== null) {
            amongLocals2[1].amongLocals.insert_2([file, scope, meaning, name], suggestion2);
          }
          suggestion = suggestion2;
        }
        break;
      }
      case SymbolTableKind.Exports: {
        const container = table.value;
        const iterator: Pinned<Exports> = self.eachExportInTable(container);
        const compare = (a: [Bytes, SpellingSuggestion], b: [Bytes, SpellingSuggestion]): int => {
          const suggestion = a[1];
          const spellingSuggestion = suggestion as SpellingSuggestion;
          const x =
            spellingSuggestion.kind === SpellingSuggestionKind.Symbol ? sortKeyOfFirstDeclaration(self, spellingSuggestion.value) : null;
          const suggestion2 = b[1];
          const spellingSuggestion2 = suggestion2 as SpellingSuggestion;
          const x2 =
            spellingSuggestion2.kind === SpellingSuggestionKind.Symbol ? sortKeyOfFirstDeclaration(self, spellingSuggestion2.value) : null;
          let x3: int;
          if (x !== null && x2 !== null) {
            const a = x as [boolean, u32, u32];
            const b = x2 as [boolean, u32, u32];
            const x4 = a[0];
            const x5 = b[0];
            const x6 = a[1];
            const x7 = b[1];
            const x8 = a[2];
            const x9 = b[2];
            x3 = bitOf(x4) - bitOf(x5) || orderOf(x6, x7) || orderOf(x8, x9);
          } else {
            const x4 = x2 !== null;
            const x5 = x !== null;
            x3 = bitOf(x4) - bitOf(x5);
          }
          const x4: int = x3;
          return x4 !== 0 ? x4 : orderOfBytes(a[0], b[0]);
        };
        const nameRunes = pinned(runesOf(text));
        let bestDistance: number = Math.floor(+((nameRunes.length as number) * 0.4)) + 0.9;
        let best: [Bytes, SpellingSuggestion] | null = null;
        for (let next = iterator.next(); next !== null; next = iterator.next()) {
          const sym = next[1];
          if (!filesIsSpellingCandidate(self, sym, meaning, symbols)) continue;
          const name = self.atoms.bytes(next[0]);
          const spellingSuggestion: SpellingSuggestion = { kind: SpellingSuggestionKind.Symbol, value: next[1] } as SpellingSuggestion;
          const distance = distanceOfCandidate([text, nameRunes.all()], getCandidateName(name), bestDistance);
          if (distance === null) continue;
          if (distance < bestDistance) {
            bestDistance = distance as number;
            best = [name, spellingSuggestion];
          } else {
            const bytes: [Bytes, SpellingSuggestion] | null = best;
            if (bytes === null || compare([name, spellingSuggestion], bytes) < 0) best = [name, spellingSuggestion];
          }
        }
        const bytes: [Bytes, SpellingSuggestion] | null = best;
        suggestion = bytes !== null ? bytes[1] : null;
        break;
      }
      case SymbolTableKind.Globals: {
        if (inGlobals.kind === SuggestionGlobalsKind.Skipped) {
          suggestion = null;
          break;
        }
        let spellingSuggestion: SpellingSuggestion | null | undefined;
        if (amongGlobals2 !== null) {
          const f = (it: Pinned<SuggestionCache>): SpellingSuggestion | null | undefined => {
            const finish = it.amongGlobals.find(meaning);
            if (finish === null) return undefined;
            const placesIsSame = it.amongGlobals.rows.values.room[finish].lookUpBytes(text);
            return placesIsSame !== undefined ? placesIsSame : undefined;
          };
          spellingSuggestion = f(amongGlobals2);
        } else {
          spellingSuggestion = undefined;
        }
        const spellingSuggestion2 = spellingSuggestion;
        if (spellingSuggestion2 !== undefined) {
          const known: SpellingSuggestion | null = spellingSuggestion2 as SpellingSuggestion | null;
          suggestion = known;
          break;
        }
        // `getPrimitiveTypeAliasSuggestions`. `undefinedSymbol` is an entry of `globals`.
        const primitives: Lasting<[string, SemaAtom][]> = [
          ["string", KNOWN_String],
          ["number", KNOWN_Number],
          ["boolean", KNOWN_Boolean],
          ["object", KNOWN_Object],
          ["bigint", KNOWN_BigInt],
          ["symbol", KNOWN_Symbol],
        ];
        const all: Lasting<string[]> = (meaning & SYM_FLAGS_VARIABLE) !== 0 ? ["undefined"] : [];
        const syms = self.globals.entries.all();
        const compare = (a: [Bytes, SpellingSuggestion], b: [Bytes, SpellingSuggestion]): int => {
          const suggestion = a[1];
          const spellingSuggestion = suggestion as SpellingSuggestion;
          const x =
            spellingSuggestion.kind === SpellingSuggestionKind.Symbol ? sortKeyOfFirstDeclaration(self, spellingSuggestion.value) : null;
          const suggestion2 = b[1];
          const spellingSuggestion2 = suggestion2 as SpellingSuggestion;
          const x2 =
            spellingSuggestion2.kind === SpellingSuggestionKind.Symbol ? sortKeyOfFirstDeclaration(self, spellingSuggestion2.value) : null;
          let x3: int;
          if (x !== null && x2 !== null) {
            const a = x as [boolean, u32, u32];
            const b = x2 as [boolean, u32, u32];
            const x4 = a[0];
            const x5 = b[0];
            const x6 = a[1];
            const x7 = b[1];
            const x8 = a[2];
            const x9 = b[2];
            x3 = bitOf(x4) - bitOf(x5) || orderOf(x6, x7) || orderOf(x8, x9);
          } else {
            const x4 = x2 !== null;
            const x5 = x !== null;
            x3 = bitOf(x4) - bitOf(x5);
          }
          const x4: int = x3;
          return x4 !== 0 ? x4 : orderOfBytes(a[0], b[0]);
        };
        const nameRunes = pinned(runesOf(text));
        let bestDistance: number = Math.floor(+((nameRunes.length as number) * 0.4)) + 0.9;
        let best: [Bytes, SpellingSuggestion] | null = null;
        const vec: Pinned<Vec<[Bytes, SpellingSuggestion]>> = new Vec<[Bytes, SpellingSuggestion]>();
        for (const sym of syms) {
          const sym2 = sym[1];
          if (!filesIsSpellingCandidate(self, sym2, meaning, symbols)) continue;
          vec.push([self.atoms.bytes(sym[0]), { kind: SpellingSuggestionKind.Symbol, value: sym[1] }]);
        }
        {
          for (const primitive of primitives) {
            if (!((meaning & SYM_FLAGS_TYPE_ALIAS) !== 0 && self.globals.containsKey(primitive[1]))) continue;
            const word = primitive[0];
            vec.push([bytesNear(word), { kind: SpellingSuggestionKind.Word, value: word }]);
          }
          for (const item of all) {
            vec.push([bytesNear(item), { kind: SpellingSuggestionKind.Word, value: item }]);
          }
        }
        for (const candidate of vec.all()) {
          const distance = distanceOfCandidate([text, nameRunes.all()], getCandidateName(candidate[0]), bestDistance);
          if (distance === null) continue;
          if (distance < bestDistance) {
            bestDistance = distance as number;
            best = candidate as [Bytes, SpellingSuggestion] | null;
          } else {
            const bytes: [Bytes, SpellingSuggestion] | null = best;
            if (bytes === null || compare(candidate, bytes) < 0) best = candidate as [Bytes, SpellingSuggestion] | null;
          }
        }
        const bytes: [Bytes, SpellingSuggestion] | null = best;
        const suggestion2: SpellingSuggestion | null = bytes !== null ? bytes[1] : null;
        if (amongGlobals2 !== null) {
          const hashMap = amongGlobals2.amongGlobals.getOrInsertWith(meaning, () => HashMap.default2(OfBuf));
          hashMap.insert_2(Buf.of(text), suggestion2);
        }
        suggestion = suggestion2;
        break;
      }
    }
    const suggestion2 = suggestion;
    if (suggestion2 === null) return null;
    if (suggestion2.kind === SpellingSuggestionKind.Symbol) {
      return suggestion2.value;
    }
    const suggestion3 = suggestion2.value;
    word = suggestion3 as string | null;
    return null;
  };
  let found: Sym | null | ThrownU32AndMemberId;
  if (location !== null) {
    const file = location[0];
    const scope = location[1];
    found = self.resolveWith(file, scope, name, meaning, false, lookup);
  } else {
    const symbolTable: SymbolTable = { kind: SymbolTableKind.Globals } as SymbolTable;
    found = lookup(symbolTable, self.globals.get(name) ?? null, meaning);
  }
  const word2 = word;
  if (word2 !== null) {
    return [{ kind: SpellingSuggestionKind.Word, value: word2 }, false];
  }
  const sym = found as Sym | null | ThrownU32AndMemberId;
  if (sym instanceof ThrownU32AndMemberId) return sym;
  if (sym === null) return null;
  const declared = self.symbol(sym);
  const leadsToExport = isAmongLocals && symbolIdIsSome(declared.exportSymbol) && (declared.flags & SYM_FLAGS_VALUE) === 0;
  return [{ kind: SpellingSuggestionKind.Symbol, value: sym }, leadsToExport];
}

/** `getCandidateName` of `getSpellingSuggestionForName` */
function filesIsSpellingCandidate(self: Files, sym: Sym, meaning: SymFlags, symbols: SuggestionLookup): boolean {
  const flags = self.flags(sym);
  return (
    (flags & meaning) !== 0 ||
    ((flags & SYM_FLAGS_ALIAS) !== 0 && isSomeAnd(symbols.tryResolveAlias(sym), resolveAlias => (resolveAlias & meaning) !== 0))
  );
}

/** `node.End()` of the `ExpressionWithTypeArguments` that `class` extends, or 0 if unknown. */
export function endOfExtends(c: Checker, file: FileId, class_: Pinned<Class>): u32 {
  if (class_.extendsArgs.isEmpty()) return endOfExpr(c, file, class_.extends_);
  const text = checkerHir(c, file).text;
  let at: usize = skipTrivia(cowDeref_U8s(text), endOfTypeArgs(c, file, class_.extendsArgs));
  const all = cowDeref_U8s(text);
  if (at < all.length && all[at] === ch(",")) at = skipTrivia(cowDeref_U8s(text), at + 1);
  const all2 = cowDeref_U8s(text);
  if (at < all2.length && all2[at] === ch(">")) return ((at >>> 0) + 1) >>> 0;
  return 0;
}

/** `entityNameToString` */
function entityNameText(c: Checker, file: FileId, e: ExprId): Buf {
  const kind = fileInCheckedKind(checkerHir(c, file), e);
  switch (kind.kind) {
    case ExprKindTag.Dot: {
      const { obj, name } = kind;
      const buffer = pinned(entityNameText(c, file, obj));
      return concat(buffer.bytes(), letters("."), check_Atoms(c).bytes(name));
    }
    case ExprKindTag.Ident: {
      const name = kind.value;
      return atomText(c, name);
    }
    case ExprKindTag.This:
      return Buf.ofText("this");
    default:
      return new Buf();
  }
}

/**
 * The functions, and the file, that `markNodeAssignments` is called for because they declare a variable whose
 * assignments `checkIdentifier` asks for, and those that it may be called for.
 */
function functionsWithMarkedAssignments(
  self: Checker,
  file: FileId,
): [Pinned<HashSet<Node, typeof OfSemaNodeNode>>, Pinned<HashSet<Node, typeof OfSemaNodeNode>>] {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const markers = pinned(new Vec<[usize, u32, u32, boolean]>());
  const end = hir.exprs.length;
  for (let i = 0; i < end; i++) {
    const e = i >>> 0;
    const symbol = bound.symbolOfExpr(e);
    const kind = hir.exprs[e].kind;
    if (
      kind.kind !== ExprKindTag.Ident ||
      symbolIdIsNone(symbol) ||
      bound.isUnchecked(e) ||
      isNeverChecked(self, hir.exprs[e].pos) ||
      bound.getAssignmentTargetKind(hir, e) === AssignmentKind.Definite
    )
      continue;
    if (isDeclaredWithoutInitializer(self, file, e) || self.isCapturedWithOuterFlow(file, symbol, e)) {
      const mayComeEarly = !isOnlyCheckedInItsTurn(self, file, e);
      const depth = self.deferralDepth(file, e);
      markers.push([depth, hir.exprs[e].pos, symbol, mayComeEarly]);
    }
  }
  // In the order of `checkSourceElements` and `checkDeferredNodes`. The query of a type can reach some of them earlier, and
  // can defer a node earlier.
  sharedSortUnstableByKey<[usize, u32, SymbolId, boolean], [usize, u32]>(
    markers.all(),
    (given: [usize, u32, SymbolId, boolean]): [usize, u32] => {
      const depth = given[0];
      const pos = given[1];
      return [depth, pos];
    },
    usizeAndU32CmpOrd2,
  );
  const marked = pinned(HashSet.default2<Node, typeof OfSemaNodeNode>(OfSemaNodeNode));
  const all: Lasting<[usize, u32, u32, boolean][]> = markers.all();
  const set = pinned(HashSet.default2<Node, typeof OfSemaNodeNode>(OfSemaNodeNode));
  for (const value of all) {
    if (!value[3]) continue;
    const functionThatDeclares: Node | null = self.functionThatDeclares(file, value[2]);
    if (functionThatDeclares === null) continue;
    set.insert(functionThatDeclares);
  }
  const firstDeferred = partitionPoint(markers.room, 0, markers.length, (it: [usize, u32, SymbolId, boolean]): boolean => it[0] === 0);
  const markersAll: Lasting<[usize, u32, u32, boolean][]> = markers.all();
  for (let i = 0; i < markersAll.length; i++) {
    const [, , symbol, mayComeEarly] = markersAll[i];
    if (i === firstDeferred) {
      for (let i2 = i; i2 < markers.length; i2++) {
        const value: Node | null = self.functionThatDeclares(file, markers.room[i2][2]);
        if (value === null) continue;
        set.insert(value);
      }
    }
    const function_: Node | null = self.functionThatDeclares(file, symbol);
    if (function_ === null) continue;
    let holds: boolean = !mayComeEarly;
    if (holds) {
      // `lastAssignmentPos` may have been set by the walk of another function.
      holds = bound.assignmentsTo(symbol).some(x => isMarked(hir, marked, hir.node<ExprId>(x[1], exprIdToNode)));
    }
    if (holds) continue;
    set.remove(function_);
    if (!bound.assignmentsTo(symbol).some(x => isMarked(hir, set, hir.node<ExprId>(x[1], exprIdToNode)))) marked.insert(function_);
    set.insert(function_);
  }
  return [marked, set];
}

/** `TokenToString` of the operator of `a op b`, or of `a op= b`. */
export function operatorText(op: BinOp, isAssignment: boolean): Buf {
  let text: Bytes;
  switch (op) {
    case BinOp.Add:
      text = letters("+");
      break;
    case BinOp.Sub:
      text = letters("-");
      break;
    case BinOp.Mul:
      text = letters("*");
      break;
    case BinOp.Div:
      text = letters("/");
      break;
    case BinOp.Rem:
      text = letters("%");
      break;
    case BinOp.Pow:
      text = letters("**");
      break;
    case BinOp.Shl:
      text = letters("<<");
      break;
    case BinOp.Shr:
      text = letters(">>");
      break;
    case BinOp.UShr:
      text = letters(">>>");
      break;
    case BinOp.BitAnd:
      text = letters("&");
      break;
    case BinOp.BitOr:
      text = letters("|");
      break;
    case BinOp.BitXor:
      text = letters("^");
      break;
    case BinOp.Lt:
      text = letters("<");
      break;
    case BinOp.Le:
      text = letters("<=");
      break;
    case BinOp.Gt:
      text = letters(">");
      break;
    case BinOp.Ge:
      text = letters(">=");
      break;
    case BinOp.EqEq:
      text = letters("==");
      break;
    case BinOp.NotEq:
      text = letters("!=");
      break;
    case BinOp.EqEqEq:
      text = letters("===");
      break;
    case BinOp.NotEqEq:
      text = letters("!==");
      break;
    case BinOp.In:
      text = letters("in");
      break;
    case BinOp.Instanceof:
      text = letters("instanceof");
      break;
    case BinOp.And:
      text = letters("&&");
      break;
    case BinOp.Or:
      text = letters("||");
      break;
    case BinOp.Nullish:
      text = letters("??");
      break;
    default:
      text = letters(",");
      break;
  }
  if (isAssignment) return concat(text, letters("="));
  return Buf.of(text);
}

/** `bothAreBigIntLike` */
export function bothAreBigintLike(c: Checker, left: TypeId, right: TypeId): boolean {
  "use inline";
  return isAssignable(c, left, TYPE_ID_BIGINT) && isAssignable(c, right, TYPE_ID_BIGINT);
}

/** `closeEnoughKind`: true if `+` plausibly accepts the two operand types. */
export function mayBeAdded(c: Checker, left: TypeId, right: TypeId): boolean {
  const all: Lasting<u32[]> = [left, right];
  return all.every(
    x =>
      isAny(c, x) ||
      x === TYPE_ID_UNKNOWN ||
      isAssignable(c, x, TYPE_ID_NUMBER) ||
      isAssignable(c, x, TYPE_ID_BIGINT) ||
      isAssignable(c, x, TYPE_ID_STRING),
  );
}

/** True if `<`, `<=`, `>` and `>=` accept the two operand types. */
export function canBeOrdered(c: Checker, left: TypeId, right: TypeId): boolean {
  if (isAny(c, left) || isAny(c, right)) return true;
  const numeric = checkerUnion(c, UNARY_RESULT_TYPE_TABLE);
  const l = isAssignable(c, left, numeric);
  const r = isAssignable(c, right, numeric);
  return (l && r) || (!l && !r && areComparable(c, left, right));
}

/** `isTypeEqualityComparableTo`, in either direction. */
export function canBeEqual(c: Checker, left: TypeId, right: TypeId): boolean {
  return typeIdIsNull(left) || typeIdIsUndefined(left) || typeIdIsNull(right) || typeIdIsUndefined(right) || areComparable(c, left, right);
}

/** `isGlobalNaN` */
function isGlobalNan(self: Checker, file: FileId, e: ExprId): boolean {
  const kind = checkerHir(self, file).exprs[e].kind;
  if (kind.kind !== ExprKindTag.Ident) return false;
  const name = kind.value;
  if (!isText(check_Atoms(self).bytes(name), "NaN")) return false;
  const global = self.files.global(name, SYM_FLAGS_VALUE);
  if (global === null) return false;
  const sym = symbolOfIdentifier(self, file, e, name);
  return sym === null || global === null ? sym === null && global === null : sym.equals(global);
}

/** The types of the two operands of an operator whose result type doesn't depend on them, checked left to right. */
export function checkOperands(self: Checker, file: FileId, left: ExprId, right: ExprId): [TypeId, TypeId] {
  "use inline";
  const l = typeOfExpr(self, file, left);
  const r = typeOfExpr(self, file, right);
  return [l, r];
}

/** `checkInExpression` */
export function checkInExpression(self: Checker, file: FileId, left: ExprId, right: ExprId, leftType: TypeId, rightType: TypeId): void {
  const hir = checkerHir(self, file);
  const kind = hir.exprs[left].kind;
  if (kind.kind === ExprKindTag.PrivateIdentifier && !isParenthesized(hir, left)) {
    const name = kind.value;
    // `#x in v`: the left operand is a name, resolved in the enclosing classes, not a value. A name that none
    // of them declares is reported as missing on the right operand's type, unmodified.
    if (!arenaFewMapContainsKey(checkerBound(self, file).privateClass, left) && pinned(enclosingClasses(self, file, left)).length !== 0) {
      const start = hir.exprs[left].pos;
      const isUncheckedJs = isUncheckedJsSuggestion(self, file, left, rightType);
      reportNonexistentProperty(self, file, left, name, start, rightType, isUncheckedJs);
    }
  } else {
    const key = checkNonNullType(self, file, left, leftType);
    const expected = checkerUnion(self, GET_INDEX_TYPE_EX_TABLE);
    checkTypeAssignableTo(self, key, expected, spanOfParenthesizedExpr(self, file, left), null);
  }
  const object = checkNonNullType(self, file, right, rightType);
  const at = spanOfParenthesizedExpr(self, file, right);
  if (checkTypeAssignableTo(self, object, TYPE_ID_OBJECT, at, null) && hasEmptyObjectIntersection(self, rightType)) {
    errorAt(self, at, 2638, [{ kind: ArgKind.Type, value: rightType }]);
  }
}

/** `getErrorRangeForNode` of `e`, excluding enclosing parentheses. */
export function spanOfExpr(self: Checker, file: FileId, e: ExprId): [FileId, u32, u32] {
  "use inline";
  return [file, errorStartInsideParentheses(self, file, e), errorEndInsideParentheses(self, file, e)];
}

/** `getErrorRangeForNode` of `e`, including its enclosing parentheses. */
export function spanOfParenthesizedExpr(self: Checker, file: FileId, e: ExprId): [FileId, u32, u32] {
  "use inline";
  return [file, errorStartOf(self, file, e), errorEndOf(self, file, e)];
}

/** `errorAndMaybeSuggestAwait` */
export function errorAndMaybeSuggestAwait(
  self: Checker,
  at: [FileId, u32, u32],
  maybeMissingAwait: boolean,
  code: u32,
  args: Lasting<Arg[]>,
): void {
  "use inline";
  const didYouForget = pinned(newDiagnostic(self, at, 2773, []));
  const diagnostic = errorAt(self, at, code, args);
  if (maybeMissingAwait) diagnostic.addRelatedInfo(didYouForget);
}

/** `reportOperatorErrorUnless` */
export function reportOperatorErrorUnless(
  self: Checker,
  file: FileId,
  e: ExprId,
  op: BinOp,
  left: TypeId,
  right: TypeId,
  typesAreCompatible: (a: Checker, b: TypeId, c: TypeId) => boolean,
): void {
  "use inline";
  if (!typesAreCompatible(self, left, right)) reportOperatorError(self, file, e, op, left, right, typesAreCompatible);
}

/** `noteLookForSuggestion` for the identifier `e`, which doesn't resolve to a value. */
export function noteLookForIdentifier(self: Checker, file: FileId, e: ExprId, name: SemaAtom): void {
  const files = self.files;
  const bound = checkerBound(self, file);
  if (self.task.file !== file || self.discardsErrorsOfExportEquals !== null || files.export(files.fileSymbol(file), export_equals) === null)
    return;
  const all: Lasting<Lasting<[u32, u32][]>[]> = [bound.freeIdents, bound.aliasIdents];
  let found: u32 | null = null;
  for (const item of all) {
    const f = (idents: Lasting<[ExprId, ScopeId][]>): ScopeId | null => {
      const i = searchBy(idents, x => exprIdCmp(x[0], e));
      if (!!(i instanceof ThrownUsize)) return null;
      return idents[i][1];
    };
    const scopeId = f(item);
    if (scopeId !== null) {
      found = scopeId;
      break;
    }
  }
  const scope = found;
  // There's no suggestion for a name that has another meaning, or that needs a library.
  const text = check_Atoms(self).bytes(name);
  if (
    scope !== null &&
    !suggestedlibsContainsKey(text) &&
    !isPrimitiveTypeName(text) &&
    files.resolveName(file, scope, name, 0x7fffffff) === null
  ) {
    const meaning = SYM_FLAGS_VALUE | SYM_FLAGS_EXPORT_VALUE;
    const pos = checkerHir(self, file).exprs[e].pos;
    noteLookForSuggestion(self, file, pos, scope, name, meaning);
  }
}

/**
 * `reportOperatorError` for `e`, which is `a op b` or `a op= b`: 2365, 2367. `left` and `right` are the operand
 * types, and `isRelated` is the relation they fail.
 */
export function reportOperatorError(
  self: Checker,
  file: FileId,
  e: ExprId,
  op: BinOp,
  left: TypeId,
  right: TypeId,
  isRelated: ((a: Checker, b: TypeId, c: TypeId) => boolean) | null,
): void {
  let effectiveLeft: TypeId = left;
  let effectiveRight: TypeId = right;
  let wouldWorkWithAwait: boolean = false;
  if (isRelated !== null) {
    const l = awaitedNoAlias(self, left);
    const r = awaitedNoAlias(self, right);
    wouldWorkWithAwait = l !== null && r !== null && !(l === left && r === right) && isRelated(self, l, r);
    if (!wouldWorkWithAwait) {
      // `getBaseTypesIfUnrelated`
      const leftBase = baseOfLiteral(self, left);
      const rightBase = baseOfLiteral(self, right);
      if (!isRelated(self, leftBase, rightBase)) {
        effectiveLeft = leftBase;
        effectiveRight = rightBase as u32;
      }
    }
  }
  const [left2, right2]: [Pinned<Buf>, Pinned<Buf>] = typeNamesForErrorDisplay(self, effectiveLeft, effectiveRight);
  const at = spanOfExpr(self, file, e);
  if (op === BinOp.EqEq || op === BinOp.NotEq || op === BinOp.EqEqEq || op === BinOp.NotEqEq) {
    const args: Arg = { kind: ArgKind.Bytes, value: left2.bytes() };
    const args2: Arg = { kind: ArgKind.Bytes, value: right2.bytes() };
    errorAndMaybeSuggestAwait(self, at, wouldWorkWithAwait, 2367, [args, args2]);
    return;
  }
  const isAssignment = checkerHir(self, file).exprs[e].kind.kind === ExprKindTag.Assign;
  const operator = pinned(operatorText(op, isAssignment));
  const args: Arg = { kind: ArgKind.Bytes, value: operator.bytes() };
  const args2: Arg = { kind: ArgKind.Bytes, value: left2.bytes() };
  const args3: Arg = { kind: ArgKind.Bytes, value: right2.bytes() };
  errorAndMaybeSuggestAwait(self, at, wouldWorkWithAwait, 2365, [args, args2, args3]);
}

/**
 * `getSuggestedSymbolForNonexistentSymbol` for `name` resolves the `export =` of `file`, unless it finds a suggestion
 * before it gets to the exports.
 */
function noteLookForSuggestion(self: Checker, file: FileId, pos: u32, scope: ScopeId, name: SemaAtom, meaning: SymFlags): void {
  if (self.task.file !== file || self.discardsErrorsOfExportEquals !== null) return;
  const files = self.files;
  const alias = files.export(files.fileSymbol(file), export_equals);
  if (alias === null) return;
  if (isInClassOfMisplacedExportEquals(self, file, pos)) return;
  const text = check_Atoms(self).bytes(name);
  const lookup: Gc<Ref<Pinned<AliasInReach>>> = new Ref<Pinned<AliasInReach>>(new AliasInReach(self, alias, false));
  filesSuggestedSymbolForNonexistentSymbol(files, [file, scope], [name, text], meaning, new AliasInReachAsSuggestionLookup(lookup.value), {
    kind: SuggestionGlobalsKind.Skipped,
    value: null,
  });
  if (lookup.value.isReached) {
    noteLookAtExportEquals(self, file);
  }
}

/** `checkNaNEquality`: 2845. */
export function checkNanEquality(self: Checker, file: FileId, e: ExprId, isEquality: boolean, left: ExprId, right: ExprId): void {
  const isLeftNan = isGlobalNan(self, file, left);
  const isRightNan = isGlobalNan(self, file, right);
  if (!isLeftNan && !isRightNan) return;
  const hir = checkerHir(self, file);
  const location = isLeftNan ? right : left;
  // `IsEntityNameExpression(SkipParentheses(location))`
  const kind = hir.exprs[location].kind;
  const name =
    kind.kind === ExprKindTag.Ident || isPropertyAccessEntityNameExpression(hir, location)
      ? pinned(entityNameText(self, file, location))
      : pinned(Buf.ofText("..."));
  const not = isEquality ? NOTHING : letters("!");
  const suggestion = pinned(concat(not, letters("Number.isNaN("), name.bytes(), letters(")")));
  const didYouMean = pinned(
    newDiagnostic(self, spanOfParenthesizedExpr(self, file, location), 1369, [{ kind: ArgKind.Bytes, value: suggestion.bytes() }]),
  );
  const always = isEquality ? "false" : "true";
  const diagnostic = errorAt(self, spanOfExpr(self, file, e), 2845, [{ kind: ArgKind.Text, value: always }]);
  if (!(isLeftNan && isRightNan)) diagnostic.addRelatedInfo(didYouMean);
}

/**
 * `getSuggestedBooleanOperator`: 2447 for `&`, `|` or `^` between two booleans. It's reported on the operator. The
 * HIR doesn't store the operator's position, so it's found as the token before the right operand.
 */
export function reportBooleanOperands(self: Checker, file: FileId, e: ExprId, op: BinOp, right: ExprId): void {
  const hir = checkerHir(self, file);
  const operator = pinned(operatorText(op, hir.exprs[e].kind.kind === ExprKindTag.Assign));
  const suggested = op === BinOp.BitAnd ? "&&" : op === BinOp.BitOr ? "||" : "!==";
  const found = startOfTokenBefore(cowDeref_U8s(hir.text), startOf(self, file, right), operator.bytes());
  const at: [FileId, u32, u32] =
    found !== null
      ? [file, found, (found + (operator.length >>> 0)) >>> 0]
      : spanOfToken(self, file, startInsideParentheses(self, file, e));
  errorAt(self, at, 2447, [
    { kind: ArgKind.Bytes, value: operator.bytes() },
    { kind: ArgKind.Text, value: suggested },
  ]);
}

/** 6807 through `errorOrSuggestion`: an error in an enum member's initializer, a suggestion anywhere else. */
export function checkShiftCount(self: Checker, file: FileId, e: ExprId, op: BinOp, left: ExprId, right: ExprId): void {
  // `evaluateEnumMember` reports its own errors.
  const rhsEval = constantValue(self, file, right);
  const isError = checkerBound(self, file).parentOfExpr(e).kind === ParentKind.EnumInit;
  if ((isError || capturesSuggestions(self)) && rhsEval !== null && rhsEval.kind === EnumValueKind.Number) {
    const bits = rhsEval.value;
    if (numberAbs(+floatOf(bits)) >= 32) {
      const isAssignment = checkerHir(self, file).exprs[e].kind.kind === ExprKindTag.Assign;
      const leftText = pinned(sourceText(self, file, startOf(self, file, left), endOfExpr(self, file, left)));
      const operator = pinned(operatorText(op, isAssignment));
      const count = pinned(numberToString(floatOf(bits) % 32));
      const args: Arg = { kind: ArgKind.Bytes, value: leftText.bytes() };
      const args2: Arg = { kind: ArgKind.Bytes, value: operator.bytes() };
      const args3: Arg = { kind: ArgKind.Bytes, value: count.bytes() };
      const diagnostic = pinned(newDiagnostic(self, spanOfExpr(self, file, e), 6807, [args, args2, args3]));
      addErrorOrSuggestion(self, isError, diagnostic);
    }
  }
}

/** `checkForDisallowedESSymbolOperand`: 2469. `e` is `left op right` or `left op= right`. */
export function checkForDisallowedEsSymbolOperand(
  self: Checker,
  file: FileId,
  e: ExprId,
  op: BinOp,
  left: ExprId,
  right: ExprId,
  l: TypeId,
  r: TypeId,
): boolean {
  let offending: ExprId;
  if (maybeTypeOfKindConsideringBaseConstraint(self, l, ES_SYMBOL_LIKE)) offending = left;
  else if (maybeTypeOfKindConsideringBaseConstraint(self, r, ES_SYMBOL_LIKE)) offending = right;
  else return true;
  const at = spanOfParenthesizedExpr(self, file, offending);
  const isAssignment = checkerHir(self, file).exprs[e].kind.kind === ExprKindTag.Assign;
  errorAt(self, at, 2469, [{ kind: ArgKind.Bytes, value: operatorText(op, isAssignment).bytes() }]);
  return false;
}

/** `checkArithmeticOperandType`. Returns true if the operand type is valid. */
export function checkArithmeticOperandType(
  self: Checker,
  file: FileId,
  operand: ExprId,
  ty: TypeId,
  code: u32,
  isAwaitValid: boolean,
): boolean {
  // Most operands are numbers.
  if (isNumberLike(self, ty)) return true;
  const numeric = checkerUnion(self, UNARY_RESULT_TYPE_TABLE);
  if (isAssignable(self, ty, numeric)) return true;
  // `getAwaitedTypeOfPromise`
  let awaited: TypeId | null;
  if (isAwaitValid) {
    const promised = thenableValue(self, ty);
    awaited = promised !== null ? awaitedOrNone(self, promised) : null;
  } else {
    awaited = null;
  }
  const maybeMissingAwait = awaited !== null && holdsFor(awaited, awaited2 => isAssignable(self, awaited2, numeric));
  errorAndMaybeSuggestAwait(self, spanOfParenthesizedExpr(self, file, operand), maybeMissingAwait, code, []);
  return false;
}

/** `checkReferenceExpression` */
export function checkReferenceExpression(
  self: Checker,
  file: FileId,
  e: ExprId,
  invalidReference: u32,
  invalidOptionalChain: u32,
): boolean {
  const hir = checkerHir(self, file);
  const code = invalidReferenceCode(hir, e, invalidReference, invalidOptionalChain);
  if (code === null) return true;
  earlyErrorOnNode<Node>(self, file, hir.child(e), code, [], nodeToNode);
  return false;
}

/**
 * `headMessage` of `checkAssignmentOperator`. The property is looked up in the type of the object itself, so an
 * object that's possibly `undefined` or `null` has no such property. It's looked up by `left.Name().Text()`, which
 * isn't the name a private member is stored under.
 */
export function exactOptionalHeadMessage(self: Checker, file: FileId, left: ExprId, rightType: TypeId): u32 | null {
  const hir = checkerHir(self, file);
  const kind = fileInCheckedKind(hir, left);
  if (kind.kind !== ExprKindTag.Dot) return null;
  const { obj, name } = kind;
  if (
    !self.p.files.options.exactOptionalPropertyTypes ||
    isParenthesized(hir, left) ||
    isPrivateNameAt(hir, fileInNamePos(hir, left)) ||
    !maybeTypeOfKind(self, rightType, UNDEFINED)
  )
    return null;
  const object = typeOfExpr(self, file, obj);
  const target = typeOfPropertyOfType(self, object, name);
  if (target === null) return null;
  return isExactOptionalPropertyMismatch(self, rightType, target) ? 2412 : null;
}

/**
 * `checkAssignmentOperator` for `left op= right`: 2364 2779, or 2322 2412 if `rightType` isn't assignable to the
 * target. `leftType` is `checkExpression(left)`, with `null` and `undefined` removed for an arithmetic operator.
 * `rightType` is the assigned type, which for such an operator is its result type.
 */
export function checkAssignmentOperator(
  self: Checker,
  file: FileId,
  op: BinOp,
  left: ExprId,
  right: ExprId,
  leftType: TypeId,
  rightType: TypeId,
): void {
  const hir = checkerHir(self, file);
  // A setter may accept a wider type than the getter returns: `checkPropertyAccessExpression` with `writeOnly`,
  // which `(a.b) += c` doesn't reach, and `AccessFlagsWriting`.
  const kind = fileInCheckedKind(hir, left);
  let property: [ExprId, SemaAtom] | null;
  if (kind.kind === ExprKindTag.Dot && !isParenthesized(hir, left)) {
    property = [kind.obj, kind.name];
  } else if (kind.kind === ExprKindTag.Index) {
    const { obj, index } = kind;
    const kind2 = hir.exprs[index].kind;
    if (kind2.kind === ExprKindTag.String) {
      const name = kind2.value;
      property = [obj, name];
    } else {
      property = null;
    }
  } else {
    property = null;
  }
  let expected: TypeId = leftType;
  if (!isErrorType(self, leftType) && property !== null) {
    const [obj, name] = property;
    const object = typeOfExpr(self, file, obj);
    const object2 = self.nonNullType(object);
    const read = typeOfProperty(self, object2, name);
    const writeType = writeTypeOfProperty(self, object2, name);
    if (writeType !== null && read !== writeType) {
      expected = writeType;
      // `checkPropertyAccessExpression` ends with `getFlowTypeOfAccessExpression`.
      if (fileInCheckedKind(hir, left).kind === ExprKindTag.Dot) {
        const propertyOfType = getPropertyOfType(self, object2, name);
        const prop: Pinned<SemaTypesProp> | null = propertyOfType !== null ? propertyOfType[0] : null;
        const right = fileInNamePos(hir, left);
        const right2 = hir.exprs[left].end;
        const target = targetKind(self, file, left);
        expected = self.getFlowTypeOfAccessExpression(file, left, prop, writeType, [file, right, right2], target);
      }
    }
  }
  if (!checkReferenceExpression(self, file, left, 2364, 2779)) return;
  const headMessage = exactOptionalHeadMessage(self, file, left, rightType);
  // `AssignmentKindDefinite` uses the target's declared type. For a target that's read first, a literal type is
  // replaced by its base type: `checkIdentifier`, `getFlowTypeOfAccessExpression`.
  if (!(op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish)) expected = baseOfLiteral(self, expected);
  const at = spanOfParenthesizedExpr(self, file, left);
  checkTypeAssignableToAndOptionallyElaborate(self, rightType, expected, at, [file, right], false, headMessage, null);
}

/**
 * `getBaseTypeOfLiteralTypeForComparison`: `1` and `2` are compared as numbers, and an enum member as the string
 * or number it is, regardless of the enum's other members.
 */
export function baseForComparison(self: Checker, ty: TypeId): TypeId {
  return mapType(self, ty, (c, m) => {
    const data2 = data(c, m);
    switch (data2.it.kind) {
      case TypeDataKind.StringLit:
      case TypeDataKind.Template:
      case TypeDataKind.StringMapping:
        return TYPE_ID_STRING;
      case TypeDataKind.EnumLit:
        if (data2.it.value.kind === EnumValueKind.String) return TYPE_ID_STRING;
        if (data2.it.value.kind === EnumValueKind.Number) return TYPE_ID_NUMBER;
        break;
      case TypeDataKind.NumberLit:
      case TypeDataKind.Enum:
        return TYPE_ID_NUMBER;
      case TypeDataKind.BigIntLit:
        return TYPE_ID_BIGINT;
      case TypeDataKind.BoolLit:
        return TYPE_ID_BOOLEAN;
    }
    return m;
  });
}

/** `checkNonNullType`: the type of `node` with `null` and `undefined` removed, which aren't allowed here. */
export function checkNonNullType(self: Checker, file: FileId, node: ExprId, ty: TypeId): TypeId {
  return self.checkNonNullTypeWithReporter(ty, (c, error) => {
    // Without `strictNullChecks` TypeScript still refuses `null` and `undefined` themselves.
    if (c.files.options.strictNullChecks && !reportsNullChecks(c, file)) return;
    const [at, code, name] = objectPossiblyNullError(c, file, node, error);
    const all: Lasting<Pinned<Buf>[]> = name !== null ? [name] : [];
    const args = pinned(new Vec<Arg>());
    args.reserve(all.length);
    for (const item of all) args.push({ kind: ArgKind.Bytes, value: item.bytes() });
    errorAt(c, at, code, args.all());
  });
}

/**
 * `reportObjectPossiblyNullOrUndefinedError`, and the error `checkNonNullTypeWithReporter` reports for `unknown`.
 * Returns the span, the code (18050, 18046 to 18049, 2531 to 2533 or 2571), and the name argument.
 */
function objectPossiblyNullError(
  self: Checker,
  file: FileId,
  node: ExprId,
  error: NonNullError,
): [[FileId, u32, u32], u32, Pinned<Buf> | null] {
  const hir = checkerHir(self, file);
  const isName = isEntityName(self, file, node);
  let code: u32;
  switch (error.kind) {
    case NonNullErrorKind.IsUnknown:
      if (isName) {
        code = 18046;
        break;
      }
      code = 2571;
      break;
    case NonNullErrorKind.IsPossibly: {
      const { undefined_, null_ } = error;
      const kind = hir.exprs[node].kind;
      if (kind.kind === ExprKindTag.Null && !isParenthesized(hir, node)) {
        // `(null)` and `(undefined)` are parenthesized expressions.
        code = 18050;
      } else if (kind.kind === ExprKindTag.Ident && kind.value === KNOWN_undefined && isName) {
        code = 18050;
      } else if (isName && undefined_ && null_) {
        code = 18049;
      } else if (isName && undefined_ && !null_) {
        code = 18048;
      } else if (isName && !undefined_) {
        code = 18047;
      } else if (!isName && undefined_ && null_) {
        code = 2533;
      } else if (!isName && undefined_ && !null_) {
        code = 2532;
      } else {
        code = 2531;
      }
      break;
    }
  }
  let name: Pinned<Buf> | null;
  switch (code) {
    case 18050:
      if (hir.exprs[node].kind.kind === ExprKindTag.Null) {
        name = Buf.ofText("null");
        break;
      }
      name = entityNameText(self, file, node);
      break;
    case 18046:
    case 18047:
    case 18048:
    case 18049:
      name = entityNameText(self, file, node);
      break;
    default:
      name = null;
  }
  return [spanOfParenthesizedExpr(self, file, node), code, name];
}

/**
 * True for a name short enough to be quoted in the message: `IsEntityNameExpression(node)`,
 * `len(entityNameToString(node)) < 100`. In a type query `a.b` is a qualified name, which doesn't count, and
 * `this` is an Identifier.
 */
function isEntityName(self: Checker, file: FileId, e: ExprId): boolean {
  const hir = checkerHir(self, file);
  const isName = checkerBound(self, file).isInTypeQuery(e)
    ? holdsFor(hir.exprs[e].kind, kind => (kind.kind === ExprKindTag.Ident || kind.kind === ExprKindTag.This) && !isParenthesized(hir, e))
    : isEntityNameExpression(hir, e);
  return isName && pinned(entityNameText(self, file, e)).length < 100;
}

/** Start of `e` in the source, including its enclosing parentheses. */
export function startOf(self: Checker, file: FileId, e: ExprId): u32 {
  return semaHirStartOf(checkerHir(self, file), e);
}

/** Start of `e`, excluding parentheses that enclose all of it. */
export function startInsideParentheses(self: Checker, file: FileId, e: ExprId): u32 {
  return hirStartInsideParentheses(checkerHir(self, file), e);
}

/** `GetErrorRangeForNode` for a declaration. */
export function errorRangeOfDeclaration(self: Checker, file: FileId, decl: Decl): [u32, u32] | null {
  const hir = checkerHir(self, file);
  // The source text of the default library and of JSON isn't stored, so an end can't be computed.
  if (cowDeref_U8s(hir.text).length === 0) {
    const start = declarationNameStart(self, file, decl);
    if (start === null) return null;
    return [start, start];
  }
  const node = hir.node(decl, declToNode);
  return nodeIsSome(node) ? getErrorRangeForNode(self, file, node) : null;
}

/** `declaration.Loc`, or `null` if the HIR doesn't store it. */
export function filesLocOfDeclaration(self: Files, file: FileId, decl: Decl): TextRange | null {
  const hir = self.hir(file);
  const bound = self.bound(file);
  let pat: PatId;
  switch (decl.kind) {
    case DeclKind.EnumMember: {
      const member = decl.value;
      const list = hir.enumMembers;
      return (list !== null ? list.all() : [])[member].loc;
    }
    case DeclKind.Member: {
      const member = decl.value;
      return hir.members[member].loc;
    }
    case DeclKind.ParameterProperty: {
      const parameter = decl.value;
      return hir.params[parameter].loc;
    }
    case DeclKind.Var:
      pat = decl.value;
      break;
    case DeclKind.Param:
      pat = decl.value;
      break;
    case DeclKind.Require:
      pat = decl.value;
      break;
    default: {
      const statement = filesStatementOfDeclaration(self, file, decl);
      if (statement === null) return null;
      return hir.stmts[statement].loc;
    }
  }
  const item = bound.patParent[pat];
  if (item.kind === PatParentKind.Param) {
    const parameter = item.value;
    return hir.params[parameter].loc;
  }
  if (item.kind === PatParentKind.Var) {
    const declaration = item.value;
    return hir.varDecls[declaration].loc;
  }
  return null;
}

/** The statement node of `decl`. */
export function filesStatementOfDeclaration(self: Files, file: FileId, decl: Decl): StmtId | null {
  const hir = self.hir(file);
  const data = hir.data(hir.node(decl, declToNode));
  if (data.kind === NodeDataKind.Stmt) return data.value;
  return null;
}

/** `GetTokenPosOfNode` for a declaration: the position of its first token, including decorators and modifiers. */
export function filesStartOfDeclaration(self: Files, file: FileId, decl: Decl): u32 {
  const hir = self.hir(file);
  const bound = self.bound(file);
  let pat: PatId;
  let statement: StmtId;
  arm2: {
    switch (decl.kind) {
      case DeclKind.Var:
        pat = decl.value;
        break;
      case DeclKind.Param:
        pat = decl.value;
        break;
      case DeclKind.Require:
        pat = decl.value;
        break;
      case DeclKind.Fn: {
        const function_ = decl.value;
        return hir.fns[function_].start;
      }
      case DeclKind.Class: {
        const class_ = decl.value;
        return hir.classes[class_].start;
      }
      case DeclKind.Interface: {
        const interface_ = decl.value;
        return hir.stmts[hir.interfaces[interface_].stmt].start;
      }
      case DeclKind.Alias: {
        const alias = decl.value;
        return hir.stmts[hir.aliases[alias].stmt].start;
      }
      case DeclKind.Enum: {
        const enumeration = decl.value;
        const list = hir.enums;
        const id = (list !== null ? list.all() : [])[enumeration].stmt;
        return hir.stmts[id].start;
      }
      case DeclKind.EnumMember: {
        const member = decl.value;
        const list = hir.enumMembers;
        return (list !== null ? list.all() : [])[member].pos;
      }
      case DeclKind.Module: {
        const module = decl.value;
        const list = hir.modules;
        const id = (list !== null ? list.all() : [])[module].stmt;
        return hir.stmts[id].start;
      }
      case DeclKind.TypeParam: {
        const parameter = decl.value;
        return hir.typeParams[parameter].start;
      }
      case DeclKind.ImportDefault: {
        const import_ = decl.value;
        return hir.imports[import_].clauseStart;
      }
      case DeclKind.ImportNamespace: {
        const import_ = decl.value;
        return hir.imports[import_].namespaceStart;
      }
      case DeclKind.ImportSpec: {
        const specifier = decl.value;
        return hir.importSpecs[specifier].start;
      }
      case DeclKind.ImportEquals: {
        const import_ = decl.value;
        const list = hir.importEquals;
        const id = (list !== null ? list.all() : [])[import_].stmt;
        return hir.stmts[id].start;
      }
      case DeclKind.ExportSpec: {
        const specifier = decl.value;
        return hir.exportSpecs[specifier].start;
      }
      case DeclKind.ExportStarAs:
        statement = decl.value;
        break arm2;
      case DeclKind.ExportExpr:
        statement = decl.value;
        break arm2;
      case DeclKind.UmdGlobal:
        statement = decl.value;
        break arm2;
      case DeclKind.ModuleExports:
        return hirStartInsideParentheses(hir, decl.value);
      case DeclKind.ExportsProperty:
        return hirStartInsideParentheses(hir, decl.value);
      case DeclKind.Expando:
        return hirStartInsideParentheses(hir, decl.value);
      case DeclKind.ThisProperty:
        return hirStartInsideParentheses(hir, decl.value);
      case DeclKind.ObjectLiteral:
        return hirStartInsideParentheses(hir, decl.value);
      case DeclKind.Member: {
        const member = decl.value;
        return hir.members[member].start;
      }
      case DeclKind.ParameterProperty: {
        const parameter = decl.value;
        return hir.params[parameter].pos;
      }
      case DeclKind.Property: {
        const property = decl.value;
        return hir.props[property].start;
      }
      case DeclKind.TypeLiteral: {
        const node = decl.value;
        return hir.types[node].pos;
      }
      case DeclKind.File:
      case DeclKind.CommonJsVariable:
        return 0;
    }
    const item = bound.patParent[pat];
    switch (item.kind) {
      case PatParentKind.Param: {
        const parameter = item.value;
        return hir.params[parameter].pos;
      }
      case PatParentKind.Prop: {
        const element = item.second;
        return hir.patProps[element].pos;
      }
      case PatParentKind.Elem: {
        const element = item.second;
        return hir.patElems[element].start;
      }
      case PatParentKind.Var:
      case PatParentKind.None:
        return hir.pats[pat].pos;
    }
    unreachable();
  }
  const kind = hir.stmts[statement].kind;
  if (kind.kind === StmtKindTag.ExportStar) return kind.starPos;
  return hir.stmts[statement].start;
}

/**
 * `isAssignmentToReadonlyEntity(expr, symbol, getAssignmentTargetKind(expr))`. `expr` is the access `obj.name` or
 * `obj[name]`.
 */
export function isAssignmentToReadonlyEntity(
  self: Checker,
  file: FileId,
  expr: ExprId,
  obj: ExprId,
  symbol: Pinned<SemaTypesProp>,
): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const files = self.files;
  if (!isAssignmentTarget(self, file, expr)) return false;
  // `getResolvedSymbol(SkipParentheses(expr.Expression()))`
  const kind = hir.exprs[obj].kind;
  const expressionSymbol = kind.kind === ExprKindTag.Ident ? symbolOfIdentifier(self, file, obj, kind.value) : null;
  // "CommonJS module.exports is never readonly"
  if (expressionSymbol !== null && (files.flags(expressionSymbol) & SYM_FLAGS_MODULE_EXPORTS) !== 0) return false;
  if (isReadonlySymbol(self, symbol)) {
    // "Allow assignments to readonly properties within constructors of the same class declaration."
    const declaration = shapeValueDeclaration(symbol);
    if (declaration !== null && declaration.kind === PropSourceKind.Symbol) {
      const property = declaration.value;
      if ((flagsOfProperty(self, property) & SYM_FLAGS_PROPERTY) !== 0) {
        if (hir.exprs[obj].kind.kind === ExprKindTag.This && !isParenthesized(hir, obj)) {
          const controlFlowContainer = getControlFlowContainer(self, file, bound.parentOfExpr(expr));
          if (controlFlowContainer.kind === ContainerKind.Fn) {
            const ctor = controlFlowContainer.value;
            if (hir.fns[ctor].kind === FnKind.Constructor) {
              const owner = bound.fns[ctor].owner;
              if (owner.kind === FnOwnerKind.Member) {
                const constructor_ = owner.value;
                const filesValueDeclaration = files.valueDeclaration(property);
                if (filesValueDeclaration !== null) {
                  const [declaredIn, valueDeclaration] = filesValueDeclaration;
                  const class_ = bound.memberOwner[constructor_];
                  let isWriteableSymbol: boolean;
                  switch (valueDeclaration.kind) {
                    case DeclKind.Member: {
                      const member = valueDeclaration.value;
                      // `isLocalPropertyDeclaration`
                      isWriteableSymbol = declaredIn === file && equalsMemberOwner(bound.memberOwner[member], class_);
                      break;
                    }
                    case DeclKind.ParameterProperty: {
                      const parameter = valueDeclaration.value;
                      // `isLocalParameterProperty`
                      isWriteableSymbol = declaredIn === file && bound.paramFn[parameter] === ctor;
                      break;
                    }
                    case DeclKind.ThisProperty: {
                      // `isLocalThisPropertyAssignment`. `isLocalThisPropertyAssignmentConstructorFunction` looks for a
                      // symbol whose parent's declaration is a constructor, and there's no such symbol
                      // (`getThisClassAndSymbolTable`).
                      const parent = files.symbolParent(property);
                      const parent2 = parent !== null ? files.valueDeclaration(parent) : null;
                      if (
                        class_.kind === MemberOwnerKind.Class &&
                        parent2 !== null &&
                        parent2[0] === file &&
                        equalsDecl(parent2[1], { kind: DeclKind.Class, value: class_.value })
                      ) {
                        isWriteableSymbol = true;
                      } else {
                        isWriteableSymbol = false;
                      }
                      break;
                    }
                    default:
                      isWriteableSymbol = false;
                  }
                  return !isWriteableSymbol;
                }
              }
            }
          }
        }
      }
    }
    return true;
  }
  // "references through namespace import should be readonly". `resolvedSymbol` is the local symbol, which a
  // namespace import shares with an exported declaration of the same name.
  const kind2 = hir.exprs[obj].kind as ExprKind;
  let local: Sym | null;
  if (
    kind2.kind === ExprKindTag.Ident &&
    hir.imports.length !== 0 &&
    expressionSymbol !== null &&
    files.parentOfSymbol(expressionSymbol) !== null
  ) {
    const name = kind2.value;
    local = files.resolveName(file, enclosingScopeOfExpr(self, file, obj), name, SYM_FLAGS_VALUE | SYM_FLAGS_EXPORT_VALUE);
  } else {
    local = null;
  }
  const it: Sym | null = local ?? expressionSymbol;
  return (
    it !== null &&
    (files.flags(it) & SYM_FLAGS_ALIAS) !== 0 &&
    isSomeAnd(files.declarationOfAliasSymbol(it), declarationOfAliasSymbol => declarationOfAliasSymbol[1].kind === DeclKind.ImportNamespace)
  );
}
