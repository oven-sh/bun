import { fixedOf } from "dough";
import { Vec8, bytesOf, display, isSame } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { truncate } from "../rust/core.ts";
import { madeFixed } from "../rust/rows.ts";
import { NO_REF, innerIndex, keyOfRef, refOrNull } from "./base/ref.ts";
import type { SymbolRef } from "./base/ref.ts";
import { Stmt, StmtTag } from "./ast-stmt.ts";
import { SymbolKind } from "./ast-symbol.ts";
import { findSymbol } from "./scan-symbols.ts";
import { OpCode } from "./ast-op.ts";
import { LocalKind, SBlock } from "./ast-s.ts";
import { checkIfDefinedHelper, maybeDefinedHelper } from "./parser-fold.ts";
import { Binding, BindingTag } from "./ast-binding.ts";
import { Decl, Property, PropertyKind } from "./ast-g.ts";
import { PropertyFlag } from "./ast.ts";
import type { Loc } from "./ast.ts";
import { CallUnwrap, EArray, EBinary, ECall, EDot, ESpecialKind, eIdentifierInit } from "./ast-e.ts";
import { EIf, EString } from "./ast-e-2.ts";
import { Expr, ExprTag } from "./ast-expr.ts";
import type { ExprData } from "./ast-expr.ts";
import { exprDataEBinary, exprDataEDot, exprDataEFunction } from "./ast-expr-2.ts";
import { restore, snapshot } from "./parser-lexer.ts";
import { rangeOfIdentifier503 } from "./parser-lexer-5.ts";
import { EXPORTS_STRING_NAME, UsedAs, statementCaresAboutScope } from "./parser-parser.ts";
import { FindLabelSymbolResult } from "./parser-parser-2.ts";
import { MetadataKind } from "./ast-ts.ts";
import type { Metadata } from "./ast-ts.ts";
import { P, ParserSnapshot } from "./parser-p.ts";
import {
  loadNameFromRef,
  newExprEArray,
  newExprEBinary,
  newExprEDot,
  newExprEIdentifier,
  newExprEIf,
  newExprEImportIdentifier,
  newExprEString,
  newExprEUndefined,
} from "./parser-p-3.ts";
import { noteImportUse, recordUsage } from "./parser-p-4.ts";
import { willUseRenamer } from "./parser-p-5.ts";
import { newSymbol } from "./parser-p-7.ts";
import { callRuntime } from "./parser-p-10.ts";
import { DeclaredSymbol, LocRef, NoOptionalChain } from "./ast-nodes.ts";
import { Scope, ScopeKind } from "./ast-scope.ts";
import { NO_EXPRS } from "./tables.ts";

const BYTES_DESIGN_COLON_TYPE = bytesOf("design:type");
const BYTES___LEGACYMETADATATS = bytesOf("__legacyMetadataTS");
const BYTES_DESIGN_COLON_PARAMTYPES = bytesOf("design:paramtypes");
const BYTES_DESIGN_COLON_RETURNTYPE = bytesOf("design:returntype");
const BYTES_OBJECT = bytesOf("Object");
const BYTES_STRING_ = bytesOf("String");
const BYTES_NUMBER_ = bytesOf("Number");
const BYTES_FUNCTION_ = bytesOf("Function");
const BYTES_BOOLEAN = bytesOf("Boolean");
const BYTES_ARRAY = bytesOf("Array");
const BYTES_BIGINT_ = bytesOf("BigInt");
const BYTES_SYMBOL_ = bytesOf("Symbol");
const BYTES_PROMISE = bytesOf("Promise");

export function emitDecoratorMetadataForProp(p: P, prop: Property, array: Expr[], loc: Loc): void {
  "use cold";
  // The visit pass skipped this method after a stack overflow.
  if (p.reportedStackOverflow && prop.value !== null && prop.value.isMissing()) return;
  switch (prop.kind) {
    case PropertyKind.Normal:
    case PropertyKind.Abstract: {
      // design:type
      const v = serializeMetadata(p, prop.tsMetadata);
      const label = newExprEString(p, EString.fromStatic(BYTES_DESIGN_COLON_TYPE), -1);
      const value2 = v;
      const args = fixedOf<Expr>([label, value2]);
      const args2 = args;
      array.push(callRuntime(p, loc, BYTES___LEGACYMETADATATS, args2));
      // design:paramtypes and design:returntype if method
      if ((prop.flags & (1 << PropertyFlag.IsMethod)) !== 0) {
        const propValue = prop.value;
        if (propValue !== null) {
          const func = exprDataEFunction(propValue.data)!;
          // arena-owned `StoreSlice<Arg>` valid for parser 'a.
          const methodArgs = func.func.args;
          const argsArray = madeFixed(methodArgs.length, () => Expr.initial());
          const end = Math.min(argsArray.length, methodArgs.length);
          for (let i = 0; i < end; i++) {
            const methodArg = methodArgs[i];
            argsArray[i] = serializeMetadata(p, methodArg.tsMetadata);
          }
          const items = argsArray;
          const arr = newExprEArray(p, new EArray(items, -1, false, false, false, -1), -1);
          const label2 = newExprEString(p, EString.fromStatic(BYTES_DESIGN_COLON_PARAMTYPES), -1);
          const value3 = arr;
          const args3 = fixedOf<Expr>([label2, value3]);
          const args4 = args3;
          array.push(callRuntime(p, loc, BYTES___LEGACYMETADATATS, args4));
          const v2 = serializeMetadata(p, func.func.returnTsMetadata);
          const label3 = newExprEString(p, EString.fromStatic(BYTES_DESIGN_COLON_RETURNTYPE), -1);
          const value4 = v2;
          const args5 = fixedOf<Expr>([label3, value4]);
          const args6 = args5;
          array.push(callRuntime(p, loc, BYTES___LEGACYMETADATATS, args6));
          return;
        }
        return;
      }
      return;
    }
    case PropertyKind.Get:
      if ((prop.flags & (1 << PropertyFlag.IsMethod)) !== 0) {
        const propValue = prop.value;
        if (propValue !== null) {
          const func = exprDataEFunction(propValue.data)!;
          const v = serializeMetadata(p, func.func.returnTsMetadata);
          const label = newExprEString(p, EString.fromStatic(BYTES_DESIGN_COLON_TYPE), -1);
          const value2 = v;
          const args = fixedOf<Expr>([label, value2]);
          const args2 = args;
          array.push(callRuntime(p, loc, BYTES___LEGACYMETADATATS, args2));
          const arr = newExprEArray(p, new EArray(NO_EXPRS, -1, false, false, false, -1), -1);
          const label2 = newExprEString(p, EString.fromStatic(BYTES_DESIGN_COLON_PARAMTYPES), -1);
          const value3 = arr;
          const args3 = fixedOf<Expr>([label2, value3]);
          const args4 = args3;
          array.push(callRuntime(p, loc, BYTES___LEGACYMETADATATS, args4));
          return;
        }
        return;
      }
      return;
    case PropertyKind.Set:
      if ((prop.flags & (1 << PropertyFlag.IsMethod)) !== 0) {
        const propValue = prop.value;
        if (propValue !== null) {
          const func = exprDataEFunction(propValue.data)!;
          // arena-owned `StoreSlice<Arg>` valid for parser 'a.
          const methodArgs = func.func.args;
          const argsArray = madeFixed(methodArgs.length, () => Expr.initial());
          const end = Math.min(argsArray.length, methodArgs.length);
          for (let i = 0; i < end; i++) {
            const methodArg = methodArgs[i];
            argsArray[i] = serializeMetadata(p, methodArg.tsMetadata);
          }
          const items = argsArray;
          const arr = newExprEArray(p, new EArray(items, -1, false, false, false, -1), -1);
          const label = newExprEString(p, EString.fromStatic(BYTES_DESIGN_COLON_PARAMTYPES), -1);
          const value2 = arr;
          const args = fixedOf<Expr>([label, value2]);
          const args2 = args;
          array.push(callRuntime(p, loc, BYTES___LEGACYMETADATATS, args2));
          if (methodArgs.length !== 0) {
            const v = serializeMetadata(p, methodArgs[0].tsMetadata);
            const label2 = newExprEString(p, EString.fromStatic(BYTES_DESIGN_COLON_TYPE), -1);
            const value3 = v;
            const args3 = fixedOf<Expr>([label2, value3]);
            const args4 = args3;
            array.push(callRuntime(p, loc, BYTES___LEGACYMETADATATS, args4));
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
    case PropertyKind.ClassStaticBlock:
      return;
  }
}

export function serializeMetadata(p: P, tsMetadata: Metadata): Expr {
  switch (tsMetadata.kind) {
    case MetadataKind.MNone:
    case MetadataKind.MAny:
    case MetadataKind.MUnknown:
    case MetadataKind.MObject: {
      const r = findSymbol(p, -1, BYTES_OBJECT).ref;
      return newExprEIdentifier(p, eIdentifierInit(r), -1);
    }
    case MetadataKind.MNever:
    case MetadataKind.MUndefined:
    case MetadataKind.MNull:
    case MetadataKind.MVoid:
      return newExprEUndefined(p, -1);
    case MetadataKind.MString: {
      const r = findSymbol(p, -1, BYTES_STRING_).ref;
      return newExprEIdentifier(p, eIdentifierInit(r), -1);
    }
    case MetadataKind.MNumber: {
      const r = findSymbol(p, -1, BYTES_NUMBER_).ref;
      return newExprEIdentifier(p, eIdentifierInit(r), -1);
    }
    case MetadataKind.MFunction: {
      const r = findSymbol(p, -1, BYTES_FUNCTION_).ref;
      return newExprEIdentifier(p, eIdentifierInit(r), -1);
    }
    case MetadataKind.MBoolean: {
      const r = findSymbol(p, -1, BYTES_BOOLEAN).ref;
      return newExprEIdentifier(p, eIdentifierInit(r), -1);
    }
    case MetadataKind.MArray: {
      const r = findSymbol(p, -1, BYTES_ARRAY).ref;
      return newExprEIdentifier(p, eIdentifierInit(r), -1);
    }
    case MetadataKind.MBigint: {
      const r = findSymbol(p, -1, BYTES_BIGINT_).ref;
      const e = newExprEIdentifier(p, eIdentifierInit(r), -1);
      return maybeDefinedHelper(p, e);
    }
    case MetadataKind.MSymbol: {
      const r = findSymbol(p, -1, BYTES_SYMBOL_).ref;
      const e = newExprEIdentifier(p, eIdentifierInit(r), -1);
      return maybeDefinedHelper(p, e);
    }
    case MetadataKind.MPromise: {
      const r = findSymbol(p, -1, BYTES_PROMISE).ref;
      return newExprEIdentifier(p, eIdentifierInit(r), -1);
    }
    case MetadataKind.MIdentifier: {
      const ref = tsMetadata.value;
      recordUsage(p, ref);
      let e: Expr;
      if (p.isImportItem.has(keyOfRef(ref))) {
        noteImportUse(p, ref, UsedAs.Value);
        e = newExprEImportIdentifier(p, ref, -1);
      } else {
        e = newExprEIdentifier(p, eIdentifierInit(ref), -1);
      }
      return maybeDefinedHelper(p, e);
    }
    case MetadataKind.MDot: {
      const refs = tsMetadata.value;
      let dots: Expr = newExprEDot(
        p,
        new EDot(Expr.initial(), loadNameFromRef(p, refs[refs.length - 1]), -1, NoOptionalChain.None, false, CallUnwrap.Never, false),
        -1,
      );
      // `StoreRef<Expr>` (safe `Deref`/`DerefMut`) tracks the arena slot
      // being patched, so the chain walk stays in safe code per hop.
      let innermost = exprDataEDot(dots.data)!;
      let i: usize = refs.length - 2;
      for (; i > 0; i--) {
        innermost.target = newExprEDot(
          p,
          new EDot(Expr.initial(), loadNameFromRef(p, refs[i]), -1, NoOptionalChain.None, false, CallUnwrap.Never, false),
          -1,
        );
        innermost = exprDataEDot(innermost.target.data)!;
      }
      const dotIdentifier = p.isImportItem.has(keyOfRef(refs[0]))
        ? newExprEImportIdentifier(p, refs[0], -1)
        : newExprEIdentifier(p, eIdentifierInit(refs[0]), -1);
      innermost.target = dotIdentifier;
      let currentDot: Expr = dots;
      const right0 = checkIfDefinedHelper(p, currentDot);
      let maybeDefinedDots: Expr = newExprEBinary(p, new EBinary(Expr.initial(), right0, OpCode.BinLogicalOr), -1);
      if (i < refs.length - 2) currentDot = exprDataEDot(currentDot.data)!.target;
      let leftmost = exprDataEBinary(maybeDefinedDots.data)!;
      while (i < refs.length - 2) {
        const rightN = checkIfDefinedHelper(p, currentDot);
        leftmost.left = newExprEBinary(p, new EBinary(Expr.initial(), rightN, OpCode.BinLogicalOr), -1);
        leftmost = exprDataEBinary(leftmost.left.data)!;
        i++;
        if (i < refs.length - 2) currentDot = exprDataEDot(currentDot.data)!.target;
      }
      leftmost.left = checkIfDefinedHelper(p, dotIdentifier);
      const r = findSymbol(p, -1, BYTES_OBJECT).ref;
      const yes = newExprEIdentifier(p, eIdentifierInit(r), -1);
      const root = newExprEIf(p, new EIf(maybeDefinedDots, yes, dots), -1);
      return root;
    }
  }
}

export function wrapIdentifierNamespace(p: P, loc: Loc, ref: SymbolRef): Expr {
  "use cold";
  const enclosingRef = p.enclosingNamespaceArgRef!;
  recordUsage(p, enclosingRef);
  const name = p.symbols[innerIndex(ref)].originalName;
  return newExprEDot(
    p,
    new EDot(Expr.initIdentifier(enclosingRef, loc), name, loc, NoOptionalChain.None, false, CallUnwrap.Never, false),
    loc,
  );
}

export function wrapIdentifierHoisting(p: P, loc: Loc, ref: SymbolRef): Expr {
  p.relocatedTopLevelVars.push(new LocRef(loc, ref));
  recordUsage(p, ref);
  return Expr.initIdentifier(ref, loc);
}

export function stmtsToSingleStmt(p: P, loc: Loc, stmts: Fixed<Stmt>): Stmt {
  if (stmts.length === 0) return new Stmt(loc, { kind: StmtTag.SEmpty });
  if (stmts.length === 1 && !statementCaresAboutScope(stmts[0])) {
    // "let" and "const" must be put in a block when in a single-statement context
    return stmts[0];
  }
  return new Stmt(loc, { kind: StmtTag.SBlock, value: new SBlock(stmts, -1) });
}

export function findLabelSymbol(p: P, loc: Loc, name: Bytes): FindLabelSymbolResult {
  const res = new FindLabelSymbolResult(NO_REF, false, false);
  // `StoreRef<Scope>` is a `Copy` arena handle with safe `Deref`, so the
  // parent-chain walk needs no raw-pointer `unsafe` and does not borrow
  // `self` (allowing `record_usage(&mut self)` inside the loop).
  let scope: Scope | null = p.currentScope;
  while (scope !== null) {
    const scope2: Scope = scope;
    if (scope2.kindStopsHoisting()) break;
    const labelRef = refOrNull(scope2.labelRef);
    if (labelRef !== null) {
      if (scope2.kind === ScopeKind.Label && isSame(name, p.symbols[innerIndex(labelRef)].originalName)) {
        // Track how many times we've referenced this symbol
        recordUsage(p, labelRef);
        res.ref = labelRef;
        res.isLoop = scope2.labelStmtIsLoop;
        res.found = true;
        return res.copy();
      }
    }
    scope = scope2.parent;
  }
  const r = rangeOfIdentifier503(p.source, loc);
  p.log.error(p.source, r, `There is no containing label named "${display(name)}"`);
  // Allocate an "unbound" symbol
  const ref = newSymbol(p, SymbolKind.Unbound, name);
  // Track how many times we've referenced this symbol
  recordUsage(p, ref);
  return res;
}

export function extractDeclsForBinding(binding: Binding, decls: Decl[]): void {
  const data = binding.data;
  switch (data.kind) {
    case BindingTag.BMissing:
      break;
    case BindingTag.BIdentifier:
      decls.push(new Decl(binding, null));
      break;
    case BindingTag.BArray: {
      const arr = data.value;
      const items = arr.getItems();
      for (const item of items) extractDeclsForBinding(item.binding, decls);
      break;
    }
    case BindingTag.BObject: {
      const obj = data.value;
      const items = obj.getProperties();
      for (const prop of items) extractDeclsForBinding(prop.value, decls);
      break;
    }
  }
}

export function moduleExports(p: P, loc: Loc): Expr {
  "use inline";
  const target = newExprEIdentifier(p, p.moduleRef, loc);
  return newExprEDot(p, new EDot(target, EXPORTS_STRING_NAME, loc, NoOptionalChain.None, false, CallUnwrap.Never, false), loc);
}

export function popAndFlattenScope(p: P, scopeIndex: usize): void {
  // Move up to the parent scope. `StoreRef` handles are `Copy` and carry
  // safe `Deref`/`DerefMut`, so the parent-chain walk needs no open-coded
  // raw-pointer derefs. `to_flatten` and `parent` are distinct arena
  // allocations (a scope is never its own parent), so the shared read of
  // `to_flatten.children` below does not alias the `&mut parent.children`
  // writes.
  const toFlatten = p.currentScope;
  let parent: Scope = toFlatten.parent!;
  p.currentScope = parent;
  // Erase this scope from the order. This will shift over the indices of all
  // the scopes that were created after us. However, we shouldn't have to
  // worry about other code with outstanding scope indices for these scopes.
  // These scopes were all created in between this scope's push and pop
  // operations, so they should all be child scopes and should all be popped
  // by the time we get here.
  p.scopesInOrder[scopeIndex] = null;
  // Decrement the length so that in code with lots of scopes, we use
  // less memory and do less work
  if (p.scopesInOrder.length === scopeIndex + 1) truncate(p.scopesInOrder, scopeIndex);
  // Remove the last child from the parent scope
  const last = parent.children.length - 1;
  truncate(parent.children, last);
  for (const item of toFlatten.children) {
    let item2: Scope = item;
    item2.parent = parent;
    parent.children.push(item2);
  }
}

/**
 * Everything the parse pass mutates, so that a speculative parse of an
 * expression can be undone with [`Self::restore_parser_snapshot`]. The
 * lexer-only backtracking in `parse_skip_typescript.rs` only covers
 * types: an expression also declares symbols, pushes scopes, records
 * dynamic imports and logs through `P::log()`, which ignores
 * `lexer.is_log_disabled`. Lists are captured as lengths and truncated
 * on restore; the attempt's arena allocations just become unreachable.
 * The legal comments waiting for the next statement are moved out
 * instead: a block body or `import()` drains them, so a length cannot
 * restore them.
 */
export function parserSnapshot(p: P): ParserSnapshot {
  const commentsToPreserveBefore = p.lexer.commentsToPreserveBefore;
  p.lexer.commentsToPreserveBefore = [];
  const log = p.log;
  return new ParserSnapshot(
    snapshot(p.lexer),
    commentsToPreserveBefore,
    log.msgs.length,
    log.errors,
    log.warnings,
    p.allowIn,
    p.allowPrivateIdentifiers,
    p.hasClassicRuntimeWarned,
    p.hasNonLocalExportDeclareInsideNamespace,
    p.shouldFoldTypescriptConstantExpressions,
    p.fnOrArrowDataParse.copy(),
    p.latestArrowArgLoc,
    p.forbidSuffixAfterAsLoc,
    p.afterArrowBodyLoc,
    p.esmImportKeyword,
    p.esmExportKeyword,
    p.enclosingClassKeyword,
    p.currentScope,
    p.currentScope.children.length,
    p.scopesInOrder.length,
    p.scopesInOrderForEnum.size,
    p.symbols.length,
    p.allocatedNames.length,
    p.importRecords.length,
  );
}

/** Undo every parse-pass mutation made since [`Self::parser_snapshot`]. */
export function restoreParserSnapshot(p: P, snapshot: Own<ParserSnapshot>): void {
  restore(p.lexer, snapshot.lexer);
  p.lexer.commentsToPreserveBefore = snapshot.commentsToPreserveBefore;
  const log = p.log;
  truncate(log.msgs, snapshot.logMsgsLen);
  log.errors = snapshot.logErrors;
  log.warnings = snapshot.logWarnings;
  p.allowIn = snapshot.allowIn;
  p.allowPrivateIdentifiers = snapshot.allowPrivateIdentifiers;
  p.hasClassicRuntimeWarned = snapshot.hasClassicRuntimeWarned;
  p.hasNonLocalExportDeclareInsideNamespace = snapshot.hasNonLocalExportDeclareInsideNamespace;
  p.shouldFoldTypescriptConstantExpressions = snapshot.shouldFoldTypescriptConstantExpressions;
  p.fnOrArrowDataParse = snapshot.fnOrArrowDataParse;
  p.latestArrowArgLoc = snapshot.latestArrowArgLoc;
  p.forbidSuffixAfterAsLoc = snapshot.forbidSuffixAfterAsLoc;
  p.afterArrowBodyLoc = snapshot.afterArrowBodyLoc;
  p.esmImportKeyword = snapshot.esmImportKeyword;
  p.esmExportKeyword = snapshot.esmExportKeyword;
  p.enclosingClassKeyword = snapshot.enclosingClassKeyword;
  // Every scope pushed since is a descendant of the then-current scope, appended
  // to its `children` (also by `pop_and_flatten_scope`) and to `scopes_in_order`.
  let scope: Scope = snapshot.currentScope;
  truncate(scope.children, snapshot.currentScopeChildrenLen);
  p.currentScope = scope;
  truncate(p.scopesInOrder, snapshot.scopesInOrderLen);
  while (p.scopesInOrderForEnum.size > snapshot.scopesInOrderForEnumLen) p.scopesInOrderForEnum.pop();
  // Enum and namespace symbols also key `ref_to_ts_namespace_member`; a symbol
  // that later reuses the index must not inherit their namespace data.
  if (p.symbols.length > snapshot.symbolsLen) {
    truncate(p.symbols, snapshot.symbolsLen);
    if (p.typescript) truncate(p.tsUseCounts, snapshot.symbolsLen);
    const stale: SymbolRef[] = [];
    for (const x of p.refToTsNamespaceMember.keys) if (innerIndex(x) >= snapshot.symbolsLen) stale.push(x);
    for (const ref of stale) p.refToTsNamespaceMember.take(keyOfRef(ref));
  }
  truncate(p.allocatedNames, snapshot.allocatedNamesLen);
  truncate(p.importRecords, snapshot.importRecordsLen);
}

/**
 * When not transpiling we dont use the renamer, so our solution is to generate really
 * hard to collide with variables, instead of actually making things collision free
 */
export function generateTempRef(p: P, defaultName: Bytes | null): SymbolRef {
  return generateTempRefWithScope(p, defaultName, p.currentScope);
}

function generateTempRefWithScope(p: P, defaultName: Bytes | null, scope: Scope): SymbolRef {
  let name: Bytes;
  if (defaultName !== null && willUseRenamer(p)) {
    name = defaultName;
  } else {
    p.tempRefCount++;
    const s = new Vec8();
    const result = s.addUtf8(`__bun_temp_ref_${p.tempRefCount.toString(16)}$`);
    name = s.finish();
  }
  const ref = newSymbol(p, SymbolKind.Other, name);
  scope.generated.push(ref);
  return ref;
}

/** `bun run` doesn't rename symbols, so there a generated name gets a per-file counter. */
function tempVarName(p: P, name: Bytes): Bytes {
  if (willUseRenamer(p)) return name;
  p.tempRefCount++;
  const s = new Vec8();
  const result = s.addUtf8(`${display(name)}$${p.tempRefCount}`);
  return s.finish();
}

export function generateTempVar(p: P, name: Bytes): SymbolRef {
  const name2 = tempVarName(p, name);
  const ref = newSymbol(p, SymbolKind.Other, name2);
  declareTempVar(p, ref);
  return ref;
}

/** Nested scopes are renamed from `Scope::generated`, a file's top level from `Part::declared_symbols`. */
export function declareTempVar(p: P, ref: SymbolRef): void {
  let scope: Scope = p.currentScope;
  // A parameter default has no statement list; its `var` goes outside the function.
  while (!scope.kindStopsHoisting() || scope.kind === ScopeKind.FunctionArgs) scope = scope.parent!;
  scope.generated.push(ref);
  p.declaredSymbols.append(new DeclaredSymbol(ref, scope === p.moduleScope));
}

export function shouldLowerUsingDeclarations(p: P, stmts: Each<Stmt>): boolean {
  const lowerAwait = false;
  // Check feature flags first, then iterate statements.
  if (!p.options.features.lowerUsing && !lowerAwait) return false;
  for (const stmt of stmts) {
    const data = stmt.data;
    if (data.kind === StmtTag.SLocal) {
      const local = data.value;
      if ((local.kind === LocalKind.KUsing && p.options.features.lowerUsing) || local.kind === LocalKind.KAwaitUsing) return true;
    }
  }
  return false;
}

const P_IMPORT_META_HOT_ACCEPT_ERR: Bytes = bytesOf(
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
export function handleImportMetaHotAcceptCall(p: P, call: ECall): void {
  if (call.args.length === 0) return;
  // match `data` by value (it is `Copy`) so the `StoreRef<_>`
  // payloads bind owned + `mut`, letting `to_utf8` mutate the EString in
  // place and `arr.items.slice_mut()` write through `DerefMut` into the
  // underlying arena slots.
  const data = call.args[0].data;
  if (data.kind === ExprTag.EString) {
    let str: EString = data.value;
    const loc = call.args[0].loc;
    const d = rewriteImportMetaHotAcceptString(p, str, loc);
    if (d === null) return;
    call.args[0] = call.args[0].withData(d);
  } else if (data.kind === ExprTag.EArray) {
    let arr: EArray = data.value;
    for (let i = 0; i < arr.items.length; i++) {
      const data2 = arr.items[i].data;
      if (data2.kind !== ExprTag.EString) {
        p.log.errorAt(p.source, arr.items[i].loc, display(P_IMPORT_META_HOT_ACCEPT_ERR));
        continue;
      }
      let s: EString = data2.value;
      const d = rewriteImportMetaHotAcceptString(p, s, arr.items[i].loc);
      if (d === null) return;
      arr.items[i] = arr.items[i].withData(d);
    }
  } else {
    return;
  }
  call.target = call.target.withData({ kind: ExprTag.ESpecial, value: { kind: ESpecialKind.HotAcceptVisited } });
}

function rewriteImportMetaHotAcceptString(p: P, str: EString, loc: Loc): ExprData | null {
  str.toUtf8();
  const specifier = str.data;
  let importRecordIndex: usize;
  found: {
    for (let i = 0; i < p.importRecords.length; i++) {
      const importRecord = p.importRecords[i];
      if (isSame(specifier, importRecord.path.text)) {
        importRecordIndex = i;
        break found;
      }
    }
    p.log.errorAt(p.source, loc, display(P_IMPORT_META_HOT_ACCEPT_ERR));
    return null;
  }
  return { kind: ExprTag.ESpecial, value: { kind: ESpecialKind.ResolvedSpecifierString, value: importRecordIndex } };
}
