import { fixedOf, int, u64, wrapU64 } from "dough";
import { NOTHING, Vec8, bytesOf, display } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { BytesMap, IntMap } from "../rust/maps.ts";
import { dedup, madeFixed, resize } from "../rust/rows.ts";
import { attemptFailure } from "./base/failure.ts";
import { innerIndex, isSameRef, keyOfRef, refOrNull, withUserBitsFrom } from "./base/ref.ts";
import type { SymbolRef } from "./base/ref.ts";
import { MsgData } from "./base/log.ts";
import { DeclaredSymbolList } from "./base/declared.ts";
import { RUNTIME_NAMES } from "./base/runtime-imports.ts";
import { inNames } from "./by-hand.ts";
import { Path, PathName } from "./base/path.ts";
import { trim, validIdentifier } from "./base/text.ts";
import { charFreqScan } from "./ast-char-freq.ts";
import type { CharFreq } from "./ast-char-freq.ts";
import { Stmt, StmtTag } from "./ast-stmt.ts";
import { SlotNamespace, Sym, SymbolKind, followSymbols, useAddScoped, useCountEstimate, useDefault } from "./ast-symbol.ts";
import type { Use } from "./ast-symbol.ts";
import { findSymbol } from "./scan-symbols.ts";
import { LocalKind, LocalOrigin, SImport, SLocal } from "./ast-s.ts";
import { Binding, BindingTag } from "./ast-binding.ts";
import { Decl } from "./ast-g.ts";
import { ENUM_SET_PROPERTY_NONE, ImportKind, Location, SOURCE_RANGE_NONE, locDefault } from "./ast.ts";
import type { Loc } from "./ast.ts";
import { ScopeUse, ScopeUseList, ScopeUseSpan } from "./ast-result.ts";
import { CallKind, CallUnwrap, ECall, EDot, NoTomlDateTimeKind, eIdentifierInit, eImportIdentifierCreate } from "./ast-e.ts";
import type { EIdentifier } from "./ast-e.ts";
import { ERequireString, EString } from "./ast-e-2.ts";
import { Expr, ExprTag } from "./ast-expr.ts";
import { BIdentifier, BObject, BProperty } from "./ast-b.ts";
import { rangeOfIdentifier503 } from "./parser-lexer-5.ts";
import { DeferredImportNamespace, TransposeState, UsedAs, usedAsIsAssignedOrDeleted, usedAsIsObject } from "./parser-parser.ts";
import { DeferredArrowArgErrors } from "./parser-parser-3.ts";
import { TSMemberDataKind } from "./ast-ts.ts";
import { P, RecentlyVisitedTSNamespace } from "./parser-p.ts";
import {
  checkDynamicSpecifier,
  isSourceRuntime,
  loadNameFromRef,
  newExpr,
  newExprECall,
  newExprEDot,
  newExprEIdentifier,
  newExprEImportIdentifier,
  newExprERequireString,
  newExprEString,
} from "./parser-p-3.ts";
import { newSymbol } from "./parser-p-7.ts";
import { addImportRecord, addImportRecordByRange, addImportRecordByRangeAndPath, deoptimizeCommonJsNamedExports } from "./parser-p-8.ts";
import { ignoreUsage, recordUsageOfRuntimeRequire, valueForRequire } from "./parser-p-9.ts";
import { pathPackageName, wrapInlinedEnum } from "./parser-p-10.ts";
import { nullExprData } from "./parser-p-12.ts";
import { ClauseItem, DeclaredSymbol, LocRef, NamedExport, NamedImport, NoOptionalChain, Part, PartTag } from "./ast-nodes.ts";
import { Scope, ScopeKind } from "./ast-scope.ts";
import { IMPORT_RECORD_FLAGS_HANDLES_IMPORT_ERRORS, IMPORT_RECORD_FLAGS_IS_INTERNAL, NO_SCOPES } from "./tables.ts";

const BYTES_PROPERTY = bytesOf("property");
const BYTES_BUN_COLON_WRAP = bytesOf("bun:wrap");
const BYTES_RUNTIME = bytesOf("runtime");

export function transposeRequire(p: P, arg: Expr, state: TransposeState): Expr {
  if (!p.options.features.allowRuntime)
    return newExprECall(
      p,
      new ECall(valueForRequire(p, arg.loc), fixedOf([arg]), NoOptionalChain.None, CallKind.AsPrinted, -1, CallUnwrap.Never, false),
      arg.loc,
    );
  const data = arg.data;
  if (data.kind === ExprTag.EString) {
    let str: EString = data.value;
    // Ignore calls to require() if the control flow is provably dead here.
    // We don't want to spend time scanning the required files if they will
    // never be used.
    if (p.isControlFlowDead) return new Expr(arg.loc, nullExprData());
    str.resolveRopeIfNeeded();
    const pathname = str.string();
    const path = Path.of(pathname);
    const handlesImportErrors = p.fnOrArrowDataVisit.tryBodyCount !== 0;
    // For unwrapping CommonJS into ESM to fully work
    // we must also unwrap requires into imports.
    let shouldUnwrapRequire = false;
    if (p.options.features.unwrapCommonjsToEsm) {
      let holds2 = p.unwrapAllRequires;
      if (!holds2) {
        let holds = false;
        const it = pathPackageName(path);
        if (it !== null && p.options.features.shouldUnwrapRequire(it)) holds = true;
        holds2 = holds;
      }
      if (holds2 && !handlesImportErrors) shouldUnwrapRequire = true;
    }
    if (shouldUnwrapRequire) {
      const importRecordIndex = addImportRecordByRangeAndPath(p, ImportKind.Stmt, p.source.rangeOfString(arg.loc), path);
      p.importRecords[importRecordIndex].flags = handlesImportErrors
        ? p.importRecords[importRecordIndex].flags | IMPORT_RECORD_FLAGS_HANDLES_IMPORT_ERRORS
        : p.importRecords[importRecordIndex].flags & ~IMPORT_RECORD_FLAGS_HANDLES_IMPORT_ERRORS;
      // Note that this symbol may be completely removed later.
      const pathName = PathName.of(pathname);
      // Render the sanitized-identifier formatter into the bump arena.
      const buf = new Vec8();
      const result = buf.addUtf8(`${validIdentifier(pathName.nonUniqueBase())}`);
      const name = buf.finish();
      const namespaceRef = newSymbol(p, SymbolKind.Other, name);
      p.importsToConvertFromRequire.push(new DeferredImportNamespace(new LocRef(arg.loc, namespaceRef), importRecordIndex, null));
      p.importItemsForNamespace.set(keyOfRef(namespaceRef), new BytesMap<LocRef>());
      recordUsage(p, namespaceRef);
      if (!state.isRequireImmediatelyAssignedToDecl) return newExprEIdentifier(p, namespaceRef, arg.loc);
      const unwrappedId = p.importsToConvertFromRequire.length - 1;
      return newExprERequireString(p, new ERequireString(importRecordIndex, unwrappedId), state.loc);
    }
    const importRecordIndex = addImportRecordByRangeAndPath(p, ImportKind.Require, p.source.rangeOfString(arg.loc), path);
    p.importRecords[importRecordIndex].flags = handlesImportErrors
      ? p.importRecords[importRecordIndex].flags | IMPORT_RECORD_FLAGS_HANDLES_IMPORT_ERRORS
      : p.importRecords[importRecordIndex].flags & ~IMPORT_RECORD_FLAGS_HANDLES_IMPORT_ERRORS;
    p.importRecordsForCurrentPart.push(importRecordIndex);
    return newExprERequireString(p, new ERequireString(importRecordIndex, 0xffffffff), state.loc);
  }
  attemptFailure(() => checkDynamicSpecifier(p, arg, arg.loc, "require()"));
  recordUsageOfRuntimeRequire(p);
  return newExprECall(
    p,
    new ECall(valueForRequire(p, arg.loc), fixedOf([arg]), NoOptionalChain.None, CallKind.AsPrinted, -1, CallUnwrap.Never, false),
    arg.loc,
  );
}

export function shouldUnwrapCommonJsToEsm(p: P): boolean {
  "use inline";
  return p.options.features.unwrapCommonjsToEsm;
}

export function shouldUnwrapCommonjsToEsm(p: P): boolean {
  "use inline";
  return shouldUnwrapCommonJsToEsm(p);
}

export function isDeoptimizedCommonjs(p: P): boolean {
  "use inline";
  return isDeoptimizedCommonJs(p);
}

export function deoptimizeCommonjsNamedExports(p: P): void {
  "use inline";
  deoptimizeCommonJsNamedExports(p);
}

export function clearSymbolUsagesFromDeadPart(p: P, part: Part): void {
  const { keys: symbolUseRefs, values: symbolUseValues } = part.symbolUses;
  const symbols = p.symbols;
  for (let i = 0; i < Math.min(symbolUseRefs.length, symbolUseValues.length); i++) {
    const ref = symbolUseRefs[i];
    const prev = symbolUseValues[i];
    symbols[innerIndex(ref)].useCountEstimate = Math.max(symbols[innerIndex(ref)].useCountEstimate - useCountEstimate(prev), 0);
  }
  const declaredRefs = part.declaredSymbols.refs;
  for (const declared of declaredRefs) symbols[innerIndex(declared)].useCountEstimate = 0;
}

export function takeScopeUses(p: P): ScopeUseList {
  if (!p.trackScopeUses) return ScopeUseList.initial();
  // Pushed first in the visit pass and never popped.
  p.moduleScope.visitSpan[1] = Math.max(p.visitScopeCount - 1, 0);
  const spans: ScopeUseSpan[] = [];
  for (const symbol of p.spanUses) {
    const [scope, symbol2] = symbol;
    let found: [u32, u32] | null;
    spans.push(
      scope !== null && (found = scope.getVisitSpan()) !== null
        ? new ScopeUseSpan(symbol2, found[0], found[1])
        : ScopeUseSpan.wholeFile(symbol2),
    );
  }
  // `module.exports` prints as `exports`, `exports` may print as
  // `module.exports`.
  spans.push(ScopeUseSpan.wholeFile(innerIndex(p.exportsRef)));
  spans.push(ScopeUseSpan.wholeFile(innerIndex(p.moduleRef)));
  generated(p.symbols, p.moduleScope, spans);
  spans.sort((a, b) => a.symbol - b.symbol || a.first - b.first || a.last - b.last);
  dedup(spans, (a, b) => a.eq(b));
  const list = new ScopeUseList(true, p.scopeUses.slice(), spans);
  p.scopeUses = [];
  return list;
}

export function generated(symbols: Sym[], scope: Scope, spans: ScopeUseSpan[]): void {
  for (const ref of scope.generated)
    if (symbols[innerIndex(ref)].kind !== SymbolKind.Import) spans.push(ScopeUseSpan.wholeFile(innerIndex(ref)));
  for (const child of scope.children) generated(symbols, child, spans);
}

export function computeCharacterFrequency(p: P): CharFreq | null {
  if (!p.options.features.minifyIdentifiers || isSourceRuntime(p)) return null;
  // Add everything in the file to the histogram
  const freq: Inline<Int32Array, 256> = new Int32Array(256);
  charFreqScan(freq, p.source.contents, 1);
  // Subtract out all comments
  for (const commentRange of p.lexer.allComments) charFreqScan(freq, p.source.textForRange(commentRange), -1);
  // Subtract out all import paths
  for (const record of p.importRecords) charFreqScan(freq, record.path.text, -1);
  visit(p.symbols, freq, p.moduleScope);
  return inNames(freq);
}

function visit(symbols: Sym[], charFreq: Inline<Int32Array, 256>, scope: Scope): void {
  for (let each = scope.members.first; each !== null; each = each.next) {
    const member = each.member;
    const symbol = symbols[innerIndex(member.ref)];
    if (symbol.slotNamespace() !== SlotNamespace.MustNotBeRenamed) charFreqScan(charFreq, symbol.originalName, -symbol.useCountEstimate);
  }
  const ref = refOrNull(scope.labelRef);
  if (ref !== null) {
    const symbol2 = symbols[innerIndex(ref)];
    if (symbol2.slotNamespace() !== SlotNamespace.MustNotBeRenamed)
      charFreqScan(charFreq, symbol2.originalName, -symbol2.useCountEstimate - 1);
  }
  for (const child of scope.children) visit(symbols, charFreq, child);
}

export function recordExportedBinding(p: P, binding: Binding): void {
  const data = binding.data;
  switch (data.kind) {
    case BindingTag.BMissing:
      return;
    case BindingTag.BIdentifier: {
      const ident = data.value;
      const ident2 = ident;
      // `Symbol.original_name` is an arena-owned `StoreStr` valid for 'a.
      const name = p.symbols[innerIndex(ident2.ref)].originalName;
      recordExport(p, binding.loc, name, ident2.ref);
      return;
    }
    case BindingTag.BArray: {
      const array = data.value;
      for (const prop of array.items) recordExportedBinding(p, prop.binding);
      return;
    }
    case BindingTag.BObject: {
      const obj = data.value;
      for (const prop of obj.properties) recordExportedBinding(p, prop.value);
      return;
    }
  }
}

export function recordExport(p: P, loc: Loc, alias: Bytes, ref: SymbolRef): void {
  const name = p.namedExports.get(alias);
  if (name !== null) {
    // Duplicate exports are an error
    const notes = fixedOf<MsgData>([
      new MsgData(
        `"${display(alias)}" was originally exported here`,
        Location.initOrNull(p.source, rangeOfIdentifier503(p.source, name.aliasLoc)),
      ),
    ]);
    p.log.errorWithNotes(
      p.source,
      rangeOfIdentifier503(p.source, loc),
      `Multiple exports with the same name "${display(trim(alias, "\"'"))}"`,
      notes,
    );
  } else if (!isDeoptimizedCommonJs(p)) {
    const result = p.namedExports.set(alias, new NamedExport(ref, loc));
  }
}

function isDeoptimizedCommonJs(p: P): boolean {
  return p.commonjsNamedExportsDeoptimized && p.commonjsNamedExports.size > 0;
}

export function recordUsage(p: P, ref: SymbolRef): void {
  recordUsageImpl(p, ref, true);
}

export function recordScopeUse(p: P, ref: SymbolRef): void {
  if (!p.trackScopeUses) return;
  const symbol = innerIndex(ref);
  const scope = p.currentScope;
  if (scope.visitSpan[0] === 0xffffffff) {
    // The parse pass (TypeScript decorator metadata resolves type
    // names then): no scope numbering yet.
    p.spanUses.push([null, symbol]);
  } else if (scope.kind === ScopeKind.ClassBody) {
    if (
      p.spanUses.length <= 0 ||
      p.spanUses[p.spanUses.length - 1][0] !== [scope, symbol][0] ||
      p.spanUses[p.spanUses.length - 1][1] !== [scope, symbol][1]
    )
      p.spanUses.push([scope, symbol]);
  } else {
    const point = new ScopeUse(scope.visitSpan[0], symbol);
    if (p.scopeUses.length <= 0 || !p.scopeUses[p.scopeUses.length - 1].eq(point)) p.scopeUses.push(point);
  }
  for (const classBody of p.fieldInitClassBodies)
    if (
      p.spanUses.length <= 0 ||
      p.spanUses[p.spanUses.length - 1][0] !== [classBody, symbol][0] ||
      p.spanUses[p.spanUses.length - 1][1] !== [classBody, symbol][1]
    )
      p.spanUses.push([classBody, symbol]);
}

/** The current part's use entry for `ref_`, created if absent. */
export function partUse(p: P, ref: SymbolRef): u32 {
  const i = innerIndex(ref);
  if (i >= p.partUseSlot.length) resize(p.partUseSlot, p.symbols.length, () => 0n);
  const slot: u64 = p.partUseSlot[i];
  let index: usize;
  if (int((slot >> 32n) & 0xffffffffn) === p.partGeneration) {
    index = int(slot & 0xffffffffn);
  } else {
    const index2 = p.partUses.length;
    p.partUseSlot[i] = wrapU64(u64(p.partGeneration) << 32n) | u64(index2);
    p.partUses.push([ref, useDefault()]);
    index = index2;
  }
  return index;
}

export function existingPartUse(p: P, ref: SymbolRef): int {
  const innerIndex2 = innerIndex(ref);
  if (innerIndex2 >= p.partUseSlot.length) return -1;
  const slot: u64 = p.partUseSlot[innerIndex2];
  if (int((slot >> 32n) & 0xffffffffn) !== p.partGeneration) return -1;
  return int(slot & 0xffffffffn);
}

/** Drop the current part's uses of `ref_`. */
export function forgetPartUse(p: P, ref: SymbolRef): void {
  const innerIndex2 = innerIndex(ref);
  if (innerIndex2 < p.partUseSlot.length) {
    p.partUseSlot[innerIndex2] = 0n;
    return;
  }
}

/** The current part's uses as a map; starts the next part. */
export function takeSymbolUses(p: P): IntMap<Use> {
  const map = p.symbolUses;
  p.symbolUses = new IntMap<Use>();
  map.clear();
  const generation: u64 = wrapU64(u64(p.partGeneration) << 32n);
  for (let at = 0; at < p.partUses.length; at++) {
    const ref = p.partUses[at][0];
    const use = p.partUses[at][1];
    if (p.partUseSlot[innerIndex(ref)] === (generation | u64(at))) map.set(keyOfRef(ref), use);
  }
  p.partUses.length = 0;
  p.partGeneration++;
  return map;
}

/**
 * `scope_use = false`: the reference can never be captured by renaming
 * another binding (an unbound global, whose name every scope already
 * avoids), so `scope_uses` skips it.
 */
export function recordUsageImpl(p: P, ref: SymbolRef, scopeUse: boolean): void {
  if (p.isRevisitForSubstitution) return;
  // The use count stored in the symbol is used for generating symbol names
  // during minification. These counts shouldn't include references inside dead
  // code regions since those will be culled.
  if (p.isControlFlowDead && p.inDeletedExport && !p.usedByDeletedExports.includes(innerIndex(ref)))
    p.usedByDeletedExports.push(innerIndex(ref));
  if (!p.isControlFlowDead) {
    p.symbols[innerIndex(ref)].useCountEstimate++;
    const at = partUse(p, ref);
    p.partUses[at] = [p.partUses[at][0], useAddScoped(p.partUses[at][1], 1)];
    if (scopeUse) recordScopeUse(p, ref);
  }
  // The correctness of TypeScript-to-JavaScript conversion relies on accurate
  // symbol use counts for the whole file, including dead code regions. This is
  // tracked separately in a parser-only data structure.
  if (p.typescript) {
    p.tsUseCounts[innerIndex(ref)]++;
    return;
  }
}

/**
 * Marks the root of the link chain, the symbol `symbol::Map::follow`
 * returns. A block `var n` hoisted onto a parameter `n` is a linked ref
 * of the same variable.
 */
export function recordAssignment(p: P, ref: SymbolRef): void {
  const root = followSymbols(p.symbols, ref);
  p.symbols[innerIndex(root)].setHasBeenAssignedTo(true);
}

/** See `Symbol::import_used_as_value`. */
export function noteImportUse(p: P, ref: SymbolRef, usedAs: UsedAs): void {
  if (!usedAsIsObject(usedAs) && !p.isControlFlowDead) {
    p.symbols[innerIndex(ref)].setImportUsedAsValue(true);
    return;
  }
}

/** The renamer follows links before it reads the flag, so pin the whole chain. */
export function setMustNotBeRenamedThroughLinks(p: P, ref: SymbolRef): void {
  let ref2: SymbolRef = ref;
  for (;;) {
    const symbol = p.symbols[innerIndex(ref2)];
    symbol.setMustNotBeRenamed(true);
    if (!symbol.hasLink()) return;
    ref2 = symbol.link;
  }
}

export function logArrowArgErrors(p: P, errors: DeferredArrowArgErrors): DeferredArrowArgErrors {
  if (errors.invalidExprAwait.len > 0) {
    const r = errors.invalidExprAwait;
    p.log.error(p.source, r, 'Cannot use an "await" expression here');
  }
  if (errors.invalidExprYield.len > 0) {
    const r = errors.invalidExprYield;
    p.log.error(p.source, r, 'Cannot use a "yield" expression here');
    return errors;
  }
  return errors;
}

export function keyNameForError(p: P, key: Expr): Bytes {
  "use cold";
  const data = key.data;
  return data.kind === ExprTag.EString
    ? data.value.string()
    : data.kind === ExprTag.EPrivateIdentifier
      ? loadNameFromRef(p, data.value)
      : BYTES_PROPERTY;
}

/** This function is very very hot. */
export function handleIdentifier(
  p: P,
  loc: Loc,
  ident: EIdentifier,
  originalName: Bytes | null,
  usedAs: UsedAs,
  wasOriginallyIdentifier: boolean,
): Expr {
  const ref = ident;
  if (p.options.features.inlining) {
    const replacement = p.constValues.get(keyOfRef(ref));
    if (replacement !== null) {
      const replacement2 = replacement;
      ignoreUsage(p, ref);
      return replacement2;
    }
  }
  // Run-time TypeError per spec; only hard-error when bundling (scope hoisting would hide it).
  if (p.options.bundle && usedAsIsAssignedOrDeleted(usedAs) && p.symbols[innerIndex(ref)].kind === SymbolKind.Import) {
    const r = rangeOfIdentifier503(p.source, loc);
    const original = p.symbols[innerIndex(ref)].originalName;
    p.log.error(p.source, r, `Cannot assign to import "${display(original)}"`);
  }
  // Substitute an EImportIdentifier now if this has a namespace alias
  if (!usedAsIsAssignedOrDeleted(usedAs)) {
    // copy the alias out so the &self.symbols borrow is released
    // before the &mut self calls below.
    const it = p.symbols[innerIndex(ref)].namespaceAlias;
    const nsAliasOpt: [SymbolRef, Bytes] | null = it !== null ? [it.namespaceRef, it.alias] : null;
    if (nsAliasOpt !== null) {
      const [nsRef, aliasPtr] = nsAliasOpt;
      const alias = aliasPtr;
      const ns = p.refToTsNamespaceMember.get(keyOfRef(nsRef));
      if (ns !== null && ns.kind === TSMemberDataKind.Namespace) {
        const ns2 = ns.value;
        const nsMap = ns2;
        const member = nsMap.get(alias);
        if (member !== null) {
          const data = member.data;
          switch (data.kind) {
            case TSMemberDataKind.EnumNumber: {
              const num = data.value;
              const name = p.symbols[innerIndex(ref)].originalName;
              return wrapInlinedEnum(p, new Expr(loc, { kind: ExprTag.ENumber, value: num }), name);
            }
            case TSMemberDataKind.EnumString: {
              const strPtr = data.value;
              const name = p.symbols[innerIndex(ref)].originalName;
              const value = newExpr(p, strPtr, loc);
              return wrapInlinedEnum(p, value, name);
            }
            case TSMemberDataKind.Namespace: {
              const map = data.value;
              const target = newExprEIdentifier(p, eIdentifierInit(nsRef), loc);
              const expr = newExprEDot(p, new EDot(target, alias, loc, NoOptionalChain.None, false, CallUnwrap.Never, false), loc);
              p.tsNamespace = new RecentlyVisitedTSNamespace(expr.data, map);
              return expr;
            }
          }
        }
      }
      noteImportUse(p, ref, usedAs);
      return newExprEImportIdentifier(p, eImportIdentifierCreate(ident, true), loc);
    }
  }
  // Substitute an EImportIdentifier now if this is an import item
  if (p.isImportItem.has(keyOfRef(ref))) {
    noteImportUse(p, ref, usedAs);
    return newExprEImportIdentifier(p, eImportIdentifierCreate(ref, wasOriginallyIdentifier), loc);
  }
  if (p.typescript) {
    const memberData = p.refToTsNamespaceMember.get(keyOfRef(ref));
    if (memberData !== null) {
      switch (memberData.kind) {
        case TSMemberDataKind.EnumNumber: {
          const num = memberData.value;
          const num2 = num;
          const name = p.symbols[innerIndex(ref)].originalName;
          return wrapInlinedEnum(p, new Expr(loc, { kind: ExprTag.ENumber, value: num2 }), name);
        }
        case TSMemberDataKind.EnumString: {
          const strPtr = memberData.value;
          const strPtr2 = strPtr;
          const name = p.symbols[innerIndex(ref)].originalName;
          const value = newExpr(p, strPtr2, loc);
          return wrapInlinedEnum(p, value, name);
        }
        case TSMemberDataKind.Namespace: {
          const map = memberData.value;
          const map2 = map;
          const expr = new Expr(loc, { kind: ExprTag.EIdentifier, value: ident });
          p.tsNamespace = new RecentlyVisitedTSNamespace(expr.data, map2);
          return expr;
        }
      }
    }
    // Substitute a namespace export reference now if appropriate
    const nsRef = p.isExportedInsideNamespace.get(keyOfRef(ref));
    if (nsRef !== null) {
      const name = p.symbols[innerIndex(ref)].originalName;
      recordUsage(p, nsRef);
      const target = newExprEIdentifier(p, eIdentifierInit(nsRef), loc);
      const prop = newExprEDot(p, new EDot(target, name, loc, NoOptionalChain.None, false, CallUnwrap.Never, false), loc);
      const expr = p.tsNamespace.expr;
      if (expr.kind === ExprTag.EIdentifier && isSameRef(expr.value, ident)) p.tsNamespace.expr = prop.data;
      return prop;
    }
  }
  if (originalName !== null) {
    const result = findSymbol(p, loc, originalName);
    let idClone: EIdentifier = ident;
    // Flags ride in `ref_`'s user-bit lane, so re-apply
    // them across the identity write or the visitor's
    // must_keep_due_to_with_stmt / can_be_removed_if_unused /
    // call_can_be_unwrapped_if_unused hints would be silently dropped.
    idClone = withUserBitsFrom(result.ref, ident);
    return newExprEIdentifier(p, idClone, loc);
  }
  return new Expr(loc, { kind: ExprTag.EIdentifier, value: ident });
}

/** `var { a, b } = require("bun:wrap")`. An import statement can't stand in the function that wraps a CommonJS module. */
export function generateRuntimeRequireStmt(p: P, imports: Uint8Array, parts: Part[]): void {
  "use noinline";
  const importRecordId = addImportRecord(p, ImportKind.Require, -1, BYTES_BUN_COLON_WRAP);
  const record = p.importRecords[importRecordId];
  record.path = record.path.withNamespace(BYTES_RUNTIME);
  record.flags |= IMPORT_RECORD_FLAGS_IS_INTERNAL;
  const declaredSymbols = new DeclaredSymbolList();
  const properties: BProperty[] = [];
  for (const import_ of imports) {
    const r = p.runtimeImports.get(import_)!;
    const key = newExprEString(p, new EString(RUNTIME_NAMES[import_], null, null, 0, false, false, NoTomlDateTimeKind.None), -1);
    const value = new Binding(-1, { kind: BindingTag.BIdentifier, value: new BIdentifier(r) });
    properties.push(new BProperty(ENUM_SET_PROPERTY_NONE, key, value, null));
    declaredSymbols.append(new DeclaredSymbol(r, true));
  }
  const binding = new Binding(-1, { kind: BindingTag.BObject, value: new BObject(fixedOf(properties), true, -1) });
  const value = newExprERequireString(p, new ERequireString(importRecordId, 0xffffffff), -1);
  let decls: Decl[] = [];
  decls.push(new Decl(binding, value));
  const stmt = new Stmt(-1, { kind: StmtTag.SLocal, value: new SLocal(LocalKind.KVar, fixedOf(decls), false, LocalOrigin.Normal) });
  parts.push(
    new Part(fixedOf([stmt]), NO_SCOPES, [importRecordId], declaredSymbols, new IntMap<Use>(), null, false, false, PartTag.Runtime),
  );
}

/** `imports` holds the name of each export and the symbol it is bound to. */
export function generateImportStmt(
  p: P,
  importPath: Bytes,
  imports: Fixed<[Bytes, SymbolRef]>,
  parts: Part[],
  additionalStmt: Stmt | null,
  prefix: Bytes,
  isInternal: boolean,
  tag: PartTag,
): void {
  const importRecordI = addImportRecordByRange(p, ImportKind.Stmt, SOURCE_RANGE_NONE, importPath);
  const importRecord = p.importRecords[importRecordI];
  if (isInternal) importRecord.path = importRecord.path.withNamespace(BYTES_RUNTIME);
  importRecord.flags = isInternal
    ? importRecord.flags | IMPORT_RECORD_FLAGS_IS_INTERNAL
    : importRecord.flags & ~IMPORT_RECORD_FLAGS_IS_INTERNAL;
  // Render the sanitized-identifier formatter into the bump arena (same
  // pattern as `transpose_require` above).
  const base = p.importRecords[importRecordI].path.name().nonUniqueBase();
  const buf = new Vec8();
  const result = buf.addUtf8(`${validIdentifier(base)}`);
  const importPathIdentifier = buf.finish();
  const namespaceIdentifier = new Vec8(importPathIdentifier.length + prefix.length);
  namespaceIdentifier.add(prefix);
  namespaceIdentifier.add(importPathIdentifier);
  const namespaceIdentifier2 = namespaceIdentifier.finish();
  const clauseItems = madeFixed(
    imports.length,
    (unused: usize): ClauseItem => new ClauseItem(NOTHING, locDefault(), LocRef.initial(), NOTHING),
  );
  const declaredSymbols = new DeclaredSymbolList();
  const namespaceRef = newSymbol(p, SymbolKind.Other, namespaceIdentifier2);
  declaredSymbols.append(new DeclaredSymbol(namespaceRef, true));
  p.moduleScope.generated.push(namespaceRef);
  const end = Math.min(imports.length, clauseItems.length);
  for (let i = 0; i < end; i++) {
    const aliasName = imports[i][0];
    const ref = imports[i][1];
    const clauseItem = clauseItems[i];
    clauseItem.become(new ClauseItem(aliasName, locDefault(), new LocRef(locDefault(), ref), aliasName));
    declaredSymbols.append(new DeclaredSymbol(ref, true));
    // ensure every e_import_identifier holds the namespace
    p.isImportItem.set(keyOfRef(ref), true);
    const result2 = p.namedImports.set(
      keyOfRef(ref),
      new NamedImport([], aliasName, locDefault(), namespaceRef, importRecordI, false, false),
    );
  }
  const importStmt = new Stmt(locDefault(), {
    kind: StmtTag.SImport,
    value: new SImport(namespaceRef, null, clauseItems, -1, importRecordI, true, false),
  });
  const stmts = madeFixed(1 + (additionalStmt !== null ? 1 : 0), (unused: usize): Stmt => importStmt);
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
  parts.push(new Part(fixedOf(stmts), NO_SCOPES, [importRecordI], declaredSymbols, new IntMap<Use>(), null, isJsx, isJsx, tag));
}
