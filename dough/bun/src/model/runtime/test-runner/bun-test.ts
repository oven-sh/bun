"use on demand";
import { ALONE } from "../../../ahead.ts";
import { dropAlone } from "./members.ts";
import type { BunTestRoot } from "../../../runtime/test-runner/bun-test.ts";

export function exitFile(it: Pinned<BunTestRoot>): void {
  const localkey = ALONE();
  const old = localkey.value;
  if (old !== null) dropAlone(old);
  localkey.value = null;
  const oldActiveFile = it.activeFile;
  it.activeFile = null;
  if (oldActiveFile !== null) oldActiveFile.drop();
}
