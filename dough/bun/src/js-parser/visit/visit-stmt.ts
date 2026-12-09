"use on demand";
import { isParsingGivenUp } from "../../../rust/threads.ts";
import { type Bytes, NOTHING, isSame, isText } from "../../../rust/bytes.ts";
import { Ref, failureOf, holdsFor, unfailing, unreachable } from "../../../rust/core.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { Vec, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { letters, subarray, swap } from "dough";
import { type CommonJSExportValue, CommonJSExportValueKind } from "../../ast/ast-result.ts";
import { BKind, Identifier } from "../../ast/b.ts";
import { Binding } from "../../ast/binding.ts";
import {
  type Await,
  type Binary,
  type Call,
  CallUnwrap,
  Dot,
  EFunction,
  type EString,
  type Import as AstEImport,
  Index,
  type InlinedEnum,
  Missing,
  type New,
  type RequireString,
  Undefined,
  newNumber,
} from "../../ast/e.ts";
import {
  type Data as AstExprData,
  DataKind as AstExprDataKind,
  Expr,
  PrimitiveType,
  booleanIntoDataStore,
  dataEClass,
  numberIntoDataStore,
} from "../../ast/expr.ts";
import { Class as AstGClass, Decl, Fn } from "../../ast/g.ts";
import {
  type AstRef,
  FlagsFunction,
  LOC_EMPTY,
  RANGE_NONE,
  REF_NONE,
  Range,
  refInnerIndex,
  refIsEmpty,
  refIsSourceContentsSlice,
  refIsSymbol,
  refIsValid,
  refToNullable,
} from "../../ast/index.ts";
import {
  CLAUSE_ITEM_DEFAULT_ALIAS,
  ClauseItem,
  DeclaredSymbol,
  LocRef,
  type StmtOrExpr,
  StmtOrExprKind,
  emptyArenaStr,
  getValueOfStmtOrExpr,
  getValueOfStmtOrExpr_2,
  storeRefAsPtr,
  storeRefEq,
} from "../../ast/nodes.ts";
import { Code } from "../../ast/op.ts";
import {
  type ReplaceableExport,
  ReplaceableExportKind,
  cloneReplaceableExport,
  replaceableExportInjectsDefault,
  replaceableExportIsReplace,
  serverComponentsModeWrapsExports,
} from "../../ast/runtime.ts";
import {
  Block,
  type Break,
  type Class as AstSClass,
  type Continue,
  type DoWhile,
  type Enum,
  ExportClause,
  type ExportDefault,
  type ExportEquals,
  type ExportFrom,
  type ExportStar,
  For,
  type ForIn,
  type ForOf,
  type If,
  type Import as AstSImport,
  Kind as AstSKind,
  type Label,
  Local,
  LocalOrigin,
  type Namespace,
  type Return,
  SExpr,
  type SFunction,
  type Switch,
  type Throw,
  type Try,
  type While,
  type With,
  kindIsUsing,
} from "../../ast/s.ts";
import { Kind as AstScopeKind, Scope } from "../../ast/scope.ts";
import { type Data as AstStmtData, DataKind as AstStmtDataKind, Stmt } from "../../ast/stmt.ts";
import { Kind as AstSymbolKind } from "../../ast/symbol.ts";
import { type Data as AstTsData, DataKind as AstTsDataKind, type TSNamespaceMember, type TSNamespaceScope } from "../../ast/ts.ts";
import { babyVecIntoBumpSliceMut } from "../../bun-alloc/mimalloc-arena.ts";
import { isIdentifier } from "../../bun-core/string/identifier.ts";
import { isStrictModeReservedWord } from "../../bun-core/string/index.ts";
import type { StringArrayHashMap } from "../../collections/array-hash-map.ts";
import {
  vecAppend,
  vecAppend2,
  vecAt,
  vecFromSlice_Decl,
  vecInitCapacity,
  vecLenU32,
  vecSlice,
  vecSliceMut,
} from "../../collections/vec-ext.ts";
import { ownIntoDataStore } from "../../common/traits.ts";
import { ThrownJsParserErrorError } from "../error.ts";
import { maybeRelocateVarsToTopLevel } from "../fold.ts";
import { findSymbol } from "../index.ts";
import { rangeOfIdentifier } from "../lexer.ts";
import { keepFrameForReturnedCall } from "../lower/hoist-test-mocks.ts";
import {
  LowerUsingDeclarationsContext,
  ReactRefreshExportKind,
  appendIfBodyPreservingScope,
  b as pB,
  createDefaultName,
  currentScope,
  currentScopeMut,
  declareSymbol,
  emitReactRefreshRegister,
  exprCanBeRemovedIfUnused,
  findLabelSymbol,
  generateClosureForTypeScriptNamespaceOrEnum,
  generateTempRef,
  getReactRefreshHookSignalDecl,
  getReactRefreshHookSignalInit,
  handleReactRefreshRegister,
  ignoreNamespaceLocalTestUse,
  ignoreUsage,
  injectDefaultExport,
  injectReplacementExport,
  isExportToEliminate,
  loadNameFromRef,
  lowerClass,
  makesReactComponent,
  markExportedDeclsInsideNamespace,
  markFeatureUnderKeptDirective,
  maybeKeepExprSymbolName,
  moduleExports,
  newExpr,
  newSymbol,
  noteTrackedNamespaceUse,
  pLog,
  pS,
  popScope,
  pushScopeForVisitPass,
  recordUsage,
  reportStackOverflow,
  requireNamespaceRef,
  selectLocalKind,
  shouldLowerUsingDeclarations,
  shouldRemoveDeadStatements,
  wrapIdentifierNamespace,
  wrapValueForServerComponentReference,
} from "../p.ts";
import type { P } from "../parse/index.ts";
import { type HookContext, ReactRefresh, RelocateVarsMode, StmtsKind, StrictModeFeature, statementCaresAboutScope } from "../parser.ts";
import {
  SideEffects,
  sideEffectsShouldKeepStmtInDeadControlFlow,
  sideEffectsSimplifyBoolean_38,
  sideEffectsSimplifyUnusedExpr,
  sideEffectsToBoolean,
} from "../scan/scan-side-effects.ts";
import {
  recordDeclaredSymbol,
  visitBinding,
  visitClass,
  visitDecls,
  visitExpr,
  visitForLoopInit,
  visitFunc,
  visitLoopBody,
  visitSingleStmt,
  visitStmts,
  visitStmtsAndPrependTempRefs,
} from "./index.ts";
import { alloc2, allocSliceCopy } from "../../model/alloc/mimalloc-arena.ts";
import { truncate } from "../../model/ast/nodes.ts";
import { isSafeToRecurse } from "../../model/core/util.ts";

function stmtsToList(ptr: Lasting<Stmt[]>): Vec<Stmt> {
  return vecOf<Stmt>(ptr.slice());
}

function listToStmts(list: Pinned<Vec<Stmt>>): Lasting<Stmt[]> {
  return list.all();
}

function curScope<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>): Pinned<Scope> {
  return currentScopeMut(self);
}

export function visitAndAppendStmt<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  stmts: Pinned<Vec<Stmt>>,
  stmt: Ref<Stmt>,
): void {
  // Statements nest arbitrarily deep (e.g. hundreds of `{` blocks), and each
  // level stacks a `visitStmts` + `s_*` frame, so guard here like
  // `visitExprAs` does for expressions.
  if (!isSafeToRecurse(self.stackCheck) || self.reportedStackOverflow || isParsingGivenUp()) {
    reportStackOverflow(self, stmt.value.loc);
    return;
  }
  // By default any statement ends the const local prefix
  const wasAfterAfterConstLocalPrefix = curScope(self).isAfterConstLocalPrefix;
  curScope(self).isAfterConstLocalPrefix = true;
  // Borrowck: `Stmt.Data` is `Copy` (`StoreRef<T>` is a thin
  // `NonNull`); take a copy of the enum so the StoreRef payload can be DerefMut'd
  // without aliasing the `&mut Stmt` we also pass through. The deref'd `&mut S::*`
  // points into the arena, not into `*stmt`.
  const dataCopy = stmt.value.data;
  // Only used by the bundler for lazy export ASTs.
  switch (dataCopy.kind) {
    case AstStmtDataKind.SDirective:
    case AstStmtDataKind.SComment:
    case AstStmtDataKind.SEmpty:
      curScope(self).isAfterConstLocalPrefix = wasAfterAfterConstLocalPrefix;
      stmts.push(stmt.value);
      return;
    case AstStmtDataKind.STypeScript:
      curScope(self).isAfterConstLocalPrefix = wasAfterAfterConstLocalPrefix;
      return;
    case AstStmtDataKind.SDebugger:
      curScope(self).isAfterConstLocalPrefix = wasAfterAfterConstLocalPrefix;
      if (self.define.dropDebugger) return;
      stmts.push(stmt.value);
      return;
    case AstStmtDataKind.SEnum: {
      const sr = dataCopy.value;
      sEnum(self, stmts, stmt, storeRefAsPtr<Pinned<Enum>>(sr)!, wasAfterAfterConstLocalPrefix);
      return;
    }
    case AstStmtDataKind.SLocal: {
      const sr = dataCopy.value;
      sLocal(self, stmts, stmt, storeRefAsPtr<Pinned<Local>>(sr)!, wasAfterAfterConstLocalPrefix);
      return;
    }
    case AstStmtDataKind.SImport: {
      const sr = dataCopy.value;
      sImport(self, stmts, stmt, storeRefAsPtr<Pinned<AstSImport>>(sr)!);
      return;
    }
    case AstStmtDataKind.SExportClause: {
      const sr = dataCopy.value;
      sExportClause(self, stmts, stmt, storeRefAsPtr<Pinned<ExportClause>>(sr)!);
      return;
    }
    case AstStmtDataKind.SExportFrom: {
      const sr = dataCopy.value;
      sExportFrom(self, stmts, stmt, storeRefAsPtr<Pinned<ExportFrom>>(sr)!);
      return;
    }
    case AstStmtDataKind.SExportStar: {
      const sr = dataCopy.value;
      sExportStar(self, stmts, stmt, storeRefAsPtr<Pinned<ExportStar>>(sr)!);
      return;
    }
    case AstStmtDataKind.SExportDefault: {
      const sr = dataCopy.value;
      sExportDefault(self, stmts, stmt, storeRefAsPtr<Pinned<ExportDefault>>(sr)!);
      return;
    }
    case AstStmtDataKind.SFunction: {
      const sr = dataCopy.value;
      sFunction(self, stmts, stmt, storeRefAsPtr<Pinned<SFunction>>(sr)!);
      return;
    }
    case AstStmtDataKind.SClass: {
      const sr = dataCopy.value;
      sClass(self, stmts, stmt, storeRefAsPtr<Pinned<AstSClass>>(sr)!);
      return;
    }
    case AstStmtDataKind.SExportEquals: {
      const sr = dataCopy.value;
      sExportEquals(self, stmts, stmt, storeRefAsPtr<Pinned<ExportEquals>>(sr)!);
      return;
    }
    case AstStmtDataKind.SBreak: {
      const sr = dataCopy.value;
      sBreak(self, stmts, stmt, storeRefAsPtr<Pinned<Break>>(sr)!);
      return;
    }
    case AstStmtDataKind.SContinue: {
      const sr = dataCopy.value;
      sContinue(self, stmts, stmt, storeRefAsPtr<Pinned<Continue>>(sr)!);
      return;
    }
    case AstStmtDataKind.SLabel: {
      const sr = dataCopy.value;
      sLabel(self, stmts, stmt, storeRefAsPtr<Pinned<Label>>(sr)!);
      return;
    }
    case AstStmtDataKind.SExpr: {
      const sr = dataCopy.value;
      sExpr(self, stmts, stmt, storeRefAsPtr<Pinned<SExpr>>(sr)!);
      return;
    }
    case AstStmtDataKind.SThrow: {
      const sr = dataCopy.value;
      sThrow(self, stmts, stmt, storeRefAsPtr<Pinned<Throw>>(sr)!);
      return;
    }
    case AstStmtDataKind.SReturn: {
      const sr = dataCopy.value;
      sReturn(self, stmts, stmt, storeRefAsPtr<Pinned<Return>>(sr)!);
      return;
    }
    case AstStmtDataKind.SBlock: {
      const sr = dataCopy.value;
      sBlock(self, stmts, stmt, storeRefAsPtr<Pinned<Block>>(sr)!);
      return;
    }
    case AstStmtDataKind.SWith: {
      const sr = dataCopy.value;
      sWith(self, stmts, stmt, storeRefAsPtr<Pinned<With>>(sr)!);
      return;
    }
    case AstStmtDataKind.SWhile: {
      const sr = dataCopy.value;
      sWhile(self, stmts, stmt, storeRefAsPtr<Pinned<While>>(sr)!);
      return;
    }
    case AstStmtDataKind.SDoWhile: {
      const sr = dataCopy.value;
      sDoWhile(self, stmts, stmt, storeRefAsPtr<Pinned<DoWhile>>(sr)!);
      return;
    }
    case AstStmtDataKind.SIf: {
      const sr = dataCopy.value;
      sIf(self, stmts, stmt, storeRefAsPtr<Pinned<If>>(sr)!);
      return;
    }
    case AstStmtDataKind.SFor: {
      const sr = dataCopy.value;
      sFor(self, stmts, stmt, storeRefAsPtr<Pinned<For>>(sr)!);
      return;
    }
    case AstStmtDataKind.SForIn: {
      const sr = dataCopy.value;
      sForIn(self, stmts, stmt, storeRefAsPtr<Pinned<ForIn>>(sr)!);
      return;
    }
    case AstStmtDataKind.SForOf: {
      const sr = dataCopy.value;
      sForOf(self, stmts, stmt, storeRefAsPtr<Pinned<ForOf>>(sr)!);
      return;
    }
    case AstStmtDataKind.STry: {
      const sr = dataCopy.value;
      sTry(self, stmts, stmt, storeRefAsPtr<Pinned<Try>>(sr)!);
      return;
    }
    case AstStmtDataKind.SSwitch: {
      const sr = dataCopy.value;
      sSwitch(self, stmts, stmt, storeRefAsPtr<Pinned<Switch>>(sr)!);
      return;
    }
    case AstStmtDataKind.SNamespace: {
      const sr = dataCopy.value;
      sNamespace(self, stmts, stmt, storeRefAsPtr<Pinned<Namespace>>(sr)!);
      return;
    }
    case AstStmtDataKind.SLazyExport:
      unreachable();
  }
}

function sImport<TYPESCRIPT extends boolean>(
  p: P<TYPESCRIPT, false>,
  stmts: Pinned<Vec<Stmt>>,
  stmt: Ref<Stmt>,
  data: Pinned<AstSImport>,
): void {
  recordDeclaredSymbol(p, data.namespaceRef);
  const defaultName = data.defaultName;
  if (defaultName !== null) recordDeclaredSymbol(p, defaultName.ref_);
  const items = data.items;
  if (items.length !== 0) {
    for (const item of items) recordDeclaredSymbol(p, item.name.ref_);
  }
  stmts.push(stmt.value);
}

function sExportEquals<TYPESCRIPT extends boolean>(
  p: P<TYPESCRIPT, false>,
  stmts: Pinned<Vec<Stmt>>,
  stmt: Ref<Stmt>,
  data: Pinned<ExportEquals>,
): void {
  // "module.exports = value"
  // Evaluate lhs before visiting the rhs
  // (`moduleExports` builds via `newExpr`, `visitExpr` mutates parser state).
  const lhs = moduleExports(p, stmt.value.loc);
  const ref = new Ref<Expr>(data.value);
  visitExpr(p, ref);
  data.value = ref.value;
  stmts.push(Stmt.assign(lhs, data.value));
  recordUsage(p, p.moduleRef);
}

function sExportClause<TYPESCRIPT extends boolean>(
  p: P<TYPESCRIPT, false>,
  stmts: Pinned<Vec<Stmt>>,
  stmt: Ref<Stmt>,
  data: Pinned<ExportClause>,
): void {
  // "export {foo}"
  const items = data.items;
  const itemsLen = items.length;
  let end: usize = 0;
  let anyReplaced: boolean = false;
  if (p.options.features.replaceExports.count() > 0) {
    for (let i = 0; i < itemsLen; i++) {
      const name = loadNameFromRef(p, items[i].name.ref_);
      const symbol = findSymbol(p, items[i].aliasLoc, name);
      const ref_ = symbol.ref;
      const ptr = p.options.features.replaceExports.getPtr(name);
      if (ptr !== null) {
        const entry = cloneReplaceableExport(ptr);
        if (!replaceableExportIsReplace(entry)) ignoreUsage(p, symbol.ref);
        injectReplacementExport(p, stmts, symbol.ref, stmt.value.loc, entry);
        anyReplaced = true;
        continue;
      }
      if (p.symbols.room[refInnerIndex(ref_)].kind === AstSymbolKind.Unbound) {
        // Silently strip exports of non-local symbols in TypeScript, since
        // those likely correspond to type-only exports. But report exports of
        // non-local symbols as errors in JavaScript.
        if (!p.typescript) {
          const r = rangeOfIdentifier(p.source, items[i].name.loc);
          pLog(p).addRangeErrorFmt(p.source, r, `"${asUtf8(name)}" is not declared in this file`);
        }
        continue;
      }
      items[i].name = items[i].name.withRef(ref_);
      // Compaction: items[..end] is the kept prefix; items[i] is dead
      // after this iteration and the slice is truncated to `end` below.
      swap(items, end, i);
      end++;
    }
  } else {
    for (let i = 0; i < itemsLen; i++) {
      const name = loadNameFromRef(p, items[i].name.ref_);
      const symbol = findSymbol(p, items[i].aliasLoc, name);
      const ref_ = symbol.ref;
      if (p.symbols.room[refInnerIndex(ref_)].kind === AstSymbolKind.Unbound) {
        // Silently strip exports of non-local symbols in TypeScript, since
        // those likely correspond to type-only exports. But report exports of
        // non-local symbols as errors in JavaScript.
        if (!p.typescript) {
          const r = rangeOfIdentifier(p.source, items[i].name.loc);
          pLog(p).addRangeErrorFmt(p.source, r, `"${asUtf8(name)}" is not declared in this file`);
          continue;
        }
        continue;
      }
      items[i].name = items[i].name.withRef(ref_);
      // Compaction: items[..end] is the kept prefix; items[i] is dead
      // after this iteration and the slice is truncated to `end` below.
      swap(items, end, i);
      end++;
    }
  }
  // Truncate `data.items` to `end` by reslicing the arena view.
  const removeForTreeShaking = anyReplaced && end === 0 && itemsLen > 0 && p.options.treeShaking;
  data.items = truncate(data.items, end);
  if (removeForTreeShaking) return;
  stmts.push(stmt.value);
}

/** Applies a `replaceExports` entry to `alias`, a re-exported name with no local binding in this module. */
function replaceReexport<TYPESCRIPT extends boolean>(
  p: P<TYPESCRIPT, false>,
  stmts: Pinned<Vec<Stmt>>,
  alias: Bytes,
  entry: ReplaceableExport,
): void {
  "use cold";
  switch (entry.kind) {
    case ReplaceableExportKind.Replace: {
      const value = entry.value;
      if (isSame(alias, CLAUSE_ITEM_DEFAULT_ALIAS)) {
        injectDefaultExport(p, stmts, value, LOC_EMPTY);
        return;
      }
      // In TypeScript, `declareSymbol` lets a declaration replace an import with the same name.
      // Report a conflict here instead.
      if (p.typescript) {
        const import_ = currentScope(p).getMemberWithHash(alias, Scope.getMemberHash(alias));
        if (import_ !== null && p.symbols.room[refInnerIndex(import_.ref_)].kind === AstSymbolKind.Import) {
          pLog(p).addSymbolAlreadyDeclaredError(p.source, alias, LOC_EMPTY, import_.loc);
          return;
        }
      }
      const declared = unfailing(() => declareSymbol(p, AstSymbolKind.Other, LOC_EMPTY, alias), ThrownJsParserErrorError);
      injectReplacementExport(p, stmts, declared, LOC_EMPTY, entry);
      return;
    }
    case ReplaceableExportKind.Delete:
    case ReplaceableExportKind.Inject:
      injectReplacementExport(p, stmts, REF_NONE, LOC_EMPTY, entry);
      return;
  }
}

function sExportFrom<TYPESCRIPT extends boolean>(
  p: P<TYPESCRIPT, false>,
  stmts: Pinned<Vec<Stmt>>,
  stmt: Ref<Stmt>,
  data: Pinned<ExportFrom>,
): void {
  // "export {foo} from 'path'"
  const name = loadNameFromRef(p, data.namespaceRef);
  data.namespaceRef = newSymbol(p, AstSymbolKind.Other, name);
  vecAppend<AstRef>(curScope(p).generated, data.namespaceRef);
  recordDeclaredSymbol(p, data.namespaceRef);
  const items = data.items;
  if (p.options.features.replaceExports.count() > 0) {
    let j: usize = 0;
    // This is a re-export and the symbols created here are used to reference
    const end = items.length;
    for (let i = 0; i < end; i++) {
      const oldRef = items[i].name.ref_;
      // alias is arena-owned (`ArenaStr`), valid for 'a.
      const alias = items[i].alias;
      const ptr = p.options.features.replaceExports.getPtr(alias);
      if (ptr !== null) {
        const entry = cloneReplaceableExport(ptr);
        replaceReexport(p, stmts, alias, entry);
        continue;
      }
      const name = loadNameFromRef(p, oldRef);
      const ref_ = newSymbol(p, AstSymbolKind.Import, name);
      vecAppend<AstRef>(curScope(p).generated, ref_);
      recordDeclaredSymbol(p, ref_);
      // Compaction: items[..j] is the kept prefix; items[i] is dead
      // after this iteration and the slice is truncated to `j` below.
      swap(items, j, i);
      items[j].name = items[j].name.withRef(ref_);
      // Truncate `data.items` to `j` by reslicing the arena view.
      j++;
    }
    data.items = truncate(data.items, j);
  } else {
    // This is a re-export and the symbols created here are used to reference
    for (const item of items) {
      const name = loadNameFromRef(p, item.name.ref_);
      const ref_ = newSymbol(p, AstSymbolKind.Import, name);
      vecAppend<AstRef>(curScope(p).generated, ref_);
      recordDeclaredSymbol(p, ref_);
      item.name = item.name.withRef(ref_);
    }
  }
  stmts.push(stmt.value);
}

function sExportStar<TYPESCRIPT extends boolean>(
  p: P<TYPESCRIPT, false>,
  stmts: Pinned<Vec<Stmt>>,
  stmt: Ref<Stmt>,
  data: Pinned<ExportStar>,
): void {
  // "export * from 'path'"
  const name = loadNameFromRef(p, data.namespaceRef);
  data.namespaceRef = newSymbol(p, AstSymbolKind.Other, name);
  vecAppend<AstRef>(curScope(p).generated, data.namespaceRef);
  recordDeclaredSymbol(p, data.namespaceRef);
  // "export * as ns from 'path'"
  const alias = data.alias;
  if (alias !== null) {
    if (p.options.features.replaceExports.count() > 0) {
      const aliasName = alias.originalName;
      const ptr = p.options.features.replaceExports.getPtr(aliasName);
      if (ptr !== null) {
        const entry = cloneReplaceableExport(ptr);
        replaceReexport(p, stmts, aliasName, entry);
        return;
      }
    }
  }
  stmts.push(stmt.value);
}

function sExportDefault<TYPESCRIPT extends boolean>(
  p: P<TYPESCRIPT, false>,
  stmts: Pinned<Vec<Stmt>>,
  stmt: Ref<Stmt>,
  data: Pinned<ExportDefault>,
): void {
  let markForReplace: boolean = false;
  const origDead = p.isControlFlowDead;
  const origInDeleted = p.inDeletedExport;
  if (p.options.features.replaceExports.count() > 0) {
    const entry = p.options.features.replaceExports.getPtr(letters("default"));
    if (entry !== null) {
      p.isControlFlowDead = p.options.features.deadCodeElimination && !replaceableExportIsReplace(entry);
      p.inDeletedExport = p.isControlFlowDead;
      markForReplace = true;
    }
  }
  if (data.value.kind === StmtOrExprKind.Expr) {
    const wasAnonymousNamedExpr = getValueOfStmtOrExpr(data.value).isAnonymousNamed();
    // Propagate `"default"` as the class name for anonymous decorated
    // class expressions so standard-decorator lowering sees it.
    const prevDecoratorClassName = p.decoratorClassName;
    let holds = wasAnonymousNamedExpr;
    if (holds) {
      // `--minify-syntax` drops an unused name. The value would then be named after the generated binding.
      holds = getValueOfStmtOrExpr(data.value).data.kind === AstExprDataKind.EClass;
    }
    if (holds && storeRefAsPtr<Pinned<AstGClass>>(dataEClass(getValueOfStmtOrExpr(data.value).data)!)!.shouldLowerStandardDecorators)
      p.decoratorClassName = CLAUSE_ITEM_DEFAULT_ALIAS;
    const data2 = getValueOfStmtOrExpr(data.value).data;
    const locRef =
      data2.kind === AstExprDataKind.EFunction
        ? storeRefAsPtr<Pinned<EFunction>>(data2.value)!.func.name
        : data2.kind === AstExprDataKind.EClass
          ? storeRefAsPtr<Pinned<AstGClass>>(data2.value)!.className
          : null;
    const exprName = locRef !== null && !p.options.features.minifyIdentifiers ? locRef : null;
    const ref = new Ref<Expr>(getValueOfStmtOrExpr(data.value));
    visitExpr(p, ref);
    data.value = { kind: StmtOrExprKind.Expr, value: ref.value } as StmtOrExpr;
    const data3 = getValueOfStmtOrExpr(data.value).data;
    done2: {
      if (data3.kind === AstExprDataKind.EFunction) {
        const func = data3.value;
        if (storeRefAsPtr<Pinned<EFunction>>(func)!.func.name === null) {
          storeRefAsPtr<Pinned<EFunction>>(func)!.func.name = exprName;
          break done2;
        }
      }
      if (data3.kind === AstExprDataKind.EClass) {
        const class_ = data3.value;
        if (storeRefAsPtr<Pinned<AstGClass>>(class_)!.className === null) storeRefAsPtr<Pinned<AstGClass>>(class_)!.className = exprName;
      }
    }
    p.decoratorClassName = prevDecoratorClassName;
    if (p.isControlFlowDead) {
      p.isControlFlowDead = origDead;
      p.inDeletedExport = origInDeleted;
      // The value removed by a `replaceExports` entry is dead code, but the export the entry injects isn't.
      if (markForReplace && !origDead) {
        const ptr = p.options.features.replaceExports.getPtr(letters("default"));
        if (ptr !== null) {
          const entry = cloneReplaceableExport(ptr);
          if (!replaceableExportIsReplace(entry)) injectReplacementExport(p, stmts, REF_NONE, LOC_EMPTY, entry);
        }
      }
      // scopeguard can't borrow `p` across the body; restructured to a tail
      // closure invoked at every return site below. Guard on `isSymbol()`
      // because early returns can reach this before the parse-time name
      // ref (SourceContentsSlice/AllocatedName) has been rewritten.
      if (refIsSymbol(data.defaultName.ref_)) recordDeclaredSymbol(p, data.defaultName.ref_);
      return;
    }
    // Optionally preserve the name
    data.value = {
      kind: StmtOrExprKind.Expr,
      value: maybeKeepExprSymbolName(p, getValueOfStmtOrExpr(data.value), CLAUSE_ITEM_DEFAULT_ALIAS, wasAnonymousNamedExpr),
    } as StmtOrExpr;
    // Discard type-only export default statements
    if (p.typescript) {
      const data2 = getValueOfStmtOrExpr(data.value).data;
      if (data2.kind === AstExprDataKind.EIdentifier) {
        const ident = data2.value;
        if (!refIsSourceContentsSlice(ident)) {
          const symbol = p.symbols.room[refInnerIndex(ident)];
          if (symbol.kind === AstSymbolKind.Unbound) {
            const originalName = symbol.originalName;
            const x = p.localTypeNames.inner.get(originalName);
            if (x !== null && x === true) {
              // the name points to a type — don't try to declare
              // this symbol, drop the statement.
              data.defaultName = data.defaultName.withRef(REF_NONE);
              p.isControlFlowDead = origDead;
              p.inDeletedExport = origInDeleted;
              if (markForReplace && !origDead) {
                const ptr = p.options.features.replaceExports.getPtr(letters("default"));
                if (ptr !== null) {
                  const entry = cloneReplaceableExport(ptr);
                  if (!replaceableExportIsReplace(entry)) injectReplacementExport(p, stmts, REF_NONE, LOC_EMPTY, entry);
                }
              }
              if (refIsSymbol(data.defaultName.ref_)) recordDeclaredSymbol(p, data.defaultName.ref_);
              return;
            }
          }
        }
      }
    }
    if (!refIsSymbol(data.defaultName.ref_)) data.defaultName = createDefaultName(p, getValueOfStmtOrExpr(data.value).loc);
    const shouldEmitTempVar =
      p.options.features.reactFastRefresh &&
      holdsFor(
        getValueOfStmtOrExpr(data.value).data,
        data2 =>
          data2.kind === AstExprDataKind.EArrow ||
          (data2.kind === AstExprDataKind.ECall && makesReactComponent(p, getValueOfStmtOrExpr(data.value))),
      );
    if (shouldEmitTempVar) {
      // declare a temporary ref for this
      const tempId = generateTempRef(p, letters("default_export"));
      vecAppend<AstRef>(curScope(p).generated, tempId);
      const valueExpr = getValueOfStmtOrExpr(data.value);
      const decls = pinned(vecFromSlice_Decl([new Decl(Binding.alloc(pinned(new Identifier(tempId)), stmt.value.loc), valueExpr)]));
      stmts.push(Stmt.alloc(pinned(new Local(AstSKind.KConst, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), stmt.value.loc));
      data.value = { kind: StmtOrExprKind.Expr, value: Expr.initIdentifier(tempId, stmt.value.loc) } as StmtOrExpr;
      emitReactRefreshRegister(p, stmts, letters("default"), tempId, ReactRefreshExportKind.Default);
    }
    if (serverComponentsModeWrapsExports(p.options.features.serverComponents)) {
      data.value = {
        kind: StmtOrExprKind.Expr,
        value: wrapValueForServerComponentReference(p, getValueOfStmtOrExpr(data.value), letters("default")),
      } as StmtOrExpr;
    }
    // If there are lowered "using" declarations, change this into a "var"
    if (currentScope(p).parent === null && p.willWrapModuleInTryCatchForUsing) {
      stmts.reserve(2);
      const decls = pinned(vecInitCapacity<Pinned<Decl>>(1));
      vecAppend2(
        decls,
        pinned(new Decl(pB(p, pinned(new Identifier(data.defaultName.ref_)), data.defaultName.loc), getValueOfStmtOrExpr(data.value))),
      );
      stmts.push(pS(p, pinned(new Local(AstSKind.KVar, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), stmt.value.loc));
      const items: Lasting<Pinned<ClauseItem>[]> = [
        alloc2<Pinned<ClauseItem>>(
          new ClauseItem(/* alias */ letters("default"), data.defaultName.loc, data.defaultName, /* originalName */ emptyArenaStr()),
        ),
      ];
      stmts.push(pS(p, pinned(new ExportClause(items, false)), stmt.value.loc));
    }
    if (markForReplace) {
      const ptr = p.options.features.replaceExports.getPtr(letters("default"));
      if (ptr === null) unreachable();
      const entry = cloneReplaceableExport(ptr);
      if (entry.kind === ReplaceableExportKind.Replace) {
        const replaceExpr = entry.value;
        data.value = { kind: StmtOrExprKind.Expr, value: replaceExpr } as StmtOrExpr;
      } else {
        injectReplacementExport(p, stmts, REF_NONE, LOC_EMPTY, entry);
        p.isControlFlowDead = origDead;
        p.inDeletedExport = origInDeleted;
        if (refIsSymbol(data.defaultName.ref_)) recordDeclaredSymbol(p, data.defaultName.ref_);
        return;
      }
    }
  } else {
    const s2Loc = getValueOfStmtOrExpr_2(data.value).loc;
    const s2Data = getValueOfStmtOrExpr_2(data.value).data;
    const s2Copy = getValueOfStmtOrExpr_2(data.value);
    if (s2Data.kind === AstStmtDataKind.SFunction) {
      const funcRef = s2Data.value;
      const func = storeRefAsPtr<Pinned<SFunction>>(funcRef)!;
      const funcLoc = func.func.name;
      let name: Bytes;
      if (funcLoc !== null) {
        name = loadNameFromRef(p, funcLoc.ref_);
      } else {
        func.func.name = data.defaultName;
        name = CLAUSE_ITEM_DEFAULT_ALIAS;
      }
      const reactHookData: Gc<Ref<Pinned<HookContext> | null>> = new Ref<Pinned<HookContext> | null>(null);
      const prev = p.reactRefresh.hookCtxStorage;
      p.reactRefresh.hookCtxStorage = reactHookData;
      if (p.reactCompiler !== null) {
        const funcName = func.func.name;
        p.reactCompilerCandidateName = funcName !== null && !isSame(name, CLAUSE_ITEM_DEFAULT_ALIAS) ? funcName.ref_ : null;
      }
      const openParensLoc = func.func.openParensLoc;
      const old = pinned(func.func.moved());
      func.func.become(Fn.default());
      func.func.become(visitFunc(p, old, openParensLoc, false));
      p.reactCompilerCandidateName = null;
      if (p.isControlFlowDead) {
        p.reactRefresh.hookCtxStorage = prev;
        p.isControlFlowDead = origDead;
        p.inDeletedExport = origInDeleted;
        if (markForReplace && !origDead) {
          const ptr = p.options.features.replaceExports.getPtr(letters("default"));
          if (ptr !== null) {
            const entry = cloneReplaceableExport(ptr);
            if (!replaceableExportIsReplace(entry)) injectReplacementExport(p, stmts, REF_NONE, LOC_EMPTY, entry);
          }
        }
        if (refIsSymbol(data.defaultName.ref_)) recordDeclaredSymbol(p, data.defaultName.ref_);
        return;
      }
      if (!refIsSymbol(data.defaultName.ref_)) data.defaultName = createDefaultName(p, stmt.value.loc);
      // Capture the original function name before any `mem::take` below resets
      // `func.func` to its default; the name is needed for the
      // react_fast_refresh temp-var emission that follows.
      const funcName = func.func.name;
      const hook = reactHookData.value;
      if (hook !== null) {
        stmts.push(getReactRefreshHookSignalDecl(p, hook.signatureCb));
        const old = pinned(func.func.moved());
        func.func.become(Fn.default());
        const funcExpr = newExpr(p, pinned(new EFunction(old.moved())), stmt.value.loc, ownIntoDataStore);
        data.value = { kind: StmtOrExprKind.Expr, value: getReactRefreshHookSignalInit(p, hook, funcExpr) } as StmtOrExpr;
      }
      if (markForReplace) {
        const ptr = p.options.features.replaceExports.getPtr(letters("default"));
        if (ptr === null) unreachable();
        const entry = cloneReplaceableExport(ptr);
        if (entry.kind === ReplaceableExportKind.Replace) {
          const replaceExpr = entry.value;
          data.value = { kind: StmtOrExprKind.Expr, value: replaceExpr } as StmtOrExpr;
        } else {
          injectReplacementExport(p, stmts, REF_NONE, LOC_EMPTY, entry);
          p.reactRefresh.hookCtxStorage = prev;
          p.isControlFlowDead = origDead;
          p.inDeletedExport = origInDeleted;
          if (refIsSymbol(data.defaultName.ref_)) recordDeclaredSymbol(p, data.defaultName.ref_);
          return;
        }
      }
      if (p.options.features.reactFastRefresh && (ReactRefresh.isComponentishName(name) || isSame(name, CLAUSE_ITEM_DEFAULT_ALIAS))) {
        // If server components or react refresh had wrapped the value (convert to .expr)
        // then a temporary variable must be emitted.
        //
        // > export default _s(function App() { ... }, "...")
        // > $RefreshReg(App, "App.tsx:default")
        //
        // > const default_export = _s(function App() { ... }, "...")
        // > export default default_export;
        // > $RefreshReg(default_export, "App.tsx:default")
        const x = data.value;
        let ref_: AstRef;
        if (x.kind === StmtOrExprKind.Expr) {
          const e = x.value;
          let refToUse: AstRef;
          block2: {
            if (funcName !== null) {
              // Input:
              //
              //  export default function Foo() {}
              //
              // Output:
              //
              //  const Foo = _s(function Foo() {})
              //  export default Foo;
              const r = refToNullable(funcName.ref_);
              if (r !== null) {
                refToUse = r;
                break block2;
              }
            }
            const tempId = generateTempRef(p, letters("default_export"));
            vecAppend<AstRef>(curScope(p).generated, tempId);
            refToUse = tempId;
            break block2;
          }
          const decls = pinned(vecFromSlice_Decl([new Decl(Binding.alloc(pinned(new Identifier(refToUse)), stmt.value.loc), e)]));
          stmts.push(
            Stmt.alloc(pinned(new Local(AstSKind.KConst, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), stmt.value.loc),
          );
          data.value = { kind: StmtOrExprKind.Expr, value: Expr.initIdentifier(refToUse, stmt.value.loc) } as StmtOrExpr;
          ref_ = refToUse;
        } else {
          ref_ = data.defaultName.ref_;
        }
        if (serverComponentsModeWrapsExports(p.options.features.serverComponents)) {
          const x = data.value;
          let inner: Expr;
          if (x.kind === StmtOrExprKind.Expr) {
            inner = x.value;
          } else {
            const old = pinned(func.func.moved());
            func.func.become(Fn.default());
            inner = newExpr(p, pinned(new EFunction(old.moved())), stmt.value.loc, ownIntoDataStore);
          }
          data.value = {
            kind: StmtOrExprKind.Expr,
            value: wrapValueForServerComponentReference(p, inner, letters("default")),
          } as StmtOrExpr;
        }
        stmts.push(stmt.value);
        emitReactRefreshRegister(p, stmts, name, ref_, ReactRefreshExportKind.Default);
      } else {
        if (serverComponentsModeWrapsExports(p.options.features.serverComponents)) {
          const old = pinned(func.func.moved());
          func.func.become(Fn.default());
          const funcExpr = newExpr(p, pinned(new EFunction(old.moved())), stmt.value.loc, ownIntoDataStore);
          data.value = {
            kind: StmtOrExprKind.Expr,
            value: wrapValueForServerComponentReference(p, funcExpr, letters("default")),
          } as StmtOrExpr;
        }
        stmts.push(stmt.value);
      }
      p.reactRefresh.hookCtxStorage = prev;
      p.isControlFlowDead = origDead;
      p.inDeletedExport = origInDeleted;
      if (refIsSymbol(data.defaultName.ref_)) recordDeclaredSymbol(p, data.defaultName.ref_);
      return;
    }
    if (s2Data.kind === AstStmtDataKind.SClass) {
      const classRef = s2Data.value;
      const class_ = storeRefAsPtr<Pinned<AstSClass>>(classRef)!;
      visitClass(p, s2Loc, class_.class_, data.defaultName.ref_, false);
      if (p.isControlFlowDead) {
        p.isControlFlowDead = origDead;
        p.inDeletedExport = origInDeleted;
        if (markForReplace && !origDead) {
          const ptr = p.options.features.replaceExports.getPtr(letters("default"));
          if (ptr !== null) {
            const entry = cloneReplaceableExport(ptr);
            if (!replaceableExportIsReplace(entry)) injectReplacementExport(p, stmts, REF_NONE, LOC_EMPTY, entry);
          }
        }
        if (refIsSymbol(data.defaultName.ref_)) recordDeclaredSymbol(p, data.defaultName.ref_);
        return;
      }
      if (markForReplace) {
        const ptr = p.options.features.replaceExports.getPtr(letters("default"));
        if (ptr === null) unreachable();
        const entry = cloneReplaceableExport(ptr);
        if (entry.kind === ReplaceableExportKind.Replace) {
          const replaceExpr = entry.value;
          data.value = { kind: StmtOrExprKind.Expr, value: replaceExpr } as StmtOrExpr;
        } else {
          injectReplacementExport(p, stmts, REF_NONE, LOC_EMPTY, entry);
          p.isControlFlowDead = origDead;
          p.inDeletedExport = origInDeleted;
          if (refIsSymbol(data.defaultName.ref_)) recordDeclaredSymbol(p, data.defaultName.ref_);
          return;
        }
      }
      if (!refIsSymbol(data.defaultName.ref_)) data.defaultName = createDefaultName(p, stmt.value.loc);
      // We only inject a name into classes when decorator lowering
      // needs one: legacy TS decorators (`hasDecorators`) or
      // standard decorator lowering, which also covers classes with
      // only auto-accessor fields and no decorators.
      if (class_.class_.hasDecorators || class_.class_.shouldLowerStandardDecorators) {
        if (class_.class_.className === null || refIsEmpty(class_.class_.className.ref_)) class_.class_.className = data.defaultName;
      }
      // Lower the class (handles both TS legacy and standard decorators).
      // Standard decorator lowering may produce prefix statements
      // (variable declarations) before the class statement.
      const classStmts = lowerClass(p, { kind: StmtOrExprKind.Stmt, value: s2Copy });
      // Find the s_class statement in the returned list
      let classStmtIdx: usize = 0;
      for (let idx = 0; idx < classStmts.length; idx++) {
        const cs = classStmts[idx];
        if (cs.data.kind === AstStmtDataKind.SClass) {
          classStmtIdx = idx;
          break;
        }
      }
      // Emit any prefix statements before the export default
      stmts.add(subarray(classStmts, 0, classStmtIdx));
      data.value = { kind: StmtOrExprKind.Stmt, value: classStmts[classStmtIdx] } as StmtOrExpr;
      stmts.push(stmt.value);
      // Emit any suffix statements after the export default
      if (classStmtIdx + 1 < classStmts.length) stmts.add(subarray(classStmts, classStmtIdx + 1));
      if (serverComponentsModeWrapsExports(p.options.features.serverComponents)) {
        // `data.value` is mutated *after* pushing `stmt`; the pushed
        // stmt still observes the write because `data` is an arena
        // backref shared with the pushed copy.
        const old = pinned(class_.class_.moved());
        class_.class_.become(AstGClass.default());
        const classExpr = newExpr(p, old, stmt.value.loc, ownIntoDataStore);
        data.value = {
          kind: StmtOrExprKind.Expr,
          value: wrapValueForServerComponentReference(p, classExpr, letters("default")),
        } as StmtOrExpr;
      }
      p.isControlFlowDead = origDead;
      p.inDeletedExport = origInDeleted;
      if (refIsSymbol(data.defaultName.ref_)) recordDeclaredSymbol(p, data.defaultName.ref_);
      return;
    }
  }
  stmts.push(stmt.value);
  p.isControlFlowDead = origDead;
  p.inDeletedExport = origInDeleted;
  if (refIsSymbol(data.defaultName.ref_)) recordDeclaredSymbol(p, data.defaultName.ref_);
}

function sFunction<TYPESCRIPT extends boolean>(
  p: P<TYPESCRIPT, false>,
  stmts: Pinned<Vec<Stmt>>,
  stmt: Ref<Stmt>,
  data: Pinned<SFunction>,
): void {
  // We mark it as dead, but the value may not actually be dead
  // We just want to be sure to not increment the usage counts for anything in the function
  const markAsDead =
    p.options.features.deadCodeElimination &&
    (data.func.flags & (1 << FlagsFunction.IsExport)) !== 0 &&
    p.options.features.replaceExports.count() > 0 &&
    p.enclosingNamespaceArgRef === null &&
    isExportToEliminate(p, data.func.name!.ref_);
  const { isControlFlowDead: originalIsDead, inDeletedExport: originalInDeleted } = p;
  if (markAsDead) {
    p.isControlFlowDead = true;
    p.inDeletedExport = true;
  }
  // Unconditionally point p.react_refresh.hook_ctx_storage at this stack-local
  // before visit_func and restore it afterwards. Field is `Option<NonNull<_>>`
  // (Copy), so save/set/restore are trivial; no `'a` constraint to fight.
  const reactHookData: Gc<Ref<Pinned<HookContext> | null>> = new Ref<Pinned<HookContext> | null>(null);
  const prevHookStorage = p.reactRefresh.hookCtxStorage;
  p.reactRefresh.hookCtxStorage = reactHookData;
  if (p.reactCompiler !== null) {
    const name = data.func.name;
    p.reactCompilerCandidateName = name !== null ? name.ref_ : null;
  }
  const openParensLoc = data.func.openParensLoc;
  const thisExprCountBefore = p.thisExprCount;
  const old = pinned(data.func.moved());
  data.func.become(Fn.default());
  data.func.become(visitFunc(p, old, openParensLoc, false));
  p.inDeletedExport = originalInDeleted;
  p.reactCompilerCandidateName = null;
  const nameRef = data.func.name!.ref_;
  if (p.thisExprCount === thisExprCountBefore) p.symbols.room[refInnerIndex(nameRef)].setCallIgnoresThis(true);
  const nameSymbol = p.symbols.room[refInnerIndex(nameRef)];
  const originalName = nameSymbol.originalName;
  const removeOverwritten = nameSymbol.removeOverwrittenFunctionDeclaration();
  // Handle exporting this function from a namespace
  if ((data.func.flags & (1 << FlagsFunction.IsExport)) !== 0 && p.enclosingNamespaceArgRef !== null) {
    data.func.flags = data.func.flags & ~(1 << FlagsFunction.IsExport) & 255;
    const enclosingNamespaceArgRef = p.enclosingNamespaceArgRef!;
    stmts.reserve(3);
    stmts.push(stmt.value);
    const funcName = data.func.name!;
    stmts.push(
      Stmt.assign(
        newExpr(
          p,
          pinned(
            new Dot(
              /* target */ Expr.initIdentifier(enclosingNamespaceArgRef, stmt.value.loc),
              originalName,
              funcName.loc,
              /* optionalChain */ null,
              /* canBeRemovedIfUnused */ false,
              /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
              /* isImportPropertyUse */ false,
            ),
          ),
          stmt.value.loc,
          ownIntoDataStore,
        ),
        Expr.initIdentifier(funcName.ref_, funcName.loc),
      ),
    );
  } else if (!markAsDead) {
    if (removeOverwritten) {
      // restore on early return.
      p.reactRefresh.hookCtxStorage = prevHookStorage;
      if (markAsDead) p.isControlFlowDead = originalIsDead;
      return;
    }
    if (serverComponentsModeWrapsExports(p.options.features.serverComponents) && (data.func.flags & (1 << FlagsFunction.IsExport)) !== 0) {
      // Convert this into `export var <name> = registerClientReference(<func>, ...);`
      const name = data.func.name!;
      // From the inner scope, have code reference the wrapped function.
      data.func.name = null as LocRef | null;
      const old = pinned(data.func.moved());
      data.func.become(Fn.default());
      const funcExpr = newExpr(p, pinned(new EFunction(old.moved())), stmt.value.loc, ownIntoDataStore);
      const wrapped = wrapValueForServerComponentReference(p, funcExpr, originalName);
      const binding = pB(p, pinned(new Identifier(nameRef)), name.loc);
      const decls = pinned(vecFromSlice_Decl([new Decl(binding, wrapped)]));
      stmts.push(pS(p, pinned(new Local(AstSKind.KVar, decls.moved(), /* isExport */ true, LocalOrigin.Normal)), stmt.value.loc));
    } else {
      stmts.push(stmt.value);
    }
  } else if (markAsDead) {
    const ptr = p.options.features.replaceExports.getPtr(originalName);
    if (ptr !== null) {
      const replacement = cloneReplaceableExport(ptr);
      injectReplacementExport(p, stmts, nameRef, data.func.name!.loc, replacement);
    }
  }
  let rr: true | ThrownJsParserErrorError = true;
  if (p.options.features.reactFastRefresh) {
    const hook = reactHookData.value;
    if (hook !== null) {
      stmts.push(getReactRefreshHookSignalDecl(p, hook.signatureCb));
      const init = getReactRefreshHookSignalInit(p, hook, Expr.initIdentifier(nameRef, LOC_EMPTY));
      stmts.push(pS(p, pinned(new SExpr(init, false)), LOC_EMPTY));
    }
    if (storeRefEq(p.currentScope, p.moduleScope)) {
      // Restore hook_ctx_storage/is_control_flow_dead before propagating Err so the
      // stack-local `reactHookData` ptr is never left in p.react_refresh on the OOM path.
      rr = failureOf(
        () => handleReactRefreshRegister(p, stmts, originalName, nameRef, ReactRefreshExportKind.Named),
        ThrownJsParserErrorError,
      );
    }
  }
  p.reactRefresh.hookCtxStorage = prevHookStorage;
  if (markAsDead) p.isControlFlowDead = originalIsDead;
  if (rr instanceof ThrownJsParserErrorError) throw rr;
}

function sClass<TYPESCRIPT extends boolean>(
  p: P<TYPESCRIPT, false>,
  stmts: Pinned<Vec<Stmt>>,
  stmt: Ref<Stmt>,
  data: Pinned<AstSClass>,
): void {
  const markAsDead =
    p.options.features.deadCodeElimination &&
    data.isExport &&
    p.options.features.replaceExports.count() > 0 &&
    p.enclosingNamespaceArgRef === null &&
    isExportToEliminate(p, data.class_.className!.ref_);
  const { isControlFlowDead: originalIsDead, inDeletedExport: originalInDeleted } = p;
  if (markAsDead) {
    p.isControlFlowDead = true;
    p.inDeletedExport = true;
  }
  visitClass(p, stmt.value.loc, data.class_, REF_NONE, false);
  p.inDeletedExport = originalInDeleted;
  // Remove the export flag inside a namespace
  const wasExportInsideNamespace = data.isExport && p.enclosingNamespaceArgRef !== null;
  if (wasExportInsideNamespace) data.isExport = false;
  // Lower class field syntax for browsers that don't support it
  const lowered = lowerClass(p, { kind: StmtOrExprKind.Stmt, value: stmt.value });
  if (!markAsDead || wasExportInsideNamespace) {
    // Lower class field syntax for browsers that don't support it
    stmts.add(lowered);
  } else {
    const ref_ = data.class_.className!.ref_;
    const name = loadNameFromRef(p, ref_);
    const ptr = p.options.features.replaceExports.getPtr(name);
    if (ptr !== null) {
      const replacement = cloneReplaceableExport(ptr);
      if (injectReplacementExport(p, stmts, ref_, data.class_.className!.loc, replacement)) p.isControlFlowDead = originalIsDead;
    }
  }
  // Handle exporting this class from a namespace
  if (wasExportInsideNamespace) {
    const className = data.class_.className!;
    const classNameRef = className.ref_;
    const originalName = p.symbols.room[refInnerIndex(classNameRef)].originalName;
    stmts.push(
      Stmt.assign(
        newExpr(
          p,
          pinned(
            new Dot(
              /* target */ Expr.initIdentifier(p.enclosingNamespaceArgRef!, stmt.value.loc),
              originalName,
              className.loc,
              /* optionalChain */ null,
              /* canBeRemovedIfUnused */ false,
              /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
              /* isImportPropertyUse */ false,
            ),
          ),
          stmt.value.loc,
          ownIntoDataStore,
        ),
        Expr.initIdentifier(classNameRef, className.loc),
      ),
    );
  }
  if (markAsDead) p.isControlFlowDead = originalIsDead;
}

function sLocal<TYPESCRIPT extends boolean>(
  p: P<TYPESCRIPT, false>,
  stmts: Pinned<Vec<Stmt>>,
  stmt: Ref<Stmt>,
  data: Pinned<Local>,
  wasAfterAfterConstLocalPrefix: boolean,
): void {
  // TODO: Silently remove unsupported top-level "await" in dead code branches
  // (this was from 'await using' syntax)
  // Local statements do not end the const local prefix
  curScope(p).isAfterConstLocalPrefix = wasAfterAfterConstLocalPrefix;
  // visit_decls returns the surviving decl count; truncate `data.decls.len` to it.
  let newLen: usize;
  if (!(data.isExport && p.options.features.replaceExports.entries.inner.len() > 0)) {
    newLen = visitDecls(p, vecSliceMut(data.decls), data.kind, data.isExport, false);
  } else {
    if (p.enclosingNamespaceArgRef === null) {
      for (const decl of vecSlice<Vec<Pinned<Decl>>, Pinned<Decl>>(data.decls)) {
        const declData = decl.binding.data;
        if (declData.kind === BKind.BIdentifier) {
          const id = declData.value;
          const entry = p.options.features.replaceExports.getPtr(loadNameFromRef(p, storeRefAsPtr<Pinned<Identifier>>(id)!.ref));
          if (entry !== null && replaceableExportInjectsDefault(entry)) {
            const entry2 = cloneReplaceableExport(entry);
            injectReplacementExport(p, stmts, REF_NONE, decl.binding.loc, entry2);
          }
        }
      }
    }
    newLen = visitDecls(p, vecSliceMut(data.decls), data.kind, data.isExport, true);
  }
  // Drop the whole statement when every decl was
  // eliminated; otherwise we'd emit an empty `var;`/`let;`/`const;`.
  if (vecLenU32(data.decls) > 0 && newLen === 0) return;
  data.decls.truncate(newLen);
  // Handle being exported inside a namespace
  if (data.isExport && p.enclosingNamespaceArgRef !== null) {
    for (const d of vecSlice<Vec<Pinned<Decl>>, Pinned<Decl>>(data.decls)) {
      const val = d.value;
      if (val !== null) {
        recordUsage(p, p.enclosingNamespaceArgRef);
        // TODO: is it necessary to lowerAssign? why does esbuild do it _most_ of the time?
        const lhs = Binding.toExpr(d.binding, p, wrapIdentifierNamespace);
        stmts.push(pS(p, pinned(new SExpr(Expr.assign(lhs, val), false)), stmt.value.loc));
      }
    }
    return;
  }
  // Optimization: Avoid unnecessary "using" machinery by changing ones
  // initialized to "null" or "undefined" into a normal variable. Note that
  // "await using" still needs the "await", so we can't do it for those.
  if (p.options.features.minifySyntax && data.kind === AstSKind.KUsing) {
    data.kind = AstSKind.KLet;
    for (const d of vecSlice<Vec<Pinned<Decl>>, Pinned<Decl>>(data.decls)) {
      const val = d.value;
      if (val !== null) {
        if (val.data.kind !== AstExprDataKind.ENull && (val.data as AstExprData).kind !== AstExprDataKind.EUndefined) {
          data.kind = AstSKind.KUsing;
          break;
        }
      }
    }
  }
  // We must relocate vars in order to safely handle removing if/else depending on NODE_ENV.
  // Edgecase:
  //  `export var` is skipped because it's unnecessary. That *should* be a noop, but it loses the `isExport` flag if we're in HMR.
  const kind = selectLocalKind(p, data.kind);
  if (kind === AstSKind.KVar && !data.isExport) {
    const relocated = maybeRelocateVarsToTopLevel(p, vecSlice<Vec<Pinned<Decl>>, Pinned<Decl>>(data.decls), RelocateVarsMode.Normal);
    if (relocated.ok) {
      const newStmt = relocated.stmt;
      if (newStmt !== null) stmts.push(newStmt);
      return;
    }
  }
  data.kind = kind;
  stmts.push(stmt.value);
  if (p.options.features.reactFastRefresh && storeRefEq(p.currentScope, p.moduleScope)) {
    for (const decl of vecSlice<Vec<Pinned<Decl>>, Pinned<Decl>>(data.decls)) {
      const val = decl.value;
      if (val !== null) {
        if (!!makesReactComponent(p, val)) {
          const data = decl.binding.data;
          if (data.kind === BKind.BIdentifier) {
            const id = storeRefAsPtr<Pinned<Identifier>>(data.value)!.ref;
            const originalName = p.symbols.room[refInnerIndex(id)].originalName;
            handleReactRefreshRegister(p, stmts, originalName, id, ReactRefreshExportKind.Named);
          }
        }
      }
    }
  }
  if (data.isExport && serverComponentsModeWrapsExports(p.options.features.serverComponents)) {
    for (const decl of vecSliceMut(data.decls)) {
      const val = decl.value;
      if (val !== null) {
        const data = decl.binding.data;
        if (data.kind === BKind.BIdentifier) {
          const id = storeRefAsPtr<Pinned<Identifier>>(data.value)!.ref;
          const originalName = p.symbols.room[refInnerIndex(id)].originalName;
          decl.value = wrapValueForServerComponentReference(p, val, originalName);
        }
      }
    }
  }
}

function sBreak<TYPESCRIPT extends boolean>(p: P<TYPESCRIPT, false>, stmts: Pinned<Vec<Stmt>>, stmt: Ref<Stmt>, data: Pinned<Break>): void {
  if (data.label !== null) {
    const name = loadNameFromRef(p, data.label.ref_);
    const res = findLabelSymbol(p, data.label.loc, name);
    if (res.found) data.label = data.label.withRef(res.ref);
    else data.label = null;
  } else if (!p.fnOrArrowDataVisit.isInsideLoop && !p.fnOrArrowDataVisit.isInsideSwitch) {
    const r = rangeOfIdentifier(p.source, stmt.value.loc);
    pLog(p).addRangeError(p.source, r, letters('Cannot use "break" here'));
  }
  stmts.push(stmt.value);
}

function sContinue<TYPESCRIPT extends boolean>(
  p: P<TYPESCRIPT, false>,
  stmts: Pinned<Vec<Stmt>>,
  stmt: Ref<Stmt>,
  data: Pinned<Continue>,
): void {
  if (data.label !== null) {
    const name = loadNameFromRef(p, data.label.ref_);
    const res = findLabelSymbol(p, data.label.loc, name);
    data.label = data.label.withRef(res.ref);
    if (res.found && !res.isLoop) {
      const r = rangeOfIdentifier(p.source, stmt.value.loc);
      pLog(p).addRangeErrorFmt(p.source, r, `Cannot "continue" to label ${asUtf8(name)}`);
    }
  } else if (!p.fnOrArrowDataVisit.isInsideLoop) {
    const r = rangeOfIdentifier(p.source, stmt.value.loc);
    pLog(p).addRangeError(p.source, r, letters('Cannot use "continue" here'));
  }
  stmts.push(stmt.value);
}

function sLabel<TYPESCRIPT extends boolean>(p: P<TYPESCRIPT, false>, stmts: Pinned<Vec<Stmt>>, stmt: Ref<Stmt>, data: Pinned<Label>): void {
  unfailing(() => pushScopeForVisitPass(p, AstScopeKind.Label, stmt.value.loc), ThrownJsParserErrorError);
  const name = loadNameFromRef(p, data.name.ref_);
  if (isStrictModeReservedWord(name))
    markFeatureUnderKeptDirective(p, StrictModeFeature.ReservedWord, rangeOfIdentifier(p.source, data.name.loc), name);
  const ref_ = newSymbol(p, AstSymbolKind.Label, name);
  data.name = data.name.withRef(ref_);
  curScope(p).labelRef = ref_;
  switch (data.stmt.data.kind) {
    case AstStmtDataKind.SFor:
    case AstStmtDataKind.SForIn:
    case AstStmtDataKind.SForOf:
    case AstStmtDataKind.SWhile:
    case AstStmtDataKind.SDoWhile:
      curScope(p).labelStmtIsLoop = true;
      break;
  }
  data.stmt = visitSingleStmt(p, data.stmt, StmtsKind.None);
  popScope(p);
  stmts.push(stmt.value);
}

function sExpr<TYPESCRIPT extends boolean>(p: P<TYPESCRIPT, false>, stmts: Pinned<Vec<Stmt>>, stmt: Ref<Stmt>, data: Pinned<SExpr>): void {
  const shouldTrimPrimitive = p.options.features.deadCodeElimination && p.options.features.minifySyntax && data.value.isPrimitiveLiteral();
  p.stmtExprValue = data.value.data;
  const isTopLevel = storeRefEq(p.currentScope, p.moduleScope) && !p.isInsideSingleStmtBody;
  if (p.options.features.unwrapCommonjsToEsm)
    p.commonjsNamedExportsNeedsConversion = isTopLevel ? 0xffffffff : p.commonjsNamedExportsNeedsConversion;
  const thisExprCountBefore = p.thisExprCount;
  const ref = new Ref<Expr>(data.value);
  visitExpr(p, ref);
  data.value = ref.value;
  // `import(x);` / `await import(x);` / `[await] import(x).catch(..);` /
  // `require(x);` / `await require(x);` as a statement: the namespace is
  // never looked at (an awaited `require()` result only has its `then`
  // read), so the importee is loaded for its side effects only.
  if (p.options.bundle) {
    const statementNamespace = bareStatementNamespace(data.value.data);
    switch (statementNamespace.kind) {
      case BareStatementNamespaceKind.Import: {
        const ns = statementNamespace.value;
        noteTrackedNamespaceUse(p, ns);
        break;
      }
      case BareStatementNamespaceKind.Require: {
        const { first: req, second: awaited } = statementNamespace;
        const ns = requireNamespaceRef(p, req);
        if (ns !== null && awaited) p.importItemsForNamespace.getMut(ns)!.put(letters("then"), new LocRef(stmt.value.loc, REF_NONE));
        break;
      }
      case BareStatementNamespaceKind.None:
        break;
    }
  }
  if (shouldTrimPrimitive && data.value.isPrimitiveLiteral()) {
    // `p.stmtExprValue` is reset to EMissing at every return below.
    p.stmtExprValue = { kind: AstExprDataKind.EMissing, value: new Missing() } as AstExprData;
    return;
  }
  // simplify unused
  const simplified = sideEffectsSimplifyUnusedExpr(p, data.value);
  if (simplified === null) {
    p.stmtExprValue = { kind: AstExprDataKind.EMissing, value: new Missing() } as AstExprData;
    return;
  }
  data.value = simplified;
  if (p.options.features.unwrapCommonjsToEsm) {
    if (isTopLevel) {
      if (data.value.data.kind === AstExprDataKind.EBinary) {
        const toConvert = p.commonjsNamedExportsNeedsConversion;
        if (toConvert !== 0xffffffff) {
          p.commonjsNamedExportsNeedsConversion = 0xffffffff;
          const data2 = data.value.data as AstExprData;
          if (data2.kind === AstExprDataKind.EBinary) {
            const binRef = data2.value;
            const bin = storeRefAsPtr<Pinned<Binary>>(binRef)!;
            if (bin.op === Code.BinAssign && bin.left.data.kind === AstExprDataKind.ECommonjsExportIdentifier) {
              // last entry's value — `keys()` borrows the map; wrap as
              // `StoreStr` so the borrow is detached before re-borrowing
              // `commonjsNamedExports` mutably below.
              const key = p.commonjsNamedExports.inner.getKeys()[toConvert];
              const data = bin.right.data;
              let declValue: CommonJSExportValue;
              if (
                (data.kind === AstExprDataKind.EArrow || data.kind === AstExprDataKind.EFunction) &&
                p.thisExprCount === thisExprCountBefore
              ) {
                declValue = { kind: CommonJSExportValueKind.FunctionIgnoringThis };
              } else if (data.kind === AstExprDataKind.EIdentifier) {
                declValue = { kind: CommonJSExportValueKind.Identifier, value: data.value };
              } else {
                declValue = { kind: CommonJSExportValueKind.Other };
              }
              const last = p.commonjsNamedExports.inner.valuesMut()[toConvert];
              if (last.needsDecl) {
                last.needsDecl = false;
                last.declValue = declValue;
                const lastLoc = last.locRef.loc;
                const decls = pinned(vecInitCapacity<Pinned<Decl>>(1));
                const data = bin.left.data as AstExprData;
                if (data.kind !== AstExprDataKind.ECommonjsExportIdentifier) unreachable();
                const ref_ = data.value;
                vecAppend2(decls, pinned(new Decl(pB(p, pinned(new Identifier(ref_)), bin.left.loc), bin.right)));
                // we have to ensure these are known to be top-level
                p.declaredSymbols.append(new DeclaredSymbol(ref_, true));
                p.esmExportKeyword = p.esmExportKeyword.withLoc(stmt.value.loc);
                p.esmExportKeyword = p.esmExportKeyword.withLen(5);
                p.hadCommonjsNamedExportsThisVisit = true;
                // We want the generated name to not conflict
                const clauseItems: Lasting<Pinned<ClauseItem>[]> = [
                  alloc2<Pinned<ClauseItem>>(
                    new ClauseItem(/* alias */ key, bin.left.loc, /* name */ new LocRef(lastLoc, ref_), /* originalName */ emptyArenaStr()),
                  ),
                ];
                const local = pS(
                  p,
                  pinned(new Local(AstSKind.KVar, decls.moved(), /* isExport */ false, LocalOrigin.CommonJsExport)),
                  stmt.value.loc,
                );
                const export_ = pS(p, pinned(new ExportClause(clauseItems, true)), stmt.value.loc);
                stmts.pushAll(local, export_);
                p.stmtExprValue = { kind: AstExprDataKind.EMissing, value: new Missing() } as AstExprData;
                return;
              }
            }
          }
        } else if (p.commonjsReplacementStmts.length > 0) {
          // `commonjsReplacementStmts` is `StmtNodeList = StoreSlice<Stmt>`
          // here, so copy then clear.
          const repl = p.commonjsReplacementStmts;
          if (stmts.length === 0) stmts.become(vecOf(repl.slice()));
          else stmts.add(repl);
          p.commonjsReplacementStmts = [];
          p.stmtExprValue = { kind: AstExprDataKind.EMissing, value: new Missing() } as AstExprData;
          return;
        }
      }
    }
  }
  stmts.push(stmt.value);
  p.stmtExprValue = { kind: AstExprDataKind.EMissing, value: new Missing() } as AstExprData;
}

function sThrow<TYPESCRIPT extends boolean>(p: P<TYPESCRIPT, false>, stmts: Pinned<Vec<Stmt>>, stmt: Ref<Stmt>, data: Pinned<Throw>): void {
  "use inline";
  const ref = new Ref<Expr>(data.value);
  visitExpr(p, ref);
  data.value = ref.value;
  stmts.push(stmt.value);
}

function sReturn<TYPESCRIPT extends boolean>(
  p: P<TYPESCRIPT, false>,
  stmts: Pinned<Vec<Stmt>>,
  stmt: Ref<Stmt>,
  data: Pinned<Return>,
): void {
  // Forbid top-level return inside modules with ECMAScript-style exports
  if (p.fnOrArrowDataVisit.isOutsideFnOrArrow) {
    const where_ = p.esmExportKeyword.len > 0 ? p.esmExportKeyword : p.topLevelAwaitKeyword.len > 0 ? p.topLevelAwaitKeyword : RANGE_NONE;
    if (where_.len > 0) pLog(p).addRangeError(p.source, where_, letters("Top-level return cannot be used inside an ECMAScript module"));
  }
  if (data.value !== null) {
    data.value.anyInTailPosition(last => {
      const lastData = last.data;
      if (lastData.kind === AstExprDataKind.ENew) {
        const new_ = lastData.value;
        storeRefAsPtr<Pinned<New>>(new_)!.isInTailPosition = true;
      }
      return false;
    });
    const ref = new Ref<Expr>(data.value);
    visitExpr(p, ref);
    data.value = ref.value;
    // "return undefined;" can safely just always be "return;"
    const v = data.value;
    if (v !== null) {
      // Returning undefined is implicit
      if (v.data.kind === AstExprDataKind.EUndefined) data.value = null as Expr | null;
    }
  }
  if (data.value !== null) {
    const ref = new Ref<Expr>(data.value);
    const call = keepFrameForReturnedCall(p, ref);
    data.value = ref.value;
    if (call !== null) stmts.push(call);
  }
  stmts.push(stmt.value);
}

function sBlock<TYPESCRIPT extends boolean>(p: P<TYPESCRIPT, false>, stmts: Pinned<Vec<Stmt>>, stmt: Ref<Stmt>, data: Pinned<Block>): void {
  unfailing(() => pushScopeForVisitPass(p, AstScopeKind.Block, stmt.value.loc), ThrownJsParserErrorError);
  // Pass the "is loop body" status on to the direct children of a block used
  // as a loop body. This is used to enable optimizations specific to the
  // topmost scope in a loop body block.
  let holds = p.loopBody.kind === stmt.value.data.kind;
  if (holds) {
    const loopBody = p.loopBody;
    const data = stmt.value.data;
    holds =
      loopBody.kind === AstStmtDataKind.SBlock &&
      data.kind === AstStmtDataKind.SBlock &&
      storeRefAsPtr<Pinned<Block>>(loopBody.value)! === storeRefAsPtr<Pinned<Block>>(data.value)!;
  }
  const kind = holds ? StmtsKind.LoopBody : StmtsKind.None;
  const stmts2 = pinned(stmtsToList(data.stmts));
  unfailing(() => visitStmts(p, stmts2, kind), ThrownJsParserErrorError);
  data.stmts = listToStmts(stmts2);
  popScope(p);
  if (p.options.features.minifySyntax) {
    // // trim empty statements
    const blockStmts = data.stmts;
    if (blockStmts.length === 0) {
      stmts.push(new Stmt(stmt.value.loc, Stmt.empty().data));
      return;
    }
    if (blockStmts.length === 1 && !statementCaresAboutScope(blockStmts[0])) {
      // Unwrap blocks containing a single statement
      stmts.push(blockStmts[0]);
      return;
    }
  }
  stmts.push(stmt.value);
}

function sWith<TYPESCRIPT extends boolean>(p: P<TYPESCRIPT, false>, stmts: Pinned<Vec<Stmt>>, stmt: Ref<Stmt>, data: Pinned<With>): void {
  markFeatureUnderKeptDirective(p, StrictModeFeature.WithStatement, new Range(stmt.value.loc, 4), NOTHING);
  const ref = new Ref<Expr>(data.value);
  visitExpr(p, ref);
  data.value = ref.value;
  unfailing(() => pushScopeForVisitPass(p, AstScopeKind.With, data.bodyLoc), ThrownJsParserErrorError);
  // This can be many different kinds of statements.
  // example code:
  //
  //      with(this.document.defaultView || Object.create(null))
  //         with(this.document)
  //           with(this.form)
  //             with(this.element)
  //
  data.body = visitSingleStmt(p, data.body, StmtsKind.None);
  popScope(p);
  stmts.push(stmt.value);
}

function sWhile<TYPESCRIPT extends boolean>(p: P<TYPESCRIPT, false>, stmts: Pinned<Vec<Stmt>>, stmt: Ref<Stmt>, data: Pinned<While>): void {
  const ref = new Ref<Expr>(data.test);
  visitExpr(p, ref);
  data.test = ref.value;
  data.body = visitLoopBody(p, data.body);
  data.test = sideEffectsSimplifyBoolean_38(p, data.test);
  const result = sideEffectsToBoolean(p, data.test.data);
  if (result !== null) {
    if (result.sideEffects === SideEffects.NoSideEffects) {
      data.test = newExpr(p, result.value, data.test.loc, booleanIntoDataStore);
      // TypeScript does not treat `while (!0)` as an infinite loop.
      const features = p.options.features;
      if (result.value && features.minifySyntax && features.isLibrary) {
        const infiniteLoop = pinned(new For(/* init */ null, /* test */ null, /* update */ null, data.body));
        stmts.push(pS(p, infiniteLoop, stmt.value.loc));
        return;
      }
    }
  }
  stmts.push(stmt.value);
}

function sDoWhile<TYPESCRIPT extends boolean>(
  p: P<TYPESCRIPT, false>,
  stmts: Pinned<Vec<Stmt>>,
  stmt: Ref<Stmt>,
  data: Pinned<DoWhile>,
): void {
  data.body = visitLoopBody(p, data.body);
  const ref = new Ref<Expr>(data.test);
  visitExpr(p, ref);
  data.test = ref.value;
  data.test = sideEffectsSimplifyBoolean_38(p, data.test);
  stmts.push(stmt.value);
}

function sIf<TYPESCRIPT extends boolean>(p: P<TYPESCRIPT, false>, stmts: Pinned<Vec<Stmt>>, stmt: Ref<Stmt>, data: Pinned<If>): void {
  const prevInBranch = p.inBranchCondition;
  p.inBranchCondition = true;
  const ref = new Ref<Expr>(data.test);
  visitExpr(p, ref);
  data.test = ref.value;
  p.inBranchCondition = prevInBranch;
  ignoreNamespaceLocalTestUse(p, data.test);
  if (p.options.features.minifySyntax) data.test = sideEffectsSimplifyBoolean_38(p, data.test);
  const effects = sideEffectsToBoolean(p, data.test.data);
  if (effects !== null && !effects.value) {
    const old = p.isControlFlowDead;
    p.isControlFlowDead = true;
    data.yes = visitSingleStmt(p, data.yes, StmtsKind.None);
    p.isControlFlowDead = old;
  } else {
    data.yes = visitSingleStmt(p, data.yes, StmtsKind.None);
  }
  // The "else" clause is optional
  const no = data.no;
  if (no !== null) {
    if (effects !== null && effects.value) {
      const old = p.isControlFlowDead;
      p.isControlFlowDead = true;
      data.no = visitSingleStmt(p, no, StmtsKind.None);
      p.isControlFlowDead = old;
    } else {
      data.no = visitSingleStmt(p, no, StmtsKind.None);
    }
    // Trim an "else" clause whose body was emptied by dead-code
    // elimination. This avoids emitting `else {}` for e.g.
    // `if (true) { A } else { B }` where B was pruned. Gated on
    // the union of DCE and minify_syntax so the pre-existing
    // `deadCodeElimination: false, minify: { syntax: true }`
    // configuration (which already dropped the `else {}`)
    // doesn't regress to `else ;`.
    if (p.options.features.deadCodeElimination || p.options.features.minifySyntax) {
      const no = data.no;
      if (no !== null) {
        const noData = no.data;
        const noIsEmpty =
          noData.kind === AstStmtDataKind.SEmpty
            ? true
            : noData.kind === AstStmtDataKind.SBlock
              ? storeRefAsPtr<Pinned<Block>>(noData.value)!.stmts.length === 0
              : false;
        if (noIsEmpty) data.no = null as Stmt | null;
      }
    }
  }
  if (shouldRemoveDeadStatements(p)) {
    if (effects !== null) {
      if (effects.value) {
        // We have to keep the "no" branch
        if (data.no === null || !sideEffectsShouldKeepStmtInDeadControlFlow(data.no)) {
          if (effects.sideEffects === SideEffects.CouldHaveSideEffects) {
            // Keep the condition if it could have side effects (but is still known to be truthy)
            const test = sideEffectsSimplifyUnusedExpr(p, data.test);
            if (test !== null) stmts.push(pS(p, pinned(new SExpr(test, false)), test.loc));
          }
          appendIfBodyPreservingScope(p, stmts, data.yes);
          return;
        }
      } else if (!sideEffectsShouldKeepStmtInDeadControlFlow(data.yes)) {
        // The test is falsy
        if (effects.sideEffects === SideEffects.CouldHaveSideEffects) {
          // Keep the condition if it could have side effects (but is still known to be truthy)
          const test = sideEffectsSimplifyUnusedExpr(p, data.test);
          if (test !== null) stmts.push(pS(p, pinned(new SExpr(test, false)), test.loc));
        }
        if (data.no === null) return;
        appendIfBodyPreservingScope(p, stmts, data.no);
        return;
      }
    }
    // TODO: more if statement syntax minification
    const canRemoveTest = exprCanBeRemovedIfUnused(p, data.test);
    const data2 = data.yes.data;
    switch (data2.kind) {
      case AstStmtDataKind.SExpr: {
        const yesExpr = data2.value;
        if (storeRefAsPtr<Pinned<SExpr>>(yesExpr)!.value.isMissing()) {
          const no = data.no;
          if (no !== null) {
            if (no.isMissingExpr() && canRemoveTest) return;
          } else if (canRemoveTest) {
            return;
          }
        }
        break;
      }
      case AstStmtDataKind.SEmpty: {
        const no = data.no;
        if (no !== null) {
          if (no.isMissingExpr() && canRemoveTest) return;
        } else if (canRemoveTest) {
          return;
        }
        break;
      }
      case AstStmtDataKind.SBlock: {
        const yes = data2.value;
        if (storeRefAsPtr<Pinned<Block>>(yes)!.stmts.length === 0) {
          if (data.no === null && canRemoveTest) return;
          break;
        }
        break;
      }
    }
  }
  // `if (a);` is TS1313.
  if (p.options.features.isLibrary && data.yes.data.kind === AstStmtDataKind.SEmpty)
    data.yes = pS(p, pinned(Block.default()), data.yes.loc);
  stmts.push(stmt.value);
}

function sFor<TYPESCRIPT extends boolean>(p: P<TYPESCRIPT, false>, stmts: Pinned<Vec<Stmt>>, stmt: Ref<Stmt>, data: Pinned<For>): void {
  unfailing(() => pushScopeForVisitPass(p, AstScopeKind.Block, stmt.value.loc), ThrownJsParserErrorError);
  const initst = data.init;
  if (initst !== null) data.init = visitForLoopInit(p, initst, false);
  const test = data.test;
  if (test !== null) {
    let test2 = test;
    const ref = new Ref<Expr>(test2);
    visitExpr(p, ref);
    test2 = ref.value;
    data.test = sideEffectsSimplifyBoolean_38(p, test2);
    const result = sideEffectsToBoolean(p, data.test.data);
    if (result !== null) {
      if (result.value && result.sideEffects === SideEffects.NoSideEffects) data.test = null as Expr | null;
    }
  }
  if (data.update !== null) {
    const ref = new Ref<Expr>(data.update);
    visitExpr(p, ref);
    data.update = ref.value;
  }
  data.body = visitLoopBody(p, data.body);
  const forInit = data.init;
  if (forInit !== null) {
    const forInitData = forInit.data;
    if (forInitData.kind === AstStmtDataKind.SLocal) {
      const local = forInitData.value;
      // Potentially relocate "var" declarations to the top level. Note that this
      // must be done inside the scope of the for loop or they won't be relocated.
      if (storeRefAsPtr<Pinned<Local>>(local)!.kind === AstSKind.KVar) {
        const relocate = maybeRelocateVarsToTopLevel(
          p,
          vecSlice<Vec<Pinned<Decl>>, Pinned<Decl>>(storeRefAsPtr<Pinned<Local>>(local)!.decls),
          RelocateVarsMode.Normal,
        );
        const relocated = relocate.stmt;
        if (relocated !== null) data.init = relocated as Stmt | null;
      }
    }
  }
  popScope(p);
  stmts.push(stmt.value);
}

function sForIn<TYPESCRIPT extends boolean>(p: P<TYPESCRIPT, false>, stmts: Pinned<Vec<Stmt>>, stmt: Ref<Stmt>, data: Pinned<ForIn>): void {
  unfailing(() => pushScopeForVisitPass(p, AstScopeKind.Block, stmt.value.loc), ThrownJsParserErrorError);
  visitForLoopInit(p, data.init, true);
  const ref = new Ref<Expr>(data.value);
  visitExpr(p, ref);
  data.value = ref.value;
  data.body = visitLoopBody(p, data.body);
  // Check for a variable initializer
  const data2 = data.init.data;
  if (data2.kind === AstStmtDataKind.SLocal) {
    const localRef = data2.value;
    const local = storeRefAsPtr<Pinned<Local>>(localRef)!;
    if (local.kind === AstSKind.KVar) {
      // Lower for-in variable initializers in case the output is used in strict mode
      if (vecLenU32(local.decls) === 1) {
        const decl = vecSliceMut(local.decls)[0];
        const data = decl.binding.data;
        if (data.kind === BKind.BIdentifier) {
          const bId = data.value;
          const val = decl.value;
          if (val !== null) {
            const idRef = storeRefAsPtr<Pinned<Identifier>>(bId)!.ref;
            stmts.push(Stmt.assign(Expr.initIdentifier(idRef, decl.binding.loc), val));
            decl.value = null;
          }
        }
      }
      const relocate = maybeRelocateVarsToTopLevel(
        p,
        vecSlice<Vec<Pinned<Decl>>, Pinned<Decl>>(local.decls),
        RelocateVarsMode.ForInOrForOf,
      );
      const relocatedStmt = relocate.stmt;
      if (relocatedStmt !== null) data.init = relocatedStmt as Stmt;
    }
  }
  popScope(p);
  stmts.push(stmt.value);
}

function sForOf<TYPESCRIPT extends boolean>(p: P<TYPESCRIPT, false>, stmts: Pinned<Vec<Stmt>>, stmt: Ref<Stmt>, data: Pinned<ForOf>): void {
  unfailing(() => pushScopeForVisitPass(p, AstScopeKind.Block, stmt.value.loc), ThrownJsParserErrorError);
  visitForLoopInit(p, data.init, true);
  const ref = new Ref<Expr>(data.value);
  visitExpr(p, ref);
  data.value = ref.value;
  data.body = visitLoopBody(p, data.body);
  if (data.init.data.kind === AstStmtDataKind.SLocal) {
    const data2 = data.init.data as AstStmtData;
    if (data2.kind === AstStmtDataKind.SLocal) {
      const local = data2.value;
      if (storeRefAsPtr<Pinned<Local>>(local)!.kind === AstSKind.KVar) {
        const relocate = maybeRelocateVarsToTopLevel(
          p,
          vecSlice<Vec<Pinned<Decl>>, Pinned<Decl>>(storeRefAsPtr<Pinned<Local>>(local)!.decls),
          RelocateVarsMode.ForInOrForOf,
        );
        const relocatedStmt = relocate.stmt;
        if (relocatedStmt !== null) data.init = relocatedStmt;
      }
    }
    // Handle "for (using x of y)" and "for (await using x of y)"
    const data3 = data.init.data;
    if (data3.kind === AstStmtDataKind.SLocal) {
      const init2Ref = data3.value;
      const init = storeRefAsPtr<Pinned<Local>>(init2Ref)!;
      if (kindIsUsing(init.kind) && p.options.features.lowerUsing) {
        // fn lowerUsingDeclarationInForOf()
        const loc = data.init.loc;
        const binding = vecAt(init.decls, 0).binding;
        // `StoreRef<B.Identifier>` is `Copy` + `Deref`/`DerefMut` over the
        // arena node, so hoisting it to a local lets every read/write below
        // go through the safe accessor instead of a raw `asPtr()` deref.
        const bindingData = binding.data;
        if (bindingData.kind !== BKind.BIdentifier) unreachable();
        const id = bindingData.value;
        const idOriginalName = p.symbols.room[refInnerIndex(storeRefAsPtr<Pinned<Identifier>>(id)!.ref)].originalName;
        const tempRef = generateTempRef(p, idOriginalName);
        const firstDecls = pinned(vecInitCapacity<Pinned<Decl>>(1));
        vecAppend2(
          firstDecls,
          pinned(
            new Decl(pB(p, pinned(new Identifier(storeRefAsPtr<Pinned<Identifier>>(id)!.ref)), loc), Expr.initIdentifier(tempRef, loc)),
          ),
        );
        const first = pS(p, pinned(new Local(init.kind, firstDecls.moved(), /* isExport */ false, LocalOrigin.Normal)), loc);
        const data2 = data.body.data;
        const length: usize = data2.kind === AstStmtDataKind.SBlock ? storeRefAsPtr<Pinned<Block>>(data2.value)!.stmts.length : 1;
        const statements = pinned(roomy<Stmt>(1 + length));
        statements.push(first);
        const data3 = data.body.data;
        if (data3.kind === AstStmtDataKind.SBlock) statements.add(storeRefAsPtr<Pinned<Block>>(data3.value)!.stmts);
        else statements.push(data.body);
        const ctx = pinned(LowerUsingDeclarationsContext.init(p));
        const stmtsSlice = babyVecIntoBumpSliceMut(statements);
        ctx.scanStmts(p, stmtsSlice);
        const visitedStmts = pinned(ctx.finalize(p, stmtsSlice, p.willWrapModuleInTryCatchForUsing && currentScope(p).parent === null));
        const data4 = data.body.data;
        if (data4.kind === AstStmtDataKind.SBlock) {
          const b = data4.value;
          const next = listToStmts(visitedStmts);
          storeRefAsPtr<Pinned<Block>>(b)!.stmts = next;
        } else {
          data.body = pS(p, pinned(new Block(listToStmts(visitedStmts), LOC_EMPTY)), loc);
        }
        storeRefAsPtr<Pinned<Identifier>>(id)!.ref = tempRef;
        init.kind = AstSKind.KConst;
      }
    }
  }
  popScope(p);
  stmts.push(stmt.value);
}

function sTry<TYPESCRIPT extends boolean>(p: P<TYPESCRIPT, false>, stmts: Pinned<Vec<Stmt>>, stmt: Ref<Stmt>, data: Pinned<Try>): void {
  unfailing(() => pushScopeForVisitPass(p, AstScopeKind.Block, stmt.value.loc), ThrownJsParserErrorError);
  const stmts2 = pinned(stmtsToList(data.body));
  p.fnOrArrowDataVisit = p.fnOrArrowDataVisit.withTryBodyCount((p.fnOrArrowDataVisit.tryBodyCount + 1) | 0);
  unfailing(() => visitStmts(p, stmts2, StmtsKind.None), ThrownJsParserErrorError);
  p.fnOrArrowDataVisit = p.fnOrArrowDataVisit.withTryBodyCount((p.fnOrArrowDataVisit.tryBodyCount - 1) | 0);
  data.body = listToStmts(stmts2);
  popScope(p);
  const catch_ = data.catch_;
  if (catch_ !== null) {
    unfailing(() => pushScopeForVisitPass(p, AstScopeKind.CatchBinding, catch_.loc), ThrownJsParserErrorError);
    const catchBinding = catch_.binding;
    if (catchBinding !== null) visitBinding(p, catchBinding, null);
    const stmts = pinned(stmtsToList(catch_.body));
    unfailing(() => pushScopeForVisitPass(p, AstScopeKind.Block, catch_.bodyLoc), ThrownJsParserErrorError);
    p.fnOrArrowDataVisit = p.fnOrArrowDataVisit.withTryBodyCount((p.fnOrArrowDataVisit.tryBodyCount + 1) | 0);
    unfailing(() => visitStmts(p, stmts, StmtsKind.None), ThrownJsParserErrorError);
    p.fnOrArrowDataVisit = p.fnOrArrowDataVisit.withTryBodyCount((p.fnOrArrowDataVisit.tryBodyCount - 1) | 0);
    popScope(p);
    catch_.body = listToStmts(stmts);
    popScope(p);
  }
  const finally_ = data.finally_;
  if (finally_ !== null) {
    unfailing(() => pushScopeForVisitPass(p, AstScopeKind.Block, finally_.loc), ThrownJsParserErrorError);
    const stmts = pinned(stmtsToList(finally_.stmts));
    unfailing(() => visitStmts(p, stmts, StmtsKind.None), ThrownJsParserErrorError);
    finally_.stmts = listToStmts(stmts);
    popScope(p);
  }
  stmts.push(stmt.value);
}

function sSwitch<TYPESCRIPT extends boolean>(
  p: P<TYPESCRIPT, false>,
  stmts: Pinned<Vec<Stmt>>,
  stmt: Ref<Stmt>,
  data: Pinned<Switch>,
): void {
  const ref = new Ref<Expr>(data.test);
  visitExpr(p, ref);
  data.test = ref.value;
  let loweredUsing: boolean = false;
  unfailing(() => pushScopeForVisitPass(p, AstScopeKind.Block, data.bodyLoc), ThrownJsParserErrorError);
  const oldIsInsideSwitch = p.fnOrArrowDataVisit.isInsideSwitch;
  p.fnOrArrowDataVisit = p.fnOrArrowDataVisit.withIsInsideSwitch(true);
  const cases = data.cases;
  const end = cases.length;
  for (let i = 0; i < end; i++) {
    // TODO: error messages
    // Check("case", *c.Value, c.Value.Loc)
    //                 p.warnAboutTypeofAndString(s.Test, *c.Value)
    if (cases[i].value !== null) {
      const ref = new Ref<Expr>(cases[i].value!);
      visitExpr(p, ref);
      cases[i].value = ref.value;
    }
    const stmts = pinned(stmtsToList(cases[i].body));
    unfailing(() => visitStmts(p, stmts, StmtsKind.SwitchStmt), ThrownJsParserErrorError);
    cases[i].body = listToStmts(stmts);
  }
  p.fnOrArrowDataVisit = p.fnOrArrowDataVisit.withIsInsideSwitch(oldIsInsideSwitch);
  const casesEnd = cases.length;
  for (let i = 0; i < casesEnd; i++) {
    if (shouldLowerUsingDeclarations(p, cases[i].body)) {
      loweredUsing = true;
      break;
    }
  }
  if (loweredUsing) {
    const ctx = pinned(LowerUsingDeclarationsContext.init(p));
    const end = cases.length;
    for (let i = 0; i < end; i++) ctx.scanStmts(p, cases[i].body);
    const switchStmt = allocSliceCopy([stmt.value]);
    stmts.add(ctx.finalize(p, switchStmt, false).all());
  }
  popScope(p);
  // TODO: duplicate case checker
  if (!loweredUsing) stmts.push(stmt.value);
}

function sEnum<TYPESCRIPT extends boolean>(
  p: P<TYPESCRIPT, false>,
  stmts: Pinned<Vec<Stmt>>,
  stmt: Ref<Stmt>,
  data: Pinned<Enum>,
  wasAfterAfterConstLocalPrefix: boolean,
): void {
  // Do not end the const local prefix after TypeScript enums. We process
  // them first within their scope so that they are inlined into all code in
  // that scope. We don't want that to cause the const local prefix to end.
  curScope(p).isAfterConstLocalPrefix = wasAfterAfterConstLocalPrefix;
  // Track cross-module enum constants during bundling. This
  // part of the code is different from esbuilt in that we are
  // only storing a list of enum indexes. At the time of
  // referencing, `esbuild` builds a separate hash map of hash
  // maps. We are avoiding that to reduce memory usage, since
  // enum inlining already uses alot of hash maps.
  if (storeRefEq(p.currentScope, p.moduleScope) && p.options.bundle) p.topLevelEnums.push(data.name.ref_);
  recordDeclaredSymbol(p, data.name.ref_);
  pushScopeForVisitPass(p, AstScopeKind.Entry, stmt.value.loc);
  recordDeclaredSymbol(p, data.arg);
  // Scan ahead for any variables inside this namespace. This must be done
  // ahead of time before visiting any statements inside the namespace
  // because we may end up visiting the uses before the declarations.
  // We need to convert the uses into property accesses on the namespace.
  const values = data.values;
  for (const value of values) if (refIsValid(value.ref_)) p.isExportedInsideNamespace.insert(value.ref_, data.arg);
  // Values without initializers are initialized to one more than the
  // previous value if the previous value is numeric. Otherwise values
  // without initializers are initialized to undefined.
  let nextNumericValue: number | null = 0;
  const valueExprs = pinned(roomy<Expr>(values.length));
  let allValuesArePure: boolean = true;
  // ts_namespace is set for the enum scope (push_scope_for_visit_pass populated it
  // during the parse pass); exported_members is an arena-backed `StoreRef`.
  const exportedMembers = storeRefAsPtr<Pinned<TSNamespaceScope>>(curScope(p).tsNamespace!)!.exportedMembers;
  // We normally don't fold numeric constants because they might increase code
  // size, but it's important to fold numeric constants inside enums since
  // that's what the TypeScript compiler does.
  const oldShouldFoldTypescriptConstantExpressions = p.shouldFoldTypescriptConstantExpressions;
  p.shouldFoldTypescriptConstantExpressions = true;
  // Create an assignment for each enum value
  for (const value of values) {
    const name = value.name;
    let hasStringValue: boolean = false;
    const enumValue = value.value;
    if (enumValue !== null) {
      nextNumericValue = null;
      let visited = enumValue;
      const ref = new Ref<Expr>(visited);
      visitExpr(p, ref);
      visited = ref.value;
      // "See through" any wrapped comments
      const data = visited.data;
      const underlyingValue = data.kind === AstExprDataKind.EInlinedEnum ? storeRefAsPtr<Pinned<InlinedEnum>>(data.value)!.value : visited;
      value.value = underlyingValue;
      const underlyingValueData = underlyingValue.data;
      if (underlyingValueData.kind === AstExprDataKind.ENumber) {
        const num = underlyingValueData.value;
        const next: AstTsData = { kind: AstTsDataKind.EnumNumber, value: num };
        storeRefAsPtr<Pinned<StringArrayHashMap<Pinned<TSNamespaceMember>>>>(exportedMembers)!.getPtrMut(name)!.data = next;
        p.refToTsNamespaceMember.insert(value.ref_, { kind: AstTsDataKind.EnumNumber, value: num });
        nextNumericValue = num + 1;
      } else if (underlyingValueData.kind === AstExprDataKind.EString) {
        const str_ = underlyingValueData.value;
        hasStringValue = true;
        // Inlined uses share this node's rope and folds append to ropes in place: store it flat.
        storeRefAsPtr<Pinned<EString>>(str_)!.resolveRopeIfNeeded();
        const next: AstTsData = { kind: AstTsDataKind.EnumString, value: str_ };
        storeRefAsPtr<Pinned<StringArrayHashMap<Pinned<TSNamespaceMember>>>>(exportedMembers)!.getPtrMut(name)!.data = next;
        p.refToTsNamespaceMember.insert(value.ref_, { kind: AstTsDataKind.EnumString, value: str_ });
      } else {
        if (visited.knownPrimitive() === PrimitiveType.String) hasStringValue = true;
        if (!exprCanBeRemovedIfUnused(p, visited)) allValuesArePure = false;
      }
    } else {
      const num: number | null = nextNumericValue;
      if (num !== null) {
        value.value = newExpr(p, newNumber(num), value.loc, numberIntoDataStore);
        nextNumericValue = num + 1;
        const next: AstTsData = { kind: AstTsDataKind.EnumNumber, value: num };
        storeRefAsPtr<Pinned<StringArrayHashMap<Pinned<TSNamespaceMember>>>>(exportedMembers)!.getPtrMut(name)!.data = next;
        p.refToTsNamespaceMember.insert(value.ref_, { kind: AstTsDataKind.EnumNumber, value: num });
      } else {
        value.value = newExpr(p, new Undefined(), value.loc, ownIntoDataStore);
      }
    }
    const isAssignTarget = p.options.features.minifySyntax && isIdentifier(name);
    const nameAsEString =
      !isAssignTarget || !hasStringValue ? newExpr(p, pinned(value.nameAsEString()), value.loc, ownIntoDataStore) : null;
    // "Enum.Name = value"
    // "Enum['Name'] = value"
    const assignTarget = isAssignTarget
      ? Expr.assign(
          newExpr(
            p,
            pinned(
              new Dot(
                Expr.initIdentifier(data.arg, value.loc),
                name,
                value.loc,
                /* optionalChain */ null,
                /* canBeRemovedIfUnused */ false,
                /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
                /* isImportPropertyUse */ false,
              ),
            ),
            value.loc,
            ownIntoDataStore,
          ),
          value.value,
        )
      : Expr.assign(
          newExpr(
            p,
            pinned(
              new Index(
                /* index */ nameAsEString!,
                Expr.initIdentifier(data.arg, value.loc),
                /* optionalChain */ null,
                /* isImportPropertyUse */ false,
              ),
            ),
            value.loc,
            ownIntoDataStore,
          ),
          value.value,
        );
    recordUsage(p, data.arg);
    // String-valued enums do not form a two-way map
    if (hasStringValue) {
      valueExprs.push(assignTarget);
    } else {
      // "Enum[assignTarget] = 'Name'"
      valueExprs.push(
        Expr.assign(
          newExpr(
            p,
            pinned(
              new Index(
                /* index */ assignTarget,
                Expr.initIdentifier(data.arg, value.loc),
                /* optionalChain */ null,
                /* isImportPropertyUse */ false,
              ),
            ),
            value.loc,
            ownIntoDataStore,
          ),
          nameAsEString!,
        ),
      );
      recordUsage(p, data.arg);
    }
  }
  popScope(p);
  p.shouldFoldTypescriptConstantExpressions = oldShouldFoldTypescriptConstantExpressions;
  const valueStmts = pinned(roomy<Stmt>(valueExprs.length));
  // Generate statements from expressions
  for (const expr of valueExprs.all()) valueStmts.push(pS(p, pinned(new SExpr(expr, false)), expr.loc));
  generateClosureForTypeScriptNamespaceOrEnum(
    p,
    stmts,
    stmt.value.loc,
    data.isExport,
    data.name.loc,
    data.name.ref_,
    data.arg,
    babyVecIntoBumpSliceMut(valueStmts),
    allValuesArePure,
  );
}

function sNamespace<TYPESCRIPT extends boolean>(
  p: P<TYPESCRIPT, false>,
  stmts: Pinned<Vec<Stmt>>,
  stmt: Ref<Stmt>,
  data: Pinned<Namespace>,
): void {
  recordDeclaredSymbol(p, data.name.ref_);
  // Scan ahead for any variables inside this namespace. This must be done
  // ahead of time before visiting any statements inside the namespace
  // because we may end up visiting the uses before the declarations.
  // We need to convert the uses into property accesses on the namespace.
  const childStmts = data.stmts;
  for (const childStmt of childStmts) {
    const childStmtData = childStmt.data;
    if (childStmtData.kind === AstStmtDataKind.SLocal) {
      const local = childStmtData.value;
      if (storeRefAsPtr<Pinned<Local>>(local)!.isExport)
        markExportedDeclsInsideNamespace(
          p,
          data.arg,
          vecSlice<Vec<Pinned<Decl>>, Pinned<Decl>>(storeRefAsPtr<Pinned<Local>>(local)!.decls),
        );
    }
  }
  let prependTempRefs = StmtsKind.FnBody;
  const prependList = pinned(stmtsToList(data.stmts));
  const oldEnclosingNamespaceArgRef = p.enclosingNamespaceArgRef;
  p.enclosingNamespaceArgRef = data.arg;
  unfailing(() => pushScopeForVisitPass(p, AstScopeKind.Entry, stmt.value.loc), ThrownJsParserErrorError);
  recordDeclaredSymbol(p, data.arg);
  const ref = new Ref<StmtsKind>(prependTempRefs);
  try {
    visitStmtsAndPrependTempRefs(p, prependList, ref);
  } finally {
    prependTempRefs = ref.value;
  }
  popScope(p);
  p.enclosingNamespaceArgRef = oldEnclosingNamespaceArgRef;
  generateClosureForTypeScriptNamespaceOrEnum(
    p,
    stmts,
    stmt.value.loc,
    data.isExport,
    data.name.loc,
    data.name.ref_,
    data.arg,
    babyVecIntoBumpSliceMut(prependList),
    false,
  );
}

const enum BareStatementNamespaceKind {
  None,
  /** `import(x);`, `await import(x);`, `[await] import(x).catch/finally(..);` */
  Import,
  /** `require(x);` / `await require(x);` (the bool: awaited) */
  Require,
}
type BareStatementNamespace =
  | { readonly kind: BareStatementNamespaceKind.None }
  | { readonly kind: BareStatementNamespaceKind.Import; readonly value: AstRef }
  | { readonly kind: BareStatementNamespaceKind.Require; readonly first: RequireString; readonly second: boolean };

/**
 * Classify an expression statement whose value is a discarded
 * `import()` / `require()` result.
 */
function bareStatementNamespace(value: AstExprData): BareStatementNamespace {
  let awaited: boolean;
  let e: AstExprData;
  if (value.kind === AstExprDataKind.EAwait) {
    const aw = value.value;
    awaited = true;
    e = storeRefAsPtr<Pinned<Await>>(aw)!.value.data;
  } else {
    awaited = false;
    e = value;
  }
  let data = e;
  // `.catch` / `.finally` on the import() promise, not on a namespace.
  if (data.kind === AstExprDataKind.ECall) {
    const call = data.value;
    const data2 = storeRefAsPtr<Pinned<Call>>(call)!.target.data;
    if (data2.kind === AstExprDataKind.EDot) {
      const dot = data2.value;
      const name = storeRefAsPtr<Pinned<Dot>>(dot)!.name;
      if (isText(name, "catch") || isText(name, "finally")) {
        if (storeRefAsPtr<Pinned<Dot>>(dot)!.target.data.kind === AstExprDataKind.EImport)
          data = storeRefAsPtr<Pinned<Dot>>(dot)!.target.data;
      }
    }
  }
  if (data.kind === AstExprDataKind.EImport) {
    const im = data.value;
    if (refIsValid(storeRefAsPtr<Pinned<AstEImport>>(im)!.namespaceRef)) {
      return { kind: BareStatementNamespaceKind.Import, value: storeRefAsPtr<Pinned<AstEImport>>(im)!.namespaceRef };
    }
  }
  if (data.kind === AstExprDataKind.ERequireString) {
    const req = data.value;
    return { kind: BareStatementNamespaceKind.Require, first: req, second: awaited };
  }
  return { kind: BareStatementNamespaceKind.None };
}
