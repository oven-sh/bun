"use on demand";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, isText, startsWithText } from "../../../rust/bytes.ts";
import { Ref, USIZE_MAX, caught, holdsFor, unfailing, unreachable } from "../../../rust/core.ts";
import { usizeOfFloat } from "../../../rust/formatting.ts";
import { addAsUtf8, asUtf8 } from "../../../rust/highway.ts";
import { type Aim, ToPlace, aim, aimed } from "../../../rust/pointers.ts";
import { Vec, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { bitOf, letters, subarray, swap, u64 } from "dough";
import { type BArray, BKind, type BObject, Identifier as AstBIdentifier, bWriteToHasher } from "../../ast/b.ts";
import type { Binding } from "../../ast/binding.ts";
import {
  type Arrow,
  type Await,
  type Binary,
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
  type If as AstEIf,
  type Import,
  Index,
  type JSXElement,
  Missing,
  type New,
  Null,
  SpecialKind,
  Spread,
  Super,
  type Template,
  type TemplateContents,
  TemplateContentsKind,
  TemplateTag,
  This,
  Unary,
  Undefined,
  type Yield,
  identifierCallCanBeUnwrappedIfUnused,
  identifierInit,
  identifierSetCallCanBeUnwrappedIfUnused,
  identifierSetCanBeRemovedIfUnused,
  identifierSetMustKeepDueToWithStmt,
  newNumber,
  numberToUsize,
} from "../../ast/e.ts";
import {
  type Data as AstExprData,
  DataKind as AstExprDataKind,
  EXPR_EMPTY,
  Expr,
  Tag,
  booleanIntoDataStore,
  dataAsEArray,
  dataAsENumber,
  dataAsEString,
  dataEArray,
  dataEArrow,
  dataEBinary,
  dataECall,
  dataEClass,
  dataEDot,
  dataEFunction,
  dataEIdentifier,
  dataEIf,
  dataEImport,
  dataEIndex,
  dataEJsxElement,
  dataENew,
  dataENumber,
  dataEObject,
  dataESpecial,
  dataEString,
  dataETemplate,
  dataEUnary,
  dataIsStringValue,
  dataTag,
  getValueOfData,
  getValueOfData_16,
  getValueOfData_21,
  getValueOfData_5,
  identifierIntoDataStore,
  numberIntoDataStore,
} from "../../ast/expr.ts";
import { type Arg, type Class, Decl, Fn, FnBody, Property as AstGProperty, PropertyKind } from "../../ast/g.ts";
import {
  type AstRef,
  Data as AstData,
  FUNCTION_NONE,
  FlagsFunction,
  LOC_EMPTY,
  type Loc,
  Location,
  PROPERTY_NONE,
  Property as AstProperty,
  REF_NONE,
  Range,
  refEq,
  refEql,
  refHash,
  refInnerIndex,
  refIsEmpty,
  refIsSymbol,
  refIsValid,
  refToNullable,
} from "../../ast/index.ts";
import { knownGlobalMinifyGlobalConstructor } from "../../ast/known-global.ts";
import { DeclaredSymbol, LocRef, OptionalChain, StrictModeKind, storeRefAsPtr, storeRefEq, storeRefGet } from "../../ast/nodes.ts";
import { Code, codeUnaryAssignTarget } from "../../ast/op.ts";
import { type ReplaceableExport, replaceableExportIsReplace, serverComponentsModeIsServerSide } from "../../ast/runtime.ts";
import {
  type Block,
  type If as AstSIf,
  Kind as AstSKind,
  Local,
  LocalOrigin,
  type Return,
  SExpr,
  type SFunction,
  type Switch,
  Throw,
  kindIsUsing,
  localOriginIsCommonjsExport,
} from "../../ast/s.ts";
import { Kind as AstScopeKind, Member, type Members, type Scope, membersPut } from "../../ast/scope.ts";
import { type Data as AstStmtData, DataKind as AstStmtDataKind, Stmt } from "../../ast/stmt.ts";
import { AstSymbol, Kind as AstSymbolKind } from "../../ast/symbol.ts";
import { MetadataKind } from "../../ast/ts.ts";
import { astAllocTake } from "../../bun-alloc/index.ts";
import { babyVecIntoBumpSlice, babyVecIntoBumpSliceMut } from "../../bun-alloc/mimalloc-arena.ts";
import { isAllAscii } from "../../bun-core/index.ts";
import { immutableStartsWith } from "../../bun-core/string/immutable.ts";
import { isStrictModeReservedWord } from "../../bun-core/string/index.ts";
import { genericIndexGetUsize, genericIndexOptionalGet } from "../../bun-core/util.ts";
import {
  type ArrayHashMap,
  StringArrayHashMap,
  autoContextEql_AstRef,
  autoContextEql_Loc,
  autoContextHash_AstRef,
  autoContextHash_Loc,
} from "../../collections/array-hash-map.ts";
import type { PoolGuard } from "../../collections/pool.ts";
import {
  vecAppend,
  vecAt,
  vecInitCapacity,
  vecInitOne2,
  vecLenU32,
  vecOrderedRemove_GProperty,
  vecSlice,
  vecSliceMut,
} from "../../collections/vec-ext.ts";
import {
  type AutoHashContext,
  HashMap,
  OfAutoHashContext3,
  autoHashContextCtxEql_AstRef,
  autoHashContextCtxHash_AstRef,
} from "../../collections/zig-hash-map.ts";
import { boxU8sEqPartialEq } from "../../common/answers.ts";
import { ownIntoDataStore } from "../../common/traits.ts";
import { ThrownJsParserErrorError } from "../error.ts";
import { maybeCommaSpreadError, maybeRelocateVarsToTopLevel, maybeRewritePropertyAccess } from "../fold.ts";
import { findSymbol } from "../index.ts";
import { rangeOfIdentifier } from "../lexer.ts";
import { functionCalledInPlace } from "../lower/defer-requires.ts";
import { dropNamespaceOfLoweredCallee, visitImportInMockPath } from "../lower/hoist-test-mocks.ts";
import { expandImportMetaGlob, isImportMetaGlobCall, isObjectKeysCall, readImportMetaGlobCall } from "../lower/import-meta-glob.ts";
import { bumpName3, lowerStandardDecoratorsExpr } from "../lower/lower-decorators.ts";
import {
  LowerUsingDeclarationsContext,
  b,
  callRuntime,
  checkDynamicSpecifier,
  conditionalNamespaceRecords,
  currentScope,
  currentScopeMut,
  declareSymbol,
  exprCanBeRemovedIfUnused,
  generateTempVar,
  getReactRefreshHookSignalDecl,
  getReactRefreshHookSignalInit,
  handleIdentifier,
  handleImportMetaHotAcceptCall,
  handleReactRefreshHookCall,
  handleReactRefreshPostVisitFunctionBody,
  ignoreNamespaceLocalTestUse,
  ignoreUsage,
  ignoreUsageOfRuntimeRequire,
  importRecordListItems,
  isDotDefineMatch,
  isSimpleParameterList,
  isSourceRuntime,
  isStrictMode,
  isValidAssignmentTarget,
  jsxClassicMemberExpression,
  jsxImport,
  jsxImportAutomatic,
  keepExprSymbolName,
  loadNameFromRef,
  markFeatureUnderKeptDirective,
  markStrictModeFeature,
  maybeKeepExprSymbolName,
  maybeTransposeIfImport,
  maybeTransposeIfRequire,
  maybeTransposeIfRequireResolve,
  nearestStmtListMut,
  newExpr,
  newSymbol,
  noteDestructuredLocals,
  noteTrackedNamespaceUse,
  pLog,
  pS,
  panic,
  popScope,
  promiseAllImportItems,
  pushScopeForVisitPass,
  recordAssignment,
  recordImportPropertyUse,
  recordScopeUse,
  recordUsage,
  recordUsageOfRuntimeRequire,
  registerDynamicImportNamespaceLocal,
  registerDynamicImportNamespaceLocalMulti,
  replaceDeclAndPossiblyRemove,
  reportStackOverflow,
  requireNamespaceRef,
  selectLocalKind,
  shouldLowerUsingDeclarations,
  shouldRemoveDeadStatements,
  stmtsToSingleStmt,
  substituteSingleUseSymbolInStmt,
  trackPromiseAllDestructure,
  transposeRequire,
  transposeRequireResolveKnownString,
  tryTrackDynamicImportDestructure,
  valueForDefine,
  valueForRequire,
  valueForThis,
} from "../p.ts";
import type { P } from "../parse/index.ts";
import {
  ARGUMENTS_STR,
  CHILDREN,
  DATA_ZERO,
  FnOnlyDataVisit,
  FnOrArrowDataVisit,
  type HookContext,
  JSXImport,
  JSXTransformType,
  ReactRefresh,
  RelocateVarsMode,
  type ScopeOrder,
  StmtsKind,
  StrictModeFeature,
  StringVoidMap,
  THIS,
  type TempRef,
  ThenCatchChain,
  TransposeState,
  UsedAs,
  VisitArgsOpts,
  VisitDeclOpts,
  floatToInt32,
  isEvalOrArguments,
  usedAsFrom,
  usedAsIsAssigned,
  usedAsIsAssignedOrDeleted,
  usedAsIsInitializer,
  usedAsLeadsToCall,
  usedAsOfItem,
} from "../parser.ts";
import {
  ReactCompilerHost,
  ReactCompilerHostAsHost_5,
  dropSymbolsOfReplacedFunction,
  enterReactCompilerCandidate,
  reactCompilerCandidateExpr,
} from "../react-compiler-host.ts";
import {
  SideEffects,
  sideEffectsShouldKeepStmtInDeadControlFlow,
  sideEffectsSimplifyBoolean_38,
  sideEffectsSimplifyUnusedExpr,
  sideEffectsToBoolean,
  sideEffectsToNumber,
  sideEffectsTypeof,
} from "../scan/scan-side-effects.ts";
import { BinaryExpressionVisitor } from "./visit-binary.ts";
import { visitAndAppendStmt } from "./visit-stmt.ts";
import { type Cow, CowKind } from "../../model/alloc/borrow.ts";
import { allocSliceCopy, allocSliceCopy2 } from "../../model/alloc/mimalloc-arena.ts";
import { truncate } from "../../model/ast/nodes.ts";
import { isSafeToRecurse } from "../../model/core/util.ts";
import { call } from "../../model/js-parser.ts";
import { Runtime, memberListFirst } from "../../options-types/jsx.ts";
import { BackRef } from "../../ptr/index.ts";
import { PendingCompile, type ReactCompilerState, maybeCompilePending } from "../../react-compiler/program.ts";

const USESTATE_IS_NOT: Bytes = letters(
  '"useState" is not available in a server component. If you need interactivity, consider converting part of this to a Client Component (by adding `"use client";` to the top of the file).',
);

const CANNOT_SPECIFY_THE: Bytes = letters('Cannot specify the "__proto__" property more than once per object');

const CANNOT_USE_A: Bytes = letters('Cannot use a "use strict" directive in a function with a non-simple parameter list');

const FEATURE_FROM_BUN: Bytes = letters('feature() from "bun:bundle" can only be used directly in an if statement or ternary condition');

const THIS_CALL_TO: Bytes = letters('This call to "require" will not be bundled because it has multiple arguments');

function dropPoolGuardStringVoidMap(poolGuard: Pinned<PoolGuard<Pinned<StringVoidMap>>>): void {
  poolGuard.node.drop();
}

export function visitExpr<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, e: Ref<Expr>): void {
  "use inline";
  // SCAN_ONLY monomorphizations must never reach the visit pass.
  visitExprAs(self, e, UsedAs.Value);
}

function visScope<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>): Pinned<Scope> {
  return currentScopeMut(self);
}

function visitExprAs<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, e: Ref<Expr>, usedAs: UsedAs): void {
  if (!isSafeToRecurse(self.stackCheck) || self.reportedStackOverflow) {
    // The caller assumes `e` was visited, so replace it. Don't mutate it on a revisit
    // because it can be part of a shared `define` value.
    if (!self.isRevisitForSubstitution) e.value = e.value.withData({ kind: AstExprDataKind.EMissing, value: new Missing() });
    reportStackOverflow(self, e.value.loc);
    return;
  }
  if (usedAsIsAssigned(usedAs) && !isValidAssignmentTarget(self, e.value))
    pLog(self).addError<Bytes>(self.source, e.value.loc, letters("Invalid assignment target"));
  // Explicit match over the tags that have a visitor defined below.
  // Any tag without a visitor leaves `*e` unchanged.
  switch (dataTag(e.value.data)) {
    case Tag.ENewTarget:
    case Tag.EString:
    case Tag.ENumber:
      return;
    case Tag.EThis:
      eThis(self, e);
      return;
    case Tag.EImportMeta:
      eImportMeta(self, e, usedAs);
      return;
    case Tag.ESpread:
      eSpread(self, e);
      return;
    case Tag.EIdentifier:
      eIdentifier(self, e, usedAs);
      return;
    case Tag.EJsxElement:
      eJsxElement(self, e);
      return;
    case Tag.ETemplate:
      eTemplate(self, e);
      return;
    case Tag.EBinary:
      eBinary(self, e);
      return;
    case Tag.EIndex:
      eIndex(self, e, usedAs);
      return;
    case Tag.EUnary:
      eUnary(self, e);
      return;
    case Tag.EDot:
      eDot(self, e, usedAs);
      return;
    case Tag.EIf:
      eIf(self, e, usedAs);
      return;
    case Tag.EAwait:
      eAwait(self, e);
      return;
    case Tag.EYield:
      eYield(self, e);
      return;
    case Tag.EArray:
      eArray(self, e, usedAs);
      return;
    case Tag.EObject:
      eObject(self, e, usedAs);
      return;
    case Tag.EImport:
      eImport(self, e);
      return;
    case Tag.ECall:
      eCall(self, e, usedAs);
      return;
    case Tag.ENew:
      eNew(self, e);
      return;
    case Tag.EArrow:
      eArrow(self, e);
      return;
    case Tag.EFunction:
      eFunction(self, e);
      return;
    case Tag.EClass:
      eClass(self, e);
      return;
    default:
      return;
  }
}

export function visitStmtsAndPrependTempRefs<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  stmts: Pinned<Vec<Stmt>>,
  opts: Ref<StmtsKind>,
): void {
  "use inline";
  // p.temp_refs_to_declare.deinit(p.arena); + reset to empty
  self.tempRefsToDeclare.become(new Vec<TempRef>());
  visitStmts(self, stmts, opts.value);
}

export function recordDeclaredSymbol<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, ref: AstRef): void {
  recordDeclaredSymbolIn(self, ref, false);
}

/**
 * `ownScope`: the name of a function or class expression, bound in the
 * expression's own scope rather than the one being visited.
 */
function recordDeclaredSymbolIn<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, ref: AstRef, ownScope: boolean): void {
  self.declaredSymbols.append(new DeclaredSymbol(ref, !ownScope && storeRefEq(self.currentScope, self.moduleScope)));
}

export function visitFunc<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  func: Pinned<Fn>,
  openParensLoc: Loc,
  isExpr: boolean,
): Fn {
  const func2 = pinned(func.copy());
  const oldFnOrArrowData = self.fnOrArrowDataVisit;
  const oldFnOnlyData = pinned(self.fnOnlyDataVisit.moved());
  self.fnOnlyDataVisit.become(FnOnlyDataVisit.default());
  self.fnOrArrowDataVisit = new FnOrArrowDataVisit(
    /* isInsideLoop */ false,
    /* isInsideSwitch */ false,
    /* isOutsideFnOrArrow */ false,
    /* tryBodyCount */ 0,
  );
  self.fnOnlyDataVisit.become(new FnOnlyDataVisit(true));
  const entered = self.whileLoading.enterFunction(openParensLoc);
  const name = func2.name;
  if (name !== null) {
    const nameRef = refToNullable(name.ref_);
    if (nameRef !== null) {
      recordDeclaredSymbolIn(self, nameRef, isExpr);
      const symbolName = loadNameFromRef(self, nameRef);
      if (isEvalOrArguments(symbolName)) {
        unfailing(
          () => markStrictModeFeature(self, StrictModeFeature.EvalOrArguments, rangeOfIdentifier(self.source, name.loc), symbolName),
          ThrownJsParserErrorError,
        );
      }
    }
  }
  const bodyLoc = func2.body.loc;
  const bodyStmts = func2.body.stmts;
  const rcCandidate = enterReactCompilerCandidate(
    self,
    (func2.flags & (1 << FlagsFunction.IsUniqueFormalParameters)) !== 0,
    storeRefEq(self.currentScope, self.moduleScope),
    (func2.flags & (1 << FlagsFunction.HasReactHooksSuppression)) !== 0,
    func2.args,
    (func2.flags & (1 << FlagsFunction.HasRestArg)) !== 0,
    bodyStmts,
  );
  unfailing(() => pushScopeForVisitPass(self, AstScopeKind.FunctionArgs, openParensLoc), ThrownJsParserErrorError);
  const args = func2.args;
  visitArgs(self, args, new VisitArgsOpts(bodyStmts, (func2.flags & (1 << FlagsFunction.HasRestArg)) !== 0, true));
  // Stmt is Copy — copy the slice into a bump-backed Vec.
  unfailing(() => pushScopeForVisitPass(self, AstScopeKind.FunctionBody, bodyLoc), ThrownJsParserErrorError);
  const stmts = pinned(vecOf(bodyStmts));
  let tempOpts = StmtsKind.FnBody;
  if (rcCandidate.isTaken) {
    const name = func2.name;
    self.reactCompilerPending = new PendingCompile(
      func2.args,
      func2.flags,
      bodyLoc,
      /* argsLoc */ func2.openParensLoc,
      rcCandidate.binding,
      name !== null && refIsValid(name.ref_) ? name.ref_ : null,
      rcCandidate.inReactHoc,
      rcCandidate.isTopLevel,
    );
  }
  try {
    const ref = new Ref<StmtsKind>(tempOpts);
    try {
      visitStmtsAndPrependTempRefs(self, stmts, ref);
    } finally {
      tempOpts = ref.value;
    }
  } catch (e) {
    if (!(e instanceof ThrownJsParserErrorError)) throw e;
    unreachable();
  }
  self.reactCompilerPending = null;
  const result = self.reactCompilerResult;
  self.reactCompilerResult = null;
  if (result !== null) {
    func2.args = result.args;
    func2.flags = result.flags;
    const b = rcCandidate.binding;
    if (b !== null) recordUsage(self, b);
  }
  if (self.options.features.reactFastRefresh) {
    // react_refresh.hook_ctx_storage is `Option<NonNull<Option<HookContext>>>`
    // pointing at a stack-local on the visitStmt caller frame.
    // `ReactRefresh.hook_ctx_mut` centralises the raw-pointer deref and returns a
    // borrow detached from `self` (the storage is on the caller's stack frame), so
    // it can be held across the `&mut self` method call below.
    // There is no storage for a method, which takes no signature.
    // `handleReactRefreshPostVisitFunctionBody` does not re-enter
    // `hookCtxStorage` (it only touches `stmts` and unrelated `P` fields).
    const p = self.reactRefresh.hookCtxStorage;
    const hook = p !== null ? p.value : null;
    if (hook !== null) handleReactRefreshPostVisitFunctionBody(self, stmts, hook);
  }
  func2.body = new FnBody(bodyLoc, babyVecIntoBumpSliceMut(stmts));
  // A sloppy-mode function with a simple parameter list has a mapped
  // `arguments` object: `arguments[0] = v` rebinds the first parameter.
  if (
    !isStrictMode(self) &&
    refIsValid(func2.argumentsRef) &&
    self.symbols.room[refInnerIndex(func2.argumentsRef)].useCountEstimate > 0 &&
    isSimpleParameterList(func2.args, (func2.flags & (1 << FlagsFunction.HasRestArg)) !== 0)
  ) {
    for (const arg of func2.args) {
      const data = arg.binding.data;
      if (data.kind === BKind.BIdentifier) recordAssignment(self, storeRefAsPtr<Pinned<AstBIdentifier>>(data.value)!.ref);
    }
  }
  popScope(self);
  popScope(self);
  self.reactCompilerMayReplaceBody = rcCandidate.prevMayReplaceBody;
  self.fnOrArrowDataVisit = oldFnOrArrowData;
  self.fnOnlyDataVisit.become(oldFnOnlyData);
  self.whileLoading.functionsAround = (self.whileLoading.functionsAround - entered) >>> 0;
  return func2.copy();
}

function eThis<TYPESCRIPT extends boolean>(p: P<TYPESCRIPT, false>, e: Ref<Expr>): void {
  "use inline";
  p.thisExprCount = (p.thisExprCount + 1) >>> 0;
  const exp = valueForThis(p, e.value.loc);
  if (exp !== null) e.value = exp as Expr;
}

function eSpread<TYPESCRIPT extends boolean>(p: P<TYPESCRIPT, false>, e: Ref<Expr>): void {
  const data = e.value.data;
  if (data.kind === AstExprDataKind.ESpread) {
    const exp = data.value;
    const spread = storeRefAsPtr<Pinned<Spread>>(exp)!;
    const ref = new Ref<Expr>(spread.value);
    visitExpr(p, ref);
    spread.value = ref.value;
  }
}

function eAwait<TYPESCRIPT extends boolean>(p: P<TYPESCRIPT, false>, e: Ref<Expr>): void {
  const data = e.value.data;
  if (data.kind === AstExprDataKind.EAwait) {
    const e_ = data.value;
    p.awaitTarget = storeRefAsPtr<Pinned<Await>>(e_)!.value.data;
    const await_ = storeRefAsPtr<Pinned<Await>>(e_)!;
    const ref = new Ref<Expr>(await_.value);
    visitExpr(p, ref);
    await_.value = ref.value;
  }
}

function eYield<TYPESCRIPT extends boolean>(p: P<TYPESCRIPT, false>, e: Ref<Expr>): void {
  const data = e.value.data;
  if (data.kind === AstExprDataKind.EYield) {
    const e_ = data.value;
    const yield_ = storeRefAsPtr<Pinned<Yield>>(e_)!;
    if (yield_.value !== null) {
      const ref = new Ref<Expr>(yield_.value!);
      visitExpr(p, ref);
      yield_.value = ref.value;
    }
  }
}

function eImportMeta<TYPESCRIPT extends boolean>(p: P<TYPESCRIPT, false>, e: Ref<Expr>, usedAs: UsedAs): void {
  const expr = e.value;
  // `p.define: &'a Define` is `Copy`; hoist the reference so the
  // `dots.get` borrow is tied to `'a`, not `&*p`, and `&mut self`
  // helpers below can be called while iterating without laundering.
  const defines = p.define;
  const meta = defines.dots.inner.get(letters("meta"));
  if (meta !== null) {
    for (const define of meta.all()) {
      if (!isDotDefineMatch(p, expr, define.parts.all())) continue;
      // Substitute user-specified defines
      e.value = valueForDefine(p, expr.loc, usedAs, define.data);
      return;
    }
  }
}

function eIdentifier<TYPESCRIPT extends boolean>(p: P<TYPESCRIPT, false>, e: Ref<Expr>, usedAs: UsedAs): void {
  // The substitution revisit re-enters with an already-resolved `Ref`.
  // `findSymbol` below only looks in `scope.members`, so a symbol that
  // lives only in `scope.generated` (e.g. a React Compiler outlined
  // function) would be re-bound to a fresh `Unbound` and the renamer
  // would lose the link to its declaration.
  if (p.isRevisitForSubstitution) return;
  const expr = e.value;
  let e_ = dataEIdentifier(expr.data)!;
  const name = loadNameFromRef(p, e_);
  if (isStrictMode(p) && isStrictModeReservedWord(name)) {
    unfailing(
      () => markStrictModeFeature(p, StrictModeFeature.ReservedWord, rangeOfIdentifier(p.source, expr.loc), name),
      ThrownJsParserErrorError,
    );
  }
  const result = unfailing(() => findSymbol(p, expr.loc, name), ThrownJsParserErrorError);
  // Order matters: assigning a fresh `Ref` clears the packed user-bit
  // flags (intentional — the parse-time ref carries no flags), so set
  // `ref_` first, then derive the visit-time flags into the user bits.
  e_ = result.ref;
  const ref = new Ref<u64>(e_);
  identifierSetMustKeepDueToWithStmt(ref, result.isInsideWithScope);
  e_ = ref.value;
  if (
    p.options.features.defersRequires &&
    (p.whileLoading.functionsAround === 0 || result.isInsideWithScope || usedAs === UsedAs.DeleteTarget)
  )
    p.whileLoading.noteRead(result.ref);
  // Handle assigning to a constant
  if (usedAsIsAssigned(usedAs)) {
    // A write to the name of a class with lowered class decorators goes to
    // the class's own immutable binding, not to `innerClassRef`.
    const found =
      p.decoratedClassNames.all().find(([inner]) => {
        return refEq(inner, result.ref);
      }) ?? null;
    if (found !== null) {
      const [innerRef, nameRef] = found;
      ignoreUsage(p, innerRef);
      recordUsage(p, nameRef);
      e_ = nameRef;
    }
    if (p.symbols.room[refInnerIndex(result.ref)].kind === AstSymbolKind.Constant) {
      // TODO: silence this for runtime transpiler
      const r = rangeOfIdentifier(p.source, expr.loc);
      const v = pinned(new Buf());
      v.addText('The symbol "');
      addAsUtf8(v, name);
      v.addText('" was declared a constant here:');
      const text: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Owned, value: v };
      const location = Location.initOrNull(p.source, rangeOfIdentifier(p.source, result.declareLoc!));
      const notes: Lasting<AstData[]> = [new AstData(text, location)];
      const isError = p.constValues.containsKey(result.ref, refHash, refEq) || p.options.bundle;
      if (isError) {
        pLog(p).addRangeErrorFmtWithNotes(p.source, r, notes, `Cannot assign to "${asUtf8(name)}" because it is a constant`);
      } else {
        pLog(p).addRangeErrorFmtWithNotes(p.source, r, notes, `This assignment will throw because "${asUtf8(name)}" is a constant`);
      }
    } else if (refEql(p.exportsRef, e_)) {
      // Assigning to `exports` in a CommonJS module must be tracked to undo the
      // `module.exports` -> `exports` optimization.
      p.commonjsModuleExportsAssignedDeoptimized = true;
    }
    recordAssignment(p, result.ref);
  }
  let originalName: Bytes | null = null;
  // Substitute user-specified defines for unbound symbols
  if (p.symbols.room[refInnerIndex(e_)].kind === AstSymbolKind.Unbound && !result.isInsideWithScope && usedAs !== UsedAs.DeleteTarget) {
    // `p.define: &'a Define` is `Copy`; hoist so the returned
    // `&DefineData` is tied to `'a`, not `&*p`, and `&mut self`
    // helpers (`valueForDefine`) below need no lifetime laundering.
    const defines = p.define;
    const def = defines.forIdentifier(name);
    if (def !== null) {
      if (!def.valueless()) {
        const newvalue = valueForDefine(p, expr.loc, usedAs, def);
        // Don't substitute an identifier for a non-identifier if this is an
        // assignment target, since it'll cause a syntax error
        if (dataTag(newvalue.data) === Tag.EIdentifier || !usedAsIsAssigned(usedAs)) {
          ignoreUsage(p, e_);
          e.value = newvalue;
          return;
        }
        originalName = def.getOriginalName();
      }
      // Copy the side effect flags over in case this expression is unused
      if (def.canBeRemovedIfUnused()) {
        const ref = new Ref<u64>(e_);
        identifierSetCanBeRemovedIfUnused(ref, true);
        e_ = ref.value;
      }
      if (def.callCanBeUnwrappedIfUnused() === CallUnwrap.IfUnused && !p.options.ignoreDceAnnotations) {
        const ref = new Ref<u64>(e_);
        identifierSetCallCanBeUnwrappedIfUnused(ref, true);
        e_ = ref.value;
      }
      // If the user passed --drop=console, drop all property accesses to console.
      if (def.methodCallMustBeReplacedWithUndefined() && usedAsLeadsToCall(usedAs)) p.methodCallMustBeReplacedWithUndefined = true;
    }
    // Substitute uncalled "require" for the require target
    if (refEql(p.requireRef, e_) && !isSourceRuntime(p)) {
      // mark a reference to __require only if this is not about to be used for a call target
      if (usedAs !== UsedAs.CallTarget && p.options.features.allowRuntime) recordUsageOfRuntimeRequire(p);
      e.value = valueForRequire(p, expr.loc);
      return;
    }
  }
  e.value = handleIdentifier(p, expr.loc, e_, originalName, usedAs, true);
}

function visitArgs<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, args: Lasting<Pinned<Arg>[]>, opts: VisitArgsOpts): void {
  const strictLoc = fnBodyContainsUseStrict(opts.body);
  const hasSimpleArgs = isSimpleParameterList(args, opts.hasRestArg);
  // StringVoidMap::get returns a pool guard; Drop releases.
  let duplicateArgsCheck: Pinned<PoolGuard<Pinned<StringVoidMap>>> | null = null;
  try {
    // Section 15.2.1 Static Semantics: Early Errors: "It is a Syntax Error if
    // FunctionBodyContainsUseStrict of FunctionBody is true and
    // IsSimpleParameterList of FormalParameters is false."
    if (strictLoc !== null && !hasSimpleArgs) pLog(self).addRangeError(self.source, self.source.rangeOfString(strictLoc), CANNOT_USE_A);
    // Section 15.1.1 Static Semantics: Early Errors: "Multiple occurrences of
    // the same BindingIdentifier in a FormalParameterList is only allowed for
    // functions which have simple parameter lists and which are not defined in
    // strict mode code."
    if (opts.isUniqueFormalParameters || strictLoc !== null || !hasSimpleArgs || isStrictMode(self)) {
      const next = pinned(StringVoidMap.get());
      if (duplicateArgsCheck !== null) dropPoolGuardStringVoidMap(duplicateArgsCheck);
      duplicateArgsCheck = next;
    }
    for (const arg of args) {
      visitTsDecorators(self, arg.tsDecorators);
      // reborrow per-iter.
      const dup = duplicateArgsCheck !== null ? duplicateArgsCheck.node.value!.data : null;
      visitBinding(self, arg.binding, dup);
      if (arg.default_ !== null) {
        const ref = new Ref<Expr>(arg.default_!);
        visitExpr(self, ref);
        arg.default_ = ref.value;
      }
    }
    return;
  } finally {
    if (duplicateArgsCheck !== null) dropPoolGuardStringVoidMap(duplicateArgsCheck);
  }
}

function visitTsDecorators<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, decs: Lasting<Expr[]>): void {
  "use inline";
  for (let i = 0; i < decs.length; i++) {
    const ref = new Ref<Expr>(decs[i]);
    visitExpr(self, ref);
    decs[i] = ref.value;
  }
}

export function visitDecls<TYPESCRIPT extends boolean, IS_POSSIBLY_DECL_TO_REMOVE extends Exact<boolean>>(
  self: P<TYPESCRIPT, false>,
  decls: Lasting<Pinned<Decl>[]>,
  kind: AstSKind,
  isExport: boolean,
  isPossiblyDeclToRemove: IS_POSSIBLY_DECL_TO_REMOVE,
): usize {
  const wasConst = kind === AstSKind.KConst;
  // A namespace member isn't a module export.
  const canReplaceExports = isPossiblyDeclToRemove && self.enclosingNamespaceArgRef === null;
  let j: usize = 0;
  // Iterate by index so kept entries can be written back through `decls[j]`
  // while scanning ahead.
  const end = decls.length;
  for (let i = 0; i < end; i++) {
    const decl = decls[i];
    visitBinding(self, decl.binding, null);
    const val = decl.value;
    if (val !== null) {
      let val2 = val;
      const wasAnonymousNamedExpr = val2.isAnonymousNamed();
      const prevRequireToConvertCount = self.importsToConvertFromRequire.length;
      const { macroCallCount: prevMacroCallCount, isControlFlowDead: origDead, inDeletedExport: origInDeleted } = self;
      // `replacement` is a `BackRef` so the
      // borrow of `this.options` does not survive across `visitExprAs(&mut self)`.
      // `BackRef` invariant: `this.options.features.replaceExports` is never mutated
      // during the visit pass, so the entry strictly outlives this loop body.
      let replacement: BackRef<ReplaceableExport, Gc<Ref<ReplaceableExport>>> | null = null;
      if (canReplaceExports) {
        const data = decl.binding.data;
        if (data.kind === BKind.BIdentifier) {
          const idRef = storeRefAsPtr<Pinned<AstBIdentifier>>(data.value)!.ref;
          const name = loadNameFromRef(self, idRef);
          const replaceableExport = self.options.features.replaceExports.getPtr(name);
          const found: [BackRef<ReplaceableExport, Gc<Ref<ReplaceableExport>>>, boolean] | null =
            replaceableExport !== null
              ? [BackRef.newReplaceableExport(replaceableExport), replaceableExportIsReplace(replaceableExport)]
              : null;
          if (found !== null) {
            const [ptr, isReplace] = found;
            replacement = ptr;
            if (self.options.features.deadCodeElimination && !isReplace) {
              self.isControlFlowDead = true;
              self.inDeletedExport = true;
            }
          }
        }
      }
      if (self.options.features.reactFastRefresh) self.reactRefresh.lastHookSeen = undefined as Pinned<Call> | null | undefined;
      // Propagate name from binding to anonymous decorated class expressions
      const prevDecoratorClassName = self.decoratorClassName;
      if (wasAnonymousNamedExpr) {
        const data = val2.data;
        if (data.kind === AstExprDataKind.EClass) {
          const eClass = data.value;
          if (storeRefAsPtr<Pinned<Class>>(eClass)!.shouldLowerStandardDecorators) {
            const data = decl.binding.data;
            if (data.kind === BKind.BIdentifier) {
              const id = storeRefGet(data.value);
              self.decoratorClassName = loadNameFromRef(self, id.ref);
            }
          }
        }
      }
      if (self.reactCompiler !== null) {
        const data = decl.binding.data;
        if (data.kind === BKind.BIdentifier) {
          const id = data.value;
          const inHoc = reactCompilerCandidateExpr(self, val2);
          if (inHoc !== null) {
            self.reactCompilerCandidateName = storeRefAsPtr<Pinned<AstBIdentifier>>(id)!.ref;
            self.reactCompilerInReactHoc = inHoc;
          }
        }
      }
      const data = decl.binding.data;
      const ref = new Ref<Expr>(val2);
      visitExprAs(self, ref, data.kind === BKind.BObject ? UsedAs.DestructuredInitializer : UsedAs.Initializer);
      val2 = ref.value;
      self.reactCompilerCandidateName = null;
      self.reactCompilerInReactHoc = false;
      decl.value = val2;
      self.decoratorClassName = prevDecoratorClassName;
      if (self.options.features.reactFastRefresh) {
        // When hooks are immediately assigned to something, we need to hash the binding.
        const lastHook = self.reactRefresh.lastHookSeen;
        if (lastHook !== undefined) {
          const call = dataECall(decl.value.data);
          if (call !== null) {
            if (lastHook === storeRefAsPtr<Pinned<Call>>(call)!) {
              // disjoint field borrows — `reactRefresh.hookCtxStorage`
              // points at caller-frame stack storage (detached lifetime via
              // `hook_ctx_mut`), and `symbols` is an independent field of `P`.
              const p = self.reactRefresh.hookCtxStorage;
              if (p === null) unreachable();
              const hasher = p.value!.hasher;
              bWriteToHasher(decl.binding.data, hasher, self.symbols.all());
            }
          }
        }
      }
      if (self.options.features.unwrapCommonjsToEsm) {
        if (prevRequireToConvertCount < self.importsToConvertFromRequire.length) {
          const data = decl.binding.data;
          if (data.kind === BKind.BIdentifier) {
            const ref_ = storeRefAsPtr<Pinned<AstBIdentifier>>(data.value)!.ref;
            const value = decl.value;
            if (value !== null) {
              const data = value.data;
              if (data.kind === AstExprDataKind.ERequireString) {
                const req = data.value;
                const unwrappedId = genericIndexOptionalGet(req.unwrappedId);
                if (unwrappedId !== null) {
                  const at = genericIndexGetUsize(unwrappedId);
                  const deferred = self.importsToConvertFromRequire.room[at];
                  deferred.namespace = deferred.namespace.withRef(ref_);
                  self.importItemsForNamespace.insert(ref_, pinned(StringArrayHashMap.default2<LocRef>()));
                  continue;
                }
              }
            }
          }
        }
      }
      // `const|let|var <binding> = await import("str")` — record which
      // exports of the importee are observed so the linker can drop
      // the rest from its namespace. The statement is left as written.
      block: {
        if (!self.options.bundle) break block;
        // `await import(x)`, or a local already holding a tracked
        // namespace (`const ns = await import(x); const { a } = ns`).
        let namespaceRef: u64;
        const data = val2.data;
        let records: Pinned<Vec<u32>>;
        if (data.kind === AstExprDataKind.EAwait) {
          const data2 = storeRefAsPtr<Pinned<Await>>(data.value)!.value.data;
          if (data2.kind === AstExprDataKind.EImport && refIsValid(storeRefAsPtr<Pinned<Import>>(data2.value)!.namespaceRef)) {
            const im = data2.value;
            namespaceRef = storeRefAsPtr<Pinned<Import>>(im)!.namespaceRef;
            records = vecOf([storeRefAsPtr<Pinned<Import>>(im)!.importRecordIndex]);
          } else {
            break block;
          }
        } else if (data.kind === AstExprDataKind.EIdentifier) {
          const id = data.value;
          const records2 = self.dynamicImportNamespaceLocals.get(id, autoHashContextCtxHash_AstRef, autoHashContextCtxEql_AstRef);
          if (records2 !== null && decl.binding.data.kind === BKind.BObject) {
            namespaceRef = id;
            records = records2.clone();
          } else {
            break block;
          }
        } else {
          break block;
        }
        const declData = decl.binding.data;
        if (declData.kind === BKind.BObject) {
          const obj = declData.value;
          if (
            tryTrackDynamicImportDestructure(
              self,
              namespaceRef,
              records.all(),
              storeRefAsPtr<Pinned<BObject>>(obj)!.getProperties(),
              isExport,
            ) !== null
          ) {
            noteTrackedNamespaceUse(self, namespaceRef);
            // Another `var` declaration is the same variable.
            if (kind !== AstSKind.KVar && !isExport) noteDestructuredLocals(self, storeRefAsPtr<Pinned<BObject>>(obj)!.getProperties());
          }
        } else if (declData.kind === BKind.BIdentifier) {
          const id = declData.value;
          if (kind !== AstSKind.KVar && !isExport) {
            const local = storeRefAsPtr<Pinned<AstBIdentifier>>(id)!.ref;
            if (self.importItemsForNamespace.containsKey(local, autoHashContextCtxHash_AstRef)) break block;
            registerDynamicImportNamespaceLocalMulti(self, local, decl.binding.loc, records.all());
            noteTrackedNamespaceUse(self, namespaceRef);
          }
        }
      }
      // `const ns = cond ? require("./a") : null` — a local bound to one
      // of several namespaces (or nothing).
      if (!(!self.options.bundle || isExport || kind === AstSKind.KVar)) {
        const data = val2.data;
        const declData = decl.binding.data;
        if (data.kind === AstExprDataKind.EIf && declData.kind === BKind.BIdentifier) {
          const id = declData.value;
          const records = pinned(new Vec<u32>());
          if (conditionalNamespaceRecords(self, val2, records) === null) {
            // `await import()` branches already consumed above must escape.
            for (const r of records.all()) self.dynamicImportEscapedRecords.insert_12(r, true);
          } else {
            // `ns.a` can't become `a`: `ns` may be null.
            for (const r of records.all()) self.dynamicImportNeedsObject.insert_12(r, true);
            if (
              records.length !== 0 &&
              !self.importItemsForNamespace.containsKey(storeRefAsPtr<Pinned<AstBIdentifier>>(id)!.ref, autoHashContextCtxHash_AstRef)
            )
              registerDynamicImportNamespaceLocalMulti(
                self,
                storeRefAsPtr<Pinned<AstBIdentifier>>(id)!.ref,
                decl.binding.loc,
                records.all(),
              );
          }
        }
      }
      // `const [{a}, ns] = await Promise.all([import("a"), import("b")])`
      if (!(!self.options.bundle || isExport || kind === AstSKind.KVar)) {
        const data = val2.data;
        if (data.kind === AstExprDataKind.EAwait) {
          const data2 = storeRefAsPtr<Pinned<Await>>(data.value)!.value.data;
          if (data2.kind === AstExprDataKind.ECall) {
            const call = data2.value;
            const data = decl.binding.data;
            if (data.kind === BKind.BArray) {
              const pattern = data.value;
              const items = promiseAllImportItems(self, storeRefAsPtr<Pinned<Call>>(call)!);
              if (items !== null) trackPromiseAllDestructure(self, items, storeRefAsPtr<Pinned<BArray>>(pattern)!);
            }
          }
        }
      }
      // `const {x} = require("str")` / `const ns = require("str")`
      const data2 = val2.data;
      if (data2.kind === AstExprDataKind.ERequireString) {
        const req = data2.value;
        const data = decl.binding.data;
        if (data.kind === BKind.BObject) {
          const obj = data.value;
          const ns = requireNamespaceRef(self, req);
          if (ns !== null) {
            if (
              tryTrackDynamicImportDestructure(
                self,
                ns,
                [req.importRecordIndex],
                storeRefAsPtr<Pinned<BObject>>(obj)!.getProperties(),
                isExport,
              ) === null
            ) {
              self.dynamicImportEscapedRecords.insert_12(req.importRecordIndex, true);
            } else if (kind !== AstSKind.KVar && !isExport) {
              noteDestructuredLocals(self, storeRefAsPtr<Pinned<BObject>>(obj)!.getProperties());
            }
          }
        } else if (data.kind === BKind.BIdentifier) {
          const id = data.value;
          if (kind !== AstSKind.KVar && !isExport) {
            // `var ns` redeclaration resolves to the same ref;
            // accesses after the second decl would be tracked
            // against the FIRST decl's record.
            const local = storeRefAsPtr<Pinned<AstBIdentifier>>(id)!.ref;
            if (!(
              self.importItemsForNamespace.containsKey(local, autoHashContextCtxHash_AstRef) ||
              !self.options.bundle ||
              genericIndexOptionalGet(req.unwrappedId) !== null
            )) {
              registerDynamicImportNamespaceLocal(self, local, decl.binding.loc, req.importRecordIndex);
            }
          }
        }
      }
      if (canReplaceExports) {
        self.isControlFlowDead = origDead;
        self.inDeletedExport = origInDeleted;
        if (decl.binding.data.kind === BKind.BIdentifier) {
          if (replacement !== null) {
            // `BackRef.get` — entry lives in `this.options.features.replaceExports`,
            // which is not mutated during the visit pass.
            const replacer = replacement.getRefReplaceableExport();
            if (!replaceDeclAndPossiblyRemove(self, decl, replacer)) continue;
          }
        }
      }
      const isAfter = visScope(self).isAfterConstLocalPrefix;
      visitDecl(self, decl, new VisitDeclOpts(wasAnonymousNamedExpr, wasConst && !isAfter, prevMacroCallCount !== self.macroCallCount));
    } else if (canReplaceExports) {
      const data = decl.binding.data;
      if (data.kind === BKind.BIdentifier) {
        const idRef = storeRefAsPtr<Pinned<AstBIdentifier>>(data.value)!.ref;
        const name = loadNameFromRef(self, idRef);
        const ptr2 = self.options.features.replaceExports.getPtr(name);
        const ptr: BackRef<ReplaceableExport, Gc<Ref<ReplaceableExport>>> | null =
          ptr2 !== null ? BackRef.newReplaceableExport(ptr2) : null;
        if (ptr !== null) {
          // `BackRef.get` — entry lives in `this.options.features.replaceExports`,
          // which is not mutated during the visit pass.
          const replacer = ptr.getRefReplaceableExport();
          if (!replaceDeclAndPossiblyRemove(self, decl, replacer)) continue;
          const isAfter = visScope(self).isAfterConstLocalPrefix;
          visitDecl(self, decl, new VisitDeclOpts(false, wasConst && !isAfter, false));
        }
      }
    }
    if (j < i) decls[j] = decls[i].copy();
    j++;
  }
  return j;
}

function eJsxElement<TYPESCRIPT extends boolean>(p: P<TYPESCRIPT, false>, e: Ref<Expr>): void {
  "use noinline";
  const expr = e.value;
  const e_ = dataEJsxElement(expr.data)!;
  // JSX is not a type parameter — dispatch on the runtime
  // `P.jsxTransform` field.
  if (p.jsxTransform === JSXTransformType.React) {
    const tag = storeRefAsPtr<Pinned<JSXElement>>(e_)!.tag;
    let tag2: Expr;
    if (tag !== null) {
      let tag3 = tag;
      const ref = new Ref<Expr>(tag3);
      visitExpr(p, ref);
      tag3 = ref.value;
      tag2 = tag3;
    } else if (p.options.jsx.runtime === Runtime.Classic) {
      tag2 = jsxClassicMemberExpression(p, expr.loc, jsx => jsx.fragment);
    } else {
      tag2 = jsxImport(p, JSXImport.Fragment, expr.loc);
    }
    for (const property of vecSliceMut(storeRefAsPtr<Pinned<JSXElement>>(e_)!.properties)) {
      if (property.kind !== PropertyKind.Spread) {
        const key = property.key;
        if (key === null) unreachable();
        const ref = new Ref<Expr>(key);
        visitExpr(p, ref);
        property.key = ref.value;
      }
      if (property.value !== null) {
        const ref = new Ref<Expr>(property.value);
        visitExpr(p, ref);
        property.value = ref.value;
      }
      if (property.initializer !== null) {
        const ref = new Ref<Expr>(property.initializer);
        visitExpr(p, ref);
        property.initializer = ref.value;
      }
    }
    const runtime = p.options.jsx.runtime === Runtime.Automatic ? Runtime.Automatic : Runtime.Classic;
    const jsxelement = storeRefAsPtr<Pinned<JSXElement>>(e_)!;
    const isKeyAfterSpread = (jsxelement.flags & 1) !== 0;
    const childrenCount = vecLenU32(storeRefAsPtr<Pinned<JSXElement>>(e_)!.children);
    // TODO: maybe we should split these into two different AST Nodes
    // That would reduce the amount of allocations a little
    if ((runtime as Runtime) === Runtime.Classic || isKeyAfterSpread) {
      // Arguments to createElement()
      const args = pinned(vecInitCapacity<Expr>(2 + childrenCount));
      vecAppend(args, tag2);
      const numProps = vecLenU32(storeRefAsPtr<Pinned<JSXElement>>(e_)!.properties);
      if (numProps > 0) {
        // PropertyList = Vec<Property> is already arena-backed and the
        // JSX node is consumed; reuse in place.
        const properties = pinned(astAllocTake(storeRefAsPtr<Pinned<JSXElement>>(e_)!.properties));
        vecAppend(
          args,
          newExpr(
            p,
            new EObject(
              properties.moved(),
              /* commaAfterSpread */ LOC_EMPTY,
              /* isSingleLine */ false,
              /* isParenthesized */ false,
              /* wasOriginallyMacro */ false,
              /* closeBraceLoc */ LOC_EMPTY,
            ),
            expr.loc,
            ownIntoDataStore,
          ),
        );
      } else {
        vecAppend(args, newExpr(p, new Null(), expr.loc, ownIntoDataStore));
      }
      const childrenElements = subarray(vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<Pinned<JSXElement>>(e_)!.children), 0, childrenCount);
      for (const child of childrenElements) {
        let arg = child;
        const ref = new Ref<Expr>(arg);
        visitExpr(p, ref);
        arg = ref.value;
        if (arg.data.kind !== AstExprDataKind.EMissing) vecAppend(args, arg);
      }
      let target: Expr;
      if ((runtime as Runtime) === Runtime.Classic) {
        target = jsxClassicMemberExpression(p, expr.loc, jsx => jsx.factory);
      } else {
        // jsxStringsToMemberExpression(factory) must run
        // unconditionally before the runtime check; it has the side-effect of
        // findSymbol(loc, factory[0]) which records usage of the factory ident.
        // The full helper is Pragma-shape-blocked, so replicate the side-effect
        // for the Automatic + key-after-spread path and discard the result.
        const first2 = memberListFirst(p.options.jsx.factory);
        if (first2 !== null) {
          const name = allocSliceCopy2(first2);
          unfailing(() => findSymbol(p, expr.loc, name), ThrownJsParserErrorError);
        }
        target = jsxImport(p, JSXImport.CreateElement, expr.loc);
      }
      // Call createElement()
      // Enable tree shaking
      const canBeUnwrappedIfUnused = !p.options.ignoreDceAnnotations && !p.options.jsx.sideEffects ? CallUnwrap.IfUnused : CallUnwrap.Never;
      const closeParenLoc = storeRefAsPtr<Pinned<JSXElement>>(e_)!.closeTagLoc;
      e.value = newExpr(
        p,
        pinned(
          new Call(
            target,
            args.moved(),
            /* optionalChain */ null,
            CallKind.AsPrinted,
            closeParenLoc,
            canBeUnwrappedIfUnused,
            /* wasJsxElement */ true,
          ),
        ),
        expr.loc,
        ownIntoDataStore,
      );
      return;
    }
    if ((runtime as Runtime) === Runtime.Automatic) {
      // function jsxDEV(type, config, maybeKey, source, self) {
      // --- These must be done in all cases --
      let maybeKeyValue: Expr | null;
      if (storeRefAsPtr<Pinned<JSXElement>>(e_)!.keyPropIndex > -1) {
        const idx = storeRefAsPtr<Pinned<JSXElement>>(e_)!.keyPropIndex >>> 0;
        maybeKeyValue = pinned(vecOrderedRemove_GProperty(storeRefAsPtr<Pinned<JSXElement>>(e_)!.properties, idx)).value;
      } else {
        maybeKeyValue = null;
      }
      // arguments needs to be like
      // {
      //    ...props,
      //    children: [el1, el2]
      // }
      let lastChild: u32 = 0;
      for (let i = 0; i < childrenCount; i++) {
        let visited = vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<Pinned<JSXElement>>(e_)!.children)[i];
        const ref = new Ref<Expr>(visited);
        visitExpr(p, ref);
        visited = ref.value;
        vecSliceMut(storeRefAsPtr<Pinned<JSXElement>>(e_)!.children)[lastChild] = visited;
        // if tree-shaking removes the element, we must also remove it here.
        const data = vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<Pinned<JSXElement>>(e_)!.children)[lastChild].data;
        lastChild = (lastChild + bitOf(data.kind !== AstExprDataKind.EMissing)) >>> 0;
      }
      storeRefAsPtr<Pinned<JSXElement>>(e_)!.children.truncate(lastChild);
      const childrenKey = newExpr(p, CHILDREN(), expr.loc, ownIntoDataStore);
      // Optimization: if the only non-child prop is a spread object
      // we can just pass the object as the first argument
      // this goes as deep as there are spreads
      // <div {{...{...{...{...foo}}}}} />
      // ->
      // <div {{...foo}} />
      // jsx("div", {...foo})
      let spreadObject: EObject | null = null;
      for (;;) {
        const properties =
          spreadObject !== null ? storeRefAsPtr<EObject>(spreadObject)!.properties : storeRefAsPtr<Pinned<JSXElement>>(e_)!.properties;
        const x = vecSlice<Vec<Pinned<AstGProperty>>, Pinned<AstGProperty>>(properties);
        if (!(
          x.length === 1 &&
          x[0].kind === PropertyKind.Spread &&
          x[0].value !== null &&
          x[0].value!.data.kind === AstExprDataKind.EObject
        ))
          break;
        const inner = getValueOfData(x[0].value!.data);
        spreadObject = inner;
      }
      let props: Pinned<Vec<Pinned<AstGProperty>>>;
      if (spreadObject !== null) {
        // Another expression can reference the same spread object (e.g. a macro result), so copy its list.
        const props2 = pinned(
          vecInitCapacity<Pinned<AstGProperty>>(
            storeRefAsPtr<EObject>(spreadObject)!.properties.length + bitOf(storeRefAsPtr<Pinned<JSXElement>>(e_)!.children.length !== 0),
          ),
        );
        for (const property of storeRefAsPtr<EObject>(spreadObject)!.properties.all()) props2.push(property.copy());
        props = props2;
      } else {
        props = pinned(astAllocTake(storeRefAsPtr<Pinned<JSXElement>>(e_)!.properties));
      }
      // Typescript defines static jsx as children.len > 1 or single spread
      // https://github.com/microsoft/TypeScript/blob/d4fbc9b57d9aa7d02faac9b1e9bb7b37c687f6e9/src/compiler/transformers/jsx.ts#L340
      const isStaticJsx =
        vecLenU32(storeRefAsPtr<Pinned<JSXElement>>(e_)!.children) > 1 ||
        holdsFor(
          vecLenU32(storeRefAsPtr<Pinned<JSXElement>>(e_)!.children) === 1 &&
            vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<Pinned<JSXElement>>(e_)!.children)[0].data.kind === AstExprDataKind.ESpread,
          it => it,
        );
      if (isStaticJsx) {
        // Capture before `mem::take` zeroes `e_.children.len` (struct-literal
        // fields evaluate in written order; spec reads original len).
        const childrenSingleLine = vecLenU32(storeRefAsPtr<Pinned<JSXElement>>(e_)!.children) < 2;
        const items = pinned(astAllocTake(storeRefAsPtr<Pinned<JSXElement>>(e_)!.children));
        const value = newExpr(
          p,
          new EArray(
            items.moved(),
            /* commaAfterSpread */ LOC_EMPTY,
            /* isSingleLine */ childrenSingleLine,
            /* isParenthesized */ false,
            /* wasOriginallyMacro */ false,
            /* closeBracketLoc */ LOC_EMPTY,
          ),
          storeRefAsPtr<Pinned<JSXElement>>(e_)!.closeTagLoc,
          ownIntoDataStore,
        );
        props.push(
          new AstGProperty(
            /* initializer */ null,
            PropertyKind.Normal,
            /* flags */ PROPERTY_NONE,
            /* classStaticBlock */ null,
            /* tsDecorators */ [],
            childrenKey,
            value,
            { kind: MetadataKind.MNone },
          ),
        );
      } else if (vecLenU32(storeRefAsPtr<Pinned<JSXElement>>(e_)!.children) === 1) {
        const value = vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<Pinned<JSXElement>>(e_)!.children)[0];
        props.push(
          new AstGProperty(
            /* initializer */ null,
            PropertyKind.Normal,
            /* flags */ PROPERTY_NONE,
            /* classStaticBlock */ null,
            /* tsDecorators */ [],
            childrenKey,
            value,
            { kind: MetadataKind.MNone },
          ),
        );
      }
      // Either:
      // jsxDEV(type, arguments, key, isStaticChildren, source, self)
      // jsx(type, arguments, key)
      const argsLen = p.options.jsx.development ? 6 : 2 + bitOf(maybeKeyValue !== null);
      const args = pinned(vecInitCapacity<Expr>(argsLen));
      vecAppend(args, tag2);
      vecAppend(
        args,
        newExpr(
          p,
          new EObject(
            /* properties */ props.moved(),
            /* commaAfterSpread */ LOC_EMPTY,
            /* isSingleLine */ false,
            /* isParenthesized */ false,
            /* wasOriginallyMacro */ false,
            /* closeBraceLoc */ LOC_EMPTY,
          ),
          expr.loc,
          ownIntoDataStore,
        ),
      );
      if (maybeKeyValue !== null) {
        vecAppend(args, maybeKeyValue);
      } else if (p.options.jsx.development) {
        // if (maybeKey !== undefined)
        vecAppend(args, new Expr(expr.loc, { kind: AstExprDataKind.EUndefined, value: new Undefined() }));
      }
      if (p.options.jsx.development) {
        // is the return type of the first child an array?
        // It's dynamic
        // Else, it's static
        vecAppend(args, new Expr(expr.loc, { kind: AstExprDataKind.EBoolean, value: isStaticJsx }));
        vecAppend(args, newExpr(p, new Undefined(), expr.loc, ownIntoDataStore));
        vecAppend(args, new Expr(expr.loc, THIS));
      }
      const jsxTarget = jsxImportAutomatic(p, expr.loc, isStaticJsx);
      // Enable tree shaking
      const canBeUnwrappedIfUnused = !p.options.ignoreDceAnnotations && !p.options.jsx.sideEffects ? CallUnwrap.IfUnused : CallUnwrap.Never;
      const closeParenLoc = storeRefAsPtr<Pinned<JSXElement>>(e_)!.closeTagLoc;
      e.value = newExpr(
        p,
        pinned(
          new Call(
            jsxTarget,
            args.moved(),
            /* optionalChain */ null,
            CallKind.AsPrinted,
            closeParenLoc,
            canBeUnwrappedIfUnused,
            /* wasJsxElement */ true,
          ),
        ),
        expr.loc,
        ownIntoDataStore,
      );
      return;
    }
    unreachable();
  }
  unreachable();
}

function visitBindingAndExprForMacro<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, binding: Binding, expr: Expr): void {
  const data = binding.data;
  switch (data.kind) {
    case BKind.BObject: {
      const boundObject = data.value;
      const boundObject2 = storeRefGet(boundObject);
      const exprData = expr.data;
      if (exprData.kind === AstExprDataKind.EObject) {
        const object = exprData.value;
        if (storeRefAsPtr<EObject>(object)!.wasOriginallyMacro) {
          for (const property of boundObject2.getProperties()) if ((property.flags & (1 << AstProperty.IsSpread)) !== 0) return;
          let end: u32 = 0;
          for (const property of boundObject2.getProperties()) {
            const name = property.key.asStringLiteral();
            if (name !== null) {
              const query = storeRefAsPtr<EObject>(object)!.asProperty(name);
              if (query !== null) {
                const data = query.expr.data;
                if (data.kind === AstExprDataKind.EObject || data.kind === AstExprDataKind.EArray) {
                  visitBindingAndExprForMacro(self, property.value, query.expr);
                } else if (self.options.features.inlining) {
                  const data = property.value.data;
                  if (data.kind === BKind.BIdentifier) {
                    const id = data.value;
                    self.constValues.put(
                      storeRefAsPtr<Pinned<AstBIdentifier>>(id)!.ref,
                      query.expr,
                      autoContextHash_AstRef,
                      autoContextEql_AstRef,
                    );
                  }
                }
                const i = query.i;
                if (i >= end) {
                  swap(vecSliceMut(storeRefAsPtr<EObject>(object)!.properties), i, end);
                  end = (end + 1) >>> 0;
                }
              }
            }
          }
          storeRefAsPtr<EObject>(object)!.properties.truncate(end);
          return;
        }
        return;
      }
      return;
    }
    case BKind.BArray: {
      const boundArray = data.value;
      const boundArray2 = storeRefGet(boundArray);
      const exprData = expr.data;
      if (exprData.kind === AstExprDataKind.EArray) {
        const array = exprData.value;
        if (storeRefAsPtr<EArray>(array)!.wasOriginallyMacro && !boundArray2.hasSpread) {
          const boundItems = boundArray2.getItems();
          const truncN = Math.min(storeRefAsPtr<EArray>(array)!.items.length, boundItems.length);
          storeRefAsPtr<EArray>(array)!.items.truncate(truncN);
          const n = vecLenU32(storeRefAsPtr<EArray>(array)!.items);
          const all = vecSliceMut(storeRefAsPtr<EArray>(array)!.items);
          const count = Math.min(n, all.length);
          for (let i = 0; i < count; i++) {
            const boundItem = boundItems[i];
            if (boundItem.binding.data.kind === BKind.BMissing) {
              const next = newExpr(self, new Missing(), expr.loc, ownIntoDataStore);
              all[i] = next;
              continue;
            }
            visitBindingAndExprForMacro(self, boundItem.binding, all[i]);
          }
          return;
        }
        return;
      }
      return;
    }
    case BKind.BIdentifier: {
      const id = data.value;
      if (self.options.features.inlining) {
        self.constValues.put(storeRefAsPtr<Pinned<AstBIdentifier>>(id)!.ref, expr, autoContextHash_AstRef, autoContextEql_AstRef);
        return;
      }
      return;
    }
    case BKind.BMissing:
      return;
  }
}

function eTemplate<TYPESCRIPT extends boolean>(p: P<TYPESCRIPT, false>, e: Ref<Expr>): void {
  "use noinline";
  const expr = e.value;
  const e_ = dataETemplate(expr.data)!;
  const template = storeRefAsPtr<Pinned<Template>>(e_)!;
  const tag = template.tag;
  if (tag !== null) {
    const ref = new Ref<Expr>(tag.expr);
    visitCallee(p, ref, UsedAs.TemplateTag);
    tag.expr = ref.value;
  }
  // Visit the interpolation values before the macro dispatch below: its
  // early-return paths (dead code, macros disabled, node_modules, macro
  // failure) replace the whole expression without visiting the parts,
  // which would leave the scopes recorded during the parse pass for any
  // arrows/functions inside them unconsumed and trip "Scope mismatch
  // while visiting" on the next scope push. Mirrors e_call, which visits
  // its arguments before macro handling.
  // `Template.parts` is arena-owned.
  for (const part of storeRefAsPtr<Pinned<Template>>(e_)!.partsMut()) {
    const ref = new Ref<Expr>(part.value);
    visitExpr(p, ref);
    part.value = ref.value;
  }
  const tag2 = storeRefAsPtr<Pinned<Template>>(e_)!.tag;
  if (tag2 !== null) {
    const tag = tag2.expr;
    const data = tag.data;
    let ref_: AstRef | null;
    if (data.kind === AstExprDataKind.EImportIdentifier) {
      ref_ = data.value;
    } else if (data.kind === AstExprDataKind.EDot) {
      const dot = data.value;
      const data2 = storeRefAsPtr<Pinned<Dot>>(dot)!.target.data;
      if (data2.kind === AstExprDataKind.EIdentifier) ref_ = data2.value;
      else ref_ = null;
    } else {
      ref_ = null;
    }
    if (ref_ !== null) {
      if (!p.options.features.isMacroRuntime) {
        // After a stack overflow, part of the template wasn't visited, so don't run the macro.
        const macroRefData = p.macro_.refs.get(ref_, refHash, refEq);
        if (macroRefData !== null && !p.reportedStackOverflow) {
          ignoreUsage(p, ref_);
          if (p.isControlFlowDead) {
            e.value = newExpr(p, new Undefined(), tag.loc, ownIntoDataStore);
            return;
          }
          // this ordering incase someone wants to use a macro in a node_module conditionally
          if (p.options.features.noMacros) {
            pLog(p).addError(p.source, tag.loc, letters("Macros are disabled"));
            e.value = newExpr(p, new Undefined(), tag.loc, ownIntoDataStore);
            return;
          }
          const reason = macroDeniedReason(p);
          if (reason !== null) {
            pLog(p).addError(p.source, expr.loc, reason);
            e.value = newExpr(p, new Undefined(), expr.loc, ownIntoDataStore);
            return;
          }
          p.macroCallCount = (p.macroCallCount + 1) >>> 0;
          const name = macroRefData.name ?? storeRefAsPtr<Pinned<Dot>>(dataEDot(tag.data)!)!.name;
          // We must visit it to convert inline_identifiers and record usage
          const macroResult = caught(() => callMacro(p, macroRefData.importRecordId, expr, name), ThrownJsParserErrorError);
          if (!!(macroResult instanceof ThrownJsParserErrorError)) return;
          if (macroResult.data.kind !== AstExprDataKind.ETemplate) {
            e.value = macroResult;
            visitExpr(p, e);
            return;
          }
        }
      }
    }
  }
  const call = callTagWithRawStrings(p, expr);
  if (call !== null) {
    e.value = call;
    return;
  }
  // When mangling, inline string values into the template literal. Note that
  // it may no longer be a template literal after this point (it may turn into
  // a plain string literal instead).
  if (p.shouldFoldTypescriptConstantExpressions || p.options.features.inlining) {
    e.value = storeRefAsPtr<Pinned<Template>>(e_)!.fold(expr.loc);
  }
}

function visitDecl<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, decl: Pinned<Decl>, opts: VisitDeclOpts): void {
  const { wasAnonymousNamedExpr, couldBeConstValue, couldBeMacro } = opts;
  // Optionally preserve the name
  const data = decl.binding.data;
  switch (data.kind) {
    case BKind.BIdentifier: {
      const idRef = storeRefAsPtr<Pinned<AstBIdentifier>>(data.value)!.ref;
      if (couldBeConstValue || couldBeMacro) {
        const val = decl.value;
        if (val !== null) {
          if (val.canBeConstValue()) self.constValues.put(idRef, val, autoContextHash_AstRef, autoContextEql_AstRef);
        }
      } else {
        visScope(self).isAfterConstLocalPrefix = true;
      }
      const originalName = self.symbols.room[refInnerIndex(idRef)].originalName;
      decl.value = maybeKeepExprSymbolName(self, decl.value!, originalName, wasAnonymousNamedExpr);
      return;
    }
    case BKind.BObject:
    case BKind.BArray:
      if (couldBeMacro) {
        const value = decl.value;
        if (value !== null) {
          visitBindingAndExprForMacro(self, decl.binding, value);
          return;
        }
      }
      return;
    case BKind.BMissing:
      return;
  }
}

function callMacro<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, importRecordId: u32, caller: Expr, name: Bytes): Expr {
  const record = importRecordListItems(self.importRecords)[importRecordId];
  return call(
    self.options.macroContext!,
    record.path.text,
    self.source.path.sourceDir(),
    pLog(self),
    self.source,
    record.range,
    caller,
    name,
  );
}

export function visitForLoopInit<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, stmt: Stmt, isInOrOf: boolean): Stmt {
  const data = stmt.data;
  if (data.kind === AstStmtDataKind.SExpr) {
    const st = data.value;
    const usedAs = isInOrOf ? UsedAs.AssignTarget : UsedAs.Value;
    self.stmtExprValue = storeRefAsPtr<Pinned<SExpr>>(st)!.value.data;
    const sexpr = storeRefAsPtr<Pinned<SExpr>>(st)!;
    const ref = new Ref<Expr>(sexpr.value);
    visitExprAs(self, ref, usedAs);
    sexpr.value = ref.value;
  } else if (data.kind === AstStmtDataKind.SLocal) {
    const st = data.value;
    for (const dec of vecSliceMut(storeRefAsPtr<Pinned<Local>>(st)!.decls)) {
      visitBinding(self, dec.binding, null);
      if (dec.value !== null) {
        const ref = new Ref<Expr>(dec.value!);
        visitExpr(self, ref);
        dec.value = ref.value;
      }
    }
    const next = selectLocalKind(self, storeRefAsPtr<Pinned<Local>>(st)!.kind);
    storeRefAsPtr<Pinned<Local>>(st)!.kind = next;
  } else {
    panic(self, "Unexpected stmt in visitForLoopInit", "");
  }
  return stmt;
}

function macroDeniedReason<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>): Bytes | null {
  "use inline";
  const path = self.source.path;
  if (path.isDependency()) return letters("For security reasons, macros cannot be run from node_modules.");
  if (startsWithText(path.text, "data:")) return letters('Macros cannot be run from a "data:" URL module.');
  return null;
}

/** `` tag`é${x}` `` to `` tag(__rawTemplate(["é", ""])`\u00E9${0}`, x) ``. Escaped text would reach the tag in `strings.raw`. */
function callTagWithRawStrings<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, expr: Expr): Expr | null {
  "use noinline";
  if (!self.options.features.asciiOnly || !self.options.features.allowRuntime) return null;
  const template = dataETemplate(expr.data);
  if (template === null) return null;
  const tag2 = storeRefAsPtr<Pinned<Template>>(template)!.tag;
  if (tag2 === null) return null;
  const tag = pinned(tag2.copy());
  const head2 = storeRefAsPtr<Pinned<Template>>(template)!.head;
  if (head2.kind !== TemplateContentsKind.Raw) return null;
  const head = head2.value;
  let isAscii2 = isAllAscii(head);
  for (const part of storeRefAsPtr<Pinned<Template>>(template)!.getParts()) {
    const partTail = part.tail;
    if (partTail.kind !== TemplateContentsKind.Raw) return null;
    const tail = partTail.value;
    isAscii2 = isAscii2 && isAllAscii(tail);
  }
  if (isAscii2) return null;
  const count = storeRefAsPtr<Pinned<Template>>(template)!.getParts().length + 1;
  const raw = pinned(roomy<Expr>(count));
  const args = pinned(roomy<Expr>(count));
  raw.push(newExpr(self, pinned(EString.init(head)), expr.loc, ownIntoDataStore));
  args.push(expr);
  for (const part of storeRefAsPtr<Pinned<Template>>(template)!.partsMut()) {
    const tail = part.tail as TemplateContents;
    if (tail.kind === TemplateContentsKind.Raw) {
      const tail2 = tail.value;
      raw.push(Expr.init(pinned(EString.init(tail2)), part.tailLoc, ownIntoDataStore));
    }
    args.push(part.value);
    part.value = Expr.init<ENumber>(newNumber(0), part.value.loc, numberIntoDataStore);
  }
  const raw2 = newExpr(
    self,
    new EArray(
      /* items */ raw.moved(),
      /* commaAfterSpread */ LOC_EMPTY,
      /* isSingleLine */ false,
      /* isParenthesized */ false,
      /* wasOriginallyMacro */ false,
      /* closeBracketLoc */ LOC_EMPTY,
    ),
    expr.loc,
    ownIntoDataStore,
  );
  const next = pinned(TemplateTag.new(callRuntime(self, expr.loc, letters("__rawTemplate"), pinned(vecInitOne2(raw2)))));
  storeRefAsPtr<Pinned<Template>>(template)!.tag = next;
  return newExpr(
    self,
    pinned(
      new Call(
        /* target */ tag.expr,
        args.moved(),
        /* optionalChain */ null,
        tag.kind,
        /* closeParenLoc */ LOC_EMPTY,
        /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
        /* wasJsxElement */ false,
      ),
    ),
    expr.loc,
    ownIntoDataStore,
  );
}

export function visitBinding<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  binding: Binding,
  duplicateArgCheck: Pinned<StringVoidMap> | null,
): void {
  if (!isSafeToRecurse(self.stackCheck)) {
    reportStackOverflow(self, binding.loc);
    return;
  }
  const data = binding.data;
  switch (data.kind) {
    case BKind.BMissing:
      return;
    case BKind.BIdentifier: {
      const bind = data.value;
      const bind2 = storeRefGet(bind);
      recordDeclaredSymbol(self, bind2.ref);
      // Bindings the renamer must see outside the scope that owns
      // them (`ScopeUses.sees`): a hoisted `var`, a parameter, a
      // catch binding.
      const scopeKind = storeRefAsPtr<Pinned<Scope>>(self.currentScope)!.kind;
      if (
        scopeKind === AstScopeKind.FunctionArgs ||
        (scopeKind as AstScopeKind) === AstScopeKind.CatchBinding ||
        (self.symbols.room[refInnerIndex(bind2.ref)].isHoisted() && !storeRefAsPtr<Pinned<Scope>>(self.currentScope)!.kindStopsHoisting())
      )
        recordScopeUse(self, bind2.ref);
      const name = self.symbols.room[refInnerIndex(bind2.ref)].originalName;
      if (isEvalOrArguments(name)) {
        unfailing(
          () => markStrictModeFeature(self, StrictModeFeature.EvalOrArguments, rangeOfIdentifier(self.source, binding.loc), name),
          ThrownJsParserErrorError,
        );
      }
      const dup = duplicateArgCheck;
      if (dup !== null) {
        if (dup.getOrPutContains(name)) {
          pLog(self).addRangeErrorFmt(
            self.source,
            rangeOfIdentifier(self.source, binding.loc),
            `"${asUtf8(name)}" cannot be bound multiple times in the same parameter list`,
          );
          return;
        }
        return;
      }
      return;
    }
    case BKind.BArray: {
      const bind = data.value;
      // Arena-owned B::Array valid for 'a; exclusive during visit pass.
      for (const item of storeRefAsPtr<Pinned<BArray>>(bind)!.itemsMut()) {
        visitBinding(self, item.binding, duplicateArgCheck);
        const defaultValue = item.defaultValue;
        if (defaultValue !== null) {
          const wasAnonymousNamedExpr = defaultValue.isAnonymousNamed();
          const prevDecoratorClassName = self.decoratorClassName;
          if (wasAnonymousNamedExpr) {
            const data = defaultValue.data;
            if (data.kind === AstExprDataKind.EClass) {
              const eClass = data.value;
              if (storeRefAsPtr<Pinned<Class>>(eClass)!.shouldLowerStandardDecorators) {
                const data = item.binding.data;
                if (data.kind === BKind.BIdentifier) {
                  const id = storeRefGet(data.value);
                  self.decoratorClassName = loadNameFromRef(self, id.ref);
                }
              }
            }
          }
          const defaultValue2 = item.defaultValue;
          if (defaultValue2 === null) unreachable();
          const ref = new Ref<Expr>(defaultValue2);
          visitExpr(self, ref);
          item.defaultValue = ref.value;
          self.decoratorClassName = prevDecoratorClassName;
          const data = item.binding.data;
          if (data.kind === BKind.BIdentifier) {
            const bind_ = data.value;
            const bind = storeRefGet(bind_);
            const name = self.symbols.room[refInnerIndex(bind.ref)].originalName;
            item.defaultValue = maybeKeepExprSymbolName(self, item.defaultValue, name, wasAnonymousNamedExpr);
          }
        }
      }
      return;
    }
    case BKind.BObject: {
      const bind = data.value;
      // Arena-owned B::Object valid for 'a; exclusive during visit pass.
      for (const property of storeRefAsPtr<Pinned<BObject>>(bind)!.propertiesMut()) {
        if ((property.flags & (1 << AstProperty.IsSpread)) === 0) {
          const ref = new Ref<Expr>(property.key);
          visitExpr(self, ref);
          property.key = ref.value;
        }
        visitBinding(self, property.value, duplicateArgCheck);
        const defaultValue = property.defaultValue;
        if (defaultValue !== null) {
          const wasAnonymousNamedExpr = defaultValue.isAnonymousNamed();
          const prevDecoratorClassName = self.decoratorClassName;
          if (wasAnonymousNamedExpr) {
            const data = defaultValue.data;
            if (data.kind === AstExprDataKind.EClass) {
              const eClass = data.value;
              if (storeRefAsPtr<Pinned<Class>>(eClass)!.shouldLowerStandardDecorators) {
                const data = property.value.data;
                if (data.kind === BKind.BIdentifier) {
                  const id = storeRefGet(data.value);
                  self.decoratorClassName = loadNameFromRef(self, id.ref);
                }
              }
            }
          }
          const propertyDefaultValue = property.defaultValue;
          if (propertyDefaultValue === null) unreachable();
          const ref = new Ref<Expr>(propertyDefaultValue);
          visitExpr(self, ref);
          property.defaultValue = ref.value;
          self.decoratorClassName = prevDecoratorClassName;
          const data = property.value.data;
          if (data.kind === BKind.BIdentifier) {
            const bind_ = data.value;
            const bind = storeRefGet(bind_);
            const name = self.symbols.room[refInnerIndex(bind.ref)].originalName;
            property.defaultValue = maybeKeepExprSymbolName(self, property.defaultValue, name, wasAnonymousNamedExpr);
          }
        }
      }
      return;
    }
  }
}

/** Visits the target of a call, or the tag of a template. */
function visitCallee<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, callee: Ref<Expr>, usedAs: UsedAs): void {
  "use inline";
  visitExprAs(self, callee, usedAs);
  if (self.options.features.injectJestGlobals && dropNamespaceOfLoweredCallee(self.symbols.all(), callee)) return;
}

function eBinary<TYPESCRIPT extends boolean>(p: P<TYPESCRIPT, false>, e: Ref<Expr>): void {
  const expr = e.value;
  const e_ = dataEBinary(expr.data)!;
  // The handling of binary expressions is convoluted because we're using
  // iteration on the heap instead of recursion on the call stack to avoid
  // stack overflow for deeply-nested ASTs.
  //
  // `BinaryExpressionVisitor.e` is the `StoreRef<E.Binary>` arena
  // handle — `Copy` + safe `Deref`/`DerefMut`, so no raw-pointer detach
  // is needed here.
  const v = pinned(new BinaryExpressionVisitor(e_, expr.loc, UsedAs.Value));
  // Everything uses a single stack to reduce allocation overhead. This stack
  // should almost always be very small, and almost all visits should reuse
  // existing memory without allocating anything.
  const stackBottom = p.binaryExpressionStack.length;
  let current: Expr;
  // Assigned on every `break` arm of the loop below; the initial input
  // `expr` is never read directly.
  // Iterate down into the AST along the left node of the binary operation.
  // Continue iterating until we encounter something that's not a binary node.
  for (;;) {
    const out = BinaryExpressionVisitor.checkAndPrepare(v, p);
    if (out !== null) {
      current = out;
      break;
    }
    // Grab the arguments to our nested "visit_expr_as" call for the left
    // node. We only care about deeply-nested left nodes because most binary
    // operators in JavaScript are left-associative and the problematic edge
    // cases we're trying to avoid crashing on have lots of left-associative
    // binary operators chained together without parentheses (e.g. "1+2+...").
    const left = storeRefAsPtr<Pinned<Binary>>(v.e)!.left;
    const leftUsedAs = v.leftUsedAs;
    const leftBinary = dataEBinary(left.data);
    // Stop iterating if iteration doesn't apply to the left node. This checks
    // the assignment target because "visit_expr_as" has additional behavior
    // in that case that we don't want to miss (before the top-level "switch"
    // statement).
    if (leftBinary === null || usedAsIsAssigned(leftUsedAs)) {
      const binary = storeRefAsPtr<Pinned<Binary>>(v.e)!;
      const ref = new Ref<Expr>(binary.left);
      visitExprAs(p, ref, leftUsedAs);
      binary.left = ref.value;
      current = BinaryExpressionVisitor.visitRightAndFinish(v, p);
      break;
    }
    // Note that we only append to the stack (and therefore allocate memory
    // on the heap) when there are nested binary expressions. A single binary
    // expression doesn't add anything to the stack.
    p.binaryExpressionStack.push(v.copy());
    v.become(new BinaryExpressionVisitor(leftBinary, left.loc, UsedAs.Value));
  }
  // Process all binary operations from the deepest-visited node back toward
  // our original top-level binary operation.
  while (p.binaryExpressionStack.length > stackBottom) {
    v.become(p.binaryExpressionStack.pop());
    storeRefAsPtr<Pinned<Binary>>(v.e)!.left = current;
    current = BinaryExpressionVisitor.visitRightAndFinish(v, p);
  }
  e.value = current;
}

export function visitLoopBody<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, stmt: Stmt): Stmt {
  "use inline";
  const oldIsInsideLoop = self.fnOrArrowDataVisit.isInsideLoop;
  self.fnOrArrowDataVisit = self.fnOrArrowDataVisit.withIsInsideLoop(true);
  self.loopBody = stmt.data;
  const res = visitSingleStmt(self, stmt, StmtsKind.LoopBody);
  self.fnOrArrowDataVisit = self.fnOrArrowDataVisit.withIsInsideLoop(oldIsInsideLoop);
  return res;
}

function eIndex<TYPESCRIPT extends boolean>(p: P<TYPESCRIPT, false>, e: Ref<Expr>, usedAs: UsedAs): void {
  const expr = e.value;
  const e_ = dataEIndex(expr.data)!;
  // "a['b']" => "a.b"
  if (p.options.features.minifySyntax && !p.options.features.isLibrary) {
    const s = dataEString(storeRefAsPtr<Pinned<Index>>(e_)!.index.data);
    if (s !== null) {
      if (!storeRefAsPtr<Pinned<EString>>(s)!.isUtf16 && storeRefAsPtr<Pinned<EString>>(s)!.isIdentifier()) {
        const name = storeRefAsPtr<Pinned<EString>>(s)!.data;
        const nameLoc = storeRefAsPtr<Pinned<Index>>(e_)!.index.loc;
        const target = storeRefAsPtr<Pinned<Index>>(e_)!.target;
        const optionalChain2 = storeRefAsPtr<Pinned<Index>>(e_)!.optionalChain;
        const dot = newExpr(
          p,
          pinned(
            new Dot(
              target,
              name,
              nameLoc,
              optionalChain2,
              /* canBeRemovedIfUnused */ false,
              /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
              /* isImportPropertyUse */ false,
            ),
          ),
          expr.loc,
          ownIntoDataStore,
        );
        e.value = dot;
        visitExprAs(p, e, usedAs);
        return;
      }
    }
  }
  const index = storeRefAsPtr<Pinned<Index>>(e_)!;
  const ref = new Ref<Expr>(index.target);
  visitExprAs(p, ref, usedAs === UsedAs.DeleteTarget ? UsedAs.Value : UsedAs.Object);
  index.target = ref.value;
  const data = storeRefAsPtr<Pinned<Index>>(e_)!.index.data;
  if (data.kind === AstExprDataKind.EPrivateIdentifier) {
    let private_ = data.value;
    const name = loadNameFromRef(p, private_);
    const result = unfailing(() => findSymbol(p, storeRefAsPtr<Pinned<Index>>(e_)!.index.loc, name), ThrownJsParserErrorError);
    private_ = result.ref;
    // Unlike regular identifiers, there are no unbound private identifiers
    const kind = p.symbols.room[refInnerIndex(result.ref)].kind;
    if (!AstSymbol.isKindPrivate(kind)) {
      const r = new Range(storeRefAsPtr<Pinned<Index>>(e_)!.index.loc, name.length);
      pLog(p).addRangeErrorFmt(p.source, r, `Private name "${asUtf8(name)}" must be declared in an enclosing class`);
    } else if (
      usedAsIsAssigned(usedAs) &&
      (kind === AstSymbolKind.PrivateMethod || (kind as AstSymbolKind) === AstSymbolKind.PrivateStaticMethod)
    ) {
      const r = new Range(storeRefAsPtr<Pinned<Index>>(e_)!.index.loc, name.length);
      pLog(p).addRangeWarningFmt(p.source, r, `Writing to read-only method "${asUtf8(name)}" will throw`);
    } else if (usedAsIsAssigned(usedAs) && (kind === AstSymbolKind.PrivateGet || kind === AstSymbolKind.PrivateStaticGet)) {
      const r = new Range(storeRefAsPtr<Pinned<Index>>(e_)!.index.loc, name.length);
      pLog(p).addRangeWarningFmt(p.source, r, `Writing to getter-only property "${asUtf8(name)}" will throw`);
    } else if (usedAs !== UsedAs.AssignTarget && (kind === AstSymbolKind.PrivateSet || kind === AstSymbolKind.PrivateStaticSet)) {
      const r = new Range(storeRefAsPtr<Pinned<Index>>(e_)!.index.loc, name.length);
      pLog(p).addRangeWarningFmt(p.source, r, `Reading from setter-only property "${asUtf8(name)}" will throw`);
    }
    const data2: AstExprData = { kind: AstExprDataKind.EPrivateIdentifier, value: private_ };
    const loc = storeRefAsPtr<Pinned<Index>>(e_)!.index.loc;
    const next = new Expr(loc, data2);
    storeRefAsPtr<Pinned<Index>>(e_)!.index = next;
  } else {
    const index = storeRefAsPtr<Pinned<Index>>(e_)!;
    const ref = new Ref<Expr>(index.index);
    visitExpr(p, ref);
    index.index = ref.value;
    const unwrapped = storeRefAsPtr<Pinned<Index>>(e_)!.index.unwrapInlined();
    const s = dataEString(unwrapped.data);
    if (s !== null) {
      if (!storeRefAsPtr<Pinned<EString>>(s)!.isUtf16) {
        // A folded `"a" + "b"` is a rope whose `data` is only "a".
        storeRefAsPtr<Pinned<EString>>(s)!.resolveRopeIfNeeded();
        // "a['b' + '']" => "a.b"
        // "enum A { B = 'b' }; a[A.B]" => "a.b"
        if (p.options.features.minifySyntax && !p.options.features.isLibrary && storeRefAsPtr<Pinned<EString>>(s)!.isIdentifier()) {
          const name = storeRefAsPtr<Pinned<EString>>(s)!.data;
          const nameLoc = unwrapped.loc;
          const target = storeRefAsPtr<Pinned<Index>>(e_)!.target;
          const optionalChain2 = storeRefAsPtr<Pinned<Index>>(e_)!.optionalChain;
          const dot = newExpr(
            p,
            pinned(
              new Dot(
                target,
                name,
                nameLoc,
                optionalChain2,
                /* canBeRemovedIfUnused */ false,
                /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
                /* isImportPropertyUse */ false,
              ),
            ),
            expr.loc,
            ownIntoDataStore,
          );
          // don't call visit_expr on `dot` because we've already visited `target` above!
          e.value = dot;
          return;
        }
        // Handle property rewrites to ensure things
        // like .e_import_identifier tracking works
        // Reminder that this can only be done after
        // `target` is visited.
        if (storeRefAsPtr<Pinned<Index>>(e_)!.optionalChain === null) {
          const rewrite = maybeRewritePropertyAccess(
            p,
            expr.loc,
            storeRefAsPtr<Pinned<Index>>(e_)!.target,
            storeRefAsPtr<Pinned<EString>>(s)!.data,
            unwrapped.loc,
            usedAs,
          );
          if (rewrite !== null) {
            e.value = rewrite;
            return;
          }
          const next = recordImportPropertyUse(
            p,
            storeRefAsPtr<Pinned<Index>>(e_)!.target,
            storeRefAsPtr<Pinned<EString>>(s)!.data,
            usedAs,
          );
          storeRefAsPtr<Pinned<Index>>(e_)!.isImportPropertyUse = next;
        }
      }
    }
  }
  const target = storeRefAsPtr<Pinned<Index>>(e_)!.target.unwrapInlined();
  const index2 = storeRefAsPtr<Pinned<Index>>(e_)!.index.unwrapInlined();
  // `[x][0] = v` writes into the temporary, not `x`.
  if (p.options.features.minifySyntax && !usedAsIsAssigned(usedAs)) {
    const number = dataAsENumber(index2.data);
    if (number !== null) {
      if (number >= 0 && number < (USIZE_MAX as number) && number % 1 === 0) {
        // "foo"[2] -> "o"
        const str_ = dataAsEString(target.data);
        if (str_ !== null) {
          if (!storeRefAsPtr<Pinned<EString>>(str_)!.isUtf16) {
            const literal = storeRefAsPtr<Pinned<EString>>(str_)!.data;
            const num = numberToUsize(dataENumber(index2.data)!);
            if (num < literal.length) {
              e.value = newExpr(
                p,
                pinned(
                  new EString(
                    /* data */ literal.subarray(num, num + 1),
                    /* next */ null,
                    /* end */ null,
                    /* ropeLen */ 0,
                    /* preferTemplate */ false,
                    /* isUtf16 */ false,
                    /* tomlDatetime */ null,
                  ),
                ),
                expr.loc,
                ownIntoDataStore,
              );
              return;
            }
          }
        } else {
          const array = dataAsEArray(target.data);
          if (array !== null) {
            const int_ = usizeOfFloat(number);
            // [x][0] -> x
            // ['a', 'b', 'c'][1] -> 'b'
            const inlined =
              vecLenU32(storeRefAsPtr<EArray>(array)!.items) === 1 && int_ === 0
                ? vecAt(storeRefAsPtr<EArray>(array)!.items, 0)
                : int_ < vecLenU32(storeRefAsPtr<EArray>(array)!.items) && exprCanBeRemovedIfUnused(p, target)
                  ? vecAt(storeRefAsPtr<EArray>(array)!.items, int_)
                  : null;
            if (inlined !== null) {
              // ['a', , 'c'][1] -> undefined
              if (inlined.data.kind === AstExprDataKind.EMissing) {
                e.value = newExpr(p, new Undefined(), inlined.loc, ownIntoDataStore);
                return;
              }
              if (inlined.canBeInlinedFromPropertyAccess()) {
                // "[obj.m][0]()" => "(0, obj.m)()"
                e.value =
                  usedAs === UsedAs.CallTarget && inlined.hasValueForThisInCall()
                    ? newExpr(p, newNumber(0), expr.loc, numberIntoDataStore).joinWithComma(inlined)
                    : inlined;
                return;
              }
            }
          }
        }
      }
    }
  }
  // Create an error for assigning to an import namespace when bundling. Even
  // though this is a run-time error, we make it a compile-time error when
  // bundling because scope hoisting means these will no longer be run-time
  // errors.
  const holds =
    p.options.bundle && usedAsIsAssignedOrDeleted(usedAs) && dataTag(storeRefAsPtr<Pinned<Index>>(e_)!.target.data) === Tag.EIdentifier;
  if (
    holds &&
    p.symbols.room[refInnerIndex(dataEIdentifier(storeRefAsPtr<Pinned<Index>>(e_)!.target.data)!)].kind === AstSymbolKind.Import
  ) {
    const r = rangeOfIdentifier(p.source, storeRefAsPtr<Pinned<Index>>(e_)!.target.loc);
    // `originalName: StoreStr` has a safe `Deref<Target=[u8]>`.
    // `e_` is `StoreRef<E.Index>` — mutations above wrote through
    // DerefMut into the same arena slot `expr.data` already points at,
    // so `*e` is already up to date.
    pLog(p).addRangeErrorFmt(
      p.source,
      r,
      `Cannot assign to property on import "${asUtf8(p.symbols.room[refInnerIndex(dataEIdentifier(storeRefAsPtr<Pinned<Index>>(e_)!.target.data)!)].originalName)}"`,
    );
  }
}

function visitSingleStmtBlock<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, stmt: Stmt, kind: StmtsKind): Stmt {
  let newStmt = stmt;
  unfailing(() => pushScopeForVisitPass(self, AstScopeKind.Block, stmt.loc), ThrownJsParserErrorError);
  const data = stmt.data;
  if (data.kind !== AstStmtDataKind.SBlock) unreachable();
  const blockStmts = storeRefAsPtr<Pinned<Block>>(data.value)!.stmts;
  const stmts = pinned(vecOf(blockStmts));
  unfailing(() => visitStmts(self, stmts, kind), ThrownJsParserErrorError);
  popScope(self);
  const items = babyVecIntoBumpSliceMut(stmts);
  const newStmtData = newStmt.data;
  if (newStmtData.kind === AstStmtDataKind.SBlock) {
    const b = newStmtData.value;
    storeRefAsPtr<Pinned<Block>>(b)!.stmts = items;
  }
  // `stmts` was consumed above; `items` aliases the slice now
  // stored in `sBlock.stmts`.
  if (self.options.features.minifySyntax) newStmt = stmtsToSingleStmt(self, stmt.loc, items);
  return newStmt;
}

export function visitSingleStmt<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, stmt: Stmt, kind: StmtsKind): Stmt {
  if (stmt.data.kind === AstStmtDataKind.SBlock) return visitSingleStmtBlock(self, stmt, kind);
  const data = stmt.data as AstStmtData;
  const hasIfScope =
    data.kind === AstStmtDataKind.SFunction &&
    holdsFor(storeRefAsPtr<Pinned<SFunction>>(data.value)!, function_ => (function_.func.flags & (1 << FlagsFunction.HasIfScope)) !== 0);
  // Introduce a fake block scope for function declarations inside if statements
  if (hasIfScope) unfailing(() => pushScopeForVisitPass(self, AstScopeKind.Block, stmt.loc), ThrownJsParserErrorError);
  const oldIsInsideSingleStmtBody = self.isInsideSingleStmtBody;
  self.isInsideSingleStmtBody = true;
  const stmts = pinned(roomy<Stmt>(1));
  stmts.push(stmt);
  unfailing(() => visitStmts(self, stmts, kind), ThrownJsParserErrorError);
  self.isInsideSingleStmtBody = oldIsInsideSingleStmtBody;
  if (hasIfScope) popScope(self);
  return stmtsToSingleStmt(self, stmt.loc, babyVecIntoBumpSliceMut(stmts));
}

export function visitClass<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  nameScopeLoc: Loc,
  class_: Pinned<Class>,
  defaultNameRef: AstRef,
  isExpr: boolean,
): AstRef {
  visitTsDecorators(self, class_.tsDecorators);
  const name = class_.className;
  if (name !== null) recordDeclaredSymbolIn(self, name.ref_, isExpr);
  unfailing(() => pushScopeForVisitPass(self, AstScopeKind.ClassName, nameScopeLoc), ThrownJsParserErrorError);
  const oldEnclosingClassKeyword = self.enclosingClassKeyword;
  self.enclosingClassKeyword = class_.classKeyword;
  visScope(self).recursiveSetStrictMode(StrictModeKind.ImplicitStrictModeClass);
  // Insert a shadowing name that spans the whole class, which matches
  // JavaScript's semantics. The class body (and extends clause) "captures" the
  // original value of the name. This matters for class statements because the
  // symbol can be re-assigned to something else later. The captured values
  // must be the original value of the name, not the re-assigned value.
  // Use "const" for this symbol to match JavaScript run-time semantics. You
  // are not allowed to assign to this symbol (it throws a TypeError).
  //
  // With lowered class decorators the body reads the class through
  // `innerClassRef`, which the lowering sets to what the decorators
  // return (the spec initializes the inner binding with that class).
  const name2 = class_.className;
  let ref: AstRef;
  if (name2 !== null) {
    const nameRef = name2.ref_;
    const originalName = self.symbols.room[refInnerIndex(nameRef)].originalName;
    let bodyRef: AstRef;
    if (class_.shouldLowerStandardDecorators && class_.tsDecorators.length !== 0) {
      const innerRef = generateTempVar(self, bumpName3(self, letters("_"), originalName, NOTHING));
      class_.innerClassRef = innerRef;
      self.decoratedClassNames.push([innerRef, nameRef]);
      // The name of a class expression is declared nowhere else:
      // the renamer still has to number it around its neighbors.
      if (isExpr) vecAppend<AstRef>(visScope(self).generated, nameRef);
      bodyRef = innerRef;
    } else {
      bodyRef = nameRef;
    }
    const scope = visScope(self);
    const ref2 = new Ref<Members>(scope.members);
    membersPut(ref2, originalName, new Member(bodyRef, name2.loc));
    scope.members = ref2.value;
    ref = nameRef;
  } else {
    const nameStr = refIsEmpty(defaultNameRef) ? letters("_this") : letters("_default");
    ref = newSymbol(self, AstSymbolKind.Constant, nameStr);
  }
  let shadowRef = ref;
  recordDeclaredSymbol(self, shadowRef);
  if (class_.extends_ !== null) {
    const ref = new Ref<Expr>(class_.extends_);
    visitExpr(self, ref);
    class_.extends_ = ref.value;
  }
  unfailing(() => pushScopeForVisitPass(self, AstScopeKind.ClassBody, class_.bodyLoc), ThrownJsParserErrorError);
  let constructorFunction: Pinned<EFunction> | null = null;
  const properties = class_.properties;
  for (const property of properties) {
    if (property.kind === PropertyKind.ClassStaticBlock) {
      const oldFnOrArrowData = self.fnOrArrowDataVisit;
      const oldFnOnlyData = pinned(self.fnOnlyDataVisit.moved());
      self.fnOnlyDataVisit.become(FnOnlyDataVisit.default());
      self.fnOrArrowDataVisit = FnOrArrowDataVisit.default();
      self.fnOnlyDataVisit.become(new FnOnlyDataVisit(true));
      // PropertyKind::ClassStaticBlock guarantees `Some`; arena-owned for 'a.
      const csb = property.classStaticBlockMut()!;
      unfailing(() => pushScopeForVisitPass(self, AstScopeKind.ClassStaticInit, csb.loc), ThrownJsParserErrorError);
      // Make it an error to use "arguments" in a static class block
      // Make it an error to use "arguments" in a class body
      visScope(self).forbidArguments = true;
      // Stmt is Copy — copy the slice into a bump-backed Vec.
      const csbStmts = vecSlice<Vec<Stmt>, Stmt>(csb.stmts);
      const stmts = pinned(roomy<Stmt>(csbStmts.length));
      stmts.add(csbStmts);
      unfailing(() => visitStmts(self, stmts, StmtsKind.FnBody), ThrownJsParserErrorError);
      csb.stmts.become(stmts);
      popScope(self);
      self.fnOrArrowDataVisit = oldFnOrArrowData;
      self.fnOnlyDataVisit.become(oldFnOnlyData);
      continue;
    }
    visitTsDecorators(self, property.tsDecorators);
    const key = property.key;
    let isPrivate: boolean;
    if (key !== null) {
      if (key.data.kind === AstExprDataKind.EPrivateIdentifier) isPrivate = true;
      else isPrivate = false;
    } else {
      isPrivate = false;
    }
    // Special-case EPrivateIdentifier to allow it here
    if (isPrivate) {
      const data = property.key!.data;
      if (data.kind !== AstExprDataKind.EPrivateIdentifier) unreachable();
      const pi = data.value;
      recordDeclaredSymbol(self, pi);
    } else {
      if (property.key !== null) {
        // Lowering may move a field's computed key into the
        // constructor along with its initializer.
        const isField = (property.flags & (1 << AstProperty.IsMethod)) === 0;
        if (isField) {
          const classBody = self.currentScope;
          self.fieldInitClassBodies.push(classBody);
        }
        const ref = new Ref<Expr>(property.key);
        visitExpr(self, ref);
        property.key = ref.value;
        if (isField) self.fieldInitClassBodies.length > 0 ? self.fieldInitClassBodies.pop() : null;
      }
    }
    visScope(self).forbidArguments = true;
    // The value of "this" is shadowed inside property values
    const oldIsThisCaptured = self.fnOnlyDataVisit.isThisNested;
    self.fnOnlyDataVisit.isThisNested = true;
    // We need to explicitly assign the name to the property initializer if it
    // will be transformed such that it is no longer an inline initializer.
    let constructorFunction_: Pinned<EFunction> | null = null;
    let nameToKeep: Bytes | null = null;
    if (!isPrivate) {
      if ((property.flags & (1 << AstProperty.IsMethod)) === 0 && (property.flags & (1 << AstProperty.IsComputed)) === 0) {
        // (no-op)
        const key = property.key;
        if (key !== null) {
          const data = key.data;
          if (data.kind === AstExprDataKind.EString) {
            const eStr = data.value;
            nameToKeep = storeRefAsPtr<Pinned<EString>>(eStr)!.string();
          }
        }
      } else if ((property.flags & (1 << AstProperty.IsMethod)) !== 0) {
        if (
          self.typescript &&
          (property.flags & (1 << AstProperty.IsStatic)) === 0 &&
          (property.flags & (1 << AstProperty.IsComputed)) === 0
        ) {
          const value = property.value;
          const key = property.key;
          if (value !== null && key !== null) {
            const data = value.data;
            const keyData = key.data;
            if (data.kind === AstExprDataKind.EFunction && keyData.kind === AstExprDataKind.EString) {
              const eFunc = data.value;
              const eStr = keyData.value;
              if (storeRefAsPtr<Pinned<EString>>(eStr)!.eqlComptime(letters("constructor"))) {
                // `StoreRef` points into property.value's arena slot,
                // so it can be re-read after visit_expr overwrites the
                // value below.
                constructorFunction_ = eFunc;
                constructorFunction = constructorFunction_;
              }
            }
          }
        }
      }
    }
    const val = property.value;
    if (val !== null) {
      if (nameToKeep !== null) {
        const wasAnon = val.isAnonymousNamed();
        const prevDcn = self.decoratorClassName;
        const data = val.data;
        if (data.kind === AstExprDataKind.EClass) {
          const eClass = data.value;
          if (
            storeRefAsPtr<Pinned<Class>>(eClass)!.className === null &&
            storeRefAsPtr<Pinned<Class>>(eClass)!.shouldLowerStandardDecorators
          )
            self.decoratorClassName = nameToKeep as Bytes | null;
        }
        let visited = val;
        const ref = new Ref<Expr>(visited);
        visitExpr(self, ref);
        visited = ref.value;
        property.value = maybeKeepExprSymbolName(self, visited, nameToKeep, wasAnon);
        self.decoratorClassName = prevDcn;
      } else {
        const expr = property.value;
        if (expr === null) unreachable();
        const ref = new Ref<Expr>(expr);
        visitExpr(self, ref);
        property.value = ref.value;
      }
      if (self.typescript) {
        if (constructorFunction_ !== null) {
          const value = property.value;
          if (value !== null) {
            const data = value.data;
            if (data.kind === AstExprDataKind.EFunction) constructorFunction = data.value;
          }
        }
      }
    }
    const propertyVal = property.initializer;
    if (propertyVal !== null) {
      const classBody = self.currentScope;
      self.fieldInitClassBodies.push(classBody);
      if (nameToKeep !== null) {
        const wasAnon = propertyVal.isAnonymousNamed();
        const prevDcn = self.decoratorClassName;
        const data = propertyVal.data;
        if (data.kind === AstExprDataKind.EClass) {
          const eClass = data.value;
          if (
            storeRefAsPtr<Pinned<Class>>(eClass)!.className === null &&
            storeRefAsPtr<Pinned<Class>>(eClass)!.shouldLowerStandardDecorators
          )
            self.decoratorClassName = nameToKeep as Bytes | null;
        }
        let visited = propertyVal;
        const ref = new Ref<Expr>(visited);
        visitExpr(self, ref);
        visited = ref.value;
        property.initializer = maybeKeepExprSymbolName(self, visited, nameToKeep, wasAnon);
        self.decoratorClassName = prevDcn;
      } else {
        const initializer = property.initializer;
        if (initializer === null) unreachable();
        const ref = new Ref<Expr>(initializer);
        visitExpr(self, ref);
        property.initializer = ref.value;
      }
      if (self.fieldInitClassBodies.length > 0) self.fieldInitClassBodies.pop();
    }
    // manual restore for the two `defer`s above
    visScope(self).forbidArguments = false;
    self.fnOnlyDataVisit.isThisNested = oldIsThisCaptured;
  }
  if (self.typescript) {
    // Standard decorator lowering wraps field initializers where they are.
    const useDefine = self.options.useDefineForClassFields || class_.shouldLowerStandardDecorators;
    let funcArgs: Lasting<Pinned<Arg>[]>;
    let paramProps: usize;
    if (constructorFunction !== null) {
      const args = storeRefAsPtr<Pinned<EFunction>>(constructorFunction)!.func.args;
      let count = 0;
      for (const arg of args) {
        if (!(arg.isTypescriptCtorField && arg.binding.data.kind === BKind.BIdentifier)) continue;
        count++;
      }
      funcArgs = args;
      paramProps = count;
    } else {
      funcArgs = [];
      paramProps = 0;
    }
    // useDefineForClassFields: false => instance field -> `this.x = init` in ctor.
    // A `[K]` / `[K] = init` field can't be lowered without hoisting the key.
    let lowerFields = !useDefine;
    if (lowerFields) {
      const all = class_.properties;
      let found: boolean = false;
      for (const item of all) {
        if (
          item.kind === PropertyKind.Normal &&
          (item.flags & (1 << AstProperty.IsMethod)) === 0 &&
          (item.flags & (1 << AstProperty.IsStatic)) === 0 &&
          item.value === null &&
          item.key !== null &&
          (item.flags & (1 << AstProperty.IsComputed)) !== 0
        ) {
          const key: Expr | null = item.key;
          const data: AstExprData | null = key !== null ? key.data : null;
          if (!(data !== null && (data.kind === AstExprDataKind.EString || data.kind === AstExprDataKind.ENumber))) {
            found = true;
            break;
          }
        }
      }
      lowerFields = !found;
    }
    class_.assignsFieldsInConstructor = lowerFields;
    let fieldsToLower: usize;
    if (lowerFields) {
      const all = class_.properties;
      let count = 0;
      for (const item of all) {
        if (!(
          item.kind === PropertyKind.Normal &&
          (item.flags & (1 << AstProperty.IsMethod)) === 0 &&
          (item.flags & (1 << AstProperty.IsStatic)) === 0 &&
          item.value === null &&
          item.key !== null
        ))
          continue;
        count++;
      }
      fieldsToLower = count;
    } else {
      fieldsToLower = 0;
    }
    if (paramProps > 0 || fieldsToLower > 0) {
      const injected = pinned(roomy<Stmt>(paramProps + fieldsToLower));
      const classBody = pinned(roomy<Pinned<AstGProperty>>(class_.properties.length + paramProps));
      for (const arg of funcArgs) {
        const data = arg.binding.data;
        if (data.kind !== BKind.BIdentifier) continue;
        const id = data.value;
        if (!arg.isTypescriptCtorField) continue;
        const idRef = storeRefAsPtr<Pinned<AstBIdentifier>>(id)!.ref;
        const bindLoc = arg.binding.loc;
        const name = self.symbols.room[refInnerIndex(idRef)].originalName;
        const argIdent = newExpr(self, identifierInit(idRef), bindLoc, identifierIntoDataStore);
        const thisTarget = newExpr(self, new This(), bindLoc, ownIntoDataStore);
        const dot = newExpr(
          self,
          pinned(
            new Dot(
              thisTarget,
              name,
              /* nameLoc */ bindLoc,
              /* optionalChain */ null,
              /* canBeRemovedIfUnused */ false,
              /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
              /* isImportPropertyUse */ false,
            ),
          ),
          bindLoc,
          ownIntoDataStore,
        );
        injected.push(Stmt.assign(dot, argIdent));
        if (useDefine) {
          // New symbol so renaming can't desync the field from the arg.
          let fieldSymbolRef: AstRef;
          try {
            fieldSymbolRef = declareSymbol(self, AstSymbolKind.Other, bindLoc, name);
          } catch (e) {
            if (!(e instanceof ThrownJsParserErrorError)) throw e;
            fieldSymbolRef = idRef;
          }
          self.symbols.room[refInnerIndex(fieldSymbolRef)].setMustNotBeRenamed(true);
          const fieldIdent = newExpr(self, identifierInit(fieldSymbolRef), bindLoc, identifierIntoDataStore);
          classBody.push(
            new AstGProperty(
              /* initializer */ null,
              PropertyKind.Normal,
              /* flags */ PROPERTY_NONE,
              /* classStaticBlock */ null,
              /* tsDecorators */ [],
              /* key */ fieldIdent,
              /* value */ null,
              { kind: MetadataKind.MNone },
            ),
          );
        }
      }
      for (const slot of class_.properties) {
        const prop = pinned(slot.moved());
        slot.become(AstGProperty.default());
        if (
          !lowerFields ||
          !(
            prop.kind === PropertyKind.Normal &&
            (prop.flags & (1 << AstProperty.IsMethod)) === 0 &&
            (prop.flags & (1 << AstProperty.IsStatic)) === 0 &&
            prop.value === null &&
            prop.key !== null
          )
        ) {
          classBody.push(prop);
          continue;
        }
        const key = prop.key;
        const isPrivate = key.data.kind === AstExprDataKind.EPrivateIdentifier;
        const init = prop.initializer;
        if (init !== null) {
          const thisTarget = newExpr(self, new This(), key.loc, ownIntoDataStore);
          const data = key.data;
          let target: Expr;
          if (
            data.kind === AstExprDataKind.EString &&
            storeRefAsPtr<Pinned<EString>>(data.value)!.isUtf8() &&
            (prop.flags & (1 << AstProperty.IsComputed)) === 0
          ) {
            const s = data.value;
            target = newExpr(
              self,
              pinned(
                new Dot(
                  thisTarget,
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
            target = newExpr(
              self,
              pinned(new Index(/* index */ key, thisTarget, /* optionalChain */ null, /* isImportPropertyUse */ false)),
              key.loc,
              ownIntoDataStore,
            );
          }
          injected.push(Stmt.assign(target, init));
        }
        // Keep `#x;` for brand; keep decorated props for `lowerClass`.
        if (isPrivate || prop.tsDecorators.length !== 0)
          classBody.push(
            new AstGProperty(
              /* initializer */ null,
              prop.kind,
              prop.flags,
              prop.classStaticBlock,
              prop.tsDecorators,
              prop.key,
              prop.value,
              prop.tsMetadata,
            ),
          );
      }
      if (constructorFunction !== null) {
        const oldBody = storeRefAsPtr<Pinned<EFunction>>(constructorFunction)!.func.body.stmts;
        // Without a `super()` call, the assignments go after the directive prologue.
        const prologueLen = leadingDirectiveCount(oldBody);
        let superEnd: usize;
        if (class_.extends_ !== null) {
          let found: usize | null = null;
          let count = 0;
          for (const item of oldBody) {
            const data = item.data;
            if (data.kind === AstStmtDataKind.SExpr) {
              const data2 = storeRefAsPtr<Pinned<SExpr>>(data.value)!.value.data;
              if (
                data2.kind === AstExprDataKind.ECall &&
                storeRefAsPtr<Pinned<Call>>(data2.value)!.target.data.kind === AstExprDataKind.ESuper
              ) {
                found = count;
                break;
              }
            }
            count++;
          }
          superEnd = found !== null ? found + 1 : prologueLen;
        } else {
          superEnd = prologueLen;
        }
        const stmts = pinned(roomy<Stmt>(oldBody.length + injected.length));
        stmts.add(subarray(oldBody, 0, superEnd));
        stmts.add(injected.all());
        stmts.add(subarray(oldBody, superEnd));
        const function_ = storeRefAsPtr<Pinned<EFunction>>(constructorFunction)!;
        function_.func.body = function_.func.body.withStmts(stmts.all());
      } else {
        const loc = class_.bodyLoc;
        const ctorStmts = pinned(roomy<Stmt>(injected.length + bitOf(class_.extends_ !== null)));
        if (class_.extends_ !== null) {
          const target = newExpr(self, new Super(), loc, ownIntoDataStore);
          const argumentsRef = newSymbol(self, AstSymbolKind.Unbound, ARGUMENTS_STR);
          vecAppend<AstRef>(currentScopeMut(self).generated, argumentsRef);
          const spreadInner = newExpr(self, identifierInit(argumentsRef), loc, identifierIntoDataStore);
          const spread = newExpr(self, pinned(new Spread(spreadInner)), loc, ownIntoDataStore);
          const args = pinned(vecInitOne2(spread));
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
          ctorStmts.push(pS(self, pinned(new SExpr(call, false)), loc));
        }
        ctorStmts.add(injected.all());
        const keyExpr = newExpr(self, pinned(EString.fromStatic(letters("constructor"))), loc, ownIntoDataStore);
        const body = new FnBody(loc, ctorStmts.all());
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
          loc,
          ownIntoDataStore,
        );
        classBody.insert(
          0,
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
      }
      class_.properties = classBody.all();
    }
  }
  // manual restore for the block-level `defer`
  popScope(self);
  self.enclosingClassKeyword = oldEnclosingClassKeyword;
  if (self.symbols.room[refInnerIndex(shadowRef)].useCountEstimate === 0) {
    // If there was originally no class name but something inside needed one
    // (e.g. there was a static property initializer that referenced "this"),
    // store our generated name so the class expression ends up with a name.
    shadowRef = REF_NONE;
  } else if (class_.className === null) {
    class_.className = new LocRef(nameScopeLoc, shadowRef);
    recordDeclaredSymbol(self, shadowRef);
  }
  // class name scope
  popScope(self);
  if (refIsSymbol(class_.innerClassRef)) self.decoratedClassNames.length > 0 ? self.decoratedClassNames.pop() : null;
  return shadowRef;
}

function eUnary<TYPESCRIPT extends boolean>(p: P<TYPESCRIPT, false>, e: Ref<Expr>): void {
  const expr = e.value;
  const e_ = dataEUnary(expr.data)!;
  const op = storeRefAsPtr<Pinned<Unary>>(e_)!.op;
  if (op === Code.UnTypeof) {
    const idBefore = storeRefAsPtr<Pinned<Unary>>(e_)!.value.data.kind === AstExprDataKind.EIdentifier;
    const unary = storeRefAsPtr<Pinned<Unary>>(e_)!;
    const ref = new Ref<Expr>(unary.value);
    visitExpr(p, ref);
    unary.value = ref.value;
    const idAfter = storeRefAsPtr<Pinned<Unary>>(e_)!.value.data.kind === AstExprDataKind.EIdentifier;
    ignoreNamespaceLocalTestUse(p, storeRefAsPtr<Pinned<Unary>>(e_)!.value);
    // The expression "typeof (0, x)" must not become "typeof x" if "x"
    // is unbound because that could suppress a ReferenceError from "x"
    if (
      !idBefore &&
      idAfter &&
      p.symbols.room[refInnerIndex(dataEIdentifier(storeRefAsPtr<Pinned<Unary>>(e_)!.value.data)!)].kind === AstSymbolKind.Unbound
    ) {
      const next = new Expr(storeRefAsPtr<Pinned<Unary>>(e_)!.value.loc, DATA_ZERO).joinWithComma(storeRefAsPtr<Pinned<Unary>>(e_)!.value);
      storeRefAsPtr<Pinned<Unary>>(e_)!.value = next;
    }
    if (storeRefAsPtr<Pinned<Unary>>(e_)!.value.data.kind === AstExprDataKind.ERequireCallTarget) {
      ignoreUsageOfRuntimeRequire(p);
      e.value = newExpr(
        p,
        pinned(
          new EString(
            /* data */ letters("function"),
            /* next */ null,
            /* end */ null,
            /* ropeLen */ 0,
            /* preferTemplate */ false,
            /* isUtf16 */ false,
            /* tomlDatetime */ null,
          ),
        ),
        expr.loc,
        ownIntoDataStore,
      );
      return;
    }
    const typeof_ = sideEffectsTypeof(storeRefAsPtr<Pinned<Unary>>(e_)!.value.data);
    if (typeof_ !== null) {
      e.value = newExpr(
        p,
        pinned(
          new EString(
            /* data */ typeof_,
            /* next */ null,
            /* end */ null,
            /* ropeLen */ 0,
            /* preferTemplate */ false,
            /* isUtf16 */ false,
            /* tomlDatetime */ null,
          ),
        ),
        expr.loc,
        ownIntoDataStore,
      );
      return;
    }
    return;
  }
  if (op === Code.UnDelete) {
    const data = storeRefAsPtr<Pinned<Unary>>(e_)!.value.data;
    if (data.kind === AstExprDataKind.EIdentifier)
      markFeatureUnderKeptDirective(
        p,
        StrictModeFeature.DeleteBareName,
        rangeOfIdentifier(p.source, storeRefAsPtr<Pinned<Unary>>(e_)!.value.loc),
        NOTHING,
      );
    const unary = storeRefAsPtr<Pinned<Unary>>(e_)!;
    const ref = new Ref<Expr>(unary.value);
    visitExprAs(p, ref, UsedAs.DeleteTarget);
    unary.value = ref.value;
    return;
  }
  const valueUsedAs = usedAsFrom(codeUnaryAssignTarget(storeRefAsPtr<Pinned<Unary>>(e_)!.op));
  const unary = storeRefAsPtr<Pinned<Unary>>(e_)!;
  const ref = new Ref<Expr>(unary.value);
  visitExprAs(p, ref, valueUsedAs);
  unary.value = ref.value;
  // Post-process the unary expression
  // TODO: private fields
  // TODO: private fields
  // TODO: private fields
  // TODO: private fields
  switch (storeRefAsPtr<Pinned<Unary>>(e_)!.op) {
    case Code.UnNot: {
      ignoreNamespaceLocalTestUse(p, storeRefAsPtr<Pinned<Unary>>(e_)!.value);
      if (p.options.features.minifySyntax) {
        const next = sideEffectsSimplifyBoolean_38(p, storeRefAsPtr<Pinned<Unary>>(e_)!.value);
        storeRefAsPtr<Pinned<Unary>>(e_)!.value = next;
      }
      const sideEffects = sideEffectsToBoolean(p, storeRefAsPtr<Pinned<Unary>>(e_)!.value.data);
      if (sideEffects !== null) {
        if (sideEffects.sideEffects === SideEffects.NoSideEffects || exprCanBeRemovedIfUnused(p, storeRefAsPtr<Pinned<Unary>>(e_)!.value)) {
          e.value = newExpr(p, !sideEffects.value, expr.loc, booleanIntoDataStore);
          return;
        }
      }
      if (p.options.features.minifySyntax) {
        const exp = storeRefAsPtr<Pinned<Unary>>(e_)!.value.maybeSimplifyNot();
        if (exp !== null) {
          e.value = exp;
          return;
        }
        const unary = storeRefAsPtr<Pinned<Unary>>(e_)!;
        if (unary.value.data.kind === AstExprDataKind.EImportMetaMain) {
          unary.value = unary.value.withData({ kind: AstExprDataKind.EImportMetaMain, value: !getValueOfData_21(unary.value.data) });
          e.value = storeRefAsPtr<Pinned<Unary>>(e_)!.value;
          return;
        }
      }
      break;
    }
    case Code.UnCpl:
      if (p.shouldFoldTypescriptConstantExpressions) {
        const value = sideEffectsToNumber(storeRefAsPtr<Pinned<Unary>>(e_)!.value.data);
        if (value !== null) {
          e.value = newExpr(p, newNumber(~floatToInt32(value)), expr.loc, numberIntoDataStore);
          return;
        }
      }
      break;
    case Code.UnVoid:
      if (exprCanBeRemovedIfUnused(p, storeRefAsPtr<Pinned<Unary>>(e_)!.value)) {
        e.value = newExpr(p, new Undefined(), storeRefAsPtr<Pinned<Unary>>(e_)!.value.loc, ownIntoDataStore);
        return;
      }
      break;
    case Code.UnPos: {
      const num = sideEffectsToNumber(storeRefAsPtr<Pinned<Unary>>(e_)!.value.data);
      if (num !== null) {
        e.value = newExpr(p, newNumber(num), expr.loc, numberIntoDataStore);
        return;
      }
      break;
    }
    case Code.UnNeg: {
      const num = sideEffectsToNumber(storeRefAsPtr<Pinned<Unary>>(e_)!.value.data);
      if (num !== null) {
        e.value = newExpr(p, newNumber(-num), expr.loc, numberIntoDataStore);
        return;
      }
      break;
    }
    case Code.UnPreDec:
    case Code.UnPreInc:
    case Code.UnPostDec:
    case Code.UnPostInc:
      break;
  }
  if (p.options.features.minifySyntax) {
    // "-(a, b)" => "a, -b"
    const op = storeRefAsPtr<Pinned<Unary>>(e_)!.op;
    if (!(op === Code.UnDelete || op === Code.UnTypeof)) {
      const data = storeRefAsPtr<Pinned<Unary>>(e_)!.value.data;
      if (data.kind === AstExprDataKind.EBinary) {
        const comma = data.value;
        if (storeRefAsPtr<Pinned<Binary>>(comma)!.op === Code.BinComma) {
          e.value = storeRefAsPtr<Pinned<Binary>>(comma)!.left.joinWithComma(
            newExpr(
              p,
              pinned(
                new Unary(
                  storeRefAsPtr<Pinned<Unary>>(e_)!.op,
                  storeRefAsPtr<Pinned<Binary>>(comma)!.right,
                  storeRefAsPtr<Pinned<Unary>>(e_)!.flags,
                ),
              ),
              storeRefAsPtr<Pinned<Binary>>(comma)!.right.loc,
              ownIntoDataStore,
            ),
          );
        }
      }
    }
  }
}

function eDot<TYPESCRIPT extends boolean>(p: P<TYPESCRIPT, false>, e: Ref<Expr>, usedAs: UsedAs): void {
  const expr = e.value;
  const e_ = dataEDot(expr.data)!;
  // `p.define: &'a Define` is `Copy`; hoist so the `dots.get` borrow is
  // tied to `'a`, not `&*p`, and `&mut self` helpers below can be called
  // while iterating without laundering.
  const defines = p.define;
  const parts = defines.dotsFor(storeRefAsPtr<Pinned<Dot>>(e_)!.name);
  if (parts !== null) {
    for (const define of parts.all()) {
      if (isDotDefineMatch(p, expr, define.parts.all())) {
        if (!usedAsIsAssigned(usedAs)) {
          // Substitute user-specified defines
          if (!define.data.valueless()) {
            e.value = valueForDefine(p, expr.loc, usedAs, define.data);
            return;
          }
          if (define.data.methodCallMustBeReplacedWithUndefined() && usedAsLeadsToCall(usedAs))
            p.methodCallMustBeReplacedWithUndefined = true;
        }
        // Copy the side effect flags over in case this expression is unused
        if (define.data.canBeRemovedIfUnused()) storeRefAsPtr<Pinned<Dot>>(e_)!.canBeRemovedIfUnused = true;
        if (define.data.callCanBeUnwrappedIfUnused() !== CallUnwrap.Never && !p.options.ignoreDceAnnotations) {
          const next = define.data.callCanBeUnwrappedIfUnused();
          storeRefAsPtr<Pinned<Dot>>(e_)!.callCanBeUnwrappedIfUnused = next;
        }
        break;
      }
    }
  }
  // Track ".then().catch()" chains
  if (usedAs === UsedAs.CallTarget) {
    const nextTarget = p.thenCatchChain.nextTarget;
    if (nextTarget.kind === AstExprDataKind.EDot && storeRefAsPtr<Pinned<Dot>>(e_)! === storeRefAsPtr<Pinned<Dot>>(nextTarget.value)!) {
      if (boxU8sEqPartialEq(storeRefAsPtr<Pinned<Dot>>(e_)!.name, letters("catch"))) {
        const nextTarget = storeRefAsPtr<Pinned<Dot>>(e_)!.target.data;
        p.thenCatchChain = new ThenCatchChain(nextTarget, false, true);
      } else if (boxU8sEqPartialEq(storeRefAsPtr<Pinned<Dot>>(e_)!.name, letters("then"))) {
        const nextTarget = storeRefAsPtr<Pinned<Dot>>(e_)!.target.data;
        const hasCatch = p.thenCatchChain.hasCatch || p.thenCatchChain.hasMultipleArgs;
        p.thenCatchChain = new ThenCatchChain(nextTarget, false, hasCatch);
      } else if (boxU8sEqPartialEq(storeRefAsPtr<Pinned<Dot>>(e_)!.name, letters("finally"))) {
        const nextTarget = storeRefAsPtr<Pinned<Dot>>(e_)!.target.data;
        p.thenCatchChain = new ThenCatchChain(nextTarget, false, p.thenCatchChain.hasCatch);
      }
    }
  }
  const dot = storeRefAsPtr<Pinned<Dot>>(e_)!;
  const ref = new Ref<Expr>(dot.target);
  visitExprAs(
    p,
    ref,
    usedAs === UsedAs.DeleteTarget ? UsedAs.Value : usedAsLeadsToCall(usedAs) ? UsedAs.ObjectOfCallTarget : UsedAs.Object,
  );
  dot.target = ref.value;
  // 'require.resolve' -> .e_require_resolve_call_target
  if (
    storeRefAsPtr<Pinned<Dot>>(e_)!.target.data.kind === AstExprDataKind.ERequireCallTarget &&
    boxU8sEqPartialEq(storeRefAsPtr<Pinned<Dot>>(e_)!.name, letters("resolve"))
  ) {
    // we do not need to call p.recordUsageOfRuntimeRequire(); because `require`
    // was not a call target. even if the call target is `require.resolve`, it should be set.
    e.value = new Expr(expr.loc, { kind: AstExprDataKind.ERequireResolveCallTarget });
    return;
  }
  // `ns?.foo` on an import()/require() namespace local reads `foo`.
  if (storeRefAsPtr<Pinned<Dot>>(e_)!.optionalChain === OptionalChain.Start) {
    const data = storeRefAsPtr<Pinned<Dot>>(e_)!.target.data;
    if (data.kind === AstExprDataKind.EIdentifier) {
      const id = data.value;
      if (p.dynamicImportNamespaceLocals.containsKey(id, autoHashContextCtxHash_AstRef) && !usedAsIsAssignedOrDeleted(usedAs)) {
        const map = p.importItemsForNamespace.getMut(id);
        if (map !== null) {
          map.put(storeRefAsPtr<Pinned<Dot>>(e_)!.name, new LocRef(storeRefAsPtr<Pinned<Dot>>(e_)!.nameLoc, REF_NONE));
          noteTrackedNamespaceUse(p, id);
        }
      }
    }
  }
  if (storeRefAsPtr<Pinned<Dot>>(e_)!.optionalChain === null) {
    const expr2 = maybeRewritePropertyAccess(
      p,
      expr.loc,
      storeRefAsPtr<Pinned<Dot>>(e_)!.target,
      storeRefAsPtr<Pinned<Dot>>(e_)!.name,
      storeRefAsPtr<Pinned<Dot>>(e_)!.nameLoc,
      usedAs,
    );
    if (expr2 !== null) {
      e.value = expr2;
      return;
    }
    const next = recordImportPropertyUse(p, storeRefAsPtr<Pinned<Dot>>(e_)!.target, storeRefAsPtr<Pinned<Dot>>(e_)!.name, usedAs);
    storeRefAsPtr<Pinned<Dot>>(e_)!.isImportPropertyUse = next;
    if (!p.options.features.isMacroRuntime) {
      const holds = p.macroCallCount > 0 && storeRefAsPtr<Pinned<Dot>>(e_)!.target.data.kind === AstExprDataKind.EObject;
      if (holds && storeRefAsPtr<EObject>(dataEObject(storeRefAsPtr<Pinned<Dot>>(e_)!.target.data)!)!.wasOriginallyMacro) {
        const obj = storeRefAsPtr<Pinned<Dot>>(e_)!.target.get(storeRefAsPtr<Pinned<Dot>>(e_)!.name);
        if (obj !== null) e.value = obj;
      }
    }
  }
}

export function visitStmts<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, stmts: Pinned<Vec<Stmt>>, kind: StmtsKind): void {
  // Consume before recursing so a nested function body's `visitStmts`
  // doesn't compile the wrong target.
  let rcPending: PendingCompile | null;
  if (kind === StmtsKind.FnBody) {
    const old = self.reactCompilerPending;
    self.reactCompilerPending = null;
    rcPending = old;
  } else {
    rcPending = null;
  }
  // What came before is from an expression that this list is in: it belongs to the list around.
  const outlinedAround = self.reactCompilerOutlinedFromNested.length;
  // Save the current control-flow liveness. This represents if we are
  // currently inside an "if (false) { ... }" block.
  // Restored manually at block end. The error
  // path (`?`) skips restore; acceptable because callers `.expect()` or
  // propagate fatally (parse abort) — no resumption after error.
  const oldIsControlFlowDead = self.isControlFlowDead;
  let before = self.takeList();
  const after = self.takeList();
  // Preprocess TypeScript enums to improve code generation. Otherwise
  // uses of an enum before that enum has been declared won't be inlined:
  //
  //   console.log(Foo.FOO) // We want "FOO" to be inlined here
  //   const enum Foo { FOO = 0 }
  //
  // The TypeScript compiler itself contains code with this pattern, so
  // it's important to implement this optimization.
  const preprocessedEnums = pinned(new Vec<Lasting<Stmt[]>>());
  if (self.scopesInOrderForEnum.count() > 0) {
    const all = stmts.all();
    for (let i = 0; i < all.length; i++) {
      if (all[i].data.kind === AstStmtDataKind.SEnum) {
        // `scope_order_to_visit: &'a [ScopeOrder<'a>]` is `Copy`;
        // plain save/restore.
        const oldScopesInOrder = self.scopeOrderToVisit;
        self.scopeOrderToVisit = scopesForEnumAt(self.scopesInOrderForEnum, all[i].loc);
        const temp = pinned(new Vec<Stmt>());
        let res: true | ThrownJsParserErrorError;
        try {
          const ref = new Ref<Stmt>(all[i]);
          try {
            visitAndAppendStmt(self, temp, ref);
          } finally {
            all[i] = ref.value;
          }
          res = true;
        } catch (e) {
          if (!(e instanceof ThrownJsParserErrorError)) throw e;
          res = e;
        }
        self.scopeOrderToVisit = oldScopesInOrder;
        if (res instanceof ThrownJsParserErrorError) throw res;
        // visit all statements first
        preprocessedEnums.push(babyVecIntoBumpSlice(temp));
      }
    }
  }
  const visited = self.takeList();
  const prevNearestStmtList = self.nearestStmtList;
  // BACKREF — `before` outlives this block; raw NonNull avoids
  // the `&'a mut` borrow conflict. Derive via `addr_of_mut!` (no intermediate
  // `&mut`) so the pointer shares the local's base tag and survives the
  // direct `&mut before` reborrows in the loop below (Stacked Borrows).
  self.nearestStmtList = before;
  let preprocessedEnumI: usize = 0;
  const all = stmts.all();
  for (let i = 0; i < all.length; i++) {
    let list: Pinned<Vec<Stmt>>;
    block: {
      const data = all[i].data;
      switch (data.kind) {
        case AstStmtDataKind.SExportEquals:
          // TypeScript "export = value;" becomes "module.exports = value;". This
          // must happen at the end after everything is parsed because TypeScript
          // moves this statement to the end when it generates code.
          list = after;
          break block;
        case AstStmtDataKind.SFunction: {
          const data2 = data.value;
          // Manually hoist block-level function declarations to preserve semantics.
          // This is only done for function declarations that are not generators
          // or async functions, since this is a backwards-compatibility hack from
          // Annex B of the JavaScript standard.
          if (
            !currentScope(self).kindStopsHoisting() &&
            self.symbols.room[refInnerIndex(storeRefAsPtr<Pinned<SFunction>>(data2)!.func.name!.ref_)].kind ===
              AstSymbolKind.HoistedFunction
          ) {
            list = before;
            break block;
          }
          break;
        }
        case AstStmtDataKind.SEnum: {
          const enumStmts = preprocessedEnums.room[preprocessedEnumI];
          preprocessedEnumI++;
          visited.add(enumStmts);
          const enumScopeCount = scopesForEnumAt(self.scopesInOrderForEnum, all[i].loc).length;
          self.scopeOrderToVisit = subarray(self.scopeOrderToVisit, enumScopeCount);
          continue;
        }
      }
      list = visited;
      break block;
    }
    const ref = new Ref<Stmt>(all[i]);
    try {
      visitAndAppendStmt(self, list, ref);
    } finally {
      all[i] = ref.value;
    }
    // Outlined functions can use variables from this scope, so they can't go at the end of the module.
    if (self.reactCompilerOutlinedFromNested.length > outlinedAround) {
      visited.add(self.reactCompilerOutlinedFromNested.drainFrom(outlinedAround));
    }
  }
  // Transform block-level function declarations into variable declarations
  if (before.length > 0) {
    const letDecls = pinned(new Vec<Pinned<Decl>>());
    const varDecls = pinned(new Vec<Pinned<Decl>>());
    const nonFnStmts = pinned(new Vec<Stmt>());
    const fnStmts = pinned(HashMap.default2<AstRef, u32, AutoHashContext, typeof OfAutoHashContext3>(OfAutoHashContext3));
    for (const stmt of before.all()) {
      const data = stmt.data;
      if (data.kind === AstStmtDataKind.SFunction) {
        const data2 = data.value;
        // This transformation of function declarations in nested scopes is
        // intended to preserve the hoisting semantics of the original code. In
        // JavaScript, function hoisting works differently in strict mode vs.
        // sloppy mode code. We want the code we generate to use the semantics of
        // the original environment, not the generated environment. However, if
        // direct "eval" is present then it's not possible to preserve the
        // semantics because we need two identifiers to do that and direct "eval"
        // means neither identifier can be renamed to something else. So in that
        // case we give up and do not preserve the semantics of the original code.
        const name = storeRefAsPtr<Pinned<SFunction>>(data2)!.func.name!;
        const nameRef = name.ref_;
        if (currentScope(self).containsDirectEval) {
          const hoistedRef = self.hoistedRefForSloppyModeBlockFn.get(nameRef, autoHashContextCtxHash_AstRef, autoHashContextCtxEql_AstRef);
          if (hoistedRef !== null) {
            // Merge the two identifiers back into a single one
            const at = refInnerIndex(hoistedRef);
            self.symbols.room[at].link = nameRef;
          }
          nonFnStmts.push(stmt);
          continue;
        }
        const gpe = fnStmts.getOrPutU32(nameRef);
        let index: u32 = aimed<u32>(gpe.valuePtr);
        if (!gpe.foundExisting) {
          index = letDecls.length;
          aim<u32>(gpe.valuePtr, index);
          letDecls.push(new Decl(b(self, pinned(new AstBIdentifier(nameRef)), name.loc), null));
          // Also write the function to the hoisted sibling symbol if applicable
          const hoistedRef = self.hoistedRefForSloppyModeBlockFn.get(nameRef, autoHashContextCtxHash_AstRef, autoHashContextCtxEql_AstRef);
          if (hoistedRef !== null) {
            recordUsage(self, nameRef);
            const value = newExpr<TYPESCRIPT, false, AstEIdentifier>(self, nameRef, name.loc, identifierIntoDataStore);
            varDecls.push(new Decl(b(self, pinned(new AstBIdentifier(hoistedRef)), name.loc), value));
          }
        }
        // The last function statement for a given symbol wins
        storeRefAsPtr<Pinned<SFunction>>(data2)!.func.name = null as LocRef | null;
        const next = newExpr(self, pinned(new EFunction(storeRefAsPtr<Pinned<SFunction>>(data2)!.func.copy())), stmt.loc, ownIntoDataStore);
        letDecls.room[index].value = next;
      } else {
        nonFnStmts.push(stmt);
      }
    }
    before.length = 0;
    before.reserve(bitOf(letDecls.length > 0) + bitOf(varDecls.length > 0) + nonFnStmts.length);
    if (letDecls.length > 0) {
      const loc = vecAt<Pinned<Decl>>(letDecls, 0).value!.loc;
      before.push(pS(self, pinned(new Local(AstSKind.KLet, letDecls.moved(), /* isExport */ false, LocalOrigin.Normal)), loc));
    }
    if (varDecls.length > 0) {
      const relocated = maybeRelocateVarsToTopLevel(self, varDecls.all(), RelocateVarsMode.Normal);
      if (relocated.ok) {
        const new_ = relocated.stmt;
        if (new_ !== null) before.push(new_);
      } else {
        const loc = vecAt<Pinned<Decl>>(varDecls, 0).value!.loc;
        before.push(pS(self, pinned(new Local(AstSKind.KVar, varDecls.moved(), /* isExport */ false, LocalOrigin.Normal)), loc));
      }
    }
    before.add(nonFnStmts.all());
    // A directive only counts while it comes first, so the prologue of
    // `visited` moves ahead of these statements.
    const prologueLen = leadingDirectiveCount(visited.all());
    if (prologueLen > 0) {
      const withPrologue = pinned(roomy<Stmt>(prologueLen + before.length));
      withPrologue.add(subarray(visited.room, 0, prologueLen));
      withPrologue.add(before.all());
      before = withPrologue;
      visited.room.copyWithin(0, prologueLen, visited.length);
      const rest = visited.length - prologueLen;
      visited.truncate(rest);
    }
  }
  let visitedCount: usize = visited.length;
  if (self.isControlFlowDead && self.options.features.deadCodeElimination) {
    let end: usize = 0;
    const visitedEnd = visited.length;
    for (let idx = 0; idx < visitedEnd; idx++) {
      const stmt = visited.room[idx];
      if (!sideEffectsShouldKeepStmtInDeadControlFlow(stmt)) continue;
      visited.room[end] = stmt;
      end++;
    }
    visitedCount = end;
  }
  // `Stmt: Copy`, so clear+extend avoids a `Stmt.default()`
  // filler value.
  stmts.length = 0;
  stmts.reserve(visitedCount + before.length + after.length);
  stmts.add(before.all());
  stmts.add(subarray(visited.room, 0, visitedCount));
  stmts.add(after.all());
  self.putList(before);
  self.putList(after);
  self.putList(visited);
  // manual restore for the block-level `defer`s
  self.nearestStmtList = prevNearestStmtList;
  self.isControlFlowDead = oldIsControlFlowDead;
  // Lower using declarations
  if (kind !== StmtsKind.SwitchStmt && shouldLowerUsingDeclarations(self, stmts.all())) {
    const ctx = pinned(LowerUsingDeclarationsContext.init(self));
    ctx.scanStmts(self, stmts.all());
    // `finalize` stores a sub-slice of the old buffer as the lowered
    // S.Try `body`, so the buffer must outlive the assignment. Leak
    // the old buffer into the 'a arena via `into_bump_slice_mut`
    // (reclaimed on arena reset) before installing the new list —
    // dropping the old `Vec<_, &MimallocArena>` would `mi_free` it
    // and leave the S.Try body dangling.
    const raw = babyVecIntoBumpSliceMut(pinned(stmts.taken()));
    const parentIsNone = currentScope(self).parent === null;
    stmts.become(ctx.finalize(self, raw, parentIsNone));
  }
  // if this fails it means that scope pushing/popping is not balanced
  if (rcPending !== null) {
    if (self.reactCompilerMayReplaceBody) {
      const rc = self.reactCompiler;
      self.reactCompiler = null as ReactCompilerState | null;
      if (rc !== null) {
        const ref = rcPending.binding;
        const name = ref !== null ? loadNameFromRef(self, ref) : null;
        // `Host.newLocal` appends the locals of the compiled function here.
        const generatedLen = currentScope(self).generated.length;
        const outlinedLen = rc.outlinedLen();
        const host = pinned(ReactCompilerHost.new(self));
        const compiled = maybeCompilePending(rc, new ReactCompilerHostAsHost_5<TYPESCRIPT>(host), rcPending, stmts.all(), name);
        if (!rcPending.isTopLevel) {
          const drainFrom = rc.outlinedDecls.drainFrom(outlinedLen);
          self.reactCompilerOutlinedFromNested.add(drainFrom);
        }
        self.reactCompiler = rc as ReactCompilerState | null;
        if (compiled !== null) {
          const [newBody, reactCompilerResult] = compiled;
          stmts.length = 0;
          stmts.add(newBody.all());
          self.reactCompilerResult = reactCompilerResult;
          dropSymbolsOfReplacedFunction(self, rcPending.ownName);
        } else {
          currentScopeMut(self).generated.truncate(generatedLen);
        }
      }
    }
  }
  if (!shouldRemoveDeadStatements(self) || !self.options.features.deadCodeElimination) return;
  if (!self.options.features.minifySyntax) {
    let isControlFlowDead: boolean = false;
    stmts.retain(stmt => {
      if (isControlFlowDead && !sideEffectsShouldKeepStmtInDeadControlFlow(stmt)) return false;
      const data = stmt.data;
      switch (data.kind) {
        case AstStmtDataKind.SEmpty:
          return false;
        case AstStmtDataKind.SBlock: {
          const block = data.value;
          if (storeRefAsPtr<Pinned<Block>>(block)!.stmts.length === 0) return false;
          break;
        }
        case AstStmtDataKind.SReturn:
        case AstStmtDataKind.SBreak:
        case AstStmtDataKind.SContinue:
        case AstStmtDataKind.SThrow:
          isControlFlowDead = true;
          return true;
      }
      return true;
    });
    return;
  }
  if (currentScope(self).parent !== null && !currentScope(self).containsDirectEval) {
    // Remove inlined constants now that we know whether any of these statements
    // contained a direct eval() or not. This can't be done earlier when we
    // encounter the constant because we haven't encountered the eval() yet.
    // Inlined constants are not removed if they are in a top-level scope or
    // if they are exported (which could be in a nested TypeScript namespace).
    if (self.constValues.count() > 0) {
      const items = stmts.all();
      for (let i = 0; i < items.length; i++) {
        const data = items[i].data;
        switch (data.kind) {
          case AstStmtDataKind.SEmpty:
          case AstStmtDataKind.SComment:
          case AstStmtDataKind.SDirective:
          case AstStmtDataKind.SDebugger:
          case AstStmtDataKind.STypeScript:
            continue;
          case AstStmtDataKind.SLocal: {
            const local = data.value;
            // "using" / "await using" declarations have disposal
            // side-effects on scope exit. Their refs can end up in
            // `constValues` via the macro path in `visitDecl`
            // (`couldBeMacro`), so skip them here to avoid
            // silently dropping the declaration.
            if (kindIsUsing(storeRefAsPtr<Pinned<Local>>(local)!.kind)) continue;
            if (
              !storeRefAsPtr<Pinned<Local>>(local)!.isExport &&
              !localOriginIsCommonjsExport(storeRefAsPtr<Pinned<Local>>(local)!.origin)
            ) {
              let anyDeclInConstValues = storeRefAsPtr<Pinned<Local>>(local)!.kind === AstSKind.KConst;
              const decls = vecSliceMut(storeRefAsPtr<Pinned<Local>>(local)!.decls);
              let end: usize = 0;
              const declsEnd = decls.length;
              for (let idx = 0; idx < declsEnd; idx++) {
                const data = decls[idx].binding.data;
                if (data.kind === BKind.BIdentifier) {
                  const idPtr = data.value;
                  const idRef = storeRefAsPtr<Pinned<AstBIdentifier>>(idPtr)!.ref;
                  if (self.constValues.contains(idRef, refHash, refEq)) {
                    anyDeclInConstValues = true;
                    const symbol = self.symbols.room[refInnerIndex(idRef)];
                    if (symbol.useCountEstimate === 0) continue;
                  }
                }
                if (end < idx) decls[end] = decls[idx].copy();
                end++;
              }
              storeRefAsPtr<Pinned<Local>>(local)!.decls.truncate(end);
              if (anyDeclInConstValues) {
                if (end === 0) items[i] = items[i].toEmpty();
                // Skip declarations that are constants with zero usage
                continue;
              }
            }
            // Break after processing relevant statements
            break;
          }
        }
        break;
      }
    }
  }
  let isControlFlowDead: boolean = false;
  const output = pinned(roomy<Stmt>(stmts.length));
  const deadCodeElimination = self.options.features.deadCodeElimination;
  for (const stmt of stmts.all()) {
    if (isControlFlowDead && deadCodeElimination && !sideEffectsShouldKeepStmtInDeadControlFlow(stmt)) continue;
    // Inline single-use variable declarations where possible:
    //
    //   // Before
    //   let x = fn();
    //   return x.y();
    //
    //   // After
    //   return fn().y();
    //
    // The declaration must not be exported. We can't just check for the
    // "export" keyword because something might do "export {id};" later on.
    // Instead we just ignore all top-level declarations for now. That means
    // this optimization currently only applies in nested scopes.
    //
    // Ignore declarations if the scope is shadowed by a direct "eval" call.
    // The eval'd code may indirectly reference this symbol and the actual
    // use count may be greater than 1.
    if (!storeRefEq(self.currentScope, self.moduleScope) && !currentScope(self).containsDirectEval && !self.options.features.isLibrary) {
      // Keep inlining variables until a failure or until there are none left.
      // That handles cases like this:
      //
      //   // Before
      //   let x = fn();
      //   let y = x.prop;
      //   return y;
      //
      //   // After
      //   return fn().prop;
      //
      while (output.length > 0) {
        // Ignore "var" declarations since those have function-level scope and
        // we may not have visited all of their uses yet by this point. We
        // should have visited all the uses of "let" and "const" declarations
        // by now since they are scoped to this block which we just finished
        // visiting.
        const prevIdx = output.length - 1;
        const data = output.room[prevIdx].data;
        if (data.kind !== AstStmtDataKind.SLocal) break;
        const local = data.value;
        // "using" / "await using" declarations have disposal
        // side-effects on scope exit, so they must not be
        // removed by inlining their initializer into the use.
        if (
          vecLenU32(storeRefAsPtr<Pinned<Local>>(local)!.decls) === 0 ||
          storeRefAsPtr<Pinned<Local>>(local)!.kind === AstSKind.KVar ||
          kindIsUsing(storeRefAsPtr<Pinned<Local>>(local)!.kind) ||
          storeRefAsPtr<Pinned<Local>>(local)!.isExport
        )
          break;
        // The variable must be initialized, since we will be substituting
        // the value into the usage.
        const lastIdx = (vecLenU32(storeRefAsPtr<Pinned<Local>>(local)!.decls) - 1) >>> 0;
        const last = vecSliceMut(storeRefAsPtr<Pinned<Local>>(local)!.decls)[lastIdx];
        const replacement = last.value;
        if (replacement === null) break;
        // The binding must be an identifier that is only used once.
        // Ignore destructuring bindings since that's not the simple case.
        // Destructuring bindings could potentially execute side-effecting
        // code which would invalidate reordering.
        const lastData = last.binding.data;
        if (lastData.kind !== BKind.BIdentifier) break;
        const identPtr = lastData.value;
        const id = storeRefAsPtr<Pinned<AstBIdentifier>>(identPtr)!.ref;
        const symbol = self.symbols.room[refInnerIndex(id)];
        // Try to substitute the identifier with the initializer. This will
        // fail if something with side effects is in between the declaration
        // and the usage.
        if (symbol.useCountEstimate === 1 && substituteSingleUseSymbolInStmt(self, stmt, id, replacement)) {
          // `const ns = await import(x); return ns` — the single use just
          // moved into `replacement`; unless it was an accounted-for read
          // (`f(ns.a)`), the namespace escapes there.
          // Read as "more uses than accounted for" when finalizing.
          const holds =
            self.dynamicImportNamespaceLocals.containsKey(id, autoHashContextCtxHash_AstRef) &&
            (self.namespaceTrackedUses.get(id, autoHashContextCtxHash_AstRef, autoHashContextCtxEql_AstRef) ?? 0) === 0;
          if (holds) self.namespaceTrackedUses.insert_2(id, 0xffffffff, autoHashContextCtxEql_AstRef);
          if (vecLenU32(storeRefAsPtr<Pinned<Local>>(local)!.decls) === 1) {
            storeRefAsPtr<Pinned<Local>>(local)!.decls.length = 0;
            const newLen = output.length - 1;
            output.truncate(newLen);
            // Strip unnecessary statements if the control flow is dead here
            continue;
          }
          const n = storeRefAsPtr<Pinned<Local>>(local)!.decls.length - 1;
          storeRefAsPtr<Pinned<Local>>(local)!.decls.truncate(n);
          continue;
        }
        break;
      }
    }
    // don't merge super calls to ensure they are called before "this" is accessed
    if (stmt.isSuperCall()) {
      output.push(stmt);
      continue;
    }
    // The following calls to `joinWithComma` are only enabled during bundling. We do this
    // to avoid changing line numbers too much for source maps
    const data = stmt.data;
    switch (data.kind) {
      case AstStmtDataKind.SEmpty:
        continue;
      case AstStmtDataKind.SLocal: {
        const local = data.value;
        // Merge adjacent local statements
        if (output.length > 0) {
          const prevIdx = output.length - 1;
          const data = output.room[prevIdx].data;
          if (data.kind === AstStmtDataKind.SLocal) {
            const prevLocal = data.value;
            if (storeRefAsPtr<Pinned<Local>>(local)!.canMergeWith(storeRefAsPtr<Pinned<Local>>(prevLocal)!)) {
              const list = storeRefAsPtr<Pinned<Local>>(prevLocal)!.decls;
              for (const decl of vecSlice<Vec<Pinned<Decl>>, Pinned<Decl>>(storeRefAsPtr<Pinned<Local>>(local)!.decls)) {
                list.push(decl.copy());
              }
              continue;
            }
          }
        }
        break;
      }
      case AstStmtDataKind.SExpr: {
        const sExpr = data.value;
        // Merge adjacent expression statements
        if (output.length > 0) {
          const prevIdx = output.length - 1;
          const data = output.room[prevIdx].data;
          if (data.kind === AstStmtDataKind.SExpr) {
            const prevExpr = data.value;
            if (!output.room[prevIdx].isSuperCall() && self.options.runtimeMergeAdjacentExpressionStatements()) {
              const next =
                storeRefAsPtr<Pinned<SExpr>>(prevExpr)!.doesNotAffectTreeShaking &&
                storeRefAsPtr<Pinned<SExpr>>(sExpr)!.doesNotAffectTreeShaking;
              storeRefAsPtr<Pinned<SExpr>>(prevExpr)!.doesNotAffectTreeShaking = next;
              const nextJoinWithComma = storeRefAsPtr<Pinned<SExpr>>(prevExpr)!.value.joinWithComma(
                storeRefAsPtr<Pinned<SExpr>>(sExpr)!.value,
              );
              storeRefAsPtr<Pinned<SExpr>>(prevExpr)!.value = nextJoinWithComma;
              continue;
            }
          } else {
            const data = output.room[prevIdx].data;
            if (data.kind === AstStmtDataKind.SLocal) {
              const prevLocal = data.value;
              //
              // Input:
              //      var f;
              //      f = 123;
              // Output:
              //      var f = 123;
              //
              // This doesn't handle every case. Only the very simple one.
              const data2 = storeRefAsPtr<Pinned<SExpr>>(sExpr)!.value.data;
              if (data2.kind === AstExprDataKind.EBinary) {
                const binAssign = data2.value;
                if (
                  vecLenU32(storeRefAsPtr<Pinned<Local>>(prevLocal)!.decls) === 1 &&
                  storeRefAsPtr<Pinned<Binary>>(binAssign)!.op === Code.BinAssign &&
                  storeRefAsPtr<Pinned<Local>>(prevLocal)!.kind === AstSKind.KVar
                ) {
                  // we can only do this with var because var is hoisted
                  // the statement we are merging into may use the statement before its defined.
                  const data = storeRefAsPtr<Pinned<Binary>>(binAssign)!.left.data;
                  if (data.kind === AstExprDataKind.EIdentifier) {
                    const leftId = data.value;
                    // `prevLocal` is a `StoreRef` (Copy) so
                    // re-slicing here writes through to the arena slot.
                    const decl = vecSliceMut(storeRefAsPtr<Pinned<Local>>(prevLocal)!.decls)[0];
                    const declData = decl.binding.data;
                    if (declData.kind === BKind.BIdentifier) {
                      const bidPtr = declData.value;
                      const bidRef = storeRefAsPtr<Pinned<AstBIdentifier>>(bidPtr)!.ref;
                      if (refEql(bidRef, leftId) && decl.value === null) {
                        // If the value was assigned, we shouldn't merge it incase it was used in the current statement
                        // https://github.com/oven-sh/bun/issues/2948
                        // We don't have a more granular way to check symbol usage so this is the best we can do
                        decl.value = storeRefAsPtr<Pinned<Binary>>(binAssign)!.right;
                        ignoreUsage(self, leftId);
                        continue;
                      }
                    }
                  }
                }
              }
            }
          }
        }
        break;
      }
      case AstStmtDataKind.SSwitch: {
        const sSwitch = data.value;
        // Absorb a previous expression statement
        if (output.length > 0 && self.options.runtimeMergeAdjacentExpressionStatements()) {
          const prevIdx = output.length - 1;
          const prevStmt = output.room[prevIdx];
          const data = prevStmt.data;
          if (data.kind === AstStmtDataKind.SExpr) {
            const prevExpr = data.value;
            if (!prevStmt.isSuperCall()) {
              const next = storeRefAsPtr<Pinned<SExpr>>(prevExpr)!.value.joinWithComma(storeRefAsPtr<Pinned<Switch>>(sSwitch)!.test);
              storeRefAsPtr<Pinned<Switch>>(sSwitch)!.test = next;
              output.truncate(prevIdx);
            }
          }
        }
        break;
      }
      case AstStmtDataKind.SIf: {
        const sIf = data.value;
        // TODO: optimize jump
        // Absorb a previous expression statement
        if (output.length > 0 && self.options.runtimeMergeAdjacentExpressionStatements()) {
          const prevIdx = output.length - 1;
          const prevStmt = output.room[prevIdx];
          const data = prevStmt.data;
          if (data.kind === AstStmtDataKind.SExpr) {
            const prevExpr = data.value;
            if (!prevStmt.isSuperCall()) {
              const next = storeRefAsPtr<Pinned<SExpr>>(prevExpr)!.value.joinWithComma(storeRefAsPtr<Pinned<AstSIf>>(sIf)!.test);
              storeRefAsPtr<Pinned<AstSIf>>(sIf)!.test = next;
              output.truncate(prevIdx);
            }
          }
        }
        break;
      }
      case AstStmtDataKind.SReturn: {
        const ret = data.value;
        // Merge return statements with the previous expression statement
        if (
          output.length > 0 &&
          storeRefAsPtr<Pinned<Return>>(ret)!.value !== null &&
          self.options.runtimeMergeAdjacentExpressionStatements()
        ) {
          const prevIdx = output.length - 1;
          const prevStmt = output.room[prevIdx];
          const data = prevStmt.data;
          if (data.kind === AstStmtDataKind.SExpr) {
            const prevExpr = data.value;
            if (!prevStmt.isSuperCall()) {
              const next = storeRefAsPtr<Pinned<SExpr>>(prevExpr)!.value.joinWithComma(storeRefAsPtr<Pinned<Return>>(ret)!.value!);
              storeRefAsPtr<Pinned<Return>>(ret)!.value = next;
              output.room[prevIdx] = stmt;
              continue;
            }
          }
        }
        isControlFlowDead = true;
        break;
      }
      case AstStmtDataKind.SBreak:
      case AstStmtDataKind.SContinue:
        isControlFlowDead = true;
        break;
      case AstStmtDataKind.SThrow: {
        const sThrow = data.value;
        // Merge throw statements with the previous expression statement
        if (output.length > 0 && self.options.runtimeMergeAdjacentExpressionStatements()) {
          const prevIdx = output.length - 1;
          const prevStmt = output.room[prevIdx];
          const data = prevStmt.data;
          if (data.kind === AstStmtDataKind.SExpr) {
            const prevExpr = data.value;
            if (!prevStmt.isSuperCall()) {
              const next = pS(
                self,
                pinned(new Throw(storeRefAsPtr<Pinned<SExpr>>(prevExpr)!.value.joinWithComma(storeRefAsPtr<Pinned<Throw>>(sThrow)!.value))),
                stmt.loc,
              );
              output.room[prevIdx] = next;
              continue;
            }
          }
        }
        isControlFlowDead = true;
        break;
      }
    }
    output.push(stmt);
  }
  // stmts.deinit(); — Drop handles freeing the old buffer (BumpVec is arena-backed).
  stmts.become(output);
}

function eIf<TYPESCRIPT extends boolean>(p: P<TYPESCRIPT, false>, e: Ref<Expr>, usedAs: UsedAs): void {
  const e_ = dataEIf(e.value.data)!;
  const prevInBranch = p.inBranchCondition;
  p.inBranchCondition = true;
  const if_ = storeRefAsPtr<Pinned<AstEIf>>(e_)!;
  const ref = new Ref<Expr>(if_.test);
  visitExpr(p, ref);
  if_.test = ref.value;
  p.inBranchCondition = prevInBranch;
  ignoreNamespaceLocalTestUse(p, storeRefAsPtr<Pinned<AstEIf>>(e_)!.test);
  const next = sideEffectsSimplifyBoolean_38(p, storeRefAsPtr<Pinned<AstEIf>>(e_)!.test);
  storeRefAsPtr<Pinned<AstEIf>>(e_)!.test = next;
  const sideEffects = sideEffectsToBoolean(p, storeRefAsPtr<Pinned<AstEIf>>(e_)!.test.data);
  if (sideEffects === null) {
    const if3 = storeRefAsPtr<Pinned<AstEIf>>(e_)!;
    const ref = new Ref<Expr>(if3.yes);
    visitExpr(p, ref);
    if3.yes = ref.value;
    const if4 = storeRefAsPtr<Pinned<AstEIf>>(e_)!;
    const ref2 = new Ref<Expr>(if4.no);
    visitExpr(p, ref2);
    if4.no = ref2.value;
    return;
  }
  // Mark the control flow as dead if the branch is never taken
  if (sideEffects.value) {
    // "true ? live : dead"
    const if3 = storeRefAsPtr<Pinned<AstEIf>>(e_)!;
    const ref = new Ref<Expr>(if3.yes);
    visitExpr(p, ref);
    if3.yes = ref.value;
    const old = p.isControlFlowDead;
    p.isControlFlowDead = true;
    const if4 = storeRefAsPtr<Pinned<AstEIf>>(e_)!;
    const ref2 = new Ref<Expr>(if4.no);
    visitExpr(p, ref2);
    if4.no = ref2.value;
    p.isControlFlowDead = old;
    if (sideEffects.sideEffects === SideEffects.CouldHaveSideEffects) {
      const unusedExpr = sideEffectsSimplifyUnusedExpr(p, storeRefAsPtr<Pinned<AstEIf>>(e_)!.test);
      e.value = (unusedExpr ?? newExpr(p, new Missing(), storeRefAsPtr<Pinned<AstEIf>>(e_)!.test.loc, ownIntoDataStore)).joinWithComma(
        storeRefAsPtr<Pinned<AstEIf>>(e_)!.yes,
      );
      return;
    }
    // "(1 ? fn : 2)()" => "fn()"
    // "(1 ? this.fn : 2)" => "this.fn"
    // "(1 ? this.fn : 2)()" => "(0, this.fn)()"
    if (usedAs === UsedAs.CallTarget && storeRefAsPtr<Pinned<AstEIf>>(e_)!.yes.hasValueForThisInCall()) {
      e.value = newExpr(p, newNumber(0), storeRefAsPtr<Pinned<AstEIf>>(e_)!.test.loc, numberIntoDataStore).joinWithComma(
        storeRefAsPtr<Pinned<AstEIf>>(e_)!.yes,
      );
      return;
    }
    e.value = storeRefAsPtr<Pinned<AstEIf>>(e_)!.yes;
    return;
  }
  // "false ? dead : live"
  const old = p.isControlFlowDead;
  p.isControlFlowDead = true;
  const if3 = storeRefAsPtr<Pinned<AstEIf>>(e_)!;
  const ref2 = new Ref<Expr>(if3.yes);
  visitExpr(p, ref2);
  if3.yes = ref2.value;
  p.isControlFlowDead = old;
  const if4 = storeRefAsPtr<Pinned<AstEIf>>(e_)!;
  const ref3 = new Ref<Expr>(if4.no);
  visitExpr(p, ref3);
  if4.no = ref3.value;
  // "(a, false) ? b : c" => "a, c"
  if (sideEffects.sideEffects === SideEffects.CouldHaveSideEffects) {
    const unusedExpr = sideEffectsSimplifyUnusedExpr(p, storeRefAsPtr<Pinned<AstEIf>>(e_)!.test);
    e.value = (unusedExpr ?? newExpr(p, new Missing(), storeRefAsPtr<Pinned<AstEIf>>(e_)!.test.loc, ownIntoDataStore)).joinWithComma(
      storeRefAsPtr<Pinned<AstEIf>>(e_)!.no,
    );
    return;
  }
  // "(1 ? fn : 2)()" => "fn()"
  // "(1 ? this.fn : 2)" => "this.fn"
  // "(1 ? this.fn : 2)()" => "(0, this.fn)()"
  if (usedAs === UsedAs.CallTarget && storeRefAsPtr<Pinned<AstEIf>>(e_)!.no.hasValueForThisInCall()) {
    e.value = newExpr(p, newNumber(0), storeRefAsPtr<Pinned<AstEIf>>(e_)!.test.loc, numberIntoDataStore).joinWithComma(
      storeRefAsPtr<Pinned<AstEIf>>(e_)!.no,
    );
    return;
  }
  e.value = storeRefAsPtr<Pinned<AstEIf>>(e_)!.no;
}

function eArray<TYPESCRIPT extends boolean>(p: P<TYPESCRIPT, false>, e: Ref<Expr>, usedAs: UsedAs): void {
  "use noinline";
  const e_ = dataEArray(e.value.data)!;
  if (usedAsIsAssigned(usedAs)) maybeCommaSpreadError(p, storeRefAsPtr<EArray>(e_)!.commaAfterSpread);
  const items = vecSliceMut(storeRefAsPtr<EArray>(e_)!.items);
  let spreadItemCount: usize = 0;
  for (let i = 0; i < items.length; i++) {
    switch (items[i].data.kind) {
      case AstExprDataKind.EMissing:
        break;
      case AstExprDataKind.ESpread: {
        const spread = storeRefAsPtr<Pinned<Spread>>(getValueOfData_16(items[i].data))!;
        const ref = new Ref<Expr>(spread.value);
        visitExprAs(p, ref, usedAsOfItem(usedAs));
        spread.value = ref.value;
        const data = storeRefAsPtr<Pinned<Spread>>(getValueOfData_16(items[i].data))!.value.data;
        const x: usize = data.kind === AstExprDataKind.EArray ? vecLenU32(storeRefAsPtr<EArray>(data.value)!.items) : 0;
        spreadItemCount += x;
        break;
      }
      case AstExprDataKind.EBinary:
        if (usedAsIsAssigned(usedAs) && storeRefAsPtr<Pinned<Binary>>(getValueOfData_5(items[i].data))!.op === Code.BinAssign) {
          const wasAnonymousNamedExpr = storeRefAsPtr<Pinned<Binary>>(getValueOfData_5(items[i].data))!.right.isAnonymousNamed();
          // Propagate name for anonymous decorated class expressions
          const holds =
            wasAnonymousNamedExpr &&
            storeRefAsPtr<Pinned<Binary>>(getValueOfData_5(items[i].data))!.right.data.kind === AstExprDataKind.EClass;
          const holds2 =
            holds &&
            storeRefAsPtr<Pinned<Class>>(dataEClass(storeRefAsPtr<Pinned<Binary>>(getValueOfData_5(items[i].data))!.right.data)!)!
              .shouldLowerStandardDecorators &&
            dataTag(storeRefAsPtr<Pinned<Binary>>(getValueOfData_5(items[i].data))!.left.data) === Tag.EIdentifier;
          if (holds2)
            p.decoratorClassName = loadNameFromRef(
              p,
              dataEIdentifier(storeRefAsPtr<Pinned<Binary>>(getValueOfData_5(items[i].data))!.left.data)!,
            );
          const binary = storeRefAsPtr<Pinned<Binary>>(getValueOfData_5(items[i].data))!;
          const ref = new Ref<Expr>(binary.left);
          visitExprAs(p, ref, UsedAs.AssignTarget);
          binary.left = ref.value;
          const binary2 = storeRefAsPtr<Pinned<Binary>>(getValueOfData_5(items[i].data))!;
          const ref2 = new Ref<Expr>(binary2.right);
          visitExpr(p, ref2);
          binary2.right = ref2.value;
          p.decoratorClassName = null;
          if (dataTag(storeRefAsPtr<Pinned<Binary>>(getValueOfData_5(items[i].data))!.left.data) === Tag.EIdentifier) {
            const name =
              p.symbols.room[refInnerIndex(dataEIdentifier(storeRefAsPtr<Pinned<Binary>>(getValueOfData_5(items[i].data))!.left.data)!)]
                .originalName;
            const next = maybeKeepExprSymbolName(
              p,
              storeRefAsPtr<Pinned<Binary>>(getValueOfData_5(items[i].data))!.right,
              name,
              wasAnonymousNamedExpr,
            );
            storeRefAsPtr<Pinned<Binary>>(getValueOfData_5(items[i].data))!.right = next;
          }
        } else {
          const ref = new Ref<Expr>(items[i]);
          visitExprAs(p, ref, usedAsOfItem(usedAs));
          items[i] = ref.value;
        }
        break;
      default: {
        const ref = new Ref<Expr>(items[i]);
        visitExprAs(p, ref, usedAsOfItem(usedAs));
        items[i] = ref.value;
      }
    }
  }
  // "[1, ...[2, 3], 4]" => "[1, 2, 3, 4]"
  if (p.options.features.minifySyntax && spreadItemCount > 0 && !usedAsIsAssigned(usedAs)) {
    const items = pinned(storeRefAsPtr<EArray>(e_)!.inlineSpreadOfArrayLiterals(spreadItemCount));
    storeRefAsPtr<EArray>(e_)!.items.become(items);
  }
}

function eObject<TYPESCRIPT extends boolean>(p: P<TYPESCRIPT, false>, e: Ref<Expr>, usedAs: UsedAs): void {
  "use noinline";
  const e_ = dataEObject(e.value.data)!;
  if (usedAsIsAssigned(usedAs)) maybeCommaSpreadError(p, storeRefAsPtr<EObject>(e_)!.commaAfterSpread);
  let hasSpread: boolean = false;
  let hasProto: boolean = false;
  for (const property of vecSliceMut(storeRefAsPtr<EObject>(e_)!.properties)) {
    if (property.kind !== PropertyKind.Spread) {
      const propertyKey = property.key;
      let expr: Aim<Expr>;
      if (propertyKey !== null) {
        expr = new ToPlace<Expr>(
          () => propertyKey,
          expr2 => {
            property.key = expr2;
          },
        );
      } else {
        unreachable();
      }
      const ref = new Ref<Expr>(aimed(expr));
      visitExpr(p, ref);
      aim<Expr>(expr, ref.value);
      const key = property.key!;
      // Forbid duplicate "__proto__" properties according to the specification
      if (
        (property.flags & (1 << AstProperty.IsComputed)) === 0 &&
        (property.flags & (1 << AstProperty.WasShorthand)) === 0 &&
        (property.flags & (1 << AstProperty.IsMethod)) === 0 &&
        !usedAsIsAssigned(usedAs) &&
        dataIsStringValue(key.data) &&
        storeRefAsPtr<Pinned<EString>>(dataEString(key.data)!)!.eqlComptime(letters("__proto__"))
      ) {
        if (hasProto) {
          const r = rangeOfIdentifier(p.source, key.loc);
          pLog(p).addRangeError(p.source, r, CANNOT_SPECIFY_THE);
        }
        hasProto = true;
      }
    } else {
      hasSpread = true;
    }
    // Extract the initializer for expressions like "({ a: b = c } = d)"
    if (usedAsIsAssigned(usedAs) && property.initializer === null && property.value !== null) {
      const data = property.value.data;
      if (data.kind === AstExprDataKind.EBinary) {
        const bin = data.value;
        if (storeRefAsPtr<Pinned<Binary>>(bin)!.op === Code.BinAssign) {
          property.initializer = storeRefAsPtr<Pinned<Binary>>(bin)!.right;
          property.value = storeRefAsPtr<Pinned<Binary>>(bin)!.left;
        }
      }
    }
    if (property.value !== null) {
      // Propagate name from property key for decorated anonymous class expressions
      // e.g., { Foo: @dec class {} } should give the class .name = "Foo"
      const holds = !usedAsIsAssigned(usedAs) && property.value.data.kind === AstExprDataKind.EClass;
      if (
        holds &&
        storeRefAsPtr<Pinned<Class>>(dataEClass(property.value.data)!)!.shouldLowerStandardDecorators &&
        storeRefAsPtr<Pinned<Class>>(dataEClass(property.value.data)!)!.className === null
      ) {
        const key = property.key;
        if (key !== null) {
          if (key.data.kind === AstExprDataKind.EString) {
            const keyStr = dataEString(key.data)!;
            // While E.rs has duplicate impls (E0034), reach the bytes directly
            // — class-name keys are parser-produced (UTF-8, no rope).
            p.decoratorClassName = !storeRefAsPtr<Pinned<EString>>(keyStr)!.isUtf16 ? storeRefAsPtr<Pinned<EString>>(keyStr)!.data : null;
          }
        }
      }
      const ref = new Ref<Expr>(property.value);
      visitExprAs(p, ref, usedAsOfItem(usedAs));
      property.value = ref.value;
      p.decoratorClassName = null as Bytes | null;
    }
    if (property.initializer !== null) {
      const wasAnonymousNamedExpr = property.initializer.isAnonymousNamed();
      const holds = wasAnonymousNamedExpr && property.initializer.data.kind === AstExprDataKind.EClass;
      if (holds && storeRefAsPtr<Pinned<Class>>(dataEClass(property.initializer.data)!)!.shouldLowerStandardDecorators) {
        const val = property.value;
        if (val !== null) {
          if (dataTag(val.data) === Tag.EIdentifier) p.decoratorClassName = loadNameFromRef(p, dataEIdentifier(val.data)!);
        }
      }
      const initializer: Expr | null = property.initializer;
      if (initializer === null) unreachable();
      const ref = new Ref<Expr>(initializer);
      visitExpr(p, ref);
      property.initializer = ref.value;
      p.decoratorClassName = null;
      const val = property.value;
      if (val !== null) {
        if (dataTag(val.data) === Tag.EIdentifier) {
          const name = p.symbols.room[refInnerIndex(dataEIdentifier(val.data)!)].originalName;
          property.initializer = maybeKeepExprSymbolName(p, property.initializer, name, wasAnonymousNamedExpr);
        }
      }
    }
  }
}

function eImport<TYPESCRIPT extends boolean>(p: P<TYPESCRIPT, false>, e: Ref<Expr>): void {
  "use noinline";
  const e_ = dataEImport(e.value.data)!;
  // We want to forcefully fold constants inside of imports
  // even when minification is disabled, so that if we have an
  // import based on a string template, it does not cause a
  // bundle error. This is especially relevant for bundling NAPI
  // modules with 'bun build --compile':
  //
  // const binding = await import(`./${process.platform}-${process.arch}.node`);
  //
  // Restored manually before each return.
  p.shouldFoldTypescriptConstantExpressions = true;
  const import_ = storeRefAsPtr<Pinned<Import>>(e_)!;
  const ref = new Ref<Expr>(import_.expr);
  visitExpr(p, ref);
  import_.expr = ref.value;
  const import2 = storeRefAsPtr<Pinned<Import>>(e_)!;
  const ref2 = new Ref<Expr>(import2.options);
  visitExpr(p, ref2);
  import2.options = ref2.value;
  // Already transposed (this is a re-visit, e.g. after the minifier
  // substituted the expression into a later use): the import record and
  // its namespace tracking stand; transposing again would mint a second
  // record for the same call.
  if (storeRefAsPtr<Pinned<Import>>(e_)!.importRecordIndex !== 0xffffffff) {
    p.shouldFoldTypescriptConstantExpressions = true;
    return;
  }
  // Import transposition is able to duplicate the options structure, so
  // only perform it if the expression is side effect free.
  //
  // TODO: make this more like esbuild by emitting warnings that explain
  // why this import was not analyzed. (see esbuild 'unsupported-dynamic-import')
  if (exprCanBeRemovedIfUnused(p, storeRefAsPtr<Pinned<Import>>(e_)!.options)) {
    const awaitTarget = p.awaitTarget;
    const isAwaitTarget =
      awaitTarget !== null &&
      awaitTarget.kind === AstExprDataKind.EImport &&
      storeRefAsPtr<Pinned<Import>>(e_)! === storeRefAsPtr<Pinned<Import>>(awaitTarget.value)!;
    const isThenCatchTarget =
      p.thenCatchChain.hasCatch &&
      holdsFor(
        p.thenCatchChain.nextTarget,
        nextTarget =>
          nextTarget.kind === AstExprDataKind.EImport &&
          storeRefAsPtr<Pinned<Import>>(e_)! === storeRefAsPtr<Pinned<Import>>(nextTarget.value)!,
      );
    const importOptions = storeRefAsPtr<Pinned<Import>>(e_)!.options;
    const loc = e.value.loc;
    const importLoader = storeRefAsPtr<Pinned<Import>>(e_)!.importRecordLoader();
    const state = pinned(
      new TransposeState(
        isAwaitTarget,
        isThenCatchTarget,
        /* isRequireImmediatelyAssignedToDecl */ false,
        loc,
        importLoader,
        importOptions,
      ),
    );
    p.shouldFoldTypescriptConstantExpressions = true;
    const transposed = maybeTransposeIfImport(p, storeRefAsPtr<Pinned<Import>>(e_)!.expr, state);
    if (transposed !== null) e.value = transposed as Expr;
    return;
  }
  p.shouldFoldTypescriptConstantExpressions = true;
}

function eCall<TYPESCRIPT extends boolean>(p: P<TYPESCRIPT, false>, e: Ref<Expr>, usedAs: UsedAs): void {
  const expr = e.value;
  const e_ = dataECall(expr.data)!;
  const importMetaGlob =
    p.hasImportMeta && isImportMetaGlobCall(p, storeRefAsPtr<Pinned<Call>>(e_)!)
      ? readImportMetaGlobCall(p, storeRefAsPtr<Pinned<Call>>(e_)!, expr.loc)
      : null;
  p.calledBinary = dataEBinary(storeRefAsPtr<Pinned<Call>>(e_)!.target.data);
  const nextTarget = storeRefAsPtr<Pinned<Call>>(e_)!.target.data;
  const hasMultipleArgs = vecLenU32(storeRefAsPtr<Pinned<Call>>(e_)!.args) >= 2;
  const nextTarget2 = p.thenCatchChain.nextTarget;
  const x =
    nextTarget2.kind === AstExprDataKind.ECall && storeRefAsPtr<Pinned<Call>>(e_)! === storeRefAsPtr<Pinned<Call>>(nextTarget2.value)!;
  p.thenCatchChain = new ThenCatchChain(nextTarget, hasMultipleArgs, x && p.thenCatchChain.hasCatch);
  if (p.options.features.listsLoads) {
    const functionCalled = functionCalledInPlace(storeRefAsPtr<Pinned<Call>>(e_)!);
    p.whileLoading.called = functionCalled !== null ? functionCalled[0] : null;
  }
  const targetWasIdentifierBeforeVisit = storeRefAsPtr<Pinned<Call>>(e_)!.target.data.kind === AstExprDataKind.EIdentifier;
  const call = storeRefAsPtr<Pinned<Call>>(e_)!;
  const ref = new Ref<Expr>(call.target);
  visitCallee(p, ref, UsedAs.CallTarget);
  call.target = ref.value;
  // Copy the call side effect flag over if this is a known target
  // copy the small inline payloads out first so the `match &e_.target.data`
  // borrow doesn't overlap the `e_.can_be_unwrapped_if_unused = …` write below.
  const data = storeRefAsPtr<Pinned<Call>>(e_)!.target.data;
  if (data.kind === AstExprDataKind.EIdentifier) {
    const ident = data.value;
    if (identifierCallCanBeUnwrappedIfUnused(ident) && storeRefAsPtr<Pinned<Call>>(e_)!.canBeUnwrappedIfUnused === CallUnwrap.Never)
      storeRefAsPtr<Pinned<Call>>(e_)!.canBeUnwrappedIfUnused = CallUnwrap.IfUnused as CallUnwrap;
    // Detect if this is a direct eval. Note that "(1 ? eval : 0)(x)" will
    // become "eval(x)" after we visit the target due to dead code elimination,
    // but that doesn't mean it should become a direct eval.
    //
    // Note that "eval?.(x)" is considered an indirect eval. There was debate
    // about this after everyone implemented it as a direct eval, but the
    // language committee said it was indirect and everyone had to change it:
    // https://github.com/tc39/ecma262/issues/2062.
    // TODO: Log a build note for this like esbuild does
    if (
      storeRefAsPtr<Pinned<Call>>(e_)!.optionalChain === null &&
      targetWasIdentifierBeforeVisit &&
      isText(p.symbols.room[refInnerIndex(ident)].originalName, "eval")
    ) {
      storeRefAsPtr<Pinned<Call>>(e_)!.kind = CallKind.DirectEval as CallKind;
      // Pessimistically assume that if this looks like a CommonJS module
      // (e.g. no "export" keywords), a direct call to "eval" means that
      // code could potentially access "module" or "exports".
      if (p.options.bundle && !p.isFileConsideredToHaveEsmExports) {
        recordUsage(p, p.moduleRef);
        recordUsage(p, p.exportsRef);
      }
      // Walk `Scope.parent` (`Option<StoreRef<Scope>>`) via the safe
      // arena back-pointer.
      let scopeIter: Pinned<Scope> | null = p.currentScope;
      for (;;) {
        if (scopeIter === null) break;
        storeRefAsPtr<Pinned<Scope>>(scopeIter)!.containsDirectEval = true;
        scopeIter = storeRefAsPtr<Pinned<Scope>>(scopeIter)!.parent;
      }
    }
  } else if (data.kind === AstExprDataKind.EDot) {
    const dot = data.value;
    if (
      storeRefAsPtr<Pinned<Dot>>(dot)!.callCanBeUnwrappedIfUnused !== CallUnwrap.Never &&
      storeRefAsPtr<Pinned<Call>>(e_)!.canBeUnwrappedIfUnused === CallUnwrap.Never
    ) {
      const next = storeRefAsPtr<Pinned<Dot>>(dot)!.callCanBeUnwrappedIfUnused;
      storeRefAsPtr<Pinned<Call>>(e_)!.canBeUnwrappedIfUnused = next;
    }
  }
  // `Promise.all([import("a"), …]).then(([{x}, ns]) => …)`
  if (p.options.bundle) {
    const data = storeRefAsPtr<Pinned<Call>>(e_)!.target.data;
    if (data.kind === AstExprDataKind.EDot) {
      const dot = data.value;
      if (!(!isText(storeRefAsPtr<Pinned<Dot>>(dot)!.name, "then") || storeRefAsPtr<Pinned<Dot>>(dot)!.optionalChain !== null)) {
        const data = storeRefAsPtr<Pinned<Dot>>(dot)!.target.data;
        if (data.kind === AstExprDataKind.ECall) {
          const inner = data.value;
          const items = promiseAllImportItems(p, storeRefAsPtr<Pinned<Call>>(inner)!);
          if (items !== null) {
            const args = vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<Pinned<Call>>(e_)!.args);
            if (!(args.length === 0 || args.length > 2)) {
              const data = args[0].data;
              if (data.kind === AstExprDataKind.EArrow) {
                const arrow = data.value;
                if (!storeRefAsPtr<Pinned<Arrow>>(arrow)!.hasRestArg) {
                  const fnArgs = storeRefAsPtr<Pinned<Arrow>>(arrow)!.args;
                  if (fnArgs.length === 0) {
                    for (const item of vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<EArray>(items)!.items)) {
                      const data = item.data;
                      if (data.kind === AstExprDataKind.EImport) {
                        const im = data.value;
                        if (refIsValid(storeRefAsPtr<Pinned<Import>>(im)!.namespaceRef))
                          noteTrackedNamespaceUse(p, storeRefAsPtr<Pinned<Import>>(im)!.namespaceRef);
                      }
                    }
                  } else {
                    const first = fnArgs[0];
                    if (first.default_ === null) {
                      const data = first.binding.data;
                      if (data.kind === BKind.BArray) {
                        const pattern = data.value;
                        trackPromiseAllDestructure(p, items, storeRefAsPtr<Pinned<BArray>>(pattern)!);
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
  // `import("str").then(<fn>)` — record which exports the callback
  // observes so the linker can drop the rest. The call is left as written.
  if (p.options.bundle) {
    const data = storeRefAsPtr<Pinned<Call>>(e_)!.target.data;
    if (data.kind === AstExprDataKind.EDot) {
      const dot = data.value;
      if (isText(storeRefAsPtr<Pinned<Dot>>(dot)!.name, "then")) {
        const data = storeRefAsPtr<Pinned<Dot>>(dot)!.target.data;
        if (data.kind === AstExprDataKind.EImport) {
          const im = data.value;
          if (refIsValid(storeRefAsPtr<Pinned<Import>>(im)!.namespaceRef)) {
            const args = vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<Pinned<Call>>(e_)!.args);
            if (!(args.length === 0 || args.length > 2)) {
              // Only arrows are safe: a `function(m){…}` body can reach the
              // namespace via `arguments[0]` without ever referencing `m`.
              const data = args[0].data;
              if (data.kind === AstExprDataKind.EArrow) {
                const arrow = data.value;
                // `(...ns) => …` binds `ns` to `[namespace]`, not the namespace.
                if (!storeRefAsPtr<Pinned<Arrow>>(arrow)!.hasRestArg) {
                  const all = storeRefAsPtr<Pinned<Arrow>>(arrow)!.args;
                  if (all.length === 0) {
                    // `.then(() => …)` — no exports observed.
                    noteTrackedNamespaceUse(p, storeRefAsPtr<Pinned<Import>>(im)!.namespaceRef);
                  } else {
                    const firstParam = all[0];
                    if (firstParam.default_ === null) {
                      const data = firstParam.binding.data;
                      if (data.kind === BKind.BObject) {
                        const obj = data.value;
                        if (
                          tryTrackDynamicImportDestructure(
                            p,
                            storeRefAsPtr<Pinned<Import>>(im)!.namespaceRef,
                            [storeRefAsPtr<Pinned<Import>>(im)!.importRecordIndex],
                            storeRefAsPtr<Pinned<BObject>>(obj)!.getProperties(),
                            false,
                          ) !== null
                        ) {
                          noteTrackedNamespaceUse(p, storeRefAsPtr<Pinned<Import>>(im)!.namespaceRef);
                          noteDestructuredLocals(p, storeRefAsPtr<Pinned<BObject>>(obj)!.getProperties());
                        }
                      } else if (data.kind === BKind.BIdentifier) {
                        // The body is visited *after* this block so the
                        // registration is observed there.
                        registerDynamicImportNamespaceLocal(
                          p,
                          storeRefAsPtr<Pinned<AstBIdentifier>>(data.value)!.ref,
                          firstParam.binding.loc,
                          storeRefAsPtr<Pinned<Import>>(im)!.importRecordIndex,
                        );
                        noteTrackedNamespaceUse(p, storeRefAsPtr<Pinned<Import>>(im)!.namespaceRef);
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
  const data2 = storeRefAsPtr<Pinned<Call>>(e_)!.target.data;
  let possibleMacroRef: AstRef | null;
  if (data2.kind === AstExprDataKind.EImportIdentifier) {
    possibleMacroRef = data2.value;
  } else if (data2.kind === AstExprDataKind.EDot) {
    const dot = data2.value;
    const data = storeRefAsPtr<Pinned<Dot>>(dot)!.target.data;
    if (data.kind === AstExprDataKind.EIdentifier) possibleMacroRef = data.value;
    else possibleMacroRef = null;
  } else {
    possibleMacroRef = null;
  }
  const isMacroRef = possibleMacroRef !== null && p.macro_.refs.containsKey(possibleMacroRef, refHash, refEq);
  const oldCe = p.options.ignoreDceAnnotations;
  // Restored manually below.
  const oldShouldFoldTypescriptConstantExpressions = p.shouldFoldTypescriptConstantExpressions;
  const oldIsControlFlowDead = p.isControlFlowDead;
  // We want to forcefully fold constants inside of
  // certain calls even when minification is disabled, so
  // that if we have an import based on a string template,
  // it does not cause a bundle error. This is relevant for
  // macros, as they require constant known values, but also
  // for `require` and `require.resolve`, as they go through
  // the module resolver.
  const holds = isMacroRef || storeRefAsPtr<Pinned<Call>>(e_)!.target.data.kind === AstExprDataKind.ERequireCallTarget;
  if (holds || storeRefAsPtr<Pinned<Call>>(e_)!.target.data.kind === AstExprDataKind.ERequireResolveCallTarget) {
    p.options.ignoreDceAnnotations = true;
    p.shouldFoldTypescriptConstantExpressions = true;
  }
  // When a value is targeted by `--drop`, it will be removed.
  // The HMR APIs in `import.meta.hot` are implicitly dropped when HMR is disabled.
  let methodCallShouldBeReplacedWithUndefined = p.methodCallMustBeReplacedWithUndefined;
  if (methodCallShouldBeReplacedWithUndefined) {
    p.methodCallMustBeReplacedWithUndefined = false;
    const data = storeRefAsPtr<Pinned<Call>>(e_)!.target.data;
    if (data.kind === AstExprDataKind.EIndex || data.kind === AstExprDataKind.EDot || data.kind === AstExprDataKind.EIdentifier) {
      // If we're removing this call, don't count any arguments as symbol uses
      // Special case from `import.meta.hot.*` functions.
      p.isControlFlowDead = true;
    } else if (data.kind === AstExprDataKind.EUndefined) {
      p.isControlFlowDead = true;
    } else {
      methodCallShouldBeReplacedWithUndefined = false;
    }
  }
  const visitedArgs = bitOf(p.options.features.injectJestGlobals && visitImportInMockPath(p, storeRefAsPtr<Pinned<Call>>(e_)!));
  let argUsedAs: UsedAs =
    p.hasImportMeta && isObjectKeysCall(p.symbols.all(), storeRefAsPtr<Pinned<Call>>(e_)!) ? UsedAs.ObjectKeysArgument : UsedAs.Value;
  // Upstream only checks a function's immediate parent call, so the `fn` in `memo(forwardRef(fn))` counts too.
  if (p.reactCompiler !== null && reactCompilerCandidateExpr(p, expr) === true) p.reactCompilerInReactHoc = true;
  const all = vecSliceMut(storeRefAsPtr<Pinned<Call>>(e_)!.args);
  for (let i = visitedArgs; i < all.length; i++) {
    const ref = new Ref<Expr>(all[i]);
    visitExprAs(p, ref, argUsedAs);
    all[i] = ref.value;
    argUsedAs = UsedAs.Value;
    p.reactCompilerCandidateName = null;
    p.reactCompilerInReactHoc = false;
  }
  // Restore saved state.
  p.options.ignoreDceAnnotations = oldCe;
  p.shouldFoldTypescriptConstantExpressions = oldShouldFoldTypescriptConstantExpressions;
  if (methodCallShouldBeReplacedWithUndefined) {
    p.isControlFlowDead = oldIsControlFlowDead;
    e.value = new Expr(expr.loc, { kind: AstExprDataKind.EUndefined, value: new Undefined() });
    return;
  }
  if (importMetaGlob !== null) {
    expandImportMetaGlob(p, e, importMetaGlob, usedAs === UsedAs.ObjectKeysArgument);
    return;
  }
  // Handle `feature("FLAG_NAME")` calls from `import { feature } from "bun:bundle"`
  // Check if the bundler_feature_flag_ref is set before calling the function
  // to avoid stack memory usage from copying values back and forth.
  if (refIsValid(p.bundlerFeatureFlagRef)) {
    const result = maybeReplaceBundlerFeatureCall(p, storeRefAsPtr<Pinned<Call>>(e_)!, expr.loc);
    if (result !== null) {
      e.value = result;
      return;
    }
  }
  if (storeRefAsPtr<Pinned<Call>>(e_)!.target.data.kind === AstExprDataKind.ERequireCallTarget) {
    storeRefAsPtr<Pinned<Call>>(e_)!.canBeUnwrappedIfUnused = CallUnwrap.Never as CallUnwrap;
    // Heuristic: omit warnings inside try/catch blocks because presumably
    // the try/catch statement is there to handle the potential run-time
    // error from the unbundled require() call failing.
    if (vecLenU32(storeRefAsPtr<Pinned<Call>>(e_)!.args) === 1) {
      const first = vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<Pinned<Call>>(e_)!.args)[0];
      const state = pinned(
        new TransposeState(
          /* isAwaitTarget */ false,
          /* isThenCatchTarget */ false,
          /* isRequireImmediatelyAssignedToDecl */ usedAsIsInitializer(usedAs) && first.data.kind === AstExprDataKind.EString,
          expr.loc,
          /* importLoader */ null,
          /* importOptions */ EXPR_EMPTY,
        ),
      );
      const data = first.data;
      if (data.kind === AstExprDataKind.EString) {
        // require(FOO) => require(FOO)
        e.value = transposeRequire(p, first, state);
        return;
      }
      if (data.kind === AstExprDataKind.EIf) {
        // require(FOO  ? '123' : '456') => FOO ? require('123') : require('456')
        // This makes static analysis later easier
        const transposed = maybeTransposeIfRequire(p, first, state);
        if (transposed !== null) e.value = transposed;
        return;
      }
    }
    // Ignore calls to require() if the control flow is provably
    // dead here. We don't want to spend time scanning the required files
    // if they will never be used.
    if (p.isControlFlowDead) {
      e.value = newExpr(p, new Null(), expr.loc, ownIntoDataStore);
      return;
    }
    if (p.options.warnAboutUnbundledModules) {
      const r = rangeOfIdentifier(p.source, storeRefAsPtr<Pinned<Call>>(e_)!.target.loc);
      pLog(p).addRangeDebug(p.source, r, THIS_CALL_TO);
    }
    if (vecLenU32(storeRefAsPtr<Pinned<Call>>(e_)!.args) >= 1) {
      unfailing(
        () =>
          checkDynamicSpecifier(
            p,
            vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<Pinned<Call>>(e_)!.args)[0],
            storeRefAsPtr<Pinned<Call>>(e_)!.target.loc,
            "require()",
          ),
        ThrownJsParserErrorError,
      );
    }
    if (p.options.features.allowRuntime) recordUsageOfRuntimeRequire(p);
    return;
  }
  if (storeRefAsPtr<Pinned<Call>>(e_)!.target.data.kind === AstExprDataKind.ERequireResolveCallTarget) {
    // Ignore calls to require.resolve() if the control flow is provably
    // dead here. We don't want to spend time scanning the required files
    // if they will never be used.
    if (p.isControlFlowDead) {
      e.value = newExpr(p, new Null(), expr.loc, ownIntoDataStore);
      return;
    }
    if (vecLenU32(storeRefAsPtr<Pinned<Call>>(e_)!.args) === 1) {
      const first = vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<Pinned<Call>>(e_)!.args)[0];
      const data = first.data;
      if (data.kind === AstExprDataKind.EString) {
        // require.resolve(FOO) => require.resolve(FOO)
        // (this will register dependencies)
        e.value = transposeRequireResolveKnownString(p, first, expr.loc);
        return;
      }
      if (data.kind === AstExprDataKind.EIf) {
        // require.resolve(FOO  ? '123' : '456')
        //  =>
        // FOO ? require.resolve('123') : require.resolve('456')
        // This makes static analysis later easier
        const transposed = maybeTransposeIfRequireResolve(p, first, storeRefAsPtr<Pinned<Call>>(e_)!.target);
        if (transposed !== null) e.value = transposed;
        return;
      }
    }
    if (vecLenU32(storeRefAsPtr<Pinned<Call>>(e_)!.args) >= 1) {
      unfailing(
        () =>
          checkDynamicSpecifier(
            p,
            vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<Pinned<Call>>(e_)!.args)[0],
            storeRefAsPtr<Pinned<Call>>(e_)!.target.loc,
            "require.resolve()",
          ),
        ThrownJsParserErrorError,
      );
    }
    return;
  }
  const special = dataESpecial(storeRefAsPtr<Pinned<Call>>(e_)!.target.data);
  if (special !== null) {
    if (special.kind === SpecialKind.HotAccept) {
      handleImportMetaHotAcceptCall(p, storeRefAsPtr<Pinned<Call>>(e_)!);
      // After validating that the import.meta.hot
      // code is correct, discard the entire
      // expression in production.
      if (!p.options.features.hotModuleReloading) {
        e.value = new Expr(expr.loc, { kind: AstExprDataKind.EUndefined, value: new Undefined() });
        return;
      }
    }
  }
  // After a stack overflow, some arguments weren't visited, so don't run the macro.
  if (isMacroRef && !p.options.features.isMacroRuntime && !p.reportedStackOverflow) {
    const data = storeRefAsPtr<Pinned<Call>>(e_)!.target.data;
    let ref_: AstRef;
    if (data.kind === AstExprDataKind.EImportIdentifier) {
      ref_ = data.value;
    } else if (data.kind === AstExprDataKind.EDot) {
      const dot = data.value;
      ref_ = dataEIdentifier(storeRefAsPtr<Pinned<Dot>>(dot)!.target.data)!;
    } else {
      unreachable();
    }
    const macroRefData = p.macro_.refs.get(ref_, refHash, refEq)!;
    ignoreUsage(p, ref_);
    if (p.isControlFlowDead) {
      e.value = newExpr(p, new Undefined(), storeRefAsPtr<Pinned<Call>>(e_)!.target.loc, ownIntoDataStore);
      return;
    }
    if (p.options.features.noMacros) {
      pLog(p).addError(p.source, expr.loc, letters("Macros are disabled"));
      e.value = newExpr(p, new Undefined(), expr.loc, ownIntoDataStore);
      return;
    }
    const reason = macroDeniedReason(p);
    if (reason !== null) {
      pLog(p).addError(p.source, expr.loc, reason);
      e.value = newExpr(p, new Undefined(), expr.loc, ownIntoDataStore);
      return;
    }
    const name = macroRefData.name ?? storeRefAsPtr<Pinned<Dot>>(dataEDot(storeRefAsPtr<Pinned<Call>>(e_)!.target.data)!)!.name;
    const startErrorCount = pLog(p).msgs.length;
    p.macroCallCount = (p.macroCallCount + 1) >>> 0;
    const macroResult = caught(() => callMacro(p, macroRefData.importRecordId, expr, name), ThrownJsParserErrorError);
    if (!!(macroResult instanceof ThrownJsParserErrorError)) {
      if (pLog(p).msgs.length === startErrorCount) pLog(p).addError(p.source, expr.loc, letters("This macro threw an exception"));
      return;
    }
    if (macroResult.data.kind !== AstExprDataKind.ECall) {
      e.value = macroResult;
      visitExpr(p, e);
      return;
    }
  }
  // In fast refresh, any function call that looks like a hook (/^use[A-Z]/) is a
  // hook, even if it is not the value of `SExpr` or `SLocal`. It can be anywhere
  // in the function call. This makes sense for some weird situations with `useCallback`,
  // where it is not assigned to a variable.
  //
  // When we see a hook call, we need to hash it, and then mark a flag so that if
  // it is assigned to a variable, that variable also get's hashed.
  if (p.options.features.reactFastRefresh || serverComponentsModeIsServerSide(p.options.features.serverComponents)) {
    block3: {
      const data = storeRefAsPtr<Pinned<Call>>(e_)!.target.data;
      let originalName: Bytes;
      switch (data.kind) {
        case AstExprDataKind.EIdentifier: {
          const id = data.value;
          originalName = p.symbols.room[refInnerIndex(id)].originalName;
          break;
        }
        case AstExprDataKind.EImportIdentifier: {
          const id = data.value;
          originalName = p.symbols.room[refInnerIndex(id)].originalName;
          break;
        }
        case AstExprDataKind.ECommonjsExportIdentifier: {
          const id = data.value;
          originalName = p.symbols.room[refInnerIndex(id)].originalName;
          break;
        }
        case AstExprDataKind.EDot: {
          const dot = data.value;
          originalName = storeRefAsPtr<Pinned<Dot>>(dot)!.name;
          break;
        }
        default:
          break block3;
      }
      if (!ReactRefresh.isHookName(originalName)) break block3;
      if (p.options.features.reactFastRefresh) {
        handleReactRefreshHookCall(p, storeRefAsPtr<Pinned<Call>>(e_)!, originalName);
      } else {
        let holds: boolean;
        block4: {
          // If we're here it means we're in server component.
          // Error if the user is using the `useState` hook as it
          // is disallowed in server components.
          //
          // We're also specifically checking that the target is
          // `.e_import_identifier`.
          //
          // Why? Because we *don't* want to check for uses of
          // `useState` _inside_ React, and we know React uses
          // commonjs so it will never be `.e_import_identifier`.
          if (storeRefAsPtr<Pinned<Call>>(e_)!.target.data.kind === AstExprDataKind.EImportIdentifier) {
            holds = true;
            break block4;
          }
          // Also check for `React.useState(...)`
          const data = storeRefAsPtr<Pinned<Call>>(e_)!.target.data;
          if (data.kind === AstExprDataKind.EDot) {
            const dot = data.value;
            const data2 = storeRefAsPtr<Pinned<Dot>>(dot)!.target.data;
            if (data2.kind === AstExprDataKind.EImportIdentifier) {
              const id = data2.value;
              const name = p.symbols.room[refInnerIndex(id)].originalName;
              holds = isText(name, "React");
              break block4;
            }
          }
          holds = false;
          break block4;
        }
        if (holds) {
          if (!immutableStartsWith(p.source.path.pretty, letters("node_modules")) && isText(originalName, "useState"))
            pLog(p).addError(p.source, expr.loc, USESTATE_IS_NOT);
        }
      }
    }
  }
  // Implement constant folding for 'string'.charCodeAt(n)
  if (vecLenU32(storeRefAsPtr<Pinned<Call>>(e_)!.args) === 1) {
    const dot = dataEDot(storeRefAsPtr<Pinned<Call>>(e_)!.target.data);
    if (dot !== null) {
      const targetStr = dataEString(storeRefAsPtr<Pinned<Dot>>(dot)!.target.data);
      if (targetStr !== null) {
        if (
          !storeRefAsPtr<Pinned<EString>>(targetStr)!.isUtf16 &&
          boxU8sEqPartialEq(storeRefAsPtr<Pinned<Dot>>(dot)!.name, letters("charCodeAt"))
        ) {
          const str_ = storeRefAsPtr<Pinned<EString>>(targetStr)!.data;
          const arg = vecAt(storeRefAsPtr<Pinned<Call>>(e_)!.args, 0).unwrapInlined();
          const data = arg.data;
          if (data.kind === AstExprDataKind.ENumber) {
            const n = data.value;
            if (n % 1 === 0 && n < str_.length && n >= 0) {
              const char_ = str_[usizeOfFloat(n)];
              if (char_ < 128) e.value = newExpr(p, newNumber(char_), expr.loc, numberIntoDataStore);
            }
          }
        }
      }
    }
  }
}

function scopesForEnumAt(map: Pinned<ArrayHashMap<Loc, Lasting<ScopeOrder[]>>>, loc: Loc): Lasting<ScopeOrder[]> {
  "use inline";
  const scopeOrders = map.get_2(loc, autoContextHash_Loc, autoContextEql_Loc);
  if (scopeOrders === null) unreachable();
  return scopeOrders;
}

/**
 * The length of the directive prologue at the head of a body: its directives and the legal
 * comments between them. A statement that a transform adds to the body goes after it.
 */
export function leadingDirectiveCount(stmts: Lasting<Stmt[]>): usize {
  let count: usize = 0;
  for (let i = 0; i < stmts.length; i++) {
    const stmt = stmts[i];
    const data = stmt.data;
    if (data.kind === AstStmtDataKind.SDirective) count = i + 1;
    else if (data.kind !== AstStmtDataKind.SComment) break;
  }
  return count;
}

function fnBodyContainsUseStrict(body: Lasting<Stmt[]>): Loc | null {
  for (const stmt of body) {
    // "use strict" has to appear at the top of the function body
    // but we can allow comments
    const data = stmt.data;
    switch (data.kind) {
      case AstStmtDataKind.SComment:
        continue;
      case AstStmtDataKind.SDirective: {
        const dir = data.value;
        if (isText(dir.value.value, "use strict")) return stmt.loc;
        break;
      }
      case AstStmtDataKind.SEmpty:
        break;
      default:
        return null;
    }
  }
  return null;
}

function eNew<TYPESCRIPT extends boolean>(p: P<TYPESCRIPT, false>, e: Ref<Expr>): void {
  "use noinline";
  const expr = e.value;
  const e_ = dataENew(expr.data)!;
  const new_ = storeRefAsPtr<Pinned<New>>(e_)!;
  const ref = new Ref<Expr>(new_.target);
  visitExpr(p, ref);
  new_.target = ref.value;
  const all = vecSliceMut(storeRefAsPtr<Pinned<New>>(e_)!.args);
  for (let i = 0; i < all.length; i++) {
    const ref = new Ref<Expr>(all[i]);
    visitExpr(p, ref);
    all[i] = ref.value;
  }
  if (p.options.features.minifySyntax) {
    const minified = knownGlobalMinifyGlobalConstructor(
      storeRefAsPtr<Pinned<New>>(e_)!,
      p.symbols.all(),
      expr.loc,
      p.options.features.minifyWhitespace,
    );
    if (minified !== null) e.value = minified as Expr;
  }
}

/** Note: Caller must check `p.bundlerFeatureFlagRef.isValid()` before calling. */
function maybeReplaceBundlerFeatureCall<TYPESCRIPT extends boolean>(p: P<TYPESCRIPT, false>, e_: Pinned<Call>, loc: Loc): Expr | null {
  // Check if the target is the `feature` function from "bun:bundle"
  // It could be e_identifier (for unbound) or e_import_identifier (for imports)
  const data = e_.target.data;
  const targetRef =
    data.kind === AstExprDataKind.EIdentifier ? data.value : data.kind === AstExprDataKind.EImportIdentifier ? data.value : null;
  if (targetRef === null || !refEql(targetRef!, p.bundlerFeatureFlagRef)) return null;
  // If control flow is dead, just return false without validation errors
  if (p.isControlFlowDead) return newExpr<TYPESCRIPT, false, boolean>(p, false, loc, booleanIntoDataStore);
  // Validate: exactly one argument required
  if (vecLenU32(e_.args) !== 1) {
    pLog(p).addError(p.source, loc, letters("feature() requires exactly one string argument"));
    return newExpr<TYPESCRIPT, false, boolean>(p, false, loc, booleanIntoDataStore);
  }
  const arg = vecSlice<Vec<Expr>, Expr>(e_.args)[0];
  // Validate: argument must be a string literal
  if (arg.data.kind !== AstExprDataKind.EString) {
    pLog(p).addError(p.source, arg.loc, letters("feature() argument must be a string literal"));
    return newExpr<TYPESCRIPT, false, boolean>(p, false, loc, booleanIntoDataStore);
  }
  // Check if the feature flag is enabled
  // Use the underlying string data directly without allocation.
  // Feature flag names should be ASCII identifiers, so UTF-16 is unexpected.
  const flagString = dataEString(arg.data)!;
  if (storeRefAsPtr<Pinned<EString>>(flagString)!.isUtf16) {
    pLog(p).addError(p.source, arg.loc, letters("feature() flag name must be an ASCII string"));
    return newExpr<TYPESCRIPT, false, boolean>(p, false, loc, booleanIntoDataStore);
  }
  // feature() can only be used directly in an if statement or ternary condition
  if (!p.inBranchCondition) {
    pLog(p).addError(p.source, loc, FEATURE_FROM_BUN);
    return newExpr<TYPESCRIPT, false, boolean>(p, false, loc, booleanIntoDataStore);
  }
  const bundlerFeatureFlags = p.options.features.bundlerFeatureFlags;
  const isEnabled = bundlerFeatureFlags !== null && bundlerFeatureFlags.contains(storeRefAsPtr<Pinned<EString>>(flagString)!.data);
  return new Expr(loc, { kind: AstExprDataKind.EBranchBoolean, value: isEnabled });
}

function eArrow<TYPESCRIPT extends boolean>(p: P<TYPESCRIPT, false>, e: Ref<Expr>): void {
  "use noinline";
  const expr = e.value;
  const e_ = dataEArrow(expr.data)!;
  if (p.isRevisitForSubstitution) return;
  // The struct is `Copy`, so save/restore is a plain copy.
  const oldFnOrArrowData = p.fnOrArrowDataVisit;
  p.fnOrArrowDataVisit = new FnOrArrowDataVisit(
    /* isInsideLoop */ false,
    /* isInsideSwitch */ false,
    /* isOutsideFnOrArrow */ false,
    /* tryBodyCount */ 0,
  );
  const entered = p.whileLoading.enterFunction(expr.loc);
  unfailing(() => pushScopeForVisitPass(p, AstScopeKind.FunctionArgs, expr.loc), ThrownJsParserErrorError);
  const dupe = allocSliceCopy(storeRefAsPtr<Pinned<Arrow>>(e_)!.body.stmts);
  const storeRef = currentScope(p).parent;
  const rcCandidate = enterReactCompilerCandidate(
    p,
    false,
    storeRef !== null && storeRefEq(storeRef, p.moduleScope),
    storeRefAsPtr<Pinned<Arrow>>(e_)!.hasReactHooksSuppression,
    storeRefAsPtr<Pinned<Arrow>>(e_)!.args,
    storeRefAsPtr<Pinned<Arrow>>(e_)!.hasRestArg,
    dupe,
  );
  const argsMut = storeRefAsPtr<Pinned<Arrow>>(e_)!.args;
  const hasRestArg = storeRefAsPtr<Pinned<Arrow>>(e_)!.hasRestArg;
  visitArgs(p, argsMut, new VisitArgsOpts(dupe, hasRestArg, true));
  unfailing(
    () => pushScopeForVisitPass(p, AstScopeKind.FunctionBody, storeRefAsPtr<Pinned<Arrow>>(e_)!.body.loc),
    ThrownJsParserErrorError,
  );
  // hook_ctx_storage is a raw NonNull so a stack local is fine; we manually
  // restore `prev` on every exit path below.
  const reactHookData: Gc<Ref<Pinned<HookContext> | null>> = new Ref<Pinned<HookContext> | null>(null);
  const prevHookCtx = p.reactRefresh.hookCtxStorage;
  // bumpalo Vec cannot adopt an existing slice, so this copies.
  // PERF: profile if it shows up on a hot path (react-refresh only).
  p.reactRefresh.hookCtxStorage = reactHookData;
  const stmtsList = pinned(vecOf(dupe));
  let tempOpts = StmtsKind.FnBody;
  if (rcCandidate.isTaken) {
    let flags: u8 = FUNCTION_NONE;
    if (storeRefAsPtr<Pinned<Arrow>>(e_)!.isAsync) flags = (flags | (1 << FlagsFunction.IsAsync)) & 255;
    if (storeRefAsPtr<Pinned<Arrow>>(e_)!.hasRestArg) flags = (flags | (1 << FlagsFunction.HasRestArg)) & 255;
    if (storeRefAsPtr<Pinned<Arrow>>(e_)!.hasReactHooksSuppression) flags = (flags | (1 << FlagsFunction.HasReactHooksSuppression)) & 255;
    p.reactCompilerPending = new PendingCompile(
      storeRefAsPtr<Pinned<Arrow>>(e_)!.args,
      flags,
      storeRefAsPtr<Pinned<Arrow>>(e_)!.body.loc,
      storeRefAsPtr<Pinned<Arrow>>(e_)!.body.loc,
      rcCandidate.binding,
      /* ownName */ null,
      rcCandidate.inReactHoc,
      rcCandidate.isTopLevel,
    );
  }
  try {
    const ref = new Ref<StmtsKind>(tempOpts);
    try {
      visitStmtsAndPrependTempRefs(p, stmtsList, ref);
    } finally {
      tempOpts = ref.value;
    }
  } catch (e) {
    if (!(e instanceof ThrownJsParserErrorError)) throw e;
    unreachable();
  }
  p.reactCompilerPending = null;
  const result = p.reactCompilerResult;
  p.reactCompilerResult = null;
  if (result !== null) {
    const next = result.args;
    storeRefAsPtr<Pinned<Arrow>>(e_)!.args = next;
    const next2 = (result.flags & (1 << FlagsFunction.IsAsync)) !== 0;
    storeRefAsPtr<Pinned<Arrow>>(e_)!.isAsync = next2;
    const next3 = (result.flags & (1 << FlagsFunction.HasRestArg)) !== 0;
    storeRefAsPtr<Pinned<Arrow>>(e_)!.hasRestArg = next3;
    storeRefAsPtr<Pinned<Arrow>>(e_)!.preferExpr = false;
    const b = rcCandidate.binding;
    if (b !== null) recordUsage(p, b);
  }
  popScope(p);
  popScope(p);
  p.reactCompilerMayReplaceBody = rcCandidate.prevMayReplaceBody;
  p.fnOrArrowDataVisit = oldFnOrArrowData;
  p.whileLoading.functionsAround = (p.whileLoading.functionsAround - entered) >>> 0;
  // Restore before any further `p.*` call so the stack-local pointer
  // never escapes this frame.
  p.reactRefresh.hookCtxStorage = prevHookCtx;
  const hook = reactHookData.value;
  if (hook !== null) {
    if (p.nearestStmtList !== null) {
      const decl = getReactRefreshHookSignalDecl(p, hook.signatureCb);
      nearestStmtListMut(p)!.push(decl);
      handleReactRefreshPostVisitFunctionBody(p, stmtsList, hook);
      const all = babyVecIntoBumpSliceMut(stmtsList);
      const arrow = storeRefAsPtr<Pinned<Arrow>>(e_)!;
      arrow.body = arrow.body.withStmts(all);
      e.value = getReactRefreshHookSignalInit(p, hook, expr);
      return;
    }
  }
  // Collapse a single-`return` body to a shorthand expression body when
  // minifying syntax while bundling: `(a) => { return a; }` becomes
  // `(a) => a`. The printer (see js_printer EArrow) emits the shorthand
  // when `preferExpr` is set and the lone statement is a `return` with a
  // value. A bare `return;` (no value) keeps the block body.
  //
  // Gated on `bundle` like the `eFunction` name-drop below: the runtime
  // transpiler forces `minifySyntax` on for `target.isBun()`
  // (see bundler/options.rs), so without this guard the collapse would
  // also run for `bun run`/`bun test` and change an arrow's
  // `Function.prototype.toString()` output.
  if (p.options.features.minifySyntax && p.options.bundle && stmtsList.length === 1) {
    const data = stmtsList.room[0].data;
    if (data.kind === AstStmtDataKind.SReturn && storeRefAsPtr<Pinned<Return>>(data.value)!.value !== null)
      storeRefAsPtr<Pinned<Arrow>>(e_)!.preferExpr = true;
  }
  const all = babyVecIntoBumpSliceMut(stmtsList);
  const arrow = storeRefAsPtr<Pinned<Arrow>>(e_)!;
  arrow.body = arrow.body.withStmts(all);
}

function eFunction<TYPESCRIPT extends boolean>(p: P<TYPESCRIPT, false>, e: Ref<Expr>): void {
  "use noinline";
  const expr = e.value;
  const e_ = dataEFunction(expr.data)!;
  if (p.isRevisitForSubstitution) return;
  const reactHookData: Gc<Ref<Pinned<HookContext> | null>> = new Ref<Pinned<HookContext> | null>(null);
  const prevHookCtx = p.reactRefresh.hookCtxStorage;
  // A method cannot be wrapped in a call. Like react-refresh/babel, ignore its hook calls.
  const function_ = storeRefAsPtr<Pinned<EFunction>>(e_)!;
  const isMethod = (function_.func.flags & (1 << FlagsFunction.IsUniqueFormalParameters)) !== 0;
  p.reactRefresh.hookCtxStorage = isMethod ? null : reactHookData;
  // For function *expressions* the .function_args scope is pushed at the
  // `function` keyword loc, not at open_parens_loc. (s_function correctly
  // uses open_parens_loc.)
  const function2 = storeRefAsPtr<Pinned<EFunction>>(e_)!;
  const old = pinned(function2.func.moved());
  function2.func.become(Fn.default());
  const next = pinned(visitFunc(p, old, expr.loc, true));
  storeRefAsPtr<Pinned<EFunction>>(e_)!.func.become(next);
  // Restore now so the stack-local pointer never escapes this frame.
  p.reactRefresh.hookCtxStorage = prevHookCtx;
  // Remove unused function names when minifying (only when bundling is enabled)
  // unless --keep-names is specified
  if (
    p.options.features.minifySyntax &&
    p.options.bundle &&
    !p.options.features.minifyKeepNames &&
    !currentScope(p).containsDirectEval &&
    storeRefAsPtr<Pinned<EFunction>>(e_)!.func.name !== null &&
    !refIsEmpty(storeRefAsPtr<Pinned<EFunction>>(e_)!.func.name!.ref_) &&
    p.symbols.room[refInnerIndex(storeRefAsPtr<Pinned<EFunction>>(e_)!.func.name!.ref_)].useCountEstimate === 0
  )
    storeRefAsPtr<Pinned<EFunction>>(e_)!.func.name = null as LocRef | null;
  let finalExpr = expr;
  let replaced: boolean = false;
  const hook = reactHookData.value;
  if (hook !== null) {
    if (p.nearestStmtList !== null) {
      const decl = getReactRefreshHookSignalDecl(p, hook.signatureCb);
      nearestStmtListMut(p)!.push(decl);
      finalExpr = getReactRefreshHookSignalInit(p, hook, expr);
      replaced = true;
    }
  }
  const name = storeRefAsPtr<Pinned<EFunction>>(e_)!.func.name;
  if (name !== null) {
    finalExpr = keepExprSymbolName(p, finalExpr, p.symbols.room[refInnerIndex(name.ref_)].originalName);
    replaced = true;
  }
  // Only write back through &mut when one of the wrapping branches fired; on the
  // common fall-through `finalExpr` is the entry snapshot and the 24B store is dead.
  if (replaced) e.value = finalExpr;
}

function eClass<TYPESCRIPT extends boolean>(p: P<TYPESCRIPT, false>, e: Ref<Expr>): void {
  "use noinline";
  const expr = e.value;
  const e_ = dataEClass(expr.data)!;
  if (p.isRevisitForSubstitution) return;
  // Save name from assignment context before visiting (nested visits may overwrite it)
  const decoratorNameFromContext = p.decoratorClassName;
  p.decoratorClassName = null;
  visitClass(p, expr.loc, storeRefAsPtr<Pinned<Class>>(e_)!, REF_NONE, true);
  // Lower standard decorators for class expressions
  if (storeRefAsPtr<Pinned<Class>>(e_)!.shouldLowerStandardDecorators) {
    e.value = lowerStandardDecoratorsExpr(p, expr, storeRefAsPtr<Pinned<Class>>(e_)!, decoratorNameFromContext);
    return;
  }
  // Only `lowerClass` removes decorated `declare` and `abstract` fields, and it only runs for
  // class statements. Remove them here because the printer can't print them.
  if (p.typescript && storeRefAsPtr<Pinned<Class>>(e_)!.hasDecorators) {
    const properties = storeRefAsPtr<Pinned<Class>>(e_)!.properties;
    let end: usize = 0;
    const propertiesEnd = properties.length;
    for (let i = 0; i < propertiesEnd; i++) {
      const kind = properties[i].kind;
      if (kind === PropertyKind.Declare || kind === PropertyKind.Abstract) continue;
      swap(properties, end, i);
      end++;
    }
    const class_ = storeRefAsPtr<Pinned<Class>>(e_)!;
    class_.properties = truncate(class_.properties, end);
  }
  // Remove unused class names when minifying (only when bundling is enabled)
  // unless --keep-names is specified
  if (
    p.options.features.minifySyntax &&
    p.options.bundle &&
    !p.options.features.minifyKeepNames &&
    !currentScope(p).containsDirectEval &&
    storeRefAsPtr<Pinned<Class>>(e_)!.className !== null &&
    !refIsEmpty(storeRefAsPtr<Pinned<Class>>(e_)!.className!.ref_) &&
    p.symbols.room[refInnerIndex(storeRefAsPtr<Pinned<Class>>(e_)!.className!.ref_)].useCountEstimate === 0
  ) {
    storeRefAsPtr<Pinned<Class>>(e_)!.className = null as LocRef | null;
  }
}
