"use on demand";
"use among threads";
import { Vec, only } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { findIntrinsic, findNativeCallKind, findSymbolKey } from "../intrinsics.ts";
import { type ExprState, ExprStateKind } from "./resolver.ts";
import type { Resolver } from "./written-members.ts";
import { Mutability } from "../table/entries.ts";
import { type Intrinsic, IntrinsicKind, IntrinsicPosition, nativeBinding, prefixedGlobal } from "../table/syntax.ts";
import type { BuiltinId, BuiltinName } from "../../../codegen/aot-builtin-ids.ts";
import { canonicalId, global, lookupEntry } from "../../../codegen/aot-builtin-table.ts";
import type { SemaAtom } from "../../../sema/atom.ts";
import { ParentKind } from "../../../sema/bind/index.ts";
import { BindingTag } from "../../../sema/bind/runtime.ts";
import { type ExprId, ExprKindTag } from "../../../sema/hir.ts";

export const NATIVES: Lasting<(Pinned<Vec<[BuiltinId, boolean]>> | null)[]> = only<Pinned<Vec<[BuiltinId, boolean]>> | null>(null);

function isCalleeOf(self: Resolver, expr: ExprId, parent: ExprId): boolean {
  "use inline";
  const hir = self.input.hir;
  const kind = hir.exprs[parent].kind;
  if (kind.kind === ExprKindTag.Call) {
    const call = kind.value;
    if (hir.calls[call].callee === expr) return true;
  }
  return false;
}

export function findRuntimeFreeName(self: Resolver, expr: ExprId, name: SemaAtom): Intrinsic | null {
  const input = self.input;
  const parent = input.bound.parentOfExpr(expr);
  const position =
    parent.kind === ParentKind.Expr && isCalleeOf(self, expr, parent.value) ? IntrinsicPosition.Call : IntrinsicPosition.Value;
  const intrinsic = findIntrinsic(input.names, name, position);
  let intrinsic2: Intrinsic | null;
  if (intrinsic !== null) {
    intrinsic2 = intrinsic;
  } else {
    const builtinName = input.names.get(name);
    intrinsic2 = builtinName !== null ? prefixedGlobal(builtinName) : null;
  }
  return intrinsic2 ?? findNative(self, name, false);
}

export function findNative(self: Resolver, name: SemaAtom, isMember: boolean): Intrinsic | null {
  const builtinName = self.input.names.get(name);
  if (builtinName === null) return null;
  const builtinId = global(builtinName);
  if (builtinId === null) return null;
  const builtinIds = NATIVES[0];
  if (builtinIds === null) return null;
  const result = builtinIds.all().find(item => item[0] === builtinId) ?? null;
  if (result === null) return null;
  const isAlsoMember = result[1];
  const isOneObject = lookupEntry(builtinId).mutability !== Mutability.ChangesOnItsOwn;
  return isOneObject && (isAlsoMember || !isMember) ? { kind: IntrinsicKind.Builtin, value: canonicalId(builtinId) } : null;
}

export function findRuntimeMember(self: Resolver, name: SemaAtom): Intrinsic | null {
  "use inline";
  const names = self.input.names;
  const symbolKey = findSymbolKey(names, name);
  return symbolKey !== null ? { kind: IntrinsicKind.SymbolKey, value: symbolKey } : findIntrinsic(names, name, IntrinsicPosition.Member);
}

export function computeNativeCallState(self: Resolver, expr: ExprId): ExprState {
  const input = self.input;
  const inputKind = input.hir.exprs[expr].kind;
  if (inputKind.kind !== ExprKindTag.Call) return { kind: ExprStateKind.Unresolved };
  const call = inputKind.value;
  const inputCall = input.hir.calls[call];
  const kind2 = input.hir.exprs[inputCall.callee].kind;
  if (kind2.kind !== ExprKindTag.Ident) return { kind: ExprStateKind.Unresolved };
  const name = kind2.value;
  if (input.bound.binding(inputCall.callee).kind !== BindingTag.Free) return { kind: ExprStateKind.Unresolved };
  const kind = findNativeCallKind(input.names, name);
  if (kind === null) return { kind: ExprStateKind.Unresolved };
  const literalName = (argument: ExprId | null): BuiltinName | null => {
    if (argument === null) return null;
    const kind = input.hir.exprs[argument].kind;
    if (kind.kind !== ExprKindTag.String) return null;
    const text = kind.value;
    return input.names.get(text);
  };
  const range = inputCall.args.range();
  const all = input.hir.ids;
  const [from, to] = range;
  let arguments_ = subarray(all, from, to);
  const left = arguments_;
  if (left.length > 0) arguments_ = subarray(left, 1);
  const file = literalName(left.length > 0 ? left[0] : null);
  const left2 = arguments_;
  if (left2.length > 0) arguments_ = subarray(left2, 1);
  const symbol = literalName(left2.length > 0 ? left2[0] : null);
  const binding = file !== null && symbol !== null ? nativeBinding(kind, file, symbol) : null;
  if (binding !== null) return { kind: ExprStateKind.Intrinsic, value: binding };
  return { kind: ExprStateKind.Unresolved };
}
