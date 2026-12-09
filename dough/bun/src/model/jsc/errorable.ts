"use on demand";
import type { ResolvedSource } from "../../jsc/resolved-source.ts";

export function errorableOk(value: Pinned<ResolvedSource>): ResolvedSource {
  return value.moved();
}
