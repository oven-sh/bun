"use on demand";
import type { Bytes } from "../../../../rust/bytes.ts";
import { caught } from "../../../../rust/core.ts";
import { only } from "../../../../rust/vec.ts";
import type { Utf8Bytes } from "../../../bun-core/string/index.ts";
import { newOnce } from "../../../model/core/util.ts";
import { ThrownResolverErrorError } from "../../../resolver/error.ts";
import type { Resolver } from "../../../resolver/resolver.ts";
import { resolvePath } from "./framework.ts";

export function resolveOrNull(r: Resolver, path: Bytes): Utf8Bytes | null {
  "use inline";
  const resolved = caught(() => resolvePath(r, path), ThrownResolverErrorError);
  if (!(resolved instanceof ThrownResolverErrorError)) return resolved;
  r.logMut().reset();
  return null;
}

export const AUTO_CELL: Lasting<(string | null)[]> = only<string | null>(newOnce<string>());
export const BAKE_PAGES_CELL: Lasting<(string | null)[]> = only<string | null>(newOnce<string>());
export const BAKE_PAGES_CELL_1: Lasting<(string | null)[]> = only<string | null>(newOnce<string>());
export const REACT_CELL: Lasting<(string | null)[]> = only<string | null>(newOnce<string>());
export const REACT_CELL_1: Lasting<(string | null)[]> = only<string | null>(newOnce<string>());
export const CELL_2: Lasting<(string | null)[]> = only<string | null>(newOnce<string>());
