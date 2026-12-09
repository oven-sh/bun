import { fixedOf } from "dough";
import { Vec8, bytesOf, display, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Ref } from "../rust/core.ts";
import { IntMap } from "../rust/maps.ts";
import { moveAll } from "../rust/rows.ts";
import { NO_REF, innerIndex, isSameRef, keyOfRef } from "./base/ref.ts";
import type { SymbolRef } from "./base/ref.ts";
import { Stmt, StmtTag } from "./ast-stmt.ts";
import { Sym, SymbolKind } from "./ast-symbol.ts";
import { OpCode } from "./ast-op.ts";
import { ImportRecordTag, isTestModule } from "./ast-import-record.ts";
import { LocalKind, LocalOrigin, SExpr, SImport, SLocal, localKindIsUsing } from "./ast-s.ts";
import { Binding, BindingTag } from "./ast-binding.ts";
import { Decl, NamespaceAlias } from "./ast-g.ts";
import { ImportKind, SourceRange } from "./ast.ts";
import type { Loc } from "./ast.ts";
import { ECall, eIdentifierInit, eImportIdentifierWasOriginallyIdentifier } from "./ast-e.ts";
import { EAwait, EImport, EString } from "./ast-e-2.ts";
import { EXPR_EMPTY, Expr, ExprTag } from "./ast-expr.ts";
import { BIdentifier } from "./ast-b.ts";
import { JEST_GLOBALS } from "./parser-parser-2.ts";
import { visitExpr } from "./visit-expr.ts";
import { P } from "./parser-p.ts";
import { loadNameFromRef, newExprEAwait, newExprEIdentifier, newExprEImport, newExprEString } from "./parser-p-3.ts";
import { recordUsage } from "./parser-p-4.ts";
import { generateTempRef } from "./parser-p-11.ts";
import { ExportsKind, NoOptionalChain, Part } from "./ast-nodes.ts";

const BYTES_DEFAULT = bytesOf("default");

export const enum MockApi {
  Vi,
  Jest,
}

export function mockApiFromExportName(name: Uint8Array): MockApi | null {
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
export function dropNamespaceOfLoweredCallee(symbols: Sym[], callee: Ref<Expr>): boolean {
  const data = callee.value.data;
  if (data.kind !== ExprTag.EImportIdentifier) return false;
  const import_ = data.value;
  const symbol = symbols[innerIndex(import_)];
  // A TypeScript namespace member from another block also has a `namespace_alias`, but keeps its `this`.
  const isLowered =
    eImportIdentifierWasOriginallyIdentifier(import_) && symbol.kind === SymbolKind.Import && symbol.namespaceAlias !== null;
  if (isLowered) callee.value = new Expr(callee.value.loc, { kind: ExprTag.ENumber, value: 0 }).joinWithComma(callee.value);
  return isLowered;
}

/** Picks the transpiler cache key, so `bun test` and `bun run` have to compute the same answer. */
export function usesTestApi(p: P): boolean {
  return (
    p.hasHoistedMockStmt ||
    p.importRecords.some(record => isTestModule(record.path.text)) ||
    JEST_GLOBALS.some(global => {
      const it = p.moduleScope.members.get(global);
      return it !== null && p.symbols[innerIndex(it.ref)].kind === SymbolKind.Unbound;
    })
  );
}

export function importsVitest(p: P): boolean {
  return p.importRecords.some(record => isText(record.path.text, "vitest"));
}

/**
 * Vitest finishes running each import before it starts the next. Static imports are all linked before any of them
 * runs, and once a module is linked the only way to mock it is to overwrite its exports.
 */
function runsImportsInTurn(p: P, stmts: Fixed<Stmt>): boolean {
  let holds = false;
  if (p.options.features.isTestEntryPoint && hasGlobalsOfVitest(p)) {
    const items: Stmt[] = [];
    for (const x of stmts) {
      const data = x.data;
      if (data.kind === StmtTag.SImport && !isTestModule(p.importRecords[data.value.importRecordIndex].path.text)) items.push(x);
    }
    if (1 < items.length) holds = true;
  }
  return holds;
}

export function hasGlobalsOfVitest(p: P): boolean {
  return p.options.features.vitestGlobals || importsVitest(p);
}

function globalMockApi(p: P, name: Uint8Array): MockApi | null {
  const found = mockApiFromExportName(name);
  if (found === null) return null;
  if (found === MockApi.Jest && hasGlobalsOfVitest(p)) return null;
  return found;
}

function mockApi(p: P, ref: SymbolRef): MockApi | null {
  const global = p.jest.refs.findIndex(global => isSameRef(global, ref));
  if (global >= 0) return globalMockApi(p, JEST_GLOBALS[global]);
  return p.importedMockApis.get(keyOfRef(ref));
}

function unvisitedTopLevelSymbol(p: P, name: SymbolRef): SymbolRef | null {
  const it = p.moduleScope.members.get(loadNameFromRef(p, name));
  return it !== null ? it.ref : null;
}

/** Globals have no symbol before the visit pass, so an unbound identifier is matched by name. */
function unvisitedTopLevelMockApi(p: P, name: SymbolRef): MockApi | null {
  const symbol = unvisitedTopLevelSymbol(p, name);
  if (symbol !== null) return mockApi(p, symbol);
  return globalMockApi(p, loadNameFromRef(p, name));
}

/** Returns (api, method). For a `jest.mock(...).unmock(...)` chain, that's the last method. */
function unvisitedTopLevelMockCall(p: P, expr: Expr): [MockApi, Bytes] | null {
  const data = expr.data;
  let callee: Expr = data.kind === ExprTag.EAwait ? data.value.value : expr;
  let lastName: Bytes | null = null;
  for (;;) {
    const data2 = callee.data;
    if (data2.kind !== ExprTag.ECall) return null;
    const call = data2.value;
    const data3 = call.target.data;
    if (data3.kind !== ExprTag.EDot) return null;
    const dot = data3.value;
    if (call.optionalChain !== NoOptionalChain.None || dot.optionalChain !== NoOptionalChain.None) return null;
    const isChain = lastName !== null;
    // Like babel-jest, one call that can't be hoisted keeps the whole chain in place.
    if (isChain) {
      const slice = dot.name;
      if (!isText(slice, "mock") && !isText(slice, "unmock")) return null;
    }
    if (lastName === null) lastName = dot.name;
    const lastName2 = lastName!;
    const data4 = dot.target.data;
    if (data4.kind === ExprTag.EIdentifier) {
      const id = data4.value;
      const api = unvisitedTopLevelMockApi(p, id);
      if (api === null) return null;
      return !isChain || api === MockApi.Jest ? [api, lastName2] : null;
    }
    if (data4.kind === ExprTag.ECall) {
      callee = dot.target;
    } else {
      return null;
    }
  }
}

function isHoistedMockStmt(p: P, stmt: Stmt): boolean {
  const data = stmt.data;
  if (data.kind === StmtTag.SExpr) {
    const expr = data.value;
    const found = unvisitedTopLevelMockCall(p, expr.value);
    if (
      found !== null &&
      (isText(found[1], "mock") || isText(found[1], "unmock") || (found[0] === MockApi.Vi && isText(found[1], "hoisted")))
    )
      return true;
    return false;
  }
  if (data.kind === StmtTag.SLocal) {
    const local = data.value;
    return (
      !localKindIsUsing(local.kind) &&
      local.decls.some(decl => {
        let holds = false;
        if (decl.value !== null) {
          const value = decl.value;
          const found = unvisitedTopLevelMockCall(p, value);
          if (found !== null && found[0] === MockApi.Vi && isText(found[1], "hoisted")) holds = true;
        }
        return holds;
      })
    );
  }
  return false;
}

function isUnvisitedPrimitiveLiteral(p: P, expr: Expr): boolean {
  const data = expr.data;
  switch (data.kind) {
    case ExprTag.EString:
    case ExprTag.ENumber:
    case ExprTag.EBigInt:
    case ExprTag.EBoolean:
    case ExprTag.ENull:
      return true;
    case ExprTag.EUnary: {
      const unary = data.value;
      let holds = false;
      if (unary.op === OpCode.UnNeg) {
        const data2 = unary.value.data;
        if (data2.kind === ExprTag.ENumber || data2.kind === ExprTag.EBigInt) holds = true;
      }
      return holds;
    }
    case ExprTag.EIdentifier: {
      const id = data.value;
      return isText(loadNameFromRef(p, id), "undefined") && unvisitedTopLevelSymbol(p, id) === null;
    }
    default:
      return false;
  }
}

/** Like babel-jest, `const a = "a"` is hoisted with the mocks so their factories can read it. */
function isPrimitiveLiteralDeclaration(p: P, stmt: Stmt): boolean {
  const data = stmt.data;
  if (data.kind !== StmtTag.SLocal) return false;
  const local = data.value;
  return (
    (local.kind === LocalKind.KConst || local.kind === LocalKind.KLet) &&
    local.decls.every(decl => {
      const data2 = decl.binding.data;
      return data2.kind === BindingTag.BIdentifier && decl.value !== null && isUnvisitedPrimitiveLiteral(p, decl.value);
    })
  );
}

/** Must run before the visit pass. */
export function planMockHoisting(p: P, stmts: Fixed<Stmt>): Fixed<MockHoistOrder> | null {
  p.hasHoistedMockStmt = stmts.some(stmt => isHoistedMockStmt(p, stmt));
  if (!p.options.features.injectJestGlobals || (!p.hasHoistedMockStmt && !runsImportsInTurn(p, stmts))) return null;
  p.didApplyTestFeature = true;
  const exported = new IntMap<boolean>();
  for (const stmt of stmts) {
    const data = stmt.data;
    if (data.kind === StmtTag.SExportClause) {
      const clause = data.value;
      for (const item of clause.items) {
        const ref = unvisitedTopLevelSymbol(p, item.name.ref);
        if (ref !== null) exported.set(keyOfRef(ref), true);
      }
    }
  }
  const order: MockHoistOrder[] = [];
  for (const stmt of stmts) {
    const data = stmt.data;
    order.push(
      data.kind === StmtTag.SImport
        ? planImport(p, data.value, exported)
        : isHoistedMockStmt(p, stmt) || isPrimitiveLiteralDeclaration(p, stmt)
          ? MockHoistOrder.Hoisted
          : MockHoistOrder.InPlace,
    );
  }
  return fixedOf(order);
}

/** Aliases a lowered import's names to its namespace, so `a` prints as `ns.a`. */
function planImport(p: P, import_: SImport, exported: IntMap<boolean>): MockHoistOrder {
  const record = p.importRecords[import_.importRecordIndex];
  // An import of "bun" prints as `var`s that read `globalThis.Bun`.
  if (isTestModule(record.path.text) || isText(record.path.text, "bun")) return MockHoistOrder.BeforeHoisted;
  if (import_.phaseDefer || record.loader !== null || record.tag !== ImportRecordTag.None) return MockHoistOrder.InPlace;
  // `export { a }` needs `a` to be a binding.
  const defaultName = import_.defaultName;
  if ((defaultName !== null && exported.has(keyOfRef(defaultName.ref))) || import_.items.some(x => exported.has(keyOfRef(x.name.ref))))
    return MockHoistOrder.InPlace;
  if (import_.starNameLoc === -1) {
    if (defaultName !== null || import_.items.length > 0) {
      p.tempRefCount++;
      const namespace = p.symbols[innerIndex(import_.namespaceRef)];
      const s = new Vec8();
      const result = s.addUtf8(`${display(namespace.originalName)}$${p.tempRefCount}`);
      namespace.originalName = s.finish();
    }
  }
  if (import_.defaultName !== null) {
    const name = import_.defaultName;
    const ref = name.ref;
    const alias = BYTES_DEFAULT;
    p.symbols[innerIndex(ref)].namespaceAlias = new NamespaceAlias(import_.namespaceRef, alias, false, import_.importRecordIndex);
  }
  for (const x of import_.items) {
    const ref = x.name.ref;
    const alias = x.alias;
    p.symbols[innerIndex(ref)].namespaceAlias = new NamespaceAlias(import_.namespaceRef, alias, false, import_.importRecordIndex);
  }
  return MockHoistOrder.LoweredImport;
}

/** `ImportKind::Dynamic` on an `S::Import`'s record tells `ImportScanner` to lower it. */
export function appendHoistedMocks(p: P, before: Part[], hoisted: Part[], imports: Part[], exportsKind: ExportsKind): void {
  if (exportsKind !== ExportsKind.Cjs) {
    for (const stmt of imports) {
      for (const x of stmt.stmts) {
        const data = x.data;
        if (data.kind === StmtTag.SImport) {
          const import_ = data.value;
          p.importRecords[import_.importRecordIndex].kind = ImportKind.Dynamic;
        }
      }
    }
  }
  moveAll(before, hoisted);
  moveAll(before, imports);
}

export function lowerImportToDynamic(p: P, import_: SImport, loc: Loc): Stmt {
  const record = p.importRecords[import_.importRecordIndex];
  const path = record.path.text;
  const pathLoc = record.range.loc;
  const path2 = newExprEString(p, EString.init(path), pathLoc);
  const namespace = newExprEImport(p, new EImport(path2, EXPR_EMPTY, import_.importRecordIndex, NO_REF), loc);
  const value = newExprEAwait(p, new EAwait(namespace), loc);
  if (p.topLevelAwaitKeyword.isEmpty()) p.topLevelAwaitKeyword = new SourceRange(loc, 6);
  if (import_.defaultName === null && import_.items.length === 0 && import_.starNameLoc === -1)
    return new Stmt(loc, { kind: StmtTag.SExpr, value: new SExpr(value, false) });
  const binding = new Binding(loc, { kind: BindingTag.BIdentifier, value: new BIdentifier(import_.namespaceRef) });
  return new Stmt(loc, {
    kind: StmtTag.SLocal,
    value: new SLocal(LocalKind.KConst, fixedOf([new Decl(binding, value)]), false, LocalOrigin.Normal),
  });
}

/** These find the file or the position of the call in the frame of their caller, which a tail call drops. */
function readsFrameOfCaller(p: P, call: ECall): boolean {
  const data = call.target.data;
  if (data.kind !== ExprTag.EDot) return false;
  const dot = data.value;
  let api: MockApi | null;
  const slice = dot.name;
  if (isText(slice, "toMatchInlineSnapshot") || isText(slice, "toThrowErrorMatchingInlineSnapshot")) return true;
  if (isText(slice, "mock") || isText(slice, "doMock") || isText(slice, "unmock")) {
    api = null;
  } else if (isText(slice, "doUnmock") || isText(slice, "importActual") || isText(slice, "importMock")) {
    api = MockApi.Vi;
  } else if (
    isText(slice, "dontMock") ||
    isText(slice, "requireActual") ||
    isText(slice, "requireMock") ||
    isText(slice, "createMockFromModule")
  ) {
    api = MockApi.Jest;
  } else {
    return false;
  }
  const data2 = dot.target.data;
  const found =
    data2.kind === ExprTag.EIdentifier
      ? mockApi(p, data2.value)
      : data2.kind === ExprTag.EImportIdentifier
        ? mockApi(p, data2.value)
        : null;
  if (found === null) return false;
  if (api === null && found !== null) return true;
  if (api !== null && api === MockApi.Vi && found !== null) {
    if (found === MockApi.Vi) return true;
    return false;
  }
  if (found === MockApi.Jest) return true;
  return false;
}

/** Splits `return vi.importActual("./a")` into `const value = vi.importActual("./a"); return value`. Returns the first statement. */
export function keepFrameForReturnedCall(p: P, returned: Ref<Expr>): Stmt | null {
  if (
    p.isControlFlowDead ||
    !p.options.features.injectJestGlobals ||
    !returned.value.anyInTailPosition((last: Expr): boolean => {
      const data = last.data;
      if (data.kind === ExprTag.ECall && readsFrameOfCaller(p, data.value)) return true;
      return false;
    })
  )
    return null;
  p.didApplyTestFeature = true;
  const loc = returned.value.loc;
  const ref = generateTempRef(p, null);
  const binding = new Binding(loc, { kind: BindingTag.BIdentifier, value: new BIdentifier(ref) });
  const value = returned.value;
  returned.value = newExprEIdentifier(p, eIdentifierInit(ref), loc);
  recordUsage(p, ref);
  return new Stmt(loc, {
    kind: StmtTag.SLocal,
    value: new SLocal(LocalKind.KConst, fixedOf([new Decl(binding, value)]), false, LocalOrigin.Normal),
  });
}

/** Rewrites `vi.mock(import("./a"))` to `vi.mock("./a")`. Returns true if it visited the first argument. */
export function visitImportInMockPath(p: P, call: ECall): boolean {
  if (p.isControlFlowDead) return false;
  const data = call.target.data;
  if (data.kind !== ExprTag.EDot) return false;
  const dot = data.value;
  let api: SymbolRef;
  const data2 = dot.target.data;
  if (data2.kind === ExprTag.EIdentifier) {
    const id = data2.value;
    api = id;
  } else if (data2.kind === ExprTag.EImportIdentifier) {
    const id2 = data2.value;
    api = id2;
  } else {
    return false;
  }
  if (call.args.length <= 0) return false;
  const data3 = call.args[0].data;
  const data4 = data3.kind === ExprTag.EAwait ? data3.value.value.data : data3;
  if (data4.kind !== ExprTag.EImport) return false;
  let import_: EImport = data4.value;
  const slice = dot.name;
  if (
    (!isText(slice, "mock") && !isText(slice, "unmock") && !isText(slice, "doMock") && !isText(slice, "doUnmock")) ||
    mockApi(p, api) === null
  )
    return false;
  import_.expr = visitExpr(p, import_.expr);
  // The options are dropped, so visit them as dead code to keep them from adding import records.
  const wasControlFlowDead = p.isControlFlowDead;
  p.isControlFlowDead = true;
  import_.options = visitExpr(p, import_.options);
  p.isControlFlowDead = wasControlFlowDead;
  if (data3.kind === ExprTag.EAwait) data3.value.value = import_.expr;
  else call.args[0] = import_.expr;
  p.didApplyTestFeature = true;
  return true;
}
