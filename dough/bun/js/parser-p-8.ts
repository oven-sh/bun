import { fixedOf } from "dough";
import { NOTHING, bytesOf, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { unreachable } from "../rust/core.ts";
import { saturatingAdd32 } from "../rust/numbers.ts";
import { BytesMap, IntMap } from "../rust/maps.ts";
import { innerIndex, isEmptyRef, keyOfRef, refOrNull } from "./base/ref.ts";
import type { SymbolRef } from "./base/ref.ts";
import { Member, keyOfName } from "./base/members.ts";
import { Path } from "./base/path.ts";
import { isStrictModeReservedWord } from "./base/text.ts";
import { T } from "./ast-lexer-tables.ts";
import { Stmt, StmtTag } from "./ast-stmt.ts";
import { SymbolKind, followSymbols, symbolKindIsFunction, useDefault, useMerge, useUnscoped } from "./ast-symbol.ts";
import { findSymbol } from "./scan-symbols.ts";
import { ImportRecord, ImportRecordTag } from "./ast-import-record.ts";
import { SOURCE_INDEX_INVALID } from "./ast-base.ts";
import { LocalKind, LocalOrigin, SLocal, localKindDefault } from "./ast-s.ts";
import { maybeRewritePropertyAccess } from "./parser-fold.ts";
import { Binding, BindingTag } from "./ast-binding.ts";
import { Decl, Fn, Property, PropertyKind } from "./ast-g.ts";
import { Pragma } from "./options-types-jsx.ts";
import { FnFlag, ImportKind, LogLevel, PropertyFlag, SourceRange } from "./ast.ts";
import type { Loc } from "./ast.ts";
import { CommonJSExportValueKind } from "./ast-result.ts";
import {
  CallUnwrap,
  EDot,
  EObject,
  eIdentifierInit,
  eIdentifierWithCanBeRemovedIfUnused,
  eIdentifierWithMustKeepDueToWithStmt,
} from "./ast-e.ts";
import { EString } from "./ast-e-2.ts";
import { Expr, ExprTag } from "./ast-expr.ts";
import { BIdentifier } from "./ast-b.ts";
import { loc } from "./parser-lexer.ts";
import { isContextualKeyword } from "./parser-lexer-3.ts";
import { rangeOfIdentifier503 } from "./parser-lexer-5.ts";
import { UsedAs, usedAsIsAssigned, usedAsIsCallee } from "./parser-parser.ts";
import { ParseStatementOptions, PrependTempRefsOpts, StrictModeFeature, statementScopeIsNamespace } from "./parser-parser-2.ts";
import { visitStmtsAndPrependTempRefs } from "./parser-visit.ts";
import { P } from "./parser-p.ts";
import { loadNameFromRef, newExprEDot } from "./parser-p-3.ts";
import { clearSymbolUsagesFromDeadPart, handleIdentifier, takeSymbolUses } from "./parser-p-4.ts";
import { willUseRenamer } from "./parser-p-5.ts";
import { hashGeneratedName, isStrictMode, markStrictModeFeature, newSymbol } from "./parser-p-7.ts";
import {
  classCanBeRemovedIfUnused,
  exprCanBeRemovedIfUnusedWithoutDceCheck,
  keepExprSymbolName,
  recordImportPropertyUse,
} from "./parser-p-9.ts";
import { DeclaredSymbol, LocRef, NoOptionalChain, Part, PartTag, PropertyUse, StmtOrExprKind } from "./ast-nodes.ts";
import { Scope, ScopeKind, SymbolMergeResult } from "./ast-scope.ts";
import { NO_SCOPES, NO_STMTS } from "./tables.ts";

const BYTES_OF = bytesOf("of");
const BYTES___PROTO__ = bytesOf("__proto__");

/**
 * Create a parser-generated symbol (runtime/JSX auto-imports, fast-refresh
 * hooks, etc.) and register it on `module_scope.generated` only.
 *
 * Never inserts into `current_scope.members`, so a user binding of the
 * same name in any scope cannot capture it. Safe to call from the visit
 * pass where `current_scope` is nested.
 *
 * Name selection:
 * - [`Self::will_use_renamer`] (bundle or `minify_identifiers`): keep
 *   `name` as-is. Collision-free printing additionally requires the ref
 *   to land in some live `Part.declared_symbols` with `is_top_level =
 *   true` (or the file to be CJS-wrapped); callers do this via their
 *   import-stmt emitters (`generate_import_stmt` etc.).
 *   `module_scope.generated` alone is not read by `NumberRenamer`'s
 *   top-level pass for wrap=none/ESM.
 * - Otherwise: `printAst` uses `Renamer::no_op`, which prints
 *   `symbol.original_name` verbatim with no collision handling. The
 *   `generatedSymbolName` hash suffix appended here is the sole
 *   collision guard on that path.
 *
 * The `'static` bound is the line: generated symbols whose name is
 * computed at runtime (react-compiler temps, namespace refs from import
 * paths, `${name}` CJS-export shims) hand-roll `new_symbol` +
 * `module_scope.generated.append` instead.
 */
export function declareGeneratedSymbol(p: P, kind: SymbolKind, name: Bytes): SymbolRef {
  let ref: SymbolRef;
  if (willUseRenamer(p)) {
    ref = newSymbol(p, kind, name);
  } else {
    const hashed = hashGeneratedName(p, name);
    ref = newSymbol(p, kind, hashed);
  }
  p.moduleScope.generated.push(ref);
  return ref;
}

export function declareSymbol(p: P, kind: SymbolKind, loc: Loc, name: Bytes): SymbolRef {
  // Forbid declaring a symbol with a reserved word in strict mode
  if (isStrictMode(p) && isStrictModeReservedWord(name))
    markStrictModeFeature(p, StrictModeFeature.ReservedWord, rangeOfIdentifier503(p.source, loc), name);
  // Allocate a new symbol
  let ref: SymbolRef = newSymbol(p, kind, name);
  let scope: Scope = p.currentScope;
  const scopeKind: ScopeKind = scope.kind;
  const entry = scope.members.getOrPut(keyOfName(name), name);
  if (entry.found) {
    const existing = entry.member;
    const symbolIdx = innerIndex(existing.ref);
    const merge: SymbolMergeResult = Scope.canMergeSymbolKinds(p.typescript, scopeKind, p.symbols[symbolIdx].kind, kind);
    switch (merge) {
      case SymbolMergeResult.Forbidden: {
        const orig = p.symbols[symbolIdx].originalName;
        p.log.alreadyDeclared(p.source, orig, loc, existing.loc);
        return existing.ref;
      }
      case SymbolMergeResult.KeepExisting:
        ref = existing.ref;
        break;
      case SymbolMergeResult.ReplaceWithNew: {
        p.symbols[symbolIdx].link = ref;
        const existingKind: SymbolKind = p.symbols[symbolIdx].kind;
        // If these are both functions, remove the overwritten declaration
        if (symbolKindIsFunction(kind) && symbolKindIsFunction(existingKind)) {
          p.symbols[symbolIdx].setRemoveOverwrittenFunctionDeclaration(true);
        } else if (
          p.currentScope === p.moduleScope &&
          ((existingKind === SymbolKind.Hoisted && symbolKindIsFunction(kind)) ||
            (symbolKindIsFunction(existingKind) && kind === SymbolKind.Hoisted))
        ) {
          // "var foo; function foo() {}" or "function foo() {} var foo;"
          p.hasTopLevelFunctionMergedWithVar = true;
        }
        break;
      }
      case SymbolMergeResult.BecomePrivateGetSetPair:
        ref = existing.ref;
        p.symbols[symbolIdx].kind = SymbolKind.PrivateGetSetPair;
        break;
      case SymbolMergeResult.BecomePrivateStaticGetSetPair:
        ref = existing.ref;
        p.symbols[symbolIdx].kind = SymbolKind.PrivateStaticGetSetPair;
        break;
      case SymbolMergeResult.OverwriteWithNew:
        break;
    }
  }
  entry.member = new Member(ref, loc);
  return ref;
}

export function validateFunctionName(p: P, func: Fn): void {
  const name = func.name;
  if (name !== null) {
    const originalName = p.symbols[innerIndex(name.ref)].originalName;
    if ((func.flags & (1 << FnFlag.IsAsync)) !== 0 && isText(originalName, "await")) {
      p.log.error(p.source, rangeOfIdentifier503(p.source, name.loc), 'An async function cannot be named "await"');
      return;
    }
    if ((func.flags & (1 << FnFlag.IsGenerator)) !== 0 && isText(originalName, "yield")) {
      p.log.error(p.source, rangeOfIdentifier503(p.source, name.loc), 'A generator function expression cannot be named "yield"');
      return;
    }
    return;
  }
}

export function declareBinding(p: P, kind: SymbolKind, binding: Binding, opts: ParseStatementOptions): Binding {
  const data = binding.data;
  switch (data.kind) {
    case BindingTag.BMissing:
      break;
    case BindingTag.BIdentifier: {
      const bind = data.value;
      if (!opts.isTypescriptDeclare || (statementScopeIsNamespace(opts.scope) && opts.isExport))
        bind.ref = declareSymbol(p, kind, binding.loc, loadNameFromRef(p, bind.ref));
      break;
    }
    case BindingTag.BArray: {
      const bind = data.value;
      const items = bind.itemsMut();
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        item.binding = declareBinding(p, kind, item.binding, opts);
      }
      break;
    }
    case BindingTag.BObject: {
      const bind = data.value;
      const items = bind.propertiesMut();
      for (let i = 0; i < items.length; i++) {
        const prop = items[i];
        prop.value = declareBinding(p, kind, prop.value, opts);
      }
      break;
    }
  }
  return binding;
}

export function addImportRecord(p: P, kind: ImportKind, loc: Loc, name: Bytes): u32 {
  "use inline";
  return addImportRecordByRange(p, kind, p.source.rangeOfString(loc), name);
}

export function addImportRecordByRange(p: P, kind: ImportKind, range: SourceRange, name: Bytes): u32 {
  return addImportRecordByRangeAndPath(p, kind, range, Path.of(name));
}

export function addImportRecordByRangeAndPath(p: P, kind: ImportKind, range: SourceRange, path: Path): u32 {
  const path2 = path;
  const index = p.importRecords.length;
  // No `impl Default for ImportRecord` (range/path/kind have no defaults) —
  // spell out the optional fields explicitly.
  p.importRecords.push(new ImportRecord(range, path2, kind, ImportRecordTag.None, null, SOURCE_INDEX_INVALID, NOTHING, 0));
  return index;
}

export function popScope(p: P): void {
  // `StoreRef` handle is `Copy` and does not borrow `self`, so the loop
  // body can write to `self.symbols` (disjoint allocation) while the
  // scope is read via `Deref`.
  const currentScope = p.currentScope;
  // We cannot rename anything inside a scope containing a direct eval() call
  if (currentScope.containsDirectEval) {
    for (let each = currentScope.members.first; each !== null; each = each.next) {
      const member: [Bytes, Member] = [each.name, each.member];
      p.symbols[innerIndex(member[1].ref)].setMustNotBeRenamed(true);
    }
  }
  // The parse pass pops scopes before the visit pass numbers them.
  let scope: Scope = currentScope;
  if (scope.visitSpan[0] !== 0xffffffff) scope.visitSpan[1] = p.visitScopeCount - 1;
  p.currentScope = currentScope.parent!;
}

export function markExprAsParenthesized(p: P, expr: Expr): Expr {
  const data = expr.data;
  if (data.kind === ExprTag.EArray) {
    const ex = data.value;
    ex.isParenthesized = true;
    return expr;
  }
  if (data.kind === ExprTag.EObject) {
    const ex2 = data.value;
    ex2.isParenthesized = true;
    return expr;
  }
  return expr;
}

export function panic(p: P, fmt: string, args: string): never {
  "use cold";
  return panicLoc(p, fmt, args, null);
}

function panicLoc(p: P, fmt: string, args: string, loc2: Loc | null): never {
  "use cold";
  // panic during visit pass leaves the lexer at the end, which
  // would make this location absolutely useless.
  const location = loc2 !== null ? loc2 : loc(p.lexer);
  if (location < p.lexer.source.contents.length && location !== -1) p.log.error(p.source, new SourceRange(location, 0), "panic here");
  p.log.level = LogLevel.Verbose;
  unreachable();
}

function jsxStringsToMemberExpression(p: P, loc: Loc, parts: Fixed<Bytes>): Expr {
  const result = findSymbol(p, loc, parts[0]);
  const value = handleIdentifier(
    p,
    loc,
    eIdentifierWithCanBeRemovedIfUnused(eIdentifierWithMustKeepDueToWithStmt(eIdentifierInit(result.ref), result.isInsideWithScope), true),
    parts[0],
    parts.length > 1 ? UsedAs.Object : UsedAs.Value,
    true,
  );
  if (parts.length > 1) return memberExpression(p, loc, value, fixedOf(parts, 1));
  return value;
}

/**
 * The classic runtime's `options.jsx.factory` / `options.jsx.fragment` as
 * a member expression (`React.createElement`), resolved from the current
 * scope. `options.jsx` is dropped when `Parser::parse` returns, but the
 * parts live on in symbols and `E::Dot.name` until the printer runs, so
 * they are duped into the AST arena.
 */
export function jsxClassicMemberExpression(p: P, loc: Loc, members: (a: Pragma) => Fixed<Bytes>): Expr {
  const parts = members(p.options.jsx);
  return jsxStringsToMemberExpression(p, loc, parts);
}

function memberExpression(p: P, loc: Loc, initialValue: Expr, parts: Fixed<Bytes>): Expr {
  let value: Expr = initialValue;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const rewrote = maybeRewritePropertyAccess(p, loc, value, part, loc, i + 1 < parts.length ? UsedAs.Object : UsedAs.Value);
    if (rewrote !== null) {
      value = rewrote;
    } else {
      const isImportPropertyUse = recordImportPropertyUse(p, value, part, UsedAs.Value);
      value = newExprEDot(
        p,
        new EDot(value, part, loc, NoOptionalChain.None, p.options.features.deadCodeElimination, CallUnwrap.Never, isImportPropertyUse),
        loc,
      );
    }
  }
  return value;
}

export function willNeedBindingPattern(p: P): boolean {
  switch (p.lexer.token as T) {
    case T.TEquals:
      return true;
    case T.TIn:
      return !p.allowIn;
    case T.TIdentifier:
      return !p.allowIn && isContextualKeyword(p.lexer, BYTES_OF);
    default:
      return false;
  }
}

/** Returns `false` if visiting removed every statement and no part was pushed. */
export function appendPart(p: P, parts: Part[], stmts: Fixed<Stmt>): boolean {
  // Uses recorded outside a part's visit (the parse pass resolving
  // decorator-metadata types) belong to no part.
  p.partUses.length = 0;
  p.partGeneration++;
  p.declaredSymbols.clear();
  p.scopesForCurrentPart.length = 0;
  p.importRecordsForCurrentPart.length = 0;
  p.importSymbolPropertyUses.clear();
  p.hadCommonjsNamedExportsThisVisit = false;
  const opts = PrependTempRefsOpts.initial();
  const partStmts: Stmt[] = [];
  for (const x of stmts) partStmts.push(x);
  visitStmtsAndPrependTempRefs(p, partStmts, opts);
  // Insert any relocated variable statements now
  if (p.relocatedTopLevelVars.length !== 0) {
    const alreadyDeclared = new IntMap<boolean>();
    for (let i = 0; i < p.relocatedTopLevelVars.length; i++) {
      // Follow links because "var" declarations may be merged due to hoisting
      let local: LocRef = p.relocatedTopLevelVars[i];
      if (!isEmptyRef(local.ref)) local = local.withRef(followSymbols(p.symbols, local.ref));
      p.relocatedTopLevelVars[i] = local;
      const ref = refOrNull(local.ref);
      if (ref === null) continue;
      const entry = alreadyDeclared.entry(keyOfRef(ref), true);
      if (!entry.found) {
        let decls: Decl[] = [];
        decls.push(new Decl(new Binding(local.loc, { kind: BindingTag.BIdentifier, value: new BIdentifier(ref) }), null));
        partStmts.push(
          new Stmt(local.loc, { kind: StmtTag.SLocal, value: new SLocal(localKindDefault(), fixedOf(decls), false, LocalOrigin.Normal) }),
        );
        p.declaredSymbols.append(new DeclaredSymbol(ref, true));
      }
    }
    p.relocatedTopLevelVars.length = 0;
  }
  const appended = partStmts.length !== 0;
  if (appended) {
    const finalStmts = fixedOf(partStmts);
    const canBeRemovedIfUnused = stmtsCanBeRemovedIfUnused(p, finalStmts);
    const symbolUses = takeSymbolUses(p);
    const m = p.importSymbolPropertyUses;
    p.importSymbolPropertyUses = new IntMap<BytesMap<PropertyUse>>();
    const ownedSlice = p.declaredSymbols.taken();
    const v = p.importRecordsForCurrentPart;
    p.importRecordsForCurrentPart = [];
    const it = v;
    const old3 = p.scopesForCurrentPart;
    p.scopesForCurrentPart = [];
    parts.push(
      new Part(
        finalStmts,
        fixedOf(old3),
        it,
        ownedSlice,
        symbolUses,
        m.size === 0 ? null : m,
        canBeRemovedIfUnused,
        false,
        p.hadCommonjsNamedExportsThisVisit ? PartTag.CommonjsNamedExport : PartTag.None,
      ),
    );
    // `symbol_uses` / `import_symbol_property_uses` were already reset
    // to empty by `core::mem::take` above; no second assignment needed.
    p.hadCommonjsNamedExportsThisVisit = false;
  } else if (p.declaredSymbols.refs.length > 0 || p.partUses.length !== 0) {
    // if the part is dead, invalidate all the usage counts
    const symbolUses = takeSymbolUses(p);
    clearSymbolUsagesFromDeadPart(
      p,
      new Part(NO_STMTS, NO_SCOPES, [], p.declaredSymbols.copy(), symbolUses, null, false, false, PartTag.None),
    );
    p.declaredSymbols.clear();
    p.importRecordsForCurrentPart.length = 0;
  }
  return appended;
}

/** A pattern runs getters or the iterator on its value, so only a literal value is side-effect free. */
function declBindingCanBeRemovedIfUnusedWithoutDceCheck(p: P, decl: Decl): boolean {
  const value = decl.value;
  if (value !== null) return patternCanBeRemovedIfUnusedWithoutDceCheck(p, decl.binding, value);
  const data = decl.binding.data;
  if (data.kind === BindingTag.BIdentifier) return true;
  return false;
}

function patternCanBeRemovedIfUnusedWithoutDceCheck(p: P, binding: Binding, value: Expr): boolean {
  const data = binding.data;
  if (data.kind === BindingTag.BIdentifier || data.kind === BindingTag.BMissing) return true;
  if (data.kind === BindingTag.BArray) {
    const bi = data.value;
    const data2 = value.data;
    if (data2.kind !== ExprTag.EArray) return false;
    for (const item of bi.items) {
      const data3 = item.binding.data;
      if (data3.kind !== BindingTag.BIdentifier && data3.kind !== BindingTag.BMissing) return false;
      const default_ = item.defaultValue;
      if (default_ !== null) if (!exprCanBeRemovedIfUnusedWithoutDceCheck(p, default_)) return false;
    }
    return true;
  }
  const bo = data.value;
  const data2 = value.data;
  if (data2.kind !== ExprTag.EObject) return false;
  const literal = data2.value;
  if (!objectLiteralHasOnlyPlainKeys(literal)) return false;
  for (const property of bo.properties) {
    if ((property.flags & (1 << PropertyFlag.IsSpread)) !== 0 || (property.flags & (1 << PropertyFlag.IsComputed)) !== 0) return false;
    const default_ = property.defaultValue;
    if (default_ !== null) if (!exprCanBeRemovedIfUnusedWithoutDceCheck(p, default_)) return false;
    const data3 = property.key.data;
    if (data3.kind !== ExprTag.EString) return false;
    const key = data3.value;
    const matched = objectLiteralDataProperty(literal, key);
    if (matched === null) return false;
    if (!patternCanBeRemovedIfUnusedWithoutDceCheck(p, property.value, matched)) return false;
  }
  return true;
}

/** Only string keys (a numeric key `0` is the same property as `"0"`), no spread, no computed key, and no `__proto__` (it sets the prototype). */
function objectLiteralHasOnlyPlainKeys(literal: EObject): boolean {
  return literal.properties.every(property => {
    let holds = false;
    if (property.kind !== PropertyKind.Spread && (property.flags & (1 << PropertyFlag.IsComputed)) === 0 && property.initializer === null) {
      const key = property.key;
      if (key !== null && key.data.kind === ExprTag.EString && !key.data.value.eqlComptime(BYTES___PROTO__)) holds = true;
    }
    return holds;
  });
}

/** The value of data property `key`: the last duplicate key wins, an accessor gives `None`. */
function objectLiteralDataProperty(literal: EObject, key: EString): Expr | null {
  let it: Property | null = null;
  for (let i = literal.properties.length - 1; i >= 0; i--) {
    const property = literal.properties[i];
    const key2 = property.key;
    if (key2 !== null && key2.data.kind === ExprTag.EString && key2.data.value.eqlString(key)) {
      it = literal.properties[i];
      break;
    }
  }
  let found: Expr | null;
  return it !== null && (found = it.kind === PropertyKind.Normal ? it.value : null) !== null ? found : null;
}

function stmtsCanBeRemovedIfUnused(p: P, stmts: Fixed<Stmt>): boolean {
  if (!p.options.features.deadCodeElimination) return false;
  return stmtsCanBeRemovedIfUnusedWithoutDceCheck(p, stmts);
}

export function stmtsCanBeRemovedIfUnusedWithoutDceCheck(p: P, stmts: Fixed<Stmt>): boolean {
  for (const stmt of stmts) {
    const data = stmt.data;
    switch (data.kind) {
      case StmtTag.SFunction:
      case StmtTag.SEmpty:
        break;
      case StmtTag.SImport:
        break;
      case StmtTag.SClass: {
        const st = data.value;
        if (!classCanBeRemovedIfUnused(p, st.class_)) return false;
        break;
      }
      case StmtTag.SExpr: {
        const st = data.value;
        if (st.doesNotAffectTreeShaking) {
          // Expressions marked with this are automatically generated and have
          // no side effects by construction.
          continue;
        }
        if (!exprCanBeRemovedIfUnusedWithoutDceCheck(p, st.value)) return false;
        break;
      }
      case StmtTag.SLocal: {
        const st = data.value;
        // "await" is a side effect because it affects code timing
        if (st.kind === LocalKind.KAwaitUsing) return false;
        for (const decl of st.decls) {
          if (!declBindingCanBeRemovedIfUnusedWithoutDceCheck(p, decl)) return false;
          const declValue = decl.value;
          if (declValue !== null) {
            if (!exprCanBeRemovedIfUnusedWithoutDceCheck(p, declValue)) return false;
            if (st.kind === LocalKind.KUsing) {
              const data2 = declValue.data;
              if (data2.kind !== ExprTag.ENull && data2.kind !== ExprTag.EUndefined) return false;
            }
          }
        }
        break;
      }
      case StmtTag.STry: {
        const try_ = data.value;
        if (
          !stmtsCanBeRemovedIfUnusedWithoutDceCheck(p, try_.body) ||
          (try_.finally_ !== null && !stmtsCanBeRemovedIfUnusedWithoutDceCheck(p, try_.finally_!.stmts))
        )
          return false;
        break;
      }
      case StmtTag.SExportClause:
      case StmtTag.SExportFrom:
        break;
      case StmtTag.SExportDefault: {
        const st = data.value;
        const value = st.value;
        if (value.kind === StmtOrExprKind.Stmt) {
          const s2 = value.value;
          const data2 = s2.data;
          switch (data2.kind) {
            case StmtTag.SExpr: {
              const sExpr = data2.value;
              if (!exprCanBeRemovedIfUnusedWithoutDceCheck(p, sExpr.value)) return false;
              break;
            }
            case StmtTag.SFunction:
              break;
            case StmtTag.SClass: {
              const sc = data2.value;
              if (!classCanBeRemovedIfUnused(p, sc.class_)) return false;
              break;
            }
            default:
              // Standard decorator lowering can produce non-class
              // statements as the export default value; conservatively
              // assume they have side effects.
              return false;
          }
        } else {
          const exp = value.value;
          if (!exprCanBeRemovedIfUnusedWithoutDceCheck(p, exp)) return false;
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

export function deoptimizeCommonJsNamedExports(p: P): void {
  // exists for debugging
  p.commonjsNamedExportsDeoptimized = true;
}

/** Records an assignment to `exports.name`, or a call of it. */
export function noteCommonjsExportUse(p: P, name: Bytes, ref: SymbolRef, usedAs: UsedAs): void {
  if (usedAsIsAssigned(usedAs)) {
    const export_ = p.commonjsNamedExports.get(name);
    if (export_ !== null) export_.assignCount = saturatingAdd32(export_.assignCount, 1);
  }
  if (!usedAsIsCallee(usedAs)) return;
  p.symbols[innerIndex(ref)].setCalledAsMethod(true);
  if (!p.isRevisitForSubstitution) {
    const entry = p.importSymbolPropertyUses.entry(keyOfRef(p.exportsRef), new BytesMap<PropertyUse>());
    const entry2 = p.importSymbolPropertyUses.values[entry.index].entry(name, PropertyUse.initial());
    const result = p.importSymbolPropertyUses.values[entry.index].values[entry2.index];
    p.importSymbolPropertyUses.values[entry.index].values[entry2.index] = result
      .withCountEstimate(result.countEstimate + 1)
      .withIsCallTarget(true);
    return;
  }
}

/** Sets `CALL_IGNORES_THIS` on each lifted export whose calls ignore `this`. */
export function markCommonjsExportsThatIgnoreThis(p: P): void {
  for (const export_ of p.commonjsNamedExports.values) {
    if (export_.assignCount !== 1) continue;
    let ignoresThis: boolean;
    const declValue = export_.declValue;
    if (declValue.kind === CommonJSExportValueKind.Other) {
      ignoresThis = false;
    } else if (declValue.kind === CommonJSExportValueKind.FunctionIgnoringThis) {
      ignoresThis = true;
    } else {
      const binding = declValue.value;
      const symbol = p.symbols[innerIndex(binding)];
      ignoresThis = symbolKindIsFunction(symbol.kind) && symbol.callIgnoresThis() && !symbol.hasBeenAssignedTo();
    }
    if (ignoresThis) p.symbols[innerIndex(export_.locRef.ref)].setCallIgnoresThis(true);
  }
}

/** Moves the recorded calls out of each part. A call that reads `this` uses `exports_ref`. */
export function useNamespaceForMethodCalls(p: P, parts: Part[]): void {
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const uses = part.importSymbolPropertyUses;
    if (uses === null) continue;
    const calls = uses.take(keyOfRef(p.exportsRef));
    if (calls === null) continue;
    if (uses.size === 0) part.importSymbolPropertyUses = null;
    let count: u32 = 0;
    for (let i2 = 0; i2 < calls.size; i2++) {
      const name = calls.keys[i2];
      const it = p.commonjsNamedExports.get(name);
      if (it !== null && !p.symbols[innerIndex(it.locRef.ref)].callIgnoresThis()) {
        const call = calls.values[i2];
        count += call.countEstimate;
      }
    }
    if (count > 0) {
      const entry = part.symbolUses.entry(keyOfRef(p.exportsRef), useDefault());
      part.symbolUses.values[entry.index] = useMerge(part.symbolUses.values[entry.index], useUnscoped(count));
    }
  }
}

export function maybeKeepExprSymbolName(p: P, expr: Expr, originalName: Bytes, wasAnonymousNamedExpr: boolean): Expr {
  if (wasAnonymousNamedExpr) return keepExprSymbolName(p, expr, originalName);
  return expr;
}
