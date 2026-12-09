"use on demand";
import { u64 } from "dough";

export type ResolveFlags = u64;

export const RESOLVE_FLAGS_NO_MAGICLINKS: ResolveFlags = 2n;
export const RESOLVE_FLAGS_NO_SYMLINKS: ResolveFlags = 4n;
export const RESOLVE_FLAGS_BENEATH: ResolveFlags = 8n;
export const RESOLVE_FLAGS_IN_ROOT: ResolveFlags = 16n;

export function resolveFlagsBitor(self: ResolveFlags, other: ResolveFlags): ResolveFlags {
  return self | other;
}
