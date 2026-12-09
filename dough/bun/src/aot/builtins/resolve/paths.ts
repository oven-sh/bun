"use on demand";
"use among threads";
import { isSame } from "../../../../rust/bytes.ts";
import { orderOf } from "../../../../rust/core.ts";
import { ThrownUsize } from "../../../../rust/lists.ts";
import { Vec, searchBy } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { BUN_OF_TEST_FILE, BuiltinPath, SourceDialect } from "../resolve.ts";
import { findExport } from "./imports.ts";
import { mention } from "./mentions.ts";
import { nameOfModuleCache } from "./module-cache.ts";
import { findCreatedRequireCache, findListedModule, findMadeRequire, findModuleObjectIn } from "./module-objects.ts";
import {
  type ExprState,
  ExprStateKind,
  HolderKind,
  ResolvedValue,
  exprStateOfPath,
  heldValueOf,
  isResolved,
  symbolThatKeyIs,
  valueOf,
} from "./resolver.ts";
import { findNative, findRuntimeFreeName, findRuntimeMember } from "./runtime-dialect.ts";
import type { Resolver } from "./written-members.ts";
import {
  BUILTIN_FLAGS_IS_DEFAULT_EXPORT,
  BUILTIN_FLAGS_IS_GLOBAL_OBJECT,
  BUILTIN_FLAGS_IS_OWN_PROPERTY_OF_INSTANCES,
  Mutability,
  mutabilityCmp,
} from "../table/entries.ts";
import { BuiltinId, type BuiltinName } from "../../../codegen/aot-builtin-ids.ts";
import {
  MemberLookupKind,
  canonicalId,
  existsOn,
  global,
  hasFlag,
  lookupEntry,
  member,
  nameOfSymbol,
} from "../../../codegen/aot-builtin-table.ts";
import { type SemaAtom, __proto__ } from "../../../sema/atom.ts";
import {
  type ExprId,
  ExprKindTag,
  FLAGS_ASYNC,
  FLAGS_GENERATOR,
  type PropId,
  PropKeyKind,
  equalsPropKey,
  propIdFrom,
} from "../../../sema/hir.ts";
import { type MemberKey, MemberKeyKind, equalsMemberKey, fileInMemberKey, fileInSkipTypeAssertions } from "../../../sema/hir/expr-flags.ts";
import { NodeDataKind } from "../../../sema/node.ts";

function isErasedNamespace(object: BuiltinId): boolean {
  return object === BuiltinId.BunBundle;
}

function memberHolder(id: BuiltinId): BuiltinId {
  "use inline";
  if (hasFlag(id, BUILTIN_FLAGS_IS_GLOBAL_OBJECT)) return BuiltinId.GlobalThis;
  return id;
}

class KeyName implements Value {
  constructor(
    readonly name: BuiltinName,
    readonly mutability: Mutability,
    readonly hasSideEffects: boolean,
  ) {}
}

export function pathOfMember(self: Resolver, object: BuiltinId, holderMutability: Mutability, found: BuiltinId): BuiltinPath | null {
  if (!existsOn(found, self.input.platform)) return null;
  const location = lookupEntry(found);
  const erasedNamespace = isErasedNamespace(object);
  let mutability2: Mutability;
  if (erasedNamespace) {
    mutability2 = holderMutability;
  } else {
    const mutability = location.mutability;
    mutability2 = mutabilityCmp(mutability, holderMutability) < 0 ? mutability : holderMutability;
  }
  let mutability = mutability2;
  if (location.holder !== object || !(searchBy(self.input.replaced, x => orderOf(x, found)) instanceof ThrownUsize)) {
    mutability = mutabilityCmp(Mutability.ConstantUnlessWritten, mutability) < 0 ? Mutability.ConstantUnlessWritten : mutability;
  }
  return new BuiltinPath(canonicalId(found), mutability);
}

export function findGlobal(self: Resolver, name: SemaAtom): BuiltinPath | null {
  const name2 = self.input.names.get(name);
  if (name2 === null) return null;
  const found = global(name2);
  if (found === null) return null;
  return pathOfMember(self, BuiltinId.GlobalThis, Mutability.AlwaysLocked, found);
}

export function findMember(self: Resolver, holder: ResolvedValue, name: BuiltinName): BuiltinPath | null {
  if (holder.kind === HolderKind.ModuleNamespace) return findExport(self, holder.path.id, name);
  const object = canonicalId(memberHolder(holder.path.id));
  const memberLookup = member(object, name);
  if (memberLookup.kind !== MemberLookupKind.Found) return null;
  const found = memberLookup.value;
  if (hasFlag(found, BUILTIN_FLAGS_IS_DEFAULT_EXPORT)) return null;
  return pathOfMember(self, object, holder.path.mutability, found);
}

export function findHolderAboveFunctionWrittenHere(self: Resolver, written: ExprId): ResolvedValue | null {
  "use alone";
  "use among threads";
  if (!self.input.runsTests) return null;
  const hir = self.input.hir;
  const kind = hir.exprs[fileInSkipTypeAssertions(hir, written)].kind;
  if (kind.kind !== ExprKindTag.Fn) return null;
  const function_ = kind.value;
  const flags = hir.fns[function_].flags;
  const x = (flags & FLAGS_ASYNC) !== 0;
  const x2 = (flags & FLAGS_GENERATOR) !== 0;
  const id =
    !x && !x2
      ? BuiltinId.FunctionPrototype
      : x && !x2
        ? BuiltinId.AsyncFunctionPrototype
        : !x && x2
          ? BuiltinId.GeneratorFunctionPrototype
          : BuiltinId.AsyncGeneratorFunctionPrototype;
  const holder = ResolvedValue.object(new BuiltinPath(id, Mutability.ConstantUnlessWritten));
  return holder.withSideEffects();
}

export function findHolderThatProtoOfValueWrittenHereNames(self: Resolver, written: ExprId): ResolvedValue | null {
  if (!self.input.runsTests) return null;
  const hir = self.input.hir;
  const kind = hir.exprs[fileInSkipTypeAssertions(hir, written)].kind;
  if (kind.kind !== ExprKindTag.Object) return findHolderAboveFunctionWrittenHere(self, written);
  const properties = kind.value;
  const from = properties.start;
  const end = (properties.start + properties.len) >>> 0;
  const all: Pinned<Vec<PropId>> = new Vec<u32>();
  all.reserve(Math.max(end - from, 0));
  for (let i = from; i < end; i++) all.push(propIdFrom(i));
  let left = all.all();
  let found: boolean = false;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const item = left2[0];
    if (equalsPropKey(hir.props[item].key, { kind: PropKeyKind.Name, value: __proto__ })) {
      found = true;
      break;
    }
  }
  if (found) return null;
  const holder = ResolvedValue.object(new BuiltinPath(BuiltinId.ObjectPrototype, Mutability.ConstantUnlessWritten));
  return holder.withSideEffects();
}

export function findNamedMember(self: Resolver, holder: ResolvedValue, name: SemaAtom): BuiltinPath | null {
  "use inline";
  const builtinName = self.input.names.get(name);
  if (builtinName === null) return null;
  return findMember(self, holder, builtinName);
}

export function resolveGlobalPath(self: Resolver, path: Lasting<SemaAtom[]>): ExprState {
  if (path.length === 0) return { kind: ExprStateKind.Unresolved };
  const first = path[0];
  const rest = subarray(path, 1);
  const current = findGlobal(self, first);
  if (current === null) return { kind: ExprStateKind.Unresolved };
  let current2 = current;
  mention(self, current2.id);
  for (const name of rest) {
    const found = findNamedMember(self, ResolvedValue.object(current2), name);
    if (found === null) return { kind: ExprStateKind.Unresolved };
    mention(self, found.id);
    current2 = found;
  }
  return exprStateOfPath(current2);
}

export function computeFreeNameState(self: Resolver, expr: ExprId, name: SemaAtom): ExprState {
  const input = self.input;
  if (input.bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: expr }) !== null) {
    const path = findGlobal(self, name);
    if (path !== null) return { kind: ExprStateKind.DynamicGlobal, value: ResolvedValue.object(path).predicted().path };
    return { kind: ExprStateKind.Unresolved };
  }
  if (input.dialect === SourceDialect.Runtime) {
    const intrinsic = findRuntimeFreeName(self, expr, name);
    if (intrinsic !== null) return { kind: ExprStateKind.Intrinsic, value: intrinsic };
  }
  return exprStateOfPath(findGlobal(self, name));
}

function findKeyName(self: Resolver, key: MemberKey): KeyName | null {
  switch (key.kind) {
    case MemberKeyKind.Name: {
      const name = key.value;
      const builtinName = self.input.names.get(name);
      if (builtinName === null) return null;
      return new KeyName(builtinName, Mutability.AlwaysLocked, false);
    }
    case MemberKeyKind.Computed: {
      const computed = key.value;
      const thatKeyIs = symbolThatKeyIs(self, computed);
      if (thatKeyIs === null) return null;
      const [thatKeyIsKey, symbol] = thatKeyIs;
      const key2 = self.input.runsTests ? thatKeyIsKey.predicted() : thatKeyIsKey;
      return new KeyName(nameOfSymbol(symbol), key2.path.mutability, key2.hasSideEffects);
    }
    case MemberKeyKind.PrivateName:
      return null;
  }
}

function isBunOfTestFile(self: Resolver, object: ExprId): boolean {
  const input = self.input;
  const object2 = fileInSkipTypeAssertions(input.hir, object);
  const kind = input.hir.exprs[object2].kind;
  if (kind.kind === ExprKindTag.Ident) {
    const name = kind.value;
    if (isSame(input.atoms.bytes(name), BUN_OF_TEST_FILE)) return true;
  }
  return false;
}

export function computeMemberState(self: Resolver, expr: ExprId): ExprState {
  const input = self.input;
  const exprId = fileInMemberKey(input.hir, expr);
  if (exprId === null) return { kind: ExprStateKind.Unresolved };
  const [object, key] = exprId;
  if (input.dialect === SourceDialect.Runtime && key.kind === MemberKeyKind.Name) {
    const name = key.value;
    const intrinsic = findRuntimeMember(self, name);
    if (intrinsic !== null) return { kind: ExprStateKind.Intrinsic, value: intrinsic };
  }
  let held: ResolvedValue | null;
  let known: ResolvedValue | null;
  if (isResolved(self, fileInSkipTypeAssertions(input.hir, object))) {
    const held2 = heldValueOf(self, object);
    held = held2;
    known = valueOf(self, object) ?? held2;
  } else {
    held = null;
    known = null;
  }
  if (known === null && equalsMemberKey(key, { kind: MemberKeyKind.Name, value: __proto__ })) {
    const above = findHolderThatProtoOfValueWrittenHereNames(self, object);
    if (above !== null) return { kind: ExprStateKind.Held, value: above };
  }
  const above = known !== null ? null : findHolderAboveFunctionWrittenHere(self, object);
  const holder = known ?? findMadeRequire(self, object) ?? above;
  if (holder === null) {
    const cache =
      key.kind === MemberKeyKind.Name && input.names.atomOf(nameOfModuleCache()) === key.value
        ? findCreatedRequireCache(self, object)
        : null;
    return cache !== null ? { kind: ExprStateKind.Held, value: cache } : { kind: ExprStateKind.Unresolved };
  }
  const listed = findListedModule(holder, key);
  if (listed !== null) return { kind: ExprStateKind.Held, value: listed };
  if (input.dialect === SourceDialect.Runtime && holder.path.id === BuiltinId.GlobalThis && key.kind === MemberKeyKind.Name) {
    const name = key.value;
    const intrinsic = findNative(self, name, true);
    if (intrinsic !== null) return { kind: ExprStateKind.Intrinsic, value: intrinsic };
  }
  const moduleObject = findModuleObjectIn(holder);
  const isHeld = held !== null || known === null || moduleObject !== null;
  const hasSideEffects = holder.hasSideEffects;
  const holder2 = moduleObject ?? holder;
  const key2 = findKeyName(self, key);
  if (key2 === null) return { kind: ExprStateKind.Unresolved };
  const path = findMember(self, holder2, key2.name);
  if (path === null) return { kind: ExprStateKind.Unresolved };
  if (canonicalId(path.id) === canonicalId(BuiltinId.BunJest) && isBunOfTestFile(self, object))
    return exprStateOfPath(new BuiltinPath(BuiltinId.CompilerHelpersAskRunOfTestFile, Mutability.AlwaysLocked));
  if (above !== null && hasFlag(path.id, BUILTIN_FLAGS_IS_OWN_PROPERTY_OF_INSTANCES)) return { kind: ExprStateKind.Unresolved };
  const other = path.mutability;
  const mutability = key2.mutability;
  const member = ResolvedValue.object(new BuiltinPath(path.id, mutabilityCmp(mutability, other) < 0 ? mutability : other));
  const member2 = hasSideEffects || key2.hasSideEffects ? member.withSideEffects() : member;
  if (isHeld) return { kind: ExprStateKind.Held, value: member2 };
  return { kind: ExprStateKind.Builtin, value: member2 };
}
