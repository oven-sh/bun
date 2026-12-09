"use on demand";
import { showProgress } from "../../ahead.ts";
import type { Checker } from "../../sema/check/flow.ts";

export function takeRanOutOfStack(it: Checker): boolean {
  "use inline";
  showProgress();
  const old = it.ranOutOfStack;
  it.ranOutOfStack = false;
  return old;
}
