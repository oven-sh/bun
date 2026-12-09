import { fixedOf } from "dough";
import { display, isSame } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { unreachable } from "../rust/core.ts";
import { shortened, swapIn } from "../rust/rows.ts";
import { hasStack } from "./base/failure.ts";
import { NO_REF, innerIndex } from "./base/ref.ts";
import { Stmt, StmtTag } from "./ast-stmt.ts";
import type { StmtData } from "./ast-stmt.ts";
import { SymbolKind } from "./ast-symbol.ts";
import { findSymbol } from "./scan-symbols.ts";
import {
  SBlock,
  SBreak,
  SClass,
  SContinue,
  SDoWhile,
  SEnum,
  SExportClause,
  SExportDefault,
  SExportEquals,
  SExportFrom,
  SExportStar,
  SExpr,
  SFor,
  SForIn,
  SForOf,
  SFunction,
  SIf,
  SImport,
  SLabel,
  SLocal,
  SNamespace,
  SReturn,
  SSwitch,
  SThrow,
  STry,
  SWhile,
  SWith,
} from "./ast-s.ts";
import { ReplaceableExportKind, replaceableExportIsReplace, replaceableExportMapCount, replaceableExportMapGetPtr } from "./ast-runtime.ts";
import type { ReplaceableExport } from "./ast-runtime.ts";
import { sBreak, sClass, sContinue, sExportDefault, sExpr, sFunction, sLabel, sLocal, sThrow } from "./visit-stmt-2.ts";
import { sBlock, sDoWhile, sEnum, sFor, sForIn, sForOf, sIf, sNamespace, sReturn, sSwitch, sTry, sWhile, sWith } from "./visit-stmt-3.ts";
import { rangeOfIdentifier503 } from "./parser-lexer-5.ts";
import { visitExpr } from "./visit-expr.ts";
import { recordDeclaredSymbol } from "./parser-visit.ts";
import { P, reportStackOverflow } from "./parser-p.ts";
import { loadNameFromRef } from "./parser-p-3.ts";
import { recordUsage } from "./parser-p-4.ts";
import { newSymbol } from "./parser-p-7.ts";
import { declareSymbol } from "./parser-p-8.ts";
import { ignoreUsage, injectDefaultExport, injectReplacementExport } from "./parser-p-9.ts";
import { moduleExports } from "./parser-p-11.ts";
import { CLAUSE_ITEM_DEFAULT_ALIAS } from "./ast-nodes.ts";
import { Scope } from "./ast-scope.ts";

export function stmtsToList(ptr: Fixed<Stmt>): Stmt[] {
  "use inline";
  const items: Stmt[] = [];
  for (const x of ptr) items.push(x);
  return items;
}

export function listToStmts(list: Own<Stmt[]>): Fixed<Stmt> {
  "use inline";
  return fixedOf(list);
}

export function curScope(p: P): Scope {
  "use inline";
  return p.currentScope;
}

export function visitAndAppendStmt(p: P, stmts: Stmt[], stmt: Stmt): Stmt {
  // Statements nest arbitrarily deep (e.g. hundreds of `{` blocks), and each
  // level stacks a `visit_stmts` + `s_*` frame, so guard here like
  // `visit_expr_as` does for expressions.
  if (!hasStack() || p.reportedStackOverflow) {
    reportStackOverflow(p, stmt.loc);
    return stmt;
  }
  const p2 = p;
  // By default any statement ends the const local prefix
  const wasAfterAfterConstLocalPrefix = curScope(p2).isAfterConstLocalPrefix;
  curScope(p2).isAfterConstLocalPrefix = true;
  // Borrowck: `Stmt::Data` is `Copy` (`StoreRef<T>` is a thin
  // `NonNull`); take a copy of the enum so the StoreRef payload can be DerefMut'd
  // without aliasing the `&mut Stmt` we also pass through. The deref'd `&mut S::*`
  // points into the arena, not into `*stmt`.
  const dataCopy: StmtData = stmt.data;
  switch (dataCopy.kind) {
    case StmtTag.SDirective:
    case StmtTag.SComment:
    case StmtTag.SEmpty:
      curScope(p2).isAfterConstLocalPrefix = wasAfterAfterConstLocalPrefix;
      stmts.push(stmt);
      return stmt;
    case StmtTag.STypeScript:
      curScope(p2).isAfterConstLocalPrefix = wasAfterAfterConstLocalPrefix;
      return stmt;
    case StmtTag.SDebugger:
      curScope(p2).isAfterConstLocalPrefix = wasAfterAfterConstLocalPrefix;
      if (p2.define.dropDebugger) return stmt;
      stmts.push(stmt);
      return stmt;
    case StmtTag.SEnum: {
      let sr: SEnum = dataCopy.value;
      stmt = sEnum(p2, stmts, stmt, sr, wasAfterAfterConstLocalPrefix);
      return stmt;
    }
    case StmtTag.SLocal: {
      let sr: SLocal = dataCopy.value;
      stmt = sLocal(p2, stmts, stmt, sr, wasAfterAfterConstLocalPrefix);
      return stmt;
    }
    case StmtTag.SImport: {
      let sr: SImport = dataCopy.value;
      stmt = sImport(p2, stmts, stmt, sr);
      return stmt;
    }
    case StmtTag.SExportClause: {
      let sr: SExportClause = dataCopy.value;
      stmt = sExportClause(p2, stmts, stmt, sr);
      return stmt;
    }
    case StmtTag.SExportFrom: {
      let sr: SExportFrom = dataCopy.value;
      stmt = sExportFrom(p2, stmts, stmt, sr);
      return stmt;
    }
    case StmtTag.SExportStar: {
      let sr: SExportStar = dataCopy.value;
      stmt = sExportStar(p2, stmts, stmt, sr);
      return stmt;
    }
    case StmtTag.SExportDefault: {
      let sr: SExportDefault = dataCopy.value;
      stmt = sExportDefault(p2, stmts, stmt, sr);
      return stmt;
    }
    case StmtTag.SFunction: {
      let sr: SFunction = dataCopy.value;
      stmt = sFunction(p2, stmts, stmt, sr);
      return stmt;
    }
    case StmtTag.SClass: {
      let sr: SClass = dataCopy.value;
      stmt = sClass(p2, stmts, stmt, sr);
      return stmt;
    }
    case StmtTag.SExportEquals: {
      let sr: SExportEquals = dataCopy.value;
      stmt = sExportEquals(p2, stmts, stmt, sr);
      return stmt;
    }
    case StmtTag.SBreak: {
      let sr: SBreak = dataCopy.value;
      stmt = sBreak(p2, stmts, stmt, sr);
      return stmt;
    }
    case StmtTag.SContinue: {
      let sr: SContinue = dataCopy.value;
      stmt = sContinue(p2, stmts, stmt, sr);
      return stmt;
    }
    case StmtTag.SLabel: {
      let sr: SLabel = dataCopy.value;
      stmt = sLabel(p2, stmts, stmt, sr);
      return stmt;
    }
    case StmtTag.SExpr: {
      let sr: SExpr = dataCopy.value;
      stmt = sExpr(p2, stmts, stmt, sr);
      return stmt;
    }
    case StmtTag.SThrow: {
      let sr: SThrow = dataCopy.value;
      stmt = sThrow(p2, stmts, stmt, sr);
      return stmt;
    }
    case StmtTag.SReturn: {
      let sr: SReturn = dataCopy.value;
      stmt = sReturn(p2, stmts, stmt, sr);
      return stmt;
    }
    case StmtTag.SBlock: {
      let sr: SBlock = dataCopy.value;
      stmt = sBlock(p2, stmts, stmt, sr);
      return stmt;
    }
    case StmtTag.SWith: {
      let sr: SWith = dataCopy.value;
      stmt = sWith(p2, stmts, stmt, sr);
      return stmt;
    }
    case StmtTag.SWhile: {
      let sr: SWhile = dataCopy.value;
      stmt = sWhile(p2, stmts, stmt, sr);
      return stmt;
    }
    case StmtTag.SDoWhile: {
      let sr: SDoWhile = dataCopy.value;
      stmt = sDoWhile(p2, stmts, stmt, sr);
      return stmt;
    }
    case StmtTag.SIf: {
      let sr: SIf = dataCopy.value;
      stmt = sIf(p2, stmts, stmt, sr);
      return stmt;
    }
    case StmtTag.SFor: {
      let sr: SFor = dataCopy.value;
      stmt = sFor(p2, stmts, stmt, sr);
      return stmt;
    }
    case StmtTag.SForIn: {
      let sr: SForIn = dataCopy.value;
      stmt = sForIn(p2, stmts, stmt, sr);
      return stmt;
    }
    case StmtTag.SForOf: {
      let sr: SForOf = dataCopy.value;
      stmt = sForOf(p2, stmts, stmt, sr);
      return stmt;
    }
    case StmtTag.STry: {
      let sr: STry = dataCopy.value;
      stmt = sTry(p2, stmts, stmt, sr);
      return stmt;
    }
    case StmtTag.SSwitch: {
      let sr: SSwitch = dataCopy.value;
      stmt = sSwitch(p2, stmts, stmt, sr);
      return stmt;
    }
    case StmtTag.SNamespace: {
      let sr: SNamespace = dataCopy.value;
      stmt = sNamespace(p2, stmts, stmt, sr);
      return stmt;
    }
    case StmtTag.SLazyExport:
      unreachable();
  }
}

function sImport(p: P, stmts: Stmt[], stmt: Stmt, data: SImport): Stmt {
  recordDeclaredSymbol(p, data.namespaceRef);
  const defaultName = data.defaultName;
  if (defaultName !== null) recordDeclaredSymbol(p, defaultName.ref);
  const items = data.items;
  if (items.length !== 0) for (const item of items) recordDeclaredSymbol(p, item.name.ref);
  stmts.push(stmt);
  return stmt;
}

function sExportEquals(p: P, stmts: Stmt[], stmt: Stmt, data: SExportEquals): Stmt {
  // "module.exports = value"
  // Evaluate lhs before visiting the rhs
  // (`module_exports` builds via `new_expr`, `visit_expr` mutates parser state).
  const lhs = moduleExports(p, stmt.loc);
  data.value = visitExpr(p, data.value);
  stmts.push(Stmt.assign(lhs, data.value));
  recordUsage(p, p.moduleRef);
  return stmt;
}

function sExportClause(p: P, stmts: Stmt[], stmt: Stmt, data: SExportClause): Stmt {
  // "export {foo}"
  const items = data.items;
  const itemsLen = items.length;
  let end: usize = 0;
  let anyReplaced: boolean = false;
  if (replaceableExportMapCount(p.options.features.replaceExports) > 0) {
    for (let i = 0; i < itemsLen; i++) {
      const name = loadNameFromRef(p, items[i].name.ref);
      const symbol = findSymbol(p, items[i].aliasLoc, name);
      const ref = symbol.ref;
      const entry = replaceableExportMapGetPtr(p.options.features.replaceExports, name);
      if (entry !== null) {
        if (!replaceableExportIsReplace(entry)) ignoreUsage(p, symbol.ref);
        injectReplacementExport(p, stmts, symbol.ref, stmt.loc, entry);
        anyReplaced = true;
        continue;
      }
      if (p.symbols[innerIndex(ref)].kind === SymbolKind.Unbound) {
        // Silently strip exports of non-local symbols in TypeScript, since
        // those likely correspond to type-only exports. But report exports of
        // non-local symbols as errors in JavaScript.
        if (!p.typescript) {
          const r = rangeOfIdentifier503(p.source, items[i].name.loc);
          p.log.error(p.source, r, `"${display(name)}" is not declared in this file`);
        }
        continue;
      }
      items[i].name = items[i].name.withRef(ref);
      // Compaction: items[..end] is the kept prefix; items[i] is dead
      // after this iteration and the slice is truncated to `end` below.
      swapIn(items, end, i);
      end++;
    }
  } else {
    for (let i = 0; i < itemsLen; i++) {
      const name = loadNameFromRef(p, items[i].name.ref);
      const symbol = findSymbol(p, items[i].aliasLoc, name);
      const ref = symbol.ref;
      if (p.symbols[innerIndex(ref)].kind === SymbolKind.Unbound) {
        // Silently strip exports of non-local symbols in TypeScript, since
        // those likely correspond to type-only exports. But report exports of
        // non-local symbols as errors in JavaScript.
        if (!p.typescript) {
          const r = rangeOfIdentifier503(p.source, items[i].name.loc);
          p.log.error(p.source, r, `"${display(name)}" is not declared in this file`);
          continue;
        }
        continue;
      }
      items[i].name = items[i].name.withRef(ref);
      // Compaction: items[..end] is the kept prefix; items[i] is dead
      // after this iteration and the slice is truncated to `end` below.
      swapIn(items, end, i);
      end++;
    }
  }
  const removeForTreeShaking = anyReplaced && end === 0 && itemsLen > 0 && p.options.treeShaking;
  // Truncate `data.items` to `end` by reslicing the arena view.
  data.items = shortened(data.items, end);
  if (removeForTreeShaking) return stmt;
  stmts.push(stmt);
  return stmt;
}

/** Applies a `replace_exports` entry to `alias`, a re-exported name with no local binding in this module. */
function replaceReexport(p: P, stmts: Stmt[], alias: Bytes, entry: ReplaceableExport): void {
  "use cold";
  if (entry.kind === ReplaceableExportKind.Replace && isSame(alias, CLAUSE_ITEM_DEFAULT_ALIAS)) {
    const value = entry.value;
    injectDefaultExport(p, stmts, value, -1);
    return;
  }
  if (entry.kind === ReplaceableExportKind.Replace) {
    // In TypeScript, `declare_symbol` lets a declaration replace an import with the same name.
    // Report a conflict here instead.
    if (p.typescript) {
      const import_ = p.currentScope.getMemberWithHash(alias, Scope.getMemberHash(alias));
      if (import_ !== null && p.symbols[innerIndex(import_.ref)].kind === SymbolKind.Import) {
        p.log.alreadyDeclared(p.source, alias, -1, import_.loc);
        return;
      }
    }
    const declared = declareSymbol(p, SymbolKind.Other, -1, alias);
    injectReplacementExport(p, stmts, declared, -1, entry);
    return;
  }
  injectReplacementExport(p, stmts, NO_REF, -1, entry);
}

function sExportFrom(p: P, stmts: Stmt[], stmt: Stmt, data: SExportFrom): Stmt {
  // "export {foo} from 'path'"
  const name = loadNameFromRef(p, data.namespaceRef);
  data.namespaceRef = newSymbol(p, SymbolKind.Other, name);
  curScope(p).generated.push(data.namespaceRef);
  recordDeclaredSymbol(p, data.namespaceRef);
  const items = data.items;
  if (replaceableExportMapCount(p.options.features.replaceExports) > 0) {
    let j: usize = 0;
    // This is a re-export and the symbols created here are used to reference
    for (let i = 0; i < items.length; i++) {
      const oldRef = items[i].name.ref;
      // alias is arena-owned (`ArenaStr`), valid for 'a.
      const alias = items[i].alias;
      const entry = replaceableExportMapGetPtr(p.options.features.replaceExports, alias);
      if (entry !== null) {
        replaceReexport(p, stmts, alias, entry);
        continue;
      }
      const name2 = loadNameFromRef(p, oldRef);
      const ref = newSymbol(p, SymbolKind.Import, name2);
      curScope(p).generated.push(ref);
      recordDeclaredSymbol(p, ref);
      // Compaction: items[..j] is the kept prefix; items[i] is dead
      // after this iteration and the slice is truncated to `j` below.
      swapIn(items, j, i);
      items[j].name = items[j].name.withRef(ref);
      j++;
    }
    // Truncate `data.items` to `j` by reslicing the arena view.
    data.items = shortened(data.items, j);
  } else {
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const name2 = loadNameFromRef(p, item.name.ref);
      const ref = newSymbol(p, SymbolKind.Import, name2);
      curScope(p).generated.push(ref);
      recordDeclaredSymbol(p, ref);
      item.name = item.name.withRef(ref);
    }
  }
  stmts.push(stmt);
  return stmt;
}

function sExportStar(p: P, stmts: Stmt[], stmt: Stmt, data: SExportStar): Stmt {
  // "export * from 'path'"
  const name = loadNameFromRef(p, data.namespaceRef);
  data.namespaceRef = newSymbol(p, SymbolKind.Other, name);
  curScope(p).generated.push(data.namespaceRef);
  recordDeclaredSymbol(p, data.namespaceRef);
  // "export * as ns from 'path'"
  const alias = data.alias;
  if (alias !== null) {
    if (replaceableExportMapCount(p.options.features.replaceExports) > 0) {
      const aliasName = alias.originalName;
      const entry = replaceableExportMapGetPtr(p.options.features.replaceExports, aliasName);
      if (entry !== null) {
        replaceReexport(p, stmts, aliasName, entry);
        return stmt;
      }
    }
  }
  stmts.push(stmt);
  return stmt;
}
