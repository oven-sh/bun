import * as P from "./primitives.ts";

export function $addressesLeft(): int {
  return Math.max(int(P.$heapEnd() & 0x1ffffffffffn) - int(P.$usedIn(2) & 0x1ffffffffffn), 0);
}

export function $hasRoomFor(bytes: number): boolean {
  if (bytes * 1.25 + (64 << 20) < $addressesLeft()) return true;
  P.$ticks(false); // Who makes an image has less.
  return false;
}
