"use on demand";
import { u32OfFloat } from "../../../rust/formatting.ts";
import { callInternal, numberOf } from "../../../rust/script.ts";
import type { ProcessAutoKiller } from "../../jsc/process-auto-killer.ts";

export function enable(it: Pinned<ProcessAutoKiller>): void {
  "use inline";
  const old = it.enabled;
  it.enabled = true;
  if (!old) clear(it);
}

export function killProcesses(given: Pinned<ProcessAutoKiller>): u32 {
  "use inline";
  return u32OfFloat(numberOf(callInternal("killDangling", [])));
}

export function clear(given: Pinned<ProcessAutoKiller>): void {
  callInternal("forgetDangling", []);
}
