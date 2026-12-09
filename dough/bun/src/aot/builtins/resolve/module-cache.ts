"use on demand";
"use among threads";
import { isSomeAnd, unreachable } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { BuiltinPath, SourceDialect } from "../resolve.ts";
import { MentionUseKind, classifyUse, isDeleted } from "./mention-use.ts";
import { mentionedId, resolverExpose } from "./mentions.ts";
import { findMemberOf } from "./module-objects.ts";
import { findNamedMember } from "./paths.ts";
import { ResolvedValue, state } from "./resolver.ts";
import { type Resolver, holderOf } from "./written-members.ts";
import { Mutability } from "../table/entries.ts";
import { BuiltinId, type BuiltinName } from "../../../codegen/aot-builtin-ids.ts";
import { canonicalId, lookupEntry, members } from "../../../codegen/aot-builtin-table.ts";
import { fxBuildHasherBuildHasher } from "../../../model/rustc-hash.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import type { SemaAtom } from "../../../sema/atom.ts";
import { OfSymbolId, ParentKind, type SymbolId, symbolIdHash2 } from "../../../sema/bind/index.ts";
import { BindingTag } from "../../../sema/bind/runtime.ts";
import { type ExprId, ExprKindTag, PropKeyKind, propIdFrom } from "../../../sema/hir.ts";
import {
  MemberKeyKind,
  fileInIndexMemberKey,
  fileInMemberKey,
  fileInSkipTypeAssertions,
  fileInTypeAssertionOperand,
  getValueOfMemberKey,
} from "../../../sema/hir/expr-flags.ts";

export const enum KeyOfModuleCacheKind {
  Text,
  Computed,
}
export type KeyOfModuleCache =
  | { readonly kind: KeyOfModuleCacheKind.Text; readonly value: SemaAtom }
  | { readonly kind: KeyOfModuleCacheKind.Computed; readonly value: ExprId };

export function isModuleCache(id: BuiltinId): boolean {
  const canonicalId2 = canonicalId(id);
  return [
    canonicalId(BuiltinId.ModuleRequireCache),
    canonicalId(BuiltinId.ModuleRequirePrototypeCache),
    canonicalId(BuiltinId.NodeModule_cache),
  ].includes(canonicalId2);
}

export function nameOfModuleCache(): BuiltinName {
  return lookupEntry(BuiltinId.ModuleRequireCache).name;
}

export function isTableOfLoaders(id: BuiltinId): boolean {
  const canonicalId2 = canonicalId(id);
  return [
    canonicalId(BuiltinId.ModuleRequireExtensions),
    canonicalId(BuiltinId.ModuleRequirePrototypeExtensions),
    canonicalId(BuiltinId.NodeModule_extensions),
  ].includes(canonicalId2);
}

export function isFunctionThatLoaderCalls(id: BuiltinId): boolean {
  const canonicalId2 = canonicalId(id);
  return [canonicalId(BuiltinId.NodeModule_resolveFilename), canonicalId(BuiltinId.NodeModulePrototypeRequire)].includes(canonicalId2);
}

export function noteUseOfFunctionThatLoaderCalls(self: Resolver, function_: ExprId): void {
  "use inline";
  if (resolverIsStoredTo(self, function_)) {
    resolverExpose(self, BuiltinId.NodeModule);
    resolverExpose(self, BuiltinId.ModuleObject);
  }
}

export function noteUseOfTableOfLoaders(self: Resolver, table: ExprId): void {
  const loader = findMemberOf(self, table);
  let mayBeWritten: boolean;
  if (loader !== null) {
    mayBeWritten = isDeleted(self, loader) || resolverIsStoredTo(self, loader);
  } else {
    switch (classifyUse(self, table).kind) {
      case MentionUseKind.Inspected:
      case MentionUseKind.Holder:
      case MentionUseKind.ReadByComputedKey:
      case MentionUseKind.Aliased:
        mayBeWritten = false;
        break;
      case MentionUseKind.Called:
      case MentionUseKind.Destructured:
      case MentionUseKind.Exposed:
        mayBeWritten = true;
        break;
    }
  }
  if (mayBeWritten && self.input.dialect === SourceDialect.Program) self.output.tablesOfLoadersWritten.push(table);
  self.output.losesSightOfModuleCache ||= mayBeWritten;
}

/** `Object.assign(Module, hooks)`, `lay(Module)`, `Module[name] = hook`, `lay(require)`: whoever holds the object may store a function for the loader. */
export function noteHolderOfLoaderFunctionsOutOfSight(self: Resolver, holder: ExprId, id: BuiltinId): void {
  const all = members(holderOf(id));
  if (self.input.dialect === SourceDialect.Program && all.some(x => isFunctionThatLoaderCalls(x) || isTableOfLoaders(x)))
    self.output.tablesOfLoadersWritten.push(holder);
  if (self.input.dialect === SourceDialect.Program && members(holderOf(id)).some(x => isModuleCache(x))) {
    self.output.placesThatHandModuleCacheOn.push(holder);
    if (assignsModuleCacheToName(self, holder, id)) self.output.passedModuleCaches.push(holder);
  }
}

/** `({ cache } = require)` */
function assignsModuleCacheToName(self: Resolver, holder: ExprId, id: BuiltinId): boolean {
  const hir = self.input.hir;
  const parentOfExpr = self.input.bound.parentOfExpr(self.outermostAssertionOf(holder));
  if (parentOfExpr.kind !== ParentKind.Expr) return false;
  const user = parentOfExpr.value;
  const kind = hir.exprs[user].kind;
  if (!(kind.kind === ExprKindTag.Assign && kind.op === 255)) return false;
  const target = kind.target;
  const kind2 = hir.exprs[fileInSkipTypeAssertions(hir, target)].kind;
  if (kind2.kind !== ExprKindTag.Object) return false;
  const properties = kind2.value;
  const object = ResolvedValue.object(new BuiltinPath(id, Mutability.ChangesOnItsOwn));
  const from = properties.start;
  const end = (properties.start + properties.len) >>> 0;
  let found: boolean = false;
  for (let i = from; i < end; i++) {
    const property = propIdFrom(i);
    const key = hir.props[property].key;
    if (
      key.kind !== PropKeyKind.Name ||
      isSomeAnd(findNamedMember(self, object, key.value), namedMember => isModuleCache(namedMember.id))
    ) {
      found = true;
      break;
    }
  }
  return found;
}

function findDeletingCall(self: Resolver, table: ExprId): [ExprId, ExprId] | null {
  const { hir, bound } = self.input;
  let operand: ExprId = table;
  for (;;) {
    const parentOfExpr = bound.parentOfExpr(operand);
    if (parentOfExpr.kind !== ParentKind.Expr) break;
    const parent = parentOfExpr.value;
    if (fileInTypeAssertionOperand(hir, parent) !== operand) break;
    operand = parent;
  }
  const parentOfExpr = bound.parentOfExpr(operand);
  if (parentOfExpr.kind !== ParentKind.Expr) return null;
  const user = parentOfExpr.value;
  const kind = hir.exprs[user].kind;
  if (kind.kind !== ExprKindTag.Call) return null;
  const call = kind.value;
  const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
  const range = hir.calls[call].args.range();
  const all = hir.ids;
  const [from, to] = range;
  let operands = subarray(all, from, to);
  const id = mentionedId(state(self, callee));
  const isDeletion = id !== null && canonicalId(id) === BuiltinId.ReflectDeleteProperty;
  const left = operands;
  if (left.length > 0) operands = subarray(left, 1);
  let exprId: ExprId | null | undefined;
  if (left.length > 0 && left[0] === operand) {
    const left2 = operands;
    if (left2.length > 0) operands = subarray(left2, 1);
    exprId = left2.length > 0 ? left2[0] : null;
  } else {
    exprId = undefined;
  }
  if (exprId === undefined) return null;
  const key = exprId;
  const exprId2 = key !== null ? (isDeletion && hir.exprs[key].kind.kind !== ExprKindTag.Spread ? key : null) : null;
  return exprId2 !== null ? [user, exprId2] : null;
}

export function resolverIsStoredTo(self: Resolver, entry: ExprId): boolean {
  const { hir, bound } = self.input;
  let target: ExprId = entry;
  for (;;) {
    const parentOfExpr = bound.parentOfExpr(target);
    if (parentOfExpr.kind !== ParentKind.Expr) break;
    const parent = parentOfExpr.value;
    if (fileInTypeAssertionOperand(hir, parent) !== target) break;
    target = parent;
  }
  return bound.getAssignmentTarget(hir, target) !== null;
}

function isLetOutOfSight(self: Resolver, object: ExprId): boolean {
  switch (classifyUse(self, object).kind) {
    case MentionUseKind.Inspected:
    case MentionUseKind.Holder:
    case MentionUseKind.ReadByComputedKey:
    case MentionUseKind.Destructured:
      return false;
    case MentionUseKind.Called:
    case MentionUseKind.Aliased:
    case MentionUseKind.Exposed:
      return true;
  }
}

function findVariablesLetOutOfSight(self: Resolver): Pinned<HashSet<SymbolId, typeof OfSymbolId>> {
  const { hir, bound } = self.input;
  const end = hir.exprs.length;
  const set = pinned(HashSet.default2<SymbolId, typeof OfSymbolId>(OfSymbolId));
  for (let value = 0; value < end; value++) {
    if (hir.exprs[value].kind.kind !== ExprKindTag.Ident) continue;
    const binding = bound.binding(value);
    const symbolId = binding.kind === BindingTag.Symbol && isLetOutOfSight(self, value) ? binding.value : null;
    if (symbolId === null) continue;
    set.insert(symbolId);
  }
  return set;
}

function findVariableInitializedBy(self: Resolver, entry: ExprId): SymbolId | null {
  const { hir, bound } = self.input;
  let initializer: ExprId = entry;
  for (;;) {
    const parentOfExpr = bound.parentOfExpr(initializer);
    if (parentOfExpr.kind !== ParentKind.Expr) break;
    const parent = parentOfExpr.value;
    if (fileInTypeAssertionOperand(hir, parent) !== initializer) break;
    initializer = parent;
  }
  const parentOfExpr = bound.parentOfExpr(initializer);
  if (parentOfExpr.kind !== ParentKind.VarInit) return null;
  const declarator = parentOfExpr.value;
  const initializedBinding = bound.initializedBinding(hir.varDecls[declarator].pat);
  if (initializedBinding.kind === BindingTag.Symbol) return initializedBinding.value;
  return null;
}

function isEntryHandedOn(self: Resolver, entry: ExprId): boolean {
  if (classifyUse(self, entry).kind !== MentionUseKind.Aliased) return isLetOutOfSight(self, entry);
  const variable = findVariableInitializedBy(self, entry);
  if (variable === null) return true;
  self.variablesLetOutOfSight ??= findVariablesLetOutOfSight(self);
  const state = fxBuildHasherBuildHasher();
  symbolIdHash2(variable, state);
  return self.variablesLetOutOfSight.places.find(state.finish(), i => self.variablesLetOutOfSight!.all.room[i] === variable) !== null;
}

/** `require.cache[key]` in a file whose direct eval may replace `require`: the keys that the file spells count all the same. */
export function noteCacheOfUnresolvedRequire(self: Resolver, require: ExprId): void {
  const table = findMemberOf(self, require);
  if (table === null) return;
  const key = fileInMemberKey(self.input.hir, table);
  if (!(key !== null && key[1].kind === MemberKeyKind.Name)) return;
  const name = getValueOfMemberKey(key[1]);
  const object = ResolvedValue.object(new BuiltinPath(BuiltinId.ModuleRequire, Mutability.ChangesOnItsOwn));
  const member = findNamedMember(self, object, name);
  if (member !== null && isModuleCache(member.id)) noteUseOfModuleCache(self, table);
}

export function noteUseOfModuleCache(self: Resolver, table: ExprId): void {
  const hir = self.input.hir;
  const entry = findMemberOf(self, table);
  if (entry !== null) {
    const deleted = isDeleted(self, entry);
    if (deleted) self.output.entriesDeletedFromModuleCache.push(entry);
    const isStoredTo = resolverIsStoredTo(self, entry);
    if (isStoredTo) self.output.entriesStoredInModuleCache.push(entry);
    const isTakenOut = deleted || isStoredTo;
    const isHandedOn = !isTakenOut && self.input.runsTests && isEntryHandedOn(self, entry);
    if (isTakenOut || isHandedOn) {
      const exprId = fileInMemberKey(hir, entry);
      let key: KeyOfModuleCache;
      if (exprId !== null && (exprId[1].kind === MemberKeyKind.Name || exprId[1].kind === MemberKeyKind.PrivateName)) {
        const text = getValueOfMemberKey(exprId[1]);
        key = { kind: KeyOfModuleCacheKind.Text, value: text };
      } else if (exprId !== null && exprId[1].kind === MemberKeyKind.Computed) {
        const key2 = getValueOfMemberKey(exprId[1]);
        key = { kind: KeyOfModuleCacheKind.Computed, value: key2 };
      } else {
        unreachable();
      }
      if (isTakenOut) self.output.keysTakenOutOfModuleCache.push(key);
      else self.output.keysOfEntriesHandedOn.push(key);
    }
    self.output.getsAtEntriesOfModuleCache = true;
    return;
  }
  const deletingCall = findDeletingCall(self, table);
  if (deletingCall !== null) {
    const [deletion, key] = deletingCall;
    self.output.entriesDeletedFromModuleCache.push(deletion);
    const indexMemberKey2 = fileInIndexMemberKey(hir, fileInSkipTypeAssertions(hir, key));
    const key2: KeyOfModuleCache =
      indexMemberKey2.kind === MemberKeyKind.Name || indexMemberKey2.kind === MemberKeyKind.PrivateName
        ? { kind: KeyOfModuleCacheKind.Text, value: indexMemberKey2.value }
        : { kind: KeyOfModuleCacheKind.Computed, value: indexMemberKey2.value };
    self.output.getsAtEntriesOfModuleCache = true;
    self.output.keysTakenOutOfModuleCache.push(key2);
    return;
  }
  const mentionUse = classifyUse(self, table);
  const getsAtEntries = mentionUse.kind !== MentionUseKind.Aliased;
  self.output.getsAtEntriesOfModuleCache ||= getsAtEntries;
  let isHandedOn: boolean;
  switch (mentionUse.kind) {
    case MentionUseKind.Inspected:
    case MentionUseKind.Holder:
    case MentionUseKind.ReadByComputedKey:
    case MentionUseKind.Aliased:
      isHandedOn = false;
      break;
    case MentionUseKind.Called:
    case MentionUseKind.Destructured:
    case MentionUseKind.Exposed:
      isHandedOn = true;
      break;
  }
  self.output.losesSightOfModuleCache ||= isHandedOn;
  self.output.handsModuleCacheOn ||= isHandedOn;
  if (isHandedOn && self.input.dialect === SourceDialect.Program) {
    self.output.placesThatHandModuleCacheOn.push(table);
    self.output.passedModuleCaches.push(table);
  }
}
