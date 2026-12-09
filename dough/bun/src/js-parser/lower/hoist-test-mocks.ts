"use on demand";
import { type Bytes, bytesNear, isText } from "../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../rust/core.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { type Aim, aim, aimed, oneOf } from "../../../rust/pointers.ts";
import { Vec, pinned, roomy } from "../../../rust/vec.ts";
import { letters, u64 } from "dough";
import { BKind, Identifier as AstBIdentifier } from "../../ast/b.ts";
import {
  Await,
  type Call,
  type Dot,
  EString,
  Import as AstEImport,
  ToValueOfAwait,
  type Unary,
  identifierInit,
  importIdentifierWasOriginallyIdentifier,
} from "../../ast/e.ts";
import { DataKind as AstExprDataKind, EXPR_EMPTY, Expr, getValueOfData_9, identifierIntoDataStore } from "../../ast/expr.ts";
import { Decl, NamespaceAlias } from "../../ast/g.ts";
import { Tag, isTestModule } from "../../ast/import-record.ts";
import { type AstRef, ImportKind, type Loc, REF_NONE, Range, locIsEmpty, refEql, refInnerIndex } from "../../ast/index.ts";
import { ExportsKind, type LocRef, type Part, storeRefAsPtr } from "../../ast/nodes.ts";
import { Code } from "../../ast/op.ts";
import { type ExportClause, type Import as AstSImport, Kind as AstSKind, Local, LocalOrigin, SExpr, kindIsUsing } from "../../ast/s.ts";
import { membersGet } from "../../ast/scope.ts";
import { type Data, DataKind as AstStmtDataKind, type Stmt } from "../../ast/stmt.ts";
import { type AstSymbol, Kind as AstSymbolKind } from "../../ast/symbol.ts";
import { astBox_NamespaceAlias } from "../../bun-alloc/index.ts";
import { ArenaString, babyVecIntoBumpSlice } from "../../bun-alloc/mimalloc-arena.ts";
import { vecInitOne, vecSlice, vecSliceMut } from "../../collections/vec-ext.ts";
import {
  type AutoHashContext,
  HashMap,
  OfAutoHashContext3,
  autoHashContextCtxEql_AstRef,
  autoHashContextCtxHash_AstRef,
} from "../../collections/zig-hash-map.ts";
import { ownIntoDataStore } from "../../common/traits.ts";
import {
  type ImportRecordList,
  b,
  generateTempRef,
  importRecordListItems,
  importRecordListItemsMut,
  loadNameFromRef,
  moduleScope,
  newExpr,
  pS,
  recordUsage,
} from "../p.ts";
import type { P } from "../parse/index.ts";
import { DATA_ZERO, JEST_GLOBALS } from "../parser.ts";
import { visitExpr } from "../visit/index.ts";

export const enum MockApi {
  Vi,
  Jest,
}

export function mockApiFromExportName(name: Bytes): MockApi | null {
  "use inline";
  if (isText(name, "vi") || isText(name, "vitest")) return MockApi.Vi;
  if (isText(name, "jest")) return MockApi.Jest;
  return null;
}

export const enum MockHoistOrder {
  BeforeHoisted,
  Hoisted,
  LoweredImport,
  InPlace,
}

/** Rewrites a lowered import's callee to `(0, ns.fn)`, so the call doesn't pass `ns` as `this`. */
export function dropNamespaceOfLoweredCallee(symbols: Lasting<Pinned<AstSymbol>[]>, callee: Ref<Expr>): boolean {
  const data = callee.value.data;
  if (data.kind !== AstExprDataKind.EImportIdentifier) return false;
  const import_ = data.value;
  const symbol = symbols[refInnerIndex(import_)];
  // A TypeScript namespace member from another block also has a `namespaceAlias`, but keeps its `this`.
  const isLowered =
    importIdentifierWasOriginallyIdentifier(import_) && symbol.kind === AstSymbolKind.Import && symbol.namespaceAlias !== null;
  if (isLowered) callee.value = new Expr(callee.value.loc, DATA_ZERO).joinWithComma(callee.value);
  return isLowered;
}

/** Picks the transpiler cache key, so `bun test` and `bun run` have to compute the same answer. */
export function usesTestApi<TS extends boolean>(self: P<TS, false>): boolean {
  return (
    self.hasHoistedMockStmt ||
    importRecordListItems(self.importRecords).some(x => isTestModule(x.path.text)) ||
    JEST_GLOBALS.some(x2 => {
      const member = membersGet(moduleScope(self).members, bytesNear(x2));
      return member !== null && self.symbols.room[refInnerIndex(member.ref_)].kind === AstSymbolKind.Unbound;
    })
  );
}

export function importsVitest<TS extends boolean>(self: P<TS, false>): boolean {
  return importRecordListItems(self.importRecords).some(x => isText(x.path.text, "vitest"));
}

/**
 * Vitest finishes running each import before it starts the next. Static imports are all linked before any of them
 * runs, and once a module is linked the only way to mock it is to overwrite its exports.
 */
function runsImportsInTurn<TS extends boolean>(self: P<TS, false>, stmts: Lasting<Stmt[]>): boolean {
  if (!(self.options.features.isTestEntryPoint && hasGlobalsOfVitest(self))) return false;
  let found: Stmt | null = null;
  let count = 0;
  for (const stmt of stmts) {
    const data = stmt.data;
    if (!(
      data.kind === AstStmtDataKind.SImport &&
      !isTestModule(importRecordListItems(self.importRecords)[storeRefAsPtr<Pinned<AstSImport>>(data.value)!.importRecordIndex].path.text)
    ))
      continue;
    if (!(count++ >= 1)) continue;
    found = stmt;
    break;
  }
  return found !== null;
}

export function hasGlobalsOfVitest<TS extends boolean>(self: P<TS, false>): boolean {
  return self.options.features.vitestGlobals || importsVitest(self);
}

function globalMockApi<TS extends boolean>(self: P<TS, false>, name: Bytes): MockApi | null {
  const api = mockApiFromExportName(name);
  if (api === null) return null;
  if (api === MockApi.Jest && hasGlobalsOfVitest(self)) return null;
  return api;
}

function mockApi<TS extends boolean>(self: P<TS, false>, ref_: AstRef): MockApi | null {
  const all = self.jest.refs;
  const global = positionFrom(0, 21, i => refEql(all[i], ref_));
  if (global !== null) return globalMockApi(self, bytesNear(JEST_GLOBALS[global]));
  return self.importedMockApis.get(ref_, autoHashContextCtxHash_AstRef, autoHashContextCtxEql_AstRef);
}

function unvisitedTopLevelSymbol<TS extends boolean>(self: P<TS, false>, name: AstRef): AstRef | null {
  const member = membersGet(moduleScope(self).members, loadNameFromRef(self, name));
  return member !== null ? member.ref_ : null;
}

/** Globals have no symbol before the visit pass, so an unbound identifier is matched by name. */
function unvisitedTopLevelMockApi<TS extends boolean>(self: P<TS, false>, name: AstRef): MockApi | null {
  "use inline";
  const symbol = unvisitedTopLevelSymbol(self, name);
  if (symbol !== null) return mockApi(self, symbol);
  return globalMockApi(self, loadNameFromRef(self, name));
}

/** Returns (api, method). For a `jest.mock(...).unmock(...)` chain, that's the last method. */
function unvisitedTopLevelMockCall<TS extends boolean>(self: P<TS, false>, expr: Expr): [MockApi, Bytes] | null {
  const data = expr.data;
  const expr2 = data.kind === AstExprDataKind.EAwait ? storeRefAsPtr<Pinned<Await>>(data.value)!.value : expr;
  let callee = expr2;
  let lastName: Bytes | null = null;
  for (;;) {
    const data = callee.data;
    if (data.kind !== AstExprDataKind.ECall) return null;
    const call = data.value;
    const data2 = storeRefAsPtr<Pinned<Call>>(call)!.target.data;
    if (data2.kind !== AstExprDataKind.EDot) return null;
    const dot = data2.value;
    if (storeRefAsPtr<Pinned<Call>>(call)!.optionalChain !== null || storeRefAsPtr<Pinned<Dot>>(dot)!.optionalChain !== null) return null;
    const isChain = lastName !== null;
    // Like babel-jest, one call that can't be hoisted keeps the whole chain in place.
    if (isChain) {
      const name = storeRefAsPtr<Pinned<Dot>>(dot)!.name;
      if (!(isText(name, "mock") || isText(name, "unmock"))) return null;
    }
    if (lastName === null) lastName = storeRefAsPtr<Pinned<Dot>>(dot)!.name;
    const lastName2 = lastName!;
    const data3 = storeRefAsPtr<Pinned<Dot>>(dot)!.target.data;
    if (data3.kind === AstExprDataKind.EIdentifier) {
      const api = unvisitedTopLevelMockApi(self, data3.value);
      if (api === null) return null;
      return !isChain || api === MockApi.Jest ? [api, lastName2] : null;
    }
    if (data3.kind === AstExprDataKind.ECall) callee = storeRefAsPtr<Pinned<Dot>>(dot)!.target;
    else return null;
  }
}

function isHoistedMockStmt<TS extends boolean>(self: P<TS, false>, stmt: Stmt): boolean {
  const data = stmt.data;
  if (data.kind === AstStmtDataKind.SExpr) {
    const expr = data.value;
    const topLevelMockCall = unvisitedTopLevelMockCall(self, storeRefAsPtr<Pinned<SExpr>>(expr)!.value);
    if (
      topLevelMockCall !== null &&
      (isText(topLevelMockCall[1], "mock") ||
        isText(topLevelMockCall[1], "unmock") ||
        (topLevelMockCall[0] === MockApi.Vi && isText(topLevelMockCall[1], "hoisted")))
    )
      return true;
    return false;
  }
  if (data.kind === AstStmtDataKind.SLocal) {
    const local = data.value;
    if (kindIsUsing(storeRefAsPtr<Pinned<Local>>(local)!.kind)) return false;
    const all = vecSlice<Vec<Pinned<Decl>>, Pinned<Decl>>(storeRefAsPtr<Pinned<Local>>(local)!.decls);
    let found: boolean = false;
    for (const item of all) {
      const value = item.value;
      if (value !== null) {
        const topLevelMockCall = unvisitedTopLevelMockCall(self, value);
        if (topLevelMockCall !== null && topLevelMockCall[0] === MockApi.Vi && isText(topLevelMockCall[1], "hoisted")) {
          found = true;
          break;
        }
      }
    }
    return found;
  }
  return false;
}

function isUnvisitedPrimitiveLiteral<TS extends boolean>(self: P<TS, false>, expr: Expr): boolean {
  const data = expr.data;
  switch (data.kind) {
    case AstExprDataKind.EString:
    case AstExprDataKind.ENumber:
    case AstExprDataKind.EBigInt:
    case AstExprDataKind.EBoolean:
    case AstExprDataKind.ENull:
      return true;
    case AstExprDataKind.EUnary: {
      const unary = data.value;
      if (storeRefAsPtr<Pinned<Unary>>(unary)!.op !== Code.UnNeg) return false;
      const data2 = storeRefAsPtr<Pinned<Unary>>(unary)!.value.data;
      return data2.kind === AstExprDataKind.ENumber || data2.kind === AstExprDataKind.EBigInt;
    }
    case AstExprDataKind.EIdentifier: {
      const id = data.value;
      return isText(loadNameFromRef(self, id), "undefined") && unvisitedTopLevelSymbol(self, id) === null;
    }
    default:
      return false;
  }
}

/** Like babel-jest, `const a = "a"` is hoisted with the mocks so their factories can read it. */
function isPrimitiveLiteralDeclaration<TS extends boolean>(self: P<TS, false>, stmt: Stmt): boolean {
  const data = stmt.data;
  if (data.kind !== AstStmtDataKind.SLocal) return false;
  const local = data.value;
  const kind = storeRefAsPtr<Pinned<Local>>(local)!.kind;
  if (!(kind === AstSKind.KConst || kind === AstSKind.KLet)) return false;
  const all = vecSlice<Vec<Pinned<Decl>>, Pinned<Decl>>(storeRefAsPtr<Pinned<Local>>(local)!.decls);
  return all.every(
    item => item.binding.data.kind === BKind.BIdentifier && item.value !== null && isUnvisitedPrimitiveLiteral(self, item.value),
  );
}

/** Must run before the visit pass. */
export function planMockHoisting<TS extends boolean>(self: P<TS, false>, stmts: Lasting<Stmt[]>): Lasting<MockHoistOrder[]> | null {
  self.hasHoistedMockStmt = stmts.some(x => isHoistedMockStmt(self, x));
  if (!self.options.features.injectJestGlobals || !(self.hasHoistedMockStmt || runsImportsInTurn(self, stmts))) return null;
  const exported = pinned(HashMap.default2<AstRef, true, AutoHashContext, typeof OfAutoHashContext3>(OfAutoHashContext3));
  for (const stmt of stmts) {
    const data = stmt.data;
    if (data.kind === AstStmtDataKind.SExportClause) {
      const clause = data.value;
      for (const item of storeRefAsPtr<Pinned<ExportClause>>(clause)!.items) {
        const ref_ = unvisitedTopLevelSymbol(self, item.name.ref_);
        if (ref_ !== null) exported.insertTrue(ref_, true, autoHashContextCtxEql_AstRef);
      }
    }
  }
  const order = pinned(roomy<MockHoistOrder>(stmts.length));
  for (const stmt of stmts) {
    const data = stmt.data as Data;
    let mockHoistOrder: MockHoistOrder;
    if (data.kind === AstStmtDataKind.SImport) {
      const import_ = data.value;
      mockHoistOrder = planImport(self, storeRefAsPtr<Pinned<AstSImport>>(import_)!, exported);
    } else if (isHoistedMockStmt(self, stmt) || isPrimitiveLiteralDeclaration(self, stmt)) {
      mockHoistOrder = MockHoistOrder.Hoisted;
    } else {
      mockHoistOrder = MockHoistOrder.InPlace;
    }
    order.push(mockHoistOrder);
  }
  return babyVecIntoBumpSlice(order);
}

/** Aliases a lowered import's names to its namespace, so `a` prints as `ns.a`. */
export function planImport<TS extends boolean>(
  self: P<TS, false>,
  import_: Pinned<AstSImport>,
  exported: Pinned<HashMap<AstRef, true, AutoHashContext, typeof OfAutoHashContext3>>,
): MockHoistOrder {
  const record = importRecordListItems(self.importRecords)[import_.importRecordIndex];
  // An import of "bun" prints as `var`s that read `globalThis.Bun`.
  if (isTestModule(record.path.text) || isText(record.path.text, "bun")) return MockHoistOrder.BeforeHoisted;
  if (import_.phaseDefer || record.loader !== null || record.tag !== Tag.None) return MockHoistOrder.InPlace;
  // `export { a }` needs `a` to be a binding.
  const defaultName = import_.defaultName;
  const all: Lasting<LocRef[]> = defaultName !== null ? [defaultName] : [];
  const items2 = import_.items;
  let found: boolean = false;
  outer: {
    for (const item of all) {
      if (exported.containsKey(item.ref_, autoHashContextCtxHash_AstRef)) {
        found = true;
        break outer;
      }
    }
    for (const item of items2) {
      if (exported.containsKey(item.name.ref_, autoHashContextCtxHash_AstRef)) {
        found = true;
        break outer;
      }
    }
  }
  if (found) return MockHoistOrder.InPlace;
  if (locIsEmpty(import_.starNameLoc)) {
    const defaultName = import_.defaultName;
    const locRefs: Lasting<LocRef[]> = defaultName !== null ? [defaultName] : [];
    const defaultName2 = import_.defaultName;
    const locRefs2: Lasting<LocRef[]> = defaultName2 !== null ? [defaultName2] : [];
    const items2 = import_.items;
    let bytes: [u64, Bytes] | null = null;
    outer: {
      for (const item of locRefs2) {
        bytes = [item.ref_, letters("default")];
        break outer;
      }
      for (const item of items2) {
        bytes = [item.name.ref_, item.alias];
        break outer;
      }
    }
    if (bytes !== null) {
      self.tempRefCount = (self.tempRefCount + 1) | 0;
      const at = refInnerIndex(import_.namespaceRef);
      const namespace = self.symbols.room[at];
      const s = ArenaString.newIn();
      s.writeStr(`${asUtf8(namespace.originalName)}$${self.tempRefCount}`)!;
      namespace.originalName = bytesNear(s.intoBumpStr());
    }
  }
  const defaultName2 = import_.defaultName;
  const locRefs: Lasting<LocRef[]> = defaultName2 !== null ? [defaultName2] : [];
  const items3 = import_.items;
  for (const locRef of locRefs) {
    const ref_ = locRef.ref_;
    const next = astBox_NamespaceAlias(
      new NamespaceAlias(
        import_.namespaceRef,
        /* alias */ letters("default"),
        /* wasOriginallyPropertyAccess */ false,
        import_.importRecordIndex,
      ),
    );
    self.symbols.room[refInnerIndex(ref_)].namespaceAlias = next;
  }
  for (const item of items3) {
    const ref_ = item.name.ref_;
    const alias = item.alias;
    const next = astBox_NamespaceAlias(
      new NamespaceAlias(import_.namespaceRef, alias, /* wasOriginallyPropertyAccess */ false, import_.importRecordIndex),
    );
    self.symbols.room[refInnerIndex(ref_)].namespaceAlias = next;
  }
  return MockHoistOrder.LoweredImport;
}

/** `ImportKind.Dynamic` on an `S.Import`'s record tells `ImportScanner` to lower it. */
export function appendHoistedMocks<TS extends boolean>(
  self: P<TS, false>,
  before: Pinned<Vec<Pinned<Part>>>,
  hoisted: Pinned<Vec<Pinned<Part>>>,
  imports: Pinned<Vec<Pinned<Part>>>,
  exportsKind: ExportsKind,
): void {
  if (exportsKind !== ExportsKind.Cjs) {
    for (const part of imports.all()) {
      for (const stmt of part.stmts) {
        const data = stmt.data;
        if (data.kind === AstStmtDataKind.SImport) {
          const import_ = data.value;
          const ref = new Ref<ImportRecordList>(self.importRecords);
          const result = importRecordListItemsMut(ref);
          self.importRecords = ref.value;
          result[storeRefAsPtr<Pinned<AstSImport>>(import_)!.importRecordIndex].kind = ImportKind.Dynamic as ImportKind;
        }
      }
    }
  }
  before.add(hoisted.all());
  hoisted.length = 0;
  before.add(imports.all());
  imports.length = 0;
}

export function lowerImportToDynamic<TS extends boolean>(self: P<TS, false>, import_: Pinned<AstSImport>, loc: Loc): Stmt {
  const record = importRecordListItems(self.importRecords)[import_.importRecordIndex];
  const path = record.path.text;
  const pathLoc = record.range.loc;
  const path2 = newExpr(self, pinned(EString.init(path)), pathLoc, ownIntoDataStore);
  const namespace = newExpr(
    self,
    pinned(new AstEImport(/* expr */ path2, /* options */ EXPR_EMPTY, import_.importRecordIndex, /* namespaceRef */ REF_NONE)),
    loc,
    ownIntoDataStore,
  );
  const value = newExpr(self, pinned(new Await(namespace)), loc, ownIntoDataStore);
  if (self.topLevelAwaitKeyword.isEmpty()) self.topLevelAwaitKeyword = new Range(loc, 6);
  if (import_.defaultName === null && import_.items.length === 0 && locIsEmpty(import_.starNameLoc))
    return pS(self, pinned(new SExpr(value, false)), loc);
  const binding = b(self, pinned(new AstBIdentifier(import_.namespaceRef)), loc);
  const decls = pinned(vecInitOne(pinned(new Decl(binding, value))));
  return pS(self, pinned(new Local(AstSKind.KConst, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), loc);
}

/** These find the file or the position of the call in the frame of their caller, which a tail call drops. */
function readsFrameOfCaller<TS extends boolean>(self: P<TS, false>, call: Pinned<Call>): boolean {
  const data = call.target.data;
  if (data.kind !== AstExprDataKind.EDot) return false;
  const dot = data.value;
  const name = storeRefAsPtr<Pinned<Dot>>(dot)!.name;
  if (isText(name, "toMatchInlineSnapshot") || isText(name, "toThrowErrorMatchingInlineSnapshot")) return true;
  let api: MockApi | null;
  if (isText(name, "mock") || isText(name, "doMock") || isText(name, "unmock")) {
    api = null;
  } else if (isText(name, "doUnmock") || isText(name, "importActual") || isText(name, "importMock")) {
    api = MockApi.Vi;
  } else if (
    isText(name, "dontMock") ||
    isText(name, "requireActual") ||
    isText(name, "requireMock") ||
    isText(name, "createMockFromModule")
  ) {
    api = MockApi.Jest;
  } else {
    return false;
  }
  const data2 = storeRefAsPtr<Pinned<Dot>>(dot)!.target.data;
  const found =
    data2.kind === AstExprDataKind.EIdentifier
      ? mockApi(self, data2.value)
      : data2.kind === AstExprDataKind.EImportIdentifier
        ? mockApi(self, data2.value)
        : null;
  if (found === null) return false;
  if (api === null && found !== null) return true;
  if (api !== null && api === MockApi.Vi && found !== null) {
    if (found === MockApi.Vi) return true;
    return false;
  }
  if (!(api !== null && api === MockApi.Jest && found !== null)) unreachable();
  if (found === MockApi.Jest) return true;
  return false;
}

/** Splits `return vi.importActual("./a")` into `const value = vi.importActual("./a"); return value`. Returns the first statement. */
export function keepFrameForReturnedCall<TS extends boolean>(self: P<TS, false>, returned: Ref<Expr>): Stmt | null {
  if (
    self.isControlFlowDead ||
    !self.options.features.injectJestGlobals ||
    !returned.value.anyInTailPosition(last => {
      const data = last.data;
      if (data.kind === AstExprDataKind.ECall) {
        const call = data.value;
        if (readsFrameOfCaller(self, storeRefAsPtr<Pinned<Call>>(call)!)) return true;
      }
      return false;
    })
  ) {
    return null;
  }
  const loc = returned.value.loc;
  const ref = generateTempRef(self, null);
  const binding = b(self, pinned(new AstBIdentifier(ref)), loc);
  const next = newExpr(self, identifierInit(ref), loc, identifierIntoDataStore);
  const value = returned.value;
  returned.value = next;
  recordUsage(self, ref);
  const decls = pinned(vecInitOne(pinned(new Decl(binding, value))));
  return pS(self, pinned(new Local(AstSKind.KConst, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), loc);
}

/** Rewrites `vi.mock(import("./a"))` to `vi.mock("./a")`. Returns true if it visited the first argument. */
export function visitImportInMockPath<TS extends boolean>(self: P<TS, false>, call: Pinned<Call>): boolean {
  if (self.isControlFlowDead) return false;
  const data = call.target.data;
  if (data.kind !== AstExprDataKind.EDot) return false;
  const dot = data.value;
  const data2 = storeRefAsPtr<Pinned<Dot>>(dot)!.target.data;
  let api: AstRef;
  if (data2.kind === AstExprDataKind.EIdentifier) api = data2.value;
  else if (data2.kind === AstExprDataKind.EImportIdentifier) api = data2.value;
  else return false;
  const all = vecSliceMut(call.args);
  if (all.length === 0) return false;
  const allData = all[0].data;
  let path: Aim<Expr>;
  if (allData.kind === AstExprDataKind.EAwait) {
    const await_ = storeRefAsPtr<Pinned<Await>>(getValueOfData_9(all[0].data))!;
    path = new ToValueOfAwait(await_);
  } else {
    path = oneOf(all, 0);
  }
  const data3 = aimed<Expr>(path).data;
  if (data3.kind !== AstExprDataKind.EImport) return false;
  const import_ = data3.value;
  const name = storeRefAsPtr<Pinned<Dot>>(dot)!.name;
  if (
    !(isText(name, "mock") || isText(name, "unmock") || isText(name, "doMock") || isText(name, "doUnmock")) ||
    mockApi(self, api) === null
  )
    return false;
  const import2 = storeRefAsPtr<Pinned<AstEImport>>(import_)!;
  const ref = new Ref<Expr>(import2.expr);
  visitExpr(self, ref);
  import2.expr = ref.value;
  // The options are dropped, so visit them as dead code to keep them from adding import records.
  const wasControlFlowDead = self.isControlFlowDead;
  self.isControlFlowDead = true;
  const import3 = storeRefAsPtr<Pinned<AstEImport>>(import_)!;
  const ref2 = new Ref<Expr>(import3.options);
  visitExpr(self, ref2);
  import3.options = ref2.value;
  self.isControlFlowDead = wasControlFlowDead as boolean;
  const next = storeRefAsPtr<Pinned<AstEImport>>(import_)!.expr;
  aim<Expr>(path, next);
  return true;
}
