"use on demand";
"use among threads";
import type { BuiltinNames } from "./names.ts";
import { type Intrinsic, IntrinsicKind, IntrinsicPosition, type NativeCallKind, intrinsicOf } from "./table/syntax.ts";
import type { WellKnownSymbol } from "../../codegen/aot-schema-builtins.ts";
import type { SemaAtom } from "../../sema/atom.ts";

export function findIntrinsic(names: Pinned<BuiltinNames>, spelling: SemaAtom, position: IntrinsicPosition): Intrinsic | null {
  const name = names.getPrivate(spelling);
  if (name === null) return null;
  const found = intrinsicOf(name, position);
  if (found === null) return null;
  const hasOwnLookup = found.kind === IntrinsicKind.NativeCall || found.kind === IntrinsicKind.SymbolKey;
  return !hasOwnLookup ? found : null;
}

export function findSymbolKey(names: Pinned<BuiltinNames>, spelling: SemaAtom): WellKnownSymbol | null {
  const name = names.getSymbolKey(spelling);
  if (name === null) return null;
  const intrinsic = intrinsicOf(name, IntrinsicPosition.Member);
  if (intrinsic !== null && intrinsic.kind === IntrinsicKind.SymbolKey) return intrinsic.value;
  return null;
}

export function findNativeCallKind(names: Pinned<BuiltinNames>, callee: SemaAtom): NativeCallKind | null {
  const name = names.getPrivate(callee);
  if (name === null) return null;
  const intrinsic = intrinsicOf(name, IntrinsicPosition.Call);
  if (intrinsic !== null && intrinsic.kind === IntrinsicKind.NativeCall) return intrinsic.value;
  return null;
}
