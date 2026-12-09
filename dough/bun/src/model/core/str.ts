"use on demand";
import { isCharBoundary } from "../../../rust/texts.ts";

export function splitAtChecked(it: string, at: usize): [string, string] | null {
  if (!(0 <= at && isCharBoundary(it, 0) && isCharBoundary(it, at))) return null;
  const to = it.length;
  if (!(at <= to && isCharBoundary(it, at) && isCharBoundary(it, to))) return null;
  return [it.slice(0, at), it.slice(at, to)];
}
