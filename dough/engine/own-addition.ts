"use dough";
// What tools/finish.ts has put behind an executable: an addition, the guest that the Dough modules of the program have become, or both in one file, which ends with the stubs for these modules.
// The head of the table (host/compiled.ts) tells the page at which it begins, its size, and that of the stubs.
import { getenv, i64, load32, loadAddition, Path, readCarried, sys, welcome } from "dough";
import { readRegular } from "../bun/sys/disk.ts";
import type { Native } from "./index.ts";

const SELF = "/proc/self/exe", NO_ADDITION = 2 ** 31;
const head = new Uint8Array(40);
export const ownGuest = { door: null as Native | null, stubs: new Uint8Array(0) as Uint8Array };

function hasOwn(): boolean {
  return readCarried(0, head) >= 40 && load32(head, 8) === 0x67756f44 && load32(head, 28) !== 0;
}

function withOwn(use: (path: string) => boolean): boolean {
  const opened = sys.open(-100, Path.of(SELF)!, 0o2000000, 0);
  if (typeof opened === "number") return false;
  using self = opened;
  const made = sys.newMemoryFile(Path.of("addition")!, 1);
  if (typeof made === "number") return false;
  using copy = made;
  const at = new BigInt64Array([i64(load32(head, 24) * 4096)]);
  let left: int = load32(head, 28);
  for (let sent: int = 1; left > 0 && sent > 0; left -= sent) sent = sys.sendFile(copy, self, at, left);
  return left === 0 && use("/proc/self/fd/" + copy.number);
}

function takeGuest(path: string): boolean {
  const size = load32(head, 36) % NO_ADDITION, stubs = size === 0 ? 0 : readRegular(SELF, load32(head, 24) * 4096 + load32(head, 28) - size, size, true);
  if (typeof stubs === "number") return true;
  ownGuest.stubs = stubs;
  ownGuest.door = welcome<Native>(path);
  return true;
}

export function loadOwnAddition(): boolean {
  return hasOwn() && load32(head, 36) < NO_ADDITION && withOwn(path => loadAddition(path) && takeGuest(path));
}

/** While images are made, it is in the addition that has been loaded from elsewhere. */
export function loadOwnGuest(): void {
  if (ownGuest.door !== null || !hasOwn() || load32(head, 36) === 0) return;
  const loaded = getenv("DOUGH_LOAD");
  if (loaded !== undefined) takeGuest(loaded);
  else if (load32(head, 36) >= NO_ADDITION) withOwn(takeGuest);
}
