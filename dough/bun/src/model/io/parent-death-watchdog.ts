"use on demand";
import { leaveNoOrphans, watchedParent } from "../../../rust/testing.ts";
import { addExitCallback } from "../../bun-core/global.ts";
import { onProcessExit } from "../../io/parent-death-watchdog.ts";

export function isEnabled(): boolean {
  return watchedParent() !== 0;
}

export function ppidToWatch(): i32 | null {
  "use inline";
  const parent = watchedParent();
  return parent > 1 ? parent : null;
}

export function enable(): void {
  "use inline";
  if (!isEnabled()) addExitCallback(onProcessExit);
  leaveNoOrphans();
}
