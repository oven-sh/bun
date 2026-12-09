"use on demand";
import type { ShapeRegistry } from "../../../react-compiler/hir/object-shape.ts";

export function nextAnonId(it: Pinned<ShapeRegistry>): string {
  "use inline";
  const prefix = it.base !== null ? "<anon_" : "<generated_";
  it.nextAnon = (it.nextAnon + 1) >>> 0;
  return `${prefix}${(it.nextAnon - 1) >>> 0}>`;
}
